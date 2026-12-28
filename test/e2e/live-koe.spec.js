import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import { openApp, waitForServiceWorker, addProvider, pickProvider, savedBy, leaveSaved, startModelServer, anthropicToolReply, fakeMicrophone, filterTrace, happeningTrip, userLines, startTrip, atConversation, openTalk, writeEvent, pickFile } from './helpers.js';
import { startRealtimeServer } from '../fakes/realtime-server.js';
import { ZipWriter } from '../../src/core/zip.js';

// Koe live (the Koe and Kokoro plan, K5): Gemini Live as Koe, against the stand-in realtime server, with a
// fake microphone; Kokoro on a stand-in Anthropic server. Both browsers.

const KEY = 'AIza-e2e-koe-live-stand-in-0123456789abcd';
const clipPath = (/** @type {string} */ name) => fileURLToPath(new URL(`../fixtures/voice/${name}.wav`, import.meta.url));
/** Seconds of a voice-like tone, as 24 kHz 16-bit PCM bytes. @param {number} seconds */
const voice = (seconds) => new Uint8Array(Int16Array.from({ length: Math.round(24_000 * seconds) }, (_, i) => Math.round(6000 * Math.sin((2 * Math.PI * 220 * i) / 24_000) * (0.6 + 0.4 * Math.sin((2 * Math.PI * 4 * i) / 24_000)))).buffer);
const usage = { promptTokenCount: 900, responseTokenCount: 40, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 600 }, { modality: 'AUDIO', tokenCount: 300 }], responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 40 }] };
const sse = (/** @type {{ name: string, input: any }[]} */ calls) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply(calls) });
const sleep = { name: 'sleep', input: {} };

/** The two realtime providers, as their pages name them. */
const GEMINI = { provider: 'Google Gemini', key: KEY, ability: 'Live voice', address: (/** @type {string} */ o) => o, model: 'Gemini 3.8 Live' };
const OPENAI = { provider: 'OpenAI', key: 'sk-proj-e2e-koe-live-stand-in-0123456789abcdef', ability: 'Live voice', address: (/** @type {string} */ o) => `${o}/v1`, model: 'GPT Realtime 2.1' };

/**
 * Kokoro on Custom provider, then a realtime provider (Gemini by default) with its realtime voice at the stand-in, its
 * model in Koe's list, a trip, and voice on. @param {import('@playwright/test').Page} page @param {string} kokoro @param {string} live
 */
async function liveSetUp(page, kokoro, live, p = GEMINI) {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Kokoro stand-in', url: `${kokoro}/kokoro`, key: 'sk-test-kokoro', model: 'kokoro-model' });
  await page.getByLabel('Add a model to main').selectOption({ label: 'Kokoro stand-in / kokoro-model' });
  await page.getByRole('button', { name: 'Add to main' }).click();
  await expect(page.getByText('1. Kokoro stand-in / kokoro-model')).toBeVisible();
  await pickProvider(page, p.provider);
  await page.getByLabel('API key').fill(p.key);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', /^saved/);
  const region = page.getByRole('region', { name: p.ability, exact: true });
  const use = region.getByLabel(`Use ${p.ability}`);
  await use.check();
  await expect(savedBy(use)).toHaveText('Saved', { timeout: 30_000 });
  const address = region.getByLabel('Its own address');
  await address.fill(p.address(live));
  await leaveSaved(address);
  await page.goto('/#/models');
  await page.getByLabel('Add a model to Koe · Live').selectOption({ label: `${p.provider} / ${p.model}` });
  await page.getByRole('button', { name: 'Add to Koe · Live' }).click();
  await expect(page.getByRole('region', { name: 'Roles' }).locator('.role').nth(1).getByText(`1. ${p.provider} / ${p.model}`)).toBeVisible();
  await page.goto('/#/trips');
  await startTrip(page, 'Big Sur');
  await page.locator('.voice-chip').click();
  await expect(page.locator('.voice-chip')).toHaveText('Voice on');
}

test('voice on, a tap: "Listening live"; a spoken question gets "checking" aloud and a tell_kokoro; Kokoro\'s answer arrives as <from_kokoro> text and is said; the microphone streamed only speech; voice off closes it; Trace shows the session, its data and cost, never the key', async ({ page }) => {
  const s = await startRealtimeServer({
    flavour: 'gemini', key: KEY,
    turns: [
      { heard: 'Is Nepenthe open now?', said: "I'm checking.", audio: voice(0.6), tool: { name: 'tell_kokoro', args: { text: 'Is Nepenthe open now?' } }, usage },
      { said: "It's open until ten tonight.", audio: voice(0.8), usage },
    ],
  });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': [sse([{ name: 'tell_koe', input: { text: 'Nepenthe is open until 22:00 tonight (nepenthe.com).' } }, sleep]), sse([sleep])] });
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await liveSetUp(page, kokoro.origin, s.origin);
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(page.locator('.voice-chip')).toHaveText('Listening live');
    // Kokoro's note goes in once Koe's "checking" has played out, marked with this start's nonce.
    await expect.poll(() => s.received().filter((/** @type {any} */ m) => m.clientContent).length, { timeout: 30_000 }).toBe(1);
    const note = s.received().find((/** @type {any} */ m) => m.clientContent).clientContent.turns[0].parts[0].text;
    expect(note).toMatch(/^<from_kokoro id="[0-9a-f]{16}">Nepenthe is open until 22:00 tonight \(nepenthe\.com\)\.<\/from_kokoro>$/);
    const answer = s.received().find((/** @type {any} */ m) => m.toolResponse).toolResponse.functionResponses[0];
    expect([answer.name, answer.response, answer.scheduling]).toEqual(['tell_kokoro', { result: 'sent' }, 'SILENT']);
    // The microphone sent one sentence: activityStart, its audio, activityEnd; nothing while nobody spoke.
    const input = s.received().filter((/** @type {any} */ m) => m.realtimeInput).map((/** @type {any} */ m) => Object.keys(m.realtimeInput)[0]);
    expect(input[0]).toBe('activityStart');
    expect(input.filter((/** @type {string} */ x) => x === 'activityStart')).toHaveLength(1);
    expect(input.filter((/** @type {string} */ x) => x === 'activityEnd')).toHaveLength(1);
    expect(input.lastIndexOf('audio')).toBeLessThan(input.indexOf('activityEnd'));
    expect(input.filter((/** @type {string} */ x) => x === 'audio').length).toBeGreaterThan(5);
    const kokoroSaw = JSON.stringify(kokoro.bodies('/kokoro/v1/messages')[0].messages);
    expect(kokoroSaw).toContain('[heard]');
    expect(kokoroSaw).toContain('Is Nepenthe open now?');
    expect(kokoroSaw).toContain('[Koe asks]');
    expect(kokoroSaw).toContain('A live voice session opened');
    await openTalk(page);
    await expect(page.locator('.convo .you:not(.quiet) p')).toHaveText(['Is Nepenthe open now?']);
    const said = page.locator('.convo .shiori.said');
    await expect(said).toHaveCount(2, { timeout: 20_000 });
    await expect(said.nth(0)).toContainText("I'm checking.");
    await expect(said.nth(1)).toContainText("It's open until ten tonight.");
    // The halves' notes to each other show by default (the user, 2026-10-23), as notes of their own; annai's blocks to them stay in the Trace.
    // Kokoro's ends with the model that wrote it (phone-fixes-1 item 12); a live voice's names none.
    await expect(page.locator('.convo .halves-note')).toHaveText([
      'Koe to Kokoro: Is Nepenthe open now?',
      /^Kokoro to Koe: Nepenthe is open until 22:00 tonight \(nepenthe\.com\)\./,
    ]);
    // Voice off closes it, the microphone with it.
    await page.locator('.voice-chip').click();
    await expect(page.locator('.voice-chip')).toHaveText('Voice off');
    expect(await page.evaluate(() => /** @type {any} */ (window).__micOpens)).toBe(1);
    await page.goto('/#/trace');
    await filterTrace(page, { kind: 'Models', type: 'live.session' });
    const closed = page.getByText(/live session closed · Google Gemini \/ Gemini 3\.8 Live/).first();
    await expect(closed).toBeVisible({ timeout: 15_000 });
    await expect(closed).toContainText('voice off');
    await expect(closed).toContainText(/\d+ kB in, \d+ kB out · \$0\.\d+/);
    expect(await page.content()).not.toContain(KEY);
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

// Both moments opened Koe · Chat's microphone every time, with no live connection, when the tap didn't wait for Koe's way (0 of 20 each, both browsers, 2026-12-23).
// Neither waits on a clock: the tap comes in the same task as what the chip says, so a slow machine only widens the moment.
test('Shiori tapped the moment the voice chip reads "Voice on", or as the Live chip is turned on, listens live', async ({ page }) => {
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [{ said: 'Hello.', audio: voice(0.3), usage }] });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': sse([sleep]) });
  const chip = page.locator('.voice-chip');
  const liveChip = page.locator('.koe-live-chip');
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await liveSetUp(page, kokoro.origin, s.origin);
    await chip.click();
    await expect(chip).toHaveText('Voice off');
    await page.evaluate(() => {
      const voiceChip = /** @type {HTMLButtonElement} */ (document.querySelector('.voice-chip'));
      const seen = new MutationObserver(() => {
        if (voiceChip.textContent !== 'Voice on') return;
        seen.disconnect();
        /** @type {HTMLButtonElement} */ (document.querySelector('.dock button.talk')).click();
      });
      seen.observe(voiceChip, { childList: true, characterData: true, subtree: true });
      voiceChip.click();
    });
    await expect(chip).toHaveText('Listening live');
    await liveChip.click();
    await expect(liveChip).toHaveText('Live off');
    await expect.poll(() => s.openCount()).toBe(0);
    await page.evaluate(() => {
      /** @type {HTMLButtonElement} */ (document.querySelector('.koe-live-chip')).click();
      /** @type {HTMLButtonElement} */ (document.querySelector('.dock button.talk')).click();
    });
    await expect(chip).toHaveText('Listening live');
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

test('Settings → Voice says where what you say goes while a live session listens (spec §11.7)', async ({ page }) => {
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [] });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': [sse([sleep])] });
  try {
    await liveSetUp(page, kokoro.origin, s.origin);
    await page.goto('/#/voice');
    await expect(page.getByRole('region', { name: 'Where your voice goes' }).getByText('While a live session listens, what you say goes to Google Gemini instead, as sound.')).toBeVisible();
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

test("a quick ask from Driving over a live session goes to the open conversation, and the session stays open", async ({ page }) => {
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [{ said: 'The next fuel is in Carmel.', audio: voice(0.6), usage }] });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': [sse([sleep]), sse([sleep])] });
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await liveSetUp(page, kokoro.origin, s.origin);
    const chat = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    const road = await happeningTrip(page, 'The coast'); // Big Sur stays open: undated, with this trip in play
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(page.locator('.voice-chip')).toHaveText('Listening live');
    await page.goto('/#/drive');
    await page.getByRole('button', { name: 'Fuel' }).click();
    await expect.poll(() => userLines(page, chat)).toContainEqual(expect.stringContaining('Where is the next fuel station or charger?'));
    expect(await userLines(page, road)).toEqual([]);
    await expect(page.locator('.voice-chip')).toHaveText('Listening live');
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

test('the page out of view: the session closes and the microphone stops; back in view, nothing listens until a tap (security review)', async ({ page }) => {
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [{ said: 'Hello.', audio: voice(0.3) }] });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': sse([sleep]) });
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await liveSetUp(page, kokoro.origin, s.origin);
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(page.locator('.voice-chip')).toHaveText('Listening live');
    /** @param {'hidden' | 'visible'} state */
    const view = (state) => page.evaluate((v) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
    await view('hidden');
    await expect(page.locator('.voice-chip')).toHaveText('Voice on');
    await view('visible');
    await page.waitForTimeout(500);
    await expect(page.locator('.voice-chip')).toHaveText('Voice on');
    expect(await page.evaluate(() => /** @type {any} */ (window).__micOpens)).toBe(1);
    await page.goto('/#/trace');
    await filterTrace(page, { kind: 'Models', type: 'live.session' });
    await expect(page.getByText(/live session closed · Google Gemini \/ Gemini 3\.8 Live/).first()).toContainText('away');
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

// Chief's decision C747 (2026-12-14): a line of theirs that nothing of hers had answered when the page went gets the line's card at that close; the card is still on screen once
// the page is back, and nothing says the line again.
test("a typed line, the page out of view before her answer, then back: the card \"Koe's live voice was interrupted\" is on screen, and the line is not said again", async ({ page }) => {
  const LINE = 'Is the museum open?';
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [{ said: 'It opens at nine.', audio: voice(0.3), delayMs: 100_000 }, { said: 'It opens at nine.', audio: voice(0.3) }] });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': sse([sleep]) });
  try {
    await liveSetUp(page, kokoro.origin, s.origin);
    /** The text turns with the line in them that the stand-in got. */
    const lines = () => s.received().flatMap((/** @type {any} */ m) => m.clientContent?.turns ?? []).flatMap((/** @type {any} */ t) => t.parts ?? []).filter((/** @type {any} */ p) => p.text?.includes(LINE)).length;
    await page.getByRole('button', { name: 'Type', exact: true }).click();
    await page.getByLabel('Message to Shiori').fill(LINE);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(lines, { timeout: 30_000 }).toBe(1);
    /** @param {'hidden' | 'visible'} state */
    const view = (state) => page.evaluate((v) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
    await view('hidden');
    await page.waitForTimeout(500); // away a moment
    await view('visible');
    const card = page.locator('.notice', { hasText: "Koe's live voice was interrupted" });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toContainText('If no answer comes, send your message again.');
    await expect(card).toHaveCount(1);
    await page.waitForTimeout(1500);
    expect(lines()).toBe(1);
    expect(s.connections().length).toBe(1);
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

test('Gemini Live turned off in Settings → Plugins while its session is open: the session closes then, the Trace says why, and the next tap opens no session with it (plugin-life-next)', async ({ page }) => {
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [{ said: 'Hello.', audio: voice(0.3) }] });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': [sse([sleep]), sse([sleep]), sse([sleep])] });
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await liveSetUp(page, kokoro.origin, s.origin);
    const chat = new URL(page.url()).hash;
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(page.locator('.voice-chip')).toHaveText('Listening live');
    await expect.poll(() => s.openCount()).toBe(1);
    await page.goto('/#/plugins');
    await page.locator('.card').filter({ has: page.getByRole('link', { name: /^Gemini Live / }) }).getByRole('button', { name: 'Turn off' }).click();
    await expect.poll(() => s.openCount(), { timeout: 10_000 }).toBe(0);
    await page.goto(`/${chat}`);
    await expect(page.locator('.voice-chip')).not.toHaveText('Listening live');
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await page.waitForTimeout(1_000);
    expect(s.connections()).toHaveLength(1);
    await page.goto('/#/trace');
    await filterTrace(page, { kind: 'Models', type: 'live.session' });
    const closed = page.getByText(/live session closed · Google Gemini \/ Gemini 3\.8 Live/).first();
    await expect(closed).toContainText('its protocol is out of use');
    await expect(closed).toContainText('type-missing');
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

test("on the phone's speaker, her voice coming back into the microphone never cuts her off: one activityStart, her line whole, no ✂ (the iPhone trace, 2026-10-22)", async ({ page }) => {
  const words = 'There is a taco stand two miles ahead, and a diner just after the bridge with a view of the cliffs.';
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [{ heard: 'Where should we eat?', said: words, audio: voice(3), usage }] });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': sse([sleep]) });
  try {
    // The iPhone's own microphone, and everything the page plays heard by it, as from the phone's speaker.
    await page.addInitScript(() => {
      if (typeof MediaDevices === 'undefined') return;
      MediaDevices.prototype.enumerateDevices = async () => /** @type {any} */ ([{ kind: 'audioinput', label: 'iPhone Microphone', deviceId: 'mic', groupId: 'mic' }]);
    });
    await fakeMicrophone(page, [clipPath('where-eat')], { loopback: true });
    await liveSetUp(page, kokoro.origin, s.origin);
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(page.locator('.voice-chip')).toHaveText('Listening live');
    await openTalk(page);
    const said = page.locator('.convo .shiori.said');
    await expect(said).toHaveCount(1, { timeout: 20_000 });
    await page.waitForTimeout(1500); // her echo's tail
    await expect(said).toContainText(words);
    await expect(said).not.toContainText('✂');
    const input = s.received().filter((/** @type {any} */ m) => m.realtimeInput).map((/** @type {any} */ m) => Object.keys(m.realtimeInput)[0]);
    expect(input.filter((/** @type {string} */ x) => x === 'activityStart')).toHaveLength(1);
    expect(input.filter((/** @type {string} */ x) => x === 'activityEnd')).toHaveLength(1);
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

// Fix pass 2, item 3: a live Koe's line is written only once she has finished; the bubble shows her words as they come, while she speaks.
test('in Koe · Live the bubble over Shiori holds her words while she speaks, before her line is in the conversation', async ({ page }) => {
  const words = 'There is a taco stand two miles ahead, and a diner just after the bridge.';
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [{ heard: 'Where should we eat?', said: words, audio: voice(3), usage }] });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': sse([sleep]) });
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await liveSetUp(page, kokoro.origin, s.origin);
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      const caption = /** @type {HTMLElement} */ (document.querySelector('.dock .caption'));
      const label = /** @type {HTMLElement} */ (document.querySelector('.dock .talk-label'));
      w.sawBubble = '';
      const look = () => { if (!caption.hidden && label.textContent === 'Tap to interrupt' && caption.textContent) w.sawBubble = caption.textContent; };
      for (const el of [caption, label]) new MutationObserver(look).observe(el, { attributes: true, childList: true, characterData: true, subtree: true });
    });
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).sawBubble), { timeout: 20_000 }).toBe(words);
    await expect(page.locator('.dock .caption')).toHaveAttribute('aria-live', 'off');
    await openTalk(page);
    await expect(page.locator('.convo .shiori.said')).toContainText(words, { timeout: 20_000 });
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

// Fix pass 3, item 5: Gemini's input transcript can finish after her turn: the heard line takes its last words, and they are announced.
test('in Koe · Live the last words heard, coming after her turn, reach the heard line and the announcer', async ({ page }) => {
  // The announcer waits 0.6 s for more of a heard line's words, and a loaded machine takes longer than that to write them down: the page's clock is stood
  // still before she answers, so that wait passes only as the test moves it. Her turn is the test's to begin, and the words that come after it, to send.
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [{ silent: true }] });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': sse([sleep]) });
  try {
    await page.clock.install();
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await liveSetUp(page, kokoro.origin, s.origin);
    await page.goto('/#/talk');
    await atConversation(page);
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      const announcer = /** @type {HTMLElement} */ (document.querySelector('main [aria-live="polite"]'));
      w.announced = [];
      new MutationObserver(() => w.announced.push(announcer.textContent)).observe(announcer, { childList: true, characterData: true, subtree: true });
    });
    const announced = async () => (await page.evaluate(() => /** @type {any} */ (window).announced)).filter((/** @type {string} */ t) => t.startsWith('Heard'));
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect.poll(() => s.received().some((/** @type {any} */ m) => m.realtimeInput?.activityEnd), { timeout: 20_000, intervals: [100] }).toBe(true);
    // Stood still 3 s on: room for the call to reach the page, and short of when a session with no answer acts, both from the end of their turn: about 5 s
    // after it the link is taken for dead (open.js BACK_S, past their sound's own time), after 8 s the turn is let go (SILENT_S).
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 3000);
    s.goOn({ heard: 'Where should we', said: 'Somewhere nice by the water.', audio: voice(0.4), usage });
    const heard = page.locator('.convo .you.heard p');
    await expect(heard).toHaveText(['Where should we'], { timeout: 20_000 });
    await expect.poll(() => s.ended()).toBe(1);
    await page.clock.runFor(400); // as long as her sound lasts
    s.hear(' eat tonight?');
    await expect(heard).toHaveText(['Where should we eat tonight?'], { timeout: 10_000 });
    expect(await announced()).toEqual([]);
    // Announced once, its last words, however many times they were revised (follow-up 2).
    await page.clock.runFor(1200);
    expect(await announced()).toEqual(['Heard: Where should we eat tonight?']);
    await expect(page.locator('.convo .shiori.said')).toContainText('Somewhere nice by the water.', { timeout: 10_000 });
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

// K6's plan, Task 3: the same conversation through OpenAI Realtime, against the stand-in's openai flavour.
test("OpenAI Realtime as Koe: the same conversation: \"Listening live\", a spoken question answered and passed to Kokoro, whose note goes in marked and is said; voice off closes it; the key never shows", async ({ page }) => {
  const usage = { input_tokens: 900, output_tokens: 40, input_token_details: { text_tokens: 600, audio_tokens: 300 }, output_token_details: { audio_tokens: 40 } };
  const s = await startRealtimeServer({
    flavour: 'openai', key: OPENAI.key,
    turns: [
      { heard: 'Is Nepenthe open now?', said: "I'm checking.", audio: voice(0.6), tool: { name: 'tell_kokoro', args: { text: 'Is Nepenthe open now?' } }, usage },
      { said: "It's open until ten tonight.", audio: voice(0.8), usage },
    ],
  });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': [sse([{ name: 'tell_koe', input: { text: 'Nepenthe is open until 22:00 tonight (nepenthe.com).' } }, sleep]), sse([sleep])] });
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await liveSetUp(page, kokoro.origin, s.origin, OPENAI);
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(page.locator('.voice-chip')).toHaveText('Listening live');
    /** The text items annai sent. */
    const items = () => s.received().filter((/** @type {any} */ m) => m.type === 'conversation.item.create' && m.item.type === 'message').map((/** @type {any} */ m) => m.item.content[0].text);
    await expect.poll(() => items().length, { timeout: 30_000 }).toBe(1);
    expect(items()[0]).toMatch(/^<from_kokoro id="[0-9a-f]{16}">Nepenthe is open until 22:00 tonight \(nepenthe\.com\)\.<\/from_kokoro>$/);
    const answer = s.received().find((/** @type {any} */ m) => m.item?.type === 'function_call_output');
    expect(answer.item.output).toBe('sent');
    // One sentence of μ-law, committed at its end; nothing appended after it.
    const kinds = s.received().map((/** @type {any} */ m) => m.type);
    expect(kinds.filter((/** @type {string} */ k) => k === 'input_audio_buffer.commit')).toHaveLength(1);
    expect(kinds.filter((/** @type {string} */ k) => k === 'input_audio_buffer.append').length).toBeGreaterThan(5);
    expect(kinds.lastIndexOf('input_audio_buffer.append')).toBeLessThan(kinds.indexOf('input_audio_buffer.commit'));
    await openTalk(page);
    await expect(page.locator('.convo .you:not(.quiet) p')).toHaveText(['Is Nepenthe open now?']);
    const said = page.locator('.convo .shiori.said');
    await expect(said).toHaveCount(2, { timeout: 20_000 });
    await expect(said.nth(1)).toContainText("It's open until ten tonight.");
    await page.locator('.voice-chip').click();
    await expect(page.locator('.voice-chip')).toHaveText('Voice off');
    await page.goto('/#/trace');
    await filterTrace(page, { kind: 'Models', type: 'live.session' });
    const closed = page.getByText(/live session closed · OpenAI \/ GPT Realtime 2\.1/).first();
    await expect(closed).toBeVisible({ timeout: 15_000 });
    await expect(closed).toContainText('voice off');
    expect(await page.content()).not.toContain(OPENAI.key);
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

test("a tap in a pause of her sound, the provider still making the rest of Kokoro's answer: a cut, so his words for the user show in the conversation, not said", async ({ page }) => {
  const s = await startRealtimeServer({
    flavour: 'gemini', key: KEY,
    turns: [
      { heard: 'Is Nepenthe open now?', said: "I'm checking.", audio: voice(0.6), tool: { name: 'tell_kokoro', args: { text: 'Is Nepenthe open now?' } }, usage },
      // 1.2 s of her sound, then 4 s with nothing while the provider makes the rest (real pauses: up to 1.23 s; long here, for a sure tap).
      { said: "It's open until ten tonight, and the terrace is open too.", audio: voice(3), gap: { at: 48_000, ms: 4000 }, usage },
    ],
  });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': [sse([{ name: 'tell_koe', input: { text: 'Nepenthe is open until 22:00 tonight.', for_user: 'Nepenthe is open until ten tonight.' } }, sleep]), sse([sleep]), sse([sleep])] });
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await liveSetUp(page, kokoro.origin, s.origin);
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(page.locator('.voice-chip')).toHaveText('Listening live');
    await expect.poll(() => s.received().filter((/** @type {any} */ m) => m.clientContent).length, { timeout: 30_000 }).toBe(1);
    await page.waitForTimeout(2500); // her first 1.2 s have played; the rest comes at 4 s
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await openTalk(page);
    const shown = page.locator('.convo .line-kokoros-words');
    await expect(shown).toContainText('Nepenthe is open until ten tonight.', { timeout: 15_000 });
    await expect(shown).toContainText("Kokoro's words · shown");
    await expect(page.locator('.convo .shiori.said').nth(1)).toContainText('✂');
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

// A question Koe asks in a live session (loop.js ask: its result comes at once, "their tap comes as their next turn"): the buttons live, and a tap is the traveller's answer.
const RAMEN = { name: 'ask', args: { question: 'Ramen or sushi?', options: ['Ramen', 'Sushi'] } };
/** The question's two buttons, in the conversation. @param {import('@playwright/test').Page} page */
const buttons = (page) => page.locator('.convo .shiori .acts button');
/** What annai sent the session as text turns. @param {Awaited<ReturnType<typeof startRealtimeServer>>} s */
const texts = (s) => s.received().filter((/** @type {any} */ m) => m.clientContent).map((/** @type {any} */ m) => m.clientContent.turns[0].parts[0].text);

test('a question Koe asks in a live session can be tapped after its result: the tap reaches the session as "[the user chose]", once, and the buttons end then, after a reload too', async ({ page }) => {
  const s = await startRealtimeServer({
    flavour: 'gemini', key: KEY,
    turns: [
      { heard: 'Where should we eat?', said: 'Ramen or sushi?', audio: voice(0.4), tool: RAMEN, usage },
      { said: 'Ramen it is.', audio: voice(0.4), usage },
    ],
  });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': sse([sleep]) });
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await liveSetUp(page, kokoro.origin, s.origin);
    await page.goto('/#/talk');
    await atConversation(page);
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    // Her result is in (the session got it): the buttons still live.
    await expect.poll(() => s.received().filter((/** @type {any} */ m) => m.toolResponse).length, { timeout: 30_000 }).toBe(1);
    await expect(buttons(page)).toHaveText(['Ramen', 'Sushi']);
    await expect(page.locator('.convo .shiori.said')).toContainText('Ramen or sushi?');
    await expect(buttons(page).first()).toBeEnabled();
    await expect(buttons(page).last()).toBeEnabled();
    // Two taps in one go: the first ends the buttons at once, before its line is in the log, so the second sends nothing.
    const ended = await buttons(page).evaluateAll((/** @type {HTMLButtonElement[]} */ [first, last]) => {
      first.click();
      const now = [first.disabled, last.disabled];
      last.click();
      return now;
    });
    expect(ended).toEqual([true, true]);
    await expect.poll(() => texts(s)).toEqual(['[the user chose] "Ramen"']);
    await expect(page.locator('.convo .you.line-tapped p')).toHaveText(['Ramen']);
    await expect(page.locator('.convo .shiori.said').nth(1)).toContainText('Ramen it is.', { timeout: 20_000 });
    // Read again: over, as their tap is in the log.
    await page.reload();
    await atConversation(page);
    await expect(buttons(page).first()).toBeDisabled();
    await expect(buttons(page).last()).toBeDisabled();
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

/** One WAV of the clips' speech (16 kHz, mono, 16-bit), seconds of quiet between: the fake microphone plays one clip a session. @param {string} out @param {string[]} names @param {number} quiet */
async function joined(out, names, quiet) {
  const data = await Promise.all(names.map(async (n) => {
    const b = await readFile(clipPath(n));
    const at = b.indexOf('data', 12, 'latin1');
    return b.subarray(at + 8, at + 8 + b.readUInt32LE(at + 4));
  }));
  const gap = Buffer.alloc(Math.round(16_000 * quiet) * 2);
  const pcm = Buffer.concat(data.flatMap((d, i) => (i ? [gap, d] : [d])));
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(16_000, 24); head.writeUInt32LE(32_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  await writeFile(out, Buffer.concat([head, pcm]));
}

test("their spoken answer ends a live question: the buttons can't be tapped after", async ({ page }, info) => {
  const s = await startRealtimeServer({
    flavour: 'gemini', key: KEY,
    turns: [{ heard: 'Where should we eat?', said: 'Ramen or sushi?', audio: voice(0.4), tool: RAMEN, usage }, { heard: 'Ramen, please.', said: 'Ramen it is.', audio: voice(0.4), usage }],
  });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': sse([sleep]) });
  try {
    const two = info.outputPath('asked-then-answered.wav');
    await joined(two, ['where-eat', 'thanks'], 8); // 8 s: her question's 0.4 s of voice and the buttons come well inside it
    await fakeMicrophone(page, [two]);
    await liveSetUp(page, kokoro.origin, s.origin);
    await page.goto('/#/talk');
    await atConversation(page);
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(buttons(page).first()).toBeEnabled({ timeout: 30_000 });
    await expect(page.locator('.convo .you.heard p')).toHaveText(['Where should we eat?', 'Ramen, please.'], { timeout: 30_000 });
    await expect(buttons(page).first()).toBeDisabled();
    await expect(buttons(page).last()).toBeDisabled();
    expect(texts(s), 'no tap was sent').toEqual([]);
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

test("a live question's words heard late (written after it) don't end it; a tap still answers it, read again too", async ({ page }) => {
  const s = await startRealtimeServer({
    flavour: 'gemini', key: KEY,
    turns: [{ heardAfter: 'Where should we eat?', said: 'Ramen or sushi?', audio: voice(0.4), tool: RAMEN, usage }, { said: 'Ramen it is.', audio: voice(0.4), usage }],
  });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': sse([sleep]) });
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await liveSetUp(page, kokoro.origin, s.origin);
    await page.goto('/#/talk');
    await atConversation(page);
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(page.locator('.convo .you.heard p')).toHaveText(['Where should we eat?'], { timeout: 30_000 });
    await expect(buttons(page).first()).toBeEnabled();
    // Read again with no line of theirs after it: still open.
    await page.reload();
    await atConversation(page);
    await expect(page.locator('.convo .you.heard p')).toHaveText(['Where should we eat?']);
    await expect(buttons(page).first()).toBeEnabled();
    await buttons(page).first().click();
    await expect(buttons(page).first()).toBeDisabled();
    await expect.poll(() => texts(s), { timeout: 30_000 }).toEqual(['[the user chose] "Ramen"']);
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

// A question annai shows for Kokoro has no call and no liveAt: the screen takes its entry's own time, so the words that had annai show it, begun before it and
// written after it, leave its buttons, and the words begun after it end them.
test('a question annai shows for Kokoro keeps its buttons through words begun before it was shown; words begun after it end them', async ({ page }) => {
  await openApp(page, '#/trips');
  const trip = await startTrip(page, 'Sample trip');
  await writeEvent(page, trip, { type: 'out.ask', data: { id: 'p1', question: 'Fill up here?', options: ['Yes', 'No'] } });
  await writeEvent(page, trip, { type: 'heard', data: { id: 'h1', source: 'live', text: 'Wait, what?', at: Date.now() - 60_000 } });
  await page.goto('/#/talk');
  await atConversation(page);
  await expect(page.locator('.convo .you.heard p')).toHaveText(['Wait, what?']);
  await expect(buttons(page)).toHaveText(['Yes', 'No']);
  await expect(buttons(page).first()).toBeEnabled();
  await writeEvent(page, trip, { type: 'heard', data: { id: 'h2', source: 'live', text: 'Yes, please.', at: Date.now() } });
  await page.reload();
  await atConversation(page);
  await expect(page.locator('.convo .you.heard p')).toHaveText(['Wait, what?', 'Yes, please.']);
  await expect(buttons(page).first()).toBeDisabled();
});

// The row under Shiori is centred, so a chip that came later moved the others: just after a start, a tap meant for Voice or GPS landed on Live, or on nothing.
test('just after a start with a live voice set up, the row under Shiori shows no chip until the setup is read; then Voice, Live and GPS come at once, and Voice stays where it first showed', async ({ page }) => {
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [{}] });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': [sse([sleep])] });
  try {
    await liveSetUp(page, kokoro.origin, s.origin);
    // A plugin whose start the page holds (test/fixtures/plugins/slow) holds back the first reading of the setup, which waits for every plugin.
    const zip = new ZipWriter();
    for (const name of ['annai-plugin.json', 'index.js']) await zip.add(`slow/${name}`, new Uint8Array(await readFile(new URL(`../fixtures/plugins/slow/${name}`, import.meta.url))));
    await pickFile(page, { name: 'slow.zip', mimeType: 'application/zip', buffer: Buffer.from(await zip.finish().arrayBuffer()) });
    await page.getByRole('button', { name: 'Install anyway' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Plugins' })).toBeVisible();
    await openTalk(page);
    await page.addInitScript(() => { /** @type {any} */ (globalThis).__hold = true; });
    await page.reload();
    await page.waitForFunction(() => typeof (/** @type {any} */ (globalThis)).__release === 'function');
    const chips = ['.voice-chip', '.koe-live-chip', '.live-chip'].map((c) => page.locator(c));
    for (const chip of chips) {
      await expect(chip).toHaveCount(1);
      await expect(chip).toBeHidden();
    }
    // The sign over the bar is no part of that: its Stop shows as she works.
    expect(await page.evaluate(() => { const s = /** @type {HTMLElement} */ (document.querySelector('.voice-row > .halves-sign')); s.classList.remove('idle'); const v = getComputedStyle(s).visibility; s.classList.add('idle'); return v; })).toBe('visible');
    // At every frame from here on in which Voice shows: where it is, and whether Live and GPS show with it.
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      w.__row = [];
      const at = (/** @type {string} */ c) => /** @type {HTMLElement} */ (document.querySelector(c));
      const shows = (/** @type {string} */ c) => getComputedStyle(at(c)).visibility === 'visible' && at(c).getClientRects().length > 0;
      const look = () => {
        if (shows('.voice-chip')) w.__row.push(`x ${Math.round(at('.voice-chip').getBoundingClientRect().x)}, Live ${shows('.koe-live-chip')}, GPS ${shows('.live-chip')}`);
        requestAnimationFrame(look);
      };
      look();
      w.__release();
    });
    for (const chip of chips) await expect(chip).toBeVisible();
    await page.waitForTimeout(500); // a chip that moved would have by now: the Live chip came part of a second after the others
    const seen = await page.evaluate(() => /** @type {string[]} */ ((/** @type {any} */ (window)).__row));
    expect([...new Set(seen)]).toEqual([expect.stringMatching(/^x \d+, Live true, GPS true$/)]);
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

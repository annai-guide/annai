import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { openApp, waitForServiceWorker, startModelServer, addProvider, anthropicToolReply, fakeMicrophone, filterTrace, savedBy } from './helpers.js';
import { encodeWav } from '../../src/core/voice/pcm.js';

const clipPath = (/** @type {string} */ name) => fileURLToPath(new URL(`../fixtures/voice/${name}.wav`, import.meta.url));
const wav = { status: 200, type: 'audio/wav', body: Buffer.from(encodeWav(Float32Array.from({ length: 4800 }, (_, i) => 0.3 * Math.sin(i / 3)), 16000)) };
const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
const json = (/** @type {any} */ o) => ({ status: 200, type: 'application/json', body: JSON.stringify(o) });

test('a spoken back-and-forth: tap, ask aloud, hear her answer, answer her, and she goes back to sleep (spec §10)', async ({ page }) => {
  const server = await startModelServer({
    '/b/v1/messages': [
      sse(anthropicToolReply([{ name: 'speak', input: { text: 'There is a taco stand two miles ahead. Want to stop there?' } }])),
      sse(anthropicToolReply([{ name: 'speak', input: { text: 'Great, I will tell you when to turn.' } }, { name: 'sleep', input: {} }])),
    ],
    '/ears/audio/transcriptions': [json({ text: 'Where should we eat?' }), json({ text: 'Yes, the first one.' })],
    '/voice/audio/speech': wav,
  });
  try {
    await fakeMicrophone(page, [clipPath('where-eat'), clipPath('first-one')]);
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    // Every endpoint first: a role change re-renders the screen, and a choice made meanwhile is lost.
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${server.origin}/b`, key: 'sk-chat-test', model: 'b-model' });
    await addProvider(page, 'Custom provider', { ability: 'Transcription', name: 'Ears', url: `${server.origin}/ears`, key: 'sk-ears-test', model: 'ears' });
    await addProvider(page, 'Custom provider', { ability: 'Voice', name: 'Voice', url: `${server.origin}/voice`, key: 'sk-voice-test', model: 'voice' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await expect(page.getByText('1. Stand-in / b-model')).toBeVisible();
    await page.getByLabel('Add a model to speech-in').selectOption({ label: 'Ears / ears' });
    await page.getByRole('button', { name: 'Add to speech-in' }).click();
    await expect(page.getByText('2. Ears / ears')).toBeVisible(); // ahead of phone dictation, which comes last
    await page.getByLabel('Add a model to speech-out').selectOption({ label: 'Voice / voice' });
    await page.getByRole('button', { name: 'Add to speech-out' }).click();
    await expect(page.getByText('1. Voice / voice')).toBeVisible();
    await page.goto('/#/voice');
    await page.getByRole('radio', { name: 'On', exact: true }).check();
    await expect(page.getByText('Voice is on.')).toBeVisible();
    await page.goto('/#/talk');
    const label = page.locator('.talk-label');
    await expect(label).toHaveText('Tap to talk');
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(label).not.toHaveText('Tap to talk');
    await expect.poll(() => server.bodies('/voice/audio/speech').length, { timeout: 30_000 }).toBe(3);
    await expect(label).toHaveText('Tap to talk', { timeout: 30_000 });
    expect(server.bodies('/ears/audio/transcriptions')).toHaveLength(2);
    const [first, second] = server.bodies('/b/v1/messages');
    expect(JSON.stringify(first.messages)).toContain('Where should we eat?');
    const answer = JSON.stringify(second.messages.at(-1));
    expect(answer).toContain('The user said:');
    expect(answer).toContain('Yes, the first one.');
    expect(server.bodies('/voice/audio/speech').map((/** @type {any} */ b) => b.input)).toEqual(['There is a taco stand two miles ahead.', 'Want to stop there?', 'Great, I will tell you when to turn.']);
    expect(await page.evaluate(() => /** @type {any} */ (window).__micOpens)).toBe(2);
    await expect(page.locator('.convo .you:not(.quiet) p')).toHaveText(['Where should we eat?', 'Yes, the first one.']);
    // Keep voice clips is off: nothing heard was kept as sound.
    const sounds = await page.evaluate(() => new Promise((resolve) => {
      const open = indexedDB.open('annai');
      open.onsuccess = () => {
        const all = open.result.transaction('blobs').objectStore('blobs').getAll();
        all.onsuccess = () => resolve(all.result.filter((/** @type {any} */ b) => String(b.type).startsWith('audio/')).length);
      };
    }));
    expect(sounds).toBe(0);
  } finally {
    await server.stop();
  }
});

/** A voice clip of seconds, so there is time to cut her off. @param {number} seconds */
const longWav = (seconds) => ({ status: 200, type: 'audio/wav', body: Buffer.from(encodeWav(Float32Array.from({ length: Math.round(seconds * 16000) }, (_, i) => 0.3 * Math.sin(i / 3)), 16000)) });

/** Endpoints for a spoken exchange: main, ears, voice (and a quick-decision model). @param {import('@playwright/test').Page} page @param {string} origin @param {{ decide?: boolean }} [o] */
async function setUpVoice(page, origin, { decide = false } = {}) {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${origin}/b`, key: 'sk-chat-test', model: 'b-model' });
  await addProvider(page, 'Custom provider', { ability: 'Transcription', name: 'Ears', url: `${origin}/ears`, key: 'sk-ears-test', model: 'ears' });
  await addProvider(page, 'Custom provider', { ability: 'Voice', name: 'Voice', url: `${origin}/voice`, key: 'sk-voice-test', model: 'voice' });
  if (decide) await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Decider', url: `${origin}/d`, key: 'sk-decide-test', model: 'd-model' });
  /** @type {[string, string][]} */
  const roles = [['main', 'Stand-in / b-model'], ['speech-in', 'Ears / ears'], ['speech-out', 'Voice / voice'], ...(decide ? [/** @type {[string, string]} */ (['decide', 'Decider / d-model'])] : [])];
  for (const [role, model] of roles) {
    await page.getByLabel(`Add a model to ${role}`).selectOption({ label: model });
    await page.getByRole('button', { name: `Add to ${role}` }).click();
    await expect(page.getByLabel(`Add a model to ${role}`).locator('option', { hasText: model })).toHaveCount(0);
  }
  await page.goto('/#/talk'); // the Models screen has a Send button of its own, and her bar is on a trip's screens only
  await page.locator('.voice-chip').click();
  await expect(page.locator('.voice-chip')).toHaveText('Voice on');
}

test('a tap while "Thinking…" shows listens: the microphone opens, the sign stays, her work goes on, and what is said joins her turn: her next request carries it and her answer shows (the user\'s picks of 2026-11-30 and 2026-12-16)', async ({ page }) => {
  /** @type {() => void} */
  let release = () => {};
  const answers = new Promise((r) => { release = () => r(undefined); });
  const server = await startModelServer({
    '/b/v1/messages': [
      { ...sse(anthropicToolReply([{ name: 'speak', input: { text: 'Bixby Bridge is two miles ahead.' } }, { name: 'sleep', input: {} }])), until: answers },
      sse(anthropicToolReply([{ name: 'speak', input: { text: 'And the beach is past it.' } }, { name: 'sleep', input: {} }])),
    ],
    '/ears/audio/transcriptions': json({ text: 'Tell me about the beach too.' }),
    '/voice/audio/speech': longWav(1),
  });
  try {
    await fakeMicrophone(page, [clipPath('where-lunch')]);
    await setUpVoice(page, server.origin);
    await page.getByRole('button', { name: 'Type' }).click();
    await page.getByLabel('Message to Shiori').fill('What is ahead?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const sign = page.locator('.halves-sign .chip');
    await expect(sign).toHaveText('Thinking…', { timeout: 20_000 });
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(page.locator('.talk-label')).toHaveText(/^(Listening|Hearing you)$/, { timeout: 20_000 }); // the clip speaks at once: a look a second later finds her hearing it
    await expect(sign).toHaveText('Thinking…'); // her work goes on beside the microphone
    // What the user says into it joins her turn (the user's pick of 2026-12-16): written down before her first answer comes, so it reaches her next call. Their line
    // shows in the conversation before the held answer is let go, so the answer finds it there (the transcription request alone only says it was sent).
    await expect(page.locator('.convo .you p').last()).toHaveText('Tell me about the beach too.', { timeout: 30_000 });
    release();
    // Her next request carries the line, and her answer to it shows (the call that was in flight when it was said is not the answer: the turn takes the line up, and the reply
    // that call brings never shows).
    await expect.poll(() => server.bodies('/b/v1/messages').length, { timeout: 30_000 }).toBe(2);
    expect(JSON.stringify(server.bodies('/b/v1/messages')[1].messages.at(-1))).toContain('Tell me about the beach too.');
    await expect(page.locator('.convo .shiori p').last()).toHaveText('And the beach is past it.', { timeout: 30_000 });
    await expect(page.locator('.convo')).not.toContainText('Bixby Bridge is two miles ahead.');
    await expect(page.locator('.talk-label')).toHaveText('Tap to talk', { timeout: 30_000 }); // her sleep: the line said into the tap made its microphone her turn's and her speech closed it, and she called sleep after her answer, so no window follows
    await expect(page.locator('.halves-sign')).toHaveClass(/idle/); // asleep with nothing sounding: "Tap to talk" is her label while she thinks too
    expect(server.bodies('/b/v1/messages')).toHaveLength(2); // the poll above stops at 2: and no third request followed her answer, through to her sleep
  } finally {
    await server.stop();
  }
});

test('cutting her off: a tap stops her mid-sentence and listens; she hears where she was stopped (spec §10.4)', async ({ page }) => {
  const server = await startModelServer({
    '/b/v1/messages': [
      sse(anthropicToolReply([{ name: 'speak', input: { text: 'Bixby Bridge is two miles ahead. It opened in 1932, and it was one of the tallest bridges of its kind.' } }])),
      sse(anthropicToolReply([{ name: 'speak', input: { text: 'The beach it is.' } }, { name: 'sleep', input: {} }])),
    ],
    '/ears/audio/transcriptions': json({ text: 'Tell me about the beach instead.' }),
    '/voice/audio/speech': longWav(3),
  });
  try {
    await fakeMicrophone(page, [clipPath('where-lunch')]);
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        /** @type {any} */ (window).__voice = this; // the element her voice plays on
        return play.call(this);
      };
    });
    await setUpVoice(page, server.origin);
    await page.getByRole('button', { name: 'Type' }).click();
    await page.getByLabel('Message to Shiori').fill('What is ahead?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const label = page.locator('.talk-label');
    await expect(label).toHaveText('Tap to interrupt', { timeout: 20_000 });
    // Mid-sentence is when her voice has played a while by its own clock: 0.8 s of the 3 s clip, past the first words of the sentence (a wait
    // of the test's, 800 ms, is not that on a slow machine, where the tap came before she had said anything).
    await page.waitForFunction(() => /** @type {any} */ (window).__voice?.currentTime > 0.8);
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    // "Tap to talk" shows from the moment she starts thinking on the tap's line (loop.js LABELS), so it is not "her turn is over": wait for the second request.
    await expect.poll(() => server.bodies('/b/v1/messages').length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
    const [, second] = server.bodies('/b/v1/messages');
    const answer = JSON.stringify(second.messages.at(-1));
    expect(answer).toContain('The user stopped you after:');
    expect(answer).toContain('Tell me about the beach instead.');
    expect(await page.evaluate(() => /** @type {any} */ (window).__micOpens)).toBe(1);
  } finally {
    await server.stop();
  }
});

test('voice off while she listens for an answer: the dock says "Your turn" at once; voice back on opens the microphone again, and her answer is heard (spec §10.5)', async ({ page }, testInfo) => {
  const server = await startModelServer({
    '/b/v1/messages': [
      sse(anthropicToolReply([{ name: 'wait', input: { seconds: 60 } }])),
      sse(anthropicToolReply([{ name: 'speak', input: { text: 'Great.' } }, { name: 'sleep', input: {} }])),
    ],
    '/ears/audio/transcriptions': json({ text: 'Yes, the first one.' }),
    '/voice/audio/speech': wav,
  });
  try {
    // Nobody speaks into the first microphone; the answer comes into the one opened again.
    const quiet = testInfo.outputPath('quiet.wav');
    await writeFile(quiet, Buffer.from(encodeWav(new Float32Array(16000), 16000)));
    await fakeMicrophone(page, [quiet, clipPath('first-one')]);
    await setUpVoice(page, server.origin);
    await page.getByRole('button', { name: 'Type' }).click();
    await page.getByLabel('Message to Shiori').fill('Plan our day');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const label = page.locator('.talk-label');
    await expect(label).toHaveText('Listening', { timeout: 20_000 });
    await page.locator('.voice-chip').click();
    await expect(page.locator('.voice-chip')).toHaveText('Voice off');
    await expect(label).toHaveText('Your turn');
    await page.locator('.voice-chip').click();
    await expect(page.locator('.voice-chip')).toHaveText('Voice on');
    await expect(label).toHaveText('Tap to talk', { timeout: 30_000 });
    expect(await page.evaluate(() => /** @type {any} */ (window).__micOpens)).toBe(2);
    await expect.poll(() => server.bodies('/b/v1/messages').length, { timeout: 30_000 }).toBe(2); // 'Tap to talk' is also her label while she thinks: her answer's request is made
    const answer = JSON.stringify(server.bodies('/b/v1/messages')[1].messages.at(-1));
    expect(answer).toContain('The user said:');
    expect(answer).toContain('Yes, the first one.');
  } finally {
    await server.stop();
  }
});

test('chatter: with a quick-decision model, talk that is not for her is recorded, and she sleeps (spec §10.4)', async ({ page }) => {
  const server = await startModelServer({
    '/b/v1/messages': [sse(anthropicToolReply([{ name: 'speak', input: { text: 'Bixby Bridge is two miles ahead.' } }])), sse(anthropicToolReply([{ name: 'sleep', input: {} }]))],
    '/d/v1/messages': sse(anthropicToolReply([{ name: 'decide', input: { option: 'B' } }])),
    '/ears/audio/transcriptions': json({ text: 'Can you pass the water?' }),
    '/voice/audio/speech': wav,
  });
  try {
    await fakeMicrophone(page, [clipPath('gas-station')]);
    await setUpVoice(page, server.origin, { decide: true });
    await page.getByRole('button', { name: 'Type' }).click();
    await page.getByLabel('Message to Shiori').fill('What is ahead?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const label = page.locator('.talk-label');
    await expect(label).not.toHaveText('Tap to talk');
    await expect(label).toHaveText('Tap to talk', { timeout: 30_000 });
    expect(server.bodies('/b/v1/messages')).toHaveLength(1);
    expect(JSON.stringify(server.bodies('/d/v1/messages')[0].messages)).toContain('Can you pass the water?');
    await expect(page.locator('.convo .you.quiet p')).toHaveText('Can you pass the water?');
    await expect(page.locator('.convo .you.quiet .line-label')).toHaveText('heard · judged not for her');
  } finally {
    await server.stop();
  }
});

test("kept voice clips: kept as the smallest file the phone makes and plays, played from the Trace; the player lets the clip's address go when it leaves (spec §10.2, §10.6)", async ({ page }) => {
  const server = await startModelServer({
    '/b/v1/messages': [sse(anthropicToolReply([{ name: 'speak', input: { text: 'Noted.' } }, { name: 'sleep', input: {} }]))],
    '/ears/audio/transcriptions': json({ text: 'Dinner is at half past six.' }),
    '/voice/audio/speech': wav,
  });
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    await setUpVoice(page, server.origin);
    await page.goto('/#/voice');
    const keep = page.getByLabel('Keep voice clips');
    await keep.check();
    await expect(savedBy(keep)).toHaveText('Saved');
    await page.goto('/#/talk');
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect.poll(() => server.bodies('/voice/audio/speech').length, { timeout: 30_000 }).toBe(1);
    await page.goto('/#/trace');
    await filterTrace(page, { kind: 'Conversation' });
    const heard = page.locator('.trace li').filter({ hasText: 'clip kept' }).first();
    // Both browsers make Opus and play Ogg.
    await expect(heard.locator('.d')).toHaveText(/ · clip kept: ogg, \d+(\.\d)? kB$/);
    await heard.locator('summary').click();
    await heard.getByRole('button', { name: 'Show what was stored' }).click();
    const src = String(await heard.locator('audio').getAttribute('src'));
    expect(src).toMatch(/^blob:/);
    /** Whether an audio element can still load the clip's address. */
    const loads = () => page.evaluate((u) => new Promise((resolve) => {
      const a = new Audio();
      a.onloadedmetadata = () => resolve('loads');
      a.onerror = () => resolve('let go');
      a.src = u;
    }), src);
    expect(await loads()).toBe('loads');
    await page.goto('/#/talk');
    await expect.poll(loads).toBe('let go');
  } finally {
    await server.stop();
  }
});

test('Keep my music playing (spec §10.1): shown only where annai can set the audio session; on, she speaks over the music (ambient), a tap listens (play-and-record), and nothing listens after her', async ({ page }) => {
  const server = await startModelServer({
    '/b/v1/messages': [sse(anthropicToolReply([{ name: 'speak', input: { text: 'There is a taco stand two miles ahead.' } }]))],
    '/ears/audio/transcriptions': json({ text: 'Where should we eat?' }),
    '/voice/audio/speech': wav,
  });
  try {
    await fakeMicrophone(page, [clipPath('where-eat')]);
    // Neither test browser has an audio session (Safari's navigator.audioSession): no switch.
    await openApp(page, '#/voice');
    await expect(page.getByRole('heading', { level: 1, name: 'Voice' })).toBeVisible();
    await expect(page.getByLabel('Listen for an answer (seconds)')).toBeVisible();
    await expect(page.getByLabel('Keep my music playing')).toHaveCount(0);
    // Safari's, as far as a test browser lets: a type annai sets, each change kept (the plugin sets one only when it changes). An init script runs in
    // a new document only: a reload, since the app's own moves are within one.
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      w.__types = [];
      let type = 'auto';
      const session = { get type() { return type; }, set type(t) { w.__types.push(t); type = t; } };
      Object.defineProperty(Navigator.prototype, 'audioSession', { configurable: true, get: () => session });
    });
    await page.reload();
    await expect(page.getByLabel('Keep my music playing')).toBeVisible();
    await setUpVoice(page, server.origin);
    await page.goto('/#/voice');
    const music = page.getByLabel('Keep my music playing');
    await expect(music).not.toBeChecked();
    await expect(page.getByText('she doesn\'t listen by herself after speaking')).toBeVisible();
    await music.check();
    await expect(savedBy(music)).toHaveText('Saved');
    await page.goto('/#/talk');
    const label = page.locator('.talk-label');
    await expect(label).toHaveText('Tap to talk');
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect.poll(() => server.bodies('/voice/audio/speech').length, { timeout: 30_000 }).toBe(1);
    await expect(label).toHaveText('Tap to talk', { timeout: 30_000 });
    const types = await page.evaluate(() => /** @type {any} */ (window).__types);
    expect(types, 'the tap\'s microphone, then her voice mixing').toEqual(expect.arrayContaining(['play-and-record', 'ambient']));
    expect(types.at(-1)).toBe('ambient');
    expect(types).not.toContain('playback');
    expect(await page.evaluate(() => /** @type {any} */ (window).__micOpens), 'the tap\'s only').toBe(1);
    expect(server.bodies('/b/v1/messages'), 'her turn ended with her words, for no model call').toHaveLength(1);
    // Saved: the screen shows it on, after a reload too.
    await page.reload();
    await page.goto('/#/voice');
    await expect(page.getByLabel('Keep my music playing')).toBeChecked();
  } finally {
    await server.stop();
  }
});

test("the tests' fake microphone opens long after the last click, as a phone's does (fakeMicrophone)", async ({ page }) => {
  await fakeMicrophone(page, [clipPath('where-eat')]);
  await openApp(page, '#/voice');
  await page.getByRole('heading', { level: 1, name: 'Voice' }).click();
  const got = await page.evaluate(async () => {
    // Waited in the page, past the 5 s in which WebKit starts new sound after a click: each call of the test's into the page counts as a click of its own.
    await new Promise((r) => { setTimeout(r, 6_000); });
    return Promise.race([
      navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks()[0].stop(); return 'opened'; }),
      new Promise((r) => { setTimeout(() => r('no answer'), 10_000); }), // a healthy one answers in under a second
    ]);
  });
  expect(got).toBe('opened');
});

test('the classic microphone closes out of view, and none opens until a tap back in view; Test the microphone ends with its screen and out of view, and claims no wait (spec §10.4)', async ({ page }) => {
  const server = await startModelServer({
    '/b/v1/messages': sse(anthropicToolReply([{ name: 'sleep', input: {} }])),
    // Not asked here: there for Custom provider to find as they are added.
    '/ears/audio/transcriptions': { status: 200, type: 'application/json', body: JSON.stringify({ text: '' }) },
    '/voice/audio/speech': longWav(1),
  });
  try {
    // A silent clip: only the close ends a listening before its own time (a tap's 8 s, the test's 15 s).
    const silent = test.info().outputPath('silent.wav');
    await writeFile(silent, encodeWav(new Float32Array(16_000), 16_000));
    await fakeMicrophone(page, [silent]);
    await setUpVoice(page, server.origin);
    const count = (/** @type {'__micOpens' | '__micStops'} */ name) => page.evaluate((n) => /** @type {any} */ (window)[n], name);
    /** @param {'hidden' | 'visible'} state */
    const view = (state) => page.evaluate((v) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
    const label = page.locator('.talk-label');
    await page.getByRole('button', { name: 'Shiori', exact: true }).click();
    await expect(label).toHaveText(/^Listening/, { timeout: 20_000 });
    await view('hidden');
    await expect(label).toHaveText('Tap to talk', { timeout: 3_000 });
    await expect.poll(() => count('__micStops'), { timeout: 3_000 }).toBe(1);
    await view('visible');
    await page.waitForTimeout(600); // long enough for a microphone that would open by itself
    expect(await count('__micOpens')).toBe(1);

    await page.goto('/#/voice');
    const test15 = page.getByRole('button', { name: 'Test the microphone' });
    const status = page.locator('div.acts:has(button:text-is("Test the microphone")) + p[role="status"]');
    await test15.click();
    await expect.poll(() => count('__micOpens')).toBe(2);
    await view('hidden');
    await expect.poll(() => count('__micStops'), { timeout: 3_000 }).toBe(2);
    await expect(test15).toBeEnabled();
    await expect(status).toHaveText('');
    await view('visible');
    await test15.click();
    await expect.poll(() => count('__micOpens')).toBe(3);
    await page.goto('/#/settings');
    await expect.poll(() => count('__micStops'), { timeout: 3_000 }).toBe(3);
  } finally {
    await server.stop();
  }
});

import { test, expect } from '@playwright/test';
import { openApp, waitForServiceWorker, addProvider, koeSetUp, startModelServer, anthropicToolReply, filterTrace, atConversation, goToHash, openTalk } from './helpers.js';

// Koe and Kokoro, K1: the text split (docs/superpowers/specs/2026-10-19-koe-kokoro-design.md).

test("Models shows Koe's two lists right after Main, each with a line on when it is used: Realtime takes realtime models, Classic chat models (the user, 2026-10-22)", async ({ page }) => {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  const roles = page.getByRole('region', { name: 'Roles' });
  await expect(roles.locator('h3')).toHaveText([
    'Main: talks with you', 'Koe · Live: hears you and speaks in one stream', 'Koe · Chat: a chat model, with Speech in and Speech out',
    'Utility: summaries and small jobs', 'Quick decision: yes-or-no checks', 'Speech in: how Shiori hears you', "Speech out: Shiori's voice",
  ]);
  const realtime = roles.locator('.role').nth(1);
  const classic = roles.locator('.role').nth(2);
  await expect(realtime.getByText('Koe uses it while voice is on and the Live chip is on. When none here can answer, Koe · Chat does.')).toBeVisible();
  await expect(realtime.getByText('Empty: Koe has no live voice, so Koe · Chat answers.', { exact: false })).toBeVisible();
  await expect(classic.getByText("Koe uses it when Live is off, while voice is off, and when Koe · Live can't answer", { exact: false })).toBeVisible();
  await expect(classic.getByText('Empty: with Live off, Shiori is one half, the main model. Add a fast model here to give her a quick voice in front.')).toBeVisible();
  // A live session takes no level and has its own wait: Realtime shows neither.
  await expect(realtime.getByLabel('Reasoning for Koe · Live')).toHaveCount(0);
  await expect(realtime.getByLabel('Wait for the first words (seconds)')).toHaveCount(0);
  await expect(classic.getByLabel('Reasoning for Koe · Chat')).toHaveValue('low');
  await expect(classic.getByLabel('Wait for the first words (seconds)')).toHaveAttribute('placeholder', '8');
  await addProvider(page, 'Custom provider', { ability: 'Chat Completions', name: 'Fast', url: 'https://fast.example.test/v1', key: 'sk-fast', model: 'fast-model', look: false });
  await expect(page.getByLabel('Add a model to Koe · Live')).toHaveCount(0);
  await page.getByLabel('Add a model to Koe · Chat').selectOption({ label: 'Fast / fast-model' });
  await page.getByRole('button', { name: 'Add to Koe · Chat' }).click();
  await expect(roles.locator('.role').nth(2).getByText('1. Fast / fast-model')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Roles' }).locator('.role').nth(2).getByText('1. Fast / fast-model')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Roles' }).locator('.role').nth(0).getByText('No models yet. Add one.')).toBeVisible();
});

/** Kokoro's line. */
const ANSWER = 'Go by eight for a table outside.';
/** The stand-ins: Koe gives the first word and asks; Kokoro answers after a while, herself, as voice is off: a card with a link, and a line. @param {number} kokoroMs */
function halves(kokoroMs) {
  const sse = (/** @type {{ name: string, input: any }[]} */ calls) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply(calls) });
  const sleep = { name: 'sleep', input: {} };
  return {
    '/koe/v1/messages': [
      sse([{ name: 'speak', input: { text: "I'm checking." } }, { name: 'tell_kokoro', input: { text: 'Is Nepenthe open now?' } }, sleep]),
      sse([{ name: 'speak', input: { text: 'Koe was asked again.' } }, sleep]),
    ],
    '/kokoro/v1/messages': [
      { ...sse([{ name: 'show', input: { card: { title: 'Nepenthe', text: 'Open till **10** tonight.', links: [{ label: 'Its page', url: 'https://nepenthe.example.test/hours' }] } } }, { name: 'speak', input: { text: ANSWER } }, sleep]), delayMs: kokoroMs },
      sse([sleep]),
    ],
  };
}

/** @param {import('@playwright/test').Page} page @param {string} text */
async function type(page, text) {
  await page.getByRole('button', { name: 'Type', exact: true }).click();
  await page.getByLabel('Message to Shiori').fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

/** Switches off "Show what the halves tell each other" in Settings → Shiori, waits for it to save, and goes back to the conversation. @param {import('@playwright/test').Page} page */
async function hideHalves(page) {
  await page.goto('/#/shiori');
  await page.getByLabel('Show what the halves tell each other').uncheck();
  await expect(page.locator('.saving', { hasText: 'Show what the halves tell each other' }).locator('.saved')).toHaveText('Saved');
  await openTalk(page); // her bar is on a trip's screens only: back to the conversation
}

test('a typed question with voice off: Koe\'s bubble at once, the "Kokoro is working" sign, then Kokoro\'s card, its link there, and her line, each once and labelled hers; Koe is not asked again', async ({ page }) => {
  const llm = await startModelServer(halves(2500));
  try {
    await koeSetUp(page, llm.origin);
    await hideHalves(page);
    await type(page, 'Is Nepenthe open?');
    const said = page.locator('.convo .shiori p');
    await expect(said.first()).toHaveText("I'm checking.");
    const sign = page.getByRole('status').filter({ hasText: /^(Thinking…|Working on|Sending…|Waiting)/ });
    await expect(sign).toBeVisible();
    await expect(said.last()).toHaveText(ANSWER, { timeout: 15_000 });
    await expect(sign).toBeHidden();
    await expect(page.locator('.talk-label')).toHaveText('Tap to talk');
    await expect(page.locator('.convo > li')).toHaveCount(4);
    await expect(page.locator('.convo .system-line, .convo .halves-note')).toHaveCount(0);
    await expect(page.locator('.convo').getByRole('link', { name: 'Its page' })).toHaveAttribute('href', 'https://nepenthe.example.test/hours');
    await expect(page.locator('.convo .shiori', { hasText: ANSWER }).locator('.line-label')).toHaveText(/^Kokoro directly/);
    expect(llm.bodies('/koe/v1/messages').length).toBe(1);
    expect(llm.bodies('/kokoro/v1/messages')[0].system.at(-1).text).toContain('# Working behind Koe');
  } finally {
    await llm.stop();
  }
});

// The user, 2026-11-16: "when kokoro is thinking and koe is ready, it currently says your turn. maybe that is confusing? maybe put thinking".
test("while Kokoro works behind a Koe that waits (one that didn't pass the line on, so it waits for her note), the dock says Thinking, not Your turn; once she is done, nothing waits", async ({ page }) => {
  const sse = (/** @type {{ name: string, input: any }[]} */ calls) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply(calls) });
  const wait = { name: 'wait', input: { seconds: 60 } };
  /** @type {() => void} */
  let release = () => {};
  const kokoroAnswers = new Promise((r) => { release = () => r(undefined); });
  const llm = await startModelServer({
    '/koe/v1/messages': [
      sse([{ name: 'speak', input: { text: 'Let me look.' } }, wait]),
      sse([{ name: 'speak', input: { text: "Good news: it's open till 10 tonight." } }, wait]),
      sse([wait]),
    ],
    '/kokoro/v1/messages': [
      { ...sse([{ name: 'tell_koe', input: { text: 'Nepenthe is open till 10 tonight (nepenthe.com).' } }, { name: 'sleep', input: {} }]), until: kokoroAnswers },
      sse([{ name: 'sleep', input: {} }]),
    ],
  });
  try {
    await koeSetUp(page, llm.origin);
    await type(page, 'Is Nepenthe open?');
    const label = page.locator('.talk-label');
    await expect(page.locator('.convo .shiori p').first()).toHaveText('Let me look.');
    await expect(page.getByRole('status').filter({ hasText: /^(Thinking…|Working on|Sending…|Waiting)/ })).toBeVisible();
    await expect(label).toHaveText('Tap to talk'); // Kokoro's Thinking… is in the sign
    // Koe's wait for the traveller isn't rest: on home the whole bar shows, with the sign (her wait is seen; with voice on, a question said aloud can be stopped).
    await goToHash(page, '#/trips');
    await expect(page.getByRole('heading', { level: 1, name: 'Trips', exact: true })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: /^(Thinking…|Working on|Sending…|Waiting)/ })).toBeVisible();
    await expect(page.locator('.dock .dock-row')).toBeVisible();
    await openTalk(page);
    release();
    await expect(page.locator('.convo .shiori p').last()).toHaveText("Good news: it's open till 10 tonight.", { timeout: 15_000 });
    await expect(page.getByRole('status').filter({ hasText: /^(Thinking…|Working on|Sending…|Waiting)/ })).toBeHidden();
    await expect(label).toHaveText('Tap to talk');
  } finally {
    release();
    await llm.stop();
  }
});

// Home shows its whole dock while she isn't asleep or offline; Kokoro's work behind a Koe that sleeps or is offline shows on
// home as the sign alone, where the dock's words, Thinking now, are the conversation's (the main session told the user, 2026-11-16).
test("on home, while Kokoro works behind a Koe that has gone to sleep, only the sign shows: the dock's words say Thinking in the conversation, and home's dock stays at rest", async ({ page }) => {
  const llm = await startModelServer(halves(8000));
  try {
    await koeSetUp(page, llm.origin);
    await type(page, 'Is Nepenthe open?');
    const sign = page.getByRole('status').filter({ hasText: /^(Thinking…|Working on|Sending…|Waiting)/ });
    // Koe has answered and its turn is over: the sign carries Kokoro's Thinking…, and "Tap to talk" is under her.
    await expect(page.locator('.convo .shiori p').first()).toHaveText("I'm checking.");
    await expect(sign).toBeVisible();
    await expect(page.locator('.talk-label')).toHaveText('Tap to talk'); // Koe asleep behind Kokoro, whose Thinking… is in the sign
    await goToHash(page, '#/trips');
    await expect(page.locator('body')).toHaveClass(/\bhome\b/);
    await expect(sign).toBeVisible();
    // Read once, while Kokoro's turn is held (8 s): a check that retries would pass once it was over and the dock was at rest anyway.
    expect(await page.evaluate(() => [document.body.classList.contains('dock-busy'), getComputedStyle(/** @type {Element} */ (document.querySelector('.dock-row'))).display])).toEqual([false, 'none']);
  } finally {
    await llm.stop();
  }
});

test("Trace shows both halves' turns and their notes; the notes show in the conversation by default, and Settings → Shiori hides them", async ({ page }) => {
  const llm = await startModelServer(halves(300));
  try {
    await koeSetUp(page, llm.origin);
    await type(page, 'Is Nepenthe open?');
    await expect(page.locator('.convo .shiori p').last()).toHaveText(ANSWER, { timeout: 15_000 });
    await goToHash(page, '#/trace');
    await filterTrace(page, { kind: 'Halves' });
    await expect(page.getByText('Koe to Kokoro · append · Is Nepenthe open now?')).toBeVisible();
    await filterTrace(page, { kind: 'Models', type: 'model.turn' });
    await expect(page.getByText(/Koe · koe-classic: Koe stand-in \/ koe-model · 1 attempt/).first()).toBeVisible();
    await expect(page.getByText(/Kokoro · main: Kokoro stand-in \/ kokoro-model · 1 attempt/).first()).toBeVisible();
    // On by default (the user, 2026-10-23: "always on by default and able to be turned off in the settings"), and no switch on the conversation.
    await page.goto('/#/talk');
    await atConversation(page);
    await expect(page.locator('.convo .halves-note').filter({ hasText: 'Koe to Kokoro: Is Nepenthe open now?' })).toBeVisible();
    await expect(page.getByLabel('Show what the halves tell each other')).toHaveCount(0);
    await page.goto('/#/shiori');
    const toggle = page.getByLabel('Show what the halves tell each other');
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect(page.getByRole('status').filter({ hasText: 'Saved' }).first()).toBeVisible();
    await page.goto('/#/talk');
    await atConversation(page);
    await expect(page.locator('.convo .shiori p').last()).toHaveText(ANSWER);
    await expect(page.locator('.convo .halves-note')).toHaveCount(0);
    await page.reload();
    await atConversation(page);
    await expect(page.locator('.convo .shiori p').last()).toBeVisible();
    await expect(page.locator('.convo .halves-note')).toHaveCount(0);
    await page.goto('/#/shiori');
    await expect(page.getByLabel('Show what the halves tell each other')).not.toBeChecked();
  } finally {
    await llm.stop();
  }
});

test("the halves' notes are notes of their own, set apart from her reminders; annai's blocks to them stay in the Trace; the announcer says her lines, never the notes or what you typed (fix pass 2, item 9)", async ({ page }) => {
  const llm = await startModelServer(halves(300));
  try {
    await koeSetUp(page, llm.origin);
    await page.goto('/#/talk');
    await atConversation(page);
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      const announcer = /** @type {HTMLElement} */ (document.querySelector('main [aria-live="polite"]'));
      w.announced = [];
      new MutationObserver(() => w.announced.push(announcer.textContent)).observe(announcer, { childList: true, characterData: true, subtree: true });
    });
    await type(page, 'Is Nepenthe open?');
    await expect(page.locator('.convo .shiori p').last()).toHaveText(ANSWER, { timeout: 15_000 });
    const notes = page.locator('.convo .halves-note');
    // Each ends with the model that wrote it (phone-fixes-1 item 12).
    await expect(notes).toHaveText([/^Koe to Kokoro: Is Nepenthe open now\?/]); // hers to Koe come with voice on (koe-voice.spec.js)
    await expect(notes.locator('.by')).toHaveCount(1);
    expect(await notes.first().evaluate((el) => [el.classList.contains('system-line'), getComputedStyle(el).borderTopStyle])).toEqual([false, 'dashed']);
    await expect(page.locator('.convo li', { hasText: /^annai to / })).toHaveCount(0);
    expect(await page.evaluate(() => /** @type {any} */ (window).announced)).toEqual(["Shiori: I'm checking.", 'Shiori: Nepenthe Open till 10 tonight. Its page (nepenthe.example.test)', `Shiori: ${ANSWER}`]);
  } finally {
    await llm.stop();
  }
});

test("the sign's Stop ends Kokoro's turn and leaves Koe: Koe's note of it wakes nothing, its next turn has it, and Koe still talks", async ({ page }) => {
  // After the Stop, "Kokoro was stopped" is written for Koe's next turn and wakes nothing (a Stop means quiet: the main session's call B1 (a) on the tap
  // plan's check, 2026-12-17). The stand-in answers Koe by turn: its second reply is the one for "Thanks", and that request carries the note.
  const reply = (/** @type {string} */ text) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply([{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }]) });
  const routes = halves(20_000);
  const llm = await startModelServer({ ...routes, '/koe/v1/messages': [routes['/koe/v1/messages'][0], reply("You're welcome.")] });
  try {
    await koeSetUp(page, llm.origin);
    await type(page, 'Is Nepenthe open?');
    const said = page.locator('.convo .shiori p');
    await expect(said.first()).toHaveText("I'm checking.");
    const sign = page.getByRole('status').filter({ hasText: /^(Thinking…|Working on|Sending…|Waiting)/ });
    await expect(sign).toBeVisible();
    await page.getByRole('button', { name: 'Stop Shiori' }).click();
    await expect(sign).toBeHidden();
    await expect(page.getByRole('button', { name: 'Stop Shiori' })).toBeHidden(); // the Stop is gone with her work
    // No turn of Koe's on the note: the note is written before Koe's next turn reads it, so there is nothing to wait for with a clock. Had it woken Koe, that turn
    // would have taken the stand-in's second reply and "Thanks" would be a third request.
    await expect(said).toHaveText(["I'm checking."]);
    await expect(page.getByText("Shiori can't reach her model")).toHaveCount(0);
    // Koe still talks, and its next request has the note, and is the one for "Thanks".
    await type(page, 'Thanks');
    await expect(said.last()).toHaveText("You're welcome.");
    expect(llm.bodies('/koe/v1/messages').length).toBe(2);
    expect(JSON.stringify(llm.bodies('/koe/v1/messages')[1].messages.at(-1))).toContain('Thanks');
    expect(JSON.stringify(llm.bodies('/koe/v1/messages')[1].messages)).toContain('Kokoro was stopped.');
  } finally {
    await llm.stop();
  }
});

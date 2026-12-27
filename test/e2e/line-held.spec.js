// What the traveller sends while Shiori works is in the log the moment it is sent (loop.js holdLine), so a phone that closes annai loses none of it. The browser is closed
// whole here (its context, on a profile kept on disk), not the page reloaded, and opened again on the same profile: a closed app started again. The app's own
// boot, store and service worker, with the model stand-in.
import { test, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startModelServer, anthropicToolReply, modelSetUp, koeSetUp, openApp, startTrip, writeEvent, FIRST_DRAW } from './helpers.js';

const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
const speak = (/** @type {string} */ text) => ({ name: 'speak', input: { text } });
const sleep = { name: 'sleep', input: {} };
/** A request that never gets its answer. */
const held = () => ({ ...sse(anthropicToolReply([speak('Never said.'), sleep])), until: new Promise(() => {}) });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** Types a line to Shiori. @param {import('@playwright/test').Page} page @param {string} words */
async function type(page, words) {
  await page.getByRole('button', { name: 'Type', exact: true }).click();
  await page.getByLabel('Message to Shiori').fill(words);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.type-sheet')).toBeHidden();
}
/** How many entries of a type the conversation's log holds. @param {import('@playwright/test').Page} page @param {string} trip @param {string} kind @returns {Promise<number>} */
const entries = (page, trip, kind) => page.evaluate(async ({ trip, kind }) => {
  const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
  const store = await createIdbStore();
  const events = await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(trip, { types: [kind] }));
  store.close();
  return events.length;
}, { trip, kind });
/** The user's lines in the chat, in order. @param {import('@playwright/test').Page} page */
const lines = (page) => page.locator('.convo').getByText(/^(Is Nepenthe open\?|And the museum\?)$/).allTextContents();

for (const halves of [false, true]) {
  test(`a line typed and a photo taken while her request hangs, then annai is closed and started again, hours later: both are in the chat with the time they were sent, and answered, once (${halves ? 'two halves' : 'one Shiori'})`, async ({ playwright, browserName }, testInfo) => {
    test.setTimeout(180_000);
    const answer = sse(anthropicToolReply([speak('Nepenthe till ten; the museum from nine; a lovely photo.'), sleep]));
    const quiet = sse(anthropicToolReply([sleep]));
    const llm = await startModelServer(halves ? { '/kokoro/v1/messages': [held(), answer, quiet], '/koe/v1/messages': [held(), quiet] } : { '/b/v1/messages': [held(), answer, quiet] });
    const dir = await mkdtemp(join(tmpdir(), 'annai-profile-'));
    const { baseURL, proxy, locale, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
    const start = () => playwright[/** @type {'chromium' | 'webkit'} */ (browserName)].launchPersistentContext(dir, { baseURL, proxy, locale, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
    let context = await start();
    try {
      let page = context.pages()[0] ?? await context.newPage();
      if (halves) await koeSetUp(page, llm.origin);
      else await modelSetUp(page, llm.origin);
      const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
      const main = halves ? '/kokoro/v1/messages' : '/b/v1/messages';
      await type(page, 'Is Nepenthe open?');
      await expect.poll(() => llm.bodies(main).length, { timeout: 30_000 }).toBe(1);
      await type(page, 'And the museum?');
      await page.locator('#dock-camera').setInputFiles({ name: 'gate.png', mimeType: 'image/png', buffer: PNG });
      // The chat shows them once a turn takes them, as ever; the log has them now, the photo twice: as it came, and once it was kept.
      await expect.poll(() => entries(page, trip, 'msg.held'), { timeout: 30_000 }).toBe(4);
      expect(await entries(page, trip, 'msg.user')).toBe(1);
      expect(await lines(page)).toEqual(['Is Nepenthe open?']);
      await context.close();

      context = await start();
      await context.clock.install({ time: Date.now() + 3 * 3_600_000 }); // three hours later, so what waited is late
      page = context.pages()[0] ?? await context.newPage();
      await openApp(page, `#/trip/${encodeURIComponent(trip)}/talk`);
      const convo = page.locator('.convo');
      await expect(convo.getByText('Nepenthe till ten; the museum from nine; a lovely photo.')).toBeVisible({ timeout: 60_000 });
      expect(await lines(page)).toEqual(['Is Nepenthe open?', 'And the museum?']);
      await expect(convo.getByText(/^typed · ([A-Z][a-z]{2} \d{1,2}, )?\d{1,2}:\d\d(\s?[AP]M)?$/)).toHaveCount(1); // the line that waited; the first says only how it came
      await expect(convo.getByText(/^typed$/)).toHaveCount(1);
      const asked = llm.bodies(main);
      expect(asked.length).toBe(2);
      const sent = JSON.stringify(asked[1].messages);
      for (const words of ['Is Nepenthe open?', 'And the museum?']) expect(sent.split(words).length, words).toBe(2);
      expect(sent).toMatch(/\[the user sent this at [^\]]+, not now\] And the museum\?/);
      expect(sent).toMatch(/annai restarted before you answered\.[^\[]+The user's last message above was sent at [A-Z][a-z]{2} \d{4}-\d\d-\d\d/); // the first, in the conversation already
      expect(sent).not.toContain("didn't reach you");
      expect(sent).toMatch(/The photo .{2,4}\/trip\/files\/gate\.webp/); // this stand-in's model takes no pictures: its line is what she reads
      expect([await entries(page, trip, 'msg.user'), await entries(page, trip, 'msg.held')]).toEqual([3, 4]);

      // Started once more, nothing is left to do.
      await context.close();
      context = await start();
      page = context.pages()[0] ?? await context.newPage();
      await openApp(page, `#/trip/${encodeURIComponent(trip)}/talk`);
      await expect(page.locator('.convo').getByText('Nepenthe till ten; the museum from nine; a lovely photo.')).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(3000); // longer than the open and the plugins' start take here: a take-up would have asked by now
      expect(llm.bodies(main).length).toBe(2);
      expect(await lines(page)).toEqual(['Is Nepenthe open?', 'And the museum?']);
    } finally {
      await context.close();
      await rm(dir, { recursive: true, force: true });
      await llm.stop();
    }
  });
}

test('words sent with two photos and one from the camera button, and annai is closed while it still keeps them: started again, the words are in the chat and answered, once, each line says what was not sent, and she is told where the one that was kept is', async ({ playwright, browserName }, testInfo) => {
  test.setTimeout(180_000);
  const answer = sse(anthropicToolReply([speak("Your photos didn't reach me. Can you send them again?"), sleep]));
  const llm = await startModelServer({ '/b/v1/messages': [answer, sse(anthropicToolReply([sleep]))] });
  const dir = await mkdtemp(join(tmpdir(), 'annai-profile-'));
  const { baseURL, proxy, locale, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const start = () => playwright[/** @type {'chromium' | 'webkit'} */ (browserName)].launchPersistentContext(dir, { baseURL, proxy, locale, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
  let context = await start();
  try {
    let page = context.pages()[0] ?? await context.newPage();
    await modelSetUp(page, llm.origin);
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    // A phone takes seconds to make a photo's kept copy: here the first is made as ever, and every later one is never done.
    await page.evaluate(() => {
      const real = window.createImageBitmap.bind(window);
      let made = 0;
      window.createImageBitmap = /** @type {any} */ ((/** @type {[any]} */ ...a) => (made++ ? new Promise(() => {}) : real(...a)));
    });
    const photo = (/** @type {string} */ name) => ({ name, mimeType: 'image/png', buffer: PNG });
    await page.getByRole('button', { name: 'Type', exact: true }).click();
    await page.getByLabel('Give Shiori photos or files').setInputFiles([photo('dish.png'), photo('menu.png')]);
    await page.getByLabel('Message to Shiori').fill('Is this dish vegetarian?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('nav.dock').getByText('Keeping 2 of 2…')).toBeVisible({ timeout: 30_000 });
    await page.locator('#dock-camera').setInputFiles(photo('gate.png'));
    await expect.poll(() => entries(page, trip, 'msg.held'), { timeout: 30_000 }).toBe(2);
    expect([await entries(page, trip, 'msg.user'), llm.bodies('/b/v1/messages').length]).toEqual([0, 0]);
    await page.waitForTimeout(1500); // whatever the box's words left in local storage is on WebKit's disk (within half a second)
    await context.close();

    context = await start();
    page = context.pages()[0] ?? await context.newPage();
    await openApp(page, `#/trip/${encodeURIComponent(trip)}/talk`);
    // Sent, though its files were not: the words are not back in the box as well, to be sent twice.
    await expect(page.getByLabel('Message to Shiori')).toHaveValue('');
    const convo = page.locator('.convo');
    await expect(convo.getByText("Your photos didn't reach me. Can you send them again?")).toBeVisible({ timeout: 60_000 });
    await expect(convo.locator('.you')).toHaveText([/^Is this dish vegetarian\?typed · 2 files weren't sent$/, /^\(a photo\)1 file wasn't sent$/]);
    const sent = JSON.stringify(llm.bodies('/b/v1/messages')[0].messages);
    expect(sent).toContain("2 photos or files the user sent here didn't reach you");
    expect(sent).toContain("A photo or file the user sent here didn't reach you");
    // Where she is told to look: the one that was kept.
    const kept = await page.evaluate(async (id) => {
      const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
      const store = await createIdbStore();
      const files = await store.tx(['files'], 'readonly', (/** @type {any} */ t) => t.listFiles(id, '/files/'));
      store.close();
      return files.map((/** @type {any} */ f) => f.path);
    }, trip);
    expect(kept).toEqual(['/files/dish.webp']);
    expect([await entries(page, trip, 'msg.user'), llm.bodies('/b/v1/messages').length]).toEqual([2, 1]);

    // Started once more, nothing is left to do.
    await context.close();
    context = await start();
    page = context.pages()[0] ?? await context.newPage();
    await openApp(page, `#/trip/${encodeURIComponent(trip)}/talk`);
    await expect(page.locator('.convo').getByText("Your photos didn't reach me. Can you send them again?")).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(3000); // longer than the open and the plugins' start take here: a take-up would have asked by now
    expect([await entries(page, trip, 'msg.user'), llm.bodies('/b/v1/messages').length]).toEqual([2, 1]);
  } finally {
    await context.close();
    await rm(dir, { recursive: true, force: true });
    await llm.stop();
  }
});

test('a line typed and not sent waits in the closed box when annai restarts, and when annai was closed whole, on whatever screen it opens; a tap on Type has it, as tall as it was; sent, it goes once, and no later box has it', async ({ playwright, browserName }, testInfo) => {
  test.setTimeout(180_000);
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([speak('Nepenthe till ten.'), sleep])), sse(anthropicToolReply([speak('From eight.'), sleep]))] });
  const dir = await mkdtemp(join(tmpdir(), 'annai-profile-'));
  const { baseURL, proxy, locale, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const start = () => playwright[/** @type {'chromium' | 'webkit'} */ (browserName)].launchPersistentContext(dir, { baseURL, proxy, locale, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
  let context = await start();
  try {
    let page = context.pages()[0] ?? await context.newPage();
    const box = () => page.getByLabel('Message to Shiori');
    const typeButton = () => page.getByRole('button', { name: 'Type', exact: true });
    const height = async () => Math.round((await box().boundingBox())?.height ?? 0);
    await modelSetUp(page, llm.origin);
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    const talk = `#/trip/${encodeURIComponent(trip)}/talk`;
    const words = 'Is Nepenthe open?\nAnd the museum?\nAnd the pier?';
    await typeButton().click();
    await box().fill(words);
    await expect.poll(height).toBe(96); // three lines, as dock-text.spec.js measures them

    // As Restart now and a plugin turned off do.
    await page.reload();
    await expect(typeButton()).toBeVisible(FIRST_DRAW);
    await expect(box()).toBeHidden();
    await expect(typeButton()).toHaveAttribute('aria-expanded', 'false');
    await typeButton().click();
    await expect(box()).toBeFocused();
    await expect(box()).toHaveValue(words);
    await expect.poll(height).toBe(96);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.convo').getByText('Nepenthe till ten.')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.convo .you')).toHaveCount(1);
    await page.reload();
    await expect(page.locator('.convo').getByText('Nepenthe till ten.')).toBeVisible(FIRST_DRAW);
    await typeButton().click();
    await expect(box()).toHaveValue('');

    await box().fill('And a café?');
    await page.waitForTimeout(1500); // WebKit writes local storage to the disk within half a second (SQLiteStorageArea's transactionDuration), three times over
    await context.close();
    context = await start();
    page = context.pages()[0] ?? await context.newPage();
    // Off a trip no bar comes up over them.
    await openApp(page, '#/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings', exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Shiori' })).toBeHidden();
    await openApp(page, talk);
    await expect(page.locator('.convo .you')).toHaveCount(1); // not sent by itself
    await expect(box()).toBeHidden();
    expect(JSON.stringify(llm.bodies('/b/v1/messages'))).not.toContain('café');
    await typeButton().click();
    await expect(box()).toHaveValue('And a café?');
    await page.keyboard.type(' Now?'); // the caret stands after them
    await expect(box()).toHaveValue('And a café? Now?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.convo').getByText('From eight.')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.convo .you')).toHaveCount(2);
    await page.reload();
    await expect(page.locator('.convo').getByText('From eight.')).toBeVisible(FIRST_DRAW);
    await expect(page.locator('.convo .you')).toHaveCount(2);
    await typeButton().click();
    await expect(box()).toHaveValue('');
  } finally {
    await context.close();
    await rm(dir, { recursive: true, force: true });
    await llm.stop();
  }
});

test('a photo from the camera button that annai was still keeping while the phone had it frozen for hours says when it was taken, to her and in the chat', async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([speak('A gate.'), sleep]))] });
  try {
    await page.clock.install(); // before the app, which takes Date.now as it starts
    await modelSetUp(page, llm.origin);
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    // Keeping it waits, as on a phone that froze the page: nothing of annai's runs until the clock has jumped.
    await page.evaluate(() => {
      const real = window.createImageBitmap.bind(window);
      const door = new Promise((r) => { /** @type {any} */ (window).thaw = r; });
      window.createImageBitmap = /** @type {any} */ (async (/** @type {[any]} */ ...a) => { await door; return real(...a); });
    });
    await page.locator('#dock-camera').setInputFiles({ name: 'gate.png', mimeType: 'image/png', buffer: PNG });
    await expect.poll(() => entries(page, trip, 'msg.held'), { timeout: 30_000 }).toBe(1);
    await page.clock.setSystemTime(Date.now() + 3 * 3_600_000); // the time moves on, no timer of the page runs for it
    await page.evaluate(() => /** @type {any} */ (window).thaw());
    await expect(page.locator('.convo').getByText('A gate.')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.convo .you')).toHaveText([/^\(a photo\)([A-Z][a-z]{2} \d{1,2}, )?\d{1,2}:\d\d(\s?[AP]M)?$/]);
    expect(JSON.stringify(llm.bodies('/b/v1/messages')[0].messages)).toMatch(/\[the user sent this at [^\]]+, not now\] \(a photo\)/);
  } finally {
    await llm.stop();
  }
});

test('a photo or files alone that were never sent say so in the words of the screens, not in what the log keeps for her model', async ({ page }) => {
  await openApp(page, '#/trips');
  await startTrip(page, 'Kyoto');
  const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
  await writeEvent(page, trip, { type: 'msg.user', data: { text: '(a photo)', line: 'l-1', coming: 1 } });
  await writeEvent(page, trip, { type: 'msg.user', data: { text: '(files)', line: 'l-2', coming: 3 } });
  // A recording annai was closed with, and words the phone's dictation gave, both taken up later: their claim is their own id.
  await writeEvent(page, trip, { type: 'msg.user', data: { text: '[audio, not transcribed]', line: 's-1', claim: 's-1' } });
  await writeEvent(page, trip, { type: 'msg.user', data: { text: 'And the museum?', line: 's-2', claim: 's-2' } });
  await page.evaluate(() => localStorage.setItem('annai.ui', 'ja'));
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/talk`);
  await page.reload();
  await expect(page.locator('.convo .you')).toHaveText(['（写真）ファイル1件を送れませんでした', 'ファイル3件を送れませんでした', '…音声 · 文字起こしなし', 'And the museum?音声']);
});

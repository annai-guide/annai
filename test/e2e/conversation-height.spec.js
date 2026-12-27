import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openApp, startTrip, writeRecords, writeEvent, putFile, goToHash, modelSetUp, startModelServer, anthropicToolReply } from './helpers.js';
import { FIRST_DRAW } from './helpers.js';

// A line that records what happened ("Shiori set the dates", the hand-over's Undo line) keeps one height in every state: with its Undo
// button (44 px) and without it, so the lines above it don't move under the user's finger when it changes. Nothing keeps the page's place
// itself (overflow-anchor is off), so what moves is measured on the screen: a line above, in the viewport, before and after.
test.use({ viewport: { width: 360, height: 640 } });

const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
const START = '2031-05-10';
const END = '2031-05-12';
const box = (/** @type {import('@playwright/test').Page} */ page) => page.getByLabel('Message to Shiori');

/**
 * n lines of hers in a conversation's log: nothing in them is owed an answer, so a reload wakes no turn.
 * @param {import('@playwright/test').Page} page @param {string} scope @param {string} tag @param {number} n
 */
async function lines(page, scope, tag, n) {
  await page.evaluate(async ({ scope, tag, n }) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { logEvent } = await load('/src/core/events.js');
    const store = await createIdbStore();
    for (let i = 0; i < n; i++) await logEvent(store, scope, { type: 'out.speak', actor: 'shiori', data: { id: `${tag}-${i}`, text: `${tag} ${i}` } });
    store.close();
  }, { scope, tag, n });
}

/** Where a line is on the screen (px from the viewport's top), as the user sees it: the line n places from the record line, above (-1) or below. @param {import('@playwright/test').Page} page @param {string} line its selector @param {number} n */
const where = (page, line, n) => page.evaluate(([line, n]) => {
  let el = document.querySelector(/** @type {string} */ (line));
  for (let i = 0; i < Math.abs(/** @type {number} */ (n)); i++) el = el ? (/** @type {number} */ (n) < 0 ? el.previousElementSibling : el.nextElementSibling) : null;
  return el ? Math.round(el.getBoundingClientRect().top * 10) / 10 : null;
}, /** @type {[string, number]} */ ([line, n]));

/** Waits until a value stops changing: a redraw has settled. @param {() => Promise<unknown>} read */
async function settled(read) {
  let last = await read();
  await expect.poll(async () => { const now = await read(); const same = JSON.stringify(now) === JSON.stringify(last); last = now; return same; }, { intervals: [150], timeout: 10_000 }).toBe(true);
}

// The unit tests (talk-earlier.test.js) count the lines; here the page has a real layout, a finger's button and photos that take their height as they load.
test('Earlier lines brings the lines before the newest 400 above what is being read, which stays where it is, as their photos load too', async ({ page }) => {
  test.slow(); // 420 lines written one by one, and drawn twice
  await openApp(page, '#/trips');
  const id = await startTrip(page, 'Testville');
  await lines(page, id, 'Old', 10);
  await putFile(page, id, '/files/pier.jpg', await readFile(new URL('../fixtures/photos/upright.jpg', import.meta.url)), 'image/jpeg');
  for (let i = 0; i < 3; i++) await writeEvent(page, id, { type: 'out.show', data: { id: `card-${i}`, card: { title: `The pier ${i}`, image: '/trip/files/pier.jpg' } } });
  await lines(page, id, 'Line', 400);
  for (let i = 0; i < 20; i++) await writeEvent(page, id, { type: 'model.turn', data: { tag: 'utility', cost: 0.01 } }); // calls with a price: the line above the list says what they cost
  // The photos of the older cards wait until their lines are in front, so they take their height under what is being read.
  await page.evaluate(async () => {
    const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
    const { read } = Workspace.prototype;
    const held = new Promise((go) => { /** @type {any} */ (window).letPhotos = go; });
    Workspace.prototype.read = async function (/** @type {string} */ scope, /** @type {string} */ path, /** @type {any[]} */ ...rest) {
      if (path === '/files/pier.jpg') await held;
      return read.call(this, scope, path, ...rest);
    };
  });
  await goToHash(page, `#/trip/${id}/talk`);
  await expect(page.locator('.convo > li')).toHaveCount(400, FIRST_DRAW);
  await expect(page.locator('.convo > li').last()).toBeInViewport(); // after the conversation's own first scroll to its end
  const button = page.getByRole('button', { name: 'Earlier lines', exact: true });
  // To the top, by the user's own scroll.
  await page.evaluate(() => { dispatchEvent(new Event('wheel')); scrollTo(0, 0); });
  await expect(button).toBeInViewport();
  await expect(page.locator('.convo > li').last()).not.toBeInViewport();
  expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  const top = () => page.locator('.convo > li').filter({ hasText: /Line 0$/ }).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const before = await top();
  await button.click();
  await expect(page.locator('.convo > li')).toHaveCount(413, FIRST_DRAW);
  await expect(button).toHaveCount(0); // nothing is older
  await settled(top);
  expect(await page.locator('.convo .card-image').evaluateAll((all) => all.filter((img) => /** @type {HTMLImageElement} */ (img).naturalWidth > 0).length)).toBe(0); // none is in yet
  await page.evaluate(() => /** @type {any} */ (window).letPhotos());
  await expect.poll(() => page.locator('.convo .card-image').evaluateAll((all) => all.filter((img) => /** @type {HTMLImageElement} */ (img).naturalHeight > 0 && img.getBoundingClientRect().height > 40).length)).toBe(3);
  await settled(top);
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1); // a device pixel's rounding
  // The cost line above the list takes its height only when the spend is read, after the screen is drawn: a line that grows there moves nothing either.
  await expect(page.locator('.screen > p.sub')).toContainText('$0.20');
  await page.locator('.screen > p.sub').evaluate((el) => el.append(document.createElement('br'), 'and more'));
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await settled(top);
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
  // Their own scroll moves it again, up to the first line.
  await page.evaluate(() => { dispatchEvent(new Event('wheel')); scrollTo(0, 0); });
  await expect(page.locator('.convo > li').first()).toBeInViewport();
  await expect(page.locator('.convo > li').first()).toContainText('Old 0');
});

/** Three frames: what a move of the page sends has come, and at-end.js has put a turned page back. @param {import('@playwright/test').Page} page */
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));

/** Something comes at the conversation's end, this tall, as a line of hers or a photo that loads does. @param {import('@playwright/test').Page} page @param {number} px */
const comes = async (page, px) => {
  await page.evaluate((px) => {
    const li = document.createElement('li');
    li.style.height = `${px}px`;
    document.querySelector('.convo')?.append(li);
  }, px);
  await frames(page);
};

/** @param {import('@playwright/test').Page} page */
const atItsEnd = (page) => page.evaluate(() => innerHeight + scrollY >= document.documentElement.scrollHeight - 1);

// A tap on an iPhone's status bar goes to the top with no wheel, touch or key: the page's own scroll is all it sends, as scrollTo does.
test("a tap on an iPhone's status bar goes to the top and stays there, though something at the end takes its height", async ({ page }) => {
  await openApp(page, '#/trips');
  const id = await startTrip(page, 'Testville');
  await lines(page, id, 'Line', 40);
  await goToHash(page, `#/trip/${id}/talk`);
  await expect(page.locator('.convo > li')).toHaveCount(40, FIRST_DRAW);
  await expect(page.locator('.convo > li').last()).toBeInViewport(); // at its end, as it opens
  await frames(page);
  await page.evaluate(() => scrollTo(0, 0));
  await expect(page.locator('.convo > li').last()).not.toBeInViewport();
  await comes(page, 600);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

// The page gets shorter at its foot, which the conversation's lines don't see: it stands at its new end, and what comes there is still followed.
test('the type box opens at the end, a line comes and the box closes: what takes its height there after is followed', async ({ page }) => {
  await openApp(page, '#/trips');
  const id = await startTrip(page, 'Testville');
  await lines(page, id, 'Line', 40);
  await goToHash(page, `#/trip/${id}/talk`);
  await expect(page.locator('.convo > li')).toHaveCount(40, FIRST_DRAW);
  await expect.poll(() => atItsEnd(page)).toBe(true);
  const type = page.getByRole('button', { name: 'Type', exact: true });
  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  const shut = await height();
  await type.click();
  await expect.poll(height).toBeGreaterThan(shut); // the page makes room for the box
  await expect.poll(() => atItsEnd(page)).toBe(true);
  await comes(page, 50);
  await expect.poll(() => atItsEnd(page)).toBe(true);
  const open = await height();
  await type.click();
  await expect.poll(height).toBeLessThan(open); // the box is gone: the page is shorter at its foot
  await frames(page);
  await comes(page, 600);
  await expect.poll(() => atItsEnd(page)).toBe(true);
});

// A turn gives the page another size: lines wrap less or more, and at-end.js puts the page back at its end. The conversation still holds that end after.
test("a turn of the phone keeps the conversation's end: what takes its height there after is followed", async ({ page }) => {
  await openApp(page, '#/trips');
  const id = await startTrip(page, 'Testville');
  await lines(page, id, 'A line long enough to wrap over more rows on a phone held upright than on one turned on its side, so that the page is shorter there, number', 40);
  await goToHash(page, `#/trip/${id}/talk`);
  await expect(page.locator('.convo > li')).toHaveCount(40, FIRST_DRAW);
  await expect.poll(() => atItsEnd(page)).toBe(true);
  for (const size of [{ width: 640, height: 360 }, { width: 360, height: 640 }]) {
    await frames(page);
    await page.setViewportSize(size);
    await expect.poll(() => atItsEnd(page)).toBe(true);
    await frames(page);
    await comes(page, 600);
    await expect.poll(() => atItsEnd(page)).toBe(true);
  }
});

test('Shiori set the dates keeps its height with and without its Undo: a tap on Undo at the end of a long conversation moves nothing above it', async ({ page }) => {
  await openApp(page, '#/trips');
  const id = await startTrip(page, 'Testville');
  await lines(page, id, 'Earlier', 20);
  await writeRecords(page, id, { patch: { '/trip.json': { start: START, end: END } }, author: 'shiori' });
  await goToHash(page, `#/trip/${id}/talk`);
  await page.reload();
  const line = page.locator('.dates-line');
  await expect(line.getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect(page.locator('.convo > li')).toHaveCount(21);
  // The page is longer than the screen, and at its end.
  await expect.poll(() => page.evaluate(() => [document.documentElement.scrollHeight > 2 * innerHeight, innerHeight + scrollY >= document.documentElement.scrollHeight - 1])).toEqual([true, true]);
  await settled(() => where(page, '.dates-line', -1));
  const before = await where(page, '.dates-line', -1);
  await line.getByRole('button', { name: 'Undo' }).click();
  await expect(line).toHaveText('Shiori set the dates Undone');
  await settled(() => where(page, '.dates-line', -1));
  expect(await where(page, '.dates-line', -1)).toBe(before);
});

test('Shiori set the dates keeps its height when she changes the dates she set while the user is reading above it: the lines in view stay where they are', async ({ page }) => {
  await openApp(page, '#/trips');
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((resolve) => { release = () => resolve(undefined); });
  const patch = (/** @type {Record<string, unknown>} */ changes, /** @type {Promise<unknown> | undefined} */ until = undefined) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply([{ name: 'patch', input: { path: '/trip/trip.json', changes } }]), until });
  const speak = (/** @type {string} */ text) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply([{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }]) });
  const llm = await startModelServer({ '/b/v1/messages': [
    patch({ title: 'Testville', start: START, end: END }), speak('I set it for the 10th to the 12th.'),
    speak('Dinner is at seven.'),
    patch({ start: '2031-05-11', end: '2031-05-13' }, gate), speak('Moved to the 11th.'), // the third turn's change waits for the test
  ] });
  const say = async (/** @type {string} */ text) => {
    await box(page).isVisible() || await page.getByRole('button', { name: 'Type', exact: true }).click();
    await box(page).fill(text);
    await box(page).press('Control+Enter');
  };
  try {
    await modelSetUp(page, llm.origin, 'Elsewhere');
    await page.goto('/#/trips');
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    const id = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    await say('Plan our weekend in Testville');
    const line = page.locator('.dates-line');
    await expect(line.getByRole('button', { name: 'Undo' })).toBeVisible();
    await expect(page.locator('.convo')).toContainText('I set it for the 10th to the 12th.');
    await say('And dinner?');
    await expect(page.locator('.convo')).toContainText('Dinner is at seven.');
    await lines(page, id, 'Later', 14); // after her turn: the conversation is long below the record line
    await page.reload();
    await expect(page.locator('.convo')).toContainText('Later 13');
    await expect(line.getByRole('button', { name: 'Undo' })).toBeVisible();
    await say('Make it the 11th to the 13th.'); // she is asked for a change, and the model waits
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(4);
    await expect(page.locator('.convo .you').last()).toContainText('Make it the 11th to the 13th.');
    await expect.poll(() => page.evaluate(() => innerHeight + scrollY >= document.documentElement.scrollHeight - 1)).toBe(true);
    await settled(() => page.evaluate(() => [scrollY, document.documentElement.scrollHeight]));
    // The user scrolls up (a touch drag stops the conversation following its end) to just below the record line, which is above the screen.
    await page.evaluate(() => {
      dispatchEvent(new Event('touchmove'));
      const at = /** @type {HTMLElement} */ (document.querySelector('.dates-line')).getBoundingClientRect();
      scrollTo(0, scrollY + at.bottom + 20);
    });
    await expect.poll(() => page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('.dates-line')).getBoundingClientRect().bottom < 0)).toBe(true);
    await settled(() => where(page, '.dates-line', 2));
    const before = await where(page, '.dates-line', 2);
    expect(before).toBeGreaterThan(0);
    release(); // her change of the dates she set
    await expect(line.getByRole('button')).toHaveCount(0);
    await expect(line).toHaveText('Shiori set the dates');
    await expect(page.locator('.convo')).toContainText('Moved to the 11th.');
    await settled(() => where(page, '.dates-line', 2));
    expect(await where(page, '.dates-line', 2)).toBe(before);
  } finally {
    release();
    await llm.stop();
  }
});

test("the hand-over's Undo line keeps its height with and without its Undo: a tap on Undo at the end of a long conversation moves nothing above it", async ({ page }) => {
  const flight = { name: 'flight.pdf', mimeType: 'application/pdf', buffer: await readFile(new URL('../fixtures/bookings/flight.pdf', import.meta.url)) };
  const llm = await startModelServer({ '/b/v1/messages': [
    sse(anthropicToolReply([{ name: 'list_trips', input: {} }])),
    (/** @type {any} */ body) => sse(anthropicToolReply([{ name: 'move_file', input: { path: '/trip/files/flight.pdf', trip: /(trip-[a-z0-9]+)\\tKyoto/.exec(JSON.stringify(body ?? {}))?.[1] ?? 'none' } }])),
    sse(anthropicToolReply([{ name: 'speak', input: { text: 'That one is for Kyoto: I moved it there.' } }, { name: 'sleep', input: {} }])),
    sse(anthropicToolReply([{ name: 'sleep', input: {} }])),
  ] });
  try {
    await modelSetUp(page, llm.origin, 'Big Sur');
    const bigSur = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    await page.goto('/#/trips');
    await startTrip(page, 'Kyoto');
    await lines(page, bigSur, 'Earlier', 20);
    await goToHash(page, `#/trip/${bigSur}/talk`);
    await page.reload();
    await expect(page.locator('.convo > li')).toHaveCount(20);
    await page.getByRole('button', { name: 'Type', exact: true }).click();
    await page.getByLabel('Give Shiori photos or files').setInputFiles([flight]);
    await expect(page.locator('.type-sheet .attach-chip')).toHaveCount(1);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.convo').getByText('That one is for Kyoto: I moved it there.')).toBeVisible({ timeout: 60_000 });
    const undo = page.getByRole('button', { name: 'Undo what Shiori did with these files' });
    await expect(undo).toBeVisible();
    await expect.poll(() => page.evaluate(() => [document.documentElement.scrollHeight > 2 * innerHeight, innerHeight + scrollY >= document.documentElement.scrollHeight - 1])).toEqual([true, true]);
    await settled(() => where(page, '.undo-line', -1));
    const before = await where(page, '.undo-line', -1);
    await undo.click();
    await expect(page.getByText('Undone. Your files are back in Big Sur.')).toBeVisible();
    await expect(page.locator('.undo-line')).toHaveText('Undone');
    await settled(() => where(page, '.undo-line', -1));
    expect(await where(page, '.undo-line', -1)).toBe(before);
  } finally {
    await llm.stop();
  }
});

// The dock's box takes several lines (the user, 2026-11-16): as it grows and shrinks, the conversation's last line stays in view above the
// dock, the page following its end (at-end.js) as the dock changes height.
test("at the end of a long conversation, the dock's box growing to five lines keeps the last line in view above the dock, and so does the box shrinking back", async ({ page }) => {
  await openApp(page, '#/trips');
  const id = await startTrip(page, 'Testville');
  await lines(page, id, 'Earlier', 20);
  await goToHash(page, `#/trip/${id}/talk`);
  await page.reload();
  await expect(page.locator('.convo > li')).toHaveCount(20, FIRST_DRAW);
  await expect.poll(() => page.evaluate(() => [document.documentElement.scrollHeight > 2 * innerHeight, innerHeight + scrollY >= document.documentElement.scrollHeight - 1])).toEqual([true, true]);
  /** The last line's bottom and the dock's top on the screen. */
  const seen = () => page.evaluate(() => {
    const last = /** @type {HTMLElement} */ (document.querySelector('.convo > li:last-child')).getBoundingClientRect();
    const dock = /** @type {HTMLElement} */ (document.querySelector('nav.dock')).getBoundingClientRect();
    return last.bottom > 0 && last.bottom <= dock.top + 1;
  });
  const height = () => box(page).evaluate((el) => Math.round(el.getBoundingClientRect().height));
  await page.getByRole('button', { name: 'Type', exact: true }).click();
  await expect.poll(seen).toBe(true);
  await box(page).fill(['One', 'Two', 'Three', 'Four', 'Five'].join('\n'));
  await expect.poll(height).toBe(144);
  await expect.poll(seen).toBe(true);
  await box(page).fill('One');
  await expect.poll(height).toBe(48);
  await expect.poll(seen).toBe(true);
});

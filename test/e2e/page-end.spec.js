import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openApp, startTrip, goToHash, FIRST_DRAW, frames, comes, atItsEnd } from './helpers.js';

// A conversation read to its end stays there, whatever takes its height late; its last line stands just above the dock and the working sign; and the words sent
// with a photo are read in the box until the photo is kept.

const LINE = 'A line of hers that is long enough to take two or three rows on a phone held upright, about the pier and the ferry';

/** n lines of hers. @param {import('@playwright/test').Page} page @param {string} scope @param {number} n */
async function lines(page, scope, n) {
  await page.evaluate(async ({ scope, n, words }) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { logEvent } = await load('/src/core/events.js');
    const store = await createIdbStore();
    for (let i = 0; i < n; i++) await logEvent(store, scope, { type: 'out.speak', actor: 'shiori', data: { id: `l-${i}`, text: `${words} ${i}` } });
    store.close();
  }, { scope, n, words: LINE });
}
/** A conversation of n lines of hers, open at its end. @param {import('@playwright/test').Page} page @param {number} [n] */
async function conversation(page, n = 30) {
  await openApp(page, '#/trips');
  const id = await startTrip(page, 'Testville');
  await lines(page, id, n);
  await goToHash(page, `#/trip/${id}/talk`);
  await expect(page.locator('.convo > li')).toHaveCount(n, FIRST_DRAW);
  await expect.poll(() => atItsEnd(page)).toBe(true);
  await frames(page);
}

test('the hole: the box closes, and what is 600 px tall comes after that frame, before its scroll is sent', async ({ page }) => {
  await conversation(page);
  const type = page.getByRole('button', { name: 'Type', exact: true });
  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  const shut = await height();
  await type.click();
  await expect.poll(height).toBeGreaterThan(shut);
  await expect.poll(() => atItsEnd(page)).toBe(true);
  await frames(page);
  await page.evaluate(() => new Promise((done) => {
    /** @type {HTMLElement} */ (document.querySelector('nav.dock button[aria-label="Type"]')).click();
    // The dock's observer runs in this frame, after its callbacks; the task after it comes before the next frame sends the scroll.
    requestAnimationFrame(() => setTimeout(() => {
      const li = document.createElement('li');
      li.style.height = '600px';
      document.querySelector('.convo')?.append(li);
      done(undefined);
    }));
  }));
  await frames(page);
  expect(await atItsEnd(page)).toBe(true);
});

test('away and back: they drag up and down again to the end, then a photo there takes its height', async ({ page }) => {
  await conversation(page);
  for (const up of [true, false]) {
    await page.evaluate((up) => {
      dispatchEvent(new Event('touchmove'));
      if (up) scrollBy(0, -300);
      else scrollTo(0, document.documentElement.scrollHeight);
    }, up);
    await frames(page);
  }
  expect(await atItsEnd(page)).toBe(true);
  await comes(page, 600);
  expect(await atItsEnd(page)).toBe(true);
});

for (const [width, height] of [[320, 568], [390, 844], [430, 932], [568, 296], [844, 390]]) {
  test(`the foot at ${width} x ${height}: at the end her last words are in view, clear of the sign, with the box shut and open`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await conversation(page);
    await page.locator('.halves-sign').evaluate((el) => el.classList.remove('idle')); // its Stop, as while she works
    for (const open of [false, true]) {
      if (open) await page.getByRole('button', { name: 'Type', exact: true }).click();
      await frames(page);
      await expect.poll(() => atItsEnd(page)).toBe(true);
      const at = await page.evaluate(() => {
        const of = (/** @type {string} */ s) => /** @type {Element} */ (document.querySelector(s)).getBoundingClientRect();
        const [last, head, sign, dock] = [of('.convo > li:last-child'), of('.talk-head'), of('.halves-sign'), of('nav.dock')];
        return { strip: dock.top - last.bottom, words: last.bottom - Math.max(head.bottom, last.top), overSign: sign.top - last.bottom };
      });
      expect(at.words, 'a row of her last line (25 px) is in view').toBeGreaterThanOrEqual(25);
      expect(at.strip, 'the foot: 16 px over the 52 the sign has').toBeLessThan(70);
      expect(at.overSign, 'the sign covers none of it').toBeGreaterThanOrEqual(8);
    }
  });
}

test('the words typed with a photo are read in the box while the photo is kept, closed and opened again and turned too', async ({ page }) => {
  await conversation(page);
  await page.evaluate(() => { window.createImageBitmap = /** @type {any} */ (() => new Promise(() => {})); }); // the photo is never done
  await page.getByRole('button', { name: 'Type', exact: true }).click();
  await page.getByLabel('Give Shiori photos or files').setInputFiles([{ name: 'menu.jpg', mimeType: 'image/jpeg', buffer: await readFile(new URL('../fixtures/photos/upright.jpg', import.meta.url)) }]);
  const box = page.getByLabel('Message to Shiori');
  await box.fill('Is this dish vegetarian?\nAnd is it spicy?');
  const tall = await box.evaluate((el) => el.getBoundingClientRect().height);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('nav.dock').getByText('Keeping 1 of 1…')).toBeVisible();
  await expect(box).toHaveValue('');
  await expect(box).toHaveAttribute('placeholder', 'Is this dish vegetarian?\nAnd is it spicy?');
  expect(await box.evaluate((el) => el.getBoundingClientRect().height)).toBe(tall);
  const type = page.getByRole('button', { name: 'Type', exact: true });
  await type.click();
  await type.click();
  expect(await box.evaluate((el) => el.getBoundingClientRect().height)).toBe(tall);
  const size = /** @type {{ width: number, height: number }} */ (page.viewportSize());
  await page.setViewportSize({ width: size.width + 40, height: size.height });
  await frames(page);
  expect(await box.evaluate((el) => el.getBoundingClientRect().height)).toBe(tall);
});

test('all of it fits the screen again after it was longer: what takes its height at the end then is followed', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 1000 }); // the install banner of a browser tab fits too
  await conversation(page, 2);
  await comes(page, 900);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  expect(await atItsEnd(page)).toBe(true);
  await page.evaluate(() => document.querySelector('.convo > li:last-child')?.remove()); // shorter: the browser takes the page back to its top, all of it in view
  await frames(page);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await comes(page, 600);
  expect(await atItsEnd(page)).toBe(true);
});

test('all of it fits, and the box grows over her last line as they type: the line stays above the dock', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 1000 });
  await conversation(page, 2);
  const over = () => page.evaluate(() => /** @type {Element} */ (document.querySelector('nav.dock')).getBoundingClientRect().top - /** @type {Element} */ (document.querySelector('.convo > li:last-child')).getBoundingClientRect().bottom);
  // Her last line 80 px above the dock: all on screen, and nothing scrolls.
  await page.evaluate((px) => { /** @type {HTMLElement} */ (document.querySelector('.convo > li')).style.marginBottom = `${px}px`; }, await over() - 80);
  await frames(page);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.getByRole('button', { name: 'Type', exact: true }).click();
  await page.getByLabel('Message to Shiori').fill('One row\nand two\nand three\nand four');
  await frames(page);
  expect(await over()).toBeGreaterThanOrEqual(60);
});

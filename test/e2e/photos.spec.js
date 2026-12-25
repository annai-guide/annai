import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openApp, waitForServiceWorker, buildAndSave, savedBy, leaveSaved, allFiles, startTrip, atConversation, goToHash } from './helpers.js';
import { readZip } from '../../src/core/zip.js';
import { readPhotoMeta } from '../../src/core/photo-meta.js';
import { text } from '../../src/core/bytes.js';

/** A fixture photo, ready for setInputFiles. @param {string} name */
async function photo(name) {
  const mimeType = { heic: 'image/heic', png: 'image/png', webp: 'image/webp' }[/** @type {string} */ (name.split('.').pop())] ?? 'image/jpeg';
  return { name, mimeType, buffer: await readFile(new URL(`../fixtures/photos/${name}`, import.meta.url)) };
}

test('several photos and files are added at once', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByLabel('Add photos or files').setInputFiles([
    await photo('upright.jpg'), await photo('screenshot.png'), { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Nepenthe at 7') },
  ]);
  await expect(page.getByText('Added 3 files')).toBeVisible();
  await allFiles(page);
  await expect(page.getByRole('link', { name: /\/files\/2026-11-26-1230\.(webp|jpg)/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /\/files\/screenshot\.(webp|jpg)/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /\/files\/notes\.txt/ })).toBeVisible();
});

test("a HEIC photo this browser can't read is kept as it is, with a note", async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByLabel('Add photos or files').setInputFiles(await photo('portrait.heic'));
  await expect(page.getByText('A photo was kept as it is')).toBeVisible();
  await allFiles(page);
  await expect(page.getByRole('link', { name: /\/files\/2026-11-26-1904\.heic/ })).toBeVisible();
});

/** The extension photos get in this browser: webp where it can write WebP, otherwise jpg. @param {import('@playwright/test').Page} page */
function savedAs(page) {
  return page.evaluate(async () => {
    const c = new OffscreenCanvas(1, 1);
    c.getContext('2d')?.fillRect(0, 0, 1, 1);
    return (await c.convertToBlob({ type: 'image/webp' })).type === 'image/webp' ? 'webp' : 'jpg';
  });
}

/** The colours at the top and the bottom of a shown photo: R, B or ?. @param {import('@playwright/test').Locator} img */
function topAndBottom(img) {
  return img.evaluate(async (/** @type {HTMLImageElement} */ el) => {
    await el.decode();
    const c = new OffscreenCanvas(el.naturalWidth, el.naturalHeight);
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'));
    g.drawImage(el, 0, 0);
    const at = (/** @type {number} */ y) => { const [r, , b] = g.getImageData(el.naturalWidth / 2, y, 1, 1).data; return r > 128 ? 'R' : b > 128 ? 'B' : '?'; };
    return [at(3), at(el.naturalHeight - 4)];
  });
}

test('a sideways photo is added upright and named by when it was taken, with when and where', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  const ext = await savedAs(page);
  await page.getByLabel('Add photos or files').setInputFiles(await photo('portrait.jpg'));
  await allFiles(page);
  await page.getByRole('link', { name: new RegExp(`/files/2026-11-26-1904\\.${ext}`) }).click();
  const img = page.getByRole('img', { name: `/files/2026-11-26-1904.${ext}` });
  await expect(img).toBeVisible();
  expect(await topAndBottom(img)).toEqual(['R', 'B']);
  await expect(page.locator('figcaption')).toContainText('48 × 64');
  await expect(page.locator('figcaption')).toContainText(/Taken .*2026/);
  await expect(page.getByRole('link', { name: 'Where it was taken' })).toHaveAttribute('href', /mlat=36\.2219&mlon=-121\.7598/);
});

test('a 12-megapixel photo keeps its full size', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  const bytes = await page.evaluate(async () => {
    const c = new OffscreenCanvas(4032, 3024);
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'));
    const sky = g.createLinearGradient(0, 0, 4032, 3024);
    sky.addColorStop(0, '#0a7');
    sky.addColorStop(1, '#a50');
    g.fillStyle = sky;
    g.fillRect(0, 0, 4032, 3024);
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer())];
  });
  await page.getByLabel('Add photos or files').setInputFiles({ name: 'IMG_0001.JPG', mimeType: 'image/jpeg', buffer: Buffer.from(bytes) });
  await allFiles(page);
  await page.getByRole('link', { name: /\/files\/IMG_0001\.(webp|jpg)/ }).click();
  await expect(page.locator('figcaption')).toContainText('4032 × 3024');
});

test('a photo opens full size, zooms, and closes', async ({ page, browserName }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByLabel('Add photos or files').setInputFiles(await photo('portrait.jpg'));
  await allFiles(page);
  await page.getByRole('link', { name: /\/files\/2026-11-26-1904/ }).click();
  const open = page.getByRole('button', { name: 'Open the photo full size' });
  await open.click();
  const viewer = page.getByRole('dialog', { name: /^Photo / });
  await expect(viewer).toHaveAttribute('data-zoom', '1');
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await viewer.boundingBox());
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.dblclick(cx, cy); // double-tap zooms in
  await expect(viewer).toHaveAttribute('data-zoom', '2.5');
  await page.mouse.dblclick(cx, cy); // and back out
  await expect(viewer).toHaveAttribute('data-zoom', '1');
  if (browserName === 'chromium') { // Playwright's mobile WebKit has no mouse wheel
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, -600);
    await expect.poll(async () => Number(await viewer.getAttribute('data-zoom'))).toBeGreaterThan(1.2);
  }
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(open).toBeFocused();
});

test("a photo this browser can't show says so, with what is known about it", async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByLabel('Add photos or files').setInputFiles(await photo('portrait.heic'));
  // The card saying it was kept as taken covers much of a small phone's screen: read, then dismissed.
  await page.locator('.notice', { hasText: "can't convert portrait.heic" }).getByRole('button', { name: 'Dismiss' }).click();
  await allFiles(page);
  await page.getByRole('link', { name: /\/files\/2026-11-26-1904\.heic/ }).click();
  await expect(page.getByText("This browser can't show this photo.")).toBeVisible();
  await expect(page.locator('figcaption')).toContainText('Stored as taken');
});

test('Keep originals stores photos as taken, and JPEG can be chosen over WebP', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  const trip = page.url();
  await goToHash(page, '#/settings');
  const keep = page.getByLabel('Keep originals: store photos exactly as taken');
  await keep.check();
  await expect(savedBy(keep)).toHaveText('Saved'); // saved as it changes: no Save button
  await page.goto(trip);
  await page.getByLabel('Add photos or files').setInputFiles(await photo('portrait.jpg'));
  await allFiles(page);
  await page.getByRole('link', { name: /\/files\/2026-11-26-1904\.jpg/ }).click();
  await expect(page.locator('figcaption')).toContainText('Stored as taken');

  await goToHash(page, '#/settings');
  await page.getByLabel('Keep originals: store photos exactly as taken').uncheck();
  await page.getByLabel('Save photos as').selectOption('jpeg');
  await expect(savedBy(page.getByLabel('Save photos as'))).toHaveText('Saved');
  await page.goto(trip);
  await page.getByLabel('Add photos or files').setInputFiles(await photo('screenshot.png'));
  await expect(page.getByRole('link', { name: /\/files\/screenshot\.jpg/ })).toBeVisible();
});

test('a Share can leave out where photos were taken', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByLabel('Add photos or files').setInputFiles(await photo('portrait.jpg'));
  await allFiles(page);
  await expect(page.getByRole('link', { name: /\/files\/2026-11-26-1904/ })).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const places = page.getByLabel('Include where photos were taken and where you went');
  await expect(places).toBeHidden(); // a Backup keeps everything
  await page.getByLabel('Share: itinerary, bookings, files and notes').check();
  await expect(places).toBeChecked();
  await places.uncheck();
  const entries = await readZip(new Uint8Array(await readFile(await buildAndSave(page))));
  const manifest = JSON.parse(text(/** @type {Uint8Array} */ (entries.get('annai-archive.json'))));
  const shot = manifest.files.find((/** @type {any} */ f) => f.path.startsWith('/files/2026-11-26-1904'));
  expect(shot.meta.taken).toBe('2026-11-26T19:04:12-08:00');
  expect(shot.meta.place).toBeUndefined();
  expect(readPhotoMeta(/** @type {Uint8Array} */ (entries.get(shot.name))).place).toBeUndefined();
});

test('a Share without places greys out History, with the reason; places on enables it again', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const history = page.getByLabel('History (every version and the log)');
  const places = page.getByLabel('Include where photos were taken and where you went');
  const why = page.getByText('History holds where you were, so it needs places.');
  await expect(history).toBeChecked(); // a Backup keeps everything
  await expect(why).toBeHidden();
  await page.getByLabel('Share: itinerary, bookings, files and notes').check();
  await expect(history).toBeEnabled();
  await history.check();
  await places.uncheck();
  await expect(history).toBeDisabled();
  await expect(history).not.toBeChecked();
  await expect(why).toBeVisible();
  const reason = await why.getAttribute('id');
  expect(reason).toBeTruthy();
  await expect(history).toHaveAttribute('aria-describedby', /** @type {string} */ (reason));
  await places.check();
  await expect(history).toBeEnabled();
  await expect(history).not.toHaveAttribute('aria-describedby');
  await expect(why).toBeHidden();
  await places.uncheck();
  await page.getByLabel('Backup: everything').check();
  await expect(history).toBeEnabled();
  await expect(history).toBeChecked();
  await expect(why).toBeHidden();
});

test('History brings Memory with it, and a line says what it holds; without it, Memory is as the traveller left it', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const history = page.getByLabel('History (every version and the log)');
  const memory = page.getByLabel('Memory', { exact: true });
  const why = page.getByText('History holds the whole conversation');
  const short = page.getByText('History holds every version of her memory, so Memory goes with it.');
  await expect(memory).toBeChecked(); // a Backup keeps everything
  await expect(memory).toBeDisabled();
  await expect(short).toBeVisible(); // the traveller's own: only why Memory goes with it
  await expect(why).toBeHidden();
  await page.getByLabel('Share: itinerary, bookings, files and notes').check();
  await expect(memory).toBeEnabled();
  await expect(memory).not.toBeChecked();
  await expect(why).toBeHidden();
  await history.check();
  await expect(memory).toBeChecked();
  await expect(memory).toBeDisabled();
  await expect(memory).toHaveAttribute('aria-describedby', /** @type {string} */ (await why.getAttribute('id')));
  await expect(why).toBeVisible();
  await expect(short).toBeHidden();
  await history.uncheck();
  await expect(memory).toBeEnabled();
  await expect(memory).not.toBeChecked();
  await memory.check();
  await history.check();
  await history.uncheck();
  await expect(memory).toBeChecked(); // theirs, kept
});

test('photos shared from another app go to the trip you choose', async ({ page }) => {
  await openApp(page);
  await waitForServiceWorker(page);
  await startTrip(page, 'Big Sur', { start: '2026-11-25', end: '2026-11-29' }); // Share offers dated trips (timeline stage 4)
  const shared = [await photo('portrait.jpg'), await photo('screenshot.png')].map((p) => ({ name: p.name, type: p.mimeType, bytes: [...p.buffer] }));
  await page.evaluate(async (files) => {
    const form = new FormData();
    for (const f of files) form.append('files', new File([new Uint8Array(f.bytes)], f.name, { type: f.type }));
    await fetch('/share-target', { method: 'POST', body: form, redirect: 'manual' });
  }, shared);
  await page.goto('/#/import?inbox=1');
  await expect(page.getByRole('heading', { name: 'Add 2 photos' })).toBeVisible();
  await page.getByRole('button', { name: 'Add to Big Sur' }).click();
  await expect(page.getByRole('heading', { name: 'Big Sur' })).toBeVisible();
  await allFiles(page);
  await expect(page.getByRole('link', { name: /\/files\/2026-11-26-1904/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /\/files\/screenshot/ })).toBeVisible();
});

test('Back closes the full-size photo and stays on its page', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByLabel('Add photos or files').setInputFiles(await photo('portrait.jpg'));
  await allFiles(page);
  await page.getByRole('link', { name: /\/files\/2026-11-26-1904/ }).click();
  await page.getByRole('button', { name: 'Open the photo full size' }).click();
  const viewer = page.getByRole('dialog', { name: /^Photo / });
  await expect(viewer).toBeVisible();
  await page.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open the photo full size' })).toBeVisible();
});

test('only the latest share waits, and its photos are shown before they are added', async ({ page }) => {
  await openApp(page);
  await waitForServiceWorker(page);
  await startTrip(page, 'Big Sur');
  /** Posts to the share target, as Android's share sheet (or any other site) can. @param {string[]} names */
  const share = async (names) => {
    const files = await Promise.all(names.map(async (n) => { const p = await photo(n); return { name: p.name, type: p.mimeType, bytes: [...p.buffer] }; }));
    await page.evaluate(async (files) => {
      const form = new FormData();
      for (const f of files) form.append('files', new File([new Uint8Array(f.bytes)], f.name, { type: f.type }));
      await fetch('/share-target', { method: 'POST', body: form, redirect: 'manual' });
    }, files);
  };
  await share(['portrait.jpg']); // left waiting, or planted by another site
  await share(['screenshot.png']);
  await page.goto('/#/import?inbox=1');
  await expect(page.getByRole('heading', { name: 'Add 1 photo' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'screenshot.png' })).toBeVisible();
});

test('Photos for Shiori: how large the photos she is sent may be, kept after a reload (spec §4.8)', async ({ page }) => {
  await openApp(page, '#/settings');
  await expect(page.getByLabel('Longest side sent, pixels')).toHaveValue('2000');
  await expect(page.getByLabel('Largest photo sent, MB')).toHaveValue('0.26');
  await expect(page.getByLabel('Quality sent (0.5 to 1)')).toHaveValue('0.9');
  await expect(page.getByText('A closer look always sends more detail, so small settings stay usable.')).toBeVisible();
  await page.getByLabel('Longest side sent, pixels').fill('1200');
  await leaveSaved(page.getByLabel('Longest side sent, pixels'));
  await page.reload();
  await expect(page.getByLabel('Longest side sent, pixels')).toHaveValue('1200');
  // The format list for photos sent (spec §4.8: a format list for both ingest and request).
  await expect(page.getByLabel('Send photos as')).toHaveValue('webp');
  await page.getByLabel('Send photos as').selectOption('jpeg');
  await expect(savedBy(page.getByLabel('Send photos as'))).toHaveText('Saved');
  // Empty is no limit, and stays empty: not annai's own limit back again.
  await page.getByLabel('Largest photo sent, MB').fill('');
  await leaveSaved(page.getByLabel('Largest photo sent, MB'));
  await page.reload();
  await expect(page.getByLabel('Send photos as')).toHaveValue('jpeg');
  await expect(page.getByLabel('Largest photo sent, MB')).toHaveValue('');
  // A value that isn't allowed says why by its field, and isn't saved.
  await page.getByLabel('Longest side sent, pixels').fill('100');
  await page.getByLabel('Longest side sent, pixels').blur();
  await expect(page.getByRole('alert')).toContainText('at least 256');
  await page.reload();
  await expect(page.getByLabel('Longest side sent, pixels')).toHaveValue('1200');
});

test('Show Shiori this part: zoomed in, the part on screen goes to her in your message (spec §16.2)', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByLabel('Add photos or files').setInputFiles(await photo('portrait.jpg'));
  await allFiles(page);
  await page.getByRole('link', { name: /\/files\/2026-11-26-1904/ }).click();
  await page.getByRole('button', { name: 'Open the photo full size' }).click();
  const viewer = page.getByRole('dialog', { name: /^Photo / });
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await viewer.boundingBox());
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(viewer).toHaveAttribute('data-zoom', '2.5');
  await viewer.getByRole('button', { name: 'Show Shiori this part' }).click();
  await atConversation(page);
  await expect(page.locator('.convo .you p').last()).toHaveText(/^Look at this part of "\/trip\/files\/2026-11-26-1904\.\w+"\.$/);
  await expect(page.locator('.convo .you img').last()).toBeVisible();
  await expect(viewer).toHaveCount(0);
});

test("leaving the conversation lets the memory of the photos you sent go", async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByLabel('Add photos or files').setInputFiles(await photo('portrait.jpg'));
  await allFiles(page);
  await page.getByRole('link', { name: /\/files\/2026-11-26-1904/ }).click();
  await page.getByRole('button', { name: 'Open the photo full size' }).click();
  await page.getByRole('dialog', { name: /^Photo / }).getByRole('button', { name: 'Show Shiori this part' }).click();
  const img = page.locator('.convo .you img').last();
  await expect(img).toHaveAttribute('src', /^blob:/);
  const url = /** @type {string} */ (await img.getAttribute('src'));
  /** Whether the photo at a blob: address can still be loaded. @param {string} u */
  const loads = (u) => page.evaluate((src) => new Promise((resolve) => {
    const i = new Image();
    i.onload = () => resolve('kept');
    i.onerror = () => resolve('gone');
    i.src = src;
  }), u);
  expect(await loads(url)).toBe('kept');
  await page.goto('/#/trips');
  await expect(page.getByRole('heading', { name: 'Trips', exact: true })).toBeVisible();
  await expect.poll(() => loads(url)).toBe('gone');
});

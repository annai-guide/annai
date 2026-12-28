import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openApp, FIRST_DRAW, fillDisk, buildAndSave, writeEvent, writeRecords, startTrip as startNamed, allFiles, putFile, catchAgent, goToHash, modelSetUp, startModelServer, anthropicToolReply, goHome, openItinerary, atConversation } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** @param {import('@playwright/test').Page} page @param {string} title */
async function startTrip(page, title) {
  return startNamed(page, title, { start: '2026-11-25', end: '2026-11-29' });
}

test('create a trip, edit a note, and restore an earlier version', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur · Thanksgiving');
  await allFiles(page);
  await expect(page.getByRole('link', { name: /\/trip\.json/ })).toBeVisible();
  await allFiles(page);
  await page.getByLabel('File path').fill('/notes/day1.md');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { name: '/notes/day1.md' })).toBeVisible();
  await page.getByLabel('Content').fill('# Day 1\nMcWay Falls at sunset.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByLabel('Content').fill('# Day 1\nChanged my mind.');
  await page.getByRole('button', { name: 'Save' }).click();
  const restore = page.getByRole('button', { name: 'Restore this version' });
  await expect(restore).toHaveCount(2);
  await restore.first().click();
  await expect(page.getByLabel('Content')).toHaveValue('# Day 1\nMcWay Falls at sunset.');
});

test('records are checked against their format before saving', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await allFiles(page);
  await page.getByLabel('File path').fill('/plan/dinner.json');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByLabel('Content').fill('{ "id": "dinner", "title": "Nepenthe" }');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toContainText('$.fixed: is required');
  await page.getByLabel('Content').fill('{ "id": "dinner", "title": "Nepenthe", "fixed": true }');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
});

test('a booking added by hand starts with no file named, and saves so', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await allFiles(page);
  await page.getByLabel('File path').fill('/bookings/table.json');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByLabel('Content')).toHaveValue('{\n  "id": "table",\n  "kind": "other",\n  "status": "unverified",\n  "unsure": []\n}\n');
  await page.getByLabel('Content').fill('{ "id": "table", "kind": "restaurant", "status": "unverified", "title": "Nepenthe", "unsure": [] }');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
});

test('upload a photo and see it', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByLabel('Add photos or files').setInputFiles({ name: 'gate.png', mimeType: 'image/png', buffer: PNG });
  await allFiles(page);
  await page.getByRole('link', { name: /\/files\/gate\.(webp|jpg)/ }).click();
  await expect(page.getByRole('img', { name: /\/files\/gate\.(webp|jpg)/ })).toBeVisible();
});

test('archive a trip, then bring it back', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Old trip');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('button', { name: 'Tap again to archive' }).click();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await page.getByText('Archived (1)').click();
  await page.getByRole('link', { name: /Old trip/ }).click();
  await page.getByRole('button', { name: 'Unarchive' }).click();
  await goHome(page);
  await expect(page.getByRole('link', { name: /Old trip/ })).toBeVisible();
});

test('a full device says what to do', async ({ page, browserName }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await allFiles(page);
  await page.getByLabel('File path').fill('/notes/day1.md');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { name: '/notes/day1.md' })).toBeVisible();
  await fillDisk(page, browserName); // the engines' own refusals (helpers.js): the browser aborts the write's commit
  await page.getByLabel('Content').fill('# Day 1');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText("There's no room left", { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Export a backup' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('Content')).toHaveValue('# day1\n'); // still the version from before the failed save
});

// Chromium at its last bytes can't even open its database (the builder's probe of 2026-11-19, a Linux build: UnknownError, "Internal error opening backing
// store"): the start screen says the phone is full, and what to do, not that a browser may be blocking storage.
test("a phone too full to open annai's database says so at start, in the phone's own words", async ({ page, browserName }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = /** @type {any} */ (function () {
      /** @type {any} */
      const r = { error: new DOMException('Internal error opening backing store for indexedDB.open.', 'UnknownError'), result: undefined };
      setTimeout(() => r.onerror?.(new Event('error')));
      return r;
    });
  });
  await page.goto('/#/trips');
  await expect(page.getByRole('heading', { level: 1, name: "annai couldn't start" })).toBeVisible();
  await expect(page.locator('.blocking')).toContainText("There's no room left.");
  await expect(page.locator('.blocking')).toContainText(browserName === 'webkit' ? 'Free up space on this iPhone in Settings → General → iPhone Storage, then try again.' : 'Free up space on this phone in Settings → Storage, then try again.');
  await expect(page.locator('.blocking')).not.toContainText('blocking storage');
  await expect(page.locator('.blocking')).not.toContainText('Removing a trip'); // annai hasn't started, so it can't remove a trip from here
});

// With the site's storage blocked every part of it is refused: localStorage as it is read, the lock annai starts by, and the database, thrown at the call or, in Chromium, as
// a failed request with a full phone's name (tried in Chromium 2026-12-26; WebKit's from its sources as remembered).
for (const how of ['thrown', 'as a failed request']) {
  test(`a browser that blocks the site's storage gets a screen that says so, not annai's opening mark for good, nor a full phone's words (its database refused ${how})`, async ({ page }) => {
    await page.addInitScript((thrown) => {
      const refuse = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };
      for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { configurable: true, get: refuse });
      LockManager.prototype.request = /** @type {any} */ (async () => refuse());
      IDBFactory.prototype.open = /** @type {any} */ (function () {
        if (thrown) refuse();
        /** @type {any} */
        const r = { error: new DOMException('The user denied permission to access the database.', 'UnknownError'), result: undefined };
        setTimeout(() => r.onerror?.(new Event('error')));
        return r;
      });
    }, how === 'thrown');
    await page.goto('/#/trips');
    await expect(page.getByRole('heading', { level: 1, name: "annai couldn't start" })).toBeVisible(FIRST_DRAW);
    await expect(page.locator('.blocking')).toContainText("Your browser blocks storage for this site, and annai keeps your trips there. Allow cookies in the browser's settings, then try again.");
    await expect(page.locator('.blocking')).not.toContainText("There's no room left");
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
}

test("a trip link can't open your profile or annai's own files", async ({ page }) => {
  await openApp(page, '#/trip/me/file?path=%2Fprofile.md'); // not a trip: it has no screen, and goes to Trips in its place
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  expect(hashOf(page)).toBe('#/trips');
  await expect(page.getByRole('heading', { name: '/profile.md' })).toHaveCount(0);
});

test('a trip card says when the trip was last backed up, and when it changed since', async ({ page }) => {
  await openApp(page);
  const id = await startTrip(page, 'Big Sur');
  const card = page.getByRole('link', { name: /Big Sur/ });
  await goHome(page);
  await expect(card).toContainText('not backed up');
  await goToHash(page, `#/trip/${id}`); // a card's tap opens its conversation (timeline stage 4)
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await buildAndSave(page);
  await goHome(page);
  await expect(card).toContainText('backed up just now');
  await expect(card).not.toContainText('changed since');
  await goToHash(page, `#/trip/${id}`); // a card's tap opens its conversation (timeline stage 4)
  await allFiles(page);
  await page.getByLabel('File path').fill('/notes/day1.md');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { name: '/notes/day1.md' })).toBeVisible();
  await goHome(page);
  await expect(card).toContainText('changed since');
});

test('a Backup saved while storage is full still says it was saved', async ({ page, browserName }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('button', { name: 'Build file' }).click();
  const save = page.getByRole('button', { name: 'Save file' });
  await expect(save).toBeVisible();
  await fillDisk(page, browserName, { stores: ['scopes'] }); // the note on each trip that it was backed up is what the full phone refuses
  const downloading = page.waitForEvent('download');
  await save.click();
  await downloading;
  await expect(page.getByText('Saved to your downloads.')).toBeVisible();
  await expect(page.getByText("There's no room left", { exact: true })).toBeVisible();
});

/** How many images annai has stored. @param {import('@playwright/test').Page} page @returns {Promise<number>} */
function storedImages(page) {
  return /** @type {Promise<number>} */ (page.evaluate(() => new Promise((resolve, reject) => {
    const r = indexedDB.open('annai');
    r.onsuccess = () => {
      const db = r.result;
      const all = db.transaction('blobs').objectStore('blobs').getAll();
      all.onsuccess = () => {
        db.close();
        resolve(all.result.filter((b) => String(b.type).startsWith('image/')).length);
      };
      all.onerror = () => reject(all.error);
    };
    r.onerror = () => reject(r.error);
  })));
}

/**
 * Every delete fails as the engines' own do on a full disk (the builder's probe of 2026-11-19, Linux builds): WebKit's request fails with UnknownError "Failed to
 * delete record from object store"; Chromium's, with no byte free, fails with AbortError, and its transaction ends with an UnknownError of its own.
 * @param {import('@playwright/test').Page} page @param {string} browserName
 */
const refuseDeletes = (page, browserName) => page.evaluate((chromium) => {
  IDBObjectStore.prototype.delete = /** @type {any} */ (/** @this {IDBObjectStore} */ function () {
    /** @type {any} */
    const r = { error: new DOMException(chromium ? 'The request was aborted.' : 'Failed to delete record from object store', chromium ? 'AbortError' : 'UnknownError'), result: undefined, onsuccess: null, onerror: null };
    if (chromium) {
      const own = new DOMException('Connection is closing because of: IO error', 'UnknownError');
      Object.defineProperty(this.transaction, 'error', { get: () => own });
    }
    // The request fails after another one of its transaction's has succeeded: the transaction was running when the disk refused.
    this.count().onsuccess = () => r.onerror?.(new Event('error'));
    return r;
  });
}, browserName === 'chromium');

// A full phone can refuse even a delete: the card says the trip was not removed, and does not suggest removing one (it just failed), or lead to Trips.
test('a Remove the full phone refuses says nothing was removed, in the phone\'s own words, and the trip stays', async ({ page, browserName }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  const question = page.getByRole('dialog', { name: 'Big Sur' });
  await expect(question).toContainText('Remove it?');
  await refuseDeletes(page, browserName);
  await question.getByRole('button', { name: 'Remove' }).click();
  const notices = page.locator('.notices');
  await expect(notices.getByText("There's no room left", { exact: true })).toBeVisible();
  await expect(notices).toContainText('Nothing was removed. Free up space on this');
  await expect(notices).toContainText(browserName === 'webkit' ? 'on this iPhone in Settings → General → iPhone Storage, then try again.' : 'on this phone in Settings → Storage, then try again.');
  await expect(notices).not.toContainText('Removing a trip');
  await expect(notices.getByRole('button', { name: 'Go to Trips' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Big Sur' })).toBeVisible();
});

test('remove a trip: one question, which says so when something in it is not in a Backup', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  await page.getByLabel('Add photos or files').setInputFiles({ name: 'gate.png', mimeType: 'image/png', buffer: PNG });
  await allFiles(page);
  await expect(page.getByRole('link', { name: /\/files\/gate\.(webp|jpg)/ })).toBeVisible();
  expect(await storedImages(page)).toBe(1);
  const question = page.getByRole('dialog', { name: 'Big Sur' });

  // Escape is a no.
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(question).toContainText('This removes everything in it from this device');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Never backed up: the one question says so, and Cancel keeps the trip (there is no second question).
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(question).toContainText("This removes everything in it from this device: its files, photos, notes and history. It hasn't been backed up since it last changed. Remove it?");
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Big Sur' })).toBeVisible();
  expect(await storedImages(page)).toBe(1);

  // Backed up and unchanged: the plain question, and its one Remove takes the trip and its photo away.
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await buildAndSave(page);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(question).toContainText('This removes everything in it from this device: its files, photos, notes and history. Remove it?');
  await expect(question).not.toContainText('backed up');
  await question.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(/^Removed Big Sur\. .+ freed\.$/)).toBeVisible();
  await expect(page.getByRole('link', { name: /Big Sur/ })).toHaveCount(0);
  expect(await storedImages(page)).toBe(0);
});

test('remove a trip changed after its last Backup: the one question says so again, and one tap on Remove removes it', async ({ page }) => {
  await openApp(page);
  const id = await startTrip(page, 'Big Sur');
  await page.getByLabel('Add photos or files').setInputFiles({ name: 'gate.png', mimeType: 'image/png', buffer: PNG });
  await allFiles(page);
  await expect(page.getByRole('link', { name: /\/files\/gate\.(webp|jpg)/ })).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await buildAndSave(page);
  const question = page.getByRole('dialog', { name: 'Big Sur' });
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(question).toContainText('This removes everything in it from this device');
  await expect(question).not.toContainText('backed up');
  await question.getByRole('button', { name: 'Cancel' }).click();
  // Something is added after the Backup: the trip changed, and it is what the question says.
  await putFile(page, id, '/files/later.txt', Buffer.from('Booked the second night.'), 'text/plain');
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(question).toContainText("It hasn't been backed up since it last changed. Remove it?");
  await expect(question.getByRole('button')).toHaveText(['Cancel', 'Remove']);
  await question.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Big Sur/ })).toHaveCount(0);
});

test('an archived trip can be removed too', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Old trip');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('button', { name: 'Tap again to archive' }).click();
  await page.getByText('Archived (1)').click();
  await page.getByRole('link', { name: /Old trip/ }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('dialog', { name: 'Old trip' }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await expect(page.getByText(/^Archived \(/)).toHaveCount(0);
});

test('Remove trip runs once at a time', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  const button = page.getByRole('main').getByRole('button', { name: 'Remove', exact: true }); // Details' own: the question's has the same word
  await button.click();
  await expect(page.getByRole('dialog', { name: 'Big Sur' })).toBeVisible();
  await expect(button).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(button).toBeEnabled();
});

test('a log line written into a removed trip is gone after the next start', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  const id = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('dialog', { name: 'Big Sur' }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  /** Puts one log line into the scope (a request that ignored Stop, finishing late), or counts its lines. */
  const events = (/** @type {'put' | 'count'} */ op) => page.evaluate(({ scope, op }) => new Promise((resolve, reject) => {
    const r = indexedDB.open('annai');
    r.onsuccess = () => {
      const tx = r.result.transaction('events', op === 'put' ? 'readwrite' : 'readonly');
      const os = tx.objectStore('events');
      /** @type {IDBRequest} */
      const q = op === 'put'
        ? os.put({ scope, seq: 7, ts: Date.now(), type: 'net.request', actor: 'system', data: { url: 'https://example.com/' } })
        : os.count(IDBKeyRange.bound([scope, -Infinity], [scope, Infinity]));
      tx.oncomplete = () => { r.result.close(); resolve(q.result); };
      tx.onerror = () => reject(tx.error);
    };
    r.onerror = () => reject(r.error);
  }), { scope: id, op });
  await events('put');
  expect(await events('count')).toBe(1);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  expect(await events('count')).toBe(0);
});

test('removing a trip that is already gone says so', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  const id = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
  await page.evaluate((scope) => new Promise((resolve, reject) => {
    const r = indexedDB.open('annai');
    r.onsuccess = () => {
      const tx = r.result.transaction('scopes', 'readwrite');
      tx.objectStore('scopes').delete(scope);
      tx.oncomplete = () => { r.result.close(); resolve(undefined); };
      tx.onerror = () => reject(tx.error);
    };
    r.onerror = () => reject(r.error);
  }), id);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('dialog', { name: 'Big Sur' }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('That was already removed.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
});

test('a trip card shows the stamps its arrivals earned, and the trip page all of them (spec §13, §16.2)', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Kyoto in spring');
  const id = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
  for (const [name, lat, lng] of /** @type {const} */ ([['伏見稲荷大社', 34.967, 135.773], ['Arashiyama', 35.009, 135.667], ['Kiyomizu-dera', 34.995, 135.785]])) {
    await writeEvent(page, id, { type: 'trigger.fired', data: { type: 'plan', event: 'arrived', place: { name, lat, lng } } });
  }
  await page.goto('/#/trips');
  const card = page.getByRole('link', { name: /Kyoto in spring/ });
  await expect(card).toContainText('3 stamps');
  await expect(card.getByRole('img', { name: '3 stamps: 伏見稲荷大社, Arashiyama, Kiyomizu-dera' })).toBeVisible();
  await expect(card.locator('.stamp')).toHaveText(['伏見', 'Arashiya', 'Kiyomizu']); // a card's ring takes 8 characters at 7 px: a longer word shows its start
  // A screen reader hears the count once: the line's "3 stamps" is skipped, the marks say it with the names (the second emulator re-check).
  const name = await card.evaluate((el) => {
    const read = (/** @type {Node} */ n) => (n.nodeType === 3 ? n.textContent ?? '' : n instanceof HTMLElement && n.getAttribute('aria-hidden') === 'true' ? '' : n instanceof HTMLElement && n.getAttribute('role') === 'img' ? n.getAttribute('aria-label') ?? '' : [...n.childNodes].map(read).join(' '));
    return read(el);
  });
  expect(name.match(/3 stamps/g)?.length).toBe(1);
  await goToHash(page, `#/trip/${id}`); // a card's tap opens its conversation (timeline stage 4)
  await expect(page.getByRole('img', { name: /^3 stamps:/ })).toBeVisible();
  const facts = await page.locator('p.sub').filter({ hasText: 'files' }).first().evaluate((p) => [...p.querySelectorAll('[aria-hidden="true"]')].map((e) => e.textContent));
  expect(facts).toEqual(['3 stamps']);
});

test("each stamp shows its whole word inside its own ring, on a card on a phone 320 wide and on the trip's page (the emulator pass: \"Nepent\")", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openApp(page);
  await startTrip(page, 'Big Sur on Highway 1: Monterey to Cambria');
  const id = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
  const names = ['Nepenthe', 'Westminster Abbey', 'Bixby Creek Bridge', 'Arashiyama', 'Kiyomizu-dera', 'Yellowstone', '伏見稲荷大社', 'Hearst Castle'];
  for (const name of names) await writeEvent(page, id, { type: 'trigger.fired', data: { type: 'plan', event: 'arrived', place: { name, lat: 36, lng: -121 } } });
  /** Each mark: whether its word is wider than the inside of its ring, and whether the next mark covers it. @param {import('@playwright/test').Locator} marks */
  const fits = (marks) => marks.evaluate((box) => document.fonts.ready.then(() => [...box.querySelectorAll('.stamp')].map((m, i, all) => {
    const el = /** @type {HTMLElement} */ (m);
    const range = document.createRange();
    range.selectNodeContents(el);
    const turned = el.style.getPropertyValue('transform');
    el.style.setProperty('transform', 'none'); // measured upright
    const word = range.getBoundingClientRect().width;
    el.style.setProperty('transform', turned);
    const inside = el.clientWidth - parseFloat(getComputedStyle(el).paddingLeft) - parseFloat(getComputedStyle(el).paddingRight);
    const next = /** @type {HTMLElement | undefined} */ (all[i + 1]);
    const covered = next && next.offsetTop === el.offsetTop && next.offsetLeft < el.offsetLeft + el.offsetWidth;
    const small = parseFloat(getComputedStyle(el).fontSize) < 7 ? ` ${getComputedStyle(el).fontSize}` : ''; // review m1: never below 7 px
    return `${el.textContent}${word > inside + 0.5 ? ' cut' : ''}${covered ? ' covered' : ''}${small}`;
  })));
  await page.goto('/#/trips');
  const card = page.getByRole('link', { name: /Big Sur on Highway 1/ }).getByRole('img', { name: /^8 stamps:/ });
  await expect(card).toBeVisible();
  expect(await fits(card)).toEqual(['Nepenthe', 'Westmins', '+6']); // a long word: its start, at a type that still reads
  await goToHash(page, `#/trip/${id}`); // a card's tap opens its conversation (timeline stage 4)
  await expect(page.getByRole('heading', { level: 1, name: 'Big Sur on Highway 1: Monterey to Cambria' })).toBeVisible();
  const all = page.getByRole('img', { name: /^8 stamps:/ });
  await expect(all).toBeVisible();
  expect(await fits(all)).toEqual(['Nepenthe', 'Westminster', 'Bixby', 'Arashiyama', 'Kiyomizu', 'Yellowstone', '伏見', 'Hearst']);
});

test('Back closes a question as No, where the browser has no CloseWatcher (Chrome before 120, Safari), and its entry never undoes what an answer does', async ({ page }) => {
  await page.addInitScript(() => { delete (/** @type {any} */ (window)).CloseWatcher; });
  await openApp(page);
  await startTrip(page, 'Big Sur');
  const trip = page.url();
  const question = page.getByRole('dialog', { name: 'Big Sur' });
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(question).toBeVisible();
  await page.goBack(); // Android's Back
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(page.url()).toBe(trip);
  await expect(page.getByRole('heading', { name: 'Big Sur' })).toBeVisible();

  // Cancel takes its entry back too: the next Back leaves the trip, as it would have.
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => history.state?.annaiAsk ?? null)).toBe(null); // a few ms: no finger is that quick
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Big Sur' })).toBeVisible();

  // The question, then the answer moves to Trips and stays there.
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await question.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Big Sur/ })).toHaveCount(0);
});

// Chrome 113 on Android swallowed the first Back for a modal <dialog> (the second emulator re-check), so where it can't use
// CloseWatcher the question is not modal: annai's own backdrop, the page behind inert, the focus kept in the question.
test('on Android with no CloseWatcher, the question is not a modal dialog: the page behind is inert, Tab stays in the question, Escape and Back close it as No', async ({ page }) => {
  await page.addInitScript(() => { delete (/** @type {any} */ (window)).CloseWatcher; });
  await openApp(page);
  test.skip(await page.evaluate(() => !/Android/.test(navigator.userAgent)), 'an iPhone keeps the modal, with its history entry: the first test above');
  await startTrip(page, 'Big Sur');
  const trip = page.url();
  const question = page.getByRole('dialog', { name: 'Big Sur' });
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(question).toBeVisible();
  expect(await question.evaluate((d) => d.matches(':modal'))).toBe(false);
  await expect(question).toHaveAttribute('aria-modal', 'true');
  expect(await page.evaluate(() => [...document.body.children].filter((el) => !el.matches('dialog.ask, .ask-backdrop')).every((el) => /** @type {HTMLElement} */ (el).inert))).toBe(true);
  await expect(page.locator('.ask-backdrop')).toBeVisible();
  const focused = () => page.evaluate(() => document.activeElement?.textContent);
  expect(await focused()).toBe('Cancel'); // a stray Enter never confirms
  await page.keyboard.press('Tab');
  expect(await focused()).toBe('Remove');
  await page.keyboard.press('Tab');
  expect(await focused()).toBe('Cancel');
  await page.keyboard.press('Shift+Tab');
  expect(await focused()).toBe('Remove');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.ask-backdrop')).toHaveCount(0);
  expect(await page.evaluate(() => [...document.querySelectorAll('[inert]')].length)).toBe(0);
  expect(page.url()).toBe(trip);
  // The first Back closes it, and the page works again.
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(question).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(page.url()).toBe(trip);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(question).toBeVisible();
});

for (const iphone of [false, true]) {
  test(`a question open when the user moves to another screen closes as Cancel: a Forward, a tapped reminder${iphone ? ' (no CloseWatcher, as on an iPhone)' : ''}`, async ({ page }) => {
    if (iphone) await page.addInitScript(() => { delete (/** @type {any} */ (window)).CloseWatcher; });
    await openApp(page);
    const nara = await startNamed(page, 'Nara');
    await goHome(page);
    const kyoto = await startNamed(page, 'Kyoto');
    const question = page.getByRole('dialog', { name: 'Kyoto' });
    if (!iphone && await page.evaluate(() => 'CloseWatcher' in window)) { // no entry of its own: Settings is still ahead
      await goToHash(page, '#/settings');
      await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
      await page.goBack();
      await page.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(question).toBeVisible();
      await page.goForward();
      await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
      await expect(question).toHaveCount(0);
      await page.goBack();
    }
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(question).toBeVisible();
    await page.evaluate((id) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'annai.open', scope: id } })), nara);
    await expect.poll(() => hashOf(page)).toBe(`#/trip/${nara}/talk`);
    await expect(question).toHaveCount(0);
    // Hidden at once, but its close listener (which removes it) runs a frame later: a Back that came first would find the question's entry still its own,
    // and the question would step back over it too (ask.js; the final review of home2, F2).
    await expect(page.locator('dialog.ask')).toHaveCount(0);
    await page.goBack(); // over the question's entry, if it had one: Kyoto's Details, still there
    await expect(page.getByRole('heading', { level: 1, name: 'Kyoto' })).toBeVisible();
    expect(hashOf(page)).toBe(`#/trip/${kyoto}`);
  });
}

test('where the browser closes a question on Back itself (CloseWatcher), annai adds no history entry of its own', async ({ page }) => {
  await openApp(page);
  test.skip(!(await page.evaluate(() => 'CloseWatcher' in window)), 'this browser has no CloseWatcher');
  await startTrip(page, 'Big Sur');
  const before = await page.evaluate(() => history.length);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Big Sur' })).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(before);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('"Tap again" comes where the first tap was, on a phone 320 wide, and waits 8 seconds for the second, the same everywhere (the emulator pass)', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.clock.install();
  await openApp(page);
  await startTrip(page, 'Big Sur');
  // Every web font in before the first measure: a face this screen is the first to use (the back link's weight) could swap in between the
  // measures and move the whole screen 2 px. A face's load() waits for it in both engines; document.fonts.ready doesn't in WebKit, which
  // reads a swap face still on its way as "error".
  await page.evaluate(() => Promise.all([...document.fonts].map((f) => f.load())));
  const archive = page.getByRole('button', { name: 'Archive', exact: true });
  const remove = page.getByRole('button', { name: 'Remove', exact: true });
  await archive.evaluate((el) => el.scrollIntoView({ block: 'center' })); // clear of the dock: the tap then doesn't scroll
  const was = [await archive.boundingBox(), await remove.boundingBox()];
  // The page's clock runs at real speed until paused, so the 8 seconds count from the first tap as the page saw it, not from when the test
  // moves the clock: a loaded host takes 500 ms or more over the tap and the checks after it.
  await page.evaluate(() => document.addEventListener('click', () => { /** @type {any} */ (window).tappedAt = Date.now(); }, { capture: true, once: true }));
  await archive.click();
  const again = page.getByRole('button', { name: 'Tap again to archive' });
  await expect(again).toBeVisible();
  expect([await again.boundingBox(), await remove.boundingBox()]).toEqual(was);
  await page.clock.pauseAt(await page.evaluate(() => /** @type {any} */ (window).tappedAt + 7_500));
  await expect(again).toBeVisible();
  await page.clock.fastForward(600);
  await expect(archive).toBeVisible();
  await expect(again).toHaveCount(0);
});

test("review m2: a question's history entry left from before a reload is never taken for a new question's: answering stays on the screen", async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Big Sur');
  const trip = page.url();
  // What a reload with a question open leaves: an entry of an earlier page's first question.
  await page.evaluate(() => history.replaceState({ ...history.state, annaiAsk: 'ask-0' }, ''));
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('dialog', { name: 'Big Sur' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(page.url()).toBe(trip);
  await expect(page.getByRole('heading', { level: 1, name: 'Big Sur' })).toBeVisible();
});

/**
 * The welcome has been seen on this device, and the open conversation (resume.js keepOpen) was last talked in `ago` ms before now, as its log's write stamps
 * its record. old: it is kept where annai kept it until 2026-12, in the app settings, and not on the device.
 * @param {import('@playwright/test').Page} page @param {string} id @param {number} ago @param {{ old?: boolean }} [o]
 */
async function talkedAgo(page, id, ago, { old = false } = {}) {
  await page.evaluate(async ({ id, ago, old }) => {
    const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
    const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
    const { updateAppSettings } = await import(/** @type {string} */ ('/src/core/settings.js'));
    const store = await createIdbStore();
    await updateAppSettings(new Workspace(store), { welcomedAt: Date.now(), ...(old ? { activeTrip: id } : {}) });
    if (old) localStorage.removeItem('annai.open');
    else localStorage.setItem('annai.open', id);
    await store.tx(['scopes'], 'readwrite', async (/** @type {any} */ t) => t.putScope({ ...(await t.getScope(id)), talked: Date.now() - ago }));
    store.close();
  }, { id, ago, old });
}

// The user, "Last chat if recent, else timeline (Recommended)" (timeline stage 7): a plain start opens the conversation last talked in under 12 hours ago,
// or one happening; else home. Never Details, a file or Settings.
test('a plain start opens the conversation talked in under 12 hours ago, else Trips; a link is respected', async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Big Sur');
  await openItinerary(page);
  await talkedAgo(page, id, 60 * 60_000);
  await page.goto('/'); // a new launch from the Home Screen icon
  await expect.poll(() => page.url()).toMatch(new RegExp(`#/trip/${id}/talk$`));
  await expect(page.locator('.talk-name')).toHaveText('Big Sur');
  // A link that points at a screen is respected.
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  // Talked in 12 hours and more ago: home.
  await talkedAgo(page, id, 12 * 60 * 60_000 + 60_000);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  expect(page.url()).not.toContain('/trip/');
  // Gone: removed, while it was the one open and talked in a minute ago.
  await page.goto(`/#/trip/${id}`);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('dialog', { name: 'Big Sur' }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  expect(page.url()).not.toContain('/trip/');
});

test('the first start after the update opens the conversation the app settings had as the open one, and keeps it on the device', async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Big Sur');
  const other = await startNamed(page, 'Kyoto');
  const kept = () => page.evaluate(() => localStorage.getItem('annai.open'));
  await expect.poll(kept).toBe(other); // its open is over: it won't be kept again below
  await talkedAgo(page, id, 60 * 60_000, { old: true });
  await page.goto('/');
  await expect.poll(() => page.url()).toMatch(new RegExp(`#/trip/${id}/talk$`));
  await expect(page.locator('.talk-name')).toHaveText('Big Sur');
  await expect.poll(kept).toBe(id);
});

test("a trip's card says when a file is waiting to be read", async ({ page }) => {
  await openApp(page);
  const trip = await startNamed(page, 'Kyoto', { start: '2026-12-01', end: '2026-12-05' }); // dated: a card, which says what waits to be read
  await writeRecords(page, trip, { text: { '/files/temple.txt': 'Temple tickets' } });
  await writeEvent(page, trip, { type: 'wake', data: { id: 'w-1', reasons: [{ kind: 'file', text: 'A file was moved here.', files: ['/files/temple.txt'] }] } });
  await page.goto('/#/trips');
  await expect(page.locator('.trip-card', { hasText: 'Kyoto' })).toContainText('1 file waiting to be read');
  // Filed in a turn that then failed: a booking came from it, with no end of her turn. The card says what its Files list says: nothing waits.
  await writeRecords(page, trip, { write: { '/bookings/temple.json': { id: 'temple', kind: 'event', status: 'unverified', source: '/files/temple.txt', title: 'Temple tickets', unsure: [] } } });
  await page.reload();
  await expect(page.locator('.trip-card', { hasText: 'Kyoto' })).toContainText('Dec');
  await expect(page.locator('.trip-card', { hasText: 'Kyoto' })).not.toContainText('waiting to be read');
});

test("a trip's Files: each file's short name and what it is; opening one; adding one by hand", async ({ page }) => {
  await openApp(page);
  const trip = await startNamed(page, 'Anchorage');
  await putFile(page, trip, '/files/flight.pdf', await readFile('test/fixtures/bookings/flight.pdf'), 'application/pdf');
  await putFile(page, trip, '/files/new.pdf', Buffer.from('%PDF-1.4 new'), 'application/pdf');
  await putFile(page, trip, '/files/view.png', PNG, 'image/png');
  await writeRecords(page, trip, { write: {
    '/bookings/flight.json': { id: 'flight', kind: 'flight', status: 'unverified', source: '/files/flight.pdf', title: 'ANNAI AIR AN 123', unsure: [] },
    '/names.json': { '/files/flight.pdf': 'ANNAI AIR flight · Nov 20' },
  } });
  await page.reload();
  const files = page.getByRole('region', { name: 'Files', exact: true });
  await expect(files.locator('.trip-file')).toHaveCount(2); // the trip photo is among its photos, not here
  const flight = files.locator('.trip-file').first();
  await expect(flight.locator('.name')).toHaveText('ANNAI AIR flight · Nov 20');
  await expect(flight.locator('.became')).toHaveText('Flight');
  await expect(files.locator('.trip-file').nth(1)).toContainText('new.pdf');
  await expect(files.locator('.trip-file').nth(1).locator('.became')).toHaveText('Nothing yet');
  // One tap target: the row's single link opens the file's details.
  await expect(flight.getByRole('link')).toHaveAttribute('href', /\/booking\?path=/);
  // Adding one by hand.
  await page.getByLabel('Add photos or files').setInputFiles({ name: 'ferry.txt', mimeType: 'text/plain', buffer: Buffer.from('Ferry TESTQ1 at 09:00') });
  await expect(files.locator('.trip-file', { hasText: 'ferry.txt' })).toBeVisible();
});

test('All files is folded below Files, and still has notes, memory, the raw records and the box that adds a file by path', async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Anchorage');
  const fold = page.locator('details.all-files');
  await expect(fold).not.toHaveAttribute('open', '');
  await expect(page.getByLabel('File path')).toBeHidden();
  // Below Files.
  expect(await fold.evaluate((el) => Boolean(/** @type {Node} */ (document.querySelector('.trip-files')).compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await allFiles(page);
  await expect(page.getByRole('link', { name: /^\/trip\.json/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^\/memory\.md/ })).toBeVisible();
  await page.getByLabel('File path').fill('/notes/day1.md');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { name: '/notes/day1.md' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Details', exact: true }).click();
  // The fold stays open while annai runs.
  await expect(page.getByRole('link', { name: /^\/notes\/day1\.md/ })).toBeVisible();
});

// Timeline stage 3: each conversation has its own address, #/trip/<id>/talk, and only a move there opens it.
const hashOf = (/** @type {import('@playwright/test').Page} */ page) => new URL(page.url()).hash;
/** The conversation on screen. @param {import('@playwright/test').Page} page */
const convo = (page) => page.locator('main .screen:has(.convo)');
/** What Shiori said in a scope's log, as the page's store has it. @param {import('@playwright/test').Page} page @param {string} scope */
const herLines = (page, scope) => page.evaluate(async (scope) => {
  const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
  const store = await createIdbStore();
  const lines = await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(scope, { types: ['out.speak'] }));
  store.close();
  return lines.map((/** @type {any} */ e) => String(e.data?.text ?? ''));
}, scope);
/** Counts the conversations opened from now on, as window.opens. @param {import('@playwright/test').Page} page */
const countOpens = (page) => page.evaluate(async () => {
  const { Halves } = await import(/** @type {string} */ ('/src/core/agent/halves.js'));
  const open = Halves.prototype.open;
  /** @type {any} */ (window).opens = [];
  Halves.prototype.open = function (/** @type {any[]} */ ...a) {
    /** @type {any} */ (window).opens.push(a[0]);
    return open.apply(this, a);
  };
});

test('Back from a conversation reached by #/talk goes to where you came from', async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await goToHash(page, '#/talk'); // a link to the plain address (as a plugin's or an old bookmark's)
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}/talk`);
  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe('#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  // #/plan the same way.
  await goToHash(page, '#/plan');
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}/plan`);
  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe('#/settings');
});

test('an address whose trip is gone goes home, and Back does not return to it', async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  for (const gone of ['#/trip/trip-gone1/talk', '#/trip/trip-gone1/plan', '#/trip/trip-gone1', '#/trip/me/talk']) {
    await goToHash(page, gone);
    await expect.poll(() => hashOf(page)).toBe('#/trips');
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
    await page.goBack();
    await expect.poll(() => hashOf(page)).toBe('#/settings');
  }
});

test('opening #/trip/<b>/talk with a turn running in a stops it; a redraw of a trip screen after Shiori moved on opens nothing', async ({ page }) => {
  const speak = anthropicToolReply([{ name: 'speak', input: { text: 'From the slow turn.' } }, { name: 'sleep', input: {} }]);
  const llm = await startModelServer({ '/b/v1/messages': { status: 200, type: 'text/event-stream', body: speak, delayMs: 4000 } });
  try {
    await modelSetUp(page, llm.origin, 'Kyoto');
    const a = decodeURIComponent(hashOf(page).split('/')[2]);
    await goHome(page);
    const b = await startNamed(page, 'Osaka');
    await goToHash(page, `#/trip/${a}/talk`);
    await expect(convo(page)).toContainText('Kyoto');
    await page.getByRole('button', { name: 'Type', exact: true }).click();
    await page.getByLabel('Message to Shiori').fill('Where is the temple?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBeGreaterThan(0); // her turn is waiting on the model
    await countOpens(page);
    await goToHash(page, `#/trip/${b}/talk`);
    await expect(convo(page)).toContainText('Osaka');
    await page.waitForTimeout(5000); // past the model's reply
    expect(await herLines(page, a)).toEqual([]); // stopped: its reply wrote nothing
    expect(await page.evaluate(() => /** @type {any} */ (window).opens)).toEqual([b]);
    // Shiori moves the conversation to Kyoto (the user's Open on annai's card, carryOn): the screen goes there, and nothing opens Osaka again.
    await catchAgent(page);
    await goToHash(page, `#/trip/${a}`);
    // Details drawn first: else Osaka's conversation from before still shows while Kyoto is the open one, and the move finds Kyoto open.
    await expect(page.getByRole('heading', { level: 1, name: 'Kyoto' })).toBeVisible();
    await goToHash(page, `#/trip/${b}/talk`);
    await expect(convo(page)).toContainText('Osaka');
    await page.evaluate(async () => { /** @type {any} */ (window).opens = []; });
    await page.evaluate((a) => /** @type {any} */ (window).agent.carryOn(a, [], new AbortController().signal), a);
    await expect.poll(() => hashOf(page)).toBe(`#/trip/${a}/talk`);
    await expect(convo(page)).toContainText('Kyoto');
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => /** @type {any} */ (window).opens)).toEqual([a]); // hers only
    // The move replaced the old entry: Back goes to Kyoto's Details, not to Osaka's conversation.
    await page.goBack();
    await expect.poll(() => hashOf(page)).toBe(`#/trip/${a}`);
  } finally {
    await llm.stop();
  }
});

test('a reload on #/trip/<id>/talk shows that conversation, not the last one active', async ({ page }) => {
  await openApp(page);
  const a = await startNamed(page, 'Kyoto');
  await goHome(page);
  const b = await startNamed(page, 'Osaka');
  await writeEvent(page, a, { type: 'out.speak', data: { id: 's1', text: 'A line in Kyoto.' } });
  await writeEvent(page, b, { type: 'out.speak', data: { id: 's2', text: 'A line in Osaka.' } });
  await goToHash(page, `#/trip/${a}`); // Kyoto is the active trip now
  await expect(page.getByRole('heading', { level: 1, name: 'Kyoto' })).toBeVisible();
  await page.goto(`/#/trip/${b}/talk`);
  await page.reload();
  await expect(page.locator('.convo')).toContainText('A line in Osaka.');
  await expect(page.locator('.convo')).not.toContainText('A line in Kyoto.');
  expect(hashOf(page)).toBe(`#/trip/${b}/talk`);
});

// Timeline stage 3: Details is the trip's page: its name and dates change here; Recap and Replay once dated; what it has cost.
/** The trip's trip.json, as stored. @param {import('@playwright/test').Page} page @param {string} trip */
const tripJson = (page, trip) => page.evaluate(async (trip) => {
  const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
  const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
  const store = await createIdbStore();
  const v = await new Workspace(store).readJSON(trip, '/trip.json');
  store.close();
  return v;
}, trip);

/**
 * Empties a date field as a person at a keyboard does, part by part. Not fill(''): the Linux WebKit these tests run (27.2) edits a date in parts, as a
 * Mac does and an iPhone's picker doesn't, and a field a script emptied fails checkValidity() there (its validity reads valid), so its form silently
 * doesn't submit.
 * @param {import('@playwright/test').Locator} field
 */
async function emptyDate(field) {
  await field.focus();
  for (const key of ['Delete', 'ArrowRight', 'Delete', 'ArrowRight', 'Delete']) await field.page().keyboard.press(key);
  await expect(field).toHaveValue('');
}

test('Details changes the name and the dates; a cleared date goes, a backward range and a blank name say why', async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  const form = page.locator('form.trip-edit');
  await form.getByLabel('Name', { exact: true }).fill('Kyoto in spring');
  await form.getByLabel('Starts').fill('2027-04-01');
  await form.getByLabel('Ends').fill('2027-04-05');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Kyoto in spring' })).toBeVisible();
  expect(await tripJson(page, id)).toMatchObject({ title: 'Kyoto in spring', start: '2027-04-01', end: '2027-04-05' });
  // A cleared date goes from the file: a blank is never written (the schema refuses '').
  await emptyDate(form.getByLabel('Ends'));
  await form.evaluate((el) => el.setAttribute('data-old', ''));
  await form.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => 'end' in (await tripJson(page, id))).toBe(false);
  expect((await tripJson(page, id)).start).toBe('2027-04-01');
  // Backward: said, and nothing is written. Once the save's form is drawn again: its fields are free as the write ends, and the draw after it would take what is typed and said within that moment along.
  await expect(page.locator('form.trip-edit[data-old]')).toHaveCount(0);
  await form.getByLabel('Ends').fill('2027-03-30');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toHaveText("The trip can't end before it starts.");
  expect('end' in (await tripJson(page, id))).toBe(false);
  // A blank name: said, and nothing is written.
  await emptyDate(form.getByLabel('Ends'));
  await form.getByLabel('Name', { exact: true }).fill('  ');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toHaveText('Give it a name.');
  expect((await tripJson(page, id)).title).toBe('Kyoto in spring');
  // Both dates cleared: an undated trip again.
  await form.getByLabel('Name', { exact: true }).fill('Kyoto in spring');
  await emptyDate(form.getByLabel('Starts'));
  await form.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => 'start' in (await tripJson(page, id))).toBe(false);
  // Shown on Trips by its new name.
  await goHome(page);
  await expect(page.locator('.trip-card', { hasText: 'Kyoto in spring' })).toBeVisible();
});

test('Recap and Replay show once dated', async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await expect(page.getByRole('main').getByRole('link', { name: 'Itinerary', exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Recap', exact: true })).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('link', { name: 'Replay', exact: true })).toHaveCount(0);
  const form = page.locator('form.trip-edit');
  await form.getByLabel('Starts').fill('2027-04-01');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('main').getByRole('link', { name: 'Recap', exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Replay', exact: true })).toBeVisible();
});

test('an undated trip with a recap shows Recap, and never Replay; one with neither shows neither', async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  const link = (/** @type {string} */ name) => page.getByRole('main').getByRole('link', { name, exact: true });
  await expect(link('Itinerary')).toBeVisible();
  await expect(link('Recap')).toHaveCount(0); // undated, no recap
  await expect(link('Replay')).toHaveCount(0);
  await writeRecords(page, id, { text: { '/recap.md': '# Kyoto\nTea.' } });
  await page.reload();
  await expect(link('Recap')).toBeVisible(); // undated, with its recap
  await expect(link('Replay')).toHaveCount(0);
  await expect(link('Recap')).toHaveAttribute('href', `#/trip/${id}/recap`);
});

test("Details and the conversation say what it has cost by its dates, a chat's conversation and a dated trip's trip, and Details' buttons and question fit both; the welcome names Trips, where its + is (backlog 5)", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto'); // no dates: a chat
  await writeEvent(page, id, { type: 'model.turn', data: { cost: 0.42 } });
  await page.reload();
  const main = page.getByRole('main');
  const buttons = async () => {
    // The same words for a chat and a trip: no "trip" or "conversation" in a button.
    for (const name of ['Export', 'Archive', 'Remove']) await expect(main.getByRole('button', { name, exact: true })).toBeVisible();
    await expect(main).not.toContainText(/(Export|Archive|Remove) (trip|conversation)/);
  };
  await expect(main).toContainText('This conversation so far: $0.42');
  await buttons();
  await main.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Kyoto' })).toContainText('This removes everything in it from this device');
  await page.keyboard.press('Escape');
  // Its conversation says the same of what it has cost as its Details does, once it shows: Details says these words too, and stays on show
  // until the conversation is drawn. Read before that, they are Details', and the move back finds Details' old form, drawn over by the new one.
  await goToHash(page, `#/trip/${id}/talk`);
  await atConversation(page);
  await expect(main).toContainText('This conversation so far: $0.42');
  await expect(main).not.toContainText('This trip so far');
  // Dated there, it is a trip, and both say so.
  await goToHash(page, `#/trip/${id}`);
  const form = page.locator('form.trip-edit');
  await form.getByLabel('Starts').fill('2027-04-01');
  await form.getByLabel('Ends').fill('2027-04-05');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(main).toContainText('This trip so far: $0.42');
  await expect(main).not.toContainText('This conversation so far');
  await buttons();
  await goToHash(page, `#/trip/${id}/talk`);
  await atConversation(page);
  await expect(main).toContainText('This trip so far: $0.42');
  await expect(main).not.toContainText('This conversation so far');
  await goToHash(page, '#/welcome');
  await expect(main.getByText('Tap + on Trips to talk to her, or tap her in any conversation.')).toBeVisible();
});

// A plain chat (no dates) is not called a trip: each of the six places has words that fit a chat and a trip alike (the user's pick
// 2026-11-13, "One later sweep (Recommended)").
test("a plain chat isn't called a trip: All files heads its loose files /, as a folder's are headed notes/", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await allFiles(page);
  const files = page.locator('section.files');
  await expect(files.getByRole('heading', { name: '/', exact: true })).toBeVisible();
  await expect(files.getByRole('heading', { name: 'Trip', exact: true })).toHaveCount(0);
});

test("a plain chat isn't called a trip: a file's crumb goes back to Details", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await allFiles(page);
  await page.getByRole('link', { name: /^\/trip\.json/ }).click();
  const crumb = page.getByRole('main').locator('.crumbs').getByRole('link', { name: 'Details', exact: true });
  await crumb.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Kyoto' })).toBeVisible();
});

test("a plain chat isn't called a trip: a blank name in Details asks to give it a name", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  const form = page.locator('form.trip-edit');
  await form.getByLabel('Name', { exact: true }).fill('  ');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toHaveText('Give it a name.');
});

test("a plain chat isn't called a trip: its empty Itinerary says where a calendar file goes", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await page.getByRole('main').getByRole('link', { name: 'Itinerary', exact: true }).click();
  await expect(page.getByText('No itinerary yet. Ask Shiori to plan with you, or add a calendar file (.ics) in Details.')).toBeVisible();
});

test("a plain chat isn't called a trip: archived, Trips lists it under Archived", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('button', { name: 'Tap again to archive' }).click();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await page.getByText('Archived (1)', { exact: true }).click();
  await expect(page.getByRole('link', { name: /Kyoto/ })).toBeVisible();
});

test("a plain chat isn't called a trip: its export, opened, says when and from what it was exported", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const file = await buildAndSave(page);
  await goHome(page);
  await page.getByLabel('Open an annai file').setInputFiles(file);
  await expect(page.getByRole('heading', { name: 'Open an annai file' })).toBeVisible();
  await expect(page.getByText(/^Exported .+ from annai \S+\.$/)).toBeVisible();
});

// The user's second list (2026-11-13, "Include them now (Recommended)"): the same rule for the import screen, the broken-file line, and
// the lines a plain chat shows about its files, offline pack and recap.
test("a plain chat isn't called a trip: a broken itinerary file says to open the files in Details", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  await writeRecords(page, id, { text: { '/plan/broken.json': 'not json' } });
  await page.getByRole('main').getByRole('link', { name: 'Itinerary', exact: true }).click();
  await expect(page.getByText("1 itinerary file couldn't be read. Open the files in Details to fix it.")).toBeVisible();
});

test("a plain chat isn't called a trip: its export, opened over the copy you have, replaces it into Archived", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const file = await buildAndSave(page);
  await goHome(page);
  await page.getByLabel('Open an annai file').setInputFiles(file);
  const panel = page.locator('main .panel');
  await expect(page.getByRole('heading', { level: 1, name: 'Open an annai file' })).toBeVisible();
  await expect(panel.getByLabel('Add as a new one')).toBeVisible();
  await page.getByLabel('Replace mine (yours moves to Archived)').check();
  await expect(panel).not.toContainText(/trip/i);
  await page.getByRole('button', { name: 'Import' }).click();
  await expect(page.getByText('1 older copy moved to Archived.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Kyoto' })).toBeVisible();
  await expect(panel).not.toContainText(/trip/i);
});

test("a plain chat isn't called a trip: a file with nothing to open says so for trips and chats alike", async ({ page }) => {
  await openApp(page);
  await goToHash(page, '#/settings');
  await page.getByRole('button', { name: 'Export everything' }).click();
  const file = await buildAndSave(page);
  await goHome(page);
  await page.getByLabel('Open an annai file').setInputFiles(file);
  await expect(page.getByText('There are no trips or conversations in this file.')).toBeVisible();
});

test("a plain chat isn't called a trip: Settings says an export someone sent you, not a trip", async ({ page }) => {
  await openApp(page);
  await goToHash(page, '#/settings');
  await expect(page.getByText('An export someone sent you, or a backup to bring back:')).toBeVisible();
  await expect(page.getByLabel('Open an annai file')).toBeAttached();
});

test("a plain chat isn't called a trip: a file it hasn't got, and a recap not written yet", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  await goToHash(page, `#/trip/${encodeURIComponent(id)}/booking?path=${encodeURIComponent('/files/nope.pdf')}`);
  await expect(page.getByRole('heading', { name: "This file can't be found" })).toBeVisible();
  await goToHash(page, `#/trip/${encodeURIComponent(id)}/recap`);
  await expect(page.getByText("No recap yet. annai's utility model writes it from what happened on the dates set in Details:", { exact: false })).toBeVisible();
});

test('the crumb goes back to the conversation', async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  const crumb = page.getByRole('main').locator('.crumbs a');
  await expect(crumb).toContainText('Conversation');
  await crumb.click();
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}/talk`);
});

test("Save in Details writes only what was changed there, so dates Shiori wrote meanwhile stay", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto'); // Details, undated
  await writeRecords(page, id, { patch: { '/trip.json': { start: '2027-04-01', end: '2027-04-05' } } }); // her patch, with Details still drawn
  const form = page.locator('form.trip-edit');
  await form.getByLabel('Name', { exact: true }).fill('Kyoto in spring');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Kyoto in spring' })).toBeVisible();
  expect(await tripJson(page, id)).toMatchObject({ title: 'Kyoto in spring', start: '2027-04-01', end: '2027-04-05' });
  // And the other way: a date changed here leaves a name she wrote.
  await writeRecords(page, id, { patch: { '/trip.json': { title: 'Kyoto and Nara' } } });
  await form.getByLabel('Ends').fill('2027-04-06');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await tripJson(page, id)).end).toBe('2027-04-06');
  expect((await tripJson(page, id)).title).toBe('Kyoto and Nara');
});

test("Details' Save doesn't write a backward range when the dates changed since it was drawn", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  const form = page.locator('form.trip-edit');
  await form.getByLabel('Starts').fill('2027-06-15'); // only Starts, on an undated trip; the focus keeps the screen from being drawn again
  await writeRecords(page, id, { patch: { '/trip.json': { start: '2027-06-10', end: '2027-06-12' } } }); // Shiori dated the trip meanwhile
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toHaveText("The trip can't end before it starts.");
  expect(await tripJson(page, id)).toMatchObject({ start: '2027-06-10', end: '2027-06-12' });
  await expect(form.getByLabel('Starts')).toBeEditable(); // let go again, to be put right
});

// Back and Forward over a removed trip's entries (timeline stage 3 fix pass): they go on to the screen on the other side, never
// stopping on Trips once for each entry. The shell numbers its history entries (history.state.annaiIdx); the tests wait on that number.
/** Which entry of the shell's history this is. @param {import('@playwright/test').Page} page */
const idxOf = (page) => page.evaluate(() => history.state?.annaiIdx ?? null);
/** Whether Forward goes anywhere (a hash-only move gives Playwright no response to tell by). @param {import('@playwright/test').Page} page */
const forwardMoves = (page) => page.evaluate(() => new Promise((resolve) => {
  addEventListener('popstate', () => resolve(true), { once: true });
  history.forward();
  setTimeout(() => resolve(false), 400);
}));
/** Whether Back stays in annai: false when it leaves for what came before annai in the tab. @param {import('@playwright/test').Page} page */
async function backStays(page) {
  await page.goBack();
  return page.url().startsWith('http://127.0.0.1:8790/');
}
/** On Details: Remove, asked and asked again. @param {import('@playwright/test').Page} page @param {string} title */
async function removeFromDetails(page, title) {
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('dialog', { name: title }).getByRole('button', { name: 'Remove' }).click();
}
/** Settings, then Trips, a trip started and opened, its conversation, its name (Details again), then Remove trip: the app is on Trips. @returns {Promise<string>} the trip's id */
async function removedAfterVisits(/** @type {import('@playwright/test').Page} */ page) {
  await openApp(page);
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await goHome(page);
  const id = await startNamed(page, 'Kyoto'); // its Details
  await page.getByRole('main').locator('.crumbs a').click(); // its conversation
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}/talk`);
  await page.locator('.talk-head .talk-name').click(); // its Details again
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}`);
  await removeFromDetails(page, 'Kyoto');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await expect.poll(() => hashOf(page)).toBe('#/trips');
  return id;
}

test("Remove trip leaves the way Back does: one Back shows the screen before the trip, and Forward shows Trips once, then nothing", async ({ page }) => {
  await removedAfterVisits(page);
  expect(await idxOf(page)).toBe(2); // Trips, Settings, then Trips pushed from Settings: the trip's entries and the Trips before it are gone
  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe('#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  expect(await idxOf(page)).toBe(1);
  await page.goForward();
  await expect.poll(() => idxOf(page)).toBe(2);
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  expect(await forwardMoves(page)).toBe(false); // nothing is left ahead
});

test("Remove trip from a fresh start puts Trips at the first entry, with nothing behind it", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await removeFromDetails(page, 'Kyoto');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await expect.poll(() => idxOf(page)).toBe(0);
  expect(await backStays(page)).toBe(false); // Back leaves annai: the tab's first entry is Trips
});

test("Remove trip after a start that resumed into the trip's conversation puts Trips at the first entry", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  await talkedAgo(page, id, 60_000); // the welcome has been seen, and the conversation was talked in a minute ago
  await page.goto('/'); // a new launch: it resumes into the conversation, the first entry
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}/talk`);
  await goHome(page);
  await goToHash(page, `#/trip/${id}`);
  await removeFromDetails(page, 'Kyoto');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await expect.poll(() => idxOf(page)).toBe(0);
});

test("Remove trip on the first entry of the history shows Trips there, and goes nowhere", async ({ page, context }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  await page.close(); // annai runs in one tab at a time
  const second = await context.newPage();
  await second.addInitScript(() => { try { localStorage.setItem('annai.forceDownload', '1'); } catch { /* storage blocked */ } });
  await second.goto(`/#/trip/${id}`); // the trip's Details is the first entry
  await expect(second.getByRole('heading', { level: 1, name: 'Kyoto' })).toBeVisible();
  await removeFromDetails(second, 'Kyoto');
  await expect(second.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await expect.poll(() => hashOf(second)).toBe('#/trips');
  expect(await idxOf(second)).toBe(0);
  expect(second.url().startsWith('http://127.0.0.1:8790/')).toBe(true); // still annai
});

/** Marks the screen drawn now, so a later check can tell whether it was drawn again. @param {import('@playwright/test').Page} page */
const mark = (page) => page.evaluate(() => { document.querySelector('main .screen')?.setAttribute('data-drawn-once', 'yes'); });
/** Whether the screen is the one marked, and nothing newer replaced it. @param {import('@playwright/test').Page} page */
const stillMarked = (page) => page.locator('main .screen[data-drawn-once=yes]').count().then((n) => n === 1);

/** Marks Trips once it is drawn: the walk's number reads 0 a moment before its one drawing of Trips lands. @param {import('@playwright/test').Page} page */
const markTrips = async (page) => {
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await mark(page);
};

test("Forward with nothing new ahead does nothing: after Remove trip from a fresh start, Trips stays the one drawn", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await removeFromDetails(page, 'Kyoto');
  await expect.poll(() => idxOf(page)).toBe(0);
  await markTrips(page);
  await page.goForward(); // the removed trip's entry is ahead: nothing to show
  await page.waitForTimeout(500);
  expect(await idxOf(page)).toBe(0);
  expect(hashOf(page)).toBe('#/trips');
  expect(await stillMarked(page)).toBe(true);
});

/**
 * Holds the store's trip records for ms, as a slow phone's storage would, so a draw begun now is still in flight when the next move comes;
 * then two Forwards, gap ms apart. @param {import('@playwright/test').Page} page
 */
const forwardTwiceInOneDraw = (page, ms = 300, gap = 30) => page.evaluate(async ({ ms, gap }) => {
  const db = await new Promise((r) => { const q = indexedDB.open('annai'); q.onsuccess = () => r(q.result); });
  const scopes = /** @type {IDBDatabase} */ (db).transaction(['scopes'], 'readwrite').objectStore('scopes');
  const until = performance.now() + ms;
  const spin = () => { if (performance.now() < until) scopes.count().onsuccess = spin; };
  spin();
  history.forward();
  setTimeout(() => history.forward(), gap);
}, { ms, gap });

test("two Forwards inside Trips' draw, over a removed trip's entry at the end: Trips is drawn under its own address, not the screen before it", async ({ page }) => {
  await openApp(page, '#/settings');
  await goToHash(page, '#/trips');
  const id = await startNamed(page, 'Kyoto'); // Settings 0, Trips 1, Kyoto 2
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await removeBehind(page, id);
  await forwardTwiceInOneDraw(page); // the second lands on Kyoto's entry while Trips draws: back to Trips, which must still be drawn
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await page.waitForTimeout(500);
  expect([hashOf(page), await idxOf(page)]).toEqual(['#/trips', 1]);
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
});

test("two Forwards from Trips inside a trip's draw, over a removed trip's entry at the end: that trip is drawn under its own address, not Trips", async ({ page }) => {
  await openApp(page);
  const nara = await startNamed(page, 'Nara');
  await goToHash(page, '#/trips');
  const kyoto = await startNamed(page, 'Kyoto'); // Trips 0, Nara 1, Trips 2, Kyoto 3
  await page.goBack();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Nara' })).toBeVisible();
  await goToHash(page, `#/trip/${kyoto}`); // Trips 0, Nara 1, Kyoto 2: cuts the rest off
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Nara' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await expect.poll(() => idxOf(page)).toBe(0);
  await removeBehind(page, kyoto);
  await forwardTwiceInOneDraw(page); // the second lands on Kyoto's entry while Nara draws: back to Nara, which must still be drawn
  await expect(page.getByRole('heading', { level: 1, name: 'Nara' })).toBeVisible();
  await page.waitForTimeout(500);
  expect([hashOf(page), await idxOf(page)]).toEqual([`#/trip/${nara}`, 1]);
  await expect(page.getByRole('heading', { level: 1, name: 'Nara' })).toBeVisible();
});

test("Forward after Remove trip from a resumed start does nothing, twice", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  await talkedAgo(page, id, 60_000);
  await page.goto('/');
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}/talk`);
  await goHome(page);
  await goToHash(page, `#/trip/${id}`);
  await removeFromDetails(page, 'Kyoto');
  await expect.poll(() => idxOf(page)).toBe(0);
  await markTrips(page);
  for (let i = 0; i < 2; i++) {
    await page.goForward();
    await page.waitForTimeout(500);
    expect(hashOf(page)).toBe('#/trips');
    expect(await stillMarked(page), `Forward ${i + 1}`).toBe(true);
  }
});

test("Forward over a trip removed some other way ends on the Trips it began on, and draws nothing new", async ({ page }) => {
  await openApp(page);
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await goHome(page);
  const id = await startNamed(page, 'Kyoto'); // Trips, Settings, Trips, Details
  await goHome(page);
  await removeBehind(page, id);
  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe('#/settings');
  await page.goForward(); // the Trips before the trip
  await expect.poll(() => idxOf(page)).toBe(2);
  await markTrips(page);
  await page.goForward(); // the trip's entry, then the Trips after it: the screen it left
  await page.waitForTimeout(500);
  expect(await idxOf(page)).toBe(2);
  expect(hashOf(page)).toBe('#/trips');
  expect(await stillMarked(page)).toBe(true);
});

test("Forward after the photo viewer is closed does nothing: its entry is passed, and nothing is drawn again", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  const screen = await viewerOverFile(page);
  await page.goBack(); // closes the viewer: its entry waits ahead
  await expect(page.getByRole('dialog', { name: /^Photo / })).toHaveCount(0);
  await expect.poll(() => idxOf(page)).toBe(screen);
  await mark(page);
  await page.goForward();
  await page.waitForTimeout(500);
  expect(await idxOf(page)).toBe(screen);
  expect(await stillMarked(page)).toBe(true);
  await expect(page.getByRole('dialog', { name: /^Photo / })).toHaveCount(0);
});

test("Forward after the photo viewer is closed does nothing, also when a screen was visited ahead of its file before it opened", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  const screen = await viewerOverFile(page);
  await page.goBack(); // closes the viewer
  await expect(page.getByRole('dialog', { name: /^Photo / })).toHaveCount(0);
  await goToHash(page, '#/settings'); // a screen ahead of the file
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Open the photo full size' }).click(); // its entry cuts Settings off
  await expect(page.getByRole('dialog', { name: /^Photo / })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog', { name: /^Photo / })).toHaveCount(0);
  await expect.poll(() => idxOf(page)).toBe(screen);
  await page.goForward(); // only the closed viewer's entry is ahead
  await expect.poll(() => idxOf(page)).toBe(screen);
  await page.goBack(); // a different screen, not the file again
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}`);
});

test("after a Forward that does nothing, Trips drawn again keeps its place", async ({ page }) => {
  await openApp(page);
  // Enough rows to scroll: chats talked in over the last days.
  await page.evaluate(async () => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { Workspace } = await load('/src/core/workspace.js');
    const { createTrip } = await load('/src/core/scopes.js');
    const { record } = await load('/src/core/agent/log.js');
    const store = await createIdbStore();
    for (let i = 0; i < 16; i++) {
      const id = await createTrip(new Workspace(store), { title: `Chat ${i}` });
      await record(store, id, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', `Chat ${i}`]], now: Date.now() - (16 - i) * 3_600_000 });
    }
    store.close();
  });
  await startNamed(page, 'Kyoto');
  await removeFromDetails(page, 'Kyoto');
  await markTrips(page);
  await page.goForward(); // the removed trip's entry is ahead: nothing to show
  await page.waitForTimeout(500);
  expect(await stillMarked(page)).toBe(true);
  await page.locator('.past .trip-card').first().scrollIntoViewIfNeeded();
  await page.evaluate(() => scrollBy(0, 240));
  const y = await page.evaluate(() => scrollY);
  expect(y).toBeGreaterThan(200);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // annai back at the front: Trips is drawn again
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(y - 120); // not back where it was at the Forward
});

test("a reload while the photo viewer is open shows its file, and Back then goes on to the screen before", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  const screen = await viewerOverFile(page);
  await page.reload(); // as an iPhone reloads an app it set aside
  await expect(page.getByRole('button', { name: 'Open the photo full size' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: /^Photo / })).toHaveCount(0);
  await expect.poll(() => idxOf(page)).toBe(screen);
  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}`);
});

test("a reload while the photo viewer is open, after the screen ahead of its file was cut off: Forward does nothing, and Back goes on to the screen before", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  const screen = await viewerOverFile(page);
  await page.goBack(); // closes the viewer
  await expect(page.getByRole('dialog', { name: /^Photo / })).toHaveCount(0);
  await goToHash(page, '#/settings'); // a screen ahead of the file
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Open the photo full size' }).click(); // its entry cuts Settings off
  await expect(page.getByRole('dialog', { name: /^Photo / })).toBeVisible();
  await page.reload(); // as an iPhone reloads an app it set aside
  await expect(page.getByRole('button', { name: 'Open the photo full size' })).toBeVisible();
  await expect.poll(() => idxOf(page)).toBe(screen);
  await page.goForward(); // only the closed viewer's entry is ahead
  await expect.poll(() => idxOf(page)).toBe(screen);
  await page.goBack(); // a different screen, not the file again
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}`);
});

test("Back past the entry a photo viewer left behind lands on its screen once, not twice", async ({ page }) => {
  await openApp(page);
  const nara = await startNamed(page, 'Nara');
  await goHome(page);
  const kyoto = await startNamed(page, 'Kyoto');
  const screen = await viewerOverFile(page);
  await page.evaluate((id) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'annai.open', scope: id } })), nara);
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${nara}/talk`);
  await expect(convo(page)).toBeVisible(); // drawn: a Back inside the few ms before it is drawn is not one a person makes
  await page.goBack(); // over the viewer's entry, which nothing is open over now
  await expect.poll(() => idxOf(page)).toBe(screen);
  await expect(page.getByRole('button', { name: 'Open the photo full size' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: /^Photo / })).toHaveCount(0);
  await page.goForward(); // over the viewer's entry again, on to Nara's conversation
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${nara}/talk`);
  await expect(convo(page)).toBeVisible();
  await page.goBack();
  await expect.poll(() => idxOf(page)).toBe(screen);
  await expect(page.getByRole('button', { name: 'Open the photo full size' })).toBeVisible();
  await page.goBack(); // a different screen, not the file again
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${kyoto}`);
});

test("Back after Remove trip shows the screen before where it was left, not where Details was", async ({ page }) => {
  await openApp(page);
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await page.evaluate(() => scrollTo(0, 120));
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(120);
  await goToHash(page, '#/trips');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await startNamed(page, 'Kyoto');
  await page.getByRole('button', { name: 'Remove', exact: true }).scrollIntoViewIfNeeded();
  await page.evaluate(() => scrollBy(0, 400));
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(200); // Details is further down than Settings was
  await removeFromDetails(page, 'Kyoto');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(120);
});

test("a screen the user goes to while Remove trip runs is kept: the removal doesn't take them back", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Kyoto' })).toBeVisible();
  // "Remove", and in the same moment a tap on Settings: the removal ends after it.
  await page.evaluate(() => {
    /** @type {HTMLButtonElement} */ ([...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Remove')).click();
    location.hash = '#/settings';
  });
  await expect(page.getByText(/^Removed Kyoto\./)).toBeVisible();
  await page.evaluate(() => new Promise((done) => setTimeout(done, 400))); // a walk back would be under way by now
  expect(hashOf(page)).toBe('#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
});

test("Remove trip goes back over the Trips between, to the screen of the other trip before it", async ({ page }) => {
  await openApp(page);
  const a = await startNamed(page, 'Osaka'); // Trips, Osaka's Details
  await goHome(page);
  const x = await startNamed(page, 'Kyoto'); // Trips again, Kyoto's Details
  await removeFromDetails(page, 'Kyoto');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  expect(x).not.toBe(a);
  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${a}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Osaka' })).toBeVisible();
});

test("Back over a removed trip's entries also passes the Trips it left, which would show Trips again", async ({ page }) => {
  await openApp(page);
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await goHome(page);
  const id = await startNamed(page, 'Kyoto'); // Trips, Settings, Trips, Details
  await goHome(page);
  await removeBehind(page, id);
  expect(await idxOf(page)).toBe(4);
  await page.goBack(); // Details (gone) and the Trips before it are passed
  await expect.poll(() => hashOf(page)).toBe('#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  expect(await idxOf(page)).toBe(1);
});

test("a removed trip's entry that is the newest, reached by Forward from another screen, becomes Trips: the screen is never blank", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto'); // Trips, then its Details
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await goToHash(page, `#/trip/${id}`); // Settings, then Details again: the newest entry
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}`);
  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe('#/settings');
  const at = await idxOf(page);
  await removeBehind(page, id); // removed some other way than the button: its Details entry waits ahead
  await page.goForward();
  await expect.poll(() => hashOf(page)).toBe('#/trips');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  expect(await idxOf(page)).toBe(/** @type {number} */ (at) + 1); // in the entry's place
});

test("a removed trip's entry that is the first, reached by Back, becomes Trips: Back never leaves annai from a blank screen", async ({ page, context }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  await page.close(); // annai runs in one tab at a time
  const second = await context.newPage();
  await second.addInitScript(() => { try { localStorage.setItem('annai.forceDownload', '1'); } catch { /* storage blocked */ } });
  await second.goto(`/#/trip/${id}`); // the trip's Details is the first entry
  await expect(second.getByRole('heading', { level: 1, name: 'Kyoto' })).toBeVisible();
  await goHome(second);
  await second.evaluate(async (id) => {
    const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
    const { removeTrip } = await import(/** @type {string} */ ('/src/core/scopes.js'));
    const store = await createIdbStore();
    await removeTrip(store, id);
    store.close();
  }, id);
  await second.goBack();
  await expect.poll(() => hashOf(second)).toBe('#/trips');
  await expect(second.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  expect(await idxOf(second)).toBe(0); // in the entry's place
});

test("a trip screen whose trip can't be read says what failed", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  await page.evaluate((id) => { // the trip's record can't be read, as when WebKit loses its IndexedDB connection
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (/** @type {any} */ k) {
      if (this.name === 'scopes' && k === id) throw new DOMException('Connection to Indexed Database server lost. Refresh the page to try again', 'UnknownError');
      return get.call(this, k);
    };
  }, id);
  for (const to of [`#/trip/${id}`, `#/trip/${id}/talk`, `#/trip/${id}/recap`]) {
    await goToHash(page, '#/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await goToHash(page, to);
    await expect(page.getByRole('heading', { level: 1, name: "This screen couldn't open" })).toBeVisible();
    await expect(page.getByRole('main')).toContainText('Connection to Indexed Database server lost');
    expect(hashOf(page)).toBe(to); // not taken for gone
  }
});

test("a removed trip's address as the first entry is replaced by Trips, and keeps its place", async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('annai.forceDownload', '1'); } catch { /* storage blocked */ } });
  await page.goto('/#/trip/trip-gone1/talk');
  await expect.poll(() => hashOf(page)).toBe('#/trips');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  expect(await idxOf(page)).toBe(0);
});

/** Removes a trip some other way than its button, as an Undo or a second window does. @param {import('@playwright/test').Page} page @param {string} id */
const removeBehind = (page, id) => page.evaluate(async (id) => {
  const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
  const { removeTrip } = await import(/** @type {string} */ ('/src/core/scopes.js'));
  const store = await createIdbStore();
  await removeTrip(store, id);
  store.close();
}, id);
/** Every address that names a trip, as a link, a bookmark or the history can hold it. @param {string} id */
const addressesOf = (id) => [`#/trip/${id}`, `#/trip/${id}/talk`, `#/trip/${id}/plan`, `#/trip/${id}/file?path=%2Ftrip.json`, `#/trip/${id}/booking?path=%2Fbookings%2Fa.json`,
  `#/trip/${id}/item?path=%2Fplan%2Fa.json`, `#/trip/${id}/recap`, `#/trip/${id}/replay`, `#/trip/${id}/ext/some-plugin/some-tab`];

test("a removed trip's file, booking, item, Recap, Replay and plugin-tab entries are passed over by Back, and drawn by none", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto'); // Trips, then its Details
  for (const to of addressesOf(id)) {
    await goToHash(page, to);
    await expect.poll(() => hashOf(page)).toBe(to);
  }
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await removeBehind(page, id);
  await page.goBack();
  await expect.poll(() => idxOf(page)).toBe(0); // Trips, the first entry: nothing of the trip stopped it
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await expect(page.getByText("This trip isn't on this device")).toHaveCount(0);
});

test("a link to a removed trip's file, booking, item, Recap, Replay or plugin tab goes to Trips in its place, saying nothing else", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  await removeBehind(page, id);
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  for (const to of addressesOf(id).slice(3)) {
    const at = await idxOf(page);
    await goToHash(page, to);
    await expect.poll(() => hashOf(page), to).toBe('#/trips');
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
    await expect(page.getByText("This trip isn't on this device")).toHaveCount(0);
    expect(await idxOf(page)).toBe(at + 1); // a new entry, drawn as Trips: it is not a second one
    await page.goBack();
    await expect.poll(() => hashOf(page)).toBe('#/settings');
  }
});

// An entry that other code pushes over a screen (the photo viewer; on an iPhone, a question) carries a number between its screen's and the
// next, and its screen's key, so Back over a removed trip's entries places it like the shell's own.
/** The photo viewer open over a file of the trip being looked at. Returns the file screen's entry number. @param {import('@playwright/test').Page} page */
async function viewerOverFile(page) {
  await page.getByLabel('Add photos or files').setInputFiles({ name: 'gate.png', mimeType: 'image/png', buffer: PNG });
  await allFiles(page);
  await page.getByRole('link', { name: /\/files\/gate\.(webp|jpg)/ }).click();
  await expect(page.getByRole('button', { name: 'Open the photo full size' })).toBeVisible();
  const screen = /** @type {number} */ (await idxOf(page));
  await page.getByRole('button', { name: 'Open the photo full size' }).click();
  await expect(page.getByRole('dialog', { name: /^Photo / })).toBeVisible();
  return screen;
}

test("Back after a trip is removed passes the entry its photo viewer left behind, and lands past the trip's entries", async ({ page }) => {
  await openApp(page);
  const nara = await startNamed(page, 'Nara'); // Trips, Nara's Details
  await goHome(page);
  const kyoto = await startNamed(page, 'Kyoto'); // Trips again, Kyoto's Details
  const screen = await viewerOverFile(page); // Kyoto's file, and over it the viewer
  expect(await idxOf(page)).toBe(screen + 0.5); // between the file's entry and the next
  // A tapped reminder of Nara (the worker's message) opens Nara's conversation while the viewer is open: its entry stays behind.
  await page.evaluate((id) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'annai.open', scope: id } })), nara);
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${nara}/talk`);
  await expect(page.getByRole('dialog', { name: /^Photo / })).toHaveCount(0);
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await goHome(page);
  await goToHash(page, `#/trip/${kyoto}`); // its row opens its conversation (timeline stage 4): Details by address, as a link would
  await removeFromDetails(page, 'Kyoto');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe('#/settings');
  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${nara}/talk`);
  const naraAt = await idxOf(page);
  await page.goBack(); // over the viewer's entry, Kyoto's file and Kyoto's Details: to the Trips before them
  await expect.poll(() => hashOf(page)).toBe('#/trips');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  expect(await idxOf(page)).toBeLessThan(screen);
  expect(naraAt).toBeGreaterThan(screen);
});

test("Back closes the photo viewer without drawing its screen again", async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  const screen = await viewerOverFile(page);
  await page.evaluate(() => { document.querySelector('main .screen')?.setAttribute('data-drawn-once', 'yes'); });
  await page.goBack();
  await expect(page.getByRole('dialog', { name: /^Photo / })).toHaveCount(0);
  expect(await idxOf(page)).toBe(screen);
  await expect(page.locator('main .screen[data-drawn-once=yes]')).toHaveCount(1); // the same drawing
});

test("a question that pushes its own history entry carries a number between its screen's and the next", async ({ page }) => {
  await page.addInitScript(() => { delete /** @type {any} */ (window).CloseWatcher; }); // as on an iPhone: no CloseWatcher, so the question takes an entry
  await openApp(page);
  await startNamed(page, 'Kyoto');
  const screen = /** @type {number} */ (await idxOf(page));
  const key = await page.evaluate(() => history.state.annaiScroll);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Kyoto' });
  await expect(dialog).toBeVisible();
  const state = await page.evaluate(() => history.state);
  expect(state.annaiAsk).toBeTruthy();
  expect(state.annaiIdx).toBe(screen + 0.5);
  expect(state.annaiScroll).toBe(key);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => idxOf(page)).toBe(screen); // its entry is taken back
});

// A reminder tapped while annai is open: the service worker says which trip (sw.js checks it is a trip's strict id); the page opens
// whatever string it is given safely, as an address that names no trip goes home.
test("a tapped reminder shows its trip's conversation; a hostile scope posted to the page opens nothing but Trips", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  /** @param {unknown} scope */
  const tapped = (scope) => page.evaluate((scope) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'annai.open', scope } })), scope);
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await page.evaluate(() => { /** @type {any} */ (window).sameDocument = true; });
  await tapped(id);
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}/talk`);
  for (const scope of ['me', 'sys:waiting', 'trip-gone1', 'trip-../x', 'TRIP-A', 'trip-a/../..', 'trip-a?x=1', 'trip-a#/settings', '#/settings', '../..', '']) {
    await goToHash(page, '#/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await tapped(scope);
    await expect.poll(() => hashOf(page), scope).toBe('#/trips');
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  }
  // Anything that isn't a string is ignored.
  await goToHash(page, '#/settings');
  for (const scope of [7, null, { a: 1 }]) await tapped(scope);
  await page.waitForTimeout(300);
  expect(await hashOf(page)).toBe('#/settings');
  expect(await page.evaluate(() => /** @type {any} */ (window).sameDocument)).toBe(true); // nothing navigated away
});

test("a reminder tapped while annai's code is still loading isn't lost: the page listens from boot.js's first line", async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  await goToHash(page, '#/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await page.addInitScript((id) => {
    /** @type {any} */ const w = window;
    w.listeners = 0;
    const add = ServiceWorkerContainer.prototype.addEventListener;
    ServiceWorkerContainer.prototype.addEventListener = function (/** @type {any} */ type, /** @type {any[]} */ ...a) { if (type === 'message') w.listeners++; return add.call(this, type, .../** @type {[any]} */ (a)); };
    // The worker's messages start with DOMContentLoaded, which does not wait for main.js (boot.js imports it after its language step).
    document.addEventListener('DOMContentLoaded', () => {
      w.listenersWhenTapped = w.listeners;
      navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'annai.open', scope: id } }));
    });
  }, id);
  await page.reload();
  await expect.poll(() => hashOf(page)).toBe(`#/trip/${id}/talk`);
  expect(await page.evaluate(() => /** @type {any} */ (window).listenersWhenTapped)).toBe(1); // only boot.js's was there: main.js had not listened yet
});

test("annai listens for a tapped reminder before it opens its storage, so a tap while the window is starting isn't lost", async ({ page }) => {
  await page.addInitScript(() => {
    /** @type {string[]} */
    const order = [];
    /** @type {any} */ (window).startOrder = order;
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (/** @type {any[]} */ ...a) { order.push('storage'); return open.apply(this, /** @type {any} */ (a)); };
    const add = ServiceWorkerContainer.prototype.addEventListener;
    ServiceWorkerContainer.prototype.addEventListener = function (/** @type {any} */ type, /** @type {any[]} */ ...a) { if (type === 'message') order.push('tap'); return add.call(this, type, .../** @type {[any]} */ (a)); };
  });
  await openApp(page);
  const order = await page.evaluate(() => /** @type {any} */ (window).startOrder);
  expect(order.indexOf('tap')).toBeGreaterThanOrEqual(0);
  expect(order.indexOf('tap')).toBeLessThan(order.indexOf('storage'));
});

test('Details holds its fields while it saves, so nothing typed then is drawn over; the form drawn again takes typing', async ({ page }) => {
  await openApp(page);
  await startNamed(page, 'Kyoto');
  await page.locator('form.trip-edit').getByLabel('Name', { exact: true }).fill('Kyoto in spring');
  // The tap and a look in the same moment: the submit runs up to its first wait at once.
  const held = await page.evaluate(() => {
    /** @type {HTMLButtonElement} */ (document.querySelector('form.trip-edit button[type=submit]')).click();
    return ['trip-edit-title', 'trip-edit-start', 'trip-edit-end'].map((i) => /** @type {HTMLInputElement} */ (document.getElementById(i)).readOnly);
  });
  expect(held).toEqual([true, true, true]);
  await expect(page.getByRole('heading', { level: 1, name: 'Kyoto in spring' })).toBeVisible();
  const ends = page.locator('form.trip-edit').getByLabel('Ends');
  await expect(ends).toBeEditable();
  await ends.fill('2027-04-06');
  await expect(ends).toHaveValue('2027-04-06');
});

// Fix touch of form-keep-next. The draw a save asks for can wait (the caret in a field after the tap) and be ended by a tap that draws nothing; the
// form on show then holds what was saved, and Save compares with that, not with what the screen was drawn with.
test('Details saves a date; with the draw it asked for waiting for a field, the date set back and saved again is written (fails on 799dd44a4)', async ({ page }) => {
  await openApp(page);
  const id = await startNamed(page, 'Kyoto');
  const form = page.locator('form.trip-edit');
  const starts = form.getByLabel('Starts');
  await starts.fill('2027-04-01');
  // The tap and the caret put in Name in the same turn, before the write lands: the draw the save asks for waits for the caret.
  await page.evaluate(() => {
    /** @type {HTMLButtonElement} */ (document.querySelector('form.trip-edit button[type=submit]')).click();
    document.getElementById('trip-edit-title')?.focus();
  });
  await expect.poll(async () => (await tripJson(page, id)).start).toBe('2027-04-01');
  await expect(starts).toBeEditable();
  // Back to the date the screen was drawn with (none), and Save: the tap ends the draw that waited, and the date goes from the file.
  await emptyDate(starts);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => 'start' in (await tripJson(page, id))).toBe(false);
  await expect(starts).toHaveValue('');
});

test("annai opened again in the same tab, then Back into the older load and Forward over a trip removed meanwhile: the older load's numbers don't leave a screen under the trip's address", async ({ page }) => {
  await openApp(page, '#/settings'); // the first load: Settings, About, Trips
  await page.evaluate(() => { location.hash = '#/about'; });
  await expect.poll(() => idxOf(page)).toBe(1);
  await page.evaluate(() => { location.hash = '#/trips'; });
  await expect.poll(() => idxOf(page)).toBe(2);
  await page.goto('/index.html#/trips'); // opened again, by an address (a new page: the same address would only be a fragment move): Trips, then the trip
  await expect.poll(() => idxOf(page)).toBe(0);
  const id = await startNamed(page, 'Kyoto');
  await expect.poll(() => idxOf(page)).toBe(1);
  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe('#/trips');
  await page.goBack(); // into the first load's newest entry
  await expect.poll(() => hashOf(page)).toBe('#/trips');
  await expect.poll(() => idxOf(page)).toBe(2);
  // Each load drawn again from the start, as a phone does with a page it set aside (a browser's back-forward cache would keep each one's own
  // number in memory and hide the mix-up): the first load keeps its newest number for the tab, and the second reads it.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await page.goForward(); // the second load's Trips
  await expect.poll(() => idxOf(page)).toBe(0);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  await removeBehind(page, id);
  await markTrips(page);
  await page.goForward(); // the trip's entry, the newest of its load: Trips stays, under its own address
  await page.waitForTimeout(500);
  expect(hashOf(page)).toBe('#/trips');
  expect(await idxOf(page)).toBe(0);
  expect(await stillMarked(page)).toBe(true);
});

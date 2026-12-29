import { test, expect } from '@playwright/test';
import { openApp, watchConsole, pastWelcome, goToHash, startTrip, waitForServiceWorker, FIRST_DRAW } from './helpers.js';

test('starts without errors and shows Trips', async ({ page }) => {
  const errors = watchConsole(page);
  await openApp(page);
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the dock says "Offline · reminders still work" as the connection goes, and "Tap to talk" as it comes back (emulator pass m2b #10)', async ({ page, context }) => {
  await openApp(page);
  const label = page.locator('.talk-label');
  await expect(label).toHaveText('Tap to talk');
  await context.setOffline(true);
  await expect(label).toHaveText('Offline · reminders still work');
  await context.setOffline(false);
  await expect(label).toHaveText('Tap to talk');
});

test('the install warning shows in a browser tab and explains how', async ({ page }) => {
  await openApp(page);
  const banner = page.getByRole('region', { name: 'Install annai' });
  await expect(banner).toContainText("annai isn't installed yet");
  await banner.getByRole('button', { name: 'Show me how' }).click();
  await expect(banner.getByRole('listitem').first()).toBeVisible();
});

test("on iPhone the install warning says the Home Screen app keeps trips of its own, and how to bring them over", async ({ page, browserName }) => {
  test.skip(browserName !== 'webkit', 'the iPhone wording');
  await openApp(page);
  const banner = page.getByRole('region', { name: 'Install annai' });
  await expect(banner).toContainText("the Home Screen app keeps trips of its own: what you start here won't be there");
  await banner.getByRole('button', { name: 'Show me how' }).click();
  await expect(banner.getByRole('listitem').last()).toContainText('Open an annai file');
});

/**
 * Holds a page's next load, for what the old one does until it goes: `asked` once it is asked for; `go` lets it come. For a page no service worker serves yet.
 * @param {import('@playwright/test').Page} page
 */
async function heldLoad(page) {
  /** @type {() => void} */
  let go = () => {};
  const gate = new Promise((resolve) => { go = () => resolve(undefined); });
  const load = { asked: false, go };
  await page.route((url) => url.pathname === '/', async (route) => {
    load.asked = true;
    await gate;
    await route.continue().catch(() => {});
  });
  return load;
}

/** Why a test that looks at a page whose load is held runs in WebKit alone. */
const UNASKED = 'Chromium answers nothing about a page while its next load is on its way';

/** How many of annai's screens the page has now, asked of the page itself: a locator waits as long as a held load is on its way. @param {import('@playwright/test').Page} page */
const shells = (page) => page.evaluate(() => document.querySelectorAll('main.view').length);

test('only one tab runs annai at a time: the one another took annai over from loads again and asks, never taking it back by itself; Use it here brings it back', async ({ page, context }) => {
  await openApp(page);
  const second = await context.newPage();
  await second.goto('/#/trips');
  await expect(second.getByRole('heading', { name: 'annai is open in another tab' })).toBeVisible();
  const loaded = page.waitForEvent('load');
  await second.getByRole('button', { name: 'Use it here' }).click();
  await expect(second.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await loaded;
  await expect(page.getByRole('heading', { name: 'annai is open in another tab' })).toBeVisible();
  await expect(second.getByRole('heading', { name: 'Trips' }), 'the tab that took annai over keeps it').toBeVisible();
  await page.getByRole('button', { name: 'Use it here' }).click();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await expect(second.getByRole('heading', { name: 'annai is open in another tab' })).toBeVisible();
});

test('a tab that loses the lock while it is still opening the database stops there: annai never starts in it, its connection closes, and it loads again', async ({ page, context, browserName }) => {
  test.skip(browserName === 'chromium', UNASKED);
  // A connection that ignores versionchange, as a service worker mid-read can, holds a delete of the database: the opens behind it wait, as a slow first open does.
  await context.route('**/holder.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>holder</title>' }));
  const holder = await context.newPage();
  await holder.goto('/holder.html');
  await holder.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('annai');
    open.onsuccess = () => {
      /** @type {any} */ (window).held = open.result;
      open.result.onversionchange = () => {};
      indexedDB.deleteDatabase('annai').onblocked = () => resolve(undefined);
    };
  }));
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.opened = [];
    w.opening = 0;
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = /** @type {any} */ (function (/** @type {any} */ ...a) {
      w.opening++;
      const r = open.apply(this, /** @type {any} */ (a));
      r.addEventListener('success', () => w.opened.push(r.result));
      return r;
    });
  });
  await page.goto('/#/trips');
  await page.waitForFunction(() => /** @type {any} */ (window).opening > 0); // the lock is held and the first open is waiting
  const load = await heldLoad(page);
  const second = await context.newPage();
  await second.goto('/#/trips');
  await second.getByRole('button', { name: 'Use it here' }).click();
  await expect.poll(() => load.asked).toBe(true);
  await holder.evaluate(() => /** @type {any} */ (window).held.close());
  await expect(second.getByRole('heading', { name: 'Trips', exact: true })).toBeVisible(FIRST_DRAW);
  // The first tab's open came first (the second tab's waited behind it): it opened, and closed as it did; annai never started in it.
  const connections = await page.evaluate(() => {
    const opened = /** @type {IDBDatabase[]} */ (/** @type {any} */ (window).opened);
    return { opened: opened.length, open: opened.filter((db) => {
      try {
        db.transaction(['files']);
        return true;
      } catch {
        return false;
      }
    }).length };
  });
  expect(connections).toEqual({ opened: 1, open: 0 });
  expect(await shells(page)).toBe(0);
  load.go();
  await expect(page.getByRole('heading', { name: 'annai is open in another tab' })).toBeVisible();
});

test('a tab taken over before it has read its settings does not say annai couldn\'t start: it loads again and asks', async ({ page, context, browserName }) => {
  test.skip(browserName === 'chromium', UNASKED);
  // Its personalities requests are held, so the tab is still starting (the store is open, the settings not yet read) when the other takes annai over.
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((resolve) => { release = () => resolve(undefined); });
  let reached = false;
  await page.route('**/assets/personalities/**', async (route) => {
    reached = true;
    await held;
    await route.continue().catch(() => {});
  });
  await page.goto('/#/trips');
  await expect.poll(() => reached).toBe(true);
  const load = await heldLoad(page);
  const second = await context.newPage();
  await second.goto('/#/trips');
  // Its start-up goes on when released (WebKit lets the held requests go by itself, as the page is asked to load again) and fails at its next read of the
  // closed store: boot's last word is a console error.
  const ended = page.waitForEvent('console', (m) => m.type() === 'error' && m.text().includes('StoppedError'));
  await second.getByRole('button', { name: 'Use it here' }).click();
  await expect.poll(() => load.asked).toBe(true);
  release();
  await ended;
  expect(await page.evaluate(() => document.body.innerText)).not.toContain("annai couldn't start");
  expect(await shells(page)).toBe(0);
  load.go();
  await expect(page.getByRole('heading', { name: 'annai is open in another tab' })).toBeVisible();
});

test('a tab taken over after its last start-up read draws no shell: it loads again and asks', async ({ page, context, browserName }) => {
  test.skip(browserName === 'chromium', UNASKED);
  // The steps after the settings read go on past their own errors, so only boot's last check (before the shell) stops the shell. To take the tab over then, a
  // second connection of the page holds a read-write transaction over every store when the first transaction of backfillTrips (the first after that read) starts:
  // it waits behind it, and the tab is taken over meanwhile.
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    const open = IDBFactory.prototype.open;
    const transaction = IDBDatabase.prototype.transaction;
    /** @type {IDBDatabase | undefined} */
    let side;
    let asked = false;
    IDBFactory.prototype.open = /** @type {any} */ (function (/** @type {any} */ ...a) {
      const r = open.apply(this, /** @type {any} */ (a));
      if (!asked) {
        asked = true;
        r.addEventListener('success', () => {
          const s = open.call(indexedDB, 'annai');
          s.onsuccess = () => { side = s.result; };
        });
      }
      return r;
    });
    IDBDatabase.prototype.transaction = /** @type {any} */ (function (/** @type {any} */ ...a) {
      const hold = side && !w.held && /backfillTrips/.test(new Error().stack ?? '');
      if (hold) {
        w.held = true;
        const t = transaction.call(/** @type {IDBDatabase} */ (side), [.../** @type {IDBDatabase} */ (side).objectStoreNames], 'readwrite');
        const next = () => { if (!w.release) t.objectStore('scopes').get('none').onsuccess = next; };
        next();
      }
      const t = transaction.apply(this, /** @type {any} */ (a));
      if (hold) t.addEventListener('complete', () => { w.heldDone = true; });
      return t;
    });
  });
  await page.goto('/#/trips');
  await page.waitForFunction(() => /** @type {any} */ (window).held);
  const load = await heldLoad(page);
  const second = await context.newPage();
  await second.goto('/#/trips');
  await second.getByRole('button', { name: 'Use it here' }).click();
  await expect.poll(() => load.asked).toBe(true);
  await page.evaluate(() => { /** @type {any} */ (window).release = true; });
  // The held transaction ends, and the rest of boot's steps, which fail at the closed store, follow in the same turn: one turn later boot has reached its last check.
  // Looked for by a timer: WebKit draws no more frames in a page asked to load again, and waitForFunction, left to itself, looks again only at a frame.
  await page.waitForFunction(() => /** @type {any} */ (window).heldDone, undefined, { polling: 100 });
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)));
  expect(await shells(page)).toBe(0);
  load.go();
  await expect(page.getByRole('heading', { name: 'annai is open in another tab' })).toBeVisible();
});

test('an unexpected error shows a card and annai keeps running', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => { setTimeout(() => { throw new Error('test boom'); }, 0); });
  await expect(page.getByText('Something went wrong')).toBeVisible();
  await expect(page.getByText('annai kept running. The details are in Trace.')).toBeVisible();
  // It keeps running: the card's way to Trace works, and Trace's crumb comes home.
  await page.locator('.notice').getByRole('button', { name: 'Open Trace' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Trace' })).toBeVisible();
  await page.getByRole('main').locator('.crumbs').getByRole('link', { name: 'Trips' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Trips', exact: true })).toBeVisible();
});

test("an unexpected error's line in Trace holds no password: a fetch nobody awaited, refused for the address's name and password (userinfo-next)", async ({ page, browserName }) => {
  await openApp(page);
  await page.evaluate(() => { fetch('https://alice:s3cret@nas.example/dav/'); });
  await expect(page.getByText('annai kept running. The details are in Trace.')).toBeVisible();
  const lines = await page.evaluate(async () => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const store = await createIdbStore();
    const got = await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents('sys', { types: ['error'] }));
    store.close();
    return JSON.stringify(got.map((/** @type {any} */ e) => e.data));
  });
  expect(lines).not.toContain('s3cret');
  // Chromium quotes the address it refused; WebKit says "URL is not valid or contains user credentials."
  if (browserName === 'chromium') expect(lines).toContain('https://«key»@nas.example/dav/');
});

test("an unexpected error's stack is blanked before it is cut to 2,000 characters: an address across the cut shows no password in Trace (userinfo-fix1)", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    const err = new Error('boom');
    // 1,979 characters and a space, then "https://alice:s3cret" ends the 2,000th: cut first, the "@" that shows it is an address's would be gone.
    err.stack = `${'x'.repeat(1979)} https://alice:s3cret@nas.example/dav/`;
    setTimeout(() => { throw err; });
  });
  await expect(page.getByText('annai kept running. The details are in Trace.')).toBeVisible();
  const lines = await page.evaluate(async () => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const store = await createIdbStore();
    const got = await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents('sys', { types: ['error'] }));
    store.close();
    return JSON.stringify(got.map((/** @type {any} */ e) => e.data));
  });
  expect(lines).toContain('https://«key»@nas');
  expect(lines).not.toContain('s3cret');
  expect(lines).not.toContain('alice');
});

test("an unexpected error whose details can't be written down says so, rather than that they are in Trace", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    // Nothing more can be written (the database is closing, as an iPhone's can).
    for (const m of /** @type {const} */ (['add', 'put'])) IDBObjectStore.prototype[m] = () => { throw new DOMException('The database connection is closing.', 'InvalidStateError'); };
    setTimeout(() => { throw new Error('test boom'); }, 0);
  });
  await expect(page.getByText("annai kept running, but couldn't write down what happened, so it isn't in Trace either.", { exact: false }).first()).toBeVisible();
  await expect(page.getByText('The details are in Trace.')).toHaveCount(0);
});

test('a mangled link opens Trips', async ({ page }) => {
  await openApp(page, '#/trip/%E6');
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
});

test('dropping a file on annai opens it', async ({ page }) => {
  await openApp(page);
  const files = await page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File(['not a zip'], 'trip.annai.zip', { type: 'application/zip' }));
    return d;
  });
  await page.dispatchEvent('main.view', 'dragover', { dataTransfer: files });
  await page.dispatchEvent('main.view', 'drop', { dataTransfer: files });
  await expect(page.getByRole('heading', { name: 'Open an annai file' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText("isn't an annai file");
});

test('Erase everything starts annai again as on a new device, the welcome then an empty Trips, with no error on the way', async ({ page }) => {
  await openApp(page);
  await goToHash(page, '#/settings');
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (/couldn't open|Something went wrong/.test(document.body.textContent ?? '')) sessionStorage.setItem('erase-error', '1');
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await page.getByLabel('Type ERASE to confirm').fill('ERASE');
  await page.getByRole('button', { name: 'Erase now' }).click();
  await pastWelcome(page);
  await expect(page.getByText('Tap + to talk to Shiori.')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('erase-error'))).toBeNull();
});

test("Erase with no connection keeps annai's own files, so that annai still opens; with one they go too, every cache with them", async ({ page, context, browserName }) => {
  await openApp(page);
  await waitForServiceWorker(page);
  await page.evaluate(async () => { for (const n of ['annai-push', 'annai-inbox']) await (await caches.open(n)).put('/x', new Response('x')); });
  const names = () => page.evaluate(async () => (await caches.keys()).map((n) => n.replace(/^annai-shell-(?!older).*/, 'annai-shell')).sort());
  const erase = async () => {
    await goToHash(page, '#/settings');
    await page.getByLabel('Type ERASE to confirm').fill('ERASE');
    await page.getByRole('button', { name: 'Erase now' }).click();
  };
  const welcome = page.getByRole('heading', { level: 1, name: 'Welcome to annai' });
  // Live mode's first catch-up opens the cache of what a push brought (push.js takeNews): it is the new annai's, not one that stayed.
  const left = async () => (await names()).filter((n) => n !== 'annai-push');
  // Playwright's WebKit doesn't load a page through its worker offline: the half with no connection is Chromium's.
  if (browserName !== 'webkit') {
    await context.setOffline(true);
    await erase();
    await expect(welcome).toBeVisible({ timeout: 15_000 }); // nothing of the traveller's stays, so nothing is said
    expect(await left()).toEqual(['annai-shell']);
    await context.setOffline(false);
  }
  await page.evaluate(async () => { await (await caches.open('annai-shell-older')).put('/x', new Response('x')); });
  await erase();
  await expect(welcome).toBeVisible();
  await waitForServiceWorker(page); // a new worker, with this version's files again
  expect(await left()).toEqual(['annai-shell']);
});

test("minors 26: a field in a column keeps its own height: no empty gap between a trip's name and its dates (in Details, since the Start a trip form went in timeline stage 8)", async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Testville'); // its Details
  const form = page.locator('form.trip-edit');
  const name = form.locator('label.field', { has: page.getByLabel('Name', { exact: true }) });
  const dates = form.locator('.row');
  const [a, b] = [await name.boundingBox(), await dates.boundingBox()];
  expect(a && b).toBeTruthy();
  if (!a || !b) return;
  expect(a.height).toBeLessThan(100);
  expect(b.y - (a.y + a.height)).toBeLessThan(30);
  // In a row, fields still share it.
  const [start, end] = [await form.locator('label.field', { has: page.getByLabel('Starts') }).boundingBox(), await form.locator('label.field', { has: page.getByLabel('Ends') }).boundingBox()];
  expect(Math.abs((start?.width ?? 0) - (end?.width ?? 1))).toBeLessThan(2);
});

// The second emulator re-check: after typing a key, the first tap on Save only focused it (the keyboard going down laid the screen
// out again under the finger) and the second saved. A finger's tap leaves the field focused until the click, and the click lets go
// of it first of all: change, then click, as with a mouse (the review: the field's own saving must not run after the button).
test('a finger tap on a screen\'s button while typing: the field changes, then the button is clicked, at the first tap, even when the screen shifts as the field lets go', async ({ page }) => {
  await openApp(page, '#/notifications');
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
  const field = page.getByLabel('Relay address');
  const save = page.getByRole('button', { name: 'Save address' });
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__order = [];
    const input = /** @type {HTMLInputElement} */ (document.getElementById('push-relay'));
    const button = [...document.querySelectorAll('main button')].find((b) => b.textContent === 'Save address');
    input.addEventListener('change', () => w.__order.push('change'));
    // The keyboard going down: the screen is laid out again as the field lets go.
    input.addEventListener('blur', () => { if (w.__shifted) return; w.__shifted = true; const gap = document.createElement('div'); gap.style.height = '120px'; input.closest('section')?.prepend(gap); });
    button?.addEventListener('click', (e) => { w.__order.push('click'); e.stopImmediatePropagation(); }, true);
  });
  await field.click();
  await field.pressSequentially('x');
  const at = /** @type {{ x: number, y: number, width: number, height: number }} */ (await save.boundingBox());
  await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).__order)).toEqual(['change', 'click']);
  // A mouse is left as it is: it takes the focus and the field changes at the press.
  await field.click();
  await field.pressSequentially('y');
  await save.click();
  expect(await page.evaluate(() => /** @type {any} */ (window).__order)).toEqual(['change', 'click', 'change', 'click']);
});

// The verification: a finger's tap, while typing, on a button that opens a question left the focus on the page body when the
// question closed, since the button had never had it.
test('a finger tap while typing on a button that opens a question: the focus goes back to that button when it closes', async ({ page }) => {
  await openApp(page, '#/notifications');
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
  await page.evaluate(async () => {
    const { ask } = await import(/** @type {string} */ ('/src/ui/ask.js'));
    const button = document.createElement('button');
    button.id = 'k-ask';
    button.type = 'button';
    button.textContent = 'KAsk';
    button.style.cssText = 'display:block;height:44px';
    document.querySelector('main')?.prepend(button);
    button.addEventListener('click', () => { ask({ title: 'KQ', body: 'b', yes: 'Yes' }); });
  });
  await page.getByLabel('Relay address').click();
  await page.keyboard.type('x');
  await page.locator('#k-ask').scrollIntoViewIfNeeded();
  const at = /** @type {{ x: number, y: number, width: number, height: number }} */ (await page.locator('#k-ask').boundingBox());
  await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
  await page.getByRole('dialog', { name: 'KQ' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('k-ask');
});

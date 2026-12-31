import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openApp, waitForServiceWorker } from './helpers.js';
import { pushKit, fakeSubscription, phonePush, notificationsOn, away } from './push-helpers.js';
import { key } from '../../src/core/l10n.js';

/** The Driving Focus line (src/ui/screens/notifications.js), as the code says it in English. */
const DRIVING = "While Driving Focus is on, iOS silences annai's reminders (it has no list of allowed apps): they come with no sound or banner until it ends.";
/** A shipped language's words. @param {string} tag @returns {Record<string, string>} */
const words = (tag) => JSON.parse(readFileSync(new URL(`../../l10n/${tag}.json`, import.meta.url), 'utf8'));

test('iPhone in a Safari tab: notifications need the Home Screen app, and the screen says how', async ({ page, browserName }) => {
  test.skip(browserName !== 'webkit', 'the iPhone case');
  await openApp(page, '#/notifications');
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  await expect(page.getByText(/work only in the Home Screen app/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Turn on notifications' })).toHaveCount(0);
  // Driving Focus matters once notifications can come: in the Home Screen app.
  await expect(page.getByText(/Driving Focus/)).toHaveCount(0);
});

// The fake subscription makes push.js answer 'yes' before it asks whether the page is the Home Screen app, so this proves the line's own
// condition (an iPhone where notifications can be turned on), not the standalone gate: the Safari tab test above proves that ('install'
// shows no line). The page is made a Home Screen app too, so its inputs are the real case.
test("an iPhone where notifications can be turned on says Driving Focus silences annai's reminders, in every language; an Android phone doesn't (the user's pick 2026-11-17)", async ({ page, browserName }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }));
  await fakeSubscription(page, { endpoint: 'https://push.example/s', p256dh: new Uint8Array(65).fill(4), auth: new Uint8Array(16).fill(1) });
  await openApp(page, '#/notifications');
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Turn on notifications' })).toBeVisible();
  if (browserName !== 'webkit') {
    await expect(page.getByText(/Driving Focus/)).toHaveCount(0);
    return;
  }
  await expect(page.getByText(DRIVING)).toBeVisible();
  for (const tag of ['ja', 'zh-Hans', 'zh-Hant']) {
    const line = words(tag)[key(DRIVING)];
    expect(line, tag).toBeTruthy();
    await page.evaluate((v) => localStorage.setItem('annai.ui', v), tag);
    await page.reload();
    await expect(page.getByText(line)).toBeVisible();
  }
});

test('while a test notification is on its way the status line says what happens, and once it has ended, however it did, how things stand', async ({ page }) => {
  const kit = await pushKit();
  try {
    await fakeSubscription(page, kit.sub);
    await openApp(page, '#/notifications');
    await waitForServiceWorker(page);
    await notificationsOn(page, kit.relay.origin);
    const line = (/** @type {RegExp} */ words) => page.getByRole('status').filter({ hasText: words });
    const button = page.getByRole('button', { name: 'Send a test notification' });
    // The relay holds the test's request back until the line has been read.
    const get = kit.relay.env.RELAY.get;
    /** @type {(v?: unknown) => void} */
    let release = () => {};
    const held = new Promise((resolve) => { release = resolve; });
    kit.relay.env.RELAY.get = (/** @type {any} */ id) => ({ fetch: async (/** @type {Request} */ req) => { await held; return get(id).fetch(req); } });
    await button.click();
    await expect(line(/^Sending what waits first, then the test…$/)).toBeVisible();
    release();
    await expect(page.locator('.toast', { hasText: 'in about 15 seconds' })).toBeVisible();
    await expect(line(/^On · /)).toBeVisible();
    // One that fails says how things stand too, beside its error. The error comes above Relay address: with the caret there, the field stays where it is.
    /** @type {(v?: unknown) => void} */
    let fail = () => {};
    const failing = new Promise((resolve) => { fail = resolve; });
    kit.relay.env.RELAY.get = () => ({ fetch: async () => { await failing; return new Response('{}', { status: 503 }); } });
    await button.click();
    const field = page.getByLabel('Relay address');
    await field.click();
    const top = () => field.evaluate((el) => el.getBoundingClientRect().top);
    const at = await top();
    fail();
    await expect(page.getByRole('alert')).toContainText('answered 503');
    expect(Math.abs(await top() - at)).toBeLessThan(1.5);
    await expect(line(/^On · /)).toBeVisible();
    // The next tap takes the old error away.
    kit.relay.env.RELAY.get = get;
    await button.click();
    await expect(page.getByRole('alert')).toBeHidden();
    await expect(line(/^On · /)).toBeVisible();
  } finally {
    await kit.stop();
  }
});

test('Settings → Notifications: what the relay learns, the address, on, a test, and off', async ({ page }) => {
  const kit = await pushKit();
  try {
    await fakeSubscription(page, kit.sub);
    await openApp(page, '#/settings');
    await waitForServiceWorker(page);
    await page.getByRole('link', { name: 'Notifications' }).click();
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
    await expect(page.getByLabel('Relay address')).toHaveValue('https://push.annai.guide');
    const learns = page.getByRole('region', { name: 'What the relay learns' });
    await expect(learns).toContainText("can't read it");
    await expect(learns).toContainText('how many are waiting');
    await expect(learns).toContainText('never go to the relay');
    await page.getByLabel('Relay address').fill('ftp://push.example');
    await page.getByRole('button', { name: 'Save address' }).click();
    await expect(page.getByRole('alert')).toContainText('must start with https://');
    await notificationsOn(page, kit.relay.origin);
    await expect.poll(() => kit.pushed().length).toBe(1);
    expect(kit.pushed()[0]).toMatchObject({ title: 'annai', test: true });
    await page.getByRole('button', { name: 'Send a test notification' }).click();
    await expect(page.locator('.toast', { hasText: 'in about 15 seconds' })).toBeVisible();
    await kit.at(Date.now() + 16_000);
    expect(kit.pushed().at(-1)?.body).toMatch(/^A test/);
    await page.getByRole('button', { name: 'Turn off' }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Off: reminders show only while annai is open, and none reaches you while it is closed\.$/ })).toBeVisible();
    expect(await kit.waiting()).toEqual([]);
  } finally {
    await kit.stop();
  }
});

test('a second tap where Turn on was, right after it worked, does nothing: the buttons that came take no tap for a moment; a new address typed and not saved is still there after Turn off, and Turn on then uses it', async ({ page }) => {
  const kit = await pushKit();
  try {
    await fakeSubscription(page, kit.sub);
    await openApp(page, '#/notifications');
    await waitForServiceWorker(page);
    const field = page.getByLabel('Relay address');
    await field.fill(`${kit.relay.origin}/`);
    await page.getByRole('button', { name: 'Save address' }).click();
    await expect(page.locator('.toast', { hasText: 'Saved' })).toBeVisible();
    const on = page.getByRole('button', { name: 'Turn on notifications' });
    // In the page, so that the tap comes in time: where Turn on stood while it was at work, a moment after Turn off shows.
    await on.evaluate((b) => {
      /** @type {DOMRect | null} */
      let at = null;
      const main = /** @type {Element} */ (document.querySelector('main'));
      const seen = new MutationObserver(() => {
        if (/** @type {HTMLButtonElement} */ (b).disabled) at ??= b.getBoundingClientRect();
        if (!at || ![...main.querySelectorAll('.acts button')].some((x) => x.textContent === 'Turn off' && !(/** @type {HTMLElement} */ (x).hidden))) return;
        seen.disconnect();
        const x = at.left + 20;
        const y = at.top + at.height / 2;
        setTimeout(() => {
          const off = /** @type {Element} */ ([...main.querySelectorAll('.acts button')].find((e) => e.textContent === 'Turn off'));
          const r = off.getBoundingClientRect();
          const hit = /** @type {HTMLElement | null} */ (document.elementFromPoint(x, y));
          Object.assign(window, { __tap: { under: x >= r.left && x <= r.right && y >= r.top && y <= r.bottom, hit: hit?.closest('button')?.textContent ?? hit?.tagName } });
          hit?.click();
        }, 150); // inside the moment (MOVED_MS), and after anything that would draw the screen anew
      });
      seen.observe(main, { subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
    });
    await on.click();
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).__tap)).toBeTruthy();
    const tap = await page.evaluate(() => /** @type {any} */ (window).__tap);
    expect(tap.under, 'Turn off stands where Turn on did').toBe(true);
    expect(tap.hit).toMatch(/^(DIV|MAIN)$/);
    await page.waitForTimeout(1000); // nothing to wait for: a tap that did nothing shows nothing
    await expect(page.getByRole('status').filter({ hasText: /^On · / })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Turn off', exact: true })).toBeVisible();
    await field.fill('http://127.0.0.1:9'); // nothing is there
    await page.getByRole('button', { name: 'Turn off', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Off: / })).toBeVisible();
    await expect(field).toHaveValue('http://127.0.0.1:9');
    await on.click();
    await expect(page.getByRole('alert')).toContainText("couldn't reach the relay at 127.0.0.1:9");
  } finally {
    await kit.stop();
  }
});

test('the first Turn on, which the phone allows and which then fails with the relay out of reach, says why on the screen', async ({ page }) => {
  const kit = await pushKit();
  try {
    const phone = await phonePush(page, kit.sub);
    await openApp(page, '#/notifications');
    await waitForServiceWorker(page);
    await phone.unasked('granted');
    await page.reload(); // the screen reads the permission as it is drawn
    await page.getByLabel('Relay address').fill('http://127.0.0.1:9'); // nothing is there
    const on = page.getByRole('button', { name: 'Turn on notifications' });
    await on.click();
    await expect(page.getByRole('alert')).toContainText("couldn't reach the relay");
    await expect(page.getByRole('alert')).toContainText('Nothing was turned on');
    await expect(page.getByRole('status').filter({ hasText: /^Off: / })).toBeVisible();
    await expect(on).toBeEnabled();
  } finally {
    await kit.stop();
  }
});

test("back from the phone's settings, where notifications were allowed, the screen no longer says they are blocked", async ({ page }) => {
  const kit = await pushKit();
  try {
    const phone = await phonePush(page, kit.sub);
    await openApp(page, '#/notifications');
    await waitForServiceWorker(page);
    await phone.unasked('denied');
    await page.reload();
    await page.getByRole('button', { name: 'Turn on notifications' }).click();
    const blocked = page.locator('main p:visible').filter({ hasText: /^Notifications are (blocked|turned off)/ });
    await expect(blocked).toHaveCount(1);
    await away(page, true);
    await phone.allows();
    await away(page, false);
    await expect(blocked).toHaveCount(0, { timeout: 5000 }); // at once, not at live mode's next quiet sync (30 s)
  } finally {
    await kit.stop();
  }
});

/** The browser says it has a connection, or none; then annai's own sync, as when one comes back. @param {import('@playwright/test').Page} page @param {boolean} on */
const connection = (page, on) => page.evaluate((v) => {
  Object.defineProperty(navigator, 'onLine', { value: v, configurable: true });
  dispatchEvent(new Event('online'));
}, on);

test('the open screen shows a sync that fails by itself and one that mends it: the address being typed, the caret and what is read further down stay where they are, and the buttons ignore taps a moment', async ({ page }) => {
  const kit = await pushKit();
  try {
    await fakeSubscription(page, kit.sub);
    await openApp(page, '#/notifications');
    await waitForServiceWorker(page);
    await notificationsOn(page, kit.relay.origin);
    const field = page.getByLabel('Relay address');
    const alert = page.getByRole('alert');
    await expect(alert).toBeHidden();
    await field.click();
    await field.fill('https://half.typed');
    await field.evaluate((el) => { /** @type {any} */ (el).mine = true; });
    const top = (/** @type {import('@playwright/test').Locator} */ l) => l.evaluate((el) => el.getBoundingClientRect().top);
    const at = await top(field);
    // What a finger hits at the test button: the button; and as the line comes and the page holds Relay address, nothing to tap.
    const before = await page.getByRole('button', { name: 'Send a test notification' }).evaluate((b) => {
      const hit = () => {
        const r = b.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.tagName ?? 'none';
      };
      new MutationObserver(() => { /** @type {any} */ (window).__hit ??= hit(); }).observe(/** @type {Element} */ (document.querySelector('main [role=alert]')), { attributes: true, attributeFilter: ['hidden'] });
      return hit();
    });
    expect(before).toBe('BUTTON');
    await connection(page, false);
    await expect(alert).toContainText('connection');
    expect(await page.evaluate(() => /** @type {any} */ (window).__hit)).toMatch(/^(DIV|MAIN|none)$/); // none: it has left the screen
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('https://half.typed');
    expect(await field.evaluate((el) => /** @type {any} */ (el).mine)).toBe(true);
    expect(Math.abs(await top(field) - at)).toBeLessThan(1.5);
    // Read further down, no caret: the line above goes, and what is read stays.
    await field.blur();
    const read = page.getByText(/^Each reminder is deleted at the relay once it is sent/);
    await read.evaluate((el) => scrollBy(0, el.getBoundingClientRect().top - 100));
    const was = await top(read);
    await connection(page, true);
    await expect(alert).toBeHidden();
    expect(Math.abs(await top(read) - was)).toBeLessThan(1.5);
    await expect(field).toHaveValue('https://half.typed');
  } finally {
    await kit.stop();
  }
});

test('with the status line off the top, a refused address and a failed test say why in sight, and trying the test again moves neither its button nor its words', async ({ page }) => {
  const kit = await pushKit();
  try {
    await fakeSubscription(page, kit.sub);
    await openApp(page, '#/notifications');
    await waitForServiceWorker(page);
    const alert = page.getByRole('alert');
    const top = (/** @type {import('@playwright/test').Locator} */ l) => l.evaluate((el) => el.getBoundingClientRect().top);
    // Scrolled as a keyboard leaves the page: the field near the top, the buttons above it gone.
    const field = page.getByLabel('Relay address');
    await field.fill('push.example.com');
    await field.evaluate((el) => scrollBy(0, el.getBoundingClientRect().top - 160));
    await page.getByRole('button', { name: 'Save address' }).click();
    await expect(alert).toContainText('must start with https://');
    await expect(alert).toBeInViewport({ ratio: 1 });
    // The status line just off the top, the buttons still there, and a relay that fails.
    await notificationsOn(page, kit.relay.origin);
    const trial = page.getByRole('button', { name: 'Send a test notification' });
    await page.getByRole('status').filter({ hasText: /^On · / }).evaluate((el) => scrollBy(0, el.getBoundingClientRect().top + 10));
    const at = await top(trial);
    kit.relay.env.RELAY.get = () => ({ fetch: async () => new Response('{}', { status: 503 }) });
    for (let n = 1; n <= 3; n++) {
      await expect(page.locator('main .acts.over')).toHaveCount(0); // a tap that is ignored has Playwright scroll the page as it tries again
      await trial.click(); // takes the words of the time before away at once
      await expect(alert, `try ${n}`).toContainText('answered 503');
      await expect(alert, `try ${n}`).toBeInViewport({ ratio: 1 });
      expect(Math.abs(await top(trial) - at), `try ${n}`).toBeLessThan(1.5);
    }
  } finally {
    await kit.stop();
  }
});

test('a refused test notification brings Turn on notifications without leaving the screen, and the card "Notifications are off" goes with the loss', async ({ page }) => {
  const kit = await pushKit();
  try {
    const phone = await phonePush(page, kit.sub);
    await openApp(page, '#/notifications');
    await waitForServiceWorker(page);
    await notificationsOn(page, kit.relay.origin);
    const on = page.getByRole('button', { name: 'Turn on notifications' });
    const trial = page.getByRole('button', { name: 'Send a test notification' });
    const card = page.locator('.notices .notice', { hasText: 'Notifications are off' });
    await expect(trial).toBeVisible();
    await expect(on).toBeHidden();
    await phone.refuses();
    await trial.click();
    await expect(page.getByRole('alert')).toContainText('tap Turn on notifications');
    await expect(on).toBeVisible();
    await expect(trial).toBeHidden();
    await expect(card).toHaveCount(1);
    // Refused again: no second card. Then the phone gives one: all of it goes by itself.
    await phone.sync();
    await phone.takes();
    await phone.sync();
    await expect(card).toHaveCount(0);
    await expect(page.getByRole('alert')).toBeHidden();
    await expect(on).toBeHidden();
    await expect(trial).toBeVisible();
    // Lost again in the same run: a card again; dismissed, it doesn't come back for this loss.
    await phone.refuses();
    await phone.sync();
    await expect(card).toHaveCount(1);
    await card.getByRole('button', { name: 'Dismiss' }).click();
    await expect(card).toHaveCount(0);
    await phone.sync();
    await page.waitForTimeout(1000); // nothing to wait for: the sync asks the relay nothing, and shows nothing new
    await expect(card).toHaveCount(0);
    // The button the screen brought works.
    await phone.takes();
    await on.click();
    await expect(page.locator('.toast', { hasText: 'Notifications are on.' })).toBeVisible();
    await expect(trial).toBeVisible();
  } finally {
    await kit.stop();
  }
});

test('the card from a loss found as annai starts goes once notifications are turned off', async ({ page }) => {
  const kit = await pushKit();
  try {
    const phone = await phonePush(page, kit.sub);
    await openApp(page, '#/notifications');
    await waitForServiceWorker(page);
    await notificationsOn(page, kit.relay.origin);
    await phone.refuses();
    await page.reload();
    const card = page.locator('.notices .notice', { hasText: 'Notifications are off' });
    await expect(card).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Turn on notifications' })).toBeVisible();
    await page.getByRole('button', { name: 'Turn off', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Off: / })).toBeVisible();
    await expect(card).toHaveCount(0);
  } finally {
    await kit.stop();
  }
});

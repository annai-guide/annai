import { test, expect } from '@playwright/test';
import { startModelServer, anthropicToolReply, writeRecords, filterTrace, goToHash } from './helpers.js';
import { pushKit, fakeSubscription, notificationsOn, setUp, say, away, logged, plus, sse, sleep } from './push-helpers.js';

test('a reminder Shiori sets waits at the relay, encrypted, reaches the push service at its time, and opening it starts a catch-up wake (spec §11.6, §20 row 6)', async ({ page }) => {
  const start = Date.now();
  const due = Date.parse(plus(start, 4 * 60_000));
  const llm = await startModelServer({
    '/b/v1/messages': [
      sse(anthropicToolReply([{ name: 'watch_set', input: { when: { type: 'time', at: plus(start, 4 * 60_000) }, fallback: 'Call Grandma.' } }, { name: 'speak', input: { text: 'I will remind you.' } }, sleep])),
      sse(anthropicToolReply([sleep])),
    ],
  });
  const kit = await pushKit();
  try {
    await fakeSubscription(page, kit.sub);
    const trip = await setUp(page, llm.origin);
    await notificationsOn(page, kit.relay.origin);
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}`); // a screen with the dock and its Type
    await say(page, 'Remind me to call Grandma.');
    await expect.poll(async () => (await kit.waiting()).length).toBe(1);
    const [w] = await kit.waiting();
    expect(w.sendAt).toBe(due + 30_000);
    await kit.at(w.sendAt);
    const reminder = kit.pushed().at(-1);
    expect(reminder).toMatchObject({ title: 'Big Sur', body: 'Call Grandma.', scope: trip });
    expect(kit.service.received.at(-1)?.bytes).toBe(3174);
    // Opening it (no browser lets a test tap a notification): the tap as the service worker writes it down.
    await page.evaluate(async (r) => {
      const box = await caches.open('annai-push');
      await box.put(`/push-news/${Date.now()}-tap`, new Response(JSON.stringify({ kind: 'opened', key: r.key, scope: r.scope, watch: r.watch, at: r.at, title: r.title, body: r.body, t: Date.now() })));
    }, reminder);
    await page.reload();
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(2);
    const wake = JSON.stringify(llm.bodies('/b/v1/messages')[1]);
    expect(wake).toContain('Catch-up: ');
    expect(wake).toContain('The user opened the reminder \\"Call Grandma.\\" from its notification at');
    // Every relay request is in the trace, and no token or key is anywhere in annai's records.
    await page.goto('/#/trace');
    await filterTrace(page, { kind: 'Web' });
    await expect(page.locator('ol.trace .d', { hasText: /^push relay · POST http:\/\/127\.0\.0\.1:\d+\/v1\/schedule · 201/ }).first()).toBeVisible();
    const leaked = await page.evaluate(async (keys) => {
      const load = (/** @type {string} */ url) => import(url);
      const { createIdbStore } = await load('/src/core/store-idb.js');
      const store = await createIdbStore();
      const tokens = Object.values((await store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.getSecret('push:tokens'))) ?? {});
      let all = '';
      for (const s of await store.tx(['scopes'], 'readonly', (/** @type {any} */ t) => t.listScopes())) all += JSON.stringify(await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(s.id)));
      // Every stored content, every file's history included.
      await store.tx(['blobs'], 'readonly', async (/** @type {any} */ t) => {
        for (const b of await t.listBlobs()) all += new TextDecoder().decode(new Uint8Array((await t.getBlob(b.hash))?.data ?? new ArrayBuffer(0)));
      });
      store.close();
      return [...tokens, ...keys].filter((k) => all.includes(String(k)));
    }, [Buffer.from(kit.sub.p256dh).toString('base64url'), Buffer.from(kit.sub.auth).toString('base64url')]);
    expect(leaked).toEqual([]);
  } finally {
    await kit.stop();
    await llm.stop();
  }
});

test('with annai open, a reminder that comes due is said on the phone and called off at the relay: no second one', async ({ page }) => {
  let due = ''; // counted from her reply: on a loaded machine their first line can come after a time counted from the start, and a time that has passed is refused
  const llm = await startModelServer({
    '/b/v1/messages': [
      () => {
        due = plus(Date.now(), 20_000);
        return sse(anthropicToolReply([{ name: 'watch_set', input: { when: { type: 'time', at: due }, fallback: 'Stretch.' } }, { name: 'speak', input: { text: 'I will remind you.' } }, sleep]));
      },
      sse(anthropicToolReply([{ name: 'speak', input: { text: 'Time to stretch.' } }, sleep])),
    ],
  });
  const kit = await pushKit();
  try {
    await fakeSubscription(page, kit.sub);
    const trip = await setUp(page, llm.origin);
    await notificationsOn(page, kit.relay.origin);
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}`); // a screen with the dock and its Type
    await say(page, 'Remind me to stretch.');
    await expect.poll(async () => (await kit.waiting()).length).toBe(1);
    await expect.poll(() => llm.bodies('/b/v1/messages').length, { timeout: 70_000 }).toBe(2);
    expect(JSON.stringify(llm.bodies('/b/v1/messages')[1])).toContain('Stretch.');
    await expect.poll(async () => (await kit.waiting()).length, { timeout: 15_000 }).toBe(0);
    await kit.at(Date.parse(due) + 60_000);
    expect(kit.pushed().filter((p) => !p.test)).toEqual([]);
  } finally {
    await kit.stop();
    await llm.stop();
  }
});

// Neither the default headless Chromium nor Playwright's WebKit shows a notification, so the page's registration keeps what it is asked to show; Chromium's own is in push-sw.spec.js.
test("put away before Shiori has said a reminder that came due: annai's page has the phone show it, once; after she has said it, it goes as annai is next put away (spec §11.6)", async ({ page }) => {
  let due = ''; // counted from her reply: on a loaded machine their first line can come after a time counted from the start, and a time that has passed is refused
  let answer = () => {};
  const until = new Promise((r) => { answer = () => r(undefined); });
  const llm = await startModelServer({
    '/b/v1/messages': [
      () => {
        due = plus(Date.now(), 20_000);
        return sse(anthropicToolReply([{ name: 'watch_set', input: { when: { type: 'time', at: due }, fallback: 'Stretch.' } }, { name: 'speak', input: { text: 'I will remind you.' } }, sleep]));
      },
      { ...sse(anthropicToolReply([{ name: 'speak', input: { text: 'Time to stretch.' } }, sleep])), until },
    ],
  });
  const kit = await pushKit();
  try {
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      Object.assign(w, { rang: 0, there: [] });
      ServiceWorkerRegistration.prototype.showNotification = async (title, o) => {
        w.rang++;
        w.there.push({ title, ...o });
      };
      ServiceWorkerRegistration.prototype.getNotifications = async () => w.there.map((/** @type {any} */ n) => ({ ...n, close: () => { w.there = w.there.filter((/** @type {any} */ x) => x !== n); } }));
    });
    const phone = () => page.evaluate(() => ({ rang: /** @type {any} */ (window).rang, there: /** @type {any} */ (window).there.map((/** @type {any} */ n) => `${n.title}: ${n.body}`) }));
    await fakeSubscription(page, kit.sub);
    const trip = await setUp(page, llm.origin);
    await notificationsOn(page, kit.relay.origin);
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}`); // a screen with the dock and its Type
    await say(page, 'Remind me to stretch.');
    await expect.poll(() => llm.bodies('/b/v1/messages').length, { timeout: 70_000 }).toBe(2);
    expect(JSON.stringify(llm.bodies('/b/v1/messages')[1]), 'it came due, and she is asked to say it').toContain('fired: the time came');
    expect(await phone()).toEqual({ rang: 0, there: [] });
    await away(page, true);
    await expect.poll(phone).toEqual({ rang: 1, there: ['Big Sur: Stretch.'] });
    await away(page, false);
    await away(page, true);
    await page.waitForTimeout(500); // a close it asked for would be done by now
    expect(await phone(), 'still owed: it stays, and rings once').toEqual({ rang: 1, there: ['Big Sur: Stretch.'] });
    await away(page, false);
    answer();
    await expect.poll(() => logged(page, trip, 'out.speak'), { timeout: 30_000 }).toContain('Time to stretch.');
    await away(page, true);
    await expect.poll(phone).toEqual({ rang: 1, there: [] });
  } finally {
    await kit.stop();
    await llm.stop();
  }
});

test("a plan item moved moves its reminder at the relay; removing the trip calls it off (spec §11.6, §4.9)", async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': sse(anthropicToolReply([sleep])) });
  const kit = await pushKit();
  try {
    await fakeSubscription(page, kit.sub);
    const trip = await setUp(page, llm.origin);
    const start = Date.now();
    await writeRecords(page, trip, { write: { '/plan/tea.json': { id: 'tea', title: 'Tea at the inn', fixed: true, start: { at: plus(start, 60 * 60_000), tz: 'UTC' } } } });
    await page.reload();
    await notificationsOn(page, kit.relay.origin);
    await expect.poll(async () => (await kit.waiting()).map((x) => x.sendAt)).toEqual([Date.parse(plus(start, 45 * 60_000)) + 30_000]);
    await page.goto(`/#/trip/${encodeURIComponent(trip)}`);
    await writeRecords(page, trip, { patch: { '/plan/tea.json': { start: { at: plus(start, 90 * 60_000), tz: 'UTC' } } } });
    await page.reload();
    await expect.poll(async () => (await kit.waiting()).map((x) => x.sendAt), { timeout: 15_000 }).toEqual([Date.parse(plus(start, 75 * 60_000)) + 30_000]);
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('dialog', { name: 'Big Sur' }).getByRole('button', { name: 'Remove' }).click();
    await expect.poll(async () => (await kit.waiting()).length, { timeout: 15_000 }).toBe(0);
  } finally {
    await kit.stop();
    await llm.stop();
  }
});


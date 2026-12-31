import { test, expect } from '@playwright/test';
import { startModelServer, anthropicToolReply, openApp, waitForServiceWorker, goToHash } from './helpers.js';
import { pushKit, fakeSubscription, notificationsOn, setUp, say, away, logged, plus, sse, sleep, APP } from './push-helpers.js';

// The phone's side of a push, which only Chromium's DevTools protocol can drive: it runs in the
// "chromium-notifications" project (playwright.config.js), Chromium's new headless mode, which shows
// notifications; the default headless shell refuses them.

test('a push for a reminder reaches the service worker while annai is away: a notification, and the catch-up says when it was shown', async ({ page, context }) => {
  let due = ''; // counted from her reply: a loaded machine can take the 20 s to set annai up
  const llm = await startModelServer({
    '/b/v1/messages': [
      () => {
        due = plus(Date.now(), 20_000);
        return sse(anthropicToolReply([{ name: 'watch_set', input: { when: { type: 'time', at: due }, fallback: 'Call Grandma.' } }, { name: 'speak', input: { text: 'I will remind you.' } }, sleep]));
      },
      sse(anthropicToolReply([sleep])),
    ],
  });
  const kit = await pushKit();
  try {
    await context.grantPermissions(['notifications'], { origin: APP });
    await fakeSubscription(page, kit.sub);
    const trip = await setUp(page, llm.origin);
    await notificationsOn(page, kit.relay.origin);
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}`); // a screen with the dock and its Type
    await say(page, 'Remind me to call Grandma.');
    await expect.poll(async () => (await kit.waiting()).length).toBe(1);
    await away(page, true);
    await kit.at((await kit.waiting())[0].sendAt);
    const reminder = kit.pushed().at(-1);
    expect(reminder).toMatchObject({ body: 'Call Grandma.', scope: trip });
    // What the push service would hand the phone: the service worker gets it.
    const cdp = await context.newCDPSession(page);
    const reg = new Promise((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
      const r = e.registrations.find((x) => x.scopeURL === `${APP}/` && !x.isDeleted);
      if (r) resolve(r.registrationId);
    }));
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: APP, registrationId: /** @type {string} */ (await reg), data: JSON.stringify(reminder) });
    // The service worker writes down that it showed it once showNotification has resolved; then the notification is there.
    const news = () => page.evaluate(async () => {
      const box = await caches.open('annai-push');
      const kinds = [];
      for (const k of await box.keys()) kinds.push(JSON.parse(await (await box.match(k))?.text() ?? '{}').kind);
      return kinds;
    });
    await expect.poll(news, { timeout: 30_000 }).toContain('shown');
    expect(await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => `${n.title}: ${n.body}`))).toContain('Big Sur: Call Grandma.');
    expect(llm.bodies('/b/v1/messages').length, 'nothing said while away').toBe(1);
    await page.waitForTimeout(Math.max(0, Date.parse(due) - Date.now() + 1000));
    await away(page, false);
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(2);
    const wake = JSON.stringify(llm.bodies('/b/v1/messages')[1]);
    expect(wake).toContain('Catch-up: annai was off screen');
    expect(wake).toMatch(/fired: the time came: [^"]*\(its notification was shown at \d\d:\d\d\)/);
  } finally {
    await kit.stop();
    await llm.stop();
  }
});

// What the log still owes as annai goes out of view its own page shows (live.js #handOver), under the name its copy at the relay has.
test("put away before Shiori has said a reminder: annai's own notification, then the relay's quiet copy of it, leave one; it stays until she has said it and annai is put away again", async ({ page, context }) => {
  test.slow(); // on a loaded machine it took 31 to 92 s to their first line, and 11 runs of 60 ran out of the 90 s before the reminder (load 250 to 450, 2026-12-31)
  let due = ''; // counted from her reply, as above: a time that has passed is refused, and no reminder is ever set
  let answer = () => {};
  const until = new Promise((r) => { answer = () => r(undefined); }); // she thinks on
  const llm = await startModelServer({
    '/b/v1/messages': [
      () => {
        due = plus(Date.now(), 20_000);
        return sse(anthropicToolReply([{ name: 'watch_set', input: { when: { type: 'time', at: due }, fallback: 'Call Grandma.' } }, { name: 'speak', input: { text: 'I will remind you.' } }, sleep]));
      },
      { ...sse(anthropicToolReply([{ name: 'speak', input: { text: 'Time to call Grandma.' } }, sleep])), until },
    ],
  });
  const kit = await pushKit();
  try {
    await context.grantPermissions(['notifications'], { origin: APP });
    await fakeSubscription(page, kit.sub);
    const trip = await setUp(page, llm.origin);
    await notificationsOn(page, kit.relay.origin);
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}`); // a screen with the dock and its Type
    await say(page, 'Remind me to call Grandma.');
    await expect.poll(() => llm.bodies('/b/v1/messages').length, { timeout: 50_000 }).toBe(2);
    expect(JSON.stringify(llm.bodies('/b/v1/messages')[1]), 'it came due, and she is asked to say it').toContain('fired: the time came');
    const showing = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => `${n.title}: ${n.body}${n.silent ? ' (quiet)' : ''}`));
    // Chromium's list loses for good one it is asked about between its writing-down and its display (the phone shows it all the same): asked only once annai's own show is done.
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      w.up = 0;
      const show = ServiceWorkerRegistration.prototype.showNotification;
      ServiceWorkerRegistration.prototype.showNotification = async function (title, o) {
        await show.call(this, title, o);
        w.up++;
      };
    });
    await away(page, true);
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).up), { timeout: 30_000 }).toBe(1);
    await expect.poll(showing, { timeout: 30_000 }).toEqual(['Big Sur: Call Grandma.']);
    const own = await page.evaluate(async () => {
      const [n] = await (await navigator.serviceWorker.ready).getNotifications();
      return { tag: n.tag, data: n.data };
    });
    expect(own.data).toMatchObject({ key: own.tag, scope: trip });
    // The copy the relay would have sent, had it not been called off.
    const cdp = await context.newCDPSession(page);
    const reg = new Promise((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
      const r = e.registrations.find((x) => x.scopeURL === `${APP}/` && !x.isDeleted);
      if (r) resolve(r.registrationId);
    }));
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin: APP, registrationId: /** @type {string} */ (await reg), data: JSON.stringify({ v: 1, key: own.tag, title: 'Big Sur', body: 'Call Grandma.', at: Date.parse(due), scope: trip, watch: own.data.watch }),
    });
    await expect.poll(showing, { timeout: 30_000 }).toEqual(['Big Sur: Call Grandma. (quiet)']);
    await away(page, false);
    await expect.poll(() => logged(page, trip, 'push.shown'), { timeout: 30_000 }).toContain(own.tag); // the look has read the worker's news
    await page.waitForTimeout(500); // a close it asked for would be done by now
    expect(await showing(), 'still owed: a look takes nothing').toEqual(['Big Sur: Call Grandma. (quiet)']);
    answer();
    await expect.poll(() => logged(page, trip, 'out.speak'), { timeout: 30_000 }).toContain('Time to call Grandma.');
    await away(page, true);
    await expect.poll(showing, { timeout: 30_000 }).toEqual([]);
  } finally {
    await kit.stop();
    await llm.stop();
  }
});

// The emulator pass: a reminder annai had already given in its catch-up, held back by the phone, popped up 6 minutes later.
test('a push for a reminder annai already gave comes quietly, and annai on screen closes it; one still waiting stays', async ({ page, context }) => {
  await context.grantPermissions(['notifications'], { origin: APP });
  await openApp(page);
  await waitForServiceWorker(page);
  const trip = await page.evaluate(async () => {
    const at = (/** @type {string} */ p) => p;
    const { createIdbStore } = await import(at('/src/core/store-idb.js'));
    const { Workspace } = await import(at('/src/core/workspace.js'));
    const { createTrip } = await import(at('/src/core/scopes.js'));
    const { logEvent } = await import(at('/src/core/events.js'));
    const store = await createIdbStore();
    const ws = new Workspace(store);
    const id = await createTrip(ws, { title: 'Big Sur' });
    // As annai keeps them: annai said "given" itself, and "old" three hours ago, as the trip's log says
    // (live.js #made). The worker reads that log newest first, past the later entry, to the first one older than two hours.
    for (const [watch, ago] of /** @type {const} */ ([['old', 3 * 3_600_000], ['given', 60_000], ['other', 0]])) {
      await logEvent(store, id, { type: 'trigger.fired', data: { watch, ...(watch === 'other' ? {} : { said: `${id}|${watch}` }) } }, Date.now() - ago);
    }
    store.close();
    return id;
  });
  const cdp = await context.newCDPSession(page);
  const reg = new Promise((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
    const r = e.registrations.find((x) => x.scopeURL === `${APP}/` && !x.isDeleted);
    if (r) resolve(r.registrationId);
  }));
  await cdp.send('ServiceWorker.enable');
  const push = async (/** @type {string} */ watch) => cdp.send('ServiceWorker.deliverPushMessage', {
    origin: APP, registrationId: /** @type {string} */ (await reg), data: JSON.stringify({ v: 1, key: `${trip}|${watch}`, title: 'Big Sur', body: `Reminder ${watch}.`, at: 1, scope: trip, watch }),
  });
  const showing = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => `${n.body}${n.silent ? ' (quiet)' : ''}`).sort());
  /** What the service worker wrote down as shown, as "<watch> <stale>". */
  const news = () => page.evaluate(async () => {
    const box = await caches.open('annai-push');
    const out = [];
    for (const k of await box.keys()) {
      const n = JSON.parse(await (await box.match(k))?.text() ?? '{}');
      out.push(`${n.watch} ${n.stale === true}`);
    }
    return out.sort();
  });
  await away(page, true);
  await push('given');
  await expect.poll(news, { timeout: 30_000 }).toEqual(['given true']);
  await push('still');
  await expect.poll(news, { timeout: 30_000 }).toEqual(['given true', 'still false']);
  await push('old');
  await expect.poll(news, { timeout: 30_000 }).toEqual(['given true', 'old false', 'still false']);
  await expect.poll(showing, { timeout: 30_000 }).toEqual(['Reminder given. (quiet)', 'Reminder old.', 'Reminder still.']);
  await away(page, false); // the catch-up reads what came, and closes the stale one
  await expect.poll(showing, { timeout: 30_000 }).toEqual(['Reminder old.', 'Reminder still.']);
});

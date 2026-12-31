import { expect } from '@playwright/test';
import { openApp, waitForServiceWorker, addProvider, startTrip } from './helpers.js';
import { startRelay } from '../../relay/serve.mjs';
import { newVapidJwk } from '../../relay/src/vapid.js';
import { startPushService } from '../fakes/push-service.js';

export const APP = 'http://127.0.0.1:8790';

/**
 * The relay (relay/serve.mjs, in memory) on a clock that runs with real time plus what the test
 * adds, sending to a stand-in push service; and a subscription there for the page.
 */
export async function pushKit() {
  const service = await startPushService();
  let ahead = 0;
  const relay = await startRelay({ origins: [APP], jwk: await newVapidJwk(), extraPushOrigins: [service.origin], now: () => Date.now() + ahead, timers: false });
  const sub = await service.subscribe(relay.key);
  return {
    service, relay, sub,
    /** Moves the relay's clock on to t (ms), and sends what came due. @param {number} t */
    async at(t) {
      ahead = Math.max(ahead, t - Date.now());
      await relay.env.RELAY.runDue();
    },
    /** @returns {Promise<any[]>} */
    waiting: () => relay.env.RELAY.waiting(),
    /** What the push service delivered, opened. */
    pushed: () => service.received.filter((r) => r.status === 201).map((r) => JSON.parse(String(r.plaintext))),
    async stop() {
      await relay.close();
      await service.stop();
    },
  };
}

/** The page uses the stand-in subscription (6b choice 16). @param {import('@playwright/test').Page} page @param {{ endpoint: string, p256dh: Uint8Array, auth: Uint8Array }} sub */
export async function fakeSubscription(page, sub) {
  const s = { endpoint: sub.endpoint, p256dh: Buffer.from(sub.p256dh).toString('base64url'), auth: Buffer.from(sub.auth).toString('base64url') };
  await page.addInitScript((v) => { try { localStorage.setItem('annai.pushSubscription', JSON.stringify(v)); } catch { /* storage blocked */ } }, s);
}

/**
 * The phone's own push manager, stood in for under src/ui/push.js: one that can lose its subscription and refuse a new one, though the permission still reads
 * granted (an iPhone that wants a tap), across a reload too. @param {import('@playwright/test').Page} page @param {{ endpoint: string, p256dh: Uint8Array, auth: Uint8Array }} sub
 * @returns {Promise<{ takes: () => Promise<void>, refuses: () => Promise<void>, sync: () => Promise<void>,
 *   unasked: (answer: 'granted' | 'denied') => Promise<void>, allows: () => Promise<void> }>} refuses: the subscription is lost, and a new one
 *   refused; takes: a new one is given again; sync: annai's own sync, as when the connection comes back; unasked: notifications not asked for yet, and what
 *   the traveller will answer; allows: they allow them in the phone's settings, which tells annai nothing
 */
export async function phonePush(page, sub) {
  await page.addInitScript((v) => {
    const read = () => JSON.parse(localStorage.getItem('test.push') ?? '{}');
    const write = (/** @type {Record<string, unknown>} */ x) => localStorage.setItem('test.push', JSON.stringify({ ...read(), ...x }));
    const has = (/** @type {boolean} */ on) => write({ has: on });
    const permission = () => read().permission ?? 'granted';
    const mine = {
      endpoint: v.endpoint, options: {}, unsubscribe: async () => { has(false); return true; },
      getKey: (/** @type {'p256dh' | 'auth'} */ name) => Uint8Array.from(atob(v[name]), (c) => c.charCodeAt(0)).buffer,
    };
    const pushManager = {
      getSubscription: async () => (read().has ? mine : null),
      subscribe: async () => {
        if (read().refuse) throw new DOMException('Permission denied.', 'NotAllowedError');
        has(true);
        return mine;
      },
    };
    const put = (/** @type {any} */ on, /** @type {string} */ name, /** @type {any} */ value) => Object.defineProperty(on, name, { value, configurable: true });
    put(ServiceWorkerRegistration.prototype, 'pushManager', pushManager);
    put(window, 'PushManager', class {});
    put(window, 'Notification', class {
      static get permission() { return permission(); }
      static requestPermission = async () => {
        if (permission() === 'default') write({ permission: read().answer });
        return permission();
      };
    });
    put(navigator, 'standalone', true);
  }, { endpoint: sub.endpoint, p256dh: Buffer.from(sub.p256dh).toString('base64'), auth: Buffer.from(sub.auth).toString('base64') });
  const set = (/** @type {{ has?: boolean, refuse?: boolean, permission?: string, answer?: string }} */ x) => page.evaluate((y) => localStorage.setItem('test.push', JSON.stringify({ ...JSON.parse(localStorage.getItem('test.push') ?? '{}'), ...y })), x);
  return {
    takes: () => set({ refuse: false }),
    refuses: () => set({ has: false, refuse: true }),
    sync: () => page.evaluate(() => { dispatchEvent(new Event('online')); }),
    unasked: (answer) => set({ permission: 'default', answer }),
    allows: () => set({ permission: 'granted' }),
  };
}

/** Settings → Notifications: the relay's address, then on. @param {import('@playwright/test').Page} page @param {string} relay */
export async function notificationsOn(page, relay) {
  await page.goto('/#/notifications');
  await page.getByLabel('Relay address').fill(relay);
  await page.getByRole('button', { name: 'Save address' }).click();
  await expect(page.getByLabel('Relay address')).toHaveValue(relay);
  await page.getByRole('button', { name: 'Turn on notifications' }).click();
  await expect(page.getByRole('status').filter({ hasText: /^On · / })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('main .acts.over')).toHaveCount(0); // the buttons that came take taps again
}

export const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
export const sleep = { name: 'sleep', input: {} };
/** An ISO time ms after t, in UTC, to the second. @param {number} t @param {number} ms */
export const plus = (t, ms) => new Date(t + ms).toISOString().replace(/\.\d+Z$/, 'Z');

/** Shiori's model on a stand-in, and a trip. @param {any} page @param {string} origin */
export async function setUp(page, origin) {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${origin}/b`, key: 'sk-test-b', model: 'b-model' });
  await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
  await page.getByRole('button', { name: 'Add to main' }).click();
  await page.goto('/#/trips');
  return startTrip(page, 'Big Sur');
}

/** Types to Shiori. @param {any} page @param {string} words */
export async function say(page, words) {
  await page.getByRole('button', { name: 'Type' }).click();
  await page.getByLabel('Message to Shiori').fill(words);
  await page.getByRole('button', { name: 'Send', exact: true }).click(); // Notifications has "Send a test notification", on screen till the trip is drawn
}

/** What a conversation's log holds of one type, as text to look in. @param {any} page @param {string} scope @param {string} type @returns {Promise<string>} */
export const logged = (page, scope, type) => page.evaluate(async ([scope, type]) => {
  const at = (/** @type {string} */ p) => p;
  const { createIdbStore } = await import(at('/src/core/store-idb.js'));
  const store = await createIdbStore();
  const list = await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(scope, { types: [type] }));
  store.close();
  return JSON.stringify(list.map((/** @type {any} */ e) => e.data));
}, [scope, type]);

/** The page as if the phone locked or annai went behind another app (true), or came back (false). @param {any} page @param {boolean} hidden */
export async function away(page, hidden) {
  await page.evaluate((h) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

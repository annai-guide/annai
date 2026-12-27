import { fromBase64Url, ownBuffer } from '../core/bytes.js';
import { platform, isStandalone } from './platform.js';
import { t } from './dom.js';

/**
 * The phone's side of notifications (spec §11.6): its push subscription and permission, what the
 * service worker saw, and closing a notification annai already said. Browser only.
 * @typedef {import('../core/push/mirror.js').Source} Source
 * @typedef {import('../core/push/mirror.js').Sub} Sub
 */

/** The service worker's news cache (sw.js PUSH_NEWS). */
export const PUSH_NEWS = 'annai-push';
/** The end-to-end tests' stand-in subscription. */
const FAKE = 'annai.pushSubscription';

/** The service worker's registration, or a plain error after 10 s. @returns {Promise<ServiceWorkerRegistration>} */
function registration() {
  if (!('serviceWorker' in navigator)) return Promise.reject(new Error(t`This browser can't run annai's offline service, which shows notifications.`));
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error(t`annai's offline service isn't running yet. Try again in a moment.`)), 10_000)),
  ]);
}

/** The registration there is, never waited for: with none, there is no subscription and no notification either. */
const worker = async () => navigator.serviceWorker?.getRegistration();

/** @param {PushSubscription} s @returns {Sub} */
function subOf(s) {
  const p256dh = s.getKey('p256dh');
  const auth = s.getKey('auth');
  if (!p256dh || !auth) throw new Error(t`The phone's push subscription has no keys. Turn notifications off and on again.`);
  return { endpoint: s.endpoint, p256dh: new Uint8Array(p256dh), auth: new Uint8Array(auth) };
}

/** The stand-in subscription, when a test set one. @returns {Sub | null} */
function fake() {
  try {
    const v = JSON.parse(localStorage.getItem(FAKE) ?? 'null');
    const p256dh = fromBase64Url(v?.p256dh);
    const auth = fromBase64Url(v?.auth);
    return typeof v?.endpoint === 'string' && p256dh && auth ? { endpoint: v.endpoint, p256dh, auth } : null;
  } catch {
    return null;
  }
}

/** @returns {Source} */
export function browserSource() {
  const stand = fake();
  let dropped = false;
  return {
    supported() {
      if (stand) return 'yes';
      // On iPhone, push works only in the Home Screen app (Apple, iOS 16.4+).
      if (platform() === 'ios' && !isStandalone()) return 'install';
      return 'serviceWorker' in navigator && typeof PushManager !== 'undefined' && typeof Notification !== 'undefined' ? 'yes' : 'no';
    },
    permission() {
      if (stand) return 'granted';
      return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
    },
    // Called first thing in the tap: iOS asks only during a user activation.
    ask() {
      if (stand) return Promise.resolve('granted');
      if (typeof Notification === 'undefined') return Promise.resolve('denied');
      return Promise.resolve(Notification.requestPermission());
    },
    async get() {
      if (stand) return dropped ? null : stand;
      const s = await (await registration()).pushManager.getSubscription();
      return s ? subOf(s) : null;
    },
    // renotify: it sounds over one of its name still there too (Chromium; Safari knows no such option, and shows the two side by side).
    async show(title, o) {
      await (await registration()).showNotification(title, /** @type {NotificationOptions} */ ({ icon: '/assets/icons/icon-192.png', renotify: true, ...o }));
    },
    async subscribe(key) {
      if (stand) {
        dropped = false;
        return stand;
      }
      const raw = fromBase64Url(key);
      if (!raw) throw new Error(t`The relay's key isn't one annai can use.`);
      return subOf(await (await registration()).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: ownBuffer(raw) }));
    },
    async unsubscribe() {
      if (stand) {
        dropped = true;
        return;
      }
      const s = await (await worker())?.pushManager?.getSubscription();
      await s?.unsubscribe();
    },
  };
}

/** @type {Promise<unknown>} */
let reading = Promise.resolve();

/**
 * What the service worker saw since annai last looked, oldest first; read once. Reads
 * run one after another, so two at the same moment never both get an entry.
 * @param {CacheStorage} [cache] @returns {Promise<any[]>}
 */
export function takeNews(cache = globalThis.caches) {
  const run = reading.then(() => readNews(cache));
  reading = run.catch(() => {});
  return run;
}

/** @param {CacheStorage | undefined} cache @returns {Promise<any[]>} */
async function readNews(cache) {
  if (!cache) return [];
  const box = await cache.open(PUSH_NEWS);
  /** @type {any[]} */
  const out = [];
  for (const req of await box.keys()) {
    const res = await box.match(req);
    try {
      const v = await res?.json();
      if (v && typeof v === 'object') out.push(v);
    } catch {
      // unreadable: dropped
    }
    await box.delete(req);
  }
  return out.sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
}

/** Hears the service worker's "something happened" while annai is open. @param {() => void} fn */
export function onPushMessage(fn) {
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data && typeof e.data === 'object' && e.data.type === 'annai.push') fn();
  });
}

/**
 * Hears a reminder tapped while annai is open: the service worker says which trip's conversation (sw.js openReminder, which checks it is
 * a trip's strict id). Any string is safe here: talkHref encodes it, and a screen opens only a trip that is on the device.
 * @param {(scope: string) => void} fn
 */
export function onReminderOpened(fn) {
  navigator.serviceWorker?.addEventListener('message', (e) => {
    const d = e.data;
    if (d && typeof d === 'object' && d.type === 'annai.open' && typeof d.scope === 'string') fn(d.scope);
  });
}

/** annai's notifications on the phone now. */
const showing = async () => (await (await worker())?.getNotifications?.()) ?? [];

/** Closes the notifications for reminders annai already said on screen, or every one (no keys: Erase). @param {string[]} [keys] */
export async function closeNotifications(keys) {
  if (keys && !keys.length) return;
  for (const n of await showing()) if (!keys || keys.includes(n.tag)) n.close();
}

/**
 * Closes the notifications of reminders that are annai's own to give (`own`: one it showed as it went out of view, PushMirror.handOver, and a copy that came quietly, sw.js), but for
 * those it owes yet. Told from the notification itself, so one from before a page start goes too, and one the phone wouldn't close (WebKit closes none in its first 30 s) goes the
 * next time. @param {string[]} owed their names
 */
export async function closeGiven(owed) {
  for (const n of await showing()) if (n.data?.own && !owed.includes(n.tag)) n.close();
}

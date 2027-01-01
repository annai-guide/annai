import { SYS_DEVICE, ensureDeviceScope, ME } from '../scopes.js';
import { logEvent } from '../events.js';
import { utf8, toBase64Url, fromBase64Url, hex, ownBuffer } from '../bytes.js';
import { encryptPush } from './webpush.js';
import { relayClient, relayAddress, relayWords, RelayError, DEFAULT_RELAY, ADDRESS } from './relay-client.js';
import { tracedFetch, withoutSecrets } from '../agent/net.js';
import { notJSON } from '../workspace.js';
import { forget } from '../forget.js';
import { realClock } from '../live/clock.js';
import { t, lang } from '../l10n.js';
import { sentences } from '../intl.js';
import { thrownWords } from '../errors.js';

/**
 * Reminders for a closed annai (spec §11.6): while notifications are on, the time reminders live mode would give wait at the push relay,
 * each encrypted on the phone, padded to one size, and sent 30 seconds after its time. annai on screen says one itself and calls the
 * relay's copy off. State: /push.json in this device's own scope; the cancel tokens, the secret push:tokens. What annai said itself is in the
 * conversation's log (live.js #made), where sw.js looks before it shows a copy.
 * @typedef {import('../types.js').Store} Store
 * @typedef {import('../workspace.js').Workspace} Workspace
 * @typedef {import('../live/live.js').Mirrored} Mirrored
 * @typedef {{ endpoint: string, p256dh: Uint8Array, auth: Uint8Array, key?: string }} Sub  the phone's push subscription; key: the relay's
 *   key it was made with, unpadded base64url, where the browser says
 * @typedef {{ supported: () => 'yes' | 'install' | 'no', permission: () => string, ask: () => Promise<string>,
 *   get: () => Promise<Sub | null>, subscribe: (key: string) => Promise<Sub>, unsubscribe: () => Promise<void>,
 *   show: (title: string, o: { body: string, tag: string, data: any }) => Promise<void> }} Source
 *   the phone's push subscription, notification permission and a notification of the page's own (src/ui/push.js; a fake in tests)
 * @typedef {{ reminders: (o?: { waiting: Set<string>, held: (says: Map<string, string>) => void }) => Promise<Mirrored[] | null>, onReminders: (fn: (level: 'calm' | 'prompt' | 'urgent') => void) => () => void }} LiveLike
 * @typedef {{ id: string, due: number, sendAt: number, hash: string, scope: string, says?: string, sending?: boolean }} Item
 *   a reminder at the relay; says: the digest of what its plan said of it, while it was wanted (hash holds the screens' language and the trip's
 *   name, which a waiting copy outlives); sending: written down before it was sent, not yet known to have arrived
 * @typedef {{ m: Mirrored, sendAt: number, title: string, body: string, hash: string, says?: string, reuse?: boolean }} Want
 * @typedef {{ message: string, at: number, needsYou: boolean, said?: import('./relay-client.js').Said, again?: boolean }} Problem
 *   message: in English, for the log; said: what it was, as data, which the screen's words are made from (one kept before said
 *   is shown as it was written, in English); again: annai tries again by itself
 * @typedef {{ lang: string, fallback: string, soon: string, now: string, ago: string }} Words
 *   the words sw.js shows a reminder with, in the screens' language: a reminder it can't read, and a "coming up" with the minutes
 *   left ({0}) and the item ({1})
 * @typedef {{ on: boolean, relay: string, key: string | null, endpoint: string | null, made?: string, hello: { endpoint: string, relay: string, at: number } | null,
 *   items: Record<string, Item>, cancels: Cancel[], problem: Problem | null, words?: Words }} State
 *   words: written while notifications are on (this device's own scope never travels in a backup)
 * @typedef {{ id: string, relay: string, sendAt: number }} Cancel  a reminder to call off at a relay; sendAt: when that relay would send it
 *   key, endpoint: what the phone subscribed with (endpoint: kept through Turn off); made: a digest of the public key that what waits
 *   was encrypted for; hello: the "notifications are on" sent (or, in a sync, about to be) for that endpoint, through that relay
 */

/** Whether this subscription had its "notifications are on" through this relay: each relay confirms it once. @param {State} st @param {Sub} sub */
const greeted = (st, sub) => st.hello?.endpoint === sub.endpoint && st.hello.relay === st.relay;

export const FILE = '/push.json';
export const TOKENS = 'push:tokens';
/** The relay sends this long after a reminder's time, so annai on screen says it first and calls it off. */
export const GRACE_MS = 30_000;
/** At most this many wait at the relay (it keeps 200): the nearest. */
export const MAX_WAITING = 150;
/** The furthest ahead annai sends: the relay takes 30 days. */
export const AHEAD_MS = 29 * 86_400_000;
/** Every reminder is padded to this size before it is encrypted. */
export const PAD = 3072;
/** A push service keeps a reminder it can't deliver yet this long; catch-up covers the rest. */
export const TTL_S = 3600;
/** A reminder moves at the relay when its time comes this much earlier… */
export const MOVE_MS = 5 * 60_000;
/** …or, within this long of the relay's time, when it would come later than the relay's. */
export const NEAR_MS = 10 * 60_000;
/** The test notification comes this long after the tap. */
export const TEST_IN_MS = 15_000;
const MIN = 60_000;
/** A reminder this long past its send needs no calling off: it was sent, or never will be. As long as the relay goes on trying one (relay/src/relay.js RETRY_FOR; a test holds the two equal). */
export const LONG_SENT_MS = 60 * MIN;
/** The mirror waits this long after live mode's news, so a burst of changes is one sync… */
const SOON_MS = 500;
/** …and this long when only times may have moved (a new fix, each second while driving): one sync at most so often. */
export const CALM_MS = 30_000;
/** Notifications the phone shows are in the screens' language, made as they are sent (localization design, section 7). */
const hello = () => t`Notifications are on. Reminders come like this while annai is closed.`;
const helloAgain = () => t`Notifications are on again: reminders come like this while annai is closed.`;
/** @type {import('./relay-client.js').Said} */
const NO_CONNECTION = { code: 'offline', why: 'connection' };
const offByPhone = () => new RelayError({ code: 'refused', why: 'off', message: /* en */ "The phone's notifications for annai are off." });

/**
 * What a subscribe that failed means. Only NotAllowedError says the phone refuses (an iPhone that wants a tap says it too); anything else
 * passes and is tried again. The browser's own (a DOMException, as AbortError) is its push service not reached; an Error is annai's own
 * (src/ui/push.js), in practice for an offline service that isn't running yet. @param {any} e
 */
const subscribeFailed = (e) => e?.name === 'NotAllowedError' ? offByPhone()
  : new RelayError({ code: 'offline', why: e instanceof DOMException ? 'push' : 'service', message: /* en */ `The phone's push subscription couldn't be made: ${thrownWords(e)}` });

/** Whether the browser says this subscription was made with another key than the one kept, padding aside. @param {Sub} sub @param {State} st */
const otherKey = (sub, st) => {
  const kept = st.key && fromBase64Url(st.key);
  return !!sub.key && !!kept && sub.key !== toBase64Url(kept);
};

/** The words sw.js needs, in the screens' language; {0} and {1} stay for it to fill. @returns {Words} */
export const pushWords = () => ({
  lang: lang(), fallback: t`annai has a reminder for you. Open annai to see it.`,
  soon: t`In ${'{0}'} min: ${'{1}'}.`, now: t`Now: ${'{1}'}.`, ago: t`Started ${'{0}'} min ago: ${'{1}'}.`,
});

/** A problem kept, in the screens' words: made from what it was, or as written when it was kept before that. @param {Problem} p */
export function problemWords(p) {
  if (!p.said) return p.message;
  return p.again ? sentences(relayWords(p.said), t`annai tries again by itself.`) : relayWords(p.said);
}

/**
 * Whether a reminder's time moved enough to move it at the relay: 5 minutes earlier (a closed annai would be late), or later when the
 * relay's copy comes within 10 minutes (it would come before annai's own). @param {number} was the relay's @param {number} due annai's own @param {number} now
 */
export function moves(was, due, now) {
  if (due === was) return false;
  if (was - due >= MOVE_MS) return true;
  return due > was && was - now <= NEAR_MS;
}

/**
 * What to change at the relay: reminders no longer wanted, reworded or moved are called off; new and moved ones are sent; one written
 * down but not known to have arrived is sent again as it was. One in held stays as it is, sending nothing: a copy of a trip that waits to be
 * talked in, while its plan still says the same.
 * @param {Record<string, Item>} items @param {Map<string, Want>} wanted @param {number} now @param {Set<string>} [held]
 * @returns {{ off: string[], send: Want[] }}
 */
export function plan(items, wanted, now, held = new Set()) {
  /** @type {string[]} */
  const off = [];
  for (const [key, item] of Object.entries(items)) {
    const w = wanted.get(key);
    if (!w && stays(key, item, held, now)) continue;
    if (!w || w.hash !== item.hash || moves(item.due, w.m.due, now)) off.push(key);
  }
  /** @type {Want[]} */
  const send = [];
  for (const [key, w] of wanted) {
    const item = items[key];
    if (!item || off.includes(key)) send.push(w);
    else if (item.sending) send.push({ ...w, reuse: true });
  }
  return { off, send };
}

/** Whether a reminder at the relay stays as it is: held, while it may still come, until it is long sent. @param {string} key @param {Item} item @param {Set<string>} held @param {number} now */
const stays = (key, item, held, now) => held.has(key) && item.sendAt + LONG_SENT_MS > now;

/** The relay's name for a subscription's object: the SHA-256 of its endpoint. @param {string} endpoint */
export async function subscriptionName(endpoint) {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', ownBuffer(utf8(endpoint)))));
}

/**
 * What a failed turn-on says, with notifications off before it: what happened, that nothing was turned on, and what to do.
 * @param {unknown} e
 */
function turnOnError(e) {
  if (!(e instanceof RelayError)) return e;
  e.shown = sentences(e.shown, e.passing ? t`Nothing was turned on: check the connection, then tap Turn on notifications again.` : t`Nothing was turned on: tap Turn on notifications again once that is fixed.`);
  return e;
}

/** @param {number} n */
const random = (n) => toBase64Url(crypto.getRandomValues(new Uint8Array(n)));

/** @param {string} text */
async function digest(text) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', ownBuffer(utf8(text))))).slice(0, 16);
}

/** @param {any} v @returns {State} */
function stateOf(v) {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const items = o.items && typeof o.items === 'object' && !Array.isArray(o.items) ? o.items : {};
  const relay = relayAddress(o.relay ?? '') ?? DEFAULT_RELAY;
  return {
    on: o.on === true,
    relay,
    key: typeof o.key === 'string' ? o.key : null,
    endpoint: typeof o.endpoint === 'string' ? o.endpoint : null,
    ...(typeof o.made === 'string' ? { made: o.made } : {}),
    // A hello kept before it named its relay was through the relay in use then.
    hello: o.hello && typeof o.hello.endpoint === 'string' && Number.isFinite(o.hello.at) ? { endpoint: o.hello.endpoint, relay: typeof o.hello.relay === 'string' ? o.hello.relay : relay, at: o.hello.at } : null,
    items: Object.fromEntries(Object.entries(items).filter(([, i]) => i && typeof i.id === 'string' && Number.isFinite(i.sendAt) && Number.isFinite(i.due))),
    cancels: Array.isArray(o.cancels)
      ? o.cancels.filter((/** @type {any} */ c) => c && typeof c.id === 'string' && typeof c.relay === 'string').map((/** @type {any} */ c) => ({ id: c.id, relay: c.relay, sendAt: Number(c.sendAt) || 0 }))
      : [],
    problem: o.problem && typeof o.problem.message === 'string' ? {
      message: o.problem.message, at: Number(o.problem.at) || 0, needsYou: o.problem.needsYou === true,
      ...(o.problem.said && typeof o.problem.said.code === 'string' ? { said: o.problem.said } : {}), ...(o.problem.again === true ? { again: true } : {}),
    } : null,
    ...(o.words && typeof o.words === 'object' ? { words: o.words } : {}),
  };
}

export class PushMirror {
  /** @type {Promise<unknown>} */
  #turn = Promise.resolve();
  /** The rest waits for the next sync, which calls off first: a reminder went meanwhile, or the phone is to be greeted again. */
  #dirty = false;
  /** @type {any} */
  #soonTimer = null;
  #soonAt = 0;
  /** @type {Map<string, string>} the hash of each title and text, worked out once */
  #hashes = new Map();
  /** @type {any} */
  #retryTimer = null;
  #retries = 0;
  /** When a failure last made it subscribe again, this run. */
  #renewedAt = -Infinity;
  /** @type {Set<() => void>} */
  #listeners = new Set();
  /** @type {(() => void)[]} */
  #offs = [];
  /** @type {Map<'off' | 'push', () => void>} the "notifications are off" cards of this loss, by why, dismissed or not, each with what takes it down: a kind comes once a loss */
  #warned = new Map();
  #lastState = '';
  /** @type {Promise<void> | null} a sync waiting to run */
  #queued = null;
  #lastTokens = '';
  /** A sync stopped, and none has gone through since */
  #stopped = false;
  /** Everything is being erased (erase): nothing syncs or subscribes any more. */
  #erased = false;

  /**
   * @param {{ store: Store, ws: Workspace, live: LiveLike, source: Source, fetch?: (url: string, init?: RequestInit) => Promise<Response>,
   *   clock?: import('../live/clock.js').Clock, notice?: (n: { title: string, body: string }) => () => void, online?: () => boolean }} c
   *   notice: shows a card, and returns what takes it down, which does nothing once the traveller has dismissed it;
   *   online: whether the browser says it has a connection; without one, nothing is tried until it is back
   */
  constructor({ store, ws, live, source, fetch, clock = realClock(), notice = () => () => {}, online = () => true }) {
    this.store = store;
    this.ws = ws;
    this.live = live;
    this.source = source;
    this.clock = clock;
    this.notice = notice;
    this.online = online;
    this.fetch = fetch ?? tracedFetch(store, SYS_DEVICE, { tool: /* en */ 'push relay' });
  }

  /** Follows live mode, and brings the relay into step. */
  start() {
    this.#offs.push(this.live.onReminders((level) => this.#soon(level)));
    return this.sync();
  }

  dispose() {
    for (const off of this.#offs.splice(0)) off();
    if (this.#soonTimer !== null) this.clock.clear(this.#soonTimer);
    if (this.#retryTimer !== null) this.clock.clear(this.#retryTimer);
    this.#soonTimer = null;
    this.#retryTimer = null;
  }

  /**
   * Erase: this phone's subscription ends, so none of the reminders waiting at the relay shows here again, with or without a connection. They
   * aren't called off one by one, which takes a connection and a request each (and a relay takes only so many a minute): the relay forgets
   * them all at the first one the push service refuses, and each an hour after its time at the latest. Rejects when the subscription
   * couldn't be ended.
   */
  async erase() {
    this.#erased = true; // no sync begins any more, whatever asks for one
    this.#dirty = true; // one that is sending stops
    await this.source.unsubscribe();
  }

  /**
   * A new subscription, none once everything is being erased: one asked for just before is let go as it comes. What fails here is a
   * RelayError, named here and nowhere else. @param {string} key
   */
  async #subscribe(key) {
    if (!this.#erased) {
      try {
        const sub = await this.source.subscribe(key);
        if (!this.#erased) return sub;
        await this.source.unsubscribe();
      } catch (e) {
        throw subscribeFailed(e);
      }
    }
    throw offByPhone();
  }

  /** Hears when the state changes (the Notifications screen). @param {() => void} fn */
  onChange(fn) {
    this.#listeners.add(fn);
    return () => { this.#listeners.delete(fn); };
  }

  /** Settles once nothing is left to do. */
  async settled() {
    /** @type {Promise<unknown>} */
    let t;
    do {
      t = this.#turn;
      await t;
    } while (t !== this.#turn);
  }

  /** How things stand, for the Notifications screen: a problem in its words, marked English when it was kept as English words. */
  async status() {
    const st = await this.#read();
    const p = st.problem;
    return {
      on: st.on, relay: st.relay, problem: p && { needsYou: p.needsYou, at: p.at, message: problemWords(p), ...(p.said ? {} : { lang: 'en' }) },
      waiting: Object.values(st.items).filter((i) => !i.sending).length,
      supported: this.source.supported(), permission: this.source.permission(),
    };
  }

  /**
   * Turns notifications on, once the user has allowed them (the screen asks first): subscribes with the relay's key, says so with a
   * notification at once, then sends every reminder. @param {string} [relay] its address; the one kept if not given
   */
  turnOn(relay) {
    return this.#run(async () => {
      const { on } = await this.#read();
      await this.#turnOn(relay).catch((e) => { throw on ? e : turnOnError(e); }); // while on, nothing stayed off: its own words alone
    }).then(() => this.sync().catch((e) => console.warn(/* en */ 'push: a sync failed', e)));
  }

  /** @param {string} [relay] */
  async #turnOn(relay) {
    const st = await this.#read();
    const tokens = await this.#readTokens();
    const base = relayAddress(relay ?? st.relay);
    if (!base) throw new Error(ADDRESS);
    const key = await this.#client(base).vapid();
    if (base !== st.relay) this.#moveAll(st); // the old relay's copies are called off there, unless a new endpoint is made below
    const had = await this.source.get().catch(() => null);
    /** @type {Sub} */
    let sub;
    if (had && had.endpoint === st.endpoint && st.key === key && st.on) {
      sub = had;
    } else {
      this.#soon(); // a sync follows whatever fails from here on, and sends again what no longer fits
      if (had) await this.source.unsubscribe().catch(() => {});
      sub = await this.#subscribe(key);
      await this.#fits(st, tokens, sub);
      st.hello = null; // a Turn on greets, on the same endpoint too
    }
    st.on = true;
    st.relay = base;
    st.key = key;
    st.problem = null;
    if (!greeted(st, sub)) await this.#hello(st, sub, hello());
    await this.#save(st, tokens);
    this.#tell();
  }

  /** Turns notifications off: everything at the relay is called off, then the subscription goes. */
  turnOff() {
    return this.#run(async () => {
      const st = await this.#read();
      const tokens = await this.#readTokens();
      this.#moveAll(st);
      st.on = false;
      st.problem = null;
      st.hello = null;
      await this.#save(st, tokens);
      this.#unwarn(); // off by the traveller's own tap
      await this.#callOff(st, tokens); // what fails waits, and goes at the next sync
      await this.source.unsubscribe().catch(() => {});
      st.key = null; // the endpoint stays: where it lives on and is handed back, what couldn't be called off still is
      await this.#save(st, tokens);
      this.#tell();
    });
  }

  /** Changes the relay's address; while on, everything moves there. @param {string} url */
  async setRelay(url) {
    const base = relayAddress(url);
    if (!base) throw new Error(ADDRESS);
    const st = await this.#run(() => this.#read());
    if (base === st.relay) return;
    if (st.on) {
      await this.turnOn(base);
      return;
    }
    await this.#run(async () => {
      const now = await this.#read();
      now.relay = base;
      await this.#save(now, await this.#readTokens());
      this.#tell();
    });
  }

  /**
   * A test notification, TEST_IN_MS from now, after what waits is at the relay: the phone may be locked as soon as this resolves, which
   * freezes the page. A sync first, and up to twice more where it left something for the next (a greeting, a new subscription after a
   * failure, a reminder that came meanwhile). A relay that still says its key changed, or the subscription is gone, gets Turn on, and the test goes again.
   */
  async test() {
    this.#retries = 0; // a tap doesn't make annai's own next try wait longer
    const last = async () => {
      await this.sync();
      for (let i = 0; i < 2 && this.#soonTimer !== null; i++) await this.sync();
      await this.#run(() => this.#test());
    };
    await last().catch(async (e) => {
      if (!(e instanceof RelayError) || (e.code !== 'key' && e.code !== 'gone')) throw e;
      await this.#run(async () => { if ((await this.#read()).on) await this.#turnOn(); }); // a Turn off tapped meanwhile stays
      await last();
    });
  }

  async #test() {
    const st = await this.#read();
    if (!st.on || !st.key) throw new Error(t`Turn notifications on first.`);
    // A sync that failed in passing is tried again later: what waits may not be at the relay, so no test.
    if (st.problem?.again) throw new RelayError({ .../** @type {import('./relay-client.js').Said} */ (st.problem.said), message: st.problem.message });
    const sub = await this.source.get();
    // None is no word from the phone: test() makes one, and only a refusal of that says notifications are off.
    if (!sub) throw new RelayError({ code: 'gone', message: /* en */ 'The phone has no push subscription.' });
    const rand = random(16);
    const payload = await encryptPush(sub, utf8(JSON.stringify({ v: 1, key: `test|${rand}`, title: /* en */ 'annai', body: t`A test: reminders reach this phone through the relay.`, test: true })), { pad: PAD });
    await this.#client(st.relay).schedule({ endpoint: sub.endpoint, key: st.key, id: rand, token: random(32), sendAt: this.clock.now() + TEST_IN_MS, ttl: 600, payload });
  }

  /**
   * Reminders annai has in hand as it goes out of view, shown by the page itself, with sound, a connection or none, each under its copy's name: one the relay still sends comes
   * quietly where annai had made it with the page in view (sw.js). Not in the queue, which a request that hangs holds up; and read all at once, as the page may be frozen any moment. One the phone won't show stops no other.
   * @param {import('../live/live.js').InHand[]} list @returns {Promise<string[]>} the names of those shown
   */
  async handOver(list) {
    if (!list.length || this.#erased) return [];
    const on = this.ws.readJSON(SYS_DEVICE, FILE).then((/** @type {any} */ v) => v?.on === true, () => false);
    /** @type {Map<string, string>} */
    const titles = new Map();
    const shown = await Promise.all(list.map(async ({ key, scope, watch, body }) => {
      try {
        const title = await this.#title(scope, titles).catch(() => t`Reminder`);
        if (!(await on)) return [];
        await this.source.show(title, { body: body.slice(0, 500), tag: key, data: { key, scope, watch } });
        return [key];
      } catch (e) {
        console.warn(/* en */ 'push: the phone did not show a reminder', e);
        return [];
      }
    }));
    return shown.flat();
  }

  /**
   * What the service worker saw: a notification shown means its copy left the relay; a
   * renewed subscription is sent everything again. @param {import('../live/live.js').PushNews[]} news
   */
  delivered(news) {
    const list = Array.isArray(news) ? news : [];
    const shown = list.filter((n) => n?.kind === 'shown' && !n.test && typeof n.key === 'string').map((n) => /** @type {string} */ (n.key));
    if (shown.length) {
      this.#run(async () => {
        const st = await this.#read();
        const tokens = await this.#readTokens();
        for (const key of shown) {
          const item = st.items[key];
          if (!item) continue;
          delete st.items[key];
          delete tokens[item.id];
        }
        await this.#save(st, tokens);
        this.#tell();
      }).catch((e) => console.warn(/* en */ 'push: could not note a notification', e));
    }
    if (list.some((n) => n?.kind === 'changed')) this.#soon();
  }

  /**
   * Brings the relay into step with live mode. One waiting to run is enough: more asked meanwhile (timers firing while a slow request
   * fails) join it, rather than pile up. One a failed read stops is tried again.
   * @returns {Promise<void>}
   */
  sync() {
    if (this.#queued) return this.#queued;
    const job = this.#run(() => {
      this.#queued = null;
      return this.#sync();
    });
    this.#queued = job;
    job.catch((e) => {
      this.#soon('calm');
      if (this.#stopped) return;
      this.#stopped = true; // one Trace line a run
      const at = this.clock.now();
      const write = () => logEvent(this.store, SYS_DEVICE, { type: 'error', actor: 'system', data: { kind: 'read', message: thrownWords(e) } }, at).catch(() => this.clock.set(write, MIN)); // what failed may be the writing too
      write();
    });
    return job;
  }

  async #sync() {
    if (this.#erased) return;
    this.#dirty = false;
    if (!this.online()) {
      // Nothing can reach the relay: the browser's online event brings the next sync.
      const st = await this.#read();
      if (st.on && st.problem?.said?.why !== NO_CONNECTION.why) {
        st.problem = { message: /* en */ 'This device has no connection.', said: NO_CONNECTION, at: this.clock.now(), needsYou: false };
        await this.#save(st, await this.#readTokens());
        this.#tell();
      }
      return;
    }
    if (this.#retryTimer !== null) this.clock.clear(this.#retryTimer);
    this.#retryTimer = null;
    const st = await this.#read();
    const tokens = await this.#readTokens();
    // The service worker's words follow the screens' language while notifications are on.
    if (st.on) st.words = pushWords();
    else delete st.words;
    const before = st.problem; // from an earlier sync: it clears once this one goes well
    let sent = 0;
    let calledOff = 0;
    /** @type {RelayError | null} */
    let error = null;
    /** @type {Sub | null} */
    let sub = null;
    try {
      /** @type {Want[]} */
      let send = [];
      if (st.on) {
        sub = await this.#subscription(st, tokens);
        /** @type {Set<string>} */
        const held = new Set();
        const wanted = sub ? await this.#wanted(held, st.items) : null;
        if (sub && wanted) {
          const p = plan(st.items, wanted, this.clock.now(), held);
          for (const key of p.off) this.#offLater(st, key);
          send = p.send;
        }
      }
      const off = await this.#callOff(st, tokens);
      calledOff = off.n;
      if (sub && send.length) sent = await this.#send(st, tokens, sub, send);
      // A card "Notifications are off" goes once the phone has a subscription and its reminders are at the relay in use: a send that didn't get there (the relay
      // not reached, or no longer taking this subscription) has thrown above. A call-off that fails, at an old relay say, keeps no card up.
      if (sub) this.#unwarn();
      if (off.failed) throw this.#offFailure(st, off.failed); // noted, and tried again later, after the sends
      // One that needed the user too (they allowed notifications again in the phone's settings, say, and all is sent): what still can't be sent is still
      // wanted, so it is asked again, and says so again, in this same pass.
      if (before && st.problem === before) st.problem = null;
      this.#retries = 0;
    } catch (e) {
      if (!(e instanceof RelayError)) throw e;
      error = e;
      await this.#trouble(st, e);
    } finally {
      await this.#save(st, tokens);
    }
    if (sent || calledOff || error) {
      const data = { relay: new URL(st.relay).host, sent, calledOff, waiting: Object.keys(st.items).length, ...(error ? { error: st.problem?.message ?? '' } : {}) };
      await logEvent(this.store, SYS_DEVICE, { type: 'push.sync', actor: 'system', data }, this.clock.now()).catch(() => {});
    }
    this.#stopped = false;
    this.#tell();
    if (this.#dirty) this.#soon('prompt');
  }

  /** The phone's subscription, renewed by itself when it is gone, or was made with another key, and permission stays. @param {State} st @param {Record<string, string>} tokens */
  async #subscription(st, tokens) {
    /** @type {Sub | null} */
    let sub;
    try {
      sub = await this.source.get();
    } catch (e) {
      // It can't be asked yet (annai's offline service starting): later, not "off".
      throw new RelayError({ code: 'offline', why: 'service', message: /* en */ `The phone's push subscription can't be read yet: ${thrownWords(e)}` });
    }
    if (sub && !otherKey(sub, st)) {
      await this.#fits(st, tokens, sub);
      return sub;
    }
    if (this.#erased) return null; // ended on purpose: no card says so
    // None, or one made with another key, as after a Save that failed (nothing the kept relay sends would reach it): it is made anew.
    if (sub) await this.source.unsubscribe().catch(() => {});
    /** @type {RelayError | null} */
    let failed = null;
    if (this.source.permission() === 'granted' && st.key) {
      try {
        const again = await this.#subscribe(st.key);
        await this.#fits(st, tokens, again);
        return again;
      } catch (e) {
        failed = /** @type {RelayError} */ (e);
      }
    }
    this.#moveAll(st); // no subscription: nothing waits
    if (failed?.passing) throw failed; // tried again by itself (#trouble): nothing says the phone turned them off
    const off = offByPhone();
    st.problem = { message: off.message, said: off.said, at: this.clock.now(), needsYou: true };
    this.#warn('off', off.shown);
    return null;
  }

  /** A card that says notifications are off: the phone's refusal and an unreached push service don't hide each other; none as everything is erased. @param {'off' | 'push'} why @param {string} body */
  #warn(why, body) {
    if (this.#erased || this.#warned.has(why)) return;
    this.#warned.set(why, this.notice({ title: t`Notifications are off`, body }));
  }

  /** Those cards no longer hold: they go, and the next loss brings its own. */
  #unwarn() {
    for (const down of this.#warned.values()) down();
    this.#warned.clear();
  }

  /**
   * What waits holds only for the subscription it was encrypted for, address and keys, however the phone came by the one it has now. Another
   * address: the one before is over (a phone has one at a time), so what waited can't show here, and is forgotten with its tokens (calling
   * it off would use up the relay's limit). The same address with new keys, as WebKit can hand it out: the phone can't read what waited, so
   * it is called off, to be sent anew. @param {State} st @param {Record<string, string>} tokens @param {Sub} sub
   */
  async #fits(st, tokens, sub) {
    const made = await digest(toBase64Url(sub.p256dh));
    if (sub.endpoint !== st.endpoint) {
      st.endpoint = sub.endpoint;
      st.hello = null;
      st.items = {};
      for (const id of Object.keys(tokens)) delete tokens[id];
    } else if (st.made && st.made !== made) this.#moveAll(st);
    st.made = made;
  }

  /**
   * What should wait at the relay now: the nearest reminders within reach, as many as the held copies leave
   * room for. null: live mode hasn't loaded. @param {Set<string>} held filled with the copies that stay @param {Record<string, Item>} items
   */
  async #wanted(held, items) {
    /** @type {Map<string, string>} */
    let waiting = new Map();
    const list = await this.live.reminders({ waiting: new Set(Object.values(items).map((i) => i.scope)), held: (says) => { waiting = says; } });
    if (!list) return null;
    for (const [key, says] of waiting) {
      const item = items[key];
      if (!item) continue;
      const hash = await this.#hash(says);
      if (item.says === hash) held.add(key);
    }
    const now = this.clock.now();
    const room = MAX_WAITING - Object.entries(items).filter(([key, item]) => stays(key, item, held, now)).length;
    /** @type {Map<string, Want>} */
    const out = new Map();
    /** @type {Map<string, string>} */
    const titles = new Map();
    for (const m of list) {
      const sendAt = m.due + GRACE_MS;
      // About to be said on screen, or too far; one annai won't say itself still goes while its time is ahead.
      if ((m.here !== false ? sendAt <= now + 5000 : sendAt <= now) || sendAt > now + AHEAD_MS) continue;
      if (out.size >= room) break;
      const title = await this.#title(m.scope, titles);
      // The user's words, as annai's own card says them (live.js shown): a plan reminder's in the screens' language, Shiori's as plain words.
      const body = String(m.shown ?? m.text).slice(0, 500);
      const says = m.says && (await this.#hash(m.says));
      out.set(m.key, { m, sendAt, title, body, hash: await this.#hash(`${title}\n${body}`), says });
    }
    // A small change leaves a wanted copy where it is, and it still says what its plan says. Last: a failed title read decides nothing.
    for (const [key, w] of out) if (items[key]) items[key].says = w.says;
    return out;
  }

  /** @param {string} text */
  async #hash(text) {
    const had = this.#hashes.get(text);
    if (had) return had;
    if (this.#hashes.size > 1000) this.#hashes.clear();
    const h = await digest(text);
    this.#hashes.set(text, h);
    return h;
  }

  /** A notification's title: the trip's name, or "Reminder". @param {string} scope @param {Map<string, string>} cache */
  async #title(scope, cache) {
    if (scope === ME) return t`Reminder`;
    const had = cache.get(scope);
    if (had !== undefined) return had;
    const rec = await this.store.tx(['scopes'], 'readonly', (x) => x.getScope(scope));
    const title = String(rec?.title ?? t`Reminder`).slice(0, 120);
    cache.set(scope, title);
    return title;
  }

  /** Moves a reminder from the relay's list to the calls-off. @param {State} st @param {string} key */
  #offLater(st, key) {
    const item = st.items[key];
    if (!item) return;
    delete st.items[key];
    st.cancels.push({ id: item.id, relay: st.relay, sendAt: item.sendAt });
  }

  /** Every reminder at the relay is to be called off. @param {State} st */
  #moveAll(st) {
    for (const item of Object.values(st.items)) st.cancels.push({ id: item.id, relay: st.relay, sendAt: item.sendAt });
    st.items = {};
  }

  /**
   * Calls off what waits to be, before anything is sent. A failure never holds up the sends: it stays queued and is tried again, and a
   * relay that failed isn't asked again this time. Once its reminder's time is long past, a cancel goes without a request: it was sent,
   * or never will be. But the phone never showed it, so while notifications are on, the relay in use is asked about one: its "unconfirmed"
   * can mean that the push service has dropped this phone. @param {State} st @param {Record<string, string>} tokens
   * @returns {Promise<{ n: number, failed: { relay: string, error: RelayError, count: number } | null }>}
   */
  async #callOff(st, tokens) {
    const now = this.clock.now();
    let n = 0;
    let asked = false;
    /** @type {Map<string, RelayError>} */
    const down = new Map();
    /** @type {Cancel[]} */
    const keep = [];
    const past = (/** @type {Cancel} */ c) => c.sendAt + LONG_SENT_MS < now;
    // What may still come goes first, the soonest before the others: a lost request about one long past never holds it up.
    st.cancels.sort((a, b) => Number(past(a)) - Number(past(b)) || a.sendAt - b.sendAt);
    for (const c of st.cancels) {
      const token = tokens[c.id];
      const base = relayAddress(c.relay);
      const inUse = st.on && c.relay === st.relay;
      if (!token || !base || (past(c) && (asked || !inUse))) {
        delete tokens[c.id];
        continue;
      }
      if (down.has(c.relay)) {
        keep.push(c);
        continue;
      }
      try {
        const said = await this.#client(base).cancel(c.id, token);
        if (inUse && said === 'unconfirmed') this.#greetAgain(st);
        asked ||= inUse;
        n++;
        delete tokens[c.id];
      } catch (e) {
        if (!(e instanceof RelayError)) throw e;
        down.set(c.relay, e);
        keep.push(c);
      }
    }
    st.cancels = keep;
    if (!down.size) return { n, failed: null };
    const relay = down.has(st.relay) ? st.relay : [...down.keys()][0];
    return { n, failed: { relay, error: /** @type {RelayError} */ (down.get(relay)), count: keep.filter((c) => c.relay === relay).length } };
  }

  /**
   * What a cancel that failed means for the user: at this relay, its own words; at an old one, that
   * the new relay works meanwhile. @param {State} st @param {{ relay: string, error: RelayError, count: number }} f
   */
  #offFailure(st, f) {
    if (f.relay === st.relay) return f.error;
    const host = new URL(f.relay).host;
    return new RelayError({ code: 'relay', why: 'old', host, count: f.count, message: /* en */ `${f.count} at the old relay, ${host}, couldn't be called off yet: ${f.error.message}` });
  }

  /**
   * Sends reminders, nearest first. Each id and token is written down before it is sent.
   * A change in live mode meanwhile stops this, so the next sync calls off first.
   * @param {State} st @param {Record<string, string>} tokens @param {Sub} sub @param {Want[]} list
   */
  async #send(st, tokens, sub, list) {
    if (!greeted(st, sub)) {
      // Written down before it is sent: a phone that can't write says nothing, else each try would greet it again. One that didn't go is
      // unwritten (#sync saves that); a page closed before it went is met by the relay's "unconfirmed" (#trouble).
      st.hello = { endpoint: sub.endpoint, relay: st.relay, at: this.clock.now() };
      await this.#save(st, tokens).then(() => this.#hello(st, sub, helloAgain())).catch((e) => { st.hello = null; throw e; });
    }
    const name = await subscriptionName(sub.endpoint);
    for (const w of list) {
      // One written down whose token never was (annai closed between #save's two writes) was never sent: it gets a new id and token.
      if (w.reuse && tokens[st.items[w.m.key].id]) continue;
      const id = `${name}.${random(16)}`;
      tokens[id] = random(32);
      st.items[w.m.key] = { id, due: w.m.due, sendAt: w.sendAt, hash: w.hash, scope: w.m.scope, says: w.says, sending: true };
    }
    await this.#save(st, tokens);
    const client = this.#client(st.relay);
    let n = 0;
    for (const w of list) {
      if (this.#dirty) break;
      const item = st.items[w.m.key];
      if (!item?.sending || !st.key) continue;
      try {
        await client.schedule({ endpoint: sub.endpoint, key: st.key, id: item.id.slice(item.id.indexOf('.') + 1), token: tokens[item.id], sendAt: item.sendAt, ttl: TTL_S, payload: await this.#seal(sub, w) });
        delete item.sending;
        n++;
      } catch (e) {
        if (!(e instanceof RelayError) || e.code !== 'refused') throw e;
        // This one, for good: noted, and the others go on.
        delete st.items[w.m.key];
        delete tokens[item.id];
        st.problem = { message: await withoutSecrets(this.store, e.message), said: e.said, at: this.clock.now(), needsYou: false };
      }
    }
    return n;
  }

  /** A reminder as the service worker reads it, padded to one size. @param {Sub} sub @param {Want} w */
  async #seal(sub, w) {
    let body = w.body;
    for (;;) {
      // A "coming up" item goes with its start and its words apart: sw.js says the minutes left when it shows it.
      const bytes = utf8(JSON.stringify({ v: 1, key: w.m.key, title: w.title, body, at: w.m.due, scope: w.m.scope, watch: w.m.watch, start: w.m.start, what: w.m.what }));
      if (bytes.length < PAD || !body) return encryptPush(sub, bytes, { pad: PAD });
      body = body.slice(0, -20);
    }
  }

  /**
   * The relay knows of no notification that got through to this phone: greet it again, which its push service answers, then send all that
   * waits anew, each under the id it has. Not within a minute of the last greeting, which may still be on its way.
   * @param {State} st @returns {boolean} whether it will be
   */
  #greetAgain(st) {
    if (!st.hello || this.clock.now() - st.hello.at <= MIN) return false;
    st.hello = null;
    for (const item of Object.values(st.items)) item.sending = true;
    this.#dirty = true; // #sync asks for the next after its save: a phone too full to write keeps its slow retry
    return true;
  }

  /**
   * The notification that confirms a subscription at the relay, sent at once. Its time is a minute back, for a phone whose clock is a little
   * fast: only one due by the relay's own clock is answered with what the push service said. @param {State} st @param {Sub} sub @param {string} words
   */
  async #hello(st, sub, words) {
    if (!st.key) return;
    const rand = random(16);
    const payload = await encryptPush(sub, utf8(JSON.stringify({ v: 1, key: `hello|${rand}`, title: /* en */ 'annai', body: words, test: true })), { pad: PAD });
    await this.#client(st.relay).schedule({ endpoint: sub.endpoint, key: st.key, id: rand, token: random(32), sendAt: this.clock.now() - MIN, ttl: 600, payload });
    st.hello = { endpoint: sub.endpoint, relay: st.relay, at: this.clock.now() };
  }

  /**
   * What a failure means: a new relay key or a gone subscription, subscribe again, at most once a minute (refused again sooner, it is waited
   * out as a passing one); passing, try again later with growing waits; otherwise, note it for the user.
   * @param {State} st @param {RelayError} e
   */
  async #trouble(st, e) {
    const now = this.clock.now();
    const renew = e.code === 'key' || e.code === 'gone';
    const early = renew && now - this.#renewedAt < MIN;
    if (renew && !early) {
      try {
        const key = e.code === 'key' ? await this.#client(st.relay).vapid() : st.key;
        if (!key) throw e;
        this.#renewedAt = now;
        await this.source.unsubscribe().catch(() => {});
        this.#moveAll(st); // a relay that said so holds nothing that can arrive: all goes anew, also where no new one can be made just now
        st.hello = null;
        st.key = key; // the old one is of no use now: a try after a subscribe that failed subscribes with this one
        await this.#subscribe(key);
        this.#soon(); // it finds the new one, and sends all of it
        return;
      } catch (again) {
        e = /** @type {RelayError} */ (again);
      }
    }
    // The "notifications are on" never arrived, or the relay has forgotten this phone.
    if (e.code === 'unconfirmed' && this.#greetAgain(st)) return;
    const message = await withoutSecrets(this.store, e.message);
    if (e.passing || early) {
      // In the background, there is nothing for the user to do; one at an old relay says it keeps trying itself.
      st.problem = { message, said: e.said, at: now, needsYou: false, ...(e.said.why === 'old' ? {} : { again: true }) };
      // With the push service not reached the phone has no subscription, so nothing reaches a closed annai: whoever closes it now has to know. Two short lines,
      // or a phone 390 px wide shows the title alone (notices.js, fit); the reason is on the Notifications screen.
      if (e.said.why === 'push') this.#warn('push', sentences(t`Reminders reach you only while annai is open.`, t`annai tries again by itself.`));
      // A Retry-After is whole seconds: under one, it is read as one.
      const wait = e.retryAfter ? Math.max(1, e.retryAfter) * 1000 : Math.min(30 * MIN, MIN * 2 ** this.#retries);
      this.#retries++;
      // The retry is the next sync: a sooner one already waiting would only fail again.
      if (this.#soonTimer !== null) this.clock.clear(this.#soonTimer);
      this.#soonTimer = null;
      this.#retryTimer = this.clock.set(() => {
        this.#retryTimer = null;
        this.sync().catch((x) => console.warn(/* en */ 'push: a sync failed', x));
      }, wait);
      return;
    }
    st.problem = { message, said: e.said, at: now, needsYou: e.code !== 'full' };
    if (e.said.why === 'off') this.#warn('off', e.shown); // the phone refused the subscription made for a new key: said in this pass
  }

  /** @param {string} base */
  #client(base) {
    return relayClient({ base, fetch: this.fetch });
  }

  /**
   * A sync soon: half a second after a reminder came, changed or went (urgent ones also stop a sync
   * that is sending), 30 seconds after a time may have moved. @param {'calm' | 'prompt' | 'urgent'} [level]
   */
  #soon(level = 'prompt') {
    if (level === 'urgent') this.#dirty = true;
    // A retry waits its turn: calm news doesn't cut its growing wait short.
    if (level === 'calm' && this.#retryTimer !== null) return;
    const wait = level === 'calm' ? CALM_MS : SOON_MS;
    const at = this.clock.now() + wait;
    if (this.#soonTimer !== null) {
      if (this.#soonAt <= at) return;
      this.clock.clear(this.#soonTimer);
    }
    this.#soonAt = at;
    this.#soonTimer = this.clock.set(() => {
      this.#soonTimer = null;
      this.sync().catch((e) => console.warn(/* en */ 'push: a sync failed', e));
    }, wait);
  }

  #tell() {
    for (const fn of this.#listeners) {
      try {
        fn();
      } catch (e) {
        console.warn(/* en */ 'a push listener failed', e);
      }
    }
  }

  /** One piece of work after another; its result or error is the caller's. @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  #run(fn) {
    const job = this.#turn.then(fn);
    this.#turn = job.catch(() => {});
    return job;
  }

  /** @returns {Promise<State>} */
  async #read() {
    await ensureDeviceScope(this.store, this.clock.now());
    const kept = await this.ws.readJSON(SYS_DEVICE, FILE).catch(notJSON); // a failed read says nothing of the file: it stops the sync
    const st = stateOf(kept);
    this.#lastState = JSON.stringify(kept ?? st); // what the file really holds: a field annai no longer keeps goes at the next save
    return st;
  }

  /** @returns {Promise<Record<string, string>>} */
  async #readTokens() {
    const v = await this.store.tx(['secrets'], 'readonly', (t) => t.getSecret(TOKENS));
    /** @type {Record<string, string>} */
    const out = {};
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (typeof x === 'string') out[k] = x;
    this.#lastTokens = JSON.stringify(out);
    return out;
  }

  /** Writes what changed: the state file, and the tokens' secret. @param {State} st @param {Record<string, string>} tokens */
  async #save(st, tokens) {
    const text = JSON.stringify(st);
    if (text !== this.#lastState) {
      await this.ws.write(SYS_DEVICE, FILE, st, { author: 'system' });
      // Kept without history, as a package's files are: an old version would keep ids, times and a removed trip's id (spec §4.9).
      await forget(this.store, SYS_DEVICE, { history: (p) => p === FILE });
      this.#lastState = text;
    }
    const t = JSON.stringify(tokens);
    if (t !== this.#lastTokens) {
      await this.store.tx(['secrets'], 'readwrite', (x) => (Object.keys(tokens).length ? x.putSecret(TOKENS, { ...tokens }) : x.deleteSecret(TOKENS)));
      this.#lastTokens = t;
    }
  }
}

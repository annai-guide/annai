import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { setWords } from '../../src/core/l10n.js';
import { pushWords } from '../../src/core/push/mirror.js';
import { liveKit, iso, at, LA } from './live-kit.js';
import { pushKit, RELAY } from './push-kit.js';
import { ME, SYS_DEVICE, removeTrip } from '../../src/core/scopes.js';

const root = new URL('../../', import.meta.url);

/**
 * annai's database as the service worker reads it, holding these files of sys:device and these log entries, or none at all.
 * @param {Record<string, string> | null} files
 * @param {any[] | null} log its entries, read through the index by scope, type and number; null: a database from before that index
 * @param {{ walked: number }} count the entries a cursor gave
 */
function fakeIndexedDB(files, log = [], count = { walked: 0 }) {
  const later = (/** @type {() => void} */ f) => setTimeout(f, 0);
  return {
    open: () => {
      /** @type {any} */
      const r = {};
      later(() => {
        if (!files) {
          r.transaction = { abort: () => {} };
          r.onupgradeneeded?.();
          r.error = new DOMException('no database', 'AbortError');
          r.onerror?.();
          return;
        }
        r.result = {
          close: () => {},
          transaction: (/** @type {any} */ names) => {
            /** @type {any} */
            const t = {};
            let open = 0;
            const done = () => { if (--open === 0) later(() => t.oncomplete?.()); };
            t.objectStore = (/** @type {string} */ store) => { if (![names].flat().includes(store)) throw new DOMException('Not in this transaction.', 'NotFoundError'); return ({
              get: (/** @type {any} */ key) => {
                /** @type {any} */
                const q = {};
                open++;
                later(() => {
                  if (store === 'files') q.result = key[0] === 'sys:device' && key[1] in files ? { hash: key[1], type: 'application/json' } : undefined;
                  else q.result = key in files ? { data: new TextEncoder().encode(files[key]).buffer } : undefined;
                  q.onsuccess?.();
                  done();
                });
                return q;
              },
              index: (/** @type {string} */ name) => {
                if (!log || store !== 'events' || name !== 'type') throw new DOMException('No index of that name.', 'NotFoundError');
                return {
                  openCursor: (/** @type {any} */ range, /** @type {string} */ direction) => {
                    const cmp = (/** @type {any[]} */ a, /** @type {any[]} */ b) => { for (let j = 0; j < Math.min(a.length, b.length); j++) if (a[j] !== b[j]) return a[j] < b[j] ? -1 : 1; return a.length - b.length; };
                    const key = (/** @type {any} */ e) => [e.scope, e.type, e.seq];
                    const rows = log.filter((e) => cmp(key(e), range.lower) >= 0 && cmp(key(e), range.upper) <= 0)
                      .sort((a, b) => (direction === 'prev' ? cmp(key(b), key(a)) : cmp(key(a), key(b))));
                    /** @type {any} */
                    const q = {};
                    if (log.some((e) => e.broken)) { later(() => { q.error = new DOMException('Connection lost.', 'UnknownError'); q.onerror?.(); }); return q; }
                    let i = 0;
                    const step = () => later(() => {
                      q.result = i < rows.length ? { value: rows[i], continue: () => { i++; step(); } } : null;
                      if (q.result) count.walked++;
                      q.onsuccess?.();
                    });
                    step();
                    return q;
                  },
                };
              },
            }); };
            return t;
          },
        };
        r.onsuccess?.();
      });
      return r;
    },
  };
}

/** The service worker in a context of its own, with a fake registration, clients and caches. there: the names of annai's notifications on the phone; null: it won't say. */
async function swKit({ windows = 0, focusFails = false, device = /** @type {Record<string, string> | null} */ (null), log = /** @type {any[] | null} */ ([]), now = Date.now, there = /** @type {string[] | null} */ ([]) } = {}) {
  const source = await readFile(new URL('sw.js', root), 'utf8');
  /** @type {Record<string, (e: any) => void>} */
  const handlers = {};
  /** @type {any[]} */
  const shown = [];
  /** @type {[string, number][]} each closed, and how many the worker had shown by then */
  const closed = [];
  /** @type {any[]} */
  const subscribed = [];
  /** @type {string[]} */
  const opened = [];
  /** @type {Map<string, string>} */
  const inbox = new Map();
  /** @type {any[]} */
  const posted = [];
  let focused = 0;
  const clients = Array.from({ length: windows }, () => ({
    url: 'https://annai.guide/#/now',
    focus: async () => {
      if (focusFails) throw new DOMException('Not allowed to focus a window.', 'InvalidAccessError');
      focused++;
    },
    postMessage: (/** @type {any} */ m) => posted.push(m),
  }));
  const self = {
    location: new URL('https://annai.guide/sw.js'),
    addEventListener: (/** @type {string} */ type, /** @type {any} */ fn) => { handlers[type] = fn; },
    registration: {
      showNotification: async (/** @type {string} */ title, /** @type {any} */ o) => { shown.push({ title, ...o }); },
      getNotifications: async (/** @type {{ tag?: string }} */ { tag } = {}) => {
        if (!there) throw new DOMException('Not now.', 'AbortError');
        return there.filter((x) => !tag || x === tag).map((x) => ({ tag: x, close: () => { closed.push([x, shown.length]); } }));
      },
      pushManager: { subscribe: async (/** @type {any} */ o) => { subscribed.push(o); return {}; } },
    },
    clients: { matchAll: async () => clients, openWindow: async (/** @type {string} */ u) => { opened.push(u); return null; } },
  };
  const caches = {
    open: async (/** @type {string} */ name) => ({
      put: async (/** @type {string} */ key, /** @type {Response} */ res) => { inbox.set(`${name} ${key}`, await res.text()); },
    }),
  };
  const count = { walked: 0 };
  class At extends Date { static now() { return now(); } }
  const IDBKeyRange = { bound: (/** @type {any[]} */ lower, /** @type {any[]} */ upper) => ({ lower, upper }) };
  vm.runInNewContext(source, { self, caches, Request, Response, URL, console, indexedDB: fakeIndexedDB(device, log, count), IDBKeyRange, Date: At, TextDecoder, DOMException });
  /** @param {string} type @param {any} ev */
  const fire = async (type, ev) => {
    /** @type {Promise<unknown> | undefined} */
    let done;
    handlers[type]({ ...ev, waitUntil: (/** @type {Promise<unknown>} */ p) => { done = p; } });
    await done;
  };
  const news = () => [...inbox].filter(([k]) => k.startsWith('annai-push /push-news/')).map(([, v]) => JSON.parse(v));
  return { fire, shown, closed, subscribed, opened, news, posted, count, focused: () => focused };
}

/** The worker on this kit's phone as it is now: its database holds the kit's /push.json and its logs, and its clock is the kit's. @param {any} k */
async function onPhone(k) {
  const log = (await k.store.tx(['scopes', 'files', 'events'], 'readonly', async (/** @type {any} */ t) => Promise.all((await t.scopesWithData()).map((/** @type {any} */ id) => t.listEvents(id))))).flat();
  return swKit({ device: { '/push.json': await k.ws.readText(SYS_DEVICE, '/push.json') }, log, now: () => k.clock.now() });
}

/** Whether the worker shows this copy quietly, as one annai said already: shown either way, and annai hears which. @param {any} k @param {any} copy */
async function quiet(k, copy) {
  const sw = await onPhone(k);
  await sw.fire('push', { data: { json: () => copy } });
  assert.equal(sw.shown.length, 1, 'shown, as every push must be (Safari takes the subscription away otherwise)');
  const [news] = sw.news();
  assert.equal(news.stale === true, sw.shown[0].silent === true, 'annai hears of a stale one');
  return sw.shown[0].silent === true;
}

/** The relay's copies of what now waits to be said, as the mirror seals them (the worker reads their key and conversation). @param {any} k */
const copies = async (k) => (await k.live.reminders()).map((/** @type {any} */ r) => ({ v: 1, key: r.key, scope: r.scope, watch: r.watch, title: 'Big Sur', body: r.text, at: r.due }));

const REMINDER = { v: 1, key: 'trip-1|w-1', title: 'Big Sur', body: 'Tea time.', at: 1764266400000, scope: 'trip-1', watch: 'w-1' };

test("a push shows its reminder as a notification, and annai hears of it (spec §3: push → notification)", async () => {
  const k = await swKit({ windows: 1 });
  await k.fire('push', { data: { json: () => REMINDER } });
  assert.equal(k.shown.length, 1);
  const [n] = k.shown;
  assert.equal(n.title, 'Big Sur');
  assert.equal(n.body, 'Tea time.');
  assert.equal(n.tag, 'trip-1|w-1');
  assert.deepEqual({ ...n.data }, { key: 'trip-1|w-1', scope: 'trip-1', watch: 'w-1', at: 1764266400000 });
  assert.equal(n.icon, '/assets/icons/icon-192.png');
  const [news] = k.news();
  assert.equal(news.kind, 'shown');
  assert.equal(news.key, 'trip-1|w-1');
  assert.ok(Number.isFinite(news.t));
  assert.deepEqual(k.posted.map((m) => ({ ...m })), [{ type: 'annai.push', kind: 'shown' }]);
});

test('a push it cannot read still shows a notification: Safari takes the subscription away after a few that show none', async () => {
  for (const data of [null, { json: () => { throw new SyntaxError('not JSON'); } }, { json: () => ({ v: 1 }) }, { json: () => 'text' }]) {
    const k = await swKit();
    await k.fire('push', { data });
    assert.equal(k.shown.length, 1);
    assert.equal(k.shown[0].title, 'annai');
    assert.equal(k.shown[0].body, 'annai has a reminder for you. Open annai to see it.');
  }
  // In the screens' language, as the page wrote it in /push.json (localization L5f).
  const ja = await swKit({ device: { '/push.json': JSON.stringify({ on: true, words: { ...WORDS_JA } }) } });
  await ja.fire('push', { data: null });
  assert.equal(ja.shown[0].body, 'annai からリマインダーがあります。annai を開いて見てください。');
});

test("tapping it opens annai, after writing the tap down, so a launch that ignores the URL still catches up (spec §11.6)", async () => {
  const none = await swKit();
  let closed = 0;
  const notification = { title: 'Big Sur', body: 'Tea time.', data: { key: 'trip-1|w-1', scope: 'trip-1', watch: 'w-1', at: 1 }, close: () => { closed++; } };
  await none.fire('notificationclick', { notification });
  assert.equal(closed, 1);
  assert.deepEqual(none.opened, ['/#/trip/trip-1/talk']);
  const [news] = none.news();
  assert.deepEqual({ kind: news.kind, key: news.key, scope: news.scope, watch: news.watch, title: news.title, body: news.body }, { kind: 'opened', key: 'trip-1|w-1', scope: 'trip-1', watch: 'w-1', title: 'Big Sur', body: 'Tea time.' });
  const open = await swKit({ windows: 1 });
  await open.fire('notificationclick', { notification: { ...notification, close: () => {} } });
  assert.deepEqual(open.opened, [], 'an open annai is brought forward instead');
  assert.equal(open.focused(), 1);
  assert.deepEqual(open.posted.filter((m) => m.type === 'annai.push').map((m) => m.kind), ['opened']);
});

test('a renewed subscription: subscribed again with the old key, and annai sends everything again at its next start', async () => {
  const k = await swKit();
  const key = new Uint8Array([4, 1, 2]);
  await k.fire('pushsubscriptionchange', { oldSubscription: { options: { applicationServerKey: key } }, newSubscription: null });
  assert.equal(k.subscribed.length, 1);
  assert.equal(k.subscribed[0].userVisibleOnly, true);
  assert.equal(k.subscribed[0].applicationServerKey, key);
  assert.equal(k.news()[0].kind, 'changed');
  const given = await swKit();
  await given.fire('pushsubscriptionchange', { oldSubscription: { options: { applicationServerKey: key } }, newSubscription: {} });
  assert.equal(given.subscribed.length, 0, 'the browser made the new one itself');
  assert.equal(given.news()[0].kind, 'changed');
});

test("an open annai that can't be brought forward (focus refused): annai is opened instead, so the tap always leads somewhere", async () => {
  const k = await swKit({ windows: 1, focusFails: true });
  await k.fire('notificationclick', { notification: { title: 'Big Sur', body: 'Tea time.', data: { key: 'trip-1|w-1', scope: 'trip-1', watch: 'w-1', at: 1 }, close: () => {} } });
  assert.deepEqual(k.opened, ['/#/trip/trip-1/talk']);
});

// Timeline stage 3: a notification opens its conversation. The scope comes from the payload, so only a trip's strict id is used.
/** A tap on a reminder of scope. @param {unknown} scope */
const tapOf = (scope) => ({ notification: { title: 'Big Sur', body: 'Tea time.', data: { key: 'k|w-1', scope, watch: 'w-1', at: 1 }, close: () => {} } });

test('a tap with an open window focuses it and posts the scope', async () => {
  const k = await swKit({ windows: 1 });
  await k.fire('notificationclick', tapOf('trip-abc1'));
  assert.equal(k.focused(), 1);
  assert.deepEqual(k.opened, []);
  assert.deepEqual(k.posted.filter((m) => m.type === 'annai.open').map((m) => ({ ...m })), [{ type: 'annai.open', scope: 'trip-abc1' }]);
});

test('a tap with none open opens that conversation', async () => {
  const k = await swKit();
  await k.fire('notificationclick', tapOf('trip-abc1'));
  assert.deepEqual(k.opened, ['/#/trip/trip-abc1/talk']);
});

for (const scope of ['me', 'sys:waiting', 'trip-../x', 'TRIP-A', 'trip-', 'trip-a/../..', 'trip-a?x=1', 'trip-a#/settings', '', undefined, 7, null]) {
  test(`${String(scope)} opens home, and posts nothing`, async () => {
    const none = await swKit();
    await none.fire('notificationclick', tapOf(scope));
    assert.deepEqual(none.opened, ['/#/trips']);
    const open = await swKit({ windows: 1 });
    await open.fire('notificationclick', tapOf(scope));
    assert.equal(open.focused(), 1);
    assert.deepEqual(open.opened, []);
    assert.deepEqual(open.posted.filter((m) => m.type === 'annai.open'), []);
  });
}

test('a tap with no data at all opens home', async () => {
  const k = await swKit();
  await k.fire('notificationclick', { notification: { title: 'annai', body: 'x', close: () => {} } });
  assert.deepEqual(k.opened, ['/#/trips']);
});

test('the tap is written down first, as today', async () => {
  const k = await swKit({ windows: 1 });
  await k.fire('notificationclick', tapOf('trip-abc1'));
  assert.deepEqual(k.posted.map((m) => m.type), ['annai.push', 'annai.open']);
  assert.equal(k.news()[0].kind, 'opened');
});

// The emulator pass (m6 #11): a "coming up" push held by the phone came 4 minutes late, still saying "In 15 min". The minutes are
// counted from the start it carries, and said in the words the page wrote in /push.json, never matched in the English (localization L5f).
const WORDS_EN = { lang: 'en', fallback: 'annai has a reminder for you. Open annai to see it.', soon: 'In {0} min: {1}.', now: 'Now: {1}.', ago: 'Started {0} min ago: {1}.' };
const WORDS_JA = { lang: 'ja', fallback: 'annai からリマインダーがあります。annai を開いて見てください。', soon: 'あと{0}分：{1}。', now: '今：{1}。', ago: '{0}分前に始まりました：{1}。' };
test('a "coming up" reminder says the minutes left when it shows, counted from the start it carries, in the screens\' words', async () => {
  const k = await swKit({ device: { '/push.json': JSON.stringify({ on: true, words: WORDS_EN }) } });
  const start = Date.now() + 11 * 60_000 + 20_000;
  const coming = { ...REMINDER, key: 'trip-1|plan:call:coming-up|1', watch: 'plan:call:coming-up', body: 'In 15 min: Call home at 05:35.', start, what: 'Call home at 05:35' };
  await k.fire('push', { data: { json: () => coming } });
  assert.equal(k.shown[0].body, 'In 11 min: Call home at 05:35.');
  await k.fire('push', { data: { json: () => ({ ...coming, start: Date.now() + 20_000 }) } });
  assert.equal(k.shown[1].body, 'Now: Call home at 05:35.');
  await k.fire('push', { data: { json: () => ({ ...coming, start: Date.now() - 9 * 60_000 }) } });
  assert.equal(k.shown[2].body, 'Started 9 min ago: Call home at 05:35.');
  // Without a start, or without its item apart, the words stay as they came; an item's "$&" is its own text.
  await k.fire('push', { data: { json: () => ({ ...coming, start: undefined }) } });
  assert.equal(k.shown[3].body, 'In 15 min: Call home at 05:35.');
  await k.fire('push', { data: { json: () => ({ ...REMINDER, start }) } });
  assert.equal(k.shown[4].body, 'Tea time.');
  await k.fire('push', { data: { json: () => ({ ...coming, what: 'Tea $& cake' }) } });
  assert.equal(k.shown[5].body, 'In 11 min: Tea $& cake.');
  // Japanese screens: Japanese words around the item; a page that wrote no words yet: the words as they came.
  const ja = await swKit({ device: { '/push.json': JSON.stringify({ on: true, words: WORDS_JA }) } });
  await ja.fire('push', { data: { json: () => coming } });
  assert.equal(ja.shown[0].body, 'あと11分：Call home at 05:35。');
  const none = await swKit({ device: { '/push.json': JSON.stringify({ on: true }) } });
  await none.fire('push', { data: { json: () => coming } });
  assert.equal(none.shown[0].body, 'In 15 min: Call home at 05:35.');
});

// The emulator pass: a reminder annai had already given in its catch-up, held back by the phone, popped up 6 minutes later. Said on screen, its entry in the
// conversation's log says so (live.js #made: `said`, the key the relay's copy carries), and nothing else does: the worker reads the log.
const TEA = { title: 'Tea at the inn', fixed: true, start: { at: iso('16:00'), tz: LA } };

test("what annai said itself, the log says, and the relay's copy of it comes quietly: a watch's, a plan item's own and one in \"me\"; one still to come sounds", async () => {
  const k = await pushKit({ plan: { tea: TEA }, live: false });
  try {
    await k.mirror.turnOn(RELAY);
    const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    const mine = await k.live.setWatch(ME, { when: { type: 'time', at: iso('10:01') }, fallback: 'Call home.' });
    await k.flush();
    const all = await copies(k);
    const of = (/** @type {string} */ id) => all.find((/** @type {any} */ c) => c.watch === id);
    await k.to(at('10:01'));
    await k.flush();
    for (const id of [w.id, mine.id]) assert.equal(await quiet(k, of(id)), true, id);
    assert.equal(await quiet(k, of('plan:tea:coming-up')), false, 'still to come');
    await k.to(at('15:45'));
    await k.flush();
    assert.equal(await quiet(k, of('plan:tea:coming-up')), true, "the plan item's own");
  } finally {
    await k.stop();
  }
});

// A weak signal: a request hangs for as long as the link does, and every sync behind it waits, the call-off of what annai says meanwhile too. The relay sends it.
for (const [hung, way, method] of /** @type {const} */ ([["the call-off of the reminder before", 'hold', 'DELETE'], ['the sending of another reminder', 'gate', 'POST']])) {
  test(`a reminder annai says while a request to the relay hangs (${hung}): the relay sends its copy, and it comes quietly`, async () => {
    const k = await pushKit({ live: false });
    let open = () => {};
    try {
      await k.mirror.turnOn(RELAY);
      await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
      const v = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:01') }, fallback: 'Walk.' });
      await k.flush();
      k.net[way] = new Promise((r) => { open = () => r(undefined); });
      const from = k.net.calls.length;
      if (way === 'gate') {
        await k.to(at('09:59'));
        await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('12:00') }, fallback: 'Lunch.' });
        await k.to(at('09:59') + 600);
      } else await k.to(at('10:00') + 600);
      for (let i = 0; i < 200 && k.net.calls.length === from; i++) await new Promise((r) => { setTimeout(r, 5); });
      assert.equal(k.net.calls.at(-1)?.method, method, 'the request that hangs');
      const asked = k.net.calls.length;
      await k.deliver(at('10:01') + 31_000); // the relay sends what it still holds
      assert.equal(k.agent.wakes.length, 2, 'annai says both');
      assert.equal(k.net.calls.length, asked, 'and no request after the one that hangs');
      const copy = k.pushed().find((/** @type {any} */ p) => p.key === `${k.trip}|${v.id}`);
      assert.ok(copy, 'the relay sent it');
      assert.equal(await quiet(k, copy), true);
    } finally {
      open();
      await k.stop();
    }
  });
}

test("a reminder annai says with no connection: the relay's copy, which can't be called off, comes quietly when the signal returns, not as a second reminder (sound-start 14.1)", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    k.net.online = false;
    k.net.offline = true;
    k.sensors.online(false);
    await k.to(at('10:00'));
    await k.settle();
    const asked = k.net.calls.length;
    await k.deliver(at('10:00') + 31_000);
    assert.equal(k.net.calls.length, asked, 'no request: nothing could call it off');
    assert.equal(await quiet(k, k.pushed().at(-1)), true);
  } finally {
    await k.stop();
  }
});

test('a start with no signal, the reminder\'s time gone by: the catch-up says it, and the copy the relay sent meanwhile comes quietly', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    await k.to(at('09:59'));
    k.mirror.dispose(); // annai closed
    k.live.dispose();
    k.net.online = false;
    k.net.offline = true;
    await k.deliver(at('10:20')); // the relay sends at 10:00:30, to a phone with no signal: the push service holds it
    assert.equal(k.agent.wakes.length, 0, 'not said yet');
    await k.reopen();
    await k.settle();
    assert.equal(k.agent.wakes.at(-1)?.kind, 'catch-up');
    assert.equal(await quiet(k, k.pushed().at(-1)), true);
  } finally {
    await k.stop();
  }
});

test('one that came due while annai was out of view sounds until the catch-up has said it, and is quiet from then', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    const [copy] = await copies(k);
    k.sensors.visible(false);
    await k.settle();
    await k.to(at('10:20'));
    assert.equal(await quiet(k, copy), false, 'nobody saw it yet');
    k.sensors.visible(true);
    await k.settle();
    await k.to(at('10:21'));
    await k.settle();
    assert.equal(k.agent.wakes.at(-1)?.kind, 'catch-up');
    assert.equal(await quiet(k, copy), true);
  } finally {
    await k.stop();
  }
});

test("a removed trip's go with its log: nothing is left to clean, and nothing names it (spec §4.9)", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    const [copy] = await copies(k);
    await k.to(at('10:00'));
    await k.flush();
    assert.equal(await quiet(k, copy), true);
    k.agent.opened(null);
    await removeTrip(k.store, k.trip);
    await k.live.forget(k.trip);
    await k.flush();
    assert.equal(await quiet(k, copy), false, 'the trip and its log are gone');
    assert.equal(String(await k.ws.readText(SYS_DEVICE, '/push.json')).includes(k.trip), false);
  } finally {
    await k.stop();
  }
});

const MIN = 60_000;
/** A firing's entry as annai writes it, this long ago. @param {number} seq @param {string | undefined} said @param {number} [ago] @param {string} [scope] @param {string} [type] */
const fired = (seq, said, ago = 0, scope = 'trip-1', type = 'trigger.fired') => ({ scope, seq, type, ts: Date.now() - ago, data: { watch: 'w-1', ...(said ? { said } : {}) } });

/** Whether the worker shows REMINDER (trip-1|w-1) quietly with this log. @param {any[] | null} log */
async function quietWith(log) {
  const k = await swKit({ device: {}, log });
  await k.fire('push', { data: { json: () => REMINDER } });
  assert.equal(k.shown.length, 1);
  return k.shown[0].silent === true;
}

test("a copy is one annai said only by that very key, in its own conversation's log, within the last two hours", async () => {
  assert.equal(await quietWith([fired(1, 'trip-1|w-1')]), true);
  assert.equal(await quietWith([fired(1, 'trip-1|w-1', 119 * MIN)]), true);
  assert.equal(await quietWith([fired(1, 'trip-1|w-1'), fired(2, undefined), fired(3, 'trip-1|w-9')]), true, 'behind later ones');
  assert.equal(await quietWith([fired(1, 'trip-1|w-1', 121 * MIN)]), false, 'past it no push service still holds a copy');
  assert.equal(await quietWith([fired(1, undefined)]), false, 'said to nobody: made out of view, or before this was written');
  assert.equal(await quietWith([fired(1, 'trip-1|w-1|1764266400000'), fired(2, 'trip-1|w-10'), fired(3, 'me|w-1')]), false, 'keys that only look alike');
  assert.equal(await quietWith([fired(1, 'trip-1|w-1', 0, 'trip-2'), fired(2, 'trip-1|w-1', 0, 'me')]), false, "another conversation's log");
  assert.equal(await quietWith([fired(1, 'trip-1|w-1', 0, 'trip-1', 'reminder')]), false, 'a firing says it, no other entry');
  assert.equal(await quietWith([fired(1, 'trip-1|w-1', 0, 'trip-1', 'wake')]), false, 'a type that sorts after the firings');
  assert.equal(await quietWith([]), false);
  assert.equal(await quietWith(null), false, 'a log it cannot read: the copy sounds');
  // annai's own test and "notifications are on" are never stale.
  const hello = await swKit({ device: {}, log: [fired(1, 'hello|abc', 0, 'trip-1')] });
  await hello.fire('push', { data: { json: () => ({ ...REMINDER, key: 'hello|abc', test: true }) } });
  assert.equal(hello.shown[0].silent, undefined);
});

// A reminder annai handed to the phone as it went out of view (live.js #handOver) is there under its copy's name. Safari shows two of a name side by side (WebKit's source,
// 2026-12-27), so the quiet copy has the first closed; one that sounds, and one of another name, close nothing.
test("a copy that comes quietly takes the place of the one annai's page showed; the phone shows it all the same when it won't say what is there", async () => {
  const log = [{ scope: 'trip-1', type: 'trigger.fired', seq: 1, ts: Date.now(), data: { said: REMINDER.key } }];
  const there = [REMINDER.key, 'trip-1|w-2'];
  for (const [what, o, closes] of /** @type {[string, any, any[]][]} */ ([
    ['quiet', { log, there }, [[REMINDER.key, 0]]], ['it sounds', { there }, []], ['nothing is there', { log }, []], ["the phone won't say", { log, there: null }, []],
  ])) {
    const sw = await swKit({ device: {}, ...o });
    await sw.fire('push', { data: { json: () => REMINDER } });
    assert.deepEqual(sw.closed, closes, what);
    assert.deepEqual(sw.shown.map((n) => [n.tag, n.silent === true, n.data.own === true]), [[REMINDER.key, what !== 'it sounds', what !== 'it sounds']], `${what}; own: the page closes it once the reminder is given`);
    assert.equal(sw.news()[0].own, undefined, 'the news is as it was');
  }
});

test('a log with thousands of entries is not walked: newest first, it ends at the first one older than two hours', async () => {
  const old = Array.from({ length: 5000 }, (_, i) => fired(i + 1, undefined, 30 * 24 * 60 * MIN));
  for (const [log, walked, silent] of /** @type {const} */ ([[[...old, fired(5001, 'trip-1|w-1', 5 * MIN), fired(5002, undefined, MIN)], 2, true], [[...old, fired(5001, undefined, MIN)], 2, false]])) {
    const k = await swKit({ device: {}, log: [...log] });
    await k.fire('push', { data: { json: () => REMINDER } });
    assert.equal(k.count.walked, walked);
    assert.equal(k.shown[0].silent === true, silent);
  }
});

test('under Japanese screens a "coming up" push is Japanese end to end: live mode words it from the plan\'s data, the page writes the worker its words, and the worker counts down; nothing matches English', async () => {
  setWords('ja', JSON.parse(await readFile(new URL('l10n/ja.json', root), 'utf8')));
  try {
    const k = await liveKit({ plan: { tea: { title: 'Tea at the inn', fixed: true, start: { at: iso('16:00'), tz: LA } } } });
    const r = (await k.live.reminders())?.find((x) => x.watch === 'plan:tea:coming-up');
    assert.equal(r?.shown, 'あと15分：Tea at the inn（16:00）。');
    assert.equal(r?.text, 'In 15 min: Tea at the inn at 16:00.', 'what Koe\'s view reads');
    assert.equal(r?.what, 'Tea at the inn（16:00）');
    // As the mirror sends it: the body its words, the item apart with its start.
    const push = { ...REMINDER, key: String(r?.key), watch: String(r?.watch), body: String(r?.shown), what: r?.what };
    const sw = await swKit({ device: { '/push.json': JSON.stringify({ on: true, words: pushWords() }) } });
    await sw.fire('push', { data: { json: () => ({ ...push, start: Date.now() + 11 * 60_000 + 20_000 }) } });
    await sw.fire('push', { data: { json: () => ({ ...push, start: Date.now() + 20_000 }) } });
    await sw.fire('push', { data: { json: () => ({ ...push, start: Date.now() - 9 * 60_000 }) } });
    await sw.fire('push', { data: { json: () => push } });
    assert.deepEqual(sw.shown.map((n) => n.body), ['あと11分：Tea at the inn（16:00）。', 'いまから：Tea at the inn（16:00）。', '9分前に開始：Tea at the inn（16:00）。', 'あと15分：Tea at the inn（16:00）。']);
    // The worker holds no English to match: only the words the page wrote, and the item's data.
    assert.doesNotMatch(await readFile(new URL('sw.js', root), 'utf8'), /In \\d\+ min|\^In /);
  } finally {
    setWords('en', null);
  }
});

test('a log whose read fails: shown all the same, and it sounds', { timeout: 5000 }, async () => {
  assert.equal(await quietWith([{ broken: true }]), false);
});

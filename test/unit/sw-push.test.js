import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { setWords } from '../../src/core/l10n.js';
import { pushWords } from '../../src/core/push/mirror.js';
import { liveKit, iso, LA } from './live-kit.js';

const root = new URL('../../', import.meta.url);

/**
 * annai's database as the service worker reads it, holding these files of sys:device, or none at all.
 * @param {Record<string, string> | null} files
 */
function fakeIndexedDB(files) {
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
          transaction: () => {
            /** @type {any} */
            const t = {};
            let open = 0;
            const done = () => { if (--open === 0) later(() => t.oncomplete?.()); };
            t.objectStore = (/** @type {string} */ store) => ({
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
            });
            return t;
          },
        };
        r.onsuccess?.();
      });
      return r;
    },
  };
}

/** The service worker in a context of its own, with a fake registration, clients and caches. */
async function swKit({ windows = 0, focusFails = false, device = /** @type {Record<string, string> | null} */ (null) } = {}) {
  const source = await readFile(new URL('sw.js', root), 'utf8');
  /** @type {Record<string, (e: any) => void>} */
  const handlers = {};
  /** @type {any[]} */
  const shown = [];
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
      pushManager: { subscribe: async (/** @type {any} */ o) => { subscribed.push(o); return {}; } },
    },
    clients: { matchAll: async () => clients, openWindow: async (/** @type {string} */ u) => { opened.push(u); return null; } },
  };
  const caches = {
    open: async (/** @type {string} */ name) => ({
      put: async (/** @type {string} */ key, /** @type {Response} */ res) => { inbox.set(`${name} ${key}`, await res.text()); },
    }),
  };
  vm.runInNewContext(source, { self, caches, Request, Response, URL, console, indexedDB: fakeIndexedDB(device), TextDecoder, DOMException });
  /** @param {string} type @param {any} ev */
  const fire = async (type, ev) => {
    /** @type {Promise<unknown> | undefined} */
    let done;
    handlers[type]({ ...ev, waitUntil: (/** @type {Promise<unknown>} */ p) => { done = p; } });
    await done;
  };
  const news = () => [...inbox].filter(([k]) => k.startsWith('annai-push /push-news/')).map(([, v]) => JSON.parse(v));
  return { fire, shown, subscribed, opened, news, posted, focused: () => focused };
}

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

// The emulator pass: a reminder annai had already given in its catch-up, held back by the phone, popped up 6 minutes later.
// Review R8: given means given (the file annai keeps of what it gave, /push-given.json), never a key merely no longer waiting at the relay.
test('a reminder annai already gave comes quietly, and annai hears it is stale; one it never gave shows as it came', async () => {
  const state = (/** @type {string[]} */ given, items = /** @type {string[]} */ ([])) => ({
    '/push.json': JSON.stringify({ on: true, items: Object.fromEntries(items.map((k) => [k, { id: 'x', due: 1, sendAt: 2 }])) }),
    '/push-given.json': JSON.stringify(Object.fromEntries(given.map((k) => [k, 1]))),
  });
  const stale = await swKit({ windows: 1, device: state(['trip-1|w-1']) });
  await stale.fire('push', { data: { json: () => REMINDER } });
  assert.equal(stale.shown.length, 1, 'shown, as every push must be (Safari takes the subscription away otherwise)');
  assert.equal(stale.shown[0].silent, true, 'without a sound, so it never pops up');
  assert.deepEqual(stale.news().map((n) => [n.kind, n.key, n.stale]), [['shown', 'trip-1|w-1', true]]);
  // Not given: as it came, also when it no longer waits at the relay (a sync just before its time), or annai keeps nothing yet, or can't be read.
  for (const device of [state(['trip-1|w-2']), state([], []), state([], ['trip-1|w-1']), {}, null]) {
    const k = await swKit({ device });
    await k.fire('push', { data: { json: () => REMINDER } });
    assert.equal(k.shown[0].silent, undefined, JSON.stringify(device));
    assert.equal(k.news()[0]?.stale, undefined);
  }
  // annai's own test and "notifications are on" are never stale.
  const test = await swKit({ device: state(['hello|abc']) });
  await test.fire('push', { data: { json: () => ({ ...REMINDER, key: 'hello|abc', test: true }) } });
  assert.equal(test.shown[0].silent, undefined);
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

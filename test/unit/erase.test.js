import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { El, until } from './screen-kit.js';
import { pushKit, RELAY, iso, at } from './push-kit.js';
import { eraseAll, leftWords, eraseControls } from '../../src/ui/screens/settings.js';
import { showBlocking } from '../../src/ui/shell.js';
import { browserSource } from '../../src/ui/push.js';
import { newVapidJwk } from '../../relay/src/vapid.js';

/** A reminder at 10:00 waiting at the relay, notifications on. */
async function reminded() {
  const k = await pushKit({ live: false });
  await k.mirror.turnOn(RELAY);
  await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
  await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('11:00') }, fallback: 'The museum closes soon.' });
  await k.flush();
  assert.equal((await k.waiting()).length, 2);
  return k;
}

for (const offline of [false, true]) {
  test(`Erase ends this phone's push subscription, ${offline ? 'with no connection too' : 'asking the relay nothing'}: no reminder shows afterwards, and the relay forgets them all at the first one refused`, async () => {
    const k = await reminded();
    try {
      const [asked, shown] = [k.net.calls.length, k.pushed().length];
      k.net.offline = offline;
      await k.mirror.erase();
      assert.equal(k.source.sub, null);
      assert.equal(k.net.calls.length, asked, 'no request: they are not called off one by one');
      k.live.dispose();
      await k.deliver(at('10:01'));
      assert.equal(k.pushed().length, shown, 'nothing came');
      assert.deepEqual(await k.waiting(), [], 'the relay forgot the one at 11:00 with the one at 10:00');
    } finally {
      await k.stop();
    }
  });
}

test('after Erase nothing subscribes again: not a sync that was under way, not one asked for later, and no card says notifications are off', async () => {
  const k = await reminded();
  try {
    /** @type {(v?: unknown) => void} */
    let go = () => {};
    const gate = new Promise((r) => { go = r; });
    const get = k.source.get;
    k.source.get = async () => { await gate; return get(); };
    const under = k.mirror.sync();
    await k.settle();
    await k.mirror.erase();
    go();
    await under;
    await k.mirror.sync();
    await k.flush(60_000);
    assert.equal(k.source.made, 1, 'the one from turning on');
    assert.equal(k.source.sub, null);
    assert.deepEqual(k.notices, []);
  } finally {
    await k.stop();
  }
});

test('an Erase that comes while a sync is subscribing anew brings no card: after the phone lost its subscription, and after the relay got a new key', async () => {
  for (const why of ['lost', 'new key']) {
    const k = await reminded();
    try {
      const subscribe = k.source.subscribe;
      let asked = 0;
      k.source.subscribe = async (key) => { asked++; await k.mirror.erase(); return subscribe(key); };
      if (why === 'lost') k.source.sub = null;
      else {
        k.env.VAPID_KEY = await newVapidJwk();
        await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('12:00') }, fallback: 'Lunch.' });
      }
      await k.mirror.sync();
      assert.equal(asked, 1, `${why}: the Erase came as annai subscribed`);
      assert.equal(k.source.sub, null, why);
      assert.deepEqual(k.notices, [], why);
    } finally {
      await k.stop();
    }
  }
});

test('after Erase nothing more goes to the relay: the rest of a sync that was sending stays, and so does what waited to be tried again', async () => {
  const k = await reminded();
  try {
    // One called off that the relay couldn't take: it waits, and is tried again by itself.
    k.net.failDeletes = true;
    const [first] = await k.live.reminders();
    await k.live.cancelWatch(k.trip, first.watch);
    await k.flush();
    // Three more, the first of them on its way as Erase comes.
    /** @type {(v?: unknown) => void} */
    let go = () => {};
    k.net.gate = new Promise((r) => { go = r; });
    for (const time of ['12:00', '13:00', '14:00']) await k.live.setWatch(k.trip, { when: { type: 'time', at: iso(time) }, fallback: `At ${time}.` });
    const sending = k.mirror.sync();
    // The sync signs and encrypts first, which takes its own time: wait for the request itself, not a count of turns.
    for (let i = 0; i < 4000 && k.net.calls.at(-1)?.method !== 'POST'; i++) await new Promise((r) => setTimeout(r, 1));
    const calls = k.net.calls.length;
    assert.equal(k.net.calls.at(-1)?.method, 'POST', 'one is on its way');
    await k.mirror.erase();
    k.net.failDeletes = false; // the relay takes calls-off again
    go();
    await sending;
    await k.mirror.sync(); // as the connection coming back asks for one
    await k.flush(10 * 60_000);
    assert.equal(k.net.calls.length, calls);
  } finally {
    await k.stop();
  }
});

test("a subscription that couldn't be ended is told to Erase, and nothing more is sent for it afterwards", async () => {
  const k = await reminded();
  try {
    k.source.unsubscribe = async () => { throw new Error('no push service'); };
    const calls = k.net.calls.length;
    await assert.rejects(k.mirror.erase(), /no push service/);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('12:00') }, fallback: 'Lunch.' });
    await k.mirror.sync();
    await k.flush(60_000);
    assert.equal(k.net.calls.length, calls);
  } finally {
    await k.stop();
  }
});

test('a subscription asked for just before Erase is let go as it comes, with nothing sent for it', async () => {
  const k = await pushKit({ live: false });
  try {
    /** @type {(v?: unknown) => void} */
    let go = () => {};
    const gate = new Promise((r) => { go = r; });
    /** @type {(v?: unknown) => void} */
    let asked = () => {};
    const asking = new Promise((r) => { asked = r; });
    const subscribe = k.source.subscribe;
    k.source.subscribe = async (key) => { asked(); await gate; return subscribe(key); };
    const on = k.mirror.turnOn(RELAY);
    await asking;
    await k.mirror.erase();
    go();
    await assert.rejects(on);
    assert.equal(k.source.sub, null);
    assert.deepEqual(k.pushed(), [], 'no "Notifications are on"');
  } finally {
    await k.stop();
  }
});

/**
 * A browser's side of Erase: its caches, annai's worker with a notification showing, its database and local storage, and annai's site.
 * @param {{ site?: () => Promise<Response>, erase?: () => Promise<unknown>, on?: boolean, forgetAll?: () => Promise<unknown>, list?: () => Promise<unknown> }} [o]
 */
function phone({ site = async () => Response.json({ build: 'abc', files: {} }), erase = async () => {}, on = true, forgetAll = async () => ({ left: 0 }), list } = {}) {
  const held = new Set(['annai-shell-0.1.0-aaa', 'annai-shell-0.1.0-bbb', 'annai-inbox', 'annai-push', 'a-plugin-of-theirs']);
  const did = { closed: 0, unregistered: 0, store: false, database: '', /** @type {string[]} */ asked: [] };
  const local = new Map([['annai.drive', '{}'], ['elsewhere', 'kept']]);
  const registration = {
    getNotifications: list ?? (async () => [{ tag: 'trip-a|w-1', close: () => { did.closed++; } }, { tag: 'annai-reminder', close: () => { did.closed++; } }]),
    unregister: async () => { did.unregistered++; return true; },
  };
  const g = /** @type {any} */ (globalThis);
  const was = { fetch: g.fetch, caches: g.caches, indexedDB: g.indexedDB, localStorage: Object.getOwnPropertyDescriptor(g, 'localStorage') };
  g.fetch = (/** @type {string} */ url) => { did.asked.push(String(url)); return site(); };
  g.caches = { keys: async () => [...held], delete: async (/** @type {string} */ n) => held.delete(n) };
  g.indexedDB = { deleteDatabase: (/** @type {string} */ name) => { const r = /** @type {any} */ ({}); queueMicrotask(() => { did.database = name; r.onsuccess(); }); return r; } };
  Object.defineProperty(g, 'localStorage', { configurable: true, value: new Proxy({}, { ownKeys: () => [...local.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }), get: () => (/** @type {string} */ k) => local.delete(k) }) });
  Object.defineProperty(g.navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => registration, getRegistrations: async () => [registration] } });
  const ctx = { push: { status: async () => ({ on }), erase }, llm: { forgetAll }, store: { close: () => { did.store = true; } } };
  return {
    ctx, held, did, local,
    done() {
      Object.assign(g, { fetch: was.fetch, caches: was.caches, indexedDB: was.indexedDB });
      if (was.localStorage) Object.defineProperty(g, 'localStorage', was.localStorage);
      else delete g.localStorage;
      delete g.navigator.serviceWorker;
    },
  };
}

test("Erase with a connection leaves nothing: every cache, the worker, the notifications showing, the database and annai's local storage go, and there is nothing to say", async () => {
  const p = phone();
  try {
    /** @type {string[]} */
    const asked = [];
    const agent = Object.fromEntries(['hush', 'leaving', 'stop', 'stopKokoro'].map((name) => [name, () => { asked.push(name); assert.equal(p.did.store, false); }]));
    const left = await eraseAll({ ...p.ctx, agent });
    assert.deepEqual(asked, ['hush', 'leaving', 'stop', 'stopKokoro'], "all of her stops first, a tap's microphone with her (the Stop's own pins: halves.test.js)");
    assert.deepEqual([...p.held], []);
    assert.deepEqual(p.did, { closed: 2, unregistered: 1, store: true, database: 'annai', asked: ['/shell.json'] });
    assert.deepEqual([...p.local.keys()], ['elsewhere']);
    assert.equal(leftWords(left), '');
  } finally {
    p.done();
  }
});

test('Erase asks the providers to delete what they keep, while the keys are still here', async () => {
  /** @type {boolean[]} */
  const asked = [];
  const p = phone();
  try {
    p.ctx.llm.forgetAll = async () => { asked.push(p.did.store); return { left: 0 }; };
    await eraseAll(p.ctx);
    assert.deepEqual(asked, [false], 'asked once, the store not closed yet');
  } finally {
    p.done();
  }
});

test('the turns a provider still keeps are said before annai starts again, counted after it was asked to delete them, while the store is open', async () => {
  /** @type {boolean[][]} */
  const counted = [];
  let asked = false;
  const p = phone();
  try {
    p.ctx.llm.forgetAll = async () => { asked = true; return { left: 0 }; };
    /** @type {any} */ (p.ctx.llm).keptCount = async () => { counted.push([asked, p.did.store]); return { turns: 2, waiting: 1, days: 55, who: ['Google'] }; };
    const left = await eraseAll(p.ctx);
    assert.deepEqual(counted, [[true, false]]);
    assert.equal(leftWords(left), 'Your trips, files, settings and keys are gone from this device. Google keeps 3 turns until they expire, up to 55 days.');
    assert.equal(leftWords({ reminders: false, kept: { turns: 0, waiting: 0, days: 0, who: [] } }), '', 'none kept: nothing to say');
  } finally {
    p.done();
  }
});

test("a worker the browser won't take away keeps none of the caches here", async () => {
  const p = phone();
  try {
    /** @type {any} */ (navigator).serviceWorker.getRegistrations = async () => { throw new Error('not now'); };
    assert.deepEqual(await eraseAll(p.ctx), { reminders: false, kept: null });
    assert.deepEqual([...p.held], []);
  } finally {
    p.done();
  }
});

for (const [what, site] of /** @type {[string, () => Promise<Response>][]} */ ([
  ['with no connection', async () => { throw new TypeError('Failed to fetch'); }],
  ["behind a Wi-Fi's sign-in page", async () => new Response('<!doctype html><title>Sign in</title>', { headers: { 'Content-Type': 'text/html' } })],
])) {
  test(`Erase ${what} takes everything of the traveller's, keeps annai's own files so that it still opens, and has nothing to say`, async () => {
    const p = phone({ site });
    try {
      const left = await eraseAll(p.ctx);
      assert.deepEqual([...p.held], ['annai-shell-0.1.0-aaa', 'annai-shell-0.1.0-bbb']);
      assert.deepEqual([p.did.unregistered, p.did.closed, p.did.store, p.did.database], [0, 2, true, 'annai']);
      assert.deepEqual(left, { reminders: false, kept: null });
      assert.equal(leftWords(left), '');
    } finally {
      p.done();
    }
  });
}

test("a push subscription that couldn't be ended is said, with how long reminders may come and how to stop them; not where notifications were never on", async () => {
  for (const on of [true, false]) {
    const p = phone({ on, erase: async () => { throw new Error('no push service'); } });
    try {
      const left = await eraseAll(p.ctx);
      assert.deepEqual(left, { reminders: on, kept: null });
      assert.equal(p.did.closed, 2, 'what shows now is closed all the same');
      assert.equal(p.did.database, 'annai');
      assert.equal(leftWords(left), on ? "Your trips, files, settings and keys are gone from this device. Reminders set before may still show here for up to 29 days: to stop them, turn off annai's notifications in this device's settings." : '');
    } finally {
      p.done();
    }
  }
});

test('Erase waits 10 seconds at most for what never answers, all of it side by side, and closes what shows all the same', async () => {
  const never = () => new Promise(() => {});
  mock.timers.enable({ apis: ['setTimeout'] });
  const p = phone({ site: /** @type {any} */ (never), erase: never });
  try {
    /** @type {any} */
    let left = null;
    eraseAll(p.ctx).then((l) => { left = l; });
    const turn = () => new Promise((r) => setImmediate(r));
    for (let i = 0; i < 5; i++) await turn();
    mock.timers.tick(9_999);
    for (let i = 0; i < 5; i++) await turn();
    assert.equal(p.did.store, false, 'still waiting');
    mock.timers.tick(1);
    for (let i = 0; i < 5; i++) await turn();
    assert.deepEqual(left, { reminders: true, kept: null });
    assert.deepEqual([p.did.closed, p.did.database], [2, 'annai']);
  } finally {
    p.done();
    mock.timers.reset();
  }
});

test("notifications that can't be listed don't hold Erase", async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const p = phone({ list: () => new Promise(() => {}) });
  try {
    let done = false;
    eraseAll(p.ctx).then(() => { done = true; });
    const turn = () => new Promise((r) => setImmediate(r));
    for (let i = 0; i < 5; i++) await turn();
    mock.timers.tick(10_000);
    for (let i = 0; i < 5; i++) await turn();
    assert.deepEqual([done, p.did.database], [true, 'annai']);
  } finally {
    p.done();
    mock.timers.reset();
  }
});

test("ending the subscription never waits for a worker that isn't there", async () => {
  const p = phone();
  try {
    /** @type {any} */ (navigator).serviceWorker.getRegistration = async () => undefined;
    /** @type {any} */ (navigator).serviceWorker.ready = new Promise(() => {});
    await browserSource().unsubscribe();
  } finally {
    p.done();
  }
});

/**
 * Settings' Erase, drawn and tapped, with annai's own blocking screen behind ctx.block and these turns kept at a provider.
 * What stands in annai's place then, and each time annai was started again. @param {number} turns
 * @param {(seen: { root: any, started: string[] }) => Promise<void>} look
 */
async function tapErase(turns, look) {
  const p = phone();
  const g = /** @type {any} */ (globalThis);
  const history = Object.getOwnPropertyDescriptor(g, 'history');
  Object.defineProperty(g, 'history', { configurable: true, value: { replaceState() {} } });
  /** @type {string[]} */
  const started = [];
  Object.assign(g.location, { pathname: '/', reload: () => started.push('reload') });
  try {
    /** @type {any} */ (p.ctx.llm).keptCount = async () => ({ turns, waiting: 0, days: 55, who: ['Google'] });
    const root = /** @type {any} */ (new El('main'));
    const store = { ...p.ctx.store, tx: async () => false }; // no trip here has a link
    const screen = eraseControls({ ...p.ctx, store, voice: { settled: async () => {} }, block: (msg) => showBlocking(root, msg) });
    screen.button('Erase now').on.click();
    await look({ root, started });
  } finally {
    if (history) Object.defineProperty(g, 'history', history);
    else delete g.history;
    delete g.location.reload;
    delete g.location.pathname;
    p.done();
  }
}

test('what a provider still keeps is said before annai starts again, and the button there starts it', () => tapErase(3, async ({ root, started }) => {
  const again = await until(() => root.button('Restart annai'));
  assert.deepEqual(root.lines, ['Your trips, files, settings and keys are gone from this device. Google keeps 3 turns until they expire, up to 55 days.']);
  assert.deepEqual(started, [], 'the words stay until the tap');
  again.on.click();
  await until(() => started.length);
  assert.deepEqual(started, ['reload']);
}));

test('with nothing left to say, annai starts again at once', () => tapErase(0, async ({ root, started }) => {
  await until(() => started.length);
  assert.deepEqual([root.children, started], [[], ['reload']]);
}));

// A reminder is given once the trip's log owes it no more (Transcript.owedReminders). What it still owes as annai goes out of view, annai's own page hands to the phone at
// that moment, as a notification with sound, under the name its copy at the relay has (spec §11.6). Everything of annai's here is the real one: live mode's engine, the push
// mirror over the relay's own code, the loop, both halves and the live session, and the page's side of notifications (src/ui/push.js) over a phone that treats a
// notification's tag and its first seconds as the two engines do (their source, read 2026-12-27). The relay's copy is delivered as sw.js takes one. Trips, places and words
// are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { agentKit, until } from './agent-kit.js';
import { liveKit, tone, soon, texts } from './koe-live-kit.js';
import { fakeSensors, at, iso, LA } from './live-kit.js';
import { relayRig, fakeSource, breakReads } from './push-kit.js';
import { Live } from '../../src/core/live/live.js';
import { PushMirror } from '../../src/core/push/mirror.js';
import { ManualClock } from '../../src/core/live/clock.js';
import { Halves } from '../../src/core/agent/halves.js';
import { selfTools } from '../../src/core/agent/self-tools.js';
import { sensors as phoneSensors } from '../../src/plugins/sensors/index.js';
import * as push from '../../src/ui/push.js';
import { createTrip, setTripStatus, SYS_DEVICE } from '../../src/core/scopes.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { setWords } from '../../src/core/l10n.js';

const TEXT = 'Leave for the ferry by 10:15';
/** TEXT as a model may write it, with a link: a notification says it in plain words. */
const LINKED = 'Leave for [the ferry](https://ferry.example/times) by 10:15';
const sleep = { name: 'sleep', input: {} };
const asleep = { toolCalls: [sleep] };
const says = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }, sleep] });
const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise(() => {});
/** Kokoro's call never answers; Koe's does. @param {any} c */
const kokoroThinks = (c) => (c.model.providerId === 'model-0' ? never() : Promise.resolve());
/** @param {boolean} on */
const hidden = (on) => { if (on) Object.defineProperty(globalThis, 'document', { configurable: true, value: { visibilityState: 'hidden' } }); else delete /** @type {any} */ (globalThis).document; };

/**
 * A phone's notifications, for the page's own side of them. chromium: a tag names one notification, and one that takes its place sounds only with `renotify`; webkit: a tag
 * replaces nothing, and none closes in its first 30 s. rings: those that sounded; there: those on the phone now; slow: showing waits for it.
 * @param {() => number} now @param {'chromium' | 'webkit'} [engine]
 */
function phone(now, engine = 'chromium') {
  /** @type {{ title: string, body: string, tag: string, data: any, silent?: boolean, at: number }[]} */
  let list = [];
  const p = {
    /** @type {any[]} */
    rings: [], there: () => list.map((n) => n.tag), slow: /** @type {Promise<unknown> | null} */ (null), worker: true, permission: 'granted',
    /** What the service worker shows, as the page does. @param {string} title @param {any} o */
    async show(title, o) {
      if (p.permission !== 'granted') throw new TypeError('No notification permission has been granted for this origin.');
      if (o.renotify && !o.tag) throw new TypeError('Notifications which set the renotify flag must specify a non-empty tag.');
      if (p.slow) await p.slow;
      const had = engine === 'chromium' && list.some((n) => n.tag === o.tag);
      if (had) list = list.filter((n) => n.tag !== o.tag);
      const n = { title, body: o.body, tag: o.tag, data: o.data, ...(o.silent ? { silent: true } : {}), at: now() };
      list.push(n);
      if (!o.silent && (!had || o.renotify)) p.rings.push(n);
    },
    done: () => { delete /** @type {any} */ (globalThis.navigator).serviceWorker; delete /** @type {any} */ (globalThis).Notification; },
  };
  const registration = {
    showNotification: (/** @type {string} */ title, /** @type {any} */ o) => p.show(title, o),
    getNotifications: async () => list.map((n) => ({ ...n, close: () => { if (engine === 'chromium' || now() - n.at >= 30_000) list = list.filter((x) => x !== n); } })),
  };
  Object.defineProperty(globalThis.navigator, 'serviceWorker', { configurable: true, value: { get ready() { return p.worker ? Promise.resolve(registration) : never(); }, getRegistration: async () => (p.worker ? registration : undefined) } });
  Object.defineProperty(globalThis, 'Notification', { configurable: true, value: { get permission() { return p.permission; } } });
  return p;
}

/**
 * annai on that phone, a reminder set for 10:00, as main.js wires it.
 * @param {any} k @param {{ gps?: boolean, notifications?: boolean, when?: any, fallback?: string, hang?: boolean, engine?: 'chromium' | 'webkit', watch?: boolean }} [o] hang: the relay's call-off hangs
 */
async function annai(k, { gps = false, notifications = true, when, fallback = TEXT, hang = false, engine = 'chromium', watch = true } = {}) {
  const clock = new ManualClock(at('09:59'));
  const sensors = fakeSensors(k.registry);
  if (gps) await updateAppSettings(k.ws, { live: { on: true } });
  const p = phone(() => clock.now(), engine);
  const rig = await relayRig(() => clock.now());
  const page = push.browserSource();
  const source = { ...fakeSource(rig.service), permission: () => p.permission, show: page.show };
  /** @type {any} */
  let mirror = null;
  /** @type {unknown[]} */
  const problems = [];
  const make = (/** @type {any} */ agent) => new Live({
    store: k.store, ws: k.ws, registry: k.registry, agent, clock, timeZone: () => LA, problem: (e) => problems.push(e),
    close: (keys) => { push.closeNotifications(keys).catch(() => {}); }, handOver: async (list) => (mirror ? mirror.handOver(list) : []),
  });
  const live = make(k.agent);
  mirror = new PushMirror({ store: k.store, ws: k.ws, live, source: /** @type {any} */ (source), fetch: rig.relayFetch, clock, online: () => !rig.net.offline });
  await live.start();
  await live.settled();
  await mirror.start();
  if (notifications) await mirror.turnOn();
  const w = watch ? await live.setWatch(k.trip, { when: when ?? { type: 'time', at: iso('10:00') }, fallback }) : /** @type {any} */ ({ id: '' });
  await live.settled();
  await mirror.settled();
  if (hang) {
    await clock.advanceTo(clock.now() + 1000, () => live.settled()); // past the mirror's 500 ms: the copy is scheduled
    await pause(100);
    await mirror.settled();
    assert.equal((await mirror.status()).waiting, 1, 'its copy waits at the relay');
    rig.net.hold = never(); // and the mirror's queue with it
  }
  const key = `${k.trip}|${w.id}`;
  const said = async () => (await k.events(['trigger.fired'])).map((/** @type {any} */ e) => e.data.said);
  return {
    live, clock, sensors, w, mirror, rig, phone: p, problems, make, key, said,
    /** Goes out of view, as main.js and the phone's sensors do it. */
    hide: async () => { hidden(true); k.agent.hush('away'); sensors.visible(false); await pause(300); },
    back: async () => { hidden(false); sensors.visible(true); k.agent.shown?.(); await pause(200); },
    due: async (t = at('10:00')) => { await clock.advanceTo(t, () => live.settled()); await pause(200); },
    /** The call-off of what annai has made is asked by now, and hangs. */
    calledOff: async () => {
      await clock.advanceTo(clock.now() + 1000, () => live.settled());
      await pause(100);
      assert.ok(rig.net.calls.some((c) => c.method === 'DELETE'), 'its call-off is asked, and hangs');
    },
    /**
     * The relay's copy reaching the phone, as sw.js takes it: one annai's log says it gave (`said`) is quiet and marked stale, one it doesn't sounds; either way under the same name,
     * with the worker's news of it for the next that reads it. sounds: a log the worker couldn't read. @param {{ sounds?: boolean }} [o]
     */
    copy: async ({ sounds = false } = {}) => {
      const quiet = !sounds && (await said()).includes(key);
      const data = { key, scope: k.trip, watch: w.id };
      await p.show('Big Sur', { body: TEXT, tag: key, data, ...(quiet ? { silent: true } : {}) });
      let left = [{ kind: /** @type {const} */ ('shown'), ...data, at: at('10:00'), ...(quiet ? { stale: true } : {}), t: clock.now() }];
      live.news = async () => { const list = left; left = []; return list; };
    },
    /** Her calls that never answer are stopped too, or their time limits keep the run from ending. */
    stop: async () => { hidden(false); p.done(); mirror.dispose(); live.dispose(); k.agent.leaving(); k.agent.stop(); await rig.service.stop(); },
  };
}
const owed = (/** @type {any} */ k) => k.agent.transcript.owedReminders.filter((/** @type {any} */ r) => !r.answer).map((/** @type {any} */ r) => r.text);
const bodies = (/** @type {any} */ e) => e.phone.rings.map((/** @type {any} */ r) => r.body);

const HANGS = /** @type {[string, any][]} */ ([
  ['Kokoro alone', { halves: true }],
  ['Koe · Chat, voice on', { koe: { type: [asleep] }, voice: {} }],
]);
for (const [name, opts] of HANGS) {
  test(`${name}, her answer still to come as annai goes out of view: the phone rings once, though the relay's call-off hangs, and not again at a second glance`, async () => {
    const k = await agentKit([[asleep, asleep]], { ...opts, hold: never });
    const e = await annai(k, { hang: true });
    try {
      await e.due();
      await e.calledOff();
      await e.hide();
      assert.deepEqual(e.phone.rings.map((r) => [r.title, r.body, r.tag, r.data.scope, r.data.watch]), [['Big Sur', TEXT, e.key, k.trip, e.w.id]]);
      assert.deepEqual(await e.said(), [e.key], "a copy that still comes finds it in the log, under the same name: it comes quietly");
      assert.deepEqual(owed(k), [TEXT], 'a ring gives nothing: the next open still shows it');
      await e.back();
      await e.hide();
      assert.equal(e.phone.rings.length, 1);
      assert.deepEqual(e.problems, []);
    } finally { await e.stop(); }
  });
}

test('put away in the very moment it comes due: it rings once', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    const due = e.clock.advanceTo(at('10:00'));
    await Promise.resolve();
    hidden(true);
    k.agent.hush('away');
    e.sensors.visible(false); // live mode is still making it
    await due;
    await e.live.settled();
    await pause(200);
    assert.deepEqual(bodies(e), [TEXT]);
    assert.deepEqual(await e.said(), [e.key]);
  } finally { await e.stop(); }
});

/** Her request for the due reminder, held until it fails. */
async function failing() {
  /** @type {(v?: unknown) => void} */
  let fail = () => {};
  const gate = new Promise((r) => { fail = r; });
  const k = await agentKit([[{ error: 'network' }]], { halves: true, hold: () => gate });
  const e = await annai(k);
  /** @type {string[]} */
  const cards = [];
  k.agent.on('notice', (/** @type {any} */ n) => { if (n.title === 'Reminder') cards.push(n.body); });
  await e.due();
  assert.deepEqual(owed(k), [TEXT], 'she is asked, and it is still owed');
  return { k, e, cards, fail, stop: async () => { fail(); await e.stop(); } };
}

test('her request fails in the moment annai is put away: the phone rings once; the card annai then draws and its line in the chat are there on coming back', async () => {
  const { k, e, cards, fail, stop } = await failing();
  try {
    fail();
    await e.hide();
    assert.deepEqual(bodies(e), [TEXT]);
    await until(() => cards.length > 0, 5000);
    await e.back();
    assert.deepEqual(bodies(e), [TEXT]);
    assert.deepEqual([cards.length, (await k.events(['reminder'])).length, owed(k)], [1, 1, []]);
  } finally { await stop(); }
});

test("her request failed and annai's own card came up in view, then annai is put away: nothing rings; the card and its line in the chat are what they find", async () => {
  const { k, e, cards, fail, stop } = await failing();
  try {
    fail();
    await until(() => cards.length > 0 && !owed(k).length, 5000);
    await e.hide();
    await e.back();
    assert.deepEqual(bodies(e), []);
    assert.deepEqual([cards.length, (await k.events(['reminder'])).length], [1, 1]);
  } finally { await stop(); }
});

test('live mode is in the middle of a slow read as annai goes out of view: it rings at once, in plain words, not when that is over', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k, { fallback: LINKED });
  try {
    await e.due();
    let go = () => {};
    const gate = new Promise((r) => { go = () => r(undefined); });
    e.live.news = async () => { await gate; return []; };
    const reading = e.live.newsArrived();
    await e.hide();
    assert.deepEqual(bodies(e), [TEXT]);
    go();
    await reading;
    await e.live.settled();
    await pause(50);
    assert.deepEqual(bodies(e), [TEXT]);
  } finally { await e.stop(); }
});

test('one annai makes while it is out of view is its copy\'s to ring, as before: the page told again that it goes (pagehide) rings nothing', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    await e.hide();
    await k.agent.wake({ kind: 'trigger', text: 'Your watch fired.', fallbacks: [{ watch: e.w.id, text: TEXT }] });
    assert.deepEqual(owed(k), [TEXT]);
    e.sensors.visible(false);
    await pause(100);
    assert.deepEqual(bodies(e), []);
  } finally { await e.stop(); }
});

test('locked, unlocked and locked again while the phone is still slow to show it, and the page told twice each time (visibilitychange, pagehide): it rings once', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    await e.due();
    let up = () => {};
    e.phone.slow = new Promise((r) => { up = () => r(undefined); });
    for (const v of [false, false, true, false, false]) e.sensors.visible(v);
    await pause(100);
    up();
    await pause(200);
    assert.deepEqual(bodies(e), [TEXT]);
    assert.equal(e.live.shown, false);
  } finally { await e.stop(); }
});

test("a phone that never answers holds nothing: a reminder due after it, with annai on screen, comes as ever", async () => {
  const k = await agentKit([[asleep, asleep]], { koe: { type: [asleep, asleep] }, hold: never });
  const e = await annai(k);
  try {
    await e.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:05') }, fallback: 'Tea time.' });
    await e.due();
    e.phone.slow = never();
    await e.hide();
    await e.back();
    await e.clock.advanceTo(at('10:05')); // never live.settled(): with live mode held on the phone's answer it would not come
    await soon(async () => (await k.events(['trigger.fired'])).length === 2);
  } finally { await e.stop(); }
});

test("the phone's own events: a page that goes into the back-forward cache rings once; a reminder given meanwhile keeps its notification until annai is next put away", async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const win = new EventTarget();
    const visibility = phoneSensors(/** @type {any} */ ({ document: doc, window: win, navigator: {} })).find((s) => s.kind === 'visibility');
    k.registry.add('test', 'sensor', visibility);
    await e.due();
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('pagehide'));
    await pause(200);
    assert.deepEqual(bodies(e), [TEXT]);
    await k.agent.log({ type: 'reminder', actor: 'system', data: { watch: e.w.id, text: TEXT } }); // annai's card came while no one looked
    await pause(100);
    assert.deepEqual(e.phone.there(), [e.key], 'a card out of view reached no one: nothing closes as it is written');
    doc.visibilityState = 'visible';
    win.dispatchEvent(new Event('pageshow'));
    await pause(200);
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('pagehide'));
    await pause(200);
    assert.deepEqual(e.phone.there(), [], 'they have looked since: it goes as annai is put away');
    assert.equal(e.phone.rings.length, 1);
  } finally { await e.stop(); }
});

for (const [why, off, o] of /** @type {[string, (p: any) => void, any][]} */ ([
  ['notifications are off in annai', () => {}, { notifications: false }],
  ['the phone took the permission back', (p) => { p.permission = 'denied'; }, {}],
])) {
  test(`${why}: nothing rings, nobody is told of a problem, and it stays owed`, async () => {
    const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
    const e = await annai(k, o);
    try {
      await e.due();
      off(e.phone);
      await e.hide();
      assert.deepEqual(bodies(e), []);
      assert.deepEqual(e.problems, []);
      assert.deepEqual(owed(k), [TEXT]);
      if (o.notifications === false) return;
      e.phone.permission = 'granted';
      await e.back();
      await e.hide();
      assert.deepEqual(bodies(e), [TEXT], 'and one the phone did not take rings the next time');
    } finally { await e.stop(); }
  });
}

test('everything is being erased: nothing rings', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    await e.due();
    await e.mirror.erase();
    await e.hide();
    assert.deepEqual(bodies(e), []);
  } finally { await e.stop(); }
});

// Both halves start at once on a reminder: Koe has said it long before Kokoro is done, and his transcript takes her line in only once his call is over.
test('Koe · Chat has just said it while Kokoro still thinks: nothing rings', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [says('Time to go.'), asleep] }, voice: {}, hold: kokoroThinks });
  const e = await annai(k);
  try {
    await e.due();
    await soon(async () => (await k.events(['out.speak'])).length === 1, 5000);
    await e.hide();
    assert.deepEqual(bodies(e), []);
  } finally { await e.stop(); }
});

test('Koe is busy with their question as a reminder comes due: it rings', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    k.agent.send('Where do we eat tonight?');
    await soon(async () => (await k.events(['msg.user'])).length === 1, 5000);
    await e.due();
    await e.hide();
    assert.deepEqual(bodies(e), [TEXT]);
  } finally { await e.stop(); }
});

test('no connection, and quiet hours: annai shows it at once by itself, so nothing rings', async () => {
  for (const how of ['offline', 'quiet hours']) {
    const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
    if (how === 'quiet hours') await updateAppSettings(k.ws, { shiori: { budgets: { quietHours: { from: '00:00', to: '23:59' } } } });
    const e = await annai(k);
    try {
      if (how === 'offline') e.sensors.online(false);
      await e.due();
      assert.equal((await k.events(['reminder'])).length, 1, how);
      await e.hide();
      assert.deepEqual(bodies(e), [], how);
    } finally { await e.stop(); }
  }
});

test("with no connection, one she was still thinking about as the link went: it rings (the page's own notification needs none)", async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    await e.due();
    e.rig.net.offline = true;
    e.sensors.online(false);
    await e.live.settled(); // it knows of it as they put it away
    await e.hide();
    assert.deepEqual(bodies(e), [TEXT]);
  } finally { await e.stop(); }
});

test("an answer of Kokoro's that Koe never said is no reminder: nothing rings", async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k, { watch: false });
  try {
    await k.agent.channel.send('kokoro', 'Tell them the inn is open until ten.', 'append', 'tool', undefined, undefined, 'The inn is open until ten.');
    await pause(100);
    assert.equal(k.agent.transcript.owedReminders.length, 1, 'it is owed');
    await e.hide();
    assert.deepEqual(bodies(e), []);
  } finally { await e.stop(); }
});

test('another conversation is being opened as annai goes out of view: it rings under its own conversation, never the one that opens', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    const other = await createTrip(k.ws, { title: 'Carmel' });
    await e.due();
    const real = k.store.tx.bind(k.store);
    let go = () => {};
    const gate = new Promise((r) => { go = () => r(undefined); });
    // The conversation that opens is slow to read.
    /** @type {any} */ (k.store).tx = (/** @type {any} */ s, /** @type {any} */ m, /** @type {any} */ fn) => real(s, m, (/** @type {any} */ t) => fn(new Proxy(t, { get: (o, n) => (n === 'listEvents' ? async (/** @type {any[]} */ ...a) => { if (a[0] === other && m === 'readonly') await gate; return o.listEvents(...a); } : o[n]) })));
    k.agent.open(other).catch(() => {});
    assert.equal(k.agent.target, other);
    assert.equal(k.agent.scope, k.trip);
    e.sensors.visible(false);
    await pause(20);
    go();
    await pause(200);
    assert.deepEqual(e.phone.rings.map((r) => [r.title, r.tag, r.data.scope]), [['Big Sur', e.key, k.trip]]);
  } finally { await e.stop(); }
});

test('another conversation has just been opened, and Koe has yet to read it: what annai gave in the one left does not ring, under neither name', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    const other = await createTrip(k.ws, { title: 'Carmel' });
    await e.due();
    k.agent.koe.open = never;
    k.agent.open(other).catch(() => {});
    await until(() => k.agent.scope === other);
    assert.equal(k.agent.koe.scope, k.trip);
    assert.equal(k.agent.koe.transcript.owedReminders.length, 1, "Koe hasn't seen that annai showed it as they left");
    await e.hide();
    assert.deepEqual(bodies(e), []);
  } finally { await e.stop(); }
});

test('an archived trip reminds of nothing, and a simulation of nothing real, in its run and after: nothing rings', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    await e.due();
    assert.deepEqual(owed(k), [TEXT]);
    const end = await e.live.simulate({ clock: new ManualClock(at('10:00')), timeZone: () => LA, trip: k.trip });
    e.live.visible(false);
    await pause(100);
    assert.deepEqual(bodies(e), [], 'in its run');
    await end();
    await k.ws.write(k.trip, '/trip.json', { ...await k.ws.readJSON(k.trip, '/trip.json'), simulation: true }, { author: 'system' });
    await e.live.settled();
    await e.hide();
    assert.deepEqual(bodies(e), [], 'the trip a simulation leaves');
    await k.ws.write(k.trip, '/trip.json', { ...await k.ws.readJSON(k.trip, '/trip.json'), simulation: false }, { author: 'system' });
    await setTripStatus(k.store, k.trip, 'archived');
    await e.live.tripsChanged();
    await e.back();
    await e.hide();
    assert.deepEqual(bodies(e), [], 'archived');
    await setTripStatus(k.store, k.trip, 'active');
    await e.live.tripsChanged();
    await e.back();
    await e.hide();
    assert.deepEqual(bodies(e), [TEXT], 'and as it reminds again, it rings');
  } finally { await e.stop(); }
});

test("a reminder of the plan's rings in the screens' words, under its copy's name, also when its item was moved since", async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  await k.ws.write(k.trip, '/plan/tea.json', { id: 'tea', title: 'Tea at the inn', fixed: true, start: { at: iso('10:15'), tz: LA } }, { author: 'user' });
  setWords('ja', JSON.parse(await readFile(new URL('../../l10n/ja.json', import.meta.url), 'utf8')));
  const e = await annai(k, { watch: false });
  try {
    const copy = /** @type {any} */ ((await e.live.reminders())?.find((r) => r.watch === 'plan:tea:coming-up'));
    await e.due();
    await k.ws.write(k.trip, '/plan/tea.json', { id: 'tea', title: 'Tea at the inn', fixed: true, start: { at: iso('16:00'), tz: LA } }, { author: 'user' });
    await e.live.settled();
    await e.hide();
    assert.deepEqual(e.phone.rings.map((r) => [r.tag, r.data.watch]), [[copy.key, 'plan:tea:coming-up']]);
    assert.match(e.phone.rings[0].body, /^あと15分：Tea at the inn/);
    assert.deepEqual(await e.said(), [copy.key]);
  } finally { setWords('en', null); await e.stop(); }
});

test('a reminder that repeats rings again at its next time, over the one still on the phone: found by a look, or by a catch-up as they come back', async () => {
  for (const gps of [false, true]) {
    const k = await agentKit([[asleep, asleep]], { koe: { type: [asleep] }, hold: never });
    const e = await annai(k, { gps, when: { type: 'every', minutes: 30 } });
    try {
      await e.due(at('10:30'));
      await e.hide();
      await e.back();
      await k.agent.log({ type: 'reminder', actor: 'system', data: { watch: e.w.id, text: TEXT } }); // the first is given
      if (gps) {
        await e.hide();
        await e.clock.advanceTo(at('11:01'), () => e.live.settled()); // away as the next comes due
        await e.back();
      } else await e.due(at('11:01'));
      await e.hide();
      assert.deepEqual(bodies(e), [TEXT, TEXT], `gps ${gps}`);
      assert.deepEqual(e.phone.there(), [e.key], `gps ${gps}`);
    } finally { await e.stop(); }
  }
});

test('one that repeats, still owed as its next time is found on coming back: put away before the fix, it rings once for that time', async () => {
  const k = await agentKit([[asleep, asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k, { gps: true, when: { type: 'every', minutes: 30 } });
  try {
    await e.due(at('10:30'));
    await e.hide();
    await e.clock.advanceTo(at('11:01'), () => e.live.settled());
    await e.back();
    await e.hide();
    assert.deepEqual(bodies(e), [TEXT, TEXT], 'once at 10:30, once now: it is owed and found under one name');
  } finally { await e.stop(); }
});

test("one that repeats every minute: a ring doesn't count as its next time's", async () => {
  const k = await agentKit([[asleep, asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k, { when: { type: 'every', minutes: 1 } });
  try {
    await e.due(at('10:00'));
    await e.hide();
    await e.back();
    /** @type {any[]} */
    const wakes = [];
    const wake = k.agent.wake.bind(k.agent);
    k.agent.wake = (/** @type {any} */ w) => { wakes.push(w); return wake(w); };
    await e.due(at('10:01:01'));
    assert.deepEqual(wakes.flatMap((w) => w.fallbacks.map((/** @type {any} */ f) => f.text)), [TEXT], 'the next is owed as ever');
  } finally { await e.stop(); }
});

// Koe · Live.
test("Koe · Live, still connecting: it rings; annai's card on the hidden page takes no notification down, and it goes once they have looked and put annai away", async () => {
  const k = await liveKit([{ said: 'Time to go.', audio: tone(1) }]);
  const e = await annai(k);
  try {
    await k.voice.unlock();
    k.llm.live = never;
    await e.due();
    let go = () => {};
    const gate = new Promise((r) => { go = () => r(undefined); });
    e.live.news = async () => { await gate; return []; };
    const reading = e.live.newsArrived(); // live mode is busy as they go: its own turn at it comes after the card
    await e.hide();
    assert.deepEqual(bodies(e), [TEXT]);
    assert.deepEqual(owed(k), [], 'the card came on the hidden page, as before');
    go();
    await reading;
    await e.live.settled();
    assert.deepEqual(e.phone.there(), [e.key]);
    await e.back();
    await e.hide();
    assert.deepEqual(e.phone.there(), [], 'it is in the chat');
  } finally { await e.stop(); await k.done(); }
});

test('Koe · Live in the middle of saying it: it rings; back in view she says it whole, and the next put-away takes its notification', async () => {
  const k = await liveKit([{ said: 'Time to go to the ferry, it leaves at half past.', audio: tone(8) }, { said: 'Time to go to the ferry.', audio: tone(0.2) }], { pace: 1 });
  const e = await annai(k);
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await e.due();
    await soon(async () => texts(k).length === 1);
    await until(() => k.platform.streams.length === 1, 30_000);
    await pause(1000);
    await e.hide();
    assert.deepEqual(bodies(e), [TEXT]);
    await e.back();
    assert.deepEqual(e.phone.there(), [e.key], 'not given yet');
    await soon(async () => (await k.events(['reminder.told'])).length === 1, 20_000);
    await e.hide();
    assert.deepEqual(e.phone.there(), []);
    assert.equal(e.phone.rings.length, 1);
  } finally { await e.stop(); await k.done(); }
});

test('Koe · Live said it whole: nothing rings', async () => {
  const k = await liveKit([{ said: 'Time to go.', audio: tone(0.2) }], { hold: never });
  const e = await annai(k);
  try {
    await k.voice.unlock();
    await e.due();
    await soon(async () => (await k.events(['reminder.told'])).length === 1);
    await e.hide();
    assert.deepEqual(bodies(e), []);
  } finally { await e.stop(); await k.done(); }
});

// GPS on: a catch-up waits up to 15 s for a fix before it makes what it found.
for (const live of [false, true]) {
  test(`found by a catch-up that waits for a fix${live ? ' (Koe · Live)' : ''}, its copy's call-off hanging, put away before the fix: it rings once, in plain words, and annai gives it as ever`, async () => {
    const k = live ? await liveKit([{ said: 'Time to go.', audio: tone(0.2) }]) : await agentKit([[asleep, asleep]], { koe: { type: [asleep] } });
    const e = await annai(k, { gps: true, hang: true, fallback: LINKED });
    try {
      if (live) await k.voice.unlock();
      await e.hide();
      await e.clock.advanceTo(at('10:00:10'), () => e.live.settled());
      await e.back();
      assert.deepEqual(await e.said(), [], 'not made yet');
      await e.calledOff();
      let go = () => {};
      const gate = new Promise((r) => { go = () => r(undefined); });
      e.live.news = async () => { await gate; return []; };
      const reading = e.live.newsArrived(); // live mode is busy as they go
      await e.hide();
      e.sensors.visible(false); // the page told again (pagehide)
      await pause(100);
      assert.deepEqual(bodies(e), [TEXT]);
      assert.deepEqual(e.phone.there(), [e.key], 'told twice, it takes down nothing it has just rung');
      go();
      await reading;
      await e.live.settled();
      assert.deepEqual(await e.said(), [undefined], 'made off screen, so as before its entry says nothing was said: its copy sounds too, if it gets through (on an iPhone; Chromium puts it in the first one\'s place without a sound)');
      await e.copy();
      await e.back();
      await soon(async () => (await k.events(['reminder', 'reminder.told', 'out.speak'])).length > 0); // her turn or her card: it is in annai
      await e.hide();
      assert.equal(e.phone.rings.length, 1, 'and the one rung as they left is not rung again for being made');
    } finally { await e.stop(); if (live) await /** @type {any} */ (k).done(); }
  });
}

// The first fix back completes a catch-up. Put away as it does, what it found is in hand and not made yet.
const HERE = { lat: 36.2213, lng: -121.7567 };
/** What rings when annai goes out of view at the very look the first fix brings. @param {Record<string, any>} plan @param {{ offline?: boolean }} [o] */
async function asTheFixComes(plan, { offline = false } = {}) {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  for (const [id, item] of Object.entries(plan)) await k.ws.write(k.trip, `/plan/${id}.json`, { id, fixed: true, ...item }, { author: 'user' });
  const e = await annai(k, { gps: true, watch: false });
  try {
    let went = false;
    e.live.onReminders(() => {
      if (went) return;
      went = true;
      e.sensors.visible(false);
    });
    if (offline) e.sensors.online(false);
    e.sensors.fix({ ...HERE, accuracy: 8, speed: 0 });
    await e.live.settled();
    await pause(200);
    assert.ok(went);
    return { rings: bodies(e), fired: (await k.events(['trigger.fired'])).map((/** @type {any} */ x) => x.data.event) };
  } finally { await e.stop(); }
}
test("a piece written ahead and the line at an item's end are annai's to say on screen, never the phone's", async () => {
  const { rings, fired } = await asTheFixComes({
    lunch: { title: 'Lunch at the grove', start: { at: iso('09:00'), tz: LA }, end: { at: iso('09:50'), tz: LA }, place: { name: 'The grove', ...HERE } },
    view: { title: 'The viewpoint', kind: 'spot', start: { at: iso('10:30'), tz: LA }, place: { name: 'The viewpoint', ...HERE }, piece: 'The cliffs here are older than they look.' },
    road: { title: 'The coast road', start: { at: iso('09:58'), tz: LA }, piece: 'They built this road in eighteen years.' },
  });
  assert.ok(['ended', 'near', 'start'].every((x) => fired.includes(x)), `all were found: ${fired}`);
  assert.deepEqual(rings.filter((r) => /grove|cliffs|years/.test(r)), []);
});
test('"running late" (no copy, and no time it came due) rings once, beside the "leave soon" of the same item, with a connection or none', async () => {
  for (const offline of [false, true]) { // offline annai cards it at once: only what the catch-up had in hand as they went can still ring
    const { rings, fired } = await asTheFixComes({ inn: { title: 'Check the boat', start: { at: iso('10:20'), tz: LA }, place: { name: 'The harbour', lat: 36.6036, lng: -121.8916 } } }, { offline });
    assert.ok(fired.includes('late'), `it was found: ${fired}`);
    assert.equal(rings.filter((r) => /^Running late/.test(r)).length, 1, `offline ${offline}: ${JSON.stringify(rings)}`);
    assert.equal(new Set(rings).size, rings.length, `each once: ${JSON.stringify(rings)}`);
  }
});

test('its copy has sounded already (a log the worker could not read; or while annai was away, and the catch-up waits for a fix): nothing rings a second time', async () => {
  for (const gps of [false, true]) {
    const k = await agentKit([[asleep, asleep]], { koe: { type: [asleep] }, hold: never });
    const e = await annai(k, { gps });
    try {
      if (gps) await e.hide();
      await e.due();
      await e.clock.advanceTo(at('10:00:31'), () => e.live.settled());
      await e.copy({ sounds: true });
      if (gps) await e.back();
      else await e.live.newsArrived();
      assert.deepEqual(owed(k), gps ? [] : [TEXT]);
      await e.hide();
      assert.deepEqual(bodies(e), [TEXT], 'the copy rang: that is all');
    } finally { await e.stop(); }
  }
});

// The notification's end.
test('she says it when they look again: its notification goes as annai is next put away, on an iPhone once it is 30 seconds old (WebKit closes none before)', async () => {
  for (const engine of /** @type {const} */ (['chromium', 'webkit'])) {
    let go = () => {};
    const gate = new Promise((r) => { go = () => r(undefined); });
    const k = await agentKit([[asleep, asleep]], { koe: { type: [says('Time to go.'), asleep, asleep] }, hold: (c) => (c.model.providerId === 'model-koe' ? gate : never()) });
    const e = await annai(k, { engine });
    try {
      await e.due();
      await e.hide();
      await e.back();
      go();
      await soon(async () => (await k.events(['out.speak'])).length === 1, 5000);
      await e.hide();
      assert.deepEqual(e.phone.there(), engine === 'chromium' ? [] : [e.key], engine);
      assert.deepEqual(bodies(e), [TEXT], engine);
      await e.clock.advanceTo(at('10:01'), () => e.live.settled());
      await e.back();
      await e.hide();
      assert.deepEqual(e.phone.there(), [], engine);
      // Its quiet copy only now: it waits for the next put-away too.
      await e.back();
      await e.copy();
      await e.clock.advanceTo(at('10:02'), () => e.live.settled());
      await push.closeNotifications(await e.live.newsArrived()); // as main.js takes the worker's message
      assert.deepEqual(e.phone.there(), [e.key], engine);
      await e.hide();
      assert.deepEqual([e.phone.there(), bodies(e)], [[], [TEXT]], engine);
    } finally { await e.stop(); }
  }
});

// A quiet copy of one annai has yet to give: the page closes doubles by their name, which is the ring's too.
test("the relay's quiet copy of one that rang and is still owed comes as annai is away: their look takes nothing off the phone; once it is given, the next put-away takes all of its name", async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k, { engine: 'webkit' });
  try {
    await e.due();
    await e.hide();
    await e.clock.advanceTo(at('10:01'), () => e.live.settled()); // past WebKit's 30 s: it would close them now
    await e.copy();
    await e.back();
    assert.deepEqual(e.phone.there(), [e.key, e.key], 'still owed (WebKit replaces none by its name)');
    await e.hide();
    assert.deepEqual([e.phone.there(), e.phone.rings.length], [[e.key, e.key], 1]);
    await e.back();
    await k.agent.log({ type: 'reminder', actor: 'system', data: { watch: e.w.id, text: TEXT } });
    await e.clock.advanceTo(at('10:02'), () => e.live.settled()); // the copy's own 30 s
    await e.hide();
    assert.deepEqual(e.phone.there(), []);
  } finally { await e.stop(); }
});

test("the relay's quiet copy of one annai never rang, still owed, comes as they look on: it is taken off the phone; put away before it is given, it rings", async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    await e.due();
    await e.copy();
    assert.deepEqual(e.phone.there(), [e.key]);
    await push.closeNotifications(await e.live.newsArrived()); // as main.js takes the worker's message
    assert.deepEqual([e.phone.there(), e.phone.rings.length], [[], 0], 'annai is giving it: nothing of it is left on the phone');
    await e.hide();
    assert.deepEqual([e.phone.there(), e.phone.rings.length], [[e.key], 1]);
  } finally { await e.stop(); }
});

test('the page dies after the ring: the next start shows it once and nothing rings again; its notification stays until they swipe it, as a copy that rang does', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    await e.due();
    await e.hide();
    e.live.dispose();
    hidden(false);
    await e.clock.advanceTo(at('10:05'));
    const agent = new Halves({ store: k.store, ws: k.ws, llm: { ...k.llm, call: never }, registry: k.registry, codec: k.codec, voice: null, timeZone: () => 'UTC', secondMs: 10 });
    agent.addLoopTools(selfTools(agent.kokoro));
    /** @type {any[]} */
    const cards = [];
    agent.on('notice', (n) => cards.push(n));
    const opening = agent.open(k.trip);
    const live = e.make(agent);
    await live.start();
    await opening;
    await pause(100);
    assert.deepEqual(cards.filter((c) => c.title === 'Reminder').map((c) => c.body), [TEXT]);
    live.visible(false);
    await pause(100);
    assert.deepEqual(e.phone.there(), [e.key]);
    assert.equal(e.phone.rings.length, 1);
    live.dispose();
  } finally { await e.stop(); }
});

test('no worker yet for the page: nothing rings, live mode goes on, it stays owed, and it rings the next time', async (t) => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    await e.due();
    e.phone.worker = false;
    t.mock.timers.enable({ apis: ['setTimeout'] });
    e.sensors.visible(false);
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    t.mock.timers.tick(10_000); // the page's own limit on waiting for it
    t.mock.timers.reset();
    await e.live.settled();
    assert.deepEqual(bodies(e), []);
    assert.deepEqual(e.problems, []);
    assert.deepEqual(owed(k), [TEXT]);
    assert.equal(e.live.shown, false);
    e.phone.worker = true;
    await e.back();
    await e.hide();
    assert.deepEqual(bodies(e), [TEXT]);
  } finally { await e.stop(); }
});

test('the title is the trip\'s name, else "Reminder"; words as long as a page end at 500 characters', async () => {
  const k = await agentKit([[asleep]], { koe: { type: [asleep] }, hold: never });
  const e = await annai(k);
  try {
    const long = `Leave. ${'x'.repeat(600)}`;
    /** @type {any[]} */
    const list = [{ key: 'me|w-1', scope: 'me', watch: 'w-1', body: long }, { key: 'gone|w-2', scope: 'gone', watch: 'w-2', body: 'Tea time.' }];
    assert.deepEqual(await e.mirror.handOver(list), ['me|w-1', 'gone|w-2']);
    assert.deepEqual(e.phone.rings.map((r) => [r.title, r.body, r.data]), [
      ['Reminder', long.slice(0, 500), { key: 'me|w-1', scope: 'me', watch: 'w-1' }],
      ['Reminder', 'Tea time.', { key: 'gone|w-2', scope: 'gone', watch: 'w-2' }],
    ]);
    assert.deepEqual(await e.mirror.handOver([]), []);
    const show = e.phone.show;
    e.phone.show = async (/** @type {string} */ title, /** @type {any} */ o) => { if (o.tag === 'me|w-1') throw new TypeError('Not this one.'); return show(title, o); };
    assert.deepEqual(await e.mirror.handOver(list), ['gone|w-2'], 'one the phone refuses stops no other');
    /** @type {string[]} */
    const asked = [];
    e.phone.show = (/** @type {string} */ _title, /** @type {any} */ o) => { asked.push(o.tag); return new Promise(() => {}); };
    void e.mirror.handOver(list);
    await pause(50);
    assert.deepEqual(asked, ['me|w-1', 'gone|w-2'], 'all asked at once: the page may be frozen any moment');
    e.phone.show = show;
    // A read that fails: of the trip's name, it rings all the same; of whether notifications are on (another tab has taken annai over, and this one's store is closed), nothing does.
    const names = breakReads(k, (op) => op === 'getScope');
    assert.deepEqual(await e.mirror.handOver([{ key: `${k.trip}|w-3`, scope: k.trip, watch: 'w-3', body: 'Walk.' }]), [`${k.trip}|w-3`]);
    assert.equal(e.phone.rings.at(-1).title, 'Reminder');
    names.heal();
    const all = breakReads(k, () => true);
    assert.deepEqual(await e.mirror.handOver(list), []);
    all.heal();
    await k.ws.write(SYS_DEVICE, '/push.json', { on: false }, { author: 'system' });
    assert.deepEqual(await e.mirror.handOver(list), []);
  } finally { await e.stop(); }
});

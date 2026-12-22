import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepAwake } from '../../src/ui/wake-lock.js';
import { liveText, knownFix } from '../../src/ui/live-chip.js';
import { whereWords } from '../../src/ui/today.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes } from '../../src/core/scopes.js';
import { readAppSettings, updateAppSettings } from '../../src/core/settings.js';
import { agentKit, until, idleAtOnce } from './agent-kit.js';
import { liveKit, tone, say, soon } from './koe-live-kit.js';
import { useClock } from './clock.js';
import { fakeSensors, at, LA } from './live-kit.js';
import { record } from '../../src/core/agent/log.js';
import { Live } from '../../src/core/live/live.js';
import { ManualClock } from '../../src/core/live/clock.js';
import { writeRecap } from '../../src/core/after/recap.js';

const tick = () => new Promise((r) => setTimeout(r, 5));
/** Live mode as the wake lock sees it. @param {Record<string, any>} o */
function fakeLive(o) {
  /** @type {Set<() => void>} */
  const fns = new Set();
  return {
    on: true, shown: true, activity: 'unknown', ...o,
    onChange: (/** @type {() => void} */ fn) => { fns.add(fn); return () => fns.delete(fn); },
    /** @param {Record<string, any>} c */
    set(c) {
      Object.assign(this, c);
      for (const fn of fns) fn();
    },
  };
}
/**
 * A screen wake lock that counts, and can be let go as the browser does off screen; it refuses the first `refuse` requests, as a browser may. With
 * `slow`, a request is answered only when the test calls `answer()`, as a browser slow to grant it.
 */
function fakeLock({ refuse = 0, slow = false } = {}) {
  /** @type {any} */
  let current = null;
  /** @type {(() => void)[]} the requests still waiting for their answer (`slow`) */
  const asked = [];
  const lock = {
    requests: 0, released: 0,
    async request(/** @type {string} */ type) {
      assert.equal(type, 'screen');
      const n = ++lock.requests;
      if (slow) await new Promise((r) => asked.push(() => r(undefined)));
      if (n <= refuse) throw new DOMException('The wake lock was refused.', 'NotAllowedError');
      /** @type {Set<() => void>} */
      const fns = new Set();
      current = {
        addEventListener: (/** @type {string} */ _t, /** @type {() => void} */ fn) => fns.add(fn),
        release: async () => { lock.released++; for (const fn of fns) fn(); },
        browserRelease: () => { for (const fn of fns) fn(); },
      };
      return current;
    },
    browserRelease: () => current?.browserRelease(),
    /** The browser answers the oldest request still waiting (`slow`). */
    answer: () => asked.shift()?.(),
  };
  return lock;
}

test('the screen is kept on while GPS is on, by default, whatever the activity; let go off screen and asked for again; one setting turns it off (the second drive, item 3)', async () => {
  const ws = new Workspace(createMemoryStore());
  await ensureBaseScopes(ws);
  // What older versions stored, per situation, is ignored.
  await updateAppSettings(ws, { live: { awake: { 'moving-fast': false, walking: false } } });
  const live = fakeLive({ activity: 'moving-fast' });
  const lock = fakeLock();
  const a = keepAwake({ live, ws, lock });
  await a.ready;
  assert.equal(a.available, true);
  assert.equal(a.chosen, true);
  assert.equal(a.held, true);
  assert.equal(lock.requests, 1);
  live.set({ activity: 'walking' });
  await tick();
  assert.equal(a.held, true);
  assert.equal(lock.requests, 1, 'the activity changes nothing');
  live.set({ shown: false });
  lock.browserRelease();
  await tick();
  assert.equal(a.held, false);
  live.set({ shown: true });
  await tick();
  assert.equal(a.held, true);
  assert.equal(lock.requests, 2);
  live.set({ on: false });
  await tick();
  assert.equal(a.held, false);
  live.set({ on: true });
  await tick();
  assert.equal(a.held, true);
  await a.choose(false);
  assert.equal(a.held, false);
  assert.equal(a.chosen, false);
  assert.equal((await readAppSettings(ws)).live.keepScreenOn, false);
  const again = keepAwake({ live: fakeLive({ activity: 'still' }), ws, lock: fakeLock() });
  await again.ready;
  assert.equal(again.held, false); // a later start remembers the choice
  await again.choose(true);
  assert.equal(again.held, true);
  const none = keepAwake({ live: fakeLive({ activity: 'moving-fast' }), ws, lock: null });
  await none.ready;
  assert.equal(none.available, false);
  assert.equal(none.held, false);
});

const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
/** A reply that says something, then sleeps: her turn ends there, having reached them. */
const done = { toolCalls: [{ name: 'speak', input: { text: 'Done.' } }, { name: 'sleep', input: {} }] };
/** A step that says something and looks at the trip's files: her turn goes on to another call. */
const step = { toolCalls: [{ name: 'speak', input: { text: 'Looking.' } }, { name: 'list', input: { path: '/trip/' } }] };

/**
 * Shiori, one half or two (koe), with the keep-awake on her, GPS off and annai on screen. The calls of the models in `holding` ('model-0' the one
 * Shiori's or Kokoro's, 'model-koe' Koe's) wait for the test, in turn (`held`, each with its model); the others answer at once.
 * @param {any} t @param {any[] | Record<string, any>} script @param {{ koe?: any, holding?: string[], open?: boolean, lock?: ReturnType<typeof fakeLock> }} [o]
 */
async function heldShiori(t, script, { koe, holding = ['model-0'], open = true, lock } = {}) {
  useClock(t);
  /** @type {{ who: string, go: () => void }[]} */
  const held = [];
  const hold = (/** @type {any} */ c) => (holding.includes(c.model.providerId) ? new Promise((r) => held.push({ who: c.model.providerId, go: () => r(undefined) })) : Promise.resolve());
  const k = await agentKit([script], { halves: true, open, ...(koe ? { voice: {}, koe: { type: koe } } : {}), hold });
  /** The held call of that model (the first's, if none is named) goes on, once it waits. @param {string} [who] */
  const next = async (who) => {
    await until(() => held.some((x) => !who || x.who === who));
    const i = held.findIndex((x) => !who || x.who === who);
    held.splice(i, 1)[0].go();
  };
  return { k, held, next, ...(await keptOn(k, lock)) };
}
/** The keep-awake on a kit's Shiori, as the app makes it (main.js), with GPS off and annai on screen. @param {any} k @param {ReturnType<typeof fakeLock>} [lock] */
async function keptOn(k, lock = fakeLock()) {
  const live = fakeLive({ on: false });
  const awake = keepAwake({ live, ws: k.ws, agent: k.agent, lock });
  await awake.ready;
  return { live, lock, awake };
}
/** Her turn runs a call that waits for the test: the screen is held then, and let go once the turn has ended. @param {any} k @param {any} awake @param {any[]} held @param {() => Promise<void>} next @param {string} why */
async function heldForTurn(k, awake, held, next, why) {
  await until(() => held.length === 1);
  await until(() => awake.held);
  assert.equal(awake.held, true, why);
  await next();
  await idleAtOnce(k);
  await until(() => !awake.held);
}

test("with GPS off, the screen is kept on while she works on a line they tapped or typed, and let go at its end; with the setting off or annai off screen nothing is held, and back on screen it is asked for again (the user's U272, 2026-12-06)", async (t) => {
  const { k, held, next, live, lock, awake } = await heldShiori(t, [done]);
  assert.equal(awake.held, false, 'GPS off and nothing running');
  // Their tap (Prepare this day's line is one), then a typed line: each held while she works on it, let go when her turn ends.
  k.agent.send('Please prepare Sat, Apr 3 for us.', { chose: true });
  await heldForTurn(k, awake, held, next, 'their tap');
  assert.deepEqual([lock.requests, lock.released], [1, 1]);
  k.agent.send('And Sunday?');
  await heldForTurn(k, awake, held, next, 'a typed line');
  assert.deepEqual([lock.requests, lock.released], [2, 2]);
  // The setting off: nothing.
  await awake.choose(false);
  k.agent.send('And Monday?');
  await until(() => held.length === 1);
  await tick();
  assert.equal(awake.held, false, 'the setting off');
  await next();
  await idleAtOnce(k);
  await awake.choose(true);
  // Off screen: nothing; back on screen while she still works, asked for again.
  live.set({ shown: false });
  k.agent.send('And Tuesday?');
  await until(() => held.length === 1);
  await tick();
  assert.equal(awake.held, false, 'off screen');
  assert.equal(lock.requests, 2);
  live.set({ shown: true });
  await until(() => awake.held);
  assert.equal(lock.requests, 3);
  await next();
  await idleAtOnce(k);
  await until(() => !awake.held);
  assert.equal(lock.released, 3);
});

test("her own wakes hold the screen too, whatever started them: a plugin's, a reminder's, a recap she was asked to tell aloud, files handed in, Let Shiori merge (U272; any of her work, U281)", async (t) => {
  const { k, held, next, lock, awake } = await heldShiori(t, [done]);
  const wakes = [
    { kind: 'plugin', plugin: 'tides', text: 'Low tide in 30 minutes.' },
    { kind: 'trigger', text: 'Your watch w-tea (time) fired: the time came.', fallbacks: [{ watch: 'w-tea', text: 'Tea time.' }] },
    { kind: 'recap', aloud: true, text: 'Tell the user the recap of today, aloud.' },
    { kind: 'file', files: ['/files/ferry.pdf'], text: 'The user brought in a file: /trip/files/ferry.pdf' },
    { kind: 'personality', text: 'A new version of annai\'s "Shiori" personality is out. Merge it into the current one with tune_personality.' },
  ];
  /** @type {Record<string, boolean>} whether the screen was held while her turn on each ran */
  const seen = {};
  for (const w of wakes) {
    k.agent.wake(w);
    await until(() => held.length === 1);
    await tick();
    seen[w.kind] = awake.held;
    await next();
    await idleAtOnce(k);
    await until(() => !awake.held);
  }
  assert.deepEqual(seen, { plugin: true, trigger: true, recap: true, file: true, personality: true });
  assert.deepEqual([lock.requests, lock.released], [5, 5], 'held and let go once for each');
});

test("the Stop (stop(), interrupt() or stopKokoro(), Undo's path) while their typed line still gathers (they type on) holds nothing once it ends: writing the stopped line down is no work of hers (U272; the Opus re-review's F1)", async (t) => {
  const { k, lock, awake } = await heldShiori(t, [done]);
  for (const [how, stop] of /** @type {[string, () => unknown][]} */ ([
    ['stop()', () => k.agent.stop()],
    ['interrupt()', () => k.agent.interrupt()],
    ["stopKokoro() (Undo's and Erase's path)", () => k.agent.stopKokoro()],
  ])) {
    k.agent.typing(true); // they type on: her turn on their line waits for them (GATHER)
    k.agent.send('Please prepare Sat, Apr 3 for us.', { typed: true });
    await until(() => k.agent.kokoro.busy);
    stop();
    await idleAtOnce(k);
    await tick();
    assert.equal(awake.held, false, how);
    k.agent.typing(false);
  }
  assert.equal(lock.requests, lock.released, 'whatever was asked for was let go');
  assert.equal((k.sent['model-0'] ?? []).length, 0, 'no turn ran');
});

test("a wake whose budget check (a stub the test holds, then answers no) still runs as her turn ends lets the screen go at her turn's end, and nothing is asked for when it drops the wake: the check is no work of hers (U272; the src re-review's R1)", async (t) => {
  const { k, held, next, lock, awake } = await heldShiori(t, [done]);
  let checking = false;
  /** @type {(ok: boolean) => void} */
  let decide = () => {};
  k.agent.kokoro.admit = () => { checking = true; return new Promise((r) => { decide = r; }); }; // a phone slow to read the budgets
  k.agent.send('Please prepare Sat, Apr 3 for us.', { chose: true });
  await until(() => held.length === 1);
  await until(() => awake.held);
  k.agent.wake({ kind: 'trigger', text: 'Your watch w-tea (time) fired: the time came.' });
  await until(() => checking);
  await next();
  await until(() => k.agent.kokoro.state.name === 'sleeping'); // her turn ended, the check still running
  await tick();
  assert.equal(awake.held, false, "let go at her turn's end");
  decide(false); // the budgets drop it
  await idleAtOnce(k);
  await tick();
  assert.deepEqual([awake.held, lock.requests, lock.released], [false, 1, 1]);
});

test("with two halves, Koe's turn on their line, Kokoro's behind it and Koe's own later turn saying Kokoro's answer keep the screen on with no let-go between, and it is let go when the last ends (U272)", async (t) => {
  const koe = { rules: [
    { match: 'the user wrote', reply: { toolCalls: [{ name: 'speak', input: { text: "I'll ask Kokoro." } }, { name: 'tell_kokoro', input: { text: 'Prepare Saturday.' } }, { name: 'sleep', input: {} }] } },
    { match: 'a note from Kokoro', reply: { toolCalls: [{ name: 'speak', input: { text: 'Saturday is ready.' } }, { name: 'sleep', input: {} }] } },
    { match: '.', reply: sleep },
  ] };
  const kokoro = { rules: [{ match: 'Prepare Saturday', reply: { toolCalls: [{ name: 'tell_koe', input: { text: 'Saturday is prepared.' } }, { name: 'sleep', input: {} }] } }, { match: '.', reply: sleep }] };
  const { k, held, next, awake, lock } = await heldShiori(t, kokoro, { koe, holding: ['model-0', 'model-koe'] });
  await k.agent.split();
  assert.equal(k.agent.koeState, 'text');
  k.agent.send('Please prepare Sat, Apr 3 for us.', { chose: true });
  await until(() => held.some((x) => x.who === 'model-koe'));
  await until(() => awake.held);
  await next('model-koe'); // Koe's turn on their line: it asks Kokoro
  // Kokoro's turns (their line, then Koe's question), Koe at rest; until Kokoro's answer is in Koe's queue, then Koe's turn on it.
  while (!(k.agent.koe.busy && !k.agent.kokoro.busy && held.some((x) => x.who === 'model-koe'))) {
    await until(() => held.length > 0);
    if (held.some((x) => x.who === 'model-0')) {
      assert.equal(awake.held, true, "Kokoro's turn behind Koe");
      await next('model-0');
    }
    await tick();
  }
  assert.equal(awake.held, true, "Koe's own turn saying Kokoro's answer");
  await next('model-koe');
  await idleAtOnce(k);
  await until(() => !awake.held);
  assert.equal(lock.requests, 1, 'held once, from their line to her answer said');
  assert.ok((k.sent['model-0'] ?? []).length >= 1, "Kokoro's turn ran");
  assert.match(JSON.stringify(k.sent['model-koe']?.at(-1)), /Saturday is prepared/, "Koe's last turn was on Kokoro's answer");
});

test("a restart's take-up of their line keeps the screen on while she works on it (U272)", async (t) => {
  const { k, held, next, awake, lock } = await heldShiori(t, [done], { open: false });
  await record(k.store, k.trip, { type: 'wake', actor: 'system', data: { id: 'w-0', reasons: [{ kind: 'user', text: 'Please prepare Sat, Apr 3 for us.' }] } });
  await record(k.store, k.trip, { type: 'msg.user', actor: 'user', data: { wake: 'w-0', chose: true }, texts: [['text', 'Please prepare Sat, Apr 3 for us.']] });
  k.agent.open(k.trip);
  await heldForTurn(k, awake, held, next, "the restart's turn");
  assert.match(JSON.stringify(k.requests[0]), /annai restarted before you answered/);
  assert.deepEqual([lock.requests, lock.released], [1, 1]);
});

test("her question's card lets the screen go while it waits for them, with no time limit, and their answer holds it again until her turn ends (U272)", async (t) => {
  const ask = { toolCalls: [{ name: 'ask', input: { question: 'Lunch near Gull Point or Kestrel Bridge?', options: ['Gull Point', 'Kestrel Bridge'] } }] };
  const { k, held, next, awake, lock } = await heldShiori(t, [ask, done]);
  k.agent.send('Please prepare Sat, Apr 3 for us.', { chose: true });
  await until(() => held.length === 1);
  await until(() => awake.held);
  await next();
  await until(() => k.agent.state.name === 'waiting');
  await until(() => !awake.held);
  assert.equal(lock.released, 1, 'let go while her card waits');
  await new Promise((r) => setTimeout(r, 600_000)); // ten minutes on the test's clock
  assert.equal(k.agent.state.name, 'waiting', 'her card still waits: no time limit');
  assert.equal(awake.held, false);
  assert.equal(lock.requests, 1, 'not asked for while it waits');
  const [card] = await k.events(['out.ask']);
  k.agent.answer(card.data.id, 'Gull Point');
  await until(() => held.length === 1);
  await until(() => awake.held);
  assert.equal(lock.requests, 2, 'held again once they answer');
  await next();
  await idleAtOnce(k);
  await until(() => !awake.held);
});

test("her timed wait for their turn keeps the screen on: she goes on after it (U272; the Opus review's F2)", async (t) => {
  const waits = { toolCalls: [{ name: 'speak', input: { text: 'Shall I add a lunch stop?' } }, { name: 'wait', input: { seconds: 30 } }] };
  const { k, held, next, awake, lock } = await heldShiori(t, [waits, done]);
  k.agent.send('Please prepare Sat, Apr 3 for us.', { chose: true });
  await until(() => held.length === 1);
  await until(() => awake.held);
  await next();
  await until(() => k.agent.kokoro.state.name === 'waiting' && k.agent.kokoro.state.wait === 'wait');
  await tick();
  assert.equal(awake.held, true, 'held while her wait runs');
  await until(() => held.length === 1); // the wait ran out: her next call
  assert.deepEqual([awake.held, lock.requests, lock.released], [true, 1, 0], 'never let go meanwhile');
  await next();
  await idleAtOnce(k);
  await until(() => !awake.held);
});

test('a request the browser refuses is asked for again at her next state change, once; a lock it lets go of on screen, too: never in a loop (U272)', async (t) => {
  const { k, held, next, awake, lock } = await heldShiori(t, [step, step, done], { lock: fakeLock({ refuse: 1 }) });
  k.agent.send('Please prepare Sat, Apr 3 for us.', { chose: true });
  await until(() => held.length === 1);
  await until(() => lock.requests === 1);
  await tick();
  assert.equal(awake.held, false, 'refused');
  assert.equal(lock.requests, 1, 'not asked again before her state changes');
  await next(); // her line ("Looking."), then her next call
  await until(() => held.length === 1);
  await until(() => awake.held);
  assert.equal(lock.requests, 2, 'asked again at her next state change, once');
  lock.browserRelease(); // the browser lets it go, on screen
  await tick();
  assert.equal(awake.held, false);
  assert.equal(lock.requests, 2, 'the release itself asks nothing');
  await next();
  await until(() => held.length === 1);
  await until(() => awake.held);
  assert.equal(lock.requests, 3, 'asked again at her next state change, once');
  await next();
  await idleAtOnce(k);
  await until(() => !awake.held);
  assert.deepEqual([lock.requests, lock.released], [3, 1]);
});

test("a lock the browser grants only after her turn has ended is let go at once: nothing of hers runs by then (U272; the code re-review's F4)", async (t) => {
  const { k, held, next, awake, lock } = await heldShiori(t, [done], { lock: fakeLock({ slow: true }) });
  k.agent.send('Please prepare Sat, Apr 3 for us.', { chose: true });
  await until(() => held.length === 1);
  await until(() => lock.requests === 1);
  await next();
  await idleAtOnce(k);
  await tick();
  assert.deepEqual([awake.held, lock.requests, lock.released], [false, 1, 0], 'her turn ended with the request still unanswered: nothing more asked');
  lock.answer(); // the browser grants it now
  await tick();
  assert.deepEqual([awake.held, lock.requests, lock.released], [false, 1, 1], 'let go as it is granted');
});

test("Koe · Realtime: a session opened by a tap keeps the screen on from its open, with nothing said yet, to its close, through Kokoro's turn on what Koe answered, asked for once (U272)", async () => {
  const k = await liveKit([{ heard: 'Where should we eat?', said: 'A taco stand, two minutes ahead.', audio: tone(0.5) }]);
  try {
    const { awake, lock } = await keptOn(k);
    assert.equal(awake.held, false, 'nothing open, nothing running');
    k.agent.tap();
    await until(() => k.agent.live.listening);
    await until(() => awake.held); // open, nothing said yet
    await say(k, 'where-eat');
    await soon(async () => (await k.events(['out.speak'])).length === 1, 8000);
    await soon(async () => (k.sent['model-0'] ?? []).length === 1, 8000);
    assert.match(JSON.stringify(k.sent['model-0']), /taco stand/, "Kokoro's turn on what Koe answered");
    await soon(async () => k.agent.live.state === 'closed', 8000);
    await idleAtOnce(k);
    await until(() => !awake.held);
    assert.equal(lock.requests, 1, 'held once, from its open to its close');
  } finally {
    await k.done();
  }
});

test("Koe · Realtime: a session a reminder opened keeps the screen on by itself once Kokoro's turn on the reminder is over, nothing let go, until its wait for an answer closes it (U272)", async () => {
  const n = await liveKit([{ said: 'Your train leaves in twenty minutes, from platform 4.', audio: tone(0.3) }]);
  try {
    const { awake, lock } = await keptOn(n);
    await n.voice.unlock(); // an earlier tap
    await n.agent.wake({ kind: 'trigger', text: 'Train in 20 minutes', fallbacks: [{ watch: 'train', text: 'Train at 10:40' }] });
    await n.agent.channel.send('kokoro', 'It leaves from platform 4.', 'immediate', 'tool');
    await soon(async () => (await n.events(['out.speak'])).length === 1, 8000);
    assert.equal(n.server.connections().length, 1, 'a session opened to say it');
    assert.notEqual(n.agent.live.state, 'closed');
    assert.equal(n.agent.kokoro.busy, false, "Kokoro's turn on the reminder is over");
    assert.deepEqual([awake.held, lock.released], [true, 0], 'held by the open session alone, nothing let go meanwhile');
    await soon(async () => n.agent.live.state === 'closed', 8000); // its wait for an answer ran out
    await idleAtOnce(n);
    await until(() => !awake.held);
    assert.deepEqual([lock.requests, lock.released], [1, 1], 'held once, until it closed');
  } finally {
    await n.done();
  }
});

test("a reminder that repeats every minute wakes her with GPS off, and each of its wakes keeps the screen on for her turn and lets it go after it (U272; any of her work, U281)", async () => {
  const clock = new ManualClock(at('08:30'));
  /** @type {(() => void)[]} */
  const held = [];
  const k = await agentKit([[done]], { halves: true, agent: { now: clock.now, timeZone: () => LA }, hold: () => new Promise((r) => held.push(() => r(undefined))) });
  fakeSensors(k.registry);
  const live = new Live({ store: k.store, ws: k.ws, registry: k.registry, agent: k.agent, clock, timeZone: () => LA });
  await live.start();
  try {
    const lock = fakeLock();
    const awake = keepAwake({ live, ws: k.ws, agent: k.agent, lock });
    await awake.ready;
    assert.deepEqual([live.on, live.shown, awake.held], [false, true, false], 'GPS off, annai on screen, nothing held');
    await live.setWatch(k.trip, { when: { type: 'every', minutes: 1 }, fallback: 'Stir the pot.' });
    await live.settled();
    for (const [i, t] of ['08:31', '08:32'].entries()) {
      const fired = clock.advanceTo(at(t));
      await until(() => held.length === 1);
      await until(() => awake.held);
      assert.match(JSON.stringify(k.requests.at(-1)), /Stir the pot|every 1 min/, `${t}: her turn on the reminder`);
      held.shift()?.();
      await fired;
      await live.settled();
      await idleAtOnce(k);
      await until(() => !awake.held);
      assert.deepEqual([lock.requests, lock.released], [i + 1, i + 1], t);
    }
  } finally {
    live.dispose();
  }
});

test("a recap written from its own screen keeps the screen on while it is written, with GPS off and Shiori idle: let go once it is written, once it is stopped as the screen is left, and once it fails", async () => {
  /** @type {(() => void)[]} the utility model's calls, each waiting for the test */
  const waiting = [];
  const hold = (/** @type {any} */ c) => (c.model.providerId === 'model-u' ? new Promise((r) => waiting.push(() => r(undefined))) : Promise.resolve());
  const utility = [{ text: '# Big Sur' }, { text: '# Big Sur, again' }, { error: 'auth', status: 401, message: 'invalid x-api-key' }];
  const k = await agentKit([[{ text: '' }]], { halves: true, utility, hold }); // the app's Shiori (main.js)
  const { lock, awake } = await keptOn(k);
  /** The recap screen's write (recap.js), through the keep-awake. @param {AbortSignal} [signal] */
  const write = (signal) => awake.during(writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'en-US', signal }));
  /** A write whose model call waits for the test: held meanwhile. @param {AbortSignal} [signal] @returns {Promise<{ job: Promise<any> }>} */
  const started = async (signal) => {
    const job = write(signal);
    await until(() => waiting.length === 1);
    await until(() => awake.held);
    return { job };
  };
  assert.equal(awake.held, false, 'GPS off, and nothing of hers running');
  const { job: written } = await started();
  waiting.shift()?.();
  assert.equal((await written).text, '# Big Sur');
  await until(() => !awake.held);
  assert.deepEqual([lock.requests, lock.released], [1, 1], 'written: let go');
  const abort = new AbortController();
  const { job: stopped } = await started(abort.signal);
  const stoppedRejects = assert.rejects(stopped);
  abort.abort(); // the screen left (recap.js's hashchange)
  await until(() => !awake.held); // let go at the leave, while the model's call still waits: not at its answer
  assert.deepEqual([lock.requests, lock.released], [2, 2], 'stopped: let go');
  waiting.shift()?.();
  await stoppedRejects;
  assert.equal(await k.ws.readText(k.trip, '/recap.md'), '# Big Sur\n', 'the stopped write wrote nothing');
  const { job: failed } = await started();
  waiting.shift()?.();
  await assert.rejects(failed, /can't reach her model/);
  await until(() => !awake.held);
  assert.deepEqual([lock.requests, lock.released], [3, 3], 'failed: let go');
});

test('the live chip says how things stand, in a few words', () => {
  assert.equal(liveText({ on: false, gps: 'off', activity: 'unknown', fix: null }), 'GPS off');
  assert.equal(liveText({ on: true, gps: 'waiting', activity: 'unknown', fix: null }), 'GPS on · finding you');
  assert.equal(liveText({ on: true, gps: 'unavailable', activity: 'unknown', fix: null }), 'GPS on · no signal');
  assert.equal(liveText({ on: true, gps: 'denied', activity: 'unknown', fix: null }), 'GPS on · no location');
  const now = Date.now();
  assert.equal(liveText({ on: true, gps: 'denied', activity: 'unknown', fix: { lat: 1, lng: 2, at: now - 3_600_000, source: 'manual' } }), 'GPS on'); // a place the user set
  assert.equal(liveText({ on: true, gps: 'ok', activity: 'moving-fast', fix: { lat: 1, lng: 2, at: now, source: 'gps' } }), 'GPS on · moving fast');
  assert.equal(liveText({ on: true, gps: 'ok', activity: 'still', fix: { lat: 1, lng: 2, at: now, source: 'gps' } }), 'GPS on · stopped');
});

test('a GPS position from before the GPS was lost, or too old, is not shown as where you are (B1)', () => {
  const now = Date.now();
  const old = { lat: 36.3715, lng: -121.9017, at: now - 60_000, source: 'gps' };
  assert.equal(liveText({ on: true, gps: 'denied', activity: 'still', fix: old }), 'GPS on · no location');
  assert.equal(liveText({ on: true, gps: 'unavailable', activity: 'moving-fast', fix: old }), 'GPS on · no signal');
  assert.equal(liveText({ on: true, gps: 'ok', activity: 'still', fix: { ...old, at: now - 11 * 60_000 } }), 'GPS on · finding you');
  const live = (/** @type {any} */ o) => ({ on: true, activity: 'still', near: () => ({ name: 'Bixby Creek Bridge', m: 10 }), ...o });
  assert.equal(whereWords(live({ gps: 'denied', fix: old })), "Location isn't allowed for annai. Open Driving to say where you are.");
  assert.equal(whereWords(live({ gps: 'unavailable', fix: old })), 'No GPS signal right now.');
  assert.equal(whereWords(live({ gps: 'ok', fix: { ...old, at: now - 11 * 60_000 } })), 'Finding where you are…');
  assert.equal(whereWords(live({ gps: 'ok', fix: { ...old, at: now } })), 'At Bixby Creek Bridge');
  assert.equal(whereWords(live({ gps: 'denied', fix: { ...old, source: 'manual' } })), 'At Bixby Creek Bridge');
  assert.equal(knownFix({ on: true, gps: 'ok', fix: { ...old, at: now } })?.lat, 36.3715);
  assert.equal(knownFix({ on: true, gps: 'denied', fix: old }), null);
});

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
/** A screen wake lock that counts, and can be let go as the browser does off screen. */
function fakeLock() {
  /** @type {any} */
  let current = null;
  const lock = {
    requests: 0, released: 0,
    async request(/** @type {string} */ type) {
      assert.equal(type, 'screen');
      lock.requests++;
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
/** Shiori, one half or two (koe), whose model calls each wait for the test (held, in turn), with the keep-awake on her and GPS off. @param {any} t @param {any[] | Record<string, any>} script @param {any} [koe] */
async function heldShiori(t, script, koe) {
  useClock(t);
  /** @type {(() => void)[]} */
  const held = [];
  // Koe's calls (two halves) answer at once: only Kokoro's, or the one Shiori's, wait.
  const k = await agentKit([script], { halves: true, ...(koe ? { koe: { type: koe } } : {}), hold: (/** @type {any} */ c) => (c.model.providerId === 'model-0' ? new Promise((r) => held.push(() => r(undefined))) : Promise.resolve()) });
  return { k, held, ...(await keptOn(k)) };
}
/** The keep-awake on a kit's Shiori, as the app makes it (main.js), with GPS off and annai on screen. @param {any} k */
async function keptOn(k) {
  const live = fakeLive({ on: false });
  const lock = fakeLock();
  const awake = keepAwake({ live, ws: k.ws, agent: k.agent, lock });
  await awake.ready;
  return { live, lock, awake };
}

test("with GPS off, the screen is kept on while a turn the traveller started runs, and let go at its end; a turn nobody watches, the setting off or annai off screen keep nothing (the user's U272, 2026-12-06)", async (t) => {
  const { k, held, live, lock, awake } = await heldShiori(t, [done]);
  assert.equal(awake.held, false, 'GPS off and nothing of theirs running');
  // Their line (Prepare this day's tap is one): held while she works on it, let go when her turn ends.
  k.agent.send('Please prepare Sat, Apr 3 for us.', { chose: true });
  await until(() => held.length === 1);
  await until(() => awake.held);
  assert.equal(lock.requests, 1);
  held.shift()?.();
  await idleAtOnce(k);
  await until(() => !awake.held);
  assert.equal(lock.released, 1);
  // A turn nobody watches (a plugin's wake, as a reminder's or a restart's): nothing.
  k.agent.wake({ kind: 'plugin', plugin: 'tides', text: 'Low tide in 30 minutes.' });
  await until(() => held.length === 1);
  await tick();
  assert.equal(awake.held, false, 'a turn nobody watches');
  held.shift()?.();
  await idleAtOnce(k);
  assert.equal(lock.requests, 1);
  // The setting off: nothing.
  await awake.choose(false);
  k.agent.send('And Sunday?');
  await until(() => held.length === 1);
  await tick();
  assert.equal(awake.held, false, 'the setting off');
  held.shift()?.();
  await idleAtOnce(k);
  await awake.choose(true);
  // Off screen: nothing; back on screen while she still works, asked for again.
  live.set({ shown: false });
  k.agent.send('And Monday?');
  await until(() => held.length === 1);
  await tick();
  assert.equal(awake.held, false, 'off screen');
  assert.equal(lock.requests, 1);
  live.set({ shown: true });
  await until(() => awake.held);
  assert.equal(lock.requests, 2);
  held.shift()?.();
  await idleAtOnce(k);
  await until(() => !awake.held);
  assert.equal(lock.released, 2);
});

test("her question's card in a turn of theirs lets the screen go while it waits for them (it waits with no limit), and their answer holds it again until her turn ends (U272)", async (t) => {
  const ask = { toolCalls: [{ name: 'ask', input: { question: 'Lunch near Gull Point or Kestrel Bridge?', options: ['Gull Point', 'Kestrel Bridge'] } }] };
  const { k, held, awake, lock } = await heldShiori(t, [ask, done]);
  k.agent.send('Please prepare Sat, Apr 3 for us.', { chose: true });
  await until(() => held.length === 1);
  await until(() => awake.held);
  held.shift()?.();
  await until(() => k.agent.state.name === 'waiting');
  await until(() => !awake.held);
  assert.equal(lock.released, 1, 'let go while her card waits');
  const [card] = await k.events(['out.ask']);
  k.agent.answer(card.data.id, 'Gull Point');
  await until(() => held.length === 1);
  await until(() => awake.held);
  assert.equal(lock.requests, 2, 'held again once they answer');
  held.shift()?.();
  await idleAtOnce(k);
  await until(() => !awake.held);
});

test("with two halves, Kokoro working behind Koe on the traveller's line keeps the screen on, and lets it go when Kokoro's turn ends; a wake nobody watches doesn't (U272)", async (t) => {
  const koe = { rules: [{ match: 'the user wrote', reply: { toolCalls: [{ name: 'speak', input: { text: "I'll ask Kokoro." } }, { name: 'tell_kokoro', input: { text: 'Prepare Saturday.' } }, { name: 'sleep', input: {} }] } }, { match: '.', reply: sleep }] };
  const { k, held, awake, lock } = await heldShiori(t, { rules: [{ match: '.', reply: sleep }] }, koe);
  await k.agent.split();
  assert.equal(k.agent.koeState, 'text');
  k.agent.send('Please prepare Sat, Apr 3 for us.', { chose: true });
  await until(() => held.length === 1); // Kokoro's call, behind Koe at rest
  await until(() => !k.agent.koe.busy);
  await tick();
  assert.equal(k.agent.kokoro.turning, true);
  assert.equal(awake.held, true, "Kokoro's turn on their line");
  held.shift()?.();
  await idleAtOnce(k);
  await until(() => !awake.held);
  assert.equal(lock.requests, 1, "held once: Koe's turn on their line, then Kokoro's on it, with no let-go between");
  k.agent.wake({ kind: 'plugin', plugin: 'tides', text: 'Low tide in 30 minutes.' });
  await until(() => held.length === 1);
  await tick();
  assert.equal(awake.held, false, 'a wake nobody watches');
  held.shift()?.();
  await idleAtOnce(k);
  assert.equal(lock.requests, 1);
});

test("Koe · Realtime: a live session the traveller speaks into keeps the screen on from their words until it closes, through Kokoro's turn on what Koe answered; one a reminder opened keeps nothing (U272)", async () => {
  // The quiet spell that closes a session: 10 s, 100 ms on the kit's 10 ms second.
  const k = await liveKit([{ heard: 'Where should we eat?', said: 'A taco stand, two minutes ahead.', audio: tone(0.5) }], { voice: { closeAfterSeconds: 10 } });
  try {
    const { awake, lock } = await keptOn(k);
    k.agent.tap();
    await until(() => k.agent.live.listening);
    assert.equal(awake.held, false, 'a session a tap opened, nothing of theirs in it yet');
    await say(k, 'where-eat');
    await soon(async () => awake.held, 8000);
    await soon(async () => (await k.events(['out.speak'])).length === 1, 8000);
    await soon(async () => k.agent.live.state === 'closed', 8000);
    await idleAtOnce(k);
    await until(() => !awake.held);
    assert.equal(lock.requests, 1, 'held once, from their words to the close');
  } finally {
    await k.done();
  }
  const n = await liveKit([{ said: 'Your train leaves in twenty minutes, from platform 4.', audio: tone(0.3) }]);
  try {
    const { lock } = await keptOn(n);
    await n.voice.unlock(); // an earlier tap
    await n.agent.wake({ kind: 'trigger', text: 'Train in 20 minutes', fallbacks: [{ watch: 'train', text: 'Train at 10:40' }] });
    await n.agent.channel.send('kokoro', 'It leaves from platform 4.', 'immediate', 'tool');
    await soon(async () => (await n.events(['out.speak'])).length === 1, 8000);
    await idleAtOnce(n);
    assert.equal(n.server.connections().length, 1, 'a session opened to say it');
    assert.equal(lock.requests, 0, 'a session nobody watches');
  } finally {
    await n.done();
  }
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

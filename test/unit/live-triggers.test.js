import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRIGGERS, margin } from '../../src/core/live/triggers.js';
import { readWatches, saveWatch, removeWatch, expired, newWatchId, watchPath } from '../../src/core/live/watches.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, ensureBaseScopes, createTrip, ME } from '../../src/core/scopes.js';
import { Registry } from '../../src/core/registry.js';
import { PluginHost } from '../../src/core/plugins.js';
import { off } from './live-kit.js';

const T = /** @type {Record<string, import('../../src/core/live/triggers.js').TriggerType>} */ (Object.fromEntries(TRIGGERS.map((t) => [t.type, t])));
const T0 = Date.parse('2026-11-27T10:00:00-08:00');
const BIXBY = { lat: 36.3715, lng: -121.9017 };
const MIN = 60_000;
/** @param {Partial<import('../../src/core/live/triggers.js').Moment>} o @returns {import('../../src/core/live/triggers.js').Moment} */
const moment = (o = {}) => ({ now: T0, fix: null, newFix: false, past: false, live: true, activity: 'unknown', change: null, odometer: 0, stop: null, gap: null, fastEnded: null, fired: () => false, ...o });
/** A moment with a new fix at p, at now. @param {{ lat: number, lng: number }} p @param {number} now @param {Partial<import('../../src/core/live/geo.js').Fix>} [f] @param {Partial<import('../../src/core/live/triggers.js').Moment>} [o] */
const at = (p, now, f = {}, o = {}) => moment({ now, fix: { lat: p.lat, lng: p.lng, accuracy: 10, at: now, speed: null, heading: null, source: 'gps', ...f }, newFix: true, ...o });
/** A look at T0 + age, holding a fix taken at T0 in Bixby. @param {number} age @param {Partial<import('../../src/core/live/geo.js').Fix>} [f] @param {Partial<import('../../src/core/live/triggers.js').Moment>} [o] */
const held = (age, f = {}, o = {}) => moment({ now: T0 + age, fix: { ...BIXBY, accuracy: 10, at: T0, speed: null, heading: null, source: 'gps', ...f }, ...o });

test('each type checks what it is given, in plain words', () => {
  assert.deepEqual(TRIGGERS.map((t) => t.type), ['time', 'every', 'enter', 'leave', 'dwell', 'arrived', 'moved', 'activity']);
  assert.equal(T.time.validate({ at: '2026-11-27T18:00:00-08:00' }), null);
  assert.match(String(T.time.validate({ at: '2026-11-27 18:00' })), /ISO date-time with an offset/);
  assert.match(String(T.every.validate({ minutes: 0 })), /minutes must be a number from 1 to 1440/);
  assert.match(String(T.enter.validate({ lat: 36 })), /lat and lng/);
  assert.match(String(T.enter.validate({ lat: 36, lng: -121, radius: 5 })), /radius is in meters/);
  assert.match(String(T.dwell.validate({ lat: 36, lng: -121 })), /minutes/);
  assert.equal(T.arrived.validate({}), null);
  assert.match(String(T.moved.validate({ km: 0 })), /km must be a number from 0.1 to 1000/);
  assert.match(String(T.activity.validate({ activity: 'running' })), /still, walking or moving-fast/);
  assert.match(String(T.activity.validate({ activity: 'still', edge: 'middle' })), /edge is start or stop/);
  assert.equal(T.enter.describe({ lat: 36.3715, lng: -121.9017, name: 'Bixby Bridge' }), 'on entering Bixby Bridge (200 m)');
  assert.equal(T.moved.describe({ km: 15 }), 'after 15 km travelled');
  assert.equal(T.activity.describe({ activity: 'moving-fast' }), 'when moving fast starts');
  assert.equal(T.time.gps, false);
  assert.equal(T.every.gps, false);
  assert.ok(['enter', 'leave', 'dwell', 'arrived', 'moved', 'activity'].every((k) => T[k].gps));
});

test('time fires at its moment and says when it came due; every counts from when it was set, then from its last firing', () => {
  const w = { at: '2026-11-27T10:00:00-08:00' };
  assert.equal(T.time.check(w, moment({ now: T0 - 1 }), {}), null);
  assert.deepEqual(T.time.check(w, moment({ now: T0 + 5 * MIN }), {}), { text: 'the time came: Fri 2026-11-27 10:00 (GMT-8)', at: T0 });
  assert.equal(T.time.next?.(w, moment(), {}), T0);
  const mem = { set: T0, lastAt: null };
  assert.equal(T.every.check({ minutes: 30 }, moment({ now: T0 + 29 * MIN }), mem), null);
  assert.deepEqual(T.every.check({ minutes: 30 }, moment({ now: T0 + 30 * MIN }), mem), { text: '30 min since you set it', at: T0 + 30 * MIN });
  const later = { set: T0, lastAt: T0 + 30 * MIN };
  assert.equal(T.every.next?.({ minutes: 30 }, moment(), later), T0 + 60 * MIN);
  assert.equal(T.every.check({ minutes: 30 }, moment({ now: T0 + 61 * MIN }), later)?.text, '30 min since it last fired');
});

test('enter and leave: the first fix only says where it is; a crossing fires; jitter in the margin does not', () => {
  const w = { ...BIXBY, radius: 200, name: 'Bixby Bridge' };
  assert.equal(margin(200), 50);
  const mem = {};
  assert.equal(T.enter.check(w, at(off(BIXBY, 0, 1000), T0), mem), null); // first: outside
  assert.equal(T.enter.check(w, at(off(BIXBY, 0, 240), T0 + 5000), mem), null); // in the margin: can't tell
  assert.deepEqual(T.enter.check(w, at(off(BIXBY, 0, 150), T0 + 10_000), mem), { text: 'you entered Bixby Bridge', place: { name: 'Bixby Bridge', lat: 36.3715, lng: -121.9017 } });
  for (const d of [190, 230, 245, 210, 180]) assert.equal(T.enter.check(w, at(off(BIXBY, d, 0), T0 + 20_000), mem), null); // jitter at the edge
  assert.equal(T.enter.check(w, at(off(BIXBY, 0, 600), T0 + 30_000, { accuracy: 500 }), mem), null); // too vague to say
  const out = {};
  T.leave.start?.(w, at(off(BIXBY, 0, 100), T0), out); // set while inside
  assert.equal(T.leave.check(w, at(off(BIXBY, 0, 240), T0 + 5000), out), null);
  assert.deepEqual(T.leave.check(w, at(off(BIXBY, 0, 900), T0 + 10_000), out), { text: 'you left Bixby Bridge, now 900 m away', place: { name: 'Bixby Bridge', lat: 36.3715, lng: -121.9017 } });
  assert.equal(T.leave.check(w, at(off(BIXBY, 0, 950), T0 + 15_000), out), null); // still out: once
  assert.equal(T.enter.check(w, moment({ now: T0 + 40_000, fix: at(BIXBY, T0).fix }), mem), null); // no new fix (a clock check): nothing moves
});

test('dwell fires once per visit after its minutes inside, at a look whose fix finds them inside (U303): none with no fix in the moment, a fix too vague or in the margin; leaving starts again; a catch-up first look does not fire it', () => {
  const w = { ...BIXBY, radius: 200, minutes: 10, name: 'Bixby Bridge' };
  const mem = {};
  T.dwell.start?.(w, at(off(BIXBY, 0, 1000), T0), mem);
  T.dwell.check(w, at(BIXBY, T0 + MIN), mem); // in
  assert.equal(T.dwell.next?.(w, moment({ now: T0 + 2 * MIN }), mem), T0 + 11 * MIN);
  const held = at(BIXBY, T0 + MIN).fix; // the fix of T0 + 1 min: where annai knows they are (live.js gives it for 10 minutes)
  assert.equal(T.dwell.check(w, moment({ now: T0 + 11 * MIN, past: true, fix: held }), mem), null);
  assert.equal(T.dwell.check(w, moment({ now: T0 + 11 * MIN }), mem), null, 'no fix in the moment: annai doesn\'t see them there (on 5e69eca47: told by the clock)');
  assert.equal(T.dwell.check(w, moment({ now: T0 + 11 * MIN, fix: held && { ...held, accuracy: 300 } }), mem), null, 'a fix too vague for the circle');
  assert.equal(T.dwell.check(w, at(off(BIXBY, 0, 230), T0 + 11 * MIN), mem), null, 'in the margin: can\'t tell');
  assert.deepEqual(T.dwell.check(w, moment({ now: T0 + 11 * MIN, fix: held }), mem), { text: "you've been at Bixby Bridge for 10 min", at: T0 + 11 * MIN, place: { name: 'Bixby Bridge', lat: 36.3715, lng: -121.9017 } });
  assert.equal(T.dwell.check(w, moment({ now: T0 + 30 * MIN, fix: held }), mem), null);
  T.dwell.check(w, at(off(BIXBY, 0, 1000), T0 + 31 * MIN), mem); // out
  T.dwell.check(w, at(BIXBY, T0 + 32 * MIN), mem); // in again
  assert.equal(T.dwell.check(w, moment({ now: T0 + 42 * MIN, fix: at(BIXBY, T0 + 32 * MIN).fix }), mem)?.at, T0 + 42 * MIN);
});

test('arrived: stopped for its minutes somewhere new, told while annai knows where they are (U303: a fix in the moment); not where it was set, and not the same spot twice', () => {
  const w = { minutes: 5 };
  const mem = {};
  T.arrived.start?.(w, at(BIXBY, T0), mem); // set while parked at Bixby
  const here = { ...BIXBY, since: T0 };
  assert.equal(T.arrived.check(w, at(BIXBY, T0 + 10 * MIN, {}, { stop: here }), mem), null);
  const nepenthe = { lat: 36.2213, lng: -121.7567, since: T0 + 30 * MIN };
  /** A look at Nepenthe's stop at now, with a fix there. @param {number} now */
  const seen = (now) => at(nepenthe, now, {}, { stop: nepenthe });
  assert.equal(T.arrived.next?.(w, moment({ now: T0 + 31 * MIN, stop: nepenthe }), mem), T0 + 35 * MIN);
  assert.equal(T.arrived.check(w, seen(T0 + 34 * MIN), mem), null);
  assert.equal(T.arrived.check(w, moment({ now: T0 + 35 * MIN, stop: nepenthe }), mem), null, 'no fix in the moment: the stop is only the last point annai kept (on 5e69eca47: told)');
  const f = T.arrived.check(w, seen(T0 + 35 * MIN), mem);
  assert.equal(f?.text, "you've stopped for 5 min somewhere new");
  assert.deepEqual(f?.place, { lat: 36.2213, lng: -121.7567 });
  assert.equal(T.arrived.check(w, at(nepenthe, T0 + 50 * MIN, {}, { stop: { ...nepenthe, since: T0 + 40 * MIN } }), mem), null); // the same spot again
});

test('arrived set with nothing to measure from (no fix, no stop): the first fix it sees is where it was set, so the stop there is never new, and one 600 m on is; the place of its last firing, when it has one, is still what it measures from', () => {
  const w = { minutes: 5 };
  const mem = {};
  T.arrived.start?.(w, moment(), mem); // GPS just on, or a page start: no fix and no stop yet
  const here = { ...BIXBY, since: T0 };
  assert.equal(T.arrived.check(w, at(BIXBY, T0, {}, { stop: here }), mem), null);
  assert.equal(T.arrived.check(w, at(BIXBY, T0 + 10 * MIN, {}, { stop: here }), mem), null, 'on 603c63721: "you\'ve stopped for 10 min somewhere new"');
  const on = { ...off(BIXBY, 0, 600), since: T0 + 20 * MIN };
  assert.equal(T.arrived.check(w, at(on, T0 + 25 * MIN, {}, { stop: on }), mem)?.text, "you've stopped for 5 min somewhere new");
  const told = { lastPlace: { lat: BIXBY.lat, lng: BIXBY.lng } }; // a page start after it was told at Bixby (Live.#memFor), no fix kept
  assert.equal(T.arrived.check(w, at(on, T0 + 25 * MIN, {}, { stop: on }), told)?.text, "you've stopped for 5 min somewhere new", 'from Bixby, not from the first fix');
});

test('arrived with nothing to measure from takes only a good fix (100 m or better, a place given by hand counts as its 50 m) as where it was set: a coarse one, 800 m from the stop they sit at, is no place to count from', () => {
  const w = { minutes: 5 };
  const here = { ...BIXBY, since: T0 }; // a good stop in Bixby, 6 min old
  const coarse = at(off(BIXBY, 800, 0), T0 + 6 * MIN, { accuracy: 1500 }, { stop: here });
  const mem = {};
  assert.equal(T.arrived.check(w, coarse, mem), null, 'on a540ead1f: "you\'ve stopped for 6 min somewhere new" at once');
  assert.equal(mem.from, undefined, 'nothing seeded: it waits for a good fix');
  assert.equal(T.arrived.check(w, at(off(BIXBY, 800, 0), T0 + 7 * MIN, { accuracy: 101 }, { stop: here }), mem), null, '101 m is not good');
  assert.equal(mem.from, undefined);
  assert.equal(T.arrived.check(w, at(BIXBY, T0 + 8 * MIN, { accuracy: 100 }, { stop: here }), mem), null);
  assert.deepEqual(mem.from, { lat: BIXBY.lat, lng: BIXBY.lng }, '100 m is');
  const given = {};
  assert.equal(T.arrived.check(w, at(BIXBY, T0 + 8 * MIN, { accuracy: 50, source: 'manual' }, { stop: here }), given), null);
  assert.deepEqual(given.from, { lat: BIXBY.lat, lng: BIXBY.lng }, 'a place they gave');
  const told = { lastPlace: { lat: BIXBY.lat, lng: BIXBY.lng } };
  const on = { ...off(BIXBY, 0, 600), since: T0 };
  // 300 m wide: too vague to be where it was set, but it places them within 500 m of the stop (a 1500 m one tells nothing: the width test below)
  assert.equal(T.arrived.check(w, at(on, T0 + 6 * MIN, { accuracy: 300 }, { stop: on }), told)?.text, "you've stopped for 6 min somewhere new", 'the place of its last firing is the reference even for a fix too vague to be where it was set (300 m wide)');
});

test("arrived starts from the fix annai holds only when it is good (100 m or better), a page start's last point kept held to the same bar: a coarse one, 800 m from the good stop they sit at, seeds nothing, and the first good fix after it is where it was set; the engine's stop never seeds", () => {
  const w = { minutes: 5 };
  const here = { ...BIXBY, since: T0 }; // a good stop in Bixby
  const coarse = at(off(BIXBY, 800, 0), T0 + 6 * MIN, { accuracy: 1500 }, { stop: here });
  const mem = {};
  T.arrived.start?.(w, coarse, mem);
  assert.equal(mem.from, undefined, 'on c84e02998: from the coarse reading, so Bixby, where they sit, was "somewhere new"');
  assert.equal(T.arrived.check(w, coarse, mem), null);
  assert.equal(mem.from, undefined);
  assert.equal(T.arrived.check(w, at(BIXBY, T0 + 7 * MIN, { accuracy: 10 }, { stop: here }), mem), null, 'the first good fix, in Bixby, is where it was set: not new');
  assert.deepEqual(mem.from, { lat: BIXBY.lat, lng: BIXBY.lng });
  const wide = {};
  T.arrived.start?.(w, at(off(BIXBY, 800, 0), T0 + 6 * MIN, { accuracy: 101 }), wide);
  assert.equal(wide.from, undefined, '101 m is not good');
  const good = {};
  T.arrived.start?.(w, at(off(BIXBY, 800, 0), T0 + 6 * MIN, { accuracy: 100 }, { stop: here }), good);
  assert.deepEqual(good.from, off(BIXBY, 800, 0), '100 m is: the fix, not the stop');
  const lastKept = (/** @type {number} */ accuracy) => moment({ now: T0 + 6 * MIN, past: true, fix: { ...off(BIXBY, 800, 0), accuracy, at: T0, speed: null, heading: null, source: 'gps' } });
  const vague = {};
  T.arrived.start?.(w, lastKept(1500), vague);
  assert.equal(vague.from, undefined, "a page start's last point kept, vaguer than 100 m, seeds nothing (on 1846f2512: it was the place it was set at, any accuracy; C570)");
  const kept = {};
  T.arrived.start?.(w, lastKept(100), kept);
  assert.deepEqual(kept.from, off(BIXBY, 800, 0), "a page start's last point kept of 100 m or better is where it was set, of any age");
  const stopOnly = {};
  T.arrived.start?.(w, moment({ stop: here }), stopOnly);
  assert.equal(stopOnly.from, undefined, 'the engine\'s stop alone seeds nothing (on 1846f2512: the stop kept through the silence): a vague reading can make one, and one from before a lock can be far from them');
  assert.equal(T.arrived.check(w, at(BIXBY, T0 + 7 * MIN, { accuracy: 10 }, { stop: here }), stopOnly), null, 'the first good fix is where it was set');
  assert.deepEqual(stopOnly.from, { lat: BIXBY.lat, lng: BIXBY.lng });
});

test('arrived keeps where it was set (setAt, which Live keeps in its file): a good fix held at its start, else the first good fix check sees; a page start\'s last point kept counts, but not as where it was set; a stored place comes first, and where it was last told before it', () => {
  const w = { minutes: 5 };
  const set = {};
  T.arrived.start?.(w, held(0), set);
  assert.deepEqual(set.from, BIXBY);
  assert.deepEqual(set.setAt, BIXBY, 'where it was set');
  const first = {};
  assert.equal(T.arrived.check(w, held(0, {}, { stop: { ...BIXBY, since: T0 } }), first), null);
  assert.deepEqual(first.setAt, BIXBY, 'the first good fix check sees');
  const page = {};
  T.arrived.start?.(w, held(3_600_000, {}, { past: true }), page);
  assert.deepEqual(page.from, BIXBY, "a page start's last point kept, an hour old (C570)");
  assert.equal(page.setAt, undefined, 'but not as where it was set');
  const S = off(BIXBY, 800, 0);
  const stored = { setAt: { lat: S.lat, lng: S.lng } };
  T.arrived.start?.(w, held(0, {}, { past: true }), stored);
  assert.deepEqual(stored.from, S, 'where it was set, from its file, before the point kept (on e28ff72f5: the point kept)');
  const told = { setAt: { lat: S.lat, lng: S.lng }, lastPlace: { lat: BIXBY.lat, lng: BIXBY.lng } };
  T.arrived.start?.(w, held(0, {}, { past: true }), told);
  assert.equal(told.from, undefined, 'where it was last told comes first (check reads it)');
  const on = { ...off(BIXBY, 0, 600), since: T0 };
  assert.equal(T.arrived.check(w, at(on, T0 + 5 * MIN, {}, { stop: on }), told)?.text, "you've stopped for 5 min somewhere new", 'from Bixby, not from where it was set, 800 m from here');
  const broken = { setAt: { lat: 'x' } };
  T.arrived.start?.(w, held(0), broken);
  assert.deepEqual(broken.setAt, BIXBY, 'a stored place that is none is replaced');
});

test('arrived is told only when the fix places them within 500 m of the stop, counting its width: a coarse reading can keep or make a stop where they are not', () => {
  const w = { minutes: 5 };
  const stop = { ...BIXBY, since: T0 };
  const look = (/** @type {number} */ accuracy) => T.arrived.check(w, at(BIXBY, T0 + 5 * MIN, { accuracy }, { stop }), { from: off(BIXBY, 0, -1000) });
  assert.equal(look(499)?.text, "you've stopped for 5 min somewhere new");
  assert.equal(look(500), null, 'on e28ff72f5: told at any width');
  const near = T.arrived.check(w, at(off(BIXBY, 300, 0), T0 + 5 * MIN, { accuracy: 150 }, { stop }), { from: off(BIXBY, 0, -1000) });
  assert.equal(near?.text, "you've stopped for 5 min somewhere new", '300 m off and 150 m wide');
  assert.equal(T.arrived.check(w, at(off(BIXBY, 400, 0), T0 + 5 * MIN, { accuracy: 150 }, { stop }), { from: off(BIXBY, 0, -1000) }), null, '400 m off and 150 m wide');
});

test('moved counts the odometer from where the watch began counting; activity fires on its edge', () => {
  assert.equal(T.moved.check({ km: 15 }, moment({ odometer: 24.9 }), { km0: 10 }), null);
  assert.deepEqual(T.moved.check({ km: 15 }, moment({ odometer: 25.2 }), { km0: 10 }), { text: 'you have travelled 15.2 km since this watch last started counting' });
  assert.doesNotMatch(T.moved.summary, /wake/);
  const start = { activity: 'moving-fast' };
  const stop = { activity: 'moving-fast', edge: 'stop' };
  assert.equal(T.activity.check(start, moment(), {}), null);
  assert.deepEqual(T.activity.check(start, moment({ change: { from: 'unknown', to: 'moving-fast' } }), {}), { text: 'the activity is now moving fast (it was not known yet)' });
  assert.equal(T.activity.check(stop, moment({ change: { from: 'unknown', to: 'moving-fast' } }), {}), null);
  assert.deepEqual(T.activity.check(stop, moment({ change: { from: 'moving-fast', to: 'still' } }), {}), { text: 'the activity is now still (it was moving fast)' });
});

test('moved says where it counts from when a place is near, the last firing\'s over where it was set; a record without or with a broken setAt is as before', () => {
  const near = (/** @type {{ lat: number }} */ p) => (p.lat === 1 ? { name: 'Old Harbor' } : p.lat === 2 ? { name: 'Half Moon Diner' } : null);
  const here = { lat: 3, lng: 3, accuracy: 5, at: T0, speed: null, heading: null, source: /** @type {const} */ ('gps') };
  const text = (/** @type {any} */ mem) => /** @type {any} */ (T.moved.check({ km: 1 }, moment({ odometer: 2, near, fix: here }), mem)).text;
  assert.match(text({ km0: 0, setAt: { lat: 1, lng: 1 } }), /km since near Old Harbor$/);
  assert.match(text({ km0: 0, setAt: { lat: 1, lng: 1 }, lastPlace: { lat: 2, lng: 2 } }), /km since near Half Moon Diner$/);
  assert.match(text({ km0: 0, setAt: { lat: 9, lng: 9 } }), /km since this watch last started counting$/, 'no place near');
  assert.match(text({ km0: 0 }), /km since this watch last started counting$/);
  assert.match(text({ km0: 0, setAt: { lat: 'x', lng: null } }), /km since this watch last started counting$/);
  assert.deepEqual(/** @type {any} */ (T.moved.check({ km: 1 }, moment({ odometer: 2, near, fix: here }), { km0: 0 })).place, { lat: 3, lng: 3 }, 'where it fired, for the next');
});

test('moving fast starting again under 5 minutes after it ended (Live says when) is the same drive; stopping still fires; a long stop before the watch was set is no reason to stay quiet', () => {
  const start = { activity: 'moving-fast' };
  const stop = { activity: 'moving-fast', edge: 'stop' };
  const walked = { from: 'still', to: 'walking' };
  const again = { from: 'still', to: 'moving-fast' };
  assert.equal(T.activity.check(start, moment({ now: T0 + 5 * MIN - 1, change: again, fastEnded: T0 }), {}), null, 'a red light');
  assert.ok(T.activity.check(start, moment({ now: T0 + 5 * MIN, change: again, fastEnded: T0 }), {}), 'five minutes after it ended');
  assert.ok(T.activity.check(start, moment({ now: T0 + 60 * MIN, change: { from: 'walking', to: 'moving-fast' }, fastEnded: T0 }), {}), 'parked an hour, walked 3 minutes, then drove');
  assert.ok(T.activity.check(start, moment({ now: T0, change: again, fastEnded: null }), {}), 'no drive before');
  assert.ok(T.activity.check(stop, moment({ now: T0 + MIN, change: { from: 'moving-fast', to: 'still' }, fastEnded: T0 + MIN }), {}), 'watches on stopping fire as they did');
  assert.ok(T.activity.check({ activity: 'walking' }, moment({ now: T0 + MIN, change: walked, fastEnded: T0 }), {}), 'only moving fast has the rule');
});

test("a stored watch file never carries `prepared`: a file that says it is a piece is read as an ordinary watch (plan ahead: only the plan's own watches say a piece as written)", async () => {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  const host = new PluginHost({ registry, workspace: ws, importModule: (/** @type {string} */ u) => import(u) });
  await host.addBuiltin(new URL('../../src/plugins/core-schemas/index.js', import.meta.url).href);
  const trip = await createTrip(ws, { title: 'Big Sur' });
  const w = { id: 'w-forged', owner: 'shiori', when: { type: 'moved', km: 15 }, repeat: true, fallback: 'Look out for Point Sur on the right.', created: '2026-11-27T17:00:00.000Z' };
  await ws.write(trip, '/watches/w-forged.json', { ...w, prepared: { path: '/trip/plan/point-sur.json', title: 'Point Sur' } }, { author: 'shiori' });
  assert.deepEqual((await readWatches(ws, trip)).watches, [{ ...w, path: '/watches/w-forged.json' }]);
});

test('watch records: kept as /watches/<id>.json with a format check; broken ones are counted, not read', async () => {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  const host = new PluginHost({ registry, workspace: ws, importModule: (/** @type {string} */ u) => import(u) });
  await host.addBuiltin(new URL('../../src/plugins/core-schemas/index.js', import.meta.url).href);
  const trip = await createTrip(ws, { title: 'Big Sur' });
  const id = newWatchId();
  assert.match(id, /^w-/);
  const w = { id, owner: 'shiori', when: { type: 'moved', km: 15 }, repeat: true, fallback: 'Look out for Point Sur on the right.', created: '2026-11-27T17:00:00.000Z' };
  await saveWatch(ws, trip, w, 'shiori');
  await saveWatch(ws, ME, { ...w, id: 'w-me' }, 'shiori');
  await assert.rejects(saveWatch(ws, trip, /** @type {any} */ ({ ...w, id: 'w-bad', fallback: '' }), 'shiori'), /fallback/);
  await assert.rejects(saveWatch(ws, trip, /** @type {any} */ ({ ...w, id: 'w-bad', expires: 'tomorrow' }), 'shiori'), /expires/);
  await ws.write(trip, '/watches/broken.json', 'not json', { author: 'shiori', type: 'text/plain' });
  await ws.write(trip, '/watches/sub/x.json', { id: 'x' }, { author: 'shiori' });
  const got = await readWatches(ws, trip);
  assert.deepEqual(got.watches, [{ ...w, path: watchPath(id) }]);
  assert.equal(got.broken, 1);
  assert.equal((await readWatches(ws, ME)).watches[0].id, 'w-me');
  await removeWatch(ws, trip, got.watches[0]);
  assert.deepEqual((await readWatches(ws, trip)).watches, []);
  await removeWatch(ws, trip, got.watches[0]); // already gone: no error
  assert.equal(expired({ ...w, expires: '2026-11-27T10:00:00-08:00' }, T0), true);
  assert.equal(expired({ ...w, expires: '2026-11-27T10:00:00-08:00' }, T0 - 1), false);
  assert.equal(expired(w, T0), false);
});

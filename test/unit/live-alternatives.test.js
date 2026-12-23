// Plan ahead, part 3: other places, on the live engine (docs/superpowers/specs/2026-12-01-plan-ahead-3-alternatives-design.md, §3.3). An arrival is
// spent only for the place it was made at, so an item whose place is swapped for another arrives again there and says its piece. The arrival's time
// inside (its 5 minutes) is time annai has seen them inside the circle, across silences of up to 10 minutes (a fix stands for FRESH_MS): a plan load
// starts a one-time watch without memory when its place changed, the watch is new or the trip in play changed (live.js #loadPlan), so no count outlives
// a change of place, and a change elsewhere in the plan keeps it; a new fix that isn't inside the circle starts it over, and so does the first fix after
// annai had lost them (none for more than 10 minutes, or none at all: a page start, GPS switched off and on at any length; CHECK.arrived), each time
// from the next new fix inside; a place given by hand stands until a GPS fix, so no gap after it starts it over; it holds nothing of the item's time,
// as the window is read where the count is (it gates the arrival, and the 5 minutes count from the later of the first fix inside and its opening).
// A made-up day: lunch 12:00–13:00 at Cliffside Diner, with Harbour Grill 4 km on (farther than off plan's 3 km) and Dune Café 150 m
// away (inside the diner's 300 m circle) as its other places, then Gull Point at 14:30. The swap is written here as the file stands after it (swapPlace
// writes the item whole), so the engine's side is tested on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, at, iso, off, LA, MONTEREY } from './live-kit.js';
import { logEvent } from '../../src/core/events.js';
import { PluginHost } from '../../src/core/plugins.js';

const CLIFF = { name: 'Cliffside Diner', ...off(MONTEREY, 0, -40_000) };
const HARBOUR = { name: 'Harbour Grill', ...off(CLIFF, 0, -4_000) };
const DUNE = { name: 'Dune Café', ...off(CLIFF, 150, 0) };
const GULL = { name: 'Gull Point', ...off(CLIFF, 0, -14_200) };
const PIECES = {
  cliff: 'Ask for the window seats; the chowder is the thing here.',
  harbour: 'Harbour Grill sits on the old ferry pier; the fish soup is the thing here.',
  dune: 'Dune Café is the blue hut behind the dunes; take the sandwiches to the beach.',
};
const T = (/** @type {string} */ hhmm) => ({ at: iso(hhmm), tz: LA });
/** Each place as the item's where and what. */
const AT = {
  cliff: { title: 'Lunch at Cliffside Diner', place: CLIFF, piece: PIECES.cliff },
  harbour: { title: 'Lunch at Harbour Grill', place: HARBOUR, piece: PIECES.harbour },
  dune: { title: 'Lunch at Dune Café', place: DUNE, piece: PIECES.dune },
};
/** Lunch at one place, with the others as its other places. @param {Record<string, any>} here @param {Record<string, any>[]} others */
const lunch = (here, ...others) => ({ kind: 'meal', fixed: false, start: T('12:00'), end: T('13:00'), ...here, alternatives: others });
const GULL_ITEM = { title: 'Gull Point', fixed: false, start: T('14:30'), end: T('15:00'), place: GULL };
const PLAN = { lunch: lunch(AT.cliff, AT.harbour, AT.dune), gull: GULL_ITEM };

/** The traveller's swap, as the file stands after it. @param {any} k @param {Record<string, any>} item */
const swapTo = async (k, item) => {
  await k.ws.write(k.trip, '/plan/lunch.json', { id: 'lunch', ...item }, { author: 'user' });
  await k.settle();
};
/** Her patch, the files plugin's own tool, with its guard (what was found for an old place goes unless her patch gives it). @param {any} k @param {object} changes */
const patchHers = async (k, changes) => {
  await new PluginHost({ registry: k.registry, workspace: k.ws, importModule: (/** @type {string} */ u) => import(u) }).addBuiltin(new URL('../../src/plugins/files/index.js', import.meta.url).href);
  const patch = k.registry.list('tool').find((/** @type {any} */ x) => x.name === 'patch');
  await patch.run({ path: '/trip/plan/lunch.json', changes }, { trip: k.trip });
  await k.settle();
};
/** The lunch's arrivals logged as fired: when, and where each was made. @param {any} k */
const arrivals = async (k) => (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.watch === 'plan:lunch:arrived').map((/** @type {any} */ e) => e.data.place?.name ?? null);
/** What annai was handed to say for the lunch's arrival: the text. @param {any} k */
const said = (k) => k.agent.reminders.filter((/** @type {any} */ r) => r.watch === 'plan:lunch:arrived').map((/** @type {any} */ r) => r.text);
/** Her wakes for an arrival. @param {any} k */
const arrivalWakes = (k) => k.agent.wakes.filter((/** @type {any} */ w) => /you arrived at/.test(String(w.text)));
/** At the diner from 11:58, stopped there: its arrival, and its piece. @param {any} k */
const atCliff = async (k) => {
  await k.stay(CLIFF, at('11:58'), at('12:02'));
  assert.deepEqual(await arrivals(k), ['Cliffside Diner']);
};

test("after a swap made at the first place, arriving at the new one makes its arrival again: its piece said as written, with no wake (no model request), and a firing logged with the new place (part 3, §3.3)", async () => {
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  assert.deepEqual(said(k), [PIECES.cliff]);
  const wakes = k.agent.wakes.length;
  await swapTo(k, lunch(AT.harbour, AT.cliff, AT.dune)); // full: Harbour Grill instead
  assert.deepEqual(said(k), [PIECES.cliff], 'nothing is said for the swap');
  await k.drive(CLIFF, HARBOUR, at('12:03'), at('12:08'));
  await k.stay(HARBOUR, at('12:08'), at('12:11'));
  assert.deepEqual(said(k), [PIECES.cliff, PIECES.harbour]);
  assert.deepEqual(k.agent.reminders.at(-1), { watch: 'plan:lunch:arrived', text: PIECES.harbour, prepared: { path: '/trip/plan/lunch.json', title: 'Lunch at Harbour Grill' }, scope: k.trip, aloud: true });
  assert.equal(k.agent.wakes.length, wakes, 'nobody is woken: annai says the piece itself');
  const fired = (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.watch === 'plan:lunch:arrived');
  assert.deepEqual(fired.map((/** @type {any} */ e) => e.data.place), [{ name: 'Cliffside Diner', lat: CLIFF.lat, lng: CLIFF.lng }, { name: 'Harbour Grill', lat: HARBOUR.lat, lng: HARBOUR.lng }]);
  // Spent there: staying on says nothing more.
  await k.stay(HARBOUR, at('12:20'), at('12:22'));
  assert.equal(said(k).length, 2);
  k.live.dispose();
});

test("online, a swapped-in place with no piece wakes her at its arrival, naming it; offline, annai says its own arrival line there (part 3, §3.3, §3.6)", async () => {
  const bare = { title: 'Lunch at Harbour Grill', place: HARBOUR };
  const on = await liveKit({ plan: PLAN });
  await atCliff(on);
  await swapTo(on, lunch(bare, AT.cliff, AT.dune));
  await on.drive(CLIFF, HARBOUR, at('12:03'), at('12:08'));
  await on.stay(HARBOUR, at('12:08'), at('12:11'));
  assert.equal(arrivalWakes(on).length, 1);
  assert.match(String(arrivalWakes(on)[0].text), /^Plan: you arrived at Harbour Grill for "Lunch at Harbour Grill" \(12:00\)\. The on-the-day skill says what to say\.$/);
  on.live.dispose();
  const off_ = await liveKit({ plan: PLAN });
  await atCliff(off_);
  await swapTo(off_, lunch(bare, AT.cliff, AT.dune));
  off_.sensors.online(false);
  await off_.settle();
  await off_.drive(CLIFF, HARBOUR, at('12:03'), at('12:08'));
  await off_.stay(HARBOUR, at('12:08'), at('12:11'));
  assert.deepEqual(said(off_), [PIECES.cliff, 'Harbour Grill: Lunch at Harbour Grill.']);
  assert.equal(arrivalWakes(off_).length, 0, 'no connection: not sent');
  // Held, not dropped: the wake goes once the connection is back.
  off_.sensors.online(true);
  await off_.settle();
  assert.equal(arrivalWakes(off_).length, 1);
  assert.match(String(arrivalWakes(off_)[0].text), /Plan: you arrived at Harbour Grill for "Lunch at Harbour Grill" \(12:00\)/);
  off_.live.dispose();
});

test("an arrival is spent for the place's lat, lng and name: renamed at the same point it is a new place and comes again; two places at one point arrive each (part 3, §3.3: draft 2's \"moves or is renamed\"; the final review's code-1 F4)", async () => {
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  // Her patch gives the place whole, and the piece again: a new name makes it another place, and the old place's piece goes unless she gives it.
  await patchHers(k, { place: { ...CLIFF, name: 'Cliffside Diner & Bar' }, piece: PIECES.cliff });
  await k.stay(CLIFF, at('12:10'), at('12:16'));
  assert.deepEqual(said(k), [PIECES.cliff, PIECES.cliff], 'a rename at the same point is another place: its piece again on arriving there');
  assert.deepEqual(await arrivals(k), ['Cliffside Diner', 'Cliffside Diner & Bar']);
  await k.stay(CLIFF, at('12:20'), at('12:24'));
  assert.equal(said(k).length, 2, 'spent for the new name');
  k.live.dispose();
  // Two stalls in one hall, both at the hall's point: switching from the first to the second, the second's arrival and piece come.
  const hall = { ...off(CLIFF, 0, -500) };
  const stall = (/** @type {string} */ n) => ({ title: `Lunch at ${n}`, place: { name: n, ...hall }, piece: `${n} is the one by the stairs.` });
  const two = await liveKit({ plan: { ...PLAN, lunch: lunch(stall('Noodle Stall'), stall('Dumpling Stall')) } });
  await two.stay(hall, at('11:58'), at('12:02'));
  assert.deepEqual(said(two), ['Noodle Stall is the one by the stairs.']);
  await swapTo(two, lunch(stall('Dumpling Stall'), stall('Noodle Stall')));
  assert.deepEqual(said(two), ['Noodle Stall is the one by the stairs.', 'Dumpling Stall is the one by the stairs.']);
  assert.deepEqual(await arrivals(two), ['Noodle Stall', 'Dumpling Stall']);
  two.live.dispose();
  // An old firing with no place, as a log may hold one: spent, wherever the item now is.
  const old = await liveKit({ plan: { ...PLAN, lunch: lunch(AT.harbour, AT.cliff) } });
  await logEvent(old.store, old.trip, { type: 'trigger.fired', actor: 'system', data: { watch: 'plan:lunch:arrived', type: 'plan', event: 'arrived', owner: 'system', text: 'Plan: you arrived' } }, at('08:40'));
  await old.restart();
  await old.stay(HARBOUR, at('12:00'), at('12:06'));
  assert.deepEqual(said(old), []);
  old.live.dispose();
});

test("a restart after both arrivals: spent for the second, as the log's last firing says (part 3, §3.3)", async () => {
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  await swapTo(k, lunch(AT.harbour, AT.cliff, AT.dune));
  await k.drive(CLIFF, HARBOUR, at('12:03'), at('12:08'));
  await k.stay(HARBOUR, at('12:08'), at('12:11'));
  assert.deepEqual(said(k), [PIECES.cliff, PIECES.harbour]);
  await k.restart();
  await k.stay(HARBOUR, at('12:12'), at('12:18'));
  assert.deepEqual(said(k), [PIECES.cliff, PIECES.harbour]);
  assert.deepEqual(await arrivals(k), ['Cliffside Diner', 'Harbour Grill']);
  k.live.dispose();
});

test("swapped to a place within 300 m of where they stand, stopped there: its arrival at the next look, so its piece is said as they choose it (part 3, §3.3)", async () => {
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  await k.stay(CLIFF, at('12:03'), at('12:06'));
  await swapTo(k, lunch(AT.dune, AT.harbour, AT.cliff)); // the look the plan's change makes, with the last fix still fresh
  assert.deepEqual(said(k), [PIECES.cliff, PIECES.dune]);
  assert.deepEqual(await arrivals(k), ['Cliffside Diner', 'Dune Café']);
  k.live.dispose();
});

test("a swap restarts the arrival's time inside: a car that sat at the first place, a minute later driving past the swapped-in one 150 m on, is not told it arrived; parked there later, it is (part 3, §3.3; the review's tests-live F1)", async () => {
  const east = (/** @type {number} */ m) => off(CLIFF, m, 0);
  const k = await liveKit({ plan: PLAN });
  await atCliff(k); // the diner's arrival from 11:58; its circle and Dune Café's overlap, so the car has been inside both
  await k.stay(CLIFF, at('12:02:10'), at('12:03'));
  await k.drive(CLIFF, east(330), at('12:03:05'), at('12:04')); // 6 m/s, past the café (150 m) and 180 m beyond it, still inside its circle
  await swapTo(k, lunch(AT.dune, AT.harbour, AT.cliff));
  await k.drive(east(330), east(1330), at('12:04:05'), at('12:05:10')); // on, out of the circle
  assert.deepEqual(said(k), [PIECES.cliff], 'driving past is no arrival, however long it sat inside the circle before the swap');
  assert.deepEqual(await arrivals(k), ['Cliffside Diner']);
  // Back, parked at the café: its arrival comes by the stop as ever.
  await k.drive(east(1330), DUNE, at('12:06'), at('12:08'));
  await k.stay(DUNE, at('12:08:10'), at('12:11'));
  assert.deepEqual(said(k), [PIECES.cliff, PIECES.dune]);
  k.live.dispose();
  // The control: the same pass with no stop at the diner before the swap.
  const c = await liveKit({ plan: PLAN });
  await c.drive(east(-2000), CLIFF, at('11:58'), at('12:03'));
  await c.drive(CLIFF, east(330), at('12:03:05'), at('12:04'));
  await swapTo(c, lunch(AT.dune, AT.harbour, AT.cliff));
  await c.drive(east(330), east(1330), at('12:04:05'), at('12:05:10'));
  assert.deepEqual(await arrivals(c), []);
  c.live.dispose();
});

/** East of the diner, along the line through the café (150 m on). @param {number} m */
const east = (m) => off(CLIFF, m, 0);

test("a swap away and back, then a third swap as the car drives through the café: the count from before the diner was spent is not carried over, so there is no arrival until it parks there (part 3, §3.3: each swap starts the count over, as the place changes; the re-review's Opus F1)", async () => {
  const toCafe = () => swapTo(k, lunch(AT.dune, AT.harbour, AT.cliff));
  const toDiner = () => swapTo(k, lunch(AT.cliff, AT.harbour, AT.dune));
  const k = await liveKit({ plan: PLAN });
  await atCliff(k); // the diner's arrival at 12:02, its piece said; its circle and the café's overlap
  await k.drive(CLIFF, east(250), at('12:02:10'), at('12:02:40')); // off the stop (within 100 m of it the stop itself arrives them at a swap, by design)
  await toCafe();
  await k.drive(east(250), east(400), at('12:02:45'), at('12:03:30')); // moving about inside the café's circle: its count starts
  await toDiner(); // spent for the diner: the checks skip its arrival, and the café's count would have stood
  await k.drive(east(400), east(2000), at('12:03:35'), at('12:06'));
  await k.drive(east(2000), east(330), at('12:30'), at('12:31')); // back, inside the café's circle as the third swap is made
  await toCafe();
  await k.drive(east(330), east(-1000), at('12:31:05'), at('12:32:30')); // on through, moving: no 5 minutes inside, no stop
  assert.deepEqual(said(k), [PIECES.cliff], 'driving through is no arrival, whatever an earlier stretch counted');
  assert.deepEqual(await arrivals(k), ['Cliffside Diner']);
  await k.drive(east(-1000), DUNE, at('12:33'), at('12:36'));
  await k.stay(DUNE, at('12:36:10'), at('12:39'));
  assert.deepEqual(said(k), [PIECES.cliff, PIECES.dune], 'parked at the café: its arrival and piece');
  k.live.dispose();
  // The control: the same route with neither the switch back nor the third swap (passes without the fix too: the count ends at the first fix outside the circle).
  const c = await liveKit({ plan: PLAN });
  await atCliff(c);
  await c.drive(CLIFF, east(250), at('12:02:10'), at('12:02:40'));
  await swapTo(c, lunch(AT.dune, AT.harbour, AT.cliff));
  await c.drive(east(250), east(400), at('12:02:45'), at('12:03:30'));
  await c.drive(east(400), east(2000), at('12:03:35'), at('12:06'));
  await c.drive(east(2000), east(330), at('12:30'), at('12:31'));
  await c.drive(east(330), east(-1000), at('12:31:05'), at('12:32:30'));
  assert.deepEqual(said(c), [PIECES.cliff]);
  await c.drive(east(-1000), DUNE, at('12:33'), at('12:36'));
  await c.stay(DUNE, at('12:36:10'), at('12:39'));
  assert.deepEqual(said(c), [PIECES.cliff, PIECES.dune]);
  c.live.dispose();
});

test("a place changed before any arrival: the time spent creeping inside the first place's circle is not counted for the second, so driving on past it is no arrival (part 3, §3.3: the swap starts the count over; the design check's P2)", async () => {
  const k = await liveKit({ plan: PLAN });
  await k.drive(east(-250), east(250), at('11:58'), at('12:02:30')); // 4.5 minutes inside the diner's circle at 1.9 m/s, never stopped: no arrival yet
  assert.deepEqual(await arrivals(k), []);
  await swapTo(k, lunch(AT.dune, AT.harbour, AT.cliff));
  await k.drive(east(250), east(1250), at('12:02:35'), at('12:05:20')); // on past the café, 100 m from it at the swap, out of its circle by 12:03:30
  assert.deepEqual(await arrivals(k), [], 'the café counts its own time inside, from the swap');
  assert.deepEqual(said(k), []);
  k.live.dispose();
});

/** An unrelated item's note, written as the clock stands: a plan load that leaves lunch's place as it was. @param {any} k */
const noteOnGull = async (k) => {
  await k.ws.patch(k.trip, '/plan/gull.json', { notes: 'Park at the north end.' }, { author: 'user' });
  await k.settle();
};
/** A booking for the night, written as the clock stands: a plan load (a booking file) that leaves lunch as it was. @param {any} k */
const bookingWritten = async (k) => {
  await k.ws.write(k.trip, '/bookings/inn.json', { id: 'inn', kind: 'lodging', status: 'confirmed', source: '/files/inn.pdf', title: 'Seaview Inn' }, { author: 'user' });
  await k.settle();
};
/** The trip's title edited, as the clock stands: a plan load (trip.json) that leaves lunch as it was and the trip in play. @param {any} k */
const tripRetitled = async (k) => {
  await k.ws.patch(k.trip, '/trip.json', { title: 'Big Sur coast' }, { author: 'user' });
  await k.settle();
};
/** Lunch moved to another time at the same place, as the clock stands. @param {any} k @param {string} start @param {string} end */
const lunchMoved = async (k, start, end) => {
  await k.ws.patch(k.trip, '/plan/lunch.json', { start: T(start), end: T(end) }, { author: 'user' });
  await k.settle();
};
/** When the lunch's arrivals were logged as fired. @param {any} k */
const arrivedAt = async (k) => (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.watch === 'plan:lunch:arrived').map((/** @type {any} */ e) => e.ts);

test("a change elsewhere in the plan keeps the arrival's time inside: a walk-in arrival (no 2-minute stop) comes on time, once; and a 2-minute stop with a change made in it arrives at its 2 minutes (part 3, §3.3: a plan load keeps the count unless its own place changed, the watch is new or the trip in play changed, and the stop is the traveller's own; the design check's P3, re-pinned; the re-review's code F1)", async () => {
  const k = await liveKit({ plan: PLAN });
  // To and fro across the diner, never 2 minutes within 100 m (400 m legs: the first and the last at 2.2 m/s, the second in 50 s, the third in 115 s):
  // the time inside counts from 11:58:00, so the walk-in arrival is at 12:03:00.
  await k.drive(east(-200), east(200), at('11:58'), at('12:01'));
  await k.drive(east(200), east(-200), at('12:01:05'), at('12:01:55'));
  await k.to(at('12:02'));
  await noteOnGull(k);
  await k.drive(east(-200), east(200), at('12:02:05'), at('12:04'));
  await k.drive(east(200), east(-200), at('12:04:05'), at('12:07:05'));
  assert.deepEqual(await arrivedAt(k), [at('12:03')], 'one arrival, on time, as without the change');
  await k.drive(east(-200), east(200), at('12:07:10'), at('12:10'));
  assert.equal((await arrivals(k)).length, 1, 'and never twice');
  k.live.dispose();
  // A change during a 2-minute stop inside the circle: the arrival on time, at its 2 minutes, as without the change (the stop is the traveller's own).
  const s = await liveKit({ plan: PLAN });
  await s.stay(east(100), at('11:58'), at('11:59:30'));
  await s.to(at('11:59:40'));
  await noteOnGull(s);
  assert.deepEqual(await arrivals(s), [], 'not yet 2 minutes');
  await s.stay(east(100), at('11:59:50'), at('12:00:30'));
  assert.deepEqual(await arrivedAt(s), [at('12:00')], 'a stop of 2 minutes arrives on time, a plan change in between or not');
  s.live.dispose();
});

/** Where someone walking round the diner is at t: on a loop r m out from it (150 m, inside its 300 m circle), at 2 m/s. @param {number} t @param {number} [r] */
const loopAt = (t, r = 150) => {
  const a = ((t - at('11:00')) / 1000) * (2 / 150);
  return off(CLIFF, r * Math.cos(a), r * Math.sin(a));
};
/** Walking round the diner from t0 to t1, a fix every 5 s: inside its circle all along, never 2 minutes within 100 m of one point (no stop), so the arrival comes by 5 minutes inside. @param {any} k @param {number} t0 @param {number} t1 */
const walkRound = async (k, t0, t1) => {
  for (let t = t0; t <= t1; t += 5000) await k.fix(t, loopAt(t), { speed: 2 });
};

test("a change elsewhere in the plan (a note on another item, a booking, trip.json), or lunch's own time moved while its window holds, as they walk round a place, and they leave within 5 minutes of it: the walk-in arrival and its piece come as without it (part 3, §3.3: a plan load keeps the count unless its own place changed, the watch is new or the trip in play changed; a move of the item's time never touches it; the re-review's code F1, docs-2 F-2; re-review 4's spec-1 F2)", async () => {
  /** In the circle from 12:00, walking round, out by 12:07:40 (by car, from 12:07:30); a change at 12:03, or none. @param {((k: any) => Promise<void>) | null} change */
  const visit = async (change) => {
    const k = await liveKit({ plan: PLAN });
    await walkRound(k, at('12:00'), at('12:03'));
    if (change) await change(k);
    await walkRound(k, at('12:03:05'), at('12:07:25'));
    await k.drive(loopAt(at('12:07:30')), loopAt(at('12:07:30'), 1150), at('12:07:30'), at('12:08:30'));
    const seen = { arrived: await arrivedAt(k), said: said(k) };
    k.live.dispose();
    return seen;
  };
  const without = await visit(null);
  assert.deepEqual(without, { arrived: [at('12:05')], said: [PIECES.cliff] }, 'the route: 5 minutes inside from 12:00');
  // Restarted at 12:03, the count would end as they leave: no arrival.
  assert.deepEqual(await visit(noteOnGull), without, 'a note on another item changes nothing for lunch');
  assert.deepEqual(await visit(bookingWritten), without, 'nor does a booking written');
  assert.deepEqual(await visit(tripRetitled), without, 'nor does trip.json edited');
  // "Push lunch to 12:30" at 12:03, as they walk round: its window (09:30 to 13:30) holds them all along (re-review 4's call 1: not a compare of the times at the load).
  assert.deepEqual(await visit((k) => lunchMoved(k, '12:30', '13:30')), without, 'nor does lunch moved while its window holds');
});

test("a change elsewhere in the plan in an item's last 5 minutes, as they walk round its place: its arrival, its piece and its end line come as without it (part 3, §3.3: a plan load keeps the count unless its own place changed, the watch is new or the trip in play changed; the re-review's Opus F1, its probe D)", async () => {
  /** In the circle from 12:52 to 13:02, walking round; a note on another item at 12:56, or none. @param {boolean} change */
  const visit = async (change) => {
    const k = await liveKit({ plan: PLAN });
    await walkRound(k, at('12:52'), at('12:56'));
    if (change) await noteOnGull(k);
    await walkRound(k, at('12:56:05'), at('13:02'));
    const ofLunch = (/** @type {any} */ x) => /^plan:lunch:/.test(x.watch);
    const seen = {
      fired: (await k.events(['trigger.fired'])).map((/** @type {any} */ e) => ({ watch: e.data.watch, at: e.ts })).filter(ofLunch),
      said: k.agent.reminders.filter(ofLunch).map((/** @type {any} */ r) => r.text),
    };
    k.live.dispose();
    return seen;
  };
  const without = await visit(false);
  assert.deepEqual(without.fired, [{ watch: 'plan:lunch:arrived', at: at('12:57') }, { watch: 'plan:lunch:ended', at: at('13:00') }], 'the route: 5 minutes inside from 12:52, then the end');
  assert.equal(without.said[0], PIECES.cliff, 'its piece, then its end line');
  assert.match(without.said[1], /^Lunch at Cliffside Diner: its planned time is over\. Next on the plan: Gull Point at 14:30\./);
  assert.deepEqual(await visit(true), without, 'a note on another item changes nothing for lunch (restarted at 12:56, the count would pass the item\'s end, where the arrival window closes)');
});

test("a time inside cut short by the item's window doesn't outlive it: walking round the diner from 12:57, never stopped, off by car at 13:00:30, and lunch moved to 17:00 after its window shut or while they still walk there, a car through the circle as the moved window opens at 14:00 is not told it arrived (part 3, §3.3: their first fix outside the circle starts the count over, and the 5 minutes count from the moved window's opening, each enough alone; re-review 4's tests-2 F1, its two probes)", async () => {
  /** In the circle from 12:57 to 13:00:30, walking round (the window shuts at 13:00, 3 minutes in: no arrival), then off by car; lunch moved to
   * 17:00–18:00 at t; from 13:59:40 a car at 10 m/s, 250 m east of the diner at 14:00:00 and out of its circle by 14:01. @param {string} t */
  const route = async (t) => {
    const k = await liveKit({ plan: PLAN });
    const move = at(t);
    const out = at('13:00:30');
    await walkRound(k, at('12:57'), Math.min(move, out));
    if (move < out) {
      await lunchMoved(k, '17:00', '18:00');
      await walkRound(k, move + 5000, out);
    }
    await k.drive(loopAt(out), loopAt(out, 1500), out + 5000, at('13:02'));
    if (move >= out) {
      await k.to(move);
      await lunchMoved(k, '17:00', '18:00');
    }
    await k.drive(east(450), east(-750), at('13:59:40'), at('14:01:40'));
    const seen = { arrived: await arrivals(k), said: said(k) };
    k.live.dispose();
    return seen;
  };
  assert.deepEqual(await route('13:05'), { arrived: [], said: [] }, 'moved after the window shut: a drive past is no arrival');
  assert.deepEqual(await route('12:58:30'), { arrived: [], said: [] }, 'moved as they walk there: a drive past is no arrival');
});

test("lunch moved to the evening after a walk in across the diner cut short by its window: the evening's first fix, already inside the circle as they drive through, is no arrival, and the real visit later gets its arrival and its piece (part 3, §3.3: their first fix outside the circle as they leave starts the count over, and so does the evening's first fix, after five hours with none, each enough alone; re-review 4's tests-1 F-1, probe 2)", async () => {
  const k = await liveKit({ plan: PLAN });
  await k.drive(east(-150), east(150), at('12:57'), at('13:00:30')); // walking in, never stopped: 3 minutes inside before the window shuts at 13:00
  await k.drive(east(150), east(1500), at('13:00:30'), at('13:03')); // off, after the window shut
  await lunchMoved(k, '18:00', '19:00');
  await k.fix(at('18:28:30'), east(-100), { speed: 2.5 }); // no fix since 13:03; the first is inside the circle
  await k.drive(east(-100), east(450), at('18:28:35'), at('18:31:30')); // on through, never stopped
  assert.deepEqual(await arrivals(k), [], 'driving through is no arrival, whatever the walk at noon counted');
  assert.deepEqual(said(k), []);
  await k.drive(east(450), CLIFF, at('18:38'), at('18:40'));
  await k.stay(CLIFF, at('18:40'), at('18:43'));
  assert.deepEqual(await arrivals(k), ['Cliffside Diner'], 'parked there: its arrival');
  assert.deepEqual(said(k), [PIECES.cliff], 'and its piece, said there');
  k.live.dispose();
});

// The time inside holds only while annai knows where they are (design check 2's option (e)): the first fix after annai had lost them (none for more
// than FRESH_MS, 10 minutes, or none at all, GPS switched off and on) starts it over, and the window is read where the count is. The car routes below
// (the drives through the diner, not the short GPS switch-off after them) have no fix between the walk and the car, so the walk's count ends at the car's first fix, after the long gap, or, where the car comes as the moved
// window opens (the first two), its 5 minutes count from that opening: each enough alone there.
/** annai out of view at t. @param {any} k @param {number} t */
const offScreen = async (k, t) => { await k.to(t); k.sensors.visible(false); await k.settle(); };
/** annai back in view at t. @param {any} k @param {number} t */
const onScreen = async (k, t) => { await k.to(t); k.sensors.visible(true); await k.settle(); };
/** A car through the diner's circle at 10 m/s from t: its first fix 250 m from the diner, more than 100 m from where the walk last was. @param {any} k @param {number} t */
const driveThrough = (k, t) => k.drive(off(CLIFF, 200, -150), off(CLIFF, -800, -150), t, t + 100_000);
/**
 * The walk round the diner from 12:57, cut short by lunch's window at 13:00 (the last fix 12:59:55, inside); then `blind`, a stretch with no fix in
 * which lunch is moved to 17:00 at the same place; the car through the circle at `car`; then the real visit, parked there 17:10 to 17:14.
 * @param {(k: any) => Promise<void>} blind @param {number} car
 */
const walkThenEvening = async (blind, car) => {
  const k = await liveKit({ plan: PLAN });
  await walkRound(k, at('12:57'), at('12:59:55'));
  await blind(k);
  await driveThrough(k, car);
  const passed = { arrived: await arrivedAt(k), said: said(k) };
  await k.stay(CLIFF, at('17:10'), at('17:14'));
  const visit = { arrived: await arrivedAt(k), said: said(k) };
  k.live.dispose();
  return { passed, visit };
};
const NONE = { arrived: [], said: [] };
const EVENING = { arrived: [at('17:12')], said: [PIECES.cliff] };

test("a time inside doesn't outlive a stretch with no fix: annai on screen, the GPS silent for an hour, lunch moved to the evening; a car through the circle as the moved window opens is no arrival, and the evening's visit gets its arrival and its piece (part 3, §3.3: the first fix after annai had lost them starts the count over; re-review 5's A2 and S1, design check 2's N1a)", async () => {
  const r = await walkThenEvening(async (k) => { await k.to(at('13:30')); await lunchMoved(k, '17:00', '18:00'); await k.to(at('13:59:59')); }, at('14:00'));
  assert.deepEqual(r, { passed: NONE, visit: EVENING });
});

test("the same with the GPS switched off at 13:00 and on again at 14:00:20 (part 3, §3.3: GPS off and on drops the fix; re-review 5's Opus 2b, design check 2's N1b)", async () => {
  const r = await walkThenEvening(async (k) => {
    await k.to(at('13:00'));
    await k.live.setLive(false);
    await k.to(at('13:05'));
    await lunchMoved(k, '17:00', '18:00');
    await k.to(at('14:00:20'));
    await k.live.setLive(true);
  }, at('14:00:30'));
  assert.deepEqual(r, { passed: NONE, visit: EVENING });
});

test("the same with annai out of view from 12:59:56 to 14:30 and the first fix 45 s after it comes back, past the catch-up's 15 s wait (part 3, §3.3; re-review 5's B6, design check 2's N1c)", async () => {
  const r = await walkThenEvening(async (k) => { await offScreen(k, at('12:59:56')); await k.to(at('13:10')); await lunchMoved(k, '17:00', '18:00'); await onScreen(k, at('14:30')); }, at('14:30:45'));
  assert.deepEqual(r, { passed: NONE, visit: EVENING });
});

test("the same with lunch moved to 14:30, so the moved window (from 11:30) holds the walk's start: a car through the circle at 14:40 is no arrival (part 3, §3.3; re-review 5's P2, design check 2's N1d)", async () => {
  const k = await liveKit({ plan: PLAN });
  await walkRound(k, at('12:57'), at('12:59:55'));
  await k.to(at('13:30'));
  await lunchMoved(k, '14:30', '15:30');
  await k.to(at('14:39:59'));
  await driveThrough(k, at('14:40'));
  assert.deepEqual({ arrived: await arrivedAt(k), said: said(k) }, NONE);
  k.live.dispose();
});

test("inside one window too, with no change to the plan: a 3-minute walk round the diner, the GPS off from 12:03 to 12:30, then a car through the circle is no arrival (part 3, §3.3; re-review 5's Opus 3b, design check 2's N2)", async () => {
  const k = await liveKit({ plan: PLAN });
  await walkRound(k, at('12:00'), at('12:03'));
  await k.to(at('12:03:05'));
  await k.live.setLive(false);
  await k.to(at('12:30'));
  await k.live.setLive(true);
  await driveThrough(k, at('12:30:10'));
  assert.deepEqual({ arrived: await arrivedAt(k), said: said(k) }, NONE);
  k.live.dispose();
});

test("GPS switched off and on for 85 seconds during a walk-in starts the time inside over too: walking round the diner from 12:00, GPS off from 12:03:05 to 12:04:30, walking on: the arrival and its piece come at 12:09:35, 5 minutes after the first fix back, not at 12:05 (part 3, §3.3: switching GPS off drops the fix, at any length; the rule's cost, pinned; re-review 6's haiku-tests 1 and Opus F1)", async () => {
  const k = await liveKit({ plan: PLAN });
  await walkRound(k, at('12:00'), at('12:03'));
  await k.to(at('12:03:05'));
  await k.live.setLive(false);
  await k.to(at('12:04:30'));
  await k.live.setLive(true);
  await walkRound(k, at('12:04:35'), at('12:10'));
  assert.deepEqual({ arrived: await arrivedAt(k), said: said(k) }, { arrived: [at('12:09:35')], said: [PIECES.cliff] });
  k.live.dispose();
});

/** Walking round the diner from 12:00, out by car at 12:07:30; with `glance`, annai out of view from 12:02:01 to 12:03:00. @param {boolean} glance */
const walkWithGlance = async (glance) => {
  const k = await liveKit({ plan: PLAN });
  await walkRound(k, at('12:00'), at('12:02'));
  if (glance) { await offScreen(k, at('12:02:01')); await onScreen(k, at('12:03')); }
  await walkRound(k, at('12:02:05') + (glance ? 60_000 : 0), at('12:07:25'));
  await k.drive(loopAt(at('12:07:30')), loopAt(at('12:07:30'), 1150), at('12:07:30'), at('12:08:30'));
  const seen = { arrived: await arrivedAt(k), said: said(k) };
  k.live.dispose();
  return seen;
};

test("a short look away during a walk-in keeps the time inside: a catch-up's first look and a minute with no fix clear nothing, so the arrival comes at its 5 minutes with its piece, as without the look away (part 3, §3.3; re-review 5's Opus F1 and PROBE-1, haiku-tests F2, design check 2's K1)", async () => {
  const without = await walkWithGlance(false);
  assert.deepEqual(without, { arrived: [at('12:05')], said: [PIECES.cliff] });
  assert.deepEqual(await walkWithGlance(true), without);
});

/**
 * Walking round the diner from 12:00; annai out of view from 12:02:05 until t, its first fix 20 s after coming back (past the catch-up's 15 s wait,
 * so no arrival on coming back); walking on. @param {string} t
 */
const awayUntil = async (t) => {
  const k = await liveKit({ plan: PLAN });
  await walkRound(k, at('12:00'), at('12:02'));
  await offScreen(k, at('12:02:05'));
  await onScreen(k, at(t));
  // Back on the far side of the loop (half its 471 s round on): more than 100 m from where the walk last was, so the stop starts over and only the
  // time inside can arrive them.
  for (let u = at(t) + 20_000; u <= at(t) + 600_000; u += 5000) await k.fix(u, loopAt(u + 235_000), { speed: 2 });
  const seen = await arrivedAt(k);
  k.live.dispose();
  return seen;
};

test("out of view for 8 minutes of a walk-in, under the 10 a fix says where they are: the time inside holds, and the arrival comes at the first fix back (part 3, §3.3; design check 2's K2a)", async () => {
  assert.deepEqual(await awayUntil('12:10'), [at('12:10:20')]);
});

test("out of view for 13 minutes of it: the time inside starts over at the first fix back, and the arrival comes 5 minutes after it (part 3, §3.3: the rule's cost, pinned; design check 2's K2b)", async () => {
  assert.deepEqual(await awayUntil('12:15'), [at('12:20:20')]);
});

test("lunch moved to the evening and back (Undo) as they walk round the diner, and they leave within 5 minutes of it: the walk-in arrival and its piece come as without it (part 3, §3.3: a move of the item's time never touches the count; re-review 5's Opus PROBE-5, design check 2's N3)", async () => {
  const k = await liveKit({ plan: PLAN });
  await walkRound(k, at('12:00'), at('12:01'));
  await lunchMoved(k, '17:00', '18:00');
  await walkRound(k, at('12:01:05'), at('12:02'));
  await lunchMoved(k, '12:00', '13:00');
  await walkRound(k, at('12:02:05'), at('12:05:25'));
  await k.drive(loopAt(at('12:05:30')), loopAt(at('12:05:30'), 1150), at('12:05:30'), at('12:06:30'));
  assert.deepEqual({ arrived: await arrivedAt(k), said: said(k) }, { arrived: [at('12:05')], said: [PIECES.cliff] });
  k.live.dispose();
});

test("the time inside counts from the window's opening: walking round the diner from 12:57 on, fixes all along, lunch moved to 17:00 at 13:05; the arrival comes 5 minutes after the moved window opens at 14:00, not as it opens (part 3, §3.3; design check 2's K3)", async () => {
  const k = await liveKit({ plan: PLAN });
  await walkRound(k, at('12:57'), at('13:05'));
  await lunchMoved(k, '17:00', '18:00');
  await walkRound(k, at('13:05:05'), at('14:06'));
  assert.deepEqual({ arrived: await arrivedAt(k), said: said(k) }, { arrived: [at('14:05')], said: [PIECES.cliff] });
  k.live.dispose();
});

/** 5 km north of the diner: on no plan. */
const NORTH = off(CLIFF, 0, 5000);
/** Her wakes for a stop somewhere not on the plan (linger). @param {any} k */
const lingerWakes = (k) => k.agent.wakes.filter((/** @type {any} */ w) => /stopped for \d+ min at a place that isn't on the plan/.test(String(w.text)));

test("linger keeps where live mode first found them across a plan change: stopped back there, no wake; stopped 20 minutes elsewhere, a change made in the stop, its wake (part 3, §3.3: linger repeats and keeps its memory; the re-review's tests F1)", async () => {
  // First found 5 km north of the diner, off 2.5 km and back, a note written on the way: where live mode first found them is no detour.
  const back = await liveKit({ plan: PLAN });
  await back.stay(NORTH, at('11:00'), at('11:02'));
  await back.drive(NORTH, off(NORTH, 0, -2500), at('11:05'), at('11:10'));
  await noteOnGull(back);
  await back.drive(off(NORTH, 0, -2500), NORTH, at('11:10:05'), at('11:15'));
  await back.stay(NORTH, at('11:15'), at('11:45'));
  assert.deepEqual(lingerWakes(back), [], 'stopped where they were first found: no wake (with its memory dropped at the note, a wake: the stop reads as a detour)');
  back.live.dispose();
  // First found at the diner, then stopped 5 km north, a note written 5 minutes into the stop: 20 minutes there is a stop off the plan.
  const away = await liveKit({ plan: PLAN });
  await away.drive(CLIFF, NORTH, at('11:00'), at('11:10'));
  await away.stay(NORTH, at('11:10'), at('11:15'));
  await noteOnGull(away);
  await away.stay(NORTH, at('11:15:10'), at('11:35'));
  assert.equal(lingerWakes(away).length, 1, 'stopped 20 minutes off the plan: its wake (with its memory dropped, none: the stop would read as where they were first found)');
  away.live.dispose();
});

/** Stopped at a place from 11:58 (its arrival, its piece), off 1 km east, and back through it at 25 m/s, the change (if any) made as the car is in it. @param {any} k @param {{ lat: number, lng: number }} here @param {(() => Promise<void>) | null} change */
const passingThrough = async (k, here, change) => {
  await k.stay(here, at('11:58'), at('12:02'));
  await k.drive(here, off(here, 1000, 0), at('12:02:10'), at('12:05'));
  await k.drive(off(here, 1000, 0), here, at('12:30'), at('12:30:40'));
  if (change) await change();
  await k.drive(here, off(here, -1000, 0), at('12:30:45'), at('12:31:25')); // on through, out of the circle
};

test("a rename made as the car drives back through the place it arrived at earlier: no arrival from the earlier visit's time inside; parked there later, the renamed place's arrival and piece (part 3, §3.3: the count starts over when the place changes, a rename too; the re-review's tests-3 F1, probe 2)", async () => {
  const renamed = { ...AT.cliff, place: { ...CLIFF, name: 'Cliffside Diner & Bar' } };
  const k = await liveKit({ plan: PLAN });
  await passingThrough(k, CLIFF, () => swapTo(k, lunch(renamed, AT.harbour, AT.dune)));
  assert.deepEqual(said(k), [PIECES.cliff], 'driving through is no arrival, whatever the earlier visit counted');
  assert.deepEqual(await arrivals(k), ['Cliffside Diner']);
  await k.stay(CLIFF, at('12:40'), at('12:46'));
  assert.deepEqual(await arrivals(k), ['Cliffside Diner', 'Cliffside Diner & Bar']);
  assert.deepEqual(said(k), [PIECES.cliff, PIECES.cliff]);
  k.live.dispose();
  // The control: the same pass with no rename, parked there afterwards (it passes with and without the fix, as it should: the arrival stays spent, so it shows the test's route is fair).
  const c = await liveKit({ plan: PLAN });
  await passingThrough(c, CLIFF, null);
  await c.stay(CLIFF, at('12:40'), at('12:46'));
  assert.deepEqual(await arrivals(c), ['Cliffside Diner']);
  c.live.dispose();
});

test("a swap to the other stall at the same point, made as the car drives back through the hall it arrived at earlier: no arrival from the earlier visit's time inside; parked there later, the second stall's arrival and piece (part 3, §3.3; the re-review's tests-3 F1, probe 4)", async () => {
  const hall = { ...off(CLIFF, 0, -500) };
  const stall = (/** @type {string} */ n) => ({ title: `Lunch at ${n}`, place: { name: n, ...hall }, piece: `${n} is the one by the stairs.` });
  const plan = { ...PLAN, lunch: lunch(stall('Noodle Stall'), stall('Dumpling Stall')) };
  const two = await liveKit({ plan });
  await passingThrough(two, hall, () => swapTo(two, lunch(stall('Dumpling Stall'), stall('Noodle Stall'))));
  assert.deepEqual(said(two), ['Noodle Stall is the one by the stairs.'], 'driving through is no arrival, whatever the earlier visit counted');
  await two.stay(hall, at('12:40'), at('12:46'));
  assert.deepEqual(said(two), ['Noodle Stall is the one by the stairs.', 'Dumpling Stall is the one by the stairs.']);
  two.live.dispose();
  // The control: the same pass with no swap (it passes with and without the fix, as it should: the arrival stays spent, so it shows the test's route is fair).
  const c = await liveKit({ plan });
  await passingThrough(c, hall, null);
  await c.stay(hall, at('12:40'), at('12:46'));
  assert.deepEqual(said(c), ['Noodle Stall is the one by the stairs.']);
  c.live.dispose();
});

/** The lunch's ends made: when (logged as fired). @param {any} k */
const endedAt = async (k) => (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.watch === 'plan:lunch:ended').map((/** @type {any} */ e) => e.ts);

test("a swapped-in place reached after the item's end gets no arrival and no piece; its end line comes there once annai no longer counts them as moving fast, after a swap made at the first place and after one made before any arrival (part 3, §3.3: draft 1, as built; part 2's end with no arrival condition, as U195 picked it; U244: a known limitation, 2026-12-05)", async () => {
  // Parked at Harbour Grill at 13:08: to annai they move fast until 60 s of slow speeds (the activity's own hold), so the line comes at 13:09.
  const ENDED = ['Lunch at Harbour Grill: its planned time is over. Next on the plan: Gull Point at 14:30. About 18 min by car. Leave by 14:12.'];
  const ends = (/** @type {any} */ k) => k.agent.reminders.filter((/** @type {any} */ r) => r.watch === 'plan:lunch:ended').map((/** @type {any} */ r) => r.text);
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  await k.stay(CLIFF, at('12:45'), at('12:50'));
  await swapTo(k, lunch(AT.harbour, AT.cliff, AT.dune));
  await k.drive(CLIFF, HARBOUR, at('13:02'), at('13:08'));
  await k.stay(HARBOUR, at('13:08'), at('13:08:50'));
  assert.deepEqual(ends(k), [], 'not while annai counts them as moving fast');
  await k.stay(HARBOUR, at('13:09'), at('13:12'));
  assert.deepEqual(said(k), [PIECES.cliff], 'no piece there: the arrival window ends at the item\'s end');
  assert.deepEqual(await arrivals(k), ['Cliffside Diner']);
  assert.deepEqual(ends(k), ENDED);
  assert.deepEqual(await endedAt(k), [at('13:09')]);
  k.live.dispose();
  // Swapped before any arrival, and reached after the end: no arrival and no piece there, and the end line all the same (U195: no arrival condition).
  const early = await liveKit({ plan: PLAN });
  await swapTo(early, lunch(AT.harbour, AT.cliff, AT.dune));
  await early.drive(CLIFF, HARBOUR, at('13:02'), at('13:08'));
  await early.stay(HARBOUR, at('13:08'), at('13:12'));
  assert.deepEqual(await arrivals(early), []);
  assert.deepEqual(early.agent.reminders.filter((/** @type {any} */ r) => /^plan:lunch:/.test(r.watch)).map((/** @type {any} */ r) => r.watch), ['plan:lunch:ended']);
  assert.deepEqual(ends(early), ENDED);
  assert.deepEqual(await endedAt(early), [at('13:09')]);
  early.live.dispose();
});

test("her add-on after a switch reads no arrival (U245): on an item with no piece, switched at the first place after its arrival or before any arrival, the second place reached after the end wakes her once to add to annai's line there (part 2, §3.2; part 3, §3.3)", async () => {
  const bare = (/** @type {Record<string, any>} */ a) => ({ title: a.title, place: a.place });
  const PLAIN = { lunch: lunch(bare(AT.cliff), bare(AT.harbour), bare(AT.dune)), gull: GULL_ITEM };
  const endWakes = (/** @type {any} */ k) => k.agent.wakes.filter((/** @type {any} */ w) => /planned time of "Lunch at Harbour Grill"/.test(String(w.text)));
  const k = await liveKit({ plan: PLAIN });
  await atCliff(k);
  await swapTo(k, lunch(bare(AT.harbour), bare(AT.cliff), bare(AT.dune)));
  await k.drive(CLIFF, HARBOUR, at('13:02'), at('13:08'));
  await k.stay(HARBOUR, at('13:08'), at('13:30'));
  assert.deepEqual(await arrivals(k), ['Cliffside Diner'], 'no arrival at Harbour Grill: its window closed at 13:00');
  assert.equal((await endedAt(k)).length, 1, "annai's line there (its time: the test above)");
  assert.equal(endWakes(k).length, 1, 'one wake to add');
  k.live.dispose();
  const early = await liveKit({ plan: PLAIN });
  await swapTo(early, lunch(bare(AT.harbour), bare(AT.cliff), bare(AT.dune)));
  await early.drive(CLIFF, HARBOUR, at('13:02'), at('13:08'));
  await early.stay(HARBOUR, at('13:08'), at('13:30'));
  assert.deepEqual(await arrivals(early), []);
  assert.equal((await endedAt(early)).length, 1);
  assert.equal(endWakes(early).length, 1, 'no arrival annai saw, and one wake to add all the same (U245)');
  early.live.dispose();
});

test("with pieces, her add-on after a switch reads whether the piece was given at the place reached (chief's C475; the arrival's record keeps its place, as #spent reads it): reached after the end, the new place's piece never given there, one wake to add to annai's line there, with its free time, whether the switch came before any arrival or at the first place after its arrival (its piece given there, not here); reached before the end, its arrival there gives its piece, and the line comes alone (U192) (part 2, §3.2; part 3, §3.3)", async () => {
  const endWakes = (/** @type {any} */ k) => k.agent.wakes.filter((/** @type {any} */ w) => /planned time of "Lunch at Harbour Grill"/.test(String(w.text)));
  const early = await liveKit({ plan: PLAN });
  await swapTo(early, lunch(AT.harbour, AT.cliff, AT.dune));
  await early.drive(CLIFF, HARBOUR, at('13:02'), at('13:08'));
  await early.stay(HARBOUR, at('13:08'), at('13:30'));
  assert.deepEqual([await arrivals(early), said(early)], [[], []], 'no arrival, no piece given');
  assert.equal((await endedAt(early)).length, 1, "annai's line there");
  assert.deepEqual(endWakes(early).map((/** @type {any} */ w) => [w.kind, w.fleeting, w.fallbacks]), [['trigger', true, []]], 'its piece never given: one wake to add (C475)');
  early.live.dispose();
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  await swapTo(k, lunch(AT.harbour, AT.cliff, AT.dune));
  await k.drive(CLIFF, HARBOUR, at('13:02'), at('13:08'));
  await k.stay(HARBOUR, at('13:08'), at('13:30'));
  assert.deepEqual(said(k), [PIECES.cliff], "the first place's piece only");
  assert.deepEqual(await arrivals(k), ['Cliffside Diner'], 'its one arrival, made at the first place');
  assert.equal((await endedAt(k)).length, 1, "annai's line there");
  assert.deepEqual(endWakes(k).map((/** @type {any} */ w) => [w.kind, w.fleeting, w.fallbacks]), [['trigger', true, []]], "Harbour Grill's piece never given there: one wake to add (C475)");
  assert.match(String(endWakes(k)[0].text), /about 63 min free before then/);
  k.live.dispose();
  const there = await liveKit({ plan: PLAN });
  await atCliff(there);
  await swapTo(there, lunch(AT.harbour, AT.cliff, AT.dune));
  await there.drive(CLIFF, HARBOUR, at('12:03'), at('12:08'));
  await there.stay(HARBOUR, at('12:08'), at('13:30'));
  assert.deepEqual(said(there), [PIECES.cliff, PIECES.harbour], 'each piece given at its own place');
  assert.equal((await endedAt(there)).length, 1, "annai's line there");
  assert.equal(endWakes(there).length, 0, "Harbour Grill's piece given there on arriving: the line alone (U192)");
  there.live.dispose();
});

/** Her wakes to add to the lunch's end at Cliffside Diner. @param {any} k */
const cliffEndWakes = (k) => k.agent.wakes.filter((/** @type {any} */ w) => /planned time of "Lunch at Cliffside Diner"/.test(String(w.text)));

test("switched away and back before the end, with an arrival at the other place and then again at the first: the item's last arrival is at the first place again, so its piece is said there again (C375) and its end there brings annai's line alone, no idea (C485's edge (1) needs the first place reached only after the end; Q-BU's re-read) (part 2, §3.2; part 3, §3.3)", async () => {
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  await swapTo(k, lunch(AT.harbour, AT.cliff, AT.dune));
  await k.drive(CLIFF, HARBOUR, at('12:03'), at('12:08'));
  await k.stay(HARBOUR, at('12:08'), at('12:11'));
  await swapTo(k, lunch(AT.cliff, AT.harbour, AT.dune));
  await k.drive(HARBOUR, CLIFF, at('12:12'), at('12:17'));
  await k.stay(CLIFF, at('12:17'), at('13:30'));
  assert.deepEqual(said(k), [PIECES.cliff, PIECES.harbour, PIECES.cliff]);
  assert.deepEqual(await arrivals(k), ['Cliffside Diner', 'Harbour Grill', 'Cliffside Diner'], 'the record at the first place again');
  assert.equal((await endedAt(k)).length, 1, "annai's line there");
  assert.equal(cliffEndWakes(k).length, 0, 'no idea: its piece was given there');
  k.live.dispose();
});

test("a piece taken off the item after it was given there: the stop has no piece at its end, so annai's line comes with her idea, as at any stop with no piece (the hold reads the item as it is at its end; Q-BU's re-read) (part 2, §3.2)", async () => {
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  assert.deepEqual(said(k), [PIECES.cliff]);
  await swapTo(k, lunch({ title: AT.cliff.title, place: CLIFF }, AT.harbour, AT.dune)); // its piece taken off
  await k.stay(CLIFF, at('12:05'), at('13:30'));
  assert.deepEqual(said(k), [PIECES.cliff]);
  assert.deepEqual(await arrivals(k), ['Cliffside Diner'], 'its arrival spent');
  assert.equal((await endedAt(k)).length, 1, "annai's line there");
  assert.deepEqual(cliffEndWakes(k).map((/** @type {any} */ w) => [w.kind, w.fleeting, w.fallbacks]), [['trigger', true, []]], 'one idea: the stop has no piece now');
  k.live.dispose();
});

test("a reload keeps the arrival's place for her add-on: the diner's piece given at 12:00, the page gone at 12:30 and started again, lunch switched to Harbour Grill and reached at 13:08, after the end: one wake to add to annai's line there, as with no reload (the arrival's firing is read back from the log with its place, live.js #recall; one read back with no place would count as made there, and hold it) (chief's C475; part 2, §3.2; part 3, §3.3)", async () => {
  const endWakes = (/** @type {any} */ k) => k.agent.wakes.filter((/** @type {any} */ w) => /planned time of "Lunch at Harbour Grill"/.test(String(w.text)));
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  await k.to(at('12:30'));
  await k.reload();
  k.sensors.visible(true);
  await k.fix(at('12:30:05'), CLIFF);
  assert.deepEqual(said(k), [PIECES.cliff], 'the arrival read back as made there: its piece not said again');
  await swapTo(k, lunch(AT.harbour, AT.cliff, AT.dune));
  await k.drive(CLIFF, HARBOUR, at('13:02'), at('13:08'));
  await k.stay(HARBOUR, at('13:08'), at('13:30'));
  assert.deepEqual(said(k), [PIECES.cliff], "the first place's piece only");
  assert.deepEqual(await arrivals(k), ['Cliffside Diner'], 'its one arrival, made at the first place before the reload');
  assert.equal((await endedAt(k)).length, 1, "annai's line there");
  assert.deepEqual(endWakes(k).map((/** @type {any} */ w) => [w.kind, w.fleeting, w.fallbacks]), [['trigger', true, []]], "Harbour Grill's piece never given there: one wake to add (C475)");
  assert.match(String(endWakes(k)[0].text), /about 63 min free before then/);
  k.live.dispose();
});

test("off plan stays quiet after a swap made at the first place: its gate reads any arrival of the item; with none, the swapped-in place is the one it measures from (part 3, §3.3)", async () => {
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  await swapTo(k, lunch(AT.harbour, AT.cliff, AT.dune));
  await k.stay(CLIFF, at('12:05'), at('12:40')); // 4 km from Harbour Grill, past 12:10
  assert.equal(k.agent.wakes.filter((/** @type {any} */ w) => /^Off plan/.test(String(w.text))).length, 0);
  k.live.dispose();
  const none = await liveKit({ plan: PLAN });
  await swapTo(none, lunch(AT.harbour, AT.cliff, AT.dune));
  await none.drive(off(CLIFF, 0, 3000), CLIFF, at('12:05'), at('12:07')); // moving, not stopped: no arrival yet
  await none.fix(at('12:15'), off(CLIFF, 0, 1500), { speed: 10 });
  const offPlan = none.agent.wakes.filter((/** @type {any} */ w) => /^Off plan/.test(String(w.text)));
  assert.equal(offPlan.length, 1);
  assert.match(String(offPlan[0].text), /"Lunch at Harbour Grill" is planned for 12:00–13:00 at Harbour Grill/);
  none.live.dispose();
});

test("swapped back to the first place before the second arrival: the first place's piece is not said again; after it, it is (part 3, §3.3: draft 2, pinned)", async () => {
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  await swapTo(k, lunch(AT.harbour, AT.cliff, AT.dune));
  await swapTo(k, lunch(AT.cliff, AT.harbour, AT.dune));
  await k.stay(CLIFF, at('12:03'), at('12:10'));
  assert.deepEqual(said(k), [PIECES.cliff]);
  k.live.dispose();
  const back = await liveKit({ plan: PLAN });
  await atCliff(back);
  await swapTo(back, lunch(AT.harbour, AT.cliff, AT.dune));
  await back.drive(CLIFF, HARBOUR, at('12:03'), at('12:08'));
  await back.stay(HARBOUR, at('12:08'), at('12:11'));
  await swapTo(back, lunch(AT.cliff, AT.harbour, AT.dune));
  await back.drive(HARBOUR, CLIFF, at('12:12'), at('12:17'));
  await back.stay(CLIFF, at('12:17'), at('12:20'));
  assert.deepEqual(said(back), [PIECES.cliff, PIECES.harbour, PIECES.cliff]);
  back.live.dispose();
});

test("a swap before any arrival: the swapped-in place's arrival comes as any (part 3, §3.3)", async () => {
  const k = await liveKit({ plan: PLAN });
  await swapTo(k, lunch(AT.harbour, AT.cliff, AT.dune));
  await k.stay(HARBOUR, at('11:58'), at('12:02'));
  assert.deepEqual(said(k), [PIECES.harbour]);
  assert.deepEqual(await arrivals(k), ['Harbour Grill']);
  k.live.dispose();
});

// Plan ahead, part 3: other places, on the live engine (docs/superpowers/specs/2026-12-01-plan-ahead-3-alternatives-design.md, §3.3). An arrival is
// spent only for the place it was made at, so an item whose place is swapped for another arrives again there and says its piece; and every plan load starts
// the plan's one-time watches without memory (live.js #loadPlan: the arrival's time inside), so no count outlives a change of place; nothing else in the
// watches changes. A made-up day: lunch 12:00–13:00 at Cliffside Diner, with Harbour Grill 4 km on (farther than off plan's 3 km) and Dune Café 150 m
// away (inside the diner's 300 m circle) as its other places, then Gull Point at 14:30. The swap is written here as the file stands after it (swapPlace
// writes the item whole), so the engine's side is tested on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, at, iso, off, LA, MONTEREY } from './live-kit.js';
import { logEvent } from '../../src/core/events.js';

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
  await k.ws.patch(k.trip, '/plan/lunch.json', { place: { ...CLIFF, name: 'Cliffside Diner & Bar' } }, { author: 'shiori' });
  await k.settle();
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

test("a swap away and back, then a third swap as the car drives through the café: the count from before the diner was spent is not carried over, so there is no arrival until it parks there (part 3, §3.3, design C2: every plan load starts the plan's one-time watches without memory; the re-review's Opus F1)", async () => {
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

test("a place changed before any arrival: the time spent creeping inside the first place's circle is not counted for the second, so driving on past it is no arrival (part 3, §3.3, design C2; the design check's P2)", async () => {
  const k = await liveKit({ plan: PLAN });
  await k.drive(east(-250), east(250), at('11:58'), at('12:02:30')); // 4.5 minutes inside the diner's circle at 1.9 m/s, never stopped: no arrival yet
  assert.deepEqual(await arrivals(k), []);
  await swapTo(k, lunch(AT.dune, AT.harbour, AT.cliff));
  await k.drive(east(250), east(1250), at('12:02:35'), at('12:05:20')); // on past the café, 100 m from it at the swap, out of its circle by 12:03:30
  assert.deepEqual(await arrivals(k), [], 'the café counts its own time inside, from the swap');
  assert.deepEqual(said(k), []);
  k.live.dispose();
});

test("a walk-in arrival (no 2-minute stop) comes up to 5 minutes later when the plan changes during its 5 minutes: the cost of design C2, pinned (part 3, §3.3; the design check's P3)", async () => {
  const k = await liveKit({ plan: PLAN });
  // Walking round the diner, 2.2 m/s in 3-minute legs, never stopped: the time inside counts from 11:58:00, and the walk-in arrival would be at 12:03:00.
  await k.drive(east(-200), east(200), at('11:58'), at('12:01'));
  await k.drive(east(200), east(-200), at('12:01:05'), at('12:01:55'));
  await k.to(at('12:02'));
  await k.ws.patch(k.trip, '/plan/gull.json', { notes: 'Park at the north end.' }, { author: 'user' }); // an unrelated item's note: a plan load all the same
  await k.settle();
  await k.drive(east(-200), east(200), at('12:02:05'), at('12:04'));
  await k.drive(east(200), east(-200), at('12:04:05'), at('12:07:05'));
  const fired = (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.watch === 'plan:lunch:arrived');
  assert.deepEqual(fired.map((/** @type {any} */ e) => e.ts), [at('12:07:05')], 'one arrival, 5 minutes after the first fix after the change (it would have come at 12:03:00)');
  await k.drive(east(-200), east(200), at('12:07:10'), at('12:10'));
  assert.equal((await arrivals(k)).length, 1, 'and never twice');
  k.live.dispose();
  // The stop is the traveller's own and is not restarted: stopped 2 minutes inside the circle, the same change brings the arrival at once.
  const s = await liveKit({ plan: PLAN });
  await s.stay(east(100), at('11:58'), at('11:59:30'));
  await s.to(at('11:59:40'));
  await s.ws.patch(s.trip, '/plan/gull.json', { notes: 'Park at the north end.' }, { author: 'user' });
  await s.settle();
  assert.deepEqual(await arrivals(s), [], 'not yet 2 minutes');
  await s.stay(east(100), at('11:59:50'), at('12:00:30'));
  assert.deepEqual((await s.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.watch === 'plan:lunch:arrived').map((/** @type {any} */ e) => e.ts), [at('12:00')], 'a stop of 2 minutes arrives on time, a plan change in between or not');
  s.live.dispose();
});

/** Stopped at a place from 11:58 (its arrival, its piece), off 1 km east, and back through it at 25 m/s, the change (if any) made as the car is in it. @param {any} k @param {{ lat: number, lng: number }} here @param {(() => Promise<void>) | null} change */
const passingThrough = async (k, here, change) => {
  await k.stay(here, at('11:58'), at('12:02'));
  await k.drive(here, off(here, 1000, 0), at('12:02:10'), at('12:05'));
  await k.drive(off(here, 1000, 0), here, at('12:30'), at('12:30:40'));
  if (change) await change();
  await k.drive(here, off(here, -1000, 0), at('12:30:45'), at('12:31:25')); // on through, out of the circle
};

test("a rename made as the car drives back through the place it arrived at earlier: no arrival from the earlier visit's time inside; parked there later, the renamed place's arrival and piece (part 3, §3.3: the count starts over at every plan load; the re-review's tests-3 F1, probe 2)", async () => {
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

test("a swapped-in place reached after the item's end gets no arrival and no piece; its end line comes there after a swap made at the first place, and none after a swap made before any arrival (part 3, §3.3: draft 1, as built)", async () => {
  const k = await liveKit({ plan: PLAN });
  await atCliff(k);
  await k.stay(CLIFF, at('12:45'), at('12:50'));
  await swapTo(k, lunch(AT.harbour, AT.cliff, AT.dune));
  await k.drive(CLIFF, HARBOUR, at('13:02'), at('13:08'));
  await k.stay(HARBOUR, at('13:08'), at('13:12'));
  assert.deepEqual(said(k), [PIECES.cliff], 'no piece there: the arrival window ends at the item\'s end');
  assert.deepEqual(await arrivals(k), ['Cliffside Diner']);
  assert.deepEqual(k.agent.reminders.filter((/** @type {any} */ r) => r.watch === 'plan:lunch:ended').map((/** @type {any} */ r) => r.text), [
    'Lunch at Harbour Grill: its planned time is over. Next on the plan: Gull Point at 14:30. About 18 min by car. Leave by 14:12.',
  ]);
  k.live.dispose();
  // Swapped before any arrival, and reached after the end: nothing there.
  const early = await liveKit({ plan: PLAN });
  await swapTo(early, lunch(AT.harbour, AT.cliff, AT.dune));
  await early.drive(CLIFF, HARBOUR, at('13:02'), at('13:08'));
  await early.stay(HARBOUR, at('13:08'), at('13:12'));
  assert.deepEqual(early.agent.reminders.filter((/** @type {any} */ r) => /^plan:lunch:/.test(r.watch)), []);
  early.live.dispose();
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

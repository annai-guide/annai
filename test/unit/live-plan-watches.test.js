import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planWatches, planOf, planWords, PLAN, planned, plainReminder, onScreen, SPOT_M, NEAR_FIX_M, WINDOW_MIN, FREE_MIN, ENDED_FOR_MIN, LEAVE_LEAD_MIN } from '../../src/core/live/plan-watches.js';
import { MONTEREY, BIXBY, RIVER_INN, NEPENTHE, MCWAY, HEARST, CAMBRIA, off, at, iso, LA, liveKit } from './live-kit.js';
import { pieceGone } from '../../src/ui/screens/item.js';
import { LATE_MS } from '../../src/core/live/live.js';
import { planRows } from '../../src/core/plan.js';
import { upcoming } from '../../src/core/now.js';
import { rowName } from '../../src/ui/format.js';

/** @param {Partial<import('../../src/core/live/triggers.js').Moment>} o @returns {import('../../src/core/live/triggers.js').Moment} */
const moment = (o = {}) => ({ now: at('08:00'), fix: null, newFix: false, past: false, live: true, activity: 'still', change: null, odometer: 0, stop: null, gap: null, fastEnded: null, fired: () => false, ...o });
/** The user at p at now, with a new fix. @param {{ lat: number, lng: number }} p @param {number} now @param {Partial<import('../../src/core/live/triggers.js').Moment>} [o] */
const here = (p, now, o = {}) => moment({ now, fix: { lat: p.lat, lng: p.lng, accuracy: 10, at: now, speed: null, heading: null, source: 'gps' }, newFix: true, ...o });
const ITEMS = [
  { path: '/plan/nepenthe.json', item: { id: 'nepenthe', title: 'Lunch at Nepenthe', fixed: true, start: { at: '2026-11-27T12:00:00-08:00', tz: LA }, end: { at: '2026-11-27T13:15:00-08:00', tz: LA }, place: { name: 'Nepenthe', ...NEPENTHE }, notes: 'Window table if they have one.' } },
  { path: '/plan/bixby.json', item: { id: 'bixby', title: 'Bixby Bridge photo stop', fixed: false, start: { at: '2026-11-27T09:45:00-08:00', tz: LA }, end: { at: '2026-11-27T10:05:00-08:00', tz: LA }, place: { name: 'Bixby Creek Bridge', ...BIXBY } } },
  { path: '/plan/flight.json', item: { id: 'flight', title: 'UA 123 home', kind: 'flight', fixed: true, start: { at: '2026-11-29T14:05:00-08:00', tz: LA }, place: { name: 'SFO', lat: 37.6213, lng: -122.379 }, booking: '/trip/bookings/flight.json' } },
  { path: '/plan/call.json', item: { id: 'call', title: 'Call Grandma', fixed: true, start: { at: '2026-11-27T18:00:00-08:00', tz: LA } } },
  { path: '/plan/park.json', item: { id: 'park', title: 'Day at the park', kind: 'all-day', fixed: false, start: { at: '2026-11-28T00:00:00-08:00', tz: LA }, place: { name: 'Park', lat: 36.5, lng: -121.9 } } },
  { path: '/plan/skate.json', item: { id: 'skate', title: 'Ice skating', fixed: false } },
  { path: '/plan/odd.json', item: 'not an object' },
];
const BOOKINGS = new Map([['/bookings/flight.json', { id: 'flight', kind: 'flight', status: 'confirmed', source: '/files/f.pdf', title: 'UA 123', fields: { terminal: 'T3' } }]]);
const WATCHES = planWatches(/** @type {any} */ (ITEMS), BOOKINGS, { fallbackTz: LA });
/** @param {string} id */
const find = (id) => /** @type {import('../../src/core/live/watches.js').Watch} */ (WATCHES.find((w) => w.id === id));

test("each timed item gets the plan's own watches; all-day and untimed items get none (spec §11.3)", () => {
  assert.deepEqual(WATCHES.map((w) => w.id), [
    // An item with a place and an end gets its end (plan ahead, part 2, §2.1); the flight has no end of its own (a carrier's is tested below).
    'plan:bixby:off-plan', 'plan:bixby:arrived', 'plan:bixby:ended',
    'plan:nepenthe:leave', 'plan:nepenthe:late', 'plan:nepenthe:arrived', 'plan:nepenthe:ended',
    'plan:call:coming-up',
    'plan:flight:leave', 'plan:flight:late', 'plan:flight:arrived',
    'plan:linger',
  ]);
  assert.ok(WATCHES.every((w) => w.owner === 'system' && w.when.type === 'plan'));
  assert.deepEqual(WATCHES.map((w) => w.repeat), [false, false, false, false, false, false, false, false, false, false, false, true]);
  // Fallbacks filled in from the plan data, as "Flight UA123 departs 14:05, SFO T3".
  assert.equal(find('plan:flight:leave').fallback, 'Leave soon: Flight UA 123 departs 14:05, SFO T3.');
  assert.equal(find('plan:nepenthe:leave').fallback, 'Leave soon: Lunch at Nepenthe at 12:00.');
  assert.equal(find('plan:nepenthe:arrived').fallback, 'Nepenthe: Lunch at Nepenthe. Window table if they have one.');
  assert.equal(find('plan:call:coming-up').fallback, 'In 15 min: Call Grandma at 18:00.');
  assert.equal(find('plan:flight:arrived').when.radius, 2000); // an airport is big
  assert.equal(find('plan:nepenthe:arrived').when.radius, 300);
  assert.deepEqual(find('plan:nepenthe:leave').when.from, { name: 'Bixby Creek Bridge', ...BIXBY }); // the stop before it
  assert.deepEqual(find('plan:linger').when.places.map((/** @type {any} */ p) => p.name).sort(), ['Bixby Creek Bridge', 'Nepenthe', 'Park', 'SFO']); // the all-day park's too
  assert.equal(PLAN.describe(find('plan:nepenthe:leave').when), '15 min before leaving for "Lunch at Nepenthe" at 12:00');
  assert.deepEqual(planWatches([], new Map(), { fallbackTz: LA }), []);
});

test('leave: 15 min before the estimated departure, from where the user is, else from the stop before; not once there, nor after the start', () => {
  const leave = find('plan:nepenthe:leave').when;
  // From the Big Sur River Inn, 7.0 km: about 12 min by car, so 12:00 − 27 min.
  assert.equal(PLAN.next?.(leave, here(RIVER_INN, at('10:30')), {}), at('11:33'));
  assert.equal(PLAN.check(leave, here(RIVER_INN, at('11:32')), {}), null);
  const f = PLAN.check(leave, here(RIVER_INN, at('11:33')), {});
  assert.equal(f?.text, 'Plan: time to leave soon for "Lunch at Nepenthe" (can\'t be moved, 12:00): 7.0 km away in a straight line, about 12 min by car');
  assert.equal(f?.at, at('11:33'));
  assert.equal(f?.fallback, 'Leave in about 15 min: Lunch at Nepenthe at 12:00. About 12 min by car.');
  // Without a position: from Bixby, the plan's stop before (21.2 km, 36 min).
  assert.equal(PLAN.next?.(leave, moment({ now: at('10:00') }), {}), at('11:09'));
  assert.equal(PLAN.check(leave, here(off(NEPENTHE, 100, 0), at('11:50')), {}), null); // already there
  assert.equal(PLAN.check(leave, here(RIVER_INN, at('12:00')), {}), null); // it has started: running late says so
  const call = find('plan:call:coming-up').when;
  assert.equal(PLAN.next?.(call, moment(), {}), at('17:45'));
  assert.equal(PLAN.check(call, moment({ now: at('17:44') }), {}), null);
  const on = PLAN.check(call, moment({ now: at('17:45') }), {});
  assert.deepEqual(on, { text: 'Plan: "Call Grandma" (can\'t be moved) starts at 18:00, in 15 min', at: at('17:45'), fallback: 'In 15 min: Call Grandma at 18:00.', say: { event: 'coming-up', what: /** @type {any} */ (find('plan:call:coming-up').say).what, left: 15 } });
});

test('arrived: stopped 2 min there, or 5 min inside; driving past is not arriving; inferred on coming back on screen', () => {
  const arrived = find('plan:nepenthe:arrived').when;
  const mem = {};
  assert.equal(PLAN.check(arrived, here(NEPENTHE, at('11:48'), { stop: { ...NEPENTHE, since: at('11:48') } }), mem), null);
  assert.equal(PLAN.check(arrived, here(NEPENTHE, at('11:49'), { stop: { ...NEPENTHE, since: at('11:48') } }), mem), null);
  assert.deepEqual(PLAN.check(arrived, here(NEPENTHE, at('11:50'), { stop: { ...NEPENTHE, since: at('11:48') } }), mem), {
    text: 'Plan: you arrived at Nepenthe for "Lunch at Nepenthe" (can\'t be moved, 12:00). The on-the-day skill says what to say', place: { name: 'Nepenthe', ...NEPENTHE },
  });
  // Walking about inside for 5 minutes (the stop keeps moving).
  const walk = {};
  for (const [t, dx] of /** @type {[string, number][]} */ ([['11:00', 0], ['11:02', 120], ['11:04', -120]])) {
    assert.equal(PLAN.check(arrived, here(off(NEPENTHE, dx, 0), at(t), { stop: { ...off(NEPENTHE, dx, 0), since: at(t) } }), walk), null);
  }
  assert.ok(PLAN.check(arrived, here(NEPENTHE, at('11:05'), { stop: { ...NEPENTHE, since: at('11:05') } }), walk));
  // Driving past at 50 km/h: inside for half a minute.
  const past = {};
  assert.equal(PLAN.check(arrived, here(off(NEPENTHE, -250, 0), at('11:00')), past), null);
  assert.equal(PLAN.check(arrived, here(off(NEPENTHE, 250, 0), at('11:00:36')), past), null);
  assert.equal(PLAN.check(arrived, here(off(NEPENTHE, 1000, 0), at('11:01')), past), null);
  assert.equal(PLAN.check(arrived, here(NEPENTHE, at('08:00'), { stop: { ...NEPENTHE, since: at('07:50') } }), {}), null); // before its window
  const back = PLAN.check(arrived, here(NEPENTHE, at('12:10'), { gap: { since: at('11:40'), from: null } }), {});
  assert.equal(back?.text, 'Plan: you arrived at Nepenthe for "Lunch at Nepenthe" (can\'t be moved, 12:00), inferred on coming back on screen. The on-the-day skill says what to say');
});

test('running late: when the estimated arrival is more than 5 min past the start; not once arrived, nor inside; not hours early', () => {
  const late = find('plan:nepenthe:late').when;
  assert.equal(PLAN.check(late, here(RIVER_INN, at('11:50')), {}), null); // 12 min: 12:02
  const f = PLAN.check(late, here(BIXBY, at('11:40')), {});
  assert.equal(f?.text, 'Plan: running late for "Lunch at Nepenthe" (can\'t be moved, 12:00): 21.2 km away, about 36 min by car, so about 16 min late');
  assert.equal(f?.fallback, 'Running late: Lunch at Nepenthe at 12:00. About 36 min away.');
  assert.equal(PLAN.check(late, here(BIXBY, at('11:40'), { fired: (id) => id === 'plan:nepenthe:arrived' }), {}), null);
  assert.equal(PLAN.check(late, here(off(NEPENTHE, 50, 0), at('12:20')), {}), null);
  assert.equal(PLAN.check(late, here(BIXBY, at('08:30')), {}), null); // more than 3 h before
  assert.equal(PLAN.next?.(late, here(BIXBY, at('08:30')), {}), at('11:29:01'));
  assert.ok(PLAN.check(late, here(BIXBY, at('11:29:01')), {}));
  assert.equal(PLAN.check(late, moment({ now: at('11:40') }), {}), null); // no position: can't tell
});

test('off plan: far from a flexible item 10 min into its time; or stopped 20 min somewhere not on the plan, once a spot', () => {
  const offPlan = find('plan:bixby:off-plan').when;
  assert.equal(PLAN.check(offPlan, here(RIVER_INN, at('09:54')), {}), null);
  assert.equal(PLAN.check(offPlan, here(off(BIXBY, 0, -2000), at('09:56')), {}), null);
  assert.equal(PLAN.check(offPlan, here(RIVER_INN, at('09:56')), {})?.text,
    'Off plan: "Bixby Bridge photo stop" is planned for 09:45–10:05 at Bixby Creek Bridge, and the user is 14.1 km away. The replanning skill says what to do');
  assert.equal(PLAN.check(offPlan, here(RIVER_INN, at('09:56'), { fired: (id) => id === 'plan:bixby:arrived' }), {}), null);
  const linger = find('plan:linger').when;
  const mem = /** @type {Record<string, any>} */ ({});
  assert.equal(PLAN.check(linger, here(MONTEREY, at('08:30')), mem), null); // where live mode first found the user
  assert.equal(PLAN.check(linger, here(MONTEREY, at('08:55'), { stop: { ...MONTEREY, since: at('08:30') } }), mem), null);
  const s = { ...RIVER_INN, since: at('10:08') };
  assert.equal(PLAN.next?.(linger, here(RIVER_INN, at('10:10'), { stop: s }), mem), at('10:28'));
  assert.equal(PLAN.check(linger, here(RIVER_INN, at('10:27'), { stop: s }), mem), null);
  const f = PLAN.check(linger, here(RIVER_INN, at('10:28'), { stop: s }), mem);
  assert.equal(f?.text, "Off plan: the user has been stopped for 20 min at a place that isn't on the plan (36.2700, -121.8070); next on the plan: \"Lunch at Nepenthe\" at 12:00. The replanning skill says what to do");
  assert.equal(f?.fallback, 'Next on the plan: Lunch at Nepenthe at 12:00.');
  assert.equal(f?.at, at('10:28'));
  mem.lastPlace = f?.place; // the engine keeps where it last fired
  assert.equal(PLAN.check(linger, here(RIVER_INN, at('11:00'), { stop: s }), mem), null);
  assert.equal(PLAN.check(linger, here(NEPENTHE, at('12:30'), { stop: { ...NEPENTHE, since: at('11:50') } }), { home: MONTEREY }), null); // a plan place
  assert.equal(PLAN.check(linger, moment({ now: at('11:00'), past: true, fix: here(RIVER_INN, at('10:00')).fix, stop: s }), { home: MONTEREY }), null); // a catch-up's first look
});

test("every place the Itinerary has is a plan place, in one list for the stopped line, the now block's near and an arrival's stamp: an all-day item's, one with no time and a booked dinner's, as a timed item's (a stop at the day's fair was \"not on the plan\", and the now block named no place at the booked table)", async () => {
  const k = await liveKit({
    plan: {
      lunch: { title: 'Lunch', fixed: false, start: { at: iso('12:00'), tz: LA }, place: { name: 'Nepenthe', ...NEPENTHE } },
      fair: { title: 'Harbor fair', kind: 'all-day', fixed: false, start: { at: iso('00:00'), tz: LA }, place: { name: 'Fairground', ...MCWAY } },
      aquarium: { title: 'Aquarium', fixed: false, place: { name: 'Aquarium', ...HEARST } },
    },
    bookings: { dinner: { id: 'dinner', kind: 'restaurant', status: 'confirmed', source: '/files/d.pdf', title: 'Dinner booked', start: { at: iso('19:00'), tz: LA }, place: { name: 'Booked table', ...CAMBRIA } } },
  });
  // The now block's near and an arrival's stamp read live mode's places.
  for (const [p, name] of /** @type {[{ lat: number, lng: number }, string][]} */ ([[NEPENTHE, 'Nepenthe'], [MCWAY, 'Fairground'], [HEARST, 'Aquarium'], [CAMBRIA, 'Booked table']])) assert.equal(k.live.near(p)?.name, name);
  // The stopped line reads the linger watch's.
  const linger = /** @type {any} */ ((await planOf(k.ws, k.trip, LA)).watches.find((w) => w.id === 'plan:linger')).when;
  const stopped = (/** @type {{ lat: number, lng: number }} */ p) => PLAN.check(linger, here(p, at('15:30'), { stop: { ...p, since: at('15:00') } }), { home: MONTEREY });
  assert.equal(stopped(NEPENTHE), null); // its arrival is the item's own reminder
  for (const p of [MCWAY, HEARST, CAMBRIA]) assert.equal(stopped(p)?.quiet, true); // for the log and its stamp: nothing is said
  assert.match(stopped(RIVER_INN)?.text ?? '', /isn't on the plan/);
  assert.equal(stopped(RIVER_INN)?.quiet, undefined);
  k.live.dispose();
});

test("a wake says when an item's time is its booking's time Shiori isn't sure of, beside \"can't be moved\" (the 固定 re-review's L2)", () => {
  const items = [{ path: '/plan/out.json', item: { id: 'out', title: 'Check out', fixed: true, booking: '/trip/bookings/inn.json', start: { at: '2026-11-28T11:00:00-08:00', tz: LA } } }];
  const inn = { id: 'inn', kind: 'lodging', status: 'unverified', source: '/files/i.pdf', title: 'Harbor Test Inn', unsure: ['end'], start: { at: '2026-11-27T15:00:00-08:00', tz: LA }, end: { at: '2026-11-28T11:00:00-08:00', tz: LA } };
  const wake = (/** @type {any} */ b) => {
    const [w] = planWatches(items, new Map([['/bookings/inn.json', b]]), { fallbackTz: LA });
    assert.equal(w.id, 'plan:out:coming-up');
    return PLAN.check(w.when, moment({ now: Date.parse('2026-11-28T10:50:00-08:00') }), {})?.text;
  };
  assert.equal(wake(inn), 'Plan: "Check out" (can\'t be moved; not sure the time was read right) starts at 11:00, in 10 min');
  assert.equal(wake({ ...inn, unsure: ['start'] }), 'Plan: "Check out" (can\'t be moved) starts at 11:00, in 10 min');
});

test("a wake shows an item's start: an unsure end of its booking doesn't make a sure start unsure (the review of booking-check, F1)", () => {
  const items = [{ path: '/plan/stay.json', item: { id: 'stay', title: 'Stay', fixed: true, booking: '/trip/bookings/inn.json', start: { at: '2026-11-27T15:00:00-08:00', tz: LA }, end: { at: '2026-11-28T11:00:00-08:00', tz: LA } } }];
  const inn = { id: 'inn', kind: 'lodging', status: 'unverified', source: '/files/i.pdf', title: 'Harbor Test Inn', unsure: ['end'], start: { at: '2026-11-27T15:00:00-08:00', tz: LA }, end: { at: '2026-11-28T11:00:00-08:00', tz: LA } };
  const wake = (/** @type {any} */ b) => {
    const [w] = planWatches(items, new Map([['/bookings/inn.json', b]]), { fallbackTz: LA });
    assert.equal(w.id, 'plan:stay:coming-up');
    assert.ok(planWatches(items, new Map([['/bookings/inn.json', b]]), { fallbackTz: LA }).every((x) => x.when.unsure === (b.unsure[0] === 'start')), 'every wake of the item carries the same answer');
    return PLAN.check(w.when, moment({ now: Date.parse('2026-11-27T14:50:00-08:00') }), {})?.text;
  };
  assert.equal(wake(inn), 'Plan: "Stay" (can\'t be moved) starts at 15:00, in 10 min');
  assert.equal(wake({ ...inn, unsure: ['start'] }), 'Plan: "Stay" (can\'t be moved; not sure the time was read right) starts at 15:00, in 10 min');
});

test("the off-plan wake shows a flexible item's end too, so an unsure end of its booking marks that wake alone (the second opinion on booking-check's fix round)", () => {
  const items = [{ path: '/plan/dinner.json', item: { id: 'dinner', title: 'Dinner', fixed: false, booking: '/trip/bookings/table.json', start: { at: '2026-11-27T19:00:00-08:00', tz: LA }, end: { at: '2026-11-27T21:00:00-08:00', tz: LA }, place: { name: 'Nepenthe', ...NEPENTHE } } }];
  const table = { id: 'table', kind: 'restaurant', status: 'unverified', source: '/files/t.pdf', title: 'Nepenthe', unsure: ['end'], start: { at: '2026-11-27T19:00:00-08:00', tz: LA }, end: { at: '2026-11-27T21:00:00-08:00', tz: LA } };
  const wakes = (/** @type {any} */ b) => {
    const ws = planWatches(items, new Map([['/bookings/table.json', b]]), { fallbackTz: LA });
    assert.deepEqual(ws.map((w) => w.id), ['plan:dinner:off-plan', 'plan:dinner:arrived', 'plan:dinner:ended', 'plan:linger']);
    const offPlan = PLAN.check(ws[0].when, here(RIVER_INN, at('19:15')), {})?.text;
    const arrived = PLAN.check(ws[1].when, here(NEPENTHE, at('19:05'), { stop: { ...NEPENTHE, since: at('19:00') } }), {})?.text;
    return [offPlan, arrived];
  };
  assert.deepEqual(wakes(table), [
    'Off plan: "Dinner" (not sure the time was read right) is planned for 19:00–21:00 at Nepenthe, and the user is 7.0 km away. The replanning skill says what to do',
    'Plan: you arrived at Nepenthe for "Dinner" (19:00). The on-the-day skill says what to say', // the arrived wake shows the start alone, which is sure
  ]);
  assert.deepEqual(wakes({ ...table, unsure: [] }), [
    'Off plan: "Dinner" is planned for 19:00–21:00 at Nepenthe, and the user is 7.0 km away. The replanning skill says what to do',
    'Plan: you arrived at Nepenthe for "Dinner" (19:00). The on-the-day skill says what to say',
  ]);
  assert.match(String(wakes({ ...table, unsure: ['start'] })[1]), /\(not sure the time was read right, 19:00\)\. The on-the-day skill says what to say$/);
});

/** The off-plan wake's words for a flexible item, with the user at the Big Sur River Inn. @param {any} item @param {number} now @param {Map<string, any>} [bookings] */
const offPlanSaid = (item, now, bookings = new Map()) => {
  const w = planWatches([{ path: '/plan/x.json', item: { fixed: false, ...item } }], bookings, { fallbackTz: LA }).find((x) => x.when.event === 'off-plan');
  return PLAN.check(/** @type {any} */ (w).when, here(RIVER_INN, now), {})?.text ?? null;
};

test("the off-plan wake says no end for an item with none (it said an hour after the start: the scope audit's off-plan range)", () => {
  const bixby = { title: 'Bixby Bridge photo stop', start: { at: '2026-11-27T09:45:00-08:00', tz: LA }, place: { name: 'Bixby Creek Bridge', ...BIXBY } };
  const said = 'Off plan: "Bixby Bridge photo stop" is planned for 09:45 at Bixby Creek Bridge, and the user is 14.1 km away. The replanning skill says what to do';
  assert.equal(offPlanSaid(bixby, at('10:40')), said); // it said "09:45–10:45"
  assert.equal(offPlanSaid(bixby, at('10:46')), null); // the hour after the start stays as when it may wake her
  assert.equal(offPlanSaid({ ...bixby, end: { at: '2026-11-27T09:00:00-08:00', tz: LA } }, at('09:56')), said); // an end that isn't after the start is none
});

test("the off-plan wake names both days of an item that ends on a later day, on the item's own clock (it said \"19:00–11:00\": the scope audit's off-plan range)", () => {
  const night = { title: 'Night at Nepenthe', start: { at: '2026-11-27T19:00:00-08:00', tz: LA }, end: { at: '2026-11-28T11:00:00-08:00', tz: LA }, place: { name: 'Nepenthe', ...NEPENTHE } };
  const said = 'Off plan: "Night at Nepenthe" is planned from Fri 2026-11-27 19:00 (GMT-8) to Sat 2026-11-28 11:00 (GMT-8) at Nepenthe, and the user is 7.0 km away. The replanning skill says what to do';
  assert.equal(offPlanSaid(night, at('19:15')), said);
  // After midnight, "23:30" alone would read as today's.
  assert.equal(offPlanSaid({ ...night, start: { at: '2026-11-27T23:30:00-08:00', tz: LA } }, at('00:15', '2026-11-28')),
    'Off plan: "Night at Nepenthe" is planned from Fri 2026-11-27 23:30 (GMT-8) to Sat 2026-11-28 11:00 (GMT-8) at Nepenthe, and the user is 7.0 km away. The replanning skill says what to do');
  // Over a clock change, each time with its own offset.
  assert.equal(offPlanSaid({ ...night, start: { at: '2026-10-31T19:00:00-07:00', tz: LA }, end: { at: '2026-11-01T11:00:00-08:00', tz: LA } }, Date.parse('2026-10-31T19:15:00-07:00')),
    'Off plan: "Night at Nepenthe" is planned from Sat 2026-10-31 19:00 (GMT-7) to Sun 2026-11-01 11:00 (GMT-8) at Nepenthe, and the user is 7.0 km away. The replanning skill says what to do');
});

test("the off-plan wake's doubt follows the times it says: an unsure end it doesn't say doesn't mark a sure start", () => {
  const table = { id: 'table', kind: 'restaurant', status: 'unverified', source: '/files/t.pdf', title: 'Nepenthe', unsure: ['end'], start: { at: '2026-11-27T19:00:00-08:00', tz: LA }, end: { at: '2026-11-27T07:00:00-08:00', tz: LA } };
  const dinner = { title: 'Dinner', booking: '/trip/bookings/table.json', start: table.start, end: table.end, place: { name: 'Nepenthe', ...NEPENTHE } };
  assert.equal(offPlanSaid(dinner, at('19:15'), new Map([['/bookings/table.json', table]])),
    'Off plan: "Dinner" is planned for 19:00 at Nepenthe, and the user is 7.0 km away. The replanning skill says what to do');
  assert.equal(offPlanSaid(dinner, at('19:15'), new Map([['/bookings/table.json', { ...table, unsure: ['start'] }]])),
    'Off plan: "Dinner" (not sure the time was read right) is planned for 19:00 at Nepenthe, and the user is 7.0 km away. The replanning skill says what to do');
});

test("the off-plan wake asks in an item's first hour: far 30 min into a long flexible item wakes her, 90 min in doesn't", () => {
  const long = { title: 'Afternoon at Bixby Creek', start: { at: '2026-11-27T13:00:00-08:00', tz: LA }, end: { at: '2026-11-27T17:00:00-08:00', tz: LA }, place: { name: 'Bixby Creek Bridge', ...BIXBY } };
  assert.equal(offPlanSaid(long, at('13:30')),
    'Off plan: "Afternoon at Bixby Creek" is planned for 13:00–17:00 at Bixby Creek Bridge, and the user is 14.1 km away. The replanning skill says what to do');
  assert.equal(offPlanSaid(long, at('14:30')), null); // past its first hour: a stop off the plan is linger's
  const w = planWatches([{ path: '/plan/long.json', item: { fixed: false, ...long } }], new Map(), { fallbackTz: LA })[0];
  assert.equal(PLAN.describe(w.when), 'when far from "Afternoon at Bixby Creek" in the first 60 min of its time');
});

/** A flexible stay from 15:00 to 11:00 the next day at the Big Sur River Inn, and dinner at Nepenthe from 19:00. */
const STAY = { title: 'Stay at Big Sur River Inn', fixed: false, start: { at: '2026-11-27T15:00:00-08:00', tz: LA }, end: { at: '2026-11-28T11:00:00-08:00', tz: LA }, place: { name: 'Big Sur River Inn', ...RIVER_INN } };
const DINNER = { title: 'Dinner at Nepenthe', fixed: true, start: { at: '2026-11-27T19:00:00-08:00', tz: LA }, end: { at: '2026-11-27T20:30:00-08:00', tz: LA }, place: { name: 'Nepenthe', ...NEPENTHE } };
/**
 * What wakes her when annai is opened at dinner: live mode's first fixes are at Nepenthe from 19:30, 7.0 km from the inn, which the
 * traveller hasn't reached yet. @param {Record<string, any>} plan @returns {Promise<string[]>}
 */
async function openedAtDinner(plan) {
  const k = await liveKit({ plan, start: at('19:25') });
  await k.stay(NEPENTHE, at('19:30'), at('19:40'), 60);
  k.live.dispose();
  return k.agent.wakes.map((x) => String(x.text));
}

test("a stay that runs overnight doesn't wake her \"off plan\" at the dinner the plan has (it did: the stay was planned too)", async () => {
  const texts = await openedAtDinner({ stay: STAY, dinner: DINNER });
  assert.deepEqual(texts.filter((x) => x.includes('Off plan')), []);
  assert.ok(texts.some((x) => x.startsWith('Plan: you arrived at Nepenthe for "Dinner at Nepenthe"')), texts.join('\n'));
});

test("a stay that runs overnight doesn't wake her \"off plan\" at a dinner the plan doesn't have, 4 h after the stay's start", async () => {
  assert.deepEqual((await openedAtDinner({ stay: STAY })).filter((x) => x.includes('Off plan')), []);
});

/** The linger watch of a plan with Bixby's photo stop today and the Hearst Castle tour on the day after (fixed, 16:30). */
const lingerOf = () => planWatches([
  { path: '/plan/bixby.json', item: { id: 'bixby', title: 'Bixby Bridge photo stop', fixed: false, start: { at: '2026-11-27T09:45:00-08:00', tz: LA }, end: { at: '2026-11-27T10:05:00-08:00', tz: LA }, place: { name: 'Bixby Creek Bridge', ...BIXBY } } },
  { path: '/plan/castle.json', item: { id: 'castle', title: 'Hearst Castle tour', fixed: true, start: { at: '2026-11-28T16:30:00-08:00', tz: LA }, place: { name: 'Hearst Castle', ...HEARST } } },
], new Map(), { fallbackTz: LA }).find((x) => x.id === 'plan:linger');

test("the linger wake names the day of the next item when it isn't the moment's day, in Shiori's words and in the data the user's are made from (it said \"at 16:30\" for tomorrow's)", () => {
  const linger = /** @type {any} */ (lingerOf()).when;
  const stopped = (/** @type {string} */ hhmm, /** @type {string} */ since) => PLAN.check(linger, here(RIVER_INN, at(hhmm), { stop: { ...RIVER_INN, since: at(since) } }), { home: MONTEREY });
  // 13:20 on the 27th: the day's timed items are over, and the next is tomorrow's, at a clock time later than now.
  const f = stopped('13:20', '13:00');
  assert.equal(f?.text, "Off plan: the user has been stopped for 20 min at a place that isn't on the plan (36.2700, -121.8070); next on the plan: \"Hearst Castle tour\" at Sat 2026-11-28 16:30 (GMT-8). The replanning skill says what to do");
  assert.equal(f?.fallback, 'Next on the plan: Hearst Castle tour at Sat 2026-11-28 16:30 (GMT-8).');
  assert.deepEqual(/** @type {any} */ (f?.say).next, { title: 'Hearst Castle tour', at: at('16:30', '2026-11-28'), tz: LA, later: true });
  assert.equal(planWords(/** @type {any} */ (f?.say)), 'Next on the itinerary: Hearst Castle tour at Sat, Nov 28, 16:30.'); // the user's own line says it too
  // The same item on the moment's own day names no day, as before: the time alone is true.
  const same = PLAN.check(linger, here(RIVER_INN, at('13:20', '2026-11-28'), { stop: { ...RIVER_INN, since: at('13:00', '2026-11-28') } }), { home: MONTEREY });
  assert.equal(same?.fallback, 'Next on the plan: Hearst Castle tour at 16:30.');
  assert.deepEqual(/** @type {any} */ (same?.say).next, { title: 'Hearst Castle tour', at: at('16:30', '2026-11-28'), tz: LA });
  assert.equal(planWords(/** @type {any} */ (same?.say)), 'Next on the itinerary: Hearst Castle tour at 16:30.');
  // An entry written before the day was carried reads as it did.
  assert.equal(planWords({ event: 'linger', next: { title: 'Hearst Castle tour', at: at('16:30', '2026-11-28'), tz: LA } }), 'Next on the itinerary: Hearst Castle tour at 16:30.');
  // A stored zone this browser takes none of ("-07:00" from a newer backup, on an iPhone before iOS 17.4): the time on the phone's clock, where the line was missing.
  const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ferry = (/** @type {string} */ tz) => ({ title: 'Ferry', at: at('16:30', '2026-11-28'), tz });
  for (const say of [(/** @type {string} */ tz) => ({ event: 'coming-up', what: ferry(tz) }), (/** @type {string} */ tz) => ({ event: 'linger', next: ferry(tz) }), (/** @type {string} */ tz) => ({ event: 'linger', next: { ...ferry(tz), later: true } })]) {
    assert.equal(planWords(/** @type {any} */ (say('Mars/Olympus'))), planWords(/** @type {any} */ (say(own))));
  }
});

test('a stop holds through a coarse reading whose width covers it: indoors 30 min off the plan, a reading 600 m wide and 300 m off every 5 min, the linger wake comes once', async () => {
  const k = await liveKit({ plan: { castle: { title: 'Castle tour', fixed: false, start: { at: iso('16:00'), tz: LA }, place: { name: 'Hearst Castle', ...HEARST } } } });
  await k.drive(MONTEREY, RIVER_INN, at('09:00'), at('09:40'));
  for (let i = 0; i <= 30; i++) {
    const coarse = i % 5 === 4;
    await k.fix(at('09:40:10') + i * 60_000, coarse ? off(RIVER_INN, 300, 0) : RIVER_INN, coarse ? { accuracy: 600, speed: 0 } : {});
  }
  assert.equal((await k.events(['trigger.fired'])).filter((e) => e.data.event === 'linger').length, 1);
});

/** The reminder's words for a moment: its fallback (Shiori's), and the user's, made from its data; they say the same, in English. @param {import('../../src/core/live/watches.js').Watch} watch @param {number} now */
const wordsAt = (watch, now, o = {}) => {
  const f = PLAN.check(watch.when, here(RIVER_INN, now, o), {});
  return f ? [f.fallback, planWords(/** @type {any} */ (f.say))] : null;
};

test("the leave reminder says the minutes left to leave when it fires: on time 15, 7 min late 8, past its time \"soon\" (it said \"about 15\" however late it fired)", () => {
  const leave = find('plan:nepenthe:leave').when;
  const soon = 'Leave soon: Lunch at Nepenthe at 12:00.';
  // From the River Inn (12 min by car) it is due at 11:33, and the time to leave is 11:48.
  const lunch = (/** @type {number} */ n) => `Leave in about ${n} min: Lunch at Nepenthe at 12:00. About 12 min by car.`;
  for (const [hhmm, left] of /** @type {[string, number][]} */ ([['11:33', 15], ['11:35', 13], ['11:36', 12], ['11:40', 8], ['11:47', 1]])) {
    const f = PLAN.check(leave, here(RIVER_INN, at(hhmm)), {});
    assert.equal(f?.fallback, lunch(left), hhmm);
    assert.equal(planWords(/** @type {any} */ (f?.say)), lunch(left), hhmm);
    assert.equal(/** @type {any} */ (f?.say).left, left, hhmm);
    assert.match(String(f?.text), /about 12 min by car$/); // Shiori's own text says the real distances, and no lead
  }
  // At the time to leave and past it: "soon", with no lead and no travel time beside "Running late".
  for (const hhmm of ['11:48', '11:50', '11:59']) {
    assert.deepEqual(wordsAt(find('plan:nepenthe:leave'), at(hhmm)), [soon, soon], hhmm);
  }
  // Opened at 11:50, 44 km (about 75 min) from the lunch, with no model to reach: the review's input.
  const far = PLAN.check(leave, here(off(NEPENTHE, 0, 44_000), at('11:50')), {});
  assert.equal(far?.fallback, soon);
  assert.equal(planWords(/** @type {any} */ (far?.say)), soon);
  // No position and no stop before: no travel time to count from, so no lead is said.
  const none = planWatches([{ path: '/plan/lunch.json', item: { title: 'Lunch', fixed: true, start: { at: iso('12:00'), tz: LA }, place: { name: 'Nepenthe', ...NEPENTHE } } }], new Map(), { fallbackTz: LA }).find((x) => x.id === 'plan:lunch:leave');
  assert.equal(PLAN.check(/** @type {any} */ (none).when, moment({ now: at('11:40') }), {})?.fallback, 'Leave soon: Lunch at 12:00, Nepenthe.');
  // An entry written before the minutes left were carried reads as it did: "about 15" with a travel time, else "soon".
  const what = /** @type {any} */ (find('plan:nepenthe:leave').say).what;
  assert.equal(planWords({ event: 'leave', what, minutes: 12, mode: 'drive' }), lunch(15));
  assert.equal(planWords({ event: 'leave', what, minutes: 12, mode: 'walk' }), 'Leave in about 15 min: Lunch at Nepenthe at 12:00. About 12 min on foot.');
  assert.equal(planWords({ event: 'leave', what }), soon);
});

test("the coming-up reminder says the minutes left when it fires: 15 on time, 8 when annai was opened at 17:52 (it said \"In 15 min\" for 18:00)", () => {
  const call = find('plan:call:coming-up').when;
  for (const [hhmm, left] of /** @type {[string, number][]} */ ([['17:45', 15], ['17:48', 12], ['17:52', 8], ['17:59', 1]])) {
    const f = PLAN.check(call, moment({ now: at(hhmm) }), {});
    assert.equal(f?.fallback, `In ${left} min: Call Grandma at 18:00.`, hhmm);
    assert.equal(planWords(/** @type {any} */ (f?.say)), f?.fallback, hhmm);
    assert.equal(/** @type {any} */ (f?.say).left, left, hhmm);
    assert.match(String(f?.text), new RegExp(`starts at 18:00, in ${left} min$`), hhmm); // Shiori's text said it already
  }
  // Half a minute before the start still says one minute, as Shiori's text and the phone's notification do.
  assert.equal(PLAN.check(call, moment({ now: at('17:59:40') }), {})?.fallback, 'In 1 min: Call Grandma at 18:00.');
  // The watch's own words, for the notification made for its due time (the phone counts the minutes left itself): 15; and an entry written before.
  const say = /** @type {any} */ (find('plan:call:coming-up').say);
  assert.equal(planWords(say), 'In 15 min: Call Grandma at 18:00.');
  assert.equal(planWords({ event: 'coming-up', what: say.what, left: 8 }), 'In 8 min: Call Grandma at 18:00.');
});

test("a reopened annai says the minutes left of the plan's reminders, on the live engine, in Shiori's fallback and the user's words (it said \"In 15 min\" at 17:52)", async () => {
  const CALL = { title: 'Call Grandma', fixed: true, start: { at: iso('18:00'), tz: LA } };
  for (const [hhmm, left] of /** @type {[string, number][]} */ ([['17:45', 15], ['17:52', 8]])) {
    const k = await liveKit({ live: false, plan: { call: CALL }, start: at(hhmm) });
    await k.to(at(hhmm));
    const words = k.agent.wakes.flatMap((w) => (w.fallbacks ?? []).map((/** @type {any} */ f) => [f.text, planWords(f.plan)]));
    assert.deepEqual(words, [[`In ${left} min: Call Grandma at 18:00.`, `In ${left} min: Call Grandma at 18:00.`]], hhmm);
    k.live.dispose();
  }
});

test("the leave reminder on a catch-up's first look says \"soon\": the place it counts from is where the traveller was before the phone locked, so a count would be false (it said \"about 8 min\" at 11:40)", () => {
  const leave = find('plan:nepenthe:leave').when;
  const soon = 'Leave soon: Lunch at Nepenthe at 12:00.';
  // The first look: the fix is the one from before annai went away (River Inn, 12 min by car, so the time to leave was 11:48), no new fix yet.
  const first = PLAN.check(leave, moment({ now: at('11:40'), past: true, fix: here(RIVER_INN, at('11:20')).fix }), {});
  assert.equal(first?.fallback, soon);
  assert.equal(planWords(/** @type {any} */ (first?.say)), soon);
  assert.equal(/** @type {any} */ (first?.say).left, undefined);
  assert.match(String(first?.text), /about 12 min by car$/); // Shiori's own text keeps the real distance, from the place it names
  // The same moment from a current fix keeps its count.
  assert.equal(PLAN.check(leave, here(RIVER_INN, at('11:40')), {})?.fallback, 'Leave in about 8 min: Lunch at Nepenthe at 12:00. About 12 min by car.');
});

test("a reopened annai says \"soon\" for the leave reminder wherever the traveller is by its first fix, on the live engine (it said \"about 8 min\" from the place before the lock)", async () => {
  const soon = 'Leave soon: Lunch at Nepenthe at 12:00.';
  // On the live engine: on screen at the River Inn until 11:20, the phone locks, annai is back at 11:40 and the traveller is 12 km north of Nepenthe,
  // or at the place they were; in both shapes the leave reminder says "soon", beside whatever else fires. At Nepenthe itself it is left out (the next test).
  for (const [where, p] of /** @type {[string, { lat: number, lng: number }][]} */ ([['12 km north', off(NEPENTHE, 0, 12_000)], ['the old place', RIVER_INN]])) {
    const k = await liveKit({ plan: { nepenthe: ITEMS[0].item } });
    await k.stay(RIVER_INN, at('11:00'), at('11:20'));
    k.sensors.visible(false);
    await k.settle();
    await k.to(at('11:40'));
    k.sensors.visible(true);
    await k.settle();
    await k.fix(at('11:40:05'), p);
    const said = k.agent.wakes.flatMap((w) => (w.fallbacks ?? []).filter((/** @type {any} */ f) => f.plan?.event === 'leave').map((/** @type {any} */ f) => [f.text, planWords(f.plan)]));
    assert.deepEqual(said, [[soon, soon]], where);
    k.live.dispose();
  }
});

test("a catch-up that fires an item's arrival leaves out its leave reminder: the traveller got there while annai was off screen (it said \"Leave soon: Lunch at Nepenthe at 12:00.\" beside \"Nepenthe: Lunch at Nepenthe.\")", async () => {
  // On screen at the River Inn until 11:20; the phone locks, the traveller drives to Nepenthe, and annai is back on screen there at 11:40.
  const k = await liveKit({ plan: { nepenthe: ITEMS[0].item } });
  await k.stay(RIVER_INN, at('11:00'), at('11:20'));
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('11:40'));
  k.sensors.visible(true);
  await k.settle();
  await k.fix(at('11:40:05'), NEPENTHE);
  const wakes = k.agent.wakes.filter((w) => w.kind === 'catch-up');
  assert.equal(wakes.length, 1);
  assert.deepEqual(wakes[0].fallbacks.map((/** @type {any} */ f) => [f.plan?.event, f.text]), [['arrived', 'Nepenthe: Lunch at Nepenthe. Window table if they have one.']]);
  assert.match(String(wakes[0].text), /you arrived at Nepenthe for "Lunch at Nepenthe"/);
  assert.doesNotMatch(String(wakes[0].text), /time to leave/);
  // It fired, and the log keeps it: only the catch-up's words leave it out.
  assert.ok((await k.events(['trigger.fired'])).some((e) => e.data.watch === 'plan:nepenthe:leave'));
  k.live.dispose();
});

test("an arrival in a catch-up leaves out only its own item's leave reminder: another item's leave, fired in the same catch-up, stays", async () => {
  // As above, with a walk at McWay Falls at 12:20 too: its leave is due already at 11:40 from the River Inn, and the traveller is at Nepenthe, not there.
  const falls = { title: 'Falls walk', fixed: true, start: { at: iso('12:20'), tz: LA }, place: { name: 'McWay Falls', ...MCWAY } };
  const k = await liveKit({ plan: { nepenthe: ITEMS[0].item, falls } });
  await k.stay(RIVER_INN, at('11:00'), at('11:20'));
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('11:40'));
  k.sensors.visible(true);
  await k.settle();
  await k.fix(at('11:40:05'), NEPENTHE);
  const wakes = k.agent.wakes.filter((w) => w.kind === 'catch-up');
  assert.equal(wakes.length, 1);
  assert.deepEqual(wakes[0].fallbacks.map((/** @type {any} */ f) => [f.plan?.event, f.text]), [
    ['leave', 'Leave soon: Falls walk at 12:20, McWay Falls.'],
    ['arrived', 'Nepenthe: Lunch at Nepenthe. Window table if they have one.'],
  ]);
  k.live.dispose();
});

// A trip flown to, with made-up names: a flight out of SFO on the Friday, landing at 17:30 on the other coast, after the 16:00
// check-in of a stay 3300 km from Monterey; a tour near the stay that evening; and a tour as far away on a plan with no flight.
const NY = 'America/New_York';
const FAR = { lat: 40.3, lng: -83.6 }; // made up: about 3300 km from Monterey, a 58-hour drive by the rough estimate
const AIRPORT = off(FAR, 0, -15_000);
const ny = (/** @type {string} */ hhmm, day = '2026-11-27') => Date.parse(`${day}T${hhmm}:00-05:00`);
const FLOWN = [
  { path: '/plan/out.json', item: { title: 'Flight out', kind: 'flight', fixed: true, start: { at: '2026-11-27T09:00:00-08:00', tz: LA }, end: { at: '2026-11-27T17:30:00-05:00', tz: NY }, place: { name: 'SFO', lat: 37.6213, lng: -122.379 } } },
  { path: '/plan/inn.json', item: { title: 'Check in: Harbor Inn', fixed: true, start: { at: '2026-11-27T16:00:00-05:00', tz: NY }, place: { name: 'Harbor Inn', ...FAR }, booking: '/trip/bookings/inn.json' } },
  { path: '/plan/tour.json', item: { title: 'Lighthouse tour', fixed: true, start: { at: '2026-11-27T19:00:00-05:00', tz: NY }, place: { name: 'Old Lighthouse', ...off(FAR, 4000, 0) } } },
];
const INN = new Map([['/bookings/inn.json', { id: 'inn', kind: 'lodging', status: 'confirmed', source: '/files/inn.pdf', title: 'Harbor Inn' }]]);
const flown = planWatches(/** @type {any} */ (FLOWN), INN, { fallbackTz: LA });
const flownW = (/** @type {string} */ id) => /** @type {any} */ (flown.find((w) => w.id === id)).when;
const MONDAY = at('20:44', '2026-11-23');

test("a stay's check-in gets no leave or running-late reminder: it is the earliest time to arrive, not a time to be there (it said \"Leave in about 15 min\" four days ahead)", () => {
  assert.deepEqual(flown.filter((w) => w.id.startsWith('plan:inn:')).map((w) => w.id), ['plan:inn:arrived']);
  // A stay by the item's own kind, with no booking linked, is one too.
  const own = planWatches([{ path: '/plan/lodge.json', item: { title: 'Lodge', kind: 'lodging', fixed: true, start: { at: iso('19:00'), tz: LA }, place: { name: 'Lodge', ...CAMBRIA } } }], new Map(), { fallbackTz: LA });
  assert.deepEqual(own.filter((w) => w.id !== 'plan:linger').map((w) => w.id), ['plan:lodge:arrived']);
  // A stay with no place still says it is coming up: that is true wherever the traveller is.
  const bare = planWatches([{ path: '/plan/lodge.json', item: { title: 'Lodge', kind: 'lodging', fixed: true, start: { at: iso('19:00'), tz: LA } } }], new Map(), { fallbackTz: LA });
  assert.deepEqual(bare.map((w) => w.id), ['plan:lodge:coming-up']);
});

test('no leave or running-late reminder on screen for a place farther than a day\'s drive: four days ahead from home, it said "Leave in about 15 min ... about 5521 min by car"', () => {
  // On a plan with no flight: the tour alone, 3300 km from where the traveller is on the Monday evening.
  const alone = planWatches([FLOWN[2]], new Map(), { fallbackTz: LA });
  const leave = /** @type {any} */ (alone.find((w) => w.id === 'plan:tour:leave')).when;
  const late = /** @type {any} */ (alone.find((w) => w.id === 'plan:tour:late')).when;
  // The screen says nothing from a position a flight away, whenever it looks; the relay's copy counts as with no position (half an hour before).
  for (const t of [MONDAY, at('09:00', '2026-11-24'), ny('18:30'), ny('18:40')]) assert.equal(PLAN.check(leave, here(MONTEREY, t), {}), null, new Date(t).toISOString());
  assert.equal(PLAN.next?.(leave, here(MONTEREY, MONDAY), {}), ny('18:30'));
  assert.equal(PLAN.next?.(leave, moment({ now: MONDAY }), {}), ny('18:30'));
  assert.equal(PLAN.check(late, here(MONTEREY, ny('18:30')), {}), null);
  assert.equal(PLAN.next?.(late, here(MONTEREY, ny('18:30')), {}), null);
  // A day's drive is the Plan's line between a leg and a flight (LEG_MAX_KM, 1000 km): just inside it the drive is counted, beyond it not.
  const within = planWatches([{ path: '/plan/x.json', item: { title: 'Tour', fixed: true, start: { at: iso('12:00', '2026-11-28'), tz: LA }, place: { name: 'Far', ...off(MONTEREY, 0, -999_000) } } }], new Map(), { fallbackTz: LA });
  const beyond = planWatches([{ path: '/plan/x.json', item: { title: 'Tour', fixed: true, start: { at: iso('12:00', '2026-11-28'), tz: LA }, place: { name: 'Far', ...off(MONTEREY, 0, -1_001_000) } } }], new Map(), { fallbackTz: LA });
  const leaveOf = (/** @type {any[]} */ ws) => ws.find((w) => w.id === 'plan:x:leave').when;
  const lateOf = (/** @type {any[]} */ ws) => ws.find((w) => w.id === 'plan:x:late').when;
  const counted = PLAN.next?.(leaveOf(within), here(MONTEREY, at('08:00')), {});
  assert.equal(typeof counted, 'number'); // a drive counted from here (not null, which Number() reads as 0)...
  assert.ok(/** @type {number} */ (counted) < at('11:00', '2026-11-28')); // ...due long before the half hour
  assert.equal(PLAN.next?.(leaveOf(beyond), here(MONTEREY, at('08:00')), {}), at('11:30', '2026-11-28')); // not counted: half an hour before
  assert.equal(PLAN.check(leaveOf(beyond), here(MONTEREY, at('11:30', '2026-11-28')), {}), null);
  assert.equal(PLAN.check(lateOf(beyond), here(MONTEREY, at('11:50', '2026-11-28')), {}), null);
});

test("what comes after a flight waits for it to arrive: no leave or running late from the plane, then from where the traveller is", () => {
  // The user's shape: home on the Monday evening, the tour after the flight; nothing for it until the flight has landed at 17:30.
  const tourLeave = flownW('plan:tour:leave');
  const tourLate = flownW('plan:tour:late');
  // The relay holds its copy from home (the review's F1), counted from the plan's stop before, the stay 4 km from the tour (7 min, and the
  // 15 of the lead: 18:38); the position at home, a flight away, counts as none.
  assert.equal(PLAN.next?.(tourLeave, here(MONTEREY, MONDAY), {}), ny('18:38'));
  assert.equal(PLAN.check(tourLeave, here(MONTEREY, MONDAY), {}), null);
  // A diner 3 km from the tour at 18:00, between the stay and the tour, is the tour's stop before instead (6 min and the 15: 18:39). Without
  // the plan's stop before, as with no stay or diner, it is half an hour before (18:30).
  const dined = planWatches(/** @type {any} */ ([...FLOWN.slice(0, 2), { path: '/plan/diner.json', item: { title: 'Diner', fixed: true, start: { at: '2026-11-27T18:00:00-05:00', tz: NY }, place: { name: 'Corner Diner', lat: 40.327, lng: -83.55 } } }, FLOWN[2]]), INN, { fallbackTz: LA });
  assert.equal(PLAN.next?.(/** @type {any} */ (dined.find((w) => w.id === 'plan:tour:leave')).when, here(MONTEREY, MONDAY), {}), ny('18:39'));
  // Never before the flight has landed: a tour at 17:50 is due at the landing (17:30), not half an hour before it (17:20).
  const soon = planWatches(/** @type {any} */ ([FLOWN[0], { path: '/plan/soon.json', item: { title: 'Soon tour', fixed: true, start: { at: '2026-11-27T17:50:00-05:00', tz: NY }, place: { name: 'Dock', ...off(FAR, 1000, 0) } } }]), new Map(), { fallbackTz: LA });
  assert.equal(PLAN.next?.(/** @type {any} */ (soon.find((w) => w.id === 'plan:soon:leave')).when, here(MONTEREY, MONDAY), {}), ny('17:30'));
  // On the plane, 300 km out at 17:00: neither "leave" nor "running late", though a drive from there would be late.
  const plane = off(FAR, 0, -300_000);
  assert.equal(PLAN.check(tourLeave, here(plane, ny('17:00')), {}), null);
  assert.equal(PLAN.check(tourLate, here(plane, ny('17:00')), {}), null);
  assert.equal(PLAN.next?.(tourLate, here(plane, ny('17:00')), {}), ny('17:30'));
  // Landed, at the airport 15.5 km away (about 27 min by car): due at 18:18, as any leave reminder.
  assert.equal(PLAN.next?.(tourLeave, here(AIRPORT, ny('17:35')), {}), ny('18:18'));
  assert.equal(PLAN.check(tourLeave, here(AIRPORT, ny('18:18')), {})?.fallback, 'Leave in about 15 min: Lighthouse tour at 19:00, Old Lighthouse. About 27 min by car.');

});

test("what comes after a train within a day's drive waits for it to arrive, and isn't counted from the station it left (the second opinion's gap: the test was masked)", () => {
  // From Monterey at 07:00, arriving 09:00 at a station 400 km south; a pier tour at 13:00, 1 km from it.
  const STATION = off(MONTEREY, 0, -400_000);
  const ridden0 = () => ({ path: '/plan/train.json', item: { title: 'Coast train', fixed: true, start: { at: iso('07:00'), tz: LA }, end: { at: iso('09:00'), tz: LA }, place: { name: 'Monterey station', ...MONTEREY }, booking: '/trip/bookings/train.json' } });
  const TRAIN_BOOKING = { id: 'train', kind: 'rail', status: 'confirmed', source: '/files/t.pdf', title: 'Coast train' };
  const ridden = planWatches(/** @type {any} */ ([
    ridden0(),
    { path: '/plan/pier.json', item: { title: 'Pier tour', fixed: true, start: { at: iso('13:00'), tz: LA }, place: { name: 'South pier', ...off(STATION, 1000, 0) } } },
  ]), new Map([['/bookings/train.json', TRAIN_BOOKING]]), { fallbackTz: LA });
  const pier = /** @type {any} */ (ridden.find((w) => w.id === 'plan:pier:leave')).when;
  // On the train: a drive of 390 km would be due long ago; the train isn't.
  assert.equal(PLAN.check(pier, here(off(MONTEREY, 0, -10_000), at('07:05')), {}), null);
  // Running late waits for the train too: a pier at 11:30 (its window opens at 08:30, before the train arrives at 09:00), and a position
  // 250 km from it at 08:30, on the train: a drive from there (277 min) would be 97 min late, but they are carried. Removing the wait for the
  // arrival (`after`) from the late check fails this. Once the train has arrived, from the same distance, it is late.
  const early = planWatches(/** @type {any} */ ([ridden0(), { path: '/plan/early.json', item: { title: 'Early pier tour', fixed: true, start: { at: iso('11:30'), tz: LA }, place: { name: 'North pier', ...off(STATION, 1000, 0) } } }]), new Map([['/bookings/train.json', TRAIN_BOOKING]]), { fallbackTz: LA });
  const earlyLate = /** @type {any} */ (early.find((w) => w.id === 'plan:early:late')).when;
  const onTrain = off(STATION, 0, 250_000);
  assert.equal(PLAN.check(earlyLate, here(onTrain, at('08:30')), {}), null);
  assert.equal(PLAN.check(earlyLate, here(onTrain, at('08:59')), {}), null);
  assert.match(String(PLAN.check(earlyLate, here(onTrain, at('09:00')), {})?.text), /about 127 min late$/);
  // Arrived at 09:00, 1 km away on foot (18 min): the time to leave is 12:27.
  assert.equal(PLAN.next?.(pier, here(STATION, at('09:00')), {}), at('12:27'));
  assert.equal(PLAN.check(pier, here(STATION, at('12:27')), {})?.fallback, 'Leave in about 15 min: Pier tour at 13:00, South pier. About 18 min on foot.');
  // With no position (live mode off, or the copy at the push relay): not counted from the station the train left (that would be due at
  // 09:00, the arrival), but half an hour before. Removing the reset of the stop before fails this.
  assert.equal(PLAN.next?.(pier, moment({ now: at('06:00') }), {}), at('12:30'));
  assert.equal(PLAN.check(pier, moment({ now: at('07:05') }), {}), null);
  assert.equal(PLAN.check(pier, moment({ now: at('09:00') }), {}), null);
  assert.equal(PLAN.check(pier, moment({ now: at('12:29') }), {}), null);
  assert.equal(PLAN.check(pier, moment({ now: at('12:30') }), {})?.fallback, 'Leave soon: Pier tour at 13:00, South pier.');
});

test("a flight's leave reminder aims to be at the airport 2 h before it departs; running late only when they'd be there under 1 h before (it said to leave so as to arrive at 14:05 for a 14:05 flight)", () => {
  const SFO = { lat: 37.6213, lng: -122.379 };
  const home = off(SFO, 0, 25_000); // 25 km: 35 km of road, 36 min at 50 km/h for the first 30 and 3.75 at 80 km/h for the rest: 40 min by car
  const day = '2026-11-29';
  const leave = find('plan:flight:leave').when;
  const late = find('plan:flight:late').when;
  // 14:05 − 2 h − 40 min − the 15-minute lead: due at 11:10, to leave at 11:25 and be there by 12:05.
  assert.equal(PLAN.next?.(leave, here(home, at('08:00', day)), {}), at('11:10', day));
  assert.equal(PLAN.check(leave, here(home, at('11:09', day)), {}), null);
  const f = PLAN.check(leave, here(home, at('11:10', day)), {});
  assert.equal(f?.fallback, 'Leave in about 15 min: Flight UA 123 departs 14:05, SFO T3. About 40 min by car.');
  assert.equal(f?.text, 'Plan: time to leave soon for "UA 123 home" (can\'t be moved, 14:05): 25.0 km away in a straight line, about 40 min by car, to be there by 12:05');
  assert.equal(PLAN.describe(leave), '15 min before leaving for "UA 123 home" at 14:05, to be there by 12:05');
  // Past the time to be there, the leave reminder has nothing left to say.
  assert.equal(PLAN.check(leave, here(home, at('12:05', day)), {}), null);
  // Running late (the user's pick, "Under 1 hour before"): only when the traveller would reach the airport less than an hour before the
  // departure, about when check-in and bag drop close: after 13:05, and the usual 5 min of grace. Missing the 2-hour mark alone isn't it.
  assert.equal(PLAN.check(late, here(home, at('11:20', day)), {}), null); // it said "Running late" here: there at 12:00 is on time
  assert.equal(PLAN.check(late, here(home, at('12:10', day)), {}), null); // 5 min past the mark: there at 12:50, 75 min early
  assert.equal(PLAN.next?.(late, here(home, at('08:00', day)), {}), at('12:30:01', day));
  assert.equal(PLAN.check(late, here(home, at('12:30', day)), {}), null); // there at 13:10: the 5 min of grace
  const l = PLAN.check(late, here(home, at('12:31', day)), {});
  assert.equal(l?.fallback, 'Running late: Flight UA 123 departs 14:05, SFO T3. About 40 min away.');
  assert.equal(l?.text, 'Plan: running late for "UA 123 home" (can\'t be moved, 14:05): 25.0 km away, about 40 min by car, so about 6 min late to be there by 13:05');
  assert.equal(PLAN.describe(late), 'when running late for "UA 123 home" at 14:05, to be there by 13:05');
  assert.ok(PLAN.check(late, here(home, at('13:30', day)), {})); // still far and under an hour before: the flight is at risk
  assert.equal(PLAN.check(late, here(home, at('14:06', day)), {}), null); // it has departed
  assert.equal(PLAN.check(late, here(off(SFO, 0, 10_000), at('12:50', day)), {}), null); // 10 km (14 km of road, 17 min): there at 13:07
  // The window of running late opens 3 h before the 1-hour mark (10:05), not before the 2-hour one (09:05): from 250 km out, a 277-min
  // drive, the estimate is far past the mark all morning.
  const out = off(SFO, 0, 250_000);
  assert.equal(PLAN.next?.(late, here(out, at('08:00', day)), {}), at('10:05', day));
  assert.equal(PLAN.check(late, here(out, at('09:30', day)), {}), null);
  assert.ok(PLAN.check(late, here(out, at('10:05', day)), {}));
  // Anything else keeps its own time: lunch at 12:00 from 7 km is due at 11:33, as before.
  assert.equal(PLAN.next?.(find('plan:nepenthe:leave').when, here(RIVER_INN, at('10:30')), {}), at('11:33'));
});

test("a connection gets no leave and no running late: a flight whose time to be there comes before the flight before it lands (it said \"Running late ... 505 min away\" as the first plane landed)", () => {
  const HUB = { lat: 47.45, lng: -122.31 };
  const fly = (/** @type {string} */ name, /** @type {string} */ from, /** @type {string} */ to, /** @type {{ lat: number, lng: number }} */ place, /** @type {any} */ o = {}) => ({ path: `/plan/${name}.json`, item: { title: `Flight ${name}`, kind: 'flight', fixed: true, start: { at: iso(from), tz: LA }, end: { at: iso(to), tz: LA }, place: { name, ...place }, ...o } });
  const ids = (/** @type {any[]} */ items) => planWatches(items, new Map(), { fallbackTz: LA }).filter((w) => w.id !== 'plan:linger').map((w) => w.id);
  // The first plane lands at 10:00; the second leaves at 11:30, so its time to be there (09:30) comes first: the traveller is carried there.
  assert.deepEqual(ids([fly('a', '08:00', '10:00', MONTEREY), fly('b', '11:30', '14:00', HUB)]), ['plan:a:leave', 'plan:a:late', 'plan:a:arrived', 'plan:b:arrived']);
  // With a 3-hour layover (be there by 11:30, after the landing) it keeps both: the leave is half an hour before the time to be there
  // (11:00). That a reminder is never due before the landing is the landing floor's, pinned in the test above (a tour at 17:50).
  const long = planWatches(/** @type {any} */ ([fly('a', '08:00', '10:00', MONTEREY), fly('b', '13:30', '16:00', HUB)]), new Map(), { fallbackTz: LA });
  assert.deepEqual(long.filter((w) => w.id.startsWith('plan:b:')).map((w) => w.id), ['plan:b:leave', 'plan:b:late', 'plan:b:arrived']);
  assert.equal(PLAN.next?.(/** @type {any} */ (long.find((w) => w.id === 'plan:b:leave')).when, moment({ now: at('07:00') }), {}), at('11:00'));
  // A time to be there exactly at the landing is no connection (12:00 less 2 h, 10:00): the boundary is "before", not "at".
  const exact = planWatches(/** @type {any} */ ([fly('a', '08:00', '10:00', MONTEREY), fly('b', '12:00', '15:00', HUB)]), new Map(), { fallbackTz: LA });
  assert.deepEqual(exact.filter((w) => w.id.startsWith('plan:b:')).map((w) => w.id), ['plan:b:leave', 'plan:b:late', 'plan:b:arrived']);
  // A train meeting a plane the same way (a train has no margin: its time to be there is its start).
  const train = { path: '/plan/t.json', item: { title: 'Airport train', kind: 'rail', fixed: true, start: { at: iso('09:40'), tz: LA }, end: { at: iso('10:30'), tz: LA }, place: { name: 'Station', ...HUB } } };
  assert.deepEqual(ids([fly('a', '08:00', '10:00', MONTEREY), train]), ['plan:a:leave', 'plan:a:late', 'plan:a:arrived', 'plan:t:arrived']);
});

test("a flexible flight or train doesn't hold back a fixed item's reminders: only a fixed one carries the traveller (the second opinion's N2)", () => {
  const maybe = /** @type {any} */ ({ path: '/plan/maybe.json', item: { title: 'Maybe the early flight', kind: 'flight', fixed: false, start: { at: iso('09:00'), tz: LA }, end: { at: iso('17:30'), tz: LA }, place: { name: 'SFO', lat: 37.6213, lng: -122.379 } } });
  const items = [maybe, ITEMS[0]];
  const lunch = planWatches(/** @type {any} */ (items), new Map(), { fallbackTz: LA }).find((w) => w.id === 'plan:nepenthe:leave')?.when;
  assert.equal(PLAN.next?.(lunch, here(RIVER_INN, at('10:30')), {}), at('11:33'));
  assert.ok(PLAN.check(lunch, here(RIVER_INN, at('11:33')), {}));
  // The same flight fixed: the lunch waits for it to land at 17:30, which is after the lunch.
  const fixed = planWatches(/** @type {any} */ ([{ ...maybe, item: { ...maybe.item, fixed: true } }, ITEMS[0]]), new Map(), { fallbackTz: LA }).find((w) => w.id === 'plan:nepenthe:leave')?.when;
  assert.equal(PLAN.next?.(fixed, here(RIVER_INN, at('10:30')), {}), null);
});

test("several flight items on one booking: a leg is named by its own item, not by the whole booking (it said \"Flight AB 123: SFO ⇄ ANC via SEA departs 17:55\" for every leg)", () => {
  const SFO = { lat: 37.6213, lng: -122.379 };
  const SEA = { lat: 47.45, lng: -122.31 };
  const ANC = { lat: 61.17, lng: -150.0 };
  const leg = (/** @type {string} */ name, /** @type {string} */ title, /** @type {string} */ day, /** @type {string} */ from, /** @type {string} */ to, /** @type {string} */ airport, /** @type {{ lat: number, lng: number }} */ place) =>
    ({ path: `/plan/${name}.json`, item: { title, kind: 'flight', fixed: true, start: { at: iso(from, day), tz: LA }, end: { at: iso(to, day), tz: LA }, place: { name: airport, ...place }, booking: '/trip/bookings/four.json' } });
  const four = new Map([['/bookings/four.json', { id: 'four', kind: 'flight', status: 'confirmed', source: '/files/f.pdf', title: 'AB 123: SFO ⇄ ANC via SEA', fields: { terminal: 'T3' } }]]);
  const l1 = leg('l1', 'Out to Seattle', '2026-11-20', '09:05', '11:30', 'SFO', SFO);
  const ws = planWatches(/** @type {any} */ ([
    l1,
    leg('l2', 'On to Anchorage', '2026-11-20', '14:00', '17:00', 'SEA', SEA),
    leg('l3', 'Back to Seattle', '2026-11-26', '09:05', '12:30', 'ANC', ANC),
    leg('l4', 'Last leg home', '2026-11-26', '17:55', '21:00', 'SEA', SEA),
  ]), four, { fallbackTz: LA });
  assert.equal(ws.find((w) => w.id === 'plan:l1:leave')?.fallback, 'Leave soon: Out to Seattle at 09:05, SFO.');
  assert.equal(ws.find((w) => w.id === 'plan:l4:late')?.fallback, 'Running late: Last leg home at 17:55, SEA.');
  assert.equal(planWords(/** @type {any} */ (ws.find((w) => w.id === 'plan:l4:leave')?.say)), 'Leave soon: Last leg home at 17:55, SEA.');
  assert.equal(ws.find((w) => w.id === 'plan:l2:leave')?.fallback, 'Leave soon: On to Anchorage at 14:00, SEA.');
  // A leg alone on its booking is still the flight by its booking's name, with its terminal.
  const one = planWatches(/** @type {any} */ ([l1]), four, { fallbackTz: LA });
  assert.equal(one.find((w) => w.id === 'plan:l1:leave')?.fallback, 'Leave soon: Flight AB 123: SFO ⇄ ANC via SEA departs 09:05, SFO T3.');
  // An out and back on one booking, two legs, is several too (the threshold is two): each leg is named by its own item.
  const pair = planWatches(/** @type {any} */ ([l1, leg('l3', 'Back to Seattle', '2026-11-26', '09:05', '12:30', 'ANC', ANC)]), four, { fallbackTz: LA });
  assert.equal(pair.find((w) => w.id === 'plan:l1:leave')?.fallback, 'Leave soon: Out to Seattle at 09:05, SFO.');
  assert.equal(pair.find((w) => w.id === 'plan:l3:leave')?.fallback, 'Leave soon: Back to Seattle at 09:05, ANC.');
  // Only flight legs count as several: a transfer on a package booking (kind "other", a flight and a car) doesn't, so the flight keeps its name and its terminal.
  const withCar = new Map([['/bookings/four.json', { ...four.get('/bookings/four.json'), kind: 'other', title: 'AB 123 and a car' }]]);
  const transfer = { path: '/plan/car.json', item: { title: 'Car to the hotel', kind: 'car', fixed: true, start: { at: iso('12:00', '2026-11-20'), tz: LA }, place: { name: 'Arrivals', ...SEA }, booking: '/trip/bookings/four.json' } };
  const hop = planWatches(/** @type {any} */ ([l1, transfer]), withCar, { fallbackTz: LA });
  assert.equal(hop.find((w) => w.id === 'plan:l1:leave')?.fallback, 'Leave soon: Flight AB 123 and a car departs 09:05, SFO T3.');
  // On a booking of kind "flight" the car is no leg by its own kind, so the flight is alone on it and named by it, with its terminal; with no kind
  // the car takes the booking's and is a second leg, so each is named by its own title (D1 of the second re-review; what else follows from it is in
  // docs/limitations.md, "An item with no kind, or a kind annai doesn't know, linked to a flight, train or ride booking, takes the booking's rules from when that leaves").
  const onFlight = planWatches(/** @type {any} */ ([l1, transfer]), four, { fallbackTz: LA });
  assert.equal(onFlight.find((w) => w.id === 'plan:l1:leave')?.fallback, 'Leave soon: Flight AB 123: SFO ⇄ ANC via SEA departs 09:05, SFO T3.');
  const { kind: _, ...unkinded } = transfer.item;
  const noKind = planWatches(/** @type {any} */ ([l1, { ...transfer, item: unkinded }]), four, { fallbackTz: LA });
  assert.equal(noKind.find((w) => w.id === 'plan:l1:leave')?.fallback, 'Leave soon: Out to Seattle at 09:05, SFO.');
  // The legs still count as flights: the airport's wide circle, and the 2 h margin.
  assert.equal(/** @type {any} */ (ws.find((w) => w.id === 'plan:l1:arrived')).when.radius, 2000);
  assert.equal(/** @type {any} */ (ws.find((w) => w.id === 'plan:l1:leave')).when.by, Date.parse('2026-11-20T09:05:00-08:00') - 120 * 60_000);
});

test('a flight whose name already begins with "Flight" is not given the word again: "Flight Flight to Seattle departs" (slice 2 F2 of fix round 2)', () => {
  const SFO = { lat: 37.6213, lng: -122.379 };
  const flight = (/** @type {string} */ title, /** @type {any} */ o = {}) => ({ path: '/plan/f.json', item: { title, kind: 'flight', fixed: true, start: { at: iso('09:05'), tz: LA }, end: { at: iso('11:30'), tz: LA }, place: { name: 'SFO', ...SFO }, ...o } });
  const ofBooking = (/** @type {string} */ title) => new Map([['/bookings/b.json', { id: 'b', kind: 'flight', status: 'confirmed', source: '/files/f.pdf', title, fields: { terminal: 'T3' } }]]);
  /** What Shiori reads and what the user's words make of the same data, for the leave and the late. @param {any[]} items @param {Map<string, any>} bookings */
  const said = (items, bookings) => {
    const ws = planWatches(/** @type {any} */ (items), bookings, { fallbackTz: LA });
    return ['plan:f:leave', 'plan:f:late'].map((id) => { const w = /** @type {any} */ (ws.find((x) => x.id === id)); return [w.fallback, planWords(w.say)]; });
  };
  // No booking: the item's title is the name, and it begins with the word, so it is shown as an item's title, as it is.
  assert.deepEqual(said([flight('Flight to Seattle')], new Map()), [
    ['Leave soon: Flight to Seattle at 09:05, SFO.', 'Leave soon: Flight to Seattle at 09:05, SFO.'],
    ['Running late: Flight to Seattle at 09:05, SFO.', 'Running late: Flight to Seattle at 09:05, SFO.'],
  ]);
  // A booking's title that begins with it is the same, with the terminal; its item's own title is not the name then.
  assert.equal(said([flight('Out to Seattle', { booking: '/trip/bookings/b.json' })], ofBooking('Flight AB 123'))[0][0], 'Leave soon: Flight AB 123 at 09:05, SFO T3.');
  // Any other name keeps "Flight <name> departs", with a booking or without one.
  assert.equal(said([flight('Out to Seattle')], new Map())[0][0], 'Leave soon: Flight Out to Seattle departs 09:05, SFO.');
  assert.equal(said([flight('Out to Seattle', { booking: '/trip/bookings/b.json' })], ofBooking('AB 123'))[0][0], 'Leave soon: Flight AB 123 departs 09:05, SFO T3.');
  // The plural is the word too, with a booking or without one; "Flightseeing" is not: the word is a word.
  assert.equal(said([flight('Flights SFO to SEA')], new Map())[0][0], 'Leave soon: Flights SFO to SEA at 09:05, SFO.');
  assert.equal(said([flight('Out to Seattle', { booking: '/trip/bookings/b.json' })], ofBooking('Flights SFO to SEA'))[0][0], 'Leave soon: Flights SFO to SEA at 09:05, SFO T3.');
  assert.equal(said([flight('Flightseeing')], new Map())[0][0], 'Leave soon: Flight Flightseeing departs 09:05, SFO.');
  // The local words of the shipped languages (フライト, 航班, 班機) are the word as well, as the user's own title: the data holds the title, not a flight's name.
  for (const name of ['フライト 羽田→新千歳', 'フライトJL 123', '航班 CA981', '班機 CI 5']) {
    const [w] = planWatches(/** @type {any} */ ([flight(name)]), new Map(), { fallbackTz: LA }).filter((x) => x.id === 'plan:f:leave');
    assert.deepEqual([w.say.what.title, w.say.what.flight], [name, undefined], name);
    assert.equal(w.fallback, `Leave soon: ${name} at 09:05, SFO.`, name);
  }
});

/** A flight in, a stop on the way, and a flight on: the plan check's shape (made-up places; the airport 2475 km from the stop, so a flight away). */
const HOTEL_Y = off(MONTEREY, 0, -2_475_000);
/** @param {any} between the item sorted between the two flights, 16:00 */
const hopWith = (between) => planWatches(/** @type {any} */ ([
  { path: '/plan/in.json', item: { title: 'Flight in', kind: 'flight', fixed: true, start: { at: iso('06:00'), tz: LA }, end: { at: iso('13:05'), tz: LA }, place: { name: 'Home airport', ...off(MONTEREY, 0, 2_000_000) } } },
  { path: '/plan/between.json', item: { fixed: true, start: { at: iso('16:00'), tz: LA }, place: { name: 'Harbor', ...HOTEL_Y }, ...between } },
  { path: '/plan/on.json', item: { title: 'Flight on', kind: 'flight', fixed: true, start: { at: iso('17:55'), tz: LA }, end: { at: iso('21:00'), tz: LA }, place: { name: 'Airport X', ...MONTEREY } } },
]), new Map(), { fallbackTz: LA });

test("a stop before farther than a day's drive from the item is none: a check-in, a car pick-up or an unlinked hotel between two flights doesn't make the flight on due from 2475 km away (the plan check's shape)", () => {
  for (const between of [{ title: 'Check in: Harbor Inn', kind: 'lodging' }, { title: 'Car pick-up' }, { title: 'Hotel Harbor', kind: 'hotel' }]) {
    const ws = hopWith(between);
    const leave = /** @type {any} */ (ws.find((w) => w.id === 'plan:on:leave')).when;
    assert.equal(leave.from?.name, 'Harbor', between.title); // it is the plan's stop before: it sorted between the flights...
    // ...and no place to count a drive from: half an hour before the time to be there (15:55), with no fix, or at the stop, a flight away.
    assert.equal(PLAN.next?.(leave, moment({ now: at('12:00') }), {}), at('15:25'), between.title);
    assert.equal(PLAN.next?.(leave, here(HOTEL_Y, at('12:00')), {}), at('15:25'), between.title);
    assert.equal(PLAN.check(leave, moment({ now: at('15:25') }), {})?.fallback, 'Leave soon: Flight on at 17:55, Airport X.', between.title);
  }
  // A stay has no leave or running late of its own, and is still a place on the plan.
  const ws = hopWith({ title: 'Check in: Harbor Inn', kind: 'lodging' });
  assert.deepEqual(ws.filter((w) => w.id.startsWith('plan:between:')).map((w) => w.id), ['plan:between:arrived']);
  assert.deepEqual(/** @type {any} */ (ws.find((w) => w.id === 'plan:linger')).when.places.map((/** @type {any} */ p) => p.name), ['Home airport', 'Harbor', 'Airport X']);
});

test("a stay is the stop before what comes after it, within a day's drive: the flight home counts from the stay's place (it said \"Leave soon\" 1 h 44 min late with no position), and so does the dinner after a check-in", () => {
  const AIRPORT_H = { lat: 37.6213, lng: -122.379 };
  const STAY_H = off(AIRPORT_H, 0, 100_000); // 100 km from the airport: 140 km of road, 119 min by car
  const home = { path: '/plan/home.json', item: { title: 'Flight home', kind: 'flight', fixed: true, start: { at: iso('14:05', '2026-11-30'), tz: LA }, place: { name: 'SFO', ...AIRPORT_H } } };
  const flightIn = { path: '/plan/in.json', item: { title: 'Flight in', kind: 'flight', fixed: true, start: { at: iso('06:00'), tz: LA }, end: { at: iso('13:05'), tz: LA }, place: { name: 'Home airport', ...off(MONTEREY, 0, 2_000_000) } } };
  const homeLeave = (/** @type {any[]} */ items) => /** @type {any} */ (planWatches(/** @type {any} */ (items), new Map(), { fallbackTz: LA }).find((w) => w.id === 'plan:home:leave')).when;
  // S4: one stay item, from the check-in to the check-out; S4b: the check-in and the check-out as items of their own. No position: 12:05
  // (14:05 less 2 h) less 119 min and the 15 of the lead, 09:51 on the day; it was 11:35, half an hour before, which is 1 h 44 min late.
  const stay = { path: '/plan/stay.json', item: { title: 'Stay at Harbor Inn', kind: 'lodging', fixed: true, start: { at: iso('16:00'), tz: LA }, end: { at: iso('11:00', '2026-11-30'), tz: LA }, place: { name: 'Harbor Inn', ...STAY_H } } };
  const checkIn = { path: '/plan/checkin.json', item: { title: 'Check in: Harbor Inn', kind: 'lodging', fixed: true, start: { at: iso('16:00'), tz: LA }, place: { name: 'Harbor Inn', ...STAY_H } } };
  const checkOut = { path: '/plan/checkout.json', item: { title: 'Check out: Harbor Inn', kind: 'lodging', fixed: true, start: { at: iso('11:00', '2026-11-30'), tz: LA }, place: { name: 'Harbor Inn', ...STAY_H } } };
  for (const [name, items] of /** @type {[string, any[]][]} */ ([['one stay item', [flightIn, stay, home]], ['a check-in and a check-out', [flightIn, checkIn, checkOut, home]]])) {
    const leave = homeLeave(items);
    assert.equal(leave.from?.name, 'Harbor Inn', name);
    assert.equal(PLAN.next?.(leave, moment({ now: at('08:00', '2026-11-30') }), {}), at('09:51', '2026-11-30'), name);
    assert.equal(PLAN.check(leave, moment({ now: at('09:50', '2026-11-30') }), {}), null, name);
    assert.equal(PLAN.check(leave, moment({ now: at('09:51', '2026-11-30') }), {})?.fallback, 'Leave in about 15 min: Flight home at 14:05, SFO. About 119 min by car.', name);
  }
  // A road trip: a tour in town A, the check-in of a stay 7 km from the dinner, the dinner at 19:00: its copy with no position is counted from the stay (18:33).
  const trip = planWatches(/** @type {any} */ ([
    { path: '/plan/tour.json', item: { title: 'Monterey tour', fixed: true, start: { at: iso('10:00'), tz: LA }, end: { at: iso('11:30'), tz: LA }, place: { name: 'Monterey', ...MONTEREY } } },
    { path: '/plan/inn.json', item: { title: 'Check in: Big Sur River Inn', kind: 'lodging', fixed: true, start: { at: iso('16:00'), tz: LA }, place: { name: 'Big Sur River Inn', ...RIVER_INN } } },
    { path: '/plan/dinner.json', item: { title: 'Dinner at Nepenthe', fixed: true, start: { at: iso('19:00'), tz: LA }, place: { name: 'Nepenthe', ...NEPENTHE } } },
  ]), new Map(), { fallbackTz: LA });
  assert.equal(PLAN.next?.(/** @type {any} */ (trip.find((w) => w.id === 'plan:dinner:leave')).when, moment({ now: at('08:00') }), {}), at('18:33'));
});

/**
 * The traveller's stay at the destination, 3300 km from home, and what comes after the flight there, with no position near (the phone
 * closed since landing, or GPS off): a tour the morning after, 40 km from the stay (56 min by car); or, with nothing between, the flight
 * home three days on from an airport 100 km from it (119 min). Made-up places. @param {any[]} flights the flights there, with the
 * check-in sorted among them @param {'tour' | 'home'} next
 */
const stayedAfter = (flights, next) => planWatches(/** @type {any} */ ([
  ...flights,
  { path: '/plan/inn.json', item: { title: 'Check in: Harbor Inn', fixed: true, start: { at: '2026-11-27T16:00:00-05:00', tz: NY }, place: { name: 'Harbor Inn', ...FAR }, booking: '/trip/bookings/inn.json' } },
  next === 'tour'
    ? { path: '/plan/tour.json', item: { title: 'Lighthouse tour', fixed: true, start: { at: '2026-11-28T09:00:00-05:00', tz: NY }, place: { name: 'Old Lighthouse', ...off(FAR, 0, 40_000) } } }
    : { path: '/plan/home.json', item: { title: 'Flight home', kind: 'flight', fixed: true, start: { at: '2026-11-30T14:05:00-05:00', tz: NY }, place: { name: 'Home airport', ...off(FAR, 0, -100_000) } } },
]), INN, { fallbackTz: LA });

test("a stay whose check-in sorts before the flight that takes the traveller there is still the stop before what comes after it (the design check's A1: the tour's reminder came 41 min late, the flight home's 1 h 44 min)", () => {
  const SFO = { lat: 37.6213, lng: -122.379 };
  const HUB = off(FAR, 0, 2_475_000); // a flight away from the stay
  const shapes = /** @type {[string, any[]][]} */ ([
    // One flight that leaves after the check-in's time there: 14:00 in California is 17:00 at the stay, landing 22:58.
    ['a flight in that leaves after the check-in time', [
      { path: '/plan/out.json', item: { title: 'Flight out', kind: 'flight', fixed: true, start: { at: '2026-11-27T14:00:00-08:00', tz: LA }, end: { at: '2026-11-27T22:58:00-05:00', tz: NY }, place: { name: 'SFO', ...SFO } } },
    ]],
    // Two flights with the check-in between: in to a hub 2475 km from the stay, landing 13:05, and on at 17:55, landing 21:00.
    ['two flights with the check-in between', [
      { path: '/plan/in.json', item: { title: 'Flight in', kind: 'flight', fixed: true, start: { at: '2026-11-27T06:00:00-08:00', tz: LA }, end: { at: '2026-11-27T13:05:00-05:00', tz: NY }, place: { name: 'SFO', ...SFO } } },
      { path: '/plan/on.json', item: { title: 'Flight on', kind: 'flight', fixed: true, start: { at: '2026-11-27T17:55:00-05:00', tz: NY }, end: { at: '2026-11-27T21:00:00-05:00', tz: NY }, place: { name: 'Hub', ...HUB } } },
    ]],
    // A bag drop at the airport between the check-in and the flight out: what the flight leaves behind is the stay still, not the desk.
    ['a flight in with a bag drop at its airport', [
      { path: '/plan/bag.json', item: { title: 'Bag drop', kind: 'other', fixed: true, start: { at: '2026-11-27T13:05:00-08:00', tz: LA }, place: { name: 'SFO', ...SFO } } },
      { path: '/plan/out.json', item: { title: 'Flight out', kind: 'flight', fixed: true, start: { at: '2026-11-27T14:00:00-08:00', tz: LA }, end: { at: '2026-11-27T22:58:00-05:00', tz: NY }, place: { name: 'SFO', ...SFO } } },
    ]],
  ]);
  for (const [name, flights] of shapes) {
    const leaveOf = (/** @type {'tour' | 'home'} */ id) => /** @type {any} */ (stayedAfter(flights, id).find((w) => w.id === `plan:${id}:leave`)).when;
    // The morning after: 09:00 less 56 min and the 15 of the lead, 07:49; it came at 08:30, the half hour before. From home, a flight away, the same.
    assert.equal(leaveOf('tour').from?.name, 'Harbor Inn', name);
    assert.equal(PLAN.next?.(leaveOf('tour'), moment({ now: ny('23:30') }), {}), ny('07:49', '2026-11-28'), name);
    assert.equal(PLAN.next?.(leaveOf('tour'), here(MONTEREY, MONDAY), {}), ny('07:49', '2026-11-28'), name);
    assert.equal(PLAN.check(leaveOf('tour'), moment({ now: ny('07:49', '2026-11-28') }), {})?.fallback, 'Leave in about 15 min: Lighthouse tour at 09:00, Old Lighthouse. About 56 min by car.', name);
    // The flight home, with no check-out or other stop before it: 12:05 less 119 min and the 15, 09:51; it came at 11:35.
    assert.equal(leaveOf('home').from?.name, 'Harbor Inn', name);
    assert.equal(PLAN.next?.(leaveOf('home'), moment({ now: ny('08:00', '2026-11-30') }), {}), ny('09:51', '2026-11-30'), name);
    // Waiting for the landing stays as it was: nothing before 22:58, or 21:00.
    assert.ok(/** @type {number} */ (PLAN.next?.(leaveOf('tour'), moment({ now: ny('12:00') }), {})) > ny('21:00'), name);
  }
  // A stop before within a day's drive of where the flight leaves is behind it, and wiped as before: a hotel by the airport the night
  // before the flight out, then the tour at the destination with no stay on the plan: half an hour before it.
  const behind = planWatches(/** @type {any} */ ([
    { path: '/plan/night.json', item: { title: 'Airport hotel', kind: 'lodging', fixed: true, start: { at: '2026-11-26T20:00:00-08:00', tz: LA }, place: { name: 'Airport hotel', ...off(SFO, 2000, 0) } } },
    shapes[0][1][0],
    { path: '/plan/tour.json', item: { title: 'Lighthouse tour', fixed: true, start: { at: '2026-11-28T09:00:00-05:00', tz: NY }, place: { name: 'Old Lighthouse', ...off(FAR, 0, 40_000) } } },
  ]), new Map(), { fallbackTz: LA });
  const tour = /** @type {any} */ (behind.find((w) => w.id === 'plan:tour:leave')).when;
  assert.equal(tour.from, null);
  assert.equal(PLAN.next?.(tour, moment({ now: ny('23:30') }), {}), ny('08:30', '2026-11-28'));
  // The line is a day's drive, 1000 km (LEG_MAX_KM, as everywhere): a stop 1500 km from where the flight leaves is ahead of it and kept, one
  // 900 km away is a drive behind it, and wiped.
  for (const [km, from] of /** @type {[number, string | null][]} */ ([[1500, 'Hub hotel'], [900, null]])) {
    const stop = planWatches(/** @type {any} */ ([
      { path: '/plan/night.json', item: { title: 'Hub hotel', kind: 'lodging', fixed: true, start: { at: '2026-11-26T20:00:00-08:00', tz: LA }, place: { name: 'Hub hotel', ...off(SFO, 0, km * 1000) } } },
      shapes[0][1][0],
      { path: '/plan/tour.json', item: { title: 'Lighthouse tour', fixed: true, start: { at: '2026-11-28T09:00:00-05:00', tz: NY }, place: { name: 'Old Lighthouse', ...off(FAR, 0, 40_000) } } },
    ]), new Map(), { fallbackTz: LA });
    assert.equal(/** @type {any} */ (stop.find((w) => w.id === 'plan:tour:leave')).when.from?.name ?? null, from, `${km} km`);
  }
});

test("a train's running late ends when it departs: on board at 07:10, 33 km down the line, it said \"Running late: Coast train at 07:00, Home station. About 49 min away.\" (the design check's A2)", () => {
  const ws = planWatches([{ path: '/plan/train.json', item: { title: 'Coast train', kind: 'rail', fixed: true, start: { at: iso('07:00'), tz: LA }, end: { at: iso('09:00'), tz: LA }, place: { name: 'Home station', ...MONTEREY } } }], new Map(), { fallbackTz: LA });
  const late = /** @type {any} */ (ws.find((w) => w.id === 'plan:train:late')).when;
  const aboard = off(MONTEREY, 0, -33_000);
  // Before it departs, 33 km from the station (49 min by car): late, as before.
  assert.equal(PLAN.check(late, here(aboard, at('06:59')), {})?.fallback, 'Running late: Coast train at 07:00, Home station. About 49 min away.');
  // Once it has departed, they are on it or have missed it: nothing, where it said running late for an hour.
  for (const t of ['07:00:01', '07:10', '07:59']) assert.equal(PLAN.check(late, here(aboard, at(t)), {}), null, t);
  // Anything else keeps its hour: lunch at 12:00, 21 km away at 12:30, is still late.
  assert.match(String(PLAN.check(find('plan:nepenthe:late').when, here(BIXBY, at('12:30')), {})?.text), /so about 66 min late$/);
  assert.equal(PLAN.check(find('plan:nepenthe:late').when, here(BIXBY, at('13:00:01')), {}), null);
});

test("an item's own kind word decides, read through one table, and only an unknown word or none takes its booking's: a car or a check-out on a flight's booking is no flight (it was one, and the flight home's reminder came 1 h 44 min late)", () => {
  const SFO = { lat: 37.6213, lng: -122.379 };
  const STAY_H = off(SFO, 0, 100_000); // 100 km from the airport: 119 min by car
  const ON_FLIGHT = new Map([['/bookings/ua.json', { id: 'ua', kind: 'flight', status: 'confirmed', source: '/files/ua.pdf', title: 'UA 123', fields: { terminal: 'T3' } }]]);
  const home = { path: '/plan/home.json', item: { title: 'Flight home', kind: 'flight', fixed: true, start: { at: iso('14:05', '2026-11-30'), tz: LA }, place: { name: 'SFO', ...SFO }, booking: '/trip/bookings/ua.json' } };
  const out = (/** @type {any} */ o) => ({ path: '/plan/out.json', item: { title: 'Check out: Harbor Inn', fixed: true, start: { at: iso('11:00', '2026-11-30'), tz: LA }, place: { name: 'Harbor Inn', ...STAY_H }, booking: '/trip/bookings/ua.json', ...o } });
  const homeOf = (/** @type {any} */ o) => /** @type {any} */ (planWatches(/** @type {any} */ ([out(o), home]), ON_FLIGHT, { fallbackTz: LA }).find((w) => w.id === 'plan:home:leave'));
  // A check-out written as a stay, on the flight's booking: a stay, so the stop before the flight home, 09:51 with no position; and the
  // flight is alone on its booking again, named by it with its terminal. Every word for a stay, in any case or spacing, reads alike.
  for (const kind of ['lodging', 'hotel', 'stay', ' Hotel ', 'LODGING']) {
    const w = homeOf({ kind });
    assert.equal(w.when.from?.name, 'Harbor Inn', kind);
    assert.equal(PLAN.next?.(w.when, moment({ now: at('08:00', '2026-11-30') }), {}), at('09:51', '2026-11-30'), kind);
    assert.equal(w.fallback, 'Leave soon: Flight UA 123 departs 14:05, SFO T3.', kind);
    // A stay gets only its arrival (spec §11.3): no leave and no running late, whatever word says it is one.
    assert.deepEqual(planWatches(/** @type {any} */ ([out({ kind }), home]), ON_FLIGHT, { fallbackTz: LA }).filter((x) => x.id.startsWith('plan:out:')).map((x) => x.id), ['plan:out:arrived'], kind);
  }
  // With no kind, or a word the table doesn't know, it takes its booking's, as before: a flight leg, so no stop before (11:35), and
  // the flight is one of two legs, named by its own title.
  for (const o of [{}, { kind: 'checkout' }]) {
    const w = homeOf(o);
    assert.equal(w.when.from, null, JSON.stringify(o));
    assert.equal(PLAN.next?.(w.when, moment({ now: at('08:00', '2026-11-30') }), {}), at('11:35', '2026-11-30'), JSON.stringify(o));
    assert.equal(w.fallback, 'Leave soon: Flight home at 14:05, SFO.', JSON.stringify(o));
  }
  // A car at 17:00 on the booking of a flight that lands at 16:30: by its own word a car, so it is told before it (as a connection it had
  // nothing), and the dinner after it, 100 km from the car desk, counts from there (16:46; it was 18:30).
  const DESK = off(SFO, 0, -1_000);
  const arrive = { path: '/plan/in.json', item: { title: 'Flight in', kind: 'flight', fixed: true, start: { at: iso('12:00'), tz: LA }, end: { at: iso('16:30'), tz: LA }, place: { name: 'Home airport', ...off(SFO, 0, 1_500_000) }, booking: '/trip/bookings/ua.json' } };
  const car = { path: '/plan/car.json', item: { title: 'Car pick-up', kind: 'car', fixed: true, start: { at: iso('17:00'), tz: LA }, place: { name: 'Car hire desk', ...DESK }, booking: '/trip/bookings/ua.json' } };
  const dinner = { path: '/plan/dinner.json', item: { title: 'Dinner', fixed: true, start: { at: iso('19:00'), tz: LA }, place: { name: 'Harbor', ...off(DESK, 0, 100_000) } } };
  const landed = planWatches(/** @type {any} */ ([arrive, car, dinner]), ON_FLIGHT, { fallbackTz: LA });
  assert.deepEqual(landed.filter((w) => w.id.startsWith('plan:car:')).map((w) => w.id), ['plan:car:coming-up', 'plan:car:arrived']);
  assert.equal(/** @type {any} */ (landed.find((w) => w.id === 'plan:car:arrived')).when.radius, 300);
  assert.equal(/** @type {any} */ (landed.find((w) => w.id === 'plan:car:coming-up')).fallback, 'Coming up: Car pick-up at 17:00, Car hire desk.');
  assert.equal(PLAN.next?.(/** @type {any} */ (landed.find((w) => w.id === 'plan:dinner:leave')).when, moment({ now: at('12:00') }), {}), at('16:46'));
  assert.equal(/** @type {any} */ (landed.find((w) => w.id === 'plan:in:leave')).fallback, 'Leave soon: Flight UA 123 departs 12:00, Home airport T3.');
  // The booking's other kinds and "meal" are known words, so an item of one on a flight's booking is no flight either: no 2-hour margin and
  // no leg of the booking (its place is still at an airport: 2 km, atAirport). Each word taken out of the table gives it back to the booking,
  // with its 2-hour margin: by 12:05 and, with no position, due 11:35 (pinned above), where with the word it is by 14:05 and due 13:35.
  for (const kind of ['other', 'meal', 'event', 'restaurant', ' Other ']) {
    const list = planWatches(/** @type {any} */ ([{ ...home, item: { ...home.item, kind } }]), ON_FLIGHT, { fallbackTz: LA });
    assert.equal(/** @type {any} */ (list.find((w) => w.id === 'plan:home:leave')).when.by, at('14:05', '2026-11-30'), kind);
    assert.equal(PLAN.next?.(/** @type {any} */ (list.find((w) => w.id === 'plan:home:leave')).when, moment({ now: at('08:00', '2026-11-30') }), {}), at('13:35', '2026-11-30'), kind);
    assert.equal(/** @type {any} */ (list.find((w) => w.id === 'plan:home:arrived')).when.radius, 2000, kind);
    assert.equal(/** @type {any} */ (list.find((w) => w.id === 'plan:home:late')).when.until, at('15:05', '2026-11-30'), kind); // not a carrier: its line and an hour
  }
  // A flight written with a word the table doesn't know ("transport") on its flight's booking keeps the 2-hour margin, from its booking.
  const transport = planWatches(/** @type {any} */ ([{ ...home, item: { ...home.item, kind: 'transport' } }]), ON_FLIGHT, { fallbackTz: LA });
  assert.equal(/** @type {any} */ (transport.find((w) => w.id === 'plan:home:leave')).when.by, at('12:05', '2026-11-30'));
  // Linked to no booking, the everyday words are known too: a "plane" has the margin and the airport's circle; a "Train" is a carrier (what
  // comes after it counts from none and waits for its end); a "hotel" gets no leave or running late (the plan check's: an item "hotel" on
  // a stay's booking keeps a stay's rules, as below).
  for (const kind of ['train', ' Train ', 'rail']) {
    const list = planWatches(/** @type {any} */ ([
      { path: '/plan/train.json', item: { title: 'Coast train', kind, fixed: true, start: { at: iso('07:00'), tz: LA }, end: { at: iso('09:00'), tz: LA }, place: { name: 'Station', ...MONTEREY } } },
      { path: '/plan/lunch.json', item: { title: 'Lunch', fixed: true, start: { at: iso('13:00'), tz: LA }, place: { name: 'Pier', ...off(MONTEREY, 0, -30_000) } } },
    ]), new Map(), { fallbackTz: LA });
    const lunch = /** @type {any} */ (list.find((w) => w.id === 'plan:lunch:leave')).when;
    assert.equal(lunch.from, null, kind);
    assert.equal(lunch.after, at('09:00'), kind);
  }
  const alone = (/** @type {string} */ kind) => planWatches(/** @type {any} */ ([{ path: '/plan/x.json', item: { title: 'X', kind, fixed: true, start: { at: iso('14:05'), tz: LA }, end: { at: iso('16:00'), tz: LA }, place: { name: 'P', ...SFO } } }]), new Map(), { fallbackTz: LA });
  assert.equal(/** @type {any} */ (alone('plane').find((w) => w.id === 'plan:x:leave')).when.by, at('12:05'));
  assert.equal(/** @type {any} */ (alone('plane').find((w) => w.id === 'plan:x:arrived')).when.radius, 2000);
  // A stay with its own end gets its end, as any item with a place and an end (plan ahead, part 2, §2.1): no leave or running late still.
  assert.deepEqual(alone('hotel').filter((w) => w.id !== 'plan:linger').map((w) => w.id), ['plan:x:arrived', 'plan:x:ended']);
  const STAY_B = new Map([['/bookings/inn.json', { id: 'inn', kind: 'lodging', status: 'confirmed', source: '/files/inn.pdf', title: 'Inn' }]]);
  const hotelOnStay = planWatches(/** @type {any} */ ([{ path: '/plan/x.json', item: { title: 'Check in', kind: 'hotel', fixed: true, start: { at: iso('16:00'), tz: LA }, place: { name: 'Inn', ...STAY_H }, booking: '/trip/bookings/inn.json' } }]), STAY_B, { fallbackTz: LA });
  assert.deepEqual(hotelOnStay.filter((w) => w.id !== 'plan:linger').map((w) => w.id), ['plan:x:arrived']);
});

test("ferries, buses and coaches carry the traveller as flights and trains do: what comes after waits for the ride to arrive and doesn't count from where it began (on a coach annai said \"Leave soon: Harbor tour at 11:30\" with the distance still to go)", () => {
  // A coach from Monterey at 07:00, arriving 10:00 at a town 300 km south; a harbor tour at 11:30, 1 km from where it arrives.
  const TOWN = off(MONTEREY, 0, -300_000);
  for (const kind of ['coach', 'bus', 'ferry', 'Coach']) {
    const ws = planWatches(/** @type {any} */ ([
      { path: '/plan/ride.json', item: { title: 'Coast coach', kind, fixed: true, start: { at: iso('07:00'), tz: LA }, end: { at: iso('10:00'), tz: LA }, place: { name: 'Monterey depot', ...MONTEREY } } },
      { path: '/plan/tour.json', item: { title: 'Harbor tour', fixed: true, start: { at: iso('11:30'), tz: LA }, place: { name: 'Harbor', ...off(TOWN, 1000, 0) } } },
    ]), new Map(), { fallbackTz: LA });
    const tour = /** @type {any} */ (ws.find((w) => w.id === 'plan:tour:leave')).when;
    // On the coach, 100 km on at 08:30: a 200 km drive (237 min) would be due already; the ride is waited for.
    assert.equal(PLAN.check(tour, here(off(MONTEREY, 0, -100_000), at('08:30')), {}), null, kind);
    assert.equal(PLAN.next?.(tour, here(off(MONTEREY, 0, -100_000), at('08:30')), {}), at('10:00'), kind);
    // With no position: not from the depot it left (that would be due at once, 08:30's drive), but half an hour before.
    assert.equal(tour.from, null, kind);
    assert.equal(PLAN.next?.(tour, moment({ now: at('06:00') }), {}), at('11:00'), kind);
    // A ferry's and a coach's own running late end when it departs, as a train's; a bus can come for them, so it has none (the test below).
    const late = /** @type {any} */ (ws.find((w) => w.id === 'plan:ride:late'))?.when;
    assert.equal(Boolean(late), kind !== 'bus', kind);
    if (late) {
      assert.ok(PLAN.check(late, here(off(MONTEREY, 0, 33_000), at('06:59')), {}), kind);
      assert.equal(PLAN.check(late, here(off(MONTEREY, 0, -33_000), at('07:10')), {}), null, kind);
    }
    // A ride is no flight: no 2-hour margin, the 300 m circle.
    assert.equal(/** @type {any} */ (ws.find((w) => ['plan:ride:leave', 'plan:ride:coming-up'].includes(w.id))).when.by, at('07:00'), kind);
    assert.equal(/** @type {any} */ (ws.find((w) => w.id === 'plan:ride:arrived')).when.radius, 300, kind);
  }
});

// A taxi's or a shuttle's item has the place it goes to in 39 of 42 of the real runs of 2026-12-23, a bus the terminal it leaves from: made-up places here.
const LANDED = { name: 'Test Airport', ...MONTEREY };
const HARBOR_INN = { name: 'Harbor Inn', ...off(MONTEREY, 0, 7_000) }; // 12 min by car
/** A ride at 12:20, and what comes before it. @param {any} o @param {Map<string, any>} [bookings] @param {any[]} [before] */
const rideWatches = (o, bookings = new Map(), before = []) => planWatches(/** @type {any} */ ([...before,
  { path: '/plan/ride.json', item: { title: 'Taxi to Harbor Inn', fixed: true, start: { at: iso('12:20'), tz: LA }, place: HARBOR_INN, ...o } }]), bookings, { fallbackTz: LA });
const events = (/** @type {any[]} */ ws, id = 'ride') => ws.filter((w) => w.id.startsWith(`plan:${id}:`)).map((w) => w.when.event);

test("a taxi or a shuttle can come for them, and its place is as often where it goes: annai says when it is and how far its place is, never to leave for it, that they are late or that they are off the plan (in time at the airport: \"Leave in about 15 min: Taxi to Harbor Inn at 12:20\", then \"Running late\")", () => {
  const book = (/** @type {any} */ o) => new Map([['/bookings/ride.json', { id: 'ride', status: 'confirmed', source: '/files/r.pdf', title: 'Ride', start: { at: iso('12:20'), tz: LA }, ...o }]]);
  const link = { booking: '/trip/bookings/ride.json' };
  for (const [o, bookings] of /** @type {[any, Map<string, any> | undefined][]} */ ([[{ kind: 'car' }, undefined], [{ kind: 'bus' }, undefined],
    [link, book({ kind: 'bus' })], [link, book({ kind: 'car', end: { at: iso('12:50'), tz: LA } })], [{ kind: 'car', ...link }, book({ kind: 'flight', start: { at: iso('09:05'), tz: LA } })]])) {
    const ws = rideWatches(o, bookings);
    const name = JSON.stringify([o, bookings?.get('/bookings/ride.json').kind]);
    assert.deepEqual(events(ws), ['coming-up', 'arrived'], name);
    // Waiting at the airport, 7 km from the inn: when the leave reminder came (12:20 less 12 min and 15), said by its time.
    const w = /** @type {any} */ (ws.find((x) => x.id === 'plan:ride:coming-up'));
    assert.equal(PLAN.next?.(w.when, here(LANDED, at('11:00')), {}), at('11:53'), name);
    assert.equal(PLAN.check(w.when, here(LANDED, at('11:52')), {}), null, name);
    const f = PLAN.check(w.when, here(LANDED, at('11:53')), {});
    assert.equal(f?.fallback, 'In 27 min: Taxi to Harbor Inn at 12:20. About 12 min by car.', name);
    assert.equal(planWords(/** @type {any} */ (f?.say)), f?.fallback, name);
    assert.equal(f?.text, 'Plan: "Taxi to Harbor Inn" (can\'t be moved) starts at 12:20, in 27 min; its place is 7.0 km away in a straight line, about 12 min by car', name);
    for (let t = at('09:00'); t <= at('15:00'); t += 60_000) {
      for (const x of ws.filter((y) => y.id.startsWith('plan:ride:'))) {
        const said = PLAN.check(x.when, here(LANDED, t, { stop: { ...LANDED, since: t } }), {});
        assert.doesNotMatch(`${said?.text} ${said?.fallback}`, /leave|late|off plan/i, `${name} ${new Date(t).toISOString()}`);
      }
    }
    // At its place already (a hotel's taxi written at the hotel): fifteen minutes before, as an item with no place; and none once it starts.
    assert.equal(PLAN.next?.(w.when, here(HARBOR_INN, at('11:00')), {}), at('12:05'), name);
    assert.equal(PLAN.check(w.when, here(HARBOR_INN, at('12:05')), {})?.fallback, 'In 15 min: Taxi to Harbor Inn at 12:20.', name);
    assert.equal(PLAN.check(w.when, here(LANDED, at('12:20')), {}), null, name);
    // No position: half an hour before, as leave's. On a catch-up's first look no trip, which would count from where they were: none in the words
    // they read (planWords) nor in hers (text).
    assert.equal(PLAN.check(w.when, moment({ now: at('11:50') }), {})?.fallback, 'In 30 min: Taxi to Harbor Inn at 12:20.', name);
    const late = PLAN.check(w.when, here(LANDED, at('12:00'), { past: true }), {});
    assert.equal(late?.fallback, 'In 20 min: Taxi to Harbor Inn at 12:20.', name);
    assert.equal(planWords(/** @type {any} */ (late?.say)), late?.fallback, name);
    assert.doesNotMatch(String(late?.text), /away/, name);
    assert.equal(PLAN.describe(w.when), '15 min before "Taxi to Harbor Inn" at 12:20, sooner when its place is far', name);
  }
  // A flexible one is asked nothing (ten minutes into a taxi ride they are at neither end of it), and one with no place is said as before.
  assert.deepEqual(events(rideWatches({ kind: 'car', fixed: false })), ['arrived']);
  assert.deepEqual(events(rideWatches({ kind: 'bus', place: undefined })), ['coming-up']);
  // A coach is a scheduled ride, as a train: it keeps its leave and running late, at the terminal it leaves from.
  assert.deepEqual(events(rideWatches({ kind: 'coach' })), ['leave', 'late', 'arrived']);
  // It waits for the flight before it to land; when that is no earlier than its start (the flight was moved, the taxi not), fifteen minutes before, as one with no place.
  const flight = (/** @type {string} */ lands) => ({ path: '/plan/in.json', item: { title: 'Flight in', kind: 'flight', fixed: true, start: { at: iso('09:00'), tz: LA }, end: { at: iso(lands), tz: LA } } });
  const after = (/** @type {string} */ lands) => /** @type {any} */ (rideWatches({ kind: 'car' }, new Map(), [flight(lands)]).find((w) => w.id === 'plan:ride:coming-up')).when;
  assert.equal(PLAN.next?.(after('12:10'), here(LANDED, at('11:00')), {}), at('12:10'));
  for (const lands of ['12:20', '13:25']) {
    assert.equal(PLAN.next?.(after(lands), here(LANDED, at('11:00')), {}), at('12:05'), lands);
    assert.equal(PLAN.check(after(lands), here(LANDED, at('12:10')), {})?.fallback, 'In 10 min: Taxi to Harbor Inn at 12:20.', lands);
  }
  // A bus from its terminal, 30 km from them: told in time to get there, with how far it is.
  const terminal = { kind: 'bus', title: 'Bus to Test City', place: { name: 'Test Terminal', ...off(MONTEREY, 0, 30_000) } };
  const bus = /** @type {any} */ (rideWatches(terminal).find((w) => w.id === 'plan:ride:coming-up'));
  assert.equal(PLAN.check(bus.when, here(LANDED, at('11:20')), {})?.fallback, 'In 60 min: Bus to Test City at 12:20, Test Terminal. About 46 min by car.');
  // With no position (annai closed: the relay's copy) it counts from the stop before it, 30 km from the terminal: 11:19, not half an hour before.
  const coffee = { path: '/plan/coffee.json', item: { title: 'Coffee', fixed: true, start: { at: iso('09:00'), tz: LA }, place: LANDED } };
  const fromStop = /** @type {any} */ (rideWatches(terminal, new Map(), [coffee]).find((w) => w.id === 'plan:ride:coming-up')).when;
  assert.equal(PLAN.next?.(fromStop, moment({ now: at('09:30') }), {}), at('11:19'));
});

test("a rental car's place is its desk, so it keeps its leave and running late: a car kept 4 hours or more, the same day or not, by its own times or its car booking's; a shorter one, a taxi over midnight or on a flight's booking over days, is a ride", () => {
  const KEPT = ['leave', 'late', 'arrived'];
  const RIDE = ['coming-up', 'arrived'];
  const day = (/** @type {string} */ hhmm, /** @type {string} */ d = '2026-11-27') => ({ at: iso(hhmm, d), tz: LA });
  const on = (/** @type {string} */ kind, start = day('12:20'), end = day('10:00', '2026-11-29')) => new Map([['/bookings/b.json', { id: 'b', kind, status: 'confirmed', source: '/files/b.pdf', title: 'B', start, end }]]);
  const link = { booking: '/trip/bookings/b.json' };
  assert.deepEqual(events(rideWatches({ kind: 'car', end: day('10:00', '2026-11-29') })), [...KEPT, 'ended']);
  for (const o of [{ kind: 'car' }, {}]) assert.deepEqual(events(rideWatches({ ...o, ...link }, on('car'))), KEPT, JSON.stringify(o));
  // Its return, the last morning, on the same booking.
  assert.deepEqual(events(rideWatches({ kind: 'car', ...link, start: day('10:00', '2026-11-29') }, on('car'))), KEPT);
  assert.deepEqual(events(rideWatches({ kind: 'car', ...link }, on('flight'))), RIDE);
  assert.deepEqual(events(rideWatches({ kind: 'car', start: day('23:45'), end: day('00:15', '2026-11-28') })), [...RIDE, 'ended']);
  // Both sides of the 4 hours, by the item's own times and by its car booking's.
  assert.deepEqual(events(rideWatches({ kind: 'car', end: day('16:20') })), [...KEPT, 'ended']);
  assert.deepEqual(events(rideWatches({ kind: 'car', end: day('16:19') })), [...RIDE, 'ended']);
  assert.deepEqual(events(rideWatches({ kind: 'car', ...link }, on('car', day('12:20'), day('16:20')))), KEPT);
  assert.deepEqual(events(rideWatches({ kind: 'car', ...link }, on('car', day('12:20'), day('16:19')))), RIDE);
  // A day's hire, 09:00 to 18:00: its pick-up and its return, by their own ends, by the booking's times, or both (it read as a taxi: no leave).
  const hire = on('car', day('09:00'), day('18:00'));
  for (const o of [{ start: day('09:00') }, { start: day('18:00') }]) assert.deepEqual(events(rideWatches({ kind: 'car', ...link, ...o }, hire)), KEPT, JSON.stringify(o));
  assert.deepEqual(events(rideWatches({ kind: 'car', start: day('09:00'), end: day('18:00') })), [...KEPT, 'ended']);
  assert.deepEqual(events(rideWatches({ kind: 'car', ...link, start: day('09:00'), end: day('18:00') }, hire)), [...KEPT, 'ended']);
  // One night, 21:00 to 07:00.
  assert.deepEqual(events(rideWatches({ kind: 'car', ...link, start: day('21:00') }, on('car', day('21:00'), day('07:00', '2026-11-28')))), KEPT);
});

const BOOKED = '/bookings/b.json';
const SFO_ = { name: 'SFO', lat: 37.6213, lng: -122.379 };
/** A flight booked for 14:05, whose booking ends a week later, as a round trip's does, and the watches of a plan with it. @param {any} o @param {any[]} [items] */
const bookedOnly = (o, items = []) => planWatches(/** @type {any} */ (items), new Map([[BOOKED, { id: 'b', kind: 'flight', status: 'unverified', source: '/files/b.pdf', unsure: [], title: 'UA 123',
  start: { at: iso('14:05'), tz: LA }, end: { at: iso('16:30', '2026-12-04'), tz: LA }, ...o }]]), { fallbackTz: LA });
const lines = (/** @type {any[]} */ ws) => ws.filter((w) => w.when.event !== 'linger').map((w) => [w.when.event, w.fallback]);
/** A booked ride's entry, on the 27th unless said. @param {string} id @param {any} from @param {any} [to] @param {any} [o] @returns {[string, any]} */
const ticket = (id, from, to, o = {}) => [`/bookings/${id}.json`, { id, kind: 'flight', status: 'unverified', source: '/files/f.pdf', unsure: [], title: id.toUpperCase(),
  start: { at: iso(from), tz: LA }, ...(to ? { end: { at: iso(to), tz: LA } } : {}), ...o }];
const onPlan = (/** @type {string} */ id, /** @type {any} */ o) => ({ path: `/plan/${id}.json`, item: { title: id, fixed: true, ...o } });
/** The ids of the watches of a plan, linger aside. @param {any[]} items @param {[string, any][]} bookings */
const ids = (items, bookings) => planWatches(/** @type {any} */ (items), new Map(bookings), { fallbackTz: LA }).filter((w) => w.id !== 'plan:linger').map((w) => w.id);

test("a booked flight, train or ride with no plan item has its reminders from its booking (Claude wrote no item for 4 of 5 pairs of flights pasted at once: no leave, no running late, and nobody said so)", () => {
  assert.deepEqual(lines(bookedOnly({})), [['leave', 'Leave soon: Flight UA 123 departs 14:05.'], ['coming-up', 'In 15 min: Flight UA 123 departs 14:05.']]);
  assert.deepEqual(lines(bookedOnly({ place: SFO_, fields: { terminal: 'T3' } })), [['leave', 'Leave soon: Flight UA 123 departs 14:05, SFO T3.'], ['late', 'Running late: Flight UA 123 departs 14:05, SFO T3.'], ['arrived', 'SFO: UA 123.']]);
  // With the flight's own margins: two hours to be there, one before it is late.
  const [leave, late] = /** @type {any[]} */ (bookedOnly({ place: SFO_ }).map((w) => w.when));
  assert.deepEqual([leave.by, late.late], [at('12:05'), at('13:05')]);
  for (const kind of ['rail', 'coach']) assert.deepEqual(lines(bookedOnly({ kind, title: 'Coast ride', place: { name: 'Station', ...MONTEREY } })).map(([e]) => e), ['leave', 'late', 'arrived'], kind);
  for (const kind of ['rail', 'ferry', 'bus', 'coach']) assert.deepEqual(lines(bookedOnly({ kind, title: 'Coast ride' })), [['coming-up', 'In 15 min: Coast ride at 14:05.']], kind);
  // With no title it is named as the Plan names it, by its kind, never by its file's name; a blank one too.
  for (const title of [undefined, '  ']) {
    assert.deepEqual(lines(bookedOnly({ title, kind: 'rail' })), [['coming-up', 'In 15 min: Train at 14:05.']]);
    assert.deepEqual(lines(bookedOnly({ title })), [['leave', 'Leave soon: Flight at 14:05.'], ['coming-up', 'In 15 min: Flight at 14:05.']]);
  }
  // A time she isn't sure of says so in the wake, as a plan item's does.
  assert.match(String(PLAN.check(/** @type {any} */ (bookedOnly({ unsure: ['start'] })[0].when), moment({ now: at('11:35') }), {})?.text), /"UA 123" \(can't be moved; not sure the time was read right, 14:05\)/);
  // Only what carries them: a stay, a car kept a week, a dinner booked with no item has none, as before; nor a ride with no time.
  for (const kind of ['lodging', 'car', 'restaurant', 'event', 'other']) assert.deepEqual(bookedOnly({ kind }), [], kind);
  assert.deepEqual(bookedOnly({ start: undefined }), []);
});

test("a booked taxi or transfer with no item has its \"In N min\" from its booking (it got nothing), never to leave for it or that they are late; a car kept 4 hours or more is a rental and has none", () => {
  const taxi = (/** @type {any} */ o, /** @type {any[]} */ items = []) => planWatches(/** @type {any} */ (items), new Map([ticket('t', '12:20', '12:50', { kind: 'car', title: 'City Taxi', ...o })]), { fallbackTz: LA });
  assert.deepEqual(lines(taxi({})), [['coming-up', 'In 15 min: City Taxi at 12:20.']]);
  assert.deepEqual(lines(taxi({ end: undefined })), [['coming-up', 'In 15 min: City Taxi at 12:20.']]);
  // With a place, when leave would come, and no "its planned time is over" at the booked end.
  assert.deepEqual(lines(taxi({ place: HARBOR_INN })).map(([e]) => e), ['coming-up', 'arrived']);
  assert.deepEqual(taxi({ end: { at: iso('16:20'), tz: LA } }), []);
  assert.deepEqual(taxi({ end: { at: iso('10:00', '2026-11-29'), tz: LA } }), []);
  assert.deepEqual(ids([onPlan('ride', { kind: 'car', start: { at: iso('12:20'), tz: LA } })], [ticket('t', '12:20', '12:50', { kind: 'car' })]), ['plan:ride:coming-up']);
});

test("an item stands for a booked ride only when it is fixed, is that ride and starts at that very moment; else the booking has its own reminders too (a shuttle took a ferry's, a return's item the way out's, a flexible flight item all of them)", () => {
  const item = (/** @type {any} */ o) => onPlan('x', { start: { at: iso('14:05'), tz: LA }, ...o });
  const link = { booking: '/trip/bookings/b.json' };
  const early = { start: { at: iso('13:45'), tz: LA } }; // "be at the gate at 13:45"
  const whose = (/** @type {any} */ o, /** @type {any} */ b = {}) => [...new Set(bookedOnly(b, [item(o)]).filter((w) => w.id !== 'plan:linger').map((w) => String(/** @type {any} */ (w.when).item)))].sort();
  // The same instant written in another zone is that very moment.
  const utc = { start: { at: '2026-11-27T22:05:00Z', tz: 'UTC' } };
  for (const o of [{ kind: 'flight', ...link }, link, { kind: 'plane', ...link }, { kind: 'transport', ...link }, { kind: 'flight' }, { kind: 'flight', ...utc }]) {
    assert.deepEqual(whose(o), ['x'], JSON.stringify(o));
  }
  assert.deepEqual(whose({ kind: 'bus', ...link }, { kind: 'coach' }), ['x'], 'a ferry, a bus and a coach are one another\'s words');
  for (const [o, b] of /** @type {[any, any?][]} */ ([[{ kind: 'flight', ...link, ...early }], [{ ...link, ...early }], [{ kind: 'other', ...link }], [{ kind: 'bus', ...link }], [{ kind: 'car', ...link }],
    [{ kind: 'meal' }], [{ kind: 'flight', ...early }], [{ kind: 'bus', ...link, ...early }, { kind: 'coach' }],
    // With no link and no kind word of its own, or one the table doesn't know, an item at that minute is not the ride (a walk took a ferry's).
    [{}], [{ kind: 'hike' }, { kind: 'ferry' }],
    // A shuttle over before the sailing, and a flight's way back, days later.
    [{ kind: 'bus', ...link, start: { at: iso('11:30'), tz: LA }, end: { at: iso('13:00'), tz: LA } }, { kind: 'ferry' }],
    [{ kind: 'flight', ...link, start: { at: iso('14:05', '2026-12-04'), tz: LA } }]])) {
    assert.deepEqual(whose(o, b), ['/bookings/b', 'x'], JSON.stringify(o));
  }
  // A flexible one reminds of nothing, so it stands for nothing; with a place it has its arrival and off plan beside the booking's own.
  assert.deepEqual(whose({ kind: 'flight', ...link, fixed: false }), ['/bookings/b']);
  assert.deepEqual(whose({ kind: 'flight', ...link, fixed: false, place: SFO_ }), ['/bookings/b', 'x']);
  // An item with no time says nothing itself, and an all-day one isn't the ride: the booking's stays.
  assert.deepEqual(whose({ kind: 'flight', ...link, start: undefined }), ['/bookings/b']);
  assert.deepEqual(whose({ kind: 'all-day', ...link }), ['/bookings/b']);
});

test("an item's kind is read with its own booking: a check-in with no kind at a booked train's departure is the stay's, and the train is reminded", () => {
  const inn = ticket('inn', '15:00', undefined, { kind: 'lodging' });
  const train = ticket('train', '15:00', '17:00', { kind: 'rail' });
  assert.deepEqual(ids([onPlan('checkin', { start: { at: iso('15:00'), tz: LA }, booking: '/trip/bookings/inn.json' })], [inn, train]), ['plan:checkin:coming-up', 'plan:/bookings/train:coming-up']);
});

test("an item timed before its booked ride, with an end past the departure, takes nothing from the booking's reminders: both times are said (\"be at the airport\" 12:05 left the 14:05 with none)", () => {
  const early = onPlan('fly', { kind: 'flight', start: { at: iso('12:05'), tz: LA }, end: { at: iso('16:30'), tz: LA }, place: SFO_, booking: '/trip/bookings/ua.json' });
  assert.deepEqual(ids([early], [ticket('ua', '14:05', '16:30', { place: SFO_ })]),
    ['plan:fly:leave', 'plan:fly:late', 'plan:fly:arrived', 'plan:/bookings/ua:leave', 'plan:/bookings/ua:late', 'plan:/bookings/ua:arrived']);
});

test("two confirmations of one flight, with no item, remind once: one booked ride for a kind and a moment (\"In 15 min\" came twice)", () => {
  const two = [ticket('a', '14:05', '16:30', { place: SFO_ }), ticket('b', '14:05', '16:30', { place: SFO_ })];
  assert.deepEqual(ids([], two), ['plan:/bookings/a:leave', 'plan:/bookings/a:late', 'plan:/bookings/a:arrived']);
  assert.deepEqual(ids([], [ticket('a', '14:05'), ticket('b', '14:05')]), ['plan:/bookings/a:leave', 'plan:/bookings/a:coming-up']);
  // A train at that very moment is another ride.
  assert.deepEqual(ids([], [ticket('a', '14:05'), ticket('b', '14:05', undefined, { kind: 'rail' })]).filter((id) => id.endsWith(':coming-up')), ['plan:/bookings/a:coming-up', 'plan:/bookings/b:coming-up']);
  // One of them has its item: nothing from either booking, whichever it links.
  assert.deepEqual(ids([onPlan('fly', { kind: 'flight', start: { at: iso('14:05'), tz: LA }, booking: '/trip/bookings/b.json' })], two), ['plan:fly:leave', 'plan:fly:coming-up']);
});

test("a booking with no item takes nothing from a flight item, and from the rest only a wait for a booked ride that arrives before them (an old booking left beside its rebooking read the new flight as a connection: \"Leave soon\" for the cancelled one, none for the real one)", () => {
  const items = (/** @type {any[]} */ list, /** @type {[string, any][]} */ bookings) => planWatches(/** @type {any} */ (list), new Map(bookings), { fallbackTz: LA })
    .filter((w) => !w.id.startsWith('plan:/bookings/') && w.id !== 'plan:linger');
  const fly = (/** @type {string} */ hhmm, /** @type {string} */ ref) => onPlan('fly', { kind: 'flight', start: { at: iso(hhmm), tz: LA }, place: SFO_, booking: `/trip/bookings/${ref}.json` });
  // The old booking stays beside the new one and its item, at 14:30, 16:00 or 18:00.
  for (const hhmm of ['14:30', '16:00', '18:00']) {
    const old = ticket('old', '14:05', '16:30');
    const now = ticket('new', hhmm, '20:30');
    const alone = items([fly(hhmm, 'new')], [now]);
    assert.deepEqual(alone.map((w) => w.id), ['plan:fly:leave', 'plan:fly:late', 'plan:fly:arrived'], hhmm);
    assert.deepEqual(items([fly(hhmm, 'new')], [old, now]), alone, hhmm);
    assert.ok(ids([fly(hhmm, 'new')], [old, now]).includes('plan:/bookings/old:leave'), 'the old one says its own');
  }
  // A delay written on the item only: the item's own, as ever, and the booked time's beside it.
  const delayed = items([fly('10:30', 'ua')], [ticket('ua', '09:05', '11:50')]);
  assert.deepEqual(delayed.map((w) => [w.id, /** @type {any} */ (w.when).after ?? null]), [['plan:fly:leave', null], ['plan:fly:late', null], ['plan:fly:arrived', null]]);
  assert.equal(delayed[0].fallback, 'Leave soon: Flight UA departs 10:30, SFO.');
  assert.ok(ids([fly('10:30', 'ua')], [ticket('ua', '09:05', '11:50')]).includes('plan:/bookings/ua:leave'));
  // What comes before a delayed item says what it said, but for what is next at its end: that is the Itinerary's next row, the booked time's, as the Next line has it.
  const lunch = onPlan('lunch', { start: { at: iso('08:00'), tz: LA }, end: { at: iso('09:00'), tz: LA }, place: { name: 'Cafe', ...BIXBY } });
  const ofLunch = (/** @type {[string, any][]} */ bookings) => items([lunch, fly('10:30', 'ua')], bookings).filter((w) => w.id.startsWith('plan:lunch:'));
  const nextless = (/** @type {any[]} */ ws) => ws.map((w) => ({ ...w, when: { ...w.when, next: null } }));
  assert.deepEqual(nextless(ofLunch([ticket('ua', '09:05', '11:50')])), nextless(ofLunch([])));
  const nextOf = (/** @type {[string, any][]} */ bookings) => { const n = /** @type {any} */ (ofLunch(bookings).find((w) => w.id === 'plan:lunch:ended')).when.next; return [n.title, n.at]; };
  assert.deepEqual([nextOf([ticket('ua', '09:05', '11:50')]), nextOf([])], [['UA', at('09:05')], ['fly', at('10:30')]]);
  // Beside a booked flight with no item: what starts before it lands is timed as without it; what starts after waits for the landing and counts from
  // the stop before the two. An end line names the flight, which no item links.
  const coffee = onPlan('coffee', { start: { at: iso('07:00'), tz: LA }, end: { at: iso('07:30'), tz: LA }, place: { name: 'Cafe', ...BIXBY } });
  const dinner = onPlan('dinner', { start: { at: iso('17:00'), tz: LA }, place: { name: 'Pier', ...MCWAY } });
  const taxi = onPlan('taxi', { kind: 'car', start: { at: iso('17:30'), tz: LA }, place: { name: 'Inn', ...MCWAY } });
  const rest = (/** @type {any[]} */ ws) => ws.map((w) => ({ ...w, when: { ...w.when, after: null, next: null } }));
  for (const o of [{}, { place: SFO_ }]) {
    const [alone, beside] = [items([coffee, dinner, taxi], []), items([coffee, dinner, taxi], [ticket('ua', '09:05', '11:50', o)])];
    assert.deepEqual(rest(beside), rest(alone));
    for (const [w, was] of beside.map((w, i) => [/** @type {any} */ (w), /** @type {any} */ (alone[i])])) {
      assert.equal(w.when.after ?? null, /plan:(dinner|taxi):(leave|late|coming-up)/.test(w.id) ? at('11:50') : was.when.after ?? null, w.id);
    }
    assert.equal(/** @type {any} */ (beside.find((w) => w.id === 'plan:coffee:ended')).when.next.title, 'UA');
  }
});

test("lunch at the end of a booked train with no item waits for the arrival, so nobody on board is \"Running late\" for it; a flight item waits for items alone", () => {
  const train = ticket('tr', '09:00', '12:30', { kind: 'rail' });
  const of = (/** @type {any} */ item) => planWatches(/** @type {any} */ ([item]), new Map([train]), { fallbackTz: LA });
  const when = (/** @type {any[]} */ ws, /** @type {string} */ id) => /** @type {any} */ (ws.find((w) => w.id === id)).when;
  const lunch = of(onPlan('lunch', { start: { at: iso('13:00'), tz: LA }, place: { name: 'Grill', ...MONTEREY } }));
  assert.deepEqual(['leave', 'late'].map((e) => when(lunch, `plan:lunch:${e}`).after), [at('12:30'), at('12:30')]);
  // 100 km from the table at 12:20, still on the train.
  assert.equal(PLAN.check(when(lunch, 'plan:lunch:late'), here(off(MONTEREY, 0, 100_000), at('12:20')), {}), null);
  assert.ok(PLAN.check(when(lunch, 'plan:lunch:late'), here(off(MONTEREY, 0, 100_000), at('12:31')), {}));
  // A taxi item at the station, too: its "In N min" waits with it.
  assert.equal(when(of(onPlan('cab', { kind: 'car', start: { at: iso('13:00'), tz: LA }, place: HARBOR_INN })), 'plan:cab:coming-up').after, at('12:30'));
  assert.equal(when(of(onPlan('fly', { kind: 'flight', start: { at: iso('16:00'), tz: LA }, place: SFO_ })), 'plan:fly:leave').after, null);
  // A booked taxi's end is no arrival anything waits for.
  const beside = planWatches(/** @type {any} */ ([onPlan('lunch', { start: { at: iso('13:00'), tz: LA }, place: { name: 'Grill', ...MONTEREY } })]), new Map([ticket('cab', '09:00', '12:30', { kind: 'car', place: HARBOR_INN })]), { fallbackTz: LA });
  assert.equal(when(beside, 'plan:lunch:leave').after, null);
});

test("what is next names a booked ride wherever the Itinerary draws it: beside a shuttle on its booking, beside an item of its own kind at another time (a flight moved on the plan alone, or its second leg), and only once where the item is the ride", () => {
  const lunch = onPlan('lunch', { start: { at: iso('12:00'), tz: LA }, end: { at: iso('13:00'), tz: LA }, place: { name: 'Cafe', ...BIXBY } });
  const moved = onPlan('fly', { kind: 'flight', start: { at: iso('16:00'), tz: LA }, booking: '/trip/bookings/ua.json' });
  const ws = planWatches(/** @type {any} */ ([lunch, moved]), new Map([ticket('ua', '14:05', '16:30')]), { fallbackTz: LA });
  /** Every row linger names, by title, and what lunch's end names. @param {any[]} list */
  const next = (list) => [/** @type {any} */ (list.find((w) => w.id === 'plan:linger')).when.upcoming.map((/** @type {any} */ u) => `${u.set?.part === 'end' ? 'end of ' : ''}${u.title}`),
    /** @type {any} */ (list.find((w) => w.id === 'plan:lunch:ended')).when.next.title];
  assert.deepEqual(next(ws), [['lunch', 'UA', 'fly', 'end of UA'], 'UA']);
  assert.ok(ws.some((w) => w.id === 'plan:/bookings/ua:leave'), 'the booked time has its own reminders still');
  // Only an item of its own kind: a shuttle, a bag drop on the flight's booking is not the flight ("Nothing more is on the itinerary." before it).
  for (const kind of ['bus', 'car', 'other', undefined, 'transfer']) {
    const beside = planWatches(/** @type {any} */ ([lunch, onPlan('by', { kind, start: { at: iso('10:00'), tz: LA }, booking: '/trip/bookings/ua.json' })]), new Map([ticket('ua', '14:05', '16:30')]), { fallbackTz: LA });
    assert.deepEqual(next(beside), [['by', 'lunch', 'UA', 'end of UA'], 'UA'], kind);
  }
  // The item at the booked moment is the ride: one row, the item's. A boat written as a bus is the booked ferry still.
  for (const [kind, word] of [['flight', 'flight'], ['ferry', 'bus']]) {
    const same = planWatches(/** @type {any} */ ([lunch, onPlan('ride', { kind: word, start: { at: iso('14:05'), tz: LA }, booking: '/trip/bookings/ua.json' })]), new Map([ticket('ua', '14:05', '16:30', { kind })]), { fallbackTz: LA });
    assert.deepEqual(next(same), [['lunch', 'ride', 'end of UA'], 'ride'], kind);
  }
});

test("at an item's end, an Arrive named as next has no two hours before it, and only the item's own end row is left out: a check-in's end still names its stay's check-out tomorrow", () => {
  const cafe = { name: 'Cafe', ...BIXBY };
  const endNext = (/** @type {any[]} */ items, /** @type {[string, any][]} */ bookings, /** @type {string} */ id) => /** @type {any} */ (planWatches(/** @type {any} */ (items), new Map(bookings), { fallbackTz: LA }).find((w) => w.id === `plan:${id}:ended`)).when.next;
  // A booked flight that left in the morning: after lunch what is next is its Arrive, and nothing is to be at an airport for two hours before.
  const lunch = onPlan('lunch', { start: { at: iso('12:00'), tz: LA }, end: { at: iso('13:00'), tz: LA }, place: cafe });
  const arrive = endNext([lunch], [ticket('ua', '10:00', '16:00')], 'lunch');
  assert.deepEqual([arrive.set?.part, arrive.at, arrive.by], ['end', at('16:00'), at('16:00')]);
  // A check-in item on its stay's booking.
  const checkIn = onPlan('in', { kind: 'lodging', booking: '/trip/bookings/inn.json', start: { at: iso('15:00'), tz: LA }, end: { at: iso('15:30'), tz: LA }, place: cafe });
  const out = endNext([checkIn], [ticket('inn', '15:00', undefined, { kind: 'lodging', end: { at: iso('11:00', '2026-11-28'), tz: LA } })], 'in');
  assert.deepEqual([out?.title, out?.set?.part, out?.at], ['INN', 'end', at('11:00', '2026-11-28')]);
});

test("an item that says no kind annai knows is no flight, train or ride when it starts before its booking leaves: it reads as one written `other` (a bag drop at 13:05 took the 14:05 flight's \"Leave soon\", an hour early); at that very moment or later it is one, with the flight's 2 hours", () => {
  const link = { booking: '/trip/bookings/ua.json' };
  const lunch = onPlan('lunch', { start: { at: iso('13:30'), tz: LA }, place: { name: 'Grill', ...MONTEREY } });
  const fly = onPlan('fly', { kind: 'flight', start: { at: iso('14:05'), tz: LA }, place: SFO_, ...link });
  for (const kind of ['flight', 'rail', 'ferry', 'bus', 'coach']) {
    const of = (/** @type {any} */ word, /** @type {any[]} */ more, /** @type {any} */ o = {}) => planWatches(/** @type {any} */ ([onPlan('bag', { kind: word, start: { at: iso('13:05'), tz: LA }, end: { at: iso('13:45'), tz: LA }, place: SFO_, ...link, ...o }), ...more]), new Map([ticket('ua', '14:05', '16:30', { kind })]), { fallbackTz: LA });
    for (const more of [[], [lunch], [lunch, { ...fly, item: { ...fly.item, kind } }]]) {
      for (const word of [undefined, 'transfer', 'Bag drop']) assert.deepEqual(of(word, more), of('other', more), `${word} on ${kind}`);
    }
    // Its times say so in any zone, and a minute is enough.
    for (const start of [{ at: '2026-11-27T22:04:00Z', tz: 'UTC' }, { at: iso('14:04'), tz: LA }]) assert.deepEqual(of(undefined, [], { start }), of('other', [], { start }), `${start.at} on ${kind}`);
  }
  const ua = [ticket('ua', '14:05', '16:30')];
  const bag = onPlan('bag', { start: { at: iso('13:05'), tz: LA }, place: SFO_, ...link });
  assert.deepEqual(ids([bag, fly], ua), ['plan:bag:leave', 'plan:bag:late', 'plan:bag:arrived', 'plan:fly:leave', 'plan:fly:late', 'plan:fly:arrived']);
  // At the booked moment (written in any zone), later (its second leg, a new time), or with no time to compare: the booking's, as ever.
  const by = (/** @type {any} */ o, /** @type {any} */ b = {}) => /** @type {any} */ (planWatches(/** @type {any} */ ([onPlan('x', { place: SFO_, ...link, ...o })]), new Map([ticket('ua', '14:05', '16:30', b)]), { fallbackTz: LA }).find((w) => w.id === 'plan:x:leave')).when.by;
  for (const kind of [undefined, 'transport']) {
    assert.equal(by({ kind, start: { at: iso('14:05'), tz: LA } }), at('12:05'), String(kind));
    assert.equal(by({ kind, start: { at: '2026-11-27T22:05:00Z', tz: 'UTC' } }), at('12:05'), String(kind));
    assert.equal(by({ kind, start: { at: iso('19:00'), tz: LA } }), at('17:00'), String(kind));
    assert.equal(by({ kind, start: { at: iso('13:05'), tz: LA } }, { start: undefined, end: undefined }), at('11:05'), String(kind));
  }
  // A stay's check-in, written before the booked one, is still the stay's: no "Leave soon", no "Running late".
  assert.deepEqual(ids([onPlan('in', { start: { at: iso('14:00'), tz: LA }, place: HARBOR_INN, booking: '/trip/bookings/inn.json' })], [ticket('inn', '15:00', undefined, { kind: 'lodging' })]), ['plan:in:arrived']);
  assert.deepEqual(ids([onPlan('cab', { start: { at: iso('13:50'), tz: LA }, place: HARBOR_INN, booking: '/trip/bookings/cab.json' })], [ticket('cab', '14:00', undefined, { kind: 'car' })]), ['plan:cab:coming-up', 'plan:cab:arrived', 'plan:/bookings/cab:coming-up']);
});

test("in the airport's hall, 800 m from its point, nobody is \"Running late\" for what stands on a flight's booking, before it leaves (a bag drop said so three minutes before it closed) or after (the flight back's, a lounge between two flights): it has the flight's circle, where it is named as next too; a stay, a car or a ride on that booking keeps a stop's", () => {
  const hall = off(SFO_, 0, 800);
  /** The flight has no place of its own, as in the test talks. @param {any} o @param {any} [b] @param {any[]} [more] the plan's other items */
  const of = (o, b = {}, more = []) => {
    const ws = planWatches(/** @type {any} */ ([onPlan('bag', { title: 'Bag drop closes', kind: 'other', start: { at: iso('13:05'), tz: LA }, place: SFO_, booking: '/trip/bookings/ua.json', ...o }), ...more]), new Map([ticket('ua', '14:05', '16:30', b)]), { fallbackTz: LA });
    return (/** @type {string} */ id) => /** @type {any} */ (ws.find((w) => w.id === id))?.when;
  };
  for (const kind of ['other', undefined, 'Bag drop', 'meal', 'event']) {
    const bag = of({ kind });
    assert.equal(PLAN.check(bag('plan:bag:late'), here(hall, at('13:02')), {}), null, kind);
    assert.ok(PLAN.check(bag('plan:bag:arrived'), here(hall, at('12:40'), { stop: { ...hall, since: at('12:38') } }), {}), kind);
    assert.equal(bag('plan:linger').upcoming[0].radius, 2000, kind); // the trip to it that an item's end tells
    // On the way still, they are told.
    assert.equal(PLAN.check(bag('plan:bag:late'), here(off(SFO_, 0, 10_000), at('13:02')), {})?.fallback, 'Running late: Bag drop closes at 13:05, SFO. About 17 min away.', kind);
  }
  const radius = (/** @type {any} */ o, /** @type {any} */ b) => { const w = of(o, b); return [w('plan:bag:arrived').radius, w('plan:linger').upcoming.find((/** @type {any} */ u) => u.title === 'Bag drop closes').radius]; };
  for (const kind of ['lodging', 'car', 'bus', 'coach', 'ferry', 'rail']) assert.deepEqual(radius({ kind }), [300, 300], kind);
  assert.deepEqual([radius({}, { kind: 'rail' }), radius({}, { kind: 'event' }), radius({ booking: undefined })], [[300, 300], [300, 300], [300, 300]]);
  // Once the booking's first flight has left: the flight back's, on a booking of a trip out and back, a week later.
  const week = { end: { at: iso('16:30', '2026-12-04'), tz: LA } };
  const leg = (/** @type {string} */ id, /** @type {string} */ day) => onPlan(id, { kind: 'flight', start: { at: iso('14:05', day), tz: LA }, end: { at: iso('16:30', day), tz: LA }, booking: '/trip/bookings/ua.json' });
  const home = of({ start: { at: iso('13:05', '2026-12-04'), tz: LA } }, week, [leg('out', '2026-11-27'), leg('back', '2026-12-04')]);
  assert.equal(PLAN.check(home('plan:bag:late'), here(hall, at('13:02', '2026-12-04')), {}), null);
  assert.equal(home('plan:bag:arrived').radius, 2000);
  // And lunch in the lounge between two connecting flights: after the first has left, before the second.
  assert.deepEqual(radius({ kind: 'meal', start: { at: iso('17:30'), tz: LA } }, { end: { at: iso('21:00'), tz: LA } }), [2000, 2000]);
});

test("with no position a flight's \"Leave soon\" counts from where they come from, not from a stop at its own airport after the time to be there (a bag drop with a place, an hour before it, left the flight with none)", () => {
  const link = { booking: '/trip/bookings/ua.json' };
  const stop = (/** @type {string} */ id, /** @type {string} */ hhmm, /** @type {any} */ place, /** @type {any} */ o = {}) => onPlan(id, { kind: 'other', start: { at: iso(hhmm), tz: LA }, place, ...o });
  const [coffee, lunch] = [stop('coffee', '09:00', { name: 'Cafe', ...BIXBY }), stop('lunch', '12:30', { name: 'Grill', ...MONTEREY })];
  const [desk, cab] = [stop('bag', '13:05', { name: 'Desk', ...off(SFO_, 0, 1_900) }, link), stop('cab', '12:20', SFO_, { kind: 'car' })];
  const fly = stop('fly', '14:05', SFO_, { kind: 'flight', ...link });
  /** The flight's leave, from its item or, with none, from its booking. @param {any[]} items */
  const leave = (items, own = true) => /** @type {any} */ (planWatches(/** @type {any} */ (own ? [...items, fly] : items), new Map([ticket('ua', '14:05', '16:30', { place: SFO_ })]), { fallbackTz: LA })
    .find((w) => w.id === (own ? 'plan:fly:leave' : 'plan:/bookings/ua:leave'))).when;
  const due = (/** @type {any} */ when) => PLAN.next?.(when, moment({ now: at('07:00') }), {});
  for (const own of [true, false]) {
    for (const before of [[], [coffee], [coffee, lunch]]) {
      const alone = leave(before, own);
      assert.ok(due(alone));
      assert.equal(alone.from?.name, before.length ? /** @type {any} */ (before.at(-1)).item.place.name : undefined);
      for (const there of [[desk], [cab, desk]]) assert.deepEqual(leave([...before, ...there], own), alone, `${own} ${before.length} ${there.length}`);
    }
    // One 2 km away or more is a drive, and one timed for when they must be there is where they are: no "Leave soon" from it, as before.
    assert.equal(leave([coffee, stop('bag', '13:05', { name: 'Desk', ...off(SFO_, 0, 2_100) })], own).from.name, 'Desk');
    const there = leave([coffee, stop('early', '12:05', SFO_)], own);
    assert.deepEqual([there.from.name, due(there)], ['SFO', null]);
  }
  // After a landing nothing is behind them, a desk at the airport or not.
  const flown = stop('in', '06:00', SFO_, { kind: 'flight', end: { at: iso('08:00'), tz: LA } });
  assert.equal(leave([flown, desk]).from, null);
  // A train has no such time before it: its station is where they are.
  const rail = planWatches(/** @type {any} */ ([coffee, desk, stop('train', '14:05', SFO_, { kind: 'rail' })]), new Map(), { fallbackTz: LA });
  assert.equal(/** @type {any} */ (rail.find((w) => w.id === 'plan:train:leave')).when.from.name, 'Desk');
});

test("a booked ride with no item is a stop as an item is: what is next names it, its place is a plan place, and its reminders count the drive from the stop before it", () => {
  const coffee = onPlan('coffee', { start: { at: iso('07:00'), tz: LA }, end: { at: iso('07:30'), tz: LA }, place: { name: 'Cafe', ...BIXBY } });
  const ws = planWatches(/** @type {any} */ ([coffee]), new Map([ticket('ua', '14:05', '16:30', { place: SFO_ }), ticket('cab', '18:00', undefined, { kind: 'car', place: HARBOR_INN })]), { fallbackTz: LA });
  const when = (/** @type {string} */ id) => /** @type {any} */ (ws.find((w) => w.id === id)).when;
  assert.deepEqual(when('plan:linger').upcoming.map((/** @type {any} */ u) => [u.title, u.at]), [['coffee', at('07:00')], ['UA', at('14:05')], ['UA', at('16:30')], ['CAB', at('18:00')]]);
  assert.equal(when('plan:coffee:ended').next.title, 'UA');
  assert.deepEqual(when('plan:linger').places.map((/** @type {any} */ p) => p.name), ['Cafe', 'SFO', 'Harbor Inn']);
  assert.deepEqual([when('plan:/bookings/ua:leave').from?.name, when('plan:/bookings/cab:coming-up').from?.name], ['Cafe', 'Cafe']);
});

test("a flight is named by its booking beside a shuttle on it, and beside the other leg of its booking when that one has no item", () => {
  const said = (/** @type {any[]} */ list, /** @type {[string, any][]} */ bookings) => planWatches(/** @type {any} */ (list), new Map(bookings), { fallbackTz: LA })
    .filter((w) => w.when.event === 'leave').map((w) => w.fallback);
  const ua = ticket('ua', '14:05', '16:30', { title: 'UA 123', fields: { terminal: 'T3' } });
  const link = { booking: '/trip/bookings/ua.json' };
  const shuttle = onPlan('shuttle', { kind: 'bus', start: { at: iso('12:00'), tz: LA }, ...link });
  assert.deepEqual(said([shuttle], [ua]), ['Leave soon: Flight UA 123 departs 14:05.']);
  const atSfo = ticket('ua', '14:05', '16:30', { title: 'UA 123', place: SFO_, fields: { terminal: 'T3' } });
  assert.deepEqual(said([shuttle], [atSfo]), ['Leave soon: Flight UA 123 departs 14:05, SFO T3.']);
  assert.deepEqual(said([shuttle, onPlan('fly', { kind: 'flight', start: { at: iso('14:05'), tz: LA }, ...link })], [ua]), ['Leave soon: Flight UA 123 departs 14:05.']);
  const back = onPlan('back', { kind: 'flight', start: { at: iso('19:00'), tz: LA }, ...link });
  assert.deepEqual(said([back], [ticket('ua', '07:00', '23:00', { title: 'UA 123' })]), ['Leave soon: Flight UA 123 departs 07:00.', 'Leave soon: Flight UA 123 departs 19:00.']);
  // On a booking that is no flight's (a package) a shuttle counts as a leg, as before: the flight keeps its own title, not the package's.
  const pkg = /** @type {[string, any]} */ (['/bookings/pk.json', { id: 'pk', kind: 'other', status: 'unverified', source: '/files/f.pdf', unsure: [], title: 'Hawaii 5-night package', start: { at: iso('11:00'), tz: LA } }]);
  const on = { booking: '/trip/bookings/pk.json' };
  assert.deepEqual(said([onPlan('go', { title: 'UA 1175 to Honolulu', kind: 'flight', start: { at: iso('11:00'), tz: LA }, ...on }), onPlan('van', { kind: 'bus', start: { at: iso('17:00'), tz: LA }, ...on })], [pkg]),
    ['Leave soon: UA 1175 to Honolulu at 11:00.']);
});

test("booked rides with no item wait for one another: a connection is carried, one that departs before the other arrives is no connection, and nothing planned beside them ends the wait", () => {
  const first = ticket('ua512', '08:10', '10:55');
  const pair = (/** @type {string} */ second, /** @type {any[]} */ items = []) => ids(items, [first, ticket('ua1204', second, '18:40')]).filter((id) => id.startsWith('plan:/bookings/'));
  const carried = ['plan:/bookings/ua512:leave', 'plan:/bookings/ua512:coming-up', 'plan:/bookings/ua1204:coming-up'];
  const own = ['plan:/bookings/ua512:leave', 'plan:/bookings/ua512:coming-up', 'plan:/bookings/ua1204:leave', 'plan:/bookings/ua1204:coming-up'];
  // The second leaves 65 min after the first lands, or as it lands: a connection. Over two hours after: its own leave.
  assert.deepEqual(pair('12:00'), carried);
  assert.deepEqual(pair('10:55'), carried);
  assert.deepEqual(pair('13:00'), own);
  // A taxi to the airport before the first, one at the very minute it lands, a check-in with no kind on the stay's booking: the wait stays.
  const beside = [onPlan('taxi', { kind: 'car', start: { at: iso('06:00'), tz: LA } }), onPlan('pickup', { kind: 'car', start: { at: iso('10:55'), tz: LA } }),
    onPlan('inn', { start: { at: iso('11:00'), tz: LA }, booking: '/trip/bookings/inn.json' })];
  assert.deepEqual(ids(beside, [first, ticket('ua1204', '12:00', '18:40'), ticket('inn', '15:00', undefined, { kind: 'lodging' })]).filter((id) => id.startsWith('plan:/bookings/')), carried);
  // A cancelled flight's booking left beside the new one, neither with an item: the new one keeps its leave.
  for (const again of ['08:40', '10:00']) assert.deepEqual(pair(again), own, again);
  // A round trip's booking ends at the way back's arrival, days on: a flight the next day is not behind it.
  const round = ticket('rt', '07:00', undefined, { end: { at: iso('16:00', '2026-11-30'), tz: LA } });
  assert.ok(ids([], [round, ticket('hop', '10:00', undefined, { start: { at: iso('10:00', '2026-11-28'), tz: LA } })]).includes('plan:/bookings/hop:leave'));
  // An item holds nothing back from a booked ride: a flight's item left at the old time while the booking alone moved read the new time as a
  // connection, and nothing came for it. A flexible one holds nothing back either.
  const old = onPlan('fly', { kind: 'flight', start: { at: iso('14:05'), tz: LA }, end: { at: iso('16:30'), tz: LA }, place: SFO_, booking: '/trip/bookings/ua.json' });
  const moved = ids([old], [ticket('ua', '17:00', '19:25', { place: SFO_ })]);
  for (const id of ['plan:/bookings/ua:leave', 'plan:/bookings/ua:late']) assert.ok(moved.includes(id), id);
  const maybe = ['flight', 'ferry'].map((kind) => onPlan(kind, { kind, fixed: false, start: { at: iso('09:00'), tz: LA }, end: { at: iso('11:00'), tz: LA } }));
  assert.ok(ids(maybe, [ticket('ua', '12:00', '14:00')]).includes('plan:/bookings/ua:leave'));
  // A booked ride waits for booked rides' arrival, with a place or without, and for the last of them.
  const after = (/** @type {[string, any]} */ second, /** @type {string} */ id) => /** @type {any} */ (planWatches([], new Map([first, second]), { fallbackTz: LA }).find((w) => w.id === id)).when.after;
  assert.equal(after(ticket('tr', '12:30', undefined, { kind: 'rail', place: { name: 'Station', ...MONTEREY } }), 'plan:/bookings/tr:leave'), at('10:55'));
  assert.equal(after(ticket('ua1204', '13:00', '18:40'), 'plan:/bookings/ua1204:leave'), at('10:55'));
  assert.equal(after(ticket('cab', '11:00', undefined, { kind: 'car', place: HARBOR_INN }), 'plan:/bookings/cab:coming-up'), at('10:55'));
  assert.ok(!ids([], [ticket('a', '05:00', '07:00'), ticket('b', '08:00', '10:55'), ticket('c', '11:30', '14:00')]).includes('plan:/bookings/c:leave'));
});

test("a booked flight with no item, on the live engine: its reminder comes, the push relay holds its copies, watch_list names its booking, and an item written for it, or the booking's going, takes them over", async () => {
  const flight = { id: 'ua', kind: 'flight', status: 'confirmed', source: '/files/ua.pdf', title: 'UA 512', start: { at: iso('14:05'), tz: LA }, end: { at: iso('16:30'), tz: LA } };
  const k = await liveKit({ live: false, bookings: { ua: flight } });
  const copies = async () => (await k.live.reminders())?.map((r) => [r.watch, r.due, r.shown]);
  assert.deepEqual(await copies(), [['plan:/bookings/ua:leave', at('11:35'), 'Leave soon: Flight UA 512 departs 14:05.'], ['plan:/bookings/ua:coming-up', at('13:50'), 'In 15 min: Flight UA 512 departs 14:05.']]);
  assert.match(String(await k.live.listWatches(k.trip)), /plan:\/bookings\/ua:leave\tsystem/);
  await assert.rejects(k.live.cancelWatch(k.trip, 'plan:/bookings/ua:leave'), /To move it, change the plan item's time, and its booking's too .* \(the booking alone where there is no item\)\. .* Only a booked flight, train, ferry, bus, coach or taxi is still reminded of from its booking: one they say is cancelled stops when you patch the booking's status to cancelled, any other only when its booking is removed, .* tell them it will still come\./);
  // Cancelled, the relay's copies are called off; on again, they are made again.
  await k.ws.patch(k.trip, '/bookings/ua.json', { status: 'cancelled' }, { author: 'shiori' });
  await k.settle();
  assert.deepEqual(await copies(), []);
  await k.ws.patch(k.trip, '/bookings/ua.json', { status: 'unverified' }, { author: 'shiori' });
  await k.settle();
  assert.deepEqual((await copies())?.map(([w]) => w), ['plan:/bookings/ua:leave', 'plan:/bookings/ua:coming-up']);
  await k.ws.write(k.trip, '/plan/fly.json', { id: 'fly', title: 'UA 512 to Denver', kind: 'flight', fixed: true, booking: '/trip/bookings/ua.json', start: flight.start }, { author: 'shiori' });
  await k.settle();
  assert.deepEqual((await copies())?.map(([w]) => w), ['plan:fly:leave', 'plan:fly:coming-up']);
  await k.ws.delete(k.trip, '/plan/fly.json', { author: 'user' });
  await k.settle();
  await k.to(at('11:36'));
  assert.deepEqual(k.agent.wakes.flatMap((w) => (w.fallbacks ?? []).map((/** @type {any} */ f) => [f.watch, planWords(f.plan)])), [['plan:/bookings/ua:leave', 'Leave soon: Flight UA 512 departs 14:05.']]);
  await k.ws.delete(k.trip, '/bookings/ua.json', { author: 'user' });
  await k.settle();
  assert.deepEqual(await copies(), []);
  k.live.dispose();
});

test("booking-next: an item with no kind linked to a ferry's, a bus's or a coach's booking (a kind of the format's own now) carries the traveller as one on a train's booking does: what comes after waits for it and doesn't count from where it left, with no flight's margin; on a booking of kind other, as before, it is an ordinary item", () => {
  const TOWN = off(MONTEREY, 0, -300_000);
  /** @param {string} kind the booking's */
  const watches = (kind) => planWatches(/** @type {any} */ ([
    { path: '/plan/ride.json', item: { title: 'Coast crossing', fixed: true, start: { at: iso('07:00'), tz: LA }, end: { at: iso('10:00'), tz: LA }, place: { name: 'Monterey pier', ...MONTEREY }, booking: '/trip/bookings/ride.json' } },
    { path: '/plan/tour.json', item: { title: 'Harbor tour', fixed: true, start: { at: iso('11:30'), tz: LA }, place: { name: 'Harbor', ...off(TOWN, 1000, 0) } } },
  ]), new Map([['/bookings/ride.json', { id: 'ride', kind, status: 'unverified', source: '/files/ride.pdf', unsure: [], title: 'Ride ticket' }]]), { fallbackTz: LA });
  const read = (/** @type {string} */ kind) => {
    const ws = watches(kind);
    const tour = /** @type {any} */ (ws.find((w) => w.id === 'plan:tour:leave')).when;
    return { after: tour.after, from: tour.from, by: /** @type {any} */ (ws.find((w) => ['plan:ride:leave', 'plan:ride:coming-up'].includes(w.id))).when.by, onBoard: PLAN.check(tour, here(off(MONTEREY, 0, -100_000), at('08:30')), {}) };
  };
  const train = read('rail');
  assert.deepEqual([train.after, train.from, train.by, train.onBoard], [at('10:00'), null, at('07:00'), null], "a train's booking: the tour waits for the arrival, no stop before it, no margin");
  for (const kind of ['ferry', 'bus', 'coach']) assert.deepEqual(read(kind), train, kind);
  // On an `other` booking (a ride written before booking-next, with no kind of its own on the item) it is no carrier: the tour counts from the pier.
  assert.deepEqual([read('other').after, read('other').from?.name], [null, 'Monterey pier']);
});

test("a flight, train or ride item with no end waits for its departure only, whatever its booking's end: a booking's end is often a return's, a tour's or a stay's, not this ride's arrival (it held back the reminders of the day's other items)", () => {
  const SFO = { lat: 37.6213, lng: -122.379 };
  const st = (/** @type {string} */ hhmm, day = '2026-11-27') => ({ at: iso(hhmm, day), tz: LA });
  const book = (/** @type {string} */ kind, /** @type {any} */ start, /** @type {any} */ end) => new Map([['/bookings/b.json', { id: 'b', kind, status: 'confirmed', source: '/files/b.pdf', title: 'B', start, end }]]);
  const item = (/** @type {string} */ path, /** @type {any} */ o) => ({ path: `/plan/${path}.json`, item: { fixed: true, ...o } });
  const ws = (/** @type {any[]} */ items, /** @type {Map<string, any>} */ bookings) => planWatches(/** @type {any} */ (items), bookings, { fallbackTz: LA });
  const when = (/** @type {import('../../src/core/live/watches.js').Watch[]} */ list, /** @type {string} */ id) => /** @type {any} */ (list.find((w) => w.id === id))?.when;
  // A same-day round trip by air on one booking (07:00 to 23:00): the way out linked with no end, a meeting at 15:00 at the destination,
  // the flight back at 19:00 an item of its own. Phone closed: the meeting 14:30 and the flight back 16:11, as before (they came to nothing).
  const DEST = off(SFO, 0, 1_200_000);
  const air = ws([
    item('out', { title: 'Flight out', kind: 'flight', start: st('07:00'), place: { name: 'SFO', ...SFO }, booking: '/trip/bookings/b.json' }),
    item('meet', { title: 'Meeting', start: st('15:00'), place: { name: 'Office', ...off(DEST, 20_000, 0) } }),
    item('back', { title: 'Flight back', kind: 'flight', start: st('19:00'), place: { name: 'Destination airport', ...DEST } }),
  ], book('flight', st('07:00'), st('23:00')));
  assert.equal(when(air, 'plan:meet:leave').after, at('07:00'));
  assert.equal(PLAN.next?.(when(air, 'plan:meet:leave'), moment({ now: at('06:00') }), {}), at('14:30'));
  assert.equal(PLAN.next?.(when(air, 'plan:back:leave'), moment({ now: at('06:00') }), {}), at('16:11'));
  assert.ok(when(air, 'plan:back:late'));
  // The way out's "arrived" window is its own (none: 3 hours past its start), not the booking's 23:00.
  assert.equal(when(air, 'plan:out:arrived').end, null);
  // A ride on a booking that isn't its own, each booking ending at 18:00: a ferry on a day-return booking (kind other, from 09:00), a coach
  // on a day tour's (event, from 08:00), a bus on a stay's (lodging, from 14:00), a train on a flight's (from 09:00). What comes after waits
  // for its departure, so it keeps its leave (a ride is no flight: half an hour before with no stop to count from) and, on screen, its
  // running late.
  const TOWN = off(MONTEREY, 0, 12_000);
  for (const [kind, on, first, then, from, by] of /** @type {[string, string, string, string, any, string][]} */ ([
    ['ferry', 'other', '09:00', '12:30', off(TOWN, 0, 3_000), '12:00'],
    ['coach', 'event', '08:00', '12:30', off(TOWN, 0, 3_000), '12:00'],
    ['bus', 'lodging', '14:00', '19:30', off(TOWN, 0, 3_000), '19:00'],
    ['rail', 'flight', '09:00', '12:30', off(TOWN, 0, 3_000), '12:00'],
  ])) {
    const list = ws([
      item('ride', { title: 'Ride', kind, start: st(first), place: { name: 'Start', ...MONTEREY }, booking: '/trip/bookings/b.json' }),
      item('next', { title: 'Next', start: st(then), place: { name: 'There', ...TOWN } }),
    ], book(on, st(first), st('18:00')));
    assert.equal(when(list, 'plan:next:leave').after, at(first), kind);
    assert.equal(PLAN.next?.(when(list, 'plan:next:leave'), moment({ now: at('06:00') }), {}), at(by), kind);
    assert.ok(PLAN.check(when(list, 'plan:next:late'), here(from, at(`${then.slice(0, 2)}:40`)), {}), kind);
    assert.equal(when(list, 'plan:ride:arrived').end, null, kind);
  }
});

test("the push relay's copy of a ride with a place carries its start and its item apart, for the phone to count the minutes left, and no count of its own, on the live engine", async () => {
  const day = '2026-11-28';
  const k = await liveKit({ live: false, plan: { taxi: { title: 'Taxi to Harbor Inn', kind: 'car', fixed: true, start: { at: iso('12:20', day), tz: LA }, place: HARBOR_INN } } });
  const list = await k.live.reminders();
  assert.deepEqual(list?.filter((r) => r.watch.startsWith('plan:taxi:')).map((r) => [r.watch, r.due, r.text, r.shown, r.start, r.what]), [
    ['plan:taxi:coming-up', at('11:50', day), 'Coming up: Taxi to Harbor Inn at 12:20.', 'Taxi to Harbor Inn at 12:20', at('12:20', day), 'Taxi to Harbor Inn at 12:20'],
  ]);
  k.live.dispose();
});

test("a stay's check-in counts arriving until its booking's check-out: reached at 21:55 for 16:00 after a late landing, it gets its \"arrived\" cue with its notes (it got none past 19:00)", () => {
  const STAYED = { id: 'inn', kind: 'lodging', status: 'confirmed', source: '/files/inn.pdf', title: 'Harbor Inn', start: { at: '2026-11-27T16:00:00-05:00', tz: NY }, end: { at: '2026-11-29T11:00:00-05:00', tz: NY } };
  const checkIn = { path: '/plan/inn.json', item: { title: 'Check in: Harbor Inn', kind: 'lodging', fixed: true, start: { at: '2026-11-27T16:00:00-05:00', tz: NY }, place: { name: 'Harbor Inn', ...FAR }, booking: '/trip/bookings/inn.json', notes: 'The key is in the lockbox.' } };
  const arrivedOf = (/** @type {any} */ item, /** @type {any} */ booking = STAYED) => /** @type {any} */ (planWatches(/** @type {any} */ ([item]), new Map([['/bookings/inn.json', booking]]), { fallbackTz: LA }).find((w) => w.id === 'plan:inn:arrived'));
  const stopped = (/** @type {number} */ t) => here(FAR, t, { stop: { ...FAR, since: t - 3 * 60_000 } });
  const w = arrivedOf(checkIn);
  const f = PLAN.check(w.when, stopped(ny('21:55')), {});
  assert.equal(f?.text, 'Plan: you arrived at Harbor Inn for "Check in: Harbor Inn" (can\'t be moved, 16:00). The on-the-day skill says what to say');
  assert.equal(w.fallback, 'Harbor Inn: Check in: Harbor Inn. The key is in the lockbox.');
  // The next morning too, and not past the check-out.
  assert.ok(PLAN.check(w.when, stopped(ny('09:00', '2026-11-28')), {}));
  assert.equal(PLAN.check(w.when, stopped(ny('11:01', '2026-11-29')), {}), null);
  // With no check-out on the booking, or no booking, or an item that isn't a stay: 3 hours after the start, as before.
  const { end: _, ...open } = STAYED;
  assert.equal(PLAN.check(arrivedOf(checkIn, open).when, stopped(ny('21:55')), {}), null);
  assert.equal(PLAN.check(arrivedOf({ ...checkIn, item: { ...checkIn.item, booking: undefined } }).when, stopped(ny('21:55')), {}), null);
  // Each of its two kind tests alone: an item of another kind on the stay's booking (a dinner at the inn), and a stay on a booking of another
  // kind (a check-in linked to a restaurant's) keep the 3 hours. One with no kind of its own, on a lodging booking, is the stay.
  assert.equal(arrivedOf({ ...checkIn, item: { ...checkIn.item, kind: 'meal' } }).when.end, null);
  assert.equal(PLAN.check(arrivedOf({ ...checkIn, item: { ...checkIn.item, kind: 'meal' } }).when, stopped(ny('21:55')), {}), null);
  assert.equal(arrivedOf(checkIn, { ...STAYED, kind: 'restaurant' }).when.end, null);
  assert.equal(PLAN.check(arrivedOf(checkIn, { ...STAYED, kind: 'restaurant' }).when, stopped(ny('21:55')), {}), null);
  assert.equal(arrivedOf({ ...checkIn, item: { ...checkIn.item, kind: undefined } }).when.end, ny('11:00', '2026-11-29'));
  // A stay item with its own end keeps it.
  const own = arrivedOf({ ...checkIn, item: { ...checkIn.item, end: { at: '2026-11-28T10:00:00-05:00', tz: NY } } });
  assert.equal(own.when.end, ny('10:00', '2026-11-28'));
});

test("a flight item with no coordinates gets its leave reminder half an hour before the time to be at the airport, as a flight with no position does (it got only \"In 15 min\" as it departed)", () => {
  const day = '2026-11-29';
  const bare = { path: '/plan/f.json', item: { title: 'UA 123 home', kind: 'flight', fixed: true, start: { at: iso('14:05', day), tz: LA }, booking: '/trip/bookings/flight.json' } };
  const ws = planWatches(/** @type {any} */ ([bare]), BOOKINGS, { fallbackTz: LA });
  assert.deepEqual(ws.map((w) => w.id), ['plan:f:leave', 'plan:f:coming-up']);
  const leave = /** @type {any} */ (ws[0]).when;
  // 14:05 less the 2 hours is 12:05; half an hour before it, 11:35, wherever the traveller is: there is no airport to count a drive to.
  assert.equal(PLAN.next?.(leave, moment({ now: at('08:00', day) }), {}), at('11:35', day));
  assert.equal(PLAN.next?.(leave, here(off(MONTEREY, 0, 25_000), at('08:00', day)), {}), at('11:35', day));
  assert.equal(PLAN.check(leave, moment({ now: at('11:34', day) }), {}), null);
  const f = PLAN.check(leave, here(MONTEREY, at('11:35', day)), {});
  assert.equal(f?.fallback, 'Leave soon: Flight UA 123 departs 14:05.');
  assert.equal(planWords(/** @type {any} */ (f?.say)), 'Leave soon: Flight UA 123 departs 14:05.');
  assert.equal(f?.text, 'Plan: time to leave soon for "UA 123 home" (can\'t be moved, 14:05)');
  assert.equal(PLAN.check(leave, moment({ now: at('12:05', day) }), {}), null); // past the time to be there
  assert.equal(PLAN.describe(leave), '15 min before leaving for "UA 123 home" at 14:05, to be there by 12:05');
  // "Coming up" stays, 15 min before it departs.
  assert.equal(PLAN.next?.(/** @type {any} */ (ws[1]).when, moment(), {}), at('13:50', day));
  // A connection with no coordinates is carried there, as one with them: nothing to leave for.
  const first = { path: '/plan/a.json', item: { title: 'Flight a', kind: 'flight', fixed: true, start: { at: iso('08:00', day), tz: LA }, end: { at: iso('13:00', day), tz: LA }, place: { name: 'SFO', lat: 37.6213, lng: -122.379 } } };
  assert.deepEqual(planWatches(/** @type {any} */ ([first, bare]), BOOKINGS, { fallbackTz: LA }).filter((w) => w.id.startsWith('plan:f:')).map((w) => w.id), ['plan:f:coming-up']);
  // Not before the flight before it lands, as any leave: the plane lands at 12:00, just under the time to be there (12:05), so the copy
  // half an hour before it (11:35) waits for the landing.
  const lands = { path: '/plan/a.json', item: { title: 'Flight a', kind: 'flight', fixed: true, start: { at: iso('08:00', day), tz: LA }, end: { at: iso('12:00', day), tz: LA }, place: { name: 'SFO', lat: 37.6213, lng: -122.379 } } };
  const afterIt = /** @type {any} */ (planWatches(/** @type {any} */ ([lands, bare]), BOOKINGS, { fallbackTz: LA }).find((w) => w.id === 'plan:f:leave')).when;
  assert.equal(PLAN.next?.(afterIt, moment({ now: at('06:00', day) }), {}), at('12:00', day));
  // A flight with no coordinates has no place to leave from, so it wipes the stop before, as any flight does (the re-review's R3): an inn 5 km
  // from the home airport, this flight 16:00 to 17:30, and a dinner 600 km away at 21:00 is half an hour before it, 20:30. Kept, the stop
  // would count the 600 km drive from the inn and the copy would come at 17:30, when the flight lands, 3 h early.
  const sfo = { lat: 37.6213, lng: -122.379 };
  const dinner = planWatches(/** @type {any} */ ([
    { path: '/plan/inn.json', item: { title: 'Check in: Airport inn', kind: 'lodging', fixed: true, start: { at: iso('12:00', day), tz: LA }, place: { name: 'Airport inn', ...off(sfo, 5000, 0) } } },
    { path: '/plan/f.json', item: { title: 'UA 123 home', kind: 'flight', fixed: true, start: { at: iso('16:00', day), tz: LA }, end: { at: iso('17:30', day), tz: LA } } },
    { path: '/plan/dinner.json', item: { title: 'Dinner', fixed: true, start: { at: iso('21:00', day), tz: LA }, place: { name: 'Far grill', ...off(sfo, 0, 600_000) } } },
  ]), new Map(), { fallbackTz: LA });
  const dinnerLeave = /** @type {any} */ (dinner.find((w) => w.id === 'plan:dinner:leave')).when;
  assert.equal(dinnerLeave.from, null);
  assert.equal(PLAN.next?.(dinnerLeave, moment({ now: at('12:00', day) }), {}), at('20:30', day));
  // Any other fixed item with no place, a train's too, keeps "coming up" alone; a flexible flight with no place gets nothing, as before.
  const train = { path: '/plan/t.json', item: { title: 'Coast train', kind: 'rail', fixed: true, start: { at: iso('07:00', day), tz: LA } } };
  assert.deepEqual(planWatches(/** @type {any} */ ([train]), new Map(), { fallbackTz: LA }).map((w) => w.id), ['plan:t:coming-up']);
  assert.deepEqual(planWatches(/** @type {any} */ ([{ ...bare, item: { ...bare.item, fixed: false } }]), BOOKINGS, { fallbackTz: LA }).map((w) => w.id), []);
});

test("the push relay holds a flight with no coordinates' leave reminder too, half an hour before the time to be at the airport, on the live engine", async () => {
  const day = '2026-11-28';
  const k = await liveKit({ live: false, plan: { f: { title: 'Flight home', kind: 'flight', fixed: true, start: { at: iso('14:05', day), tz: LA } } } });
  const list = await k.live.reminders();
  assert.deepEqual(list?.filter((r) => r.watch.startsWith('plan:f:')).map((r) => [r.watch, r.due, r.text]), [
    ['plan:f:leave', at('11:35', day), 'Leave soon: Flight home at 14:05.'],
    ['plan:f:coming-up', at('13:50', day), 'In 15 min: Flight home at 14:05.'],
  ]);
  k.live.dispose();
});

test("a car pick-up linked to a flight's booking is not unsure for the flight's marks: an unsure landing minute of the booking doesn't mark the car's time, as on the Plan (kind-next's fix round 2)", () => {
  const car = (/** @type {any} */ kind) => [{ path: '/plan/car.json', item: { id: 'car', title: 'Car pick-up', kind, fixed: true, booking: '/trip/bookings/ua.json', start: { at: '2026-11-28T16:30:00-08:00', tz: LA } } }];
  const ua = { id: 'ua', kind: 'flight', status: 'unverified', source: '/files/ua.pdf', title: 'UA 123', unsure: ['end'], start: { at: '2026-11-28T12:00:00-08:00', tz: LA }, end: { at: '2026-11-28T16:30:00-08:00', tz: LA } };
  const wakes = (/** @type {any} */ kind) => planWatches(/** @type {any} */ (car(kind)), new Map([['/bookings/ua.json', ua]]), { fallbackTz: LA });
  const said = (/** @type {any} */ kind) => PLAN.check(/** @type {any} */ (wakes(kind).find((w) => w.id === 'plan:car:coming-up')).when, moment({ now: Date.parse('2026-11-28T16:20:00-08:00') }), {})?.text;
  // A car is another thing than the flight: its time is its own, in every wake of it.
  assert.deepEqual(wakes('car').filter((w) => w.id.startsWith('plan:car:')).map((w) => /** @type {any} */ (w.when).unsure), [false]);
  assert.equal(said('car'), 'Plan: "Car pick-up" (can\'t be moved) starts at 16:30, in 10 min');
  // With no kind it takes the flight's, and so its marks, as before.
  const own = wakes(undefined).filter((w) => w.id.startsWith('plan:car:'));
  assert.ok(own.length > 0 && own.every((w) => /** @type {any} */ (w.when).unsure === true));
});


// Plan ahead, part 1: a piece on a plan item, said as written (docs/superpowers/specs/2026-11-30-plan-ahead-design.md, §3, §4). Made-up places.
const GULL = { name: 'Gull Point', ...off(BIXBY, 0, -6000) };
const KESTREL = { name: 'Kestrel Bridge', ...off(BIXBY, 0, -2000) };
const DINER = { name: 'Cliffside Diner', ...off(BIXBY, 0, -15000) };
const PIECE = 'Coming up is Kestrel Bridge, the long white arch over the gorge. Look left as you cross.';
/** A plan file. @param {string} id @param {Record<string, any>} item */
const file = (id, item) => ({ path: `/plan/${id}.json`, item: { id, title: id, fixed: false, ...item } });
const PREPARED = [
  file('inn', { title: 'Harbor Test Inn', fixed: true, start: { at: iso('09:00'), tz: LA }, place: { name: 'Harbor Test Inn', ...BIXBY } }),
  file('kestrel', { title: 'Kestrel Bridge', kind: 'spot', start: { at: iso('09:20'), tz: LA }, place: KESTREL, piece: `  ${PIECE}  ` }),
  file('gull', { title: 'Gull Point', kind: 'Spot', start: { at: iso('09:35'), tz: LA }, place: GULL }),
  file('diner', { title: 'Lunch at Cliffside Diner', fixed: true, start: { at: iso('12:00'), tz: LA }, place: DINER, piece: 'Ask for the window seats; the chowder is the thing here.' }),
  file('sunset', { title: 'Sunset', fixed: true, start: { at: iso('17:10'), tz: LA }, piece: 'In ten minutes the sun sets behind the point.' }),
  file('story', { title: 'A story for the road', start: { at: iso('15:00'), tz: LA }, piece: 'Here is the story of the old lighthouse.' }),
  file('later', { title: 'Someday', piece: 'No time yet, so never said by itself.' }),
  file('beach', { title: 'Beach day', kind: 'all-day', start: { at: iso('00:00'), tz: LA }, place: { name: 'Beach', ...MCWAY }, piece: 'A whole day at the beach.' }),
];
const PW = planWatches(/** @type {any} */ (PREPARED), new Map(), { fallbackTz: LA });
/** @param {string} id */
const pw = (id) => /** @type {any} */ (PW.find((w) => w.id === id));

test('a spot with a piece has only its circle (near): none of the plan\'s reminders; a spot with no piece has none; a stop with a piece keeps its arrival, which carries the piece; a placeless one says it at its start (plan ahead, §3, §4)', () => {
  assert.deepEqual(PW.map((w) => w.id), [
    'plan:inn:leave', 'plan:inn:late', 'plan:inn:arrived',
    'plan:kestrel:near',
    'plan:diner:leave', 'plan:diner:late', 'plan:diner:arrived',
    'plan:story:start',
    'plan:sunset:start', 'plan:sunset:coming-up',
    'plan:linger',
  ]);
  const near = pw('plan:kestrel:near');
  // The piece is its fallback, as written but trimmed; prepared names the item by the path her tools take; no say (annai's own words).
  assert.equal(near.fallback, PIECE);
  assert.deepEqual(near.prepared, { path: '/trip/plan/kestrel.json', title: 'Kestrel Bridge' });
  assert.equal(near.say, undefined);
  assert.equal(near.when.radius, SPOT_M);
  assert.equal(SPOT_M, 1000);
  assert.equal(NEAR_FIX_M, 200);
  const arrived = pw('plan:diner:arrived');
  assert.equal(arrived.fallback, 'Ask for the window seats; the chowder is the thing here.');
  assert.deepEqual(arrived.prepared, { path: '/trip/plan/diner.json', title: 'Lunch at Cliffside Diner' });
  assert.equal(arrived.say, undefined);
  assert.equal(arrived.when.radius, 300); // the plan's arrival rule, as for any stop
  // An item with a place and no piece is as before: annai's own words, made from its data.
  assert.equal(pw('plan:inn:arrived').prepared, undefined);
  assert.equal(pw('plan:inn:arrived').fallback, 'Harbor Test Inn: Harbor Test Inn.');
  // A fixed one with no place says its piece at its start and keeps its "In 15 min" 15 minutes before (the line that reaches the traveller
  // with the phone locked: the push relay copies it, a piece is never sent there); a flexible one has the piece alone.
  assert.equal(pw('plan:sunset:coming-up').fallback, 'In 15 min: Sunset at 17:10.');
  assert.equal(pw('plan:sunset:coming-up').prepared, undefined);
  assert.equal(pw('plan:sunset:start').fallback, 'In ten minutes the sun sets behind the point.');
  assert.equal(PW.find((w) => w.id === 'plan:story:coming-up'), undefined);
  assert.deepEqual(pw('plan:story:start').prepared, { path: '/trip/plan/story.json', title: 'A story for the road' });
  // Untimed and all-day items have no watches, piece or not.
  assert.ok(!PW.some((w) => /^plan:(later|beach):/.test(w.id)));
  assert.equal(PLAN.describe(near.when), `on coming within 1.0 km of Kestrel Bridge for "Kestrel Bridge"`);
  assert.equal(PLAN.describe(pw('plan:sunset:start').when), 'at the start of "Sunset" at 17:10');
});

test("a spot is no stop: the next item's leave counts from the stop before it, a spot is a plan place for linger but not its \"Next on the plan\" (plan ahead, §3)", () => {
  // The diner's leave counts from the inn, the last place they stop at, not from Gull Point or Kestrel Bridge passed on the way.
  assert.deepEqual(pw('plan:diner:leave').when.from, { name: 'Harbor Test Inn', ...BIXBY });
  const linger = pw('plan:linger').when;
  assert.deepEqual(linger.places.map((/** @type {any} */ p) => p.name), ['Harbor Test Inn', 'Kestrel Bridge', 'Gull Point', 'Cliffside Diner', 'Beach']); // the all-day beach's too
  assert.deepEqual(linger.upcoming.map((/** @type {any} */ u) => u.title), ['Harbor Test Inn', 'Lunch at Cliffside Diner', 'A story for the road', 'Sunset']);
  // Stopped 25 min at a viewpoint the plan names: nothing is "off the plan", and nothing is said.
  const at25 = at('09:50');
  const stop = { ...KESTREL, since: at('09:25') };
  assert.equal(PLAN.check(linger, here(KESTREL, at25, { stop }), { home: BIXBY })?.quiet, true);
  // Stopped somewhere else at 09:55: what is next names the diner, not a spot.
  const away = off(BIXBY, 4000, -9000);
  const f = PLAN.check(linger, here(away, at('09:55'), { stop: { ...away, since: at('09:30') } }), { home: BIXBY });
  assert.equal(f?.fallback, 'Next on the plan: Lunch at Cliffside Diner at 12:00.');
  // A fixed flight after a spot: the spot is no stop before it, so the leave still counts from the inn.
  const fl = planWatches(/** @type {any} */ ([PREPARED[0], file('view', { kind: 'spot', start: { at: iso('09:30'), tz: LA }, place: KESTREL, piece: 'x' }), file('f', { title: 'Flight', kind: 'flight', fixed: true, start: { at: iso('14:00'), tz: LA }, place: { name: 'Test Field', ...MCWAY } })]), new Map(), { fallbackTz: LA });
  assert.deepEqual(/** @type {any} */ (fl.find((w) => w.id === 'plan:f:leave')).when.from, { name: 'Harbor Test Inn', ...BIXBY });
});

test("near fires inside the spot's 1 km circle on a fix of now in its window, not on a catch-up's first look, not with a fix less accurate than 200 m (an accuracy of 900 m inside the circle doesn't fire it), not outside the window (plan ahead, §4)", () => {
  const near = pw('plan:kestrel:near').when;
  const inside = off(KESTREL, 0, 900);
  const f = PLAN.check(near, here(inside, at('09:18')), {});
  assert.equal(f?.text, 'Plan: within 1.0 km of Kestrel Bridge, for "Kestrel Bridge" (a spot passed on the road)');
  assert.equal(f?.at, undefined); // a fix of now: never late
  // Outside the circle.
  assert.equal(PLAN.check(near, here(off(KESTREL, 0, 1100), at('09:18')), {}), null);
  // A catch-up's first look sees where they were when annai went away: never the circle of a spot behind them.
  assert.equal(PLAN.check(near, here(inside, at('09:18'), { past: true, newFix: false }), {}), null);
  // A fix inside the circle with an accuracy of 201 m: not accurate enough (arrived's gate, max(radius, 200), would let 1 km through); 200 m is.
  const fix = (/** @type {number} */ accuracy) => moment({ now: at('09:18'), fix: { ...inside, accuracy, at: at('09:18'), speed: null, heading: null, source: 'gps' }, newFix: true });
  assert.equal(PLAN.check(near, fix(201), {}), null);
  assert.equal(PLAN.check(near, fix(900), {}), null);
  assert.ok(PLAN.check(near, fix(200), {}));
  // The window: from WINDOW_MIN before its start until WINDOW_MIN after.
  assert.equal(WINDOW_MIN, 180);
  assert.equal(PLAN.check(near, here(inside, at('06:19')), {}), null);
  assert.ok(PLAN.check(near, here(inside, at('06:20')), {}));
  assert.ok(PLAN.check(near, here(inside, at('12:20')), {}));
  assert.equal(PLAN.check(near, here(inside, at('12:21')), {}), null);
  // No time to look at: it fires on a fix, and the clock looks every minute while live.
  assert.equal(PLAN.next?.(near, here(inside, at('09:00')), {}), null);
});

test('start fires from its item\'s start until WINDOW_MIN after, and returns its time, so a catch-up can tell it is late (plan ahead, §4)', () => {
  const start = pw('plan:sunset:start').when;
  assert.equal(PLAN.next?.(start, moment({ now: at('12:00') }), {}), at('17:10'));
  assert.equal(PLAN.check(start, moment({ now: at('17:09:59') }), {}), null);
  assert.deepEqual(PLAN.check(start, moment({ now: at('17:10') }), {}), { text: 'Plan: "Sunset" (can\'t be moved) starts at 17:10', at: at('17:10') });
  assert.ok(PLAN.check(start, moment({ now: at('20:10') }), {}));
  assert.equal(PLAN.check(start, moment({ now: at('20:10:01') }), {}), null);
  // With no GPS it still fires: it needs no fix.
  assert.ok(PLAN.check(start, moment({ now: at('17:11'), live: false }), {}));
});

test("an item's details stop promising a piece when live mode would no longer say it: the item's end, 3 hours after a start with none, a stay's check-out, a time found 2 minutes late (\"annai says it by itself\" stayed)", () => {
  const piece = 'The inn was a cannery once.';
  const start = { at: iso('12:00'), tz: LA };
  const place = { name: 'Harbor', ...BIXBY };
  const inn = { kind: 'lodging', title: 'Inn', start, end: { at: iso('20:00'), tz: LA } };
  for (const [what, item, last] of /** @type {[string, any, string][]} */ ([
    ['its end', { end: { at: iso('13:15'), tz: LA }, place }, '13:15'], ['no end', { place }, '15:00'], ['a spot', { kind: 'spot', place }, '15:00'],
    ['a stay, until its check-out', { kind: 'lodging', booking: '/trip/bookings/inn.json', place }, '20:00'], ['a time', {}, '12:02'],
  ])) {
    const w = /** @type {any} */ (planWatches([{ path: '/plan/x.json', item: { title: 'X', fixed: true, start, piece, ...item } }], new Map([['/bookings/inn.json', inn]]), { fallbackTz: LA }).find((x) => x.prepared));
    /** Whether live mode says it to one who has stood there for 5 minutes. @param {number} now */
    const says = (now) => {
      const f = PLAN.check(w.when, here(BIXBY, now, { stop: { ...BIXBY, since: now - 300_000 } }), {});
      return Boolean(f) && !(f?.at !== undefined && now - f.at >= LATE_MS); // live.js #firedOf: found late, it isn't said
    };
    for (let now = at('12:00'); now <= at('21:00'); now += 30_000) assert.equal(pieceGone(w.when, now), !says(now), `${what}, ${new Date(now).toISOString()}`);
    assert.deepEqual([at(last) - 30_000, at(last) + 30_000].map((now) => pieceGone(w.when, now)), [false, true], what);
  }
});

test("an arrival with a piece says the item's notes after it, as the arrival said them, with no place or title before (plan ahead, §4)", () => {
  const booked = file('inn', { title: 'Harbor Test Inn', fixed: true, start: { at: iso('16:00'), tz: LA }, place: { name: 'Harbor Test Inn', ...BIXBY }, notes: 'Booked under Kim, room 12. Park behind the building.', piece: 'The inn was a cannery once.' });
  const [arrived] = planWatches(/** @type {any} */ ([booked]), new Map(), { fallbackTz: LA }).filter((w) => w.id === 'plan:inn:arrived');
  assert.equal(arrived.fallback, 'The inn was a cannery once. Booked under Kim, room 12. Park behind the building.');
  assert.deepEqual(arrived.prepared, { path: '/trip/plan/inn.json', title: 'Harbor Test Inn' });
  assert.equal(arrived.say, undefined);
  // Without notes it is the piece alone, as before; a piece that ends with no full stop is ended before the notes.
  const bare = planWatches(/** @type {any} */ ([{ ...booked, item: { ...booked.item, notes: undefined } }]), new Map(), { fallbackTz: LA }).find((w) => w.id === 'plan:inn:arrived');
  assert.equal(bare?.fallback, 'The inn was a cannery once.');
  const open = planWatches(/** @type {any} */ ([{ ...booked, item: { ...booked.item, piece: 'Look for the old cannery sign' } }]), new Map(), { fallbackTz: LA }).find((w) => w.id === 'plan:inn:arrived');
  assert.equal(open?.fallback, 'Look for the old cannery sign. Booked under Kim, room 12. Park behind the building.');
  // No piece: the arrival is annai's own words, as ever.
  const plain = planWatches(/** @type {any} */ ([{ ...booked, item: { ...booked.item, piece: undefined } }]), new Map(), { fallbackTz: LA }).find((w) => w.id === 'plan:inn:arrived');
  assert.equal(plain?.fallback, 'Harbor Test Inn: Harbor Test Inn. Booked under Kim, room 12. Park behind the building.');
});

test("a fixed flight with no place and a piece keeps its leave beside the piece's start and its coming-up; a spot with no place but a piece gets start alone (plan ahead, §4)", () => {
  const flight = file('home', { title: 'Flight home', kind: 'flight', fixed: true, start: { at: iso('16:00'), tz: LA }, piece: 'A last look at the coast before you go.' });
  const ws = planWatches(/** @type {any} */ ([flight]), new Map(), { fallbackTz: LA });
  assert.deepEqual(ws.map((w) => w.id), ['plan:home:leave', 'plan:home:start', 'plan:home:coming-up']);
  const leave = /** @type {any} */ (ws[0]);
  assert.equal(leave.when.by, at('14:00')); // two hours before it departs, as without a piece
  assert.equal(leave.prepared, undefined);
  assert.equal(/** @type {any} */ (ws[1]).fallback, 'A last look at the coast before you go.');
  // A spot with no coordinates is said by the clock at its guessed time: start, and nothing else (it is no stop).
  const bare = planWatches(/** @type {any} */ ([file('mist', { title: 'Mist Hollow', kind: 'spot', start: { at: iso('10:10'), tz: LA }, piece: 'The mist pools in the hollow below the road.' })]), new Map(), { fallbackTz: LA });
  assert.deepEqual(bare.map((w) => w.id), ['plan:mist:start']);
  assert.deepEqual(/** @type {any} */ (bare[0]).prepared, { path: '/trip/plan/mist.json', title: 'Mist Hollow' });
  // No piece: nothing at all for it.
  assert.deepEqual(planWatches(/** @type {any} */ ([file('mist', { title: 'Mist Hollow', kind: 'spot', start: { at: iso('10:10'), tz: LA } })]), new Map(), { fallbackTz: LA }), []);
});

test("planned() is false for a prepared piece's reminder and true for the plan's others: the card, the voice and the line read her piece as a model's words (plan ahead, §5)", () => {
  assert.equal(planned({ watch: 'plan:kestrel:near', prepared: { path: '/trip/plan/kestrel.json', title: 'Kestrel Bridge' } }), false);
  assert.equal(planned({ watch: 'plan:diner:arrived' }), true);
  assert.equal(planned({ watch: 'plan:inn:leave', plan: /** @type {any} */ ({ event: 'leave' }) }), true);
  // Plain words: a link by its name, no marks.
  assert.equal(plainReminder({ watch: 'plan:kestrel:near', text: 'Look **left**: [the gorge](https://example.org/gorge).', prepared: { path: '/trip/plan/kestrel.json', title: 'Kestrel Bridge' } }), 'Look left: the gorge.');
});

// ---- Plan ahead, part 2: an item's end (docs/superpowers/specs/2026-11-30-plan-ahead-2-moments-design.md, §2, §3). A made-up day: lunch at
// Cliffside Diner 12:00–13:00, then Gull Point, flexible, at 14:30, 14.2 km on: about 24 min by car, so to leave by 14:06.

const CLIFF = off(MONTEREY, 0, -40_000);
const GULLP = off(CLIFF, 0, -14_200);
const LUNCH = file('lunch', { title: 'Lunch at Cliffside Diner', kind: 'meal', fixed: true, start: { at: iso('12:00'), tz: LA }, end: { at: iso('13:00'), tz: LA }, place: { name: 'Cliffside Diner', ...CLIFF } });
const GULLI = file('gull', { title: 'Gull Point', start: { at: iso('14:30'), tz: LA }, end: { at: iso('15:00'), tz: LA }, place: { name: 'Gull Point', ...GULLP } });
/** An item's end watch in a plan. @param {any[]} items @param {string} [id] */
const endOf = (items, id = 'lunch', bookings = new Map()) => /** @type {any} */ (planWatches(/** @type {any} */ (items), bookings, { fallbackTz: LA }).find((w) => w.id === `plan:${id}:ended`));
/** Its arrival was made. @param {string} [id] */
const came = (id = 'lunch') => (/** @type {string} */ x) => x === `plan:${id}:arrived`;
/** The end's firing with the traveller at p at hhmm, no arrival made (the end reads none: U245). @param {any[]} items @param {{ lat: number, lng: number }} p @param {string} hhmm @param {Record<string, any>} [o] */
const endAt = (items, p, hhmm, o = {}) => PLAN.check(endOf(items, o.id, o.bookings).when, here(p, at(hhmm, o.day), o), {});

test("an item with a place and an end gets its end, marked when it has a piece; none with no end, no place or a place with no lat and lng, for a spot, a flight, train, ferry, bus or coach, all day, or untimed; its next is of linger's one list, the Itinerary's rows (plan ahead, part 2, §2.1, §2.2)", () => {
  const items = [
    LUNCH, GULLI,
    file('walk', { title: 'Harbor walk', start: { at: iso('16:00'), tz: LA }, place: { name: 'Harbor', ...MCWAY } }),
    file('call', { title: 'Call home', fixed: true, start: { at: iso('17:00'), tz: LA }, end: { at: iso('17:30'), tz: LA } }),
    file('view', { title: 'Seal view', kind: 'spot', start: { at: iso('14:10'), tz: LA }, end: { at: iso('14:15'), tz: LA }, place: { name: 'Seal view', ...off(CLIFF, 0, -7000) }, piece: 'Seals below.' }),
    file('flight', { title: 'Flight home', kind: 'flight', fixed: true, start: { at: iso('20:00'), tz: LA }, end: { at: iso('21:30'), tz: LA }, place: { name: 'Test Field', ...HEARST } }),
    file('train', { title: 'Coast train', kind: 'rail', fixed: true, start: { at: iso('18:00'), tz: LA }, end: { at: iso('19:00'), tz: LA }, place: { name: 'Station', ...CAMBRIA } }),
    file('ferry', { title: 'Harbor ferry', kind: 'ferry', fixed: true, start: { at: iso('21:00'), tz: LA }, end: { at: iso('21:40'), tz: LA }, place: { name: 'Ferry dock', ...BIXBY } }),
    file('bus', { title: 'Night bus', kind: 'bus', fixed: true, start: { at: iso('21:50'), tz: LA }, end: { at: iso('22:30'), tz: LA }, place: { name: 'Bus stop', ...RIVER_INN } }),
    file('coach', { title: 'Late coach', kind: 'coach', fixed: true, start: { at: iso('22:40'), tz: LA }, end: { at: iso('23:20'), tz: LA }, place: { name: 'Coach bay', ...NEPENTHE } }),
    file('fair', { title: 'Harbor fair', kind: 'all-day', start: { at: iso('00:00'), tz: LA }, end: { at: iso('23:00'), tz: LA }, place: { name: 'Fairground', ...BIXBY } }),
    file('someday', { title: 'Someday', place: { name: 'Somewhere', ...RIVER_INN } }),
    file('tea', { title: 'Tea at Hollow Creek', start: { at: iso('16:30'), tz: LA }, end: { at: iso('17:00'), tz: LA }, place: { name: 'Hollow Creek', ...NEPENTHE }, piece: 'The scones are the thing here.' }),
  ];
  const ws = planWatches(/** @type {any} */ (items), new Map(), { fallbackTz: LA });
  assert.deepEqual(ws.filter((w) => w.id.endsWith(':ended')).map((w) => w.id), ['plan:lunch:ended', 'plan:gull:ended', 'plan:tea:ended']);
  const lunch = /** @type {any} */ (ws.find((w) => w.id === 'plan:lunch:ended'));
  assert.equal(lunch.when.event, 'ended');
  assert.equal(lunch.when.end, at('13:00'));
  assert.equal(lunch.when.radius, 300); // arrived's circle
  assert.equal(lunch.when.piece, undefined);
  assert.equal(lunch.repeat, false);
  assert.equal(lunch.prepared, undefined); // never a piece's: annai's line is made from the plan's data (planWords), never said as written
  assert.equal(/** @type {any} */ (ws.find((w) => w.id === 'plan:tea:ended')).when.piece, true);
  // Its words are the check's own; the watch's are what watch_list shows.
  assert.equal(lunch.fallback, 'Lunch at Cliffside Diner: its planned time is over.');
  assert.deepEqual(lunch.say, { event: 'ended', title: 'Lunch at Cliffside Diner' });
  assert.equal(PLAN.describe(lunch.when), 'at the end of "Lunch at Cliffside Diner" at 13:00, while there');
  assert.equal(PLAN.next?.(lunch.when, moment({ now: at('12:10') }), {}), at('13:00'));
  // One list, the Itinerary's rows: every timed one but a spot's, in start order, with what an end's next needs.
  const linger = /** @type {any} */ (ws.find((w) => w.id === 'plan:linger')).when;
  assert.deepEqual(lunch.when.next, linger.upcoming[1]);
  const stops = linger.upcoming.map((/** @type {any} */ u) => u.title);
  assert.deepEqual(stops, ['Lunch at Cliffside Diner', 'Gull Point', 'Harbor walk', 'Tea at Hollow Creek', 'Call home', 'Coast train', 'Flight home', 'Harbor ferry', 'Night bus', 'Late coach']);
  // A stop's fields are the ones an end's next is worked from: no more (an item's id and its words are nobody's here).
  assert.deepEqual(linger.upcoming[1], { title: 'Gull Point', at: at('14:30'), tz: LA, by: at('14:30'), fixed: false, stay: false, ride: false, unsure: false, place: { name: 'Gull Point', ...GULLP }, radius: 300 });
  const flight = linger.upcoming[stops.indexOf('Flight home')];
  assert.deepEqual([flight.by, flight.radius, flight.fixed], [at('18:00'), 2000, true]); // a flight's time to be there is 2 h before it
  assert.equal(linger.upcoming[stops.indexOf('Call home')].place, null);
  // A place with a name only (no lat and lng) gets no end either, as the skills say (the review's skills-1 F-A).
  const ends = (/** @type {any} */ place) => planWatches(/** @type {any} */ ([file('inn', { title: 'Dinner at Cove Inn', start: { at: iso('18:30'), tz: LA }, end: { at: iso('20:00'), tz: LA }, place })]), new Map(), { fallbackTz: LA }).filter((w) => w.id.endsWith(':ended')).map((w) => w.id);
  assert.deepEqual([ends({ name: 'Cove Inn' }), ends({ name: 'Cove Inn', ...BIXBY })], [[], ['plan:inn:ended']]);
});

test("an end fires on a GPS fix of now inside its place (not a place picked on Driving's 'Where are you?', nor the fix from before annai went away), from its end until an hour after it, with its arrival made or not (U195): not outside, not on a catch-up's first look, not with a fix less accurate than arrived's gate, not with no fix (plan ahead, part 2, §2.1)", () => {
  const w = endOf([LUNCH, GULLI]).when;
  const fired = came();
  assert.equal(ENDED_FOR_MIN, 60);
  assert.equal(PLAN.check(w, here(CLIFF, at('12:59'), { fired }), {}), null);
  assert.ok(PLAN.check(w, here(CLIFF, at('13:00'), { fired }), {}));
  // Found at 13:04, its `at` is still its end, so a catch-up can tell it is late.
  assert.equal(PLAN.check(w, here(CLIFF, at('13:04'), { fired }), {})?.at, at('13:00'));
  assert.ok(PLAN.check(w, here(CLIFF, at('14:00'), { fired }), {}));
  assert.equal(PLAN.check(w, here(CLIFF, at('14:00:01'), { fired }), {}), null);
  // Its arrival never made (they came after 13:00, or annai was away when they came): annai's line all the same once they are there (U195), and her
  // add-on with it as with the arrival (U245; its own test below).
  assert.ok(PLAN.check(w, here(CLIFF, at('13:10')), {}));
  // Still there is a condition: a fix outside the circle makes none (they have moved on); inside its 300 m, it does.
  assert.equal(PLAN.check(w, here(off(CLIFF, 0, -400), at('13:04'), { fired }), {}), null);
  assert.ok(PLAN.check(w, here(off(CLIFF, 0, -250), at('13:04'), { fired }), {}));
  // A catch-up's first look sees where they were, not where they are.
  assert.equal(PLAN.check(w, moment({ now: at('13:04'), past: true, fix: here(CLIFF, at('12:40')).fix, fired }), {}), null);
  // arrived's accuracy gate, max(300, 200): a fix on the place with an accuracy of 400 m doesn't make it.
  const fuzzy = (/** @type {number} */ accuracy) => moment({ now: at('13:04'), fix: { ...CLIFF, accuracy, at: at('13:04'), speed: null, heading: null, source: 'gps' }, newFix: true, fired });
  assert.equal(PLAN.check(w, fuzzy(400), {}), null);
  assert.ok(PLAN.check(w, fuzzy(300), {}));
  // No fix (GPS off, waiting, or stale): no moment.
  assert.equal(PLAN.check(w, moment({ now: at('13:04'), fired }), {}), null);
  // A catch-up's look before its first fix: the fix it sees is the one from before annai went away (12:57, inside), where they were, not where they
  // are; the first fix after it says where they are (the end-to-end test found the first shape: back 2 km away, the end said "still there").
  const before = here(CLIFF, at('12:57')).fix;
  const gap = { since: at('12:57:30'), from: before };
  assert.equal(PLAN.check(w, moment({ now: at('13:04'), fix: before, gap, fired }), {}), null);
  assert.ok(PLAN.check(w, here(CLIFF, at('13:04:05'), { gap, fired }), {}));
  // A place picked on Driving's "Where are you?" (a manual fix) is no GPS: no end from it, wherever they are; the Simulate screen's track is a fix like GPS's.
  const picked = (/** @type {string} */ source) => moment({ now: at('13:04'), fix: { ...CLIFF, accuracy: 50, at: at('13:04'), speed: null, heading: null, source: /** @type {any} */ (source) }, newFix: true, fired });
  assert.equal(PLAN.check(w, picked('manual'), {}), null);
  assert.ok(PLAN.check(w, picked('gps'), {}));
  assert.ok(PLAN.check(w, picked('sim'), {}));
});

test("an end's words: what is next, how far from where they are, when to leave (\"Leave by\" and her \"in N min\" only while that time is still ahead, one boolean for both, to the second), and from 45 min the free time; its English for Shiori (which says annai has told them its line, so she only adds), annai's English fallback and the user's line say the same (plan ahead, part 2, §2.2, §3.2, §3.4)", () => {
  const items = [LUNCH, GULLI];
  assert.equal(FREE_MIN, 45);
  const f = endAt(items, CLIFF, '13:04');
  assert.equal(f?.text, 'Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is there; next on the plan: "Gull Point" (14:30), 14.2 km away in a straight line, about 24 min by car, to leave by 14:06: about 62 min free before then. annai itself has told them what is next and when: don\'t say it again unless they ask. The on-the-day skill says what you may add');
  assert.equal(f?.fallback, 'Lunch at Cliffside Diner: its planned time is over. Next on the plan: Gull Point at 14:30. About 24 min by car. Leave by 14:06.');
  assert.deepEqual(f?.say, { event: 'ended', title: 'Lunch at Cliffside Diner', next: { title: 'Gull Point', at: at('14:30'), tz: LA }, minutes: 24, mode: 'drive', leave: at('14:06') });
  assert.equal(planWords(/** @type {any} */ (f?.say)), 'Lunch at Cliffside Diner: its planned time is over. Next on the itinerary: Gull Point at 14:30. About 24 min by car. Leave by 14:06.');
  // The trip counts from the fix of now: 200 m nearer the point, 14.0 km.
  assert.match(String(endAt(items, off(CLIFF, 0, -200), '13:04')?.text), /"Gull Point" \(14:30\), 14\.0 km away in a straight line/);
  // "Free" from 45 minutes to the time to leave; under it, when to leave and in how long.
  assert.match(String(endAt(items, CLIFF, '13:21')?.text), /, to leave by 14:06: about 45 min free before then\. /);
  assert.match(String(endAt(items, CLIFF, '13:22')?.text), /, to leave by 14:06, in 44 min\. /);
  // A next that starts at the end, a flexible one: its time to leave has passed, so annai's line has no "Leave by" (her wake says "that time has passed").
  const soon = [LUNCH, { ...GULLI, item: { ...GULLI.item, start: { at: iso('13:00'), tz: LA }, end: { at: iso('13:30'), tz: LA } } }];
  const passed = endAt(soon, CLIFF, '13:04');
  assert.match(String(passed?.text), /next on the plan: "Gull Point" \(13:00\), 14\.2 km away in a straight line, about 24 min by car, to leave by 12:36: that time has passed\. /);
  assert.equal(passed?.fallback, 'Lunch at Cliffside Diner: its planned time is over. Next on the plan: Gull Point at 13:00. About 24 min by car.');
  assert.equal(/** @type {any} */ (passed?.say).leave, undefined);
  assert.equal(planWords(/** @type {any} */ (passed?.say)), 'Lunch at Cliffside Diner: its planned time is over. Next on the itinerary: Gull Point at 13:00. About 24 min by car.');
  // Its time to leave still ahead, to the minute: "Leave by" while it is ahead, none at it (13:30 less 24 min is 13:06).
  const near = [LUNCH, { ...GULLI, item: { ...GULLI.item, start: { at: iso('13:30'), tz: LA }, end: { at: iso('14:00'), tz: LA } } }];
  assert.match(String(endAt(near, CLIFF, '13:04')?.fallback), / Leave by 13:06\.$/);
  assert.match(String(endAt(near, CLIFF, '13:05')?.fallback), / Leave by 13:06\.$/);
  assert.doesNotMatch(String(endAt(near, CLIFF, '13:06')?.fallback), /Leave by/);
  // In the last 30 s before it the words and annai's line agree (one boolean, `ahead`): "in 1 min" and "Leave by", where the words said "that time has passed" (13:05:31).
  const last = endAt(near, CLIFF, '13:05:31');
  assert.match(String(last?.text), /, to leave by 13:06, in 1 min\. /);
  assert.match(String(last?.fallback), / Leave by 13:06\.$/);
  assert.equal(/** @type {any} */ (last?.say).leave, at('13:06'));
  // And at 13:06 itself both say it has passed.
  assert.match(String(endAt(near, CLIFF, '13:06')?.text), /, to leave by 13:06: that time has passed\. /);
  // The next is the first stop at or after the end, not the next by start: a stop that began before the end (a walk 12:30) isn't it.
  const overlap = [LUNCH, file('walk', { title: 'Harbor walk', start: { at: iso('12:30'), tz: LA }, place: { name: 'Harbor', ...MCWAY } }), GULLI];
  assert.match(String(endAt(overlap, CLIFF, '13:04')?.text), /next on the plan: "Gull Point" \(14:30\)/);
});

test("the end speaks beside the next item's own reminder (the quiet before a fixed next went: its reason, two model wakes 15 min apart, ended when every end became annai's own line): a fixed next takes a flexible next's words, \"about N min free\" until 45 min before its time to leave, then \"in N min\" (its leave reminder comes at 15), then \"that time has passed\"; a fixed next with no place beside its \"In 15 min\", and \"it has begun\"; a stay, and a fixed next at the place they are at, as before (plan ahead, part 2, §2.2, §2.3)", () => {
  const fixed = [LUNCH, { ...GULLI, item: { ...GULLI.item, fixed: true } }];
  assert.equal(LEAVE_LEAD_MIN, 15);
  // Leave by 14:06: its leave reminder comes at 13:51, and the end, from 13:00 to 14:00, says what is next all the same: its free time until 13:21, then in N min.
  assert.match(String(endAt(fixed, CLIFF, '13:04')?.text), /"Gull Point" \(can't be moved, 14:30\), 14\.2 km away in a straight line, about 24 min by car, to leave by 14:06: about 62 min free before then\. /);
  assert.match(String(endAt(fixed, CLIFF, '13:50')?.text), /"Gull Point" \(can't be moved, 14:30\), 14\.2 km away in a straight line, about 24 min by car, to leave by 14:06, in 16 min\. /);
  const leave = endAt(fixed, CLIFF, '13:51');
  assert.match(String(leave?.text), /"Gull Point" \(can't be moved, 14:30\), 14\.2 km away in a straight line, about 24 min by car, to leave by 14:06, in 15 min\. /, 'at 15 min exactly, beside its leave reminder');
  assert.equal(leave?.fallback, 'Lunch at Cliffside Diner: its planned time is over. Next on the plan: Gull Point at 14:30. About 24 min by car. Leave by 14:06.');
  assert.equal(leave?.spare, false, 'under 45 min: no add-on');
  assert.match(String(endAt(fixed, CLIFF, '14:00')?.text), /, to leave by 14:06, in 6 min\. /);
  // A flexible next's words, but for "can't be moved".
  const flexible = endAt([LUNCH, GULLI], CLIFF, '13:52');
  assert.deepEqual([endAt(fixed, CLIFF, '13:52')?.fallback, endAt(fixed, CLIFF, '13:52')?.say], [flexible?.fallback, flexible?.say]);
  assert.equal(String(endAt(fixed, CLIFF, '13:52')?.text).replace("can't be moved, ", ''), flexible?.text);
  // A fixed next whose time to leave has passed (a tour at 13:30: to leave by 13:06): "that time has passed", and no "Leave by" in annai's line.
  const tour = [LUNCH, { ...GULLI, item: { ...GULLI.item, fixed: true, start: { at: iso('13:30'), tz: LA }, end: { at: iso('14:00'), tz: LA } } }];
  const late = endAt(tour, CLIFF, '13:10');
  assert.match(String(late?.text), /"Gull Point" \(can't be moved, 13:30\), 14\.2 km away in a straight line, about 24 min by car, to leave by 13:06: that time has passed\. /);
  assert.equal(late?.fallback, 'Lunch at Cliffside Diner: its planned time is over. Next on the plan: Gull Point at 13:30. About 24 min by car.');
  // A stay gets no leave reminder: the end speaks for it.
  const inn = file('inn', { title: 'Check in: Gull Inn', kind: 'lodging', fixed: true, start: { at: iso('14:30'), tz: LA }, place: { name: 'Gull Inn', ...GULLP } });
  assert.ok(endAt([LUNCH, inn], CLIFF, '13:55'));
  // A fixed next with no place: no trip, so its time is the time to leave; its "In 15 min" comes at 13:55, and the end says it beside that; once it has begun, so.
  const call = file('call', { title: 'Call home', fixed: true, start: { at: iso('14:10'), tz: LA } });
  assert.match(String(endAt([LUNCH, call], CLIFF, '13:04')?.text), /next on the plan: "Call home" \(can't be moved, 14:10\): about 66 min free before it\. /);
  assert.match(String(endAt([LUNCH, call], CLIFF, '13:50')?.text), /next on the plan: "Call home" \(can't be moved, 14:10\), in 20 min\. /);
  assert.match(String(endAt([LUNCH, call], CLIFF, '13:55')?.text), /next on the plan: "Call home" \(can't be moved, 14:10\), in 15 min\. /, 'at 15 min exactly, beside its "In 15 min"');
  const begun = file('call', { title: 'Call home', fixed: true, start: { at: iso('13:10'), tz: LA } });
  assert.match(String(endAt([LUNCH, begun], CLIFF, '13:15')?.text), /next on the plan: "Call home" \(can't be moved, 13:10\): it has begun\. /);
  // A fixed next at the place they are at has neither reminder (no trip to leave for; it has a place, so no "In 15 min"): the end speaks, as before.
  const spa = file('spa', { title: 'Spa at the diner', fixed: true, start: { at: iso('13:10'), tz: LA }, place: { name: 'Cliffside Diner', ...CLIFF } });
  assert.match(String(endAt([LUNCH, spa], CLIFF, '13:00')?.text), /next on the plan: "Spa at the diner" \(can't be moved, 13:10\), in 10 min\. /);
});

test("no trip is counted to a next with no place, one a flight away or one where they already are: no time to leave, the next item's time says it (plan ahead, part 2, §2.2)", () => {
  const nowhere = file('tour', { title: 'Boat tour', start: { at: iso('14:30'), tz: LA } });
  const f = endAt([LUNCH, nowhere], CLIFF, '13:04');
  assert.match(String(f?.text), /next on the plan: "Boat tour" \(14:30\): about 86 min free before it\. annai itself has told them/);
  assert.equal(f?.fallback, 'Lunch at Cliffside Diner: its planned time is over. Next on the plan: Boat tour at 14:30.');
  assert.deepEqual(f?.say, { event: 'ended', title: 'Lunch at Cliffside Diner', next: { title: 'Boat tour', at: at('14:30'), tz: LA } });
  assert.equal(planWords(/** @type {any} */ (f?.say)), 'Lunch at Cliffside Diner: its planned time is over. Next on the itinerary: Boat tour at 14:30.');
  // A flexible next with no place that has begun.
  assert.match(String(endAt([LUNCH, { ...nowhere, item: { ...nowhere.item, start: { at: iso('13:00'), tz: LA } } }], CLIFF, '13:04')?.text), /"Boat tour" \(13:00\): it has begun\. /);
  // A next 3300 km away the same day: a flight away, no drive to count.
  const far = file('far', { title: 'Museum', start: { at: iso('16:00'), tz: LA }, place: { name: 'Museum', ...FAR } });
  assert.match(String(endAt([LUNCH, far], CLIFF, '13:04')?.text), /next on the plan: "Museum" \(16:00\): about 176 min free before it\. /);
  // A next at the same place (within its circle): they are there already.
  const pie = file('pie', { title: 'Pie at the diner', start: { at: iso('13:30'), tz: LA }, place: { name: 'Cliffside Diner', ...CLIFF } });
  assert.match(String(endAt([LUNCH, pie], CLIFF, '13:04')?.text), /next on the plan: "Pie at the diner" \(13:30\), in 26 min\. /);
  // On foot to a next 1 km away: the leave reminder's own words.
  const shop = file('shop', { title: 'Book shop', start: { at: iso('14:00'), tz: LA }, place: { name: 'Book shop', ...off(CLIFF, 0, -1000) } });
  const walk = endAt([LUNCH, shop], CLIFF, '13:04');
  assert.match(String(walk?.text), /, 1\.0 km away in a straight line, about 18 min on foot, to leave by 13:42, in 38 min\. /);
  assert.equal(planWords(/** @type {any} */ (walk?.say)), 'Lunch at Cliffside Diner: its planned time is over. Next on the itinerary: Book shop at 14:00. About 18 min on foot. Leave by 13:42.');
});

test("a next stay is said by its time as a check-in or a check-out, never a time to leave; a stay with its own end, at check-out, names the next morning's item, not the dinner it overlapped (plan ahead, part 2, §2.2)", () => {
  const inn = file('inn', { title: 'Check in: Gull Inn', kind: 'lodging', fixed: true, start: { at: iso('15:00'), tz: LA }, place: { name: 'Gull Inn', ...GULLP } });
  const f = endAt([LUNCH, inn], CLIFF, '13:04');
  assert.match(String(f?.text), /next on the plan: "Check in: Gull Inn" \(a stay's check-in or check-out, 15:00: annai counts no time to leave for it\), 14\.2 km away in a straight line, about 24 min by car: about 92 min before then, counting the trip\. /);
  assert.doesNotMatch(String(f?.text), /leave by/);
  assert.equal(f?.fallback, 'Lunch at Cliffside Diner: its planned time is over. Next on the plan: Check in: Gull Inn at 15:00. About 24 min by car.');
  assert.equal(/** @type {any} */ (f?.say).leave, undefined);
  assert.equal(planWords(/** @type {any} */ (f?.say)), 'Lunch at Cliffside Diner: its planned time is over. Next on the itinerary: Check in: Gull Inn at 15:00. About 24 min by car.');
  // Under 45 min to spare: no time words, the check-in's time says it.
  assert.match(String(endAt([LUNCH, inn], CLIFF, '14:00')?.text), /annai counts no time to leave for it\), 14\.2 km away in a straight line, about 24 min by car\. annai itself has told them/);
  // A stay from 15:00 on the 27th to 11:00 on the 28th, a dinner on the 27th inside it, and a walk at 11:30 on the 28th: at check-out the next is the walk.
  const stay = file('stay', { title: 'Gull Inn', kind: 'lodging', fixed: true, start: { at: iso('15:00'), tz: LA }, end: { at: iso('11:00', '2026-11-28'), tz: LA }, place: { name: 'Gull Inn', ...GULLP } });
  const dinner = file('dinner', { title: 'Dinner at the pier', fixed: true, start: { at: iso('19:00'), tz: LA }, end: { at: iso('20:30'), tz: LA }, place: { name: 'Pier', ...off(GULLP, 0, -3000) } });
  const walkItem = file('walk', { title: 'Cliff walk', start: { at: iso('11:30', '2026-11-28'), tz: LA }, place: { name: 'Cliff path', ...off(GULLP, 0, -3000) } });
  const out = endAt([stay, dinner, walkItem], GULLP, '11:05', { id: 'stay', day: '2026-11-28' });
  assert.match(String(out?.text), /^Plan: the planned time of "Gull Inn" \(Fri 2026-11-27 15:00 \(GMT-8\) to Sat 2026-11-28 11:00 \(GMT-8\)\) is over, and the user is there; next on the plan: "Cliff walk" \(11:30\), 3\.0 km away/);
});

test("a next taxi, shuttle or bus is said with how far its place is and never when to leave for it: it may come for them", () => {
  for (const kind of ['car', 'bus']) {
    const f = endAt([LUNCH, file('taxi', { title: 'Taxi to the pier', kind, fixed: true, start: { at: iso('14:30'), tz: LA }, place: { name: 'Gull Point', ...GULLP } })], CLIFF, '13:04');
    assert.equal(planWords(/** @type {any} */ (f?.say)), 'Lunch at Cliffside Diner: its planned time is over. Next on the itinerary: Taxi to the pier at 14:30. About 24 min by car.', kind);
    assert.equal(f?.fallback, 'Lunch at Cliffside Diner: its planned time is over. Next on the plan: Taxi to the pier at 14:30. About 24 min by car.', kind);
    assert.match(String(f?.text), /next on the plan: "Taxi to the pier" \(can't be moved, 14:30, it may come for them: annai counts no time to leave for it\), 14\.2 km away in a straight line, about 24 min by car: about 62 min before then, counting the trip\. /, kind);
  }
  // A coach is a scheduled ride: its leave is counted, as a train's.
  assert.match(String(endAt([LUNCH, file('taxi', { title: 'Coach', kind: 'coach', fixed: true, start: { at: iso('14:30'), tz: LA }, place: { name: 'Gull Point', ...GULLP } })], CLIFF, '13:04')?.fallback), /Leave by 14:06\.$/);
  // With no place there is no trip to count, so it is said as any item: the free time before it.
  assert.match(String(endAt([LUNCH, file('taxi', { title: 'Taxi', kind: 'car', fixed: true, start: { at: iso('14:30'), tz: LA } })], CLIFF, '13:04')?.text), /next on the plan: "Taxi" \(can't be moved, 14:30\): about 86 min free before it\. /);
});

test("a next that is a check-out is told as a check-in or a check-out, not which, with no time to leave and no \"before check-in\" (plan ahead, part 2, §2.2)", () => {
  // Breakfast at the inn 08:00–09:00, then "Check out: Seaside Inn" at 11:00: kind lodging, the plan-a-trip skill's word for a check-out too.
  const breakfast = file('breakfast', { title: 'Breakfast at the inn', start: { at: iso('08:00'), tz: LA }, end: { at: iso('09:00'), tz: LA }, place: { name: 'Seaside Inn', ...GULLP } });
  const out = file('out', { title: 'Check out: Seaside Inn', kind: 'lodging', fixed: true, start: { at: iso('11:00'), tz: LA }, place: { name: 'Seaside Inn', ...GULLP } });
  const there = endAt([breakfast, out], GULLP, '09:02', { id: 'breakfast', fired: came('breakfast') });
  assert.match(String(there?.text), /next on the plan: "Check out: Seaside Inn" \(a stay's check-in or check-out, 11:00: annai counts no time to leave for it\): about 118 min before then\. annai itself has told them/);
  assert.doesNotMatch(String(there?.text), /earliest time to arrive|before check-in|check-in from|leave by/);
  // From a café 14.2 km away the trip is counted, and said so.
  const cafe = file('cafe', { title: 'Coffee at the cafe', start: { at: iso('08:00'), tz: LA }, end: { at: iso('09:00'), tz: LA }, place: { name: 'Cafe', ...CLIFF } });
  assert.match(String(endAt([cafe, out], CLIFF, '09:02', { id: 'cafe', fired: came('cafe') })?.text), /\(a stay's check-in or check-out, 11:00: annai counts no time to leave for it\), 14\.2 km away in a straight line, about 24 min by car: about 94 min before then, counting the trip\. /);
});

test("a next flight: her wake gives the airport's two hours (\"to be there by\", as the leave reminder's does) and counts its free time and minutes to the time to leave with a trip, else to that time (plan ahead, part 2, §2.2)", () => {
  const airport = { name: 'Test Field', ...off(CLIFF, 0, -30_000) };
  const flight = (/** @type {string} */ at, /** @type {any} */ o = {}) => file('flight', { title: 'Flight home', kind: 'flight', fixed: true, start: { at: iso(at), tz: LA }, ...o });
  // With a trip: 46 min by car; a flight at 18:00 means being there by 16:00, so to leave by 15:14.
  const far = endAt([LUNCH, flight('18:00', { place: airport })], CLIFF, '13:04');
  assert.match(String(far?.text), /next on the plan: "Flight home" \(can't be moved, 18:00\), 30\.0 km away in a straight line, about 46 min by car, to be there by 16:00, to leave by 15:14: about 130 min free before then\. /);
  // With no place, no trip: "free before then" counts to the time to be there it names, and so do the minutes.
  assert.match(String(endAt([LUNCH, flight('18:00')], CLIFF, '13:04')?.text), /next on the plan: "Flight home" \(can't be moved, 18:00\), to be there by 16:00: about 176 min free before then\. /);
  assert.match(String(endAt([LUNCH, flight('16:30')], CLIFF, '14:00')?.text), /"Flight home" \(can't be moved, 16:30\), to be there by 14:30, in 30 min\. /);
  // Past the time to be there and not yet begun: that time has passed (flexible, so its own reminder isn't about to speak).
  assert.match(String(endAt([LUNCH, flight('15:00', { fixed: false })], CLIFF, '13:30')?.text), /"Flight home" \(15:00\), to be there by 13:00: that time has passed\. /);
  // A next that is no flight says no "to be there by".
  assert.doesNotMatch(String(endAt([LUNCH, GULLI], CLIFF, '13:04')?.text), /to be there/);
});

test("an unsure time keeps its caveat in the end's words: the ended item's own span, and the next's time, a stay's too (plan ahead, part 2, §2.2)", () => {
  const table = { id: 'table', kind: 'restaurant', status: 'unverified', source: '/files/t.pdf', title: 'Cliffside Diner', unsure: ['end'], start: { at: iso('12:00'), tz: LA }, end: { at: iso('13:00'), tz: LA } };
  const supper = { id: 'supper', kind: 'restaurant', status: 'unverified', source: '/files/s.pdf', title: 'Gull Point', unsure: ['start'], start: { at: iso('14:30'), tz: LA } };
  const withBooking = (/** @type {any} */ item, /** @type {string} */ name) => ({ ...item, item: { ...item.item, booking: `/trip/bookings/${name}.json` } });
  const items = [withBooking(LUNCH, 'table'), withBooking(GULLI, 'supper')];
  const bookings = (/** @type {any} */ a, /** @type {any} */ b) => new Map([['/bookings/table.json', a], ['/bookings/supper.json', b]]);
  const said = endAt(items, CLIFF, '13:04', { bookings: bookings(table, supper) });
  assert.match(String(said?.text), /the planned time of "Lunch at Cliffside Diner" \(not sure the time was read right, 12:00–13:00\) is over/);
  assert.match(String(said?.text), /next on the plan: "Gull Point" \(not sure the time was read right, 14:30\), 14\.2 km/);
  // Sure times: no caveat on either; the start's doubt marks the next alone, the end's the span alone.
  const sure = endAt(items, CLIFF, '13:04', { bookings: bookings({ ...table, unsure: [] }, { ...supper, unsure: [] }) });
  assert.match(String(sure?.text), /"Lunch at Cliffside Diner" \(12:00–13:00\) is over.*"Gull Point" \(14:30\), 14\.2 km/);
  const endOnly = endAt(items, CLIFF, '13:04', { bookings: bookings(table, { ...supper, unsure: [] }) });
  assert.match(String(endOnly?.text), /\(not sure the time was read right, 12:00–13:00\).*"Gull Point" \(14:30\), 14\.2 km/);
  // A stay's time is marked too.
  const inn = file('inn', { title: 'Check in: Gull Inn', kind: 'lodging', fixed: true, booking: '/trip/bookings/supper.json', start: { at: iso('14:30'), tz: LA }, place: { name: 'Gull Inn', ...GULLP } });
  assert.match(String(endAt([LUNCH, inn], CLIFF, '13:04', { bookings: bookings(table, supper) })?.text), /\(a stay's check-in or check-out, 14:30; not sure the time was read right: annai counts no time to leave for it\)/);
});

test("an end with nothing more today names the next day's item with its day, or that nothing more is on the plan; in the user's words as linger says it (plan ahead, part 2, §2.2)", () => {
  const castle = file('castle', { title: 'Hearst Castle tour', fixed: true, start: { at: iso('16:30', '2026-11-28'), tz: LA }, place: { name: 'Hearst Castle', ...HEARST } });
  const f = endAt([LUNCH, castle], CLIFF, '13:04');
  assert.equal(f?.text, 'Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is there; nothing more is on the plan today; next: "Hearst Castle tour" at Sat 2026-11-28 16:30 (GMT-8). annai itself has told them what is next and when: don\'t say it again unless they ask. The on-the-day skill says what you may add');
  assert.equal(f?.fallback, 'Lunch at Cliffside Diner: its planned time is over. Next on the plan: Hearst Castle tour at Sat 2026-11-28 16:30 (GMT-8).');
  assert.deepEqual(f?.say, { event: 'ended', title: 'Lunch at Cliffside Diner', next: { title: 'Hearst Castle tour', at: at('16:30', '2026-11-28'), tz: LA, later: true } });
  assert.equal(planWords(/** @type {any} */ (f?.say)), 'Lunch at Cliffside Diner: its planned time is over. Next on the itinerary: Hearst Castle tour at Sat, Nov 28, 16:30.');
  const none = endAt([LUNCH], CLIFF, '13:04');
  assert.equal(none?.text, 'Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is there; nothing more is on the plan. annai itself has told them what is next and when: don\'t say it again unless they ask. The on-the-day skill says what you may add');
  assert.equal(none?.fallback, 'Lunch at Cliffside Diner: its planned time is over. Nothing more is on the plan.');
  assert.equal(planWords(/** @type {any} */ (none?.say)), 'Lunch at Cliffside Diner: its planned time is over. Nothing more is on the itinerary.');
  // A watch's own say (no next worked out): only that its time is over.
  assert.equal(planWords({ event: 'ended', title: 'Lunch at Cliffside Diner' }), 'Lunch at Cliffside Diner: its planned time is over.');
});

test("an end has time to fill (spare, when she may be woken to add to annai's line) from 45 min before leaving, or with nothing more today; not with less, a time to leave passed or a next begun; a stay counts to its time less the trip, a flight to its time to be there, and the next day's first item is nothing more today (plan ahead, part 2, §2.2, §3.2)", () => {
  const spare = (/** @type {any[]} */ items, /** @type {string} */ hhmm) => endAt(items, CLIFF, hhmm)?.spare;
  // To leave by 14:06: 62 min free at 13:04, 45 at 13:21; 44 at 13:22 is little time.
  assert.deepEqual(['13:04', '13:21', '13:22'].map((t) => spare([LUNCH, GULLI], t)), [true, true, false]);
  // A time to leave passed (a next with a place, 28 min past it at 13:04), and a next with no place that has begun.
  const soon = [LUNCH, { ...GULLI, item: { ...GULLI.item, start: { at: iso('13:00'), tz: LA }, end: { at: iso('13:30'), tz: LA } } }];
  assert.equal(spare(soon, '13:04'), false);
  const nowhere = file('tour', { title: 'Boat tour', start: { at: iso('14:30'), tz: LA } });
  assert.equal(spare([LUNCH, nowhere], '13:04'), true); // 86 min before it
  assert.equal(spare([LUNCH, { ...nowhere, item: { ...nowhere.item, start: { at: iso('13:00'), tz: LA } } }], '13:04'), false);
  // A stay: 92 min before its time, counting the trip, at 13:04; 36 at 14:00.
  const inn = file('inn', { title: 'Check in: Gull Inn', kind: 'lodging', fixed: true, start: { at: iso('15:00'), tz: LA }, place: { name: 'Gull Inn', ...GULLP } });
  assert.deepEqual(['13:04', '14:00'].map((t) => spare([LUNCH, inn], t)), [true, false]);
  // Nothing more today, or nothing more at all: one idea for the rest of the day.
  const castle = file('castle', { title: 'Hearst Castle tour', fixed: true, start: { at: iso('16:30', '2026-11-28'), tz: LA }, place: { name: 'Hearst Castle', ...HEARST } });
  assert.equal(spare([LUNCH, castle], '13:04'), true);
  assert.equal(spare([LUNCH], '13:04'), true);
  // A flight with no place counts to its time to be there (2 h before it): 30 min at 14:00, 176 at 13:04.
  const flight = (/** @type {string} */ hhmm) => file('flight', { title: 'Flight home', kind: 'flight', fixed: true, start: { at: iso(hhmm), tz: LA } });
  assert.equal(spare([LUNCH, flight('16:30')], '14:00'), false);
  assert.equal(spare([LUNCH, flight('18:00')], '13:04'), true);
  // A time to leave passed by 74 min is not spare either (the case above is 28 min past).
  assert.equal(spare(soon, '13:50'), false);
  // Nothing more today by the rule, not by the arithmetic: a supper ends 23:50 and the check-in is 00:20 the next day, 30 min on.
  const supper = [
    file('late', { title: 'Late supper', kind: 'meal', fixed: true, start: { at: iso('22:50'), tz: LA }, end: { at: iso('23:50'), tz: LA }, place: { name: 'Cliffside Diner', ...CLIFF } }),
    file('checkin', { title: 'Check in: Late Inn', kind: 'lodging', fixed: true, start: { at: iso('00:20', '2026-11-28'), tz: LA }, place: { name: 'Late Inn', ...CLIFF } }),
  ];
  assert.equal(endAt(supper, CLIFF, '23:50', { id: 'late', day: '2026-11-27' })?.spare, true);
});

test("an end reads no arrival (U245): with none, its own or another item's, the same firing, spare and all, so spare is set wherever annai's line comes with time to fill (45 min or more, or nothing more today: §3.2, U192), arrived or not (U245), and only then; her wake also needs #deliver's gates (live-moments.test.js) (plan ahead, part 2, §3.2)", () => {
  const items = [LUNCH, GULLI];
  /** The end's firing at hhmm with no arrival, its own, and another item's. @param {any[]} list @param {string} hhmm */
  const three = (list, hhmm) => [undefined, came(), came('gull')].map((fired) => endAt(list, CLIFF, hhmm, fired ? { fired } : {}));
  const [none, own, other] = three(items, '13:04');
  assert.equal(none?.spare, true, '62 min free, no arrival seen: her add-on');
  assert.deepEqual([own, other], [none, none], 'the same words, data and spare with an arrival, its own or another item\'s');
  // Still 45 min or more: 45 at 13:21, 44 at 13:22, with no arrival as with one.
  assert.deepEqual(['13:21', '13:22'].flatMap((t) => three(items, t).map((f) => f?.spare)), [true, true, true, false, false, false]);
  // Nothing more today: spare with no arrival as with one.
  assert.deepEqual(three([LUNCH], '13:04').map((f) => f?.spare), [true, true, true]);
});

test("an end of an item with a piece is spare, with time to fill, unless its arrival was made at the end's place, the piece read as given there (chief's C475; here `came` ignores the place, which live.js reads from the item's last arrival, pinned on the live engine: live-alternatives.test.js): with none made, spare; once made, the piece given on arriving, not spare (U192); another item's arrival doesn't count, and the words and data are the same in all three (plan ahead, part 2, §3.2)", () => {
  const PREPARED = { ...LUNCH, item: { ...LUNCH.item, piece: 'Ask for the window seats; the chowder is the thing here.' } };
  /** The end's firing at hhmm with no arrival, its own, and another item's. @param {any[]} list @param {string} hhmm */
  const three = (list, hhmm) => [undefined, came(), came('gull')].map((fired) => endAt(list, CLIFF, hhmm, fired ? { fired } : {}));
  const [none, own, other] = three([PREPARED, GULLI], '13:04');
  assert.deepEqual([none?.spare, own?.spare, other?.spare], [true, false, true], '62 min free: spare unless its piece was given on arriving');
  const words = (/** @type {any} */ f) => [f?.text, f?.fallback, f?.say, f?.at];
  assert.deepEqual([own, other].map(words), [words(none), words(none)]);
  assert.deepEqual(words(none), words(endAt([LUNCH, GULLI], CLIFF, '13:04')), 'the words of a stop with no piece: nothing new tells her of it');
  // Nothing more today: the same rule. Under 45 min free: not spare, arrived or not.
  assert.deepEqual(three([PREPARED], '13:04').map((f) => f?.spare), [true, false, true]);
  assert.deepEqual(three([PREPARED, GULLI], '13:22').map((f) => f?.spare), [false, false, false]);
});

test("an end waits only while annai counts them as moving fast, the user's words (U195): a drive past within its 300 m once counted gets nothing; stopped or walking it comes, however soon after moving fast ended (a light under a minute is still moving fast to annai: live-moments.test.js), and with GPS just come on; its arrival made or not (as U195 picked it; U244: a known limitation, 2026-12-05; plan ahead, part 2, §2.1)", () => {
  const w = endOf([LUNCH, GULLI]).when;
  const t = at('13:20');
  // Its arrival made, so on main (which needed one and held nothing) the first look fails on the drive, not on the arrival.
  /** At the diner at 13:20, with this activity and moving fast last ended so long before. @param {string} activity @param {number | null} ago minutes */
  const look = (activity, ago, fired = came()) => PLAN.check(w, here(CLIFF, t, { activity, fastEnded: ago === null ? null : t - ago * 60_000, fired }), {});
  assert.equal(look('moving-fast', null), null, 'driving past within its 300 m');
  assert.ok(look('still', 1), 'stopped 1 min after moving fast ended: parked, or a light or a queue past its first minute (as U195 picked it; U244: a known limitation, 2026-12-05)');
  assert.ok(look('walking', 1), 'stop-and-go, or walking in from the car');
  assert.ok(look('still', 66), 'walked in after an hour parked');
  assert.ok(look('still', null), 'no drive at all');
  assert.ok(look('unknown', null), 'GPS just came on, nothing known yet');
  // With no arrival made, the same.
  const none = () => false;
  assert.equal(look('moving-fast', null, none), null);
  assert.ok(look('still', 1, none));
});

test("onScreen: a piece's watch and an item's end are made only with annai in front; the plan's other watches and hers are not (plan ahead, part 2, §2.4)", () => {
  const ws = planWatches(/** @type {any} */ ([LUNCH, GULLI, file('tea', { title: 'Tea', start: { at: iso('16:30'), tz: LA }, end: { at: iso('17:00'), tz: LA }, place: { name: 'Tea', ...NEPENTHE }, piece: 'Scones.' })]), new Map(), { fallbackTz: LA });
  const by = (/** @type {string} */ id) => /** @type {any} */ (ws.find((w) => w.id === id));
  assert.equal(onScreen(by('plan:lunch:ended')), true);
  assert.equal(onScreen(by('plan:tea:ended')), true);
  assert.equal(onScreen(by('plan:tea:arrived')), true); // its piece
  assert.equal(onScreen(by('plan:lunch:arrived')), false);
  assert.equal(onScreen(by('plan:lunch:leave')), false);
  assert.equal(onScreen(by('plan:linger')), false);
  assert.equal(onScreen(/** @type {any} */ ({ id: 'w1', owner: 'shiori', when: { type: 'moved', km: 15 } })), false);
});

// ---- One list of what is next: the Itinerary's rows (W2, 2026-12-25). Before, annai's lines had a list of their own, of the plan's items and the booked
// rides, and a ride of any length held back what came after it.

test("a round trip written as one fixed flight holds back nothing of the days between: \"Leave soon\", \"Running late\" and the copy for a closed phone come for a dinner there, and a flight inside it is no connection (all of them were silent from the 20th to the 27th); one that lands within a day still holds what follows", () => {
  const trip = (/** @type {string} */ lands, /** @type {string} */ day) => onPlan('trip', { kind: 'flight', start: { at: iso('10:00', '2026-11-20'), tz: LA }, end: { at: iso(lands, day), tz: LA }, place: SFO_ });
  const dinner = onPlan('dinner', { kind: 'meal', start: { at: iso('19:00', '2026-11-24'), tz: LA }, place: { name: 'Pier Table', ...BIXBY } });
  const hop = onPlan('hop', { kind: 'flight', start: { at: iso('15:00', '2026-11-25'), tz: LA }, end: { at: iso('16:00', '2026-11-25'), tz: LA }, place: { name: 'Small Field', ...MONTEREY } });
  const ws = planWatches(/** @type {any} */ ([trip('20:00', '2026-11-27'), dinner, hop]), new Map(), { fallbackTz: LA });
  const when = (/** @type {string} */ id) => /** @type {any} */ (ws.find((w) => w.id === id))?.when;
  // 27 km from the table, about 45 min by car: "Leave soon" an hour before, "Running late" when they can't make it.
  const there = (/** @type {string} */ hhmm) => here(MONTEREY, at(hhmm, '2026-11-24'));
  assert.match(String(PLAN.check(when('plan:dinner:leave'), there('18:20'), {})?.fallback), /^Leave (in about \d+ min|soon): dinner at 19:00/);
  assert.match(String(PLAN.check(when('plan:dinner:late'), there('19:10'), {})?.fallback), /^Running late: dinner at 19:00/);
  // The closed phone's copy is made from NEXT.
  assert.ok(Number(PLAN.next?.(when('plan:dinner:leave'), moment({ now: at('09:00', '2026-11-24') }), {})) < at('19:00', '2026-11-24'));
  assert.ok(when('plan:hop:leave') && when('plan:hop:late'), 'a flight within the stay has its own');
  // The way out alone, landing that evening: what is planned before it lands waits for it.
  const out = planWatches(/** @type {any} */ ([trip('20:00', '2026-11-20'), onPlan('car', { start: { at: iso('21:00', '2026-11-20'), tz: LA }, place: { name: 'Desk', ...BIXBY } })]), new Map(), { fallbackTz: LA });
  assert.equal(/** @type {any} */ (out.find((w) => w.id === 'plan:car:leave')).when.after, at('20:00', '2026-11-20'));
});

/** What annai says is next at an item's end, in the traveller's words, beside what the Next line and home's card show then. @param {any[]} items @param {[string, any][]} bookings @param {string} id @param {string} hhmm @param {string} [day] */
const bothSay = (items, bookings, id, hhmm, day) => {
  const map = new Map(bookings);
  const f = PLAN.check(endOf(items, id, map).when, here(CLIFF, at(hhmm, day)), {});
  const [r] = upcoming(planRows(/** @type {any} */ (items), bookings.map(([path, booking]) => ({ path, booking })), { fallbackTz: LA }), at(hhmm, day) + 1000, 1); // the line draws the next a second after a row is over
  return { said: planWords(/** @type {any} */ (f?.say)), fallback: f?.fallback, text: String(f?.text), row: r ? `${rowName(r)} at ${r.time}` : null };
};
const TABLE = { name: 'Cliffside Diner', ...CLIFF };
const BREAKFAST = file('breakfast', { title: 'Breakfast', kind: 'meal', start: { at: iso('08:00', '2026-11-28'), tz: LA }, end: { at: iso('09:00', '2026-11-28'), tz: LA }, place: TABLE });
const GULL_INN = ticket('inn', '15:00', undefined, { kind: 'lodging', title: 'Gull Inn', end: { at: iso('11:00', '2026-11-28'), tz: LA }, place: { name: 'Gull Inn', ...GULLP } });

test("annai's line at an item's end names what the Next line does, from the Itinerary's rows: a stay's check-out, a booked dinner, a car's return, a ferry's own Arrive, none of which has a plan item (\"Nothing more is on the itinerary\", with the check-out at 11:00 on the screen)", () => {
  const checkIn = file('in', { title: 'Check in: Gull Inn', kind: 'lodging', fixed: true, booking: '/trip/bookings/inn.json', start: { at: iso('15:00'), tz: LA }, place: { name: 'Gull Inn', ...GULLP } });
  const inn = bothSay([checkIn, BREAKFAST], [GULL_INN], 'breakfast', '09:00', '2026-11-28');
  assert.equal(inn.row, 'Check out · Gull Inn at 11:00');
  assert.equal(inn.said, 'Breakfast: its planned time is over. Next on the itinerary: Check out, Gull Inn at 11:00. About 24 min by car.');
  assert.equal(inn.fallback, 'Breakfast: its planned time is over. Next on the plan: Check out · Gull Inn at 11:00. About 24 min by car.');
  assert.match(inn.text, /next on the plan: "Check out · Gull Inn" \(a stay's check-in or check-out, 11:00: annai counts no time to leave for it\)/);
  // Each booked thing with no item.
  for (const [what, b, row, said] of /** @type {[string, [string, any], string, RegExp][]} */ ([
    ['a dinner', ticket('table', '19:00', '21:00', { kind: 'restaurant', title: 'Pier Table', place: { name: 'Pier Table', ...GULLP } }), 'Pier Table at 19:00', /Next on the itinerary: Pier Table at 19:00\. About 24 min by car\. Leave by 18:36\.$/],
    ['a tour', ticket('tour', '14:30', undefined, { kind: 'event', title: 'Seal tour' }), 'Seal tour at 14:30', /Next on the itinerary: Seal tour at 14:30\.$/],
    ["a car's return", ['/bookings/car.json', { ...ticket('car', '09:00')[1], kind: 'car', title: 'Rental', start: { at: iso('09:00', '2026-11-25'), tz: LA }, end: { at: iso('17:00'), tz: LA }, place: { name: 'Desk', ...GULLP } }], 'Return · Rental at 17:00', /Next on the itinerary: Return, Rental at 17:00\. About 24 min by car\. Leave by 16:36\.$/],
    ['a ferry under way', ticket('boat', '12:30', '14:10', { kind: 'ferry', title: 'Bay ferry', place: { name: 'Pier', ...GULLP } }), 'Arrive · Bay ferry at 14:10', /Next on the itinerary: Arrive, Bay ferry at 14:10\.$/],
  ])) {
    const x = bothSay([LUNCH], [b], 'lunch', '13:00');
    assert.match(x.said, said, what);
    assert.equal(x.row, row, what);
  }
  // What nobody said can move is "booked" for Shiori, as in her list of the plan, and its own marks go with it.
  const table = ticket('table', '19:00', '21:00', { kind: 'restaurant', title: 'Pier Table', unsure: ['start'] });
  assert.match(bothSay([LUNCH], [table], 'lunch', '13:00').text, /next on the plan: "Pier Table" \(booked; not sure the time was read right, 19:00\)/);
  // A rental written as a plan item is picked up at its desk, so there is a time to leave for it; an "Ends" is nowhere to be: no trip is counted to it.
  const rental = file('car', { title: 'Rental', kind: 'car', start: { at: iso('14:30'), tz: LA }, end: { at: iso('10:00', '2026-11-29'), tz: LA }, place: { name: 'Desk', ...GULLP } });
  assert.match(bothSay([LUNCH, rental], [], 'lunch', '13:00').said, /Next on the itinerary: Pick up, Rental at 14:30\. About 24 min by car\. Leave by 14:06\.$/);
  const fest = file('fest', { title: 'Sea festival', start: { at: iso('10:00', '2026-11-26'), tz: LA }, end: { at: iso('22:00'), tz: LA }, place: { name: 'Shore', ...GULLP } });
  assert.match(bothSay([LUNCH, fest], [], 'lunch', '13:00').said, /Next on the itinerary: Ends, Sea festival at 22:00\.$/);
  // Two at one time: by title, as the Itinerary orders them.
  const pair = ['Zoo', 'Aquarium'].map((title, n) => file(`p${n}`, { title, start: { at: iso('15:00'), tz: LA } }));
  const two = bothSay([LUNCH, ...pair], [], 'lunch', '13:00');
  assert.deepEqual([two.row, two.said.includes('Aquarium')], ['Aquarium at 15:00', true]);
  // With nothing booked and nothing planned, both say nothing.
  assert.deepEqual([bothSay([LUNCH], [], 'lunch', '13:01').row, bothSay([LUNCH], [], 'lunch', '13:01').said], [null, 'Lunch at Cliffside Diner: its planned time is over. Nothing more is on the itinerary.']);
});

test("a thing's own end is not what is next at its end: a stay's check-out at its check-out, a show past midnight, by its item or by the booking it stands for; another thing's at that moment is", () => {
  const over = (/** @type {any[]} */ items, /** @type {[string, any][]} */ bookings, /** @type {string} */ id, /** @type {string} */ hhmm) => bothSay(items, bookings, id, hhmm, '2026-11-28').said;
  const walk = file('walk', { title: 'Cliff walk', start: { at: iso('11:30', '2026-11-28'), tz: LA } });
  const stay = file('stay', { title: 'Gull Inn', kind: 'lodging', start: { at: iso('15:00'), tz: LA }, end: { at: iso('11:00', '2026-11-28'), tz: LA }, place: TABLE });
  assert.match(over([stay, walk], [], 'stay', '11:00'), /Next on the itinerary: Cliff walk at 11:30\.$/);
  assert.match(over([{ ...stay, item: { ...stay.item, booking: '/trip/bookings/inn.json' } }, walk], [GULL_INN], 'stay', '11:00'), /Next on the itinerary: Cliff walk at 11:30\.$/);
  const show = file('show', { title: 'Night show', start: { at: iso('22:00'), tz: LA }, end: { at: iso('00:45', '2026-11-28'), tz: LA }, place: TABLE });
  assert.match(over([show, walk], [], 'show', '00:45'), /Next on the itinerary: Cliff walk at 11:30\.$/);
  // Breakfast till 11:00 and the check-out at 11:00: the check-out is next.
  const long = { ...BREAKFAST, item: { ...BREAKFAST.item, end: { at: iso('11:00', '2026-11-28'), tz: LA } } };
  assert.match(over([long, walk], [GULL_INN], 'breakfast', '11:00'), /Next on the itinerary: Check out, Gull Inn at 11:00\./);
});

test("a place only a booking has is a place of the plan: stopped at the booked dinner, or at the hotel, annai doesn't say that it isn't on the itinerary; its next is the Itinerary's", () => {
  const coffee = file('coffee', { title: 'Coffee', start: { at: iso('12:00'), tz: LA }, place: { name: 'Cafe', ...BIXBY } });
  const dinner = ticket('table', '19:00', '21:00', { kind: 'restaurant', title: 'Pier Table', place: { name: 'Pier Table', ...GULLP } });
  const linger = /** @type {any} */ (planWatches(/** @type {any} */ ([coffee]), new Map([dinner, GULL_INN]), { fallbackTz: LA }).find((w) => w.id === 'plan:linger')).when;
  const stopped = (/** @type {any} */ p, /** @type {string} */ hhmm) => PLAN.check(linger, here(p, at(hhmm), { stop: { ...p, since: at(hhmm) - 20 * 60_000 } }), { home: MONTEREY });
  assert.equal(stopped(GULLP, '19:30')?.quiet, true); // said to nobody; its entry in the log earns the stamp
  // Within 300 m of a timed item's place there is no entry of its own (the item's arrival is the stamp there); farther off there is.
  const snack = file('snack', { title: 'Snack bar', place: { name: 'Snack bar', ...off(BIXBY, 0, 400) } });
  const both = /** @type {any} */ (planWatches(/** @type {any} */ ([coffee, snack]), new Map(), { fallbackTz: LA }).find((w) => w.id === 'plan:linger')).when;
  const beside = (/** @type {number} */ m) => { const p = off(BIXBY, 0, m); return PLAN.check(both, here(p, at('12:30'), { stop: { ...p, since: at('12:10') } }), { home: MONTEREY }); };
  assert.equal(beside(290), null);
  assert.equal(beside(400)?.quiet, true);
  const f = stopped(HEARST, '17:00');
  assert.equal(planWords(/** @type {any} */ (f?.say)), 'Next on the itinerary: Pier Table at 19:00.');
  assert.equal(planWords(/** @type {any} */ (stopped(HEARST, '22:00')?.say)), 'Next on the itinerary: Check out, Gull Inn at Sat, Nov 28, 11:00.');
  // Bookings alone, with nothing planned, set no watch for it: every stop of such a trip is off a plan it doesn't have.
  assert.equal(planWatches([], new Map([dinner, GULL_INN]), { fallbackTz: LA }).find((w) => w.id === 'plan:linger'), undefined);
});

test("a wait at the gate, 800 m from the airport's point, isn't off the plan once annai has said they arrived there (its circle is 2 km); before that, a stop near the airport is", () => {
  const linger = find('plan:linger').when;
  const gate = off(/** @type {any} */ (find('plan:flight:arrived').when.place), 0, 800);
  const wait = (/** @type {(id: string) => boolean} */ fired) => PLAN.check(linger, here(gate, at('13:00', '2026-11-29'), { stop: { ...gate, since: at('12:40', '2026-11-29') }, fired }), { home: MONTEREY });
  assert.equal(wait((id) => id === 'plan:flight:arrived')?.quiet, true);
  assert.match(wait(() => false)?.text ?? '', /isn't on the plan/);
});

test("a cancelled booking is not reminded of (main said \"Leave soon\" for a cancelled flight in 11 of 15 test talks), and every plan item is, as if it linked no booking: nothing in the plan is silent for what its booking says", () => {
  const OFF = ticket('an124', '14:05', '16:30', { status: 'cancelled', title: 'AN 124', place: SFO_ });
  const link = { booking: '/trip/bookings/an124.json' };
  const fly = (/** @type {string} */ id, /** @type {string} */ from, /** @type {any} */ o = {}) => onPlan(id, { kind: 'flight', start: { at: iso(from), tz: LA }, place: SFO_, ...o });
  const said = (/** @type {any[]} */ items, /** @type {[string, any][]} */ bookings) => planWatches(/** @type {any} */ (items), new Map(bookings), { fallbackTz: LA }).filter((w) => w.when.event === 'leave').map((w) => w.fallback);
  assert.deepEqual(planWatches([], new Map([OFF]), { fallbackTz: LA }), []);
  // An item still there, the flight's own too, linked or not, is said by its own title, and the booking not beside it.
  const all = (/** @type {any[]} */ items, /** @type {[string, any][]} */ bookings) => planWatches(/** @type {any} */ (items), new Map(bookings), { fallbackTz: LA }).filter((w) => w.id !== 'plan:linger').map((w) => [w.id, w.fallback]);
  const bags = (/** @type {any} */ o) => onPlan('bags', { kind: 'other', start: { at: iso('13:05'), tz: LA }, place: SFO_, ...o });
  for (const o of [{}, { fixed: false }]) assert.deepEqual(all([fly('fly', '14:05', { ...link, ...o }), bags(link)], [OFF]), all([fly('fly', '14:05', o), bags({})], []), JSON.stringify(o));
  assert.deepEqual(said([fly('fly', '14:05', link)], [OFF]), ['Leave soon: Flight fly departs 14:05, SFO.']);
  // Leaving just after the cancelled one would have landed, the new flight was taken for its connection, and nothing said to leave for it.
  assert.deepEqual(said([], [OFF, ticket('an130', '16:35', '18:50', { title: 'AN 130', place: SFO_ })]), ['Leave soon: Flight AN 130 departs 16:35, SFO.']);
  // Written over the old item, its booking's link left: the new flight's own name, never the cancelled one's.
  assert.deepEqual(said([fly('AN 130', '18:40', link)], [OFF]), ['Leave soon: Flight AN 130 departs 18:40, SFO.']);
  // A bag drop for it, its booking's link left too, is at the airport as any bag drop is: its circle.
  const again = planWatches(/** @type {any} */ ([fly('AN 130', '18:40', link), onPlan('bags', { kind: 'other', start: { at: iso('17:40'), tz: LA }, place: SFO_, ...link })]), new Map([OFF]), { fallbackTz: LA });
  assert.equal(/** @type {any} */ (again.find((w) => w.id === 'plan:bags:arrived')).when.radius, 2000);
  // Two rides on it: each is said while it is in the plan.
  assert.deepEqual(said([fly('out', '14:05', link), fly('back', '21:40', link)], [OFF]), ['Leave soon: out at 14:05, SFO.', 'Leave soon: back at 21:40, SFO.']);
  // Two bookings of one flight, one of them cancelled: the other reminds, whichever comes first.
  const other = ticket('mine', '14:05', '16:30', { title: 'AN 124 (Kei)', place: SFO_ });
  for (const bookings of [[OFF, other], [other, OFF]]) assert.deepEqual(said([], bookings), ['Leave soon: Flight AN 124 (Kei) departs 14:05, SFO.']);
  // A taxi booked alone, and a place only it had: no "In 15 min", and no place of the plan.
  assert.deepEqual(ids([], [ticket('cab', '12:20', '12:50', { kind: 'car', status: 'cancelled' })]), []);
  const lunch = onPlan('lunch', { start: { at: iso('12:00'), tz: LA }, place: { name: 'Cafe', ...BIXBY } });
  const linger = planWatches(/** @type {any} */ ([lunch]), new Map([OFF]), { fallbackTz: LA }).find((w) => w.id === 'plan:linger');
  assert.deepEqual([linger?.when.places.map((/** @type {any} */ p) => p.name), linger?.when.upcoming.map((/** @type {any} */ x) => x.title)], [['Cafe'], ['lunch']]);
});

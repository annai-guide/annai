import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRows, planDays, stopNumbers } from '../../src/core/plan.js';
import { upcoming, routeStrip, sunPlace, over, isOver, nextStop, dayStrip } from '../../src/core/now.js';
import { timedOf, planWatches } from '../../src/core/live/plan-watches.js';
import { tripPlan } from '../../src/core/trip-files.js';
import { nextPlanItems } from '../../src/core/agent/context.js';
import { todayOf, nowOf, takeover, driveBack, drivingTrip, askIn } from '../../src/ui/today.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip } from '../../src/core/scopes.js';
import { readAppSettings } from '../../src/core/settings.js';
import { dayIn, deviceZone } from '../../src/core/time.js';
import { at, iso, off, LA, BIXBY, NEPENTHE, RIVER_INN, MCWAY } from './live-kit.js';

const ROWS = planRows([
  { path: '/plan/bixby.json', item: { id: 'bixby', title: 'Bixby Bridge photo stop', fixed: false, start: { at: iso('09:45'), tz: LA }, end: { at: iso('10:05'), tz: LA }, place: { name: 'Bixby Creek Bridge', ...BIXBY } } },
  { path: '/plan/coffee.json', item: { id: 'coffee', title: 'Coffee', fixed: false, start: { at: iso('11:00'), tz: LA } } },
  { path: '/plan/nepenthe.json', item: { id: 'nepenthe', title: 'Lunch at Nepenthe', fixed: true, start: { at: iso('12:00'), tz: LA }, place: { name: 'Nepenthe', ...NEPENTHE } } },
  { path: '/plan/day.json', item: { id: 'day', title: 'Park day', kind: 'all-day', fixed: false, start: { at: iso('00:00', '2026-11-28'), tz: LA } } },
  { path: '/plan/skate.json', item: { id: 'skate', title: 'Ice skating', fixed: false } },
], [], { fallbackTz: LA });
/** @param {import('../../src/core/plan.js').PlanRow[]} rows */
const ids = (rows) => rows.map((r) => r.item.id);

test('what is next: items not over yet, soonest first; one without an end lasts half an hour; all-day and untimed items are not "next"', () => {
  assert.deepEqual(ids(upcoming(ROWS, at('09:00'))), ['bixby', 'coffee', 'nepenthe']);
  assert.deepEqual(ids(upcoming(ROWS, at('10:05'))), ['bixby', 'coffee', 'nepenthe']);
  assert.deepEqual(ids(upcoming(ROWS, at('10:06'))), ['coffee', 'nepenthe']);
  assert.deepEqual(ids(upcoming(ROWS, at('11:30'))), ['coffee', 'nepenthe']);
  assert.deepEqual(ids(upcoming(ROWS, at('11:31'))), ['nepenthe']);
  assert.deepEqual(ids(upcoming(ROWS, at('09:00'), 1)), ['bixby']);
  assert.deepEqual(upcoming([], at('09:00')), []);
});

test('the route strip: the next stops with places, how far each is in a straight line, and about how long (spec §16.2, §11.3)', () => {
  const s = routeStrip(ROWS, RIVER_INN, at('09:00'), 'moving-fast');
  assert.deepEqual(s.map((x) => x.name), ['Bixby Creek Bridge', 'Nepenthe']);
  assert.equal(Math.round(/** @type {number} */ (s[1].km) * 10), 70);
  assert.equal(s[1].minutes, 12);
  assert.deepEqual(s[1].place, NEPENTHE);
  assert.deepEqual(routeStrip(ROWS, null, at('09:00'), 'unknown').map((x) => [x.km, x.minutes]), [[null, null], [null, null]]);
});

test("the route strip leaves out a stop farther than a day's drive: it is a flight, not a drive to time (it said \"about 3 d 21 h\" for a stay a flight away)", () => {
  const FAR = { lat: 61.2, lng: -149.9 }; // made up: a stay about 3,400 km from Big Sur (3,399), on the plan after lunch
  const rows = planRows([
    { path: '/plan/nepenthe.json', item: { id: 'nepenthe', title: 'Lunch at Nepenthe', fixed: true, start: { at: iso('12:00'), tz: LA }, place: { name: 'Nepenthe', ...NEPENTHE } } },
    { path: '/plan/inn.json', item: { id: 'inn', title: 'Check in: Harbor Inn', fixed: true, start: { at: iso('16:00'), tz: LA }, place: { name: 'Harbor Inn', ...FAR } } },
    { path: '/plan/dinner.json', item: { id: 'dinner', title: 'Dinner', fixed: true, start: { at: iso('19:00'), tz: LA }, place: { name: 'Cafe', ...BIXBY } } },
    { path: '/plan/coffee.json', item: { id: 'coffee', title: 'Coffee', fixed: true, start: { at: iso('20:00'), tz: LA }, place: { name: 'Coffee', ...MCWAY } } },
  ], [], { fallbackTz: LA });
  const s = routeStrip(rows, RIVER_INN, at('09:00'), 'moving-fast');
  // The far stop is no stop ahead on this drive, and the next one takes its place: it is left out before the strip's limit of three.
  assert.deepEqual(s.map((x) => x.name), ['Nepenthe', 'Cafe', 'Coffee']);
  assert.ok(s.every((x) => /** @type {number} */ (x.minutes) < 60));
  // With no position nothing is far, and the sun's place is still the next stop with a place.
  assert.deepEqual(routeStrip(rows, null, at('15:00'), 'unknown', 1).map((x) => x.name), ['Harbor Inn']);
  // At the stop itself, it is a stop again.
  assert.deepEqual(routeStrip(rows, FAR, at('15:00'), 'still').map((x) => x.name), ['Harbor Inn']);
});

test("the route strip's line is a day's drive, 1000 km: a stop at about 900 km is kept, with its minutes; one at about 1,100 km is left out", () => {
  const rows = planRows([
    { path: '/plan/in.json', item: { id: 'in', title: 'Inside', fixed: true, start: { at: iso('12:00'), tz: LA }, place: { name: 'Inside', ...off(RIVER_INN, 0, 900_000) } } },
    { path: '/plan/out.json', item: { id: 'out', title: 'Outside', fixed: true, start: { at: iso('13:00'), tz: LA }, place: { name: 'Outside', ...off(RIVER_INN, 0, 1_100_000) } } },
  ], [], { fallbackTz: LA });
  const s = routeStrip(rows, RIVER_INN, at('09:00'), 'moving-fast');
  assert.deepEqual(s.map((x) => x.name), ['Inside']);
  assert.ok(Math.abs(/** @type {number} */ (s[0].km) - 900) < 1);
  assert.equal(s[0].minutes, 959); // 1,260 km of road: the first 30 at 50 km/h, the rest at 80
  // Past that line from where they are, with a stop on the plan: nothing is in the strip (Driving says so in its own words).
  assert.deepEqual(routeStrip(rows, off(RIVER_INN, 0, -300_000), at('09:00'), 'moving-fast').map((x) => x.name), []);
});

// A made-up flight at 10:00 that lands at 13:00, 1,500 km on; there, a tour at 15:00 (fixed), a walk at 16:00 that may move, and a dinner booked with no item.
const [PORT, DOCK] = [BIXBY, off(BIXBY, 0, 1_500_000)];
const PLANE = off(DOCK, 0, -804_000);
/** @param {string} id @param {string} from @param {string | null} to @param {any} [o] */
const planned = (id, from, to, o = {}) => ({ path: `/plan/${id}.json`, item: { id, title: id, fixed: true, start: { at: iso(from), tz: LA }, ...(to ? { end: { at: iso(to), tz: LA } } : {}), ...o } });
const FLY = planned('fly', '10:00', '13:00', { kind: 'flight', place: { name: 'Port', ...PORT } });
const THERE = [planned('tour', '15:00', null, { place: { name: 'Old Lighthouse', ...DOCK } }), planned('walk', '16:00', null, { fixed: false, place: { name: 'Pier', ...DOCK } })];
/** @param {string} id @param {any} booking @returns {{ path: string, booking: any }} */
const booking = (id, booking) => ({ path: `/bookings/${id}.json`, booking: { id, status: 'confirmed', source: `/files/${id}.pdf`, ...booking } });
const DINNER = booking('dinner', { kind: 'restaurant', title: 'Dinner', start: { at: iso('17:00'), tz: LA }, place: { name: 'Harbor Table', ...DOCK } });
const BOOKED = booking('fly', { kind: 'flight', title: 'AN 1', start: { at: iso('10:00'), tz: LA }, end: { at: iso('13:00'), tz: LA }, place: { name: 'Port', ...PORT } });
/** The plan's rows and rides, as tripPlan gives them, and its strip from a point at a time. @param {any[]} items @param {any[]} [bookings] */
const road = (items, bookings = []) => {
  const byPath = new Map(bookings.map((b) => [b.path, b.booking]));
  const rows = planRows(items, bookings, { fallbackTz: LA });
  const rides = timedOf(items, byPath, { fallbackTz: LA }).filter((x) => x.ride);
  const all = (/** @type {string} */ hhmm, /** @type {any} */ here, /** @type {string} */ day) => routeStrip(rows, here, at(hhmm, day), 'moving-fast', Infinity, { rides });
  /** The stops the strip lists, and of them those it times as a drive (with no position, every one). */
  const listed = (/** @type {string} */ hhmm, /** @type {any} */ here, day = '2026-11-27') => all(hhmm, here, day).map((x) => x.name);
  const strip = (/** @type {string} */ hhmm, /** @type {any} */ here, day = '2026-11-27') => all(hhmm, here, day).filter((x) => !here || x.km !== null).map((x) => x.name);
  /** Whether the reminders hold back the tour at that time for a ride that has left. */
  const waits = (/** @type {string} */ hhmm) => {
    const after = /** @type {any} */ (planWatches(items, byPath, { fallbackTz: LA }).find((w) => w.id === 'plan:tour:late')?.when).after;
    return after !== null && after > at(hhmm);
  };
  return { rows, rides, listed, strip, waits };
};

test('aboard a flight, a train or a ride, what comes after it is listed with no distance until it arrives, as the reminders wait for it (from the plane: "Old Lighthouse, 804 km, 858 min"); the stop and its directions stay, as the plan can\'t say who is aboard', () => {
  for (const kind of ['flight', 'rail', 'ferry', 'bus', 'coach']) {
    const ride = { ...FLY, item: { ...FLY.item, kind } };
    for (const [what, items, bookings] of /** @type {[string, any[], any[]][]} */ ([
      ['an item', [ride, ...THERE], [DINNER]],
      ['a booking with no item', THERE, [DINNER, { ...BOOKED, booking: { ...BOOKED.booking, kind } }]],
      ['an item that may move, on its booking', [{ ...ride, item: { ...ride.item, fixed: false, booking: '/trip/bookings/fly.json' } }, ...THERE], [DINNER, { ...BOOKED, booking: { ...BOOKED.booking, kind } }]],
    ])) {
      const said = `${kind}, ${what}`;
      const { rows, rides, listed, strip, waits } = road(items, bookings);
      assert.deepEqual(strip('09:59', PLANE), ['Port', 'Old Lighthouse', 'Pier', 'Harbor Table'], `${said}: before it leaves, as ever`);
      for (const hhmm of ['10:00', '12:20', '12:59']) {
        assert.deepEqual([listed(hhmm, PLANE), strip(hhmm, PLANE), waits(hhmm)], [['Old Lighthouse', 'Pier', 'Harbor Table'], [], true], `${said}: aboard at ${hhmm}`);
        const next = nextStop(rows, PLANE, at(hhmm), 'moving-fast', { rides });
        assert.deepEqual([next?.name, next?.km, next?.minutes], ['Old Lighthouse', null, null], `${said}: what directions go to, with no minutes`);
      }
      assert.deepEqual([strip('13:00', PLANE), waits('13:00')], [['Old Lighthouse', 'Pier', 'Harbor Table'], false], `${said}: once it has arrived`);
      assert.equal(nextStop(rows, PLANE, at('13:00'), 'moving-fast', { rides })?.name, 'Old Lighthouse');
      // With no position nothing is timed from here: the next stops in order, and the sun where they are going.
      assert.deepEqual(strip('12:20', null), ['Old Lighthouse', 'Pier', 'Harbor Table'], `${said}: no position`);
      assert.deepEqual(sunPlace(null, rows, at('12:20')), DOCK);
    }
  }
});

test("the strip waits for the rides the reminders wait for, and for as long: a ride's own end (never its booking's, a return's), else its start; not for one that may move, nor for an old booking beside its rebooking", () => {
  // A flight item with its own end, on one booking for the way out and back.
  const back = { ...BOOKED, booking: { ...BOOKED.booking, end: { at: iso('20:00', '2026-12-04'), tz: LA } } };
  const out = road([{ ...FLY, item: { ...FLY.item, booking: '/trip/bookings/fly.json' } }, ...THERE], [back]);
  assert.deepEqual([out.strip('12:59', PLANE), out.strip('13:00', PLANE)], [[], ['Old Lighthouse', 'Pier']]);
  // A night train to the next morning, on a return's booking: its row has lost its own end (the booking draws its own), the ride hasn't.
  const night = planned('night', '22:00', null, { kind: 'rail', end: { at: iso('06:00', '2026-11-28'), tz: LA }, booking: '/trip/bookings/fly.json', place: { name: 'Port', ...PORT } });
  const cafe = planned('cafe', '08:00', null, { start: { at: iso('08:00', '2026-11-28'), tz: LA }, place: { name: 'Cafe', ...DOCK } });
  const slept = road([night, cafe], [{ ...back, booking: { ...back.booking, kind: 'rail', start: night.item.start } }]);
  assert.deepEqual([slept.strip('23:00', PLANE), slept.strip('05:59', PLANE, '2026-11-28'), slept.strip('06:00', PLANE, '2026-11-28')], [[], [], ['Cafe']]);
  // No end: nothing says how long it takes, so nothing waits past its start.
  const open = road([planned('fly', '10:00', null, { kind: 'flight', place: { name: 'Port', ...PORT } }), ...THERE]);
  assert.deepEqual([open.strip('10:01', PLANE), open.waits('10:01')], [['Old Lighthouse', 'Pier'], false]);
  const loose = road([{ ...FLY, item: { ...FLY.item, fixed: false } }, ...THERE]);
  assert.deepEqual([loose.strip('12:20', PLANE), loose.waits('12:20')], [['Old Lighthouse', 'Pier'], false]);
  // A flight item that takes its kind from its booking is a ride too.
  const unkinded = road([{ ...FLY, item: { ...FLY.item, kind: undefined, booking: '/trip/bookings/fly.json' } }, ...THERE], [BOOKED]);
  assert.deepEqual([unkinded.strip('12:20', PLANE), unkinded.waits('12:20')], [[], true]);
  // A bag drop with no kind on its booking, before it leaves, is none: its counter stays on the strip until it is over, and what comes after keeps its distance.
  const bag = road([planned('bag', '09:00', '09:50', { booking: '/trip/bookings/fly.json', place: { name: 'Counter', ...PORT } }), planned('tea', '09:55', null, { place: { name: 'Tea', ...PORT } })], [BOOKED]);
  assert.deepEqual([bag.strip('09:30', PORT), bag.rides.map((r) => r.path)], [['Counter', 'Tea', 'Port'], ['/bookings/fly.json']]);
  // Its end is on the end's own zone: 16:00 on New York's clock, written with no offset, is 13:00 here.
  const east = road([{ ...FLY, item: { ...FLY.item, end: { at: '2026-11-27T16:00', tz: 'America/New_York' } } }, ...THERE]);
  assert.deepEqual([east.strip('12:59', PLANE), east.strip('13:00', PLANE)], [[], ['Old Lighthouse', 'Pier']]);
  // The old booking (10:00 to 13:00) left beside the flight as it now is, at 14:00: on the way to the airport at 11:00, it and lunch are on the strip.
  const lunch = planned('lunch', '12:00', null, { place: { name: 'Lunch', ...NEPENTHE } });
  const moved = planned('new', '14:00', '17:00', { kind: 'flight', booking: '/trip/bookings/fly.json', place: { name: 'Port', ...PORT } });
  const rebooked = road([lunch, moved], [BOOKED]);
  assert.deepEqual([rebooked.listed('11:00', RIVER_INN), rebooked.strip('11:00', RIVER_INN)], [['Lunch', 'Port'], ['Lunch']]); // the port with no distance
  assert.equal(nextStop(rebooked.rows, RIVER_INN, at('12:31'), 'moving-fast', { rides: rebooked.rides })?.name, 'Port'); // still listed, and what directions go to
  // A connection where only one of the two flights has an item: from the air, its airport is no drive either.
  const hub = { name: 'Hub', ...off(DOCK, 0, -300_000) };
  const second = { ...BOOKED, path: '/bookings/on.json', booking: { ...BOOKED.booking, id: 'on', start: { at: iso('14:30'), tz: LA }, end: { at: iso('16:00'), tz: LA }, place: hub } };
  assert.deepEqual(road([FLY], [second]).strip('12:20', PLANE), []);
  assert.deepEqual(road([planned('on', '14:30', '16:00', { kind: 'flight', place: hub })], [BOOKED]).strip('12:20', PLANE), []);
  // The item at 09:00, its booking still at 10:00: the booked time keeps its place on the strip beside the item's, with no distance, until it is left.
  const early = road([planned('early', '09:00', '12:00', { kind: 'flight', booking: '/trip/bookings/fly.json', place: { name: 'Port', ...PORT } }), ...THERE], [BOOKED]);
  assert.deepEqual([early.listed('09:30', RIVER_INN), early.listed('10:30', RIVER_INN)], [['Port'], []]); // the rest are more than a day's drive from there
  assert.deepEqual([early.strip('09:30', RIVER_INN), early.strip('10:30', RIVER_INN)], [[], []]);
  // What began before the ride left doesn't wait for it.
  assert.deepEqual(road([planned('market', '09:45', '10:30', { place: { name: 'Market', ...RIVER_INN } }), FLY]).strip('10:05', BIXBY), ['Market']);
});

test("a ride of more than a day from its start to its end isn't under way on the strip: a round trip written as one item took the distances away for the whole stay; a 19 hour flight still holds them, and the reminders hold by the same rule (timedOf)", () => {
  /** A flight item with a start and an end of its own, and a stop where it goes. */
  const trip = (/** @type {string} */ leaves, /** @type {string} */ lands, /** @type {string} */ stop) => {
    const items = [{ ...FLY, item: { ...FLY.item, start: { at: leaves, tz: LA }, end: { at: lands, tz: LA } } },
      planned('tour', '15:00', null, { start: { at: stop, tz: LA }, place: { name: 'Old Lighthouse', ...DOCK } })];
    return { ...road(items), items };
  };
  const near = off(DOCK, 0, -30_000);
  // Out on the 20th, back on the 27th: on the 24th, there, the stop is a drive, and its reminders wait for nothing.
  const week = trip(iso('10:00', '2026-11-20'), iso('20:00', '2026-11-27'), iso('15:00', '2026-11-24'));
  assert.deepEqual(week.strip('09:00', near, '2026-11-24'), ['Old Lighthouse']);
  const late = /** @type {any} */ (planWatches(week.items, new Map(), { fallbackTz: LA }).find((w) => w.id === 'plan:tour:late')?.when);
  assert.equal(late.after, null);
  // 19 hours, the longest scheduled flights: held until it lands.
  const long = trip(iso('10:00'), iso('05:00', '2026-11-28'), iso('08:00', '2026-11-28'));
  assert.deepEqual([long.listed('04:59', near, '2026-11-28'), long.strip('04:59', near, '2026-11-28'), long.strip('05:00', near, '2026-11-28')], [['Old Lighthouse'], [], ['Old Lighthouse']]);
  // A day exactly is still a ride; a minute more is not.
  const day = trip(iso('10:00'), iso('10:00', '2026-11-28'), iso('15:00', '2026-11-28'));
  assert.deepEqual(day.strip('09:00', near, '2026-11-28'), []);
  const over = trip(iso('10:00'), iso('10:01', '2026-11-28'), iso('15:00', '2026-11-28'));
  assert.deepEqual(over.strip('09:00', near, '2026-11-28'), ['Old Lighthouse']);
  // A round trip held as one booking, with no item: the same.
  const round = road([planned('tour', '15:00', null, { start: { at: iso('15:00', '2026-11-28'), tz: LA }, place: { name: 'Old Lighthouse', ...DOCK } })],
    [{ ...BOOKED, booking: { ...BOOKED.booking, start: { at: iso('10:00', '2026-11-20'), tz: LA }, end: { at: iso('20:00', '2026-11-27'), tz: LA } } }]);
  assert.deepEqual(round.strip('09:00', near, '2026-11-24'), ['Old Lighthouse']);
  // An all-day item linked to a ride's booking has no moment to leave at: not behind You from midnight.
  const ferry = { path: '/bookings/ferry.json', booking: { id: 'ferry', kind: 'ferry', status: 'unverified', unsure: [], title: 'Bay ferry', start: { at: iso('10:00'), tz: LA }, end: { at: iso('11:00'), tz: LA } } };
  const all = road([planned('day', '00:00', null, { title: 'Ferry day', kind: 'all-day', booking: ferry.path, place: { name: 'Pier', ...DOCK } })], [ferry]);
  assert.deepEqual(dayStrip(all.rows, all.rows, near, at('07:00'), 'moving-fast', { rides: all.rides }).behind, []);
});

test("a prepared day's strip from aboard: the airport they left is behind, not first below You, and what waits for the ride is listed with no distance, not among the stops ahead", () => {
  const piece = { path: '/plan/tour.json', item: { ...THERE[0].item, piece: 'The light was lit in 1889.' } };
  const { rows, rides } = road([FLY, piece, THERE[1]]);
  const numbered = [...stopNumbers(planDays(rows, {}).days[0].rows).keys()];
  const strip = (/** @type {string} */ hhmm) => {
    const x = dayStrip(rows, numbered, PLANE, at(hhmm), 'moving-fast', { rides });
    return [ids(x.behind), x.ahead.map((s) => s.row.item.id), ids(x.other)];
  };
  assert.deepEqual(strip('09:30'), [[], ['fly', 'tour', 'walk'], []]);
  assert.deepEqual(strip('12:20'), [['fly'], [], ['tour', 'walk']]);
  assert.deepEqual(strip('13:01'), [['fly'], ['tour', 'walk'], []]);
});

test('a trip read for Driving carries its rides: the fixed items and the booked ones with no item, in start order', async () => {
  const ws = new Workspace(createMemoryStore());
  await ensureBaseScopes(ws);
  const trip = await createTrip(ws, { title: 'A' });
  await ws.write(trip, '/plan/fly.json', FLY.item, { author: 'user' });
  await ws.write(trip, '/plan/tour.json', THERE[0].item, { author: 'user' });
  await ws.write(trip, '/bookings/train.json', { ...BOOKED.booking, kind: 'rail', title: 'Train', start: { at: iso('18:00'), tz: LA }, end: { at: iso('19:00'), tz: LA } }, { author: 'user' });
  const { rides } = await tripPlan(ws, trip, 'UTC');
  assert.deepEqual(rides.map((r) => [r.path, r.at, r.end, r.booked]), [['/plan/fly.json', at('10:00'), at('13:00'), undefined], ['/bookings/train.json', at('18:00'), at('19:00'), true]]);
});

test('the sun is worked out where the user is, else at the next stop with a place, else nowhere', () => {
  assert.deepEqual(sunPlace(RIVER_INN, ROWS, at('09:00')), RIVER_INN);
  assert.deepEqual(sunPlace(null, ROWS, at('11:00')), NEPENTHE);
  assert.equal(sunPlace(null, ROWS, at('23:00')), null);
});

test("an end with no offset and no zone of its own is read on the start's zone, as the Plan and the reminders read it (the second review)", () => {
  // Starts 09:45 in Big Sur; its end "10:30", written bare: 10:30 there, so at 10:20 it isn't over (read as UTC, it ended at 02:30).
  const rows = planRows([{ path: '/plan/x.json', item: { id: 'x', title: 'Walk', fixed: false, start: { at: iso('09:45'), tz: LA }, end: { at: iso('10:30').slice(0, 16) } } }], [], { fallbackTz: LA });
  assert.deepEqual(ids(upcoming(rows, at('10:20'))), ['x']);
  assert.deepEqual(ids(upcoming(rows, at('10:31'))), []);
});

test("an item that ends on a later day than it starts is two rows, each lasting half an hour as a row with no end does; one within a day lasts to its end", () => {
  // The Next line's e2e test failed in CI at 00:09 UTC: its 10-minute item crossed midnight, so its start row stayed 20 minutes after its end.
  const tea = (/** @type {string} */ start, /** @type {string} */ end) => planRows([{ path: '/plan/tea.json', item: { id: 'tea', title: 'Tea', fixed: true, start: { at: start, tz: LA }, end: { at: end, tz: LA } } }], [], { fallbackTz: LA });
  const next = (/** @type {import('../../src/core/plan.js').PlanRow[]} */ rows, /** @type {string} */ hhmm, /** @type {string} */ day) => upcoming(rows, at(hhmm, day)).map((r) => r.from);
  // 23:55 to 00:05 the day after: the Plan draws its start (without its end), and its end as a row of its own.
  const crossing = tea(iso('23:55', '2026-11-27'), iso('00:05', '2026-11-28'));
  assert.deepEqual(crossing.map((r) => r.from), ['item', 'end']);
  assert.deepEqual(next(crossing, '23:56', '2026-11-27'), ['item', 'end']);
  assert.deepEqual(next(crossing, '00:10', '2026-11-28'), ['item', 'end'], 'five minutes after its end, the start row is still there (half an hour from the start), and first');
  assert.deepEqual(next(crossing, '00:26', '2026-11-28'), ['end'], 'the start row is over; the end row lasts half an hour from the end');
  assert.deepEqual(next(crossing, '00:36', '2026-11-28'), []);
  // The same ten minutes within a day is one row, over at its end.
  const within = tea(iso('23:30', '2026-11-27'), iso('23:40', '2026-11-27'));
  assert.deepEqual(within.map((r) => r.from), ['item']);
  assert.deepEqual(next(within, '23:40', '2026-11-27'), ['item']);
  assert.deepEqual(next(within, '23:41', '2026-11-27'), []);
});

test("the Next line moves on as a flight, a train or a ride arrives: its Arrive hid the taxi after it for half an hour, past the taxi's own time", () => {
  for (const kind of ['flight', 'rail', 'ferry', 'bus', 'coach']) {
    const rows = planRows([{ path: '/plan/taxi.json', item: { id: 'taxi', title: 'Taxi', kind: 'car', fixed: true, start: { at: iso('12:20'), tz: LA } } }],
      [{ path: '/bookings/f.json', booking: { id: 'f', kind, status: 'confirmed', source: '/files/f.pdf', title: 'F', start: { at: iso('09:05'), tz: LA }, end: { at: iso('11:50'), tz: LA } } }], { fallbackTz: LA });
    const next = (/** @type {string} */ hhmm) => upcoming(rows, at(hhmm), 1).map((r) => [r.from, r.item.title]);
    assert.deepEqual(next('09:35'), [['booking', 'F']], kind);
    assert.deepEqual(next('09:36'), [['end', 'F']], kind);
    assert.deepEqual(next('11:50'), [['end', 'F']], kind);
    assert.deepEqual(next('11:51'), [['item', 'Taxi']], kind);
  }
});

test("today is live mode's: a simulation's clock and zone while one runs, so the Itinerary's today follows it", () => {
  const sim = { clock: { now: () => Date.parse('2030-11-27T07:30:00Z') }, timeZone: () => LA };
  assert.equal(nowOf(sim), Date.parse('2030-11-27T07:30:00Z'));
  assert.equal(todayOf(sim), '2030-11-26'); // still the evening before, where the simulation is
  assert.equal(todayOf({ ...sim, timeZone: () => 'Asia/Tokyo' }), '2030-11-27');
});

test('today without live mode is the phone\'s own', () => {
  assert.equal(todayOf(undefined), dayIn(Date.now(), deviceZone()));
});

const go = { activity: 'moving-fast', was: 'walking', screens: [], on: true, hash: '#/trips', typing: false, trip: 'trip-a', same: false };
test('moving fast begins: Driving takes over from home, the conversation and the Itinerary', () => {
  for (const hash of ['', '#/trips', '#/talk', '#/plan', '#/trip/trip-a/plan']) assert.equal(takeover({ ...go, hash }), '#/drive', hash);
});
test('#/now is no screen to take over from (Now went in timeline stage 8; the shell sends it to the Itinerary first)', () => {
  assert.equal(takeover({ ...go, hash: '#/now' }), null);
});
test('it stays put elsewhere, while typing, with GPS off, and with nothing open', () => {
  for (const o of [{ hash: '#/settings' }, { hash: '#/trip/trip-a' }, { hash: '#/drive' }, { typing: true }, { on: false }, { trip: null }]) assert.equal(takeover({ ...go, ...o }), null);
});
test('once: a drive already going takes nobody over', () => {
  assert.equal(takeover({ ...go, was: 'moving-fast' }), null);
});
test('moving fast starting again after a light is the same drive: Driving, or a plugin\'s screen for moving fast, does not take over again', () => {
  assert.equal(takeover({ ...go, same: true }), null);
  const screens = [{ pluginId: 'p', item: { id: 's', homeFor: 'moving-fast' } }];
  assert.equal(takeover({ ...go, screens }), '#/ext/p/s');
  assert.equal(takeover({ ...go, screens, same: true }), null);
  const walking = [{ pluginId: 'p', item: { id: 's', homeFor: 'walking' } }];
  assert.equal(takeover({ ...go, activity: 'walking', was: 'still', screens: walking, same: true }), '#/ext/p/s', 'the rule is about driving');
});
test("a plugin's screen for the activity takes over, with no trip open too", () => {
  const screens = [{ pluginId: 'p', item: { id: 's', homeFor: 'walking' } }];
  assert.equal(takeover({ ...go, activity: 'walking', was: 'still', screens, trip: null }), '#/ext/p/s');
});
test('← on Driving: Trips by name, anywhere else as Back, and Trips when nothing says where it was entered from', () => {
  assert.deepEqual(driveBack(undefined), { href: '#/trips', label: 'Trips' });
  assert.deepEqual(driveBack('#/trips'), { href: '#/trips', label: 'Trips' });
  assert.deepEqual(driveBack('#/trip/trip-a/plan'), { href: '#/trip/trip-a/plan', label: 'Back' });
});

test('Driving shows the trip in play (live mode falls back to the open one), else nothing', () => {
  assert.equal(drivingTrip({ live: { play: 'trip-a' }, agent: { trip: 'trip-chat' } }), 'trip-a');
  assert.equal(drivingTrip({ live: { play: null }, agent: { trip: 'trip-chat' } }), null);
  assert.equal(drivingTrip({}), null);
});

/** Driving's ctx, with an agent that records. @param {string | null} target @param {{ koeState?: string, sessionOpen?: boolean }} [o] */
async function asking(target, { koeState = 'off', sessionOpen = false } = {}) {
  const ws = new Workspace(createMemoryStore());
  await ensureBaseScopes(ws);
  /** @type {any[]} */
  const did = [];
  const agent = {
    target, koeState, sessionOpen,
    async open(/** @type {string} */ id) { did.push(['open', id, (await readAppSettings(ws)).activeTrip]); agent.target = id; },
    send(/** @type {string} */ text, /** @type {any} */ o) { did.push(['send', text, o, agent.target]); },
  };
  return { ctx: { ws, agent, live: { play: 'trip-a' } }, did };
}

test("a quick ask from a quick chat opens the trip first, saved as the open one, then asks there", async () => {
  const { ctx, did } = await asking('trip-chat');
  await askIn(ctx, 'Fuel?');
  assert.deepEqual(did, [['open', 'trip-a', 'trip-a'], ['send', 'Fuel?', { chose: true }, 'trip-a']]);
});

test('a quick ask in the trip already open just asks', async () => {
  const { ctx, did } = await asking('trip-a');
  await askIn(ctx, 'Fuel?');
  assert.deepEqual(did, [['send', 'Fuel?', { chose: true }, 'trip-a']]);
});

test('a quick ask over an open live session goes to the open conversation: opening would close the session', async () => {
  const { ctx, did } = await asking('trip-chat', { koeState: 'live', sessionOpen: true });
  await askIn(ctx, 'Fuel?');
  assert.deepEqual(did, [['send', 'Fuel?', { chose: true }, 'trip-chat']]);
});

test("Koe being live isn't a session: with none open, the quick ask opens the trip first", async () => {
  const { ctx, did } = await asking('trip-chat', { koeState: 'live', sessionOpen: false });
  await askIn(ctx, 'Fuel?');
  assert.deepEqual(did, [['open', 'trip-a', 'trip-a'], ['send', 'Fuel?', { chose: true }, 'trip-a']]);
});

test("a trip that doesn't open leaves nothing asked: the failure reaches the caller, which says so", async () => {
  const { ctx, did } = await asking('trip-chat');
  ctx.agent.open = async () => { throw new Error('no'); };
  await assert.rejects(askIn(ctx, 'Fuel?'), /no/);
  assert.deepEqual(did, []);
});


// Plan ahead, part 1 (§3, §7.3): a spot has no stay, and directions go to the next stop that isn't one. Made-up places.
const SPOTS = planRows([
  { path: '/plan/kestrel.json', item: { id: 'kestrel', title: 'Kestrel Bridge', kind: 'spot', fixed: false, start: { at: iso('09:20'), tz: LA }, place: { name: 'Kestrel Bridge', ...off(BIXBY, 0, -2000) }, piece: 'Look left.' } },
  { path: '/plan/gull.json', item: { id: 'gull', title: 'Gull Point', kind: 'spot', fixed: false, start: { at: iso('09:35'), tz: LA }, place: { name: 'Gull Point', ...off(BIXBY, 0, -6000) } } },
  { path: '/plan/hollow.json', item: { id: 'hollow', title: 'Hollow Creek viewpoint', kind: 'spot', fixed: false, start: { at: iso('10:10'), tz: LA }, place: { name: 'Hollow Creek viewpoint', ...off(BIXBY, 0, -12000) }, piece: 'The creek.' } },
  { path: '/plan/diner.json', item: { id: 'diner', title: 'Lunch at Cliffside Diner', fixed: true, start: { at: iso('12:00'), tz: LA }, end: { at: iso('13:00'), tz: LA }, place: { name: 'Cliffside Diner', ...NEPENTHE } } },
], [], { fallbackTz: LA });

test("a spot is over as any item is (its end, or half an hour after its start: its time is a guess, a few minutes early or late the usual case), and at once when its circle fired (the passed set from live mode); a row with no moment to pass is never over, a piece on it or not (plan ahead, §3)", () => {
  const [kestrel, gull, , diner] = SPOTS;
  const passed = new Set(['/trip/plan/kestrel.json']);
  assert.equal(over(kestrel), at('09:50')); // 09:20 and half an hour: not over at its start
  assert.equal(over(kestrel, { passed }), -Infinity);
  assert.equal(over(gull, { passed }), at('10:05')); // another spot's circle fired, not this one's
  assert.equal(over(diner, { passed: new Set(['/trip/plan/diner.json']) }), at('13:00')); // only a spot is passed
  assert.deepEqual(ids(upcoming(SPOTS, at('09:10'))), ['kestrel', 'gull', 'hollow', 'diner']);
  assert.deepEqual(ids(upcoming(SPOTS, at('09:10'), 4, { passed })), ['gull', 'hollow', 'diner']);
  // Behind the time written (Kestrel Bridge, 09:20): a minute, or 25, and the spot is still ahead until its circle fires or half an hour after its time.
  assert.deepEqual(ids(upcoming(SPOTS, at('09:21'))), ['kestrel', 'gull', 'hollow', 'diner']);
  assert.deepEqual(ids(upcoming(SPOTS, at('09:45'))), ['kestrel', 'gull', 'hollow', 'diner']);
  assert.deepEqual(ids(upcoming(SPOTS, at('09:51'))), ['gull', 'hollow', 'diner']);
  assert.deepEqual(routeStrip(SPOTS, BIXBY, at('09:10'), 'moving-fast', 3, { passed }).map((x) => x.name), ['Gull Point', 'Hollow Creek viewpoint', 'Cliffside Diner']);
  // isOver: the one answer for the rows Driving draws behind You and the Itinerary marks "Not heard": a row with a moment, and over it.
  assert.equal(isOver(kestrel, at('09:49')), false);
  assert.equal(isOver(kestrel, at('09:51')), true);
  assert.equal(isOver(kestrel, at('09:15'), { passed }), true);
  // A row with no moment to pass is never over, a piece on it or not (the Itinerary's "No time yet" tab would say "Not heard").
  const untimed = planRows([
    { path: '/plan/idea.json', item: { id: 'idea', title: 'A walk by the cove', fixed: false, piece: 'The cove is quiet at this hour.' } },
    { path: '/plan/rest.json', item: { id: 'rest', title: 'A rest', fixed: false } },
  ], [], { fallbackTz: LA });
  assert.equal(untimed.length, 2);
  for (const r of untimed) {
    assert.equal(r.at, null);
    assert.equal(isOver(r, at('12:00')), false, r.item.id);
  }
});

test("nextStop: the next stop ahead that isn't a spot, past the strip's own three, for directions and \"How long?\" (plan ahead, §7.3)", () => {
  // Three spots ahead: the strip's three are all spots, and the directions still go to the diner.
  assert.deepEqual(routeStrip(SPOTS, BIXBY, at('09:00'), 'moving-fast').map((x) => x.row.item.id), ['kestrel', 'gull', 'hollow']);
  const next = nextStop(SPOTS, BIXBY, at('09:00'), 'moving-fast');
  assert.equal(next?.name, 'Cliffside Diner');
  assert.deepEqual(next?.place, NEPENTHE);
  assert.equal(nextStop(SPOTS, BIXBY, at('13:01'), 'moving-fast'), null);
  assert.equal(nextStop(ROWS, RIVER_INN, at('09:00'), 'moving-fast')?.name, 'Bixby Creek Bridge');
});

test("rows with the same start time come in the Itinerary's order, by title: the strip, Directions and its numbers agree (plan ahead, §7.3)", () => {
  const rows = planRows([
    { path: '/plan/museum.json', item: { id: 'museum', title: 'Museum', fixed: false, start: { at: iso('12:00'), tz: LA }, place: { name: 'Museum', ...off(BIXBY, 0, -3000) }, piece: 'The bones are on the first floor.' } },
    { path: '/plan/lunch.json', item: { id: 'lunch', title: 'Lunch', fixed: false, start: { at: iso('12:00'), tz: LA }, place: { name: 'Lunch spot', ...off(BIXBY, 0, -4000) } } },
  ], [], { fallbackTz: LA });
  const today = planDays(rows, {}).days[0].rows;
  assert.deepEqual([...stopNumbers(today)].map(([r, n]) => [r.item.id, n]), [['lunch', 1], ['museum', 2]]);
  assert.deepEqual(ids(upcoming(rows, at('09:00'))), ['lunch', 'museum']);
  assert.deepEqual(routeStrip(rows, BIXBY, at('09:00'), 'moving-fast').map((x) => x.row.item.id), ['lunch', 'museum']);
  assert.equal(nextStop(rows, BIXBY, at('09:00'), 'moving-fast')?.row.item.id, 'lunch');
});

test("a prepared day's strip: rows that are over are behind, the rows the road keeps are ahead, and a row that is neither (a stop a flight away, an all-day item with a place) goes after them with no distance; a spot is still ahead until half an hour after its time (the 10:00 case), and another day's row, however near, is not on today's strip (plan ahead, §7.3)", () => {
  const far = { name: 'Harbor Hotel, Test Island', lat: 21.3, lng: -157.85 }; // far across the water: more than a day's drive from the coast
  const rows = planRows([
    { path: '/plan/gull.json', item: { id: 'gull', title: 'Gull Point', kind: 'spot', fixed: false, start: { at: iso('09:35'), tz: LA }, place: { name: 'Gull Point', ...off(BIXBY, 0, -6000) }, piece: 'The seals haul out below.' } },
    { path: '/plan/park.json', item: { id: 'park', title: 'Theme park', kind: 'all-day', fixed: false, start: { at: iso('00:00'), tz: LA }, place: { name: 'Theme Park', ...off(BIXBY, 0, -9000) } } },
    { path: '/plan/diner.json', item: { id: 'diner', title: 'Lunch at Cliffside Diner', fixed: true, start: { at: iso('12:00'), tz: LA }, end: { at: iso('13:00'), tz: LA }, place: { name: 'Cliffside Diner', ...NEPENTHE } } },
    { path: '/plan/hotel.json', item: { id: 'hotel', title: 'Hotel', fixed: true, start: { at: iso('17:00'), tz: LA }, place: far } },
    // Tomorrow's, within reach: another day's row is not on today's strip, however near.
    { path: '/plan/cove.json', item: { id: 'cove', title: 'Cove walk', fixed: false, start: { at: iso('09:00', '2026-11-28'), tz: LA }, place: { name: 'Quiet Cove', ...off(BIXBY, 0, -4000) } } },
  ], [], { fallbackTz: LA });
  const numbered = [...stopNumbers(planDays(rows, {}).days[0].rows).keys()];
  assert.deepEqual(numbered.map((r) => r.item.id), ['park', 'gull', 'diner', 'hotel']);
  /** @param {number} when @param {any} [o] */
  const strip = (when, o) => {
    const x = dayStrip(rows, numbered, BIXBY, when, 'moving-fast', o);
    return { behind: ids(x.behind), ahead: x.ahead.map((s) => s.row.item.id), other: ids(x.other) };
  };
  // Mid-morning: nothing is over; the all-day item and the hotel across the water are neither over nor ahead.
  assert.deepEqual(strip(at('09:00')), { behind: [], ahead: ['gull', 'diner'], other: ['park', 'hotel'] });
  // Behind the time written (Gull Point, 09:35): 15 minutes, or 25, and it is still ahead until its circle fires or half an hour after its time.
  assert.deepEqual(strip(at('09:50')), { behind: [], ahead: ['gull', 'diner'], other: ['park', 'hotel'] });
  assert.deepEqual(strip(at('10:00')), { behind: [], ahead: ['gull', 'diner'], other: ['park', 'hotel'] });
  assert.deepEqual(strip(at('10:06')), { behind: ['gull'], ahead: ['diner'], other: ['park', 'hotel'] });
  assert.deepEqual(strip(at('09:00'), { passed: new Set(['/trip/plan/gull.json']) }), { behind: ['gull'], ahead: ['diner'], other: ['park', 'hotel'] });
  // Afternoon: the diner is over (an hour long); the all-day item is never behind.
  assert.deepEqual(strip(at('13:01')), { behind: ['gull', 'diner'], ahead: [], other: ['park', 'hotel'] });
  // The rows ahead carry their distance; the others none.
  assert.ok(dayStrip(rows, numbered, BIXBY, at('09:00'), 'moving-fast').ahead.every((s) => s.km !== null));
  // With no position, every stop that is ahead is ahead (no day's drive to measure from), and an all-day item is still neither.
  const lost = dayStrip(rows, numbered, null, at('09:00'), 'unknown');
  assert.deepEqual([ids(lost.behind), lost.ahead.map((s) => s.row.item.id), ids(lost.other)], [[], ['gull', 'diner', 'hotel'], ['park']]);
});

test("a prepared day's strip: a flight, train or ride is behind from its departure, under way too: a booking's start row, and a red-eye's (plan ahead, §7.3)", () => {
  const airport = { name: 'Test Airport', ...off(BIXBY, 0, -3000) };
  const rows = planRows([
    { path: '/plan/coffee.json', item: { id: 'coffee', title: 'Coffee at the airport', fixed: false, start: { at: iso('05:15'), tz: LA }, place: { name: 'Airport Cafe', ...off(BIXBY, 0, -3100) }, piece: 'The cafe opens early.' } },
        { path: '/plan/red-eye.json', item: { id: 'red-eye', title: 'Night train', kind: 'rail', fixed: true, start: { at: iso('22:00'), tz: LA }, end: { at: iso('06:00', '2026-11-28'), tz: LA }, place: { name: 'Test Station', ...off(BIXBY, 0, -2500) } } },
  ], [
    // A booked flight with no plan item: its start row (departure at 06:00, no end of its own) and an end row at 09:30.
    { path: '/bookings/first.json', booking: { id: 'first', kind: 'flight', status: 'confirmed', source: '/files/first.pdf', title: 'Morning flight', start: { at: iso('06:00'), tz: LA }, end: { at: iso('09:30'), tz: LA }, place: airport } },
  ], { fallbackTz: LA });
  const numbered = [...stopNumbers(planDays(rows, {}).days[0].rows).keys()];
  assert.deepEqual(numbered.map((r) => r.item.title), ['Coffee at the airport', 'Morning flight', 'Night train']);
  /** @param {number} when */
  const strip = (when) => {
    const x = dayStrip(rows, numbered, BIXBY, when, 'moving-fast');
    return { behind: x.behind.map((r) => r.item.title), ahead: x.ahead.map((s) => s.row.item.title), other: x.other.map((r) => r.item.title) };
  };
  // Before it leaves, the flight is ahead; from its departure on it is behind: at that minute, under way, and landed.
  assert.deepEqual(strip(at('05:30')), { behind: [], ahead: ['Coffee at the airport', 'Morning flight', 'Night train'], other: [] });
  for (const when of ['06:00', '06:45', '09:31']) assert.deepEqual(strip(at(when)), { behind: ['Coffee at the airport', 'Morning flight'], ahead: ['Night train'], other: [] }, when);
  // A red-eye (a plan item over two days): behind from its departure, that evening and the next morning.
  for (const when of [at('23:30'), at('06:01', '2026-11-28')]) assert.deepEqual(strip(when), { behind: ['Coffee at the airport', 'Morning flight', 'Night train'], ahead: [], other: [] });
});

test("an item with no end that starts with its booking is on till the booking ends, on the screens as in Shiori's list: a concert at 20:00, booked till 22:30, was over at 20:30 on the Next line and behind You on Driving, while she said they were at it", async () => {
  const hall = { name: 'Harbor Hall', ...BIXBY };
  const concert = { path: '/plan/concert.json', item: { id: 'concert', title: 'Concert', kind: 'event', fixed: true, booking: '/trip/bookings/hall.json', start: { at: iso('20:00'), tz: LA }, place: hall } };
  const hallBooked = booking('hall', { kind: 'event', title: 'Concert', start: { at: iso('20:00'), tz: LA }, end: { at: iso('22:30'), tz: LA }, place: hall });
  const late = { path: '/plan/late.json', item: { id: 'late', title: 'Late supper', fixed: false, start: { at: iso('22:45'), tz: LA }, place: { name: 'Pier Table', ...BIXBY } } };
  const rows = planRows([concert, late], [hallBooked], { fallbackTz: LA });
  // The one row the Itinerary draws of it says until when, and every reader of that row goes by it.
  assert.deepEqual(rows.map((r) => [r.item.title, r.time, r.end]), [['Concert', '20:00', '22:30'], ['Late supper', '22:45', '']]);
  assert.deepEqual(upcoming(rows, at('20:45'), 1).map((r) => r.item.id), ['concert']);
  assert.deepEqual(upcoming(rows, at('22:31'), 1).map((r) => r.item.id), ['late']);
  assert.equal(isOver(rows[0], at('20:45')), false);
  assert.deepEqual(ids(dayStrip(rows, rows, BIXBY, at('20:45'), 'still').behind), []);
  // Her list, at the same moment, of the same files.
  const ws = new Workspace(createMemoryStore());
  await ensureBaseScopes(ws);
  const trip = await createTrip(ws, { title: 'A' });
  for (const { path, item } of [concert, late]) await ws.write(trip, path, item, { author: 'user' });
  await ws.write(trip, hallBooked.path, hallBooked.booking, { author: 'user' });
  for (const hhmm of ['20:45', '22:31']) {
    const hers = (await nextPlanItems(ws, trip, at(hhmm), { fallbackTz: LA })).filter((r) => r.length > 1).map((r) => r[1]);
    const screens = upcoming((await tripPlan(ws, trip, LA)).rows, at(hhmm)).map((r) => `${r.item.title} (${r.item.place.name})`);
    assert.deepEqual(hers, screens, hhmm);
  }
  // A booking whose end is a row of its own gives its item's row none: a pass of days, a ferry (its Arrive), a stay's check-out, a car's return.
  for (const [kind, end, more] of /** @type {[string, string, string][]} */ ([['event', iso('22:00', '2026-11-29'), 'end'], ['ferry', iso('21:30'), 'end'], ['lodging', iso('11:00', '2026-11-28'), 'end'], ['car', iso('10:00', '2026-11-29'), 'end']])) {
    const split = planRows([{ ...concert, item: { ...concert.item, kind } }], [{ ...hallBooked, booking: { ...hallBooked.booking, kind, end: { at: end, tz: LA } } }], { fallbackTz: LA });
    assert.deepEqual(split.filter((r) => r.from !== 'line').map((r) => [r.from, r.end]), [['item', ''], [more, '']], kind);
    assert.equal(isOver(split[0], at('20:31')), true, `${kind}: its start row gives way to its end's, half an hour in`);
  }
  // Nor does one with an end of its own, or one that starts at another time than its booking (a dinner on the inn's), take the booking's.
  const own = planRows([{ ...concert, item: { ...concert.item, end: { at: iso('21:00'), tz: LA } } }], [hallBooked], { fallbackTz: LA });
  assert.deepEqual(own.map((r) => r.end), ['21:00']);
  const other = planRows([{ ...concert, item: { ...concert.item, start: { at: iso('19:00'), tz: LA } } }], [hallBooked], { fallbackTz: LA });
  assert.deepEqual(other.map((r) => r.end), ['']);
});

test("a time with no zone annai knows and no offset is over when the Plan draws it so, on the trip's clock (an imported item's bare end was read as UTC's: a walk drawn 09:45-10:30 was over at once)", () => {
  const rows = planRows([{ path: '/plan/x.json', item: { id: 'x', title: 'Walk', fixed: false, start: { at: iso('09:45'), tz: 'Pacific' }, end: { at: '2026-11-27T10:30' } } }], [], { fallbackTz: LA });
  assert.deepEqual(rows.map((r) => [r.time, r.end]), [['09:45', '10:30']]);
  assert.equal(over(rows[0]), at('10:30'));
});

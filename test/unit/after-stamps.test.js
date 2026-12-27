import { test } from 'node:test';
import assert from 'node:assert/strict';
import './screen-kit.js'; // for the Recap screen, imported in its test
import { stampsOf, stampLabel, isArrival, stampCount } from '../../src/core/after/stamps.js';
import { meters } from '../../src/core/live/geo.js';
import { liveKit, at, iso, off, LA, MONTEREY, RIVER_INN, NEPENTHE, MCWAY, HEARST } from './live-kit.js';

const fired = (/** @type {string} */ hhmm, /** @type {any} */ data, day = '2026-11-27') => ({ ts: at(hhmm, day), data });
const place = (/** @type {string | undefined} */ name, /** @type {{ lat: number, lng: number }} */ p) => ({ ...(name ? { name } : {}), lat: p.lat, lng: p.lng });

test('each arrival at a named place earns a stamp, one a place a day, oldest first (spec §13)', () => {
  const log = [
    fired('11:00', { type: 'plan', event: 'linger', place: place('Big Sur River Inn', RIVER_INN) }),
    fired('09:40', { type: 'plan', event: 'arrived', watch: 'plan:nepenthe:arrived', place: place('Nepenthe', NEPENTHE) }),
    fired('09:41', { type: 'arrived', place: place('Nepenthe', NEPENTHE) }), // the same visit, by Shiori's watch
    fired('10:30', { type: 'arrived', place: place(undefined, MCWAY) }), // nowhere named: no stamp
    fired('11:30', { type: 'plan', event: 'leave', place: place('Hearst Castle', MCWAY) }), // not an arrival
    fired('08:00', { type: 'plan', event: 'arrived', place: place('Nepenthe', NEPENTHE) }, '2026-11-28'), // the next day: another
    { ts: at('12:00'), data: { type: 'arrived', place: { name: 'Broken', lat: 'x', lng: 1 } } },
    { ts: at('12:01') }, { ts: at('12:02'), data: null },
  ];
  assert.deepEqual(stampsOf(log, LA).map((s) => [s.name, new Date(s.at).toISOString()]), [
    ['Nepenthe', '2026-11-27T17:40:00.000Z'],
    ['Big Sur River Inn', '2026-11-27T19:00:00.000Z'],
    ['Nepenthe', '2026-11-28T16:00:00.000Z'],
  ]);
  assert.equal(isArrival({ type: 'plan', event: 'late' }), false);
  assert.equal(isArrival(undefined), false);
});

test("a stamp's words: the first word, two when the first is short, two characters of a Japanese name", () => {
  assert.equal(stampLabel('Bixby Creek Bridge'), 'Bixby');
  assert.equal(stampLabel('Big Sur River Inn'), 'Big Sur');
  assert.equal(stampLabel('San Simeon pier'), 'San Simeon');
  assert.equal(stampLabel('伏見稲荷大社'), '伏見');
  assert.equal(stampLabel('Cambria Pines Lodge'), 'Cambria');
  assert.equal(stampLabel('Llanfairpwllgwyngyll'), 'Llanfairpwll');
  assert.equal(stampLabel('Kiyomizu-dera'), 'Kiyomizu'); // a hyphen parts words too
  assert.equal(stampLabel('  '), '');
});

test('live mode names an arrival as it fires: a stop at a place of an item with no time within 300 m, which nobody is told of, else a place the offline pack names (spec §13)', async () => {
  const k = await liveKit({ plan: { castle: { title: 'Castle tour', fixed: false, start: { at: iso('16:00'), tz: LA }, place: { name: 'Hearst Castle', ...HEARST } }, nepenthe: { title: 'Nepenthe, some day', fixed: false, place: { name: 'Nepenthe', ...NEPENTHE } } } });
  k.live.namers.push((p) => (meters(p, RIVER_INN) <= 500 ? { name: 'Big Sur River Inn', m: meters(p, RIVER_INN) } : null));
  await k.drive(MONTEREY, RIVER_INN, at('09:00'), at('09:40'));
  await k.stay(RIVER_INN, at('09:40'), at('10:02'));
  await k.drive(RIVER_INN, NEPENTHE, at('10:02:10'), at('10:12'));
  await k.stay(NEPENTHE, at('10:12'), at('10:34'));
  await k.drive(NEPENTHE, MCWAY, at('10:34:10'), at('10:50'));
  await k.stay(MCWAY, at('10:50'), at('11:12'));
  const names = (await k.events(['trigger.fired'])).filter((e) => e.data.event === 'linger').map((e) => e.data.place.name ?? null);
  assert.deepEqual(names, ['Big Sur River Inn', 'Nepenthe', null]);
  // Stopping at a place of the plan isn't "somewhere that isn't on the plan": only the two others woke her.
  assert.equal(k.agent.wakes.filter((/** @type {any} */ w) => /isn't on the plan/.test(w.text)).length, 2);
  assert.equal(k.agent.wakes.filter((/** @type {any} */ w) => /place of the plan/.test(w.text)).length, 0);
});

test("a stop by a plan place that no plan place names earns no stamp of the offline pack's: parked 400 m from the lunch, the post office there would be a second one for that visit", async () => {
  const k = await liveKit({ plan: { lunch: { title: 'Lunch', fixed: false, start: { at: iso('12:00'), tz: LA }, place: { name: 'Nepenthe', ...NEPENTHE } } } });
  k.live.namers.push(() => ({ name: 'Post Office', m: 10 }));
  const parked = off(NEPENTHE, 0, 400);
  await k.drive(MONTEREY, parked, at('10:30'), at('11:20'));
  await k.stay(parked, at('11:20'), at('11:42'));
  const stops = (await k.events(['trigger.fired'])).filter((e) => e.data.event === 'linger');
  assert.deepEqual(stops.map((e) => e.data.place.name ?? null), [null]);
  assert.equal(k.agent.wakes.filter((/** @type {any} */ w) => /isn't on the plan/.test(w.text)).length, 0);
});

test("stamps in words, and a trip's stamps read from its log for its card (spec §13: never stored)", async () => {
  assert.equal(stampCount(1), '1 stamp');
  assert.equal(stampCount(5), '5 stamps');
  const k = await liveKit({ live: false });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  const { logEvent } = await import('../../src/core/events.js');
  await logEvent(k.store, k.trip, { type: 'trigger.fired', data: { type: 'plan', event: 'arrived', place: place('Nepenthe', NEPENTHE) } }, at('12:00'));
  const { tripStamps } = await import('../../src/ui/stamps.js');
  assert.deepEqual((await tripStamps({ store: k.store, ws: k.ws }, k.trip)).map((s) => s.name), ['Nepenthe']);
});

test("a trip that names no zone has one all the same, its plan's: its card and Replay count the same stamps, also those of old arrivals, which name none", async () => {
  const { tripStamps } = await import('../../src/ui/stamps.js');
  const { readJourney } = await import('../../src/core/after/journey.js');
  const { logEvent } = await import('../../src/core/events.js');
  const TOKYO = 'Asia/Tokyo';
  const k = await liveKit({ live: false, plan: { walk: { title: 'Some day', fixed: false }, temple: { title: 'Kiyomizu-dera', fixed: false, start: { at: '2026-11-27T07:00:00+09:00', tz: TOKYO } } } });
  const visit = (/** @type {string} */ when) => logEvent(k.store, k.trip, { type: 'trigger.fired', data: { type: 'plan', event: 'arrived', place: place('Kiyomizu-dera', { lat: 34.9949, lng: 135.785 }) } }, Date.parse(when));
  // One day in Kyoto, two in Los Angeles (the tests' phone).
  await visit('2026-11-27T07:00:00+09:00');
  await visit('2026-11-27T23:30:00+09:00');
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  assert.deepEqual([j.tz, j.stamps.length, (await tripStamps({ store: k.store, ws: k.ws }, k.trip)).length], [TOKYO, 1, 1]);
});

test("a trip's zone is its first when that is one, else its plan's first that is, else the phone's: a name that is no zone is passed over", async () => {
  const { tripClock } = await import('../../src/core/after/stamps.js');
  const k = await liveKit({ live: false, plan: { a: { title: 'A', fixed: false, start: { at: iso('09:00'), tz: 'Nowhere/City' } }, b: { title: 'B', fixed: false, start: { at: iso('10:00'), tz: 'Asia/Tokyo' } } } });
  await k.ws.patch(k.trip, '/trip.json', { timezones: ['Elsewhere/Town'] }, { author: 'user' });
  assert.equal(await tripClock(k.ws, k.trip), 'Asia/Tokyo');
  await k.ws.delete(k.trip, '/plan/b.json', { author: 'user' });
  assert.equal(await tripClock(k.ws, k.trip), LA);
});

test("the Recap screen shows the stamps of the trip's days, as its recap has them; the trip's card counts every one", async () => {
  const { renderRecap } = await import('../../src/ui/screens/recap.js');
  const { tripStamps } = await import('../../src/ui/stamps.js');
  const { logEvent } = await import('../../src/core/events.js');
  const k = await liveKit({ live: false }); // 2026-11-27 to 11-28
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  for (const [name, p, day] of /** @type {const} */ ([['Ticket office', MONTEREY, '2026-11-06'], ['Nepenthe', NEPENTHE, '2026-11-27']])) {
    await logEvent(k.store, k.trip, { type: 'trigger.fired', data: { type: 'plan', event: 'arrived', place: place(name, p) } }, at('12:00', day));
  }
  const screen = /** @type {any} */ (await renderRecap({ store: k.store, ws: k.ws, llm: null, agent: null, tripScope: { title: 'Big Sur' }, notices: {} }, { parts: ['trip', k.trip, 'recap'] }));
  assert.deepEqual(screen.all.filter((/** @type {any} */ e) => e.className === 'stamp').map((/** @type {any} */ e) => e.textContent), ['Nepenthe']);
  assert.equal((await tripStamps({ store: k.store, ws: k.ws }, k.trip)).length, 2);
});

test("each stamp's day is the day where it was earned: its arrival names its zone, and the trip's first zone is only for entries that don't", async () => {
  const TOKYO = 'Asia/Tokyo';
  const kyoto = place('Kiyomizu-dera', { lat: 34.9949, lng: 135.785 });
  // Two visits in Kyoto, at 07:00 and 23:30 on Dec 1, Tokyo time: one day there, two days in Los Angeles (the trip's first zone).
  const log = [
    { ts: Date.parse('2026-12-01T07:00:00+09:00'), data: { type: 'plan', event: 'arrived', place: kyoto, tz: TOKYO } },
    { ts: Date.parse('2026-12-01T23:30:00+09:00'), data: { type: 'arrived', place: kyoto, tz: TOKYO } },
  ];
  assert.equal(stampsOf(log, LA).length, 1);
  assert.equal(stampsOf(log.map((e) => ({ ...e, data: { ...e.data, tz: undefined } })), LA).length, 2, 'without its zone, the trip\'s first');
});

test("live mode writes an arrival's zone as it fires: the plan item's, else the phone's", async () => {
  const k = await liveKit({ plan: { nepenthe: { title: 'Dinner at Nepenthe', fixed: false, start: { at: iso('10:00'), tz: 'America/Denver' }, place: { name: 'Nepenthe', ...NEPENTHE } } } });
  await k.drive(RIVER_INN, NEPENTHE, at('09:50'), at('10:00'));
  await k.stay(NEPENTHE, at('10:00'), at('10:10'));
  await k.drive(NEPENTHE, MCWAY, at('10:10:10'), at('10:25'));
  await k.stay(MCWAY, at('10:25'), at('10:47')); // 22 min off the plan
  const zones = (await k.events(['trigger.fired'])).filter((e) => isArrival(e.data)).map((e) => [e.data.event, e.data.tz]);
  assert.deepEqual(zones, [['arrived', 'America/Denver'], ['linger', LA]]);
});

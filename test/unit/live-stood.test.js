import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJourney } from '../../src/core/after/journey.js';
import { replayOf, entryLine, momentAt } from '../../src/core/after/replay.js';
import { recapText } from '../../src/core/after/recap.js';
import { SimRun } from '../../src/core/live/sim-run.js';
import { logEvent } from '../../src/core/events.js';
import { meters } from '../../src/core/live/geo.js';
import { timeIn } from '../../src/core/time.js';
import { liveKit, at, iso, off, LA, BIXBY, RIVER_INN, NEPENTHE, HEARST } from './live-kit.js';

/**
 * How long a stop lasted (spec §4.5, §13), through the real engine and the journey: live mode writes that they are still where they were (`stood`), so a stop
 * goes from when they came to when annai last saw them, whether GPS was switched off there, the phone locked, or the page closed; and it says when annai
 * wasn't looking for an hour. Made-up days.
 */
const NEXT = '2026-11-28';
const MIN = 60_000;
const UNSEEN = ' (partly unseen)';

/** @param {any} [o] */
async function kit(o = {}) {
  const k = await liveKit(o);
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  return k;
}
/** They drive to the inn, there at 12:00. */
async function atLunch() {
  const k = await kit({ start: at('11:20') });
  await k.drive(BIXBY, RIVER_INN, at('11:30'), at('12:00'), 10);
  return k;
}
/** @typedef {Awaited<ReturnType<typeof liveKit>>} Kit */
const lock = async (/** @type {Kit} */ k, /** @type {number} */ t) => { await k.to(t); k.sensors.visible(false); await k.settle(); };
const open = async (/** @type {Kit} */ k, /** @type {number} */ t) => { await k.to(t); k.sensors.visible(true); await k.settle(); };
const gps = async (/** @type {Kit} */ k, /** @type {number} */ t, /** @type {boolean} */ on) => { await k.to(t); await k.live.setLive(on); await k.settle(); };
/** Later that day they are somewhere else, with annai open. @param {Kit} k @param {string} [hm] */
const elsewhere = (k, hm = '15:00') => k.fix(at(hm) + 5000, HEARST);
const journey = (/** @type {Kit} */ k) => readJourney({ store: k.store, ws: k.ws, trip: k.trip });
/** The rows of the road in a Replay, each whole, from (and to) and what. @param {import('../../src/core/after/replay.js').Replay | null} r */
const rowsOf = (r) => (r?.entries ?? []).filter((e) => ['stay', 'move', 'unseen'].includes(e.kind)).map((e) => {
  const l = entryLine(e, LA);
  return `${l.when} ${l.text}`;
});
/** What the timeline says of the road. @param {Kit} k */
const road = async (k) => rowsOf(replayOf(await journey(k)));
const stops = async (/** @type {Kit} */ k) => (await road(k)).filter((x) => /^\d\d:\d\d–/.test(x) && !x.includes('Went on'));
const stood = async (/** @type {Kit} */ k) => (await k.events(['stood'])).map((e) => e.ts);

for (const [how, leave] of /** @type {[string, (k: Kit) => Promise<void>][]} */ ([
  ['GPS switched off there, on again elsewhere', async (k) => { await gps(k, at('12:50'), false); await gps(k, at('15:00'), true); }],
  ['the phone locked there, opened elsewhere', async (k) => { await lock(k, at('12:50')); await open(k, at('15:00')); }],
  ['the phone locked there and the page closed', async (k) => { await lock(k, at('12:50')); await k.to(at('14:59')); await k.restart(); await open(k, at('15:00')); }],
])) {
  test(`a lunch with annai on screen, ${how}: from when they came to when annai last saw them`, async () => {
    const k = await atLunch();
    await k.stay(RIVER_INN, at('12:00'), at('12:50'), 10);
    await leave(k);
    await elsewhere(k);
    assert.deepEqual(await stops(k), ['11:59–12:50 A stop · 50 min']);
  });
}

test('a page that dies on screen at lunch, with no word of it, loses ten minutes at most', async () => {
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:49'), 10);
  await k.to(at('14:59'));
  await k.restart();
  await elsewhere(k);
  assert.deepEqual(await stops(k), ['11:59–12:40 A stop · 40 min']);
});

test('a coarse position (a cell tower) does not say they are still there', async () => {
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:20'), 10);
  for (const hm of ['12:35', '12:50']) await k.fix(at(hm), off(RIVER_INN, 800, 0), { accuracy: 1500 });
  await lock(k, at('12:51'));
  assert.deepEqual(await stops(k), ['11:59–12:20 A stop · 20 min']);
});

test('locked soon after they sat down, with one look at the table: until that look, and with half an hour unseen nothing is said of it', async () => {
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:05'), 10);
  await lock(k, at('12:05') + 1000);
  await open(k, at('12:40'));
  await k.stay(off(RIVER_INN, 12, 5), at('12:40') + 5000, at('12:45'), 10);
  await lock(k, at('12:45') + 1000);
  await open(k, at('15:00'));
  await elsewhere(k);
  assert.deepEqual(await stops(k), ['11:59–12:44 A stop · 45 min']);
});

test("a stop annai saw for under ten minutes is none, and at the road's end the drive ends as they came", async () => {
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:06'), 10);
  await lock(k, at('12:06') + 1000);
  assert.deepEqual(await road(k), ['11:30 Drove 8.8 mi · 30 min']);
});

test('the last evening at the inn: until annai last saw them there, whether it is still on screen, the phone locked, or GPS off; opened there again at 21:00, until then, and the hours between are unseen', async () => {
  const arrive = async () => {
    const k = await kit({ start: at('17:50', NEXT), plan: { inn: { title: 'Sleep', fixed: false, place: { name: 'Test River Inn', ...RIVER_INN } } } });
    await k.drive(BIXBY, RIVER_INN, at('18:00', NEXT), at('18:30', NEXT), 10);
    return k;
  };
  const k = await arrive();
  await k.stay(RIVER_INN, at('18:30', NEXT), at('18:56', NEXT), 10);
  assert.deepEqual(await stops(k), ['18:29–18:50 Test River Inn · 20 min'], 'read with annai on screen all along: ten minutes behind at most');
  await lock(k, at('18:56', NEXT) + 1000);
  assert.deepEqual(await stops(k), ['18:29–18:56 Test River Inn · 26 min']);
  const j = await journey(k);
  assert.equal(momentAt(/** @type {any} */ (replayOf(j)), at('18:45', NEXT)).where, 'At Test River Inn');
  // GPS off, a photo taken there names the stop.
  const g = await arrive();
  await g.stay(RIVER_INN, at('18:30', NEXT), at('19:10', NEXT), 10);
  await gps(g, at('19:10', NEXT), false);
  await g.ws.write(g.trip, '/files/room.jpg', new Uint8Array([1]), { author: 'user', type: 'image/jpeg', meta: { taken: `${NEXT}T18:40:00` } });
  assert.deepEqual(await stops(g), ['18:29–19:10 Test River Inn · 40 min']);
  assert.match(recapText(await journey(g)), /\t\/trip\/files\/room\.jpg\tTest River Inn\t/);
  // Locked as they came in; the recap is written later that evening, annai opened there.
  const late = await arrive();
  await late.stay(RIVER_INN, at('18:30', NEXT), at('18:35', NEXT), 10);
  await lock(late, at('18:35', NEXT) + 1000);
  await open(late, at('21:00', NEXT));
  await late.fix(at('21:00', NEXT) + 4000, off(RIVER_INN, 15, 0));
  assert.deepEqual(await stops(late), [`18:29–21:00 Test River Inn · 2 hr, 30 min${UNSEEN}`]);
});

test('a night at the hotel is one stop, partly unseen; out all day from it with the phone locked, the same', async () => {
  const night = async () => {
    const k = await kit({ start: at('20:20') });
    await k.drive(BIXBY, RIVER_INN, at('20:25'), at('20:55'), 10);
    await k.stay(RIVER_INN, at('20:55'), at('21:30'), 10);
    await lock(k, at('21:30') + 1000);
    await open(k, at('07:30', NEXT));
    await k.stay(off(RIVER_INN, 10, -10), at('07:30', NEXT) + 5000, at('07:35', NEXT), 10);
    await lock(k, at('07:35', NEXT) + 1000);
    return k;
  };
  const k = await night();
  await open(k, at('09:30', NEXT));
  await k.fix(at('09:30', NEXT) + 5000, HEARST);
  assert.deepEqual(await stops(k), [`20:54–07:34 A stop · 10 hr, 40 min${UNSEEN}`]);
  const out = await night();
  await open(out, at('21:00', NEXT));
  await out.stay(RIVER_INN, at('21:00', NEXT) + 5000, at('21:05', NEXT), 10);
  await lock(out, at('21:05', NEXT) + 1000);
  assert.deepEqual(await stops(out), [`20:54–21:04 A stop · 24 hr, 10 min${UNSEEN}`]);
  assert.match(recapText(await journey(out)), /^2026-11-27\t20:54\t2026-11-28 21:04\tstayed \(partly unseen\)\t/m, 'the day it ended on');
  assert.deepEqual((await journey(out)).days, ['2026-11-27'], 'no day tab for a day on which nothing begins');
});

test('a night followed by breakfast 350 m away, first opened there: the way to it says it was not all seen', async () => {
  const k = await kit({ start: at('20:20') });
  await k.drive(BIXBY, RIVER_INN, at('20:25'), at('20:55'), 10);
  await k.stay(RIVER_INN, at('20:55'), at('21:30'), 10);
  await lock(k, at('21:30') + 1000);
  await open(k, at('08:30', NEXT));
  await k.stay(off(RIVER_INN, 350, 0), at('08:30', NEXT) + 5000, at('09:10', NEXT), 10);
  await lock(k, at('09:10', NEXT) + 1000);
  assert.deepEqual((await road(k)).slice(1), ['20:54–21:30 A stop · 35 min', '21:30 Walked 0.2 mi · 11 hr (partly unseen)', '08:30–09:09 A stop · 40 min']);
});

/** The flight's other end, 900 km off. */
const HALL = { lat: 45.59, lng: -122.6 };
/** A morning's flight: at the airport from 9:00, locked at 9:40, opened at the other end at 12:35, there for so many minutes. */
async function flown(minutes = 25, /** @type {any} */ plan = {}) {
  const k = await kit({ start: at('09:00'), plan });
  await k.stay(RIVER_INN, at('09:00'), at('09:40'), 10);
  await lock(k, at('09:40') + 1000);
  await open(k, at('12:35'));
  await k.stay(HALL, at('12:35') + 3000, at('12:35') + minutes * MIN, 10);
  await lock(k, at('12:35') + minutes * MIN + 1000);
  return k;
}

test("a way annai saw nothing of has a row of its own: that they went on, and for how long it wasn't seen; no distance, and not how they went: a flight, a taxi, a walk of a kilometer", async () => {
  assert.deepEqual(await road(await flown()), ['09:00–09:40 A stop · 40 min', '09:40–12:35 Went on · 2 hr, 55 min unseen', '12:35–12:59 A stop · 25 min']);
  // A look of three minutes at the other end is the last annai saw of them that day.
  assert.deepEqual(await road(await flown(3)), ['09:00–09:40 A stop · 40 min', '09:40–12:35 Went on · 2 hr, 55 min unseen']);
  for (const [far, minutes] of [[1100, 16], [6000, 12]]) {
    const k = await atLunch();
    await k.stay(RIVER_INN, at('12:00'), at('12:50'), 10);
    await lock(k, at('12:50') + 1000);
    const there = at('12:50') + minutes * MIN;
    await open(k, there);
    await k.stay(off(RIVER_INN, far, 0), there + 3000, at('13:40'), 10);
    await lock(k, at('13:40') + 1000);
    assert.deepEqual((await road(k)).slice(1), ['11:59–12:50 A stop · 50 min', `12:50–13:0${minutes - 10} Went on · ${minutes} min unseen`, `13:0${minutes - 10}–13:39 A stop · ${50 - minutes} min`], `${far} m`);
  }
  // The night at the inn and the drive on in the morning, first opened 30 km on: when in that time they left isn't known, so the row says from and to.
  const night = await kit({ start: at('20:50') });
  await night.stay(RIVER_INN, at('20:50'), at('21:30'), 10);
  await lock(night, at('21:30') + 1000);
  await open(night, at('09:00', NEXT));
  await night.stay(off(RIVER_INN, 30_000, 0), at('09:00', NEXT) + 3000, at('09:20', NEXT), 10);
  await lock(night, at('09:20', NEXT) + 1000);
  assert.deepEqual(await road(night), ['20:50–21:30 A stop · 40 min', '21:30–09:00 Went on · 11 hr, 30 min unseen', '09:00–09:19 A stop · 20 min']);
  assert.match(recapText(await journey(night)), /^2026-11-27\t21:30\t2026-11-28 09:00\twent on /m, 'the day it ended on');
  // At home for eight minutes, then at the airport 30 km on.
  const k = await kit({ start: at('08:00') });
  await k.stay(off(RIVER_INN, 30_000, 0), at('08:00'), at('08:08'), 10);
  await lock(k, at('08:08') + 1000);
  await open(k, at('09:00'));
  await k.stay(RIVER_INN, at('09:00') + 3000, at('09:30'), 10);
  await lock(k, at('09:30') + 1000);
  assert.deepEqual(await road(k), ['08:08–09:00 Went on · 52 min unseen', '09:00–09:29 A stop · 30 min']);
});

/** They go east of p with annai on screen, from so many meters to so many, at so many km/h; then the phone is locked. @param {Kit} k @param {{ lat: number, lng: number }} p @param {number} from @param {number} to @param {number} kmh @param {number} t */
async function went(k, p, from, to, kmh, t) {
  const end = t + ((to - from) / 1000 / kmh) * 60 * MIN;
  await k.drive(off(p, from, 0), off(p, to, 0), t, end, 5);
  await lock(k, end + 1000);
}
/** A flight from the airport they were at from 9:00 to 9:40, and that so many meters of the walk to the gate were seen of; opened again at the other end at a time. */
async function boarded(/** @type {number} */ gate, /** @type {number} */ landed, /** @type {any} */ plan = {}) {
  const k = await kit({ start: at('09:00'), plan });
  await k.stay(RIVER_INN, at('09:00'), at('09:40'), 10);
  if (gate) await went(k, RIVER_INN, 0, gate, 4.5, at('09:40') + 5000);
  else await lock(k, at('09:40') + 1000);
  await open(k, landed);
  return k;
}
/** From the arrival hall 12 km by taxi, all of it seen, and there for a while. @param {Kit} k @param {number} t */
const taxied = async (k, t) => { await k.drive(HALL, off(HALL, 12_000, 0), t + 3000, t + 18 * MIN, 5); await rest(k, off(HALL, 12_000, 0), t + 18 * MIN + 5000); };
/** They are at a place for twenty minutes, annai on screen. @param {Kit} k @param {{ lat: number, lng: number }} p @param {number} t */
const rest = async (k, p, t) => { await k.stay(p, t, t + 20 * MIN, 10); await lock(k, t + 20 * MIN + 1000); };

test('a flight is no walk and no drive, whatever annai saw beside it: the walk to the gate, one in the arrival hall, the taxi after it, that same with annai last opened the evening before', async () => {
  const gate = await boarded(480, at('12:55'));
  await rest(gate, HALL, at('12:55') + 3000);
  assert.deepEqual(await road(gate), ['09:00–09:42 A stop · 42 min', '09:42 Walked 0.2 mi · 4 min', '09:46–12:55 Went on · 3 hr, 9 min unseen', '12:55–13:15 A stop · 20 min']);
  assert.match(recapText(await journey(gate)), /^2026-11-27\t09:42\t09:46\twalked\t\t0\.3\t\n2026-11-27\t09:46\t12:55\twent on /m);
  // 160 m in the hall are too short to say how they went on; its two ends say it.
  const hall = await boarded(0, at('12:35'));
  await went(hall, HALL, 0, 160, 4.5, at('12:35') + 3000);
  await open(hall, at('13:20'));
  await rest(hall, off(HALL, 12_000, 0), at('13:20') + 3000);
  assert.deepEqual((await road(hall)).slice(1, 3), ['09:40–12:35 Went on · 2 hr, 55 min unseen', '12:35 Drove 0.1 mi · 45 min (partly unseen)']);
  // A walk to the gate and one in the hall, both seen, and the taxi unseen: the flight and the taxi are rows of their own.
  const both = await boarded(480, at('12:35'));
  await went(both, HALL, 0, 350, 4.5, at('12:35') + 3000);
  await open(both, at('13:20'));
  await rest(both, off(HALL, 12_000, 0), at('13:20') + 3000);
  // The walk in the hall is told from the second position annai kept there, twenty seconds and 25 meters in.
  assert.deepEqual((await road(both)).slice(1, 5), ['09:42 Walked 0.2 mi · 4 min', '09:46–12:35 Went on · 2 hr, 49 min unseen', '12:35 Walked 0.2 mi · 4 min', '12:39–13:20 Went on · 40 min unseen']);
  const taxi = await boarded(0, at('12:50'));
  await taxied(taxi, at('12:50'));
  assert.deepEqual((await road(taxi)).slice(1, 3), ['09:40–12:50 Went on · 3 hr, 10 min unseen', '12:50 Drove 7.3 mi · 18 min']);
  const evening = await kit({ start: at('20:00') });
  await evening.stay(RIVER_INN, at('20:00'), at('21:30'), 10);
  await lock(evening, at('21:30') + 1000);
  await open(evening, at('14:00', NEXT));
  await taxied(evening, at('14:00', NEXT));
  assert.deepEqual((await road(evening)).slice(1, 3), ['21:30–14:00 Went on · 16 hr, 30 min unseen', '14:00 Drove 7.3 mi · 18 min']);
});

test("after a flight they come from no stop annai knows: the words don't say that they drive from the airport they left", async () => {
  const k = await boarded(480, at('12:50'), { fly: item('Test Airport', RIVER_INN, '09:00') });
  await taxied(k, at('12:50'));
  const r = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await journey(k)));
  assert.deepEqual(['09:20', '09:45', '11:00', '12:55'].map((hm) => momentAt(r, at(hm)).where), ['At Test Airport', 'Walking from Test Airport', 'After Test Airport', 'Driving']);
});

test("a night flight: the first day ends with it, and the next begins with its own walk, in each day's view, its distance and the recap's", async () => {
  const k = await kit({ start: at('22:50') });
  await k.stay(RIVER_INN, at('22:50'), at('23:30'), 10);
  await went(k, RIVER_INN, 0, 480, 4.5, at('23:30') + 5000);
  await open(k, at('06:10', NEXT));
  await k.drive(HALL, off(HALL, 350, 0), at('06:10', NEXT) + 3000, at('06:15', NEXT), 5);
  await rest(k, off(HALL, 350, 0), at('06:15', NEXT) + 3000);
  const j = await journey(k);
  const [first, next] = ['2026-11-27', NEXT].map((day) => /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(j, day)));
  assert.deepEqual(rowsOf(first).slice(1), ['23:32 Walked 0.2 mi · 4 min', '23:36–06:10 Went on · 6 hr, 34 min unseen']);
  assert.deepEqual(rowsOf(next), ['06:10 Walked 0.1 mi · 2 min', '06:12–06:35 A stop · 23 min']);
  assert.deepEqual([first.km, next.km], [0.3, 0.1]); // the morning's from the second position kept in the hall
  assert.match(recapText(j), /^2026-11-27\t23:36\t2026-11-28 06:10\twent on [^\n]*\n2026-11-28\t06:10\t06:12\twalked\t/m);
});

test('a look of under a minute is told: a drive looked at for 45 seconds every 75 minutes, the day beginning with one, keeps its "Drove" and its distance', async () => {
  const k = await kit({ start: at('09:00') });
  /** Where a car going 90 km/h east from the inn since 9:00 is at a time. */
  const car = (/** @type {number} */ t) => off(RIVER_INN, (25 * (t - at('09:00'))) / 1000, 0);
  for (const hm of ['09:00', '10:15', '11:30']) {
    const t = at(hm);
    await open(k, t);
    await k.drive(car(t + 2000), car(t + 45_000), t + 2000, t + 45_000, 3);
    await lock(k, t + 46_000);
  }
  await open(k, at('12:45'));
  await rest(k, car(at('12:45')), at('12:45') + 3000);
  const r = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await journey(k)));
  assert.deepEqual(rowsOf(r), ['09:00 Drove 0.6 mi · less than a minute', '09:00–10:15 Went on · 1 hr, 14 min unseen', '10:15 Drove 0.6 mi · less than a minute', '10:15–11:30 Went on · 1 hr, 14 min unseen',
    '11:30 Drove 0.6 mi · less than a minute', '11:30–12:45 Went on · 1 hr, 14 min unseen', '12:45–13:05 A stop · 20 min']);
  assert.match(r.words, /^1\.9 mi on the road, /);
});

test('the first position on opening again is often a rough one: no drive comes of it, in the arrival hall after a flight or in a walk', async () => {
  // Landed: a cell tower's position 1.3 km off, then 350 m walked in the hall.
  const hall = await boarded(0, at('12:55'));
  await hall.fix(at('12:55') + 1000, off(HALL, 0, -1300), { accuracy: 900, speed: null });
  await hall.drive(HALL, off(HALL, 350, 0), at('12:55') + 4000, at('13:00'), 5);
  await rest(hall, off(HALL, 350, 0), at('13:00') + 3000);
  assert.deepEqual((await road(hall)).slice(1, 3), ['09:40–12:55 Went on · 3 hr, 15 min unseen', '12:55 Walked 0.1 mi · 2 min']);
  // A walk, the phone locked for 12 minutes of it, and the first position on opening again 1 km on from where they are.
  const k = await kit({ start: at('09:00') });
  await k.stay(RIVER_INN, at('09:00'), at('09:20'), 10);
  await went(k, RIVER_INN, 0, 1000, 4.5, at('09:20') + 5000);
  const t = at('09:45:30');
  await open(k, t);
  await k.fix(t + 1000, off(RIVER_INN, 2900, 0), { accuracy: 900, speed: null });
  await k.drive(off(RIVER_INN, 1900, 0), off(RIVER_INN, 2600, 0), t + 4000, at('09:55'), 5);
  await rest(k, off(RIVER_INN, 2600, 0), at('09:55') + 3000);
  // The rough one still makes the lock too fast for a walk, so that stretch says only that they went on.
  assert.deepEqual((await road(k)).slice(1, 4), ['09:22 Walked 0.5 mi · 11 min', '09:33–09:45 Went on · 12 min unseen', '09:45 Walked 0.3 mi · 7 min']);
});

test('one step beside what annai did not see, in under a minute, is no drive and no walk: a wrong last position before the phone is locked, a wrong first one of the trip, a look of a few seconds on a drive', async () => {
  // At the table, the last position before the lock 1 km off: they never left.
  const table = await kit({ start: at('09:00') });
  await table.stay(RIVER_INN, at('09:00'), at('09:40'), 10);
  await table.fix(at('09:40') + 4000, off(RIVER_INN, 1000, 0), { accuracy: 30, speed: null });
  await lock(table, at('09:40') + 6000);
  await open(table, at('11:00'));
  await rest(table, RIVER_INN, at('11:00') + 3000);
  assert.deepEqual(await road(table), ['09:00–09:40 A stop · 40 min', '09:40–11:00 Went on · 1 hr, 20 min unseen', '11:00–11:20 A stop · 20 min']);
  // annai opened for the first time: a cell tower's position 1.3 km off, right 4 s later, and locked.
  const first = await kit({ start: at('09:00') });
  await first.fix(at('09:00') + 1000, off(RIVER_INN, 0, -1300), { accuracy: 900, speed: null });
  await first.fix(at('09:00') + 5000, RIVER_INN, { accuracy: 20, speed: 0 });
  await lock(first, at('09:00') + 7000);
  await open(first, at('10:30'));
  await rest(first, HALL, at('10:30') + 3000);
  assert.deepEqual(await road(first), ['09:00–10:30 Went on · 1 hr, 30 min unseen', '10:30–10:50 A stop · 20 min']);
  // Three positions of a drive at 25 m/s, seen for 9 s between two hours unseen: it was read as a walk.
  const car = await kit({ start: at('09:00') });
  await car.stay(RIVER_INN, at('09:00'), at('09:20'), 10);
  await lock(car, at('09:20') + 1000);
  const where = (/** @type {number} */ t) => off(RIVER_INN, (25 * (t - at('09:20'))) / 1000, 0);
  await open(car, at('10:30'));
  for (const ms of [2000, 6500, 11_000]) await car.fix(at('10:30') + ms, where(at('10:30') + ms), { accuracy: 8, speed: 25 });
  await lock(car, at('10:30') + 12_000);
  await open(car, at('11:45'));
  await rest(car, where(at('11:45')), at('11:45') + 3000);
  assert.deepEqual(await road(car), ['09:00–09:20 A stop · 20 min', '09:20–10:30 Went on · 1 hr, 10 min unseen', '10:30–11:45 Went on · 1 hr, 15 min unseen', '11:45–12:05 A stop · 20 min']);
});

test('a drive with the phone locked for 47 minutes, and again and again for a quarter of an hour, is one row', async () => {
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:50'), 10);
  await lock(k, at('12:50') + 1000);
  const [t0, t1] = [at('12:55'), at('14:55')];
  const p = (/** @type {number} */ t) => (140_000 * (t - t0)) / (t1 - t0);
  for (const min of [5, 23, 41, 91]) { // looked at for three minutes each: 15 minutes apart, and once 47
    const t = t0 + min * MIN;
    await open(k, t);
    await went(k, RIVER_INN, p(t + 3000), p(t + 3 * MIN), 70, t + 3000);
  }
  await open(k, t1);
  await rest(k, off(RIVER_INN, 140_000, 0), t1 + 3000);
  assert.deepEqual((await road(k)).slice(2), ['12:50 Drove 8.5 mi · 2 hr, 5 min (partly unseen)', '14:55–15:15 A stop · 20 min']);
});

test("the recap reads the same row, and a flight on the plan is named there once, by the plan: nothing says that it was taken", async () => {
  const plan = { fly: { ...item('AN 7 to Portland', RIVER_INN, '10:10'), kind: 'flight', end: { at: iso('12:05'), tz: LA }, place: { name: 'Test Airport', ...RIVER_INN } } };
  const k = await flown(25, plan);
  assert.deepEqual(await road(k), ['09:00–09:40 Test Airport · 40 min · stamp', '09:40–12:35 Went on · 2 hr, 55 min unseen', '12:35–12:59 A stop · 25 min']);
  const text = recapText(await journey(k));
  const way = text.split('\n## The way\n')[1].split('\n\n')[0].split('\n').slice(2).map((row) => row.split('\t').slice(1, 6));
  assert.deepEqual(way, [['09:00', '09:40', 'stayed', 'Test Airport', ''], ['09:40', '12:35', "went on (unseen: when in this time, how and how far isn't known)", '', ''], ['12:35', '12:59', 'stayed', `unnamed, near ${HALL.lat.toFixed(3)}, ${HALL.lng.toFixed(3)}`, '']]);
  assert.equal(text.split('AN 7').length - 1, 1);
  assert.match(text, /^2026-11-27\t0\t2\t1\t0\t0$/m, 'the day: no distance, two stops, a stamp');
});

test("no such row over a night at the inn or a day out from it with annai never opened, nor where the phone put them kilometers off for minutes", async () => {
  const k = await kit({ start: at('20:20') });
  await k.drive(BIXBY, RIVER_INN, at('20:25'), at('20:55'), 10);
  await k.stay(RIVER_INN, at('20:55'), at('21:30'), 10);
  await lock(k, at('21:30') + 1000);
  await open(k, at('07:30', NEXT));
  // The phone says 25 km off for three minutes, and is right again.
  for (const s of [2, 60, 120, 180]) await k.fix(at('07:30', NEXT) + s * 1000, off(RIVER_INN, 25_000, 0), { accuracy: 800, speed: null });
  await k.stay(RIVER_INN, at('07:34', NEXT), at('07:50', NEXT), 10);
  await lock(k, at('07:50', NEXT) + 1000);
  await open(k, at('19:00', NEXT)); // out all day
  await k.stay(off(RIVER_INN, 20, 0), at('19:00', NEXT) + 3000, at('19:20', NEXT), 10);
  await lock(k, at('19:20', NEXT) + 1000);
  assert.deepEqual((await road(k)).slice(1), ['20:54–21:30 A stop · 35 min', `07:34–19:19 A stop · 11 hr, 46 min${UNSEEN}`]);
});

test('a day out from the inn with the phone looked at for a few minutes on the way: a row each side of the look, though they end where they began', async () => {
  const k = await kit({ start: at('07:00') });
  await k.stay(RIVER_INN, at('07:00'), at('07:50'), 10);
  await lock(k, at('07:50') + 1000);
  await open(k, at('13:00'));
  await k.stay(HEARST, at('13:00') + 3000, at('13:03'), 10);
  await lock(k, at('13:03') + 1000);
  await open(k, at('19:00'));
  await k.stay(off(RIVER_INN, 20, 0), at('19:00') + 3000, at('19:20'), 10);
  await lock(k, at('19:20') + 1000);
  assert.deepEqual(await road(k), ['07:00–07:50 A stop · 50 min', '07:50–13:00 Went on · 5 hr, 10 min unseen', '13:02–19:00 Went on · 5 hr, 57 min unseen', '19:00–19:19 A stop · 20 min']);
});

test('in Replay the dot waits where annai last saw them until it saw them again, over no road, and the words say only that they had left', async () => {
  const k = await flown(25, { fly: item('Test Airport', RIVER_INN, '09:00') });
  const r = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await journey(k)));
  const [from, to] = [RIVER_INN, HALL].map((p) => r.map.xy(p));
  const now = (/** @type {string} */ hm) => { const m = momentAt(r, at(hm)); return [m.where, String(m.xy) === String(from) ? 'there' : String(m.xy) === String(to) ? 'here' : m.xy, r.entries[m.index].kind]; };
  assert.deepEqual([now('09:30'), now('09:41'), now('12:34'), now('12:40')], [['At Test Airport', 'there', 'stay'], ['After Test Airport', 'there', 'unseen'], ['After Test Airport', 'there', 'unseen'], ['Stopped', 'here', 'stay']]);
  assert.equal(r.words, 'No route was recorded. 2 stops and 1 stamp.');
});

test("a day's view begins with its first row and ends with its last, and until annai saw them that day the dot is where the night left them: the morning after a night at the inn, opened there and then elsewhere at noon; and the first morning of a trip with GPS off for days after it", async () => {
  const night = await kit({ start: at('20:50') });
  await night.stay(RIVER_INN, at('20:50'), at('21:30'), 10);
  await lock(night, at('21:30') + 1000);
  await open(night, at('07:30', NEXT));
  await night.stay(off(RIVER_INN, 10, -10), at('07:30', NEXT) + 5000, at('07:35', NEXT), 10);
  await lock(night, at('07:35', NEXT) + 1000);
  await open(night, at('12:00', NEXT));
  await night.stay(HALL, at('12:00', NEXT) + 3000, at('12:25', NEXT), 10);
  await lock(night, at('12:25', NEXT) + 1000);
  const next = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await journey(night), NEXT));
  assert.deepEqual(rowsOf(next), ['07:34–12:00 Went on · 4 hr, 25 min unseen', '12:00–12:24 A stop · 25 min']);
  // Never at the destination hours before they were there; and the map is the day's own road, not the way from the inn.
  const dot = (/** @type {any} */ r, /** @type {string} */ hm) => String(momentAt(r, at(hm, NEXT)).xy);
  const [inn, hall] = [RIVER_INN, HALL].map((p) => String(next.map.xy(p)));
  assert.deepEqual([String(timeIn(next.from, LA)), dot(next, '07:35'), dot(next, '11:59'), dot(next, '12:01')], ['07:34', inn, inn, hall]);
  assert.equal(next.segments.length, 1);
  // They typed a line at breakfast: the day begins with it, still at the inn, as the whole trip says.
  await logEvent(night.store, night.trip, { type: 'msg.user', actor: 'user', data: { text: 'Good morning' } }, at('07:33', NEXT));
  const said = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await journey(night), NEXT));
  assert.deepEqual([String(timeIn(said.from, LA)), dot(said, '07:33'), momentAt(said, at('07:33', NEXT)).where, momentAt(said, at('09:00', NEXT)).where], ['07:33', inn, 'Stopped', 'On the way']);
  const days = await kit({ start: at('09:00') });
  await days.ws.patch(days.trip, '/trip.json', { end: '2026-12-01' }, { author: 'user' });
  await days.stay(RIVER_INN, at('09:00'), at('10:30'), 10);
  await gps(days, at('10:30') + 1000, false);
  await gps(days, at('14:00', '2026-12-01'), true);
  await days.stay(HALL, at('14:00', '2026-12-01') + 3000, at('14:30', '2026-12-01'), 10);
  const first = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await journey(days), '2026-11-27'));
  assert.deepEqual(rowsOf(first), ['09:00–10:30 A stop · 1 hr, 30 min', '10:30–14:00 Went on · 99 hr, 30 min unseen']);
  assert.ok(first.to <= at('10:30') + 1000, `the slider ends ${new Date(first.to).toISOString()}`);
});

test("a day on which only such a row begins has its tab, with that row and nothing to play: last seen half an hour past midnight, opened elsewhere two days on", async () => {
  const k = await kit({ start: at('22:00') });
  await k.ws.patch(k.trip, '/trip.json', { end: '2026-12-01' }, { author: 'user' });
  await k.stay(RIVER_INN, at('22:00'), at('00:30', NEXT), 10);
  await lock(k, at('00:30', NEXT) + 1000);
  await open(k, at('14:00', '2026-11-30'));
  await k.stay(HALL, at('14:00', '2026-11-30') + 3000, at('14:30', '2026-11-30'), 10);
  await lock(k, at('14:30', '2026-11-30') + 1000);
  const j = await journey(k);
  assert.deepEqual(rowsOf(replayOf(j)), ['22:00–00:30 A stop · 2 hr, 30 min', '00:30–14:00 Went on · 61 hr, 30 min unseen', '14:00–14:29 A stop · 30 min']);
  assert.deepEqual(j.days, ['2026-11-27', NEXT, '2026-11-30']);
  const between = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(j, NEXT));
  assert.deepEqual([rowsOf(between), between.to - between.from], [['00:30–14:00 Went on · 61 hr, 30 min unseen'], 0]);
});

test('a day of short looks only, the phone locked between them, has its tab: its slider goes to the last of them, where the row on into the next day begins', async () => {
  const k = await kit({ start: at('20:50') });
  await k.ws.patch(k.trip, '/trip.json', { end: '2026-11-29' }, { author: 'user' });
  await k.stay(RIVER_INN, at('20:50'), at('21:30'), 10);
  await lock(k, at('21:30') + 1000);
  for (const [hm, till, p] of /** @type {[string, string, any][]} */ ([['10:00', '10:05', off(RIVER_INN, 30_000, 0)], ['17:00', '17:06', off(RIVER_INN, 60_000, 0)]])) {
    await open(k, at(hm, NEXT));
    await k.stay(p, at(hm, NEXT) + 3000, at(till, NEXT), 10);
    await lock(k, at(till, NEXT) + 1000);
  }
  await open(k, at('09:00', '2026-11-29'));
  await k.stay(HALL, at('09:00', '2026-11-29') + 3000, at('09:30', '2026-11-29'), 10);
  await lock(k, at('09:30', '2026-11-29') + 1000);
  const j = await journey(k);
  assert.deepEqual(j.days, ['2026-11-27', NEXT, '2026-11-29']);
  const r = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(j, NEXT));
  const rows = rowsOf(r);
  assert.deepEqual([rows.length, String(timeIn(r.from, LA)), String(timeIn(r.to, LA)), rows[1].slice(0, 5)], [2, '10:00', '17:05', '17:05']);
  assert.deepEqual([momentAt(r, r.from).where, momentAt(r, r.to).where], ['On the way', 'On the way'], 'the trip had begun the day before');
});

test("before the day's first position the dot is at the last place of the day before, though annai didn't see them there that morning", async () => {
  const k = await kit({ start: at('18:00') });
  await k.stay(BIXBY, at('18:00'), at('18:30'), 10);
  await k.drive(BIXBY, RIVER_INN, at('18:31'), at('19:00'), 10);
  await k.stay(RIVER_INN, at('19:00'), at('21:30'), 10);
  await lock(k, at('21:30') + 1000);
  await logEvent(k.store, k.trip, { type: 'msg.user', actor: 'user', data: { text: 'Good morning' } }, at('08:00', NEXT));
  await open(k, at('12:00', NEXT));
  await k.stay(HALL, at('12:00', NEXT) + 3000, at('12:25', NEXT), 10);
  await lock(k, at('12:25', NEXT) + 1000);
  const r = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await journey(k), NEXT));
  const m = momentAt(r, r.from);
  const inn = r.map.xy(RIVER_INN);
  assert.equal(String(timeIn(r.from, LA)), '08:00');
  assert.ok(m.xy && Math.hypot(m.xy[0] - inn[0], m.xy[1] - inn[1]) < Math.hypot(...r.map.xy(BIXBY).map((v, i) => v - inn[i])) / 100, String(m.xy));
});

test("a drive over midnight: the evening's view ends with the day, and the next one begins on the road, driving", async () => {
  const k = await kit({ start: at('22:50'), plan: { inn: item('Test Inn', RIVER_INN, '18:00') } });
  await k.stay(RIVER_INN, at('22:55'), at('23:20'), 20);
  await k.drive(RIVER_INN, HEARST, at('23:20'), at('00:50', NEXT), 10);
  await k.stay(HEARST, at('00:50', NEXT), at('01:10', NEXT), 20);
  const j = await journey(k);
  const [evening, night] = ['2026-11-27', NEXT].map((d) => /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(j, d)));
  assert.ok(evening.to < at('00:00', NEXT) && evening.to > at('23:59'), new Date(evening.to).toISOString());
  assert.deepEqual([momentAt(night, night.from).where, momentAt(night, night.from).index, momentAt(night, night.to).where], ['Driving from Test Inn', -1, 'Stopped']);
});

test('one wrong position kilometers off makes no row of seconds: the first of the trip, the first on landing, the last', async () => {
  const first = await kit({ start: at('08:00') });
  await first.fix(at('08:00') + 1000, HALL, { accuracy: 65, speed: null }); // the phone's old position, from home
  await first.stay(RIVER_INN, at('08:00') + 6000, at('08:40'), 10);
  await lock(first, at('08:40') + 1000);
  assert.deepEqual(await road(first), ['08:00–08:39 A stop · 40 min']);
  const landed = await kit({ start: at('09:00') });
  await landed.stay(RIVER_INN, at('09:00'), at('09:40'), 10);
  await lock(landed, at('09:40') + 1000);
  await open(landed, at('12:35'));
  await landed.fix(at('12:35') + 1000, off(HALL, 0, -300_000), { accuracy: 1000, speed: null });
  await landed.stay(HALL, at('12:35') + 6000, at('13:00'), 10);
  await lock(landed, at('13:00') + 1000);
  assert.deepEqual(await road(landed), ['09:00–09:40 A stop · 40 min', '09:40–12:35 Went on · 2 hr, 55 min unseen', '12:35–12:59 A stop · 25 min']);
  const last = await kit({ start: at('08:00') });
  await last.stay(RIVER_INN, at('08:00') + 6000, at('08:40'), 10);
  await last.fix(at('08:40') + 5000, HALL, { accuracy: 65, speed: null });
  await lock(last, at('08:40') + 8000);
  assert.deepEqual(await road(last), ['08:00–08:39 A stop · 40 min']);
});

test('a walk whose phone gives no speed reads as walked, and so does a slow stroll', async () => {
  for (const [accuracy, pace, speed, far, rows] of /** @type {[number, number, number | null, number, string[]][]} */ ([
    [25, 1.2, null, 400, ['10:00–10:22 A stop · 23 min', '10:22 Walked 0.1 mi · less than a minute', '10:22–10:44 A stop · 21 min']],
    [65, 1.2, null, 600, ['10:00–10:23 A stop · 24 min', '10:23 Walked 0.2 mi · 2 min', '10:25–10:47 A stop · 22 min']],
    [8, 0.4, 0.4, 600, ['10:00–10:28 A stop · 28 min', '10:28 Walked 0.2 mi · 8 min', '10:36–11:00 A stop · 24 min']],
  ])) {
    const k = await kit({ start: at('10:00') });
    let t = at('10:00') + 1000;
    const still = async (/** @type {{ lat: number, lng: number }} */ p) => { for (let s = 0; s < 20 * 60; s += 5) { await k.fix(t, p, { accuracy, speed: speed === null ? null : 0 }); t += 5000; } };
    await still(RIVER_INN);
    for (let x = 0; x <= far; x += pace) { await k.fix(t, off(RIVER_INN, x, 0), { accuracy, speed }); t += 1000; }
    await still(off(RIVER_INN, far, 0));
    assert.deepEqual(await road(k), rows, `±${accuracy} m at ${pace} m/s`);
  }
});

test('opened again already on their way out, sixty meters from the bed: the night was unseen all the same, locked at the door or not', async () => {
  for (const seen of [0, 5]) {
    const k = await kit({ start: at('19:50') });
    await k.stay(BIXBY, at('19:50'), at('19:52'), 10); // a stop before the drive: its `stood` says that annai wrote them then
    await k.drive(BIXBY, RIVER_INN, at('20:25'), at('20:55'), 10);
    if (seen) await k.stay(RIVER_INN, at('20:55'), at('20:55') + seen * MIN, 10);
    await lock(k, at('20:55') + seen * MIN + 1000);
    await open(k, at('08:30', NEXT));
    await k.fix(at('08:30', NEXT) + 5000, off(RIVER_INN, 60, 0), { speed: 1.4 });
    assert.deepEqual(await stops(k), ['19:50–20:25 A stop · 35 min', `20:54–08:30 A stop · 11 hr, 35 min${UNSEEN}`], `${seen} min in the room`);
  }
});

test('GPS switched off for the night at the inn and on again there, the first position back a coarse one', async () => {
  const k = await kit({ start: at('20:20') });
  await k.drive(BIXBY, RIVER_INN, at('20:25'), at('20:55'), 10);
  await k.stay(RIVER_INN, at('20:55'), at('22:00'), 10);
  await gps(k, at('22:00'), false);
  await gps(k, at('08:00', NEXT), true);
  await k.fix(at('08:00', NEXT) + 3000, off(RIVER_INN, 60, 0), { accuracy: 400 });
  await k.stay(RIVER_INN, at('08:00', NEXT) + 8000, at('08:30', NEXT), 10);
  await k.drive(RIVER_INN, NEPENTHE, at('08:30', NEXT) + 10_000, at('08:45', NEXT), 10);
  assert.deepEqual(await stops(k), [`20:54–08:30 A stop · 11 hr, 36 min${UNSEEN}`]);
});

test('a drive with the phone locked at each viewpoint and opened there: each a stop when ten minutes were seen or more, and the road as it went', async () => {
  const k = await kit({ start: at('09:00') });
  const far = off(NEPENTHE, 9000, -9000);
  await k.drive(BIXBY, RIVER_INN, at('09:00'), at('09:20'), 10);
  await k.stay(RIVER_INN, at('09:20'), at('09:21'), 10);
  await lock(k, at('09:21') + 1000);
  await open(k, at('09:35'));
  await k.stay(off(RIVER_INN, 10, 0), at('09:35') + 4000, at('09:36'), 10);
  await k.drive(RIVER_INN, NEPENTHE, at('09:36') + 5000, at('09:50'), 10);
  await lock(k, at('09:50') + 10_000);
  await open(k, at('09:53'));
  await k.drive(NEPENTHE, far, at('09:53') + 5000, at('10:10'), 10);
  await k.stay(far, at('10:10'), at('10:12'), 10);
  await lock(k, at('10:12') + 1000);
  await open(k, at('10:35'));
  await k.drive(far, HEARST, at('10:35') + 5000, at('11:20'), 10);
  assert.deepEqual(await road(k), ['09:00 Drove 8.7 mi · 20 min', '09:19–09:36 A stop · 16 min', '09:36 Drove 12 mi · 34 min', '10:09–10:35 A stop · 25 min', '10:35 Drove 42 mi · 45 min']);
});

test('on screen but for a minute in another app, or with hardly a position from a phone on the table: the whole lunch, and nothing unseen', async () => {
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:05'), 10);
  await lock(k, at('12:05') + 1000);
  await open(k, at('12:06'));
  await k.stay(RIVER_INN, at('12:06') + 5000, at('13:20'), 10);
  await k.drive(RIVER_INN, NEPENTHE, at('13:20') + 10_000, at('13:35'), 10);
  assert.deepEqual(await stops(k), ['11:59–13:20 A stop · 1 hr, 21 min']);
  const quiet = await atLunch();
  for (const t of ['12:00:10', '12:01:10', '12:25']) await quiet.fix(at(t), RIVER_INN);
  await quiet.drive(RIVER_INN, NEPENTHE, at('12:50'), at('13:05'), 10);
  assert.deepEqual(await stops(quiet), ['11:59–12:50 A stop · 50 min']);
});

/** A position m meters on from the inn along the way they came by. */
const on = (/** @type {number} */ m) => {
  const [east, north] = [(RIVER_INN.lng - BIXBY.lng) * Math.cos((RIVER_INN.lat * Math.PI) / 180), RIVER_INN.lat - BIXBY.lat];
  return off(RIVER_INN, (east / Math.hypot(east, north)) * m, (north / Math.hypot(east, north)) * m);
};

test("a position drifting or straying about the table (±65 m, no speed) doesn't cut a lunch in two", async () => {
  const stray = await atLunch();
  await stray.stay(RIVER_INN, at('12:00'), at('12:25'), 10);
  for (let s = 10; s <= 60; s += 10) await stray.fix(at('12:25') + s * 1000, on(135), { accuracy: 65, speed: null }); // for a minute, further along
  await stray.stay(RIVER_INN, at('12:26') + 10_000, at('12:50'), 10);
  await lock(stray, at('12:50') + 1000);
  assert.deepEqual(await stops(stray), ['11:59–12:50 A stop · 50 min']);
  // Held six minutes at a time, up to 160 m off, for fifty minutes.
  const drift = await atLunch();
  const places = [[0, 0], [20, 10], [-30, 15], [160, 0], [10, -10], [0, 0], [-150, 20], [5, 5]];
  for (let i = 0; i < 100; i++) await drift.fix(at('12:00') + i * 30_000 + 10_000, off(RIVER_INN, places[Math.floor(i / 12) % 8][0], places[Math.floor(i / 12) % 8][1]), { accuracy: 65, speed: null });
  await lock(drift, at('12:51'));
  assert.deepEqual(await stops(drift), ['11:59–12:49 A stop · 50 min']);
});

test("one wrong position doesn't cut a stop in two: the first of the morning after a night at the inn (or the first two), one in the middle of a lunch, one early in a short stop", async () => {
  for (const strays of [[[250, 100]], [[900, 400]], [[900, 400], [300, 120]]]) {
    const k = await kit({ start: at('20:20') });
    await k.drive(BIXBY, RIVER_INN, at('20:25'), at('20:55'), 10);
    await k.stay(RIVER_INN, at('20:55'), at('21:30'), 10);
    await lock(k, at('21:30') + 1000);
    await open(k, at('07:30', NEXT));
    for (const [i, [m, accuracy]] of strays.entries()) await k.fix(at('07:30', NEXT) + 2000 + i * 2000, off(RIVER_INN, m, 0), { accuracy, speed: null });
    await k.stay(RIVER_INN, at('07:30', NEXT) + 5000, at('07:50', NEXT), 10);
    await lock(k, at('07:50', NEXT) + 1000);
    assert.deepEqual(await stops(k), [`20:54–07:49 A stop · 10 hr, 55 min${UNSEEN}`], `${strays.length} wrong, ${strays[0][0]} m off`);
  }
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:25'), 10);
  await k.fix(at('12:25:05'), off(RIVER_INN, 250, 0), { accuracy: 65 });
  await k.stay(RIVER_INN, at('12:25:15'), at('12:50'), 10);
  await lock(k, at('12:50') + 1000);
  assert.deepEqual(await stops(k), ['11:59–12:49 A stop · 50 min']);
  const short = await atLunch();
  await short.stay(RIVER_INN, at('12:00'), at('12:06'), 10);
  await short.fix(at('12:06:05'), off(RIVER_INN, 250, 0), { accuracy: 65 });
  await short.stay(RIVER_INN, at('12:06:15'), at('12:12'), 10);
  await lock(short, at('12:12') + 1000);
  assert.deepEqual(await stops(short), ['11:59–12:11 A stop · 12 min'], 'six minutes in, and six more');
});

test("a way leaves at its stop's end: a walk between two places 500 m apart, and a drive after nine minutes and fifty seconds, locked in the pocket", async () => {
  const walked = await atLunch();
  const b = off(RIVER_INN, 500, 0);
  await walked.stay(RIVER_INN, at('12:00'), at('12:30'), 10);
  await walked.drive(RIVER_INN, b, at('12:30') + 2000, at('12:37'), 2);
  await walked.stay(b, at('12:37:10'), at('13:05'), 10);
  await lock(walked, at('13:05') + 1000);
  assert.deepEqual(await road(walked), ['11:30 Drove 8.7 mi · 30 min', '11:59–12:30 A stop · 31 min', '12:30 Walked 0.2 mi · 4 min', '12:34–13:05 A stop · 31 min']);
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:09:50'), 10);
  await lock(k, at('12:09:51'));
  await open(k, at('12:13'));
  await k.stay(off(RIVER_INN, 900, 0), at('12:13') + 2000, at('12:33'), 10);
  await lock(k, at('12:33') + 1000);
  assert.deepEqual(await road(k), ['11:30 Drove 8.7 mi · 30 min', '11:59–12:09 A stop · 10 min', '12:09 Drove 0.6 mi · 3 min', '12:13–12:32 A stop · 20 min']);
});

test('no way starts inside a stop: walked or driven straight off, or to the car 150 m on and sat there first', async () => {
  for (const [speed, far, minutes, rows] of /** @type {[number | null, number, number, string[]][]} */ ([
    [1.2, 400, 0, ['11:59–13:00 A stop · 1 hr, 1 min', '13:00 Drove 54 mi · 50 min']],
    [null, 400, 0, ['11:59–13:01 A stop · 1 hr, 1 min', '13:01 Drove 54 mi · 50 min']],
    [1.2, 150, 3, ['11:59–13:00 A stop · 1 hr, 1 min', '13:00 Drove 54 mi · 49 min']],
    [null, 150, 8, ['11:59–13:01 A stop · 1 hr, 1 min', '13:01 Drove 54 mi · 54 min']],
  ])) {
    const k = await atLunch();
    await k.stay(RIVER_INN, at('12:00'), at('13:00'), 10);
    let t = at('13:00');
    for (let x = 12; x <= far; x += 12) await k.fix((t += 10_000), off(RIVER_INN, x, 0), { speed });
    for (let i = 0; i < minutes * 6; i++) await k.fix((t += 10_000), off(RIVER_INN, far, 0), { speed: speed === null ? null : 0 });
    await k.drive(off(RIVER_INN, far, 0), HEARST, t + 10_000, t + 45 * MIN, 10);
    await k.to(t + 46 * MIN);
    assert.deepEqual((await road(k)).slice(1), rows, `${far} m at ${speed} m/s, ${minutes} min at the car`);
  }
});

/** A plan item at a place, from a time. */
const item = (/** @type {string} */ title, /** @type {{ lat: number, lng: number }} */ p, /** @type {string} */ hm, day = '2026-11-27') => ({ title, fixed: false, start: { at: iso(hm, day), tz: LA }, place: { name: title, ...p } });
/** They walk from a to b at 1.3 m/s from t0; when they get there. */
const walk = async (/** @type {Kit} */ k, /** @type {{ lat: number, lng: number }} */ a, /** @type {{ lat: number, lng: number }} */ b, /** @type {number} */ t0) => {
  const t1 = t0 + (meters(a, b) / 1.3) * 1000;
  await k.drive(a, b, t0, t1, 5);
  return t1;
};

test('breakfast 150 m from the inn, on the side away from where they came, is a stop of its own, seen on the way there or first opened there', async () => {
  const cafe = off(RIVER_INN, 150, 0);
  const plan = { inn: item('River Inn', RIVER_INN, '20:30'), cafe: item('Breakfast Cafe', cafe, '08:00', NEXT) };
  for (const [firstThere, rows] of /** @type {[boolean, string[]][]} */ ([
    [false, ['20:34–07:52 River Inn · 11 hr, 18 min (partly unseen) · stamp', '07:52–08:50 Breakfast Cafe · 58 min · stamp', '08:50 Walked 0.9 mi · 18 min']],
    [true, ['20:34–21:30 River Inn · 56 min · stamp', '21:30 Walked 0.1 mi · 10 hr, 30 min (partly unseen)', '08:00–08:52 Breakfast Cafe · 52 min · stamp', '08:52 Walked 0.8 mi · 17 min']],
  ])) {
    const k = await kit({ start: at('20:20'), plan });
    await walk(k, off(RIVER_INN, -900, 0), RIVER_INN, at('20:25'));
    await k.stay(RIVER_INN, at('20:37'), at('21:30'), 10);
    await lock(k, at('21:30') + 1000);
    let t = at('08:00', NEXT);
    await open(k, firstThere ? t : at('07:50', NEXT));
    if (!firstThere) {
      await k.stay(RIVER_INN, at('07:50', NEXT) + 3000, at('07:52', NEXT), 10);
      t = await walk(k, RIVER_INN, cafe, at('07:52', NEXT) + 5000);
    }
    await k.stay(cafe, t + (firstThere ? 3000 : 5000), at('08:50', NEXT), 10);
    await walk(k, cafe, off(cafe, 1500, 0), at('08:50', NEXT) + 5000);
    assert.deepEqual((await road(k)).slice(1), rows, firstThere ? 'first opened at breakfast' : 'seen on the way');
  }
});

test("a shrine, a garden, lunch and the night's hotel, 150 m apart, each on from the last, are four stops", async () => {
  const [shrine, garden, lunch, hotel] = [0, 150, 300, 450].map((m) => off(BIXBY, m, 0));
  // Only the shrine and the garden are on the plan: lunch and the hotel take the nearest plan place's name.
  const k = await kit({ start: at('09:40'), plan: { shrine: item('Shrine', shrine, '10:00'), garden: item('Garden', garden, '10:20') } });
  await walk(k, off(BIXBY, -600, 0), shrine, at('09:40'));
  await k.stay(shrine, at('09:48'), at('10:03'), 10);
  let from = shrine;
  let t = at('10:03');
  for (const [to, until] of /** @type {const} */ ([[garden, '10:35'], [lunch, '11:40'], [hotel, '12:30']])) {
    t = await walk(k, from, to, t + 5000);
    await k.stay(to, t + 5000, at(until), 10);
    [from, t] = [to, at(until)];
  }
  await lock(k, t + 1000);
  assert.deepEqual((await road(k)).slice(1), ['09:45–10:03 Shrine · 18 min · stamp', '10:03–10:35 Garden · 32 min · stamp', '10:36–11:41 Garden · 1 hr, 5 min · stamp', '11:41–12:29 Garden · 48 min · stamp']);
});

test('a planned morning, each place 120 m on from the last: the garden, lunch and the museum, each by its own name', async () => {
  const places = /** @type {[string, string, string, number][]} */ ([['Test Garden', '10:00', '10:30', 0], ['Test Lunch', '10:33', '11:33', 120], ['Test Museum', '11:36', '12:16', 240]]);
  const plan = Object.fromEntries(places.map(([name, from, , m], i) => [`p${i}`, item(name, off(RIVER_INN, m, 0), from)]));
  const k = await kit({ start: at('09:40'), plan });
  let [x, t] = [-500, at('09:52')];
  const walkTo = async (/** @type {number} */ m) => {
    for (; x < m; x += 12, t += 10_000) await k.fix(t, off(RIVER_INN, x, 0), { speed: 1.2 });
    x = m;
  };
  for (const [, , until, m] of places) {
    await walkTo(m);
    for (; t < at(until); t += 10_000) await k.fix(t, off(RIVER_INN, m, 0), { speed: 0 });
  }
  await walkTo(x + 700);
  await lock(k, t);
  assert.deepEqual((await road(k)).slice(1), ['09:56–10:30 Test Garden · 34 min · stamp', '10:30–11:34 Test Lunch · 1 hr, 4 min · stamp', '11:34–12:18 Test Museum · 44 min · stamp', '12:18 Walked 0.3 mi · 7 min']);
});

test('lunch, then a walk of 400 m with no speed from the phone, reads as walked; and a walk of 500 m out and back to the same table leaves two stops', async () => {
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:40'), 10);
  let t = at('12:40');
  for (let x = 0; x <= 400; x += 1.3, t += 1000) await k.fix(t, off(RIVER_INN, x, 0), { speed: null });
  await k.stay(off(RIVER_INN, 400, 0), t + 1000, at('13:10'), 10);
  await lock(k, at('13:10') + 1000);
  assert.deepEqual((await road(k)).slice(1), ['11:59–12:41 A stop · 41 min', '12:41 Walked 0.1 mi · 2 min', '12:42–13:09 A stop · 27 min']);
  const back = await atLunch();
  await back.stay(RIVER_INN, at('12:00'), at('12:30'), 10);
  const away = off(RIVER_INN, 500, 0);
  t = await walk(back, RIVER_INN, away, at('12:30') + 5000);
  t = await walk(back, away, RIVER_INN, t + 5000);
  await back.stay(RIVER_INN, t + 5000, at('13:20'), 10);
  await lock(back, at('13:20') + 1000);
  assert.deepEqual((await road(back)).slice(1), ['11:59–12:30 A stop · 31 min', '12:30 Walked 0.4 mi · 10 min', '12:40–13:19 A stop · 39 min']);
});

test('what is written: only that annai saw them there still, at the time it did, and no position; once every ten minutes on screen, as they move on, and at a lock', async () => {
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:25'), 10);
  await k.drive(RIVER_INN, NEPENTHE, at('12:25') + 10_000, at('12:40'), 10);
  assert.deepEqual(await stood(k), [at('12:10'), at('12:20'), at('12:25') + 10_000]);
  const [e] = await k.events(['stood']);
  assert.deepEqual([e.actor, e.data], ['system', {}], 'the point before it says where, so whatever holds positions back holds nothing of this');
  // On a walk or a drive the points say it: a lock writes nothing when no fix since the last one found them there.
  await lock(k, at('12:40') + 1000);
  assert.equal((await stood(k)).length, 3);
  await open(k, at('12:45'));
  for (let s = 0; s <= 300; s += 2) await k.fix(at('12:45') + s * 1000, off(NEPENTHE, s * 1.4, 0), { speed: 1.4 });
  assert.equal((await stood(k)).length, 3);
  for (const [s, m] of [[10, 460], [14, 466]]) await k.fix(at('12:50') + s * 1000, off(NEPENTHE, m, 0), { speed: 1.4 }); // kept, then too near to be one
  await lock(k, at('12:51'));
  assert.deepEqual((await stood(k)).slice(3), [at('12:50:14')]);
  // Nor does a second line follow one at the same place with no fix between: a lock just after the ten minutes' line.
  const again = await atLunch();
  await again.stay(RIVER_INN, at('12:00'), at('12:10'), 10);
  await lock(again, at('12:10') + 1000);
  assert.deepEqual(await stood(again), [at('12:10')]);
});

test('thirty looks at one place write a line each and no point; with GPS off, or none in a look, nothing', async () => {
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:01') + 30_000, 10);
  const points = (await k.events(['location'])).length;
  for (let i = 0; i < 30; i++) {
    const t = at('12:02') + i * 4 * MIN;
    await k.stay(off(RIVER_INN, (i % 7) * 5, 0), t, t + 20_000, 5);
    await lock(k, t + 21_000);
    await open(k, t + 3 * MIN);
  }
  const lines = await stood(k);
  assert.ok(lines.length <= 30 + 1, `${lines.length} lines`);
  assert.equal((await k.events(['location'])).length, points);
  assert.deepEqual(await stops(k), ['11:59–13:58 A stop · 1 hr, 59 min']);
  // A look with no position in it, wherever they are, says nothing.
  await lock(k, at('15:00'));
  await open(k, at('16:00'));
  await k.fix(at('16:00') + 1000, off(RIVER_INN, 800, 0), { accuracy: 1500 });
  await lock(k, at('16:00') + 5000);
  assert.deepEqual(await stood(k), lines);
  // Nor does a lock with GPS off, though annai saw them there until it was switched off.
  await open(k, at('16:10'));
  await k.stay(RIVER_INN, at('16:10') + 1000, at('16:12'), 10);
  await gps(k, at('16:12') + 5000, false);
  const until = await stood(k);
  assert.equal(until.at(-1), at('16:11') + 51_000);
  for (const hm of ['16:20', '16:30']) { await lock(k, at(hm)); await open(k, at(hm) + MIN); }
  assert.deepEqual(await stood(k), until);
});

test('GPS denied, or Precise Location off and a day about a town: no stop is made up', async () => {
  const denied = await kit({ start: at('12:00') });
  denied.sensors.error('denied');
  await denied.settle();
  await lock(denied, at('12:30'));
  await open(denied, at('13:00'));
  await gps(denied, at('13:10'), false);
  assert.deepEqual([await stood(denied), await road(denied)], [[], []]);
  const coarse = await kit({ start: at('10:00') });
  for (let i = 0; i < 8; i++) {
    const t = at('10:00') + i * 50 * MIN;
    await open(coarse, t);
    await coarse.fix(t + 5000, off(BIXBY, 900 * i, 0), { accuracy: 4000, speed: null });
    await coarse.fix(t + MIN, off(BIXBY, 900 * i + 100, 0), { accuracy: 4000, speed: null });
    await lock(coarse, t + 2 * MIN);
  }
  assert.deepEqual([await stood(coarse), await road(coarse)], [[], []]);
});

test('another conversation takes the play while they stand there: nothing of it goes into the trip left, nor of the old place into the new one', async () => {
  const k = await liveKit({ start: at('09:00') });
  const [a, b] = [await k.chat('One'), await k.chat('Two')];
  await k.ws.patch(k.trip, '/trip.json', { start: '2026-12-20', end: '2026-12-21' }, { author: 'user' }); // nothing is happening: the open one is in play
  k.agent.opened(a);
  await k.settle();
  await k.stay(RIVER_INN, at('09:00'), at('09:15'), 10);
  k.agent.opened(b);
  await k.settle();
  await lock(k, at('09:16'));
  const of = async (/** @type {string} */ id) => (await k.events(['location', 'stood'], id)).map((e) => e.type);
  assert.deepEqual([await of(a), await of(b)], [['location', 'stood'], []]);
});

test('"annai was closed for" counts from the newest thing by time: the line before a `stood` stamped earlier, or a `stood` itself', async () => {
  const since = async (/** @type {Kit} */ k, /** @type {number} */ t) => {
    k.live.dispose(); // the page is gone: nothing comes due until the next one
    await k.to(t);
    k.agent.wakes.length = 0;
    await k.restart();
    await k.fix(t + 5000, RIVER_INN);
    return k.agent.wakes.map((/** @type {any} */ w) => /annai was [a-z ]+ for [^)]*\(since [^)]*/.exec(w.text)?.[0]).filter(Boolean);
  };
  const tea = (/** @type {Kit} */ k, /** @type {string} */ hm) => k.live.setWatch(k.trip, { when: { type: 'time', at: `2026-11-27T${hm}:00-08:00` }, fallback: 'Tea.' });
  // The phone quiet on the table, a word typed at 12:40, then locked: the lock's `stood` is of 12:00.
  const quiet = await atLunch();
  await quiet.fix(at('12:00:20'), RIVER_INN);
  await tea(quiet, '12:47');
  await quiet.to(at('12:40'));
  await logEvent(quiet.store, quiet.trip, { type: 'msg.user', actor: 'user', data: { text: 'What now?' } }, at('12:40'));
  await lock(quiet, at('12:45'));
  assert.deepEqual(await since(quiet, at('12:50')), ['annai was closed for 10 min (since 12:40']);
  // The page dies on screen: the `stood` of ten minutes after the point is the newest.
  const died = await atLunch();
  died.ws.now = () => died.clock.now(); // the watch's file is written on the day too
  await tea(died, '12:20');
  await died.stay(RIVER_INN, at('12:00'), at('12:11'), 10);
  assert.deepEqual(await since(died, at('12:25')), ['annai was closed for 15 min (since 12:10']);
});

test("a finished simulation's trip left open with GPS on takes no line of how long they stood on the real road", async () => {
  const k = await atLunch();
  await k.ws.patch(k.trip, '/trip.json', { simulation: true }, { author: 'user' });
  await k.settle();
  await k.stay(RIVER_INN, at('12:00'), at('12:15'), 10);
  await lock(k, at('12:15') + 1000);
  assert.deepEqual(await stood(k), []);
});

/** The phone has no room for entries of a type, from now on. @param {Kit} k @param {string} type */
function noRoomFor(k, type) {
  const tx = k.store.tx.bind(k.store);
  k.store.tx = /** @type {any} */ ((/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => tx(names, mode, (t) => fn(new Proxy(t, {
    get: (o, key) => (key === 'appendEvent' ? (/** @type {string} */ scope, /** @type {any} */ e) => (e.type === type ? Promise.reject(new Error('The disk is full.')) : o.appendEvent(scope, e)) : /** @type {any} */ (o)[key]),
  }))));
}

test('a line the phone has no room for is told once, and the reminders go on', async () => {
  /** @type {unknown[]} */
  const problems = [];
  const k = await liveKit({ start: at('11:20'), problem: (e) => { problems.push(e); } });
  await k.live.setWatch(k.trip, { when: { type: 'time', at: '2026-11-27T12:30:00-08:00' }, fallback: 'Tea.' });
  noRoomFor(k, 'stood');
  await k.stay(RIVER_INN, at('12:00'), at('12:35'), 10);
  assert.equal(problems.length, 1);
  assert.equal(k.agent.wakes.filter((/** @type {any} */ w) => /the time came/.test(w.text)).length, 1);
  await k.live.setLive(false);
  assert.deepEqual([k.live.on, k.sensors.gpsOn(), problems.length], [false, false, 1], 'and GPS goes off all the same');
});

test("where the phone had no room for the new place's points, nothing is said of a longer stay at the old one", async () => {
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:20'), 10);
  noRoomFor(k, 'location');
  await k.drive(RIVER_INN, NEPENTHE, at('12:20') + 10_000, at('12:35'), 10);
  await k.stay(NEPENTHE, at('12:35'), at('13:05'), 10);
  await lock(k, at('13:05') + 1000);
  assert.deepEqual(await stops(k), ['11:59–12:20 A stop · 20 min']);
});

test("a simulated day says how long its stops were, as on the road; and its log is the simulation's own", async () => {
  const k = await liveKit({ live: false });
  const agent = /** @type {any} */ (Object.assign(k.agent, { busy: false, idle: async () => {}, open: async (/** @type {string | null} */ id) => { k.agent.opened(id); }, useClock: () => () => {} }));
  const run = new SimRun({ store: k.store, ws: k.ws, registry: k.registry, agent, live: k.live });
  const p = (/** @type {any} */ x, o = {}) => ({ lat: x.lat, lng: x.lng, ...o });
  await run.start({ kind: 'itinerary', itinerary: {
    name: 'A short day', timezone: LA, start: '2026-11-27T09:00:00-08:00', endMin: 30,
    route: [p(BIXBY, { name: 'Bixby', leave: '09:05' }), p(RIVER_INN, { name: 'Lunch', arrive: '09:35', leave: '10:35' }), p(NEPENTHE, { name: 'End', arrive: '10:50' })],
    marks: [{ at: '09:50', kind: 'hide' }, { at: '10:40', kind: 'show' }], // locked at lunch, unlocked on the road
  } }, { speed: 'fast' });
  await run.finished;
  assert.equal(run.state?.error, null);
  const trip = /** @type {string} */ (run.state?.trip);
  const j = await readJourney({ store: k.store, ws: k.ws, trip });
  const stays = j.entries.filter((e) => e.kind === 'stay').map((e) => { const l = entryLine(e, LA); return `${l.when} ${l.text}`; });
  assert.deepEqual(stays, ['09:34–09:49 A stop · 15 min', '10:49–11:20 A stop · 30 min']);
  assert.deepEqual(await stood(k), [], 'nothing in the trip open before');
});

test('a recorded trip played as a simulation stays at a stop until annai last saw them there', async () => {
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:50'), 10);
  await lock(k, at('12:50') + 1000);
  await open(k, at('13:30'));
  await k.drive(NEPENTHE, HEARST, at('13:30') + 5000, at('14:00'), 10);
  await lock(k, at('14:01'));
  const agent = /** @type {any} */ (Object.assign(k.agent, { busy: false, idle: async () => {}, open: async (/** @type {string | null} */ id) => { k.agent.opened(id); }, useClock: () => () => {} }));
  const run = new SimRun({ store: k.store, ws: k.ws, registry: k.registry, agent, live: k.live });
  await run.start({ kind: 'trip', trip: k.trip }, { speed: 'fast' });
  await run.finished;
  assert.equal(run.state?.error, null);
  const j = await readJourney({ store: k.store, ws: k.ws, trip: /** @type {string} */ (run.state?.trip) });
  assert.deepEqual(j.entries.filter((e) => e.kind === 'stay').map((e) => { const l = entryLine(e, LA); return `${l.when} ${l.text}`; }), ['11:59–12:50 A stop · 50 min']);
});

test("the Trace has it with the location points, in words", async () => {
  await import('./screen-kit.js');
  const { renderTrace } = await import('../../src/ui/screens/trace.js');
  const k = await atLunch();
  await k.stay(RIVER_INN, at('12:00'), at('12:11'), 10);
  const rows = async (/** @type {string} */ kind, type = '') => {
    const screen = /** @type {any} */ (await renderTrace({ store: k.store, ws: k.ws }, { params: { kind, type } }));
    return screen.all.filter((/** @type {any} */ e) => e.tag === 'li').map((/** @type {any} */ e) => e.textContent).filter((/** @type {string} */ x) => x.includes('stood'));
  };
  const [line, ...more] = await rows('Location');
  assert.match(line, /system\s*still there\{/);
  assert.deepEqual([more, await rows('GPS')], [[], []]);
  assert.deepEqual([await rows('Everything'), (await rows('Everything', 'stoo')).length], [[], 1], 'Everything leaves it to Location, unless it is asked for by name');
});

test('a log with no `stood` at all, from before annai wrote them: its stops as they were, with no mark, and a photo of those hours keeps the stop\'s name', async () => {
  const k = await kit({ live: false, plan: { lunch: item('Test Diner', RIVER_INN, '12:00') } });
  const log = (/** @type {string} */ hm, /** @type {any} */ p, day = '2026-11-27') => logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng, accuracy: 8, speed: 0 } }, at(hm, day));
  await log('11:30', BIXBY);
  await log('12:00', RIVER_INN);
  await log('12:01', off(RIVER_INN, 12, 0));
  await log('13:50', off(RIVER_INN, 25, 10));
  await log('14:20', NEPENTHE);
  await log('08:00', off(NEPENTHE, 20, 0), NEXT);
  await k.ws.write(k.trip, '/files/lunch.jpg', new Uint8Array([1]), { author: 'user', type: 'image/jpeg', meta: { taken: '2026-11-27T12:40:00' } });
  assert.deepEqual(await stops(k), ['12:00–13:50 Test Diner · 1 hr, 50 min', '14:20–08:00 A stop · 17 hr, 40 min']);
  assert.deepEqual((await road(k)).filter((x) => x.includes('Went on')), ['11:30–12:00 Went on · 30 min unseen', '13:50–14:20 Went on · 30 min unseen'], 'new to it: the ways between, where it had nothing');
  assert.match(recapText(await journey(k)), /\t\/trip\/files\/lunch\.jpg\tTest Diner\t/);
  // Opened again at home weeks later, GPS on, it gets one after its own days: that says nothing of them.
  await logEvent(k.store, k.trip, { type: 'stood', data: {} }, at('12:00', '2026-12-20'));
  assert.deepEqual(await stops(k), ['12:00–13:50 Test Diner · 1 hr, 50 min', '14:20–08:00 A stop · 17 hr, 40 min']);
  // annai updated on the way: from the first one on, not the days before it.
  await logEvent(k.store, k.trip, { type: 'stood', data: {} }, at('08:10', NEXT));
  await logEvent(k.store, k.trip, { type: 'stood', data: {} }, at('10:00', NEXT));
  assert.deepEqual(await stops(k), ['12:00–13:50 Test Diner · 1 hr, 50 min', '14:20–10:00 A stop · 19 hr, 40 min (partly unseen)']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointsOf, segmentsOf, legsOf, thin, positionAt, fractionAt, fit, jumps } from '../../src/core/after/route.js';
import { meters } from '../../src/core/live/geo.js';
import { at, off, MONTEREY, BIXBY, NEPENTHE, HEARST, CAMBRIA } from './live-kit.js';
import { road, MORNING } from './after-kit.js';
import { cpuMs } from './cpu.js';

const MIN = 60_000;

test('location entries as points, in time order; entries that are not a position are left out', () => {
  const pts = pointsOf([
    { ts: 3, data: { lat: 36.1, lng: -121.6, accuracy: 8, speed: 12.5 } }, { ts: 1, data: { lat: 36, lng: -121.5 } },
    { ts: 2, data: { lat: 'x', lng: 1 } }, { ts: 4 }, { ts: 5, data: { lat: 91, lng: 0 } }, { ts: NaN, data: { lat: 1, lng: 1 } },
  ]);
  assert.deepEqual(pts, [{ lat: 36, lng: -121.5, at: 1 }, { lat: 36.1, lng: -121.6, at: 3, accuracy: 8, speed: 12.5 }]);
});

test('stays of 10 minutes or more, placed where the time went, and the moves between; a jump makes a move partly unseen (choice 7)', () => {
  const legs = legsOf(MORNING);
  assert.deepEqual(legs.map((l) => l.kind), ['move', 'stay', 'move', 'stay']);
  const [drive, bixby, on, castle] = /** @type {any[]} */ (legs);
  assert.equal(drive.mode, 'drive');
  assert.ok(Math.abs(drive.km - meters(MONTEREY, BIXBY) / 1000) < 1, String(drive.km));
  assert.equal(drive.gap, false);
  assert.deepEqual([bixby.lat, bixby.lng], [BIXBY.lat, BIXBY.lng]);
  assert.ok(Math.abs(bixby.from - at('09:30')) <= 30_000 && Math.abs(bixby.to - at('09:50')) <= 30_000);
  assert.equal(on.gap, true); // the phone was locked from Nepenthe to Hearst Castle
  assert.equal(on.from, bixby.to);
  assert.deepEqual([castle.lat, castle.lng, castle.from, castle.to], [HEARST.lat, HEARST.lng, at('16:40'), at('18:15')]);
});

test('walking is a walk; nothing, one point, or every point at one spot is no move', () => {
  const walk = [{ ...MONTEREY, at: at('08:00') }, { ...MONTEREY, at: at('08:20') }, ...road(MONTEREY, off(MONTEREY, 2000, 0), at('08:20:05'), at('08:45'), 10)];
  assert.deepEqual(legsOf(walk).map((l) => [l.kind, /** @type {any} */ (l).mode ?? '']), [['stay', ''], ['move', 'walk']]);
  assert.deepEqual(legsOf([]), []);
  assert.deepEqual(legsOf([{ ...MONTEREY, at: 0 }]), []);
  assert.deepEqual(legsOf([{ ...MONTEREY, at: 0 }, { ...off(MONTEREY, 10, 0), at: 5 * MIN }]), []);
});

test('the track splits where it jumps: the phone locked, or a flight', () => {
  assert.deepEqual(segmentsOf(MORNING).map((s) => s.length), [MORNING.length - 2, 2]);
  assert.equal(jumps({ ...MONTEREY, at: 0 }, { ...CAMBRIA, at: 60_000 }), true); // 150 km in a minute
  assert.equal(jumps({ ...MONTEREY, at: 0 }, { ...off(MONTEREY, 900, 0), at: 30 * MIN }), false);
  assert.deepEqual(segmentsOf([]), []);
});

test('the drawn route keeps at most 1500 points, its ends, and its shape, quickly even for a five-day trip (choice 8)', () => {
  /** @type {any[]} */
  const wiggly = [];
  for (let i = 0; i < 50_000; i++) wiggly.push({ lat: 36 + i * 1e-5, lng: -121.5 + Math.sin(i / 50) * 0.01, at: i * 5000 });
  const t0 = cpuMs();
  const drawn = thin(segmentsOf(wiggly));
  const ms = cpuMs() - t0;
  const n = drawn.reduce((s, x) => s + x.length, 0);
  assert.ok(n <= 1500 && n > 200, String(n));
  assert.deepEqual(drawn[0][0], wiggly[0]);
  assert.deepEqual(drawn.at(-1)?.at(-1), wiggly.at(-1));
  assert.ok(ms < 3000, `${Math.round(ms)} ms of CPU`); // 0.4 s here; a quadratic thinning of 50,000 points takes minutes
  assert.deepEqual(thin([[{ lat: 1, lng: 1, at: 0 }]]), [[{ lat: 1, lng: 1, at: 0 }]]);
});

test('where the user was at a moment: between points by the time; held during a jump; the ends before and after', () => {
  const drawn = thin(segmentsOf(MORNING));
  const mid = /** @type {{ lat: number, lng: number }} */ (positionAt(drawn, at('09:15')));
  assert.ok(Math.abs(mid.lat - (MONTEREY.lat + BIXBY.lat) / 2) < 0.01, String(mid.lat));
  assert.deepEqual(positionAt(drawn, at('12:00')), { lat: NEPENTHE.lat, lng: NEPENTHE.lng });
  assert.deepEqual(positionAt(drawn, at('06:00')), { lat: MONTEREY.lat, lng: MONTEREY.lng });
  assert.deepEqual(positionAt(drawn, at('23:00')), { lat: off(HEARST, 20, 20).lat, lng: off(HEARST, 20, 20).lng });
  assert.equal(positionAt([], 0), null);
  assert.equal(fractionAt(drawn[0], at('08:00')), 0);
  assert.equal(fractionAt(drawn[0], at('11:00')), 1);
  const half = fractionAt(drawn[0], at('09:15'));
  assert.ok(half > 0.2 && half < 0.35, String(half)); // half of Monterey–Bixby, of a piece that goes on to Nepenthe
});

test('a flat map: north up, west left, inside its padding; one point sits in the middle; the date line is crossed, not wrapped', () => {
  const m = fit([MONTEREY, CAMBRIA, BIXBY], { width: 1000, pad: 40 });
  const [mx, my] = m.xy(MONTEREY);
  const [cx, cy] = m.xy(CAMBRIA);
  assert.ok(my < cy, 'Monterey is north of Cambria');
  assert.ok(mx < cx, 'Monterey is west of Cambria');
  for (const [x, y] of [[mx, my], [cx, cy]]) assert.ok(x >= 39 && x <= 961 && y >= 39 && y <= m.height - 39, `${x},${y}`);
  assert.ok(m.height >= 500 && m.height <= 1300, String(m.height));
  const one = fit([MONTEREY], { width: 1000 });
  assert.deepEqual(one.xy(MONTEREY), [500, one.height / 2]);
  const fiji = fit([{ lat: -17, lng: 179.9 }, { lat: -17.1, lng: -179.9 }], { width: 1000 });
  const [ax] = fiji.xy({ lat: -17, lng: 179.9 });
  const [bx] = fiji.xy({ lat: -17.1, lng: -179.9 });
  assert.ok(bx > ax && bx - ax < 960, `${ax} ${bx}`);
});

test('where live mode saw them still there, the point before it in the log is seen until then; an hour or more between two words of it there is unseen; one with no point before it says nothing', () => {
  const log = [
    { ts: MIN, type: 'stood', data: {} }, { ts: 2 * MIN, type: 'location', data: { lat: 36, lng: -121, accuracy: 8, speed: 12 } },
    { ts: 12 * MIN, type: 'stood', data: {} }, { ts: 71 * MIN, type: 'stood', data: {} }, { ts: 132 * MIN, type: 'stood' }, { ts: NaN, type: 'stood' },
    { ts: 140 * MIN, type: 'location', data: { lat: 37, lng: -121 } },
  ];
  // 59 minutes from 12 to 71 are not unseen; 61 from 71 to 132 are.
  assert.deepEqual(pointsOf(log), [{ lat: 36, lng: -121, at: 2 * MIN, accuracy: 8, speed: 12, until: 132 * MIN, unseen: [[71 * MIN, 132 * MIN]] }, { lat: 37, lng: -121, at: 140 * MIN }]);
});

test('a stop is partly unseen where annai was not looking for an hour in one go: between two of its points with nothing seen between, or between two words of one', () => {
  const came = { ...CAMBRIA, at: 0 };
  const near = (/** @type {number} */ t) => ({ ...off(CAMBRIA, 60, 0), at: t * MIN });
  const spans = (/** @type {any[]} */ ...points) => /** @type {any} */ (legsOf(points).find((l) => l.kind === 'stay'))?.unseen;
  assert.deepEqual(spans(came, near(59)), [], '59 minutes');
  assert.deepEqual(spans(came, near(61)), [[0, 61 * MIN]], '61 minutes');
  assert.deepEqual(spans({ ...came, until: 30 * MIN }, near(89)), [], 'from the last word of them, not from when they came');
  assert.deepEqual(spans({ ...came, until: 30 * MIN }, near(91)), [[30 * MIN, 91 * MIN]]);
  assert.deepEqual(spans({ ...came, until: 80 * MIN, unseen: [[0, 70 * MIN]] }, { ...near(150), until: 240 * MIN, unseen: [[150 * MIN, 230 * MIN]] }), [[0, 70 * MIN], [80 * MIN, 150 * MIN], [150 * MIN, 230 * MIN]], 'each of them, in time order');
});

test('one wrong position, left within a minute for one back at the stop, cuts it in no two; one that was there a minute does', () => {
  const p = (/** @type {number} */ m, /** @type {number} */ sec) => ({ ...off(CAMBRIA, 0, m), at: sec * 1000 });
  const stops = (/** @type {number} */ held) => legsOf([p(0, 0), p(0, 1200), p(600, 1800), p(0, 1800 + held), p(0, 3600)]).filter((l) => l.kind === 'stay').length;
  assert.deepEqual([stops(59), stops(60)], [1, 2]);
});

test('a stop goes on from the one point they stayed at on the way in: ever longer visits a few streets apart are not one stop to the last', () => {
  /** A visit m meters east of the first, from one minute to another. @param {number} m @param {number} from @param {number} to */
  const visit = (m, from, to) => ({ ...off(CAMBRIA, m, 0), at: from * MIN, until: to * MIN });
  const stops = (/** @type {any[]} */ ...points) => legsOf(points).filter((l) => l.kind === 'stay').map((l) => [Math.round(meters(CAMBRIA, /** @type {any} */ (l))), l.from / MIN, l.to / MIN]);
  // A shrine, a garden, lunch, and the night's hotel, 150 m apart: lunch lies within 200 m of the garden, the hotel doesn't.
  assert.deepEqual(stops(visit(0, 0, 15), visit(150, 17, 47), visit(300, 49, 109), visit(450, 111, 711)), [[300, 0, 109], [450, 111, 711]]);
  // Twelve minutes in the car, then two hours at a table 170 m on, the car reached from 60 m before it: one stop, at the table.
  assert.deepEqual(stops(visit(-60, 0, 0), visit(0, 1, 13), visit(170, 15, 135)), [[170, 0, 135]]);
});

test('the way on leaves when annai last saw them at the stop, and they stay there on the map until then', () => {
  const came = { ...MONTEREY, at: at('09:00'), until: at('09:50') };
  const points = [came, { ...off(MONTEREY, 800, 0), at: at('09:55') }];
  const [stop, on] = /** @type {any[]} */ (legsOf(points));
  assert.deepEqual([stop.kind, stop.to, on.kind, on.from, on.to, on.mode], ['stay', at('09:50'), 'move', at('09:50'), at('09:55'), 'drive']); // 800 m in 5 minutes, not in 55
  assert.deepEqual(positionAt([points], at('09:45')), MONTEREY);
  assert.ok(Math.abs(meters(/** @type {any} */ (positionAt([points], at('09:52:30'))), MONTEREY) - 400) < 1);
  assert.equal(fractionAt(points, at('09:45')), 0);
  assert.ok(Math.abs(fractionAt(points, at('09:52:30')) - 0.5) < 1e-6);
  // A wait shorter than a stop's counts in the way's time: 300 m in 5 minutes on foot, not in the minute after annai last saw them.
  const [walk] = /** @type {any[]} */ (legsOf([{ ...MONTEREY, at: at('09:00'), until: at('09:04') }, { ...off(MONTEREY, 300, 0), at: at('09:05') }]));
  assert.deepEqual([walk.from, walk.mode], [at('09:00'), 'walk']);
  // A way whose two ends lie an hour unseen apart says so, though it is too short for a jump.
  const gapAt = (/** @type {string} */ hm) => /** @type {any} */ (legsOf([came, { ...off(MONTEREY, 350, 0), at: at(hm) }])[1]).gap;
  assert.deepEqual([gapAt('10:49'), gapAt('10:51')], [false, true]); // 59 and 61 minutes
  // A kilometer on five minutes after annai last saw them there is a way, not a jump, however long they had stayed.
  const [, far] = /** @type {any[]} */ (legsOf([came, { ...off(MONTEREY, 1200, 0), at: at('09:55') }]));
  assert.deepEqual([far.gap, far.km], [false, 1.2]);
});

test("a track's last point begins no stay: nothing after it says how long they stayed; seen there again ten minutes on, it is one", () => {
  const evening = [...road(HEARST, CAMBRIA, at('18:15'), at('18:32')), { ...CAMBRIA, at: at('18:32') }];
  assert.deepEqual(legsOf(evening).map((l) => l.kind), ['move']);
  const legs = legsOf([...evening, { ...off(CAMBRIA, 0, 150), at: at('19:02') }]);
  assert.deepEqual(legs.map((l) => l.kind), ['move', 'stay']);
  assert.deepEqual([/** @type {any} */ (legs[1]).lat, legs[1].to], [CAMBRIA.lat, at('19:02')]);
  assert.ok(Math.abs(legs[1].from - at('18:32')) <= 30_000);
  const two = (/** @type {number} */ ms) => legsOf([{ ...CAMBRIA, at: 0 }, { ...off(CAMBRIA, 0, 150), at: ms }]).map((l) => l.kind);
  assert.deepEqual([two(10 * MIN - 1000), two(10 * MIN)], [['move'], ['stay']]);
});

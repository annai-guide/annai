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

test('stays of 10 minutes or more, placed where the time went, and the moves between; six hours unseen after one are a leg of their own (choice 7)', () => {
  const legs = legsOf(MORNING);
  assert.deepEqual(legs.map((l) => l.kind), ['move', 'stay', 'move', 'unseen', 'stay']);
  const [drive, bixby, on, locked, castle] = /** @type {any[]} */ (legs);
  assert.equal(drive.mode, 'drive');
  assert.ok(Math.abs(drive.km - meters(MONTEREY, BIXBY) / 1000) < 1, String(drive.km));
  assert.equal(drive.gap, false);
  assert.deepEqual([bixby.lat, bixby.lng], [BIXBY.lat, BIXBY.lng]);
  assert.ok(Math.abs(bixby.from - at('09:30')) <= 30_000 && Math.abs(bixby.to - at('09:50')) <= 30_000);
  assert.deepEqual([on.mode, on.gap, on.from, on.to], ['drive', false, bixby.to, at('10:30')]);
  assert.deepEqual([locked.from, locked.to], [at('10:30'), at('16:40')]); // the phone was locked from Nepenthe to Hearst Castle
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

test('the dot goes on the drawn road as they went: it stands at a stop on a straight stretch, waits nine minutes in a queue, and is nowhere far from where they were', () => {
  // 40 km straight east, a point each 20 m: 20 m/s and then 10; fifty minutes at a stop, `stood` or (an older log) two points; nine in a queue; 30 m aside once.
  const track = (/** @type {boolean} */ stood) => {
    /** @type {any[]} */
    const out = [];
    let t = at('09:00');
    for (let m = 0; m <= 40_000; m += 20) {
      out.push({ ...off(CAMBRIA, m, m === 20_000 ? 30 : 0), at: t });
      if (m === 12_000) {
        if (stood) out.at(-1).until = t + 50 * MIN;
        t += 50 * MIN;
      }
      if (m === 31_000) t += 9 * MIN;
      t += m < 25_000 ? 1000 : 2000;
    }
    return out;
  };
  for (const stood of [true, false]) {
    const whole = track(stood);
    const drawn = thin([whole]);
    assert.ok(drawn[0].length < 30, `${drawn[0].length} points say it all`);
    const stop = /** @type {any} */ (legsOf(whole).find((l) => l.kind === 'stay'));
    assert.ok(stop.to - stop.from >= 50 * MIN);
    for (const p of whole) for (const t of [p.at, p.until ?? p.at]) assert.ok(meters(/** @type {any} */ (positionAt(drawn, t)), p) <= 10, `${stood} at ${new Date(t).toISOString()}`);
  }
});

test('a drawing of at most so many points keeps those without which the dot would be furthest off, and the two ends of every piece, however many the pieces', () => {
  const p = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ min, /** @type {number} */ until = 0) => ({ ...off(CAMBRIA, x, y), at: min * MIN, ...(until ? { until: until * MIN } : {}) });
  /** Which of the points a drawing of at most max keeps. @param {any[]} way @param {number} max */
  const kept = (way, max) => thin([way], max)[0].map((x) => way.indexOf(x));
  const bend = [p(0, 0, 0), p(1000, 300, 1), p(2000, 900, 2), p(3000, 200, 3), p(4000, 0, 4)]; // 150, 900 and 250 m off
  assert.deepEqual([5, 4, 3].map((max) => kept(bend, max)), [[0, 1, 2, 3, 4], [0, 2, 3, 4], [0, 2, 4]]);
  // On a steady way of 100 m a minute, but for a turn of 200 m at 1:20: where they came as if on the way and stayed 50 minutes, or came early and waited nine, that is kept before the turn.
  assert.deepEqual(kept([p(0, 0, 0), p(1000, 0, 10, 60), p(8000, 200, 80), p(10_000, 0, 100)], 3), [0, 1, 3]);
  assert.deepEqual(kept([p(0, 0, 0), p(1000, 0, 1, 10), p(8000, 200, 80), p(10_000, 0, 100)], 3), [0, 1, 3]);
  // 115 m too far north is more than 100 m east of the way, though a degree of longitude is the shorter one.
  assert.deepEqual(kept([p(0, 0, 0), p(100, 3000, 30), p(0, 7115, 70), p(0, 10_000, 100)], 3), [0, 2, 3]);
  // Two that need each other go together: the first alone would put the dot 166 m off at the second. So too where the first is the one hung on.
  assert.deepEqual(kept([p(0, 0, 0), p(1000, -99, 10), p(2000, 100, 20), p(4000, 0, 40)], 3), [0, 3]);
  assert.deepEqual(kept([p(0, 0, 0), p(2000, 100, 20), p(3000, -99, 30), p(4000, 0, 40)], 3), [0, 3]);
  // After a wait, the next points are measured from when they left: at the start until minute 50, then 10 km in ten minutes, so at 55 they are halfway, and the second point says 9,167 m.
  assert.deepEqual(kept([p(0, 0, 0, 50), p(2500, 100, 52.5), p(9167, 0, 55), p(10_000, 0, 60)], 3), [0, 2, 3]);
  const pieces = [0, 1, 2].map((k) => [p(k * 30_000, 0, k * 60), p(k * 30_000 + 500, 90, k * 60 + 1), p(k * 30_000 + 1000, 0, k * 60 + 2)]);
  assert.deepEqual(thin(pieces, 4).map((s) => s.length), [2, 2, 2]);
});

test('where the user was at a moment: between points by the time; held during a jump; the end after it, nowhere before it', () => {
  const drawn = thin(segmentsOf(MORNING));
  const mid = /** @type {{ lat: number, lng: number }} */ (positionAt(drawn, at('09:15')));
  assert.ok(Math.abs(mid.lat - (MONTEREY.lat + BIXBY.lat) / 2) < 0.01, String(mid.lat));
  assert.deepEqual(positionAt(drawn, at('12:00')), { lat: NEPENTHE.lat, lng: NEPENTHE.lng });
  assert.equal(positionAt(drawn, at('06:00')), null); // annai hadn't seen them there yet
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
  assert.deepEqual(spans(came, near(60)), [[0, 60 * MIN]], 'an hour');
  assert.deepEqual(spans(came, near(61)), [[0, 61 * MIN]], '61 minutes');
  assert.deepEqual(spans({ ...came, until: 30 * MIN }, near(89)), [], 'from the last word of them, not from when they came');
  assert.deepEqual(spans({ ...came, until: 30 * MIN }, near(91)), [[30 * MIN, 91 * MIN]]);
  assert.deepEqual(spans({ ...came, until: 80 * MIN, unseen: [[0, 70 * MIN]] }, { ...near(150), until: 240 * MIN, unseen: [[150 * MIN, 230 * MIN]] }), [[0, 70 * MIN], [80 * MIN, 150 * MIN], [150 * MIN, 230 * MIN]], 'each of them, in time order');
});

test("one wrong position, left within a minute for one back at the stop, doesn't cut it in two; one that was there a minute does", () => {
  const p = (/** @type {number} */ m, /** @type {number} */ sec) => ({ ...off(CAMBRIA, 0, m), at: sec * 1000 });
  const stops = (/** @type {number} */ held) => legsOf([p(0, 0), p(0, 1200), p(600, 1800), p(0, 1800 + held), p(0, 3600)]).filter((l) => l.kind === 'stay').length;
  assert.deepEqual([stops(59), stops(60)], [1, 2]);
});

/** A point m meters east of Cambria, from a minute on, and until annai saw them there. @param {number} m @param {number} from @param {number} [to] */
const visit = (m, from, to) => ({ ...off(CAMBRIA, m, 0), at: from * MIN, ...(to === undefined ? {} : { until: to * MIN }) });
/** Each stop: how far east of Cambria it is placed, and from when to when, in minutes. */
const staysOf = (/** @type {any[]} */ ...points) => legsOf(points).filter((l) => l.kind === 'stay').map((l) => [Math.round(meters(CAMBRIA, /** @type {any} */ (l))), l.from / MIN, l.to / MIN]);

test("two stops with no point between them are one where their positions can't tell the places apart, placed where they stayed longest", () => {
  // The first ends at the point 150 m on; the next starts more than 200 m from the first's first point.
  const two = (/** @type {number} */ m, /** @type {number} */ accuracy, back = 50) => staysOf(...[visit(0, 0), visit(150, 1, 30), visit(m, 31, back)].map((p) => ({ ...p, accuracy })));
  assert.deepEqual(two(230, 8), [[150, 0, 30], [230, 31, 50]], 'a cafe and a shop 80 m apart, by positions good to 8 m');
  assert.deepEqual(two(230, 65), [[150, 0, 50]], 'one table by positions good to 65 m');
  assert.deepEqual([two(205, 17), two(205, 18)].map((x) => x.length), [2, 1], '55 m apart: 20 and both accuracies');
  assert.deepEqual(two(230, 65, 90), [[230, 0, 90]], 'the second the longer');
  assert.deepEqual(two(1050, 1400), [[150, 0, 30], [1050, 31, 50]], '900 m apart, however coarse the positions');
});

test('a point they were at a moment after a long wait 150 m back does not name the stop', () => {
  // At the table until 0:50, a point 150 m on from 0:53 to 0:54, the next one 10 km off at 3:00.
  assert.deepEqual(staysOf(visit(0, 0, 50), visit(150, 53, 54), visit(10_000, 180)), [[0, 0, 54]]);
});

test('a wrong position does not name the stop, held longer than any right one', () => {
  // Strolling 25 m to and fro for 12 minutes, a point each 20 s; 40 s of it the phone says 400 m off.
  const stroll = Array.from({ length: 36 }, (_, k) => visit(k % 2 * 25, (k > 9 ? k + 2 : k) / 3));
  assert.deepEqual(staysOf(...stroll.slice(0, 10), visit(400, 10 / 3), ...stroll.slice(10)).map(([m]) => m <= 25), [true]);
});

test("a way's speed is not told by a short first step out of a stop; it is by the road's first step, and by a long one out", () => {
  const modes = (/** @type {any[]} */ ...points) => legsOf(points).filter((l) => l.kind === 'move').map((l) => [l.from / MIN, /** @type {any} */ (l).mode]);
  const stop = [visit(0, 0), visit(100, 1, 20)];
  // 150 m in a second, then 100 m in a minute: walked.
  assert.deepEqual(modes(...stop, visit(250, 20 + 1 / 60), visit(350, 21 + 1 / 60)), [[20, 'walk']]);
  // Nothing else to time it: 130 m to the next stop, all of it the first step.
  assert.deepEqual(modes(...stop, visit(230, 20 + 1 / 60, 40)), [[20, 'walk']]);
  // No stop before it: the road's first step counts (190 m in 10 s, then 60 m in 40 s).
  assert.deepEqual(modes(visit(0, 0), visit(190, 1 / 6), visit(250, 5 / 6)), [[0, 'drive']]);
  // A first step over 200 m counts: 900 m in three minutes, then 100 m in two.
  assert.deepEqual(modes(visit(0, 0, 20), visit(900, 23), visit(1000, 25)), [[20, 'drive']]);
  // Locked for 45 minutes and 2 km, opened with one rough position: 130 m in 12 seconds is no drive.
  assert.deepEqual(modes(visit(0, 0, 30), visit(2000, 75), visit(2130, 75.2, 78)), [[30, 'walk']]);
  // 29 km locked, seen for the last 340 m: a drive.
  assert.deepEqual(modes(visit(0, 0, 30), visit(28_660, 68), visit(28_830, 68.2), visit(29_000, 68.4, 100)), [[30, 'drive']]);
});

test('a way annai saw under 100 m of, to a place farther off than a stop reaches, is told by what it did not see: from its last word of them to its next', () => {
  const ways = (/** @type {any[]} */ ...points) => legsOf(points).filter((l) => l.kind !== 'stay').map((l) => [l.kind, l.from / MIN, l.to / MIN]);
  const inn = visit(0, 0, 30);
  assert.deepEqual(ways(inn, visit(5000, 60, 90)), [['unseen', 30, 60]]);
  // Under 100 m seen at its other end say nothing of the way; 100 m are one annai saw some of, as ever.
  assert.deepEqual(ways(inn, visit(40, 31, 35), visit(5000, 60, 62), visit(5050, 63, 64)), [['unseen', 35, 60]]);
  assert.deepEqual(ways(inn, visit(5000, 60, 62), visit(5100.1, 63, 64)), [['move', 30, 63]]);
  // One look on the way, at a third place: what it did not see before the look, and after it.
  assert.deepEqual(ways(inn, visit(9000, 60, 61), visit(4000, 90, 120)), [['unseen', 30, 60], ['unseen', 61, 90]]);
  // The same look, and then back where they were: a row each side of it, though the way ends where it began.
  assert.deepEqual(ways(inn, visit(9000, 60, 61), visit(199, 90, 120)), [['unseen', 30, 60], ['unseen', 61, 90]]);
  // One position that wrong, left within ten minutes, is one row: none where the way ends within 200 m of where it began.
  assert.deepEqual([199, 201].map((m) => ways(inn, visit(25_000, 60, 61), visit(m, 70, 120))), [[], [['unseen', 30, 60]]]);
  // Over 20 km the track jumps at any time; the row begins at ten minutes: in fewer, one of the two positions was most likely wrong.
  assert.deepEqual([39, 40, 90].map((m) => ways(inn, visit(30_000, m, 120))), [[], [['unseen', 30, 40]], [['unseen', 30, 90]]]);
  // On a way annai saw, a jump of four minutes makes no row, but its kilometers aren't counted, so the way says that it is partly unseen.
  assert.equal(/** @type {any} */ (legsOf([inn, visit(500, 31), visit(25_500, 35), visit(26_000, 36)]).at(-1)).gap, true);
  // A look at home, minutes long, before the first stop; one after the last.
  assert.deepEqual(ways(visit(-8000, -60, -52), inn, visit(7000, 100, 103)), [['unseen', -52, 0], ['unseen', 30, 100]]);
});

test('what annai saw does not tell an hour unseen, nor a walk a jump too fast for it: each is a leg of its own, and the ways before and after it are told by themselves, the one after it from a second position that came within a minute, and each only where it has two steps or lasts a minute', () => {
  const ways = (/** @type {any[]} */ ...points) => legsOf(points).filter((l) => l.kind !== 'stay').map((l) => [l.kind === 'move' ? l.mode + (l.gap ? ' (partly unseen)' : '') : l.kind, Math.round(l.from / MIN), Math.round(l.to / MIN)]);
  const inn = visit(0, 0, 30);
  /** Seen from a place on, from a minute to another, at so many meters a minute. @param {number} m @param {number} from @param {number} to @param {number} speed */
  const seen = (m, from, to, speed) => Array.from({ length: (to - from) * 6 + 1 }, (_, i) => visit(m + (speed * i) / 6, from + i / 6));
  const [walk, drive] = [70, 1000];
  // Driven on both sides of it: 59 minutes unseen are a part of the drive, an hour isn't.
  assert.deepEqual(ways(inn, ...seen(500, 31, 36, drive), ...seen(60_000, 95, 100, drive)), [['drive (partly unseen)', 30, 100]]);
  assert.deepEqual(ways(inn, ...seen(500, 31, 36, drive), ...seen(60_000, 96, 101, drive)), [['drive', 30, 36], ['unseen', 36, 96], ['drive', 96, 101]]);
  // Walked on both sides of it: 5 km in 40 minutes are walked at 7.5 km/h, and in 35 (8.6) they weren't.
  const walked = seen(100, 31, 36, walk);
  assert.deepEqual(ways(inn, ...walked, ...seen(5450, 76, 81, walk)), [['walk (partly unseen)', 32, 81]]);
  assert.deepEqual(ways(inn, ...walked, ...seen(5450, 71, 76, walk)), [['walk', 32, 36], ['unseen', 36, 71], ['walk', 71, 76]]);
  // Each hour unseen is one, with the look between them told by itself: a walk, or (under 100 m) nothing. So is each ride of a walk.
  assert.deepEqual(ways(inn, ...walked, ...seen(90_000, 100, 105, walk), ...seen(190_000, 170, 171, 50), ...seen(290_000, 240, 245, drive)),
    [['walk', 32, 36], ['unseen', 36, 100], ['walk', 100, 105], ['unseen', 105, 170], ['unseen', 171, 240], ['drive', 240, 245]]);
  assert.deepEqual(ways(inn, ...walked, ...seen(5450, 56, 61, walk), ...seen(12_000, 81, 86, walk)), [['walk', 32, 36], ['unseen', 36, 56], ['walk', 56, 61], ['unseen', 61, 81], ['walk', 81, 86]]);
  // After the ride they walked to, a drive locked for twenty minutes is one drive.
  assert.deepEqual(ways(inn, ...seen(100, 31, 51, walk), ...seen(12_000, 71, 72, 600), ...seen(25_000, 92, 93, 600)), [['walk', 32, 51], ['unseen', 51, 71], ['drive (partly unseen)', 71, 93]]);
  // The first position after the hour was a rough one, 300 m off for ten seconds: no way of its own.
  assert.deepEqual(ways(inn, ...walked, visit(90_300, 100), visit(90_000, 100.2, 130)), [['walk', 32, 36], ['unseen', 36, 100]]);
  // Nor does it make a drive of the walk after it, 1.3 km off for twelve seconds.
  assert.deepEqual(ways(inn, ...walked, visit(91_300, 100), ...seen(90_000, 100.2, 105.2, walk)), [['walk', 32, 36], ['unseen', 36, 100], ['walk', 100, 105]]);
  // Opened for one position and locked again: the jump on from it is a row of its own, not left out with the step to a second position.
  assert.deepEqual(ways(inn, ...walked, visit(90_000, 100), ...seen(99_000, 130, 135, walk)), [['walk', 32, 36], ['unseen', 36, 100], ['unseen', 100, 130], ['walk', 130, 135]]);
  // Before it, two steps in under a minute are told: out of the stop, seen 205 m and 225 m on, and then locked. So is one step that lasts a minute.
  assert.deepEqual(ways(inn, visit(10, 30.1), visit(205, 30.3), visit(225, 30.5), visit(90_000, 100, 130)), [['walk', 30, 31], ['unseen', 31, 100]]);
  assert.deepEqual(ways(inn, visit(10, 30.1), visit(220, 31.2), visit(90_000, 100, 130)), [['drive', 30, 31], ['unseen', 31, 100]]);
  // One step in under a minute may be one wrong position: no row. The last before the lock, 900 m off; the trip's first, 1.3 km off and right 4 s later;
  assert.deepEqual(ways(inn, visit(900, 30.2), visit(90_000, 100, 130)), [['unseen', 30, 100]]);
  assert.deepEqual(ways(visit(-1300, 0), visit(0, 4 / 60), visit(30_000, 90, 120)), [['unseen', 0, 90]]);
  // the same two with nothing unseen beside them: annai stays open there, or isn't opened again;
  assert.deepEqual(ways(visit(-1300, 0), visit(0, 4 / 60, 30)), []);
  assert.deepEqual(ways(inn, visit(900, 30.2)), []);
  // and three positions of a drive seen for 9 s, the first left out as rough: the one step left is not told as a walk.
  assert.deepEqual(ways(inn, ...walked, visit(90_000, 100), visit(90_125, 100 + 4.5 / 60), visit(90_250, 100 + 9 / 60), visit(190_000, 170, 200)),
    [['walk', 32, 36], ['unseen', 36, 100], ['unseen', 100, 170]]);
});

test('a road of 50,000 points with 5,000 hours unseen is told in pieces quickly, each point read a few times', () => {
  /** @type {any[]} */
  const points = [];
  for (let i = 0; i < 50_000; i++) points.push({ ...off(CAMBRIA, i * 25 + Math.floor(i / 10) * 1000, 0), at: i * 10_000 + Math.floor(i / 10) * 70 * MIN });
  const t0 = cpuMs();
  const legs = legsOf(points);
  const ms = cpuMs() - t0;
  assert.deepEqual([legs.length, legs.filter((l) => l.kind === 'unseen').length], [9999, 4999]);
  assert.ok(ms < 3000, `${Math.round(ms)} ms of CPU`); // 0.1 s here; reading the rest of the road again after each hour takes a minute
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

import { meters, KEEP_M } from '../live/geo.js';

/**
 * The road a trip took, from its location points (spec §4.5, §13): where the user stayed and how
 * they moved between, the track split where it jumps and thinned for drawing, where they were at
 * any moment, and a flat map of it (equirectangular, no tiles). A five-day trip's tens of thousands
 * of points are fine: each step is a pass or a few over them.
 * @typedef {{ lat: number, lng: number, at: number, accuracy?: number, speed?: number, until?: number, unseen?: [number, number][] }} Point
 *   until: annai saw them still there until then (live mode's `stood`); unseen: each UNSEEN_MIN or more in one go of that time when annai wasn't looking
 * @typedef {{ kind: 'stay', lat: number, lng: number, from: number, to: number, unseen: [number, number][] }} Stay
 *   unseen: each UNSEEN_MIN or more in one go when annai wasn't looking (the phone was locked, annai closed, GPS off), from and to
 * @typedef {{ kind: 'move', from: number, to: number, km: number, mode: 'drive' | 'walk', gap: boolean }} Move
 *   gap: the track jumps on the way (the phone was locked, annai closed) or annai wasn't looking for UNSEEN_MIN of it, so km is what was seen
 * @typedef {{ kind: 'unseen', from: number, to: number }} Unseen
 *   the track jumps, JUMP_MIN unseen or more, and nothing annai saw tells it: on a way it saw under 100 m of, or for UNSEEN_MIN, or too fast for the walk it lies in. From when
 *   annai last saw them, to when it saw them in another place: how they went isn't known, nor how far, nor when in that time
 * @typedef {Stay | Move | Unseen} Leg
 */

/** A stay is within this many meters… */
export const STAY_M = 200;
/** …for at least this many minutes. */
export const STAY_MIN = 10;
/** The track jumps where two points are this far apart after this long… */
export const JUMP_M = 1000;
export const JUMP_MIN = 10;
/** …or this far apart at any time (a flight). */
export const FAR_M = 20_000;
/** A stop is partly unseen where annai wasn't looking for this many minutes: in under an hour nobody goes elsewhere for a stop of its own and comes back. Nor is a way told over that long where the track jumps. */
export const UNSEEN_MIN = 60;
/** Slower than this on average is walking. */
export const WALK_KMH = 8;
/** At most this many points are drawn. */
export const DRAWN = 1500;
const MIN = 60_000;
/** Meters in a degree of latitude. */
const DEG = (6_371_000 * Math.PI) / 180;
/** @param {number} d */
const rad = (d) => (d * Math.PI) / 180;
/** @param {unknown} v @returns {v is number} */
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/** The last time annai saw them at a point. @param {Point} p */
const till = (p) => p.until ?? p.at;
/** Whether annai wasn't looking for long: from when it last saw them at a point, to t. @param {Point} p @param {number} t */
const away = (p, t) => t - till(p) >= UNSEEN_MIN * MIN;

/**
 * The location points of a log, in time order; an entry that isn't a position is left out. A `stood` (live mode saw them still there; it names no place) speaks of
 * the point before it in the log: it moves that point's until on, and where it comes long after the last word of them there, the time between is unseen.
 * @param {{ ts: number, type?: string, data?: any }[]} events in the log's order @returns {Point[]}
 */
export function pointsOf(events) {
  /** @type {Point[]} */
  const out = [];
  for (const e of events) {
    const d = e?.data;
    if (e?.type === 'stood') {
      const p = out.at(-1);
      if (p && finite(e.ts)) {
        if (away(p, e.ts)) (p.unseen ??= []).push([till(p), e.ts]);
        p.until = e.ts;
      }
      continue;
    }
    if (!d || !finite(d.lat) || !finite(d.lng) || Math.abs(d.lat) > 90 || Math.abs(d.lng) > 180 || !finite(e.ts)) continue;
    out.push({ lat: d.lat, lng: d.lng, at: e.ts, ...(finite(d.accuracy) ? { accuracy: d.accuracy } : {}), ...(finite(d.speed) ? { speed: d.speed } : {}) });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** km/h. @param {number} m @param {number} ms */
const pace = (m, ms) => (m * 3600) / ms;

/** Whether the track jumps from a to b: the time is that since annai last saw them at a. @param {Point} a @param {Point} b */
export function jumps(a, b) {
  const d = meters(a, b);
  return d >= FAR_M || (d >= JUMP_M && b.at - till(a) >= JUMP_MIN * MIN);
}

/** How far of the way from a to b they were at t, by the time: they were at a until annai last saw them there. @param {Point} a @param {Point} b @param {number} t */
const along = (a, b, t) => Math.max(0, t - till(a)) / Math.max(1, b.at - till(a));

/** The track in pieces, split where it jumps. @param {Point[]} points @returns {Point[][]} */
export function segmentsOf(points) {
  /** @type {Point[][]} */
  const out = [];
  /** @type {Point[]} */
  let cur = [];
  for (const p of points) {
    if (cur.length && jumps(cur[cur.length - 1], p)) {
      out.push(cur);
      cur = [];
    }
    cur.push(p);
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Where the user stayed and how they moved between: a stay is STAY_MIN minutes or more within STAY_M of its first point, until annai last saw them there, placed
 * at the point that waited longest (two with nothing between them, in one place, are one); a move is what lies between, from when annai last saw them at a stay to
 * the next one's first point; what annai saw nothing of says only that. Both ends of a stay are times annai saw them there: nothing else in the log (GPS switched off) says where they were.
 * @param {Point[]} points in time order @returns {Leg[]}
 */
export function legsOf(points) {
  const n = points.length;
  /** @type {{ i: number, j: number, best: number }[]} */
  const runs = [];
  for (let i = 0; i < n;) {
    let j = i;
    /** Whether point k lies near the run's first. @param {number} k */
    const near = (k) => meters(points[i], points[k]) <= STAY_M;
    /** Whether the run goes on past j: the next point is near, or was a wrong one, with a near one within a minute of it. */
    const goesOn = () => {
      for (let k = j + 1; k < n && (k === j + 1 || points[k].at - points[j + 1].at < MIN); k++) if (near(k)) return true;
      return false;
    };
    while (goesOn()) j++;
    if (till(points[j]) - points[i].at >= STAY_MIN * MIN) {
      const before = runs.at(-1);
      /** How long point k waited for the next; the run's last, until annai last saw them there. @param {number} k */
      const wait = (k) => (k < j ? points[k + 1].at : till(points[j])) - points[k].at;
      let best = i; // never a wrong position, however long the phone held it
      for (let k = i + 1; k <= j; k++) if (near(k) && wait(k) > wait(best)) best = k;
      // The stop before, with nothing between, is this one where their two positions can't tell the places apart (their accuracy, and the KEEP_M between two kept points):
      // a position that wandered off for a while cut it in two.
      if (before && before.j === i - 1 && meters(points[before.best], points[best]) <= Math.min(STAY_M, KEEP_M + (points[before.best].accuracy ?? 0) + (points[best].accuracy ?? 0))) {
        if (wait(best) > wait(before.best)) before.best = best;
        before.j = j;
      } else runs.push({ i, j, best });
      i = j + 1;
    } else i++;
  }
  /** @type {Leg[]} */
  const legs = [];
  /** The track's jump to point k. @param {number} k @returns {Unseen} */
  const over = (k) => ({ kind: 'unseen', from: till(points[k - 1]), to: points[k].at });
  /**
   * From point a, where annai last saw them at from, to point b. Only the road's first way has nothing before it, so no legs yet. A way told in pieces calls this for
   * each: at most one call deep for every ten minutes unseen on a way with no stop and no hour unseen in it, 144 in a day and night of nothing else.
   * @param {number} a @param {number} from @param {number} b
   */
  const move = (a, from, b) => {
    let m = 0;
    let gap = false;
    // How fast they went is not told by a short first step after a row: out of a stop annai saw them there until just before it, or didn't see them leave, and after what it didn't see that position may still be rough. Nor by a jump.
    let fastM = 0;
    let ms = 0;
    /** The points it jumps to, JUMP_MIN unseen or more. @type {number[]} */
    const unseen = [];
    for (let k = a + 1; k <= b; k++) {
      gap ||= away(points[k - 1], points[k].at);
      if (jumps(points[k - 1], points[k])) {
        gap = true;
        // In under JUMP_MIN hardly anybody is 20 km on (a very fast train): most likely one of the two positions was wrong.
        if (points[k].at - till(points[k - 1]) >= JUMP_MIN * MIN) unseen.push(k);
        continue;
      }
      const d = meters(points[k - 1], points[k]);
      m += d;
      if (k === a + 1 && legs.length && d <= STAY_M) continue;
      fastM += d;
      ms += points[k].at - (k === a + 1 ? from : points[k - 1].at);
    }
    if (m < 100) {
      // annai saw nothing of it. They went on where it ends in another place, farther off than one stop reaches, or where annai saw them elsewhere between (two
      // jumps: a look on a day out); else the phone was wrong for a while.
      if (unseen.length > 1 || meters(points[a], points[b]) > STAY_M) legs.push(...unseen.map(over));
      return;
    }
    // Seen for so short a way beside a gap, its two ends say it (one rough position would not); with nothing to time it (the first step was all of it), they walked.
    const kmh = m <= STAY_M && gap ? pace(meters(points[a], points[b]), points[b].at - from) : ms > 0 ? pace(fastM, ms) : m <= STAY_M ? 0 : Infinity;
    const mode = kmh < WALK_KMH ? 'walk' : 'drive';
    // What annai saw doesn't tell how they went over an hour or more unseen (a flight, a meal, a night), nor a walk over a jump no walk makes (a ferry): each is a row of
    // its own, and what annai saw before and after it a way of its own.
    let cuts = unseen.filter((k) => away(points[k - 1], points[k].at));
    if (!cuts.length && mode === 'walk') cuts = unseen.filter((k) => pace(meters(points[k - 1], points[k]), points[k].at - till(points[k - 1])) >= WALK_KMH).slice(0, 1); // the way after it may be a drive
    if (!cuts.length) {
      legs.push({ kind: 'move', from, to: points[b].at, km: Math.round(m / 100) / 10, mode, gap });
      return;
    }
    part(a, from, cuts[0] - 1);
    cuts.forEach((k, i) => {
      legs.push(over(k));
      const j = (cuts[i + 1] ?? b + 1) - 1;
      // The first position found again is often a rough one, soon right: where the next came within a minute, the way after is told from that one.
      const s = k < j && points[k + 1].at - points[k].at < MIN ? k + 1 : k;
      part(s, points[s].at, j);
    });
  };
  /**
   * A way with no stop at one of its ends (the road's first and last, or one beside an unseen hour) is told where it has two steps or lasts a minute: one step in under
   * a minute may be one wrong position. Between two stops they did move. @param {number} i @param {number} t @param {number} j
   */
  const part = (i, t, j) => (j > i + 1 || points[j].at - t >= MIN) && move(i, t, j);
  let last = 0;
  let left = n ? points[0].at : 0;
  for (const r of runs) {
    (legs.length ? move : part)(last, left, r.i);
    const p = points[r.best];
    /** @type {[number, number][]} */
    const unseen = [];
    for (let k = r.i; k <= r.j; k++) {
      if (k > r.i && away(points[k - 1], points[k].at)) unseen.push([till(points[k - 1]), points[k].at]);
      unseen.push(...(points[k].unseen ?? []));
    }
    last = r.j;
    left = till(points[last]);
    legs.push({ kind: 'stay', lat: p.lat, lng: p.lng, from: points[r.i].at, to: left, unseen });
  }
  if (n) part(last, left, n - 1);
  return legs;
}

/**
 * What each point of a piece is worth to its drawing: how many meters Replay's dot, going on by the time, would be off where they were without it. Douglas–Peucker
 * without recursion, but measured to the dot's place on the line at that time, not to the line: by that, a stop on a straight road would be worth nothing.
 * Both ends: Infinity; under 5 m, a good GPS position's own error: 0.
 * @param {Point[]} s @param {number} kx meters in a degree of longitude @returns {Float64Array}
 */
function worth(s, kx) {
  const w = new Float64Array(s.length);
  w[0] = w[s.length - 1] = Infinity;
  /** @type {[number, number][]} */
  const stack = [[0, s.length - 1]];
  while (stack.length) {
    const [i, j] = /** @type {[number, number]} */ (stack.pop());
    const [a, b] = [s[i], s[j]];
    /** How far from p the dot is at t, going from a to b. @param {Point} p @param {number} t */
    const off = (p, t) => {
      const f = along(a, b, t);
      return Math.hypot((p.lng - a.lng - (b.lng - a.lng) * f) * kx, (p.lat - a.lat - (b.lat - a.lat) * f) * DEG);
    };
    let best = -1;
    let far = 5;
    for (let k = i + 1; k < j; k++) {
      const p = s[k];
      const d = p.until ? Math.max(off(p, p.at), off(p, p.until)) : off(p, p.at);
      if (d > far) {
        far = d;
        best = k;
      }
    }
    if (best < 0) continue;
    w[best] = Math.min(far, w[i], w[j]); // never more than what it hangs on
    stack.push([i, best], [best, j]);
  }
  return w;
}

/** The track thinned for drawing, piece by piece: the points worth most, at most max in all, and the two ends of every piece. @param {Point[][]} segments @param {number} [max] @returns {Point[][]} */
export function thin(segments, max = DRAWN) {
  const total = segments.reduce((n, s) => n + s.length, 0);
  if (total <= max) return segments.map((s) => [...s]);
  const kx = Math.cos(rad(segments.flat().reduce((sum, p) => sum + p.lat, 0) / total)) * DEG;
  const all = segments.map((s) => worth(s, kx));
  const least = all.flatMap((w) => [...w]).sort((a, b) => b - a)[max];
  return segments.map((s, i) => s.filter((_, k) => all[i][k] > least || all[i][k] === Infinity));
}

/** The index of the last point at or before t in a piece (-1 when t is before it). @param {Point[]} s @param {number} t */
function before(s, t) {
  let lo = 0;
  let hi = s.length - 1;
  if (!s.length || t < s[0].at) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s[mid].at <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Where the user was at t on the drawn route: at a point until annai last saw them there, then on to the next in proportion to the time; during a
 * jump, where it began; after the end, at the end; before the start, nowhere: annai hadn't seen them there yet.
 * @param {Point[][]} segments @param {number} t @returns {{ lat: number, lng: number } | null}
 */
export function positionAt(segments, t) {
  /** @type {Point | null} */
  let prev = null;
  for (const s of segments) {
    if (!s.length) continue;
    if (t < s[0].at) break;
    const k = before(s, t);
    if (k < s.length - 1) {
      const a = s[k];
      const b = s[k + 1];
      const f = along(a, b, t);
      return { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f };
    }
    prev = s[s.length - 1];
  }
  return prev ? { lat: prev.lat, lng: prev.lng } : null;
}

/**
 * How much of a drawn piece was behind the user at t, as a part of its length (0 to 1), measured by
 * dist (meters; the replay passes its map's own distance, so the drawn line and the marker agree).
 * @param {Point[]} s @param {number} t @param {(a: Point, b: Point) => number} [dist]
 */
export function fractionAt(s, t, dist = meters) {
  if (s.length < 2 || t <= s[0].at) return 0;
  if (t >= s[s.length - 1].at) return 1;
  let total = 0;
  let done = 0;
  const k = before(s, t);
  for (let i = 1; i < s.length; i++) {
    const d = dist(s[i - 1], s[i]);
    total += d;
    if (i <= k) done += d;
    else if (i === k + 1) done += d * along(s[k], s[i], t);
  }
  return total ? done / total : 0;
}

/**
 * A flat map of the points (spec §13: "a simple equirectangular projection and no map tiles"): north
 * up, fitted into a box width wide with pad around it, as tall as the route needs within minHeight
 * and maxHeight. A trip over the date line counts its western longitudes on from 180.
 * @param {{ lat: number, lng: number }[]} points
 * @param {{ width?: number, pad?: number, minHeight?: number, maxHeight?: number }} [o]
 * @returns {{ width: number, height: number, xy: (p: { lat: number, lng: number }) => [number, number] }}
 */
export function fit(points, { width = 1000, pad = 40, minHeight = 500, maxHeight = 1300 } = {}) {
  if (!points.length) return { width, height: minHeight, xy: () => [width / 2, minHeight / 2] };
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of points) {
    lo = Math.min(lo, p.lng);
    hi = Math.max(hi, p.lng);
  }
  const wrap = hi - lo > 180;
  const lng = (/** @type {number} */ x) => (wrap && x < 0 ? x + 360 : x);
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLng = Math.min(minLng, lng(p.lng));
    maxLng = Math.max(maxLng, lng(p.lng));
  }
  const k = Math.cos(rad((minLat + maxLat) / 2));
  const w = Math.max((maxLng - minLng) * k, 0.005);
  const h = Math.max(maxLat - minLat, 0.005);
  const height = Math.round(Math.min(maxHeight, Math.max(minHeight, ((width - 2 * pad) * h) / w + 2 * pad)));
  const s = Math.min((width - 2 * pad) / w, (height - 2 * pad) / h);
  const cx = (minLng + maxLng) / 2;
  const cy = (minLat + maxLat) / 2;
  const r = (/** @type {number} */ v) => Math.round(v * 10) / 10;
  return { width, height, xy: (p) => [r(width / 2 + (lng(p.lng) - cx) * k * s), r(height / 2 - (p.lat - cy) * s)] };
}

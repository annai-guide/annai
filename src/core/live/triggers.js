import { meters, kmText } from './geo.js';
import { dueWords } from '../time.js';

/**
 * Trigger types (spec §11.3): what makes a watch fire. A type checks a watch's `when` against the
 * moment, and keeps what it must remember between checks in the watch's mem. Plugins add types
 * with register('trigger', type) (spec §5.4).
 * @typedef {import('./geo.js').Fix} Fix
 * @typedef {{ lat: number, lng: number, since: number }} Stop  where the user has stayed (or the last point a walk passed), and since when
 * @typedef {{ now: number, fix: Fix | null, newFix: boolean, lost?: boolean, past: boolean, live: boolean, activity: string,
 *   change: { from: string, to: string, at?: number } | null, odometer: number, stop: Stop | null,
 *   gap: { since: number | null, from: Fix | null } | null, fastEnded: number | null, near?: (p: { lat: number, lng: number }) => { name: string } | null,
 *   fired: (id: string, place?: Place) => boolean }} Moment
 *   fix: where the user is, when annai knows (live mode on; a fix of the last 10 minutes, or a place they gave); newFix: this check came with
 *   that fix; lost: before that fix annai didn't know where they were (none before it, or one too old to say);
 *   past: a catch-up's first look, from where the user was when annai went off screen (spec §11.4): only what the clock makes due fires;
 *   change: the activity just changed; at: when, for one found late on a stale record; odometer: km travelled while live;
 *   stop: where the user has stayed (or the last point a walk passed), while live;
 *   gap: annai was off screen, or closed, and is catching up; fastEnded: when moving fast last ended (live mode's, one for all watches and voice);
 *   near: the place a point is near, when annai knows one; fired: whether a watch of this conversation has fired (given a place: there)
 * @typedef {{ name?: string, lat: number, lng: number }} Place
 * @typedef {{ text: string, at?: number, place?: Place, fallback?: string, say?: import('./plan-watches.js').PlanSay, spare?: boolean }} Firing
 *   text: what happened, for Shiori; at: when it came due (for "late by"); fallback: this firing's own words for the user; spare: an end with time to fill
 *   or nothing more today, and no piece read as given there (its item's last arrival at this place: CHECK.ended; C485 in docs/limitations.md): a flag;
 *   live.js #deliver's gates decide whether her add-on comes
 * @typedef {{ type: string, gps: boolean, summary: string, validate: (when: any) => string | null, describe: (when: any) => string,
 *   start?: (when: any, m: Moment, mem: Record<string, any>) => void,
 *   check: (when: any, m: Moment, mem: Record<string, any>) => Firing | null,
 *   next?: (when: any, m: Moment, mem: Record<string, any>) => number | null }} TriggerType
 *   gps: it needs GPS on (live mode); summary: its line in watch_set's description; start: sets mem from the moment the watch is first seen,
 *   without firing; next: when the clock alone could make it fire (spec §11.2: one timer, for the next due watch)
 */

/** A stop this far from the last one is somewhere new (arrived). */
export const NEW_PLACE_M = 500;
/** A fix this accurate (meters) or better is one annai counts on: the live engine's good-fix bar (Live.#onFix's `good`). arrived measures from no vaguer one. */
const GOOD_M = 100;
const MIN = 60_000;
/** Moving fast starting again this soon after it ended is the same drive: a red light, a queue. */
export const SAME_DRIVE_MS = 5 * MIN;
/** Whether moving fast starting at `now` continues the drive that ended at `fastEnded` (null: none did). @param {number | null} fastEnded @param {number} now */
export const sameDrive = (fastEnded, now) => fastEnded !== null && now - fastEnded < SAME_DRIVE_MS;

/** @param {unknown} v @param {number} lo @param {number} hi */
const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
/** @param {any} w */
const minutesWrong = (w) => (num(w?.minutes, 1, 1440) ? null : /* en */ 'minutes must be a number from 1 to 1440');
/** @param {any} w */
function placeWrong(w) {
  if (!num(w?.lat, -90, 90) || !num(w?.lng, -180, 180)) /* en */ return 'it needs lat and lng';
  if (w.radius !== undefined && !num(w.radius, 25, 50_000)) /* en */ return 'radius is in meters, from 25 to 50000';
  return null;
}
/** @param {any} w @returns {number} */
const radius = (w) => w.radius ?? 200;
/** The circle a place watch counts in: its point and its radius as read, so writing the default changes nothing. @param {any} w */
export const circleOf = (w) => `${w.lat},${w.lng},${radius(w)}`;
/** GPS jitter at the edge doesn't refire a circle (spec §11.3): inside within the radius, outside only beyond this margin. @param {number} r */
export const margin = (r) => Math.max(25, r / 4);
/** @param {any} w */
const named = (w) => (w.name ? String(w.name) : /* en */ `the place at ${w.lat.toFixed(4)}, ${w.lng.toFixed(4)}`);
/** @param {any} w @returns {Place} */
const placeOf = (w) => ({ ...(w.name ? { name: String(w.name) } : {}), lat: w.lat, lng: w.lng });
/** @param {string} a */
const words = (a) => (a === 'moving-fast' ? /* en */ 'moving fast' : a === 'unknown' ? /* en */ 'not known yet' : a);

/** Inside, outside, or can't tell (the fix too vague for this circle, or in the margin: then band). @param {any} w @param {Fix} fix @param {boolean | null} [band] */
function side(w, fix, band = null) {
  const r = radius(w);
  if (fix.accuracy > Math.max(r, 100)) return null;
  const d = meters(w, fix);
  return d <= r ? true : d > r + margin(r) ? false : band;
}

/**
 * Follows inside and outside with where annai knows the user is at each look (a fix of the last 10 minutes, or a place they gave, m.fix: the one held
 * when a watch it didn't look at, in a conversation other than the trip in play (unless it is open and its trip isn't happening), or a broken watch,
 * is looked at again), and says which way it crossed. A fix that can't tell changes nothing; the first one only sets where it is (while no side is
 * known, the margin counts as outside, as at its start). A catch-up's first look is where they were, not where they are.
 * @param {any} w @param {Moment} m @param {Record<string, any>} mem @returns {'in' | 'out' | null}
 */
function crossing(w, m, mem) {
  if (m.past || !m.fix) return null;
  // A repeat dwell's told stay ends when a fix finds them outside the circle it was told in, beyond its margin, whatever circle it watches now (a
  // page start keeps nothing of it: C525): through GPS off, a break, an edit with no fix, or a rewrite away and back, it may go on; any such fix
  // the watch looks at ends it (the first fix in a place it was moved to, too).
  if (mem.told && side(mem.told, m.fix) === false) mem.told = undefined;
  const s = side(w, m.fix, mem.inside === undefined ? false : null);
  if (s === null) return null;
  const was = mem.inside;
  mem.inside = s;
  if (s && (was !== true || !mem.since)) mem.since = m.fix.at; // a page start's side has no count: it starts at the first fix inside (startSide)
  if (!s) mem.since = null;
  if (was === undefined) return null;
  return was === s ? null : s ? 'in' : 'out';
}

/**
 * Inside or outside, from where the user is when the watch is first seen; the margin counts as outside, so an enter set there is told on coming in
 * (spec §11.3; a leave or a dwell set there tells as one set from farther out). A catch-up's first look (a page start's: the last point kept) says the
 * side, never a count: a stay counts from the first fix of now that finds them inside (crossing). @param {any} w @param {Moment} m @param {Record<string, any>} mem
 */
function startSide(w, m, mem) {
  if (!m.fix) return;
  const s = side(w, m.fix, false);
  if (s === null) return;
  mem.inside = s;
  mem.since = s && !m.past ? m.now : null;
}

/**
 * startSide for enter and leave. At a page start, one told at this place after the last point kept starts from the side it was told on, not from that
 * point: a repeat isn't told again for one crossing. @param {boolean} inside the side it is told on
 */
const startTold = (inside) => (/** @type {any} */ w, /** @type {Moment} */ m, /** @type {Record<string, any>} */ mem) => {
  startSide(w, m, mem);
  if (m.past && m.fix && mem.lastAt >= m.fix.at && mem.lastPlace?.lat === w.lat && mem.lastPlace?.lng === w.lng) mem.inside = inside;
};

/** @type {TriggerType} */
/* en */ const TIME = {
  type: 'time', gps: false, summary: 'time {at}: once, at an ISO date-time with an offset',
  validate: (w) => (typeof w?.at === 'string' && /(?:[zZ]|[+-]\d\d:\d\d)$/.test(w.at) && Number.isFinite(Date.parse(w.at))
    ? null : 'at must be an ISO date-time with an offset, like 2026-11-27T18:00:00-08:00'),
  // In the words Koe's view gives it too (dueWords), so the halves say one time.
  describe: (w) => `at ${dueWords(w.at)}`,
  next: (w) => Date.parse(w.at),
  check: (w, m) => (m.now >= Date.parse(w.at) ? { text: `the time came: ${dueWords(w.at)}`, at: Date.parse(w.at) } : null),
};

/** @type {TriggerType} */
/* en */ const EVERY = {
  type: 'every', gps: false, summary: 'every {minutes}: at an interval, until cancelled or expired',
  validate: minutesWrong,
  describe: (w) => `every ${w.minutes} min`,
  next: (w, m, mem) => (mem.lastAt ?? mem.set) + w.minutes * MIN,
  check: (w, m, mem) => {
    const due = (mem.lastAt ?? mem.set) + w.minutes * MIN;
    /* en */ return m.now >= due ? { text: `${w.minutes} min since ${mem.lastAt ? 'it last fired' : 'you set it'}`, at: due } : null;
  },
};

/** @type {TriggerType} */
/* en */ const ENTER = {
  type: 'enter', gps: true, summary: 'enter {lat, lng, radius?, name?}: on coming inside a circle around a place (radius in meters, 200 if not given)',
  validate: placeWrong,
  describe: (w) => `on entering ${named(w)} (${radius(w)} m)`,
  start: startTold(true),
  check: (w, m, mem) => (crossing(w, m, mem) === 'in' ? { text: `you entered ${named(w)}`, place: placeOf(w) } : null),
};

/** @type {TriggerType} */
/* en */ const LEAVE = {
  type: 'leave', gps: true, summary: 'leave {lat, lng, radius?, name?}: on going out of that circle',
  validate: placeWrong,
  describe: (w) => `on leaving ${named(w)} (${radius(w)} m)`,
  start: startTold(false),
  check: (w, m, mem) => (crossing(w, m, mem) === 'out' && m.fix ? { text: `you left ${named(w)}, now ${kmText(meters(w, m.fix))} away`, place: placeOf(w) } : null),
};

/** @type {TriggerType} */
/* en */ const DWELL = {
  type: 'dwell', gps: true, summary: 'dwell {lat, lng, radius?, minutes, name?}: after that long inside a place, once a visit',
  validate: (w) => placeWrong(w) ?? minutesWrong(w),
  describe: (w) => `after ${w.minutes} min at ${named(w)}`,
  start: startSide,
  next: (w, m, mem) => (mem.inside && !mem.told && mem.since ? mem.since + w.minutes * MIN : null),
  check: (w, m, mem) => {
    crossing(w, m, mem);
    // Told only where annai sees them there (U303): at a look whose fix (of the last 10 minutes, or a place they gave) finds them inside. What it
    // didn't see (GPS quiet or off, a lock, a break, its conversation closed, or open while its trip is happening) keeps the count; only a fix that finds them outside ends it. A
    // reload starts its count and what it told again; a rewrite of its circle counts again from where they are then, and what it told goes on
    // (Live.#memFor).
    if (m.past || !m.fix || side(w, m.fix) !== true || mem.told || !mem.since || m.now - mem.since < w.minutes * MIN) return null;
    mem.told = { lat: w.lat, lng: w.lng, radius: radius(w) }; // a repeat's stay is told: not again until a fix finds them outside this circle (crossing)
    // How long annai has counted them there, as arrived says: one told late (no fix to place them until now) says so.
    /* en */ return { text: `you've been at ${named(w)} for ${Math.round((m.now - mem.since) / MIN)} min`, at: mem.since + w.minutes * MIN, place: placeOf(w) };
  },
};

/** Where arrived is set: a held fix of GOOD_M or better. @param {Moment} m @param {Record<string, any>} mem */
const setHere = (m, mem) => (m.fix && m.fix.accuracy <= GOOD_M ? (mem.setAt = { lat: m.fix.lat, lng: m.fix.lng }) : undefined);

/** @type {TriggerType} */
/* en */ const ARRIVED = {
  type: 'arrived', gps: true, summary: 'arrived {minutes?}: on stopping somewhere new for that long (5 min if not given)',
  validate: (w) => (w?.minutes === undefined || num(w.minutes, 1, 240) ? null : 'minutes must be a number from 1 to 240'),
  describe: (w) => `on stopping somewhere new for ${w.minutes ?? 5} min`,
  start: (w, m, mem) => {
    // Measured from: where it was last told (check reads it), setAt, a page start's last point kept (GOOD_M or better, any age), a good fix held; never the engine's stop.
    const p = mem.lastPlace ? null : num(mem.setAt?.lat, -90, 90) && num(mem.setAt?.lng, -180, 180) ? mem.setAt : m.past ? m.fix && m.fix.accuracy <= GOOD_M && m.fix : setHere(m, mem);
    if (p) mem.from = { lat: p.lat, lng: p.lng };
  },
  next: (w, m) => (m.stop ? m.stop.since + (w.minutes ?? 5) * MIN : null),
  check: (w, m, mem) => {
    const s = m.stop;
    const need = (w.minutes ?? 5) * MIN;
    // Told only while a fix of the last 10 minutes, or a place they gave, places them within NEW_PLACE_M of the stop, width counted (U303).
    if (m.past || !m.fix) return null;
    const from = mem.from ?? mem.lastPlace ?? (mem.from = setHere(m, mem));
    if (!from || !s || m.now - s.since < need || meters(from, s) < NEW_PLACE_M || meters(s, m.fix) + m.fix.accuracy >= NEW_PLACE_M) return null;
    mem.from = { lat: s.lat, lng: s.lng };
    /* en */ return { text: `you've stopped for ${Math.round((m.now - s.since) / MIN)} min somewhere new`, at: s.since + need, place: { lat: s.lat, lng: s.lng } };
  },
};

/** @type {TriggerType} */
/* en */ const MOVED = {
  type: 'moved', gps: true, summary: 'moved {km}: after travelling that far, counted from when the watch is set or (with repeat) its last firing, in any conversation; a reload doesn\'t reset it',
  validate: (w) => (num(w?.km, 0.1, 1000) ? null : 'km must be a number from 0.1 to 1000'),
  describe: (w) => `after ${w.km} km travelled`,
  check: (w, m, mem) => {
    const done = m.odometer - (mem.km0 ?? m.odometer);
    if (done < w.km) return null;
    // Where it counts from: the place of its last firing, else where it was set, when a name is near; the point it fires at is kept for the next.
    const from = [mem.lastPlace, mem.setAt].find((p) => num(p?.lat, -90, 90) && num(p?.lng, -180, 180));
    const name = from ? m.near?.(from)?.name : undefined;
    /* en */ return { text: `you have travelled ${done.toFixed(1)} km since ${name ? `near ${name}` : 'this watch last started counting'}`, ...(m.fix ? { place: { lat: m.fix.lat, lng: m.fix.lng } } : {}) };
  },
};

/** @type {TriggerType} */
/* en */ const ACTIVITY = {
  type: 'activity', gps: true, summary: 'activity {activity: still | walking | moving-fast, edge?: start | stop}: when it starts (or, with edge stop, stops); moving fast starting again under 5 min after it ended (a red light) doesn\'t count as starting',
  validate: (w) => {
    if (!['still', 'walking', 'moving-fast'].includes(w?.activity)) /* en */ return 'activity is still, walking or moving-fast';
    /* en */ return w.edge === undefined || w.edge === 'start' || w.edge === 'stop' ? null : 'edge is start or stop';
  },
  describe: (w) => `when ${words(w.activity)} ${w.edge === 'stop' ? 'stops' : 'starts'}`,
  check: (w, m, mem) => {
    const c = m.change;
    if (!c || (c.at ?? Infinity) < mem.set) return null; // a stale record's drive ended before it was set: not for it
    if (w.edge === 'stop' ? c.from !== w.activity : c.to !== w.activity) return null;
    if (w.edge !== 'stop' && w.activity === 'moving-fast' && sameDrive(m.fastEnded, m.now)) return null;
    /* en */ return { text: `the activity is now ${words(c.to)} (it was ${words(c.from)})` };
  },
};

/** The built-in types, in the order watch_set lists them. */
export const TRIGGERS = Object.freeze([TIME, EVERY, ENTER, LEAVE, DWELL, ARRIVED, MOVED, ACTIVITY]);

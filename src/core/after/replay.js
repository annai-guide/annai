import { segmentsOf, thin, positionAt, fractionAt, fit } from './route.js';
import { stampCount } from './stamps.js';
import { dayStart, timeIn } from '../time.js';
import { t, plural } from '../l10n.js';
import { distance, duration } from '../intl.js';

/**
 * The replay (spec §13) of a journey or one of its days, for the screen to draw: the route as drawn
 * (thinned, on a flat map), its entries, the route in words for anyone who can't see it (§16.5), and
 * what was so at any moment of the playback.
 * @typedef {import('./journey.js').Journey} Journey
 * @typedef {import('./journey.js').Entry} Entry
 * @typedef {import('./route.js').Point} Point
 * @typedef {{ day: string | null, tz: string, from: number, to: number, segments: Point[][], lengths: number[], map: ReturnType<typeof fit>,
 *   entries: Entry[], stamps: import('./stamps.js').Stamp[], km: number, words: string, all: Entry[], night: Point | undefined }} Replay
 *   lengths: each drawn piece's length on the map; all: the whole trip's entries, which a moment's words are read from; night: where annai last saw them before the
 *   day: the dot's place until the day's first position, off the day's map when that is elsewhere (the map is the day's own road; a day with no position has none, and no dot)
 * @typedef {{ xy: [number, number] | null, index: number, where: string, stamps: number, done: number[] }} Moment
 *   index: the entry last reached (-1: none yet); done: how much of each piece is behind, on the map
 */

/** Playback speeds: trip time a second, and their words. */
export const PLAY_SPEEDS = Object.freeze(/** @type {[number, string][]} */ ([[60, t`1 minute a second`], [600, t`10 minutes a second`], [3600, t`1 hour a second`]]));

/** A stay's or a move's length, to the minute: "25 min", "1 hr, 35 min". @param {number} ms */
const span = (ms) => (ms < 60_000 ? t`less than a minute` : duration(Math.round(ms / 60_000) * 60_000));

/** When a day begins and ends in a zone. @param {string} day "YYYY-MM-DD" @param {string} tz */
export const dayBounds = (day, tz) => ({ from: dayStart(day, tz), to: dayStart(day, tz, 1) });

/** Distance on the map. @param {ReturnType<typeof fit>} map */
const onMap = (map) => (/** @type {Point} */ a, /** @type {Point} */ b) => {
  const [x1, y1] = map.xy(a);
  const [x2, y2] = map.xy(b);
  return Math.hypot(x2 - x1, y2 - y1);
};

/**
 * @param {Journey} j @param {string | null} [day] one of j.days; null: the whole trip
 * @returns {Replay | null} null when nothing was recorded then
 */
export function replayOf(j, day = null) {
  const b = day ? dayBounds(day, j.tz) : null;
  const inside = (/** @type {number} */ t) => !b || (t >= b.from && t < b.to);
  const points = b ? j.points.filter((p) => inside(p.at)) : j.points;
  const entries = j.entries.filter((e) => inside(e.at));
  if (!points.length && !entries.length) return null;
  // From the first to the last of the day's own times: a row that ends on another day (the night, days annai saw nothing of) would play for minutes with nothing to see.
  const times = [...entries.flatMap((e) => ('to' in e ? [e.at, e.to] : [e.at])), ...(points.length ? [points[0].at, points[points.length - 1].at] : [])].filter(inside);
  const segments = thin(segmentsOf(points));
  const map = fit(segments.flat());
  const dist = onMap(map);
  const lengths = segments.map((s) => s.slice(1).reduce((n, p, i) => n + dist(s[i], p), 0));
  const km = Math.round(entries.reduce((n, e) => n + (e.kind === 'move' ? e.km : 0), 0) * 10) / 10;
  const stamps = j.stamps.filter((s) => inside(s.at));
  return { day, tz: j.tz, from: Math.min(...times), to: Math.max(...times), segments, lengths, map, entries, stamps, km, words: routeWords({ entries, km, stamps, drawn: segments.some((s) => s.length > 1) }), all: j.entries, night: b && points.length ? j.points.findLast((p) => p.at < b.from) : undefined };
}

/**
 * The route in words (spec §16.5: it must make sense without seeing it): how far, from where to
 * where, with how many stops and stamps. @param {{ entries: Entry[], km: number, stamps: unknown[], drawn?: boolean }} r drawn: the map draws a piece of the road
 */
export function routeWords({ entries, km, stamps, drawn }) {
  const stays = /** @type {Extract<Entry, { kind: 'stay' }>[]} */ (entries.filter((e) => e.kind === 'stay'));
  const named = stays.filter((e) => e.name);
  const first = named[0]?.name;
  const last = named[named.length - 1]?.name;
  // The stamps are a count of their own, "# stamps", inside the sentence that counts the stops.
  const n = stays.length;
  const marks = stampCount(stamps.length);
  // With no distance: the counts alone over a map that draws a piece, which a sentence that says no route was recorded would contradict.
  if (!km) return drawn ? plural(n, '# stop and {0}.', '# stops and {0}.', marks) : plural(n, 'No route was recorded. # stop and {0}.', 'No route was recorded. # stops and {0}.', marks);
  const road = distance(km);
  if (!first) return plural(n, '{0} on the road, with # stop and {1}.', '{0} on the road, with # stops and {1}.', road, marks);
  if (!last || last === first) return plural(n, '{0} on the road, from {1}, with # stop and {2}.', '{0} on the road, from {1}, with # stops and {2}.', road, first, marks);
  return plural(n, '{0} on the road, from {1} to {2}, with # stop and {3}.', '{0} on the road, from {1} to {2}, with # stops and {3}.', road, first, last, marks);
}

/** What was so at a moment. @param {Replay} r @param {number} at @returns {Moment} */
export function momentAt(r, at) {
  /** @type {any} */
  const stay = r.all.find((e) => e.kind === 'stay' && at >= e.at && at <= e.to);
  /** @type {any} */
  const move = stay ? null : r.all.find((e) => e.kind === 'move' && at >= e.at && at < e.to && !e.gap); // as it ends they are there; of one annai saw only in part the words don't say how they went: they may be at breakfast, the drive home long over
  const left = /** @type {any} */ (r.all.findLast((e) => e.kind === 'stay' && e.at <= at))?.name; // the last stop's: one before it isn't where they come from
  const from = /** @type {any} */ (r.all.findLast((e) => (e.kind === 'stay' || e.kind === 'unseen') && e.at <= at))?.name; // nor is that stop after a way annai didn't see (a flight)
  const walk = move?.mode === 'walk';
  const where = stay ? (stay.name ? t`At ${stay.name}` : t`Stopped`)
    : move ? (from ? (walk ? t`Walking from ${from}` : t`Driving from ${from}`) : walk ? t`Walking` : t`Driving`)
      : left ? t`After ${left}` : r.all.some((e) => e.at <= at) ? t`On the way` : t`Not started yet`;
  const pos = positionAt(r.segments, at) ?? r.night;
  const dist = onMap(r.map);
  return { xy: pos ? r.map.xy(pos) : null, index: r.entries.findLastIndex((e) => e.at <= at), where, stamps: r.stamps.filter((s) => s.at <= at).length, done: r.segments.map((s, i) => fractionAt(s, at, dist) * r.lengths[i]) };
}

/** @param {string} s @param {number} n */
const cut = (s, n) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

/** One timeline entry in words: when, and what. @param {Entry} e @param {string} tz */
export function entryLine(e, tz) {
  const at = String(timeIn(e.at, tz));
  if (e.kind === 'stay') {
    const name = e.name ?? t`A stop`;
    // An arrival the road shows no stay for (the track ended there): when it came.
    if (e.to <= e.at) return { when: at, text: e.stamp ? t`${name} · arrived · stamp` : t`${name} · arrived` };
    const long = e.unseen?.length ? t`${span(e.to - e.at)} (partly unseen)` : span(e.to - e.at);
    return { when: `${at}–${timeIn(e.to, tz)}`, text: e.stamp ? t`${name} · ${long} · stamp` : `${name} · ${long}` };
  }
  if (e.kind === 'move') {
    const [far, long] = [distance(e.km), span(e.to - e.at)];
    if (e.mode === 'walk') return { when: at, text: e.gap ? t`Walked ${far} · ${long} (partly unseen)` : t`Walked ${far} · ${long}` };
    return { when: at, text: e.gap ? t`Drove ${far} · ${long} (partly unseen)` : t`Drove ${far} · ${long}` };
  }
  // From and to: somewhere in that time they went, which may be a night at the inn and the drive after it. Neither how nor how far is known.
  if (e.kind === 'unseen') return { when: `${at}–${timeIn(e.to, tz)}`, text: t`Went on · ${span(e.to - e.at)} unseen` };
  if (e.kind === 'card') {
    const c = e.card ?? {};
    const words = e.tune ? t`I adjusted my personality` : [c.title, c.text, c.place?.name].find((x) => typeof x === 'string' && x.trim());
    return { when: at, text: t`Shiori: ${words ? cut(String(words), 120) : t`a card`}` };
  }
  if (e.kind === 'said') return { when: at, text: e.spoken ? t`You said: ${cut(e.text, 120)}` : t`You: ${cut(e.text, 120)}` };
  return { when: at, text: t`Photo ${e.path.split('/').pop()}` };
}

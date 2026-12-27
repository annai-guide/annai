import { pointsOf, legsOf, endOf, STAY_M } from './route.js';
import { stampsOf, isArrival, tripClock } from './stamps.js';
import { meters } from '../live/geo.js';
import { validZone, instantOf, dayIn, dayStart } from '../time.js';
import { bookingRef, isTimed, record, timeUnsure } from '../plan.js';
import { tripMirror } from '../scopes.js';
import { readTripFiles, tripPhotos } from '../trip-files.js';
import { conversationLines, USER_LINES } from '../agent/blocks.js';
import { NOT_TRANSCRIBED } from '../voice/resolve.js';
import { sourceOf } from '../request-photos.js';

/**
 * A trip as it went (spec §13), read once from its log and files for the recap and the replay: the
 * road (location points, read by type through the log's index), where the user stayed and how they
 * moved, the stamps, Shiori's cards, the user's words (typed or spoken), and the photos, all of the trip's own days (ownTime).
 * @typedef {import('./route.js').Point} Point
 * @typedef {import('./stamps.js').Stamp} Stamp
 * @typedef {{ kind: 'stay', at: number, to: number, lat: number, lng: number, name: string | null, stamp: Stamp | null }
 *   | { kind: 'move', at: number, to: number, km: number, mode: 'drive' | 'walk', gap: boolean }
 *   | { kind: 'card', at: number, card: any, tune?: true, seq: number, wake?: string }
 *   | { kind: 'said', at: number, text: string, spoken: boolean }
 *   | import('../request-photos.js').Source & { kind: 'photo', at: number, path: string, place: { lat: number, lng: number } | null }} Entry  a card's tune: a personality tuning's, whose title the screens make; seq, wake: its entry's (replyBefore)
 * @typedef {{ title: string, at: number | null, place: { name: string, lat: number, lng: number } | null, fixed: boolean, unsure: boolean, visited: boolean, kind?: string }} PlanLine
 *   visited: arrived at, or for a spot (plan ahead) its circle came: a spot is passed, never arrived at; an item with no time has no arrival reminder of its
 *   own, so any stop at its place; kind: the item's own, for the recap's constraint (fixedWords)
 *   unsure: its start is a time Shiori isn't sure of (timeUnsure, from the booking it stands for)
 * @typedef {{ trip: string, title: string, tz: string, info: any, points: Point[], stamps: Stamp[], entries: Entry[],
 *   plan: PlanLine[], lines: string[], days: string[] }} Journey
 *   info: trip.json; days: each day something happened, in the trip's zone; lines: all the user ever said or typed in it, the planning too, for the
 *   language a recap is written in (summaryLanguage).
 *   A stay whose to is its at is an arrival the road shows no stay for (the track ended there with live mode on).
 */

/** A stay is named by an arrival or a plan place this close (the namer keeps its own reach: the offline pack's 500 m). */
export const NAMED_M = 300;
/** What the journey reads from the log, by type (the log is never walked). */
export const JOURNEY_TYPES = Object.freeze(['location', 'trigger.fired', 'out.show', 'msg.user', 'heard', 'heard.text', 'state']);
const MIN = 60_000;

/** @param {any} p @returns {p is { lat: number, lng: number }} */
const hasPoint = (p) => Boolean(p) && typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng);

/**
 * When a photo was taken (spec §4.8: ISO 8601, with an offset when the photo records one; without
 * one it is the clock where it was taken, read in the trip's zone). @param {unknown} taken @param {string} tz
 */
export function takenAt(taken, tz) {
  if (typeof taken !== 'string') return null;
  if (/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(taken)) {
    const t = Date.parse(taken);
    return Number.isFinite(t) ? t : null;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(taken);
  return m ? instantOf({ year: Number(m[1]), month: Number(m[2]), day: Number(m[3]), hour: Number(m[4]), minute: Number(m[5]), second: Number(m[6] ?? 0) }, tz) : null;
}

/**
 * Which moments are a trip's own: its first day to its last, begun in whichever of its zones it begins first and ended where it ends last (a flight over the
 * date line); the day before and the day after, when the road shows they went somewhere on it (left early, or stayed on); and any day they arrived or stopped
 * somewhere on: annai writes those within hours of the plan's own items, and the stamps on the trip's card count them all. A point by itself makes no day
 * the trip's: live.js keeps the first reading after the conversation is opened though nobody moves, so with GPS left on every evening of planning at home
 * has one. A trip with no dates is all there is: Details offers it neither a recap nor a replay.
 * @param {{ start?: string, end?: string }} dates tripMirror's
 * @param {{ tz: string, zones: string[], points: Point[], stops: { ts: number }[] }} o zones: every one the trip names, tz among them
 * @returns {(at: number) => boolean}
 */
function ownTime({ start, end }, { tz, zones, points, stops }) {
  if (!start) return () => true;
  const last = end && end > start ? end : start; // with no end, the one day home has it on (timeline.js)
  const begins = (/** @type {number} */ after) => Math.min(...zones.map((z) => dayStart(start, z, after)));
  const ends = (/** @type {number} */ after) => Math.max(...zones.map((z) => dayStart(last, z, after + 1)));
  const went = (/** @type {number} */ from, /** @type {number} */ to) => {
    const on = points.filter((p) => p.at >= from && p.at < to);
    return on.some((p) => meters(p, on[0]) > STAY_M);
  };
  const spans = [
    [begins(went(begins(-1), begins(0)) ? -1 : 0), ends(went(ends(0), ends(1)) ? 1 : 0)],
    ...stops.map((e) => String(dayIn(e.ts, tz))).map((day) => [dayStart(day, tz), dayStart(day, tz, 1)]),
  ];
  return (at) => spans.some(([from, to]) => at >= from && at < to);
}

/**
 * @param {{ store: import('../types.js').Store, ws: import('../workspace.js').Workspace, trip: string,
 *   namer?: (p: { lat: number, lng: number }) => { name: string, m: number } | null }} c
 *   namer: names a place where nothing in the trip does (the offline pack's, spec §11.5)
 * @returns {Promise<Journey>}
 */
export async function readJourney({ store, ws, trip, namer = () => null }) {
  const scope = await store.tx(['scopes'], 'readonly', (t) => t.getScope(trip));
  const info = (await ws.readJSON(trip, '/trip.json').catch(() => null)) ?? {};
  const files = await readTripFiles(ws, store, trip);
  const items = files.items.filter((x) => record(x.item));
  /** @type {Map<string, any>} */
  const bookings = new Map(files.bookings.map((b) => [b.path, b.booking]));
  const tz = await tripClock(ws, trip);
  const events = await store.tx(['events'], 'readonly', (t) => t.listEvents(trip, { types: [...JOURNEY_TYPES] }));
  const track = pointsOf(events.filter((e) => e.type === 'location'));
  const fired = events.filter((e) => e.type === 'trigger.fired');
  const stops = fired.filter((e) => isArrival(e.data));
  const zones = [...new Set([tz, info.timezones, ...[...items.map((x) => x.item), ...bookings.values()].map((x) => [x?.start?.tz, x?.end?.tz])].flat())].filter(validZone);
  const own = ownTime(tripMirror(info), { tz, zones, points: track, stops });
  const points = track.filter((p) => own(p.at));
  const stamps = stampsOf(fired, tz);
  const arrivals = stops.filter((e) => hasPoint(e.data.place) && typeof e.data.place.name === 'string' && e.data.place.name.trim());
  const places = items.map((x) => x.item.place).filter(hasPoint).map((p) => ({ name: String(/** @type {any} */ (p).name ?? ''), lat: p.lat, lng: p.lng })).filter((p) => p.name);
  /** Where a stay was: its arrival's name, else a plan place's, else the namer's. @param {{ lat: number, lng: number, from: number, to: number }} s */
  const nameOf = (s) => {
    const a = arrivals.find((e) => e.ts >= s.from - 15 * MIN && e.ts <= s.to + MIN && meters(e.data.place, s) <= NAMED_M);
    if (a) return String(a.data.place.name).trim();
    /** @type {{ name: string, m: number } | null} */
    let best = null;
    for (const p of places) {
      const d = meters(p, s);
      if (d <= NAMED_M && (!best || d < best.m)) best = { name: p.name, m: d };
    }
    if (best) return best.name;
    try {
      return namer(s)?.name ?? null;
    } catch {
      return null;
    }
  };
  /** @type {Entry[]} */
  const entries = [];
  for (const l of legsOf(points, { end: endOf(events, points, tz) })) {
    if (l.kind === 'move') {
      entries.push({ kind: 'move', at: l.from, to: l.to, km: l.km, mode: l.mode, gap: l.gap });
      continue;
    }
    const name = nameOf(l);
    const day = dayIn(l.from, tz);
    const stamp = name ? stamps.find((x) => x.name.toLowerCase() === name.toLowerCase() && dayIn(x.at, tz) === day) ?? null : null;
    entries.push({ kind: 'stay', at: l.from, to: l.to, lat: l.lat, lng: l.lng, name, stamp });
  }
  // An arrival the road shows no stay for (the track ended there, live mode still on) is still a place of the trip.
  for (const a of arrivals) {
    const covered = entries.some((e) => e.kind === 'stay' && a.ts >= e.at - 15 * MIN && a.ts <= e.to + MIN && meters(a.data.place, e) <= NAMED_M);
    if (covered) continue;
    const name = String(a.data.place.name).trim();
    const day = dayIn(a.ts, tz);
    const stamp = stamps.find((x) => x.name.toLowerCase() === name.toLowerCase() && dayIn(x.at, tz) === day) ?? null;
    entries.push({ kind: 'stay', at: a.ts, to: a.ts, lat: a.data.place.lat, lng: a.data.place.lng, name, stamp });
  }
  /** @type {string[]} */
  const lines = [];
  // Shiori's cards, and the user's lines as conversationLines reads them (the summary's language reads the same): typed or heard and not set aside, a heard line once, with its last words.
  for (const { e, d, text } of await conversationLines(store, events.filter((x) => x.type === 'out.show' || USER_LINES.includes(x.type)))) {
    const words = String(text ?? '').trim();
    if (e.type === 'out.show') {
      if (own(e.ts) && d.card && typeof d.card === 'object' && !Array.isArray(d.card)) entries.push({ kind: 'card', at: e.ts, card: d.card, ...(d.tune ? { tune: true } : {}), seq: e.seq, ...(typeof d.wake === 'string' ? { wake: d.wake } : {}) });
    } else if (words && words !== NOT_TRANSCRIBED) {
      lines.push(words);
      const at = d.sent ? Date.parse(d.sent) : e.ts; // one written late stands where it was sent
      if (own(at)) entries.push({ kind: 'said', at, text: words, spoken: e.type === 'heard' || Boolean(d.claim) }); // a claim ("This was for Shiori") is words that were spoken
    }
  }
  for (const f of tripPhotos(files)) {
    const m = f.meta ?? {};
    const at = takenAt(m.taken, tz) ?? f.created;
    if (own(at)) entries.push({ ...sourceOf(f), kind: 'photo', at, path: f.path, place: hasPoint(m.place) ? { lat: m.place.lat, lng: m.place.lng } : null });
  }
  entries.sort((a, b) => a.at - b.at);
  const times = [...entries.flatMap((e) => ('to' in e ? [e.at, e.to] : [e.at])), ...(points.length ? [points[0].at, points[points.length - 1].at] : [])];
  /* en */ return {
    trip, title: scope?.title ?? String(info.title ?? 'Trip'), tz, info, points, stamps, entries, lines,
    plan: items
      .map(({ path, item }) => {
        const slug = path.slice('/plan/'.length, -'.json'.length);
        const t = Date.parse(item.start?.at ?? '');
        const at = Number.isFinite(t) ? t : null;
        const place = hasPoint(item.place) && item.place.name ? { name: String(item.place.name), lat: item.place.lat, lng: item.place.lng } : null;
        const timed = isTimed(/** @type {any} */ ({ at, item }));
        return {
          title: String(item.title ?? slug), at, fixed: item.fixed === true,
          unsure: timeUnsure([item.start], bookings.get(bookingRef(item.booking) ?? ''), { fallbackTz: tz }),
          place,
          visited: fired.some((e) => e.data?.watch === `plan:${slug}:arrived` || e.data?.watch === `plan:${slug}:near`)
            || (!timed && place !== null && stamps.some((s) => s.name.toLowerCase() === place.name.trim().toLowerCase() && meters(s, place) <= NAMED_M)),
          ...(typeof item.kind === 'string' ? { kind: item.kind } : {}),
        };
      })
      .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity)),
    days: [...new Set(times.map((t) => /** @type {string} */ (dayIn(t, tz))))].sort(),
  };
}

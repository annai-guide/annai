import { pointsOf, legsOf } from './route.js';
import { stampsOf, isArrival, tripClock } from './stamps.js';
import { meters } from '../live/geo.js';
import { validZone, instantOf, dayIn, dayStart } from '../time.js';
import { bookingRef, isSpot, isTimed, record, timeUnsure } from '../plan.js';
import { tripMirror } from '../scopes.js';
import { readTripFiles, tripPhotos } from '../trip-files.js';
import { conversationLines, USER_LINES } from '../agent/blocks.js';
import { NOT_TRANSCRIBED } from '../voice/resolve.js';
import { sourceOf } from '../request-photos.js';

/**
 * A trip as it went (spec §13), read once from its log and files for the recap and the replay: the
 * road (location points, read by type through the log's index), where the user stayed and how they
 * moved, the stamps, Shiori's cards, the user's words (typed or spoken), and the photos, all of the trip's own days (ownDays).
 * @typedef {import('./route.js').Point} Point
 * @typedef {import('./stamps.js').Stamp} Stamp
 * @typedef {{ kind: 'stay', at: number, to: number, lat: number, lng: number, name: string | null, stamp: Stamp | null, unseen?: [number, number][] }
 *   | { kind: 'move', at: number, to: number, km: number, mode: 'drive' | 'walk', gap: boolean }
 *   | { kind: 'unseen', at: number, to: number }
 *   | { kind: 'card', at: number, card: any, tune?: true, seq: number, wake?: string }
 *   | { kind: 'said', at: number, text: string, spoken: boolean }
 *   | Photo & { at: number }} Entry  unseen: they went on and annai saw nothing of it, route.js; a card's tune: a personality tuning's, whose title the screens make; seq, wake: its entry's (replyBefore)
 * @typedef {import('../request-photos.js').Source & { kind: 'photo', path: string, place: { lat: number, lng: number } | null }} Photo
 * @typedef {{ title: string, at: number | null, place: { name: string, lat: number, lng: number } | null, fixed: boolean, unsure: boolean, visited: boolean, kind?: string }} PlanLine
 *   visited: arrived at, or for a spot (plan ahead) its circle came: a spot is passed, never arrived at; an item with no time, and a spot, have no arrival
 *   reminder of their own, so any stop at the place; kind: the item's own, for the recap's constraint (fixedWords)
 *   unsure: its start is a time Shiori isn't sure of (timeUnsure, from the booking it stands for)
 * @typedef {{ trip: string, title: string, tz: string, info: any, points: Point[], stamps: Stamp[], entries: Entry[],
 *   undated: Photo[], plan: PlanLine[], lines: string[], days: string[] }} Journey
 *   info: trip.json; undated: the trip's photos whose time annai doesn't know, so they are no entries: on no day and at no moment; days: each day something
 *   begins, or a way annai saw nothing of ends, or the road starts or ends, in the trip's zone; lines: all the user ever said or typed in it, the planning too, for the language a recap is written in (summaryLanguage).
 *   A stay whose to is its at is an arrival the road shows no stay for (the track ended there).
 */

/** A stay is named by an arrival or a plan place this close (the namer keeps its own reach: the offline pack's 500 m). */
export const NAMED_M = 300;
/** What the journey reads from the log, by type (the log is never walked). */
export const JOURNEY_TYPES = Object.freeze(['location', 'stood', 'trigger.fired', 'out.show', 'msg.user', 'heard', 'heard.text']);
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
 * A trip's own days, by its dates in Details and nothing else: from the start of the first to the end of the last (one with only a first day is that day, as
 * home has it; an end before the start is no end). It begins in the zone of the earliest time planned or booked on those dates and ends in that of the latest
 * (a flight over the date line), else in the trip's: an errand at home weeks before says nothing of where the first day began. With none on those dates and
 * none of the trip's own (trip.json) nothing says which clock was the trip's, so the day before and the day after count too: a trip far from home isn't cut.
 * A trip with no dates is all there is.
 * @param {any} info trip.json @param {{ tz: string, times: any[] }} o tz: the trip's, else the phone's; times: those of its plan and bookings, { at, tz }
 * @returns {[number, number]} when they begin, and when they are over
 */
function ownDays(info, { tz, times }) {
  const { start, end } = tripMirror(info);
  if (!start) return [-Infinity, Infinity];
  const last = end && end > start ? end : start;
  const on = times.filter((t) => validZone(t?.tz) && Number.isFinite(Date.parse(t.at))).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).filter((t) => {
    const day = String(dayIn(Date.parse(t.at), t.tz));
    return day >= start && day <= last;
  });
  const spare = on.length || validZone(info.timezones?.[0]) ? 0 : 1;
  return [dayStart(start, on[0]?.tz ?? tz, -spare), dayStart(last, on.at(-1)?.tz ?? tz, 1 + spare)];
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
  const [from, until] = ownDays(info, { tz, times: [...items.map((x) => x.item), ...bookings.values()].flatMap((x) => [x?.start, x?.end]) });
  const own = (/** @type {number} */ at) => at >= from && at < until;
  // A `stood` outside the trip's days lengthens nothing: no point is seen past them.
  const points = pointsOf(events.filter((e) => e.type === 'location' || (e.type === 'stood' && own(e.ts)))).filter((p) => own(p.at));
  const fired = events.filter((e) => e.type === 'trigger.fired' && own(e.ts));
  const stamps = stampsOf(fired, tz);
  const arrivals = fired.filter((e) => isArrival(e.data) && hasPoint(e.data.place) && typeof e.data.place.name === 'string' && e.data.place.name.trim());
  const places = items.map((x) => x.item.place).filter(hasPoint).map((p) => ({ name: String(/** @type {any} */ (p).name ?? ''), lat: p.lat, lng: p.lng })).filter((p) => p.name);
  /**
   * Where a stay was. Where annai said "arrived" in its time: the nearest of all the places it had said by then (at one close to the last, it said so while they were
   * still there; at the inn, on the first night). Else the nearest plan place, which may be another day's, else the namer's.
   * @param {{ lat: number, lng: number, from: number, to: number }} s
   */
  const nameOf = (s) => {
    const told = arrivals.filter((e) => e.ts <= s.to + MIN && meters(e.data.place, s) <= NAMED_M);
    for (const near of [told.some((e) => e.ts >= s.from - 15 * MIN) ? told.map((e) => e.data.place) : [], places]) {
      /** @type {{ name: string, m: number } | null} */
      let best = null;
      for (const p of near) {
        const d = meters(p, s);
        if (d <= NAMED_M && (!best || d < best.m)) best = { name: String(p.name).trim(), m: d };
      }
      if (best) return best.name;
    }
    try {
      return namer(s)?.name ?? null;
    } catch {
      return null;
    }
  };
  // Before the trip's first `stood` the log can't say that annai wasn't looking (a trip, or its first days, recorded before annai wrote them): no mark on its stops.
  const stoodFrom = events.find((e) => e.type === 'stood' && own(e.ts))?.ts ?? Infinity;
  /** @type {Entry[]} */
  const entries = [];
  for (const l of legsOf(points)) {
    if (l.kind === 'move') {
      entries.push({ kind: 'move', at: l.from, to: l.to, km: l.km, mode: l.mode, gap: l.gap });
      continue;
    }
    if (l.kind === 'unseen') {
      entries.push({ kind: 'unseen', at: l.from, to: l.to });
      continue;
    }
    const name = nameOf(l);
    const day = dayIn(l.from, tz);
    const stamp = name ? stamps.find((x) => x.name.toLowerCase() === name.toLowerCase() && dayIn(x.at, tz) === day) ?? null : null;
    entries.push({ kind: 'stay', at: l.from, to: l.to, lat: l.lat, lng: l.lng, name, stamp, unseen: l.unseen.filter(([left]) => left >= stoodFrom) });
  }
  // An arrival the road shows no stay for (the track ended there) is still a place of the trip.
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
  /** @type {Photo[]} */
  const undated = [];
  for (const f of tripPhotos(files)) {
    const m = f.meta ?? {};
    const taken = takenAt(m.taken, tz);
    /** @type {Photo} */
    const photo = { ...sourceOf(f), kind: 'photo', path: f.path, place: hasPoint(m.place) ? { lat: m.place.lat, lng: m.place.lng } : null };
    // When it was taken; one that doesn't say, when it was added. One that doesn't say and came after the trip (a friend's) has no time.
    const at = taken ?? f.created;
    if (own(at)) entries.push({ ...photo, at });
    else if (taken === null && at >= until) undated.push(photo);
  }
  entries.sort((a, b) => a.at - b.at);
  // When things begin: a stop's end alone makes no day. A way annai saw nothing of counts by its end, when it saw them again: a day it never saw them on has none.
  const times = [...entries.map((e) => (e.kind === 'unseen' ? e.to : e.at)), ...(points.length ? [points[0].at, points[points.length - 1].at] : [])];
  /* en */ return {
    trip, title: scope?.title ?? String(info.title ?? 'Trip'), tz, info, points, stamps, entries, undated, lines,
    plan: items
      .map(({ path, item }) => {
        const slug = path.slice('/plan/'.length, -'.json'.length);
        const t = Date.parse(item.start?.at ?? '');
        const at = Number.isFinite(t) ? t : null;
        const place = hasPoint(item.place) && item.place.name ? { name: String(item.place.name), lat: item.place.lat, lng: item.place.lng } : null;
        const hasArrival = isTimed(/** @type {any} */ ({ at, item })) && !isSpot(item);
        return {
          title: String(item.title ?? slug), at, fixed: item.fixed === true,
          unsure: timeUnsure([item.start], bookings.get(bookingRef(item.booking) ?? ''), { fallbackTz: tz }),
          place,
          visited: fired.some((e) => e.data?.watch === `plan:${slug}:arrived` || e.data?.watch === `plan:${slug}:near`)
            || (!hasArrival && place !== null && stamps.some((s) => s.name.toLowerCase() === place.name.trim().toLowerCase() && meters(s, place) <= NAMED_M)),
          ...(typeof item.kind === 'string' ? { kind: item.kind } : {}),
        };
      })
      .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity)),
    days: [...new Set(times.map((t) => /** @type {string} */ (dayIn(t, tz))))].sort(),
  };
}

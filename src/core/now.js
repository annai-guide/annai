import { meters, travelMinutes, modeFor } from './live/geo.js';
import { instantAt, validZone } from './time.js';
import { LEG_MAX_KM, carries, isSpot } from './plan.js';

/**
 * What the Itinerary's today, Driving and the conversation's Next line show (spec §16.2), from the Itinerary's rows: what is next,
 * and the stops ahead with how far each is from where the user is.
 * @typedef {import('./plan.js').PlanRow} PlanRow
 * @typedef {{ lat: number, lng: number }} Point
 */

const MIN = 60_000;
/** @param {any} p @returns {p is Point} */
const hasPoint = (p) => Boolean(p) && typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng);
/**
 * When an item is over: its end, or half an hour after its start. A spot (plan ahead) has no stay: it is over at its start, or as its piece's circle
 * fired if that came sooner (passed, from live mode: Live.passed, by the item's path as her tools write it), when it is over already (-Infinity).
 * @param {PlanRow} r @param {Set<string>} [passed]
 */
export function over(r, passed) {
  const start = /** @type {number} */ (r.at);
  if (isSpot(r.item)) return passed?.has(`/trip${r.path}`) ? -Infinity : start;
  // An end with no zone of its own is on the start's clock, as the Plan and the reminders read it.
  const zone = [r.item.end?.tz, r.item.start?.tz].find(validZone) ?? 'UTC';
  const end = instantAt(r.item.end?.at, zone);
  return Number.isFinite(end) && end > start ? end : start + 30 * MIN;
}

/**
 * The plan's next items: those not over yet, soonest first; all-day and untimed items aren't "next". @param {PlanRow[]} rows @param {number} now
 * @param {number} [limit] @param {{ passed?: Set<string> }} [o] passed: the spots passed (over)
 */
export function upcoming(rows, now, limit = 4, { passed } = {}) {
  return rows.filter((r) => r.at !== null && r.item.kind !== 'all-day' && over(r, passed) >= now)
    .sort((a, b) => /** @type {number} */ (a.at) - /** @type {number} */ (b.at))
    .slice(0, limit);
}

/**
 * The route strip (spec §16.2): the next stops with places, with the straight-line distance from
 * where the user is and about how long it takes, by the rough estimate (§11.3). A stop farther than a day's drive (LEG_MAX_KM, the
 * Plan's line between a leg and a flight) is no stop on this drive and is left out: it said "about 3 d 21 h" for a stay a flight away.
 * A flight, a train or a ride (carries) leaves it at its start: its place is where it leaves from (the port was listed while the ferry crossed).
 * @param {PlanRow[]} rows @param {Point | null} here @param {number} now @param {string} activity
 * @param {number} [limit] @param {{ passed?: Set<string> }} [o] passed: the spots passed (over)
 * @returns {{ row: PlanRow, name: string, place: Point, km: number | null, minutes: number | null }[]}
 */
export function routeStrip(rows, here, now, activity, limit = 3, { passed } = {}) {
  const reach = (/** @type {PlanRow} */ r) => !here || meters(here, r.item.place) / 1000 <= LEG_MAX_KM;
  const left = (/** @type {PlanRow} */ r) => r.at !== null && r.at <= now && carries(r);
  return upcoming(rows.filter((r) => hasPoint(r.item.place) && reach(r) && !left(r)), now, limit, { passed }).map((row) => {
    const p = row.item.place;
    const km = here ? meters(here, p) / 1000 : null;
    return { row, name: String(p.name ?? row.item.title), place: { lat: p.lat, lng: p.lng }, km, minutes: km === null ? null : travelMinutes(km, modeFor(km, activity)) };
  });
}

/**
 * The next stop ahead that isn't a spot (plan ahead, §7.3): what directions go to, and "How long?" asks of. Found past the strip's own length, so
 * three spots ahead still leave a stop. @param {PlanRow[]} rows @param {Point | null} here @param {number} now @param {string} activity
 * @param {{ passed?: Set<string> }} [o] passed: the spots passed
 */
export function nextStop(rows, here, now, activity, { passed } = {}) {
  return routeStrip(rows, here, now, activity, Infinity, { passed }).find((s) => !isSpot(s.row.item)) ?? null;
}

/** Where the sun chips are worked out: where the user is, else the next stop with a place. @param {Point | null} here @param {PlanRow[]} rows @param {number} now */
export function sunPlace(here, rows, now) {
  if (here) return { lat: here.lat, lng: here.lng };
  return routeStrip(rows, null, now, 'unknown', 1)[0]?.place ?? null;
}

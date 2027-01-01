import { dayIn, timeIn, validZone, offsetMinutes, instantAt } from './time.js';
import { checkOf, missingOf, dropsAtPlace, there, eq, cancelled } from './bookings.js';
import { zone, sortWords, sentences } from './intl.js';
import { t } from './l10n.js';
import { plainWords } from './markdown.js';
import { mergePatch } from './patch.js';
import { asks, fileEnd } from './scopes.js';

/**
 * The Plan screen's timetable (spec §16.2): rows by local day with ● fixed and ○ flexible, the legs between stops, and each booking on
 * its day (the bookings-and-trips design, goal 5). Anything over several days is a set: its start row on its day, a quiet line on each
 * day between, and its end as a row of its own: a stay's check-in, nights and check-out; a car's pick-up, days and return; a red-eye's
 * departure and arrival. A booked flight, train or ride is one whatever the day (a plan item of one that ends the same day stays one row,
 * with its end). A booking with no time is "Not on a day". A plan item that links a booking stands for it on the item's own day (for a
 * flight, a train or a ride, only at the very time it leaves or arrives: standsFor), unless it is another thing than the booking
 * (`anotherThing`: a car rental on a flight's): it draws its own set, the booking its own rows.
 * @typedef {{ path: string, item: Record<string, any> }} PlanFile
 * @typedef {{ path: string, booking: Record<string, any> }} BookingFile
 * @typedef {{ kind: string, part: 'start' | 'end' | 'line' | 'off' } | null} RowSet  off: a quiet line for what is cancelled, a plan item that went with it (standing) or the booking
 * @typedef {{ path: string, item: Record<string, any>, from: 'item' | 'booking' | 'end' | 'line', at: number | null, day: string | null,
 *   tz: string, time: string, end: string, endDays: number, endZone: string, set: RowSet,
 *   line: { n: number, of: number } | null, bookingPath: string | null, booking: Record<string, any> | null,
 *   checkFields: string[], missing: boolean, note: string, until?: any }} PlanRow
 *   from: a plan item, a booking no plan item stands for (at its start), the end of a set (at its end), or a set's quiet line;
 *   path: the plan item's, else the booking's; item: the plan item (without its end when it starts a set), or
 *   a view of the booking ({ title, kind: 'booking' (a ride's own kind for a row that stays one, of an old booking of "other" with a ride item), fixed: null, start, end, place }); an end row's item has the end as its start; fixed: true or false as a
 *   plan item stored it, and null where nobody said (a booking's own rows: a stay's check-out is a plan item's only when that item is
 *   linked to the booking and ends where it does); an end row and a quiet line keep their start's, except a booking's (above); tz: the zone its time is read in; time and end: "HH:MM" in the
 *   item's own zones ('' when there is none, for an all-day item, and for a set's start); endDays: how many days after the row's day
 *   the end falls, on the end's own clock; endZone: the end's zone, named ("ET"), when its clock reads differently from the start's ('' when
 *   it doesn't, and when there is no end); set: the row is part of a set, of what kind (kindOf's: the item's own word annai knows, else its booking's); line: which day
 *   or night of how many (a set's quiet lines; null for what is cancelled); checkFields: the fields Shiori is unsure of, or of an old booking not confirmed, every part it has (checkOf's); bookingPath and booking: the booking a row is or stands for, none for a plan item that is another thing than its booking (anotherThing), whose rows open the item and carry no checks of the booking's; missing: it names a booking the trip doesn't have; note: what was wrong with its time;
 *   until: what Shiori's list, which is of things, not of rows, is told the row is on till, as stored, where its item has no end: the end taken off it (a set's start, an item standing
 *   for a booking of several days or for a ride), so a night show is there till it ends, or its booking's where it starts with it (a concert written with its start alone, whose row
 *   the screens end half an hour in); none for a stay, a rental or a ride of more than a day (RIDE_MAX_MS), which would be on every day of it
 */

export const LEG_MAX_KM = 1000; // farther than a day's drive: a flight, not a leg
/** The most quiet lines a set gets: the Plan's day cap. */
export const NIGHTS_MAX = 60;

/** Where plan items and bookings live: directly in their folder, which is what the format check and the booking rule cover (§4.4). */
export const PLAN_FILE = /^\/plan\/[^/]+\.json$/;
export const BOOKING_FILE = /^\/bookings\/[^/]+\.json$/;

/**
 * A plan row's constraint, as every view shows a model it beside the row. A fixed item: "can't be moved", or in a list, at its booking's own time, "booked for
 * this time" (never at a time Shiori isn't sure of). Nobody said (null, a booking's own rows): "booked". A flexible one: nothing. A spot says that it is one, so
 * neither half reads a place passed on the road as a stop (plan ahead, §9), and a time she isn't sure of says so. She repeats the words beside the row, so
 * they are not the stored field's name, and each was measured: docs/lessons-full.md, 2026-11-14 "A plan item's fixed…" and 2026-11-16 "A row's fixed…".
 * @param {unknown} fixed @param {{ unsure: boolean, kind?: unknown, booked?: boolean }} o unsure: timeUnsure's, for the row's item; kind: the item's own; booked: timeBooked's
 */
export const fixedWords = (fixed, { unsure, kind, booked }) => /* en */ [isSpot({ kind }) ? 'spot, passed on the road' : '', fixed ? (booked && !unsure ? 'booked for this time' : "can't be moved") : fixed === null ? 'booked' : '', unsure ? 'not sure the time was read right' : ''].filter(Boolean).join('; ');

/** A stored time as an instant: in its own zone when annai knows it, else the fallback's. @param {any} t @param {string} fallbackTz */
const momentOf = (t, fallbackTz) => instantAt(t?.at, validZone(t?.tz) ? t.tz : fallbackTz);

/**
 * Whether a time a plan row shows is one Shiori isn't sure of, as the screens mark it (checkOf): one of those times is the same moment as
 * its booking's start or end, and the booking marks that time (an old booking not confirmed marks every part it has). Only the times the row shows count: a sure check-in beside
 * an unsure check-out is a sure row when the view shows the start alone. An end row's item has the end as its start (planRows).
 * @param {unknown[]} shown the row's times: its start, and its end where the view shows it @param {unknown} booking the booking it stands for, if any
 * @param {{ fallbackTz: string }} o the zone for a time whose own zone annai doesn't know
 */
export function timeUnsure(shown, booking, { fallbackTz }) {
  const b = record(booking);
  if (!b) return false;
  const moment = (/** @type {any} */ t) => momentOf(t, fallbackTz);
  const marks = checkOf(b);
  // A booking with no end has no moment there: NaN, which a row with no time would also read as.
  const marked = ['start', 'end'].filter((k) => marks.fields.includes(k)).map((k) => moment(b[k])).filter(Number.isFinite);
  return shown.some((t) => marked.includes(moment(t)));
}

/**
 * Whether a list may say a row is booked for its time: it starts at its booking's own start or end (a dinner on an inn's booking doesn't), isn't all
 * day (its midnight is no time), and keeps no other places (a switch leaves them, and its booking is still at the first place).
 * @param {any} r a row of planRows @param {string} fallbackTz
 */
export const timeBooked = (r, fallbackTz) => r.time !== '' && !alternativesOf(r.item).length && [r.booking?.start, r.booking?.end].some((x) => momentOf(x, fallbackTz) === r.at);

/** A booking's title on the Plan when Shiori gave none: its kind's word. */
const KIND_WORDS = /** @type {Record<string, string>} */ ({
  flight: t`Flight`, lodging: t`Stay`, car: t`Car`, rail: t`Train`, ferry: t`Ferry`, bus: t`Bus`, coach: t`Coach`, event: t`Event`, restaurant: t`Restaurant`, other: t`Booking`,
});

/** A booking's title, or the word for its kind. @param {any} b @param {string} [kind] */
export const bookingTitle = (b, kind = b.kind) => (typeof b.title === 'string' && b.title.trim() ? b.title : KIND_WORDS[kind] ?? t`Booking`);

/** "/trip/bookings/x.json" and "/bookings/x.json" both name the trip's /bookings/x.json. @param {unknown} ref */
export function bookingRef(ref) {
  if (typeof ref !== 'string') return null;
  const p = ref.replace(/^\/trip(?=\/)/, '');
  return BOOKING_FILE.test(p) ? p : null;
}

/** An object, or null. @param {unknown} v @returns {Record<string, any> | null} */
export const record = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, any>} */ (v) : null);

/**
 * What a kind word is: one table of the words written for a plan item's kind (free text) and a booking's (a fixed list), in any case,
 * read by the Plan's sets, Kokoro's view of today, the reminders and an item's details alike. The booking format's kinds, as the
 * instructions name them and an item may carry its booking's, the rides that carry the traveller as a train does among them (a booking of
 * its own kind since booking-next; before, a ferry's was "other"); their everyday words (an item "hotel" on a stay's booking stays a stay:
 * the plan check's); "meal", the plan-a-trip skill's own example; and "spot", a place passed on the road, not stopped at (plan ahead: the
 * prepare-a-day skill's word, which her instructions name).
 */
export const KINDS = new Map(Object.entries({
  flight: 'flight', lodging: 'lodging', car: 'car', rail: 'rail', ferry: 'ferry', bus: 'bus', coach: 'coach', event: 'event', restaurant: 'restaurant', other: 'other',
  plane: 'flight', hotel: 'lodging', stay: 'lodging', train: 'rail',
  meal: 'meal',
  spot: 'spot',
}));
/** A kind word as the table reads it: "Train" and " hotel " too; undefined for a word it doesn't have. @param {unknown} k */
export const kindWord = (k) => (typeof k === 'string' ? KINDS.get(k.trim().toLowerCase()) : undefined);
/**
 * A plan item's kind: its own word when the table knows it, else its booking's, else ''. Its own decides, so a car pick-up or a
 * check-out on a flight's booking is no flight; an unknown word or none takes the booking's, so a flight written "transport" on its
 * booking keeps the 2-hour margin (leave-next's fix round 2, Call 3). But an item of no known kind that starts before its booking leaves is not
 * that flight, train or ride (a bag drop): it is ordinary. One that starts later may be its second leg or new time. A booking's own rows: kindOf(null, booking).
 * @param {any} it @param {any} booking @returns {string}
 */
export const kindOf = (it, booking) => {
  const booked = kindWord(booking?.kind) ?? '';
  return kindWord(it?.kind) ?? (CARRIERS.has(booked) && momentOf(it?.start, 'UTC') < momentOf(booking.start, 'UTC') ? '' : booked);
};

/**
 * Whether a plan item is a spot (plan ahead, §3): a place passed on the road, not stopped at, by its own kind word. Every reader asks here
 * where a stop is meant: the plan's reminders leave a spot alone but for its piece, and it has no leg, no directions, no offline-pack stop, no
 * calendar event, and is no "next" stop once passed. @param {unknown} it a plan item, or a row's item
 */
export const isSpot = (it) => kindWord(/** @type {any} */ (it)?.kind) === 'spot';

/** @param {any} p @returns {p is { lat: number, lng: number }} */
const hasPoint = (p) => Boolean(p) && typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng);

/**
 * A plan item's piece (plan ahead, §2): the words annai says there by itself, as Shiori wrote them, trimmed; '' for none. The schema
 * refuses a piece of only spaces, and this reads one as none, so the two agree. @param {unknown} it
 */
export const pieceOf = (it) => {
  const p = /** @type {any} */ (it)?.piece;
  return typeof p === 'string' ? p.trim() : '';
};

/**
 * An item's piece as plain words (markdown.js): what annai says and shows on its card (a link by its name, no marks), and so what every screen draws
 * of it: the Itinerary, an item's and a booking's details, Say it and Driving's strip; the conversation draws it as her words, as every line of hers.
 * '' for none. @param {unknown} it
 */
export const pieceWords = (it) => plainWords(pieceOf(it));

/**
 * When an item's piece is said (plan ahead, §4), one answer for the reminders' watches and the screens: on coming within SPOT_M of a spot
 * with a point ('near'); on arriving at any other item with a point ('arrived', the plan's arrival rule); at the start of an item with no
 * point, no place or a place with a name only ('start': where no arrival can be seen); and never by itself (null) with no good start or all day:
 * only timed items have plan watches. A point is a lat and lng (hasPoint). Whether the item has a piece is pieceOf's.
 * @param {unknown} it @param {{ fallbackTz: string }} o the zone for a start whose own zone annai doesn't know
 * @returns {'near' | 'arrived' | 'start' | null}
 */
export function pieceMoment(it, { fallbackTz }) {
  const x = record(it);
  if (!x || x.kind === 'all-day') return null;
  if (!Number.isFinite(momentOf(x.start, fallbackTz))) return null;
  if (!hasPoint(x.place)) return 'start';
  return isSpot(x) ? 'near' : 'arrived';
}

/**
 * The words annai says for an item's piece by itself (plan ahead, §5; part 5, §2.2), '' for none: on arriving, the piece then the item's notes,
 * trimmed, as the arrival said them; at a spot's circle or a time, the piece alone. One answer for the reminders' watches (planWatches), the kept
 * voice's key (voice/ahead.js) and Say it, so the clip the run keeps is the one the voice looks up. Joined in the screens' language (sentences).
 * @param {unknown} it @param {{ fallbackTz: string }} o
 */
export function pieceSaid(it, { fallbackTz }) {
  const piece = pieceOf(it);
  if (!piece || pieceMoment(it, { fallbackTz }) !== 'arrived') return piece;
  const notes = /** @type {any} */ (it).notes;
  return sentences(piece, typeof notes === 'string' ? notes.trim() : '');
}

/**
 * The numbers of a prepared day (plan ahead, §7.1): when any plan item of the day carries a piece, its rows with a place (plan items and
 * bookings, spots too, never a set's quiet line) are numbered 1 to N in the order given; on any other day, none. The Itinerary and
 * Driving show the same ones. @param {PlanRow[]} rows a day's rows, as drawn @returns {Map<PlanRow, number>}
 */
export function stopNumbers(rows) {
  /** @type {Map<PlanRow, number>} */
  const out = new Map();
  if (!rows.some((r) => r.from === 'item' && pieceOf(r.item))) return out;
  for (const r of rows) if (r.from !== 'line' && hasPoint(r.item.place)) out.set(r, out.size + 1);
  return out;
}

/**
 * The pieces the traveller heard (plan ahead, §7.1; the user's pick, 2026-11-30, "Keep the mark"): the
 * item paths ("/trip/plan/x.json") of the conversation's `reminder` entries that carry a prepared piece said aloud. Read from the record
 * the conversation keeps, nothing new stored. @param {{ data?: any }[]} entries the trip's reminder entries @returns {Set<string>}
 */
export function heardPieces(entries) {
  /** @type {Set<string>} */
  const out = new Set();
  for (const e of entries) {
    const path = e?.data?.prepared?.path;
    if (e?.data?.aloud === true && typeof path === 'string') out.add(path);
  }
  return out;
}

/**
 * A plan item's where and what (plan ahead, part 3, §2.1): the fields an alternative carries, and the ones a swap exchanges between the item and
 * the alternative chosen, each whole. One list, read by the schema and by the swap. Not `booking`: it stays through a swap. The prepare-a-day skill
 * gives booked items no other places, but a traveller's direct ask can, and a swap then leaves the booking at the first place.
 */
export const PLACE_FIELDS = Object.freeze(['title', 'place', 'why', 'hours', 'piece', 'notes']);

/**
 * A plan item's other places (part 3), as every reader takes them: each entry of its `alternatives` that is an object with a title, with its index in
 * the stored list (`at`), which is what a swap names; anything else reads as none. @param {unknown} it
 * @returns {{ at: number, entry: Record<string, any> }[]}
 */
export function alternativesOf(it) {
  const list = record(it)?.alternatives;
  if (!Array.isArray(list)) return [];
  return list.flatMap((a, at) => (record(a) && typeof a.title === 'string' && a.title.trim() ? [{ at, entry: /** @type {Record<string, any>} */ (a) }] : []));
}

/**
 * Whether Prepare this day asks a plan item for its piece (the user's U312), as the skill's step 4 does, booked or fixed or not: a meal ("meal" or
 * "restaurant"), or a stop with an end; each at a time, with a point. Never a spot (step 4 also asks a piece for each spot, but the pick's "each meal
 * or stop" and the design leave spots out: she writes one with its piece), a stay, a ride, a car, or an item of the exact kind "all-day" (one written
 * "All-Day" is timed everywhere, and asked as a stop when it has an end and a point: a known limitation, docs/limitations.md: "whose kind is a word annai's table doesn't have"). The kind is kindOf's, as the
 * Plan's rows and the reminders read it (the item's own word, else its booking's), so a flight with no kind on its booking is no stop. A stop with a start
 * and no end (where a day starts, or a visit written with a start alone) is left out: a known limitation. Other places only of one not fixed or booked (lacks).
 * @param {unknown} it @param {any} booking the booking it links (null for none, and for an item that is another thing than its booking)
 */
export function prepares(it, booking) {
  const x = record(it);
  if (!x || x.kind === 'all-day' || !hasPoint(x.place) || !Number.isFinite(momentOf(x.start, 'UTC'))) return false;
  const kind = kindOf(x, booking);
  if (kind === 'spot' || kind === 'lodging' || kind === 'car' || CARRIERS.has(kind)) return false;
  return kind === 'meal' || kind === 'restaurant' || Number.isFinite(momentOf(x.end, 'UTC'));
}

/**
 * What an item prepares asks of still lacks (U312), null for nothing or not asked: its piece, and its other places when it is not fixed or booked (the
 * skill's step 5). From the item and its booking alone, nothing stored, so one where she found none still lacks it (a known limitation). One answer for
 * her write's result, the Itinerary's marks and Prepare this day's line, each asking of the item as stored. @param {unknown} it @param {any} booking the
 * booking it links (null for none; her write asks only items that link none)
 * @returns {{ piece: boolean, others: boolean } | null}
 */
export function lacks(it, booking) {
  if (!prepares(it, booking)) return null;
  const x = /** @type {Record<string, any>} */ (it);
  const piece = !pieceOf(x);
  const others = !x.fixed && !x.booking && !alternativesOf(x).length;
  return piece || others ? { piece, others } : null;
}

/**
 * Whether a day counts as prepared for its gaps (U312): one of its own plan items carries a piece or other places, so someone has been through it and what
 * is still missing is worth naming. Only the plan items' own rows count (from "item"): the end row a stop draws on a later day, and a booking's rows, do
 * not make that day prepared. One gate for the Itinerary's marks and Prepare this day's line; on a day nobody prepared, every row would be a gap.
 * It is not stopNumbers' gate: that numbers the stops of a day with a piece, and other places alone number none. @param {PlanRow[]} rows a day's rows, as drawn
 */
export function gapsShown(rows) {
  return rows.some((r) => r.from === 'item' && (pieceOf(r.item) || alternativesOf(r.item).length));
}

/** A name as her tool matches it: case and runs of spaces don't count. @param {unknown} s */
const nameKey = (s) => (typeof s === 'string' ? s.replace(/\s+/gu, ' ').trim().toLowerCase() : '');

/**
 * Which other places a name means (her swap_place): the index of every one whose title or place's name is it, case and runs of spaces aside. None, one,
 * or more than one, which she is told apart by their places. @param {{ at: number, entry: Record<string, any> }[]} list alternativesOf's @param {string} to
 * @returns {number[]}
 */
export function findAlternative(list, to) {
  const k = nameKey(to);
  return k ? list.filter(({ entry }) => nameKey(entry.title) === k || nameKey(record(entry.place)?.name) === k).map((x) => x.at) : [];
}

/**
 * A plan item with the other place at index k swapped in (part 3, §3.1): each of PLACE_FIELDS becomes that place's, whole, or goes where it has none;
 * the item's own go into the list at k, where the chosen one was. Only those named fields change places: the item's others (its id, kind, fixed,
 * priority, start, end, booking, and any annai doesn't know) stay on the item, and the entry's others stay at k. So swapping twice at k gives back the
 * same values: the swap is its own Undo. Pure: not a merge patch, which would leave the old place's address on the new one. The entry at k must be an
 * object (alternativesOf's). @param {Record<string, any>} item @param {number} k @returns {Record<string, any>}
 */
export function swapped(item, k) {
  const list = /** @type {any[]} */ (item.alternatives);
  const chosen = list[k];
  /** @type {Record<string, any>} */
  const out = { ...item };
  /** @type {Record<string, any>} */
  const own = {};
  for (const f of PLACE_FIELDS) {
    if (Object.hasOwn(item, f)) own[f] = item[f];
    if (Object.hasOwn(chosen, f)) out[f] = chosen[f];
    else delete out[f];
  }
  const rest = Object.fromEntries(Object.entries(chosen).filter(([f]) => !PLACE_FIELDS.includes(f)));
  // The list last, so the file reads as the item, then its other places.
  const { alternatives: _, ...fields } = out;
  return { ...fields, alternatives: list.map((a, i) => (i === k ? { ...own, ...rest } : a)) };
}

/** What was found for a plan item's place: her why, its dated hours, the piece for arriving there, the other places picked near it. */
export const FOUND_FIELDS = Object.freeze(['why', 'hours', 'piece', 'alternatives']);

/**
 * A plan item's stored place, when the item as a write leaves it has another place (another name, as nameKey reads it) or none; else null.
 * @param {unknown} before @param {unknown} next @returns {Record<string, any> | null}
 */
export function oldPlace(before, next) {
  const old = record(record(before)?.place);
  const now = record(next);
  const place = record(now?.place);
  return now && old && !(place && nameKey(place.name) === nameKey(old.name)) ? old : null;
}

/**
 * The name of the place a plan item's booking is at, when the item's own place has another (a switch or a change of the item's place leaves the booking
 * at the first); '' when they are the same, either has none, or the booking's title says it. Compared as nameKey reads them, so one place written two ways
 * is named as well, as the booking writes it. Not of a ride or a car, which can end at another place than its booking's. @param {any} item @param {any} booking
 */
export function bookedAt(item, booking) {
  const kind = kindOf(item, booking);
  const at = nameKey(record(item.place)?.name) && kind !== 'car' && !CARRIERS.has(kind) ? nameKey(oldPlace(booking, item)?.name) : '';
  return at && !nameKey(booking.title).includes(at) ? booking.place.name.trim() : '';
}

/**
 * A plan item as her patch leaves it (next: merged; changes: the patch, which says what it gives): when its place becomes another or goes (oldPlace),
 * what was found is what the patch itself gives, and the place is as the patch gave it. A whole write is stored as written. Why: docs/lessons-full.md,
 * 2026-12-08. Pure: next itself when nothing goes. @param {unknown} before @param {unknown} next @param {Record<string, any>} changes
 */
export function withNewPlace(before, next, changes) {
  if (!oldPlace(before, next)) return next;
  const now = /** @type {Record<string, any>} */ (next);
  // An append gives its own entries only; a partial hours is then the format check's.
  const given = mergePatch({}, Object.fromEntries(Object.entries(changes).filter(([k]) => FOUND_FIELDS.includes(k.replace(/\+$/u, '')))), { append: true });
  /** @type {Record<string, any>} */
  const out = { ...now };
  for (const f of FOUND_FIELDS) {
    if (Object.hasOwn(given, f)) out[f] = given[f];
    else delete out[f];
  }
  if (record(now.place)) out.place = mergePatch({}, changes.place);
  return eq(out, now) ? next : out;
}

/**
 * Why a swap wasn't made (part 3, §3.1); nothing was written. `not-among`: the other place named isn't in the item's list (the tap's entry changed or
 * went since the screen was drawn, or her name is none of them); `ambiguous`: her name is more than one. others: the places the answer names, by
 * title and place name (all of the list for not-among; those that match for ambiguous).
 */
export class SwapRefused extends Error {
  /** @param {'not-among' | 'ambiguous'} code @param {{ title: string, place: string }[]} others */
  constructor(code, others) {
    super(code);
    this.name = 'SwapRefused';
    this.code = code;
    this.others = others;
  }
}

/**
 * Swaps one of a plan item's other places in, by the traveller's tap or Shiori's tool (one function for both): in the file's lock, what is stored is
 * read, the entry found, and the swapped item written whole with opts (its author; her hand-over), through the format check as any write. pick: the tap
 * names the entry as the screen drew it, by its content (the first of that value in the list, wherever it now is), and is refused when none is;
 * her tool names a title or a place's name, refused when none or two match. A refusal writes nothing (SwapRefused).
 * @param {import('./workspace.js').Workspace} ws @param {string} scope @param {string} path the item's, in the scope ("/plan/lunch.json")
 * @param {{ entry: Record<string, any> } | { to: string }} pick @param {import('./workspace.js').WriteOptions} opts
 * @returns {Promise<{ before: Record<string, any>, after: Record<string, any> }>} the item as it was and as written
 */
export async function swapPlace(ws, scope, path, pick, opts) {
  /** @type {Record<string, any>} */
  let before = {};
  const after = await ws.update(scope, path, (item) => {
    const list = alternativesOf(item);
    const names = (/** @type {typeof list} */ xs) => xs.map(({ entry }) => ({ title: String(entry.title), place: String(record(entry.place)?.name ?? '') }));
    let k;
    if ('to' in pick) {
      const found = findAlternative(list, pick.to);
      if (found.length !== 1) throw new SwapRefused(found.length ? 'ambiguous' : 'not-among', names(found.length ? list.filter((x) => found.includes(x.at)) : list));
      [k] = found;
    } else {
      // By what it holds: the first entry of the same value (key order aside) anywhere in the list, so a list reordered or added to since the screen
      // was drawn still swaps the place they tapped; refused only when none reads the same, and then the refusal is true.
      const found = list.find((x) => eq(x.entry, pick.entry));
      if (!found) throw new SwapRefused('not-among', names(list));
      k = found.at;
    }
    before = item;
    return swapped(item, k);
  }, opts);
  return { before, after };
}
/**
 * The kinds that carry the traveller, so one ends somewhere else than it starts, whatever the day: the Plan and Kokoro's view draw a booking
 * of one, and an item of one that spans days, as its departure at its place and an "Arrive" with no place (planRows), Driving's strip
 * drops its place once it leaves (routeStrip), and the reminders count what comes after it from nothing and wait for a fixed one. A booking of one of them is too, with no item linked
 * (bookings.js reads a time of one in the place it leaves or arrives, never in the trip's only zone); one of "other" written before
 * booking-next, when a booking had no kind for a ride, takes it from a ride item linked to it (planRows).
 */
export const CARRIERS = new Set(['flight', 'rail', 'ferry', 'bus', 'coach']);
/** A Plan row's kind: a set's is planRows'. @param {PlanRow} r */
export const kindOfRow = (r) => r.set?.kind ?? kindOf(r.item, r.booking);
/** Whether a Plan row is of what carries the traveller: one with a place is its departure. @param {PlanRow} r */
export const carries = (r) => CARRIERS.has(kindOfRow(r));
/**
 * A row's name in the screens' language: a set's start and end say what they are: a stay's Check in and Check out, a car's Pick up and Return, the
 * Arrive of a flight, a train or a ride (CARRIERS), anything else's Ends; and a cancelled booking's line that it is. @param {string} name its title @param {RowSet} [set]
 */
export function partName(name, set) {
  const { kind = '', part } = set ?? {};
  if (part === 'end') return kind === 'lodging' ? t`Check out · ${name}` : kind === 'car' ? t`Return · ${name}` : CARRIERS.has(kind) ? t`Arrive · ${name}` : t`Ends · ${name}`;
  if (part === 'start') return kind === 'lodging' ? t`Check in · ${name}` : kind === 'car' ? t`Pick up · ${name}` : name;
  return part === 'off' ? t`Cancelled · ${name}` : name;
}
/** partName for a model, in English. @param {unknown} name @param {RowSet} [set] */
export function partWords(name, set) {
  const { kind = '', part } = set ?? {};
  /* en */ const word = part === 'end' ? (kind === 'lodging' ? 'Check out' : kind === 'car' ? 'Return' : CARRIERS.has(kind) ? 'Arrive' : 'Ends')
    : part === 'start' ? (kind === 'lodging' ? 'Check in' : kind === 'car' ? 'Pick up' : '') : '';
  return `${word && `${word} · `}${name ?? ''}`;
}
/** A row's name for a model. @param {PlanRow} r */
export const rowWords = (r) => partWords(r.item.title, r.set);
/**
 * The rides a booking had no kind for before booking-next, so a booking of "other" takes one from a ride item linked to it. Kept for the
 * bookings already stored that way: Shiori writes a ride's own kind now, and nothing rewrites an old record (lessons.md, 2026-11-14:
 * when a mode goes, keep only what old data needs).
 */
const RIDES = new Set(['ferry', 'bus', 'coach']);
/** Whether two kind words are one ride's: the same, or a ferry's, a bus's and a coach's, which are one another's words. @param {string} a @param {string} b */
const sameRide = (a, b) => a === b || (RIDES.has(a) && RIDES.has(b));
/**
 * Whether a plan item is the booked flight, train or ride itself at that instant, not something beside it (a bag drop, a taxi): its kind, or its
 * booking's when it says none. The reminders want a fixed one too.
 * @param {any} it @param {any} booking the item's @param {string} kind the ride's @param {number | null} at the item's start @param {number | null} booked the ride's
 */
export const isRide = (it, booking, kind, at, booked) => at === booked && sameRide(kindOf(it, booking), kind);
/** The kinds with a day, a place and an end of their own: a plan item of one on a booking of another is not that booking's (anotherThing). */
const THINGS = new Set(['flight', 'rail', 'car', 'lodging']);
/**
 * Whether a plan item is another thing than the booking it links: both are in THINGS and not the same (a car rental on a flight's
 * booking). It draws its own set, keeps its own end, stands for none of the booking's rows, and carries none of the booking's marks: the
 * Plan's rows (planRows) and the reminders' wakes (planWatches) both ask here. Any other word for the booking (a ferry on an "other"
 * booking, a "meal" on its restaurant's) is the booking's thing. Whatever still stands on a cancelled booking (standing) is another thing too:
 * a new flight written over the old item isn't named by the old one. @param {any} it @param {any} booking
 */
export const anotherThing = (it, booking) => cancelled(booking) || otherKind(it, booking);
/** @param {any} it @param {any} booking */
const otherKind = (it, booking) => {
  const [a, b] = [kindOf(it, booking), kindOf(null, booking)];
  return a !== b && THINGS.has(a) && THINGS.has(b);
};
/**
 * The plan items left once what is cancelled is off: one answer for the Itinerary's rows, the reminders, the recap, the saved calendar and Delete. An item
 * goes when it links the cancelled booking, or is its flight, train or ride at the very minute with the link gone (a model took it off), unless it is
 * another kind of thing (a hotel on the flight's booking) or has another time (a new flight or a new table written over the old item; a time within a
 * stay or a rental is its own, as a check-out or a return is). What comes before a ride without being one goes with it (a bag drop). A later ride on the
 * same booking stays, as any later item does; a booking that holds two isn't marked while the first has its item (twoRides). The Itinerary draws a line
 * for each that goes.
 * @template {{ item: any }} T @param {T[]} items @param {Map<string, any>} bookings by path @param {{ fallbackTz: string }} o @returns {T[]}
 */
export function standing(items, bookings, { fallbackTz }) {
  const at = (/** @type {any} */ t) => momentOf(t, fallbackTz);
  const rides = [...bookings.values()].filter((b) => cancelled(b) && CARRIERS.has(kindOf(null, b)));
  return items.filter(({ item: it }) => {
    const start = at(it?.start);
    const b = bookings.get(bookingRef(it?.booking) ?? '') ?? rides.find((x) => isRide(it, null, kindOf(null, x), start, at(x.start)));
    if (!cancelled(b) || otherKind(it, b)) return true;
    const kind = kindOf(null, b);
    // A time that isn't by the cancelled one's is another's: later (than its end, for a stay or a car that has one), or where the booking has none.
    const until = (kind === 'lodging' || kind === 'car') && at(b.end) || at(b.start);
    if (!Number.isNaN(start) && !(start <= until)) return true;
    const early = start < at(b.start);
    if (!CARRIERS.has(kind)) return early;
    // Of a ride: what is no ride goes. Another ride's word (a replacement bus) and an earlier one stay.
    const own = kindOf(it, b);
    return CARRIERS.has(own) && (own !== kind || early);
  });
}
/**
 * The rides that keep a new mark from being taken: where an item of a ride booking is at its start and another is later (the way back, a second leg), the
 * mark would silence the first while only one of them may be off. Those items, the ones at its start first, or []. At its start one with no kind word of
 * its own is the ride, as for standing; a later one says it is one (the booking's, or for a ferry, a bus or a coach any of the three): a taxi with no
 * word after the flight is none.
 * @template {{ item: any }} T @param {T[]} items those that link the booking @param {any} booking @param {{ fallbackTz: string }} o @returns {T[]}
 */
export function twoRides(items, booking, { fallbackTz }) {
  const kind = kindOf(null, booking);
  const after = (/** @type {T} */ x) => momentOf(x.item.start, fallbackTz) - momentOf(booking.start, fallbackTz);
  const first = items.filter((x) => after(x) === 0 && kindOf(x.item, booking) === kind);
  const later = items.filter((x) => after(x) > 0 && sameRide(kindWord(x.item.kind) ?? '', kind));
  return CARRIERS.has(kind) && first.length && later.length ? [...first, ...later] : [];
}
/**
 * The plan items that fall silent with this booking alone: those standing leaves out, but for one that links another booking of the trip (a link that
 * leads to none counts as no link). The mark's result and Delete both ask here.
 * @template {{ item: any }} T @param {T[]} items the trip's @param {string} path the booking's @param {any} booking @param {string[]} paths the trip's bookings'
 * @param {{ fallbackTz: string }} o @returns {T[]}
 */
export function offWith(items, path, booking, paths, o) {
  const kept = new Set(standing(items, new Map([[path, booking]]), o));
  return items.filter((x) => !kept.has(x) && !paths.some((p) => p !== path && p === bookingRef(x.item?.booking)));
}
/**
 * Whether a plan item's place is at an airport: a flight's own, and that of what stands on a flight's booking (a bag drop, a lounge, breakfast there, the flight
 * back's too). A stay, a car or a ride annai knows by its kind has a place of its own: a hotel, a desk, a stop. Told by the link alone, as no flight with a bag drop
 * had a position of its own to compare with in the kept runs, and only stays, cars and rides stood on a flight's booking after it left (2026-12-27).
 * @param {any} it @param {any} booking
 */
export const atAirport = (it, booking) => {
  const kind = kindOf(it, booking);
  return kind === 'flight' || (kindOf(null, booking) === 'flight' && !CARRIERS.has(kind) && !otherKind(it, booking));
};

/** A car kept this long is a rental, its place its desk: the longest taxi or shuttle in kept runs takes 40 min. A longer private transfer reads as a rental, as on main. */
const RENTAL_MS = 4 * 3_600_000;

/**
 * One row's times and where it stands: the start in its own zone (else the fallback's, with a note), the end in its own.
 * @param {Record<string, any>} item @param {string} fallbackTz
 */
function timesOf(item, fallbackTz) {
  const own = record(item.start)?.tz;
  const tz = validZone(own) ? own : fallbackTz;
  const at = instantAt(record(item.start)?.at, tz);
  const timed = Number.isFinite(at);
  const endTz = validZone(record(item.end)?.tz) ? item.end.tz : tz;
  const allDay = item.kind === 'all-day';
  const endAt = instantAt(record(item.end)?.at, endTz);
  const ends = timed && !allDay && Number.isFinite(endAt);
  const day = timed ? dayIn(at, tz) : null;
  return {
    at: timed ? at : null,
    day,
    tz,
    time: timed && !allDay ? timeIn(at, tz) ?? '' : '',
    end: ends ? timeIn(endAt, endTz) ?? '' : '',
    endDays: ends && day ? daysApart(day, dayIn(endAt, endTz) ?? day) : 0,
    // Another zone with the same clock (New York and Toronto) needs no name.
    endZone: ends && offsetMinutes(endAt, endTz) !== offsetMinutes(endAt, tz) ? zone(endAt, endTz) : '',
    note: timed && !validZone(own) ? t`Its time zone "${String(own ?? '')}" isn't one annai knows; shown in ${fallbackTz}.` : '',
  };
}

/**
 * A good start and end: each in its own zone annai knows, the end after the start, not all day. How many days apart they fall, each
 * on its own clock, and the days strictly between (at most NIGHTS_MAX); null when either is missing or odd. @param {Record<string, any>} x
 */
function spanOf(x) {
  const s = record(x.start);
  const e = record(x.end);
  if (x.kind === 'all-day' || !s || !e || !validZone(s.tz) || !validZone(e.tz)) return null;
  const from = instantAt(s.at, s.tz);
  const to = instantAt(e.at, e.tz);
  const first = Number.isFinite(from) ? dayIn(from, s.tz) : null;
  const last = Number.isFinite(to) ? dayIn(to, e.tz) : null;
  if (!first || !last || !(to > from)) return null;
  const apart = daysApart(first, last);
  /** @type {string[]} */
  const between = [];
  for (let k = 1; k < apart && between.length < NIGHTS_MAX; k++) between.push(new Date(Date.parse(`${first}T00:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10));
  return { apart, between, ms: to - from };
}

/** @param {Record<string, any>} x an item or a booking */
const isRental = (x) => (spanOf(x)?.ms ?? 0) >= RENTAL_MS;

/**
 * A good span that ends on a later day: a set; a carrier booking's also the same day (`sameDay`), never a plan item's, so an item is the
 * row it was. One that ends on an earlier local day (an eastbound flight over the date line) stays one row, and so does a taxi
 * over midnight (isRental). @param {Record<string, any>} x @param {string} kind kindOf's @param {boolean} [sameDay]
 */
const setOf = (x, kind, sameDay = false) => {
  const s = spanOf(x);
  return s && (s.apart > 0 ? kind !== 'car' || isRental(x) : sameDay && s.apart === 0) ? s : null;
};

/**
 * Whether a ride can come for them: a taxi, a shuttle, a bus. Its place may be where it goes (39 of 42 in the real runs of 2026-12-23) or leaves
 * from, so no reminder tells them to leave or that they are late. A rental's is its desk. A coach is scheduled, as a train.
 * @param {any} it @param {any} booking
 */
export const comesForThem = (it, booking) => {
  const kind = kindOf(it, booking);
  return kind === 'bus' || (kind === 'car' && !isRental(it) && !(kindOf(null, booking) === kind && isRental(booking)));
};

/** The item without its end: a set's start row. @param {Record<string, any>} x */
const withoutEnd = (x) => {
  const { end: _, ...rest } = x;
  return rest;
};
/** A ride longer than this from start to end isn't under way (chief's C1203; the reminders too since W2): the longest scheduled flights take about 19 hours (New
 * York to Singapore), so longer is a round trip written as one item, which took the strip's distances and every "Leave soon" away all week. A train of several days too. */
export const RIDE_MAX_MS = 24 * 3_600_000;
/** A row's `until`, for an item or a booking whose end isn't on its row. @param {Record<string, any>} x @param {string} kind kindOf's */
const untilOf = (x, kind) => (kind === 'lodging' || kind === 'car' || (CARRIERS.has(kind) && (spanOf(x)?.ms ?? 0) > RIDE_MAX_MS) ? undefined : x.end);

/**
 * @param {PlanFile[]} items @param {BookingFile[]} bookings
 * @param {{ fallbackTz: string }} o the zone for a time whose own zone annai doesn't know
 * @returns {PlanRow[]}
 */
export function planRows(items, bookings, { fallbackTz }) {
  const byPath = new Map(bookings.filter((b) => record(b.booking)).map((b) => [b.path, b.booking]));
  const stand = standing(items, byPath, { fallbackTz });
  const own = stand.filter((x) => record(x.item)).map((x) => {
    const ref = bookingRef(x.item.booking);
    return { ...x, ref, other: anotherThing(x.item, ref ? byPath.get(ref) : null) };
  });
  /** @type {Map<string, { path: string, item: Record<string, any>, at: number | null }[]>} the plan items that stand for each booking, with their instants */
  const linked = new Map();
  for (const x of own) {
    if (x.ref && byPath.has(x.ref) && !x.other) linked.set(x.ref, [...(linked.get(x.ref) ?? []), { path: x.path, item: x.item, at: timesOf(x.item, fallbackTz).at }]);
  }
  // One set per thing. A booking with a good start and end draws its own; one without has the earliest item standing for it that runs
  // over several days draw it, and adds no rows of its own but a ride's departure. An item that is another thing than its booking draws its own set (below).
  /** @type {Map<string, string>} booking path → the plan item that draws its set */
  const drawer = new Map();
  for (const [path, b] of byPath) {
    if (spanOf(b)) continue;
    const by = own.filter((x) => x.ref === path && !x.other && setOf(x.item, kindOf(x.item, b)))
      .sort((p, q) => instantAt(p.item.start.at, p.item.start.tz) - instantAt(q.item.start.at, q.item.start.tz))[0];
    if (by) drawer.set(path, by.path);
  }
  /**
   * Whether a plan item standing for the booking stands for this row. A flight, a train or a ride always shows when it leaves and arrives: only the
   * ride itself at that very moment (isRide) stands for one (a bag drop, a taxi or a second leg hid them). For the rest, an item on the
   * row's day, in the row's own zone. Each item stands for one row; a row with no day is stood for by any.
   * @param {string} path the booking @param {PlanRow} r @param {string} [not] the item drawing the set, which stands for none
   */
  const standsFor = (path, r, not) => {
    const on = linked.get(path);
    if (!on) return false;
    if (!r.day) return true;
    const tz = validZone(r.item.start?.tz) ? r.item.start.tz : fallbackTz;
    const k = on.findIndex((x) => x.path !== not && x.at !== null && (carries(r) ? isRide(x.item, byPath.get(path), kindOfRow(r), x.at, r.at) : dayIn(x.at, tz) === r.day));
    if (k >= 0) on.splice(k, 1);
    return k >= 0;
  };
  /** @type {PlanRow[]} */
  const out = [];
  /**
   * A set's end row and its quiet lines. @param {Pick<PlanRow, 'path' | 'bookingPath' | 'booking' | 'checkFields' | 'missing'>} base
   * @param {Record<string, any>} view the start's view @param {Record<string, any>} endAt the end's time @param {string} kind
   * @param {{ apart: number, between: string[] } | null} span
   * @param {(end: PlanRow) => boolean} [stands] whether a plan item stands for the end row, which then isn't drawn; none for another thing's set
   */
  const rest = (base, view, endAt, kind, span, stands) => {
    // The end isn't where the start is for a flight, a train or a ride, nor for a car dropped somewhere else (named, when fields says where):
    // a drop-off that names the booking's own place (dropsAtPlace) is the place, with its position, and a blank one (`there`) says nothing.
    const drop = record(base.booking?.fields)?.dropoff;
    const dropped = typeof drop === 'string' && drop.trim() ? { name: drop } : record(drop)?.name ? record(drop) : undefined;
    const place = CARRIERS.has(kind) ? undefined : kind === 'car' && there(drop) && !dropsAtPlace(base.booking) ? dropped : view.place;
    const item = { ...view, start: endAt, place }; // as fixed as its start's view: a plan item's own, or null where nobody said
    /** @type {PlanRow} */
    const end = { ...base, item, from: 'end', ...timesOf(item, fallbackTz), set: { kind, part: 'end' }, line: null };
    // An end in another zone than the start's names it (an Arrive at 07:30 ET after a departure in PT).
    const [from, to] = [view.start?.tz, endAt?.tz].map((z) => (validZone(z) ? z : fallbackTz));
    if (end.at !== null && offsetMinutes(end.at, to) !== offsetMinutes(end.at, from)) end.endZone = zone(end.at, to);
    if (end.day && !stands?.(end)) out.push(end);
    const title = view.title;
    span?.between.forEach((day, k) => out.push({
      ...base, item: { title, kind: view.kind, fixed: view.fixed, place: view.place }, from: 'line', at: null, day, tz: fallbackTz, time: '', end: '', endDays: 0, endZone: '',
      set: { kind, part: 'line' }, line: { n: k + 2, of: kind === 'lodging' ? span.apart : span.apart + 1 }, checkFields: [], missing: false, note: '',
    }));
  };
  for (const { path, item, ref, other } of own) {
    const booking = ref ? byPath.get(ref) ?? null : null;
    const kind = kindOf(item, booking); // as the reminders read it: a car on a flight's booking is a car's set
    const span = setOf(item, kind);
    // An item that is another thing than its booking is not that booking's: its rows carry no booking, so a tap opens the item and no chip
    // counts the booking's facts. Its link stays in the file, and `missing` still reads it.
    const held = other ? null : booking;
    const base = {
      path, bookingPath: other ? null : ref, booking: held, checkFields: checkOf(held).fields,
      missing: item.booking !== undefined && item.booking !== '' && !booking,
    };
    const draws = span && (!booking || other || (ref && drawer.get(ref) === path));
    // Its end is its own row, or its booking's; an item that is neither keeps its end (a second one for a booking with no times).
    const view = draws || (span && booking && spanOf(booking)) ? withoutEnd(item) : item;
    const times = timesOf(view, fallbackTz);
    // What her list is told it is on till, where the row's item has no end: its own, taken off it, or its booking's where it starts with it (a concert written with its
    // start alone), by the booking's kind: a car's pick-up written `other` isn't on till its return. Not on the row, which the screens read: a pass booked 09:00 to 18:00
    // lent its end to a 09:00 stop and held the Next line and Directions all day.
    const whole = view !== item ? item : held && momentOf(held.start, fallbackTz) === times.at ? held : null;
    out.push({ ...base, item: view, from: 'item', ...times, set: draws ? { kind, part: 'start' } : null, line: null, until: whole ? untilOf(whole, whole === held ? kindOf(null, held) : kind) : undefined });
    if (draws) rest(base, view, item.end, kind, span, ref && booking && !other ? (end) => standsFor(ref, end, path) : undefined);
  }
  // What is off, each on its day or under "Not on a day": a quiet line, which opens the cancelled booking it links, with its code, else the item.
  // No time and no place, so nothing counts it as a stop.
  const off = (/** @type {string} */ path, /** @type {string | null} */ ref, /** @type {any} */ title, /** @type {any} */ start) => out.push({
    path, bookingPath: byPath.has(ref ?? '') ? ref : null, booking: byPath.get(ref ?? '') ?? null, item: { title, kind: 'booking', fixed: null }, from: 'line', ...timesOf({ start }, fallbackTz), at: null, time: '', note: '',
    set: { kind: '', part: 'off' }, line: null, checkFields: [], missing: false,
  });
  const gone = items.filter((x) => record(x.item) && !stand.includes(x));
  for (const { path, item } of gone) off(path, bookingRef(item.booking), item.title, item.start);
  for (const [path, b] of byPath) {
    if (cancelled(b)) {
      // The booking's own line, where no item's line opens it at its start.
      if (!gone.some((x) => bookingRef(x.item.booking) === path && momentOf(x.item.start, fallbackTz) === momentOf(b.start, fallbackTz))) off(path, path, bookingTitle(b), b.start);
      continue;
    }
    const marks = checkOf(b);
    const place = record(b.place) ? b.place : undefined;
    // A booking of kind "other" (written before booking-next, when the format had no kind for a ferry, a bus or a coach) is the ride a plan
    // item linked to it says it is, so its end is an Arrive with no place (CARRIERS); with no such item, or a flight or train item on it (a
    // package), it is the booking's own kind (a flight, a train and a ride have their own booking kinds).
    const ride = kindOf(null, b) === 'other' ? own.find((x) => x.ref === path && RIDES.has(kindOf(x.item, b))) : undefined;
    const kind = kindOf(ride?.item, b);
    // Untitled, it is named by its kind: the ride an item says it is, as a ride booking's own kind (not "Booking").
    const title = bookingTitle(b, ride ? kind : b.kind);
    // A stay is always its check-in and its check-out (as before); anything else that ends on a later day, its start and its end, and a
    // booked flight, train or ride whatever the day.
    const split = kind === 'lodging' || setOf(b, kind, CARRIERS.has(kind));
    const base = { path, bookingPath: path, booking: b, checkFields: marks.fields, missing: false };
    // A booking says nothing of what can move (null: nobody said): a plan item Shiori stored as fixed does (the user's answer, 2026-11-15).
    // A row that stays one is a booking's ('booking'), but of a ride an item says it is, the ride's own kind: Driving's strip reads it (carries).
    const view = { title, kind: !split && ride ? kind : 'booking', fixed: null, start: b.start, ...(split ? {} : { end: b.end }), place };
    /** @type {PlanRow} */
    const start = { ...base, item: view, from: 'booking', ...timesOf(view, fallbackTz), set: split ? { kind, part: 'start' } : null, line: null, until: split ? untilOf(b, kind) : undefined };
    if (missingOf(b).includes('start')) start.note = t`Its date or time is missing.`; // why it is "Not on a day"
    if (drawer.has(path) && !carries(start)) continue;
    if (!standsFor(path, start)) out.push(start);
    if (!split) continue;
    // The end is a plan item's when one standing for the booking ends where it does (a same-day one keeps its end on its own row): as fixed
    // as that item, true or false. With none, nobody said.
    const said = own.find((x) => x.ref === path && !x.other && momentOf(x.item.end, fallbackTz) === momentOf(b.end, fallbackTz));
    rest(base, { ...view, fixed: said ? said.item.fixed : null }, b.end, kind, spanOf(b), (end) => standsFor(path, end));
  }
  return out;
}

/** Days from one "YYYY-MM-DD" to another. @param {string} from @param {string} to */
function daysApart(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Every date from start to end, at most 60; just start when there is no good end. @param {unknown} start @param {unknown} end */
function tripDays(start, end) {
  const date = (/** @type {unknown} */ d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T00:00:00Z`) : NaN);
  const s = date(start);
  if (!Number.isFinite(s)) return [];
  const e = Number.isFinite(date(end)) && date(end) >= s ? date(end) : s;
  /** @type {string[]} */
  const out = [];
  for (let t = s; t <= e && out.length < 60; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** The order of rows with the same time: by title, as the language sorts words. One tie-break for the Itinerary, its numbers, Driving's strip and Directions. @param {PlanRow} a @param {PlanRow} b */
export const byTitle = (a, b) => sortWords(String(a.item.title ?? ''), String(b.item.title ?? ''));

/** Whether a row has a moment to come and to pass: timed, and not all day. @param {PlanRow} r */
export const isTimed = (r) => r.at !== null && r.item.kind !== 'all-day';
/**
 * The timed rows (isTimed), soonest first: the one list that what is next is read from, by the Next line, home's card and
 * Driving (now.js upcoming) and by annai's own lines (plan-watches.js). @param {PlanRow[]} rows
 */
export const timedRows = (rows) => rows.filter(isTimed).sort((a, b) => /** @type {number} */ (a.at) - /** @type {number} */ (b.at) || byTitle(a, b));

/**
 * Rows by day: every day of the trip (even empty), then any other day with something on it, in order; each day's quiet lines first, then
 * its rows by time (and by title for the same time). Plan items without a time are apart (untimed), and so are bookings without one ("Not on a day", notOnDay).
 * @param {PlanRow[]} rows @param {{ start?: unknown, end?: unknown }} trip
 * @returns {{ days: { key: string, rows: PlanRow[] }[], untimed: PlanRow[], notOnDay: PlanRow[] }}
 */
export function planDays(rows, trip) {
  const keys = new Set(tripDays(trip.start, trip.end));
  for (const r of rows) if (r.day) keys.add(r.day);
  return {
    days: [...keys].sort().map((key) => ({ key, rows: rows.filter((r) => r.day === key).sort((a, b) => Number(b.from === 'line') - Number(a.from === 'line') || (a.at ?? 0) - (b.at ?? 0) || byTitle(a, b)) })),
    untimed: rows.filter((r) => !r.day && r.from === 'item').sort(byTitle),
    notOnDay: rows.filter((r) => !r.day && r.from !== 'item').sort(byTitle),
  };
}

/** Straight-line km between two stops with places, or null (no places, the same place, or a flight apart). @param {PlanRow} a @param {PlanRow} b */
export function legKm(a, b) {
  const p = a.item.place;
  const q = b.item.place;
  if (![p?.lat, p?.lng, q?.lat, q?.lng].every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  const r = (/** @type {number} */ d) => (d * Math.PI) / 180;
  const x = Math.sin(r(q.lat - p.lat) / 2) ** 2 + Math.cos(r(p.lat)) * Math.cos(r(q.lat)) * Math.sin(r(q.lng - p.lng) / 2) ** 2;
  const km = 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  return km >= 0.05 && km <= LEG_MAX_KM ? km : null;
}

/**
 * What Undo does for a file whose last changes are Shiori's (spec §11.5): brings back the version from before what she wrote in a row for the last
 * thing that asked her (asks), or, when that began by adding it, removes it. Null when the user changed it last, or her last change was a delete.
 * A write belongs to the newest asking entry before it, never to a turn: one request can be two turns' (both halves) and one turn two requests'
 * (a question of hers left open). A heard line counts from when its words began, too, as a live session's words may be written after her call has
 * written. Writes before any asking entry are one request's.
 * @param {{ seq: number, ts: number, actor: string, type: string, old: string | null, was?: { old?: string } }[]} history oldest first
 * @param {{ seq: number, data?: any }[]} [asked] the log's asking entries (asks), oldest first
 * @returns {{ restore: string } | { remove: true } | null}
 */
export function beforeShiori(history, asked = []) {
  const request = (/** @type {{ seq: number, ts: number }} */ e) => asked.findLast((a) => a.seq < e.seq || a.data?.at < e.ts)?.seq;
  let k = history.length;
  while (k > 0 && history[k - 1].actor === 'shiori' && history[k - 1].type === 'file.write' && request(history[k - 1]) === request(history[history.length - 1])) k--;
  if (k === history.length) return null;
  const first = history[k];
  if (first.old) return { restore: first.old };
  // A version from before hers that an import didn't carry (spec §12.3): she didn't add the item, and it can't come back.
  return first.was?.old ? null : { remove: true };
}

/**
 * What Undo does for each plan file Shiori changed last, from two reads of the log, its writes and what asked her (B7: not one for
 * each item). @param {import('./workspace.js').Workspace} ws @param {string} scope
 * @param {{ path: string, author: string }[]} files the plan's files, with who wrote each last
 * @returns {Promise<Map<string, { restore: string } | { remove: true }>>}
 */
export async function shioriUndos(ws, scope, files) {
  /** @type {Map<string, { restore: string } | { remove: true }>} */
  const out = new Map();
  const hers = files.filter((f) => f.author === 'shiori');
  if (!hers.length) return out;
  const all = await ws.histories(scope);
  const own = await ws.store.tx(['events'], 'readonly', (t) => fileEnd(t, scope)); // what came in someone else's file isn't hers to undo here
  const lines = await ws.store.tx(['events'], 'readonly', (t) => t.listEvents(scope, { types: ['msg.user', 'heard', 'wake'] })); // read after the writes, so none lacks what asked for it
  const asked = lines.filter(asks);
  for (const f of hers) {
    const u = beforeShiori((all.get(f.path) ?? []).filter((v) => v.seq > own), asked);
    if (u) out.set(f.path, u);
  }
  return out;
}

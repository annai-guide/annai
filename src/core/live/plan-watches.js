import { quote } from '../agent/blocks.js';
import { meters, travelMinutes, modeFor, kmText, TRAVEL } from './geo.js';
import { timeIn, validZone, instantAt, dayIn, dueWords, isoInZone } from '../time.js';
import { bookingRef, fixedWords, timeUnsure, LEG_MAX_KM, RIDE_MAX_MS, kindOf, kindOfRow, kindWord, anotherThing, atAirport, comesForThem, isRide, bookingTitle, CARRIERS, isSpot, pieceSaid, pieceMoment, planRows, timedRows, partName, partWords, PLAN_FILE, BOOKING_FILE } from '../plan.js';
import { cancelled } from '../bookings.js';
import { t } from '../l10n.js';
import { sentences, num, list, when as clockAt, dayClock } from '../intl.js';
import { plainWords } from '../markdown.js';
import { notJSON } from '../workspace.js';

/**
 * The plan's own watches (spec §11.3): leave in X minutes, arrived, running late, coming up, an item's end; and off plan (§11.5). Worked out from
 * the plan (and a booked ride's booking with no item) whenever it changes and never stored; the log's trigger.fired entries say which have fired. fallback is annai's English for Shiori; say
 * is the data the user's words are made from where they are shown (planWords).
 * @typedef {import('./watches.js').Watch} Watch
 * @typedef {import('./triggers.js').Moment} Moment
 * @typedef {import('./triggers.js').Firing} Firing
 * @typedef {{ name: string, lat: number, lng: number }} Place
 * @typedef {{ title: string, at: number, tz: string, flight?: string, place?: string }} What  an item in a few words: a flight by its name
 * @typedef {{ title: string, set?: import('../plan.js').RowSet, at: number, tz: string, by: number, fixed: unknown, stay: boolean, ride: boolean, unsure: boolean, place: Place | null, radius: number }} Stop
 *   what comes next, for linger and an end: a timed row of the Itinerary but a spot's (stopOf). set: what a row of a set is (partName), where its name says so;
 *   by: the time to be there (a flight's AIRPORT_EARLY_MIN before it); stay: a check-in or a check-out (kind lodging; annai can't tell which of an item's); ride: one
 *   that can come for them (comesForThem), so no time to leave is counted for it; radius: its place's arrival circle
 * @typedef {{ event: string, what?: What, title?: string, place?: string, notes?: string, minutes?: number, left?: number, mode?: string,
 *   next?: { title: string, set?: import('../plan.js').RowSet, at: number, tz: string, later?: true } | null, leave?: number }} PlanSay  what a plan reminder says, as data: its event, the item, and for
 *   one worked out as it fired, the minutes it names (minutes: a trip's, away for a late, the trip there for a leave or after an end, with how: mode; left: the
 *   minutes left, to the time to leave for a leave, to the start for a coming-up, which has a trip only for a ride with a place), or what is next on the plan (null: nothing; later: it isn't
 *   on the moment's day), and after an end the time to leave for it (leave, on next's clock; none for a stay or with no trip). One with none of these
 *   (an older entry, or the words made for the due time) says: a coming-up, the lead it comes with, 15 min; a leave, "soon" (it has no trip to count
 *   from); an end, only that its time is over. A leave with its trip and no left (an older entry) says "about 15 min".
 */

/** The leave reminder comes this long before the estimated departure ("leave in X minutes"; one that fires later says the minutes left). */
export const LEAVE_LEAD_MIN = 15;
/** A fixed item without coordinates is announced this long before it starts (the words made for that moment; one that fires later says the minutes left). */
export const COMING_UP_MIN = 15;
/** Arriving up to this long after the start isn't late. */
export const LATE_GRACE_MIN = 5;
/** Arrived: within this many meters of the place; an airport is bigger. */
export const ARRIVE_M = 300;
export const AIRPORT_M = 2000;
/**
 * A flight's leave and running late aim to be at the airport this long before it departs: airlines' usual advice for a domestic
 * flight, one number for every flight as annai can't always tell domestic from international (the user's pick, 2026-11-16).
 */
export const AIRPORT_EARLY_MIN = 120;
/**
 * A flight's running late fires when the traveller would reach the airport less than this long before it departs: about when check-in
 * and bag drop close, so the warning means the flight is at risk (the user's pick, 2026-11-16, "Under 1 hour before"). The 2-hour aim
 * is only the leave reminder's.
 */
export const AIRPORT_LATE_MIN = 60;
/** Arrived: stopped there this long, or inside this long. */
export const ARRIVE_STOP_MIN = 2;
export const ARRIVE_INSIDE_MIN = 5;
/** Arriving counts from this long before the start until the end (or this long after the start); running late, from then. */
export const WINDOW_MIN = 180;
/** Off plan: this far from a flexible item, this long into its time. */
export const OFF_PLAN_KM = 3;
export const OFF_PLAN_AFTER_MIN = 10;
/**
 * Off plan: asked until this long after the start (or the item's end, if sooner). The hour running late gives a fixed item (running late
 * alone stops at a carrier's departure, CARRIERS), and the one an item with no end always had. Past it nothing asks about that item: annai sees
 * the traveller only while it is on screen (spec §11.1), so being far late in an item proves little (they may have been and gone). The
 * linger watch wakes her only for a stop made after annai saw them somewhere else (it takes the first place it sees as home): opened 14 km
 * from a 13:00-17:00 item at 14:25, nothing wakes her. Not the whole item: a stay until the next morning woke her "off plan" at the
 * traveller's dinner (the main session's call, 2026-11-16).
 */
export const OFF_PLAN_FOR_MIN = 60;
/** Off plan: stopped this long, this far from every plan place. */
export const LINGER_MIN = 20;
export const NOT_PLANNED_M = 500;
/**
 * A spot's piece is said on coming within this many meters of it (plan ahead, §4): 45 s of road at 80 km/h (HIGHWAY_KMH, geo.js, the
 * user's pick 2026-11-16), so a piece of 20 to 40 s started there, plus a fix and a voice's start, ends near the spot, and it still reaches
 * a spot about 1 km aside from the road. No published distance exists for a drive-by guide; measured on one real drive before it is relied on.
 * The prepare-a-day skill's "about 1 km" and its spacing rest on it (a test pins them together).
 */
export const SPOT_M = 1000;
/**
 * A spot's circle counts a fix only this accurate: the floor of arrived's own accuracy gate (max(radius, 200)), the accuracy the plan's
 * arrival already takes; a fix 200 m off moves a piece about 9 s at 80 km/h. Not the circle's 1 km, which would let a fix 1 km off fire it.
 */
export const NEAR_FIX_M = 200;
/** An item's end is said until this long after it, while they are there: the plan's hour past an item's time (OFF_PLAN_FOR_MIN's reason), not WINDOW_MIN (arriving). Revisit on a real drive. */
export const ENDED_FOR_MIN = 60;
/**
 * From this long before leaving for the next item, an end's wake calls the time free: a suggestion must fit before that item's leave reminder, LEAVE_LEAD_MIN
 * (15) before the time to leave, so: 5 min to somewhere near (2.5 km by car, geo.js) + LINGER_MIN (20, the shortest stay annai counts as a stop) there + 5 min
 * back + 15 = 45. The skills' "45 minutes" stand for it (a test pins them).
 */
export const FREE_MIN = 45;

const MIN = 60_000;
/** @param {any} p @returns {p is { lat: number, lng: number }} */
const hasPoint = (p) => Boolean(p) && typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng);
/** A place with a position, by its own name, else its item's title. @param {any} p @param {unknown} title @returns {Place | null} */
const placeOf = (p, title) => (hasPoint(p) ? { name: String(/** @type {any} */ (p).name ?? title), lat: p.lat, lng: p.lng } : null);
/** "/plan/nepenthe.json" → "nepenthe". @param {string} path */
const slug = (path) => path.replace(/^\/plan\//, '').replace(/\.json$/, '');
/** The Itinerary's rows (planRows) of the plan files and bookings. @param {{ path: string, item: any }[]} items @param {Map<string, any>} bookings @param {{ fallbackTz: string }} o */
const rowsOf = (items, bookings, o) => planRows(items, [...bookings].map(([path, booking]) => ({ path, booking })), o);
/**
 * Every place of the plan, in one list for the stopped line, the now block's "near" and an arrival's stamp: the rows', items' and bookings', timed or not, all day
 * too (a stop at the day's fair was "not on the plan", and a booked dinner no place near). @param {import('../plan.js').PlanRow[]} rows
 */
const placesOf = (rows) => rows.flatMap((r) => placeOf(r.item.place, r.item.title ?? /* en */ 'a plan place') ?? []);

/**
 * What the reminders are made for, and the rides Driving's strip waits for, in start order: the timed items, and each booked ride or taxi no item stands
 * for (booked), but none that is cancelled; a plan item is never left out. ride: what comes after it waits for it to arrive (waitsFor): a carrier (CARRIERS) that can't be moved, but none of more than a day (RIDE_MAX_MS: a round
 * trip written as one item silenced every reminder of the stay); a flexible one holds nothing back.
 * @param {{ path: string, item: any }[]} items the plan files @param {Map<string, any>} bookings by path, such as "/bookings/hearst.json"
 * @param {{ fallbackTz: string }} o the zone for an item whose own zone annai doesn't know
 */
export function timedOf(items, bookings, { fallbackTz }) {
  const zone = (/** @type {any} */ it) => (validZone(it.start?.tz) ? it.start.tz : fallbackTz);
  // Read as every screen reads a stored time (instantAt): a time with no offset is on its zone's clock.
  const read = (/** @type {{ path: string, item: any, booked?: true }[]} */ list) => list
    .filter((x) => x.item && typeof x.item === 'object' && !Array.isArray(x.item) && x.item.kind !== 'all-day')
    .map((x) => {
      const tz = zone(x.item);
      const at = instantAt(x.item.start?.at, tz);
      const end = instantAt(x.item.end?.at, validZone(x.item.end?.tz) ? x.item.end.tz : tz);
      const ride = x.item.fixed === true && CARRIERS.has(kindOf(x.item, bookings.get(bookingRef(x.item.booking) ?? ''))) && !(end - at > RIDE_MAX_MS);
      return { ...x, tz, at, end: end > at ? end : null, ride };
    })
    .filter((x) => Number.isFinite(x.at));
  const written = read(items);
  // A booked ride or taxi with no item has its reminders from its booking (of several legs the first's), one for a kind and a moment. Only a fixed
  // item that is that ride at that moment (isRide), its kind read with its own booking, stands for it.
  const taken = new Set();
  const booked = read([...bookings].filter(([, b]) => {
    const kind = kindOf(null, b);
    const at = instantAt(b.start?.at, zone(b));
    const once = `${kind} ${at}`;
    if (cancelled(b) || !(CARRIERS.has(kind) || comesForThem(b, b)) || taken.has(once) || written.some((x) => x.item.fixed === true && isRide(x.item, bookings.get(bookingRef(x.item.booking) ?? ''), kind, x.at, at))) return false;
    taken.add(once);
    return true;
  }).map(([path, b]) => ({ path, booked: /** @type {const} */ (true), item: /** @type {any} */ ({ title: bookingTitle(b), fixed: true, start: b.start, end: b.end, place: b.place, booking: path }) })));
  return [...written, ...booked].sort((a, b) => a.at - b.at);
}

/**
 * When the rides before a stop have all arrived (a ride's end, else its start), which it waits for; null: none. The reminders and Driving's strip ask here.
 * A booked ride waits only for booked ones that arrive before it departs (its own moved item silenced it, as a connection). An item that is no flight
 * waits for them too (lunch at a booked train's end), a flight item for items alone (an old booking beside its rebooking silenced the new flight).
 * @param {{ at: number, end: number | null, booked?: true }[]} rides those before it @param {{ at: number, booked?: boolean, flight: boolean }} x
 */
export function waitsFor(rides, x) {
  const ends = rides.filter((r) => (r.booked ? (x.booked || !x.flight) && (r.end ?? r.at) <= x.at : !x.booked)).map((r) => r.end ?? r.at);
  return ends.length ? Math.max(...ends) : null;
}

/** How far from its place counts as there: the airport's point can be a kilometer from its hall, so a bag drop has the flight's circle ("Running late" in the hall). @param {any} it @param {any} booking */
const circleOf = (it, booking) => (atAirport(it, booking) ? AIRPORT_M : ARRIVE_M);

/** An Itinerary row as what comes next. @param {import('../plan.js').PlanRow} r @param {{ fallbackTz: string }} o @returns {Stop} */
function stopOf(r, o) {
  const { item: it, booking, set, tz } = r;
  const [kind, ends, at] = [kindOfRow(r), set?.part === 'end', /** @type {number} */ (r.at)];
  const title = String(it.title ?? slug(r.path));
  const flight = kind === 'flight' && !ends;
  // Nobody has to be anywhere for an "Ends" (a festival's last evening): no trip is counted to it, as to an Arrive, which has no place.
  const place = !ends || kind === 'lodging' || kind === 'car' ? placeOf(it.place, title) : null;
  return {
    title, ...(partWords('', set) ? { set } : {}), at, tz, by: flight ? at - AIRPORT_EARLY_MIN * MIN : at, fixed: it.fixed, stay: kind === 'lodging',
    ride: !(set && kind === 'car') && comesForThem(it, booking), // a car with a set is a rental, its pick-up and its return at the desk
    unsure: timeUnsure([it.start], booking, o), place, radius: circleOf(it, booking),
  };
}

/** @param {{ path: string, item: any }[]} items @param {Map<string, any>} bookings @param {{ fallbackTz: string }} o as timedOf's @returns {Watch[]} */
export function planWatches(items, bookings, { fallbackTz }) {
  const timed = timedOf(items, bookings, { fallbackTz });
  // What comes next is read from the Itinerary's rows, as the Next line reads it: a check-out, a booked dinner or a car's return has no item of its own.
  const all = rowsOf(items, bookings, { fallbackTz });
  const ahead = timedRows(all).filter((r) => !isSpot(r.item));
  const written = timed.filter((x) => !x.booked);
  /** @type {Watch[]} */
  const out = [];
  /** The stops so far, each at its item's start; no place after a ride, whose next stop counts from nothing. @type {{ at: number, place: Place | null }[]} */
  const behind = [];
  /** @type {typeof timed} */
  const rides = [];
  // The legs on each booking, its carrier items (on a flight's, its flight items: a shuttle on it is no leg): one that several of them link (a trip
  // out and back, with connections, on one confirmation) names none of them. An item's own known kind decides (kindOf).
  /** @type {Map<string, number>} */
  const onBooking = new Map();
  for (const x of written) {
    const ref = bookingRef(x.item.booking);
    const booking = ref ? bookings.get(ref) : null;
    const kind = kindOf(x.item, booking);
    if (ref && (kindOf(null, booking) === 'flight' ? kind === 'flight' : CARRIERS.has(kind))) onBooking.set(ref, (onBooking.get(ref) ?? 0) + 1);
  }
  for (const x of timed) {
    const { item: it, tz, end } = x;
    const title = String(it.title ?? slug(x.path));
    const place = placeOf(it.place, title);
    const ref = bookingRef(it.booking) ?? '';
    const booking = bookings.get(ref) ?? null;
    const kind = kindOf(it, booking);
    // The booking whose marks the item's times answer to: none for an item that is another thing than it (a car on a flight's booking), as on the Plan.
    const marked = anotherThing(it, booking) ? null : booking;
    const flight = kind === 'flight';
    const carrier = CARRIERS.has(kind);
    const ride = comesForThem(it, booking);
    const instant = (/** @type {any} */ t) => instantAt(t?.at, validZone(t?.tz) ? t.tz : tz);
    // A flight is named by its booking, unless the booking has several legs or is cancelled: then by the item's own title, as any item.
    const short = whatOf(title, cancelled(booking) ? null : booking, flight && (onBooking.get(ref) ?? 0) < 2, x.at, tz, place?.name ?? '');
    const base = {
      type: 'plan', item: slug(x.path), title, at: x.at, end, tz, fixed: it.fixed === true,
      unsure: timeUnsure([it.start], marked, { fallbackTz }), // the start: the time a wake says (the off-plan wake reads the end too, when it says one)
      what: whatText(short), short,
    };
    const notes = typeof it.notes === 'string' && it.notes.trim() ? it.notes.trim() : '';
    /** @param {string} event @param {string} fallback @param {PlanSay} say @param {Record<string, any>} [extra] */
    const add = (event, fallback, say, extra = {}) => out.push({ id: `plan:${base.item}:${event}`, owner: 'system', repeat: false, fallback, say, when: { ...base, event, ...extra } });
    // The item's piece (plan ahead, §4, §5): annai says it as written at its moment (pieceMoment's), and wakes nobody (live.js #deliver). Its watch
    // carries the piece as its fallback and `prepared` (the item's path in the form her tools take, and its title), and no `say`, which would make
    // annai's own words from the plan's data instead. Which event says it is pieceMoment's (the one answer the screens read too); its parameters are here.
    // What is said is pieceSaid's: the piece, or on arriving the piece then the item's notes (one answer with her kept voice's key, part 5).
    const said = pieceSaid(it, { fallbackTz });
    const moment = said ? pieceMoment(it, { fallbackTz }) : null;
    /** @param {string} event @param {Record<string, any>} [extra] */
    const addPiece = (event, extra = {}) => out.push({ id: `plan:${base.item}:${event}`, owner: 'system', repeat: false, fallback: said, prepared: { path: `/trip${x.path}`, title }, when: { ...base, event, ...extra } });
    if (isSpot(it)) {
      // A spot is no stop (plan ahead, §3): none of the plan's reminders, and never the stop before the next item (a leave counted from a
      // viewpoint passed on the way would come late); only its piece's watch, when it has one: a spot with no piece fires nothing.
      if (moment) addPiece(moment, moment === 'near' ? { place: /** @type {Place} */ (place), radius: SPOT_M } : {});
      continue;
    }
    // by: the time to be there, a flight's AIRPORT_EARLY_MIN before it departs; late: the time after which arriving is late, a flight's
    // AIRPORT_LATE_MIN before it departs. A connection (a carrier (CARRIERS) whose time to be there comes before the one before
    // it arrives) is carried there: it gets neither leave nor running late.
    const by = flight ? x.at - AIRPORT_EARLY_MIN * MIN : x.at;
    const late = flight ? x.at - AIRPORT_LATE_MIN * MIN : x.at;
    const waits = waitsFor(rides, { at: x.at, booked: x.booked, flight });
    const carried = carrier && waits !== null && by < waits;
    // The stop before it, but none at its own airport after the time to be there (a bag drop an hour before the flight): counted from there it is
    // no drive, and with no position its "Leave soon" didn't come.
    const before = behind.findLast((s) => !(s.at > by && s.place && place && meters(s.place, place) <= AIRPORT_M))?.place ?? null;
    // fallback: annai's English, for Shiori; say: the data the user's words are made from.
    /* en */
    if (place) {
      const there = { place, radius: circleOf(it, booking) };
      if (ride) {
        // Its time, and how far its place is, when leave would come: never to leave, late or off the plan (in time at the airport: "Running late: Taxi …").
        if (base.fixed) add('coming-up', `Coming up: ${base.what}.`, { event: 'coming-up', what: short }, { ...there, by, after: waits, from: before });
      } else if (!base.fixed) {
        add('off-plan', `Planned now: ${title}, at ${place.name}.`, { event: 'off-plan', title, place: place.name }, { ...there, unsure: timeUnsure(base.end === null ? [it.start] : [it.start, it.end], marked, { fallbackTz }) });
      } else if (kind !== 'lodging') {
        // Leave and running late time a trip by car or on foot (spec §11.3). Not for a stay: its check-in is the earliest time to arrive,
        // its check-out the latest to stay (the user's report: "Leave in about 15 min" for a check-in a flight away).
        if (!carried) {
          const go = { ...there, by, late, after: waits };
          add('leave', `Leave soon: ${base.what}.`, { event: 'leave', what: short }, { ...go, from: before });
          // until: running late is checked for an hour after its line, and a carrier's only until it departs: by then the
          // traveller is on it or has missed it (on a train at 07:10 it said "Running late ... About 49 min away": the design check's A2).
          add('late', `Running late: ${base.what}.`, { event: 'late', what: short }, { ...go, until: carrier ? x.at : late + 60 * MIN });
        }
      }
      // A stay with no end of its own is arrived at until its booking's check-out, not only 3 hours past its start: a check-in at 16:00
      // reached at 21:55 after a late landing got no "arrived", and so no notes.
      const checkOut = kind === 'lodging' && base.end === null && kindWord(booking?.kind) === 'lodging' ? instant(booking.end) : NaN;
      const arriving = checkOut > x.at ? { ...there, end: checkOut } : there;
      // With a piece, the arrival still does all it does (running late and off plan stop at it, a catch-up drops the leave line, a stamp), but
      // what annai says there is the piece, then the item's notes as the arrival said them (a booking code, where to park reached the traveller at arrival
      // before, and a piece takes none of it away), in place of "place: title. notes"; and it wakes nobody.
      if (moment) addPiece(moment, arriving);
      else add('arrived', `${place.name}: ${title}.${notes ? ` ${notes}` : ''}`, { event: 'arrived', title, place: place.name, ...(notes ? { notes } : {}) }, arriving);
      // Its end (part 2), not a carrier's (it ends elsewhere), nor a booked taxi's. Its words, and whether she may add to them, come as it fires (CHECK.ended).
      if (end !== null && !carrier && !x.booked) {
        // What comes next: the first row at its end or after (a stay with its own end would else name the evening before's dinner), but its own end's, or its booking's.
        const next = ahead.find((r) => /** @type {number} */ (r.at) >= end && !(r.from === 'end' && r.at === end && [x.path, ref].includes(r.path)));
        add('ended', `${title}: its planned time is over.`, { event: 'ended', title }, { ...there, next: next ? stopOf(next, { fallbackTz }) : null, unsure: timeUnsure([it.start, it.end], marked, { fallbackTz }), ...(moment ? { piece: true } : {}) });
      }
      // Every place is the stop before the next item, a stay's too: with no position, it is the best guess of where the traveller is (the
      // flight home after a stay 100 km from the airport counts from the stay; with the stay left out it said "Leave soon" 1 h 44 min late).
      // That holds whether the check-in sorts after the flight that takes the traveller there or before it, as one timed before the landing
      // does (the carrier rule below keeps it). One a flight away from that item is none (leaving()): a check-in sorts between two flights,
      // 2475 km from the second.
      if (!x.booked) behind.push({ at: x.at, place });
    } else {
      // A flight with no place still has a time to be at the airport: its leave reminder comes as for a flight with no position, half an
      // hour before it (it got only "In 15 min" as it departed). There is no airport to count a drive to, or to be late for or arrive at.
      if (base.fixed && flight && !carried) add('leave', `Leave soon: ${base.what}.`, { event: 'leave', what: short }, { by, after: waits, from: null });
      // An item with no place and a piece: the piece at its start, beside a fixed one's "In 15 min", which stays: it is the line that reaches the
      // traveller with the phone locked (the push relay copies it; a piece is said on screen only), and it comes 15 minutes before the piece.
      if (moment) addPiece(moment);
      if (base.fixed) add('coming-up', `In ${COMING_UP_MIN} min: ${base.what}.`, { event: 'coming-up', what: short });
    }
    // A carrier (CARRIERS) carries the traveller: what comes after it doesn't count from its place, where it leaves from,
    // and a fixed one waits for it to arrive (waitsFor).
    // A stop before it a flight away from where it leaves is ahead of it, not behind, and stays the stop before: a check-in at 16:00
    // where the flight lands at 22:58, or between a flight in and the flight on (the design check's A1: the morning after counted from
    // nothing, 41 min late, and the flight home 1 h 44 min). With no place to leave from, there is nothing to measure: none.
    if (x.ride) rides.push(x);
    if (carrier && !x.booked) behind.push({ at: x.at, place: place && before && far(before, { place }) ? before : null });
  }
  /* en */
  if (timed.some((x) => hasPoint(x.item.place))) {
    out.push({
      id: 'plan:linger', owner: 'system', repeat: true, fallback: "You've stopped somewhere that isn't on the plan.", say: { event: 'linger' },
      when: {
        // places: the plan's, all of them (placesOf): stopping at a viewpoint, at the booked table, at the hotel or at today's fair isn't "somewhere that isn't on the plan".
        // arrivals: the arrival reminders' places and circles; that reminder's own entry in the log is the stamp there.
        type: 'plan', event: 'linger', places: placesOf(all), arrivals: out.filter((o) => /** @type {any} */ (o.when).event === 'arrived').map((o) => ({ id: o.id, place: o.when.place, radius: /** @type {any} */ (o.when).radius })),
        from: timed[0].at - 12 * 60 * MIN, to: /** @type {any} */ (timed.at(-1)).at + 12 * 60 * MIN,
        // "Next on the plan" names a stop: a spot passed on the road isn't one (plan ahead, §3).
        upcoming: ahead.map((r) => stopOf(r, { fallbackTz })),
      },
    });
  }
  return out;
}

/**
 * A trip's plan as it stands: the watches its items make (planWatches), with its bookings and its zone, and the plan's places (placesOf). A read that fails rejects;
 * files that can't be read as a plan (a trip that came in can hold anything) make none, and `odd` says why, so no other trip's reminders wait for them. One
 * reading for live mode and her voice kept ahead (voice/ahead.js), so, outside a simulation (which gives live mode its own zone), both take each
 * piece, its time and its window from the same watches.
 * @param {import('../workspace.js').Workspace} ws @param {string} trip @param {string} tz the device's zone, for a trip that names none
 * @returns {Promise<{ watches: Watch[], places: { name: string, lat: number, lng: number }[], odd?: unknown }>}
 */
export async function planOf(ws, trip, tz) {
  /** @type {{ path: string, item: any }[]} */
  const items = [];
  /** @type {Map<string, any>} */
  const bookings = new Map();
  const read = (/** @type {string} */ path) => ws.readJSON(trip, path).catch(notJSON);
  for (const f of await ws.list(trip, '/plan/')) {
    if (!PLAN_FILE.test(f.path)) continue;
    const item = await read(f.path);
    if (item && typeof item === 'object') items.push({ path: f.path, item });
  }
  for (const f of await ws.list(trip, '/bookings/')) {
    if (!BOOKING_FILE.test(f.path)) continue;
    const b = await read(f.path);
    if (b && typeof b === 'object') bookings.set(f.path, b);
  }
  const info = await read('/trip.json');
  const fallbackTz = [info?.timezones?.[0], tz].find(validZone) ?? 'UTC';
  try {
    return { watches: planWatches(items, bookings, { fallbackTz }), places: placesOf(rowsOf(items, bookings, { fallbackTz })) };
  } catch (odd) {
    return { watches: [], places: [], odd };
  }
}

/**
 * The item for a reminder, as data (spec §11.3): a flight by its name (its booking's title), the place where it says more than the title.
 * The words for a named flight are "Flight <name> departs <time>", in Shiori's English and the user's alike, so a name that already begins
 * with the word for a flight (flight, flights, フライト, 航班, 班機: add a new language's here) is an item's title instead: "Flight to Seattle at 09:05".
 * @param {string} title @param {any} booking @param {boolean} flight named by its booking @param {number} at @param {string} tz @param {string} placeName
 * @returns {What}
 */
function whatOf(title, booking, flight, at, tz, placeName) {
  const terminal = typeof booking?.fields?.terminal === 'string' && booking.fields.terminal.trim() ? ` ${booking.fields.terminal.trim()}` : '';
  if (flight) {
    const name = String(booking?.title?.trim?.() ? booking.title : title);
    const place = placeName ? { place: `${placeName}${terminal}` } : {};
    return /^\s*(?:flights?\b|フライト|航班|班機)/i.test(name) ? { title: name, at, tz, ...place } : { title, at, tz, flight: name, ...place };
  }
  return { title, at, tz, ...(placeName && !title.toLowerCase().includes(placeName.toLowerCase()) ? { place: placeName } : {}) };
}

/** The item in a few words, as Shiori reads it: annai's English. @param {What} w */
function whatText(w) {
  const time = timeIn(w.at, w.tz);
  /* en */
  if (w.flight) return `Flight ${w.flight} departs ${time}${w.place ? `, ${w.place}` : ''}`;
  return `${w.title} at ${time}${w.place ? `, ${w.place}` : ''}`;
}

/** A stored zone this browser takes, else none, which is the phone's clock: a logged "-07:00" from a newer backup is none before iOS 17.4. @param {string} tz */
const knownZone = (tz) => (validZone(tz) ? tz : undefined);

/** A plan time on a 24-hour clock, as the screens' language writes it. @param {number} at @param {string} tz */
const clock = (at, tz) => clockAt(at, knownZone(tz), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** The item in a few words, for the user. @param {What} w */
function whatWords(w) {
  const time = clock(w.at, w.tz);
  if (w.flight) return w.place ? t`Flight ${w.flight} departs ${time}, ${w.place}` : t`Flight ${w.flight} departs ${time}`;
  return w.place ? t`${w.title} at ${time}, ${w.place}` : t`${w.title} at ${time}`;
}

/** A trip's minutes, for the user: by car or on foot. @param {number} minutes @param {string | undefined} mode */
const tripWords = (minutes, mode) => (mode === 'walk' ? t`About ${num(minutes)} min on foot.` : t`About ${num(minutes)} min by car.`);

/** What is next by its row's name (partName), in a line that is said aloud too: "Check out, Gull Inn", as a voice may read the row's dot out. @param {NonNullable<PlanSay['next']>} next */
const calledNext = ({ title, set }) => {
  if (!set) return title;
  const [word, ...name] = partName(title, set).split(' · ');
  return list([word, name.join(' · ')], 'plain');
};
/** What is next on the plan, for the user: linger's line and an end's. @param {NonNullable<PlanSay['next']> | null} next */
const nextWords = (next) => (next ? t`Next on the itinerary: ${calledNext(next)} at ${next.later ? dayClock(next.at, knownZone(next.tz)) : clock(next.at, next.tz)}.` : t`Nothing more is on the itinerary.`);

/**
 * What a plan reminder says to the user, made from its data where it is shown (the Conversation, Driving's latest card, its card, a push): in the
 * screens' language. @param {PlanSay} say @returns {string}
 */
export function planWords(say) {
  const what = say.what ? whatWords(say.what) : '';
  switch (say.event) {
    case 'leave':
      if (say.minutes === undefined) return t`Leave soon: ${what}.`;
      return sentences(t`Leave in about ${num(say.left ?? LEAVE_LEAD_MIN)} min: ${what}.`, tripWords(say.minutes, say.mode));
    case 'late': return say.minutes === undefined ? t`Running late: ${what}.` : sentences(t`Running late: ${what}.`, t`About ${num(say.minutes)} min away.`);
    case 'off-plan': return t`Planned now: ${String(say.title)}, at ${String(say.place)}.`;
    case 'arrived': return sentences(t`${String(say.place)}: ${String(say.title)}.`, say.notes ?? '');
    case 'coming-up': return sentences(t`In ${num(say.left ?? COMING_UP_MIN)} min: ${what}.`, say.minutes === undefined ? '' : tripWords(say.minutes, say.mode));
    case 'linger': return say.next === undefined ? t`You've stopped somewhere that isn't on the itinerary.` : nextWords(say.next);
    // annai's own line at an item's end: what is next, how long the way is, when to leave (no "Leave by" for a stay).
    case 'ended':
      return sentences(t`${String(say.title)}: its planned time is over.`, say.next === undefined ? '' : nextWords(say.next), say.minutes === undefined ? '' : tripWords(say.minutes, say.mode),
        say.leave === undefined || !say.next ? '' : t`Leave by ${clock(say.leave, say.next.tz)}.`);
    default: return '';
  }
}

/** The item a coming-up reminder is about, for the user: a push that counts down to it says the minutes itself. @param {PlanSay} say */
export const planItemWords = (say) => (say.what ? whatWords(say.what) : '');

/**
 * Whether a reminder is the plan's own, its words annai's (made from the plan's data where they are shown; an older entry's are annai's English as
 * stored), not a model's: it carries the plan's data, or its watch is one of the plan's (`plan:`; no other watch's id starts so). A prepared piece
 * (plan ahead) is Shiori's words, written ahead, though its watch is the plan's: never planned. The one test for the card, the voice, the notification,
 * the wake line and the conversation's line. @param {{ watch?: unknown, plan?: PlanSay, prepared?: unknown }} r
 *   a reminder, an entry's data, or a watch by its id (a piece's watch id starts `plan:` too, so by its id alone it reads as planned: the callers that ask so
 *   never hold a piece's reminder, as a piece never goes to the relay or into a wake)
 */
export const planned = (r) => !r.prepared && (Boolean(r.plan) || String(r.watch ?? '').startsWith('plan:'));

/**
 * A reminder's words where nothing is drawn (the card annai shows, the voice, the phone's notification, a line of annai's own): a plan's made from
 * its data, in the screens' language (an older one's as stored); anyone else's, a model's (Shiori's watch, Kokoro's answer) or a plugin's, as plain
 * words (markdown.js): a link by its name, no marks, a star before a code's digits or `#` kept. The conversation's line draws those instead.
 * @param {{ watch?: unknown, text: string, plan?: PlanSay, prepared?: unknown }} r
 */
export const plainReminder = (r) => (r.plan ? planWords(r.plan) : planned(r) ? r.text : plainWords(r.text));

/** Whether a watch is a plan item's end. @param {Watch} w */
export const atEnd = (w) => w.when?.type === 'plan' && /** @type {any} */ (w.when).event === 'ended';
/** Whether a plan watch is made only with annai in front: a piece's, or an item's end (live.js #look, #endCatchUp leave it for the next look). @param {Watch} w */
export const onScreen = (w) => Boolean(w.prepared) || atEnd(w);

/** @param {any} w @param {number} [t] */
const hhmm = (w, t = w.at) => timeIn(t, w.tz);
/** What is next as a reminder's data keeps it (PlanSay's next). @param {Stop} s @param {boolean} later on another day than the moment's */
const nextOf = (s, later) => ({ title: s.title, ...(s.set ? { set: s.set } : {}), at: s.at, tz: s.tz, ...(later ? { later: /** @type {const} */ (true) } : {}) });
/** An item's start and end, on its own clock: "09:45–10:05"; over two days, both days (dueWords), so it can't be read as one. @param {any} w */
/* en */
const times = (w) => {
  if (dayIn(w.end, w.tz) === dayIn(w.at, w.tz)) return `${hhmm(w)}–${hhmm(w, w.end)}`;
  const day = (/** @type {number} */ t) => dueWords(isoInZone(t, w.tz));
  return `${day(w.at)} to ${day(w.end)}`;
};
/**
 * An item's planned time, as the off-plan wake says it: "for 09:45–10:05"; "for 09:45" with no end (none is made up); "from … to …" over two days.
 * @param {any} w
 */
/* en */
const span = (w) => (w.end === null ? `for ${hhmm(w)}` : `${dayIn(w.end, w.tz) === dayIn(w.at, w.tz) ? 'for' : 'from'} ${times(w)}`);
/**
 * What a wake says of an item beside its title: "(can't be moved, 12:00)", "(09:45)" for a flexible one, and a time Shiori isn't sure of
 * says so (fixedWords). @param {any} w @param {(string | null)[]} more
 */
const tag = (w, ...more) => { const p = [fixedWords(w.fixed, { unsure: w.unsure === true }), ...more].filter(Boolean); return p.length ? ` (${p.join(', ')})` : ''; };
/** A flight's time to be there (by: the leave reminder's aim; late: after it is late), for Shiori: "to be there by 12:05" after sep; nothing for an item whose time it is. @param {any} w @param {string} sep @param {number} t */
const byWords = (w, sep, t) => (t < w.at ? `${sep}to be there by ${hhmm(w, t)}` : '');
/** Where the user is now (not on a catch-up's first look). @param {Moment} m */
const now = (m) => (m.fix && !m.past ? m.fix : null);
/**
 * Whether a fix is inside an item's place: accurate enough and within the radius. One test for arrived, an item's end and a spot's near, which has its
 * own accuracy gate (NEAR_FIX_M): max(radius, 200) would let a fix 1 km off fire a 1 km circle. @param {any} w @param {import('./geo.js').Fix} fix
 */
const inside = (w, fix) => fix.accuracy <= (w.event === 'near' ? NEAR_FIX_M : Math.max(w.radius, 200)) && meters(fix, w.place) <= w.radius;
/**
 * When a watch's window closes, after which it never fires: an arrival's and a spot's circle (inPlace) at its end (the item's, or a stay's
 * check-out), else WINDOW_MIN after its start; a piece at a time (start) WINDOW_MIN after it. One answer for the watches and her voice kept
 * ahead (voice/ahead.js: a piece whose window is open is still to come, kept before those passed).
 * @param {{ event: string, at: number, end?: number | null }} w
 */
export const windowCloses = (w) => (w.event === 'start' ? null : w.end) ?? w.at + WINDOW_MIN * MIN;
/**
 * Whether the traveller is inside an item's place now: a fix of now (not a catch-up's first look), inside the arrival window (from WINDOW_MIN
 * before the start until it closes: windowCloses), and inside it (inside). One check path for arrived and a spot's near.
 * Null: no fix of now, or outside the window. @param {any} w @param {Moment} m
 * @returns {{ fix: import('./geo.js').Fix, inside: boolean } | null}
 */
const inPlace = (w, m) => {
  const fix = now(m);
  if (!fix || m.now < w.at - WINDOW_MIN * MIN || m.now > windowCloses(w)) return null;
  return { fix, inside: inside(w, fix) };
};
/** Since when an arrival's time inside counts: its start (mem.since), or the opening of the item's arrival window if that is later. @param {any} w @param {Record<string, any>} mem */
const insideSince = (w, mem) => Math.max(mem.since, w.at - WINDOW_MIN * MIN);
/** @param {number} km @param {string} activity */
const trip = (km, activity) => {
  const mode = modeFor(km, activity);
  return { mode, minutes: travelMinutes(km, mode), words: TRAVEL[mode].words };
};

/**
 * Whether leave and running late time a trip of km to the item: not once there, nor from farther than LEG_MAX_KM (the Plan's line
 * between a day's drive and a flight), whatever the plan has. @param {number} km @param {any} w
 */
const drive = (km, w) => km * 1000 > w.radius && km <= LEG_MAX_KM;

/**
 * Whether a place is a flight from the item (farther than LEG_MAX_KM): no place to count a drive from. One rule for the user's position
 * and the plan's stop before alike. @param {{ lat: number, lng: number }} p @param {any} w
 */
const far = (p, w) => meters(p, w.place) / 1000 > LEG_MAX_KM;

/** Whether the user's position is a flight from the item (never, for a flight with no place). @param {any} w @param {Moment} m */
const away = (w, m) => m.fix !== null && Boolean(w.place) && far(m.fix, w);

/**
 * When to leave for an item: from where the user is (or was, on a catch-up's first look), else from the plan's stop before; with
 * neither, or for a flight with no place, half an hour before; not before the fixed carriers before it arrive (after). A
 * position or a stop before a flight away counts as none, so the push relay still holds a copy for what is at the destination (the
 * review's F1) and a stay between two flights isn't counted from; the screen says nothing from such a position (CHECK.leave). Null when
 * it is no drive.
 * @param {any} w @param {Moment} m
 */
function leaving(w, m) {
  const from = !w.place ? null : (away(w, m) ? null : m.fix) ?? (w.from && !far(w.from, w) ? w.from : null);
  const after = w.after ?? -Infinity;
  if (!from) return { due: Math.max(w.by - 30 * MIN, after), km: null, minutes: null, words: '', mode: '' };
  const km = meters(from, w.place) / 1000;
  if (!drive(km, w)) return null;
  const t = trip(km, m.activity);
  return { due: Math.max(w.by - (t.minutes + LEAVE_LEAD_MIN) * MIN, after), km, minutes: t.minutes, words: t.words, mode: t.mode };
}

/**
 * When a coming-up is due: COMING_UP_MIN before; with a place (a ride's: comesForThem), when leave would be, if that is before it starts (one timed
 * before the flight it waits for lands was never said).
 * @param {any} w @param {Moment} m
 */
const comingUp = (w, m) => {
  const l = w.place ? leaving(w, m) : null;
  return l && l.due < w.at ? l : { due: w.at - COMING_UP_MIN * MIN, km: null, minutes: null, words: '', mode: '' };
};

/** What fired, for Shiori, and its fallback: annai's English. @type {Record<string, (w: any, m: Moment, mem: Record<string, any>) => Firing | null>} */
/* en */
const CHECK = {
  leave(w, m) {
    const l = leaving(w, m);
    if (!l || away(w, m) || m.now < l.due || m.now >= w.by) return null;
    const how = l.km === null ? '' : `: ${kmText(l.km * 1000)} away in a straight line, about ${l.minutes} min ${l.words}${byWords(w, ', ', w.by)}`;
    // The words name the minutes left to the time to leave as of now (the reminder may fire late: annai was closed, or the user moved away).
    // With no estimate to count from, or once the time is here or past, they say "soon"; so they do on a catch-up's first look, which
    // counts from where the user was when annai went away: a count from there may be false by the time they read it.
    const left = l.km === null ? 0 : Math.round((w.by - l.minutes * MIN - m.now) / MIN);
    const lead = l.km !== null && !m.past && left >= 1;
    return {
      text: `Plan: time to leave soon for ${quote(w.title)}${tag(w, hhmm(w))}${how}`, at: l.due,
      fallback: lead ? `Leave in about ${left} min: ${w.what}. About ${l.minutes} min ${l.words}.` : `Leave soon: ${w.what}.`,
      say: lead ? { event: 'leave', what: w.short, minutes: l.minutes, mode: l.mode, left } : { event: 'leave', what: w.short },
    };
  },
  'coming-up'(w, m) {
    const { due, km, minutes, words, mode } = comingUp(w, m);
    if (m.now < due || m.now >= w.at) return null;
    // The minutes left now (it may fire late), for Shiori's text, her fallback and the user's words alike.
    const left = Math.max(1, Math.round((w.at - m.now) / MIN));
    const far = km !== null && minutes !== null && !m.past;
    return {
      text: `Plan: ${quote(w.title)}${tag(w)} starts at ${hhmm(w)}, in ${left} min${far ? `; its place is ${kmText(km * 1000)} away in a straight line, about ${minutes} min ${words}` : ''}`, at: due,
      fallback: `In ${left} min: ${w.what}.${far ? ` About ${minutes} min ${words}.` : ''}`,
      say: { event: 'coming-up', what: w.short, left, ...(far ? { minutes, mode } : {}) },
    };
  },
  arrived(w, m, mem) {
    // The time inside (mem.since) is since when annai has seen them inside this circle, across silences of up to FRESH_MS (10 minutes). It starts
    // at a new fix inside it, and starts over at a new fix that isn't (outside it, or too inaccurate to place inside it), at the first fix after
    // annai had lost them (m.lost: none before it, as at a page start or after GPS was switched off, or the last more than FRESH_MS before it; a place
    // given by hand never ages), and at a plan load when the watch's place changed, the watch is new or the trip in play changed (live.js
    // #loadPlan), each time from the next new fix inside. It holds nothing of the item's time, so a move of the item's time leaves nothing stale:
    // the window is read where the count is (inPlace gates the arrival, and insideSince counts the 5 minutes from the later of mem.since and the
    // window's opening; plan ahead, part 3, §3.3). A look with no new fix (the clock's, a plan load's, a catch-up's first) touches nothing. The stop
    // (m.stop) is the traveller's own and none of these restarts it: it carries over a plan load within one trip and any silence while GPS stays
    // on, annai off screen too; GPS switched off, or a page start, drops it, and the first fix back starts a new one. Stopped 2 minutes within the
    // circle (ARRIVE_STOP_MIN), at a fix of now inside it, they are arrived there.
    if (m.newFix && m.fix) {
      if (!inside(w, m.fix)) mem.since = null;
      else if (!mem.since || m.lost) mem.since = m.fix.at;
    }
    if (!inPlace(w, m)?.inside) return null;
    const stop = m.stop;
    const stopped = stop !== null && meters(stop, w.place) <= w.radius && m.now - stop.since >= ARRIVE_STOP_MIN * MIN;
    const long = Boolean(mem.since) && m.now - insideSince(w, mem) >= ARRIVE_INSIDE_MIN * MIN;
    // Arriving is inferred from where the user was against where they are now (spec §11.4).
    const gap = m.gap;
    const back = gap !== null && gap.since !== null && m.newFix && m.now - gap.since >= ARRIVE_STOP_MIN * MIN;
    if (!stopped && !long && !back) return null;
    return { text: `Plan: you arrived at ${w.place.name} for ${quote(w.title)}${tag(w, hhmm(w))}${back && !stopped && !long ? ', inferred on coming back on screen' : ''}. The on-the-day skill says what to say`, place: w.place };
  },
  // An item's end: they are there (a GPS fix of now inside its place, from its end until ENDED_FOR_MIN after it), arrived or not, and not while moving fast (U195; a
  // light under a minute still counts as moving fast: LEAVE_FAST_MS). So one who came after it hears it by car about a minute after parking, on foot as they come within
  // its circle, with the phone pocketed when annai is next open there. An end of moving fast by silence (the bound) is a stop like any other, so the last fix inside
  // gets the line, garage or road. Not the fix from before annai went away, which a catch-up's look before its first fix still sees: it is where they were. at: its end,
  // so a catch-up can tell it is late. spare (endWords: time to fill, or nothing more today) is the firing's flag, arrived or not (U245), unless its piece is read as
  // given here, its item's last arrival made at this place (U192, C475; C485 in docs/limitations.md); her add-on comes only through #deliver's gates (part 2, §3.2).
  ended(w, m) {
    const fix = now(m);
    if (!fix || fix.source === 'manual' || (m.gap?.from && fix.at <= m.gap.from.at) || m.activity === 'moving-fast' || m.now < w.end || m.now > w.end + ENDED_FOR_MIN * MIN || !inside(w, fix)) return null;
    const f = endWords(w, m, fix);
    return w.piece && m.fired(`plan:${w.item}:arrived`, w.place) ? { ...f, spare: false } : f;
  },
  // A spot's piece (plan ahead, §4): being inside its circle now is "the piece for where they are now", with no crossing: annai opened inside it
  // says it, and a spot passed while annai was away, now behind them, never fires (a catch-up's first look sees no fix of now).
  near(w, m) {
    if (!inPlace(w, m)?.inside) return null;
    return { text: `Plan: within ${kmText(w.radius)} of ${w.place.name}, for ${quote(w.title)} (a spot passed on the road)`, place: w.place };
  },
  // A piece on an item with no place: from its start until WINDOW_MIN after it, with its time, so a catch-up can tell it is late (live.js #firedOf).
  start(w, m) {
    if (m.now < w.at || m.now > windowCloses(w)) return null;
    return { text: `Plan: ${quote(w.title)}${tag(w)} starts at ${hhmm(w)}`, at: w.at };
  },
  late(w, m) {
    const fix = now(m);
    if (!fix || m.fired(`plan:${w.item}:arrived`) || m.now < Math.max(w.late - WINDOW_MIN * MIN, w.after ?? -Infinity) || m.now > w.until) return null;
    const km = meters(fix, w.place) / 1000;
    if (!drive(km, w)) return null;
    const t = trip(km, m.activity);
    const eta = m.now + t.minutes * MIN;
    if (eta <= w.late + LATE_GRACE_MIN * MIN) return null;
    return {
      text: `Plan: running late for ${quote(w.title)}${tag(w, hhmm(w))}: ${kmText(km * 1000)} away, about ${t.minutes} min ${t.words}, so about ${Math.round((eta - w.late) / MIN)} min late${byWords(w, ' ', w.late)}`,
      fallback: `Running late: ${w.what}. About ${t.minutes} min away.`,
      say: { event: 'late', what: w.short, minutes: t.minutes },
    };
  },
  'off-plan'(w, m) {
    const fix = now(m);
    // Its first hour, or until it ends if sooner: when it may fire, never an end she is told (span).
    if (!fix || m.fired(`plan:${w.item}:arrived`) || m.now < w.at + OFF_PLAN_AFTER_MIN * MIN || m.now > Math.min(w.end ?? Infinity, w.at + OFF_PLAN_FOR_MIN * MIN)) return null;
    const km = meters(fix, w.place) / 1000;
    if (km <= OFF_PLAN_KM) return null;
    return { text: `Off plan: ${quote(w.title)}${tag(w)} is planned ${span(w)} at ${w.place.name}, and the user is ${kmText(km * 1000)} away. The replanning skill says what to do` };
  },
  linger(w, m, mem) {
    const fix = now(m);
    if (!fix) return null;
    if (!mem.home) mem.home = { lat: fix.lat, lng: fix.lng }; // where live mode first found the user isn't a detour
    const s = m.stop;
    if (!s || m.now < w.from || m.now > w.to || m.now - s.since < LINGER_MIN * MIN) return null;
    const far = (/** @type {any} */ p) => !p || meters(p, s) > NOT_PLANNED_M;
    const within = (/** @type {any} */ a, /** @type {number} */ radius) => meters(a.place, s) <= radius;
    if (w.arrivals.some((/** @type {any} */ a) => within(a, ARRIVE_M)) || !far(mem.home) || !far(mem.lastPlace)) return null;
    const found = { at: s.since + LINGER_MIN * MIN, place: { lat: s.lat, lng: s.lng } };
    // On the plan, at no arrival reminder's place (no time, all day, only booked, a spot they stopped at): nothing to say, but its entry in the log earns a stamp (spec §13).
    // So too at the gate, far from the airport's point but still where annai said they had arrived: it was "off the plan".
    if (!w.places.every(far) || w.arrivals.some((/** @type {any} */ a) => within(a, a.radius) && m.fired(a.id, a.place)))
      return { ...found, text: 'Stopped by a place of the plan: nothing to say', fallback: '', quiet: true };
    const next = w.upcoming.find((/** @type {any} */ u) => u.at > m.now);
    // A next item on another day than the moment's names its day (its time alone reads as today's): worked out once, for Shiori's words and the user's.
    const later = Boolean(next) && dayIn(next.at, next.tz) !== dayIn(m.now, next.tz);
    const nextAt = next ? (later ? dueWords(isoInZone(next.at, next.tz)) : timeIn(next.at, next.tz)) : '';
    const name = next ? partWords(next.title, next.set) : '';
    return {
      text: `Off plan: the user has been stopped for ${Math.round((m.now - s.since) / MIN)} min at a place that isn't on the plan (${s.lat.toFixed(4)}, ${s.lng.toFixed(4)})${next ? `; next on the plan: ${quote(name)} at ${nextAt}` : ''}. The replanning skill says what to do`,
      ...found,
      fallback: next ? `Next on the plan: ${name} at ${nextAt}.` : 'Nothing more is on the plan.',
      say: { event: 'linger', next: next ? nextOf(next, later) : null },
    };
  },
};

/* en */
const ADD = ". annai itself has told them what is next and when: don't say it again unless they ask. The on-the-day skill says what you may add";
/**
 * An end's words (part 2): annai's line (fallback, say): what is next, how long the way is, when to leave; hers (text) add the span and the free time, and close with ADD;
 * spare: FREE_MIN or more free, or nothing more today, arrived or not (U245): a flag; live.js #deliver's gates decide her add-on. A trip is counted where leave counts
 * one (drive). It speaks beside the next item's own reminders: only to someone inside its circle and not moving fast (CHECK.ended).
 * @param {any} w @param {Moment} m @param {import('./geo.js').Fix} fix @returns {Firing}
 */
function endWords(w, m, fix) {
  /** @type {Stop | null} */
  const next = w.next;
  const name = next ? partWords(next.title, next.set) : '';
  const head = `Plan: the planned time of ${quote(w.title)}${tag({ unsure: w.unsure }, times(w))} is over, and the user is there`;
  const over = `${w.title}: its planned time is over.`;
  // A next on another day, or none: no trip or free time, as linger says it.
  if (!next || dayIn(next.at, next.tz) !== dayIn(m.now, next.tz)) {
    const nextAt = next ? dueWords(isoInZone(next.at, next.tz)) : '';
    /* en */
    return {
      text: `${head}; ${next ? `nothing more is on the plan today; next: ${quote(name)} at ${nextAt}` : 'nothing more is on the plan'}${ADD}`,
      at: w.end,
      fallback: `${over} ${next ? `Next on the plan: ${name} at ${nextAt}.` : 'Nothing more is on the plan.'}`,
      say: { event: 'ended', title: w.title, next: next ? nextOf(next, true) : null },
      spare: true,
    };
  }
  const km = next.place ? meters(fix, next.place) / 1000 : null;
  const t = km !== null && drive(km, next) ? trip(km, m.activity) : null;
  // The time to leave: its time to be there (a flight's two hours early, "to be there by" as leave says it) less the trip.
  const go = next.by - (t ? t.minutes * MIN : 0);
  const left = Math.round((go - m.now) / MIN);
  // Whether the time to leave is still ahead: one answer, read by her words ("in N min", else "that time has passed") and by annai's line ("Leave by"), so that in the
  // last 30 s before it (left rounds to 0) they agree, as they do either side of it.
  const ahead = go > m.now;
  const by = byWords(next, ', ', next.by);
  const how = t && km !== null ? `, ${kmText(km * 1000)} away in a straight line, about ${t.minutes} min ${t.words}` : '';
  /** @type {string} */
  let time;
  const either = next.ride && t !== null; // where it leaves, or where it goes (comesForThem)
  if (next.stay || either) time = left >= FREE_MIN ? `: about ${left} min before then${t ? ', counting the trip' : ''}` : '';
  else if (t) time = `, to leave by ${hhmm(next, go)}${left >= FREE_MIN ? `: about ${left} min free before then` : ahead ? `, in ${Math.max(1, left)} min` : ': that time has passed'}`;
  else time = m.now >= next.at ? ': it has begun' : left >= FREE_MIN ? `: about ${left} min free before ${by ? 'then' : 'it'}` : ahead ? `, in ${Math.max(1, left)} min` : ': that time has passed';
  // A stay's time is a check-in or a check-out, and annai can't tell: the words claim neither.
  const unsure = fixedWords(false, { unsure: next.unsure });
  const which = next.stay ? ` (a stay's check-in or check-out, ${hhmm(next)}${unsure ? `; ${unsure}` : ''}: annai counts no time to leave for it)` : tag(next, hhmm(next), ...(either ? ['it may come for them: annai counts no time to leave for it'] : []));
  const leave = t && !next.stay && !either && ahead; // a time to leave that has passed is no "Leave by" (her wake says so)
  /* en */
  return {
    text: `${head}; next on the plan: ${quote(name)}${which}${how}${by}${time}${ADD}`,
    at: w.end,
    fallback: [over, `Next on the plan: ${name} at ${hhmm(next)}.`, t ? `About ${t.minutes} min ${t.words}.` : '', leave ? `Leave by ${hhmm(next, go)}.` : ''].filter(Boolean).join(' '),
    say: { event: 'ended', title: w.title, next: nextOf(next, false), ...(t ? { minutes: t.minutes, mode: t.mode } : {}), ...(leave ? { leave: go } : {}) },
    spare: left >= FREE_MIN,
  };
}

/** @type {Record<string, (w: any, m: Moment, mem: Record<string, any>) => number | null>} */
const NEXT = {
  leave: (w, m) => {
    const l = leaving(w, m);
    return l && l.due < w.by ? l.due : null;
  },
  'coming-up': (w, m) => {
    const { due } = comingUp(w, m);
    return due < w.at ? due : null;
  },
  arrived: (w, m, mem) => {
    const t = [mem.since ? insideSince(w, mem) + ARRIVE_INSIDE_MIN * MIN : Infinity, m.stop ? m.stop.since + ARRIVE_STOP_MIN * MIN : Infinity];
    const first = Math.min(...t);
    return first === Infinity ? null : first;
  },
  late: (w, m) => {
    const fix = now(m);
    if (!fix) return null;
    const km = meters(fix, w.place) / 1000;
    if (km > LEG_MAX_KM) return null;
    const t = trip(km, m.activity);
    return Math.max(w.late - WINDOW_MIN * MIN, w.after ?? -Infinity, w.late + (LATE_GRACE_MIN - t.minutes) * MIN + 1000);
  },
  'off-plan': (w) => w.at + OFF_PLAN_AFTER_MIN * MIN,
  linger: (w, m) => (m.stop ? m.stop.since + LINGER_MIN * MIN : null),
  // near has none: it fires on a fix, and while live the clock looks at least once a minute (live.js RECHECK_MS).
  start: (w) => w.at,
  ended: (w) => w.end,
};

/** @type {Record<string, (w: any) => string>} */
/* en */
const DESCRIBE = {
  leave: (w) => `${LEAVE_LEAD_MIN} min before leaving for ${quote(w.title)} at ${hhmm(w)}${byWords(w, ', ', w.by)}`,
  'coming-up': (w) => `${COMING_UP_MIN} min before ${quote(w.title)} at ${hhmm(w)}${w.place ? ', sooner when its place is far' : ''}`,
  arrived: (w) => `on arriving at ${w.place.name} for ${quote(w.title)}`,
  late: (w) => `when running late for ${quote(w.title)} at ${hhmm(w)}${byWords(w, ', ', w.late)}`,
  'off-plan': (w) => `when far from ${quote(w.title)} in the first ${OFF_PLAN_FOR_MIN} min of its time`,
  linger: () => `on stopping ${LINGER_MIN} min somewhere not on the plan`,
  near: (w) => `on coming within ${kmText(w.radius)} of ${w.place.name} for ${quote(w.title)}`,
  start: (w) => `at the start of ${quote(w.title)} at ${hhmm(w)}`,
  ended: (w) => `at the end of ${quote(w.title)} at ${hhmm(w, w.end)}, while there`,
};

/** The plan's trigger type. It isn't for watch_set: the plan sets these itself. @type {import('./triggers.js').TriggerType} */
export const PLAN = {
  type: 'plan', gps: false, summary: '',
  validate: () => /* en */ 'the plan sets its own watches',
  describe: (w) => DESCRIBE[w.event]?.(w) ?? String(w.event),
  check: (w, m, mem) => CHECK[w.event]?.(w, m, mem) ?? null,
  next: (w, m, mem) => NEXT[w.event]?.(w, m, mem) ?? null,
};

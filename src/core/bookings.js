import { kindOf } from './scopes.js';
import { typeForPath } from './paths.js';
// plan.js imports this module too: its names are read only inside functions here, never while the modules load.
import { BOOKING_FILE, record, CARRIERS } from './plan.js';
import { validZone, instantAt, isoInZone, offsetMinutes } from './time.js';

/**
 * Shiori's writes to bookings (spec §4.4, §7.3). There is no confirming step: a booking she writes lists in `unsure` just the fields she
 * isn't sure of (`[]` when none), and only those are marked for the user to check. A booking without the `unsure` key is from before: an
 * unverified one is read as if `unsure` named every part it has (checkOf), until she is told which are right. `status` is annai's own, but for
 * the one word that is hers to write: "cancelled".
 */

/** Whether a booking is cancelled: the traveller said so, and Shiori marked it. Every reader asks here. @param {any} b */
export const cancelled = (b) => b?.status === 'cancelled';

/**
 * What Shiori is told to do with a booking she reads (a hand-over, a photo from the camera button, and files added on the trip screen). The sentence on photos:
 * a date washed out by a fold was marked in 1 of 22 runs without it (wrong in 20, as fact), in 2 of 2 with it, still read wrong (Gemini 3.5 Flash-Lite, 2026-12-24).
 */
/* en */ export const FILE_BOOKING = "If one is a booking (a confirmation, ticket, Wallet pass or reservation), read it, write a booking in /trip/bookings/ with source set to its path and unsure listing just the fields you are not sure of (an empty list when you are sure of them all), add the fixed plan items it implies with booking set to the booking's path, and ask only about the fields in unsure. In a photo, name in unsure every date, time, name or code that could be read another way. A confirmation of several flights, trains, ferries or other rides is a booking for each, with the confirmation code on each. Files that tell of the same booking, as a mail and what was attached to it, are one booking; a plan item annai made from its calendar gets that booking's path, not a second item.";

/** A booking's own fields, besides those in its `fields` object, that `unsure` may name. */
export const TOP = ['title', 'start', 'end', 'place', 'confirmation', 'cost'];

/**
 * Whether a value is there: not null, no blank text, and a list or an object only when one of its items is (`['']` and a place `{ name: ' ' }`
 * are not). The one rule for a booking's own fields and the keys of `fields`: what is marked (checkOf) and what the details draw (format.js
 * bookingFacts, which draws a list's items that are there, and a place by its name or its address). @param {unknown} v @returns {boolean}
 */
export const there = (v) => v !== undefined && v !== null && !(typeof v === 'string' && !v.trim()) && !(typeof v === 'object' && !(Array.isArray(v) ? v : Object.values(v)).some(there));

/**
 * Whether a booking has a value of its own for one of its own fields (TOP): its place by its name or its address, as the details draw it (a
 * name of spaces with only coordinates is not there), any other by its value. A name that is no such field: false.
 * @param {any} b @param {string} k @returns {boolean}
 */
const ownPart = (b, k) => TOP.includes(k) && (k === 'place' ? there(b.place?.name) || there(b.place?.address) : there(b[k]));

/** Whether a booking has a value for a part: its own, or its detail of that name in `fields`. @param {any} b @param {string} k @returns {boolean} */
const hasPart = (b, k) => ownPart(b, k) || (Object.hasOwn(record(b.fields) ?? {}, k) && there(b.fields[k]));

/** A place's name and address as one text, as unalias files an end's place: each as written, an address that is the name once. @param {string[]} parts */
const joined = (parts) => [...new Set(parts)].join(', ');

/**
 * Whether a booking's drop-off (`fields.dropoff`) names its own place: all it says (its text, or an object's name and address) is the
 * place's name, its address, or the two joined as unalias files an end's place, trimmed, in the case written. The one answer, read by the
 * Plan's Return row, the details and the check, which see the whole stored record (unalias sees only the write): a car returned where it was
 * picked up returns at its place, with no Drop-off line repeating it. A name that is the place's beside another address is elsewhere.
 * @param {any} b @returns {boolean}
 */
export function dropsAtPlace(b) {
  const place = record(b?.place);
  const drop = record(b?.fields)?.dropoff;
  if (!place) return false;
  const text = (/** @type {unknown} */ x) => (typeof x === 'string' && x.trim() ? [x] : []);
  const own = [...text(place.name), ...text(place.address), joined([...text(place.name), ...text(place.address)])].map((x) => x.trim());
  const says = (typeof drop === 'string' ? [drop] : record(drop) ? [drop.name, drop.address] : []).filter(there);
  return says.length > 0 && says.every((x) => typeof x === 'string' && own.includes(x.trim()));
}

/**
 * Other words a model wrote in `unsure` for a part (test talks with photos, 2026-12-24 and 25: each marked nothing), read as that part unless
 * the booking has a detail of the very name; whole names only. An `address` is the place's; a `date`, a `time` and a `start.at` the start's (a
 * fold over a dinner's date, named `date`, left the wrong day standing as fact); a `booking_ref` the confirmation number's. A `departure time`
 * is read as `departure` is, by the booking's kind (fieldOf).
 */
const SAID = /** @type {Record<string, string>} */ ({ address: 'place', date: 'start', time: 'start', 'start.at': 'start', 'departure time': 'departure', booking_ref: 'confirmation' });

/**
 * What of a booking the screens mark for the user to check: the names in `unsure` of fields it has (its own, or keys of `fields`, as
 * written or with `fields.` in front: a model wrote `fields.total`), once each. A key of `fields` named like one of its own fields is that
 * part when the booking has none of its own (a model wrote `fields.place`), and the same part, marked once, when it has (the details draw
 * one line for it, bookingFacts); so is a drop-off that names
 * the booking's own place (dropsAtPlace), which the details draw as its Place line alone. A name for a time (every name in TIMES, read for
 * every kind but a restaurant or an event: a flight's `checkin` is its start, as unalias reads it; never `dropoff` and its spellings, a
 * place too) marks the part it stands for (fieldOf) where the booking has it, its own or a detail named like it (the details draw that
 * detail as the part's line when the part draws nothing: a flight with `fields.start` draws "Departs: <the detail>", her `departure`'s
 * time) and no detail of the name's own (a blank one is none), whoever stored it and however its time was written; nothing is written
 * back. A restaurant's or an event's names from TIMES are read as written: one marks nothing unless a detail has that name (a known
 * limitation, docs/limitations.md: "written with only an arrival"). A record from before (no `unsure` key) not confirmed reads as if
 * `unsure` named every part it has: its own fields that `unsure` may name, then the keys of `fields`, through the same rule as a new
 * booking. Reading only: nothing is stored, so the file keeps no `unsure` until she writes one (booking-say's round 4: a mark of the whole
 * booking was a second answer for one old shape, and every reader carried a branch for it). Anything odd marks nothing, and nothing throws.
 * A part `unsure` names that the booking has no value for is marked too, where canMiss says so (missingOf): Shiori couldn't read it, or it
 * isn't on the paper, and left it out. A few other words for a part are read as that part (SAID).
 * @param {any} b @returns {{ fields: string[] }}
 */
export function checkOf(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { fields: [] };
  const extra = b.fields && typeof b.fields === 'object' && !Array.isArray(b.fields) ? b.fields : {};
  const named = 'unsure' in b ? b.unsure : b.status !== 'confirmed' ? [...TOP, ...Object.keys(extra)] : [];
  if (!Array.isArray(named)) return { fields: [] };
  const has = (/** @type {string} */ k) => hasPart(b, k);
  const atPlace = dropsAtPlace(b);
  const readsTimes = b.kind !== 'restaurant' && b.kind !== 'event';
  /** @type {string[]} */
  const fields = [];
  for (const name of named) {
    let k = typeof name === 'string' && !has(name) ? name.replace(/^fields\./, '') : name;
    if (typeof k === 'string' && Object.hasOwn(SAID, k) && !has(k)) k = SAID[k];
    if (k === 'dropoff' && atPlace) k = 'place';
    if (readsTimes && typeof k === 'string' && !has(k) && !/^drop/i.test(k)) k = fieldOf(k, b.kind) ?? k;
    if (typeof k !== 'string' || fields.includes(k)) continue;
    if (has(k) || (named === b.unsure && canMiss(k, b.kind))) fields.push(k);
  }
  return { fields };
}

/**
 * Whether a part with no value is marked as missing: one annai has words for, by its own name (a key of her own says nothing with no value beside
 * it, and another name for a part, OWN, is not read as missing by itself). An end only where her naming it means the paper has one: a stay's
 * check-out (18 named, all printed and unreadable, 2026-12-24), a hired car's return, and a flight's arrival (with the instructions' word of
 * 2026-12-28: named in 4 of 4 runs where printed and smudged, 2 of 16 where not printed). A train, a ride, a tour or a dinner often prints none, and
 * she names it all the same (a train's in 3 of 4 runs; in 368 test talks a ferry's 15 times, a tour's 5, a restaurant's 1, none printed; not run again since that word). Never the nights,
 * which annai counts. @param {string} k @param {unknown} kind
 */
const canMiss = (k, kind) => (k === 'end' ? ['lodging', 'car', 'flight'].includes(String(kind)) : k !== 'nights' && !Object.hasOwn(OWN, k) && partWords(k, kind) !== OTHER);

/** The parts checkOf marks that the booking has no value for: the screens draw them as missing, to fill in. @param {any} b @returns {string[]} */
export const missingOf = (b) => checkOf(b).fields.filter((k) => !hasPart(b, k));

/**
 * A booking's parts as a model is told them: by what each is, never the field's name, which a model says, translated (「未確認」, 2026-11-14).
 * Its times by its kind, as people say them (the user's words, 2026-11-14: "how people will actually say"): the screens' own words for what
 * carries the traveller (a flight, a train or a ride: Departs, Arrives) and a stay (Check-in, Check-out), and for a car the Plan's (Pick up,
 * Return), though the booking screen says Starts and Ends there. Only annai's own words, from its own tables: a key of `fields` is the booking's text, which can hold a
 * line break, brackets or 40,000 characters, so a key annai has no words for is one phrase and never itself (booking-say's fix 3). The keys of
 * `fields` here are the details screen's (format.js FIELD_WORDS), each named as its label there, so the user finds the line she asks about.
 */
/* en */ const TIME_PARTS = /** @type {Record<string, [string, string]>} */ ({ lodging: ['the check-in time', 'the check-out time'], car: ['the pick-up time', 'the return time'] });
/** What carries the traveller (plan.js CARRIERS: a flight, a train, a ferry, a bus or a coach) leaves and arrives. */
/* en */ const CARRIED = /** @type {[string, string]} */ (['the departure time', 'the arrival time']);
/* en */ const PARTS = /** @type {Record<string, string>} */ ({
  title: 'the name', confirmation: 'the confirmation number', place: 'the place', cost: 'the cost', // its own fields (TOP)
  flight: 'the flight number', from: 'where it leaves from', to: 'where it arrives', class: 'the cabin', nights: 'the number of nights',
  pickup: 'the pick-up place', dropoff: 'the drop-off place', party: 'the party size', travellers: 'the travellers', bags: 'the bags',
  terminal: 'the terminal', gate: 'the gate', train: 'the train', car: 'the car',
  // Inside the bags, and a leg's meal (booking-next: the keys the details drew in English).
  checked: 'the checked bags', carry_on: 'the carry-on bags', meal: 'the meal',
  // The names annai files into `fields` itself (EXTRAS; `total` and `price` a cost she gave in words; `arrival` is the word a model writes
  // itself, a place or a time: "the arrival" fits both), and her instructions' example (`rooms`).
  notes: 'the notes', room: 'the room', phone: 'the phone number', guests: 'the guests', passengers: 'the passengers', airline: 'the airline',
  company: 'the company', seat: 'the seat', flights: 'the flights', arrival: 'the arrival', total: 'the total', price: 'the price',
  rooms: 'the number of rooms',
});
/** The parts that are plural, so a model reads "were", not "was" (a plural noun read with "was" is English that a model takes as a slip). */
/* en */ const MANY = new Set(['the travellers', 'the bags', 'the notes', 'the guests', 'the passengers', 'the flights', 'the checked bags', 'the carry-on bags']);
/** What any other key is: its text is the booking's, and never goes into annai's words. */
/* en */ const OTHER = 'some other detail';

/** One part of a booking in words. @param {string} key @param {unknown} kind */
function partWords(key, kind) {
  /* en */ if (key === 'start' || key === 'end') return (CARRIERS.has(String(kind)) ? CARRIED : TIME_PARTS[String(kind)] ?? ['the start time', 'the end time'])[key === 'start' ? 0 : 1];
  return Object.hasOwn(PARTS, key) ? PARTS[key] : OTHER;
}

/**
 * What a model is shown of a booking's check, beside it: what the screens mark (checkOf), never the `status` word, which Koe translated
 * (「未確認」 on bookings with nothing to check, 2026-11-14). It names each part marked, as the screens mark each beside its value, so she can
 * say which to check: an old booking's parts too, with no phrase for the whole booking (a phrase for the whole record hides which part to
 * check). Of a part with no value (missingOf) she is told that nothing is written for it: "still missing" read as something to ask for again
 * at each read. Nothing when nothing is marked, as for a confirmed one. @param {any} b
 */
export function checkWords(b) {
  const gone = missingOf(b);
  const parts = [...new Set(checkOf(b).fields.filter((k) => !gone.includes(k)).map((k) => partWords(k, b.kind)))]; // the other-detail phrase once, however many keys
  // With several parts the verb agrees with the last, as it does after "or".
  /* en */ const doubt = parts.length ? `not sure ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} or ${parts.at(-1)}` : parts[0]} ${MANY.has(parts.at(-1) ?? '') ? 'were' : 'was'} read right` : '';
  /* en */ return [doubt, gone.length ? `nothing is written for ${gone.map((k) => partWords(k, b.kind)).join(' and ')}` : ''].filter(Boolean).join('; ');
}

/** A trip's booking record. @param {string} scope @param {string} path */
export function isBookingPath(scope, path) {
  return kindOf(scope) === 'trip' && BOOKING_FILE.test(path);
}

/**
 * What a model reads after a booking's file, apart from its JSON: the check the screens mark, in words (checkWords), so she never works it out
 * from the fields (a missing `unsure` and an empty one read alike to a model). Nothing when nothing is marked or it is no booking's record. Used
 * by the two tools that show a booking's file whole, the files plugin's `read` and `read_trip`; not by a write, a patch or a search (their
 * results show no file, so a booking she wrote with `unsure` comes back with no note: FILE_BOOKING and her instructions say what she asks then,
 * and their no-note line is of a booking she read). @param {string} scope @param {string} path @param {string} text its text
 */
export function checkNote(scope, path, text) {
  if (!isBookingPath(scope, path)) return '';
  let booking;
  try {
    booking = JSON.parse(text);
  } catch {
    return '';
  }
  const words = checkWords(booking);
  /* en */ return words ? `(annai marks this booking for the user to check: ${words}.)` : '';
}


/**
 * Other names models write a booking's fields under (a small model wrote checkin, pickup, flights, name, total). Times go to start and
 * end; a location and an address are the place; a total or price with an amount and currency is the cost; the details models also write
 * at the top level are kept in fields, where anything reads them.
 */
/** The names for a time of arriving and of leaving (a stay reads them the other way round than a carrier: fieldOf). */
const ARRIVING = ['arrive', 'arrival'];
const LEAVING = ['depart', 'departure'];
const TIMES = /** @type {Record<string, string>} */ ({
  checkin: 'start', check_in: 'start', checkIn: 'start', pickup: 'start', pick_up: 'start', pickUp: 'start', depart: 'start', departure: 'start',
  checkout: 'end', check_out: 'end', checkOut: 'end', dropoff: 'end', drop_off: 'end', dropOff: 'end', return: 'end', arrive: 'end', arrival: 'end',
});
/**
 * The field a time written under another name stands for, by the booking's kind: leaving starts and arriving ends, except for a stay, as a
 * hotel's confirmation says it: the arrival is the check-in and the departure the check-out (they were swapped). A car or a tour filed as
 * "other" moves the traveller, so it keeps leaving as the start. A restaurant's or an event's arrival is its end too: a write can't tell
 * a table's arrival from a tour's departure, so it never guesses a start (docs/limitations.md). @param {string} key @param {unknown} kind
 * @returns {string | undefined}
 */
const fieldOf = (key, kind) => (kind === 'lodging' && ARRIVING.includes(key) ? 'start' : kind === 'lodging' && LEAVING.includes(key) ? 'end' : TIMES[key]);
const COSTS = ['total', 'price'];
const EXTRAS = ['notes', 'room', 'phone', 'guests', 'passengers', 'airline', 'company', 'seat', 'flight', 'flights'];
const ALIASES = [...Object.keys(TIMES), 'name', 'location', 'address', ...COSTS, ...EXTRAS];
/* en */ const WHEN = '{ "at": "YYYY-MM-DDTHH:MM:SS±HH:MM", "tz": "<IANA zone>" }';
/** The format's field an alias stands for, and how that field is written (for the refusal of an edit that adds one). */
const OWN = /** @type {Record<string, [string, string]>} */ ({
  ...Object.fromEntries(Object.entries(TIMES).map(([k, to]) => [k, [to, WHEN]])),
  /* en */ name: ['title', 'text'], location: ['place', '{ "name": "...", "address": "..." }'], address: ['place', '{ "name": "...", "address": "..." }'],
  /* en */ ...Object.fromEntries(COSTS.map((k) => [k, ['cost', '{ "amount": 245, "currency": "EUR" }']])),
});
/* en */ const NO_END = `The last leg's arrival isn't written as a date with a time (YYYY-MM-DDTHH:MM), so the booking has no arrival time now: when you know when it arrives, write end as ${WHEN}.`;
/** @param {boolean} end whether the end is left out with it @returns {string} */
const noStart = (end) => /* en */ `The first leg's departure isn't written as a date with a time (YYYY-MM-DDTHH:MM), so the booking has no start${end ? ' or end' : ''} now: when you know when it leaves${end ? ' and arrives' : ''}, write start${end ? ' and end' : ''} as ${WHEN}.`;
/* en */ const NO_LEGS_TIMES = `The legs' times are kept as written and set no start or end for this booking (only a flight, train, ferry, bus or coach takes them from its legs): when it has no start or end of its own, write them as ${WHEN}.`;
/* en */ const LONE_LEG = `The leg's times are kept in flights and moved no start or end of the booking (in a patch, only a list of legs does): if it has none, or they changed, write start and end as ${WHEN}.`;
const AT = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|([+-])(\d{2}):(\d{2}))?$/;

/**
 * A date with a time as it is written: trimmed, a space read as the T, and a day that exists (Nov 31 is none, as Date.parse would read it
 * as Dec 1) with an hour under 24 and a minute and second under 60; null for anything else. `at` is that text, and `m` its parts: [1] the
 * day, [2] the hour, [3] the minute, [4] the second, [5] the Z or the offset when there is one, [6] its sign, [7] and [8] its hours and minutes.
 * The one reading of it: a write's time is read by it (timeOf, which also refuses an offset out of range), and the details draw a flight leg's times by it (format.js bookingFacts), so
 * what is read and what is drawn as a time never differ. Its zone is not read: that is the caller's, from where it came.
 * @param {unknown} v @returns {{ at: string, m: RegExpExecArray } | null}
 */
export function written(v) {
  const at = typeof v === 'string' ? v.trim().replace(' ', 'T') : '';
  const m = AT.exec(at);
  const day = m ? Date.parse(`${m[1]}T00:00Z`) : NaN;
  const real = m && Number.isFinite(day) && new Date(day).toISOString().startsWith(m[1]) && +m[2] < 24 && +m[3] < 60 && +(m[4] ?? 0) < 60;
  return m && real ? { at, m } : null;
}
/** Whether a leg's departure or arrival, as given (text, or an object with its `at` or `time`), is a date with a time (`written`). @param {unknown} v */
const timed = (v) => {
  const o = record(v);
  return Boolean(written(o ? o.at ?? o.time : v));
};
/** Whether a leg gives a departure or an arrival that is a date with a time. @param {unknown} leg */
const timedLeg = (leg) => {
  const o = record(leg);
  return o != null && [o.departure, o.depart, o.arrival, o.arrive].some(timed);
};

/**
 * A time written under another name, or a start or end written as { at, tz }, as the format's { at, tz }: a string, or { at } (or { time })
 * with its own tz; its zone from beside it, else the trip's only one, which what carries the traveller (CARRIERS) never takes. It leaves in
 * one place and arrives in another, so the zone beside a departure (a top-level tz, a leg's tz) serves the departure only: an arrival takes
 * its own { tz } (an offset says no zone) or is refused asking for it. Refused in words when it is no real date and time, its zone isn't
 * known, or its offset isn't its zone's at that moment.
 * @param {string} name what it was written as @param {unknown} v @param {unknown} beside the zone written beside it
 * @param {string[]} zones the trip's @param {string} to the field it stands for @param {boolean} far a flight's, train's or ride's (CARRIERS)
 */
function timeOf(name, v, beside, zones, to, far) {
  const o = record(v);
  const raw = o ? o.at ?? o.time : v;
  const arrives = far && to === 'end';
  const tz = [o?.tz, arrives ? '' : beside, !far && zones.length === 1 ? zones[0] : ''].find((z) => typeof z === 'string' && z) ?? '';
  /* en */ const how = `write ${to} as ${WHEN}${name.includes('[') || name === to ? '' : ` in place of ${name}`}`;
  const w = written(raw);
  // "+25:00" and "-08:60" fit the pattern but are no instant (instantAt: NaN), as is a year before 1000.
  /* en */ if (!w || !Number.isFinite(instantAt(w.at, 'UTC'))) throw new Error(`${name} ${JSON.stringify(raw ?? null)} isn't a date with a time: ${how}.`);
  const { at, m } = w;
  /* en */ if (tz && !validZone(tz)) throw new Error(`${name} ${JSON.stringify(raw)} is in ${JSON.stringify(tz)}, no time zone annai knows: write its IANA name (Area/City).`);
  if (!validZone(tz)) {
    /* en */ const why = arrives ? ` (the time of a flight, a train, a ferry, a bus or a coach is in the place it leaves or arrives, and an arrival can be in another time zone than the departure, so the arrival needs a tz of its own)` : far ? ` (the time of a flight, a train, a ferry, a bus or a coach is in the place it leaves or arrives, so the trip's time zone isn't assumed)` : zones.length > 1 ? ` (this trip has ${zones.join(', ')})` : '';
    /* en */ throw new Error(`${name} ${JSON.stringify(raw)} has no time zone annai knows${why}: ${how}.${/^flights\+?\[/.test(name) ? (arrives ? ' Give the arrival its own "tz": the leg\'s "tz" is the zone it leaves in.' : ' Or give the leg a "tz".') : ''}`);
  }
  if (!m[5]) return { at: isoInZone(instantAt(at, tz), tz), tz };
  const given = m[6] ? (m[6] === '-' ? -1 : 1) * (+m[7] * 60 + +m[8]) : 0;
  // A clock time the zone skips that day (the spring jump) is said as such, with the time instantAt reads it as (moved on by the gap).
  const wall = `${m[1]}T${m[2]}:${m[3]}`, next = isoInZone(instantAt(wall, tz), tz);
  /* en */ if (given !== offsetMinutes(Date.parse(at), tz)) throw new Error(/^[+-]/.test(tz) ? `${name} ${JSON.stringify(raw)} has another offset than its zone, the fixed offset ${tz}; name the place's zone: ${how}.` : next.startsWith(wall) ? `${name} ${JSON.stringify(raw)} has an offset ${tz} doesn't have then (it is ${isoInZone(Date.parse(at), tz).slice(-6)}): ${how}.` : `${name} ${JSON.stringify(raw)} is a time the clocks in ${tz} skip that day: write ${next}.`);
  return { at, tz };
}

/** "1,245.00 USD", "USD 12.5" or { amount, currency } as the format's cost, or null: a comma only groups thousands. @param {unknown} v */
function costOf(v) {
  const o = record(v);
  let [amount, currency] = o ? [o.amount, o.currency] : [];
  const m = typeof v === 'string' ? /^\s*([A-Za-z]{3})?\s*([\d,.]+)\s*([A-Za-z]{3})?\s*$/.exec(v) : null;
  if (m && Boolean(m[1]) !== Boolean(m[3])) [amount, currency] = [m[2], m[1] ?? m[3]];
  const ok = typeof amount === 'string' && /^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(amount.trim());
  const n = typeof amount === 'number' ? amount : ok ? Number(amount.replaceAll(',', '')) : NaN;
  return Number.isFinite(n) && typeof currency === 'string' && /^[A-Za-z]{3}$/.test(currency) ? { amount: n, currency: currency.toUpperCase() } : null;
}

/** The same value, objects in any key order (the plan's swap, which finds the entry a tap drew, reads it too). @param {unknown} a @param {unknown} b @returns {boolean} */
export function eq(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => eq(x, b[i]));
  const [p, q] = [record(a), record(b)];
  return p && q ? Object.keys(p).length === Object.keys(q).length && Object.keys(p).every((k) => Object.hasOwn(q, k) && eq(p[k], q[k])) : Object.is(a, b);
}

/**
 * The same value, or the same time (its instant and zone) written two ways. A time with no offset is read in the zone it is written in
 * (instantAt, the reading every screen uses), never the phone's, so whether two times conflict is the same on every phone.
 * @param {unknown} a @param {unknown} b
 */
function same(a, b) {
  const [p, q] = [record(a), record(b)];
  return eq(a, b) || Boolean(p && q && typeof p.at === 'string' && typeof q.at === 'string' && p.tz === q.tz && validZone(p.tz) && instantAt(p.at, p.tz) === instantAt(q.at, q.tz));
}

/**
 * A start or end written as stored ({ at, tz }), a plan item's too, gets the check a booking's other names for them get (timeOf: a real date
 * and time, a zone annai knows, an offset that zone has then): one rule, one wording. Only a time this write changes is checked: `next` is as
 * it will be stored (a patch merged in, so a patch of `at` alone meets the stored zone), and one it leaves alone or carries back as it was is
 * never refused (it may be the user's own, or older). A real date and time with no offset, in a zone annai knows, passes here: the format check refuses it.
 * Then their order, when either changes: an end before its start is refused (a round trip's arrival and departure under one booking came out with Nov 25 for
 * its start and Nov 20 for its end; a night show with one date on both was drawn to 00:45 and over at 22:30). Instants, each in its own zone.
 * @param {unknown} before as stored, or undefined @param {unknown} next as it will be stored @param {{ booking?: boolean }} [o] a booking's: its own words
 */
export function checkTimes(before, next, { booking = false } = {}) {
  const [old, now] = [record(before), record(next)];
  const changed = ['start', 'end'].filter((k) => !same(now?.[k], old?.[k]));
  for (const k of changed) {
    const time = record(now?.[k]);
    if (typeof time?.at === 'string' && typeof time.tz === 'string') timeOf(k, time, undefined, [], k, false);
  }
  const [start, end] = [record(now?.start), record(now?.end)];
  const [from, to] = [start, end].map((x) => (validZone(x?.tz) ? instantAt(x?.at, x?.tz) : NaN));
  if (!(changed.length && to < from)) return;
  /* en */ throw new Error(`end ${JSON.stringify(end?.at)} is before start ${JSON.stringify(start?.at)}, so nothing was written: ${booking
    ? "a booking ends after it starts. Check each date against the booking (an overnight trip arrives on the next day's date), and write a round trip's two ways as two bookings."
    : "a plan item ends after it starts. What goes on past midnight ends on the next day's date; to move an item, give its start and its end together."}`);
}

/**
 * This write's own keys, written under other names, renamed to the format's own before it is stored: the write tool's whole value, or the
 * patch tool's changes (with append, "notes+" too). What is stored is never read or changed here, so this write wins over it. A key the
 * booking schema in force lists is never renamed. An alias and the field it stands for, given differently, are refused naming both; a
 * time is refused in words when it can't be read (timeOf). What it leaves out that Shiori must hear of goes into `notes`, for the result.
 * @param {any} own @param {{ zones?: string[], schema?: any, kind?: unknown, append?: boolean, notes?: string[] }} [o] the trip's time
 * zones; the booking schema in force; the stored booking's kind, if this write doesn't give one; a patch's appends; the result's notes
 * @returns {any}
 */
export function unalias(own, { zones = [], schema, kind, append = false, notes = [] } = {}) {
  const listed = record(record(schema)?.properties) ?? {};
  const base = (/** @type {string} */ k) => (append && k.endsWith('+') && EXTRAS.includes(k.slice(0, -1)) ? k.slice(0, -1) : k);
  const isAlias = (/** @type {string} */ k) => ALIASES.includes(base(k)) && !Object.hasOwn(listed, base(k));
  // A null alias in a patch deletes its own field and the alias key as stored; in a whole write, a null is the same as not there (but
  // unsure: the format check says what is wrong with it, so a booking never silently loses its marking list).
  const gone = record(own) ? Object.keys(own).filter((k) => own[k] === null && (append ? isAlias(k) : k !== 'unsure')) : [];
  const keys = record(own) ? Object.keys(own).filter((k) => isAlias(k) && own[k] !== null) : [];
  if (!keys.length && !gone.length) return own;
  const out = { ...own };
  for (const k of [...keys, ...gone]) delete out[k];
  const what = own.kind ?? kind;
  /** @param {string} k a time alias @returns {string} the field it stands for, by this booking's kind */
  const field = (k) => fieldOf(k, what) ?? '';
  // A flight's, a train's or a ride's times are in the place it leaves or arrives: the trip's only zone says nothing about them.
  const far = CARRIERS.has(what);
  const besideKey = ['tz', 'timezone'].find((k) => typeof own[k] === 'string');
  const beside = besideKey && own[besideKey];
  // A fields that isn't an object is the format check's to refuse: nothing is filed into it, and its aliases stay as written.
  const fields = out.fields === undefined ? {} : record(out.fields) && { ...out.fields };
  /** @type {Record<string, string>} unsure's names for them, as stored */
  const named = {};
  /** @type {Set<string>} aliases kept as written, for the format check to refuse */
  const kept = new Set();
  /** @param {string} alias @param {string} to "start", or "fields.dropoff" @param {unknown} v */
  const put = (alias, to, v) => {
    const sub = to.startsWith('fields.') ? to.slice(7) : '';
    if (sub && !fields) return void (kept.add(alias), (out[alias] = own[alias]));
    const at = sub ? fields : out;
    /* en */ if (at[sub || to] != null && !same(at[sub || to], v)) throw new Error(`${alias} and ${to} are both given and differ: keep one and remove the other.`);
    at[sub || to] = v;
    named[alias] = sub || to;
  };
  /** @type {[string, string, unknown][]} the place's parts, in order, as [alias, key of place, value]: a pick-up's place, a location, an address */
  const parts = [];
  /** @param {string} alias @param {unknown} v a name or address, or an object with the place's keys @param {string} key what a string is */
  const note = (alias, v, key) => void (record(v) ? Object.entries(/** @type {object} */ (v)).forEach(([x, y]) => parts.push([alias, x, y])) : parts.push([alias, key, v]));
  // The key of `fields` an end's place is filed under: a car's is its drop-off, an arrival's is where it arrives (`to`, read "To", 到着地:
  // `arrival` is the word for a time, "Arrival" 到着, which the details draw beside it as "Arrives").
  /** @param {string} alias an end's alias @returns {string} */
  const placeKey = (alias) => (/^arriv/.test(alias) && what !== 'car' ? 'to' : 'dropoff');
  for (const k of keys.filter((x) => Object.hasOwn(TIMES, x))) {
    const to = field(k);
    put(k, to, timeOf(k, own[k], beside, zones, to, far));
    const o = record(own[k]);
    if (!o) continue;
    // A blank name or address says nothing (`there`, the one rule for it): it never replaces the stored one, and joins nothing.
    const name = [o.location, o.place].find(there);
    if (to === 'start') {
      if (name !== undefined) note(k, name, 'name');
      if (there(o.address)) note(k, o.address, 'address');
    } else {
      // An end's place, whatever is booked (a stay's check-out too), filed whole and compared with nothing: dropsAtPlace reads it where the
      // stored place is known, so a drop-off that names the booking's own place draws no line. A name and an address are one text, or, when the
      // name is an object (with its position) that has no address, the object with the address in it (a list of the two left the Plan's Return
      // row with no place); a part that isn't text is otherwise kept as written.
      const sides = [name, o.address].filter(there);
      const [one, two] = sides;
      const into = sides.length === 2 && record(one) && typeof two === 'string' && !there(record(one)?.address);
      const where = sides.every((x) => typeof x === 'string') ? joined(/** @type {string[]} */ (sides)) : into ? { ...record(one), address: two } : sides.length > 1 ? sides : one;
      if (sides.length) {
        put(k, `fields.${placeKey(k)}`, where);
        named[k] = 'end'; // unsure's name for it is its time's, as before
      }
    }
  }
  const fk = keys.find((k) => base(k) === 'flights');
  // A lone value is a list of one leg: any under `flights+`, and in a whole write one that is text or has a time (one with no time sets nothing, and read as a leg it was
  // refused). A patch's `flights` is merged into the stored leg, which isn't seen here, so it moves no time, and one with a time says so (docs/limitations.md). A blank one is none.
  const legs = fk ? (Array.isArray(own[fk]) ? own[fk] : (fk.endsWith('+') || (!append && (timedLeg(own[fk]) || typeof own[fk] === 'string'))) && there(own[fk]) ? [own[fk]] : []) : [];
  if (append && fk === 'flights' && far && timedLeg(own[fk]) && (out.start == null || out.end == null)) notes.push(LONE_LEG);
  // Only what carries the traveller (far) has its times from its legs: any other booking's are its own, so legs given to one are kept as
  // written and move nothing; a leg with a time says so (NO_LEGS_TIMES).
  if (fk && legs.length && !far && legs.some(timedLeg)) notes.push(NO_LEGS_TIMES);
  if (fk && legs.length && far) {
    // A flight leaves with its first leg and arrives with its last, unless this write says when; the legs are kept as written. A leg's tz is
    // where it leaves: the arrival takes only its own, or is refused. A last leg whose arrival is no date with a time (`written`: none, an
    // airport, a clock alone, a date and a time annai can't read) gives a flight no end: none stored, a patch's stored one (a leg before's)
    // removed, and the result says so (notes).
    const [first, last, n] = [record(legs[0]), record(legs[legs.length - 1]), legs.length - 1];
    if (out.start == null && fk === 'flights' && first) put(fk, 'start', timeOf('flights[0].departure', first.departure ?? first.depart, first.tz ?? beside, zones, 'start', true));
    // A whole write whose first leg is text gives no start (as on main), and the result says so whatever else the write gives. An end with
    // no start is on no day of the Plan, so none is read from the last leg (the note says so); her own end is kept. A patch keeps its start.
    const noFirst = !append && !first && out.start == null;
    const arrival = last?.arrival ?? last?.arrive;
    if (noFirst) notes.push(noStart(out.end == null && timed(arrival)));
    if (out.end == null) {
      if (!timed(arrival)) {
        if (append) out.end = null;
        notes.push(NO_END);
      } else if (!noFirst) put(fk, 'end', timeOf(`${fk}[${n}].arrival`, arrival, undefined, zones, 'end', true));
    }
  }
  for (const k of ['location', 'address']) if (keys.includes(k) && there(own[k])) note(k, own[k], k === 'address' ? 'address' : 'name');
  // In a patch a null address is the place's address null, and a null location is no place.
  const wipe = append && gone.includes('location');
  if (append && gone.includes('address')) parts.push(['address', 'address', null]);
  if (wipe || out.place === null) {
    const live = parts.find((x) => x[2] !== null)?.[0];
    const [a, b] = wipe ? ['location', live ?? (out.place != null ? 'place' : '')] : [live ?? '', 'place'];
    /* en */ if (a && b) throw new Error(`${a} and ${b} are both given and differ: keep one and remove the other.`);
    out.place = null;
  } else if (parts.length) {
    // The place's parts merge into the place this write gives, as a merge patch would; what the stored place keeps or loses is
    // shioriBooking's to say, who sees it. A second name is the address of an alias-made one.
    const place = { ...(record(out.place) ?? {}) };
    /** @type {Record<string, string>} */
    const from = Object.fromEntries(Object.keys(place).map((x) => [x, 'place']));
    for (const [k, key0, v] of parts) {
      named[k] = Object.hasOwn(TIMES, k) ? field(k) : 'place';
      const key = key0 === 'name' && typeof v === 'string' && place.name !== undefined && place.name !== v && from.name !== 'place' ? 'address' : key0;
      /* en */ if (place[key] !== undefined && !eq(place[key], v)) throw new Error(`${k} and ${from[key]} are both given and differ: keep one and remove the other.`);
      [place[key], from[key]] = [v, from[key] ?? k];
    }
    const title = [own.title, own.name].find((x) => typeof x === 'string' && x.trim());
    if (!append && place.name === undefined && title) place.name = title;
    out.place = place;
  }
  for (const k of keys) {
    const cost = COSTS.includes(k) && costOf(own[k]);
    if (k === 'name') put(k, 'title', own[k]);
    else if (cost) {
      put(k, 'cost', cost);
      if (append && fields) fields[k] ??= null; // a total kept in words before goes, now it is a cost
    }
    else if (COSTS.includes(k) || EXTRAS.includes(base(k))) put(k, `fields.${k}`, own[k]);
  }
  for (const k of append ? gone.filter((x) => !x.endsWith('+')) : []) {
    const to = (Object.hasOwn(TIMES, k) ? field(k) : '') || (k === 'name' ? 'title' : COSTS.includes(k) ? 'cost' : EXTRAS.includes(k) ? `fields.${k}` : '');
    out[k] = null;
    if (to.startsWith('fields.')) {
      if (fields) fields[to.slice(7)] ??= null;
    } else if (to) out[to] ??= null;
    if (COSTS.includes(k) && fields) fields[k] ??= null;
  }
  // A renamed key of a patch also nulls its own name, so a copy stored under it goes at once ("+" only appends: it never deletes).
  if (append) for (const k of keys) if (!k.endsWith('+') && !kept.has(k)) out[k] = null;
  if (fields && Object.keys(fields).length) out.fields = fields;
  if (besideKey && (legs.length || keys.some((k) => Object.hasOwn(TIMES, k)))) delete out[besideKey];
  /** @param {unknown} n */
  const renamed = (n) => (typeof n === 'string' && Object.hasOwn(named, n) ? named[n] : n);
  if (Array.isArray(out.unsure)) out.unsure = [...new Set(out.unsure.map(renamed))];
  if (append && out['unsure+'] != null) out['unsure+'] = Array.isArray(out['unsure+']) ? [...new Set(out['unsure+'].map(renamed))] : renamed(out['unsure+']);
  return out;
}

/** "Cancelled" as models spell it. */
export const CANCELLED = /^\s*cancell?ed\s*$/i;

/** A start's instant, NaN where there is none. @param {any} t */
const instantOfStart = (t) => instantAt(t?.at, validZone(t?.tz) ? t.tz : 'UTC');
/** Whether a start that was there is now another instant; the same one written in another zone or offset isn't, nor one filled in. @param {any} a @param {any} b */
const startMoved = (a, b) => Math.abs(instantOfStart(a) - instantOfStart(b)) > 0;

/**
 * What to store when Shiori writes a booking: the value as it will be read (other names already renamed by unalias), or a refusal in
 * words. `status` is annai's own: `confirmed` where the stored booking is confirmed (with no confirming step, nothing would clear it
 * again), else `unverified`, whatever she gave or left out, and the result says so when she gave another word. But `cancelled` is hers to say: a
 * patch that says it is believed; else it ends with another word or none, or with a start that moves to another instant, as that is another flight
 * or table, which must remind. It silences the booking alone, never a plan item: a flight's, a train's or a ride's own item goes off the plan with it, any
 * other when she deletes it. Where the booking may hold another ride too, which may be the one that is off, it isn't taken while that own item is in the plan. Either way
 * the result names the items in question. A top-level key her write
 * brings that the booking schema in force doesn't list is refused: nothing would read it. Keys already stored never block her. The schema
 * itself stays open, so the user's own edits, Undo, Restore and imports work as before; a plugin adds fields in `fields`, or as properties
 * of a booking schema it registers.
 * @param {any} before the booking as stored, or undefined @param {any} next what she would store
 * @param {{ schema?: any, changes?: any, notes?: string[], planned?: (booking: any) => { ride?: string, others?: string, items?: string } }} [o] the booking schema in
 * force; a patch's changes (as renamed), which say what it says itself and decide what of a renamed place is stale; the result's notes; and what the plan
 * holds of the booking, named as her tools name files ('' for none): the ride's own item and the other rides where the mark isn't taken, else the items left
 * @returns {any}
 */
export function shioriBooking(before, next, { schema, changes, notes = [], planned } = {}) {
  if (!next || typeof next !== 'object' || Array.isArray(next)) return next; // the format check says what is wrong
  const old = record(before);
  // Filled, never refused (models wrote other words); the same object where she gave what is kept, so her bytes are stored.
  const said = CANCELLED.test(next.status) && (CANCELLED.test(changes?.status) || !(cancelled(old) && startMoved(old?.start, next.start)));
  const plan = said ? planned?.(next) : undefined;
  const held = plan?.ride;
  const off = said && !held;
  const status = off ? 'cancelled' : old?.status === 'confirmed' ? 'confirmed' : 'unverified';
  const other = 'status' in next && next.status !== status;
  if (next.status !== status) next = { ...next, status };
  /* en */ if (held) notes.push(`Not marked cancelled: it holds ${plan?.others ? `the rides ${held} and ${plan.others}, and the mark would silence the first. Delete the item of each that is off. If the first is off, then` : `more than the ride ${held}, and the mark would silence that one. If it is on, nothing more is needed. If it is off, delete its item, then`} write cancelled again, or annai goes on reminding of it.`);
  /* en */ else if (off) notes.push(`It is cancelled: its code stays, and annai reminds them of nothing from the booking itself (${[next.title, next.start?.at].filter(Boolean).join(', ')}).${plan?.items ? ` It still reminds them of ${plan.items}. Delete the item of each that is off.` : ''}`);
  /* en */ else if (cancelled(old)) notes.push(`It is on again.${startMoved(old?.start, next.start) ? '' : " If they didn't say so, patch its status to cancelled."} If its plan item is gone, write it back whole, at the time it has now.`);
  /* en */ else if (other) notes.push("A booking's status is annai's own, so yours didn't change it.");
  // What the user typed or said has no file: nothing, or a word where its path goes ("user", "N/A", "Booking.com"), is none: text that is no
  // path from "/" and has no file's ending (paths.js). A list, or a name with a file's ending, is left for the format check, which takes only
  // a path from "/".
  const { source, ...rest } = next;
  const path = (/** @type {unknown} */ x) => typeof x === 'string' && x.startsWith('/');
  if (source == null || (typeof source === 'string' && !path(source) && typeForPath(source) === 'application/octet-stream')) next = rest;
  // A stored booking keeps the source and the unsure a write leaves out, so no file and no mark is lost that way; a patch's null takes them off.
  const kept = ['source', 'unsure'].filter((k) => old && k in old && !(k in next) && changes?.[k] !== null);
  for (const k of kept) next = { ...next, [k]: old?.[k] };
  // A new booking always carries unsure (without it, it would read as one from before): none given marks nothing, and the result says so
  // (refused until she gave it, she named no doubt in 23 of 23 runs, 2026-12-24). A patch's null is [], on one from before unsure too.
  const bare = !('unsure' in next) && (!old || changes?.unsure === null);
  if (bare) next = { ...next, unsure: [] };
  /* en */ if (!next.source && (!old || source !== undefined)) notes.push('It names no file.');
  /* en */ if (bare && !old) notes.push("Nothing is marked for the user to check: if you aren't sure of a field, patch unsure to name it.");
  /* en */ if (kept.length) notes.push(`Kept as stored, as this write gave none: ${kept.join(' and ')}.`);
  // A whole write may be another booking, typed over one from a file: deleting that file would take it, so she is told how to take it off.
  /* en */ if (!changes && kept.includes('source')) notes.push('If the booking is no longer from that file, patch source to null.');
  // A start or an end written as stored gets the check its aliases get, when this write changes it, and their order (checkTimes, a plan item's too).
  checkTimes(old, next, { booking: true });
  // `unsure+` on a booking with no unsure key adds to the parts marked now (checkOf), so the rest stay marked.
  const patch = record(changes);
  if (patch && Object.hasOwn(patch, 'unsure+') && !Object.hasOwn(patch, 'unsure') && old && !('unsure' in old) && Array.isArray(next.unsure)) {
    next = { ...next, unsure: [...new Set([...checkOf(old).fields, ...next.unsure])] };
  }
  const own = record(record(schema)?.properties);
  const place = record(next.place);
  if (place) {
    const p = { ...place };
    const was = record(old?.place);
    // A patch that gives another name for the place leaves its address and position as the old place's, and another address its
    // position, unless the patch gives them.
    if (changes && was) {
      const given = record(record(changes)?.place) ?? {};
      const moved = (/** @type {string} */ k) => typeof was[k] === 'string' && typeof p[k] === 'string' && p[k] !== was[k];
      // A name that was only a copy of the address (named from it below) is no real name: naming the place keeps its address, and
      // another address takes the copy with it.
      const copy = was.name === was.address;
      if (copy && moved('address') && p.name === was.name) p.name = p.address;
      const stale = moved('name') && !copy ? ['address', 'lat', 'lng'] : moved('address') ? ['lat', 'lng'] : [];
      for (const k of stale) if (!Object.hasOwn(given, k)) delete p[k];
    }
    if (!(typeof p.name === 'string' && p.name.trim()) && typeof p.address === 'string' && p.address.trim()) p.name = p.address;
    const { place: _, ...rest } = next;
    next = Object.keys(p).length ? { ...next, place: p } : rest;
  }
  // A patch that only cleared extras leaves no empty fields behind.
  if (record(next.fields) && !Object.keys(next.fields).length && !record(old?.fields)) {
    const { fields: _, ...rest } = next;
    next = rest;
  }
  const added = own ? Object.keys(next).filter((k) => !Object.hasOwn(own, k) && !(old && Object.hasOwn(old, k))) : [];
  if (added.length) {
    // A name from the other format is told its field (an edit has no renaming, and a model would file it in fields).
    const kind = next.kind ?? old?.kind;
    const is = added.filter((k) => Object.hasOwn(OWN, k)).map((k) => { const to = Object.hasOwn(TIMES, k) ? fieldOf(k, kind) : OWN[k][0]; return ` ${k} is ${to}: write ${to} as ${OWN[k][1]}.`; }).join('');
    /* en */ throw new Error(`${added.map((k) => JSON.stringify(k)).join(', ')} ${added.length === 1 ? "isn't a booking field" : "aren't booking fields"}, so nothing was written.${is} A booking's own fields are ${Object.keys(own ?? {}).join(', ')}; put anything else in fields.`);
  }
  return next;
}

import { WATCH_SCHEMA } from '../../core/live/watches.js';
import { NAMES_FILE, NAMES_SCHEMA } from '../../core/names.js';
import { PLACE_FIELDS } from '../../core/plan.js';

const TIME = {
  type: 'object', required: ['at', 'tz'],
  properties: { at: { type: 'string', format: 'date-time' }, tz: { type: 'string', minLength: 1 } },
};
const PLACE = {
  type: 'object', required: ['name'],
  properties: {
    name: { type: 'string', minLength: 1 },
    lat: { type: 'number', minimum: -90, maximum: 90 },
    lng: { type: 'number', minimum: -180, maximum: 180 },
    address: { type: 'string' },
  },
};

export const TRIP_SCHEMA = {
  type: 'object', required: ['id', 'title'],
  properties: {
    id: { type: 'string', minLength: 1 },
    title: { type: 'string', minLength: 1, maxLength: 200 },
    start: { type: 'string', format: 'date' },
    end: { type: 'string', format: 'date' },
    // A trip a simulation made (spec §13): outside its run, live mode leaves it as it is.
    simulation: { type: 'boolean' },
    places: { type: 'array', items: { type: 'string' } },
    timezones: { type: 'array', items: { type: 'string' } },
    party: {
      type: 'array',
      items: {
        type: 'object', required: ['name'],
        properties: {
          name: { type: 'string', minLength: 1 },
          age: { type: 'integer', minimum: 0, maximum: 130 },
          interests: { type: 'array', items: { type: 'string' } },
          driver: { type: 'boolean' },
        },
      },
    },
  },
};

/** A plan item's fields. */
const ITEM = {
  id: { type: 'string', minLength: 1 },
  title: { type: 'string', minLength: 1 },
  kind: { type: 'string' },
  fixed: { type: 'boolean' },
  priority: { type: 'integer', minimum: 0, maximum: 3 },
  start: TIME,
  end: TIME,
  place: PLACE,
  booking: { type: 'string' },
  notes: { type: 'string' },
  // The words annai says there by itself, as Shiori wrote them (plan ahead): one of only spaces is none, refused like any bad field. No
  // maximum: no cap until a real need (the prepare-a-day skill asks for about 60 to 90 words, which is 20 to 40 seconds spoken).
  piece: { type: 'string', pattern: '\\S' },
  // Plan ahead, part 3: one line on why the place is worth going to, and the opening hours Shiori found with the day she checked them (a date where
  // the trip is), one reading moved whole by a swap, so old hours never look new. Its example shows in the refusal of hours as a string (the type
  // alone took up to three tries).
  why: { type: 'string', pattern: '\\S' },
  hours: {
    type: 'object', required: ['text', 'checked'], properties: { text: { type: 'string', pattern: '\\S' }, checked: { type: 'string', format: 'date' } },
    /* en */ examples: [{ text: 'Mon–Sat 11:30–15:00', checked: '2026-11-26' }],
  },
};

export const PLAN_ITEM_SCHEMA = {
  type: 'object', required: ['id', 'title', 'fixed'],
  properties: {
    ...ITEM,
    // Other places for a meal or a stop (part 3, §2.4): each the item's where and what (PLACE_FIELDS), checked as the item's own; a title and a place
    // always, so a swap never takes the item's place away (its point, lat and lng, is the skill's to ask for, not the format's: as for the item's own).
    // Open, as the item is, and no cap: no cap until a real need, as for a piece.
    alternatives: { type: 'array', items: { type: 'object', required: ['title', 'place'], properties: Object.fromEntries(PLACE_FIELDS.map((f) => [f, ITEM[f]])) } },
  },
};

export const BOOKING_SCHEMA = {
  type: 'object', required: ['id', 'kind', 'status', 'source'],
  properties: {
    id: { type: 'string', minLength: 1 },
    // A ferry, a bus and a coach are kinds of their own (booking-next), so a booked ride ends where it arrives, as a train's does.
    kind: { enum: ['flight', 'lodging', 'car', 'rail', 'ferry', 'bus', 'coach', 'event', 'restaurant', 'other'] },
    status: { enum: ['unverified', 'confirmed'] },
    source: { type: 'string', pattern: '^/' },
    title: { type: 'string' },
    start: TIME,
    end: TIME,
    place: PLACE,
    confirmation: { type: 'string' },
    cost: {
      type: 'object', required: ['amount', 'currency'],
      properties: { amount: { type: 'number' }, currency: { type: 'string', pattern: '^[A-Z]{3}$' } },
    },
    fields: { type: 'object' },
    // The fields Shiori isn't sure of, by name ("seat", "end"): [] when she is sure; none on a booking from before, which reads as if it named every
    // part the booking has (bookings.js checkOf).
    unsure: { type: 'array', items: { type: 'string', minLength: 1 }, maxItems: 30 },
  },
};

/** Registrations for the workspace's schema lookup (spec §4.4). */
export const CORE_SCHEMAS = [
  { scope: 'trip', pattern: '/trip.json', schema: TRIP_SCHEMA },
  { scope: 'trip', pattern: '/plan/*.json', schema: PLAN_ITEM_SCHEMA },
  { scope: 'trip', pattern: '/bookings/*.json', schema: BOOKING_SCHEMA },
  { scope: 'trip', pattern: '/watches/*.json', schema: WATCH_SCHEMA },
  { scope: 'me', pattern: '/watches/*.json', schema: WATCH_SCHEMA },
  // Shiori's short names for files, beside them in a trip and in the waiting space (sys:waiting).
  { scope: 'trip', pattern: NAMES_FILE, schema: NAMES_SCHEMA },
  { scope: 'sys', pattern: NAMES_FILE, schema: NAMES_SCHEMA },
];

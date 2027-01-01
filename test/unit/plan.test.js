import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookingRef, planRows, planDays, legKm, PLAN_FILE, BOOKING_FILE, beforeShiori, shioriUndos, NIGHTS_MAX, fixedWords, timeUnsure, timeBooked, KINDS, kindOf, isSpot, pieceOf, pieceWords, pieceMoment, pieceSaid, stopNumbers, gapsShown, heardPieces, prepares, lacks, standing } from '../../src/core/plan.js';
import { upcoming } from '../../src/core/now.js';
import { detailsHref } from '../../src/ui/format.js';
import { tripPlan } from '../../src/core/trip-files.js';
import { setWords } from '../../src/core/l10n.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip } from '../../src/core/scopes.js';
import { logEvent } from '../../src/core/events.js';
import { noteQueries } from './store-spy.js';

const LA = 'America/Los_Angeles';
const NY = 'America/New_York';
const items = [
  { path: '/plan/flight.json', item: { id: 'flight', title: 'UA 123 to Newark', kind: 'flight', fixed: true, start: { at: '2026-11-25T08:00:00-08:00', tz: LA }, end: { at: '2026-11-25T16:30:00-05:00', tz: NY }, place: { name: 'SFO', lat: 37.6213, lng: -122.379 }, booking: '/trip/bookings/flight.json' } },
  { path: '/plan/hotel.json', item: { id: 'hotel', title: 'Check in', fixed: true, start: { at: '2026-11-25T20:00:00-05:00', tz: NY }, place: { name: 'Hoboken Inn', lat: 40.744, lng: -74.032 }, booking: '/bookings/hotel.json' } },
  { path: '/plan/late.json', item: { id: 'late', title: 'Late snack', fixed: false, start: { at: '2026-11-25T23:30:00-08:00', tz: LA } } },
  { path: '/plan/pie.json', item: { id: 'pie', title: 'Pick up pies', fixed: false, priority: 1, start: { at: '2026-11-26T10:00:00-05:00', tz: NY }, place: { name: 'Bakery', lat: 40.75, lng: -74.03 } } },
  { path: '/plan/dinner.json', item: { id: 'dinner', title: 'Dinner', fixed: true, start: { at: '2026-11-26T17:00:00-05:00', tz: NY }, place: { name: "Aunt Mei's", lat: 40.745, lng: -74.028 }, booking: '/trip/bookings/gone.json' } },
  { path: '/plan/museum.json', item: { id: 'museum', title: 'Museum day', kind: 'all-day', fixed: true, start: { at: '2026-11-27T00:00:00-05:00', tz: NY } } },
  { path: '/plan/odd.json', item: { id: 'odd', title: 'Odd zone', fixed: false, start: { at: '2026-11-28T12:00:00-05:00', tz: 'Eastern' } } },
  { path: '/plan/skate.json', item: { id: 'skate', title: 'Ice skating', fixed: false } },
  { path: '/plan/early.json', item: { id: 'early', title: 'Before the trip', fixed: false, start: { at: '2026-11-20T09:00:00-05:00', tz: NY } } },
  { path: '/plan/bad.json', item: /** @type {any} */ ('not an object') },
];
const bookings = [
  { path: '/bookings/flight.json', booking: { id: 'flight', kind: 'flight', status: 'unverified', source: '/files/flight.pkpass', title: 'UA 123' } },
  { path: '/bookings/hotel.json', booking: { id: 'hotel', kind: 'lodging', status: 'confirmed', source: '/files/hotel.pdf' } },
];
const rows = () => planRows(items, bookings, { fallbackTz: NY });

test("fixedWords: what a plan item's fixed means, as a model is shown it; a flexible item, or one with no fixed field, gets no words", () => {
  assert.equal(fixedWords(true, { unsure: false }), "can't be moved");
  assert.equal(fixedWords(false, { unsure: false }), '');
  assert.equal(fixedWords(/** @type {any} */ ({}).fixed, { unsure: false }), '');
  // A time Shiori isn't sure of is never shown as settled: beside "can't be moved" (a plan item stored as fixed), or alone.
  assert.equal(fixedWords(true, { unsure: true }), "can't be moved; not sure the time was read right");
  assert.equal(fixedWords(false, { unsure: true }), 'not sure the time was read right');
  // In a list, a fixed row at its booking's own time says that: "can't be moved" was told beside it as 「（時間固定）」. A time in doubt is never "booked for".
  assert.equal(fixedWords(true, { unsure: false, booked: true }), 'booked for this time');
  assert.equal(fixedWords(true, { unsure: false, booked: false }), "can't be moved");
  assert.equal(fixedWords(true, { unsure: true, booked: true }), "can't be moved; not sure the time was read right");
  assert.equal(fixedWords(false, { unsure: false, booked: true }), '');
  assert.equal(fixedWords(null, { unsure: false, booked: true }), 'booked');
});

test("timeBooked: a row is booked for its time at its booking's start or end; not at another time, all day, with other places (a switch leaves them), or with no booking or no time", () => {
  const inn = { kind: 'lodging', start: { at: '2026-11-26T15:00:00-08:00', tz: LA }, end: { at: '2026-11-27T11:00:00', tz: 'Atlantis/Nowhere' } };
  const on = (/** @type {string | null} */ at, /** @type {any} */ o = {}) => timeBooked({ item: {}, booking: inn, time: '15:00', at: at && Date.parse(at), ...o }, LA);
  assert.equal(on('2026-11-26T18:00:00-05:00'), true); // the same moment, written in another zone
  assert.equal(on('2026-11-27T11:00:00-08:00'), true); // its end, whose own zone annai doesn't know: the caller's
  assert.equal(on('2026-11-26T18:30:00-08:00'), false); // dinner at the inn
  assert.equal(on('2026-11-26T15:00:00-08:00', { time: '' }), false); // a day ticket: midnight is no time
  assert.equal(on('2026-11-26T15:00:00-08:00', { item: { alternatives: [{ title: 'Sushi Ichi' }] } }), false); // switched: the booking is at the first place
  assert.equal(on('2026-11-26T15:00:00-08:00', { booking: null }), false);
  assert.equal(on(null, { booking: { kind: 'lodging' } }), false); // neither has a time
});

test("timeUnsure: a time a row shows is the same moment as its booking's start or end, and the screens mark that one (an old booking, with no unsure, has every part it has marked)", () => {
  const inn = { kind: 'lodging', status: 'unverified', unsure: ['end'], start: { at: '2026-11-26T15:00:00-08:00', tz: LA }, end: { at: '2026-11-27T11:00:00-08:00', tz: LA } };
  const o = { fallbackTz: LA };
  assert.equal(timeUnsure([inn.end], inn, o), true, "an end row: its start is the booking's check-out");
  assert.equal(timeUnsure([{ at: '2026-11-27T14:00:00-05:00', tz: NY }], inn, o), true, 'the same moment written in another zone');
  assert.equal(timeUnsure([{ at: '2026-11-27T11:00:00', tz: LA }], inn, o), true, 'or on its zone\'s clock, with no offset');
  assert.equal(timeUnsure([{ at: '2026-11-27T11:00:00' }], inn, o), true, 'or with no zone: the fallback\'s');
  assert.equal(timeUnsure([inn.start], inn, o), false, 'the check-in is sure');
  assert.equal(timeUnsure([{ at: '2026-11-27T10:00:00-08:00', tz: LA }], inn, o), false, 'another time is not the booking\'s');
  assert.equal(timeUnsure([inn.end], { ...inn, unsure: ['seat', 'start'] }, o), false, 'its other fields are not its time');
  assert.equal(timeUnsure([inn.end], { ...inn, unsure: [] }, o), false, 'nothing marked');
  const { unsure: _, ...old } = inn;
  assert.equal(timeUnsure([inn.start], old, o), true, 'one from before, not confirmed: every part it has is marked, its start too');
  assert.equal(timeUnsure([inn.end], old, o), true, 'and its end');
  assert.equal(timeUnsure([inn.end], { ...old, end: undefined }, o), false, 'an end it has not is no part to mark');
  assert.equal(timeUnsure([inn.start], { ...old, status: 'confirmed' }, o), false, 'a confirmed one from before');
  assert.equal(timeUnsure([inn.end], null, o), false, 'no booking');
  assert.equal(timeUnsure([inn.end], { ...inn, end: undefined }, o), false, 'a booking without that time');
});

test('timeUnsure: only the times the row shows count: a sure start beside an unsure end is sure when the row shows the start alone (the review of booking-check, F1)', () => {
  const stay = { kind: 'lodging', status: 'unverified', start: { at: '2026-11-26T15:00:00-08:00', tz: LA }, end: { at: '2026-11-27T11:00:00-08:00', tz: LA } };
  const o = { fallbackTz: LA };
  const [checkIn, checkOut] = [stay.start, stay.end];
  // The end is the unsure time: a row that shows the start alone is sure; a row that shows both is not.
  assert.equal(timeUnsure([checkIn], { ...stay, unsure: ['end'] }, o), false, 'the start alone, the end marked');
  assert.equal(timeUnsure([checkIn, checkOut], { ...stay, unsure: ['end'] }, o), true, 'both shown, the end marked');
  // The start is the unsure time: either row is not sure.
  assert.equal(timeUnsure([checkIn], { ...stay, unsure: ['start'] }, o), true, 'the start alone, the start marked');
  assert.equal(timeUnsure([checkIn, checkOut], { ...stay, unsure: ['start'] }, o), true, 'both shown, the start marked');
  assert.equal(timeUnsure([checkOut], { ...stay, unsure: ['start'] }, o), false, 'the end alone, the start marked');
});

test("timeUnsure: an old booking with no end marks no row with no time (a missing time is no moment, though NaN is NaN)", () => {
  const o = { fallbackTz: LA };
  const stay = { kind: 'lodging', status: 'unverified', start: { at: '2026-11-26T15:00:00-08:00', tz: LA } }; // from before: no unsure key, no end
  assert.equal(timeUnsure([stay.start], stay, o), true, 'its start is a part it has, so it is marked');
  assert.equal(timeUnsure([], stay, o), false, 'a row with no time');
  assert.equal(timeUnsure([undefined], stay, o), false, 'a row whose time is missing');
  assert.equal(timeUnsure([{ at: 'sometime' }], stay, o), false, 'or one that is no date');
});

test('bookingRef: with or without /trip, only a booking record', () => {
  assert.equal(bookingRef('/trip/bookings/a.json'), '/bookings/a.json');
  assert.equal(bookingRef('/bookings/a.json'), '/bookings/a.json');
  assert.equal(bookingRef('/trip/notes/a.md'), null);
  assert.equal(bookingRef(7), null);
});

test('planRows: each item in its own zone, with its booking, and what is wrong with it', () => {
  const by = Object.fromEntries(rows().map((r) => [r.item.id, r]));
  assert.equal(rows().length, 9);
  assert.deepEqual([by.flight.day, by.flight.time, by.flight.end, by.flight.checkFields, by.flight.missing], ['2026-11-25', '08:00', '16:30', ['title'], false]);
  assert.deepEqual([by.hotel.bookingPath, by.hotel.checkFields, by.hotel.missing], ['/bookings/hotel.json', [], false]);
  assert.ok(rows().every((r) => !('check' in r)), 'a row has no mark of its booking as a whole: its parts are checkFields');
  assert.deepEqual([by.late.day, by.late.time], ['2026-11-25', '23:30']); // already the 26th in New York
  assert.equal(by.dinner.missing, true);
  assert.deepEqual([by.museum.day, by.museum.time], ['2026-11-27', '']);
  assert.deepEqual([by.odd.day, by.odd.time], ['2026-11-28', '12:00']);
  assert.match(by.odd.note, /"Eastern" isn't one annai knows; shown in America\/New_York/);
  assert.deepEqual([by.skate.at, by.skate.day, by.skate.time], [null, null, '']);
});

test('planRows: a booking in any state but confirmed has every part it has to check (no unsure): its rows carry them', () => {
  const item = (/** @type {string} */ id) => ({ path: `/plan/${id}.json`, item: { id, title: id, fixed: true, booking: `/bookings/${id}.json` } });
  const booking = (/** @type {string} */ id, /** @type {unknown} */ status) => ({ path: `/bookings/${id}.json`, booking: { id, kind: 'other', status, source: '/files/x.pdf', title: id } });
  const got = planRows([item('odd'), item('none'), item('ok'), { path: '/plan/free.json', item: { id: 'free', title: 'free', fixed: false } }],
    [booking('odd', 'pending'), booking('none', undefined), booking('ok', 'confirmed')], { fallbackTz: NY });
  assert.deepEqual(got.map((r) => [r.item.id, r.checkFields]), [['odd', ['title']], ['none', ['title']], ['ok', []], ['free', []]]);
});

test('planRows: an end in another zone names it; an end a day earlier says so; an end on a later day is a row of its own (the drive-test follow-ups, section 2)', () => {
  const at = (/** @type {string} */ id, /** @type {string} */ start, /** @type {string} */ tz, /** @type {string} */ end, /** @type {string} */ endTz, kind = 'event') =>
    ({ path: `/plan/${id}.json`, item: { id, title: id, kind, fixed: true, start: { at: start, tz }, end: { at: end, tz: endTz } } });
  const list = [
    at('redeye', '2026-11-25T22:00:00-08:00', LA, '2026-11-26T06:30:00-05:00', NY, 'flight'), // LA to New York overnight
    at('day', '2026-11-25T08:00:00-08:00', LA, '2026-11-25T16:30:00-05:00', NY, 'flight'), // LA to New York the same day
    at('party', '2026-11-26T21:00:00-05:00', NY, '2026-11-27T01:00:00-05:00', NY), // past midnight, one zone
    at('dinner', '2026-11-26T17:00:00-05:00', NY, '2026-11-26T20:00:00-05:00', NY), // one day, one zone
    at('toronto', '2026-11-27T09:00:00-05:00', NY, '2026-11-27T10:30:00-05:00', 'America/Toronto'), // another zone, the same clock
    at('back', '2026-11-29T00:30:00+09:00', 'Asia/Tokyo', '2026-11-28T13:00:00-10:00', 'Pacific/Honolulu', 'flight'), // across the date line: a day earlier
    at('museum', '2026-11-27T00:00:00-05:00', NY, '2026-11-28T00:00:00-05:00', NY, 'all-day'),
  ];
  const by = Object.fromEntries(planRows(list, [], { fallbackTz: NY }).filter((r) => r.from === 'item').map((r) => [r.item.id, [r.time, r.end, r.endDays, r.endZone]]));
  assert.deepEqual(by.redeye, ['22:00', '', 0, '']);
  assert.deepEqual(by.day, ['08:00', '16:30', 0, 'ET']);
  assert.deepEqual(by.party, ['21:00', '', 0, '']);
  assert.deepEqual(by.dinner, ['17:00', '20:00', 0, '']);
  assert.deepEqual(by.toronto, ['09:00', '10:30', 0, '']);
  assert.deepEqual(by.back, ['00:30', '13:00', -1, 'HST']);
  assert.deepEqual(by.museum, ['', '', 0, '']);
  // The zone is named in the screens' language.
  setWords('de', null);
  try {
    assert.equal(planRows(list, [], { fallbackTz: NY }).find((r) => r.item.id === 'day')?.endZone, 'New York (Ortszeit)');
  } finally {
    setWords('en', null);
  }
  // No end, or one that isn't a time: nothing to say about it.
  const plain = planRows([{ path: '/plan/x.json', item: { id: 'x', title: 'x', fixed: false, start: { at: '2026-11-26T10:00:00-05:00', tz: NY }, end: { at: 'soon', tz: LA } } }], [], { fallbackTz: NY })[0];
  assert.deepEqual([plain.end, plain.endDays, plain.endZone], ['', 0, '']);
});

test('planDays: every trip day, other days with something on them, rows by time; untimed apart', () => {
  const { days, untimed } = planDays(rows(), { start: '2026-11-25', end: '2026-11-29' });
  assert.deepEqual(days.map((d) => d.key), ['2026-11-20', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
  assert.deepEqual(days[1].rows.map((r) => r.item.id), ['flight', 'hotel', 'late']);
  assert.deepEqual(days[2].rows.map((r) => r.item.id), ['pie', 'dinner']);
  assert.deepEqual(days[5].rows, []);
  assert.deepEqual(untimed.map((r) => r.item.id), ['skate']);
  assert.deepEqual(planDays([], {}).days, []);
  assert.deepEqual(planDays([], { start: '2026-11-25' }).days.map((d) => d.key), ['2026-11-25']);
  assert.equal(planDays([], { start: '2026-01-01', end: '2026-12-31' }).days.length, 60);
});

test('legKm: straight-line distance between stops with places, never across a flight', () => {
  const by = Object.fromEntries(rows().map((r) => [r.item.id, r]));
  const near = legKm(by.pie, by.dinner);
  assert.ok(near !== null && near > 0.5 && near < 0.7, String(near));
  assert.equal(legKm(by.flight, by.hotel), null); // over 1,000 km: a flight, not a leg
  assert.equal(legKm(by.hotel, by.late), null); // no place
});

test('PLAN_FILE and BOOKING_FILE: records sit directly in their folder, as the format check and the booking rule see them', () => {
  assert.equal(PLAN_FILE.test('/plan/dinner.json'), true);
  assert.equal(PLAN_FILE.test('/plan/day1/dinner.json'), false);
  assert.equal(BOOKING_FILE.test('/bookings/hotel.json'), true);
  assert.equal(BOOKING_FILE.test('/bookings/2026/hotel.json'), false);
  assert.equal(BOOKING_FILE.test('/bookings/hotel.pdf'), false);
});

test("a plan item Shiori changed last can go back to the version before her changes: with nothing that asked her in the log to tell her requests by, all of them in a row (spec §11.5: every replan can be undone)", () => {
  const w = (/** @type {string} */ actor, /** @type {string | null} */ old, /** @type {string | null} */ next, type = 'file.write') => ({ seq: 1, ts: 1, actor, type, old, new: next });
  assert.deepEqual(beforeShiori([w('user', null, 'a'), w('shiori', 'a', 'b')]), { restore: 'a' });
  assert.deepEqual(beforeShiori([w('user', null, 'a'), w('shiori', 'a', 'b'), w('shiori', 'b', 'c')]), { restore: 'a' }); // moved, then a note: both go (B3)
  assert.equal(beforeShiori([w('user', null, 'a'), w('shiori', 'a', 'b'), w('user', 'b', 'c')]), null); // the user changed it since
  assert.deepEqual(beforeShiori([w('shiori', null, 'a'), w('shiori', 'a', 'b')]), { remove: true }); // she added it: Undo removes it
  assert.deepEqual(beforeShiori([w('user', null, 'a'), w('shiori', 'a', null, 'file.delete'), w('shiori', null, 'b')]), { remove: true });
  assert.equal(beforeShiori([w('user', null, 'a'), w('shiori', 'a', null, 'file.delete')]), null);
  assert.equal(beforeShiori([]), null);
});

// The log as annai writes it: what asked her before what she writes for it. A step: a version, the traveller's ('mine') or hers, or an entry of the log by name. left: what one Undo
// leaves, or null for none (it takes the item off).
const ENTRIES = /** @type {Record<string, [string, Record<string, any>?]>} */ ({
  line: ['msg.user'],
  answer: ['msg.user', { answer: 'call-1' }], // typed to a question of hers, or tapped
  'line while she works': ['msg.user', { meanwhile: true }],
  heard: ['heard', {}],
  'line set aside': ['heard', { dismissed: true }],
  reminder: ['wake', { reasons: [{ kind: 'trigger' }] }],
  'files added': ['wake', { reasons: [{ kind: 'file' }] }],
  // Every kind of wake that asks nothing: it carries a line (the line itself is in the log) or her work on.
  carries: ['wake', { reasons: ['user', 'heard', 'cue', 'note', 'halves', 'restart'].map((kind) => ({ kind })) }],
  call: ['tool.call', { id: 'c', name: 'patch', wake: 'w' }],
  location: ['location', { lat: 36, lng: -121 }],
});
for (const [what, steps, left] of /** @type {[string, (string | [string, string])[], string | null][]} */ ([
  ["a prepared day changed on the day: the evening's work stays", [['mine', 'plain'], 'line', ['hers', 'prepared'], 'line', ['hers', 'moved']], 'prepared'],
  ['a lunch she added, moved at a later request: back as she added it, not taken off', ['line', ['hers', 'added'], 'line', ['hers', 'moved']], 'added'],
  ['a lunch she added and moved for one request: taken off', ['line', ['hers', 'added'], ['hers', 'moved']], null],
  ['two changes for one request: both go (B3)', [['mine', 'plain'], 'line', ['hers', 'moved'], ['hers', 'moved, with a note']], 'plain'],
  ["the traveller's own change between two of one request: theirs stays", [['mine', 'plain'], 'line', ['hers', 'moved'], ['mine', 'their own'], ['hers', 'moved again']], 'their own'],
  ['three requests: the last alone', [['mine', 'plain'], 'line', ['hers', 'prepared'], 'line', ['hers', 'moved'], 'line', ['hers', 'switched']], 'moved'],
  ['changes with nothing asking before them are one request\'s', [['mine', 'plain'], ['hers', 'moved'], ['hers', 'moved, with a note']], 'plain'],
  ['a change with nothing asking before it, then one for a request: that request\'s alone', [['mine', 'plain'], ['hers', 'filed'], 'line', ['hers', 'moved']], 'filed'],
  // One request is more than one turn: Koe writes, Kokoro is woken by her note; a turn cut off is taken up by a restart's wake.
  ['one request both halves write, Kokoro woken by Koe\'s note: both go', [['mine', 'plain'], 'line', ['hers', 'moved'], 'carries', ['hers', 'moved, with a note']], 'plain'],
  ['a turn cut off and taken up again: both parts go', [['mine', 'plain'], 'line', ['hers', 'prepared'], 'carries', ['hers', 'prepared, the piece']], 'plain'],
  // One turn is more than one request: a question of hers left open, a line typed while she works, two lines in one Live session.
  ["a question of hers left open, answered the next day: the answer is a new request, so the evening's work stays", [['mine', 'plain'], 'line', ['hers', 'prepared'], 'answer', ['hers', 'moved']], 'prepared'],
  ['a line typed while she prepares is a request of its own', [['mine', 'plain'], 'line', ['hers', 'prepared'], 'line while she works', ['hers', 'moved']], 'prepared'],
  ['two lines heard in one Live session: the later\'s alone', [['mine', 'plain'], 'heard', ['hers', 'half past twelve'], 'heard', ['hers', 'one']], 'half past twelve'],
  ['another half\'s call between two changes of hers, a location fix, a line set aside and a wake that asks nothing: none splits them', [['mine', 'plain'], 'line', ['hers', 'moved'], 'call', 'location', 'line set aside', 'carries', 'call', ['hers', 'moved, with a note']], 'plain'],
  ["a reminder of annai's asks: what she changes at it goes alone", [['mine', 'plain'], 'line', ['hers', 'prepared'], 'reminder', ['hers', 'moved']], 'prepared'],
  ['files the traveller adds ask too', [['mine', 'plain'], 'line', ['hers', 'prepared'], 'files added', ['hers', 'moved']], 'prepared'],
])) {
  test(`one Undo takes back what Shiori changed since the last thing that asked her: ${what}`, async () => {
    const store = createMemoryStore();
    const ws = new Workspace(store);
    await ensureBaseScopes(ws);
    const trip = await createTrip(ws, { title: 'Test coast' });
    const path = '/plan/lunch.json';
    for (const step of steps) {
      if (Array.isArray(step)) await ws.write(trip, path, { id: 'lunch', title: 'Lunch', notes: step[1] }, { author: step[0] === 'mine' ? 'user' : 'shiori' });
      else await logEvent(store, trip, { type: ENTRIES[step][0], actor: 'system', data: ENTRIES[step][1] ?? {} });
    }
    /** As the Itinerary reads its files: with who wrote each last. */
    const undos = async () => shioriUndos(ws, trip, (await ws.list(trip, '/plan/')).map((f) => ({ path: f.path, author: f.author })));
    const undo = (await undos()).get(path);
    assert.ok(undo);
    assert.equal('remove' in undo, left === null);
    if (!('restore' in undo)) return;
    await ws.restore(trip, path, undo.restore, { author: 'user' });
    assert.equal((await ws.readJSON(trip, path)).notes, left);
    assert.equal((await undos()).size, 0, 'the traveller changed it last now: no second Undo');
  });
}

test('a heard line counts from when its words began: one written after her call has written, as a live session can, still asked for what she wrote', () => {
  const w = (/** @type {number} */ seq, /** @type {number} */ ts, /** @type {string} */ actor, /** @type {string | null} */ old, /** @type {string} */ next) => ({ seq, ts, actor, type: 'file.write', old, new: next });
  const history = [w(1, 1000, 'user', null, 'plain'), w(3, 2000, 'shiori', 'plain', 'prepared'), w(5, 9000, 'shiori', 'prepared', 'noted')];
  const typed = { seq: 2, type: 'msg.user', data: {} };
  // Words begun at 8000, written after her change at 9000: hers is theirs, and the evening's prepare stays.
  assert.deepEqual(beforeShiori(history, [typed, { seq: 6, type: 'heard', data: { at: 8000 } }]), { restore: 'prepared' });
  // Begun after her change: not what it was for.
  assert.deepEqual(beforeShiori(history, [typed, { seq: 6, type: 'heard', data: { at: 9500 } }]), { restore: 'plain' });
});

test("Shiori's real turns: a small change after the evening's prepare is one Undo, one with her question left open too; a request both halves write is one Undo", async () => {
  const { agentKit, idleAtOnce, until } = await import('./agent-kit.js');
  const path = '/plan/lunch.json';
  const plain = { id: 'lunch', title: 'Lunch', fixed: false, start: { at: '2026-11-27T12:00:00-08:00', tz: LA } };
  const patch = (/** @type {any} */ changes) => ({ name: 'patch', input: { path: `/trip${path}`, changes } });
  const done = [{ name: 'speak', input: { text: 'Done.' } }, { name: 'sleep', input: {} }];
  const undone = async (/** @type {any} */ k) => {
    const undo = (await shioriUndos(k.ws, k.trip, [{ path, author: 'shiori' }])).get(path);
    assert.ok(undo && 'restore' in undo);
    await k.ws.restore(k.trip, path, undo.restore, { author: 'user' });
    return k.ws.readJSON(k.trip, path);
  };
  const prepared = { ...plain, why: 'The view.', piece: 'On your left is the lookout.' };
  const prepare = [patch({ why: 'The view.' }), patch({ piece: 'On your left is the lookout.' })];
  // Her question ends the evening's turn and stays open: the next day's line answers it, in the same turn still.
  for (const question of [false, true]) {
    const k = await agentKit([[
      { toolCalls: [...prepare, ...(question ? [{ name: 'ask', input: { question: 'Shall I add a sunset stop?', options: ['Yes', 'No'] } }] : done)] },
      { toolCalls: [patch({ notes: 'Moved.' }), ...done] },
    ]]);
    await k.ws.write(k.trip, path, plain, { author: 'user' });
    k.agent.send('Please prepare Friday for us.');
    if (question) await until(() => Boolean(k.agent.pendingId));
    else await idleAtOnce(k);
    assert.deepEqual(await k.ws.readJSON(k.trip, path), prepared);
    k.agent.send('Cliffside is full.');
    await idleAtOnce(k);
    assert.deepEqual(await k.ws.readJSON(k.trip, path), { ...prepared, notes: 'Moved.' });
    assert.deepEqual(await undone(k), prepared);
  }
  // Koe moves the start herself and tells Kokoro, who writes the note: one request, two turns.
  const later = { at: '2026-11-27T13:00:00-08:00', tz: LA };
  const two = await agentKit([[{ toolCalls: [patch({ notes: 'Table moved.' })] }, { toolCalls: [{ name: 'sleep', input: {} }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], {
    koe: { type: [
      { toolCalls: [patch({ start: later }), { name: 'speak', input: { text: 'Moved to one.' } }, { name: 'tell_kokoro', input: { text: 'I moved lunch to one; note it.' } }, { name: 'sleep', input: {} }] },
      { toolCalls: [{ name: 'sleep', input: {} }] },
      { toolCalls: [{ name: 'sleep', input: {} }] },
    ] },
  });
  await two.ws.write(two.trip, path, plain, { author: 'user' });
  two.agent.send('Move lunch to one.');
  await idleAtOnce(two);
  assert.deepEqual(await two.ws.readJSON(two.trip, path), { ...plain, start: later, notes: 'Table moved.' });
  assert.deepEqual(await undone(two), plain);
});

test("Koe live's words written after her call has written: one Undo takes back that change alone, not the evening's prepare", async () => {
  const { liveKit, soon, say, tone } = await import('./koe-live-kit.js');
  const { until } = await import('./agent-kit.js');
  const path = '/plan/lunch.json';
  const plain = { id: 'lunch', title: 'Lunch', fixed: false, start: { at: '2026-11-27T12:00:00-08:00', tz: LA } };
  const k = await liveKit([{ said: 'Noted.', audio: tone(0.2), heardAfter: 'Note the table.', tool: { name: 'patch', args: { path: `/trip${path}`, changes: { notes: 'Table at one.' } } } }]);
  try {
    // The evening's prepare: her line, then what she wrote for it.
    await k.ws.write(k.trip, path, plain, { author: 'user' });
    await logEvent(k.store, k.trip, { type: 'msg.user', actor: 'user', data: {} });
    const prepared = { ...plain, why: 'The view.' };
    await k.ws.write(k.trip, path, prepared, { author: 'shiori' });
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await say(k, 'thanks');
    const writes = async () => (await k.events(['file.write'])).filter((e) => e.data.path === path);
    await soon(async () => (await k.events(['heard'])).length === 1 && (await writes()).length === 3);
    const [write] = (await writes()).slice(-1);
    const [line] = await k.events(['heard']);
    assert.ok(line.seq > write.seq && line.data.at < write.ts, 'the words were written after her change, and begun before it');
    const undo = /** @type {any} */ ((await shioriUndos(k.ws, k.trip, [{ path, author: 'shiori' }])).get(path));
    await k.ws.restore(k.trip, path, undo.restore, { author: 'user' });
    assert.deepEqual(await k.ws.readJSON(k.trip, path), prepared);
  } finally {
    await k.done();
  }
});

test("the Plan's Undos come from three reads of the log, its writes, what asked her and where this phone's own log begins, however many items Shiori changed (B7)", async () => {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const trip = await createTrip(ws, { title: 'Big Sur' });
  /** @type {{ path: string, author: string }[]} */
  const files = [];
  for (let i = 0; i < 20; i++) {
    const path = `/plan/stop-${i}.json`;
    await ws.write(trip, path, { id: `stop-${i}`, title: `Stop ${i}` }, { author: 'user' });
    await ws.write(trip, path, { id: `stop-${i}`, title: `Stop ${i}`, notes: 'moved' }, { author: 'shiori' });
    files.push({ path, author: 'shiori' });
  }
  await ws.write(trip, '/plan/new.json', { id: 'new', title: 'Added' }, { author: 'shiori' });
  files.push({ path: '/plan/new.json', author: 'shiori' }, { path: '/plan/mine.json', author: 'user' });
  for (let i = 0; i < 500; i++) await logEvent(store, trip, { type: 'location', actor: 'system', data: { lat: 36, lng: -121 } });
  const queries = noteQueries(store);
  const undo = await shioriUndos(ws, trip, files);
  assert.equal(queries.length, 3);
  assert.equal(undo.size, 21);
  assert.ok(undo.get('/plan/stop-3.json') && 'restore' in /** @type {any} */ (undo.get('/plan/stop-3.json')));
  assert.deepEqual(undo.get('/plan/new.json'), { remove: true });
  assert.equal(undo.has('/plan/mine.json'), false);
});

const AK = 'America/Anchorage';
const flight = { path: '/bookings/flight.json', booking: { id: 'flight', kind: 'flight', status: 'unverified', source: '/files/flight.pdf', title: 'ANNAI AIR AN 123', unsure: [], start: { at: '2026-11-20T11:20:00-08:00', tz: LA }, end: { at: '2026-11-20T14:05:00-09:00', tz: AK } } };
const stay = { path: '/bookings/stay.json', booking: { id: 'stay', kind: 'lodging', status: 'unverified', source: '/files/hotel.png', title: 'Hotel Aurora Test', unsure: [], place: { name: 'Hotel Aurora Test', lat: 61.2, lng: -149.9 }, start: { at: '2026-11-20T15:00:00-09:00', tz: AK }, end: { at: '2026-11-27T11:00:00-09:00', tz: AK } } };
const pass = { path: '/bookings/pass.json', booking: { id: 'pass', kind: 'event', status: 'unverified', source: '/files/pass.pkpass', title: 'Museum pass', unsure: [] } };
/** A stay of so many nights from Nov 20. @param {string} id @param {string} end */
const stayTo = (id, end, tz = AK) => ({ path: `/bookings/${id}.json`, booking: { ...stay.booking, id, start: { at: '2026-11-20T15:00:00-09:00', tz }, end: { at: end, tz } } });

test('a flight no plan item stands for is on the day it leaves, at its own clock, its arrival zone named', () => {
  const [r, arrive] = planRows([], [flight], { fallbackTz: 'UTC' });
  // Its departure, then its Arrive, as a red-eye's (carrier-rows-next: main drew one row, 11:20–14:05 AKT, at the place it left).
  assert.deepEqual([r.from, r.day, r.time, r.end, r.endZone], ['booking', '2026-11-20', '11:20', '', '']);
  assert.deepEqual([arrive.from, arrive.day, arrive.time, arrive.endZone, arrive.item.place, arrive.path], ['end', '2026-11-20', '14:05', 'AKT', undefined, '/bookings/flight.json']);
  assert.deepEqual([r.path, r.bookingPath, r.item.title, r.item.fixed, r.line, r.checkFields, r.missing, r.note], ['/bookings/flight.json', '/bookings/flight.json', 'ANNAI AIR AN 123', null, null, [], false, '']);
  assert.equal(r.booking, flight.booking);
});

test('a stay: check-in, a night line on each day between (night 2 of 7 … 7 of 7), then check-out', () => {
  const rows = planRows([], [stay], { fallbackTz: 'UTC' });
  assert.deepEqual(rows.map((r) => [r.from, r.day, r.line && `${r.line.n}/${r.line.of}`]), [
    ['booking', '2026-11-20', null], ['end', '2026-11-27', null],
    ['line', '2026-11-21', '2/7'], ['line', '2026-11-22', '3/7'], ['line', '2026-11-23', '4/7'],
    ['line', '2026-11-24', '5/7'], ['line', '2026-11-25', '6/7'], ['line', '2026-11-26', '7/7']]);
  // Check-in is at its own time, with no end: the stay's end is its check-out row.
  assert.deepEqual([rows[0].time, rows[0].end, rows[1].time, rows[1].end], ['15:00', '', '11:00', '']);
  // A night is a quiet line: no time, the check-in's place.
  assert.deepEqual([rows[2].at, rows[2].time, rows[2].item.place.name, rows[2].path], [null, '', 'Hotel Aurora Test', '/bookings/stay.json']);
});

test("a booking's own rows say nobody said (null), and its end is the fixed of a plan item linked to it that ends there; none, null (the user's answer, 2026-11-15: only what was said fixed)", () => {
  const fixedOf = (/** @type {import('../../src/core/plan.js').PlanRow[]} */ rows) => rows.map((r) => [r.from, r.item.fixed]);
  const nights = stayTo('stay', '2026-11-22T11:00:00-09:00'); // check-in Nov 20 15:00, a night on the 21st, check-out Nov 22 11:00
  const inn = (/** @type {Record<string, any>} */ more) => ({ path: '/plan/inn.json', item: { id: 'inn', title: 'Stay at Hotel Aurora Test', start: nights.booking.start, booking: '/bookings/stay.json', ...more } });
  const out = { at: '2026-11-22T11:00:00-09:00', tz: AK };
  // A stay nothing stands for: its check-in, check-out and night say nothing, not even "flexible".
  assert.deepEqual(fixedOf(planRows([], [nights], { fallbackTz: 'UTC' })), [['booking', null], ['end', null], ['line', null]]);
  // A stay item with both times, fixed, linked to the booking (what FILE_BOOKING has her write): its start row is the item's, and the
  // booking's check-out is as fixed as it, which is the item's end taken off the start row.
  const rows = planRows([inn({ fixed: true, end: out })], [nights], { fallbackTz: 'UTC' });
  assert.deepEqual(fixedOf(rows), [['item', true], ['end', true], ['line', true]]);
  assert.equal('end' in rows[0].item, false);
  // A fixed check-in item with no end says nothing of the check-out; nor does one that ends at some other time than the booking.
  assert.deepEqual(fixedOf(planRows([inn({ fixed: true })], [nights], { fallbackTz: 'UTC' })), [['item', true], ['end', null], ['line', null]]);
  assert.deepEqual(fixedOf(planRows([inn({ fixed: true, end: { at: '2026-11-22T14:00:00-09:00', tz: AK } })], [nights], { fallbackTz: 'UTC' })), [['item', true], ['end', null], ['line', null]]);
  // A red-eye: its fixed item with both times says its arrival (in the arrival's zone) is fixed too; with no item, the arrival says nothing.
  const redEye = { path: '/bookings/red.json', booking: { id: 'red', kind: 'flight', status: 'unverified', source: '/files/r.pdf', title: 'ANNAI AIR AN 9', unsure: [], start: { at: '2026-11-20T22:00:00-08:00', tz: LA }, end: { at: '2026-11-21T06:30:00-05:00', tz: 'America/New_York' } } };
  const fly = { path: '/plan/red.json', item: { id: 'red', title: 'Fly home', fixed: true, start: redEye.booking.start, end: redEye.booking.end, booking: '/bookings/red.json' } };
  assert.deepEqual(fixedOf(planRows([fly], [redEye], { fallbackTz: 'UTC' })), [['item', true], ['end', true]]);
  assert.deepEqual(fixedOf(planRows([], [redEye], { fallbackTz: 'UTC' })), [['booking', null], ['end', null]]);
});

test("the build's change, kept by fix 1 (trek(true) held on main too): a stored flexible stay's check-out is flexible, and a plan item over several days gives its end and nights its own fixed, either way", () => {
  const fixedOf = (/** @type {import('../../src/core/plan.js').PlanRow[]} */ rows) => rows.map((r) => [r.from, r.item.fixed]);
  const nights = stayTo('stay', '2026-11-22T11:00:00-09:00');
  const inn = { path: '/plan/inn.json', item: { id: 'inn', title: 'Stay at Hotel Aurora Test', fixed: false, start: nights.booking.start, end: nights.booking.end, booking: '/bookings/stay.json' } };
  assert.deepEqual(fixedOf(planRows([inn], [nights], { fallbackTz: 'UTC' })), [['item', false], ['end', false], ['line', false]]);
  const trek = (/** @type {boolean} */ fixed) => ({ path: '/plan/trek.json', item: { id: 'trek', title: 'Hut trek', fixed, start: { at: '2026-11-21T08:00:00-09:00', tz: AK }, end: { at: '2026-11-23T16:00:00-09:00', tz: AK } } });
  assert.deepEqual(fixedOf(planRows([trek(false)], [], { fallbackTz: 'UTC' })), [['item', false], ['end', false], ['line', false]]);
  assert.deepEqual(fixedOf(planRows([trek(true)], [], { fallbackTz: 'UTC' })), [['item', true], ['end', true], ['line', true]]);
});

test("a plan item linking a booking stands for it; a stay's check-out is still shown unless an item is on that day", () => {
  const fly = { path: '/plan/fly.json', item: { id: 'fly', title: 'Fly to Anchorage', fixed: true, start: flight.booking.start, end: flight.booking.end, booking: '/trip/bookings/flight.json' } };
  const checkIn = { path: '/plan/in.json', item: { id: 'in', title: 'Check in', fixed: true, start: stay.booking.start, booking: '/bookings/stay.json' } };
  const rows = planRows([fly, checkIn], [flight, stay], { fallbackTz: 'UTC' });
  assert.deepEqual(rows.map((r) => [r.from, r.path, r.day]), [
    ['item', '/plan/fly.json', '2026-11-20'], ['item', '/plan/in.json', '2026-11-20'], ['end', '/bookings/flight.json', '2026-11-20'], ['end', '/bookings/stay.json', '2026-11-27'],
    ...['21', '22', '23', '24', '25', '26'].map((d) => ['line', '/bookings/stay.json', `2026-11-${d}`])]);
  assert.equal(rows[1].bookingPath, '/bookings/stay.json');
  const checkOut = { path: '/plan/out.json', item: { id: 'out', title: 'Check out', fixed: true, start: stay.booking.end, booking: '/bookings/stay.json' } };
  assert.equal(planRows([checkIn, checkOut], [stay], { fallbackTz: 'UTC' }).some((r) => r.from === 'end'), false);
});

test('a booking with no time is Not on a day; plan items with no time stay under No time yet', () => {
  const untimedItem = { path: '/plan/u.json', item: { id: 'u', title: 'Ice skating', fixed: false } };
  const { notOnDay, untimed } = planDays(planRows([untimedItem], [pass], { fallbackTz: 'UTC' }), {});
  assert.deepEqual(notOnDay.map((r) => r.path), ['/bookings/pass.json']);
  assert.deepEqual(untimed.map((r) => r.path), ['/plan/u.json']);
  assert.deepEqual(planDays(planRows([untimedItem], [], { fallbackTz: 'UTC' }), {}).notOnDay, []);
});

test('nights come first in their day, before its other rows; a 0- or 1-night stay has none; a 200-night one stops at 60', () => {
  const dinnerOn21st = { path: '/plan/dinner.json', item: { id: 'dinner', title: 'Dinner', fixed: true, start: { at: '2026-11-21T00:30:00-09:00', tz: AK } } };
  const { days } = planDays(planRows([dinnerOn21st], [stay], { fallbackTz: 'UTC' }), {});
  assert.deepEqual(days.find((d) => d.key === '2026-11-21')?.rows.map((r) => r.from), ['line', 'item']);
  const nights = (/** @type {any} */ b) => planRows([], [b], { fallbackTz: 'UTC' }).filter((r) => r.from === 'line');
  assert.equal(nights(stayTo('same', '2026-11-20T22:00:00-09:00')).length, 0);
  assert.equal(nights(stayTo('one', '2026-11-21T11:00:00-09:00')).length, 0);
  const long = nights(stayTo('long', '2027-06-08T11:00:00-08:00'));
  assert.equal(NIGHTS_MAX, 60);
  assert.equal(long.length, 60);
  assert.deepEqual([long[0].line, long[59].line], [{ n: 2, of: 200 }, { n: 61, of: 200 }]);
});

test('a booking with a time zone annai does not know, or an end before its start, still shows, in the fallback zone with the note; no nights', () => {
  const odd = stayTo('odd', '2026-11-27T11:00:00-09:00', 'Alaska');
  const rows = planRows([], [odd], { fallbackTz: AK });
  assert.deepEqual(rows.map((r) => [r.from, r.day, r.time]), [['booking', '2026-11-20', '15:00'], ['end', '2026-11-27', '11:00']]);
  assert.match(rows[0].note, /"Alaska" isn't one annai knows; shown in America\/Anchorage/);
  const none = planRows([], [{ path: '/bookings/n.json', booking: { ...stay.booking, start: { at: '2026-11-20T15:00:00-09:00' }, end: { at: '2026-11-27T11:00:00-09:00' } } }], { fallbackTz: AK });
  assert.deepEqual(none.map((r) => r.from), ['booking', 'end']);
  assert.match(none[0].note, /"" isn't one annai knows/);
  // An end before its start: shown as written, no nights.
  const back = planRows([], [stayTo('back', '2026-11-18T11:00:00-09:00')], { fallbackTz: 'UTC' });
  assert.deepEqual(back.map((r) => [r.from, r.day]), [['booking', '2026-11-20'], ['end', '2026-11-18']]);
  // A time with no offset is read on its zone's clock (here the fallback's), not the phone's.
  const bare = planRows([], [{ path: '/bookings/b.json', booking: { ...flight.booking, start: { at: '2026-11-20T11:20:00', tz: 'Nowhere' }, end: undefined } }], { fallbackTz: AK });
  assert.deepEqual([bare[0].day, bare[0].time], ['2026-11-20', '11:20']);
  assert.match(bare[0].note, /"Nowhere" isn't one annai knows/);
  // Odd shapes: never thrown, never dropped.
  for (const b of [{ kind: 'lodging', start: 'soon', end: 7 }, { kind: 'lodging', start: { at: 3 }, end: { at: null } }, { kind: 7 }, {}]) {
    assert.equal(planRows([], [{ path: '/bookings/x.json', booking: /** @type {any} */ (b) }], { fallbackTz: 'UTC' }).filter((r) => r.from === 'booking').length, 1);
  }
});

test('a booking whose departure could not be read is Not on a day and says why there, with its mark; one with no time that Shiori did not name says nothing, nor one whose check-out is missing (unread-part-next)', () => {
  const LA = 'America/Los_Angeles';
  const pass = { id: 'oa482', kind: 'flight', status: 'unverified', title: 'Osprey Air OA 482', unsure: ['start'], end: { at: '2027-04-12T09:40:00-07:00', tz: LA } };
  const rowsOf = (/** @type {any} */ b) => planDays(planRows([], [{ path: '/bookings/x.json', booking: b }], { fallbackTz: LA }), {});
  const at = { at: '2027-04-12T07:25:00-07:00', tz: LA };
  assert.deepEqual(rowsOf(pass).notOnDay.map((r) => [r.item.title, r.note, r.checkFields]), [['Osprey Air OA 482', 'Its date or time is missing.', ['start']]]);
  assert.deepEqual(rowsOf({ kind: 'restaurant', status: 'unverified', title: 'Testville Diner', unsure: ['start'] }).notOnDay.map((r) => [r.note, r.checkFields]), [['Its date or time is missing.', ['start']]], 'a dinner too');
  assert.deepEqual(rowsOf({ ...pass, unsure: [] }).notOnDay.map((r) => [r.note, r.checkFields]), [['', []]]);
  assert.deepEqual(rowsOf({ ...pass, start: at }).days[0].rows.map((r) => r.note), ['', ''], 'a departure she only doubts says nothing: it has its day');
  const told = rowsOf({ ...pass, start: at, unsure: [] });
  assert.deepEqual([told.notOnDay, told.days.map((d) => d.key), told.days[0].rows.map((r) => [r.time, r.note])], [[], ['2027-04-12'], [['07:25', ''], ['09:40', '']]]);
  const stay = rowsOf({ id: 'inn', kind: 'lodging', status: 'unverified', title: 'Cedar Hollow Lodge', unsure: ['end'], start: at });
  assert.deepEqual([stay.notOnDay, stay.days[0].rows.map((r) => [r.note, r.checkFields])], [[], [['', ['end']]]]);
});

test('checkFields comes from checkOf: an old unverified booking lists every part it has, a new one its unsure fields, an old confirmed one none; no row has a check of the booking as a whole (booking-say round 4)', () => {
  const old = { path: '/bookings/old.json', booking: { id: 'old', kind: 'flight', status: 'unverified', source: '/files/a.pdf', start: flight.booking.start, end: flight.booking.end, title: 'ANNAI AIR AN 7', fields: { seat: '14C' } } };
  const seat = { path: '/bookings/seat.json', booking: { ...flight.booking, id: 'seat', unsure: ['seat', 'wings'], fields: { seat: '14C' } } };
  const ok = { path: '/bookings/ok.json', booking: { id: 'ok', kind: 'flight', status: 'confirmed', source: '/files/a.pdf', start: flight.booking.start } };
  const bare = { path: '/bookings/bare.json', booking: { id: 'bare', kind: 'flight', status: 'unverified', source: '/files/a.pdf' } };
  const got = planRows([], [old, seat, ok, bare], { fallbackTz: 'UTC' });
  assert.deepEqual(Object.fromEntries(got.map((r) => [r.path, r.checkFields])), {
    '/bookings/old.json': ['title', 'start', 'end', 'seat'], '/bookings/seat.json': ['seat'], '/bookings/ok.json': [], '/bookings/bare.json': [],
  });
  assert.ok(got.every((r) => !('check' in r)), 'no row carries a check of the whole booking');
  // A plan item that stands for a booking carries its marks.
  const item = { path: '/plan/fly.json', item: { id: 'fly', title: 'Fly', fixed: true, booking: '/bookings/seat.json' } };
  const [r] = planRows([item], [seat], { fallbackTz: 'UTC' });
  assert.deepEqual([r.from, r.checkFields], ['item', ['seat']]);
  const [o] = planRows([{ path: '/plan/fly.json', item: { ...item.item, booking: '/bookings/old.json' } }], [old], { fallbackTz: 'UTC' });
  assert.deepEqual([o.from, o.checkFields], ['item', ['title', 'start', 'end', 'seat']], 'an old booking too');
  // A set's quiet lines carry none of their booking's marks.
  const nights = planRows([], [{ path: '/bookings/inn.json', booking: { id: 'inn', kind: 'lodging', status: 'unverified', source: '/files/i.pdf', title: 'Old Inn', start: stay.booking.start, end: stay.booking.end } }], { fallbackTz: 'UTC' });
  assert.deepEqual([...new Set(nights.filter((x) => x.from === 'line').map((x) => JSON.stringify(x.checkFields)))], ['[]']);
  assert.deepEqual(nights.filter((x) => x.from !== 'line').map((x) => x.checkFields), [['title', 'start', 'end'], ['title', 'start', 'end']], 'its check-in and check-out rows carry them');
});

test("Now's next items include a flight booking no plan item stands for, and never a night line", async () => {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const trip = await createTrip(ws, { title: 'Anchorage' });
  for (const b of [flight, stay]) await ws.write(trip, b.path, b.booking, { author: 'user' });
  const { rows } = await tripPlan(ws, trip);
  const next = upcoming(rows, Date.parse('2026-11-20T08:00:00-08:00'), 10);
  assert.deepEqual(next.map((r) => [r.from, r.path]), [['booking', '/bookings/flight.json'], ['end', '/bookings/flight.json'], ['booking', '/bookings/stay.json'], ['end', '/bookings/stay.json']]);
  assert.equal(rows.filter((r) => r.from === 'line').length, 6);
});

test("a plan item linking a booking stands for it only on its own day: a stay keeps its check-in row when the item is its check-out or a breakfast (the review of seeing-bookings, R1)", () => {
  const at = (/** @type {string} */ id, /** @type {string} */ when, /** @type {string} */ booking) => ({ path: `/plan/${id}.json`, item: { id, title: id, fixed: true, start: { at: when, tz: AK }, booking } });
  const days = (/** @type {any[]} */ items, /** @type {any} */ b) => planRows(items, [b], { fallbackTz: 'UTC' }).filter((r) => r.from !== 'line').map((r) => `${r.from}@${r.day}`);
  // R1: only a check-out item: the check-in is still a row, the check-out the item.
  assert.deepEqual(days([at('out', '2026-11-27T11:00:00-09:00', '/bookings/stay.json')], stay), ['item@2026-11-27', 'booking@2026-11-20']);
  // R1b: a breakfast mid-stay: check-in and check-out both stay.
  assert.deepEqual(days([at('breakfast', '2026-11-22T08:00:00-09:00', '/bookings/stay.json')], stay), ['item@2026-11-22', 'booking@2026-11-20', 'end@2026-11-27']);
  // A flight whose linked item is on another day (a reminder to check in online the day before): the flight is still on its day.
  assert.deepEqual(days([at('online', '2026-11-19T11:20:00-08:00', '/bookings/flight.json')], flight), ['item@2026-11-19', 'booking@2026-11-20', 'end@2026-11-20']);
  // A booking with no time that a plan item stands for isn't also "Not on a day".
  const untimed = { path: '/bookings/pass.json', booking: { ...pass.booking } };
  assert.deepEqual(days([at('museum', '2026-11-21T10:00:00-09:00', '/bookings/pass.json')], untimed), ['item@2026-11-21']);
});

test('a restored plan item with no offset gives the same instant everywhere a stored time is read: the Plan, its reminders and the calendar file', async () => {
  const { planWatches } = await import('../../src/core/live/plan-watches.js');
  const { planToIcs } = await import('../../src/core/ics.js');
  const dinner = { id: 'dinner', title: 'Dinner with Sam', fixed: true, start: { at: '2026-11-21T18:30', tz: AK }, end: { at: '2026-11-21T20:00', tz: AK } };
  const want = Date.parse('2026-11-21T18:30:00-09:00');
  const [row] = planRows([{ path: '/plan/dinner.json', item: dinner }], [], { fallbackTz: 'UTC' });
  assert.equal(row.at, want);
  const watches = planWatches([{ path: '/plan/dinner.json', item: dinner }], new Map(), { fallbackTz: 'UTC' });
  assert.ok(watches.length > 0);
  for (const w of watches) assert.deepEqual([w.when.at, w.when.end], [want, Date.parse('2026-11-21T20:00:00-09:00')], w.id);
  const { text } = planToIcs([dinner, { id: 'museum', title: 'Museum day', kind: 'all-day', fixed: true, start: { at: '2026-11-22T00:00', tz: AK } }], { name: 'Anchorage', tripId: 't-1', now: 0 });
  assert.match(text, /DTSTART:20261122T033000Z\r\nDTEND:20261122T050000Z/);
  assert.match(text, /DTSTART;VALUE=DATE:20261122/);
});

test("a plan item written in another zone than its booking still stands for it on the booking's day: a red-eye isn't shown twice (the second review, X1)", () => {
  const redeye = { path: '/bookings/f.json', booking: { id: 'f', kind: 'flight', status: 'unverified', source: '/files/f.pdf', unsure: [], title: 'Red-eye',
    start: { at: '2026-11-20T23:30:00-08:00', tz: LA }, end: { at: '2026-11-21T07:30:00-05:00', tz: NY } } };
  for (const tz of [NY, 'UTC']) {
    const at = tz === NY ? '2026-11-21T02:30:00-05:00' : '2026-11-21T07:30:00Z';
    const item = { path: '/plan/f.json', item: { id: 'f', title: 'Red-eye', fixed: true, start: { at, tz }, booking: '/bookings/f.json' } };
    // The item stands for the departure; the arrival is a row of its own, the next day.
    assert.deepEqual(planRows([item], [redeye], { fallbackTz: LA }).map((r) => [r.from, r.day]), [['item', '2026-11-21'], ['end', '2026-11-21']], tz);
  }
  // A stay's check-out item written in UTC, already the next day there: still the check-out's day in Anchorage.
  const out = { path: '/plan/out.json', item: { id: 'out', title: 'Check out', fixed: true, start: { at: '2026-11-27T03:00:00Z', tz: 'UTC' }, booking: '/bookings/stay.json' } };
  const late = { path: '/bookings/stay.json', booking: { ...stay.booking, end: { at: '2026-11-26T18:00:00-09:00', tz: AK } } };
  assert.equal(planRows([out], [late], { fallbackTz: 'UTC' }).some((r) => r.from === 'end'), false);
});

// The drive-test follow-ups, section 2: everything with a start and an end on a later day is a set: its start row, a quiet line on each
// day between, and its end as a row of its own.
const { rowName, lineName } = await import('../../src/ui/format.js');
const car = { path: '/bookings/car.json', booking: { id: 'car', kind: 'car', status: 'unverified', source: '/files/car.pdf', unsure: [], title: 'Test Rentals compact',
  place: { name: 'Airport lot', lat: 61.17, lng: -149.99 }, start: { at: '2026-11-20T10:00:00-09:00', tz: AK }, end: { at: '2026-11-27T09:00:00-09:00', tz: AK } } };
/** Each row as from@day time name. @param {import('../../src/core/plan.js').PlanRow[]} rows */
const shown = (rows) => rows.map((r) => `${r.from}@${r.day} ${r.time}${r.end ? `–${r.end}` : ''} ${r.line ? lineName(r) : rowName(r)}`);

test('a car: Pick up at its time with no end, a quiet line for each day between (day 2 of 8 … 7 of 8), Return at its time, a regular row', () => {
  const rows = planRows([], [car], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(rows), [
    'booking@2026-11-20 10:00 Pick up · Test Rentals compact', 'end@2026-11-27 09:00 Return · Test Rentals compact',
    ...[2, 3, 4, 5, 6, 7].map((n) => `line@2026-11-${19 + n}  Test Rentals compact · day ${n} of 8`)]);
  const ret = rows[1];
  // The return is a link to the booking, at its place, and counts for Now; a line is neither. Like the pick-up, a booking's own row, it
  // says nothing of what can move (null: nobody said).
  assert.deepEqual([ret.item.fixed, ret.item.place.name, ret.bookingPath, ret.at], [null, 'Airport lot', '/bookings/car.json', Date.parse('2026-11-27T09:00:00-09:00')]);
  assert.deepEqual([rows[2].at, rows[2].time, rows[2].line], [null, '', { n: 2, of: 8 }]);
  const next = upcoming(rows, Date.parse('2026-11-21T12:00:00-09:00'), 10);
  assert.deepEqual(next.map((r) => r.from), ['end']);
  // A car with no title: its kind's word.
  assert.deepEqual(shown(planRows([], [{ ...car, booking: { ...car.booking, title: undefined } }], { fallbackTz: 'UTC' })).slice(0, 3),
    ['booking@2026-11-20 10:00 Pick up · Car', 'end@2026-11-27 09:00 Return · Car', 'line@2026-11-21  Car · day 2 of 8']);
});

test('anything else over several days ends with an Ends row; a train with Arrive; a stay keeps its words', () => {
  const fest = { path: '/bookings/fest.json', booking: { id: 'fest', kind: 'event', status: 'confirmed', source: '/files/f.pdf', title: 'Folk festival',
    start: { at: '2026-11-21T12:00:00-09:00', tz: AK }, end: { at: '2026-11-23T22:00:00-09:00', tz: AK } } };
  assert.deepEqual(shown(planRows([], [fest], { fallbackTz: 'UTC' })), [
    'booking@2026-11-21 12:00 Folk festival', 'end@2026-11-23 22:00 Ends · Folk festival', 'line@2026-11-22  Folk festival · day 2 of 3']);
  const train = { path: '/bookings/t.json', booking: { ...fest.booking, id: 't', kind: 'rail', title: 'Night train', start: { at: '2026-11-21T20:00:00-09:00', tz: AK }, end: { at: '2026-11-22T08:00:00-09:00', tz: AK } } };
  assert.deepEqual(shown(planRows([], [train], { fallbackTz: 'UTC' })), ['booking@2026-11-21 20:00 Night train', 'end@2026-11-22 08:00 Arrive · Night train']);
  assert.deepEqual(shown(planRows([], [stayTo('s', '2026-11-22T11:00:00-09:00')], { fallbackTz: 'UTC' })), [
    'booking@2026-11-20 15:00 Check in · Hotel Aurora Test', 'end@2026-11-22 11:00 Check out · Hotel Aurora Test', 'line@2026-11-21  Staying at Hotel Aurora Test · night 2 of 2']);
  // A plan item with no booking draws its own set, in its own kind's words; one on a single day is one row, as before.
  const hike = { path: '/plan/hike.json', item: { id: 'hike', title: 'Hut trek', fixed: false, start: { at: '2026-11-21T08:00:00-09:00', tz: AK }, end: { at: '2026-11-22T16:00:00-09:00', tz: AK } } };
  const lunch = { path: '/plan/lunch.json', item: { id: 'lunch', title: 'Lunch', fixed: false, start: { at: '2026-11-21T12:00:00-09:00', tz: AK }, end: { at: '2026-11-21T13:00:00-09:00', tz: AK } } };
  const rows = planRows([hike, lunch], [], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(rows), ['item@2026-11-21 08:00 Hut trek', 'end@2026-11-22 16:00 Ends · Hut trek', 'item@2026-11-21 12:00–13:00 Lunch']);
  // The end row goes to the item's details, and is as flexible (○) as the item; the start row is the item without its end.
  assert.deepEqual([rows[1].path, rows[1].item.fixed, rows[0].item.fixed, 'end' in rows[0].item], ['/plan/hike.json', false, false, false]);
  // An all-day item over two days stays one row.
  const museum = { path: '/plan/m.json', item: { id: 'm', title: 'Museum days', kind: 'all-day', fixed: true, start: { at: '2026-11-21T00:00', tz: AK }, end: { at: '2026-11-23T00:00', tz: AK } } };
  assert.deepEqual(planRows([museum], [], { fallbackTz: 'UTC' }).map((r) => r.from), ['item']);
});

test('review focus 1: a booking with only a start, an end before its start, or a zone annai does not know is one row, as before, with no lines', () => {
  const only = planRows([], [{ ...car, booking: { ...car.booking, end: undefined } }], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(only), ['booking@2026-11-20 10:00 Test Rentals compact']);
  const back = planRows([], [{ ...car, booking: { ...car.booking, end: { at: '2026-11-18T09:00:00-09:00', tz: AK } } }], { fallbackTz: 'UTC' });
  assert.deepEqual(back.map((r) => [r.from, r.time, r.end, r.endDays]), [['booking', '10:00', '09:00', -2]]);
  const odd = planRows([], [{ ...car, booking: { ...car.booking, start: { ...car.booking.start, tz: 'Alaska' }, end: { ...car.booking.end, tz: 'Alaska' } } }], { fallbackTz: AK });
  assert.deepEqual(odd.map((r) => [r.from, r.time, r.end, r.endDays]), [['booking', '10:00', '09:00', 7]]);
  assert.match(odd[0].note, /"Alaska" isn't one annai knows/);
});

test('review focus 2: a stay and a plan item for it with slightly different times are one set, from the booking', () => {
  const item = { path: '/plan/in.json', item: { id: 'in', title: 'Hotel Aurora Test', kind: 'lodging', fixed: true, booking: '/bookings/stay.json',
    start: { at: '2026-11-20T16:00:00-09:00', tz: AK }, end: { at: '2026-11-27T10:00:00-09:00', tz: AK } } };
  const rows = planRows([item], [stay], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(rows), [
    'item@2026-11-20 16:00 Hotel Aurora Test', 'end@2026-11-27 11:00 Check out · Hotel Aurora Test',
    ...[2, 3, 4, 5, 6, 7].map((n) => `line@2026-11-${19 + n}  Staying at Hotel Aurora Test · night ${n} of 7`)]);
  assert.equal(rows[1].path, '/bookings/stay.json');
});

test('review focus 3: a red-eye is its departure, then Arrive the next day, with no lines between', () => {
  const redeye = { path: '/bookings/f.json', booking: { id: 'f', kind: 'flight', status: 'unverified', source: '/files/f.pdf', unsure: [], title: 'AN 9 red-eye',
    start: { at: '2026-11-20T23:30:00-08:00', tz: LA }, end: { at: '2026-11-21T07:30:00-05:00', tz: NY } } };
  assert.deepEqual(shown(planRows([], [redeye], { fallbackTz: 'UTC' })), ['booking@2026-11-20 23:30 AN 9 red-eye', 'end@2026-11-21 07:30 Arrive · AN 9 red-eye']);
});

test('a booking with no good times draws its set from the plan item that stands for it and spans days, the earliest; the booking adds no row', () => {
  const bare = { path: '/bookings/car.json', booking: { id: 'car', kind: 'car', status: 'unverified', source: '/files/car.pdf', unsure: [], title: 'Test Rentals compact' } };
  const rent = (/** @type {string} */ id, /** @type {string} */ start) => ({ path: `/plan/${id}.json`, item: { id, title: `Rental car ${id}`, fixed: true, booking: '/trip/bookings/car.json',
    start: { at: start, tz: AK }, end: { at: '2026-11-23T10:00:00-09:00', tz: AK }, place: { name: 'Airport lot' } } });
  const rows = planRows([rent('b', '2026-11-21T10:00:00-09:00'), rent('a', '2026-11-20T10:00:00-09:00')], [bare], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(rows), [
    'item@2026-11-21 10:00–10:00 Rental car b', 'item@2026-11-20 10:00 Pick up · Rental car a', 'end@2026-11-23 10:00 Return · Rental car a',
    'line@2026-11-21  Rental car a · day 2 of 4', 'line@2026-11-22  Rental car a · day 3 of 4']);
  // The end row and the lines go to the booking's details.
  assert.deepEqual([rows[2].path, rows[2].bookingPath, rows[2].item.place.name], ['/plan/a.json', '/bookings/car.json', 'Airport lot']);
  // A return item standing for it on the last day leaves no second Return row.
  const back = { path: '/plan/back.json', item: { id: 'back', title: 'Return the car', fixed: true, booking: '/bookings/car.json', start: { at: '2026-11-23T09:30:00-09:00', tz: AK } } };
  assert.deepEqual(planRows([rent('a', '2026-11-20T10:00:00-09:00'), back], [bare], { fallbackTz: 'UTC' }).map((r) => r.from), ['item', 'line', 'line', 'item']);
  // A stay whose times Shiori wrote under other names: the item's days, in the stay's words.
  const hotel = { path: '/bookings/h.json', booking: { id: 'h', kind: 'lodging', status: 'unverified', source: '/files/h.pdf', checkin: '2026-11-20 15:00', checkout: '2026-11-22 11:00' } };
  const stayItem = { path: '/plan/h.json', item: { id: 'h', title: 'Hotel Aurora Test', fixed: true, booking: '/bookings/h.json', start: { at: '2026-11-20T15:00', tz: AK }, end: { at: '2026-11-22T11:00', tz: AK } } };
  assert.deepEqual(shown(planRows([stayItem], [hotel], { fallbackTz: 'UTC' })), [
    'item@2026-11-20 15:00 Check in · Hotel Aurora Test', 'end@2026-11-22 11:00 Check out · Hotel Aurora Test', 'line@2026-11-21  Staying at Hotel Aurora Test · night 2 of 2']);
});

test('review 2: an end row is not at the start: a flight or train Arrive has no place; a one-way car is where it was dropped; a stay and a round trip keep theirs', () => {
  const at = (/** @type {any} */ b) => planRows([], [{ path: '/bookings/x.json', booking: { ...car.booking, ...b } }], { fallbackTz: 'UTC' }).find((r) => r.from === 'end')?.item.place;
  // A car with a drop-off elsewhere (a name, or a place with one): that; one the model wrote as something else: none.
  assert.deepEqual(at({ fields: { dropoff: 'Downtown desk' } }), { name: 'Downtown desk' });
  assert.deepEqual(at({ fields: { dropoff: { name: 'Downtown desk', lat: 61.2, lng: -149.9 } } })?.name, 'Downtown desk');
  assert.equal(at({ fields: { dropoff: 42 } }), undefined);
  // A blank drop-off says nothing (`there`): the car returns where it was picked up (it was a Return row with no place, for records written when a blank was stored).
  assert.equal(at({ fields: { dropoff: '' } })?.name, 'Airport lot');
  assert.equal(at({ fields: { dropoff: '  ' } })?.name, 'Airport lot');
  assert.equal(at({ fields: { other: 1 } })?.name, 'Airport lot');
  assert.equal(at({})?.name, 'Airport lot');
  // A stay keeps its place; a flight and a train do not, so Plan legs, Drive and Directions don't point at the origin.
  assert.equal(planRows([], [stay], { fallbackTz: 'UTC' }).find((r) => r.from === 'end')?.item.place.name, 'Hotel Aurora Test');
  const far = (/** @type {string} */ kind) => ({ path: '/bookings/f.json', booking: { id: 'f', kind, status: 'unverified', source: '/files/f.pdf', unsure: [], title: 'Night one', place: { name: 'Origin', lat: 61, lng: -149 },
    start: { at: '2026-11-20T23:30:00-08:00', tz: LA }, end: { at: '2026-11-21T07:30:00-05:00', tz: NY } } });
  for (const kind of ['flight', 'rail']) {
    const [start, end] = planRows([], [far(kind)], { fallbackTz: 'UTC' });
    assert.deepEqual([start.item.place?.name, end.item.place, legKm(start, end)], ['Origin', undefined, null]);
  }
  // A plan item drawing the set takes the linked booking's drop-off too.
  const bare = { path: '/bookings/car.json', booking: { id: 'car', kind: 'car', status: 'unverified', source: '/files/car.pdf', unsure: [], fields: { dropoff: 'Downtown desk' } } };
  const item = { path: '/plan/c.json', item: { id: 'c', title: 'Rental', fixed: true, booking: '/bookings/car.json', place: { name: 'Airport lot' }, start: car.booking.start, end: car.booking.end } };
  assert.deepEqual(planRows([item], [bare], { fallbackTz: 'UTC' }).find((r) => r.from === 'end')?.item.place, { name: 'Downtown desk' });
});

test('review 7: a second multi-day item for a booking with no times keeps its end; only the one drawing the set, or one whose booking draws, loses it', () => {
  const bare = { path: '/bookings/car.json', booking: { id: 'car', kind: 'car', status: 'unverified', source: '/files/car.pdf', unsure: [], title: 'Test Rentals compact' } };
  const rent = (/** @type {string} */ id, /** @type {string} */ day) => ({ path: `/plan/${id}.json`, item: { id, title: `Rental ${id}`, fixed: true, booking: '/bookings/car.json',
    start: { at: `2026-11-${day}T10:00:00-09:00`, tz: AK }, end: { at: '2026-11-23T10:00:00-09:00', tz: AK } } });
  const rows = planRows([rent('a', '20'), rent('b', '21')], [bare], { fallbackTz: 'UTC' });
  const mine = (/** @type {string} */ p) => rows.find((r) => r.from === 'item' && r.path === p);
  assert.deepEqual([mine('/plan/a.json')?.end, mine('/plan/b.json')?.end, mine('/plan/b.json')?.endDays], ['', '10:00', 2]);
  // With a booking that draws its own set, the item (a Check in, a pick-up) stays without its end.
  const rows2 = planRows([rent('a', '20')], [car], { fallbackTz: 'UTC' });
  assert.equal(rows2.find((r) => r.path === '/plan/a.json')?.end, '');
});

test('review 10: an Arrive row names its zone when it differs from the departure\'s, and not when it does not', () => {
  const f = (/** @type {string} */ tz2, /** @type {string} */ end) => planRows([], [{ path: '/bookings/f.json', booking: { id: 'f', kind: 'flight', status: 'unverified', source: '/files/f.pdf', unsure: [], title: 'AN 9',
    start: { at: '2026-11-20T23:30:00-08:00', tz: LA }, end: { at: end, tz: tz2 } } }], { fallbackTz: 'UTC' });
  const [, arrive] = f(NY, '2026-11-21T07:30:00-05:00');
  assert.deepEqual([arrive.time, arrive.endZone], ['07:30', 'ET']);
  assert.equal(f(LA, '2026-11-21T07:30:00-08:00')[1].endZone, '');
  // A red-eye's start row has none.
  assert.equal(f(NY, '2026-11-21T07:30:00-05:00')[0].endZone, '');
});

test("a car rental of kind car, 20 to 23 November, linked to a flight's booking with no times draws as a car's set, as the reminders read it: Pick up and Return at its place, not a flight's Arrive with no place; the booking, which the car is no part of, is Not on a day beside it", async () => {
  const { planWatches } = await import('../../src/core/live/plan-watches.js');
  const ua = { path: '/bookings/ua.json', booking: { id: 'ua', kind: 'flight', status: 'unverified', source: '/files/ua.pdf', unsure: [], title: 'ANNAI AIR AN 123' } };
  const rental = (/** @type {unknown} */ kind) => ({ path: '/plan/car.json', item: { id: 'car', title: 'Car rental', kind, fixed: true, booking: '/trip/bookings/ua.json',
    start: { at: '2026-11-20T10:00:00-09:00', tz: AK }, end: { at: '2026-11-23T10:00:00-09:00', tz: AK }, place: { name: 'Airport lot', lat: 61.17, lng: -149.99 } } });
  for (const kind of ['car', ' Car ']) {
    const rows = planRows([rental(kind)], [ua], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(rows), [
      'item@2026-11-20 10:00 Pick up · Car rental', 'end@2026-11-23 10:00 Return · Car rental',
      'line@2026-11-21  Car rental · day 2 of 4', 'line@2026-11-22  Car rental · day 3 of 4', 'booking@null  ANNAI AIR AN 123'], kind);
    // The flight's booking, which the car is no part of, draws its own row: with no time, under "Not on a day".
    assert.deepEqual(rows.map((r) => r.set?.kind), ['car', 'car', 'car', 'car', undefined], kind);
    assert.deepEqual(planDays(rows, {}).notOnDay.map((r) => r.bookingPath), ['/bookings/ua.json'], kind);
    assert.equal(rows[1].item.place?.name, 'Airport lot', kind); // returned where it was picked up, as a car is
    // The reminders read the same kind from the same table: a car's, with no flight's 2-hour margin and no airport's circle.
    const watches = planWatches([rental(kind)], new Map([[ua.path, ua.booking]]), { fallbackTz: 'UTC' });
    const when = (/** @type {string} */ event) => /** @type {any} */ (watches.find((w) => w.id === `plan:car:${event}`)).when;
    assert.deepEqual([when('leave').by, when('arrived').radius], [Date.parse('2026-11-20T10:00:00-09:00'), 300], kind);
  }
  // With no kind, or a word the table doesn't have, it takes its booking's on the Plan as in the reminders (the neighbour entry, still
  // open): a flight's set, ending with Arrive and no place, and the flight's 2-hour margin.
  for (const kind of [undefined, 'transfer']) {
    const rows = planRows([rental(kind)], [ua], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(rows).slice(0, 2), ['item@2026-11-20 10:00 Car rental', 'end@2026-11-23 10:00 Arrive · Car rental'], String(kind));
    assert.equal(rows[1].item.place, undefined, String(kind));
    const watches = planWatches([rental(kind)], new Map([[ua.path, ua.booking]]), { fallbackTz: 'UTC' });
    assert.equal(/** @type {any} */ (watches.find((w) => w.id === 'plan:car:leave')).when.by, Date.parse('2026-11-20T08:00:00-09:00'), String(kind));
  }
});

test("an item's everyday kind word draws its kind's set, read by the reminders' table: a \"Hotel\" over two nights with no booking is a stay (Check in, Check out, nights), a \"train\" overnight Arrives with no place", () => {
  const item = (/** @type {string} */ kind, /** @type {string} */ title, /** @type {string} */ end) => ({ path: `/plan/${kind.trim()}.json`, item: { id: kind.trim(), title, kind, fixed: true,
    start: { at: '2026-11-20T15:00:00-09:00', tz: AK }, end: { at: end, tz: AK }, place: { name: title, lat: 61.2, lng: -149.9 } } });
  assert.deepEqual(shown(planRows([item(' Hotel ', 'Harbor Inn', '2026-11-22T11:00:00-09:00')], [], { fallbackTz: 'UTC' })), [
    'item@2026-11-20 15:00 Check in · Harbor Inn', 'end@2026-11-22 11:00 Check out · Harbor Inn', 'line@2026-11-21  Staying at Harbor Inn · night 2 of 2']);
  const train = planRows([item('train', 'Night train', '2026-11-21T08:00:00-09:00')], [], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(train), ['item@2026-11-20 15:00 Night train', 'end@2026-11-21 08:00 Arrive · Night train']);
  assert.equal(train[1].item.place, undefined);
});

// kind-next's fix round 1 (F1): a plan item that is another thing than its booking (both a flight, a train, a car or a stay, not the same
// one) draws its own set, keeps its own end and stands for none of the booking's rows, which the booking draws.
const ua = (/** @type {Record<string, any>} */ b = {}) => ({ path: '/bookings/ua.json', booking: { id: 'ua', kind: 'flight', status: 'unverified', source: '/files/ua.pdf', unsure: [], title: 'ANNAI AIR AN 123', place: { name: 'Home airport' },
  start: { at: '2026-11-20T07:00:00-09:00', tz: AK }, end: { at: '2026-11-20T09:00:00-09:00', tz: AK }, ...b } });
const rental = (/** @type {Record<string, any>} */ o = {}) => ({ path: '/plan/car.json', item: { id: 'car', title: 'Car rental', kind: 'car', fixed: true, booking: '/trip/bookings/ua.json',
  start: { at: '2026-11-20T10:00:00-09:00', tz: AK }, end: { at: '2026-11-23T10:00:00-09:00', tz: AK }, place: { name: 'Airport lot', lat: 61.17, lng: -149.99 }, ...o } });
const CAR_SET = ['item@2026-11-20 10:00 Pick up · Car rental', 'end@2026-11-23 10:00 Return · Car rental', 'line@2026-11-21  Car rental · day 2 of 4', 'line@2026-11-22  Car rental · day 3 of 4'];
/** The flight's own rows, 07:00 to 09:00 on the 20th: its departure and its Arrive (carrier-rows-next). */
const UA_ROWS = ['booking@2026-11-20 07:00 ANNAI AIR AN 123', 'end@2026-11-20 09:00 Arrive · ANNAI AIR AN 123'];

test("a car rental of kind car on the booking of a flight with a start and an end draws its own set (Pick up, days, Return on the 23rd), and the flight's row stays (the review of kind-next, F1)", () => {
  for (const kind of ['car', ' Car ']) {
    const rows = planRows([rental({ kind })], [ua()], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(rows), [...CAR_SET, ...UA_ROWS], kind);
    // The car's end is its own row, at its own place, of its set; the flight's rows are the booking's, its departure and its Arrive.
    assert.deepEqual(rows.map((r) => r.set?.kind), ['car', 'car', 'car', 'car', 'flight', 'flight'], kind);
    assert.deepEqual([rows[1].item.place?.name, rows[1].path, rows[4].path, rows[5].path], ['Airport lot', '/plan/car.json', '/bookings/ua.json', '/bookings/ua.json'], kind);
  }
  // A flight item linked to the booking stands for the flight's row on its day, as before; the car beside it is a set of its own, and its
  // Return on the 23rd is not stood for by a flight item (the flight home) on that day.
  const out = { path: '/plan/out.json', item: { id: 'out', title: 'Flight out', kind: 'flight', fixed: true, booking: '/trip/bookings/ua.json', start: { at: '2026-11-20T07:00:00-09:00', tz: AK }, end: { at: '2026-11-20T09:00:00-09:00', tz: AK } } };
  const home = { path: '/plan/home.json', item: { id: 'home', title: 'Flight home', kind: 'flight', fixed: true, booking: '/trip/bookings/ua.json', start: { at: '2026-11-23T12:00:00-09:00', tz: AK } } };
  // The flight item keeps its end (main's row, 07:00–09:00), and the booking draws its Arrive beside it.
  assert.deepEqual(shown(planRows([out, home, rental()], [ua()], { fallbackTz: 'UTC' })), ['item@2026-11-20 07:00–09:00 Flight out', 'item@2026-11-23 12:00 Flight home', ...CAR_SET, 'end@2026-11-20 09:00 Arrive · ANNAI AIR AN 123']);
});

test("a taxi with an end after midnight is one row with its end, on its own booking, the flight's or none; a rental of one night keeps its Pick up and Return (the taxi read \"Pick up\" and \"Return\")", () => {
  const over = { start: { at: '2026-11-20T23:45:00-09:00', tz: AK }, end: { at: '2026-11-21T00:15:00-09:00', tz: AK } };
  const night = { start: { at: '2026-11-20T18:00:00-09:00', tz: AK }, end: { at: '2026-11-21T09:00:00-09:00', tz: AK } };
  const taxi = (/** @type {any} */ o = {}) => rental({ title: 'Taxi to hotel', ...over, ...o });
  const own = { path: '/bookings/ua.json', booking: { id: 'ua', kind: 'car', status: 'unverified', source: '/files/t.pdf', unsure: [], title: 'City Taxi', ...over } };
  assert.deepEqual(shown(planRows([taxi({ booking: undefined })], [], { fallbackTz: 'UTC' })), ['item@2026-11-20 23:45–00:15 Taxi to hotel']);
  assert.deepEqual(shown(planRows([taxi()], [ua()], { fallbackTz: 'UTC' })), ['item@2026-11-20 23:45–00:15 Taxi to hotel', ...UA_ROWS]);
  assert.deepEqual(shown(planRows([taxi()], [own], { fallbackTz: 'UTC' })), ['item@2026-11-20 23:45–00:15 Taxi to hotel']);
  assert.deepEqual(shown(planRows([], [own], { fallbackTz: 'UTC' })), ['booking@2026-11-20 23:45–00:15 City Taxi']);
  assert.deepEqual(shown(planRows([rental({ ...night, booking: undefined })], [], { fallbackTz: 'UTC' })), ['item@2026-11-20 18:00 Pick up · Car rental', 'end@2026-11-21 09:00 Return · Car rental']);
});

test("a car kept 4 hours or more is a rental: over one night it keeps its Return, by its own times or its car booking's (21:00 to 07:00 lost it); on one day it is one row, as before", () => {
  const span = (/** @type {string} */ from, /** @type {string} */ to) => ({ start: { at: `2026-11-${from}:00-09:00`, tz: AK }, end: { at: `2026-11-${to}:00-09:00`, tz: AK } });
  const own = (/** @type {any} */ times) => ({ path: '/bookings/ua.json', booking: { id: 'ua', kind: 'car', status: 'unverified', source: '/files/t.pdf', unsure: [], title: 'Hertz', ...times } });
  const pick = rental({ title: 'Pick up car', start: { at: '2026-11-20T21:00:00-09:00', tz: AK }, end: undefined });
  const night = span('20T21:00', '21T07:00');
  assert.deepEqual(shown(planRows([pick], [own(night)], { fallbackTz: 'UTC' })), ['item@2026-11-20 21:00 Pick up car', 'end@2026-11-21 07:00 Return · Hertz']);
  assert.deepEqual(shown(planRows([], [own(night)], { fallbackTz: 'UTC' })), ['booking@2026-11-20 21:00 Pick up · Hertz', 'end@2026-11-21 07:00 Return · Hertz']);
  // Both sides of the 4 hours, over midnight.
  const bare = (/** @type {any} */ times) => shown(planRows([rental({ booking: undefined, ...times })], [], { fallbackTz: 'UTC' }));
  assert.deepEqual(bare(span('20T22:00', '21T02:00')), ['item@2026-11-20 22:00 Pick up · Car rental', 'end@2026-11-21 02:00 Return · Car rental']);
  assert.deepEqual(bare(span('20T22:00', '21T01:59')), ['item@2026-11-20 22:00–01:59 Car rental']);
  // A day's hire is one row with its end, as before.
  assert.deepEqual(bare(span('20T09:00', '20T18:00')), ['item@2026-11-20 09:00–18:00 Car rental']);
  assert.deepEqual(shown(planRows([], [own(span('20T09:00', '20T18:00'))], { fallbackTz: 'UTC' })), ['booking@2026-11-20 09:00–18:00 Hertz']);
});

test("a car pick-up with no end on a timed flight's booking is a row of its own, and the flight's row stays (the review of kind-next, F1)", () => {
  const pick = rental({ title: 'Car pick-up', end: undefined });
  assert.deepEqual(shown(planRows([pick], [ua()], { fallbackTz: 'UTC' })), ['item@2026-11-20 10:00 Car pick-up', ...UA_ROWS]);
});

test("a flight's booking with a start only, and a car on the 21st to 23rd: the flight's row is drawn beside the car's set (the review of kind-next, F1)", () => {
  const rows = planRows([rental({ start: { at: '2026-11-21T10:00:00-09:00', tz: AK } })], [ua({ end: undefined })], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(rows), ['item@2026-11-21 10:00 Pick up · Car rental', 'end@2026-11-23 10:00 Return · Car rental', 'line@2026-11-22  Car rental · day 2 of 3', 'booking@2026-11-20 07:00 ANNAI AIR AN 123']);
});

test("a stay's booking with a start only, and a car linked to it: the stay's Check in is drawn beside the car's set (the review of kind-next, F1)", () => {
  const inn = { path: '/bookings/ua.json', booking: { id: 'ua', kind: 'lodging', status: 'unverified', source: '/files/ua.pdf', unsure: [], title: 'Harbor Inn', start: { at: '2026-11-20T15:00:00-09:00', tz: AK } } };
  assert.deepEqual(shown(planRows([rental()], [inn], { fallbackTz: 'UTC' })), [...CAR_SET, 'booking@2026-11-20 15:00 Check in · Harbor Inn']);
});

test("a hotel item of kind lodging over two nights on a timed flight's booking is a stay's set (Check in, Check out, nights), and the flight's row stays (the review of kind-next, F1)", () => {
  const inn = { path: '/plan/inn.json', item: { id: 'inn', title: 'Harbor Inn', kind: 'lodging', fixed: true, booking: '/trip/bookings/ua.json',
    start: { at: '2026-11-20T15:00:00-09:00', tz: AK }, end: { at: '2026-11-22T11:00:00-09:00', tz: AK } } };
  assert.deepEqual(shown(planRows([inn], [ua()], { fallbackTz: 'UTC' })), [
    'item@2026-11-20 15:00 Check in · Harbor Inn', 'end@2026-11-22 11:00 Check out · Harbor Inn', 'line@2026-11-21  Staying at Harbor Inn · night 2 of 2', ...UA_ROWS]);
});

test("a car that ends where a stay's booking does, linked to it, is no plan item of the stay's: the stay's check-out says nobody said (null), and the car's Return is its own (the review of kind-next, F1)", () => {
  const inn = { path: '/bookings/ua.json', booking: { id: 'ua', kind: 'lodging', status: 'unverified', source: '/files/ua.pdf', unsure: [], title: 'Harbor Inn', place: { name: 'Harbor Inn' },
    start: { at: '2026-11-20T15:00:00-09:00', tz: AK }, end: { at: '2026-11-23T10:00:00-09:00', tz: AK } } };
  const rows = planRows([rental()], [inn], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(rows), [...CAR_SET, 'booking@2026-11-20 15:00 Check in · Harbor Inn', 'end@2026-11-23 10:00 Check out · Harbor Inn',
    'line@2026-11-21  Staying at Harbor Inn · night 2 of 3', 'line@2026-11-22  Staying at Harbor Inn · night 3 of 3']);
  assert.deepEqual(rows.filter((r) => r.from === 'end').map((r) => [r.path, r.item.fixed]), [['/plan/car.json', true], ['/bookings/ua.json', null]]);
});

test("an overnight flight's booking (22:00 on the 20th to 08:00 on the 21st) with a car linked to it draws all of it: the departure, the car's set, the car's days and Return, and the flight's Arrive (the review of kind-next, F1; the second opinion, finding 2)", () => {
  const night = ua({ start: { at: '2026-11-20T22:00:00-09:00', tz: AK }, end: { at: '2026-11-21T08:00:00-09:00', tz: AK } });
  const rows = planRows([rental()], [night], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(rows), [...CAR_SET, 'booking@2026-11-20 22:00 ANNAI AIR AN 123', 'end@2026-11-21 08:00 Arrive · ANNAI AIR AN 123']);
  assert.deepEqual(rows.slice(4).map((r) => [r.path, r.set?.kind]), [['/bookings/ua.json', 'flight'], ['/bookings/ua.json', 'flight']]);
});

test("an item of a generic word on its booking is still the booking's own thing, as before F1: a ferry item on an other booking stands for its departure (the booking draws its Arrive, as a ferry's: carrier-rows-next), a meal item on its restaurant booking and an event item on an other booking are one row with it (the review of kind-next: the narrow rule)", () => {
  const book = (/** @type {string} */ kind, /** @type {string} */ title) => ({ path: '/bookings/b.json', booking: { id: 'b', kind, status: 'unverified', source: '/files/b.pdf', unsure: [], title,
    start: { at: '2026-11-20T12:00:00-09:00', tz: AK }, end: { at: '2026-11-20T13:30:00-09:00', tz: AK } } });
  const on = (/** @type {string} */ kind, /** @type {string} */ title) => ({ path: '/plan/x.json', item: { id: 'x', title, kind, fixed: true, booking: '/bookings/b.json',
    start: { at: '2026-11-20T12:00:00-09:00', tz: AK }, end: { at: '2026-11-20T13:30:00-09:00', tz: AK } } });
  for (const [bookingKind, kind, title] of [['restaurant', 'meal', 'Dinner at Moose'], ['other', 'event', 'Folk night']]) {
    const rows = planRows([on(kind, title)], [book(bookingKind, `${title} (booking)`)], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(rows), [`item@2026-11-20 12:00–13:30 ${title}`], `${kind} on ${bookingKind}`);
  }
  const ferry = planRows([on('ferry', 'Ferry to Whittier')], [book('other', 'Ferry to Whittier (booking)')], { fallbackTz: 'UTC' });
  // The ferry item keeps its end, as it was on main (12:00–13:30); the booking draws its Arrive beside it.
  assert.deepEqual(shown(ferry), ['item@2026-11-20 12:00–13:30 Ferry to Whittier', 'end@2026-11-20 13:30 Arrive · Ferry to Whittier (booking)']);
  assert.deepEqual(ferry.map((r) => r.bookingPath), ['/bookings/b.json', '/bookings/b.json'], 'one thing: both rows are the booking\'s');
});

test("an overnight ride of kind ferry, bus or coach ends as a flight's or train's does, with Arrive and no place, so the Plan draws no leg from where it left and Driving's strip doesn't list it (the review of kind-next, F2: the reminders' CARRIERS)", async () => {
  const { routeStrip } = await import('../../src/core/now.js');
  const ride = (/** @type {string} */ kind) => ({ path: '/plan/ride.json', item: { id: 'ride', title: 'Night ride to Osaka', kind, fixed: true, place: { name: 'Shinjuku terminal', lat: 35.69, lng: 139.7 },
    start: { at: '2026-11-20T23:00:00-09:00', tz: AK }, end: { at: '2026-11-21T06:30:00-09:00', tz: AK } } });
  const breakfast = { path: '/plan/breakfast.json', item: { id: 'breakfast', title: 'Breakfast in Osaka', fixed: false, place: { name: 'Osaka cafe', lat: 34.69, lng: 135.5 }, start: { at: '2026-11-21T08:00:00-09:00', tz: AK } } };
  const asleep = { lat: 35.1, lng: 136.9 }; // aboard near Nagoya
  for (const kind of ['bus', 'ferry', 'coach', ' Bus ', 'rail', 'flight']) {
    const rows = planRows([ride(kind), breakfast], [], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(rows), ['item@2026-11-20 23:00 Night ride to Osaka', 'end@2026-11-21 06:30 Arrive · Night ride to Osaka', 'item@2026-11-21 08:00 Breakfast in Osaka'], kind);
    const [start, end, next] = rows;
    assert.deepEqual([start.item.place?.name, end.item.place, legKm(end, next)], ['Shinjuku terminal', undefined, null], kind); // no leg from the terminal to the breakfast
    // Aboard near Nagoya at 05:00 AKST the next stop on the strip is the breakfast, not the terminal it left.
    assert.deepEqual(routeStrip(rows, asleep, Date.parse('2026-11-21T05:00:00-09:00'), 'driving').map((s) => s.name), ['Osaka cafe'], kind);
  }
  // Kinds that don't carry the traveller keep the place a set ends at: a stay's check-out, a hike's end.
  for (const kind of ['hike', 'other', 'meal']) {
    const rows = planRows([ride(kind)], [], { fallbackTz: 'UTC' });
    assert.deepEqual([rows[1].item.place?.name, shown(rows)[1]], ['Shinjuku terminal', 'end@2026-11-21 06:30 Ends · Night ride to Osaka'], kind);
  }
});

// kind-next's fix round 2.
test("a ride booked as `other` (the booking format has no kind for a ferry) with times, and a ferry item linked to it, ends as a ride does: Arrive, no place, no leg to the breakfast, and Driving's strip doesn't list the port (the re-review of kind-next, R1)", async () => {
  const { routeStrip } = await import('../../src/core/now.js');
  const ticket = { path: '/bookings/ferry.json', booking: { id: 'ferry', kind: 'other', status: 'unverified', source: '/files/ferry.pdf', unsure: [], title: 'Ferry ticket', place: { name: 'Port A', lat: 35.65, lng: 139.8 },
    start: { at: '2026-11-20T19:00:00-09:00', tz: AK }, end: { at: '2026-11-21T07:00:00-09:00', tz: AK } } };
  const ferry = (/** @type {Record<string, any>} */ o = {}) => ({ path: '/plan/ferry.json', item: { id: 'ferry', title: 'Night ferry', kind: 'ferry', fixed: true, booking: '/trip/bookings/ferry.json',
    start: { at: '2026-11-20T19:00:00-09:00', tz: AK }, place: { name: 'Port A', lat: 35.65, lng: 139.8 }, ...o } });
  const breakfast = { path: '/plan/breakfast.json', item: { id: 'breakfast', title: 'Breakfast in Osaka', fixed: false, place: { name: 'Osaka cafe', lat: 34.69, lng: 135.5 }, start: { at: '2026-11-21T08:00:00-09:00', tz: AK } } };
  const asleep = { lat: 35.1, lng: 136.9 }; // aboard near Nagoya
  const end = { at: '2026-11-21T07:00:00-09:00', tz: AK };
  for (const [what, o] of /** @type {[string, Record<string, any>][]} */ ([['no end of its own', {}], ['its own end', { end }]])) {
    for (const kind of ['ferry', 'bus', 'coach']) {
      const rows = planRows([ferry({ kind, ...o }), breakfast], [ticket], { fallbackTz: 'UTC' }).sort((a, b) => /** @type {number} */ (a.at) - /** @type {number} */ (b.at));
      assert.deepEqual(shown(rows), ['item@2026-11-20 19:00 Night ferry', 'end@2026-11-21 07:00 Arrive · Ferry ticket', 'item@2026-11-21 08:00 Breakfast in Osaka'], `${kind}, ${what}`);
      assert.deepEqual([rows[1].item.place, legKm(rows[1], rows[2])], [undefined, null], `${kind}, ${what}`); // no port, so no leg from it to the breakfast
      assert.deepEqual(routeStrip(rows, asleep, Date.parse('2026-11-21T05:00:00-09:00'), 'driving').map((s) => s.name), ['Osaka cafe'], `${kind}, ${what}`);
    }
  }
  // Only a booking of kind other takes a ride's word from an item: a shuttle linked to a stay's or a car's booking leaves its Check out and Return.
  for (const [kind, last] of [['lodging', 'end@2026-11-21 07:00 Check out · Ferry ticket'], ['car', 'end@2026-11-21 07:00 Return · Ferry ticket']]) {
    const rows = planRows([ferry({ kind: 'bus' })], [{ path: ticket.path, booking: { ...ticket.booking, kind } }], { fallbackTz: 'UTC' });
    assert.equal(shown(rows.filter((r) => r.from === 'end')).join(), last, kind);
  }
  // A booking of kind other whose items say nothing of a ride (an event item, or none) keeps its "Ends" at the booking's place.
  // A package booked as other with a flight or a train item on it is no ride: a flight and a train have their own booking kinds.
  for (const items of [[], [ferry({ kind: 'event' })], [ferry({ kind: undefined })], [ferry({ kind: 'flight' })], [ferry({ kind: 'rail' })]]) {
    const rows = planRows(items, [ticket], { fallbackTz: 'UTC' });
    const last = rows.filter((r) => r.from === 'end')[0];
    assert.deepEqual([last.set?.kind, last.item.place?.name, shown([last])[0]], ['other', 'Port A', 'end@2026-11-21 07:00 Ends · Ferry ticket'], JSON.stringify(items.map((x) => x.item.kind)));
  }
});

test("an untitled ride stored as `other`, with a ride item linked to it, is named by the ride's kind on its Arrive row, as an untitled ride booking is, not \"Booking\" (booking-next fix 1)", () => {
  const ticket = { path: '/bookings/ferry.json', booking: { id: 'ferry', kind: 'other', status: 'unverified', source: '/files/ferry.pdf', unsure: [], place: { name: 'Port A', lat: 35.65, lng: 139.8 },
    start: { at: '2026-11-20T19:00:00-09:00', tz: AK }, end: { at: '2026-11-21T07:00:00-09:00', tz: AK } } };
  const ride = (/** @type {string} */ kind) => ({ path: '/plan/ferry.json', item: { id: 'ferry', title: 'Night ride', kind, fixed: true, booking: '/trip/bookings/ferry.json', start: { at: '2026-11-20T19:00:00-09:00', tz: AK } } });
  const last = (/** @type {any[]} */ its, /** @type {any} */ b = ticket) => shown(planRows(its, [b], { fallbackTz: 'UTC' }).filter((r) => r.from === 'end'))[0];
  for (const [kind, word] of [['ferry', 'Ferry'], ['bus', 'Bus'], ['coach', 'Coach']]) {
    assert.equal(last([ride(kind)]), `end@2026-11-21 07:00 Arrive · ${word}`, kind);
    // The same ride written as a booking of its own kind.
    assert.equal(last([], { ...ticket, booking: { ...ticket.booking, kind } }), `end@2026-11-21 07:00 Arrive · ${word}`, `${kind} booking`);
  }
  // With no ride item it is a booking of kind other: "Booking", as before; a title of its own wins.
  assert.equal(last([]), 'end@2026-11-21 07:00 Ends · Booking');
  assert.equal(last([ride('ferry')], { ...ticket, booking: { ...ticket.booking, title: 'Sunflower ferry' } }), 'end@2026-11-21 07:00 Arrive · Sunflower ferry');
});

// booking-next: a ferry, a bus and a coach are booking kinds of their own.
test("a ferry ticket Shiori writes as a booking of kind ferry (bus, coach), with no ride item linked to it, is taken, and ends on the Plan as a train's booking does: Arrive with no place, no leg from the port to the breakfast, and Driving's strip doesn't list the port (main refused the kind, so a ferry was written `other` and ended \"Ends · Ferry ticket\" at the port)", async () => {
  const { routeStrip } = await import('../../src/core/now.js');
  const { Registry } = await import('../../src/core/registry.js');
  const { PluginHost } = await import('../../src/core/plugins.js');
  const { makeSchemaFor } = await import('../../src/core/schema.js');
  const { kindOf } = await import('../../src/core/scopes.js');
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  const host = new PluginHost({ registry, workspace: ws, importModule: (/** @type {string} */ u) => import(u) });
  await host.addBuiltin(new URL('../../src/plugins/core-schemas/index.js', import.meta.url).href);
  await host.addBuiltin(new URL('../../src/plugins/files/index.js', import.meta.url).href);
  const trip = await createTrip(ws, { title: 'Seto Inland Sea' });
  await ws.patch(trip, '/trip.json', { timezones: [AK] }, { author: 'user' });
  const tools = Object.fromEntries(registry.entries('tool').map((e) => [e.item.name, e.item]));
  const write = (/** @type {any} */ input) => tools.write.run(input, { scope: trip, trip, signal: new AbortController().signal, model: { input: ['text'] }, wake: 'w', author: 'shiori' });
  await ws.write(trip, '/plan/breakfast.json', { id: 'breakfast', title: 'Breakfast in Osaka', fixed: false, place: { name: 'Osaka cafe', lat: 34.69, lng: 135.5 }, start: { at: '2026-11-21T08:00:00-09:00', tz: AK } }, { author: 'user' });
  const asleep = { lat: 35.1, lng: 136.9 }; // aboard
  for (const kind of ['ferry', 'bus', 'coach']) {
    // As she writes it: aliases for its times, each in the place it leaves or arrives (a ride's time never takes the trip's only zone).
    await write({ path: '/trip/bookings/ride.json', content: { id: 'ride', kind, status: 'unverified', source: '/trip/files/ride.pdf', unsure: [], title: 'Ferry ticket',
      place: { name: 'Port A', lat: 35.65, lng: 139.8 }, depart: '2026-11-20T19:00', arrive: { at: '2026-11-21T07:00', tz: AK }, tz: AK } });
    assert.equal((await ws.readJSON(trip, '/bookings/ride.json')).kind, kind);
    const { rows } = await tripPlan(ws, trip);
    const timed = rows.filter((r) => r.at !== null).sort((a, b) => /** @type {number} */ (a.at) - /** @type {number} */ (b.at));
    assert.deepEqual(shown(timed), ['booking@2026-11-20 19:00 Ferry ticket', 'end@2026-11-21 07:00 Arrive · Ferry ticket', 'item@2026-11-21 08:00 Breakfast in Osaka'], kind);
    const [, end, breakfast] = timed;
    assert.deepEqual([end.set?.kind, end.item.place, legKm(end, breakfast)], [kind, undefined, null], kind); // no port, so no leg from it
    assert.deepEqual(routeStrip(rows, asleep, Date.parse('2026-11-21T05:00:00-09:00'), 'driving').map((s) => s.name), ['Osaka cafe'], kind);
  }
});

test("a car rental linked to a flight's booking opens its own item and carries no check chip of the flight's: its rows have no booking, and the link it wrote stays (the second opinion on kind-next's fix round 1, findings 1 and 2)", () => {
  const rows = planRows([rental()], [ua({ unsure: ['start'] })], { fallbackTz: 'UTC' });
  const car = rows.filter((r) => r.path === '/plan/car.json');
  assert.equal(car.length, 4, 'pick up, Return and two quiet lines');
  for (const r of car) assert.deepEqual([r.bookingPath, r.booking, r.checkFields, r.missing], [null, null, [], false], r.from);
  assert.deepEqual(car.filter((r) => r.set?.part !== 'line').map((r) => detailsHref('t1', r)), Array(2).fill('#/trip/t1/item?path=%2Fplan%2Fcar.json'));
  // The flight's own row is the booking's, with its marks and its link, as before.
  const [flight] = rows.filter((r) => r.path === '/bookings/ua.json');
  assert.deepEqual([flight.bookingPath, flight.booking?.id, flight.checkFields.length > 0], ['/bookings/ua.json', 'ua', true]);
  assert.equal(detailsHref('t1', flight), '#/trip/t1/booking?path=%2Fbookings%2Fua.json');
  // The link the item wrote is still read: a car linked to a booking the trip doesn't have is missing.
  assert.deepEqual(planRows([rental()], [], { fallbackTz: 'UTC' }).filter((r) => r.from !== 'line').map((r) => r.missing), [true, true]);
  // A car on its own kind of booking is that booking's: its row carries it and opens it, as an item of the booking's thing does.
  const hire = { path: '/bookings/ua.json', booking: { id: 'ua', kind: 'car', status: 'unverified', source: '/files/ua.pdf', unsure: ['start'], title: 'Car hire', start: { at: '2026-11-20T10:00:00-09:00', tz: AK } } };
  const [pick] = planRows([rental()], [hire], { fallbackTz: 'UTC' });
  assert.deepEqual([pick.bookingPath, pick.checkFields], ['/bookings/ua.json', ['start']]);
});

test("a car item on a booking of a kind outside the four (other, restaurant, event) is that booking's thing and stands for it, one row: the rule reads the booking's word too (the second opinion on kind-next's fix round 1, finding 4)", () => {
  const book = (/** @type {string} */ kind) => ({ path: '/bookings/b.json', booking: { id: 'b', kind, status: 'unverified', source: '/files/b.pdf', unsure: ['start'], title: 'Transfer voucher',
    start: { at: '2026-11-20T10:00:00-09:00', tz: AK }, end: { at: '2026-11-20T12:00:00-09:00', tz: AK } } });
  const car = { path: '/plan/car.json', item: { id: 'car', title: 'Car rental', kind: 'car', fixed: true, booking: '/trip/bookings/b.json',
    start: { at: '2026-11-20T10:00:00-09:00', tz: AK }, end: { at: '2026-11-20T12:00:00-09:00', tz: AK } } };
  for (const kind of ['other', 'restaurant', 'event']) {
    const rows = planRows([car], [book(kind)], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(rows), ['item@2026-11-20 10:00–12:00 Car rental'], kind);
    assert.deepEqual([rows[0].bookingPath, rows[0].checkFields], ['/bookings/b.json', ['start']], kind); // it is the booking's own: it opens it and carries its marks
  }
});

// carrier-rows-next: a booked flight, train, ferry, bus or coach is its departure at its place and an Arrive with no place, whatever the
// day (the Deferred entries "A same-day carrier booking keeps its departure place" and "The Driving strip keeps a flight already left as
// the next stop"); main split only one that arrived on a later day. A plan item that ends the same day stays one row, with its end.
const CARRIED = ['flight', 'rail', 'ferry', 'bus', 'coach'];
const PORT = { name: 'Port A', lat: 61.0, lng: -149.0 };
const supper = { path: '/plan/dinner.json', item: { id: 'dinner', title: 'Dinner', fixed: true, start: { at: '2026-11-20T19:00:00-09:00', tz: AK }, place: { name: 'Harbor cafe', lat: 61.4, lng: -149.6 } } };
const ak = (/** @type {string} */ hhmm, day = '2026-11-20') => ({ at: `${day}T${hhmm}:00-09:00`, tz: AK });
/** A ride from Port A, 08:00 to 10:00 on the 20th. @param {string} kind @param {Record<string, any>} [o] */
const rideBooking = (kind, o = {}) => ({ path: '/bookings/ride.json', booking: { id: 'ride', kind, status: 'unverified', source: '/files/ride.pdf', unsure: [], title: 'Ride ticket', place: PORT, start: ak('08:00'), end: ak('10:00'), ...o } });
/** @param {string} kind @param {Record<string, any>} [o] */
const rideItem = (kind, o = {}) => ({ path: '/plan/ride.json', item: { id: 'ride', title: 'Morning ride', kind, fixed: true, place: PORT, start: ak('08:00'), end: ak('10:00'), ...o } });
/** A day's rows as the Plan's tab orders them. @param {import('../../src/core/plan.js').PlanRow[]} rows */
const dayOf = (rows, key = '2026-11-20') => planDays(rows, {}).days.find((d) => d.key === key)?.rows ?? [];
/** The legs the Plan's timetable draws on a day: between rows next to each other, none to or from a quiet line. @param {import('../../src/core/plan.js').PlanRow[]} rows */
const legsOn = (rows, key = '2026-11-20') => {
  const on = dayOf(rows, key);
  return on.flatMap((r, i) => (i && r.from !== 'line' && on[i - 1].from !== 'line' && legKm(on[i - 1], r) !== null ? [`${on[i - 1].item.place?.name} → ${r.item.place?.name}`] : []));
};

test("a same-day flight, train, ferry, bus or coach booking is its departure at its place and an Arrive with no place, as an overnight one is, so the Plan draws no leg from where it left to the next stop (main: one row 08:00–10:00 at Port A, and a leg Port A → Harbor cafe)", () => {
  for (const kind of CARRIED) {
    const rows = planRows([supper], [rideBooking(kind)], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(dayOf(rows)), ['booking@2026-11-20 08:00 Ride ticket', 'end@2026-11-20 10:00 Arrive · Ride ticket', 'item@2026-11-20 19:00 Dinner'], kind);
    const [start, end] = dayOf(rows);
    assert.deepEqual([start.item.place?.name, end.item.place, end.path, end.set?.kind, end.item.fixed], ['Port A', undefined, '/bookings/ride.json', kind, null], kind);
    assert.deepEqual(legsOn(rows), [], kind);
  }
  // An untitled one is named by its kind on both rows, as an overnight one is.
  assert.deepEqual(shown(dayOf(planRows([], [rideBooking('ferry', { title: undefined })], { fallbackTz: 'UTC' }))), ['booking@2026-11-20 08:00 Ferry', 'end@2026-11-20 10:00 Arrive · Ferry']);
  // A flight that lands in another zone the same day names it on its Arrive, as a red-eye's does.
  const west = rideBooking('flight', { start: { at: '2026-11-20T11:20:00-08:00', tz: LA }, end: { at: '2026-11-20T14:05:00-09:00', tz: AK } });
  assert.deepEqual(planRows([], [west], { fallbackTz: 'UTC' }).map((r) => [r.from, r.time, r.end, r.endZone]), [['booking', '11:20', '', ''], ['end', '14:05', '', 'AKT']]);
});

test("a same-day plan item of kind flight, rail, ferry, bus or coach is one row with its end, as on main, alone or on a booking with no times, so the Plan still draws its leg (Deferred); on a timed carrier booking it stands for the departure and the booking draws the Arrive, no leg between", () => {
  for (const kind of [...CARRIED, ' Train ', 'plane']) {
    // Alone: main's row, 08:00–10:00 at Port A, and main's leg to the next stop (the Deferred entry "A flight, train or ride the Plan can't split").
    const alone = planRows([rideItem(kind), supper], [], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(dayOf(alone)), ['item@2026-11-20 08:00–10:00 Morning ride', 'item@2026-11-20 19:00 Dinner'], kind);
    assert.deepEqual(legsOn(alone), ['Port A → Harbor cafe'], kind);
  }
  for (const kind of CARRIED) {
    // On its booking, with the booking's times: the item stands for the departure and keeps its end (main's row), and the booking draws the
    // Arrive: the end said twice, no leg between.
    const on = planRows([rideItem(kind, { booking: '/trip/bookings/ride.json' }), supper], [rideBooking(kind)], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(dayOf(on)), ['item@2026-11-20 08:00–10:00 Morning ride', 'end@2026-11-20 10:00 Arrive · Ride ticket', 'item@2026-11-20 19:00 Dinner'], kind);
    assert.equal(dayOf(on)[1].item.fixed, true, `${kind}: the Arrive is as fixed as the item that ends there`);
    assert.deepEqual(legsOn(on), [], kind);
    // The departure item Shiori writes for a booking (the plan-a-trip skill), with no end: main drew it alone, so the arrival was nowhere on the Plan.
    const departure = planRows([rideItem(kind, { booking: '/trip/bookings/ride.json', end: undefined }), supper], [rideBooking(kind)], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(dayOf(departure)), ['item@2026-11-20 08:00 Morning ride', 'end@2026-11-20 10:00 Arrive · Ride ticket', 'item@2026-11-20 19:00 Dinner'], kind);
    assert.deepEqual(legsOn(departure), [], kind);
    // On a booking with no times: nothing draws an Arrive, so it is main's row (the Deferred entry again).
    const bare = planRows([rideItem(kind, { booking: '/trip/bookings/ride.json' }), supper], [rideBooking(kind, { start: undefined, end: undefined })], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(dayOf(bare)), ['item@2026-11-20 08:00–10:00 Morning ride', 'item@2026-11-20 19:00 Dinner'], kind);
    assert.deepEqual(legsOn(bare), ['Port A → Harbor cafe'], kind);
  }
  // A kind that doesn't carry the traveller keeps one row, with its end, at its place, and its leg on.
  for (const kind of ['meal', 'event', 'hike', undefined]) {
    const rows = planRows([rideItem(kind, { title: 'Harbor walk' }), supper], [], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(dayOf(rows)), ['item@2026-11-20 08:00–10:00 Harbor walk', 'item@2026-11-20 19:00 Dinner'], String(kind));
    assert.deepEqual(legsOn(rows), ['Port A → Harbor cafe'], String(kind));
  }
});

test("Driving's strip lists a flight's, a train's or a ride's place until it leaves, and never once it has: while aboard, the first half hour too, and after it arrives (main listed Port A until 10:00, or half an hour from the start of one with no end)", async () => {
  const { routeStrip } = await import('../../src/core/now.js');
  const near = { lat: 61.01, lng: -149.01 }; // on the way to the port
  const aboard = { lat: 61.2, lng: -149.3 };
  const landed = { lat: 61.35, lng: -149.5 };
  const strip = (/** @type {any[]} */ rows, /** @type {string} */ hhmm, /** @type {any} */ here) => routeStrip(rows, here, Date.parse(ak(hhmm).at), 'driving').map((s) => s.name);
  for (const kind of CARRIED) {
    const shapes = /** @type {[string, any[], any[]][]} */ ([
      ['booking', [supper], [rideBooking(kind)]],
      ['item', [rideItem(kind), supper], []],
      ['item on its booking', [rideItem(kind, { booking: '/trip/bookings/ride.json' }), supper], [rideBooking(kind)]],
      ['item with no end', [rideItem(kind, { end: undefined }), supper], []],
    ]);
    for (const [what, items, bookings] of shapes) {
      const rows = planRows(items, bookings, { fallbackTz: 'UTC' });
      assert.deepEqual(strip(rows, '07:30', near), ['Port A', 'Harbor cafe'], `${kind} ${what}: on the way there`);
      assert.deepEqual(strip(rows, '07:59', near), ['Port A', 'Harbor cafe'], `${kind} ${what}: a minute before it leaves`);
      for (const hhmm of ['08:00', '08:15', '09:00', '09:59']) assert.deepEqual(strip(rows, hhmm, aboard), ['Harbor cafe'], `${kind} ${what}: aboard at ${hhmm}`);
      assert.deepEqual(strip(rows, '10:30', landed), ['Harbor cafe'], `${kind} ${what}: after it arrives`);
    }
  }
  // An overnight one, the Plan's two rows on main too: its port is gone from its departure, not half an hour later.
  const night = planRows([rideItem('ferry', { start: ak('23:00'), end: ak('06:30', '2026-11-21') })], [], { fallbackTz: 'UTC' });
  assert.deepEqual(strip(night, '22:30', near), ['Port A']);
  assert.deepEqual(strip(night, '23:10', aboard), []);
  // A stop that carries no one stays on the strip for half an hour from its start, as before.
  const walk = planRows([rideItem('event', { title: 'Harbor walk', end: undefined }), supper], [], { fallbackTz: 'UTC' });
  assert.deepEqual(strip(walk, '08:15', near), ['Port A', 'Harbor cafe']);
});

test("guard, not the change (as before carrier-rows-next): a ride, a train or a flight item on a same-day booking that is one row (an event's, a car's, a restaurant's, a package booked as other) stands for that row and keeps its end, so no time is lost", () => {
  for (const [bookingKind, kind] of [['event', 'ferry'], ['event', 'bus'], ['car', 'bus'], ['restaurant', 'ferry'], ['other', 'flight'], ['other', 'rail']]) {
    const rows = planRows([rideItem(kind, { booking: '/trip/bookings/ride.json' })], [rideBooking(bookingKind)], { fallbackTz: 'UTC' });
    assert.deepEqual(shown(dayOf(rows)), ['item@2026-11-20 08:00–10:00 Morning ride'], `${kind} on ${bookingKind}`);
  }
});

// The review of carrier-rows-next, finding 1: an item on a booking is main's row, with its end, so no time main showed is gone; the split only
// adds an Arrive. Each shape below showed its times on main and lost them in the first build (its test says which).
/** One day's rows of a booking and the items on it, without the quiet lines. @param {any[]} items @param {any} booking */
const onBooking = (items, booking, key = '2026-11-20') => shown(dayOf(planRows(items, [booking], { fallbackTz: 'UTC' }), key).filter((r) => r.from !== 'line'));
/** A plan item on the ride booking. @param {string} id @param {Record<string, any>} [o] @param {string} [kind] */
const linked = (id, o = {}, kind = 'flight') => ({ ...rideItem(kind, { id, title: id, booking: '/trip/bookings/ride.json', ...o }), path: `/plan/${id}.json` });

test("a round trip under one flight booking, one item a leg with its end: both legs keep their end (the first build: '11:20 outbound', '13:00 return'), and the booking's Arrive follows the last", () => {
  const booking = rideBooking('flight', { start: ak('11:20'), end: ak('17:30', '2026-11-27') });
  const legs = [linked('outbound', { start: ak('11:20'), end: ak('14:05') }), linked('return', { start: ak('13:00', '2026-11-27'), end: ak('17:30', '2026-11-27') })];
  assert.deepEqual(onBooking(legs, booking), ['item@2026-11-20 11:20–14:05 outbound']);
  assert.deepEqual(onBooking(legs, booking, '2026-11-27'), ['item@2026-11-27 13:00–17:30 return', 'end@2026-11-27 17:30 Arrive · Ride ticket']);
  // A booking that ends as the way back leaves (its end written so): that item starts at the row's very moment, so no "Arrive" stands there.
  assert.deepEqual(onBooking(legs, { ...booking, booking: { ...booking.booking, end: ak('13:00', '2026-11-27') } }, '2026-11-27'), ['item@2026-11-27 13:00–17:30 return']);
});

test("a connection under one booking, two leg items with their ends, keeps both ends, with the booking's times and with none (the first build: '08:00 leg1', '11:00 leg2', and with none '08:00 leg1')", () => {
  const connection = [linked('leg1', { end: ak('10:00') }), linked('leg2', { start: ak('11:00'), end: ak('13:00') })];
  const both = ['item@2026-11-20 08:00–10:00 leg1', 'item@2026-11-20 11:00–13:00 leg2'];
  assert.deepEqual(onBooking(connection, rideBooking('flight', { end: ak('13:00') })), [...both, 'end@2026-11-20 13:00 Arrive · Ride ticket']);
  // With no end on the legs, as Flash-Lite wrote a Denver connection, the arrival is the booking's (it was nowhere).
  assert.deepEqual(onBooking(connection.map((x) => ({ ...x, item: { ...x.item, end: undefined } })), rideBooking('flight', { end: ak('13:00') })),
    ['item@2026-11-20 08:00 leg1', 'item@2026-11-20 11:00 leg2', 'end@2026-11-20 13:00 Arrive · Ride ticket']);
  assert.deepEqual(onBooking(connection, rideBooking('flight', { start: undefined, end: undefined })), both);
});

test("a flight item with its end and a no-kind item (a taxi) on the flight's booking: the flight keeps its end (the first build: '14:05 fly')", () => {
  const items = [linked('fly', { start: ak('14:05'), end: ak('16:30') }), linked('taxi', { kind: undefined, start: ak('17:00'), end: undefined })];
  assert.deepEqual(onBooking(items, rideBooking('flight', { start: ak('14:05'), end: ak('16:30') })), ['item@2026-11-20 14:05–16:30 fly', 'end@2026-11-20 16:30 Arrive · Ride ticket', 'item@2026-11-20 17:00 taxi']);
});

test("a day-return train, one booking with an out and a back item, keeps both ends (the first build: '08:00 out', '16:00 back')", () => {
  const items = [linked('out', { end: ak('10:00') }, 'rail'), linked('back', { start: ak('16:00'), end: ak('18:00') }, 'rail')];
  assert.deepEqual(onBooking(items, rideBooking('rail', { end: ak('18:00') })), ['item@2026-11-20 08:00–10:00 out', 'item@2026-11-20 16:00–18:00 back', 'end@2026-11-20 18:00 Arrive · Ride ticket']);
});

test("a check-in at 06:30 beside the departure item, with the booking's times and with none, and two flights on a booking with no times: each flight keeps its end (the first build: '08:00 Fly' and no arrival, '08:00 f1')", () => {
  const checkIn = linked('check-in', { start: ak('06:30'), end: undefined }, undefined);
  const both = ['item@2026-11-20 06:30 check-in', 'item@2026-11-20 08:00–10:00 fly'];
  assert.deepEqual(onBooking([checkIn, linked('fly')], rideBooking('flight')), [...both, 'end@2026-11-20 10:00 Arrive · Ride ticket']);
  assert.deepEqual(onBooking([checkIn, linked('fly')], rideBooking('flight', { start: undefined, end: undefined })), both);
  const two = [linked('f1'), linked('f2', { start: ak('14:00'), end: ak('16:00') })];
  assert.deepEqual(onBooking(two, rideBooking('flight', { start: undefined, end: undefined })), ['item@2026-11-20 08:00–10:00 f1', 'item@2026-11-20 14:00–16:00 f2']);
});

test("a ride item on a multi-day booking of another kind (a shuttle on a stay's, a ferry on a car's, a flight on a package booked other or event; none is another thing, anotherThing) keeps its end: the item rows only, the booking's end and quiet lines are left out here, and its start (a stay's check-in, a car's pick-up) is hidden by the item, which stands for it by day, as on main (the kind-next entry's last bullet) (the first build: '14:00 shuttle', no Arrive)", () => {
  const days = { start: ak('09:00'), end: ak('09:00', '2026-11-22') };
  for (const [bookingKind, kind] of [['lodging', 'bus'], ['car', 'ferry'], ['other', 'flight'], ['event', 'flight']]) {
    const items = [linked('shuttle', { start: ak('14:00'), end: ak('14:40') }, kind)];
    assert.deepEqual(onBooking(items, rideBooking(bookingKind, days)).filter((r) => r.startsWith('item')), ['item@2026-11-20 14:00–14:40 shuttle'], `${kind} on ${bookingKind}`);
  }
});

test("a booked flight, train or ride shows when it leaves and when it arrives whatever else is on its booking, with an item of its own or none: a bag drop or a taxi hid them on their day, whatever its kind", () => {
  for (const booked of CARRIED) {
    const booking = rideBooking(booked, { start: ak('09:05'), end: ak('11:50') });
    for (const kind of [undefined, 'transfer', 'other', 'bus', 'car', 'meal', booked]) {
      const extras = [linked('bag', { kind, start: ak('08:05'), end: undefined }), linked('taxi', { kind, start: ak('12:20'), end: undefined })];
      assert.deepEqual(onBooking(extras, booking), ['item@2026-11-20 08:05 bag', 'booking@2026-11-20 09:05 Ride ticket', 'end@2026-11-20 11:50 Arrive · Ride ticket', 'item@2026-11-20 12:20 taxi'], `${kind} on ${booked}`);
      const own = linked('own', { start: ak('09:05'), end: undefined }, booked);
      assert.deepEqual(onBooking([...extras, own], booking), ['item@2026-11-20 08:05 bag', 'item@2026-11-20 09:05 own', 'end@2026-11-20 11:50 Arrive · Ride ticket', 'item@2026-11-20 12:20 taxi'], `${kind} on ${booked}, with its own item`);
    }
  }
  // At the very moment of the departure too: a bag drop is not the flight, so the booking's row stays beside it.
  assert.deepEqual(onBooking([linked('bag', { start: ak('09:05'), end: undefined }, 'other')], rideBooking('flight', { start: ak('09:05'), end: ak('11:50') })).sort(),
    ['booking@2026-11-20 09:05 Ride ticket', 'end@2026-11-20 11:50 Arrive · Ride ticket', 'item@2026-11-20 09:05 bag']);
  // A flexible item of the ride at that moment stands for it, or the Plan would show the flight twice (the reminders ask for a fixed one).
  assert.deepEqual(onBooking([linked('fly', { start: ak('09:05'), end: undefined, fixed: false })], rideBooking('flight', { start: ak('09:05'), end: ak('11:50') })),
    ['item@2026-11-20 09:05 fly', 'end@2026-11-20 11:50 Arrive · Ride ticket']);
  // A shuttle from the very moment it lands is not the flight, so the flight's Arrive stays beside it.
  assert.deepEqual(onBooking([linked('shuttle', { start: ak('11:50'), end: undefined }, 'bus')], rideBooking('flight', { start: ak('09:05'), end: ak('11:50') })).sort(),
    ['booking@2026-11-20 09:05 Ride ticket', 'end@2026-11-20 11:50 Arrive · Ride ticket', 'item@2026-11-20 11:50 shuttle']);
  // A rental written with no kind on a flight whose arrival nobody knows drew the booking's set, and the flight was nowhere.
  assert.deepEqual(onBooking([linked('rental', { kind: undefined, start: ak('10:00'), end: ak('10:00', '2026-11-23') })], rideBooking('flight', { start: ak('09:05'), end: undefined })),
    ['booking@2026-11-20 09:05 Ride ticket', 'item@2026-11-20 10:00 rental']);
  // An item of the ride timed for something else ("be at the terminal at 8:25") leaves the sailing's own time on the Plan.
  assert.deepEqual(onBooking([linked('ferry', { start: ak('08:25'), end: ak('09:20') }, 'ferry')], rideBooking('ferry', { start: ak('08:45'), end: ak('09:20') })),
    ['item@2026-11-20 08:25–09:20 ferry', 'booking@2026-11-20 08:45 Ride ticket', 'end@2026-11-20 09:20 Arrive · Ride ticket']);
});

test("an item that starts as the ride arrives, at the place it arrives at, stands for its Arrive: no second row at that time, and the leg from there stays", () => {
  const hub = linked('hub', { title: 'Arrive Hub', start: ak('10:00'), end: undefined, place: { name: 'Hub', lat: 61.9, lng: -149.9 } });
  const rows = planRows([linked('ride'), hub, { ...supper, item: { ...supper.item, start: ak('11:00'), place: { name: 'Harbor cafe', lat: 61.95, lng: -149.9 } } }], [rideBooking('flight')], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(dayOf(rows)), ['item@2026-11-20 08:00–10:00 ride', 'item@2026-11-20 10:00 Arrive Hub', 'item@2026-11-20 11:00 Dinner']);
  assert.ok(legsOn(rows).includes('Hub → Harbor cafe'), String(legsOn(rows)));
});

test("a shuttle at 06:00 to 07:30 before the flight's 09:00 to 12:00 keeps its end beside the flight's departure and Arrive; one item on its booking keeps its end beside the booking's Arrive (the end said twice, no leg between)", () => {
  assert.deepEqual(onBooking([linked('shuttle', { start: ak('06:00'), end: ak('07:30') }, 'bus')], rideBooking('flight', { start: ak('09:00'), end: ak('12:00') })),
    ['item@2026-11-20 06:00–07:30 shuttle', 'booking@2026-11-20 09:00 Ride ticket', 'end@2026-11-20 12:00 Arrive · Ride ticket']);
  const rows = planRows([linked('ride', {}, 'ferry'), supper], [rideBooking('ferry')], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(dayOf(rows)), ['item@2026-11-20 08:00–10:00 ride', 'end@2026-11-20 10:00 Arrive · Ride ticket', 'item@2026-11-20 19:00 Dinner']);
  assert.deepEqual(legsOn(rows), []);
});

// The second opinion's finding 3 (slice 1, F3): a ride Shiori stored as `other` before booking-next, with a ride item linked.
test("a legacy ride booked as other, with a ride item linked and no end of its own, keeps its row a ride's: Driving's strip drops its port once it leaves (the row's kind was 'booking')", async () => {
  const { routeStrip } = await import('../../src/core/now.js');
  const old = rideBooking('other', { title: 'Ferry ticket', end: undefined });
  const untimed = rideItem('ferry', { booking: '/trip/bookings/ride.json', start: undefined, end: undefined });
  const rows = planRows([untimed, supper], [old], { fallbackTz: 'UTC' });
  const [row] = rows.filter((r) => r.from === 'booking');
  assert.deepEqual([row.set, row.item.kind, row.item.title], [null, 'ferry', 'Ferry ticket']);
  const strip = (/** @type {string} */ hhmm, /** @type {any} */ here) => routeStrip(rows, here, Date.parse(ak(hhmm).at), 'driving').map((s) => s.name);
  assert.deepEqual(strip('07:30', { lat: 61.01, lng: -149.01 }), ['Port A', 'Harbor cafe']);
  for (const hhmm of ['08:00', '08:10', '09:00']) assert.deepEqual(strip(hhmm, { lat: 61.2, lng: -149.3 }), ['Harbor cafe'], hhmm);
  // With no ride item nothing says it is a ride: its row is a booking's, and stays on the strip for half an hour (Deferred).
  const alone = planRows([supper], [old], { fallbackTz: 'UTC' });
  assert.equal(alone.find((r) => r.from === 'booking')?.item.kind, 'booking');
  // A booking of kind other that is no ride keeps 'booking'.
  assert.equal(planRows([], [rideBooking('other', { end: undefined })], { fallbackTz: 'UTC' })[0].item.kind, 'booking');
});

// The second opinion's finding 1 and 2 on fix round 1 (shapes A, B, E): a plan item is main's row, so a same-day carrier item is no set and
// draws no booking's: fix round 1 made it the drawer of a booking with a start only, a stay with a check-out only, and a package, and the
// booking's own rows (a departure, a check-out) or an event's set (its quiet line and its end) were gone. The rows are main's in all three.
const nov = (/** @type {string} */ hhmm, /** @type {number} */ day) => ak(hhmm, `2026-11-${day}`);

test("shape A: a flight booking with a departure only and its item the next day (12:56 to 15:56): the departure stays on its day and the item is main's row, with its end", () => {
  const booking = rideBooking('flight', { start: nov('10:33', 20), end: undefined });
  const item = linked('home', { title: 'Flight home', start: nov('12:56', 21), end: nov('15:56', 21) });
  assert.deepEqual(shown(planRows([item], [booking], { fallbackTz: 'UTC' })), ['item@2026-11-21 12:56–15:56 Flight home', 'booking@2026-11-20 10:33 Ride ticket']);
  // Its departure is also where Driving's strip and Kokoro's view find the flight.
  assert.deepEqual(onBooking([item], booking, '2026-11-20'), ['booking@2026-11-20 10:33 Ride ticket']);
});

test("shape B: a stay with a check-out only (the 21st, 13:47) and a coach item the day before (06:21 to 16:21): the check-out stays and the coach is main's row", () => {
  const booking = rideBooking('lodging', { start: undefined, end: nov('13:47', 21), title: 'Harbor Inn' });
  const coach = linked('coach', { title: 'Coach in', start: nov('06:21', 20), end: nov('16:21', 20) }, 'coach');
  assert.deepEqual(shown(planRows([coach], [booking], { fallbackTz: 'UTC' })), ['item@2026-11-20 06:21–16:21 Coach in', 'end@2026-11-21 13:47 Check out · Harbor Inn']);
});

test("a stay with a check-out only and her stay item over its nights: the item draws the set, and the check-out shows once", () => {
  const booking = rideBooking('lodging', { start: undefined, end: nov('11:00', 22), title: 'Harbor Inn' });
  const stay = linked('stay', { title: 'Stay', start: nov('15:00', 20), end: nov('11:00', 22) }, 'lodging');
  assert.deepEqual(shown(planRows([stay], [booking], { fallbackTz: 'UTC' })), ['item@2026-11-20 15:00 Check in · Stay', 'end@2026-11-22 11:00 Check out · Stay', 'line@2026-11-21  Staying at Stay · night 2 of 2']);
});

test("shape E: a booking with no times holding a same-day flight item and an event over three days: the event draws the set (its quiet line, its end on the 22nd) and the flight keeps its end, as on main", () => {
  const booking = rideBooking('other', { start: undefined, end: undefined, title: 'Package' });
  const fly = linked('fly', { title: 'Fly', start: nov('08:00', 20), end: nov('10:00', 20) });
  const fest = linked('fest', { title: 'Festival', kind: 'event', start: nov('09:00', 20), end: nov('09:00', 22) }, 'event');
  const rows = planRows([fly, fest], [booking], { fallbackTz: 'UTC' });
  assert.deepEqual(shown(rows), ['item@2026-11-20 08:00–10:00 Fly', 'item@2026-11-20 09:00 Festival', 'end@2026-11-22 09:00 Ends · Festival', 'line@2026-11-21  Festival · day 2 of 3']);
  assert.deepEqual(rows.map((r) => r.set?.part ?? null), [null, 'start', 'end', 'line']);
});

// The second opinion's findings F1 and F3 (slice 1) are shapes A and B above, in the exact inputs it gave.
test("the second opinion's F1 and F3: a start-only train booking (the 28th, 04:30 Honolulu) with a same-day train item on the 26th, and an end-only stay (a check-out the 26th, 17:30 London) with a same-day ferry item that evening in New York: the booking's own row stays, the item is main's row", () => {
  const train = { path: '/bookings/train.json', booking: { id: 'train', kind: 'rail', status: 'unverified', source: '/files/t.pdf', unsure: [], title: 'Return train', start: { at: '2026-11-28T04:30:00-10:00', tz: 'Pacific/Honolulu' } } };
  const out = { path: '/plan/out.json', item: { id: 'out', title: 'Train out', kind: 'rail', fixed: true, booking: '/trip/bookings/train.json', start: { at: '2026-11-26T08:00:00-08:00', tz: LA }, end: { at: '2026-11-26T10:00:00-08:00', tz: LA } } };
  assert.deepEqual(shown(planRows([out], [train], { fallbackTz: 'UTC' })), ['item@2026-11-26 08:00–10:00 Train out', 'booking@2026-11-28 04:30 Return train']);
  const inn = { path: '/bookings/inn.json', booking: { id: 'inn', kind: 'lodging', status: 'unverified', source: '/files/i.pdf', unsure: [], title: 'Harbor Inn', end: { at: '2026-11-26T17:30:00+00:00', tz: 'Europe/London' } } };
  const ferry = { path: '/plan/ferry.json', item: { id: 'ferry', title: 'Night ferry', kind: 'ferry', fixed: true, booking: '/trip/bookings/inn.json', start: { at: '2026-11-26T21:00:00-05:00', tz: NY }, end: { at: '2026-11-26T21:15:00-05:00', tz: NY } } };
  assert.deepEqual(shown(planRows([ferry], [inn], { fallbackTz: 'UTC' })), ['item@2026-11-26 21:00–21:15 Night ferry', 'end@2026-11-26 17:30 Check out · Harbor Inn']);
});

test("the second opinion's F2: a same-day flight booking across zones (the 25th, 21:30 Tokyo to 19:30 Los Angeles) keeps its booked arrival when a linked item is on the arrival's day in Los Angeles but not on the departure's day in Tokyo, and so when an item is on both days", () => {
  const booking = { path: '/bookings/ua1.json', booking: { id: 'ua1', kind: 'flight', status: 'unverified', source: '/files/u.pdf', unsure: [], title: 'UA 1 to LAX',
    start: { at: '2026-11-25T21:30:00+09:00', tz: 'Asia/Tokyo' }, end: { at: '2026-11-25T19:30:00-08:00', tz: LA } } };
  const land = { path: '/plan/land.json', item: { id: 'land', title: 'Land at LAX', kind: 'flight', fixed: true, booking: '/trip/bookings/ua1.json', start: { at: '2026-11-25T19:45:00-08:00', tz: LA } } };
  assert.deepEqual(shown(planRows([land], [booking], { fallbackTz: 'UTC' })), ['item@2026-11-25 19:45 Land at LAX', 'booking@2026-11-25 21:30 UA 1 to LAX', 'end@2026-11-25 19:30 Arrive · UA 1 to LAX']);
  // Los Angeles to New York the same day: a taxi at 20:00 New York time is the 25th in both zones, and leaves the Arrive too (it stood for it until 2026-12-23).
  const east = { path: '/bookings/ua2.json', booking: { ...booking.booking, id: 'ua2', title: 'UA 2 to JFK', start: { at: '2026-11-25T11:00:00-08:00', tz: LA }, end: { at: '2026-11-25T19:30:00-05:00', tz: NY } } };
  const fly = { path: '/plan/fly.json', item: { id: 'fly', title: 'Fly', kind: 'flight', fixed: true, booking: '/trip/bookings/ua2.json', start: { at: '2026-11-25T11:00:00-08:00', tz: LA } } };
  const taxi = { path: '/plan/taxi.json', item: { id: 'taxi', title: 'Taxi', fixed: true, booking: '/trip/bookings/ua2.json', start: { at: '2026-11-25T20:00:00-05:00', tz: NY } } };
  assert.deepEqual(shown(planRows([fly, taxi], [east], { fallbackTz: 'UTC' })), ['item@2026-11-25 11:00 Fly', 'item@2026-11-25 20:00 Taxi', 'end@2026-11-25 19:30 Arrive · UA 2 to JFK']);
});


// Plan ahead, part 1 (docs/superpowers/specs/2026-11-30-plan-ahead-design.md). Made-up places.
const PA = 'America/Los_Angeles';
const pt = (/** @type {number} */ lat, /** @type {number} */ lng, /** @type {string} */ name) => ({ name, lat, lng });

test('a spot is a kind of the table, read by isSpot in any case; fixedWords names it, so neither half reads a spot as a stop (plan ahead, §3, §9)', () => {
  assert.equal(KINDS.get('spot'), 'spot');
  assert.equal(kindOf({ kind: ' Spot ' }, null), 'spot');
  assert.equal(isSpot({ kind: 'spot' }), true);
  assert.equal(isSpot({ kind: 'SPOT' }), true);
  assert.equal(isSpot({ kind: 'meal' }), false);
  assert.equal(isSpot({}), false);
  assert.equal(isSpot(null), false);
  assert.equal(fixedWords(false, { unsure: false, kind: 'spot' }), 'spot, passed on the road');
  assert.equal(fixedWords(true, { unsure: true, kind: 'Spot' }), "spot, passed on the road; can't be moved; not sure the time was read right");
  assert.equal(fixedWords(true, { unsure: false, kind: 'meal' }), "can't be moved");
  assert.equal(fixedWords(false, { unsure: false }), '');
});

test("pieceWords is the piece as the plain words annai says and shows on a card: a link by its name, no marks; none for no piece (plan ahead, §5)", () => {
  assert.equal(pieceWords({ piece: 'Coming up is **Kestrel Bridge**: look left, at [the gorge](https://example.org/gorge).' }), 'Coming up is Kestrel Bridge: look left, at the gorge.');
  assert.equal(pieceWords({ piece: '  Look left.  ' }), 'Look left.');
  assert.equal(pieceWords({ title: 'No piece' }), '');
  assert.equal(pieceWords({ piece: ' \n ' }), '');
});

test("pieceOf is the piece trimmed, and a piece of only spaces is none; pieceMoment is each row of §4's table (plan ahead)", () => {
  assert.equal(pieceOf({ piece: '  Look left.  ' }), 'Look left.');
  assert.equal(pieceOf({ piece: ' \n\t ' }), '');
  assert.equal(pieceOf({ piece: 3 }), '');
  assert.equal(pieceOf({}), '');
  assert.equal(pieceOf(null), '');
  const o = { fallbackTz: PA };
  const start = { at: '2027-04-02T10:20:00', tz: PA };
  const place = pt(12.3456, 98.7654, 'Kestrel Bridge');
  assert.equal(pieceMoment({ kind: 'spot', start, place }, o), 'near');
  assert.equal(pieceMoment({ kind: 'meal', start, place }, o), 'arrived');
  assert.equal(pieceMoment({ start, place }, o), 'arrived');
  // A place with no position is no place for a watch: its piece is said at its start.
  assert.equal(pieceMoment({ start, place: { name: 'Somewhere' } }, o), 'start');
  assert.equal(pieceMoment({ kind: 'spot', start }, o), 'start');
  assert.equal(pieceMoment({ start }, o), 'start');
  assert.equal(pieceMoment({ start: { at: 'soon' }, place }, o), null);
  assert.equal(pieceMoment({ place }, o), null);
  assert.equal(pieceMoment({ kind: 'all-day', start, place }, o), null);
  assert.equal(pieceMoment(null, o), null);
});

test('stopNumbers numbers the rows with a place of a prepared day only, spots and bookings too, never a quiet line (plan ahead, §7.1)', () => {
  const t = (/** @type {string} */ hhmm, day = '2027-04-02') => ({ at: `${day}T${hhmm}:00-07:00`, tz: PA });
  const items = [
    { path: '/plan/inn.json', item: { id: 'inn', title: 'Harbor Test Inn', fixed: true, start: t('09:00'), place: pt(36.37, -121.9, 'Harbor Test Inn') } },
    { path: '/plan/kestrel.json', item: { id: 'kestrel', title: 'Kestrel Bridge', kind: 'spot', fixed: false, start: t('09:20'), place: pt(36.35, -121.9, 'Kestrel Bridge'), piece: 'Look left.' } },
    { path: '/plan/call.json', item: { id: 'call', title: 'Call home', fixed: true, start: t('10:00') } },
    { path: '/plan/next-day.json', item: { id: 'next-day', title: 'Gull Point', kind: 'spot', fixed: false, start: t('09:00', '2027-04-03'), place: pt(36.3, -121.8, 'Gull Point') } },
  ];
  const bookings = [{ path: '/bookings/stay.json', booking: { id: 'stay', kind: 'lodging', status: 'confirmed', source: '/files/s.pdf', title: 'Cliffside Test Lodge', start: t('17:00'), end: t('11:00', '2027-04-05'), place: pt(36.2, -121.7, 'Cliffside Test Lodge') } }];
  const { days } = planDays(planRows(items, bookings, { fallbackTz: PA }), { start: '2027-04-02', end: '2027-04-05' });
  const day = (/** @type {string} */ key) => /** @type {any} */ (days.find((d) => d.key === key)).rows;
  const first = stopNumbers(day('2027-04-02'));
  assert.deepEqual(day('2027-04-02').map((/** @type {any} */ r) => [r.item.title, first.get(r) ?? null]), [
    ['Harbor Test Inn', 1], ['Kestrel Bridge', 2], ['Call home', null], ['Cliffside Test Lodge', 3],
  ]);
  // A day where no item carries a piece is drawn as today: no numbers. The stay's quiet line is never numbered.
  assert.equal(stopNumbers(day('2027-04-03')).size, 0);
  const withPiece = planDays(planRows([...items, { path: '/plan/p.json', item: { id: 'p', title: 'Tide pools', fixed: false, start: t('12:00', '2027-04-03'), piece: 'Low tide is at noon.' } }], bookings, { fallbackTz: PA }), { start: '2027-04-02', end: '2027-04-05' });
  const third = /** @type {any} */ (withPiece.days.find((d) => d.key === '2027-04-03')).rows;
  assert.deepEqual(third.map((/** @type {any} */ r) => [r.from, r.item.title, stopNumbers(third).get(r) ?? null]), [
    ['line', 'Cliffside Test Lodge', null], ['item', 'Gull Point', 1], ['item', 'Tide pools', null],
  ]);
});

// The one gate for a day's gaps (U312, the final review of gaps-next): the Itinerary's marks and Prepare this day's line count a day as prepared when any of its
// plan items has a piece or other places, where stopNumbers numbers on a piece alone. A day whose only prepared content is other places showed no marks and a
// plain button line while her write's result named the missing piece; and a day nobody prepared still marks nothing.
test('gapsShown: a day is prepared for its gaps when any plan item has a piece or other places; other places alone count, though stopNumbers numbers none; a day of nothing, a piece of spaces, an other place with no title, a booking, a quiet line and the end row of a stop on the next day do not (U312)', () => {
  const t = (/** @type {string} */ hhmm) => ({ at: `2027-04-02T${hhmm}:00-07:00`, tz: PA });
  const place = pt(36.3, -121.9, 'Cliffside Diner');
  const lunch = { id: 'lunch', title: 'Lunch', kind: 'meal', fixed: false, start: t('12:00'), end: t('13:00'), place };
  const dinner = { id: 'dinner', title: 'Dinner', kind: 'meal', fixed: false, start: t('19:00'), end: t('20:00'), place };
  const other = { title: 'Lunch at Harbour Grill', place: pt(36.31, -121.9, 'Harbour Grill') };
  /** The days from 2027-04-02 (a stay's last day too), each with its rows as drawn. @param {Record<string, any>[]} list the plan items @param {any[]} [bookings] */
  const daysOf = (list, bookings = []) => planDays(planRows(list.map((item) => ({ path: `/plan/${item.id}.json`, item })), bookings, { fallbackTz: PA }), { start: '2027-04-02', end: '2027-04-03' }).days;
  const rows = (/** @type {Record<string, any>[]} */ list, /** @type {any[]} */ bookings = []) => daysOf(list, bookings)[0].rows;
  const prepared = [
    ['a piece on one item', [{ ...lunch, piece: 'Ask for the window seats.' }, dinner], true],
    ['other places on one item, no piece anywhere', [{ ...lunch, alternatives: [other] }, dinner], true],
    ['both', [{ ...lunch, piece: 'Ask for the window seats.', alternatives: [other] }], true],
    ['nothing on any item', [lunch, dinner], false],
    ['a piece of spaces', [{ ...lunch, piece: '   ' }, dinner], false],
    ['an empty list of other places', [{ ...lunch, alternatives: [] }, dinner], false],
    ['other places with no title', [{ ...lunch, alternatives: [{ place: other.place }, { title: '  ' }] }, dinner], false],
  ];
  for (const [what, items, shown] of /** @type {[string, Record<string, any>[], boolean][]} */ (prepared)) assert.equal(gapsShown(rows(items)), shown, what);
  // Other places alone: the gate says prepared, and no stop is numbered (stopNumbers is the piece's, unchanged).
  const placesOnly = rows([{ ...lunch, alternatives: [other] }, dinner]);
  assert.equal(gapsShown(placesOnly), true);
  assert.equal(stopNumbers(placesOnly).size, 0);
  // A stay's quiet line and a booking's own row carry neither a piece nor other places: the stay's own row on its first day and its quiet line on the second
  // count for nothing; a plan item on the first day still counts for its own day.
  const stay = { id: 'stay', kind: 'lodging', status: 'confirmed', source: '/files/s.pdf', title: 'Cliffside Test Lodge', start: t('09:00'), end: { at: '2027-04-04T11:00:00-07:00', tz: PA }, place: pt(36.2, -121.7, 'Cliffside Test Lodge') };
  const stayed = daysOf([lunch], [{ path: '/bookings/stay.json', booking: stay }]);
  assert.deepEqual(stayed.map((d) => d.rows.map((r) => r.from)), [['booking', 'item'], ['line'], ['end']]);
  assert.deepEqual(stayed.map((d) => gapsShown(d.rows)), [false, false, false]);
  assert.deepEqual(daysOf([{ ...lunch, piece: 'Ask for the window seats.' }], [{ path: '/bookings/stay.json', booking: stay }]).map((d) => gapsShown(d.rows)), [true, false, false]);
  // A stop's end row on the next day is not a plan item's own row, though it holds the item and its piece: a meal 22:00 to 01:00 with a piece makes its own
  // day prepared, not the next (r.from is 'end' there).
  const late = daysOf([{ ...dinner, start: t('22:00'), end: { at: '2027-04-03T01:00:00-07:00', tz: PA }, piece: 'Ask for the window seats.' }]);
  assert.deepEqual(late.map((d) => d.rows.map((r) => r.from)), [['item'], ['end']]);
  assert.deepEqual(late.map((d) => gapsShown(d.rows)), [true, false]);
  assert.equal(gapsShown([]), false);
});

// Prepare this day's gaps (the user's U312, 2026-12-08: "Name gaps, tap fills (Recommended)"): what each meal or stop still lacks, worked out from the item
// and the booking it links, nothing stored; her write's result, the Itinerary's marks and Prepare this day's line all read lacks, of the item as stored. Asked,
// as the skill asks: a piece of a meal, or a stop with an end, at a time, with a point, booked or fixed or not (its step 4), and other places of one neither
// fixed nor booked (step 5). Not asked: a spot, a stay, a ride, a car (the skill gives none of them other places), all day; a stop with a start and no end
// (where a day starts, or a visit written with a start alone: a known limitation); and nothing of drives (another). Every kind is the item's as every reader
// reads it (kindOf, the Plan's rows and the reminders': its own word when the table knows it, else its booking's), so an item with no kind of its own on a
// flight's or a stay's booking is that booking's (the design check of the gaps-next re-review: a reader of its own gave a flight written "transport" on
// its booking a mark that never cleared). A word of her own on an item that links none ("rental car", "transport", none) is asked as a stop, which
// plan-a-trip's kind line closes at the source (a rental car's is "car"); the Deferred kind entries (docs/limitations.md) say so, and the rows pin it.
test("prepares and lacks: Prepare this day asks a plan item for its piece, and for its other places when it is neither fixed nor booked, by its kind as every reader reads it, its booking's when it has none of its own; what it still lacks, or null when it lacks neither or isn't asked (U312)", () => {
  const t = (/** @type {string} */ hhmm) => ({ at: `2027-04-02T${hhmm}:00-07:00`, tz: PA });
  const place = pt(36.3, -121.9, 'Cliffside Diner');
  const other = { title: 'Lunch at Harbour Grill', place: pt(36.31, -121.9, 'Harbour Grill') };
  const meal = { id: 'lunch', title: 'Lunch', kind: 'meal', fixed: false, start: t('12:00'), place };
  const stop = { id: 'rock', title: 'Morro Rock', fixed: false, start: t('15:00'), end: t('16:00'), place };
  /** The booking an item links, as the Plan's row has it (its path is the item's `booking`). @param {string} kind */
  const on = (kind) => ({ item: { booking: `/trip/bookings/${kind}.json` }, booking: { kind } });
  const [flight, stay, restaurant, event] = [on('flight'), on('lodging'), on('restaurant'), on('event')];
  /** @type {[string, unknown, unknown, boolean, { piece: boolean, others: boolean } | null][]} what it is, the item, the booking it links (null: none), prepares, lacks */
  const table = [
    ['a meal with nothing yet', meal, null, true, { piece: true, others: true }],
    ['a meal with its piece', { ...meal, piece: 'Ask for the window seats.' }, null, true, { piece: false, others: true }],
    ['a meal with other places', { ...meal, alternatives: [other] }, null, true, { piece: true, others: false }],
    ['a meal with both', { ...meal, piece: 'Ask for the window seats.', alternatives: [other] }, null, true, null],
    ['a meal whose piece is only spaces, and whose list holds no titled entry', { ...meal, piece: '  ', alternatives: [{ place: other.place }, 'x'] }, null, true, { piece: true, others: true }],
    ['a restaurant item, in another case', { ...meal, kind: ' Restaurant ' }, null, true, { piece: true, others: true }],
    ['a meal with an end', { ...meal, end: t('13:00') }, null, true, { piece: true, others: true }],
    ['a stop with an end', stop, null, true, { piece: true, others: true }],
    ["a stop of a kind annai doesn't know", { ...stop, kind: 'beach' }, null, true, { piece: true, others: true }],
    ['a stop with an event kind', { ...stop, kind: 'event' }, null, true, { piece: true, others: true }],
    ['a stop with a start and no end (where a day starts, or a visit written with a start alone)', { ...stop, end: undefined }, null, false, null],
    ['a stop whose end is no time', { ...stop, end: { at: 'soon', tz: PA } }, null, false, null],
    ['a spot', { ...stop, kind: 'spot' }, null, false, null],
    ['a stay', { ...stop, kind: 'hotel' }, null, false, null],
    ['a flight', { ...stop, kind: 'flight' }, null, false, null],
    ['a ferry', { ...stop, kind: 'Ferry' }, null, false, null],
    ['a train', { ...stop, kind: 'train' }, null, false, null],
    ['a car, in another case', { ...stop, kind: 'Car' }, null, false, null],
    ['an all-day item, with an end', { ...stop, kind: 'all-day' }, null, false, null],
    // A word of her own, outside the table, on an item that links no booking is an ordinary item (as built; plan-a-trip's kind line names "car"):
    ['a car written "rental car", linking no booking: asked as a stop', { ...stop, kind: 'rental car' }, null, true, { piece: true, others: true }],
    ['a taxi written "taxi", linking no booking: asked as a stop', { ...stop, kind: 'taxi' }, null, true, { piece: true, others: true }],
    ['a lunch written "lunch" with no end, linking no booking: a stop with no end, not asked', { ...meal, kind: 'lunch' }, null, false, null],
    // The kind of one that links a booking is as every reader reads it: its own word when the table knows it, else its booking's.
    ['a flight with no kind, on its flight booking', { ...stop, kind: undefined, ...flight.item }, flight.booking, false, null],
    ['a flight written "transport", on its flight booking', { ...stop, kind: 'transport', ...flight.item }, flight.booking, false, null],
    ['a car pick-up with no kind, on a flight booking: the flight is its kind', { ...stop, kind: undefined, title: 'Pick up the car', ...flight.item }, flight.booking, false, null],
    ['a bag drop with no kind and an end, before its flight leaves: an ordinary stop, asked for its piece alone', { ...stop, kind: undefined, title: 'Bag drop', ...flight.item }, { kind: 'flight', start: t('15:01') }, true, { piece: true, others: false }],
    ['a dinner with no kind, before its table: still a meal', { ...meal, kind: undefined, ...restaurant.item }, { kind: 'restaurant', start: t('12:15') }, true, { piece: true, others: false }],
    ['a flight with no kind, at its booked time', { ...stop, kind: undefined, ...flight.item }, { kind: 'flight', start: t('15:00') }, false, null],
    ['a check-out with no kind, on a stay booking', { ...stop, kind: undefined, title: 'Check out', ...stay.item }, stay.booking, false, null],
    ['a car written "car", on a flight booking: its own word decides', { ...stop, kind: 'car', ...flight.item }, flight.booking, false, null],
    ['a dinner with no kind and no end, on a restaurant booking: a meal, asked for its piece alone', { ...meal, kind: undefined, ...restaurant.item }, restaurant.booking, true, { piece: true, others: false }],
    ['a meal on a stay booking: its own word decides, asked for its piece alone', { ...meal, ...stay.item }, stay.booking, true, { piece: true, others: false }],
    ['a "museum" on an event booking, with an end: asked for its piece alone', { ...stop, kind: 'museum', ...event.item }, event.booking, true, { piece: true, others: false }],
    ['an item with no kind on an event booking, with no end: no meal, so not asked', { ...stop, kind: undefined, end: undefined, ...event.item }, event.booking, false, null],
    ['an item linking a booking the trip has not (no booking to read): a stop', { ...stop, kind: undefined, booking: '/trip/bookings/gone.json' }, null, true, { piece: true, others: false }],
    // Booked or fixed: its piece is asked (step 4), its other places not (step 5).
    ['a fixed meal', { ...meal, fixed: true }, null, true, { piece: true, others: false }],
    ['a booked meal', { ...meal, booking: '/trip/bookings/lunch.json' }, restaurant.booking, true, { piece: true, others: false }],
    ['a booked meal with its piece', { ...meal, booking: '/trip/bookings/lunch.json', piece: 'Ask for the window seats.' }, restaurant.booking, true, null],
    ['a fixed stop', { ...stop, fixed: true }, null, true, { piece: true, others: false }],
    ['a booked stop with its piece', { ...stop, booking: '/trip/bookings/rock.json', piece: 'Look for the otters.' }, event.booking, true, null],
    ['a meal linking no booking', { ...meal, booking: '' }, null, true, { piece: true, others: true }],
    ['a meal with a name only', { ...meal, place: { name: 'Cliffside Diner' } }, null, false, null],
    ['a meal with no place', { ...meal, place: undefined }, null, false, null],
    ['a meal with no time', { ...meal, start: undefined }, null, false, null],
    ['a meal whose time is no time', { ...meal, start: { at: 'noon', tz: PA } }, null, false, null],
    ['no item', null, null, false, null],
    ['not an object', 'lunch', null, false, null],
  ];
  for (const [what, item, booking, asked, gap] of table) {
    assert.equal(prepares(item, booking), asked, what);
    assert.deepEqual(lacks(item, booking), gap, what);
  }
});

test('heardPieces reads the conversation\'s reminder entries: the paths of pieces said aloud, never one shown silently or a reminder that is no piece (plan ahead, §7.1; Q-BF 2)', () => {
  const entries = [
    { data: { watch: 'plan:kestrel:near', text: 'Look left.', prepared: { path: '/trip/plan/kestrel.json', title: 'Kestrel Bridge' }, aloud: true } },
    { data: { watch: 'plan:gull:near', text: 'Seals.', prepared: { path: '/trip/plan/gull.json', title: 'Gull Point' } } },
    { data: { watch: 'plan:inn:leave', text: 'Leave soon.', aloud: true } },
    { data: { watch: 'x', text: 'odd', prepared: { title: 'no path' }, aloud: true } },
    {},
  ];
  assert.deepEqual([...heardPieces(entries)], ['/trip/plan/kestrel.json']);
  assert.equal(heardPieces([]).size, 0);
});

// Plan ahead, part 3: other places for a meal or a stop, and the swap (docs/superpowers/specs/2026-12-01-plan-ahead-3-alternatives-design.md, §2, §3).
// Read through a dynamic import, so each test fails on its own where the module has none of it. Made-up places.
const part3 = async () => /** @type {any} */ (await import('../../src/core/plan.js'));
const CLIFF = { name: 'Cliffside Diner', lat: 12.3456, lng: 98.7654, address: '1 Cliff Road' };
const HARBOUR = { name: 'Harbour Grill', lat: 12.3511, lng: 98.7702 };
const DUNE = { name: 'Dune Café', lat: 12.3398, lng: 98.7611 };
const PIER = { name: 'Old Pier Kiosk' }; // a place with no lat and lng: the format allows one
const TIDE = { name: 'Tide Table', lat: 12.3401, lng: 98.7655 };
const LUNCH = {
  id: 'lunch', title: 'Lunch at Cliffside Diner', kind: 'meal', fixed: false, priority: 2,
  start: { at: '2027-04-02T12:00:00+02:00', tz: 'Europe/Oslo' }, end: { at: '2027-04-02T13:00:00+02:00', tz: 'Europe/Oslo' },
  place: CLIFF, booking: '/trip/bookings/none.json', why: 'Chowder on the cliff edge.', hours: { text: '11:30–15:00', checked: '2027-04-01' },
  piece: 'On your left as you park is the lookout.', notes: 'Window table if they have one.', rating: 4,
  alternatives: [
    { title: 'Lunch at Harbour Grill', place: HARBOUR, why: 'Fish soup on a terrace.', hours: { text: '11:00–21:00', checked: '2027-04-01' }, piece: 'Harbour Grill sits on the old ferry pier.' },
    { title: 'Lunch at Dune Café', place: DUNE, why: 'Sandwiches for the beach.' },
    { title: 'Lunch', place: PIER, notes: 'Cash only.', distance: 2 },
    { title: 'Lunch', place: TIDE, hours: { text: '12:00–14:00', checked: '2027-03-30' } },
    { title: 'Lunch at  the  Pier Hut', place: { name: 'Pier Hut', lat: 12.35, lng: 98.77 } },
  ],
};

test("PLACE_FIELDS is a plan item's where and what, the fields a swap exchanges: never booking, nor the item's time, kind or id (plan ahead, part 3, §2.1)", async () => {
  const { PLACE_FIELDS } = await part3();
  assert.deepEqual([...PLACE_FIELDS], ['title', 'place', 'why', 'hours', 'piece', 'notes']);
  for (const f of ['booking', 'id', 'kind', 'fixed', 'priority', 'start', 'end', 'alternatives']) assert.equal(PLACE_FIELDS.includes(f), false, f);
});

test('alternativesOf reads the list for every reader: the entries that are objects with a title, each with its index in the stored list; anything else is none (part 3, §3.1)', async () => {
  const { alternativesOf } = await part3();
  assert.deepEqual(alternativesOf({ id: 'x' }), []);
  assert.deepEqual(alternativesOf({ alternatives: 'Harbour Grill' }), []);
  assert.deepEqual(alternativesOf({ alternatives: { title: 'Harbour Grill' } }), []);
  assert.deepEqual(alternativesOf(null), []);
  assert.deepEqual(alternativesOf({ alternatives: [null, 'x', { place: HARBOUR }, { title: '  ' }, ['a'], { title: 'Lunch at Dune Café', place: DUNE }] }), [{ at: 5, entry: { title: 'Lunch at Dune Café', place: DUNE } }]);
  assert.deepEqual(alternativesOf(LUNCH).map((x) => x.at), [0, 1, 2, 3, 4]);
});

test("findAlternative: every index whose title or place's name is the name asked, case and runs of spaces aside; none when none is (part 3, §3.1)", async () => {
  const { alternativesOf, findAlternative } = await part3();
  const list = alternativesOf(LUNCH);
  assert.deepEqual(findAlternative(list, 'Lunch at Harbour Grill'), [0]);
  assert.deepEqual(findAlternative(list, 'Harbour Grill'), [0]); // by its place's name
  assert.deepEqual(findAlternative(list, '  harbour   GRILL '), [0]);
  assert.deepEqual(findAlternative(list, 'lunch at the pier hut'), [4]); // the stored title's own runs of spaces too
  assert.deepEqual(findAlternative(list, 'dune café'), [1]);
  assert.deepEqual(findAlternative(list, 'Lunch'), [2, 3]); // every match
  assert.deepEqual(findAlternative(list, 'Cliffside Diner'), []); // the item's own place is no other place
  assert.deepEqual(findAlternative(list, ''), []);
  assert.deepEqual(findAlternative([], 'Harbour Grill'), []);
});

test("swapped, field by field: each place field the chosen one's, whole, or gone where it has none; the item's own at its index, the others as they were; id, kind, fixed, priority, start, end, booking and a field annai doesn't know stay (part 3, §3.1)", async () => {
  const { swapped } = await part3();
  const before = structuredClone(LUNCH);
  const to = swapped(LUNCH, 1);
  assert.deepEqual(LUNCH, before, 'pure: the item given is left as it was');
  // Dune Café has no hours, piece or notes: they are gone, not the diner's kept; its place is its own whole, with no address left from the diner's.
  assert.equal(to.title, 'Lunch at Dune Café');
  assert.deepEqual(to.place, DUNE);
  assert.equal(to.why, 'Sandwiches for the beach.');
  for (const f of ['hours', 'piece', 'notes']) assert.equal(Object.hasOwn(to, f), false, f);
  for (const f of ['id', 'kind', 'fixed', 'priority', 'start', 'end', 'booking', 'rating']) assert.deepEqual(to[f], /** @type {any} */ (LUNCH)[f], f);
  // The item's own where and what, at index 1; the other entries untouched.
  assert.deepEqual(to.alternatives[1], { title: LUNCH.title, place: CLIFF, why: LUNCH.why, hours: LUNCH.hours, piece: LUNCH.piece, notes: LUNCH.notes });
  for (const k of [0, 2, 3, 4]) assert.deepEqual(to.alternatives[k], LUNCH.alternatives[k]);
  // A place with no lat and lng on one side: swapped in whole, so the diner's lat and lng don't stay on it; hours on one side only.
  const pier = swapped(LUNCH, 2);
  assert.deepEqual(pier.place, PIER);
  assert.equal(Object.hasOwn(pier, 'hours'), false);
  assert.equal(pier.notes, 'Cash only.');
  // A field annai doesn't know on an entry stays with the entry's slot: only the named fields change places.
  assert.deepEqual(pier.alternatives[2], { title: LUNCH.title, place: CLIFF, why: LUNCH.why, hours: LUNCH.hours, piece: LUNCH.piece, notes: LUNCH.notes, distance: 2 });
  assert.equal(Object.hasOwn(pier, 'distance'), false);
  // An item with no hours gets the chosen one's, its date with it.
  const { hours: _, ...noHours } = LUNCH;
  assert.deepEqual(swapped(noHours, 3).hours, { text: '12:00–14:00', checked: '2027-03-30' });
  assert.equal(Object.hasOwn(swapped(noHours, 3).alternatives[3], 'hours'), false);
});

test('swapping twice at the same index gives back the same values, for every index of a list of five, an address on the item\'s place only (part 3, §3.1: the swap is its own Undo)', async () => {
  const { swapped } = await part3();
  for (let k = 0; k < LUNCH.alternatives.length; k++) {
    assert.notDeepEqual(swapped(LUNCH, k), LUNCH, `k=${k}: the swap changes the item`);
    assert.deepEqual(swapped(swapped(LUNCH, k), k), LUNCH, `k=${k}`);
  }
});

/** A merge patch of hers on LUNCH as the workspace runs it ("+" appends), then her patch's rule. @param {Record<string, any>} changes */
const patchedLunch = async (changes) => {
  const { withNewPlace } = await part3();
  const { mergePatch } = await import('../../src/core/patch.js');
  return withNewPlace(LUNCH, mergePatch(LUNCH, changes, { append: true }), changes);
};
const NEPENTHE = { name: 'Nepenthe', lat: 12.4011, lng: 98.7012 };
/** LUNCH without what was found for its place. */
const { why: _why, hours: _hours, piece: _piece, alternatives: _alternatives, ...UNFOUND } = LUNCH;

test("withNewPlace: her patch that makes a plan item's place another place (another name, case and runs of spaces aside) leaves out what was found for the old one that the patch doesn't give, its why, hours, piece and other places, and the place stands as the patch gave it; the same place, or none before, is the write itself (place-change-next)", async () => {
  const { withNewPlace } = await part3();
  const { mergePatch } = await import('../../src/core/patch.js');
  const before = structuredClone(LUNCH);
  const { why, hours, piece, alternatives } = LUNCH;
  // Her patch of the place alone: the old place's go; the place is the patch's, none of the diner's address, lat or lng beside the new name.
  assert.deepEqual(await patchedLunch({ place: NEPENTHE }), { ...UNFOUND, place: NEPENTHE });
  assert.deepEqual(await patchedLunch({ place: { name: 'Nepenthe' } }), { ...UNFOUND, place: { name: 'Nepenthe' } });
  assert.deepEqual(await patchedLunch({ place: { ...NEPENTHE, address: null } }), { ...UNFOUND, place: NEPENTHE });
  // What the patch gives stays, even as it was.
  assert.deepEqual(await patchedLunch({ place: NEPENTHE, why: 'Burgers.' }), { ...UNFOUND, place: NEPENTHE, why: 'Burgers.' });
  assert.deepEqual(await patchedLunch({ place: NEPENTHE, why, hours, piece, alternatives }), { ...LUNCH, place: NEPENTHE });
  // The same place: the write itself, untouched.
  for (const changes of [{ title: 'Long lunch' }, { hours: { text: '11:00–16:00', checked: '2027-04-02' } }, { notes: 'Ask for Ana.' }, { place: { name: '  cliffside   DINER ' } }, { place: { lat: 12.35, lng: 98.76 } }]) {
    const next = mergePatch(LUNCH, changes);
    assert.equal(withNewPlace(LUNCH, next, changes), next, JSON.stringify(changes));
  }
  // No place before, nothing stored: the write itself.
  const { place: _, ...placeless } = LUNCH;
  for (const b of [placeless, undefined]) assert.equal(withNewPlace(b, LUNCH, { place: NEPENTHE }), LUNCH);
  assert.deepEqual(LUNCH, before, 'pure: the items given are left as they were');
});

test("withNewPlace, a patch that names another place: what was found is what the patch itself gives, an append its own entries only, a partial hours as given (the format check then refuses it, as for any item), not merged onto the old place's (place-change-next, fix round 1)", async () => {
  const bar = { title: 'Lunch at Bar Ten', place: { name: 'Bar Ten', lat: 12.402, lng: 98.701 } };
  assert.deepEqual(await patchedLunch({ place: NEPENTHE, 'alternatives+': [bar] }), { ...UNFOUND, place: NEPENTHE, alternatives: [bar] });
  assert.deepEqual(await patchedLunch({ place: NEPENTHE, 'alternatives+': [] }), { ...UNFOUND, place: NEPENTHE, alternatives: [] });
  assert.deepEqual(await patchedLunch({ place: NEPENTHE, hours: { text: '09:00–17:00' } }), { ...UNFOUND, place: NEPENTHE, hours: { text: '09:00–17:00' } });
  assert.deepEqual(await patchedLunch({ place: NEPENTHE, why: 'Burgers.', piece: null }), { ...UNFOUND, place: NEPENTHE, why: 'Burgers.' });
  // The same place: a merge as ever, the append onto the list and the hours onto the old ones.
  assert.deepEqual((await patchedLunch({ 'alternatives+': [bar] })).alternatives, [...LUNCH.alternatives, bar]);
  assert.deepEqual((await patchedLunch({ hours: { text: '09:00–17:00' } })).hours, { text: '09:00–17:00', checked: '2027-04-01' });
});

test("withNewPlace, its place taken away by her patch (null): what was found for the old place goes unless the patch gives it again, the piece too, which was written for it (place-change-next, fix round 1)", async () => {
  const { place: _, ...nowhere } = UNFOUND;
  assert.deepEqual(await patchedLunch({ place: null }), nowhere);
  assert.deepEqual(await patchedLunch({ place: null, piece: 'The sun sets behind the point.' }), { ...nowhere, piece: 'The sun sets behind the point.' });
});

test("bookedAt: a booked meal switched to another place, or changed to one, names the booking's own place; at that place, or where the booking's title says it, nothing", async () => {
  const { bookedAt, swapped } = await part3();
  const booking = { kind: 'restaurant', title: 'Lunch for two', place: { name: 'Cliffside Diner', address: '1 Cliff Road' } };
  assert.equal(bookedAt(LUNCH, booking), '');
  assert.equal(bookedAt({ ...LUNCH, place: { name: ' cliffside   DINER ' } }, booking), '', 'case and runs of spaces aside');
  assert.equal(bookedAt(swapped(LUNCH, 0), booking), 'Cliffside Diner');
  assert.equal(bookedAt(await patchedLunch({ place: NEPENTHE }), booking), 'Cliffside Diner');
  assert.equal(bookedAt(swapped(swapped(LUNCH, 0), 0), booking), '', 'switched back');
  assert.equal(bookedAt(swapped(LUNCH, 0), { ...booking, title: 'Table at Cliffside Diner, 12:00' }), '');
  // One place written two ways, with its town or in another script: named as the booking writes it.
  for (const name of ['Cliffside Diner, Test Bay', '崖の食堂']) assert.equal(bookedAt(LUNCH, { ...booking, place: { name } }), name);
  // No place to compare, on either side.
  for (const place of [undefined, null, {}, { name: ' ' }]) {
    assert.equal(bookedAt({ ...LUNCH, place }, booking), '');
    assert.equal(bookedAt(LUNCH, { ...booking, place }), '');
  }
  // A ride or a car ends at another place than its booking's.
  for (const kind of ['flight', 'rail', 'ferry', 'car']) assert.equal(bookedAt({ kind, place: { name: 'Pier Hut' } }, { ...booking, kind }), '');
  assert.equal(bookedAt({ place: { name: 'Pier Hut' } }, { ...booking, kind: 'ferry' }), '', 'an item with no kind of its own is its booking\'s');
});

test("the traveller's Change it of a plan item, in its text, through a workspace built as main.js builds it, is stored as typed, byte for byte: another name typed over its place's, with the old place's why, hours, piece, other places, address and point left beside it; its place taken out (place-change-next: a whole text can't say which values it means for the new place, so nothing is taken off it; docs/limitations.md)", async () => {
  const { liveKit } = await import('./live-kit.js');
  const { ws, trip, live } = await liveKit({ live: false });
  live.dispose();
  const path = '/plan/lunch.json';
  await ws.write(trip, path, LUNCH, { author: 'user' });
  // As the file screen's Save writes (src/ui/screens/file.js): the text, as the user, nothing more.
  const save = async (/** @type {string} */ text) => {
    await ws.write(trip, path, text, { author: 'user', type: 'application/json' });
    assert.equal(await ws.readText(trip, path), text);
  };
  await save(String(await ws.readText(trip, path)).replace('"name": "Cliffside Diner"', '"name": "Nepenthe"'));
  assert.deepEqual(await ws.readJSON(trip, path), { ...LUNCH, place: { ...CLIFF, name: 'Nepenthe' } });
  const { place: _, ...placeless } = LUNCH;
  await save(JSON.stringify(placeless, null, 2));
});

test("swapPlace through a workspace: in the file's lock, the tap's entry is found again by what it holds, wherever the list now has it (found: swapped, even in a list reordered or added to; changed or gone: not-among, nothing written); her name matching two is ambiguous, nothing written; the write is recorded under the author who swapped; a write the format refuses leaves the file as it was (part 3, §3.1)", async () => {
  const { swapPlace, swapped, SwapRefused } = await part3();
  const { liveKit } = await import('./live-kit.js');
  const { ws, trip, live } = await liveKit({ live: false });
  live.dispose();
  const path = '/plan/lunch.json';
  await ws.write(trip, path, LUNCH, { author: 'shiori' });
  // The tap: the entry as drawn.
  const r = await swapPlace(ws, trip, path, { entry: LUNCH.alternatives[0] }, { author: 'user' });
  assert.deepEqual(await ws.readJSON(trip, path), swapped(LUNCH, 0));
  assert.deepEqual(r, { before: LUNCH, after: swapped(LUNCH, 0) });
  assert.equal((await ws.read(trip, path))?.entry.author, 'user');
  // Drawn before that swap, Harbour Grill's entry is no longer in the list (the diner is, where it was): refused, nothing written.
  const history = async () => (await ws.history(trip, path)).length;
  const n = await history();
  await assert.rejects(swapPlace(ws, trip, path, { entry: LUNCH.alternatives[0] }, { author: 'user' }), (e) => e instanceof SwapRefused && /** @type {any} */ (e).code === 'not-among');
  await assert.rejects(swapPlace(ws, trip, path, { entry: { title: 'Lunch at Nowhere Inn', place: { name: 'Nowhere Inn', lat: 1, lng: 1 } } }, { author: 'user' }), (e) => /** @type {any} */ (e).code === 'not-among');
  assert.equal(await history(), n);
  // Read in the lock: a write queued before the tap changes the entry, and the tap, drawn before it, is refused.
  await ws.write(trip, path, LUNCH, { author: 'user' });
  const changed = { ...LUNCH, alternatives: LUNCH.alternatives.map((a, k) => (k === 1 ? { ...a, why: 'Now with soup.' } : a)) };
  const [, refused] = await Promise.allSettled([ws.write(trip, path, changed, { author: 'shiori' }), swapPlace(ws, trip, path, { entry: LUNCH.alternatives[1] }, { author: 'user' })]);
  assert.equal(refused.status, 'rejected');
  assert.equal(/** @type {any} */ (refused).reason.code, 'not-among');
  assert.deepEqual(await ws.readJSON(trip, path), changed);
  // A list changed some other way keeps the tap working, and its toast true: Dune Café's entry, drawn at index 1, with another place added in front, a
  // place taken away before it, the list in another order, or its keys written in another order.
  const dune = LUNCH.alternatives[1];
  const lists = {
    'added in front': [{ title: 'Lunch at Fish Shack', place: { name: 'Fish Shack', lat: 12.3, lng: 98.7 } }, ...LUNCH.alternatives],
    'one before it taken away': LUNCH.alternatives.slice(1),
    'reordered': [...LUNCH.alternatives].reverse(),
    'its keys in another order': LUNCH.alternatives.map((a) => (a === dune ? Object.fromEntries(Object.entries(a).reverse()) : a)),
  };
  for (const [what, alternatives] of Object.entries(lists)) {
    const there = { ...LUNCH, alternatives };
    await ws.write(trip, path, there, { author: 'shiori' });
    const out = await swapPlace(ws, trip, path, { entry: dune }, { author: 'user' });
    const k = alternatives.findIndex((a) => a.title === 'Lunch at Dune Café');
    assert.deepEqual(out.after, swapped(there, k), what);
    assert.deepEqual(await ws.readJSON(trip, path), swapped(there, k), what);
    assert.equal(out.after.title, 'Lunch at Dune Café', what);
  }
  await ws.write(trip, path, changed, { author: 'shiori' });
  // Her name: two titled "Lunch" is ambiguous, with both places named; nothing written. One by its place's name is hers, as Shiori.
  const m = await history();
  await assert.rejects(swapPlace(ws, trip, path, { to: 'lunch' }, { author: 'shiori' }), (e) => {
    assert.equal(/** @type {any} */ (e).code, 'ambiguous');
    assert.deepEqual(/** @type {any} */ (e).others, [{ title: 'Lunch', place: 'Old Pier Kiosk' }, { title: 'Lunch', place: 'Tide Table' }]);
    return true;
  });
  await assert.rejects(swapPlace(ws, trip, path, { to: 'Nowhere Inn' }, { author: 'shiori' }), (e) => /** @type {any} */ (e).code === 'not-among' && /** @type {any} */ (e).others.length === 5);
  assert.equal(await history(), m);
  await swapPlace(ws, trip, path, { to: 'Tide Table' }, { author: 'shiori', handover: 'h-1' });
  assert.deepEqual(await ws.readJSON(trip, path), swapped(changed, 3));
  assert.equal((await ws.read(trip, path))?.entry.author, 'shiori');
  // An item with no place can't be swapped: its own fields would be an entry with no place, which the format refuses; the file is as it was.
  const placeless = { id: 'walk', title: 'A walk', fixed: false, alternatives: [{ title: 'Walk at Gull Point', place: { name: 'Gull Point', lat: 12.2, lng: 98.7 } }] };
  await ws.write(trip, '/plan/walk.json', placeless, { author: 'user' });
  await assert.rejects(swapPlace(ws, trip, '/plan/walk.json', { entry: placeless.alternatives[0] }, { author: 'user' }), /alternatives\[0\]\.place: is required/);
  assert.deepEqual(await ws.readJSON(trip, '/plan/walk.json'), placeless);
});

test("Undo after her swap, asked for by a line of its own, takes back the swap alone: on an item she prepared the evening before, the prepared lunch comes back, its piece, why, hours and other places; on one she added, the lunch as she added it, not removed (part 3, §3.2)", async () => {
  const { swapPlace, swapped } = await part3();
  const { liveKit } = await import('./live-kit.js');
  const { ws, trip, live } = await liveKit({ live: false });
  live.dispose();
  /** The traveller's line that asks her, logged before what she writes. */
  const asked = () => logEvent(ws.store, trip, { type: 'msg.user', actor: 'user', data: {} });
  const undo = async (/** @type {string} */ path) => (await shioriUndos(ws, trip, [{ path, author: 'shiori' }])).get(path);
  const { alternatives: _, why: __, hours: ___, piece: ____, ...plain } = LUNCH;
  // The traveller's lunch; her prepare the evening before (piece, why, hours, other places); her swap on the day.
  await ws.write(trip, '/plan/lunch.json', plain, { author: 'user' });
  await asked();
  const prepared = (await ws.write(trip, '/plan/lunch.json', LUNCH, { author: 'shiori' })).hash;
  await asked();
  await swapPlace(ws, trip, '/plan/lunch.json', { to: 'Harbour Grill' }, { author: 'shiori' });
  // Her swap is written (a swap that wrote nothing would leave these histories as they are, and the chip's answers the same).
  assert.deepEqual(await ws.readJSON(trip, '/plan/lunch.json'), swapped(LUNCH, 0));
  assert.deepEqual(await undo('/plan/lunch.json'), { restore: prepared });
  // A lunch she added and, at a later request, switched.
  await asked();
  const added = (await ws.write(trip, '/plan/added.json', { ...LUNCH, id: 'added' }, { author: 'shiori' })).hash;
  assert.deepEqual(await undo('/plan/added.json'), { remove: true });
  await asked();
  await swapPlace(ws, trip, '/plan/added.json', { to: 'Dune Café' }, { author: 'shiori' });
  assert.deepEqual(await ws.readJSON(trip, '/plan/added.json'), swapped({ ...LUNCH, id: 'added' }, 1));
  assert.deepEqual(await undo('/plan/added.json'), { restore: added });
});

test("pieceSaid is what annai says by itself for an item's piece: on arriving, the piece then the notes, trimmed; at a spot's circle or a time, or with no moment, the piece alone; '' for none (plan ahead, part 5, §2.2)", () => {
  const o = { fallbackTz: 'America/Los_Angeles' };
  const start = { at: '2026-04-02T12:00:00-07:00', tz: 'America/Los_Angeles' };
  const place = { name: 'Cliffside Diner', lat: 36.2, lng: -121.8 };
  assert.equal(pieceSaid({ start, place, piece: '  Ask for the window seats.  ', notes: '  Park behind.  ' }, o), 'Ask for the window seats. Park behind.');
  assert.equal(pieceSaid({ start, place, piece: 'Ask for the window seats', notes: 'Park behind.' }, o), 'Ask for the window seats. Park behind.', 'a piece with no stop of its own is ended as a sentence');
  assert.equal(pieceSaid({ start, place, piece: 'Ask for the window seats.', notes: ' ' }, o), 'Ask for the window seats.');
  assert.equal(pieceSaid({ start, place, kind: 'spot', piece: 'Look left.', notes: 'Park behind.' }, o), 'Look left.', 'near');
  assert.equal(pieceSaid({ start, piece: 'The sun sets.', notes: 'Bring a coat.' }, o), 'The sun sets.', 'start');
  assert.equal(pieceSaid({ place, piece: 'Someday.', notes: 'Bring a coat.' }, o), 'Someday.', 'no moment: Say it still says the piece');
  assert.equal(pieceSaid({ start, place, notes: 'Park behind.' }, o), '', 'no piece: nothing, not the notes');
  assert.equal(pieceSaid(null, o), '');
});

/** A time on the trip's days. @param {string} at "26T09:05" */
const on26 = (at) => ({ at: `2026-11-${at}:00-08:00`, tz: LA });
const SEA_TAC = { name: 'SEA', lat: 47.4502, lng: -122.3088 };
const INN = { name: 'Cypress Lantern Inn', lat: 36.6131, lng: -121.8993 };
/** @type {Record<string, any>} the bookings the rows below are of, all cancelled */
const CANCELLED = {
  an124: { kind: 'flight', title: 'AN 124', start: on26('26T09:05'), end: on26('26T11:20'), place: { name: 'Seattle-Tacoma International Airport' }, confirmation: 'QH7L2M' },
  inn: { kind: 'lodging', title: 'Cypress Lantern Inn', start: on26('26T15:00'), end: on26('28T11:00'), place: INN },
  car: { kind: 'car', title: 'Rental', start: on26('26T12:00'), end: on26('28T12:00'), place: { name: 'Airport desk' } },
  table: { kind: 'restaurant', title: 'Dinner at Harbor Grill', start: on26('26T19:00'), place: { name: 'Harbor Grill' } },
  train: { kind: 'rail', title: 'Coast Line 11', start: on26('26T10:00'), end: on26('26T12:00') },
  ferry: { kind: 'ferry', title: 'Bay ferry', start: on26('26T14:00') },
  cab: { kind: 'car', title: 'Cab to the pier', start: on26('26T06:00') },
  room: { kind: 'lodging', title: 'Room with no check-out', start: on26('26T15:00') },
  undated: { kind: 'flight', title: 'AN 9' },
};

test("standing: what stands for a cancelled booking goes with it, and what is another kind of thing or at another time stays", () => {
  const all = new Map(Object.entries(CANCELLED).map(([k, b]) => [`/bookings/${k}.json`, { id: k, status: 'cancelled', unsure: [], ...b }]));
  const live = new Map([['/bookings/mine.json', { ...all.get('/bookings/an124.json'), status: 'confirmed' }], ...all]);
  const on = (/** @type {string} */ k) => ({ booking: `/trip/bookings/${k}.json` });
  /** What the traveller has, the item, and whether it stays. @type {[string, any, boolean][]} */
  const cases = [
    ['the flight itself', { kind: 'flight', start: on26('26T09:05'), place: SEA_TAC, ...on('an124') }, false],
    ['the flight with no kind of its own', { start: on26('26T09:05'), ...on('an124') }, false],
    ['the same moment in another zone', { kind: 'flight', start: { at: '2026-11-26T12:05:00-05:00', tz: NY }, ...on('an124') }, false],
    ['the flight, its link taken off by a model', { kind: 'flight', start: on26('26T09:05') }, false],
    ['the flight, its link to a booking since renamed', { kind: 'flight', start: on26('26T09:05'), ...on('gone') }, false],
    ['the flight with no time', { kind: 'flight', ...on('an124') }, false],
    ['the flight with a time its booking lacks: none to tell it by, so it stays and her result names it', { kind: 'flight', start: on26('26T09:05'), ...on('undated') }, true],
    ['the train itself', { kind: 'rail', start: on26('26T10:00'), ...on('train') }, false],
    ['a replacement bus at its minute, over its item', { kind: 'bus', title: 'Replacement bus', start: on26('26T10:00'), ...on('train') }, true],
    ["a coach with no link at a cancelled ferry's minute", { kind: 'coach', title: 'Coach in its place', start: on26('26T14:00') }, true],
    ['the ferry itself, its link taken off', { kind: 'ferry', start: on26('26T14:00') }, false],
    ['the cancelled taxi itself, which had no end', { kind: 'car', start: on26('26T06:00'), ...on('cab') }, false],
    ['a later taxi over it', { kind: 'car', start: on26('26T14:00'), ...on('cab') }, true],
    ['the check-in of a stay with no check-out', { kind: 'lodging', start: on26('26T15:00'), ...on('room') }, false],
    ['a later night over it', { kind: 'lodging', start: on26('27T15:00'), ...on('room') }, true],
    ['a bag drop before it', { kind: 'other', start: on26('26T08:05'), place: SEA_TAC, ...on('an124') }, false],
    ['a new flight that day, over the old item', { kind: 'flight', start: on26('26T18:40'), ...on('an124') }, true],
    ['an earlier flight, over the old item', { kind: 'flight', start: on26('26T06:40'), ...on('an124') }, true],
    ['the hotel booked with the flight', { kind: 'lodging', start: on26('26T15:00'), ...on('an124') }, true],
    ['the night before at the airport, booked with the flight', { kind: 'lodging', start: on26('25T20:00'), ...on('an124') }, true],
    ['dinner where it lands', { kind: 'meal', start: on26('26T19:00'), ...on('an124') }, true],
    ["a friend's flight at that minute, on a booking that stands", { kind: 'flight', start: on26('26T09:05'), ...on('mine') }, true],
    ['another flight, not booked', { kind: 'flight', start: on26('26T13:00') }, true],
    ['a stop at that minute, not booked', { title: 'Coffee', start: on26('26T09:05') }, true],
    ['the check-in', { kind: 'lodging', start: on26('26T15:00'), place: INN, ...on('inn') }, false],
    ['the check-in later that day', { kind: 'lodging', start: on26('26T21:30'), ...on('inn') }, false],
    ['the check-out', { kind: 'lodging', start: on26('28T11:00'), place: INN, ...on('inn') }, false],
    ['another inn at the same hour, over the old item: its line names it', { kind: 'lodging', start: on26('26T15:00'), place: { name: 'Gull Inn' }, ...on('inn') }, false],
    ['the same inn from the day it ended', { kind: 'lodging', start: on26('28T15:00'), place: INN, ...on('inn') }, true],
    ["the car's return", { kind: 'car', start: on26('28T12:00'), ...on('car') }, false],
    ['the dinner, its place in other letters', { kind: 'meal', start: on26('26T19:00'), place: { name: 'harbor  grill' }, ...on('table') }, false],
    ['dinner at another place at the same hour, over the old item: its line names it', { kind: 'meal', start: on26('26T19:00'), place: { name: 'Blue Door' }, ...on('table') }, false],
    ["a picnic at the cancelled dinner's hour", { title: 'Picnic on the beach', start: on26('26T19:00'), ...on('table') }, false],
    ['a later table there, over the old item', { kind: 'meal', start: on26('26T20:30'), place: { name: 'Harbor Grill' }, ...on('table') }, true],
    ['an earlier table there, over the old item', { kind: 'meal', start: on26('26T17:30'), place: { name: 'Harbor Grill' }, ...on('table') }, true],
    ['another inn, not booked, checked in at the same hour', { title: 'Gull Inn', kind: 'lodging', start: on26('26T15:00') }, true],
  ];
  for (const [what, item, stays] of cases) assert.equal(standing([{ item }], live, { fallbackTz: LA }).length === 1, stays, what);
  // One booking for the way out and the way back: whichever is off annai can't tell, so neither goes, its link taken off or not. A bag drop still does.
  const out = { item: { title: 'AN 124 out', kind: 'flight', start: on26('26T09:05'), ...on('an124') } };
  const back = { item: { title: 'AN 125 back', kind: 'flight', start: on26('28T17:20'), ...on('an124') } };
  const bags = { item: { title: 'Bag drop', start: on26('26T08:05'), ...on('an124') } };
  assert.deepEqual(standing([out, back, bags], live, { fallbackTz: LA }), [out, back]);
  const loose = { item: { title: 'AN 124 out', kind: 'flight', start: on26('26T09:05') } };
  assert.deepEqual(standing([loose, back], live, { fallbackTz: LA }), [loose, back]);
  // A taxi after the flight with no kind of its own is no second ride, nor is a friend's later flight: the cancelled one goes.
  const taxi = { item: { title: 'Taxi to the inn', start: on26('26T11:40'), ...on('an124') } };
  const friend = { item: { kind: 'flight', start: on26('28T17:20'), ...on('mine') } };
  assert.deepEqual(standing([out, taxi, friend], live, { fallbackTz: LA }), [taxi, friend]);
  // Nothing cancelled: every item, odd ones too, as given.
  assert.deepEqual(standing(items, new Map(bookings.map((b) => [b.path, b.booking])), { fallbackTz: NY }), items);
});

test("a cancelled booking and each plan item that goes with it is a quiet line on its day: no Arrive, no nights, no number, no leg, no time to be next; with no time it is under Not on a day", () => {
  const rowsOf = (/** @type {any[]} */ plan, /** @type {string[]} */ which) => planRows(plan, which.map((k) => ({ path: `/bookings/${k}.json`, booking: { id: k, status: 'cancelled', ...CANCELLED[k] } })), { fallbackTz: LA });
  const fly = { path: '/plan/fly.json', item: { id: 'fly', title: 'Fly to Monterey', kind: 'flight', fixed: true, start: on26('26T09:05'), place: SEA_TAC, booking: '/trip/bookings/an124.json' } };
  const linked = (/** @type {string} */ id, /** @type {string} */ title, /** @type {string} */ at, /** @type {string} */ to) => ({ path: `/plan/${id}.json`, item: { id, title, start: on26(at), booking: `/trip/bookings/${to}.json` } });
  const bags = linked('bags', 'Bag drop', '26T08:05', 'an124');
  const picnic = linked('picnic', 'Picnic on the beach', '26T19:00', 'table');
  const leave = linked('leave', 'Leave the inn', '28T11:00', 'inn');
  const walk = { path: '/plan/walk.json', item: { id: 'walk', title: 'Walk', fixed: false, piece: 'Look up.', start: on26('26T17:00'), place: { ...INN, name: 'Pier' } } };
  const drawn = rowsOf([fly, bags, picnic, leave, walk], ['an124', 'inn', 'car', 'table', 'undated']);
  const { days, untimed, notOnDay } = planDays(drawn, { start: '2026-11-26', end: '2026-11-28' });
  const names = (/** @type {any[]} */ rs) => rs.map((r) => rowName(r));
  // A booking's own line stands only where no item's line is at its start: the flight's and the table's are their items'.
  assert.deepEqual(days.map((d) => [d.key, names(d.rows)]), [
    ['2026-11-26', ['Cancelled · Bag drop', 'Cancelled · Cypress Lantern Inn', 'Cancelled · Fly to Monterey', 'Cancelled · Picnic on the beach', 'Cancelled · Rental', 'Walk']], ['2026-11-27', []], ['2026-11-28', ['Cancelled · Leave the inn']]]);
  assert.deepEqual([names(untimed), names(notOnDay)], [[], ['Cancelled · AN 9']]);
  // A line opens the booking it links, where its code is, and marks nothing to check (no `unsure` here: an old booking, which would mark every part).
  const lines = drawn.filter((r) => r.from === 'line');
  const opened = (/** @type {string} */ name) => detailsHref('t', /** @type {any} */ (lines.find((r) => rowName(r) === `Cancelled · ${name}`)));
  assert.deepEqual(['Fly to Monterey', 'Picnic on the beach', 'Leave the inn', 'Cypress Lantern Inn'].map(opened), ['an124', 'table', 'inn', 'inn'].map((b) => `#/trip/t/booking?path=%2Fbookings%2F${b}.json`));
  assert.deepEqual(lines.flatMap((r) => r.checkFields), []);
  // An item with no link opens itself, and the booking keeps its own line, which has the code.
  const loose = { path: '/plan/loose.json', item: { id: 'loose', title: 'The flight', kind: 'flight', start: on26('26T09:05') } };
  assert.deepEqual(rowsOf([loose], ['an124']).map((r) => [rowName(r), detailsHref('t', r)]), [['Cancelled · The flight', '#/trip/t/item?path=%2Fplan%2Floose.json'], ['Cancelled · AN 124', '#/trip/t/booking?path=%2Fbookings%2Fan124.json']]);
  assert.deepEqual([...stopNumbers(drawn).keys()].map((r) => r.item.title), ['Walk']);
  assert.deepEqual(upcoming(drawn, Date.parse('2026-11-26T08:00:00-08:00')).map((r) => r.item.title), ['Walk']);
  // What was written over the old item is its own: it keeps its end, overnight its Arrive too, and a tap opens it, not the cancelled booking.
  const on = (/** @type {string} */ to) => rowsOf([{ path: '/plan/new.json', item: { ...fly.item, id: 'new', title: 'AN 130', start: on26('26T18:40'), end: on26(to) } }], ['an124']).filter((r) => r.from !== 'line');
  assert.deepEqual(on('26T20:55').map((r) => [rowName(r), r.time, r.end, detailsHref('t', r)]), [['AN 130', '18:40', '20:55', '#/trip/t/item?path=%2Fplan%2Fnew.json']]);
  assert.deepEqual(on('27T06:10').map((r) => [rowName(r), r.time, r.day]), [['AN 130', '18:40', '2026-11-26'], ['Arrive · AN 130', '06:10', '2026-11-27']]);
});

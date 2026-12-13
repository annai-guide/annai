import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, makeSchemaFor } from '../../src/core/schema.js';

const S = {
  type: 'object',
  required: ['id', 'title'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', minLength: 1 },
    title: { type: 'string', maxLength: 5 },
    kind: { enum: ['flight', 'lodging'] },
    n: { type: 'integer', minimum: 0, maximum: 3 },
    day: { type: 'string', format: 'date' },
    at: { type: 'string', format: 'date-time' },
    tags: { type: 'array', items: { type: 'string', pattern: '^[a-z]+$' }, maxItems: 2 },
  },
};

test('valid value has no errors', () => {
  assert.deepEqual(validate(S, { id: 'x', title: 'Hi', kind: 'flight', n: 2, day: '2026-11-26', at: '2026-11-26T14:05:00-08:00', tags: ['a'] }), []);
});

test('reports type, required, enum, range and unknown keys with paths', () => {
  const errors = validate(S, { id: 1, kind: 'boat', n: 1.5, extra: true });
  assert.deepEqual(errors, [
    '$.title: is required',
    '$.id: expected string, got integer',
    '$.kind: must be one of "flight", "lodging"',
    '$.n: expected integer, got number',
    '$.extra: is not allowed',
  ]);
});

test('string length counts characters, not UTF-16 units', () => {
  assert.deepEqual(validate(S, { id: 'x', title: '🦊🦊🦊🦊🦊' }), []);
  assert.equal(validate(S, { id: 'x', title: '🦊🦊🦊🦊🦊🦊' }).length, 1);
});

test('dates must exist and date-times need an offset', () => {
  assert.equal(validate(S, { id: 'x', title: 'a', day: '2026-02-30' })[0], '$.day: must be a date like 2026-11-26');
  assert.equal(validate(S, { id: 'x', title: 'a', at: '2026-11-26T14:05:00' })[0], '$.at: must be a date-time like 2026-11-26T14:05:00-08:00');
  assert.deepEqual(validate(S, { id: 'x', title: 'a', at: '2026-11-26T22:05:00Z' }), []);
});

test("an object's type refusal names the keys its schema requires, with the form of a date key, and quotes no value; any other type refusal reads as before", () => {
  const shaped = {
    type: 'object',
    properties: {
      two: { type: 'object', required: ['text', 'checked'], properties: { text: { type: 'string' }, checked: { type: 'string', format: 'date' } } },
      three: { type: 'object', required: ['id', 'when', 'tz'], properties: { id: { type: 'string' }, when: { type: 'string', format: 'date-time' }, tz: { type: 'string' } } },
      one: { type: 'object', required: ['name'] }, // a required key the schema doesn't declare, or gives no format: just its name
      odd: { type: 'object', required: ['constructor', 'toString'], properties: { toString: { type: 'string', format: 'toString' } } },
      free: { type: 'object', properties: { h: { type: 'integer' } }, examples: [{ h: 9 }] }, // no required keys: as before, and an example is never quoted
      none: { type: 'object', required: [] },
      either: { type: ['object', 'null'], required: ['a'] }, // not the one type object: as before
      n: { type: 'integer', examples: [3] },
    },
  };
  assert.deepEqual(validate(shaped, { two: 'x', three: 1, one: [], odd: null, free: 'nine', none: 'x', either: 'x', n: 'one' }), [
    '$.two: expected object with text and checked (a date like 2026-11-26), got string',
    '$.three: expected object with id, when (a date-time like 2026-11-26T14:05:00-08:00) and tz, got integer',
    '$.one: expected object with name, got array',
    '$.odd: expected object with constructor and toString, got null',
    '$.free: expected object, got string',
    '$.none: expected object, got string',
    '$.either: expected object or null, got string',
    '$.n: expected integer, got string',
  ]);
  // Only a refusal of the type: an object of the right type is checked as before, by its own keys.
  assert.deepEqual(validate(shaped, { two: { text: 'x' }, free: { h: 'late' } }), ['$.two.checked: is required', '$.free.h: expected integer, got string']);
  // The top of a record too, as a file's refusal reads it.
  assert.deepEqual(validate(S, 'x'), ['$: expected object with id and title, got string']);
});

test("the trip screen reads a trip's refusal for a date by its words: a trip.json refusal of a type, which names no date key, is not \"Use real dates\" (explainTrip)", async () => {
  const { TRIP_SCHEMA } = await import('../../src/plugins/core-schemas/schemas.js');
  const { explainTrip } = await import('../../src/ui/screens/trips.js');
  const { ValidationError } = await import('../../src/core/workspace.js');
  const said = (/** @type {any} */ trip) => explainTrip(new ValidationError('/trip.json', validate(TRIP_SCHEMA, trip)));
  assert.equal(said('x'), '$: expected object with id and title, got string');
  assert.equal(said({ id: 'a', title: 'T', party: ['Sam'] }), '$.party[0]: expected object with name, got string');
  // A date refused is still read as one.
  assert.equal(said({ id: 'a', title: 'T', start: '2027-02-31' }), 'Use real dates for the start and end.');
});

test('array items and limits', () => {
  assert.deepEqual(validate(S, { id: 'x', title: 'a', tags: ['ok', 'Bad', 'c'] }), [
    '$.tags: must have at most 2 items',
    '$.tags[1]: does not match ^[a-z]+$',
  ]);
});

test('makeSchemaFor picks the last matching registration for the scope kind', () => {
  const first = { type: 'object' };
  const second = { type: 'object', required: ['x'] };
  const registry = { list: () => [
    { scope: 'trip', pattern: '/plan/*.json', schema: first },
    { scope: 'trip', pattern: '/plan/*.json', schema: second },
    { scope: 'me', pattern: '/plan/*.json', schema: first },
  ] };
  const schemaFor = makeSchemaFor(registry, (scope) => (scope.startsWith('trip-') ? 'trip' : 'me'));
  assert.equal(schemaFor('trip-1', '/plan/a.json'), second);
  assert.equal(schemaFor('trip-1', '/notes/a.json'), null);
  assert.equal(schemaFor('me', '/plan/a.json'), first);
});

test('inherited names like "constructor" are not mistaken for declared or present properties', () => {
  const strict = { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string' } } };
  assert.deepEqual(validate(strict, { id: 'x', constructor: 'sneaky' }), ['$.constructor: is not allowed']);
  assert.deepEqual(validate(strict, JSON.parse('{"id": "x", "__proto__": 1}')), ['$.__proto__: is not allowed']);
  assert.deepEqual(validate({ type: 'object', required: ['toString'] }, {}), ['$.toString: is required']);
});


test("a plan item's piece (plan ahead) is a string with something in it: one of only spaces is refused like any bad field, and a null patch takes it off", async () => {
  const { PLAN_ITEM_SCHEMA } = await import('../../src/plugins/core-schemas/schemas.js');
  const item = { id: 'kestrel', title: 'Kestrel Bridge', kind: 'spot', fixed: false };
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...item, piece: 'Coming up is Kestrel Bridge.' }), []);
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...item, piece: ' \n ' }), ['$.piece: does not match \\S']);
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...item, piece: 3 }), ['$.piece: expected string, got integer']);
  // Every write and patch of a plan item is checked against it, as the app checks them (the core schemas as a plugin).
  const { liveKit } = await import('./live-kit.js');
  const { ws, trip, live } = await liveKit({ live: false });
  live.dispose();
  await ws.write(trip, '/plan/kestrel.json', { ...item, piece: 'Look left.' }, { author: 'shiori' });
  await assert.rejects(ws.patch(trip, '/plan/kestrel.json', { piece: '   ' }, { author: 'shiori' }), /piece/);
  await ws.patch(trip, '/plan/kestrel.json', { piece: null }, { author: 'shiori' });
  assert.deepEqual(await ws.readJSON(trip, '/plan/kestrel.json'), item);
});

test("a plan item's why, hours and other places (plan ahead, part 3, §2.4): why has something in it; hours needs its text and the day it was checked, a real date; each other place is an object with a title and a place, its fields checked as the item's own; fields annai doesn't know are kept", async () => {
  const { PLAN_ITEM_SCHEMA } = await import('../../src/plugins/core-schemas/schemas.js');
  const lunch = { id: 'lunch', title: 'Lunch at Cliffside Diner', kind: 'meal', fixed: false, place: { name: 'Cliffside Diner', lat: 12.3456, lng: 98.7654 } };
  const harbour = { title: 'Lunch at Harbour Grill', place: { name: 'Harbour Grill', lat: 12.3511, lng: 98.7702 } };
  const ok = (/** @type {any} */ v) => assert.deepEqual(validate(PLAN_ITEM_SCHEMA, v), []);
  ok({ ...lunch, why: 'Chowder on the cliff edge.', hours: { text: '11:30–15:00, closed Wednesdays', checked: '2027-04-01' } });
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, why: '  ' }), ['$.why: does not match \\S']);
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, hours: { text: '11:30–15:00' } }), ['$.hours.checked: is required']);
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, hours: { checked: '2027-04-01' } }), ['$.hours.text: is required']);
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, hours: { text: '11:30–15:00', checked: '2027-02-31' } }), ['$.hours.checked: must be a date like 2026-11-26']);
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, hours: { text: '11:30–15:00', checked: '2027-04-01T09:00:00Z' } }), ['$.hours.checked: must be a date like 2026-11-26']);
  // Hours as a string: the refusal names the keys hours takes and the form of its date, from the schema, so one try can fix it (the look of
  // 2026-12-12: the type alone took up to three refusals, keys and then the date, before a patch passed); it quotes no hours record to copy.
  const keys = 'expected object with text and checked (a date like 2026-11-26), got string';
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, hours: '11:30–15:00' }), [`$.hours: ${keys}`]);
  // A time as a string, the same: its keys and the form of its date-time.
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, start: '2027-04-01T12:00:00+09:00' }), ['$.start: expected object with at (a date-time like 2026-11-26T14:05:00-08:00) and tz, got string']);
  // Other places.
  ok({ ...lunch, alternatives: [] });
  ok({ ...lunch, alternatives: [{ ...harbour, why: 'Fish soup.', hours: { text: 'Every day', checked: '2027-04-01' }, piece: 'It sits on the old pier.', notes: 'Cash only.' }] });
  // An other place's hours as a string (the look's case) names the same keys; an other place as a string names its own (a list that is no
  // object reads as before).
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, alternatives: [{ ...harbour, hours: 'Mon–Sat 17:00–22:00' }] }), [`$.alternatives[0].hours: ${keys}`]);
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, alternatives: { ...harbour } }), ['$.alternatives: expected array, got object']);
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, alternatives: ['Harbour Grill'] }), ['$.alternatives[0]: expected object with title and place, got string']);
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, alternatives: [{ title: 'Lunch at Harbour Grill' }, { place: harbour.place }] }), ['$.alternatives[0].place: is required', '$.alternatives[1].title: is required']);
  // An other place's fields are checked as the item's are (one list: PLACE_FIELDS), and fields annai doesn't know are kept, on it and on the item.
  assert.deepEqual(validate(PLAN_ITEM_SCHEMA, { ...lunch, alternatives: [{ ...harbour, piece: ' ', place: { name: '' }, hours: { text: 'x', checked: 'Friday' } }] }), [
    '$.alternatives[0].place.name: must be at least 1 characters', '$.alternatives[0].piece: does not match \\S', '$.alternatives[0].hours.checked: must be a date like 2026-11-26',
  ]);
  ok({ ...lunch, rating: 4, alternatives: [{ ...harbour, distance: 2, kind: 'meal' }] });
  // Every write and patch of a plan item is checked against it: a bad one is refused, nothing written.
  const { liveKit } = await import('./live-kit.js');
  const { ws, trip, live } = await liveKit({ live: false });
  live.dispose();
  await ws.write(trip, '/plan/lunch.json', lunch, { author: 'shiori' });
  await assert.rejects(ws.patch(trip, '/plan/lunch.json', { hours: { text: '11:30', checked: 'Thursday' } }, { author: 'shiori' }), /hours\.checked/);
  await assert.rejects(ws.patch(trip, '/plan/lunch.json', { alternatives: [{ title: 'Lunch at Harbour Grill' }] }, { author: 'shiori' }), /alternatives\[0\]\.place/);
  assert.deepEqual(await ws.readJSON(trip, '/plan/lunch.json'), lunch);
  // Kept, not only accepted: a field annai doesn't know comes back as written, on the item and on an other place.
  const open = { ...lunch, id: 'open', rating: 4, alternatives: [{ ...harbour, distance: 2 }] };
  await ws.write(trip, '/plan/open.json', open, { author: 'shiori' });
  assert.deepEqual(await ws.readJSON(trip, '/plan/open.json'), open);
});

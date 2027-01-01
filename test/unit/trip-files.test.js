import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileRows, fileDetails, deletionOf, tripPhotos, tripPlan } from '../../src/core/trip-files.js';
import { liveKit } from './live-kit.js';

/** A file entry in a trip. @param {string} path @param {string} type */
const f = (path, type) => ({ scope: 'trip-1', path, hash: path, size: 1, type, author: 'user', created: 1, modified: 1 });
const files = [
  f('/files/flight.pdf', 'application/pdf'), f('/files/hotel.png', 'image/png'), f('/files/new.pdf', 'application/pdf'), f('/files/trip.ics', 'text/calendar'),
  f('/files/pasted-2026-10-28-0310.txt', 'text/plain'), f('/files/view.jpg', 'image/jpeg'), f('/notes/day1.md', 'text/markdown'), f('/files/scans/old.pdf', 'application/pdf'),
];
const bookings = [
  { path: '/bookings/flight.json', booking: { kind: 'flight', title: 'ANNAI AIR AN 123', source: '/trip/files/flight.pdf' } },
  { path: '/bookings/stay.json', booking: { kind: 'lodging', title: 'Hotel Aurora Test', source: '/files/hotel.png' } },
];
const items = [{ path: '/plan/ics-a-1.json', item: { title: 'Dinner' }, source: '/files/trip.ics' }, { path: '/plan/own.json', item: { title: 'Walk' } }];

test('fileRows: a PDF became a flight, a screenshot a stay, a calendar plan items; a plain photo is left out; a new file waits to be read', () => {
  const rows = fileRows({ files, bookings, items, names: { '/files/flight.pdf': 'ANNAI AIR flight · Nov 20' }, toRead: ['/files/new.pdf'], fallbackTz: 'America/Anchorage' });
  assert.deepEqual(rows.map((r) => [r.name, r.became.map((b) => b.kind)]), [
    ['ANNAI AIR flight · Nov 20', ['booking']], ['Hotel Aurora Test', ['booking']], ['new.pdf', ['waiting']], ['pasted-2026-10-28-0310.txt', ['nothing']], ['trip.ics', ['plan']]]);
  assert.equal(rows.some((r) => r.real === 'view.jpg'), false);
  assert.deepEqual(rows[0], { path: '/files/flight.pdf', name: 'ANNAI AIR flight · Nov 20', titled: false, real: 'flight.pdf', type: 'application/pdf', became: [{ kind: 'booking', bookingKind: 'flight', path: '/bookings/flight.json', title: 'ANNAI AIR AN 123', at: null, day: null }] });
  assert.deepEqual(rows[4].became, [{ kind: 'plan', path: '/plan/ics-a-1.json', title: 'Dinner', at: null, day: null }]);
});

test('fileRows: one file that became two bookings (outbound and return) lists both', () => {
  const both = [...bookings, { path: '/bookings/return.json', booking: { kind: 'flight', title: 'ANNAI AIR AN 124', source: '/files/flight.pdf' } }];
  const [row] = fileRows({ files: [files[0]], bookings: both, items: [], names: {}, toRead: [], fallbackTz: 'America/Anchorage' });
  assert.deepEqual(row.became.map((b) => b.kind === 'booking' && b.title), ['ANNAI AIR AN 123', 'ANNAI AIR AN 124']);
  // A photo waiting to be read is listed; odd records are no booking.
  const odd = fileRows({ files: [files[5]], bookings: [{ path: '/bookings/x.json', booking: /** @type {any} */ ('text') }], items: [], names: {}, toRead: ['/files/view.jpg'], fallbackTz: 'America/Anchorage' });
  assert.deepEqual(odd.map((r) => [r.real, r.became]), [['view.jpg', [{ kind: 'waiting' }]]]);
});

const AK = 'America/Anchorage';
const out = { kind: 'flight', title: 'ANNAI AIR AN 123', source: '/files/flight.pdf', start: { at: '2026-11-20T11:20:00-08:00', tz: 'America/Los_Angeles' } };
const back = { kind: 'flight', title: 'ANNAI AIR AN 124', source: '/trip/files/flight.pdf', start: { at: '2026-11-27T13:00:00-09:00', tz: AK } };
const two = { files, names: {}, toRead: ['/files/new.pdf'], fallbackTz: AK,
  bookings: [{ path: '/bookings/back.json', booking: back }, { path: '/bookings/out.json', booking: out },
    { path: '/bookings/stay.json', booking: { kind: 'lodging', title: 'Hotel Aurora Test', source: '/files/hotel.png', start: { at: '2026-11-20T15:00:00-09:00', tz: AK } } },
    { path: '/bookings/said.json', booking: { kind: 'restaurant', title: 'Testville Grill', source: '/talk', start: { at: '2026-11-22T19:00:00-09:00', tz: AK } } }],
  items: [{ path: '/plan/fly-home.json', item: { title: 'Fly home', booking: '/trip/bookings/back.json' } },
    { path: '/plan/grill.json', item: { title: 'Dinner at the grill', booking: '/bookings/said.json' } },
    { path: '/plan/ics-a-1.json', item: { title: 'Aurora walk', start: { at: '2026-11-22T22:00:00-09:00', tz: AK } }, source: '/files/trip.ics' }] };

test('fileRows: a file with two flights is one row, its bookings in time order with their days; rows by the first day of what they became (a calendar by its items), then name; no day last', () => {
  const rows = fileRows(two);
  assert.deepEqual(rows.map((r) => r.real), ['flight.pdf', 'hotel.png', 'trip.ics', 'new.pdf', 'pasted-2026-10-28-0310.txt']);
  assert.equal(rows[0].name, 'ANNAI AIR AN 123 · ANNAI AIR AN 124'); // two bookings: both titles name the file (a confirmation of a return trip read "IMG_3021.PNG")
  assert.deepEqual(rows[0].became.map((b) => b.kind === 'booking' && [b.path, b.day]), [['/bookings/out.json', '2026-11-20'], ['/bookings/back.json', '2026-11-27']]);
  assert.equal(rows[1].name, 'Hotel Aurora Test');
});

test("a file with several bookings and no short name of Shiori's is named by their titles, in time order, each once, several no longer than her names may be and one whole; a calendar, and one with no titles, by its own", () => {
  const start = (/** @type {number} */ day) => ({ at: `2026-11-${day}T10:00:00-09:00`, tz: AK });
  /** The row of a file that became these bookings, and its name. */
  const row = (/** @type {any[]} */ made, o = {}) => fileDetails({ files, items: [], names: {}, toRead: [], fallbackTz: AK, bookings: made.map((b, i) => ({ path: `/bookings/b${i}.json`, booking: { source: '/files/trip.ics', ...b } })), ...o }, '/files/trip.ics')?.file;
  const named = (/** @type {any[]} */ made, o = {}) => row(made, o)?.name;
  const [there, inn, back] = [{ kind: 'flight', title: 'Portland to New York', start: start(20) }, { kind: 'lodging', title: ' Harbor Inn ', start: start(21) }, { kind: 'flight', title: 'New York to Portland', start: start(27) }];
  assert.equal(named([back, there, inn]), 'Portland to New York · Harbor Inn · New York to Portland');
  assert.equal(named([there, { ...back, title: there.title }]), 'Portland to New York');
  assert.equal(named([there, { ...inn, title: '' }, { ...back, title: undefined }]), 'Portland to New York');
  assert.equal(named([{ kind: 'flight' }, { kind: 'flight', title: ' ' }]), 'trip.ics');
  // Hers wins; a calendar whose items are on the plan is itself, whatever she booked from it.
  assert.equal(named([there, back], { names: { '/files/trip.ics': 'Flights' } }), 'Flights');
  assert.equal(named([there, back], { items: two.items }), 'trip.ics');
  // Too long: cut, its end marked, at the 80 characters her own names may have; never within a character.
  const long = named([there, { ...inn, title: `The ${'very '.repeat(12)}long inn` }, back]);
  assert.equal(long, `Portland to New York · The ${'very '.repeat(10)}ve…`);
  assert.equal(long?.length, 80);
  assert.equal(named([{ ...inn, title: `${'a'.repeat(78)}🏨 hotel` }, back]), `${'a'.repeat(78)}…`);
  // One booking's title is whole, however long: its screen heads the block with it (cut, it showed it twice).
  assert.equal(named([{ ...inn, title: `The ${'very '.repeat(20)}long inn` }]), `The ${'very '.repeat(20)}long inn`);
  // titled: its name names every booking whole, so the Delete toast has none left to count.
  const titled = (/** @type {any[]} */ made, o = {}) => row(made, o)?.titled;
  assert.deepEqual([titled([there]), titled([there, inn, back]), titled([{ ...inn, title: `The ${'very '.repeat(20)}long inn` }])], [true, true, true]);
  for (const made of [[there, { ...back, title: there.title }], [there, { ...inn, title: '' }], [there, { ...inn, title: `The ${'very '.repeat(12)}long inn` }, back], [{ kind: 'flight' }]]) assert.equal(titled(made), false);
  assert.equal(titled([there, back], { names: { '/files/trip.ics': 'Flights' } }), false);
});

test('fileDetails: a file with two bookings has two blocks in time order, each with the plan items that stand for it', () => {
  const d = fileDetails(two, '/files/flight.pdf');
  assert.deepEqual(d?.blocks.map((b) => b.path), ['/bookings/out.json', '/bookings/back.json']);
  assert.deepEqual(d?.blocks[1].items.map((p) => p.path), ['/plan/fly-home.json']);
  assert.equal(d?.focus, null);
  assert.deepEqual(fileDetails(two, '/bookings/back.json')?.focus, '/bookings/back.json');
  assert.equal(fileDetails(two, '/bookings/back.json')?.file?.path, '/files/flight.pdf');
});

test('fileDetails: a booking with no file is its block alone; its plan item without notes is listed', () => {
  const d = fileDetails(two, '/bookings/said.json');
  assert.equal(d?.file, null);
  assert.deepEqual(d?.blocks.map((b) => [b.path, b.items.map((p) => p.path)]), [['/bookings/said.json', ['/plan/grill.json']]]);
  // A source under /files/ that isn't there: alone too.
  const gone = fileDetails({ ...two, bookings: [{ path: '/bookings/x.json', booking: { kind: 'car', source: '/files/gone.pdf' } }] }, '/bookings/x.json');
  assert.equal(gone?.file, null);
});

test('fileDetails: a calendar file lists the plan items made from it; a waiting file and a plain photo have rows and no blocks', () => {
  const ics = fileDetails(two, '/trip/files/trip.ics');
  assert.deepEqual([ics?.blocks.length, ics?.made.map((p) => [p.path, p.day])], [0, [['/plan/ics-a-1.json', '2026-11-22']]]);
  assert.deepEqual(fileDetails(two, '/files/new.pdf')?.file?.became, [{ kind: 'waiting' }]);
  assert.deepEqual(fileDetails(two, '/files/view.jpg')?.file?.became, [{ kind: 'photo' }]); // not in Files, still has a screen
  assert.equal(fileDetails(two, '/files/hotel.png')?.blocks.length, 1); // a photo that became a booking
  for (const p of ['/trip.json', '/files/nope.pdf', '/bookings/nope.json', '/notes/day1.md']) assert.equal(fileDetails(two, p), null, p);
});

test('deletionOf: the file, its bookings, and every plan item shown, once each', () => {
  assert.deepEqual(deletionOf(/** @type {any} */ (fileDetails(two, '/files/flight.pdf'))), { file: '/files/flight.pdf', bookings: ['/bookings/out.json', '/bookings/back.json'], items: ['/plan/fly-home.json'] });
  assert.deepEqual(deletionOf(/** @type {any} */ (fileDetails(two, '/bookings/said.json'))), { file: null, bookings: ['/bookings/said.json'], items: ['/plan/grill.json'] });
  assert.deepEqual(deletionOf(/** @type {any} */ (fileDetails(two, '/files/trip.ics'))), { file: '/files/trip.ics', bookings: [], items: ['/plan/ics-a-1.json'] });
});

test('deletionOf, a cancelled booking: with it go only the plan items that are off because of it, linked or its flight with the link gone; what still stands, a new flight on the old item too, stays and reminds', () => {
  const at = (/** @type {string} */ t) => ({ at: `2026-11-20T${t}:00-08:00`, tz: 'America/Los_Angeles' });
  const friend = { ...out, source: '/files/friend.pdf' };
  const item = (/** @type {string} */ id, /** @type {any} */ o) => ({ path: `/plan/${id}.json`, item: { title: id, booking: '/trip/bookings/out.json', ...o } });
  // The hotel booked with it stays, a walk is no part of it, and neither is a friend's seat on the same flight, booked apart.
  const rest = [item('inn', { kind: 'lodging', start: at('15:00') }), item('walk', { start: at('11:20'), booking: undefined }), item('friend', { kind: 'flight', start: at('11:20'), booking: '/trip/bookings/friend.json' })];
  const with_ = (/** @type {any[]} */ items, status = 'cancelled') => ({ ...two, bookings: [{ path: '/bookings/out.json', booking: { ...out, status } }, { path: '/bookings/friend.json', booking: friend }], items: [...items, ...rest] });
  const taken = (/** @type {any} */ t, path = '/bookings/out.json') => deletionOf(/** @type {any} */ (fileDetails(t, path))).items.sort();
  const fly = [item('fly', { kind: 'flight', start: at('11:20') }), item('loose', { kind: 'flight', start: at('11:20'), booking: undefined })];
  for (const path of ['/bookings/out.json', '/files/flight.pdf']) assert.deepEqual(taken(with_(fly), path), ['/plan/fly.json', '/plan/loose.json'], path);
  // The old item rewritten as the new flight: only the bag drop goes with the booking.
  assert.deepEqual(taken(with_([item('fly', { kind: 'flight', start: at('18:40') }), item('bags', { start: at('10:20') })])), ['/plan/bags.json']);
  // A link that leads to no booking of the trip (a mistyped name) is no link: the cancelled flight's item goes too, one at another time stays.
  const stale = (/** @type {string} */ id, /** @type {string} */ start) => item(id, { kind: 'flight', start: at(start), booking: '/trip/bookings/ot.json' });
  assert.deepEqual(taken(with_([stale('lost', '11:20'), stale('later', '18:40')])), ['/plan/lost.json']);
  // Not cancelled, all that links it goes, as before.
  assert.deepEqual(taken(with_(fly, 'unverified')), ['/plan/fly.json', '/plan/inn.json']);
});

test('a date-only start is that day, whatever the zone', () => {
  const t = { ...two, fallbackTz: 'America/Los_Angeles', bookings: [], items: [{ path: '/plan/x.json', item: { title: 'Day trip', start: { at: '2026-11-23' } }, source: '/files/trip.ics' }] };
  assert.deepEqual(fileDetails(t, '/files/trip.ics')?.made.map((p) => p.day), ['2026-11-23']);
});

test("an all-day item sorts by its own day in the trip's zone: west of UTC it comes after the evening before", () => {
  const t = { ...two, bookings: [], items: [
    { path: '/plan/a-day.json', item: { title: 'Day trip', start: { at: '2026-11-23' } }, source: '/files/trip.ics' },
    { path: '/plan/b-eve.json', item: { title: 'Late dinner', start: { at: '2026-11-22T20:00:00-09:00', tz: AK } }, source: '/files/trip.ics' }] };
  assert.deepEqual(fileDetails(t, '/files/trip.ics')?.made.map((p) => p.path), ['/plan/b-eve.json', '/plan/a-day.json']);
});

test("fileRows: a file kept from a mail says what came of its mail, and the mail of its files, never of a sibling; one she hasn't read waits, and photos of one name are no mail's", () => {
  const mail = { ...f('/files/Your booking.eml', 'message/rfc822'), hash: 'm1' };
  const pdf = { ...f('/files/voucher.pdf', 'application/pdf'), source: 'm1' };
  const cal = { ...f('/files/stay.ics', 'text/calendar'), source: 'm1' };
  const other = f('/files/other.pdf', 'application/pdf');
  const t = { files: [mail, pdf, cal, other], bookings: [{ path: '/bookings/stay.json', booking: { kind: 'lodging', title: 'Harbour Row Rooms', source: '/trip/files/voucher.pdf' } }], items: [], names: {}, toRead: [], fallbackTz: 'UTC' };
  const rows = (/** @type {any} */ x) => fileRows(x).map((r) => [r.real, r.name, r.titled, r.became.map((b) => ('title' in b ? b.title : b.kind))]);
  assert.deepEqual(rows(t), [
    ['voucher.pdf', 'Harbour Row Rooms', true, ['Harbour Row Rooms']], ['other.pdf', 'other.pdf', false, ['nothing']],
    ['stay.ics', 'stay.ics', false, ['nothing']], ['Your booking.eml', 'Your booking.eml', false, ['Harbour Row Rooms']]]);
  assert.deepEqual(rows({ ...t, toRead: ['/files/Your booking.eml'] }).at(-1)?.at(-1), ['waiting']);
  // The booking names the mail instead: its files say so too.
  assert.deepEqual(rows({ ...t, bookings: [{ path: '/bookings/stay.json', booking: { kind: 'lodging', title: 'Harbour Row Rooms', source: '/files/Your booking.eml' } }] }).map((r) => [r[0], r[3]]),
    [['Your booking.eml', ['Harbour Row Rooms']], ['other.pdf', ['nothing']], ['stay.ics', ['Harbour Row Rooms']], ['voucher.pdf', ['Harbour Row Rooms']]]);
  assert.deepEqual(rows({ ...t, bookings: [] }).map((r) => r[3]), [['nothing'], ['nothing'], ['nothing'], ['nothing']]);
  const gif = (/** @type {string} */ p) => ({ ...f(p, 'image/gif'), source: 'image.gif' });
  assert.deepEqual(rows({ ...t, files: [gif('/files/a.gif'), gif('/files/b.gif')], bookings: [{ path: '/bookings/a.json', booking: { kind: 'other', title: 'A', source: '/files/a.gif' } }] }).map((r) => [r[0], r[3]]),
    [['a.gif', ['A']], ['b.gif', ['nothing']]]);
});

test("tripPhotos: a picture the user gave that became nothing and came in no mail something was made of, one waiting to be read too; never a server's, a GIF or a note's", () => {
  // Each from a picker that names every photo image.jpg: a name ties no picture to another.
  const image = (/** @type {string} */ name, o = {}) => ({ ...f(`/files/${name}`, 'image/jpeg'), source: 'image.jpg', ...o });
  const mail = (/** @type {string} */ name, /** @type {string} */ hash) => ({ ...f(`/files/${name}`, 'message/rfc822'), hash });
  const t = {
    files: [mail('Your ticket.eml', 'm1'), mail('Your booking.eml', 'm2'), { ...f('/files/voucher.pdf', 'application/pdf'), source: 'm2' }, mail('Holiday.eml', 'm3'),
      image('view.jpg'), image('screenshot.jpg'), image('pass.jpg', { source: 'm1' }), image('beside-the-pdf.jpg', { source: 'm2' }), image('friends.jpg', { source: 'm3' }),
      image('timetable.jpg'), image('new.jpg'), image('map.jpg', { author: 'shiori', source: 'trail: map' }), f('/files/loop.gif', 'image/gif'), f('/notes/map.jpg', 'image/jpeg')],
    bookings: [{ path: '/bookings/ticket.json', booking: { kind: 'rail', title: 'Test Rail 12', source: '/files/Your ticket.eml' } },
      { path: '/bookings/stay.json', booking: { kind: 'lodging', title: 'Harbour Row Rooms', source: '/trip/files/voucher.pdf' } },
      { path: '/bookings/inn.json', booking: { kind: 'lodging', title: 'Test Inn', source: '/trip/files/screenshot.jpg' } }],
    items: [{ path: '/plan/boat.json', item: { title: 'Boat' }, source: '/files/timetable.jpg' }], names: {}, toRead: ['/files/new.jpg'], fallbackTz: 'UTC',
  };
  assert.deepEqual(tripPhotos(t).map((x) => x.path), ['/files/view.jpg', '/files/friends.jpg', '/files/new.jpg']);
});

test("tripPlan lists the files it couldn't read, trip.json among them, and those it read; one that isn't JSON is left out and is no failure (a screen keeps what it shows only for a read that failed)", async () => {
  const k = await liveKit({ plan: { walk: { title: 'Walk', fixed: false } } });
  const list = k.ws.list.bind(k.ws);
  const read = k.ws.readJSON.bind(k.ws);
  let broken = '';
  const ws = /** @type {any} */ ({
    list,
    readJSON: (/** @type {string} */ scope, /** @type {string} */ path) => (path === broken ? Promise.reject(new DOMException('lost', 'UnknownError')) : path === '/plan/walk.json' ? Promise.reject(new SyntaxError('Unexpected token')) : read(scope, path)),
  });
  const odd = await tripPlan(ws, k.trip, 'UTC');
  assert.deepEqual([odd.unread, odd.files.includes('/plan/walk.json'), odd.rows.length], [[], true, 0]);
  broken = '/trip.json';
  assert.deepEqual((await tripPlan(ws, k.trip, 'UTC')).unread, ['/trip.json']);
  k.live.dispose();
});

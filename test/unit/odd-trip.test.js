import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standInPage } from './page-kit.js';
import { liveKit, at, iso, LA, BIXBY } from './live-kit.js';
import { Workspace } from '../../src/core/workspace.js';
import { createTrip, backfillTrips, SYS } from '../../src/core/scopes.js';
import { PackKeeper } from '../../src/core/pack/keeper.js';
import { ZipWriter } from '../../src/core/zip.js';
import { sha256Hex } from '../../src/core/hash.js';
import { utf8 } from '../../src/core/bytes.js';
import { peekArchive, importArchive } from '../../src/core/archive.js';
import { dayIn, instantAt } from '../../src/core/time.js';

// A trip that came in a file can hold anything: a value of another shape, a date no trip has, a text of any length. That trip shows what it can; home, every
// other trip and all their reminders are as they were, and its Details opens, where Remove is.

standInPage();
const { renderTrips } = await import('../../src/ui/screens/trips.js');
const { renderTrip } = await import('../../src/ui/screens/trip.js');
const { renderPlan } = await import('../../src/ui/screens/plan.js');
const { nextLine, renderTalk } = await import('../../src/ui/screens/talk.js');

/** No text can be made of it. */
const NOT_TEXT = { toString: 1, valueOf: 1 };
const LUNCH = { id: 'lunch', title: 'Lunch', kind: 'meal', start: { at: iso('12:00'), tz: LA }, place: { name: 'Bixby', ...BIXBY } };
const WATCH = { id: 'w-1', owner: 'shiori', when: { type: 'time', at: iso('09:30') }, fallback: 'Theirs' };

/**
 * The drive's trip with a reminder of its own at 09:00, and beside it a trip whose files and log entries are stored as given, unchecked, as an import
 * stores them; then annai starts again. play: the odd one was talked in last, so it is the trip in play while both are happening; else the drive's is.
 * @param {{ files?: Record<string, any>, events?: { type: string, data: any }[], dates?: { start?: string, end?: string }, play?: boolean }} odd
 */
async function withOdd({ files = {}, events = [], dates = { start: '2026-11-27', end: '2026-11-28' }, play = false }) {
  /** @type {any[]} */
  const problems = [];
  const k = await liveKit({ problem: (e) => problems.push(e) });
  await k.ws.write(k.trip, '/watches/w-own.json', { id: 'w-own', owner: 'shiori', when: { type: 'time', at: iso('09:00') }, fallback: 'OWN' }, { author: 'shiori' });
  const id = await createTrip(k.ws, { title: 'Kyoto with Mia', ...dates });
  const raw = new Workspace(k.store);
  for (const [path, value] of Object.entries(files)) await raw.write(id, path, value, { author: 'user' });
  for (const e of events) await k.store.tx(['events'], 'readwrite', (t) => t.appendEvent(id, { ts: at('08:00'), actor: 'system', ...e }));
  await k.store.tx(['scopes'], 'readwrite', async (t) => t.putScope({ .../** @type {any} */ (await t.getScope(play ? id : k.trip)), talked: at('08:10') }));
  await backfillTrips(k.ws);
  await k.restart();
  const tripScope = await k.store.tx(['scopes'], 'readonly', (t) => t.getScope(id));
  const pack = new PackKeeper(/** @type {any} */ ({ store: k.store, ws: k.ws, agent: k.agent, version: '1', locale: 'en', connection: () => 'wifi', visible: () => true }));
  const agent = { trip: id, target: id, scope: id, opening: Promise.resolve(), on: () => () => {}, open: async () => {} };
  /** @type {any} */
  const ctx = { ws: k.ws, store: k.store, live: k.live, registry: k.registry, agent, notices: { toast() {}, card() {} }, plugins: null, llm: null, pack, ahead: null, dock: {}, tripScope, moved: false, entry: 'e', go() {}, render() {} };
  const trip = (/** @type {string[]} */ ...rest) => ({ parts: ['trip', id, ...rest], params: {} });
  return {
    k, id, problems, record: tripScope,
    home: async () => (await renderTrips({ ...ctx, agent: k.agent })).querySelectorAll('li').map((/** @type {any} */ li) => li.textContent),
    page: () => renderTrip(ctx, trip()),
    details: async () => (await renderTrip(ctx, trip())).textContent,
    itinerary: async () => (await renderPlan(ctx, trip('plan'))).textContent,
    next: () => nextLine(ctx, id),
    talk: () => renderTalk(ctx, trip('talk')),
  };
}

test("one odd value in a trip that came in leaves home, the other trips' reminders and that trip's Details as they are", async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const [name, odd] of /** @type {[string, Parameters<typeof withOdd>[0]][]} */ ([
    ["a wake's reasons", { events: [{ type: 'msg.user', data: { text: 'Hi' } }, { type: 'wake', data: { id: 'w', reasons: true } }] }],
    ["an item's title", { files: { '/plan/lunch.json': { ...LUNCH, title: NOT_TEXT } } }],
    ["a place's name", { files: { '/plan/lunch.json': { ...LUNCH, place: { ...LUNCH.place, name: NOT_TEXT } } } }],
    ["an untimed item's place's name", { files: { '/plan/lunch.json': { ...LUNCH, start: undefined, place: { ...LUNCH.place, name: NOT_TEXT } } } }],
    ["a booking's kind", { files: { '/files/x.pdf': '%PDF', '/bookings/b.json': { id: 'b', kind: NOT_TEXT, title: 'NH 7', source: '/files/x.pdf' } } }],
    ["a booking's day", { files: { '/files/x.pdf': '%PDF', '/bookings/b.json': { id: 'b', kind: 'flight', title: 'NH 7', source: '/files/x.pdf', start: { at: '2026-13-45', tz: LA } } } }],
    ["a watch's expires", { files: { '/watches/w-1.json': { ...WATCH, expires: NOT_TEXT } } }],
    ["a watch's created", { files: { '/watches/w-1.json': { ...WATCH, created: NOT_TEXT }, '/watches/w-2.json': { ...WATCH, id: 'w-2' } } }],
    ["a firing's watch", { events: [{ type: 'trigger.fired', data: { watch: NOT_TEXT } }] }],
    ["the trip's title", { files: { '/trip.json': { id: 't', title: NOT_TEXT, start: '2026-11-27', end: '2026-11-28' } } }],
  ])) for (const play of [false, true]) {
    const o = await withOdd({ ...odd, play });
    const home = await o.home();
    assert.ok(home.some((/** @type {string} */ x) => x.includes('Big Sur')) && home.some((/** @type {string} */ x) => /Kyoto with Mia.*Nov 27/.test(x)), `${name}: home holds both trips, with their dates: ${home}`);
    assert.match(await o.details(), /Remove/, `${name}: Details opens`);
    assert.ok((await o.k.live.reminders())?.some((r) => r.text === 'OWN'), `${name}: the other trip's reminder stands`);
    await o.k.to(at('09:00') + 1000);
    assert.ok(o.k.agent.wakes.some((w) => JSON.stringify(w).includes('OWN')) || o.k.agent.reminders.some((r) => r.text === 'OWN'), `${name}: and comes`);
    o.k.live.dispose();
  }
});

test("a trip whose plan can't be read still opens its conversation, the way to its Details", async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const odd of [{ ...LUNCH, title: NOT_TEXT }, { ...LUNCH, start: { ...LUNCH.start, tz: NOT_TEXT } }]) {
    const o = await withOdd({ files: { '/plan/lunch.json': odd } });
    const screen = await o.talk();
    assert.ok(screen.querySelectorAll('a').some((/** @type {any} */ a) => a.getAttribute('href') === `#/trip/${encodeURIComponent(o.id)}`));
    o.k.live.dispose();
  }
});

test("a part of Details that can't be made of the trip's files says why under its own heading", async () => {
  for (const [name, files] of /** @type {[string, Record<string, any>][]} */ ([
    ['Files', { '/files/x.pdf': '%PDF', '/bookings/b.json': { id: 'b', kind: NOT_TEXT, title: 'NH 7', source: '/files/x.pdf' } }],
    ['Offline pack', { '/plan/lunch.json': { ...LUNCH, place: { ...LUNCH.place, name: NOT_TEXT } } }],
  ])) {
    const o = await withOdd({ files });
    const part = (await o.page()).querySelectorAll('section').find((/** @type {any} */ s) => s.getAttribute('aria-label') === name);
    assert.equal(part?.querySelector('h2')?.textContent, name);
    assert.match(String(part?.querySelector('.error')?.textContent), /./, name);
    o.k.live.dispose();
  }
});

test('a plan that can\'t be read reminds of nothing and says so, once; a watch that isn\'t one is left out, and the good one beside it stays', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const o = await withOdd({ play: true, files: { '/plan/lunch.json': { ...LUNCH, title: NOT_TEXT }, '/watches/w-1.json': { ...WATCH, expires: 'soon' }, '/watches/w-2.json': { ...WATCH, id: 'w-2', fallback: 'Good' } } });
  const said = await o.k.live.reminders();
  assert.deepEqual(said?.map((r) => r.text).sort(), ['Good', 'OWN']);
  assert.deepEqual(o.problems.map((e) => e.name), ['TypeError']);
  o.k.live.dispose();
});

test("a card that can't be drawn is its trip's name and dates, archived too, and the Trace says so once a start", async () => {
  const o = await withOdd({});
  // Its stamps can't be read: a card that fails, whatever made it.
  const tx = o.k.store.tx.bind(o.k.store);
  o.k.store.tx = (stores, mode, fn) => tx(stores, mode, (t) => fn({ ...t, listEvents: async (scope, q) => {
    if (scope === o.id && q?.types?.includes('trigger.fired')) throw new TypeError('no stamps');
    return t.listEvents(scope, q);
  } }));
  const noted = async () => (await o.k.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS))).map((/** @type {any} */ e) => e.data?.message).filter((/** @type {any} */ m) => m?.startsWith('The card of'));
  for (const archived of [false, true]) {
    if (archived) await o.k.store.tx(['scopes'], 'readwrite', async (t) => t.putScope({ .../** @type {any} */ (await t.getScope(o.id)), status: 'archived' }));
    const card = (await o.home()).find((/** @type {string} */ x) => x.includes('Kyoto with Mia'));
    assert.match(String(card), /^Kyoto with Mia.*Nov 27/, `archived ${archived}`);
    await o.home();
    assert.deepEqual(await noted(), ['The card of "Kyoto with Mia" couldn\'t be drawn: no stamps'], `archived ${archived}`);
  }
  o.k.live.dispose();
});

test("a trip's words of any length: its record's title is at most the 200 characters its format takes, and its card shows no more of a plan item's or of hers", async () => {
  const long = '旅🚗'.repeat(5000);
  const o = await withOdd({ files: { '/trip.json': { id: 't', title: long, start: '2026-11-27', end: '2026-11-28' }, '/plan/lunch.json': { ...LUNCH, title: long } } });
  assert.equal(o.record?.title, '旅🚗'.repeat(100));
  const card = (await o.home()).find((/** @type {string} */ x) => x.includes('Next: '));
  assert.ok(card && card.length < 1000, `${card?.length}`);
  o.k.live.dispose();
  const ahead = await withOdd({ dates: { start: '2026-12-20', end: '2026-12-28' }, events: [{ type: 'out.speak', data: { text: long } }] });
  const later = (await ahead.home()).find((/** @type {string} */ x) => x.includes('Kyoto with Mia'));
  assert.ok(later?.includes('旅🚗旅🚗') && later.length < 1000, `${later?.length}`);
  ahead.k.live.dispose();
});

test("a trip that comes in has a name of at most 200 characters from its first draw, whichever part of its file gave it", async () => {
  const long = 'Kyoto '.repeat(5000);
  for (const [record, title] of [['Kyoto', long], [long, 'Kyoto'], [long, undefined]]) {
    const k = await liveKit();
    const zip = new ZipWriter();
    const body = utf8(JSON.stringify({ id: 't-1', ...(title === undefined ? {} : { title }), start: '2026-11-27', end: '2026-11-28' }));
    const now = at('08:00');
    await zip.add('trips/a/trip.json', body);
    await zip.add('annai-archive.json', utf8(JSON.stringify({
      format: 1, app: '1.0.0', kind: 'trip', created: now, include: {}, encrypted: false, blobs: [], extras: [],
      scopes: [{ dir: 'trips/a', record: { id: 'trip-a', kind: 'trip', title: record, status: 'active', created: now, updated: now, format: 1, tripId: 't-1' } }],
      files: [{ name: 'trips/a/trip.json', scope: 'trip-a', path: '/trip.json', hash: await sha256Hex(body), size: body.length, type: 'application/json', author: 'user', created: now, modified: now }],
    })));
    const { trips: [id] } = await importArchive(k.store, await peekArchive(await zip.finish()), {});
    for (const when of ['as it comes in', 'at the next start']) {
      const rec = /** @type {any} */ (await k.store.tx(['scopes'], 'readonly', (t) => t.getScope(id)));
      assert.ok(rec.title.length <= 200, `${when}: ${rec.title.length}`);
      await backfillTrips(k.ws);
    }
    k.live.dispose();
  }
});

test('a moment is read as a time when its day is a date of four digits; every day written is one', () => {
  for (const good of ['1000-01-02T00:00:00Z', '2026-11-27T12:00:00-08:00', '2026-11-27T12:00', '9999-12-30T23:59:59Z']) assert.ok(Number.isFinite(instantAt(good, LA)), good);
  for (const odd of ['0001-01-01T00:00:00Z', '0000-01-01T00:00:00+09:00', '-000001-01-01T00:00:00Z', '0206-11-27T10:00', '9999-12-31T23:59:59-12:00', '+010000-01-01T00:00:00Z', '+275760-09-13T00:00:00Z', 'soon', 5, null]) assert.ok(Number.isNaN(instantAt(odd, LA)), String(odd));
  assert.deepEqual([Date.UTC(999, 0, 1), Date.UTC(10_000, 0, 1), 8.64e15].map((ms) => dayIn(ms, 'UTC')), ['0999-01-01', '9999-01-01', '9999-09-13']);
});

test('a date no trip has: the Itinerary, the Next line and home open, the item with the others that have no time', async () => {
  for (const when of ['0001-01-01T00:00:00Z', '-000001-01-01T00:00:00Z', '9999-12-31T23:59:59-12:00', '+010000-01-01T00:00:00Z', '+275760-09-13T00:00:00Z']) {
    const o = await withOdd({ files: { '/plan/ferry.json': { ...LUNCH, id: 'ferry', title: 'Ferry', start: { at: when, tz: LA } }, '/bookings/b.json': { id: 'b', kind: 'event', title: 'Concert', start: { at: when, tz: LA } } } });
    const itinerary = await o.itinerary();
    assert.match(itinerary, /Not on a day.*Concert/, when);
    assert.match(itinerary, /No time yet \(1\)/, when);
    assert.equal((await o.next()).hidden, true, when);
    assert.ok((await o.home()).some((/** @type {string} */ x) => x.includes('Kyoto with Mia')), when);
    o.k.live.dispose();
  }
  // The trip's own dates, a year half typed in Details' field: home shows it under that year.
  const typed = await withOdd({ dates: { start: '0999-01-01' } });
  assert.ok((await typed.home()).some((/** @type {string} */ x) => x.includes('January 999')));
  typed.k.live.dispose();
  // A file whose booking's day is on no calendar: Details lists it by the booking's name, with no day.
  const file = await withOdd({ files: { '/files/x.pdf': '%PDF', '/bookings/b.json': { id: 'b', kind: 'flight', title: 'NH 7', source: '/files/x.pdf', start: { at: '2026-13-45', tz: LA } } } });
  assert.match(await file.details(), /NH 7Flight/);
  file.k.live.dispose();
});

test("the Itinerary counts as heard what was heard here, never what a file's maker heard", async () => {
  const PIER = { id: 'pier', title: 'Pier', kind: 'activity', start: { at: iso('07:00'), tz: LA }, end: { at: iso('07:30'), tz: LA }, piece: 'The pier is a century old.' };
  const said = { type: 'reminder', data: { aloud: true, prepared: { path: '/trip/plan/pier.json' }, text: PIER.piece } };
  // Where what came in a file ends: the entry an import of someone else's file writes.
  const mark = { type: 'import', data: { mine: false } };
  for (const [events, missed] of /** @type {const} */ ([[[said, mark], true], [[mark, said], false]])) {
    const o = await withOdd({ files: { '/plan/pier.json': PIER }, events: [...events] });
    const shown = await o.itinerary();
    assert.match(shown, /The pier is a century old/);
    assert.equal(shown.includes('Not heard'), missed, missed ? 'heard by its maker' : 'heard here');
    o.k.live.dispose();
  }
});

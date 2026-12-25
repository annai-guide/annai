import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bringIn } from '../../src/ui/bring-in.js';
import { addFiles } from '../../src/ui/add-files.js';
import { addLeft } from '../../src/ui/screens/import.js';
import { ensureBaseScopes, createTrip, kindOf } from '../../src/core/scopes.js';
import { Chats } from '../../src/core/chats.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace, StorageFullError } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { CORE_SCHEMAS } from '../../src/plugins/core-schemas/schemas.js';
import { MAIL } from '../../src/core/mail.js';
import { gmail, outlook, bookingSite, PDF } from './mail-kit.js';

const ICS = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:dinner@example.com', 'SUMMARY:Thanksgiving dinner', 'DTSTART;TZID=America/New_York:20261126T170000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:museum', 'SUMMARY:Museum day', 'DTSTART;VALUE=DATE:20261127', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');

/** A shared file, as annai's inbox gives it (import.js, inboxFiles). @param {string} name @param {string} type @param {string} body */
const shared = (name, type, body) => ({ key: /** @type {any} */ (`/inbox/${name}`), file: new File([body], name, { type }) });

/**
 * A phone of annai's in memory, as the share screen's add sees it: a dated trip, a model set (so Shiori is woken), the wakes, annai's
 * share inbox (the Cache API, which Node hasn't), and a write of /files/ that fails, as storage full, the first `fails` times.
 * @param {{ fail?: string, fails?: number, listFailsAfter?: number }} [o] fail: the path whose write fails; listFailsAfter: the first read of
 *   /files/ once this many files were written rejects, as a store that fails right after a write
 */
async function phone(o = {}) {
  const store = createMemoryStore();
  const real = new Workspace(store, { schemaFor: makeSchemaFor({ list: (/** @type {string} */ k) => (k === 'schema' ? CORE_SCHEMAS : []) }, kindOf) });
  await ensureBaseScopes(real);
  const trip = await createTrip(real, { title: 'Thanksgiving', start: '2026-11-25', end: '2026-11-29', timezones: ['America/New_York'] });
  let left = o.fails ?? 1;
  let listFails = o.listFailsAfter === undefined ? 0 : 1;
  /** @type {string[]} */ const writes = [];
  const ws = Object.create(real);
  ws.write = (/** @type {string} */ scope, /** @type {string} */ path, /** @type {any} */ c, /** @type {any} */ opts) => {
    if (path === o.fail && left > 0) {
      left--;
      return Promise.reject(new StorageFullError());
    }
    writes.push(`${scope}:${path}`);
    return real.write(scope, path, c, opts);
  };
  ws.writeAcross = (/** @type {any[]} */ changes, /** @type {any} */ x) => {
    if (left > 0 && changes.some((c) => c.path === o.fail)) {
      left--;
      return Promise.reject(new StorageFullError());
    }
    writes.push(...changes.map((c) => `${c.scope}:${c.path}`));
    return real.writeAcross(changes, x);
  };
  ws.list = (/** @type {string} */ scope, /** @type {string} */ prefix) => {
    if (prefix === '/files/' && listFails && writes.filter((w) => w.includes(':/files/')).length >= (o.listFailsAfter ?? 0)) {
      listFails--;
      return Promise.reject(new Error('The store failed after the write.'));
    }
    return real.list(scope, prefix);
  };
  /** @type {any[]} */ const wakes = [];
  /** @type {Set<(e: any) => void>} */ const listeners = new Set();
  const agent = { wake: async (/** @type {any} */ w) => { wakes.push(w); }, on: (/** @type {string} */ _k, /** @type {(e: any) => void} */ fn) => { listeners.add(fn); return () => listeners.delete(fn); } };
  const ctx = { ws, store, agent, llm: { config: async () => ({ roles: { main: { models: ['m'] } } }) } };
  /** @type {Map<string, true>} */ const inbox = new Map();
  /** @type {any} */ (globalThis).caches = { open: async () => ({ delete: async (/** @type {string} */ k) => inbox.delete(k) }) };
  const files = (/** @type {string} */ scope) => real.list(scope, '/files/').then((l) => l.map((/** @type {any} */ f) => f.path));
  return { ctx, real, trip, writes, wakes, inbox, files };
}

test('bringIn: a file that can\'t be kept stops the rest; the calendar kept before it is read, and Shiori is told of what was kept', async () => {
  const { ctx, trip, wakes, files } = await phone({ fail: '/files/one.pdf' });
  const got = await bringIn(ctx, trip, [shared('thanksgiving.ics', 'text/calendar', ICS).file, shared('one.pdf', 'application/pdf', '%PDF one').file, shared('two.pdf', 'application/pdf', '%PDF two').file]);
  assert.ok(got.failed instanceof StorageFullError);
  assert.deepEqual(got.paths, ['/files/thanksgiving.ics']);
  assert.equal(got.planned.length, 2);
  assert.deepEqual(await files(trip), ['/files/thanksgiving.ics']);
  assert.equal(wakes.length, 1);
  assert.deepEqual(wakes[0].files, ['/files/thanksgiving.ics']);
  assert.match(wakes[0].text, /annai made 2 plan items from the calendar/);
});

test('bringIn: with the first file failing nothing was kept, and Shiori is told nothing', async () => {
  const { ctx, trip, wakes, files } = await phone({ fail: '/files/one.pdf' });
  const got = await bringIn(ctx, trip, [shared('one.pdf', 'application/pdf', '%PDF one').file, shared('two.pdf', 'application/pdf', '%PDF two').file]);
  assert.ok(got.failed instanceof StorageFullError);
  assert.deepEqual(got.paths, []);
  assert.deepEqual(wakes, []);
  assert.deepEqual(await files(trip), []);
});

test('addFiles: one that can\'t be kept comes back as failed, with nothing kept after it', async () => {
  const { ctx, trip } = await phone({ fail: '/files/one.pdf' });
  const got = await addFiles(ctx, trip, [shared('one.pdf', 'application/pdf', '%PDF one').file, shared('two.pdf', 'application/pdf', '%PDF two').file]);
  assert.deepEqual(got.paths, []);
  assert.ok(got.failed instanceof StorageFullError);
});

/** The share of the tests, in annai's inbox: a calendar, then two files. @param {Map<string, true>} inbox */
function share(inbox) {
  const items = [shared('thanksgiving.ics', 'text/calendar', ICS), shared('one.pdf', 'application/pdf', '%PDF one'), shared('two.pdf', 'application/pdf', '%PDF two')];
  for (const i of items) inbox.set(i.key, true);
  return items;
}

test('the share screen\'s add again, after one that stopped partway, adds only the rest: one copy of each, the plan written once, each file told once', async () => {
  const { ctx, trip, writes, wakes, inbox, files } = await phone({ fail: '/files/one.pdf' });
  const items = share(inbox);
  const first = await addLeft(ctx, trip, items);
  assert.ok(first.failed instanceof StorageFullError);
  assert.deepEqual(first.kept.map((i) => i.file.name), ['thanksgiving.ics']);
  // What is left, on the screen and in annai's inbox (what the failure card, Back to the share and a reload read).
  assert.deepEqual(items.map((i) => i.file.name), ['one.pdf', 'two.pdf']);
  assert.deepEqual([...inbox.keys()], ['/inbox/one.pdf', '/inbox/two.pdf']);
  const again = await addLeft(ctx, trip, items);
  assert.equal(again.failed, undefined);
  assert.deepEqual(items, []);
  assert.deepEqual([...inbox.keys()], []);
  assert.deepEqual(await files(trip), ['/files/one.pdf', '/files/thanksgiving.ics', '/files/two.pdf']);
  const plan = writes.filter((w) => w.includes(':/plan/'));
  assert.equal(plan.length, 2);
  assert.equal(new Set(plan).size, 2, 'each plan item written once');
  assert.deepEqual(wakes.map((w) => w.files), [['/files/thanksgiving.ics'], ['/files/one.pdf', '/files/two.pdf']]);
});

test('"New conversation" again, after one that stopped partway: the rest goes to the next conversation, and nothing is in both', async () => {
  const { ctx, real, wakes, inbox, files } = await phone({ fail: '/files/one.pdf' });
  const chats = new Chats({ ws: real, agent: /** @type {any} */ (ctx.agent), tz: () => 'America/New_York' });
  await chats.start();
  const items = share(inbox);
  const first = await chats.whenReady();
  assert.ok((await addLeft(ctx, first, items)).failed);
  await chats.idle(); // the kept file spent the draft, which is named after it, and the next is made
  const next = await chats.whenReady();
  assert.notEqual(next, first);
  assert.equal((await addLeft(ctx, next, items)).failed, undefined);
  assert.deepEqual(await files(first), ['/files/thanksgiving.ics']);
  assert.deepEqual(await files(next), ['/files/one.pdf', '/files/two.pdf']);
  assert.deepEqual(wakes.map((w) => [w.scope, w.files]), [[first, ['/files/thanksgiving.ics']], [next, ['/files/one.pdf', '/files/two.pdf']]]);
  assert.deepEqual([...inbox.keys()], []);
});

test('files dropped on annai (none in the inbox): the add again on their screen adds only the rest', async () => {
  const { ctx, trip, inbox, files } = await phone({ fail: '/files/one.pdf' });
  const items = share(inbox).map((i) => ({ ...i, key: null }));
  inbox.clear();
  assert.ok((await addLeft(ctx, trip, items)).failed);
  assert.deepEqual(items.map((i) => i.file.name), ['one.pdf', 'two.pdf']);
  await addLeft(ctx, trip, items);
  assert.deepEqual(await files(trip), ['/files/one.pdf', '/files/thanksgiving.ics', '/files/two.pdf']);
});

test('a read of the folder that fails right after the keep leaves nothing to add twice: the kept files are out of the list and the inbox, and told once', async () => {
  const { ctx, trip, wakes, inbox, files } = await phone({ listFailsAfter: 3 }); // the read after the third file was written
  const items = share(inbox);
  const got = await addLeft(ctx, trip, items);
  assert.equal(got.failed, undefined);
  assert.deepEqual(items, []);
  assert.deepEqual([...inbox.keys()], []);
  assert.deepEqual(await files(trip), ['/files/one.pdf', '/files/thanksgiving.ics', '/files/two.pdf']);
  assert.deepEqual(wakes.map((w) => w.files), [['/files/thanksgiving.ics', '/files/one.pdf', '/files/two.pdf']]);
  assert.match(wakes[0].text, /annai made 2 plan items from the calendar/);
});

/** A saved mail, as a phone hands it on: some name no type for it. @param {string} name @param {Uint8Array} bytes @param {string} [type] */
const mail = (name, bytes, type = '') => ({ key: /** @type {any} */ (`/inbox/${name}`), file: new File([/** @type {BlobPart} */ (bytes)], name, { type }) });

test('a mail shared: its voucher and its calendar are files of their own beside it, from it; the calendar goes on the plan, and Shiori is told of all three', async () => {
  const { ctx, real, trip, wakes, inbox, files } = await phone();
  const items = [mail('Your booking.eml', bookingSite()), shared('one.pdf', 'application/pdf', '%PDF one')];
  for (const i of items) inbox.set(i.key, true);
  const got = await addLeft(ctx, trip, items);
  assert.equal(got.failed, undefined);
  assert.deepEqual(got.kept.map((i) => i.file.name), ['Your booking.eml', 'one.pdf']);
  assert.deepEqual([items, [...inbox.keys()]], [[], []]);
  assert.deepEqual(await files(trip), ['/files/Your booking.eml', '/files/one.pdf', '/files/stay.ics', '/files/voucher-9031447208.pdf']);
  const at = async (/** @type {string} */ p) => /** @type {any} */ (await real.read(trip, p));
  const [m, pdf, cal] = [await at('/files/Your booking.eml'), await at('/files/voucher-9031447208.pdf'), await at('/files/stay.ics')];
  assert.deepEqual([m.entry.type, m.entry.source, m.bytes], [MAIL, undefined, bookingSite()]);
  assert.deepEqual([pdf.entry.type, pdf.entry.source, pdf.entry.author, pdf.bytes], ['application/pdf', '/files/Your booking.eml', 'user', PDF]);
  assert.deepEqual([cal.entry.type, cal.entry.source], ['text/calendar', '/files/Your booking.eml']);
  assert.equal(got.planned.length, 1);
  assert.equal((await real.list(trip, '/plan/'))[0].source, '/files/stay.ics');
  assert.deepEqual(wakes.map((w) => w.files), [['/files/Your booking.eml', '/files/voucher-9031447208.pdf', '/files/stay.ics', '/files/one.pdf']]);
  assert.match(wakes[0].text, /^The user added 4 files to the trip: "\/trip\/files\/Your booking\.eml" \(message\/rfc822\), "\/trip\/files\/voucher-9031447208\.pdf" \(application\/pdf\)/);
});

test('a photo attached to a mail comes in as photos do, from the mail; the logo its page draws does not', async () => {
  const { ctx, real, trip, files } = await phone();
  const got = await bringIn(ctx, trip, [mail('茶.eml', gmail(), 'text/plain').file]);
  assert.deepEqual([got.kept, got.paths], [1, ['/files/茶.eml', '/files/invite.ics', '/files/引換券.png']]);
  assert.deepEqual(await files(trip), ['/files/invite.ics', '/files/引換券.png', '/files/茶.eml']);
  const photo = /** @type {any} */ (await real.read(trip, '/files/引換券.png')).entry;
  assert.deepEqual([photo.type, photo.source, photo.meta.width], ['image/png', '/files/茶.eml', 1]);
});

test('a mail that finds no room for its voucher keeps nothing, and an add again keeps one of each', async () => {
  const { ctx, trip, wakes, inbox, files } = await phone({ fail: '/files/voucher-9031447208.pdf' });
  const items = [mail('Your booking.eml', bookingSite(), MAIL)];
  inbox.set(items[0].key, true);
  const first = await addLeft(ctx, trip, items);
  assert.ok(first.failed instanceof StorageFullError);
  assert.deepEqual([first.kept, items.length, inbox.size, wakes], [[], 1, 1, []]);
  assert.deepEqual(await files(trip), []);
  assert.equal((await addLeft(ctx, trip, items)).failed, undefined);
  assert.deepEqual(await files(trip), ['/files/Your booking.eml', '/files/stay.ics', '/files/voucher-9031447208.pdf']);
  assert.equal(inbox.size, 0);
});

test('the same mail added twice replaces nothing: its attachments take free names, from the mail they came with', async () => {
  const { ctx, real, trip, files } = await phone();
  await addFiles(ctx, trip, [mail('a.eml', bookingSite()).file, mail('a.eml', bookingSite()).file]);
  assert.deepEqual(await files(trip), ['/files/a (2).eml', '/files/a.eml', '/files/stay (2).ics', '/files/stay.ics', '/files/voucher-9031447208 (2).pdf', '/files/voucher-9031447208.pdf']);
  assert.equal(/** @type {any} */ (await real.read(trip, '/files/stay (2).ics')).entry.source, '/files/a (2).eml');
});

test("a mail never takes a name a file still gives as its source: a deleted mail's attachments are not the next one's of that name", async () => {
  const { ctx, real, trip, files } = await phone();
  await addFiles(ctx, trip, [mail('a.eml', bookingSite()).file]);
  await real.delete(trip, '/files/a.eml', { author: 'user' });
  await addFiles(ctx, trip, [mail('a.eml', bookingSite()).file]);
  assert.deepEqual(await files(trip), ['/files/a (2).eml', '/files/stay (2).ics', '/files/stay.ics', '/files/voucher-9031447208 (2).pdf', '/files/voucher-9031447208.pdf']);
});

test('an attachment whose name has no ending is stored by its kind', async () => {
  const { ctx, real, trip } = await phone();
  const pass = new TextEncoder().encode('Subject: Boarding\r\nContent-Type: application/vnd.apple.pkpass; name="Boarding"\r\n\r\nPK');
  await addFiles(ctx, trip, [mail('pass.eml', pass).file]);
  assert.equal(/** @type {any} */ (await real.read(trip, '/files/Boarding')).entry.type, 'application/vnd.apple.pkpass');
});

test('of what is attached, only what Shiori can read is a file: a Word file stays in the mail, the PDF of the mail in it comes', async () => {
  const { ctx, trip } = await phone();
  assert.deepEqual((await bringIn(ctx, trip, [mail('ferry.eml', outlook()).file])).paths, ['/files/ferry.eml', '/files/boarding card.pdf']);
});

test('two tickets of one name in one mail are both kept', async () => {
  const { ctx, real, trip } = await phone();
  const ticket = (/** @type {string} */ who) => `--b\r\nContent-Type: application/pdf; name="ticket.pdf"\r\n\r\n%PDF ${who}\r\n`;
  const both = new TextEncoder().encode(`Subject: Tickets\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n${ticket('Ren')}${ticket('Mika')}--b--\r\n`);
  await addFiles(ctx, trip, [mail('tickets.eml', both).file]);
  assert.deepEqual([await real.readText(trip, '/files/ticket.pdf'), await real.readText(trip, '/files/ticket (2).pdf')], ['%PDF Ren', '%PDF Mika']);
});

test("a mail and its attachments count as the one file shared: when the next one can't be kept, only that one is left to add", async () => {
  const { ctx, trip, inbox, files } = await phone({ fail: '/files/one.pdf' });
  const items = [mail('Your booking.eml', bookingSite()), shared('one.pdf', 'application/pdf', '%PDF one'), shared('two.pdf', 'application/pdf', '%PDF two')];
  for (const i of items) inbox.set(i.key, true);
  assert.ok((await addLeft(ctx, trip, items)).failed instanceof StorageFullError);
  assert.deepEqual([items.map((i) => i.file.name), [...inbox.keys()]], [['one.pdf', 'two.pdf'], ['/inbox/one.pdf', '/inbox/two.pdf']]);
  await addLeft(ctx, trip, items);
  assert.equal((await files(trip)).length, 5);
});

import { shortName, readNames, NAME_MAX } from './names.js';
import { cut } from './web-search.js';
import { isPhotoType } from './photos.js';
import { sortWords } from './intl.js';
import { bookingRef, record, planRows, standing, BOOKING_FILE, PLAN_FILE } from './plan.js';
import { cancelled } from './bookings.js';
import { filesToRead } from './handover.js';
import { validZone, deviceZone, dayIn, instantAt } from './time.js';
import { inTrip, isGivenFile } from './paths.js';
import { isDate } from './schema.js';
import { NotFoundError, notJSON } from './workspace.js';
import { timedOf } from './live/plan-watches.js';

/**
 * A trip's Files (the file-details design): each file the user gave, what Shiori read from it, and the plan items that stand for those,
 * worked out from what is stored, as data the screens make words of. Photos are left out of the list unless a booking came from one or
 * it waits to be read.
 * @typedef {{ at: number | null, day: string | null }} When  at: the instant; day: "YYYY-MM-DD"
 * @typedef {{ kind: 'booking', bookingKind: string, path: string, title: string, at: number | null, day: string | null }
 *   | { kind: 'plan', path: string, title: string, at: number | null, day: string | null } | { kind: 'photo' } | { kind: 'waiting' } | { kind: 'nothing' }} Became
 * @typedef {{ path: string, name: string, titled: boolean, real: string, type: string, became: Became[] }} FileRow  name: Shiori's short name, else its bookings' titles, else real; titled: they name every booking whole
 * @typedef {{ files: import('./types.js').FileEntry[], bookings: { path: string, booking: any }[],
 *   items: { path: string, item: any, source?: string }[], names: Record<string, string>, toRead: string[], fallbackTz: string }} TripFiles
 * @typedef {{ path: string, item: Record<string, any>, at: number | null, day: string | null }} Planned
 * @typedef {{ path: string, booking: Record<string, any>, at: number | null, day: string | null, items: Planned[], off?: string[] }} Block  off: of a cancelled booking, the items that are off with it
 * @typedef {{ file: FileRow | null, blocks: Block[], made: Planned[], focus: string | null }} Details
 */

/** The zone for a time whose own zone annai doesn't know: the trip's first, else this phone's. @param {any} trip trip.json @param {string} phone */
const zoneOf = (trip, phone) => [trip?.timezones?.[0], phone].find(validZone) ?? 'UTC';

/** zoneOf the stored trip. @param {import('./workspace.js').Workspace} ws @param {string} id */
export async function tripZoneOf(ws, id) {
  return zoneOf(await ws.readJSON(id, '/trip.json').catch(() => null), deviceZone());
}

/**
 * A trip's plan as the Itinerary's rows, one reading for Driving, the conversation's Next line, home's card, Kokoro's list and Koe's view:
 * trip.json, the zone for a time whose own zone annai doesn't know, the bookings, the rows and the rides (timedOf). A file that can't be read is left out and listed
 * (unread), and those read are listed too (files), so that a screen keeps what it shows; one that isn't JSON is left out.
 * @param {import('./workspace.js').Workspace} ws @param {string} id @param {string} [phone] the phone's zone, as the caller has it
 */
export async function tripPlan(ws, id, phone = deviceZone()) {
  /** @type {string[]} */
  const files = [];
  /** @type {string[]} */
  const unread = [];
  const file = (/** @type {string} */ path) => ws.readJSON(id, path).catch(notJSON).then((v) => (files.push(path), v), () => { unread.push(path); return null; });
  const read = async (/** @type {string} */ dir, /** @type {RegExp} */ shape) => (await Promise.all((await ws.list(id, dir)).filter((f) => shape.test(f.path))
    .map(async (f) => ({ path: f.path, value: await file(f.path) })))).filter((x) => record(x.value));
  const trip = (await file('/trip.json')) ?? {};
  const tz = zoneOf(trip, phone);
  const items = (await read('/plan/', PLAN_FILE)).map((x) => ({ path: x.path, item: x.value }));
  const bookings = (await read('/bookings/', BOOKING_FILE)).map((x) => ({ path: x.path, booking: x.value }));
  const o = { fallbackTz: tz };
  return { trip, tz, bookings, unread, files, rows: planRows(items, bookings, o), rides: timedOf(items, new Map(bookings.map((b) => [b.path, b.booking])), o).filter((x) => x.ride) };
}

/**
 * Everything the Files list and the details screen are worked out from. A record that can't be read is left out, but the one a screen is about (`shown`):
 * a read of it that fails is the caller's error, not a record that isn't there.
 * @param {import('./workspace.js').Workspace} ws @param {import('./types.js').Store} store @param {string} id @param {{ shown?: string }} [o]
 * @returns {Promise<TripFiles>}
 */
export async function readTripFiles(ws, store, id, { shown } = {}) {
  const files = await ws.list(id, '/');
  /** @param {string} prefix @param {RegExp} shape */
  const records = async (prefix, shape) => Promise.all(files.filter((f) => f.path.startsWith(prefix) && shape.test(f.path))
    .map(async (f) => ({ path: f.path, value: await ws.readJSON(id, f.path).catch(f.path === shown ? notJSON : () => null), source: f.source })));
  return {
    files,
    bookings: (await records('/bookings/', BOOKING_FILE)).map((x) => ({ path: x.path, booking: x.value })),
    items: (await records('/plan/', PLAN_FILE)).map((x) => ({ path: x.path, item: x.value, source: x.source })),
    names: await readNames(ws, id),
    toRead: await filesToRead(store, id),
    fallbackTz: await tripZoneOf(ws, id),
  };
}

/**
 * The moment of a stored `start`: its own zone, else the fallback's; a date alone is that day, sorted from its midnight in that zone
 * (west of UTC, UTC's midnight would put it before the evening of the day before). @param {unknown} start @param {string} fallbackTz @returns {When}
 */
function whenOf(start, fallbackTz) {
  const s = record(start);
  const at = s?.at;
  const tz = validZone(s?.tz) ? s?.tz : fallbackTz;
  if (typeof at === 'string' && isDate(at)) {
    const ms = instantAt(`${at}T00:00`, tz);
    return { at: Number.isFinite(ms) ? ms : null, day: at };
  }
  const ms = instantAt(at, tz);
  return Number.isFinite(ms) ? { at: ms, day: dayIn(ms, tz) } : { at: null, day: null };
}

/** Time order: no time last, then by path. @param {{ at: number | null, path: string }} a @param {{ at: number | null, path: string }} b */
const byTime = (a, b) => (a.at === b.at ? 0 : a.at === null ? 1 : b.at === null ? -1 : a.at - b.at) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** @param {TripFiles} t @param {string} path @returns {Block[]} the bookings whose source is the file, in time order, with their plan items */
function blocksOf(t, path) {
  /** @type {Block[]} */
  const blocks = [];
  for (const { path: p, booking } of t.bookings) {
    const b = record(booking);
    if (b && inTrip(b.source) === path) blocks.push({ path: p, booking: b, ...whenOf(b.start, t.fallbackTz), items: [] });
  }
  return blocks.sort(byTime);
}

/** @param {TripFiles} t @param {string} bookingPath @returns {Planned[]} plan items standing for a booking, in time order */
function itemsOf(t, bookingPath) {
  /** @type {Planned[]} */
  const out = [];
  for (const { path, item } of t.items) {
    const i = record(item);
    if (i && bookingRef(i.booking) === bookingPath) out.push({ path, item: i, ...whenOf(i.start, t.fallbackTz) });
  }
  return out.sort(byTime);
}

/** @param {TripFiles} t @param {string} path @returns {Planned[]} plan items made from a file (a calendar), in time order */
function madeFrom(t, path) {
  /** @type {Planned[]} */
  const out = [];
  for (const { path: p, item, source } of t.items) {
    const i = record(item);
    if (i && inTrip(source) === path) out.push({ path: p, item: i, ...whenOf(i.start, t.fallbackTz) });
  }
  return out.sort(byTime);
}

/** What names a file as where it came from: bookings, then plan items. @param {TripFiles} t @param {string} path @returns {Became[]} */
const becameOf = (t, path) => [
  ...blocksOf(t, path).map((b) => /** @type {Became} */ ({ kind: 'booking', bookingKind: String(b.booking.kind ?? ''), path: b.path, title: typeof b.booking.title === 'string' ? b.booking.title : '', at: b.at, day: b.day })),
  ...madeFrom(t, path).map((p) => /** @type {Became} */ ({ kind: 'plan', path: p.path, title: typeof p.item.title === 'string' ? p.item.title : '', at: p.at, day: p.day })),
];

/**
 * What came of a file no booking or plan item names: of the mail it was attached to, or, for a mail, of the files kept from it (mail.js: a booking's mail and its
 * PDF are one booking, and Shiori names one of them), so neither says "Nothing yet" of a booking she made. Not of a sibling: with two tickets in one mail, the one
 * she missed still says so. @param {TripFiles} t @param {import('./types.js').FileEntry} file
 */
function fromItsMail(t, file) {
  return t.files.filter((f) => f.hash === file.source || f.source === file.hash).flatMap((f) => becameOf(t, f.path));
}

/** One file's row, photo or not. @param {TripFiles} t @param {import('./types.js').FileEntry} file @returns {FileRow} */
function rowOf(t, file) {
  const own = becameOf(t, file.path);
  /** @type {Became[]} */
  const became = own.length ? own : t.toRead.includes(file.path) ? [{ kind: 'waiting' }] : isPhotoType(file.type) ? [{ kind: 'photo' }] : fromItsMail(t, file);
  if (!became.length) became.push({ kind: 'nothing' });
  const real = file.path.split('/').pop() ?? file.path;
  // With no short name of hers, its bookings' titles name it, each once; a calendar keeps its own. One booking's is never cut: its file's screen heads the
  // block with the whole title, so a cut name showed it twice.
  const names = own.every((b) => b.kind === 'booking') ? [...new Set(own.map((b) => 'title' in b ? b.title.trim() : ''))].filter(Boolean) : [];
  const titles = names.join(' · ');
  const booked = own.length > 1 && titles.length > NAME_MAX ? `${cut(titles, NAME_MAX - 1).trimEnd()}…` : titles;
  const hers = Object.hasOwn(t.names, file.path);
  return { path: file.path, name: hers ? shortName(t.names, file.path) : booked || real, titled: !hers && own.length > 0 && names.length === own.length && booked === titles, real, type: file.type, became };
}

/** A picture out of a mail that something was made of, by whichever of its files, is that booking's. @param {TripFiles} t @param {import('./types.js').FileEntry} file */
const inBookedMail = (t, file) => t.files.some((m) => m.hash === file.source && becameOf(t, m.path).length + fromItsMail(t, m).length > 0);

/**
 * The trip's photos, which the recap and Replay show: each picture given that became nothing itself and came in no mail that something was made of. One still
 * waiting to be read is a photo until Shiori says otherwise, as a link has it (archive.js). One a server returned is hers (mcp/index.js), no photo of theirs.
 * @param {TripFiles} t
 */
export const tripPhotos = (t) => t.files.filter((f) => isGivenFile(f.path) && isPhotoType(f.type) && f.author !== 'shiori' && !becameOf(t, f.path).length && !inBookedMail(t, f));

/** The earliest day of what a file became, or null. @param {FileRow} r */
const firstDay = (r) => r.became.reduce((/** @type {string | null} */ d, b) => ('day' in b && b.day && (!d || b.day < d) ? b.day : d), null);

/**
 * The rows of Files: one per file under /files/, by the first day of what it became (a file with no day after those with one), then by name.
 * @param {TripFiles} t @returns {FileRow[]}
 */
export function fileRows(t) {
  const out = [];
  for (const file of t.files) {
    if (!isGivenFile(file.path)) continue;
    const row = rowOf(t, file);
    if (row.became[0].kind !== 'photo') out.push(row); // a trip photo is among the trip's photos, not its Files
  }
  return out
    .map((r) => ({ r, day: firstDay(r) }))
    .sort((a, b) => (a.day === b.day ? 0 : a.day === null ? 1 : b.day === null ? -1 : a.day < b.day ? -1 : 1) || sortWords(a.r.name, b.r.name) || sortWords(a.r.real, b.r.real))
    .map((x) => x.r);
}

/**
 * How many files a trip's Files list shows as waiting to be read (fileRows: nothing made from them yet), which its card counts: one answer to one
 * question, so a file Shiori filed in a turn that then failed counts on neither. The trip's files and records are read only when one may be waiting.
 * @param {import('./workspace.js').Workspace} ws @param {import('./types.js').Store} store @param {string} id @returns {Promise<number>}
 */
export async function waitingCount(ws, store, id) {
  if (!(await filesToRead(store, id)).length) return 0;
  return fileRows(await readTripFiles(ws, store, id)).filter((r) => r.became[0].kind === 'waiting').length;
}

/**
 * A block with its plan items; a cancelled booking's with those that are off because of it (standing), linked or, its ride with the link gone, not.
 * @param {TripFiles} t @param {Block} b @returns {Block}
 */
function withItems(t, b) {
  b.items = itemsOf(t, b.path);
  if (!cancelled(b.booking)) return b;
  // Asked of this booking alone, so nothing another one puts off is counted; an item that links another booking is that one's.
  const kept = new Set(standing(t.items, new Map([[b.path, b.booking]]), { fallbackTz: t.fallbackTz }));
  b.off = t.items.filter((x) => !kept.has(x) && (bookingRef(record(x.item)?.booking) ?? b.path) === b.path).map((x) => x.path);
  return b;
}

/**
 * What a details screen shows for `path`: a file under /files/ (with its bookings and plan items), or a booking (its file's screen at its
 * block when the file is there, else its block alone). Null when it is neither.
 * @param {TripFiles} t @param {string} path @returns {Details | null}
 */
export function fileDetails(t, path) {
  const p = inTrip(path);
  if (isGivenFile(p)) {
    const file = t.files.find((f) => f.path === p);
    if (!file) return null;
    const blocks = blocksOf(t, p).map((b) => withItems(t, b));
    const shown = new Set(blocks.flatMap((b) => b.items.map((i) => i.path)));
    return { file: rowOf(t, file), blocks, made: madeFrom(t, p).filter((i) => !shown.has(i.path)), focus: null };
  }
  if (!BOOKING_FILE.test(p)) return null;
  const booking = record(t.bookings.find((b) => b.path === p)?.booking);
  if (!booking) return null;
  const source = inTrip(booking.source);
  const own = isGivenFile(source) && t.files.some((f) => f.path === source) ? fileDetails(t, source) : null;
  if (own) return { ...own, focus: p };
  return { file: null, blocks: [withItems(t, { path: p, booking, ...whenOf(booking.start, t.fallbackTz), items: [] })], made: [], focus: null };
}

/**
 * What Delete removes for a details screen: the file, each booking, every plan item shown, once each. Of a cancelled booking only the items that are off
 * with it: what still stands stays and reminds.
 * @param {Details} d @returns {{ file: string | null, bookings: string[], items: string[] }}
 */
export function deletionOf(d) {
  return {
    file: d.file?.path ?? null,
    bookings: d.blocks.map((b) => b.path),
    items: [...new Set([...d.blocks.flatMap((b) => b.off ?? b.items.map((i) => i.path)), ...d.made.map((i) => i.path)])],
  };
}

/**
 * @typedef {{ path: string, real: string, name: string, ts: number, actor: string, old: string }} DeletedFile  name: the short name it had (kept on its delete), else real; a file the user gave that was deleted and
 *   kept (Delete in Files frees what nothing else names, so a freed one has no entries left): its newest delete, by whom and when, and
 *   the content it had
 */

/**
 * Deleted, at the foot of Files: the newest delete of each file the user gave, newest first, leaving out a path with a file now and a
 * file moved away (a move is a delete here and a write there). @param {import('./types.js').EventRecord[]} deletes the trip's file.delete
 * entries @param {{ path: string }[]} files the trip's files now @returns {DeletedFile[]}
 */
export function deletedFiles(deletes, files) {
  const there = new Set(files.map((f) => f.path));
  /** @type {Map<string, import('./types.js').EventRecord>} */
  const newest = new Map();
  for (const e of deletes) {
    const p = e.data?.path;
    if (typeof p === 'string' && isGivenFile(p) && (newest.get(p)?.seq ?? -Infinity) < e.seq) newest.set(p, e);
  }
  return [...newest.values()]
    .filter((e) => !there.has(e.data.path) && !e.data.moved && typeof e.data.old === 'string')
    .sort((a, b) => b.seq - a.seq)
    .map((e) => ({ path: e.data.path, real: e.data.path.split('/').pop(), name: typeof e.data.name === 'string' && e.data.name ? e.data.name : e.data.path.split('/').pop(), ts: e.ts, actor: e.actor, old: e.data.old }));
}

/** A trip's file.delete entries, oldest first. @param {import('./types.js').Store} store @param {string} id */
export const deletesOf = (store, id) => store.tx(['events'], 'readonly', (t) => t.listEvents(id, { types: ['file.delete'] }));

/**
 * What a file's newest Delete took: its entry first, then each entry of the paths that went with it (the deletes marked with the file,
 * at the same moment). Null when the path was never deleted. @param {import('./types.js').EventRecord[]} deletes a trip's file.delete entries
 * @param {string} path @returns {import('./types.js').EventRecord[] | null}
 */
export function deletedGroup(deletes, path) {
  const last = deletes.filter((e) => e.data?.path === path).at(-1);
  return last ? [last, ...deletes.filter((e) => e !== last && e.data?.with === path && e.ts === last.ts && typeof e.data.path === 'string')] : null;
}

/**
 * Restore on a deleted file's screen: the file at its last version, then each path its Delete took with it, each only where nothing is
 * now, through the workspace so its listeners hear of each. A file deleted before Delete marked its group comes back alone. When another
 * file is at the file's own path now, nothing comes back (a booking or plan item restored beside the wrong file would show as that
 * file's), and `taken` names the file first. Throws NotFoundError when the path has no delete to undo.
 * @param {import('./workspace.js').Workspace} ws @param {string} id @param {string} path
 * @returns {Promise<{ restored: string[], taken: string[] }>} taken: what couldn't come back, as something is at its path now
 */
export async function restoreGroup(ws, id, path) {
  const deletes = await deletesOf(ws.store, id);
  const group = deletedGroup(deletes, path);
  if (!group || typeof group[0].data.old !== 'string') /* en */ throw new NotFoundError(`a deleted ${path}`);
  const there = new Set((await ws.list(id, '/')).map((f) => f.path));
  /** @type {string[]} */
  const restored = [];
  /** @type {string[]} */
  const taken = [];
  if (there.has(path)) return { restored, taken: group.map((e) => e.data.path) };
  for (const e of group) {
    if (there.has(e.data.path)) {
      taken.push(e.data.path);
      continue;
    }
    await ws.restore(id, e.data.path, e.data.old, { author: 'user' });
    restored.push(e.data.path);
  }
  return { restored, taken };
}

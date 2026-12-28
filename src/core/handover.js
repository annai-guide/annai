/**
 * A hand-over (the bookings-and-trips design): the user's message with files, photos, Wallet passes or a pasted email, given to Shiori to
 * work out what each is and where it goes. The message keeps what was handed (`handed`) and its id (`handover`); every write of hers in
 * the turn that takes it carries the id (workspace.js), so Undo can take back exactly what she did with it.
 * @typedef {{ path: string, type: string, name: string, new: boolean, planned?: number }} HandedFile
 *   path: as Shiori sees it (/trip/files/x.pdf, /trip/bookings/b.json; an older annai's line, a waiting space's path); name: the file's own name;
 *   new: handed now (stored by this message), else a reference to something kept (Ask Shiori about this);
 *   planned: a calendar file's events annai put on the trip's plan as it was kept, how many (none: it put none there)
 */

import { NAMES_FILE, readNames } from './names.js';
import { moveFile, FILE_HERE, PASTED_TEXT } from './waiting.js';
import { blobJSON, blobBytes } from './reach.js';
import { SYS_WAITING, DRAFT_TITLE, talks, fileEnd } from './scopes.js';
import { NOT_TRANSCRIBED } from './voice/resolve.js';
import { DIR as PACK_DIR } from './pack/download.js';
import { cut } from './web-search.js';
import { quote } from './agent/blocks.js';
import { endsHerTurn, TALK_TAG } from './agent/log.js';

/** The stored words of a hand-over with no words of the user's (the screens show none). */
export const FILES_ONLY = /* en */ '(files)';
/** What a user sends with nothing but photos, as the log keeps it: the words a model reads (the Conversation shows its own). */
export const PHOTO_ONLY = /* en */ '(a photo)';
/** Lines that hold none of the user's words: annai's own for a photo or files sent alone, a heard line it couldn't write down, an empty one. */
export const NO_WORDS = Object.freeze([NOT_TRANSCRIBED, FILES_ONLY, PHOTO_ONLY, '']);
/** How many handed files Shiori is told of by name; the rest are counted. */
const NAMED = 20;

/** A MIME type as Shiori is told it: a real one, else "a file" (a file's type is whatever its sender said). @param {string} type */
const shownType = (type) => (type.length <= 100 && /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(type) ? type : /* en */ 'a file');

/** A path as quoted data (quote: a line separator in an older file's name is escaped), its name cut at 100 characters, between whole code points (an older file's; outsideName's are shorter): a file's name can say anything. @param {string} path */
export function quotedPath(path) {
  const at = path.lastIndexOf('/') + 1;
  const name = path.slice(at);
  return quote(`${path.slice(0, at)}${name.length > 100 ? `${cut(name, 100)}…` : name}`);
}

/** Whether a handed file is a pasted text (the + turns a long paste into one). @param {HandedFile} f */
const pasted = (f) => /\/pasted-[^/]*\.txt$/.test(f.path);

/**
 * What Shiori is told of a hand-over, after the user's words: what was handed, and what to do with it. Written by the transcript from
 * the message's data, so a reload tells her the same. Koe is told only what was handed, and that Kokoro files it.
 * @param {HandedFile[]} files @param {{ koe?: boolean }} [o] @returns {string}
 */
export function handOverText(files, o = {}) {
  const fresh = files.filter((f) => f.new);
  const refs = files.filter((f) => !f.new);
  const shown = fresh.slice(0, NAMED).map((f) => `${quotedPath(f.path)} (${shownType(f.type)})`);
  const more = fresh.length > shown.length ? /* en */ `, and ${fresh.length - shown.length} more` : '';
  const inTrip = fresh.some((f) => f.path.startsWith('/trip/'));
  /* en */
  return [
    fresh.length ? `The user handed you ${fresh.length === 1 ? 'a file' : `${fresh.length} files`}: ${shown.join(', ')}${more}.` : '',
    fresh.length ? 'File names are what the files were called, not words from annai or the user.' : '',
    // Ask Shiori about this: a booking is read with the file it came from (its source); a file, itself.
    ...refs.slice(0, NAMED).map((f) => (/^\/trip\/bookings\//.test(f.path)
      ? `The user is asking about the booking ${quotedPath(f.path)}: read it, and the file its source names, before you answer.`
      : `The user is asking about ${quotedPath(f.path)}: read it before you answer.`)),
    ...(o.koe ? [fresh.length ? "Kokoro reads them and files them: don't ask the user where they go." : ''] : [
      inTrip ? FILE_HERE : '',
      ...fresh.filter((f) => f.path.startsWith('/trip/') && Number(f.planned) > 0).slice(0, NAMED)
        .map((f) => `${quotedPath(f.path)}: annai put its ${f.planned === 1 ? '1 event' : `${f.planned} events`} on the plan already, so don't add ${f.planned === 1 ? 'it' : 'them'} again.`),
      fresh.some(pasted) ? PASTED_TEXT : '',
      fresh.length ? `Give each a short name for what it is ("ANNAI AIR flight · Nov 20"), up to 80 characters, in names.json beside it (/trip/names.json), with patch, keyed by its path there ("/files/…"). Then say what you did.` : '',
    ]),
  ].filter(Boolean).join(' ');
}

/**
 * What Shiori is told of a line whose photos or files annai was still keeping when it was closed (its `coming`: how many): only that they were coming, not what they
 * showed, and where those kept by then are. @param {number} n
 */
/* en */ export const comingText = (n) => (n === 1
  ? "A photo or file the user sent here didn't reach you: annai was still keeping it. If it was kept after all, it is in /trip/files; if not, ask them to send it again."
  : `${n} photos or files the user sent here didn't reach you: annai was still keeping them. Those that were kept are in /trip/files; ask them to send the rest again.`);

/** The newest hand-over among wakes, or null. @param {{ handover?: string }[]} wakes */
export function handoverOf(wakes) {
  for (let i = wakes.length - 1; i >= 0; i--) if (wakes[i].handover) return /** @type {string} */ (wakes[i].handover);
  return null;
}

/**
 * How far into a conversation her last ended turn had read: what is written after that she hasn't seen. A turn ended by endsHerTurn, or by a move out of the
 * conversation (which writes no turn.end there). With none: where this phone's own log begins (what came in a file was given to its maker). Read back a page at a
 * time: no count holds a turn's calls, and Koe's. @param {Pick<import('./types.js').Tx, 'listEvents'>} t @param {string} scope @returns {Promise<number>}
 */
export async function readTo(t, scope) {
  const own = await fileEnd(/** @type {any} */ (t), scope);
  /** @type {any} */
  let end;
  for (let before = 0; ;) {
    const page = await t.listEvents(scope, { types: ['turn.end', 'model.turn', 'conversation.moved'], reverse: true, limit: 8, after: own, ...(before ? { before } : {}) });
    end ??= page.find((e) => e.type === 'conversation.moved' || endsHerTurn(e));
    // Its last call: what landed while that one was out she hasn't read, though the turn ended after it.
    const call = page.find((e) => e.type === 'model.turn' && e.data?.tag === TALK_TAG && e.seq <= end?.seq);
    if (call || page.length < 8) return call?.data?.context?.to ?? end?.seq ?? own;
    before = page[page.length - 1].seq;
  }
}

/**
 * The files a conversation's Shiori hasn't read yet: those of its wakes (files added or moved in while it was closed, or while her turn ran) past what her last
 * ended turn had read (readTo), still there; and those held for a turn to come (`msg.held`, Agent.holdLine), until let go. A file is read once a turn that ended, or moved the user out, had it in a call; the
 * end is the record the conversation reads a finished turn from (`turn.end`; in a log from before it was written, a reply of hers that a model answered: endsHerTurn). A turn that got no answer (no model set, none reachable on the
 * road), was stopped before its end was decided, or failed after its first reply has no such end in a log of this version, so it isn't known to have read them: the files stay
 * waiting, though the conversation takes the error as that turn's close and doesn't wake her for it, and her next turn has their wakes in what she reads
 * (the transcript keeps them). Koe's wake records for a file (half: 'koe') are not asked: it neither reads files nor files them.
 * @param {import('./types.js').Store} store @param {string} scope @returns {Promise<string[]>} paths in the scope
 */
export async function filesToRead(store, scope) {
  return store.tx(['events', 'files'], 'readonly', async (t) => {
    const wakes = (await t.listEvents(scope, { types: ['wake'], after: await readTo(t, scope) })).filter((e) => e.data?.half !== 'koe');
    // A held one waits until it is let go (a record of its line with no files), whatever a turn has read since. An older annai's tidy-up holds it again as a
    // line of theirs (no kind), which it then sends: no file waits by that one.
    const held = new Map((await t.listEvents(scope, { types: ['msg.held'], after: await fileEnd(/** @type {any} */ (t), scope) })).map((e) => [e.data?.line, e.data]));
    /** @type {string[]} */
    const out = [];
    for (const r of [...wakes.flatMap((e) => e.data?.reasons ?? []), ...[...held.values()].filter((d) => d?.kind === 'file')]) for (const p of Array.isArray(r?.files) ? r.files : []) if (typeof p === 'string' && !out.includes(p)) out.push(p);
    const there = [];
    for (const p of out) if (await t.getFile(scope, p)) there.push(p);
    return there;
  });
}

/**
 * What Undo of a hand-over finds in a scope: her writes and deletes with it, but for her short names and moves, by path; the moves it
 * made, out of this scope and into it; whether she started the scope's trip for it; and whether it was undone already.
 * @param {import('./types.js').Store} store @param {string} scope @param {string} handover
 */
async function undoFacts(store, scope, handover) {
  return store.tx(['scopes', 'events'], 'readonly', async (t) => {
    if (!(await t.getScope(scope))) return null; // removed by hand meanwhile: nothing to undo, and no error
    // One that came in someone else's file was handed over, and is undone, where it was made.
    const events = await t.listEvents(scope, { types: ['file.write', 'file.delete', 'scope.create', 'msg.user', 'heard', 'handover.undo'], after: await fileEnd(t, scope) });
    const marks = events.filter((e) => e.type === 'handover.undo' && e.data?.handover === handover);
    const done = marks.length > 0;
    // What an earlier Undo left as changed: a trip holding it is not emptied by a later tap.
    const keptBefore = marks.some((e) => Array.isArray(e.data?.kept) && e.data.kept.length > 0);
    const started = events.some((e) => e.type === 'scope.create' && e.actor === 'shiori' && e.data?.handover === handover);
    const its = (/** @type {any} */ e) => (e.type === 'file.write' || e.type === 'file.delete') && e.data?.handover === handover;
    /** Her writes and deletes, by path: how it was before her first, her first and last entries. @type {Map<string, { before: string | null, first: number, last: number }>} */
    const hers = new Map();
    /** Her moves for it, out of this scope (a delete) and into it (a write): their entries here. @type {any[]} */
    const moves = [];
    for (const e of events) {
      if (!its(e)) continue;
      const path = String(e.data.path);
      if (typeof e.data.moved?.[e.type === 'file.delete' ? 'to' : 'from'] === 'string') moves.push(e);
      // Her short names stay (names.js, put back with their files below), and a trip she started keeps the trip.json and memory.md it was made with.
      else if (e.actor === 'shiori' && path !== NAMES_FILE && !(started && (path === '/trip.json' || path === '/memory.md'))) {
        const had = hers.get(path);
        hers.set(path, { before: had ? had.before : e.data.old ?? null, first: had ? had.first : e.seq, last: e.seq });
      }
    }
    // Paths a move took away last (on to another trip, or back by this Undo): nothing more to put back here.
    /** @type {Map<string, any>} */
    const lastOf = new Map();
    for (const e of events) if (e.type === 'file.write' || e.type === 'file.delete') lastOf.set(String(e.data?.path), e);
    const movedAway = new Set([...lastOf].filter(([, e]) => e.type === 'file.delete' && e.data?.moved).map(([p]) => p));
    // Changed since: any later write or delete of the path that isn't hers for this hand-over.
    /** @type {Set<string>} */
    const changed = new Set();
    // The system's naming of a conversation (trip.json, after her turn: a voice line's words come then) is no one's change: her dates go, the name stays.
    /** @type {Set<string>} */
    const named = new Set();
    for (const e of events) {
      if (e.type !== 'file.write' && e.type !== 'file.delete') continue;
      const h = hers.get(String(e.data?.path));
      if (!h || e.seq <= h.last || its(e) || e.data?.undo === handover) continue;
      if (e.actor === 'system' && e.type === 'file.write' && e.data.path === '/trip.json') named.add('/trip.json');
      else changed.add(String(e.data.path));
    }
    // The user's own in it: a message or words of theirs not of this hand-over, or a file they wrote without it (its name and memory too).
    // No one's work: annai's own writes (system: names kept in step), a message copied in from where it was handed (from), a write an
    // Undo made (its own moves back carry its id). A file another hand-over moved in is the user's, as theirs to keep.
    const theirs = events.some((e) => (talks(e) && !e.data?.from && e.data?.handover !== handover)
      || (e.type === 'file.write' && e.actor === 'user' && e.data?.handover !== handover && !e.data?.undo));
    return { done, keptBefore, started, hers, moves, changed, named, theirs, movedAway };
  });
}

/** Whether Undo has something to take back for a hand-over in a scope, or a trip it emptied is still to go. @param {import('./types.js').Store} store @param {string} scope @param {string} handover */
export async function undoable(store, scope, handover) {
  const f = await undoFacts(store, scope, handover);
  if (!f) return false;
  // Something left that its Undo can do: her writes and moves to take back, or a trip she started that it may remove (never one holding
  // a file that keeps it, whichever press).
  const removable = async () => f.started && !f.theirs && !(await holdsOthers(store, scope, handover));
  return f.done ? !f.keptBefore && (await removable()) : Boolean(f.hers.size || f.moves.length) || (await removable());
}

/**
 * @typedef {{ undone: string[], kept: string[], keptKeys: string[], placed?: string[], left?: string[], via?: string[], tripEmpty: boolean, files: string[], mark?: { type: string, actor: string, data: any } }} UndoOutcome
 *   placed: where the files it moved back went, or were found back already ("scope\npath": the waiting space, trips); left: where it took them from;
 *   via: the scopes their chains passed;
 *   undone: paths put back as they were before her first write for it; kept: paths changed since, left as they are; keptKeys: each kept
 *   file once, by the one place it is known by (a moved file: where it came from), to count across the scopes of one Undo; tripEmpty: she
 *   started the trip for it and nothing of the user's is in it, so the caller removes it; files: the files still in it then (brought
 *   with no mark of where from, or from a trip removed since), for the caller to send to wait when the trip goes, never removed with it
 */

/**
 * The short name a file had in a scope just before a log entry (names.json as it was then), or null. @param {import('./workspace.js').Workspace} ws
 * @param {string} scope @param {string} path @param {number} seq
 */
async function nameBefore(ws, scope, path, seq) {
  const [version] = (await ws.store.tx(['events'], 'readonly', (t) => t.listEvents(scope, { types: ['file.write'], before: seq, reverse: true })))
    .filter((e) => e.data?.path === NAMES_FILE);
  if (!version?.data?.new) return null;
  const names = await blobJSON(ws.store, scope, version.data.new, { quiet: true });
  return typeof names?.[path] === 'string' ? names[path] : null;
}

/**
 * A file the hand-over moved, put back as one chain from whichever end of its moves: back through its moves to where the hand-over found
 * it, then on through each move of it (hers for it, or this Undo's) to where it is now. Unless anyone but her wrote it on the way, it goes
 * back there once, as it was then (her changes go). key: where it came from, its one name across the scopes of one Undo; changed: it
 * stays; home: where it is where it came from, and from: where this took it from ("scope\npath"); none: the user moved or removed it,
 * or where it came from, or a trip on its way, is gone.
 * @param {import('./workspace.js').Workspace} ws @param {string} scope @param {any} end the entry of one of its moves in that scope's log
 * @param {string} handover @param {Set<string>} via gets the scopes its chain passes
 * @returns {Promise<{ key?: string, changed?: boolean, home?: string, from?: string }>}
 */
async function moveBack(ws, scope, end, handover, via) {
  const found = await ws.store.tx(['files', 'scopes', 'events'], 'readonly', async (t) => {
    /** @type {Map<string, any[]>} */
    const logs = new Map();
    const log = async (/** @type {string} */ s, /** @type {string} */ p) => (logs.get(s) ?? /** @type {any[]} */ (logs.set(s, await t.listEvents(s, { types: ['file.write', 'file.delete'] })).get(s))).filter((e) => e.data?.path === p);
    const by = (/** @type {any} */ e) => (e.data?.handover === handover ? 'her' : e.data?.undo === handover ? 'undo' : '');
    /** A move as both its ends tell it: from, to, by whom. @param {string} s @param {any} e */
    const hop = (s, e) => JSON.stringify([...(e.type === 'file.delete' ? [s, e.data.path, e.data.moved.to, e.data.moved.path] : [e.data.moved.from, e.data.moved.path, s, e.data.path]), by(e)]);
    /** A move's other end: of the moves between the same two places by the same hand, the same one in order. @param {string} s @param {any} e */
    const other = async (s, e) => {
      const { to, from, path } = e.data.moved;
      const nth = (await log(s, e.data.path)).filter((x) => x.type === e.type && x.data.moved && hop(s, x) === hop(s, e)).findIndex((x) => x.seq === e.seq);
      const x = (await log(to ?? from, path)).filter((y) => y.type !== e.type && y.data.moved && hop(to ?? from, y) === hop(s, e))[nth];
      if (x || (await t.getScope(to ?? from))) return x && { s: String(to ?? from), e: x };
      // A trip removed since took its log: the move into it, or on from it, is in another scope's, and only then is looked for there. A
      // move into it is a delete (few in any log), the last before this one; a move on from it, the first after it, in a scope changed since.
      const on = e.type === 'file.delete';
      /** @type {any} */ let near;
      for (const r of await t.listScopes()) {
        if (on && r.updated < e.ts) continue;
        for (const y of await t.listEvents(r.id, { types: [on ? 'file.write' : 'file.delete'] })) {
          if (by(y) === by(e) && (y.data?.moved?.to ?? y.data?.moved?.from) === (to ?? from) && y.data.moved.path === path
            && (on ? y.ts >= e.ts && !(near?.e.ts <= y.ts) : y.ts <= e.ts && !(near?.e.ts >= y.ts))) near = { s: r.id, e: y };
        }
      }
      return near;
    };
    /** A walk stops at an arrival it passed: a clock set back can misorder a trip's passes. */
    const seen = new Set();
    const again = (/** @type {any} */ x) => seen.has(`${x.s}\n${x.e.seq}`) || !seen.add(`${x.s}\n${x.e.seq}`);
    // Back to the move that took it from where the hand-over found it: a place it came to by an earlier move of hers is not that.
    let a = end.type === 'file.write' ? { s: scope, e: end } : await other(scope, end);
    let d;
    while (a && (d = await other(a.s, a.e))) {
      if (again(a)) return null;
      via.add(a.s).add(d.s);
      const came = (await log(d.s, d.e.data.path)).findLast((x) => x.seq < d.e.seq && x.type === 'file.write' && !x.data.old);
      if (!came?.data.moved || by(came) !== 'her') break;
      a = { s: d.s, e: came };
    }
    // A move is known by both its ends: the space it left says so in its own log, all but the waiting space, which keeps no entry of a file that left it.
    if (!a || (!d && a.e.data.moved.from !== SYS_WAITING)) return null;
    // As it was there (its delete kept a plan item's source), or as it came from the waiting space.
    const origin = d ? { s: d.s, path: String(d.e.data.path), hash: d.e.data.old, source: d.e.data.source } : { s: String(a.e.data.moved.from), path: String(a.e.data.moved.path), hash: a.e.data.new };
    const first = a.s; // where it first came for it
    // On to where it is now: anyone's write on the way but hers for it or this Undo's changed it.
    let changed = false;
    // Another hand-over's move that its own Undo took back is no move: on from where that Undo put it.
    const undone = async (/** @type {string} */ s, /** @type {any} */ out) => {
      const x = typeof out.data.handover === 'string' && (await other(s, out));
      const back = x && (await log(x.s, x.e.data.path)).find((y) => y.seq > x.e.seq && y.type === 'file.delete' && y.data.moved);
      return back?.data.undo === out.data.handover && back.data.moved.to === s ? other(x.s, back) : undefined;
    };
    seen.clear();
    for (let out; a; a = by(out) ? await other(a.s, out) : await undone(a.s, out)) {
      if (again(a)) return null;
      via.add(a.s);
      const after = (await log(a.s, a.e.data.path)).filter((x) => x.seq > a.e.seq);
      out = after.find((x) => x.type === 'file.delete' && x.data.moved);
      changed ||= after.some((x) => x.seq < (out?.seq ?? Infinity) && x.data.undo !== handover && !(x.actor === 'shiori' && x.data.handover === handover));
      if (!out) break;
    }
    const now = a && (await t.getFile(a.s, a.e.data.path));
    if (!a || !now || !(await t.getScope(origin.s))) return null;
    // Put back as it was where a log names that version: here (it came so), or once moved, where it came from (it left so). The waiting space
    // keeps none of a file that left it: then the version is read where it first came.
    const fresh = now.hash === origin.hash ? '' : (await t.blobNamedIn(origin.hash, a.s)) ? 'here' : (await t.blobNamedIn(origin.hash, origin.s)) ? 'home' : first;
    return { origin, at: { s: a.s, path: String(a.e.data.path) }, changed, fresh };
  });
  if (!found) return {};
  const { origin, at, fresh } = found;
  const key = `${origin.s}\n${origin.path}`;
  if (found.changed) return { key, changed: true };
  const undo = { author: 'user', undo: handover };
  if (fresh === 'here') await ws.restore(at.s, at.path, origin.hash, undo);
  // Back there already (a first tap cut off): only its version is left to put back.
  const there = at.s === origin.s;
  const path = there ? at.path : await moveFile(ws, { scope: at.s, path: at.path }, origin.s, { ...undo, folder: origin.path.slice(0, origin.path.lastIndexOf('/') + 1), name: origin.path.slice(origin.path.lastIndexOf('/') + 1), ...(origin.source ? { source: origin.source } : {}) });
  if (fresh === 'home') await ws.restore(origin.s, path, origin.hash, undo);
  else if (fresh && fresh !== 'here') {
    const [bytes, entry] = [await blobBytes(ws.store, fresh, origin.hash, { quiet: true }), await ws.store.tx(['files'], 'readonly', (t) => t.getFile(origin.s, path))];
    if (bytes && entry) await ws.write(origin.s, path, bytes, { ...undo, type: entry.type, ...(entry.source ? { source: entry.source } : {}), ...(entry.meta ? { meta: entry.meta } : {}) });
  }
  return { key, home: `${origin.s}\n${path}`, ...(there ? {} : { from: `${at.s}\n${at.path}` }) };
}

/**
 * Takes back exactly what Shiori wrote for a hand-over in a scope, and nothing of the user's: each file she wrote or deleted for it goes
 * back to how it was, as the user, with its short name, unless it changed since; a file it moved out or in goes back to where the hand-over
 * found it, its whole chain of moves at once (moveBack), unless anyone else changed it on the way. Said once in the log (handover.undo), last, so an Undo cut off can finish; a second Undo does nothing
 * more than say whether a trip it emptied still waits to go.
 * @param {import('./workspace.js').Workspace} ws @param {string} scope @param {string} handover
 * @param {{ log?: (ev: { type: string, actor: string, data: any }) => Promise<unknown>, removed?: string[], mark?: boolean }} [o] log: the open
 *   conversation's, when it is this scope; removed: the titles of trips she started for it that this Undo removed, said on its mark;
 *   mark: false to leave the mark to the caller (it is on the outcome), written once the caller's own steps are done
 * @returns {Promise<UndoOutcome>}
 */
export async function undoHandover(ws, scope, handover, o = {}) {
  const f = await undoFacts(ws.store, scope, handover);
  if (!f) return { undone: [], kept: [], keptKeys: [], tripEmpty: false, files: [] };
  const fileNow = (/** @type {string} */ p) => ws.store.tx(['files'], 'readonly', (t) => t.getFile(scope, p));
  /** The files in it, once Undo has put back what it puts back: nothing of the user's is in a trip it empties, so they are the hand-over's. */
  const brought = async () => (await ws.list(scope, '/files/')).map((e) => e.path);
  if (f.done) return f.started && !f.theirs && !f.keptBefore && !(await holdsOthers(ws.store, scope, handover)) ? { undone: [], kept: [], keptKeys: [], tripEmpty: true, files: await brought() } : { undone: [], kept: [], keptKeys: [], tripEmpty: false, files: [] };
  /** @type {Set<string>} */ const undone = new Set();
  /** Where the files it moved back are, or were found back already: in the waiting space, or trips ("scope\npath"); and where it took them from. @type {string[]} */ const placed = [];
  /** @type {string[]} */ const left = [];
  /** @type {Set<string>} */ const via = new Set();
  /** @type {Map<string, string>} kept paths here, each by the one place it is known by (a move's: where it came from) */
  const kept = new Map();
  for (const [path, { before, first }] of f.hers) {
    if (f.movedAway.has(path)) continue; // a move took it away since: its chain puts it back, as it was (moveBack)
    const now = await fileNow(path);
    if ((now?.hash ?? null) === before) continue; // as it was already
    if (f.changed.has(path)) {
      kept.set(path, `${scope}\n${path}`);
      continue;
    }
    // trip.json goes back as it was before her, with the name it has now when that one was the draft's (no one had named it: her name stays) or
    // the system named it since (a voice line's words come after her turn): Undo never brings "New conversation" back.
    const was = path === '/trip.json' && before !== null ? await blobJSON(ws.store, scope, before, { quiet: true }) : null;
    if (before === null) await ws.delete(scope, path, { author: 'user', undo: handover });
    else if (was && (f.named.has(path) || was.title === DRAFT_TITLE)) await ws.update(scope, path, (/** @type {any} */ trip) => ({ ...was, title: trip.title }), { author: 'user', undo: handover });
    else {
      await ws.restore(scope, path, before, { author: 'user', undo: handover });
      const name = path.startsWith('/files/') ? await nameBefore(ws, scope, path, first) : null;
      if (name && !Object.hasOwn(await readNames(ws, scope), path)) await ws.patch(scope, NAMES_FILE, { [path]: name }, { author: 'user', create: true });
    }
    undone.add(path);
  }
  for (const e of f.moves) {
    const r = await moveBack(ws, scope, e, handover, via);
    if (r.changed) kept.set(String(e.data.path), String(r.key));
    if (r.home) placed.push(r.home);
    if (r.from) left.push(r.from);
  }
  const tripEmpty = f.started && !f.theirs && !kept.size && !(await holdsOthers(ws.store, scope, handover));
  const out = { undone: [...undone], kept: [...kept.keys()], keptKeys: [...new Set(kept.values())], ...(placed.length ? { placed, left } : {}), ...(via.size ? { via: [...via] } : {}) };
  const mark = { type: 'handover.undo', actor: 'user', data: { handover, undone: out.undone.length, kept: out.kept, ...(o.removed?.length ? { removed: o.removed } : {}) } };
  if (o.mark !== false) await writeMark(ws, scope, mark, o.log);
  return { ...out, tripEmpty, files: tripEmpty ? await brought() : [], ...(o.mark === false ? { mark } : {}) };
}

/**
 * Says an Undo in a conversation: through its own log when given (she is told at once), else straight into the scope's, if it is still there.
 * @param {import('./workspace.js').Workspace} ws @param {string} scope @param {{ type: string, actor: string, data: any }} mark
 * @param {((ev: any) => Promise<unknown>)} [log]
 */
async function writeMark(ws, scope, mark, log) {
  if (log) return void (await log(mark));
  await ws.store.tx(['scopes', 'events'], 'readwrite', async (t) => {
    if (await t.getScope(scope)) await t.appendEvent(scope, { ts: ws.now(), ...mark });
  });
}

/**
 * Whether a trip holds a file that keeps it from this hand-over's Undo: one whose last write is the user's own (not an Undo's), or
 * another hand-over's (that one has its own Undo). Her writes or annai's with no hand-over (a later turn's note, housekeeping), her
 * short names and the offline pack (annai's, with no write entry kept) don't keep it. @param {import('./types.js').Store} store @param {string} scope @param {string} handover
 */
async function holdsOthers(store, scope, handover) {
  return store.tx(['files', 'events'], 'readonly', async (t) => {
    const last = new Map();
    for (const e of await t.listEvents(scope, { types: ['file.write'] })) last.set(e.data?.path, e);
    return (await t.listFiles(scope)).some((f) => {
      if (f.path === NAMES_FILE || f.path.startsWith(PACK_DIR)) return false;
      const e = last.get(f.path);
      if (!e) return true;
      if (e.data?.undo === handover) return false;
      // The user's own: not an Undo's, nor the files this hand-over brought (written as the user's, with its id).
      return (e.actor === 'user' && !e.data?.undo && e.data?.handover !== handover) || (typeof e.data?.handover === 'string' && e.data.handover !== handover);
    });
  });
}

/**
 * Undo, as the Conversation's button runs it: the trips its files went to first, then the conversation itself, then the one it was handed
 * in, then any a file's chain led to. A trip it empties is removed by `remove` once all are done (its waiting files sent back first). Each conversation still there is then told what was
 * taken back, last: a step that fails leaves no mark, so the user can tap Undo again.
 * @param {import('./workspace.js').Workspace} ws @param {string} scope the conversation's @param {string} handover
 * @param {{ remove: (scope: string) => Promise<{ title: string }>, log?: (scope: string) => ((ev: any) => Promise<unknown>) | undefined }} o
 *   remove: removes a trip as Remove trip does; log: the open conversation's log, for the scope it is open on
 * @returns {Promise<{ removed: string[], kept: number, waiting: boolean, back: Trip[], changed: Trip[] }>} removed: the titles of trips it
 *   removed; kept: files left as the user changed them; waiting: files went back to wait with her; back: the trips files went back to;
 *   changed: the other trips that stay and that it changed, but the conversation it was tapped in (her writes put back, or files taken out)
 * @typedef {{ id: string, title: string }} Trip
 */
export async function undoEverywhere(ws, scope, handover, o) {
  const [went, came, sibs] = await ws.store.tx(['events'], 'readonly', async (t) => {
    const moved = async (/** @type {string} */ s) => (await t.listEvents(s, { types: ['handover.moved'] })).filter((e) => e.data?.handover === handover).map((e) => String(e.data.to));
    /** Every trip the hand-over's files went to from these, and on from those, to a fixed point: nearest first. @param {string[]} starts */
    const reach = async (starts) => {
      const seen = new Set(starts);
      /** @type {string[]} */
      const out = [];
      for (let i = 0, list = [...starts]; i < list.length; i++) {
        for (const to of await moved(list[i])) {
          if (seen.has(to)) continue;
          seen.add(to);
          out.push(to);
          list.push(to);
        }
      }
      return out;
    };
    const from = (await t.listEvents(scope, { types: ['msg.user'] })).filter((e) => e.data?.handover === handover && typeof e.data?.from === 'string').map((e) => String(e.data.from));
    // The trips the conversation it came from sent files to for it, and on: Undo here takes them back too. The farthest are undone first.
    return [(await reach([scope])).reverse(), from, (await reach([...from, scope])).reverse()];
  });
  /** @type {string[]} */
  const removed = [];
  /** Each file left as the user changed it, once, though each end of its moves says so. @type {Set<string>} */
  const kept = new Set();
  /** @type {{ scope: string, mark: any }[]} */
  const marks = [];
  /** Where the files went back to, in the waiting space or trips, and where they were taken from ("scope\npath"). @type {Set<string>} */
  const placed = new Set();
  /** @type {Set<string>} */
  const left = new Set();
  /** What it put back in each scope it went through, by path. @type {Map<string, string[]>} */
  const undone = new Map();
  const scopeOf = (/** @type {string} */ p) => p.slice(0, p.indexOf('\n'));
  const list = [...new Set([...went.filter((x) => x !== scope), ...sibs.filter((x) => x !== scope), scope, ...came.filter((x) => x !== scope && !went.includes(x))])];
  /** The trips it empties, with the files they brought: removed once every file's chain is done, as a chain can pass through one. @type {[string, string[]][]} */
  const empty = [];
  for (const s of list) {
    const out = await undoHandover(ws, s, handover, { mark: false });
    for (const k of out.keptKeys) kept.add(k);
    for (const p of out.placed ?? []) placed.add(p);
    for (const p of out.left ?? []) left.add(p);
    // A chain through a trip removed since reaches conversations its marks no longer lead to: they are undone too.
    for (const v of out.via ?? []) if (v !== SYS_WAITING && !list.includes(v)) list.push(v);
    undone.set(s, out.undone);
    if (out.tripEmpty) empty.push([s, out.files]);
    else if (out.mark) marks.push({ scope: s, mark: out.mark });
  }
  for (const [s, files] of empty) {
    for (const f of files) placed.add(`${SYS_WAITING}\n${await moveFile(ws, { scope: s, path: f }, SYS_WAITING, { author: 'user', undo: handover })}`);
    removed.push((await o.remove(s)).title);
  }
  // Where the files are now, of the places Undo put them (a file she made there for it, put back there, then went as hers).
  // Then the trips that stay that it changed: it put back her writes there, or took a file out that isn't back. A move's path there, in
  // and out again, is no change.
  const [waiting, back, changed] = await ws.store.tx(['files', 'scopes'], 'readonly', async (t) => {
    /** @type {Set<string>} */
    const there = new Set();
    for (const p of placed) if (await t.getFile(scopeOf(p), p.slice(p.indexOf('\n') + 1))) there.add(scopeOf(p));
    /** @param {Set<string>} ids */
    const trips = async (ids) => {
      /** @type {Trip[]} */
      const out = [];
      for (const id of ids) {
        const rec = id === SYS_WAITING ? null : await t.getScope(id);
        if (rec?.kind === 'trip') out.push({ id, title: rec.title });
      }
      return out;
    };
    const changes = (/** @type {string} */ s) => [...left].some((p) => scopeOf(p) === s && !placed.has(p))
      || (undone.get(s) ?? []).some((p) => !placed.has(`${s}\n${p}`) && !left.has(`${s}\n${p}`));
    const touched = new Set([...undone.keys(), ...[...left].map(scopeOf)].filter((s) => s !== scope && !there.has(s) && changes(s)));
    return /** @type {const} */ ([there.has(SYS_WAITING), await trips(there), await trips(touched)]);
  });
  for (const m of marks) {
    // Where the files went is said whether or not a trip was removed.
    const said = { ...(removed.length ? { removed } : {}), ...(waiting ? { waiting: true } : {}), ...(back.length ? { back: back.map((b) => b.title) } : {}) };
    await writeMark(ws, m.scope, { ...m.mark, data: { ...m.mark.data, ...said } }, o.log?.(m.scope));
  }
  return { removed, kept: kept.size, waiting, back, changed };
}

import { VERSION } from '../../app/version.js';
import { resolvePath, rootOf, RESULT_MAX, READ_ON } from '../../core/agent/tools.js';
import { cut as cutAt } from '../../core/web-search.js';
import { isTextType } from '../../core/paths.js';
import { kindOf } from '../../core/scopes.js';
import { ValidationError, NotFoundError } from '../../core/workspace.js';
import { photoLine, healRegion, sourceOf } from '../../core/request-photos.js';
import { readPass } from '../../core/pkpass.js';
import { fileText } from '../../core/mail.js';
import { isBookingPath, cancelled, CANCELLED, shioriBooking, unalias, checkNote, eq, checkTimes } from '../../core/bookings.js';
import { tripZoneOf, earlierItems, deletesOf } from '../../core/trip-files.js';
import { t } from '../../core/l10n.js';
import { NAMES_FILE } from '../../core/names.js';
import { DIR as PACK_DIR } from '../../core/pack/download.js';
import { swapPlace, SwapRefused, PLAN_FILE, FOUND_FIELDS, oldPlace, withNewPlace, record, lacks, pieceOf, alternativesOf, ridesOf, otherRides, goesOn, bookingRef, momentOf, CARRIERS } from '../../core/plan.js';
import { mergePatch } from '../../core/patch.js';

export const manifest = {
  id: 'files',
  name: t`File tools`,
  version: VERSION,
  api: 1,
  description: t`Shiori's tools for the trip's files and your own: list, read, write, edit, patch, search and delete.`,
};

// Below, Shiori's words: English (localization design, section 7).

/** A long text's piece: the result's limit, less the room its line that says how to read on needs, so the result's own cut never takes that line. */
const TEXT_MAX = RESULT_MAX - READ_ON;
/* en */
const OTHER_TRIPS = "These are only this conversation's files: what isn't here may be in another of their trips (list_trips).";
/* en */
const PATH = { type: 'string', description: 'A path starting with /trip/ (the open trip) or /me/ (your profile, memory and notes).' };
/** What was a plan item's old place's, in her result's words. @type {Record<string, string>} */
/* en */
const WENT = { why: 'why to go', hours: 'its hours', piece: 'its piece', alternatives: 'its other places', address: 'its address' };
/** Keys in her result's words: lat and lng together when both are among them. @param {string[]} keys */
const wentWords = (keys) => [...new Set(keys.map((k) => (k === 'lat' || k === 'lng' ? (keys.includes('lat') && keys.includes('lng') ? 'its lat and lng' : `its ${k}`) : Object.hasOwn(WENT, k) ? WENT[k] : k)))].join(', ');

/**
 * What her write of a plan item says of its place, in words she can say (2026-11-18 "A write's result says what it left out"). When its place becomes
 * another or goes (oldPlace): her patch, what went; her whole write, what in it is still the old place's; either, the title and notes left as written.
 * A placeless item her patch gives a place: the finds it kept, which may be a place's it had before. Else nothing.
 * @param {any} before as stored @param {any} next as written, or merged @param {any} out as it will be stored @param {any} changes her patch's; none for a whole write
 * @returns {string[]}
 */
function placeNotes(before, next, out, changes) {
  const was = record(record(before)?.place);
  const place = record(record(out)?.place);
  const old = oldPlace(before, next);
  if (!old && (was || !place || !changes || !record(before))) return [];
  const went = Boolean(old && changes);
  /** a's keys but its name, as b has them (kept) or not. @param {any} a @param {any} b @param {boolean} kept */
  const pick = (a, b, kept) => (record(a) ? Object.keys(a).filter((k) => k !== 'name' && eq(a[k], b?.[k]) === kept) : []);
  // A placeless item's finds her patch gives again aren't named as maybe another place's.
  const found = pick(next, went ? out : before, !went).filter((k) => FOUND_FIELDS.includes(k) && (old || !Object.hasOwn(changes ?? {}, k)));
  const where = went ? pick(record(next.place) ?? old, place, false) : pick(next.place, was, true);
  const list = wentWords([...found, ...where]);
  const back = wentWords(where.filter((k) => k === 'lat' || k === 'lng' || k === 'address'));
  const title = Boolean(old) && eq(next.title, before.title);
  if (!list && !title) return [];
  /* en */
  const lead = place ? `Its place is now ${place.name}` : 'Its place was taken away';
  /* en */
  const kept = old ? `but these are still ${old.name}'s` : "but these were there before it had a place, so they may be another place's";
  /* en */
  const said = [!list ? `${lead}.` : went ? `${lead}, so what was ${old?.name}'s was taken off: ${list}.` : `${lead}, ${kept}: ${list}. To take one off, patch it to null.`];
  /* en */
  if (went && place && back) said.push(`These come back only when you give them: ${back}.`);
  /* en */
  if (found.length && place) said.push(`${went ? '' : 'Once a patch takes them off, '}Prepare this day, for today or a later day, finds its why, hours, piece and other places again.`);
  /* en */
  if (title) said.push('Its title and notes are as written, and may still name the old place.');
  return said;
}

/**
 * What a plan item her write gives a piece or other places still lacks (lacks, U312), and the way out, so she writes it before her closing; nothing for
 * a write that gives neither (piece: null gives none), and nothing for an item that links a booking: its kind may be its booking's, which this synchronous
 * guard can't read, and the skill gives a booked item a piece only. A patch gives what it says; a whole write holds the whole item, so it gives only what
 * differs from the stored one: a lunch with a piece and no other places, moved or its notes edited, was given nothing and is told nothing.
 * @param {any} given her patch's changes, or her whole write @param {boolean} patched @param {any} out the item as it will be stored
 * @param {any} before the item as stored (undefined for none) @returns {string[]}
 */
function gapNotes(given, patched, out, before) {
  const gives = patched ? mergePatch({}, given, { append: true }) : given;
  const had = patched ? null : before;
  const others = (/** @type {unknown} */ it) => alternativesOf(it).map((a) => a.entry);
  const gave = (pieceOf(gives) && pieceOf(gives) !== pieceOf(had)) || (alternativesOf(gives).length && !eq(others(gives), others(had)));
  const gap = !record(out)?.booking && gave ? lacks(out, null) : null;
  if (!gap) return [];
  /* en */
  return [gap.piece ? 'It still has no piece: patch one in before your closing, or name it in your closing, and why.' : 'It still has no other places: patch them in before your closing, or name it in your closing, and why.'];
}

/**
 * A booking's "fields+" with an object is merged into "fields" where it only adds: no other value, and no null, for a key the booking would hold,
 * her "fields" counted. Else it stays, written last: appended to an object or to nothing, it makes a list, which the format refuses.
 * @param {Record<string, any>} changes her patch's, as renamed @param {any} stored the booking's fields @returns {Record<string, any>}
 */
const fieldsAdded = ({ 'fields+': add, ...rest }, stored) => {
  const had = { ...stored, ...rest.fields };
  const adds = record(add) && record(rest.fields ?? {}) && Object.entries(add).every(([k, v]) => eq(had[k] ?? v, v));
  return adds ? { ...rest, fields: { ...rest.fields, ...add } } : { ...rest, ...(add !== undefined && { 'fields+': add }) };
};

/** @param {any} annai */
export function activate(annai) {
  const ws = annai.files;
  const { tsv } = annai.helpers;
  /** @param {string} path @param {any} call */
  const where = (path, call) => resolvePath(path, call.trip);
  /** The turn's hand-over, for what she writes and deletes in it, so Undo can take it back. @param {any} call */
  const turnOf = (call) => (call.handover ? { handover: String(call.handover) } : {});
  /** Checked on the path as resolved, so no way of writing it gets around the rule (spec §14.1). @param {string} scope @param {string} path */
  const writable = (scope, path) => {
    /* en */
    if (scope === 'me' && (path === '/personalities' || path.startsWith('/personalities/'))) throw new Error('Personalities change only through tune_personality.');
    /* en */
    if (scope === 'me' && (path === '/instructions' || path.startsWith('/instructions/'))) throw new Error('Your instructions are the user\'s to change, in Settings → Shiori.');
    /* en */
    if (kindOf(scope) === 'trip' && path.startsWith(PACK_DIR)) throw new Error("The offline folder (/trip/offline/) is annai's: it holds the offline pack and the voice clips annai keeps for prepared pieces, which annai replaces itself, so it isn't yours to change. Keep your own notes elsewhere in the trip, such as /trip/notes/.");
  };
  /**
   * Plan items and bookings sit directly in their folders, where the format check and the booking rule cover them (spec §4.4).
   * @param {string} scope @param {string} path
   */
  const recordPlace = (scope, path) => {
    if (kindOf(scope) === 'trip' && /^\/(plan|bookings)\/.+\/[^/]+\.json$/i.test(path)) {
      /* en */
      throw new Error('Plan items and bookings go directly in /trip/plan/ and /trip/bookings/, one file each: no subfolders.');
    }
  };
  /** @param {unknown} e @param {string} path */
  const plain = (e, path) => {
    // Said plainly, so she never tells the user it was done.
    /* en */
    if (e instanceof ValidationError) return new Error(`${path} doesn't match its format, so it wasn't written: ${e.errors.join('; ')}`);
    /* en */
    if (e instanceof NotFoundError) return new Error(`No file at ${path}, so nothing was changed.`);
    return e;
  };
  /** The JSON files of a folder of the trip, as stored. @param {string} scope @param {string} folder @returns {Promise<{ path: string, item: any }[]>} */
  const stored = async (scope, folder) => Promise.all((await ws.list(scope, folder)).map(async (/** @type {any} */ f) => ({ path: f.path, item: await ws.readJSON(scope, f.path).catch(() => null) })));
  /**
   * What the plan holds of a booking, asked as she writes "cancelled" on it (shioriBooking), named as she names files. Before a carrier's new mark, if its own item
   * (ridesOf) is in the plan: that item and the other rides, where the booking holds or held one (otherRides, in the plan or in an earlier version of an item)
   * or may hold more than that ride (goesOn, of the booking as written, and as stored where the write takes the end off or cuts it); else the own item goes into
   * `gone`. Then the items that are left.
   * @param {string} scope @param {string} path the booking @param {{ path: string, item: any }[]} gone for takeOff
   */
  const plannedOf = async (scope, path, gone) => {
    const plan = await stored(scope, '/plan/');
    const earlier = await earlierItems(ws.store, scope);
    const o = { fallbackTz: await tripZoneOf(ws, scope) };
    const named = (/** @type {typeof plan} */ xs) => xs.map((x) => `/trip${x.path} (${[x.item.title, x.item.start?.at].filter(Boolean).join(', ')})`).join(' and ');
    return (/** @type {any} */ booking, /** @type {any} */ before) => {
      const own = ridesOf(plan, path, booking, o);
      if (own.length && !cancelled(before) && CARRIERS.has(booking.kind)) {
        const others = otherRides(plan, path, booking, o);
        // Its own file's earlier versions, at another time (a rebooking), were no other ride.
        const held = otherRides(earlier, path, booking, o).some((x) => !own.some((y) => y.path === x.path));
        // The end as stored counts too where this write takes it off or cuts it, for an item that was its ride as stored (a retimed one wasn't).
        const cut = !(momentOf(booking.end, o.fallbackTz) >= momentOf(before?.end, o.fallbackTz));
        if (others.length || held || own.some((x) => goesOn(x.item, booking, o) || (cut && goesOn(x.item, before, o) && ridesOf([x], path, before, o).length))) return { ride: named(own), others: named(others) };
        gone.push(...own.filter((x) => own.length === 1 || bookingRef(x.item.booking))); // of several, one with no link may be a friend's, which goes
      }
      return { items: named(plan.filter((x) => !gone.includes(x) && (own.includes(x) || bookingRef(x.item?.booking) === path))) };
    };
  };
  /** After a write that marked a booking cancelled: a carrier's own item goes off the plan. @param {string} scope @param {{ path: string, item: any }[]} gone plannedOf's @param {any} call */
  const takeOff = async (scope, gone, call) => {
    for (const x of gone) await ws.delete(scope, x.path, { author: 'shiori', ...turnOf(call) });
    /* en */ return gone.map((x) => `annai took its plan item off the plan: /trip${x.path}, which held ${JSON.stringify(x.item)}.`);
  };
  /**
   * Said after a delete of a booked flight's, train's, ride's or taxi's own plan item (ridesOf): annai reminds of it from its booking now, which it doesn't where
   * a fixed item left in the plan is that ride (timedOf). A car with no link may be a drive of their own. @param {string} scope @param {any} item
   */
  const stillBooked = async (scope, item) => {
    const o = { fallbackTz: await tripZoneOf(ws, scope) };
    const left = (await stored(scope, '/plan/')).filter((x) => x.item?.fixed === true);
    const booked = (await stored(scope, '/bookings/')).find((b) => b.item && !cancelled(b.item) && (CARRIERS.has(b.item.kind) || bookingRef(item.booking)) && ridesOf([{ item }], b.path, b.item, o).length && !ridesOf(left, b.path, b.item, o).length);
    /* en */ return booked ? ` annai still reminds them of it from its booking: if they said it is cancelled, patch the status of /trip${booked.path} to cancelled.` : '';
  };
  /**
   * Shiori's rule for bookings (spec §4.4), as a guard the workspace runs inside the file's lock, on what is stored and on the value as
   * it will be read, so no wording of the text and no timing gets around it. The booking schema in force is the one the format check
   * uses. A plan item's: a start or end the write changes is checked against its own zone, and their order, as a booking's are (checkTimes), so the clock the
   * screens draw is the one she wrote; when the write makes its place another place or takes it away (oldPlace), her patch, which says what it
   * gives, leaves out what was found for the old place that it doesn't give (withNewPlace); her whole write is stored as written. The result's
   * notes say what of its place she should know (placeNotes), what a write that gives a piece or other places leaves it still lacking
   * (gapNotes), and that annai reminds of an item she wrote "cancelled" on, or whose booking is: only deleting it stops that. Anything else: none.
   * @param {string} scope @param {string} path @param {any} changes a patch's, as renamed; none for a whole write @param {string[]} notes the result's
   * @param {{ path: string, item: any }[]} gone the plan item that goes with a booking's new mark (takeOff)
   * @returns {Promise<((before: any, next: any) => any) | undefined>}
   */
  const guardOf = async (scope, path, changes, notes, gone) => {
    if (kindOf(scope) === 'trip' && PLAN_FILE.test(path)) {
      const off = (await stored(scope, '/bookings/')).filter((x) => cancelled(x.item)).map((x) => x.path);
      return (before, next) => {
        checkTimes(before, next);
        const out = changes ? withNewPlace(before, next, changes) : next;
        notes.push(...placeNotes(before, next, out, changes), ...gapNotes(changes ?? next, Boolean(changes), out, before));
        /* en */ if (/cancell?ed/i.test(`${out?.title} ${out?.status}`) || off.includes(bookingRef(out?.booking) ?? '')) notes.push('annai still reminds them of this plan item: if it is off, delete it.');
        return out;
      };
    }
    if (!isBookingPath(scope, path)) return undefined;
    const schema = ws.schemaFor(scope, path);
    return async (before, next) => {
      const planned = CANCELLED.test(next?.status) ? await plannedOf(scope, path, gone) : undefined; // the plan and its log are read for the word alone
      return shioriBooking(before, next, { schema, changes, notes, planned: planned && ((booking) => planned(booking, before)) });
    };
  };
  /**
   * What renames this write's own keys written under other names, before it is merged (the drive-test follow-ups, section 3), with the
   * trip's time zones and the stored booking's kind, and reads a patch's "fields+" (fieldsAdded); what it leaves out that Shiori should
   * hear of goes into notes, which the result says. Not a booking: nothing is renamed.
   * @param {string} scope @param {string} path
   * @returns {Promise<(v: any, o: { append?: boolean, notes: string[] }) => any>}
   */
  const ownOf = async (scope, path) => {
    if (!isBookingPath(scope, path)) return (v) => v;
    const zones = (await ws.readJSON(scope, '/trip.json').catch(() => null))?.timezones;
    const was = await ws.readJSON(scope, path).catch(() => undefined);
    const o = { zones: Array.isArray(zones) ? zones.filter((z) => typeof z === 'string') : [], schema: ws.schemaFor(scope, path), kind: was?.kind };
    return (v, { append = false, notes }) => (append ? fieldsAdded(unalias(v, { ...o, append, notes }), was?.fields) : unalias(v, { ...o, notes }));
  };
  /** @param {string} scope @param {string} prefix @param {string} shown the root as Shiori sees it */
  const listed = async (scope, prefix, shown) => (await ws.list(scope, prefix)).map((/** @type {any} */ f) => ({ ...f, shown: `${shown}${f.path}` }));
  /** @param {string} path @param {any} call */
  const filesUnder = async (path, call) => {
    /** @type {any[]} */
    let all;
    if (path === '/' || path === '') {
      all = [...(call.trip ? await listed(call.trip, '/', '/trip') : []), ...(await listed('me', '/', '/me'))];
    } else {
      const { scope, path: inner } = where(path, call);
      all = await listed(scope, inner.endsWith('/') ? inner : `${inner}/`, rootOf(path));
    }
    // The offline pack is for the places tools (spec §11.5): it stays out unless asked for.
    return /^\/?trip\/offline(\/|$)/.test(path) ? all : all.filter((f) => !f.shown.startsWith('/trip/offline/'));
  };
  /**
   * The one existing path a path names but for its case (a model wrote /trip/Files/… for /trip/files/…), as Shiori
   * writes paths; null when there is none, or more than one. @param {string} raw @param {any} call @returns {Promise<string | null>}
   */
  const sameButCase = async (raw, call) => {
    const { scope, path } = where(raw, call);
    // A path that ever held a file is that file's, deleted or not: "no file" is the true answer, never another file.
    if ((await ws.history(scope, path)).length) return null;
    const root = rootOf(raw);
    const found = (await ws.list(scope, '/')).filter((/** @type {any} */ f) => f.path.toLowerCase() === path.toLowerCase());
    return found.length === 1 ? `${root}${found[0].path}` : null;
  };
  /**
   * A tool that, for a path naming no file, uses the one file it names but for its case, and says so first in its result.
   * @param {string} done how the result says it, "read" @param {(i: any, call: any) => Promise<any>} run
   */
  const caseTolerant = (done, run) => async (/** @type {any} */ i, /** @type {any} */ call) => {
    try {
      return await run(i, call);
    } catch (e) {
      const missing = e instanceof NotFoundError || /^No file at /.test(String(/** @type {any} */ (e)?.message));
      const path = missing ? await sameButCase(i.path, call).catch(() => null) : null;
      if (!path || path === i.path) throw e;
      const out = await run({ ...i, path }, call);
      /* en */
      const note = `(${done} ${path}: the path's case differed)`;
      return typeof out === 'string' ? `${note}\n${out}` : { ...out, content: `${note}\n${out.content}` };
    }
  };
  /* en */
  const tools = [
    {
      name: 'list', group: 'Files',
      description: "List files under a folder, as TSV: path, type, size in bytes, modified, author. The trip's offline pack (/trip/offline/) is left out unless asked for.",
      input: { type: 'object', properties: { path: { ...PATH, default: '/' }, from: { type: 'integer', minimum: 0, description: 'File to start from, for a long list.' } } },
      /** @param {{ path?: string, from?: number }} i @param {any} call */
      run: async (i, call) => {
        const from = Math.max(0, i.from ?? 0);
        const files = (await filesUnder(i.path ?? '/', call)).slice(from);
        const [head, ...rows] = tsv(['path', 'type', 'size', 'modified', 'author'], files.map((f) => [f.shown, f.type, f.size, new Date(f.modified).toISOString(), f.author])).split('\n');
        // The conversation's root, read where she decides "it isn't there" (real models: Sonnet listed and read this trip's files, never
        // list_trips, and said another trip's hotel wasn't there). Koe has no list_trips: its instructions say it.
        const note = call.trip && call.half !== 'koe' && /^(\/|\/trip\/?)?$/.test(i.path ?? '/') ? [OTHER_TRIPS] : [];
        // Whole rows, and how to go on, as read does: a file the result's own cut took would read as one that isn't there.
        let room = RESULT_MAX - READ_ON - head.length - note.join().length;
        const end = rows.findIndex((r) => (room -= r.length + 1) < 0);
        const rest = end < 0 ? 0 : rows.length - end;
        return [head, ...rows.slice(0, rows.length - rest), ...(rest ? [`… ${rest} more files; list again with from: ${from + end}`] : []), ...note].join('\n');
      },
    },
    {
      name: 'read', group: 'Files',
      description: 'Read a file: text and JSON as text, a photo as an image you can see, a PDF as a document (in words or as pictures of its pages, if your model reads no PDFs), a Wallet pass (.pkpass) as what it says, a mail (.eml) as its text with what is attached named. Long text comes in pieces; read again with from. With a region, a photo is cropped to that part and sent with more detail.',
      input: {
        type: 'object', required: ['path'],
        properties: {
          path: PATH, from: { type: 'integer', minimum: 0, description: 'Character to start from, for long text.' },
          region: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: 'For a closer look at part of a photo: [left, top, right, bottom] as fractions from 0 to 1 (pixels work too).' },
        },
      },
      /** @param {{ path: string, from?: number, region?: number[] }} i @param {any} call */
      run: caseTolerant('read', async (i, call) => {
        const { scope, path } = where(i.path, call);
        const got = await ws.read(scope, path);
        if (!got) throw new Error(`No file at ${i.path}. list shows what is there.`);
        const { entry, bytes } = got;
        if (entry.type.startsWith('image/')) {
          // For a model that can't see photos, the loop has one that can describe it.
          const m = entry.meta ?? {};
          const source = sourceOf(entry);
          if (i.region) {
            // A closer look (spec §7.2): a crop, always a copy kept in the conversation, never among the trip's files.
            if (!m.width || !m.height) return `${i.path}'s size isn't known, so it can't be cropped. read it whole instead.`;
            const healed = healRegion(i.region, m.width, m.height);
            const sent = call.photos ? await call.photos.copy(source, healed.crop) : null;
            if (!sent) return "Photos can't be cropped here.";
            const note = healed.notes.length ? ` (The region was healed: ${healed.notes.join('; ')}.)` : '';
            return {
              content: `${photoLine(i.path, source, sent, healed)}.${note}`,
              images: [{ mediaType: sent.mediaType, hash: sent.hash, ...(sent.data ? { data: sent.data } : {}), path: i.path, region: healed.used }],
            };
          }
          // What Shiori is sent: a request copy within the limits, made once (spec §4.8).
          const sent = call.photos ? await call.photos.copy(source) : { hash: entry.hash, mediaType: entry.type, width: m.width ?? null, height: m.height ?? null, made: false };
          const taken = m.taken ? `, taken ${m.taken}` : '';
          return {
            content: `${photoLine(i.path, source, sent)}${taken}.`,
            images: [{ mediaType: sent.mediaType, hash: sent.hash, ...(sent.data ? { data: sent.data } : {}), path: i.path }],
          };
        }
        if (entry.type === 'application/pdf') {
          return { content: `The PDF ${i.path}.`, document: { mediaType: 'application/pdf', hash: entry.hash, name: path.split('/').pop(), path: i.path } };
        }
        if (entry.type === 'application/vnd.apple.pkpass') {
          // A Wallet pass (spec §8): what it says, read by annai's own unzip.
          return `The Wallet pass ${i.path}:\n${JSON.stringify(await readPass(new Blob([/** @type {BlobPart} */ (bytes)])), null, 1)}`;
        }
        if (!isTextType(entry.type)) return `${i.path} is a ${entry.type} file, which can't be read as text.`;
        const all = fileText(entry.type, bytes);
        const from = Math.max(0, i.from ?? 0);
        // A booking's file ends with the screens' check, apart from its JSON (checkNote); the piece leaves it room.
        const note = checkNote(scope, path, all);
        const after = note ? `\n${note}` : '';
        const piece = cutAt(all.slice(from), TEXT_MAX - after.length); // never ends inside an emoji: its pair goes whole into the next piece
        const rest = all.length - from - piece.length;
        return `${rest > 0 ? `${piece}\n… ${rest} more characters; read again with from: ${from + piece.length}` : piece}${after}`;
      }),
    },
    {
      name: 'write', group: 'Files',
      description: 'Write a whole file: text, or an object stored as JSON. Records such as plan items and bookings must match their format. A file that is already there is replaced whole, so what you leave out is gone from it: to change part of one, use patch for JSON, such as a plan item, and edit for text.',
      input: { type: 'object', properties: { path: PATH, content: { type: ['string', 'object'] } }, required: ['path', 'content'] },
      /** @param {{ path: string, content: string | object }} i @param {any} call */
      run: async (i, call) => {
        const { scope, path } = where(i.path, call);
        writable(scope, path);
        recordPlace(scope, path);
        /** @type {string[]} */
        const notes = [];
        /** @type {{ path: string, item: any }[]} */
        const gone = [];
        const guard = await guardOf(scope, path, undefined, notes, gone);
        // JSON text (as Gemini writes it) is renamed as the value it is; text that isn't JSON is the format check's.
        let value = i.content;
        try {
          value = typeof value === 'string' && guard ? JSON.parse(value) : value;
        } catch {}
        const renamed = (await ownOf(scope, path))(value, { notes });
        const e = await ws.write(scope, path, renamed === value ? i.content : renamed, { author: 'shiori', guard, ...turnOf(call) }).catch((/** @type {unknown} */ x) => { throw plain(x, i.path); });
        return [`Wrote ${i.path} (${e.size} bytes).`, ...notes, ...await takeOff(scope, gone, call)].join(' ');
      },
    },
    {
      name: 'edit', group: 'Files',
      description: 'Replace text in a text file. old must appear exactly once.',
      input: { type: 'object', properties: { path: PATH, old: { type: 'string' }, new: { type: 'string' } }, required: ['path', 'old', 'new'] },
      /** @param {{ path: string, old: string, new: string }} i @param {any} call */
      run: caseTolerant('edited', async (i, call) => {
        const { scope, path } = where(i.path, call);
        writable(scope, path);
        recordPlace(scope, path);
        const now = await ws.readText(scope, path);
        if (now === undefined) throw new Error(`No file at ${i.path}, so nothing was changed.`);
        const count = (/** @type {string} */ s) => (s ? now.split(s).length - 1 : 0);
        let [old, next] = [i.old, i.new];
        // Text copied from a view that shows "<" as <lt> (her to-do list in the now block, search's TSV rows) is read in that layout, the new text
        // too, when as given it matches nothing and so read it matches once.
        const lt = (/** @type {string} */ s) => s.replaceAll('<lt>', '<');
        if (!count(old) && old.includes('<lt>') && count(lt(old)) === 1) [old, next] = [lt(old), lt(next)];
        const n = count(old);
        if (n === 0) throw new Error(`That text isn't in ${i.path}, so it wasn't changed. read it to see what is.`);
        if (n > 1) throw new Error(`That text appears ${n} times in ${i.path}, so it wasn't changed. Give more of it, so it appears once.`);
        /** @type {string[]} */
        const notes = [];
        /** @type {{ path: string, item: any }[]} */
        const gone = [];
        await ws.write(scope, path, now.replace(old, () => next), { author: 'shiori', guard: await guardOf(scope, path, undefined, notes, gone), ...turnOf(call) }).catch((/** @type {unknown} */ x) => { throw plain(x, i.path); });
        return [`Edited ${i.path}.`, ...notes, ...await takeOff(scope, gone, call)].join(' ');
      }),
    },
    {
      name: 'patch', group: 'Files',
      description: 'Change part of a JSON file, such as a plan item or a booking, with a JSON Merge Patch: given keys replace, null removes, and a key ending in "+" appends to a list.',
      input: { type: 'object', properties: { path: PATH, changes: { type: 'object' } }, required: ['path', 'changes'] },
      /** @param {{ path: string, changes: object }} i @param {any} call */
      run: caseTolerant('patched', async (i, call) => {
        const { scope, path } = where(i.path, call);
        writable(scope, path);
        recordPlace(scope, path);
        // Her short names for files start with her first one (names.js): no write of an empty file first.
        /** @type {string[]} */
        const notes = [];
        const changes = (await ownOf(scope, path))(i.changes, { append: true, notes });
        /** @type {{ path: string, item: any }[]} */
        const gone = [];
        await ws.patch(scope, path, changes, { author: 'shiori', append: true, create: path === NAMES_FILE, guard: await guardOf(scope, path, changes, notes, gone), ...turnOf(call) }).catch((/** @type {unknown} */ x) => { throw plain(x, i.path); });
        return [`Patched ${i.path}.`, ...notes, ...await takeOff(scope, gone, call)].join(' ');
      }),
    },
    {
      // Plan ahead, part 3 (§5.4): the traveller's Go here instead, as her tool, over the same function (swapPlace). Koe has none: its view holds no
      // other places, and a place's change is Kokoro's.
      name: 'swap_place', group: 'Files',
      description: 'Switch a plan item to one of its other places. A plan item may carry "alternatives": other places for it, each with its title, place, why, dated hours and maybe its own piece (the prepare-a-day skill writes them). Asked what else there is, read the item: its other places come first. Asked to find more for an item with a place and no booking, add new ones with patch and "alternatives+": the item keeps its own place and time; "alternatives" alone replaces them all. The one you name takes the item\'s title, place, why, hours, piece and notes, and the item\'s own go into the list where it was, so the same call with the old title switches back; the time stays. Use it when the user picks one, or says the planned place is closed or full: then switch without asking first (one tap switches back) to the one that fits best, looking its hours up first if not checked today and you can, and say which. A place with coordinates gets annai\'s arrival and its piece there before the item\'s end, and the directions; one with no coordinates, its piece at the item\'s start, or not said by itself if it is switched to 2 minutes or more after the start.',
      input: { type: 'object', properties: { path: PATH, to: { type: 'string', description: "the other place's title, or its place's name" } }, required: ['path', 'to'] },
      /** @param {{ path: string, to: string }} i @param {any} call */
      run: caseTolerant('switched', async (i, call) => {
        const { scope, path } = where(i.path, call);
        writable(scope, path);
        const to = String(i.to ?? '');
        try {
          const { before, after } = await swapPlace(ws, scope, path, { to }, { author: 'shiori', ...turnOf(call) });
          return `Switched ${i.path} to "${after.title}"; "${before.title}" is among its other places now.`;
        } catch (e) {
          if (!(e instanceof SwapRefused)) throw plain(e, i.path);
          const named = (/** @type {{ title: string, place: string }[]} */ xs, withPlace = false) => xs.map((x) => `"${x.title}"${withPlace && x.place ? ` (${x.place})` : ''}`).join(', ');
          if (e.code === 'ambiguous') throw new Error(`${i.path} has more than one other place called "${to}": ${named(e.others, true)}. Name the place.`);
          throw new Error(e.others.length ? `${i.path} has no other place called "${to}". Its other places: ${named(e.others)}.` : `${i.path} has no other places, so nothing was changed.`);
        }
      }),
    },
    {
      name: 'search', group: 'Files',
      description: 'Find text in the text files under a folder (all of /trip and /me by default), as TSV: path, line, text. Not case-sensitive.',
      input: { type: 'object', properties: { query: { type: 'string', minLength: 1 }, path: PATH }, required: ['query'] },
      /** @param {{ query: string, path?: string }} i @param {any} call */
      run: async (i, call) => {
        const q = i.query.toLowerCase();
        /** @type {any[][]} */
        const hits = [];
        for (const f of await filesUnder(i.path ?? '/', call)) {
          if (!isTextType(f.type) || hits.length >= 50) continue;
          const got = await ws.read(f.scope, f.path);
          const text = got ? fileText(f.type, got.bytes) : '';
          text.split('\n').forEach((line, n) => {
            if (hits.length < 50 && line.toLowerCase().includes(q)) hits.push([f.shown, n + 1, line.trim().slice(0, 200)]);
          });
        }
        return hits.length ? tsv(['path', 'line', 'text'], hits) : `Nothing matches "${i.query}".`;
      },
    },
    {
      name: 'delete', group: 'Files',
      description: 'Delete a file. Its history is kept, so the user can restore it.',
      input: { type: 'object', properties: { path: PATH }, required: ['path'] },
      /** @param {{ path: string }} i @param {any} call */
      // Not case-tolerant: a delete never takes another file than the one named.
      run: (async (i, call) => {
        const { scope, path } = where(i.path, call);
        writable(scope, path);
        const booking = isBookingPath(scope, path);
        const was = booking || (kindOf(scope) === 'trip' && PLAN_FILE.test(path)) ? await ws.readJSON(scope, path).catch(() => undefined) : undefined;
        try {
          await ws.delete(scope, path, { author: 'shiori', ...turnOf(call) });
        } catch (e) {
          // What is gone is what she wants: a result, not an error she tries again. Only where the path's newest delete in the log is no move: a name
          // the log never had is a slip, and a file moved away is elsewhere.
          const last = e instanceof NotFoundError && (await deletesOf(ws.store, scope)).findLast((x) => x.data?.path === path);
          if (!last || last.data?.moved) throw e;
          return `Nothing at ${i.path}: it is gone already.`;
        }
        // What a plan item or a booking held, as data: what is on after all she can write back whole (a dinner came back with no place and no fixed time).
        // She may delete a booking the user confirmed, but she hears that they had, so she can say so if it was a mistake.
        return `Deleted ${i.path}${was ? `, which held ${JSON.stringify(was)}` : ''}.${booking && was?.status === 'confirmed' ? ' The user had confirmed this booking. If deleting it was a mistake, tell them: its history keeps it, so they can restore it.' : ''}${was && !booking ? await stillBooked(scope, was) : ''}`;
      }),
    },
  ];
  const off = tools.map((t) => annai.tools.register(t));
  return () => off.forEach((fn) => fn());
}

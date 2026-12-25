import { ValidationError, NotFoundError, notJSON } from './workspace.js';
import { t } from './l10n.js';
import { text } from './bytes.js';
import { isDate } from './schema.js';
import { languageSettings } from './languages.js';
import { readAppSettings } from './settings.js';

/** @typedef {import('./types.js').Store} Store @typedef {import('./types.js').ScopeRecord} ScopeRecord @typedef {import('./types.js').Tx} Tx */
/** @typedef {import('./workspace.js').Workspace} Workspace */

export const FORMAT = 1;
export const ME = 'me';
export const SYS = 'sys';
export const SYS_SETTINGS = 'sys:settings';
export const SYS_PLUGINS = 'sys:plugins';
/**
 * A restore whose plugins aren't all here yet (sys:plugins): annai's own that the file listed, by id, each with its name and whether it was on. The import
 * writes it with what it brings (archive.js); LlmService.restorePlugins gets them from annai's catalog, now or once there is a connection, and then it goes.
 */
export const COMING = '/coming.json';
/**
 * Once where what the user handed Shiori while no trip was open waited, outside every trip and outside /me/. Nothing handed goes here now (the open conversation takes
 * it, the draft when nothing else is open): only an Undo whose files have no trip to go back to, and an old backup's import, fill it, and an older annai's files are
 * in it at the first start. waiting.js moves what is here into a chat of its own.
 */
export const SYS_WAITING = 'sys:waiting';
/** This device's own scope: never exported, never imported (see ensureDeviceScope). */
export const SYS_DEVICE = 'sys:device';
/** Secrets that belong to this device alone: backup places' sign-ins, the push relay's cancel tokens, and the links to trips with their token. No archive holds them. @param {string} id */
export const isDeviceSecret = (id) => id.startsWith('backup:') || id.startsWith('push:') || id.startsWith('share:');
/** The secret that holds a trip's link (share-link.js): it goes with the trip. @param {string} scope */
export const linkSecret = (scope) => `share:${scope}`;

/** @param {string} scope @returns {'me'|'trip'|'sys'|'other'} */
export function kindOf(scope) {
  if (scope === ME) return 'me';
  if (scope === SYS || scope.startsWith('sys:')) return 'sys';
  if (scope.startsWith('trip-')) return 'trip';
  return 'other';
}

/** A line the user said: typed (a tap on her choices and files sent too: every msg.user), or heard and not dismissed; a hand-over's copy in another trip (data.from) counts too. What "last talked in" counts. @param {{ type: string, data?: any }} e */
export const talks = (e) => e.type === 'msg.user' || (e.type === 'heard' && !e.data?.dismissed);

/**
 * Where this phone's own log of a trip begins, 0 when all of it is: after the last import's entry whose file wasn't the user's own (archive.js
 * commitImport; the mark it writes after that file's history stands just behind it). Whoever acts on the log, or shows it as this phone's, reads after it; the trip's past (history, stamps, replay, recap, Trace) is read whole. One imported before annai asked has
 * neither (cameFromFile knows it).
 * @param {Tx} t @param {string} scope @returns {Promise<number>}
 */
export const fileEnd = async (t, scope) => (await t.listEvents(scope, { types: ['import'], reverse: true }))
  .find((e) => e.data?.mine === false)?.seq ?? 0;

/**
 * Whether a trip was used here after an entry of its log: a place walked in it, something asked of her there (asks: a line, GPS turned on, files handed
 * to her), or a file of it written or deleted by anyone but annai itself. @param {Tx} t @param {string} scope @param {number} after
 */
export const usedSince = async (t, scope, after) => (await t.listEvents(scope, { after, types: ['location'], limit: 1 })).length > 0 // its own read: a walk is thousands of points
  || (await t.listEvents(scope, { after, types: ['msg.user', 'heard', 'wake', 'file.write', 'file.delete'] }))
    .some((e) => asks(e) || (e.type.startsWith('file.') && e.actor !== 'system'));

/**
 * Whether a trip is someone else's from a file and hasn't been used here (usedSince): till it is, it stays still, as a simulation's is outside its run
 * (live.js), and none of her voice is made for it (voice/ahead.js). One brought in before annai asked whose a file is isn't held back (fileEnd).
 * @param {Store} store @param {ScopeRecord} rec
 */
export const staysStill = async (store, rec) => Boolean(rec.imported && !rec.talked) && store.tx(['events'], 'readonly', async (t) => {
  const end = await fileEnd(t, rec.id);
  return end > 0 && !(await usedSince(t, rec.id, end));
});

/**
 * Whether a trip came in a file that isn't the user's own backup, as far as annai knows: marked so, or, imported before the mark, by its log's import entry.
 * @param {Store} store @param {ScopeRecord} rec
 */
export const cameFromFile = async (store, rec) => Boolean(rec.imported)
  || (await store.tx(['events'], 'readonly', (x) => x.listEvents(rec.id, { types: ['import'] }))).some((e) => e.data?.kind === 'trip' && !e.data.mine);

/** Whether a log entry asked her for something: a line of theirs (talks), or a wake of annai's own (a reminder, new files), never one that only carries a line or her work on. recall cuts the conversation here (except at what came while she worked), and Undo takes back what she changed since the last (plan.js). @param {{ type: string, data?: any }} e */
export const asks = (e) => talks(e) || (e.type === 'wake' && Boolean(e.data?.reasons?.some((/** @type {any} */ w) => !['user', 'heard', 'choice', 'cue', 'note', 'halves', 'restart'].includes(w.kind))));

/**
 * What a trip's record mirrors of its trip.json, so no file is opened to tell which trips matter now: its dates, when they are days on the calendar (the
 * schema's `date`: a write is refused otherwise, but a file that comes in with the archive's import has no such check). Everything that reads a trip's
 * dates reads them here, so a date that is no date reads as none and nothing that draws or compares a date meets one. @param {unknown} trip @returns {{ start?: string, end?: string }}
 */
export function tripMirror(trip) {
  const t = /** @type {any} */ (trip);
  /** @type {{ start?: string, end?: string }} */
  const out = {};
  for (const k of /** @type {const} */ (['start', 'end'])) if (typeof t?.[k] === 'string' && isDate(t[k])) out[k] = t[k];
  return out;
}

/** A sortable, collision-resistant id: "<prefix>-<time base36><8 random base36>". @param {string} prefix */
export function newId(prefix) {
  let r = '';
  for (const b of crypto.getRandomValues(new Uint8Array(8))) r += (b % 36).toString(36);
  return `${prefix}-${Date.now().toString(36)}${r}`;
}

/** A draft's stored name until its first line names it (chats.js); the screens show it in theirs. */
export const DRAFT_TITLE = /* en */ 'New conversation';
/** A trip's to-do list, Shiori's (spec §4.3): what is still open in it with no time, in her now block whole at every request. */
export const TODO_FILE = '/todo.md';

/** A new install's profile: no Language line, as the Languages setting says which (spec §10.9). */
/* en */
const PROFILE = '# Profile\n\n- What to call me:\n- Units:\n- Preferences:\n';
/** What every install before wrote as its profile. A profile that is still exactly this follows the update, as an unedited personality does (agent/personalities.js). */
/* en */
const OLD_PROFILE = '# Profile\n\n- What to call me:\n- Language: English\n- Units:\n- Preferences:\n';
/** That default's Language line, one line with its end: trailing spaces and a CRLF are allowed, nothing looser. */
const OLD_LANGUAGE = /^- Language: English *\r?\n?$/;

/**
 * The profile's line for what to call the user (Settings → Shiori, a Share): a dash or a star, the label (any case, bold as markdown has it), the name
 * (trimmed where read), the line's end. No spaces matched beside the lazy name: that took minutes on a long run of spaces when the line didn't match.
 */
const CALL_ME = /^([ \t]*[-*][ \t]*(?:what to call me[ \t]*:|\*\*what to call me(?:[ \t]*:\*\*|\*\*[ \t]*:)))(.*?)(\r?\n)?$/i;

/** A name on one line: white space becomes one space, but the ideographic one is part of a name (山田　太郎). @param {string} text */
const oneLine = (text) => text.replace(/[^\S\u3000]+/g, ' ').trim();

/** What its first such line says, '' for nothing. @param {string} profile */
export const callMeOf = (profile) => profile.split(/(?<=\n)/).map((l) => CALL_ME.exec(l)?.[2].trim()).find((v) => v !== undefined) ?? '';

/** The profile with that line saying name: the first set in place (emptied, its label stays), any other removed, or one added at the end; every other byte stays. @param {string} profile @param {string} name */
export function withCallMe(profile, name) {
  const lines = profile.split(/(?<=\n)/);
  const at = lines.flatMap((l, i) => (CALL_ME.test(l) ? [i] : []));
  const clean = oneLine(name);
  const end = profile.includes('\r\n') ? '\r\n' : '\n';
  /* en */
  if (!at.length) return clean ? `${profile}${profile && !profile.endsWith('\n') ? end : ''}- What to call me: ${clean}${end}` : profile;
  const m = /** @type {RegExpExecArray} */ (CALL_ME.exec(lines[at[0]]));
  lines[at[0]] = `${m[1]}${clean ? ` ${clean}` : ''}${m[3] ?? ''}`;
  for (const i of at.slice(1)) lines[i] = '';
  return lines.join('');
}

/** Sets it as the user's own edit (a warm conversation takes it: agent/context.js), in the profile's lock; a profile that is gone gets the line alone. @param {Workspace} ws @param {string} name */
export async function saveCallMe(ws, name) {
  try {
    await ws.update(ME, '/profile.md', (now) => withCallMe(now, name), { author: 'user' });
  } catch (e) {
    if (!(e instanceof NotFoundError)) throw e;
    if (withCallMe('', name)) await ws.write(ME, '/profile.md', withCallMe('', name), { author: 'user' });
  }
}

/** Who made a trip from someone's Share (its madeBy), outside text, to show as text; '' for none. @param {{ madeBy?: unknown }} rec */
export const madeByOf = (rec) => (typeof rec.madeBy === 'string' ? oneLine(rec.madeBy) : '');

/**
 * A scope's title as the screens show it: "me" and the system scopes by their id, in the screens' language (the stored title is
 * annai's English, written once when the scope was made); a trip by the title its user gave it. @param {{ id: string, title: string }} rec
 */
export function scopeTitle(rec) {
  switch (rec.id) {
    case ME: return t`Me`;
    case SYS: return t`System log`;
    case SYS_SETTINGS: return t`Settings`;
    case SYS_PLUGINS: return t`Plugins`;
    case SYS_DEVICE: return t`This device`;
    case SYS_WAITING: return t`Waiting with Shiori`;
    default: return rec.title === DRAFT_TITLE ? t`New conversation` : rec.title;
  }
}

/**
 * Creates "me" and the system scopes if they are missing. @param {Workspace} ws @param {{ locale?: string }} [o]
 *   locale: the browser's language, which the languages are until the user picks (languageSettings); none given reads as en-US
 */
export async function ensureBaseScopes(ws, { locale } = {}) {
  const now = ws.now();
  /** @type {[string, ScopeRecord['kind'], string][]} */
  /* en */
  const base = [[ME, 'me', 'Me'], [SYS, 'sys', 'System log'], [SYS_SETTINGS, 'sys', 'Settings'], [SYS_PLUGINS, 'sys', 'Plugins'], [SYS_WAITING, 'sys', 'Waiting with Shiori']];
  const made = await ws.store.tx(['scopes'], 'readwrite', async (t) => {
    /** @type {string[]} */
    const created = [];
    for (const [id, kind, title] of base) {
      if (!(await t.getScope(id))) {
        await t.putScope({ id, kind, title, status: 'active', created: now, updated: now, format: FORMAT });
        created.push(id);
      }
    }
    return created;
  });
  if (made.includes(ME)) {
    await ws.write(ME, '/profile.md', PROFILE, { author: 'user' });
    await ws.write(ME, '/memory.md', /* en */ '# Memory\n', { author: 'user' });
  } else {
    try {
      const profile = await ws.readText(ME, '/profile.md');
      // Nobody changed it: its "Language: English" would be a second answer, beside the Languages setting's. Any other profile is the user's,
      if (profile === OLD_PROFILE) await ws.write(ME, '/profile.md', PROFILE, { author: 'system' });
      else if (profile) {
        // but for that line where the languages she is told of (their pick, else the phone's: languageSettings, as the Languages section names them)
        // hold no English (the user's pick, 2026-11-14: "Drop it when it contradicts"); every other byte stays.
        const lines = profile.split(/(?<=\n)/);
        const kept = lines.filter((l) => !OLD_LANGUAGE.test(l));
        if (kept.length < lines.length) {
          const { spoken } = languageSettings(await readAppSettings(ws), locale);
          if (!spoken.some((l) => l.id === 'en')) await ws.write(ME, '/profile.md', kept.join(''), { author: 'system' });
        }
      }
    } catch {
      // A tidy-up must not stop annai opening (a full phone, a missing text): the profile stays as it is, and the next start tries again.
    }
  }
}

/**
 * This device's own scope, made on first use: what annai keeps about this device alone, such as
 * where it backs up to (spec §12.4). Exports leave it out and imports skip it, so a restored backup
 * can never make two devices one.
 * @param {Store} store @param {number} [now]
 */
export async function ensureDeviceScope(store, now = Date.now()) {
  await store.tx(['scopes'], 'readwrite', async (t) => {
    if (!(await t.getScope(SYS_DEVICE))) {
      await t.putScope({ id: SYS_DEVICE, kind: 'sys', title: /* en */ 'This device', status: 'active', created: now, updated: now, format: FORMAT });
    }
  });
}

/**
 * A new trip: a name is enough. Shiori starts one for a hand-over as hers (the bookings-and-trips design), its first entries carrying it.
 * @param {Workspace} ws
 * @param {{ title: string, start?: string, end?: string, places?: string[], timezones?: string[] }} trip
 * @param {{ author?: 'user' | 'shiori' | 'system', handover?: string, draft?: boolean }} [o] author: who starts it (the user, unless Shiori or annai did); handover: the hand-over she started it for;
 *   draft: the standing draft (chats.js), unless one is there already, whose id it then gives
 * @returns {Promise<string>} the new scope id
 */
export async function createTrip(ws, { title, start, end, places, timezones }, o = {}) {
  const clean = (title ?? '').trim();
  if (!clean) throw new ValidationError('/trip.json', [/* en */ '$.title: is required']);
  const now = ws.now();
  const id = newId('trip');
  const tripId = newId('t');
  const author = o.author ?? 'user';
  const handover = o.handover ? { handover: o.handover } : {};
  const had = await ws.store.tx(['scopes', 'events'], 'readwrite', async (t) => {
    const draft = o.draft ? (await t.listScopes()).find((s) => s.draft) : null;
    if (draft) return draft.id;
    await t.putScope({ id, kind: 'trip', title: clean, status: 'active', created: now, updated: now, format: FORMAT, tripId, ...tripMirror({ start, end }), talked: null, ...(o.draft ? { draft: /** @type {const} */ (true) } : {}) });
    await t.appendEvent(id, { ts: now, type: 'scope.create', actor: author, data: { title: clean, ...handover } });
    return null;
  });
  if (had) return had;
  try {
    const record = { id: tripId, title: clean, ...(start ? { start } : {}), ...(end ? { end } : {}), places: places ?? [], ...(timezones?.length ? { timezones } : {}), party: [] };
    await ws.write(id, '/trip.json', record, { author, ...handover });
    await ws.write(id, '/memory.md', /* en */ '# Trip memory\n', { author, ...handover });
  } catch (e) {
    await ws.store.tx(['scopes', 'files', 'events'], 'readwrite', (t) => t.deleteScope(id));
    throw e;
  }
  return id;
}

/** The trips and chats, newest change first, and the standing draft apart: it is no conversation until it is used. @param {Store} store */
export async function listTrips(store) {
  const all = await store.tx(['scopes'], 'readonly', (t) => t.listScopes());
  const trips = all.filter((s) => s.kind === 'trip' && !s.draft).sort((a, b) => b.updated - a.updated);
  return { active: trips.filter((s) => s.status === 'active'), archived: trips.filter((s) => s.status === 'archived'), draft: all.find((s) => s.kind === 'trip' && s.draft)?.id ?? null };
}

/** @param {Store} store @param {string} id @param {'active'|'archived'} status */
export async function setTripStatus(store, id, status, now = Date.now()) {
  await store.tx(['scopes', 'events'], 'readwrite', async (t) => {
    const rec = await t.getScope(id);
    if (!rec || rec.kind !== 'trip') throw new Error(/* en */ `trip ${id} doesn't exist`);
    await t.putScope({ ...rec, status, updated: now });
    await t.appendEvent(id, { ts: now, type: status === 'archived' ? 'scope.archive' : 'scope.unarchive', actor: 'user' });
  });
}

/**
 * Removes a trip from this device for good: its record, files, history and link, and every stored
 * content nothing else uses, so its space comes back at once (spec §4.9). One transaction:
 * all of it goes, or none of it.
 * @param {Store} store @param {string} id @param {number} [now]
 * @returns {Promise<{ title: string, bytes: number }>} bytes: the size of the content removed
 */
export async function removeTrip(store, id, now = Date.now()) {
  return store.tx(['scopes', 'files', 'events', 'blobs', 'secrets'], 'readwrite', async (t) => {
    const rec = await t.getScope(id);
    if (!rec || rec.kind !== 'trip') throw new NotFoundError(`trip ${id}`);
    await t.deleteScope(id);
    await t.deleteSecret(linkSecret(id));
    const bytes = await freeUnused(t);
    await t.appendEvent(SYS, { ts: now, type: 'trip.remove', actor: 'user', data: { title: rec.title, bytes } });
    return { title: rec.title, bytes };
  });
}

/**
 * Deletes every stored content no file and no log entry names, through the indexes of what they
 * name: no log is read in full (spec §4.9). @param {Tx} t @returns {Promise<number>} the bytes freed
 */
async function freeUnused(t) {
  let bytes = 0;
  for (const b of await t.listBlobs()) {
    if (await t.blobInUse(b.hash)) continue;
    await t.deleteBlob(b.hash);
    bytes += b.size;
  }
  return bytes;
}

/**
 * Removes files and log entries left under a scope that no longer exists, and the content only
 * they named. A request that ignored Stop can finish after its trip was removed and log itself
 * there; annai runs this as it starts, so removing still means removing (spec §4.9).
 * @param {Store} store @param {number} [now]
 * @returns {Promise<{ scopes: number, bytes: number }>} scopes: how many removed scopes had something left
 */
export async function removeLeftovers(store, now = Date.now()) {
  return store.tx(['scopes', 'files', 'events', 'blobs'], 'readwrite', async (t) => {
    const known = new Set((await t.listScopes()).map((s) => s.id));
    const left = (await t.scopesWithData()).filter((id) => !known.has(id));
    if (!left.length) return { scopes: 0, bytes: 0 };
    for (const id of left) await t.deleteScope(id);
    const result = { scopes: left.length, bytes: await freeUnused(t) };
    await t.appendEvent(SYS, { ts: now, type: 'leftovers.remove', actor: 'system', data: result });
    return result;
  });
}

/** Log entries that change nothing a Backup holds: a refused read's note (reach.js). */
export const NOTES_ONLY = Object.freeze(['content.refused']);
/** Changes to a trip's status, not to what it holds, and notes: a Backup made before them still has everything (spec §4.9). */
const STATUS_ONLY = new Set(['scope.archive', 'scope.unarchive', ...NOTES_ONLY]);
/** Whether a log entry of this type changes what a Backup holds, as backupState counts. @param {string} type */
export const changesTrip = (type) => !STATUS_ONLY.has(type);

/**
 * Notes a saved Backup on each trip it held (spec §4.9). A scope that isn't a trip, a trip
 * that is gone, and a Backup older than the one already noted are left alone.
 * @param {Store} store @param {Map<string, number>} seqs scope id → the last history entry the Backup holds
 * @param {number} at when it was saved
 */
export async function recordBackup(store, seqs, at) {
  await store.tx(['scopes'], 'readwrite', async (t) => {
    for (const [id, seq] of seqs) {
      const rec = await t.getScope(id);
      if (rec?.kind !== 'trip' || (rec.backup && rec.backup.seq > seq)) continue;
      await t.putScope({ ...rec, backup: { at, seq } });
    }
  });
}

/**
 * When the trip was last backed up, and whether it changed after that (spec §4.9).
 * @param {Store} store @param {string} id
 * @returns {Promise<{ at: number | null, changed: boolean }>} at is null when it never was
 */
export async function backupState(store, id) {
  return store.tx(['scopes', 'events'], 'readonly', async (t) => {
    const backup = (await t.getScope(id))?.backup;
    if (!backup) return { at: null, changed: true };
    if ((await t.lastSeq(id)) <= backup.seq) return { at: backup.at, changed: false }; // the usual case: one key read
    // The first entry after the backup that is a change is enough to know, not every one after it.
    const [change] = await t.listEvents(id, { after: backup.seq, notTypes: [...STATUS_ONLY], limit: 1 });
    return { at: backup.at, changed: Boolean(change) };
  });
}

/** Keeps each trip scope's title and dates equal to its trip.json's; a file with no title keeps the record's. @param {Workspace} ws */
export function syncTripTitles(ws) {
  return ws.onChange(async ({ op, scope, path }) => {
    if (op === 'write' && kindOf(scope) === 'trip' && path === '/trip.json') await mirrorTrip(ws, scope);
  });
}

/** @param {Workspace} ws @param {string} scope */
async function mirrorTrip(ws, scope) {
  const trip = await ws.readJSON(scope, '/trip.json').catch(notJSON); // a failed read says nothing of its dates: the record stays, and the next start looks again
  await ws.store.tx(['scopes'], 'readwrite', async (t) => {
    const rec = await t.getScope(scope);
    const next = rec && mirrored(rec, trip);
    if (next) await t.putScope(next);
  });
}

/**
 * The record with trip.json's title and dates, or null when it has them already; a file with no title in words keeps the record's. Either title is at most the
 * 200 characters a trip's format takes (TRIP_SCHEMA): what came in a file can be of any length, and home and every head show it.
 * @param {ScopeRecord} rec @param {unknown} trip
 */
function mirrored(rec, trip) {
  const given = /** @type {any} */ (trip)?.title;
  const title = [...((typeof given === 'string' && given.trim()) || rec.title).slice(0, 400)].slice(0, 200).join(''); // 400: a character is at most two of a string's units
  const dates = tripMirror(trip);
  const { start: _s, end: _e, ...rest } = rec;
  const next = { ...rest, ...dates, title };
  return next.title !== rec.title || next.start !== rec.start || next.end !== rec.end ? next : null;
}

/** The types of the user's lines, typed or heard (talks), as the log's type index is asked for them. */
const SAID = Object.freeze(['msg.user', 'heard']);

/** When the user last talked in a trip, or in `me`, from its log; null when nobody has (what came in someone else's file isn't theirs). @param {Store} store @param {string} scope @returns {Promise<number | null>} */
export async function lastTalked(store, scope) {
  const lines = await store.tx(['events'], 'readonly', async (t) => t.listEvents(scope, { types: [...SAID], reverse: true, after: await fileEnd(t, scope) }));
  return lines.find(talks)?.ts ?? null;
}

/**
 * How many lines the user said in a trip (talks: a heard line set aside is nobody's), counted up to `upTo`: what lights its card on home (the
 * trip-colour design). It reads the log's lines of those types forward, `upTo` entries a read, until it has counted `upTo` or none is left: a trip with
 * thousands of lines costs its first `upTo` said and the ones set aside among them, rounded up to a whole read (79 said, then 1000 set aside: 14 reads of
 * 80). A read is always `upTo` entries, never what is still wanted: that shrinks to one entry near the top, and then each of the ones set aside after it
 * is a read of its own (999 for that trip). @param {Store} store @param {string} scope @param {number} upTo no more is needed: the top step of home's card
 * @returns {Promise<number>}
 */
export const linesSaid = (store, scope, upTo) => store.tx(['events'], 'readonly', async (t) => {
  let said = 0;
  let after = await fileEnd(t, scope); // the lines of a file's maker light nothing here
  for (;;) {
    const batch = await t.listEvents(scope, { types: [...SAID], after, limit: upTo });
    said += batch.filter(talks).length;
    if (said >= upTo || batch.length < upTo) return Math.min(said, upTo); // enough, or none left
    after = batch[batch.length - 1].seq;
  }
});

/**
 * Fills the mirror on records without it (released copies, some archives), archived too. The talked key says it was done; only this writes it on a record
 * without one, so a run that failed halfway is finished by the next. A filled record is checked against its trip.json, every trip's read in one
 * transaction, and written only where it differs (the heal for a date edit whose mirror failed): with hundreds of chats, a start costs no transaction per chat.
 * @param {Workspace} ws
 */
export async function backfillTrips(ws) {
  const { store } = ws;
  const trips = (await store.tx(['scopes'], 'readonly', (t) => t.listScopes())).filter((s) => s.kind === 'trip');
  const filled = trips.filter((s) => 'talked' in s);
  // A read that fails says nothing of the dates: those records wait for the next start.
  const files = filled.length ? await store.tx(['files', 'blobs'], 'readonly', async (t) => {
    /** @type {Map<string, unknown>} */
    const out = new Map();
    for (const s of filled) {
      const f = await t.getFile(s.id, '/trip.json');
      const b = f && (await t.getBlob(f.hash));
      if (f && !b) continue; // its content is missing: nothing said of its dates
      try {
        out.set(s.id, b ? JSON.parse(text(new Uint8Array(b.data))) : undefined);
      } catch {
        out.set(s.id, null); // not JSON: an answer, as notJSON reads it
      }
    }
    return out;
  }).catch(() => null) : null;
  if (files) {
    for (const s of filled) {
      if (!files.has(s.id) || !mirrored(s, files.get(s.id))) continue;
      await store.tx(['scopes'], 'readwrite', async (t) => {
        const rec = await t.getScope(s.id);
        const next = rec && mirrored(rec, files.get(s.id));
        if (next) await t.putScope(next);
      }).catch(() => {});
    }
  }
  for (const s of trips.filter((x) => !('talked' in x))) {
    const trip = await ws.readJSON(s.id, '/trip.json').catch(notJSON);
    const talked = await lastTalked(store, s.id);
    await store.tx(['scopes'], 'readwrite', async (t) => {
      const rec = await t.getScope(s.id);
      if (rec && !('talked' in rec)) await t.putScope({ ...(mirrored(rec, trip) ?? rec), talked });
    });
  }
}

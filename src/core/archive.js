import { ZipWriter, ZipReader } from './zip.js';
import { encrypt, decrypt, isEncrypted, fromText } from './archive-crypto.js';
import { sha256Hex } from './hash.js';
import { utf8, text, ownBuffer } from './bytes.js';
import { isCompressedType, normPath, freeName, isGivenFile } from './paths.js';
import { validate } from './schema.js';
import { Workspace } from './workspace.js';
import { ME, SYS, SYS_SETTINGS, SYS_PLUGINS, COMING, SYS_DEVICE, SYS_WAITING, FORMAT, TODO_FILE, newId, isDeviceSecret, linkSecret, backfillTrips, talks, tripMirror } from './scopes.js';
import { isPhotoType } from './photos.js';
import { readPhotoMeta, stripMetadata, sniffImageType, sniffMediaType } from './photo-meta.js';
import { blobsOf, isName } from './events.js';
import { dayIn, deviceZone } from './time.js';
import { t, plural } from './l10n.js';
import { list } from './intl.js';
import { WATCH_DIR } from './live/watches.js';
import { BREAKS } from './tsv.js';
import { MAIL, readMail } from './mail.js';
import { AHEAD_DIR } from './voice/ahead.js';
import { DIR as PACK_DIR, LOOKUPS } from './pack/download.js';
import { keyAddresses, keyOwner, originsIn } from './key-addresses.js';
import { OFFICIAL_IDS } from './official-names.js';
import { forgetWith } from './forget.js';
import { providerOf } from './llm/config.js';
import { descOrigins } from './llm/provider-desc.js';
import { fileRows, readTripFiles } from './trip-files.js';

/**
 * @typedef {import('./types.js').Store} Store
 * @typedef {import('./types.js').ScopeRecord} ScopeRecord
 * @typedef {import('./types.js').EventRecord} EventRecord
 * @typedef {{ history: boolean, memory: boolean, photos: boolean }} Include
 * @typedef {{ dir: string, record: ScopeRecord, events?: string }} ManifestScope
 * @typedef {import('./types.js').PhotoMeta} PhotoMeta
 * @typedef {{ name: string, scope: string, path: string, hash: string, size: number, type: string,
 *   author: string, source?: string, meta?: PhotoMeta, created: number, modified: number }} ManifestFile
 * @typedef {(file: { path: string, type: string, meta?: PhotoMeta }, bytes: Uint8Array) =>
 *   Promise<{ bytes: Uint8Array, type: string, width?: number, height?: number } | null>} PhotoConvert
 *   Encodes a photo for a Share (in browsers, with the ingest settings); null when it can't.
 * @typedef {{ format: number, app: string, kind: 'trip'|'everything', created: number, include: Include,
 *   encrypted: boolean, scopes: ManifestScope[], files: ManifestFile[],
 *   blobs: { name: string, hash: string, type: string, size: number }[],
 *   extras: { name: string, hash: string }[], secrets?: string, keys?: string[] }} Manifest
 *   secrets: the entry the API keys are in; keys: of everything, whose keys the device had, by their ids alone (none before 2026-12-25), so an import
 *   can say which to type again
 * @typedef {{ manifest: Manifest, encrypted: boolean, zip: ZipReader, events: Map<string, EventRecord[]> }} OpenedArchive
 *   encrypted: the file was, and its passphrase opened it (peekArchive), never what its manifest says of itself;
 *   zip: the archive's entries, read on demand; events: each scope's history log, parsed and checked, by entry name
 *   (empty after peekArchive: importArchive reads the logs it needs)
 */

export const ARCHIVE_FORMAT = 1;
export const MANIFEST_NAME = 'annai-archive.json';

/** Export presets (spec §12.2). */
export const PRESETS = Object.freeze({
  backup: Object.freeze({ history: true, memory: true, photos: true }),
  share: Object.freeze({ history: false, memory: false, photos: true }),
  link: Object.freeze({ history: false, memory: false, photos: false }),
});

/**
 * Whether an export counts as backing its trips up: a Backup with everything ticked (spec §4.9).
 * A Share leaves out the conversation and the history.
 * @param {Include} include @param {boolean} share
 */
export function isFullBackup(include, share) {
  return !share && include.history && include.memory && include.photos;
}

/**
 * An export's failure, as data a backup's hold keeps (backup.js): its screens' words are archiveWords'.
 * @typedef {{ code: 'keys-plain' | 'nothing' | 'changed' } | { code: 'unbuildable', why: string } | { code: 'content-missing', path: string }} ArchiveSaid
 */

/** The codes archiveWords knows. */
export const ARCHIVE_CODES = new Set(['keys-plain', 'nothing', 'changed', 'unbuildable', 'content-missing']);

/** An export's failure in the screens' words, from its data. @param {ArchiveSaid} s */
export function archiveWords(s) {
  if (s.code === 'unbuildable') return t`annai couldn't build a file it could open again: ${s.why}`;
  if (s.code === 'content-missing') return t`The content of ${s.path} is missing from storage, so it can't be exported.`;
  if (s.code === 'changed') return t`Something on this device changed while exporting, so nothing was exported. Try again.`;
  return s.code === 'nothing' ? t`There is nothing to export.` : t`API keys can only be included in an encrypted backup of everything.`;
}

export class ArchiveError extends Error {
  /**
   * @param {string} message in annai's English, as a log (a backup's, backup.js) or a model may read it
   * @param {{ shown?: string, said?: ArchiveSaid, newer?: boolean }} [o] shown: the screens' words (the shown rule), else said's;
   *   said: what an export's failure was, which a hold keeps; newer: the file was made by a newer annai
   */
  constructor(message, { shown, said, newer = false } = {}) {
    super(message);
    this.name = /* en */ 'ArchiveError';
    this.shown = shown ?? (said ? archiveWords(said) : undefined);
    this.said = said;
    this.newer = newer;
  }
}

export class NeedsPassphraseError extends ArchiveError {
  constructor() {
    super(/* en */ 'This file is encrypted. Enter its passphrase to open it.', { shown: t`This file is encrypted. Enter its passphrase to open it.` });
    this.name = /* en */ 'NeedsPassphraseError';
  }
}

/** @type {Record<string, string>} */
const DIRS = { [ME]: 'me', [SYS]: 'system/log', [SYS_SETTINGS]: 'system/settings', [SYS_PLUGINS]: 'system/plugins', [SYS_WAITING]: 'system/waiting' };
const dirFor = (/** @type {string} */ id) => DIRS[id] ?? `trips/${id}`;

/** What Shiori keeps for herself in a trip (spec §12.2, Memory): her memory of it and her to-do list, both in her context. */
const KEEPS = ['/memory.md', TODO_FILE];

const HASH = { type: 'string', pattern: '^[0-9a-f]{64}$' };
const SIZE = { type: 'integer', minimum: 0 };
/** A moment, within what a Date holds (±8.64e15 ms, ECMA-262): beyond it Intl throws, and home places every row by its record's and its lines' times. */
const TIME = { type: 'number', minimum: -8.64e15, maximum: 8.64e15 };
const TEXT = { type: 'string' };
const PHOTO_META = {
  type: 'object',
  additionalProperties: false,
  properties: {
    width: { type: 'integer', minimum: 1 }, height: { type: 'integer', minimum: 1 }, taken: { type: 'string', maxLength: 40 },
    place: { type: 'object', required: ['lat', 'lng'], additionalProperties: false, properties: { lat: { type: 'number', minimum: -90, maximum: 90 }, lng: { type: 'number', minimum: -180, maximum: 180 } } },
    original: { type: 'boolean' },
  },
};
/** Formats every current browser shows. A Share converts the others (§12.2). */
const PORTABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

/** Everything an archive says about itself is checked, not just the bytes it carries. */
const MANIFEST_SCHEMA = {
  type: 'object',
  required: ['format', 'app', 'kind', 'created', 'include', 'scopes', 'files', 'blobs', 'extras'],
  properties: {
    format: { type: 'integer', minimum: 1 },
    app: TEXT,
    kind: { enum: ['trip', 'everything'] },
    created: TIME,
    include: { type: 'object', properties: { history: { type: 'boolean' }, memory: { type: 'boolean' }, photos: { type: 'boolean' } } },
    encrypted: { type: 'boolean' },
    secrets: TEXT,
    keys: { type: 'array', items: TEXT },
    scopes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['dir', 'record'],
        properties: {
          dir: TEXT,
          events: TEXT,
          record: {
            type: 'object',
            required: ['id', 'kind', 'title', 'status', 'created', 'updated', 'format'],
            properties: {
              id: { type: 'string', minLength: 1 }, kind: { enum: ['me', 'trip', 'sys'] }, title: TEXT,
              status: { enum: ['active', 'archived'] }, created: TIME, updated: TIME, format: { type: 'integer', minimum: 1 }, tripId: TEXT,
            },
          },
        },
      },
    },
    files: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'scope', 'path', 'hash', 'size', 'type', 'author', 'created', 'modified'],
        properties: { name: TEXT, scope: TEXT, path: TEXT, hash: HASH, size: SIZE, type: TEXT, author: TEXT, created: TIME, modified: TIME, source: TEXT, meta: PHOTO_META },
      },
    },
    blobs: { type: 'array', items: { type: 'object', required: ['name', 'hash', 'type', 'size'], properties: { name: TEXT, hash: HASH, type: TEXT, size: SIZE } } },
    extras: { type: 'array', items: { type: 'object', required: ['name', 'hash'], properties: { name: TEXT, hash: HASH } } },
  },
};

/** One line of a history log. Its number is at most 2^52, half of what a number counts one by one: the other half is for what is written after it. */
const EVENT_SCHEMA = {
  type: 'object',
  required: ['seq', 'ts', 'type', 'actor'],
  properties: { seq: { type: 'integer', minimum: 1, maximum: 2 ** 52 }, ts: TIME, at: TIME, type: { type: 'string', minLength: 1 }, actor: TEXT, refs: { type: 'array', items: TEXT } },
};

/**
 * Builds an archive of one trip or of everything (spec §12.1–12.2).
 * @param {Store} store
 * @param {{ kind: 'trip'|'everything', scopes?: string[], include: Include, secrets?: boolean,
 *   passphrase?: string, iterations?: number, app: string, now?: number, share?: { places: boolean, convert?: PhotoConvert, madeBy?: string, link?: boolean } }} opts
 *   share: this is a Share (§12.2): no reminders, travel party or voice recordings go (older versions in History, when asked for, hold
 *   the first two); photos go only as encoded copies, without older versions; unless places is true, nothing says where
 *   anything was, whatever include.history says; madeBy: who made it, for "Show who made it", on the copy's record alone; link: a link's,
 *   where no offline pack goes, Photos unticked leaves out the trip's photos, and an image Files lists goes (a ticket's screenshot), save one waiting to be read.
 * @returns {Promise<{ blob: Blob, filename: string, manifest: Manifest, skipped: string[], withPhotos: string[], seqs: Map<string, number> }>}
 *   skipped: photos left out of a Share because their location couldn't be removed; withPhotos: the mails left out of a Share with Photos or places
 *   unticked, for the photos or videos in them; seqs: scope id → the last history entry the archive holds (empty without history)
 */
export async function exportArchive(store, opts) {
  // Nothing is saved or sent until the archive is whole, so starting again leaves nothing behind. A download's end, Delete for good or a
  // removal can free what the listing named: the export lists again, once (that change has ended by then). A second change fails it.
  const built = (await buildArchive(store, opts)) ?? (await buildArchive(store, opts));
  if (!built) throw new ArchiveError(/* en */ `Something on this device changed while exporting, so nothing was exported. Try again.`, { said: { code: 'changed' } });
  return built;
}

/** One try at exportArchive; null: its listing went stale. @param {Store} store @param {Parameters<typeof exportArchive>[1]} opts @returns {Promise<Awaited<ReturnType<typeof exportArchive>> | null>} */
async function buildArchive(store, opts) {
  const now = opts.now ?? Date.now();
  const noPlaces = Boolean(opts.share && !opts.share.places);
  // A mail goes as it was sent or not at all, with the photos and videos in it: annai writes no mail anew, and they say where they were taken.
  const noPhotoMails = Boolean(opts.share && (!opts.share.places || !opts.include.photos));
  // History is every version of the memory too, and the talk it came from: it never goes without Memory (§12.2).
  const history = opts.include.history && !noPlaces;
  const include = { ...opts.include, history, memory: opts.include.memory || history };
  if (opts.secrets && (opts.kind !== 'everything' || !opts.passphrase)) {
    throw new ArchiveError(/* en */ `API keys can only be included in an encrypted backup of everything.`, { said: { code: 'keys-plain' } });
  }
  // One transaction lists every part, so all are of one moment and no file moves between listings; each log is read at its turn, up to its last number then.
  const scopes = await store.tx(['scopes', 'files', 'events'], 'readonly', async (t) => Promise.all((await t.listScopes()).filter((s) => (opts.kind === 'trip'
    ? s.kind === 'trip' && !s.draft && (opts.scopes ?? []).includes(s.id)
    // This device's own scope never travels (spec §12.4), nor the standing draft, which is no conversation yet; the system log goes only with history.
    : s.id !== SYS_DEVICE && !s.draft && (s.id !== SYS || include.history))).map(async (scope) => ({
    scope,
    // Her voice kept for the plan's pieces (plan ahead, part 5) is made again by each device's own run: never in a Backup, an export or a Share.
    // Its files have no log entries (voice/ahead.js keepClip), so the history needs no filter. A link leaves out the whole offline pack (§11.5),
    // which would take a third of its room: the friend can download a pack of their own. A Share leaves out what the pack was told of names: a stop taken off
    // stands there, and the articles around it, until the first run after a month.
    files: (await t.listFiles(scope.id, '/')).filter((f) => !f.path.startsWith(opts.share?.link ? '/offline/' : AHEAD_DIR) && !(opts.share && f.path.startsWith(LOOKUPS))),
    last: include.history ? await t.lastSeq(scope.id) : 0,
  }))));
  if (!scopes.length) throw new ArchiveError(/* en */ `There is nothing to export.`, { said: { code: 'nothing' } });

  /** @type {Manifest} */
  const manifest = {
    format: ARCHIVE_FORMAT, app: opts.app, kind: opts.kind, created: now, include: { ...include },
    encrypted: Boolean(opts.passphrase), scopes: [], files: [], blobs: [], extras: [],
  };
  const zip = new ZipWriter();
  /** @type {Set<string>} */ const current = new Set();
  /** @type {Set<string>} */ const historic = new Set();
  /** @type {string[]} */ const skipped = [];
  /** @type {string[]} */ const withPhotos = [];
  /** @type {Map<string, number>} */ const seqs = new Map();

  for (const { scope, files, last } of scopes) {
    const dir = dirFor(scope.id);
    // Entries appended since have later numbers. No record: the trip was removed since, and its log with it.
    const events = last ? await store.tx(['scopes', 'events'], 'readonly', async (t) => (await t.getScope(scope.id))
      // The pack's log entries name its content, which History would otherwise bring back (the link above).
      && (await t.listEvents(scope.id, { before: last + 1 })).filter((e) => !(opts.share?.link && String(e.data?.path).startsWith('/offline/'))).map((e) => withoutPhotoMeta(e, include))) : [];
    if (!events) return null;
    // A backup note belongs to the device that made it; the mirror is read again from what comes (backfillTrips).
    const { backup: _, start: _s, end: _e, talked: _t, ...record } = scope;
    // A Share names who made it only as asked, never by a name an import brought; a Backup keeps the record.
    if (opts.share) {
      delete record.madeBy;
      if (opts.share.madeBy) record.madeBy = opts.share.madeBy;
    }
    /** @type {ManifestScope} */
    const ms = { dir, record };
    // The images Files lists, which a link keeps, save one waiting to be read, which is a photo until Shiori says otherwise: asked only for a link, as it
    // reads the trip's bookings and plan.
    const listed = new Set(opts.share?.link ? fileRows(await readTripFiles(new Workspace(store), store, scope.id)).filter((r) => r.became[0].kind !== 'waiting').map((r) => r.path) : []);
    for (const f of files) {
      if (!include.memory && KEEPS.includes(f.path) && scope.kind !== 'sys') continue;
      // Reminders are set for the one who shares: a Backup keeps them, a Share never has them.
      if (opts.share && f.path.startsWith(WATCH_DIR)) continue;
      const stored = await readBlob(store, scope.id, f);
      if (!stored) return null;
      const name = dir + f.path;
      /** @type {Uint8Array} */
      let bytes = opts.share && f.path === '/trip.json' ? withoutParty(stored) : stored;
      if (noPlaces && TEXT_FILE.test(f.path)) bytes = withoutPoints(bytes);
      const hash = bytes === stored ? f.hash : await sha256Hex(bytes);
      // An image is known by its bytes, not by the type it was saved under.
      const sniffed = sniffImageType(bytes);
      if (!include.photos && f.path.startsWith('/files/') && !listed.has(f.path) && (sniffed !== null || f.type.startsWith('image/'))) continue;
      /** @type {{ bytes: Uint8Array, type: string, hash: string, meta?: PhotoMeta }} */
      let out = { bytes, type: f.type, hash, meta: f.meta };
      const image = opts.share ? photoTypeOf(sniffed, f.type) : null;
      if (opts.share && image) {
        const shared = await sharePhoto({ ...f, type: image }, out.bytes, opts.share);
        if (!shared) {
          skipped.push(f.path);
          continue;
        }
        out = { ...shared, hash: shared.bytes === out.bytes ? hash : await sha256Hex(shared.bytes) };
      } else if (noPhotoMails && f.type === MAIL && holdsPicture(bytes)) {
        withPhotos.push(f.path);
        continue;
      } else if (opts.share && !opts.share.places && (sniffMediaType(bytes) !== null || /^(image|video)\//.test(f.type))) {
        // Other images (GIF, TIFF and raw photos, SVG…) and videos can hold a location too: cleaned without re-encoding, or left out.
        const stripped = stripMetadata(bytes, sniffed ?? f.type);
        if (!stripped) {
          skipped.push(f.path);
          continue;
        }
        const { place: _, ...meta } = out.meta ?? {};
        out = { bytes: stripped, type: sniffed ?? f.type, hash: await sha256Hex(stripped), meta: out.meta ? meta : undefined };
      }
      await zip.add(name, out.bytes, { compress: !isCompressedType(out.type), mtime: f.modified });
      manifest.files.push({
        name, scope: scope.id, path: f.path, hash: out.hash, size: out.bytes.byteLength, type: out.type, author: f.author,
        created: f.created, modified: f.modified, ...(f.source ? { source: f.source } : {}), ...validMeta(out.meta),
      });
      current.add(out.hash);
    }
    if (events.length) {
      seqs.set(scope.id, events[events.length - 1].seq);
      const name = `${dir}/.annai/events.jsonl`;
      const body = utf8(events.map((e) => JSON.stringify(e)).join('\n') + '\n');
      await zip.add(name, body, { mtime: now });
      manifest.extras.push({ name, hash: await sha256Hex(body) });
      ms.events = name;
      for (const e of events) for (const h of blobsOf(e)) historic.add(h);
    }
    manifest.scopes.push(ms);
  }

  for (const hash of historic) {
    if (current.has(hash)) continue;
    const rec = await store.tx(['blobs'], 'readonly', (t) => t.getBlob(hash));
    // A record without its bytes (an older annai stored one so) is not stored content.
    if (!(rec?.data instanceof ArrayBuffer)) continue;
    // A Share leaves out older versions of images and videos, and voice recordings kept; Photos unticked, older photos too.
    if (opts.share && (sniffMediaType(new Uint8Array(rec.data)) !== null || /^(audio|image|video)\//.test(rec.type))) continue;
    if (!include.photos && (sniffImageType(new Uint8Array(rec.data)) !== null || rec.type.startsWith('image/'))) continue;
    // A mail left out above, or an older one of its kind, would come back here.
    if (noPhotoMails && rec.type === MAIL && holdsPicture(new Uint8Array(rec.data))) continue;
    const name = `blobs/${hash}`;
    await zip.add(name, new Uint8Array(rec.data), { compress: !isCompressedType(rec.type), mtime: now });
    manifest.blobs.push({ name, hash, type: rec.type, size: rec.size });
  }

  // This device's own sign-ins and tokens stay on it (spec §12.4, §11.6): their screens promise so.
  if (opts.kind === 'everything') manifest.keys = (await store.tx(['secrets'], 'readonly', (t) => t.listSecretIds())).filter((id) => !isDeviceSecret(id));
  if (opts.secrets) {
    const secrets = await store.tx(['secrets'], 'readonly', async (t) => {
      const out = [];
      for (const id of manifest.keys ?? []) out.push({ id, value: await t.getSecret(id) });
      return out;
    });
    const name = 'system/secrets.json';
    const body = utf8(JSON.stringify(secrets));
    await zip.add(name, body, { mtime: now });
    manifest.extras.push({ name, hash: await sha256Hex(body) });
    manifest.secrets = name;
  }

  await zip.add(MANIFEST_NAME, utf8(JSON.stringify(manifest, null, 2)), { mtime: now });
  // Never write a file that can't be opened again: fail here, where the user can still act.
  const problems = validate(MANIFEST_SCHEMA, manifest);
  if (problems.length) {
    const why = problems.join('; ');
    throw new ArchiveError(/* en */ `annai couldn't build a file it could open again: ${why}`, { said: { code: 'unbuildable', why } });
  }
  let blob = zip.finish();
  if (opts.passphrase) blob = await encrypt(blob, opts.passphrase, opts.iterations);
  const title = opts.kind === 'trip' ? scopes[0].scope.title : '';
  return { blob, manifest, skipped, withPhotos, seqs, filename: archiveName({ kind: opts.kind, title, encrypted: Boolean(opts.passphrase), now }) };
}

/** trip.json as a Share carries it: with no one in its travel party. @param {Uint8Array} bytes @returns {Uint8Array} the same bytes when there is none */
function withoutParty(bytes) {
  try {
    const info = JSON.parse(text(bytes));
    return info.party?.length ? utf8(JSON.stringify({ ...info, party: [] }, null, 2) + '\n') : bytes;
  } catch {
    return bytes; // not JSON, which no annai writes there
  }
}

/** A log entry as an archive carries it: a file.delete keeps its `meta` (so a Restore brings the file back) unless Photos is unticked. @param {EventRecord} e @param {Include} include @returns {EventRecord} */
function withoutPhotoMeta(e, include) {
  if (include.photos || e.type !== 'file.delete') return e;
  const { meta: _, ...data } = e.data;
  return { ...e, data };
}

// A position quoted in a trip's text, as a Share without places removes it: the forms matched are in spec §12.2. An encoded bar, %7C,
// also splits a pair: the Wikipedia nearby search annai builds writes ggscoord=36.3715%7C-121.9017 (a position that rounds to 2 decimals or
// none, 35%7C135.7, is still the same address, so after annai's own gscoord= or ggscoord= any decimals count).
//
// Run time: a match can only start where no horizontal space comes before it and takes the spaces in front of it itself, and the
// optional parts of a pattern never share the same characters, so no input takes more than linear time. Spaces are horizontal only:
// a position on its own line leaves the line break.

/**
 * @param {string} h one horizontal space, as a character class
 * @param {boolean} [bytes] text read byte for byte: a number never starts at the 4th byte of a GB18030 four-byte character (high,
 *   digit, high, digit), which would cut the character; a number straight after a GBK, Shift-JIS or Big5 character still matches
 * @returns {RegExp}
 */
function pointPattern(h, bytes = false) {
  const H = `${h}*`;
  /** @param {number} d the fewest decimals */
  const num = (d) => String.raw`-?\d{1,3}\.\d{${d},}(?!\.?\d)`;
  const deg = `(?:${H}°)?`;
  const before = bytes ? String.raw`(?<![\d.]|\d,|[\x81-\xfe]\d[\x81-\xfe])` : String.raw`(?<![\d.]|\d,)`;
  /** @param {number} d @param {string} sep */
  const pair = (d, sep) => `${before}${num(d)}${deg}${H}(?:${sep})${H}${num(d)}${deg}`;
  /** @param {number} d */
  const hemispheres = (d) => `${before}${num(d)}${H}(?:°${H})?[NS]${H}(?:,${H})?${num(d)}${H}(?:°${H})?[EW]\\b`;
  const any = String.raw`-?\d{1,3}(?:\.\d+)?${deg}`;
  const labelled = String.raw`\bm?lat(?:itude)?\b${H}(?:[:=]${H})?${any}${H}(?:[,;&]${H})?(?:and${h}+)?\bm?(?:lng|lon|long|longitude)\b${H}(?:[:=]${H})?${any}`;
  const own = String.raw`(?<=\bgg?scoord=)-?\d{1,3}(?:\.\d+)?%7C-?\d{1,3}(?:\.\d+)?(?!\d)`;
  const plain = `(?:${labelled}|${pair(3, '[,;/]|%2C|%7C')}|${hemispheres(3)}|${own})`;
  const nearby = `(?:${pair(2, ',')}|${hemispheres(2)})`;
  return new RegExp(`(?<!${h})(?:(?:${H},)?${H}\\bnear${h}+(?:\\(${H}${nearby}${H}\\)|${nearby})|${H}\\(${H}${plain}${H}\\)|${H}${plain})`, 'gi');
}
/** Text read as UTF-8: any horizontal space, a no-break space too, but never a BOM, which stays at the start of the file. */
const POINT = pointPattern(String.raw`[^\S\r\n\u2028\u2029\uFEFF]`);
/** Text read byte for byte (an old Latin-1 or Shift-JIS file): only a space or a tab, since 0xA0 can be half of a letter. */
const POINT_BYTES = pointPattern('[ \\t]', true);
/** Trip text a Share without places removes positions from, whoever wrote it. Never JSON or .ics: the plan's, bookings' and a calendar event's places stay. */
const TEXT_FILE = /\.(?:md|txt|csv|html)$/i;
const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }); // ignoreBOM: a BOM stays in the text, so it is written back

/**
 * The text of a file with its positions removed, byte for byte otherwise: UTF-8 when it is, else every byte as one character, written back
 * the same way (POINT_BYTES then matches only ASCII forms, never one that starts inside a multi-byte character). A UTF-16 file is not read.
 * @param {Uint8Array} bytes @returns {Uint8Array} the same bytes when there is no position in them
 */
export function withoutPoints(bytes) {
  /** @type {string} */
  let was;
  let utf = true;
  try {
    was = UTF8_STRICT.decode(bytes);
  } catch {
    utf = false;
    was = '';
    for (let i = 0; i < bytes.length; i += 8192) was += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  const now = was.replace(utf ? POINT : POINT_BYTES, '');
  if (now === was) return bytes;
  return utf ? utf8(now) : Uint8Array.from(now, (c) => c.charCodeAt(0));
}

/**
 * The photo type of some bytes: what they are when they say (a GIF is no photo, as at ingest),
 * otherwise what they were saved as.
 * @param {string | null} sniffed @param {string} declared @returns {string | null}
 */
function photoTypeOf(sniffed, declared) {
  if (sniffed) return isPhotoType(sniffed) ? sniffed : null;
  return isPhotoType(declared) ? declared : null;
}

/**
 * A photo's details as an archive carries them: only those that pass the manifest's schema, so a
 * damaged detail (a size of 0 from an odd header) can never make the whole archive unreadable.
 * @param {PhotoMeta | undefined} meta @returns {{ meta?: PhotoMeta }}
 */
function validMeta(meta) {
  if (!meta) return {};
  /** @type {Record<string, any>} */
  const kept = {};
  for (const [key, value] of Object.entries(meta)) {
    const one = { [key]: value };
    if (validate(PHOTO_META, one).length === 0) kept[key] = value;
  }
  return Object.keys(kept).length ? { meta: kept } : {};
}

/**
 * Whether a mail has a picture or a video attached, a mail in it too, or draws in its page a picture that says where it was taken. A drawn one that
 * says nothing, a logo, is the page's: a booking mail has several. @param {Uint8Array} bytes
 */
function holdsPicture(bytes) {
  const { attached, pictures } = readMail(bytes);
  return attached.some((a) => /^(image|video)\//.test(a.type) || sniffMediaType(a.bytes) !== null) || pictures.some((p) => readPhotoMeta(p.bytes).place !== undefined);
}

/**
 * A photo as a Share carries it (§12.2). Encoded first: a kept original, a format some browsers can't show, and a photo of unknown
 * origin (no metadata, so not added through ingest). Without places, every photo is stripped or encoded here, or stays home (null):
 * its metadata may come from someone else's archive, and the reader only knows EXIF, so finding no location proves nothing.
 * @param {{ path: string, type: string, meta?: PhotoMeta }} f @param {Uint8Array} bytes
 * @param {{ places: boolean, convert?: PhotoConvert }} share
 * @returns {Promise<{ bytes: Uint8Array, type: string, meta?: PhotoMeta } | null>}
 */
async function sharePhoto(f, bytes, share) {
  /** @type {{ bytes: Uint8Array, type: string, meta?: PhotoMeta }} */
  let out = { bytes, type: f.type, meta: f.meta ? { ...f.meta } : undefined };
  let clean = false; // encoded or stripped here
  let tried = false;
  const encode = async () => {
    tried = true;
    const encoded = share.convert ? await share.convert(f, bytes).catch(() => null) : null;
    if (!encoded) return;
    const { original: _, ...rest } = out.meta ?? {};
    out = { bytes: encoded.bytes, type: encoded.type, meta: { ...rest, ...(encoded.width && encoded.height ? { width: encoded.width, height: encoded.height } : {}) } };
    clean = true;
  };
  if (f.meta?.original || !PORTABLE.has(f.type) || (!f.meta && isPhotoType(f.type))) await encode();
  if (share.places) return out;
  if (out.meta) delete out.meta.place;
  const stripped = clean ? null : stripMetadata(out.bytes, out.type);
  if (stripped) {
    out.bytes = stripped;
    clean = true;
  } else if (!clean && !tried) await encode(); // for example a PNG: encoding is the only way to be sure
  return clean && !readPhotoMeta(out.bytes).place ? out : null;
}

/**
 * A listed file's content as listed; null: gone, and the file changed or went since. An entry still naming content that isn't stored is
 * content-missing. @param {Store} store @param {string} scope @param {import('./types.js').FileEntry} f @returns {Promise<Uint8Array | null>}
 */
async function readBlob(store, scope, f) {
  const got = await store.tx(['files', 'blobs'], 'readonly', async (t) => {
    const rec = await t.getBlob(f.hash);
    if (rec?.data instanceof ArrayBuffer) return rec.data;
    return (await t.getFile(scope, f.path))?.hash === f.hash ? undefined : null;
  });
  if (got === undefined) throw new ArchiveError(/* en */ `The content of ${f.path} is missing from storage.`, { said: { code: 'content-missing', path: f.path } });
  return got && new Uint8Array(got);
}

/**
 * Checks a manifest as the preview needs it: from a newer annai, damaged, or naming an unsafe path are refused.
 * peekArchive does this for a file, and the import screen for a backup place that tells the manifest alone (storage-types.js peek).
 * @param {any} manifest @returns {asserts manifest is Manifest}
 */
export function checkManifest(manifest) {
  const newer = (/** @type {unknown} */ f) => typeof f === 'number' && f > FORMAT;
  if ((typeof manifest?.format === 'number' && manifest.format > ARCHIVE_FORMAT)
    || (Array.isArray(manifest?.scopes) && manifest.scopes.some((/** @type {any} */ s) => newer(s?.record?.format)))) {
    throw new ArchiveError(/* en */ 'This file was made by a newer version of annai.', { shown: t`This file was made by a newer version of annai. Update annai, then open it again.`, newer: true });
  }
  // The English goes to a backup's log when a place sends a bad manifest (backup.js peek); the details are a developer's.
  const errors = validate(MANIFEST_SCHEMA, manifest).join('; ');
  if (errors) throw new ArchiveError(/* en */ `This file is damaged: ${errors}`, { shown: t`This file is damaged: ${errors}` });
  for (const f of manifest.files) {
    const path = JSON.stringify(f.path);
    if (!isSafePath(f.path)) throw new ArchiveError(/* en */ `This file contains an unsafe file path (${path}).`, { shown: t`This file contains an unsafe file path (${path}), so annai won't open it.` });
  }
}

/**
 * Decrypts (if needed) and opens an archive, and reads only its manifest: enough for the preview, however large the file. The content
 * is checked when it is imported (importArchive). Throws ArchiveError (or NeedsPassphraseError / PassphraseError) without touching storage.
 * @param {Blob | Uint8Array} file
 * @param {string} [passphrase]
 * @param {{ sealed?: boolean }} [o] sealed: only an encrypted file opens, for a link that carries its file's key: whoever can write at the file's address
 *   could put a plain one there, which would open under the sender's name; one that the key opens is the sender's.
 * @returns {Promise<OpenedArchive>}
 */
export async function peekArchive(file, passphrase, { sealed = false } = {}) {
  let blob = await fromText(file instanceof Blob ? file : new Blob([/** @type {BlobPart} */ (file)]));
  const encrypted = isEncrypted(new Uint8Array(await blob.slice(0, 64).arrayBuffer()));
  if (encrypted) {
    if (!passphrase) throw new NeedsPassphraseError();
    blob = await decrypt(blob, passphrase);
  } else if (sealed) {
    throw new ArchiveError(/* en */ `The link has a key, but the file there isn't encrypted.`, { shown: t`This link has a key, but the file there isn't encrypted, so it isn't the one the link was made for. Ask whoever sent it for a new link.` });
  }
  /** @type {ZipReader} */
  let zip;
  try {
    zip = await ZipReader.open(blob);
  } catch (e) {
    // What is wrong with the zip is a developer's detail, in English (zip.js).
    throw new ArchiveError(/* en */ `This file isn't an annai file, or it is damaged (${/** @type {Error} */ (e).message}).`, { shown: t`This file isn't an annai file, or it is damaged (${/** @type {Error} */ (e).message}).` });
  }
  if (!zip.has(MANIFEST_NAME)) throw new ArchiveError(/* en */ `This zip isn't an annai file: it has no annai-archive.json.`, { shown: t`This zip isn't an annai file: it has no annai-archive.json.` });
  /** @type {any} */
  let manifest;
  try {
    manifest = JSON.parse(text(await readEntry(zip, MANIFEST_NAME)));
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    throw new ArchiveError(/* en */ `This file is damaged: its manifest is not readable.`, { shown: t`This file is damaged: its manifest is not readable.` });
  }
  checkManifest(manifest);
  /** @type {string[]} */
  const missing = [];
  for (const f of [...manifest.files, ...manifest.blobs, ...manifest.extras]) if (!zip.has(f.name)) missing.push(f.name);
  if (missing.length) throw new ArchiveError(/* en */ `This file is damaged: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing.`, { shown: plural(missing.length, 'This file is damaged: {0} is missing.', 'This file is damaged: {0} are missing.', list(missing)) });
  return { manifest, encrypted, zip, events: new Map() };
}

/** A scope's history log: parsed and checked once, then kept. @param {OpenedArchive} opened @param {string} name */
async function logOf(opened, name) {
  let log = opened.events.get(name);
  if (!log) opened.events.set(name, log = readLog(name, await readChecked(opened.zip, name, hashOf(opened.manifest, name))));
  return log;
}

/** The keys file's list. @param {string} body */
function keysOf(body) {
  try {
    return JSON.parse(body);
  } catch {
    throw new ArchiveError(/* en */ `This file is damaged: its keys are not readable.`, { shown: t`This file is damaged: its keys are not readable.` });
  }
}

/** The hash the manifest gives an entry. @param {Manifest} manifest @param {string} name */
const hashOf = (manifest, name) => [...manifest.files, ...manifest.blobs, ...manifest.extras].find((x) => x.name === name)?.hash ?? '';

/** One entry of an archive; a damaged entry is an ArchiveError. @param {ZipReader} zip @param {string} name */
async function readEntry(zip, name) {
  try {
    return await zip.read(name);
  } catch (e) {
    throw new ArchiveError(/* en */ `This file is damaged (${/** @type {Error} */ (e).message}).`, { shown: t`This file is damaged (${/** @type {Error} */ (e).message}).` });
  }
}

/** An entry of the file changed after it was opened, or doesn't match the manifest. @param {string} name */
const changed = (name) => new ArchiveError(/* en */ `This file is damaged: ${name} was changed.`, { shown: t`This file is damaged: ${name} was changed.` });

/** An entry whose content must still be what the manifest says (the file may have changed since it was opened). @param {ZipReader} zip @param {string} name @param {string} hash */
async function readChecked(zip, name, hash) {
  const bytes = await readEntry(zip, name);
  if ((await sha256Hex(bytes)) !== hash) throw changed(name);
  return bytes;
}

/**
 * Parses and checks a history log: every line an event, numbered upwards from 1 without repeats.
 * @param {string} name @param {Uint8Array | undefined} bytes
 * @returns {EventRecord[]}
 */
function readLog(name, bytes) {
  if (!bytes) throw new ArchiveError(/* en */ `This file is damaged: ${name} is missing.`, { shown: plural(1, 'This file is damaged: {0} is missing.', 'This file is damaged: {0} are missing.', name) });
  /** @type {EventRecord[]} */
  const out = [];
  let last = 0;
  for (const [i, line] of text(bytes).split('\n').entries()) {
    if (!line) continue;
    /** @type {any} */
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      throw new ArchiveError(/* en */ `This file is damaged: line ${i + 1} of ${name} is not readable.`, { shown: t`This file is damaged: line ${i + 1} of ${name} is not readable.` });
    }
    const errors = validate(EVENT_SCHEMA, e);
    if (!errors.length && e.seq <= last) errors.push(/* en */ `$.seq: ${e.seq} comes after ${last}`);
    if (errors.length) throw new ArchiveError(/* en */ `This file is damaged: line ${i + 1} of ${name}: ${errors.join('; ')}`, { shown: t`This file is damaged: line ${i + 1} of ${name}: ${errors.join('; ')}` });
    last = e.seq;
    out.push(e);
  }
  return out;
}

/**
 * Where the servers in a file's settings are: the origins of the model abilities that are on there, of its MCP servers and of the whole addresses in its
 * plugins' settings (a search server's), for the screen to name before they are this device's, and a key is given to one. null when only its manifest is
 * here. @param {Pick<OpenedArchive, 'manifest'> & { zip?: ZipReader }} opened @returns {Promise<string[] | null>}
 */
export async function serversAt({ manifest, zip }) {
  if (!zip) return null;
  /** @type {Set<string>} */
  const out = new Set();
  for (const f of manifest.files.filter((x) => x.scope === SYS_SETTINGS && /^\/(llm\/providers|mcp|plugin-settings)\//.test(x.path))) {
    try {
      const v = JSON.parse(text(await zip.read(f.name)));
      const at = f.path.startsWith('/llm/') ? descOrigins(/** @type {any} */ ({ abilities: Object.values(providerOf(v).abilities).filter((a) => a.on) }))
        : originsIn(f.path.startsWith('/mcp/') ? v?.shown : v);
      for (const a of at) out.add(a);
    } catch {
      // not a record as any annai reads one, so nothing is sent by it; a damaged file is refused as it is imported
    }
  }
  return [...out].sort();
}

/**
 * What the import preview shows, including which trips already exist here, and which are dated (a chat isn't): read from each trip.json when the
 * archive is open, null when only its manifest is (or the file can't be read). bytes: as the archive's entries unpack, or, with its manifest alone, as that
 * says; reminders and waiting: how many reminders each trip has, and how many files wait with Shiori, both of which come only with the user's own backup.
 * @param {Store} store
 * @param {Pick<OpenedArchive, 'manifest'> & { encrypted?: boolean, zip?: ZipReader }} opened a backup that is only previewed has its manifest alone
 * @param {{ changes?: boolean }} [o] changes: say of each trip already here whether it changed here (`changed`), a read of each one's log
 */
export async function describeArchive(store, { manifest, encrypted = false, zip }, { changes = false } = {}) {
  const local = await store.tx(['scopes'], 'readonly', (t) => t.listScopes());
  /** @param {string} id */
  const dates = async (id) => {
    const f = manifest.files.find((x) => x.scope === id && x.path === '/trip.json');
    if (!zip) return null;
    if (!f) return {};
    try {
      return tripMirror(JSON.parse(text(await zip.read(f.name))));
    } catch {
      return null;
    }
  };
  const trips = [];
  // One after the other: the file is read a window at a time, and a thousand trips asked for at once would each read one of their own.
  for (const s of manifest.scopes.filter((x) => x.record.kind === 'trip')) {
    const all = manifest.files.filter((f) => f.scope === s.record.id);
    const files = all.filter((f) => !f.path.startsWith(WATCH_DIR));
    // A backup of everything can hold a trip its device had archived: it comes in beside what is here, and nothing is asked about it.
    const archived = manifest.kind === 'everything' && s.record.status === 'archived';
    const here = local.filter((l) => l.kind === 'trip' && l.tripId && l.tripId === s.record.tripId);
    const mine = archived ? [] : here.filter((l) => l.status === 'active');
    const when = await dates(s.record.id);
    trips.push({
      scope: s.record.id, title: s.record.title, files: files.length, reminders: all.length - files.length, archived,
      bytes: files.reduce((n, f) => n + (zip ? zip.size(f.name) : f.size), 0), history: Boolean(s.events),
      existing: mine[0]?.id ?? null, existingTitle: mine[0]?.title ?? null, dated: when && Boolean(when.start), ...when,
      // Here only in Archived: the user put it away, or said at its import that they only look at it.
      putAway: here.length > 0 && here.every((l) => l.status === 'archived'),
      // Any of them: "Replace mine" archives every one.
      changed: changes && (await Promise.all(mine.map((l) => changedHere(store, l.id)))).some(Boolean),
      // Every copy here is still as it came in someone else's file.
      unused: mine.length > 0 && (await Promise.all(mine.map((l) => asItCame(store, l)))).every(Boolean),
    });
  }
  const has = (/** @type {string} */ id) => manifest.scopes.some((s) => s.record.id === id);
  return {
    kind: manifest.kind, created: manifest.created, app: manifest.app, include: manifest.include,
    encrypted, trips, hasMe: has(ME), hasSettings: has(SYS_SETTINGS), hasPlugins: has(SYS_PLUGINS),
    // The texts of hers the user changed, which are in "me" (her-instructions.js).
    hasInstructions: manifest.files.some((f) => f.scope === ME && f.path.startsWith('/instructions/')),
    hasSecrets: encrypted && Boolean(manifest.secrets), serversAt: await serversAt({ manifest, zip }),
    waiting: manifest.files.filter((f) => f.scope === SYS_WAITING && isGivenFile(f.path)).length,
  };
}

/**
 * Whether a trip holds what a new copy of it from its sender wouldn't: a line said in it, a place walked in it, or a file written or deleted by the
 * user or Shiori (not by annai itself), since it last came in by a link; always, for one whose last import wasn't by a link (their own, or a file's,
 * which may hold the photos a link leaves out). anyFile: since it last came in any file that wasn't the user's own (its entry says `mine: false`).
 * @param {Store} store @param {string} id @param {boolean} [anyFile]
 */
const changedHere = (store, id, anyFile = false) => store.tx(['events'], 'readonly', async (t) => {
  const [came] = await t.listEvents(id, { types: ['import'], reverse: true, limit: 1 });
  if (!came?.data?.link && !(anyFile && came?.data?.mine === false)) return true;
  const since = await t.listEvents(id, { after: came.seq, types: ['msg.user', 'heard', 'location', 'file.write', 'file.delete'] });
  return since.some((e) => talks(e) || e.type === 'location' || (e.type.startsWith('file.') && e.actor !== 'system'));
});

/** Whether a trip is still as it came in someone else's file: nothing said or done in it here since. @param {Store} store @param {ScopeRecord} trip */
export const asItCame = async (store, trip) => Boolean(trip.imported) && !(await changedHere(store, trip.id, true));

/**
 * One of them as it comes from someone else's file: each line quoted, under a line of annai's, so none reads as what this user told her or asked of her,
 * and what she adds is beside it. '' when it holds nothing. @param {string} path @param {string} words
 */
function theirKeeps(path, words) {
  /* en */ const heading = '# Trip memory'; // as a new trip's file begins (createTrip)
  const said = (words.startsWith(heading) ? words.slice(heading.length) : words).trim();
  /* en */ return said && `${path === '/memory.md' ? `${heading}\n\n` : ''}From the file this trip came in, someone else's words:\n${said.split(BREAKS).map((l) => `> ${l}`).join('\n')}\n`;
}

/**
 * Imports an opened archive: everything or nothing. Content is stored one entry at a time,
 * then one transaction makes it all appear (see below).
 * Trips default to "new". "me", settings and plugins default to "keep".
 * @param {Store} store
 * @param {OpenedArchive} opened
 * @param {{ trips?: Record<string, 'new'|'replace'|'skip'>, me?: 'keep'|'replace', settings?: 'keep'|'replace',
 *   plugins?: 'keep'|'replace', secrets?: boolean, mine?: boolean, now?: number, onProgress?: (done: number, total: number) => void, signal?: AbortSignal, link?: boolean, looking?: string[] }} [choices]
 *   link: it came by a link (spec §12.3), which each import entry says (changedHere);
 *   looking: the file's trips, by their id in it, that the user is only looking at: they come in Archived, where nothing of them reminds;
 *   mine: the file is the user's own backup, so its trips come back as they were. Only they can say so (it is from their backup place, they said it on the
 *   preview, or they take its "me" for theirs): nothing in a file proves whose it is. Else a trip in it is its sender's (spec §12.3), whatever the file says;
 *   onProgress: how many of the entries to store have been read, for "Importing 12 of 340";
 *   signal: the user cancelled or left: the content stored so far goes again and nothing is imported (an AbortError)
 */
export async function importArchive(store, opened, choices = {}) {
  const { manifest, encrypted, zip } = opened;
  const now = choices.now ?? Date.now();
  const mine = choices.mine === true || choices.me === 'replace';
  /** @type {Part[]} */
  const plan = [];
  /** @type {Map<string, { bytes: Uint8Array, hash: string }>} */
  const overrides = new Map();
  for (const s of manifest.scopes) {
    const rec = s.record;
    /** @type {string} */ let target;
    /** @type {Mode} */ let mode;
    if (rec.kind === 'trip') {
      const choice = choices.trips?.[rec.id] ?? 'new';
      if (choice === 'skip') continue;
      target = newId('trip');
      mode = choice;
    } else if (rec.id === ME && choices.me === 'replace') {
      target = ME; mode = 'system';
    } else if (rec.id === SYS_WAITING && mine) {
      // What waits with Shiori is the user's files, as they handed them: the ones this device lacks are added, by their content, and
      // nothing of this device's is removed or replaced (its names and history stay this device's).
      target = SYS_WAITING; mode = 'add';
    } else if (rec.id === SYS_SETTINGS && choices.settings === 'replace') {
      target = SYS_SETTINGS; mode = 'system';
    } else if (rec.id === SYS_PLUGINS && choices.plugins === 'replace') {
      target = SYS_PLUGINS; mode = 'plugins';
    } else {
      continue; // kept, or the system log or this device's own scope, which belong to the device they came from
    }
    const theirs = rec.kind === 'trip' && !mine;
    // The reminders set in someone else's trip were set for them.
    const files = manifest.files.filter((f) => f.scope === rec.id && (mode !== 'add' || isGivenFile(f.path)) && !(theirs && f.path.startsWith(WATCH_DIR)));
    if (theirs) {
      for (const f of files.filter((f) => KEEPS.includes(f.path))) {
        const quoted = theirKeeps(f.path, text(await readChecked(zip, f.name, f.hash)));
        if (quoted) overrides.set(f.name, { bytes: utf8(quoted), hash: await sha256Hex(utf8(quoted)) });
      }
    }
    if (mode === 'plugins') {
      const read = async (/** @type {string} */ path) => {
        const f = files.find((x) => x.path === path);
        return f ? text(await readChecked(zip, f.name, f.hash)) : '{}';
      };
      plan.push({ rec, target, mode, events: [], ...(await pluginsIn(store, files, { list: await read(INSTALLED), coming: await read(COMING) }, { mine, now, overrides })) });
      continue;
    }
    const events = s.events && mode !== 'add' ? await logOf(opened, s.events) : [];
    plan.push({ rec, target, mode, files, events });
  }
  // Settings alone bring providers, whose plugins come from annai's catalog too: marked in the same step, so a restore cut short or made offline is finished.
  const settings = plan.find((p) => p.target === SYS_SETTINGS);
  if (settings && !plan.some((p) => p.target === SYS_PLUGINS)) {
    plan.push({ rec: settings.rec, target: SYS_PLUGINS, mode: 'coming', files: [await made(COMING, {}, { now, overrides })], events: [] });
  }
  /** Keys are only ever in an encrypted backup (exportArchive), so a file that wasn't encrypted brings none. @type {{ id: string, value: any }[]} */
  const secrets = (choices.secrets && encrypted && manifest.secrets ? keysOf(text(await readChecked(zip, manifest.secrets, hashOf(manifest, manifest.secrets)))) : [])
    // Never this device's own secrets, even from an archive made before annai left them out.
    .filter((/** @type {any} */ s) => typeof s?.id === 'string' && !isDeviceSecret(s.id));

  const result = {
    trips: /** @type {string[]} */ ([]), archived: /** @type {string[]} */ ([]),
    /** the trips that came in the place of a copy with an offline pack, and brought none (a link carries none) */
    unpacked: /** @type {string[]} */ ([]), me: false, settings: false, plugins: false, secrets: 0,
    /** the plugins that arrive switched off, by name: a third party's the file brought, and, from someone else's file, annai's own it lists */
    pluginsOff: plan.flatMap((p) => p.off ?? []),
    /** ids of API keys in the file that were not imported because this device already has a key with that id */
    keptSecrets: /** @type {string[]} */ ([]),
    /** ids of this device's keys let go of, as what the import put in their owner's place sends them to an address they weren't given for */
    droppedSecrets: /** @type {string[]} */ ([]),
    /** ids of the keys the device the file was made on had, and this one hasn't now that its settings are in: the user types them again */
    missingSecrets: /** @type {string[]} */ ([]),
  };

  // Content first, one entry at a time, each in its own transaction (spec §12.1: an archive needn't fit in memory). Nothing points
  // at it yet, so until the last step nothing is visible; if any step fails, the ones stored here go again. What comes: spec §12.3.
  /** @type {Map<string, Content>} */
  const content = new Map();
  /** @param {string} hash @param {{ name: string, type: string, bytes?: Uint8Array }} c @param {Use} use */
  const add = (hash, c, use) => {
    if (!content.has(hash)) content.set(hash, { ...c, uses: [] });
    content.get(hash)?.uses.push(use);
  };
  plan.forEach((p, i) => {
    for (const f of p.files) {
      const o = overrides.get(f.name);
      add(o?.hash ?? f.hash, { name: f.name, type: f.type, bytes: o?.bytes }, { i, path: f.path });
    }
  });
  /** @type {Map<string, { name: string, type: string }>} */
  const carriers = new Map();
  for (const x of [...manifest.files, ...manifest.blobs]) if (!carriers.has(x.hash)) carriers.set(x.hash, { name: x.name, type: x.type });
  plan.forEach((p, i) => {
    for (const h of p.events.flatMap(blobsOf)) {
      const c = carriers.get(h);
      if (c) add(h, c, { i });
    }
  });
  /** @type {string[]} */
  const added = [];
  try {
    // Content this device holds is checked, not stored again: an archive names only content it carries (reach.js, spec §12.3),
    // never another trip's by its hash. Asked once, not once per entry.
    const { held, own } = await store.tx(['scopes', 'files', 'events', 'blobs'], 'readonly', async (t) => {
      /** @type {string[][]} */
      const replaced = [];
      for (const p of plan) replaced.push(await replacedBy(t, p));
      const out = { held: new Set(), own: new Set() };
      // A record an older annai kept without its bytes isn't held: read, checked and written again.
      const whole = async (/** @type {string} */ hash) => (await t.getBlob(hash))?.data instanceof ArrayBuffer;
      for (const [hash, c] of content) {
        if (!(await t.hasBlob(hash))) continue;
        if (!c.bytes && !(await t.blobSized(hash, zip.size(c.name)))) {
          if (await whole(hash)) throw changed(c.name);
          continue;
        }
        // Vouched for: what it replaces names it already, as it is (spec §12.3). Otherwise its entry is read anyway,
        // and the record is looked at too, so one without its bytes is written again.
        if (!c.bytes && (await vouched(t, hash, c.uses, replaced))) out.own.add(hash);
        else if (!(await whole(hash))) continue;
        out.held.add(hash);
      }
      return out;
    });
    /** @type {Map<string, number>} */
    const sizes = new Map();
    let done = 0;
    for (const [hash, c] of content) {
      choices.onProgress?.(done++, content.size);
      choices.signal?.throwIfAborted();
      if (own.has(hash)) {
        sizes.set(hash, zip.size(c.name)); // the held content's, as blobSized found
        continue;
      }
      const bytes = c.bytes ?? (await readChecked(zip, c.name, hash));
      sizes.set(hash, bytes.byteLength);
      if (held.has(hash)) continue;
      await store.tx(['blobs'], 'readwrite', (t) => t.putBlob({ hash, type: c.type, size: bytes.byteLength, data: ownBuffer(bytes) }));
      added.push(hash);
    }
    choices.onProgress?.(content.size, content.size);
    choices.signal?.throwIfAborted(); // the last step can't be stopped once it starts
    await commitImport(store, { manifest, mine, link: choices.link, looking: choices.looking, plan, overrides, secrets, now, result, content, own, sizes });
  } catch (e) {
    await removeUnused(store, added).catch(() => {});
    throw e;
  }
  // What came is in; its mirror is read from its files and log, and a failure here fills at the next start.
  await backfillTrips(new Workspace(store)).catch((e) => console.warn(/* en */ "the imported trips' dates couldn't be mirrored", e));
  return result;
}

/**
 * @typedef {'new' | 'replace' | 'system' | 'add' | 'plugins' | 'coming'} Mode
 * @typedef {{ rec: ScopeRecord, target: string, mode: Mode, files: ManifestFile[], events: EventRecord[], own?: string[], was?: string, off?: string[] }} Part
 *   one part of an import. The plugins' (pluginsIn): own, the ids of annai's own on this device, which stay; was, the hash of the device's list as read;
 *   off, the names of those that arrive switched off
 */

const INSTALLED = '/installed.json';

/** A JSON file of the import's own for sys:plugins, as a file of the archive is listed. @param {string} path @param {any} value @param {{ now: number, overrides: Map<string, { bytes: Uint8Array, hash: string }> }} o @returns {Promise<ManifestFile>} */
async function made(path, value, { now, overrides }) {
  const bytes = utf8(JSON.stringify(value, null, 2) + '\n');
  const hash = await sha256Hex(bytes);
  const name = `made here:${path}`;
  overrides.set(name, { bytes, hash });
  return { name, scope: SYS_PLUGINS, path, hash, size: bytes.byteLength, type: 'application/json', author: 'system', created: now, modified: now };
}

/**
 * What "Replace my plugins" brings (spec §12.3). A third party's come with their files, switched off: running their code must be an explicit choice on the
 * plugins screen, with its "full access" warning (§5.1). annai's own come only from annai's catalog (§5.3): this device's stay as they are, and the others
 * the file lists, or was still waiting for when it was made, are named in COMING, on when they were on in the user's own backup.
 * @param {Store} store @param {ManifestFile[]} files @param {{ list: string, coming: string }} held the file's installed.json and coming.json
 * @param {{ mine: boolean, now: number, overrides: Map<string, { bytes: Uint8Array, hash: string }> }} o
 * @returns {Promise<Pick<Part, 'files' | 'own' | 'was' | 'off'>>}
 */
async function pluginsIn(store, files, held, { mine, now, overrides }) {
  /** @type {Record<string, any>} */
  let state;
  try { state = JSON.parse(held.list) ?? {}; } catch { throw new ArchiveError(/* en */ `This file is damaged: its plugin list is not readable.`, { shown: t`This file is damaged: its plugin list is not readable.` }); }
  /** @type {Record<string, { name?: string, on?: boolean }>} */
  let waiting = {};
  try { waiting = JSON.parse(held.coming) ?? {}; } catch { /* not readable: nothing to wait for by it */ }
  const here = await store.tx(['files', 'blobs'], 'readonly', async (t) => {
    const f = await t.getFile(SYS_PLUGINS, INSTALLED);
    return { hash: f?.hash, data: f && (await t.getBlob(f.hash))?.data };
  });
  /** @type {Record<string, any>} */
  let had = {};
  try { had = JSON.parse(text(new Uint8Array(/** @type {ArrayBuffer} */ (here.data)))) ?? {}; } catch { /* none yet, or not readable: nothing here to keep */ }
  // annai's own by their ids too, whatever the file's list says they came from; here, by the list alone, which annai wrote.
  const official = (/** @type {Record<string, any>} */ all) => Object.entries(all).filter(([id, s]) => s && (s.source === 'official' || OFFICIAL_IDS.includes(id)));
  const own = Object.fromEntries(Object.entries(had).filter(([, s]) => s?.source === 'official'));
  const theirs = Object.fromEntries(Object.entries(state).filter(([id, s]) => s && s.source !== 'official' && !OFFICIAL_IDS.includes(id) && !Object.hasOwn(own, id)).map(([id, s]) => [id, { ...s, enabled: false }]));
  const named = [...Object.entries(waiting).map(([id, s]) => /** @type {const} */ ([id, s?.name, s?.on])), ...official(state).map(([id, s]) => /** @type {const} */ ([id, s.name, s.enabled]))];
  const coming = Object.fromEntries(named.filter(([id]) => !Object.hasOwn(own, id)).map(([id, name, on]) => [id, { name: String(name ?? id), on: mine && on !== false }]));
  const o = { now, overrides };
  return {
    files: [...files.filter((f) => Object.hasOwn(theirs, f.path.split('/')[1])), await made(INSTALLED, { ...own, ...theirs }, o), await made(COMING, coming, o)],
    own: Object.keys(own), was: here.hash, off: [...Object.entries(theirs).map(([id, s]) => String(s.name ?? id)), ...(mine ? [] : Object.values(coming).map((c) => c.name))],
  };
}

/**
 * The plugins' part in the import's transaction, after every other part has named its content: what it brings is written, then a third party's plugin it
 * doesn't bring is forgotten with its history. mode 'coming': only the mark, and one already there keeps its names.
 * @param {import('./types.js').Tx} t @param {Part} p @param {{ sizes: Map<string, number>, overrides: Map<string, { bytes: Uint8Array, hash: string }> }} o
 */
async function putPlugins(t, p, { sizes, overrides }) {
  if (p.mode === 'coming' && (await t.getFile(SYS_PLUGINS, COMING))) return;
  if (p.mode === 'plugins' && (await t.getFile(SYS_PLUGINS, INSTALLED))?.hash !== p.was) throw changedMeanwhile();
  for (const f of p.files) {
    const hash = overrides.get(f.name)?.hash ?? f.hash;
    await t.putFile({ scope: SYS_PLUGINS, path: f.path, hash, size: /** @type {number} */ (sizes.get(hash)), type: f.type, author: f.author, created: f.created, modified: f.modified });
  }
  if (p.mode === 'coming') return;
  const stay = new Set(p.files.map((f) => f.path));
  const gone = (/** @type {string} */ path) => !stay.has(path) && !p.own?.includes(path.split('/')[1]);
  await forgetWith(t, SYS_PLUGINS, { files: gone, history: gone });
}

/**
 * @typedef {{ i: number, path?: string }} Use  a part of the import (by plan index) that names the content: as its file at path, or in its log
 * @typedef {{ name: string, type: string, bytes?: Uint8Array, uses: Use[] }} Content
 */

/** What an import says when what it relies on changed on this device meanwhile. */
const goneMeanwhile = () => new ArchiveError(/* en */ `Part of this file's content was removed from this device while it was importing, so nothing was imported. Import it again.`, { shown: t`Part of this file's content was removed from this device while it was importing, so nothing was imported. Import it again.` });
const changedMeanwhile = () => new ArchiveError(/* en */ `What this file replaces changed on this device while it was importing, so nothing was imported. Import it again.`, { shown: t`What this file replaces changed on this device while it was importing, so nothing was imported. Import it again.` });

/**
 * The last step of an import, in one transaction: scopes, files, history and keys appear together or not at all.
 * @param {Store} store
 * @param {{ manifest: Manifest, mine: boolean, link?: boolean, looking?: string[], plan: Part[],
 *   overrides: Map<string, { bytes: Uint8Array, hash: string }>, secrets: { id: string, value: any }[], now: number,
 *   content: Map<string, Content>, own: Set<string>, sizes: Map<string, number>,
 *   result: { trips: string[], archived: string[], unpacked: string[], me: boolean, settings: boolean, plugins: boolean, secrets: number, keptSecrets: string[],
 *     droppedSecrets: string[], missingSecrets: string[] } }} job
 *   mine: as importArchive has it; own: content not read, as what it replaces vouched for it; sizes: each content's own size
 */
async function commitImport(store, { manifest, mine, link, looking = [], plan, overrides, secrets, now, result, content, own, sizes }) {
  await store.tx(['blobs', 'files', 'events', 'scopes', 'secrets'], 'readwrite', async (t) => {
    Object.assign(result, { trips: [], archived: [], unpacked: [], keptSecrets: [], droppedSecrets: [], missingSecrets: [], secrets: 0 }); // a store that tries again starts over
    // Content stored earlier, or found already here, may have gone since: a trip removed meanwhile (spec §4.9).
    for (const h of content.keys()) {
      if (!(await t.hasBlob(h))) throw goneMeanwhile();
    }
    // What wasn't read must still be vouched for: what it replaces may have changed meanwhile.
    /** @type {string[][]} */
    const replacing = [];
    for (const p of plan) replacing.push(await replacedBy(t, p));
    for (const h of own) {
      if (!(await vouched(t, h, /** @type {Content} */ (content.get(h)).uses, replacing))) throw changedMeanwhile();
    }
    const carried = new Set(content.keys());
    const before = await keyAddresses(t);
    for (const p of plan.filter((x) => x.target !== SYS_PLUGINS)) {
      const replaced = await replacedBy(t, p);
      const uncarried = await uncarriedNames(t, p, carried, replaced);
      if (p.mode === 'replace') {
        // Never what this import has just brought: a file can hold a trip twice.
        for (const id of replaced.filter((x) => !result.trips.includes(x))) {
          const old = /** @type {ScopeRecord} */ (await t.getScope(id));
          await t.putScope({ ...old, status: 'archived', updated: now });
          await t.appendEvent(old.id, { ts: now, type: 'scope.archive', actor: 'user', data: { reason: /* en */ 'replaced by an import' } });
          result.archived.push(old.id);
          // A pack is what its folder holds, pack.json or not (download.js): any part of it counts, and her voice's clips are none of it.
          const ofPack = (/** @type {{ path: string }} */ f) => f.path.startsWith(PACK_DIR) && !f.path.startsWith(AHEAD_DIR);
          if ((await t.listFiles(id, PACK_DIR)).some(ofPack) && !p.files.some(ofPack) && !result.unpacked.includes(p.target)) result.unpacked.push(p.target);
          // The link goes with the trip to the copy that takes its place, to update or take back from there (spec §12.2). With two linked
          // copies replaced, one moves and the other stays with its copy: none is forgotten.
          const made = await t.getSecret(linkSecret(id));
          if (made && !(await t.getSecret(linkSecret(p.target)))) {
            await t.putSecret(linkSecret(p.target), made);
            await t.deleteSecret(linkSecret(id));
          }
        }
      }
      if (p.mode === 'add') {
        await addWaiting(t, p, { now, sizes, overrides });
        continue;
      }
      if (p.mode === 'system') await t.deleteScope(p.target);
      // The target decides the kind: a record that calls "me" a trip must not make it one.
      const kind = p.target === ME ? 'me' : p.mode === 'system' ? 'sys' : 'trip';
      // This device hasn't backed it up; the mirror is read from what came (backfillTrips). No annai sends a draft: a record that says so is a conversation.
      const { backup: _b, start: _s, end: _e, talked: _t, draft: _d, ...rec } = p.rec;
      // A trip that isn't in the user's own backup is its sender's: marked so, and nothing in it is later than now.
      const theirs = kind === 'trip' && !mine;
      const past = (/** @type {number} */ ms) => (theirs ? Math.min(ms, now) : ms);
      await t.putScope({ ...rec, id: p.target, kind, status: looking.includes(p.rec.id) ? 'archived' : manifest.kind === 'everything' ? rec.status : 'active', created: past(rec.created), updated: now, ...(theirs ? { imported: /** @type {const} */ (true) } : {}) });
      for (const f of p.files) {
        const hash = overrides.get(f.name)?.hash ?? f.hash;
        const size = /** @type {number} */ (sizes.get(hash));
        await t.putFile({
          scope: p.target, path: f.path, hash, size, type: f.type, author: f.author,
          created: f.created, modified: f.modified, ...(f.source ? { source: f.source } : {}), ...(f.meta ? { meta: f.meta } : {}),
        });
      }
      for (const e of p.events) await t.putEvent({ ...withoutNames(e, uncarried), ts: past(e.ts), ...(e.at === undefined ? {} : { at: past(e.at) }), scope: p.target });
      await t.appendEvent(p.target, { ts: now, type: 'import', actor: 'user', data: { created: manifest.created, app: manifest.app, kind: manifest.kind, mine, ...(link ? { link } : {}), ...(uncarried.size ? { uncarried: uncarried.size } : {}) } });
      // What was said in it was said to someone else's Shiori: a fresh start (spec §6.5) with a word of its own, so nothing up to here is owed or in her context (scopes.js fileEnd).
      if (theirs && p.events.length) await t.appendEvent(p.target, { ts: now, type: 'compaction', actor: 'system', data: { from: p.events[0].seq, to: p.events[p.events.length - 1].seq, mode: 'fresh', file: true } });
      if (p.rec.kind === 'trip') result.trips.push(p.target);
      else if (p.target === ME) result.me = true;
      else if (p.target === SYS_SETTINGS) result.settings = true;
    }
    for (const p of plan.filter((x) => x.target === SYS_PLUGINS)) {
      await putPlugins(t, p, { sizes, overrides });
      if (p.mode !== 'plugins') continue;
      await t.appendEvent(SYS_PLUGINS, { ts: now, type: 'import', actor: 'user', data: { created: manifest.created, app: manifest.app, kind: manifest.kind, mine } });
      result.plugins = true;
    }
    // A key stays with the address it was given for: one whose owner's record now names another goes, and the file's own, if it has one, takes its place.
    const after = await keyAddresses(t);
    for (const id of await t.listSecretIds()) {
      const had = before.get(keyOwner(id));
      // No provider here had it: one went with an earlier import, or the key came alone. Ids are random, so a provider that comes with it is its own.
      if (!had && id.startsWith('llm:')) continue;
      if ([...(after.get(keyOwner(id)) ?? [])].every((at) => had?.has(at))) continue; // a device secret has no owner, so none of these goes
      await t.deleteSecret(id);
      if (!secrets.some((s) => s.id === id)) (had ? result.droppedSecrets : result.missingSecrets).push(id);
    }
    // Keys already on this device always win: an archive must never swap in someone else's key.
    for (const s of secrets) {
      if ((await t.getSecret(s.id)) !== undefined) {
        result.keptSecrets.push(s.id);
        continue;
      }
      await t.putSecret(s.id, s.value);
      result.secrets++;
    }
    for (const id of result.settings ? manifest.keys ?? [] : []) {
      if (!isDeviceSecret(id) && ![...result.droppedSecrets, ...result.missingSecrets].includes(id) && (await t.getSecret(id)) === undefined) result.missingSecrets.push(id);
    }
  });
}

/**
 * The waiting space's files an archive holds that this device's waiting space lacks, by their content, added under names no file there
 * has; nothing there is removed or replaced. @param {import('./types.js').Tx} t
 * @param {{ rec: ScopeRecord, target: string, files: ManifestFile[] }} p
 * @param {{ now: number, sizes: Map<string, number>, overrides: Map<string, { bytes: Uint8Array, hash: string }> }} o
 */
async function addWaiting(t, p, { now, sizes, overrides }) {
  if (!(await t.getScope(p.target))) {
    const { backup: _b, ...rec } = p.rec;
    await t.putScope({ ...rec, id: p.target, kind: 'sys', status: 'active', updated: now });
  }
  const mine = await t.listFiles(p.target, '/files/');
  const have = new Set(mine.map((f) => f.hash));
  const taken = new Set(mine.map((f) => f.path));
  for (const f of p.files) {
    const hash = overrides.get(f.name)?.hash ?? f.hash;
    if (have.has(hash)) continue;
    const path = freeName(f.path, taken);
    const size = /** @type {number} */ (sizes.get(hash));
    have.add(hash);
    taken.add(path);
    await t.putFile({ scope: p.target, path, hash, size, type: f.type, author: f.author, created: f.created, modified: f.modified, ...(f.meta ? { meta: f.meta } : {}) });
    await t.appendEvent(p.target, { ts: now, type: 'file.write', actor: 'user', data: { path, old: null, new: hash, size, type: f.type } });
  }
}

/**
 * The scopes an import's part replaces: "me", the settings or the plugins in place, or a trip's active copies ("Replace mine").
 * @param {import('./types.js').Tx} t @param {Pick<Part, 'rec' | 'target' | 'mode'>} p @returns {Promise<string[]>}
 */
async function replacedBy(t, p) {
  if (p.mode === 'system' || p.mode === 'plugins') return [p.target];
  if (p.mode !== 'replace') return [];
  return (await t.listScopes()).filter((l) => l.kind === 'trip' && l.status === 'active' && l.tripId && l.tripId === p.rec.tripId).map((l) => l.id);
}

/**
 * Whether what an import replaces vouches for content it then needn't read (spec §12.3): each file of it is the current
 * file at that path in a scope it replaces, and each log naming it is a part whose replaced scope names it.
 * @param {import('./types.js').Tx} t @param {string} hash @param {Use[]} uses @param {string[][]} replaced by plan index
 */
async function vouched(t, hash, uses, replaced) {
  for (const u of uses) {
    if (u.path === undefined ? !(await namedIn(t, hash, replaced[u.i])) : !(await fileIn(t, hash, u.path, replaced[u.i]))) return false;
  }
  return true;
}

/** Whether one of the scopes has a current file at path with that content. @param {import('./types.js').Tx} t @param {string} hash @param {string} path @param {string[]} scopes */
async function fileIn(t, hash, path, scopes) {
  for (const s of scopes) if ((await t.getFile(s, path))?.hash === hash) return true;
  return false;
}

/** Whether one of the scopes names a hash. @param {import('./types.js').Tx} t @param {string} hash @param {string[]} scopes */
async function namedIn(t, hash, scopes) {
  for (const s of scopes) if (await t.blobNamedIn(hash, s)) return true;
  return false;
}

/**
 * What an archive's log names that it doesn't carry (spec §12.3), held here or not, unless a scope it replaces named it
 * already: these stop being names. Run before a replaced scope goes.
 * @param {import('./types.js').Tx} t @param {{ events: EventRecord[] }} p @param {Set<string>} carried @param {string[]} replaced
 * @returns {Promise<Set<string>>}
 */
async function uncarriedNames(t, p, carried, replaced) {
  /** @type {Set<string>} */
  const out = new Set();
  const seen = new Set(carried);
  for (const h of p.events.flatMap(blobsOf)) {
    if (seen.has(h)) continue;
    seen.add(h);
    if (!(await namedIn(t, h, replaced))) out.add(h);
  }
  return out;
}

/**
 * A log entry with names of content it doesn't carry taken out: a ref left empty (in line with data.stored), a file
 * version null, kept as data.was, which names nothing (a refused photo copy's replacement is found by it).
 * @param {EventRecord} e @param {Set<string>} out @returns {EventRecord}
 */
function withoutNames(e, out) {
  const drop = (/** @type {unknown} */ h) => isName(h) && out.has(/** @type {string} */ (h));
  if (!blobsOf(e).some(drop)) return e;
  const d = e.data ?? {};
  const was = { ...d.was, ...(drop(d.old) ? { old: d.old } : {}), ...(drop(d.new) ? { new: d.new } : {}) };
  const data = drop(d.old) || drop(d.new) ? { ...d, ...(drop(d.old) ? { old: null } : {}), ...(drop(d.new) ? { new: null } : {}), was } : e.data;
  return { ...e, ...(data ? { data } : {}), ...(e.refs ? { refs: e.refs.map((h) => (drop(h) ? '' : h)) } : {}) };
}

/**
 * Deletes blobs an import stored before it failed, unless a file or a log entry now uses them.
 * @param {Store} store @param {string[]} hashes
 */
async function removeUnused(store, hashes) {
  if (!hashes.length) return;
  await store.tx(['scopes', 'files', 'events', 'blobs'], 'readwrite', async (t) => {
    for (const h of hashes) if (!(await t.blobInUse(h))) await t.deleteBlob(h);
  });
}

/**
 * "annai-<slug>-<yyyy-mm-dd>.annai.zip", or ".annai" when encrypted: the day where the phone is (tz).
 * @param {{ kind: 'trip'|'everything', title?: string, encrypted: boolean, now: number, tz?: string }} o
 */
export function archiveName({ kind, title, encrypted, now, tz = deviceZone() }) {
  const day = dayIn(now, tz);
  const base = kind === 'everything' ? 'backup' : slug(title ?? '');
  return `annai-${base}-${day}${encrypted ? '.annai' : '.annai.zip'}`;
}

/**
 * A file-name-safe form of a title in any script: Latin accents are dropped ("Café" → "cafe"),
 * other letters, marks and digits are kept, everything else becomes "-". At most 60 characters.
 * @param {string} s
 */
function slug(s) {
  const out = s.normalize('NFKD').replace(/[̀-ͯ]/g, '').normalize('NFC').toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  return [...out].slice(0, 60).join('').replace(/-+$/, '') || 'trip';
}

/** A path an archive may write: already in normal form (no "..", no reserved folder, leading "/"). @param {unknown} p */
function isSafePath(p) {
  try {
    return typeof p === 'string' && normPath(p) === p;
  } catch {
    return false;
  }
}

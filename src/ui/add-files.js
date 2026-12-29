import { ingestPhoto, isPhotoType, photoSettings } from '../core/photos.js';
import { sniffImageType } from '../core/photo-meta.js';
import { readAppSettings } from '../core/settings.js';
import { normPath, typeForPath, freeName, outsideName } from '../core/paths.js';
import { MAIL, readMail } from '../core/mail.js';
import { sha256Hex } from '../core/hash.js';
import { codec } from './photo-codec.js';

/**
 * Adds files to a trip one at a time, so a hundred photos never sit in memory together: photos
 * through ingest (spec §4.8), anything else as it is, under /files/ (each named by outsideName). A file that can't be kept (no room) stops the rest, and what
 * was kept before it comes back with why (`failed`), so whatever follows a keep (a calendar read, Shiori's wake, the share inbox
 * let go of) is done for what was kept, and an add again takes only the rest. Every caller looks at `failed`.
 *
 * A mail (.eml) brings what is attached to it that Shiori can read (mail.js, `kept`), each a file of its own with the mail's content hash as its source, so every road
 * for such a file works on it. The mail and its documents are one write, so a phone with no room for them keeps neither; its photos follow, one at a time through ingest, and
 * one that finds no room leaves the mail to add again, beside the copy already kept.
 * @param {any} ctx @param {string} scope @param {(Blob & { name?: string })[]} files
 * @param {(done: number, total: number, paths: string[], types: Record<string, string>) => void} [progress] done: kept so far, at these paths, of these types
 * @returns {Promise<{ paths: string[], kept: number, types: Record<string, string>, notes: string[], failed?: unknown }>} paths: what was kept, in the
 *   files' order, a mail's attachments after it; kept: how many of the files, from the first, were kept whole; types: what each kept path was stored as, so nothing reads the folder again after the keep (a bring-in's wake, the type box's hand-over); notes: what the user should know,
 *   one per photo that needs it; failed: why the file after the kept ones wasn't kept, when one wasn't
 */
export async function addFiles(ctx, scope, files, progress = () => {}) {
  const settings = photoSettings(await readAppSettings(ctx.ws));
  /** @type {string[]} */ const paths = [];
  /** @type {Record<string, string>} */ const types = {};
  /** @type {string[]} */ const notes = [];
  /** @param {Blob & { name?: string }} file @param {string} [source] the mail it was attached to, by its hash */
  const photo = async (file, source) => {
    const { entry, note } = await ingestPhoto(ctx.ws, scope, file, { settings, codec, source });
    paths.push(entry.path);
    types[entry.path] = entry.type;
    if (note) notes.push(note);
  };
  for (const [i, file] of files.entries()) {
    progress(i, files.length, paths, types);
    try {
      const name = file.name || 'file';
      const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
      // A mail by its name's ending too, as phones don't all name the type: every reader then goes by the type stored.
      const type = sniffImageType(head) ?? (typeForPath(name) === MAIL ? MAIL : file.type || typeForPath(name));
      if (isPhotoType(type)) await photo(file);
      else {
        // An added file never replaces another, or a booking's source would point at the wrong one (spec §7.3).
        const taken = new Set((await ctx.ws.list(scope, '/files/')).map((/** @type {any} */ f) => f.path));
        const free = (/** @type {string} */ n) => {
          const path = freeName(normPath(`/files/${outsideName(n, 'file')}`), taken);
          taken.add(path);
          return path;
        };
        const bytes = new Uint8Array(await file.arrayBuffer());
        const path = free(name);
        const attached = type === MAIL ? readMail(bytes).attached.filter((a) => a.kept) : [];
        const mail = attached.length ? await sha256Hex(bytes) : undefined;
        const docs = attached.filter((a) => !isPhotoType(a.type)).map((a) => ({ path: free(a.name), content: a.bytes, type: a.type }));
        if (docs.length) await ctx.ws.writeAcross([{ path, content: bytes, type }, ...docs].map((f) => ({ scope, path: f.path, content: f.content, opts: { author: 'user', type: f.type, ...(f.path === path ? {} : { source: mail }) } })));
        else await ctx.ws.write(scope, path, bytes, { author: 'user', type });
        for (const f of [{ path, type }, ...docs]) {
          paths.push(f.path);
          types[f.path] = f.type;
        }
        for (const a of attached) if (isPhotoType(a.type)) {
          progress(i, files.length, paths, types); // the mail and its documents are kept by now: closed while a photo is, they are to be read (bringIn)
          await photo(new File([/** @type {BlobPart} */ (a.bytes)], a.name, { type: a.type }), mail);
        }
      }
    } catch (e) {
      return { paths, kept: i, types, notes, failed: e };
    }
  }
  progress(files.length, files.length, paths, types);
  return { paths, kept: files.length, types, notes };
}

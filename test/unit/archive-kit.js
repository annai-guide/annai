import { MANIFEST_NAME } from '../../src/core/archive.js';
import { ZipWriter, readZip } from '../../src/core/zip.js';
import { sha256Hex } from '../../src/core/hash.js';
import { utf8, text } from '../../src/core/bytes.js';

/**
 * A plain archive with some of its files changed, and the manifest's hashes and sizes with them, so the changes are the only thing about it that differs.
 * @param {Blob} blob @param {Record<string, (value: any) => any>} edits by entry name (system/settings/app.json): a JSON file's value in, the new one out, another
 *   file's text; the manifest under its own name
 */
export async function altered(blob, edits) {
  const entries = await readZip(blob);
  const manifest = JSON.parse(text(/** @type {Uint8Array} */ (entries.get(MANIFEST_NAME))));
  for (const [name, edit] of Object.entries(edits)) {
    if (name === MANIFEST_NAME) continue;
    const had = entries.get(name);
    if (!had) throw new Error(`the archive has no ${name}`);
    const bytes = utf8(name.endsWith('.json') ? JSON.stringify(edit(JSON.parse(text(had)))) : edit(text(had)));
    entries.set(name, bytes);
    const f = manifest.files.find((/** @type {any} */ x) => x.name === name);
    f.hash = await sha256Hex(bytes);
    f.size = bytes.byteLength;
  }
  edits[MANIFEST_NAME]?.(manifest);
  const z = new ZipWriter();
  for (const [name, bytes] of entries) await z.add(name, name === MANIFEST_NAME ? utf8(JSON.stringify(manifest)) : bytes);
  return z.finish();
}

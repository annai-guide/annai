#!/usr/bin/env node
// Stamps sw.js with a hash of every file in its SHELL list, so the service worker, and the
// name of its cache, change whenever anything annai ships changes (spec §17 rule 5). The catalogs of the languages in its
// LANGS list (l10n/<tag>.json) are hashed after the shell, so a translation fixed alone makes a new build too; then _headers.
// Beside sw.js it writes shell.json, the build's manifest: { build, files: { path: hash } }, the first 12 hex digits of each
// shell file's SHA-256, then each catalog's. An update fetches only the files whose hash isn't the one the version before holds them under (sw.js install).
// A page (an .html file, "/" among them) is named by its mark instead, which this writes into it: a hash of the page without the
// mark, and of _headers. sw.js takes a page that holds its mark, so what a filter on the way adds doesn't stop an install, and one
// under headers of another version does.
//   node scripts/stamp.mjs          writes the hash, the manifest and the marks (the deploy build command)
//   node scripts/stamp.mjs --check  exits 1 when any is out of date (CI, and a release)
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const BUILD_LINE = /^const BUILD = '[^']*';$/m;
/** A page's mark, on a line of its own; "$1$2" leaves it empty. */
const MARK_LINE = /^(\s*<meta name="annai-page" content=")[^"]*(">)$/m;
/** @param {...(string | Buffer)} parts */
const short = (...parts) => parts.reduce((hash, part) => hash.update(part), createHash('sha256')).digest('hex').slice(0, 12);

/**
 * @param {URL} root the folder that holds sw.js
 * @param {{ check?: boolean }} [opts] check: only report, never write
 * @returns {Promise<{ ok: boolean, build: string }>} ok: sw.js already carried this build, shell.json its files and the pages their marks
 */
export async function stamp(root, { check = false } = {}) {
  const swUrl = new URL('sw.js', root);
  const sw = await readFile(swUrl, 'utf8');
  const list = /const SHELL = \[([\s\S]*?)\];/.exec(sw)?.[1];
  if (list === undefined || !BUILD_LINE.test(sw)) throw new Error('sw.js needs a SHELL list and a "const BUILD = \'…\';" line');
  const hash = createHash('sha256');
  /** @type {Record<string, string>} */
  const files = {};
  // The site's headers: the pages carry its policy (CSP, Permissions-Policy), so a change to it alone must reach phones.
  const headers = await readFile(new URL('_headers', root)).catch(() => null);
  let marked = true;
  for (const [, path] of list.matchAll(/'(\/[^']*)'/g)) {
    const file = path.endsWith('/') ? `${path}index.html` : path;
    const url = new URL(file.slice(1), root);
    let bytes = await readFile(url);
    let name = short(bytes);
    if (file.endsWith('.html')) {
      const page = bytes.toString();
      if (!MARK_LINE.test(page)) throw new Error(`${file.slice(1)} needs a line <meta name="annai-page" content="">`);
      name = short(page.replace(MARK_LINE, '$1$2'), '\0', headers ?? '');
      const next = page.replace(MARK_LINE, `$1${name}$2`);
      if (next !== page) {
        marked = false;
        if (!check) await writeFile(url, next);
      }
      bytes = Buffer.from(next);
    }
    hash.update(`${path}\0`).update(bytes).update('\0');
    files[path] = name;
  }
  const langs = /const LANGS = \[([^\]]*)\];/.exec(sw)?.[1] ?? '';
  for (const [, tag] of langs.matchAll(/'([^']+)'/g)) {
    const bytes = await readFile(new URL(`l10n/${tag}.json`, root));
    hash.update(`/l10n/${tag}.json\0`).update(bytes).update('\0');
    // Named in the manifest too, so an update copies a catalog that hasn't changed (L6 review 3).
    files[`/l10n/${tag}.json`] = short(bytes);
  }
  if (headers) hash.update('/_headers\0').update(headers).update('\0');
  const build = hash.digest('hex').slice(0, 12);
  const next = sw.replace(BUILD_LINE, `const BUILD = '${build}';`);
  const manifestUrl = new URL('shell.json', root);
  const manifest = `${JSON.stringify({ build, files }, null, 2)}\n`;
  const fresh = (await readFile(manifestUrl, 'utf8').catch(() => null)) === manifest;
  const ok = next === sw && fresh && marked;
  if (!check && next !== sw) await writeFile(swUrl, next);
  if (!check && !fresh) await writeFile(manifestUrl, manifest);
  return { ok, build };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const { ok, build } = await stamp(new URL('../', import.meta.url), { check });
  if (check && !ok) {
    console.error(`sw.js, shell.json and the pages' marks aren't stamped for the files annai ships (their build is ${build}). Run: npm run stamp`);
    process.exit(1);
  }
  console.log(`sw.js build ${build}${check ? ' is current' : ''}`);
}

#!/usr/bin/env node
// Whether an address serves this very release of annai: after an upload, on a preview, or at home.
//   node scripts/check-site.mjs <address> [release folder]
// The release is the folder named, and with none the one this script stands in. Asks the address for every file annai fetches
// (build-release.mjs), several at once, and compares the bytes with the release's files and the headers with its _headers rules; no
// file may be a redirect, "/" is the page, and a share sent before the service worker is there goes to Import. Its last line names who
// answered, from the answers' Server headers: Cloudflare names itself, home doesn't, and from some machines the address can still lead
// home. Exits 0 when all of it is so, 1 with a line for each difference, in the files' order, 2 when it couldn't look (no answer, or a
// folder that is no release).
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shipped } from './build-release.mjs';
import { parseHeaders, headersFor } from './headers.mjs';

// How many files are asked at once. A look at annai.guide took 17 to 28 s one after another, and about 4.8, 3.1, 2.8 and 2.0 s at 8, 12,
// 16 and 24 at once (reckoned from a quarter of the files at each); a whole look at 24 then took 1.9 s (2026-12-22, from the machine that
// releases).
const AT_ONCE = 24;

/**
 * How an address differs from the release in dir. @param {string} address @param {string} dir
 * @returns {Promise<{ files: number, wrong: string[], by: string[] }>} files: how many files were asked for; wrong: a line for each
 *   difference; by: who answered, each once, sorted
 */
async function compare(address, dir) {
  const rules = parseHeaders(await readFile(join(dir, '_headers'), 'utf8'));
  const names = await shipped(dir);
  /** @type {Set<string>} */
  const by = new Set();
  /** @param {string} path @param {RequestInit} [init] */
  const ask = async (path, init) => {
    const url = new URL(path.split('/').map(encodeURIComponent).join('/'), address);
    const res = await fetch(url, { ...init, redirect: 'manual' });
    by.add(res.headers.get('Server') ?? 'an unnamed server');
    const to = res.headers.get('Location');
    return { res, body: Buffer.from(await res.arrayBuffer()), answer: to === null ? `${res.status}` : `${res.status} to ${to}`, to: to === null ? null : new URL(to, url).href };
  };
  /** @param {string} path @returns {Promise<string[]>} a line for each difference at this path */
  const differs = async (path) => {
    const own = await readFile(join(dir, path === '/' ? 'index.html' : path));
    const { res, body, answer } = await ask(path);
    if (res.status !== 200) return [`${path}: ${answer}, not 200`];
    const found = body.equals(own) ? [] : [`${path}: other bytes than this release's (${body.length}, not ${own.length})`];
    for (const [name, value] of headersFor(rules, path)) {
      const got = res.headers.get(name);
      if (got !== value) found.push(`${path}: ${got === null ? `no ${name}` : `${name}: ${got}`}, not ${value}`);
    }
    return found;
  };
  const paths = ['/', ...names.map((n) => `/${n}`)];
  /** @type {string[]} */
  const wrong = [];
  // A group at a time, so what differs stays in the files' order whichever answer comes first.
  for (let i = 0; i < paths.length; i += AT_ONCE) wrong.push(...(await Promise.all(paths.slice(i, i + AT_ONCE).map(differs))).flat());
  const share = await ask('/share-target', { method: 'POST' });
  if (share.res.status !== 303 || share.to !== new URL('/#/import', address).href) wrong.push(`/share-target: ${share.answer}, not 303 to /#/import`);
  // Sorted: with several asked at once, which of them answers first is chance.
  return { files: names.length, wrong, by: [...by].sort() };
}

// Always run as a program, never imported. No guard for that: the usual one is false through a linked folder such as "current".
const [typed, dir = fileURLToPath(new URL('..', import.meta.url))] = process.argv.slice(2);
if (!typed) {
  console.error('Which address? node scripts/check-site.mjs <address> [release folder]');
  process.exit(2);
}
// shell.json names a release's files: a folder without it is none.
if (!existsSync(join(dir, 'shell.json'))) {
  console.error(`${dir} is no release of annai: it has no shell.json`);
  process.exit(2);
}
const address = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
try {
  const { files, wrong, by } = await compare(address, dir);
  for (const line of wrong) console.error(line);
  // scripts/release.sh reads "(answered by cloudflare)" as: every answer was Cloudflare's.
  console.log(`${address} ${wrong.length ? `differs from this release in ${wrong.length} place(s)` : `serves this release: ${files} files, their bytes and headers, and both redirect rules`} (answered by ${by.join(' and ')})`);
  // Not process.exit, which cuts off a long report that is still on its way into a pipe.
  process.exitCode = wrong.length ? 1 : 0;
} catch (e) {
  const cause = e instanceof Error && e.cause instanceof Error ? `: ${e.cause.message || /** @type {NodeJS.ErrnoException} */ (e.cause).code}` : '';
  console.error(`${address} could not be checked: ${e instanceof Error ? e.message : e}${cause}`);
  process.exitCode = 2;
}

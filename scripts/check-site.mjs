#!/usr/bin/env node
// Whether an address serves this very release of annai: after an upload, on a preview, or at home.
//   node <release>/scripts/check-site.mjs <address>
// Asks it for every file annai fetches (build-release.mjs) and compares the bytes with the files beside this script and the headers
// with their _headers rules; no file may be a redirect, "/" is the page, and a share sent before the service worker is there goes to
// Import. Exits 0 when all of it is so, 1 with a line for each difference, 2 when it couldn't look (no answer).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shipped } from './build-release.mjs';
import { parseHeaders, headersFor } from './headers.mjs';

/**
 * How an address differs from the release in dir. @param {string} address @param {string} dir
 * @returns {Promise<{ files: number, wrong: string[] }>} files: how many files were asked for; wrong: a line for each difference
 */
async function compare(address, dir) {
  const rules = parseHeaders(await readFile(join(dir, '_headers'), 'utf8'));
  const names = await shipped(dir);
  /** @type {string[]} */
  const wrong = [];
  /** @param {string} path @param {RequestInit} [init] */
  const ask = async (path, init) => {
    const url = new URL(path.split('/').map(encodeURIComponent).join('/'), address);
    const res = await fetch(url, { ...init, redirect: 'manual' });
    const to = res.headers.get('Location');
    return { res, body: Buffer.from(await res.arrayBuffer()), answer: to === null ? `${res.status}` : `${res.status} to ${to}`, to: to === null ? null : new URL(to, url).href };
  };
  for (const path of ['/', ...names.map((n) => `/${n}`)]) {
    const own = await readFile(join(dir, path === '/' ? 'index.html' : path));
    const { res, body, answer } = await ask(path);
    if (res.status !== 200) {
      wrong.push(`${path}: ${answer}, not 200`);
      continue;
    }
    if (!body.equals(own)) wrong.push(`${path}: other bytes than this release's (${body.length}, not ${own.length})`);
    for (const [name, value] of headersFor(rules, path)) {
      const got = res.headers.get(name);
      if (got !== value) wrong.push(`${path}: ${got === null ? `no ${name}` : `${name}: ${got}`}, not ${value}`);
    }
  }
  const share = await ask('/share-target', { method: 'POST' });
  if (share.res.status !== 303 || share.to !== new URL('/#/import', address).href) wrong.push(`/share-target: ${share.answer}, not 303 to /#/import`);
  return { files: names.length, wrong };
}

// Always run as a program, never imported. No guard for that: the usual one is false through a linked folder such as "current".
const typed = process.argv[2];
if (!typed) {
  console.error('Which address? node scripts/check-site.mjs <address>');
  process.exit(2);
}
const address = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
try {
  const { files, wrong } = await compare(address, fileURLToPath(new URL('..', import.meta.url)));
  for (const line of wrong) console.error(line);
  console.log(wrong.length ? `${address} differs from this release in ${wrong.length} place(s)` : `${address} serves this release: ${files} files, their bytes and headers, and both redirect rules`);
  // Not process.exit, which cuts off a long report that is still on its way into a pipe.
  process.exitCode = wrong.length ? 1 : 0;
} catch (e) {
  const cause = e instanceof Error && e.cause instanceof Error ? `: ${e.cause.message}` : '';
  console.error(`${address} could not be checked: ${e instanceof Error ? e.message : e}${cause}`);
  process.exitCode = 2;
}

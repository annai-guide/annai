import http from 'node:http';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { relative, join } from 'node:path';
import { readFile, readdir } from 'node:fs/promises';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, ensureBaseScopes, createTrip } from '../../src/core/scopes.js';
import { Registry } from '../../src/core/registry.js';
import { PluginHost } from '../../src/core/plugins.js';
import { createBackups } from '../../src/core/backup.js';
import { peekArchive, importArchive } from '../../src/core/archive.js';

/**
 * What annai's GitLab backups rely on, asked alike of the stand-in (storage-gitlab.test.js) and of a real GitLab
 * (test/live/gitlab-live.test.js): where the stand-in answers otherwise than GitLab does, the live test says so.
 * @typedef {(url: string, init?: any) => Promise<Response>} Fetch
 * @typedef {{ origin: string, fetch: Fetch, projects: Record<'main' | 'public' | 'internal' | 'open' | 'off' | 'was', string>,
 *   tokens: Record<'all' | 'api' | 'readApi' | 'expired' | 'revoked' | 'other' | 'noProject' | 'noCreate' | 'noRead' | 'noDelete' | 'member', string> }} World
 *   projects: main, open and off are private, open's packages are anyone's to download, off has no registry, was is a renamed project's old path;
 *   tokens: all: every right for main alone; api, readApi: older ones, for the whole account; other: every right, for another project;
 *   noProject to noDelete: one right missing; member: a Developer's, who may not delete
 */

/** Where a server answers otherwise than annai expects, one line each; none when it doesn't. @param {World} w @returns {Promise<string[]>} */
export async function differences(w) {
  /** @type {string[]} */
  const out = [];
  const at = (/** @type {string} */ project, rest = '') => `${w.origin}/api/v4/projects/${encodeURIComponent(project)}${rest}`;
  const ask = (/** @type {string} */ method, /** @type {string} */ url, /** @type {string} */ token, /** @type {string | undefined} */ body = undefined) => w.fetch(url, {
    method, redirect: 'manual', headers: { 'private-token': token, ...(body === undefined ? {} : { 'content-type': 'application/octet-stream' }) }, ...(body === undefined ? {} : { body }),
  });
  /** @param {string} what @param {Promise<Response>} asked @param {number[]} status any of these @param {Record<string, any>} [part] of the answer @returns {Promise<any>} */
  const is = async (what, asked, status, part = {}) => {
    try {
      const res = await asked;
      const text = await res.text();
      /** @type {any} */
      let said = text;
      try {
        said = JSON.parse(text);
      } catch {
        // no JSON
      }
      const same = status.includes(res.status) && Object.entries(part).every(([k, v]) => (v instanceof RegExp ? v.test(String(said?.[k])) : said?.[k] === v));
      if (!same) out.push(`${what}: ${status.join(' or ')} ${Object.entries(part).map(([k, v]) => `${k} ${v}`).join(', ')} expected; it was ${res.status} ${text.slice(0, 300)}`);
      return said;
    } catch (e) {
      out.push(`${what}: no answer a web page may read (${/** @type {any} */ (e)?.message})`);
      return null;
    }
  };
  const { projects: p, tokens: t } = w;
  const main = at(p.main);
  const file = (/** @type {string} */ version, name = 'annai-backup') => `/packages/generic/${name}/${version}/${version}`;
  const run = `test-${Date.now()}`;
  const lacks = (/** @type {string} */ right) => ({ error: 'insufficient_granular_scope', error_description: new RegExp(`\\[${right}\\]`) });

  // The tokens.
  await is('a wrong token', ask('GET', main, 'glpat-nobody-has-this-one'), [401]);
  await is('an expired token', ask('GET', main, t.expired), [401], { error: 'invalid_token' });
  await is('a revoked token', ask('GET', main, t.revoked), [401], { error: 'invalid_token' });
  await is('a token for another project', ask('GET', main, t.other), [403, 404]);
  await is('a token without Project: Read', ask('GET', main, t.noProject), [403], lacks('Project: Read'));
  await is('a token without Package: Create', ask('PUT', at(p.main, file(run)), t.noCreate, 'x'), [403], lacks('Package: Create'));
  await is('a token without Package: Read', ask('GET', at(p.main, '/packages'), t.noRead), [403], lacks('Package: Read'));
  await is('a token without Package: Delete', ask('DELETE', at(p.main, '/packages/0'), t.noDelete), [403], lacks('Package: Delete'));
  await is('an older token that may only read', ask('PUT', at(p.main, file(run)), t.readApi, 'x'), [403], { error: 'insufficient_scope' });
  await is("a Developer's delete", ask('DELETE', at(p.main, '/packages/0'), t.member), [403]);

  // The projects.
  await is('the project', ask('GET', main, t.all), [200], { visibility: 'private', package_registry_access_level: /^(enabled|private)$/ });
  await is('a project that is not there', ask('GET', at(`${p.main}-not-there`), t.api), [404]);
  await is('a public project', ask('GET', at(p.public), t.api), [200], { visibility: 'public' });
  await is('an internal project', ask('GET', at(p.internal), t.api), [200], { visibility: 'internal' });
  await is('a private project whose packages are open', ask('GET', at(p.open), t.api), [200], { visibility: 'private', package_registry_access_level: 'public' });
  await is('a project without a registry', ask('GET', at(p.off), t.api), [200], { package_registry_access_level: 'disabled' });
  await is('its packages', ask('GET', at(p.off, '/packages'), t.api), [403]);
  await is('a package for it', ask('PUT', at(p.off, file(run)), t.api, 'x'), [403]);
  await is('a renamed project', ask('GET', at(p.was), t.api), [301]);
  await is('a package for a renamed project', ask('PUT', at(p.was, file(run)), t.api, 'x'), [201]);

  // A file's life.
  const listed = async (/** @type {string} */ query) => {
    const all = await is(`the packages ${query}`, ask('GET', at(p.main, `/packages?package_type=generic&package_name=annai-backup&order_by=created_at&sort=desc&per_page=100${query}`), t.all), [200]);
    return Array.isArray(all) ? all.filter((x) => String(x.version).startsWith(run)) : [];
  };
  const same = (/** @type {string} */ what, /** @type {unknown} */ got, /** @type {unknown} */ want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) out.push(`${what}: ${JSON.stringify(want)} expected; it was ${JSON.stringify(got)}`);
  };
  await is('a file sent', ask('PUT', at(p.main, file(run)), t.all, 'first'), [201]);
  await is('a second one', ask('PUT', at(p.main, file(`${run}.b`)), t.all, 'second'), [201]);
  await is('one under a longer name', ask('PUT', at(p.main, file(`${run}.c`, 'annai-backup-notes')), t.all, 'third'), [201]);
  same('newest first, the longer name too', (await listed('')).map((x) => `${x.name} ${x.version}`), [`annai-backup-notes ${run}.c`, `annai-backup ${run}.b`, `annai-backup ${run}`]);
  const [mine] = await listed(`&package_version=${run}`);
  same('one version asked for', [mine?.name, mine?.version, typeof mine?.id], ['annai-backup', run, 'number']);
  same('its file', await is('a file fetched', ask('GET', at(p.main, `${file(run)}?download_mode=proxy`), t.all), [200]), 'first');
  await is('a delete', ask('DELETE', at(p.main, `/packages/${mine?.id}`), t.all), [204]);
  same('a listing right after a delete', (await listed('')).map((x) => x.version), [`${run}.c`, `${run}.b`]);
  await is('a deleted file', ask('GET', at(p.main, `${file(run)}?download_mode=proxy`), t.all), [404]);
  await is('a second delete', ask('DELETE', at(p.main, `/packages/${mine?.id}`), t.all), [404]);
  for (const x of await listed('')) await is('the rest deleted', ask('DELETE', at(p.main, `/packages/${x.id}`), t.all), [204]);
  await cutOff(at(p.main, file(`${run}.cut`)), t.all);
  same('after an upload cut off halfway', await listed(''), []);
  return out;
}

/** Sends half of what it says it sends, then hangs up; ends once a server has had a second to do something with it. @param {string} url @param {string} token */
const cutOff = (url, token) => new Promise((resolve) => {
  const req = (url.startsWith('https:') ? https : http).request(url, { method: 'PUT', headers: { 'private-token': token, 'content-type': 'application/octet-stream', 'content-length': 2_000_000 } });
  req.on('error', () => {}); // its own hanging up
  req.write(Buffer.alloc(1_000_000, 1), () => {
    req.destroy();
    setTimeout(resolve, 1000, undefined);
  });
});

const DIR = new URL('../../plugins-official/storage-gitlab/', import.meta.url);
const SERVED = '/plugins/storage-gitlab/';

/** A phone with annai's core and the plugin on it. @param {Fetch} fetch @param {string} [label] */
export async function phone(fetch, label = 'iPhone') {
  /** @type {any[]} */
  const logged = [];
  const registry = new Registry({ log: (ev) => { logged.push(ev); } });
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  /** @type {Map<string, Uint8Array>} */
  const files = new Map();
  for (const e of await readdir(DIR, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const name = relative(fileURLToPath(DIR), join(e.parentPath, e.name));
    files.set(name, new Uint8Array(await readFile(new URL(name, DIR))));
  }
  const host = new PluginHost({ registry, workspace: ws, importModule: (url) => import(url.startsWith(SERVED) ? new URL(url.slice(SERVED.length), DIR).href : url) });
  host.connect({ fetch });
  await host.install(files, { source: 'official' });
  await host.start('storage-gitlab');
  return { store, ws, registry, logged, backups: createBackups({ store, ws, registry, app: 'test', label, noun: 'phone' }) };
}

/**
 * A backup's whole journey through annai itself: Save and test, two encrypted backups of which one is kept, and a wiped phone that finds
 * the backup and restores it. @param {{ project: string, token: string, fetch: Fetch }} o project: its address
 */
export async function journey({ project, token, fetch }) {
  const one = await phone(fetch);
  const trip = await createTrip(one.ws, { title: 'Big Sur' });
  await one.ws.write(trip, '/notes/bixby.md', 'Bixby Bridge, 1932', { author: 'user' });
  const place = await one.backups.add('gitlab');
  await one.backups.update(place, { config: { project }, secret: { token }, encrypt: true, passphrase: 'pine needle', keep: 1 });
  const { note } = await one.backups.check(place);
  // over: an earlier run's backup in the same project is no reason to wait.
  const first = await one.backups.backUp(place, { over: true });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await one.backups.backUp(place, { over: true });
  const listed = (await one.backups.remote(place)).map((b) => b.id);
  const two = await phone(fetch);
  const there = await two.backups.add('gitlab');
  await two.backups.update(there, { config: { project }, secret: { token } });
  const { newer } = await two.backups.check(there);
  const blob = await two.backups.download(there, String(newer?.id));
  const { trips: [back] } = await importArchive(two.store, await peekArchive(blob, 'pine needle'), {});
  return { one, two, place, note, first: first.id, second: second.id, listed, newer: newer?.id, restored: await two.ws.readText(back, '/notes/bixby.md') };
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import vm from 'node:vm';
import { VERSION } from '../../src/app/version.js';

const root = new URL('../../', import.meta.url);
/** The pseudo-locales are made at load in development only, and are not shipped (localization design, "Tests"). */
const PSEUDO = '/src/core/l10n-pseudo.js';

/** @param {string} dir @returns {Promise<string[]>} */
async function walk(dir) {
  /** @type {string[]} */
  const out = [];
  for (const e of await readdir(new URL(dir, root), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(`/${p}`);
  }
  return out;
}

test('the service worker caches exactly the files the app ships', async () => {
  const sw = await readFile(new URL('sw.js', root), 'utf8');
  const block = /const SHELL = \[([\s\S]*?)\];/.exec(sw)?.[1] ?? '';
  const shell = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  // A path listed twice would be copied twice at an update, and the second copy fails it: no update would ever install.
  assert.deepEqual(shell.filter((p, i) => shell[i - 1] === p), [], 'no path is listed twice');
  // LICENSE too, so Settings → About → Read the licence works offline. No "/": every navigation is answered with /index.html.
  const expected = ['/index.html', '/manifest.webmanifest', '/LICENSE', ...(await walk('src')).filter((p) => p !== PSEUDO), ...(await walk('assets')), ...(await walk('skills'))].sort();
  assert.deepEqual(shell, expected);
});

test('one version everywhere', async () => {
  const sw = await readFile(new URL('sw.js', root), 'utf8');
  const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  assert.equal(/const VERSION = '([^']+)'/.exec(sw)?.[1], VERSION);
  assert.equal(pkg.version, VERSION);
});

test('the manifest is installable and offers the share target', async () => {
  const m = JSON.parse(await readFile(new URL('manifest.webmanifest', root), 'utf8'));
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, '/');
  assert.ok(m.icons.some((/** @type {any} */ i) => i.sizes === '512x512' && i.purpose === 'maskable'));
  assert.equal(m.share_target.action, '/share-target');
  assert.ok(m.share_target.params.files[0].accept.includes('image/*'), 'photos can be shared to annai');
});

test('installing fetches the shell past the HTTP cache, so an update never stores stale files', async () => {
  const source = await readFile(new URL('sw.js', root), 'utf8');
  /** @type {Record<string, (e: any) => void>} */
  const handlers = {};
  /** @type {any[]} */
  const asked = [];
  // Development's address, where any file is taken: sw-delta.test.js has what is checked.
  const self = { location: new URL('http://localhost/sw.js'), addEventListener: (/** @type {string} */ type, /** @type {any} */ fn) => { handlers[type] = fn; } };
  const caches = { keys: async () => [], match: async () => new Response('{}'), delete: async () => false, open: async () => ({ put: async () => {} }) };
  const fetch = async (/** @type {any} */ req) => { asked.push(req); return new Response('{}'); };
  // In a service worker, relative URLs resolve against its own location.
  class SwRequest extends Request {
    constructor(/** @type {string} */ u, /** @type {RequestInit} */ init) { super(new URL(u, self.location.href), init); }
  }
  vm.runInNewContext(source, { self, caches, Request: SwRequest, Response, URL, console, crypto, fetch, setTimeout: () => 0 });
  /** @type {Promise<unknown> | undefined} */
  let done;
  handlers.install({ waitUntil: (/** @type {Promise<unknown>} */ p) => { done = p; } });
  await done;
  assert.ok(asked.length > 10);
  for (const r of asked) assert.equal(r instanceof Request ? r.cache : 'default', 'reload', `${r instanceof Request ? r.url : r} is fetched through the HTTP cache`);
});

test('the service worker tells a page its build, on the port the page sends, for Settings → About', async () => {
  const source = await readFile(new URL('sw.js', root), 'utf8');
  /** @type {Record<string, (e: any) => void>} */
  const handlers = {};
  const self = { location: new URL('https://annai.guide/sw.js'), addEventListener: (/** @type {string} */ type, /** @type {any} */ fn) => { handlers[type] = fn; }, skipWaiting: () => {} };
  vm.runInNewContext(source, { self, caches: {}, Request, Response, URL, console });
  /** @type {any[]} */
  const said = [];
  handlers.message({ data: 'build', ports: [{ postMessage: (/** @type {any} */ m) => said.push(m) }] });
  // Through JSON: the object comes from the worker's own realm.
  assert.deepEqual(JSON.parse(JSON.stringify(said)), [{ version: VERSION, build: /const BUILD = '([^']+)'/.exec(source)?.[1] }]);
  // Anything else, or no port, is ignored.
  handlers.message({ data: 'build', ports: [] });
  handlers.message({ data: 'something else', ports: [{ postMessage: (/** @type {any} */ m) => said.push(m) }] });
  assert.equal(said.length, 1);
});

test("a page opens as the app, except the frame Google's search suggestions are drawn in, which is a page of its own (G4)", async () => {
  const source = await readFile(new URL('sw.js', root), 'utf8');
  /** @type {Record<string, (e: any) => void>} */
  const handlers = {};
  const self = { location: new URL('https://annai.guide/sw.js'), addEventListener: (/** @type {string} */ type, /** @type {any} */ fn) => { handlers[type] = fn; } };
  // The cache holds each shipped file under its path.
  const caches = { open: async () => ({ match: async (/** @type {any} */ r) => new Response(new URL(typeof r === 'string' ? r : r.url, 'https://annai.guide').pathname) }) };
  vm.runInNewContext(source, { self, caches, Request, Response, URL, console, fetch: async () => new Response('network') });
  /** @param {string} path @param {string} mode */
  const open = async (path, mode) => {
    /** @type {Promise<Response> | undefined} */
    let answer;
    handlers.fetch({ request: { url: `https://annai.guide${path}`, method: 'GET', mode }, respondWith: (/** @type {Promise<Response>} */ p) => { answer = p; }, waitUntil: () => {} });
    return (await /** @type {Promise<Response>} */ (answer)).text();
  };
  assert.equal(await open('/trips', 'navigate'), '/index.html');
  assert.equal(await open('/src/ui/grounding.html', 'navigate'), '/src/ui/grounding.html');
  assert.equal(await open('/src/ui/grounding.js', 'no-cors'), '/src/ui/grounding.js');
});

test("the worker leaves annai's own site's catalogs to the browser: one slow to answer would keep it running, and Restart now would bring the old version back", async () => {
  const source = await readFile(new URL('sw.js', root), 'utf8');
  /** @type {Record<string, (e: any) => void>} */
  const handlers = {};
  const self = { location: new URL('https://annai.guide/sw.js'), addEventListener: (/** @type {string} */ type, /** @type {any} */ fn) => { handlers[type] = fn; } };
  vm.runInNewContext(source, { self, caches: { open: async () => ({ match: async () => new Response('held') }) }, Request, Response, URL, console });
  /** @param {string} path @param {string} [mode] */
  const takes = (path, mode = 'cors') => {
    let took = false;
    handlers.fetch({ request: { url: `https://annai.guide${path}`, method: 'GET', mode }, respondWith: () => { took = true; }, waitUntil: () => {} });
    return took;
  };
  for (const path of ['/catalog/links.json', '/catalog/plugins.json', '/catalog/l10n/ja.json', '/plugins-official/voice-kokoro/manifest.json', '/shell.json']) assert.equal(takes(path), false, path);
  const { files } = JSON.parse(await readFile(new URL('shell.json', root), 'utf8'));
  for (const path of Object.keys(files)) assert.equal(takes(path), true, path); // all it holds, or annai isn't whole offline
  assert.equal(takes('/nowhere', 'navigate'), true);
});

test("a cache that can't be read, or that misses what it holds, is opened once more, and where that fails too the network answers: annai opens", async () => {
  const source = await readFile(new URL('sw.js', root), 'utf8');
  /** How often the last request opened the cache, and asked the network. */
  let opened = 0, asked = 0;
  /**
   * What answers one request, whose reads of the cache go wrong at these calls, in order; after them they work. As in WebKit
   * (2026-12-22), a cache object whose match failed, or missed what is there, goes on doing so: only one opened anew doesn't.
   * @param {('open' | 'match' | 'miss')[]} fails @param {{ path?: string, online?: boolean, holds?: boolean }} [how] holds: the file is there
   */
  const answer = async (fails, { path = '/', online = true, holds = true } = {}) => {
    const left = [...fails];
    opened = 0;
    asked = 0;
    const fail = (/** @type {string} */ call) => {
      if (left[0] !== call) return false;
      left.shift();
      return true;
    };
    const caches = { open: async () => {
      opened += 1;
      if (fail('open')) throw new TypeError('Failed reading data from the file system');
      const dead = fail('match');
      const empty = !dead && fail('miss') || !holds;
      return { match: async () => { if (dead) throw new TypeError('Internal error'); return empty ? undefined : new Response('the cache'); }, put: async () => { if (dead) throw new TypeError('Internal error'); } };
    } };
    /** @type {Record<string, (e: any) => void>} */
    const handlers = {};
    const self = { location: new URL('https://annai.guide/sw.js'), addEventListener: (/** @type {string} */ type, /** @type {any} */ fn) => { handlers[type] = fn; } };
    vm.runInNewContext(source, { self, caches, Request, Response, URL, console, fetch: async () => { asked += 1; if (!online) throw new TypeError('Load failed'); return new Response('{"the":"network"}'); } });
    /** @type {Promise<Response> | undefined} */
    let answered;
    handlers.fetch({ request: { url: `https://annai.guide${path}`, method: 'GET', mode: path === '/' ? 'navigate' : 'cors' }, respondWith: (/** @type {Promise<Response>} */ p) => { answered = p; }, waitUntil: () => {} });
    return (await /** @type {Promise<Response>} */ (answered)).text();
  };
  assert.equal(await answer([]), 'the cache');
  // Offline, so the second try alone opens it.
  assert.equal(await answer(['open'], { online: false }), 'the cache');
  assert.equal(await answer(['match'], { online: false }), 'the cache');
  assert.equal(await answer(['miss'], { online: false }), 'the cache');
  for (const twice of /** @type {('open' | 'match' | 'miss')[][]} */ ([['open', 'open'], ['match', 'match'], ['open', 'match'], ['miss', 'miss'], ['miss', 'match'], ['match', 'miss']])) assert.equal(await answer(twice), '{"the":"network"}', `${twice}`);
  // A file that isn't there: looked for twice, asked of the network once. A page, and the words of a language not kept (opened a third time to keep them).
  for (const path of ['/', '/l10n/ja.json']) {
    assert.equal(await answer([], { path, holds: false }), '{"the":"network"}', path);
    assert.deepEqual([asked, opened], [1, path === '/' ? 2 : 3], path);
  }
  assert.equal(await answer([], { holds: false }), '{"the":"network"}');
  assert.equal(opened, 2, 'no third look');
  // A catalog, which the network's answer is also kept as: with nowhere to keep it, the screens still have their words.
  assert.equal(await answer(['open', 'open', 'open'], { path: '/l10n/ja.json' }), '{"the":"network"}');
});

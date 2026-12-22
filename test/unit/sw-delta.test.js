import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

// An update downloads only the files that changed (the user, 2026-10-23: "The service worker keeps each file's hash and copies
// unchanged files from the old version"), and is installed only whole: a release takes a few seconds to reach every location of the
// host, and one may still answer with another version's file. These run the real sw.js against a phone's caches and a site, version
// after version.

const SOURCE = await readFile(new URL('../../sw.js', import.meta.url), 'utf8');
const SHELL_BLOCK = /const SHELL = \[([\s\S]*?)\];/;
const SHELL = [...(SHELL_BLOCK.exec(SOURCE)?.[1] ?? '').matchAll(/'(\/[^']*)'/g)].map((m) => m[1]);
const RECORD = '/shell-record.json';
/** The catalogs a site has, which its manifest names after the shell (stamp.mjs). */
const CATALOGS = [...(/const LANGS = \[([^\]]*)\];/.exec(SOURCE)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => `/l10n/${m[1]}.json`);
const hashOf = (/** @type {string} */ text) => createHash('sha256').update(text).digest('hex').slice(0, 12);
const ORIGIN = 'https://annai.guide';
const pathOf = (/** @type {string | Request} */ r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname;
/** The pages: fetched by every install, as their headers carry the site's policy (CSP, Permissions-Policy) of the version that has them. */
const PAGES = ['/', '/index.html', '/src/ui/grounding.html'];
assert.ok(PAGES.every((p) => SHELL.includes(p)));
/** A page as stamp.mjs leaves it: it carries a mark, which the manifest names in place of its hash. @param {string} text */
const pageOf = (text) => `<meta name="annai-page" content="${hashOf(text)}">\n${text}`;
/** What a manifest names a file by: a page's mark, any other file's hash. @param {string} path @param {string} body */
const named = (path, body) => PAGES.includes(path) ? /name="annai-page" content="([^"]*)"/.exec(body)?.[1] ?? '' : hashOf(body);
/** A version's shell cache. @param {string} build */
const C = (build) => `annai-shell-0.1.0-${build}`;
/** What an update that can copy fetches: the manifest, the pages, and these files, in SHELL order. @param {string[]} changed */
const only = (changed, shell = SHELL) => ['/shell.json', ...shell.filter((p) => PAGES.includes(p) || changed.includes(p))];

/** A phone and the site it updates from. The site holds version A of every shell file; `ship` publishes a version's manifest. */
/** @param {{ languages?: string[], origin?: string }} [o] the phone's languages, for the screens' catalog; annai's address */
function phone({ languages = /** @type {string[]} */ ([]), origin = ORIGIN } = {}) {
  /** The phone's caches, in the order they were made: name → path → body. @type {Map<string, Map<string, string>>} */
  const stores = new Map();
  /** The site: path → body. @type {Map<string, string>} */
  const site = new Map([...SHELL, ...CATALOGS].map((p) => [p, p.startsWith('/l10n/') ? '{"a":"version A"}' : PAGES.includes(p) ? pageOf(`the ${p} of version A`) : `the ${p} of version A`]));
  /** Each path the phone asked the site for, in order. @type {string[]} */
  const fetched = [];
  /** @type {string[]} */
  const notReload = [];
  let down = false;
  /** Runs as the site is asked for a path: what else happens meanwhile. @type {Map<string, () => void>} */
  const meanwhile = new Map();
  /** What the location this phone reaches still answers for a path while a release spreads: another version's file, a 404 (null) or a
   * connection that drops ('drop'). @type {Map<string, string | null>} */
  const still = new Map();
  /** Paths the site answers through a redirect. @type {Set<string>} */
  const redirect = new Set();
  /** What the tests change of the phone and the way to it: a filter on what comes, a storage too full for a put, what a cache is asked
   * for, and every put. */
  const hooks = {
    filter: (/** @type {string} */ path, /** @type {string} */ body) => body,
    full: (/** @type {string} */ name, /** @type {string} */ path) => false,
    onRead: (/** @type {string} */ name, /** @type {string} */ path) => {},
    onOpen: (/** @type {string} */ name) => {},
    onDelete: /** @type {(name: string) => unknown} */ (() => {}),
    onPut: /** @type {(name: string, path: string) => unknown} */ (() => {}),
    puts: /** @type {string[]} */ ([]),
  };
  /** A browser's clone of a redirected answer says so too. @param {Response} res @returns {Response} */
  const redirected = (res) => Object.defineProperties(res, { redirected: { value: true }, clone: { value: () => redirected(Response.prototype.clone.call(res)) } });
  const serve = (/** @type {Request} */ req) => {
    if (down) throw new TypeError('Failed to fetch');
    const path = pathOf(req);
    fetched.push(path);
    meanwhile.get(path)?.();
    if (req.cache !== 'reload') notReload.push(path);
    const body = still.has(path) ? still.get(path) : site.get(path);
    if (body === 'drop') throw new TypeError('Failed to fetch');
    if (body === undefined || body === null) return new Response('not found', { status: 404 });
    const res = new Response(hooks.filter(path, body));
    return redirect.has(path) ? redirected(res) : res;
  };
  const open = (/** @type {string} */ name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = /** @type {Map<string, string>} */ (stores.get(name));
    return {
      // As a browser's: a query in what is asked for misses a file kept without one, unless the reader says to ignore it.
      match: async (/** @type {string | Request} */ r, /** @type {{ ignoreSearch?: boolean }} [opts] */ opts) => {
        hooks.onRead(name, pathOf(r));
        const { pathname, search } = new URL(typeof r === 'string' ? r : r.url, ORIGIN);
        const body = store.get(opts?.ignoreSearch ? pathname : pathname + search);
        return body === undefined ? undefined : new Response(body);
      },
      put: async (/** @type {string | Request} */ r, /** @type {Response} */ res) => {
        if (hooks.full(name, pathOf(r))) throw new DOMException('the phone is full', 'QuotaExceededError');
        await hooks.onPut(name, pathOf(r));
        hooks.puts.push(`${name} ${pathOf(r)}`);
        store.set(pathOf(r), await res.text());
      },
    };
  };
  // A cache deleted while it is open stays usable, but what goes in it is gone with it, as in a browser.
  const caches = {
    open: async (/** @type {string} */ n) => { hooks.onOpen(n); return open(n); }, keys: async () => [...stores.keys()],
    delete: async (/** @type {string} */ n) => { await hooks.onDelete(n); return stores.delete(n); },
    match: async (/** @type {string | Request} */ r, /** @type {{ cacheName: string }} */ { cacheName }) => {
      hooks.onRead(cacheName, pathOf(r));
      const body = stores.get(cacheName)?.get(pathOf(r));
      return body === undefined ? undefined : new Response(body);
    },
  };
  class SwRequest extends Request {
    constructor(/** @type {string | Request} */ u, /** @type {RequestInit} */ init) { super(typeof u === 'string' ? new URL(u, `${origin}/sw.js`) : u, init); }
  }

  /** The site publishes a version: its manifest names the build and each of its shell files as the site holds them. */
  const ship = (/** @type {string} */ build, shell = SHELL) => {
    site.set('/shell.json', JSON.stringify({ build, files: Object.fromEntries([...shell, ...CATALOGS].map((p) => [p, named(p, /** @type {string} */ (site.get(p)))])) }));
  };

  /** The versions beside the one annai runs, as its worker sees them. */
  const registration = { installing: /** @type {object | null} */ (null), waiting: /** @type {object | null} */ (null) };
  let claims = 0;
  /** A version's worker: what it listens to. @param {string} build @param {string[]} [shell] */
  const worker = (build, shell = SHELL) => {
    const source = SOURCE.replace(/^const BUILD = '[^']*';$/m, `const BUILD = '${build}';`)
      .replace(SHELL_BLOCK, `const SHELL = ${JSON.stringify(shell)};`);
    /** @type {Record<string, (e: any) => void>} */
    const handlers = {};
    const self = { location: new URL(`${origin}/sw.js`), navigator: { languages }, registration, clients: { claim: async () => { claims += 1; } }, addEventListener: (/** @type {string} */ t, /** @type {any} */ f) => { handlers[t] = f; } };
    vm.runInNewContext(source, {
      self, caches, Request: SwRequest, Response, URL, console, TextDecoder, crypto,
      fetch: async (/** @type {Request} */ r) => serve(r),
      setTimeout: (/** @type {() => void} */ f, /** @type {number} */ ms) => setTimeout(f, ms).unref(),
    });
    return handlers;
  };

  /**
   * The phone installs a version of sw.js: its build and its SHELL. Resolves with the paths that install fetched, or fails as it does.
   * @param {string} build @param {string[]} [shell]
   */
  const install = async (build, shell = SHELL) => {
    const from = fetched.length;
    /** @type {Promise<unknown> | undefined} */
    let done;
    worker(build, shell).install({ waitUntil: (/** @type {Promise<unknown>} */ p) => { done = p; } });
    await done;
    return fetched.slice(from);
  };

  /** A version takes over, as annai closes or on Restart now. @param {string} build */
  const activate = async (build) => {
    /** @type {Promise<unknown> | undefined} */
    let done;
    worker(build).activate({ waitUntil: (/** @type {Promise<unknown>} */ p) => { done = p; } });
    await done;
  };

  /** annai opens on this version: the page it opens with, and `after`, what the worker still does then. @param {string} build @param {string} [path] @param {string} [mode] */
  const start = async (build, path = '/', mode = 'navigate') => {
    /** @type {Promise<Response> | undefined} */
    let answer;
    /** @type {Promise<unknown>[]} */
    const after = [];
    worker(build).fetch({ request: { url: `${origin}${path}`, method: 'GET', mode }, respondWith: (/** @type {Promise<Response>} */ p) => { answer = p; }, waitUntil: (/** @type {Promise<unknown>} */ p) => { after.push(p); } });
    return { page: await (await /** @type {Promise<Response>} */ (answer)).text(), after: Promise.all(after) };
  };

  /** What a version's cache holds, and its record. @param {string} build */
  const cacheOf = (build) => {
    const store = stores.get(`annai-shell-0.1.0-${build}`);
    const raw = store?.get(RECORD);
    return { store, record: raw === undefined ? undefined : JSON.parse(raw) };
  };
  return { stores, site, still, redirect, hooks, fetched, notReload, meanwhile, ship, install, activate, start, registration, claims: () => claims, cacheOf, offline: () => { down = true; }, online: () => { down = false; } };
}

/** The record a whole cache should carry: what names each shell file it holds. @param {Map<string, string>} store @param {string[]} [shell] */
const recordOf = (store, shell = SHELL) => ({ files: Object.fromEntries(shell.map((p) => [p, named(p, /** @type {string} */ (store.get(p)))])) });

/** That a version's cache holds the site's file under each path of the shell, and its record says so. @param {ReturnType<typeof phone>} p @param {string} build */
const whole = (p, build) => {
  const { store, record } = p.cacheOf(build);
  assert.ok(store);
  for (const path of SHELL) {
    assert.equal(store.get(path), p.site.get(path), `${path} is the site's`);
    assert.equal(record.files[path], named(path, /** @type {string} */ (store.get(path))), `${path} is in the record`);
  }
};

test('a first install fetches the whole shell, past the HTTP cache, and records the hash of each file it holds', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  const got = await p.install('aaaaaaaaaaaa');
  assert.deepEqual(got, ['/shell.json', ...SHELL], 'every file, and the manifest they are checked by');
  const { store, record } = p.cacheOf('aaaaaaaaaaaa');
  assert.ok(store);
  for (const path of SHELL) assert.equal(store.get(path), p.site.get(path));
  assert.deepEqual(record, recordOf(store));
  assert.deepEqual(p.notReload, []);
});

test('an update fetches only the file that changed, the pages and the manifest, and copies the rest from the version before', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.ship('bbbbbbbbbbbb');
  assert.deepEqual(await p.install('bbbbbbbbbbbb'), only(['/src/core/sun.js']));
  const { store, record } = p.cacheOf('bbbbbbbbbbbb');
  assert.ok(store);
  for (const path of SHELL) assert.equal(store.get(path), p.site.get(path), `${path} is the site's`);
  assert.deepEqual(record, recordOf(store));
  assert.deepEqual(p.notReload, [], 'the manifest too is fetched past the HTTP cache');
});

test('a file missing from the old cache is fetched', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.cacheOf('aaaaaaaaaaaa').store?.delete('/src/ui/shell.js');
  p.ship('bbbbbbbbbbbb');
  assert.deepEqual(await p.install('bbbbbbbbbbbb'), only(['/src/ui/shell.js']));
  assert.equal(p.cacheOf('bbbbbbbbbbbb').store?.get('/src/ui/shell.js'), 'the /src/ui/shell.js of version A');
});

test('a cache whose record is missing or unreadable is copied from not at all', async () => {
  for (const bad of [null, 'not json', '[]', '{"files":7}', '{"files":null}', '{"other":{}}']) {
    const p = phone();
    p.ship('aaaaaaaaaaaa');
    await p.install('aaaaaaaaaaaa');
    const old = /** @type {Map<string, string>} */ (p.cacheOf('aaaaaaaaaaaa').store);
    if (bad === null) old.delete(RECORD); // a version from before records
    else old.set(RECORD, bad);
    p.ship('bbbbbbbbbbbb');
    assert.deepEqual(await p.install('bbbbbbbbbbbb'), ['/shell.json', ...SHELL], `record ${bad}`);
    assert.equal(p.stores.get('annai-shell-0.1.0-aaaaaaaaaaaa'), old, 'and it stays: annai may be running from it');
  }
});

test("what an install cut off part-way left (its worker stopped: no record, or an older worker's mark) is thrown away, and the next one copies from the version before", async () => {
  for (const mark of ['{"partial":true}', null]) {
    const p = phone();
    p.ship('aaaaaaaaaaaa');
    await p.install('aaaaaaaaaaaa');
    p.ship('bbbbbbbbbbbb');
    p.stores.set('annai-shell-0.1.0-bbbbbbbbbbbb', new Map([['/src/core/moon.js', 'left over'], ...(mark ? [/** @type {[string, string]} */ ([RECORD, mark])] : [])]));
    assert.deepEqual(await p.install('bbbbbbbbbbbb'), only([]), `${mark}`);
    whole(p, 'bbbbbbbbbbbb');
    assert.equal(p.cacheOf('bbbbbbbbbbbb').store?.has('/src/core/moon.js'), false, `${mark}`);
  }
});

test('a hash in the record that is not the manifest\'s, or none, is fetched', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  const old = /** @type {Map<string, string>} */ (p.cacheOf('aaaaaaaaaaaa').store);
  const record = JSON.parse(/** @type {string} */ (old.get(RECORD)));
  record.files['/src/core/sun.js'] = '000000000000';
  record.files['/src/core/time.js'] = 7;
  delete record.files['/src/core/tsv.js'];
  old.set(RECORD, JSON.stringify(record));
  p.ship('bbbbbbbbbbbb');
  assert.deepEqual(await p.install('bbbbbbbbbbbb'), only(['/src/core/sun.js', '/src/core/time.js', '/src/core/tsv.js']));
});

test('with two older caches, the newest is copied from, and the older one fills what it lacks', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  // B changes two files and waits (installed, never activated, so A's cache stays).
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.site.set('/src/core/time.js', 'time, version B');
  p.ship('bbbbbbbbbbbb');
  await p.install('bbbbbbbbbbbb');
  // C keeps B's sun, and takes time back to A's.
  p.site.set('/src/core/time.js', 'the /src/core/time.js of version A');
  p.ship('cccccccccccc');
  assert.deepEqual(await p.install('cccccccccccc'), only([]), "B's sun is copied, and A's time");
  whole(p, 'cccccccccccc');
});

test('an update while offline fails, and the version running keeps its cache as it was', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  const before = new Map(p.cacheOf('aaaaaaaaaaaa').store);
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.ship('bbbbbbbbbbbb');
  p.offline();
  await assert.rejects(p.install('bbbbbbbbbbbb'), /Failed to fetch/);
  assert.deepEqual([...p.stores.keys()], ['annai-shell-0.1.0-aaaaaaaaaaaa'], 'B has not even a cache');
  assert.deepEqual(p.cacheOf('aaaaaaaaaaaa').store, before);
  p.online();
  assert.deepEqual(await p.install('bbbbbbbbbbbb'), only(['/src/core/sun.js']));
});

test("while shell.json isn't the new build's, or can't be had, an update asks for nothing else and isn't installed; the next check takes it", async () => {
  // A release spreads: the location that answers has the new sw.js, and still the old shell.json (or a later release's).
  for (const manifest of ['the old one', '{"build":"cccccccccccc","files":{}}', null, 'drop', '<html>Sign in to the hotel Wi-Fi</html>']) {
    const p = phone();
    p.ship('aaaaaaaaaaaa');
    await p.install('aaaaaaaaaaaa');
    const before = new Map(p.cacheOf('aaaaaaaaaaaa').store);
    p.still.set('/shell.json', manifest === 'the old one' ? /** @type {string} */ (p.site.get('/shell.json')) : manifest);
    p.site.set('/src/core/sun.js', 'the sun, version B');
    p.ship('bbbbbbbbbbbb');
    p.fetched.length = 0;
    await assert.rejects(p.install('bbbbbbbbbbbb'), undefined, `manifest ${manifest}`);
    assert.deepEqual(p.fetched, ['/shell.json'], `one small file, and not the shell (manifest ${manifest})`);
    assert.deepEqual([...p.stores], [['annai-shell-0.1.0-aaaaaaaaaaaa', before]], 'the version running is as it was');
    p.still.clear();
    assert.deepEqual(await p.install('bbbbbbbbbbbb'), only(['/src/core/sun.js']));
    assert.deepEqual(p.cacheOf('bbbbbbbbbbbb').record, recordOf(/** @type {Map<string, string>} */ (p.cacheOf('bbbbbbbbbbbb').store)));
  }
});

test("an update that gets one file of another version, or can't get it, isn't installed, and the next check fetches only that file", async () => {
  // The release has reached this phone's location but for one file: the old version's still comes, or a 404 (a file the old one hadn't),
  // or the connection drops. Two files changed; sun.js comes right.
  for (const path of ['/src/core/time.js', '/index.html', '/', '/l10n/ja.json']) {
    for (const answer of ["A's", "the version's between", null, 'drop']) {
      const p = phone({ languages: ['ja-JP'] });
      p.ship('aaaaaaaaaaaa');
      await p.install('aaaaaaaaaaaa');
      const before = new Map(p.cacheOf('aaaaaaaaaaaa').store);
      // "Between": the phone missed a release, whose file the location still serves: neither what the phone has nor what it is to get.
      p.still.set(path, answer === "A's" ? /** @type {string} */ (p.site.get(path)) : answer);
      p.site.set('/src/core/sun.js', 'the sun, version B');
      p.site.set(path, PAGES.includes(path) ? pageOf('version B') : '{"a":"version B"}');
      p.ship('bbbbbbbbbbbb');
      const what = `${path}: ${answer}`;
      await assert.rejects(p.install('bbbbbbbbbbbb'), (/** @type {any} */ e) => e.message.endsWith(` ${path}`), `${what}: it fails, and says which file`);
      assert.deepEqual(p.cacheOf('aaaaaaaaaaaa').store, before, `${what}: the version running is as it was`);
      assert.equal(p.cacheOf('bbbbbbbbbbbb').store?.has(path), false, `${what}: the wrong file is kept nowhere`);
      p.still.clear();
      const next = await p.install('bbbbbbbbbbbb');
      assert.deepEqual(next, path.startsWith('/l10n/') ? [...only([]), path] : only([path]), `${what}: what came right isn't fetched again`);
      whole(p, 'bbbbbbbbbbbb');
      assert.equal(p.cacheOf('bbbbbbbbbbbb').store?.get('/l10n/ja.json'), p.site.get('/l10n/ja.json'));
    }
  }
});

test('a first install that gets a file of another version, or an old shell.json, keeps nothing wrong, and the next open installs the rest', async () => {
  // The page that opened runs from the network; with no worker, the next open does too, and installs again.
  const p = phone();
  p.still.set('/src/core/sun.js', 'the sun of the version before');
  p.ship('aaaaaaaaaaaa');
  await assert.rejects(p.install('aaaaaaaaaaaa'), /sun\.js/);
  assert.equal(p.cacheOf('aaaaaaaaaaaa').store?.has('/src/core/sun.js'), false);
  p.still.clear();
  assert.deepEqual(await p.install('aaaaaaaaaaaa'), only(['/src/core/sun.js']), 'the rest of the shell is not fetched again');
  whole(p, 'aaaaaaaaaaaa');
  const q = phone();
  q.ship('aaaaaaaaaaaa');
  q.still.set('/shell.json', '{"build":"000000000000","files":{}}');
  await assert.rejects(q.install('aaaaaaaaaaaa'), /shell\.json/);
  assert.deepEqual(q.fetched, ['/shell.json']);
  q.still.clear();
  assert.deepEqual(await q.install('aaaaaaaaaaaa'), ['/shell.json', ...SHELL]);
});

test("a later release whose page comes while the running build's worker alone changes doesn't touch the running version's cache", async () => {
  // sw.js changed and no shell file did: the same build, so the same cache, the one annai runs from.
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  const page = p.cacheOf('aaaaaaaaaaaa').store?.get('/index.html');
  p.still.set('/index.html', pageOf('the page of version B'));
  await assert.rejects(p.install('aaaaaaaaaaaa'), /index\.html/);
  assert.equal(p.cacheOf('aaaaaaaaaaaa').store?.get('/index.html'), page);
});

test('in development (localhost) files change without a stamp, and annai still installs, but for a file that is missing', async () => {
  const p = phone({ origin: 'http://localhost:8790' });
  p.ship('aaaaaaaaaaaa');
  /** Every shell file is in the version's cache, as the site holds it; a page's mark isn't looked at. @param {string} build */
  const taken = (build) => {
    for (const path of SHELL) assert.equal(p.cacheOf(build).store?.get(path), p.site.get(path), path);
  };
  p.site.set('/src/core/sun.js', 'the sun, edited since the stamp');
  await p.install('aaaaaaaaaaaa');
  taken('aaaaaaaaaaaa');
  p.site.set('/src/core/time.js', 'time, edited too');
  await p.install('bbbbbbbbbbbb');
  taken('bbbbbbbbbbbb');
  // A page with no mark at all is taken too.
  p.site.set('/index.html', 'a page being written');
  await p.install('dddddddddddd');
  assert.equal(p.cacheOf('dddddddddddd').store?.get('/index.html'), 'a page being written');
  // Older stamps' files go here too, as the page opens.
  await (await p.start('dddddddddddd')).after;
  assert.deepEqual([...p.stores.keys()], [C('dddddddddddd')]);
  p.site.delete('/src/core/sun.js');
  await assert.rejects(p.install('cccccccccccc'), /sun\.js/);
});

test('a file added to SHELL is fetched; one taken out is neither fetched nor kept', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  const next = [...SHELL.filter((path) => path !== '/src/core/sun.js'), '/src/core/moon.js'];
  p.site.set('/src/core/moon.js', 'the moon');
  p.ship('bbbbbbbbbbbb', next);
  assert.deepEqual(await p.install('bbbbbbbbbbbb', next), only(['/src/core/moon.js'], next));
  const { store, record } = p.cacheOf('bbbbbbbbbbbb');
  assert.ok(store);
  assert.equal(store.has('/src/core/sun.js'), false);
  assert.equal(store.get('/src/core/moon.js'), 'the moon');
  assert.deepEqual(record, recordOf(store, next));
});

test('a version from before this check that kept another version\'s file is put right by the next update: its record says what it holds', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  const { store, record } = p.cacheOf('aaaaaaaaaaaa');
  assert.ok(store);
  store.set('/src/core/sun.js', 'the sun, half released');
  store.set(RECORD, JSON.stringify({ files: { ...record.files, '/src/core/sun.js': hashOf('the sun, half released') } }));
  p.ship('bbbbbbbbbbbb');
  assert.deepEqual(await p.install('bbbbbbbbbbbb'), only(['/src/core/sun.js']));
  whole(p, 'bbbbbbbbbbbb');
});

test('a new sw.js with the same build (a change to the worker alone) fetches only the manifest and the pages, and keeps the record', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  const { store, record } = p.cacheOf('aaaaaaaaaaaa');
  const before = new Map(store);
  assert.deepEqual(await p.install('aaaaaaaaaaaa'), only([]));
  assert.deepEqual(p.cacheOf('aaaaaaaaaaaa').record, record);
  before.set(RECORD, /** @type {string} */ (store?.get(RECORD))); // the same files, in any order
  assert.deepEqual(store, before);
});

test("an install whose cache was deleted meanwhile fails, so it never runs on an empty cache", async () => {
  // B waits; C installs, and while it fetches, every shell cache but B's is deleted, C's too: an older worker's activate does that as B
  // takes over (Restart now), and a start's delete issued just before C began installing can.
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.ship('bbbbbbbbbbbb');
  await p.install('bbbbbbbbbbbb');
  p.site.set('/src/core/sun.js', 'the sun, version C');
  p.ship('cccccccccccc');
  p.meanwhile.set('/src/core/sun.js', () => {
    for (const name of p.stores.keys()) if (name !== 'annai-shell-0.1.0-bbbbbbbbbbbb') p.stores.delete(name);
  });
  await assert.rejects(p.install('cccccccccccc'), /cache/);
  assert.deepEqual([...p.stores.keys()], ['annai-shell-0.1.0-bbbbbbbbbbbb']);
  // The next check tries again, and copies from B.
  p.meanwhile.clear();
  assert.deepEqual(await p.install('cccccccccccc'), only(['/src/core/sun.js']));
});

test("an update that changes one file fetches no catalog: an unchanged one is copied, checked by its own hash (L6 review 3)", async () => {
  const p = phone({ languages: ['ja-JP'] });
  p.ship('aaaaaaaaaaaa');
  const first = await p.install('aaaaaaaaaaaa');
  assert.ok(first.includes('/l10n/ja.json'), 'the first install fetches it');
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.ship('bbbbbbbbbbbb');
  assert.deepEqual(await p.install('bbbbbbbbbbbb'), only(['/src/core/sun.js']), 'no catalog fetched');
  assert.equal(p.cacheOf('bbbbbbbbbbbb').store?.get('/l10n/ja.json'), '{"a":"version A"}', 'copied');
  // A changed catalog is fetched.
  p.site.set('/l10n/ja.json', '{"a":"version C"}');
  p.ship('cccccccccccc');
  assert.deepEqual(await p.install('cccccccccccc'), [...only([]), '/l10n/ja.json']);
  assert.equal(p.cacheOf('cccccccccccc').store?.get('/l10n/ja.json'), '{"a":"version C"}');
  // One the old cache holds with other words than its manifest says (kept later by cache-words) is fetched, not trusted.
  p.cacheOf('cccccccccccc').store?.set('/l10n/ja.json', '{"a":"from the device"}');
  p.site.set('/src/core/sun.js', 'the sun, version D');
  p.ship('dddddddddddd');
  assert.deepEqual(await p.install('dddddddddddd'), [...only(['/src/core/sun.js']), '/l10n/ja.json']);
});

test('a redirected answer is never taken, a page least of all: annai would not open on it', async () => {
  for (const path of [...PAGES, '/src/core/sun.js']) {
    const p = phone();
    p.ship('aaaaaaaaaaaa');
    await p.install('aaaaaaaaaaaa');
    p.site.set('/src/core/sun.js', 'the sun, version B');
    p.ship('bbbbbbbbbbbb');
    p.redirect.add(path);
    await assert.rejects(p.install('bbbbbbbbbbbb'), (/** @type {any} */ e) => e.message.endsWith(` ${path}`), path);
    assert.equal(p.cacheOf('bbbbbbbbbbbb').store?.has(path), false, `${path} is kept nowhere`);
    p.redirect.clear();
    await p.install('bbbbbbbbbbbb');
    whole(p, 'bbbbbbbbbbbb');
  }
});

test('a filter that adds its script to every page, at every fetch, stops neither a first install nor an update: a page is known by its mark', async () => {
  const p = phone();
  p.hooks.filter = (path, body) => PAGES.includes(path) ? `<script src="https://filter.example/added.js"></script>\n${body}\n<script>/* added */</script>` : body;
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.ship('bbbbbbbbbbbb');
  assert.deepEqual(await p.install('bbbbbbbbbbbb'), only(['/src/core/sun.js']));
  const { store, record } = p.cacheOf('bbbbbbbbbbbb');
  assert.ok(store);
  assert.deepEqual(record, recordOf(store), 'whole');
  for (const path of PAGES) assert.equal(store.get(path), p.hooks.filter(path, /** @type {string} */ (p.site.get(path))), `${path} as it came`);
});

test('a page from a location still on the version before, its words the same under the old headers, is not taken: its mark is the old one', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  const old = /** @type {string} */ (p.site.get('/index.html'));
  // The release changes _headers alone: the page's words are A's, its mark is B's.
  p.site.set('/index.html', old.replace(/content="[^"]*"/, 'content="0123456789ab"'));
  p.ship('bbbbbbbbbbbb');
  p.still.set('/index.html', old);
  await assert.rejects(p.install('bbbbbbbbbbbb'), /: \/index\.html$/);
  p.still.clear();
  await p.install('bbbbbbbbbbbb');
  whole(p, 'bbbbbbbbbbbb');
});

test('on a nearly full phone, what a failed install left does not hide the version running: each try asks only for what no cache holds', async () => {
  const p = phone({ languages: ['ja-JP'] }); // a catalog too, which only the running version's cache holds
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.ship('bbbbbbbbbbbb');
  // No room for any file, though the small record still fits.
  p.hooks.full = (name, path) => name === C('bbbbbbbbbbbb') && path !== RECORD;
  for (const attempt of [1, 2, 3]) {
    const from = p.fetched.length;
    await assert.rejects(p.install('bbbbbbbbbbbb'), /not this version/);
    assert.deepEqual(p.fetched.slice(from), only(['/src/core/sun.js']), `try ${attempt}`);
  }
  p.hooks.full = () => false;
  assert.deepEqual(await p.install('bbbbbbbbbbbb'), only(['/src/core/sun.js']));
  whole(p, 'bbbbbbbbbbbb');
});

test('a try after a failed one writes only what its cache lacks: a full phone has no room to write the shell twice', async () => {
  const p = phone({ languages: ['ja-JP'] });
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.site.set('/src/core/time.js', 'time, version B');
  p.ship('bbbbbbbbbbbb');
  p.still.set('/src/core/time.js', 'the /src/core/time.js of version A');
  await assert.rejects(p.install('bbbbbbbbbbbb'), /time\.js/);
  p.still.clear();
  p.hooks.puts.length = 0;
  await p.install('bbbbbbbbbbbb');
  whole(p, 'bbbbbbbbbbbb');
  assert.deepEqual(p.hooks.puts.sort(), [...PAGES, '/src/core/time.js', RECORD].map((path) => `${C('bbbbbbbbbbbb')} ${path}`).sort());
});

test("releases that fail leave no pile: each one's install copies from the failed one before it, and the next start deletes all but the newest", async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.still.set('/index.html', 'a page with no mark'); // every release from here fails
  // Not in the order of their names, which are hashes: the newest is the one made last.
  for (const [build, path] of [['bbbbbbbbbbbb', '/src/core/sun.js'], ['dddddddddddd', '/src/core/time.js'], ['cccccccccccc', '/src/core/tsv.js']]) {
    p.site.set(path, `${path} of ${build}`);
    p.ship(build);
    const from = p.fetched.length;
    await assert.rejects(p.install(build), /index\.html/);
    assert.deepEqual(p.fetched.slice(from), only([path]), `${build}: what the one before got right is copied`);
  }
  const before = new Map(p.cacheOf('aaaaaaaaaaaa').store);
  const newest = new Map(p.cacheOf('cccccccccccc').store);
  p.offline();
  const { page, after } = await p.start('aaaaaaaaaaaa');
  assert.equal(page, before.get('/index.html'), 'annai opens, with no connection too');
  await after;
  assert.deepEqual([...p.stores], [[C('aaaaaaaaaaaa'), before], [C('cccccccccccc'), newest]], "the running version's, as it was, and the newest failed try's");
  p.online();
  p.still.clear();
  assert.deepEqual(await p.install('cccccccccccc'), only([]), 'which has all but what failed');
  whole(p, 'cccccccccccc');
});

test('the next try after a start asks only for what is missing', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.site.set('/src/core/time.js', 'time, version B');
  p.ship('bbbbbbbbbbbb');
  p.still.set('/src/core/time.js', null);
  await assert.rejects(p.install('bbbbbbbbbbbb'), /time\.js/);
  p.still.clear();
  p.stores.set('annai-inbox', new Map([['/inbox/1', 'a shared photo']])); // made after the failed try: not a shell cache
  await (await p.start('aaaaaaaaaaaa')).after;
  assert.deepEqual(await p.install('bbbbbbbbbbbb'), only(['/src/core/time.js']));
  whole(p, 'bbbbbbbbbbbb');
});

test("older versions' files go at the first start on the new version, not as it takes over: WebKit runs that as annai closes, and can lose every cache", async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.ship('bbbbbbbbbbbb');
  p.stores.set('annai-inbox', new Map([['/inbox/1', 'a shared photo']]));
  await p.install('bbbbbbbbbbbb');
  const before = [...p.stores].map(([name, store]) => /** @type {const} */ ([name, new Map(store)]));
  await p.activate('bbbbbbbbbbbb');
  assert.deepEqual([...p.stores], before, 'taking over deletes nothing');
  assert.equal(p.claims(), 1, 'and it takes the pages');
  // Nor does a request that isn't a start: a file, or the frame of the search suggestions.
  for (const [path, mode] of [['/src/core/sun.js', 'cors'], ['/src/ui/grounding.html', 'navigate']]) await (await p.start('bbbbbbbbbbbb', path, mode)).after;
  assert.deepEqual([...p.stores], before);
  await (await p.start('bbbbbbbbbbbb')).after;
  assert.deepEqual([...p.stores.keys()], ['annai-inbox', C('bbbbbbbbbbbb')]);
  whole(p, 'bbbbbbbbbbbb');
});

test('a start is never held up by the deleting, nor stopped by one that fails: the next start deletes', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.ship('bbbbbbbbbbbb');
  await p.install('bbbbbbbbbbbb');
  p.hooks.onDelete = () => new Promise(() => {}); // never ends
  assert.equal((await p.start('bbbbbbbbbbbb')).page, p.site.get('/index.html'));
  p.hooks.onDelete = () => { throw new TypeError('Internal error'); };
  await (await p.start('bbbbbbbbbbbb')).after;
  assert.deepEqual([...p.stores.keys()], [C('aaaaaaaaaaaa'), C('bbbbbbbbbbbb')]);
  p.hooks.onDelete = () => {};
  await (await p.start('bbbbbbbbbbbb')).after;
  assert.deepEqual([...p.stores.keys()], [C('bbbbbbbbbbbb')]);
});

test('a start that fails to open deletes nothing', async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.ship('bbbbbbbbbbbb');
  await p.install('bbbbbbbbbbbb');
  p.hooks.onRead = (name) => { if (name === C('bbbbbbbbbbbb')) throw new TypeError('Internal error'); };
  p.offline();
  await assert.rejects(p.start('bbbbbbbbbbbb'), /Failed to fetch/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...p.stores.keys()], [C('aaaaaaaaaaaa'), C('bbbbbbbbbbbb')]);
});

test("a start deletes nothing while a version waits or installs (a second window opened), nor once one begins to: its cache is among them", async () => {
  const p = phone();
  for (const build of ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc', 'dddddddddddd']) {
    p.ship(build);
    await p.install(build);
  }
  const all = [...p.stores.keys()];
  for (const which of /** @type {const} */ (['waiting', 'installing'])) {
    p.registration[which] = {};
    await (await p.start('cccccccccccc')).after;
    assert.deepEqual([...p.stores.keys()], all, which);
    p.registration[which] = null;
    // The browser finds an update while the first cache goes.
    const q = phone();
    for (const name of all) q.stores.set(name, new Map(p.stores.get(name)));
    q.hooks.onDelete = () => { q.registration[which] = {}; };
    await (await q.start('cccccccccccc')).after;
    assert.deepEqual([...q.stores.keys()], all.slice(1), `${which} from the first one on`);
  }
});

test("another version's cache that can't be read stops no update: its files are fetched, and what a cache before it holds is copied", async () => {
  for (const unread of [RECORD, '/src/core/time.js', '/l10n/ja.json']) {
    const p = phone({ languages: ['ja-JP'] });
    p.ship('aaaaaaaaaaaa');
    await p.install('aaaaaaaaaaaa');
    p.hooks.onRead = (name, path) => { if (name === C('aaaaaaaaaaaa') && path === unread) throw new TypeError('Internal error'); };
    p.site.set('/src/core/sun.js', 'the sun, version B');
    p.ship('bbbbbbbbbbbb');
    const got = await p.install('bbbbbbbbbbbb');
    assert.ok(got.includes(unread === RECORD ? '/src/core/time.js' : unread), `${unread}: fetched`);
    whole(p, 'bbbbbbbbbbbb');
    assert.equal(p.cacheOf('bbbbbbbbbbbb').store?.get('/l10n/ja.json'), p.site.get('/l10n/ja.json'));
    // B waits, and now it is the one that can't be read, the newest: C copies from A.
    p.hooks.onRead = (name, path) => { if (name === C('bbbbbbbbbbbb') && path === unread) throw new TypeError('Internal error'); };
    p.site.set('/src/core/sun.js', 'the sun, version C');
    p.ship('cccccccccccc');
    assert.deepEqual(await p.install('cccccccccccc'), only(['/src/core/sun.js']), `${unread}: A's are copied`);
  }
});

test("another version's cache that can't be opened is passed over: its files are fetched", async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.hooks.onOpen = (name) => { if (name === C('aaaaaaaaaaaa')) throw new TypeError('Internal error'); };
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.ship('bbbbbbbbbbbb');
  assert.ok((await p.install('bbbbbbbbbbbb')).includes('/src/core/time.js'));
  whole(p, 'bbbbbbbbbbbb');
});

test("a storage error as an install reads its own record fails it: the running version's cache is never taken for one with none", async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  const running = /** @type {Map<string, string>} */ (p.cacheOf('aaaaaaaaaaaa').store);
  const before = new Map(running);
  let failed = false;
  p.hooks.onRead = (name, path) => {
    if (path !== RECORD || failed) return;
    failed = true;
    throw new TypeError('Internal error');
  };
  // A release of sw.js alone: the same build, so the install goes into the running cache.
  await assert.rejects(p.install('aaaaaaaaaaaa'), /Internal error/);
  assert.equal(p.cacheOf('aaaaaaaaaaaa').store, running, 'not made anew');
  assert.deepEqual(running, before);
  // The last look, whether the cache is still there, is as strict: no answer is no yes.
  p.ship('bbbbbbbbbbbb');
  p.hooks.onRead = (name, path) => { if (name === C('bbbbbbbbbbbb') && path === RECORD && p.cacheOf('bbbbbbbbbbbb').record) throw new TypeError('Internal error'); };
  await assert.rejects(p.install('bbbbbbbbbbbb'), /Internal error/);
});

test("this version's cache deleted while it still reads what to copy fails the install: it never runs on an empty cache", async () => {
  const p = phone();
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.ship('bbbbbbbbbbbb');
  await p.install('bbbbbbbbbbbb'); // waits
  p.site.set('/src/core/sun.js', 'the sun, version C');
  p.ship('cccccccccccc');
  p.still.set('/src/core/sun.js', 'the sun, version B');
  await assert.rejects(p.install('cccccccccccc'), /sun\.js/); // C's cache: everything but sun.js
  p.still.clear();
  // C tries again, reads what its own cache holds, and goes on to B's. There, once, the others are deleted: by an older worker's
  // activate (Restart now), or a start's delete issued just before C began installing.
  let restarted = false;
  p.hooks.onRead = (name) => {
    if (restarted || name !== C('bbbbbbbbbbbb')) return;
    restarted = true;
    for (const other of [...p.stores.keys()]) if (other !== name) p.stores.delete(other);
  };
  await assert.rejects(p.install('cccccccccccc'), /cache was deleted/);
  assert.equal(restarted, true);
  assert.deepEqual([...p.stores.keys()], [C('bbbbbbbbbbbb')]);
  assert.deepEqual(await p.install('cccccccccccc'), only(['/src/core/sun.js']));
  whole(p, 'cccccccccccc');
});

// Chromium, stopped just after an update, can lose one saved file (2026-12-22). annai then opens only with a connection, so the next
// start online keeps the file again, when it is this version's own.

/** A phone on version A whose cache has lost these files. '/' is the page '/index.html' is, as stamp.mjs names both.
 * @param {string[]} lost @param {Parameters<typeof phone>[0]} [how] */
async function lostFrom(lost, how) {
  const p = phone(how);
  p.site.set('/', /** @type {string} */ (p.site.get('/index.html')));
  p.ship('aaaaaaaaaaaa');
  await p.install('aaaaaaaaaaaa');
  const store = /** @type {Map<string, string>} */ (p.cacheOf('aaaaaaaaaaaa').store);
  const had = new Map(store);
  for (const path of lost) store.delete(path);
  return { p, store, had, open: (/** @type {string} */ path, mode = 'cors') => p.start('aaaaaaaaaaaa', path, mode) };
}

test('a shell file this version\'s cache lost is served from the site and kept again: the next start needs no connection', async () => {
  const { p, store, had, open } = await lostFrom(['/src/core/sun.js']);
  const got = await open('/src/core/sun.js');
  await got.after;
  assert.equal(got.page, had.get('/src/core/sun.js'));
  assert.equal(store.get('/src/core/sun.js'), had.get('/src/core/sun.js'));
  p.offline();
  assert.equal((await open('/src/core/sun.js')).page, had.get('/src/core/sun.js'));
});

test('a page the cache lost is kept by its mark, what a filter on the way adds and all', async () => {
  const { p, store, open } = await lostFrom(['/index.html']);
  p.hooks.filter = (_, body) => `${body}<script>a filter's</script>`;
  const got = await open('/', 'navigate');
  await got.after;
  assert.equal(store.get('/index.html'), got.page);
  p.offline();
  assert.equal((await open('/', 'navigate')).page, got.page);
});

test("what isn't this version's own is served as before and not kept: another version's file or page, a host's error page, a redirected answer", async () => {
  const { p, store, open } = await lostFrom(['/src/core/sun.js', '/index.html']);
  /** @param {string} path @param {string} mode */
  const served = async (path, mode) => {
    const got = await open(path, mode);
    await got.after;
    assert.equal(store.has(mode === 'navigate' ? '/index.html' : path), false, `${path}: ${got.page} is not kept`);
    return got.page;
  };
  p.site.set('/src/core/sun.js', 'the sun, version B');
  p.site.set('/', pageOf('the page of version B'));
  assert.equal(await served('/src/core/sun.js', 'cors'), 'the sun, version B');
  assert.equal(await served('/', 'navigate'), pageOf('the page of version B'));
  p.still.set('/src/core/sun.js', null);
  assert.equal(await served('/src/core/sun.js', 'cors'), 'not found');
  p.still.delete('/src/core/sun.js');
  p.site.set('/src/core/sun.js', 'the /src/core/sun.js of version A');
  p.redirect.add('/src/core/sun.js');
  assert.equal(await served('/src/core/sun.js', 'cors'), 'the /src/core/sun.js of version A');
});

test('keeping a lost file never holds up its answer, nor fails it', async () => {
  const { p, open } = await lostFrom(['/src/core/sun.js']);
  p.hooks.full = () => true;
  const full = await open('/src/core/sun.js');
  await full.after;
  assert.equal(full.page, 'the /src/core/sun.js of version A');
  p.hooks.full = () => false;
  p.hooks.onPut = () => new Promise(() => {});
  let timer;
  const slow = await Promise.race([open('/src/core/sun.js'), new Promise((resolve) => { timer = setTimeout(resolve, 5000, { page: 'held up' }); })]);
  clearTimeout(timer);
  assert.equal(/** @type {{ page: string }} */ (slow).page, 'the /src/core/sun.js of version A');
});

test('a file asked for with a query is found in the cache', async () => {
  const { p, open } = await lostFrom([]);
  p.offline();
  assert.equal((await open('/src/core/sun.js?v=2')).page, 'the /src/core/sun.js of version A');
  assert.equal((await open('/?from=share', 'navigate')).page, p.site.get('/index.html'));
});

test("what isn't a shell file is only passed on, and in development nothing is kept", async () => {
  const { p, store, open } = await lostFrom([]);
  const size = store.size;
  const puts = p.hooks.puts.length;
  p.site.set('/elsewhere', 'not annai\'s file');
  let records = 0;
  p.hooks.onRead = (_, path) => { if (path === RECORD) records += 1; };
  const got = await open('/elsewhere');
  await got.after;
  assert.equal(got.page, 'not annai\'s file');
  assert.equal(store.size, size);
  assert.equal(p.hooks.puts.length, puts);
  // Nor held against the record: an answer that is only passed on, a long stream maybe, is never cloned.
  assert.equal(records, 0);
  const dev = await lostFrom(['/src/core/sun.js'], { origin: 'http://localhost' });
  const here = await dev.open('/src/core/sun.js');
  await here.after;
  assert.equal(here.page, 'the /src/core/sun.js of version A');
  assert.equal(dev.store.has('/src/core/sun.js'), false);
});

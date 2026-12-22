import { test, expect } from '@playwright/test';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { parseHeaders, headersFor } from '../../scripts/headers.mjs';
import { brotli, TEXT } from '../../scripts/build-release.mjs';
import { waitForServiceWorker } from './helpers.js';

// "Updates fetch only changes" (the user, 2026-10-23): the service worker keeps each file's hash and copies unchanged files from
// the old version, so an update downloads only what changed, and a version is installed only whole. The worker runs as in production
// (DEV off), from a site of the test's own.

const root = new URL('../../', import.meta.url);
/** @type {Record<string, string>} */
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.md': 'text/markdown; charset=utf-8',
};
const SW = (await readFile(new URL('sw.js', root), 'utf8')).replace(/^const DEV = .*;$/m, 'const DEV = false;');
const SHELL = new Set([...(/const SHELL = \[([\s\S]*?)\];/.exec(SW)?.[1] ?? '').matchAll(/'(\/[^']*)'/g)].map((m) => m[1]));
const MANIFEST = JSON.parse(await readFile(new URL('shell.json', root), 'utf8'));
const HEADERS = await readFile(new URL('_headers', root), 'utf8');
/** The pages: fetched by every install, as their headers carry the site's policy of the version that has them. */
const PAGES = ['/', '/index.html', '/src/ui/grounding.html'];

/** Each text file's brotli form, made once for its bytes (quality 11, as a release's), by path. @type {Map<string, { own: Buffer, br: Buffer }>} */
const packed = new Map();

// Made before a test's first page load, not during it: the shell's 292 text files (3.3 MiB) took 3.0 s to pack in one process
// at a load average of 60 to 90 (2026-11-14), and a full run's workers each pack them at once, so packing inside the first load's
// 10 s wait ran past it ("Opening annai…" still showing). 120 s: 16 workers packing at once on 16 cores already busy is about 50 s
// at that rate; twice that, rounded up.
test.beforeAll(async () => {
  test.setTimeout(120_000);
  for (const path of [...SHELL, ...PAGES, '/shell.json']) {
    const file = path.endsWith('/') ? `${path}index.html` : path;
    if (!TEXT.test(file) || packed.has(file)) continue;
    const own = await readFile(new URL(`.${file}`, root)).catch(() => null);
    if (own) packed.set(file, { own, br: brotli(own) });
  }
});

/**
 * The repository served as a release is (scripts/serve.mjs, with its .br forms), but for the files in `changed`; each request's
 * path and the bytes sent for it are logged.
 */
async function startSite() {
  /**
   * slow: paths answered 5 s late; held: a path answered only once the test lets it go; asked: each path as its request arrives; still: what the host's location these requests reach
   * answers for a path while a release spreads (the version before's file); redirect: paths answered through a redirect to another;
   * filter: a filter on the way adds its script to every page.
   */
  const state = {
    up: true, rules: parseHeaders(HEADERS), slow: new Set(), held: /** @type {{ path: string, until: Promise<unknown> } | null} */ (null), asked: /** @type {string[]} */ ([]), still: /** @type {Map<string, string>} */ (new Map()),
    redirect: /** @type {Map<string, string>} */ (new Map()), filter: false,
  };
  /** @type {Map<string, string | Buffer>} */
  const changed = new Map([['/sw.js', SW]]);
  /** @type {{ path: string, bytes: number }[]} */
  const log = [];
  const server = http.createServer(async (req, res) => {
    if (!state.up) {
      req.socket.destroy();
      return;
    }
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    const file = path.endsWith('/') ? `${path}index.html` : path;
    state.asked.push(path);
    if (state.slow.has(path)) await new Promise((resolve) => setTimeout(resolve, 5000));
    if (state.held?.path === path) await state.held.until;
    const to = state.redirect.get(path);
    if (to) {
      res.writeHead(307, { Location: to }).end();
      return;
    }
    for (const [k, v] of headersFor(state.rules, path)) res.setHeader(k, v);
    try {
      const own = state.still.get(file) ?? changed.get(file) ?? await readFile(new URL(`.${file}`, root));
      res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
      if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-cache');
      let body = typeof own === 'string' ? Buffer.from(own) : own;
      if (state.filter && file.endsWith('.html')) body = Buffer.from(String(body).replace('<head>', '<head>\n<script src="/added-by-a-filter.js"></script>'));
      if (TEXT.test(file)) {
        if (!packed.get(file)?.own.equals(body)) packed.set(file, { own: body, br: brotli(body) });
        const { br } = /** @type {{ br: Buffer }} */ (packed.get(file));
        res.setHeader('Vary', 'Accept-Encoding');
        if (br.length < body.length && /\bbr\b/.test(String(req.headers['accept-encoding']))) {
          res.setHeader('Content-Encoding', 'br');
          body = br;
        }
      }
      log.push({ path, bytes: body.length });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  return {
    origin: `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`,
    changed, log, state,
    stop: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve(undefined)); }),
  };
}

/** The requests an install made for the shell and its manifest (the page's own come from the cache, as in production). @param {{ path: string, bytes: number }[]} log */
const shellRequests = (log) => log.filter((r) => SHELL.has(r.path) || r.path === '/shell.json');

/** @typedef {Awaited<ReturnType<typeof startSite>>} Site */

/**
 * Ships a version whose sun.js ends with this line, and waits for its install. Returns the shell requests it made, and sw.js's.
 * @param {import('@playwright/test').Page} page @param {Site} site @param {string} build @param {string} line
 */
async function update(page, site, build, line) {
  await ship(site, build, line);
  site.log.length = 0;
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update(); });
  await expect.poll(() => page.evaluate(async (b) => {
    const reg = await navigator.serviceWorker.getRegistration();
    return reg?.waiting?.state === 'installed' && !reg.installing && (await /** @type {any} */ (window).buildOf(reg.waiting)) === b;
  }, build), { timeout: 60_000 }).toBe(true);
  return { shell: shellRequests(site.log), sw: site.log.filter((r) => r.path === '/sw.js') };
}

/**
 * The site serves a version in which these files (sun.js alone, unless said) end with this line, and the pages carry this mark when one
 * is given, as after a change to _headers. @param {Site} site @param {string} build @param {string} line @param {string[]} [paths] @param {string} [mark]
 */
async function ship(site, build, line, paths = ['/src/core/sun.js'], mark = '') {
  const files = { ...MANIFEST.files };
  for (const path of mark ? ['/index.html', '/src/ui/grounding.html'] : []) {
    site.changed.set(path, (await readFile(new URL(`.${path}`, root), 'utf8')).replace(/(name="annai-page" content=")[^"]*/, `$1${mark}`));
    files[path] = mark;
    if (path === '/index.html') files['/'] = mark;
  }
  for (const path of paths) {
    const text = `${await readFile(new URL(`.${path}`, root), 'utf8')}\n${line}\n`;
    site.changed.set(path, text);
    files[path] = createHash('sha256').update(text).digest('hex').slice(0, 12);
  }
  site.changed.set('/shell.json', JSON.stringify({ build, files }));
  site.changed.set('/sw.js', SW.replace(/^const BUILD = '[^']*';$/m, `const BUILD = '${build}';`));
}

/** The waiting version takes over, as Restart now has it. @param {import('@playwright/test').Page} page */
async function takeOver(page) {
  await page.evaluate(async () => { (await navigator.serviceWorker.getRegistration())?.waiting?.postMessage('skip-waiting'); });
  await expect.poll(() => page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return !reg?.waiting && reg?.active?.state === 'activated';
  }), { timeout: 30_000 }).toBe(true);
}

/** Puts window.buildOf(worker) in each page update() and the tests ask in: the build a worker says it is. @param {import('@playwright/test').Page} page */
const askable = (page) => page.addInitScript(() => {
  /** @type {any} */ (window).buildOf = (/** @type {ServiceWorker | null | undefined} */ w) => new Promise((resolve) => {
    const c = new MessageChannel();
    c.port1.onmessage = (e) => resolve(e.data.build);
    w?.postMessage('build', [c.port2]);
    setTimeout(() => resolve(null), 3000);
  });
});

const sum = (/** @type {{ bytes: number }[]} */ rs) => rs.reduce((n, r) => n + r.bytes, 0);

test('an update with one changed file downloads that file, the pages and the manifest, and the new version runs whole, offline too', async ({ page }, testInfo) => {
  const site = await startSite();
  await askable(page);
  try {
    await page.goto(`${site.origin}/#/trips`);
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
    await waitForServiceWorker(page);
    // A one-file update downloads that file, the pages and the manifest. C's copies the rest from B, the newest, which waits.
    for (const [build, line] of [['b0b0b0b0b0b0', '// e2e: version B'], ['c0c0c0c0c0c0', '// e2e: version C']]) {
      const got = await update(page, site, build, line);
      expect(got.shell.map((r) => r.path).sort()).toEqual([...PAGES, '/shell.json', '/src/core/sun.js'].sort());
      console.log(`${testInfo.project.name}, bytes sent: a one-file update ${sum(got.shell)} (${got.shell.length} requests), and sw.js ${sum(got.sw)}`);
    }

    // C takes over, and the older versions' files go beside its first start.
    await takeOver(page);
    await page.reload();
    await expect.poll(() => shellNames(page)).toEqual(['c0c0c0c0c0c0']);
    // C runs from its cache: the changed file is C's, and with the site gone every other file is there.
    site.state.up = false;
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
    const running = await page.evaluate(async () => ({
      build: await /** @type {any} */ (window).buildOf(navigator.serviceWorker.controller), sun: await (await fetch('/src/core/sun.js')).text(),
    }));
    expect(running.build).toBe('c0c0c0c0c0c0');
    expect(running.sun).toContain('// e2e: version C');
  } finally {
    await site.stop();
  }
});

test("a release that changes the site's policy with one file runs under the new policy: pages are never copied", async ({ page }) => {
  // As f3bc5d8 did: wss: joined connect-src (for live sessions), with a script, and index.html unchanged.
  const site = await startSite();
  site.state.rules = parseHeaders(HEADERS.replace(' wss: ws://localhost:* ws://127.0.0.1:*', ''));
  await askable(page);
  try {
    await page.goto(`${site.origin}/#/trips`);
    await waitForServiceWorker(page);
    site.state.rules = parseHeaders(HEADERS);
    await update(page, site, 'b0b0b0b0b0b0', '// e2e: version B');
    await takeOver(page);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
    const policy = await page.evaluate(async () => {
      const pages = await Promise.all(['/', '/index.html'].map(async (p) => (await caches.match(p, { cacheName: 'annai-shell-0.1.0-b0b0b0b0b0b0' }))?.headers.get('content-security-policy') ?? ''));
      // What the running page's policy does to a wss: connection.
      const wss = await new Promise((resolve) => {
        document.addEventListener('securitypolicyviolation', (e) => resolve(`blocked (${e.violatedDirective})`), { once: true });
        try {
          const w = new WebSocket('wss://127.0.0.1:9/');
          w.onerror = () => setTimeout(() => resolve('allowed'), 500);
        } catch (e) {
          resolve(`threw ${/** @type {Error} */ (e).name}`);
        }
        setTimeout(() => resolve('allowed'), 4000);
      });
      return { pages: pages.map((c) => c.includes(' wss: ')), wss };
    });
    expect(policy).toEqual({ pages: [true, true], wss: 'allowed' });
  } finally {
    await site.stop();
  }
});

/** The version each shell cache on the device is of, in the order they were made. @param {import('@playwright/test').Page} page */
const shellNames = (page) => page.evaluate(async () => (await caches.keys()).filter((n) => n.startsWith('annai-shell-')).map((n) => n.replace('annai-shell-0.1.0-', '')));

/** The version each shell cache on the device is of, and how many files it holds: only while nothing deletes. @param {import('@playwright/test').Page} page */
const shells = (page) => page.evaluate(async () => {
  /** @type {Record<string, number>} */
  const sizes = {};
  for (const n of await caches.keys()) if (n.startsWith('annai-shell-')) sizes[n.replace('annai-shell-0.1.0-', '')] = (await (await caches.open(n)).keys()).length;
  return sizes;
});

test('Restart now into a waiting version while a newer one installs: annai opens on the first, the newer one goes in whole and runs next, offline too', async ({ playwright, browserName }) => {
  // annai opening on B deletes older shell caches, the newest aside, but not while C installs. C's can be among them: C's first try and
  // then D's failed with no start between, and C comes back into its own cache, which is no longer the newest.
  const site = await startSite();
  // A profile on disk, as a phone has: Playwright's WebKit, kept in memory, keeps nothing of a failed try.
  const dir = await mkdtemp(join(tmpdir(), 'annai-profile-'));
  const context = await playwright[/** @type {'chromium' | 'webkit'} */ (browserName)].launchPersistentContext(dir, { locale: 'en-US' });
  const page = context.pages()[0] ?? await context.newPage();
  await askable(page);
  try {
    await page.goto(`${site.origin}/#/trips`);
    await waitForServiceWorker(page);
    await update(page, site, 'b0b0b0b0b0b0', '// e2e: version B');
    await spreading(site);
    for (const [build, line] of [['c0c0c0c0c0c0', '// e2e: version C'], ['d0d0d0d0d0d0', '// e2e: version D']]) {
      await ship(site, build, line);
      await tried(page, site, '/src/core/sun.js');
    }
    await ship(site, 'c0c0c0c0c0c0', '// e2e: version C');
    site.state.still.clear();
    let release = () => {};
    site.state.held = { path: '/src/core/sun.js', until: new Promise((r) => { release = () => r(undefined); }) };
    site.state.asked.length = 0;
    page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update(); }).catch(() => {});
    await expect.poll(() => site.state.asked.includes('/src/core/sun.js'), { timeout: 30_000 }).toBe(true);
    await takeOver(page); // B
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
    // Time for that start's deleting, were it to run while C installs.
    await page.waitForTimeout(1000);
    release();
    await expect.poll(() => waitingBuild(page), { timeout: 30_000 }).toBe('c0c0c0c0c0c0');
    // Once: a deleted cache would fail that install, and the next one would ask again.
    expect(site.state.asked.filter((p) => p === '/src/core/sun.js')).toHaveLength(1);
    expect(await page.evaluate(() => /** @type {any} */ (window).buildOf(navigator.serviceWorker.controller))).toBe('b0b0b0b0b0b0');
    const { b0b0b0b0b0b0: b, c0c0c0c0c0c0: c } = await shells(page);
    expect([b > SHELL.size, c > SHELL.size]).toEqual([true, true]);
    await takeOver(page); // C
    await page.reload();
    // D's failed try is the newest, and stays beside C.
    await expect.poll(() => shellNames(page)).toEqual(['c0c0c0c0c0c0', 'd0d0d0d0d0d0']);
    site.state.up = false;
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  } finally {
    await context.close();
    await rm(dir, { recursive: true, force: true });
    await site.stop();
  }
});

test("a second window opened while a version waits leaves that version's files; they are all it needs, and the old ones go as annai opens on it", async ({ page, context }) => {
  const site = await startSite();
  await askable(page);
  try {
    await page.goto(`${site.origin}/#/trips`);
    await waitForServiceWorker(page);
    const old = await shellNames(page);
    await update(page, site, 'b0b0b0b0b0b0', '// e2e: version B');
    const second = await context.newPage();
    await askable(second);
    await second.goto(`${site.origin}/#/trips`);
    await expect(second.getByRole('heading', { name: 'annai is open in another tab' })).toBeVisible();
    await second.reload();
    await expect(second.getByRole('heading', { name: 'annai is open in another tab' })).toBeVisible();
    expect(await shellNames(second)).toEqual([...old, 'b0b0b0b0b0b0']);
    // B takes over with both windows open: nothing goes until annai opens.
    await takeOver(second);
    expect(await shellNames(second)).toEqual([...old, 'b0b0b0b0b0b0']);
    await second.close();
    await page.reload();
    await expect.poll(() => shellNames(page)).toEqual(['b0b0b0b0b0b0']);
    site.state.up = false;
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  } finally {
    await site.stop();
  }
});

/** Waits for annai to have asked for a path and for its install to be over, installed or not. @param {import('@playwright/test').Page} page @param {Site} site @param {string} path */
async function tried(page, site, path) {
  site.state.asked.length = 0;
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update(); });
  await expect.poll(() => site.state.asked.includes(path), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.installing)), { timeout: 30_000 }).toBe(false);
}

/** Whether a version waits, and which build. @param {import('@playwright/test').Page} page */
const waitingBuild = (page) => page.evaluate(async () => {
  const w = (await navigator.serviceWorker.getRegistration())?.waiting;
  return w ? /** @type {any} */ (window).buildOf(w) : null;
});

test("a page that comes through a redirect isn't installed; once the site is right the update comes", async ({ page }) => {
  // As Cloudflare would answer /index.html without html_handling = "none": the same bytes, through a redirect to "/".
  const site = await startSite();
  await askable(page);
  try {
    await page.goto(`${site.origin}/#/trips`);
    await waitForServiceWorker(page);
    await ship(site, 'b0b0b0b0b0b0', '// e2e: version B');
    site.state.redirect.set('/index.html', '/');
    await tried(page, site, '/src/core/sun.js');
    expect(await waitingBuild(page)).toBe(null);
    site.state.redirect.clear();
    await update(page, site, 'b0b0b0b0b0b0', '// e2e: version B');
    await takeOver(page);
    // No offline reload here: in Playwright's WebKit, kept in memory, one now and then loses the registration and every cache
    // (with the worker before this change too).
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
  } finally {
    await site.stop();
  }
});

test('a filter that adds its script to every page stops nothing: a first visit installs, a plugin goes in, and an update comes', async ({ page }) => {
  const site = await startSite();
  site.state.filter = true;
  await askable(page);
  try {
    await page.goto(`${site.origin}/#/add`);
    await waitForServiceWorker(page);
    await page.getByRole('button', { name: 'Install Remote trace (for developers)' }).click();
    await expect(page.getByText('Installed Remote trace (for developers).')).toBeVisible();
    expect(await page.evaluate(async () => (await (await caches.match('/index.html'))?.text())?.includes('added-by-a-filter'))).toBe(true);
    const got = await update(page, site, 'b0b0b0b0b0b0', '// e2e: version B');
    expect(got.shell.map((r) => r.path).sort()).toEqual([...PAGES, '/shell.json', '/src/core/sun.js'].sort());
    await takeOver(page);
    site.state.up = false;
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Add' })).toBeVisible();
  } finally {
    await site.stop();
  }
});

test("a page from a location still on the version before isn't installed: its mark is the old one", async ({ page }) => {
  const site = await startSite();
  await askable(page);
  try {
    await page.goto(`${site.origin}/#/trips`);
    await waitForServiceWorker(page);
    // A release that changes _headers: the pages' words are the same, their mark is new; one location still answers the old page.
    const old = await readFile(new URL('index.html', root), 'utf8');
    await ship(site, 'b0b0b0b0b0b0', '// e2e: version B', ['/src/core/sun.js'], '0badc0de0bad');
    site.state.still.set('/index.html', old);
    await tried(page, site, '/index.html');
    expect(await waitingBuild(page)).toBe(null);
    site.state.still.clear();
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update(); });
    await expect.poll(() => waitingBuild(page), { timeout: 30_000 }).toBe('b0b0b0b0b0b0');
    await takeOver(page);
    expect(await page.evaluate(async () => (await (await caches.match('/index.html', { cacheName: 'annai-shell-0.1.0-b0b0b0b0b0b0' }))?.text())?.includes('0badc0de0bad'))).toBe(true);
  } finally {
    await site.stop();
  }
});

/** The host's location this phone reaches still answers with the old sun.js, while a version that changes it spreads. @param {Site} site */
const spreading = async (site) => site.state.still.set('/src/core/sun.js', await readFile(new URL('src/core/sun.js', root), 'utf8'));

test("an update that gets the old version's file, as a release spreads, isn't installed: Check now says so, and the next check brings that file alone, and the new version", async ({ playwright, browserName }) => {
  const site = await startSite();
  // A profile on disk, as a phone has: Playwright's own is kept in memory, as a private tab is (the last test).
  const dir = await mkdtemp(join(tmpdir(), 'annai-profile-'));
  const context = await playwright[/** @type {'chromium' | 'webkit'} */ (browserName)].launchPersistentContext(dir, { locale: 'en-US' });
  const page = context.pages()[0] ?? await context.newPage();
  await askable(page);
  try {
    await page.goto(`${site.origin}/#/updates`);
    await waitForServiceWorker(page);
    await expect(page.getByText('Everything is up to date.')).toBeVisible({ timeout: 30_000 });
    // Two files changed: time.js comes right, sun.js doesn't. The plugins' catalog comes 5 s late: the check goes on after the
    // install has failed, and still says it did.
    await ship(site, 'b0b0b0b0b0b0', '// e2e: version B', ['/src/core/sun.js', '/src/core/time.js']);
    await spreading(site);
    site.state.slow.add('/catalog/plugins.json');
    await page.getByRole('button', { name: 'Check now' }).click();
    await expect(page.getByRole('button', { name: 'Check now' })).toBeEnabled({ timeout: 30_000 });
    await expect(page.getByText("The download of the new version didn't finish. annai tries again the next time it checks.")).toBeVisible();
    await expect(page.getByRole('region', { name: 'A new version of annai' })).toHaveCount(0);
    // The release has spread: the next check fetches the one file that was missing, not time.js again.
    site.state.slow.clear();
    site.state.still.clear();
    site.log.length = 0;
    await page.getByRole('button', { name: 'Check now' }).click();
    await expect(page.getByRole('region', { name: 'A new version of annai' }).getByRole('button', { name: 'Restart now' })).toBeVisible({ timeout: 30_000 });
    expect(shellRequests(site.log).map((r) => r.path).sort()).toEqual([...PAGES, '/shell.json', '/src/core/sun.js'].sort());
    await takeOver(page);
    const now = await page.evaluate(async () => ({
      build: await /** @type {any} */ (window).buildOf(navigator.serviceWorker.controller), files: await Promise.all(['sun', 'time'].map(async (f) => (await fetch(`/src/core/${f}.js`)).text())),
    }));
    expect(now.build).toBe('b0b0b0b0b0b0');
    for (const text of now.files) expect(text).toContain('// e2e: version B');
  } finally {
    await context.close();
    await rm(dir, { recursive: true, force: true });
    await site.stop();
  }
});

test("after an update that wasn't installed, annai opens as it was, offline too", async ({ page }) => {
  const site = await startSite();
  await askable(page);
  try {
    await page.goto(`${site.origin}/#/trips`);
    await waitForServiceWorker(page);
    const running = () => page.evaluate(async () => ({ build: await /** @type {any} */ (window).buildOf(navigator.serviceWorker.controller), sun: await (await fetch('/src/core/sun.js')).text() }));
    const before = await running();
    await ship(site, 'b0b0b0b0b0b0', '// e2e: version B');
    await spreading(site);
    site.state.asked.length = 0;
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update(); });
    await expect.poll(() => site.state.asked.includes('/src/core/sun.js'), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return Boolean(reg?.installing || reg?.waiting);
    }), { timeout: 30_000 }).toBe(false);
    site.state.up = false;
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
    expect(await running()).toEqual(before);
  } finally {
    await site.stop();
  }
});

// Chromium, stopped just after an update, can lose one saved file (2026-12-22); here the test takes two out itself.
test('a saved file the browser lost comes back at the next start online: annai then opens with the site unreachable', async ({ page }) => {
  const site = await startSite();
  const trips = page.getByRole('heading', { level: 1, name: 'Trips' });
  const lost = ['/index.html', '/src/core/languages.js'];
  /** Which of them the version's cache holds. */
  const held = () => page.evaluate(async (paths) => {
    const cache = await caches.open(String((await caches.keys()).find((n) => n.startsWith('annai-shell-'))));
    return Promise.all(paths.map(async (p) => Boolean(await cache.match(p))));
  }, lost);
  try {
    await page.goto(`${site.origin}/#/trips`);
    await expect(trips).toBeVisible();
    await waitForServiceWorker(page);
    await page.evaluate(async (paths) => {
      for (const name of await caches.keys()) for (const p of paths) await (await caches.open(name)).delete(p);
    }, lost);
    expect(await held()).toEqual([false, false]);
    // The next start, online: they come from the site, and are kept.
    await page.reload();
    await expect(trips).toBeVisible();
    await expect.poll(held).toEqual([true, true]);
    site.state.up = false;
    await page.reload();
    await expect(trips).toBeVisible();
  } finally {
    await site.stop();
  }
});

test('a first visit as a release spreads opens annai, and the next one installs it whole, so it opens offline: in a private tab too', async ({ page }) => {
  // Playwright's own profile is in memory, as a private tab's: there WebKit can't read or replace what a failed install left in a cache.
  const site = await startSite();
  await ship(site, 'b0b0b0b0b0b0', '// e2e: version B');
  await spreading(site);
  /** @type {string[]} */
  const problems = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  try {
    await page.goto(`${site.origin}/#/trips`);
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
    // The page asks for sun.js, then the install, which fails: no worker is left, and annai runs from the network.
    await expect.poll(() => site.state.asked.filter((p) => p === '/src/core/sun.js').length, { timeout: 30_000 }).toBe(2);
    await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration()) === undefined), { timeout: 30_000 }).toBe(true);
    expect(problems).toEqual([]);
    site.state.still.clear();
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
    await waitForServiceWorker(page);
    site.state.up = false;
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Trips' })).toBeVisible();
    expect(await page.evaluate(async () => (await fetch('/src/core/sun.js')).text())).toContain('// e2e: version B');
  } finally {
    await site.stop();
  }
});

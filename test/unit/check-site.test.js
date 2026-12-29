import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHeaders, headersFor } from '../../scripts/headers.mjs';
import { closedPort, TWO_ADDRESSES } from './relay-kit.js';

const repo = fileURLToPath(new URL('../../', import.meta.url));

/** A small release with the real check, _headers and servers' code. @param {import('node:test').TestContext} t */
async function release(t) {
  const dir = await mkdtemp(join(tmpdir(), 'annai-check-site-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const f of ['_headers', 'scripts/check-site.mjs', 'scripts/build-release.mjs', 'scripts/headers.mjs', 'scripts/serve.mjs']) await cp(join(repo, f), join(dir, f));
  /** @type {Record<string, string>} */
  const files = {
    'index.html': '<!doctype html>the page', 'sw.js': '// the worker', 'src/app.js': '// the app', 'src/ui/grounding.html': '<!doctype html>the frame', 'l10n/ja.json': '{}',
    'catalog/plugins.json': '{"plugins":[]}', 'plugins-official/a plugin/index.js': '// a plugin',
    'shell.json': JSON.stringify({ build: '0', files: Object.fromEntries(['/', '/index.html', '/src/app.js', '/src/ui/grounding.html', '/l10n/ja.json'].map((p) => [p, '0'])) }),
  };
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), text);
  }
  return { dir, files };
}

/** Runs the release's own check. @param {string} dir @param {string[]} args @returns {Promise<{ code: number, out: string, err: string }>} */
const check = (dir, ...args) => new Promise((resolve) => {
  execFile(process.execPath, [join(dir, 'scripts/check-site.mjs'), ...args], (error, out, err) => resolve({ code: error ? /** @type {number} */ (error.code) : 0, out, err }));
});

/** Serves the release's files, but for what `answer` answers itself. @param {import('node:test').TestContext} t @param {{ dir: string, files: Record<string, string> }} r @param {(path: string, res: http.ServerResponse) => boolean} answer */
async function serve(t, { dir, files }, answer) {
  const rules = parseHeaders(await readFile(join(dir, '_headers'), 'utf8'));
  const server = http.createServer((req, res) => {
    const path = decodeURIComponent(req.url ?? '/');
    for (const [k, v] of headersFor(rules, path)) res.setHeader(k, v);
    if (answer(path, res)) return;
    if (req.method === 'POST') res.writeHead(303, { Location: '/#/import' }).end();
    else res.end(files[path === '/' ? 'index.html' : path.slice(1)]);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
}

test("home's own server serves the release it stands in, file for file", async (t) => {
  const { dir } = await release(t);
  const child = execFile(process.execPath, [join(dir, 'scripts/serve.mjs'), '--port', '0']);
  t.after(() => child.kill());
  const origin = await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => resolve(/http:\/\/[\d.:]+/.exec(String(d))[0]));
    child.once('exit', () => reject(new Error('serve.mjs exited')));
  });
  assert.deepEqual(await check(dir, origin), { code: 0, out: `${origin} serves this release: 8 files, their bytes and headers, and both redirect rules (answered by an unnamed server)\n`, err: '' });
});

test('each difference is named: other bytes, a file not there, a page answered by a redirect, a header missing or added to, a share sent elsewhere', async (t) => {
  const r = await release(t);
  const origin = await serve(t, r, (path, res) => {
    if (path === '/src/app.js') res.end('// the app of the release before');
    else if (path === '/plugins-official/a plugin/index.js') res.writeHead(404).end('not found');
    else if (path === '/index.html') res.writeHead(307, { Location: '/' }).end();
    else if (path === '/src/ui/grounding.html') res.removeHeader('Content-Security-Policy');
    else if (path === '/') res.setHeader('Cache-Control', 'public, max-age=0');
    else if (path === '/share-target') res.writeHead(303, { Location: '/' }).end();
    return res.writableEnded;
  });
  const { code, out, err } = await check(r.dir, origin);
  assert.equal(code, 1);
  assert.deepEqual(err.trim().split('\n').sort(), [
    '/: Cache-Control: public, max-age=0, not public, no-cache, no-transform',
    '/index.html: 307 to /, not 200',
    "/plugins-official/a plugin/index.js: 404, not 200",
    '/share-target: 303 to /, not 303 to /#/import',
    "/src/app.js: other bytes than this release's (32, not 10)",
    "/src/ui/grounding.html: no Content-Security-Policy, not default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'self'; frame-ancestors 'self'",
  ]);
  assert.equal(out, `${origin} differs from this release in 6 place(s) (answered by an unnamed server)\n`);
});

test('run through a linked folder, as by way of "current", it still asks, and names a share answered with another status', async (t) => {
  const r = await release(t);
  const at = await mkdtemp(join(tmpdir(), 'annai-check-link-'));
  t.after(() => rm(at, { recursive: true, force: true }));
  await symlink(r.dir, join(at, 'current'));
  const origin = await serve(t, r, (path, res) => {
    if (path === '/share-target') res.writeHead(307, { Location: '/#/import' }).end();
    return res.writableEnded;
  });
  assert.deepEqual(await check(join(at, 'current'), origin), {
    code: 1, out: `${origin} differs from this release in 1 place(s) (answered by an unnamed server)\n`, err: '/share-target: 307 to /#/import, not 303 to /#/import\n',
  });
});

test('the last line names who answered, each once: Cloudflare alone only when every answer was its own', async (t) => {
  const r = await release(t);
  const all = await serve(t, r, (_, res) => { res.setHeader('Server', 'cloudflare'); return false; });
  assert.deepEqual(await check(r.dir, all), { code: 0, out: `${all} serves this release: 8 files, their bytes and headers, and both redirect rules (answered by cloudflare)\n`, err: '' });
  // The share is asked for last: it alone came from elsewhere, as when the name's address changes under way.
  const most = await serve(t, r, (path, res) => { if (path !== '/share-target') res.setHeader('Server', 'cloudflare'); return false; });
  // In one order, whichever answered first: here Cloudflare's answers all come before the other.
  assert.match((await check(r.dir, most)).out, / \(answered by an unnamed server and cloudflare\)\n$/);
  const wrong = await serve(t, r, (path, res) => { res.setHeader('Server', 'cloudflare'); if (path === '/sw.js') res.end('// the worker before'); return res.writableEnded; });
  assert.equal((await check(r.dir, wrong)).out, `${wrong} differs from this release in 1 place(s) (answered by cloudflare)\n`);
});

test('told a release folder it compares with that one, whatever folder it stands in; a folder that is no release is said to be none', async (t) => {
  const own = await release(t);
  const other = await release(t);
  other.files['src/app.js'] = '// the app of another release';
  await writeFile(join(other.dir, 'src/app.js'), other.files['src/app.js']);
  // Its own list of files and its own header rules, too.
  other.files['src/more.js'] = '// a file only that release has';
  await writeFile(join(other.dir, 'src/more.js'), other.files['src/more.js']);
  other.files['shell.json'] = other.files['shell.json'].replace('"/src/app.js"', '"/src/more.js":"0","/src/app.js"');
  await writeFile(join(other.dir, 'shell.json'), other.files['shell.json']);
  await writeFile(join(other.dir, '_headers'), '/sw.js\n  Cache-Control: no-store\n');
  let asked = 0;
  const origin = await serve(t, other, () => { asked++; return false; });
  assert.deepEqual(await check(own.dir, origin, other.dir), { code: 0, out: `${origin} serves this release: 9 files, their bytes and headers, and both redirect rules (answered by an unnamed server)\n`, err: '' });
  assert.equal((await check(own.dir, origin)).code, 1, "with no folder named, it is the script's own");
  asked = 0;
  // A folder of a release without its list of files, as one typed one level too high.
  const none = join(other.dir, 'src');
  assert.deepEqual(await check(own.dir, origin, none), { code: 2, out: '', err: `${none} is no release of annai: it has no shell.json\n` });
  assert.equal(asked, 0);
});

test("the files are asked several at once, and what differs is still named in the files' order", async (t) => {
  const r = await release(t);
  // 40 more, so there are 49 paths with "/": two groups of 24 and one of 1, then the share by itself.
  for (let i = 10; i < 50; i++) {
    r.files[`catalog/more-${i}.json`] = `{"n":${i}}`;
    await writeFile(join(r.dir, `catalog/more-${i}.json`), r.files[`catalog/more-${i}.json`]);
  }
  // Answers are held until nothing new has come for half a second: what waits then is what was asked at once. "/" is answered last of
  // its group, so a report in the order the answers come would name it after /sw.js, which is asked after it.
  /** @type {{ path: string, res: http.ServerResponse }[]} */
  let waiting = [];
  /** @type {number[]} */
  const groups = [];
  let quiet = setTimeout(() => {}, 0);
  const answer = (/** @type {{ path: string, res: http.ServerResponse }} */ { path, res }) => {
    if (path === '/share-target') res.writeHead(303, { Location: '/#/import' }).end();
    else if (path === '/' || path === '/sw.js') res.end('other');
    else res.end(r.files[path.slice(1)]);
  };
  const origin = await serve(t, r, (path, res) => {
    waiting.push({ path, res });
    clearTimeout(quiet);
    quiet = setTimeout(() => {
      const group = waiting;
      waiting = [];
      groups.push(group.length);
      for (const one of group.filter((w) => w.path !== '/')) answer(one);
      for (const one of group.filter((w) => w.path === '/')) setTimeout(answer, 100, one);
    }, 500);
    return true;
  });
  const { code, out, err } = await check(r.dir, origin);
  assert.equal(err, `/: other bytes than this release's (5, not 23)\n/sw.js: other bytes than this release's (5, not 13)\n`);
  assert.deepEqual([code, out], [1, `${origin} differs from this release in 2 place(s) (answered by an unnamed server)\n`]);
  assert.deepEqual(groups, [24, 24, 1, 1]);
});

test('an address that does not answer is no difference: the check says it could not look', async (t) => {
  const { dir } = await release(t);
  // A port that was opened and closed, so a connection is refused. (fetch refuses a low one such as 9 by itself, and never connects.)
  const port = await closedPort();
  const address = `127.0.0.1:${port}`;
  const { code, out, err } = await check(dir, `http://${address}`);
  assert.equal(code, 2);
  assert.equal(out, '');
  assert.equal(err, `http://${address} could not be checked: fetch failed: connect ECONNREFUSED ${address}\n`);
  // Refused at both addresses of a name, Node gives one error with no message of its own: its code says why.
  const two = await new Promise((resolve) => {
    execFile(process.execPath, ['--import', TWO_ADDRESSES, join(dir, 'scripts/check-site.mjs'), `http://two.invalid:${port}`], (_, out2, err2) => resolve(err2));
  });
  assert.equal(two, `http://two.invalid:${port} could not be checked: fetch failed: ECONNREFUSED\n`);
  assert.ok((await check(dir, address)).err.startsWith(`https://${address} could not be checked: `), 'an address typed without its scheme is an https one');
  assert.equal((await check(dir)).code, 2, 'no address');
});

test('one answer cut off among several: the check could not look, and never says the rest serves the release', async (t) => {
  const r = await release(t);
  const origin = await serve(t, r, (path, res) => { if (path === '/src/app.js') res.destroy(); return res.destroyed; });
  const { code, out, err } = await check(r.dir, origin);
  assert.deepEqual([code, out], [2, '']);
  assert.match(err, / could not be checked: /);
});

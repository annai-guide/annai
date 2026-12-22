import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { precompress, shipped, shippedText } from '../../scripts/build-release.mjs';

const words = (/** @type {string} */ s) => `${s}\n${'Low tide is at 5:40, and the road to the point opens an hour later.\n'.repeat(30)}`;

test('a release gets x.br beside each text file annai fetches, and no file of its own changes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-release-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  /** @type {Record<string, string>} */
  const files = {
    'sw.js': words('// sw'),
    'shell.json': JSON.stringify({ build: '0', files: Object.fromEntries(['/', '/index.html', '/src/app.js', '/src/ui/base.css', '/LICENSE', '/tiny.txt', '/assets/icon.png', '/l10n/ja.json'].map((p) => [p, '0123456789ab'])) }, null, 2),
    'index.html': words('<!doctype html>'),
    'src/app.js': words('// app'),
    'src/ui/base.css': words('/* base */'),
    'src/not-shipped.js': words('// not in SHELL'),
    LICENSE: words('AGPL'),
    'assets/icon.png': words('not really a png'),
    'l10n/ja.json': words('{}'),
    'l10n/glossary.md': words('# for the translators'),
    'catalog/plugins.json': words('{}'),
    'plugins-official/gemini-api/index.js': words('// a plugin'),
    'plugins-official/gemini-api/annai-plugin.json': words('{}'),
    'scripts/serve.mjs': words('// a script'),
    'docs/vision.md': words('# vision'),
    'tiny.txt': 'x',
  };
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), text);
  }
  const text = ['sw.js', 'shell.json', 'index.html', 'src/app.js', 'src/ui/base.css', 'LICENSE', 'tiny.txt', 'l10n/ja.json', 'catalog/plugins.json',
    'plugins-official/gemini-api/annai-plugin.json', 'plugins-official/gemini-api/index.js'];
  assert.deepEqual((await shippedText(dir)).sort(), [...text].sort());
  assert.deepEqual((await shipped(dir)).sort(), [...text, 'assets/icon.png'].sort());

  const sizes = await precompress(dir);
  for (const name of text.filter((n) => n !== 'tiny.txt')) {
    const own = await readFile(join(dir, name));
    assert.equal(own.toString(), files[name], `${name} is unchanged`);
    assert.deepEqual(brotliDecompressSync(await readFile(join(dir, `${name}.br`))), own, `${name}.br`);
  }
  // A brotli form that isn't smaller than the file isn't kept: the server sends the file itself.
  const all = await readdir(dir, { recursive: true });
  assert.ok(!all.some((n) => n.startsWith('tiny.txt.')));
  assert.ok(!all.some((n) => n.endsWith('.gz')));
  // Pictures, fonts and what annai never fetches are left alone.
  for (const name of ['assets/icon.png', 'src/not-shipped.js', 'scripts/serve.mjs', 'docs/vision.md', 'l10n/glossary.md']) assert.ok(!all.includes(`${name}.br`), name);
  assert.equal(sizes.files, text.length);
  assert.equal(sizes.raw, text.reduce((n, name) => n + Buffer.byteLength(files[name]), 0));
  assert.ok(sizes.br < sizes.raw);

  // Run again (a release folder built twice): the same bytes, nothing compressed twice.
  const before = await readFile(join(dir, 'src/app.js.br'));
  assert.deepEqual(await precompress(dir), sizes);
  assert.deepEqual(await readFile(join(dir, 'src/app.js.br')), before);
  assert.ok(!(await readdir(join(dir, 'src'))).some((n) => n.endsWith('.br.br')));
  assert.deepEqual((await shipped(dir)).sort(), [...text, 'assets/icon.png'].sort(), 'the brotli forms are no files of their own');
});

test('every file annai fetches goes up to Cloudflare (.assetsignore), and the tests, docs, scripts and brotli forms stay home', async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  // git reads the file as wrangler does. safe.directory: CI's checkout belongs to another user than its container's.
  // With nothing of the caller's git variables, which could point it at another repository or index.
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', ['-c', 'safe.directory=*', '-C', root, 'ls-files', '-z', ...args], { env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null' } }).toString().split('\0').filter(Boolean);
  const home = new Set(git('-c', '-i', '--exclude-from=.assetsignore'));
  assert.deepEqual((await shipped(root)).filter((f) => home.has(f)), [], 'add what holds them to .assetsignore');
  for (const f of ['README.md', 'package.json', 'docs/vision.md', 'relay/wrangler.toml', 'scripts/release.sh', 'test/unit/build-release.test.js', 'l10n/ja.tsv']) assert.ok(home.has(f), f);
  assert.match(await readFile(join(root, '.assetsignore'), 'utf8'), /^\*\.br$/m);
  // A folder annai comes to fetch from must go up too, or it is missing on Cloudflare alone: every one does, or stays home by name.
  const top = (/** @type {string[]} */ files) => new Set(files.filter((f) => f.includes('/')).map((f) => f.split('/')[0]));
  const tracked = git();
  const goesUp = top(tracked.filter((f) => !home.has(f)));
  assert.deepEqual([...top(tracked)].filter((d) => !goesUp.has(d)).sort(), ['.github', 'docs', 'relay', 'scripts', 'test'], 'a new folder goes up (.assetsignore), or is named here');
});

test('Cloudflare gives every file under its own name, "/" as the page, and an early share to Import', async () => {
  const read = (/** @type {string} */ name) => readFile(new URL(`../../${name}`, import.meta.url), 'utf8');
  // Without this line /index.html and the suggestions frame would be redirects, which the service worker never takes: no version
  // would install, so a first visit would get no worker and an installed copy would never update. Under [assets]: wrangler only warns
  // of a setting in another table.
  assert.match(await read('wrangler.toml'), /^\[assets\]\n(?:(?!\[).*\n)*html_handling = "none"$/m);
  const redirects = await read('_redirects');
  assert.match(redirects, /^\/ \/index\.html 200$/m);
  assert.match(redirects, /^\/share-target \/#\/import 303$/m);
});

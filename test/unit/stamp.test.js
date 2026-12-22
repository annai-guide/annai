import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { stamp } from '../../scripts/stamp.mjs';

/** A page with the line stamp writes its mark on. @param {string} text @param {string} [mark] */
const page = (text, mark = '') => `<head>\n  <meta name="annai-page" content="${mark}">\n</head>\n<p>${text}</p>\n`;

test('stamp writes a hash of the shell into sw.js, and the check catches a stale one', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-stamp-'));
  try {
    await writeFile(join(dir, 'sw.js'), "const VERSION = '0.1.0';\nconst BUILD = 'dev';\nconst SHELL = [\n  '/',\n  '/index.html',\n  '/src/a.js',\n];\n");
    await writeFile(join(dir, 'index.html'), page('hi'));
    await mkdir(join(dir, 'src'));
    await writeFile(join(dir, 'src/a.js'), 'export const a = 1;\n');
    const root = pathToFileURL(dir + '/');
    assert.equal((await stamp(root, { check: true })).ok, false);
    await stamp(root);
    assert.equal((await stamp(root, { check: true })).ok, true);
    const first = await readFile(join(dir, 'sw.js'), 'utf8');
    assert.match(first, /^const BUILD = '[0-9a-f]{12}';$/m);
    await writeFile(join(dir, 'src/a.js'), 'export const a = 2;\n');
    assert.equal((await stamp(root, { check: true })).ok, false);
    await stamp(root);
    assert.notEqual(await readFile(join(dir, 'sw.js'), 'utf8'), first);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('stamp writes shell.json beside sw.js: the build, and what names each shell file, which the check holds to the files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-stamp-'));
  try {
    await writeFile(join(dir, 'sw.js'), "const BUILD = 'dev';\nconst SHELL = [\n  '/',\n  '/index.html',\n  '/src/a.js',\n];\n");
    await writeFile(join(dir, 'index.html'), page('hi'));
    await mkdir(join(dir, 'src'));
    await writeFile(join(dir, 'src/a.js'), 'export const a = 1;\n');
    const root = pathToFileURL(dir + '/');
    const { build } = await stamp(root);
    const sha = (/** @type {string} */ s) => createHash('sha256').update(s).digest('hex').slice(0, 12);
    assert.equal(await readFile(join(dir, 'index.html'), 'utf8'), page('hi', sha(`${page('hi')}\0`)), 'the page holds its mark');
    const manifest = await readFile(join(dir, 'shell.json'), 'utf8');
    assert.deepEqual(JSON.parse(manifest), { build, files: { '/': sha(`${page('hi')}\0`), '/index.html': sha(`${page('hi')}\0`), '/src/a.js': sha('export const a = 1;\n') } });
    assert.match(manifest, /\n {4}"\/src\/a\.js": "[0-9a-f]{12}"\n/, 'one file a line, so a release diff shows which changed');
    assert.equal((await stamp(root, { check: true })).ok, true);
    await writeFile(join(dir, 'shell.json'), '{}');
    assert.equal((await stamp(root, { check: true })).ok, false, 'a stale manifest fails the check');
    await rm(join(dir, 'shell.json'));
    assert.equal((await stamp(root, { check: true })).ok, false, 'and so does a missing one');
    await stamp(root);
    assert.equal(await readFile(join(dir, 'shell.json'), 'utf8'), manifest);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the shell.json in the repository is the one stamp writes, and each page holds the mark it names', async () => {
  const sw = await readFile(new URL('../../sw.js', import.meta.url), 'utf8');
  const manifest = JSON.parse(await readFile(new URL('../../shell.json', import.meta.url), 'utf8'));
  assert.equal(manifest.build, /const BUILD = '([^']+)';/.exec(sw)?.[1]);
  // What sw.js takes a page by.
  for (const [path, mark] of Object.entries(manifest.files).filter(([p]) => /(?:\/|\.html)$/.test(p))) {
    const page = await readFile(new URL(`../../${path.slice(1)}${path.endsWith('/') ? 'index.html' : ''}`, import.meta.url), 'utf8');
    assert.ok(page.includes(`<meta name="annai-page" content="${mark}">`), path);
  }
  const langs = [...(/const LANGS = \[([^\]]*)\];/.exec(sw)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => `/l10n/${m[1]}.json`);
  assert.deepEqual(Object.keys(manifest.files), [...[...(/const SHELL = \[([\s\S]*?)\];/.exec(sw)?.[1] ?? '').matchAll(/'(\/[^']*)'/g)].map((m) => m[1]), ...langs]);
});

test("a translation changing alone makes a new build: the catalogs of LANGS are hashed with the shell", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-stamp-'));
  try {
    await writeFile(join(dir, 'sw.js'), "const BUILD = 'dev';\nconst SHELL = [\n  '/',\n];\nconst LANGS = ['ja', 'zh-Hans'];\n");
    await writeFile(join(dir, 'index.html'), page('hi'));
    await mkdir(join(dir, 'l10n'));
    await writeFile(join(dir, 'l10n/ja.json'), '{"a":"b"}');
    await writeFile(join(dir, 'l10n/zh-Hans.json'), '{"a":"c"}');
    const root = pathToFileURL(dir + '/');
    const first = (await stamp(root)).build;
    assert.equal((await stamp(root, { check: true })).ok, true);
    // The manifest names each catalog's hash after the shell's, so an update copies one that hasn't changed (L6 review 3).
    const files = JSON.parse(await readFile(join(dir, 'shell.json'), 'utf8')).files;
    assert.deepEqual(Object.keys(files), ['/', '/l10n/ja.json', '/l10n/zh-Hans.json']);
    assert.equal(files['/l10n/ja.json'], createHash('sha256').update('{"a":"b"}').digest('hex').slice(0, 12));
    await writeFile(join(dir, 'l10n/zh-Hans.json'), '{"a":"d"}');
    assert.equal((await stamp(root, { check: true })).ok, false, 'a fixed translation is a new build');
    assert.notEqual((await stamp(root)).build, first);
    await rm(join(dir, 'l10n/ja.json'));
    await assert.rejects(stamp(root), /ENOENT/, 'a listed catalog that is missing is an error, not a quiet gap');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the service worker's cache is named by version and build, so any change to the shell ships", async () => {
  const sw = await readFile(new URL('../../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /^const BUILD = '[0-9a-f]{12}';$/m);
  assert.match(sw, /const CACHE = `annai-shell-\$\{VERSION\}-\$\{BUILD\}`;/);
});

test("a change to _headers alone makes a new build: the pages carry the site's policy, so phones must fetch them again", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-stamp-'));
  try {
    await writeFile(join(dir, 'sw.js'), "const BUILD = 'dev';\nconst SHELL = [\n  '/',\n];\n");
    await writeFile(join(dir, 'index.html'), page('hi'));
    await writeFile(join(dir, '_headers'), "/*\n  Content-Security-Policy: connect-src 'self'\n");
    const root = pathToFileURL(dir + '/');
    const first = (await stamp(root)).build;
    await writeFile(join(dir, '_headers'), "/*\n  Content-Security-Policy: connect-src 'self' wss:\n");
    assert.equal((await stamp(root, { check: true })).ok, false);
    assert.notEqual((await stamp(root)).build, first);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a page's mark stands for its words and for _headers: a change to either changes it, and --check writes nothing", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-stamp-'));
  try {
    await writeFile(join(dir, 'sw.js'), "const BUILD = 'dev';\nconst SHELL = [\n  '/',\n  '/index.html',\n  '/a.html',\n];\n");
    await writeFile(join(dir, 'index.html'), page('hi'));
    await writeFile(join(dir, 'a.html'), page('a frame'));
    await writeFile(join(dir, '_headers'), "/*\n  Content-Security-Policy: connect-src 'self'\n");
    const root = pathToFileURL(dir + '/');
    const marks = async () => {
      const { files } = JSON.parse(await readFile(join(dir, 'shell.json'), 'utf8'));
      for (const [path, file] of [['/', 'index.html'], ['/index.html', 'index.html'], ['/a.html', 'a.html']]) {
        assert.ok((await readFile(join(dir, file), 'utf8')).includes(`content="${files[path]}"`), `${path}: the page holds what shell.json names`);
      }
      return [files['/index.html'], files['/a.html']];
    };
    await stamp(root);
    const [first, frame] = await marks();
    assert.match(first, /^[0-9a-f]{12}$/);
    assert.equal((await stamp(root, { check: true })).ok, true, 'a second stamp is the same');
    const stamped = await readFile(join(dir, 'index.html'), 'utf8');
    await writeFile(join(dir, '_headers'), "/*\n  Content-Security-Policy: connect-src 'self' wss:\n");
    assert.equal((await stamp(root, { check: true })).ok, false);
    assert.equal(await readFile(join(dir, 'index.html'), 'utf8'), stamped, 'the check only looks');
    await stamp(root);
    const [second, frameToo] = await marks();
    assert.notEqual(second, first, 'the headers alone');
    assert.notEqual(frameToo, frame);
    await writeFile(join(dir, 'index.html'), page('hello', second));
    assert.equal((await stamp(root, { check: true })).ok, false, 'a page edited under its old mark');
    await stamp(root);
    assert.notEqual((await marks())[0], second);
    assert.equal((await marks())[1], frameToo, 'the other page is as it was');
    // A mark out of date fails the check by itself, sw.js and shell.json agreeing with the files.
    const now = await readFile(join(dir, 'index.html'), 'utf8');
    await writeFile(join(dir, 'index.html'), now.replace(/content="[^"]*"/, 'content="000000000000"'));
    assert.equal((await stamp(root, { check: true })).ok, false);
    await writeFile(join(dir, 'a.html'), '<p>no mark line</p>\n');
    await assert.rejects(stamp(root), /a\.html needs a line/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

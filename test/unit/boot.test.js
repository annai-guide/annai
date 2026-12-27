import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { QUIET_MS } from '../../src/core/answer.js';
import { setWords } from '../../src/core/l10n.js';

const root = new URL('../../', import.meta.url);
/** The static and the dynamic imports of a file, as paths from the repository root. @param {string} file */
async function importsOf(file) {
  const src = await readFile(new URL(file, root), 'utf8');
  const at = (/** @type {string} */ spec) => new URL(spec, new URL(file, root)).pathname.slice(new URL(root).pathname.length);
  return {
    static: [...src.matchAll(/^import\s[^;]*?from\s+'([^']+)'/gm)].map((m) => at(m[1])),
    dynamic: [...src.matchAll(/\bimport\(\s*'([^']+)'\s*\)/g)].map((m) => at(m[1])),
    src,
  };
}

// "Words made before the catalog loads": anything evaluated before boot.js's setWords is English for good, so boot.js reaches
// nothing but the words themselves (localization plan, L1 risks).
test('boot.js imports only the words runtime, the list of languages, the pseudo-locales in development, and the app', async () => {
  const boot = await importsOf('src/app/boot.js');
  const reached = new Set();
  const walk = async (/** @type {string} */ file) => {
    if (reached.has(file)) return;
    reached.add(file);
    for (const next of (await importsOf(file)).static) await walk(next);
  };
  for (const file of boot.static) await walk(file);
  assert.deepEqual([...reached].sort(), ['src/core/l10n-list.js', 'src/core/l10n.js']);
  assert.deepEqual(boot.dynamic.sort(), ['src/app/main.js', 'src/core/l10n-pseudo.js']);
  const pseudo = await importsOf('src/core/l10n-pseudo.js');
  assert.deepEqual([...pseudo.static, ...pseudo.dynamic], [], 'the pseudo-locales need nothing');
  assert.match(boot.src, /\['localhost', '127\.0\.0\.1'\]\.includes\(location\.hostname\)[\s\S]*import\('\.\.\/core\/l10n-pseudo\.js'\)/, 'the pseudo-locales load in development only');
  // The app comes last: after it, boot.js only hands it the reminders tapped while it loaded.
  const after = boot.src.slice(boot.src.indexOf("await import('./main.js');") + "await import('./main.js');".length);
  assert.ok(boot.src.includes("await import('./main.js');") && !/import\(/.test(after) && !/setWords|html\./.test(after), 'the app comes last');
});

test('index.html starts annai through boot.js, and names main.js nowhere', async () => {
  const html = await readFile(new URL('index.html', root), 'utf8');
  assert.match(html, /<script type="module" src="\/src\/app\/boot\.js"><\/script>/);
  assert.ok(!html.includes('main.js'));
});

test('a catalog that parses but is not an object is no catalog: boot.js falls to English and flags it', async () => {
  const { src } = await importsOf('src/app/boot.js');
  assert.match(src, /!words \|\| typeof words !== 'object' \|\| Array\.isArray\(words\)\) throw/);
  assert.ok(src.indexOf("Array.isArray(words)") < src.indexOf('setWords(tag, words)'), 'checked before the words are set');
});

/**
 * boot.js run as a page runs it, up to the app: its own text, main.js left out and its imports by their files' addresses, on a stand-in page whose choice is
 * Japanese, or, with its storage blocked, on a Japanese phone. @param {import('node:test').TestContext} t @param {(url: string) => Promise<Response>} fetch @param {{ blocked?: boolean }} [o]
 * @returns {Promise<{ run: Promise<unknown>, html: any }>}
 */
async function booted(t, fetch, { blocked = false } = {}) {
  const { src } = await importsOf('src/app/boot.js');
  const text = src.replace("await import('./main.js');", '').replaceAll(/from '(\.\.\/core\/[^']+)'/g, (_, at) => `from '${new URL(at, new URL('src/app/boot.js', root)).href}'`);
  const html = { lang: '', dir: '', dataset: /** @type {Record<string, string>} */ ({}) };
  const g = /** @type {any} */ (globalThis);
  const was = Object.fromEntries(['document', 'location', 'fetch', 'localStorage', 'navigator'].map((k) => [k, Object.getOwnPropertyDescriptor(g, k)]));
  const set = (/** @type {Record<string, any>} */ o) => { for (const [k, value] of Object.entries(o)) Object.defineProperty(g, k, { configurable: true, writable: true, value }); };
  set({ document: { documentElement: html, querySelector: () => null }, location: { hostname: 'annai.guide', search: '' }, fetch, localStorage: { getItem: () => 'ja' }, navigator: { languages: ['ja-JP'] } });
  // As a browser set to block the site's storage: the property itself throws.
  if (blocked) Object.defineProperty(g, 'localStorage', { configurable: true, get: () => { throw new DOMException('The operation is insecure.', 'SecurityError'); } });
  t.after(() => { for (const [k, d] of Object.entries(was)) if (d) Object.defineProperty(g, k, d); else delete g[k]; });
  return { run: import(`data:text/javascript,${encodeURIComponent(text)}#${t.name}`), html };
}
/** Enough turns of the event loop for a fetch's answer to be read. */
const settled = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => { setImmediate(r); }); };

test("a start whose words the link never brings goes on in English after 20 s, with the card, not on the opening mark for good; the request goes on, so the worker keeps the words for the next start (sound-start 6.1)", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked = [];
  const { run, html } = await booted(t, (url, /** @type {any} */ init = undefined) => { asked.push([url, init?.signal]); return new Promise(() => {}); });
  let over = false;
  run.then(() => { over = true; });
  await settled();
  t.mock.timers.tick(QUIET_MS - 1);
  await settled();
  assert.deepEqual([over, asked], [false, [['/l10n/ja.json', undefined]]], 'waited for, and never ended');
  t.mock.timers.tick(1);
  await settled();
  assert.deepEqual([over, html.lang, html.dataset.l10nFailed], [true, 'en', 'ja']);
});

test('a start whose words stop half-way goes on too', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const half = await booted(t, async () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{"a')) })));
  await settled();
  t.mock.timers.tick(QUIET_MS);
  await settled();
  assert.deepEqual([half.html.lang, half.html.dataset.l10nFailed], ['en', 'ja']);
});

test("a phone whose browser blocks the site's storage starts in its own language, so the screen that says what to allow can be read (sound-start 6.2)", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); // boot.js's own 20 s is not waited out
  t.after(() => setWords('en', null));
  /** @type {string[]} */
  const asked = [];
  const { run, html } = await booted(t, async (url) => { asked.push(url); return new Response('{}'); }, { blocked: true });
  await run;
  assert.deepEqual([asked, html.lang], [['/l10n/ja.json'], 'ja-JP']);
  // The screens' own copy of the rule agrees: what the next start opens in.
  const { nextScreens } = await import('../../src/ui/languages.js');
  assert.equal(nextScreens(), 'ja');
});

test('boot.js takes a choice kept on the device from the shipped and the unfinished languages, and leaves the card to main.js when the words fail', async () => {
  const { src } = await importsOf('src/app/boot.js');
  assert.match(src, /import \{ SHIPPED, EXPERIMENTAL \} from '\.\.\/core\/l10n-list\.js'/);
  assert.match(src, /chooseTag\(own, navigator\.languages \?\? \[\], \[\.\.\.SHIPPED, \.\.\.EXPERIMENTAL\], SHIPPED\)/);
  assert.match(src, /catch \{\n\s+html\.dataset\.l10nFailed = tag;/);
});

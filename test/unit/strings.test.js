import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { check, update, extract, readMessages, readGlossary, glossaryWarnings, glossaryNames, shippedJson, listFile, swWithLangs, bareEnglish, findWords, readsAsWords, readTsv, writeTsv, review, find, pluginJson } from '../../scripts/strings.mjs';
import { key } from '../../src/core/l10n.js';

const FIXTURE = fileURLToPath(new URL('../fixtures/strings', import.meta.url));

/** A scratch copy of the fixture, since update writes. @param {(dir: string) => Promise<void>} run */
async function inCopy(run) {
  const dir = await mkdtemp(`${tmpdir()}/annai-strings-`);
  try {
    await cp(FIXTURE, dir, { recursive: true });
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
/** @param {{ file: string, line: number, message: string }[]} list @param {string} file @param {number} line @param {RegExp} message */
const has = (list, file, line, message) => list.some((p) => p.file === file && p.line === line && message.test(p.message));

test('extract reads t, tc and plural, with their values', async () => {
  const { messages, problems } = await extract(FIXTURE);
  const m = (/** @type {string} */ k) => messages.get(k);
  assert.equal(m(key('Hello {0}.'))?.values[0], 'who');
  assert.equal(m(key('Open', 'verb'))?.context, 'verb');
  assert.equal(m(key('# stamp\0# stamps'))?.kind, 'plural');
  assert.equal(m(key('Saved to {0} for {1}'))?.line, 6);
  assert.equal(messages.size, 8);
});

test('extract says what it cannot read', async () => {
  await inCopy(async (dir) => {
    await writeFile(`${dir}/src/broken.js`, "import { t, plural } from './dom.js';\n\nexport const a = (n, one) => plural(n, one, '# things');\nexport const b = t('Call me');\n");
    const { problems } = await extract(dir);
    assert.ok(has(problems, 'src/broken.js', 3, /plural needs its two forms as plain strings/));
    assert.ok(has(problems, 'src/broken.js', 4, /t is used as a function/));
  });
});

test('check reports every failure by file and line', async () => {
  const { problems, drafts } = await check(FIXTURE, []);
  assert.ok(has(problems, 'l10n/ja.tsv', 4, /placeholders \{0\}, the English has \{0\}\{1\}/), 'a placeholder missing');
  assert.ok(has(problems, 'l10n/ja.tsv', 5, /no "one" form: its categories are other/), 'a plural form Japanese lacks');
  assert.ok(has(problems, 'l10n/ja.tsv', 7, /no text yet for "Not yet"/), 'a new row');
  assert.ok(has(problems, 'l10n/ja.tsv', 8, /"Gone away" is no longer in the code/), 'a stale row');
  assert.ok(has(problems, 'src/a.mjs', 9, /no row for "Brand new"/), 'no row at all');
  assert.ok(has(problems, 'l10n/ja.json', 1, /isn't what l10n\/ja\.tsv makes/), 'a JSON file out of date');
  assert.ok(has(problems, 'src/core/l10n-list.js', 1, /isn't what l10n\/languages\.json makes/), 'the list out of date');
  assert.ok(!problems.some((p) => p.file === 'l10n/ja.tsv' && [2, 3, 6].includes(p.line)), 'the good rows are quiet');
  assert.deepEqual(drafts, { ja: { draft: 4, ok: 2 } });
});

test('bare English is found where a screen surely shows it, and /* en */ marks it on purpose', async () => {
  const found = bareEnglish('src/bare.mjs', await readFile(`${FIXTURE}/src/bare.mjs`, 'utf8'));
  assert.deepEqual(found.map((f) => [f.line, f.text]), [[3, 'Trips'], [4, 'Trips'], [5, 'Nothing here yet.'], [9, 'Not yours']]);
  const { problems } = await check(FIXTURE, ['src/bare.mjs']);
  assert.ok(has(problems, 'src/bare.mjs', 5, /bare English "Nothing here yet\."/));
});

test('a text that holds a source path with its line, as a where cell pasted onto it would, is refused', async () => {
  await inCopy(async (dir) => {
    const tsv = `${dir}/l10n/ja.tsv`;
    await writeFile(tsv, writeTsv(readTsv(await readFile(tsv, 'utf8')).map((r) => (r.line === 2 ? { ...r, text: `${r.text}src/core/backup.js:51` } : r))));
    assert.ok(has((await check(dir, [])).problems, 'l10n/ja.tsv', 2, /holds a source path/));
  });
});

test('a folder in EXTRACTED is every file under it (L5h: all of src/)', async () => {
  const { problems } = await check(FIXTURE, ['src/']);
  assert.ok(has(problems, 'src/bare.mjs', 5, /bare English "Nothing here yet\."/));
  assert.ok(!problems.some((p) => /is listed in EXTRACTED/.test(p.message)));
});

test('a mark on the statement covers what is inside it', () => {
  const src = "import { h } from './dom.js';\n/* en: for a model */\nexport const a = [h('p', { text: 'Only for Shiori' })];\nexport const b = [h('p', { text: 'For you' })];\n";
  assert.deepEqual(bareEnglish('x.js', src).map((f) => f.line), [4]);
});

test('update adds a new row, drops the stale one, and ships only keys and texts', async () => {
  await inCopy(async (dir) => {
    const written = await update(dir);
    assert.deepEqual(written.sort(), ['l10n/ja.json', 'l10n/ja.tsv', 'src/core/l10n-list.js']);
    const rows = readTsv(await readFile(`${dir}/l10n/ja.tsv`, 'utf8'));
    const by = new Map(rows.map((r) => [r.key, r]));
    assert.equal(by.get(key('Brand new'))?.state, 'new');
    assert.equal(by.get(key('Brand new'))?.where, 'src/a.mjs:9');
    assert.equal(by.get(key('Gone away')), undefined);
    assert.equal(by.get(`${key('# stamp\0# stamps')}#one`), undefined, 'Japanese has no one form');
    assert.match(/** @type {any} */ (by.get(key('Saved to {0} for {1}'))).note, /\{0\} = where; \{1\} = who/);
    assert.deepEqual(JSON.parse(await readFile(`${dir}/l10n/ja.json`, 'utf8')), {
      [key('Hello {0}.')]: 'こんにちは{0}。',
      [key('Open', 'verb')]: '開ける',
      [key('Saved to {0} for {1}')]: '{0}に保存',
      [key('# stamp\0# stamps')]: { other: 'スタンプ#個' },
    });
    assert.equal(await readFile(`${dir}/src/core/l10n-list.js`, 'utf8'), "// Written by scripts/strings.mjs from l10n/languages.json. Do not edit.\nexport const SHIPPED = Object.freeze(['en', 'ja']);\n/** @type {readonly string[]} */\nexport const EXPERIMENTAL = Object.freeze([]);\n");
    assert.deepEqual(await update(dir), [], 'a second run has nothing to write');
  });
});

test('a message whose English changed by a little carries its translation over as a draft', async () => {
  await inCopy(async (dir) => {
    await writeFile(`${dir}/src/a.mjs`, (await readFile(`${dir}/src/a.mjs`, 'utf8')).replace('Hello ${who}.', 'Hello there ${who}.'));
    await update(dir);
    const by = new Map(readTsv(await readFile(`${dir}/l10n/ja.tsv`, 'utf8')).map((r) => [r.key, r]));
    const carried = by.get(key('Hello there {0}.'));
    assert.equal(carried?.state, 'draft');
    assert.equal(carried?.text, 'こんにちは{0}。');
    assert.match(carried?.note ?? '', /English was: Hello \{0\}\./);
    assert.equal(by.get(key('Hello {0}.')), undefined);
    assert.equal(by.get(key('Brand new'))?.state, 'new', 'English that is not close starts new');
    await update(dir);
    const again = new Map(readTsv(await readFile(`${dir}/l10n/ja.tsv`, 'utf8')).map((r) => [r.key, r]));
    assert.match(again.get(key('Hello there {0}.'))?.note ?? '', /English was: Hello \{0\}\./, 'the note stays while it is a draft');
  });
});

test('two messages with one key are reported', async () => {
  // FNV-1a over 32 bits: a birthday search finds a pair in a few tens of thousands of short strings.
  /** @type {Map<string, string>} */
  const seen = new Map();
  /** @type {[string, string] | null} */
  let pair = null;
  let x = 12345;
  for (let i = 0; !pair && i < 600000; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    const s = `w${x.toString(36)}${(x ^ i).toString(36)}`;
    const k = key(s);
    const was = seen.get(k);
    if (was) pair = [was, s];
    else seen.set(k, s);
  }
  assert.ok(pair, 'a pair was found');
  const [a, b] = /** @type {[string, string]} */ (pair);
  await inCopy(async (dir) => {
    await mkdir(`${dir}/src`, { recursive: true });
    await writeFile(`${dir}/src/clash.js`, `import { t } from './dom.js';\nexport const x = t\`${a}\`;\nexport const y = t\`${b}\`;\n`);
    const { problems } = await extract(dir);
    assert.ok(has(problems, 'src/clash.js', 3, new RegExp(`the key ${key(a)} is also src/clash.js:2`)));
  });
});

test('a file that does not import t, tc or plural from the runtime has no messages', () => {
  const { messages, errors } = readMessages('x.js', "const t = (x) => x;\nexport const a = t('hi');\nexport const b = String.raw`two ${1}`;\n");
  assert.deepEqual([messages.length, errors.length], [0, 0]);
});

test('the translator\'s file keeps tabs, line breaks and backslashes', () => {
  const rows = [{ key: 'a', state: 'ok', en: 'One\tTwo\nThree\\n', text: 'x\\ty\n', where: 'src/x.js:1', note: '' }];
  const back = readTsv(writeTsv(rows));
  assert.deepEqual({ ...back[0], line: 0 }, { ...rows[0], line: 0 });
  assert.equal(writeTsv(rows).split('\n').length, 3, 'a header, a row and the final line break');
});

test('--find lists what reads as words and is not marked', () => {
  assert.equal(readsAsWords('Last backup'), true);
  assert.equal(readsAsWords('Saved'), true);
  assert.equal(readsAsWords('btn pri'), true);
  for (const s of ['btn', 'application/json', 'https://example.com/x', 'dateStyle', '', '→', '#/trip/', 'MAX_SIZE', 'rgba(0,0,0,.5)']) assert.equal(readsAsWords(s), false, s);
  // A hash link made of parts, and CSS functions, are code too.
  for (const s of ['#/trip/ /replay', 'translate( px,  px) scale( )', 'translateY( px)']) assert.equal(readsAsWords(s), false, s);
  // A name in code, or a brand's, is one word with a capital inside it; a word on its own with one capital is still words.
  for (const s of ['TimeoutError', 'NotFoundError', 'OpusHead', 'OggS']) assert.equal(readsAsWords(s), false, s);
  assert.equal(readsAsWords('Wikipedia'), true);
  const src = "import { h } from './dom.js';\nconst a = 'Hello there';\nconst b = x === 'Not words here';\n/* en */ const c = 'Kept English';\nconst d = h('p', { class: 'a-b' }, `Sentence ${a}`);\n";
  assert.deepEqual(findWords('src/ui/x.js', src).map((w) => [w.line, w.text]), [[2, 'Hello there'], [5, 'Sentence']]);
  // A class chosen by a condition, and an SVG attribute's value, are code wherever the choice is made.
  const code = "import { h } from './dom.js';\nh('b', { class: on ? 'btn' : 'btn pri' });\nh('b', { class: ['btn pri', x || 'chip warn'] });\nsvg('svg', { preserveAspectRatio: 'xMidYMid meet', viewBox: `0 0 ${w} ${h}` });\n";
  assert.deepEqual(findWords('src/ui/x.js', code), []);
});

test('--find reads files and folders, and says who it guesses reads them', async () => {
  const lines = await find(FIXTURE, ['src/bare.mjs']);
  assert.ok(lines.some((l) => l.startsWith('src/bare.mjs:5\t') && l.endsWith('\tNothing here yet.')));
});

test('--review is a Markdown table of the drafts, with their notes (a carried draft says what the English was)', async () => {
  const table = await review(FIXTURE, 'ja');
  assert.match(table, /^\| English \| Draft \| Where \| Note \|\n\| --- \| --- \| --- \| --- \|\n\| Open \| 開ける \| src\/a\.mjs:5 \| context: verb \|/);
  assert.ok(!table.includes('Gone away'), 'only drafts');
  await inCopy(async (dir) => {
    await writeFile(`${dir}/src/a.mjs`, (await readFile(`${dir}/src/a.mjs`, 'utf8')).replace('Saved to ${where} for ${who}', 'Saved to ${where} for ${who} now'));
    await update(dir);
    assert.match(await review(dir, 'ja'), /\| Saved to \{0\} for \{1\} now \| \{0\}に保存 \| src\/a\.mjs:6 \| \{0\} = where; \{1\} = who; English was: Saved to \{0\} for \{1\} \|/);
  });
});

// ---- the fix pass: imports, templates, concatenation, marks, helpers, CRLF ----

const IMPORT = "import { h, t, tc, plural, field, savedField, radios, savedRadios, jsonField } from './dom.js';\n";

test('a namespace import of the words is followed: L.t`…` is a message, and L.t(…) a mistake', () => {
  const src = "import * as L from '../../core/l10n.js';\nexport const a = (n, who) => [L.t`Hello ${who}`, L.tc('verb')`Open`, L.plural(n, '# stamp', '# stamps')];\nexport const b = () => L.t('no');\n";
  const { messages, errors } = readMessages('x.js', src);
  assert.deepEqual(messages.map((m) => m.kind + m.source.replace('\0', '|')), ['tHello {0}', 'tOpen', 'plural# stamp|# stamps']);
  assert.equal(messages[1].context, 'verb');
  assert.ok(errors.some((e) => e.line === 3 && /used as a function/.test(e.message)));
});

test('an import shape of the words the script cannot follow is refused, and so is a re-export outside dom.js', () => {
  const refused = (/** @type {string} */ src, /** @type {string} */ file = 'x.js') => readMessages(file, src).errors.map((e) => e.message);
  assert.match(refused("import words from '../core/l10n.js';\n")[0], /can't follow/);
  assert.match(refused("export { t } from '../core/l10n.js';\n")[0], /can't follow/);
  assert.match(refused("export * from './dom.js';\n")[0], /can't follow/);
  assert.deepEqual(refused("export { t, tc, plural } from '../core/l10n.js';\n", 'src/ui/dom.js'), [], 'dom.js is where the words are re-exported');
  assert.deepEqual(refused("import { t as tr } from './dom.js';\nexport const a = tr`Hi`;\n"), []);
});

test('English inside a message\'s ${} is bare English, in the check and in --find', () => {
  const src = `${IMPORT}export const a = (ok) => h('p', {}, t\`Saved \${ok ? 'Everything was kept' : 'Nothing was kept'}\`);\n`;
  assert.deepEqual(bareEnglish('x.js', src).map((b) => b.text), ['Everything was kept', 'Nothing was kept']);
  assert.deepEqual(findWords('x.js', src).map((b) => b.text), ['Everything was kept', 'Nothing was kept']);
  const other = `${IMPORT}export const a = (ok) => svg\`<g>\${ok ? 'Everything was kept' : 'Nothing'}</g>\`;\n`;
  assert.deepEqual(findWords('x.js', other).map((b) => b.text), ['Everything was kept', 'Nothing']);
  const plain = `${IMPORT}export const a = (n) => plural(n, '# stamp', '# stamps', 'Kept for good');\n`;
  assert.deepEqual(bareEnglish('x.js', plain).map((b) => b.text), ['Kept for good']);
});

test("--find leaves out a plural's forms and a context, which are the message's, and lists English in its values", () => {
  const src = `${IMPORT}export const a = (n, who) => plural(n, '{0} keeps # turn until it expires.', '{0} keeps # turns until they expire.', who ? 'Someone else' : 'The provider');\n`;
  assert.deepEqual(findWords('x.js', src).map((b) => b.text), ['Someone else', 'The provider']);  const context = `${IMPORT}export const a = tc('tool group')\`Files\`;\n`;
  assert.deepEqual(findWords('x.js', context), [], 'a context is no words either');
});

test('English joined on in a shown place is bare English', () => {
  const src = `${IMPORT}export const a = (ctx) => [h('p', { text: 'Trips for ' + ctx.name }), h('p', {}, ctx.n + ' trips'), h('p', {}, String('Nothing ' + ctx.x))];\n`;
  assert.deepEqual(bareEnglish('x.js', src).map((b) => b.text), ['Trips for', 'trips', 'Nothing']);
});

test('a mark above a function or class does not cover its body; a mark on an ordinary statement does', () => {
  const body = "  return h('p', { text: 'Trips' });\n";
  assert.equal(bareEnglish('x.js', `${IMPORT}/* en */\nexport async function render() {\n${body}}\n`).length, 1);
  assert.equal(bareEnglish('x.js', `${IMPORT}/* en */\nexport const render = () => {\n${body}};\n`).length, 1);
  assert.equal(bareEnglish('x.js', `${IMPORT}/* en */\nexport class A {\n  render() {\n  ${body}  }\n}\n`).length, 1);
  assert.equal(bareEnglish('x.js', `${IMPORT}export function render() {\n  /* en */\n${body}}\n`).length, 0, 'a mark inside, on the statement');
  assert.equal(bareEnglish('x.js', `${IMPORT}/* en */\nexport const rows = [h('p', { text: 'Trips' })];\n`).length, 0, 'a mark on a statement that is data');
  assert.equal(bareEnglish('x.js', `${IMPORT}export const say = (s) => /* en */ (s ? '' : h('p', { text: 'Trips' }));\n`).length, 0, 'a mark on an arrow\'s expression');
});

test('the label helpers of dom.js show their words too', () => {
  const src = `${IMPORT}export const a = () => [savedField('Name', 1, 2, 3), jsonField('Schema', 'id', {}), radios('Pick one', [['a', 'First'], ['b', 'Second']], 'a'), savedRadios('Mode', [['x', 'Quick']], 'x', () => {})];\n`;
  assert.deepEqual(bareEnglish('x.js', src).map((b) => b.text), ['Name', 'Schema', 'Pick one', 'First', 'Second', 'Mode', 'Quick']);
});

test('a translator\'s file saved with CRLF reads and ships without the \\r', () => {
  const rows = readTsv('key\tstate\ten\ttext\twhere\tnote\r\nabc\tok\tHello\tこんにちは\tsrc/a.js:1\t\r\n\r\n');
  assert.deepEqual(rows.map((r) => [r.key, r.text, r.note, r.where]), [['abc', 'こんにちは', '', 'src/a.js:1']]);
});

test('a plural\'s note names its first argument, and a carried draft\'s note does not start with a semicolon', async () => {
  await inCopy(async (dir) => {
    await writeFile(`${dir}/src/a.mjs`, (await readFile(`${dir}/src/a.mjs`, 'utf8')).replace('plural(n,', 'plural(stamps.length,'));
    await update(dir);
    const rows = readTsv(await readFile(`${dir}/l10n/ja.tsv`, 'utf8'));
    assert.match(rows.find((r) => r.key.startsWith(key('# stamp\0# stamps')))?.note ?? '', /^plural; # = stamps\.length;/);
    // A message with no values has an empty note: carried over, the note is only what the English was.
    await writeFile(`${dir}/src/a.mjs`, (await readFile(`${dir}/src/a.mjs`, 'utf8')).replace('t`Not yet`', 't`Not yet now`'));
    await writeFile(`${dir}/l10n/ja.tsv`, (await readFile(`${dir}/l10n/ja.tsv`, 'utf8')).replace(/^(\S+)\tnew\tNot yet\t/m, '$1\tdraft\tNot yet\tまだ'));
    await update(dir);
    const carried = readTsv(await readFile(`${dir}/l10n/ja.tsv`, 'utf8')).find((r) => r.en === 'Not yet now');
    assert.equal(carried?.note, 'English was: Not yet');
  });
});

test('a translator\'s note ("Note: …") stays when the script writes the row again, and goes with a carried draft', async () => {
  await inCopy(async (dir) => {
    const tsv = `${dir}/l10n/ja.tsv`;
    await writeFile(tsv, (await readFile(tsv, 'utf8')).replace('{0} = where; {1} = who', '{0} = old; Note: 保存 as the phones say it').replace(/(\tsrc\/a\.mjs:4\t\{0\} = who)$/m, '$1; Note: a greeting'));
    await update(dir);
    const by = new Map(readTsv(await readFile(tsv, 'utf8')).map((r) => [r.key, r]));
    assert.equal(by.get(key('Saved to {0} for {1}'))?.note, '{0} = where; {1} = who; Note: 保存 as the phones say it', "the script's part is written again, the translator's kept");
    // The English changes a little: the draft carries its note, after what the English was.
    await writeFile(`${dir}/src/a.mjs`, (await readFile(`${dir}/src/a.mjs`, 'utf8')).replace('Hello ${who}.', 'Hello there ${who}.'));
    await update(dir);
    const carried = readTsv(await readFile(tsv, 'utf8')).find((r) => r.en === 'Hello there {0}.');
    assert.equal(carried?.note, '{0} = who; English was: Hello {0}.; Note: a greeting');
    await update(dir);
    assert.equal(readTsv(await readFile(tsv, 'utf8')).find((r) => r.en === 'Hello there {0}.')?.note, '{0} = who; English was: Hello {0}.; Note: a greeting', 'and keeps both on the next run');
  });
});

// ---- localization L4: experimental languages, the languages sw.js caches, the glossary ----

test('an unfinished (experimental) language fails the check for a new row, as a shipped one does', async () => {
  await inCopy(async (dir) => {
    await writeFile(`${dir}/l10n/languages.json`, JSON.stringify([{ tag: 'ja', status: 'experimental' }]));
    const { problems, warnings } = await check(dir, []);
    assert.ok(has(problems, 'l10n/ja.tsv', 7, /no text yet for "Not yet"/), 'a new row fails while experimental');
    assert.ok(has(problems, 'src/a.mjs', 9, /no row for "Brand new"/));
    assert.ok(!warnings.some((w) => w.file === 'l10n/ja.tsv'), 'and is not just a warning');
    // Not listed at all, the same rows are only warnings.
    await writeFile(`${dir}/l10n/languages.json`, '[]');
    const unlisted = await check(dir, []);
    assert.ok(!unlisted.problems.some((p) => p.file === 'l10n/ja.tsv'));
    assert.ok(unlisted.warnings.some((w) => w.file === 'l10n/ja.tsv' && /no text yet for "Not yet"/.test(w.message)));
  });
});

test('the list names the unfinished languages apart from the shipped, and sw.js lists every language and the shipped ones apart', () => {
  const list = /** @type {const} */ ([{ tag: 'ja', status: 'experimental' }, { tag: 'zh-Hans', status: 'shipped' }]);
  const text = listFile([...list]);
  assert.match(text, /export const SHIPPED = Object\.freeze\(\['en', 'zh-Hans'\]\);\n\/\*\* @type \{readonly string\[\]\} \*\/\nexport const EXPERIMENTAL = Object\.freeze\(\['ja'\]\);\n$/);
  assert.equal(swWithLangs("const A = 1;\nconst LANGS = [];\nconst SHIPPED_LANGS = [];\nconst SHELL = [];\n", [...list]), "const A = 1;\nconst LANGS = ['ja', 'zh-Hans'];\nconst SHIPPED_LANGS = ['zh-Hans'];\nconst SHELL = [];\n");
  assert.equal(swWithLangs("const LANGS = ['ja'];\nconst SHIPPED_LANGS = ['ja'];\n", []), 'const LANGS = [];\nconst SHIPPED_LANGS = [];\n');
  assert.equal(swWithLangs('const SHELL = [];\n', [...list]), null, 'no LANGS line, nothing to write');
  assert.equal(swWithLangs('const LANGS = [];\n', [...list]), null, 'and no SHIPPED_LANGS line either');
});

test('update writes sw.js\'s LANGS and SHIPPED_LANGS, and the check says when they are out of date', async () => {
  await inCopy(async (dir) => {
    await writeFile(`${dir}/sw.js`, "// worker\nconst LANGS = [];\nconst SHIPPED_LANGS = [];\nconst SHELL = [];\n");
    const stale = await check(dir, []);
    assert.ok(has(stale.problems, 'sw.js', 2, /LANGS isn't what l10n\/languages\.json makes/));
    const written = await update(dir);
    assert.ok(written.includes('sw.js'));
    assert.equal(await readFile(`${dir}/sw.js`, 'utf8'), "// worker\nconst LANGS = ['ja'];\nconst SHIPPED_LANGS = ['ja'];\nconst SHELL = [];\n");
    assert.ok(!(await check(dir, [])).problems.some((p) => p.file === 'sw.js'));
    await writeFile(`${dir}/l10n/languages.json`, JSON.stringify([{ tag: 'ja', status: 'experimental' }]));
    await update(dir);
    assert.match(await readFile(`${dir}/sw.js`, 'utf8'), /const LANGS = \['ja'\];\nconst SHIPPED_LANGS = \[\];/);
    await writeFile(`${dir}/sw.js`, 'const SHELL = [];\n');
    assert.ok(has((await check(dir, [])).problems, 'sw.js', 1, /no `const LANGS/));
  });
});

const GLOSSARY = ['en\tkind\tja\tzh-Hans\twhere\tnote', 'Trips\tscreen\t旅\t行程\tsrc/a.mjs:1\t', 'trip\tthing\t旅\t行程\tsrc/a.mjs:1\t', 'Shiori\tnever\t\t\tsrc/a.mjs:1\tstays Latin',
  'Add to Home Screen\tplatform\tホーム画面に追加\t添加到主屏幕\tsrc/a.mjs:1\t', 'Home Screen\tplatform\tホーム画面\t主屏幕\tsrc/a.mjs:1\t', 'Koe\tmode\tKoe\t\tsrc/a.mjs:1\t'].join('\n');

test('readGlossary reads the columns by their names', () => {
  const g = readGlossary(`${GLOSSARY}\n`);
  assert.equal(g.length, 6);
  assert.deepEqual(g[0], { en: 'Trips', kind: 'screen', terms: { ja: '旅', 'zh-Hans': '行程' }, where: 'src/a.mjs:1', note: '' });
  assert.equal(g[2].terms.ja, '');
});

test('a message that names a glossary term in English, whose translation does not use the language\'s word, is a warning', () => {
  const g = readGlossary(GLOSSARY);
  const row = (/** @type {string} */ en, /** @type {string} */ text, line = 2, state = 'draft') => ({ key: 'k', state, en, text, where: '', note: '', line });
  const w = (/** @type {string} */ tag, /** @type {ReturnType<typeof row>[]} */ rows) => glossaryWarnings(g, tag, rows);
  assert.deepEqual(w('ja', [row('Start a trip', '旅を始める'), row('{0} trips', '{0}件の旅')]), [], 'the term is used');
  const bad = w('ja', [row('Start a trip', '出発を始める', 5)]);
  assert.equal(bad.length, 1);
  assert.deepEqual([bad[0].file, bad[0].line], ['l10n/ja.tsv', 5]);
  assert.match(bad[0].message, /"Start a trip" names the glossary's "trip", which is "旅" in ja, and the text doesn't use it/);
  assert.equal(w('zh-Hans', [row('Go to Trips', '去行程')]).length, 0);
  assert.equal(w('zh-Hans', [row('Go to Trips', '去旅行')]).length, 1, 'each language has its own word');
  assert.equal(w('ja', [row('Open Shiori', '開く')]).length, 1, 'a never term must stay as written');
  assert.equal(w('ja', [row('Open Shiori', 'Shioriを開く')]).length, 0);
  assert.equal(w('zh-Hans', [row('Koe is a voice', '声音')]).length, 0, 'a term with no word for the language is not checked');
  assert.equal(w('ja', [row('Tripwire', 'x'), row('Tripping', 'x')]).length, 0, 'whole words only');
  assert.equal(w('ja', [row('Brand new', '', 2, 'new'), row('Start a trip', '', 3, 'draft')]).length, 0, 'a row with no text yet is the check\'s own business');
  // The longest term first: "Add to Home Screen" is one term, and its words are not "Home Screen" again.
  assert.equal(w('ja', [row('Add to Home Screen', 'ホーム画面に追加')]).length, 0);
  assert.equal(w('ja', [row('Add to Home Screen', 'ホーム画面へ')]).length, 1);
});

test('a row a reviewer accepted is not warned about the glossary again: only drafts are (localization L6)', () => {
  const g = readGlossary(GLOSSARY);
  const row = (/** @type {string} */ state) => ({ key: 'k', state, en: 'Start a trip', text: '出発を始める', where: '', note: 'Note: 出発 reads better here.', line: 2 });
  assert.equal(glossaryWarnings(g, 'ja', [row('draft')]).length, 1);
  assert.equal(glossaryWarnings(g, 'ja', [row('ok')]).length, 0);
  // After a glossary word changes, every row is read again on asking (--glossary-all; L6 review 7).
  assert.equal(glossaryWarnings(g, 'ja', [row('ok')], { all: true }).length, 1);
});

test('strings --check --glossary-all warns about accepted rows too; plain --check only about drafts (L6 review 7)', async () => {
  const dir = await mkdtemp(`${tmpdir()}/annai-strings-`);
  try {
    await cp(FIXTURE, dir, { recursive: true });
    await update(dir);
    await writeFile(`${dir}/l10n/glossary.tsv`, `${GLOSSARY}\n`);
    const rows = readTsv(await readFile(`${dir}/l10n/ja.tsv`, 'utf8'));
    const named = rows.find((r) => /\bHello\b/.test(r.en));
    assert.ok(named);
    await writeFile(`${dir}/l10n/glossary.tsv`, `${GLOSSARY}\nhello\tthing\tやあ\t你好\tsrc/a.mjs:1\t\n`);
    await writeFile(`${dir}/l10n/ja.tsv`, writeTsv(rows.map((r) => (r.key === named.key ? { ...r, state: 'ok', text: 'こんにちは {0}' } : r))));
    const plain = (await check(dir)).warnings.filter((w) => w.file === 'l10n/ja.tsv' && /"hello"/.test(w.message));
    const all = (await check(dir, undefined, { glossaryAll: true })).warnings.filter((w) => w.file === 'l10n/ja.tsv' && /"hello"/.test(w.message));
    assert.equal(plain.length, 0);
    assert.equal(all.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the check warns, and does not fail, for the glossary', async () => {
  await inCopy(async (dir) => {
    await writeFile(`${dir}/src/g.mjs`, "import { t } from './dom.js';\nexport const x = () => t`Start a trip`;\n");
    await update(dir);
    const rows = readTsv(await readFile(`${dir}/l10n/ja.tsv`, 'utf8'));
    const at = rows.find((r) => r.en === 'Start a trip');
    assert.ok(at);
    at.state = 'draft';
    at.text = '出発を始める';
    await writeFile(`${dir}/l10n/ja.tsv`, writeTsv(rows.map(({ line, ...r }) => r)));
    await writeFile(`${dir}/l10n/glossary.tsv`, `${GLOSSARY}\n`);
    const { warnings, problems } = await check(dir, []);
    assert.ok(warnings.some((x) => x.file === 'l10n/ja.tsv' && /"Start a trip" names the glossary's "trip"/.test(x.message)));
    assert.ok(!problems.some((x) => /glossary/.test(x.message)), 'a warning is not a failure');
    // Without the glossary there is nothing to warn of.
    await rm(`${dir}/l10n/glossary.tsv`);
    assert.ok(!(await check(dir, [])).warnings.some((x) => /glossary/.test(x.message)));
  });
});

test('the glossary is matched as it is written: a Capitalised name only where a name stands, a lowercase thing in either case', () => {
  const g = readGlossary(['en\tkind\tja\tzh-Hans\twhere\tnote', 'Now\tscreen\t今\t现在\t\t', 'About\tscreen\t情報\t关于\t\t', 'Voice\tscreen\t音声\t语音\t\t', 'Plan\tscreen\t計画\t计划\t\t',
    'trip\tthing\t旅\t行程\t\t', 'Ask\tscreen\t質問\t提问\t\t'].join('\n'));
  const w = (/** @type {string} */ en) => glossaryWarnings(g, 'ja', [{ key: 'k', state: 'draft', en, text: 'x', where: '', note: '', line: 2 }]).length;
  for (const fine of ['{0} just now', 'about {0}', 'Restart now', "Shiori's voice", 'Plan your day', 'Ask Shiori', 'Voice is off now']) assert.equal(w(fine), 0, fine);
  assert.equal(w('Now'), 1, 'the name alone');
  assert.equal(w('Open Voice'), 1, 'a name in the middle of a sentence');
  assert.equal(w('Go to the Plan.'), 1);
  assert.equal(w('Start a trip'), 1, 'a thing, lowercase');
  assert.equal(w('Trip name'), 1, 'and at the start of a sentence');
  assert.equal(w('Your trips'), 1);
});

test('a name kept as written is held to it at the start of a message too: "Shiori answers in…" must keep Shiori', () => {
  const g = readGlossary(GLOSSARY);
  const w = (/** @type {string} */ en, /** @type {string} */ text) => glossaryWarnings(g, 'ja', [{ key: 'k', state: 'draft', en, text, where: '', note: '', line: 2 }]).length;
  assert.equal(w('Shiori answers in {0}', 'しおりは{0}で答えます'), 1, 'her name written in kana');
  assert.equal(w('Shiori answers in {0}', 'Shiori は{0}で答えます'), 0);
});

test('the screens\' names for Shiori are the glossary\'s rows a traveller is told of, in its order, and ship in the catalog under @glossary (localization L6)', () => {
  const g = readGlossary(`${GLOSSARY}\nSpeech in\tthing\t聞き取り\t语音识别\tsrc/a.mjs:1\t\nTrace\tscreen\t記録\t记录\tsrc/a.mjs:1\t\nkey\tthing\tキー\t密钥\tsrc/a.mjs:1\t`);
  assert.equal(glossaryNames(g, 'ja'), 'Trips (旅), Speech in (聞き取り)', 'not Trace, a developer\'s screen, nor a platform word or a lowercase thing');
  assert.equal(glossaryNames(g, 'zh-Hans'), 'Trips (行程), Speech in (语音识别)');
  const rows = [{ key: 'b', state: 'ok', en: 'Hi', text: 'やあ', where: '', note: '' }];
  assert.deepEqual(JSON.parse(shippedJson(rows, 'Trips (旅)')), { b: 'やあ', '@glossary': 'Trips (旅)' });
  assert.deepEqual(JSON.parse(shippedJson(rows)), { b: 'やあ' });
});

test('the line Shiori is told of the screens names exactly the 30 names of TOLD in every language (a glossary row renamed drops one); with 31 it measured 241, 199 and 231 cl100k tokens in ja, zh-Hans and zh-Hant on 2026-11-14; Now left with its screen (timeline stage 8)', async () => {
  const g = readGlossary(await readFile(new URL('../../l10n/glossary.tsv', import.meta.url), 'utf8'));
  for (const tag of ['ja', 'zh-Hans', 'zh-Hant']) {
    assert.equal(glossaryNames(g, tag).split('), ').length, 30, tag);
    assert.doesNotMatch(glossaryNames(g, tag), /(^|, )Now \(/, tag);
  }
});

/** An official plugin in a copy of the fixture: its manifest and code using annai.l10n. @param {string} dir @param {any} [more] */
async function officialPlugin(dir, more = {}) {
  await mkdir(`${dir}/plugins-official/demo-tides`, { recursive: true });
  await writeFile(`${dir}/plugins-official/demo-tides/annai-plugin.json`, JSON.stringify({
    id: 'demo-tides', name: 'Tide tables', version: '1.0.0', api: 1, description: 'Tides where you are.', keywords: ['tides', 'sea'],
    settings: { type: 'object', properties: { depth: { type: 'string', title: 'Depth', oneOf: [{ const: 'a', title: 'Basic' }] } } }, ...more,
  }, null, 2));
  await writeFile(`${dir}/plugins-official/demo-tides/index.js`, "export function activate(annai) {\n  const { l10n } = annai;\n  const { t } = l10n;\n  return [l10n.t`Low tide at ${'4:12'}.`, annai.l10n.both`No station.`, l10n.plural(2, '# tide', '# tides'), l10n.tc('verb')`Open`, t`High tide.`];\n}\n");
}

test("an official plugin's words are rows of the same files, keyed by its id: its manifest's fields and its code's annai.l10n (localization L7)", async () => {
  await inCopy(async (dir) => {
    await officialPlugin(dir);
    const { messages, problems } = await extract(dir);
    assert.deepEqual(problems, []);
    const mine = [...messages.values()].filter((m) => m.key.startsWith('demo-tides:'));
    assert.deepEqual(mine.map((m) => [m.key, m.source]), [
      ['demo-tides:@name', 'Tide tables'], ['demo-tides:@description', 'Tides where you are.'], ['demo-tides:@keywords.0', 'tides'], ['demo-tides:@keywords.1', 'sea'],
      ['demo-tides:@settings.properties.depth.title', 'Depth'], ['demo-tides:@settings.properties.depth.oneOf.0.title', 'Basic'],
      [`demo-tides:${key('Low tide at {0}.')}`, 'Low tide at {0}.'], [`demo-tides:${key('No station.')}`, 'No station.'], [`demo-tides:${key('# tide\0# tides')}`, '# tide\0# tides'], [`demo-tides:${key('Open', 'verb')}`, 'Open'],
      [`demo-tides:${key('High tide.')}`, 'High tide.'],
    ]);
    assert.equal(mine[1].file, 'plugins-official/demo-tides/annai-plugin.json');
    assert.ok(mine[1].line > 1, 'the line its English is on');
    assert.equal(mine.at(-2)?.context, 'verb');
  });
});

test("a manifest field keeps its key when its English changes, so its row is compared by English, as a code message whose English changed is: a small edit is a draft that says what the English was, a rewrite is new, and the check fails until strings has run", async () => {
  await inCopy(async (dir) => {
    await officialPlugin(dir);
    await update(dir);
    const tsv = `${dir}/l10n/ja.tsv`;
    const rowsOf = async () => new Map(readTsv(await readFile(tsv, 'utf8')).map((r) => [r.key, r]));
    // Every row of the plugin read and accepted, as after a translator's pass.
    // The name's row also has a translator's note, which is about the old text.
    await writeFile(tsv, writeTsv(readTsv(await readFile(tsv, 'utf8')).map((r) => (r.key.startsWith('demo-tides:') ? { ...r, state: 'ok', text: `訳:${r.en}`, note: r.key === 'demo-tides:@name' ? 'Note: read as a table of tides' : r.note } : r))));
    assert.deepEqual(await update(dir), ['catalog/l10n/ja/demo-tides.json'], 'the accepted texts reach the plugin\'s own file, and nothing else is rewritten');
    // The fixture has problems of its own: look at the plugin's rows only.
    const ofPlugin = async (/** @type {{ file: string, line: number, message: string }[]} */ problems) => {
      const lines = new Set([...(await rowsOf()).values()].filter((r) => r.key.startsWith('demo-tides:')).map((r) => r.line));
      return problems.filter((p) => p.file === 'l10n/ja.tsv' && lines.has(p.line));
    };
    const { problems: current, drafts: counted } = await check(dir, []);
    assert.deepEqual(await ofPlugin(current), [], 'all current');
    const manifest = `${dir}/plugins-official/demo-tides/annai-plugin.json`;
    await writeFile(manifest, (await readFile(manifest, 'utf8')).replace('Tides where you are.', 'Tides where you are now.').replace('Tide tables', 'Sea level forecasts'));
    // Before strings has run: the check says the rows were written for other English (a code message would have no row at all).
    const before = await ofPlugin((await check(dir, [])).problems);
    assert.ok(before.some((p) => p.file === 'l10n/ja.tsv' && /"Tides where you are now\." was written for other English \("Tides where you are\."\): run npm run strings/.test(p.message)), 'a small edit, before strings');
    assert.ok(before.some((p) => p.file === 'l10n/ja.tsv' && /"Sea level forecasts" was written for other English \("Tide tables"\): run npm run strings/.test(p.message)), 'a rewrite, before strings');
    await update(dir);
    const by = await rowsOf();
    const small = by.get('demo-tides:@description');
    assert.equal(small?.state, 'draft', 'a small edit carries its text as a draft');
    assert.equal(small?.text, '訳:Tides where you are.');
    assert.equal(small?.en, 'Tides where you are now.');
    assert.equal(small?.note, 'English was: Tides where you are.');
    const rewritten = by.get('demo-tides:@name');
    assert.equal(rewritten?.state, 'new', 'a rewrite starts new, as a code message that is no edit of the old one does');
    assert.equal(rewritten?.text, '');
    assert.equal(rewritten?.note, '', "a rewrite drops the translator's note about the old text, as a rewritten code message's row has none");
    assert.equal(by.get('demo-tides:@keywords.0')?.state, 'ok', 'a row whose English did not change is left as it was');
    assert.equal(by.get('demo-tides:@keywords.0')?.text, '訳:tides');
    // The same as a code message of the plugin: a small edit is a draft that says what the English was.
    await writeFile(`${dir}/plugins-official/demo-tides/index.js`, (await readFile(`${dir}/plugins-official/demo-tides/index.js`, 'utf8')).replace('High tide.', 'High tide now.'));
    await update(dir);
    const code = [...(await rowsOf()).values()].find((r) => r.en === 'High tide now.');
    assert.equal(code?.state, 'draft');
    assert.equal(code?.note, 'English was: High tide.');
    // The check: the rewrite fails for no text, and the two carried drafts until they are rewritten (their own test, below).
    const { problems: now, drafts } = await check(dir, []);
    const failed = (await ofPlugin(now)).map((p) => p.message);
    assert.equal(failed.length, 3, failed.join('\n'));
    assert.ok(failed.some((m) => /^ja has no text yet for "Sea level forecasts"/.test(m)));
    assert.ok(failed.some((m) => m.startsWith("ja's draft for demo-tides:@description was carried over from other English")));
    assert.ok(failed.some((m) => m.startsWith(`ja's draft for ${code?.key} was carried over from other English`)));
    assert.equal(drafts.ja.draft, counted.ja.draft + 2, 'the description and the code message are counted as drafts');
    // The translator writes the new text and accepts it: the row is current, the note goes with the draft state, and a second run changes nothing.
    await writeFile(tsv, writeTsv([...(await rowsOf()).values()].map((r) => (r.key === 'demo-tides:@name' ? { ...r, state: 'ok', text: '潮位予報' } : r))));
    await update(dir);
    assert.equal((await rowsOf()).get('demo-tides:@name')?.text, '潮位予報');
    assert.deepEqual(await update(dir), [], 'a second run has nothing to write');
  });
});

test("a draft carried over from changed English fails the check in every language until it is rewritten: a draft with no such note (a new language's) ships, and a rewritten one passes (the user, 2026-11-14: \"Block until rewritten\")", async () => {
  await inCopy(async (dir) => {
    // Two languages with the same words, so a failure in each shows.
    await writeFile(`${dir}/l10n/languages.json`, JSON.stringify([{ tag: 'ja', status: 'shipped' }, { tag: 'zh-Hans', status: 'experimental' }]));
    await writeFile(`${dir}/l10n/zh-Hans.tsv`, await readFile(`${dir}/l10n/ja.tsv`, 'utf8'));
    await update(dir);
    const carried = (/** @type {{ file: string, line: number, message: string }[]} */ problems) => problems.filter((p) => /was carried over from other English/.test(p.message));
    const before = await check(dir, []);
    assert.deepEqual(carried(before.problems), [], 'drafts with no "English was" note ship (the fixture has several): a new language\'s are these');
    // A code message's English changes by a little: its draft is carried, in each language.
    const a = `${dir}/src/a.mjs`;
    await writeFile(a, (await readFile(a, 'utf8')).replace('Hello ${who}.', 'Hello there ${who}.'));
    await update(dir);
    const now = await check(dir, []);
    const k = key('Hello there {0}.');
    for (const tag of ['ja', 'zh-Hans']) {
      const row = readTsv(await readFile(`${dir}/l10n/${tag}.tsv`, 'utf8')).find((r) => r.key === k);
      const found = carried(now.problems).filter((p) => p.file === `l10n/${tag}.tsv` && p.line === row?.line);
      assert.equal(found.length, 1, `${tag} fails once`);
      assert.equal(found[0].message, `${tag}'s draft for ${k} was carried over from other English ("Hello {0}.", now "Hello there {0}."): rewrite it for the new English, set its state to ok and delete "English was: …" from its note`, 'it names the key, the old English and the new');
    }
    assert.equal(carried(now.problems).length, 2, 'and nothing else is a carried draft');
    // Not listed, a language's carried draft is a warning, as its other problems are.
    await writeFile(`${dir}/l10n/languages.json`, JSON.stringify([{ tag: 'ja', status: 'shipped' }]));
    const unlisted = await check(dir, []);
    assert.equal(carried(unlisted.problems).length, 1, 'only ja');
    assert.equal(carried(unlisted.warnings).filter((w) => w.file === 'l10n/zh-Hans.tsv').length, 1);
    // The translator rewrites ja's: a text for the new English, accepted, the note gone. A translator who sets it ok and leaves the note: strings drops it.
    const tsv = `${dir}/l10n/ja.tsv`;
    await writeFile(tsv, writeTsv(readTsv(await readFile(tsv, 'utf8')).map((r) => (r.key === k ? { ...r, state: 'ok', text: 'やあ、{0}。', note: '{0} = who' } : r))));
    assert.deepEqual(carried((await check(dir, [])).problems), [], 'a rewritten one passes');
    await writeFile(tsv, writeTsv(readTsv(await readFile(tsv, 'utf8')).map((r) => (r.key === k ? { ...r, note: '{0} = who; English was: Hello {0}.' } : r))));
    assert.deepEqual(carried((await check(dir, [])).problems), [], 'an accepted row is not a draft, whatever its note says');
    await update(dir);
    assert.equal(readTsv(await readFile(tsv, 'utf8')).find((r) => r.key === k)?.note, '{0} = who', 'and the next strings run drops the old note');
  });
});

test("update writes each official plugin's words in each language beside the catalog, from the rows, which annai's own words leave out; check says when one is stale (plugin-l10n-fetch)", async () => {
  await inCopy(async (dir) => {
    await officialPlugin(dir);
    await update(dir);
    const rows = readTsv(await readFile(`${dir}/l10n/ja.tsv`, 'utf8'));
    const filled = rows.map((r) => (r.key.startsWith('demo-tides:') ? { ...r, state: 'draft', text: r.key.endsWith('@description') ? '今いる場所の潮。' : r.key.includes('@keywords.') ? '潮' : `訳:${r.en.replace('{0}', '{0}')}` } : r));
    await writeFile(`${dir}/l10n/ja.tsv`, writeTsv(filled));
    await update(dir);
    const own = JSON.parse(await readFile(`${dir}/catalog/l10n/ja/demo-tides.json`, 'utf8'));
    assert.equal(own.manifest.description, '今いる場所の潮。');
    assert.deepEqual(own.manifest.keywords, ['潮'], 'once each');
    assert.equal(own.manifest['settings.properties.depth.oneOf.0.title'], '訳:Basic');
    assert.equal(own.messages[key('Low tide at {0}.')], '訳:Low tide at {0}.');
    assert.deepEqual(own.messages[key('# tide\0# tides')], { other: '訳:# tides' });
    assert.ok(!Object.keys(JSON.parse(await readFile(`${dir}/l10n/ja.json`, 'utf8'))).some((k) => k.includes(':')), "annai's catalog has none of a plugin's rows");
    assert.equal(pluginJson(filled, 'demo'), `${JSON.stringify({ manifest: {}, messages: {} }, null, 2)}\n`, 'another id is another plugin');
    assert.ok(!(await check(dir, [])).problems.some((p) => p.file.startsWith('catalog/') || p.file.startsWith('plugins-official/')));
    assert.ok(!existsSync(`${dir}/plugins-official/demo-tides/l10n`), 'none in its package');
    await writeFile(`${dir}/catalog/l10n/ja/demo-tides.json`, '{}\n');
    const { problems } = await check(dir, []);
    assert.ok(problems.some((p) => p.file === 'catalog/l10n/ja/demo-tides.json' && /isn't what l10n\/ja\.tsv makes: run npm run strings, then npm run catalog/.test(p.message)));
  });
});

// ---- a row only a released version still says (state `retired`, docs/translating.md) ----

const UNTIL = 'retired: demo-tides 1.0.0 says it; delete this row when 1.0.0 is out of use';

test("a retired row, which no code says and a released version still does, is kept as it is, ships as an accepted row does (in a plugin's own words, and in annai's), and passes the check", async () => {
  await inCopy(async (dir) => {
    await officialPlugin(dir);
    await update(dir);
    const tsv = `${dir}/l10n/ja.tsv`;
    const gone = { key: `demo-tides:${key('Tide gone.')}`, state: 'retired', en: 'Tide gone.', text: '潮が引きました。', where: 'plugins-official/demo-tides/index.js:9', note: UNTIL };
    const core = { key: key('Gone for good'), state: 'retired', en: 'Gone for good', text: 'もうありません', where: 'src/a.mjs:11', note: `{0} = who; ${UNTIL}; Note: as a sign says it` };
    await writeFile(tsv, writeTsv([...readTsv(await readFile(tsv, 'utf8')).map(({ line, ...r }) => r), gone, core]));
    await update(dir);
    const rows = readTsv(await readFile(tsv, 'utf8'));
    const by = new Map(rows.map(({ line, ...r }) => [r.key, r]));
    assert.deepEqual(by.get(gone.key), gone, 'kept as it is: its state, English, text, where and note');
    assert.deepEqual(by.get(core.key), core);
    assert.equal(JSON.parse(await readFile(`${dir}/catalog/l10n/ja/demo-tides.json`, 'utf8')).messages[key('Tide gone.')], '潮が引きました。', "it ships in the plugin's own words");
    assert.equal(JSON.parse(await readFile(`${dir}/l10n/ja.json`, 'utf8'))[core.key], 'もうありません', "and a core row in annai's");
    assert.deepEqual(await update(dir), [], 'a second run has nothing to write');
    const lines = rows.filter((r) => r.state === 'retired').map((r) => r.line);
    assert.equal(lines.length, 2);
    assert.deepEqual((await check(dir, [])).problems.filter((p) => p.file === 'l10n/ja.tsv' && lines.includes(p.line)), [], 'the check accepts it');
  });
});

test('the check fails a retired row with no text, or with no note saying until when, in one plain message', async () => {
  await inCopy(async (dir) => {
    const tsv = `${dir}/l10n/ja.tsv`;
    const retired = (/** @type {string} */ en, /** @type {string} */ text, /** @type {string} */ note) => ({ key: key(en), state: 'retired', en, text, where: 'src/a.mjs:20', note });
    await writeFile(tsv, writeTsv([...readTsv(await readFile(tsv, 'utf8')).map(({ line, ...r }) => r),
      retired('No text', '', UNTIL), retired('No note', 'メモなし', ''), retired('Another note', '別のメモ', '{0} = who; Note: a greeting'), retired('Says nothing after it', '空', 'retired: '),
      retired('Both', '両方', `{0} = who; ${UNTIL}`)]));
    const { problems } = await check(dir, []);
    const at = new Map(readTsv(await readFile(tsv, 'utf8')).map((r) => [r.en, r.line]));
    const of = (/** @type {string} */ en) => problems.filter((p) => p.file === 'l10n/ja.tsv' && p.line === at.get(en)).map((p) => p.message);
    const says = (/** @type {string} */ en) => `ja's retired row for "${en}" needs its text and a note saying until when: "retired: <plugin> <version> says it; delete this row when <version> is out of use"`;
    assert.deepEqual(of('No text'), [says('No text')]);
    assert.deepEqual(of('No note'), [says('No note')]);
    assert.deepEqual(of('Another note'), [says('Another note')], 'a note with no "retired: …" says nothing of until when');
    assert.deepEqual(of('Says nothing after it'), [says('Says nothing after it')]);
    assert.deepEqual(of('Both'), [], 'with its text and its note it passes');
  });
});

test('a retired row whose key some code says again is an ordinary, accepted row again, and is there once', async () => {
  await inCopy(async (dir) => {
    const tsv = `${dir}/l10n/ja.tsv`;
    const k = key('Gone away');
    const text = readTsv(await readFile(tsv, 'utf8')).find((r) => r.key === k)?.text;
    assert.ok(text);
    // No code says "Gone away": a person marks it retired, with a translator's note of their own.
    await writeFile(tsv, writeTsv(readTsv(await readFile(tsv, 'utf8')).map(({ line, ...r }) => (r.key === k ? { ...r, state: 'retired', note: `${UNTIL}; Note: as a sign says it` } : r))));
    await update(dir);
    assert.equal(readTsv(await readFile(tsv, 'utf8')).find((r) => r.key === k)?.state, 'retired', 'kept while no code says it');
    // The code says it again.
    await writeFile(`${dir}/src/a.mjs`, `${await readFile(`${dir}/src/a.mjs`, 'utf8')}export const back = () => t\`Gone away\`;\n`);
    await update(dir);
    const again = readTsv(await readFile(tsv, 'utf8')).filter((r) => r.key === k);
    assert.equal(again.length, 1, 'once');
    assert.deepEqual([again[0].state, again[0].text, again[0].where, again[0].note], ['ok', text, 'src/a.mjs:11', 'Note: as a sign says it'], 'accepted, its text kept, written where the code says it, and its "retired: …" gone');
    assert.deepEqual(await update(dir), [], 'a second run has nothing to write');
  });
});

test("npm run strings names each official plugin's row it drops (its key, English and languages) and what to do if a released version still says it; not annai's own rows, a retired row, or a row with no text", async () => {
  await inCopy(async (dir) => {
    await writeFile(`${dir}/l10n/languages.json`, JSON.stringify([{ tag: 'ja', status: 'shipped' }, { tag: 'zh-Hans', status: 'experimental' }]));
    await writeFile(`${dir}/l10n/zh-Hans.tsv`, await readFile(`${dir}/l10n/ja.tsv`, 'utf8'));
    await officialPlugin(dir);
    await update(dir);
    const high = `demo-tides:${key('High tide.')}`;
    const station = `demo-tides:${key('No station.')}`;
    const open = `demo-tides:${key('Open', 'verb')}`;
    // The plugin's rows are read and accepted, but "Open" (new: no text), and "No station." is marked retired, as the docs say.
    for (const tag of ['ja', 'zh-Hans']) {
      const tsv = `${dir}/l10n/${tag}.tsv`;
      await writeFile(tsv, writeTsv(readTsv(await readFile(tsv, 'utf8')).map(({ line, ...r }) => (!r.key.startsWith('demo-tides:') || r.key === open ? r : { ...r, state: r.key === station ? 'retired' : 'ok', text: `訳:${r.en}`, note: r.key === station ? UNTIL : r.note }))));
    }
    // Its next version says three messages no more (and the fixture's "Gone away", annai's own, is no code's either).
    await writeFile(`${dir}/plugins-official/demo-tides/index.js`, "export function activate(annai) {\n  const { l10n } = annai;\n  return [l10n.t`Low tide at ${'4:12'}.`, l10n.plural(2, '# tide', '# tides')];\n}\n");
    /** @type {string[]} */
    const lines = [];
    await update(dir, (line) => lines.push(line));
    assert.deepEqual(lines, [
      `dropped the row ${high} "High tide." (ja, zh-Hans)`,
      'if a released version of that plugin still says one of these, take its row back from git (git diff l10n/) and set its state to retired (docs/translating.md)',
    ]);
    const ja = readTsv(await readFile(`${dir}/l10n/ja.tsv`, 'utf8'));
    assert.ok(!ja.some((r) => r.key === high || r.key === open), 'the two rows are gone');
    assert.equal(ja.find((r) => r.key === station)?.state, 'retired', 'the retired row stays');
    /** @type {string[]} */
    const again = [];
    await update(dir, (line) => again.push(line));
    assert.deepEqual(again, [], 'a row already dropped is not named again');
  });
});

test("the check's message for an official plugin's row with text that no code says any more names the step (set its row to retired first, if a released version still says it); annai's own row's message is as it was", async () => {
  await inCopy(async (dir) => {
    await officialPlugin(dir);
    await update(dir);
    // "High tide." was translated and accepted, and an accepted row of annai's own that no code says (update has dropped the fixture's) is there too;
    // then the plugin's next version is without "High tide.".
    const tsv = `${dir}/l10n/ja.tsv`;
    const high = `demo-tides:${key('High tide.')}`;
    await writeFile(tsv, writeTsv([...readTsv(await readFile(tsv, 'utf8')).map(({ line, ...r }) => (r.key === high ? { ...r, state: 'ok', text: '満潮です。' } : r)), { key: key('Gone for good'), state: 'ok', en: 'Gone for good', text: 'もうありません', where: 'src/a.mjs:11', note: '' }]));
    await writeFile(`${dir}/plugins-official/demo-tides/index.js`, "export function activate(annai) {\n  const { l10n } = annai;\n  return [l10n.t`Low tide at ${'4:12'}.`, annai.l10n.both`No station.`, l10n.plural(2, '# tide', '# tides'), l10n.tc('verb')`Open`];\n}\n");
    const { problems } = await check(dir, []);
    const rows = readTsv(await readFile(tsv, 'utf8'));
    const said = (/** @type {string} */ en) => problems.filter((p) => p.file === 'l10n/ja.tsv' && p.line === rows.find((r) => r.en === en)?.line).map((p) => p.message);
    assert.deepEqual(said('High tide.'), ['"High tide." is no longer in the code: if a released version still says it, set its row to retired first (docs/translating.md), then run npm run strings']);
    assert.deepEqual(said('Gone for good'), ['"Gone for good" is no longer in the code: run npm run strings']);
  });
});

/** The plugin's two keywords translated and accepted, as after a translator's pass; then its next version lists "tides" alone. @param {string} dir */
async function keywordLeftOut(dir) {
  await officialPlugin(dir);
  await update(dir);
  const tsv = `${dir}/l10n/ja.tsv`;
  await writeFile(tsv, writeTsv(readTsv(await readFile(tsv, 'utf8')).map(({ line, ...r }) => (r.key.startsWith('demo-tides:') ? { ...r, state: 'ok', text: `訳:${r.en}` } : r))));
  const manifest = `${dir}/plugins-official/demo-tides/annai-plugin.json`;
  await writeFile(manifest, JSON.stringify({ ...JSON.parse(await readFile(manifest, 'utf8')), keywords: ['tides'] }, null, 2));
  return { tsv, sea: 'demo-tides:@keywords.1' };
}

test("a keyword's row that a shorter list leaves out is no row to retire (keywords are a union across versions): the run names nothing and drops it", async () => {
  await inCopy(async (dir) => {
    const { tsv, sea } = await keywordLeftOut(dir);
    /** @type {string[]} */
    const lines = [];
    await update(dir, (line) => lines.push(line));
    assert.deepEqual(lines, [], 'no keyword row is named');
    assert.ok(!readTsv(await readFile(tsv, 'utf8')).some((r) => r.key === sea), 'and the row is gone');
  });
});

test("the check's message for a keyword's row that a shorter list leaves out is the plain one: run npm run strings", async () => {
  await inCopy(async (dir) => {
    const { tsv, sea } = await keywordLeftOut(dir);
    const { problems } = await check(dir, []);
    const rows = readTsv(await readFile(tsv, 'utf8'));
    assert.deepEqual(problems.filter((p) => p.file === 'l10n/ja.tsv' && p.line === rows.find((r) => r.key === sea)?.line).map((p) => p.message), ['"sea" is no longer in the code: run npm run strings']);
  });
});

test("a plugin's row that was never given text is no row to retire (nothing shipped it): the check's message for it, once no code says it, is the plain one, and following it leaves nothing for the check", async () => {
  await inCopy(async (dir) => {
    await officialPlugin(dir);
    await update(dir);
    // Every row of the plugin is `new`; its next version is without "High tide.".
    await writeFile(`${dir}/plugins-official/demo-tides/index.js`, "export function activate(annai) {\n  const { l10n } = annai;\n  return [l10n.t`Low tide at ${'4:12'}.`, annai.l10n.both`No station.`, l10n.plural(2, '# tide', '# tides'), l10n.tc('verb')`Open`];\n}\n");
    const high = `demo-tides:${key('High tide.')}`;
    const tsv = `${dir}/l10n/ja.tsv`;
    const rows = readTsv(await readFile(tsv, 'utf8'));
    const { problems } = await check(dir, []);
    assert.deepEqual(problems.filter((p) => p.file === 'l10n/ja.tsv' && p.line === rows.find((r) => r.key === high)?.line).map((p) => p.message), ['"High tide." is no longer in the code: run npm run strings']);
    /** @type {string[]} */
    const lines = [];
    await update(dir, (line) => lines.push(line));
    assert.deepEqual(lines, [], 'a row never translated is not named');
    assert.ok(!readTsv(await readFile(tsv, 'utf8')).some((r) => r.key === high), 'the row is gone');
    assert.deepEqual((await check(dir, [])).problems.filter((p) => p.message.includes('"High tide."')), [], 'and the check has nothing more to say of it');
  });
});

#!/usr/bin/env node
// annai's words, found, gathered and checked (localization design, section 1). The English is written in the code, marked
// t`…`, tc(context)`…` or plural(n, one, other); this reads those marks with TypeScript's parser (no type checking), and keeps
// one translator's file per language, l10n/<tag>.tsv, from which it writes what ships, l10n/<tag>.json. Official plugins' words are
// in the same files (localization design, section 8): their manifests' translatable fields, and their code's l10n.t, l10n.tc,
// l10n.plural and l10n.both, in rows keyed "<id>:…", from which it writes each plugin's words in each language beside annai's
// catalog, catalog/l10n/<tag>/<id>.json, which a phone fetches for its screens' language (plugin-l10n-fetch).
//   node scripts/strings.mjs                    updates the TSVs, the JSON files (the official plugins' too: run npm run catalog
//                                               after), src/core/l10n-list.js and sw.js's LANGS; names each official plugin's row it drops that a released version may still say (with text, not a keyword's)
//   node scripts/strings.mjs --check            exits 1 on any missing, stale or wrong word (a draft carried over from changed English
//                                               too, until it is rewritten), any collision, any stale file, and any bare English
//                                               where a screen surely shows it (npm run check)
//   node scripts/strings.mjs --check --glossary-all   the same, warning about the glossary on accepted rows too (after a glossary change)
//   node scripts/strings.mjs --find [paths]     lists the literals that read as words and are not marked
//   node scripts/strings.mjs --review <tag>     a language's drafts as a Markdown table, with their notes (English was: …)
import ts from 'typescript';
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { key, holes } from '../src/core/l10n.js';
import { TRANSLATED } from '../src/core/packages.js';

/**
 * Where the check refuses bare English: files, or folders ending in "/". Since localization L5h it is all of src/, core included with no
 * file left out: every user-facing literal goes through t, and a model's or a developer's is marked /* en *\/, so --find over src/
 * lists nothing and the check fails on new bare English in a shown place anywhere.
 */
export const EXTRACTED = ['src/'];
/** Where messages are read from: every t, tc and plural under these folders. */
const SCAN = ['src'];
/** annai's official plugins: each folder's words are its own rows. */
const PLUGINS = 'plugins-official';
/** The runtime itself and the pseudo-locale mention t and plural without being messages. */
const SKIP = new Set(['src/core/l10n.js', 'src/core/l10n-pseudo.js', 'src/core/l10n-list.js']);
const HEADER = 'key\tstate\ten\ttext\twhere\tnote';
/** Properties whose value a screen shows as it is, and calls whose first argument it does (the design's "certain places"). */
const SHOWN_PROPS = new Set(['text', 'title', 'aria-label', 'placeholder', 'label', 'alt', 'body']);
/** Properties that hold a code, not words: a class, an id, a type, a link. */
const CODE_PROPS = new Set(['class', 'id', 'name', 'type', 'role', 'href', 'src', 'rel', 'for', 'method', 'inputmode', 'autocomplete', 'pattern', 'accept', 'target', 'lang', 'dir', 'kind', 'mode', 'value', 'preserveAspectRatio', 'viewBox', 'points', 'd', 'transform']);
/** The calls that show words, and which of their arguments (dom.js's labelled controls too); `pairs`: the second is [value, label][]. */
const SHOWN_CALLS = new Map([
  ['field', [0]], ['checkbox', [0]], ['toast', [0]], ['card', [0]], ['twoStep', [0, 1]], ['jsonField', [0]], ['savedField', [0]], ['savedCheck', [0]],
  ['radios', [0]], ['savedRadios', [0]],
]);
const PAIRS = new Set(['radios', 'savedRadios']);

/**
 * @typedef {{ key: string, kind: 't' | 'plural', context: string, source: string, forms?: { one: string, other: string }, file: string, line: number, values: string[] }} Message
 * @typedef {{ key: string, state: string, en: string, text: string, where: string, note: string, line: number }} Row
 * @typedef {{ file: string, line: number, message: string }} Problem
 */

// ---- reading the code ----

/** @param {string} file @param {string} text */
const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
/** @param {ts.SourceFile} sf @param {ts.Node} node */
const lineOf = (sf, node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
/** @param {ts.Node} n @returns {n is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral} */
const isText = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);

/** The module a specifier names, when it is where t, tc and plural come from. @param {ts.Expression | undefined} spec */
const wordsModule = (spec) => !!spec && ts.isStringLiteral(spec) && /\/(l10n|dom)\.js$/.test(spec.text);

/**
 * How a file gets t, tc and plural: by name (`import { t as tr }`) or through a namespace (`import * as L`), and the import shapes of
 * the words it can't follow: a default import, and a re-export (dom.js alone re-exports them, for the screens).
 * @param {ts.SourceFile} sf @param {string} file
 */
function importedNames(sf, file) {
  /** @type {Map<string, string>} */
  const names = new Map();
  /** @type {Set<string>} */
  const spaces = new Set();
  /** @type {{ node: ts.Node, message: string }[]} */
  const refused = [];
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && wordsModule(st.moduleSpecifier)) {
      const clause = st.importClause;
      const named = clause?.namedBindings;
      if (clause?.name) refused.push({ node: st, message: "a default import of the words: annai can't follow it, import { t, tc, plural } by name" });
      if (named && ts.isNamedImports(named)) for (const e of named.elements) names.set(e.name.text, (e.propertyName ?? e.name).text);
      else if (named && ts.isNamespaceImport(named)) spaces.add(named.name.text);
    } else if (ts.isExportDeclaration(st) && wordsModule(st.moduleSpecifier) && file !== 'src/ui/dom.js') {
      refused.push({ node: st, message: "a re-export of the words outside src/ui/dom.js: annai can't follow it, import them where they are used" });
    }
  }
  return { names, spaces, refused };
}
/** Which of t, tc and plural an expression names: an imported name, or a member of a namespace import. @param {ReturnType<typeof importedNames>} imports @param {ts.Node} n */
function markerOf(imports, n) {
  if (ts.isIdentifier(n)) return imports.names.get(n.text) ?? null;
  if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && imports.spaces.has(n.expression.text) && ['t', 'tc', 'plural', 'asUser'].includes(n.name.text)) return n.name.text;
  return null;
}

/**
 * In an official plugin, which of annai.l10n's t, tc, plural and both an expression names: l10n.t or annai.l10n.t, or the name
 * itself, as a plugin takes them out (const { t } = annai.l10n): in a plugin these four names are annai.l10n's alone. both is t's
 * message, its English kept beside its words. @param {ts.Node} n
 */
function pluginMarker(n) {
  const on = ts.isPropertyAccessExpression(n) ? n.expression : null;
  const name = ts.isIdentifier(n) ? n.text : on && ((ts.isIdentifier(on) && on.text === 'l10n') || (ts.isPropertyAccessExpression(on) && on.name.text === 'l10n')) ? /** @type {ts.PropertyAccessExpression} */ (n).name.text : '';
  return ['t', 'tc', 'plural', 'both'].includes(name) ? (name === 'both' ? 't' : name) : null;
}

/**
 * The messages a file marks, and what the script can't read. plugin: an official plugin's file, whose words are annai.l10n's.
 * @param {string} file the path shown @param {string} text @param {boolean} [plugin]
 * @returns {{ messages: Message[], errors: Problem[] }}
 */
export function readMessages(file, text, plugin = false) {
  const sf = parse(file, text);
  const imports = importedNames(sf, file);
  /** @type {Message[]} */
  const messages = [];
  /** @type {Problem[]} */
  const errors = [];
  const bad = (/** @type {ts.Node} */ n, /** @type {string} */ message) => errors.push({ file, line: lineOf(sf, n), message });
  const is = (/** @type {ts.Node} */ n, /** @type {string} */ what) => (plugin ? pluginMarker(n) : markerOf(imports, n)) === what;
  if (!plugin) for (const r of imports.refused) bad(r.node, r.message);
  /** @param {ts.TemplateLiteral} tpl */
  const sourceOf = (tpl) => (ts.isNoSubstitutionTemplateLiteral(tpl) ? tpl.text : tpl.templateSpans.reduce((s, sp, i) => `${s}{${i}}${sp.literal.text}`, tpl.head.text));
  const visit = (/** @type {ts.Node} */ n) => {
    if (ts.isTaggedTemplateExpression(n)) {
      let context = '';
      let marked = false;
      // asUser(speaks)`…` is t's message, sent as the user's words: no context.
      if (is(n.tag, 't') || (ts.isCallExpression(n.tag) && is(n.tag.expression, 'asUser'))) marked = true;
      else if (ts.isCallExpression(n.tag) && is(n.tag.expression, 'tc')) {
        marked = true;
        const c = n.tag.arguments[0];
        if (c && isText(c)) context = c.text;
        else bad(n, 'tc needs its context as a plain string');
      }
      if (marked) {
        const values = ts.isTemplateExpression(n.template) ? n.template.templateSpans.map((s) => s.expression.getText(sf)) : [];
        const source = sourceOf(n.template);
        messages.push({ key: key(source, context), kind: 't', context, source, file, line: lineOf(sf, n), values });
      }
    } else if (ts.isCallExpression(n)) {
      if (is(n.expression, 't') || is(n.expression, 'tc') && !ts.isTaggedTemplateExpression(n.parent)) bad(n, `${n.expression.getText(sf)} is used as a function: write it as a tag, t\`…\``);
      else if (is(n.expression, 'plural')) {
        const [, one, other, ...rest] = n.arguments;
        if (!one || !other || !isText(one) || !isText(other)) bad(n, 'plural needs its two forms as plain strings');
        else messages.push({ key: key(`${one.text}\0${other.text}`), kind: 'plural', context: '', source: `${one.text}\0${other.text}`, forms: { one: one.text, other: other.text }, file, line: lineOf(sf, n), values: [n.arguments[0].getText(sf), ...rest.map((v) => v.getText(sf))] });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { messages, errors };
}

/** Every .js file under a folder, as paths from the root, sorted; not a vendor folder's. @param {string} root @param {string} dir @returns {Promise<string[]>} */
async function jsFiles(root, dir) {
  if (!existsSync(`${root}/${dir}`)) return [];
  const out = [];
  for (const e of await readdir(`${root}/${dir}`, { withFileTypes: true })) {
    // A vendor folder holds a third party's code (the PDF pages plugin's PDF.js): none of annai's words are in it.
    if (e.isDirectory()) out.push(...(e.name === 'vendor' ? [] : await jsFiles(root, `${dir}/${e.name}`)));
    else if (/\.m?js$/.test(e.name)) out.push(`${dir}/${e.name}`);
  }
  return out.sort();
}

/** The official plugins, by id: each speaks every language annai has. @param {string} root @returns {Promise<string[]>} */
async function pluginIds(root) {
  if (!existsSync(`${root}/${PLUGINS}`)) return [];
  return (await readdir(`${root}/${PLUGINS}`, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
}

/** Where an official plugin's words in a language ship: beside annai's catalog, fetched only by a phone in that language. @param {string} tag @param {string} id */
export const pluginWordsPath = (tag, id) => `catalog/l10n/${tag}/${id}.json`;

/**
 * An official plugin's messages, keyed "<id>:…": its manifest's translatable fields ("<id>:@description", a keyword
 * "<id>:@keywords.0"; its name too, which annai translates for its own plugins, decision 10), and its code's annai.l10n words.
 * @param {string} root @param {string} id @returns {Promise<{ messages: Message[], errors: Problem[] }>}
 */
export async function pluginMessages(root, id) {
  const file = `${PLUGINS}/${id}/annai-plugin.json`;
  const text = await readFile(`${root}/${file}`, 'utf8');
  const manifest = JSON.parse(text);
  /** @type {Message[]} */
  const messages = [];
  /** @param {string} path @param {string} source */
  const add = (path, source) => {
    const at = text.indexOf(JSON.stringify(source));
    messages.push({ key: `${id}:@${path}`, kind: 't', context: '', source, file, line: at < 0 ? 1 : text.slice(0, at).split('\n').length, values: [] });
  };
  /** Each path a pattern names in the manifest ("*": every key or index). @param {any} o @param {string[]} parts @param {string} at */
  const walk = (o, parts, at) => {
    if (!parts.length) return typeof o === 'string' && o ? add(at, o) : Array.isArray(o) && at === 'keywords' ? o.forEach((k, i) => add(`keywords.${i}`, String(k))) : undefined;
    if (!o || typeof o !== 'object') return;
    const [p, ...rest] = parts;
    for (const k of p === '*' ? Object.keys(o) : [p]) walk(o[k], rest, at ? `${at}.${k}` : k);
  };
  for (const [pattern] of [['name', 80], ...TRANSLATED]) walk(manifest, String(pattern).split('.'), '');
  /** @type {Problem[]} */
  const errors = [];
  for (const f of await jsFiles(root, `${PLUGINS}/${id}`)) {
    const read = readMessages(f, await readFile(`${root}/${f}`, 'utf8'), true);
    errors.push(...read.errors);
    messages.push(...read.messages.map((m) => ({ ...m, key: `${id}:${m.key}` })));
  }
  return { messages, errors };
}

/**
 * What a plugin's words in a language hold (pluginWordsPath), made from its rows: its manifest's fields, by path, and its messages.
 * @param {Omit<Row, 'line'>[]} rows @param {string} id
 */
export function pluginJson(rows, id) {
  /** @type {Record<string, any>} */
  const manifest = {};
  /** @type {Record<string, any>} */
  const messages = {};
  /** @type {string[]} */
  const keywords = [];
  for (const r of [...rows].sort((a, b) => (a.key < b.key ? -1 : 1))) {
    if (r.state === 'new' || !r.text || !r.key.startsWith(`${id}:`)) continue;
    const k = r.key.slice(id.length + 1);
    if (k.startsWith('@keywords.')) keywords[Number(k.slice(10))] = r.text;
    else if (k.startsWith('@')) manifest[k.slice(1)] = r.text;
    else {
      const [m, c] = k.split('#');
      if (c) (messages[m] ??= {})[c] = r.text;
      else messages[m] = r.text;
    }
  }
  if (keywords.length) manifest.keywords = [...new Set(keywords.filter(Boolean))];
  return `${JSON.stringify({ manifest, messages }, null, 2)}\n`;
}

/**
 * Every message under the scanned folders, in the order of their first use, and the problems in reading them.
 * @param {string} root
 * @returns {Promise<{ messages: Map<string, Message>, problems: Problem[] }>}
 */
export async function extract(root) {
  /** @type {Map<string, Message>} */
  const messages = new Map();
  /** @type {Problem[]} */
  const problems = [];
  /** @param {{ messages: Message[], errors: Problem[] }} read */
  const take = (read) => {
    problems.push(...read.errors);
    for (const m of read.messages) {
      const had = messages.get(m.key);
      if (!had) messages.set(m.key, m);
      else if (had.source !== m.source || had.context !== m.context) {
        problems.push({ file: m.file, line: m.line, message: `the key ${m.key} is also ${had.file}:${had.line}'s (a different message): change one's words` });
      }
    }
  };
  for (const dir of SCAN) {
    for (const file of await jsFiles(root, dir)) if (!SKIP.has(file)) take(readMessages(file, await readFile(`${root}/${file}`, 'utf8')));
  }
  for (const id of await pluginIds(root)) take(await pluginMessages(root, id));
  return { messages, problems };
}

/** The plural categories a language has. @param {string} tag */
export const categories = (tag) => new Intl.PluralRules(tag).resolvedOptions().pluralCategories;

// ---- the translator's file ----

/** @param {string} s */
const escape = (s) => s.replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n');
/** @param {string} s */
const unescape = (s) => s.replace(/\\(\\|t|n)/g, (m, c) => (c === 't' ? '\t' : c === 'n' ? '\n' : '\\'));

/** @param {string} text @returns {Row[]} */
export function readTsv(text) {
  /** @type {Row[]} */
  const rows = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\r$/, '');
    if (i === 0 || !line.trim()) return;
    const [k = '', state = '', en = '', body = '', where = '', note = ''] = line.split('\t').map(unescape);
    rows.push({ key: k, state, en, text: body, where, note, line: i + 1 });
  });
  return rows;
}
/** @param {Omit<Row, 'line'>[]} rows */
export const writeTsv = (rows) => `${[HEADER, ...rows.map((r) => [r.key, r.state, r.en, r.text, r.where, r.note].map(escape).join('\t'))].join('\n')}\n`;

/** The rows a language needs for a message. @param {Message} m @param {string} tag @returns {{ key: string, en: string, note: string }[]} */
function wanted(m, tag) {
  const where = m.values.map((v, i) => (m.kind === 'plural' ? (i ? `{${i - 1}} = ${v}` : `# = ${v}`) : `{${i}} = ${v}`));
  if (m.kind === 't') return [{ key: m.key, en: m.source, note: [m.context && `context: ${m.context}`, ...where].filter(Boolean).join('; ') }];
  const forms = /** @type {{ one: string, other: string }} */ (m.forms);
  const note = ['plural', ...where, `English: "${forms.one}" (one), "${forms.other}" (other)`].join('; ');
  return categories(tag).map((c) => ({ key: `${m.key}#${c}`, en: c === 'one' ? forms.one : forms.other, note }));
}

/** @param {string} a @param {string} b */
function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}
/** Whether one English is a small edit of another, or the same words reordered. @param {string} a @param {string} b */
function close(a, b) {
  const words = (/** @type {string} */ s) => s.split(/\s+/).sort().join(' ');
  const d = distance(a, b);
  return words(a) === words(b) || (d <= Math.floor(Math.max(a.length, b.length) * 0.4) && d < Math.min(a.length, b.length));
}
const fileOf = (/** @type {string} */ where) => where.replace(/:\d+$/, '');
const catOf = (/** @type {string} */ k) => (k.includes('#') ? k.slice(k.indexOf('#')) : '');
const WAS = 'English was: ';
/** A translator's own words on a row, after the script's (why a draft says what it says): kept when the script writes the row again. */
const NOTE = 'Note: ';
/** A row's note in its parts: what the English was (a carried draft), and the translator's note, each with its mark. @param {string} note */
function noteParts(note) {
  const n = note.search(new RegExp(`(?:^|; )${NOTE}`));
  const mine = n < 0 ? '' : note.slice(n).replace(/^; /, '');
  const rest = n < 0 ? note : note.slice(0, n);
  const w = rest.indexOf(WAS);
  return { was: w < 0 ? '' : rest.slice(w), mine };
}
/**
 * A `retired` row is one no code says any more that a released version still does (docs/translating.md: one file serves every version):
 * a person marks it, and its note says until when, after this mark ("retired: provider-x 2.2.3 says it; delete this row when 2.2.3 is out
 * of use"). The script keeps it as it is, it ships as an accepted row does, and a person deletes it: the script compares no versions.
 */
const RETIRED = /(?:^|; )retired: \S/;

/**
 * A language's rows after the code changed: a row for every message, new ones `new`, rows of vanished messages gone, or, when the
 * English changed by a little in the same file, carried over as a `draft` that says what the English was. A code message's key is made
 * from its English, so changed English is a new key (the pairing below); a manifest field's key is its path and stays, so its row's
 * English is compared with the manifest's, and the same rule is applied to it: a small edit carries the text as a draft, a rewrite is `new`
 * (the translator's note goes with the old text). A carried draft fails the check until it is rewritten (check). A `retired` row (RETIRED)
 * no code says is kept as it is, and its text may be copied as a draft to a close new message in the same file, the row itself staying;
 * once code says its key again with the same English it is an `ok` row (with changed English, a draft or a new row, as any row's), its
 * note the script's part and the translator's (its "retired: …" goes).
 * @param {Row[]} old @param {Map<string, Message>} messages @param {string} tag @returns {Omit<Row, 'line'>[]}
 */
export function updateRows(old, messages, tag) {
  const had = new Map(old.map((r) => [r.key, r]));
  /** @type {Omit<Row, 'line'>[]} */
  const rows = [];
  for (const m of messages.values()) {
    for (const w of wanted(m, tag)) {
      const r = had.get(w.key);
      const { was, mine } = noteParts(r?.note ?? '');
      let state = r?.state === 'retired' ? 'ok' : (r?.state ?? 'new');
      let text = r?.text ?? '';
      let past = state === 'draft' ? was : '';
      let own = mine;
      // A rewrite starts a row of its own, as a code message's does: the translator's note was about the old text.
      if (r && state !== 'new' && r.en !== w.en) [state, text, past, own] = close(r.en, w.en) ? ['draft', r.text, `${WAS}${r.en}`, mine] : ['new', '', '', ''];
      rows.push({ key: w.key, state, en: w.en, text, where: `${m.file}:${m.line}`, note: [w.note, past, own].filter(Boolean).join('; ') });
    }
  }
  const now = new Set(rows.map((r) => r.key));
  const orphans = old.filter((r) => !now.has(r.key) && r.state !== 'new' && r.text);
  for (const r of rows) {
    if (r.state !== 'new' || had.has(r.key)) continue;
    const i = orphans.findIndex((o) => fileOf(o.where) === fileOf(r.where) && catOf(o.key) === catOf(r.key) && close(o.en, r.en));
    if (i < 0) continue;
    const [o] = orphans.splice(i, 1);
    r.state = 'draft';
    r.text = o.text;
    r.note = [r.note, `${WAS}${o.en}`, noteParts(o.note).mine].filter(Boolean).join('; ');
  }
  rows.push(...old.filter((r) => r.state === 'retired' && !now.has(r.key)).map(({ line, ...r }) => r));
  const at = (/** @type {{ where: string }} */ r) => /** @type {[string, number]} */ ([fileOf(r.where), Number(r.where.split(':').pop())]);
  return rows.sort((a, b) => {
    const [fa, la] = at(a);
    const [fb, lb] = at(b);
    return fa < fb ? -1 : fa > fb ? 1 : la - lb || (a.key < b.key ? -1 : 1);
  });
}

/**
 * Whether a row is one a released version of an official plugin may still say, so one a person may need to retire when no code says it
 * any more: a plugin's row ("<id>:…"), not a keyword's (keywords are a union across versions, src/core/packages.js, so a retired one would
 * stay searchable in newer versions), and one given text (a `new` row, or one with no text, was never shipped). The run's report
 * (droppedPluginRows) and --check's advice to retire use this one rule.
 * @param {{ key: string, state: string, text: string }} r
 */
const mayBeReleased = (r) => r.key.includes(':') && !r.key.includes(':@keywords.') && r.state !== 'new' && Boolean(r.text);

/**
 * The rows an update leaves out that a released version of an official plugin may still say (mayBeReleased) and that are not `retired`
 * (that one is kept). The one file per language serves every version of the plugin (docs/translating.md), so the run names them.
 * annai's own rows are not named: each build's words are part of its identity (stamp.mjs hashes l10n/<tag>.json into it) and an older
 * annai reads its own words file, but for one narrow window: a language picked online between a release and the restart gets the newest
 * file (sw.js cacheWords; a version caches only its chosen language at install) (docs/limitations.md, "A language picked between a release
 * and the restart can show the new release's reworded words in English"). A retired row could close it, but no until-when can be given
 * for an annai build, and every reworded message drops its row, so the line would come on each run that rewords one.
 * @param {Row[]} old @param {Omit<Row, 'line'>[]} rows
 */
export function droppedPluginRows(old, rows) {
  const now = new Set(rows.map((r) => r.key));
  return old.filter((r) => mayBeReleased(r) && !now.has(r.key));
}

/**
 * What ships for a language: { key: text } and, for plurals, { key: { category: text } }; and the screens' names Shiori is told, under
 * "@glossary", a key no message's can be (keys are base 36). Official plugins' rows ("<id>:…") ship in their own files (pluginJson). @param {Omit<Row, 'line'>[]} rows @param {string} [names] glossaryNames'
 */
export function shippedJson(rows, names = '') {
  /** @type {Record<string, any>} */
  const out = {};
  for (const r of [...rows].sort((a, b) => (a.key < b.key ? -1 : 1))) {
    if (r.state === 'new' || !r.text || r.key.includes(':')) continue;
    const [k, c] = r.key.split('#');
    if (c) (out[k] ??= {})[c] = r.text;
    else out[k] = r.text;
  }
  if (names) out['@glossary'] = names;
  return `${JSON.stringify(out)}\n`;
}

/** @typedef {{ tag: string, status: 'shipped' | 'experimental' }} Language */
/** @param {string} root @returns {Promise<Language[]>} */
async function languages(root) {
  const f = `${root}/l10n/languages.json`;
  return existsSync(f) ? JSON.parse(await readFile(f, 'utf8')) : [];
}
/** What src/core/l10n-list.js says. @param {Language[]} list */
export const listFile = (list) => {
  return `// Written by scripts/strings.mjs from l10n/languages.json. Do not edit.\nexport const SHIPPED = Object.freeze(${quoted(['en', ...list.filter((l) => l.status === 'shipped').map((l) => l.tag)])});\n/** @type {readonly string[]} */\nexport const EXPERIMENTAL = Object.freeze(${quoted(list.filter((l) => l.status === 'experimental').map((l) => l.tag))});\n`;
};
/** The lines of sw.js that name the languages with a catalog (all listed), and those a phone is matched against (the shipped ones). */
const LANGS_LINE = /^const LANGS = \[[^\]]*\];$/m;
const SHIPPED_LANGS_LINE = /^const SHIPPED_LANGS = \[[^\]]*\];$/m;
const quoted = (/** @type {string[]} */ tags) => JSON.stringify(tags).replace(/"/g, "'").replace(/,/g, ', ');
/** sw.js with those lines made from the list, or null when it lacks one. @param {string} sw @param {Language[]} list */
export const swWithLangs = (sw, list) => (LANGS_LINE.test(sw) && SHIPPED_LANGS_LINE.test(sw)
  ? sw.replace(LANGS_LINE, `const LANGS = ${quoted(list.map((l) => l.tag))};`).replace(SHIPPED_LANGS_LINE, `const SHIPPED_LANGS = ${quoted(list.filter((l) => l.status === 'shipped').map((l) => l.tag))};`)
  : null);

/** The tags that have a translator's file. @param {string} root */
async function tsvTags(root) {
  return existsSync(`${root}/l10n`) ? (await readdir(`${root}/l10n`)).filter((f) => f.endsWith('.tsv') && f !== 'glossary.tsv').map((f) => f.slice(0, -4)).sort() : [];
}

/**
 * The default run: writes every language's TSV and JSON, the list, and the languages sw.js caches, and says each official plugin's row it
 * drops (droppedPluginRows) to report, a line at a time, with what to do if a released version still says it.
 * @param {string} root @param {(line: string) => void} [report] @returns {Promise<string[]>} the files written
 */
export async function update(root, report = () => {}) {
  const { messages, problems } = await extract(root);
  if (problems.length) throw new Error(problems.map((p) => `${p.file}:${p.line}: ${p.message}`).join('\n'));
  const list = await languages(root);
  const tags = [...new Set([...list.map((l) => l.tag), ...(await tsvTags(root))])].sort();
  const glossary = await glossaryOf(root);
  /** @type {string[]} */
  const written = [];
  const put = async (/** @type {string} */ path, /** @type {string} */ text) => {
    if (!existsSync(`${root}/${path}`) || (await readFile(`${root}/${path}`, 'utf8')) !== text) {
      await mkdir(dirname(`${root}/${path}`), { recursive: true });
      await writeFile(`${root}/${path}`, text);
      written.push(path);
    }
  };
  /** @type {Map<string, { en: string, tags: string[] }>} */
  const dropped = new Map();
  for (const tag of tags) {
    const file = `l10n/${tag}.tsv`;
    const old = existsSync(`${root}/${file}`) ? readTsv(await readFile(`${root}/${file}`, 'utf8')) : [];
    const rows = updateRows(old, messages, tag);
    for (const r of droppedPluginRows(old, rows)) dropped.set(r.key, { en: r.en, tags: [...(dropped.get(r.key)?.tags ?? []), tag] });
    await put(file, writeTsv(rows));
    await put(`l10n/${tag}.json`, shippedJson(rows, glossaryNames(glossary, tag)));
    if (list.some((l) => l.tag === tag)) for (const id of await pluginIds(root)) await put(pluginWordsPath(tag, id), pluginJson(rows, id));
  }
  await put('src/core/l10n-list.js', listFile(list));
  if (existsSync(`${root}/sw.js`)) {
    const made = swWithLangs(await readFile(`${root}/sw.js`, 'utf8'), list);
    if (made !== null) await put('sw.js', made);
  }
  for (const [k, d] of dropped) report(`dropped the row ${k} "${d.en}" (${d.tags.join(', ')})`);
  if (dropped.size) report('if a released version of that plugin still says one of these, take its row back from git (git diff l10n/) and set its state to retired (docs/translating.md)');
  return written;
}

// ---- the glossary ----

/** @typedef {{ en: string, kind: string, terms: Record<string, string>, where: string, note: string }} Term */
/**
 * l10n/glossary.tsv: the names of annai's screens and things, per language (columns en, kind, then a column per language, where, note).
 * `never` rows are kept as written in every language, so a language's cell may be empty there. @param {string} text @returns {Term[]}
 */
export function readGlossary(text) {
  const [head = '', ...lines] = text.split('\n');
  const names = head.replace(/\r$/, '').split('\t');
  /** @type {Term[]} */
  const out = [];
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim()) continue;
    const cells = line.split('\t').map(unescape);
    /** @type {Record<string, string>} */
    const by = {};
    names.forEach((n, i) => { by[n] = (cells[i] ?? '').trim(); });
    if (!by.en) continue;
    const { en, kind = '', where = '', note = '', ...terms } = by;
    out.push({ en, kind, terms, where, note });
  }
  return out;
}
/** The glossary, or none. @param {string} root */
const glossaryOf = async (root) => (existsSync(`${root}/l10n/glossary.tsv`) ? readGlossary(await readFile(`${root}/l10n/glossary.tsv`, 'utf8')) : []);

/**
 * The glossary's names Shiori is told when the screens aren't English: those she would say to a traveller finding their way in annai,
 * not the developer's screens (Trace, Diagnostics, Simulate a trip…). The design allows the line about 100 to 300 tokens (decision 7):
 * with 31 it was 241 cl100k tokens in Japanese, 199 in Simplified and 231 in Traditional Chinese (measured 2026-11-14, with the Koe lists'
 * current names and Summarize now for the menu that was Tidy up); 30 since Now left with its screen (timeline stage 8, 2026-11-16: a few tokens
 * fewer, not measured). A name added or taken out costs every user one cold cache.
 */
const TOLD = new Set(['Add', 'Backup', 'Booking', 'Conversation', 'Files', 'Languages', 'Models', 'Notifications', 'Photos', 'Itinerary', 'Plugins',
  'Recap', 'Replay', 'Settings', 'Tools', 'Trips', 'Updates', 'Voice', 'Archive', 'Check this', 'Main', 'Offline pack', 'Speech in', 'Speech out',
  'Spend per day', 'Start fresh', 'Summarize now', 'Koe · Chat', 'Koe · Live', 'Voice on']);
/** The names Shiori is told in a language (localization decision 7): "Settings (設定), Models (モデル), …", in the glossary's order. @param {Term[]} glossary @param {string} tag */
export const glossaryNames = (glossary, tag) => glossary.filter((g) => g.terms[tag] && TOLD.has(g.en)).map((g) => `${g.en} (${g.terms[tag]})`).join(', ');
const escapeRe = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * The terms a message names in English: whole words, with an s or es after, as the glossary writes them. A Capitalised term (a screen)
 * is a name only where a name stands, not as the first word of a sentence ("Plan your day", "Ask Shiori"); a lowercase one (a thing)
 * is also met with a capital. A name kept as written (Shiori, Koe) is a name wherever it stands. The longest terms go first, and their
 * words are not read again as a shorter term's. @param {Set<string>} [never] the terms kept as written
 */
function naming(/** @type {string} */ english, /** @type {string[]} */ ens, never = new Set()) {
  let rest = english;
  /** @type {string[]} */
  const found = [];
  for (const en of [...ens].sort((a, b) => b.length - a.length)) {
    const first = en[0];
    const lower = first === first.toLowerCase() && first !== first.toUpperCase();
    const head = lower ? `[${escapeRe(first)}${escapeRe(first.toUpperCase())}]` : escapeRe(first);
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${head}${escapeRe(en.slice(1))}(?:e?s)?(?![\\p{L}\\p{N}])`, 'u');
    const m = re.exec(rest);
    if (!m) continue;
    const opens = m.index === 0 && rest.slice(m[0].length).replace(/[\s.!?…:]+$/u, '') !== '';
    if (lower || !opens || never.has(en)) found.push(en);
    rest = rest.replace(re, ' ');
  }
  return found;
}
/**
 * A language's drafts that name a glossary term in English and do not use the language's word for it: warnings, not failures (a
 * sentence may rightly turn a term into a verb). A `never` term (annai, Shiori, Koe) must stay as written. A row a reviewer accepted
 * (`ok`) is not warned again: its `Note:` says why it reads as it does (localization L6). all: every row with a text, as after a
 * glossary word changed (--glossary-all).
 * @param {Term[]} glossary @param {string} tag @param {(Omit<Row, 'line'> & { line?: number })[]} rows @param {{ all?: boolean }} [o] @returns {Problem[]}
 */
export function glossaryWarnings(glossary, tag, rows, { all = false } = {}) {
  const termOf = (/** @type {Term} */ g) => g.terms[tag] || (g.kind === 'never' ? g.en : '');
  const usable = glossary.filter((g) => termOf(g));
  /** @type {Problem[]} */
  const out = [];
  for (const r of rows) {
    if (!r.text || r.state === 'new' || (!all && r.state !== 'draft')) continue;
    for (const en of naming(r.en, usable.map((g) => g.en), new Set(usable.filter((g) => g.kind === 'never').map((g) => g.en)))) {
      const g = /** @type {Term} */ (usable.find((x) => x.en === en));
      const term = termOf(g);
      if (!r.text.includes(term)) out.push({ file: `l10n/${tag}.tsv`, line: r.line ?? 0, message: `"${r.en}" names ${g.kind === 'never' ? '' : 'the glossary\'s '}"${g.en}", which is "${term}" in ${tag}, and the text doesn't use it` });
    }
  }
  return out;
}

// ---- the check ----

/** A function or a class, or a statement that makes one: a mark above it is no mark on what is inside. @param {ts.Node} n */
const holdsCode = (n) => ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)
  || (ts.isVariableStatement(n) && n.declarationList.declarations.some((d) => d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer) || ts.isClassExpression(d.initializer))));
/**
 * Whether a node, or what holds it, is marked as English on purpose: a /* en *\/ before it or before a statement or expression that
 * holds it. A mark above a function or class covers the line it is on, not the body: mark the statement inside.
 * @param {ts.SourceFile} sf @param {ts.Node} node
 */
function markedEnglish(sf, node) {
  for (let n = /** @type {ts.Node | undefined} */ (node); n && n !== sf; n = n.parent) if (!holdsCode(n) && /\/\*\s*en\b/.test(sf.text.slice(n.getFullStart(), n.getStart(sf)))) return true;
  return false;
}
/** A name written as an identifier or a string. @param {ts.PropertyName} n */
const nameOf = (n) => (ts.isIdentifier(n) || ts.isStringLiteral(n) ? n.text : '');
/** The static words of an unmarked literal, or null. @param {ts.Node} n */
function staticText(n) {
  if (isText(n)) return n.text;
  if (ts.isTemplateExpression(n)) return n.templateSpans.reduce((s, sp) => `${s} ${sp.literal.text}`, n.head.text);
  return null;
}

/**
 * The bare English in the places a screen surely shows it: a child of h(); text, title, aria-label, placeholder, label, alt or
 * body in an object; the first argument of field, checkbox, toast, card or twoStep. A value joined on with + counts, and the values inside a message. `/* en *\/` marks English on purpose.
 * @param {string} file @param {string} text @returns {{ line: number, text: string }[]}
 */
export function bareEnglish(file, text) {
  const sf = parse(file, text);
  const imports = importedNames(sf, file);
  /** @type {{ line: number, text: string }[]} */
  const out = [];
  /** Looks through the ways a shown value is chosen. @param {ts.Node} n */
  const shown = (n) => {
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) shown(n.expression);
    else if (ts.isConditionalExpression(n)) { shown(n.whenTrue); shown(n.whenFalse); }
    else if (ts.isBinaryExpression(n) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind)) { shown(n.left); shown(n.right); }
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) shown(n.right);
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) { shown(n.left); shown(n.right); }
    else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'String' && n.arguments[0]) shown(n.arguments[0]);
    else if (ts.isArrayLiteralExpression(n)) n.elements.forEach(shown);
    else {
      const s = staticText(n);
      if (s !== null && /\p{L}/u.test(s) && !markedEnglish(sf, n)) out.push({ line: lineOf(sf, n), text: s.trim() });
    }
  };
  const visit = (/** @type {ts.Node} */ n) => {
    if (ts.isCallExpression(n)) {
      const callee = ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : '';
      if (ts.isIdentifier(n.expression) && callee === 'h') n.arguments.slice(2).forEach(shown);
      else if (SHOWN_CALLS.has(callee)) {
        for (const i of SHOWN_CALLS.get(callee) ?? []) if (n.arguments[i]) shown(n.arguments[i]);
        const options = n.arguments[1];
        if (PAIRS.has(callee) && options && ts.isArrayLiteralExpression(options)) for (const o of options.elements) if (ts.isArrayLiteralExpression(o) && o.elements[1]) shown(o.elements[1]);
      }
      // The values of a message are code, but English in them is shown (t`Saved ${ok ? 'Kept' : 'Lost'}`).
      if (markerOf(imports, n.expression) === 'plural') n.arguments.slice(3).forEach(shown);
    } else if (ts.isTaggedTemplateExpression(n) && ts.isTemplateExpression(n.template) && (markerOf(imports, n.tag) === 't' || (ts.isCallExpression(n.tag) && ['tc', 'asUser'].includes(String(markerOf(imports, n.tag.expression)))))) {
      for (const span of n.template.templateSpans) shown(span.expression);
    } else if (ts.isPropertyAssignment(n) && SHOWN_PROPS.has(nameOf(n.name))) shown(n.initializer);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/**
 * Everything wrong with annai's words, by file and line, and how many drafts each language has.
 * @param {string} root @param {string[]} [files] the files whose bare English is refused
 * @param {{ glossaryAll?: boolean }} [o] glossaryAll: the glossary's warnings for accepted rows too
 * @returns {Promise<{ problems: Problem[], warnings: Problem[], drafts: Record<string, { draft: number, ok: number }> }>}
 */
export async function check(root, files = EXTRACTED, { glossaryAll = false } = {}) {
  const { messages, problems } = await extract(root);
  /** @type {Problem[]} */
  const warnings = [];
  /** @type {Record<string, { draft: number, ok: number }>} */
  const drafts = {};
  const list = await languages(root);
  // Once the glossary is there, a message that names one of its terms is held to the language's word for it (a warning).
  const glossary = await glossaryOf(root);
  for (const tag of [...new Set([...list.map((l) => l.tag), ...(await tsvTags(root))])].sort()) {
    const file = `l10n/${tag}.tsv`;
    const listed = list.some((l) => l.tag === tag);
    const bag = listed ? problems : warnings;
    if (!existsSync(`${root}/${file}`)) {
      bag.push({ file, line: 1, message: `${tag} has no translator's file: run npm run strings` });
      continue;
    }
    const rows = readTsv(await readFile(`${root}/${file}`, 'utf8'));
    const byKey = new Map(rows.map((r) => [r.key, r]));
    drafts[tag] = { draft: rows.filter((r) => r.state === 'draft').length, ok: rows.filter((r) => r.state === 'ok').length };
    const needed = new Set();
    for (const m of messages.values()) {
      const have = m.kind === 'plural' ? holes(`${m.forms?.one}${m.forms?.other}`) : holes(m.source);
      for (const w of wanted(m, tag)) {
        needed.add(w.key);
        const r = byKey.get(w.key);
        const at = { file: m.file, line: m.line };
        if (!r) bag.push({ ...at, message: `${tag} has no row for "${w.en}": run npm run strings` });
        else if (r.state === 'new' || !r.text) bag.push({ file, line: r.line, message: `${tag} has no text yet for "${w.en}" (${m.file}:${m.line})` });
        else if (r.en !== w.en) bag.push({ file, line: r.line, message: `${tag}'s row for "${w.en}" was written for other English ("${r.en}"): run npm run strings` });
        else if (r.state === 'draft' && noteParts(r.note).was) bag.push({ file, line: r.line, message: `${tag}'s draft for ${w.key} was carried over from other English ("${noteParts(r.note).was.slice(WAS.length)}", now "${w.en}"): rewrite it for the new English, set its state to ok and delete "${WAS}…" from its note` });
        else if (holes(r.text) !== have) bag.push({ file, line: r.line, message: `${tag}'s text for "${w.en}" has the placeholders ${holes(r.text) || 'none'}, the English has ${have || 'none'}` });
      }
    }
    for (const r of rows) {
      // A `where` cell pasted onto a text would put a source path on the screen.
      if (/\/[\w.-]+\.m?js:\d/.test(r.text)) bag.push({ file, line: r.line, message: `${tag}'s text for "${r.en}" holds a source path: take it out` });
      if (needed.has(r.key)) continue;
      if (r.state === 'retired') {
        if (!r.text || !RETIRED.test(r.note)) bag.push({ file, line: r.line, message: `${tag}'s retired row for "${r.en}" needs its text and a note saying until when: "retired: <plugin> <version> says it; delete this row when <version> is out of use"` });
        continue;
      }
      const base = r.key.split('#')[0];
      const m = messages.get(base);
      bag.push({ file, line: r.line, message: m?.kind === 'plural' ? `${tag} has no "${r.key.split('#')[1]}" form: its categories are ${categories(tag).join(', ')}` : mayBeReleased(r) ? `"${r.en}" is no longer in the code: if a released version still says it, set its row to retired first (docs/translating.md), then run npm run strings` : `"${r.en}" is no longer in the code: run npm run strings` });
    }
    warnings.push(...glossaryWarnings(glossary, tag, rows, { all: glossaryAll }));
    if (listed) {
      const json = `l10n/${tag}.json`;
      if (!existsSync(`${root}/${json}`) || (await readFile(`${root}/${json}`, 'utf8')) !== shippedJson(rows, glossaryNames(glossary, tag))) problems.push({ file: json, line: 1, message: `${json} isn't what ${file} makes: run npm run strings` });
      for (const id of await pluginIds(root)) {
        const own = pluginWordsPath(tag, id);
        if (!existsSync(`${root}/${own}`) || (await readFile(`${root}/${own}`, 'utf8')) !== pluginJson(rows, id)) problems.push({ file: own, line: 1, message: `${own} isn't what ${file} makes: run npm run strings, then npm run catalog` });
      }
    }
  }
  const listPath = 'src/core/l10n-list.js';
  if (!existsSync(`${root}/${listPath}`) || (await readFile(`${root}/${listPath}`, 'utf8')) !== listFile(list)) problems.push({ file: listPath, line: 1, message: `${listPath} isn't what l10n/languages.json makes: run npm run strings` });
  if (existsSync(`${root}/sw.js`)) {
    const sw = await readFile(`${root}/sw.js`, 'utf8');
    const made = swWithLangs(sw, list);
    if (made === null) problems.push({ file: 'sw.js', line: 1, message: "has no `const LANGS = [...];` and `const SHIPPED_LANGS = [...];` lines for the languages it caches" });
    else if (made !== sw) problems.push({ file: 'sw.js', line: sw.slice(0, sw.search(LANGS_LINE)).split('\n').length, message: "LANGS isn't what l10n/languages.json makes: run npm run strings" });
  }
  for (const file of (await Promise.all(files.map((f) => (f.endsWith('/') && existsSync(`${root}/${f}`) ? jsFiles(root, f.slice(0, -1)) : [f])))).flat()) {
    if (!existsSync(`${root}/${file}`)) { problems.push({ file, line: 1, message: 'is listed in EXTRACTED but is not there' }); continue; }
    for (const b of bareEnglish(file, await readFile(`${root}/${file}`, 'utf8'))) problems.push({ file, line: b.line, message: `bare English "${b.text}": wrap it in t\`…\`, or mark it /* en */ if it stays English` });
  }
  return { problems, warnings, drafts };
}

// ---- finding what isn't marked yet ----

/** Whether a literal's text reads as words a person would be shown. @param {string} s */
export function readsAsWords(s) {
  const text = s.trim();
  if (!/\p{L}/u.test(text)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^[./#~@]?[\w.@-]*\/[\w./@{}-]*$/.test(text) || /[{};]\s*$|^[\d.]+(px|em|rem|%|s|ms)\b/.test(text)) return false;
  if (/^[A-Z0-9_]+$/.test(text)) return false;
  // One word with a capital inside it is a name in code ("TimeoutError", "OpusHead") or a brand's, never a message's words.
  if (/^\p{Lu}\p{Ll}+\p{Lu}\p{L}*$/u.test(text)) return false;
  // A hash link made of parts ("#/trip/ /replay"), and a CSS function ("translate( px,  px)").
  if (/^#\//.test(text) || /^[a-z][\w-]*\(.*\)$/s.test(text)) return false;
  if (!/\s/.test(text)) return /^\p{Lu}\p{Ll}/u.test(text) || /[^\x00-\x7f]/.test(text) && /\p{L}/u.test(text) || /[.…!?]$/.test(text) && /\p{L}{2}/u.test(text);
  return (text.match(/\p{L}+/gu)?.length ?? 0) >= 2 || /\p{Lu}/u.test(text);
}
/** A guess at who reads a file's words. @param {string} file */
export const readerOf = (file) => (/agent|instructions|koe\/|live\/|^src\/plugins|prompt|tools/.test(file) ? 'a model?' : file.startsWith('src/ui') || file.startsWith('src/app') ? 'the user' : 'the user?');

/** Literals that read as words, are not marked, and are not obviously code. @param {string} file @param {string} text @returns {{ line: number, text: string }[]} */
export function findWords(file, text) {
  const sf = parse(file, text);
  const imports = importedNames(sf, file);
  /** A plural's forms are its message, as a tagged template's words are t's, and tc's context is no words. @param {ts.Node} n */
  const form = (n) => ts.isCallExpression(n.parent) && n.parent.arguments.slice(...(markerOf(imports, n.parent.expression) === 'plural' ? [1, 3] : markerOf(imports, n.parent.expression) === 'tc' ? [0, 1] : [0, 0])).includes(/** @type {any} */ (n));
  /** @type {{ line: number, text: string }[]} */
  const out = [];
  const visit = (/** @type {ts.Node} */ n) => {
    const s = staticText(n);
    if (s !== null && readsAsWords(s) && !skipped(sf, n) && !form(n) && !markedEnglish(sf, n)) out.push({ line: lineOf(sf, n), text: s.trim() });
    // A tagged template's words are its tag's business (t marks them); the code in its ${} is looked at all the same.
    if (!ts.isTaggedTemplateExpression(n)) ts.forEachChild(n, visit);
    else {
      visit(n.tag);
      if (ts.isTemplateExpression(n.template)) for (const span of n.template.templateSpans) visit(span.expression);
    }
  };
  visit(sf);
  return out;
}
/** Where a literal is code, not words: an import, a comparison, a property's name, a selector, a pattern. @param {ts.SourceFile} sf @param {ts.Node} n */
function skipped(sf, n) {
  let p = n.parent;
  // A value chosen by a condition, or one of a list, belongs to what holds the choice (a class: cond ? 'btn' : 'btn pri').
  for (let c = n; (ts.isConditionalExpression(p) && p.condition !== c) || ts.isParenthesizedExpression(p) || ts.isArrayLiteralExpression(p)
    || (ts.isBinaryExpression(p) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind)); c = p, p = p.parent);
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isCaseClause(p) || ts.isElementAccessExpression(p) || ts.isLiteralTypeNode(p) || ts.isExternalModuleReference(p)) return true;
  if (ts.isPropertyAssignment(p) && (p.name === n || CODE_PROPS.has(nameOf(p.name)))) return true;
  if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.InKeyword].includes(p.operatorToken.kind)) return true;
  if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && ['querySelector', 'querySelectorAll', 'closest', 'matches', 'getElementById', 'setAttribute', 'getAttribute', 'removeAttribute', 'addEventListener', 'includes', 'startsWith', 'endsWith', 'split', 'test', 'matchMedia', 'getItem', 'setItem', 'removeItem', 'has', 'get', 'set', 'delete'].includes(p.expression.name.text)) return true;
  if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && ['require', 'RegExp'].includes(p.expression.text)) return true;
  return ts.isNewExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === 'RegExp';
}

/** @param {string} root @param {string[]} paths files or folders */
export async function find(root, paths) {
  const files = [];
  for (const p of paths.length ? paths : SCAN) files.push(...(/\.m?js$/.test(p) ? [p] : await jsFiles(root, p.replace(/\/$/, ''))));
  /** @type {string[]} */
  const lines = [];
  for (const file of files) for (const w of findWords(file, await readFile(`${root}/${file}`, 'utf8'))) lines.push(`${file}:${w.line}\t${readerOf(file)}\t${w.text}`);
  return lines;
}

/** A language's drafts as a Markdown table. @param {string} root @param {string} tag */
export async function review(root, tag) {
  const rows = readTsv(await readFile(`${root}/l10n/${tag}.tsv`, 'utf8')).filter((r) => r.state === 'draft');
  const cell = (/** @type {string} */ s) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return `${['| English | Draft | Where | Note |', '| --- | --- | --- | --- |', ...rows.map((r) => `| ${cell(r.en)} | ${cell(r.text)} | ${r.where} | ${cell(r.note)} |`)].join('\n')}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
  const args = process.argv.slice(2);
  if (args[0] === '--check') {
    const { problems, warnings, drafts } = await check(root, EXTRACTED, { glossaryAll: args.includes('--glossary-all') });
    for (const w of warnings) console.warn(`warning ${w.file}:${w.line}: ${w.message}`);
    for (const p of problems) console.error(`${p.file}:${p.line}: ${p.message}`);
    for (const [tag, d] of Object.entries(drafts)) console.log(`${tag}: ${d.draft} drafts, ${d.ok} read`);
    if (problems.length) process.exit(1);
    console.log('annai\'s words are all marked, translated and current');
  } else if (args[0] === '--find') {
    const lines = await find(root, args.slice(1));
    console.log(lines.join('\n'));
    console.log(`${lines.length} literal${lines.length === 1 ? '' : 's'} read as words and aren't marked`);
  } else if (args[0] === '--review') {
    process.stdout.write(await review(root, args[1]));
  } else {
    try {
      const written = await update(root, (line) => console.warn(line));
      console.log(written.length ? `wrote ${written.join(', ')}` : 'nothing to write');
    } catch (e) {
      console.error(/** @type {Error} */ (e).message);
      process.exit(1);
    }
  }
}

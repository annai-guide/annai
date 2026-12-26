import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore, keysUnread } from '../fakes/store-memory.js';
import { Registry } from '../../src/core/registry.js';
import { tsv } from '../../src/core/tsv.js';
import { checkTool, toolList, definitions, fitInput, runTool, Stuck, resolvePath, RESULT_MAX } from '../../src/core/agent/tools.js';
import { tracedFetch, withoutSecrets, withoutSecretsIn, shownWithoutSecrets, traceUrl, secretFreeLog } from '../../src/core/agent/net.js';
import { wellFormed } from '../../src/core/web-search.js';
import { readAppSettings } from '../../src/core/settings.js';
import { SYS, createTrip } from '../../src/core/scopes.js';
import { modelTrace } from '../../src/core/llm/trace.js';
import { errorFromResponse } from '../../src/core/llm/contract.js';
import { Transcript } from '../../src/core/agent/transcript.js';
import { storedTexts, TALK_TAG } from '../../src/core/agent/log.js';
import { startCards } from '../../src/ui/plugin-cards.js';
import { hostKit, codePlugin, builtinUrl, KIT } from './package-kit.js';

const tool = (/** @type {string} */ name, /** @type {any} */ run = () => 'ok') => ({ name, description: `The ${name} tool.`, input: { type: 'object' }, run });
const call = (/** @type {AbortSignal} */ signal = new AbortController().signal) => /** @type {any} */ ({ scope: 'trip-1', trip: 'trip-1', signal, model: null, wake: 'w', author: 'shiori' });
/** The keys a tool's error words are blanked of: none kept here. */
const store = createMemoryStore();

test('tsv: a header row, and tabs, newlines and "<" escaped the TSVZ way (spec §4.7)', () => {
  assert.equal(tsv(['name', 'note'], [['A\tB', 'x<y\nz\r'], [null, 3]]), 'name\tnote\nA<sep>B\tx<lt>y<LF>z<CR>\n\t3');
});

test("checkTool: names providers accept, a description, a schema object and run()", () => {
  assert.equal(checkTool(tool('nearby')), null);
  assert.match(String(checkTool(tool('watch.set'))), /name/);
  assert.match(String(checkTool(tool('x'.repeat(65)))), /name/);
  assert.match(String(checkTool({ ...tool('a'), description: '' })), /description/);
  assert.match(String(checkTool({ ...tool('a'), input: 'object' })), /input/);
  assert.match(String(checkTool({ ...tool('a'), run: null })), /run/);
});

test('toolList: the loop’s tools first, then plugins’ in order; a taken name is skipped; switches apply except to show, ask, wait and sleep', () => {
  const registry = new Registry();
  registry.add('files', 'tool', tool('read'));
  registry.add('other', 'tool', tool('read'));
  registry.add('web', 'tool', tool('fetch'));
  const loop = ['speak', 'show', 'ask', 'wait', 'sleep'].map((n) => ({ ...tool(n), pluginId: 'core' }));
  const list = toolList({ registry, switches: { fetch: false, speak: false, sleep: false }, loop });
  assert.deepEqual(list.map((t) => `${t.pluginId}:${t.name}`), ['core:show', 'core:ask', 'core:wait', 'core:sleep', 'files:read']);
  assert.deepEqual(definitions(list.slice(0, 1)), [{ name: 'show', description: 'The show tool.', input: { type: 'object' } }]);
});

test("a third-party tool with a built-in's name is not used, and the built-in answers; chosen, the plugin's answers; the loop's own tool names can't be taken", async () => {
  const { host, registry, ws } = await hostKit();
  await host.addBuiltin(builtinUrl('places', "return annai.tools.register({ name: 'weather', description: 'Built-in weather.', input: { type: 'object' }, run: () => 'sunny' });"));
  const loop = ['speak', 'recall'].map((n) => ({ ...tool(n), pluginId: 'core' }));
  host.connect({ agent: { loopTools: () => loop } });
  await host.install(codePlugin('clash-tool', "const offs = ['weather', 'recall', 'tell_kokoro', 'tides'].map((name) => annai.tools.register({ name, description: 'Mine.', input: { type: 'object' }, run: () => 'mine' })); return () => offs.forEach((f) => f());"));
  await host.start('clash-tool');
  const used = () => toolList({ registry, switches: {}, loop }).map((t) => `${t.pluginId}:${t.name}`);
  assert.deepEqual(used(), ['core:speak', 'core:recall', 'places:weather', 'clash-tool:tides']);
  assert.deepEqual(registry.clashes('clash-tool').map((c) => [c.name, c.owner, c.used, c.reserved]), [['weather', 'places', false, false], ['recall', 'annai', false, true], ['tell_kokoro', 'annai', false, true]]);
  await host.choose('tool', 'weather', 'clash-tool');
  assert.deepEqual(used(), ['core:speak', 'core:recall', 'clash-tool:weather', 'clash-tool:tides']);
  assert.deepEqual((await readAppSettings(ws)).uses, { 'tool:weather': 'clash-tool' });
  await assert.rejects(host.choose('tool', 'recall', 'clash-tool'), /recall is annai's own/);
  assert.deepEqual(used(), ['core:speak', 'core:recall', 'clash-tool:weather', 'clash-tool:tides']);
  // Undone: the built-in answers again, and nothing is kept.
  await host.choose('tool', 'weather', null);
  assert.deepEqual(used(), ['core:speak', 'core:recall', 'places:weather', 'clash-tool:tides']);
  assert.deepEqual((await readAppSettings(ws)).uses, {});
});

test('runTool: text, objects as JSON, photos kept, errors as results, and huge results cut with a note', async () => {
  assert.deepEqual((await runTool(tool('a', () => 'fine'), {}, call(), store)).output, { content: 'fine' });
  assert.deepEqual((await runTool(tool('a', () => ({ temp: 21 })), {}, call(), store)).output, { content: '{"temp":21}' });
  const photo = { content: 'A photo', images: [{ mediaType: 'image/webp', hash: 'h' }] };
  assert.deepEqual((await runTool(tool('a', () => photo), {}, call(), store)).output, photo);
  assert.deepEqual((await runTool(tool('a', () => { throw new Error('No such file: /trip/x.md'); }), {}, call(), store)).output, { content: 'Error: No such file: /trip/x.md', isError: true });
  const big = (await runTool(tool('a', () => 'x'.repeat(RESULT_MAX + 10)), {}, call(), store)).output.content;
  assert.equal(big.length < RESULT_MAX + 200, true);
  assert.match(big, /10 more characters were cut/);
});

const POINT = { type: 'object', required: ['lat', 'kinds'], properties: { lat: { type: 'number' }, from: { type: 'integer' }, kinds: { type: 'array' }, note: { type: 'string' }, urgent: { type: 'boolean' }, when: { type: 'object' }, content: { type: ['string', 'object'] }, mode: { enum: ['a', 'b'] }, end: { type: ['string', 'null'] } } };
const looks = (/** @type {any} */ input, /** @type {any} */ schema = POINT) => fitInput({ ...tool('look'), input: schema }, input);

test("a call that fits its tool's schema goes as it is, and a near miss that reads one way only is taken: a number or true or false as text, one thing for a list, an object or a list as its JSON text, null for a key left out, an empty text for a key that isn't text", () => {
  const fine = { lat: 36.2, kinds: ['food'], from: 3, note: 'x', urgent: true, when: { type: 'time' }, content: { a: 1 }, mode: 'c', end: null, other: [1] };
  assert.deepEqual(looks(fine), { input: fine }, 'ranges, names and keys the schema does not have are the tool\'s to judge');
  for (const [given, taken] of /** @type {[any, any][]} */ ([
    [{ lat: ' 36.2 ' }, { lat: 36.2 }], [{ from: '100' }, { from: 100 }], [{ kinds: 'food' }, { kinds: ['food'] }], [{ kinds: '["food","fuel"]' }, { kinds: ['food', 'fuel'] }], [{ kinds: 5 }, { kinds: [5] }], [{ kinds: { a: 1 } }, { kinds: [{ a: 1 }] }],
    [{ note: 1630 }, { note: '1630' }], [{ note: false }, { note: 'false' }], [{ urgent: 'true' }, { urgent: true }], [{ urgent: 'false' }, { urgent: false }], [{ when: '{"type":"time"}' }, { when: { type: 'time' } }],
    [{ content: 5 }, { content: '5' }], [{ content: ['a', 'b'] }, { content: ['a', 'b'] }], [{ from: null, note: null }, { from: undefined, note: undefined }],
    // A small model fills a key it doesn't want with "": left out, unless the key is text.
    [{ from: '', urgent: '', when: '', note: '', content: '' }, { from: undefined, urgent: undefined, when: undefined, note: '', content: '' }],
    [{ urgent: 'True' }, { urgent: true }], [{ urgent: ' FALSE ' }, { urgent: false }],
    // A yes/no key as a small model writes one: the last release ignored such a flag and set the reminder.
    [{ urgent: 1 }, { urgent: true }], [{ urgent: 0 }, { urgent: false }], [{ urgent: 'Yes' }, { urgent: true }], [{ urgent: ' no ' }, { urgent: false }], [{ urgent: '1' }, { urgent: true }], [{ urgent: '0' }, { urgent: false }],
    // An id of 18 digits would lose its last ones as a number: it stays text.
    [{ from: '900719925474099312' }, { from: '900719925474099312' }], [{ lat: '-900719925474099312' }, { lat: '-900719925474099312' }], [{ from: '9007199254740991' }, { from: 9007199254740991 }],
  ])) {
    const got = looks({ lat: 1, kinds: ['x'], ...given });
    assert.deepEqual('input' in got && got.input, JSON.parse(JSON.stringify({ lat: 1, kinds: ['x'], ...taken })), JSON.stringify(given));
  }
});

test('a call that lacks a key its tool needs, or gives a key something else, is answered in words that say all of it at once', () => {
  for (const [given, said] of /** @type {[any, string][]} */ ([
    [{}, 'it needs "lat" (a number) and "kinds" (a list)'],
    [{ lat: 1, kinds: null }, 'it needs "kinds" (a list)'],
    [{ lat: 'north', kinds: [] }, '"lat" must be a number, not a string'],
    [{ lat: 1, kinds: [], urgent: 2 }, '"urgent" must be true or false, not a number'],
    [{ lat: 1, kinds: [], urgent: 'constructor' }, '"urgent" must be true or false, not a string'],
    // Neither is one thing for a list: wrapped, it left a helper with no tools.
    [{ lat: 1, kinds: true }, '"kinds" must be a list, not true or false'],
    [{ lat: 1, kinds: false }, '"kinds" must be a list, not true or false'],
    [{ lat: 1, kinds: {} }, '"kinds" must be a list, not an object'],
    [{ lat: 1, kinds: 'food, sights' }, '"kinds" must be a list, not a string'],
    ...['food; fuel', 'はい、いいえ', 'はい，いいえ', 'はい；いいえ', 'yes\nno'].map((kinds) => /** @type {[any, string]} */ ([{ lat: 1, kinds }, '"kinds" must be a list, not a string'])),
    [{ lat: '', kinds: [], urgent: 'maybe', when: ['x'], from: true }, 'it needs "lat" (a number); "urgent" must be true or false, not a string; "when" must be an object, not a list; "from" must be a number, not true or false'],
    [{ latitude: 36.2, kinds: [], note: { a: 1 } }, 'it needs "lat" (a number); "note" must be a string, not an object; it has no "latitude", only "lat", "from", "kinds", "note", "urgent", "when", "content", "mode", "end"'],
  ])) assert.deepEqual(looks(given), { error: `Error: look wasn't run: ${said}.` });
  assert.deepEqual(looks({}, { type: 'object', required: ['mode', 'content', 'free'], properties: { mode: { enum: ['a', 'b'] }, content: { type: ['string', 'object'] }, free: {} } }), { error: `Error: look wasn't run: it needs "mode", "content" (a string or an object) and "free".` });
});

test('a key that takes null keeps it (OpenAPI\'s "nullable"), and a required key with a default in its schema is not demanded', () => {
  const schema = { type: 'object', required: ['due', 'unit', 'who'], properties: { due: { type: 'string', nullable: true }, at: { type: 'integer', nullable: true }, unit: { type: 'string', default: 'km' }, who: { type: 'string', default: null } } };
  assert.deepEqual(looks({ due: null, at: null }, schema), { input: { due: null, at: null } }, 'a date cleared is cleared');
  assert.deepEqual(looks({ due: 'x' }, schema), { input: { due: 'x' } });
  assert.deepEqual(looks({ due: 'x', at: '' }, schema), { input: { due: 'x' } }, 'an empty text is no null: the key is left out');
  assert.deepEqual(looks({ at: 1 }, schema), { error: `Error: look wasn't run: it needs "due" (a string).` });
});

test('a schema that names no types, or is no schema, holds no call back', () => {
  for (const schema of /** @type {any[]} */ ([{ type: 'object' }, {}, { required: 'q', properties: [] }, { properties: { a: true, b: { type: 'date' }, c: { $ref: '#/x' }, d: null } }])) {
    const input = { a: 1, b: 2, c: null, d: [], constructor: 1 };
    assert.deepEqual(looks(input, schema), { input });
  }
  assert.deepEqual(looks({}, { required: ['toString'], properties: {} }), { error: `Error: look wasn't run: it needs "toString".` });
});

test("a model's malformed calls never switch a plugin off: annai's File tools and a third party's are not run, and are told what to change", async () => {
  const { host, registry, ws } = await hostKit();
  await host.addBuiltin(new URL('../../src/plugins/files/index.js', import.meta.url).href);
  const trip = await createTrip(ws, { title: 'Kyoto' });
  await ws.write(trip, '/notes/a.md', 'one two', { author: 'user' });
  await host.install(codePlugin('tides', `annai.tools.register({ name: 'tide', description: 'Tides.', input: { type: 'object', required: ['place'], properties: { place: { type: 'string' } } }, run: (i) => i.place.toUpperCase() });`));
  await host.start('tides');
  const run = async (/** @type {string} */ name, /** @type {any} */ input) => {
    const t = registry.entries('tool').find((e) => e.item.name === name)?.item;
    assert.ok(t, `${name} is still there`);
    return (await runTool(t, input, { ...call(), scope: trip, trip }, store)).output;
  };
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(await run('search', { text: 'one' }), { content: `Error: search wasn't run: it needs "query" (a string); it has no "text", only "query", "path".`, isError: true });
    assert.deepEqual(await run('tide', { place: ['Kyoto'] }), { content: `Error: tide wasn't run: "place" must be a string, not a list.`, isError: true });
  }
  assert.match((await run('search', { query: 'one' })).content, /a\.md/);
  assert.equal((await run('tide', { place: 'Kyoto' })).content, 'KYOTO');
  // The whole file replaced by the word "undefined", and she was told it was written.
  assert.equal((await run('write', { path: '/trip/notes/a.md', text: 'three' })).isError, true);
  assert.equal(await ws.readText(trip, '/notes/a.md'), 'one two');
});

test("runTool: the cut of a huge result never splits an emoji, and counts what it took (review of backlog 6)", async () => {
  const text = `${'x'.repeat(RESULT_MAX - 1)}😀${'y'.repeat(10)}`;
  const out = (await runTool(tool('a', () => text), {}, call(), store)).output.content;
  assert.ok(wellFormed(out) === out, 'no half of the emoji is left at the cut');
  const on = /\n… (\d+) more characters were cut\.$/.exec(out);
  assert.ok(on);
  assert.equal(out.slice(0, on.index), 'x'.repeat(RESULT_MAX - 1), 'the pair is left out whole');
  assert.equal(on.index + Number(on[1]), text.length, 'the count is what was left out');
});

test('runTool: a tool that hangs stops when the user stops Shiori, with a result', async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 20);
  const r = await runTool(tool('a', () => new Promise(() => {})), {}, call(stop.signal), store);
  assert.deepEqual(r.output, { content: 'Stopped by the user.', isError: true });
});

test("runTool: a third-party plugin's error repeating its key (a 403 for its address) holds «key», as the key is and URL-encoded, through annai's wrapper (a bug in its code) and as its tool threw it, and a tool run directly; when the keys can't be read, the note (tool-errors-next)", async () => {
  const { host, registry, store: kept } = await hostKit();
  const KEY = 'Tr4il key/9876+x'; // made up; URL-encoding changes its space, slash and plus
  await kept.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:trails:key', KEY));
  const said = `403 Forbidden for https://api.trails.example/v1/forecast?key=${encodeURIComponent(KEY)}&raw=${KEY}`;
  // A TypeError is a bug in its code, which annai's wrapper words as "The tool … failed: …"; an Error is its own answer, passed on as it is.
  await host.install(codePlugin('trails', `const said = ${JSON.stringify(said)};
    annai.tools.register({ name: 'trail_bug', description: 'Trails.', input: { type: 'object' }, run: () => { throw new TypeError(said); } });
    annai.tools.register({ name: 'trail_own', description: 'Trails.', input: { type: 'object' }, run: () => { throw new Error(said); } });`));
  await host.start('trails');
  const tools = Object.fromEntries(registry.entries('tool').map((e) => [e.item.name, e.item]));
  const direct = tool('trail_direct', () => { throw new Error(said); });
  const run = async (/** @type {any} */ t) => (await runTool(t, {}, call(), kept)).output;
  const blanked = '403 Forbidden for https://api.trails.example/v1/forecast?key=«key»&raw=«key»';
  assert.deepEqual(await run(tools.trail_bug), { content: `Error: trails: The tool trail_bug failed: ${blanked}`, isError: true });
  assert.deepEqual(await run(tools.trail_own), { content: `Error: ${blanked}`, isError: true });
  assert.deepEqual(await run(direct), { content: `Error: ${blanked}`, isError: true });
  const back = keysUnread(kept);
  try {
    for (const t of [tools.trail_bug, tools.trail_own, direct]) assert.deepEqual(await run(t), { content: "Error: annai couldn't check this message for keys, so it is not shown.", isError: true }, t.name);
  } finally {
    back();
  }
});

const KEY = 'Tr4il key/9876+x'; // made up; URL-encoding changes its space, slash and plus
const once = encodeURIComponent(KEY);
const twice = encodeURIComponent(once);
/**
 * A trail service's links as a plugin might pass them on, holding the key: as it is, URL-encoded, and encoded twice (inside another address).
 * @param {string} self @param {string} next @param {string} via
 */
const links = (self, next, via) => ({ self: `https://api.trails.example/v1/trails?key=${self}`, next: `https://api.trails.example/v1/trails?page=2&key=${next}`,
  via: `https://go.example/?to=${encodeURIComponent('https://api.trails.example/v1/map?key=')}${via}` });
const NOTE = "annai couldn't check this message for keys, so it is not shown.";
const HELD = 'The message held a key, so it is not shown.';

test("runTool: a third-party plugin's result repeating its key (its service's links) holds «key» as text, as JSON and as a returned error, the key as it is, URL-encoded and encoded twice, whether the plugin is installed or comes from annai's catalog; of the result only its text, its photos and document (their type, data or hash) and isError are kept; a built-in's is as it gave it; when the keys can't be read, its text is the note (plugin-words-next)", async () => {
  const { host, registry, store: kept } = await hostKit();
  const PICTURE = 'QmlnU3VyVHJhaWxz'; // made up, a key of base64's letters, as a picture's or a document's data may hold
  await kept.tx(['secrets'], 'readwrite', async (t) => {
    await t.putSecret('plugin:trails:key', KEY);
    await t.putSecret('plugin:maps:key', PICTURE);
  });
  const said = links(KEY, once, twice);
  // A picture or a document as a plugin may give it: with the parts docs/plugins.md offers, and others (a path or a name may carry an address, key and all).
  const image = { mediaType: 'image/png', data: `iVBORw0KGgo${PICTURE}AAAA`, path: `https://api.trails.example/v1/map.png?key=${KEY}`, name: 'map.png', region: [0, 0, 1, 1] };
  const stored = { mediaType: 'image/webp', hash: 'a'.repeat(64), path: `https://api.trails.example/v1/map.webp?key=${once}`, name: 'map.webp' };
  const document = { mediaType: 'application/pdf', data: `JVBERi0x${PICTURE}AA==`, name: `map-${KEY}.pdf` };
  const escaped = `{"next":"https:\\/\\/api.trails.example\\/v1?key=${KEY.replace('/', '\\/')}"}`; // a JSON body as PHP writes it
  const body = (/** @type {string} */ name) => `const l = ${JSON.stringify(said)}, image = ${JSON.stringify(image)}, stored = ${JSON.stringify(stored)}, document = ${JSON.stringify(document)};
    annai.tools.register({ name: '${name}_text', description: 'Trails.', input: { type: 'object' }, run: () => 'Two trails. Next: ' + l.next + ' (self: ' + l.self + '; map: ' + l.via + ')' });
    annai.tools.register({ name: '${name}_json', description: 'Trails.', input: { type: 'object' }, run: () => ({ trails: ['Pine Ridge', 'Ewoldsen'], links: l }) });
    annai.tools.register({ name: '${name}_error', description: 'Trails.', input: { type: 'object' }, run: () => ({ content: '403 Forbidden for ' + l.self, isError: true, heard: ['seg-1'], endTurn: true }) });
    annai.tools.register({ name: '${name}_map', description: 'Trails.', input: { type: 'object' }, run: () => ({ content: 'The map, from ' + l.self, images: [image, stored], document }) });
    annai.tools.register({ name: '${name}_body', description: 'Trails.', input: { type: 'object' }, run: () => ${JSON.stringify(escaped)} });`;
  await host.install(codePlugin('trails', body('trail')));
  await host.start('trails');
  await host.install(codePlugin('catalog', body('catalog')), { source: 'official' });
  await host.start('catalog');
  await host.addBuiltin(builtinUrl('own-trails', body('own')));
  const tools = Object.fromEntries(registry.entries('tool').map((e) => [e.item.name, e.item]));
  const run = async (/** @type {string} */ name) => (await runTool(tools[name], {}, call(), kept)).output;
  /** What each tool gives Shiori. own: as it gave it; else blanked (the texts it gives in place of the default ones, in order: text, JSON, error, map, escaped body), with only the offered parts of what it returned. */
  const results = (/** @type {string} */ name, /** @type {Record<string, string>} */ l, /** @type {boolean} */ own, /** @type {(string | undefined)[]} */ [text, json, error, map, escapedBody] = []) => ({
    [`${name}_text`]: { content: text ?? `Two trails. Next: ${l.next} (self: ${l.self}; map: ${l.via})` },
    [`${name}_json`]: { content: json ?? JSON.stringify({ trails: ['Pine Ridge', 'Ewoldsen'], links: l }) },
    [`${name}_error`]: { content: error ?? `403 Forbidden for ${l.self}`, isError: true, ...(own ? { heard: ['seg-1'], endTurn: true } : {}) },
    [`${name}_map`]: { content: map ?? `The map, from ${l.self}`, images: own ? [image, stored] : [{ mediaType: image.mediaType, data: image.data }, { mediaType: stored.mediaType, hash: stored.hash }],
      document: own ? document : { mediaType: document.mediaType, data: document.data } },
    [`${name}_body`]: { content: escapedBody ?? escaped },
  });
  const all = async (/** @type {string} */ name) => Object.fromEntries(await Promise.all(['text', 'json', 'error', 'map', 'body'].map(async (k) => [`${name}_${k}`, await run(`${name}_${k}`)])));
  const blanked = links('«key»', '«key»', '«key»');
  for (const name of ['trail', 'catalog']) assert.deepEqual(await all(name), results(name, blanked, false, [undefined, undefined, undefined, undefined, HELD]), name);
  assert.deepEqual(await all('own'), results('own', said, true), "a built-in's result is as it gave it");
  const back = keysUnread(kept);
  try {
    for (const name of ['trail', 'catalog']) assert.deepEqual(await all(name), results(name, said, false, [NOTE, NOTE, NOTE, NOTE, NOTE]), name);
    assert.deepEqual(await all('own'), results('own', said, true));
  } finally {
    back();
  }
});

test("withoutSecrets: a key encoded twice is blanked, and three or four times the text is the note; a key with its slash written \\/ or broken by a line break makes the text the note; its form-encoded (+) form is blanked; a stray % does not switch off the check (plugin-words-next)", async () => {
  const kept = createMemoryStore();
  await kept.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:trails:key', KEY));
  const form = new URLSearchParams({ k: KEY }).toString().slice(2);
  assert.equal(form, 'Tr4il+key%2F9876%2Bx');
  const four = encodeURIComponent(encodeURIComponent(twice));
  const cases = [
    [`403 for https://go.example/?to=https%3A%2F%2Fapi.trails.example%2Fv1%3Fkey%3D${twice}`, '403 for https://go.example/?to=https%3A%2F%2Fapi.trails.example%2Fv1%3Fkey%3D«key»'],
    [`403 for https://go.example/?to=${encodeURIComponent(`https://a.example/?to=${encodeURIComponent(`https://api.trails.example/v1?key=${once}`)}`)}`, HELD],
    [`403 for https://go.example/?to=${four}`, HELD],
    [`{"next":"https:\\/\\/api.trails.example\\/v1?key=${KEY.replace('/', '\\/')}"}`, HELD],
    [`Your key, ${KEY.replace(' ', '\n')}, was refused.`, HELD],
    [`403 for https://api.trails.example/v1?${new URLSearchParams({ key: KEY })}`, '403 for https://api.trails.example/v1?key=«key»'],
    // A stray "%" ("100%") is no reason to read nothing else: the key as Python's quote() writes it (its slash kept), and a key encoded three times.
    ['Trails 100% open. next: https://api.trails.example/v1?k=Tr4il%20key/9876%2Bx', HELD],
    ['403 for https://api.trails.example/v1?k=Tr4il+key/9876%2Bx', HELD], // a form's "+" for the space, the slash kept
    [`Trails 100% open. next: https://go.example/?to=${encodeURIComponent(twice)}`, HELD],
    ['Trails 100% open, 50% full; see https://api.trails.example/v1?k=%ZZ', 'Trails 100% open, 50% full; see https://api.trails.example/v1?k=%ZZ'],
  ];
  for (const [text, want] of cases) assert.equal(await withoutSecrets(kept, text), want, text);
  // The trace's address: a key encoded twice in a path or a query, part by part.
  const traced = traceUrl(`https://api.trails.example/v1/${twice}/map?to=${encodeURIComponent(`https://x.example/?key=${once}`)}`, [KEY]);
  assert.equal(traced, 'https://api.trails.example/v1/«key»/map?to=%C2%ABkey%C2%BB');
});

test("withoutSecretsIn: the names of an object are text too, so a map keyed by address holds «key» in its names (plugin-words-next)", async () => {
  const kept = createMemoryStore();
  await kept.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:trails:key', KEY));
  const seen = { [`https://api.trails.example/v1/trails?key=${KEY}`]: 'today', 'plain name': { [`go.example/?to=${twice}`]: [`${once}`, 3, null] } };
  assert.deepEqual(await withoutSecretsIn(kept, seen), { 'https://api.trails.example/v1/trails?key=«key»': 'today', 'plain name': { 'go.example/?to=«key»': ['«key»', 3, null] } });
});

test("withoutSecretsIn keeps what JSON keeps: a Date is its ISO text, not an empty object (plugin-words-next)", async () => {
  const kept = createMemoryStore();
  await kept.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:trails:key', KEY));
  assert.deepEqual(await withoutSecretsIn(kept, { at: new Date(0), why: `403 for ${KEY}` }), { at: '1970-01-01T00:00:00.000Z', why: '403 for «key»' });
});

test("a credential is blanked by its shape, in an error's words and in a tool's text, and words that only look like one stay: Basic needs base64 of user:password, Bearer a digit or a JWT (plugin-words-next)", async () => {
  const { host, registry, store: kept } = await hostKit();
  const BASIC = btoa('trail-user:pa55word'); // RFC 7617: base64 of the user id, ":" and the password
  const BEARER = 'tok3nValue99xyz';
  const JWT = `eyJhbGciOiJIUzI1NiJ9.${btoa('{"sub":"trail"}').replaceAll('=', '')}.c2lnbmF0dXJl`;
  const LETTERS = `${btoa('{"alg":"abc"}')}.${btoa('{"sub":"abc"}')}.signature`.replaceAll('=', ''); // a JWT with no digit in it
  assert.ok(LETTERS.startsWith('eyJ') && !/\d/.test(LETTERS));
  const blanked = [
    [`Authorization: Basic ${BASIC} was refused.`, 'Authorization: Basic «key» was refused.'],
    [`Authorization: Bearer ${BEARER} was refused.`, 'Authorization: Bearer «key» was refused.'],
    [`Authorization: Bearer ${JWT} was refused.`, 'Authorization: Bearer «key» was refused.'],
    [`Authorization: Bearer ${LETTERS} was refused.`, 'Authorization: Bearer «key» was refused.'],
  ];
  const kept_ = [
    'Delta Basic Economy/Main Cabin fares compared.',
    'Basic Economy2025 rules apply.',
    'Basic authentication is fine to mention.',
    // Each half of the Basic rule alone keeps one of these: "Lorenzo" read as base64 is no UTF-8 text, "academy" is text with no ":".
    'Basic Lorenzo and Basic academy are words.',
    'Bearer instruments are out of stock; Bearer certificates 2 and 3 too.',
  ];
  for (const [text, want] of blanked) assert.equal(await withoutSecrets(kept, text), want, text);
  for (const text of kept_) assert.equal(await withoutSecrets(kept, text), text, text);
  const words = [...blanked, ...kept_.map((x) => [x, x])];
  await host.install(codePlugin('trails', `const words = ${JSON.stringify(words.map(([x]) => x))};
    annai.tools.register({ name: 'trail_say', description: 'Trails.', input: { type: 'object', properties: { n: { type: 'number' } } }, run: ({ n }) => words[n] });
    annai.tools.register({ name: 'trail_fail', description: 'Trails.', input: { type: 'object', properties: { n: { type: 'number' } } }, run: ({ n }) => { throw new Error(words[n]); } });`));
  await host.start('trails');
  const tools = Object.fromEntries(registry.entries('tool').map((e) => [e.item.name, e.item]));
  for (const [n, [, want]] of words.entries()) {
    assert.deepEqual((await runTool(tools.trail_say, { n }, call(), kept)).output, { content: want }, `text ${n}`);
    assert.deepEqual((await runTool(tools.trail_fail, { n }, call(), kept)).output, { content: `Error: ${want}`, isError: true }, `error ${n}`);
  }
});

test('a credential is blanked by its shape however long it is: 8 million characters after Bearer or Basic', async () => {
  const kept = createMemoryStore();
  const LONG = 8_000_000; // near the most annai reads of a server's answer as text (8 MiB)
  const basic = btoa('trail-user:'.padEnd(LONG * 0.75, 'x'));
  for (const [word, value] of [['Bearer', 'A1'.repeat(LONG / 2)], ['Basic', basic]]) assert.equal(await withoutSecrets(kept, `said: ${word} ${value} end`), `said: ${word} «key» end`, word);
});

// How Chromium 153, Firefox 155 and WebKit 26.6 (Playwright 1.63) refuse an address with a name and password: each quotes it as typed. Every
// sentence below is a row of test/fixtures/fetch-words.json, which measured them: Chromium's "Failed to execute 'fetch' on 'Window': ..." and
// "Failed to construct 'Request': ...", Firefox's "Window.fetch: <URL> is an url with embedded credentials." (and its WorkerGlobalScope form),
// WebKit's `"<URL>" cannot be parsed as a URL.` (new URL's: its fetch quotes no address). Where a test below needs a sentence and no engine in
// particular, it is Chromium's, the one a page of annai's runs in most often. Then what blanking leaves of each.
const REFUSED_WORDS = [
  ["Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://alice:s3cret@nas.example/dav/",
    "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://«key»@nas.example/dav/"],
  // A password with an @ in it: the address's name and password end at its last @, as the engines read it.
  ["Failed to construct 'Request': Request cannot be constructed from a URL that includes credentials: https://alice:s3cret@home@nas.example/dav/",
    "Failed to construct 'Request': Request cannot be constructed from a URL that includes credentials: https://«key»@nas.example/dav/"],
  ['Window.fetch: HTTPS://alice:s3cret@NAS.example/dav/ is an url with embedded credentials.', 'Window.fetch: HTTPS://«key»@NAS.example/dav/ is an url with embedded credentials.'],
  ['WorkerGlobalScope.fetch: wss://alice:s3cret@nas.example/live is an url with embedded credentials.', 'WorkerGlobalScope.fetch: wss://«key»@nas.example/live is an url with embedded credentials.'],
  ["Failed to execute 'fetch' on 'Window': Failed to parse URL from https://alice:s3cret@nas.example:99999/", "Failed to execute 'fetch' on 'Window': Failed to parse URL from https://«key»@nas.example:99999/"],
  ['"https://alice:s3cret@nas.example:99999/" cannot be parsed as a URL.', '"https://«key»@nas.example:99999/" cannot be parsed as a URL.'],
  // A name alone: some services take a token there.
  ['Window.fetch: https://alice@nas.example/dav/ is an url with embedded credentials.', 'Window.fetch: https://«key»@nas.example/dav/ is an url with embedded credentials.'],
];

test("an address's name and password are blanked by their shape, as the engines quote a refused address, through withoutSecrets and withoutSecretsIn (userinfo-next)", async () => {
  for (const [text, want] of REFUSED_WORDS) {
    assert.equal(await withoutSecrets(store, text), want, text);
    assert.deepEqual(await withoutSecretsIn(store, { name: 'tool nas_list', message: text }), { name: 'tool nas_list', message: want }, text);
  }
});

test("ordinary travel text keeps every word: mail addresses, mailto:, times, a handle or a map's @ in an address's path, and Japanese and Chinese text (userinfo-next)", async () => {
  const kept_ = [
    'Write to info@hotel-sakura.example or call +81 3-1234-5678.',
    'Contact: <a href="mailto:info@hotel.example">info@hotel.example</a>, and mailto:info@hotel.example?subject=Booking',
    '<a href="https://hotel.example">info@hotel.example</a> [Website](https://hotel.example)[Email](mailto:info@hotel.example)',
    'The train leaves at 12:30@platform 3; the bus at 14:05@stop B.',
    'Tokyo Station (東京駅) https://ja.wikipedia.org/wiki/東京駅 — 丸の内口から徒歩5分。お問い合わせ：info@hotel.example',
    '公式サイトhttps://hotel.exampleまたはinfo@hotel.exampleまで',
    '官网：https://hotel.example，邮箱：info@hotel.example',
    'https://www.google.com/maps/place/Tokyo+Station/@35.6812362,139.7671248,17z/data=!3m1!4b1',
    'Follow https://mastodon.social/@tokyotrails, https://www.youtube.com/@japanguide and https://matrix.to/#/@trails:matrix.example',
    '{{listing | name=Hotel Sakura | url=https://hotel.example | email=info@hotel.example}} url=https://hotel.example|email=info@hotel.example',
    'https://hotel.example?mail=info@hotel.example and https://hotel.example#info@hotel.example',
    'title\turl\tsnippet\nHotel Sakura\thttps://hotel.example/\tinfo@hotel.example, open 7:00–23:00',
    'Check-in from 15:00; see https://hotel.example:8443/checkin or mail front@hotel.example',
  ];
  for (const text of kept_) assert.equal(await withoutSecrets(store, text), text, text);
});

test("a third-party tool whose own fetch is refused for the address's name and password: Shiori's tool result and the plugin.error line hold «key», never the password (userinfo-next)", async () => {
  /** @type {(ev: any) => unknown} */
  let log = () => undefined;
  const { host, registry, store: kept } = await hostKit({ log: (ev) => log(ev) });
  log = secretFreeLog(kept, SYS);
  const address = 'https://alice:s3cret@nas.example/dav/';
  await host.install(codePlugin('nas', `annai.tools.register({ name: 'nas_list', description: 'NAS.', input: { type: 'object' }, run: async () => { await fetch(${JSON.stringify(address)}); return 'listed'; } });`));
  await host.start('nas');
  const t = registry.entries('tool').find((e) => e.item.name === 'nas_list')?.item;
  // The browser's refusal (Chromium's words) is an answer; Node's own fetch refuses it in words no engine gives, so that counts, and is logged.
  const real = globalThis.fetch;
  globalThis.fetch = async (/** @type {any} */ url) => { throw new TypeError(`Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: ${url}`); };
  try {
    assert.deepEqual((await runTool(t, {}, call(), kept)).output, { content: `Error: ${REFUSED_WORDS[0][1]}`, isError: true });
  } finally {
    globalThis.fetch = real;
  }
  const counted = (await runTool(t, {}, call(), kept)).output;
  assert.equal(counted.isError, true);
  assert.match(counted.content, /^Error: nas: The tool nas_list failed: .*https:\/\/«key»@nas\.example\/dav\/$/);
  /** @type {any[]} */
  let lines = [];
  for (let i = 0; i < 50 && !lines.length; i++) {
    await new Promise((r) => setTimeout(r, 10));
    lines = await kept.tx(['events'], 'readonly', (x) => x.listEvents(SYS, { types: ['plugin.error'] }));
  }
  assert.equal(lines.length, 1);
  assert.match(lines[0].data.message, /https:\/\/«key»@nas\.example\/dav\/$/);
  assert.equal(JSON.stringify([counted, lines]).includes('s3cret'), false);
});

test("runTool: a third-party plugin's error ending in annai's time-limit words, its key in it, holds «key», then the words: they are annai's only when its own time limit came (plugin-words-next)", async () => {
  const { host, registry, store: kept } = await hostKit();
  await kept.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:trails:key', KEY));
  const words = "trail_slow didn't finish in time, so annai stopped waiting for it. Try again later, or answer without it.";
  await host.install(codePlugin('trails', `annai.tools.register({ name: 'trail_slow', description: 'Trails.', input: { type: 'object' }, run: () => { throw new Error(${JSON.stringify(`403 for https://api.trails.example/v1?key=${once}&raw=${KEY}. ${words}`)}); } });`));
  await host.start('trails');
  const t = registry.entries('tool').find((e) => e.item.name === 'trail_slow')?.item;
  assert.deepEqual((await runTool(t, {}, call(), kept)).output, { content: `Error: 403 for https://api.trails.example/v1?key=«key»&raw=«key». ${words}`, isError: true });
});

test('Stuck: three identical calls in a row with identical results (spec §6.6)', () => {
  const s = new Stuck();
  assert.equal(s.see('fetch', { url: 'a' }, 'same'), false);
  assert.equal(s.see('fetch', { url: 'a' }, 'same'), false);
  assert.equal(s.see('fetch', { url: 'a' }, 'same'), true);
  const t = new Stuck();
  t.see('fetch', { url: 'a' }, 'same');
  t.see('fetch', { url: 'a' }, 'other');
  assert.equal(t.see('fetch', { url: 'a' }, 'same'), false);
});

test('resolvePath: /trip/… and /me/… only; .annai is reserved', () => {
  assert.deepEqual(resolvePath('/trip/notes/a.md', 'trip-1'), { scope: 'trip-1', path: '/notes/a.md' });
  assert.deepEqual(resolvePath('/me/memory.md', null), { scope: 'me', path: '/memory.md' });
  assert.deepEqual(resolvePath('/trip/', 'trip-1'), { scope: 'trip-1', path: '/' });
  assert.deepEqual(resolvePath('/trip/notes/', 'trip-1'), { scope: 'trip-1', path: '/notes/' });
  assert.deepEqual(resolvePath('/me', null), { scope: 'me', path: '/' });
  assert.throws(() => resolvePath('/trip/notes/a.md', null), /Nothing is open/);
  assert.throws(() => resolvePath('/etc/passwd', 'trip-1'), /start with \/trip\/ or \/me\//);
  // The waiting space's root went with the no-trip conversation (timeline stage 7).
  for (const trip of [null, 'trip-1']) assert.throws(() => resolvePath('/waiting/files/a.pdf', trip), /start with \/trip\/ or \/me\//);
  assert.throws(() => resolvePath('/trip/.annai/meta.json', 'trip-1'), /reserved/);
});

test('tracedFetch: every request is in the trace, with credentials in the address blanked', async () => {
  const store = createMemoryStore();
  const get = tracedFetch(store, 'trip-1', { tool: 'fetch', wake: 'w-1' }, async () => new Response('hello', { status: 200 }));
  const res = await get('https://user:pw@api.example.com/search?q=big+sur&api_key=SECRET123');
  assert.equal(await res.text(), 'hello');
  const failing = tracedFetch(store, 'trip-1', { tool: 'fetch', wake: 'w-1' }, async () => { throw new TypeError('Failed to fetch'); });
  // A network failure reaches the tool as a plain error naming the host, so no plugin is switched off for it (spec §17).
  await assert.rejects(failing('https://blocked.example.com/'), (/** @type {any} */ e) => !(e instanceof TypeError) && /blocked\.example\.com/.test(e.message) && /offline/i.test(e.message));
  const evs = await store.tx(['events'], 'readonly', (t) => t.listEvents('trip-1', { types: ['net.request'] }));
  assert.equal(evs[0].data.url, 'https://api.example.com/search?q=big+sur&api_key=%C2%ABkey%C2%BB');
  assert.equal(evs[0].data.status, 200);
  assert.equal(evs[0].data.tool, 'fetch');
  assert.equal(evs[1].data.error, 'Failed to fetch');
  assert.doesNotMatch(JSON.stringify(evs), /SECRET123|pw@/);
});

test("tracedFetch: the requested address in Chromium's words is its traced form, with no name or password, whatever they hold, in the trace and in the error the plugin gets (addr-pass-next)", async () => {
  const store = createMemoryStore();
  // Chromium refuses an address with a name or password in it and quotes it whole (as parsed; one that doesn't parse, as given); WebKit's words hold none.
  const chromium = tracedFetch(store, 'trip-1', { tool: 'a-plugin' }, async (url) => {
    let parsed = null;
    try { parsed = new URL(String(url)).href; } catch { /* as given */ }
    throw new TypeError(parsed ? `Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: ${parsed}` : `Failed to execute 'fetch' on 'Window': Failed to parse URL from ${url}`);
  });
  // Made here: a written one would read as a leaked password. A raw @ in it, a / or # that stops it parsing, a short one, a name that is a word of the address.
  const at = (/** @type {string} */ info, /** @type {string} */ rest) => `https://${info}@${rest}`;
  const cases = [[['traveller', 'hunter2long'].join(':'), 'hunter2long'], [['ann', 'P@ss-word'].join(':'), 'ss-word'], [['ann', 'pa/ss#word'].join(':'), 'ss#word'],
    [['a', 'b9'].join(':'), 'a:b9'], ['tok-12345678', 'tok-12345678'], [['api', 'x7'].join(':'), 'api:x7']];
  for (const [info, part] of cases) {
    await assert.rejects(chromium(at(info, 'api.example.com/x')), (/** @type {any} */ e) => !`${e.message} ${e.shown ?? ''} ${JSON.stringify(e.said ?? {})}`.includes(part), info);
  }
  const evs = await store.tx(['events'], 'readonly', (t) => t.listEvents('trip-1', { types: ['net.request'] }));
  assert.equal(evs.length, cases.length);
  for (const [, part] of cases) assert.ok(!JSON.stringify(evs).includes(part), part);
  assert.equal(evs[0].data.error, "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://api.example.com/x", 'the rest of the words are kept, the address as traced');
  assert.equal(evs[2].data.url, 'https://«key»', "an address that doesn't parse and may hold a password keeps only its scheme");
  // An address with no name or password keeps the engine's words as they are, quoted as given or as parsed; one that doesn't parse with an @ in
  // its path keeps only its scheme (no wrong host, no password).
  const plain = tracedFetch(store, 'trip-2', { tool: 'a-plugin' }, async (url) => { throw new TypeError(`Failed to fetch ${new URL(String(url)).href} and https://api.example.com:8443/x`); });
  await assert.rejects(plain('https://api.example.com'), (/** @type {any} */ e) => e.message.includes('(Failed to fetch https://api.example.com/ and https://api.example.com:8443/x)'));
  const odd = tracedFetch(store, 'trip-3', { tool: 'a-plugin' }, async (url) => { throw new TypeError(`Failed to parse URL from ${url}`); });
  await assert.rejects(odd('https://exa mple.com/users/john@example.com'));
  const [o] = await store.tx(['events'], 'readonly', (t) => t.listEvents('trip-3', { types: ['net.request'] }));
  assert.deepEqual([o.data.url, o.data.error], ['https://«key»', 'Failed to parse URL from https://«key»']);
});

test("tracedFetch: a request called off with a reason says that reason in the trace, whatever the browser's words; a stop with none keeps them", async () => {
  const store = createMemoryStore();
  // As WebKit does: the same words for any abort, whatever the signal's reason.
  const webkit = tracedFetch(store, 'trip-1', { tool: 'nearby' }, (_url, init) => new Promise((_, reject) => {
    const no = () => reject(new DOMException('Fetch is aborted', 'AbortError'));
    if (init?.signal?.aborted) no();
    else init?.signal?.addEventListener('abort', no, { once: true });
  }));
  /** @param {AbortSignal} signal @param {() => void} [stop] */
  const off = async (signal, stop) => {
    const asked = webkit('https://a.test/', { signal });
    stop?.();
    await assert.rejects(asked, { name: 'AbortError' });
  };
  const raced = new AbortController();
  await off(raced.signal, () => raced.abort(Object.assign(new Error('Stopped: the other Overpass server answered first.'), { name: 'AbortError' })));
  const late = AbortSignal.timeout(5);
  await off(late);
  const user = new AbortController();
  await off(user.signal, () => user.abort());
  const evs = await store.tx(['events'], 'readonly', (t) => t.listEvents('trip-1', { types: ['net.request'] }));
  assert.deepEqual(evs.map((e) => [e.data.status, e.data.error]), [
    [0, 'Stopped: the other Overpass server answered first.'],
    [0, late.reason.message],
    [0, 'Fetch is aborted'],
  ]);
});

test('tracedFetch: no secret annai keeps reaches the trace, whatever its parameter is called or wherever it sits', async () => {
  const store = createMemoryStore();
  await store.tx(['secrets'], 'readwrite', async (t) => {
    await t.putSecret('plugin:weather:key', 'WXSECRET9876');
    await t.putSecret('llm:ep-1', 'sk-ant-LLMSECRET42');
  });
  const ok = tracedFetch(store, 'sys', { tool: 'plugin:weather' }, async () => new Response('ok'));
  await ok('https://api.weather.test/v1/WXSECRET9876/forecast?appid=WXSECRET9876&q=big+sur');
  await ok('https://x.test/?note=sk-ant-LLMSECRET42');
  await ok('not an address ?appid=WXSECRET9876');
  const failing = tracedFetch(store, 'sys', { tool: 'plugin:weather' }, async () => { throw new TypeError('Failed to fetch https://a.test/?k=WXSECRET9876'); });
  // The error the tool sees (and Shiori reads) holds no secret either.
  await assert.rejects(failing('https://a.test/?k=WXSECRET9876'), (/** @type {any} */ e) => /a\.test/.test(e.message) && !/WXSECRET9876/.test(e.message));
  const evs = await store.tx(['events'], 'readonly', (t) => t.listEvents('sys', { types: ['net.request'] }));
  assert.equal(evs.length, 4);
  assert.doesNotMatch(JSON.stringify(evs), /WXSECRET9876|LLMSECRET42/);
  assert.match(evs[0].data.url, /q=big\+sur/);
});

test("tracedFetch: when the keys annai keeps can't be read, a request's record keeps its scheme and no host, path or error words, and the tool's error names no host and has no browser words", async () => {
  const store = createMemoryStore();
  await store.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:weather:key', 'WXSECRET9876'));
  await store.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:host:key', 'HOSTKEY7654321'));
  const back = keysUnread(store);
  const ok = tracedFetch(store, 'sys', { tool: 'plugin:weather' }, async () => new Response('ok'));
  await ok('https://api.weather.test/v1/WXSECRET9876/forecast?q=big+sur');
  const failing = tracedFetch(store, 'sys', { tool: 'plugin:weather' }, async () => { throw new TypeError('Failed to fetch https://api.weather.test/?k=WXSECRET9876'); });
  const e = await failing('https://api.weather.test/?k=WXSECRET9876').catch((/** @type {any} */ x) => x);
  assert.equal(e.message, "annai couldn't reach the address. Is the device offline, or the server down?");
  assert.deepEqual(e.said, { code: 'unreachable', where: 'the address' });
  assert.equal(e.cause, undefined, 'no browser words');
  // A stored key can be the host's own name (a provider's per-account address): neither the trace nor the tool's error, which Shiori reads, may show it.
  const named = await tracedFetch(store, 'sys', { tool: 'plugin:weather' }, async () => { throw new TypeError('Failed to fetch'); })('https://HOSTKEY7654321.weather.test/forecast').catch((/** @type {any} */ x) => x);
  assert.equal(named.message, "annai couldn't reach the address. Is the device offline, or the server down?");
  assert.doesNotMatch(JSON.stringify([named.message, named.said, named.shown]), /hostkey|weather\.test/i);
  // A key handed over to blank (in an address being tried) is still blanked, in the host too.
  await tracedFetch(store, 'sys', { tool: 'plugins', blank: ['TRIEDKEY55'] }, async () => new Response('ok'))('https://TRIEDKEY55.example.test/x');
  back();
  const evs = await store.tx(['events'], 'readonly', (t) => t.listEvents('sys', { types: ['net.request'] }));
  assert.deepEqual(evs.map((x) => [x.data.url, x.data.error]), [
    ['https://«key»/«key»', undefined],
    ['https://«key»/«key»', "The request failed. (annai couldn't check its error message for keys, so it is not kept.)"],
    ['https://«key»/«key»', "The request failed. (annai couldn't check its error message for keys, so it is not kept.)"],
    ['https://«key»/«key»', undefined],
  ]);
  assert.doesNotMatch(JSON.stringify(evs), /HOSTKEY7654321|weather\.test/i);
});

test("tracedFetch: with the keys readable, a host that is a stored key is named as the address in the tool's error, not as its blank read back", async () => {
  const store = createMemoryStore();
  await store.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:host:key', 'HOSTKEY7654321'));
  const e = await tracedFetch(store, 'sys', { tool: 'plugin:weather' }, async () => { throw new TypeError('Failed to fetch'); })('https://HOSTKEY7654321.weather.test/forecast').catch((/** @type {any} */ x) => x);
  assert.equal(e.said.where, 'the address');
  assert.doesNotMatch(JSON.stringify([e.message, e.said, e.shown]), /hostkey|xn--/i);
});

test("tracedFetch: with the keys unread, an address that is no address keeps nothing of itself either", async () => {
  const store = createMemoryStore();
  await store.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:weather:key', 'WXSECRET9876'));
  const back = keysUnread(store);
  await tracedFetch(store, 'sys', { tool: 'plugin:weather' }, async () => new Response('ok'))('not an address ?appid=WXSECRET9876');
  back();
  const evs = await store.tx(['events'], 'readonly', (t) => t.listEvents('sys', { types: ['net.request'] }));
  assert.deepEqual(evs.map((x) => x.data.url), ['«key»']);
});

test('tracedFetch: a secret is blanked however the address encodes it (encoding differences)', async () => {
  const store = createMemoryStore();
  const key = 'Ab+c/d e=fGh~Xy9';
  await store.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:x:key', key));
  await store.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:y:key', 'SubDomainKey77'));
  const ok = tracedFetch(store, 'sys', { tool: 'plugin:x' }, async () => new Response('ok'));
  const q = new URLSearchParams({ x: key }).toString().slice(2); // form encoding: the space as "+"
  await ok(`https://a.test/?x=${q}&q=fine`);
  await ok(`https://a.test/p/${encodeURIComponent(key).replace(/%2B/g, '%2b')}/end`); // lower-case hex
  await ok(`https://a.test/p/${key.replace(/ /g, '%20')}`); // left to the parser to encode
  await ok('https://SubDomainKey77.api.test/v1');
  await ok(`https://a.test/#${encodeURIComponent(key)}`);
  const evs = await store.tx(['events'], 'readonly', (t) => t.listEvents('sys', { types: ['net.request'] }));
  const all = JSON.stringify(evs.map((e) => e.data.url));
  for (const form of [key, encodeURIComponent(key), q, 'subdomainkey77', 'SubDomainKey77', 'Ab%2bc', 'Ab+c/d', 'c%2Fd']) {
    assert.equal(all.toLowerCase().includes(form.toLowerCase()), false, `${form} in ${all}`);
  }
  assert.match(evs[0].data.url, /q=fine/);
});

test('tracedFetch: fails closed when any decoding of the traced address could still show a secret (parser differences)', async () => {
  const store = createMemoryStore();
  const key = 'a b|c/d-SECRET`x';
  await store.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:x:key', key));
  await store.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:y:key', 'BACKSLASH99'));
  const ok = tracedFetch(store, 'sys', { tool: 'plugin:x' }, async () => new Response('ok'));
  await ok(`https://a.test/p/${key}/end?q=1`);
  await ok('https://a.test\\p\\BACKSLASH99\\x');
  const failing = tracedFetch(store, 'sys', { tool: 'plugin:x' }, async () => { throw new TypeError(`Failed: a%20b|c/d-SECRET%60x`); });
  await assert.rejects(failing('https://a.test/'), (/** @type {any} */ e) => e.message === "annai couldn't reach a.test. Is the device offline, or the server down?");
  const evs = await store.tx(['events'], 'readonly', (t) => t.listEvents('sys', { types: ['net.request'] }));
  const squash = (/** @type {string} */ s) => s.toLowerCase().replace(/[\s/\\]+/g, '');
  for (const e of evs) {
    const seen = [e.data.url, e.data.error ?? ''].flatMap((t) => { const v = [t]; try { v.push(decodeURIComponent(t), decodeURIComponent(t.replace(/\+/g, ' '))); } catch { /* as is */ } return v; });
    for (const s of [key, 'BACKSLASH99']) assert.equal(seen.some((t) => squash(t).includes(squash(s))), false, `${s} in ${JSON.stringify(e.data)}`);
  }
  assert.match(evs[0].data.url, /^https:\/\/a\.test\//);
});

// userinfo-fix1: what the first review of userinfo-next found. Fake values only: alice, s3cret, hunter2x and the like.

test("an address's name and password are blanked in every form the URL standard reads as one, with a # or ^ or a raw @ in them; mailto stays, and a scheme that only ends in mailto does not (userinfo-fix1)", async () => {
  const blanked = [
    // After a special scheme any slashes and backslashes (one or more); after another scheme two or more.
    ['https:///alice:s3cret@nas.example/dav/', 'https:///«key»@nas.example/dav/'],
    ['https:\\\\alice:s3cret@nas.example/dav/', 'https:\\\\«key»@nas.example/dav/'],
    ['https:/\\alice:s3cret@nas.example/dav/', 'https:/\\«key»@nas.example/dav/'],
    ['https:/alice:s3cret@nas.example/dav/', 'https:/«key»@nas.example/dav/'],
    ['ws:/alice:s3cret@nas.example/live', 'ws:/«key»@nas.example/live'],
    ['{"error":"Cannot reach https:\\/\\/alice:s3cret@nas.example\\/dav"}', '{"error":"Cannot reach https:\\/\\/«key»@nas.example\\/dav"}'],
    ['sftp://alice:s3cret@nas.example/', 'sftp://«key»@nas.example/'],
    ['sftp:///alice:s3cret@nas.example/', 'sftp:///«key»@nas.example/'],
    // Characters Chromium and Firefox quote whole in a password.
    ["Failed to execute 'fetch' on 'Window': Failed to parse URL from https://alice:Pa#ss@nas.example/dav/", "Failed to execute 'fetch' on 'Window': Failed to parse URL from https://«key»@nas.example/dav/"],
    ["Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://alice:Pa^ss@nas.example/dav/", "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://«key»@nas.example/dav/"],
    // A raw @ in the name (an e-mail address as the user, ftp's old way), no name (redis), the sub-delimiters and a percent-encoded name.
    ['ftp://alice@mail.example:s3cret@ftp.example/', 'ftp://«key»@ftp.example/'],
    ['redis://:s3cret@cache.example:6379/0', 'redis://«key»@cache.example:6379/0'],
    ["https://us,er:p!$&'()*+,;=@nas.example/", 'https://«key»@nas.example/'],
    ['https://alice%40mail.example:s3%2Fcret@nas.example/', 'https://«key»@nas.example/'],
    // Where it stands: a stack line, two addresses, an address inside another's query.
    ['    at fetch (https://alice:s3cret@nas.example/app.js:10:5)', '    at fetch (https://«key»@nas.example/app.js:10:5)'],
    ['https://alice:s3cret@a.example/ then https://bob:hunter2x@b.example/', 'https://«key»@a.example/ then https://«key»@b.example/'],
    ['https://proxy.example/get?url=https://alice:s3cret@nas.example/x', 'https://proxy.example/get?url=https://«key»@nas.example/x'],
    // mailto stays; a scheme that only ends in those letters is a scheme like any other.
    ['mailto://alice:s3cret@hotel.example', 'mailto://alice:s3cret@hotel.example'],
    ['Write to (mailto://info@hotel.example) or "MAILTO://info@hotel.example"', 'Write to (mailto://info@hotel.example) or "MAILTO://info@hotel.example"'],
    ['xmailto://alice:s3cret@nas.example/x', 'xmailto://«key»@nas.example/x'],
    ['x-mailto://alice:s3cret@nas.example/x', 'x-mailto://«key»@nas.example/x'],
    ['2mailto://alice:s3cret@nas.example/x', '2mailto://«key»@nas.example/x'],
  ];
  for (const [text, want] of blanked) {
    assert.equal(await withoutSecrets(store, text), want, text);
    assert.deepEqual(await withoutSecretsIn(store, { text }), { text: want }, text);
  }
});

test("a site and a mail address that meet without a space keep both: an unquoted CSV row, ';', '+', ')(', a form body, a redirect link with a later @, a markdown link and mailto (userinfo-fix1)", async () => {
  const kept_ = [
    'Ryokan Sakura,https://ryokan-sakura.example,ryokansakura@gmail.com,+81 75 123 4567',
    'Hotel Sakura,https://hotel.example,info@hotel.example',
    'https://hotel.example;info@hotel.example and https://hotel.example+info@hotel.example',
    'Hotel Sakura (https://hotel.example)(info@hotel.example) [Hotel Sakura](https://hotel.example),info@hotel.example',
    'url=https://hotel.example&email=info@hotel.example',
    'https://www.google.com/url?q=https://hotel.example&sa=D&usg=x@y',
    'https://translate.google.com/translate?u=https://hotel-sakura.example&email=info@hotel-sakura.example and https://share.example/intent?url=https://hotel-sakura.example&via=@tokyotrails',
    '"Hotel Sakura","https://hotel.example","info@hotel.example"',
    '{"url":"https://hotel.example","email":"info@hotel.example"}',
    'URL:https://hotel.example\nEMAIL:info@hotel.example',
    '<https://hotel.example> <info@hotel.example> • https://hotel.example • info@hotel.example',
    '網址：https://hotel.example　信箱：info@hotel.example 홈페이지https://hotel.example이메일info@hotel.example เว็บไซต์https://hotel.exampleอีเมลinfo@hotel.example',
    'Check-in from 15:00; see https://hotel.example:8443/checkin or mail front@hotel.example, and https://hotel.example:8443 info@hotel.example',
    'Score 3:/2 or 5:\\4, C:\\Users\\bob\\notes.txt and D:\\mail\\info@hotel.example; use https: for secure sites, https:// then the name, http:info@hotel.example',
    'git@github.com:org/repo.git and file:///home/bob/readme.txt',
  ];
  for (const text of kept_) assert.equal(await withoutSecrets(store, text), text, text);
});

test("crafted text of 1 MiB is read in linear time: every start of the shape reads to the next slash at most (userinfo-fix1)", async () => {
  const big = 1 << 20;
  const crafted = {
    'a run, no @': `://${'a'.repeat(big)}`,
    'many @ in one run': `://${'a@'.repeat(big / 2)}`,
    'many starts': '://'.repeat(big / 3),
    'colons': `://${':'.repeat(big)}`,
    'runs of 30 and a space': `://${'a'.repeat(30)} `.repeat(big / 34),
    'colon runs': `://${':'.repeat(30)}/`.repeat(big / 34),
    'name, many colons, no @': `://${'a'.repeat(big / 2)}:${'b:'.repeat(big / 4)}`,
    'name of @s, then a colon': `://${'a@'.repeat(big / 4)}:${'b'.repeat(big / 2)}`,
    'slashes': `:${'/'.repeat(big)}`,
    'backslashes after a special scheme': `https:${'\\'.repeat(big)}`,
    'special scheme starts': 'https:/'.repeat(big / 7),
    'mailto starts': 'mailto://a'.repeat(big / 10),
  };
  // Measured here (2026-12-13, userinfo-fix3): 7 to 45 ms for each text; for each address 1 to 167 ms (a nested address is read through URL,
  // URLSearchParams and four decodings), and each doubling of an address from 2 to 16 MiB about doubles its time (0.2 s to 2.5 s). A quadratic
  // reading of 1 MiB takes minutes, so five seconds each (30x the slowest) fails only that, and not a busy machine.
  for (const [label, text] of Object.entries(crafted)) {
    const started = performance.now();
    await withoutSecrets(store, text);
    assert.ok(performance.now() - started < 5000, label);
  }
  // The trace's address, as given: a run of slashes with no @, a query of nested addresses, a path of starts.
  for (const [label, url] of Object.entries({
    'slashes': `https:${'/'.repeat(big)}`,
    'backslashes': `https:${'\\'.repeat(big)}`,
    'a nest in a query': `https://p.example/?u=${'https%3A%2F%2Fa%3Ab'.repeat(big / 20)}`,
    'starts in a path': `https://p.example/${'://a:b/'.repeat(big / 7)}`,
    'unparsable, a late at sign': `https:${'a'.repeat(big)}:x@`,
    'unparsable, no scheme, a late at sign': `//${'a'.repeat(big)}@`,
    'unparsable, white space and a scheme': `${' '.repeat(big)}https:a@`,
  })) {
    const started = performance.now();
    traceUrl(url, []);
    assert.ok(performance.now() - started < 5000, label);
  }
});

test("a whole address a plugin keeps as a secret, name and password in it, is blanked whole in the engines' sentences: the kept secrets go before the shapes; a kept password alone takes the name with it (userinfo-fix1)", async () => {
  const whole = 'https://alice:s3cret@cal.example/private-9f2c7a1b44aa/basic.ics';
  const kept = createMemoryStore();
  await kept.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:cal:address', whole));
  const said = [
    [`Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: ${whole}`, "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: «key»"],
    [`Failed to construct 'Request': Request cannot be constructed from a URL that includes credentials: ${whole}`, "Failed to construct 'Request': Request cannot be constructed from a URL that includes credentials: «key»"],
    // The same name and password, another path: only the shape knows it.
    ["Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://alice:s3cret@cal.example/other", "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://«key»@cal.example/other"],
  ];
  for (const [text, want] of said) {
    assert.equal(await withoutSecrets(kept, text), want, text);
    assert.deepEqual(await withoutSecretsIn(kept, { line: { name: 'tool cal_feed', message: text } }), { line: { name: 'tool cal_feed', message: want } }, text);
  }
  // A kept password alone, or a kept name alone (a token): what is left of the address goes with it, whichever is unknown.
  const parts = createMemoryStore();
  await parts.tx(['secrets'], 'readwrite', async (t) => { await t.putSecret('plugin:nas:password', 'hunter2x-9f2c'); await t.putSecret('plugin:nas:token', 'ghp_abc123DEF456'); });
  assert.equal(await withoutSecrets(parts, "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://alice:hunter2x-9f2c@nas.example/dav/"), "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://«key»@nas.example/dav/");
  assert.equal(await withoutSecrets(parts, "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://ghp_abc123DEF456:x-oauth@github.com/org/repo.git"), "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://«key»@github.com/org/repo.git");
});

test("traceUrl: an address a plugin keeps whole, name and password in it, is never traced in part; an address nested in another's path or query, raw or encoded, leaves only its host (userinfo-fix1)", async () => {
  const whole = 'https://alice:s3cret@cal.example/private-9f2c7a1b44aa/basic.ics';
  assert.equal(traceUrl(whole, [whole]), 'https://«key»');
  assert.equal(traceUrl('https://cal.example/private-9f2c7a1b44aa/basic.ics', ['https://cal.example/private-9f2c7a1b44aa/basic.ics']), '«key»', 'kept without its name: as before');
  assert.equal(traceUrl('https://alice:hunter2x-9f2c@nas.example/dav/', ['hunter2x-9f2c']), 'https://nas.example/dav/', 'a kept password alone: dropped with the name, the rest as before');
  const nested = 'https://alice:s3cret@cal.example/x';
  for (const url of [
    `https://proxy.example/get?url=${encodeURIComponent(nested)}`, // encoded once, as a query value is
    `https://proxy.example/get?url=${encodeURIComponent(encodeURIComponent(nested))}`, // and twice
    `https://proxy.example/get?url=${nested}`,
    `https://r.jina.ai/${nested}`, // raw in the path, across its segments
    `https://proxy.example/${encodeURIComponent(nested)}/x`, // encoded in a segment
    `https://proxy.example/get?url=${encodeURIComponent('https:\\\\alice:s3cret@cal.example/x')}`,
  ]) assert.equal(traceUrl(url, []), `https://${new URL(url).host}/«key»`, url);
  // Not nested: a plain address in a query, a mail address, a map's @, a handle.
  for (const url of ['https://proxy.example/get?next=https%3A%2F%2Fhotel.example%2F&q=info%40hotel.example', 'https://www.google.com/maps/place/Tokyo+Station/@35.68,139.76,17z/data=!3m1',
    'https://mastodon.social/@tokyotrails', 'https://hotel.example/book?mail=info%40hotel.example']) assert.equal(traceUrl(url, []), url, url);
  // Unparsable: the forms it may be written in keep only the scheme; a relative address with an address in it only its part before the query, if that holds none.
  assert.equal(traceUrl('https:/alice:s3cret@nas.example:99999/', []), 'https://«key»');
  assert.equal(traceUrl('https:\\\\alice:s3cret@nas.example:99999/', []), 'https://«key»');
  assert.equal(traceUrl('/go/https://alice:s3cret@cal.example/x?y=1', []), '«key»');
  assert.equal(traceUrl('/go/hotel?y=1', []), '/go/hotel');
});

test("tracedFetch: a kept address with a name and password, and an address nested in another's query, reach no net.request line and no thrown words (userinfo-fix1)", async () => {
  const whole = 'https://alice:s3cret@cal.example/private-9f2c7a1b44aa/basic.ics';
  const kept = createMemoryStore();
  await kept.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:cal:address', whole));
  const lines = () => kept.tx(['events'], 'readonly', (x) => x.listEvents(SYS, { types: ['net.request'] }));
  const refuse = async (/** @type {string} */ url) => { throw new TypeError(`Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: ${url}`); };
  const e = await tracedFetch(kept, SYS, { tool: 'plugin:cal' }, refuse)(whole).catch((x) => x);
  // "Is the device offline, or the server down?" is annai's one sentence for any fetch that fails with no answer (answer.js 'unreachable'): offline, CORS, a bad
  // address and a refused name and password reject alike, with a TypeError annai can't tell apart; the engine's words in the brackets say which.
  assert.equal(e.message,"annai couldn't reach the address (Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://«key»). Is the device offline, or the server down?");
  // An engine that can't parse the request quotes it as given, the address inside it encoded as the query wrote it.
  const nested = `https://proxy.example:99999/get?url=${encodeURIComponent('https://alice:hunter2x@nas.example/x')}`;
  const e2 = await tracedFetch(kept, SYS, { tool: 'plugin:cal' }, async (/** @type {string} */ url) => { throw new TypeError(`Failed to parse URL from ${url}`); })(nested).catch((x) => x);
  // An address that doesn't parse and holds another's name and password (here in its query, encoded) is traced as nothing (userinfo-fix2: checked whole, before it is cut at the query).
  assert.equal(e2.message, "annai couldn't reach the address (Failed to parse URL from «key»). Is the device offline, or the server down?");
  const seen = await lines();
  assert.deepEqual(seen.map((l) => [l.data.url, l.data.error]), [
    ['https://«key»', "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://«key»"],
    ['«key»', 'Failed to parse URL from «key»'],
  ]);
  assert.equal(JSON.stringify(seen).includes('private-9f2c7a1b44aa'), false);
  assert.equal(JSON.stringify(seen).includes('hunter2x'), false);
});

test("the model-call trace blanks what it quotes by shape too, as net.js does, though it registers no key of its own: an error quoting an address it was never handed, a logged address whose password is under 4 characters, a password with an @ in it (userinfo-fix1)", async () => {
  const kept = createMemoryStore();
  const trace = modelTrace(kept, SYS);
  const base = { endpoint: 'e', model: 'm', providerModel: 'm', status: 0, ms: 1, firstMs: null, outcome: 'error', usage: {} };
  // build() threw before the address was set (it is still "<type>:"): the browser's sentence quotes an address the trace was never handed.
  await trace.request({ ...base, url: 'chat-completions:', error: "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://alice:s3cret@api.example/v1" });
  // The logged address holds a password of 2 characters, which the trace's own list of secrets (4 and more) keeps no note of.
  await trace.request({ ...base, url: 'https://api:x7@host.example/v1', error: "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://api:x7@host.example/v1" });
  // A password with an @ in it, and an address that doesn't parse: the last @ ends the name and password.
  await trace.request({ ...base, url: 'https://alice:p@ss@llm.example:99999/v1', error: 'Invalid endpoint https://alice:p@ss@llm.example:99999/v1' });
  await trace.request({ ...base, url: 'https://llm.example/v1', error: 'Failed to fetch https://bob:hunter2x@cdn.example/x' });
  await trace.upload({ endpoint: 'e', url: 'https://alice:p@ss@llm.example:99999/files', status: 0, ms: 1, error: 'Failed to fetch https://alice:p@ss@llm.example:99999/files' });
  await trace.live({ why: 'closed by https://alice:s3cret@host.example/live', code: 1006 });
  await trace.turn({ role: 'main', level: 'off', answeredBy: null, attempts: [{ model: 'm', name: 'M', outcome: 'error', ms: 1, error: 'refused https://alice:s3cret@api.example/v1' }], usage: {}, cost: 0 }, 'ok', '');
  const seen = await kept.tx(['events'], 'readonly', (x) => x.listEvents(SYS, {}));
  assert.deepEqual(seen.filter((e) => e.type === 'net.request').map((e) => [e.data.url, e.data.error]), [
    ['null', "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://«key»@api.example/v1"],
    ['https://host.example/v1', "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://«key»@host.example/v1"],
    ['https://«key»', 'Invalid endpoint https://«key»@llm.example:99999/v1'], // unparsable, and may hold a name and password: only its scheme (userinfo-fix2)
    ['https://llm.example/v1', 'Failed to fetch https://«key»@cdn.example/x'],
    ['https://«key»', 'Failed to fetch https://«key»@llm.example:99999/files'],
  ]);
  assert.equal(seen.find((e) => e.type === 'live.session')?.data.why, 'closed by https://«key»@host.example/live');
  assert.equal(seen.find((e) => e.type === 'model.turn')?.data.attempts[0].error, 'refused https://«key»@api.example/v1');
  assert.equal(/s3cret|hunter2x|x7@|p@ss|ss@/.test(JSON.stringify(seen)), false);
});

test("a third-party plugin's start failure holds no password where it is made: the error itself, so every card, toast and line made from it, and the note when the keys can't be read (userinfo-fix1)", async () => {
  const { host, registry, store: kept } = await hostKit({ log: (ev) => log(ev) });
  /** @type {(ev: any) => unknown} */
  let log = () => undefined;
  log = secretFreeLog(kept, SYS);
  const address = 'https://alice:s3cret@nas.example/dav/';
  await host.install(codePlugin('nas', `return fetch(${JSON.stringify(address)}).then(() => undefined);`));
  const real = globalThis.fetch;
  globalThis.fetch = async (/** @type {any} */ url) => { throw new TypeError(`Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: ${url}`); };
  try {
    const err = await host.start('nas').then(() => null, (/** @type {any} */ e) => e);
    assert.ok(err, 'its start failed');
    assert.match(err.message, /^nas: starting failed: Failed to execute 'fetch' on 'Window': .*: https:\/\/«key»@nas\.example\/dav\/$/);
    assert.match(err.shown, /^Starting failed: .*: https:\/\/«key»@nas\.example\/dav\/\.?$/);
    const { cards } = startCards([{ id: 'nas', error: err }], { name: () => 'Nas', taken: true });
    assert.equal(cards.length, 1);
    assert.match(cards[0].body, /https:\/\/«key»@nas\.example\/dav\//);
    assert.equal(JSON.stringify([err.message, err.shown, err.en, cards]).includes('s3cret'), false);
    // The line in Trace was blanked already (it is written a moment after the start fails: its one line is waited for); nothing of it changes.
    /** @type {any[]} */
    let lines = [];
    for (let i = 0; i < 50 && !lines.length; i++) {
      await new Promise((r) => setTimeout(r, 10));
      lines = await kept.tx(['events'], 'readonly', (x) => x.listEvents(SYS, { types: ['plugin.error'] }));
    }
    assert.equal(lines.length, 1);
    assert.match(lines[0].data.message, /https:\/\/«key»@nas\.example\/dav\/$/);
    assert.equal(JSON.stringify(lines).includes('s3cret'), false);
    // The keys can't be read: the note, in the screens' words, not the plugin's.
    const back = keysUnread(kept);
    try {
      const again = await host.start('nas').then(() => null, (/** @type {any} */ e) => e);
      assert.equal(again.shown, "annai couldn't check this message for keys, so it is not shown.");
      assert.equal(again.message.includes('s3cret'), false);
    } finally {
      back();
    }
  } finally {
    globalThis.fetch = real;
  }
  assert.ok(registry.entries('tool').length === 0);
});

test("a third-party search provider's ready() says why in words blanked as its rows are, so Settings → Tools shows no password (userinfo-fix1)", async () => {
  const { host, registry } = await hostKit();
  await host.install(codePlugin('nas-search', "annai.register('search', { id: 'nas-search', name: 'NAS', ready: async () => ({ ok: false, why: 'refused https://alice:s3cret@nas.example/search', shown: 'Refused: https://alice:s3cret@nas.example/search' }), search: async () => [] });"));
  await host.start('nas-search');
  const provider = registry.entries('search').find((e) => e.item.id === 'nas-search')?.item;
  assert.deepEqual(await provider.ready(), { ok: false, why: 'refused https://«key»@nas.example/search', shown: 'Refused: https://«key»@nas.example/search' });
});

// userinfo-fix2: what the first re-review of userinfo-next found. Fake values only: alice, s3cret, p/ss and the like.

test("the model-call trace keeps a reply, its reasoning and its parts as the model gave them, a key of the call apart, so the conversation rebuilt from them loads as it was; an error, an address and a citation are blanked by shape (userinfo-fix2)", async () => {
  const info = { role: 'main', level: 'off', answeredBy: 'm', attempts: [{ model: 'm', name: 'M', outcome: 'ok', ms: 1 }], usage: {}, cost: 0, tag: TALK_TAG, wake: 'w1', endLogged: true };
  /** @type {Record<string, any[]>} */
  const cases = {
    'a reply that writes ssh://git@host': [{ type: 'text', text: 'Clone it with git clone ssh://git@github.com/org/repo.git' }],
    'a tool call whose input holds a name alone': [{ type: 'tool_call', id: 'c1', name: 'show', input: { text: 'The feed is webcal://alice@cal.example/feed.ics' } }],
    'signed reasoning that mentions an address with a name': [{ type: 'reasoning', text: 'The user gave ftp://anonymous@ftp.example/pub, I should fetch it.', signature: 'c2lnbmVk', model: 'claude-x' }, { type: 'text', text: 'ok' }],
    // Each of these a shape would have rewritten across a JSON escape (the quote or the line break after it), so that JSON.parse threw.
    'a quoted presigned link in a text part': [{ type: 'text', text: 'Your voucher: "https://bucket.s3.amazonaws.example/voucher.pdf?X-Amz-Expires=300&X-Amz-Signature=0a1b2c3d4e5f" (valid 5 minutes).' }],
    'a tool call whose HTML holds a presigned link in an attribute': [{ type: 'tool_call', id: 'c2', name: 'show', input: { html: '<a href="https://bucket.s3.amazonaws.example/voucher.pdf?X-Amz-Signature=0a1b2c3d4e5f">Voucher</a>' } }],
    'a presigned link, then a new line': [{ type: 'text', text: 'Voucher: https://bucket.s3.amazonaws.example/v.pdf?X-Amz-Signature=0a1b2c3d4e5f\nCheck-in is at 15:00.' }],
    'an address and slashes at a line end, a mail address on the next': [{ type: 'text', text: 'Website: https://\ninfo@hotel.example' }],
    'a SigV4 header that ends the text': [{ type: 'text', text: 'Send Authorization: AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261213/us-east-1/s3/aws4_request' }],
    'an address with a name and password the model typed': [{ type: 'text', text: 'It said https://alice:s3cret@nas.example/dav/ was refused.' }],
  };
  for (const [label, parts] of Object.entries(cases)) {
    const kept = createMemoryStore();
    const text = parts.filter((x) => x.type === 'text').map((x) => x.text).join('');
    await modelTrace(kept, 'trip-1').turn(info, text, 'Thinking of ssh://git@github.com/org/repo.git', parts);
    const [turn] = await kept.tx(['events'], 'readonly', (t) => t.listEvents('trip-1', { types: ['model.turn'] }));
    const stored = await storedTexts(kept, turn);
    assert.equal(stored.parts, JSON.stringify(parts), label);
    assert.equal(stored.reply, text || undefined, label); // no text, none kept
    assert.equal(stored.reasoning, 'Thinking of ssh://git@github.com/org/repo.git', label);
    const talk = await Transcript.load(kept, 'trip-1');
    assert.deepEqual(talk.messages.at(-1)?.parts, parts, label);
  }
  // The call's own key is blanked in all three, and the parts are still JSON.
  const kept = createMemoryStore();
  const trace = modelTrace(kept, 'trip-1');
  trace.secret('sk-test-key-1234');
  /** @type {any[]} */
  const parts = [{ type: 'text', text: 'Your key is sk-test-key-1234, "quoted"\nnext line' }];
  await trace.turn({ ...info, attempts: [{ model: 'm', name: 'M', outcome: 'error', ms: 1, error: 'refused https://alice:s3cret@api.example/v1' }],
    citations: [{ url: 'https://reader:s3cret@docs.example.test/page', title: 'Docs at https://reader:s3cret@docs.example.test/' }, { url: 'https://docs.example.test/other', title: 'Other' }] },
  'Your key is sk-test-key-1234', 'sk-test-key-1234', parts);
  const [turn] = await kept.tx(['events'], 'readonly', (t) => t.listEvents('trip-1', { types: ['model.turn'] }));
  const stored = await storedTexts(kept, turn);
  assert.deepEqual([stored.reply, stored.reasoning], ['Your key is «key»', '«key»']);
  assert.deepEqual(JSON.parse(stored.parts), [{ type: 'text', text: 'Your key is «key», "quoted"\nnext line' }]);
  // An error and a citation quote what they were handed, not only what this call sent: blanked by shape.
  assert.equal(turn.data.attempts[0].error, 'refused https://«key»@api.example/v1');
  assert.deepEqual(turn.data.citations, [{ url: 'https://«key»@docs.example.test/page', title: 'Docs at https://«key»@docs.example.test/' }, { url: 'https://docs.example.test/other', title: 'Other' }]);
  assert.equal(JSON.stringify([turn.data, stored]).includes('s3cret'), false);
});

test("a third-party package whose skill can't be read at its start, storage failing with a DOMException (its message a getter only), keeps the storage error's own words on its start card, a credentialed address in them too: only a plugin's own error is blanked (userinfo-fix3)", async () => {
  const { host, ws } = await hostKit();
  await host.install(KIT());
  await host.stop('trail-kit').catch(() => {});
  const real = ws.readText.bind(ws);
  // annai's own error, not a plugin's: its words stay as the engine gave them, so a credentialed address in them is the proof that a blanking of every error would fail this.
  const words = 'Connection to Indexed Database server lost while reading https://alice:s3cret@nas.example/skills/SKILL.md. Refresh the page to try again';
  ws.readText = async (/** @type {any} */ scope, /** @type {any} */ path) => {
    if (String(path).endsWith('SKILL.md')) throw new DOMException(words, 'UnknownError');
    return real(scope, path);
  };
  const err = await host.start('trail-kit').then(() => null, (/** @type {any} */ e) => e);
  assert.ok(err instanceof DOMException, `rejected with the storage error itself, not ${err}`);
  assert.equal(err.message, words);
  const { cards } = startCards([{ id: 'trail-kit', error: err }], { name: () => 'Trail kit', taken: true });
  assert.equal(cards.length, 1);
  assert.match(cards[0].body, /Connection to Indexed Database server lost while reading https:\/\/alice:s3cret@nas\.example\/skills\/SKILL\.md\./);
});

test("traceUrl: an unparsable address with a scheme and an at sign anywhere keeps only its scheme, one with // and no scheme keeps nothing; ordinary relative addresses stay (userinfo-fix2)", () => {
  for (const [url, want] of [
    ['https:alice:s3cret@nas.example:99999/dav/', 'https://«key»'], // no slashes after the scheme
    ['ftp:alice:s3cret@nas.example:99999/', 'ftp://«key»'],
    [' https:alice:s3cret@nas.example:99999/dav/', 'https://«key»'], // the parser strips the space before it
    ['https://alice:p/ss@nas.example:99999/', 'https://«key»'],
    ['https://alice:p#ss@nas.example:99999/', 'https://«key»'],
    ['https://nas.example:99999/dav/?mail=info@hotel.example', 'https://«key»'], // an at sign anywhere: which one ends a name and password can't be told
    ['//alice:s3cret@nas.example/dav/', '«key»'], // no scheme
    ['\\\\alice:s3cret@nas.example/dav/', '«key»'],
    ['/\\alice:s3cret@nas.example/dav/', '«key»'],
    ['//hotel.example/page', '//hotel.example/page'],
    ['/go/hotel?y=1', '/go/hotel'],
  ]) assert.equal(traceUrl(url, []), want, url);
});

test("traceUrl: an address nested in another's path or query in the plain shape (a password with no slash), raw or encoded once or twice, leaves only its host; the address's own port and an at sign later in its query are not one (userinfo-fix3)", () => {
  const encoded = (/** @type {string} */ x) => encodeURIComponent(x);
  for (const url of [
    'https://api.example.test/cb?next=https://alice:s3cret@files.example.test/x',
    `https://api.example.test/cb?next=${encoded('https://alice:s3cret@files.example.test/x')}`,
    `https://api.example.test/cb?next=${encoded(encoded('https://alice:s3cret@files.example.test/x'))}`,
    `https://proxy.example/${encoded('https://alice:s3cret@files.example.test/x')}/x`,
    'https://r.jina.ai/https://alice:s3cret@nas.example/x',
  ]) assert.equal(traceUrl(url, []), `https://${new URL(url).host}/«key»`, url);
  // Not nested: the address's own port with an at sign later in its query, a nested address with a port and none, a name with no colon, a time.
  for (const url of [
    'https://hotel.example:8443/checkin?mail=info%40hotel.example',
    'https://hotel.example:8443/checkin?mail=info@hotel.example&t=12:30',
    'https://proxy.example/get?next=https%3A%2F%2Fhotel.example%3A8443%2Fx&q=1',
    'https://proxy.example/get?next=https%3A%2F%2Fhotel.example%2Fx%3Fa%3Db&mail=info%40hotel.example',
    'https://hotel.example/book?email=info@hotel.example&t=12:30',
    'https://www.google.com/maps/place/Tokyo+Station/@35.68,139.76,17z/data=!3m1',
  ]) {
    const traced = traceUrl(url, []);
    assert.equal(traced.includes('«key»'), false, url);
    assert.equal(traced.startsWith(new URL(url).origin + new URL(url).pathname), true, url);
  }
});

test("traceUrl keeps the path and query of ordinary addresses that hold a colon and a later @: a text-fragment link, searches with operators, a mail compose link, an archive link, a wiki template, a time (userinfo-fix3)", () => {
  for (const [url, want] of [
    ['https://hotel.example/contact#:~:text=Tel:%2003-1234,%20Email:%20info@hotel.example', 'https://hotel.example/contact'], // the fragment is never kept
    ['https://x.com/search?q=from:jreast%20since:2026-12-01%20@tokyometro', 'https://x.com/search?q=from%3Ajreast+since%3A2026-12-01+%40tokyometro'],
    ['https://www.google.com/search?q=site:reddit.com+inurl:wiki+%40tokyo', 'https://www.google.com/search?q=site%3Areddit.com+inurl%3Awiki+%40tokyo'],
    ['https://mail.google.com/mail/?view=cm&su=Re:Booking:123&to=info@hotel.example', 'https://mail.google.com/mail/?view=cm&su=Re%3ABooking%3A123&to=info%40hotel.example'],
    ['https://web.archive.org/web/2024/http://hotel.example:8080/contact?email=info@hotel.example', 'https://web.archive.org/web/2024/http://hotel.example:8080/contact?email=info%40hotel.example'],
    ['https://ja.wikipedia.org/wiki/Template:Infobox:Hotel?mail=info@hotel.example', 'https://ja.wikipedia.org/wiki/Template:Infobox:Hotel?mail=info%40hotel.example'],
    ['https://example.com/?time=T10:30:00&email=a@b.c', 'https://example.com/?time=T10%3A30%3A00&email=a%40b.c'],
  ]) assert.equal(traceUrl(url, []), want, url);
});

test("traceUrl blanks the value of a query name that is a short form of password: pw, pwd, psw, pswd, whatever the case (userinfo-fix3)", () => {
  for (const name of ['pw', 'pwd', 'psw', 'pswd', 'PWD', 'user_pwd', 'passwd']) {
    assert.equal(traceUrl(`https://nas.example/cgi?user=alice&${name}=hunter2`, []), `https://nas.example/cgi?user=alice&${name}=%C2%ABkey%C2%BB`, name);
  }
  // Not one: a name with none of those letters together.
  assert.equal(traceUrl('https://nas.example/cgi?user=alice&page=2&q=pa', []), 'https://nas.example/cgi?user=alice&page=2&q=pa');
});

test("tracedFetch: the words an engine gives for an address that doesn't parse and holds a name and password (no slashes after the scheme, no scheme, a slash in the password) hold no password, in the thrown words, the card's words and the net.request line (userinfo-fix3)", async () => {
  for (const [url, engines] of /** @type {[string, string][]} */ ([
    ['https:alice:s3cret@nas.example:99999/dav/', "Failed to execute 'fetch' on 'Window': Failed to parse URL from https:alice:s3cret@nas.example:99999/dav/"],
    // A page's engine resolves a scheme-relative address against its own, and quotes that.
    ['//alice:s3cret@nas.example/dav/', "Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: https://alice:s3cret@nas.example/dav/"],
    ['https://alice:p/ss@nas.example:99999/dav/', "Failed to execute 'fetch' on 'Window': Failed to parse URL from https://alice:p/ss@nas.example:99999/dav/"],
  ])) {
    const kept = createMemoryStore();
    const e = await tracedFetch(kept, SYS, { tool: 'plugin:nas' }, async () => { throw new TypeError(engines); })(url).catch((x) => x);
    const [line] = await kept.tx(['events'], 'readonly', (x) => x.listEvents(SYS, { types: ['net.request'] }));
    const all = JSON.stringify([e.message, e.shown, e.said, line.data]);
    assert.equal(/s3cret|p\/ss|alice/.test(all), false, `${url}: ${all}`);
    assert.match(e.message, /^annai couldn't reach /);
  }
});

test("the model-call trace traces an address that doesn't parse as traceUrl does: one that may hold a name and password keeps only its scheme, a slash or a # in the password too (userinfo-fix2)", async () => {
  const kept = createMemoryStore();
  const trace = modelTrace(kept, SYS);
  const base = { endpoint: 'e', model: 'm', providerModel: 'm', status: 0, ms: 1, firstMs: null, outcome: 'error', usage: {} };
  const urls = ['https://user:pa/ss@host.example/v1', 'https://user:pa#ss@host.example/v1', 'https://user:pa?ss@host.example/v1', 'https:user:pa@host.example:99999/v1', '//user:pa@host.example/v1'];
  for (const url of urls) await trace.request({ ...base, url });
  await trace.upload({ endpoint: 'e', url: 'https://user:pa/ss@host.example/files', status: 0, ms: 1 });
  const seen = await kept.tx(['events'], 'readonly', (x) => x.listEvents(SYS, { types: ['net.request'] }));
  assert.deepEqual(seen.map((e) => e.data.url), ['https://«key»', 'https://«key»', 'https://«key»', 'https://«key»', '«key»', 'https://«key»']);
  assert.equal(/user|pa\/ss|pa#ss|pa\?ss|:pa@/.test(JSON.stringify(seen)), false);
});

test("the model-call trace takes net.js's one list of credential names: a short value under pwd or appid is a key, blanked where an error echoes it, and an ordinary short value is not (userinfo-fix3)", async () => {
  const kept = createMemoryStore();
  const trace = modelTrace(kept, SYS);
  await trace.request({ endpoint: 'e', model: 'm', providerModel: 'm', url: 'https://api.example/v1?pwd=hunter2&appid=ab12cd&page=12345', status: 400, ms: 1, firstMs: null, outcome: 'error', usage: {},
    error: 'refused pwd hunter2, appid ab12cd, page 12345' });
  const [line] = await kept.tx(['events'], 'readonly', (x) => x.listEvents(SYS, { types: ['net.request'] }));
  assert.equal(line.data.error, 'refused pwd «key», appid «key», page 12345');
  assert.equal(line.data.url, 'https://api.example/v1?…');
});

test("a provider's error is cut at a word and not blanked at the source: an address's name and password that the cut falls inside is dropped whole, and one that ends before it is in the message as sent, blanked by the readers (userinfo-fix2, fix6)", async () => {
  const address = 'https://alice:s3cret@nas.example/dav/';
  // 480 and 280 characters, then the address: the cut falls inside the password.
  const json = errorFromResponse(400, JSON.stringify({ error: { message: `${'x'.repeat(480)} ${address} is refused` } }));
  assert.equal(json.message, 'x'.repeat(480)); // the address, cut inside, is dropped whole: no word is shown cut
  const text = errorFromResponse(502, `${'x'.repeat(280)} ${address} is refused`);
  assert.equal(text.message, 'x'.repeat(280));
  const list = errorFromResponse(400, JSON.stringify([{ error: { message: `${'x'.repeat(480)} ${address}` } }]));
  assert.equal(list.message, 'x'.repeat(480));
  assert.equal(JSON.stringify([json, text, list]).includes('s3cret'), false);
  // One that ends before the cut is as the provider sent it; the screens (shownWithoutSecrets), the log and a model (withoutSecrets) blank it.
  const whole = errorFromResponse(400, JSON.stringify({ error: { message: `${'x'.repeat(400)} ${address} is refused` } }));
  assert.equal(whole.message.includes('s3cret'), true);
  const kept = createMemoryStore();
  for (const blank of [shownWithoutSecrets, withoutSecrets]) assert.equal(await blank(kept, whole.message), `${'x'.repeat(400)} https://«key»@nas.example/dav/ is refused`);
  // An ordinary error is as it was.
  assert.equal(errorFromResponse(429, JSON.stringify({ error: { message: 'You exceeded your current quota, check your plan and billing details.' } })).kind, 'credit');
});

// userinfo-fix5: the core cuts a provider's error (500 characters of a JSON message, 300 of other text) before a screen or the Trace can blank the keys annai
// keeps, and a key across the cut would show its first characters, which no longer match it. The cut drops the part of a word it falls in, and a key
// has no white space. Fake values only: STORED is made up, 26 characters; "ail " is filler with no letter of it.
const STORED = 'q7Zr2mXk9TvB4nWc8LsH1pDeJf';
/** Whether no character of the stored key is in text. @param {string} text */
const noKey = (text) => ![...new Set(STORED)].some((c) => text.includes(c));
const filler = (/** @type {number} */ n) => 'ail '.repeat(n / 4);

test("a stored key across the cut of a provider's error shows no part of it on a screen, whether the body is JSON (cut at 500) or not (at 300); a key before the cut is blanked (userinfo-fix5)", async () => {
  const kept = createMemoryStore();
  await kept.tx(['secrets'], 'readwrite', (t) => t.putSecret('provider:acme:key', STORED));
  // The key starts at 488 and at 288: the cut falls 12 characters into it.
  const json = errorFromResponse(401, JSON.stringify({ error: { message: `${filler(488)}${STORED} is not valid` } }));
  const text = errorFromResponse(401, `${filler(288)}${STORED} is not valid`);
  for (const e of [json, text]) {
    assert.equal(noKey(e.message), true, 'the error as the core reads it');
    assert.equal(noKey(await shownWithoutSecrets(kept, e.message)), true, 'on a screen');
  }
  // A key that ends before the cut is whole in the message, and blanked on the screen.
  const whole = errorFromResponse(401, JSON.stringify({ error: { message: `${filler(100)}${STORED} is not valid` } }));
  assert.equal(whole.message.includes(STORED), true);
  assert.equal(await shownWithoutSecrets(kept, whole.message), `${filler(100)}«key» is not valid`);
});

test("a cut on white space keeps the word before it, a cut inside a word drops that word, and a text with no white space before the cut gives the status alone (userinfo-fix5)", () => {
  const cut = (/** @type {string} */ say) => errorFromResponse(400, JSON.stringify({ error: { message: say } })).message;
  assert.equal(cut(`${'x'.repeat(495)} word more words`), `${'x'.repeat(495)} word`); // the 500th character ends "word", a space follows
  assert.equal(cut(`${'x'.repeat(495)} wording more words`), 'x'.repeat(495)); // the cut falls inside "wording"
  assert.equal(cut(`${'x'.repeat(494)} word more words`), `${'x'.repeat(494)} word`); // the cut falls where "more" starts
  assert.equal(cut(`${'x'.repeat(499)} more words`), 'x'.repeat(499)); // the cut falls where "more" starts, after a space
  assert.equal(cut('a short answer'), 'a short answer');
  // A text of one long word (a blob, not words): nothing of it, and the status in its place.
  assert.equal(cut('x'.repeat(600)), 'HTTP 400');
  assert.equal(errorFromResponse(502, 'y'.repeat(400)).message, 'HTTP 502');
});

// userinfo-fix6: the source cuts at a word and does no blanking; the readers blank the keys annai keeps first, then every shape. Fake values only: the
// key below holds a colon, which a Bearer value doesn't, and the password holds an @ and a /, which an address's password may hold only up to the last @.
const COLON_KEY = 'ab12cd34ef:Gh56Ij78Kl90MnOp';
const PASSWORD = 'Zq9@Xk2/Tm7pLw';
/** Whether any 4 characters in a row of secret are in text. @param {string} text @param {string} secret */
const showsPart = (text, secret) => Array.from({ length: secret.length - 3 }, (_, i) => secret.slice(i, i + 4)).some((part) => text.includes(part));

test("a stored key echoed after Bearer, holding a character a Bearer value doesn't, shows no part of it on a screen or in what a model reads, with the cut at every place around it: the keys are blanked before the shapes (userinfo-fix6)", async () => {
  const kept = createMemoryStore();
  await kept.tx(['secrets'], 'readwrite', (t) => t.putSecret('provider:acme:key', COLON_KEY));
  const seen = [];
  // The JSON message is cut at 500 and other text at 300: the echo starts from 40 characters before the cut to the cut itself.
  for (const [max, make] of /** @type {const} */ ([[500, (/** @type {string} */ say) => errorFromResponse(401, JSON.stringify({ error: { message: say } }))], [300, (/** @type {string} */ say) => errorFromResponse(401, say)]])) {
    for (let at = max - 40; at <= max; at++) {
      const e = make(`${'z'.repeat(at)} Bearer ${COLON_KEY} is not valid`);
      for (const blank of [shownWithoutSecrets, withoutSecrets]) seen.push(showsPart(await blank(kept, e.message), COLON_KEY));
    }
  }
  assert.equal(seen.includes(true), false);
  // Whole before the cut: blanked with the word before it, as one key.
  const whole = errorFromResponse(401, JSON.stringify({ error: { message: `Incorrect Bearer ${COLON_KEY} is not valid` } }));
  assert.equal(await shownWithoutSecrets(kept, whole.message), 'Incorrect Bearer «key» is not valid');
});

test("a stored password holding an @ and a / that the provider quotes in an address shows no part of it on a screen or in what a model reads, with the cut at every place around it (userinfo-fix6)", async () => {
  const kept = createMemoryStore();
  await kept.tx(['secrets'], 'readwrite', (t) => t.putSecret('plugin:nas:password', PASSWORD));
  const seen = [];
  for (const [max, make] of /** @type {const} */ ([[500, (/** @type {string} */ say) => errorFromResponse(400, JSON.stringify({ error: { message: say } }))], [300, (/** @type {string} */ say) => errorFromResponse(502, say)]])) {
    for (let at = max - 60; at <= max; at++) {
      const e = make(`${'z'.repeat(at)} Failed to parse URL from https://alice:${PASSWORD}@nas.example/dav/ is refused`);
      for (const blank of [shownWithoutSecrets, withoutSecrets]) seen.push(showsPart(await blank(kept, e.message), PASSWORD));
    }
  }
  assert.equal(seen.includes(true), false);
  const whole = errorFromResponse(400, JSON.stringify({ error: { message: `Failed to parse URL from https://alice:${PASSWORD}@nas.example/dav/` } }));
  assert.equal(await shownWithoutSecrets(kept, whole.message), 'Failed to parse URL from https://«key»@nas.example/dav/'); // the key first, then the shape takes the name with it
});

test("an error's kind is read from the first 500 characters of a JSON message and the first 300 of other text, as it was before the cut moved to a word: a cue wholly inside them counts though the cut drops its word from what is shown, one across the cut is lost, and one far beyond it (a request echoed in a long message, a page's image) is not read (userinfo-fix7)", () => {
  const json = (/** @type {number} */ status, /** @type {string} */ say) => errorFromResponse(status, JSON.stringify({ error: { message: say } }));
  // A cue wholly inside the first 500 characters (300 of other text) and its word run on past them: the word is dropped from what is shown, the kind stays.
  // Each cue's word starts 10 characters before the cut; an invalid key's three words end inside it and the fourth is dropped.
  assert.deepEqual([
    json(400, `${'x'.repeat(489)} context_length_exceeded`),
    json(400, `${'x'.repeat(489)} image_too_large`),
    json(429, `${'x'.repeat(489)} quota_exceeded`),
    json(400, `${'x'.repeat(481)} invalid api key provided`),
  ].map((e) => [e.kind, e.message.length]), [['context', 489], ['image', 489], ['credit', 489], ['auth', 497]]);
  assert.deepEqual([
    errorFromResponse(400, `${'x'.repeat(289)} context_length_exceeded`),
    errorFromResponse(400, `${'x'.repeat(289)} image_too_large`),
    errorFromResponse(429, `${'x'.repeat(289)} quota_exceeded`),
    errorFromResponse(400, `${'x'.repeat(281)} invalid api key provided`),
  ].map((e) => [e.kind, e.message.length]), [['context', 289], ['image', 289], ['credit', 289], ['auth', 297]]);
  // A cue across the cut is lost, as it was before this branch: its first letters are inside, the rest is not.
  assert.deepEqual([
    json(400, `${'x'.repeat(497)} context_length_exceeded`),
    json(400, `${'x'.repeat(497)} image_too_large`),
    json(429, `${'x'.repeat(497)} quota_exceeded`),
    json(400, `${'x'.repeat(486)} invalid api key provided`),
    errorFromResponse(400, `${'x'.repeat(297)} context_length_exceeded`),
  ].map((e) => e.kind), ['bad-request', 'bad-request', 'rate', 'bad-request', 'bad-request']);
  // A cue far beyond it is not read, so a server that echoes the request in its message (a "context" or an "image" in the prompt) doesn't change the kind, and neither
  // does an HTML error page with an image in it.
  assert.deepEqual([
    json(400, `${'x '.repeat(450)}image`), json(400, `${'x '.repeat(450)}context`), json(429, `${'x '.repeat(350)}billing`),
    errorFromResponse(400, `<html><head><title>400 Bad Request</title></head><body>${'x '.repeat(200)}<img src="/image/logo.png"></body></html>`),
  ].map((e) => e.kind), ['bad-request', 'bad-request', 'rate', 'bad-request']);
  // Without a cue, a bad request; and a message of one word over the cut gives the status alone, with the kind the words said.
  assert.equal(json(400, `${'x'.repeat(489)} nothing_special_here`).kind, 'bad-request');
  assert.deepEqual([json(400, `context${'x'.repeat(600)}`).message, json(400, `context${'x'.repeat(600)}`).kind], ['HTTP 400', 'context']);
  // A long message is not read whole: the "maximum.*tokens" rule took seconds over 320,000 characters of it (measured at 4 s on this host) and takes none over 500.
  const started = performance.now();
  assert.equal(json(400, 'maximum '.repeat(40_000)).kind, 'bad-request');
  assert.ok(performance.now() - started < 1000, `${performance.now() - started} ms`);
});

test("traceUrl: an address that doesn't parse is checked for a name and password before it is cut at ? or #, so a # in the password (which the shape reads) leaves no head of it (userinfo-fix3)", () => {
  assert.equal(traceUrl('/go/https://alice:Pa#ss@host.example/x', []), '«key»');
  // A kept secret with a # in it, in an address that doesn't parse: blanked whole, then cut.
  assert.equal(traceUrl('/go/hotel/Pa#ss-9f2c7a1b44aa?y=1', ['Pa#ss-9f2c7a1b44aa']), '/go/hotel/«key»');
  assert.equal(traceUrl('/go/hotel?mail=info@hotel.example', []), '/go/hotel');
  assert.equal(traceUrl('/go/hotel#info@hotel.example', []), '/go/hotel');
});

// userinfo-fix3: the known limitation (docs/limitations.md, "An address's name and password are blanked only in their plain written form").
// What the shape leaves is pinned here, so that a change to it is seen and decided, not made by accident. Fake values only.

test("known limitation: a password in an address stays in text when it holds white space, a slash, a ?, a backslash, a quote, a bracket or a letter outside ASCII, and, when a raw @ comes before such a character, the password up to the last such @ is blanked and the rest stays; so do the forms with no slashes after the scheme or no scheme (userinfo-fix3)", async () => {
  const stays = [
    'Failed to parse URL from https://alice:s3 cret@nas.example/dav/',
    'Failed to parse URL from https://alice:s3\tcret@nas.example/dav/',
    'Failed to parse URL from https://alice:s3\ncret@nas.example/dav/',
    'Failed to parse URL from https://alice:s3/cret@nas.example/dav/',
    'Failed to parse URL from https://alice:s3?cret@nas.example/dav/',
    'Failed to parse URL from https://alice:s3\\cret@nas.example/dav/',
    'Failed to parse URL from https://alice:s3"cret@nas.example/dav/',
    'Failed to parse URL from https://alice:s3[cret@nas.example/dav/',
    'Failed to parse URL from https://alice:s3<cret@nas.example/dav/',
    'Failed to parse URL from https://alice:sécret@nas.example/dav/',
    'Failed to parse URL from https://al+ice@nas.example/dav/', // a name alone with a + or a !
    'Failed to parse URL from https:alice:s3cret@nas.example/dav/', // no slashes after the scheme
    'Failed to parse URL from //alice:s3cret@nas.example/dav/', // "//" and no scheme
    'Failed to parse URL from alice:s3cret@nas.example/dav/', // no scheme at all
    'Failed to parse URL from https%3A%2F%2Falice%3As3cret%40nas.example%2Fdav%2F', // percent-encoded in text
    'Failed to parse URL from https://alice:s3cret&#64;nas.example/dav/', // HTML-escaped in text
  ];
  for (const text of stays) assert.equal(await withoutSecrets(store, text), text, text);
  // A raw @ in the password with a space after it: blanked up to the last @ of the run, the rest stays.
  assert.equal(await withoutSecrets(store, 'https://alice:p@ss w0rd@nas.example/'), 'https://«key»@ss w0rd@nas.example/');
});

test("known limitation: an address nested in another's path or query stays in the trace and is read by the fetch tool's own check when its password holds a slash or a ?, or it has no slashes after its scheme or no scheme; the trace keeps the path and query as for any address (userinfo-fix3)", () => {
  const encoded = (/** @type {string} */ x) => encodeURIComponent(x);
  /** The address as traceUrl keeps any ordinary one: its path, and its query as URLSearchParams writes it. */
  const kept = (/** @type {string} */ url) => {
    const u = new URL(url);
    return `${u.origin}${u.pathname}${u.search ? `?${u.searchParams}` : ''}`;
  };
  for (const url of [
    'https://api.example.test/cb?next=https://alice:p/ss@files.example.test/x', // the password holds a slash
    `https://api.example.test/cb?next=${encoded('https://alice:p/ss@files.example.test/x')}`,
    `https://proxy.example/${encoded('https://alice:p/ss@files.example.test/x')}/x`,
    'https://proxy.example/get?url=https:alice:s3cret@nas.example', // no slashes after the scheme
    'https://proxy.example/get?url=https%3Aalice%3As3cret%40nas.example',
    'https://r.jina.ai/https:alice:s3cret@nas.example/x',
    'https://proxy.example/get?url=//alice:s3cret@nas.example/x', // no scheme
    'https://proxy.example/get?url=alice:s3cret@nas.example', // a bare name and password
    'https://example.com/login?next=alice:s3cret@intranet/x',
  ]) assert.equal(traceUrl(url, []), kept(url), url);
  // An address that doesn't parse, relative, with one in it: only what comes before a ? or # is kept, a ? or a slash in the password cut or kept.
  assert.equal(traceUrl('/go/https://alice:s3?cret@host.example/x', []), '/go/https://alice:s3');
  assert.equal(traceUrl('go/https:alice:s3cret@host.example/x', []), 'go/https:alice:s3cret@host.example/x');
});

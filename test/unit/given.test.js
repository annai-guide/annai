import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip } from '../../src/core/scopes.js';
import { Registry } from '../../src/core/registry.js';
import { PluginHost } from '../../src/core/plugins.js';
import { record } from '../../src/core/agent/log.js';
import { given } from '../../src/core/agent/given.js';
import { callOnce } from '../../src/core/llm/call.js';
import { modelTrace } from '../../src/core/llm/trace.js';
import { sse } from '../../src/core/llm/sse.js';
import { parsePartialJSON } from '../../src/core/llm/partial-json.js';
import { retry } from '../../src/core/llm/retry.js';
import { ProviderError, errorFromResponse } from '../../src/core/llm/contract.js';
import { exportArchive, peekArchive, importArchive, PRESETS } from '../../src/core/archive.js';
import { NOMINATIM_GAP } from '../../src/plugins/places/index.js';
import { forgetClients } from '../../src/plugins/web/free.js';
import { cooldowns } from '../../src/core/web-search.js';
import { nominatimReset } from '../../src/core/nominatim.js';
import { agentKit, idleAtOnce, until } from './agent-kit.js';
import { liveKit, tone, soon } from './koe-live-kit.js';
import { useClock } from './clock.js';
import { pluginWords } from './l10n-kit.js';
import { sendToShiori } from '../../src/ui/plus.js';

// fetch opens what the user typed or a search found (spec §7.2). Made-up sites only.

const NOT_GIVEN = "annai asked no site: it opens only an address the user typed or a search found. Search for the page by its site's name and its subject only, with no code, number or name of the user's; if you have, answer from that, and say which page you couldn't read, without its address.";
const TRIP = 'trip-x';
/** A conversation's log, and whether an address is given in it. */
async function talk() {
  const store = createMemoryStore();
  await ensureBaseScopes(new Workspace(store));
  const log = (/** @type {string} */ type, /** @type {any} */ data, /** @type {[string, string][]} */ texts = []) => record(store, TRIP, { type, actor: type === 'msg.user' || type === 'heard' ? 'user' : 'system', data, texts });
  return {
    store, log,
    /** A line sent from the type box, marked as the box marks it. */
    typed: (/** @type {string} */ text, /** @type {any} */ data = {}) => log('msg.user', { wake: 'w', typed: true, ...data }, [['text', text]]),
    /** A line of theirs in the log that didn't come from the box. */
    other: (/** @type {string} */ text, /** @type {any} */ data = {}) => log('msg.user', { wake: 'w', ...data }, [['text', text]]),
    result: (/** @type {string} */ name, /** @type {string} */ content, /** @type {any} */ data = {}) => log('tool.result', { id: 'c', name, ok: true, ...data }, [['content', content]]),
    given: (/** @type {string} */ url) => given(store, TRIP, url),
  };
}
/** Whether a line typed gives each address. @param {string} line @param {Record<string, boolean>} want */
async function gives(line, want) {
  const k = await talk();
  await k.typed(line);
  /** @type {Record<string, boolean>} */
  const got = {};
  for (const url of Object.keys(want)) got[url] = await k.given(url);
  assert.deepEqual(got, want, line);
}

test('a page typed is given, and what hangs under it, not the rest of its site', () => gives('Is this one good? https://kelp.example/doc', {
  'https://kelp.example/doc': true, 'https://kelp.example/doc/': true, 'https://kelp.example/doc/menu': true, 'https://kelp.example/doc?day=sunday': true, 'https://kelp.example/doc#prices': true,
  'https://kelp.example/doc-2': false, 'https://kelp.example/docs': false, 'https://kelp.example/other': false, 'https://kelp.example/': false, 'https://kelp.example/Doc': false,
  'https://kelp.example/doc/../other': false, 'https://shop.kelp.example/doc': false, 'https://otter.example/doc': false,
}));

test('a page typed with a "?" or "#" part is given with any, or none, and what hangs under it: one typed up to its "=" is given finished', async () => {
  await gives('https://ferry.example/status?line=4#times please', {
    'https://ferry.example/status?line=4#times': true, 'https://ferry.example/status?line=4': true, 'https://ferry.example/status': true, 'https://ferry.example/status?line=5&day=sunday': true, 'https://ferry.example/status/north': true,
    'https://ferry.example/status-2?line=4': false, 'https://ferry.example/other?line=4': false, 'https://ferry.example/': false, 'https://otter.example/status?line=4': false,
  });
  await gives("It's https://ferry.example/booking?ref= with our number at the end", { 'https://ferry.example/booking?ref=AB-12': true, 'https://ferry.example/other?ref=AB-12': false });
  await gives('here: https://town.example/events?ev[id]=12&x=1 ok', { 'https://town.example/events?ev[id]=12&x=1': true, 'https://town.example/': false });
  await gives('https://kelp.example/?from=mail', { 'https://kelp.example/': true, 'https://kelp.example/tours': true, 'https://otter.example/?from=mail': false });
});

test("a typed address's last slash is no part of the page, and its own brackets and last stop are", async () => {
  await gives('https://kelp.example/doc/', { 'https://kelp.example/doc': true, 'https://kelp.example/doc?day=sunday': true, 'https://kelp.example/doc/menu': true, 'https://kelp.example/doc-2': false, 'https://kelp.example/': false });
  await gives('https://kelp.example//', { 'https://kelp.example/': true });
  // The front page's slash ends the host's name, which a longer one starts with the same letters.
  await gives('https://kelp.example/', { 'https://kelp.example/tours': true, 'https://kelp.example&more.otter.example/': false, 'https://kelp.example=more.otter.example/': false });
  await gives('https://pedia.example/wiki/Washington,_D.C.#History', { 'https://pedia.example/wiki/Washington,_D.C.': true, 'https://pedia.example/wiki/Washington': false });
  await gives('https://pedia.example/wiki/Washington,_D.C.', { 'https://pedia.example/wiki/Washington,_D.C.': true, 'https://pedia.example/wiki/Washington': false });
  await gives('read https://kelp.example/a|b please', { 'https://kelp.example/a|b': true, 'https://kelp.example/a|c': false });
  await gives('詳しくはhttps://pedia.example/wiki/Washington,_D.C.', { 'https://pedia.example/wiki/Washington,_D.C.': true });
});

test('an address with Japanese or Chinese words written straight after it is given as with a space there', async () => {
  for (const [before, after] of [['時刻表は', 'を見て'], ['', 'だよ。'], ['地址是', '后面加上号码'], ['ページは', ' です'], ['', ' please']]) {
    await gives(`${before}https://ferry.example/status${after}`, { 'https://ferry.example/status': true, 'https://ferry.example/status?ref=AB-12': true, 'https://ferry.example/status/north': true, 'https://ferry.example/status-2': false, 'https://ferry.example/': false });
    await gives(`${before}ferry.example/booking?ref=${after}`, { 'https://ferry.example/booking?ref=AB-12': true, 'https://ferry.example/other?ref=AB-12': false });
    await gives(`${before}https://www.ferry.example/${after}`, { 'https://ferry.example/status': true, 'https://otter.example/status': false });
  }
});

test('a typed address whose path is written in Japanese, Chinese or accented letters is given, as letters or percent-encoded', async () => {
  // Read up to its letters, such a path is the folder above it too.
  await gives('「https://pedia.example/wiki/京都駅#歴史」', { 'https://pedia.example/wiki/京都駅': true, 'https://pedia.example/wiki/%E4%BA%AC%E9%83%BD%E9%A7%85': true, 'https://pedia.example/wiki/清水寺': true, 'https://pedia.example/other': false });
  await gives('https://pedia.example/wiki/京都駅を見て', { 'https://pedia.example/wiki/京都駅': true });
  await gives('https://inn.example/hotel-京都?from=mail', { 'https://inn.example/hotel-京都': true, 'https://inn.example/hotel-大阪': false });
  await gives('https://pedia.example/wiki/São_Paulo#History', { 'https://pedia.example/wiki/São_Paulo': true, 'https://pedia.example/wiki/Santos': false });
  await gives('see https://münchen-tours.example/a', { 'https://münchen-tours.example/a': true, 'https://nchen-tours.example/a': false });
  await gives('https://münchen-tours.example/menúを見て', { 'https://münchen-tours.example/menú': true });
  // A stop or a quote mark between the address and such words is no part of it either.
  for (const line of ['https://rail.example/status.を見て', '"https://rail.example/status"を見て', 'rail.example/status!を見て']) await gives(line, { 'https://rail.example/status': true, 'https://rail.example/other': false });
  // Right after the site's name, the folder above is the whole site.
  await gives('https://reader.example/京都', { 'https://reader.example/nara': true, 'https://otter.example/': false });
  // Copied from a browser it comes percent-encoded, and gives its page alone.
  await gives('https://pedia.example/wiki/%E4%BA%AC%E9%83%BD%E9%A7%85を見て', { 'https://pedia.example/wiki/京都駅': true, 'https://pedia.example/wiki/清水寺': false });
});

test('a typed address with Japanese or Chinese letters inside it gives no site that stands after them', async () => {
  await gives('https://京都ferry.example/', { 'https://京都ferry.example/': true, 'https://ferry.example/': false });
  await gives('https://kelp.example/?q=京都ferry.other.example', { 'https://kelp.example/': true, 'https://ferry.other.example/': false });
  await gives('https://kelp.example/資料ferry.other.example', { 'https://ferry.other.example/': false });
  await gives('https://kelp.example/?u=東https://otter.example/x', { 'https://otter.example/x': false });
});

test('an address typed with the full-width colon of a Japanese or Chinese keyboard is given', async () => {
  for (const line of ['http：//www.rail.example/status', '网址是https：//www.rail.example/status', 'https：//www.rail.example/statusを見て']) {
    await gives(line, { 'https://www.rail.example/status': true, 'https://www.rail.example/other': false });
  }
});

test('a bare site name or a front page typed gives the whole site, with "www." or without, that very host and no other', async () => {
  const whole = {
    'https://kelp.example/': true, 'https://www.kelp.example/tours/two?people=3': true, 'http://kelp.example/hours': true,
    'https://shop.kelp.example/': false, 'https://kelp.example.otter.example/': false, 'https://notkelp.example/': false, 'https://kelp.example:8443/': false,
  };
  for (const line of ['check kelp.example for the hours', 'Is it on www.kelp.example?', '(kelp.example)', 'kelp.example, please', 'See Kelp.Example.', 'https://kelp.example', 'https://kelp.example/', 'site:kelp.example', '"kelp.example"!']) await gives(line, whole);
  await gives('our house page is kelp.example:8443/plan', { 'https://kelp.example:8443/plan': true, 'https://kelp.example/plan': false, 'https://kelp.example:8443/other': false });
  await gives('kelp.example/menu, then otter.example.', { 'https://kelp.example/menu': true, 'https://kelp.example/hours': false, 'https://otter.example/hours': true });
});

test('a site typed inside Japanese or Chinese words with no space is given', async () => {
  const site = { 'https://www.rail.example/timetable': true, 'https://rail.example/': true, 'https://otter.example/': false };
  for (const line of ['時刻表はwww.rail.exampleで見て', '看一下www.rail.example的时刻表', '時刻表はhttps://www.rail.exampleを見て', '時刻表は「www.rail.example」です。', 'rail.example、お願い']) await gives(line, site);
});

test('the marks a sentence puts around an address are not part of it', async () => {
  for (const line of ['(https://kelp.example/menu)', 'https://kelp.example/menu.', '「https://kelp.example/menu」', 'https://kelp.example/menu、どう？', '[the menu](https://kelp.example/menu)', 'HTTPS://kelp.example/menu!', '`https://kelp.example/menu`']) {
    await gives(line, { 'https://kelp.example/menu': true, 'https://kelp.example/hours': false });
  }
});

test("a time, a mail address's site, a file's name are no site typed; with www. or a scheme it is one", async () => {
  await gives('we get there at 5.30', { 'https://5.30/': false, 'https://5.0.0.30/': false });
  await gives('their mail is info@kelp.example or first.last@otter.example', { 'https://kelp.example/': false, 'https://otter.example/': false, 'https://first.last/': false });
  await gives('put that in notes.md please. Did you save plan.zip?', { 'https://notes.md/': false, 'https://plan.zip/': false });
  await gives('www.railway.md has it', { 'https://www.railway.md/en': true });
  await gives('https://notes.md', { 'https://notes.md/hello': true });
});

test('a long line typed, kept beside its entry, gives its address as a short one does', () => gives(`${'We walked along the coast. '.repeat(120)}https://kelp.example/menu`, { 'https://kelp.example/menu': true, 'https://kelp.example/hours': false }));

test("a typed answer to her question gives its address; an option of hers tapped gives none, marked as a tap or not", async () => {
  const k = await talk();
  await k.log('out.ask', { id: 'q1', question: 'Which page?', options: ['kelp.example', 'otter.example'] });
  await k.other('kelp.example', { answer: 'q1' }); // one half's tap
  await k.other('otter.example', { chose: true }); // a card's button
  assert.deepEqual([await k.given('https://kelp.example/'), await k.given('https://otter.example/')], [false, false]);
  await k.typed("neither, it's heron.example/menu", { answer: 'q1' });
  assert.equal(await k.given('https://heron.example/menu'), true);
});

test("her question's card, in a real turn: a tap on an option gives nothing, a typed reply does", async () => {
  const ask = { toolCalls: [{ name: 'ask', input: { question: 'Which page?', options: ['kelp.example', 'Neither'] } }] };
  for (const [how, url, want] of /** @type {[(k: any) => void, string, boolean][]} */ ([
    [(k) => k.agent.answer(k.agent.pendingId, 'kelp.example'), 'https://kelp.example/', false],
    [(k) => k.agent.send('otter.example/menu', { typed: true }), 'https://otter.example/menu', true],
  ])) {
    const k = await agentKit([[ask, { toolCalls: [{ name: 'speak', input: { text: 'Right.' } }, { name: 'sleep', input: {} }] }]]);
    k.agent.send('Find us a place', { typed: true });
    await until(() => k.agent.pendingId);
    how(k);
    await idleAtOnce(k);
    assert.equal((await k.events(['msg.user'])).filter((/** @type {any} */ e) => e.data.answer).length, 1, 'her question was answered');
    assert.equal(await given(k.store, k.trip, url), want, url);
  }
});

test('what the user did not type gives nothing: a line heard, its words sent on as for her, words heard or tapped in another conversation, a file, her own words and notes, a page she read, an outside tool, an error, a question that found nothing', async () => {
  const k = await talk();
  const url = 'https://kelp.example/menu';
  await k.log('heard', { id: 'h1', text: `open ${url}` });
  await k.log('heard.text', { of: 'h1', text: `open ${url}` });
  await k.other(`open ${url}`, { claim: 'h1' });
  await k.other(`open ${url}`, { from: 'trip-y' }); // a move's copy of words not typed there
  await k.other(`open ${url}`, { chose: true });
  await k.other('(files)', { handed: [{ path: '/trip/files/kelp.txt', name: url }] });
  await k.log('out.speak', { text: url });
  await k.log('out.show', { card: { title: 'Kelp', links: [{ label: 'Menu', url }], choice: [url] } });
  await k.log('tool.call', { id: 'c1', name: 'fetch', input: { url } });
  await k.result('fetch', `Source: https://otter.example/ (read directly)\n\nSee ${url}\nname\turl\nKelp\t${url}`);
  await k.result('read', `title\turl\tsnippet\nKelp\t${url}\t`);
  await k.result('recall', `#4 user: ${url}`);
  await k.result('mcp_notes_search', `title\turl\tsnippet\nKelp\t${url}\t`);
  await k.result('web_search', `title\turl\tsnippet\nKelp\t${url}\t`, { ok: false });
  await k.result('web_search', `Nothing found for "a\turl\nb\t${url}\tc".`);
  await k.result('geocode', `Nothing found for "${url}".`);
  await k.result('reverse', 'Nothing is known at 36.1, -121.6.');
  assert.equal(await k.given(url), false);
  await k.typed(`open ${url}`);
  assert.equal(await k.given(url), true, 'and typed, it is given');
});

/** The web and places tools over a stand-in web; each answer kept in the log as her turn keeps it. @param {(url: string, init: any) => any} answer */
async function tools(answer) {
  NOMINATIM_GAP.ms = 1;
  nominatimReset();
  forgetClients();
  for (const id of ['jina', 'exa', 'parallel', 'firecrawl', 'wiki']) cooldowns.clear(id);
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const registry = new Registry();
  const host = new PluginHost({ registry, workspace: ws, importModule: (/** @type {string} */ u) => import(u) });
  for (const id of ['web', 'places']) await host.addBuiltin(new URL(`../../src/plugins/${id}/index.js`, import.meta.url).href);
  const all = Object.fromEntries(registry.entries('tool').map((e) => [e.item.name, e.item]));
  const call = {
    scope: 'me', trip: null, signal: new AbortController().signal, model: null, wake: 'w', author: 'shiori', providerOff: [], llm: { call: async () => { throw new Error('no model'); } },
    fetch: async (/** @type {string} */ url, /** @type {any} */ init = {}) => { const a = await answer(url, init); return a instanceof Response ? a : new Response(JSON.stringify(a)); },
  };
  return {
    given: (/** @type {string} */ url) => given(store, 'me', url),
    run: async (/** @type {string} */ name, /** @type {any} */ input) => record(store, 'me', { type: 'tool.result', actor: 'system', data: { id: 'c', name, ok: true }, texts: [['content', await all[name].run(input, call)]] }),
  };
}
const AT = { lat: 36.158, lng: -121.672 };

test("a web_search row's address is given, exactly; nothing of its words, and no more of its site", async () => {
  const text = JSON.stringify({ results: [{ title: 'Kelp, see https://title.example/', url: 'https://kelp.example/tours', highlights: ['More at https://otter.example/ and kelp.example/hours'] }] });
  const k = await tools(() => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }] } }));
  await k.run('web_search', { query: 'kelp tours' });
  assert.equal(await k.given('https://kelp.example/tours'), true);
  for (const url of ['https://kelp.example/tours?day=1', 'https://kelp.example/tours/two', 'https://kelp.example/', 'https://kelp.example/hours', 'https://otter.example/', 'https://title.example/']) assert.equal(await k.given(url), false, url);
  // A long answer is kept beside its entry.
  const long = await talk();
  await long.result('web_search', ['title\turl\tsnippet', ...Array.from({ length: 40 }, (_, n) => `Tour ${n}\thttps://kelp.example/tours/${n}\t${'Two hours on the water. '.repeat(4)}`)].join('\n'));
  assert.deepEqual([await long.given('https://kelp.example/tours/39'), await long.given('https://kelp.example/tours/40')], [true, false]);
});

test("a place's website and its articles' addresses, from nearby, geocode and reverse, are given, exactly: of what a map says of a place, its first word alone", async () => {
  const more = ' otter.example/desk https://otter.example/desk';
  const k = await tools((url) => {
    if (url.includes('/search?')) return [{ display_name: 'Roadhouse, see https://name.example/', lat: '36.1', lon: '-121.6', category: 'amenity', type: 'restaurant', extratags: { website: `https://roadhouse.example/menu${more}`, opening_hours: 'Mo-Su 08:00-14:30' } }];
    if (url.includes('/reverse?')) return { name: 'Inn', display_name: 'Inn, Big Sur', category: 'tourism', type: 'hotel', extratags: { website: `www.inn.example${more}` } };
    if (url.includes('overpass')) return { elements: [{ type: 'node', lat: 36.1585, lon: -121.6722, tags: { name: 'Overlook Café', amenity: 'cafe', website: `http://cafe.example/today${more}`, opening_hours: `Mo-Su 08:00-14:30, see heron.example/hours` } }] };
    return { batchcomplete: true, query: { pages: [{ pageid: 1, ns: 0, title: 'McWay Falls', index: 1, coordinates: [{ lat: 36.1577, lon: -121.6716, primary: true, globe: 'earth' }], pageprops: { wikibase_item: 'Q1' } }] } };
  });
  const want = ['https://roadhouse.example/menu', 'https://www.inn.example/', 'https://cafe.example/today', 'https://en.wikipedia.org/wiki/McWay_Falls'];
  const got = async () => Promise.all(want.map(k.given));
  assert.deepEqual(await got(), [false, false, false, false]);
  await k.run('geocode', { query: 'Roadhouse' });
  assert.deepEqual(await got(), [true, false, false, false]);
  await k.run('reverse', AT);
  assert.deepEqual(await got(), [true, true, false, false]);
  await k.run('nearby', AT);
  assert.deepEqual(await got(), [true, true, true, true]);
  for (const url of ['https://roadhouse.example/', 'https://name.example/', 'https://www.inn.example/rooms', 'https://cafe.example/', 'https://en.wikipedia.org/wiki/Other', 'https://otter.example/desk', 'https://heron.example/hours']) assert.equal(await k.given(url), false, url);
  // An article's row from the offline pack writes its summary before its address, and another edition's after a " · ".
  const packed = await talk();
  await packed.result('nearby', 'name\tkind\tdistance_m\tlat\tlng\tsource\tnote\nKelp Point\twikipedia article\t40\t36\t-121\twikipedia\tA headland, see otter.example/desk https://en.wikipedia.org/wiki/Kelp_Point · https://ja.wikipedia.org/wiki/Kelp_Point');
  assert.deepEqual(await Promise.all(['https://en.wikipedia.org/wiki/Kelp_Point', 'https://ja.wikipedia.org/wiki/Kelp_Point', 'https://otter.example/desk'].map(packed.given)), [true, true, false]);
});

test("the sources of a provider's own search are given, as each provider's recorded reply names them", async () => {
  const redirect = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQG8B6eUk40XfuJAJZB9BANLdx2Fta7M6abGxkUfZ82NrIQKzV9RXAwSw7pDzQ8fPaROdSuCE6UQ6haKaY41ZAxd8znYNbSHyf5dKwFCFXPv_GewMtebJ3I4BeU4N6Xf8DyqAQ==';
  for (const [plugin, name, file, url] of [
    ['anthropic-messages', 'anthropic-messages', 'llm/anthropic/server-search.sse', 'https://www.nepenthe.com/'],
    ['openai-responses', 'openai-responses', 'llm/openai-responses/search.sse', 'https://www.nepenthe.com/'],
    ['chat-completions', 'chat-completions', 'llm/chat-completions/citations.sse', 'https://www.nepenthe.com/'],
    ['gemini-api', 'gemini', 'gemini/search-grounded-lite.sse', redirect], // Google names its own redirect addresses, not the pages'
  ]) {
    const { activate } = await import(`../../plugins-official/${plugin}/index.js`);
    /** @type {Map<string, any>} */
    const types = new Map();
    activate({ l10n: pluginWords(), settings: { get: async () => ({}), set: async () => {} }, providers: { register: (/** @type {any} */ t) => { types.set(t.type, { ...t, pluginId: plugin }); return () => {}; } }, helpers: { sse, parsePartialJSON, ProviderError, errorFromResponse, retry } });
    const type = types.get(name);
    const text = await readFile(new URL(`../fixtures/${file}`, import.meta.url), 'utf8');
    const k = await talk();
    const endpoint = { id: 'ep', provider: 'pv', ability: 'chat', type: name, name: 'P', baseUrl: 'https://model.example/', headers: {}, tunables: { ...type.tunables }, extraBody: {} };
    const model = { id: 'm', provider: 'pv', ability: 'chat', name: 'M', providerId: 'm-1', input: ['text'], tools: true, contextWindow: 100000, maxOutput: 8000, prices: null, cacheTtls: [], reasoning: {}, tunables: {}, extraBody: {}, providerTools: [], logprobs: false, images: {} };
    const reply = await callOnce(/** @type {any} */ ({ type, endpoint, model, key: 'k-test', request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'Hours?' }] }] }, signal: new AbortController().signal, fetch: async () => new Response(text, { headers: { 'content-type': 'text/event-stream' } }) }));
    assert.deepEqual(reply.citations.map((/** @type {any} */ c) => c.url), [url], plugin);
    assert.equal(await k.given(url), false, plugin);
    await modelTrace(k.store, TRIP).turn(/** @type {any} */ ({ role: 'main', attempts: [], citations: reply.citations }), reply.text);
    assert.deepEqual([await k.given(url), await k.given(`${url}x`)], [true, false], plugin);
  }
});

test('a trip brought in from a file gives nothing said before it came, marked at its end or not; a line typed since does, and so does all of the user\'s own backup', async () => {
  const from = createMemoryStore();
  const ws = new Workspace(from);
  await ensureBaseScopes(ws);
  const id = await createTrip(ws, { title: 'Kyoto' });
  await record(from, id, { type: 'msg.user', actor: 'user', data: { wake: 'w', typed: true }, texts: [['text', 'see kelp.example']] });
  const { blob } = await exportArchive(from, { kind: 'trip', scopes: [id], include: PRESETS.backup, app: 'test' });
  for (const mine of [false, true]) {
    const store = createMemoryStore();
    await ensureBaseScopes(new Workspace(store));
    const { trips: [trip] } = await importArchive(store, await peekArchive(new Uint8Array(await blob.arrayBuffer())), { mine });
    assert.equal(await given(store, trip, 'https://kelp.example/hours'), mine, `mine: ${mine}`);
    await record(store, trip, { type: 'msg.user', actor: 'user', data: { wake: 'w', typed: true }, texts: [['text', 'and otter.example']] });
    assert.equal(await given(store, trip, 'https://otter.example/hours'), true);
  }
  // One from before annai asked whose a file is, whose import says only what kind it was; and one that came in someone else's backup of everything.
  for (const entry of [{ kind: 'trip', app: '0.1' }, { kind: 'everything', app: '1.0', mine: false }]) {
    const k = await talk();
    await k.typed('see kelp.example');
    await k.log('import', entry);
    await k.typed('and otter.example');
    assert.deepEqual([await k.given('https://kelp.example/'), await k.given('https://otter.example/')], [false, true], entry.kind);
  }
});

const fetching = (/** @type {string} */ url) => ({ toolCalls: [{ name: 'fetch', input: { url } }] });
const done = { toolCalls: [{ name: 'speak', input: { text: 'Here it is.' } }, { name: 'sleep', input: {} }] };
/** Every request the page makes but a model's: her tools' own, and any made past them. @param {any[]} script @param {any} [o] @param {(url: string) => Response} [site] what answers them all */
async function counted(script, o = {}, site) {
  /** @type {string[]} */
  const asked = [];
  const found = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ results: [{ title: 'Kelp', url: 'https://kelp.example/tours', highlights: ['Tours'] }] }) }] } });
  forgetClients();
  cooldowns.clear('exa');
  const page = async (/** @type {any} */ url) => { asked.push(String(url)); return site ? site(String(url)) : String(url).includes('web_search_advanced_exa') ?new Response(found) : new Response('<html><body><main><p>Hello</p></main></body></html>', { headers: { 'content-type': 'text/html' } }); };
  const own = { providerTools: [{ id: 'own-fetch', name: 'F', kind: 'fetch', patch: {} }] };
  const k = await agentKit([script], { models: [own], agent: { fetch: page }, ...o });
  await k.host.addBuiltin(new URL('../../src/plugins/web/index.js', import.meta.url).href);
  const real = globalThis.fetch;
  globalThis.fetch = /** @type {any} */ (page);
  return { ...k, asked, end: () => { globalThis.fetch = real; }, results: async () => (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'fetch').map((/** @type {any} */ e) => e.data) };
}

test("fetch in her turn: another page of a site whose one page was typed is asked of nobody, neither the site, a reader nor a model's own fetch, and the answer says what to do and repeats no address; the page typed is read", async () => {
  const k = await counted([fetching('https://kelp.example/hours?day=sunday'), fetching('http://otter.example/'), fetching('https://kelp.example/menu'), done]);
  try {
    k.agent.send('What is on https://kelp.example/menu today?', { typed: true });
    await idleAtOnce(k);
    const got = await k.results();
    assert.deepEqual(got.slice(0, 2).map((/** @type {any} */ d) => [d.ok, d.content]), [[false, `Error: ${NOT_GIVEN}`], [false, `Error: ${NOT_GIVEN}`]]);
    assert.match(got[2].content, /^Source: https:\/\/kelp\.example\/menu \(read directly\)/);
    assert.deepEqual(k.asked, ['https://kelp.example/menu'], 'one request in all, for the page typed');
    assert.equal(k.requests.length, 4, "and no model was asked but for her turn's four steps");
  } finally {
    k.end();
  }
});

test('her helper follows the same rule: a page of its own guess is asked of nobody, and one its search found is read', async () => {
  const k = await counted([{ toolCalls: [{ name: 'task', input: { prompt: 'Compare the tours on https://kelp.example/tours' } }] }, done], {
    utility: [fetching('https://kelp.example/tours'), { toolCalls: [{ name: 'web_search', input: { query: 'kelp tours' } }] }, fetching('https://kelp.example/tours'), { text: 'Found it.' }],
  });
  try {
    k.agent.send('Which tour is cheaper?', { typed: true });
    await idleAtOnce(k);
    const got = await k.results();
    assert.deepEqual(got.map((/** @type {any} */ d) => [Boolean(d.task), d.ok]), [[true, false], [true, true]]);
    assert.equal(got[0].content, `Error: ${NOT_GIVEN}`);
    assert.deepEqual(k.asked.map((u) => new URL(u).host), ['mcp.exa.ai', 'kelp.example'], 'the search, then the page it found');
  } finally {
    k.end();
  }
});

test("a line annai or a plugin sends for them gives nothing: a photo's part shown to her, its file's name in the line, and a plugin's own send; typed, the same words give them", async () => {
  const k = await agentKit([[done, done, done]]);
  await k.ws.write(k.trip, '/files/p.webp', new TextEncoder().encode('4032x3024'), { author: 'user', type: 'image/webp', meta: { width: 4032, height: 3024 } });
  const urls = ['https://kelp.example/', 'https://otter.example/menu'];
  k.agent.send('Look at this part of "/trip/files/Menu at kelp.example today.jpg".', { photos: [{ path: '/trip/files/p.webp', region: [0, 0, 0.5, 0.5] }] }); // as file.js sends it
  await idleAtOnce(k);
  sendToShiori({ agent: k.agent }, 'What is on otter.example/menu?');
  await idleAtOnce(k);
  assert.equal((await k.events(['msg.user'])).length, 2);
  assert.deepEqual(await Promise.all(urls.map((u) => given(k.store, k.trip, u))), [false, false]);
  k.agent.send('Menu at kelp.example, and otter.example/menu', { typed: true });
  await idleAtOnce(k);
  assert.deepEqual(await Promise.all(urls.map((u) => given(k.store, k.trip, u))), [true, true]);
});

test('a button tapped while she is saying a question of hers, taken as its answer, gives nothing', async (t) => {
  useClock(t);
  const button = 'kelp.example/day';
  const k = await agentKit([[
    { toolCalls: [{ name: 'show', input: { card: { title: 'Hours', choice: [button, 'No'] } } }, { name: 'sleep', input: {} }] },
    { toolCalls: [{ name: 'ask', input: { question: 'Shall I check?', options: ['Yes', 'No'] } }] },
    done, done,
  ]], { voice: { playMs: 1000 } });
  k.agent.send('When does it close?', { typed: true });
  await idleAtOnce(k, 20_000);
  k.agent.send('And tomorrow?', { typed: true });
  await until(() => k.voice.speaker.speaking, 20_000);
  k.agent.send(button, { chose: true }); // as talk.js sends a card's button
  await idleAtOnce(k, 60_000);
  assert.ok((await k.events(['msg.user'])).some((/** @type {any} */ e) => e.data.answer && e.data.text === button), 'taken as her question\'s answer');
  assert.equal(await given(k.store, k.trip, `https://${button}`), false);
});

test('with two halves, what they type into the box is given, a reply to a question among it; a tap and a "This was for Shiori" are not', async (t) => {
  useClock(t);
  const calls = (/** @type {[string, any][]} */ ...c) => ({ toolCalls: [...c.map(([name, input]) => ({ name, input })), { name: 'sleep', input: {} }] });
  const asks = (/** @type {string} */ option) => ({ toolCalls: [{ name: 'ask', input: { question: 'Which page?', options: [option, 'Neither'] } }] });
  const say = calls(['speak', { text: 'Right.' }]);
  const k = await agentKit([[asks('tapped.example'), say, asks('other.example'), say, say]], { koe: { type: { rules: [{ match: '.', reply: calls(['speak', { text: 'One moment.' }]) }] } } });
  const waiting = () => until(() => k.agent.kokoro.pendingId !== null && !k.agent.koe.busy, 20_000);
  k.agent.send('Look at typed.example/a', { typed: true });
  await waiting();
  k.agent.answer(k.agent.kokoro.pendingId, 'tapped.example');
  await idleAtOnce(k, 20_000);
  k.agent.send('And now?', { typed: true });
  await waiting();
  k.agent.send('neither, try reply.example/b', { typed: true });
  await idleAtOnce(k, 20_000);
  k.agent.send('button.example/x', { chose: true });
  await idleAtOnce(k, 20_000);
  k.agent.send('claimed.example', { claim: 'h1' });
  await idleAtOnce(k, 20_000);
  /** @type {Record<string, boolean>} */
  const got = {};
  for (const u of ['typed.example/a', 'reply.example/b', 'tapped.example/', 'button.example/x', 'claimed.example/']) got[u] = await given(k.store, k.trip, `https://${u}`);
  assert.deepEqual(got, { 'typed.example/a': true, 'reply.example/b': true, 'tapped.example/': false, 'button.example/x': false, 'claimed.example/': false });
});

test("a line typed into Koe's live voice, written there at once, gives its address; one a plugin sends into it doesn't", async () => {
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.2) }, { said: 'Sure.', audio: tone(0.2) }]);
  try {
    await k.voice.unlock();
    k.agent.send('What is on https://kelp.example/menu?', { typed: true });
    await soon(async () => (await k.events(['msg.user'])).length === 1, 5000);
    await until(() => k.agent.live.state === 'open' && !k.agent.live.busy, 5000);
    k.agent.send('What is on https://otter.example/menu?');
    await soon(async () => (await k.events(['msg.user'])).length === 2, 5000);
    assert.deepEqual([await given(k.store, k.trip, 'https://kelp.example/menu'), await given(k.store, k.trip, 'https://otter.example/menu')], [true, false]);
  } finally {
    await k.done();
  }
});

test('the log is read from its newest end: the address the last search found costs one long answer, however long the trip', async () => {
  const k = await talk();
  const long = (/** @type {number} */ n) => ['title\turl\tsnippet', ...Array.from({ length: 30 }, (_, i) => `Tour ${i}\thttps://kelp.example/${n}/${i}\t${'Two hours on the water. '.repeat(4)}`)].join('\n');
  for (let n = 0; n < 40; n++) await k.result('web_search', long(n));
  let reads = 0;
  const tx = k.store.tx;
  k.store.tx = /** @type {any} */ ((/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => { if (names.includes('blobs')) reads++; return tx.call(k.store, names, mode, fn); });
  assert.equal(await k.given('https://kelp.example/39/0'), true);
  assert.equal(reads, 1);
});

test("the model's own fetch reading a page is no search: what it names is given by nothing", async () => {
  const k = await counted([fetching('https://kelp.example/menu'), fetching('https://otter.example/more'), done], {}, () => new Response('', { status: 403 }));
  try {
    const type = /** @type {any} */ (k.llm.types().get('scripted'));
    const run = type.run;
    // The step fetch asks of a model with its own fetch tool: it answers with the page's words, and names another page as a source.
    type.run = (/** @type {any} */ c) => (c.request.needsProviderTool === 'fetch'
      ? (async function* () {
        yield { type: 'citation', url: 'https://otter.example/more' };
        yield { type: 'text', text: 'Kelp Menu' };
        yield { type: 'stop', reason: 'end' };
      })()
      : run(c));
    k.agent.send('What is on https://kelp.example/menu today?', { typed: true });
    await idleAtOnce(k);
    const got = await k.results();
    assert.match(got[0].content, /^Source: https:\/\/kelp\.example\/menu \(read with model-0's fetch tool\)/);
    assert.equal(got[1].content, `Error: ${NOT_GIVEN}`);
    assert.ok((await k.events(['model.turn'])).some((/** @type {any} */ e) => e.data.tag === 'fetch' && e.data.citations?.length === 1), "fetch's step is in the log with its source");
  } finally {
    k.end();
  }
});

test("fetch's description says which pages it opens, and to search first for any other", async () => {
  const k = await counted([done]);
  k.end();
  const fetchTool = k.registry.list('tool').find((/** @type {any} */ t) => t.name === 'fetch');
  assert.match(fetchTool.description, /at an address the user typed, with any longer path or \? part their question needs, or at one a search found, just as found\. For any other page, one that a page links to among them, search first\./);
});

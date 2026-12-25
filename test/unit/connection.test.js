// A provider's extra headers (src/core/llm/connection.js): their values are kept as its key is. Every value here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMemoryStore } from '../fakes/store-memory.js';
import { hostKit, refuseEach } from './package-kit.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, SYS_SETTINGS } from '../../src/core/scopes.js';
import { readAppSettings } from '../../src/core/settings.js';
import { readConfig, newProvider, saveProvider, providerOf, endpointOf, removeProviderRecords, keepConnections, setKey, getKey } from '../../src/core/llm/config.js';
import { keyPrint } from '../../src/core/llm/kept.js';
import { createLlm } from '../../src/core/llm/service.js';
import { callOnce } from '../../src/core/llm/call.js';
import { modelTrace } from '../../src/core/llm/trace.js';
import { Transcript } from '../../src/core/agent/transcript.js';
import { TALK_TAG } from '../../src/core/agent/log.js';
import { logEvent } from '../../src/core/events.js';
import { knownSecrets, withoutSecretsIn } from '../../src/core/agent/net.js';
import { exportArchive, peekArchive, importArchive, PRESETS } from '../../src/core/archive.js';
import { keyNames } from '../../src/ui/screens/plugin-install.js';
import { text } from '../../src/core/bytes.js';

const GATE = 'made-up-gate-word-77';
const FIRST = 'made-up-first-word-11';
const ORG = 'Example Walks';
const ABILITIES = { chat: { kind: 'chat', type: 'chat-completions' } };

async function device() {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  return { store, ws };
}

const pathOf = (/** @type {string} */ id) => `/llm/providers/${id}.json`;
const stored = async (/** @type {any} */ ws, /** @type {string} */ id) => ws.readJSON(SYS_SETTINGS, pathOf(id));
const secretsOf = (/** @type {any} */ store) => store.tx(['secrets'], 'readonly', async (/** @type {any} */ t) => Object.fromEntries(await Promise.all((await t.listSecretIds()).map(async (/** @type {string} */ id) => [id, await t.getSecret(id)]))));
/** What an annai from before wrote: the record as typed. @param {any} ws @param {any} rec */
const oldSave = (ws, rec) => ws.write(SYS_SETTINGS, pathOf(rec.id), rec, { author: 'user' });
/** annai's own files, for a plugin install. */
const ownFiles = async (/** @type {any} */ url) => {
  const u = new URL(String(url), 'http://annai.test');
  return new Response(await readFile(new URL(`.${u.pathname}`, new URL('../../', import.meta.url))).catch(() => 'not found'));
};

/** The entries of a plain export of everything that hold any of these words. @param {any} store @param {...string} words */
async function exported(store, ...words) {
  const { zip } = await peekArchive((await exportArchive(store, { kind: 'everything', include: PRESETS.backup, app: '0.1.0' })).blob);
  const out = [];
  for (const n of zip.names()) {
    const held = text(await zip.read(n));
    if (words.some((w) => held.includes(w))) out.push(n);
  }
  return out;
}

test("a header typed on a provider's page is kept like the key: its name in the settings, its value in secrets, and a call sends it as before", async () => {
  const { store, ws } = await device();
  const p = newProvider('provider-another-address', { user: { name: 'Mine', baseUrl: 'https://gate.example/v1', headers: { 'X-Gate': GATE, 'OpenAI-Organization': ORG }, abilities: ABILITIES } });
  await saveProvider(ws, p);
  assert.deepEqual((await stored(ws, p.id)).user.headers, { 'X-Gate': '', 'OpenAI-Organization': ORG });
  assert.deepEqual(await secretsOf(store), { [`llm:${p.id}:headers`]: { 'X-Gate': GATE } });
  const rec = (await readConfig(ws)).providers[p.id];
  assert.deepEqual(rec, p, 'as it was typed, for the page and the calls');
  assert.deepEqual(endpointOf(rec, 'chat').headers, { 'X-Gate': GATE, 'OpenAI-Organization': ORG });
  assert.ok((await knownSecrets(store))?.includes(GATE), 'blanked wherever annai blanks its keys');
  assert.ok(!(await knownSecrets(store))?.includes(ORG), "an organization's name is no key");
});

test('no plain export holds a header: not as typed, not once it is replaced, not after its provider is removed', async () => {
  const { store, ws } = await device();
  const p = newProvider('provider-another-address', { user: { baseUrl: 'https://gate.example/v1', headers: { 'X-Gate': FIRST }, abilities: ABILITIES } });
  await saveProvider(ws, p);
  assert.deepEqual(await exported(store, FIRST), []);
  const now = (await readConfig(ws)).providers[p.id];
  await saveProvider(ws, { ...now, user: { ...now.user, headers: { 'X-Gate': GATE } } });
  assert.deepEqual(await exported(store, FIRST, GATE), []);
  await removeProviderRecords(ws, p.id);
  assert.deepEqual(await exported(store, FIRST, GATE), []);
  assert.deepEqual(await secretsOf(store), {}, 'removing means removing');
});

test('a header taken off the page is gone from secrets with the save', async () => {
  const { store, ws } = await device();
  const p = newProvider('provider-another-address', { user: { baseUrl: 'https://gate.example/v1', headers: { 'X-Gate': GATE }, abilities: ABILITIES } });
  await saveProvider(ws, p);
  await saveProvider(ws, { ...p, user: { ...p.user, headers: {} } });
  assert.deepEqual(await secretsOf(store), {});
  assert.deepEqual(endpointOf((await readConfig(ws)).providers[p.id], 'chat').headers, {});
});

test("a description's header the user removed stays removed, and one they changed is theirs", async () => {
  const { ws } = await device();
  const p = newProvider('provider-openrouter', { template: { version: '1', values: { baseUrl: 'https://gate.example/v1', headers: { 'X-Title': 'annai', 'X-Region': 'here' }, abilities: ABILITIES } }, user: { headers: { 'X-Title': null, 'X-Region': 'elsewhere' } } });
  await saveProvider(ws, p);
  assert.deepEqual((await stored(ws, p.id)).user.headers, { 'X-Title': null, 'X-Region': '' });
  assert.deepEqual(endpointOf((await readConfig(ws)).providers[p.id], 'chat').headers, { 'X-Region': 'elsewhere' });
});

test('a save is whole or not at all: on a phone with no room, the record and what it keeps stay as they were', async () => {
  const { store, ws } = await device();
  const p = newProvider('provider-another-address', { user: { baseUrl: 'https://gate.example/v1', headers: { 'X-Gate': FIRST }, abilities: ABILITIES } });
  await saveProvider(ws, p);
  const was = [await stored(ws, p.id), await secretsOf(store)];
  const next = { ...p, user: { ...p.user, name: 'Renamed', headers: { 'X-Gate': GATE } } };
  assert.ok((await refuseEach(ws, () => saveProvider(ws, next), async (n) => assert.deepEqual([await stored(ws, p.id), await secretsOf(store)], was, `write ${n}`))) >= 2);
  assert.deepEqual(endpointOf((await readConfig(ws)).providers[p.id], 'chat').headers, { 'X-Gate': GATE });
});

/** A device as an annai from before left it: a provider whose header was replaced, another removed, a key and an organization. */
async function before() {
  const d = await device();
  const p = newProvider('provider-another-address', { user: { name: 'Mine', baseUrl: 'https://gate.example/v1', headers: { 'X-Gate': FIRST, 'OpenAI-Organization': ORG }, abilities: { chat: { ...ABILITIES.chat, baseUrl: 'https://chat.example/v1' } } } });
  await oldSave(d.ws, p);
  const now = { ...p, user: { ...p.user, headers: { ...p.user.headers, 'X-Gate': GATE } } };
  await oldSave(d.ws, now);
  await setKey(d.store, p.id, 'made-up-model-word-33');
  const gone = newProvider('provider-another-address', { user: { headers: { 'X-Gate': 'made-up-gone-word-22' } } });
  await oldSave(d.ws, gone);
  await d.ws.delete(SYS_SETTINGS, pathOf(gone.id), { author: 'user' });
  assert.ok((await exported(d.store, FIRST, GATE, 'made-up-gone-word-22')).length >= 3, 'as it was');
  return { ...d, rec: now };
}

test("an older annai's settings move at the first start, once: nothing lost, nothing asked, and no earlier version stays", async () => {
  const { store, ws, rec } = await before();
  const was = endpointOf((await readConfig(ws)).providers[rec.id], 'chat');
  const print = await keyPrint('made-up-model-word-33', was.baseUrl, was.headers);
  assert.equal(await keepConnections(ws), true);
  assert.deepEqual(await exported(store, FIRST, GATE, 'made-up-gone-word-22'), []);
  assert.deepEqual((await readConfig(ws)).providers[rec.id], rec, 'the page and the calls see what they saw');
  const now = endpointOf((await readConfig(ws)).providers[rec.id], 'chat');
  assert.deepEqual(now, was);
  assert.equal(await keyPrint('made-up-model-word-33', now.baseUrl, now.headers), print, 'so what a provider keeps is still found and deleted');
  assert.equal((await stored(ws, rec.id)).user.headers['OpenAI-Organization'], ORG);
  assert.equal(await getKey(store, rec.id), 'made-up-model-word-33');
  // Once: the next start reads, and writes nothing.
  const last = await store.tx(['events'], 'readonly', (t) => t.lastSeq(SYS_SETTINGS));
  assert.equal(await keepConnections(ws), false);
  assert.equal(await store.tx(['events'], 'readonly', (t) => t.lastSeq(SYS_SETTINGS)), last);
});

test("a provider whose abilities have addresses of their own calls each at its own after the update", async () => {
  const { store, ws } = await device();
  const at = (/** @type {string} */ name) => `https://gate.example/openai/deployments/${name}/v1`;
  const abilities = { chat: { ...ABILITIES.chat, baseUrl: at('whisper-01') }, speech: { kind: 'transcription', type: 'transcriptions', baseUrl: at('tts-hd-01') } };
  const p = newProvider('provider-another-address', { user: { baseUrl: at('gpt-4o-mini'), headers: { 'X-Gate': GATE }, abilities } });
  await oldSave(ws, p);
  await keepConnections(ws);
  const rec = (await readConfig(ws)).providers[p.id];
  assert.deepEqual(['chat', 'speech'].map((a) => endpointOf(rec, a).baseUrl), [at('whisper-01'), at('tts-hd-01')]);
  assert.equal(providerOf(rec).baseUrl, at('gpt-4o-mini'));
});

test('a phone whose providers hold no header now moves too: one replaced before the update is in no history afterwards', async () => {
  const { store, ws } = await device();
  const p = newProvider('provider-another-address', { user: { headers: { 'X-Gate': FIRST } } });
  await oldSave(ws, p);
  await oldSave(ws, { ...p, user: {} });
  assert.equal(await keepConnections(ws), true);
  assert.deepEqual(await exported(store, FIRST), []);
  assert.deepEqual(await stored(ws, p.id), { ...p, user: {} });
});

test('the move is whole or not at all: on a phone with no room everything stays as it was, and the next start does it', async () => {
  const { store, ws, rec } = await before();
  const was = [await stored(ws, rec.id), await secretsOf(store), await exported(store, FIRST, GATE, 'made-up-gone-word-22')];
  assert.ok((await refuseEach(ws, () => keepConnections(ws), async (n) => assert.deepEqual([await stored(ws, rec.id), await secretsOf(store), await exported(store, FIRST, GATE, 'made-up-gone-word-22')], was, `write ${n}`))) >= 2);
  assert.deepEqual((await readConfig(ws)).providers[rec.id], rec);
  assert.deepEqual(await exported(store, FIRST, GATE, 'made-up-gone-word-22'), []);
});

test("an older annai after a rollback reads the key, every record and its addresses; what is typed in it moves at the next annai's start, beside what was kept", async () => {
  const { store, ws, rec } = await before();
  await keepConnections(ws);
  const old = await stored(ws, rec.id);
  assert.equal(await getKey(store, rec.id), 'made-up-model-word-33', 'the key as it was, under its own id');
  assert.deepEqual([old.user.baseUrl, old.user.abilities.chat.baseUrl], [rec.user.baseUrl, rec.user.abilities.chat.baseUrl], 'so it calls where it called');
  assert.equal(old.user.headers['X-Gate'], '', 'what it loses until it is updated, or typed again: the value');
  // The older annai saves the record with a header typed in it.
  await oldSave(ws, { ...old, user: { ...old.user, headers: { ...old.user.headers, 'X-Other': 'made-up-other-word-44' } } });
  assert.equal(endpointOf((await readConfig(ws)).providers[rec.id], 'chat').headers['X-Other'], 'made-up-other-word-44', 'read as it is until it moves');
  assert.equal(await keepConnections(ws), true);
  assert.deepEqual(endpointOf((await readConfig(ws)).providers[rec.id], 'chat').headers, { 'X-Gate': GATE, 'OpenAI-Organization': ORG, 'X-Other': 'made-up-other-word-44' });
  assert.deepEqual(await exported(store, 'made-up-other-word-44'), []);
});

test("an older annai's backup brought back moves again", async () => {
  const a = await before();
  const { blob } = await exportArchive(a.store, { kind: 'everything', include: PRESETS.backup, app: '0.1.0' });
  const b = await device();
  await keepConnections(b.ws);
  await importArchive(b.store, await peekArchive(blob), { settings: 'replace' });
  assert.equal(await keepConnections(b.ws), true);
  assert.deepEqual((await readConfig(b.ws)).providers[a.rec.id], a.rec);
  assert.deepEqual(await exported(b.store, FIRST, GATE, 'made-up-gone-word-22'), []);
  assert.equal((await readAppSettings(b.ws)).connectionsKept, true);
});

test("after an import, the providers' records move as they do at a start, with no restart", async () => {
  const k = await hostKit();
  const p = newProvider('provider-another-address', { user: { baseUrl: 'https://gate.example/v1', headers: { 'X-Gate': GATE }, abilities: ABILITIES } });
  await oldSave(k.ws, p);
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: ownFiles });
  await llm.restorePlugins({ imported: true });
  assert.equal((await stored(k.ws, p.id)).user.headers['X-Gate'], '');
  assert.deepEqual(await exported(k.store, GATE), []);
});

test('a backup without keys onto another phone names what is missing and never sends a blank; one with keys brings all of it', async () => {
  const a = await before();
  await keepConnections(a.ws);
  const into = async (/** @type {any} */ o) => {
    const { blob } = await exportArchive(a.store, { kind: 'everything', include: PRESETS.backup, app: '0.1.0', ...o });
    const b = await device();
    await importArchive(b.store, await peekArchive(blob, o.passphrase), { settings: 'replace', secrets: true });
    return { ...b, rec: (await readConfig(b.ws)).providers[a.rec.id] };
  };
  const plain = await into({});
  assert.deepEqual(providerOf(plain.rec).headers, { 'X-Gate': '', 'OpenAI-Organization': ORG }, 'the page shows which');
  assert.deepEqual(endpointOf(plain.rec, 'chat').headers, { 'OpenAI-Organization': ORG });
  const kept = await into({ passphrase: 'pine needle and bark', secrets: true, iterations: 100_000 });
  assert.deepEqual(kept.rec, a.rec);
});

test("the warning about what a plugin can read names a provider once, whatever of its connection annai keeps", async () => {
  const k = await hostKit();
  const p = newProvider('provider-another-address', { user: { name: 'My gate', headers: { 'X-Gate': GATE } } });
  await saveProvider(k.ws, p);
  assert.deepEqual(await keyNames(k.host), ['My gate']);
  await setKey(k.store, p.id, 'made-up-model-word-33');
  assert.deepEqual(await keyNames(k.host), ['My gate']);
});

test("a server that says a header back leaves none in the Trace, whatever the header's name", async () => {
  const k = await hostKit();
  const said = `refused ${GATE} and ${FIRST}`;
  const fetch = async (/** @type {any} */ url) => (new URL(String(url), 'http://annai.test').origin === 'https://gate.example' ? Response.json({ error: { message: said } }, { status: 403 }) : ownFiles(url));
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch });
  const id = await llm.addProvider('provider-openai', { key: 'made-up-model-word-33', roles: 'recommended' });
  const rec = (await llm.config()).providers[id];
  await saveProvider(k.ws, { ...rec, user: { ...rec.user, baseUrl: 'https://gate.example/v1', headers: { 'X-Gate': GATE, Authorization: `Bearer ${FIRST}` } } });
  await assert.rejects(llm.call({ role: 'main', request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] } }));
  const log = (await k.log()).filter((/** @type {any} */ e) => ['net.request', 'model.turn'].includes(e.type));
  assert.ok(log.some((/** @type {any} */ e) => e.type === 'net.request' && e.data.url.startsWith('https://gate.example/v1')), 'the request is there');
  for (const word of [GATE, FIRST]) assert.ok(!JSON.stringify(log).includes(word), word);
  assert.ok((await knownSecrets(k.store))?.includes(FIRST), 'the token alone, as a server says it back');
});

/**
 * A trip's conversation after one call with these headers (it fails at the network: what the call tells the Trace is told before), and one reply of
 * Shiori's with a tool call, opened again from the log. Gives her words as it reads them.
 * @param {Record<string, string>} headers @param {string} words @param {Record<string, unknown>} input
 */
async function talked(headers, words, input) {
  const { store, ws } = await device();
  const trip = await createTrip(ws, { title: 'Harbour towns', start: '2027-04-01', end: '2027-04-02' });
  await saveProvider(ws, newProvider('provider-another-address', { user: { baseUrl: 'https://gate.example/v1', headers, abilities: ABILITIES } }));
  await logEvent(store, trip, { type: 'msg.user', actor: 'user', data: { text: 'What is on today?' } });
  const trace = modelTrace(store, trip);
  const endpoint = { id: 'pv/chat', provider: 'pv', ability: 'chat', type: 'x', name: 'Mine', baseUrl: 'https://gate.example/v1', headers, tunables: {}, extraBody: {} };
  await assert.rejects(callOnce(/** @type {any} */ ({
    type: { id: 'x', request: () => ({ url: 'https://gate.example/v1/chat', headers: {}, body: {} }), read: async () => ({}) }, endpoint,
    model: { id: 'm', name: 'M', providerId: 'm', tunables: {}, extraBody: {}, reasoning: {}, input: ['text'], providerTools: [] }, key: null,
    request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] }, trace, fetch: async () => { throw new TypeError('off'); },
  })));
  const parts = [{ type: /** @type {const} */ ('text'), text: words }, { type: /** @type {const} */ ('tool_call'), id: 'c1', name: 'search', input }];
  await trace.turn({ role: 'main', level: 'off', answeredBy: 'M', attempts: [], usage: null, cost: 0, tag: TALK_TAG, wake: 'w1' }, words, '', parts);
  const log = await Transcript.load(store, trip);
  return { store, kept: /** @type {any} */ (log.messages.at(-1)?.parts) };
}

test('a header whose value is words stays in a conversation, which opens and reads as it was said, and in what a plugin answers', async () => {
  const words = 'It is true: your travel guide is looking.';
  const { store, kept } = await talked({ 'X-Bypass-Cache': 'true', 'X-Client': 'travel guide' }, words, { open: true });
  assert.deepEqual([kept[0].text, kept[1].input], [words, { open: true }]);
  assert.deepEqual(await withoutSecretsIn(store, { title: words }), { title: words });
});

test("a header's value that is a number in a tool call stays a number: the conversation opens, the words blanked", async () => {
  const { kept } = await talked({ 'X-Client-Id': '20270401' }, 'Client 20270401 is looking.', { day: 20270401 });
  assert.deepEqual([kept[0].text, kept[1].input], ['Client «key» is looking.', { day: 20270401 }]);
});

test("a header's value that may be a key is blanked: under a credential's name, Cookie among them, or with a digit in it", async () => {
  const [bearer, cookie] = ['lettersonlyword', 'session=abcdefgh'];
  const { store, kept } = await talked({ Authorization: `Bearer ${bearer}`, Cookie: cookie, 'X-Gate': GATE }, `${bearer}, ${cookie} and ${GATE}.`, {});
  assert.equal(kept[0].text, '«key», «key» and «key».');
  assert.deepEqual(await withoutSecretsIn(store, [bearer, cookie, GATE]), ['«key»', '«key»', '«key»']);
});

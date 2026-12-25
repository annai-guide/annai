// What a provider's connection keeps like its key (src/core/llm/connection.js): the values of its extra headers, and any part of an address that may be a
// key. Every value here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMemoryStore } from '../fakes/store-memory.js';
import { hostKit } from './package-kit.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, SYS, SYS_SETTINGS } from '../../src/core/scopes.js';
import { logEvent } from '../../src/core/events.js';
import { readAppSettings } from '../../src/core/settings.js';
import { readConfig, newProvider, saveProvider, providerOf, endpointOf, removeProviderRecords, keepConnections, setKey, getKey } from '../../src/core/llm/config.js';
import { keyPrint } from '../../src/core/llm/kept.js';
import { sameOrigin } from '../../src/core/llm/contract.js';
import { addressShown } from '../../src/core/llm/provider-desc.js';
import { createLlm } from '../../src/core/llm/service.js';
import { knownSecrets } from '../../src/core/agent/net.js';
import { exportArchive, peekArchive, importArchive, PRESETS } from '../../src/core/archive.js';
import { keyNames } from '../../src/ui/screens/plugin-install.js';
import { text } from '../../src/core/bytes.js';

const GATE = 'made-up-gate-word-77';
const FIRST = 'made-up-first-word-11';
const PART = 'mAdEuPpart0123456789';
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
  assert.deepEqual(await secretsOf(store), { [`llm:${p.id}:connection`]: { headers: { 'X-Gate': GATE } } });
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

/** A device as an annai from before left it: a provider whose header was replaced, another removed, a key and an organization. */
async function before() {
  const d = await device();
  const p = newProvider('provider-another-address', { user: { name: 'Mine', baseUrl: `https://gate.example/${PART}/v1`, headers: { 'X-Gate': FIRST, 'OpenAI-Organization': ORG }, abilities: { chat: { ...ABILITIES.chat, baseUrl: `https://chat.example/${PART}` } } } });
  await oldSave(d.ws, p);
  const now = { ...p, user: { ...p.user, headers: { ...p.user.headers, 'X-Gate': GATE } } };
  await oldSave(d.ws, now);
  await setKey(d.store, p.id, 'made-up-model-word-33');
  const gone = newProvider('provider-another-address', { user: { headers: { 'X-Gate': 'made-up-gone-word-22' } } });
  await oldSave(d.ws, gone);
  await d.ws.delete(SYS_SETTINGS, pathOf(gone.id), { author: 'user' });
  // What its Trace says of calls to that provider: the address whole, and a server's words.
  await logEvent(d.store, SYS, { type: 'net.request', actor: 'system', data: { kind: 'model', providerModel: 'example-1', url: `https://gate.example/${PART}/v1/chat/completions`, status: 403, error: `client ${FIRST} is not allowed here`, usage: { input: 3 } } });
  await logEvent(d.store, SYS, { type: 'model.turn', actor: 'system', data: { answeredBy: null, cost: 0.5, attempts: [{ name: 'Example 1', outcome: 'auth', ms: 3, error: `client made-up-gone-word-22 and ${encodeURIComponent(GATE)}` }] } });
  assert.ok((await exported(d.store, FIRST, GATE, PART, 'made-up-gone-word-22')).length >= 3, 'as it was');
  return { ...d, rec: now };
}

test("an older annai's settings move at the first start, once: nothing lost, nothing asked, and no earlier version stays", async () => {
  const { store, ws, rec } = await before();
  const was = endpointOf((await readConfig(ws)).providers[rec.id], 'chat');
  const print = await keyPrint('made-up-model-word-33', was.baseUrl, was.headers);
  assert.equal(await keepConnections(ws), true);
  assert.deepEqual(await exported(store, FIRST, GATE, PART, 'made-up-gone-word-22'), []);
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

test("the move blanks the Trace's lines from before as the Trace does now, and nothing else in them, nor what anyone said in a conversation", async () => {
  const { store, ws } = await before();
  const trip = await createTrip(ws, { title: 'Harbour towns', start: '2027-04-01', end: '2027-04-02' });
  await logEvent(store, trip, { type: 'msg.user', actor: 'user', data: { text: `is ${GATE} the right word?` } });
  await logEvent(store, trip, { type: 'error', actor: 'system', data: { kind: 'model', message: `gate.example said ${GATE}.` } });
  await logEvent(store, trip, { type: 'net.request', actor: 'system', data: { kind: 'model', providerModel: PART, url: 'https://gate.example/v1', status: 200 } }); // a model named so
  const all = async (/** @type {string} */ scope) => store.tx(['events'], 'readonly', (t) => t.listEvents(scope));
  const [sys, was] = [await all(SYS), await all(trip)];
  await keepConnections(ws);
  const [request, turn] = (await all(SYS)).filter((e) => ['net.request', 'model.turn'].includes(e.type));
  const [had] = sys.filter((e) => e.type === 'net.request');
  assert.deepEqual(request, { ...had, data: { ...had.data, url: 'https://gate.example/«key»/v1/chat/completions', error: 'client «key» is not allowed here' } });
  assert.deepEqual([turn.data.cost, turn.data.attempts], [0.5, [{ name: 'Example 1', outcome: 'auth', ms: 3, error: 'client «key» and «key»' }]]);
  assert.deepEqual((await all(trip)).map((e) => [e.seq, e.type, e.data]), was.map((e) => [e.seq, e.type, e.type === 'error' ? { ...e.data, message: 'gate.example said «key».' } : e.data]));
});

test('a phone whose providers say nothing of the kind moves too: a header replaced before the update is in no history afterwards', async () => {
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
  const real = store.tx.bind(store);
  store.tx = /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => real(stores, mode, mode === 'readwrite' ? async (/** @type {any} */ t) => { await fn(t); throw new Error('no room'); } : fn));
  await assert.rejects(keepConnections(ws), /no room/);
  store.tx = real;
  assert.deepEqual(await stored(ws, rec.id), rec);
  assert.deepEqual(Object.keys(await secretsOf(store)), [`llm:${rec.id}`]);
  assert.equal(await keepConnections(ws), true);
  assert.deepEqual((await readConfig(ws)).providers[rec.id], rec);
});

test("an older annai after a rollback still reads the key and every record; what is typed in it moves at the next annai's start, beside what was kept", async () => {
  const { store, ws, rec } = await before();
  await keepConnections(ws);
  const old = await stored(ws, rec.id);
  assert.equal(await getKey(store, rec.id), 'made-up-model-word-33', 'the key as it was, under its own id');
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
  assert.deepEqual(await exported(b.store, FIRST, GATE, PART, 'made-up-gone-word-22'), []);
  assert.equal((await readAppSettings(b.ws)).connectionsKept, true);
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
  assert.equal(providerOf(plain.rec).baseUrl, 'https://gate.example/«key»/v1');
  assert.equal(addressShown(providerOf(plain.rec).baseUrl), "Part of this address isn't on this device: type the whole address, with what belongs in place of «key».");
  const to = endpointOf(plain.rec, 'chat');
  assert.deepEqual(to.headers, { 'OpenAI-Organization': ORG });
  assert.throws(() => sameOrigin(to, to.baseUrl), /has no working address\. Give its address in Settings → Models/);
  const kept = await into({ passphrase: 'pine needle and bark', secrets: true, iterations: 100_000 });
  assert.deepEqual(kept.rec, a.rec);
});

test("a part of an address that may be a key is kept apart in the settings, the ability's own address too, and words in an address stay", async () => {
  const { store, ws } = await device();
  const p = newProvider('provider-another-address', { user: { baseUrl: `https://gate.example/${PART}/v1?token=short`, abilities: { chat: { ...ABILITIES.chat, baseUrl: 'https://chat.example/compatible-mode/v1' } } } });
  await saveProvider(ws, p);
  const { user } = await stored(ws, p.id);
  assert.equal(user.baseUrl, 'https://gate.example/«key»/v1?token=«key»');
  assert.equal(user.abilities.chat.baseUrl, 'https://chat.example/compatible-mode/v1');
  assert.deepEqual((await readConfig(ws)).providers[p.id], p);
  assert.ok((await knownSecrets(store))?.includes(PART));
});

test("the warning about what a plugin can read names a provider once, whatever of its connection annai keeps", async () => {
  const k = await hostKit();
  const p = newProvider('provider-another-address', { user: { name: 'My gate', headers: { 'X-Gate': GATE } } });
  await saveProvider(k.ws, p);
  assert.deepEqual(await keyNames(k.host), ['My gate']);
  await setKey(k.store, p.id, 'made-up-model-word-33');
  assert.deepEqual(await keyNames(k.host), ['My gate']);
});

test("a server that says a header or a part of the address back leaves neither in the Trace, whatever the header's name", async () => {
  const k = await hostKit();
  const root = new URL('../../', import.meta.url);
  const said = `refused ${GATE} and ${FIRST} at /${PART}/`;
  const fetch = async (/** @type {any} */ url) => {
    const u = new URL(String(url), 'http://annai.test');
    if (u.origin === 'https://gate.example') return Response.json({ error: { message: said } }, { status: 403 });
    return new Response(await readFile(new URL(`.${u.pathname}`, root)).catch(() => 'not found'));
  };
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch });
  const id = await llm.addProvider('provider-openai', { key: 'made-up-model-word-33', roles: 'recommended' });
  const rec = (await llm.config()).providers[id];
  await saveProvider(k.ws, { ...rec, user: { ...rec.user, baseUrl: `https://gate.example/${PART}/v1`, headers: { 'X-Gate': GATE, Authorization: `Bearer ${FIRST}` } } });
  await assert.rejects(llm.call({ role: 'main', request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] } }));
  const log = (await k.log()).filter((/** @type {any} */ e) => ['net.request', 'model.turn'].includes(e.type));
  assert.ok(log.some((/** @type {any} */ e) => e.type === 'net.request' && /^https:\/\/gate\.example\/«key»\/v1/.test(e.data.url)), 'the request is there');
  for (const word of [GATE, FIRST, PART]) assert.ok(!JSON.stringify(log).includes(word), word);
  assert.ok((await knownSecrets(k.store))?.includes(FIRST), 'the token alone, as a server says it back');
});

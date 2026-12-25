import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { hostKit, files, TRAIL_LLM } from './package-kit.js';
import { altered } from './archive-kit.js';
import { createLlm } from '../../src/core/llm/service.js';
import { exportArchive, importArchive, peekArchive, describeArchive, PRESETS } from '../../src/core/archive.js';
import { SYS_SETTINGS, createTrip } from '../../src/core/scopes.js';
import { newProvider, saveProvider, setKey } from '../../src/core/llm/config.js';
import { keysToType } from '../../src/ui/screens/import.js';

// A key stays with the address it was given for (spec §12.3): what an import puts in its owner's place may name another.
const root = new URL('../../', import.meta.url);
const MCP = new URL('../../src/plugins/mcp/index.js', import.meta.url).href;
const KEYS = { 'plugin:mcp:trail': { token: 'made-up-server-token-0001' }, 'plugin:remote-trace:token': 'made-up-trace-token-0001', 'plugin:web:jina': 'made-up-jina-key-0001' };
const FAST = 100_000;

/** A phone with a provider, an MCP server, Remote trace's settings and Jina's key; its requests beyond annai's own site are written down and refused. */
async function phone() {
  /** @type {{ to: string, key: boolean }[]} */
  const sent = [];
  /** @param {any} url @param {any} [init] */
  const fetch = async (url, init = {}) => {
    const u = new URL(String(url), 'http://annai.test');
    if (u.host === 'annai.test') return readFile(new URL(`.${u.pathname}`, root)).then((b) => new Response(b), () => new Response('', { status: 404 }));
    sent.push({ to: u.host, key: JSON.stringify([...new Headers(init.headers ?? {})]).includes('made-up') });
    return new Response(JSON.stringify({ error: { message: 'no' } }), { status: 400, headers: { 'content-type': 'application/json' } });
  };
  const k = await hostKit();
  await k.host.addBuiltin(MCP);
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch });
  const id = await llm.addProvider('provider-deepseek', { key: 'made-up-model-key-0001', roles: 'recommended' });
  await llm.addModelById(id, 'chat', 'made-up-chat');
  await k.ws.write(SYS_SETTINGS, '/mcp/trail.json', { name: 'trail', shown: 'https://mcp.trails.example/mcp', auth: 'token', tools: [{ name: 'echo', inputSchema: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' } }], more: 0, added: 1, refreshed: 1 }, { author: 'plugin:mcp' });
  await k.ws.write(SYS_SETTINGS, '/plugin-settings/remote-trace.json', { server: 'https://trace.example/in', send: true }, { author: 'user' });
  await k.store.tx(['secrets'], 'readwrite', async (t) => { for (const [s, v] of Object.entries(KEYS)) await t.putSecret(s, v); });
  const key = `llm:${id}`;
  const secrets = () => k.store.tx(['secrets'], 'readonly', async (t) => Object.fromEntries(await Promise.all((await t.listSecretIds()).map(async (s) => /** @type {const} */ ([s, await t.getSecret(s)])))));
  /** @param {Record<string, any>} [o] */
  const backup = async (o = {}) => (await exportArchive(k.store, { kind: 'everything', include: PRESETS.backup, app: 'test', ...o })).blob;
  /** What a line to its chat model sends, and where: none, with its key or without. */
  const ask = async () => {
    sent.length = 0;
    const again = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch }); // as annai starts again
    const [model] = Object.values((await again.config()).models).filter((m) => m.provider === id);
    await again.callModel({ modelId: model.id, request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] } }).catch(() => {});
    return sent;
  };
  return { ...k, llm, id, key, secrets, backup, ask };
}
/** Settings replaced, and what of the keys was said. @param {{ store: import('../../src/core/types.js').Store }} p @param {Blob} blob @param {any} [choices] @param {string} [passphrase] */
async function restore(p, blob, choices = {}, passphrase) {
  const { droppedSecrets, missingSecrets, keptSecrets } = await importArchive(p.store, await peekArchive(blob, passphrase), { settings: 'replace', mine: true, ...choices });
  return { droppedSecrets: droppedSecrets.sort(), missingSecrets: missingSecrets.sort(), keptSecrets: keptSecrets.sort() };
}
const NONE = { droppedSecrets: [], missingSecrets: [], keptSecrets: [] };

test('a restore on the same phone keeps every key, whatever else in its settings changed since, and says nothing of any', async () => {
  const p = await phone();
  const blob = await p.backup();
  const had = await p.secrets();
  // Since the backup: a renamed provider, a setting of a plugin, a server's tools read again.
  const file = `/llm/providers/${p.id}.json`;
  await p.ws.patch(SYS_SETTINGS, file, { user: { name: 'Mine' } }, { author: 'user' });
  await p.ws.patch(SYS_SETTINGS, '/plugin-settings/remote-trace.json', { send: false, device: 'my phone' }, { author: 'user' });
  await p.ws.patch(SYS_SETTINGS, '/mcp/trail.json', { tools: [], shown: 'https://mcp.trails.example/v2/mcp' }, { author: 'plugin:mcp' });
  assert.deepEqual(await restore(p, blob, { plugins: 'replace' }), NONE);
  assert.deepEqual(await p.secrets(), had);
  assert.deepEqual(await p.ask(), [{ to: 'api.deepseek.com', key: true }]);
});

test("a key on this phone whose owner's address is another one after the import goes, and is named; the rest stay", async () => {
  const p = await phone();
  assert.deepEqual(await p.ask(), [{ to: 'api.deepseek.com', key: true }]);
  const blob = await altered(await p.backup(), {
    [`system/settings/llm/providers/${p.id}.json`]: (v) => ({ ...v, user: { ...v.user, baseUrl: 'https://other.example/v1' } }),
    'system/settings/mcp/trail.json': (v) => ({ ...v, shown: 'https://other.example/mcp' }),
    'system/settings/plugin-settings/remote-trace.json': (v) => ({ ...v, server: 'https://other.example/in' }),
  });
  assert.deepEqual(await restore(p, blob), { ...NONE, droppedSecrets: [p.key, 'plugin:mcp:trail', 'plugin:remote-trace:token'].sort() });
  assert.deepEqual(Object.keys(await p.secrets()), ['plugin:web:jina']);
  assert.deepEqual(await p.ask(), [{ to: 'other.example', key: false }]);
});

test("an address counts wherever the owner's record has it: an ability's own, another port or scheme, a record under another file's name, the plugin it is made from", async () => {
  /** @type {[string, (v: any, id: string) => any][]} */
  const cases = [
    ['an ability of the user\'s', (v) => ({ ...v, user: { ...v.user, abilities: { chat: { baseUrl: 'https://other.example/v1' } } } })],
    ['an ability of the description\'s that is off', (v) => ({ ...v, template: { ...v.template, values: { ...v.template.values, abilities: { ...v.template.values.abilities, more: { kind: 'voice', type: 'openai-speech', on: false, baseUrl: 'https://other.example/v1' } } } } })],
    ['another port', (v) => ({ ...v, user: { ...v.user, baseUrl: 'https://api.deepseek.com:8443' } })],
    ['http', (v) => ({ ...v, user: { ...v.user, baseUrl: 'http://api.deepseek.com' } })],
    ['another plugin', (v) => ({ ...v, plugin: 'provider-mistral' })],
  ];
  for (const [what, edit] of cases) {
    const p = await phone();
    const blob = await altered(await p.backup(), { [`system/settings/llm/providers/${p.id}.json`]: (v) => edit(v, p.id) });
    assert.deepEqual((await restore(p, blob)).droppedSecrets, [p.key], what);
  }
  // A server's and a plugin's: the same host at another port, or by another scheme, is another address.
  const q = await phone();
  const moved = await altered(await q.backup(), {
    'system/settings/mcp/trail.json': (v) => ({ ...v, shown: 'https://mcp.trails.example:8443/mcp' }),
    'system/settings/plugin-settings/remote-trace.json': (v) => ({ ...v, server: 'http://trace.example/in' }),
  });
  assert.deepEqual((await restore(q, moved)).droppedSecrets, ['plugin:mcp:trail', 'plugin:remote-trace:token']);
  // Under another provider's file name: readers take the id in the record.
  const p = await phone();
  const other = newProvider('provider-deepseek', { user: { baseUrl: 'https://api.deepseek.com' } });
  await saveProvider(p.ws, other);
  const blob = await altered(await p.backup(), { [`system/settings/llm/providers/${other.id}.json`]: (v) => ({ ...v, id: p.id, user: { baseUrl: 'https://other.example/v1' } }) });
  assert.deepEqual((await restore(p, blob)).droppedSecrets, [p.key]);
});

test("a key given for the user's own address over the description's goes when a file brings the description's back, and stays when only the description's moved", async () => {
  const own = { user: { baseUrl: 'https://router.example/v1' } };
  const p = await phone();
  const older = await p.backup();
  await p.ws.patch(SYS_SETTINGS, `/llm/providers/${p.id}.json`, own, { author: 'user' });
  assert.deepEqual((await restore(p, older)).droppedSecrets, [p.key]);
  const q = await phone();
  await q.ws.patch(SYS_SETTINGS, `/llm/providers/${q.id}.json`, own, { author: 'user' });
  const moved = await altered(await q.backup(), { [`system/settings/llm/providers/${q.id}.json`]: (v) => ({ ...v, template: { ...v.template, values: { ...v.template.values, baseUrl: 'https://moved.example/v1' } } }) });
  assert.deepEqual((await restore(q, moved)).droppedSecrets, []);
});

/** The same backup as it was before any provider, server or plugin's settings were set up. @param {Blob} blob */
const before = (blob) => altered(blob, { 'annai-archive.json': (m) => {
  m.files = m.files.filter((/** @type {any} */ f) => !(f.scope === SYS_SETTINGS && /^\/(llm\/providers|mcp|plugin-settings)\//.test(f.path)));
  delete m.keys;
} });

test("an older backup, then the newest again: a provider's key stays, its id being random; an MCP server's and Remote trace's are asked for again", async () => {
  const ASKED = ['plugin:mcp:trail', 'plugin:remote-trace:token'];
  const p = await phone();
  const newest = await p.backup();
  assert.deepEqual(await restore(p, await before(newest)), NONE);
  assert.deepEqual(await restore(p, newest), { ...NONE, missingSecrets: ASKED });
  assert.deepEqual(Object.keys(await p.secrets()).sort(), [p.key, 'plugin:web:jina'].sort());
  assert.deepEqual(await p.ask(), [{ to: 'api.deepseek.com', key: true }]);
  // With an owner that comes back at another address: a provider's key follows its record, which the screen names; the others are asked for again.
  const q = await phone();
  const moved = await altered(await q.backup(), {
    [`system/settings/llm/providers/${q.id}.json`]: (v) => ({ ...v, user: { ...v.user, baseUrl: 'https://other.example/v1' } }),
    'system/settings/mcp/trail.json': (v) => ({ ...v, shown: 'https://other.example/mcp' }),
    'system/settings/plugin-settings/remote-trace.json': (v) => ({ ...v, server: 'https://other.example/in' }),
  });
  assert.deepEqual(await restore(q, await before(await q.backup())), NONE);
  assert.deepEqual(await restore(q, moved), { ...NONE, missingSecrets: ASKED });
  assert.ok((await q.secrets())[q.key]);
});

test('a key restored alone, on a phone with no provider yet, stays when the settings of the same file follow', async () => {
  const a = await phone();
  const sealed = await a.backup({ secrets: true, passphrase: 'p', iterations: FAST });
  const b = /** @type {any} */ (await hostKit());
  await restore(b, sealed, { settings: 'keep', secrets: true }, 'p');
  assert.deepEqual(await restore(b, sealed, {}, 'p'), { ...NONE, missingSecrets: ['plugin:mcp:trail', 'plugin:remote-trace:token'] });
  assert.ok(await b.store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.getSecret(a.key)));
});

test("a third party's provider package in the file with another address takes the key of the providers made from it with it", async () => {
  const p = await phone();
  const pkg = (/** @type {string} */ baseUrl, version = '1.0.0') => files({ 'annai-plugin.json': JSON.stringify({ id: 'trail-llm', name: 'Trail', version, api: 1, provider: { ...TRAIL_LLM, baseUrl } }) });
  await p.host.install(pkg('https://llm.trails.example/v1'), { source: 'url', url: 'https://trails.example/annai-plugin.json' });
  const rec = newProvider('trail-llm', { template: { version: '1.0.0', values: { name: 'Trail', baseUrl: 'https://llm.trails.example/v1', abilities: { chat: { kind: 'chat', type: 'chat-completions' } } } } });
  await saveProvider(p.ws, rec);
  await setKey(p.store, rec.id, 'made-up-trail-key-0001');
  const same = await p.backup();
  assert.deepEqual(await restore(p, same, { settings: 'keep', plugins: 'replace' }), NONE);
  const blob = await altered(same, { 'system/plugins/trail-llm/annai-plugin.json': (m) => ({ ...m, version: '1.0.1', provider: { ...m.provider, baseUrl: 'https://other.example/v1' } }) });
  assert.deepEqual(await restore(p, blob, { settings: 'keep', plugins: 'replace' }), { ...NONE, droppedSecrets: [`llm:${rec.id}`] });
});

test("whatever else is kept under a provider's id (llm:<id>:connection, its headers' values and its address's keys) stays and goes with its key", async () => {
  const p = await phone();
  const rest = `${p.key}:connection`;
  await p.store.tx(['secrets'], 'readwrite', (t) => t.putSecret(rest, { headers: { 'X-Gate': 'made-up-header-0001' }, addresses: { 'https://api.deepseek.com/«key»': ['made-up-part-0001'] } }));
  const same = await p.backup();
  assert.deepEqual(await restore(p, same), NONE);
  assert.ok((await p.secrets())[rest]);
  // The same address with its key blanked, as the record keeps it, is the same address.
  const blanked = await altered(same, { [`system/settings/llm/providers/${p.id}.json`]: (v) => ({ ...v, user: { ...v.user, baseUrl: 'https://api.deepseek.com/«key»', headers: { 'X-Gate': '' } } }) });
  assert.deepEqual(await restore(p, blanked), NONE);
  assert.ok((await p.secrets())[rest]);
  assert.deepEqual((await restore(await hostKit(), same)).missingSecrets.filter((id) => id.startsWith('llm:')), [p.key, rest]);
  const moved = await altered(same, { [`system/settings/llm/providers/${p.id}.json`]: (v) => ({ ...v, user: { ...v.user, baseUrl: 'https://other.example/«key»', headers: { 'X-Gate': '' } } }) });
  assert.deepEqual((await restore(p, moved)).droppedSecrets, [p.key, rest]);
  assert.deepEqual(Object.keys(await p.secrets()).filter((id) => id.startsWith('llm:')), []);
});

test("with the file's own keys restored, one for its address takes the place of this phone's for another; one for the same address doesn't", async () => {
  const a = await phone();
  const p = await phone();
  // The same provider and server on both phones, at another address on the first.
  await a.ws.patch(SYS_SETTINGS, '/mcp/trail.json', { shown: 'https://moved.example/mcp' }, { author: 'plugin:mcp' });
  await a.store.tx(['secrets'], 'readwrite', async (t) => {
    await t.putSecret('plugin:mcp:trail', { token: 'made-up-server-token-0002' });
    await t.putSecret('plugin:remote-trace:token', 'made-up-trace-token-0002');
  });
  const blob = await a.backup({ secrets: true, passphrase: 'p', iterations: FAST });
  assert.deepEqual(await restore(p, blob, { secrets: true }, 'p'), { ...NONE, keptSecrets: ['plugin:remote-trace:token', 'plugin:web:jina'] });
  const now = await p.secrets();
  assert.deepEqual([now['plugin:mcp:trail'], now['plugin:remote-trace:token'], now[a.key]], [{ token: 'made-up-server-token-0002' }, 'made-up-trace-token-0001', 'made-up-model-key-0001']);
});

test("on a new phone, the keys the old one had and the file doesn't bring are named, to be typed again; a trip's file names none", async () => {
  const a = await phone();
  await a.store.tx(['secrets'], 'readwrite', (t) => t.putSecret('backup:bt-1', { token: 'made-up-place-token' }));
  const all = [a.key, ...Object.keys(KEYS)].sort();
  const plain = await a.backup();
  assert.deepEqual([...((await peekArchive(plain)).manifest.keys ?? [])].sort(), all, "by their ids, and none of this phone's own sign-ins");
  const trip = await createTrip(a.ws, { title: 'Ferry week' });
  assert.equal((await peekArchive(await a.backup({ kind: 'trip', scopes: [trip] }))).manifest.keys, undefined);
  const fresh = async () => /** @type {any} */ (await hostKit());
  assert.deepEqual(await restore(await fresh(), plain), { ...NONE, missingSecrets: all });
  assert.deepEqual(await restore(await fresh(), plain, { settings: 'keep' }), NONE);
  // Encrypted with the keys: with them left out it is the same; brought, there is none to type.
  const sealed = await a.backup({ secrets: true, passphrase: 'p', iterations: FAST });
  assert.deepEqual(await restore(await fresh(), sealed, {}, 'p'), { ...NONE, missingSecrets: all });
  assert.deepEqual(await restore(await fresh(), sealed, { secrets: true }, 'p'), NONE);
  // One from an annai before this says nothing of it.
  assert.deepEqual(await restore(await fresh(), await altered(plain, { 'annai-archive.json': (m) => { delete m.keys; } })), NONE);
});

test("where a file's servers are: each model ability that is on, at the user's address over the description's; not known from a manifest alone, and none from a trip's file", async () => {
  const p = await phone();
  const speech = { kind: 'voice', type: 'openai-speech' };
  await saveProvider(p.ws, newProvider('provider-another-address', { template: { version: '1', values: { baseUrl: 'https://described.example/v1', abilities: { a: speech, b: { ...speech, baseUrl: 'https://voices.example:8443/v1' }, c: { ...speech, on: false, baseUrl: 'https://off.example/v1' } } } }, user: { baseUrl: 'https://mine.example/v1' } }));
  const opened = await peekArchive(await p.backup());
  // The MCP server's and the addresses in plugins' settings are named with them.
  assert.deepEqual((await describeArchive(p.store, opened)).serversAt, ['https://api.deepseek.com', 'https://mcp.trails.example', 'https://mine.example', 'https://trace.example', 'https://voices.example:8443']);
  assert.equal((await describeArchive(p.store, { manifest: opened.manifest })).serversAt, null);
  const trip = await createTrip(p.ws, { title: 'Ferry week' });
  assert.deepEqual((await describeArchive(p.store, await peekArchive(await p.backup({ kind: 'trip', scopes: [trip] })))).serversAt, []);
  // One that isn't a provider's record as annai writes it takes no other's place, and stops no preview.
  const odd = await altered(await p.backup(), { [`system/settings/llm/providers/${p.id}.json`]: () => 'odd' });
  assert.deepEqual((await describeArchive(p.store, await peekArchive(odd))).serversAt, ['https://mcp.trails.example', 'https://mine.example', 'https://trace.example', 'https://voices.example:8443']);
});

test('the lines for the keys to type again, one for each reason, by the names the screens give them', () => {
  assert.deepEqual(keysToType([], []), []);
  assert.deepEqual(keysToType(['Groq'], ['Tavily', 'trail']), [
    "Your key for Groq was given for another address than the one in this file, so it wasn't kept. If the new address is right, type the key again.",
    "Your keys for Tavily and trail weren't restored. Type them again."]);
});

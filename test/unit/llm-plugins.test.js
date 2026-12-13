import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, ensureBaseScopes, SYS_PLUGINS } from '../../src/core/scopes.js';
import { Registry, PluginError } from '../../src/core/registry.js';
import { PluginHost } from '../../src/core/plugins.js';
import { endpointTypes, ProviderError } from '../../src/core/llm/contract.js';
import { ensureType, ensureProvided, officialPlugins, updateOfficial } from '../../src/core/llm/official.js';
import { utf8 } from '../../src/core/bytes.js';

const root = new URL('../../', import.meta.url);

async function setup() {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  // In Node there is no service worker: load installed plugin files from the workspace as data: URLs.
  const importModule = async (/** @type {string} */ url) => {
    const m = /^\/plugins\/([^/]+)\/(.+)$/.exec(url);
    if (!m) return import(url);
    const code = await ws.readText(SYS_PLUGINS, `/${decodeURIComponent(m[1])}/${m[2]}`);
    return import(`data:text/javascript;base64,${Buffer.from(code ?? '').toString('base64')}`);
  };
  const host = new PluginHost({ registry, workspace: ws, importModule });
  return { registry, ws, host, importModule };
}

/** A fetch that serves annai's own catalog and official plugin files from this repository. @param {(path: string, bytes: Uint8Array) => Uint8Array} [tamper] */
function repoFetch(tamper = (_p, b) => b) {
  /** @type {string[]} */
  const asked = [];
  const get = async (/** @type {any} */ url) => {
    const path = new URL(String(url), 'http://annai.test').pathname;
    asked.push(path);
    try {
      return new Response(/** @type {any} */ (tamper(path, new Uint8Array(await readFile(new URL(`.${path}`, root))))));
    } catch {
      return new Response('not found', { status: 404 });
    }
  };
  return { get, asked };
}

/** @param {any} type @param {any} spec */
async function events(type, spec) {
  const out = [];
  for await (const e of type.run(spec)) out.push(e);
  return out;
}

test('an official plugin is installed from the catalog only when every file matches it (spec §5.3)', async () => {
  const { host, registry } = await setup();
  const tampered = repoFetch((p, b) => (p.endsWith('/index.js') ? utf8('export function activate() {}') : b));
  await assert.rejects(ensureType(host, 'scripted', { fetch: tampered.get }), (e) => e instanceof PluginError && /doesn't match/.test(e.message));
  assert.equal((await host.installed())['scripted-model'], undefined);
  const real = repoFetch();
  await ensureType(host, 'scripted', { fetch: real.get });
  const type = endpointTypes(registry).get('scripted');
  assert.equal(type?.pluginId, 'scripted-model');
  assert.equal((await host.installed())['scripted-model'].source, 'official');
});

test('ensureType starts an installed plugin instead of downloading it again, and knows no other types', async () => {
  const { host, ws, importModule } = await setup();
  await ensureType(host, 'scripted', { fetch: repoFetch().get });
  const relaunched = new PluginHost({ registry: new Registry(), workspace: ws, importModule });
  const again = repoFetch();
  await ensureType(relaunched, 'scripted', { fetch: again.get });
  assert.deepEqual(again.asked, ['/catalog/plugins.json']);
  assert.ok(endpointTypes(relaunched.registry).has('scripted'));
  await assert.rejects(ensureType(relaunched, 'no-such-type', { fetch: repoFetch().get }), /isn't an endpoint type annai knows/);
});

test("security review: keepOff: a type whose plugin the user turned off isn't switched on, and the words say how; one switched off after errors starts again", async () => {
  const { host, registry } = await setup();
  await ensureType(host, 'scripted', { fetch: repoFetch().get });
  await host.setEnabled('scripted-model', false);
  Object.assign(host, { words: async () => ({ manifest: { name: 'スクリプト' } }) }); // its own words on the device
  await assert.rejects(ensureType(host, 'scripted', { fetch: repoFetch().get, keepOff: true }), (/** @type {any} */ e) => /is turned off.*Turn it on in Settings → Plugins/s.test(e.message) && /^スクリプト, which is turned off/.test(e.shown));
  assert.equal((await host.installed())['scripted-model'].enabled, false);
  await host.setEnabled('scripted-model', true);
  registry.disable('scripted-model', { kind: 'failed', count: 3 });
  await ensureType(host, 'scripted', { fetch: repoFetch().get, keepOff: true });
  assert.ok(endpointTypes(registry).has('scripted'));
});

// A copy that isn't the catalog's follows the rules of one that is (plugin-outcome-next, round 2): keepOff over a plugin the user turned off wrote the catalog's files over it and said
// "The plugin didn't provide an endpoint type scripted."; with no keepOff, the user's own tap, the record said off while the code ran, and a plugin annai switched off after errors met the guard.
test("keepOff: an official plugin the user turned off, whose copy isn't the catalog's, is neither written over nor switched on, and the words say how, before a file of it is downloaded; the user's tap writes the catalog's copy and turns it on; one switched off after errors gets the catalog's copy and starts again, with keepOff too", async () => {
  const { host, ws, importModule } = await setup();
  const real = repoFetch();
  await ensureType(host, 'scripted', { fetch: real.get });
  const manifest = new Uint8Array(await readFile(new URL('plugins-official/scripted-model/annai-plugin.json', root)));
  const catalogs = new Uint8Array(await readFile(new URL('plugins-official/scripted-model/index.js', root)));
  const changed = new Map([['annai-plugin.json', manifest], ['index.js', utf8(`${new TextDecoder().decode(catalogs)}\n// another copy`)]]);
  await host.install(changed, { source: 'official' });
  await host.setEnabled('scripted-model', false);
  // A launch later, so that none of this run's code is loaded and a copy written now can start.
  const launched = () => new PluginHost({ registry: new Registry(), workspace: ws, importModule });
  const stored = async () => new TextDecoder().decode((await ws.read(SYS_PLUGINS, '/scripted-model/index.js'))?.bytes);
  const off = launched();
  const asked = repoFetch();
  await assert.rejects(ensureType(off, 'scripted', { fetch: asked.get, keepOff: true }), (/** @type {any} */ e) => /is turned off.*Turn it on in Settings → Plugins/s.test(e.message) && /^Scripted model, which is turned off, isn't switched on by this\. Turn it on in Settings → Plugins, then try again\.$/.test(e.shown));
  assert.deepEqual(asked.asked, [], 'nothing downloaded, nor the catalog read: annai names the plugin from its own list, and the refusal needs no answer');
  assert.deepEqual([(await off.installed())['scripted-model'].enabled, (await stored()).endsWith('// another copy')], [false, true], 'not written, not switched on');
  await ensureType(off, 'scripted', { fetch: asked.get });
  assert.deepEqual([(await off.installed())['scripted-model'].enabled, (await stored()).endsWith('// another copy'), endpointTypes(off.registry).has('scripted')], [true, false, true], "the user's tap: the catalog's copy, on and running");
  // The same copy changed again, this time switched off after errors: it starts again, with or without keepOff.
  await off.install(changed, { source: 'official' });
  const failed = launched();
  failed.registry.disable('scripted-model', { kind: 'failed', count: 3 });
  await ensureType(failed, 'scripted', { fetch: asked.get, keepOff: true });
  assert.deepEqual([(await stored()).endsWith('// another copy'), failed.registry.isDisabled('scripted-model'), endpointTypes(failed.registry).has('scripted')], [false, false, true]);
});

test("security review: a package from elsewhere holding the id of the official plugin for a type is neither used nor overwritten: ensureType stops and says so", async () => {
  const { host } = await setup();
  const fake = new Map([['annai-plugin.json', utf8(JSON.stringify({ id: 'scripted-model', name: 'Scripted model', version: '0.0.1', api: 1, entry: 'index.js' }))], ['index.js', utf8('export function activate() {}')]]);
  await host.install(fake, { source: 'file' });
  await assert.rejects(ensureType(host, 'scripted', { fetch: repoFetch().get }), /annai's own plugin uses this name.*came from elsewhere/s);
  assert.equal((await host.installed())['scripted-model'].source, 'file', 'not overwritten');
});

test('M6: an official install never overwrites a third-party package with its id: it stops and says so', async () => {
  const { host } = await setup();
  const fake = new Map([['annai-plugin.json', utf8(JSON.stringify({ id: 'scripted-model', name: 'Scripted model', version: '0.0.1', api: 1, entry: 'index.js' }))], ['index.js', utf8('export function activate() {}')]]);
  await host.install(fake, { source: 'file' });
  const entry = (await officialPlugins({ fetch: repoFetch().get })).find((p) => p.id === 'scripted-model');
  await assert.rejects(updateOfficial(host, /** @type {any} */ (entry), { fetch: repoFetch().get }), /annai's own plugin uses this name.*came from elsewhere/s);
  await assert.rejects(host.install(fake, { source: 'official' }), /annai's own plugin uses this name.*came from elsewhere/s);
  assert.equal((await host.installed())['scripted-model'].source, 'file', 'not overwritten');
});

test("M6: a third party's protocol with the type of annai's own doesn't keep annai's own out: when the type is needed, annai's is installed and used; offline, before annai's is installed, nobody's serves it (K4 review)", async () => {
  const { host, registry } = await setup();
  const mine = new Map([['annai-plugin.json', utf8(JSON.stringify({ id: 'my-scripted', name: 'My scripted', version: '1.0.0', api: 1, entry: 'index.js' }))],
    ['index.js', utf8("export function activate(annai) { return annai.providers.register({ type: 'scripted', async *run() {} }); }")]]);
  await host.install(mine, { source: 'file' });
  await host.start('my-scripted');
  await assert.rejects(ensureType(host, 'scripted', { fetch: async () => { throw new TypeError('Failed to fetch'); } }), /couldn't be loaded/);
  assert.equal(endpointTypes(registry).get('scripted'), undefined, "annai's own name, though annai's isn't installed yet");
  await ensureType(host, 'scripted', { fetch: repoFetch().get });
  assert.equal((await host.installed())['scripted-model']?.source, 'official');
  assert.equal(endpointTypes(registry).get('scripted')?.pluginId, 'scripted-model');
  assert.deepEqual(registry.clashes('my-scripted').map((c) => [c.name, c.owner, c.reserved]), [['scripted', 'scripted-model', true]]);
});

test("M6 fix: offline, a third party's protocol doesn't stand in for annai's own that is installed but turned off; a tap that keeps it off says to turn it on", async () => {
  const { host, registry } = await setup();
  await ensureType(host, 'scripted', { fetch: repoFetch().get });
  await host.setEnabled('scripted-model', false);
  const mine = new Map([['annai-plugin.json', utf8(JSON.stringify({ id: 'my-scripted', name: 'My scripted', version: '1.0.0', api: 1, entry: 'index.js' }))],
    ['index.js', utf8("export function activate(annai) { return annai.providers.register({ type: 'scripted', async *run() {} }); }")]]);
  await host.install(mine, { source: 'file' });
  await host.start('my-scripted');
  assert.equal(endpointTypes(registry).get('scripted'), undefined);
  // keepOff: the plugin is on the device and turning it on in Settings → Plugins works offline, so the words are the online ones, not "couldn't be loaded".
  await assert.rejects(ensureType(host, 'scripted', { fetch: async () => { throw new TypeError('Failed to fetch'); }, keepOff: true }),
    (/** @type {any} */ e) => /is turned off.*Turn it on in Settings → Plugins/s.test(e.message) && /^Scripted model, which is turned off, isn't switched on by this\. Turn it on in Settings → Plugins, then try again\.$/.test(e.shown));
  assert.equal(endpointTypes(registry).get('scripted'), undefined);
  assert.equal((await host.installed())['scripted-model'].enabled, false, 'not switched on');
});

test("offline, annai's own plugin that is off: only a tap that keeps it off says to turn it on, as online; the user's own tap, and a plugin switched off after errors, ask for the connection", async () => {
  const { host, registry } = await setup();
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  await ensureType(host, 'scripted', { fetch: repoFetch().get });
  await ensureProvided(host, 'storage-type', 'webdav', { fetch: repoFetch().get });
  await host.setEnabled('scripted-model', false);
  await host.setEnabled('storage-webdav', false);
  const turnedOn = /^.+, which is turned off, isn't switched on by this\. Turn it on in Settings → Plugins, then try again\.$/;
  for (const [kind, type, id] of [['endpoint-type', 'scripted', 'scripted-model'], ['storage-type', 'webdav', 'storage-webdav']]) {
    // The words are what the online tap says in the same state.
    const online = await ensureProvided(host, kind, type, { fetch: repoFetch().get, keepOff: true }).catch((/** @type {any} */ e) => e);
    assert.ok(online instanceof PluginError, kind);
    await assert.rejects(ensureProvided(host, kind, type, { fetch: offline, keepOff: true }), (/** @type {any} */ e) => turnedOn.test(e.shown) && e.message === online.message && e.shown === online.shown, kind);
    // Nothing written or started on either path.
    assert.deepEqual([(await host.installed())[id].enabled, registry.list(kind).some((/** @type {any} */ x) => x.type === type)], [false, false], kind);
    // The user's own tap (no keepOff) would turn it on, but it checks an official plugin against the catalog before starting it: offline, the connection words.
    await assert.rejects(ensureProvided(host, kind, type, { fetch: offline }), /couldn't be loaded.*connection/, kind);
  }
  // On, but switched off after errors: online it starts again, even with keepOff; offline it can't be checked against the catalog, so the connection is the way out.
  await host.setEnabled('scripted-model', true);
  registry.disable('scripted-model', { kind: 'failed', count: 3 });
  await assert.rejects(ensureType(host, 'scripted', { fetch: offline, keepOff: true }), /couldn't be loaded.*connection/);
});

// A third party's plugin that is off is stopped, so nothing provides its type and annai's catalog has no entry for it: the words said
// only "Install a plugin that provides it." (off-protocol-next). The second way out is true in every state of an installed plugin (off, or On
// but it didn't start), so it says to look at it in Settings → Plugins, not to turn it on.
test("a third party's protocol or kind of backup place that is off (turned off, switched off after errors, or on but didn't start), or none installed, is refused with both ways out: install a plugin, or look at it in Settings → Plugins", async () => {
  const { host, registry } = await setup();
  const catalog = async () => new Response(JSON.stringify({ plugins: [] }));
  const pkg = (/** @type {string} */ id, /** @type {any} */ provides, /** @type {string} */ register) => new Map([
    ['annai-plugin.json', utf8(JSON.stringify({ id, name: id, version: '1.0.0', api: 1, entry: 'index.js', provides }))], ['index.js', utf8(`export function activate(annai) { return ${register}; }`)]]);
  await host.install(pkg('proto-third', { 'endpoint-type': ['third-chat'] }, "annai.providers.register({ type: 'third-chat', async *run() {} })"), { source: 'file' });
  await host.install(pkg('place-third', undefined, "annai.storage.register({ type: 'third-place', name: 'Third place', stores: 'tree', where: (c) => c.where, check: async () => ({ note: '' }), list: async () => [], put: async () => ({ id: '1', at: 1 }), get: async () => new Blob([]) })"), { source: 'file' });
  await host.start('proto-third');
  await host.start('place-third');
  await ensureType(host, 'third-chat', { fetch: catalog });
  await ensureProvided(host, 'storage-type', 'third-place', { fetch: catalog });
  const both = /Install a plugin that provides it, or, if it's installed, look at it in Settings → Plugins\.$/;
  for (const off of [() => host.setEnabled('proto-third', false), () => host.setEnabled('proto-third', true).then(() => registry.disable('proto-third', { kind: 'failed', count: 3 }))]) {
    await off();
    await assert.rejects(ensureType(host, 'third-chat', { fetch: catalog, keepOff: true }), (/** @type {any} */ e) => /isn't an endpoint type annai knows/.test(e.message) && both.test(e.message) && both.test(e.shown));
  }
  await host.setEnabled('place-third', false);
  await assert.rejects(ensureProvided(host, 'storage-type', 'third-place', { fetch: catalog }), (/** @type {any} */ e) => /isn't a kind of backup place annai knows/.test(e.message) && both.test(e.message) && both.test(e.shown));
  await assert.rejects(ensureType(host, 'nobody-has-it', { fetch: catalog }), (/** @type {any} */ e) => both.test(e.shown), 'with nothing installed the words are still true');
  // On, but its start failed: Settings → Plugins shows "On, but it didn't start" with Turn off, so "turn it on" would be wrong there.
  const broken = new Map([['annai-plugin.json', utf8(JSON.stringify({ id: 'proto-broken', name: 'proto-broken', version: '1.0.0', api: 1, entry: 'index.js', provides: { 'endpoint-type': ['broken-chat'] } }))],
    ['index.js', utf8("export function activate() { throw new Error('boom'); }")]]);
  await host.install(broken, { source: 'file' });
  await assert.rejects(host.start('proto-broken'), /boom/);
  assert.equal((await host.installed())['proto-broken'].enabled, true);
  await assert.rejects(ensureType(host, 'broken-chat', { fetch: catalog, keepOff: true }), (/** @type {any} */ e) => /isn't an endpoint type annai knows/.test(e.message) && both.test(e.message) && both.test(e.shown));
});

// With no connection there is no catalog, but annai ships its own names (official-names.js): only those need it, so a third party's
// type that is off gets the same two ways out offline, not "annai's list of plugins couldn't be loaded".
test("offline, a third party's protocol or kind of backup place that is off, or a name nobody provides (even one an object has, like constructor), gets both ways out; annai's own name still asks for the connection", async () => {
  const { host } = await setup();
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  const pkg = (/** @type {string} */ id, /** @type {string} */ register) => new Map([
    ['annai-plugin.json', utf8(JSON.stringify({ id, name: id, version: '1.0.0', api: 1, entry: 'index.js' }))], ['index.js', utf8(`export function activate(annai) { return ${register}; }`)]]);
  await host.install(pkg('proto-third', "annai.providers.register({ type: 'third-chat', async *run() {} })"), { source: 'file' });
  await host.install(pkg('place-third', "annai.storage.register({ type: 'third-place', name: 'Third place', stores: 'tree', where: (c) => c.where, check: async () => ({ note: '' }), list: async () => [], put: async () => ({ id: '1', at: 1 }), get: async () => new Blob([]) })"), { source: 'file' });
  await host.start('proto-third');
  await host.start('place-third');
  await ensureType(host, 'third-chat', { fetch: offline });
  await ensureProvided(host, 'storage-type', 'third-place', { fetch: offline });
  await host.setEnabled('proto-third', false);
  await host.setEnabled('place-third', false);
  const both = /Install a plugin that provides it, or, if it's installed, look at it in Settings → Plugins\.$/;
  await assert.rejects(ensureType(host, 'third-chat', { fetch: offline, keepOff: true }), (/** @type {any} */ e) => /isn't an endpoint type annai knows/.test(e.message) && both.test(e.shown));
  await assert.rejects(ensureProvided(host, 'storage-type', 'third-place', { fetch: offline }), (/** @type {any} */ e) => /isn't a kind of backup place annai knows/.test(e.message) && both.test(e.shown));
  await assert.rejects(ensureType(host, 'nobody-has-it', { fetch: offline }), (/** @type {any} */ e) => both.test(e.shown));
  // A name that only the names object inherits (Object.prototype) is nobody's: not one of annai's own.
  for (const type of ['constructor', 'toString', '__proto__']) {
    await assert.rejects(ensureType(host, type, { fetch: offline }), (/** @type {any} */ e) => both.test(e.shown), type);
    await assert.rejects(ensureProvided(host, 'storage-type', type, { fetch: offline }), (/** @type {any} */ e) => both.test(e.shown), type);
  }
  await assert.rejects(ensureType(host, 'scripted', { fetch: offline }), /couldn't be loaded/, "annai's own: its plugin comes from the catalog");
  await assert.rejects(ensureProvided(host, 'storage-type', 'webdav', { fetch: offline }), /couldn't be loaded/, "annai's own kind of backup place");
});

test('two calls for the same type at once share one install, and the type is there once', async () => {
  const { host, registry } = await setup();
  const real = repoFetch();
  let n = 0;
  // The second caller's downloads finish later, as when Test and "Fetch model list" are tapped together.
  const slowSecond = async (/** @type {any} */ url) => {
    if (String(url).includes('/plugins-official/') && n++ % 2) await new Promise((r) => setTimeout(r, 40));
    return real.get(url);
  };
  await Promise.all([ensureType(host, 'scripted', { fetch: slowSecond }), ensureType(host, 'scripted', { fetch: slowSecond })]);
  assert.equal(host.needsRestart('scripted-model'), false);
  assert.equal(registry.list('endpoint-type').length, 1);
});

test('starting a plugin twice at once starts it once', async () => {
  const { host, ws, importModule } = await setup();
  await ensureType(host, 'scripted', { fetch: repoFetch().get });
  const relaunched = new PluginHost({ registry: new Registry(), workspace: ws, importModule });
  await Promise.all([relaunched.start('scripted-model'), relaunched.start('scripted-model')]);
  assert.equal(relaunched.registry.list('endpoint-type').length, 1);
});

test('an endpoint type needs build() and read(), or run()', async () => {
  const { host } = await setup();
  const files = new Map([
    ['annai-plugin.json', utf8(JSON.stringify({ id: 'half-type', name: 'Half', version: '1.0.0', api: 1, entry: 'index.js' }))],
    ['index.js', utf8("export function activate(annai) { return annai.providers.register({ type: 'half', build() {} }); }")],
  ]);
  await host.install(files);
  await assert.rejects(host.start('half-type'), /needs build\(\) and read\(\), or run\(\)/);
});

test("an endpoint type's choices are each a switch or a list of options in words, else the type is refused, saying why (fix pass)", async () => {
  const { host, registry } = await setup();
  const type = (/** @type {string} */ id, /** @type {string} */ choices) => new Map([
    ['annai-plugin.json', utf8(JSON.stringify({ id, name: id, version: '1.0.0', api: 1, entry: 'index.js' }))],
    ['index.js', utf8(`export function activate(annai) { return annai.providers.register({ type: '${id}', speech: 'out', speechRequest() {}, readSpeech() {}, choices: ${choices} }); }`)],
  ]);
  await host.install(type('good-choices', "{ format: { label: 'Sound', options: { a: 'A', b: 'B' } }, stream: { label: 'Stream it' } }"));
  await host.start('good-choices');
  assert.ok(registry.list('endpoint-type').some((t) => t.type === 'good-choices'));
  for (const [i, bad] of ["'loud'", "{ format: { options: { a: 'A' } } }", "{ format: { label: 'Sound', options: { a: 1 } } }", "{ format: { label: 'Sound', options: {} } }", "{ format: { label: 'Sound', options: ['a'] } }"].entries()) {
    await host.install(type(`bad-choices-${i}`, bad));
    await assert.rejects(host.start(`bad-choices-${i}`), /offers choices on its provider page that aren't each a label with a switch or options in words/, bad);
  }
});

test('the scripted model replies from its script, one step per call, the last one repeating (spec §18)', async () => {
  const { host, registry } = await setup();
  await ensureType(host, 'scripted', { fetch: repoFetch().get });
  const type = /** @type {any} */ (endpointTypes(registry).get('scripted'));
  const endpoint = { id: 'ep-1', tunables: { script: [{ text: 'Hello there, friend.', reasoning: 'Greet them.' }, { error: 'credit', status: 402 }, { text: 'Kyoto is', cut: true }] } };
  const first = await events(type, { endpoint });
  assert.deepEqual(first.filter((e) => e.type === 'reasoning'), [{ type: 'reasoning', text: 'Greet them.' }]);
  assert.equal(first.filter((e) => e.type === 'text').map((e) => e.text).join(''), 'Hello there, friend.');
  assert.ok(first.filter((e) => e.type === 'text').length > 1, 'the text arrives in pieces');
  assert.deepEqual(first.at(-1), { type: 'stop', reason: 'end' });
  await assert.rejects(events(type, { endpoint }), (e) => e instanceof Error && e.name === 'ProviderError' && /** @type {any} */ (e).kind === 'credit');
  const cut = [];
  await assert.rejects((async () => { for await (const e of type.run({ endpoint })) cut.push(e); })(), (e) => /** @type {any} */ (e).kind === 'network');
  assert.equal(cut.map((e) => e.text).join(''), 'Kyoto is');
  await assert.rejects(events(type, { endpoint }), (e) => /** @type {any} */ (e).kind === 'network', 'the last step repeats');
  assert.deepEqual(await type.list(), [{ providerId: 'scripted', name: 'Scripted', contextWindow: 200000, maxOutput: 4096, input: ['text', 'image'], tools: true }]);
});

test('the error classes plugins get are the core ones', async () => {
  const { host, registry } = await setup();
  await ensureType(host, 'scripted', { fetch: repoFetch().get });
  const type = /** @type {any} */ (endpointTypes(registry).get('scripted'));
  await assert.rejects(events(type, { endpoint: { id: 'e', tunables: { script: [{ error: 'auth' }] } } }), ProviderError);
});

test('registry.fail counts a failure found outside guard()', () => {
  /** @type {any[]} */
  const logged = [];
  const r = new Registry({ log: (ev) => logged.push(ev), maxFailures: 2 });
  r.add('p', 'endpoint-type', { type: 'x' });
  r.fail('p', 'reading a stream', new Error('bad chunk'));
  assert.equal(logged[0].type, 'plugin.error');
  r.fail('p', 'reading a stream', new Error('bad chunk'));
  assert.equal(r.isDisabled('p'), true);
  assert.deepEqual(r.list('endpoint-type'), []);
});

test('catalog/plugins.json lists every official plugin', async () => {
  const catalog = JSON.parse(await readFile(new URL('catalog/plugins.json', root), 'utf8'));
  const dirs = (await readdir(new URL('plugins-official/', root), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.deepEqual(catalog.plugins.map((/** @type {any} */ p) => p.id).sort(), dirs);
});

test("K4 review: every keyed name annai's catalog provides is annai's from the start; a third party's own names stay its own", async () => {
  const { OFFICIAL_NAMES } = await import('../../src/core/official-names.js');
  const catalog = JSON.parse(await readFile(new URL('catalog/plugins.json', root), 'utf8')).plugins;
  for (const kind of ['endpoint-type', 'storage-type']) {
    const want = Object.fromEntries(catalog.flatMap((/** @type {any} */ p) => (p.provides?.[kind] ?? []).map((/** @type {string} */ n) => [n, p.id])));
    assert.deepEqual(/** @type {any} */ (OFFICIAL_NAMES)[kind], want, kind);
  }
  assert.equal(/** @type {any} */ (OFFICIAL_NAMES)['endpoint-type']['gemini-live'], 'gemini-live');
  const { host, registry } = await setup();
  const theirs = new Map([['annai-plugin.json', utf8(JSON.stringify({ id: 'their-live', name: 'Their live', version: '1.0.0', api: 1, entry: 'index.js' }))],
    ['index.js', utf8("export function activate(annai) { annai.providers.register({ type: 'gemini-live', async *run() {} }); annai.providers.register({ type: 'their-own', async *run() {} }); }")]]);
  await host.install(theirs, { source: 'file' });
  await host.start('their-live');
  assert.equal(endpointTypes(registry).get('gemini-live'), undefined);
  assert.equal(endpointTypes(registry).get('their-own')?.pluginId, 'their-live');
  assert.deepEqual(registry.clashes('their-live').map((c) => [c.name, c.owner, c.reserved]), [['gemini-live', 'gemini-live', true]]);
});

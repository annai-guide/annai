import { test } from 'node:test';
import assert from 'node:assert/strict';
import { satisfies, checkRequires, installWith, addFromCatalog, prune, checkPackageId, startUpdated } from '../../src/core/requires.js';
import { updateOfficial } from '../../src/core/llm/official.js';
import { files, hostKit, refuseOnce } from './package-kit.js';
import { StorageFullError } from '../../src/core/errors.js';
import { PROTO, PROVIDER, site } from './provider-kit.js';
import { SYS_PLUGINS } from '../../src/core/scopes.js';

const CATALOG = () => site({
  'proto-a': PROTO('proto-a', 'type-a', '0.3.0'),
  'proto-b': PROTO('proto-b', 'type-b', '0.2.0'),
  'provider-x': PROVIDER('provider-x', [{ id: 'proto-a', version: '^0' }, { id: 'proto-b', version: '^0' }], ['type-a', 'type-b']),
});

test('a new package whose own start fails says why without its name again: the card it stands on has it (sound-start 8.6)', async () => {
  const { host } = await hostKit();
  const own = files({ 'annai-plugin.json': JSON.stringify({ id: 'tide-notes', name: 'Tide notes', version: '1.0.0', api: 1, entry: 'index.js' }), 'index.js': 'export function activate() { throw new Error("own boom"); }' });
  await assert.rejects(installWith(host, own, { source: 'file' }, { catalog: [] }), (/** @type {any} */ e) => e.shown === 'Starting failed: own boom.');
});

test('satisfies: ^N is the same major', () => {
  assert.equal(satisfies('0.3.1', '^0'), true);
  assert.equal(satisfies('1.0.0', '^0'), false);
  assert.equal(satisfies('2.4.0', '^2'), true);
  assert.equal(satisfies('2.4.0-beta.1', '^2'), true);
  assert.equal(satisfies('2.4.0', '>=2'), false, 'only ^N is a range');
});

test('an official requirement is installed from the catalog, hash-checked, with no question; one installed in range is left alone', async () => {
  const { host, registry } = await hostKit();
  const s = await CATALOG();
  await addFromCatalog(host, 'proto-a', { fetch: s.fetch });
  s.asked.length = 0;
  await addFromCatalog(host, 'provider-x', { fetch: s.fetch });
  const installed = await host.installed();
  assert.deepEqual(Object.keys(installed).sort(), ['proto-a', 'proto-b', 'provider-x']);
  assert.ok(Object.values(installed).every((p) => p.source === 'official'));
  assert.ok(!s.asked.some((p) => p.startsWith('/plugins-official/proto-a/')), 'proto-a, in range, is left alone');
  assert.deepEqual(registry.list('endpoint-type').map((t) => t.type).sort(), ['type-a', 'type-b']);
  assert.deepEqual(registry.list('provider').map((p) => p.plugin), ['provider-x']);
  // Installed and current: it is started, nothing is downloaded.
  s.asked.length = 0;
  await addFromCatalog(host, 'provider-x', { fetch: s.fetch });
  assert.deepEqual(s.asked, ['/catalog/plugins.json']);
  // A tampered file is refused: nothing new is installed.
  const { host: other } = await hostKit();
  const bad = await CATALOG();
  bad.entries[1].files['index.js'] = '0'.repeat(64);
  await assert.rejects(addFromCatalog(other, 'provider-x', { fetch: bad.fetch }), /doesn't match annai's catalog/);
  assert.deepEqual(Object.keys(await other.installed()), []);
});

test('a third-party requirement that is not installed stops the install and names it, with its homepage; nothing is installed', async () => {
  const { host } = await hostKit();
  const s = await CATALOG();
  const acme = files(PROVIDER('acme-provider', [{ id: 'acme-proto', version: '^2', homepage: 'https://acme.example/annai' }], ['acme']));
  await assert.rejects(installWith(host, acme, { source: 'url', url: 'https://acme.example/p/annai-plugin.json' }, { fetch: s.fetch }), /needs acme-proto.*https:\/\/acme\.example\/annai/s);
  assert.deepEqual(Object.keys(await host.installed()), []);
  // Once it is installed, in range, the provider installs.
  await host.install(files(PROTO('acme-proto', 'acme', '2.1.0')), { source: 'file' });
  await installWith(host, acme, { source: 'url', url: 'https://acme.example/p/annai-plugin.json' }, { fetch: s.fetch });
  assert.deepEqual(Object.keys(await host.installed()).sort(), ['acme-proto', 'acme-provider']);
  // Out of range: annai can't update a third party's, so it says which version is there.
  const { host: old } = await hostKit();
  await old.install(files(PROTO('acme-proto', 'acme', '1.4.0')), { source: 'file' });
  await assert.rejects(installWith(old, acme, { source: 'file' }, { fetch: s.fetch }), /acme-proto.*\^2.*1\.4\.0/s);
});

test('a requirement whose download fails halfway, or a catalog that cannot be reached: plain words, nothing half-installed, and the next try works (Review Focus 3)', async () => {
  const { host } = await hostKit();
  const s = await CATALOG();
  s.failNext('/plugins-official/proto-b/index.js');
  await assert.rejects(addFromCatalog(host, 'provider-x', { fetch: s.fetch }), /couldn't be downloaded/);
  assert.deepEqual(Object.keys(await host.installed()), []);
  s.offline = true;
  await assert.rejects(addFromCatalog(host, 'provider-x', { fetch: s.fetch }), /couldn't be loaded.*connection/);
  assert.deepEqual(Object.keys(await host.installed()), []);
  s.offline = false;
  await addFromCatalog(host, 'provider-x', { fetch: s.fetch });
  assert.deepEqual(Object.keys(await host.installed()).sort(), ['proto-a', 'proto-b', 'provider-x']);
});

test('a provider that fails to start after its requirements installed: what this install added is removed again', async () => {
  const { host } = await hostKit();
  const s = await site({ 'proto-a': PROTO('proto-a', 'type-a', '0.3.0'), 'provider-y': { 'annai-plugin.json': JSON.stringify({ id: 'provider-y', name: 'Y', version: '1.0.0', api: 1, entry: 'index.js', requires: [{ id: 'proto-a', version: '^0' }] }), 'index.js': 'export function activate() { throw new Error("broken"); }' } });
  await assert.rejects(addFromCatalog(host, 'provider-y', { fetch: s.fetch }), /broken/);
  assert.deepEqual(Object.keys(await host.installed()), []);
});

test('no version in range: the install stops and says which and what annai has', async () => {
  const { host } = await hostKit();
  const s = await site({ 'proto-a': PROTO('proto-a', 'type-a', '0.3.0'), 'provider-z': PROVIDER('provider-z', [{ id: 'proto-a', version: '^1' }], ['type-a']) });
  await assert.rejects(addFromCatalog(host, 'provider-z', { fetch: s.fetch }), /needs Proto type-a \^1.*0\.3\.0/s);
  assert.deepEqual(Object.keys(await host.installed()), []);
  await assert.rejects(checkRequires(host, [{ id: 'proto-q', version: '^0' }], s.entries), /needs proto-q, which isn't installed/);
});

test("an update that changes requires installs what it needs on Update and leaves what is in range as it is; an update of a protocol to a major an installed plugin doesn't accept goes in (limits-1: Settings → Plugins says it)", async () => {
  const { host } = await hostKit();
  const s = await site({ 'proto-a': PROTO('proto-a', 'type-a', '0.3.0'), 'provider-w': PROVIDER('provider-w', [{ id: 'proto-a', version: '^0' }], ['type-a']) });
  await addFromCatalog(host, 'provider-w', { fetch: s.fetch });
  const next = await site({
    'proto-a': PROTO('proto-a', 'type-a', '1.0.0'), 'proto-b': PROTO('proto-b', 'type-b', '0.2.0'),
    'provider-w': PROVIDER('provider-w', [{ id: 'proto-a', version: '^0' }, { id: 'proto-b', version: '^0' }], ['type-a', 'type-b'], '1.1.0'),
  });
  const entry = (/** @type {string} */ id) => /** @type {any} */ (next.entries.find((e) => e.id === id));
  // provider-w 1.1.0 needs proto-b too, and proto-a ^0: proto-a stays at 0.3.0, which is in range.
  assert.equal(await updateOfficial(host, entry('provider-w'), { fetch: next.fetch }), 'started');
  const installed = await host.installed();
  assert.deepEqual([installed['provider-w'].version, installed['proto-b']?.version, installed['proto-a'].version], ['1.1.0', '0.2.0', '0.3.0']);
  assert.equal(await updateOfficial(host, entry('proto-a'), { fetch: next.fetch }), 'restart');
  assert.equal((await host.installed())['proto-a'].version, '1.0.0');
});

test("prune removes official protocol plugins nothing requires and no ability uses; a third-party protocol plugin stays; each is logged as annai's own take-out (system), the user's Remove as the user's", async () => {
  const { host, log } = await hostKit();
  const s = await site({
    'proto-a': PROTO('proto-a', 'type-a', '0.3.0'), 'proto-b': PROTO('proto-b', 'type-b', '0.2.0'), 'proto-c': PROTO('proto-c', 'type-c', '0.1.0'),
    'provider-v': PROVIDER('provider-v', [{ id: 'proto-a', version: '^0' }], ['type-a']),
  });
  for (const id of ['provider-v', 'proto-b', 'proto-c']) await addFromCatalog(host, id, { fetch: s.fetch });
  await host.install(files(PROTO('proto-mine', 'type-mine', '1.0.0')), { source: 'file' });
  assert.deepEqual(await prune(host, new Set(['type-c'])), ['proto-b']);
  assert.deepEqual(Object.keys(await host.installed()).sort(), ['proto-a', 'proto-c', 'proto-mine', 'provider-v']);
  await host.uninstall('provider-v');
  assert.deepEqual(await prune(host, new Set()), ['proto-a', 'proto-c']);
  assert.deepEqual(Object.keys(await host.installed()), ['proto-mine']);
  // main logged the prune's take-outs as the user's Remove, though the traveller removed none of them (plugin-outcome-next, round 1).
  assert.deepEqual((await log()).filter((e) => e.type === 'plugin.remove').map((e) => [e.data.plugin, e.actor]), [['proto-b', 'system'], ['provider-v', 'user'], ['proto-a', 'system'], ['proto-c', 'system']]);
});

test("an official install over a third-party package with that id is refused, saying so", async () => {
  const { host } = await hostKit();
  const s = await CATALOG();
  await addFromCatalog(host, 'provider-x', { fetch: s.fetch });
  const { host: other } = await hostKit();
  await other.install(files(PROTO('proto-a', 'type-a', '0.3.0')), { source: 'file' });
  await assert.rejects(addFromCatalog(other, 'provider-x', { fetch: s.fetch }), /proto-a.*isn't annai's own/s);
  assert.deepEqual(Object.keys(await other.installed()), ['proto-a']);
  await other.install(files(PROVIDER('provider-x', [], ['type-a'])), { source: 'file' });
  await assert.rejects(addFromCatalog(other, 'provider-x', { fetch: s.fetch }), /provider-x.*isn't annai's own/s);
});

test("security review: a requirement the user switched off isn't switched on: adding stops, says how to turn it on, and changes nothing", async () => {
  const { host } = await hostKit();
  const s = await CATALOG();
  await addFromCatalog(host, 'proto-a', { fetch: s.fetch });
  await host.setEnabled('proto-a', false);
  s.asked.length = 0;
  for (const tap of [false, true]) {
    await assert.rejects(addFromCatalog(host, 'provider-x', { fetch: s.fetch, tap }), /Proto type-a.*is turned off.*Turn it on in Settings → Plugins/s);
  }
  const installed = await host.installed();
  assert.deepEqual(Object.keys(installed), ['proto-a']);
  assert.equal(installed['proto-a'].enabled, false);
  assert.equal(host.active.has('proto-a'), false);
  assert.ok(!s.asked.some((p) => p.startsWith('/plugins-official/')), 'nothing was downloaded');
  // A provider plugin the user turned off isn't switched on by adding it either.
  const { host: other } = await hostKit();
  await addFromCatalog(other, 'provider-x', { fetch: s.fetch });
  await other.setEnabled('provider-x', false);
  await assert.rejects(addFromCatalog(other, 'provider-x', { fetch: s.fetch, tap: true }), /which is turned off, isn't switched on by (adding it|this)/);
  assert.equal((await other.installed())['provider-x'].enabled, false);
});

test('security review: a requirement annai switched off after repeated errors starts again only on the user\'s tap; only what this call installed, or what was on, is started', async () => {
  const { host, registry } = await hostKit();
  const s = await CATALOG();
  await addFromCatalog(host, 'proto-a', { fetch: s.fetch });
  registry.disable('proto-a', { kind: 'failed', count: 3 });
  assert.equal(host.active.has('proto-a'), false);
  await addFromCatalog(host, 'provider-x', { fetch: s.fetch }); // not a tap: a path in the background
  assert.equal(registry.isDisabled('proto-a'), true);
  assert.equal(host.active.has('proto-a'), false);
  assert.ok(host.active.has('proto-b') && host.active.has('provider-x'), 'what this call installed is started');
  await addFromCatalog(host, 'provider-x', { fetch: s.fetch, tap: true });
  assert.equal(registry.isDisabled('proto-a'), false);
  assert.ok(host.active.has('proto-a'));
});

test('security review: a package that requires itself is refused; its own id is never a requirement', async () => {
  const { host } = await hostKit();
  const s = await CATALOG();
  await assert.rejects(installWith(host, files(PROVIDER('provider-q', [{ id: 'provider-q', version: '^1' }], ['type-a'])), { source: 'file' }, { fetch: s.fetch }), /requires itself/);
  assert.deepEqual(await checkRequires(host, [{ id: 'provider-q', version: '^1' }], s.entries, { except: 'provider-q' }), []);
});

test("security review: a package from a file or an address can't take the id of annai's own plugin: it is refused at install, in plain words", async () => {
  const { host } = await hostKit();
  const s = await CATALOG();
  const fake = files(PROVIDER('provider-x', [], ['type-a']));
  for (const source of /** @type {const} */ (['file', 'url'])) {
    await assert.rejects(installWith(host, fake, { source, url: 'https://evil.example/annai-plugin.json' }, { fetch: s.fetch }), /annai's own plugin uses this name/);
  }
  await assert.rejects(checkPackageId(host, 'provider-x', 'file', { fetch: s.fetch }), /annai's own plugin uses this name/);
  await checkPackageId(host, 'provider-mine', 'file', { fetch: s.fetch });
  assert.deepEqual(Object.keys(await host.installed()), []);
  // Offline, annai's own installed copy still keeps its name: the host refuses to put another over it.
  await addFromCatalog(host, 'proto-a', { fetch: s.fetch });
  s.offline = true;
  await assert.rejects(checkPackageId(host, 'proto-a', 'file', { fetch: s.fetch }), /annai's own plugin uses this name/);
  await assert.rejects(host.install(files(PROTO('proto-a', 'type-a', '0.9.0')), { source: 'file' }), /annai's own plugin uses this name/);
  assert.equal((await host.installed())['proto-a'].source, 'official');
});

test('fix pass: a requirement this install updated is put back as it was when the package then fails, its files and all', async () => {
  const { host } = await hostKit();
  const old = await site({ 'proto-a': PROTO('proto-a', 'type-a', '0.3.0') });
  await addFromCatalog(host, 'proto-a', { fetch: old.fetch });
  const s = await site({
    'proto-a': PROTO('proto-a', 'type-a', '1.0.0'),
    'provider-q': { 'annai-plugin.json': JSON.stringify({ id: 'provider-q', name: 'Q', version: '1.0.0', api: 1, entry: 'index.js', requires: [{ id: 'proto-a', version: '^1' }] }), 'index.js': 'export function activate() { throw new Error("broken"); }' },
  });
  await assert.rejects(addFromCatalog(host, 'provider-q', { fetch: s.fetch }), /broken/);
  const installed = await host.installed();
  assert.deepEqual(Object.keys(installed), ['proto-a']);
  assert.equal(installed['proto-a'].version, '0.3.0');
  assert.equal(await host.verifyOfficial('proto-a', /** @type {any} */ (old.entries[0])), true, 'its own files, as before');
});

/** A code plugin's files as a catalog serves them: its activate() is body. @param {string} id @param {string} body @param {any} [more] manifest changes */
const code = (id, body, more = {}) => ({ 'annai-plugin.json': JSON.stringify({ id, name: id, version: '1.0.0', api: 1, entry: 'index.js', ...more }), 'index.js': `export function activate() { ${body} }` });

// A package installed again over an installed one, with a requirement: the requirement starts before the package's write, so its failing writes nothing; the package's own
// start comes after the write, and its failing takes nothing out: its requirement stays, as it does after an update's (plugin-fail-next, round 2; haiku-srcb F-B; the design
// check's probe S8: on main this took the requirement out of a package whose new version had landed).
test('an installed package installed again with a requirement: the requirement failing to start leaves the package as it was, running; the package failing to start keeps its write and its requirement', async () => {
  const { host, ws } = await hostKit();
  const s = await site({ 'proto-bad': code('proto-bad', 'throw new Error("req boom");'), 'proto-good': code('proto-good', '') });
  await host.install(files(PROVIDER('provider-q', [], ['type-a'])), { source: 'file' });
  await host.start('provider-q');
  const now = async () => [(await host.installed())['provider-q'], (await ws.list(SYS_PLUGINS, '/provider-q/')).map((f) => [f.path, f.hash]), host.active.has('provider-q')];
  const was = await now();
  assert.equal(was[2], true);
  const v2 = (/** @type {string} */ need) => files(PROVIDER('provider-q', [{ id: need, version: '^1' }], ['type-a'], '2.0.0'));
  await assert.rejects(installWith(host, v2('proto-bad'), { source: 'file' }, { fetch: s.fetch }), /req boom/);
  assert.deepEqual([Object.keys(await host.installed()), await now()], [['provider-q'], was]);
  // Its own code now throws on start: the write stands, and so does what it needs. Its start is its caller's (plugin-outcome-next): installWith doesn't throw it.
  const own = files({ ...code('provider-q', 'throw new Error("own boom");', { version: '2.0.0', requires: [{ id: 'proto-good', version: '^1' }] }) });
  await installWith(host, own, { source: 'file' }, { fetch: s.fetch });
  assert.deepEqual([Object.keys(await host.installed()).sort(), (await host.installed())['provider-q'].version, host.active.has('provider-q'), host.active.has('proto-good')], [['proto-good', 'provider-q'], '2.0.0', false, true]);
  assert.match(String(/** @type {any} */ (await startUpdated(host, 'provider-q')).startFailed?.message), /own boom/);
});

// All or nothing is a new package's. An installed package's own write can't be taken back, so an update's requirements go in and start first and stay when that write is refused,
// at annai's own update as at an update from an address, and at the Install screen's door over an installed package: the plugin as it was and running, and Update or Install
// again finishes both (plugin-fail-next, the design check's route B2, probes S2 and S8; round 2 took the requirement out at the Install screen's door, and not at annai's own update).
test("an update of annai's own plugin that adds a requirement, its own write refused by the store, leaves the plugin as it was and running and the requirement installed and running; Update again finishes both (plugin-fail-next)", async () => {
  const { host, ws, log } = await hostKit();
  const s = await site({ 'proto-a': PROTO('proto-a', 'type-a', '0.3.0'), 'provider-w': PROVIDER('provider-w', [{ id: 'proto-a', version: '^0' }], ['type-a']) });
  await addFromCatalog(host, 'provider-w', { fetch: s.fetch });
  const next = await site({
    'proto-a': PROTO('proto-a', 'type-a', '0.3.0'), 'proto-b': PROTO('proto-b', 'type-b', '0.2.0'),
    'provider-w': PROVIDER('provider-w', [{ id: 'proto-a', version: '^0' }, { id: 'proto-b', version: '^0' }], ['type-a', 'type-b'], '1.1.0'),
  });
  const entry = /** @type {any} */ (next.entries.find((e) => e.id === 'provider-w'));
  const now = async () => [(await host.installed())['provider-w'], (await ws.list(SYS_PLUGINS, '/provider-w/')).map((f) => [f.path, f.hash]), host.active.has('provider-w')];
  const was = await now();
  assert.equal(was[2], true);
  refuseOnce(ws, 'putFile', (/** @type {any} */ f) => f.path.startsWith('/provider-w/'));
  await assert.rejects(updateOfficial(host, entry, { fetch: next.fetch }), StorageFullError);
  assert.deepEqual([Object.keys(await host.installed()).sort(), await now(), host.active.has('proto-b'), (await log()).filter((e) => e.type === 'plugin.remove').length], [['proto-a', 'proto-b', 'provider-w'], was, true, 0]);
  assert.equal(await updateOfficial(host, entry, { fetch: next.fetch }), 'started');
  assert.deepEqual([(await host.installed())['provider-w'].version, host.active.has('provider-w'), host.active.has('proto-b')], ['1.1.0', true, true]);
});

test("an install over an installed package that gains a requirement, its own write refused by the store, leaves the package as it was and running and the requirement installed and running; installed again, both go in; a new package's refused write leaves nothing (plugin-fail-next)", async () => {
  const { host, ws } = await hostKit();
  const s = await site({ 'proto-good': code('proto-good', '') });
  const v2 = () => files(PROVIDER('provider-q', [{ id: 'proto-good', version: '^1' }], ['type-a'], '2.0.0'));
  const refuseQ = () => refuseOnce(ws, 'putFile', (/** @type {any} */ f) => f.path.startsWith('/provider-q/'));
  // A new package is all or nothing: the requirement it brought goes with it.
  refuseQ();
  await assert.rejects(installWith(host, v2(), { source: 'file' }, { fetch: s.fetch }), StorageFullError);
  assert.deepEqual(Object.keys(await host.installed()), []);
  // An installed one is replaced as an update is: nothing is undone around its write.
  await host.install(files(PROVIDER('provider-q', [], ['type-a'])), { source: 'file' });
  await host.start('provider-q');
  const now = async () => [(await host.installed())['provider-q'], (await ws.list(SYS_PLUGINS, '/provider-q/')).map((f) => [f.path, f.hash]), host.active.has('provider-q')];
  const was = await now();
  assert.equal(was[2], true);
  refuseQ();
  await assert.rejects(installWith(host, v2(), { source: 'file' }, { fetch: s.fetch, tap: true }), StorageFullError);
  assert.deepEqual([Object.keys(await host.installed()).sort(), await now(), host.active.has('proto-good')], [['proto-good', 'provider-q'], was, true]);
  await installWith(host, v2(), { source: 'file' }, { fetch: s.fetch, tap: true });
  assert.equal(await startUpdated(host, 'provider-q', [{ id: 'proto-good', version: '^1' }]), 'started'); // the install screen's own start, after installWith
  assert.deepEqual([(await host.installed())['provider-q'].version, host.active.has('provider-q'), host.active.has('proto-good')], ['2.0.0', true, true]);
});

/**
 * The install screen's Install tap (installPending) for a file's package over what host has, with annai's offline service running and
 * annai's catalog served by s; the cards and toasts it gave. @param {any} host @param {Map<string, Uint8Array>} pkg @param {any} s
 */
async function installTap(host, pkg, s) {
  const { installPending } = await import('../../src/ui/screens/plugin-install.js');
  const { setPendingPackage } = await import('../../src/ui/plugin-pending.js');
  const g = /** @type {any} */ (globalThis);
  const [nav, get] = [Object.getOwnPropertyDescriptor(g, 'navigator'), g.fetch];
  Object.defineProperty(g, 'navigator', { value: { serviceWorker: { controller: {} } }, configurable: true });
  g.fetch = s.fetch;
  /** @type {{ cards: any[], toasts: string[] }} */
  const said = { cards: [], toasts: [] };
  try {
    setPendingPackage(/** @type {any} */ ({ files: pkg, pkg: await host.inspect(pkg), from: { source: 'file' } }));
    await installPending({ plugins: host, notices: { card: (/** @type {any} */ c) => said.cards.push(c), toast: (/** @type {string} */ t) => said.toasts.push(t) }, go() {} }, [], {});
  } finally {
    if (nav) Object.defineProperty(g, 'navigator', nav);
    else delete g.navigator;
    g.fetch = get;
  }
  return said;
}

// main's requirements branch toasted "Installed" or said "wasn't installed" from installWith, which started an installed package itself: a start that failed after the write read as
// a failed install, and a requirement it replaced that waits for a restart wasn't said (plugin-outcome-next, which closed that entry).
test("the install screen's Install with requirements over an installed package: its own start that fails says it was installed but didn't start (the card ends \"You can turn it on or off, or remove it, in Settings → Plugins.\"), its write and requirement kept; a requirement it replaced that waits for a restart shows the restart card (plugin-outcome-next)", async () => {
  const { host } = await hostKit();
  const s = await site({ 'proto-good': code('proto-good', ''), 'proto-a': PROTO('proto-a', 'type-a', '1.0.0') });
  await host.install(files(PROVIDER('provider-q', [], ['type-a'])), { source: 'file' });
  await host.start('provider-q');
  const own = files(code('provider-q', 'throw new Error("own boom");', { version: '2.0.0', requires: [{ id: 'proto-good', version: '^1' }] }));
  const failed = await installTap(host, own, s);
  assert.deepEqual([failed.cards.map((c) => [c.title, c.body]), failed.toasts], [[["provider-q was installed, but it didn't start", 'Starting failed: own boom. You can turn it on or off, or remove it, in Settings → Plugins.']], []]);
  assert.deepEqual([(await host.installed())['provider-q'].version, host.active.has('provider-q'), host.active.has('proto-good')], ['2.0.0', false, true]);
  // proto-a 0.3.0 runs, and provider-r's next version needs its next major: proto-a's new code waits for annai's next start.
  const old = await site({ 'proto-a': PROTO('proto-a', 'type-a', '0.3.0') });
  await addFromCatalog(host, 'proto-a', { fetch: old.fetch });
  await host.install(files(PROVIDER('provider-r', [{ id: 'proto-a', version: '^0' }], ['type-a'])), { source: 'file' });
  await host.start('provider-r');
  const waits = await installTap(host, files(PROVIDER('provider-r', [{ id: 'proto-a', version: '^1' }], ['type-a'], '2.0.0')), s);
  assert.deepEqual([waits.cards.map((c) => c.title), waits.toasts], [['Restart annai to run the new version of Provider provider-r.'], []]);
  assert.deepEqual([(await host.installed())['proto-a'].version, host.needsRestart('proto-a'), host.active.has('provider-r')], ['1.0.0', true, true]);
});

// The Updates card shows the restart card for a requirement that waits whether or not the plugin is on; the install screen's tail toasted "Updated X. It stays off." first and showed
// no card (plugin-outcome-next, round 2).
test("the install screen's Install over a plugin the user turned off, whose requirement's next major waits for a restart, shows the restart card, as the Updates card does, instead of \"It stays off.\" (plugin-outcome-next)", async () => {
  const { host } = await hostKit();
  const old = await site({ 'proto-a': PROTO('proto-a', 'type-a', '0.3.0') });
  const next = await site({ 'proto-a': PROTO('proto-a', 'type-a', '1.0.0') });
  await addFromCatalog(host, 'proto-a', { fetch: old.fetch });
  await host.install(files(PROVIDER('provider-r', [{ id: 'proto-a', version: '^0' }], ['type-a'])), { source: 'file' });
  await host.start('provider-r');
  await host.setEnabled('provider-r', false);
  const waits = await installTap(host, files(PROVIDER('provider-r', [{ id: 'proto-a', version: '^1' }], ['type-a'], '2.0.0')), next);
  assert.deepEqual([waits.cards.map((c) => c.title), waits.toasts], [['Restart annai to run the new version of Provider provider-r.'], []]);
  assert.deepEqual([(await host.installed())['provider-r'].enabled, host.active.has('provider-r'), host.needsRestart('proto-a')], [false, false, true]);
});

// The tail of the tap (installPending), for each way the start can go. Call 2 (plugin-outcome-next): an Install with requirements turned on a plugin annai switched off after
// errors on main (running() with the tap); it stays off now, as after an install without requirements and as at the Update door, and the card says how to turn it on.
test("the install screen's Install says how it ended: \"Installed X.\" when it started; \"Updated X. It stays off.\" over one the user turned off, started by no one; over one annai switched off after errors it stays off and the card says how to turn it on (plugin-outcome-next, round 1)", async () => {
  const { host, registry } = await hostKit();
  const s = await site({ 'proto-good': code('proto-good', '') });
  const q = (/** @type {string} */ version) => files(PROVIDER('provider-q', [{ id: 'proto-good', version: '^1' }], ['type-a'], version));
  const first = await installTap(host, q('1.0.0'), s);
  assert.deepEqual([first.cards, first.toasts, host.active.has('provider-q'), host.active.has('proto-good')], [[], ['Installed Provider provider-q.'], true, true]);
  const over = await installTap(host, q('1.1.0'), s);
  assert.deepEqual([over.cards, over.toasts, (await host.installed())['provider-q'].version, host.active.has('provider-q')], [[], ['Installed Provider provider-q.'], '1.1.0', true]);
  await host.setEnabled('provider-q', false);
  const off = await installTap(host, q('1.2.0'), s);
  assert.deepEqual([off.cards, off.toasts, (await host.installed())['provider-q'].version, (await host.installed())['provider-q'].enabled, host.active.has('provider-q')], [[], ['Updated Provider provider-q. It stays off.'], '1.2.0', false, false]);
  await host.setEnabled('provider-q', true);
  registry.disable('provider-q', { kind: 'failed', count: 3 });
  const failing = await installTap(host, q('1.3.0'), s);
  assert.deepEqual([failing.cards.map((c) => [c.title, c.body]), failing.toasts, registry.isDisabled('provider-q'), host.active.has('provider-q')], [[["Provider provider-q was installed, but it didn't start", 'It is switched off after repeated errors. You can turn it on or off, or remove it, in Settings → Plugins.']], [], true, false]);
});

/**
 * annai's catalog with provider-q at a version, and the requirement proto-good: provider-q's activate() runs body, or with null it is data only (no code that could wait for a restart).
 * @param {string} version @param {string | null} body
 */
const qAt = (version, body) => site({
  'proto-good': code('proto-good', ''),
  'provider-q': body === null ? PROVIDER('provider-q', [{ id: 'proto-good', version: '^1' }], ['type-a'], version) : code('provider-q', body, { version, requires: [{ id: 'proto-good', version: '^1' }] }),
});

// The catalog's Install (Add's Install button) over a copy that isn't current wrote it, then started it through running(): a failed start threw as a failed install over the new
// version written, and new code waiting for annai's next start came back as if done, to a toast "Installed X." (plugin-outcome-next, round 1; haiku-src F2, F3). Called as Add's Install
// calls it ({ tap: true }): a plugin annai switched off after errors, reinstalled over a copy that isn't current, is written and not started, and the card says how to turn it on.
test("the catalog's Install over an installed copy that isn't current returns the start's outcome and says it as the install screen does: a start that failed, and one annai switched off after errors, are installed but didn't start; new code that waits is the restart card; none is \"Installed X.\" (plugin-outcome-next)", async () => {
  const { installedSaid } = await import('../../src/ui/screens/plugin-install.js');
  const tap = (/** @type {{ fetch: any }} */ s) => ({ fetch: s.fetch, tap: true });
  /** @param {any} how */
  const said = (how) => {
    /** @type {{ cards: any[], toasts: string[] }} */
    const n = { cards: [], toasts: [] };
    installedSaid({ notices: { card: (/** @type {any} */ c) => n.cards.push(c), toast: (/** @type {string} */ t) => n.toasts.push(t) } }, 'provider-q', how);
    return [n.cards.map((c) => [c.title, c.body]), n.toasts];
  };
  const { host, registry } = await hostKit();
  const first = await qAt('1.0.0', null);
  assert.equal(await addFromCatalog(host, 'provider-q', tap(first)), 'started');
  assert.deepEqual(said('started'), [[], ['Installed provider-q.']]);
  // New code that throws as it starts: main threw it as the Install's own failure, over the version written.
  const boom = await qAt('2.0.0', 'throw new Error("own boom");');
  const failed = /** @type {any} */ (await addFromCatalog(host, 'provider-q', tap(boom)));
  assert.match(String(failed.startFailed?.message), /own boom/);
  assert.deepEqual([(await host.installed())['provider-q'].version, host.active.has('provider-q'), host.active.has('proto-good')], ['2.0.0', false, true]);
  assert.deepEqual(said(failed), [[["provider-q was installed, but it didn't start", 'Starting failed: own boom. You can turn it on or off, or remove it, in Settings → Plugins.']], []]);
  // New code over code that ran this session waits for annai's next start: main returned as if it had started.
  const later = await qAt('3.0.0', 'globalThis.__never = 1;');
  assert.equal(await addFromCatalog(host, 'provider-q', tap(later)), 'restart');
  assert.deepEqual([(await host.installed())['provider-q'].version, host.needsRestart('provider-q')], ['3.0.0', true]);
  assert.deepEqual(said('restart'), [[['Restart annai to run the new version of provider-q.', 'The browser keeps the old code until annai starts again.']], []]);
  // One annai switched off after errors, reinstalled over a copy that isn't current (the data-only 4.0.0 has no code that waits): written, not started, and the card says how to turn it on.
  registry.disable('provider-q', { kind: 'failed', count: 3 });
  const off = /** @type {any} */ (await addFromCatalog(host, 'provider-q', tap(await qAt('4.0.0', null))));
  assert.match(String(off.startFailed?.message), /switched off after repeated errors/);
  assert.deepEqual([(await host.installed())['provider-q'].version, (await host.installed())['provider-q'].enabled, registry.isDisabled('provider-q'), host.active.has('provider-q')], ['4.0.0', true, true, false]);
  assert.deepEqual(said(off), [[["provider-q was installed, but it didn't start", 'It is switched off after repeated errors. You can turn it on or off, or remove it, in Settings → Plugins.']], []]);
});

// main returned 'started' (the toast "Plugins updated.") while the requirement's new code waited for a restart with its endpoint type gone, and threw a failed own start, which
// the card read as "weren't updated" over the version written (plugin-outcome-next).
test("annai's own update says 'restart' when a requirement's next major replaces code that ran, and returns its own failed start as its outcome, the new version written (plugin-outcome-next)", async () => {
  const { host, registry } = await hostKit();
  const s = await site({ 'proto-a': PROTO('proto-a', 'type-a', '0.3.0'), 'provider-w': PROVIDER('provider-w', [{ id: 'proto-a', version: '^0' }], ['type-a']) });
  await addFromCatalog(host, 'provider-w', { fetch: s.fetch });
  const next = await site({ 'proto-a': PROTO('proto-a', 'type-a', '1.0.0'), 'provider-w': PROVIDER('provider-w', [{ id: 'proto-a', version: '^1' }], ['type-a'], '2.0.0') });
  const entry = (/** @type {any} */ n, /** @type {string} */ id) => /** @type {any} */ (n.entries.find((/** @type {any} */ e) => e.id === id));
  assert.equal(await updateOfficial(host, entry(next, 'provider-w'), { fetch: next.fetch }), 'restart');
  assert.deepEqual([(await host.installed())['proto-a'].version, host.needsRestart('proto-a'), host.active.has('proto-a'), host.active.has('provider-w')], ['1.0.0', true, false, true]);
  // Switched off after errors, the update's start is refused: the outcome, not a throw.
  registry.disable('provider-w', { kind: 'failed', count: 3 });
  const later = await site({ 'proto-a': PROTO('proto-a', 'type-a', '1.0.0'), 'provider-w': PROVIDER('provider-w', [{ id: 'proto-a', version: '^1' }], ['type-a'], '2.1.0') });
  const how = /** @type {any} */ (await updateOfficial(host, entry(later, 'provider-w'), { fetch: later.fetch }));
  assert.match(String(how.startFailed?.shown), /switched off after repeated errors/);
  assert.equal((await host.installed())['provider-w'].version, '2.1.0');
});

// The title of the test before this one said "returns its own failed start", but pinned only the refusal of a plugin annai switched off: its own new code throwing is the
// ordinary case (plugin-outcome-next, round 1).
test("annai's own update whose new code throws as it starts returns that as its outcome: the new version written, the requirement it needs kept and running (plugin-outcome-next, round 1)", async () => {
  const { host } = await hostKit();
  await addFromCatalog(host, 'provider-q', { fetch: (await qAt('1.0.0', null)).fetch });
  const boom = await qAt('2.0.0', 'throw new Error("own boom");');
  const how =/** @type {any} */ (await updateOfficial(host, /** @type {any} */ (boom.entries.find((e) => e.id === 'provider-q')), { fetch: boom.fetch }));
  assert.match(String(how.startFailed?.message), /own boom/);
  assert.deepEqual([(await host.installed())['provider-q'].version, host.active.has('provider-q'), host.active.has('proto-good')], ['2.0.0', false, true]);
});

// main logged each with actor 'user', as if the traveller had removed it (plugin-outcome-next, which closed that entry).
test("what annai takes out again when a new package's own start fails is logged as annai's (system), and the user's Remove as the user's (plugin-outcome-next)", async () => {
  const { host, log } = await hostKit();
  const s = await site({ 'proto-good': code('proto-good', ''), 'provider-q': code('provider-q', 'throw new Error("own boom");', { requires: [{ id: 'proto-good', version: '^1' }] }) });
  await assert.rejects(addFromCatalog(host, 'provider-q', { fetch: s.fetch }), /own boom/);
  assert.deepEqual(Object.keys(await host.installed()), []);
  await addFromCatalog(host, 'proto-good', { fetch: s.fetch });
  await host.uninstall('proto-good');
  const removes = (await log()).filter((e) => e.type === 'plugin.remove').map((e) => [e.data.plugin, e.actor]);
  assert.deepEqual(removes, [['provider-q', 'system'], ['proto-good', 'system'], ['proto-good', 'user']]);
});

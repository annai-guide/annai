// How annai decides a plugin has failed enough (plugin-fails-next): one counter, the registry's run per plugin, ended by any call of
// the plugin annai made that returned; a start's failure is that launch's, and nothing of it is kept (the user's U148, 2026-11-26).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { utf8 } from '../../src/core/bytes.js';
import { sha256Hex } from '../../src/core/hash.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, ensureBaseScopes, ME, SYS, SYS_PLUGINS, SYS_SETTINGS } from '../../src/core/scopes.js';
import { Registry, PluginError, isBadAddress, isPluginBug } from '../../src/core/registry.js';
import { PluginHost } from '../../src/core/plugins.js';
import { openLive, testLive } from '../../src/core/realtime/open.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { deliverHooks } from '../../src/core/hooks.js';
import { toolList } from '../../src/core/agent/tools.js';
import { runningPdfPages } from '../../src/core/pdf-pages.js';
import { orderSearch, trusted } from '../../src/core/web-search.js';
import { adjusted } from '../../src/core/llm/setup.js';
import { readAppSettings, updateAppSettings } from '../../src/core/settings.js';
import { StorageFullError } from '../../src/core/errors.js';
import { liveKit, at, MONTEREY } from './live-kit.js';
import { device, memoryPlace, TOKEN } from './backup-kit.js';
import { refuseOnce, refuseEach } from './package-kit.js';

/** A one-file plugin package. @param {string} id @param {string} code */
const inline = (id, code) => new Map([
  ['annai-plugin.json', utf8(JSON.stringify({ id, name: id, version: '1.0.0', api: 1, entry: 'index.js' }))],
  ['index.js', utf8(code)],
]);

/**
 * Plugins installed on one storage, and each launch of annai on it: a new host with a new registry. Installed modules load from storage as data:
 * addresses (Node has no service worker); importing one listed in `fails` throws what it names, one in `hangs` never settles, and one in `slow`
 * comes after that many ms. `imports` counts each id's imports asked. log: each launch's registry's.
 * @param {{ fails?: Record<string, unknown>, hangs?: string[], slow?: Record<string, number>, startTimeout?: number, log?: (ev: any) => void }} [o]
 */
async function storage({ fails = {}, hangs = [], slow = {}, startTimeout, log } = {}) {
  const ws = new Workspace(createMemoryStore(), { schemaFor: makeSchemaFor(new Registry(), kindOf) });
  await ensureBaseScopes(ws);
  /** @type {Record<string, () => void>} */
  const done = {};
  /** Resolves when the slow import of each id in `slow` has ended: a test waits for it, not for a time. @type {Record<string, Promise<void>>} */
  const loaded = Object.fromEntries(Object.keys(slow).map((id) => [id, new Promise((r) => { done[id] = () => r(undefined); })]));
  /** @type {Record<string, number>} */
  const imports = {};
  const importModule = async (/** @type {string} */ url) => {
    const [, id, file] = /** @type {RegExpExecArray} */ (/^\/plugins\/([^/]+)\/(.+)$/.exec(url));
    imports[id] = (imports[id] ?? 0) + 1;
    if (id in fails) throw fails[id];
    if (hangs.includes(id)) return new Promise(() => {});
    if (id in slow) await new Promise((r) => setTimeout(r, slow[id]));
    const code = await ws.readText(SYS_PLUGINS, `/${id}/${file}`);
    const mod = await import(`data:text/javascript;base64,${Buffer.from(code ?? '').toString('base64')}`);
    done[id]?.();
    return mod;
  };
  const host = () => new PluginHost({ registry: new Registry({ log }), workspace: ws, importModule, ...(startTimeout ? { startTimeout } : {}) });
  return { ws, host, installer: host(), loaded, imports };
}

/** Whether a promise settles within ms: its value, or 'still waiting'. @template T @param {Promise<T>} p @param {number} ms */
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r('still waiting'), ms))]);
const tick = () => new Promise((r) => setTimeout(r, 0));

const ADDR_A = 'https://example.com/pkgs/ghp1234567890abcdefXYZ/a-addr.zip';
const ADDR_B = 'https://example.com/pkgs/ghp0987654321fedcbaZYX/a-addr.zip';
/** A package a-addr at a version. @param {string} version */
const addrPkg = (version) => new Map([...inline('a-addr', 'export function activate() {}'), ['annai-plugin.json', utf8(JSON.stringify({ id: 'a-addr', name: 'a-addr', version, api: 1, entry: 'index.js' }))]]);
/** The address a package's secret keeps, or undefined. @param {Workspace} ws @param {string} [id] */
const addressKept = (ws, id = 'a-addr') => ws.store.tx(['secrets'], 'readonly', (t) => t.getSecret(`package:${id}:address`));

test('a start that crashes, a module with a syntax error, one that throws as it loads and one whose top-level await fails as an offline fetch does: four launches on one storage, a failure at each, the record still on and nothing written of it (plugin-fails-next test 1; route b)', async () => {
  const s = await storage();
  const shapes = {
    'crash-start': 'export function activate() { return undefined.x; }',
    'syntax-error': 'export function activate( {',
    'throws-loading': "throw new Error('config', { cause: new TypeError('Failed to fetch') });\nexport function activate() {}",
    'offline-await': "await Promise.reject(new TypeError('Load failed'));\nexport function activate() {}",
  };
  for (const [id, code] of Object.entries(shapes)) await s.installer.install(inline(id, code));
  const ids = Object.keys(shapes).sort();
  const before = structuredClone(await s.installer.installed());
  for (let launch = 1; launch <= 4; launch++) {
    const failures = await s.host().startInstalled();
    assert.deepEqual(failures.map((f) => f.id).sort(), ids, `launch ${launch}: each tried, each failed`);
  }
  const kept = await s.installer.installed();
  assert.deepEqual(ids.map((id) => kept[id].enabled), ids.map(() => true), 'still on');
  assert.deepEqual(kept, before, 'nothing written of it: the whole record is as the installs left it');
});

test("an official plugin whose files don't load on four launches in a row stays on, in WebKit's words for a failed import and in Chromium's (plugin-fails-next test 2)", async () => {
  const words = {
    'official-webkit': new TypeError('Importing a module script failed.'),
    'official-chromium': new TypeError('Failed to fetch dynamically imported module: https://annai.guide/plugins/official-chromium/index.js'),
  };
  const s = await storage({ fails: words });
  for (const id of Object.keys(words)) await s.installer.install(inline(id, 'export function activate() {}'), { source: 'official' });
  const before = structuredClone(await s.installer.installed());
  for (let launch = 1; launch <= 4; launch++) assert.deepEqual((await s.host().startInstalled()).map((f) => f.id).sort(), Object.keys(words).sort(), `launch ${launch}`);
  const kept = await s.installer.installed();
  assert.deepEqual(Object.keys(words).map((id) => [kept[id].source, kept[id].enabled]), [['official', true], ['official', true]]);
  assert.deepEqual(kept, before, 'nothing written of it');
});

test('a module whose load never settles is given up on at the start limit, and the plugin after it starts (plugin-fails-next test 3)', async () => {
  const s = await storage({ hangs: ['a-hangs'], startTimeout: 50 });
  await s.installer.install(inline('a-hangs', 'export function activate() {}'));
  await s.installer.install(inline('b-after', 'export function activate() {}'));
  const host = s.host();
  const got = /** @type {any} */ (await within(host.startInstalled(), 2_000));
  assert.notEqual(got, 'still waiting', 'startInstalled came back');
  assert.deepEqual(got.map((/** @type {any} */ f) => f.id), ['a-hangs']);
  assert.match(String(got[0].error?.cause?.message), /didn't finish starting within 0\.1 seconds/);
  assert.equal(host.active.has('b-after'), true, 'the plugin after it is running');
});

/**
 * A plugin that registers what a launch's ordered lists read: a tool, a hook, PDF pages and a search provider, each named by x; gated: once
 * globalThis.__gate resolves. @param {string} x @param {boolean} [gated]
 */
const everyList = (x, gated = false) => `export async function activate(annai) {
  ${gated ? 'await globalThis.__gate;' : ''}
  annai.tools.register({ name: '${x}-tool', description: 'x', input: { type: 'object' }, run() { return 'x'; } });
  annai.hooks.on(() => {});
  annai.register('pdf-pages', { pages: async () => ({ count: 1, pages: [] }) });
  annai.register('search', { id: 's${x}', name: 'S${x}', kind: 'web', async search() { return []; } });
}`;
/** What each ordered list reads, by plugin: Shiori's tools, the hooks, the PDF pages used, the search chain. @param {PluginHost} host */
const lists = (host) => ({
  tools: toolList({ registry: host.registry, switches: {} }).map((t) => t.pluginId),
  hooks: host.registry.entries('hook').map((e) => e.pluginId),
  pdfPages: runningPdfPages(host.registry)?.pluginId,
  search: orderSearch(trusted(host.registry.entries('search')), {}).map((p) => p.id),
});

test("at a launch plugins start side by side: three whose load never settles, ahead of one that works: its tool is there before any start is given up, the launch ends at one limit, not three, and the failures come back in rank order (hang-start-next)", async () => {
  /** @type {string[]} */
  const seen = [];
  const s = await storage({ hangs: ['a1-hangs', 'a2-hangs', 'a3-hangs'], startTimeout: 300, log: (ev) => seen.push(`${ev.type} ${ev.actor}`) });
  for (const id of ['a1-hangs', 'a2-hangs', 'a3-hangs']) await s.installer.install(inline(id, 'export function activate() {}'));
  await s.installer.install(inline('b-works', "export function activate(annai) { annai.tools.register({ name: 'b-tool', description: 'x', input: { type: 'object' }, run() { return 'x'; } }); }"));
  seen.length = 0;
  const host = s.host();
  host.registry.onChange(() => { if (host.registry.list('tool').some((t) => t.name === 'b-tool') && !seen.includes('b-tool')) seen.push('b-tool'); });
  const began = performance.now();
  const failures = await host.startInstalled();
  const took = performance.now() - began;
  assert.deepEqual(seen, ['b-tool', 'plugin.error plugin:a1-hangs', 'plugin.error plugin:a2-hangs', 'plugin.error plugin:a3-hangs'], "the working plugin's tool came before the first start was given up");
  assert.deepEqual(failures.map((f) => f.id), ['a1-hangs', 'a2-hangs', 'a3-hangs']);
  // One limit is 300 ms; three in turn would be 900 at least.
  assert.ok(took < 600, `the launch took ${Math.round(took)} ms`);
});

test("what plugins register stands in rank order whichever start ends first: a rank-first plugin whose activate() ends after the next one's is still first in Shiori's tools, the hooks, the PDF pages used and the search chain (hang-start-next; on main it fails at its first assertion, when the first start is given up after 1 s, since it waits for one that isn't started yet; side by side without the registry's rank, by its lists)", async () => {
  const s = await storage({ startTimeout: 1000 });
  await s.installer.install(inline('a-first', everyList('a', true)));
  await s.installer.install(inline('b-second', everyList('b')));
  const host = s.host();
  /** @type {string[]} */
  const came = [];
  let open = () => {};
  /** @type {any} */ (globalThis).__gate = new Promise((r) => { open = () => r(undefined); });
  // a-first's activate() goes on once b-second's tool is there: its start ends second, whatever the machine's load.
  host.registry.onChange(() => { for (const t of host.registry.list('tool')) if (!came.includes(t.name) && came.push(t.name) && t.name === 'b-tool') open(); });
  try {
    assert.deepEqual(await host.startInstalled(), []);
  } finally {
    delete (/** @type {any} */ (globalThis)).__gate;
  }
  assert.deepEqual(came, ['b-tool', 'a-tool'], "b-second's start ended first");
  assert.deepEqual(lists(host), { tools: ['a-first', 'b-second'], hooks: ['a-first', 'b-second'], pdfPages: 'a-first', search: ['sa', 'sb'] });
});

test("a plugin turned on in mid-session stands at its rank, as at the next launch, not after the plugins already running (hang-start-next)", async () => {
  const s = await storage();
  await s.installer.install(inline('a-first', everyList('a')));
  await s.installer.install(inline('b-second', everyList('b')));
  await s.installer.setEnabled('a-first', false);
  const host = s.host();
  assert.deepEqual(await host.startInstalled(), []);
  await host.setEnabled('a-first', true);
  const next = s.host();
  assert.deepEqual(await next.startInstalled(), []);
  assert.deepEqual(lists(host), { tools: ['a-first', 'b-second'], hooks: ['a-first', 'b-second'], pdfPages: 'a-first', search: ['sa', 'sb'] });
  assert.deepEqual(lists(host), lists(next));
});

test("a launch and two setup taps that each fail to start, in WebKit's words for a failed import and as a crash, are three failed starts in one run of annai and leave the plugin on: a start is never counted (plugin-fails-fix1, item 1)", async () => {
  const s = await storage({ fails: { 'tap-webkit': new TypeError('Importing a module script failed.') } });
  await s.installer.install(inline('tap-webkit', 'export function activate() {}'), { source: 'official' });
  await s.installer.install(inline('tap-crash', 'export function activate() { return undefined.x; }'));
  const host = s.host();
  assert.deepEqual((await host.startInstalled()).map((f) => f.id).sort(), ['tap-crash', 'tap-webkit']);
  for (let tap = 0; tap < 2; tap++) for (const id of ['tap-webkit', 'tap-crash']) await assert.rejects(host.start(id), /Starting failed|starting failed/i);
  assert.deepEqual(['tap-webkit', 'tap-crash'].map((id) => host.registry.isDisabled(id)), [false, false]);
  assert.deepEqual(Object.values(await s.installer.installed()).map((r) => r.enabled), [true, true]);
});

test('a module whose load ends after the start limit runs no activate: the start failed at the limit, and the late module sets up nothing (plugin-fails-fix1, item 2)', async () => {
  const s = await storage({ slow: { 'a-slow': 150 }, startTimeout: 50 });
  await s.installer.install(inline('a-slow', "export function activate(annai) { globalThis.__slowRan = (globalThis.__slowRan ?? 0) + 1; annai.tools.register({ name: 'late-tool', description: 'x', input: { type: 'object' }, run() {} }); }"));
  const host = s.host();
  try {
    const got = await host.startInstalled();
    assert.deepEqual(got.map((f) => f.id), ['a-slow']);
    await s.loaded['a-slow']; // the late load has ended; its chain runs in the ticks that follow
    await tick();
    assert.deepEqual([globalThis.__slowRan ?? 0, host.registry.list('tool').length, host.active.has('a-slow')], [0, 0, false], 'activate never ran');
  } finally {
    delete (/** @type {any} */ (globalThis)).__slowRan;
  }
});

test('an activate() that began before the start limit and throws after it has what it set up taken down (plugin-fails-fix2, item 3)', async () => {
  // 50 ms: activate() is entered 0.03 to 1.1 ms after the start on the test host (measured 2026-11-26), so the limit leaves about 45 times that.
  const s = await storage({ startTimeout: 50 });
  await s.installer.install(inline('a-late', "export async function activate(annai) { globalThis.__began = true; await globalThis.__gate; annai.tools.register({ name: 'late-tool', description: 'x', input: { type: 'object' }, run() {} }); throw new Error('The tide table is gone.'); }"));
  let open = () => {};
  /** @type {any} */ (globalThis).__gate = new Promise((r) => { open = () => r(undefined); });
  const host = s.host();
  try {
    assert.deepEqual((await host.startInstalled()).map((f) => f.id), ['a-late'], 'given up at the limit');
    assert.equal(/** @type {any} */ (globalThis).__began, true, 'activate() began before the limit: this is a late activate, not a late load');
    assert.equal(host.registry.list('tool').length, 0);
    open(); // the activate() goes on: registers a tool, then throws
    await tick();
    assert.deepEqual([host.registry.list('tool').length, host.active.has('a-late')], [0, false], 'what it set up after the limit is taken down');
  } finally {
    delete (/** @type {any} */ (globalThis)).__gate;
    delete (/** @type {any} */ (globalThis)).__began;
  }
});

/** Ticks until f() holds or ms have passed. @param {() => boolean} f @param {number} ms */
const until = async (f, ms) => {
  for (const end = Date.now() + ms; !f() && Date.now() < end;) await tick();
};

test("a start while an earlier activate() runs past the limit waits for it, then starts with its own registrations: the late one's end removes none of them (plugin-life-next, item 2)", async () => {
  // 300 ms: the test gives the second start 50 ms in which, before this branch, it ran its own activate() beside the late one at once; here it waits.
  // Then the late one is let go, all inside the second start's limit.
  const s = await storage({ startTimeout: 300 });
  await s.installer.install(inline('a-twice', `export async function activate(annai) {
    const n = globalThis.__twice = (globalThis.__twice ?? 0) + 1;
    if (n === 1) await globalThis.__late;
    annai.tools.register({ name: 'tool-' + n, description: 'x', input: { type: 'object' }, run() {} });
    if (n === 2) await globalThis.__second;
  }`));
  const g = /** @type {any} */ (globalThis);
  let late = () => {};
  let second = () => {};
  g.__late = new Promise((r) => { late = () => r(undefined); });
  g.__second = new Promise((r) => { second = () => r(undefined); });
  const host = s.host();
  try {
    await assert.rejects(host.start('a-twice'), (e) => /didn't finish starting within 0\.3 seconds/.test(String(/** @type {any} */ (e).cause?.message)), 'the first start fails at its limit');
    const again = host.start('a-twice'); // turned on again while the first activate() still runs
    await until(() => g.__twice === 2, 50);
    assert.equal(g.__twice, 1, 'the second start waits for the late activate() to end: none runs beside it (plugin-life-fix4)');
    late(); // the first activate() goes on: its tool-1 reaches no registry (its start is over), and it returns
    await tick();
    second();
    await again;
    assert.deepEqual([host.registry.list('tool').map((t) => t.name), host.active.has('a-twice')], [['tool-2'], true], 'on, with the second start\'s tool');
  } finally {
    for (const k of ['__twice', '__late', '__second']) delete g[k];
  }
});

test('an activate() that never ends: each later start fails at its own limit, in the time limit\'s words, and runs no second activate() beside it (plugin-life-next, item 2)', async () => {
  const s = await storage({ startTimeout: 50 });
  await s.installer.install(inline('a-hung', 'export function activate() { globalThis.__hung = (globalThis.__hung ?? 0) + 1; return new Promise(() => {}); }'));
  const host = s.host();
  try {
    for (let i = 0; i < 3; i++) {
      const got = await within(host.start('a-hung').then(() => 'started', (e) => String(e?.cause?.message)), 2_000);
      assert.match(String(got), /didn't finish starting within 0\.1 seconds/, `start ${i + 1}`);
    }
    assert.deepEqual([/** @type {any} */ (globalThis).__hung, host.active.has('a-hung')], [1, false], 'one activate() only');
  } finally {
    delete (/** @type {any} */ (globalThis)).__hung;
  }
});

/** A promise a plugin's code awaits as globalThis[name], let go by the function returned. @param {string} name */
const gate = (name) => {
  let open = () => {};
  /** @type {any} */ (globalThis)[name] = new Promise((r) => { open = () => r(undefined); });
  return open;
};

test("a start that waits for an earlier activate() run past the limit, stopped while it waits: it runs no activate() of its own once that one ends, and the plugin isn't running (plugin-life-fix4, item 4)", async () => {
  // 300 ms, as above: the second start's own limit leaves room for its wait, the stop and the late one's end.
  const s = await storage({ startTimeout: 300 });
  await s.installer.install(inline('a-wait', `export async function activate(annai) {
    globalThis.__waitRan = (globalThis.__waitRan ?? 0) + 1;
    await globalThis.__waitLate;
    annai.tools.register({ name: 'wait-tool', description: 'x', input: { type: 'object' }, run() {} });
    return () => { globalThis.__waitCleaned = (globalThis.__waitCleaned ?? 0) + 1; };
  }`));
  const late = gate('__waitLate');
  const g = /** @type {any} */ (globalThis);
  const host = s.host();
  // Each start's activate() step, as #start asks it of the registry: the second one's means it is waiting for the late one.
  const registry = /** @type {any} */ (host.registry);
  const guard = registry.guard.bind(registry);
  let steps = 0;
  registry.guard = (/** @type {string} */ id, /** @type {string} */ what, /** @type {any} */ fn) => {
    if (what === 'starting') steps++;
    return guard(id, what, fn);
  };
  try {
    await assert.rejects(host.start('a-wait'), (e) => /didn't finish starting within 0\.3 seconds/.test(String(/** @type {any} */ (e).cause?.message)), 'the first start fails at its limit');
    const again = host.start('a-wait').then(() => 'ended', (e) => String(/** @type {any} */ (e)?.cause?.message ?? e)); // turned on again while the first activate() still runs
    await until(() => steps === 2, 1_000);
    await host.stop('a-wait'); // turned off while it waits
    late(); // the first activate() ends, and its cleanup is called
    assert.equal(await within(again, 1_000), 'ended');
    assert.deepEqual([steps, g.__waitRan, g.__waitCleaned, host.active.has('a-wait'), host.registry.list('tool').length], [2, 1, 1, false, 0]);
  } finally {
    late();
    for (const k of ['__waitLate', '__waitRan', '__waitCleaned']) delete g[k];
  }
});

// The fence of a start that is over (plugin-life-fix1, item 1): once given up at its limit, or its plugin stopped, what its annai registers reaches no
// registry. Before, a late activate()'s tool was offered while the card said it didn't start. Its writes are fenced only by a removal (the design check
// of 2026-12-08: plugin-life-fix3).
test('an activate() given up at the start limit registers a tool after it: the tool is never offered (plugin-life-fix1, item 1)', async () => {
  const s = await storage({ startTimeout: 50 });
  await s.installer.install(inline('a-after', `export async function activate(annai) {
    globalThis.__afterBegan = true;
    await globalThis.__late;
    annai.tools.register({ name: 'late-tool', description: 'x', input: { type: 'object' }, run() {} });
    await globalThis.__end;
  }`));
  const late = gate('__late');
  const end = gate('__end');
  const g = /** @type {any} */ (globalThis);
  const host = s.host();
  try {
    assert.deepEqual((await host.startInstalled()).map((f) => f.id), ['a-after'], "its card says it didn't start");
    assert.equal(g.__afterBegan, true, 'activate() began before the limit: this is a late activate, not a late load');
    late(); // it goes on: registers its tool, and runs on
    await tick();
    assert.deepEqual([host.registry.list('tool').map((t) => t.name), host.active.has('a-after')], [[], false]);
  } finally {
    end();
    for (const k of ['__late', '__end', '__afterBegan']) delete g[k];
  }
});

// A long text kept by events.append is content named in the entry's refs: Remove forgets the entries and their content once, so one appended after it stayed
// (plugin-life-fix2, item 3). A removal fences the plugin's own stored writes, its cleanup's too; what it writes into the traveller's log stays, as what it
// wrote into a trip does (docs/plugins.md, "Removing"), and a tool it registers after is never offered (on main it was: plugin-life-fix3, test 5).
test("Remove during an activate() given up at the start limit, and during a running tool call: what either writes after it, and what the cleanup writes as Remove stops it, leave no settings file, no secret and no kept log text, and a tool either registers after it is never offered; what either appends to the traveller's own log lands, its entry returned (plugin-life-fix1, item 1; plugin-life-fix2, item 3; plugin-life-fix3, test 5)", async () => {
  const s = await storage({ startTimeout: 50 });
  const long = 'tide '.repeat(600);
  const sys = `annai.settings.set({ left: true }), annai.secrets.set('k', 'K-SECRET'), annai.events.append('sys', 'rm.note', {}, { texts: [['table', '${long}']] })`;
  const writes = `await Promise.all([${sys}]); annai.tools.register({ name: 'ghost-' + annai.id, description: 'x', input: { type: 'object' }, run() {} });
    (globalThis.__rmTrip ??= []).push(await annai.events.append('me', 'rm.trip', {}));`;
  await s.installer.install(inline('a-late-rm', `export async function activate(annai) { globalThis.__lateRmBegan = true; await globalThis.__lateRm; ${writes} globalThis.__lateRmDone = true; }`));
  await s.installer.install(inline('a-tool-rm', `export function activate(annai) {
    annai.tools.register({ name: 'slow-tool', description: 'x', input: { type: 'object' }, async run() { await globalThis.__toolRm; ${writes} return 'done'; } });
    return () => { globalThis.__rmCleanup = Promise.all([${sys}]); };
  }`));
  const late = gate('__lateRm');
  const tool = gate('__toolRm');
  const g = /** @type {any} */ (globalThis);
  const host = s.host();
  try {
    assert.deepEqual((await host.startInstalled()).map((f) => f.id), ['a-late-rm']);
    assert.equal(g.__lateRmBegan, true, 'activate() began before the limit');
    const call = host.registry.list('tool').find((t) => t.name === 'slow-tool').run({}, {});
    for (const id of ['a-late-rm', 'a-tool-rm']) await host.uninstall(id);
    late();
    tool();
    await call;
    await until(() => g.__lateRmDone === true, 1_000);
    assert.equal(g.__lateRmDone, true, 'the late activate() reached its writes');
    assert.notEqual(g.__rmCleanup, undefined, 'Remove called the cleanup');
    await g.__rmCleanup;
    assert.deepEqual(host.registry.list('tool').map((t) => t.name), [], 'no tool offered');
    const trip = await s.ws.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(ME, { types: ['rm.trip'] }));
    assert.deepEqual([g.__rmTrip.map((/** @type {any} */ e) => e?.type), trip.map((/** @type {any} */ e) => e.actor).sort()], [['rm.trip', 'rm.trip'], ['plugin:a-late-rm', 'plugin:a-tool-rm']], 'the traveller\'s log keeps theirs');
    for (const id of ['a-late-rm', 'a-tool-rm']) {
      const secret = await s.ws.store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.getSecret(`plugin:${id}:k`));
      assert.deepEqual([await s.ws.readJSON(SYS_SETTINGS, `/plugin-settings/${id}.json`), secret ?? null], [undefined, null], id);
    }
    const notes = await s.ws.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(SYS, { types: ['rm.note'] }));
    const kept = await s.ws.store.tx(['blobs'], 'readonly', async (/** @type {any} */ t) => t.hasBlob(await sha256Hex(utf8(long))));
    assert.deepEqual([notes.length, kept], [0, false], 'no entry, and its text not kept');
  } finally {
    late();
    tool();
    for (const k of ['__lateRm', '__toolRm', '__lateRmDone', '__lateRmBegan', '__rmCleanup', '__rmTrip']) delete g[k];
  }
});

// Its cleanup's writes land, as any cleanup's at Turn off (on main the cleanup was never called; fix round 2 dropped them: plugin-life-fix3, test 2).
test("the traveller turning a plugin off while its activate() still runs, in time: the start ends stopped: its cleanup called, its setting and system log entry kept, nothing of it offered, its record off with the tools it had (plugin-life-fix1, item 2; plugin-life-fix3, test 2)", async () => {
  const s = await storage();
  await s.installer.install(inline('a-off', `export async function activate(annai) {
    annai.tools.register({ name: 'early', description: 'x', input: { type: 'object' }, run() {} });
    await globalThis.__mid;
    annai.tools.register({ name: 'after', description: 'x', input: { type: 'object' }, run() {} });
    return () => {
      const n = globalThis.__cleaned = (globalThis.__cleaned ?? 0) + 1;
      (globalThis.__offWrites ??= []).push(Promise.all([annai.settings.set({ ['stop' + n]: true }), annai.events.append('sys', 'off.note', { n })]));
    };
  }`));
  const g = /** @type {any} */ (globalThis);
  const host = s.host();
  try {
    await host.start('a-off'); // nothing to wait for: its record keeps its two tools
    await host.setEnabled('a-off', false);
    const mid = gate('__mid');
    const on = host.setEnabled('a-off', true); // Turn on: its activate() is under way, waiting
    await until(() => host.registry.list('tool').length === 1, 1_000);
    await host.setEnabled('a-off', false); // Turn off before it ends
    mid();
    await on;
    const { enabled, tools } = (await host.installed())['a-off'];
    assert.deepEqual([host.active.has('a-off'), host.registry.list('tool').map((t) => t.name), g.__cleaned, enabled, tools], [false, [], 2, false, ['after', 'early']]);
    const [, [, entry]] = await Promise.all(g.__offWrites);
    const notes = await s.ws.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(SYS, { types: ['off.note'] }));
    assert.deepEqual([await s.ws.readJSON(SYS_SETTINGS, '/plugin-settings/a-off.json'), notes.map((/** @type {any} */ e) => e.data.n), entry?.data], [{ stop1: true, stop2: true }, [1, 2], { n: 2 }]);
  } finally {
    for (const k of ['__mid', '__cleaned', '__offWrites']) delete g[k];
  }
});

/** Ticks until a Turn on's record write has landed and its start is asked. @param {PluginHost} host @param {string} id */
const turnedOn = async (host, id) => {
  for (const end = Date.now() + 1_000; !(await host.installed())[id].enabled && Date.now() < end;) await tick();
  await tick(); // its start is asked in the microtasks after its record's write
};

// The traveller's taps on the plugin's page while one activate() runs (plugin-life-fix2, item 1): in fix round 1, a Turn on after a Turn off joined the start
// the Turn off had stopped, so it ended not running while its record said On (on main it ran without the tools it had registered before the Turn off). Now
// it starts again once the stopped start has ended; a Turn off after it stops that one too.
for (const taps of [3, 4]) {
  test(`the traveller turning a plugin on, off, on${taps === 4 ? ', off' : ''} while its first activate() still runs: it ends ${taps === 4 ? 'off, not running' : 'running with all its tools, its record On'} (plugin-life-fix2, item 1)`, async () => {
    const s = await storage();
    await s.installer.install(inline('a-taps', `export async function activate(annai) {
      globalThis.__tapsRan = (globalThis.__tapsRan ?? 0) + 1;
      annai.tools.register({ name: 'early', description: 'x', input: { type: 'object' }, run() {} });
      await globalThis.__tapsMid;
      annai.tools.register({ name: 'after', description: 'x', input: { type: 'object' }, run() {} });
      return () => { globalThis.__tapsCleaned = (globalThis.__tapsCleaned ?? 0) + 1; };
    }`));
    const g = /** @type {any} */ (globalThis);
    const host = s.host();
    const mid = gate('__tapsMid');
    try {
      const first = host.setEnabled('a-taps', true);
      await until(() => host.registry.list('tool').length === 1, 1_000);
      await host.setEnabled('a-taps', false);
      const again = host.setEnabled('a-taps', true);
      await turnedOn(host, 'a-taps'); // the first activate() still waiting
      if (taps === 4) await host.setEnabled('a-taps', false);
      mid();
      await Promise.all([first, again]);
      const { enabled } = (await host.installed())['a-taps'];
      const tools = host.registry.list('tool').map((t) => t.name).sort();
      if (taps === 3) assert.deepEqual([host.active.has('a-taps'), tools, enabled, g.__tapsRan, g.__tapsCleaned], [true, ['after', 'early'], true, 2, 1]);
      else assert.deepEqual([host.active.has('a-taps'), tools, enabled, g.__tapsRan, g.__tapsCleaned], [false, [], false, 1, 1]);
    } finally {
      mid();
      for (const k of ['__tapsMid', '__tapsRan', '__tapsCleaned']) delete g[k];
    }
  });
}

test('a stop right after a start is asked, before the start has read its record: it stays stopped, its activate() never run (plugin-life-fix2, item 1)', async () => {
  const s = await storage();
  await s.installer.install(inline('a-quick', "export function activate(annai) { globalThis.__quickRan = true; annai.tools.register({ name: 'quick', description: 'x', input: { type: 'object' }, run() {} }); }"));
  const g = /** @type {any} */ (globalThis);
  const host = s.host();
  try {
    const started = host.start('a-quick');
    await host.stop('a-quick');
    await started;
    assert.deepEqual([host.active.has('a-quick'), host.registry.list('tool').length, g.__quickRan ?? false], [false, 0, false]);
  } finally {
    delete g.__quickRan;
  }
});

/** A promise, and the function that lets it go. */
const held = () => {
  let open = () => {};
  const p = new Promise((r) => { open = () => r(undefined); });
  return { p, open };
};

/**
 * A plugin for the start-order tests below, its counts in globalThis[k]: its n-th activate() counts in ran, registers early-n (a tool that crashes), waits
 * for gates[n] when there is one, throws when throws holds n, else registers after-n and returns a cleanup that counts in cleaned and saves the setting
 * cleanN (its promise in saves).
 * @param {string} id @param {string} k
 */
const ordered = (id, k) => inline(id, `export async function activate(annai) {
  const g = globalThis.${k};
  const n = ++g.ran;
  annai.tools.register({ name: 'early-' + n, description: 'x', input: { type: 'object' }, run() { return undefined.x; } });
  await g.gates[n];
  if (g.throws.includes(n)) throw new Error('The tide table is gone.');
  annai.tools.register({ name: 'after-' + n, description: 'x', input: { type: 'object' }, run() {} });
  return () => { g.cleaned.push(n); g.saves.push(annai.settings.set({ ['clean' + n]: true })); };
}`);

/** The counts an ordered() plugin keeps. @param {string} k @param {Record<number, Promise<unknown>>} gates @param {number[]} [throws] */
const counts = (k, gates, throws = []) => {
  const c = { ran: 0, gates, throws, cleaned: /** @type {number[]} */ ([]), saves: /** @type {Promise<unknown>[]} */ ([]) };
  /** @type {any} */ (globalThis)[k] = c;
  return c;
};

// The start lifecycle's own rules, each needed by a tap order (plugin-life-next's second re-review: opus T1 and T2, haiku-test F1 to F4; plugin-life-fix3,
// tests 6 to 9). start() and stop() are what Turn on and Turn off call after their record's write.
test("start() on a plugin that is running, with nothing starting (official.js and requires.js ask it for a plugin that may run): no second activate(), its tools once (plugin-life-fix3, test 6)", async () => {
  const s = await storage();
  await s.installer.install(ordered('a-once', '__lcOnce'));
  const c = counts('__lcOnce', {});
  const host = s.host();
  try {
    await host.start('a-once');
    await host.start('a-once');
    assert.deepEqual([c.ran, host.registry.list('tool').map((t) => t.name).sort(), host.active.has('a-once')], [1, ['after-1', 'early-1'], true]);
  } finally {
    delete (/** @type {any} */ (globalThis)).__lcOnce;
  }
});

test('start, stop and start while the first activate() runs, then start while the second runs: the last joins the second, two activate()s in all, never one beside another (plugin-life-fix3, test 7)', async () => {
  const s = await storage();
  await s.installer.install(ordered('a-join', '__lcJoin'));
  const [one, two] = [held(), held()];
  const c = counts('__lcJoin', { 1: one.p, 2: two.p });
  const host = s.host();
  try {
    const first = host.start('a-join');
    await until(() => c.ran === 1, 1_000);
    await host.stop('a-join');
    const again = host.start('a-join'); // after the stopped start
    // 50 ms: a start that didn't wait would have run its activate() by then: one reaches it in about 2 ms with a first import and under 1 ms after
    // (the slowest 6 ms in 600 starts at a load of 38 on 32 cores; plugin-life-fix5). Slower still, the check below passes unproven; it never fails for it.
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(c.ran, 1, 'the second start waits while the first activate() still runs: none beside it (plugin-life-fix4)');
    one.open();
    await until(() => c.ran === 2, 1_000);
    assert.equal(c.ran, 2, 'it ran once the first ended');
    const last = host.start('a-join'); // while the second activate() waits
    two.open();
    await Promise.all([first, again, last]);
    assert.deepEqual([c.ran, host.active.has('a-join'), host.registry.list('tool').map((t) => t.name).sort(), c.cleaned], [2, true, ['after-2', 'early-2'], [1]]);
  } finally {
    one.open();
    two.open();
    delete (/** @type {any} */ (globalThis)).__lcJoin;
  }
});

test('start, then stop while its activate() runs, then start: the first activate() throws after the stop, and the second start runs anyway and ends running (plugin-life-fix3, test 8)', async () => {
  const s = await storage();
  await s.installer.install(ordered('a-throw', '__lcThrow'));
  const one = held();
  const c = counts('__lcThrow', { 1: one.p }, [1]);
  const host = s.host();
  try {
    const first = host.start('a-throw').then(() => 'started', (e) => String(e?.cause?.message ?? e));
    await until(() => c.ran === 1, 1_000);
    await host.stop('a-throw');
    const again = host.start('a-throw').then(() => 'started', (e) => String(e?.cause?.message ?? e));
    one.open();
    assert.deepEqual([await first, await again], ['The tide table is gone.', 'started']);
    assert.deepEqual([c.ran, host.active.has('a-throw'), host.registry.list('tool').map((t) => t.name).sort()], [2, true, ['after-2', 'early-2']]);
  } finally {
    one.open();
    delete (/** @type {any} */ (globalThis)).__lcThrow;
  }
});

test('start, stop, start, stop, start over one activate(): the stopped second start loads nothing, so the module is imported twice, for the first start and the last (plugin-life-fix3, test 9)', async () => {
  const s = await storage();
  await s.installer.install(ordered('a-loads', '__lcLoads'));
  const one = held();
  const c = counts('__lcLoads', { 1: one.p });
  const host = s.host();
  try {
    const first = host.start('a-loads');
    await until(() => c.ran === 1, 1_000);
    await host.stop('a-loads');
    const second = host.start('a-loads');
    await host.stop('a-loads');
    const third = host.start('a-loads');
    one.open();
    await Promise.all([first, second, third]);
    assert.deepEqual([s.imports['a-loads'], c.ran, host.active.has('a-loads'), host.registry.list('tool').map((t) => t.name).sort(), c.cleaned], [2, 2, true, ['after-2', 'early-2'], [1]]);
  } finally {
    one.open();
    delete (/** @type {any} */ (globalThis)).__lcLoads;
  }
});

// Three orders the second re-review probed (plugin-life-fix3, test 10): each ends with the record and the running state agreeing, each cleanup called once,
// and every cleanup's setting saved unless the plugin is removed (the start's run fences only what it registers; a removal fences its writes).
test("a plugin switched off for three crashes of its tool while its activate() still runs, then turned on: it ends running with the second start's tools, the first cleanup called once (plugin-life-fix3, test 10)", async () => {
  const s = await storage();
  await s.installer.install(ordered('a-crash', '__lcCrash'));
  const one = held();
  const c = counts('__lcCrash', { 1: one.p });
  const host = s.host();
  try {
    const first = host.setEnabled('a-crash', true);
    await until(() => c.ran === 1 && host.registry.list('tool').length === 1, 1_000);
    const [early] = host.registry.list('tool');
    for (let i = 0; i < 3; i++) await assert.rejects(early.run({}, {}), PluginError);
    await tick();
    assert.equal(host.registry.isDisabled('a-crash'), true, 'switched off, so stopped');
    const again = host.setEnabled('a-crash', true);
    await until(() => !host.registry.isDisabled('a-crash'), 1_000); // its start is asked right after the switch is cleared, the first activate() still waiting
    one.open();
    await Promise.all([first, again]);
    await Promise.all(c.saves);
    const { enabled } = (await host.installed())['a-crash'];
    assert.deepEqual([host.active.has('a-crash'), host.registry.list('tool').map((t) => t.name).sort(), c.cleaned, enabled, await s.ws.readJSON(SYS_SETTINGS, '/plugin-settings/a-crash.json')],
      [true, ['after-2', 'early-2'], [1], true, { clean1: true }]);
  } finally {
    one.open();
    delete (/** @type {any} */ (globalThis)).__lcCrash;
  }
});

test("the traveller turning a plugin on, off and on while its first activate() runs, then the same files installed again (an update's install, then its start): it ends running with the newest start's tools, its record On, both cleanups called and their settings saved (plugin-life-fix3, test 10)", async () => {
  const s = await storage();
  const files = ordered('a-update', '__lcUpdate');
  await s.installer.install(files);
  const one = held();
  const c = counts('__lcUpdate', { 1: one.p });
  const host = s.host();
  try {
    const first = host.setEnabled('a-update', true);
    await until(() => c.ran === 1, 1_000);
    await host.setEnabled('a-update', false);
    const again = host.setEnabled('a-update', true);
    await turnedOn(host, 'a-update');
    const update = host.install(files).then(() => host.start('a-update'));
    one.open();
    await Promise.all([first, again, update]);
    await Promise.all(c.saves);
    const { enabled } = (await host.installed())['a-update'];
    assert.deepEqual([host.active.has('a-update'), host.registry.list('tool').map((t) => t.name).sort(), c.cleaned, enabled, await s.ws.readJSON(SYS_SETTINGS, '/plugin-settings/a-update.json')],
      [true, ['after-3', 'early-3'], [1, 2], true, { clean1: true, clean2: true }]);
  } finally {
    one.open();
    delete (/** @type {any} */ (globalThis)).__lcUpdate;
  }
});

test("the traveller turning a plugin on, off and on while its first activate() runs, then removing it: nothing of it is left, the cleanup called once, and the last Turn on says it is being removed (plugin-life-fix3, test 10)", async () => {
  const s = await storage();
  await s.installer.install(ordered('a-gone', '__lcGone'));
  const one = held();
  const c = counts('__lcGone', { 1: one.p });
  const host = s.host();
  try {
    const first = host.setEnabled('a-gone', true);
    await until(() => c.ran === 1, 1_000);
    await host.setEnabled('a-gone', false);
    const again = host.setEnabled('a-gone', true).then(() => 'started', (e) => String(e?.shown ?? e));
    await turnedOn(host, 'a-gone');
    const removed = host.uninstall('a-gone');
    one.open();
    await Promise.all([first, removed]);
    assert.deepEqual(await Promise.all(c.saves), [undefined], "the cleanup's save during the removal writes nothing (plugin-life-fix4)");
    assert.deepEqual([await again, host.active.has('a-gone'), host.registry.list('tool').length, c.ran, c.cleaned, (await host.installed())['a-gone'], await s.ws.readJSON(SYS_SETTINGS, '/plugin-settings/a-gone.json')],
      ['It is being removed.', false, 0, 1, [1], undefined, undefined]);
  } finally {
    one.open();
    delete (/** @type {any} */ (globalThis)).__lcGone;
  }
});

// A cleanup's calls as Turn off calls it land, as on main, at once or after an await: a plugin saves its state, forgets a key or logs as it stops (plugin-life-fix2,
// item 2: fix round 1 marked the start over before the cleanup ran; plugin-life-fix3, test 1: fix round 2 still dropped what came after an await, and the entry).
test("the cleanup a plugin returned, called at Turn off: the setting it saves and the secret it forgets at once, a setting it writes after an await and a system log entry it appends all land, the entry returned (plugin-life-fix2, item 2; plugin-life-fix3, test 1)", async () => {
  const s = await storage();
  await s.installer.install(inline('a-save', `export async function activate(annai) {
    await annai.secrets.set('token', 'T-123');
    return () => {
      globalThis.__saved = Promise.all([annai.settings.set({ savedAtStop: true }), annai.secrets.set('token', null), annai.events.append('sys', 'save.note', { at: 'stop' })]);
      globalThis.__later = (async () => { await null; await annai.settings.set({ later: true }); })();
    };
  }`));
  const g = /** @type {any} */ (globalThis);
  const host = s.host();
  try {
    await host.start('a-save');
    await host.setEnabled('a-save', false);
    const [[, , entry]] = await Promise.all([g.__saved, g.__later]);
    const token = await s.ws.store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.getSecret('plugin:a-save:token'));
    const notes = await s.ws.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(SYS, { types: ['save.note'] }));
    assert.deepEqual([await s.ws.readJSON(SYS_SETTINGS, '/plugin-settings/a-save.json'), token ?? null, entry?.data, notes.length], [{ savedAtStop: true, later: true }, null, { at: 'stop' }, 1]);
  } finally {
    for (const k of ['__saved', '__later']) delete g[k];
  }
});

// A start given up at its limit has the cleanup its late activate() returns called (#late): its writes land, as on main (fix round 2 dropped them:
// plugin-life-fix3, test 3).
test("an activate() given up at the start limit that returns its cleanup after it: the cleanup is called, and the setting, the secret and the system log entry it writes land; the plugin isn't running (plugin-life-fix3, test 3)", async () => {
  const s = await storage({ startTimeout: 50 });
  await s.installer.install(inline('a-late-clean', `export async function activate(annai) {
    globalThis.__lateCleanBegan = true;
    await globalThis.__lateClean;
    return () => { globalThis.__lateCleanWrites = Promise.all([annai.settings.set({ cleaned: true }), annai.secrets.set('k', 'K-1'), annai.events.append('sys', 'clean.note', {})]); };
  }`));
  const late = gate('__lateClean');
  const g = /** @type {any} */ (globalThis);
  const host = s.host();
  try {
    assert.deepEqual((await host.startInstalled()).map((f) => f.id), ['a-late-clean'], "its card says it didn't start");
    assert.equal(g.__lateCleanBegan, true, 'activate() began before the limit: this is a late activate, not a late load');
    late();
    await until(() => g.__lateCleanWrites !== undefined, 1_000);
    const [, , entry] = await g.__lateCleanWrites;
    const secret = await s.ws.store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.getSecret('plugin:a-late-clean:k'));
    assert.deepEqual([await s.ws.readJSON(SYS_SETTINGS, '/plugin-settings/a-late-clean.json'), secret, entry?.type, host.active.has('a-late-clean')], [{ cleaned: true }, 'K-1', 'clean.note', false]);
  } finally {
    late();
    for (const k of ['__lateClean', '__lateCleanBegan', '__lateCleanWrites']) delete g[k];
  }
});

// A tool call still running as its plugin is turned off finishes its work, as on main: what it saves lands and its log entry is returned (fix round 2 said
// "saved" with nothing stored: plugin-life-fix3, test 4).
test("a tool call still running when the traveller turns its plugin off: the setting it saves lands, and events.append returns its entry (plugin-life-fix3, test 4)", async () => {
  const s = await storage();
  await s.installer.install(inline('a-busy', `export function activate(annai) {
    annai.tools.register({ name: 'busy-tool', description: 'x', input: { type: 'object' }, async run() {
      await globalThis.__busy;
      await annai.settings.set({ fromTool: true });
      globalThis.__busyEntry = await annai.events.append('sys', 'busy.note', { done: true });
      return 'saved';
    } });
  }`));
  const busy = gate('__busy');
  const g = /** @type {any} */ (globalThis);
  const host = s.host();
  try {
    await host.start('a-busy');
    const call = host.registry.list('tool').find((t) => t.name === 'busy-tool').run({}, {});
    await host.setEnabled('a-busy', false);
    busy();
    await call;
    assert.deepEqual([await s.ws.readJSON(SYS_SETTINGS, '/plugin-settings/a-busy.json'), g.__busyEntry?.data, host.active.has('a-busy')], [{ fromTool: true }, { done: true }, false]);
  } finally {
    busy();
    for (const k of ['__busy', '__busyEntry']) delete g[k];
  }
});

// The fence of a start that failed (plugin-life-fix2, item 6 T5): before, a timer an activate() set before it threw registered its tool after the card.
test('an activate() that sets a timer to register a tool, then throws: the start failed, and the tool its timer registers after is never offered (plugin-life-fix2, item 6)', async () => {
  const s = await storage();
  await s.installer.install(inline('a-throws', `export function activate(annai) {
    setTimeout(() => { annai.tools.register({ name: 'timer-tool', description: 'x', input: { type: 'object' }, run() {} }); globalThis.__timerRan = true; }, 30);
    throw new Error('The tide table is gone.');
  }`));
  const g = /** @type {any} */ (globalThis);
  const host = s.host();
  try {
    assert.deepEqual((await host.startInstalled()).map((f) => f.id), ['a-throws']);
    await until(() => g.__timerRan === true, 1_000);
    assert.deepEqual([g.__timerRan, host.registry.list('tool').length, host.active.has('a-throws')], [true, 0, false]);
  } finally {
    delete g.__timerRan;
  }
});

// Before, install() stopped the plugin first and refused after: the official one stayed on in its record, not running, its tool gone (plugin-life-fix2, item 5).
test("an install refused for its id (a package from elsewhere with the id of annai's own plugin, or annai's own package over one from elsewhere) leaves the plugin running with that id as it was, its record's source and version too, its tool offered (plugin-life-fix2, item 5)", async () => {
  const s = await storage();
  const tool = (/** @type {string} */ name) => `export function activate(annai) { annai.tools.register({ name: '${name}', description: 'x', input: { type: 'object' }, run() {} }); }`;
  /** The same plugin's version 2.0.0. @param {string} id @param {string} code */
  const newer = (id, code) => new Map([...inline(id, code), ['annai-plugin.json', utf8(JSON.stringify({ id, name: id, version: '2.0.0', api: 1, entry: 'index.js' }))]]);
  await s.installer.install(inline('a-own', tool('own-tool')), { source: 'official' });
  await s.installer.install(inline('a-theirs', tool('their-tool')), { source: 'file' });
  const host = s.host();
  assert.deepEqual(await host.startInstalled(), []);
  await assert.rejects(host.install(newer('a-own', tool('own-tool')), { source: 'file' }), /annai's own plugin uses this name, so a package from elsewhere can't have it/);
  await assert.rejects(host.install(newer('a-theirs', tool('their-tool')), { source: 'official' }), /came from elsewhere, so annai won't use it/);
  assert.deepEqual([['a-own', 'a-theirs'].map((id) => host.active.has(id)), host.registry.list('tool').map((t) => t.name).sort()], [[true, true], ['own-tool', 'their-tool']]);
  const kept = await host.installed();
  assert.deepEqual(['a-own', 'a-theirs'].map((id) => [kept[id].source, kept[id].version]), [['official', '1.0.0'], ['file', '1.0.0']], 'its record as it was (plugin-life-fix4)');
});

// On main install() stopped the plugin before its write and nothing started it again: "On, but it didn't start", its tool gone, until Turn off and on or
// the next launch (plugin-fail-next closes the Deferred entry "An update whose write fails leaves the plugin stopped"; lessons-full.md, 2026-12-09).
test("an update whose write the store refuses, at each of its writes that can fail it in turn, leaves the plugin as it was: running, its tool offered, its record and every file the old version's; the run that gets through writes the new version (plugin-fail-next)", async () => {
  const s = await storage();
  const tool = `export function activate(annai) { annai.tools.register({ name: 'tide', description: 'x', input: { type: 'object' }, run() {} }); }`;
  // Its code changes too, so an update that wrote any of its files shows in index.js as well as in the manifest.
  const v2 = new Map([...inline('a-upd', `${tool}\n// 2.0.0`), ['annai-plugin.json', utf8(JSON.stringify({ id: 'a-upd', name: 'a-upd', version: '2.0.0', api: 1, entry: 'index.js' }))]]);
  await s.installer.install(inline('a-upd', tool));
  const host = s.host();
  assert.deepEqual(await host.startInstalled(), []);
  /** The record, and each file's path with its text. */
  const stored = async () => ({ record: (await host.installed())['a-upd'], files: await Promise.all((await s.ws.list(SYS_PLUGINS, '/a-upd/')).map(async (f) => [f.path, await s.ws.readText(SYS_PLUGINS, f.path)])) });
  const was = await stored();
  assert.equal(was.record.version, '1.0.0');
  // Each write of the update refused in turn (a file's content, the file, the record, the address's secret…): as it was each time; the first run that gets through ends the loop, the update done.
  const refused = await refuseEach(s.ws, () => host.install(v2), async (n) => assert.deepEqual([host.active.has('a-upd'), host.registry.list('tool').map((t) => t.name), await stored()], [true, ['tide'], was], `refused at write ${n}`));
  assert.ok(refused >= 10, `${refused} refusals failed the update (13 when written)`);
  assert.deepEqual([(await host.installed())['a-upd'].version, await s.ws.readText(SYS_PLUGINS, '/a-upd/index.js'), host.needsRestart('a-upd')], ['2.0.0', `${tool}\n// 2.0.0`, true], 'its files differ from the ones that ran: it runs from the next start');
});

// On main the Remove marked it as being removed and stopped it first, then forgot its files and wrote its record, then the rest: refused at the record's write,
// its files were gone and it said "Can't start", Turn on and Reset "It is being removed."; refused at its secrets, it had no row and its secret stayed
// (plugin-fail-next closes the Deferred entry "A Remove that fails partway…"; lessons-full.md, 2026-12-09).
test("a Remove that fails, at its first write, at its secret's removal or at any other write of its one transaction in turn (a write the store refuses), leaves the plugin as it was: running, its record, files, setting, secret, install address with its key and system-log line, its tool's switch, its search provider's place and the choice naming it; its own writes land again, and the Remove that gets through leaves nothing (plugin-fail-next)", async () => {
  const s = await storage();
  const g = /** @type {any} */ (globalThis);
  const code = `export function activate(annai) {
    globalThis.__rmApi = annai;
    annai.tools.register({ name: 'rm-tool', description: 'x', input: { type: 'object' }, run() {} });
    annai.register('search', { id: 'rm-search', name: 'rm-search', search: async () => [] });
  }`;
  // Installed from an address, so its Remove also deletes the address's secret, in the same transaction.
  await s.installer.install(new Map([...inline('a-rm', code), ['annai-plugin.json', utf8(JSON.stringify({ id: 'a-rm', name: 'a-rm', version: '1.0.0', api: 1, entry: 'index.js', provides: { search: ['rm-search'] } }))]]), { source: 'url', url: ADDR_A });
  await updateAppSettings(s.ws, { tools: { 'rm-tool': false }, uses: { 'tool:rm-tool': 'a-rm' }, web: { search: ['rm-search', 'jina'], searchOff: ['rm-search'] } });
  const host = s.host();
  try {
    assert.deepEqual(await host.startInstalled(), []);
    await g.__rmApi.settings.set({ left: true });
    await g.__rmApi.secrets.set('k', 'K-1');
    await g.__rmApi.events.append(SYS, 'rm.note', {});
    /** What there is of it: running, its tool, its record, each file's path and hash, its setting, its secret, its log line, the app settings, its address's secret. */
    const left = async () => [host.active.has('a-rm'), host.registry.list('tool').map((t) => t.name), (await host.installed())['a-rm'], (await s.ws.list(SYS_PLUGINS, '/a-rm/')).map((f) => [f.path, f.hash]),
      await s.ws.readJSON(SYS_SETTINGS, '/plugin-settings/a-rm.json'), (await s.ws.store.tx(['secrets'], 'readonly', (t) => t.getSecret('plugin:a-rm:k'))) ?? null,
      (await s.ws.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['rm.note'] }))).length, await readAppSettings(s.ws), await addressKept(s.ws, 'a-rm')];
    const was = await left();
    assert.deepEqual([was[0], was[1], was[2]?.version, was[3].length, was[4], was[5], was[6], was[8]?.address], [true, ['rm-tool'], '1.0.0', 2, { left: true }, 'K-1', 1, ADDR_A]);
    for (const step of ['putBlob', 'deleteSecret']) {
      refuseOnce(s.ws, step);
      await assert.rejects(host.uninstall('a-rm'), StorageFullError);
      assert.deepEqual(await left(), was, step);
      // Its own writes land again, as the refusal was only the Remove's: the setting and the secret are changed, then put back for the next round.
      await g.__rmApi.settings.set({ left: step });
      await g.__rmApi.secrets.set('k', `K-${step}`);
      assert.deepEqual([await s.ws.readJSON(SYS_SETTINGS, '/plugin-settings/a-rm.json'), (await left())[5]], [{ left: step }, `K-${step}`], `${step}: its settings and secrets land again`);
      await g.__rmApi.settings.set({ left: true });
      await g.__rmApi.secrets.set('k', 'K-1');
      await host.setEnabled('a-rm', false);
      await host.setEnabled('a-rm', true);
      assert.equal(host.active.has('a-rm'), true, `${step}: turned off and on, it starts`);
      assert.equal((await g.__rmApi.events.append(SYS, 'rm.back', {}))?.type, 'rm.back', `${step}: no longer being removed`);
    }
    // Each write of the Remove refused in turn (its record, its files, its settings, its secrets, its log lines): as it was each time; the first run that gets through ends the loop, the Remove done.
    const again = await left();
    const refused = await refuseEach(s.ws, () => host.uninstall('a-rm'), async (n) => assert.deepEqual(await left(), again, `refused at write ${n}`));
    assert.ok(refused >= 20, `${refused} refusals failed the Remove (30 when written)`);
    assert.deepEqual(await left(), [false, [], undefined, [], undefined, null, 0, { ...was[7], tools: {}, uses: {}, web: { search: ['jina'], searchOff: [] } }, undefined]);
    assert.deepEqual(await s.ws.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['rm.back'] })), [], 'its later lines went too');
  } finally {
    delete g.__rmApi;
  }
});

// On main the Remove switched annai's switch-off back on and marked the plugin as being removed before the refused write: the one switched off after errors
// was no longer, and Turn on answered "It is being removed." (plugin-fail-next).
test("a Remove refused at its first write leaves a plugin that was off off and one annai switched off after errors switched off; Turn on then starts each (plugin-fail-next)", async () => {
  const s = await storage();
  const tool = (/** @type {string} */ name) => `export function activate(annai) { annai.tools.register({ name: '${name}', description: 'x', input: { type: 'object' }, run() { throw new TypeError('bug'); } }); }`;
  await s.installer.install(inline('a-off', tool('off-tool')));
  await s.installer.install(inline('a-bug', tool('bug-tool')));
  const host = s.host();
  assert.deepEqual(await host.startInstalled(), []);
  await host.setEnabled('a-off', false);
  const bug = /** @type {any} */ (host.registry.list('tool').find((t) => t.name === 'bug-tool'));
  for (let i = 0; i < 3; i++) await assert.rejects(bug.run({}, {}));
  assert.deepEqual([host.active.has('a-off'), host.active.has('a-bug'), host.registry.isDisabled('a-bug')], [false, false, true]);
  for (const id of ['a-off', 'a-bug']) {
    refuseOnce(s.ws, 'putBlob');
    await assert.rejects(host.uninstall(id), StorageFullError);
  }
  const rows = Object.fromEntries((await host.describe()).filter((r) => !r.builtin).map((r) => [r.id, [r.enabled, r.active, r.failing, r.problem]]));
  assert.deepEqual(rows, { 'a-off': [false, false, false, null], 'a-bug': [true, false, true, null] });
  await host.setEnabled('a-off', true);
  await host.setEnabled('a-bug', true);
  assert.deepEqual([host.active.has('a-off'), host.active.has('a-bug')], [true, true]);
});

// On main install() wrote the address's secret in a transaction of its own ahead of the package's: a file refused over a package from an address deleted the address
// with its key (every update check then fetched «key»), and one from another address left that address's (plugin-fail-next, fix round 1; haiku-src F1, opus F1).
test("an install whose write the store refuses, at each of its writes that can fail it in turn, leaves the address it came from as it was: a file over one from an address, another address over it, and a first install keeps none; the install that gets through keeps the address it came from, and a file's drops it (plugin-fail-next)", async () => {
  const first = await storage();
  const firstHost = first.host();
  const none = await refuseEach(first.ws, () => firstHost.install(addrPkg('1.0.0'), { source: 'url', url: ADDR_A }), async (n) => assert.deepEqual([await addressKept(first.ws), (await firstHost.installed())['a-addr']], [undefined, undefined], `a first install refused at write ${n} keeps no address`));
  assert.ok(none >= 10, `${none} refusals failed the first install (13 when written)`);
  assert.equal(await firstHost.address('a-addr'), ADDR_A, 'the first install that got through keeps it');
  for (const [from, name] of /** @type {[any, string][]} */ ([[{ source: 'file', file: 'a.zip' }, 'a file'], [{ source: 'url', url: ADDR_B }, 'another address']])) {
    const s = await storage();
    const host = s.host();
    await host.install(addrPkg('1.0.0'), { source: 'url', url: ADDR_A });
    assert.deepEqual(await host.startInstalled(), []);
    const was = [await host.address('a-addr'), (await host.installed())['a-addr'], await addressKept(s.ws)];
    assert.equal(was[0], ADDR_A);
    const refused = await refuseEach(s.ws, () => host.install(addrPkg('2.0.0'), from), async (n) => assert.deepEqual([await host.address('a-addr'), (await host.installed())['a-addr'], await addressKept(s.ws), host.active.has('a-addr')], [...was, true], `${name}, refused at write ${n}`));
    assert.ok(refused >= 8, `${name}: ${refused} refusals failed the install (9 when written)`);
    const now = (await host.installed())['a-addr'];
    if (from.source === 'file') assert.deepEqual([await host.address('a-addr'), await addressKept(s.ws), now.source, now.version, 'url' in now], [null, undefined, 'file', '2.0.0', false], 'a file over it keeps no address, and the record has none of the old keys');
    else assert.deepEqual([await host.address('a-addr'), (await addressKept(s.ws))?.address, now.version], [ADDR_B, ADDR_B, '2.0.0'], 'the other address replaces it');
  }
});

// Install fresh's reset deletes the package's address secret with the rest, so the install's own write of its address must come after the reset in the one transaction: if it
// came first, a fresh install from an address kept none (plugin-fail-next, round 3; haiku-testsa F4).
test("Install fresh from an address keeps that address: the reset deletes the old one, and the install's write of the new one comes after it (plugin-fail-next)", async () => {
  const s = await storage();
  const host = s.host();
  await host.install(addrPkg('1.0.0'), { source: 'url', url: ADDR_A });
  await host.install(addrPkg('2.0.0'), { source: 'url', url: ADDR_B, fresh: true });
  assert.deepEqual([await host.address('a-addr'), (await addressKept(s.ws))?.address, (await host.installed())['a-addr'].version], [ADDR_B, ADDR_B, '2.0.0']);
});

// The address's secret is written in the install's one transaction. A sweep with refuseEach stops refusing at the first write the install swallows (the forgetting of the old
// versions' history, after the commit), so it cannot tell that write from one made after the commit: this one refuses that write alone (plugin-fail-next, round 3; haiku-testsa F5).
test("an install whose write of the package's address secret is the one the store refuses fails whole: the plugin, its record, its files and its address as they were (plugin-fail-next)", async () => {
  const s = await storage();
  const host = s.host();
  await host.install(addrPkg('1.0.0'), { source: 'url', url: ADDR_A });
  assert.deepEqual(await host.startInstalled(), []);
  const now = async () => [await host.address('a-addr'), (await host.installed())['a-addr'], (await s.ws.list(SYS_PLUGINS, '/a-addr/')).map((f) => [f.path, f.hash]), host.active.has('a-addr')];
  const was = await now();
  assert.equal(was[0], ADDR_A);
  refuseOnce(s.ws, 'putSecret', (/** @type {string} */ name) => name === 'package:a-addr:address');
  await assert.rejects(host.install(addrPkg('2.0.0'), { source: 'url', url: ADDR_B }), StorageFullError);
  assert.deepEqual(await now(), was);
});

// On main the install read installed.json first and wrote the whole object afterwards: another plugin's Turn off in between was written back over (opus F2,
// probe D), and a Remove's whole object likewise (probe E). This branch's install is a patch merged in the file's lock since round 1; its Remove has been one since round 0.
test("an install's record and a Remove's are patches in installed.json's lock: another plugin's Turn off or Turn on between their read and their write is kept (plugin-fail-next)", async () => {
  const s = await storage();
  const host = s.host();
  for (const id of ['b-y', 'b-x']) await host.install(inline(id, 'export function activate() {}'));
  assert.deepEqual(await host.startInstalled(), []);
  /** Runs side once, just before the next write across files: after everything its caller read. @param {() => Promise<unknown>} side */
  const meanwhile = (side) => {
    const across = s.ws.writeAcross.bind(s.ws);
    let armed = true;
    s.ws.writeAcross = /** @type {any} */ (async (/** @type {any[]} */ ...a) => {
      if (armed) {
        armed = false;
        await side();
      }
      return /** @type {any} */ (across)(...a);
    });
  };
  meanwhile(() => host.setEnabled('b-y', false));
  await host.install(new Map([...inline('b-x', 'export function activate() {}'), ['annai-plugin.json', utf8(JSON.stringify({ id: 'b-x', name: 'b-x', version: '2.0.0', api: 1, entry: 'index.js' }))]]));
  assert.deepEqual([(await host.installed())['b-x'].version, (await host.installed())['b-y'].enabled, host.active.has('b-y')], ['2.0.0', false, false], 'an install: the Turn off between its read and its write stays');
  meanwhile(() => host.setEnabled('b-y', true));
  await host.uninstall('b-x');
  assert.deepEqual([Object.keys(await host.installed()), (await host.installed())['b-y'].enabled, host.active.has('b-y')], [['b-y'], true, true], 'a Remove: the Turn on between its read and its write stays');
});

// With no secret kept and «key» still in the address the record shows, address() took the placeholder for the key when the key was a query value (haiku-src F2). Two addresses: with the path-shaped key,
// addressOf finds no key in the placeholder (no credential-named value), so the old code only answered the placeholder address; with a query value named token it does, so the old
// code kept «key» as the key and every update check then fetched «key»; the throw before addressOf now stops both (haiku-testsa N2; haiku-testsb N6).
test("a package whose address secret is gone, with «key» in the address its record shows, has no address to look at: address() says so, and keeps nothing (plugin-fail-next)", async () => {
  for (const url of [ADDR_A, 'https://example.com/pkgs/a-addr.zip?token=ghp1234567890abcdefXYZ']) {
    const s = await storage();
    const host = s.host();
    await host.install(addrPkg('1.0.0'), { source: 'url', url });
    await s.ws.store.tx(['secrets'], 'readwrite', (t) => t.deleteSecret('package:a-addr:address'));
    const shown = (await host.installed())['a-addr'].url;
    assert.match(shown, /«key»/);
    await assert.rejects(host.address('a-addr'), (/** @type {any} */ e) => e instanceof PluginError && /key in its address isn't kept on this phone/.test(`${e.message} ${e.shown}`));
    assert.deepEqual([await addressKept(s.ws), (await host.installed())['a-addr'].url], [undefined, shown], url);
  }
});

// Install fresh reset the plugin's settings, secrets and choices first, then installed: a refused write left the old version running on defaults with no keys (opus F4, haiku-src F5).
test("Install fresh is one write with the install, through install() and installWith: a write the store refuses leaves the running plugin its settings, secrets, choices, address and no plugin.reset line; the install that gets through takes them with it, and the log has one such line (plugin-fail-next)", async () => {
  const { installWith } = await import('../../src/core/requires.js');
  const g = /** @type {any} */ (globalThis);
  for (const how of ['install', 'installWith']) {
    const s = await storage();
    const host = s.host();
    const code = `export function activate(annai) { globalThis.__frApi = annai; annai.tools.register({ name: 'fr-tool', description: 'x', input: { type: 'object' }, run() {} }); }`;
    const v = (/** @type {string} */ version) => new Map([...inline('a-addr', code), ['annai-plugin.json', utf8(JSON.stringify({ id: 'a-addr', name: 'a-addr', version, api: 1, entry: 'index.js' }))]]);
    await host.install(v('1.0.0'), { source: 'url', url: ADDR_A });
    try {
      assert.deepEqual(await host.startInstalled(), []);
      await g.__frApi.settings.set({ colour: 'red' });
      await g.__frApi.secrets.set('token', 'T-1');
      await updateAppSettings(s.ws, { uses: { 'tool:fr-tool': 'a-addr', 'tool:other': 'someone' } });
      /** The system log's plugin.reset lines: what Install fresh cleared, by count (the schema names neither). */
      const resets = async () => (await s.ws.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['plugin.reset'] }))).map((e) => e.data);
      // What the refused write must leave: running, its settings and secrets, the choices, its version, the address's secret (the install's write of it is in the same transaction) and no reset line.
      const kept = async () => [host.active.has('a-addr'), await host.saved('a-addr'), (await readAppSettings(s.ws)).uses, (await host.installed())['a-addr'].version, await addressKept(s.ws), await resets()];
      const was = await kept();
      assert.deepEqual([...was.slice(0, 4), was[4]?.address, was[5]], [true, { file: true, keys: ['colour'], secrets: ['token'] }, { 'tool:fr-tool': 'a-addr', 'tool:other': 'someone' }, '1.0.0', ADDR_A, []]);
      const from = { source: /** @type {const} */ ('file'), file: 'a.zip', fresh: true };
      const go = () => (how === 'install' ? host.install(v('2.0.0'), from) : installWith(host, v('2.0.0'), from, { catalog: [] }));
      // Each write of the install refused in turn (the files, the record, the choices' file, the reset's deletions, the address's secret): as it was each time; the first run that gets through ends the loop, the install done.
      const refused = await refuseEach(s.ws, go, async (n) => assert.deepEqual(await kept(), was, `${how}: refused at write ${n}, as it was`));
      assert.ok(refused >= 15, `${how}: ${refused} refusals failed the install (19 when written)`);
      assert.deepEqual([(await host.saved('a-addr')), (await readAppSettings(s.ws)).uses, (await host.installed())['a-addr'].version, await addressKept(s.ws)],
        [{ file: false, keys: [], secrets: [] }, { 'tool:other': 'someone' }, '2.0.0', undefined], `${how}: its settings, secrets, choice and address went with the install`);
      // The line exists before its fields are read: a refused run leaves none (kept() above), the run that got through one.
      const lines = await resets();
      assert.equal(lines.length, 1, `${how}: the log names what went, once`);
      assert.deepEqual({ ...lines[0], bytes: lines[0].bytes > 0 }, { plugin: 'a-addr', name: 'a-addr', settings: [], otherSettings: 1, secrets: [], otherSecrets: 1, bytes: true }, `${how}: the log names how many went`);
    } finally {
      delete g.__frApi;
    }
  }
});

test("a plugin the registry switches off at run time (three crashes of a tool) writes nothing to the record: it stays on there, and the next launch starts it again (plugin-fails-fix1; U148: annai never writes the switch)", async () => {
  const s = await storage();
  await s.installer.install(inline('tools', "export function activate(annai) { annai.tools.register({ name: 'bad', description: 'x', input: { type: 'object' }, run() { return undefined.x; } }); }"));
  const host = s.host();
  await host.startInstalled();
  const before = structuredClone(await s.installer.installed()); // as its start left it (it writes the tools it registered)
  const [tool] = host.registry.list('tool');
  for (let i = 0; i < 3; i++) await assert.rejects(tool.run({}), PluginError);
  await tick();
  assert.equal(host.registry.isDisabled('tools'), true, 'switched off for this run');
  assert.deepEqual(await s.installer.installed(), before, 'the record is as it was: still on');
  const next = s.host();
  assert.deepEqual(await next.startInstalled(), []);
  assert.deepEqual([next.active.has('tools'), next.registry.isDisabled('tools')], [true, false], 'the next launch starts it again');
});

/** A socket the test drives: it opens on the next tick, closes when asked, and the test says what the server sends and when it drops. */
class Sock {
  /** @type {Sock[]} */ static made = [];
  constructor() {
    /** @type {Record<string, ((e: any) => void)[]>} */
    this.on = {};
    /** @type {{ code: number } | null} */
    this.closedWith = null;
    Sock.made.push(this);
    setTimeout(() => this.emit('open', {}), 0);
  }
  /** @param {string} type @param {(e: any) => void} fn */
  addEventListener(type, fn) { (this.on[type] ??= []).push(fn); }
  /** @param {string} type @param {any} e */
  emit(type, e) { for (const fn of this.on[type] ?? []) fn(e); }
  send() {}
  close(code = 1005) {
    if (this.closedWith) return;
    this.closedWith = { code };
    setTimeout(() => this.emit('close', { code, reason: '' }), 0);
  }
  /** @param {string} m */
  receive(m) { this.emit('message', { data: m }); }
  /** @param {number} code @param {string} reason */
  drop(code, reason) {
    this.closedWith = { code };
    this.emit('close', { code, reason });
  }
}

/**
 * A live protocol of a third party's: ready on "ready"; "crash" throws a TypeError, "words" an Error in its own words, anything else works.
 * Its driver and handler can be replaced. @param {Record<string, any>} [driver] @param {((d: string) => unknown) | null} [handler]
 */
const protocol = (driver = {}, handler = null) => /** @type {any} */ ({
  type: 'tide-live', name: 'Tide live', realtime: true, pluginId: 'tide-live', audio: { in: [{ format: 'pcm16', rate: 16000 }], out: [{ format: 'pcm16', rate: 24000 }] },
  open: () => ({ url: 'wss://live.test/v1' }),
  attach(/** @type {any} */ io) {
    /** @type {() => void} */
    let ready = () => {};
    const up = new Promise((r) => { ready = () => r(undefined); });
    io.on(handler ?? ((/** @type {string} */ d) => {
      if (d === 'ready') return ready();
      if (d === 'crash') throw new TypeError("Cannot read properties of undefined (reading 'frame')");
      if (d === 'words') throw new Error('No room for that frame.');
      return undefined;
    }));
    if (handler) setTimeout(ready, 0);
    return { ready: up, audio() {}, activity() {}, text() {}, image() {}, answer() {}, close() {}, ...driver };
  },
});
const endpoint = /** @type {any} */ ({ id: 'pv/live', provider: 'pv', ability: 'live', type: 'tide-live', name: 'Tides', baseUrl: 'https://live.test', headers: {}, tunables: {}, extraBody: {} });
const model = /** @type {any} */ ({ id: 'm', provider: 'pv', ability: 'live', name: 'Live', providerId: 'live-1', input: ['text'], tools: true, prices: null, tunables: {}, extraBody: {} });
const SETUP = /** @type {any} */ ({ instructions: 'You are Koe.', context: '', tools: [] });

/** A real registry that keeps its plugin.error lines, as [count or null]. */
function watched() {
  /** @type {any[]} */
  const logged = [];
  const registry = new Registry({ log: (ev) => { logged.push(ev); } });
  return { registry, lines: () => logged.filter((x) => x.type === 'plugin.error').map((x) => x.data.count ?? null), notes: () => logged.filter((x) => x.type === 'plugin.error').map((x) => x.data.message) };
}

/** A live session of the protocol, ready. @param {any} registry @param {any} [type] */
async function session(registry, type = protocol()) {
  const s = openLive({ type, endpoint, model, key: null, tunables: {}, setup: SETUP, trace: null, socket: () => new Sock(), registry });
  await tick();
  const ws = /** @type {Sock} */ (Sock.made.at(-1));
  ws.receive('ready');
  await s.ready;
  return { s, ws };
}

test('three live sessions, each ready, each with one crashing message among working ones: the protocol stays on, one line (plugin-fails-next test 4; entry "A live protocol\'s crashes add up across sessions")', async () => {
  const { registry, lines } = watched();
  for (let i = 0; i < 3; i++) {
    const { s, ws } = await session(registry);
    for (const m of ['frame', 'crash', 'frame']) ws.receive(m);
    s.close();
    await s.closed;
  }
  assert.equal(registry.isDisabled('tide-live'), false);
  assert.deepEqual(lines(), [1], 'the same crash, each after a call that worked: one line');
});

test('one live session: three crashing messages in a row switch the protocol off, three counted lines; 47 more add one line, with no count (plugin-fails-next test 5)', async () => {
  const { registry, lines } = watched();
  const { ws } = await session(registry);
  for (let i = 0; i < 3; i++) ws.receive('crash');
  assert.equal(registry.isDisabled('tide-live'), true);
  assert.deepEqual(lines(), [1, 2, 3]);
  for (let i = 0; i < 47; i++) ws.receive('crash');
  assert.deepEqual(lines(), [1, 2, 3, null], 'switched off already: counted no more, and written once');
});

test('one live session: 50 times a crash then a working message stays on, one line; 50 frames that each throw the same words stay on, one line (plugin-fails-next test 6)', async () => {
  const one = watched();
  const { ws } = await session(one.registry);
  for (let i = 0; i < 50; i++) {
    ws.receive('crash');
    ws.receive('frame');
  }
  assert.equal(one.registry.isDisabled('tide-live'), false);
  assert.deepEqual(one.lines(), [1]);
  const two = watched();
  const again = await session(two.registry);
  for (let i = 0; i < 50; i++) again.ws.receive('words');
  assert.equal(two.registry.isDisabled('tide-live'), false);
  assert.deepEqual(two.lines(), [null]);
});

test("a driver whose close() throws in its own words: annai's close closes the socket and settles closed; the provider's close settles closed with its kind; nothing reaches the caller (plugin-fails-next test 7)", async () => {
  const type = protocol({ close() { throw new Error('The goodbye frame could not be sent.'); } });
  const { registry, lines } = watched();
  const ours = await session(registry, type);
  assert.doesNotThrow(() => ours.s.close());
  assert.equal(ours.ws.closedWith?.code, 1000, 'the socket is closed');
  assert.deepEqual(await within(ours.s.closed, 1_000), { code: 1000, reason: '', kind: null });
  const theirs = await session(registry, type);
  assert.doesNotThrow(() => theirs.ws.drop(1011, 'Internal error'));
  assert.equal(/** @type {any} */ (await within(theirs.s.closed, 1_000)).kind, 'server');
  assert.deepEqual(lines(), [null], 'kept in the Trace, once, uncounted');
});

test("a session that is ready, and a driver call that returns, each end the plugin's run: two crashes, then a new ready session or a driver call that returns, then two crashes leave it on (plugin-fails-fix1, Fable T1)", async () => {
  // Its handler takes every message, and the session is ready by itself (no message), so only `ready` and the driver call can end a run.
  const crashing = (/** @type {string} */ d) => { if (d === 'crash') throw new TypeError("Cannot read properties of undefined (reading 'frame')"); };
  const type = () => protocol({ close: undefined }, crashing); // no close(): a session's end reports no success of its own
  /** @param {any} registry */
  const open = async (registry) => {
    const s = openLive({ type: type(), endpoint, model, key: null, tunables: {}, setup: SETUP, trace: null, socket: () => new Sock(), registry });
    await tick();
    await s.ready;
    return { s, ws: /** @type {Sock} */ (Sock.made.at(-1)) };
  };
  const ready = watched();
  const first = await open(ready.registry);
  for (let i = 0; i < 2; i++) first.ws.receive('crash');
  first.ws.drop(1000, '');
  await first.s.closed;
  const second = await open(ready.registry);
  for (let i = 0; i < 2; i++) second.ws.receive('crash');
  assert.deepEqual([ready.registry.isDisabled('tide-live'), ready.lines()], [false, [1, 2, 1, 2]], 'ready began a new run');
  const call = watched();
  const one = await open(call.registry);
  for (let i = 0; i < 2; i++) one.ws.receive('crash');
  one.s.audio(new Uint8Array(320));
  for (let i = 0; i < 2; i++) one.ws.receive('crash');
  assert.deepEqual([call.registry.isDisabled('tide-live'), call.lines()], [false, [1, 2, 1, 2]], 'a driver call that returned ended the run');
});

/** The protocol above as a third party's installed plugin: its driver's close() counts in globalThis.__tideClosed, and a message other than these is said. */
const TIDE = `export function activate(annai) {
  annai.providers.register({
    type: 'tide-live', name: 'Tide live', realtime: true, audio: { in: [{ format: 'pcm16', rate: 16000 }], out: [{ format: 'pcm16', rate: 24000 }] },
    open: () => ({ url: 'wss://live.test/v1' }),
    attach(io, { emit }) {
      let ready = () => {};
      const up = new Promise((r) => { ready = () => r(undefined); });
      io.on((d) => {
        if (d === 'ready') return ready();
        if (d === 'crash') throw new TypeError("Cannot read properties of undefined (reading 'frame')");
        emit({ type: 'said', text: d });
        return undefined;
      });
      return { ready: up, audio() {}, activity() {}, text() {}, image() {}, answer() {}, close() { globalThis.__tideClosed = (globalThis.__tideClosed ?? 0) + 1; } };
    },
  });
}`;

/** The installed plugins started, and the protocol's type as the registry has it. @param {Record<string, string>} plugins id → code */
async function running(plugins) {
  const s = await storage();
  for (const [id, code] of Object.entries(plugins)) await s.installer.install(inline(id, code));
  const host = s.host();
  assert.deepEqual(await host.startInstalled(), []);
  return { host, type: () => host.registry.list('endpoint-type').find((t) => t.type === 'tide-live') };
}

test("a live session whose protocol annai switches off after three crashing messages ends then: its socket closed, its driver let go, closed settled as type-missing (no protocol running), nothing more said (plugin-life-next, item 1)", async () => {
  const { host, type } = await running({ 'tide-live': TIDE });
  try {
    const { s, ws } = await session(host.registry, type());
    /** @type {any[]} */
    const heard = [];
    s.on((e) => heard.push(e));
    for (let i = 0; i < 3; i++) ws.receive('crash');
    assert.equal(host.registry.isDisabled('tide-live'), true);
    assert.deepEqual(await within(s.closed, 1_000), { code: 1000, reason: '', kind: 'type-missing' });
    assert.equal(ws.closedWith?.code, 1000, 'its socket is closed');
    assert.equal(/** @type {any} */ (globalThis).__tideClosed, 1, 'its driver let go once');
    ws.receive('Still here.'); // a message a socket already closing would drop: what the driver makes of it reaches no one
    assert.deepEqual(heard, []);
  } finally {
    delete (/** @type {any} */ (globalThis)).__tideClosed;
  }
});

test("the traveller turning a live protocol off in Settings → Plugins ends its sessions, a ready one and one still opening; another plugin turned off ends none; turned on again, a session opens on it (plugin-life-next, item 1)", async () => {
  const { host, type } = await running({ 'tide-live': TIDE, 'tide-tools': "export function activate(annai) { annai.tools.register({ name: 'tides', description: 'x', input: { type: 'object' }, run() {} }); }" });
  try {
    const { s } = await session(host.registry, type());
    await host.setEnabled('tide-tools', false);
    assert.equal(await within(s.closed, 50), 'still waiting', "another plugin's switch leaves it open");
    const opening = openLive({ type: type(), endpoint, model, key: null, tunables: {}, setup: SETUP, trace: null, socket: () => new Sock(), registry: host.registry });
    await host.setEnabled('tide-live', false);
    assert.deepEqual(await within(s.closed, 1_000), { code: 1000, reason: '', kind: 'type-missing' });
    await assert.rejects(opening.ready, (e) => e instanceof ProviderError && e.kind === 'type-missing');
    assert.equal(/** @type {any} */ ((await within(opening.closed, 1_000))).kind, 'type-missing');
    await host.setEnabled('tide-live', true);
    const next = await session(host.registry, type());
    assert.equal(await within(next.s.closed, 50), 'still waiting');
    next.s.close();
  } finally {
    delete (/** @type {any} */ (globalThis)).__tideClosed;
  }
});

test("the Models Test of a live model whose plugin is turned off while it waits for the answer ends then, in the words of a protocol not running, not at its own limit (plugin-life-fix1, item 5)", async () => {
  const { host, type } = await running({ 'tide-live': TIDE });
  try {
    const { s } = await session(host.registry, type());
    const result = testLive(s, { ms: 2_000 });
    await tick();
    await host.setEnabled('tide-live', false);
    const got = /** @type {any} */ (await within(result, 1_000));
    assert.notEqual(got, 'still waiting', 'it ended then');
    assert.equal(got.ok, false);
    assert.match(got.steps.at(-1).detail, /^The session closed before it answered\. This model's protocol plugin isn't running\. Turn it on in Settings → Plugins, or open its provider/);
  } finally {
    delete (/** @type {any} */ (globalThis)).__tideClosed;
  }
});

test("enable (the plugin's turn-on) clears the repeat memory: a plugin.error line the registry wrote once is written again after it (plugin-fails-fix1, Fable T1)", () => {
  const { registry, lines } = watched();
  const e = new Error('The tide table is not downloaded yet.');
  registry.threw('tides', 'hook', e);
  registry.threw('tides', 'hook', e);
  assert.deepEqual(lines(), [null]);
  registry.enable('tides');
  registry.threw('tides', 'hook', e);
  assert.deepEqual(lines(), [null, null]);
});

test("a live protocol whose classifyClose throws is that plugin's crash: the session ends with annai's own reading, one line for a ready session the provider closes, and three sessions that close before they are ready switch the plugin off (plugin-fails-fix1, item 4)", async () => {
  const type = () => ({ ...protocol(), classifyClose: () => { throw new TypeError("Cannot read properties of undefined (reading 'code')"); } });
  const up = watched();
  const ready = await session(up.registry, type());
  ready.ws.drop(1011, 'Internal error');
  assert.equal(/** @type {any} */ (await within(ready.s.closed, 1_000)).kind, 'server', "annai's own reading of 1011");
  assert.deepEqual([up.lines(), up.registry.isDisabled('tide-live')], [[1], false]);
  const down = watched();
  for (let i = 0; i < 3; i++) {
    const s = openLive({ type: type(), endpoint, model, key: null, tunables: {}, setup: SETUP, trace: null, socket: () => new Sock(), registry: down.registry });
    await tick();
    /** @type {Sock} */ (Sock.made.at(-1)).drop(1011, 'Internal error');
    // The third's crash switches its plugin off as it closes, so its protocol is out of use: it closes as type-missing, as any session of a plugin
    // switched off does (plugin-life-next).
    assert.equal(/** @type {any} */ (await within(s.closed, 1_000)).kind, i < 2 ? 'server' : 'type-missing');
  }
  assert.deepEqual([down.lines(), down.registry.isDisabled('tide-live')], [[1, 2, 3], true]);
});

/** A socket still connecting: it never opens, so no driver is attached to its session; its close still comes, which ends the session's 15 s ready timer. */
const connecting = () => {
  const s = new Sock();
  const emit = s.emit.bind(s);
  s.emit = (type, e) => { if (type !== 'open') emit(type, e); };
  return s;
};

test("another plugin taking a live session's type name ends the session, a ready one and one still connecting: closed as type-missing, the ready one's driver let go once, each session's registry listener removed (plugin-life-fix4, item 4)", async () => {
  // Two third parties' plugins provide tide-live; the one installed first outranks the other for the name. Off, it leaves the name to the later one.
  const { host, type } = await running({ 'tide-first': TIDE, 'tide-later': TIDE });
  const registry = /** @type {any} */ (host.registry);
  const listen = registry.onChange.bind(registry);
  let removed = 0;
  registry.onChange = (/** @type {() => void} */ fn) => {
    const off = listen(fn);
    return () => { removed++; return off(); };
  };
  try {
    await host.setEnabled('tide-first', false);
    assert.equal(type()?.pluginId, 'tide-later');
    const { s } = await session(registry, type());
    const opening = openLive({ type: type(), endpoint, model, key: null, tunables: {}, setup: SETUP, trace: null, socket: connecting, registry });
    await host.setEnabled('tide-first', true); // the traveller turns the first on: its type takes the name back
    assert.equal(type()?.pluginId, 'tide-first');
    assert.deepEqual(await within(s.closed, 1_000), { code: 1000, reason: '', kind: 'type-missing' });
    await assert.rejects(opening.ready, (e) => e instanceof ProviderError && e.kind === 'type-missing');
    assert.equal(/** @type {any} */ ((await within(opening.closed, 1_000))).kind, 'type-missing');
    await tick();
    assert.deepEqual([/** @type {any} */ (globalThis).__tideClosed, removed], [1, 2], "the ready one's driver let go once (the connecting one had none), each listener removed");
  } finally {
    delete (/** @type {any} */ (globalThis)).__tideClosed;
  }
});

test("an update and a removal of a live protocol's plugin each end its open session: closed as type-missing, its driver let go (plugin-life-fix4, item 4)", async () => {
  const { host, type } = await running({ 'tide-live': TIDE });
  try {
    const one = await session(host.registry, type());
    await host.install(inline('tide-live', TIDE)); // an update's install stops the plugin for its write
    assert.deepEqual(await within(one.s.closed, 1_000), { code: 1000, reason: '', kind: 'type-missing' }, 'the update ends it');
    await host.start('tide-live'); // as the install screen does after an install whose code needs no restart
    const two = await session(host.registry, type());
    await host.uninstall('tide-live');
    assert.deepEqual(await within(two.s.closed, 1_000), { code: 1000, reason: '', kind: 'type-missing' }, 'the removal ends it');
    assert.equal(/** @type {any} */ (globalThis).__tideClosed, 2, 'each driver let go once');
  } finally {
    delete (/** @type {any} */ (globalThis)).__tideClosed;
  }
});

/** Counts the unhandled rejections while fn runs. @param {() => Promise<void>} fn */
async function rejections(fn) {
  let n = 0;
  const count = () => { n++; };
  process.on('unhandledRejection', count);
  try {
    await fn();
    await new Promise((r) => setTimeout(r, 20));
  } finally {
    process.off('unhandledRejection', count);
  }
  return n;
}

test('an async message handler, an async driver audio() and an async avatar setState, each crashing three times: off at the third, three counted lines, no unhandled rejection (plugin-fails-next test 8)', async () => {
  const crash = async () => { throw new TypeError("Cannot read properties of undefined (reading 'pcm')"); };
  /** @type {Record<string, any>} */
  const seen = {};
  const handler = watched();
  seen.handler = [await rejections(async () => {
    const { ws } = await session(handler.registry, protocol({}, (d) => (d === 'x' ? crash() : undefined)));
    for (let i = 0; i < 3; i++) ws.receive('x');
  }), handler.registry.isDisabled('tide-live'), handler.lines()];
  const audio = watched();
  seen.audio = [await rejections(async () => {
    const { s } = await session(audio.registry, protocol({ audio: crash }));
    for (let i = 0; i < 3; i++) s.audio(new Uint8Array(320));
  }), audio.registry.isDisabled('tide-live'), audio.lines()];
  const avatar = watched();
  const { dockAvatar } = await import('../../src/ui/dock.js');
  const had = Object.getOwnPropertyDescriptor(globalThis, 'Node');
  Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true, writable: true }); // the dock checks the avatar's el with instanceof Node
  try {
    avatar.registry.add('tide-live', 'ui:component', { name: 'avatar', create: () => ({ el: new (/** @type {any} */ (globalThis).Node)(), setState: crash, setLevel() {} }) });
    seen.avatar = [await rejections(async () => {
      const a = dockAvatar({ registry: avatar.registry });
      for (let i = 0; i < 3; i++) a.setState('thinking');
    }), avatar.registry.isDisabled('tide-live'), avatar.lines()];
  } finally {
    if (had) Object.defineProperty(globalThis, 'Node', had);
    else delete (/** @type {any} */ (globalThis)).Node;
  }
  assert.deepEqual(seen, { handler: [0, true, [1, 2, 3]], audio: [0, true, [1, 2, 3]], avatar: [0, true, [1, 2, 3]] });
});

test("the dock's avatar, with the default limit of three: a setState that crashes while setLevel works (crash, crash, level, crash) keeps its place and its plugin on; one of which every call crashes is off at the third; a setLevel that throws its own words 50 times is on, with one line (plugin-fails-next test 9)", async () => {
  const { dockAvatar } = await import('../../src/ui/dock.js');
  const had = Object.getOwnPropertyDescriptor(globalThis, 'Node');
  Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true, writable: true });
  const bug = () => { throw new TypeError("Cannot read properties of undefined (reading 'face')"); };
  try {
    /** @param {Record<string, any>} calls */
    const avatarOf = (calls) => {
      const w = watched();
      const el = new (/** @type {any} */ (globalThis).Node)();
      w.registry.add('look', 'ui:component', { name: 'avatar', create: () => ({ el, setState() {}, setLevel() {}, ...calls }) });
      return { ...w, el, a: dockAvatar({ registry: w.registry }) };
    };
    const half = avatarOf({ setState: bug });
    half.a.setState('thinking');
    half.a.setState('speaking');
    half.a.setLevel(0.5);
    half.a.setState('listening');
    assert.deepEqual([half.registry.isDisabled('look'), half.a.el === half.el, half.lines()], [false, true, [1, 2, 1]], 'on, its avatar in place');
    const none = avatarOf({ setState: bug, setLevel: bug, glance: bug });
    none.a.setState('thinking');
    none.a.glance(0, 1);
    none.a.setLevel(0.2);
    assert.deepEqual([none.registry.isDisabled('look'), none.lines()], [true, [1, 2, 3]], 'off at the third');
    const words = avatarOf({ setLevel() { throw new Error('No mouth to move.'); } });
    for (let i = 0; i < 50; i++) words.a.setLevel(i / 50);
    assert.deepEqual([words.registry.isDisabled('look'), words.a.el === words.el, words.lines()], [false, true, [null]]);
  } finally {
    if (had) Object.defineProperty(globalThis, 'Node', had);
    else delete (/** @type {any} */ (globalThis)).Node;
  }
});

test("a hook that throws the same words on 50 entries is called 50 times, stays on, and writes one line; the same words after another error of that plugin's write a line again (plugin-fails-next test 10)", async () => {
  const { registry, lines } = watched();
  let calls = 0;
  let words = 'The tide table is not downloaded yet.';
  registry.add('tides', 'hook', { fn: () => { calls++; throw new Error(words); } });
  const ev = (/** @type {number} */ seq) => ({ scope: SYS, seq, ts: 1, type: 'x', actor: 'system' });
  deliverHooks(registry, Array.from({ length: 50 }, (_, i) => ev(i + 1)), () => 1_000);
  await tick();
  assert.deepEqual([calls, registry.isDisabled('tides'), lines()], [50, false, [null]]);
  words = 'The station is closed.';
  deliverHooks(registry, [ev(51)], () => 1_000);
  await tick();
  words = 'The tide table is not downloaded yet.';
  deliverHooks(registry, [ev(52), ev(53)], () => 1_000);
  await tick();
  assert.deepEqual(lines(), [null, null, null], 'another error between: written again, once');
});

test("a call that works ends a plugin's run: two crashes, the call working, two crashes leave it on, for a trigger's check, a backup place's call and a provider's headers and classify; with no call working between, the third crash switches each off (plugin-fails-next test 11, its control plugin-fails-fix3; a tool and a hook just below, a list and a sign-in in provider-setup.test.js and returns.test.js)", async () => {
  /** @param {() => unknown} works @param {string[]} steps what each call does, in turn (after them, works) @returns {() => unknown} */
  const script = (works, steps) => () => {
    if (steps.shift() === 'crash') throw new TypeError("Cannot read properties of undefined (reading 'tide')");
    return works();
  };
  /** Whether each of the four plugins is switched off after calls that go as `steps` says. @param {string[]} steps */
  const switchedOff = async (steps) => {
    /** @type {Record<string, boolean>} */
    const off = {};
    // A trigger's check, by live mode's own engine.
    const k = await liveKit();
    k.registry.add('tides', 'trigger', { type: 'tide', check: script(() => null, [...steps]) });
    await k.live.setWatch(k.trip, { when: { type: 'tide' }, fallback: 'Low tide.' });
    for (let i = 0; i < 6; i++) await k.fix(at('08:31') + i * 1000, MONTEREY);
    off.trigger = k.registry.isDisabled('tides');
    // A backup place's call.
    const place = memoryPlace();
    const d = await device(place);
    d.registry.add('memory-place', 'storage-type', { ...place.type, type: 'flaky', name: 'Flaky', check: script(() => ({ note: 'Fine.' }), [...steps]) });
    const id = await d.backups.add('flaky');
    await d.backups.update(id, { secret: { token: TOKEN } });
    for (let i = 0; i < 5; i++) await d.backups.check(id).catch(() => {});
    off.backup = d.registry.isDisabled('memory-place');
    // A provider's headers and its classify.
    for (const part of ['headers', 'classify']) {
      const registry = new Registry();
      registry.add('provider-acme', 'provider-setup', { [part]: script(() => (part === 'headers' ? { 'x-acme': '1' } : 'rate'), [...steps]) });
      for (let i = 0; i < 5; i++) {
        const got = adjusted(registry, 'provider-acme', /** @type {any} */ ({ type: 'type-h', classify: () => null }), /** @type {any} */ ({ ability: 'chat', headers: {} }));
        if (part === 'classify') got.type.classify?.(400, 'Your quota is used up.');
      }
      off[part] = registry.isDisabled('provider-acme');
    }
    return off;
  };
  assert.deepEqual(await switchedOff(['crash', 'crash', 'works', 'crash', 'crash']), { trigger: false, backup: false, headers: false, classify: false });
  // The control: each of them counts a crash, so three in a row with nothing working between are off at the third.
  assert.deepEqual(await switchedOff(['crash', 'crash', 'crash']), { trigger: true, backup: true, headers: true, classify: true });
});

test("a tool that crashes twice, works, then crashes twice stays on; so does a hook that does the same, one entry to a delivery; a hook that crashes three times in a row is off at the third (plugin-fails-fix2, haiku-rr-tests-a F1: a tool's and a hook's call that works end the run; plugin-fails-fix3, haiku-r2-tests-a 2: the control)", async () => {
  const s = await storage();
  await s.installer.install(inline('flaky', `export function activate(annai) { annai.tools.register({ name: 'flaky', description: 'x', input: { type: 'object' }, run(input) { if (input.ok) return 'done'; throw new TypeError("Cannot read properties of undefined (reading 'x')"); } }); }`));
  const host = s.host();
  await host.start('flaky');
  const [tool] = host.registry.list('tool');
  for (let i = 0; i < 2; i++) await assert.rejects(tool.run({}), PluginError);
  assert.equal((await tool.run({ ok: true })).content, 'done');
  for (let i = 0; i < 2; i++) await assert.rejects(tool.run({}), PluginError);
  assert.equal(host.registry.isDisabled('flaky'), false, 'the tool');
  // One entry to a delivery, as a single write's entries come: a call that works ends the run before the next entry's call starts. A batch of
  // several entries in one delivery is the test below.
  const bug = () => new TypeError("Cannot read properties of undefined (reading 'x')");
  /** Five entries, one to a delivery. @param {Registry} registry */
  const deliverFive = async (registry) => {
    for (let seq = 1; seq <= 5; seq++) {
      deliverHooks(registry, [{ scope: SYS, seq, ts: 1, type: 'x', actor: 'system' }], () => seq * 1_000_000);
      await tick();
    }
  };
  const { registry } = watched();
  let calls = 0;
  registry.add('tides', 'hook', { fn: () => { if (++calls !== 3) throw bug(); } });
  await deliverFive(registry);
  assert.deepEqual([calls, registry.isDisabled('tides')], [5, false], 'the hook');
  // The control: a hook no call of which works is off at its third crash, so the one above stays on because its third call worked.
  const control = watched();
  let loops = 0;
  control.registry.add('stuck', 'hook', { fn: () => { loops++; throw bug(); } });
  await deliverFive(control.registry);
  assert.deepEqual([loops, control.registry.isDisabled('stuck'), control.lines()], [3, true, [1, 2, 3]], 'the control');
});

test("a hook handed crash, crash, works, crash in one delivery stays on when its calls return no promise (an async one, the same on main, beside it); crash, crash, crash in one delivery is off at the third (hook-batch-next: a call that returns no promise ends the run before the batch's next entry is called)", async () => {
  const bug = () => new TypeError("Cannot read properties of undefined (reading 'x')");
  const batch = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => ({ scope: SYS, seq: i + 1, ts: 1, type: 'x', actor: 'system' }));
  const sync = watched();
  let calls = 0;
  sync.registry.add('tides', 'hook', { fn: () => { if (++calls !== 3) throw bug(); } });
  deliverHooks(sync.registry, batch(4), () => 1_000);
  await tick();
  assert.deepEqual([calls, sync.registry.isDisabled('tides'), sync.lines()], [4, false, [1, 2, 1]], 'a hook that returns no promise');
  const late = watched();
  let asyncCalls = 0;
  late.registry.add('ebb', 'hook', { fn: async () => { if (++asyncCalls !== 3) throw bug(); } });
  deliverHooks(late.registry, batch(4), () => 1_000);
  await tick();
  // An async hook's outcomes settle in the batch's order, so it stayed on before the fix too. A plain hook that returns a promise on some entries
  // and throws on others counts in the order its outcomes are known, a promise's when it settles, as every call of a plugin's does.
  assert.deepEqual([asyncCalls, late.registry.isDisabled('ebb'), late.lines()], [4, false, [1, 2, 1]], 'an async hook');
  // The control: no call of it works, so the batch's third crash switches it off and the fourth entry is not handed to it.
  const control = watched();
  let loops = 0;
  control.registry.add('stuck', 'hook', { fn: () => { loops++; throw bug(); } });
  deliverHooks(control.registry, batch(4), () => 1_000);
  await tick();
  assert.deepEqual([loops, control.registry.isDisabled('stuck'), control.lines()], [3, true, [1, 2, 3]], 'the control');
});

test("a provider's headers() that gives no object (nothing, null, a string, a number) adds no header and leaves its plugin on, however many model calls adjust it, and is a call that returned: only a throw of it is a crash (plugin-fails-fix2, item 1; plugin-fails-fix3, Opus X9)", () => {
  // `adjusted` runs at every model call and lookup, and a working request credits the endpoint type's owner, never the provider: a count here would
  // switch off a provider whose every request works, at its third call, for headers it has none of for an ability.
  for (const [wrong, said] of /** @type {[any, string][]} */ ([[undefined, 'undefined'], [null, 'null'], ['x-acme: 1', 'string'], [7, 'number']])) {
    const { registry, lines } = watched();
    registry.add('provider-acme', 'provider-setup', { headers: () => wrong });
    const crash = () => registry.threw('provider-acme', 'provider headers', new TypeError("Cannot read properties of undefined (reading 'x')"));
    crash();
    crash(); // two crashes of its run; the first call of headers() below returns, so it ends the run and the crash after the calls is its first again
    const made = [];
    for (let i = 0; i < 6; i++) made.push(adjusted(registry, 'provider-acme', /** @type {any} */ ({ type: 'type-h' }), /** @type {any} */ ({ ability: 'chat', headers: { a: 'b' } })).endpoint.headers);
    crash();
    assert.deepEqual([registry.isDisabled('provider-acme'), lines(), made.every((h) => h.a === 'b' && Object.keys(h).length === 1)], [false, [1, 2, 1], true], said + ': on, only the three crashes written');
  }
  // Nothing for one ability, a header for another: the natural `if (ability === 'image') return {...}`.
  const some = watched();
  some.registry.add('provider-acme', 'provider-setup', { headers: (/** @type {string} */ ability) => (ability === 'image' ? { 'x-acme-image': '1' } : undefined) });
  const reach = (/** @type {string} */ ability) => adjusted(some.registry, 'provider-acme', /** @type {any} */ ({ type: 'type-h' }), /** @type {any} */ ({ ability, headers: {} })).endpoint.headers;
  assert.deepEqual([reach('chat'), reach('chat'), reach('chat'), reach('chat'), reach('image')], [{}, {}, {}, {}, { 'x-acme-image': '1' }]);
  assert.deepEqual([some.registry.isDisabled('provider-acme'), some.lines()], [false, []]);
  // A throw is still a crash.
  const crash = watched();
  crash.registry.add('provider-acme', 'provider-setup', { headers: () => { throw new TypeError("Cannot read properties of undefined (reading 'x')"); } });
  for (let i = 0; i < 3; i++) adjusted(crash.registry, 'provider-acme', /** @type {any} */ ({ type: 'type-h' }), /** @type {any} */ ({ ability: 'chat', headers: {} }));
  assert.deepEqual([crash.registry.isDisabled('provider-acme'), crash.lines()], [true, [1, 2, 3]]);
});

test("isBadAddress and the tool path: a TypeError in WebKit's words for a fetch of an address with a name or password in it is an answer, not a crash: a tool that throws it fails each time with that error, and the plugin stays on (plugin-fails-next test 12)", async () => {
  const e = new TypeError('URL is not valid or contains user credentials.');
  assert.equal(isBadAddress(e), true);
  assert.equal(isPluginBug(e), false);
  const s = await storage();
  await s.installer.install(inline('walker', "export function activate(annai) { annai.tools.register({ name: 'walk', description: 'x', input: { type: 'object' }, run() { throw new TypeError('URL is not valid or contains user credentials.'); } }); }"));
  const host = s.host();
  await host.start('walker');
  const [tool] = host.registry.list('tool');
  for (let i = 0; i < 4; i++) await assert.rejects(tool.run({}), (err) => err instanceof TypeError && err.message === e.message);
  assert.equal(host.registry.isDisabled('walker'), false);
});

test('every module that counts a plugin\'s failure has a report of a call that worked somewhere in it (succeeded, settled or guard, or typeWorked called, not only defined): a new module with none is caught; which path reports is pinned by the tests above and in provider-setup.test.js and returns.test.js (plugin-fails-next test 13)', async () => {
  const root = new URL('../../src/', import.meta.url);
  /** @type {string[]} */
  const missing = [];
  for (const name of await readdir(root, { recursive: true })) {
    if (!name.endsWith('.js') || name === 'core/registry.js') continue;
    // typeWorked's own definition (call.js) holds a `succeeded` call: it is no report that anything calls it
    const code = (await readFile(new URL(name, root), 'utf8')).replace(/export function typeWorked\([^)]*\) \{[\s\S]*?\n\}\n/, '');
    if (/registry\??\.(fail|threw)\(/.test(code) && !/registry\??\.(succeeded|settled|guard)\(|typeWorked\(/.test(code)) missing.push(name);
  }
  assert.deepEqual(missing, []);
});

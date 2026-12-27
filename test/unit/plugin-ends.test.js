import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostKit, codePlugin, files, SKILL, refuseOnce } from './package-kit.js';

// A third party's code runs on after its stop until annai starts again, as no browser unloads a module: turning it off or removing it restarts annai by itself.

// The least DOM that h and twoStep touch, whose buttons can be tapped.
class Node {}
class El extends Node {
  /** @type {any[]} */ children = [];
  /** @type {any} */ on = null;
  classList = { toggle() {}, add() {} };
  // What a provider's page reads and sets besides: its fields and switches.
  value = ''; checked = false; dataset = {}; style = { setProperty() {} };
  matches() { return false; }
  /** @param {...any} cs */ replaceChildren(...cs) { this.children = cs.map((c) => (typeof c === 'string' ? { text: c } : c)); }
  querySelector() { return null; }
  /** @returns {any[]} */ querySelectorAll() { return []; }
  /** @param {...any} cs */ append(...cs) { this.children.push(...cs); }
  setAttribute() {}
  /** @param {string} type @param {any} fn */ addEventListener(type, fn) { if (type === 'click') this.on = fn; }
  set textContent(v) { this.children = [{ text: v }]; }
  /** @type {string} */ get textContent() { return this.children.map((c) => c.text ?? c.textContent).join(''); }
  /** @returns {El[]} */ get all() { return this.children.flatMap((c) => (c instanceof El ? [c, ...c.all] : [])); }
}
Object.assign(globalThis, { Node, document: { createElement: () => new El(), createTextNode: (/** @type {string} */ text) => ({ text }), documentElement: { lang: 'en' } } });
const { pluginActions, removalWords } = await import('../../src/ui/screens/plugins.js');
const { ending } = await import('../../src/ui/screens/plugin-install.js');
const { renderProvider } = await import('../../src/ui/screens/provider.js');
const { createLlm } = await import('../../src/core/llm/service.js');

/** A host with a third party's code plugin, annai's own and a skill installed and running, and what the screens did, in order. */
async function kit() {
  const k = await hostKit();
  await k.host.install(codePlugin('tide-clock', 'return () => {};'), { source: 'url', url: 'https://tides.example/annai-plugin.json' });
  await k.host.install(codePlugin('own-clock', 'return () => {};'), { source: 'official' });
  await k.host.install(files({ 'SKILL.md': SKILL }), { source: 'file' });
  for (const id of ['tide-clock', 'own-clock', 'tide-pools']) await k.host.start(id);
  /** @type {any[]} */
  const did = [];
  const ctx = { plugins: k.host, notices: { card: (/** @type {any} */ c) => did.push(c.title), toast() {} }, render: () => did.push('drawn'), go: (/** @type {string} */ to) => did.push(to),
    updates: { restart: () => did.push(`restart, running: ${[...k.host.active.keys()].sort().join()}`) } };
  /** Taps a button of a plugin's row, twice where it asks again. @param {string} id @param {string} label */
  const tap = async (id, label) => {
    const row = (await k.host.describe()).find((r) => r.id === id);
    const b = /** @type {any} */ (pluginActions(ctx, row)).all.find((/** @type {El} */ x) => x.on && x.textContent.startsWith(label));
    await b.on();
    if (label === 'Remove') await b.on();
  };
  return { ...k, ctx, did, tap };
}

test("turning off or removing a third party's plugin whose code ran restarts annai once that has landed; annai's own, a skill, and one whose code didn't run since annai started don't", async () => {
  const k = await kit();
  await k.tap('tide-clock', 'Turn off');
  assert.deepEqual(k.did.splice(0), ['restart, running: own-clock,tide-pools', 'drawn']);
  // The restart called off, its code still runs: removing it asks again.
  await k.tap('tide-clock', 'Remove');
  assert.deepEqual(k.did.splice(0), ['#/plugins', 'restart, running: own-clock,tide-pools']);
  assert.equal((await k.host.installed())['tide-clock'], undefined);
  for (const id of ['own-clock', 'tide-pools']) {
    await k.tap(id, 'Turn off');
    await k.tap(id, 'Turn on');
    await k.tap(id, 'Remove');
    assert.deepEqual(k.did.splice(0), ['drawn', 'drawn', '#/plugins'], id);
  }
  // annai started again with one that is off: nothing of its code runs.
  const other = await kit();
  await other.host.setEnabled('tide-clock', false);
  const next = other.relaunch();
  await next.startInstalled();
  assert.deepEqual([next.outlives('tide-clock'), next.outlives('own-clock'), other.host.outlives('tide-clock')], [false, false, true]);
});

test('a Remove that fails restarts nothing: the plugin runs on; turned on again, one that ran before restarts nothing either', async () => {
  const k = await kit();
  refuseOnce(k.ws, 'deleteFile');
  await k.tap('tide-clock', 'Remove');
  assert.deepEqual([k.did.splice(0).at(-1), k.host.active.has('tide-clock')], ['#/plugins', true]);
  await k.host.setEnabled('tide-clock', false);
  await k.tap('tide-clock', 'Turn on');
  assert.deepEqual([k.did, k.host.active.has('tide-clock')], [['drawn'], true]);
  // Removing one of two providers leaves the plugin running: no restart.
  await ending(k.ctx, 'tide-clock', async () => {});
  assert.deepEqual(k.did, ['drawn']);
});

test("Plugins says so before the tap, on the third party's whose code ran alone", async () => {
  const k = await kit();
  const told = await removalWords(k.ctx, await k.host.describe());
  const says = 'Once it is turned off or removed, annai restarts: only that ends its code.';
  assert.deepEqual(['tide-clock', 'own-clock', 'tide-pools'].map((id) => told.get(id)?.lines), [[says], [], []]);
  // Off, its code still running until annai starts again (the restart called off, or switched off after crashes): only Remove is left to bring it.
  const off = ['annai restarts once it is removed: only that ends its code.'];
  await k.host.setEnabled('tide-clock', false);
  assert.deepEqual((await removalWords(k.ctx, await k.host.describe())).get('tide-clock')?.lines, off);
  await k.host.setEnabled('tide-clock', true);
  await k.host.start('tide-clock');
  k.host.registry.isDisabled = (/** @type {string} */ id) => id === 'tide-clock';
  assert.deepEqual((await removalWords(k.ctx, await k.host.describe())).get('tide-clock')?.lines, off);
});

test("a third party's code that ran, replaced by a package without code, waits for annai's next start to end; annai's own doesn't", async () => {
  const k = await kit();
  const bare = (/** @type {string} */ id) => files({ 'annai-plugin.json': JSON.stringify({ id, name: id, version: '2.0.0', api: 1 }) });
  await k.host.install(bare('tide-clock'), { source: 'url', url: 'https://tides.example/annai-plugin.json' });
  await k.host.install(bare('own-clock'), { source: 'official' });
  assert.deepEqual(['tide-clock', 'own-clock'].map((id) => k.host.needsRestart(id)), [true, false]);
});

/** A model service with a third party's provider plugin installed and running. */
async function tideLlm() {
  const k = await hostKit();
  const type = "return annai.providers.register({ type: 'type-tide', name: 'Tide', run: async function* () {} });";
  const provider = { baseUrl: 'https://llm.tides.example/v1', key: 'required', abilities: { chat: { kind: 'chat', type: 'type-tide' } } };
  await k.host.install(codePlugin('tide-llm', type, { provides: { 'endpoint-type': ['type-tide'] }, provider }), { source: 'url', url: 'https://tides.example/annai-plugin.json' });
  await k.host.start('tide-llm');
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: async () => new Response('no', { status: 404 }) });
  await llm.ready;
  return { ...k, llm };
}

test("a Remove provider or Remove key that fails says why beside its own button, where the tap was", async () => {
  const k = await tideLlm();
  const id = await k.llm.addProvider('tide-llm', { key: 'made-up-key-one', roles: null });
  const refuse = async () => { throw new Error('The phone could not write it.'); };
  const llm = Object.assign(Object.create(k.llm), { removeProvider: refuse, reconnect: refuse });
  const screen = /** @type {any} */ (await renderProvider({ llm, ws: k.ws, plugins: k.host, store: k.store, registry: k.registry, notices: { toast() {}, card() {} }, render() {}, go() {} }, id));
  for (const [label, near] of [['Remove provider', 'Removes its key'], ['Remove key', 'API key']]) {
    const b = screen.all.find((/** @type {El} */ x) => x.on && x.textContent.startsWith(label));
    const panel = () => screen.all.findLast((/** @type {El} */ x) => x.all.includes(b) && x.textContent.includes(near)).textContent;
    assert.doesNotMatch(panel(), /could not write/, label);
    await b.on();
    await b.on();
    assert.match(panel(), /The phone could not write it\./, label);
  }
});

test("Remove provider restarts annai only where it takes the plugin with it: one of two providers of a plugin that has stopped restarts nothing", async () => {
  const { llm, ...k } = await tideLlm();
  const two = [await llm.addProvider('tide-llm', { key: 'made-up-key-one', roles: null }), await llm.addProvider('tide-llm', { key: 'made-up-key-two', roles: null })];
  await k.host.stop('tide-llm'); // as three crashes in a row leave it: on, and not running
  /** @type {string[]} */
  const did = [];
  const ctx = { llm, plugins: k.host, store: k.store, notices: { toast() {}, card() {} }, render() {}, go: (/** @type {string} */ to) => did.push(to), updates: { restart: () => did.push('restart') } };
  const remove = async (/** @type {string} */ id) => {
    const b = /** @type {any} */ ((await renderProvider(ctx, id)).all.find((/** @type {El} */ x) => x.on && x.textContent.startsWith('Remove provider')));
    await b.on();
    await b.on();
  };
  const saysSo = async (/** @type {string} */ id) => (await renderProvider(ctx, id)).textContent.includes("annai then restarts: only that ends the plugin's code.");
  assert.equal(await saysSo(two[0]), false, 'the other provider keeps the plugin');
  await remove(two[0]);
  assert.deepEqual(did.splice(0), ['#/models']);
  assert.equal(await saysSo(two[1]), true, 'said before the tap');
  await remove(two[1]);
  assert.deepEqual([did, (await k.host.installed())['tide-llm']], [['#/models', 'restart'], undefined]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, ensureBaseScopes, SYS_PLUGINS } from '../../src/core/scopes.js';
import { Registry } from '../../src/core/registry.js';
import { PluginHost } from '../../src/core/plugins.js';
import { sha256Hex } from '../../src/core/hash.js';
import { utf8 } from '../../src/core/bytes.js';
import { ensureType, officialUpdates, updateOfficial, installOfficial } from '../../src/core/llm/official.js';
import { offerCard, applyUpdates, checkPlugins, knownUpdates } from '../../src/ui/plugin-updates.js';
import { addressUpdates, updateFromAddress } from '../../src/core/package-updates.js';
import { pruneable, addFromCatalog } from '../../src/core/requires.js';
import { fetchPackage } from '../../src/core/packages.js';
import { SKILL, hostKit, refuseOnce } from './package-kit.js';
import { PROTO, PROVIDER, site as catalogOf } from './provider-kit.js';
import { StorageFullError } from '../../src/core/errors.js';
import { QUIET_MS } from '../../src/core/answer.js';
import { messageOf } from '../../src/ui/dom.js';
import { setWords } from '../../src/core/l10n.js';
import { dead, watch, turns } from './dead-kit.js';
import { Updates } from '../../src/ui/updates.js';

const root = new URL('../../', import.meta.url);

/**
 * A fetch serving this repository's catalog and plugin files; with `bump`, the scripted model's
 * manifest and catalog entry carry the next patch version, as if annai had shipped a new version; with `revise`, its code is another
 * file at the same version, as if annai had changed it without a new version.
 */
/** The scripted model's shipped version, and the next patch version. */
const NOW = JSON.parse(await readFile(new URL('plugins-official/scripted-model/annai-plugin.json', root), 'utf8')).version;
const NEXT = NOW.replace(/\d+$/, (/** @type {string} */ n) => String(Number(n) + 1));

async function repo({ bump = false, revise = false } = {}) {
  const manifest = JSON.parse(await readFile(new URL('plugins-official/scripted-model/annai-plugin.json', root), 'utf8'));
  const bumped = utf8(JSON.stringify({ ...manifest, version: NEXT }, null, 2) + '\n');
  const revised = utf8(`${await readFile(new URL('plugins-official/scripted-model/index.js', root), 'utf8')}\n// revised\n`);
  const catalog = JSON.parse(await readFile(new URL('catalog/plugins.json', root), 'utf8'));
  const entry = catalog.plugins.find((/** @type {any} */ p) => p.id === 'scripted-model');
  if (bump) {
    entry.version = NEXT;
    entry.files['annai-plugin.json'] = await sha256Hex(bumped);
  }
  if (revise) entry.files['index.js'] = await sha256Hex(revised);
  return async (/** @type {any} */ url) => {
    const path = new URL(String(url), 'http://annai.test').pathname;
    if (path === '/catalog/plugins.json') return new Response(JSON.stringify(catalog));
    if (bump && path === '/plugins-official/scripted-model/annai-plugin.json') return new Response(/** @type {any} */ (bumped));
    if (revise && path === '/plugins-official/scripted-model/index.js') return new Response(/** @type {any} */ (revised));
    try {
      return new Response(/** @type {any} */ (new Uint8Array(await readFile(new URL(`.${path}`, root)))));
    } catch {
      return new Response('not found', { status: 404 });
    }
  };
}

/** Every update known after a check of both kinds. @param {any} host @param {any} env */
const pluginUpdates = async (host, env) => (await checkPlugins(host, env)).found;

/** Looks, and offers what it found on one card, as annai does at start (Updates.start). @param {any} ctx @param {any} env */
async function offerPluginUpdates(ctx, env) {
  const updates = await pluginUpdates(ctx.plugins, env);
  if (updates.length) offerCard(ctx, updates, env);
  return updates;
}

async function setup() {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  const importModule = async (/** @type {string} */ url) => {
    const m = /^\/plugins\/([^/]+)\/(.+)$/.exec(url);
    if (!m) return import(url);
    const code = await ws.readText(SYS_PLUGINS, `/${decodeURIComponent(m[1])}/${m[2]}`);
    return import(`data:text/javascript;base64,${Buffer.from(code ?? '').toString('base64')}`);
  };
  return { ws, registry, importModule, host: new PluginHost({ registry, workspace: ws, importModule }) };
}

/** The card left on the screen while something else happened: its Update, tapped, and what was asked for and said. @param {any} host @param {any} env found with @param {() => Promise<unknown>} meanwhile @param {any} [then] the env at the tap */
async function tappedLate(host, env, meanwhile, then = env) {
  /** @type {any[]} */
  const cards = [];
  /** @type {string[]} */
  const toasts = [];
  /** @type {string[]} */
  const asked = [];
  const ctx = { plugins: host, notices: { card: (/** @type {any} */ c) => { cards.push(c); return () => {}; }, toast: (/** @type {string} */ t) => toasts.push(t) } };
  const found = (await checkPlugins(host, env)).found;
  assert.ok(found.length);
  /** @type {() => void} */
  let done = () => {};
  const applied = new Promise((r) => { done = () => r(undefined); });
  offerCard(ctx, found, { ...then, fetch: async (/** @type {any} */ url, /** @type {any} */ init) => { asked.push(String(url)); return then.fetch(url, init); }, reload: () => {}, applied: done });
  await meanwhile();
  cards[0].actions[0].run();
  await applied;
  return { cards: cards.slice(1), toasts, asked };
}

test("the card's Update applies the offers that still stand, not the ones it was drawn with: a plugin removed since stays removed, one updated from its own page isn't fetched again, and a newer version found since is the one that goes in (sound-start 8.1)", async () => {
  const removed = await setup();
  await ensureType(removed.host, 'scripted', { fetch: await repo() });
  const r = await tappedLate(removed.host, { fetch: await repo({ bump: true }) }, () => removed.host.uninstall('scripted-model'));
  assert.deepEqual([Object.keys(await removed.host.installed()), r.asked, r.cards, r.toasts], [[], [], [], []]);

  const updated = await setup();
  await ensureType(updated.host, 'scripted', { fetch: await repo() });
  const bumped = await repo({ bump: true });
  const u = await tappedLate(updated.host, { fetch: bumped }, async () => {
    const [mine] = await knownUpdates(updated.host);
    await applyUpdates({ plugins: updated.host, notices: { card: () => () => {}, toast: () => {} } }, [mine], { fetch: bumped, reload: () => {} });
  });
  assert.deepEqual([u.asked, u.cards], [[], []], 'no second download, and no second card to restart');

  // annai's site moves on under the card: the files its version named are gone, and Check now found the newer one, which draws no card.
  const moved = await setup();
  await ensureType(moved.host, 'scripted', { fetch: await repo() });
  const newer = await repo({ revise: true });
  const m = await tappedLate(moved.host, { fetch: bumped }, () => checkPlugins(moved.host, { fetch: newer }), { fetch: newer });
  assert.deepEqual(m.cards.map((c) => c.title), ['Restart annai to use the new versions']);
  assert.match(String(await moved.ws.readText(SYS_PLUGINS, '/scripted-model/index.js')), /\/\/ revised/);

  // An update of another plugin that Check now found meanwhile isn't on the card, so its tap leaves that one alone.
  const two = await setup();
  await ensureType(two.host, 'scripted', { fetch: await repo() });
  let served = SKILL;
  const get = async () => new Response(served);
  await two.host.install(await fetchPackage(ADDR, { fetch: get }), { source: 'url', url: ADDR });
  await tappedLate(two.host, { fetch: bumped, addressFetch: get }, async () => {
    served = SKILL.replace('version: "1.2"', 'version: "1.3"');
    assert.equal((await checkPlugins(two.host, { fetch: bumped, addressFetch: get })).found.length, 2);
  });
  const now = await two.host.installed();
  assert.deepEqual([now['scripted-model'].version, now['tide-pools'].version], [NEXT, '1.2.0']);
});

test("official plugins whose catalog version differs are offered; others aren't (spec §5.3)", async () => {
  const { host } = await setup();
  await ensureType(host, 'scripted', { fetch: await repo() });
  assert.deepEqual(await officialUpdates(host, { fetch: await repo() }), []);
  const updates = await officialUpdates(host, { fetch: await repo({ bump: true }) });
  assert.deepEqual(updates.map((u) => [u.id, u.installed, u.available]), [['scripted-model', NOW, NEXT]]);
});

test('updating: old code that already ran needs a restart; code that never ran starts now; the on/off choice is kept', async () => {
  const { host, ws, importModule } = await setup();
  await ensureType(host, 'scripted', { fetch: await repo() });
  const [u] = await officialUpdates(host, { fetch: await repo({ bump: true }) });
  assert.equal(await updateOfficial(host, u.entry, { fetch: await repo({ bump: true }) }), 'restart');
  assert.equal((await host.installed())['scripted-model'].version, NEXT);
  assert.deepEqual(await officialUpdates(host, { fetch: await repo({ bump: true }) }), []);

  const fresh = await setup();
  await ensureType(fresh.host, 'scripted', { fetch: await repo() });
  await fresh.host.setEnabled('scripted-model', false);
  const later = new PluginHost({ registry: new Registry(), workspace: fresh.ws, importModule: fresh.importModule });
  const [v] = await officialUpdates(later, { fetch: await repo({ bump: true }) });
  assert.equal(await updateOfficial(later, v.entry, { fetch: await repo({ bump: true }) }), 'started');
  assert.equal((await later.installed())['scripted-model'].enabled, false, 'a plugin the user turned off stays off');
  void ws; void importModule;
});

test('the card offers updates, applies them on Update, and offers a restart; offline it stays quiet', async () => {
  const { host } = await setup();
  await ensureType(host, 'scripted', { fetch: await repo() });
  /** @type {any[]} */
  const cards = [];
  /** @type {string[]} */
  const toasts = [];
  let reloaded = false;
  const ctx = { plugins: host, notices: { card: (/** @type {any} */ c) => { cards.push(c); return () => {}; }, toast: (/** @type {string} */ t) => toasts.push(t) } };
  const env = { fetch: await repo({ bump: true }), reload: () => { reloaded = true; } };
  const offered = await offerPluginUpdates(ctx, env);
  assert.equal(offered.length, 1);
  assert.equal(cards[0].title, 'Plugin updates are ready');
  assert.ok(cards[0].body.includes(`Scripted model ${NOW} → ${NEXT}`), cards[0].body);
  // Updating stops the running version, so the cards say so (spec §5.3).
  assert.match(cards[0].body, /off until annai restarts/);
  // It says how many went through: Update's button reads it ("Updated", or back when none did).
  assert.equal(await applyUpdates(ctx, offered, env), 1);
  assert.equal(cards[1].title, 'Restart annai to use the new versions');
  assert.equal(cards[1].tone, 'warn');
  assert.match(cards[1].body, /Until then, Scripted model can't be used\./);
  cards[1].actions[0].run();
  assert.equal(reloaded, true);
  assert.deepEqual(await offerPluginUpdates(ctx, { fetch: async () => { throw new TypeError('offline'); } }), []);
  assert.equal(cards.length, 2);
});

test("two updates that fail with words of their own (no stop) each end as a sentence on the card, so one plugin's error doesn't run into the next name", async () => {
  // A host whose every call throws a raw error, as a failed import of a plugin's module does: its message has no stop of its own.
  const host = new Proxy({}, { get: () => () => { throw new Error('boom'); } });
  /** @type {any[]} */
  const cards = [];
  const ctx = { plugins: host, notices: { card: (/** @type {any} */ c) => { cards.push(c); return () => {}; }, toast: () => {} } };
  const fail = async () => { throw new Error('boom'); };
  const updates = /** @type {any} */ ([{ id: 'a', name: 'Tide pools', url: 'https://x.example/a', added: null }, { id: 'b', name: 'Rock pools', url: 'https://x.example/b', added: null }]);
  assert.equal(await applyUpdates(/** @type {any} */ (ctx), updates, /** @type {any} */ ({ addressFetch: fail, fetch: fail })), 0);
  assert.equal(cards[0].title, "Some plugins weren't updated");
  assert.equal(cards[0].body, 'Tide pools: boom. Rock pools: boom.');
});

const ADDR = 'https://trails.example/tide-pools/SKILL.md';

test('a package from an address is checked there, offered when it changed, and changes only on Update (spec §5.3)', async () => {
  let served = SKILL;
  const get = async (/** @type {string} */ url) => (url === ADDR ? new Response(served) : new Response('', { status: 404 }));
  const { host, registry } = await hostKit();
  await host.install(await fetchPackage(ADDR, { fetch: get }), { source: 'url', url: ADDR });
  await host.start('tide-pools');
  assert.deepEqual(await addressUpdates(host, { fetch: get }), []);
  served = SKILL.replace('version: "1.2"', 'version: "1.3"').replace('# Tide pools', '# Tide pools, new');
  const offers = await pluginUpdates(host, { addressFetch: get, fetch: async () => new Response(JSON.stringify({ plugins: [] })) });
  assert.deepEqual(offers.map((u) => [u.id, u.installed, u.available, u.url]), [['tide-pools', '1.2.0', '1.3.0', ADDR]]);
  const skill = () => registry.list('skill').find((s) => s.name === 'tide-pools');
  assert.match(await skill().text(), /^# Tide pools\n/);
  /** @type {any[]} */
  const said = [];
  await applyUpdates({ plugins: host, notices: { card: (/** @type {any} */ c) => said.push(c.title), toast: (/** @type {string} */ t) => said.push(t) } }, offers, { addressFetch: get, reload: () => {} });
  assert.deepEqual(said, ['Plugins updated.']);
  assert.match(await skill().text(), /^# Tide pools, new/);
  assert.equal((await host.installed())['tide-pools'].version, '1.3.0');
});

test('a changed skill with the same version is offered as changed', async () => {
  let served = SKILL;
  const get = async () => new Response(served);
  const { host } = await hostKit();
  await host.install(await fetchPackage(ADDR, { fetch: get }), { source: 'url', url: ADDR });
  served = SKILL.replace('# Tide pools', '# Tide pools, reworded');
  const [u] = await addressUpdates(host, { fetch: get });
  assert.deepEqual([u.installed, u.available, u.changed], ['1.2.0', '1.2.0', true]);
});

test('an address that is offline, broken or now holds another package offers nothing; Update says why; an off package stays off', async () => {
  let answer = /** @type {() => Promise<Response>} */ (async () => new Response(SKILL));
  const get = () => answer();
  const { host } = await hostKit();
  await host.install(await fetchPackage(ADDR, { fetch: get }), { source: 'url', url: ADDR });
  answer = async () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual(await addressUpdates(host, { fetch: get }), []);
  answer = async () => new Response('---\nbroken');
  assert.deepEqual(await addressUpdates(host, { fetch: get }), []);
  answer = async () => new Response(SKILL.replace('name: tide-pools', 'name: other-skill'));
  assert.deepEqual(await addressUpdates(host, { fetch: get }), []);
  await assert.rejects(updateFromAddress(host, 'tide-pools', { fetch: get }), /now holds another package \(other-skill\)/);
  answer = async () => new Response(SKILL.replace('version: "1.2"', 'version: "2"'));
  await host.setEnabled('tide-pools', false);
  assert.equal(await updateFromAddress(host, 'tide-pools', { fetch: get }), 'started');
  const s = (await host.installed())['tide-pools'];
  assert.deepEqual([s.version, s.enabled], ['2.0.0', false]);
});

// The coordinator's second security finding (milestone 8a): an update from an address that brings
// new parts asks first, listing them; new code asks with the install screen's full-trust words.
const KIT_ADDR = 'https://trails.example/kit/annai-plugin.json';
/** A served package: its manifest, plus each file it names, at KIT_ADDR's folder (or addr's). @param {any} manifest @param {Record<string, string>} more @param {string} [addr] */
const kitSite = (manifest, more, addr = KIT_ADDR) => async (/** @type {string} */ url) => {
  if (url === addr) return new Response(JSON.stringify(manifest));
  const name = url.slice(addr.length - 'annai-plugin.json'.length);
  return name in more ? new Response(more[name]) : new Response('', { status: 404 });
};
const KIT_V1 = { id: 'kit', name: 'Kit', version: '1.0.0', api: 1, skills: ['skills/trail-safety'] };
const SAFETY = { 'skills/trail-safety/SKILL.md': '---\nname: trail-safety\ndescription: Before a hike, what to check.\n---\nCarry water.' };
const fakeNotices = () => {
  /** @type {any[]} */
  const cards = [];
  /** @type {string[]} */
  const toasts = [];
  return { cards, toasts, card: (/** @type {any} */ c) => { cards.push(c); return () => {}; }, toast: (/** @type {string} */ t) => toasts.push(t) };
};

test('a package without code whose update adds code asks with the full-trust words, and changes nothing until the user agrees', async () => {
  let site = kitSite(KIT_V1, SAFETY);
  const get = (/** @type {string} */ url) => site(url);
  const { host } = await hostKit();
  await host.install(await fetchPackage(KIT_ADDR, { fetch: get }), { source: 'url', url: KIT_ADDR });
  await host.start('kit');
  site = kitSite({ ...KIT_V1, version: '1.1.0', entry: 'index.js' }, { ...SAFETY, 'index.js': 'export function activate() {}' });
  const offers = await pluginUpdates(host, { addressFetch: get, fetch: async () => new Response(JSON.stringify({ plugins: [] })) });
  assert.equal(offers[0].added?.code, true);
  const notices = fakeNotices();
  await host.ws.store.tx(['secrets'], 'readwrite', (/** @type {any} */ t) => t.putSecret('plugin:web:jina', 'jina-key-0123456789'));
  await applyUpdates({ plugins: host, notices }, offers, { addressFetch: get, reload: () => {} });
  assert.equal((await host.installed()).kit.version, '1.0.0');
  assert.deepEqual(notices.toasts, []);
  const [ask] = notices.cards;
  assert.match(ask.body, /Code that runs in annai/);
  assert.match(ask.body, /This plugin gets full access to your trips and API keys\. It can read every key saved in annai and send it anywhere: now your keys for Jina\./, 'whose keys, by name (fixes-ui 15)');
  assert.doesNotMatch(ask.body, /jina-key/, 'never a key');
  assert.deepEqual(ask.actions.map((/** @type {any} */ a) => a.label), ['Update anyway', 'Not now']);
  await ask.actions[0].run();
  assert.equal((await host.installed()).kit.version, '1.1.0');
});

test('an update from an address that adds a skill lists it before anything changes', async () => {
  let site = kitSite(KIT_V1, SAFETY);
  const get = (/** @type {string} */ url) => site(url);
  const { host } = await hostKit();
  await host.install(await fetchPackage(KIT_ADDR, { fetch: get }), { source: 'url', url: KIT_ADDR });
  site = kitSite({ ...KIT_V1, version: '1.1.0', skills: ['skills/trail-safety', 'skills/trail-maps'] },
    { ...SAFETY, 'skills/trail-maps/SKILL.md': '---\nname: trail-maps\ndescription: Reading a trail map.\n---\nNorth is up.' });
  const offers = await addressUpdates(host, { fetch: get });
  const notices = fakeNotices();
  await applyUpdates({ plugins: host, notices }, offers, { addressFetch: get, reload: () => {} });
  assert.equal((await host.installed()).kit.version, '1.0.0');
  assert.match(notices.cards[0].body, /Skill "trail-maps": Reading a trail map\./);
  assert.doesNotMatch(notices.cards[0].body, /full access/);
  await assert.rejects(updateFromAddress(host, 'kit', { fetch: get }), /adds parts you haven't agreed to/);
});

test('an update from an address with nothing new is applied as before', async () => {
  let site = kitSite(KIT_V1, SAFETY);
  const get = (/** @type {string} */ url) => site(url);
  const { host } = await hostKit();
  await host.install(await fetchPackage(KIT_ADDR, { fetch: get }), { source: 'url', url: KIT_ADDR });
  site = kitSite({ ...KIT_V1, version: '1.0.1' }, { 'skills/trail-safety/SKILL.md': SAFETY['skills/trail-safety/SKILL.md'].replace('Carry water.', 'Carry more water.') });
  const notices = fakeNotices();
  await applyUpdates({ plugins: host, notices }, await addressUpdates(host, { fetch: get }), { addressFetch: get, reload: () => {} });
  assert.deepEqual([notices.cards.length, notices.toasts], [0, ['Plugins updated.']]);
  assert.equal((await host.installed()).kit.version, '1.0.1');
});

/** A provider description at an address. @param {string} baseUrl */
const LLM = (baseUrl) => ({ baseUrl, key: 'required', abilities: { chat: { kind: 'chat', type: 'scripted' } } });

test('an update from an address whose provider sends keys to a new origin asks first, and changes nothing until agreed (decision 11)', async () => {
  let site = kitSite({ ...KIT_V1, provider: LLM('https://llm.trails.example/v1') }, SAFETY);
  const get = (/** @type {string} */ url) => site(url);
  const { host } = await hostKit();
  await host.install(await fetchPackage(KIT_ADDR, { fetch: get }), { source: 'url', url: KIT_ADDR });
  site = kitSite({ ...KIT_V1, version: '1.1.0', provider: LLM('http://localhost:9931/v1') }, SAFETY);
  const offers = await addressUpdates(host, { fetch: get });
  assert.deepEqual(offers[0].added.origins, ['http://localhost:9931']);
  const notices = fakeNotices();
  await applyUpdates({ plugins: host, notices }, offers, { addressFetch: get, reload: () => {} });
  assert.equal((await host.installed()).kit.version, '1.0.0');
  const [ask] = notices.cards;
  assert.match(ask.body, /now sends what you and Shiori say, your trips' details and any key you give it to http:\/\/localhost:9931/);
  assert.doesNotMatch(ask.body, /full access/);
  // The screen names what it adds (shown); the log's English says that it adds parts.
  await assert.rejects(updateFromAddress(host, 'kit', { fetch: get }), (/** @type {any} */ e) => /haven't agreed to: a provider that sends keys to http:\/\/localhost:9931/.test(e.shown) && /haven't agreed to\. /.test(e.message));
  await ask.actions[0].run();
  assert.equal((await host.installed()).kit.version, '1.1.0');
  assert.deepEqual((await host.installed()).kit.origins, ['http://localhost:9931']);
});

test('an update from an address that now requires one of annai\'s plugins installs it on Update, from annai\'s catalog', async () => {
  let site = kitSite({ ...KIT_V1, provider: LLM('https://llm.trails.example/v1') }, SAFETY);
  const get = (/** @type {string} */ url) => site(url);
  const { host, registry } = await hostKit();
  await host.install(await fetchPackage(KIT_ADDR, { fetch: get }), { source: 'url', url: KIT_ADDR });
  site = kitSite({ ...KIT_V1, version: '1.0.1', provider: LLM('https://llm.trails.example/v1'), requires: [{ id: 'scripted-model', version: '^0' }] }, SAFETY);
  const notices = fakeNotices();
  await applyUpdates({ plugins: host, notices }, await addressUpdates(host, { fetch: get }), { addressFetch: get, fetch: await repo(), reload: () => {} });
  assert.deepEqual(notices.toasts, ['Plugins updated.']);
  assert.equal((await host.installed())['scripted-model']?.source, 'official');
  assert.ok(registry.list('endpoint-type').some((t) => t.type === 'scripted'));
  // Offline, nothing changes, and the words say why.
  site = kitSite({ ...KIT_V1, version: '1.0.2', provider: LLM('https://llm.trails.example/v1'), requires: [{ id: 'storage-webdav', version: '^0' }] }, SAFETY);
  await assert.rejects(updateFromAddress(host, 'kit', { fetch: get, official: { fetch: async () => { throw new TypeError('Failed to fetch'); } } }), /couldn't be loaded/);
  assert.equal((await host.installed()).kit.version, '1.0.1');
});

/** Kit's record, each of its files' paths and hashes, and whether it runs: what an update that fails must leave. @param {any} host @param {any} ws */
const kitNow = async (host, ws) => [(await host.installed()).kit, (await ws.list(SYS_PLUGINS, '/kit/')).map((/** @type {any} */ f) => [f.path, f.hash]), host.active.has('kit')];

/**
 * Kit 1.0.0 installed from KIT_ADDR and started, and the site now serving 1.0.1 with `next` in its manifest (and `more` files): the update that
 * can be asked. @param {any} next @param {Record<string, string>} [more]
 */
async function kitThenUpdate(next, more = {}) {
  let site = kitSite({ ...KIT_V1, provider: LLM('https://llm.trails.example/v1') }, SAFETY);
  const get = (/** @type {string} */ url) => site(url);
  const k = await hostKit();
  await k.host.install(await fetchPackage(KIT_ADDR, { fetch: get }), { source: 'url', url: KIT_ADDR });
  await k.host.start('kit');
  site = kitSite({ ...KIT_V1, version: '1.0.1', provider: LLM('https://llm.trails.example/v1'), ...next }, { ...SAFETY, ...more });
  const [offer] = await addressUpdates(k.host, { fetch: get });
  return { ...k, get, update: (/** @type {any} */ official) => updateFromAddress(k.host, 'kit', { fetch: get, agreed: offer.added, official }) };
}

/** annai's catalog with one plugin, probe-req, whose activate() has body: a requirement that starts, or doesn't. @param {string} body */
async function probeReq(body) {
  const files = new Map([
    ['annai-plugin.json', utf8(JSON.stringify({ id: 'probe-req', name: 'Probe req', version: '1.0.0', api: 1, entry: 'index.js' }))],
    ['index.js', utf8(`export function activate(annai) { ${body} }`)],
  ]);
  const base = 'https://annai.test';
  return {
    base, fetch: async (/** @type {string} */ url) => { const f = files.get(String(url).replace(`${base}/plugins-official/probe-req/`, '')); return f ? new Response(/** @type {any} */ (f)) : new Response('not found', { status: 404 }); },
    catalog: [{ id: 'probe-req', name: 'Probe req', version: '1.0.0', kind: 'plugin', provides: {}, files: Object.fromEntries(await Promise.all([...files].map(async ([n, b]) => [n, await sha256Hex(b)]))) }],
  };
}

// An update's requirements are installed and started first, all of them or none; its own write is an installed package's, which can't be taken back, so nothing is undone around
// it: a refused write leaves the plugin as it was and the requirement installed and running, and Update again finishes both (plugin-fail-next, the design check's route B2;
// round 2 took the requirement out again after the refused write, and a store as full for that as for the write could refuse that too).
test("an update from an address that now requires one of annai's plugins, its own write refused by the store, leaves the plugin as it was and running and the requirement installed and running, none taken out; Update again finishes both (plugin-fail-next)", async () => {
  const k = await kitThenUpdate({ requires: [{ id: 'scripted-model', version: '^0' }] });
  const was = await kitNow(k.host, k.ws);
  assert.equal(was[2], true);
  refuseOnce(k.ws, 'putFile', (/** @type {any} */ entry) => entry.path.startsWith('/kit/'));
  await assert.rejects(k.update({ fetch: await repo() }), StorageFullError);
  assert.deepEqual([Object.keys(await k.host.installed()).sort(), await kitNow(k.host, k.ws), k.host.active.has('scripted-model'), k.host.registry.list('endpoint-type').some((t) => t.type === 'scripted')], [['kit', 'scripted-model'], was, true, true]);
  assert.deepEqual([(await k.log()).filter((e) => e.type === 'plugin.remove').length, await pruneable(k.host, new Set())], [0, ['scripted-model']], 'nothing was removed; what no installed plugin requires now is a prune\'s to take');
  assert.equal(await k.update({ fetch: await repo() }), 'started');
  assert.deepEqual([Object.keys(await k.host.installed()).sort(), (await k.host.installed()).kit.version, k.host.active.has('scripted-model'), k.host.registry.list('endpoint-type').some((t) => t.type === 'scripted')], [['kit', 'scripted-model'], '1.0.1', true, true]);
  assert.deepEqual(await pruneable(k.host, new Set()), [], 'the plugin requires it again');
});

// Round 1 passed the update's write to installRequirements as its callback: it landed before the requirement started, so the requirement's failing start took the requirement
// out while the update stayed: kit 1.0.1 stopped, no requirement, and no update offered again (probe A, opus N1, haiku-plugins N1, haiku-srcb F-A).
test("an update from an address whose new requirement fails to start writes nothing: the plugin is as it was and running, the requirement is out, the update is offered again, and tried again both go in (plugin-fail-next, round 2)", async () => {
  const k = await kitThenUpdate({ requires: [{ id: 'probe-req', version: '^1' }] });
  const was = await kitNow(k.host, k.ws);
  assert.equal(was[2], true);
  // The same code both times (code that ran waits for the next start when it changes): it fails while the flag is up.
  const req = await probeReq('if (globalThis.__reqBoom) throw new Error("req boom");');
  const g = /** @type {any} */ (globalThis);
  try {
    g.__reqBoom = true;
    // Beside the updated plugin's name on the card, its requirement's failed start says whose it is (sound-start 8.6).
    await assert.rejects(k.update(req), (e) => messageOf(e) === "Probe req didn't start. Starting failed: req boom.");
    assert.deepEqual([Object.keys(await k.host.installed()), await kitNow(k.host, k.ws), (await addressUpdates(k.host, { fetch: k.get })).map((u) => u.id)], [['kit'], was, ['kit']]);
    g.__reqBoom = false;
    assert.equal(await k.update(req), 'started');
  } finally {
    delete g.__reqBoom;
  }
  assert.deepEqual([Object.keys(await k.host.installed()).sort(), (await k.host.installed()).kit.version, k.host.active.has('probe-req')], [['kit', 'probe-req'], '1.0.1', true]);
});

// The updated plugin's own start comes after its write, as on main: its failing takes nothing out (round 1 took its requirement out too; probe A2, haiku-srcb F-B). It is the
// update's outcome, not its failure: main threw it, and the card said the plugin wasn't updated over the version written (plugin-outcome-next).
test("an update from an address whose own new code fails to start keeps the requirement it brought, running; the update is written and the call returns why it didn't start (plugin-fail-next, round 2; plugin-outcome-next)", async () => {
  const k = await kitThenUpdate({ entry: 'index.js', requires: [{ id: 'probe-req', version: '^1' }] }, { 'index.js': 'export function activate() { throw new Error("kit boom"); }' });
  const how = /** @type {any} */ (await k.update(await probeReq('')));
  assert.equal(messageOf(how.startFailed), 'Starting failed: kit boom.');
  assert.deepEqual([Object.keys(await k.host.installed()).sort(), (await k.host.installed()).kit.version, k.host.active.has('kit'), k.host.active.has('probe-req')], [['kit', 'probe-req'], '1.0.1', false, true]);
});

// With a requirement added, the update turned on a plugin annai switched off after errors (running() with the tap); without one it stayed off (probe P4, haiku-srcb F-C; docs/plugins.md "Updates").
test("an update from an address that adds a requirement does not turn on a plugin annai switched off after errors, as one that adds none does not, and returns the refused start as its outcome (plugin-fail-next, round 2; plugin-outcome-next)", async () => {
  for (const next of [{}, { requires: [{ id: 'scripted-model', version: '^0' }] }]) {
    const k = await kitThenUpdate(next);
    k.host.registry.disable('kit', { kind: 'failed', count: 3 }, 'boom');
    const how = /** @type {any} */ (await k.update({ fetch: await repo() }));
    assert.equal(messageOf(how.startFailed), 'It is switched off after repeated errors.', JSON.stringify(next));
    assert.deepEqual([k.host.registry.isDisabled('kit'), k.host.active.has('kit'), (await k.host.installed()).kit.version, 'requires' in next ? 'scripted-model' in await k.host.installed() : true], [true, false, '1.0.1', true], JSON.stringify(next));
  }
});

const TRAIL_ADDR = 'https://trails.example/trail/annai-plugin.json';
const TRAIL_V1 = { id: 'trail', name: 'Trail', version: '1.0.0', api: 1, skills: ['skills/trail-safety'], requires: [{ id: 'kit', version: '^1' }] };

/**
 * Kit and Trail, two packages of one author (Trail needs Kit ^1), installed from their addresses at 1.0.0 and started; serve(kit, trail, more) changes what the addresses hold
 * (manifest changes of each, and Kit's `more` files), and get is the fetch for both.
 */
async function kitAndTrail() {
  let held = { kit: kitSite(KIT_V1, SAFETY), trail: kitSite(TRAIL_V1, SAFETY, TRAIL_ADDR) };
  const get = (/** @type {string} */ url) => (url.startsWith(TRAIL_ADDR.slice(0, -'annai-plugin.json'.length)) ? held.trail : held.kit)(url);
  const k = await hostKit();
  for (const addr of [KIT_ADDR, TRAIL_ADDR]) await k.host.install(await fetchPackage(addr, { fetch: get }), { source: 'url', url: addr });
  for (const id of ['kit', 'trail']) await k.host.start(id);
  const serve = (/** @type {any} */ kit, /** @type {any} */ trail, /** @type {Record<string, string>} */ more = {}) => {
    held = { kit: kitSite({ ...KIT_V1, ...kit }, { ...SAFETY, ...more }), trail: kitSite({ ...TRAIL_V1, ...trail }, SAFETY, TRAIL_ADDR) };
  };
  return { ...k, get, serve };
}

// main's card said "Some plugins weren't updated: Kit: Starting failed: kit boom." over the new version written (plugin-outcome-next, which closed that entry). A plugin that did start in
// the same tap is updated: the toast says so.
test("Update of a plugin whose new version is written but doesn't start says so on a card of its own, \"Kit was updated, but it didn't start\", whose body ends \"You can turn it on or off, or remove it, in Settings → Plugins.\", with no \"weren't updated\" and, alone, no toast; with one that did start in the same tap the toast says so; Update's button counts each (plugin-outcome-next)", async () => {
  for (const [ids, toasts] of /** @type {[string[], string[]][]} */ ([[['kit'], []], [['kit', 'trail'], ['Plugins updated.']]])) {
    const p = await kitAndTrail();
    // Trail's new version needs nothing: a Kit that won't start would stop an update that needs it, as a requirement that fails to start does.
    p.serve({ version: '1.0.1', entry: 'index.js' }, { version: '1.0.1', requires: [] }, { 'index.js': 'export function activate() { throw new Error("kit boom"); }' });
    const notices = fakeNotices();
    const offers = (await addressUpdates(p.host, { fetch: p.get })).filter((u) => ids.includes(u.id)).map((u) => ({ ...u, agreed: true }));
    const applied = await applyUpdates({ plugins: p.host, notices }, offers, { addressFetch: p.get, fetch: (await catalogOf({})).fetch, reload: () => {} });
    assert.deepEqual([notices.cards.map((c) => [c.title, c.body]), notices.toasts, applied], [[["Kit was updated, but it didn't start", 'Starting failed: kit boom. You can turn it on or off, or remove it, in Settings → Plugins.']], toasts, ids.length], ids.join());
    assert.deepEqual([(await p.host.installed()).kit.version, p.host.active.has('kit'), p.host.active.has('trail')], ['1.0.1', false, true], ids.join());
  }
});

// Each ended as what it was, on its own card: Kit written but not started, Trail refused (its address now holds another package), annai's own plugin waiting for a restart (the
// restart card comes last and replaces the toast) (plugin-outcome-next).
test("one Update tap with mixed results: one written but not started, one refused, one waiting for a restart: each card says its own, the count is the two that went in, and there is no toast", async () => {
  const p = await kitAndTrail();
  await ensureType(p.host, 'scripted', { fetch: await repo() });
  p.serve({ version: '1.0.1', entry: 'index.js' }, { version: '1.0.1' }, { 'index.js': 'export function activate() { throw new Error("kit boom"); }' });
  const env = { addressFetch: p.get, fetch: await repo({ bump: true }), reload: () => {} };
  const found = (await checkPlugins(p.host, env)).found.map((u) => ({ ...u, agreed: true }));
  assert.deepEqual(found.map((u) => u.id), ['kit', 'trail', 'scripted-model']);
  p.serve({ version: '1.0.1', entry: 'index.js' }, { id: 'elsewhere' }, { 'index.js': 'export function activate() { throw new Error("kit boom"); }' });
  const notices = fakeNotices();
  assert.equal(await applyUpdates({ plugins: p.host, notices }, found, env), 2);
  assert.deepEqual([notices.cards.map((c) => [c.title, c.body]), notices.toasts], [[
    ["Kit was updated, but it didn't start", 'Starting failed: kit boom. You can turn it on or off, or remove it, in Settings → Plugins.'],
    ["Some plugins weren't updated", "Trail: The address now holds another package (elsewhere), so it wasn't updated. Remove this one and install that one if you want it."],
    ['Restart annai to use the new versions', "The update is installed and runs the next time annai starts. Until then, Scripted model can't be used."],
  ], []]);
});

// No update is refused for an installed plugin that doesn't accept the new version: annai's own since limits-1, an update from an address and an install over the installed plugin
// since plugin-outcome-next's round 1 (a known limitation in docs/limitations.md, chief's decision C640). A refusal leaves updates that belong together no way in: annai's protocol waited for its providers and
// they for it; and of two plugins of one author, Trail needing Kit ^1 and the author shipping Kit 2.0.0 and Trail 2.0.0 (Kit ^2), Kit was refused for Trail and Trail waited for Kit.
/**
 * annai's own protocol and the two providers that need it, installed; then the protocol's next major and both providers for it, in one release.
 * @param {string} proto the protocol's id: the catalog, and so the offers, are in the order of the ids
 */
async function nextMajor(proto) {
  const { removalWords } = await import('../../src/ui/screens/plugins.js');
  const { host } = await hostKit();
  const release = (/** @type {string} */ major, /** @type {string} */ version) => catalogOf(Object.fromEntries(Object.entries({
    [proto]: PROTO(proto, 'type-a', `${major}.3.0`),
    'p-one': PROVIDER('p-one', [{ id: proto, version: `^${major}` }], ['type-a'], version),
    'p-two': PROVIDER('p-two', [{ id: proto, version: `^${major}` }], ['type-a'], version),
  }).sort(([a], [b]) => (a < b ? -1 : 1))));
  const now = await release('0', '1.0.0');
  for (const id of ['p-one', 'p-two']) await addFromCatalog(host, id, { fetch: now.fetch });
  const next = await release('1', '2.0.0');
  /** One tap on Update, for all that is offered: what it said, what is offered after it, and what Settings → Plugins says p-two needs. */
  const tap = async () => {
    const notices = fakeNotices();
    const n = await applyUpdates({ plugins: host, notices }, /** @type {any} */ (await officialUpdates(host, { fetch: next.fetch })), { fetch: next.fetch, reload: () => {} });
    const told = (await removalWords({ plugins: host }, await host.describe())).get('p-two')?.lines ?? [];
    return { n, cards: notices.cards.map((c) => c.title), left: (await officialUpdates(host, { fetch: next.fetch })).map((u) => u.id), needs: told.filter((l) => l.startsWith('It needs')) };
  };
  return { host, next, tap, versions: async () => Object.fromEntries(Object.entries(await host.installed()).map(([id, x]) => [id, x.version])) };
}

for (const [where, proto] of [['first', 'a-proto'], ['last', 'z-proto']]) {
  test(`annai's own updates that belong together, a protocol's next major and the two providers that need it, go in with one tap, the protocol ${where} in the list (limits-1)`, async () => {
    const { tap, versions } = await nextMajor(proto);
    assert.deepEqual(await tap(), { n: 3, cards: ['Restart annai to use the new versions'], left: [], needs: [] });
    assert.deepEqual(await versions(), { [proto]: '1.3.0', 'p-one': '2.0.0', 'p-two': '2.0.0' });
  });
}

test("the connection drops at the last of annai's updates that belong together: that provider stays, Settings → Plugins says what it needs, and its update, offered again, ends it (limits-1)", async () => {
  const { next, tap, versions } = await nextMajor('a-proto');
  next.failNext('/plugins-official/p-two/annai-plugin.json');
  assert.deepEqual(await tap(), { n: 2, cards: ["Some plugins weren't updated", 'Restart annai to use the new versions'], left: ['p-two'],
    needs: ['It needs Proto type-a ^0, and version 1.3.0 is installed, so it may not work until one of them is updated.'] });
  assert.deepEqual(await tap(), { n: 1, cards: ['Restart annai to use the new versions'], left: [], needs: [] });
  assert.deepEqual(await versions(), { 'a-proto': '1.3.0', 'p-one': '2.0.0', 'p-two': '2.0.0' });
});

// The card lists annai's updates as they were installed, so the protocol, installed as a requirement, comes first: written alone, with the
// connection lost after it, it would leave every provider needing the old major.
test("the connection is lost for good right after the protocol's files came, in the order the card makes: one provider has its new version to go with the new protocol, and the protocol, already in, isn't said to have failed (limits-1)", async () => {
  const { host, next, versions } = await nextMajor('a-proto');
  let lost = false;
  const fetch = async (/** @type {any} */ url) => {
    if (lost) throw new TypeError('Failed to fetch');
    const res = await next.fetch(url);
    if (new URL(String(url), 'http://annai.test').pathname === '/plugins-official/a-proto/index.js') lost = true;
    return res;
  };
  const { found } = await checkPlugins(host, { fetch }, { address: false });
  assert.deepEqual(found.map((u) => u.id), ['a-proto', 'p-one', 'p-two']);
  const notices = fakeNotices();
  assert.equal(await applyUpdates({ plugins: host, notices }, found, { fetch, reload: () => {} }), 2);
  assert.deepEqual(await versions(), { 'a-proto': '1.3.0', 'p-one': '2.0.0', 'p-two': '1.0.0' });
  assert.deepEqual(notices.cards.map((c) => c.title), ["Some plugins weren't updated", 'Restart annai to use the new versions']);
  assert.equal(notices.cards[0].body, "Provider p-two: The plugin couldn't be downloaded. Check the connection and try again.");
});

// A provider has no code of its own: written under the protocol that still runs, it counts as started, and the restart card left it out.
test("a minor update of a protocol and of the two providers that need it: the protocol goes first, and the restart card names all three as not usable until then (limits-1)", async () => {
  const { host } = await hostKit();
  const release = (/** @type {string} */ minor, /** @type {string} */ version) => catalogOf({
    'a-proto': PROTO('a-proto', 'type-a', `0.${minor}.0`),
    'p-one': PROVIDER('p-one', [{ id: 'a-proto', version: '^0' }], ['type-a'], version),
    'p-two': PROVIDER('p-two', [{ id: 'a-proto', version: '^0' }], ['type-a'], version),
  });
  const now = await release('3', '1.0.0');
  for (const id of ['p-one', 'p-two']) await addFromCatalog(host, id, { fetch: now.fetch });
  const next = await release('4', '1.1.0');
  const { found } = await checkPlugins(host, { fetch: next.fetch }, { address: false });
  const notices = fakeNotices();
  assert.equal(await applyUpdates({ plugins: host, notices }, found, { fetch: next.fetch, reload: () => {} }), 3);
  assert.deepEqual(notices.cards.map((c) => [c.title, c.body]), [
    ['Restart annai to use the new versions', "The update is installed and runs the next time annai starts. Until then, Proto type-a, Provider p-one, and Provider p-two can't be used."],
  ]);
});

test("two plugins of one author, Trail needing Kit: Kit's update from its address to a major Trail's range doesn't accept is not refused, so Kit then Trail update both, while Trail alone waits for Kit (plugin-outcome-next, round 1)", async () => {
  const p = await kitAndTrail();
  p.serve({ version: '2.0.0' }, { version: '2.0.0', requires: [{ id: 'kit', version: '^2' }] });
  const official = { fetch: (await catalogOf({})).fetch };
  await assert.rejects(updateFromAddress(p.host, 'trail', { fetch: p.get, official }), /needs kit \^2, and version 1\.0\.0 is installed/);
  assert.equal(await updateFromAddress(p.host, 'kit', { fetch: p.get, official }), 'started');
  assert.equal(await updateFromAddress(p.host, 'trail', { fetch: p.get, official }), 'started');
  assert.deepEqual([(await p.host.installed()).kit.version, (await p.host.installed()).trail.version], ['2.0.0', '2.0.0']);
});

test("the install screen's Install of a file of Kit 2.0.0 over Kit goes through while Trail, installed, needs Kit ^1: a third party's plugin is not held back by what needs it, as on main (plugin-outcome-next, round 1)", async () => {
  const { installPending } = await import('../../src/ui/screens/plugin-install.js');
  const { setPendingPackage } = await import('../../src/ui/plugin-pending.js');
  const p = await kitAndTrail();
  p.serve({ version: '2.0.0' }, {});
  const v2 = await fetchPackage(KIT_ADDR, { fetch: p.get });
  setPendingPackage({ files: v2, pkg: await p.host.inspect(v2), from: { source: 'file', file: 'kit.zip' } });
  const notices = fakeNotices();
  await installPending({ plugins: p.host, notices, go() {} }, [], {});
  assert.deepEqual([notices.cards, notices.toasts, (await p.host.installed()).kit.version], [[], ['Installed Kit.'], '2.0.0']);
});

// A requirement of the update's own is replaced by its next major: its new code waits for annai's next start, with its endpoint type gone until then; main returned 'started',
// so the card said "Plugins updated." (plugin-outcome-next).
test("an update from an address whose new requirement is the next major of a protocol plugin that ran returns 'restart': the requirement is installed, its new code waits, the plugin itself runs", async () => {
  const k = await kitThenUpdate({ requires: [{ id: 'proto-a', version: '^1' }] });
  const old = await catalogOf({ 'proto-a': PROTO('proto-a', 'type-a', '0.3.0') });
  await addFromCatalog(k.host, 'proto-a', { fetch: old.fetch });
  const next = await catalogOf({ 'proto-a': PROTO('proto-a', 'type-a', '1.0.0') });
  assert.equal(await k.update({ fetch: next.fetch }), 'restart');
  assert.deepEqual([(await k.host.installed())['proto-a'].version, k.host.needsRestart('proto-a'), (await k.host.installed()).kit.version, k.host.active.has('kit')], ['1.0.0', true, '1.0.1', true]);
});

// Fix pass 8a-1: a key in a package's address lives in the package's secret, never in installed.json.
const KEY = 'zap1a2b3c4d5e6f7g8h9';
const KEYED = `https://trails.example/s/${KEY}/tide-pools/SKILL.md`;
const SHOWN = 'https://trails.example/s/«key»/tide-pools/SKILL.md';
/** Every text annai keeps: files, log entries and stored content. @param {any} store */
const everything = (store) => store.tx(['files', 'events', 'blobs', 'scopes'], 'readonly', async (/** @type {any} */ t) => {
  const out = [];
  for (const s of await t.listScopes()) out.push(JSON.stringify(await t.listFiles(s.id)), JSON.stringify(await t.listEvents(s.id)));
  for (const b of await t.listBlobs()) out.push(new TextDecoder().decode(new Uint8Array((await t.getBlob(b.hash))?.data ?? new ArrayBuffer(0))));
  return out.join('\n');
});
const addressSecret = (/** @type {any} */ store, id = 'tide-pools') => store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.getSecret(`package:${id}:address`));
/** Where annai kept that secret before Reset's fix pass (R1): among the plugin's own. */
const oldAddressSecret = (/** @type {any} */ store, id = 'tide-pools') => store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.getSecret(`plugin:${id}:address`));

test("8a-1: a key in a package's address is kept in its secret: installed.json, its history and the log show «key»; updates still find it; Remove forgets it", async () => {
  let served = SKILL;
  const get = async (/** @type {string} */ url) => (url === KEYED ? new Response(served) : new Response('', { status: 404 }));
  const { host, store } = await hostKit();
  await host.install(await fetchPackage(KEYED, { fetch: get }), { source: 'url', url: KEYED });
  assert.equal((await host.installed())['tide-pools'].url, SHOWN);
  assert.deepEqual(await addressSecret(store), { address: KEYED, keys: [KEY] });
  assert.equal(/** @type {any} */ ((await host.describe()).find((r) => r.id === 'tide-pools'))?.url, SHOWN);
  served = SKILL.replace('version: "1.2"', 'version: "1.3"');
  const [u] = await addressUpdates(host, { fetch: get });
  assert.deepEqual([u.available, u.url], ['1.3.0', SHOWN]);
  await updateFromAddress(host, 'tide-pools', { fetch: get });
  assert.equal((await host.installed())['tide-pools'].version, '1.3.0');
  assert.doesNotMatch(await everything(store), new RegExp(KEY));
  await host.uninstall('tide-pools');
  assert.equal(await addressSecret(store), undefined);
});

// A backup restored without its keys brings installed.json back with «key» and no secret: the check skipped the package silently and Update said "wasn't installed from an
// address", which was false (opus N2, haiku-plugins N3).
test("a package whose address key isn't kept on this phone says so: Settings → Updates lists it as one that couldn't be checked, and Update gives the same reason (plugin-fail-next, round 2)", async () => {
  const get = async (/** @type {string} */ url) => (url === KEYED ? new Response(SKILL.replace('version: "1.2"', 'version: "1.3"')) : new Response('', { status: 404 }));
  const { host, store } = await hostKit();
  await host.install(await fetchPackage(KEYED, { fetch: async () => new Response(SKILL) }), { source: 'url', url: KEYED });
  await store.tx(['secrets'], 'readwrite', (/** @type {any} */ t) => t.deleteSecret('package:tide-pools:address'));
  /** @type {string[]} */
  const failed = [];
  /** @type {Set<string>} */
  const unchecked = new Set();
  assert.deepEqual(await addressUpdates(host, { fetch: get, failed, unchecked }), []);
  assert.match(failed.join('\n'), /^tide-pools couldn't be checked: The key in its address isn't kept on this phone\. Install it again from its address\.$/);
  assert.deepEqual([...unchecked], ['tide-pools']);
  await assert.rejects(updateFromAddress(host, 'tide-pools', { fetch: get }), (/** @type {any} */ e) => /key in its address isn't kept on this phone/.test(e.shown) && !/wasn't installed from an address/.test(e.shown));
  assert.deepEqual([await addressSecret(store), (await host.installed())['tide-pools'].url], [undefined, SHOWN]);
});

test('Reset R1: an address secret kept under its old name, among the plugin\'s own, moves at the next read or start, as one a backup from then brings back does', async () => {
  const get = async (/** @type {string} */ url) => (url === KEYED ? new Response(SKILL.replace('version: "1.2"', 'version: "1.3"')) : new Response('', { status: 404 }));
  for (const when of ['read', 'start']) {
    const k = await hostKit();
    await k.host.install(await fetchPackage(KEYED, { fetch: async () => new Response(SKILL) }), { source: 'url', url: KEYED });
    // As annai kept it before this fix.
    await k.store.tx(['secrets'], 'readwrite', async (/** @type {any} */ t) => {
      await t.putSecret('plugin:tide-pools:address', await t.getSecret('package:tide-pools:address'));
      await t.deleteSecret('package:tide-pools:address');
    });
    const host = when === 'start' ? k.relaunch() : k.host;
    if (when === 'start') await host.startInstalled();
    else assert.equal(await host.address('tide-pools'), KEYED, when);
    assert.deepEqual(await addressSecret(k.store), { address: KEYED, keys: [KEY] }, when);
    assert.equal(await oldAddressSecret(k.store), undefined, when);
    assert.equal(await updateFromAddress(host, 'tide-pools', { fetch: get }), 'started', when);
    assert.equal((await host.installed())['tide-pools'].version, '1.3.0', when);
  }
});

test('8a-1: a plain address still works; a raw one kept before this fix moves into the secret at its next read, or at the next start', async () => {
  const get = async (/** @type {string} */ url) => (url === KEYED || url === ADDR ? new Response(SKILL.replace('version: "1.2"', 'version: "1.3"')) : new Response('', { status: 404 }));
  // A plain address: kept as it is, and no secret.
  const plain = await hostKit();
  await plain.host.install(await fetchPackage(ADDR, { fetch: async () => new Response(SKILL) }), { source: 'url', url: ADDR });
  assert.equal((await plain.host.installed())['tide-pools'].url, ADDR);
  assert.equal(await addressSecret(plain.store), undefined);
  assert.equal((await addressUpdates(plain.host, { fetch: get }))[0]?.available, '1.3.0');
  for (const when of ['read', 'start']) {
    const k = await hostKit();
    await k.host.install(await fetchPackage(ADDR, { fetch: async () => new Response(SKILL) }), { source: 'url', url: ADDR });
    // As installed.json was before this fix: the address with its key, raw.
    await k.ws.patch(SYS_PLUGINS, '/installed.json', { 'tide-pools': { url: KEYED } }, { author: 'system' });
    const host = when === 'start' ? k.relaunch() : k.host;
    if (when === 'start') await host.startInstalled();
    else assert.equal((await addressUpdates(host, { fetch: get }))[0]?.available, '1.3.0', when);
    assert.equal((await host.installed())['tide-pools'].url, SHOWN, when);
    assert.deepEqual(await addressSecret(k.store), { address: KEYED, keys: [KEY] }, when);
    assert.doesNotMatch(await everything(k.store), new RegExp(KEY), when);
    assert.equal(await updateFromAddress(host, 'tide-pools', { fetch: get }), 'started', when);
    assert.equal((await host.installed())['tide-pools'].version, '1.3.0', when);
  }
});

test("an Update whose address's site goes dead ends after QUIET_MS on the failed updates' card, saying the site stopped answering, and the update after it goes on (addr-limit-next: it waited until annai was restarted, and every update after it in the list with it)", async (t) => {
  const GONE = 'https://gone.example/tide-pools/SKILL.md';
  const LIVE = 'https://trails.example/rock-pools/SKILL.md';
  const rock = SKILL.replace('name: tide-pools', 'name: rock-pools');
  /** @type {Record<string, string>} */
  const served = { [GONE]: SKILL, [LIVE]: rock };
  let gone = false;
  /** @type {string[]} */
  const asked = [];
  const get = (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
    asked.push(url);
    if (gone && url === GONE) return dead(init, 'never');
    return Promise.resolve(url in served ? new Response(served[url]) : new Response('', { status: 404 }));
  };
  const { host } = await hostKit();
  await host.install(await fetchPackage(GONE, { fetch: get }), { source: 'url', url: GONE });
  await host.install(await fetchPackage(LIVE, { fetch: get }), { source: 'url', url: LIVE });
  served[GONE] = SKILL.replace('version: "1.2"', 'version: "1.3"');
  served[LIVE] = rock.replace('version: "1.2"', 'version: "1.3"');
  const offers = await addressUpdates(host, { fetch: get });
  assert.deepEqual(offers.map((u) => u.id), ['tide-pools', 'rock-pools']);
  gone = true;
  asked.length = 0;
  const notices = fakeNotices();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = watch(applyUpdates({ plugins: host, notices }, offers, { addressFetch: get, reload: () => {} }));
  await turns(() => asked.includes(GONE));
  t.mock.timers.tick(QUIET_MS - 1);
  await turns(() => w.state !== 'pending', 50);
  assert.equal(w.state, 'pending', 'still waiting just short of the limit');
  assert.ok(!asked.includes(LIVE), 'the update after it waits its turn');
  t.mock.timers.tick(1);
  await turns(() => w.state !== 'pending');
  assert.equal(w.state, 'done', w.error ? messageOf(w.error) : 'still waiting');
  assert.deepEqual(notices.cards.map((/** @type {any} */ c) => [c.title, c.body]), [["Some plugins weren't updated", 'tide-pools: gone.example stopped answering. Check the connection and try again.']]);
  const installed = await host.installed();
  assert.deepEqual([installed['tide-pools'].version, installed['rock-pools'].version], ['1.2.0', '1.3.0'], 'the update after it went on');
});

test("a check whose address's site is dead keeps the update an earlier check found and says it couldn't check it; an address that now holds another package drops it (addr-limit-next: the dead site's end after QUIET_MS dropped it, as a check that ran to its own limit never did)", async (t) => {
  const ADDRESS = 'https://gone.example/tide-pools/SKILL.md';
  /** @type {'serves' | 'dead' | 'another'} */
  let site = 'serves';
  let served = SKILL;
  let asked = 0;
  const get = (/** @type {string} */ _url, /** @type {RequestInit} */ init) => {
    asked++;
    if (site === 'dead') return dead(init, 'never');
    return Promise.resolve(new Response(site === 'another' ? SKILL.replace('name: tide-pools', 'name: rock-pools') : served));
  };
  const { host } = await hostKit();
  await host.install(await fetchPackage(ADDRESS, { fetch: get }), { source: 'url', url: ADDRESS });
  served = SKILL.replace('version: "1.2"', 'version: "1.3"');
  const shown = (/** @type {{ found: any[] }} */ r) => r.found.map((u) => [u.id, u.installed, u.available]);
  const first = await checkPlugins(host, { addressFetch: get }, { official: false });
  assert.deepEqual(shown(first), [['tide-pools', '1.2.0', '1.3.0']]);
  site = 'dead';
  asked = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const second = watch(checkPlugins(host, { addressFetch: get }, { official: false }));
  await turns(() => asked > 0);
  t.mock.timers.tick(QUIET_MS);
  await turns(() => second.state !== 'pending');
  assert.equal(second.state, 'done', second.error ? messageOf(second.error) : 'still waiting');
  assert.deepEqual(second.value?.failed, ["tide-pools couldn't be checked: gone.example stopped answering. Check the connection and try again."]);
  assert.deepEqual(shown(/** @type {any} */ (second.value)), [['tide-pools', '1.2.0', '1.3.0']], 'the offer an earlier check found stays while its site is down');
  // A check that can say it is another package now drops the offer: it was checked, and what it offered is not there.
  site = 'another';
  const third = await checkPlugins(host, { addressFetch: get }, { official: false });
  assert.deepEqual(third.failed, []);
  assert.deepEqual(shown(third), []);
});

test("an offer an earlier check found stays through any check that couldn't get its package, and says why (404, 410, 403, a file that isn't a skill, 429, 503, offline, a cut answer, a linked file's 503, a linked file that can't be reached); a site that is back is checked again (update-check-next: a definite answer dropped it, which a browser can't tell from no answer when the site sends a 404 without the headers that let web apps read it)", async () => {
  const ADDRESS = 'https://gone.example/tide-pools/SKILL.md';
  const LINKED = 'https://gone.example/tide-pools/references/safety.md';
  const NEW = SKILL.replace('version: "1.2"', 'version: "1.3"');
  /** The site now: what each address answers, by status, as a thrown error (offline) or a body that errors at once (cut); the rest serves served. @type {Record<string, number | 'offline' | 'cut'>} */
  let now = {};
  let served = SKILL;
  const get = async (/** @type {string} */ url) => {
    if (now[url] === 'offline') throw new TypeError('Failed to fetch');
    if (now[url] === 'cut') return new Response(new ReadableStream({ start: (c) => c.error(new TypeError('network error')) }));
    return now[url] ? new Response('', { status: /** @type {number} */ (now[url]) }) : new Response(served);
  };
  const { host } = await hostKit();
  await host.install(await fetchPackage(ADDRESS, { fetch: get }), { source: 'url', url: ADDRESS });
  const check = () => checkPlugins(host, { addressFetch: get }, { official: false });
  const shown = (/** @type {{ found: any[] }} */ r) => r.found.map((u) => [u.id, u.installed, u.available]);
  const cases = /** @type {[string, Record<string, number | 'offline' | 'cut'>, string | null, RegExp][]} */ ([
    ['404', { [ADDRESS]: 404 }, null, /^tide-pools couldn't be checked: gone\.example answered 404\.$/],
    ['410', { [ADDRESS]: 410 }, null, /answered 410\./],
    ['403', { [ADDRESS]: 403 }, null, /answered 403\./],
    ['the address now holds something that is not a skill', {}, '<html>moved</html>', /SKILL\.md/],
    ['429', { [ADDRESS]: 429 }, null, /answered 429\./],
    ['503', { [ADDRESS]: 503 }, null, /answered 503\./],
    ['offline', { [ADDRESS]: 'offline' }, null, /annai couldn't reach gone\.example/],
    ['an answer that is cut off', { [ADDRESS]: 'cut' }, null, /gone\.example's answer was cut off\./],
    ['a linked file answers 503', { [LINKED]: 503 }, null, /gone\.example answered 503 for references\/safety\.md/],
    ['a linked file is unreachable', { [LINKED]: 'offline' }, null, /annai couldn't read references\/safety\.md from gone\.example/],
  ]);
  for (const [what, site, body, why] of cases) {
    // An offer is there, or is found again: the site serves the new version.
    now = {};
    served = NEW;
    const back = await check();
    assert.deepEqual(back.failed, [], what);
    assert.deepEqual(shown(back), [['tide-pools', '1.2.0', '1.3.0']], `${what}: found, or found again with the site back`);
    now = site;
    if (body) served = body;
    const r = await check();
    assert.equal(r.failed.length, 1, `${what}: ${r.failed.join(' | ')}`);
    assert.match(r.failed[0], why, what);
    assert.deepEqual(shown(r), [['tide-pools', '1.2.0', '1.3.0']], `${what}: the offer stays`);
  }
  // Back, with the version it has: checked, and nothing to offer.
  now = {};
  served = SKILL;
  const same = await check();
  assert.deepEqual([same.failed, shown(same)], [[], []], 'checked and up to date: the offer goes');
});

test("an offer of annai's own that an earlier check found stays through a check whose catalog answers 503 or can't be reached, and says the catalog's line; an address part that throws keeps the addresses' offers; the catalog back is checked again (update-check-next: one rule keeps the offers of both kinds, and nothing pinned the official half)", async () => {
  const { host } = await setup();
  await ensureType(host, 'scripted', { fetch: await repo() });
  let served = SKILL;
  const get = async () => new Response(served);
  await host.install(await fetchPackage(ADDR, { fetch: get }), { source: 'url', url: ADDR });
  served = SKILL.replace('version: "1.2"', 'version: "1.3"');
  const bumped = await repo({ bump: true });
  /** The installed records' reads, counted: the one that fails, if any, is the nth. */
  let reads = 0;
  let failRead = 0;
  const flaky = new Proxy(host, {
    get: (target, key) => {
      if (key === 'installed') return () => (++reads === failRead ? Promise.reject(new Error('the store failed')) : target.installed());
      const v = /** @type {any} */ (target)[key];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  /** @param {Parameters<typeof checkPlugins>[1]} env @param {Parameters<typeof checkPlugins>[2]} [kinds] */
  const check = (env, kinds) => checkPlugins(/** @type {any} */ (flaky), { addressFetch: get, ...env }, kinds);
  const shown = (/** @type {{ found: any[] }} */ r) => r.found.map((u) => [u.id, u.installed, u.available]);
  const both = [['scripted-model', NOW, NEXT], ['tide-pools', '1.2.0', '1.3.0']];
  const first = await check({ fetch: bumped });
  assert.deepEqual([first.failed, shown(first)], [[], both], 'found: annai\'s own and an address\'s');
  const r503 = await check({ fetch: async () => new Response('', { status: 503 }) });
  assert.deepEqual(r503.failed, ["annai's list of plugins couldn't be loaded (HTTP 503). Try again later."]);
  assert.deepEqual(shown(r503), both, 'a catalog that answers 503: annai\'s own offer stays, and the address is checked');
  const gone = await check({ fetch: async () => { throw new TypeError('Failed to fetch'); } });
  assert.deepEqual(gone.failed, ["annai's list of plugins couldn't be loaded. Check the connection and try again."]);
  assert.deepEqual(shown(gone), both, 'a catalog that can\'t be reached: it stays');
  // The address part's own read of the installed records fails: the first of this check's three (the part's, its package's url, the list's).
  reads = 0;
  failRead = 1;
  const thrown = await check({ fetch: bumped }, { official: false });
  assert.deepEqual(shown(thrown), both, 'an address part that throws: the addresses\' offers stay');
  failRead = 0;
  const back = await check({ fetch: await repo() });
  assert.deepEqual([back.failed, shown(back)], [[], [['tide-pools', '1.2.0', '1.3.0']]], 'the catalog back, at the version installed: checked, and annai\'s own offer goes');
});

test("an offer stands only while the install it was found against does: a package installed again from its address, or an official plugin installed again as the catalog's copy, leaves no offer, however it was installed between checks (update-check-next: an offer of the same version stood after an install that was not an Update and not during a check, \"(changed)\" for what was installed)", async () => {
  const { host } = await setup();
  await ensureType(host, 'scripted', { fetch: await repo() });
  let served = SKILL;
  const get = async () => new Response(served);
  await host.install(await fetchPackage(ADDR, { fetch: get }), { source: 'url', url: ADDR });
  // Both changed at the version installed: annai's catalog holds other files for its plugin, the address for the package.
  served = SKILL.replace('# Tide pools', '# Tide pools, revised');
  const revised = await repo({ revise: true });
  const shown = async () => (await knownUpdates(host)).map((u) => [u.id, u.installed, u.available]);
  const found = await checkPlugins(host, { fetch: revised, addressFetch: get });
  assert.deepEqual(found.found.map((u) => [u.id, u.installed, u.available]), [['scripted-model', NOW, NOW], ['tide-pools', '1.2.0', '1.2.0']], 'both are offered as changed');
  // Add again from the same address (the install screen's Install, with "Version 1.2.0 is installed now. Installing replaces it.").
  await host.install(await fetchPackage(ADDR, { fetch: get }), { source: 'url', url: ADDR });
  assert.deepEqual(await shown(), [['scripted-model', NOW, NOW]], 'the address one is installed as the address holds it: its offer goes, annai\'s stays');
  // A provider's setup that finds the copy isn't the catalog's installs the catalog's (ensureType, when the plugin isn't running). Its start
  // is refused here, as this host ran the old code already: the files and the record are written before it.
  await installOfficial(host, found.found[0].entry, { fetch: revised }).catch(() => {});
  assert.deepEqual(await shown(), [], 'the catalog\'s copy is installed: its offer goes');
  // Nothing is offered again by a check that finds them as they are, and a later change is found.
  assert.deepEqual((await checkPlugins(host, { fetch: revised, addressFetch: get })).found, []);
  served = SKILL.replace('version: "1.2"', 'version: "1.3"');
  assert.deepEqual((await checkPlugins(host, { fetch: revised, addressFetch: get })).found.map((u) => [u.id, u.installed, u.available]), [['tide-pools', '1.2.0', '1.3.0']]);
});

test("offers are listed in the order their plugins were installed, not by name and not in the order the checks found them (a kept offer does not jump the queue)", async () => {
  const at = (/** @type {string} */ name) => `https://${name}.example/${name}/SKILL.md`;
  const skill = (/** @type {string} */ name, version = '1.2') => SKILL.replace('name: tide-pools', `name: ${name}`).replace('version: "1.2"', `version: "${version}"`);
  /** @type {Record<string, string>} */
  const served = { [at('zeta')]: skill('zeta'), [at('alpha')]: skill('alpha') };
  let alphaDead = false;
  const get = async (/** @type {string} */ url) => {
    if (alphaDead && url === at('alpha')) throw new TypeError('Failed to fetch');
    return url in served ? new Response(served[url]) : new Response('', { status: 404 });
  };
  const { host } = await hostKit();
  // zeta first, so install order is neither alphabetical nor the order the checks find them in below.
  for (const n of ['zeta', 'alpha']) await host.install(await fetchPackage(at(n), { fetch: get }), { source: 'url', url: at(n) });
  served[at('alpha')] = skill('alpha', '1.3');
  const ids = (/** @type {{ found: any[] }} */ r) => r.found.map((u) => u.id);
  assert.deepEqual(ids(await checkPlugins(host, { addressFetch: get }, { official: false })), ['alpha']);
  served[at('zeta')] = skill('zeta', '1.3');
  alphaDead = true;
  assert.deepEqual(ids(await checkPlugins(host, { addressFetch: get }, { official: false })), ['zeta', 'alpha'], 'alpha stays offered while its site is down, after zeta, which was installed first (not by name, not as the checks found them)');
});

test("a check asks annai's catalog with its translations beside the addresses: a catalog that answers late and translations that go silent never hold the addresses, and a live address's update is found (addr-limit-next: the addresses were asked after them, so their silences added up past the check's 45 s)", async (t) => {
  const GONE = 'https://gone.example/tide-pools/SKILL.md';
  const LIVE = 'https://trails.example/rock-pools/SKILL.md';
  const rock = SKILL.replace('name: tide-pools', 'name: rock-pools');
  /** @type {Record<string, string>} */
  const served = { [GONE]: SKILL, [LIVE]: rock };
  let gone = false;
  /** @type {string[]} */
  const asked = [];
  const get = (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
    asked.push(url);
    if (gone && url === GONE) return dead(init, 'never');
    return Promise.resolve(url in served ? new Response(served[url]) : new Response('', { status: 404 }));
  };
  setWords('ja', {});
  try {
    const { host } = await setup();
    await ensureType(host, 'scripted', { fetch: await repo() });
    await host.install(await fetchPackage(GONE, { fetch: get }), { source: 'url', url: GONE });
    await host.install(await fetchPackage(LIVE, { fetch: get }), { source: 'url', url: LIVE });
    served[LIVE] = rock.replace('version: "1.2"', 'version: "1.3"');
    gone = true;
    asked.length = 0;
    const own = await repo();
    /** The catalog answers late; its translations (the screens' language) never answer. */
    /** @type {() => void} */
    let answer = () => {};
    const late = new Promise((r) => { answer = () => r(undefined); });
    /** @type {string[]} */
    const ownAsked = [];
    const fetch = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
      ownAsked.push(url);
      if (url.includes('/catalog/l10n/')) return dead(init, 'never');
      if (url.endsWith('/catalog/plugins.json')) await late;
      return own(url);
    };
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const w = watch(checkPlugins(host, { fetch, addressFetch: get }));
    await turns(() => asked.includes(GONE) && asked.includes(LIVE) && ownAsked.length > 0, 1000);
    assert.deepEqual([asked.includes(GONE), asked.includes(LIVE)], [true, true], 'the addresses are asked while the catalog has not answered');
    t.mock.timers.tick(5_000);
    answer(); // the catalog answers at 5 s, and its translations then go silent, until 25 s
    await turns(() => ownAsked.some((u) => u.includes('/catalog/l10n/')));
    t.mock.timers.tick(QUIET_MS - 5_000 - 1);
    await turns(() => w.state !== 'pending', 50);
    assert.equal(w.state, 'pending', 'the translations are still waited for');
    t.mock.timers.tick(1); // the dead address ends at 20 s
    await turns(() => w.state !== 'pending', 50);
    assert.equal(w.state, 'pending', 'the translations are still waited for');
    t.mock.timers.tick(5_000); // and the translations at 25 s
    await turns(() => w.state !== 'pending');
    assert.equal(w.state, 'done', w.error ? messageOf(w.error) : 'still waiting');
    assert.deepEqual(w.value?.failed, ["tide-pools couldn't be checked: gone.example stopped answering. Check the connection and try again."]);
    assert.deepEqual(w.value?.found.map((u) => [u.id, u.installed, u.available]), [['rock-pools', '1.2.0', '1.3.0']], "the live address's update is found");
  } finally {
    setWords('en', null);
  }
});

test("a check whose annai's catalog answers 15 s late, its list of words in the screens' language 15 s after that, and the plugin's own words never, ends once they have, with annai's own update found, listed and on a card (update-check-next: the check's 45 s ended it with \"The check took too long\", nothing found and no card)", async (t) => {
  const { host } = await setup();
  await ensureType(host, 'scripted', { fetch: await repo() }); // in English: no words in Japanese are kept
  setWords('ja', {});
  try {
    const own = await repo({ bump: true });
    /** @type {string[]} */
    const asked = [];
    const late = (/** @type {string} */ url) => new Promise((r) => { setTimeout(() => r(own(url)), 15_000); });
    const fetch = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
      asked.push(url);
      if (url.endsWith('/catalog/plugins.json') || url.endsWith('/catalog/l10n/ja.json')) return late(url);
      if (url.includes('/catalog/l10n/ja/')) return dead(init, 'never');
      return own(url);
    };
    const notices = fakeNotices();
    const updates = new Updates({ host, env: { fetch }, online: () => true });
    updates.notices = notices;
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const w = watch(updates.start());
    await turns(() => asked.some((u) => u.endsWith('/catalog/plugins.json')));
    t.mock.timers.tick(15_000); // the catalog answers
    await turns(() => asked.some((u) => u.endsWith('/catalog/l10n/ja.json')));
    t.mock.timers.tick(15_000); // its words' list, at 30 s
    await turns(() => asked.some((u) => u.includes('/catalog/l10n/ja/')));
    t.mock.timers.tick(15_000);
    await turns(() => w.state !== 'pending', 50);
    assert.equal(w.state, 'pending', "at 45 s the plugin's words are still waited for");
    t.mock.timers.tick(QUIET_MS - 15_000 - 1);
    await turns(() => w.state !== 'pending', 50);
    assert.equal(w.state, 'pending', 'still waiting just short of their silence limit');
    t.mock.timers.tick(1); // 50 s: the plugin's words end by their site's silence
    await turns(() => w.state !== 'pending');
    assert.equal(w.state, 'done', w.error ? messageOf(w.error) : 'still waiting');
    const shown = (/** @type {any[]} */ l) => l.map((u) => [u.id, u.installed, u.available]);
    assert.deepEqual(w.value?.failed, [], 'words that never came are no update, and never fail');
    assert.deepEqual(shown(w.value?.found ?? []), [['scripted-model', NOW, NEXT]], 'found');
    assert.deepEqual(shown(await updates.plugins()), [['scripted-model', NOW, NEXT]], 'listed in Settings');
    assert.deepEqual(notices.cards.map((/** @type {any} */ c) => c.title), ['Plugin updates are ready'], 'on a card');
  } finally {
    setWords('en', null);
  }
});

test("Settings → Plugins and a plugin's page show the update the last checks found, as Settings → Updates does, and ask annai's catalog nothing; a catalog that lists a new version shows there once a check has found it (update-check-next: they asked annai's catalog at every draw, a second answer beside the checks' that could disagree with it)", async () => {
  const { updateFor } = await import('../../src/ui/screens/plugins.js');
  const { host } = await setup();
  await ensureType(host, 'scripted', { fetch: await repo() });
  const bumped = await repo({ bump: true });
  let asked = 0;
  const real = globalThis.fetch;
  globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url) => { asked++; return bumped(url); });
  try {
    const ctx = { plugins: host };
    assert.equal(await updateFor(ctx, 'scripted-model'), undefined, 'no check has found it yet');
    await checkPlugins(host, { fetch: bumped }, { address: false });
    const u = await updateFor(ctx, 'scripted-model');
    assert.deepEqual([u?.id, u?.installed, u?.available], ['scripted-model', NOW, NEXT]);
    assert.equal(asked, 0, "the screen asked annai's catalog nothing");
  } finally {
    globalThis.fetch = real;
  }
});

test("an official plugin installed again while the check's catalog request is in flight is not offered when the check ends (update-check-next's touch re-read: the official kind's mid-check case)", async () => {
  const { host } = await setup();
  await ensureType(host, 'scripted', { fetch: await repo() });
  const bumped = await repo({ bump: true });
  let installedDuringCheck = false;
  const during = async (/** @type {any} */ url) => {
    if (new URL(String(url), 'http://annai.test').pathname === '/catalog/plugins.json' && !installedDuringCheck) {
      installedDuringCheck = true;
      const catalog = await (await bumped(url)).json();
      await installOfficial(host, catalog.plugins.find((/** @type {any} */ p) => p.id === 'scripted-model'), { fetch: bumped }).catch(() => {});
    }
    return bumped(url);
  };
  const r = await checkPlugins(host, { fetch: during }, { address: false });
  assert.equal(installedDuringCheck, true, 'the install landed while the catalog was being asked');
  assert.deepEqual(r.found, [], 'what is installed now is not offered');
});

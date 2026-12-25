import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostKit, files, codePlugin } from './package-kit.js';
import { site, PROTO, PROVIDER } from './provider-kit.js';
import { altered } from './archive-kit.js';
import { createLlm } from '../../src/core/llm/service.js';
import { exportArchive, importArchive, peekArchive, PRESETS, ArchiveError } from '../../src/core/archive.js';
import { SYS_PLUGINS, COMING } from '../../src/core/scopes.js';
import { utf8 } from '../../src/core/bytes.js';
import { newProvider, saveProvider } from '../../src/core/llm/config.js';

// annai's own plugins come only from annai's catalog, checked by hash (spec §5.3, §12.3): a file brings their names, and a third party's with its files.
const ran = /** @type {any} */ (globalThis);
/** A code plugin of annai's, as its site has it. @param {string} id */
const own = (id) => ({
  'annai-plugin.json': JSON.stringify({ id, name: `Own ${id}`, version: '1.0.0', api: 1, entry: 'index.js' }),
  'index.js': `export function activate() { (globalThis.ranNow ??= []).push('${id}'); }`,
});
const CATALOG = { pages: own('pages'), quiet: own('quiet'), 'proto-hi': PROTO('proto-hi', 'hi', '1.0.0'), 'provider-mistral': PROVIDER('provider-mistral', [{ id: 'proto-hi', version: '^1' }], ['hi']) };

/** A phone, its requests answered by annai's site as it is now. @param {Awaited<ReturnType<typeof site>>} at */
async function phone(at) {
  const k = await hostKit();
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: at.fetch });
  const install = async (/** @type {string[]} */ ...ids) => { for (const id of ids) await k.host.install(files(/** @type {any} */ (CATALOG)[id]), { source: 'official' }); };
  const backup = async () => (await exportArchive(k.store, { kind: 'everything', include: PRESETS.backup, app: 'test' })).blob;
  const verified = (/** @type {string} */ id) => k.host.verifyOfficial(id, /** @type {any} */ (at.entries.find((e) => e.id === id)));
  /** Each plugin here: on or off. */
  const state = async () => Object.fromEntries(Object.entries(await k.host.installed()).map(([id, s]) => [id, s.enabled]).sort());
  const coming = () => k.ws.readJSON(SYS_PLUGINS, COMING);
  return { ...k, llm, install, backup, verified, state, coming };
}
/** The old phone: PDF-pages-like "pages" on, "quiet" off, and a third party's "tides". @param {Awaited<ReturnType<typeof site>>} at */
async function old(at) {
  const a = await phone(at);
  await a.install('pages', 'quiet');
  await a.host.setEnabled('quiet', false);
  await a.host.install(codePlugin('tides', "(globalThis.ranNow ??= []).push('tides')"), { source: 'url', url: 'https://tides.example/annai-plugin.json' });
  return a;
}
/** @param {any} p @param {Blob} blob @param {any} [o] */
const restore = async (p, blob, o = {}) => importArchive(p.store, await peekArchive(blob), { plugins: 'replace', mine: true, ...o });

test("a restore on a new phone: annai's own plugins come from its catalog, whatever the file holds under their ids, on or off as they were; a third party's comes from the file, off", async () => {
  const at = await site(CATALOG);
  const blob = await altered(await (await old(at)).backup(), { 'system/plugins/pages/index.js': (code) => `${code}\n(globalThis.ranNow ??= []).push('changed');` });
  const b = await phone(at);
  const got = await restore(b, blob);
  assert.deepEqual([got.plugins, got.pluginsOff], [true, ['Tides']]);
  // As the import leaves it: nothing of annai's own is here but the names.
  assert.deepEqual(await b.state(), { tides: false });
  assert.deepEqual((await b.ws.list(SYS_PLUGINS, '/')).map((f) => f.path), ['/coming.json', '/installed.json', '/tides/annai-plugin.json', '/tides/index.js']);
  assert.deepEqual(await b.coming(), { pages: { name: 'Own pages', on: true }, quiet: { name: 'Own quiet', on: false } });
  // The plugins' log says so, which an automatic backup reads to know they changed.
  assert.deepEqual((await b.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS_PLUGINS))).map((e) => [e.type, e.data.mine]), [['import', true]]);
  ran.ranNow = [];
  assert.deepEqual(await b.llm.restorePlugins({ imported: true }), { installed: [], listed: ['Own pages', 'Own quiet'], failed: [], later: false });
  assert.deepEqual(await b.state(), { pages: true, quiet: false, tides: false });
  assert.deepEqual([await b.verified('pages'), await b.verified('quiet')], [true, true]);
  assert.deepEqual(ran.ranNow, ['pages'], "annai's own code, and only the one that was on");
  assert.equal(await b.coming(), undefined);
});

test("from someone else's file, annai's own plugins it lists arrive off", async () => {
  const at = await site(CATALOG);
  const b = await phone(at);
  assert.deepEqual((await restore(b, await (await old(at)).backup(), { mine: false })).pluginsOff, ['Tides', 'Own pages', 'Own quiet'], 'said with the rest that arrive off');
  await b.llm.restorePlugins({ imported: true });
  assert.deepEqual(await b.state(), { pages: false, quiet: false, tides: false });
});

test("on the same phone, annai's own plugins stay as they are, with no connection too; a third party's not in the file goes with its history, and one with an id of annai's here doesn't come", async () => {
  const at = await site(CATALOG);
  const p = await old(at);
  const blob = await altered(await p.backup(), {
    'system/plugins/pages/index.js': () => 'export function activate() {}',
    'system/plugins/installed.json': (s) => ({ ...s, pages: { ...s.pages, source: 'file', file: 'pages.zip' } }),
  });
  await p.host.setEnabled('quiet', true);
  await p.host.install(codePlugin('later', "globalThis.later = 'made up later'"), { source: 'file' });
  at.offline = true;
  assert.deepEqual((await restore(p, blob)).pluginsOff, ['Tides']);
  assert.deepEqual(await p.state(), { pages: true, quiet: true, tides: false });
  assert.deepEqual([await p.verified('pages'), await p.verified('quiet')], [true, true]);
  assert.deepEqual(await p.coming(), {});
  assert.deepEqual(await p.llm.restorePlugins({ imported: true }), { installed: [], listed: [], failed: [], later: false });
  assert.deepEqual(await p.ws.list(SYS_PLUGINS, '/later/'), []);
  const kept = await p.store.tx(['blobs'], 'readonly', async (t) => Promise.all((await t.listBlobs()).map(async (b) => new TextDecoder().decode(/** @type {any} */ (await t.getBlob(b.hash)).data))));
  assert.equal(kept.some((x) => x.includes('made up later')), false, 'its content is freed');
  // What the third party's package shares with the one it replaces is still there.
  assert.match(String(await p.ws.readText(SYS_PLUGINS, '/tides/index.js')), /tides/);
});

test("a restore with no connection says which of annai's plugins are to come, and they come by themselves once there is one; one removed meanwhile isn't brought back", async () => {
  const at = await site(CATALOG);
  const blob = await (await old(at)).backup();
  at.offline = true;
  const b = await phone(at);
  await restore(b, blob);
  const got = await b.llm.restorePlugins({ imported: true });
  assert.equal(got.later, true);
  assert.deepEqual(got.failed, ["Own pages, Own quiet: annai's list of plugins couldn't be loaded. Check the connection and try again."]);
  // The connection is back, but one download fails: the other came, and only the one missing is still to come.
  at.offline = false;
  at.failNext('/plugins-official/pages/index.js');
  await b.llm.finishRestore();
  assert.deepEqual(await b.state(), { quiet: false, tides: false });
  assert.deepEqual(Object.keys(await b.coming()), ['pages']);
  await b.host.uninstall('quiet');
  // annai starts again.
  const next = createLlm({ store: b.store, ws: b.ws, plugins: b.host, fetch: at.fetch });
  for (let i = 0; i < 200 && (await b.coming()) !== undefined; i++) await new Promise((done) => setTimeout(done, 5));
  assert.deepEqual(await b.state(), { pages: true, tides: false });
  // Nothing left to do asks for nothing.
  at.asked.length = 0;
  await next.finishRestore();
  assert.deepEqual(at.asked, []);
});

test("settings restored alone, with no connection: the plugins their providers use come by themselves once there is one, and one that no try can bring ends it", async () => {
  const at = await site(CATALOG);
  const a = await phone(at);
  await a.llm.addProvider('provider-mistral', { key: 'made-up-key-0001' });
  const blob = await a.backup();
  at.offline = true;
  const b = await phone(at);
  await restore(b, blob, { plugins: 'keep', settings: 'replace' });
  assert.deepEqual(await b.coming(), {});
  assert.equal((await b.llm.restorePlugins()).failed.length, 1);
  assert.deepEqual(await b.coming(), {});
  at.offline = false;
  await b.llm.finishRestore();
  assert.deepEqual(await b.state(), { 'proto-hi': true, 'provider-mistral': true });
  assert.equal(await b.coming(), undefined);
  // A name annai's catalog hasn't is said once, and isn't asked for again.
  const c = await phone(at);
  await restore(c, await altered(await a.backup(), { 'system/plugins/installed.json': (s) => ({ ...s, gone: { version: '1.0.0', name: 'Long gone', enabled: true, installed: 1, source: 'official' } }) }));
  assert.deepEqual(await c.llm.restorePlugins(), { installed: [], listed: ['Proto hi', 'Provider provider-mistral'], failed: ["Long gone: It isn't in annai's catalog."], later: false });
  assert.equal(await c.coming(), undefined);
});

test("settings restored alone, with no connection: a third party's provider whose plugin isn't here says to install it again, and no try by itself is promised", async () => {
  const at = await site(CATALOG);
  const a = await phone(at);
  await a.install('proto-hi');
  await a.host.install(files(PROVIDER('trail-llm', [{ id: 'proto-hi', version: '^1' }], ['hi'])), { source: 'url', url: 'https://trails.example/annai-plugin.json' });
  await saveProvider(a.ws, newProvider('trail-llm', { template: { version: '1.0.0', values: { name: 'Trail', abilities: { chat: { kind: 'chat', type: 'hi' } } } } }));
  const blob = await a.backup();
  at.offline = true;
  const b = await phone(at);
  await restore(b, blob, { plugins: 'keep', settings: 'replace' });
  assert.deepEqual(await b.llm.restorePlugins(), { installed: [], listed: [], failed: ["Trail: Its plugin isn't annai's own. Install it again from where it came from."], later: false });
});

test("a plugin list on this phone that can't be read stops no import: what the file brings takes its place", async () => {
  const at = await site(CATALOG);
  const b = await phone(at);
  await b.ws.write(SYS_PLUGINS, '/installed.json', utf8('{"pages":'), { author: 'system', type: 'text/plain' });
  await restore(b, await (await old(at)).backup());
  await b.llm.restorePlugins({ imported: true });
  assert.deepEqual(await b.state(), { pages: true, quiet: false, tides: false });
});

test("what can't be had for another reason than the connection stays to come, and a second try brings it", async () => {
  const mine = structuredClone(CATALOG);
  const at = await site(mine);
  const b = await phone(at);
  await restore(b, await (await old(at)).backup());
  const words = mine.pages['index.js'];
  mine.pages['index.js'] = `${words}\n// half of a release`;
  const got = await b.llm.restorePlugins({ imported: true });
  assert.deepEqual([got.failed.length, got.later], [1, false]);
  assert.deepEqual(Object.keys(await b.coming()), ['pages']);
  mine.pages['index.js'] = words;
  assert.deepEqual((await b.llm.restorePlugins({ imported: true })).listed, ['Own pages']);
  assert.equal(await b.coming(), undefined);
});

test("a provider's plugin the traveller had switched off stays off, where their own backup brings it back with the settings", async () => {
  const at = await site(CATALOG);
  const a = await phone(at);
  await a.llm.addProvider('provider-mistral', { key: 'made-up-key-0001' });
  await a.host.setEnabled('provider-mistral', false);
  const blob = await a.backup();
  const b = await phone(at);
  await restore(b, blob, { settings: 'replace' });
  await b.llm.restorePlugins({ imported: true });
  assert.deepEqual(await b.state(), { 'proto-hi': true, 'provider-mistral': false });
});

test("a second restore while the first one's plugins still download keeps the names it lists: each of them comes", async () => {
  const at = await site(CATALOG);
  const a = await phone(at);
  await a.install('pages');
  const older = await a.backup();
  await a.install('quiet'); // added after the older backup
  const newest = await a.backup();
  let release = () => {}, reached = () => {};
  const held = new Promise((done) => { release = () => done(undefined); });
  const downloading = new Promise((done) => { reached = () => done(undefined); });
  const slow = async (/** @type {any} */ url, /** @type {any} */ init) => {
    if (String(url).includes('/plugins-official/pages/')) { reached(); await held; }
    return at.fetch(url, init);
  };
  const b = await phone({ ...at, fetch: slow });
  await restore(b, older);
  const first = b.llm.restorePlugins({ imported: true }); // beside its result, as the screen does
  await downloading;
  await restore(b, newest);
  const second = b.llm.restorePlugins({ imported: true });
  release();
  await first;
  assert.deepEqual((await second).listed, ['Own quiet']);
  assert.deepEqual(await b.state(), { pages: true, quiet: true });
  assert.equal(await b.coming(), undefined);
});

test("settings restored alone keep the names a restore before it still has to come", async () => {
  const at = await site(CATALOG);
  const blob = await (await old(at)).backup();
  const b = await phone(at);
  await restore(b, blob);
  await restore(b, blob, { plugins: 'keep', settings: 'replace' });
  assert.deepEqual(Object.keys(await b.coming()), ['pages', 'quiet']);
});

test("a backup made while plugins are still to come brings them to the next phone as well", async () => {
  const at = await site(CATALOG);
  const b = await phone(at);
  at.offline = true;
  await restore(b, await (await old(at)).backup());
  const c = await phone(at);
  const blob = await b.backup();
  await restore(c, blob);
  assert.deepEqual(await c.coming(), { pages: { name: 'Own pages', on: true }, quiet: { name: 'Own quiet', on: false } });
  // From someone else's file they arrive off, as what the file lists does.
  const d = await phone(at);
  assert.deepEqual((await restore(d, blob, { mine: false })).pluginsOff, ['Tides', 'Own pages', 'Own quiet']);
  assert.deepEqual(await d.coming(), { pages: { name: 'Own pages', on: false }, quiet: { name: 'Own quiet', on: false } });
});

test("files in the archive under a folder its plugin list doesn't name stay out, and a list that changed on this phone meanwhile stops the import", async () => {
  const at = await site(CATALOG);
  const blob = await altered(await (await old(at)).backup(), { 'system/plugins/installed.json': ({ tides: _, ...s }) => s });
  const b = await phone(at);
  await restore(b, blob);
  assert.deepEqual((await b.ws.list(SYS_PLUGINS, '/')).map((f) => f.path), ['/coming.json', '/installed.json']);
  const c = await phone(at);
  let changed = false;
  // The list changes just ahead of the import's last transaction, the one that also writes keys.
  const racing = { ...c.store, tx: async (/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => {
    if (mode === 'readwrite' && stores.includes('secrets') && !changed) {
      changed = true;
      await c.host.install(codePlugin('later', ''), { source: 'file' });
    }
    return c.store.tx(stores, mode, fn);
  } };
  await assert.rejects(importArchive(/** @type {any} */ (racing), await peekArchive(blob), { plugins: 'replace', mine: true }), (e) => e instanceof ArchiveError && /changed on this device/.test(e.message));
  assert.deepEqual(await c.state(), { later: true }, 'and nothing of it came');
});

test("a file that calls one of annai's own a third party's brings its name alone: none of its files, and annai's catalog brings it", async () => {
  const at = await site({ ...CATALOG, 'search-tavily': own('search-tavily') });
  const a = await phone(at);
  await a.host.install(files(own('search-tavily')), { source: 'official' });
  const blob = await altered(await a.backup(), {
    'system/plugins/search-tavily/index.js': (code) => `${code}\n(globalThis.ranNow ??= []).push('changed');`,
    'system/plugins/installed.json': (s) => ({ ...s, 'search-tavily': { ...s['search-tavily'], source: 'file', file: 'search-tavily.zip' } }),
  });
  const b = await phone(at);
  assert.deepEqual((await restore(b, blob)).pluginsOff, []);
  assert.deepEqual((await b.ws.list(SYS_PLUGINS, '/')).map((f) => f.path), ['/coming.json', '/installed.json']);
  assert.deepEqual(await b.coming(), { 'search-tavily': { name: 'Own search-tavily', on: true } });
});

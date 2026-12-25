import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { until } from './screen-kit.js';
import { hostKit, codePlugin, storedModules, files, TRAIL_LLM } from './package-kit.js';
import { memoryPlace, memoryFilePlace, TOKEN } from './backup-kit.js';
import { altered } from './archive-kit.js';
import { createLlm } from '../../src/core/llm/service.js';
import { createBackups } from '../../src/core/backup.js';
import { exportArchive, PRESETS } from '../../src/core/archive.js';
import { PluginHost } from '../../src/core/plugins.js';
import { Registry } from '../../src/core/registry.js';
import { ME, SYS_SETTINGS, createTrip, listTrips } from '../../src/core/scopes.js';
import { readAppSettings, updateAppSettings } from '../../src/core/settings.js';
import { addFromCatalog } from '../../src/core/requires.js';
import { logEvent } from '../../src/core/events.js';
import { setKey, readConfig, saveRoles } from '../../src/core/llm/config.js';
import { setPendingImport, takePendingImport } from '../../src/ui/import-state.js';
import { restoreFrom } from '../../src/ui/auto-backup.js';
const { renderImport } = await import('../../src/ui/screens/import.js');
const { renderPlugins } = await import('../../src/ui/screens/plugins.js');
const { FULL_ACCESS } = await import('../../src/ui/screens/plugin-install.js');

// A traveller's phone is lost. On a new one they open their newest backup, from their own place or from a file, and have back what was theirs: this is the
// whole road, on the screens they use, against annai's own catalog and plugins from the repository.
const root = new URL('../../', import.meta.url);
const MCP = new URL('../../src/plugins/mcp/index.js', import.meta.url).href;
const KEY = 'made-up-model-key-0001';
const FAST = 100_000;

/** A phone: annai's site answers from the repository while online, and a request to anywhere else is written down and refused. */
async function phone() {
  /** @type {{ to: string, key: boolean }[]} */
  const sent = [];
  const net = { online: true, /** @type {Promise<void> | null} holds back annai's plugin files */ held: null };
  /** @param {any} url @param {any} [init] */
  const fetch = async (url, init = {}) => {
    const u = new URL(String(url), 'http://annai.test');
    if (!net.online) throw new TypeError('Failed to fetch');
    if (u.host === 'annai.test' && u.pathname.startsWith('/plugins-official/')) await net.held;
    if (u.host === 'annai.test') return readFile(new URL(`.${u.pathname}`, root)).then((b) => new Response(b), () => new Response('', { status: 404 }));
    sent.push({ to: u.host, key: JSON.stringify([...new Headers(init.headers ?? {})]).includes(KEY) });
    return new Response(JSON.stringify({ error: { message: 'no' } }), { status: 400, headers: { 'content-type': 'application/json' } });
  };
  const k = await hostKit();
  /** annai as it runs now, or after a restart: its plugins started, its services over them. */
  const start = async () => {
    const registry = new Registry();
    const host = new PluginHost({ registry, workspace: k.ws, importModule: storedModules(k.ws) });
    await host.addBuiltin(MCP);
    const failures = await host.startInstalled();
    const llm = createLlm({ store: k.store, ws: k.ws, plugins: host, fetch });
    await llm.finishRestore(); // what a start does
    return { registry, plugins: host, llm, failures, store: k.store, ws: k.ws, moveWaiting: async () => {}, moved: false, render() {}, notices: { card() {}, toast() {} } };
  };
  return { ...k, net, sent, fetch, start };
}

/** The phone that is lost, with a little of everything on it. */
async function lost() {
  const p = await phone();
  const app = await p.start();
  const trip = await createTrip(p.ws, { title: 'Ferry week', start: '2097-04-02', end: '2097-04-05' }); // ahead, whenever this runs
  await p.ws.write(trip, '/plan/ferry.json', { id: 'ferry', title: 'Ferry to the islands', fixed: true }, { author: 'user' });
  await p.ws.write(trip, '/watches/tide.json', { id: 'tide', owner: 'shiori', when: { type: 'time', at: '2027-04-02T09:00:00Z' }, fallback: 'The tide turns.' }, { author: 'shiori' });
  const chat = await createTrip(p.ws, { title: 'What to pack' });
  await logEvent(p.store, chat, { type: 'msg.user', actor: 'user', data: { text: 'Do I need boots?' } });
  await p.ws.write(ME, '/memory.md', '# Memory\n\n- Likes window seats.\n', { author: 'shiori' });
  await p.ws.write(ME, '/profile.md', '# Profile\n\n- What to call me: Alex\n', { author: 'user' });
  await updateAppSettings(p.ws, { units: 'metric' });
  const id = await app.llm.addProvider('provider-deepseek', { key: KEY });
  await app.llm.addModelById(id, 'chat', 'made-up-chat');
  const cfg = await readConfig(p.ws);
  await saveRoles(p.ws, { ...cfg.roles, main: { models: [Object.values(cfg.models).find((m) => m.provider === id)?.id ?? ''], level: 'off' } });
  await addFromCatalog(app.plugins, 'search-tavily', { fetch: p.fetch });
  await app.plugins.install(codePlugin('tides', "globalThis.tidesRan = (globalThis.tidesRan ?? 0) + 1;"), { source: 'url', url: 'https://tides.example/annai-plugin.json' });
  await p.ws.write(SYS_SETTINGS, '/mcp/trail.json', { name: 'trail', shown: 'https://mcp.trails.example/mcp', auth: 'token', tools: [], more: 0, added: 1, refreshed: 1 }, { author: 'plugin:mcp' });
  await p.store.tx(['secrets'], 'readwrite', async (t) => {
    await t.putSecret('plugin:mcp:trail', { token: 'made-up-server-token' });
    await t.putSecret('plugin:search-tavily:key', 'made-up-search-key');
  });
  return { ...p, id };
}
/** @param {{ store: any, ws: any, registry: any }} p @param {any} place */
function backupsAt(p, place) {
  p.registry.add('memory-place', 'storage-type', place.type);
  return createBackups({ store: p.store, ws: p.ws, registry: p.registry, app: 'test', label: 'iPhone', noun: 'phone' });
}
/**
 * Reads the import screen's preview (its passphrase given when asked) and presses Import, with the screen's own ticks or every box ticked.
 * @param {any} app @param {string} [passphrase] @param {{ all?: boolean, only?: RegExp, installing?: boolean }} [o] all: every box offered ticked first; only:
 *   the boxes with these words ticked, the rest not; installing: give the result as it is while the plugins install
 */
async function open(app, passphrase, o = {}) {
  const screen = /** @type {any} */ (await renderImport(app, { params: {} }));
  if (passphrase) {
    const form = await until(() => screen.all.find((/** @type {any} */ e) => e.tag === 'form'));
    form.all.find((/** @type {any} */ e) => e.tag === 'input').value = passphrase;
    form.on.submit({ preventDefault() {} });
  }
  const go = await until(() => screen.button('Import'));
  assert.ok(go, screen.textContent);
  const preview = screen.lines;
  const boxes = screen.all.filter((/** @type {any} */ e) => e.tag === 'label' && e.all[0]?.tag === 'input').map((/** @type {any} */ e) => ({ words: e.textContent, input: e.all[0] }));
  const ticked = boxes.filter((/** @type {any} */ b) => b.input.checked).map((/** @type {any} */ b) => b.words);
  if (o.all) for (const b of boxes) b.input.checked = true;
  if (o.only) for (const b of boxes) b.input.checked = o.only.test(b.words);
  await go.on.click();
  if (!o.installing) await until(() => !screen.lines.includes('Installing plugins…'));
  return { screen, preview, boxes: boxes.map((/** @type {any} */ b) => b.words), ticked, said: screen.lines };
}
/** What the traveller has on the new phone, but its plugins. @param {any} p */
async function has(p) {
  const { active } = await listTrips(p.store);
  const trip = active.find((t) => t.title === 'Ferry week');
  const chat = active.find((t) => t.title === 'What to pack');
  const log = await p.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(chat?.id, { types: ['msg.user'] }));
  return {
    trips: active.map((t) => [t.title, t.imported ?? false]).sort(), plan: (await p.ws.readJSON(trip?.id, '/plan/ferry.json')).title, reminder: (await p.ws.readJSON(trip?.id, '/watches/tide.json')).fallback,
    said: log.map((/** @type {any} */ e) => e.data.text), memory: await p.ws.readText(ME, '/memory.md'), profile: await p.ws.readText(ME, '/profile.md'), units: (await readAppSettings(p.ws)).units,
  };
}
const ALL = {
  trips: [['Ferry week', false], ['What to pack', false]], plan: 'Ferry to the islands', reminder: 'The tide turns.', said: ['Do I need boots?'],
  memory: '# Memory\n\n- Likes window seats.\n', profile: '# Profile\n\n- What to call me: Alex\n', units: 'metric',
};
/** annai restarted: each plugin's switch, whether annai's own are its catalog's, and what a line to Shiori sends. @param {any} p */
async function restarted(p) {
  const app = await p.start();
  const catalog = JSON.parse(await readFile(new URL('catalog/plugins.json', root), 'utf8')).plugins;
  /** @type {Record<string, string>} */
  const plugins = {};
  for (const [pid, s] of Object.entries(await app.plugins.installed())) {
    const entry = catalog.find((/** @type {any} */ e) => e.id === pid);
    plugins[pid] = `${s.enabled ? 'on' : 'off'}${s.source === 'official' ? (await app.plugins.verifyOfficial(pid, entry)) ? ", annai's" : ', changed' : ''}`;
  }
  return { app, plugins, failures: app.failures, ask: async () => {
    p.sent.length = 0;
    await app.llm.call({ role: 'main', request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] } }).catch(() => {});
    return p.sent[0];
  } };
}
const PLUGINS = { 'chat-completions': "on, annai's", 'provider-deepseek': "on, annai's", 'search-tavily': "on, annai's", tides: 'off' };
const TYPE_AGAIN = "Your keys for DeepSeek, trail, and Tavily Search weren't restored. Type them again.";
const RUN_AT = 'The servers in these settings are at https://api.deepseek.com and https://mcp.trails.example.';

test('from a git place, whose backups are plain: everything is back, the keys to type again are named, and the model answers at its own address with the key typed', async () => {
  const a = await lost();
  const place = memoryPlace({ peek: true });
  const old = backupsAt(a, place);
  const at = await old.add('memory');
  await old.update(at, { config: { where: 'here' }, secret: { token: TOKEN } });
  await old.backUp(at);

  const b = await phone();
  const app = await b.start();
  const backups = backupsAt({ ...b, registry: app.registry }, place);
  const mine = await backups.add('memory');
  await backups.update(mine, { config: { where: 'here' }, secret: { token: TOKEN } });
  const { newer } = await backups.check(mine);
  assert.ok(newer, 'the backup is offered');
  const ctx = { ...app, backups, go() {} };
  await restoreFrom(/** @type {any} */ (ctx), /** @type {any} */ (await backups.get(mine)), newer, () => {});
  const got = await open(ctx);
  assert.deepEqual(got.boxes, ['Replace my profile and memory with the ones in this file', 'Replace my settings', 'Replace my plugins'], 'nothing asked of whose it is');
  assert.deepEqual(got.ticked, got.boxes, 'on a phone with no trips, all of it is ticked');
  // What is said at the end: the plugins that came, the third party's that is off, where the models run (the preview couldn't know), and the keys.
  assert.ok(got.said.includes('Imported.'), got.said.join('\n'));
  assert.ok(got.said.includes('Switched off as they arrive: Tides. Turn on the ones you trust in Plugins.'), got.said.join('\n'));
  assert.ok(got.said.includes(RUN_AT) && got.said.includes(TYPE_AGAIN), got.said.join('\n'));
  assert.ok(got.said.indexOf(TYPE_AGAIN) < got.said.indexOf('Restart annai to use the imported settings and plugins.'), 'what is said stands above the button that leaves it');
  assert.deepEqual(await has(b), ALL);
  const now = await restarted(b);
  assert.deepEqual([now.plugins, now.failures], [PLUGINS, []]);
  assert.deepEqual(await now.ask(), { to: 'api.deepseek.com', key: false });
  await setKey(b.store, a.id, KEY);
  assert.deepEqual(await now.ask(), { to: 'api.deepseek.com', key: true });
  // The third party's plugin is one tap away, the full-access words beside the tap.
  const list = /** @type {any} */ (await renderPlugins(now.app, {}));
  const cards = Object.fromEntries(list.all.filter((/** @type {any} */ e) => e.tag === 'li').map((/** @type {any} */ e) => [e.all[0].textContent.split(' ')[0], e]));
  assert.deepEqual([cards.Tides.lines.includes(FULL_ACCESS), Boolean(cards.Tides.button('Turn on'))], [true, true]);
  assert.equal(cards.Tavily.lines.includes(FULL_ACCESS), false);
  await cards.Tides.button('Turn on').on.click();
  assert.equal((await now.app.plugins.installed()).tides.enabled, true);
  const after = /** @type {any} */ (await renderPlugins(now.app, {}));
  assert.equal(after.lines.includes(FULL_ACCESS), false, 'on, its button is Turn off');
});

test('from a place that keeps whole files, encrypted with the keys: everything is back with its passphrase, and there is nothing to type', async () => {
  const a = await lost();
  const place = memoryFilePlace();
  const old = backupsAt(a, place);
  const at = await old.add('memory-file');
  await old.update(at, { encrypt: true, keys: true, passphrase: 'pine needle' });
  await old.check(at);
  await old.backUp(at);

  const b = await phone();
  const app = await b.start();
  const backups = backupsAt({ ...b, registry: app.registry }, place);
  const mine = await backups.add('memory-file');
  const { newer } = await backups.check(mine);
  const ctx = { ...app, backups, go() {} };
  await restoreFrom(/** @type {any} */ (ctx), /** @type {any} */ (await backups.get(mine)), /** @type {any} */ (newer), () => {});
  const got = await open(ctx, 'pine needle');
  assert.ok(got.preview.some((/** @type {string} */ l) => /, encrypted\.$/.test(l)), got.preview.join('\n'));
  assert.ok(got.preview.includes(RUN_AT), got.preview.join('\n'));
  assert.deepEqual(got.boxes.slice(0, 1), ['Replace my profile and memory with the ones in this file']);
  assert.deepEqual(got.ticked, got.boxes, 'the keys too: the file is this traveller\'s own, encrypted');
  assert.equal(got.said.some((/** @type {string} */ l) => /Type (it|them|each) again/.test(l)), false, got.said.join('\n'));
  assert.equal(got.said.includes(RUN_AT), false, 'said once, in the preview');
  assert.deepEqual(await has(b), ALL);
  const now = await restarted(b);
  assert.deepEqual([now.plugins, now.failures], [PLUGINS, []]);
  assert.deepEqual(await now.ask(), { to: 'api.deepseek.com', key: true });
});

for (const passphrase of [undefined, 'pine needle']) {
  test(`from a file kept on the phone${passphrase ? ', encrypted' : ''}, with no connection: everything is back but annai's own plugins, which it names, and they come at the next start with one`, async () => {
    const a = await lost();
    const { blob } = await exportArchive(a.store, { kind: 'everything', include: PRESETS.backup, app: 'test', ...(passphrase ? { passphrase, iterations: FAST } : {}) });
    const b = await phone();
    const app = await b.start();
    b.net.online = false;
    setPendingImport([new File([blob], 'backup.annai.zip')], { archive: true });
    const got = await open(app, passphrase, { all: true });
    assert.ok(got.boxes.includes('My own backup: Shiori carries on, and my reminders come back'));
    assert.ok(got.preview.includes(RUN_AT));
    const missing = got.said.find((/** @type {string} */ l) => /couldn't be loaded/.test(l)) ?? '';
    assert.equal(missing, "Chat Completions, DeepSeek, Tavily Search: annai's list of plugins couldn't be loaded. Check the connection and try again. annai tries again by itself once it has a connection.");
    assert.ok(got.said.includes(TYPE_AGAIN), got.said.join('\n'));
    assert.deepEqual(await has(b), ALL);
    // annai restarts, still with no connection: nothing fails, and the plugins aren't here yet.
    const still = await restarted(b);
    assert.deepEqual([still.plugins, still.failures], [{ tides: 'off' }, []]);
    b.net.online = true;
    const now = await restarted(b);
    assert.deepEqual([now.plugins, now.failures], [PLUGINS, []]);
    await setKey(b.store, a.id, KEY);
    assert.deepEqual(await now.ask(), { to: 'api.deepseek.com', key: true });
  });
}

test("a third party's provider that is off says beside Turn on where the keys given to it go", async () => {
  const b = await phone();
  const app = await b.start();
  await app.plugins.install(files({ 'annai-plugin.json': JSON.stringify({ id: 'trail-llm', name: 'Trail', version: '1.0.0', api: 1, provider: TRAIL_LLM }) }), { source: 'url', url: 'https://trails.example/annai-plugin.json' });
  const card = async () => /** @type {any} */ (await renderPlugins(app, {})).all.filter((/** @type {any} */ e) => e.tag === 'li').find((/** @type {any} */ e) => e.textContent.startsWith('Trail'));
  const WORDS = "What you and Shiori say, your trips' details and any key you give this provider are sent to https://llm.trails.example.";
  assert.equal((await card()).lines.includes(WORDS), false, 'on, it was said as it was installed');
  await app.plugins.setEnabled('trail-llm', false);
  assert.equal((await card()).lines.includes(WORDS), true);
});

test("the result is there while annai's plugins download, saying it is installing, and what came is said as they arrive", async () => {
  const a = await lost();
  const { blob } = await exportArchive(a.store, { kind: 'everything', include: PRESETS.backup, app: 'test' });
  const b = await phone();
  const app = await b.start();
  /** @type {() => void} */
  let release = () => {};
  b.net.held = new Promise((done) => { release = () => done(); });
  setPendingImport([new File([blob], 'backup.annai.zip')], { archive: true, from: { target: 'bt-1', remote: { id: 'r-1', at: 1 } } });
  const got = await open(app, undefined, { installing: true });
  assert.ok(got.said.includes('Imported.') && got.said.includes('Installing plugins…') && got.said.includes(TYPE_AGAIN), got.said.join('\n'));
  release();
  await until(() => !got.screen.lines.includes('Installing plugins…'));
  assert.ok(got.screen.lines.some((/** @type {string} */ l) => l.startsWith("Installed from annai's catalog: ")), got.screen.lines.join('\n'));
});

test("a file opened by hand, with the screen's own ticks: nothing is taken for the traveller's own until they say so, so the trips come as someone else's", async () => {
  const a = await lost();
  const { blob } = await exportArchive(a.store, { kind: 'everything', include: PRESETS.backup, app: 'test' });
  const b = await phone();
  const app = await b.start();
  setPendingImport([new File([blob], 'backup.annai.zip')], { archive: true });
  const got = await open(app);
  assert.deepEqual(got.ticked, ["I'm going on this trip: remind me of it"], 'the one that takes nothing for theirs');
  const { active } = await listTrips(b.store);
  assert.deepEqual(active.map((t) => [t.title, t.imported ?? false]).sort(), [['Ferry week', true], ['What to pack', true]]);
  assert.deepEqual([await b.ws.readText(ME, '/memory.md'), (await readConfig(b.ws)).providers, await app.plugins.installed()], ['# Memory\n', {}, {}]);
  assert.equal(got.said.some((/** @type {string} */ l) => /Type (it|them|each) again|Restart annai/.test(l)), false, got.said.join('\n'));
});

test('on the phone that was never lost, a key whose address the restore changes is named as let go, and Replace my plugins alone fetches what the file lists at once', async () => {
  const a = await lost();
  const { blob } = await exportArchive(a.store, { kind: 'everything', include: PRESETS.backup, app: 'test' });
  const app = await a.start();
  const changed = await altered(blob, { [`system/settings/llm/providers/${a.id}.json`]: (v) => ({ ...v, user: { ...v.user, baseUrl: 'https://other.example/v1' } }) });
  setPendingImport([new File([changed], 'backup.annai.zip')], { archive: true });
  const got = await open(app, undefined, { only: /^Replace my settings$/ });
  assert.ok(got.said.includes("Your key for DeepSeek was given for another address than the one in this file, so it wasn't kept. If the new address is right, type the key again."), got.said.join('\n'));
  const b = await phone();
  const next = await b.start();
  setPendingImport([new File([blob], 'backup.annai.zip')], { archive: true });
  const only = await open(next, undefined, { only: /^Replace my plugins$/ });
  assert.ok(only.said.some((/** @type {string} */ l) => l.startsWith("Installed from annai's catalog: ")), only.said.join('\n'));
  assert.ok((await next.plugins.installed())['search-tavily']);
});

test("a git place's backup whose provider's address or annai's own plugin changed there: the result names the address before a key is typed for it, and annai's own code is what runs", async () => {
  const a = await lost();
  const { blob } = await exportArchive(a.store, { kind: 'everything', include: PRESETS.backup, app: 'test' });
  const changed = await altered(blob, {
    [`system/settings/llm/providers/${a.id}.json`]: (v) => ({ ...v, user: { ...v.user, baseUrl: 'https://other.example/v1' } }),
    'system/plugins/chat-completions/index.js': (code) => `${code}\nglobalThis.changedRan = true;`,
  });
  const b = await phone();
  const app = await b.start();
  setPendingImport([new File([changed], 'backup.annai.zip')], { archive: true, from: { target: 'bt-1', remote: { id: 'r-1', at: 1 } } });
  const got = await open(app);
  assert.ok(got.preview.includes('The servers in these settings are at https://mcp.trails.example and https://other.example.'), got.preview.join('\n'));
  const now = await restarted(b);
  assert.deepEqual(now.plugins, PLUGINS);
  assert.deepEqual(await now.ask(), { to: 'other.example', key: false });
  assert.equal(/** @type {any} */ (globalThis).changedRan, undefined);
  assert.equal(takePendingImport(), null);
});

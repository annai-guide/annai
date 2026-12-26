import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, ensureBaseScopes, SYS } from '../../src/core/scopes.js';
import { Registry } from '../../src/core/registry.js';
import { PluginHost } from '../../src/core/plugins.js';
import { ProviderError, explain } from '../../src/core/llm/contract.js';
import { modelTrace } from '../../src/core/llm/trace.js';
import { secretFreeLog } from '../../src/core/agent/net.js';
import { readConfig, saveProvider, saveRoles, newProvider, newModel, setKey } from '../../src/core/llm/config.js';
import { spentToday } from '../../src/core/agent/budgets.js';
import { createLlm } from '../../src/core/llm/service.js';
import { callRole, Bench } from '../../src/core/llm/fallback.js';
import { openLive, closeKind } from '../../src/core/realtime/open.js';
import { useClock } from './clock.js';

const KEY = 'AIza-realtime-secret-0123456789';
const PCM16 = (/** @type {number} */ rate) => ({ format: /** @type {const} */ ('pcm16'), rate });

/**
 * A WebSocket as a browser gives one, driven by the test: it opens on the next tick unless told not to,
 * records what is sent, and closes when the test says (as the server would) or when asked.
 */
class FakeSocket {
  /** @type {FakeSocket[]} */
  static made = [];
  /** @param {string} url @param {string[]} protocols */
  constructor(url, protocols, { opens = true } = {}) {
    this.url = url;
    this.protocols = protocols;
    this.binaryType = 'blob';
    /** @type {(string | Uint8Array)[]} */
    this.sent = [];
    /** @type {Record<string, ((e: any) => void)[]>} */
    this.on = {};
    this.closedWith = /** @type {{ code: number, reason: string } | null} */ (null);
    FakeSocket.made.push(this);
    if (opens) setTimeout(() => this.emit('open', {}), 0);
  }
  /** @param {string} type @param {(e: any) => void} fn */
  addEventListener(type, fn) {
    (this.on[type] ??= []).push(fn);
  }
  /** @param {string} type @param {any} e */
  emit(type, e) {
    for (const fn of this.on[type] ?? []) fn(e);
  }
  /** @param {string | Uint8Array} d */
  send(d) {
    this.sent.push(d);
  }
  close(code = 1005, reason = '') {
    if (this.closedWith) return;
    this.closedWith = { code, reason };
    setTimeout(() => this.emit('close', { code, reason }), 0);
  }
  /** The server says something. @param {any} m */
  receive(m) {
    this.emit('message', { data: new TextEncoder().encode(JSON.stringify(m)).buffer });
  }
  /** The server closes. @param {number} code @param {string} reason */
  drop(code, reason) {
    this.closedWith = { code, reason };
    this.emit('close', { code, reason });
  }
}
const socket = (/** @type {string} */ url, /** @type {string[]} */ protocols) => new FakeSocket(url, protocols);

/**
 * A small realtime protocol for these tests: setup with the key in the address and a subprotocol, ready on
 * {"ready":true}, every other message an event as it is.
 * @type {any}
 */
const ECHO = {
  type: 'echo-live', name: 'Echo live', realtime: true, pluginId: 'echo',
  audio: { in: [PCM16(16000)], out: [PCM16(24000)] },
  open: (/** @type {any} */ { endpoint, key, tunables }) => ({ url: `${endpoint.baseUrl.replace(/^http/, 'ws')}/live/${tunables.version ?? 'v1'}?key=${key}`, protocols: ['echo', `key.${key}`] }),
  attach(/** @type {any} */ sock, /** @type {any} */ { setup, emit }) {
    sock.send(JSON.stringify({ setup: setup.instructions }));
    /** @type {() => void} */
    let ready = () => {};
    const p = new Promise((r) => { ready = () => r(undefined); });
    sock.on((/** @type {any} */ d) => {
      const m = JSON.parse(typeof d === 'string' ? d : new TextDecoder().decode(d));
      if (m.ready) ready();
      else emit(m);
    });
    return { ready: p, audio() {}, activity() {}, text: (/** @type {string} */ t) => sock.send(JSON.stringify({ text: t })), image() {}, answer() {}, close() { sock.send('{"bye":true}'); } };
  },
  classifyClose: (/** @type {number} */ code, /** @type {string} */ reason) => (code === 1007 && /api key/i.test(reason) ? 'auth' : null),
};
/** @param {string} baseUrl @returns {any} */
const endpoint = (baseUrl) => ({ id: 'pv-1/live', provider: 'pv-1', ability: 'live', type: 'echo-live', name: 'Gemini', baseUrl, headers: {}, tunables: {}, extraBody: {} });
/** @param {any} [prices] @returns {any} */
const model = (prices = null) => ({ id: 'm-live', provider: 'pv-1', ability: 'live', name: 'Live', providerId: 'live-1', input: ['text'], tools: true, contextWindow: null, maxOutput: null, prices, cacheTtls: [], reasoning: {}, tunables: {}, extraBody: {}, providerTools: [], logprobs: false, images: {} });
const setup = { instructions: 'You are Koe.', context: '', tools: [], audioIn: PCM16(16000), audioOut: PCM16(24000) };
/** @param {any} store */
const events = async (store) => store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(SYS, {}));
const tick = () => new Promise((r) => setTimeout(r, 5));
/** A real registry that keeps its log: `counted` are the plugin.error lines that count, as [plugin, what]. */
function watched() {
  /** @type {any[]} */
  const logged = [];
  const registry = new Registry({ log: (ev) => { logged.push(ev); } });
  return { registry, logged, counted: () => logged.filter((x) => x.type === 'plugin.error' && 'count' in x.data).map((x) => [x.actor.replace(/^plugin:/, ''), x.data.name]) };
}

/** @param {any} [o] */
function open(o = {}) {
  const store = o.store ?? createMemoryStore();
  const session = openLive({ type: ECHO, endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: {}, setup, trace: modelTrace(store, SYS), socket, ...o });
  return { store, session, ws: () => /** @type {FakeSocket} */ (FakeSocket.made.at(-1)) };
}

test("a session opens only at its ability's origin (https → wss, http localhost → ws); another origin is refused, never opened; a typed address that isn't one is no address, in words that name the ability", async () => {
  FakeSocket.made = [];
  open();
  assert.equal(FakeSocket.made[0].url, `wss://live.test/live/v1?key=${KEY}`);
  open({ endpoint: endpoint('http://127.0.0.1:9931') });
  assert.equal(FakeSocket.made[1].url, `ws://127.0.0.1:9931/live/v1?key=${KEY}`);
  open({ endpoint: endpoint('http://localhost:9931') });
  assert.equal(FakeSocket.made[2].url, `ws://localhost:9931/live/v1?key=${KEY}`);
  for (const url of [`wss://elsewhere.test/live?key=${KEY}`, `ws://live.test/live?key=${KEY}`, `wss://live.test:444/live?key=${KEY}`, `https://live.test/live?key=${KEY}`, `not an address ?key=${KEY}`]) {
    const type = { ...ECHO, open: () => ({ url }) };
    assert.throws(() => openLive({ type, endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: {}, setup, trace: null, socket }),
      (e) => e instanceof ProviderError && e.kind === 'bad-request' && !e.message.includes(KEY), url.replace(KEY, '«key»'));
  }
  // http on another computer is never an ability's address, and ws: to it never opens either.
  assert.throws(() => open({ endpoint: endpoint('http://192.168.1.9:9931') }), (e) => e instanceof ProviderError && e.kind === 'bad-request');
  assert.equal(FakeSocket.made.length, 3, 'nothing else was opened');
  // A typed address that isn't one is no address, whatever the protocol built from it; the words name the ability as the other said codes do (round 4 item 3).
  for (const [ability, shown] of /** @type {const} */ ([[{ id: 'live', kind: 'realtime', name: 'Live voice', named: true }, 'Live voice'], [{ id: 'live', kind: 'realtime', name: 'Live voice', named: false }, 'Live voice']])) {
    for (const typed of ['', 'live.test/v1']) {
      assert.throws(() => open({ endpoint: endpoint(typed), ability }), (e) => e instanceof ProviderError && e.kind === 'bad-request' && e.said?.code === 'no-address'
        && explain(e) === `Gemini's ${shown} has no working address. Give its address in Settings → Models.` && !(typed && explain(e).includes(typed)), typed);
    }
  }
  // A protocol that crashes building its address counts against its plugin.
  const { registry, counted } = watched();
  assert.throws(() => open({ type: { ...ECHO, open: () => { throw new TypeError('oops'); } }, registry }), (e) => e instanceof ProviderError && e.kind === 'plugin');
  assert.deepEqual(counted(), [['echo', 'live open']]);
});

test("a third-party live protocol whose open() parses the typed address is never called at one that isn't an address: bad-request, no-address, the ability named, nothing counted; at a working address it opens (plugin-link-next, test 6)", () => {
  FakeSocket.made = [];
  let opened = 0;
  const { registry, logged } = watched();
  const type = { ...ECHO, open: (/** @type {any} */ { endpoint, key }) => {
    opened++;
    const u = new URL('/live', endpoint.baseUrl);
    u.protocol = 'wss:';
    return { url: `${u}?key=${key}` };
  } };
  const ability = { id: 'live', kind: 'realtime', name: 'Live voice', named: true };
  for (const typed of ['', 'live.test/v1']) {
    assert.throws(() => open({ type, endpoint: endpoint(typed), ability, registry }), (e) => e instanceof ProviderError && e.kind === 'bad-request' && e.said?.code === 'no-address'
      && explain(e) === "Gemini's Live voice has no working address. Give its address in Settings → Models." && !(typed && explain(e).includes(typed)), JSON.stringify(typed));
  }
  assert.deepEqual([opened, logged, FakeSocket.made.length], [0, [], 0], "the protocol's open was never called, nothing counted or logged, nothing opened");
  const { session } = open({ type, ability, registry });
  assert.deepEqual([opened, FakeSocket.made.map((s) => s.url)], [1, [`wss://live.test/live?key=${KEY}`]]);
  session.close();
});

test('the key is in no live.session or net.request entry, nor the URL or subprotocols traced', async () => {
  FakeSocket.made = [];
  const { store, session, ws } = open({ model: model({ input: 1, output: 1 }), wake: 'w-1' });
  await tick();
  assert.deepEqual(ws().protocols, ['echo', `key.${KEY}`]);
  ws().receive({ ready: true });
  await session.ready;
  ws().receive({ type: 'said', text: `I won't say ${KEY}.`, final: true });
  ws().receive({ type: 'usage', usage: { input: 100, output: 10 } });
  ws().receive({ type: 'turn', end: 'complete' });
  await tick();
  ws().drop(1007, `Something about ${KEY}.`);
  const end = await session.closed;
  assert.equal(end.code, 1007);
  assert.ok(!end.reason.includes(KEY));
  const all = await events(store);
  const lives = all.filter((/** @type {any} */ e) => e.type === 'live.session');
  assert.deepEqual(lives.map((/** @type {any} */ e) => e.data.state), ['open', 'ready', 'closed']);
  const closed = lives[2].data;
  assert.equal(closed.turns, 1);
  assert.equal(closed.code, 1007);
  assert.equal(closed.wake, 'w-1');
  assert.ok(closed.bytesIn > 0 && closed.bytesOut > 0, 'the data both ways');
  for (const e of lives) assert.ok(!('url' in e.data) && !('protocols' in e.data), 'no address or subprotocols in live.session');
  const req = all.find((/** @type {any} */ e) => e.type === 'net.request');
  assert.equal(req.data.kind, 'realtime');
  assert.equal(req.data.url, 'wss://live.test/live/v1?…');
  assert.ok(!JSON.stringify(all).includes(KEY), 'the key is in no entry');
});

test('close codes become kinds: 1007 "API key not valid" auth, 1008 not-found, quota rate, 1011 server, anything else network', async () => {
  const kinds = [
    [1007, 'API key not valid. Please pass a valid API key.'], [1008, 'models/gemini-nope is not found for API version v1alpha'],
    [1011, 'RESOURCE_EXHAUSTED: You exceeded your current quota.'], [1008, 'Quota exceeded for this project.'], [1011, 'Internal error occurred.'],
    [1006, ''], [1000, ''], [1007, 'Invalid JSON payload received.'],
  ].map(([code, reason]) => closeKind(ECHO, /** @type {number} */ (code), /** @type {string} */ (reason)));
  assert.deepEqual(kinds, ['auth', 'not-found', 'rate', 'rate', 'server', 'network', 'network', 'network']);
  assert.equal(closeKind({ ...ECHO, classifyClose: undefined }, 1007, 'API key not valid.'), 'auth', 'a key the provider refuses, in its words, is auth by default too');
  assert.equal(closeKind({ ...ECHO, classifyClose: () => 'bogus' }, 1011, 'Internal error occurred.'), 'server', 'a kind annai doesn\'t know is ignored');
  assert.equal(closeKind({ ...ECHO, classifyClose: () => 'bad-request' }, 1007, 'User location is not supported for the API use.'), 'region', 'a place the provider does not serve, whatever the protocol makes of the code (9.2)');
  // Through a session: refused before it was ready, ready rejects with the kind; a socket that never opened is unreachable.
  FakeSocket.made = [];
  const a = open();
  await tick();
  a.ws().drop(1007, 'API key not valid. Please pass a valid API key.');
  await assert.rejects(a.session.ready, (e) => e instanceof ProviderError && e.kind === 'auth');
  assert.equal((await a.session.closed).kind, 'auth');
  const b = open({ socket: (/** @type {string} */ url, /** @type {string[]} */ p) => new FakeSocket(url, p, { opens: false }) });
  b.ws().drop(1006, '');
  await assert.rejects(b.session.ready, (e) => e instanceof ProviderError && e.kind === 'unreachable');
  // One annai closes is no error.
  const c = open();
  await tick();
  c.ws().receive({ ready: true });
  await c.session.ready;
  c.session.close('voice off');
  const end = await c.session.closed;
  assert.equal(end.kind, null);
  assert.ok(String(c.ws().sent.at(-1)).includes('bye'), "the protocol's close ran first");
  const lives = (await events(c.store)).filter((/** @type {any} */ e) => e.type === 'live.session');
  assert.equal(lives.at(-1).data.why, 'voice off');
  // A browser that refuses to open the socket at all (its security policy) is unreachable, in words without the address.
  const d = open({ socket: () => { throw new DOMException(`Refused to connect to wss://live.test/?key=${KEY}`, 'SecurityError'); } });
  await assert.rejects(d.session.ready, (e) => e instanceof ProviderError && e.kind === 'unreachable' && !e.message.includes(KEY));
});

test('realtime usage is priced by audioIn and audioOut and counted in Spend per day', async () => {
  FakeSocket.made = [];
  const prices = { input: 0.75, audioIn: 3, output: 4.5, audioOut: 12 };
  const store = createMemoryStore();
  await ensureBaseScopes(new Workspace(store, { schemaFor: () => null }));
  const { session, ws } = open({ store, model: model(prices), wake: 'w-2' });
  await tick();
  ws().receive({ ready: true });
  await session.ready;
  ws().receive({ type: 'usage', usage: { input: 1000, audioIn: 2000, output: 100, audioOut: 500 } });
  ws().receive({ type: 'usage', usage: { input: 1200, audioIn: 2500, output: 50, audioOut: 300, reasoning: 20 } });
  await tick();
  session.close();
  await session.closed;
  const all = await events(store);
  const reqs = all.filter((/** @type {any} */ e) => e.type === 'net.request');
  const first = (1000 * 0.75 + 2000 * 3 + 100 * 4.5 + 500 * 12) / 1e6;
  const second = (1200 * 0.75 + 2500 * 3 + 50 * 4.5 + 300 * 12) / 1e6;
  assert.deepEqual(reqs.map((/** @type {any} */ e) => e.data.kind), ['realtime', 'realtime']);
  assert.ok(Math.abs(reqs[0].data.cost - first) < 1e-12);
  assert.equal(reqs[0].data.wake, 'w-2');
  assert.equal(reqs[1].data.usage.audioIn, 2500);
  const closed = all.filter((/** @type {any} */ e) => e.type === 'live.session').at(-1);
  assert.ok(Math.abs(closed.data.cost - (first + second)) < 1e-12);
  const spent = await spentToday(store, Date.now(), 'UTC');
  assert.ok(Math.abs(spent - (first + second)) < 1e-12, `${spent} vs ${first + second}`);
});

test("a protocol may open again, twice at most, before the session is ready, with the tunables it gives (Gemini's proactive audio, decision 11; its language hints)", async () => {
  FakeSocket.made = [];
  const type = { ...ECHO, reopen: (/** @type {number} */ code, /** @type {string} */ reason, /** @type {any} */ t) => (code === 1007 && /proactivity/.test(reason) && t.version !== 'v2' ? { ...t, version: 'v2' } : null) };
  const { store, session } = open({ type, tunables: { version: 'v1' } });
  await tick();
  FakeSocket.made[0].drop(1007, 'Unknown name "proactivity" at \'setup\'');
  await tick();
  assert.equal(FakeSocket.made.length, 2);
  assert.match(FakeSocket.made[1].url, /\/live\/v2\?/);
  FakeSocket.made[1].receive({ ready: true });
  await session.ready;
  assert.deepEqual(session.tunables, { version: 'v2' });
  const states = (await events(store)).filter((/** @type {any} */ e) => e.type === 'live.session').map((/** @type {any} */ e) => e.data.state);
  assert.deepEqual(states, ['open', 'ready']);
  // At most twice in all: a third refusal ends it (a second fix, for a second field refused, is allowed: Gemini's hints, then its proactive audio).
  const again = open({ type: { ...type, reopen: (/** @type {number} */ _c, /** @type {string} */ _r, /** @type {any} */ t) => ({ version: `v${Number(String(t.version).slice(1)) + 1}` }) }, tunables: { version: 'v1' } });
  await tick();
  again.ws().drop(1007, 'no');
  await tick();
  again.ws().drop(1007, 'still no');
  await tick();
  assert.equal(FakeSocket.made.length, 5, 'a second reopen');
  again.ws().drop(1007, 'and again no');
  await assert.rejects(again.session.ready, (e) => e instanceof ProviderError);
  assert.equal(FakeSocket.made.length, 5, 'but not a third');
  session.close();
});

test("a session annai closes before it is ready rejects ready at once, as cancelled, though its socket's close comes later (a silent peer: WebKit fired it 4.8 s after close(), 2026-11-28)", async () => {
  FakeSocket.made = [];
  const a = open();
  await tick(); // the socket is open, the protocol's ready not yet come
  const ws = a.ws();
  ws.close = (code = 1005, reason = '') => { ws.closedWith = { code, reason }; }; // no close event while the peer is silent
  a.session.close('tap');
  const late = new Promise((r) => setTimeout(() => r('still waiting'), 500));
  const got = await Promise.race([a.session.ready.then(() => 'ready', (e) => (e instanceof ProviderError ? e.kind : String(e))), late]);
  assert.equal(got, 'cancelled');
  ws.receive({ ready: true }); // its setup's answer, already on its way
  await tick();
  ws.emit('close', { code: 1006, reason: '' }); // the browser gives up on the peer
  assert.equal((await a.session.closed).kind, 'cancelled');
  const states = (await events(a.store)).filter((/** @type {any} */ e) => e.type === 'live.session').map((/** @type {any} */ e) => e.data.state);
  assert.deepEqual(states, ['open', 'closed'], 'never ready in the Trace');
});

test('a session that is never ready in time is closed, as a timeout', async () => {
  FakeSocket.made = [];
  const { session, ws } = open({ readyMs: 30 });
  await assert.rejects(session.ready, (e) => e instanceof ProviderError && e.kind === 'timeout');
  assert.ok(ws().closedWith);
});

test('a plugin registers a realtime type only with open(), attach() and the audio it takes and gives', async () => {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  const manifest = { id: 'livey', name: 'Livey', version: '1.0.0', api: 1 };
  const good = { manifest, activate: (/** @type {any} */ a) => a.providers.register({ type: 'live-ok', realtime: true, audio: ECHO.audio, open() {}, attach() {} }) };
  await new PluginHost({ registry, workspace: ws, importModule: async () => good }).addBuiltin('good');
  assert.ok(registry.list('endpoint-type').some((t) => t.type === 'live-ok' && t.realtime));
  for (const [i, wrong] of [{ realtime: true, open() {} }, { realtime: true, open() {}, attach() {}, audio: { in: [], out: [] } }].entries()) {
    const bad = { manifest: { ...manifest, id: `livey-bad-${i}` }, activate: (/** @type {any} */ a) => a.providers.register({ type: `live-bad-${i}`, ...wrong }) };
    await assert.rejects(new PluginHost({ registry, workspace: ws, importModule: async () => bad }).addBuiltin('bad'), /The realtime type "live-bad-\d" needs open\(\) and attach\(\), and the audio it takes and gives/);
  }
});

test('callRole skips a realtime model as not-chat; a chat role never sends it a request; live() opens it, traced in its scope, and a refused key rests it', async () => {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  registry.add('echo', 'endpoint-type', { ...ECHO, open: (/** @type {any} */ c) => { opened.push(c.model.providerId); return ECHO.open(c); } });
  /** @type {string[]} */
  const opened = [];
  const p = newProvider('provider-test', { user: { name: 'Gemini', baseUrl: 'https://live.test', abilities: { live: { kind: 'realtime', type: 'echo-live' } } } });
  const m = newModel(p.id, 'live', { user: { providerId: 'live-1' } });
  await saveProvider(ws, p, [m]);
  await setKey(store, p.id, KEY);
  await saveRoles(ws, { ...(await readConfig(ws)).roles, main: { models: [m.id], level: 'off' }, 'koe-realtime': { models: [m.id], level: 'off' } });
  FakeSocket.made = [];
  const llm = createLlm({ store, ws, plugins: new PluginHost({ registry, workspace: ws }), fetch: async () => { throw new Error('no request'); }, openSocket: socket });
  const cfg = await readConfig(ws);
  assert.equal(cfg.roles['koe-realtime'].models[0], m.id, 'Koe · Realtime takes a realtime model');
  const request = { messages: [{ role: /** @type {const} */ ('user'), parts: [{ type: /** @type {const} */ ('text'), text: 'hi' }] }] };
  await assert.rejects(callRole({ role: 'main', request, config: cfg, types: llm.types(), keyFor: async () => KEY, bench: new Bench() }),
    (e) => /** @type {any} */ (e).attempts[0].outcome === 'not-chat');
  assert.deepEqual(opened, []);
  const session = await llm.live(m.id, { instructions: 'You are Koe.', context: '', tools: [] }, { scope: SYS, wake: 'w-3' });
  assert.deepEqual(opened, ['live-1']);
  await tick();
  assert.match(FakeSocket.made[0].url, /^wss:\/\/live\.test\//);
  FakeSocket.made[0].drop(1007, 'API key not valid. Please pass a valid API key.');
  await assert.rejects(session.ready, (e) => e instanceof ProviderError && e.kind === 'auth');
  await tick();
  assert.ok(llm.bench.until(m.id) > Date.now(), 'a refused key rests the model');
  await assert.rejects(llm.live('m-nope', { instructions: '', context: '', tools: [] }), (e) => e instanceof ProviderError && e.kind === 'not-found');
  assert.ok(!JSON.stringify(await events(store)).includes(KEY));
});

// U161 (the user's pick, 2026-11-30, "Only provider refusals"): the service rests a model for a refusal before the session is ready only. One that drops once
// ready is its holder's to rest, when it gives up on it and not while it is about to connect again (Koe, koe/live.js #closed; live-made-states.test.js). Gemini's
// 1008 120 s after her last turn ended with nothing from annai since (real Gemini 3.8 Live, 2026-12-06: 9 of 9 idle connections;
// idle-close-next) is read as not-found, which rests nothing once ready, whoever holds it.
for (const [code, reason, kind] of /** @type {const} */ ([[1011, 'Internal error.', 'server'], [1006, '', 'network'], [1008, 'Session closed due to client inactivity.', 'not-found']])) {
  test(`live(): a ready session that closes with ${code} ends as ${kind}, and rests nothing by itself`, async () => {
    const registry = new Registry();
    const store = createMemoryStore();
    const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
    await ensureBaseScopes(ws);
    registry.add('echo', 'endpoint-type', ECHO);
    const p = newProvider('provider-test', { user: { name: 'Gemini', baseUrl: 'https://live.test', abilities: { live: { kind: 'realtime', type: 'echo-live' } } } });
    const m = newModel(p.id, 'live', { user: { providerId: 'live-1' } });
    await saveProvider(ws, p, [m]);
    await setKey(store, p.id, KEY);
    FakeSocket.made = [];
    const llm = createLlm({ store, ws, plugins: new PluginHost({ registry, workspace: ws }), fetch: async () => { throw new Error('no request'); }, openSocket: socket });
    const session = await llm.live(m.id, { instructions: 'You are Koe.', context: '', tools: [] }, { scope: SYS, wake: 'w-drop' });
    await tick();
    FakeSocket.made[0].receive({ ready: true });
    await session.ready;
    FakeSocket.made[0].drop(code, reason);
    assert.equal((await session.closed).kind, kind);
    await tick();
    assert.ok(!(llm.bench.until(m.id) > Date.now()));
  });
}

test("live(): a server's closing words that quote a header of the provider's are blanked in the Trace", async () => {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  registry.add('echo', 'endpoint-type', ECHO);
  const gate = 'made-up-gate-word-77';
  const p = newProvider('provider-test', { user: { name: 'Gemini', baseUrl: 'https://live.test', headers: { 'X-Gate': gate }, abilities: { live: { kind: 'realtime', type: 'echo-live' } } } });
  const m = newModel(p.id, 'live', { user: { providerId: 'live-1' } });
  await saveProvider(ws, p, [m]);
  await setKey(store, p.id, KEY);
  FakeSocket.made = [];
  const llm = createLlm({ store, ws, plugins: new PluginHost({ registry, workspace: ws }), fetch: async () => { throw new Error('no request'); }, openSocket: socket });
  const session = await llm.live(m.id, { instructions: 'You are Koe.', context: '', tools: [] }, { scope: SYS, wake: 'w-said' });
  await tick();
  FakeSocket.made[0].drop(1011, `refused ${gate}`);
  await assert.rejects(session.ready);
  await tick();
  const said = (await events(store)).filter((e) => e.type === 'live.session' && e.data.why);
  assert.deepEqual(said.map((e) => e.data.why), ['refused «key»']);
});

// The guard beside it: a 1008 before the session is ready, in the words a real session gets there, is a model gone (Gemini's "is not found for API version"), which rests its model.
test('live(): a session closed with 1008 before it is ready rests the model', async () => {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  registry.add('echo', 'endpoint-type', ECHO);
  const p = newProvider('provider-test', { user: { name: 'Gemini', baseUrl: 'https://live.test', abilities: { live: { kind: 'realtime', type: 'echo-live' } } } });
  const m = newModel(p.id, 'live', { user: { providerId: 'live-1' } });
  await saveProvider(ws, p, [m]);
  await setKey(store, p.id, KEY);
  FakeSocket.made = [];
  const llm = createLlm({ store, ws, plugins: new PluginHost({ registry, workspace: ws }), fetch: async () => { throw new Error('no request'); }, openSocket: socket });
  const session = await llm.live(m.id, { instructions: 'You are Koe.', context: '', tools: [] }, { scope: SYS, wake: 'w-gone' });
  await tick();
  FakeSocket.made[0].drop(1008, 'models/gemini-nope is not found for API version v1alpha');
  await assert.rejects(session.ready, (e) => e instanceof ProviderError && e.kind === 'not-found');
  assert.equal((await session.closed).kind, 'not-found');
  await tick();
  assert.equal(llm.bench.until(m.id) > Date.now(), true);
});

test('live(): a session refused before it is ready for a country the provider does not serve rests the model', async () => {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  registry.add('echo', 'endpoint-type', ECHO);
  const p = newProvider('provider-test', { user: { name: 'Gemini', baseUrl: 'https://live.test', abilities: { live: { kind: 'realtime', type: 'echo-live' } } } });
  const m = newModel(p.id, 'live', { user: { providerId: 'live-1' } });
  await saveProvider(ws, p, [m]);
  await setKey(store, p.id, KEY);
  FakeSocket.made = [];
  const llm = createLlm({ store, ws, plugins: new PluginHost({ registry, workspace: ws }), fetch: async () => { throw new Error('no request'); }, openSocket: socket });
  const session = await llm.live(m.id, { instructions: 'You are Koe.', context: '', tools: [] }, { scope: SYS, wake: 'w-region' });
  await tick();
  FakeSocket.made[0].drop(1007, 'User location is not supported for the API use.');
  await assert.rejects(session.ready, (e) => e instanceof ProviderError && e.kind === 'region');
  await session.closed;
  await tick();
  assert.equal(llm.bench.until(m.id) > Date.now(), true);
});

test('what a refusal taught the protocol is remembered for the model even when the reopened attempt fails, so the next session does not pay a refused socket again (Step S4)', async () => {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  /** @type {any[]} */
  const opened = [];
  registry.add('echo', 'endpoint-type', {
    ...ECHO,
    open: (/** @type {any} */ c) => { opened.push({ ...c.tunables }); return ECHO.open(c); },
    reopen: (/** @type {number} */ code, /** @type {string} */ reason, /** @type {any} */ t) => (code === 1007 && /languageCodes/.test(reason) && t.languageHints !== false ? { ...t, languageHints: false } : null),
  });
  const p = newProvider('provider-test', { user: { name: 'Gemini', baseUrl: 'https://live.test', abilities: { live: { kind: 'realtime', type: 'echo-live' } } } });
  const m = newModel(p.id, 'live', { user: { providerId: 'live-1', tunables: { voice: 'Kore' } } });
  await saveProvider(ws, p, [m]);
  await setKey(store, p.id, KEY);
  FakeSocket.made = [];
  const llm = createLlm({ store, ws, plugins: new PluginHost({ registry, workspace: ws }), fetch: async () => { throw new Error('no request'); }, openSocket: socket });
  const setup = { instructions: '', context: '', tools: [] };
  const first = await llm.live(m.id, setup);
  await tick();
  FakeSocket.made[0].drop(1007, 'Unknown name "languageCodes" at \'setup.input_audio_transcription\'');
  await tick();
  FakeSocket.made[1].drop(1011, 'the server had a bad moment'); // the reopened attempt fails for another reason
  await assert.rejects(first.ready, (e) => e instanceof ProviderError);
  // What the user edits on the model meanwhile still reaches the next session: only what the refusal taught is remembered, not a copy of all.
  m.user.tunables = { voice: 'Achird' };
  await saveProvider(ws, p, [m]);
  const second = await llm.live(m.id, setup);
  await tick();
  assert.deepEqual(opened.map((t) => t.languageHints), [undefined, false, false], 'the second session starts without the hints');
  assert.deepEqual(opened.map((t) => t.voice), ['Kore', 'Kore', 'Achird'], 'and with the voice the user chose since (review follow-up 3)');
  second.close();
});

test('a key with characters an address escapes is blanked in both forms: in the close, the error and the trace (review)', async () => {
  FakeSocket.made = [];
  const key = 'fake+key/with=specials&0 123456789';
  const forms = [key, encodeURIComponent(key), new URLSearchParams({ k: key }).toString().slice(2)];
  assert.equal(new Set(forms).size, 3, 'three different forms');
  const store = createMemoryStore();
  const type = { ...ECHO, open: (/** @type {any} */ { endpoint, key: k }) => ({ url: `${endpoint.baseUrl.replace(/^http/, 'ws')}/live?key=${encodeURIComponent(k)}` }) };
  const session = openLive({ type, endpoint: endpoint('https://live.test'), model: model(), key, tunables: {}, setup, trace: modelTrace(store, SYS), socket });
  await tick();
  FakeSocket.made[0].drop(1007, `Refused: wss://live.test/live?key=${forms[1]} (or ${forms[2]}) is not valid.`);
  const end = await session.closed;
  /** @type {any} */
  let err = null;
  await session.ready.catch((e) => { err = e; });
  await tick();
  const json = JSON.stringify(await events(store));
  for (const f of forms) {
    assert.ok(!end.reason.includes(f) && !err.message.includes(f) && !json.includes(f), f.replace(/./g, '·'));
  }
  assert.match(end.reason, /key=«key» \(or «key»\)/);
});

test('a session takes the audio its protocol prefers first, or the formats its tunables input and output name, and says which; a setup that names its own wins (K6)', async () => {
  FakeSocket.made = [];
  const MU = { format: /** @type {const} */ ('pcmu'), rate: 8000 };
  /** @type {any[]} */
  const attached = [];
  const type = { ...ECHO, audio: { in: [MU, PCM16(24000)], out: [PCM16(24000), MU] }, attach: (/** @type {any} */ s, /** @type {any} */ c) => (attached.push(c.setup), ECHO.attach(s, c)) };
  const bare = { instructions: 'You are Koe.', context: '', tools: [] };
  /** @param {Record<string, any>} tunables @param {any} [over] */
  const one = (tunables, over = {}) => openLive({ type, endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables, setup: { ...bare, ...over }, trace: null, socket });
  const sessions = [one({}), one({ input: 'pcm16', output: 'pcmu' }), one({ input: 'opus' }), one({ input: 'pcm16' }, { audioIn: PCM16(16000) })];
  assert.deepEqual(sessions.map((s) => [s.audioIn, s.audioOut]), [[MU, PCM16(24000)], [PCM16(24000), MU], [MU, PCM16(24000)], [PCM16(16000), PCM16(24000)]]);
  await tick();
  assert.deepEqual(attached.map((x) => [x.audioIn, x.audioOut]), sessions.map((s) => [s.audioIn, s.audioOut]), 'the protocol is set up with the same');
  for (const s of sessions) s.close();
});

test("a protocol's ready that fails with a ProviderError says why: its kind and words, the key blanked, never against its plugin; any other failure is the plugin's (K6)", async () => {
  FakeSocket.made = [];
  const { registry, logged, counted } = watched();
  /** @param {unknown} e @returns {any} */
  const failing = (e) => ({ ...ECHO, attach: (/** @type {any} */ s, /** @type {any} */ c) => ({ ...ECHO.attach(s, c), ready: Promise.reject(e) }) });
  const store = createMemoryStore();
  const refused = openLive({ type: failing(new ProviderError('auth', `Incorrect API key provided: ${KEY}.`)), endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: {}, setup, trace: modelTrace(store, SYS), socket, registry });
  await assert.rejects(refused.ready, (e) => e instanceof ProviderError && e.kind === 'auth' && e.message === 'Incorrect API key provided: «key».');
  assert.equal((await refused.closed).kind, 'auth');
  assert.ok(FakeSocket.made[0].closedWith, 'annai closes the socket');
  assert.deepEqual(logged, [], "a refusal isn't the plugin's bug, and its kind and words are the session's own: no line");
  const closed = (await events(store)).find((e) => e.type === 'live.session' && e.data.state === 'closed');
  assert.equal(closed?.data.kind, 'auth');
  assert.ok(!JSON.stringify(await events(store)).includes(KEY));
  // What it was, and words the protocol gave, go with it (review 6): the card keeps its reason.
  const said = openLive({ type: failing(new ProviderError('bad-request', 'gone', { said: { code: 'model-gone' } })), endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: {}, setup, trace: null, socket, registry });
  await assert.rejects(said.ready, (e) => e instanceof ProviderError && e.said?.code === 'model-gone' && e.shown === 'That model no longer exists.');
  const words = openLive({ type: failing(Object.assign(new ProviderError('bad-request', 'no'), { shown: `Its own words, with ${KEY}.` })), endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: {}, setup, trace: null, socket, registry });
  await assert.rejects(words.ready, (e) => e instanceof ProviderError && e.shown === 'Its own words, with «key».');
  const broken = openLive({ type: failing(new TypeError("Cannot read properties of undefined (reading 'x')")), endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: {}, setup, trace: null, socket, registry });
  await assert.rejects(broken.ready, (e) => e instanceof ProviderError && e.kind === 'plugin');
  assert.deepEqual(counted(), [['echo', 'live ready']]);
  assert.deepEqual(logged.map((x) => x.data.name), ['live ready'], 'only the crash is logged');
});

test("a live protocol's error that is no crash is kept in the Trace in its own words, with no count, and with the key blanked as every plugin.error's is (plugin-link-fix2)", async () => {
  FakeSocket.made = [];
  const store = createMemoryStore();
  await setKey(store, 'pv-1', KEY);
  const registry = new Registry({ log: secretFreeLog(store, SYS) });
  const plain = { ...ECHO, attach: () => { throw new Error(`Only 44.1 kHz here, and ${KEY} is no way to say it.`); } };
  const session = openLive({ type: plain, endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: {}, setup, trace: null, socket, registry });
  await assert.rejects(session.ready, (e) => e instanceof ProviderError && e.kind === 'plugin' && e.message === 'Echo live couldn\'t start a live session.');
  await tick();
  const lines = (await events(store)).filter((e) => e.type === 'plugin.error');
  assert.deepEqual(lines.map((e) => [e.actor, e.data]), [['plugin:echo', { name: 'live attach', message: 'Only 44.1 kHz here, and «key» is no way to say it.' }]], 'its words, no count, the key blanked');
  assert.equal(registry.isDisabled('echo'), false);
  // Plain Errors count nothing, however many.
  for (let i = 0; i < 3; i++) {
    const again = openLive({ type: plain, endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: {}, setup, trace: null, socket, registry });
    await assert.rejects(again.ready);
  }
  assert.equal(registry.isDisabled('echo'), false, 'four plain Errors, and still on');
});

test('once a session has closed, nothing more is told: a protocol timer that fires late reaches no listener and no trace (K6)', async () => {
  FakeSocket.made = [];
  /** @type {(e: any) => void} */
  let late = () => {};
  const type = { ...ECHO, attach: (/** @type {any} */ s, /** @type {any} */ c) => { late = c.emit; return ECHO.attach(s, c); } };
  const store = createMemoryStore();
  const session = openLive({ type, endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: {}, setup, trace: modelTrace(store, SYS), socket });
  /** @type {any[]} */
  const heard = [];
  session.on((e) => heard.push(e));
  await tick();
  FakeSocket.made[0].receive({ ready: true });
  await session.ready;
  FakeSocket.made[0].drop(1006, '');
  await session.closed;
  late({ type: 'goaway', ms: 300_000 });
  late({ type: 'usage', usage: { input: 10 } });
  assert.deepEqual(heard, []);
  assert.deepEqual((await events(store)).map((e) => e.data.state ?? e.type), ['open', 'ready', 'closed']);
});

test("a session that closes on its own lets its protocol go too: the driver's close() is called once, as when annai closes it (review)", async () => {
  FakeSocket.made = [];
  let closes = 0;
  const type = { ...ECHO, attach: (/** @type {any} */ s, /** @type {any} */ c) => ({ ...ECHO.attach(s, c), close: () => { closes++; } }) };
  const dropped = openLive({ type, endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: {}, setup, trace: null, socket });
  await tick();
  FakeSocket.made[0].receive({ ready: true });
  await dropped.ready;
  FakeSocket.made[0].drop(1006, '');
  await dropped.closed;
  assert.equal(closes, 1, 'its timers stop with it');
  const asked = openLive({ type, endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: {}, setup, trace: null, socket });
  await tick();
  FakeSocket.made[1].receive({ ready: true });
  await asked.ready;
  asked.close();
  await asked.closed;
  assert.equal(closes, 2, 'once each');
});

test('a live session of a provider marked free tier costs nothing, turn by turn and in all', async () => {
  FakeSocket.made = [];
  const store = createMemoryStore();
  await ensureBaseScopes(new Workspace(store, { schemaFor: () => null }));
  const { session, ws } = open({ store, model: model({ input: 0.75, audioIn: 3, output: 4.5, audioOut: 12 }), endpoint: { ...endpoint('https://live.test'), free: true } });
  await tick();
  ws().receive({ ready: true });
  await session.ready;
  ws().receive({ type: 'usage', usage: { input: 1000, audioIn: 2000, output: 100, audioOut: 500 } });
  await tick();
  session.close();
  await session.closed;
  const all = await events(store);
  assert.deepEqual(all.filter((/** @type {any} */ e) => e.type === 'net.request').map((/** @type {any} */ e) => e.data.cost), [0]);
  assert.equal(all.filter((/** @type {any} */ e) => e.type === 'live.session').at(-1).data.cost, 0);
});

/** A protocol that sends what it is given, a byte a character: a setup of 10,000, `n` for a sound, one for the rest. Its `echo` is a `voiceActivity` message, emitted as Gemini's plugin emits it; a message of no kind it passes over, as Gemini's empty ones are. */
const SPEAKS = {
  ...ECHO,
  made: true,
  attach(/** @type {any} */ sock, /** @type {any} */ { emit }) {
    sock.send('s'.repeat(10_000));
    let ready = () => {};
    const p = new Promise((r) => { ready = () => r(undefined); });
    sock.on((/** @type {any} */ d) => {
      const m = JSON.parse(new TextDecoder().decode(d));
      if (m.ready) ready();
      else if (m.type) emit(m);
      else if (m.voiceActivity) emit({ type: 'echo', edge: m.voiceActivity.type === 'ACTIVITY_END' ? 'end' : 'start' });
    });
    return { ready: p, audio: (/** @type {Uint8Array} */ b) => sock.send(b), activity: () => sock.send('a'), text: () => sock.send('t'), image: () => sock.send('i'), answer: () => sock.send('r'), close: () => sock.send('c') };
  },
};
/** A session on the test's clock: its socket opens after handshakeMs, and its setup then takes openMs. @param {any} t @param {number} [openMs] @param {{ type?: any, handshakeMs?: number }} [how] */
async function speaks(t, openMs = 100, { type = SPEAKS, handshakeMs = 0 } = {}) {
  useClock(t);
  FakeSocket.made = [];
  const o = open({
    type,
    socket: (/** @type {string} */ url, /** @type {string[]} */ protocols) => {
      const w = new FakeSocket(url, protocols, { opens: false });
      setTimeout(() => w.emit('open', {}), handshakeMs);
      return w;
    },
  });
  await sleep(handshakeMs + 1); // open
  await sleep(openMs);
  o.ws().receive({ ready: true });
  await o.session.ready;
  const at = Date.now();
  /** @type {any} */
  let ended = null;
  o.session.closed.then((c) => { ended = { ...c, ms: Math.round(Date.now() - at) }; });
  return { ...o, ended: () => ended, echo: (/** @type {'start' | 'end'} */ edge = 'end') => o.ws().receive({ voiceActivity: { type: edge === 'end' ? 'ACTIVITY_END' : 'ACTIVITY_START' } }) };
}
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

test('a link dead with its socket up: 3 s after the user has stopped with nothing at all back, the session ends as at a drop, its socket let go, and the Trace says so', async (t) => {
  const s = await speaks(t);
  s.session.activity('start');
  s.session.activity('end');
  await sleep(2990);
  assert.equal(s.ended(), null);
  await sleep(30);
  assert.deepEqual([s.ended().kind, s.ended().code], ['network', 1006]);
  assert.deepEqual([s.ws().closedWith?.code, s.ws().sent.filter((x) => x === 'c').length], [1000, 1], 'the socket is let go, its protocol told first');
  await sleep(50);
  const last = (await events(s.store)).at(-1);
  assert.deepEqual([last.data.state, last.data.kind, last.data.why], ['closed', 'network', 'nothing came back']);
});

test('anything at all is a sign the link is alive, a message the protocol passes over too; and a session at rest, or with a text sent, waits for none', async (t) => {
  const s = await speaks(t);
  s.session.text('Hello.');
  await sleep(60_000);
  s.session.activity('start');
  s.session.activity('end');
  await sleep(2900);
  s.echo();
  await sleep(60_000);
  assert.equal(s.ended(), null);
});

/** A provider that answers the start of their words, as Gemini does. */
const ANSWERS_STARTS = { ...SPEAKS, echoes: true };

test("the start of their words is waited on where the protocol says its provider answers it (echoes), from a session's first words: a link that died before them is found while they speak", async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  const from = Date.now();
  s.session.activity('start');
  await s.session.closed;
  assert.equal(Math.round(Date.now() - from), 3000);
});

test("a provider that answers no start is never cut while they speak, whatever came from it while they spoke before: the end of her last turn, or her answer only after their words", async (t) => {
  const s = await speaks(t);
  s.session.activity('start');
  s.echo(); // a late message of her last turn, while they speak
  s.session.activity('end');
  s.echo();
  await sleep(10_000);
  s.session.activity('start');
  await sleep(30_000);
  assert.equal(s.ended(), null);
});

test('a turn sent in one go (again, on a new session): the answer to its start comes behind the end of it, and the wait for the end runs on, with the time its sound needs', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.session.audio(new Uint8Array(80_000)); // 5.25 s at 128 kbit/s on the wire
  s.session.activity('end');
  s.echo('start');
  assert.equal(s.session.behind, true);
  const from = Date.now();
  await s.session.closed;
  assert.equal(Math.round((Date.now() - from) / 10), 825, `${Date.now() - from} ms`);
});

test("an edge with no answer holds `behind` though what went out is reckoned up: its holder gives nothing up before the session's own limit has run", async (t) => {
  const s = await speaks(t);
  s.session.activity('start');
  s.session.audio(new Uint8Array(16_000)); // 1.05 s at 128 kbit/s on the wire
  s.session.activity('end');
  await sleep(2000);
  assert.deepEqual([s.session.behind, s.ended()], [true, null]);
});

test('a turn sent in one go and answered twice, start and end, waits for nothing', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.session.audio(new Uint8Array(80_000));
  s.session.activity('end');
  s.echo('start');
  s.echo('end');
  assert.equal(s.session.behind, false);
  await sleep(60_000);
  assert.equal(s.ended(), null);
});

test('what goes out meanwhile starts no new wait: they say it again after 2 s, and the session ends 3 s after they first stopped', async (t) => {
  const s = await speaks(t);
  s.session.activity('start');
  s.session.activity('end');
  await sleep(2000);
  s.session.activity('start');
  await sleep(500);
  s.session.activity('end');
  await s.session.closed;
  assert.equal(s.ended().ms, 3000);
});

// A provider that names its answers (echoes, `echo`): which message pays for an edge of theirs is not guessed from the count of messages.
test('only its named answer pays for their edge: another message that comes meanwhile, as the update a session opens with, pays nothing', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.session.activity('end');
  s.ws().receive({}); // the session's opening update, say
  s.echo('start');
  assert.equal(s.session.behind, true);
  await sleep(2990);
  assert.equal(s.ended(), null);
  await sleep(30);
  assert.equal(s.ended().kind, 'network');
});

test('its answer to their end, once their turn is over, answers every edge: two turns close behind each other are taken as one', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  for (let i = 0; i < 2; i++) {
    s.session.activity('start');
    s.session.activity('end');
  }
  s.echo('end');
  assert.equal(s.session.behind, false);
  await sleep(60_000);
  assert.equal(s.ended(), null);
});

// At about 70 kbit/s each of two turns close behind each other got an answer of its own, the second's end about 27 s after the first's (real Gemini 3.8 Live, 2026-12-23, 13 of 13 with a second start's answer right behind the first end's; 31 of 31 without one were
// taken as one). The first end's answer had ended the wait, so the question was marked "she didn't answer" while its second part was still going up, and a link that died then was not found.
test("two turns close behind each other, each answered by itself: the second start's answer, come after the first end's, says that the last turn is still going up, and its end is waited on", async (t) => {
  for (const comes of [true, false]) await t.test(comes ? 'its answer comes' : 'the link dies', async (tt) => {
    const s = await speaks(tt, 1000, { type: ANSWERS_STARTS }); // 10,000 bytes in a second: 0.1 ms a byte
    const from = Date.now();
    for (let i = 0; i < 2; i++) {
      s.session.activity('start');
      if (!i) s.echo('start');
      s.session.audio(new Uint8Array(100_000)); // 10 s to go up
      s.session.activity('end');
    }
    await sleep(9_000);
    s.echo('end');
    assert.equal(s.session.behind, false, 'one answer for both, as far as it says');
    s.echo('start');
    assert.equal(s.session.behind, true);
    await sleep(from + 20_000 + 2900 - Date.now());
    assert.equal(s.ended(), null, 'all their sound is given its time');
    if (comes) s.echo('end');
    assert.equal(s.session.behind, !comes);
    await sleep(60_000);
    assert.equal(s.ended()?.kind ?? null, comes ? null : 'network');
  });
});

test('without `echoes` her words pay for one end, as the message that brings them: the second of two turns is still waited on', async (t) => {
  const s = await speaks(t);
  for (let i = 0; i < 2; i++) {
    s.session.activity('start');
    s.session.activity('end');
  }
  s.ws().receive({ type: 'said', text: 'Two.', final: true });
  await sleep(10_000);
  assert.equal(s.ended()?.ms, 3000);
});

test('an answer to an end that comes while they speak again pays for that end alone: their new words are still waited on', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.echo('start');
  s.session.activity('end');
  await sleep(2000); // asked again, later than a pause
  s.session.activity('start');
  s.echo('end'); // of the first turn
  await sleep(10_000);
  assert.equal(s.ended()?.ms, 5000);
});

test('sound that never stops, turn after turn, each end answered as the next turn has begun: what the answers say is up is not counted again, and a link that dies then is found in the time the last turn needs', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  for (let i = 0; i < 8; i++) { // eight turns of 3 s, 7.5 s each at 128 kbit/s on the wire, on a link that takes them as they come
    s.session.activity('start');
    if (i) s.echo('end');
    s.echo('start');
    s.session.audio(new Uint8Array(114_286));
    await sleep(3000);
    s.session.activity('end');
  }
  const from = Date.now(); // the link is dead
  await s.session.closed;
  const ms = Date.now() - from;
  assert.ok(ms > 7000 && ms < 7600, `${ms} ms`); // what 3 s of the last turn left, 4.5 s, and the 3 s
});

test('without `echoes`, an answer that comes while they speak again says nothing of what is still going up: turns queued on a slow link keep their time', async (t) => {
  const s = await speaks(t);
  s.session.activity('start');
  s.session.audio(new Uint8Array(114_286)); // 7.5 s at 128 kbit/s on the wire
  s.session.activity('end');
  await sleep(1000);
  s.session.activity('start');
  s.session.audio(new Uint8Array(114_286)); // behind the first: up at about 15 s
  s.ws().receive({ type: 'said', text: 'Two.', final: true }); // pays the first end, while they speak
  await sleep(100);
  s.session.activity('end');
  await sleep(11_000);
  assert.equal(s.ended(), null);
});

test("the sound of the turn they speak now keeps its time as the answer to their last end comes, twice over or not: what went out since that end is still going up", async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.echo('start');
  s.session.audio(new Uint8Array(114_286)); // 7.5 s
  s.session.activity('end');
  await sleep(100);
  s.session.activity('start');
  s.session.audio(new Uint8Array(114_286));
  await sleep(100);
  s.echo('end');
  s.echo('start');
  await sleep(7000);
  assert.equal(s.session.behind, true);
  await sleep(600);
  assert.equal(s.session.behind, false);
});

// Her sound, words or a call may answer something earlier than what is going up (a note, a look-up, a line typed before the photo): none of them says the photo is up.
const SLOW_PHOTO = { ...ANSWERS_STARTS, attach: (/** @type {any} */ sock, /** @type {any} */ c) => ({ ...SPEAKS.attach(sock, c), image: () => sock.send('i'.repeat(338_000)) }) }; // 254 KB in base64: 22 s

test('she answers an earlier line while a photo still goes up, and they speak: the session stays open for the time the photo needs', async (t) => {
  const s = await speaks(t, 100, { type: SLOW_PHOTO });
  s.session.activity('start');
  s.echo('start');
  s.session.activity('end');
  s.echo('end');
  s.session.image({ mediaType: 'image/webp', data: '' });
  s.session.text('What is this?');
  await sleep(1000);
  s.ws().receive({ type: 'audio', data: { length: 4 } }); // of the earlier answer
  assert.equal(s.session.behind, true);
  s.ws().receive({ type: 'made' });
  s.ws().receive({ type: 'turn', end: 'done' });
  await sleep(2000);
  s.session.activity('start'); // nothing can come back for it before the photo is up
  await sleep(2000);
  s.session.audio(new Uint8Array(32_000));
  s.session.activity('end');
  await sleep(14_000); // 19 s
  assert.equal(s.ended(), null);
});

test('her reply to an earlier line is a look-up whose answer goes out behind a photo: the session stays open for the time the photo needs', async (t) => {
  const s = await speaks(t, 100, { type: SLOW_PHOTO });
  s.session.text('Is the pier open?');
  s.session.image({ mediaType: 'image/webp', data: '' });
  s.session.text('What is this?');
  await sleep(1000);
  s.ws().receive({ type: 'tool', id: '1', name: 'read', input: {} });
  s.session.answer('1', 'read', 'open till ten', {});
  s.ws().receive({ type: 'turn', end: 'done' });
  await sleep(15_000);
  assert.equal(s.ended(), null);
});

test('words of hers that begin as they speak, or with their speech still to be answered, say nothing of their sound: it keeps its time', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.echo('start');
  s.session.audio(new Uint8Array(80_000)); // 5.25 s at 128 kbit/s on the wire
  s.ws().receive({ type: 'said', text: 'Hm.', final: true });
  assert.equal(s.session.behind, true, 'they still speak');
  s.ws().receive({ type: 'turn', end: 'done' });
  s.session.activity('end');
  s.session.activity('start');
  s.session.activity('end');
  s.ws().receive({ type: 'said', text: 'Well.', final: true });
  const from = Date.now();
  await s.session.closed;
  assert.equal(Math.round((Date.now() - from) / 10), 825, `${Date.now() - from} ms`);
});

test('once the start before an end is answered, her sound, her words or a call answer that end too', async (t) => {
  for (const [what, events] of /** @type {[string, any[]][]} */ ([
    ['her sound', [{ type: 'audio', data: { length: 4 } }, { type: 'made' }]],
    ['her words', [{ type: 'said', text: 'Two.', final: true }]],
    ['a call', [{ type: 'tool', id: '1', name: 'read', input: {} }]],
  ])) await t.test(what, async (tt) => {
    const s = await speaks(tt, 100, { type: ANSWERS_STARTS });
    s.session.activity('start');
    s.echo('start');
    s.session.activity('end');
    for (const e of events) s.ws().receive(e);
    assert.equal(s.session.behind, false);
    await sleep(60_000);
    assert.equal(s.ended(), null);
  });
});

test('a start that has been answered is paid off while they still speak, however long they go on', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  await sleep(50);
  s.echo('start');
  await sleep(30_000);
  assert.equal(s.ended(), null);
});

test("what she was still saying as they spoke over her comes before the answer to their start, and answers nothing of theirs: their end stays owed", async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.session.activity('end');
  for (const e of [{ type: 'audio', data: { length: 4 } }, { type: 'said', text: 'and', final: false }, { type: 'tool', id: '1', name: 'read', input: {} }, { type: 'made' }]) s.ws().receive(e);
  s.echo('start'); // and nothing after it: the link is dead
  await sleep(10_000);
  assert.equal(s.ended()?.ms, 3000);
});

test('a tap stops what is owed of hers, not the wait for an edge of theirs', async (t) => {
  const s = await speaks(t);
  s.session.activity('start');
  s.session.activity('end');
  await sleep(100);
  s.session.hush();
  await sleep(10_000);
  assert.equal(s.ended()?.ms, 3000);
});

test('her sound that trails in as they speak pays nothing of theirs: their start is still waited on', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.echo('start');
  s.session.activity('end');
  s.echo('end');
  await sleep(2000);
  s.session.activity('start');
  s.ws().receive({ type: 'audio', data: { length: 4 } });
  s.ws().receive({ type: 'made' });
  await sleep(10_000);
  assert.equal(s.ended()?.ms, 5000);
});

test('a protocol that emits `echo` a task after the message came leaves no wait ticking', async (t) => {
  const type = { ...ANSWERS_STARTS, attach: (/** @type {any} */ sock, /** @type {any} */ c) => SPEAKS.attach(sock, { ...c, emit: (/** @type {any} */ e) => { if (e.type === 'echo') setTimeout(() => c.emit(e), 10); else c.emit(e); } }) };
  const s = await speaks(t, 100, { type });
  s.session.activity('start');
  s.session.activity('end');
  s.echo('start');
  s.echo('end');
  await sleep(10_000);
  assert.equal(s.ended(), null);
});

// A question with a pause in it (the turn ends on 0.7 s of quiet): on a slow link nothing comes for the second start until both parts are up.
test('a question with a pause in it is one question: they go on soon after an end nothing has answered, and the wait runs from the second end, with the time all of it needs', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.echo('start');
  s.session.audio(new Uint8Array(80_000)); // 5.25 s at 128 kbit/s on the wire
  s.session.activity('end');
  await sleep(300);
  s.session.activity('start');
  s.session.audio(new Uint8Array(40_000)); // 2.6 s more
  s.ws().receive({}); // a message meanwhile starts no wait either
  await sleep(8000); // they talk on, past the first part's wait
  s.session.audio(new Uint8Array(40_000));
  s.session.activity('end');
  assert.equal(s.ended(), null);
  await sleep(10_000);
  assert.equal(Math.round(s.ended()?.ms / 100), 139, `${s.ended()?.ms} ms`); // the last part, sent at 8.3 s, is up at 10.9; and 3 s
});

for (const [what, gap, ms] of /** @type {[string, number, number][]} */ ([['1.4 s after their end is the same question', 1400, 4400], ['1.6 s after it is asking again, which puts nothing off', 1600, 3000]])) test(`they go on ${what}`, async (t) => {
  const s = await speaks(t);
  s.session.activity('start');
  s.session.activity('end');
  await sleep(gap);
  s.session.activity('start');
  s.session.activity('end');
  await sleep(10_000);
  assert.equal(s.ended()?.ms, ms);
});

// Only an end whose start was heard is a pause: on a link dead before "Hey Koe." the question after it puts nothing off.
test('their first start has no answer, and they go on soon after its end: the session ends 3 s after that first start', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  await sleep(1200);
  s.session.activity('end');
  await sleep(800);
  s.session.activity('start');
  await sleep(2500);
  s.session.activity('end');
  await sleep(20_000);
  assert.equal(s.ended()?.ms, 3000);
});

test('sound that never stops, one turn of 15 s after another, and the link dies in the second: the pause puts the wait off once, not at every turn', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  for (let i = 0; i < 8 && !s.ended(); i++) {
    s.session.activity('start');
    if (i < 2) s.echo('start');
    await sleep(15_000);
    s.session.activity('end');
    if (i < 1) s.echo('end');
    await sleep(300);
  }
  assert.equal(s.ended()?.ms, 3 * 15_000 + 2 * 300 + 3000); // 3 s past the third turn's end (no sound is counted here)
});

test('a start soon after an end that has been answered is waited on as any start', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.echo('start');
  s.session.activity('end');
  s.echo('end');
  await sleep(300);
  s.session.activity('start');
  await sleep(10_000);
  assert.equal(s.ended()?.ms, 3300);
});

test("a session that opens again is paced by the last attempt's own setup: what an attempt before it sent is not counted", async (t) => {
  useClock(t);
  FakeSocket.made = [];
  const o = open({
    type: { ...SPEAKS, reopen: (/** @type {number} */ code) => (code === 1007 ? {} : null) },
    socket: (/** @type {string} */ url, /** @type {string[]} */ protocols) => {
      const w = new FakeSocket(url, protocols, { opens: false });
      setTimeout(() => w.emit('open', {}), 0);
      return w;
    },
  });
  await sleep(5);
  o.ws().drop(1007, 'Unknown name');
  await sleep(1000); // the second attempt opens, and its setup takes this long
  o.ws().receive({ ready: true });
  await o.session.ready;
  o.session.audio(new Uint8Array(10_000)); // as the setup's 10,000 went: 1 s; counted with the first attempt's too it would be 656 ms
  await sleep(900);
  assert.equal(o.session.behind, true);
  await sleep(200);
  assert.equal(o.session.behind, false);
});

// The setup's 10,000 bytes took 1 s: 10 bytes a ms. A 3 s turn of 120,000 is up 12 s after its first byte. At 128 kbit/s, 16 bytes a ms, 7.5 s after it.
for (const [what, openMs, over] of /** @type {[string, number, number][]} */ ([['at the pace its setup went at', 1000, 9000], ['at 128 kbit/s on the wire where it went faster', 100, 4875]])) test(`a slow link is given the time their sound needs, ${what}`, async (t) => {
  const s = await speaks(t, openMs);
  s.session.activity('start');
  for (let i = 0; i < 30; i++) {
    s.session.audio(new Uint8Array(4000));
    await sleep(100);
  }
  s.session.activity('end');
  await sleep(over - 100);
  assert.equal(s.session.behind, true);
  await s.session.closed;
  const late = s.ended().ms - 3000 - over - 3000; // the sound, what of it was still going up, the 3 s
  assert.ok(late >= 0 && late < 5, `${late} ms`); // the few bytes of the edges
});

test("a distant provider is no slow link: what the socket's handshakes took is not counted in the pace, only the setup", async (t) => {
  const s = await speaks(t, 100, { handshakeMs: 2200 });
  s.session.audio(new Uint8Array(70_000)); // 4.6 s at 128 kbit/s on the wire; 8.4 s at 70
  await sleep(4500);
  assert.equal(s.session.behind, true);
  await sleep(200);
  assert.equal(s.session.behind, false);
});

test("a link is never taken for slower than half the slowest annai allows a model call (35 kbit/s on the wire, the headers' 5% among them): a setup that took 10 s holds no wait for minutes", async (t) => {
  const s = await speaks(t, 10_000);
  s.session.audio(new Uint8Array(70_000)); // 16 s at 35 kbit/s, and the headers: 16.8 s
  await sleep(16_790);
  assert.equal(s.session.behind, true);
  await sleep(20);
  assert.equal(s.session.behind, false);
});

const sound = { type: 'audio', data: { length: 4 } };
/** @param {any} s */
const looked = (s) => s.session.answer('1', 'read', 'x', {});
test('her answer to a call\'s result, and the rest of what she is saying, are waited for 5 s past the last message that came, whatever it was; a call answered silently, and a turn all made, wait for nothing', async (t) => {
  for (const [what, act, ms] of /** @type {[string, (s: any) => void | Promise<void>, number | null][]} */ ([
    ['a look-up answered', looked, 5000],
    ['a call answered silently', (s) => s.session.answer('1', 'tell_kokoro', 'x', { silent: true }), null],
    ['her sound stops in the middle', (s) => s.ws().receive(sound), 5000],
    ['her sound, then a message of nothing, as Gemini sends after each piece of it', async (s) => { s.ws().receive(sound); await sleep(1000); s.ws().receive({}); }, 6000],
    ['her words as they come, one message after another', async (s) => { s.ws().receive(sound); await sleep(4000); s.ws().receive({ type: 'said', text: 'and', final: false }); await sleep(4000); s.echo(); }, 13_000],
    ['her sound, and all of it is made', (s) => { s.ws().receive(sound); s.ws().receive({ type: 'made' }); }, null],
    ['her sound, and her turn over', (s) => { s.ws().receive(sound); s.ws().receive({ type: 'turn', end: 'interrupted' }); }, null],
    ['her sound, and then a call', (s) => { s.ws().receive(sound); s.ws().receive({ type: 'tool', id: '1', name: 'read', input: {} }); }, null],
    ['a look-up answered, then the calling turn\'s own end: all made and its turn over', async (s) => { looked(s); s.ws().receive({ type: 'made' }); await sleep(1000); s.ws().receive({ type: 'turn', end: 'complete' }); s.echo(); }, 6000],
    ['a look-up answered, then her words for it', (s) => { looked(s); s.ws().receive({ type: 'said', text: 'Two.', final: true }); }, null],
    ['a look-up answered, then another call', (s) => { looked(s); s.ws().receive({ type: 'tool', id: '2', name: 'show', input: {} }); }, null],
    ['a look-up answered, then her sound, all made', (s) => { looked(s); s.ws().receive(sound); s.ws().receive({ type: 'made' }); }, null],
    ['their next words, which cut her', async (s) => { s.ws().receive(sound); await sleep(1000); s.session.activity('start'); }, null],
    ['a tap stopped her', async (s) => { s.ws().receive(sound); await sleep(1000); s.session.hush(); }, null],
    ['a tap, then annai answers the call', (s) => { s.session.hush(); looked(s); }, null],
    ['a tap, then her sound comes all the same', (s) => { s.session.hush(); s.ws().receive(sound); s.echo(); }, null],
    ['a tap, then annai\'s text, and her sound', (s) => { s.session.hush(); s.session.text('Hello.'); s.ws().receive(sound); }, 5000],
    ['a tap, then their words, and her sound', (s) => { s.session.hush(); s.session.activity('start'); s.session.activity('end'); s.echo(); s.ws().receive(sound); }, 5000],
  ])) await t.test(what, async (tt) => {
    const s = await speaks(tt);
    await act(s);
    await sleep(20_000);
    assert.equal(s.ended()?.ms ?? null, ms);
  });
});

test('a provider that never says a turn is all made (no `made`) may send all of her sound and then be quiet while it plays: that is no dead link', async (t) => {
  const s = await speaks(t, 100, { type: { ...SPEAKS, made: undefined } });
  s.ws().receive(sound);
  await sleep(60_000);
  looked(s);
  s.ws().receive(sound);
  await sleep(60_000);
  assert.equal(s.ended(), null);
});

/** A protocol whose one message holds her last sound and the end of her turn. */
const TOGETHER = {
  ...SPEAKS,
  attach(/** @type {any} */ sock, /** @type {any} */ c) {
    const driver = SPEAKS.attach(sock, { ...c, emit: (/** @type {any} */ e) => { c.emit(e); if (e.type === 'audio') c.emit({ type: 'made' }); } });
    return driver;
  },
};
test('her last sound and the end of it in one message: nothing is waited for after it', async (t) => {
  const s = await speaks(t, 100, { type: TOGETHER });
  s.ws().receive(sound);
  await sleep(60_000);
  assert.equal(s.ended(), null);
});

test('a photo sent after their words is given its time to go up, when the answer to their words comes before it is up', async (t) => {
  const s = await speaks(t);
  s.session.activity('start');
  s.session.activity('end');
  s.session.audio(new Uint8Array(160_000)); // 10.5 s at 128 kbit/s on the wire, as a photo's bytes
  s.session.text('What is this?');
  s.echo(); // of the end
  await sleep(10_400);
  assert.equal(s.session.behind, true);
  await sleep(200);
  assert.equal(s.session.behind, false);
});

test('the answer to the start of their words says nothing of the sound that goes up behind it: that is still given its time', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.session.audio(new Uint8Array(160_000)); // 10.5 s at 128 kbit/s on the wire
  s.session.activity('end');
  s.echo('start');
  s.echo('end'); // that turn is up
  await sleep(1000);
  s.session.activity('start');
  s.session.audio(new Uint8Array(32_000)); // 2.1 s more
  s.echo('start');
  s.session.activity('end');
  const from = Date.now();
  await s.session.closed;
  assert.equal(Math.round((Date.now() - from) / 100), 51, `${Date.now() - from} ms`); // 3 s past the 2.1 s still going up
});

test('what comes back once they have stopped says that their sound is up: a call answered just after is waited for 5 s, no longer', async (t) => {
  const s = await speaks(t);
  s.session.activity('start');
  s.session.audio(new Uint8Array(160_000)); // 10 s at 128 kbit/s
  s.echo(); // of the start: they still speak
  s.session.activity('end');
  assert.equal(s.session.behind, true);
  s.echo();
  assert.equal(s.session.behind, false);
  const from = Date.now();
  s.session.answer('1', 'read', 'x', {});
  await s.session.closed;
  assert.equal(Math.round(Date.now() - from), 5000);
});

test('a photo is given its time to go up, whatever comes of what was before it', async (t) => {
  const s = await speaks(t);
  s.session.activity('start');
  s.session.activity('end');
  s.echo();
  s.session.audio(new Uint8Array(160_000)); // 10.5 s at 128 kbit/s on the wire, as a photo's bytes
  s.session.text('What is this?');
  s.echo(); // the end of her last turn, come late
  await sleep(10_400);
  assert.equal(s.session.behind, true);
  await sleep(200);
  assert.equal(s.session.behind, false);
});

test('a session annai closes while it waits ends once, by that close', async (t) => {
  const s = await speaks(t);
  s.session.activity('start');
  s.session.activity('end');
  await sleep(100);
  s.ws().close = () => {}; // on a dead link the closing handshake doesn't end
  s.session.close('tap');
  await sleep(10_000);
  assert.equal(s.ended(), null, 'the limit says nothing of a session let go');
  s.ws().emit('close', { code: 1006, reason: '' });
  await sleep(50);
  assert.deepEqual([s.ended().kind, (await events(s.store)).filter((/** @type {any} */ e) => e.data.state === 'closed').length], [null, 1]);
});

test('an echoed end of an earlier turn, come while they speak a third, clears nothing that went up since the last end: the link is given the time it needs', async (t) => {
  const s = await speaks(t, 100, { type: ANSWERS_STARTS });
  s.session.activity('start');
  s.echo('start');
  s.session.audio(new Uint8Array(114_286)); // 7.5 s at 128 kbit/s on the wire
  s.session.activity('end');
  s.session.activity('start');
  s.session.audio(new Uint8Array(114_286));
  s.session.activity('end');
  s.session.activity('start');
  s.echo('end'); // of the first turn
  await sleep(6000);
  assert.equal(s.ended(), null);
});

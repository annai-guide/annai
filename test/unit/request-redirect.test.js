import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { callOnce } from '../../src/core/llm/call.js';
import { speechCall } from '../../src/core/llm/speech.js';
import { testModel } from '../../src/core/llm/check.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { tracedFetch } from '../../src/core/agent/net.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, SYS } from '../../src/core/scopes.js';
import { isPluginBug } from '../../src/core/plugins.js';
import { McpClient, McpError } from '../../src/plugins/mcp/client.js';
import { relayClient, RelayError } from '../../src/core/push/relay-client.js';
import { TargetError, readAnswer } from '../../src/core/storage-types.js';
import * as webdav from '../../plugins-official/storage-webdav/index.js';
import * as forgejo from '../../plugins-official/storage-forgejo/index.js';
import { pluginWords } from './l10n-kit.js';

// Fix pass (the re-review's probe): a request that carries a key never follows a redirect, as a 30x from the
// agreed address would forward key headers that aren't Authorization (x-api-key, a keyHeader) and the body.

/** A provider answering 307 to another server on its own port, which notes what reached it. */
async function servers() {
  /** @type {any[]} */
  const seen = [];
  const other = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise((r) => other.listen(0, '127.0.0.1', () => r(undefined)));
  const otherOrigin = `http://127.0.0.1:${/** @type {any} */ (other.address()).port}`;
  const provider = http.createServer((req, res) => {
    req.resume();
    res.writeHead(307, { location: `${otherOrigin}/elsewhere` });
    res.end();
  });
  await new Promise((r) => provider.listen(0, '127.0.0.1', () => r(undefined)));
  const origin = `http://127.0.0.1:${/** @type {any} */ (provider.address()).port}`;
  return { seen, origin, stop: () => { other.close(); provider.close(); } };
}

const KEY = 'sk-not-a-real-key-123';
/** @param {string} baseUrl @returns {any} */
const endpoint = (baseUrl) => ({ id: 'p/chat', provider: 'p', ability: 'chat', type: 't', name: 'P', baseUrl, headers: {}, tunables: {}, extraBody: {} });
/** @type {any} */
const model = { id: 'm', provider: 'p', ability: 'chat', providerId: 'm', name: 'm', input: ['text', 'image'], tools: true, reasoning: {}, tunables: {}, extraBody: {}, providerTools: [], images: {}, prices: null, cacheTtls: [] };
const keyed = (/** @type {string | null} */ key) => ({ authorization: `Bearer ${key}`, 'x-api-key': String(key), 'x-custom-key': String(key), 'content-type': 'application/json' });
/** @type {any} */
const type = {
  type: 't', name: 'T', pluginId: 'x',
  build: (/** @type {any} */ c) => ({ url: `${c.endpoint.baseUrl}/v1/chat`, headers: keyed(c.key), body: { hello: 'world' } }),
  async *read() { yield { type: 'text', text: 'ok' }; },
  uploadRequest: (/** @type {any} */ c) => ({ url: `${c.endpoint.baseUrl}/v1/files`, headers: keyed(c.key), body: new FormData() }),
  readUpload: () => ({ id: 'file-1' }),
};
const redirected = (/** @type {any} */ e) => e instanceof ProviderError && e.kind === 'redirect' && /P answered with a redirect, which annai doesn't follow with your key/.test(e.message);

test("a call, a speech call and Test's upload never follow a redirect: nothing reaches the other address, and the words say why", async () => {
  const s = await servers();
  try {
    const request = /** @type {any} */ ({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] });
    await assert.rejects(callOnce({ type, endpoint: endpoint(s.origin), model, key: KEY, request }), redirected);
    /** @type {any} */
    const voice = { type: 'v', name: 'V', pluginId: 'x', speech: 'out', speechRequest: (/** @type {any} */ c) => ({ url: `${c.endpoint.baseUrl}/v1/audio/speech`, headers: keyed(c.key), body: '{}' }), readSpeech: async () => ({ data: new Uint8Array(1), mediaType: 'audio/mpeg' }) };
    await assert.rejects(speechCall({ type: voice, endpoint: endpoint(s.origin), model, key: KEY, text: 'Hello.' }), redirected);
    const result = await testModel({ type: { ...type, build: () => ({ url: `${s.origin}/v1/chat`, headers: {}, body: {} }) }, endpoint: endpoint(s.origin), model, key: KEY });
    assert.match(result.steps[0].detail, /^P answered with a redirect/, 'the words name the provider');
    assert.deepEqual(s.seen, [], 'no key, no body, went anywhere else');
  } finally {
    s.stop();
  }
});

test('every fetch that carries a key asks not to follow redirects; a browser\'s opaque redirect answer is refused too', async () => {
  /** @type {any[]} */
  const inits = [];
  const opaque = /** @type {any} */ ({ type: 'opaqueredirect', status: 0, ok: false, headers: new Headers(), text: async () => '' });
  const fetch = async (/** @type {any} */ _url, /** @type {any} */ init) => { inits.push(init); return opaque; };
  const request = /** @type {any} */ ({ messages: [{ role: 'user', parts: [{ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=', hash: 'h1' }] }] });
  const uploads = /** @type {any} */ ({ under: new Map(), isOff: () => false, get: async () => null, set: async () => {}, off: () => {}, forget: async () => {}, held: () => false, answered: () => {} });
  await assert.rejects(callOnce({ type, endpoint: endpoint('https://llm.example'), model, key: KEY, request, fetch, uploads }), redirected);
  assert.equal(inits.length, 2, 'the upload, then the request');
  assert.ok(inits.every((i) => i.redirect === 'manual'));
  // Test: the request answers, the upload is redirected, and the upload step says so in words.
  const answered = async (/** @type {any} */ url, /** @type {any} */ init) => { inits.push(init); return String(url).endsWith('/v1/files') ? opaque : new Response('{}'); };
  const result = await testModel({ type, endpoint: endpoint('https://llm.example'), model, key: KEY, fetch: answered });
  assert.match(/** @type {any} */ (result.steps.find((x) => x.step === 'upload')).detail, /^P answered with a redirect, which annai doesn't follow with your key\. Check its address\. annai will send photos/);
  assert.ok(inits.length > 2 && inits.every((i) => i.redirect === 'manual'));
});

/** A tool's or plugin's fetch, traced, and what the trace kept. */
async function traced() {
  const store = createMemoryStore();
  await ensureBaseScopes(new Workspace(store));
  return {
    get: tracedFetch(store, SYS, { tool: 'plugin:x' }),
    lines: async () => (await store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['net.request'] }))).map((e) => e.data),
  };
}
const refused = (/** @type {string} */ origin) => (/** @type {any} */ e) => {
  assert.deepEqual([e.kind, e.said], ['redirect', { code: 'redirect', where: new URL(origin).host }]);
  assert.equal(e.message, `${new URL(origin).host} answered with a redirect, which annai doesn't follow with your keys or data. Check its address.`);
  assert.equal(e.shown, e.message);
  return !isPluginBug(e);
};

test("a tool's or plugin's request that carries a body or a key goes only to the address it was given: a redirect is told in words", async () => {
  const s = await servers();
  try {
    const { get, lines } = await traced();
    for (const init of [
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"where":"the inn"}' },
      { method: 'PUT', headers: { authorization: `Bearer ${KEY}` }, body: new Blob(['a backup']) },
      { method: 'POST', body: '' },
      { headers: { 'X-Api-Key': KEY } },
      { headers: new Headers({ authorization: `Bearer ${KEY}`, 'x-subscription-token': KEY }) },
      { method: 'DELETE', headers: [['Mcp-Session-Id', 'session-1']] },
    ]) await assert.rejects(get(`${s.origin}/api`, /** @type {any} */ (init)), refused(s.origin), JSON.stringify(init));
    assert.deepEqual(s.seen, [], 'nothing reached the other address');
    const [line] = await lines();
    assert.match(line.error, /answered with a redirect, which annai doesn't follow with your keys or data/);
  } finally {
    s.stop();
  }
});

test('a request with nothing to lose follows a redirect: a page, and a read whose token stays behind at another origin; a caller that says how has it so', async () => {
  const s = await servers();
  try {
    const { get } = await traced();
    assert.equal((await get(`${s.origin}/page`)).status, 200);
    assert.equal((await get(`${s.origin}/repos/old`, { headers: { authorization: `Bearer ${KEY}`, accept: 'application/json', 'x-github-api-version': '2022-11-28' } })).status, 200);
    assert.equal(s.seen.length, 2);
    assert.ok(!JSON.stringify(s.seen).includes(KEY), 'the token did not go on');
    assert.equal((await get(`${s.origin}/api`, { method: 'POST', body: 'x', redirect: 'follow' })).status, 200);
    assert.equal(s.seen[2].body, 'x');
    assert.equal((await get(`${s.origin}/api`, { method: 'POST', body: 'x', redirect: 'manual' })).status, 307, 'the caller reads the answer itself');
    assert.equal(s.seen.length, 3);
  } finally {
    s.stop();
  }
});

test("the traced fetch: a browser's opaque answer is a redirect; each status that is one, and no other; a no-cors request is sent as it was", async () => {
  const store = createMemoryStore();
  /** @type {any[]} */
  const inits = [];
  /** @type {any} */
  let answer = { type: 'opaqueredirect', status: 0, ok: false, headers: new Headers() };
  const get = tracedFetch(store, SYS, { tool: 'plugin:x' }, async (_url, init) => { inits.push(init); return answer; });
  const post = { method: 'POST', body: 'x' };
  await assert.rejects(get('https://api.example/x', post), refused('https://api.example'));
  assert.equal(inits[0].redirect, 'manual');
  for (const status of [301, 302, 303, 307, 308]) {
    answer = new Response(null, { status, headers: { location: 'https://other.example/' } });
    await assert.rejects(get('https://api.example/x', post), refused('https://api.example'), String(status));
  }
  for (const status of [200, 201, 204, 300, 304, 400, 503]) {
    answer = new Response(null, { status });
    assert.equal((await get('https://api.example/x', post)).status, status);
  }
  await get('https://api.example/x', { ...post, mode: 'no-cors' });
  assert.equal(inits.at(-1).redirect, undefined);
  // With the keys unread, no address is named.
  const blind = tracedFetch(/** @type {any} */ ({ ...store, tx: (/** @type {any} */ stores, /** @type {any[]} */ ...a) => (stores.includes('secrets') ? Promise.reject(new Error('unread')) : /** @type {any} */ (store.tx)(stores, ...a)) }), SYS, { tool: 'x' }, async () => new Response(null, { status: 307 }));
  await assert.rejects(blind('https://api.example/x', post), /^Error: the address answered with a redirect, /);
});

test('an MCP server and a backup place that answer with a redirect say so, in words that name what to check; a reminder for a relay that does goes to no other address', async () => {
  const s = await servers();
  try {
    const { get } = await traced();
    const mcp = new McpClient({ url: `${s.origin}/mcp`, server: 'trail', auth: async () => ({ 'X-Gate': KEY }) });
    // Shiori's words and the screen's. The same sentence is met on the Add form, where nothing was added yet, and after.
    const moved = "The MCP server trail answered with a redirect, which annai doesn't follow with your keys or data. Check its address: a server already added has to be removed and added again to change it.";
    await assert.rejects(mcp.listTools({ fetch: get }), (/** @type {any} */ e) => e instanceof McpError && e.kind === 'server' && e.message === moved && e.shown === moved);
    const relay = relayClient({ base: s.origin, fetch: get });
    await assert.rejects(relay.schedule({ endpoint: 'https://push.example/1', key: 'k', id: 'i', token: 't', sendAt: 1, ttl: 1, payload: new Uint8Array(1) }),
      (/** @type {any} */ e) => e instanceof RelayError && e.passing);
    /** @type {Record<string, any>} */
    const types = {};
    for (const { activate } of [webdav, forgejo]) {
      activate({ l10n: pluginWords(), helpers: { TargetError, readAnswer, zip: {}, xml: {}, backupFiles: {} }, net: { fetch: get }, storage: { register: (/** @type {any} */ t) => { types[t.type] = t; return () => {}; } } });
    }
    const device = { id: 'phone-a', label: 'iPhone' };
    await assert.rejects(types.webdav.check({ config: { url: `${s.origin}/dav`, user: 'me' }, secret: { password: 'made-up' }, device, app: 'test' }), refused(s.origin));
    assert.deepEqual(s.seen, []);
  } finally {
    s.stop();
  }
});

test('an MCP server that redirects for the / at the end of its address works as it was typed, either way, its session ended too; one that names another place is asked at two addresses of its own at most', async () => {
  for (const [typed, at] of [['/mcp', '/mcp/'], ['/mcp/', '/mcp']]) {
    /** @type {string[]} */
    const seen = [];
    const s = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        const m = body ? JSON.parse(body) : {};
        if (req.url !== at) { res.writeHead(307, { Location: at }).end(); return; }
        seen.push(`${req.method} ${m.method ?? ''} ${req.headers.authorization}`);
        if (m.id === undefined) { res.writeHead(req.method === 'DELETE' ? 204 : 202).end(); return; }
        const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {} } : { tools: [{ name: 'tide' }] };
        res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
      });
    });
    await new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(undefined)));
    try {
      const { get } = await traced();
      const origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (s.address()).port}`;
      const client = new McpClient({ url: `${origin}${typed}`, server: 'trail', auth: async () => ({ Authorization: 'Bearer made-up' }) });
      assert.deepEqual((await client.listTools({ fetch: get })).map((t) => t.name), ['tide'], typed);
      await client.close({ fetch: get });
      assert.deepEqual(seen, ['POST initialize Bearer made-up', 'POST notifications/initialized Bearer made-up', 'POST tools/list Bearer made-up', 'DELETE  Bearer made-up'], typed);
    } finally {
      s.closeAllConnections();
      s.close();
    }
  }
  /** @type {string[]} */
  const asked = [];
  const store = createMemoryStore();
  await ensureBaseScopes(new Workspace(store));
  const away = tracedFetch(store, SYS, { tool: 'mcp' }, async (url) => { asked.push(url); return new Response(null, { status: 307, headers: { location: 'https://other.example/' } }); });
  await assert.rejects(new McpClient({ url: 'https://trail.example/mcp?key=made-up', server: 'trail', auth: async () => ({}) }).listTools({ fetch: away }), /answered with a redirect/);
  assert.deepEqual(asked, ['https://trail.example/mcp?key=made-up', 'https://trail.example/mcp/?key=made-up']);
});

test('an MCP request that gets no answer is not sent a second time: the server may have run it', async () => {
  const store = createMemoryStore();
  await ensureBaseScopes(new Workspace(store));
  /** @type {string[]} */
  const asked = [];
  const dead = tracedFetch(store, SYS, { tool: 'mcp' }, async (url) => { asked.push(url); throw new TypeError('Load failed'); });
  await assert.rejects(new McpClient({ url: 'https://trail.example/mcp', server: 'trail', auth: async () => ({}), stateless: true }).callTool('book', {}, { fetch: dead }), /couldn't reach/);
  assert.deepEqual(asked, ['https://trail.example/mcp']);
});

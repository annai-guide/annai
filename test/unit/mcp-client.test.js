import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpClient, McpError, mcpToolName, toolOutput } from '../../src/plugins/mcp/client.js';
import { startMcpServer } from '../fakes/mcp.js';
import { ANSWER_MAX } from '../../src/core/answer.js';

const TOKEN = 'mcp-token-0123456789';
const get = (/** @type {string} */ url, /** @type {RequestInit} */ init) => fetch(url, init);
const client = (/** @type {string} */ url, token = TOKEN) => new McpClient({ url, server: 'trail', auth: async () => (token ? { Authorization: `Bearer ${token}` } : {}) });

test('the client: a session, every page of tools, a call; the protocol version and session go with each request', async () => {
  const s = await startMcpServer({ token: TOKEN });
  try {
    const c = client(s.url);
    const tools = await c.listTools({ fetch: get });
    assert.deepEqual(tools.map((t) => t.name), ['echo', 'add', 'map', 'whoami', 'fail', 'slow']);
    assert.deepEqual((await c.callTool('echo', { text: 'tide' }, { fetch: get })).content, [{ type: 'text', text: 'tide' }]);
    const after = s.requests.filter((r) => r.rpc?.method !== 'initialize');
    assert.ok(after.every((r) => r.headers['mcp-protocol-version'] === '2025-06-18' && r.headers['mcp-session-id']));
    assert.equal(s.requests.filter((r) => r.rpc?.method === 'notifications/initialized').length, 1);
  } finally {
    await s.stop();
  }
});

test('the client reads an SSE answer, skips what the server says on the way, and starts a session again once when it ended', async () => {
  const s = await startMcpServer({ sse: true });
  try {
    const c = client(s.url, '');
    assert.deepEqual((await c.callTool('add', { a: 2, b: 3 }, { fetch: get })).structuredContent, { sum: 5 });
    s.endSessions();
    assert.equal((await c.callTool('echo', { text: 'again' }, { fetch: get })).content[0].text, 'again');
    assert.equal(s.requests.filter((r) => r.rpc?.method === 'initialize').length, 2);
  } finally {
    await s.stop();
  }
});

test('what goes wrong is a plain McpError in words: a refused token, an unknown method, a server down, a broken answer', async () => {
  const s = await startMcpServer({ token: TOKEN });
  try {
    await assert.rejects(client(s.url, 'wrong-token-0000000').listTools({ fetch: get }), (e) => e instanceof McpError && e.kind === 'auth' && /refused annai's key/.test(e.message));
    await assert.rejects(client(s.url).callTool('nope', {}, { fetch: get }), (e) => e instanceof McpError && e.kind === 'server' && /said: /.test(e.message));
  } finally {
    await s.stop();
  }
  await assert.rejects(client(s.url).listTools({ fetch: get }), (e) => e instanceof McpError && e.kind === 'cors' && /couldn't reach the MCP server trail/.test(e.message));
  const broken = async () => new Response('<html>not json</html>', { status: 200, headers: { 'Content-Type': 'application/json' } });
  await assert.rejects(client('https://mcp.example/mcp').listTools({ fetch: broken }), (e) => e instanceof McpError && e.kind === 'answer' && !(e instanceof SyntaxError));
  const cut = async () => new Response('event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n', { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  await assert.rejects(client('https://mcp.example/mcp').listTools({ fetch: cut }), (e) => e instanceof McpError && e.kind === 'answer');
  const old = async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2024-11-05', capabilities: {} } }), { headers: { 'Content-Type': 'application/json' } });
  await assert.rejects(client('https://mcp.example/mcp').listTools({ fetch: old }), /speaks MCP 2024-11-05/);
});

test("a server that lets nobody in without a key, or an account (401 or 403), given no token or headers, isn't told as one that refused them: one sentence, true whether its address holds a key or not", async () => {
  const words = "The MCP server trail didn't let annai in. If its address has a key in it, that key may be wrong or no longer work. If not, the server may want you to sign in with an account, which annai can't do: annai works with servers that need no key, or that take a token or headers.";
  for (const status of [401, 403]) {
    const closed = async () => new Response('{"error":"invalid_token"}', { status, headers: { 'WWW-Authenticate': 'Bearer' } });
    for (const url of ['https://mcp.example/mcp', 'https://mcp.example/mcp?key=abc123def456', 'https://mcp.example/s/abc123def456ghi789/mcp']) {
      await assert.rejects(client(url, '').listTools({ fetch: closed }), (e) => e instanceof McpError && e.kind === 'auth' && e.status === status && e.message === words && e.shown === words, url);
    }
    await assert.rejects(client('https://mcp.example/mcp').listTools({ fetch: closed }), (e) => e instanceof McpError && e.kind === 'auth' && /refused annai's key/.test(e.message), 'one given a token is told to check it');
  }
});

test("8c-4: an SSE answer is read no further than 8 MB: more is the server's error, and the rest is never read", async () => {
  let sent = 0;
  const endless = async () => new Response(new ReadableStream({
    pull(c) {
      if (sent >= 24 * 1024 * 1024) return c.close();
      sent += 1024 * 1024;
      c.enqueue(new Uint8Array(1024 * 1024).fill(120)); // "xxx…", no line end
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  await assert.rejects(client('https://mcp.example/mcp').listTools({ fetch: endless }), (e) => e instanceof McpError && e.kind === 'answer' && /sent more than annai reads \(8 MB\)/.test(e.message));
  assert.ok(sent <= ANSWER_MAX + 3 * 1024 * 1024, `read ${sent} bytes`);
});

test("tool names: mcp_<server>_<tool>, safe for every provider, short enough, and never two the same (choice 1)", () => {
  const taken = new Set();
  const a = mcpToolName('trail', 'echo', taken);
  assert.equal(a, 'mcp_trail_echo');
  taken.add(a);
  assert.match(mcpToolName('trail', 'files/read.v2', taken), /^mcp_trail_files_read_v2$/);
  const long = mcpToolName('trail', 'x'.repeat(80), taken);
  assert.ok(long.length <= 64 && /^mcp_trail_x+_[a-z0-9]{6}$/.test(long), long);
  taken.add('mcp_trail_a_b');
  assert.match(mcpToolName('trail', 'a.b', taken), /^mcp_trail_a_b_[a-z0-9]{6}$/);
});

test("what a tool answers, for Shiori: text, images, a resource's text, structured content, errors (choice 8)", () => {
  assert.deepEqual(toolOutput({ content: [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }] }), { content: 'one\n\ntwo' });
  const img = toolOutput({ content: [{ type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }] });
  assert.deepEqual([img.content, img.images], ['An image (image/png).', [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }]]);
  assert.equal(toolOutput({ content: [{ type: 'resource', resource: { uri: 'file:///a.md', mimeType: 'text/markdown', text: '# A' } }] }).content, '# A');
  assert.equal(toolOutput({ content: [{ type: 'audio', data: 'x', mimeType: 'audio/wav' }] }).content, 'A sound (audio/wav), which annai doesn\'t pass on.');
  assert.equal(toolOutput({ content: [{ type: 'resource_link', uri: 'https://trails.example/a', name: 'Trail A' }] }).content, 'Trail A: https://trails.example/a');
  assert.equal(toolOutput({ content: [], structuredContent: { sum: 5 } }).content, '{"sum":5}');
  assert.deepEqual(toolOutput({ content: [{ type: 'text', text: 'no such trail' }], isError: true }), { content: 'no such trail', isError: true });
  assert.equal(toolOutput({}).content, 'The tool answered nothing.');
});

test("8c-1: an image passes on only when its data is base64; a data: address, base64url or anything else doesn't", () => {
  for (const data of ['data:image/png;base64,iVBORw0KGgo=', 'iVBORw0KGgo-_w', 'iVBO Rw0K', 'not base64!', 'iVBORw0KGgo=A', 'A', '']) {
    const out = toolOutput({ content: [{ type: 'image', data, mimeType: 'image/png' }] });
    assert.deepEqual(out, { content: "An image (image/png) that annai doesn't pass on." }, data);
  }
  assert.deepEqual(toolOutput({ content: [{ type: 'image', data: 'iVBORw0KGgo', mimeType: 'image/png' }] }).images, [{ mediaType: 'image/png', data: 'iVBORw0KGgo' }]);
  assert.deepEqual(toolOutput({ content: [{ type: 'image', data: 'iVBORw0KGgo+/A==', mimeType: 'image/png' }] }).images, [{ mediaType: 'image/png', data: 'iVBORw0KGgo+/A==' }]);
});

test('8c-5: a tool a server lists twice is listed once, the first time', async () => {
  const s = await startMcpServer({ tools: [{ name: 'echo', description: 'First.' }, { name: 'add' }, { name: 'echo', description: 'Again.' }] });
  try {
    const tools = await client(s.url, '').listTools({ fetch: get });
    assert.deepEqual(tools.map((t) => [t.name, t.description]), [['echo', 'First.'], ['add', undefined]]);
  } finally {
    await s.stop();
  }
});

/** An answer whose body never ends, and stops with the request's own reason, as a browser's does. @param {RequestInit | undefined} init @param {string} type */
const stalled = (init, type) => new Response(new ReadableStream({
  start(c) {
    c.enqueue(new TextEncoder().encode(type === 'application/json' ? '{"jsonrpc":"2.0",' : 'event: message\n'));
    init?.signal?.addEventListener('abort', () => c.error(init.signal?.reason));
  },
}), { status: 200, headers: { 'Content-Type': type } });

test("minors 1: a time limit reached while an answer is read is the time limit, as JSON or as SSE, never \"can't read\"", async () => {
  for (const type of ['application/json', 'text/event-stream']) {
    const slow = async (/** @type {string} */ _url, /** @type {RequestInit} */ init) => stalled(init, type);
    await assert.rejects(client('https://mcp.example/mcp').listTools({ fetch: slow, signal: AbortSignal.timeout(50) }), (e) => /** @type {any} */ (e).name === 'TimeoutError', type);
  }
  // A fetch that says so in its own words (annai's traced fetch does) is the time limit too.
  const traced = async () => { throw new Error("annai couldn't reach mcp.example (The operation timed out.). Is the device offline?"); };
  const signal = AbortSignal.timeout(1);
  await new Promise((done) => setTimeout(done, 20));
  await assert.rejects(client('https://mcp.example/mcp').listTools({ fetch: traced, signal }), (e) => /** @type {any} */ (e).name === 'TimeoutError');
});

test('minors 3: after close(), a call says the server was removed, also one in flight that sees the session gone; no session starts again', async () => {
  const s = await startMcpServer({});
  try {
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((done) => { release = () => done(undefined); });
    // tools/call waits until the session was ended, so the server answers it 404.
    const gated = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
      if (String(init?.body ?? '').includes('tools/call')) await held;
      return fetch(url, init);
    };
    const c = client(s.url, '');
    await c.listTools({ fetch: get });
    const inFlight = c.callTool('echo', { text: 'tide' }, { fetch: gated });
    await new Promise((done) => setTimeout(done, 20));
    await c.close({ fetch: get });
    release();
    await assert.rejects(inFlight, (e) => e instanceof McpError && /The MCP server trail was removed/.test(e.message));
    await assert.rejects(c.callTool('echo', { text: 'again' }, { fetch: get }), /The MCP server trail was removed/);
    await assert.rejects(c.listTools({ fetch: get }), /was removed/);
    assert.equal(s.requests.filter((r) => r.rpc?.method === 'initialize').length, 1);
  } finally {
    await s.stop();
  }
});

test('minors 3: a session that starts while the client closes is ended at once', async () => {
  const s = await startMcpServer({});
  try {
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((done) => { release = () => done(undefined); });
    const gated = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
      if (String(init?.body ?? '').includes('"initialize"')) await held;
      return fetch(url, init);
    };
    const c = client(s.url, '');
    const listing = c.listTools({ fetch: gated });
    await new Promise((done) => setTimeout(done, 20));
    await c.close({ fetch: get });
    release();
    await assert.rejects(listing, /The MCP server trail was removed/);
    assert.equal(s.requests.filter((r) => r.method === 'DELETE').length, 1, 'the session it got was ended');
    assert.equal(s.requests.filter((r) => r.rpc?.method === 'tools/list').length, 0);
  } finally {
    await s.stop();
  }
});

test("small fixes 12: a session that starts while its server is removed is ended at the address, and with the token, it was started with, though the removal took them meanwhile", async () => {
  const s = await startMcpServer({ token: TOKEN });
  try {
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((done) => { release = () => done(undefined); });
    const gated = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
      if (String(init?.body ?? '').includes('"initialize"')) await held;
      return fetch(url, init);
    };
    // The server's secret: its address and token, as the plugin keeps them.
    let secret = /** @type {{ url: string, token: string } | null} */ ({ url: s.url, token: TOKEN });
    const c = new McpClient({ url: async () => secret?.url ?? 'http://127.0.0.1:9/mcp', server: 'trail', auth: async () => (secret ? { Authorization: `Bearer ${secret.token}` } : {}) });
    const listing = c.listTools({ fetch: gated });
    await new Promise((done) => setTimeout(done, 20));
    await c.close({ fetch: get }); // the removal: no session yet, so nothing to end
    secret = null; // and its secret goes
    release();
    await assert.rejects(listing, /The MCP server trail was removed/);
    assert.equal(s.requests.filter((r) => r.method === 'DELETE').length, 1, 'ended where it was started, signed in as it was');
  } finally {
    await s.stop();
  }
});

test("small fixes 12: a server that refuses annai's address (its Origin check, 403) says so, rather than that its key was refused", async () => {
  const s = await startMcpServer({ origins: ['https://elsewhere.example'] });
  try {
    const from = (/** @type {string} */ origin) => (/** @type {string} */ url, /** @type {RequestInit} */ init) => fetch(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), Origin: origin } });
    const c = client(s.url, '');
    await assert.rejects(c.listTools({ fetch: from('https://annai.guide') }), (e) => e instanceof McpError && e.kind === 'cors'
      && /^The MCP server trail doesn't take requests from annai's address: it checks the Origin they come from\. Add annai's address to the origins it allows\.$/.test(e.message));
    // A 403 that says nothing of an Origin is still the key's.
    const keyed = await startMcpServer({ token: TOKEN });
    try {
      const refusing = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => (String(init?.body ?? '').includes('"initialize"') ? new Response('{"error":"forbidden"}', { status: 403 }) : fetch(url, init));
      await assert.rejects(client(keyed.url).listTools({ fetch: refusing }), (e) => e instanceof McpError && e.kind === 'auth' && /refused annai's key/.test(e.message));
    } finally {
      await keyed.stop();
    }
  } finally {
    await s.stop();
  }
});

test("minors 4: two calls wait for one session start; stopping one doesn't stop the other, and stopping both stops the start", async () => {
  const s = await startMcpServer({});
  try {
    /** @type {AbortSignal[]} */
    const initSignals = [];
    const slowInit = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
      if (String(init?.body ?? '').includes('"initialize"')) {
        if (init.signal) initSignals.push(init.signal);
        await new Promise((done) => setTimeout(done, 80));
        init.signal?.throwIfAborted();
      }
      return fetch(url, init);
    };
    const c = client(s.url, '');
    const a = new AbortController();
    const first = c.callTool('echo', { text: 'one' }, { fetch: slowInit, signal: a.signal });
    const second = c.callTool('echo', { text: 'two' }, { fetch: slowInit, signal: new AbortController().signal });
    await new Promise((done) => setTimeout(done, 20));
    a.abort();
    await assert.rejects(first, (e) => /** @type {any} */ (e).name === 'AbortError');
    assert.equal((await second).content[0].text, 'two');
    assert.equal(s.requests.filter((r) => r.rpc?.method === 'initialize').length, 1);

    const lone = client(s.url, '');
    const b = new AbortController();
    const only = lone.listTools({ fetch: slowInit, signal: b.signal });
    await new Promise((done) => setTimeout(done, 20));
    b.abort();
    await assert.rejects(only, (e) => /** @type {any} */ (e).name === 'AbortError');
    assert.ok(initSignals.at(-1)?.aborted, 'the start stopped once no one waited for it');
  } finally {
    await s.stop();
  }
});

test("minors 5: a 400's words are read no further than their start; the rest is never read", async () => {
  for (const said of ['Bad Request: no session', 'Bad Request']) {
    let sent = 0;
    const fake = async (/** @type {string} */ _url, /** @type {RequestInit} */ init) => {
      const m = JSON.parse(String(init.body));
      if (m.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: {} } });
      if (!('id' in m)) return new Response(null, { status: 202 });
      // A session the browser couldn't see, refused with words that go on and on.
      return new Response(new ReadableStream({
        pull(c) {
          if (sent >= 24 * 1024 * 1024) return c.close();
          c.enqueue(new TextEncoder().encode(sent === 0 ? said.padEnd(1024 * 1024) : ' '.repeat(1024 * 1024)));
          sent += 1024 * 1024;
        },
      }), { status: 400 });
    };
    await assert.rejects(client('https://mcp.example/mcp').listTools({ fetch: fake }), (e) => e instanceof McpError && (/session/.test(said) ? e.kind === 'cors' : /answered 400/.test(e.message)));
    assert.ok(sent <= 3 * 1024 * 1024, `read ${sent} bytes`);
  }
});

test("minors 8: a server that can't be reached while the device is offline is a network error that says so, not CORS", async () => {
  const down = async () => { throw new TypeError('Failed to fetch'); };
  Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
  try {
    await assert.rejects(client('https://mcp.example/mcp').listTools({ fetch: down }), (e) => e instanceof McpError && e.kind === 'network' && /this device is offline/.test(e.message) && !/CORS/.test(e.message));
  } finally {
    delete (/** @type {any} */ (globalThis.navigator)).onLine;
  }
  await assert.rejects(client('https://mcp.example/mcp').listTools({ fetch: down }), (e) => e instanceof McpError && e.kind === 'cors');
});

test('a stateless client calls a tool with one request: no initialize, no session, and the answer\'s HTTP status kept on a refusal', async () => {
  const seen = /** @type {any[]} */ ([]);
  const fetchOnce = async (/** @type {string} */ _url, /** @type {RequestInit} */ init) => {
    const body = JSON.parse(String(init.body));
    seen.push(body);
    return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'ok' }] } })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const c = new McpClient({ url: 'https://mcp.example/mcp', server: 'Free', auth: async () => ({}), stateless: true });
  assert.deepEqual((await c.callTool('web_search', { query: 'q' }, { fetch: fetchOnce })).content, [{ type: 'text', text: 'ok' }]);
  assert.deepEqual(seen.map((m) => m.method), ['tools/call']);
  await assert.rejects(c.callTool('web_search', {}, { fetch: async () => new Response('slow down', { status: 429 }) }), (e) => e instanceof McpError && e.kind === 'server' && e.status === 429);
});

test('a stateless client that a server refuses without a session (400) starts one and goes on, once and for good; clientInfo names annai; a 401 keeps its status', async () => {
  /** @type {any[]} */
  const seen = [];
  const needsSession = async (/** @type {string} */ _url, /** @type {RequestInit} */ init) => {
    const body = JSON.parse(String(init.body));
    const session = new Headers(init.headers).get('mcp-session-id');
    seen.push({ method: body.method, session, info: body.params?.clientInfo });
    if (body.method === 'initialize') return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18' } }), { headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': 's1' } });
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (!session) return new Response('Bad Request: no session', { status: 400 });
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'ok' }] } }), { headers: { 'Content-Type': 'application/json' } });
  };
  const c = new McpClient({ url: 'https://mcp.example/mcp', server: 'Free', auth: async () => ({}), stateless: true });
  assert.equal((await c.callTool('web_search', {}, { fetch: needsSession })).content[0].text, 'ok');
  assert.deepEqual(seen.map((m) => m.method), ['tools/call', 'initialize', 'notifications/initialized', 'tools/call']);
  assert.equal(seen[1].info.name, 'annai');
  assert.equal((await c.callTool('web_search', {}, { fetch: needsSession })).content[0].text, 'ok');
  assert.equal(seen.filter((m) => m.method === 'initialize').length, 1, 'the session is kept');
  // A real refusal: the status stays on the error, for the chain to say "asks for a key".
  const guarded = new McpClient({ url: 'https://mcp.example/mcp', server: 'Free', auth: async () => ({}), stateless: true });
  await assert.rejects(guarded.callTool('x', {}, { fetch: async () => new Response('', { status: 401 }) }), (e) => e instanceof McpError && e.kind === 'auth' && e.status === 401);
});

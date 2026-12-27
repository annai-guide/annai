import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostKit } from './package-kit.js';
import { startMcpServer } from '../fakes/mcp.js';
import { createTrip, SYS_SETTINGS } from '../../src/core/scopes.js';
import { tracedFetch } from '../../src/core/agent/net.js';
import { setToolSwitch } from '../../src/core/agent/tools.js';
import { readAppSettings } from '../../src/core/settings.js';
import { text } from '../../src/core/bytes.js';
import { SCHEMA_MAX } from '../../src/plugins/mcp/index.js';

const TOKEN = 'mcp-token-0123456789';

async function kit() {
  const k = await hostKit();
  await k.host.addBuiltin(new URL('../../src/plugins/mcp/index.js', import.meta.url).href);
  const servers = k.registry.list('mcp-servers')[0];
  const trip = await createTrip(k.ws, { title: 'Big Sur' });
  /** Calls a registered tool as the agent would: with the open trip's traced fetch. @param {string} name @param {any} input */
  const call = async (name, input) => {
    const tool = k.registry.list('tool').find((t) => t.name === name);
    return tool.run(input, { trip, scope: trip, signal: new AbortController().signal, fetch: tracedFetch(k.store, trip, { tool: name }) });
  };
  /** Every text annai keeps anywhere: files, log entries and stored content. */
  const everything = async () => k.store.tx(['files', 'events', 'blobs', 'scopes'], 'readonly', async (t) => {
    const out = [];
    for (const s of await t.listScopes()) {
      out.push(JSON.stringify(await t.listFiles(s.id)), JSON.stringify(await t.listEvents(s.id)));
    }
    for (const b of await t.listBlobs()) out.push(text(new Uint8Array((await t.getBlob(b.hash))?.data ?? new ArrayBuffer(0))));
    return out.join('\n');
  });
  return { ...k, servers, trip, call, everything };
}

test('a server added with a bearer token: its tools registered as mcp_<server>_<tool> under Settings → Tools, called, each request in the trace, the token never kept anywhere but secrets', async () => {
  const s = await startMcpServer({ token: TOKEN });
  try {
    const k = await kit();
    assert.deepEqual(await k.servers.add({ name: 'trail', url: s.url, token: TOKEN }), { tools: 6 });
    const tools = k.registry.list('tool').filter((t) => t.name.startsWith('mcp_'));
    assert.deepEqual(tools.map((t) => t.name), ['mcp_trail_echo', 'mcp_trail_add', 'mcp_trail_map', 'mcp_trail_whoami', 'mcp_trail_fail', 'mcp_trail_slow']);
    assert.ok(tools.every((t) => t.group === 'MCP: trail'));
    assert.match(tools[0].description, /\(from the MCP server trail\)$/);
    assert.equal(await k.call('mcp_trail_echo', { text: 'tide' }), 'tide');
    const who = await k.call('mcp_trail_whoami', {});
    assert.doesNotMatch(JSON.stringify(who), new RegExp(TOKEN));
    await assert.rejects(k.call('mcp_trail_fail', {}), (/** @type {any} */ e) => e.constructor === Error && /failed on purpose/.test(e.message) && !/Refresh tools/.test(e.message));
    const img = await k.call('mcp_trail_map', {});
    assert.equal(img.images[0].mediaType, 'image/png');
    const web = (await k.store.tx(['events'], 'readonly', (t) => t.listEvents(k.trip, { types: ['net.request'] })));
    assert.ok(web.length >= 4 && web.every((e) => e.data.url.startsWith(s.origin)), 'every MCP request of a call is in the trip\'s trace');
    assert.ok(web.some((e) => e.data.tool === 'mcp_trail_echo'));
    assert.doesNotMatch(await k.everything(), new RegExp(TOKEN));
    assert.deepEqual(await k.store.tx(['secrets'], 'readonly', (t) => t.getSecret('plugin:mcp:trail')), { token: TOKEN });
    const [row] = await k.servers.list();
    assert.deepEqual([row.name, row.auth, row.tools.length], ['trail', 'token', 6]);
    // Without it, as after a restore that brought the server alone, the card says so, and a call says to check the key.
    await k.store.tx(['secrets'], 'readwrite', (t) => t.deleteSecret('plugin:mcp:trail'));
    assert.equal((await k.servers.list())[0].auth, 'gone');
    await assert.rejects(k.call('mcp_trail_echo', { text: 'tide' }), /The MCP server trail didn't let annai in\. Check its key \(in its address, its token or its headers\) in Settings → Tools → MCP servers\./);
  } finally {
    await s.stop();
  }
});

test('a server is checked before it is added; nothing is kept when it fails, and the reason is plain', async () => {
  const s = await startMcpServer({ token: TOKEN });
  try {
    const k = await kit();
    await assert.rejects(k.servers.add({ name: 'trail', url: s.url, token: 'wrong-token-00000' }), /didn't let annai in\. Check its key/);
    for (const url of [s.url, `${s.url}?key=an-old-key-12345678`]) await assert.rejects(k.servers.add({ name: 'trail', url }), /didn't let annai in\. Check its key/);
    await assert.rejects(k.servers.add({ name: 'Trail!', url: s.url }), /lowercase letters, digits and dashes/);
    await assert.rejects(k.servers.add({ name: 'trail', url: 'ftp://x' }), /must start with https:\/\//);
    await assert.rejects(k.servers.add({ name: 'trail', url: s.url, headers: 'no colon here' }), /one line: Name: value/);
    assert.deepEqual(await k.servers.list(), []);
    assert.equal(await k.store.tx(['secrets'], 'readonly', (t) => t.getSecret('plugin:mcp:trail')), undefined);
    await k.servers.add({ name: 'trail', url: s.url, headers: `Authorization: Bearer ${TOKEN}` });
    await assert.rejects(k.servers.add({ name: 'trail', url: s.url }), /a server called trail already/);
  } finally {
    await s.stop();
  }
});

test("the tools are there at the next start from the stored list, offline too; a call then says the server can't be reached", async () => {
  const s = await startMcpServer({});
  let up = true;
  try {
    const k = await kit();
    await k.servers.add({ name: 'trail', url: s.url });
    await s.stop();
    up = false;
    const next = k.relaunch();
    await next.addBuiltin(new URL('../../src/plugins/mcp/index.js', import.meta.url).href);
    const tool = next.registry.list('tool').find((t) => t.name === 'mcp_trail_echo');
    assert.ok(tool);
    await assert.rejects(tool.run({ text: 'x' }, { signal: new AbortController().signal, fetch: (/** @type {string} */ u, /** @type {any} */ i) => fetch(u, i) }), (/** @type {any} */ e) => e.constructor === Error && /couldn't reach the MCP server trail/.test(e.message));
  } finally {
    if (up) await s.stop();
  }
});

test('removing a server removes everything it stored: its file and history, its secret, its switches, its tools (choice 10)', async () => {
  const s = await startMcpServer({ token: TOKEN });
  try {
    const k = await kit();
    await k.servers.add({ name: 'trail', url: s.url, token: TOKEN });
    await k.servers.refresh('trail');
    await setToolSwitch(k.ws, 'mcp_trail_echo', false);
    await k.servers.remove('trail');
    assert.equal(k.registry.list('tool').filter((t) => t.name.startsWith('mcp_')).length, 0);
    assert.equal(await k.ws.read(SYS_SETTINGS, '/mcp/trail.json'), undefined);
    assert.deepEqual(await k.ws.history(SYS_SETTINGS, '/mcp/trail.json'), []);
    assert.equal(await k.store.tx(['secrets'], 'readonly', (t) => t.getSecret('plugin:mcp:trail')), undefined);
    assert.equal((await readAppSettings(k.ws)).tools?.mcp_trail_echo, undefined);
    assert.ok(s.requests.some((r) => r.method === 'DELETE'), 'its session was ended');
  } finally {
    await s.stop();
  }
});

test('two servers never share a tool name; more than 100 tools are cut and said', async () => {
  const many = Array.from({ length: 105 }, (_, i) => ({ name: `t${i}`, description: `Tool ${i}.`, inputSchema: { type: 'object' } }));
  const a = await startMcpServer({});
  const b = await startMcpServer({ tools: many });
  try {
    const k = await kit();
    await k.servers.add({ name: 'one', url: a.url });
    assert.deepEqual(await k.servers.add({ name: 'two', url: b.url }), { tools: 100 });
    const names = k.registry.list('tool').map((t) => t.name);
    assert.equal(new Set(names).size, names.length);
    assert.equal((await k.servers.list()).find((r) => r.name === 'two')?.more, 5);
  } finally {
    await a.stop();
    await b.stop();
  }
});

// The coordinator's third security finding (milestone 8c): a key in a server's address lives only in
// secrets; the file, list(), the log and the trace keep a shown form with it blanked.
test("a key in a server's address (in its path, ?key=, ?k=) never reaches its file, list(), the log or the trace; user:pass@ is refused", async () => {
  const s = await startMcpServer({});
  try {
    const k = await kit();
    const PATH_KEY = 'zap1a2b3c4d5e6f7g8h9';
    const KEY_Q = 'q9w8e7r6t5y4';
    const K_Q = 'k3yabcdef1234567';
    await k.servers.add({ name: 'zap', url: `${s.origin}/api/mcp/s/${PATH_KEY}/mcp` });
    await k.servers.add({ name: 'qkey', url: `${s.url}?key=${KEY_Q}` });
    await k.servers.add({ name: 'kkey', url: `${s.url}?v=2&k=${K_Q}` });
    assert.equal(await k.call('mcp_zap_echo', { text: 'tide' }), 'tide');
    assert.equal(await k.call('mcp_kkey_echo', { text: 'tide' }), 'tide');
    const rows = await k.servers.list();
    assert.deepEqual(rows.map((r) => r.url), [`${s.origin}/api/mcp/s/«key»/mcp`, `${s.url}?key=«key»`, `${s.url}?v=2&k=«key»`]);
    const all = await k.everything();
    for (const key of [PATH_KEY, KEY_Q, K_Q]) {
      assert.doesNotMatch(all, new RegExp(key), key);
      assert.doesNotMatch(JSON.stringify(rows), new RegExp(key), key);
    }
    assert.ok(s.requests.some((r) => r.rpc?.method === 'tools/call'), 'the calls reached the server at its full address');
    await assert.rejects(k.servers.add({ name: 'userinfo', url: `https://someone:pass1234@mcp.example/mcp` }), /Token or Headers field/);
    await k.servers.remove('zap');
    assert.equal(await k.store.tx(['secrets'], 'readonly', (t) => t.getSecret('plugin:mcp:zap')), undefined, 'the address is forgotten with the secret');
  } finally {
    await s.stop();
  }
});

// The coordinator's fourth finding: a refresh racing a remove, or two adds of one name.
test('removing a server while its tools are being listed leaves no file and no tools, also after a restart', async () => {
  const s = await startMcpServer({});
  try {
    const k = await kit();
    await k.servers.add({ name: 'trail', url: s.url });
    s.slowList(400);
    const asked = s.requests.length;
    const refreshing = k.servers.refresh('trail');
    while (!s.requests.slice(asked).some((r) => r.rpc?.method === 'tools/list')) await new Promise((done) => setTimeout(done, 10));
    await k.servers.remove('trail');
    await assert.rejects(refreshing, /was removed/);
    assert.equal(k.registry.list('tool').filter((t) => t.name.startsWith('mcp_')).length, 0);
    assert.equal(await k.ws.read(SYS_SETTINGS, '/mcp/trail.json'), undefined);
    assert.deepEqual(await k.ws.history(SYS_SETTINGS, '/mcp/trail.json'), []);
    const next = k.relaunch();
    await next.addBuiltin(new URL('../../src/plugins/mcp/index.js', import.meta.url).href);
    assert.equal(next.registry.list('tool').filter((t) => t.name.startsWith('mcp_')).length, 0);
  } finally {
    await s.stop();
  }
});

test('two adds of one name at once leave exactly one server', async () => {
  const s = await startMcpServer({});
  try {
    const k = await kit();
    const [a, b] = await Promise.allSettled([k.servers.add({ name: 'trail', url: s.url }), k.servers.add({ name: 'trail', url: s.url })]);
    assert.deepEqual([a.status, b.status].sort(), ['fulfilled', 'rejected']);
    assert.match(String(/** @type {any} */ (a.status === 'rejected' ? a : b).reason?.message), /There is a server called trail already/);
    assert.equal((await k.servers.list()).length, 1);
    assert.equal(k.registry.list('tool').filter((t) => t.name.startsWith('mcp_trail_')).length, 6);
  } finally {
    await s.stop();
  }
});

// Fix pass 8c-3: Remove forgets everything here first, and never waits long on the server.
test('8c-3: Remove forgets the server here before it ends the session, gives up on a server that never answers after 5 seconds, and keeps no key in the trace', { timeout: 20_000 }, async () => {
  const s = await startMcpServer({ token: TOKEN });
  try {
    const k = await kit();
    const key = 'zap1a2b3c4d5e6f7g8h9';
    await k.servers.add({ name: 'trail', url: `${s.origin}/s/${key}/mcp`, token: TOKEN });
    await k.servers.refresh('trail');
    await setToolSwitch(k.ws, 'mcp_trail_echo', false);
    s.hangDeletes();
    const started = Date.now();
    const removing = k.servers.remove('trail');
    while (!s.requests.some((r) => r.method === 'DELETE')) await new Promise((done) => setTimeout(done, 10));
    assert.equal(k.registry.list('tool').filter((t) => t.name.startsWith('mcp_')).length, 0);
    assert.deepEqual(await k.servers.list(), []);
    assert.equal(await k.ws.read(SYS_SETTINGS, '/mcp/trail.json'), undefined);
    assert.equal((await readAppSettings(k.ws)).tools?.mcp_trail_echo, undefined);
    await removing;
    const took = Date.now() - started;
    assert.ok(took >= 4_500 && took < 9_000, `gave up after ${took} ms`);
    assert.equal(await k.store.tx(['secrets'], 'readonly', (t) => t.getSecret('plugin:mcp:trail')), undefined);
    const all = await k.everything();
    assert.doesNotMatch(all, new RegExp(key));
    assert.doesNotMatch(all, new RegExp(TOKEN));
  } finally {
    await s.stop();
  }
});

test('8c-3: a Remove that fails partway can be done again, and nothing comes back at the next start', async () => {
  const s = await startMcpServer({});
  try {
    const k = await kit();
    await k.servers.add({ name: 'trail', url: s.url, token: TOKEN });
    const tx = k.store.tx.bind(k.store);
    /** Makes the next write to this store fail once, as a full disk would. @param {string} store */
    const failNext = (store) => {
      k.store.tx = /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => {
        if (mode !== 'readwrite' || !stores.includes(store)) return tx(stores, mode, fn);
        k.store.tx = tx;
        return Promise.reject(new Error('The disk is full.'));
      });
    };
    failNext('files');
    await assert.rejects(k.servers.remove('trail'), /disk is full/);
    await k.servers.remove('trail');
    assert.equal(await k.ws.read(SYS_SETTINGS, '/mcp/trail.json'), undefined);
    assert.deepEqual(await k.ws.history(SYS_SETTINGS, '/mcp/trail.json'), []);
    assert.equal(await k.store.tx(['secrets'], 'readonly', (t) => t.getSecret('plugin:mcp:trail')), undefined);
    assert.equal(k.registry.list('tool').filter((t) => t.name.startsWith('mcp_')).length, 0);
    // The secret last: when that fails and annai closes, the next start forgets it.
    await k.servers.add({ name: 'tides', url: s.url, token: TOKEN });
    failNext('secrets');
    await assert.rejects(k.servers.remove('tides'), /disk is full/);
    const next = k.relaunch();
    await next.addBuiltin(new URL('../../src/plugins/mcp/index.js', import.meta.url).href);
    assert.equal(next.registry.list('tool').filter((t) => t.name.startsWith('mcp_')).length, 0);
    assert.deepEqual(await next.registry.list('mcp-servers')[0].list(), []);
    assert.equal(await k.store.tx(['secrets'], 'readonly', (t) => t.getSecret('plugin:mcp:tides')), undefined);
  } finally {
    await s.stop();
  }
});

test("8c-5: a tool's input schema reaches the model without $schema, $id or $comment, at any depth, and its description is 1,024 characters at most", async () => {
  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'https://trails.example/find', $comment: 'internal',
    type: 'object',
    properties: {
      $id: { type: 'string', description: 'A property that is called $id stays.' },
      where: { type: 'object', $comment: 'nested', properties: { near: { $id: '#near', type: 'string' } } },
      tags: { type: 'array', items: [{ $schema: 'x', type: 'string' }] },
    },
    required: ['where'],
  };
  const s = await startMcpServer({ tools: [{ name: 'find', description: 'Finds a trail. '.repeat(200), inputSchema: schema }] });
  try {
    const k = await kit();
    await k.servers.add({ name: 'trail', url: s.url });
    const tool = k.registry.list('tool').find((t) => t.name === 'mcp_trail_find');
    assert.deepEqual(tool.input, {
      type: 'object',
      properties: {
        $id: { type: 'string', description: 'A property that is called $id stays.' },
        where: { type: 'object', properties: { near: { type: 'string' } } },
        tags: { type: 'array', items: [{ type: 'string' }] },
      },
      required: ['where'],
    });
    assert.ok(tool.description.length <= 1024, `${tool.description.length} characters`);
    assert.match(tool.description, /^Finds a trail\. .*… \(from the MCP server trail\)$/s);
  } finally {
    await s.stop();
  }
});

test('a tool\'s input schema goes to the model up to a size, and one over it as an object with nothing in it; the tool stays, with its description', async () => {
  /** A schema that is n characters as JSON, once it is as the providers take it. @param {number} n */
  const sized = (n) => {
    const of = (/** @type {number} */ k) => ({ properties: { where: { type: 'string', description: 'x'.repeat(k) } }, type: 'object' });
    return of(n - JSON.stringify(of(0)).length);
  };
  assert.equal(JSON.stringify(sized(SCHEMA_MAX)).length, SCHEMA_MAX);
  const s = await startMcpServer({ tools: [{ name: 'fits', description: 'Finds a trail.', inputSchema: sized(SCHEMA_MAX) }, { name: 'over', description: 'Finds a beach.', inputSchema: sized(SCHEMA_MAX + 1) }] });
  try {
    const k = await kit();
    await k.servers.add({ name: 'trail', url: s.url });
    const tool = (/** @type {string} */ name) => k.registry.list('tool').find((t) => t.name === name);
    assert.deepEqual(tool('mcp_trail_fits').input, sized(SCHEMA_MAX));
    assert.deepEqual(tool('mcp_trail_over').input, { type: 'object' });
    assert.equal(tool('mcp_trail_over').description, 'Finds a beach. (from the MCP server trail)');
    assert.equal(await k.call('mcp_trail_over', { where: 'north' }), 'over');
  } finally {
    await s.stop();
  }
});

for (const noTool of /** @type {const} */ (['error', 'result', 'bare', 'dotted'])) {
  test(`a tool its server no longer has (said as the protocol's ${noTool}): Shiori reads to have Refresh tools tapped, and the server's new list is taken then, not before`, async () => {
    const tools = [{ name: 'tides', description: 'Tide times.' }];
    const s = await startMcpServer({ tools, noTool });
    try {
      const k = await kit();
      await k.servers.add({ name: 'trail', url: s.url });
      const names = () => k.registry.list('tool').filter((t) => t.name.startsWith('mcp_')).map((t) => t.name);
      const lists = () => s.requests.filter((r) => r.rpc?.method === 'tools/list').length;
      assert.equal(await k.call('mcp_trail_tides', {}), 'tides');
      tools.splice(0, 1, { name: 'sea', description: 'The sea.' }, { name: 'sky', description: 'The sky.' });
      const asked = lists();
      await assert.rejects(k.call('mcp_trail_tides', {}), (/** @type {any} */ e) => (noTool === 'bare' || /tides/.test(e.message))
        && /[a-z]\. If the server has changed its tools, the user can tap Refresh tools in Settings → Tools → MCP servers\.$/.test(e.message));
      await new Promise((done) => { setTimeout(done, 100); }); // a list asked for by itself would have come by now: the server is on this machine
      assert.deepEqual([lists(), names()], [asked, ['mcp_trail_tides']]);
      assert.deepEqual(await k.servers.refresh('trail'), { tools: 2 });
      assert.deepEqual(names(), ['mcp_trail_sea', 'mcp_trail_sky']);
    } finally {
      await s.stop();
    }
  });
}

test('minors 2: adding a server starts one session, and its tools are called in that session', async () => {
  const s = await startMcpServer({ token: TOKEN });
  try {
    const k = await kit();
    await k.servers.add({ name: 'trail', url: s.url, token: TOKEN });
    assert.equal(await k.call('mcp_trail_echo', { text: 'tide' }), 'tide');
    const inits = s.requests.filter((r) => r.rpc?.method === 'initialize');
    assert.equal(inits.length, 1, 'no session is left behind by the check');
    const sessions = new Set(s.requests.filter((r) => r.rpc && r.rpc.method !== 'initialize').map((r) => r.headers['mcp-session-id']));
    assert.equal(sessions.size, 1);
  } finally {
    await s.stop();
  }
});

test('minors 2: an add that fails after the server started a session ends that session', async () => {
  const s = await startMcpServer({});
  try {
    const k = await kit();
    // The server starts a session, then fails its tools/list.
    k.host.connect({ fetch: async (/** @type {string} */ url, /** @type {RequestInit} */ init) => (String(init?.body ?? '').includes('tools/list') ? new Response('broken', { status: 500 }) : fetch(url, init)) });
    await assert.rejects(k.servers.add({ name: 'trail', url: s.url }), /answered 500/);
    const [init] = s.requests.filter((r) => r.rpc?.method === 'initialize');
    assert.ok(init);
    assert.ok(s.requests.some((r) => r.method === 'DELETE' && r.headers['mcp-session-id']), 'its session was ended');
    assert.deepEqual(await k.servers.list(), []);
  } finally {
    await s.stop();
  }
});

test("minors 6 and 7: headers annai sets itself are refused, and so is a token or header value a web request can't carry, each in words that say what is wrong", async () => {
  const s = await startMcpServer({ token: TOKEN });
  try {
    const k = await kit();
    for (const name of ['Content-Type', 'accept', 'MCP-Protocol-Version', 'mcp-session-id']) {
      await assert.rejects(k.servers.add({ name: 'trail', url: s.url, headers: `Authorization: Bearer ${TOKEN}\n${name}: text/plain` }), new RegExp(`annai sends ${name} itself`, 'i'), name);
    }
    await assert.rejects(k.servers.add({ name: 'trail', url: s.url, token: `${TOKEN}…` }), (/** @type {any} */ e) => /The token has a character a web request can't carry: U\+2026, at character 21\./.test(e.message) && !/CORS/.test(e.message));
    await assert.rejects(k.servers.add({ name: 'trail', url: s.url, headers: 'X-Api-Key: it’s-a-key' }), /The header X-Api-Key has a character a web request can't carry: U\+2019, at character 3\./);
    await assert.rejects(k.servers.add({ name: 'trail', url: s.url, token: 'abc\u0000def12345' }), /U\+0000, at character 4\./);
    assert.equal(s.requests.length, 0, 'nothing was sent');
    assert.deepEqual(await k.servers.list(), []);
    assert.equal(await k.store.tx(['secrets'], 'readonly', (t) => t.getSecret('plugin:mcp:trail')), undefined);
    // Latin-1 is a byte a request carries.
    await k.servers.add({ name: 'trail', url: s.url, headers: `Authorization: Bearer ${TOKEN}\nX-Note: café` });
  } finally {
    await s.stop();
  }
});

test("fix pass R2: a server added again with no key never gets the key a failed remove left this session", async () => {
  const s = await startMcpServer({});
  try {
    const k = await kit();
    const KEY = 'zap1a2b3c4d5e6f7g8h9';
    await k.servers.add({ name: 'trail', url: `${s.origin}/api/s/${KEY}/mcp`, token: TOKEN });
    // The remove fails at its last step, forgetting the secret: it stays until the next start.
    const tx = k.store.tx.bind(k.store);
    k.store.tx = /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => {
      if (mode !== 'readwrite' || !stores.includes('secrets')) return tx(stores, mode, fn);
      k.store.tx = tx;
      return Promise.reject(new Error('The disk is full.'));
    });
    await assert.rejects(k.servers.remove('trail'), /disk is full/);
    assert.ok(await k.store.tx(['secrets'], 'readonly', (t) => t.getSecret('plugin:mcp:trail')), 'the stale secret is there');
    const asked = s.requests.length;
    await k.servers.add({ name: 'trail', url: s.url });
    const sent = s.requests.slice(asked);
    assert.ok(sent.length > 0);
    assert.ok(sent.every((r) => r.headers.authorization === undefined), 'no Authorization header');
    assert.ok(sent.every((r) => r.path === '/mcp'), 'the address as typed, no old key in it');
    assert.doesNotMatch(JSON.stringify(sent), new RegExp(`${KEY}|${TOKEN}`));
    assert.equal(await k.store.tx(['secrets'], 'readonly', (t) => t.getSecret('plugin:mcp:trail')), undefined);
    assert.equal(await k.call('mcp_trail_whoami', {}), 'You sent: nothing');
  } finally {
    await s.stop();
  }
});

// The emulator pass (m8 #11, shot 216): the trail map came back as an image with no path, so show used another photo.
test("an MCP tool's image is kept as a named file in the trip, and the result tells the model its path, for show", async () => {
  const s = await startMcpServer({ token: TOKEN });
  try {
    const k = await kit();
    await k.servers.add({ name: 'trail', url: s.url, token: TOKEN });
    const img = await k.call('mcp_trail_map', {});
    const files = await k.ws.list(k.trip, '/files/');
    assert.equal(files.length, 1);
    const [f] = files;
    assert.match(f.path, /^\/files\/trail_map(-\d+)?\.png$/);
    assert.equal(f.type, 'image/png');
    assert.match(img.content, new RegExp(`/trip${f.path.replace(/\./g, '\\.')}`));
    assert.match(img.content, /show/);
    // What the model sees is the stored file: the tool's result names it, with no second copy of its bytes.
    assert.deepEqual(img.images, [{ mediaType: 'image/png', hash: f.hash, path: `/trip${f.path}` }]);
    // The same map again is the file there already (review R9); a model that can't see photos has it read to it (loop.js), so the picture comes back for it too.
    const tool = k.registry.list('tool').find((t) => t.name === 'mcp_trail_map');
    const blind = await tool.run({}, { trip: k.trip, scope: k.trip, signal: new AbortController().signal, model: { input: ['text'] }, fetch: tracedFetch(k.store, k.trip, { tool: 'mcp_trail_map' }) });
    assert.deepEqual(blind, img);
    assert.equal((await k.ws.list(k.trip, '/files/')).length, 1);
    // Two other maps at once each get a name of their own.
    const [a, b] = await Promise.all([k.call('mcp_trail_map', { variant: 'a' }), k.call('mcp_trail_map', { variant: 'b' })]);
    assert.notEqual(a.images[0].path, b.images[0].path);
    assert.deepEqual((await k.ws.list(k.trip, '/files/')).map((x) => x.path).sort(), ['/files/trail_map-2.png', '/files/trail_map-3.png', '/files/trail_map.png']);
  } finally {
    await s.stop();
  }
});

test("an MCP tool's picture stored on its side is kept with the size it shows at, so a closer look crops the part she asked for", async () => {
  // A JPEG stored 3000×2000 with EXIF orientation 6: it shows 2000×3000.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x22, ...Buffer.from('Exif\0\0MM\0*'), 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0,
    0xff, 0xc0, 0x00, 0x0b, 0x08, 2000 >> 8, 2000 & 255, 3000 >> 8, 3000 & 255, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9]).toString('base64');
  const s = await startMcpServer({ token: TOKEN });
  try {
    const k = await kit();
    await k.host.addBuiltin(new URL('../../src/plugins/files/index.js', import.meta.url).href);
    await k.servers.add({ name: 'trail', url: s.url, token: TOKEN });
    const { images: [{ path }] } = await k.call('mcp_trail_map', { jpeg });
    const photos = { copy: async (/** @type {any} */ _source, /** @type {any} */ crop) => ({ hash: 'h', mediaType: 'image/webp', width: crop.width, height: crop.height, made: true }) };
    const read = k.registry.list('tool').find((t) => t.name === 'read');
    const out = await read.run({ path, region: [0.5, 0, 1, 0.5] }, { trip: k.trip, scope: k.trip, signal: new AbortController().signal, photos });
    assert.equal(out.content, `The photo ${path}, part [0.5, 0, 1, 0.5] (1000×1500 of 2000×3000), sent as 1000×1500.`);
  } finally {
    await s.stop();
  }
});

test("an MCP tool's image with a long name is kept under a name cut at 80 units between whole characters", async () => {
  // A server picks its tools' names: letters of any script stay in the file's name, and 𠮷 is two units.
  const s = await startMcpServer({ tools: [{ name: `a${'𠮷'.repeat(50)}`, description: 'A picture.', image: true }] });
  try {
    const k = await kit();
    await k.servers.add({ name: 'trail', url: s.url });
    const [{ name }] = (await k.servers.list()).find((x) => x.name === 'trail').tools;
    await k.call(name, {});
    assert.deepEqual((await k.ws.list(k.trip, '/files/')).map((x) => x.path), [`/files/trail_a${'𠮷'.repeat(36)}.png`]);
  } finally {
    await s.stop();
  }
});

test("an MCP tool's image that can't be kept (storage full) leaves its words, and says so", async () => {
  const s = await startMcpServer({ token: TOKEN });
  try {
    const k = await kit();
    await k.servers.add({ name: 'trail', url: s.url, token: TOKEN });
    const { StorageFullError } = await import('../../src/core/errors.js');
    const write = k.ws.write.bind(k.ws);
    k.ws.write = async (/** @type {string} */ scope, /** @type {string} */ path, /** @type {any} */ c, /** @type {any} */ o) => {
      if (path.startsWith('/files/')) throw new StorageFullError();
      return write(scope, path, c, o);
    };
    const out = await k.call('mcp_trail_map', {});
    assert.equal(typeof out, 'string');
    assert.match(out, /^An image \(image\/png\), which annai couldn't keep: There's no room left\./);
    assert.deepEqual(await k.ws.list(k.trip, '/files/'), []);
  } finally {
    await s.stop();
  }
});

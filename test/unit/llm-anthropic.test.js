import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { activate } from '../../plugins-official/anthropic-messages/index.js';
import { sse } from '../../src/core/llm/sse.js';
import { parsePartialJSON } from '../../src/core/llm/partial-json.js';
import { retry } from '../../src/core/llm/retry.js';
import { ProviderError, errorFromResponse } from '../../src/core/llm/contract.js';
import { callOnce } from '../../src/core/llm/call.js';

/** @returns {any} */
function load() {
  /** @type {any} */
  let type = null;
  activate({ providers: { register: (/** @type {any} */ t) => { type = t; return () => {}; } }, helpers: { sse, parsePartialJSON, ProviderError, errorFromResponse, retry } });
  return type;
}
const type = load();
const fixture = (/** @type {string} */ name) => readFile(new URL(`../fixtures/llm/anthropic/${name}`, import.meta.url), 'utf8');
/** @param {any} [over] */
function spec(over = {}) {
  const endpoint = { id: 'ep-2', type: 'anthropic-messages', name: 'Anthropic', baseUrl: 'https://api.anthropic.com', headers: {}, tunables: { ...type.tunables }, extraBody: {} };
  const model = { id: 'm-2', endpoint: 'ep-2', name: 'Haiku', providerId: 'claude-haiku-5-5', input: ['text', 'image'], tools: true, contextWindow: 1000000, maxOutput: null, prices: null, cacheTtls: ['5m', '1h'], reasoning: {}, tunables: {}, extraBody: {} };
  return { endpoint, model, key: 'sk-ant-test', tunables: { ...type.tunables }, request: { messages: [] }, ...over };
}
/**
 * A level map that asks for the thinking summarized, as provider-anthropic's Claude 5.5 entries do (their "off" level doesn't): the
 * parser then keeps none of its words.
 */
const SUMMARIZED = { off: { thinking: { type: 'between_tools' } }, medium: { thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'medium' } } };
/** A call on a model annai asks a summary of (Claude); spec() is any other server's, asked for none. */
const claude = () => { const s = spec(); return { ...s, model: { ...s.model, reasoning: SUMMARIZED } }; };
/** @param {string} text @param {any} [s] */
async function read(text, s = spec()) {
  const out = [];
  for await (const e of type.read(new Response(text), s)) out.push(e);
  return out;
}

test("read: an event that is no object (a server's null, a number) is passed over, and the rest of the reply is read", async () => {
  const text = await fixture('text.sse');
  assert.deepEqual(await read(`data: null\n\ndata: 5\n\n${text}`), await read(text));
});

test('build: annai’s request as a Messages API request, with browser access and cache markers', () => {
  const s = spec({
    request: {
      system: 'Be brief.',
      cacheTtl: '1h',
      tools: [{ name: 'report_color', description: 'Report a color.', input: { type: 'object' } }],
      messages: [
        { role: 'user', parts: [{ type: 'text', text: 'What color?' }, { type: 'image', mediaType: 'image/png', data: 'AAAA' }] },
        { role: 'assistant', parts: [
          { type: 'reasoning', text: 'A red square.', signature: 'sig', model: 'claude-haiku-5-5' },
          { type: 'reasoning', text: '', redacted: 'opaque', model: 'claude-haiku-5-5' },
          { type: 'reasoning', text: 'not signed', model: 'claude-haiku-5-5' },
          { type: 'tool_call', id: 'toolu_1', name: 'report_color', input: { color: 'red' } },
        ] },
        { role: 'user', parts: [{ type: 'text', text: 'And?' }, { type: 'tool_result', id: 'toolu_1', content: 'noted', isError: false }] },
        { role: 'user', parts: [{ type: 'text', text: 'Hello?' }] },
      ],
    },
  });
  const { url, headers, body } = type.build(s);
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.deepEqual(headers, { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': 'sk-ant-test', 'anthropic-dangerous-direct-browser-access': 'true' });
  assert.equal(body.model, 'claude-haiku-5-5');
  assert.equal(body.max_tokens, 8192);
  assert.equal(body.stream, true);
  assert.deepEqual(body.system, [{ type: 'text', text: 'Be brief.', cache_control: { type: 'ephemeral', ttl: '1h' } }]);
  assert.deepEqual(body.tools, [{ name: 'report_color', description: 'Report a color.', input_schema: { type: 'object' }, eager_input_streaming: true }]);
  assert.deepEqual(body.messages, [
    { role: 'user', content: [{ type: 'text', text: 'What color?' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] },
    // Thinking parts are never sent back, even to the model that signed it: Claude 5.5 binds it to the conversation (phone-fixes-1 item 1);
    // only a native, the reply as it came, goes back (llm-anthropic-native.test.js).
    { role: 'assistant', content: [
      { type: 'tool_use', id: 'toolu_1', name: 'report_color', input: { color: 'red' } },
    ] },
    { role: 'user', content: [
      { type: 'tool_result', tool_use_id: 'toolu_1', content: 'noted' },
      { type: 'text', text: 'And?' },
      { type: 'text', text: 'Hello?', cache_control: { type: 'ephemeral', ttl: '1h' } },
    ] },
  ]);
});

test('build: a 5-minute cache, a beta header, no key, and the request’s own maximum', () => {
  const s = spec({ key: null, tunables: { ...type.tunables, browserAccess: false, beta: 'files-api-2025-04-14' }, request: { system: 'S', cacheTtl: '5m', maxOutput: 100, messages: [{ role: 'user', parts: [{ type: 'text', text: 'Hi' }] }] } });
  const { headers, body } = type.build(s);
  assert.equal(headers['x-api-key'], undefined);
  assert.equal(headers['anthropic-dangerous-direct-browser-access'], undefined);
  assert.equal(headers['anthropic-beta'], 'files-api-2025-04-14');
  assert.equal(body.max_tokens, 100);
  assert.deepEqual(body.system[0].cache_control, { type: 'ephemeral' });
  assert.equal(type.build(spec({ request: { messages: [] } })).body.system, undefined);
});

test('build: the tail goes last, after the cache marker; documents and a forced tool', () => {
  const s = spec({
    request: {
      system: 'Be brief.',
      cacheTtl: '5m',
      toolChoice: 'decide',
      tools: [{ name: 'decide', description: 'Pick one.', input: { type: 'object' } }],
      messages: [{ role: 'user', parts: [{ type: 'document', mediaType: 'application/pdf', data: 'JVBE', name: 'menu.pdf' }, { type: 'text', text: 'Hi' }] }],
      tail: '<now>16:12</now>',
    },
  });
  const { body } = type.build(s);
  assert.deepEqual(body.messages, [{ role: 'user', content: [
    { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBE' }, title: 'menu.pdf' },
    { type: 'text', text: 'Hi', cache_control: { type: 'ephemeral' } },
    { type: 'text', text: '<now>16:12</now>' },
  ] }]);
  assert.deepEqual(body.tool_choice, { type: 'tool', name: 'decide' });
  assert.equal(type.tail, true);
});

test("build: at Anthropic's own address each of annai's own tools asks for its values as they are written; no other address is sent the field (claude-rest)", () => {
  const tools = [{ name: 'write', description: 'Save a file.', input: { type: 'object' } }, { name: 'speak', description: 'Say.', input: { type: 'object' } }];
  const request = { system: 'S', cacheTtl: '1h', tools, tail: '<now>16:12</now>', messages: [{ role: 'user', parts: [{ type: 'text', text: 'Note this' }] }] };
  const at = (/** @type {string} */ baseUrl) => type.build(spec({ request, endpoint: { ...spec().endpoint, baseUrl } })).body;
  const plain = at('https://claude.example');
  for (const other of ['https://claude.example', 'https://api.anthropic.com.gateway.example', 'https://gateway.example/https://api.anthropic.com', 'http://localhost:8080']) {
    assert.equal(JSON.stringify(at(other)).includes('eager'), false, `${other}: a server that speaks this may refuse a field it does not know`);
  }
  for (const own of ['https://api.anthropic.com', 'https://api.anthropic.com/', 'https://API.Anthropic.com:443']) {
    const on = at(own);
    assert.deepEqual(on.tools, plain.tools.map((/** @type {any} */ x) => ({ ...x, eager_input_streaming: true })), own);
    assert.deepEqual({ ...on, tools: 0 }, { ...plain, tools: 0 }, 'nothing else changes');
  }
  assert.equal(type.build(spec()).body.tools, undefined);
});

test("Anthropic Messages never forces a tool for Shiori's turns: Claude 5.5 and 5.1 models refuse forced tool use, and the others think by default, which refuses it too (review A1)", () => {
  const tools = [{ name: 'speak', description: 'Say.', input: { type: 'object' } }, { name: 'sleep', description: 'End.', input: { type: 'object' } }];
  const { body } = type.build(spec({ request: { tools, toolRequired: true, messages: [{ role: 'user', parts: [{ type: 'text', text: 'Hi' }] }] } }));
  assert.equal('tool_choice' in body, false);
  assert.equal(type.finish, undefined);
});

test('read: a paused turn stops with "pause", to be sent back and continued', async () => {
  const events = await read(await fixture('pause.sse'));
  assert.deepEqual(events.at(-1), { type: 'stop', reason: 'pause' });
});

test('read: text with cache reads and writes of both lifetimes, and the stop reason', async () => {
  assert.deepEqual(await read(await fixture('text.sse')), [
    { type: 'usage', usage: { input: 50, cacheRead: 8000, cacheWrite: 1500, cacheWrite1h: 500, output: 1 } },
    { type: 'text', text: 'Hello from ' },
    { type: 'text', text: 'B.' },
    { type: 'usage', usage: { output: 7 } },
    { type: 'stop', reason: 'end' },
  ]);
});

test("read: the stream's last usage repeats the cache write as one total; after a split by lifetime only the total less the hour's writes is 5-minute (the real check, 2026-10-30)", async () => {
  // As the API sends it now: message_delta repeats input, cache read and the write's total, without the split.
  const repeated = (await fixture('text.sse')).replace('"usage":{"output_tokens":7}', '"usage":{"input_tokens":50,"cache_creation_input_tokens":2000,"cache_read_input_tokens":8000,"output_tokens":7}');
  const usage = (await read(repeated)).filter((e) => e.type === 'usage').map((e) => e.usage);
  assert.deepEqual(usage, [{ input: 50, cacheRead: 8000, cacheWrite: 1500, cacheWrite1h: 500, output: 1 }, { input: 50, cacheRead: 8000, cacheWrite: 1500, output: 7 }]);
  // A split given as zeros at the start and the real total at the end still counts the writes.
  const late = repeated.replace('"ephemeral_5m_input_tokens":1500,"ephemeral_1h_input_tokens":500', '"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0');
  assert.deepEqual((await read(late)).filter((e) => e.type === 'usage').map((e) => [e.usage.cacheWrite, e.usage.cacheWrite1h]), [[0, 0], [2000, undefined]]);
  // A server that gives only the total, never the split, still has its writes counted.
  const total = repeated.replace(',"cache_creation":{"ephemeral_5m_input_tokens":1500,"ephemeral_1h_input_tokens":500}', '');
  assert.deepEqual((await read(total)).filter((e) => e.type === 'usage').map((e) => e.usage.cacheWrite), [2000, 2000]);
});

test("read: Claude's thinking words stream as a sign of life and are kept nowhere, the block kept empty with its signature; redacted thinking left out; a tool call streamed in pieces", async () => {
  const events = await read(await fixture('thinking-tools.sse'), claude());
  // Thinking is shown as it streams, so a long think never looks like a model that never started (spec §9.6).
  assert.equal(events.filter((e) => e.type === 'reasoning_delta').map((e) => e.text).join(''), 'A red square. Call the tool.');
  // Its words (a summary, display "summarized") are a sign of life only (think-alive): no reasoning part in parts, steps, the transcript or
  // backups; the native, sent back within a turn, holds the block empty, its signature kept, as the real API takes it back (2026-12-21).
  assert.deepEqual(events.filter((e) => e.type === 'reasoning'), []);
  assert.deepEqual(events.find((e) => e.type === 'native')?.content[0], { type: 'thinking', thinking: '', signature: 'EqQBCgIYAh==' });
  assert.equal(JSON.stringify(events.filter((e) => e.type !== 'reasoning_delta')).includes('red square'), false);
  assert.deepEqual(events.filter((e) => e.type === 'tool_input').map((e) => e.partial), ['', '{"color": "re', '{"color": "red"}']);
  assert.deepEqual(events.filter((e) => e.type === 'tool_call'), [{ type: 'tool_call', id: 'toolu_01A', name: 'report_color', input: { color: 'red' } }]);
  assert.deepEqual(events.at(-1), { type: 'stop', reason: 'tool' });
});

test("read and build: a server annai asks no summary of keeps its thinking's words and gets them back within the turn, signed or not (think-alive)", async () => {
  // MiniMax, llama.cpp and the like, whose words are their reasoning (the user, 2026-11-01: "Keep it (Recommended)").
  const signed = await fixture('thinking-tools.sse');
  const unsigned = signed.replace(/event: content_block_delta\ndata: [^\n]*signature_delta[^\n]*\n\n/, '');
  assert.notEqual(unsigned, signed);
  const words = 'A red square. Call the tool.';
  // Its levels may ask for thinking their own way: only a summary asked of it (display "summarized") makes the words annai's to drop.
  const levels = { off: { thinking: { type: 'disabled' } }, medium: { thinking: { type: 'enabled', budget_tokens: 4096 } }, high: { thinking: { type: 'adaptive', display: 'omitted' } } };
  for (const [text, signature, reasoning] of [[signed, 'EqQBCgIYAh==', {}], [unsigned, '', {}], [signed, 'EqQBCgIYAh==', levels], [unsigned, '', levels]]) {
    const asked = spec();
    asked.model.reasoning = reasoning;
    const events = await read(/** @type {string} */ (text), asked);
    assert.deepEqual(events.filter((e) => e.type === 'reasoning'), [{ type: 'reasoning', text: words }]);
    const content = events.find((e) => e.type === 'native')?.content;
    const { body } = type.build(spec({ request: { messages: [
      { role: 'user', parts: [{ type: 'text', text: 'What color?' }] },
      { role: 'assistant', parts: [{ type: 'native', content, covers: 2 }, { type: 'reasoning', text: words }, { type: 'tool_call', id: 'toolu_01A', name: 'report_color', input: { color: 'red' } }] },
      { role: 'user', parts: [{ type: 'tool_result', id: 'toolu_01A', content: 'noted' }] },
    ] } }));
    assert.deepEqual(body.messages[1].content[0], { type: 'thinking', thinking: words, signature });
  }
});

/**
 * A stream the test feeds as its mocked clock moves: Anthropic's events as SSE, one push at a time (think-alive).
 * @returns {{ fetch: () => Promise<Response>, push: (d: any) => void, close: () => void }}
 */
function fed() {
  /** @type {ReadableStreamDefaultController<Uint8Array> | undefined} */
  let c;
  const body = new ReadableStream({ start: (x) => { c = x; } });
  const enc = new TextEncoder();
  return {
    fetch: async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    // Once the call is cut, its read is cancelled: what comes after goes nowhere.
    push: (d) => { try { c?.enqueue(enc.encode(`event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`)); } catch { /* cancelled */ } },
    close: () => { try { c?.close(); } catch { /* cancelled */ } },
  };
}
/** Lets what was pushed run through the read before the clock moves on. */
const settle = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r)); };
/**
 * callOnce on the Anthropic type, at a 15 s wait, its stream fed by the test; on Claude unless given another model. Not at Anthropic's own
 * address, where the request is gzipped first, which a clock moved by hand doesn't wait for. @param {ReturnType<typeof fed>} s
 */
const waitingCall = (s, keepNative = false, { endpoint, model } = claude()) =>
  callOnce({ type, endpoint: /** @type {any} */ ({ ...endpoint, baseUrl: 'https://claude.test', provider: 'anthropic', ability: 'chat' }), model: /** @type {any} */ ({ ...model, provider: 'anthropic', ability: 'chat', providerTools: [], images: {} }),
    key: 'sk-ant-test', request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'Plan Saturday.' }] }] }, fetch: /** @type {any} */ (s.fetch), firstOutputMs: 15_000, keepNative });
/** A piece of thinking, its words or none. @param {string} thinking */
const think = (thinking) => ({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking } });
const START = { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1 } } };
const THINKING = { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } };
/** The end of a thinking reply: its signature, then a text block and the stop. @param {ReturnType<typeof fed>} s */
const finish = (s) => {
  for (const d of [{ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'EqQBsig==' } }, { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Lunch at the Taphouse.' } },
    { type: 'content_block_stop', index: 1 }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 900 } }, { type: 'message_stop' }]) s.push(d);
  s.close();
};

test('a long think with its summary streamed passes the wait: thinking words 10 s apart under a 15 s wait (think-alive)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const s = fed();
  const call = waitingCall(s);
  await settle();
  s.push(START);
  s.push(THINKING);
  for (const words of ['Lunch first. ', 'Then the beach. ', 'The sunset last.']) {
    await settle();
    t.mock.timers.tick(10_000);
    s.push(think(words));
  }
  await settle();
  t.mock.timers.tick(10_000);
  finish(s);
  const reply = await call;
  assert.equal(reply.text, 'Lunch at the Taphouse.', '40 s of thinking, never 15 s without a word');
});

test("an empty thinking delta is a sign of life too: empty pieces 10 s apart pass a 15 s wait, on Claude and on another server, and keep nothing (think-alive)", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  // Anthropic: the stream is kept open with empty thinking_delta events while Claude thinks; "reset its timer on every event" (its docs).
  for (const who of [claude(), spec()]) {
    const s = fed();
    const call = waitingCall(s, false, who);
    await settle();
    s.push(START);
    s.push(THINKING);
    for (let i = 0; i < 3; i++) {
      await settle();
      t.mock.timers.tick(10_000);
      s.push(think(''));
    }
    await settle();
    t.mock.timers.tick(10_000);
    finish(s);
    const reply = await call;
    assert.equal(reply.text, 'Lunch at the Taphouse.');
    assert.deepEqual(reply.parts.map((p) => p.type), ['text'], 'an empty piece is nothing to keep');
  }
});

test('a stream silent for the wait is still cut, a ping in its silence being no output (think-alive: a dead link)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const s = fed();
  const call = waitingCall(s);
  const cut = assert.rejects(call, (/** @type {any} */ e) => e instanceof ProviderError && e.kind === 'timeout' && e.said?.code === 'late');
  await settle();
  s.push(START);
  s.push(THINKING);
  await settle();
  t.mock.timers.tick(10_000);
  // A ping comes after 30 s of silence, as long as annai waits (measured 2026-12-21): it isn't counted.
  s.push({ type: 'ping' });
  await settle();
  t.mock.timers.tick(10_000);
  await settle();
  finish(s);
  await cut;
});

test('a link that dies in the middle of a think is still cut, as output that stopped (think-alive)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const s = fed();
  const call = waitingCall(s);
  const cut = assert.rejects(call, (/** @type {any} */ e) => e instanceof ProviderError && e.kind === 'timeout' && e.said?.code === 'paused' && e.message === 'Its output stopped for 15 seconds.');
  await settle();
  s.push(START);
  s.push(THINKING);
  s.push(think('Lunch first. '));
  await settle();
  t.mock.timers.tick(15_000);
  await settle();
  // Had the wait not run out, the reply would end here and be no rejection.
  finish(s);
  await cut;
});

/** The start of a write call, and a piece of its arguments. */
const WRITE = { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'write', input: {} } };
/** @param {string} partial_json */
const piece = (partial_json) => ({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json } });

test('a long tool value streamed as it is written passes the wait: pieces 10 s apart under a 15 s wait, and the call comes whole (claude-rest)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const s = fed();
  const call = waitingCall(s);
  await settle();
  s.push(START);
  s.push(WRITE);
  const input = { path: '/trip/notes/day.md', content: '土曜日はビクスビー橋から。"霧"の前に着く。\n昼は川辺で。'.repeat(3) };
  const json = JSON.stringify(input);
  // Cut anywhere, inside an escape too, as the API's pieces are.
  for (let at = 0; at < json.length; at += 31) {
    await settle();
    t.mock.timers.tick(10_000);
    s.push(piece(json.slice(at, at + 31)));
  }
  await settle();
  for (const d of [{ type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 90 } }, { type: 'message_stop' }]) s.push(d);
  s.close();
  assert.deepEqual((await call).parts, [{ type: 'tool_call', id: 'toolu_1', name: 'write', input }]);
});

test('a value that sends nothing for the wait is still cut, and what had come of it is no call (claude-rest)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const s = fed();
  const call = waitingCall(s);
  const cut = assert.rejects(call, (/** @type {any} */ e) => e instanceof ProviderError && e.kind === 'timeout' && e.said?.code === 'paused' && e.partial === '');
  await settle();
  s.push(START);
  s.push(WRITE);
  s.push(piece('{"path":"/trip/notes/day.md","content":"Lunch first. '));
  await settle();
  t.mock.timers.tick(15_000);
  await cut;
});

test("read: a stream cut in the middle of a value gives no call; one ended there by the reply's own limit gives its text, never an input cut short (claude-rest)", async () => {
  const sent = (/** @type {any[]} */ events) => events.map((d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`).join('');
  const half = '{"path":"/trip/notes/day.md","content":"Lunch first. Then the be';
  /** @type {any[]} */
  const got = [];
  await assert.rejects((async () => { for await (const e of type.read(new Response(sent([START, WRITE, piece(half)])), spec())) got.push(e); })(), (e) => e instanceof ProviderError && e.kind === 'network');
  assert.deepEqual(got.map((e) => e.type), ['usage', 'tool_input'], 'its words so far (a spoken line starts on them), and no tool_call');
  const limit = await read(sent([START, WRITE, piece(half), { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }, { type: 'message_stop' }]));
  assert.deepEqual(limit.filter((e) => e.type === 'tool_call').map((e) => e.input), [half], 'text, which annai refuses to run');
  assert.deepEqual(limit.at(-1), { type: 'stop', reason: 'length' });
});

test("what annai keeps of a summarized think is what it keeps of a silent one: no words in the reply's parts, its text or its native, the signature kept (think-alive)", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  /** @param {string[]} deltas the thinking_delta words, as the API streams them @param {any} [who] */
  const kept = async (deltas, who) => {
    const s = fed();
    const call = waitingCall(s, true, who);
    await settle();
    s.push(START);
    s.push(THINKING);
    for (const thinking of deltas) s.push(think(thinking));
    finish(s);
    const reply = await call;
    return { parts: reply.parts, text: reply.text, native: reply.native?.content };
  };
  const summarized = await kept(['Lunch first. ', 'Then the beach.']);
  // display "omitted", as annai asked before (no summary asked): one empty delta, then the signature.
  const omitted = await kept([''], spec());
  assert.deepEqual(summarized, omitted);
  assert.deepEqual(summarized.native?.[0], { type: 'thinking', thinking: '', signature: 'EqQBsig==' });
  assert.deepEqual(summarized.parts.map((p) => p.type), ['text'], 'no reasoning part: none for the transcript, its token estimates or its summaries');
  assert.equal(JSON.stringify(summarized).includes('Lunch first'), false);
});

test('read: an error event and a stream that stops early', async () => {
  await assert.rejects(read(await fixture('error.sse')), (e) => e instanceof ProviderError && e.kind === 'overloaded' && e.message === 'Overloaded');
  await assert.rejects(read(await fixture('cut.sse')), (e) => e instanceof ProviderError && e.kind === 'network');
});

test('classify: Anthropic error types', () => {
  const body = (/** @type {string} */ t, msg = 'x') => JSON.stringify({ type: 'error', error: { type: t, message: msg } });
  assert.equal(type.classify(401, body('authentication_error')), 'auth');
  assert.equal(type.classify(403, body('permission_error')), 'auth');
  assert.equal(type.classify(402, body('billing_error')), 'credit');
  assert.equal(type.classify(429, body('rate_limit_error')), 'rate');
  assert.equal(type.classify(529, body('overloaded_error')), 'overloaded');
  assert.equal(type.classify(413, body('request_too_large')), 'context');
  assert.equal(type.classify(404, body('not_found_error')), 'not-found');
  assert.equal(type.classify(500, body('api_error')), 'server');
  assert.equal(type.classify(504, body('timeout_error')), 'server');
  assert.equal(type.classify(400, body('invalid_request_error', 'prompt is too long: 1048577 tokens > 1000000 maximum')), 'context');
  assert.equal(type.classify(400, body('invalid_request_error', 'Your credit balance is too low to access the Anthropic API.')), 'credit');
  assert.equal(type.classify(400, body('invalid_request_error', 'messages.0.content.1.image.source.base64: image exceeds 5 MB maximum')), 'image');
  assert.equal(type.classify(400, body('invalid_request_error', 'max_tokens: must be positive')), 'bad-request');
  assert.equal(type.classify(500, 'not json'), null);
});

test('list: the models API', () => {
  const { url, headers } = type.listRequest({ endpoint: spec().endpoint, key: 'sk-ant-test' });
  assert.equal(url, 'https://api.anthropic.com/v1/models');
  assert.equal(headers['x-api-key'], 'sk-ant-test');
  assert.deepEqual(type.readList({ data: [{ id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', max_input_tokens: 1000000, max_tokens: 128000 }, { id: 'claude-x' }] }), [
    { providerId: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', contextWindow: 1000000, maxOutput: 128000 },
    { providerId: 'claude-x' },
  ]);
});

test('read: a server search comes back as provider blocks, citations and a counted search', async () => {
  const events = await read(await fixture('server-search.sse'));
  assert.deepEqual(events.filter((e) => e.type === 'provider').map((e) => e.block.type), ['server_tool_use', 'web_search_tool_result']);
  assert.deepEqual(events.find((e) => e.type === 'provider').block, { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'nepenthe hours' } });
  assert.deepEqual(events.filter((e) => e.type === 'citation'), [{ type: 'citation', url: 'https://www.nepenthe.com/', title: 'Nepenthe Big Sur' }]);
  assert.equal(events.filter((e) => e.type === 'tool_input' || e.type === 'tool_call').length, 0);
  assert.deepEqual(events.filter((e) => e.type === 'usage').at(-1), { type: 'usage', usage: { output: 30, serverTools: { web_search_requests: 1 } } });
});

test('build: provider blocks go back unchanged, in place', () => {
  const block = { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://x', title: 'X', encrypted_content: 'E' }] };
  const s = spec({ request: { messages: [
    { role: 'user', parts: [{ type: 'text', text: 'Hours?' }] },
    { role: 'assistant', parts: [{ type: 'provider', block, model: 'claude-haiku-5-5' }, { type: 'text', text: 'Till 10.' }] },
    { role: 'user', parts: [{ type: 'text', text: 'Thanks' }] },
  ] } });
  assert.deepEqual(type.build(s).body.messages[1].content, [block, { type: 'text', text: 'Till 10.' }]);
});

test('build: a tool call whose arguments were cut short is sent with an empty input, which the API accepts', () => {
  const s = spec({ request: { messages: [
    { role: 'user', parts: [{ type: 'text', text: 'Note this' }] },
    { role: 'assistant', parts: [{ type: 'tool_call', id: 'toolu_1', name: 'write', input: '{"path":"/trip/notes/a.md","content":"a very long no' }] },
    { role: 'user', parts: [{ type: 'tool_result', id: 'toolu_1', content: "Error: the input for write wasn't valid JSON.", isError: true }] },
  ] } });
  const use = type.build(s).body.messages.flatMap((/** @type {any} */ m) => m.content).find((/** @type {any} */ b) => b.type === 'tool_use');
  assert.deepEqual(use.input, {});
});

test('uploads: a multipart request to the files API that expires in 48 hours; files go in messages by id', async () => {
  const s = spec();
  const r = type.uploadRequest({ ...s, bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/webp', name: 'annai-abc.webp', expiresInSeconds: 172800 });
  assert.equal(r.url, 'https://api.anthropic.com/v1/files');
  assert.equal(r.headers['x-api-key'], s.key);
  assert.equal(r.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(r.headers['content-type'], undefined);
  assert.equal(r.body.get('expires_in_seconds'), '172800');
  assert.equal(/** @type {File} */ (r.body.get('file')).name, 'annai-abc.webp');
  assert.deepEqual(type.readUpload({ id: 'file_1', expires_at: '2026-11-28T10:00:00Z' }), { id: 'file_1', expiresAt: Date.parse('2026-11-28T10:00:00Z') });
  const body = type.build(spec({ request: { messages: [{ role: 'user', parts: [{ type: 'image', mediaType: 'image/webp', data: 'AAAA', fileId: 'file_1' }] }] } })).body;
  assert.deepEqual(body.messages[0].content[0], { type: 'image', source: { type: 'file', file_id: 'file_1' } });
  assert.equal(type.classify(404, JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'File `file_1` not found.' } })), 'upload');
});

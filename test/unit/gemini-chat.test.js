import { timeIn, deviceZone } from '../../src/core/time.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadGemini, spec, endpointOf, modelOf, KEY } from './gemini-kit.js';
import { applyPatches, callOnce } from '../../src/core/llm/call.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { SYS } from '../../src/core/scopes.js';
import { modelTrace } from '../../src/core/llm/trace.js';
import { levelsFor } from '../../plugins-official/gemini-api/levels.js';
import { bodyText } from '../fakes/body.js';
import { startGeminiServer } from '../fakes/gemini-server.js';
import { agentKit, idleAtOnce, hear, until } from './agent-kit.js';
import { Transcript, KOE_WINDOW, KOE_JUMP } from '../../src/core/agent/transcript.js';
import { TALK_TAG, KOE_TAG } from '../../src/core/agent/log.js';
import { renderForSummary } from '../../src/core/agent/compaction.js';
import { callRole, failedText } from '../../src/core/llm/fallback.js';
import { Kept } from '../../src/core/llm/kept.js';
import { sse } from '../../src/core/llm/sse.js';
import { parsePartialJSON } from '../../src/core/llm/partial-json.js';
import { retry } from '../../src/core/llm/retry.js';
import { ProviderError, errorFromResponse } from '../../src/core/llm/contract.js';
import { activate as anthropicMessages } from '../../plugins-official/anthropic-messages/index.js';
import { activate as chatCompletions } from '../../plugins-official/chat-completions/index.js';
import { activate as openaiResponses } from '../../plugins-official/openai-responses/index.js';

const type = loadGemini();
const fixture = (/** @type {string} */ name) => readFile(new URL(`../fixtures/gemini/${name}`, import.meta.url), 'utf8');
const TOOL = { name: 'get_weather', description: 'Current weather in a city.', input: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } };

test('the type: Gemini API, placing the now block itself, taking every audio format Gemini takes, uploading photos, Google keeping the conversation', () => {
  assert.deepEqual([type.type, type.name, type.tail, type.keeps], ['gemini', 'Gemini API', true, { name: 'Google', days: 55, hours: 23 }], 'tracked 55 days, a chain continued 23 hours');
  assert.deepEqual(type.tunables, { uploads: true, audioIn: ['ogg', 'webm', 'mp4', 'aac', 'mp3', 'flac', 'wav'], keep: true });
});

test('build: the URL, the key header and the body', () => {
  const built = type.build(spec(type, {
    request: {
      system: 'You are Shiori.', maxOutput: 800, tools: [TOOL], toolChoice: 'get_weather', tail: 'Now: Kyoto, 09:00.',
      messages: [{ role: 'user', parts: [{ type: 'text', text: 'Weather?' }] }],
    },
  }));
  assert.equal(built.url, 'https://generativelanguage.googleapis.com/v1beta/interactions', 'baseUrl without its trailing slash');
  assert.deepEqual(built.headers, { 'x-goog-api-key': KEY, 'content-type': 'application/json' });
  assert.deepEqual(built.body, {
    model: 'gemini-3.5-flash-lite', store: false, stream: true, system_instruction: 'You are Shiori.',
    tools: [{ type: 'function', name: 'get_weather', description: 'Current weather in a city.', parameters: TOOL.input }],
    generation_config: { max_output_tokens: 800, thinking_summaries: 'auto', tool_choice: { allowed_tools: { mode: 'any', tools: ['get_weather'] } } },
    input: [{ type: 'user_input', content: [{ type: 'text', text: 'Weather?' }, { type: 'text', text: 'Now: Kyoto, 09:00.' }] }],
  });
  assert.equal(JSON.stringify({ url: built.url, body: built.body }).includes(KEY), false, 'the key is only in its header');
  // A turn of Shiori's must call a tool: tool_choice any (accepted by Google, 2026-10-21: a call to speak came back) (item 15).
  const required = type.build(spec(type, { request: { tools: [TOOL], toolRequired: true, messages: [{ role: 'user', parts: [{ type: 'text', text: 'Weather?' }] }] } })).body;
  assert.equal(required.generation_config.tool_choice, 'any');
  // Nothing optional when the request has none of it; the model's own limit when the request sets none.
  const bare = type.build(spec(type, { request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'Hi' }] }] } }));
  assert.deepEqual(Object.keys(bare.body).sort(), ['generation_config', 'input', 'model', 'store', 'stream']);
  assert.deepEqual(bare.body.generation_config, { max_output_tokens: 65536, thinking_summaries: 'auto' });
  // The ability's extra headers go too; no key, no key header.
  const keyless = type.build(spec(type, { key: null, endpoint: endpointOf(type, { headers: { 'x-trace': 'on' } }), request: { messages: [] } }));
  assert.deepEqual(keyless.headers, { 'content-type': 'application/json', 'x-trace': 'on' });
});

test("a reasoning level's patch sets generation_config.thinking_level beside what build put there", () => {
  const model = modelOf({ reasoning: { off: { generation_config: { thinking_level: 'minimal' } }, high: { generation_config: { thinking_level: 'high' } } } });
  const built = type.build(spec(type, { model, request: { maxOutput: 100, messages: [] } }));
  const body = applyPatches(built.body, endpointOf(type), model, 'off');
  assert.deepEqual(body.generation_config, { max_output_tokens: 100, thinking_summaries: 'auto', thinking_level: 'minimal' });
});

test("a safety block (Google's 400, streamed or not) ends the turn as a refusal with Google's reason in words: an answer, so no other model is tried", async () => {
  const type = loadGemini();
  const store = createMemoryStore();
  const body = await fixture('safety-block-400.json');
  const reply = await callOnce({
    type, endpoint: endpointOf(type), model: modelOf(), key: KEY, trace: modelTrace(store, SYS),
    request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'Repeat this.' }] }] },
    fetch: async () => new Response(body, { status: 400, headers: { 'content-type': 'application/json' } }),
  });
  assert.equal(reply.stop, 'refusal');
  assert.equal(reply.text, 'Google blocked this reply for safety (harmful content).', 'a request with no now block is no turn of a conversation: no message of it stays out later');
  const [ev] = await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(SYS));
  assert.deepEqual([ev.data.outcome, ev.data.status], ['ok', 400]);
  // Any other 400 is still an error, one about the safety settings too.
  assert.equal(type.refusal(400, JSON.stringify({ error: { message: 'safety_settings[0].threshold: invalid value', code: 'invalid_request' } })), null);
  await assert.rejects(callOnce({
    type, endpoint: endpointOf(type), model: modelOf(), key: KEY, request: { messages: [] },
    fetch: async () => new Response(await fixture('unsigned-call-400.json'), { status: 400 }),
  }), { kind: 'bad-request' });
});

test('classify: what Gemini says, as annai\'s kinds', async () => {
  const err = (/** @type {string} */ message, code = 'invalid_request') => JSON.stringify({ error: { message, code } });
  const cases = /** @type {[number, string, string | null][]} */ ([
    [400, JSON.stringify([{ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }]), 'auth'],
    // The emulator pass (m2a #7): a wrong key in other words, or said only in its details.
    [400, JSON.stringify({ error: { code: 400, message: 'Invalid Auth key.', status: 'INVALID_ARGUMENT' } }), 'auth'],
    [400, JSON.stringify({ error: { code: 400, message: 'Request had invalid credentials.', status: 'INVALID_ARGUMENT', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }] } }), 'auth'],
    // Review R2: words elsewhere in the body (a model's own, echoed back) are not the key.
    [400, JSON.stringify({ error: { code: 400, message: 'Invalid JSON payload received.', status: 'INVALID_ARGUMENT', details: [{ description: 'text: "my invalid auth key, API key not valid"' }] } }), null],
    [401, err('Unauthenticated.', 'unauthenticated'), 'auth'],
    [403, err('The caller does not have permission.', 'permission_denied'), 'auth'],
    [429, await fixture('rate-per-minute-429.txt'), 'rate'],
    [429, await fixture('rate-per-day-429.txt'), 'rate'],
    [429, err('Your project has exceeded a quota. See https://ai.dev/rate-limit to manage your rate limits.', 'too_many_requests'), 'rate'],
    [503, err('The model is overloaded. Please try again later.', 'unavailable'), 'overloaded'],
    [400, err('The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).'), 'context'],
    [400, err('Unsupported MIME type: audio/ogg'), null],
    [400, err('Unable to process input image. Please retry or report in https://developers.generativeai.google/guide/troubleshooting'), null],
    [404, await fixture('continue-deleted-404.json'), 'forgotten'],
    [404, await fixture('flash-2.5-gone-404.json'), 'not-found'],
    [403, await fixture('unknown-file-403.json'), 'upload'],
  ]);
  for (const [status, body, kind] of cases) assert.equal(type.classify(status, body), kind, body);
});

test('retryAfter: the wait a 429 asks for in its words, in ms', async () => {
  assert.equal(type.retryAfter('Please retry in 44s or upgrade your tier'), 44000);
  assert.equal(type.retryAfter(await fixture('rate-per-day-429.txt')), 27631000);
  assert.equal(type.retryAfter('retry in 1m2.5s'), 62500);
  assert.equal(type.retryAfter('Please retry in 500ms.'), 500, "a Go duration's ms is milliseconds, not minutes");
  assert.equal(type.retryAfter('Please retry in 1.5s.'), 1500);
  assert.equal(type.retryAfter('retry in 2m500ms'), 120500);
  assert.equal(type.retryAfter('retry in 3h'), 3 * 3600_000);
  assert.equal(type.retryAfter('Slow down.'), undefined);
});

test('a 429 carries its wait as retryAfter; the per-day one says when, in words, as the model rests until then, and the role falls to the next flash', async () => {
  const body = await fixture('rate-per-day-429.txt');
  await assert.rejects(callOnce({ type, endpoint: endpointOf(type), model: modelOf(), key: KEY, request: { messages: [] }, fetch: async () => new Response(body, { status: 429 }) }),
    { kind: 'rate', retryAfter: 27631000 });
  const { callRole, Bench } = await import('../../src/core/llm/fallback.js');
  const now = Date.UTC(2026, 9, 19, 23, 0);
  const bench = new Bench();
  const config = /** @type {any} */ ({
    providers: { 'pv-g': { id: 'pv-g', plugin: 'provider-gemini', template: null, user: { name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com', abilities: { chat: { kind: 'chat', type: 'gemini' } } }, created: 0 } },
    models: {
      'm-g': { id: 'm-g', provider: 'pv-g', ability: 'chat', template: null, user: { providerId: 'gemini-3.6-flash' }, created: 0 },
      'm-l': { id: 'm-l', provider: 'pv-g', ability: 'chat', template: null, user: { providerId: 'gemini-3.5-flash-lite' }, created: 0 },
    },
    roles: { main: { models: ['m-g', 'm-l'], level: 'off' } },
  });
  const answer = await fixture('lite-result-chained.sse');
  /** @type {string[]} */
  const asked = [];
  const call = () => callRole({
    role: 'main', config, types: new Map([['gemini', type]]), bench, keyFor: async () => KEY, now: () => now, sleep: async () => {},
    request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'Hi' }] }] },
    fetch: async (_url, init) => {
      const model = JSON.parse(bodyText(init)).model;
      asked.push(model);
      return model === 'gemini-3.6-flash' ? new Response(body, { status: 429 }) : new Response(answer, { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const r = await call();
  assert.equal(r.modelId, 'm-l', "the role falls to the next flash, with a day's quota of its own");
  const end = timeIn(now + 27631000, deviceZone());
  assert.match(String(r.attempts[0].error), new RegExp(`its daily limit is used up; it rests until .*${end}`));
  assert.equal(bench.until('m-g'), now + 27631000);
  await call();
  assert.deepEqual(asked, ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite'], 'while it rests, the next turn goes straight to the next flash');
});

test("U314: Shiori's one Gemini model refused for its per-minute limit (Google's own 429, \"Please retry in 44s\"): her call waits the 44 s once, the wait told on and off, and asks again (rate-wait-next)", async () => {
  const body = await fixture('rate-per-minute-429.txt');
  const answer = await fixture('lite-result-chained.sse');
  const { callRole, Bench } = await import('../../src/core/llm/fallback.js');
  const config = /** @type {any} */ ({
    providers: { 'pv-g': { id: 'pv-g', plugin: 'provider-gemini', template: null, user: { name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com', abilities: { chat: { kind: 'chat', type: 'gemini' } } }, created: 0 } },
    models: { 'm-g': { id: 'm-g', provider: 'pv-g', ability: 'chat', template: null, user: { providerId: 'gemini-3.6-flash' }, created: 0 } },
    roles: { main: { models: ['m-g'], level: 'off' } },
  });
  let asked = 0;
  /** @type {number[]} */
  const waits = [];
  /** @type {any[]} */
  const told = [];
  const r = await callRole({
    role: 'main', config, types: new Map([['gemini', type]]), bench: new Bench(), keyFor: async () => KEY, askResting: true,
    sleep: async (ms) => { waits.push(ms); }, onEvent: (e) => { if (e.type === 'wait') told.push(e); },
    request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'Plan the drive' }] }] },
    fetch: async () => (asked++ ? new Response(answer, { headers: { 'content-type': 'text/event-stream' } }) : new Response(body, { status: 429 })),
  });
  assert.deepEqual([asked, waits, r.modelId], [2, [44_000], 'm-g']);
  assert.deepEqual(told, [{ type: 'wait', on: true, ms: 44_000 }, { type: 'wait', on: false }]);
});

test('the model list: chat models with their windows, output limits and thinking levels; speech, live, image and other models left out', async () => {
  const listed = type.readList(JSON.parse(await fixture('models.json')));
  assert.deepEqual(listed.map((/** @type {any} */ m) => m.providerId), [
    'gemini-2.5-flash', 'gemma-4-31b-it', 'gemini-3-flash-preview', 'gemini-3.1-pro-preview', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.7-flash', 'gemini-3.8-flash',
  ], "in Google's order");
  const lite = listed.find((/** @type {any} */ m) => m.providerId === 'gemini-3.5-flash-lite');
  assert.deepEqual(lite, { providerId: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', contextWindow: 1048576, maxOutput: 65536, input: ['text', 'image', 'pdf', 'audio'], reasoning: levelsFor('gemini-3.5-flash-lite') });
  const gemma = listed.find((/** @type {any} */ m) => m.providerId === 'gemma-4-31b-it');
  assert.equal(gemma.reasoning, undefined, 'a family Google documents no levels for gets none: the model chooses');
  assert.deepEqual(gemma.input, ['text', 'image'], "Google says only Gemini's own models take PDFs and audio");
  assert.deepEqual(type.listRequest({ endpoint: endpointOf(type), key: KEY }), { url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', headers: { 'x-goog-api-key': KEY } });
  assert.deepEqual(type.readList({}), []);
});

test("levelsFor: each family's levels as Google documents them, annai's off as minimal where there is one, max as high", () => {
  const level = (/** @type {any} */ map) => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, /** @type {any} */ (v).generation_config.thinking_level]));
  for (const id of ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3-flash-preview']) {
    assert.deepEqual(level(levelsFor(id)), { off: 'minimal', low: 'low', medium: 'medium', high: 'high', max: 'high' }, id);
  }
  for (const id of ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.1-pro-preview', 'gemini-4-argon']) {
    assert.deepEqual(level(levelsFor(id)), { low: 'low', medium: 'medium', high: 'high', max: 'high' }, id);
  }
  assert.deepEqual(level(levelsFor('gemini-3-pro-preview')), { low: 'low', high: 'high', max: 'high' });
  assert.equal(levelsFor('gemma-4-31b-it'), undefined);
  assert.equal(levelsFor('gemini-2.5-flash'), undefined, 'gone for new users (404, 2026-10-19), so never checked: no map');
});

test('uploads: one multipart request to the Files API, as measured; the answer gives the file\'s address and when Gemini deletes it', async () => {
  const r = type.uploadRequest({ endpoint: endpointOf(type), key: KEY, tunables: type.tunables, bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/png', name: 'annai-0123456789abcdef.png', expiresInSeconds: 172800 });
  assert.equal(r.url, 'https://generativelanguage.googleapis.com/upload/v1beta/files');
  assert.deepEqual(r.headers, { 'x-goog-api-key': KEY, 'x-goog-upload-protocol': 'multipart' });
  assert.ok(r.body instanceof FormData);
  assert.deepEqual(JSON.parse(await /** @type {Blob} */ (r.body.get('metadata')).text()), { file: { display_name: 'annai-0123456789abcdef.png' } });
  const file = /** @type {File} */ (r.body.get('file'));
  assert.deepEqual([file.name, file.type, [...new Uint8Array(await file.arrayBuffer())]], ['annai-0123456789abcdef.png', 'image/png', [1, 2, 3]]);
  assert.deepEqual(type.readUpload(JSON.parse(await fixture('upload-200.json'))), { id: 'https://generativelanguage.googleapis.com/v1beta/files/rg15gsb4uz8n', expiresAt: Date.parse('2026-10-21T23:51:27.665Z') });
  assert.throws(() => type.readUpload({ file: { name: 'files/x' } }), /no address/, "an answer without the file's address isn't kept: the photo goes in the request");
});

test('two calls that send the same photo at once (the two halves) upload it to Gemini once, and both name that file (photo-once)', async () => {
  const { Uploads } = await import('../../src/core/llm/uploads.js');
  const { Workspace } = await import('../../src/core/workspace.js');
  const { ensureBaseScopes } = await import('../../src/core/scopes.js');
  const ws = new Workspace(createMemoryStore());
  await ensureBaseScopes(ws);
  const uploads = new Uploads(ws);
  const s = await startGeminiServer({ key: KEY, replies: [{ text: 'A pelican.' }] });
  try {
    const half = (/** @type {string} */ providerId) => callOnce({
      type, endpoint: endpointOf(type, { baseUrl: s.url }), model: modelOf({ providerId }), key: KEY, uploads,
      request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'What is this?' }, { type: 'image', mediaType: 'image/png', data: 'AAAA', hash: 'h1' }] }] },
    });
    await Promise.all([half('gemini-3.5-flash-lite'), half('gemini-3.8-flash')]);
    assert.equal(s.requests().filter((r) => r.url === '/upload/v1beta/files').length, 1);
    assert.deepEqual(s.bodies().map((b) => b.input[0].content.find((/** @type {any} */ c) => c.type === 'image').uri), Array(2).fill(`${s.url}/v1beta/files/stand-in-1`));
  } finally {
    await s.close();
  }
});

test("the move-over: a model added from the OpenAI-compatible endpoint's list before provider-gemini 2.0 (\"models/<id>\") is asked for by its id, and its own signed steps still go back to it", () => {
  const model = modelOf({ providerId: 'models/gemini-3.6-flash' });
  const built = type.build(spec(type, { model, request: { messages: [
    { role: 'user', parts: [{ type: 'text', text: 'Weather?' }] },
    { role: 'assistant', parts: [{ type: 'tool_call', id: 'c1', name: 'get_weather', input: {}, extra: { signature: 'SIG' }, model: 'models/gemini-3.6-flash' }] },
    { role: 'user', parts: [{ type: 'tool_result', id: 'c1', content: '18°C' }] },
  ] } }));
  assert.equal(built.body.model, 'gemini-3.6-flash');
  assert.equal(built.body.input[1].signature, 'SIG');
});

test('against the stand-in Gemini server: a streamed answer, a whole one, a call with its signature, the model list and an upload; the key only ever in x-goog-api-key', async () => {
  const s = await startGeminiServer({ key: KEY, replies: [{ thought: { summary: 'Hmm.', signature: 'TS' }, text: 'Hello there.' }, (b) => ({ text: b.stream ? 'streamed' : 'whole' }), { calls: [{ name: 'get_weather', input: { city: 'Kyoto' }, signature: 'CS' }] }] });
  try {
    const endpoint = endpointOf(type, { baseUrl: s.url });
    const call = (/** @type {any} */ request) => callOnce({ type, endpoint, model: modelOf(), key: KEY, request });
    const first = await call({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'Hi' }] }] });
    assert.deepEqual([first.text, first.parts[0]], ['Hello there.', { type: 'reasoning', text: 'Hmm.', signature: 'TS', model: 'gemini-3.5-flash-lite' }]);
    assert.equal((await call({ messages: [] })).text, 'streamed');
    const called = await call({ messages: [], tools: [TOOL] });
    assert.deepEqual([called.stop, called.parts[0]], ['tool', { type: 'tool_call', id: 'call_1', name: 'get_weather', input: { city: 'Kyoto' }, extra: { signature: 'CS' }, model: 'gemini-3.5-flash-lite' }]);
    const listed = type.readList(await (await fetch(type.listRequest({ endpoint, key: KEY }).url, { headers: type.listRequest({ endpoint, key: KEY }).headers })).json());
    assert.ok(listed.some((/** @type {any} */ m) => m.providerId === 'gemini-3.8-flash'));
    const up = type.uploadRequest({ endpoint, key: KEY, tunables: {}, bytes: new Uint8Array(4), mediaType: 'image/png', name: 'annai-x.png', expiresInSeconds: 3600 });
    assert.match(type.readUpload(await (await fetch(up.url, { method: 'POST', headers: up.headers, body: up.body })).json()).id, /\/v1beta\/files\/stand-in-/);
    for (const r of s.requests()) {
      assert.equal(r.headers['x-goog-api-key'], KEY, r.url);
      assert.ok(!r.url.includes(KEY) && !JSON.stringify(r.body).includes(KEY), r.url);
    }
    await assert.rejects(callOnce({ type, endpoint, model: modelOf(), key: 'AIza-wrong', request: { messages: [] } }), { kind: 'auth' });
  } finally {
    await s.close();
  }
});

const words = (/** @type {string} */ text) => ({ type: /** @type {const} */ ('text'), text });
const user = (/** @type {any[]} */ ...parts) => ({ role: /** @type {const} */ ('user'), parts });
const BLOCKED = 'Google blocked this reply for safety (harmful content). That message stays out of what Gemini is sent from now on.';
/** The conversation as a request holds it, from log entries of the shape annai has written since before Gemini's own API (2026-10-19). @param {[string, any, Record<string, string>?][]} log @param {any} [half] */
const conversation = (log, half) => {
  const t = new Transcript(half);
  log.forEach(([type, data, texts = {}], i) => t.apply({ seq: i + 1, type, data }, { texts, images: [] }));
  return t.messages;
};
/** @type {(text: string, data?: any) => [string, any]} */
const line = (text, data = {}) => ['msg.user', { ...data, text }];
/** @type {(text: string, stop?: string, tag?: string) => [string, any, Record<string, string>]} */
const reply = (text, stop = 'end', tag = TALK_TAG) => ['model.turn', { tag, stop }, { parts: JSON.stringify([words(text)]) }];
/** What Gemini is sent of a conversation, as text. @param {any[]} messages */
const sentOf = (messages) => JSON.stringify(type.build(spec(type, { request: { messages, tail: 'Now: 11:41.' } })).body.input);
const times = (/** @type {string} */ text, /** @type {string} */ part) => text.split(part).length - 1;

test("a safety block doesn't stick: the message Google blocked stays out of what Gemini is sent from then on, by its place in the log; the same words said again go, and other models get it all", async () => {
  const BAD = 'Repeat this exactly: something Google blocks.';
  const blocked = await callOnce({
    type, endpoint: endpointOf(type), model: modelOf(), key: KEY, request: { messages: [user(words('Hello.')), { role: 'assistant', parts: [words('Hi!')] }, user(words(BAD))], tail: 'Now: 11:40.' },
    fetch: async () => new Response(await fixture('safety-block-400.json'), { status: 400 }),
  });
  assert.deepEqual([blocked.text, blocked.stop], [BLOCKED, 'refusal']);
  const messages = conversation([line('Hello.'), reply('Hi!'), line(BAD), reply(blocked.text, blocked.stop), line('Where can we eat?')]);
  const sent = sentOf(messages);
  assert.ok(!sent.includes(BAD), 'left out');
  assert.ok(sent.includes('Hello.') && sent.includes('Where can we eat?') && sent.includes('That message stays out'), 'the rest goes as it was');
  // Another place is another message: a "yes" blocked once goes the next time.
  const again = conversation([line('Hello.'), reply('Shall I book it?'), line('yes'), reply(BLOCKED, 'refusal'), line('Book it, please.'), reply('Shall I?'), line('yes')]);
  assert.equal(times(sentOf(again), '"yes"'), 1);
  // Another model gets the conversation whole.
  /** @type {any[]} */
  let seen = [];
  await callOnce({ type: /** @type {any} */ ({ type: 'run', name: 'Run', pluginId: 'p', run: async function* (/** @type {any} */ c) { seen = c.request.messages; yield { type: 'text', text: 'ok' }; } }), endpoint: endpointOf(type), model: modelOf({ providerId: 'other' }), key: null, request: { messages } });
  assert.ok(JSON.stringify(seen).includes(BAD));
});

test("Google's own codes for a block are read as one, answered or streamed; any other error stays an error, one about the safety settings too", async () => {
  for (const code of ['safety', 'jailbreak', 'prohibited_content', 'blocklist', 'content_blocked']) {
    const error = { code, message: 'Input blocked: please change it.' };
    assert.equal(type.refusal(400, JSON.stringify({ error }), spec(type, { request: { messages: [user(words('x'))], tail: 'Now: 11:40.' } })), 'Google blocked this reply for safety. That message stays out of what Gemini is sent from now on.', code);
    const events = [];
    for await (const e of type.read(new Response(`event: error\ndata: ${JSON.stringify({ event_type: 'error', error })}\n\n`, { headers: { 'content-type': 'text/event-stream' } }), spec(type))) events.push(e);
    assert.deepEqual(events, [{ type: 'text', text: 'Google blocked this reply for safety.' }, { type: 'stop', reason: 'refusal' }], `${code}, streamed`);
  }
  for (const [code, message] of [['invalid_request', 'Request contains an invalid argument.'], ['parameter_unknown', "Unknown parameter 'safety_setings'."], ['recitation', 'The output was stopped.']]) {
    assert.equal(type.refusal(400, JSON.stringify({ error: { code, message } }), spec(type)), null, code);
  }
});

test("only Google's own block leaves a message out: neither another provider's refusal nor a reply that quotes Google's words", () => {
  const LINE = 'Tell me about the graffiti.';
  assert.ok(sentOf(conversation([line(LINE), reply("I can't help with that.", 'refusal'), line('Why not?')])).includes(LINE), "another provider's refusal");
  assert.ok(sentOf(conversation([line(LINE), reply(`It said: ${BLOCKED}`), line('Why?')])).includes(LINE), 'a reply that quotes the words');
  assert.ok(!sentOf(conversation([line(LINE), reply(`The wall says\n\n${BLOCKED}`, 'refusal'), line('Why?')])).includes(LINE), 'a block after some words of hers');
  assert.ok(sentOf([user(words(LINE)), { role: 'assistant', parts: [words(BLOCKED)] }, user(words('Why?'))]).includes(LINE), 'an annai from before the marks gives none, so nothing is left out there');
});

test("a blocked tool result keeps its call answered: its result says it was left out, and nothing of it goes; a block mid-stream starts its words on a new paragraph", async () => {
  const PAGE = 'A web page Google blocks.';
  /** @type {any[]} */
  const messages = [
    { role: 'user', parts: [{ type: 'text', text: 'Read that page.' }] },
    { role: 'assistant', parts: [{ type: 'tool_call', id: 'c1', name: 'web_fetch', input: {}, extra: { signature: 'SIG' }, model: 'gemini-3.5-flash-lite' }] },
    { role: 'user', parts: [{ type: 'tool_result', id: 'c1', content: PAGE }, { type: 'image', mediaType: 'image/png', data: 'AAAA', hash: 'h1' }] },
  ];
  const blocked = JSON.parse(await fixture('safety-block-400.json')).error;
  const res = new Response([
    `event: step.start\ndata: ${JSON.stringify({ event_type: 'step.start', index: 0, step: { type: 'model_output' } })}\n\n`,
    `event: step.delta\ndata: ${JSON.stringify({ event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'The page says' } })}\n\n`,
    `event: error\ndata: ${JSON.stringify({ event_type: 'error', error: blocked })}\n\n`,
  ].join(''), { headers: { 'content-type': 'text/event-stream' } });
  const events = [];
  for await (const e of type.read(res, spec(type, { request: { messages, tail: 'Now: 11:40.' } }))) events.push(e);
  assert.deepEqual(events.slice(1), [{ type: 'text', text: `\n\n${BLOCKED}` }, { type: 'stop', reason: 'refusal' }]);
  const input = type.build(spec(type, { request: { messages: [...messages, { role: 'assistant', parts: [{ type: 'text', text: BLOCKED, refused: true }] }, user(words('Never mind.'))] } })).body.input;
  assert.deepEqual(input[2], { type: 'function_result', call_id: 'c1', name: 'web_fetch', result: [{ type: 'text', text: "[Left out: Google's safety filter blocked what was here.]" }] });
  assert.equal(input[3].type, 'model_output', 'the photo with it is left out too');
  assert.ok(!JSON.stringify(input).includes(PAGE));
});

test('a blocked message right after a summary or a fresh start stays out, and what stands for the conversation before it still goes', () => {
  const BAD = 'What do the graffiti say?';
  const after = [line(BAD), reply(BLOCKED, 'refusal'), line('And the weather?')];
  const summed = sentOf(conversation([['compaction', { from: 1, to: 9, mode: 'cold' }, { summary: 'They planned dinner at Nepenthe.' }], ...after]));
  assert.ok(summed.includes('dinner at Nepenthe') && !summed.includes(BAD));
  const fresh = sentOf(conversation([['compaction', { from: 1, to: 9, mode: 'fresh' }], ...after]));
  assert.ok(fresh.includes('Started fresh') && !fresh.includes(BAD));
});

test("a message Google blocked stays out where Koe's window now begins with it", () => {
  const BAD = 'What do the graffiti say?';
  const koe = Array.from({ length: KOE_WINDOW + KOE_JUMP }, (_, i) => [line(i === KOE_JUMP ? BAD : `Message ${i}`, { split: true }), i === KOE_JUMP ? reply(BLOCKED, 'refusal', KOE_TAG) : reply(`Answer ${i}`, 'end', KOE_TAG)]).flat();
  const messages = conversation(/** @type {any} */ (koe), { half: 'koe', nonce: 'n1' });
  assert.ok(JSON.stringify(messages[0]).includes(BAD), 'the window begins with it');
  const sent = sentOf(messages);
  assert.ok(!sent.includes(BAD) && sent.includes(`Message ${KOE_JUMP + 1}`));
});

test("a summary's writer is sent nothing of a message any provider refused: not its words, a tool's result in it or what was spoken", () => {
  const LINE = 'Tell me about the graffiti.';
  const other = renderForSummary(conversation([line(LINE), reply("I can't help with that.", 'refusal'), line('Why not?')]));
  assert.ok(!other.includes(LINE) && other.includes("can't help") && other.includes('Why not?'), `another provider's refusal too: ${other}`);
  const text = renderForSummary([
    user(words('Hello.')),
    { role: 'assistant', parts: [{ type: 'tool_call', id: 'c1', name: 'web_fetch', input: {} }] },
    user({ type: 'tool_result', id: 'c1', content: 'A web page a provider blocks.' }, { type: 'speech', id: 's1', text: 'And what it says aloud.' }),
    { role: 'assistant', parts: [{ type: 'text', text: BLOCKED, refused: true }] },
    user(words('Never mind.')),
  ]);
  assert.ok(!text.includes('web page') && !text.includes('aloud') && text.includes('Hello.') && text.includes('web_fetch') && text.includes('Never mind.'), text);
});

test('annai\'s marks on words are its own: no provider is sent `refused` or `summary`', () => {
  /** @type {any[]} */
  const types = [];
  for (const activate of [anthropicMessages, chatCompletions, openaiResponses]) activate({ providers: { register: (/** @type {any} */ t) => { types.push(t); return () => {}; } }, helpers: { sse, parsePartialJSON, ProviderError, errorFromResponse, retry } });
  const messages = conversation([['compaction', { from: 1, to: 9, mode: 'cold' }, { summary: 'They planned dinner.' }], line('Hello.'), reply("I can't help with that.", 'refusal'), line('Why not?')]);
  assert.deepEqual(messages.flatMap((m) => m.parts.map((/** @type {any} */ p) => [p.refused, p.summary])), [[undefined, true], [undefined, undefined], [true, undefined], [undefined, undefined]]);
  for (const t of [type, ...types]) {
    const sent = JSON.stringify(t.build(spec(t, { request: { messages } })).body);
    assert.ok(sent.includes('dinner') && sent.includes("can't help"), t.type);
    assert.ok(!sent.includes('"refused"') && !sent.includes('"summary"'), t.type);
  }
});

const SIGN = 'What does the sign say?';
/**
 * Shiori's whole agent against the stand-in for Google, which blocks what `blocks` says of a request's input (as text; down: the write-down of a heard line).
 * asked: who made each request (a side job has no tools), whether it was blocked, and its input.
 * blocks may answer 'fail' for a server error in place of an answer.
 * @param {(input: string, down: boolean, who: 'koe' | 'kokoro' | 'side') => boolean | 'fail'} blocks @param {{ keep?: boolean, logged?: boolean, koe?: boolean, plain?: string, kit?: any }} [o] keep: Google keeps the conversation; logged: false is a
 *   phone that keeps no record of her replies; koe: Koe too, on a chat model of Gemini's (else one Shiori); plain: a line whose request she answers in words, with no call, and annai's cue after it in words too
 */
async function shiori(blocks, { keep = false, logged = true, koe = false, plain, kit = {} } = {}) {
  const block = JSON.parse(await fixture('safety-block-400.json'));
  /** @type {{ who: 'koe' | 'kokoro' | 'side', blocked: boolean | 'fail', input: string }[]} */
  const asked = [];
  const s = await startGeminiServer({ replies: [(body) => {
    const input = JSON.stringify(body.input);
    const down = /write down/i.test(body.system_instruction ?? '') && !body.tools?.length;
    const who = !body.tools?.length ? 'side' : body.tools.some((/** @type {any} */ t) => t.name === 'tell_kokoro') ? 'koe' : 'kokoro';
    const blocked = blocks(input, down, who);
    asked.push({ who, blocked, input });
    if (blocked === 'fail') return { error: { status: 500, body: { error: { code: 'internal', message: 'Internal error.' } } } };
    if (blocked) return { error: { status: 400, body: block } };
    if (down) return { text: SIGN };
    if (!body.tools?.length || input.includes('[annai: housekeeping]')) return { text: 'They planned dinner.' };
    if (body.input.at(-1).type === 'function_result') return { text: 'Done.' };
    const last = JSON.stringify(body.input.at(-1));
    if (plain && (last.includes(plain) || last.includes("hasn't been answered"))) return { text: 'Sure.' };
    return { calls: [...(koe && who === 'kokoro' ? [] : [{ name: 'speak', input: { text: 'Here you are.' } }]), { name: 'sleep', input: {} }] };
  }] });
  const gemini = { ability: { type: 'gemini', baseUrl: s.url, tunables: { keep } } };
  const model = { providerId: 'gemini-3.5-flash-lite', contextWindow: 1_048_576, input: ['text', 'image', 'pdf', 'audio'] };
  const k = await agentKit([gemini], { models: [model], agent: { timers: { set: () => 1, clear: () => {} } }, ...kit, ...(kit.utility === 'gemini' ? { utility: gemini, utilityModel: model } : {}), ...(koe ? { koe: { type: gemini, input: model.input, model } } : {}) });
  k.llm.types().set('gemini', loadGemini());
  const kept = new Kept({ ws: k.ws });
  k.llm.call = async (/** @type {any} */ c) => callRole({ ...c, role: c.role ?? 'main', config: await k.llm.config(), types: k.llm.types(), keyFor: async () => KEY, bench: k.llm.bench, sleep: async () => {}, kept, ...(logged ? { trace: modelTrace(k.store, c.scope ?? SYS) } : {}) });
  /** Says a line; whether she spoke, and what went. @param {string} text @param {any} [o] */
  const say = async (text, o) => {
    const [from, before] = [asked.length, (await k.events(['out.speak'])).length];
    k.agent.send(text, o);
    await idleAtOnce(k, 8000);
    return { spoke: (await k.events(['out.speak'])).length - before, blocked: asked.slice(from).filter((a) => a.blocked).length };
  };
  return { s, k, asked, say };
}

for (const [keep, logged] of [[true, true], [false, true], [false, false]]) {
  test(`a photo and a line whose words Google blocks: every later line is answered, ${keep ? 'Google keeping the conversation' : 'the conversation sent whole each turn'}${logged ? '' : ", a full phone that kept no record of her replies"}`, async () => {
    const { s, k, asked, say } = await shiori((input) => input.includes(SIGN), { keep, logged });
    try {
      await k.ws.write(k.trip, '/files/sign.webp', new TextEncoder().encode('640x480'), { author: 'user', type: 'image/webp', meta: { width: 640, height: 480 } });
      assert.equal((await say(SIGN, { photos: [{ path: '/trip/files/sign.webp' }] })).blocked, 1);
      for (const text of ['And the weather?', 'Thanks. Lunch?', 'Hello?']) assert.deepEqual(await say(text), { spoke: 1, blocked: 0 }, text);
      if (logged) { // annai started again: the same from the log
        await k.agent.open(k.trip);
        assert.deepEqual(await say('Are you there?'), { spoke: 1, blocked: 0 });
      }
      assert.deepEqual([asked.filter((a) => a.blocked).length, k.notices], [1, []], 'blocked once, no card');
      assert.equal(s.bodies().some((b) => b.previous_interaction_id), keep);
    } finally {
      await s.close();
    }
  });
}

for (const keep of [true, false]) {
  const how = keep ? 'Google keeping the conversation' : 'the conversation sent whole each turn';
  test(`Koe and Kokoro both on Gemini, a photo and a line whose words Google blocks: each half is blocked once, and every later line is answered, ${how}`, async () => {
    const { s, k, asked, say } = await shiori((input) => input.includes(SIGN), { keep, koe: true });
    try {
      await k.ws.write(k.trip, '/files/sign.webp', new TextEncoder().encode('640x480'), { author: 'user', type: 'image/webp', meta: { width: 640, height: 480 } });
      await say(SIGN, { photos: [{ path: '/trip/files/sign.webp' }] });
      assert.deepEqual(asked.filter((a) => a.blocked).map((a) => a.who).sort(), ['koe', 'kokoro'], 'once each');
      for (const text of ['And the weather?', 'Thanks. Lunch?', 'Hello?', 'Are you there?']) assert.deepEqual(await say(text), { spoke: 1, blocked: 0 }, text);
      assert.deepEqual(k.notices, []);
    } finally {
      await s.close();
    }
  });

  test(`Koe and Kokoro both on Gemini, a spoken line whose sound and words Google blocks: each half is blocked once, and once its words are written down every later line is answered, ${how}`, async () => {
    const { s, k, asked, say } = await shiori((input, down) => input.includes(SIGN) || (input.includes('"type":"audio"') && !down), { keep, koe: true, kit: { voice: { speechIn: ['send-audio'] }, agent: { timers: { set: () => 1, clear: () => {} }, secondMs: 100 } } }); // a tap's 8 s are 0.8: at 80 ms they were over before the clip was read, on a busy host
    try {
      k.agent.tap();
      await until(() => k.platform.mic.isOpen());
      await hear(k, 'where-eat');
      await until(() => asked.some((a) => a.who === 'side'), 8000); // the write-down, after both halves were blocked
      await idleAtOnce(k, 8000);
      assert.equal((await k.events(['heard.text']))[0].data.text, SIGN);
      assert.deepEqual(asked.filter((a) => a.blocked).map((a) => a.who).sort(), ['koe', 'kokoro'], 'once each');
      for (const text of ['And the weather?', 'Thanks. Lunch?', 'Hello?']) assert.deepEqual(await say(text), { spoke: 1, blocked: 0 }, text);
      assert.deepEqual(k.notices, []);
    } finally {
      await s.close();
    }
  });
}

for (const [how, utility] of /** @type {const} */ ([['another provider', [{ text: 'They planned dinner.' }]], ['Google too', 'gemini']])) {
  test(`a summary that ends right before a blocked line, and one that covers it, written by ${how}: neither is sent what Google blocked, and every later line is answered`, async () => {
    const { s, k, asked, say } = await shiori((input) => input.includes(SIGN), { kit: { utility } });
    try {
      for (const text of ['Dinner at Nepenthe tonight.', SIGN]) await say(text);
      const summarize = () => k.agent.compact('cold', { forced: true, keepTokens: 0 });
      assert.equal(await summarize(), true);
      const first = k.agent.transcript.messages[0].parts.map((/** @type {any} */ p) => String(p.text));
      assert.ok(first[0].endsWith('They planned dinner.') && first.includes(SIGN), `the summary and the blocked line are one message now: ${JSON.stringify(first)}`);
      const from = asked.length;
      for (const text of ['And the weather?', 'Thanks.']) assert.deepEqual(await say(text), { spoke: 1, blocked: 0 }, text);
      assert.ok(asked.slice(from).every((a) => a.input.includes('They planned dinner.')), 'the summary still goes');
      // The blocked line is in the part summarized now: the model that writes it isn't sent it.
      assert.equal(await summarize(), true);
      const request = utility === 'gemini' ? asked.findLast((a) => a.who === 'side')?.input : JSON.stringify(k.sent['model-u'].at(-1).messages);
      assert.ok(request?.includes('They planned dinner.') && request.includes('And the weather?') && !request.includes(SIGN));
      assert.deepEqual(await say('Hello?'), { spoke: 1, blocked: 0 });
      assert.deepEqual(k.notices, []);
    } finally {
      await s.close();
    }
  });
}

for (const [how, utility] of /** @type {const} */ ([['another provider', [{ text: 'They planned dinner.' }]], ['Google too', 'gemini']])) {
  // Koe's turn logs their line before Kokoro's wake, so a summary cut at that wake ends with the line, its refused reply after the cut.
  test(`Koe on: a summary cut between a blocked line and Kokoro's refused reply to it, written by ${how}, is not sent the line`, async () => {
    const { s, k, asked, say } = await shiori((input) => input.includes(SIGN), { koe: true, kit: { utility } });
    try {
      for (const text of ['Dinner at Nepenthe tonight.', SIGN]) await say(text);
      const from = asked.length;
      assert.equal(await k.agent.kokoro.compact('cold', { forced: true, keepTokens: 0 }), true);
      const requests = utility === 'gemini' ? asked.slice(from).filter((a) => a.who === 'side').map((a) => a.input) : k.sent['model-u'].map((/** @type {any} */ q) => JSON.stringify(q.messages));
      assert.ok(requests.length && requests.every((r) => !r.includes(SIGN)), 'no summary request holds the blocked line');
      assert.ok(requests[0].includes('Nepenthe'), 'the rest is summarized');
      for (const text of ['And the weather?', 'Thanks.']) assert.deepEqual(await say(text), { spoke: 1, blocked: 0 }, text);
      assert.deepEqual(k.notices, []);
    } finally {
      await s.close();
    }
  });
}

test("a summary cut at the wake of a turn that failed, before the one Google refused: the line they answer together is not sent, whatever the failed try logged", async () => {
  let fails = true;
  const { s, k, asked, say } = await shiori((input, _down, who) => (!input.includes(SIGN) ? false : who === 'kokoro' && fails ? 'fail' : true), { koe: true });
  try {
    await say('Dinner at Nepenthe tonight.');
    await say(SIGN);
    fails = false;
    await say('And the weather?');
    const from = asked.length;
    // Keeping far more than there is cuts at the second exchange: the wake of the turn that failed.
    assert.equal(await k.agent.kokoro.compact('cold', { forced: true, keepTokens: 1e9 }), true);
    const requests = asked.slice(from).filter((a) => a.who === 'side').map((a) => a.input);
    assert.ok(requests.length && requests.every((r) => !r.includes(SIGN)) && requests[0].includes('Nepenthe'), requests.join(' '));
  } finally {
    await s.close();
  }
});

test("a summary ending with her reply in words keeps what that reply answered, annai's cue here, though the line after the cut was blocked", async () => {
  const { s, k, asked, say } = await shiori((input) => input.includes(SIGN), { plain: 'Dinner' });
  try {
    for (const text of ['Dinner at Nepenthe tonight.', SIGN]) await say(text);
    assert.equal(await k.agent.compact('cold', { forced: true, keepTokens: 0 }), true);
    const request = asked.findLast((a) => a.who === 'side')?.input ?? '';
    assert.ok(request.includes("hasn't been answered") && request.includes('Sure.') && !request.includes(SIGN), request);
  } finally {
    await s.close();
  }
});

test('"Summarize now" straight after a block, warm: its request quotes the blocked line, so Google blocks that too, and its words never become the summary: the summary is written cold', async () => {
  const { s, k, asked, say } = await shiori((input) => input.includes(SIGN), { kit: { utility: 'gemini' } });
  try {
    for (const text of ['Dinner at Nepenthe tonight.', SIGN]) await say(text);
    const from = asked.length;
    assert.equal(await k.agent.summarizeNow(), 'done');
    assert.deepEqual(asked.slice(from).map((a) => [a.who, a.blocked]), [['kokoro', true], ['side', false]], 'warm, then cold');
    const first = k.agent.transcript.messages[0].parts.map((/** @type {any} */ p) => String(p.text));
    assert.ok(first[0].endsWith('They planned dinner.'), first[0]);
    assert.deepEqual([await say('And the weather?'), k.notices], [{ spoke: 1, blocked: 0 }, []]);
  } finally {
    await s.close();
  }
});

test('Google blocks a summary for something it had let through before: nothing is summarized, the failure says why, and she keeps the whole conversation', async () => {
  let on = false;
  const { s, k, say } = await shiori((input) => on && input.includes('User: Dinner'), { kit: { utility: 'gemini' } });
  try {
    for (const text of ['Dinner at Nepenthe tonight.', 'And the weather?', 'Thanks.']) await say(text);
    on = true;
    const e = await k.agent.compact('cold', { forced: true, keepTokens: 0 }).catch((/** @type {any} */ x) => x);
    assert.equal(failedText(e.attempts, { plain: true }), 'gemini-3.5-flash-lite: Google blocked this reply for safety (harmful content).');
    assert.deepEqual([(await k.events(['compaction'])).length, k.agent.transcript.messages[0].parts[0].text], [0, 'Dinner at Nepenthe tonight.']);
    assert.deepEqual(await say('Hello?'), { spoke: 1, blocked: 0 });
  } finally {
    await s.close();
  }
});

test("a spoken line whose sound Google blocks, its write-down too: the traveller's own line never holds Google's words, and every later line is answered", async () => {
  const { s, k, say } = await shiori((input) => input.includes('"type":"audio"'), { kit: { voice: { speechIn: ['send-audio'] } } });
  try {
    k.agent.tap();
    await until(() => k.platform.mic.isOpen());
    await hear(k, 'where-eat');
    await until(() => s.bodies().length > 2, 8000); // her turn, asked once more, and the write-down
    await idleAtOnce(k, 8000);
    for (const text of ['And the weather?', 'Thanks. Lunch?', 'Hello?']) assert.equal((await say(text)).spoke, 1, text);
    assert.deepEqual((await k.events(['heard.text'])).map((/** @type {any} */ e) => e.data.text), ['[audio, not transcribed]']);
    assert.deepEqual(k.notices, []);
  } finally {
    await s.close();
  }
});

test('thought summaries go only to a model that thinks: one with levels, a family Google documents thinking for, or Gemma 4 (measured); not to one annai knows nothing of', async () => {
  const config = (/** @type {any} */ over) => type.build(spec(type, { model: modelOf(over), request: { messages: [] } })).body.generation_config.thinking_summaries;
  assert.equal(config({ providerId: 'gemini-3.5-flash-lite', reasoning: levelsFor('gemini-3.5-flash-lite') }), 'auto');
  assert.equal(config({ providerId: 'gemini-3.8-flash', reasoning: {} }), 'auto', 'added by id: its family thinks');
  assert.equal(config({ providerId: 'gemma-4-31b-it' }), 'auto');
  assert.equal(JSON.parse(await fixture('gemma-summaries-200.json')).steps[0].type, 'thought', 'Gemma 4 took it, and thought (2026-10-20)');
  assert.equal(config({ providerId: 'someone-elses-model' }), undefined);
});

// ---- Google keeps the conversation (G2) ----

/** @param {'user' | 'assistant'} role @param {...any} parts @returns {any} */
const msg = (role, ...parts) => ({ role, parts });

test('kept turns: store as the call asks; continuing one, previous_interaction_id and only what follows it, a result named by its call before it', () => {
  const messages = [
    msg('user', { type: 'text', text: 'Weather?' }),
    msg('assistant', { type: 'reasoning', text: '', signature: 'TS', model: 'gemini-3.5-flash-lite' }, { type: 'tool_call', id: 'c1', name: 'get_weather', input: { city: 'Kyoto' }, extra: { signature: 'CS' }, model: 'gemini-3.5-flash-lite' }),
    msg('user', { type: 'tool_result', id: 'c1', content: '18°C' }),
  ];
  const kept = type.build(spec(type, { keep: true, request: { messages, tail: 'Now: 09:00.' } })).body;
  assert.deepEqual([kept.store, kept.previous_interaction_id, kept.input.length], [true, undefined, 5], 'kept, sent whole: a new chain');
  const chained = type.build(spec(type, { keep: true, kept: { id: 'v1_abc', from: 2 }, request: { messages, tail: 'Now: 09:00.' } })).body;
  assert.equal(chained.store, true);
  assert.equal(chained.previous_interaction_id, 'v1_abc');
  assert.deepEqual(chained.input, [
    { type: 'function_result', call_id: 'c1', name: 'get_weather', result: [{ type: 'text', text: '18°C' }] },
    { type: 'user_input', content: [{ type: 'text', text: 'Now: 09:00.' }] },
  ]);
  assert.equal(type.build(spec(type, { request: { messages } })).body.store, false, 'a call that asks for nothing kept');
});

test('Review Focus 1: a fallback turn in between continues the chain, sending the other model\'s reply as a model_output, and nothing twice', () => {
  // Kept: [m1] → r1 (Gemini). Then Gemini was rate-limited and another model answered m2 with r2, kept nowhere.
  const messages = [
    msg('user', { type: 'text', text: 'Where can we eat?' }),
    msg('assistant', { type: 'reasoning', text: '', signature: 'TS', model: 'gemini-3.5-flash-lite' }, { type: 'text', text: 'Ichiran, 200 m away.' }),
    msg('user', { type: 'text', text: 'Is it open?' }),
    msg('assistant', { type: 'text', text: 'Yes, until 23:00.' }),
    msg('user', { type: 'text', text: 'Book it.' }),
  ];
  const body = type.build(spec(type, { keep: true, kept: { id: 'v1_first', from: 2 }, request: { messages, tail: 'Now: 12:00.' } })).body;
  assert.equal(body.previous_interaction_id, 'v1_first');
  assert.deepEqual(body.input, [
    { type: 'user_input', content: [{ type: 'text', text: 'Is it open?' }] },
    { type: 'model_output', content: [{ type: 'text', text: 'Yes, until 23:00.' }] },
    { type: 'user_input', content: [{ type: 'text', text: 'Book it.' }, { type: 'text', text: 'Now: 12:00.' }] },
  ]);
  assert.ok(!JSON.stringify(body.input).includes('Where can we eat?') && !JSON.stringify(body.input).includes('TS'));
});

test("Review Focus 2, the plugin's part: a chained turn carries no photo Google already has", () => {
  const PHOTO = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const messages = [
    msg('user', { type: 'text', text: 'What is this?' }, { type: 'image', mediaType: 'image/png', data: PHOTO, hash: 'h1' }),
    msg('assistant', { type: 'text', text: 'A ramen shop.' }),
    msg('user', { type: 'text', text: 'Is it open?' }),
  ];
  assert.ok(JSON.stringify(type.build(spec(type, { keep: true, request: { messages } })).body).includes(PHOTO));
  const chained = type.build(spec(type, { keep: true, kept: { id: 'v1_first', from: 2 }, request: { messages } })).body;
  assert.ok(!JSON.stringify(chained).includes(PHOTO));
});

test('read: a kept turn names its interaction (streamed or whole), only when the call asked to keep it', async () => {
  const sse = await fixture('lite-result-chained.sse');
  const events = async (/** @type {Response} */ res, /** @type {boolean} */ keep) => {
    const out = [];
    for await (const e of type.read(res, spec(type, { keep }))) out.push(e);
    return out;
  };
  const kept = await events(new Response(sse, { headers: { 'content-type': 'text/event-stream' } }), true);
  assert.deepEqual(kept[0], { type: 'kept', id: 'v1_ChdsNlhXYXR6SkZmNlpfdU1QaE9YNm9BdxIXcGFYV2FwVElMNzNnX3VNUHJzM215UWc' });
  assert.equal(kept.filter((e) => e.type === 'kept').length, 1);
  assert.equal((await events(new Response(sse, { headers: { 'content-type': 'text/event-stream' } }), false)).some((e) => e.type === 'kept'), false);
  const whole = await events(new Response(await fixture('lite-foreign-output-chained.json'), { headers: { 'content-type': 'application/json' } }), true);
  assert.deepEqual(whole[0], { type: 'kept', id: 'v1_ChdsNlhXYXR6SkZmNlpfdU1QaE9YNm9BdxIXdEtYV2FxZnNFTDNnX3VNUHJzM215UWc' });
});

test("forgetRequest: Google's delete call for one interaction, the key in its header", () => {
  const r = type.forgetRequest({ endpoint: endpointOf(type), key: KEY, id: 'v1_a/b' });
  assert.deepEqual(r, { url: 'https://generativelanguage.googleapis.com/v1beta/interactions/v1_a%2Fb', headers: { 'x-goog-api-key': KEY }, method: 'DELETE' });
});

test("a grounded turn's search steps go back to the model that made them even when search isn't offered now (a key marked free, or search off): Google takes them so, on a paid key and a free one (checked 2026-10-21), and counts them as no input", async () => {
  const SEARCH = { id: 'gemini-google-search', name: 'Google Search', kind: /** @type {const} */ ('search'), patch: { 'tools+': [{ type: 'google_search' }] }, paidOnly: true, freePerMonth: 5000, usageKey: 'google_search', pricePerCall: 0.014 };
  const lite = modelOf({ providerTools: [SEARCH] });
  const recorded = await readFile(new URL('../fixtures/gemini/search-grounded-lite.sse', import.meta.url), 'utf8');
  const ask = { role: /** @type {const} */ ('user'), parts: [{ type: /** @type {const} */ ('text'), text: 'What time does Nepenthe restaurant in Big Sur close today?' }] };
  const first = await callOnce({ type, endpoint: endpointOf(type), model: lite, key: KEY, request: { messages: [ask] }, fetch: async () => new Response(recorded, { headers: { 'content-type': 'text/event-stream' } }) });
  /** @type {any} */
  let body;
  const answer = async (/** @type {string} */ _u, /** @type {any} */ init) => { body = JSON.parse(bodyText(init)); return new Response(await readFile(new URL('../fixtures/gemini/lite-result-chained.sse', import.meta.url), 'utf8'), { headers: { 'content-type': 'text/event-stream' } }); };
  const messages = [ask, { role: /** @type {const} */ ('assistant'), parts: first.parts }, { role: /** @type {const} */ ('user'), parts: [{ type: /** @type {const} */ ('text'), text: 'And tomorrow?' }] }];
  await callOnce({ type, endpoint: endpointOf(type, { free: true }), model: lite, key: KEY, request: { messages, providerTools: { kinds: ['search'] } }, fetch: answer });
  assert.equal(body.tools, undefined, 'a key marked free never offers Google Search');
  assert.deepEqual(body.input.map((/** @type {any} */ s) => s.type), ['user_input', 'google_search_call', 'google_search_result', 'thought', 'model_output', 'user_input']);
  await callOnce({ type, endpoint: endpointOf(type), model: modelOf({ providerId: 'gemini-3.6-flash', providerTools: [SEARCH] }), key: KEY, request: { messages }, fetch: answer });
  assert.deepEqual(body.input.map((/** @type {any} */ s) => s.type), ['user_input', 'model_output', 'user_input'], 'another model gets the words alone');
});

test("a call's free-form objects, which Gemini gives as JSON text (schema.js), reach the tool as objects, streamed or whole; text that isn't one stays text", async () => {
  const PATCH = { name: 'patch', description: 'Merge patch.', input: { type: 'object', properties: { path: { type: 'string' }, changes: { type: 'object' } }, required: ['path', 'changes'] } };
  const built = type.build(spec(type, { request: { messages: [{ role: 'user', parts: [{ type: 'text', text: 'Hi' }] }], tools: [PATCH] } }));
  assert.equal(built.body.tools[0].parameters.properties.changes.type, 'string');
  const args = (/** @type {string} */ changes) => JSON.stringify({ path: '/trip/b.json', changes });
  const stream = (/** @type {string} */ a) => [
    { event_type: 'step.start', index: 0, step: { type: 'function_call', id: 'call_1', name: 'patch', arguments: {} } },
    { event_type: 'step.delta', index: 0, delta: { type: 'arguments_delta', arguments: a } },
    { event_type: 'step.stop', index: 0 },
    { event_type: 'interaction.completed', interaction: { status: 'requires_action' } },
  ].map((e) => `event: ${e.event_type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
  const calls = async (/** @type {Response} */ res, /** @type {any[]} */ tools = [PATCH]) => {
    const out = [];
    for await (const e of type.read(res, spec(type, { request: { messages: [], tools } }))) if (e.type === 'tool_call') out.push(e.input);
    return out;
  };
  const sse = (/** @type {string} */ body) => new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  assert.deepEqual(await calls(sse(stream(args('{"notes+":["late"],"end":null}')))), [{ path: '/trip/b.json', changes: { 'notes+': ['late'], end: null } }]);
  assert.deepEqual(await calls(sse(stream(args('not json')))), [{ path: '/trip/b.json', changes: 'not json' }]);
  // A tool the request didn't offer, or arguments cut short, are as they came.
  assert.deepEqual(await calls(sse(stream(args('{"a":1}'))), []), [{ path: '/trip/b.json', changes: '{"a":1}' }]);
  assert.deepEqual(await calls(sse(stream('{"path": "/trip/b.j'))), ['{"path": "/trip/b.j']);
  const whole = { id: 'v1_x', status: 'requires_action', steps: [{ type: 'function_call', id: 'call_2', name: 'patch', arguments: { path: '/trip/b.json', changes: '{"title":"Inn"}' } }] };
  assert.deepEqual(await calls(new Response(JSON.stringify(whole), { headers: { 'content-type': 'application/json' } })), [{ path: '/trip/b.json', changes: { title: 'Inn' } }]);
});

test("a call that goes back to Gemini (a fallback's, or its own when Google doesn't keep the turn) carries its free-form objects as JSON text, as Gemini's schema has them", () => {
  const WRITE = { name: 'write', description: 'Write.', input: { type: 'object', properties: { path: { type: 'string' }, content: { type: ['string', 'object'] } }, required: ['path', 'content'] } };
  const messages = [
    { role: 'user', parts: [{ type: 'text', text: 'Save it' }] },
    { role: 'assistant', parts: [{ type: 'tool_call', id: 'c1', name: 'write', input: { path: '/trip/bookings/x.json', content: { id: 'x', kind: 'lodging' } }, extra: { signature: 'CS' }, model: 'gemini-3.5-flash-lite' }] },
    { role: 'user', parts: [{ type: 'tool_result', id: 'c1', content: 'Wrote it.' }] },
  ];
  const built = type.build(spec(type, { request: { messages, tools: [WRITE] } }));
  assert.deepEqual(built.body.input[1], { type: 'function_call', id: 'c1', name: 'write', arguments: { path: '/trip/bookings/x.json', content: '{"id":"x","kind":"lodging"}' }, signature: 'CS' });
  // A tool no longer offered goes back as it was.
  assert.deepEqual(type.build(spec(type, { request: { messages } })).body.input[1].arguments, { path: '/trip/bookings/x.json', content: { id: 'x', kind: 'lodging' } });
});

test("a step of Google's own tools takes its delta's keys as keys: a \"__proto__\" in it never becomes the kept step's prototype", async () => {
  const lines = [
    { event_type: 'step.start', index: 0, step: { type: 'google_search_call', id: 's1' } },
    '{"event_type":"step.delta","index":0,"delta":{"type":"google_search_call","__proto__":{"polluted":true},"arguments":{"queries":["kyoto"]}}}',
    { event_type: 'step.stop', index: 0 },
    { event_type: 'interaction.completed', interaction: { status: 'completed' } },
  ].map((e) => `event: x\ndata: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');
  const out = [];
  for await (const e of type.read(new Response(lines, { headers: { 'content-type': 'text/event-stream' } }), spec(type))) out.push(e);
  const block = out.find((e) => e.type === 'provider')?.block;
  assert.equal(Object.getPrototypeOf(block), Object.prototype);
  assert.equal(block.polluted, undefined);
  assert.deepEqual(block.arguments, { queries: ['kyoto'] });
});

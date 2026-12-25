import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMemoryStore } from '../fakes/store-memory.js';
import { SYS } from '../../src/core/scopes.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { modelTrace } from '../../src/core/llm/trace.js';
import { toBase64, fromBase64 } from '../../src/core/bytes.js';
import { openLive } from '../../src/core/realtime/open.js';
import { Registry } from '../../src/core/registry.js';
import { activate, usageOf } from '../../plugins-official/openai-realtime/index.js';
import { g711, pcmToUlaw as muLaw, ulawToPcm as fromMuLaw } from '../../src/core/voice/g711.js';
import { startRealtimeServer } from '../fakes/realtime-server.js';

// OpenAI Realtime (K6), against the stand-in's openai flavour: no OpenAI key was at hand, so these hold the plugin
// to OpenAI's docs as the stand-in speaks them; test/live/openai-realtime.test.js holds it to the real API.

const KEY = 'sk-proj-openai-realtime-test-0123456789';

/** The type as the plugin registers it, and the notes it leaves. @param {any} [more] */
function openaiRealtime(more = {}) {
  /** @type {any} */
  let t = null;
  /** @type {any[]} */
  const notes = [];
  activate({
    providers: { register: (/** @type {any} */ x) => { t = { ...x, pluginId: 'openai-realtime' }; return () => {}; } },
    helpers: { ProviderError, base64: { encode: toBase64, decode: fromBase64 }, g711 },
    events: { append: async (/** @type {string} */ scope, /** @type {string} */ type, /** @type {any} */ data) => { notes.push([scope, type, data]); } },
    ...more,
  });
  return { type: t, notes };
}
const { type: TYPE, notes: NOTES } = openaiRealtime();

test("on an annai from before G.711 was its own (an official update fetched by an older shell), it doesn't start, saying to restart annai (fix pass)", () => {
  assert.throws(() => activate({ providers: { register: () => () => {} }, helpers: { ProviderError, base64: { encode: toBase64, decode: fromBase64 } }, events: { append: async () => {} } }),
    /needs a newer annai: restart annai to update it/);
});

/** @param {string} baseUrl @returns {any} */
const endpoint = (baseUrl) => ({ id: 'pv-o/realtime', provider: 'pv-o', ability: 'realtime', type: 'openai-realtime', name: 'OpenAI', baseUrl, headers: {}, tunables: TYPE.tunables, extraBody: {} });
/** @param {any} [over] @returns {any} */
const model = (over = {}) => ({ id: 'm-r', provider: 'pv-o', ability: 'realtime', name: 'GPT Realtime 2.1', providerId: 'gpt-realtime-2.1', input: ['text', 'image'], tools: true, contextWindow: 128000, maxOutput: 32000,
  prices: { input: 4, cacheRead: 0.4, audioIn: 32, image: 5, cacheReadImage: 0.5, output: 24, audioOut: 64 }, cacheTtls: [], reasoning: {}, tunables: {}, extraBody: {}, providerTools: [], logprobs: false, images: {}, ...over });
const TOOLS = [{ name: 'tell_kokoro', description: 'Ask Kokoro to check something.', input: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false } }];
const setup = (/** @type {any} */ over = {}) => ({ instructions: 'You are Koe.', context: '<today>Big Sur, 10:00</today>', tools: TOOLS, ...over });

/** @param {any} s the stand-in @param {any} [o] */
function open(s, o = {}) {
  const store = createMemoryStore();
  const type = o.type ?? TYPE;
  const session = openLive({ type, endpoint: endpoint(`${s.origin}/v1`), model: model(o.model), key: o.key ?? KEY, tunables: { ...type.tunables, ...o.tunables }, setup: setup(o.setup), trace: modelTrace(store, SYS) });
  /** @type {any[]} */
  const events = [];
  session.on((e) => events.push({ ...e, at: Date.now() }));
  return { store, session, events };
}
/** @param {() => boolean} pred */
async function until(pred, ms = 5000) {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** What the stand-in got, by type. @param {any} s */
const kinds = (s) => s.received().map((/** @type {any} */ m) => m.type);
/** 24 kHz 16-bit PCM, ms long, as bytes. @param {number} ms */
const voice = (ms) => new Uint8Array(Int16Array.from({ length: (ms * 24) | 0 }, (_, i) => Math.round(5000 * Math.sin(i / 7))).buffer);
const USAGE = { total_tokens: 1360, input_tokens: 1200, output_tokens: 160, input_token_details: { text_tokens: 700, audio_tokens: 400, image_tokens: 100, cached_tokens: 500,
  cached_tokens_details: { text_tokens: 300, audio_tokens: 150, image_tokens: 50 } }, output_token_details: { text_tokens: 40, audio_tokens: 120 } };

test('session.update: μ-law in, PCM 24 kHz out, no turn detection, transcription and far-field noise reduction, tools as functions; the key only as a subprotocol, never in the address or the trace', async () => {
  const s = await startRealtimeServer({ flavour: 'openai', key: KEY, models: ['gpt-realtime-2.1'], turns: [] });
  try {
    const { session, store } = open(s);
    await session.ready;
    const [c] = s.connections();
    assert.deepEqual([c.path, c.model, c.key, c.protocols], ['/v1/realtime', 'gpt-realtime-2.1', KEY, ['realtime', `openai-insecure-api-key.${KEY}`]]);
    assert.deepEqual([session.audioIn, session.audioOut], [{ format: 'pcmu', rate: 8000 }, { format: 'pcm16', rate: 24000 }]);
    assert.deepEqual(s.received()[0], {
      type: 'session.update',
      session: {
        type: 'realtime',
        instructions: 'You are Koe.\n\n<today>Big Sur, 10:00</today>',
        output_modalities: ['audio'],
        audio: {
          input: { format: { type: 'audio/pcmu' }, turn_detection: null, transcription: { model: 'gpt-transcribe' }, noise_reduction: { type: 'far_field' } },
          output: { format: { type: 'audio/pcm', rate: 24000 }, voice: 'marin' },
        },
        tools: [{ type: 'function', name: 'tell_kokoro', description: 'Ask Kokoro to check something.', parameters: TOOLS[0].input }],
        tool_choice: 'auto',
      },
    });
    session.close();
    await session.closed;
    assert.ok(!JSON.stringify(await store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, {}))).includes(KEY), 'no key in the trace');
    // PCM both ways, A-law, no transcription and no noise reduction: what the tunables say.
    const pcm = open(s, { tunables: { input: 'pcm16', output: 'pcma', transcription: '', noiseReduction: '', voice: 'cedar' }, setup: { tools: [] } });
    await pcm.session.ready;
    const second = s.received().at(-1).session;
    assert.deepEqual(second.audio, { input: { format: { type: 'audio/pcm', rate: 24000 }, turn_detection: null, transcription: null, noise_reduction: null }, output: { format: { type: 'audio/pcma' }, voice: 'cedar' } });
    assert.deepEqual([pcm.session.audioIn, pcm.session.audioOut], [{ format: 'pcm16', rate: 24000 }, { format: 'pcma', rate: 8000 }]);
    assert.deepEqual(second.tools, []);
    pcm.session.close();
  } finally {
    await s.stop();
  }
});

test("a spoken turn: G.711 μ-law appended, then commit and response.create at the cut; what was heard and said, Koe's voice as 16-bit PCM, a tool call once, its usage; the turn completes when its voice would have played", async () => {
  const audio = voice(400);
  const s = await startRealtimeServer({
    flavour: 'openai', key: KEY, pace: 0,
    turns: [{ heard: 'Is Nepenthe open now?', said: "I'm checking on that.", audio, tool: { name: 'tell_kokoro', args: { text: 'Is Nepenthe open now?' } }, usage: USAGE }],
  });
  try {
    const { session, events, store } = open(s);
    await session.ready;
    const speech = Int16Array.from({ length: 800 }, (_, i) => Math.round(8000 * Math.sin(i / 3)));
    session.activity('start');
    session.audio(new Uint8Array(speech.buffer));
    session.activity('end');
    await until(() => events.some((e) => e.type === 'turn'));
    assert.deepEqual(kinds(s), ['session.update', 'input_audio_buffer.clear', 'input_audio_buffer.append', 'input_audio_buffer.commit', 'response.create']);
    assert.deepEqual(fromBase64(s.received()[2].audio), muLaw(speech), '100 ms at 8 kHz, one byte a sample');
    assert.equal(events.filter((e) => e.type === 'heard').map((e) => e.text).join(''), 'Is Nepenthe open now?');
    assert.equal(events.filter((e) => e.type === 'said').map((e) => e.text).join(''), "I'm checking on that.");
    assert.deepEqual(new Uint8Array(events.filter((e) => e.type === 'audio').flatMap((e) => [...e.data])), audio);
    assert.deepEqual(events.filter((e) => e.type === 'tool').map(({ at, ...e }) => e), [{ type: 'tool', id: 'call_1', name: 'tell_kokoro', input: { text: 'Is Nepenthe open now?' } }], 'once, though OpenAI says it twice');
    assert.deepEqual(events.find((e) => e.type === 'usage').usage, { input: 400, cacheRead: 300, cacheReadAudio: 150, cacheReadImage: 50, audioIn: 250, image: 50, output: 40, audioOut: 120 });
    // OpenAI ends a response when it has made it, faster than it plays; the turn ends when playing it would.
    const first = events.find((e) => e.type === 'audio').at;
    const end = events.find((e) => e.type === 'turn');
    assert.equal(end.end, 'complete');
    assert.ok(end.at - first >= 350, `complete ${end.at - first} ms after the first audio of 400 ms`);
    const [req] = await store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['net.request'] }));
    assert.ok(Math.abs(req.data.cost - (400 * 4 + 300 * 0.4 + 150 * 0.4 + 50 * 0.5 + 250 * 32 + 50 * 5 + 40 * 24 + 120 * 64) / 1e6) < 1e-12);
    session.close();
  } finally {
    await s.stop();
  }
});

test('a tool answered silently starts no response; answered aloud, it starts one once the response in progress is done', async () => {
  const s = await startRealtimeServer({ flavour: 'openai', key: KEY, pace: 0.5, turns: [{ said: 'Checking.', audio: voice(400), tool: { name: 'tell_kokoro', args: { text: 'Open?' } } }, { said: 'It is open.', audio: voice(100) }] });
  try {
    const { session, events } = open(s);
    await session.ready;
    session.text('Is Nepenthe open?');
    await until(() => events.some((e) => e.type === 'tool'));
    // Answered while OpenAI still makes the response: the answer waits for it to end, then goes.
    session.answer('call_1', 'tell_kokoro', 'sent', { silent: true });
    await sleep(30);
    assert.equal(kinds(s).length, 3, 'held while OpenAI makes the response');
    await until(() => kinds(s).length === 4);
    await sleep(100);
    assert.deepEqual(kinds(s), ['session.update', 'conversation.item.create', 'response.create', 'conversation.item.create']);
    assert.deepEqual(s.received()[3].item, { type: 'function_call_output', call_id: 'call_1', output: 'sent' });
    session.answer('call_2', 'read', '{"open":true}');
    await until(() => kinds(s).length === 6);
    assert.deepEqual(kinds(s).slice(4), ['conversation.item.create', 'response.create']);
    await until(() => events.filter((e) => e.type === 'turn').length === 2);
    assert.deepEqual(events.filter((e) => e.type === 'turn').map((e) => e.end), ['complete', 'complete']);
    session.close();
  } finally {
    await s.stop();
  }
});

test('an immediate note: response.cancel, truncate at the played point, then the text and a response; the turn ends once, as interrupted', async () => {
  const s = await startRealtimeServer({ flavour: 'openai', key: KEY, pace: 0.5, turns: [{ said: 'Bixby Bridge was finished in 1932, and the story goes on.', audio: voice(3000), usage: USAGE }, { said: 'Sorry, 1932 is right.', audio: voice(1000), usage: USAGE }] });
  try {
    NOTES.length = 0;
    const { session, events } = open(s);
    await session.ready;
    session.text('Tell me about Bixby Bridge.');
    await until(() => events.some((e) => e.type === 'audio'));
    const first = events.find((e) => e.type === 'audio').at;
    await sleep(400);
    session.text('<from_kokoro>It was finished in 1932.</from_kokoro>', { interrupt: true });
    const cutAt = Date.now();
    await until(() => kinds(s).length === 7);
    assert.deepEqual(kinds(s).slice(3), ['response.cancel', 'conversation.item.truncate', 'conversation.item.create', 'response.create']);
    const truncate = s.received()[4];
    assert.equal(truncate.content_index, 0);
    assert.ok(truncate.audio_end_ms >= 300 && truncate.audio_end_ms <= cutAt - first + 50, `cut at ${truncate.audio_end_ms} ms`);
    assert.equal(s.received()[5].item.content[0].text, '<from_kokoro>It was finished in 1932.</from_kokoro>');
    await until(() => events.filter((e) => e.type === 'turn').length === 2);
    await sleep(100);
    assert.deepEqual(events.filter((e) => e.type === 'turn').map((e) => e.end), ['interrupted', 'complete'], 'the cut turn ends once');
    assert.equal(events.filter((e) => e.type === 'usage').length, 2, 'the cut response is paid for too');
    // Cut off by voice after OpenAI has made the whole answer: nothing to cancel, only what wasn't heard to truncate.
    session.text('And Nepenthe?');
    await until(() => events.filter((e) => e.type === 'usage').length === 3);
    session.activity('start');
    await until(() => kinds(s).length === 11);
    assert.deepEqual(kinds(s).slice(7), ['conversation.item.create', 'response.create', 'conversation.item.truncate', 'input_audio_buffer.clear']);
    assert.deepEqual(events.filter((e) => e.type === 'turn').map((e) => e.end), ['interrupted', 'complete', 'interrupted']);
    // A cut with nothing playing is nothing.
    await sleep(50);
    session.activity('start');
    await sleep(50);
    assert.equal(events.filter((e) => e.type === 'turn').length, 3);
    session.close();
    assert.deepEqual(NOTES.filter((n) => n[1] === 'live.error'), [], 'OpenAI refused nothing');
  } finally {
    await s.stop();
  }
});

test('a photo is an input_image item and starts no response; a typed turn while Koe answers waits for that answer', async () => {
  const s = await startRealtimeServer({ flavour: 'openai', key: KEY, pace: 0.3, turns: [{ said: 'A bridge.', audio: voice(600) }, { said: 'Yes.', audio: voice(100) }] });
  try {
    const { session, events } = open(s);
    await session.ready;
    session.image({ mediaType: 'image/jpeg', data: 'AAAA' });
    session.text('What is this?');
    await until(() => events.some((e) => e.type === 'audio'));
    session.text('Is it old?');
    await sleep(20);
    assert.deepEqual(kinds(s), ['session.update', 'conversation.item.create', 'conversation.item.create', 'response.create'], 'held until the answer is made');
    assert.deepEqual(s.received()[1].item, { type: 'message', role: 'user', content: [{ type: 'input_image', image_url: 'data:image/jpeg;base64,AAAA' }] });
    await until(() => kinds(s).length === 6);
    assert.deepEqual(kinds(s).slice(4), ['conversation.item.create', 'response.create']);
    await until(() => events.filter((e) => e.type === 'turn').length === 2);
    assert.deepEqual(events.filter((e) => e.type === 'turn').map((e) => e.end), ['complete', 'complete']);
    session.close();
  } finally {
    await s.stop();
  }
});

test("G.711 out, when the tunables ask: OpenAI's μ-law played as 16-bit PCM at 8 kHz", async () => {
  const pcm = Int16Array.from({ length: 1600 }, (_, i) => Math.round(9000 * Math.sin(i / 5)));
  const s = await startRealtimeServer({ flavour: 'openai', key: KEY, pace: 0, turns: [{ said: 'OK.', audio: muLaw(pcm) }] });
  try {
    const { session, events } = open(s, { tunables: { output: 'pcmu' } });
    await session.ready;
    assert.deepEqual(session.audioOut, { format: 'pcmu', rate: 8000 });
    assert.deepEqual(s.received()[0].session.audio.output.format, { type: 'audio/pcmu' });
    session.text('Say OK.');
    await until(() => events.some((e) => e.type === 'turn'));
    const got = new Uint8Array(events.filter((e) => e.type === 'audio').flatMap((e) => [...e.data]));
    assert.deepEqual(new Int16Array(got.buffer), fromMuLaw(muLaw(pcm)));
    session.close();
  } finally {
    await s.stop();
  }
});

test('refusals before the session is ready: a wrong key is auth with the key blanked, an unknown model not-found, a bad field bad-request; none counts against the plugin', async () => {
  const s = await startRealtimeServer({ flavour: 'openai', key: KEY, models: ['gpt-realtime-2.1'], turns: [] });
  try {
    const wrong = open(s, { key: `${KEY}-old` });
    await assert.rejects(wrong.session.ready, (e) => e instanceof ProviderError && e.kind === 'auth' && e.message.includes('«key»') && !e.message.includes(KEY));
    assert.equal((await wrong.session.closed).kind, 'auth');
    assert.ok(!JSON.stringify(await wrong.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, {}))).includes(KEY), 'the echoed key is blanked in the trace');
    const unknown = open(s, { model: { providerId: 'gpt-nope' } });
    await assert.rejects(unknown.session.ready, (e) => e instanceof ProviderError && e.kind === 'not-found');
    const bad = open(s, { tunables: { voice: 'nobody' } });
    await assert.rejects(bad.session.ready, (e) => e instanceof ProviderError && e.kind === 'bad-request' && /voice/.test(e.message));
    assert.equal(TYPE.classifyClose(3000, 'server_error'), 'server');
    assert.equal(TYPE.classifyClose(3000, 'invalid_request_error'), 'bad-request');
    assert.equal(TYPE.classifyClose(1000, ''), null);
  } finally {
    await s.stop();
  }
});

test('OpenAI caps a session at an hour and has no resume handle: after renewMinutes it asks for a fresh session (goaway)', async () => {
  const s = await startRealtimeServer({ flavour: 'openai', key: KEY, turns: [] });
  try {
    const { session, events } = open(s, { tunables: { renewMinutes: 0.002 } });
    await session.ready;
    await until(() => events.some((e) => e.type === 'goaway'));
    assert.equal(events.find((e) => e.type === 'goaway').ms, Math.round((60 - 0.002) * 60_000));
    assert.ok(!events.some((e) => e.type === 'resume'));
    session.close();
  } finally {
    await s.stop();
  }
});

test("its address is the ability's own, wss: for https, the model in the query; with no key, no key subprotocol; what it takes and gives", () => {
  assert.deepEqual(TYPE.open({ endpoint: endpoint('https://api.openai.com/v1'), key: 'sk-x', tunables: TYPE.tunables, model: model() }),
    { url: 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1', protocols: ['realtime', 'openai-insecure-api-key.sk-x'] });
  assert.deepEqual(TYPE.open({ endpoint: endpoint('http://127.0.0.1:9000/v1/'), key: null, tunables: TYPE.tunables, model: model({ providerId: 'my model' }) }),
    { url: 'ws://127.0.0.1:9000/v1/realtime?model=my%20model', protocols: ['realtime'] });
  assert.deepEqual(TYPE.audio, { in: [{ format: 'pcmu', rate: 8000 }, { format: 'pcma', rate: 8000 }, { format: 'pcm16', rate: 24000 }], out: [{ format: 'pcm16', rate: 24000 }, { format: 'pcmu', rate: 8000 }, { format: 'pcma', rate: 8000 }] });
  assert.deepEqual(TYPE.tunables, { input: 'pcmu', output: 'pcm16', voice: 'marin', transcription: 'gpt-transcribe', languageHints: true, noiseReduction: 'far_field', renewMinutes: 55 });
});

test('usage: text, audio and image apart, cached ones apart, the cached audio and images as cacheReadAudio and cacheReadImage; a report without details is all text', () => {
  assert.deepEqual(usageOf(USAGE), { input: 400, cacheRead: 300, cacheReadAudio: 150, cacheReadImage: 50, audioIn: 250, image: 50, output: 40, audioOut: 120 });
  assert.deepEqual(usageOf({ input_tokens: 90, output_tokens: 10 }), { input: 90, cacheRead: 0, cacheReadAudio: 0, cacheReadImage: 0, audioIn: 0, output: 10, audioOut: 0 });
  assert.deepEqual(usageOf({ input_tokens: 90, output_tokens: 10, input_token_details: { cached_tokens: 40 } }), { input: 50, cacheRead: 40, cacheReadAudio: 0, cacheReadImage: 0, audioIn: 0, output: 10, audioOut: 0 });
});

test('after it is ready, what OpenAI refuses is noted in the trace with the key blanked, never a crash; a frame that is not JSON is skipped with a note', async () => {
  const { type, notes } = openaiRealtime({ secrets: { blank: async (/** @type {any} */ v) => JSON.parse(JSON.stringify(v).split(KEY).join('«key»')) } });
  /** @type {(d: string | Uint8Array) => void} */
  let deliver = () => {};
  /** @type {any[]} */
  const sent = [];
  /** @type {any[]} */
  const events = [];
  const driver = type.attach({ send: (/** @type {string} */ d) => sent.push(JSON.parse(d)), on: (/** @type {any} */ fn) => { deliver = fn; } },
    { model: model(), tunables: type.tunables, setup: { ...setup(), audioIn: { format: 'pcmu', rate: 8000 }, audioOut: { format: 'pcm16', rate: 24000 } }, emit: (/** @type {any} */ e) => events.push(e) });
  assert.doesNotThrow(() => deliver('<html>Bad gateway</html>'));
  deliver(JSON.stringify({ type: 'session.created', session: {} }));
  deliver(JSON.stringify({ type: 'session.updated', session: {} }));
  await driver.ready;
  deliver(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', code: 'invalid_value', message: `Something about ${KEY} went wrong.`, param: null } }));
  deliver(JSON.stringify({ type: 'conversation.item.input_audio_transcription.failed', item_id: 'item_1', error: { code: 'audio_unintelligible', message: 'Could not hear it.' } }));
  await sleep(10);
  assert.deepEqual(notes, [
    ['sys', 'live.skipped', { bytes: 24 }],
    ['sys', 'live.error', { code: 'invalid_value', message: 'Something about «key» went wrong.' }],
    ['sys', 'live.error', { code: 'audio_unintelligible', message: 'Could not hear it.' }],
  ]);
  assert.deepEqual(events, []);
  driver.close();
});

test("a key across the cut of what OpenAI refuses (300 characters of the note's message) leaves no part of it in the trace: the note is blanked, then cut (userinfo-fix5)", async () => {
  const key = 'q7Zr2mXk9TvB4nWc8LsH1pDeJf'; // made up, 26 characters; "ail " is filler with no letter of it
  const { type, notes } = openaiRealtime({ secrets: { blank: async (/** @type {any} */ v) => JSON.parse(JSON.stringify(v).split(key).join('«key»')) } });
  /** @type {(d: string) => void} */
  let deliver = () => {};
  const driver = type.attach({ send: () => {}, on: (/** @type {any} */ fn) => { deliver = fn; } },
    { model: model(), tunables: type.tunables, setup: { ...setup(), audioIn: { format: 'pcmu', rate: 8000 }, audioOut: { format: 'pcm16', rate: 24000 } }, emit: () => {} });
  deliver(JSON.stringify({ type: 'session.created', session: {} }));
  deliver(JSON.stringify({ type: 'session.updated', session: {} }));
  await driver.ready;
  const say = `${'ail '.repeat(72)}${key} is not valid`; // the key starts at 288: the cut at 300 falls 12 characters into it
  deliver(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', code: 'invalid_api_key', message: say, param: null } }));
  deliver(JSON.stringify({ type: 'conversation.item.input_audio_transcription.failed', item_id: 'item_1', error: { code: 'transcription', message: say } }));
  await sleep(10);
  const said = notes.filter((n) => n[1] === 'live.error').map((n) => n[2].message);
  assert.equal(said.length, 2);
  // Blanked whole, then cut: the key is «key», and what follows is cut at 300 characters.
  assert.deepEqual(said, [`${'ail '.repeat(72)}«key» is not valid`.slice(0, 300), `${'ail '.repeat(72)}«key» is not valid`.slice(0, 300)]);
  driver.close();
});

test("audio that isn't base64 is skipped like a bad frame: the session goes on, the next chunk is heard, and nothing counts against the plugin, however many come (fix round 2)", async () => {
  const { type, notes } = openaiRealtime();
  /** @type {any[]} */
  const logged = [];
  const registry = new Registry({ log: (ev) => { logged.push(ev); } });
  /** @type {Record<string, ((e: any) => void)[]>} */
  const on = {};
  const ws = { binaryType: 'blob', send() {}, close() {}, addEventListener: (/** @type {string} */ t, /** @type {any} */ fn) => { (on[t] ??= []).push(fn); } };
  const session = openLive({ type, endpoint: endpoint('https://live.test/v1'), model: model(), key: KEY, tunables: type.tunables, setup: setup(), trace: null, socket: () => ws, registry });
  /** @type {any[]} */
  const events = [];
  session.on((e) => events.push(e));
  on.open?.forEach((fn) => fn({}));
  const say = (/** @type {any} */ m) => on.message?.forEach((fn) => fn({ data: JSON.stringify(m) }));
  say({ type: 'session.created', session: {} });
  say({ type: 'session.updated', session: {} });
  await session.ready;
  // Five chunks that aren't base64 (more than the three that switch a plugin off), then one that is.
  for (let i = 0; i < 5; i++) say({ type: 'response.output_audio.delta', item_id: 'item_1', delta: '%%% not base64 %%%' });
  say({ type: 'response.output_audio.delta', item_id: 'item_1', delta: toBase64(voice(10)) });
  say({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'item_0', transcript: 'Still here.' });
  assert.deepEqual(events.filter((e) => e.type === 'audio').map((e) => e.data.byteLength), [voice(10).byteLength], 'the good chunk is heard');
  assert.ok(events.some((e) => e.type === 'heard' && e.text === 'Still here.'), 'the session goes on');
  assert.equal(registry.isDisabled('openai-realtime'), false, 'nothing was counted');
  assert.deepEqual(logged, [], 'and no error line');
  await sleep(10);
  assert.deepEqual(notes.filter((n) => n[1] === 'live.skipped').map((n) => n[2]), [{ bytes: 18 }], 'five chunks skipped, one note: the session\'s first (live-skip-next)');
  session.close();
});

test("openai-realtime is a protocol in annai's catalog: a keyed name, reserved as annai's", async () => {
  const catalog = JSON.parse(await readFile(new URL('../../catalog/plugins.json', import.meta.url), 'utf8')).plugins;
  const entry = catalog.find((/** @type {any} */ p) => p.id === 'openai-realtime');
  assert.deepEqual(entry.provides, { 'endpoint-type': ['openai-realtime'] });
  assert.deepEqual(Object.keys(entry.files).sort(), ['annai-plugin.json', 'index.js'], 'its words are beside the catalog, not in its package');
  const { OFFICIAL_NAMES } = await import('../../src/core/official-names.js');
  assert.equal(OFFICIAL_NAMES['endpoint-type']['openai-realtime'], 'openai-realtime');
});

test("after a cut-in, what the cancelled answer still sends is dropped: its voice and its words were never heard; her turn ends as cut when that answer's response.done comes", async () => {
  const { type } = openaiRealtime();
  /** @type {(d: string | Uint8Array) => void} */
  let deliver = () => {};
  /** @type {any[]} */
  const sent = [];
  /** @type {any[]} */
  const events = [];
  const driver = type.attach({ send: (/** @type {string} */ d) => sent.push(JSON.parse(d)), on: (/** @type {any} */ fn) => { deliver = fn; } },
    { model: model(), tunables: type.tunables, setup: { ...setup(), audioIn: { format: 'pcmu', rate: 8000 }, audioOut: { format: 'pcm16', rate: 24000 } }, emit: (/** @type {any} */ e) => events.push(e) });
  const say = (/** @type {any} */ m) => deliver(JSON.stringify(m));
  say({ type: 'session.updated', session: {} });
  await driver.ready;
  driver.text('Tell me about Bixby Bridge.');
  say({ type: 'response.created', response: { id: 'resp_1' } });
  say({ type: 'response.output_audio.delta', item_id: 'item_1', delta: toBase64(voice(1000)) });
  say({ type: 'response.output_audio_transcript.delta', item_id: 'item_1', delta: 'Bixby Bridge ' });
  driver.text('<from_kokoro>1932.</from_kokoro>', { interrupt: true });
  say({ type: 'response.output_audio.delta', item_id: 'item_1', delta: toBase64(voice(1000)) });
  say({ type: 'response.output_audio_transcript.delta', item_id: 'item_1', delta: 'was built in steel' });
  say({ type: 'response.output_audio_transcript.done', item_id: 'item_1', transcript: 'Bixby Bridge was built in steel' });
  const seen = () => events.map((e) => e.type === 'said' ? `said:${e.text}` : e.type === 'turn' ? `turn:${e.end}` : e.type);
  assert.deepEqual(seen(), ['audio', 'said:Bixby Bridge '], 'her turn goes on until the cancelled answer is done: more of it may be on its way');
  assert.deepEqual(sent.map((m) => m.type).slice(1), ['conversation.item.create', 'response.create', 'response.cancel', 'conversation.item.truncate']);
  say({ type: 'response.done', response: { id: 'resp_1', status: 'cancelled', output: [] } });
  assert.deepEqual(seen(), ['audio', 'said:Bixby Bridge ', 'turn:interrupted'], 'ended once, as cut, with its response.done');
  assert.deepEqual(sent.map((m) => m.type).slice(5), ['conversation.item.create', 'response.create'], 'the note goes once the cancelled answer is done');
  driver.close();
});

test('a response OpenAI refuses ends that turn and frees what waits behind it: the next turn goes, and is answered (review)', async () => {
  const s = await startRealtimeServer({ flavour: 'openai', key: KEY, pace: 0, turns: [{ refuse: 'response_refused' }, { said: 'Yes, I am here.', audio: voice(200) }] });
  try {
    NOTES.length = 0;
    const { session, events } = open(s);
    await session.ready;
    session.text('Hello');
    await until(() => events.some((e) => e.type === 'turn'));
    assert.deepEqual(events.filter((e) => e.type !== 'usage').map((e) => e.type === 'turn' ? `turn:${e.end}` : e.type), ['turn:complete'], 'nothing waits for an answer that will never come');
    session.text('Are you there?');
    await until(() => events.filter((e) => e.type === 'turn').length === 2);
    assert.equal(events.filter((e) => e.type === 'said').map((e) => e.text).join(''), 'Yes, I am here.');
    const creates = s.received().filter((m) => m.type === 'response.create');
    assert.equal(creates.length, 2);
    assert.ok(creates.every((m) => typeof m.event_id === 'string' && m.event_id), 'each response.create says which it is, so a refusal can name it');
    await sleep(20);
    assert.deepEqual(NOTES.filter((n) => n[1] === 'live.error').map((n) => n[2].code), ['response_refused']);
    session.close();
  } finally {
    await s.stop();
  }
});

/** The driver on a fake socket, ready: what it sent, what it told, and a way to say what OpenAI says. @param {any} [setupOver] */
async function bare(setupOver = {}) {
  const { type, notes } = openaiRealtime();
  /** @type {(d: string | Uint8Array) => void} */
  let deliver = () => {};
  /** @type {any[]} */
  const sent = [];
  /** @type {any[]} */
  const events = [];
  const driver = type.attach({ send: (/** @type {string} */ d) => sent.push(JSON.parse(d)), on: (/** @type {any} */ fn) => { deliver = fn; } },
    { model: model(), tunables: type.tunables, setup: { ...setup(), audioIn: { format: 'pcmu', rate: 8000 }, audioOut: { format: 'pcm16', rate: 24000 }, ...setupOver }, emit: (/** @type {any} */ e) => events.push(e) });
  const say = (/** @type {any} */ m) => deliver(JSON.stringify(m));
  say({ type: 'session.updated', session: {} });
  await driver.ready;
  return { driver, sent, events, notes, say };
}

test("a refusal that names no event still frees a response.create OpenAI hadn't taken up (the reviewer's probe)", async () => {
  const { driver, sent, events, say } = await bare();
  driver.text('Hello');
  say({ type: 'error', error: { type: 'invalid_request_error', code: 'some_refusal', message: 'The response could not be created.', param: null, event_id: null } });
  driver.text('Are you there?');
  driver.answer('call_x', 'tool', 'ok');
  assert.deepEqual(sent.slice(3).map((m) => m.type), ['conversation.item.create', 'response.create'], 'the queue moves again');
  assert.deepEqual(events.map((e) => e.end), ['complete']);
  // Once OpenAI takes a response up, a refusal that names nothing is about something else.
  say({ type: 'response.created', response: { id: 'resp_2' } });
  say({ type: 'error', error: { type: 'invalid_request_error', code: 'invalid_value', message: 'Something else.', param: null, event_id: null } });
  assert.equal(sent.length, 5, 'the rest waits for that response');
  say({ type: 'response.done', response: { id: 'resp_2', status: 'completed', output: [] } });
  assert.deepEqual(sent.slice(5).map((m) => m.type), ['conversation.item.create', 'response.create']);
  driver.close();
});

test('two calls answered while their response is still made get one response between them, asked for after both outputs', async () => {
  const { driver, sent, say } = await bare();
  driver.text('What reminders do I have, and what is open?');
  say({ type: 'response.created', response: { id: 'r1' } });
  driver.answer('call_1', 'watch_list', 'none');
  driver.answer('call_2', 'read', 'open');
  assert.equal(sent.length, 3, 'held while OpenAI makes the response');
  for (const id of ['r1', 'r2']) {
    if (id === 'r2') say({ type: 'response.created', response: { id } });
    say({ type: 'response.done', response: { id, status: 'completed', output: [] } });
  }
  assert.deepEqual(sent.slice(3).map((m) => m.item?.call_id ?? m.type), ['call_1', 'call_2', 'response.create']);
  driver.close();
});

test("a cancel that crosses an answer's natural end is no error: nothing noted, and the turn ends once, as cut (the reviewer's probe)", async () => {
  const { driver, sent, events, notes, say } = await bare();
  driver.text('Tell me a story');
  say({ type: 'response.created', response: { id: 'r1' } });
  say({ type: 'response.output_audio.delta', item_id: 'i1', delta: toBase64(new Uint8Array(48_000)) });
  driver.activity('start');
  assert.deepEqual(sent.slice(3).map((m) => m.type), ['response.cancel', 'conversation.item.truncate']);
  assert.deepEqual(events.filter((e) => e.type === 'turn'), [], 'her turn ends with the answer being cancelled');
  say({ type: 'response.done', response: { id: 'r1', status: 'completed', output: [] } });
  assert.deepEqual(events.filter((e) => e.type === 'turn' || e.type === 'made').map((e) => e.end ?? e.type), ['interrupted'], 'its end, all made after all, ends it as cut: never made, never complete');
  say({ type: 'error', error: { type: 'invalid_request_error', code: 'response_cancel_not_active', message: 'Cancellation failed: no active response found', param: null, event_id: sent[3].event_id ?? null } });
  driver.activity('end');
  say({ type: 'error', error: { type: 'invalid_request_error', code: 'input_audio_buffer_commit_empty', message: 'Error committing input audio buffer: buffer too small.', param: null, event_id: null } });
  await sleep(10);
  assert.deepEqual(events.filter((e) => e.type === 'turn').map((e) => e.end), ['interrupted']);
  assert.deepEqual(notes, [], 'races annai expects are not errors to report');
  driver.close();
});

test('a transcript ends with a final piece even when its pieces said it all (review)', async () => {
  const { driver, events, say } = await bare();
  say({ type: 'response.output_audio_transcript.delta', item_id: 'i1', delta: 'Hi ' });
  say({ type: 'response.output_audio_transcript.delta', item_id: 'i1', delta: 'there.' });
  say({ type: 'response.output_audio_transcript.done', item_id: 'i1', transcript: 'Hi there.' });
  say({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: 'Hello.' });
  assert.deepEqual(events.map(({ type, text, final }) => [type, text, final]), [['said', 'Hi ', false], ['said', 'there.', false], ['said', '', true], ['heard', 'Hello.', true]]);
  driver.close();
});

test("told how much of the turn was heard (playedMs, K5's), it truncates there, item by item; told nothing, by the clock (review)", async () => {
  const { driver, sent, events, say } = await bare();
  driver.text('Tell me about Bixby Bridge.');
  say({ type: 'response.created', response: { id: 'r1' } });
  say({ type: 'response.output_audio.delta', item_id: 'i1', delta: toBase64(voice(400)) });
  say({ type: 'response.output_audio.delta', item_id: 'i2', delta: toBase64(voice(600)) });
  driver.text('<from_kokoro>It opened in 1932.</from_kokoro>', { interrupt: true, playedMs: 700 });
  assert.deepEqual(sent.filter((m) => m.type === 'conversation.item.truncate').map((m) => [m.item_id, m.audio_end_ms]), [['i2', 300]], 'the first item was heard whole');
  say({ type: 'response.done', response: { id: 'r1', status: 'cancelled', output: [] } });
  say({ type: 'response.created', response: { id: 'r2' } });
  say({ type: 'response.output_audio.delta', item_id: 'i3', delta: toBase64(voice(1000)) });
  say({ type: 'response.done', response: { id: 'r2', status: 'completed', output: [] } });
  await sleep(60);
  // The player started late: it says 20 ms, where the clock would say more.
  driver.activity('start', { playedMs: 20 });
  assert.deepEqual(sent.filter((m) => m.type === 'conversation.item.truncate').map((m) => [m.item_id, m.audio_end_ms]).at(-1), ['i3', 20]);
  assert.deepEqual(events.filter((e) => e.type === 'turn').map((e) => e.end), ['interrupted', 'interrupted']);
  // The voice played out by the clock, and annai's player still says only part of it was heard: truncated there, the turn ended once.
  driver.activity('end');
  say({ type: 'response.created', response: { id: 'r3' } });
  say({ type: 'response.output_audio.delta', item_id: 'i4', delta: toBase64(voice(30)) });
  say({ type: 'response.done', response: { id: 'r3', status: 'completed', output: [] } });
  await sleep(80);
  driver.activity('start', { playedMs: 10 });
  assert.deepEqual(sent.filter((m) => m.type === 'conversation.item.truncate').map((m) => [m.item_id, m.audio_end_ms]).at(-1), ['i4', 10]);
  assert.deepEqual(events.filter((e) => e.type === 'turn').map((e) => e.end), ['interrupted', 'interrupted', 'complete']);
  driver.close();
});

test("cut(playedMs), K5's tap on Shiori while Koe speaks: the response is cancelled and truncated where it was heard; Gemini Live has no cut", async () => {
  const { driver, sent, events, say } = await bare();
  driver.text('Tell me about Bixby Bridge.');
  say({ type: 'response.created', response: { id: 'r1' } });
  say({ type: 'response.output_audio.delta', item_id: 'i1', delta: toBase64(voice(800)) });
  /** @type {any} */ (driver).cut(500);
  assert.deepEqual(sent.slice(-2).map((m) => m.type), ['response.cancel', 'conversation.item.truncate']);
  assert.deepEqual([sent.at(-1).item_id, sent.at(-1).audio_end_ms], ['i1', 500]);
  say({ type: 'response.done', response: { id: 'r1', status: 'cancelled', output: [] } });
  assert.deepEqual(events.filter((e) => e.type === 'turn').map((e) => e.end), ['interrupted']);
  driver.close();
});

test("response.done is the turn's made: before the turn completes by the clock; a cancelled response has none", async () => {
  assert.equal(TYPE.made, true);
  const s = await startRealtimeServer({ flavour: 'openai', key: KEY, pace: 0.2, turns: [{ said: 'Bixby Bridge was finished in 1932.', audio: voice(400) }, { said: 'And the story goes on.', audio: voice(3000) }] });
  try {
    const { session, events } = open(s);
    await session.ready;
    assert.equal(session.made, true);
    session.text('Tell me about Bixby Bridge.');
    await until(() => events.some((e) => e.type === 'turn'));
    const made = events.find((e) => e.type === 'made');
    const end = events.find((e) => e.type === 'turn');
    assert.equal(end.end, 'complete');
    assert.ok(made && made.at <= end.at - 250, `made ${made && end.at - made.at} ms before the turn's end, which waits for her voice`);
    // Cut while OpenAI still makes it: cancelled, no made.
    const before = events.filter((e) => e.type === 'audio').length;
    session.text('And then?');
    await until(() => events.filter((e) => e.type === 'audio').length > before);
    session.activity('start');
    await until(() => events.filter((e) => e.type === 'turn').length === 2);
    await sleep(100);
    assert.deepEqual(events.filter((e) => e.type === 'made' || e.type === 'turn').map((e) => e.type === 'turn' ? e.end : 'made'), ['made', 'complete', 'interrupted']);
    session.close();
  } finally {
    await s.stop();
  }
});

// A reply's first event comes after the `turn` of the reply before it (docs/plugins.md, "Cutting in"; late-call-next, 0.6.5): a response all made whose voice is still to
// play ends its turn as the next response begins, before anything of that one, so annai takes the next one's sound, words and calls for a turn of their own (the answer
// to a line typed while she talks, her words after a call she speaks after). Before 0.6.5 that turn waited for the clock, whose end then fell inside the next one.
test("a response that begins while the one before still plays ends that one's turn first, as complete; the new one's turn ends by its own clock, after the one before", async () => {
  const { driver, events, say } = await bare();
  const seen = () => events.filter((e) => e.type !== 'usage').map((e) => (e.type === 'turn' ? `turn:${e.end}` : e.type));
  driver.text('Tell me about the bridge.');
  say({ type: 'response.created', response: { id: 'r1' } });
  say({ type: 'response.output_audio.delta', item_id: 'i1', delta: toBase64(voice(1500)) });
  say({ type: 'response.done', response: { id: 'r1', status: 'completed', output: [] } });
  assert.deepEqual(seen(), ['audio', 'made'], 'all made, her voice still to play: its turn waits for the clock');
  driver.text('And the creek?');
  say({ type: 'response.created', response: { id: 'r2' } });
  assert.deepEqual(seen(), ['audio', 'made', 'turn:complete'], 'the next response begins: the turn before it ends first');
  const begun = Date.now();
  say({ type: 'response.output_audio.delta', item_id: 'i2', delta: toBase64(voice(100)) });
  say({ type: 'response.done', response: { id: 'r2', status: 'completed', output: [] } });
  assert.deepEqual(seen().slice(3), ['audio', 'made'], "the new one's turn waits for its own voice");
  await until(() => events.filter((e) => e.type === 'turn').length === 2, 5000);
  // Measured (144 runs, 48 at once, load about 40): this end falls 1597 to 1602 ms after `begun`, the duplicate end of the turn before (clearTimeout removed) 1495 to 1502, and its own
  // voice is 100 ms: 1400 is under both by about 100 ms, so a stall of up to that between the first response's sound and `begun` (5 to 33 ms measured) fails nothing, and a clock that forgets the voice before it fails.
  assert.ok(Date.now() - begun >= 1400, `it ends once her voice before it and its own have played, not ${Date.now() - begun} ms after it began`);
  // The duplicate falls 98 to 102 ms before this end (96 runs, the same load), and until() looks every 10 ms: 300 ms is three times the gap, so the check no longer runs at the instant this end is due.
  await sleep(300);
  assert.deepEqual(seen().slice(5), ['turn:complete'], 'its own end, once: the turn before it never ends again');
  driver.close();
});

// A card's call from a cut reply can pass an urgent reminder on (remind-first-next's second opinion, 2026-11-23): OpenAI sends a cancelled reply's last events
// (a card's call it had made) before that reply's response.done (as the stand-in and OpenAI's documented order have it; not seen on the real service), so her turn ends there, after them, as Koe expects Gemini's interrupted to come (after the calls in
// flight; not yet measured on the real service): a call that comes before it is her cut turn's, which passes nothing on. Before 0.6.3 the turn ended as the cancel was sent.
test("a cut of an answer OpenAI is still making ends her turn when its response.done comes, after the cut answer's call on its way; a cut of one all made, her voice still playing, ends it at once", async () => {
  const { driver, sent, events, say } = await bare();
  const seen = () => events.filter((e) => e.type !== 'usage').map((e) => e.type === 'turn' ? `turn:${e.end}` : e.type === 'tool' ? `tool:${e.id}` : e.type);
  driver.text('Show me the bridge.');
  say({ type: 'response.created', response: { id: 'r1' } });
  say({ type: 'response.output_audio.delta', item_id: 'i1', delta: toBase64(voice(3000)) });
  driver.text('[annai] Train in 20 minutes', { interrupt: true, playedMs: 400 });
  assert.deepEqual(sent.slice(3).map((m) => m.type), ['response.cancel', 'conversation.item.truncate'], 'cancelled at once; the reminder waits for the answer to end');
  assert.deepEqual(seen(), ['audio'], 'her turn goes on: the cut answer is still on its way');
  // The card's call, sent before OpenAI took the cancel, then the answer's end with it among what it made.
  const call = { type: 'function_call', call_id: 'call_1', name: 'show', arguments: '{"card":{"title":"Bixby Bridge"}}' };
  say({ type: 'response.function_call_arguments.done', response_id: 'r1', item_id: 'i2', call_id: 'call_1', name: 'show', arguments: call.arguments });
  assert.deepEqual(seen(), ['audio', 'tool:call_1'], 'the call comes in her cut turn');
  say({ type: 'response.done', response: { id: 'r1', status: 'cancelled', status_details: { type: 'cancelled', reason: 'client_cancelled' }, output: [call], usage: USAGE } });
  assert.deepEqual(seen(), ['audio', 'tool:call_1', 'turn:interrupted'], 'her cut turn ends with its response.done, once, never made; the call told once');
  assert.equal(events.filter((e) => e.type === 'usage').length, 1, 'the cut answer is paid for');
  assert.deepEqual(sent.slice(5).map((m) => m.type), ['conversation.item.create', 'response.create'], 'then the reminder goes in');
  // An answer all made, her voice still playing: nothing to cancel, so the cut ends her turn at once.
  say({ type: 'response.created', response: { id: 'r2' } });
  say({ type: 'response.output_audio.delta', item_id: 'i3', delta: toBase64(voice(3000)) });
  say({ type: 'response.done', response: { id: 'r2', status: 'completed', output: [] } });
  driver.activity('start');
  assert.deepEqual(seen().slice(3), ['audio', 'made', 'turn:interrupted'], 'a cut of her voice alone ends her turn in the same call');
  assert.equal(sent.filter((m) => m.type === 'response.cancel').length, 1, 'nothing to cancel');
  driver.close();
});

test('a cut of an answer OpenAI then refuses to make ends her turn at the refusal, as cut (no response.done comes for it), and the answer to what waits behind it is heard and made', async () => {
  const { driver, sent, events, notes, say } = await bare();
  driver.text('Show me the bridge.');
  driver.text('[annai] Train in 20 minutes', { interrupt: true });
  assert.deepEqual(sent.slice(3).map((m) => m.type), ['response.cancel'], 'the answer asked for is cancelled, though OpenAI has not taken it up yet');
  assert.deepEqual(events, [], 'nothing ends before OpenAI answers');
  say({ type: 'error', error: { type: 'invalid_request_error', code: 'some_refusal', message: 'The response could not be created.', param: null, event_id: sent[2].event_id } });
  say({ type: 'error', error: { type: 'invalid_request_error', code: 'response_cancel_not_active', message: 'Cancellation failed: no active response found', param: null, event_id: null } });
  assert.deepEqual(events.map((e) => e.end), ['interrupted'], 'ended once, as cut, never complete');
  assert.deepEqual(sent.slice(4).map((m) => m.type), ['conversation.item.create', 'response.create'], 'the reminder goes in');
  await sleep(10);
  assert.deepEqual(notes.filter((n) => n[1] === 'live.error').map((n) => n[2].code), ['some_refusal'], 'the refusal noted, the crossed cancel not');
  // The cut ended with the refusal: the answer to the reminder is not the cancelled one's, so it is heard and made, never dropped or ended as cut.
  say({ type: 'response.created', response: { id: 'r2' } });
  say({ type: 'response.output_audio.delta', item_id: 'i2', delta: toBase64(voice(200)) });
  say({ type: 'response.done', response: { id: 'r2', status: 'completed', output: [] } });
  assert.deepEqual(events.map((e) => e.type === 'turn' ? `turn:${e.end}` : e.type), ['turn:interrupted', 'audio', 'made'], 'the next answer is heard and made');
  driver.close();
});

test("a second cut while the first one's cancel is outstanding sends no second cancel: the cancelled answer ends her turn once, and the answer to what waits behind it is heard and made", async () => {
  const { driver, sent, events, say } = await bare();
  const seen = () => events.filter((e) => e.type !== 'usage').map((e) => e.type === 'turn' ? `turn:${e.end}` : e.type);
  driver.text('Show me the bridge.');
  say({ type: 'response.created', response: { id: 'r1' } });
  say({ type: 'response.output_audio.delta', item_id: 'i1', delta: toBase64(voice(3000)) });
  driver.text('[annai] Train in 20 minutes', { interrupt: true, playedMs: 400 });
  // Koe's cut turn stays open until the cancelled answer's response.done, so the user speaking in that round trip cuts again.
  driver.activity('start');
  assert.equal(sent.filter((m) => m.type === 'response.cancel').length, 1, 'one answer, one cancel: the second cut finds it already cancelled');
  assert.deepEqual(seen(), ['audio'], 'her turn goes on until the cancelled answer is done');
  say({ type: 'response.done', response: { id: 'r1', status: 'cancelled', output: [] } });
  assert.deepEqual(seen(), ['audio', 'turn:interrupted'], 'ended once, as cut');
  say({ type: 'response.created', response: { id: 'r2' } });
  say({ type: 'response.output_audio.delta', item_id: 'i2', delta: toBase64(voice(200)) });
  say({ type: 'response.done', response: { id: 'r2', status: 'completed', output: [] } });
  assert.deepEqual(seen(), ['audio', 'turn:interrupted', 'audio', 'made'], 'the next answer is not counted as cut: heard, and made');
  driver.close();
});

test("a card's call that comes only in the cancelled answer's response.done (nothing of it was sent before) is told before her cut turn ends", async () => {
  const { driver, events, say } = await bare();
  const seen = () => events.filter((e) => e.type !== 'usage').map((e) => e.type === 'turn' ? `turn:${e.end}` : e.type === 'tool' ? `tool:${e.id}` : e.type);
  driver.text('Show me the bridge.');
  say({ type: 'response.created', response: { id: 'r1' } });
  say({ type: 'response.output_audio.delta', item_id: 'i1', delta: toBase64(voice(3000)) });
  driver.activity('start');
  const call = { type: 'function_call', call_id: 'call_1', name: 'show', arguments: '{"card":{"title":"Bixby Bridge"}}' };
  say({ type: 'response.done', response: { id: 'r1', status: 'cancelled', output: [call] } });
  assert.deepEqual(seen(), ['audio', 'tool:call_1', 'turn:interrupted'], 'the call comes in her cut turn (where Koe lets it pass nothing on); the turn ends after it');
  driver.close();
});

// The events are the ones OpenAI's server events reference gives, in its words (developers.openai.com, read 2026-12-24): response.function_call_arguments.done and
// response.output_item.done are "Also emitted when a Response is interrupted, incomplete, or cancelled", and response.done holds "all output Items". No key was at
// hand, so none of this has been seen on the real service.
test('a call the cancel cut off half written, or before its first argument, is none: nothing of it is told, and the turn ends as cut; one written badly with no cancel is told, for the tool to say what it needs', async () => {
  for (const written of ['{"card":{"title":"Bix', '']) {
    const { driver, sent, events, say } = await bare();
    driver.text('Show me the bridge.');
    say({ type: 'response.created', response: { id: 'r1', status: 'in_progress' } });
    const at = { response_id: 'r1', item_id: 'i1', output_index: 0, call_id: 'call_1' };
    const item = { id: 'i1', type: 'function_call', call_id: 'call_1', name: 'show' };
    say({ type: 'response.output_item.added', response_id: 'r1', output_index: 0, item: { ...item, status: 'in_progress', arguments: '' } });
    if (written) say({ type: 'response.function_call_arguments.delta', ...at, delta: written });
    driver.cut(); // a tap, with nothing of hers sounded
    assert.deepEqual(sent.slice(3).map((m) => m.type), ['response.cancel'], 'no sound, so nothing to truncate');
    const left = { ...item, status: 'incomplete', arguments: written };
    say({ type: 'response.function_call_arguments.done', ...at, name: 'show', arguments: written });
    say({ type: 'response.output_item.done', response_id: 'r1', output_index: 0, item: left });
    say({ type: 'response.done', response: { id: 'r1', status: 'cancelled', status_details: { type: 'cancelled', reason: 'client_cancelled' }, output: [left] } });
    assert.deepEqual(events.map((e) => (e.type === 'turn' ? `turn:${e.end}` : e.type)), ['turn:interrupted'], `cut at ${JSON.stringify(written)}`);
    driver.close();
  }
  const { driver, events, say } = await bare();
  driver.text('Show me the bridge.');
  say({ type: 'response.created', response: { id: 'r1' } });
  say({ type: 'response.function_call_arguments.done', response_id: 'r1', item_id: 'i1', call_id: 'call_1', name: 'show', arguments: '{"card":' });
  assert.deepEqual(events.map((e) => [e.type, e.name, e.input]), [['tool', 'show', {}]]);
  driver.close();
});

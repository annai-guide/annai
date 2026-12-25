import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { SYS } from '../../src/core/scopes.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { modelTrace } from '../../src/core/llm/trace.js';
import { toBase64, fromBase64 } from '../../src/core/bytes.js';
import { openLive } from '../../src/core/realtime/open.js';
import { Registry } from '../../src/core/registry.js';
import { activate } from '../../plugins-official/gemini-live/index.js';
import { startRealtimeServer } from '../fakes/realtime-server.js';

const KEY = 'AIza-gemini-live-test-0123456789';

/** The type as the plugin registers it. @param {any} [more] @returns {any} */
function geminiLive(more = {}) {
  /** @type {any} */
  let t = null;
  activate({ providers: { register: (/** @type {any} */ x) => { t = { ...x, pluginId: 'gemini-live' }; return () => {}; } }, helpers: { ProviderError, base64: { encode: toBase64, decode: fromBase64 } }, ...more });
  return t;
}
const TYPE = geminiLive();

/** @param {string} baseUrl @returns {any} */
const endpoint = (baseUrl) => ({ id: 'pv-g/live', provider: 'pv-g', ability: 'live', type: 'gemini-live', name: 'Google Gemini', baseUrl, headers: {}, tunables: TYPE.tunables, extraBody: {} });
/** @param {any} [over] @returns {any} */
const model = (over = {}) => ({ id: 'm-l', provider: 'pv-g', ability: 'live', name: 'Gemini 3.8 Live', providerId: 'gemini-3.8-live', input: ['text', 'image'], tools: true, contextWindow: 128000, maxOutput: null,
  prices: { input: 0.75, audioIn: 3, image: 1, output: 4.5, audioOut: 12 }, cacheTtls: [], reasoning: {}, tunables: {}, extraBody: {}, providerTools: [], logprobs: false, images: {}, ...over });
const TOOLS = [{ name: 'tell_kokoro', description: 'Ask Kokoro to check something.', input: { type: 'object', properties: { text: { type: 'string' }, mode: { type: 'string', enum: ['append', 'immediate'] } }, required: ['text'], additionalProperties: false } }];
const setup = (/** @type {any} */ over = {}) => ({ instructions: 'You are Koe.', context: '<today>Big Sur, 10:00</today>', tools: TOOLS, audioIn: { format: /** @type {const} */ ('pcm16'), rate: 16000 }, audioOut: { format: /** @type {const} */ ('pcm16'), rate: 24000 }, ...over });

/** @param {any} s the stand-in @param {any} [o] */
function open(s, o = {}) {
  const store = createMemoryStore();
  const session = openLive({ type: TYPE, endpoint: endpoint(s.origin), model: model(), key: KEY, tunables: { ...TYPE.tunables, ...o.tunables }, setup: setup(o.setup), trace: modelTrace(store, SYS) });
  /** @type {any[]} */
  const events = [];
  session.on((e) => events.push(e));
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

test('setup: instructions, tools as parametersJsonSchema, manual activity, both transcripts, compression, proactive audio on v1alpha, and no handle asked for', async () => {
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [] });
  try {
    const { session, store } = open(s, { tunables: { voice: 'Kore' } });
    await session.ready;
    const [c] = s.connections();
    assert.equal(c.version, 'v1alpha');
    assert.equal(c.key, KEY, 'the key goes in the address, the only way a browser can give it');
    const got = s.received()[0].setup;
    assert.equal(got.model, 'models/gemini-3.8-live');
    assert.deepEqual(got.generationConfig, { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } });
    assert.deepEqual(got.systemInstruction, { parts: [{ text: 'You are Koe.\n\n<today>Big Sur, 10:00</today>' }] });
    assert.deepEqual(got.tools, [{ functionDeclarations: [{ name: 'tell_kokoro', description: 'Ask Kokoro to check something.', parametersJsonSchema: TOOLS[0].input }] }]);
    assert.deepEqual(got.realtimeInputConfig, { automaticActivityDetection: { disabled: true } });
    assert.deepEqual([got.inputAudioTranscription, got.outputAudioTranscription], [{}, {}]);
    assert.equal('sessionResumption' in got, false, 'no session is picked up again, so none is asked for');
    assert.deepEqual(got.contextWindowCompression, { slidingWindow: {} });
    assert.deepEqual(got.proactivity, { proactiveAudio: true });
    session.close();
    await session.closed;
    // With no tools and no voice, neither is sent; compression can be turned off.
    const again = open(s, { setup: { tools: [] }, tunables: { compression: false, proactive: false, voice: '' } });
    await again.session.ready;
    const second = s.received().at(-1).setup;
    assert.deepEqual([second.tools, second.contextWindowCompression, second.proactivity, second.generationConfig.speechConfig], [undefined, undefined, undefined, undefined]);
    again.session.close();
    await again.session.closed;
    const lives = (await store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['live.session'] }))).map((e) => e.data.state);
    assert.deepEqual(lives, ['open', 'ready', 'closed']);
  } finally {
    await s.stop();
  }
});

test('what the server says becomes events: audio, both transcripts, the turn, a tool call, goAway, interrupted; its resumption handle is none', async () => {
  const audio = Uint8Array.from({ length: 24_000 }, (_, i) => (i * 7) % 256);
  const s = await startRealtimeServer({
    // Her turns stay open as long as their sound plays (pace 1, as Gemini's), so the activityStart below cuts the second (3 s of sound). At pace 0.02
    // it stayed open 60 ms, and a client held 100 ms as her first words came saw that turn end first: no cut, and the wait for it timed out.
    flavour: 'gemini', key: KEY, pace: 1,
    turns: [
      { heard: 'Is Nepenthe open now?', said: "I'm checking on that.", audio, tool: { name: 'tell_kokoro', args: { text: 'Is Nepenthe open now?' } }, handle: 'h-2', goAway: 30 },
      { said: 'Bixby Bridge was finished in 1932, and the story goes on.', audio: new Uint8Array(48_000 * 3) },
    ],
  });
  try {
    const { session, events } = open(s);
    await session.ready;
    session.activity('start');
    session.audio(new Uint8Array(3200));
    session.activity('end');
    await until(() => events.some((e) => e.type === 'goaway'));
    assert.equal(events.filter((e) => e.type === 'heard').map((e) => e.text).join(''), 'Is Nepenthe open now?');
    assert.equal(events.filter((e) => e.type === 'said').map((e) => e.text).join(''), "I'm checking on that.");
    const heard = new Uint8Array(events.filter((e) => e.type === 'audio').flatMap((e) => [...e.data]));
    assert.deepEqual(heard, audio);
    assert.deepEqual(events.find((e) => e.type === 'tool'), { type: 'tool', id: 'call_1', name: 'tell_kokoro', input: { text: 'Is Nepenthe open now?' } });
    assert.ok(events.some((e) => e.type === 'turn' && e.end === 'complete'));
    assert.deepEqual([...new Set(events.map((e) => e.type))].sort(), ['audio', 'goaway', 'heard', 'made', 'said', 'tool', 'turn'], 'the handle the server gives is passed on to nobody');
    assert.equal(events.find((e) => e.type === 'goaway').ms, 30_000);
    // What it sent: the activity, the audio as Gemini's PCM, at 16 kHz.
    const sent = s.received().slice(1, 4);
    assert.deepEqual(sent[0], { realtimeInput: { activityStart: {} } });
    assert.deepEqual(sent[1], { realtimeInput: { audio: { data: toBase64(new Uint8Array(3200)), mimeType: 'audio/pcm;rate=16000' } } });
    assert.deepEqual(sent[2], { realtimeInput: { activityEnd: {} } });
    // A typed turn that talks on, cut off by the user's voice.
    session.text('Tell me about Bixby Bridge.');
    await until(() => events.some((e) => e.type === 'said' && e.text.startsWith('Bixby')));
    session.activity('start');
    await until(() => events.some((e) => e.type === 'turn' && e.end === 'interrupted'));
    // Gemini ends the cut turn with a turnComplete of its own: still one end for that turn.
    await until(() => s.received().length >= 6);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(events.filter((e) => e.type === 'turn').map((e) => e.end), ['complete', 'interrupted']);
    session.close();
  } finally {
    await s.stop();
  }
});

test('a tool answer carries scheduling SILENT; a text turn is clientContent with turnComplete; a photo is a turn of its own', async () => {
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, pace: 0, turns: [{ said: 'Checking.' }] });
  try {
    const { session } = open(s);
    await session.ready;
    session.answer('call_9', 'tell_kokoro', 'sent', { silent: true });
    session.answer('call_10', 'read', '{"ok":true}');
    session.text('<from_kokoro>Nepenthe is open until 10 pm.</from_kokoro>', { interrupt: true });
    session.image({ mediaType: 'image/jpeg', data: 'AAAA' });
    await until(() => s.received().length >= 5);
    const [, a, b, t, img] = s.received();
    assert.deepEqual(a, { toolResponse: { functionResponses: [{ id: 'call_9', name: 'tell_kokoro', response: { result: 'sent' }, scheduling: 'SILENT' }] } });
    assert.deepEqual(b, { toolResponse: { functionResponses: [{ id: 'call_10', name: 'read', response: { result: '{"ok":true}' } }] } });
    assert.deepEqual(t, { clientContent: { turns: [{ role: 'user', parts: [{ text: '<from_kokoro>Nepenthe is open until 10 pm.</from_kokoro>' }] }], turnComplete: true } });
    assert.deepEqual(img, { clientContent: { turns: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }] }], turnComplete: false } });
    session.close();
  } finally {
    await s.stop();
  }
});

test('usage by modality becomes input, output, audioIn, audioOut and image, and is priced', async () => {
  const usage = {
    promptTokenCount: 1166, responseTokenCount: 75, totalTokenCount: 1241, thoughtsTokenCount: 21, cachedContentTokenCount: 100,
    promptTokensDetails: [{ modality: 'TEXT', tokenCount: 359 }, { modality: 'AUDIO', tokenCount: 222 }, { modality: 'IMAGE', tokenCount: 258 }, { modality: 'VIDEO', tokenCount: 262 }],
    responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 54 }],
  };
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, pace: 0, turns: [{ said: 'OK.', usage }] });
  try {
    const { session, events, store } = open(s);
    await session.ready;
    session.text('Say OK.');
    await until(() => events.some((e) => e.type === 'usage'));
    // Prompt: 222 audio, 520 image and video, 100 cached, the rest (324) text; response: 54 audio, 21 other, and 21 thinking counted as output.
    assert.deepEqual(events.find((e) => e.type === 'usage').usage, { input: 324, cacheRead: 100, audioIn: 222, image: 520, output: 42, reasoning: 21, audioOut: 54 });
    const [req] = await store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['net.request'] }));
    assert.ok(Math.abs(req.data.cost - (324 * 0.75 + 100 * 0.75 + 222 * 3 + 520 * 1 + 42 * 4.5 + 54 * 12) / 1e6) < 1e-12);
    session.close();
  } finally {
    await s.stop();
  }
});

test('a 1007 about proactivity reconnects once on v1beta without it (decision 11); a wrong key is auth, an unknown model not-found', async () => {
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, models: ['gemini-3.8-live'], turns: [] });
  try {
    const { session } = open(s, { tunables: { apiVersion: 'v1beta' } });
    await session.ready;
    assert.deepEqual(s.connections().map((c) => c.version), ['v1beta', 'v1beta']);
    assert.deepEqual(s.received().map((m) => Boolean(m.setup.proactivity)), [true, false]);
    assert.equal(session.tunables.proactive, false);
    session.close();
    const wrong = openLive({ type: TYPE, endpoint: endpoint(s.origin), model: model(), key: 'nope', tunables: TYPE.tunables, setup: setup(), trace: null });
    await assert.rejects(wrong.ready, (e) => e instanceof ProviderError && e.kind === 'auth');
    const unknown = openLive({ type: TYPE, endpoint: endpoint(s.origin), model: model({ providerId: 'gemini-nope' }), key: KEY, tunables: TYPE.tunables, setup: setup(), trace: null });
    await assert.rejects(unknown.ready, (e) => e instanceof ProviderError && e.kind === 'not-found' && /gemini-nope is not found/.test(e.message));
    assert.equal(TYPE.classifyClose(1007, 'Invalid JSON payload received. Unknown name "x"'), 'bad-request');
  } finally {
    await s.stop();
  }
});

test("its address is the ability's own, as wss: for https and ws: for a server on this device", () => {
  assert.equal(TYPE.open({ endpoint: endpoint('https://generativelanguage.googleapis.com'), key: 'k', tunables: TYPE.tunables, model: model() }).url,
    'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContent?key=k');
  assert.equal(TYPE.open({ endpoint: endpoint('http://127.0.0.1:9000/'), key: 'a b', tunables: { ...TYPE.tunables, apiVersion: 'v1beta' }, model: model() }).url,
    'ws://127.0.0.1:9000/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=a%20b');
  assert.deepEqual(TYPE.audio, { in: [{ format: 'pcm16', rate: 16000 }], out: [{ format: 'pcm16', rate: 24000 }] });
  assert.deepEqual(TYPE.tunables, { apiVersion: 'v1alpha', proactive: true, voice: 'Sulafat', compression: true, languageHints: true, heardLive: false }, 'Sulafat: the voice of Classic too, so Koe sounds the same in both (the user, 2026-10-23)');
});

test("gemini-live is a protocol in annai's catalog: a keyed name, so a third party's never takes it, and its key, from annai's (Milestone 6)", async () => {
  const { readFile } = await import('node:fs/promises');
  const { Registry, KEYED } = await import('../../src/core/registry.js');
  const catalog = JSON.parse(await readFile(new URL('../../catalog/plugins.json', import.meta.url), 'utf8')).plugins;
  const entry = catalog.find((/** @type {any} */ p) => p.id === 'gemini-live');
  assert.deepEqual(entry.provides, { 'endpoint-type': ['gemini-live'] });
  assert.equal(entry.version, JSON.parse(await readFile(new URL('../../plugins-official/gemini-live/annai-plugin.json', import.meta.url), 'utf8')).version);
  assert.ok(KEYED.has('endpoint-type'));
  const r = new Registry();
  const ranks = /** @type {Record<string, any[]>} */ ({ 'gemini-live': [1, 10, 'gemini-live'], other: [2, 5, 'other'] });
  r.setRules({ rank: (id) => ranks[id], choice: () => 'other', reserved: () => null, official: (kind, name) => (kind === 'endpoint-type' && name === 'gemini-live' ? 'gemini-live' : undefined) });
  r.add('other', 'endpoint-type', { type: 'gemini-live', by: 'other' });
  assert.equal(r.owner('endpoint-type', 'gemini-live'), null, "while annai's isn't running, nobody's is used");
  r.add('gemini-live', 'endpoint-type', { type: 'gemini-live', by: 'annai' });
  assert.deepEqual(r.list('endpoint-type').map((t) => t.by), ['annai'], "annai's, whatever the user chose");
});

test('a frame that is not JSON is skipped with a note in the trace, never a crash that counts against the plugin (review)', async () => {
  /** @type {any[]} */
  const notes = [];
  /** @type {any} */
  let type = null;
  activate({
    providers: { register: (/** @type {any} */ x) => { type = x; return () => {}; } },
    helpers: { ProviderError, base64: { encode: toBase64, decode: fromBase64 } },
    events: { append: async (/** @type {string} */ scope, /** @type {string} */ t, /** @type {any} */ data) => { notes.push([scope, t, data]); } },
  });
  /** @type {(d: string | Uint8Array) => void} */
  let deliver = () => {};
  /** @type {any[]} */
  const events = [];
  const driver = type.attach({ send() {}, on: (/** @type {any} */ fn) => { deliver = fn; } }, { model: model(), tunables: type.tunables, setup: setup(), emit: (/** @type {any} */ e) => events.push(e) });
  assert.doesNotThrow(() => deliver(new TextEncoder().encode('<html>Bad gateway</html>')));
  assert.doesNotThrow(() => deliver('{"serverContent":'));
  assert.doesNotThrow(() => deliver('null')); // no object: passed over
  deliver(new TextEncoder().encode(JSON.stringify({ setupComplete: {} })));
  await driver.ready;
  deliver(JSON.stringify({ serverContent: { outputTranscription: { text: 'Still here.' } } }));
  assert.deepEqual(events, [{ type: 'said', text: 'Still here.', final: false }]);
  assert.deepEqual(notes, [['sys', 'live.skipped', { bytes: 24 }]], 'one note a session, at the first skip (live-skip-next)');
});

/** A socket the test drives: its handlers, what was sent, and a way to say something as the server. @returns {any} */
function wire() {
  /** @type {Record<string, ((e: any) => void)[]>} */
  const on = {};
  /** @type {any[]} */
  const sent = [];
  return { sent, binaryType: 'blob', send: (/** @type {any} */ d) => sent.push(d), close() {}, addEventListener: (/** @type {string} */ t, /** @type {any} */ fn) => { (on[t] ??= []).push(fn); }, emit: (/** @type {string} */ t, /** @type {any} */ e) => on[t]?.forEach((fn) => fn(e)) };
}

test("audio that isn't base64 is skipped like a bad frame: the session goes on, the rest of the frame is read, and nothing counts against the plugin, however many come (fix round 2)", async () => {
  /** @type {any[]} */
  const notes = [];
  /** @type {any[]} */
  const logged = [];
  const type = geminiLive({ events: { append: async (/** @type {string} */ scope, /** @type {string} */ t, /** @type {any} */ data) => { notes.push([scope, t, data]); } } });
  const registry = new Registry({ log: (ev) => { logged.push(ev); } });
  const ws = wire();
  const session = openLive({ type, endpoint: endpoint('https://live.test'), model: model(), key: KEY, tunables: type.tunables, setup: setup(), trace: null, socket: () => ws, registry });
  /** @type {any[]} */
  const events = [];
  session.on((e) => events.push(e));
  ws.emit('open', {});
  const say = (/** @type {any} */ m) => ws.emit('message', { data: JSON.stringify(m) });
  say({ setupComplete: {} });
  await session.ready;
  const audio = (/** @type {string} */ data) => ({ inlineData: { mimeType: 'audio/pcm;rate=24000', data } });
  // Five chunks that aren't base64 (more than the three that switch a plugin off), each beside words that are read.
  for (let i = 0; i < 5; i++) say({ serverContent: { modelTurn: { parts: [audio('%%% not base64 %%%')] }, outputTranscription: { text: `w${i} ` } } });
  say({ serverContent: { modelTurn: { parts: [audio('not base64'), audio(toBase64(Uint8Array.of(1, 2, 3)))] } } });
  assert.deepEqual(events.filter((e) => e.type === 'said').map((e) => e.text), ['w0 ', 'w1 ', 'w2 ', 'w3 ', 'w4 '], 'the words in the same frame are read');
  assert.deepEqual(events.filter((e) => e.type === 'audio').map((e) => [...e.data]), [[1, 2, 3]], 'the good chunk after a bad one in one frame is heard');
  assert.equal(registry.isDisabled('gemini-live'), false, 'nothing was counted');
  assert.deepEqual(logged, [], 'and no error line');
  assert.deepEqual(notes, [['sys', 'live.skipped', { bytes: 18 }]], 'six chunks skipped, one note: the session\'s first (live-skip-next)');
  session.close();
});

test("by default a session asks for Sulafat, Shiori's voice in Classic too, so Koe sounds the same in both; a voice of the user's own wins (the user, 2026-10-23)", async () => {
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [] });
  try {
    const a = open(s);
    await a.session.ready;
    assert.deepEqual(s.received()[0].setup.generationConfig.speechConfig, { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Sulafat' } } });
    a.session.close();
    await a.session.closed;
    const b = open(s, { tunables: { voice: 'Achird' } });
    await b.session.ready;
    assert.equal(s.received().at(-1).setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Achird');
    b.session.close();
    await b.session.closed;
  } finally {
    await s.stop();
  }
});

test("Gemini's voiceActivity is its answer to an edge of the user's, emitted as `echo`: its field is `type` (real gemini-3.8-live, v1alpha and v1beta, 2026-12-23)", () => {
  /** @type {any[]} */
  const got = [];
  /** @type {(d: string) => void} */
  let say = () => {};
  TYPE.attach({ send() {}, on: (/** @type {(d: string) => void} */ fn) => { say = fn; } }, { model: model(), tunables: TYPE.tunables, setup: setup(), emit: (/** @type {any} */ e) => got.push(e) });
  say(JSON.stringify({ voiceActivity: { type: 'ACTIVITY_START', audioOffset: '0s' } }));
  say(JSON.stringify({ voiceActivity: { type: 'ACTIVITY_END', audioOffset: '1.780s' } }));
  assert.deepEqual(got, [{ type: 'echo', edge: 'start' }, { type: 'echo', edge: 'end' }]);
  assert.equal(TYPE.echoes, true);
});

test("generationComplete is the turn's made: after its audio, words and tool call, before its turnComplete; the type and its sessions say they send it", async () => {
  assert.equal(TYPE.made, true);
  const audio = new Uint8Array(24_000);
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, pace: 0.2, turns: [{ said: 'One moment.', audio, tool: { name: 'tell_kokoro', args: { text: 'Open?' } } }, { said: 'It is open.', audio }] });
  try {
    const { session, events } = open(s);
    await session.ready;
    assert.equal(session.made, true);
    session.text('Is Nepenthe open?');
    await until(() => events.filter((e) => e.type === 'turn').length === 1);
    session.text('<from_kokoro>Open until ten.</from_kokoro>');
    await until(() => events.filter((e) => e.type === 'turn').length === 2);
    const order = events.map((e) => e.type).filter((x) => x !== 'audio' && x !== 'said' && x !== 'heard' && x !== 'usage');
    assert.deepEqual(order, ['tool', 'made', 'turn', 'made', 'turn'], 'one made a turn, after what it holds, before its end');
    session.close();
    // A type that doesn't say it (a plugin from before): its sessions don't either.
    const older = openLive({ type: { ...TYPE, made: undefined }, endpoint: endpoint(s.origin), model: model(), key: KEY, tunables: TYPE.tunables, setup: setup(), trace: null });
    assert.equal(older.made, false);
    await older.ready;
    older.close();
  } finally {
    await s.stop();
  }
});

test("a turn cut before it was all made ends with no made; one cut after, with the made it had", async () => {
  const audio = new Uint8Array(24_000 * 4);
  const s = await startRealtimeServer({ flavour: 'gemini', key: KEY, turns: [{ said: 'Bixby Bridge was finished in 1932.', audio, gap: { at: 24_000, ms: 1000 } }, { said: 'Yes?', audio: new Uint8Array(4800) }] });
  try {
    const { session, events } = open(s);
    await session.ready;
    session.text('Tell me about Bixby Bridge.');
    await until(() => events.some((e) => e.type === 'audio'));
    await new Promise((r) => setTimeout(r, 300)); // inside the gap: the rest is still being made
    session.activity('start');
    await until(() => events.some((e) => e.type === 'turn'));
    assert.deepEqual(events.filter((e) => e.type === 'made' || e.type === 'turn').map((e) => e.type === 'turn' ? e.end : 'made'), ['interrupted']);
    session.close();
  } finally {
    await s.stop();
  }
});

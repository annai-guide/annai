// Requests go up gzipped to the providers seen reading them so (call.js post, READS_GZIP), on the real clock: a fake one doesn't wait for a gzip.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createMemoryStore } from '../fakes/store-memory.js';
import { bodyText } from '../fakes/body.js';
import { SYS } from '../../src/core/scopes.js';
import { mergePatch } from '../../src/core/patch.js';
import { ProviderError, errorFromResponse } from '../../src/core/llm/contract.js';
import { sse } from '../../src/core/llm/sse.js';
import { parsePartialJSON } from '../../src/core/llm/partial-json.js';
import { retry } from '../../src/core/llm/retry.js';
import { callOnce, READS_GZIP } from '../../src/core/llm/call.js';
import { callRole, Bench } from '../../src/core/llm/fallback.js';
import { speechCall } from '../../src/core/llm/speech.js';
import { modelTrace } from '../../src/core/llm/trace.js';
import { sendMs } from '../../src/core/llm/uploads.js';
import { traceSummary } from '../../src/ui/screens/trace.js';
import * as anthropic from '../../plugins-official/anthropic-messages/index.js';
import * as chat from '../../plugins-official/chat-completions/index.js';
import * as speech from '../../plugins-official/speech-openai/index.js';
import { loadTypes } from './gemini-kit.js';
import { pluginWords } from './l10n-kit.js';

const ADDRESSES = ['https://generativelanguage.googleapis.com/v1beta/interactions', 'https://api.anthropic.com/v1/messages', 'https://openrouter.ai/api/v1/chat/completions'];
const [GOOGLE, CLAUDE] = ADDRESSES;
/** The list as the module loads it, before any test. */
const initial = [...READS_GZIP];
const listed = initial.map(([address]) => address);
/** annai just started: no address has answered a gzipped request yet. */
beforeEach(() => {
  READS_GZIP.clear();
  for (const o of listed) READS_GZIP.set(o, false);
});

/** Its address is where the types here send their requests. @param {string} baseUrl @returns {any} */
const endpoint = (baseUrl) => ({ id: 'pv-1/chat', provider: 'pv-1', ability: 'chat', type: 'test', name: 'Test provider', baseUrl, headers: {}, tunables: {}, extraBody: {} });
/** @type {any} */
const model = { id: 'm-1', provider: 'pv-1', ability: 'chat', name: 'Test model', providerId: 'test-1', input: ['text', 'image'], tools: true, contextWindow: 100_000, maxOutput: 1000, prices: {}, cacheTtls: [], reasoning: {}, tunables: {}, extraBody: {} };
/** @type {any} */
const type = {
  type: 'test', name: 'Test', pluginId: 'test-plugin',
  build: (/** @type {any} */ c) => ({ url: c.endpoint.baseUrl, headers: { 'x-key': c.key, 'content-type': 'application/json' }, body: { model: c.model.providerId, messages: c.request.messages } }),
  read: async function* () { yield { type: 'text', text: 'Hello.' }; yield { type: 'stop', reason: 'end' }; },
};
/** Words past ASCII, which take more bytes than letters, said over and over, as a request's instructions are much the same each time. */
const WORDS = 'Kyōto: 竹林の小径, then lunch at the Taphouse. '.repeat(200);
/** @type {any} */
const request = { messages: [{ role: 'user', parts: [{ type: 'text', text: WORDS }] }] };
/** @type {any} */
const photo = { messages: [{ role: 'user', parts: [{ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo='.repeat(100) }, { type: 'text', text: WORDS }] }] };

/**
 * A provider's answers in order (a status, or what throws), the last one again and again, or worked out from how the send went; a send whose
 * signal is aborted fails as fetch's does. sent: what went, each with the time limit it went under (the last timer set before it).
 * @param {import('node:test').TestContext} t @param {(number | Error)[] | ((packed: boolean) => Promise<number>)} answers @param {(n: number) => void} [asked]
 */
function provider(t, answers, asked = () => {}) {
  let limit = 0;
  const real = globalThis.setTimeout;
  t.after(() => { globalThis.setTimeout = real; });
  globalThis.setTimeout = /** @type {any} */ ((/** @type {any} */ fn, /** @type {number} */ ms, /** @type {any[]} */ ...rest) => { limit = ms; return real(fn, ms, ...rest); });
  /** @type {{ url: string, headers: any, body: any, packed: boolean, text: string, limit: number }[]} */
  const sent = [];
  const fetch = /** @type {any} */ (async (/** @type {string} */ url, /** @type {any} */ init) => {
    if (init.signal.aborted) throw init.signal.reason;
    sent.push({ url, headers: init.headers, body: init.body, packed: init.headers['content-encoding'] === 'gzip', text: init.body instanceof FormData ? '' : bodyText(init), limit });
    const answer = typeof answers === 'function' ? await answers(init.headers['content-encoding'] === 'gzip') : answers[Math.min(sent.length, answers.length) - 1];
    asked(sent.length);
    if (answer instanceof Error) throw answer;
    return new Response(answer === 200 ? '{"text":"Hello."}' : '{"error":{"message":"No."}}', { status: answer, headers: { 'content-type': 'application/json' } });
  });
  return { sent, fetch };
}
const store = () => {
  const s = createMemoryStore();
  return { trace: modelTrace(s, SYS), lines: async () => s.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(SYS, { types: ['net.request'] })) };
};
/** One call, at an address, with whatever else. @param {any} p @param {string} baseUrl @param {any} [more] */
const call = (p, baseUrl, more = {}) => callOnce({ type, endpoint: endpoint(baseUrl), model, key: 'sk-1', request, fetch: p.fetch, ...more });
const GZIPS = globalThis.CompressionStream;
/** Without gzip on the device, or with one that fails, for one test. @param {import('node:test').TestContext} t @param {any} value */
const compression = (t, value) => {
  t.after(() => { globalThis.CompressionStream = GZIPS; });
  globalThis.CompressionStream = value;
};

test('the addresses seen reading a gzipped request, and no other: where Gemini’s chat and speech, Anthropic’s chat and OpenRouter’s chat go; OpenRouter’s voices, not seen reading one, go as they are', async () => {
  assert.deepEqual(initial, ADDRESSES.map((a) => [a, false]), 'the list, none of them seen reading one as annai starts');
  const types = loadTypes();
  const register = (/** @type {any} */ x) => { types.set(x.type, x); return () => {}; };
  for (const { activate } of [anthropic, chat, speech]) {
    activate(/** @type {any} */ ({ l10n: pluginWords(), providers: { register }, speech: { register }, helpers: { sse, parsePartialJSON, ProviderError, errorFromResponse, retry, mergePatch } }));
  }
  /** @type {[string, string, any][]} */
  const goes = [];
  for (const provider of ['gemini', 'anthropic', 'openrouter']) {
    const { provider: d } = JSON.parse(await readFile(new URL(`../../plugins-official/provider-${provider}/annai-plugin.json`, import.meta.url), 'utf8'));
    for (const a of /** @type {any[]} */ (Object.values(d.abilities)).filter((x) => types.has(x.type))) {
      const t = types.get(a.type);
      const c = { endpoint: { ...endpoint(a.baseUrl ?? d.baseUrl), tunables: a.tunables ?? {} }, model, key: 'k', tunables: { ...t.tunables, ...a.tunables }, request, text: 'Hi.', audio: { data: new Uint8Array(4), mediaType: 'audio/wav' } };
      const built = (t.build ?? t.speechRequest ?? t.transcribeRequest)(c);
      if (!(built.body instanceof FormData)) goes.push([provider, a.kind, READS_GZIP.has(built.url)]);
    }
  }
  assert.deepEqual(goes, [['gemini', 'chat', true], ['gemini', 'transcription', true], ['gemini', 'voice', true], ['anthropic', 'chat', true], ['openrouter', 'chat', true], ['openrouter', 'voice', false]]);
});

test('at each of them the request goes gzipped, reads back as the very JSON another address gets, and keeps its other headers', async (t) => {
  const p = provider(t, [200]);
  await call(p, 'https://router.test');
  for (const address of ADDRESSES) {
    const reply = await call(p, address);
    assert.equal(reply.text, 'Hello.');
    const { headers, body, url } = /** @type {any} */ (p.sent.at(-1));
    assert.equal(url, address);
    assert.deepEqual(headers, { 'x-key': 'sk-1', 'content-type': 'application/json', 'content-encoding': 'gzip' });
    assert.equal(gunzipSync(body).toString(), p.sent[0].text);
    assert.ok(body.byteLength < p.sent[0].text.length / 5, `${body.byteLength} bytes for ${p.sent[0].text.length}`);
  }
  assert.equal(p.sent.length, 4, 'one send each');
  assert.equal(p.sent[0].headers['content-encoding'], undefined);
  assert.equal(JSON.parse(p.sent[0].text).messages[0].parts[0].text, WORDS);
});

test('at another address of the same provider, or one that only looks like it, the request goes as it is', async (t) => {
  const p = provider(t, [200]);
  for (const base of ['https://router.test', 'http://api.anthropic.com/v1/messages', 'https://api.anthropic.com:8443/v1/messages', 'https://api.anthropic.com.router.test/v1/messages', 'https://router.test/v1/messages', 'https://openrouter.ai/api/v1/audio/speech', 'https://api.openai.com/v1/responses']) {
    await call(p, base);
    const last = /** @type {any} */ (p.sent.at(-1));
    assert.equal(typeof last.body, 'string', base);
    assert.equal(last.headers['content-encoding'], undefined, base);
  }
});

test('with no CompressionStream, or one that fails, the request goes as it is, once', async (t) => {
  const p = provider(t, [200]);
  for (const broken of [undefined, class { constructor() { throw new TypeError('no gzip'); } }]) {
    compression(t, broken);
    await call(p, CLAUDE);
    assert.equal(typeof p.sent.at(-1)?.body, 'string');
  }
  assert.equal(p.sent.length, 2);
});

test('the time limit counts the bytes that go up, gzipped or not, twice them when shared; the trace keeps the JSON’s size and adds the gzipped one, which its line shows', async (t) => {
  const p = provider(t, [200]);
  const s = store();
  await call(p, CLAUDE, { firstOutputMs: 20_000, trace: s.trace });
  await call(p, CLAUDE, { firstOutputMs: 20_000, trace: s.trace, shared: true });
  await call(p, 'https://router.test', { firstOutputMs: 20_000, trace: s.trace });
  const size = p.sent[0].body.byteLength;
  const whole = Buffer.byteLength(p.sent[0].text);
  assert.equal(p.sent[0].limit, 20_000 + sendMs(size));
  assert.equal(p.sent[1].limit, 20_000 + sendMs(size, true));
  assert.equal(p.sent[2].limit, 20_000 + sendMs(whole));
  const lines = await s.lines();
  assert.deepEqual(lines.map((e) => [e.data.bytes, e.data.packed, 'packedRefused' in e.data]), [[whole, size, false], [whole, size, false], [whole, undefined, false]]);
  assert.match(traceSummary(lines[0]), / · \d+ bytes sent$/);
  assert.match(traceSummary(lines[2]), / · 1\d kB sent$/);
});

for (const status of [400, 415]) {
  test(`a gzipped request answered ${status}, then well as it is: one attempt that worked, and that address gets plain ones until annai starts again; the others are still gzipped`, async (t) => {
    const p = provider(t, [status, 200]);
    const s = store();
    /** @type {any[]} */
    const events = [];
    const reply = await call(p, CLAUDE, { request: photo, firstOutputMs: 20_000, trace: s.trace, onEvent: (/** @type {any} */ e) => events.push(e) });
    assert.equal(reply.text, 'Hello.');
    assert.deepEqual(p.sent.map((x) => x.packed), [true, false]);
    assert.equal(p.sent[1].text, p.sent[0].text, 'the same request');
    assert.deepEqual(p.sent[1].headers, { 'x-key': 'sk-1', 'content-type': 'application/json' });
    assert.equal(p.sent[1].limit, 20_000 + sendMs(Buffer.byteLength(p.sent[1].text)), 'the time of the bytes that go up now');
    assert.deepEqual(events.filter((e) => e.type === 'sending').map((e) => e.on), [true, false], 'one Sending… over both');
    const [line, ...rest] = await s.lines();
    assert.deepEqual([rest.length, line.data.outcome, line.data.status, line.data.packedRefused, line.data.packed, line.data.bytes], [0, 'ok', 200, status, undefined, Buffer.byteLength(p.sent[1].text)]);
    await call(p, CLAUDE);
    await call(p, GOOGLE);
    assert.deepEqual(p.sent.slice(2).map((x) => x.packed), [false, true]);
  });
}

test('answered 400 both ways, that error stands after one more send, and the address gets every request as it is, once: none goes twice there again, and none is lost to a gzip it may not read', async (t) => {
  const p = provider(t, [400]); // as an account out of credit answers, every time
  const s = store();
  for (let n = 0; n < 2; n++) await assert.rejects(call(p, CLAUDE, { trace: s.trace }), (/** @type {any} */ e) => e.kind === 'bad-request' && e.status === 400);
  assert.deepEqual(p.sent.map((x) => x.packed), [true, false, false]);
  assert.deepEqual((await s.lines()).map((e) => [e.data.outcome, e.data.packedRefused]), [['bad-request', 400], ['bad-request', undefined]]);
});

/**
 * What an address remembers of its answers, in turn: the calls made (where each goes, and what it ends as: a status, or an error's kind), then
 * how each send went (true: gzipped).
 * @type {[string, (number | Error)[], [string, number | string][], boolean[]][]}
 */
const MEMORY = [
  ['once it has answered a gzipped request well, a 400 there is about the request: not sent twice', [200, 400], [[CLAUDE, 200], [CLAUDE, 400]], [true, true]],
  ['an answer neither good nor a refusal says nothing of the gzip: the next 400 still goes once more', [429, 400, 200], [[CLAUDE, 429], [CLAUDE, 200]], [true, true, false]],
  ['a second send answered another way says nothing of it either: the call ends as that one did, and the next 400 still goes once more', [400, 429, 400, 200], [[CLAUDE, 429], [CLAUDE, 200]], [true, false, true, false]],
  ['nor does a second send the link fails, which is the link’s failure', [400, new TypeError('Failed to fetch'), 400, 200], [[CLAUDE, 'unreachable'], [CLAUDE, 200]], [true, false, true, false]],
  ['one address’s good answer says nothing of another', [200, 400, 200], [[GOOGLE, 200], [CLAUDE, 200]], [true, true, false]],
  ['nor does its refusal both ways', [400, 400, 400, 200], [[GOOGLE, 400], [CLAUDE, 200]], [true, false, true, false]],
  ['refused both ways, it reads none for all annai knows: the next good request is answered', [400, 400, 200], [[CLAUDE, 400], [CLAUDE, 200]], [true, false, false]],
  ['a 415 to the gzip and a 400 as it is are two refusals: the next 415 still goes once more', [415, 400, 415, 200], [[CLAUDE, 400], [CLAUDE, 200]], [true, false, true, false]],
];
for (const [what, answers, calls, packed] of MEMORY) {
  test(`what an address remembers: ${what}`, async (t) => {
    const p = provider(t, answers);
    /** @type {(number | string)[]} */
    const ends = [];
    for (const [address] of calls) ends.push(await call(p, address).then(() => 200, (e) => e.status || e.kind));
    assert.deepEqual([ends, p.sent.map((x) => x.packed)], [calls.map(([, end]) => end), packed]);
  });
}

// Koe and Kokoro send at once (`shared`). The first 400 comes once both are up, the second only after the first was answered as it is, which
// took the address out.
for (const [status, then] of [[200, 'and is answered'], [400, 'and, refused as it is too, leaves the address out']]) {
  test(`two gzipped requests in flight at an address that reads none: the second goes once more too, ${then}`, async (t) => {
    /** @type {any} */
    let bothUp;
    /** @type {any} */
    let firstEnded;
    const up = new Promise((r) => { bothUp = r; });
    const ended = new Promise((r) => { firstEnded = r; });
    let gzipped = 0;
    let plain = 0;
    const p = provider(t, async (packed) => {
      if (!packed) return ++plain === 2 ? Number(status) : 200;
      if (++gzipped === 2) bothUp();
      await (gzipped === 1 ? up : ended);
      return 400;
    });
    const ends = [0, 1].map(() => call(p, CLAUDE, { shared: true }).then(() => 200, (e) => e.status));
    await Promise.race(ends);
    firstEnded();
    const both = await Promise.all(ends);
    await call(p, CLAUDE);
    assert.deepEqual([both.sort(), p.sent.map((x) => x.packed)], [[200, status], [true, true, false, false, false]]);
  });
}

// A bad request and a good one at once: the good answer shows that the address reads gzip, whether it comes before the bad one is refused as it is or after.
for (const [when, goodAt] of /** @type {[string, number][]} */ ([['before the bad one is refused as it is', 1], ['after the bad one was refused as it is', 2]])) {
  test(`a good answer to a gzipped request beside a bad one, ${when}, keeps the address on gzip`, async (t) => {
    /** @type {((x?: any) => void)[]} */
    const open = [];
    const gates = [0, 1, 2, 3].map((i) => new Promise((r) => { open[i] = r; }));
    let gzipped = 0;
    const p = provider(t, async (packed) => {
      if (!packed) {
        open[1](); // the bad one is up as it is
        if (goodAt === 1) await gates[2];
        return 400;
      }
      if (++gzipped === 1) {
        open[3]();
        return gates[0].then(() => 400);
      }
      if (gzipped === 2) {
        open[0]();
        await gates[goodAt];
      }
      return 200;
    });
    const bad = call(p, CLAUDE, { shared: true }).then(() => 200, (e) => e.status);
    await gates[3]; // the server above takes the first to come for the bad one, and two gzipped at once come in either order
    const good = call(p, CLAUDE, { shared: true }).then(() => 200, (e) => e.status);
    if (goodAt === 1) assert.equal(await good, 200);
    else assert.equal(await bad, 400);
    open[2]();
    assert.deepEqual(await Promise.all([bad, good]), [400, 200]);
    await call(p, CLAUDE);
    assert.deepEqual(p.sent.map((x) => x.packed), [true, true, false, true]);
  });
}

test('any other failure of a gzipped request, and a 400 to a plain one, is not sent again', async (t) => {
  for (const status of [401, 404, 413, 429, 500]) {
    const p = provider(t, [status]);
    await assert.rejects(call(p, CLAUDE));
    assert.equal(p.sent.length, 1, String(status));
  }
  const p = provider(t, [400]);
  await assert.rejects(call(p, 'https://router.test'));
  assert.equal(p.sent.length, 1);
});

test('a role’s call counts both sends as one attempt: its model answers, and no other is asked', async (t) => {
  const p = provider(t, [400, 200]);
  const provides = (/** @type {string} */ id) => ({ id, plugin: 'provider-test', template: null, user: { name: id, baseUrl: CLAUDE, abilities: { chat: { kind: 'chat', type: 'test' } } }, created: 0 });
  const makes = (/** @type {string} */ id, /** @type {string} */ of) => ({ id, provider: of, ability: 'chat', template: null, user: { providerId: id }, created: 0 });
  /** @type {any} */
  const config = { providers: { a: provides('a'), b: provides('b') }, models: { m1: makes('m1', 'a'), m2: makes('m2', 'b') }, roles: { main: { models: ['m1', 'm2'], level: 'off' }, utility: { models: [], level: 'off' }, decide: { models: [], level: 'off' } } };
  const r = await callRole({ config, types: new Map([['test', type]]), bench: new Bench(), keyFor: async () => 'sk-1', role: 'main', request, fetch: p.fetch, sleep: async () => {}, trace: store().trace });
  assert.deepEqual([r.answeredBy, r.attempts.map((a) => a.outcome)], ['m1', ['ok']]);
  assert.equal(p.sent.length, 2);
});

test('a Stop while the request is being gzipped is a Stop: nothing goes up, and the dock’s Sending… ends', async (t) => {
  const p = provider(t, [200]);
  const stop = new AbortController();
  compression(t, class extends GZIPS { constructor(/** @type {any} */ format) { super(format); stop.abort(); } });
  /** @type {any[]} */
  const events = [];
  await assert.rejects(call(p, CLAUDE, { request: photo, signal: stop.signal, onEvent: (/** @type {any} */ e) => events.push(e) }), (/** @type {any} */ e) => e.kind === 'cancelled');
  assert.equal(p.sent.length, 0);
  assert.deepEqual(events, [{ type: 'sending', on: true }, { type: 'sending', on: false }]);
});

test('a Stop between a gzipped request’s 400 and its second send is a Stop: nothing more goes up', async (t) => {
  const stop = new AbortController();
  const p = provider(t, [400, 200], () => stop.abort());
  await assert.rejects(call(p, CLAUDE, { signal: stop.signal }), (/** @type {any} */ e) => e.kind === 'cancelled');
  assert.equal(p.sent.length, 1);
  await call(p, CLAUDE);
  assert.equal(p.sent[1].packed, true, 'the gzip was not found out');
});

/** Speech types: a transcription as JSON or as a form, and a voice. @type {any} */
const hears = {
  type: 'hears', name: 'Hears', speech: 'in', pluginId: 'test-plugin', tunables: {},
  transcribeRequest: (/** @type {any} */ c) => {
    const form = new FormData();
    form.set('file', new Blob([c.audio.data]));
    return { url: c.endpoint.baseUrl, headers: {}, body: c.model.providerId === 'form' ? form : JSON.stringify({ audio: Buffer.from(c.audio.data).toString('base64') }) };
  },
  readTranscript: async (/** @type {Response} */ res) => ({ text: (await res.json()).text }),
};
/** @type {any} */
const says = {
  type: 'says', name: 'Says', speech: 'out', pluginId: 'test-plugin', tunables: {},
  speechRequest: (/** @type {any} */ c) => ({ url: c.endpoint.baseUrl, headers: {}, body: JSON.stringify({ text: c.text }) }),
  readSpeech: async (/** @type {Response} */ res) => ({ data: new Uint8Array(await res.arrayBuffer()), mediaType: 'audio/mpeg' }),
};
const audio = { data: new Uint8Array(30_000).fill(7), mediaType: 'audio/wav', seconds: 1 };

test('speech goes the same way: a JSON body gzipped, its time limit from the bytes that go up, a form as it is with the recording’s', async (t) => {
  const p = provider(t, [200]);
  const s = store();
  const spoken = { endpoint: endpoint(GOOGLE), model, key: 'sk-1', fetch: p.fetch, timeoutMs: 15_000, trace: s.trace };
  assert.equal((await speechCall({ ...spoken, type: hears, audio })).text, 'Hello.');
  await speechCall({ ...spoken, type: hears, audio, model: { ...model, providerId: 'form' } });
  await speechCall({ ...spoken, type: says, text: WORDS });
  const [heard, form, said] = p.sent;
  assert.deepEqual([heard.packed, form.packed, said.packed], [true, false, true]);
  assert.equal(JSON.parse(heard.text).audio, Buffer.from(audio.data).toString('base64'));
  assert.equal(JSON.parse(said.text).text, WORDS);
  assert.ok(form.body instanceof FormData);
  assert.equal(heard.limit, 15_000 + sendMs(heard.body.byteLength));
  assert.equal(form.limit, 15_000 + sendMs(30_000));
  assert.equal(said.limit, 15_000 + sendMs(said.body.byteLength));
  assert.deepEqual((await s.lines()).map((e) => [e.data.kind, 'packed' in e.data]), [['speech-in', false], ['speech-in', false], ['speech-out', false]], 'a speech entry keeps its clip’s size alone');
});

test('a gzipped transcription answered 400 goes once more as it is, with the time of those bytes, under one Sending…', async (t) => {
  const p = provider(t, [400, 200]);
  const s = store();
  /** @type {any[]} */
  const events = [];
  const r = await speechCall({ type: hears, endpoint: endpoint(GOOGLE), model, key: 'sk-1', fetch: p.fetch, timeoutMs: 15_000, audio, trace: s.trace, onEvent: (e) => events.push(e) });
  assert.equal(r.text, 'Hello.');
  assert.deepEqual(p.sent.map((x) => x.packed), [true, false]);
  assert.equal(p.sent[1].limit, 15_000 + sendMs(p.sent[1].text.length));
  assert.deepEqual(events, [{ type: 'sending', on: true }, { type: 'sending', on: false }]);
  assert.deepEqual((await s.lines()).map((e) => [e.data.outcome, 'packedRefused' in e.data]), [['ok', false]]);
});

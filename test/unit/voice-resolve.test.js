import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HeardMemory, listenKind, resolveSpeech, textVersion, audioFor, NOT_TRANSCRIBED } from '../../src/core/voice/resolve.js';
import { Voice, audioIn } from '../../src/core/voice/voice.js';
import { Registry } from '../../src/core/registry.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, ensureBaseScopes } from '../../src/core/scopes.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { encodeWav } from '../../src/core/voice/pcm.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { fakePlatform, fakeLlm } from './voice-fakes.js';
import { clip, quiet, cat } from './voice-kit.js';
import { useClock } from './clock.js';

const enc = new TextEncoder();
/** @param {string} name @param {string[]} input */
const model = (name, input) => ({ name, input });
/** @param {string} id @param {any} [more] @returns {any} */
const segment = (id, more = {}) => ({ id, source: 'mic', audio: { data: enc.encode(`RIFF-${id}`), mediaType: 'audio/wav', seconds: 1.5 }, ms: 1500, at: 0, ...more });
/** @param {any[]} parts @returns {any} */
const asked = (parts) => ({ messages: [{ role: 'user', parts }] });
const partsOf = (/** @type {any} */ r) => r.messages[0].parts;

/** What resolution needs: the speech-in list, and transcription models that answer or fail. @param {HeardMemory} memory @param {{ failing?: string[] }} [o] */
function deps(memory, { failing = [] } = {}) {
  /** @type {string[]} */
  const calls = [];
  /** @type {string[]} */
  const failed = [];
  const c = {
    list: ['send-audio', 'asr-a', 'asr-b', 'dictation'], memory,
    asr: (/** @type {string} */ id) => id.startsWith('asr-') && !failed.includes(id),
    transcribe: async (/** @type {string} */ id, /** @type {any} */ kept) => {
      calls.push(`${id} ${kept.id}`);
      if (failing.includes(id)) throw new Error(`${id} is down`);
      return `words of ${kept.id} by ${id}`;
    },
    clip: async (/** @type {string} */ hash) => (hash === 'h-kept' ? { data: enc.encode('RIFF-kept'), mediaType: 'audio/wav' } : null),
    onFail: (/** @type {string} */ id) => { failed.push(id); },
  };
  return { c, calls, failed };
}

test("the spec's example: M1 (audio) → M2 (text only) → M3 (audio); ASR-A runs once however many need it (spec §10.3)", async () => {
  const memory = new HeardMemory();
  memory.keep(segment('s-1'));
  const { c, calls } = deps(memory);
  const req = asked([{ type: 'text', text: '[heard]' }, { type: 'speech', id: 's-1' }]);
  assert.deepEqual(partsOf(await resolveSpeech(req, model('M1', ['text', 'audio']), c))[1], { type: 'audio', mediaType: 'audio/wav', data: Buffer.from('RIFF-s-1').toString('base64') });
  assert.deepEqual(partsOf(await resolveSpeech(req, model('M2', ['text']), c))[1], { type: 'text', text: 'words of s-1 by asr-a' });
  assert.equal(partsOf(await resolveSpeech(req, model('M3', ['text', 'audio']), c))[1].type, 'audio');
  await resolveSpeech(req, model('M2', ['text']), c);
  assert.deepEqual(calls, ['asr-a s-1']);
  const typed = asked([{ type: 'text', text: 'typed' }]);
  assert.equal(await resolveSpeech(typed, model('M2', ['text']), c), typed, 'a request with no speech is left as it is');
});

test('a transcription model that fails is benched and the next one hears it; with nothing left, the model is skipped', async () => {
  const memory = new HeardMemory();
  memory.keep(segment('s-1'));
  const { c, failed } = deps(memory, { failing: ['asr-a'] });
  assert.equal(partsOf(await resolveSpeech(asked([{ type: 'speech', id: 's-1' }]), model('M2', ['text']), c))[0].text, 'words of s-1 by asr-b');
  assert.deepEqual(failed, ['asr-a']);
  memory.keep(segment('s-2'));
  const none = deps(memory, { failing: ['asr-a', 'asr-b'] });
  await assert.rejects(resolveSpeech(asked([{ type: 'speech', id: 's-2' }]), model('M2', ['text']), none.c), /nothing in the speech-in list worked for M2/);
});

test("with standIn (callRole's last pass), a segment nothing can hear for the model goes as not transcribed; the list is still walked for each, so one something hears goes as its words, and a model that takes audio gets the sound", async () => {
  const memory = new HeardMemory();
  memory.keep(segment('s-1'));
  memory.keep(segment('s-2'));
  const { c } = deps(memory);
  /** @type {string[]} */
  const asks = [];
  // A recording the transcription models refuse (s-1), and one they hear (s-2): a refusal rests nothing, so each is asked again.
  const refusing = { ...c, onFail: () => {}, transcribe: async (/** @type {string} */ id, /** @type {any} */ kept) => { asks.push(`${id} ${kept.id}`); if (kept.id === 's-1') throw new Error('refused'); return `words of ${kept.id} by ${id}`; } };
  const req = asked([{ type: 'speech', id: 's-1' }, { type: 'speech', id: 's-2' }, { type: 'text', text: '[typed] Hello' }]);
  await assert.rejects(resolveSpeech(req, model('M2', ['text']), refusing), /nothing in the speech-in list worked for M2/, 'without it, the model is skipped');
  assert.deepEqual(partsOf(await resolveSpeech(req, model('M2', ['text']), { ...refusing, standIn: true })), [{ type: 'text', text: NOT_TRANSCRIBED }, { type: 'text', text: 'words of s-2 by asr-a' }, { type: 'text', text: '[typed] Hello' }]);
  assert.deepEqual(asks, ['asr-a s-2', 'asr-a s-1', 'asr-b s-1', 'asr-a s-1', 'asr-b s-1'], 'the newest (s-2) first, heard once; each entry was asked for s-1 again before the stand-in');
  assert.equal(partsOf(await resolveSpeech(req, model('M1', ['text', 'audio']), { ...refusing, standIn: true }))[0].type, 'audio', 'a model that takes audio still hears it');
  assert.equal(memory.size, 2, 'the sound stays, to be written down');
});

test("dictation's words go to every model; words written down win; a kept clip still works; nothing left is said so", async () => {
  const memory = new HeardMemory();
  memory.keep({ id: 'd-1', source: 'dictation', text: 'is there a gas station', ms: 0, at: 0 });
  const { c } = deps(memory);
  const audio = model('M1', ['text', 'audio']);
  assert.deepEqual(partsOf(await resolveSpeech(asked([{ type: 'speech', id: 'd-1' }]), audio, c))[0], { type: 'text', text: 'is there a gas station' });
  memory.keep(segment('s-3'));
  assert.deepEqual(partsOf(await resolveSpeech(asked([{ type: 'speech', id: 's-3', text: 'already written' }]), audio, c))[0], { type: 'text', text: 'already written' });
  assert.deepEqual(partsOf(await resolveSpeech(asked([{ type: 'speech', id: 's-3', text: '' }]), audio, c))[0], { type: 'text', text: '(nothing clear was said)' });
  assert.deepEqual(partsOf(await resolveSpeech(asked([{ type: 'speech', id: 'gone', clip: 'h-kept' }]), audio, c))[0], { type: 'audio', mediaType: 'audio/wav', data: Buffer.from('RIFF-kept').toString('base64') });
  assert.deepEqual(partsOf(await resolveSpeech(asked([{ type: 'speech', id: 'lost' }]), audio, c))[0], { type: 'text', text: NOT_TRANSCRIBED });
});

test('how to listen: the first usable entry against the model expected to hear; dictation is exclusive (spec §10.3)', () => {
  const audio = model('M1', ['text', 'audio']);
  const text = model('M2', ['text']);
  const asr = (/** @type {string} */ id) => id === 'asr-a';
  assert.equal(listenKind({ list: ['send-audio', 'dictation'], model: audio, asr, dictation: true }).kind, 'record');
  assert.equal(listenKind({ list: ['send-audio', 'dictation'], model: text, asr, dictation: true }).kind, 'dictation');
  assert.equal(listenKind({ list: ['send-audio', 'asr-a', 'dictation'], model: text, asr, dictation: true }).kind, 'record');
  assert.equal(listenKind({ list: ['dictation', 'send-audio'], model: audio, asr, dictation: true }).kind, 'dictation');
  const none = /** @type {any} */ (listenKind({ list: ['send-audio', 'dictation'], model: text, asr, dictation: false }));
  assert.equal(none.kind, null);
  assert.match(none.why, /M2 doesn't take audio/);
  assert.match(none.why, /Add a transcription model in Settings → Models/);
  assert.match(/** @type {any} */ (listenKind({ list: [], model: null, asr, dictation: true })).why, /speech-in list is empty/);
});

test("how to listen: the user's card names the model by the names it is given (its provider's first); what a model reads names it alone", () => {
  const names = (/** @type {string} */ n) => `Acme / ${n}`;
  const none = /** @type {any} */ (listenKind({ list: ['send-audio'], model: model('M2', ['text']), asr: () => false, dictation: false, names }));
  assert.match(none.words, /^Shiori can't hear you yet: Acme \/ M2 doesn't take audio, /);
  assert.match(none.why, /^Shiori can't hear you yet: M2 doesn't take audio, /);
});

test('text versions: a transcript made already, dictation, the hearing model for sent audio, then the list in order (spec §10.3)', async () => {
  const memory = new HeardMemory();
  memory.keep(segment('s-1'));
  const { c, calls } = deps(memory);
  const one = /** @type {any} */ (memory.get('s-1'));
  one.transcripts.set('asr-b', 'from before');
  assert.deepEqual(await textVersion(one, c), { text: 'from before', by: 'asr-b' });
  assert.deepEqual(await textVersion({ id: 'd', source: 'dictation', text: 'hi', ms: 0, at: 0, transcripts: new Map(), encoded: new Map() }, c), { text: 'hi', by: 'dictation' });
  memory.keep(segment('s-2'));
  const two = /** @type {any} */ (memory.get('s-2'));
  assert.deepEqual(await textVersion(two, { ...c, hearer: async () => 'heard by the model' }), { text: 'heard by the model', by: 'send-audio' });
  assert.deepEqual(await textVersion(two, c), { text: 'words of s-2 by asr-a', by: 'asr-a' });
  assert.deepEqual(calls, ['asr-a s-2']);
  memory.keep(segment('s-4'));
  assert.equal(await textVersion(/** @type {any} */ (memory.get('s-4')), { ...c, list: ['dictation'] }), null);
  memory.drop('s-4');
  assert.equal(memory.get('s-4'), null);
  assert.equal(memory.size, 2);
});

test('heard sound in memory has a cap: past it the oldest segments go first, and the newest always stays (spec §10.3)', () => {
  const memory = new HeardMemory({ maxBytes: 20 }); // each segment here is 8 bytes of sound
  for (const id of ['s-1', 's-2', 's-3']) memory.keep(segment(id));
  assert.deepEqual(['s-1', 's-2', 's-3'].map((id) => Boolean(memory.get(id))), [false, true, true]);
  memory.keep(segment('s-big', { audio: { data: new Uint8Array(50), mediaType: 'audio/wav', seconds: 9 } }));
  assert.equal(memory.size, 1);
  assert.ok(memory.get('s-big'));
  memory.drop('s-big');
  memory.keep(segment('s-4'));
  assert.equal(memory.size, 1);
  assert.ok(new HeardMemory().get('x') === null);
});

const dec = new TextDecoder();
const lunch = cat(quiet(0.5), await clip('where-lunch'), quiet(1));
/** The formats the receivers below take, as their providers declare them. */
const GROQ = ['webm', 'ogg', 'mp4', 'mp3', 'flac', 'wav'];
const GEMINI = ['wav', 'mp3'];
const OPENROUTER = ['ogg', 'aac', 'mp4', 'mp3', 'flac', 'wav'];

/**
 * A Voice on a phone whose encoder makes these formats, with Gemini and OpenRouter chat models that take audio, a text-only one, and Groq's transcription.
 * @param {{ makes?: string[], records?: { type: string, format: string }[], fails?: string[], plays?: string[] }} [d] @param {Parameters<typeof fakeLlm>[0]} [o]
 */
async function phone({ makes = ['ogg', 'webm'], records, fails, plays } = {}, o = {}) {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  const platform = fakePlatform({ encoder: { makes, records, fails }, plays });
  registry.add('voice-browser', 'voice-platform', platform);
  const llm = fakeLlm({
    main: [{ id: 'gem', input: ['text', 'audio'] }, { id: 'or', input: ['text', 'audio'] }, { id: 'txt', input: ['text'] }], asr: ['groq'], speechIn: ['send-audio', 'groq'],
    audioIn: { gem: GEMINI, or: OPENROUTER, groq: GROQ }, ...o,
  });
  const voice = new Voice({ llm, ws, registry, store, locale: 'en', where: 'ios' });
  const ownSleep = voice.sleep;
  voice.sleep = async () => {}; // a failed upload is sent again at once here
  /** Says the lunch question into an open session; gives what was heard. */
  const hear = async () => {
    /** @type {any[]} */
    const got = [];
    const s = await voice.open({ kind: 'record', onSegment: (h) => got.push(h), onError: (e) => assert.fail(e) });
    platform.mic.feed(lunch, 16_000);
    s.stop();
    return got[0];
  };
  /** The heard segment as one model gets it. @param {any} h @param {string} id @param {boolean} [plain] */
  const to = async (h, id, plain) => {
    const m = /** @type {any} */ ({ gem: ['text', 'audio'], or: ['text', 'audio'], txt: ['text'] })[id];
    return /** @type {any} */ ((await voice.resolver('trip-1', 'w-1')({ id, name: id, input: m }, asked([{ type: 'speech', id: h.id }]), { plain })).messages[0].parts[0]);
  };
  return { voice, platform, llm, store, ws, hear, to, ownSleep, encodes: () => platform.log.filter((/** @type {string} */ l) => l.startsWith('encode ')) };
}

test("a model's formats: its type's audioIn, then its ability's, then its own; WAV when none says", () => {
  const cfg = {
    providers: { p: { id: 'p', plugin: 'x', template: null, user: { abilities: { t: { kind: 'transcription', type: 'hear', tunables: { audioIn: ['ogg', 'wav'] } }, c: { kind: 'chat', type: 'chat' } } }, created: 0 } },
    models: {
      a: { id: 'a', provider: 'p', ability: 't', template: null, user: { providerId: 'a' }, created: 0 },
      b: { id: 'b', provider: 'p', ability: 't', template: null, user: { providerId: 'b', tunables: { audioIn: ['mp3'] } }, created: 0 },
      c: { id: 'c', provider: 'p', ability: 'c', template: null, user: { providerId: 'c' }, created: 0 },
    },
  };
  const types = new Map([['hear', { tunables: { audioIn: ['webm', 'wav'] } }], ['chat', {}]]);
  assert.deepEqual(audioIn(cfg, types, 'a'), ['ogg', 'wav']);
  assert.deepEqual(audioIn(cfg, types, 'b'), ['mp3']);
  assert.deepEqual(audioIn(cfg, types, 'c'), ['wav']);
  assert.deepEqual(audioIn(cfg, new Map(), 'gone'), ['wav']);
});

test('a segment goes to Groq as webm and to a Gemini chat model as wav, each encoded once however many attempts', async () => {
  const k = await phone();
  const h = await k.hear();
  assert.equal(h.audio.mediaType, 'audio/wav', 'what the microphone heard stays 16-bit PCM until a receiver needs a format');
  assert.deepEqual((await k.to(h, 'txt')).text, 'what was said', 'a text-only model gets Groq\'s words');
  assert.deepEqual(k.llm.uploads.map((u) => [u.modelId, u.mediaType]), [['groq', 'audio/webm']], "Groq's first Opus file");
  assert.equal(dec.decode(k.llm.uploads[0].data), `webm<${h.audio.data.length / 2 - 22}@16000>`, 'the 16-bit samples, at 16 kHz');
  const gem = await k.to(h, 'gem');
  assert.equal(gem.mediaType, 'audio/wav');
  assert.equal(Buffer.from(gem.data, 'base64').subarray(0, 4).toString(), 'RIFF');
  const or = await k.to(h, 'or');
  assert.equal(or.mediaType, 'audio/ogg', 'OpenRouter takes Ogg, not WebM');
  for (let i = 0; i < 3; i++) assert.deepEqual(await k.to(h, 'or'), or, 'another attempt sends the same bytes');
  assert.deepEqual(k.encodes(), ['encode webm', 'encode ogg'], 'each format made once');
});

test('a failed transcription retries with the identical bytes', async () => {
  const k = await phone({}, { flaky: { groq: 2 } });
  const h = await k.hear();
  assert.deepEqual((await k.to(h, 'txt')).text, 'what was said');
  assert.equal(k.llm.uploads.length, 3);
  assert.ok(k.llm.uploads.every((u) => u.data === k.llm.uploads[0].data && u.mediaType === 'audio/webm'), 'the very same bytes, three times');
  assert.deepEqual(k.encodes(), ['encode webm']);
  assert.equal(k.llm.bench.until('groq'), 0, 'it worked: not benched');
  const down = await phone({}, { flaky: { groq: 5 } });
  await assert.rejects(down.to(await down.hear(), 'txt'), /nothing in the speech-in list worked for/);
  assert.equal(down.llm.uploads.length, 3, 'two more tries, then the next entry');
  assert.equal(down.llm.bench.until('groq'), 0, 'a dropped reply is the link as likely as the model: nothing else heard, so nothing rests');
});

test('a transcription model that refuses a file (any bad request, as whisper.cpp says only "Invalid request") gets WAV once, and WAV from then on; a format that fails to encode gives way to the next', async () => {
  const k = await phone({}, { refuses: { groq: 'audio/webm' } });
  assert.deepEqual((await k.to(await k.hear(), 'txt')).text, 'what was said');
  assert.deepEqual(k.llm.uploads.map((u) => u.mediaType), ['audio/webm', 'audio/wav']);
  await k.to(await k.hear(), 'txt');
  assert.deepEqual(k.llm.uploads.map((u) => u.mediaType), ['audio/webm', 'audio/wav', 'audio/wav'], 'straight to WAV');
  assert.equal(k.llm.bench.until('groq'), 0);
  const h = await k.hear();
  assert.equal((await k.to(h, 'or', true)).mediaType, 'audio/wav', 'a chat model that refused (plain) gets WAV');
  assert.equal((await k.to(h, 'or')).mediaType, 'audio/wav', 'and keeps getting it');
  const broken = await phone({ fails: ['ogg'] });
  assert.equal((await broken.to(await broken.hear(), 'or')).mediaType, 'audio/wav', "OpenRouter's next format the phone makes: WAV, the last resort");
  const none = await phone({ makes: [] });
  assert.equal((await none.to(await none.hear(), 'or')).mediaType, 'audio/wav', 'no encoder: WAV, as before');
});

test("a refusal that isn't the format (WAV refused too, such as OpenAI's \"Audio file is too short\") doesn't pin WAV: the model fails as before", async () => {
  const k = await phone({}, { refuses: { groq: '*' } });
  await assert.rejects(k.to(await k.hear(), 'txt'), /nothing in the speech-in list worked for/);
  assert.deepEqual(k.llm.uploads.map((u) => u.mediaType), ['audio/webm', 'audio/wav']);
  assert.ok(!k.voice.wavOnly.has('groq'));
});

test("a recording that never went up in its send's time rests no transcription model, and any other failure still rests it: the gate's transcription is cut, and the turn's own transcription of the same words asks the same model (read-wait-fix1, 1)", async () => {
  const k = await phone({}, { cut: { groq: 1 } });
  const h = await k.hear();
  const chat = { id: 'txt', name: 'txt', input: ['text'] };
  // The gate's transcription (the quick-decision call: loop.js's resolver(scope), no wake) goes first: cut, and with nothing else in the speech-in list it fails safe.
  await assert.rejects(k.voice.resolver('trip-1')(chat, asked([{ type: 'speech', id: h.id }])), /nothing in the speech-in list worked for/);
  assert.equal(k.llm.bench.until('groq'), 0, 'a cut send rests no model');
  // The turn's own (shared, with the call's wake, as the turn's call makes it).
  assert.equal(partsOf(await k.voice.resolver('trip-1', 'w-1', undefined, true)(chat, asked([{ type: 'speech', id: h.id }])))[0].text, 'what was said', "the turn's transcription asks the same model, and it hears");
  assert.deepEqual(k.llm.uploads.map((u) => [u.modelId, u.shared]), [['groq', false], ['groq', true]]);
  // A transcription that failed in another way still rests it.
  const down = await phone({}, { failing: ['groq'] });
  await assert.rejects(down.to(await down.hear(), 'txt'), /nothing in the speech-in list worked for/);
  assert.ok(down.llm.bench.until('groq') > Date.now(), 'a failure that is not a cut send rests it');
});

test("a call asks a transcription model whose recording was cut once, as chat asks a cut model once: the second text-only chat model it tries doesn't send it again, and the next call asks it (read-wait-fix2, 1)", async () => {
  const k = await phone({}, { cut: { groq: 1 } });
  const h = await k.hear();
  const text = (/** @type {string} */ id) => ({ id, name: id, input: ['text'] });
  const request = asked([{ type: 'speech', id: h.id }]);
  const call = k.voice.resolver('trip-1', 'w-1');
  await assert.rejects(call(text('txt'), request), /nothing in the speech-in list worked for txt/);
  await assert.rejects(call(text('txt2'), request), /nothing in the speech-in list worked for txt2/);
  assert.deepEqual(k.llm.uploads.map((u) => u.modelId), ['groq'], 'asked once for the call');
  assert.equal(k.llm.bench.until('groq'), 0, 'and not rested');
  assert.equal(partsOf(await k.voice.resolver('trip-1', 'w-1')(text('txt'), request))[0].text, 'what was said', "the next call's resolver asks it again, and it hears");
  assert.deepEqual(k.llm.uploads.map((u) => u.modelId), ['groq', 'groq']);
});

test("a segment's words that one transcription model made are used by the next call at once, even where an earlier model that was cut comes first in the list: the gate's call and the turn's two steps ask the first once and the second once (read-wait-fix2, 1)", async () => {
  const k = await phone({}, { asr: ['groq', 'g2'], speechIn: ['send-audio', 'groq', 'g2'], cut: { groq: 9 } });
  const h = await k.hear();
  // The gate's call, then the turn's two steps: each its own resolver.
  for (let i = 0; i < 3; i++) assert.equal((await k.to(h, 'txt')).text, 'what was said');
  assert.deepEqual(k.llm.uploads.map((u) => u.modelId), ['groq', 'g2'], "the first asked once, then the words the second made");
});

// cut-send-next: a cut send rests its model once another model answered the same call (something else serves meanwhile); with nothing
// else answering, nothing rests. One rule for what a failure rests (fallback.js's restOf), and made words before the "can work now" check.
const textModel = (/** @type {string} */ id) => ({ id, name: id, input: ['text'] });
/** How long a transcription model rests from now, in ms (0: not resting). @param {any} k @param {string} id */
const restLeft = (k, id) => Math.max(0, k.llm.bench.until(id) - Date.now());

test("a transcription model cut every time rests once another heard the recording in its place: three heard lines, each the gate's call then the turn's, upload to the first once and then to the second (cut-send-next, 3: P2)", async () => {
  const k = await phone({}, { asr: ['groq', 'g2'], speechIn: ['send-audio', 'groq', 'g2'], cut: { groq: 99 } });
  for (let i = 0; i < 3; i++) {
    const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
    assert.equal(partsOf(await k.voice.resolver('trip-1')(textModel('txt'), request))[0].text, 'what was said', "the gate's");
    assert.equal(partsOf(await k.voice.resolver('trip-1', 'w-1', undefined, true)(textModel('txt'), request))[0].text, 'what was said', "the turn's");
  }
  assert.deepEqual(k.llm.uploads.map((u) => u.modelId), ['groq', 'g2', 'g2', 'g2'], 'the cut one is not asked again while it rests');
  const left = restLeft(k, 'groq');
  assert.ok(left > 180_000 - 1000 && left <= 180_000, `it rests 3 minutes (§9.6), ${left} ms left`);
  assert.equal(restLeft(k, 'g2'), 0);
});

test("a Stop on a transcription's upload rests no model: the next call asks it again (cut-send-next, 5)", async () => {
  const k = await phone({});
  const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
  const hears = k.llm.transcribe;
  k.llm.transcribe = async () => { throw new ProviderError('cancelled', 'Stopped.'); };
  await assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
  assert.equal(restLeft(k, 'groq'), 0);
  k.llm.transcribe = hears;
  assert.equal(partsOf(await k.voice.resolver('trip-1', 'w-2')(textModel('txt'), request))[0].text, 'what was said');
});

test("a Stop on the wait between a transcription's retries rests no model, as chat's does, whatever failure it waited out; a failure with nobody stopping still rests it (cut-send-next, 5b)", async () => {
  // The server's failure (a 5xx or 503 as annai reads it, or a dropped connection) is not rethrown as the model's once the traveller stopped.
  for (const kind of /** @type {const} */ (['server', 'overloaded', 'network'])) {
    const k = await phone({});
    k.voice.sleep = () => new Promise((r) => setTimeout(r, 200)); // each wait 200 ms, whatever the rule says
    const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
    k.llm.transcribe = async (/** @type {any} */ c) => { /** @type {any[]} */ (k.llm.uploads).push({ modelId: c.modelId }); throw new ProviderError(kind, kind); };
    const stop = new AbortController();
    const asking = k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request, { signal: stop.signal });
    await new Promise((r) => setTimeout(r, 20));
    stop.abort();
    await assert.rejects(asking);
    assert.equal(k.llm.uploads.length, 1, `${kind}: one upload, then the stop`);
    assert.equal(restLeft(k, 'groq'), 0, `${kind}: nothing rests`);
  }
  // A failure that comes back as the traveller stops: no wait, the same.
  const late = await phone({});
  const heard = asked([{ type: 'speech', id: (await late.hear()).id }]);
  const stopped = new AbortController();
  late.llm.transcribe = async () => { stopped.abort(); throw new ProviderError('server', 'down'); };
  await assert.rejects(late.voice.resolver('trip-1', 'w-1')(textModel('txt'), heard, { signal: stopped.signal }));
  assert.equal(restLeft(late, 'groq'), 0, 'a failure that lands as the Stop does rests nothing');
  // With nobody stopping, the failure is real.
  const down = await phone({}, { failing: ['groq'] });
  await assert.rejects(down.voice.resolver('trip-1', 'w-1')(textModel('txt'), asked([{ type: 'speech', id: (await down.hear()).id }]), { signal: new AbortController().signal }));
  assert.ok(restLeft(down, 'groq') > 180_000 - 1000, 'no Stop: it rests');
});

test("a Stop while a transcription waits to be sent again ends it at once, not when the wait is over: the wait ends on the call's signal, as chat's does (llm-rest-next)", async (t) => {
  useClock(t);
  // Each wait nextStep gives a transcription: a 5xx's 1 s, an overloaded server's 0.5 s (a rate limit is never waited out on the same model).
  for (const failure of [new ProviderError('server', 'down'), new ProviderError('overloaded', 'busy')]) {
    const k = await phone({});
    k.voice.sleep = k.ownSleep; // the voice's own wait
    const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
    k.llm.transcribe = async (/** @type {any} */ c) => { /** @type {any[]} */ (k.llm.uploads).push({ modelId: c.modelId }); throw failure; };
    const stop = new AbortController();
    const at = Date.now();
    setTimeout(() => stop.abort(), 20); // 20 ms on the test clock: the first try failed, and inside the shortest wait (0.5 s)
    // The Stop's own error (kind cancelled) goes to onFail, which rests nothing for it (asserted below); the caller gets the list's "nobody heard it".
    await assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request, { signal: stop.signal }), (/** @type {any} */ e) => e?.said?.code === 'not-heard', failure.kind);
    assert.equal(Date.now() - at, 20, `${failure.kind}: over as the Stop came, 20 ms in, not at the wait's end (500 or 1,000 ms)`);
    assert.equal(k.llm.uploads.length, 1, `${failure.kind}: one upload, then the Stop`);
    assert.equal(restLeft(k, 'groq'), 0, `${failure.kind}: nothing rests`);
  }
});

test("a Stop that lands as any try of a transcription fails, the last one too (its error body read as the traveller stops), rests no model, and no further upload is sent (cut-send-fix2, 1: the Stop is checked first)", async () => {
  for (const at of [1, 2, 3]) {
    const k = await phone({});
    const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
    const stop = new AbortController();
    let tries = 0;
    k.llm.transcribe = async () => { if (++tries === at) stop.abort(); throw new ProviderError('server', 'down'); };
    await assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request, { signal: stop.signal }));
    assert.equal(tries, at, `stopped at try ${at}: no more`);
    assert.equal(restLeft(k, 'groq'), 0, `stopped at try ${at}: nothing rests`);
  }
});

test("a transcription that can't connect (unreachable) or whose connection dropped while its reply was read (network) rests no model when nothing else heard, offline or online, as a chat model's doesn't (cut-send-next, 6; C1317)", async () => {
  // `network` is what speechCall makes of a reply whose body failed after its headers (llm-speech.test.js, cut-send-next fix 1, 2); `unreachable`
  // of a request that never connected (a cut send online, test Call 4's).
  for (const kind of /** @type {const} */ (['unreachable', 'network'])) {
    const k = await phone({});
    const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
    k.llm.transcribe = async () => { throw new ProviderError(kind, 'Load failed'); };
    Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
    try {
      await assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
    } finally {
      delete (/** @type {any} */ (globalThis.navigator)).onLine;
    }
    assert.equal(restLeft(k, 'groq'), 0, `${kind}, offline: nothing rests`);
    await assert.rejects(k.voice.resolver('trip-1', 'w-2')(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
    assert.equal(restLeft(k, 'groq'), 0, `${kind}, online: nothing rests`);
  }
});

test("a transcription's retries are chat's one rule (fallback.js nextStep), not a list of their own: what is retried and the waits, a rate limit not waited out however short, a dropped reply not retried while offline, and a failure that is out of retries or no failure of the model's rests as restOf says (cut-send-fix2, 1; short-out-next)", async () => {
  /** @param {ProviderError} error @param {boolean} [online] @returns {Promise<{ tries: number, waits: number[], rest: number }>} */
  const fails = async (error, online = true) => {
    const k = await phone({});
    const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
    /** @type {number[]} */
    const waits = [];
    k.voice.sleep = async (ms) => { waits.push(ms); };
    let tries = 0;
    k.llm.transcribe = async () => { tries++; throw error; };
    if (!online) Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
    try {
      await assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
    } finally {
      delete (/** @type {any} */ (globalThis.navigator)).onLine;
    }
    return { tries, waits, rest: restLeft(k, 'groq') };
  };
  const err = (/** @type {any} */ kind, /** @type {any} */ more = {}) => new ProviderError(kind, kind, more);
  const THREE_MIN = 180_000;
  for (const kind of ['server', 'network', 'unreachable']) {
    const r = await fails(err(kind));
    assert.deepEqual([r.tries, r.waits], [3, [1000, 3000]], `${kind}: sent again twice, after 1 s and 3 s`);
    // The link's failure rests nothing alone; a server's own does.
    if (kind === 'server') assert.ok(r.rest > THREE_MIN - 1000, `${kind}: then it rests`);
    else assert.equal(r.rest, 0, `${kind}: nothing else heard, so nothing rests`);
  }
  const busy = await fails(err('overloaded'));
  assert.deepEqual([busy.tries, busy.waits], [3, [500, 1500]], "overloaded: chat's own, shorter waits");
  assert.ok(busy.rest > THREE_MIN - 1000);
  // A rate limit is never waited out on the same model, however short: it rests what it asked for at once; a long one the same.
  const short = await fails(err('rate', { retryAfter: 5_000 }));
  assert.deepEqual([short.tries, short.waits], [1, []]);
  assert.ok(short.rest > 4_000 && short.rest <= 5_000, `rests what it asked for, ${short.rest} ms`);
  const long = await fails(err('rate', { retryAfter: 600_000 }));
  assert.deepEqual([long.tries, long.waits], [1, []]);
  assert.ok(long.rest > 599_000);
  // A per-minute limit's 54 s is waited out only at the end of Shiori's own list (callRole; the user's pick U314, 2026-12-08): a transcription
  // rests the model at once, as before (rate-wait-next).
  const minute = await fails(err('rate', { retryAfter: 54_000 }));
  assert.deepEqual([minute.tries, minute.waits], [1, []]);
  assert.ok(minute.rest > 53_000 && minute.rest <= 54_000, `rests what it asked for, ${minute.rest} ms`);
  // Nothing else is sent again: a bug in the plugin, a refused key.
  for (const kind of ['plugin', 'auth']) {
    const r = await fails(err(kind));
    assert.deepEqual([r.tries, r.waits], [1, []], `${kind}: not sent again`);
  }
  // Offline, a dropped reply or a connection that never was is the device's: no retry and no rest. A 5xx is still the server's.
  for (const kind of ['network', 'unreachable']) {
    const r = await fails(err(kind), false);
    assert.deepEqual([r.tries, r.waits, r.rest], [1, [], 0], `${kind}, offline: once, at once, nothing rests`);
  }
  assert.equal((await fails(err('server'), false)).tries, 3, 'offline, a 5xx was an answer: retried');
});

test("a transcription whose reply dropped (network) while the device is offline is not sent again, as chat's is not: one upload, at once, and nothing rests; online it is sent twice more (cut-send-fix2, 1: the offline test is callRole's)", async () => {
  for (const online of [false, true]) {
    const k = await phone({});
    const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
    let tries = 0;
    k.llm.transcribe = async () => { tries++; throw new ProviderError('network', 'The connection dropped.'); };
    if (!online) Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
    try {
      await assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
    } finally {
      delete (/** @type {any} */ (globalThis.navigator)).onLine;
    }
    assert.equal(tries, online ? 3 : 1, online ? 'online: tried again twice' : 'offline: once');
    assert.equal(restLeft(k, 'groq'), 0);
  }
});

test("a transcription that can't connect while the phone says it is online is sent twice more, then not asked again in the call, and rested only once another model heard the recording; alone, it rests nothing and the next call asks it (cut-send-next, Call 4; C1317)", async () => {
  /** @param {any} k */
  const unreachable = (k) => {
    const hears = k.llm.transcribe;
    k.llm.transcribe = async (/** @type {any} */ c) => {
      if (c.modelId !== 'groq') return hears(c);
      k.llm.uploads.push({ modelId: 'groq' });
      throw new ProviderError('unreachable', 'Load failed');
    };
  };
  const two = await phone({}, { asr: ['groq', 'g2'], speechIn: ['send-audio', 'groq', 'g2'] });
  unreachable(two);
  const heard = asked([{ type: 'speech', id: (await two.hear()).id }]);
  assert.equal(partsOf(await two.voice.resolver('trip-1', 'w-1')(textModel('txt'), heard))[0].text, 'what was said');
  assert.deepEqual(two.llm.uploads.map((/** @type {any} */ u) => u.modelId), ['groq', 'groq', 'groq', 'g2']);
  assert.ok(restLeft(two, 'groq') > 180_000 - 1000, 'another heard in its place: it rests');
  const one = await phone({});
  unreachable(one);
  const request = asked([{ type: 'speech', id: (await one.hear()).id }]);
  const call = one.voice.resolver('trip-1', 'w-1');
  await assert.rejects(call(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
  await assert.rejects(call(textModel('txt2'), request), /nothing in the speech-in list worked for txt2/);
  assert.equal(one.llm.uploads.length, 3, 'its three tries, once in the call');
  assert.equal(restLeft(one, 'groq'), 0, 'nothing else heard: it rests nothing');
  await assert.rejects(one.voice.resolver('trip-1', 'w-2')(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
  assert.equal(one.llm.uploads.length, 4, 'the next call asks it again, once: the recording has had its tries');
});

test("a quick decision's resolver doesn't send again a recording the link failed; a server's own tries are kept", async () => {
  for (const [kind, uploads] of /** @type {const} */ ([['unreachable', 1], ['network', 1], ['server', 3]])) {
    const k = await phone({});
    k.llm.transcribe = async () => { k.llm.uploads.push(/** @type {any} */ ({ modelId: 'groq' })); throw new ProviderError(kind, kind); };
    const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
    await assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request, { linkRetries: false }), /nothing in the speech-in list worked for txt/);
    assert.equal(k.llm.uploads.length, uploads, kind);
  }
});

test("the link's tries are a recording's, whoever asks it of whatever model: a later transcription model and the next call ask once, and another recording has its own", async () => {
  const k = await phone({}, { asr: ['groq', 'g2'], speechIn: ['send-audio', 'groq', 'g2'] });
  k.llm.transcribe = async (/** @type {any} */ c) => { k.llm.uploads.push(/** @type {any} */ ({ modelId: c.modelId })); throw new ProviderError('unreachable', 'Load failed'); };
  const ask = async (/** @type {any} */ h) => {
    k.llm.uploads.length = 0;
    await assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), asked([{ type: 'speech', id: h.id }])), /nothing in the speech-in list worked for txt/);
    return k.llm.uploads.map((/** @type {any} */ u) => u.modelId).join();
  };
  const first = await k.hear();
  assert.equal(await ask(first), 'groq,groq,groq,g2');
  assert.equal(await ask(first), 'groq,g2');
  assert.equal(await ask(await k.hear()), 'groq,groq,groq,g2');
});

test("one ask with no tries of its own (the gate's, airplane mode's) uses up none of the recording's: the turn's ask after it still tries the link", async () => {
  const k = await phone({});
  k.llm.transcribe = async () => { k.llm.uploads.push(/** @type {any} */ ({ modelId: 'groq' })); throw new ProviderError('unreachable', 'Load failed'); };
  const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
  await assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request, { linkRetries: false }), /nothing in the speech-in list worked for txt/);
  await assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
  assert.equal(k.llm.uploads.length, 1 + 3);
});

test("two asks of one recording at the same moment (the two halves) each keep their own two tries, side by side: neither gives up early for the other's", async () => {
  const k = await phone({});
  k.llm.transcribe = async () => { k.llm.uploads.push(/** @type {any} */ ({ modelId: 'groq' })); throw new ProviderError('unreachable', 'Load failed'); };
  const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
  const ask = () => assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
  await Promise.all([ask(), ask()]);
  assert.equal(k.llm.uploads.length, 6);
});

test("nobody waits for a write-down, so it sends no recording again: the line is written at a later turn; the model that heard it is asked with no tries of the link's either", async () => {
  const k = await phone({}, { speechIn: ['send-audio', 'groq'] });
  k.llm.transcribe = async () => { k.llm.uploads.push(/** @type {any} */ ({ modelId: 'groq' })); throw new ProviderError('unreachable', 'Load failed'); };
  assert.equal(await k.voice.writeDown((await k.hear()).id, { scope: 'trip-1' }), null);
  assert.equal(k.llm.uploads.length, 1);
  /** @type {any[]} */
  const calls = [];
  const call = k.llm.call;
  k.llm.call = async (/** @type {any} */ c) => { calls.push(c.linkRetries); return call(c); };
  assert.equal((await k.voice.writeDown((await k.hear()).id, { scope: 'trip-1', hearer: 'gem' }))?.by, 'gem');
  assert.deepEqual(calls, [false]);
  // Somebody waits (annai's card, the last chance to write it): the recording has its tries, and the model that heard it is asked with its own.
  k.llm.uploads.length = calls.length = 0;
  assert.equal(await k.voice.writeDown((await k.hear()).id, { scope: 'trip-1', linkRetries: true }), null);
  assert.equal(k.llm.uploads.length, 3);
  await k.voice.writeDown((await k.hear()).id, { scope: 'trip-1', hearer: 'gem', linkRetries: true });
  assert.deepEqual(calls, [true]);
});

test("a transcription model the link failed rests nobody in a write-down nobody waits for, though another hears the line; a quick decision's recording, and words somebody waits for, rest it", async () => {
  const k = await phone({}, { asr: ['groq', 'g2'], speechIn: ['send-audio', 'groq', 'g2'] });
  const hears = k.llm.transcribe;
  k.llm.transcribe = async (/** @type {any} */ c) => { if (c.modelId === 'groq') throw new ProviderError('unreachable', 'Load failed'); return hears(c); };
  assert.equal((await k.voice.writeDown((await k.hear()).id, { scope: 'trip-1' }))?.text, 'what was said');
  assert.equal(restLeft(k, 'groq'), 0, 'nobody waits');
  await k.voice.resolver('trip-1', 'w-1')(textModel('txt'), asked([{ type: 'speech', id: (await k.hear()).id }]), { linkRetries: false, unwaited: true });
  assert.equal(restLeft(k, 'groq'), 0, "a call nobody waits for, as callRole says it");
  await k.voice.resolver('trip-1', 'w-2')(textModel('txt'), asked([{ type: 'speech', id: (await k.hear()).id }]), { linkRetries: false });
  assert.ok(restLeft(k, 'groq') > 180_000 - 1000, "a quick decision's recording");
  k.llm.bench.clear('groq');
  await k.voice.writeDown((await k.hear()).id, { scope: 'trip-1', linkRetries: true });
  assert.ok(restLeft(k, 'groq') > 180_000 - 1000, 'somebody waits for these words');
});

test("words a transcription model made for a segment are used while every transcription entry rests, and by an earlier entry once it rests no more: made once (cut-send-next, 7)", async () => {
  const k = await phone({});
  const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
  assert.equal(partsOf(await k.voice.resolver('trip-1')(textModel('txt'), request))[0].text, 'what was said');
  k.llm.bench.bench('groq', 180_000, Date.now());
  assert.equal(partsOf(await k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request))[0].text, 'what was said');
  assert.deepEqual(k.llm.uploads.map((u) => u.modelId), ['groq']);
  // The first entry cut, the second's words; the first's rest over, the next call takes the second's words and doesn't ask the first.
  const two = await phone({}, { asr: ['groq', 'g2'], speechIn: ['send-audio', 'groq', 'g2'], cut: { groq: 1 } });
  const heard = asked([{ type: 'speech', id: (await two.hear()).id }]);
  assert.equal(partsOf(await two.voice.resolver('trip-1')(textModel('txt'), heard))[0].text, 'what was said');
  two.llm.bench.clear('groq');
  assert.equal(partsOf(await two.voice.resolver('trip-1', 'w-1')(textModel('txt'), heard))[0].text, 'what was said');
  assert.deepEqual(two.llm.uploads.map((u) => u.modelId), ['groq', 'g2']);
});

test("a call whose only transcription model was cut uses the words another call made since, for its next chat model (cut-send-next, 8: R1)", async () => {
  const k = await phone({}, { cut: { groq: 1 } });
  const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
  const koe = k.voice.resolver('trip-1', 'w-1', undefined, true);
  await assert.rejects(koe(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
  assert.equal(partsOf(await k.voice.resolver('trip-1', 'w-2', undefined, true)(textModel('txt'), request))[0].text, 'what was said', "another call's transcription hears it");
  assert.equal(partsOf(await koe(textModel('txt2'), request))[0].text, 'what was said', 'the first call takes its words');
  assert.deepEqual(k.llm.uploads.map((u) => u.modelId), ['groq', 'groq']);
  assert.equal(restLeft(k, 'groq'), 0, 'nothing heard in its place in the call that cut it: it rests nothing');
});

test('a transcription model that refuses one recording (a 400, WAV too) rests nothing, as a chat model refusing a request does: the next call asks it (cut-send-next, 10)', async () => {
  const k = await phone({}, { refuses: { groq: '*' } });
  const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
  await assert.rejects(k.voice.resolver('trip-1', 'w-1')(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
  assert.equal(restLeft(k, 'groq'), 0);
  await assert.rejects(k.voice.resolver('trip-1', 'w-2')(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
  assert.deepEqual(k.llm.uploads.map((u) => u.mediaType), ['audio/webm', 'audio/wav', 'audio/webm', 'audio/wav'], 'asked again');
});

// clip-route-next fix 1: callRole's last pass walks the list again for each segment, and a refusal rests nothing, so the recording went up again in every walk.
// The asks that failed in a call are kept by the call's resolver (nothing between calls), and the last pass doesn't make them again.
test("a recording a transcription model refused (a 400, WAV too, which rests nothing) goes up once a call: the last pass (standIn) doesn't send it again, and the next call's resolver asks it as before", async () => {
  const k = await phone({}, { refuses: { groq: '*' } });
  const request = asked([{ type: 'speech', id: (await k.hear()).id }]);
  const call = k.voice.resolver('trip-1', 'w-1');
  await assert.rejects(call(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
  assert.deepEqual(partsOf(await call(textModel('txt'), request, { standIn: true })), [{ type: 'text', text: NOT_TRANSCRIBED }], 'the last pass makes it as not transcribed');
  assert.equal(restLeft(k, 'groq'), 0);
  assert.deepEqual(k.llm.uploads.map((u) => u.mediaType), ['audio/webm', 'audio/wav'], 'one ask, with its WAV retry');
  assert.deepEqual(partsOf(await k.voice.resolver('trip-1', 'w-2')(textModel('txt'), request, { standIn: true })), [{ type: 'text', text: NOT_TRANSCRIBED }]);
  assert.equal(k.llm.uploads.length, 4, "the next call asks it again: nothing is kept between calls");
});

// Probe N's shape: one recording refused and the next heard by the same model. The first pass stops at the first; the last pass skips the refused ask and sends the second.
test('a recording refused beside one the same transcription model hears: the last pass sends the first as not transcribed without asking again, and the second as its words', async () => {
  const k = await phone({});
  const refused = await k.hear();
  /** @type {any[]} */
  const got = [];
  const s = await k.voice.open({ kind: 'record', onSegment: (h) => got.push(h), onError: (e) => assert.fail(e) });
  k.platform.mic.feed(cat(quiet(0.5), await clip('gas-station'), quiet(1)), 16_000);
  s.stop();
  const other = got[0];
  assert.notEqual(refused.audio.seconds, other.audio.seconds, 'two different recordings');
  const real = k.llm.transcribe;
  /** Each ask the transcription model got, by the seconds of its recording and its format. @type {string[]} */
  const asks = [];
  k.llm.transcribe = async (/** @type {any} */ c) => {
    asks.push(`${c.audio.seconds} ${c.audio.mediaType}`);
    if (c.audio.seconds === refused.audio.seconds) throw new ProviderError('bad-request', 'Invalid request');
    return real(c);
  };
  const request = asked([{ type: 'speech', id: refused.id }, { type: 'speech', id: other.id }]);
  const call = k.voice.resolver('trip-1', 'w-1');
  await assert.rejects(call(textModel('txt'), request), /nothing in the speech-in list worked for txt/);
  assert.deepEqual(partsOf(await call(textModel('txt'), request, { standIn: true })), [{ type: 'text', text: NOT_TRANSCRIBED }, { type: 'text', text: 'what was said' }]);
  const r = refused.audio.seconds;
  assert.deepEqual(asks, [`${other.audio.seconds} audio/webm`, `${r} audio/webm`, `${r} audio/wav`], 'the newest, the other, once; the refused one (with its WAV retry) once');
});

test("a turn's transcription stays shared through its own retries: the WAV a model that refuses the format is asked for, and the call without the user's languages (read-wait-fix1, shared through #hear)", async () => {
  const model = { id: 'txt', name: 'txt', input: ['text'] };
  const ask = (/** @type {any} */ k, /** @type {any} */ h, shared = true) => k.voice.resolver('trip-1', 'w-1', undefined, shared)(model, asked([{ type: 'speech', id: h.id }]));
  const wav = await phone({}, { refuses: { groq: 'audio/webm' } });
  assert.equal(partsOf(await ask(wav, await wav.hear()))[0].text, 'what was said');
  assert.deepEqual(wav.llm.uploads.map((u) => [u.mediaType, u.shared]), [['audio/webm', true], ['audio/wav', true]], 'the WAV retry is shared');
  const lang = await phone({}, { unhintable: ['groq'] });
  await updateAppSettings(lang.ws, { languages: { spoken: ['en', 'ja'] } });
  assert.equal(partsOf(await ask(lang, await lang.hear()))[0].text, 'what was said');
  assert.deepEqual(lang.llm.uploads.map((u) => [u.languages.spoken.length > 0, u.shared]), [[true, true], [false, true]], 'the call without the hint is shared');
  const alone = await phone({}, { refuses: { groq: 'audio/webm' } });
  await ask(alone, await alone.hear(), false);
  assert.deepEqual(alone.llm.uploads.map((u) => u.shared), [false, false], 'and an unshared one stays so');
});

test("a turn that stops stops the transcription's retries: the signal goes with each upload, and no further one is sent", async () => {
  const k = await phone({}, { flaky: { groq: 5 } });
  k.voice.sleep = () => new Promise((r) => setTimeout(r, 50));
  const h = await k.hear();
  const stop = new AbortController();
  const asking = k.voice.resolver('trip-1', 'w-1')({ id: 'txt', name: 'txt', input: ['text'] }, asked([{ type: 'speech', id: h.id }]), { signal: stop.signal });
  await new Promise((r) => setTimeout(r, 10));
  stop.abort();
  await assert.rejects(asking);
  assert.equal(k.llm.uploads.length, 1);
  assert.equal(k.llm.uploads[0].signal, stop.signal);
});

test('where the encoder makes nothing a receiver takes but MediaRecorder does, it records alongside and that file is sent', async () => {
  const mp4 = { type: 'audio/mp4;codecs=mp4a.40.2', format: 'mp4' };
  const k = await phone({ makes: [], records: [mp4] }, { audioIn: { gem: GEMINI, or: OPENROUTER, groq: ['webm', 'mp4', 'mp3', 'wav'] } });
  const h = await k.hear();
  assert.equal(k.platform.log[0], 'mic open, recording audio/mp4;codecs=mp4a.40.2');
  assert.deepEqual((await k.to(h, 'txt')).text, 'what was said');
  assert.deepEqual(k.llm.uploads.map((u) => [u.mediaType, dec.decode(u.data)]), [['audio/mp4', 'audio/mp4;codecs=mp4a.40.2 file 1']]);
  assert.equal((await k.to(h, 'or')).mediaType, 'audio/mp4', 'OpenRouter takes the recorded file too');
  assert.equal((await k.to(h, 'gem')).mediaType, 'audio/wav');
  const opus = await phone({ makes: ['ogg', 'webm'], records: [mp4] });
  await opus.hear();
  assert.equal(opus.platform.log[0], 'mic open', 'the encoder makes something smaller for every receiver: no second recorder');
});

test("audioFor: a clip kept in a compressed format is sent as it is where it's taken, and read back to PCM for a receiver that wants another", async () => {
  const p = fakePlatform({ encoder: { makes: ['ogg', 'webm'] } });
  const memory = new HeardMemory();
  memory.keep({ id: 'k', source: 'mic', audio: { data: new TextEncoder().encode('ogg<16000@16000>'), mediaType: 'audio/ogg', seconds: 0 }, ms: 0, at: 0 });
  const kept = /** @type {any} */ (memory.get('k'));
  const same = await audioFor(kept, OPENROUTER, p.encoder);
  assert.equal(same?.format, 'ogg');
  assert.equal(dec.decode(same?.data), 'ogg<16000@16000>');
  assert.deepEqual(p.log, [], 'nothing made');
  const webm = await audioFor(kept, GROQ, p.encoder);
  assert.equal(webm?.format, 'ogg', 'an Opus file Groq takes already beats making its first choice');
  const wav = await audioFor(kept, GEMINI, p.encoder);
  assert.equal(wav?.mediaType, 'audio/wav');
  assert.equal(wav?.data.length, 44 + 16_000 * 2, 'decoded at 48 kHz, back at 16 kHz');
  assert.deepEqual(p.log, ['decode']);
  assert.equal(await audioFor(kept, ['pcm16'], p.encoder), null, 'nothing annai can make');
  assert.equal(await audioFor({ ...kept, audio: undefined }, GEMINI, p.encoder), null);
  const plain = new HeardMemory();
  plain.keep({ id: 'w', source: 'mic', audio: { data: encodeWav(new Float32Array(160), 16_000), mediaType: 'audio/wav', seconds: 0.01 }, ms: 10, at: 0 });
  assert.equal((await audioFor(/** @type {any} */ (plain.get('w')), ['ogg'], null)), null, 'no encoder, and the receiver takes no WAV');
});

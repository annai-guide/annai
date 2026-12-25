import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listen } from '../../src/core/voice/listening.js';
import { Voice, WRITE_DOWN } from '../../src/core/voice/voice.js';
import { voiceSettings } from '../../src/core/voice/settings.js';
import { micProblem } from '../../src/core/voice/mic.js';
import { Registry } from '../../src/core/registry.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, ensureBaseScopes } from '../../src/core/scopes.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { fakePlatform, fakeLlm } from './voice-fakes.js';
import { clip, quiet, cat } from './voice-kit.js';

const lunch = cat(quiet(0.5), await clip('where-lunch'), quiet(1));
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

test('a recording session: the microphone is open until it stops; what it hears comes as audio segments (spec §10.2)', async () => {
  const p = fakePlatform();
  /** @type {any[]} */
  const got = [];
  const s = await listen({ platform: /** @type {any} */ (p), kind: 'record', pauseMs: 700, onSegment: (h) => got.push(h), onError: (e) => assert.fail(e) });
  p.mic.feed(lunch, 16_000);
  s.stop();
  assert.equal(got.length, 1);
  assert.equal(got[0].source, 'mic');
  assert.equal(got[0].audio.mediaType, 'audio/wav');
  assert.equal(s.kind, 'record');
  assert.deepEqual(p.log, ['mic open', 'mic close']);
});

test('a dictation session gives words; when dictation fails, recording takes over from the next segment (spec §10.3)', async () => {
  const p = fakePlatform({ dictation: true });
  /** @type {any[]} */
  const got = [];
  /** @type {string[]} */
  const switched = [];
  const s = await listen({ platform: /** @type {any} */ (p), kind: 'dictation', pauseMs: 700, onSegment: (h) => got.push(h), onError: (e) => assert.fail(e), onSwitch: (e) => switched.push(e.message) });
  p.dictation.say('is there a gas station nearby');
  assert.deepEqual(got.map((h) => [h.source, h.text]), [['dictation', 'is there a gas station nearby']]);
  p.dictation.fail('network');
  await tick();
  assert.equal(s.kind, 'record');
  assert.deepEqual(switched, ['Phone dictation stopped (network).']);
  p.mic.feed(lunch, 16_000);
  assert.equal(got.at(-1).source, 'mic');
  s.stop();
  assert.deepEqual(p.log, ['dictation open', 'dictation close', 'mic open', 'mic close']);
});

test('dictation that fails where nothing would hear a recording ends with its error, and records for nobody (spec §10.3)', async () => {
  const p = fakePlatform({ dictation: true });
  /** @type {string[]} */
  const told = [];
  const s = await listen({ platform: /** @type {any} */ (p), kind: 'dictation', records: false, pauseMs: 700, onSegment: () => {}, onError: (e) => told.push(e.message), onQuiet: () => told.push('quiet') });
  p.dictation.begin();
  p.dictation.fail('network');
  await tick();
  assert.deepEqual(told, ['quiet', 'Phone dictation stopped (network).']);
  s.stop();
  assert.deepEqual(p.log, ['dictation open', 'dictation close']);
});

test("a recording that takes over from dictation and can't open is told, unless the session was stopped meanwhile (spec §10.3)", async () => {
  for (const stops of [false, true]) {
    const p = fakePlatform({ dictation: true, micFails: 'NotReadableError' });
    /** @type {string[]} */
    const told = [];
    const s = await listen({ platform: /** @type {any} */ (p), kind: 'dictation', pauseMs: 700, onSegment: () => {}, onError: (e) => told.push(e.name) });
    p.dictation.fail('network');
    if (stops) s.stop(); // as the microphone opens
    await tick();
    assert.deepEqual(told, stops ? [] : ['NotReadableError'], `stopped: ${stops}`);
    s.stop();
  }
});

/** A Voice over fakes. @param {Parameters<typeof fakeLlm>[0]} [o] @param {{ dictation?: boolean }} [p] */
async function voiceKit(o, { dictation = false } = {}) {
  const registry = new Registry();
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  const platform = fakePlatform({ dictation });
  registry.add('voice-browser', 'voice-platform', platform);
  const llm = fakeLlm(o);
  const voice = new Voice({ llm, ws, registry, store, locale: 'en', where: 'ios' });
  voice.sleep = async () => {}; // a failed upload is sent again at once here
  return { voice, platform, llm, ws };
}

/** Opens a recording session, says the lunch question, and gives what was heard. @param {Awaited<ReturnType<typeof voiceKit>>} k */
async function hearLunch(k) {
  /** @type {any[]} */
  const got = [];
  const s = await k.voice.open({ kind: 'record', onSegment: (h) => got.push(h), onError: (e) => assert.fail(e) });
  k.platform.mic.feed(lunch, 16_000);
  s.stop();
  return got[0];
}

test('how to listen is judged against the main model expected to hear it (spec §10.3)', async () => {
  assert.equal((await (await voiceKit({ main: [{ id: 'm1', input: ['text', 'audio'] }] })).voice.howToListen()).kind, 'record');
  assert.equal((await (await voiceKit({ main: [{ id: 'm1', input: ['text'] }] })).voice.howToListen()).kind, 'record', 'through t1');
  const k = await voiceKit({ main: [{ id: 'm1', input: ['text'] }], speechIn: ['send-audio', 'dictation'] }, { dictation: true });
  assert.deepEqual(await k.voice.howToListen(), { kind: 'dictation', records: false });
  const asr = await voiceKit({ speechIn: ['dictation', 't1'] }, { dictation: true });
  assert.deepEqual(await asr.voice.howToListen(), { kind: 'dictation', records: true });
  const without = await voiceKit({ speechIn: ['send-audio', 'dictation'] });
  assert.match(/** @type {any} */ (await without.voice.howToListen()).words, /This browser has no phone dictation either\./);
  const resting = await voiceKit({ main: [{ id: 'm1', input: ['text'] }, { id: 'm2', input: ['text', 'audio'] }], speechIn: ['send-audio'] });
  resting.llm.bench.bench('m1', 60_000);
  assert.equal((await resting.voice.howToListen()).kind, 'record', 'the first main model that is not resting is the one expected to hear');
  // Koe's text pathway hears with its first chat model: a realtime model ahead of it in the list is passed over (fix pass).
  const koe = await voiceKit({ main: [{ id: 'm1', input: ['text'] }], speechIn: ['send-audio'] });
  const cfg = await koe.llm.config();
  cfg.providers.pl = { id: 'pl', plugin: 'p', template: null, user: { abilities: { live: { kind: 'realtime', type: 'live', on: false } } }, created: 0 };
  cfg.models.live = { id: 'live', provider: 'pl', ability: 'live', template: null, user: { providerId: 'live', name: 'Gemini 3.8 Live' }, created: 0 };
  cfg.models.k1 = { id: 'k1', provider: 'pc', ability: 'chat', template: null, user: { providerId: 'k1', input: ['text', 'audio'] }, created: 0 };
  cfg.roles.koe = { models: ['live', 'k1'], level: 'low' };
  assert.equal((await koe.voice.howToListen('koe')).kind, 'record', 'k1 hears it, not Gemini 3.8 Live');
});

/** The phone says it has no connection, until the test ends or what this gives is called. @param {import('node:test').TestContext} t */
function offline(t) {
  Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
  const online = () => { delete (/** @type {any} */ (globalThis.navigator)).onLine; };
  t.after(online);
  return online;
}

/** Opens dictation as the loop does, and has it fail with the browser's code. @param {Awaited<ReturnType<typeof voiceKit>>} k @param {string} code */
async function failDictation(k, code) {
  const how = /** @type {any} */ (await k.voice.howToListen());
  assert.equal(how.kind, 'dictation');
  const s = await k.voice.open({ ...how, onSegment: () => {}, onError: () => {} });
  k.platform.dictation.fail(code);
  await tick();
  s.stop();
}

test('dictation that failed rests 3 minutes where something else hears, whatever the browser says went wrong (spec §10.3)', async (t) => {
  const k = await voiceKit({ speechIn: ['dictation', 't1'] }, { dictation: true });
  k.voice.where = 'android';
  let now = Date.now();
  k.voice.now = () => now;
  const next = async () => (await k.voice.howToListen()).kind;
  for (const code of ['network', 'audio-capture']) {
    await failDictation(k, code);
    assert.equal(await next(), 'record', `${code}: the transcription model hears meanwhile`);
    await hearLunch(k);
    assert.equal(await next(), 'record', 'a line the recording hears ends no rest');
    now += 3 * 60_000;
  }
  offline(t);
  await failDictation(k, 'service-not-allowed');
  assert.equal(await next(), 'record', 'the phone says it is offline: it rests all the same');
  now += 3 * 60_000;
  assert.equal(await next(), 'dictation');
});

test('dictation that failed is asked again at once where nothing else hears (spec §10.3)', async () => {
  const k = await voiceKit({ speechIn: ['send-audio', 'dictation'] }, { dictation: true });
  for (const code of ['network', 'audio-capture', 'service-not-allowed']) await failDictation(k, code);
  assert.deepEqual(await k.voice.howToListen(), { kind: 'dictation', records: false });
  assert.ok(!k.platform.log.includes('mic open'));
});

test('with no connection an iPhone\'s dictation is asked first wherever it is listed; elsewhere, online or unlisted the order stands (spec §10.3)', async (t) => {
  const main = [{ id: 'm1', input: ['text', 'audio'] }];
  const k = await voiceKit({ main, speechIn: ['send-audio', 't1', 'dictation'] }, { dictation: true });
  const unlisted = await voiceKit({ main, speechIn: ['send-audio', 't1'] }, { dictation: true });
  assert.equal((await k.voice.howToListen()).kind, 'record', 'online: the list\'s order');
  offline(t);
  assert.deepEqual(await k.voice.howToListen(), { kind: 'dictation', records: true });
  assert.equal((await unlisted.voice.howToListen()).kind, 'record', 'not in the list: never asked');
  for (const where of /** @type {const} */ (['android', 'desktop'])) {
    k.voice.where = where;
    assert.equal((await k.voice.howToListen()).kind, 'record', where);
  }
  k.voice.where = 'ios';
  await updateAppSettings(k.ws, { languages: { spoken: ['en', 'ja'] } });
  assert.equal((await k.voice.howToListen()).kind, 'record', 'two languages listed: dictation hears only the first');
});

test("with no connection an iPhone's dictation that fails or hears nothing leaves the next lines to a recording, until 3 minutes pass; one that gives words stays first (spec §10.3)", async (t) => {
  const k = await voiceKit({ main: [{ id: 'm1', input: ['text', 'audio'] }], speechIn: ['send-audio', 'dictation'] }, { dictation: true });
  let now = Date.now();
  k.voice.now = () => now;
  offline(t);
  const listenOnce = async (/** @type {() => void} */ then) => {
    const how = /** @type {any} */ (await k.voice.howToListen());
    const s = await k.voice.open({ ...how, onSegment: () => {}, onError: (e) => assert.fail(e) });
    then();
    await tick();
    s.stop();
    return how.kind;
  };
  assert.equal(await listenOnce(() => k.platform.dictation.say('where should we stop')), 'dictation');
  assert.equal(await listenOnce(() => {}), 'dictation', 'it gave words last time');
  assert.equal(await listenOnce(() => {}), 'record', 'it heard nothing, and said so to nobody');
  now += 2 * 60_000;
  assert.equal(await listenOnce(() => {}), 'record', 'still resting');
  now += 60_000; // 3 minutes from the one that heard nothing: the recordings between extend nothing
  assert.equal(await listenOnce(() => k.platform.dictation.fail('service-not-allowed')), 'dictation');
  assert.equal(k.platform.log.at(-2), 'mic open', 'a failure records');
  assert.equal(await listenOnce(() => {}), 'record');
});

test("the signal coming back ends the rest an offline iPhone's dictation takes as it opens, not one a failure made (spec §10.3)", async (t) => {
  const k = await voiceKit({ speechIn: ['dictation', 't1'] }, { dictation: true });
  let now = Date.now();
  k.voice.now = () => now;
  const next = async () => (await k.voice.howToListen()).kind;
  let online = offline(t);
  (await k.voice.open({ .../** @type {any} */ (await k.voice.howToListen()), onSegment: () => {}, onError: (e) => assert.fail(e) })).stop();
  assert.equal(await next(), 'record', 'offline, and it gave no words: it may be deaf');
  online();
  assert.equal(await next(), 'dictation');
  now += 3 * 60_000;
  online = offline(t);
  await failDictation(k, 'service-not-allowed');
  online();
  assert.equal(await next(), 'record', 'it failed: the rest stands');
});

test("a card for each way phone dictation fails, by the browser's code (spec §17 rule 3)", async () => {
  const card = (/** @type {string} */ code, /** @type {'ios' | 'android' | 'desktop'} */ where = 'ios') => { const { title, body } = micProblem(Object.assign(new Error('x'), { code }), where); return [title, body]; };
  const other = ['Phone dictation stopped', 'Another app may be using the microphone. Tap Shiori to try again.'];
  assert.deepEqual(card('network'), ['Phone dictation stopped', "It couldn't reach its speech service. Type to Shiori, or tap her again once you're online. If you are online, add a transcription model in Settings → Models."]);
  assert.deepEqual(card('service-not-allowed'), ["Phone dictation isn't available", "It may be off or not allowed. On iPhone: turn on Enable Dictation in Settings → General → Keyboard, and allow Speech Recognition in Settings → Privacy & Security. Or it can't do your first language here: in annai, put another first in Settings → Languages, or add a transcription model in Settings → Models."]);
  // An iPhone's steps are for an iPhone.
  for (const where of /** @type {const} */ (['android', 'desktop'])) {
    assert.deepEqual(card('service-not-allowed', where), ["Phone dictation isn't available", "Its dictation is turned off or not allowed here. Turn it on in the browser's or device's settings, or add a transcription model in Settings → Models."], where);
  }
  assert.deepEqual(card('language-not-supported'), ["Phone dictation isn't available", "It doesn't know the first language in Settings → Languages. Put another first, or add a transcription model in Settings → Models."]);
  assert.deepEqual(card('audio-capture'), other);
  assert.deepEqual(card('not-allowed'), ["annai can't use the microphone", "It wasn't allowed. On iPhone: open Settings → Apps → Safari → Microphone, choose Ask or Allow, then come back and try again."]);
  assert.equal(micProblem(new DOMException('x', 'InvalidStateError'), 'ios').title, "The microphone didn't start", "a DOMException's code is a number, and none of dictation's");
});

test('open() keeps what it hears in memory, plays and records; the resolver transcribes for a text-only model, and benches one that still fails after two more tries', async () => {
  const k = await voiceKit({ asr: ['t1', 't2'], speechIn: ['send-audio', 't1', 't2'], failing: ['t1'], hears: ['where should we stop for lunch'] });
  const h = await hearLunch(k);
  assert.equal(k.voice.memory.get(h.id)?.id, h.id);
  assert.deepEqual(k.platform.sessions, ['play-and-record']);
  const r = await k.voice.resolver('trip-1', 'w-1')({ name: 'm1', input: ['text'] }, { messages: [{ role: 'user', parts: [{ type: 'speech', id: h.id }] }] });
  assert.deepEqual(r.messages[0].parts, [{ type: 'text', text: 'where should we stop for lunch' }]);
  assert.deepEqual(k.llm.calls, ['hear t1 audio/wav trip-1 w-1', 'hear t1 audio/wav trip-1 w-1', 'hear t1 audio/wav trip-1 w-1', 'hear t2 audio/wav trip-1 w-1']);
  assert.ok(k.llm.bench.until('t1') > Date.now());
});

test('writeDown(): the words, and who wrote them down; sent audio is written down by the model that heard it (spec §10.3)', async () => {
  const sent = await voiceKit({ main: [{ id: 'm1', input: ['text', 'audio'] }], speechIn: ['send-audio', 'dictation'], reply: 'tacos please' });
  const h = await hearLunch(sent);
  assert.deepEqual(await sent.voice.writeDown(h.id, { scope: 'trip-1', wake: 'w-1', hearer: 'm1' }), { text: 'tacos please', by: 'm1' });
  assert.deepEqual(sent.llm.calls, ['call main m1 transcribe audio']);
  assert.match(WRITE_DOWN, /exactly what is said/);
  const asr = await voiceKit();
  const h2 = await hearLunch(asr);
  assert.deepEqual(await asr.voice.writeDown(h2.id, { scope: 'trip-1' }), { text: 'what was said', by: 't1' });
  const none = await voiceKit({ speechIn: ['dictation'] });
  const h3 = await hearLunch(none);
  assert.equal(await none.voice.writeDown(h3.id, { scope: 'trip-1' }), null);
  assert.equal(await none.voice.writeDown('s-unknown', { scope: 'trip-1' }), null);
});

test('Settings → Voice: mode, silence, first words and clips, with defaults; refresh() turns voice on for On', async () => {
  assert.deepEqual(voiceSettings({}), { mode: 'off', pauseMs: 700, silenceSeconds: 20, firstWordsSeconds: 15, keepClips: false, browserVoice: '', rate: 1, closeAfterSeconds: 30, bargeIn: true, keepMusic: false });
  assert.deepEqual(voiceSettings({ voice: { mode: 'loud', silenceSeconds: 1, firstWordsSeconds: 500, keepClips: 'yes' } }), voiceSettings({}));
  const k = await voiceKit();
  assert.equal(await k.voice.refresh(), false, 'off until chosen');
  await updateAppSettings(k.ws, { voice: { mode: 'on', silenceSeconds: 5, keepClips: true } });
  assert.equal(await k.voice.refresh(), true);
  assert.equal(k.voice.on, true);
  assert.equal((await k.voice.settings()).silenceSeconds, 5);
  assert.match(k.voice.problem(Object.assign(new Error('x'), { name: 'NotAllowedError' })).body, /Settings → Apps → Safari → Microphone/);
  assert.equal(micProblem(Object.assign(new Error('x'), { name: 'NotFoundError' }), 'android').title, 'No microphone found');
});

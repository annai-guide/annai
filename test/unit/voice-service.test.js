import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Voice, restFor } from '../../src/core/voice/voice.js';
import { voiceSettings } from '../../src/core/voice/settings.js';
import { Registry } from '../../src/core/registry.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { Bench, COOLDOWN_MS } from '../../src/core/llm/fallback.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, ensureBaseScopes, SYS_SETTINGS } from '../../src/core/scopes.js';
import { updateAppSettings, APP } from '../../src/core/settings.js';
import { fakePlatform } from './voice-fakes.js';
import { pickOut } from '../../src/core/voice/formats.js';
import { clip, quiet, cat } from './voice-kit.js';
import { createTrip } from '../../src/core/scopes.js';
import { AHEAD_DIR, aheadKey } from '../../src/core/voice/ahead.js';
import { estimateSeconds } from '../../src/core/voice/stream-start.js';

const enc = new TextEncoder();

/**
 * A Voice over a fake llm: one API voice (v1), one transcription model (t1), and the stand-ins.
 * @param {{ failing?: boolean, retryAfter?: number, micFails?: string, format?: string, refuses?: string[], plays?: string[], streams?: boolean, style?: string, refusal?: string }} [o]
 *   format: v1's format tunable (it offers OpenAI's list); refuses: the formats v1 answers 400 to, as Speaches does opus and aac; plays: what the phone plays;
 *   streams: v1 streams when asked to (G3), 0.2 s of 24 kHz PCM; style: v1's style tunable; refusal: what v1 answers a 400 with unless the call is unstyled
 */
async function voiceKit({ failing = false, retryAfter, micFails, format = 'mp3', refuses = [], plays, streams = false, style = '', refusal = '' } = {}) {
  const registry = new Registry();
  const ws = new Workspace(createMemoryStore(), { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  const platform = fakePlatform({ micFails, plays });
  registry.add('voice-browser', 'voice-platform', platform);
  const bench = new Bench();
  /** @type {string[]} */
  const calls = [];
  /** The format v1 was asked for, each time, as speechCall resolves 'auto'. @type {string[]} */
  const asked = [];
  const offers = ['opus', 'aac', 'mp3', 'flac', 'wav'];
  const llm = {
    bench,
    types: () => new Map([['say', { speech: 'out' }], ['hear', { speech: 'in' }]]),
    config: async () => ({
      providers: {
        po: { id: 'po', plugin: 'p', template: null, user: { abilities: { voice: { kind: 'voice', type: 'say', tunables: { format, audioOut: offers } } } } },
        pi: { id: 'pi', plugin: 'p', template: null, user: { abilities: { transcription: { kind: 'transcription', type: 'hear' } } } },
      },
      models: { v1: { id: 'v1', provider: 'po', ability: 'voice', template: null, user: { providerId: 'tts', ...(style ? { tunables: { style } } : {}) } }, t1: { id: 't1', provider: 'pi', ability: 'transcription', template: null, user: { providerId: 'asr' } } },
      roles: { 'speech-out': { models: ['v1', 'browser-voice'], level: 'off' }, 'speech-in': { models: ['send-audio', 't1', 'dictation'], level: 'off' } },
    }),
    /** @param {{ modelId: string, text: string, plays?: string[], stream?: boolean, unstyled?: boolean }} c */
    async synthesize({ modelId, text, plays: p, stream, unstyled }) {
      calls.push(`say ${modelId} ${text}${stream ? ' (stream)' : ''}${unstyled ? ' (unstyled)' : ''}`);
      if (refusal && !unstyled) throw new ProviderError('bad-request', refusal);
      if (streams && stream) return { stream: { rate: 24_000, chunks: (async function* () { yield new Int16Array(2400); yield new Int16Array(2400); })() } };
      if (failing) throw new ProviderError('rate', 'Slow down.', { retryAfter });
      const f = format === 'auto' ? pickOut(offers, p ?? ['mp3', 'wav']) ?? 'mp3' : format;
      asked.push(f);
      if (refuses.includes(f)) throw new ProviderError('bad-request', 'Invalid request');
      return { clip: { data: enc.encode(`${modelId}:${text}`), mediaType: 'audio/mpeg' } };
    },
    /** @param {{ modelId: string, audio: any }} c */
    async transcribe({ modelId, audio }) {
      calls.push(`hear ${modelId} ${audio.mediaType}`);
      return { text: 'where should we stop for lunch' };
    },
  };
  const voice = new Voice({ llm, ws, registry, locale: 'en' });
  return { voice, platform, llm, calls, ws, bench, asked };
}

test('say(): through the speech-out list, the browser voice taking over from a voice that is resting', async () => {
  const k = await voiceKit();
  const spoken = await k.voice.say('Hello. This is how I sound.');
  assert.equal(spoken.said, 2);
  assert.deepEqual(k.platform.log.filter((l) => l.startsWith('play')), ['play v1:Hello.', 'play v1:This is how I sound.']);
  const f = await voiceKit({ failing: true, retryAfter: 42_000 });
  await f.voice.say('Hello.');
  assert.deepEqual(f.platform.log.filter((l) => l.startsWith('browser')), ['browser Hello.']);
  assert.ok(f.bench.until('v1') > Date.now() + 40_000, 'it rests as long as the provider asked');
});

test('a voice that streams (G3) is asked for its stream once a tap has unlocked sound, and plays through the stream player; before the tap, a whole clip', async () => {
  const k = await voiceKit({ streams: true });
  await k.voice.say('Hello.');
  assert.deepEqual(k.calls, ['say v1 Hello.'], 'before a tap, the stream player might not sound (an iPhone): a whole clip, which says so');
  assert.deepEqual(k.platform.log.filter((l) => l.startsWith('play')), ['play v1:Hello.']);
  await k.voice.unlock();
  const spoken = await k.voice.say('Again.');
  assert.equal(spoken.said, 1);
  assert.equal(k.calls.at(-1), 'say v1 Again. (stream)');
  assert.deepEqual(k.platform.streams.map((s) => [s.rate, s.ms, s.ended]), [[24_000, 200, true]]);
  const sample = await k.voice.sample('v1', 'A sample.');
  assert.equal(sample.ended, true, "a voice's Test plays its stream too");
  assert.equal(k.platform.streams.length, 2);
});

test("a stream the page can't play (an iPhone's audio suspended): shown instead, and the next tap unlocks sound again (fix pass)", async () => {
  const k = await voiceKit({ streams: true });
  await k.voice.unlock();
  assert.equal(k.voice.unlocked, true);
  const stream = k.platform.player.stream;
  k.platform.player.stream = /** @type {any} */ ((/** @type {any} */ o) => ({ ...stream(o), done: Promise.resolve({ playedMs: 0, stalled: true }) }));
  const spoken = await k.voice.say('Hello.');
  assert.equal(spoken.failed, 'blocked');
  assert.equal(k.voice.unlocked, false, 'a tap tries again');
  await k.voice.say('Again.');
  assert.equal(k.calls.at(-1), 'say v1 Again.', 'meanwhile whole clips, whose refusal is said at once');
});

test("a voice's Test on sound that never runs is refused, and the tap its words ask for makes the sound anew", async () => {
  const k = await voiceKit({ streams: true });
  await k.voice.unlock();
  const stream = k.platform.player.stream;
  k.platform.player.stream = /** @type {any} */ ((/** @type {any} */ o) => ({ ...stream(o), done: Promise.resolve({ playedMs: 0, stalled: true }) }));
  await assert.rejects(k.voice.sample('v1', 'A sample.'), { name: 'NotAllowedError' });
  assert.deepEqual([k.voice.unlocked, k.voice.stuck], [false, true]);
});

test("a voice's Test that fails for another reason leaves the sound as it was", async () => {
  const k = await voiceKit();
  await k.voice.unlock();
  k.platform.player.play = /** @type {any} */ (async () => { throw new Error('This clip is broken.'); });
  await assert.rejects(k.voice.sample('v1', 'A sample.'), { message: 'This clip is broken.' });
  assert.deepEqual([k.voice.unlocked, k.voice.stuck], [true, false]);
});

test("a voice that refuses the format it offers is asked for MP3, then WAV, and gets that until annai restarts (Speaches refuses opus and aac)", async () => {
  const k = await voiceKit({ format: 'auto', refuses: ['opus', 'aac'], plays: ['ogg', 'aac', 'mp3', 'wav'] });
  await k.voice.say('Hello.');
  assert.deepEqual(k.asked, ['opus', 'mp3']);
  assert.deepEqual(k.platform.log.filter((l) => l.startsWith('play')), ['play v1:Hello.']);
  await k.voice.say('Again.');
  assert.deepEqual(k.asked, ['opus', 'mp3', 'mp3'], 'MP3 straight away');
  assert.equal(k.bench.until('v1'), 0, 'it spoke: not benched');
  const w = await voiceKit({ format: 'auto', refuses: ['opus', 'mp3'], plays: ['ogg', 'mp3', 'wav'] });
  await w.voice.sample('v1', 'Hi.');
  assert.deepEqual(w.asked, ['opus', 'mp3', 'wav']);
  const none = await voiceKit({ format: 'auto', refuses: ['opus', 'mp3', 'wav'], plays: ['ogg', 'mp3', 'wav'] });
  await none.voice.say('Hello.');
  assert.deepEqual(none.asked, ['opus', 'mp3', 'wav']);
  assert.deepEqual(none.platform.log.filter((l) => l.startsWith('browser')), ['browser Hello.'], 'then the next voice, as before');
  const chosen = await voiceKit({ format: 'opus', refuses: ['opus'], plays: ['ogg', 'mp3', 'wav'] });
  await chosen.voice.say('Hello.');
  assert.deepEqual(chosen.asked, ['opus'], 'a format the user chose is left alone');
});

test("a voice that refuses every format was refused for something else (a voice's name it doesn't know): once that is put right it is asked for its smallest format again, not for WAV until annai restarts (sound-start 15.4)", async () => {
  const refuses = ['opus', 'mp3', 'wav'];
  const k = await voiceKit({ format: 'auto', refuses, plays: ['ogg', 'mp3', 'wav'] });
  await assert.rejects(k.voice.sample('v1', 'A sample.'), /Invalid request/);
  assert.deepEqual(k.asked.splice(0), ['opus', 'mp3', 'wav']);
  refuses.length = 0; // the name is put right
  await k.voice.sample('v1', 'A sample.');
  assert.deepEqual(k.asked, ['opus']);
});

test("a server that answers a 400 naming instructions is asked again without the style, once, and gets none until annai restarts (phone1-voices)", async () => {
  const k = await voiceKit({ style: 'calm, warm and friendly', refusal: 'Unrecognized request argument supplied: instructions' });
  await k.voice.say('Hello.');
  assert.deepEqual(k.calls, ['say v1 Hello.', 'say v1 Hello. (unstyled)']);
  assert.deepEqual(k.platform.log.filter((l) => l.startsWith('play')), ['play v1:Hello.'], 'it spoke: no other voice');
  assert.equal(k.bench.until('v1'), 0, 'not benched');
  await k.voice.say('Again.');
  assert.deepEqual(k.calls.slice(2), ['say v1 Again. (unstyled)'], 'remembered for the model: straight away without it');
  await k.voice.sample('v1', 'A sample.');
  assert.equal(k.calls.at(-1), 'say v1 A sample. (unstyled)');
  // A 400 that doesn't name it, or a voice with no style, is not this: the next voice takes over, as before.
  const other = await voiceKit({ style: 'calm', refusal: 'Invalid request' });
  await other.voice.say('Hello.');
  assert.deepEqual(other.calls, ['say v1 Hello.']);
  assert.deepEqual(other.platform.log.filter((l) => l.startsWith('browser')), ['browser Hello.']);
  const bare = await voiceKit({ style: '', refusal: 'instructions' });
  await bare.voice.say('Hello.');
  assert.deepEqual(bare.calls, ['say v1 Hello.']);
});

test('a resting voice rests as long as the provider asked, else the usual cooldown (spec §9.6)', () => {
  assert.equal(restFor(new ProviderError('rate', 'x', { retryAfter: 5000 })), 5000);
  assert.equal(restFor(new Error('x')), COOLDOWN_MS);
});

test("a voice that can't connect while the phone is offline rests nothing: the phone's own voice says the sentence, and the voice is asked again at the next once the connection is back (fail-owner-next, 6)", async () => {
  const k = await voiceKit();
  /** @type {any} */ (k.llm).synthesize = async () => { throw new ProviderError('unreachable', 'Failed to fetch'); };
  Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
  try {
    assert.equal(restFor(new ProviderError('unreachable', 'x')), 0);
    assert.equal(restFor(new ProviderError('network', 'x')), 0);
    assert.equal(restFor(new ProviderError('server', 'x')), COOLDOWN_MS, 'offline, a refused or failed answer still rests');
    await k.voice.say('Hello.');
    assert.deepEqual(k.platform.log.filter((l) => l.startsWith('browser')), ['browser Hello.']);
    assert.equal(k.bench.until('v1'), 0, 'not benched');
  } finally {
    delete (/** @type {any} */ (globalThis.navigator)).onLine;
  }
  assert.equal(restFor(new ProviderError('unreachable', 'x')), COOLDOWN_MS, 'online, it rests as before');
  // Back online the voice is asked at the next sentence and speaks: nothing rested it.
  /** @type {any} */ (k.llm).synthesize = async (/** @type {{ modelId: string, text: string }} */ { modelId, text }) => ({ clip: { data: enc.encode(`${modelId}:${text}`), mediaType: 'audio/mpeg' } });
  await k.voice.say('Again.');
  assert.deepEqual(k.platform.log.filter((l) => l.startsWith('play')), ['play v1:Again.'], 'back online, the voice is asked and speaks');
  assert.equal(k.bench.until('v1'), 0, 'and is not benched');
  // The same failure with the phone online rests the voice, as before.
  const online = await voiceKit();
  /** @type {any} */ (online.llm).synthesize = async () => { throw new ProviderError('unreachable', 'Failed to fetch'); };
  await online.voice.say('Hello.');
  assert.ok(online.bench.until('v1') > Date.now() + COOLDOWN_MS - 5_000, 'online: benched');
});

test('listenOnce(): the mic opens, one segment comes back, the mic closes and the session goes back to playback', async () => {
  const k = await voiceKit();
  /** @type {string[]} */
  const who = [];
  const off = k.voice.onLevel((x, w) => { if (x > 0) who.push(w); });
  const heard = k.voice.listenOnce({ seconds: 5 });
  await new Promise((r) => setTimeout(r, 5));
  k.platform.mic.feed(cat(quiet(0.5), await clip('where-lunch'), quiet(1)), 16_000);
  const seg = await heard;
  off();
  assert.ok(seg && seg.ms > 1000);
  assert.deepEqual(k.platform.log, ['mic open', 'mic close']);
  assert.deepEqual(k.platform.sessions, ['play-and-record', 'playback']);
  assert.ok(who.includes('you'));
  assert.equal(await k.voice.transcribe(/** @type {any} */ (seg), 't1'), 'where should we stop for lunch');
  assert.deepEqual(k.calls, ['hear t1 audio/wav']);
  assert.deepEqual(await k.voice.transcribers(), ['t1']);
});

test('listenOnce(): nothing heard in time gives null, and the mic closes', async () => {
  const k = await voiceKit();
  assert.equal(await k.voice.listenOnce({ seconds: 0.02 }), null);
  assert.deepEqual(k.platform.log, ['mic open', 'mic close']);
});

test('Settings → Voice: defaults, and values outside their range fall back', async () => {
  assert.deepEqual(voiceSettings({}), { mode: 'off', pauseMs: 700, silenceSeconds: 20, firstWordsSeconds: 15, keepClips: false, browserVoice: '', rate: 1, closeAfterSeconds: 30, bargeIn: true, keepMusic: false });
  assert.deepEqual(voiceSettings({ voice: { pauseMs: 50, browserVoice: 'Samantha', rate: 1.2 } }), { ...voiceSettings({}), browserVoice: 'Samantha', rate: 1.2 });
  // A live session's quiet spell is 10 to 300 seconds; cutting her off by speaking is on unless turned off (K5).
  assert.deepEqual(voiceSettings({ voice: { closeAfterSeconds: 5, bargeIn: false } }), { ...voiceSettings({}), bargeIn: false });
  assert.equal(voiceSettings({ voice: { closeAfterSeconds: 120 } }).closeAfterSeconds, 120);
  const k = await voiceKit();
  await updateAppSettings(k.ws, { voice: { browserVoice: 'v-en', rate: 0.9 } });
  await k.voice.say('Hi.');
  assert.ok(k.platform.log.includes('play v1:Hi.'));
});

test("a heard line's clip, when the phone refuses the settings read as it is saved: kept, as the last read says (clip-read-next, settings-last-next)", async () => {
  const k = await voiceKit();
  await updateAppSettings(k.ws, { voice: { keepClips: true } });
  const heard = { id: 'h-1', pcm: new Int16Array(1600), rate: 16_000 };
  const kept = await k.voice.keep(heard);
  assert.equal(kept.blobs.length, 1, 'with the read, Keep voice clips keeps the clip');
  const read = k.ws.readJSON;
  k.ws.readJSON = async (/** @type {string} */ scope, /** @type {string} */ path) => {
    if (scope === SYS_SETTINGS && path === APP) throw new DOMException('The read was refused.', 'UnknownError');
    return read.call(k.ws, scope, path);
  };
  assert.deepEqual(await k.voice.keep(heard), kept, 'refused, the last read answers: the clip is kept');
  k.ws.readJSON = read;
});

test('a microphone that fails to open sets the audio session back to playback, and the error goes on (spec §10.1)', async () => {
  const k = await voiceKit({ micFails: 'NotAllowedError' });
  await assert.rejects(k.voice.open({ kind: 'record', onSegment: () => {}, onError: () => {} }), /Permission denied/);
  assert.deepEqual(k.platform.sessions, ['play-and-record', 'playback'], "the car's music leaves the call-quality route");
});

// Plan ahead, part 5: her voice made ahead (docs/superpowers/specs/2026-12-07-plan-ahead-5-clips-design.md, §2.3, §3).
const PIECE = 'Coming up is Kestrel Bridge. Look left as you cross.';

test('firstVoice: Speech out\'s first voice as the config has it, rests ignored; null when that is the phone\'s own, none, or a voice whose ability is switched off or whose type isn\'t running (never the voice after it); its sound leaves out stream and voices; its address and Extra request fields, the ability\'s and its own, change its key (part 5, §2.2, §2.3)', async () => {
  const k = await voiceKit({ style: 'warm' });
  const first = await k.voice.firstVoice();
  assert.deepEqual(first, { id: 'v1', name: 'tts', providerId: 'tts', baseUrl: '', sound: { audioOut: ['opus', 'aac', 'mp3', 'flac', 'wav'], format: 'mp3', style: 'warm' }, extra: [{}, {}] });
  k.bench.bench('v1', 180_000, Date.now());
  assert.deepEqual(await k.voice.firstVoice(), first, 'a resting first voice is still the first');
  const cfg = await k.llm.config();
  /** @param {(c: any) => void} change */
  const read = async (change) => {
    const c = structuredClone(cfg);
    change(c);
    k.llm.config = async () => c;
    return k.voice.firstVoice();
  };
  assert.equal(await read((c) => { c.roles['speech-out'].models = ['browser-voice', 'v1']; }), null, 'the phone\'s own first');
  // With no speech in this browser the phone's own still comes first by the config: v1 speaks then, but makes no clip (and deletes none).
  k.platform.synth.available = () => false;
  assert.equal(await k.voice.firstVoice(), null);
  k.platform.synth.available = () => true;
  assert.equal(await read((c) => { c.roles['speech-out'].models = []; }), null, 'none');
  // Its ability switched off on its provider's page: it can't speak, so none, though Speech out still lists it first.
  assert.equal(await read((c) => { c.providers.po.user.abilities.voice.on = false; }), null, 'its ability switched off');
  // The same before another provider's voice that can speak: none, never that next one, whose clips would replace its own.
  assert.equal(await read((c) => {
    c.providers.po.user.abilities.voice.on = false;
    c.providers.pv = { id: 'pv', plugin: 'p', template: null, user: { abilities: { voice: { kind: 'voice', type: 'say' } } } };
    c.models.v2 = { id: 'v2', provider: 'pv', ability: 'voice', template: null, user: { providerId: 'tts-2' } };
    c.roles['speech-out'].models = ['v1', 'v2', 'browser-voice'];
  }), null, 'its ability switched off, another provider\'s voice next');
  // A voice whose type isn't running (its plugin held, failed or switched off), before another provider's that runs: none, never that next one,
  // whose clips would replace its own.
  assert.equal(await read((c) => {
    c.providers.pz = { id: 'pz', plugin: 'p', template: null, user: { abilities: { voice: { kind: 'voice', type: 'gone' } } } };
    c.models.v0 = { id: 'v0', provider: 'pz', ability: 'voice', template: null, user: { providerId: 'tts-0' } };
    c.roles['speech-out'].models = ['v0', 'v1', 'browser-voice'];
  }), null, 'its type isn\'t running');
  const types = k.llm.types;
  k.llm.types = () => new Map([['hear', { speech: 'in' }]]);
  assert.equal(await read(() => {}), null, 'its type isn\'t running, the phone\'s own next');
  k.llm.types = types;
  const travels = await read((c) => { c.models.v1.user.tunables = { style: 'warm', stream: true, voices: ['alloy', 'nova'] }; });
  assert.deepEqual(travels, first, 'how it travels and the voices it offers are no part of how it sounds');
  assert.equal(await aheadKey(/** @type {any} */ (travels), PIECE), await aheadKey(/** @type {any} */ (first), PIECE));
  // A voice set in the model's or the ability's Extra request fields (a request merges both over its body), or the ability's own address: another
  // sound, so another key, and no clip of the old one plays.
  const key = await aheadKey(/** @type {any} */ (first), PIECE);
  const model = await read((c) => { c.models.v1.user.extraBody = { voice: 'nova', speed: 1.5 }; });
  assert.deepEqual(model?.extra, [{}, { voice: 'nova', speed: 1.5 }]);
  const ability = await read((c) => { c.providers.po.user.abilities.voice.extraBody = { voice: 'nova' }; });
  assert.deepEqual(ability?.extra, [{ voice: 'nova' }, {}]);
  const address = await read((c) => { c.providers.po.user.abilities.voice.baseUrl = 'https://voices.example/v1'; });
  assert.equal(address?.baseUrl, 'https://voices.example/v1');
  const provider = await read((c) => { c.providers.po.user.baseUrl = 'https://other.example/v1'; });
  assert.equal(provider?.baseUrl, 'https://other.example/v1', "the provider's address, which the ability takes when it has none");
  const keys = await Promise.all([model, ability, address, provider].map((v) => aheadKey(/** @type {any} */ (v), PIECE)));
  assert.equal(new Set([key, ...keys]).size, 5);
});

test("a prepared piece said by the very tap that unlocks sound waits for the unlock's silent clip to have started, as both play on one element: taken over, the unlock failed though the piece was heard, and the next spot's piece came silent; one that never starts holds the piece 3 s at most", async () => {
  const k = await voiceKit();
  const trip = await createTrip(k.ws, { title: 'Big Sur' });
  const first = /** @type {any} */ (await k.voice.firstVoice());
  await k.ws.write(trip, AHEAD_DIR + (await aheadKey(first, PIECE)), enc.encode('kept clip'), { author: 'system', type: 'audio/mpeg' });
  // The one element: a clip that comes while the silent one is starting makes that one's play() fail, as browsers do (AbortError).
  /** @type {(ok: boolean) => void} */
  let started = () => {};
  k.platform.player.unlock = () => new Promise((r) => { started = r; });
  const play = k.platform.player.play;
  k.platform.player.play = (/** @type {any[]} */ ...a) => { started(false); return /** @type {any} */ (play)(...a); };
  k.voice.unlock();
  const done = k.voice.say(PIECE, { trip });
  await new Promise((r) => { setTimeout(r, 50); });
  assert.ok(!k.platform.log.includes('play kept clip'), 'not over the silent clip still starting');
  started(true);
  assert.equal((await done).said, 1);
  assert.ok(k.platform.log.includes('play kept clip'));
  assert.equal(k.voice.unlocked, true, 'so the next spot is said');

  const n = await voiceKit();
  const there = await createTrip(n.ws, { title: 'Big Sur' });
  await n.ws.write(there, AHEAD_DIR + (await aheadKey(first, PIECE)), enc.encode('kept clip'), { author: 'system', type: 'audio/mpeg' });
  n.platform.player.unlock = () => new Promise(() => {});
  n.voice.unlock();
  const t0 = Date.now();
  assert.equal((await n.voice.say(PIECE, { trip: there })).said, 1);
  const waited = Date.now() - t0;
  assert.ok(waited >= 2900 && waited < 10_000, `${waited} ms`);
  assert.ok(n.platform.log.includes('play kept clip'));
});

test("a prepared piece asked for just after annai starts, before the plugins that bring the voices' types have, waits for them (llm.ready) and plays its kept clip with no request, not another voice", async () => {
  const k = await voiceKit();
  const trip = await createTrip(k.ws, { title: 'Big Sur' });
  const first = /** @type {any} */ (await k.voice.firstVoice());
  await k.ws.write(trip, AHEAD_DIR + (await aheadKey(first, PIECE)), enc.encode('kept clip'), { author: 'system', type: 'audio/mpeg' });
  const types = k.llm.types;
  let up = () => {};
  Object.assign(k.llm, { types: () => new Map(), ready: new Promise((r) => { up = () => { k.llm.types = types; r(undefined); }; }) });
  const done = k.voice.say(PIECE, { trip });
  await new Promise((r) => { setTimeout(r, 50); });
  up();
  assert.deepEqual((await done).voices, ['tts']);
  assert.deepEqual(k.platform.log.filter((l) => l.startsWith('play') || l.startsWith('browser')), ['play kept clip']);
  assert.deepEqual(k.calls, []);
});

test('say() with a trip plays the kept clip of the whole text, with no request, even while the first voice rests; with none, a missing content, a failed read, the phone\'s own voice first or a Test, the usual way (part 5, §3)', async () => {
  const k = await voiceKit();
  const trip = await createTrip(k.ws, { title: 'Big Sur' });
  const first = /** @type {any} */ (await k.voice.firstVoice());
  const path = AHEAD_DIR + (await aheadKey(first, PIECE));
  await k.ws.write(trip, path, enc.encode('kept clip'), { author: 'system', type: 'audio/mpeg' });
  k.bench.bench('v1', 180_000, Date.now());
  const done = await k.voice.say(PIECE, { trip });
  assert.deepEqual(k.platform.log.filter((l) => l.startsWith('play') || l.startsWith('browser')), ['play kept clip']);
  assert.deepEqual(k.calls, [], 'no voice was asked');
  assert.deepEqual([done.sentences, done.said, done.voices], [[PIECE], 1, ['tts']]);
  // A Test never looks one up: v1 rests, so the phone's own voice says it.
  k.platform.log.length = 0;
  await k.voice.say(PIECE, { trip, test: true });
  assert.ok(!k.platform.log.includes('play kept clip'));
  k.bench.clear('v1');
  // Other words, or no trip: no clip.
  for (const [text, o] of /** @type {const} */ ([['Another piece.', { trip }], [PIECE, {}]])) {
    k.platform.log.length = 0;
    k.calls.length = 0;
    await k.voice.say(text, o);
    assert.ok(!k.platform.log.includes('play kept clip'), text);
    assert.ok(k.calls.length > 0);
  }
  // A file whose content is missing from storage, and a read that fails: the usual way.
  const entry = /** @type {any} */ (await k.ws.read(trip, path)).entry;
  await k.ws.store.tx(['blobs'], 'readwrite', (/** @type {any} */ t) => t.deleteBlob(entry.hash));
  k.calls.length = 0;
  assert.equal((await k.voice.say(PIECE, { trip })).said, 2);
  assert.equal(k.calls.length, 2);
  const read = k.ws.read;
  k.ws.read = async () => { throw new Error('the store is closed'); };
  k.calls.length = 0;
  assert.equal((await k.voice.say(PIECE, { trip })).said, 2);
  assert.equal(k.calls.length, 2);
  k.ws.read = read;
  // The phone's own voice first: nothing is looked up, it speaks.
  const cfg = await k.llm.config();
  k.llm.config = async () => ({ ...cfg, roles: { ...cfg.roles, 'speech-out': { models: ['browser-voice', 'v1'], level: 'off' } } });
  k.platform.log.length = 0;
  await k.voice.say(PIECE, { trip });
  assert.deepEqual(k.platform.log.filter((l) => l.startsWith('browser')), ['browser Coming up is Kestrel Bridge.', 'browser Look left as you cross.']);
});

test('makeAhead: a whole clip in that voice, never a stream though a tap unlocked sound, traced where every speech-out request is (the system\'s log), with the voice\'s wait plus a second per second of its estimated speech; an empty reply is a failure, never a clip (part 5, §2.3)', async () => {
  const k = await voiceKit({ streams: true });
  await k.voice.unlock();
  /** @type {any[]} */
  const asked = [];
  const synthesize = k.llm.synthesize;
  k.llm.synthesize = async (/** @type {any} */ c) => { asked.push(c); return synthesize(c); };
  const first = /** @type {any} */ (await k.voice.firstVoice());
  const clip = await k.voice.makeAhead(PIECE, { voice: first, signal: new AbortController().signal });
  assert.equal(new TextDecoder().decode(clip.data), `v1:${PIECE}`);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].stream, undefined, 'asked whole');
  assert.equal(asked[0].scope, 'sys', 'never in the trip: making a clip is no change to it');
  assert.equal(asked[0].extraMs, Math.ceil(estimateSeconds(PIECE) * 1000));
  // Today's path, for the same voice: a stream once unlocked, traced where it always was, no extra wait.
  await k.voice.say('One more.');
  assert.equal(asked[1].stream, true);
  assert.equal(asked[1].extraMs, undefined);
  assert.equal(asked[1].scope, 'sys');
  // A reply with no bytes (a reader of a third party's voice that doesn't check): kept, it would be a file that never plays.
  k.llm.synthesize = async () => ({ clip: { data: new Uint8Array(0), mediaType: 'audio/mpeg' } });
  await assert.rejects(k.voice.makeAhead(PIECE, { voice: first, signal: new AbortController().signal }), (e) => e instanceof ProviderError && e.kind === 'server');
});

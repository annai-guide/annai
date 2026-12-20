import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Speaker, speechOutEntries, wordStart } from '../../src/core/voice/speaker.js';
import { fakePlatform, fakeVoices } from './voice-fakes.js';
import { useClock } from './clock.js';

/** @param {ReturnType<typeof fakeVoices>} v @param {ReturnType<typeof fakePlatform>} p */
const speaker = (v, p) => new Speaker({ entries: v.entries, synthesize: v.synthesize, bench: v.bench, platform: () => /** @type {any} */ (p), session: (t) => p.session(t), locale: 'en' });
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const plays = (/** @type {string[]} */ log) => log.filter((l) => l.startsWith('play ') || l.startsWith('browser ')).map((l) => l.replace(/^\S+ /, ''));

test('sentences play as they stream in, and the next is fetched while one plays (spec §10.1)', async (t) => {
  useClock(t);
  const p = fakePlatform();
  const v = fakeVoices(['v1']);
  const u = speaker(v, p).begin();
  u.feed('Bixby Bridge is two miles ahead. When it op');
  await tick(5);
  assert.deepEqual(v.log, ['fetch v1 Bixby Bridge is two miles ahead.'], 'the first sentence goes before the rest has arrived');
  u.feed('Bixby Bridge is two miles ahead. When it opened in 1932, it was tall! Want a stop');
  u.end('Bixby Bridge is two miles ahead. When it opened in 1932, it was tall! Want a stop?');
  const done = await u.done;
  assert.deepEqual(plays(p.log), ['v1:Bixby Bridge is two miles ahead.', 'v1:When it opened in 1932, it was tall!', 'v1:Want a stop?']);
  assert.equal(done.said, 3);
  assert.equal(done.cut, null);
  assert.equal(done.failed, null);
  assert.equal(done.heard, 'Bixby Bridge is two miles ahead. When it opened in 1932, it was tall! Want a stop?');
  assert.deepEqual(p.sessions, ['playback'], 'playback while she speaks: heard with the silent switch on (spec §10.1)');
});

test('the next clip is fetched while one plays: no gap waiting for it', async (t) => {
  useClock(t);
  const p = fakePlatform({ playMs: 30 });
  const v = fakeVoices(['v1'], { fetchMs: 5 });
  const u = speaker(v, p).begin();
  u.end('One. Two. Three.');
  await tick(20); // the first clip is playing
  assert.deepEqual(v.log, ['fetch v1 One.', 'fetch v1 Two.']);
  await u.done;
});

test('a voice that fails partway is benched; the same sentence plays on the next voice, and so does the rest (spec §10.1)', async (t) => {
  useClock(t);
  const p = fakePlatform();
  const v = fakeVoices(['v1', 'v2'], { failing: { v1: 'Second' } });
  const u = speaker(v, p).begin();
  u.end('First thing. Second thing. Third thing.');
  const done = await u.done;
  assert.deepEqual(plays(p.log), ['v1:First thing.', 'v2:Second thing.', 'v2:Third thing.']);
  assert.deepEqual(v.benched, ['v1']);
  assert.equal(done.said, 3);
  assert.deepEqual(done.voices, ['v1', 'v2']);
});

test("a sentence no voice could say keeps her last sound's time as the end: what the window after she spoke counts from is when the sentence before it ended, not when the failing voice gave up", async (t) => {
  useClock(t);
  const p = fakePlatform({ playMs: 100 });
  const v = fakeVoices(['v1'], { failing: { v1: 'Second' }, fetchMs: 500 });
  const u = speaker(v, p).begin();
  const t0 = Date.now();
  u.end('First sentence here. Second sentence follows.');
  const done = await u.done;
  assert.equal(done.failed, 'no-voice');
  assert.equal(done.heard, 'First sentence here.');
  assert.equal(done.endedAt - t0, 600, 'the first sentence ended 600 ms on (500 ms fetched, 100 ms played); the second failed at 1000 ms');
});

test('done names the voices that failed and why, for the Voice test to say before who spoke (the second emulator re-check, N39)', async (t) => {
  useClock(t);
  const p = fakePlatform();
  const v = fakeVoices(['v1', 'v2'], { failing: { v1: true } });
  const u = speaker(v, p).begin();
  u.end('One thing.');
  const done = await u.done;
  assert.deepEqual(done.voices, ['v2']);
  assert.deepEqual(done.failedVoices.map((f) => [f.name, f.why]), [['v1', 'v1 failed']]);
  assert.ok(done.failedVoices[0].error instanceof Error, 'the error itself, for the Voice test to put in words');
  const ok = fakeVoices(['v1']);
  const u2 = speaker(ok, fakePlatform()).begin();
  u2.end('Fine.');
  assert.deepEqual((await u2.done).failedVoices, []);
});

test('a voice that fails and rests nothing (the phone is offline: voice.js restFor) is asked again for each sentence, and listed once among the failed voices (fail-owner-next, fix 2)', async (t) => {
  useClock(t);
  const p = fakePlatform();
  const v = fakeVoices(['v1'], { failing: { v1: true }, browser: true });
  const u = new Speaker({ entries: v.entries, synthesize: v.synthesize, bench: () => {}, platform: () => /** @type {any} */ (p), locale: 'en' }).begin();
  u.end('First thing. Second thing. Third thing.');
  const done = await u.done;
  assert.deepEqual(v.log.filter((l) => l.startsWith('fetch')).map((l) => l.split(' ')[1]), ['v1', 'v1', 'v1'], 'asked for each sentence: nothing rested it');
  assert.deepEqual(done.failedVoices.map((f) => [f.name, f.why]), [['v1', 'v1 failed']], 'listed once, as the Voice test says it once');
  assert.deepEqual(done.voices, ['Browser voice']);
});

test("a fallback voice's read-ahead that the first voice's turn makes unwanted is aborted, not left running: with the first voice failing and nothing resting it (offline), each sentence asks it first, and what the fallback was fetching for the next sentence stops (fail-owner-next, round 2 item 4)", async (t) => {
  useClock(t);
  const p = fakePlatform({ playMs: 5 });
  const entries = [{ id: 'v1', name: 'v1', kind: /** @type {const} */ ('api') }, { id: 'v2', name: 'v2', kind: /** @type {const} */ ('api') }];
  /** The fallback's requests in flight. */
  let running = 0;
  /** How many of them were in flight each time the first voice was asked. @type {number[]} */
  const whenAsked = [];
  /** @type {string[]} */
  const aborted = [];
  const synthesize = (/** @type {{ id: string }} */ entry, /** @type {string} */ text, /** @type {AbortSignal} */ signal) => new Promise((resolve, reject) => {
    if (entry.id === 'v1') {
      whenAsked.push(running);
      setTimeout(() => reject(Object.assign(new Error('v1 failed'), { kind: 'network' })), 1);
      return;
    }
    running++;
    let over = false;
    const done = setTimeout(() => { over = true; running--; resolve({ data: new TextEncoder().encode(`v2:${text}`), mediaType: 'audio/mpeg' }); }, 30);
    signal.addEventListener('abort', () => {
      if (over) return;
      over = true;
      running--;
      clearTimeout(done);
      aborted.push(text);
      reject(new DOMException('Stopped.', 'AbortError'));
    }, { once: true });
  });
  const u = new Speaker({ entries: async () => entries, synthesize: /** @type {any} */ (synthesize), bench: () => {}, platform: () => /** @type {any} */ (p), locale: 'en' }).begin();
  u.end('First thing. Second thing. Third thing.');
  const done = await u.done;
  assert.deepEqual(plays(p.log), ['v2:First thing.', 'v2:Second thing.', 'v2:Third thing.']);
  assert.equal(done.said, 3);
  assert.deepEqual(whenAsked, [0, 0, 0], 'the fallback has nothing in flight for a sentence by the time the first voice is asked for it again');
  assert.deepEqual(aborted, ['Second thing.', 'Third thing.'], 'the two read-aheads the first voice made unwanted were aborted when dropped');
});

test('the browser voice speaks when it comes first, or when every API voice failed; a cut is kept by word', async (t) => {
  useClock(t);
  const p = fakePlatform({ playMs: 40 });
  const v = fakeVoices(['v1'], { failing: { v1: true }, browser: true });
  const s = speaker(v, p);
  const u = s.begin();
  u.end('Bixby Bridge is two miles ahead. Want a stop?');
  await tick(20);
  assert.equal(s.speaking, true);
  assert.equal(s.stop(), true);
  const done = await u.done;
  assert.deepEqual(plays(p.log), ['Bixby Bridge is two miles ahead.']);
  assert.deepEqual(done.cut, { index: 0, at: 6 });
  assert.equal(done.heard, 'Bixby…');
  assert.equal(done.said, 0);
  assert.equal(s.speaking, false);
});

test('cut off while a clip is still downloading: done settles at once, nothing plays, the download stops', async (t) => {
  useClock(t);
  const p = fakePlatform();
  const v = fakeVoices(['v1'], { fetchMs: 200 });
  const u = speaker(v, p).begin();
  u.end('One more thing. And another.');
  await tick(10);
  const t0 = Date.now();
  u.stop();
  const done = await u.done;
  assert.ok(Date.now() - t0 < 50);
  assert.deepEqual(plays(p.log), []);
  assert.ok(v.log.includes('aborted v1 One more thing.'));
  assert.deepEqual(done.cut, { index: 0, at: 0 });
  assert.equal(done.heard, '');
});

test('cut off between sentences, while the rest is still being written: what was said is kept', async (t) => {
  useClock(t);
  const p = fakePlatform();
  const v = fakeVoices(['v1']);
  const u = speaker(v, p).begin();
  u.feed('One. Two is on its w');
  await tick(60);
  u.stop();
  const done = await u.done;
  assert.deepEqual(plays(p.log), ['v1:One.']);
  assert.equal(done.said, 1);
  assert.deepEqual(done.cut, { index: 1, at: 0 });
  assert.equal(done.heard, 'One.');
});

test('a cut in a clip is kept by the fraction played, back to a word', async (t) => {
  useClock(t);
  const p = fakePlatform({ playMs: 100 });
  const v = fakeVoices(['v1']);
  const u = speaker(v, p).begin();
  u.end('Bixby Bridge is two miles ahead.');
  await tick(30);
  u.stop();
  const done = await u.done;
  assert.deepEqual(done.cut, { index: 0, at: wordStart('Bixby Bridge is two miles ahead.', 0.5) });
  assert.equal(done.heard, 'Bixby Bridge is…');
  assert.equal(wordStart('Bixby Bridge is two miles ahead.', 0.5), 15);
  assert.equal(wordStart('Bixby', 0.5), 0);
  assert.equal(wordStart('Bixby', 1), 5);
});

test('utterances play one after another; a stop cuts them all', async (t) => {
  useClock(t);
  const p = fakePlatform();
  const v = fakeVoices(['v1']);
  const s = speaker(v, p);
  const a = s.begin();
  const b = s.begin();
  b.end('Second.');
  a.end('First.');
  await Promise.all([a.done, b.done]);
  assert.deepEqual(plays(p.log), ['v1:First.', 'v1:Second.']);
  const c = s.begin();
  const d = s.begin();
  c.end('A one. A two.');
  d.end('Never said.');
  await tick(10);
  s.stop();
  const [dc, dd] = await Promise.all([c.done, d.done]);
  assert.ok(dc.cut);
  assert.equal(dd.said, 0);
  assert.ok(!plays(p.log).includes('v1:Never said.'));
});

test('no voice works, or the page may not play sound yet: done says so, and a blocked page benches no voice', async (t) => {
  useClock(t);
  const blank = speaker(fakeVoices([]), fakePlatform()).begin();
  blank.end('   ');
  assert.equal((await blank.done).failed, null, 'nothing to say is no failure');
  const u = speaker(fakeVoices([]), fakePlatform()).begin();
  u.end('Hello.');
  assert.equal((await u.done).failed, 'no-voice');
  const v = fakeVoices(['v1']);
  const w = speaker(v, fakePlatform({ blocked: true })).begin();
  w.end('Hello.');
  const blocked = await w.done;
  assert.equal(blocked.failed, 'blocked');
  assert.deepEqual(v.benched, []);
  const x = new Speaker({ ...fakeVoices(['v1']), platform: () => null }).begin();
  x.end('Hello.');
  assert.equal((await x.done).failed, 'no-voice');
});

test("a failed read of the voice list ends the line as failed with no voice: its end never fails, it stops counting as being said, and quiet() settles (a quiet() that never settled froze the next live session)", async (t) => {
  useClock(t);
  const p = fakePlatform();
  const v = fakeVoices(['v1']);
  let reads = 0;
  const s = new Speaker({ ...v, entries: async () => { reads++; throw new Error('the store could not be read'); }, platform: () => /** @type {any} */ (p), locale: 'en' });
  const u = s.begin();
  u.end('Hello.');
  const done = await u.done;
  assert.equal(done.failed, 'no-voice');
  assert.equal(done.heard, '');
  assert.equal(reads, 1);
  assert.equal(s.speaking, false, 'it left the lines being said');
  const quiet = await Promise.race([s.quiet().then(() => 'quiet'), tick(200).then(() => 'still waiting')]);
  assert.equal(quiet, 'quiet');
  // The next line, once the list reads again, speaks.
  const next = new Speaker({ ...v, platform: () => /** @type {any} */ (p), locale: 'en' }).begin();
  next.end('Hello again.');
  assert.equal((await next.done).failed, null);
});

test('the speech-out entries that can speak now, in their order (spec §9.6)', () => {
  /** @type {any} */
  const cfg = {
    providers: {
      'pv-o': { id: 'pv-o', plugin: 'p', template: null, user: { abilities: { voice: { kind: 'voice', type: 'say' } } } },
      'pv-i': { id: 'pv-i', plugin: 'p', template: null, user: { abilities: { transcription: { kind: 'transcription', type: 'hear' } } } },
    },
    models: { 'm-o': { id: 'm-o', provider: 'pv-o', ability: 'voice', template: null, user: { providerId: 'tts', name: 'Marin' } }, 'm-i': { id: 'm-i', provider: 'pv-i', ability: 'transcription', template: null, user: { providerId: 'asr' } } },
    roles: { 'speech-out': { models: ['m-o', 'browser-voice', 'm-i', 'm-gone'], level: 'off' } },
  };
  const types = new Map([['say', { speech: 'out' }], ['hear', { speech: 'in' }]]);
  const ids = (/** @type {any} */ c) => speechOutEntries(cfg, { types, until: () => 0, now: 1, browser: true, ...c }).map((e) => `${e.kind}:${e.name}`);
  assert.deepEqual(ids({}), ['api:Marin', 'browser:Browser voice']);
  assert.deepEqual(ids({ until: (/** @type {string} */ id) => (id === 'm-o' ? 5 : 0) }), ['browser:Browser voice']);
  assert.deepEqual(ids({ browser: false }), ['api:Marin']);
  assert.deepEqual(speechOutEntries({ ...cfg, roles: {} }, { types, until: () => 0, now: 1, browser: true }).map((e) => e.id), ['browser-voice']);
});

// The shell's bar off a trip's screens follows this (a reminder said while she sleeps can be stopped by a tap there): told once as the first utterance
// begins, not again while a second queues behind it, and once as the last ends, however it ends (spoken to its end, or stopped).
test("onSpeaking tells each change of outLoud: on as the first begins, off once the last has ended or been stopped; a voice's Test tells nothing", async (t) => {
  useClock(t);
  const p = fakePlatform({ playMs: 10 });
  const v = fakeVoices(['v1']);
  const s = speaker(v, p);
  /** @type {boolean[]} */
  const told = [];
  const off = s.onSpeaking((x) => told.push(x));
  const a = s.begin();
  const b = s.begin();
  assert.deepEqual(told, [true], 'one change for two utterances');
  a.end('Leave for the pier by 14:10.');
  await a.done;
  assert.deepEqual(told, [true], 'the second still waits to be said');
  b.end('Check out by 11.');
  await b.done;
  assert.deepEqual(told, [true, false]);
  const c = s.begin();
  assert.equal(s.stop(), true);
  await c.done;
  assert.deepEqual(told, [true, false, true, false], 'a stop ends it too');
  const testing = s.begin({ test: true });
  assert.equal(s.outLoud, false, "a voice's Test isn't followed");
  assert.equal(s.speaking, true, 'though it is being said');
  testing.end('Hello.');
  await testing.done;
  assert.deepEqual(told, [true, false, true, false], "a voice's Test tells nothing");
  off();
  const d = s.begin();
  d.end('Gone.');
  await d.done;
  assert.deepEqual(told, [true, false, true, false], 'let go: told nothing');
});

// Plan ahead, part 5: her voice kept for a whole text, played before any sentence (docs/superpowers/specs/2026-12-07-plan-ahead-5-clips-design.md, §3).
const KEPT_TEXT = 'Coming up is Kestrel Bridge. Look left as you cross.';
/** A lookup that found the whole text kept, in v1. @param {string} [text] @param {string} [bytes] */
const kept = (text = KEPT_TEXT, bytes = `kept:${text}`) => Promise.resolve({ clip: { data: new TextEncoder().encode(bytes), mediaType: 'audio/mpeg' }, voice: { id: 'v1', name: 'v1', kind: /** @type {const} */ ('api') }, text });

test('a kept clip plays its whole text with no request: one take, one sentence said; the session as a sentence\'s (part 5, §3)', async (t) => {
  useClock(t);
  const p = fakePlatform();
  const v = fakeVoices(['v1']);
  const u = speaker(v, p).begin({ ahead: kept() });
  u.end(KEPT_TEXT);
  const done = await u.done;
  assert.deepEqual(plays(p.log), [`kept:${KEPT_TEXT}`]);
  assert.deepEqual(v.log, [], 'nothing was asked of any voice');
  assert.deepEqual(done.sentences, [KEPT_TEXT]);
  assert.equal(done.said, 1);
  assert.equal(done.cut, null);
  assert.equal(done.failed, null);
  assert.equal(done.heard, KEPT_TEXT);
  assert.deepEqual(done.voices, ['v1']);
  assert.deepEqual(p.sessions, ['playback']);
});

test("a kept clip's end is when its playback ended, which the window after she spoke counts from, not when it began (part 5, §3)", async (t) => {
  useClock(t);
  const p = fakePlatform({ playMs: 300 });
  const v = fakeVoices(['v1']);
  const u = speaker(v, p).begin({ ahead: kept() });
  const t0 = Date.now();
  u.end(KEPT_TEXT);
  const done = await u.done;
  assert.equal(done.heard, KEPT_TEXT);
  assert.equal(done.endedAt - t0, 300, 'her last sound ended 300 ms after the clip began to play');
});

test('a kept clip stopped mid-way: cut at the word the fraction reaches, heard up to there; none in Japanese, which has no spaces (part 5, §3)', async (t) => {
  useClock(t);
  const p = fakePlatform({ playMs: 100 });
  const v = fakeVoices(['v1']);
  const u = speaker(v, p).begin({ ahead: kept() });
  u.end(KEPT_TEXT);
  await tick(30);
  u.stop();
  const done = await u.done;
  assert.deepEqual(done.cut, { index: 0, at: wordStart(KEPT_TEXT, 0.5) });
  assert.equal(done.said, 0);
  assert.equal(done.heard, `${KEPT_TEXT.slice(0, wordStart(KEPT_TEXT, 0.5))}…`);
  const ja = '間もなくケストレル橋です。渡るときに左をご覧ください。';
  const pj = fakePlatform({ playMs: 100 });
  const uj = speaker(fakeVoices(['v1']), pj).begin({ ahead: kept(ja) });
  uj.end(ja);
  await tick(30);
  uj.stop();
  const dj = await uj.done;
  assert.deepEqual(dj.cut, { index: 0, at: 0 });
  assert.equal(dj.heard, '');
});

test('a kept clip the page may not play fails as blocked and tells onBlocked; one that won\'t play otherwise goes the usual way from the first sentence, benching nothing; none found, the usual way (part 5, §3)', async (t) => {
  useClock(t);
  const blocked = fakePlatform({ blocked: true });
  let told = 0;
  const v = fakeVoices(['v1']);
  const s = new Speaker({ entries: v.entries, synthesize: v.synthesize, bench: v.bench, platform: () => /** @type {any} */ (blocked), locale: 'en', onBlocked: () => { told++; } });
  const b = s.begin({ ahead: kept() });
  b.end(KEPT_TEXT);
  const bd = await b.done;
  assert.equal(bd.failed, 'blocked');
  assert.equal(told, 1);
  assert.deepEqual(v.log, []);
  // A file that won't decode: the player refuses it with an error of its own.
  const p = fakePlatform();
  const play = p.player.play;
  p.player.play = (clip, o) => (new TextDecoder().decode(clip.data).startsWith('kept:') ? Promise.reject(new Error("The voice's audio couldn't be played.")) : play(clip, o));
  const w = fakeVoices(['v1']);
  const u = speaker(w, p).begin({ ahead: kept() });
  u.end(KEPT_TEXT);
  const done = await u.done;
  assert.deepEqual(plays(p.log), ['v1:Coming up is Kestrel Bridge.', 'v1:Look left as you cross.']);
  assert.deepEqual(w.benched, []);
  assert.equal(done.said, 2);
  assert.equal(done.failed, null);
  // No clip kept: the usual way.
  const q = fakePlatform();
  const x = fakeVoices(['v1']);
  const n = speaker(x, q).begin({ ahead: Promise.resolve(null) });
  n.end(KEPT_TEXT);
  assert.equal((await n.done).said, 2);
  assert.deepEqual(plays(q.log), ['v1:Coming up is Kestrel Bridge.', 'v1:Look left as you cross.']);
});

test('a kept clip waits its turn behind what is being said (part 5, §3)', async (t) => {
  useClock(t);
  const p = fakePlatform();
  const v = fakeVoices(['v1']);
  const s = speaker(v, p);
  const a = s.begin();
  const b = s.begin({ ahead: kept() });
  b.end(KEPT_TEXT);
  a.end('First. Second.');
  await Promise.all([a.done, b.done]);
  assert.deepEqual(plays(p.log), ['v1:First.', 'v1:Second.', `kept:${KEPT_TEXT}`]);
});

test('a kept clip under an open microphone (Live listening, a tap) plays without setting the session to playback, which would stop the microphone hearing (part 5, §3)', async (t) => {
  useClock(t);
  const p = fakePlatform();
  p.input = { label: 'iPhone Microphone', deviceId: 'phone' };
  await p.mic.open({ onFrames: () => {}, onError: () => {} });
  const v = fakeVoices(['v1']);
  const u = speaker(v, p).begin({ ahead: kept() });
  u.end(KEPT_TEXT);
  const done = await u.done;
  assert.deepEqual(plays(p.log), [`kept:${KEPT_TEXT}`]);
  assert.equal(done.said, 1);
  assert.deepEqual(p.sessions, [], 'no playback while the microphone listens');
});

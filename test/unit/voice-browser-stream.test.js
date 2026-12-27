// The stream player's page side (the pops investigation, 2026-10-23): what the player worklet reports, turned into queued(),
// playedMs, the glow and the per-reply numbers. The worklet itself is tested rendered, in the browser suite live-player.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workletStream } from '../../src/plugins/voice-browser/index.js';

/** A player worklet's node, by its port: what was posted to it, and reports sent back. */
function fakeNode() {
  /** @type {any[]} */
  const posted = [];
  /** @type {any[][]} */
  const transfers = [];
  const node = {
    disconnected: false,
    port: {
      /** @type {((e: any) => void) | null} */
      onmessage: null,
      closed: false,
      close() { node.port.closed = true; },
      /** @param {any} m @param {any[]} [t] */
      postMessage(m, t = []) {
        posted.push(m);
        transfers.push(t);
      },
    },
    disconnect() { node.disconnected = true; },
    /** @param {Partial<import('../../src/plugins/voice-browser/index.js').Report>} r */
    report(r) {
      node.port.onmessage?.({ data: { frame: 0, played: 0, read: 0, had: 0, level: 0, playing: false, dry: false, done: false, holes: 0, holeFrames: 0, waited: 0, ...r } });
    },
  };
  return { node, posted, transfers };
}

/** A stream at 24 kHz into a 48 kHz context whose clock is clock.now (s). */
function stream(stallMs = 1000) {
  const { node, posted, transfers } = fakeNode();
  const clock = { now: 0 };
  /** @type {number[]} */
  const levels = [];
  const s = workletStream(node, { rate: 24_000, sampleRate: 48_000, now: () => clock.now, onLevel: (x) => levels.push(x), running: Promise.resolve(true), stallMs });
  return { s, node, posted, transfers, clock, levels };
}

test('each piece goes to the worklet as a copy of its own, transferred; the caller keeps theirs', () => {
  const { s, posted, transfers } = stream();
  const pcm = new Int16Array([1, 2, 3]);
  s.push(pcm);
  s.push(new Int16Array(0)); // nothing: not sent
  assert.equal(posted.length, 1);
  assert.deepEqual([...posted[0]], [1, 2, 3]);
  assert.notEqual(posted[0].buffer, pcm.buffer);
  assert.deepEqual(transfers[0], [posted[0].buffer]);
  assert.deepEqual([...pcm], [1, 2, 3]);
});

test('queued() counts the pieces the worklet has not played past; run dry and faded out, none of what it had as it began to fade, and every piece after (review 3)', () => {
  const { s, node } = stream();
  s.push(new Int16Array(2400));
  s.push(new Int16Array(2400));
  s.push(new Int16Array(2400));
  assert.equal(s.queued(), 3, 'before any report: all of it is still to play');
  node.report({ read: 2399, had: 7200, playing: true });
  assert.equal(s.queued(), 3);
  node.report({ read: 2400, had: 7200, playing: true });
  assert.equal(s.queued(), 2);
  s.push(new Int16Array(2400)); // it came as the last faded out: the worklet has it, waiting for its start buffer
  node.report({ read: 7156, had: 7200, dry: true });
  assert.equal(s.queued(), 1, 'what came after it ran dry stays queued, though the worklet has it');
  node.report({ read: 7300, had: 9600, playing: true });
  assert.equal(s.queued(), 1);
  node.report({ read: 9556, had: 9600, dry: true });
  assert.equal(s.queued(), 0);
  s.push(new Int16Array(2400));
  assert.equal(s.queued(), 1, 'a new piece is queued at once, before any report (the microphone is deaf from it on)');
});

test("the glow follows the reports' loudness (four times the RMS, at most 1), and goes to 0 when it is done", () => {
  const { s, node, levels } = stream();
  s.push(new Int16Array(4800));
  node.report({ level: 0.1, playing: true });
  node.report({ level: 0.5, playing: true });
  s.end();
  node.report({ done: true, played: 9600, read: 4800 });
  assert.deepEqual(levels.map((x) => Math.round(x * 100) / 100), [0.4, 1, 0]);
});

test("ended: done settles at the worklet's done report, with what it played and its numbers (holes, their ms, the start's wait), and the node is let go", async () => {
  const { s, node, posted } = stream();
  s.push(new Int16Array(4800));
  s.end();
  assert.equal(posted.at(-1), 'end');
  let settled = false;
  s.done.then(() => { settled = true; });
  node.report({ frame: 4800, played: 4800, read: 2400, playing: true });
  await Promise.resolve();
  assert.equal(settled, false);
  node.report({ frame: 12_000, played: 9600, read: 4800, done: true, holes: 1, holeFrames: 4800, waited: 1440 });
  assert.deepEqual(await s.done, { playedMs: 200, holes: 1, holeMs: 100, waitMs: 30, player: 'worklet' });
  assert.equal(node.disconnected, true);
  assert.equal(node.port.onmessage, null);
  assert.equal(node.port.closed, true);
  assert.equal(s.queued(), 0);
});

test('stop() fades it out and says at once how much was heard: the last report, and what has played since while it was playing', async () => {
  const { s, node, posted, clock } = stream();
  for (let i = 0; i < 10; i++) s.push(new Int16Array(2400)); // 1 s
  node.report({ frame: 24_000, played: 19_200, read: 9600, playing: true }); // 400 ms played as of 0.5 s
  clock.now = 0.53;
  const r = s.stop();
  assert.equal(posted.at(-1), 'stop');
  assert.equal(r.playedMs, 430);
  assert.deepEqual(await s.done, r, 'done says the same');
  assert.equal(s.stop(), r);
  s.push(new Int16Array(10));
  assert.equal(posted.at(-1), 'stop', 'nothing more goes to it after a stop');
  node.report({ done: true, played: 21_000, read: 10_500 });
  assert.equal(node.disconnected, true, 'let go once it has faded out');
  assert.deepEqual(await s.done, r);
});

test('stop() while it waits to start (or ran dry) adds nothing since; and never more than was pushed', () => {
  const a = stream();
  a.s.push(new Int16Array(2400));
  a.node.report({ frame: 4800, played: 0, playing: false });
  a.clock.now = 1;
  assert.equal(a.s.stop().playedMs, 0);
  const b = stream();
  b.s.push(new Int16Array(2400)); // 100 ms
  b.node.report({ frame: 0, played: 3840, read: 1920, playing: true });
  b.clock.now = 5;
  assert.equal(b.s.stop().playedMs, 100);
});

test("a sync's answer (the browser suite's handshake) is no report", () => {
  const { s, node } = stream();
  s.push(new Int16Array(2400));
  node.port.onmessage?.(/** @type {any} */ ({ data: { sync: 1 } }));
  assert.equal(s.queued(), 1);
});

test('started settles at the first report that it plays, after its start buffer: what goes with her sound starts there', async () => {
  const { s, node } = stream();
  let started = false;
  s.started?.then(() => { started = true; });
  s.push(new Int16Array(2400));
  node.report({ frame: 128 });
  await Promise.resolve();
  assert.equal(started, false, 'waiting for its start buffer');
  node.report({ frame: 256, playing: true });
  await Promise.resolve();
  assert.equal(started, true);
  s.stop();
});

test('a player that tells nothing for a while (a context suspended mid-reply) is stopped: done, stalled, what was heard kept, nothing queued (review 5)', async () => {
  const { s, node, posted, clock } = stream(60);
  s.push(new Int16Array(4800));
  node.report({ frame: 4800, played: 4800, read: 2400, playing: true });
  clock.now = 0.15; // the context's clock went on, but the worklet said nothing: no more of it is known to have played
  const r = await s.done;
  assert.equal(posted.at(-1), 'stop');
  assert.deepEqual([r.stalled, r.playedMs, s.queued()], [true, 100, 0]);
  assert.equal(node.disconnected, true);
});

test('stopped, it never stalls later: the watch ends with it, and the node is let go once the worklet is done, or after the stall time if it never says (follow-up 3)', async () => {
  const a = stream(30);
  a.s.push(new Int16Array(4800));
  const r = a.s.stop();
  await new Promise((res) => setTimeout(res, 80));
  assert.equal(a.posted.filter((m) => m === 'stop').length, 1, 'one stop');
  assert.equal(r.stalled, undefined);
  assert.equal(a.node.disconnected, true, 'let go after the stall time');
  const b = stream(30);
  b.s.push(new Int16Array(4800));
  b.s.stop();
  b.node.report({ done: true, played: 100 });
  assert.equal(b.node.disconnected, true);
  await new Promise((res) => setTimeout(res, 60));
  assert.equal(b.posted.filter((m) => m === 'stop').length, 1);
});

test('started settles false on a stream stopped or ended before its sound started, so nobody waits for it forever (follow-up 4)', async () => {
  const a = stream();
  a.s.push(new Int16Array(2400));
  a.s.stop();
  assert.equal(await a.s.started, false);
  const b = stream();
  b.s.end();
  b.node.report({ done: true });
  assert.equal(await b.s.started, false);
  const c = stream();
  c.s.push(new Int16Array(2400));
  c.node.report({ playing: true });
  c.s.stop();
  assert.equal(await c.s.started, true);
});

test("a processor error stops it as a stall", async () => {
  const { s, node } = stream();
  s.push(new Int16Array(4800));
  /** @type {any} */ (node).onprocessorerror();
  assert.equal((await s.done).stalled, true);
});

test('the context\'s state as a stream ended goes with its numbers, for the Trace (a stuck context reads running: WebKit 217606)', async () => {
  const { node } = fakeNode();
  const s = workletStream(node, { rate: 24_000, sampleRate: 48_000, now: () => 0, running: Promise.resolve(true), stallMs: 20, state: () => 'running' });
  s.push(new Int16Array(240));
  const r = await s.done;
  assert.deepEqual([r.stalled, r.ctx], [true, 'running']);
});

const wait = (/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); });

test('a stream on a context still resuming has not stalled: its watch starts once the context runs, and then finds a player that tells nothing (sound-start 15.6)', async () => {
  const { node } = fakeNode();
  /** @type {(ok: boolean) => void} */
  let runs = () => {};
  const s = workletStream(node, { rate: 24_000, sampleRate: 48_000, now: () => 0, running: new Promise((r) => { runs = r; }), stallMs: 60 });
  s.push(new Int16Array(4800));
  const over = s.done.then((r) => (r.stalled ? 'stalled' : 'done'));
  assert.equal(await Promise.race([over, wait(250)]), undefined, 'four times its limit into the resume');
  runs(true);
  assert.equal(await Promise.race([over, wait(1000)]), 'stalled');
});

test('a player that tells before its context is known to run is watched from its last word alone: no second watch stops it as it plays on', async () => {
  const { node } = fakeNode();
  /** @type {(ok: boolean) => void} */
  let runs = () => {};
  const s = workletStream(node, { rate: 24_000, sampleRate: 48_000, now: () => 0, running: new Promise((r) => { runs = r; }), stallMs: 150 });
  s.push(new Int16Array(4800));
  node.report({ playing: true });
  runs(true);
  for (let i = 0; i < 12; i++) {
    await wait(25);
    node.report({ playing: true, read: i });
  }
  node.report({ done: true, played: 9600 });
  assert.equal((await s.done).stalled, undefined);
});

test('the stream player gives a resuming context the microphone\'s 3 s: a resume of 1.4 s is no stall', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const slow = fakeAudioGlobals({ state: 'suspended', resumeMs: 1400 });
  t.after(slow.restore);
  const s = browserPlatform().player.stream({ rate: 24_000 });
  assert.equal(await Promise.race([s.done, wait(2000)]), undefined, 'the resume is not counted against it');
  s.stop();
});

// Nobody else ends one: the live model's Test only waits for done.
for (const [path, addModule] of /** @type {[string, () => Promise<void>][]} */ ([['the worklet', async () => {}], ['the buffers, where the worklet can\'t load', async () => { throw new Error('no worklet'); }]])) {
  test(`a stream on a context that never runs (WebKit 281566) ends by itself, as stalled, after the 3 s: ${path}`, async (t) => {
    const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
    const never = fakeAudioGlobals({ state: 'suspended', resumes: false, addModule });
    t.after(never.restore);
    const at = Date.now();
    const s = browserPlatform().player.stream({ rate: 24_000 });
    t.after(() => { s.stop(); }); // one that never ended would keep the test's process alive
    const r = /** @type {any} */ (await Promise.race([s.done, wait(6000)]));
    assert.equal(r?.stalled, true);
    assert.ok(Date.now() - at >= 2900, `${Date.now() - at} ms`);
  });
}

/**
 * The one audio element as the HTML standard has it: a new src takes the clip there away with no ended or error event, and refuses a play() still starting
 * (AbortError). starts: ms until a play() has started. @param {{ starts?: number }} [o]
 */
function oneElement({ starts = 0 } = {}) {
  const a = fakeAudioGlobals();
  const g = /** @type {any} */ (globalThis);
  /** @type {any[]} */
  const made = [];
  g.Audio = class {
    paused = true;
    ended = false;
    duration = 10;
    currentTime = 0;
    clips = 0;
    /** @type {((e: any) => void) | null} */
    starting = null;
    constructor() { made.push(this); }
    set src(_) {
      this.clips++;
      this.paused = true;
      this.currentTime = 0;
      this.starting?.(new DOMException('The play() request was interrupted by a new load request.', 'AbortError'));
      this.starting = null;
    }
    canPlayType() { return ''; }
    play() {
      this.paused = false;
      return new Promise((resolve, reject) => {
        this.starting = reject;
        setTimeout(() => { if (this.starting === reject) { this.starting = null; resolve(undefined); } }, starts);
      });
    }
    pause() { this.paused = true; }
    /** The clip on it plays to its end. */
    end() { /** @type {any} */ (this).onended?.(); }
  };
  return { ...a, element: () => made[0] };
}
const CLIP = { data: new Uint8Array([1]), mediaType: 'audio/mpeg' };
const plays = () => ({ signal: new AbortController().signal });

test('a clip played while another plays ends that one as its own stop would, and plays to its own end (sound-start 15.5)', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const a = oneElement();
  t.after(a.restore);
  const { player } = browserPlatform();
  const first = player.play(CLIP, plays());
  await wait(10);
  a.element().currentTime = 4;
  const second = player.play(CLIP, plays());
  assert.deepEqual(await Promise.race([first, wait(500)]), { ended: false, fraction: 0.4 }, 'where it was, never "still playing"');
  await wait(10);
  assert.equal(a.element().paused, false, 'the second plays on');
  a.element().end();
  assert.deepEqual(await Promise.race([second, wait(500)]), { ended: true, fraction: 1 });
});

test('one replaced before its play() had started is stopped too, no failed clip, whenever that play() says so', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const a = oneElement({ starts: 40 });
  t.after(a.restore);
  const { player } = browserPlatform();
  const first = player.play(CLIP, plays());
  await wait(5);
  const second = player.play(CLIP, plays());
  assert.deepEqual(await Promise.race([first, wait(500)]), { ended: false, fraction: 0 });
  await wait(60);
  assert.equal(a.element().paused, false);
  a.element().end();
  assert.deepEqual(await Promise.race([second, wait(500)]), { ended: true, fraction: 1 });
});

test('"Play a sample" while she speaks cuts her as a tap does: nothing of hers stays being said, no voice is blamed, and what waits behind her is said', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const { Speaker } = await import('../../src/core/voice/speaker.js');
  const a = oneElement();
  t.after(a.restore);
  const p = browserPlatform();
  /** @type {string[]} */
  const benched = [];
  const speaker = new Speaker({ locale: 'en', platform: () => p, bench: (id) => { benched.push(id); }, entries: async () => [{ id: 'v1', name: 'v1', kind: 'api' }], synthesize: async () => CLIP });
  const u = speaker.begin();
  u.end('First thing. Second thing.');
  const next = speaker.begin();
  next.end('A reminder.');
  await wait(20);
  const sample = p.player.play(CLIP, plays());
  const said = await Promise.race([u.done, wait(500)]);
  assert.deepEqual([said?.said, said?.cut?.index, said?.failed], [0, 0, null]);
  assert.deepEqual(await Promise.race([sample, wait(500)]), { ended: false, fraction: 0 }, 'the reminder plays over the sample in its turn, whose button works again');
  await wait(20);
  a.element().end();
  assert.equal((await Promise.race([next.done, wait(500)]))?.said, 1);
  assert.deepEqual([benched, speaker.speaking], [[], false]);
});

// The page's ask for a tap hangs on this: swallowed, the sentence would stay "being said".
test('a clip the phone refuses to play (before a tap), which nobody replaced, rejects with its NotAllowedError (sound-start 15.5)', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const a = fakeAudioGlobals();
  t.after(a.restore);
  /** @type {any} */ (globalThis).Audio.prototype.play = async () => { throw new DOMException('No tap yet.', 'NotAllowedError'); };
  await assert.rejects(browserPlatform().player.play(CLIP, plays()), { name: 'NotAllowedError' });
});

test('a sample that replaced her sentence, with nothing queued behind, plays on: the end of hers lets go of its abort signal (sound-start 15.5)', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const { Speaker } = await import('../../src/core/voice/speaker.js');
  const a = oneElement();
  t.after(a.restore);
  const p = browserPlatform();
  const u = new Speaker({ locale: 'en', platform: () => p, bench: () => {}, entries: async () => [{ id: 'v1', name: 'v1', kind: 'api' }], synthesize: async () => CLIP }).begin();
  u.end('Her sentence.');
  await wait(20);
  const sample = p.player.play(CLIP, plays());
  await u.done;
  await wait(20);
  assert.equal(a.element().paused, false, 'the sample is still playing');
  a.element().end();
  assert.deepEqual(await Promise.race([sample, wait(500)]), { ended: true, fraction: 1 });
});

test('the phone\'s own voice refused before a tap is told as sound not allowed yet, which rests nothing and asks for the tap; its other errors are the voice\'s (sound-start 15.7)', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const { Speaker } = await import('../../src/core/voice/speaker.js');
  const g = /** @type {any} */ (globalThis);
  const saved = { speechSynthesis: g.speechSynthesis, SpeechSynthesisUtterance: g.SpeechSynthesisUtterance };
  t.after(() => Object.assign(g, saved));
  let error = 'not-allowed';
  g.SpeechSynthesisUtterance = class {};
  g.speechSynthesis = { getVoices: () => [], cancel() {}, speak: (/** @type {any} */ u) => { setTimeout(() => u.onerror({ error }), 1); } };
  const p = browserPlatform();
  /** @type {string[]} */
  const told = [];
  const speaker = new Speaker({ locale: 'en', platform: () => p, bench: (id) => { told.push(`rests ${id}`); }, onBlocked: () => { told.push('tap'); }, entries: async () => [{ id: 'browser-voice', name: 'Phone', kind: 'browser' }], synthesize: async () => CLIP });
  const say = () => {
    const u = speaker.begin();
    u.end('Hello.');
    return u.done;
  };
  assert.equal((await say()).failed, 'blocked');
  assert.deepEqual(told.splice(0), ['tap']);
  error = 'synthesis-failed';
  assert.equal((await say()).failed, 'no-voice');
  assert.deepEqual(told, ['rests browser-voice']);
});

/** The browser's audio, enough for the player's unlock and the microphone. */
function fakeAudioGlobals(/** @type {{ state?: string, resumes?: boolean, resumeMs?: number, plays?: boolean, refuses?: number, addModule?: () => Promise<void> }} */ { state = 'running', resumes = true, resumeMs = 0, plays = true, refuses = 0, addModule = async () => {} } = {}) {
  /** @type {any[]} */
  const contexts = [];
  const stopped = { tracks: 0 };
  /** The calls so far: the audio element's play() (the first `refuses` of them are refused, as an iPhone's are before a tap counts; plays: false refuses every one), and the player module's addModule. */
  const calls = { play: 0, addModule: 0 };
  const g = /** @type {any} */ (globalThis);
  const saved = { AudioContext: g.AudioContext, Audio: g.Audio, AudioWorkletNode: g.AudioWorkletNode };
  g.AudioContext = class {
    state = state;
    closed = false;
    audioWorklet = { addModule: () => { calls.addModule++; return addModule(); } };
    destination = {};
    sampleRate = 48_000;
    constructor() { contexts.push(this); }
    resume() {
      if (!resumes) return new Promise(() => {});
      if (!resumeMs) return Promise.resolve();
      return new Promise((r) => { setTimeout(() => { this.state = 'running'; r(undefined); }, resumeMs); });
    }
    async close() { this.closed = true; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createGain() { return { gain: {}, connect() { return {}; }, disconnect() {} }; }
  };
  /** @type {any[]} */
  const audios = [];
  g.Audio = class {
    paused = true;
    ended = false;
    sources = 0;
    constructor() { audios.push(this); }
    set src(_) { this.sources++; }
    canPlayType() { return ''; }
    async play() {
      const n = calls.play++;
      if (!plays || n < refuses) throw new Error('NotAllowedError');
      this.paused = false;
    }
  };
  g.URL.createObjectURL ??= () => 'blob:fake';
  // A running audio thread calls the capture worklet's process() at once: its first post (drive-3 D4), a few ms after the node starts.
  g.AudioWorkletNode = class {
    /** @type {any} */ port = { postMessage() {}, close() {} };
    constructor(/** @type {any} */ c) { setTimeout(() => { if (c.state === 'running') this.port.onmessage?.({ data: 'ran' }); }, 3); }
    connect(/** @type {any} */ x) { return x; }
    disconnect() {}
  };
  const track = { stop() { stopped.tracks++; }, getSettings: () => ({}) };
  Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) } });
  return { contexts, stopped, audios, calls, restore() {
    Object.assign(g, saved);
    delete /** @type {any} */ (globalThis.navigator).mediaDevices;
  } };
}

test('after sound got stuck, a tap makes a new context; an ordinary tap keeps the one it has', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const a = fakeAudioGlobals();
  t.after(a.restore);
  const p = browserPlatform();
  await p.player.unlock();
  await p.player.unlock();
  assert.equal(a.contexts.length, 1);
  await p.player.unlock({ fresh: true });
  assert.equal(a.contexts.length, 2);
  assert.equal(a.contexts[0].closed, true);
});

test('the microphone doesn\'t wait for ever on a resume that never settles (WebKit 281566): it says sound is stuck, and lets go of its tracks', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const a = fakeAudioGlobals({ state: 'suspended', resumes: false });
  t.after(a.restore);
  const p = browserPlatform();
  await assert.rejects(p.mic.open({ onFrames() {}, onError() {} }), (/** @type {any} */ e) => e.stuck === true && /stuck/.test(e.message));
  assert.equal(a.stopped.tracks, 1);
});

test('finding: a resume that takes 1.4 s and works opens the microphone: no false "stuck"', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const a = fakeAudioGlobals({ state: 'suspended', resumeMs: 1400 });
  t.after(a.restore);
  const p = browserPlatform();
  const session = await p.mic.open({ onFrames() {}, onError() {} });
  assert.equal(a.contexts[0].state, 'running');
  session.close();
});

test('a tap while a whole clip plays leaves it alone: no silent clip over her sentence, and sound is unlocked', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const a = fakeAudioGlobals();
  t.after(a.restore);
  const p = browserPlatform();
  await p.player.unlock();
  assert.equal(a.audios[0].sources, 1, 'the first: its silent clip');
  assert.equal(a.audios[0].paused, false);
  assert.equal(await p.player.unlock({ fresh: true }), true);
  assert.equal(a.audios[0].sources, 1, 'she goes on');
  assert.equal(a.contexts.length, 2, 'the stuck context is still made anew');
  a.audios[0].ended = true;
  await p.player.unlock();
  assert.equal(a.audios[0].sources, 2, 'one that ended takes the clip');
});


// The restart's wait, and only that, is held for the player worklet's module load (Chromium can lose a waiting worker's skip-waiting to that
// fetch in flight as Restart now posts it): the unlock settles on the silent clip, and so do `unlocked`, Voice's one-at-a-time and everything that reads them.

test('the tap\'s unlock settles at the silent clip\'s answer while the player module is still loading: the load holds nothing of the tap\'s', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const a = fakeAudioGlobals({ addModule: () => new Promise(() => {}) });
  t.after(a.restore);
  const p = browserPlatform();
  const got = await Promise.race([p.player.unlock(), new Promise((r) => setTimeout(r, 200, 'waiting'))]);
  assert.equal(got, true, 'the clip played: not held for the module');
  assert.equal(a.calls.addModule, 1, 'the load did start, inside the tap');
});

test('the module\'s answer never stands in for the clip\'s: a refused silent clip with the module loaded settles the unlock false, with the module failing too the same', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const loaded = fakeAudioGlobals({ plays: false });
  assert.equal(await browserPlatform().player.unlock(), false, 'module in, clip refused');
  loaded.restore();
  const failed = fakeAudioGlobals({ plays: false, addModule: () => Promise.reject(new Error('no module')) });
  t.after(failed.restore);
  assert.equal(await browserPlatform().player.unlock(), false, 'module failed, clip refused');
});

test('a module that fails to load leaves the unlock with what the silent clip said', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const a = fakeAudioGlobals({ addModule: () => Promise.reject(new Error('no module')) });
  t.after(a.restore);
  assert.equal(await browserPlatform().player.unlock(), true);
});

test('loading() is the player module\'s load in flight, for the restart\'s wait: none before a tap (and it starts none), the tap\'s while it is in flight, settled once it is in, and a hung one settles false at MODULE_LOAD_MS (1.5 s from its start; the bounds below leave slack)', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  /** @type {() => void} */
  let loaded = () => {};
  /** @type {boolean} */
  let hangs = false;
  const a = fakeAudioGlobals({ addModule: () => (hangs ? new Promise(() => {}) : new Promise((r) => { loaded = () => r(undefined); })) });
  t.after(a.restore);
  const p = browserPlatform();
  const state = (/** @type {Promise<unknown>} */ x) => Promise.race([x.then((v) => `settled ${v}`), new Promise((r) => setTimeout(r, 20, 'waiting'))]);
  assert.equal(await state(p.player.loading()), 'settled false', 'no tap yet: nothing in flight, nothing to wait for');
  assert.equal(a.calls.addModule, 0, 'asking starts no load');
  await p.player.unlock();
  assert.equal(await state(p.player.loading()), 'waiting', 'the tap\'s load is in flight');
  assert.equal(a.calls.addModule, 1);
  loaded();
  assert.equal(await state(p.player.loading()), 'settled true', 'in');
  assert.equal(a.calls.addModule, 1, 'asking started no other');

  // a load that never settles: the module's own cap, 1.5 s from the tap's start, so a little under it by this clock; 1.3 to 3 s leaves slack for a loaded machine
  hangs = true;
  const b = browserPlatform();
  await b.player.unlock();
  const at = Date.now();
  assert.equal(await b.player.loading(), false);
  const took = Date.now() - at;
  assert.ok(took >= 1300 && took < 3000, `${took} ms`);
});

test('a slow module load with the first play refused (Haiku\'s window probe): the tap\'s unlock settles on the clip, so another tap tries the clip again and `unlocked` is true once it plays, while settled() still waits for the load', async (t) => {
  const { browserPlatform } = await import('../../src/plugins/voice-browser/index.js');
  const { agentKit } = await import('./agent-kit.js');
  /** @type {() => void} */
  let loaded = () => {};
  const a = fakeAudioGlobals({ refuses: 1, addModule: () => new Promise((r) => { loaded = () => r(undefined); }) });
  t.after(a.restore);
  const k = await agentKit([], { voice: {} });
  // The real browser player on the Voice, as the app has it: only the audio globals are faked.
  const p = browserPlatform();
  k.platform.player.unlock = p.player.unlock;
  k.platform.player.loading = p.player.loading;
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const soon = (/** @type {Promise<unknown>} */ x) => Promise.race([x, tick().then(() => 'waiting')]);
  assert.equal(await soon(k.voice.unlock()), false, 'the first tap: the clip was refused, and the answer is not held for the module');
  assert.equal(k.voice.unlocked, false);
  const settling = k.voice.settled(2000).then(() => 'settled');
  assert.equal(await soon(settling), 'waiting', 'the load is out: the restart waits');
  assert.equal(await soon(k.voice.unlock()), true, 'a tap while the module still loads tries the clip again');
  assert.equal(a.calls.play, 2);
  assert.equal(k.voice.unlocked, true, 'unlocked is true as the clip plays, not when the module is in');
  assert.equal(a.calls.addModule, 1, 'the second tap started no other load');
  assert.equal(await soon(settling), 'waiting', 'still waiting for the load');
  loaded();
  assert.equal(await settling, 'settled');
});

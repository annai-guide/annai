import { browserPlatform } from '../../../src/plugins/voice-browser/index.js';
import { encodeWav } from '../../../src/core/voice/pcm.js';
import { record } from '../../../src/core/voice/recorder.js';

/** A tone, as a WAV clip. @param {number} seconds @param {number} [hz] */
const tone = (seconds, hz = 440) => encodeWav(Float32Array.from({ length: Math.round(seconds * 16000) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / 16000)), 16000);

/** @param {any} test @param {any} assert */
export default async function (test, assert) {
  // A page may start sound only once it has had a tap, and the spec's first ask counts as one (browser-suites.spec.js): a loaded machine runs the rows before it.
  while (!navigator.userActivation.hasBeenActive) await new Promise((r) => { setTimeout(r, 20); });

  test('the player plays a clip to its end, and its loudness reaches the glow', async () => {
    /** @type {number[]} */
    const levels = [];
    const r = await browserPlatform().player.play({ data: tone(0.4), mediaType: 'audio/wav' }, { signal: new AbortController().signal, onLevel: (x) => levels.push(x) });
    assert.equal(r.ended, true);
    assert.ok(levels.some((x) => x > 0.5), `levels: ${levels.slice(0, 8).join(', ')}`);
    assert.equal(levels.at(-1), 0);
  });

  test('a stop ends playing at once, and says how much was heard', async () => {
    const stop = new AbortController();
    /** The player's one element. @type {HTMLMediaElement | undefined} */
    let element;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { element = this; return play.call(this); };
    try {
      const going = browserPlatform().player.play({ data: tone(2), mediaType: 'audio/wav' }, { signal: stop.signal });
      // Stopped once 0.2 s of it has played, not a time after the call: how long the sound takes to start is the machine's (0.3 s under load). The 5 s is what
      // the rows below give a clip to end.
      for (const by = Date.now() + 5000; !((element?.currentTime ?? 0) > 0.2) && Date.now() < by;) await new Promise((r) => { setTimeout(r, 20); });
      const at = element?.currentTime ?? 0;
      stop.abort();
      assert.ok(element?.paused, 'paused as the stop came');
      const r = await going;
      assert.equal(r.ended, false);
      // What was heard is where it stopped, of its 2 s: read twice in one task, so the same but for a step of the sound's clock.
      assert.ok(at > 0.2 && Math.abs(r.fraction - at / 2) < 0.01, `fraction ${r.fraction}, stopped ${at} s into 2 s`);
    } finally {
      HTMLMediaElement.prototype.play = play;
    }
  });

  test('a clip played over another ends that one where it was, as a stop would, and plays to its own end: the one element says nothing of a clip a new one replaces (sound-start 15.5)', async () => {
    const { player } = browserPlatform();
    const go = () => ({ signal: new AbortController().signal });
    const first = player.play({ data: tone(4), mediaType: 'audio/wav' }, go());
    await new Promise((r) => { setTimeout(r, 700); });
    const second = player.play({ data: tone(0.4, 660), mediaType: 'audio/wav' }, go());
    const was = await Promise.race([first, new Promise((r) => { setTimeout(r, 1500, 'still being said'); })]);
    assert.equal(was.ended, false);
    assert.ok(was.fraction > 0 && was.fraction < 0.5, `fraction ${was.fraction}`);
    const next = await Promise.race([second, new Promise((r) => { setTimeout(r, 5000, 'never ended'); })]);
    assert.equal(next.ended, true);
  });

  test('a clip replaced before it has started to play is stopped too, with nothing heard of it, and the one after plays to its end (sound-start 15.5)', async () => {
    const { player } = browserPlatform();
    const go = () => ({ signal: new AbortController().signal });
    const first = player.play({ data: tone(4), mediaType: 'audio/wav' }, go());
    const second = player.play({ data: tone(0.4, 660), mediaType: 'audio/wav' }, go()); // at once: the first one's play() is still starting
    const was = await Promise.race([first, new Promise((r) => { setTimeout(r, 1500, 'still being said'); })]);
    assert.equal(was.ended, false);
    assert.equal(was.fraction, 0);
    const next = await Promise.race([second, new Promise((r) => { setTimeout(r, 5000, 'never ended'); })]);
    assert.equal(next.ended, true);
  });

  test('the microphone, through the AudioWorklet and the detector, gives a segment', async () => {
    // A fake microphone: half a second of nothing, then 1.2 s of a tone that rises and falls like syllables.
    const ctx = new AudioContext();
    await ctx.resume();
    const out = ctx.createMediaStreamDestination();
    const carrier = ctx.createOscillator();
    carrier.frequency.value = 500;
    const syllables = ctx.createOscillator();
    syllables.frequency.value = 5;
    const depth = ctx.createGain();
    depth.gain.value = 0.5;
    const am = ctx.createGain();
    am.gain.value = 0.5;
    const envelope = ctx.createGain();
    const t = ctx.currentTime;
    envelope.gain.setValueAtTime(0, t);
    envelope.gain.setValueAtTime(0.6, t + 0.5);
    envelope.gain.setValueAtTime(0, t + 1.7);
    syllables.connect(depth).connect(am.gain);
    carrier.connect(am).connect(envelope).connect(out);
    carrier.start();
    syllables.start();
    const real = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = async () => out.stream;
    try {
      const seg = await new Promise((resolve, reject) => {
        record({ mic: browserPlatform().mic, onSegment: resolve, onError: reject })
          .then((s) => setTimeout(() => { s.close(); reject(new Error('no segment within 6 s')); }, 6000), reject);
      });
      assert.equal(new TextDecoder().decode(/** @type {any} */ (seg).audio.data.subarray(0, 4)), 'RIFF');
      assert.ok(/** @type {any} */ (seg).ms > 700 && /** @type {any} */ (seg).ms < 2600, `${/** @type {any} */ (seg).ms} ms`);
    } finally {
      navigator.mediaDevices.getUserMedia = real;
      await ctx.close();
    }
  });

  test('the browser voice and dictation say whether this browser has them; the audio session never throws, and mixes says whether there is one', async () => {
    const p = browserPlatform();
    assert.equal(p.synth.available(), typeof speechSynthesis !== 'undefined');
    assert.equal(p.dictation.available(), Boolean(/** @type {any} */ (window).SpeechRecognition || /** @type {any} */ (window).webkitSpeechRecognition));
    p.session('play-and-record');
    p.session('playback');
    p.session('ambient');
    assert.equal(p.mixes?.(), Boolean(/** @type {any} */ (navigator).audioSession));
    assert.ok(Array.isArray(p.synth.voices()));
  });

  test('dictation: words come as segments; a sound with no words says so, on an empty result or an end without words (spec §10.2)', async () => {
    const w = /** @type {any} */ (window);
    const saved = [w.SpeechRecognition, w.webkitSpeechRecognition];
    /** @type {any[]} */
    const made = [];
    w.SpeechRecognition = class {
      constructor() { made.push(this); }
      start() {}
      abort() {}
    };
    try {
      /** @type {string[]} */
      const got = [];
      const session = /** @type {any} */ (browserPlatform().dictation).open({
        onSegment: (/** @type {string} */ t) => got.push(`words ${t}`), onSpeech: () => got.push('speech'), onQuiet: () => got.push('quiet'), onError: (/** @type {Error} */ e) => got.push(`error ${e.message}`),
      });
      const r = made[0];
      const final = (/** @type {string} */ text) => ({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
      r.onspeechstart();
      r.onresult(final(' '));
      r.onspeechstart();
      r.onerror({ error: 'no-speech' });
      r.onend();
      r.onspeechstart();
      r.onresult(final('the beach'));
      r.onend();
      session.close();
      assert.deepEqual(got, ['speech', 'quiet', 'speech', 'quiet', 'speech', 'words the beach']);
    } finally {
      [w.SpeechRecognition, w.webkitSpeechRecognition] = saved;
    }
  });

  test('dictation: words coming before their line is final are speech under way, once, even with no speech start of their own (a later line of one run); its final words end it (spec §10.4)', async () => {
    const w = /** @type {any} */ (window);
    const saved = [w.SpeechRecognition, w.webkitSpeechRecognition];
    /** @type {any[]} */
    const made = [];
    w.SpeechRecognition = class {
      constructor() { made.push(this); }
      start() {}
      abort() {}
    };
    try {
      /** @type {string[]} */
      const got = [];
      const session = /** @type {any} */ (browserPlatform().dictation).open({
        onSegment: (/** @type {string} */ t) => got.push(`words ${t}`), onSpeech: () => got.push('speech'), onQuiet: () => got.push('quiet'), onError: (/** @type {Error} */ e) => got.push(`error ${e.message}`),
      });
      const r = made[0];
      const result = (/** @type {string} */ text, /** @type {boolean} */ isFinal) => ({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });
      r.onresult(result('the', false)); // no speech start before it: a later line of the same run
      r.onresult(result('the beach', false));
      r.onresult(result('the beach house', true));
      r.onspeechstart(); // a line that has its start: once
      r.onresult(result('and', false));
      r.onresult(result(' ', true)); // no words came of it
      session.close();
      assert.deepEqual(got, ['speech', 'words the beach house', 'speech', 'quiet']);
    } finally {
      [w.SpeechRecognition, w.webkitSpeechRecognition] = saved;
    }
  });

  test("dictation never asks SpeechRecognition.available(), which kills Playwright's headless shell; the voices say which are on the phone (spec §11.7)", async () => {
    const w = /** @type {any} */ (window);
    const saved = [w.SpeechRecognition, w.webkitSpeechRecognition];
    let asked = 0;
    class Local {
      start() {}
      abort() {}
      static async available() { asked++; return 'available'; }
    }
    /** @type {any} */ (Local.prototype).processLocally = false;
    try {
      w.SpeechRecognition = Local;
      const p = browserPlatform();
      assert.equal(p.dictation.available(), true);
      p.dictation.open({ lang: 'en-US', onSegment: () => {}, onError: () => {} }).close();
      assert.equal(asked, 0);
      for (const v of p.synth.voices()) assert.equal(typeof v.local, 'boolean', v.name);
    } finally {
      [w.SpeechRecognition, w.webkitSpeechRecognition] = saved;
    }
  });

  test('the audio devices by name, and word when they change (spec §10.5)', async () => {
    const real = MediaDevices.prototype.enumerateDevices;
    MediaDevices.prototype.enumerateDevices = async () => /** @type {any} */ ([
      { kind: 'audioinput', label: 'AirPods Pro', deviceId: 'a', groupId: 'g' },
      { kind: 'videoinput', label: 'Back camera', deviceId: 'v', groupId: 'h' },
    ]);
    try {
      const p = browserPlatform();
      assert.deepEqual(await /** @type {any} */ (p).devices(), [{ kind: 'audioinput', label: 'AirPods Pro', deviceId: 'a' }, { kind: 'videoinput', label: 'Back camera', deviceId: 'v' }]);
      let told = 0;
      /** @type {any} */ (p).onDeviceChange(() => { told++; });
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
      assert.equal(told, 1);
    } finally {
      MediaDevices.prototype.enumerateDevices = real;
    }
  });

  test('the input in use while the microphone is open: its track\'s label and deviceId; none once closed (voice-fix item 5)', async () => {
    const ctx = new AudioContext();
    const out = ctx.createMediaStreamDestination();
    const [track] = out.stream.getAudioTracks();
    const real = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = async () => out.stream;
    try {
      const p = browserPlatform();
      assert.equal(p.mic.inUse?.(), null);
      const mic = await p.mic.open({ onFrames: () => {}, onError: () => {} });
      assert.deepEqual(p.mic.inUse?.(), { label: track.label, deviceId: track.getSettings?.().deviceId ?? '' });
      mic.close();
      assert.equal(p.mic.inUse?.(), null);
    } finally {
      navigator.mediaDevices.getUserMedia = real;
      await ctx.close();
    }
  });
}

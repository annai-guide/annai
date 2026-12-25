import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LiveInput } from '../../src/core/realtime/input.js';
import { StreamResampler } from '../../src/core/voice/pcm.js';
import { Detector } from '../../src/core/voice/detector.js';
import { clip, quiet, cat, mix, burst, room, hum, brown, detect, RATE } from './voice-kit.js';
import { VoiceLevel } from '../../src/core/voice/level.js';
import { inTime } from './agent-kit.js';

const lunch = await clip('where-lunch');
const gas = await clip('gas-station');

/** 16 kHz sound at 48 kHz, as a phone's microphone gives it. @param {Float32Array} pcm */
const up3 = (pcm) => Float32Array.from({ length: pcm.length * 3 }, (_, i) => pcm[Math.floor(i / 3)]);

/**
 * A microphone fed by the test: frames in the worklet's batches of 2048, and what LiveInput sent, in order:
 * 'start', 'end', or the bytes of a chunk.
 */
function rig(o = {}) {
  /** @type {((pcm: Float32Array, rate: number) => void) | null} */
  let frames = null;
  let closed = false;
  /** @type {(string | Uint8Array)[]} */
  const sent = [];
  const mic = {
    async open(/** @type {any} */ c) {
      frames = c.onFrames;
      return { close() { closed = true; } };
    },
  };
  const input = new LiveInput({ mic, send: { activity: (edge) => sent.push(edge), audio: (b) => sent.push(b) }, ...o });
  return {
    input, sent,
    get closed() { return closed; },
    /** @param {Float32Array} pcm @param {number} [rate] */
    feed(pcm, rate = 48_000) {
      for (let i = 0; i < pcm.length; i += 2048) /** @type {any} */ (frames)(pcm.subarray(i, i + 2048), rate);
    },
  };
}
/** The ms of 16 kHz 16-bit audio in some chunks. @param {(string | Uint8Array)[]} xs */
const msOf = (xs) => (xs.filter((x) => typeof x !== 'string').reduce((n, x) => n + /** @type {Uint8Array} */ (x).length, 0) / 2 / RATE) * 1000;

test('2 s of speech in 30 s of quiet: activityStart, the pre-roll and 100 ms chunks, activityEnd at the cut, and nothing in the silence', async () => {
  const r = rig();
  await r.input.start();
  const speech = cat(lunch, quiet(0.3), gas);
  r.feed(up3(cat(quiet(14), speech, quiet(14))));
  assert.equal(r.sent[0], 'start');
  assert.equal(r.sent.at(-1), 'end');
  assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end'], 'one sentence, one activity');
  const chunks = /** @type {Uint8Array[]} */ (r.sent.slice(1, -1));
  assert.ok(chunks.every((c) => c instanceof Uint8Array));
  assert.ok(chunks.slice(0, -1).every((c) => c.length === 3200), '100 ms chunks of 16 kHz PCM16');
  const ms = msOf(chunks);
  const said = (speech.length / RATE) * 1000;
  // The speech, about 0.3 s before it, and 0.2 s of the 0.7 s pause that ends it: never the rest of the 28 s of quiet.
  assert.ok(ms > said + 100 && ms < said + 700, `${ms} ms sent for ${said} ms of speech`);
  r.input.stop();
  assert.ok(r.closed, 'the microphone closes');
});

test('the audio sent is the speech: its loudest part is where the speech is', async () => {
  const r = rig();
  await r.input.start();
  r.feed(up3(cat(quiet(2), lunch, quiet(2))));
  const bytes = /** @type {Uint8Array[]} */ (r.sent.filter((x) => typeof x !== 'string'));
  const all = new Int16Array(bytes.reduce((n, b) => n + b.length, 0) / 2);
  let at = 0;
  for (const b of bytes) {
    all.set(new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), at);
    at += b.length / 2;
  }
  const peak = Math.max(...all.map(Math.abs));
  const want = Math.max(...lunch.map((x) => Math.abs(x))) * 0x7fff;
  assert.ok(peak > want * 0.7 && peak < want * 1.3, `peak ${peak} vs ${want}`);
});

/** The 16-bit samples of what a rig sent, in one piece. @param {(string | Uint8Array)[]} xs */
const samplesOf = (xs) => Int16Array.from(xs.flatMap((x) => (typeof x === 'string' ? [] : [...new Int16Array(x.buffer, x.byteOffset, x.length / 2)])));

test('the 0.7 s of quiet that ends a turn goes up as 0.2 s: the turn ends when it did, and less is sent', async () => {
  /** @type {any[]} */
  const turns = [];
  const r = rig({ onTurn: (/** @type {any} */ t) => turns.push(t) });
  await r.input.start();
  const over = Math.round(hum(1).length * 3);
  r.feed(up3(cat(quiet(1), hum(1), quiet(2))).subarray(0, 48_000 + over + 48_000 * 0.6));
  assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start'], '0.6 s of quiet ends no turn');
  r.feed(up3(quiet(0.2)));
  assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end'], '0.7 s does');
  const ms = msOf(r.sent);
  // 0.3 to 0.4 s before the word, the second of it, 0.2 s after it and a batch of the microphone's (43 ms).
  assert.ok(ms >= 300 + 1000 + 200 && ms <= 400 + 1000 + 200 + 60, `${Math.round(ms)} ms sent`);
  assert.equal(turns[0].ms, Math.round(ms), 'the Trace says what was sent');
  r.input.stop();
});

test('a pause inside a turn, 0.3 to 0.6 s, goes up whole once they go on: not a sample of the turn is missing or out of its place', async () => {
  for (const pause of [0.3, 0.45, 0.6]) {
    const r = rig();
    await r.input.start();
    const all = cat(quiet(1), lunch, quiet(pause), gas, quiet(1.5));
    r.feed(all, RATE);
    assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end'], `${pause} s: one turn`);
    const got = samplesOf(r.sent);
    const fed = Int16Array.from(all, (v) => Math.round(Math.max(-1, Math.min(1, v)) * (v < 0 ? 0x8000 : 0x7fff)));
    // One place in what was heard where all that was sent stands, sample for sample.
    let from = 0;
    while (from < fed.length && !got.every((v, i) => v === fed[from + i])) from++;
    assert.ok(from < fed.length, `${pause} s: what was sent is what was heard, with no gap`);
    assert.ok(from + got.length >= RATE + lunch.length + pause * RATE + gas.length, `${pause} s: to the end of their words`);
    r.input.stop();
  }
});

// Quiet that is not far under their voice may hold their last word, too soft for the detector: with only 0.2 s of every pause sent, real Gemini 3.8 Live lost the end of 12 of 22 questions in a car or a street 5 to 8 dB under the
// voice ("The lighthouse tour is closed today." heard as "is closed."; 2026-12-23).
test('in a loud room the whole pause goes up as it did: a soft last word can hide in it', async () => {
  // About 16, 24 and 27 dB under the voice, in the detector's band: at 24 a voice that starts loud and falls lost its end when 20 dB was enough (61 of 953 made-up turns, 2026-12-23).
  for (const loud of [0.03, 0.012, 0.0085]) {
    const r = rig();
    await r.input.start();
    const noise = burst(4, loud);
    const voice = cat(quiet(1.5), hum(1), quiet(1.5));
    r.feed(Float32Array.from({ length: RATE * 4 }, (_, i) => noise[i] + voice[i]), RATE);
    assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end'], `${loud}`);
    assert.ok(msOf(r.sent) >= 1000 + 700, `${loud}: ${Math.round(msOf(r.sent))} ms sent`);
    r.input.stop();
  }
});

test('a sound in a pause inside their sentence, or their voice dying away in the first 0.2 s of the last one, keeps nothing of the last pause up', async () => {
  for (const [what, between, after] of /** @type {[string, Float32Array, Float32Array][]} */ ([
    ['a car passes in the first pause', cat(quiet(0.25), burst(0.15, 0.0053), quiet(0.1)), quiet(1.5)],
    ['their voice dies away', quiet(0.3), cat(burst(0.15, 0.0075), quiet(1.5))],
  ])) {
    const r = rig();
    await r.input.start();
    const all = cat(quiet(1.5), hum(1), between, hum(1), after);
    const floor = burst(all.length / RATE + 0.1, 0.003); // about 36 dB under the voice; the sounds, 28 and 31, are no speech to the detector
    r.feed(all.map((v, i) => v + floor[i]), RATE);
    assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end'], what);
    const ms = msOf(r.sent);
    assert.ok(ms <= 400 + 2000 + (between.length / RATE) * 1000 + 200 + 130, `${what}: ${Math.round(ms)} ms sent`);
    r.input.stop();
  }
});

test('a turn cut while its last quiet waits (her voice begins, an urgent note) sends none of that quiet', async () => {
  const r = rig();
  await r.input.start();
  r.feed(cat(quiet(1), hum(1), quiet(0.6)), RATE);
  r.input.cut('voice');
  assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end']);
  assert.ok(msOf(r.sent) <= 400 + 1000 + 200 + 130, `${Math.round(msOf(r.sent))} ms`);
  const n = r.sent.length;
  r.feed(cat(quiet(1), hum(1), quiet(1.5)), RATE);
  assert.ok(msOf(r.sent.slice(n)) <= 400 + 1000 + 200 + 130, 'nor does the next turn');
  r.input.stop();
});

test('a sentence still going on when listening stops is ended, and nothing more is sent', async () => {
  const r = rig();
  await r.input.start();
  r.feed(up3(cat(quiet(1), lunch.subarray(0, 12_000))));
  assert.equal(r.sent[0], 'start');
  r.input.stop();
  assert.equal(r.sent.at(-1), 'end');
  const n = r.sent.length;
  r.feed(up3(cat(quiet(1), lunch)));
  assert.equal(r.sent.length, n, 'nothing after stop');
});

test('the resampler gives the same samples chunk by chunk as all at once (within 1e-3)', () => {
  const tone = Float32Array.from({ length: 48_000 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48_000));
  for (const [from, sizes] of /** @type {[number, number[]][]} */ ([[48_000, [2048, 128, 1, 4095]], [44_100, [2048, 333]], [16_000, [512]]])) {
    const input = from === 48_000 ? tone : Float32Array.from({ length: from }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / from));
    const whole = new StreamResampler(from, 16_000).push(input);
    assert.ok(Math.abs(whole.length - 16_000) <= 1, `${from}: ${whole.length} samples for a second`);
    for (const size of sizes) {
      const r = new StreamResampler(from, 16_000);
      const parts = [];
      for (let i = 0; i < input.length; i += size) parts.push(...r.push(input.subarray(i, i + size)));
      assert.equal(parts.length, whole.length, `${from} in pieces of ${size}`);
      assert.ok(parts.every((x, i) => Math.abs(x - whole[i]) <= 1e-3), `${from} in pieces of ${size}: the same samples`);
    }
    // A 440 Hz tone at half scale stays about half scale.
    const peak = Math.max(...whole.slice(200).map(Math.abs));
    assert.ok(peak > 0.45 && peak < 0.55, `${from}: peak ${peak}`);
  }
});

test('while Koe plays, a start needs 6 dB more over the floor', async () => {
  let seed = 3;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1;
  const hiss = (/** @type {number} */ s) => Float32Array.from({ length: s * RATE }, () => rnd() * 0.001);
  /** A voice-like tone over the hiss: a in amplitude, rising and falling four times a second. @param {number} a */
  const voice = (a) => hiss(1).map((x, i) => x + a * (0.75 + 0.25 * Math.sin((2 * Math.PI * 4 * i) / RATE)) * Math.sin((2 * Math.PI * 1000 * i) / RATE));
  const starts = async (/** @type {number} */ a, /** @type {boolean} */ playing) => {
    const r = rig({ speaking: () => playing, duplex: () => true });
    await r.input.start();
    r.feed(cat(hiss(2), voice(a)), RATE);
    r.input.stop();
    return r.sent.includes('start');
  };
  assert.equal(await starts(0.002, false), true, 'about 12 dB over the hiss starts speech');
  assert.equal(await starts(0.002, true), false, 'but not while Koe plays');
  assert.equal(await starts(0.008, true), true, 'a louder voice cuts in while Koe plays');
  const off = rig({ speaking: () => true });
  await off.input.start();
  off.feed(cat(hiss(2), voice(0.05)), RATE);
  assert.ok(!off.sent.includes('start'), 'half-duplex (the phone speaker, or cutting in by voice off): nothing starts while Koe plays, however loud');
});

/**
 * Koe's voice from the phone's speaker, heard by its microphone (the iPhone trace, 2026-10-22: she cut herself off after a word or
 * two, ✂, every turn): 1 s of quiet, her voice (a speech clip) at gainDb re the clip as recorded while speaking() is true, 280 ms of
 * it after it stops, then quiet, and then, if given, the user's own words. Fed in the worklet's batches at 16 kHz.
 * @param {number} gainDb @param {{ after?: Float32Array, duplex?: boolean, tailMs?: number }} [o]
 */
async function echo(gainDb, { after, duplex = false, tailMs } = {}) {
  let playing = false;
  const r = rig({ speaking: () => playing, duplex: () => duplex, ...(tailMs === undefined ? {} : { tailMs }) });
  await r.input.start();
  const her = lunch.map((x) => x * 10 ** (gainDb / 20));
  // Her last 280 ms, heard after the player said it ended: the speaker's latency and the room's echo.
  const tail = her.slice(-Math.round(RATE * 0.28) - RATE / 2, -RATE / 2);
  const parts = /** @type {[Float32Array, boolean][]} */ ([[quiet(1), false], [her, true], [tail, false], [quiet(1), false], ...(after ? [[cat(after, quiet(1.5)), false]] : [])]);
  for (const [pcm, on] of /** @type {[Float32Array, boolean][]} */ (parts)) {
    playing = on;
    r.feed(pcm, RATE);
  }
  return r;
}

test('half-duplex: her own voice from the speaker, at -40 to 0 dB re speech, starts no turn while she plays nor in the 300 ms after', async () => {
  for (const g of [-40, -30, -20, -10, -6, 0]) {
    const r = await echo(g);
    // (Counted, not compared: a diff of the audio sent takes minutes to print.)
    assert.equal(r.sent.length, 0, `echo at ${g} dB: ${r.sent.filter((x) => typeof x === 'string').join(', ')} and ${Math.round(msOf(r.sent))} ms of sound left the phone`);
    r.input.stop();
  }
  const r = await echo(0, { tailMs: 0 });
  assert.equal(r.sent[0], 'start', 'with no time after her voice, its echo would start one');
});

/** A quick "yes": the 450 ms of the gas-station clip with the most speech in it. */
const yes = (() => {
  const n = Math.round(RATE * 0.45);
  let best = 0;
  let most = -1;
  for (let i = 0; i + n <= gas.length; i += 160) {
    let e = 0;
    for (let j = i; j < i + n; j++) e += gas[j] * gas[j];
    if (e > most) [most, best] = [e, i];
  }
  return gas.slice(best, best + n);
})();

// voice-fix fix pass M1: the 300 ms after her voice must not swallow a quick reply. (Speech already going on as her voice ends began
// over her: the next test.)
test('half-duplex: a quick "yes" 100 or 200 ms after her voice ends is sent whole, its start included', async () => {
  for (const after of [100, 200]) {
    let playing = false;
    const r = rig({ speaking: () => playing });
    await r.input.start();
    r.feed(quiet(1), RATE);
    playing = true;
    r.feed(lunch.map((x) => x * 0.3), RATE);
    playing = false;
    r.feed(cat(quiet(after / 1000), yes, quiet(1.5)), RATE);
    assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end'], `${after} ms after`);
    const ms = msOf(r.sent);
    // The yes, and 200 ms of the pause that ends it, at least: nothing of it lost to the 300 ms after her voice.
    assert.ok(ms >= 450 + 200 - 20, `${after} ms after: ${Math.round(ms)} ms sent for a 450 ms yes`);
    r.input.stop();
  }
});

// realtime-fix2 review S2: her echo, late (a slow speaker), is let go as begun over her; it must not swallow a reply after it, nor
// count as the user talking over her.
test('half-duplex: a late echo of her voice (400 ms past it) is let go without counting as talking over her, and a reply 100 ms after it is a turn', async () => {
  let playing = false;
  let over = 0;
  const r = rig({ speaking: () => playing, onOver: () => over++ });
  await r.input.start();
  r.feed(quiet(1), RATE);
  playing = true;
  r.feed(hum(1), RATE);
  playing = false;
  r.feed(cat(hum(0.4), quiet(0.1)), RATE); // her echo, then quiet
  assert.equal(r.sent.length, 0, 'the echo is let go');
  r.feed(cat(gas, quiet(1.5)), RATE);
  assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end'], 'the reply is a turn of its own');
  assert.ok(msOf(r.sent) > (gas.length / RATE) * 1000, `${Math.round(msOf(r.sent))} ms sent`);
  assert.equal(over, 0, 'an echo is not the user talking over her');
  r.input.stop();
});

test('half-duplex: speech with no gap, begun over her and going on 600 ms past her end, is talking over her: counted once, and let go to its pause', async () => {
  let playing = false;
  let over = 0;
  const r = rig({ speaking: () => playing, onOver: () => over++ });
  await r.input.start();
  r.feed(quiet(1), RATE);
  playing = true;
  r.feed(hum(1), RATE);
  playing = false;
  r.feed(cat(hum(1.2), quiet(1)), RATE);
  assert.equal(r.sent.length, 0);
  assert.equal(over, 1);
  r.input.stop();
});

// A word begun just as her waiting voice is let go (at the cap, or in a noisy room), not yet 250 ms of speech, is talked over, as once she
// plays: the trade for drive 3's bump (below). Until 2026-11-11 this test said the opposite: their turn started and cut her.
test('half-duplex: a word begun 40 ms before her voice plays, not yet speech, is talked over as once she plays: nothing is sent, and she isn\'t cut', async () => {
  let playing = false;
  let cut = false;
  const r = rig({ speaking: () => playing });
  const send = r.input.send.activity;
  r.input.send.activity = (edge) => { if (edge === 'start' && playing) [cut, playing] = [true, false]; send(edge); }; // as live.js does: the user's turn cuts her
  await r.input.start();
  r.feed(quiet(1), RATE);
  r.feed(yes.subarray(0, 640), RATE); // a word's first 40 ms: not yet sure to be speech
  playing = true; // she is let go as it goes on (at the cap, or in a noisy room)
  r.feed(cat(yes.subarray(640), quiet(1.5)), RATE);
  assert.deepEqual([r.sent.filter((x) => typeof x === 'string'), Math.round(msOf(r.sent)), cut], [[], 0, false]);
  r.input.stop();
});

/** The room of drive 3's cut (its floor about -78 dB). @param {number} seconds */
const still = (seconds) => quiet(seconds, 0.00035);
/**
 * Drive 3's bump, synthetic: broadband noise at the microphone, falling off at once (its loudest 20 ms about 32 dB over that room, the
 * detector's run peaking about 27 dB over it: the drive's peaked 28 dB over -78), gone under the detector's keep margin within 0.2 s.
 */
const bump = burst(0.4, 0.017).map((x, i) => x * Math.exp(-i / (RATE * 0.06)));

/**
 * Her voice from the phone's speaker begins leadMs into a sound at the microphone, in the phone's own batches (2048 at 48 kHz, 43 ms):
 * the room, the sound, and her voice (where-lunch at -6 dB) coming back 60 ms late. A user turn cuts her, as live.js does: her voice
 * stops at the end of that batch (one begun before her voice cuts her answer before a sound), and what she played comes back 60 ms
 * after. echo false: her voice doesn't reach the microphone (headphones). turns: what onTurn heard. @param {Float32Array} sound @param {number} leadMs
 * @param {{ duplex?: boolean, echo?: boolean }} [o]
 */
async function asSheBegins(sound, leadMs, { duplex = false, echo: heard = !duplex } = {}) {
  let playing = false;
  let cut = false;
  let frames = 0;
  /** @type {any[]} */
  const turns = [];
  const r = rig({ speaking: () => { const on = playing && !cut; if (on) frames++; return on; }, duplex: () => duplex, onTurn: (/** @type {any} */ t) => turns.push(t) });
  const send = r.input.send.activity;
  r.input.send.activity = (edge) => { if (edge === 'start') cut = true; send(edge); };
  await r.input.start();
  const lead = Math.round((leadMs * RATE) / 1000);
  r.feed(up3(still(2)));
  r.feed(up3(mix(still(lead / RATE), sound.subarray(0, lead))));
  const late = 3 * Math.round(RATE * 0.06);
  const her = up3(heard ? lunch.map((x) => x * 0.5) : new Float32Array(lunch.length));
  const around = up3(mix(still(lunch.length / RATE + 2), sound.subarray(lead)));
  let stop = cut ? 0 : her.length; // where her voice stopped, at 48 kHz
  for (let i = 0; i < around.length; i += 2048) {
    playing = i < stop;
    const piece = around.slice(i, i + 2048);
    for (let j = 0; j < piece.length; j++) if (i + j - late >= 0 && i + j - late < stop) piece[j] += her[i + j - late];
    r.feed(piece, 48_000);
    if (cut) stop = Math.min(stop, i + piece.length);
  }
  r.input.stop();
  return { edges: r.sent.filter((x) => typeof x === 'string'), ms: Math.round(msOf(r.sent)), cut, turns, herMs: Math.round((frames * 2048) / 48), playedMs: Math.round((her.length / 48_000) * 1000) };
}

// Drive 3, on the phone's speaker: a bump began about 150 ms before her first sound for a note; held by the detector, not yet speech, it
// was taken for the user's turn as her voice began, her voice stopped after 58 ms, and the provider went on from the middle of the note.
test('drive 3, the phone\'s speaker: a bump begun 150 ms before her voice, not yet speech, is no turn: nothing is sent, and her voice plays whole', async () => {
  // The shape: as her voice begins the detector holds it, with some speech in it and not 250 ms, about 28 dB over a floor of about -78.
  const d = new Detector({ sampleRate: RATE });
  d.push(cat(still(2), bump.subarray(0, RATE * 0.15)));
  assert.ok(d.speaking && d.speechMs > 0 && d.speechMs < 250, `held with ${d.speechMs} ms of speech`);
  const [floor, peak] = [/** @type {number} */ (d.floorDb), /** @type {number} */ (d.peakDb)];
  assert.ok(Math.abs(floor + 78) < 2 && Math.abs(peak - floor - 28) < 3, `floor ${floor.toFixed(1)} dB, peak ${(peak - floor).toFixed(1)} dB over it`);
  // On its own it is no speech: the detector throws it away, as it does a click.
  assert.deepEqual(detect(cat(still(2), bump, still(1))).map((e) => e.type), ['speech', 'discard']);
  const o = await asSheBegins(bump, 150);
  assert.deepEqual([o.edges, o.ms, o.cut], [[], 0, false], `a turn after ${o.herMs} ms of her voice`);
  assert.ok(o.herMs >= o.playedMs, `${o.herMs} ms of her ${o.playedMs} ms played`);
  // What a drive shows of it (the Trace's live.turn): no turn, and a line that it was dropped as her voice began, with how much of it was speech.
  assert.equal(o.turns.length, 1, JSON.stringify(o.turns));
  const [t] = o.turns;
  assert.deepEqual(Object.keys(t).sort(), ['end', 'floorDb', 'keptFrames', 'keptPeakDb', 'minDb', 'ms', 'peakDb', 'speechMs']);
  assert.deepEqual([t.end, t.ms, t.keptFrames], ['dropped', 0, 0], 'nothing was sent');
  assert.ok(t.speechMs > 0 && t.speechMs < 250, `${t.speechMs} ms of speech`);
  assert.ok(Math.abs(t.floorDb + 78) < 2 && Math.abs(t.peakDb - t.floorDb - 28) < 3, `floor ${t.floorDb} dB, loudest ${t.peakDb} dB`);
});

test('half-duplex: a word begun 150 or 200 ms before her voice, not yet 250 ms of speech by her first frame, is talked over too', async () => {
  for (const lead of [150, 200]) {
    const o = await asSheBegins(yes, lead);
    assert.deepEqual([o.edges, o.ms, o.cut], [[], 0, false], `${lead} ms before her: a turn after ${o.herMs} ms of her voice`);
    assert.deepEqual(o.turns.map((t) => [t.end, t.ms]), [['dropped', 0]], `${lead} ms before her: its line in the Trace`);
    assert.ok(o.turns[0].speechMs > 0 && o.turns[0].speechMs < 250, `${lead} ms before her: ${o.turns[0].speechMs} ms of speech`);
  }
});

test('half-duplex: a word that has counted as speech (250 ms) by her voice\'s first frame is the user\'s turn, which cuts her: before a sound of her, or in her first frame', async () => {
  // 300 ms before: a turn since 260 ms of it, so her answer is cut before a sound. 240 ms before: it counts with her first frame (43 ms).
  for (const [lead, herMs] of [[300, 0], [240, 43]]) {
    const o = await asSheBegins(yes, lead);
    assert.deepEqual([o.edges, o.cut, o.herMs], [['start', 'end'], true, herMs], `${lead} ms before her`);
    assert.ok(o.ms >= 450 + 200 - 20, `${lead} ms before her: ${o.ms} ms sent for a 450 ms word`);
    // A turn is traced as before: one line, ended by its pause, the keys a turn's line has, and no line for a dropped run.
    assert.deepEqual(o.turns.map((t) => t.end), ['pause'], `${lead} ms before her`);
    assert.deepEqual(Object.keys(o.turns[0]).sort(), ['end', 'floorDb', 'keptFrames', 'keptPeakDb', 'minDb', 'ms', 'peakDb']);
  }
});

// Her stream runs dry mid-answer when the provider's pieces come late, and plays again once 150 ms are in (spec §10.8): her voice begins
// again, and what the microphone holds in the gap is her own echo.
test('half-duplex: her stream runs dry for 150 ms mid-answer and plays on: her echo, held in the gap, doesn\'t cut her as she resumes', async () => {
  let playing = false;
  let cut = false;
  /** @type {any[]} */
  const turns = [];
  const r = rig({ speaking: () => playing && !cut, onTurn: (/** @type {any} */ t) => turns.push(t) });
  const send = r.input.send.activity;
  r.input.send.activity = (edge) => { if (edge === 'start') cut = true; send(edge); };
  await r.input.start();
  r.feed(up3(still(2)));
  const late = 3 * Math.round(RATE * 0.06);
  const gap = 3 * Math.round(RATE * 0.15);
  const half = up3(lunch.map((x) => x * 0.5));
  const mid = half.length >> 1;
  const her = cat(half.subarray(0, mid), new Float32Array(gap), half.subarray(mid)); // as played, the gap silent
  const around = up3(still(her.length / (3 * RATE) + 2));
  for (let i = 0; i < around.length; i += 2048) {
    playing = i < her.length && !(i >= mid && i < mid + gap);
    const piece = around.slice(i, i + 2048);
    for (let j = 0; j < piece.length; j++) piece[j] += her[i + j - late] ?? 0; // what she played, 60 ms late
    r.feed(piece, 48_000);
  }
  r.input.stop();
  assert.deepEqual([r.sent.filter((x) => typeof x === 'string'), cut], [[], false]);
  assert.deepEqual(turns.map((t) => t.end), ['dropped'], 'her echo is dropped as she resumes, and says so in the Trace');
});

// Headphones or the car (full duplex): annai hears while she speaks, and the rule above is half-duplex's alone.
test('full duplex: a word begun 40 ms before her voice cuts her, as speech over her does; drive 3\'s bump is thrown away as a click: neither changed by the speaker\'s rule', async () => {
  const word = await asSheBegins(yes, 40, { duplex: true });
  assert.deepEqual([word.edges, word.cut], [['start', 'end'], true]);
  assert.ok(word.ms >= 450 + 200 - 20 && word.herMs > 43, `${word.ms} ms sent, after ${word.herMs} ms of her voice`);
  const bumped = await asSheBegins(bump, 150, { duplex: true });
  assert.deepEqual([bumped.edges, bumped.ms, bumped.cut], [[], 0, false]);
  assert.deepEqual([...word.turns, ...bumped.turns].filter((t) => t.end === 'dropped'), [], 'no run is dropped as her voice begins where annai hears her');
});

// realtime-fix2 P2: speech begun over her voice on the speaker, going on after it, had its tail sent as a turn ("on the way."), and answered.
test('half-duplex: speech begun over her voice and going on after it ends is let go whole, until a real pause; what follows the pause is a turn', async () => {
  let playing = false;
  let over = 0;
  const r = rig({ speaking: () => playing, onOver: () => over++ });
  await r.input.start();
  r.feed(quiet(1), RATE);
  playing = true;
  r.feed(cat(quiet(0.5), lunch.subarray(0, lunch.length >> 1)), RATE); // the user starts while she speaks
  playing = false;
  r.feed(cat(lunch.subarray(lunch.length >> 1), quiet(1)), RATE); // and goes on after she stops
  assert.equal(r.sent.length, 0, 'nothing of it sent'); // (counted: a diff of the audio takes long to print)
  assert.equal(over, 1);
  r.feed(cat(gas, quiet(1.5)), RATE);
  assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end']);
  const ms = msOf(r.sent);
  const said = (gas.length / RATE) * 1000;
  assert.ok(ms > said && ms < said + 1400, `${ms} ms sent for ${said} ms: none of the run over her`);
  assert.equal(over, 1);
  r.input.stop();
});

test('her voice tapped off mid-word (a tap cut): the user speaking at once is sent whole too', async () => {
  let playing = false;
  const r = rig({ speaking: () => playing });
  await r.input.start();
  r.feed(quiet(1), RATE);
  playing = true;
  r.feed(lunch.subarray(0, lunch.length >> 1).map((x) => x * 0.3), RATE);
  playing = false; // the tap: her voice stops now
  r.input.tapped();
  r.feed(cat(yes, quiet(1.5)), RATE);
  assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end']);
  assert.ok(msOf(r.sent) >= 450 + 200 - 20, `${Math.round(msOf(r.sent))} ms`);
  r.input.stop();
});

test('half-duplex: the user speaking after her voice ends starts a turn, and nothing heard while she played goes with it (its pre-roll is dropped)', async () => {
  const r = await echo(0, { after: gas });
  assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end']);
  const ms = msOf(r.sent);
  const said = (gas.length / RATE) * 1000;
  assert.ok(ms > said && ms < said + 1400, `${ms} ms sent for ${said} ms of speech: none of her ${Math.round((lunch.length / RATE) * 1000)} ms`);
  r.input.stop();
});

// realtime-fix2 P1: her answer waits while the microphone is not quiet now; a resumption's first frames come before it is surely speech.
test('stillMs: how long nothing has been over the floor, from the first louder frame on, before a turn is sure of it', async () => {
  const r = rig();
  assert.equal(r.input.stillMs, Infinity, 'nothing heard yet');
  await r.input.start();
  r.feed(quiet(1), RATE);
  assert.ok(r.input.stillMs >= 900, `${r.input.stillMs} ms`);
  r.feed(yes.subarray(0, RATE * 0.06), RATE); // 60 ms of speech: not yet speech to the detector
  assert.ok(r.input.stillMs < 60, `${r.input.stillMs} ms`);
  assert.equal(r.sent.length, 0);
  r.input.stop();
});

test('full duplex (headphones or the car, with cutting in by voice on): the user speaking over her starts a turn', async () => {
  let playing = true;
  const r = rig({ speaking: () => playing, duplex: () => true });
  await r.input.start();
  r.feed(cat(quiet(1), lunch, quiet(1)), RATE);
  assert.equal(r.sent[0], 'start', 'the user cut in');
  playing = false;
  r.input.stop();
});

test('a click or a door slam leaves nothing: no activity and no audio, so no billed turn (review)', async () => {
  const r = rig();
  await r.input.start();
  r.feed(up3(cat(quiet(1), burst(0.12, 0.8), quiet(1.5), burst(0.2, 0.9), quiet(1.5))));
  assert.deepEqual(r.sent, [], 'nothing left the phone');
  // Speech after it is sent whole, its start included.
  r.feed(up3(cat(lunch, quiet(1.5))));
  assert.equal(r.sent[0], 'start');
  assert.equal(r.sent.at(-1), 'end');
  assert.ok(msOf(r.sent) > (lunch.length / RATE) * 1000, 'the whole sentence, not from where it was sure');
  r.input.stop();
});

test('a microphone that opens with zeros: a short word said at once is sent whole as one turn, and a car or a loud room there sends nothing (detector-floor)', async () => {
  const zeros = new Float32Array(RATE);
  for (const word of [(await clip('where-eat')).subarray(0, Math.round(0.3 * RATE)), await clip('thanks')]) {
    const r = rig();
    await r.input.start();
    r.feed(up3(cat(zeros, word, room(4, new Float32Array(0)))));
    assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end']);
    assert.ok(msOf(r.sent) > (word.length / RATE) * 1000, `${msOf(r.sent)} ms sent for ${(word.length / RATE) * 1000} ms of a word: all of it`);
    r.input.stop();
  }
  for (const noise of [brown(6, 0.5), room(8, new Float32Array(0), undefined, 0.016)]) {
    const r = rig();
    await r.input.start();
    r.feed(up3(cat(zeros, noise)));
    assert.deepEqual([r.sent.filter((x) => typeof x === 'string'), msOf(r.sent)], [[], 0], 'nothing left the phone');
    r.input.stop();
  }
});

test('Koe speaks first as a microphone that opened with zeros hears a car: the car, held as unsure speech, is not the user cutting her (detector-floor review 1)', async () => {
  for (const at of [0.1, 0.3, 0.6]) {
    let playing = false;
    const r = rig({ speaking: () => playing });
    await r.input.start();
    const car = brown(6, 0.5);
    r.feed(up3(cat(new Float32Array(RATE / 2), car.subarray(0, Math.round(at * RATE)))));
    playing = true;
    r.feed(up3(mix(car.subarray(Math.round(at * RATE), Math.round((at + 2) * RATE)), lunch.map((x) => x * 0.3))));
    playing = false;
    r.feed(up3(car.subarray(Math.round((at + 2) * RATE))));
    assert.deepEqual([r.sent.filter((x) => typeof x === 'string'), msOf(r.sent)], [[], 0], `her voice ${at} s into the car: nothing left the phone`);
    r.input.stop();
  }
});

/** The loudest stretch of a clip, as a short word. @param {Float32Array} pcm @param {number} seconds */
function loudest(pcm, seconds) {
  const n = Math.round(seconds * RATE);
  let best = 0;
  let most = -1;
  for (let i = 0; i + n <= pcm.length; i += 160) {
    let e = 0;
    for (let j = i; j < i + n; j++) e += pcm[j] * pcm[j];
    if (e > most) [most, best] = [e, i];
  }
  return pcm.slice(best, best + n);
}
/** A 1 kHz tone at about db in the speech band, its loudness swinging by swingDb at 4 Hz (a word's syllables). @param {number} db @param {number} seconds @param {number} [swingDb] */
const tone = (db, seconds, swingDb = 0) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) =>
  Math.sqrt(2 * 10 ** (db / 10)) * 10 ** ((swingDb * Math.sin((2 * Math.PI * 4 * i) / RATE)) / 20) * Math.sin((2 * Math.PI * 1000 * i) / RATE));
/** A room of about -49 dBFS (amp 0.006) or another, for any length. @param {number} seconds @param {number} [amp] */
const roomFor = (seconds, amp = 0.006) => room(seconds + 3.1, new Float32Array(0), undefined, amp).subarray(0, Math.round(seconds * RATE));

test('a microphone that opened with zeros in a room of -49 dB, Koe speaking first: a quick "yes" 100 ms after her is sent, as on main (detector-floor review 2)', async () => {
  const yes = loudest(gas, 0.45);
  for (const before of [0, 0.5]) {
    let playing = false;
    const r = rig({ speaking: () => playing });
    await r.input.start();
    // In batches of 683 samples, as a 16 kHz capture can give them: where a turn starts depends on it.
    const feed = (/** @type {Float32Array} */ pcm) => { for (let i = 0; i < pcm.length; i += 683) r.feed(pcm.subarray(i, i + 683), RATE); };
    feed(cat(new Float32Array(RATE / 2), roomFor(before)));
    playing = true;
    feed(mix(roomFor(2), lunch.map((x) => x * 0.3)));
    playing = false;
    feed(cat(roomFor(0.1), yes, roomFor(2)));
    assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end'], `${before} s of the room before her voice`);
    r.input.stop();
  }
});

test('a tap or a knock as a microphone opens with zeros, then a steady room of -45 dB: nothing is sent (detector-floor review 2, S3b)', async () => {
  const r = rig();
  await r.input.start();
  r.feed(up3(cat(new Float32Array(RATE / 5), burst(0.08, 0.8), roomFor(3, 0.016))));
  assert.deepEqual([r.sent.filter((x) => typeof x === 'string'), msOf(r.sent)], [[], 0], 'nothing left the phone');
  r.input.stop();
});

test('Koe speaking first after the zeros, then her echo, a short quiet and the user\'s word: the word is sent, as on main (detector-floor review 2, S5)', async () => {
  let playing = false;
  const r = rig({ speaking: () => playing });
  await r.input.start();
  r.feed(new Float32Array(RATE / 10), RATE);
  playing = true;
  r.feed(tone(-30, 1), RATE);
  playing = false;
  for (const gap of [0.1, 0.5]) r.feed(cat(tone(-40, 0.15), tone(-50, gap), tone(-25, 0.4, 10), tone(-58, 2)), RATE);
  assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end', 'start', 'end'], 'each word after a quiet of 0.1 and 0.5 s');
  r.input.stop();
});

test('full duplex (the car, headphones) after zeros in a room of about -47 dB: her own faint echo, held over the guess, never starts a turn while she plays (detector-floor re-check 1)', async () => {
  const her = cat(lunch, gas, lunch);
  for (const gain of [0.07, 0.1]) {
    let playing = false;
    /** @type {string[]} */
    const during = [];
    const r = rig({ speaking: () => playing, duplex: () => true });
    await r.input.start();
    const noise = roomFor(8, 0.012);
    const at = Math.round(0.4 * RATE);
    const echo = new Float32Array(noise.length);
    echo.set(her.map((x) => x * gain), at);
    const pcm = cat(new Float32Array(RATE / 2), mix(noise, echo));
    const from = RATE / 2 + at;
    for (let i = 0; i < pcm.length; i += 683) {
      playing = i >= from && i < from + her.length;
      const before = r.sent.length;
      r.feed(pcm.subarray(i, i + 683), RATE);
      if (playing) during.push(...r.sent.slice(before).filter((x) => typeof x === 'string').map(String));
    }
    assert.deepEqual(during, [], `her echo at x${gain}: no turn while she plays`);
    r.input.stop();
  }
});

test("given the session to send to, it sends at the session's rate: 8 kHz for one that takes G.711 (K6)", async () => {
  /** @type {(string | Uint8Array)[]} */
  const sent = [];
  /** @type {((pcm: Float32Array, rate: number) => void) | null} */
  let frames = null;
  const mic = { async open(/** @type {any} */ c) { frames = c.onFrames; return { close() {} }; } };
  const session = { audioIn: { format: 'pcmu', rate: 8000 }, activity: (/** @type {string} */ edge) => sent.push(edge), audio: (/** @type {Uint8Array} */ b) => sent.push(b) };
  const input = new LiveInput({ mic, send: session });
  await input.start();
  const pcm = up3(cat(quiet(2), lunch, quiet(2)));
  for (let i = 0; i < pcm.length; i += 2048) /** @type {any} */ (frames)(pcm.subarray(i, i + 2048), 48_000);
  const chunks = /** @type {Uint8Array[]} */ (sent.filter((x) => typeof x !== 'string'));
  assert.deepEqual([sent[0], sent.at(-1)], ['start', 'end']);
  assert.ok(chunks.slice(0, -1).every((c) => c.length === 1600), '100 ms chunks of 8 kHz PCM16');
  input.stop();
});

// voice-fix item 3 (the iPhone trace, 2026-10-22: "Listening" for 29 s after the user stopped): the investigation's zero-frame pattern.
test("near-silent frames from the microphone (60 ms of zeros every half second) don't keep a turn going: it ends at the user's pause", async () => {
  /** @type {any[]} */
  const turns = [];
  const r = rig({ onTurn: (/** @type {any} */ t) => turns.push(t) });
  await r.input.start();
  r.feed(room(40, lunch, (t) => t > 3 + lunch.length / RATE && t % 0.5 < 0.06), RATE);
  assert.deepEqual(r.sent.filter((x) => typeof x === 'string'), ['start', 'end']);
  const ms = msOf(r.sent);
  assert.ok(ms < (lunch.length / RATE) * 1000 + 1500, `${Math.round(ms)} ms sent for ${Math.round((lunch.length / RATE) * 1000)} ms of speech`);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].end, 'pause');
  r.input.stop();
});

test('a realtime turn is capped at about 15 s: speech that never pauses goes as turns of 15 s at most, each traced as capped', async () => {
  /** @type {any[]} */
  const turns = [];
  const r = rig({ onTurn: (/** @type {any} */ t) => turns.push(t) });
  await r.input.start();
  const talk = cat(...Array.from({ length: 10 }, () => cat(lunch, quiet(0.2), gas, quiet(0.2))));
  r.feed(cat(quiet(0.5), talk), RATE);
  r.input.stop();
  // The rest of the sentence after a cap is a turn at once: the floor goes back to where the turn began (review M3).
  const said = (talk.length / RATE) * 1000;
  assert.ok(msOf(r.sent) > said * 0.97, `${Math.round(msOf(r.sent))} ms sent of ${Math.round(said)} ms of speech`);
  /** The ms of sound in each turn. */
  const each = [];
  let n = 0;
  for (const x of r.sent) {
    if (x === 'start') n = 0;
    else if (x === 'end') each.push(n);
    else if (typeof x !== 'string') n += (x.length / 2 / RATE) * 1000;
  }
  assert.ok(each.length >= 2, `${each.length} turns`);
  assert.ok(each.every((ms) => ms <= 15_500), each.map(Math.round).join(', '));
  assert.equal(turns[0].end, 'cap');
  assert.equal(turns.at(-1).end, 'close', 'what was still going when listening stopped');
});

test("each turn's end is traced as numbers only: why it ended, how long, the floor and the loudest frame in dB", async () => {
  /** @type {any[]} */
  const turns = [];
  const r = rig({ onTurn: (/** @type {any} */ t) => turns.push(t) });
  await r.input.start();
  r.feed(cat(quiet(1), lunch, quiet(1.5)), RATE);
  assert.equal(turns.length, 1);
  const [t] = turns;
  assert.deepEqual(Object.keys(t).sort(), ['end', 'floorDb', 'keptFrames', 'keptPeakDb', 'minDb', 'ms', 'peakDb']);
  assert.equal(t.end, 'pause');
  assert.ok(Number.isFinite(t.floorDb) && Number.isFinite(t.peakDb) && t.peakDb > t.floorDb + 30, JSON.stringify(t));
  assert.ok(t.ms > 1000 && t.ms < 4000, JSON.stringify(t));
  r.input.stop();
});

test('cut(): a turn the model has stopped transcribing ends now (traced so), and its sound after the cut must start a turn of its own over a floor learned again', async () => {
  /** @type {any[]} */
  const turns = [];
  const r = rig({ onTurn: (/** @type {any} */ t) => turns.push(t) });
  await r.input.start();
  r.feed(cat(quiet(1), lunch.subarray(0, lunch.length >> 1)), RATE);
  assert.equal(r.input.active, true);
  r.input.cut('transcript');
  assert.equal(r.input.active, false);
  assert.equal(r.sent.at(-1), 'end');
  assert.equal(turns[0].end, 'transcript');
  const n = r.sent.length;
  r.feed(quiet(2), RATE);
  assert.equal(r.sent.length, n, 'nothing while nobody speaks');
  r.input.cut('transcript'); // no turn: nothing
  assert.equal(r.sent.length, n);
  r.input.stop();
});

// realtime-fix2 review M1: her voice's wait after the user's turn (live.js mayPlay) must never hold forever, nor cut more answers in
// noise than playing at once did (main), and holds only in half-duplex.
const { mayPlay, HOLD_MS } = await import('../../src/core/koe/live.js');

test('mayPlay: speech begun holds her; else the wait after the turn, a quiet microphone, and at most 1 s more; never with full duplex or in a noisy room', () => {
  const quietNow = { hearing: false, stillMs: 500, noisy: false };
  const loudNow = { hearing: false, stillMs: 20, noisy: false };
  const at = (sinceEndMs, sinceWordMs = sinceEndMs) => ({ duplex: false, sinceEndMs, sinceWordMs });
  assert.equal(mayPlay(null, at(0)), true, 'no microphone');
  assert.equal(mayPlay(quietNow, { ...at(100), duplex: true }), true, 'headphones or the car: no wait');
  assert.equal(mayPlay({ ...loudNow, noisy: true }, at(100)), true, 'a noisy room: at once, as before the wait');
  assert.equal(mayPlay(quietNow, at(HOLD_MS - 50)), false);
  assert.equal(mayPlay(quietNow, at(HOLD_MS)), true);
  assert.equal(mayPlay(loudNow, at(HOLD_MS + 500)), false, 'a word may be beginning');
  assert.equal(mayPlay(loudNow, at(HOLD_MS + 1000)), true, 'the cap: 1 s past the wait, whatever stillMs says');
  assert.equal(mayPlay(loudNow, at(HOLD_MS + 3000, 900)), false, 'her first word came late: 1 s from it');
  assert.equal(mayPlay(loudNow, at(HOLD_MS + 3000, 1000)), true);
  assert.equal(mayPlay({ ...loudNow, hearing: true }, at(60_000)), false, 'speech begun holds her: it is bounded by the turn');
});

/** A room whose noise wanders hard from frame to frame (a car's road, wind, people): it makes turns of its own. @param {number} seconds @param {number} seed */
function rough(seconds, seed) {
  const rnd = (s) => () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1;
  const r = rnd(seed);
  const g = rnd(seed + 1000);
  const out = new Float32Array(Math.round(seconds * RATE));
  let w = 0;
  for (let i = 0; i < out.length; i++) {
    if (i % 320 === 0) w = 0.8 * w + 3 * g();
    out[i] = r() * 0.01 * 10 ** (w / 20);
  }
  return out;
}

/**
 * One user turn in a room, then her answer's first word 0.9 s after the turn's end (the realtime check's median): when her voice
 * starts, by mayPlay (or at once, as main), and whether a turn began before it, which cuts her. @param {Float32Array} pcm @param {boolean} hold
 */
function answer(pcm, hold) {
  /** @type {((pcm: Float32Array, rate: number) => void) | null} */
  let frames = null;
  let clock = 0;
  /** @type {[string, number][]} */
  const sent = [];
  const input = new LiveInput({ mic: { async open(c) { frames = c.onFrames; return { close() {} }; } }, send: { activity: (e) => sent.push([e, clock]), audio: () => {} } });
  return input.start().then(() => {
    let end = null;
    let played = null;
    for (let i = 0; i < pcm.length && played === null; i += 320) {
      clock = (i / RATE) * 1000;
      /** @type {any} */ (frames)(pcm.subarray(i, i + 320), RATE);
      end ??= sent.find(([e, at]) => e === 'end' && at > 3000)?.[1] ?? null;
      if (end === null || clock < end + 900) continue;
      if (sent.some(([e, at]) => e === 'start' && at > end)) return { end, cut: true };
      if (!hold || mayPlay(input, { duplex: false, sinceEndMs: clock - end, sinceWordMs: clock - end - 900 })) played = clock;
    }
    return { end, cut: false, waited: played === null || end === null ? null : played - end - 900 };
  });
}

test('in a room whose noise makes turns of its own, the wait cuts no more of her answers than playing at once did', async () => {
  let main = 0;
  let held = 0;
  let n = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const pcm = rough(10, seed);
    pcm.set(lunch.map((x, j) => x + pcm[3 * RATE + j]), 3 * RATE);
    const [a, b] = await Promise.all([answer(pcm, false), answer(pcm, true)]);
    if (a.end === null) continue;
    n++;
    main += Number(a.cut);
    held += Number(b.cut);
  }
  assert.ok(n >= 30, `${n} rooms with a turn`);
  assert.ok(held <= main, `cut: ${held} of ${n} with the wait, ${main} of ${n} at once`);
});

test('in a quiet room the wait holds her for a user going on after a thinking pause, and lets her go 1.2 s after the turn when they don\'t', async () => {
  const pause = cat(quiet(3), lunch, quiet(1.6), gas, quiet(2)); // they go on 0.9 s after the turn's end
  const r = await answer(pause, true);
  assert.equal(r.cut, true, 'their going on started a turn before she played');
  const done = await answer(cat(quiet(3), lunch, quiet(4)), true);
  assert.equal(done.cut, false);
  assert.ok(done.waited !== null && done.waited >= HOLD_MS - 900 && done.waited <= HOLD_MS - 900 + 40, `waited ${done.waited} ms past her first word`);
});

// The voice-yes design: annai's card arms nothing on a line begun over her voice, by half-duplex's own rule, on every route (overHer).
/** A rig that notes, at each activity edge, whether the run is hers. @param {Record<string, any>} o */
function herRig(o) {
  /** @type {any} */
  let input = null;
  /** @type {[string, boolean][]} */
  const edges = [];
  let frames = /** @type {((pcm: Float32Array, rate: number) => void) | null} */ (null);
  const mic = { async open(/** @type {any} */ c) { frames = c.onFrames; return { close() {} }; } };
  input = new LiveInput({ mic, send: { activity: (edge) => edges.push([edge, input.overHer]), audio: () => {} }, ...o });
  return { input, edges, feed: (/** @type {Float32Array} */ pcm) => { for (let i = 0; i < pcm.length; i += 2048) /** @type {any} */ (frames)(pcm.subarray(i, i + 2048), RATE); } };
}

test('overHer, full duplex: a turn begun while her voice plays, or within its tail after it, quiet between or not, is hers (her voice comes back late where annai hears while she speaks); a reply after the tail is not', async () => {
  let playing = false;
  const r = herRig({ speaking: () => playing, duplex: () => true });
  await r.input.start();
  r.feed(quiet(1));
  playing = true;
  r.feed(lunch); // her voice, heard back at full loudness (the car): it starts a turn, as cutting in by voice does
  playing = false;
  r.feed(quiet(1.5));
  assert.deepEqual(r.edges, [['start', true], ['end', true]], 'her echo, begun as she played');
  r.edges.length = 0;
  playing = true;
  r.feed(quiet(0.5));
  playing = false;
  r.feed(cat(quiet(0.15), yes, quiet(1.5)));
  assert.deepEqual(r.edges, [['start', true], ['end', true]], 'begun 150 ms after her, after a quiet: it may be her voice coming back, so hers');
  r.edges.length = 0;
  playing = true;
  r.feed(quiet(0.5));
  playing = false;
  r.feed(cat(quiet(0.5), yes, quiet(1.5)));
  assert.deepEqual(r.edges, [['start', false], ['end', false]], 'a reply 500 ms after her, past the tail: the user\'s');
  // Her short word (0.3 s: "Okay."), heard back 0.5 s late, as a car's loop gives it: it begins 200 ms after her voice ended, after a quiet.
  r.edges.length = 0;
  const word = lunch.slice(Math.round(RATE * 0.2), Math.round(RATE * 0.5));
  const back = cat(quiet(0.5), word, quiet(1.5));
  playing = true;
  r.feed(back.slice(0, Math.round(RATE * 0.3)));
  playing = false;
  r.feed(back.slice(Math.round(RATE * 0.3)));
  assert.deepEqual(r.edges, [['start', true], ['end', true]], 'her own word coming back after she stopped: hers');
  r.edges.length = 0;
  playing = true;
  r.feed(quiet(0.5));
  playing = false;
  r.feed(cat(quiet(0.04), yes, quiet(1.5)));
  assert.deepEqual(r.edges, [['start', true], ['end', true]], 'begun 40 ms after her: taken for talking over her, as on the speaker');
  r.edges.length = 0;
  playing = true;
  r.feed(lunch.map((x) => x * 0.5));
  playing = false;
  r.feed(cat(lunch.slice(0, Math.round(RATE * 0.25)).map((x) => x * 0.5), yes, quiet(1.5))); // her echo running on into a word, no quiet between
  assert.equal(r.edges[0]?.[1], true, 'begun over her, no quiet since: hers');
  r.input.stop();
});

test('overHer, full duplex: a tap that stopped her keeps her tail: a run begun within it is hers, tap or no tap; one begun after it is the user\'s (tapped)', async () => {
  let playing = false;
  const r = herRig({ speaking: () => playing, duplex: () => true });
  await r.input.start();
  r.feed(quiet(1));
  playing = true;
  r.feed(quiet(1)); // she has spoken for a second
  playing = false; // a tap on Shiori stops her (LiveKoe.interrupt)
  r.input.tapped();
  r.feed(cat(quiet(0.1), yes, quiet(1.5)));
  assert.deepEqual(r.edges, [['start', true], ['end', true]], 'begun 100 ms after the tap, inside her tail: hers, as her last word coming back would be');
  r.edges.length = 0;
  playing = true;
  r.feed(quiet(1));
  playing = false;
  r.input.tapped();
  r.feed(cat(quiet(0.5), yes, quiet(1.5)));
  assert.deepEqual(r.edges, [['start', false], ['end', false]], 'begun 500 ms after the tap, past her tail: the user\'s');
  r.input.stop();
});

test('overHer, full duplex: a tap as her voice begins keeps her tail: what she played comes back after the tap, and is hers (the real-voice check\'s car: -6 dB, 400 ms)', async () => {
  let playing = false;
  const r = herRig({ speaking: () => playing, duplex: () => true });
  await r.input.start();
  r.feed(quiet(1));
  // Her reply's first word, cut by a tap 0.3 s in: none of it is back yet, and all of it comes back after the tap (0.1 s later).
  playing = true;
  r.feed(quiet(0.3));
  playing = false;
  r.input.tapped();
  r.feed(cat(quiet(0.1), yes.slice(0, Math.round(RATE * 0.3)).map((x) => x * 0.5), quiet(1.5)));
  assert.deepEqual(r.edges, [['start', true], ['end', true]], 'her own word, back after the tap: hers');
  r.input.stop();
});

test('overHer, full duplex: her last word, tapped as it ends after a quiet in her stream, comes back after the tap as a run of its own, and is hers (the final review\'s probe: -6 dB, 400 ms)', async () => {
  let playing = false;
  const r = herRig({ speaking: () => playing, duplex: () => true });
  await r.input.start();
  r.feed(quiet(1));
  // Her stream: 0.45 s of quiet, then a 0.3 s word, tapped as it ends; the microphone has heard only the quiet's echo so far.
  playing = true;
  r.feed(quiet(0.75));
  playing = false;
  r.input.tapped();
  r.feed(cat(quiet(0.1), yes.slice(0, Math.round(RATE * 0.3)).map((x) => x * 0.5), quiet(1.5)));
  assert.deepEqual(r.edges, [['start', true], ['end', true]], 'her word, back 100 ms after the tap: hers');
  r.input.stop();
});

test('overHer, full duplex: a sentence of hers, a 0.9 s pause, a word, tapped as the word ends: the sentence\'s echo and the word\'s are both hers (the final review\'s probe: -6 dB, 400 ms)', async () => {
  let playing = false;
  const r = herRig({ speaking: () => playing, duplex: () => true });
  await r.input.start();
  r.feed(quiet(1));
  const sentence = lunch.map((x) => x * 0.5);
  const word = yes.slice(0, Math.round(RATE * 0.3)).map((x) => x * 0.5);
  // Her stream: the sentence, 0.9 s of quiet, the word; the microphone hears it all 0.4 s late, so at the tap the word's echo is still to come.
  playing = true;
  r.feed(cat(quiet(0.4), sentence, quiet(0.8)));
  playing = false;
  r.input.tapped();
  r.feed(cat(quiet(0.1), word, quiet(1.5)));
  assert.deepEqual(r.edges, [['start', true], ['end', true], ['start', true], ['end', true]], 'the sentence\'s echo, then the word\'s after the tap: both hers');
  r.input.stop();
});

test('overHer, half-duplex: every turn it sends is the user\'s, as half-duplex already let go of hers; with no voice of hers at all, nothing is hers', async () => {
  let playing = false;
  const r = herRig({ speaking: () => playing });
  await r.input.start();
  r.feed(quiet(1));
  playing = true;
  r.feed(lunch.map((x) => x * 0.3));
  playing = false;
  r.feed(cat(quiet(0.1), yes, quiet(1.5)));
  assert.deepEqual(r.edges, [['start', false], ['end', false]]);
  r.input.stop();
  const none = herRig({ duplex: () => true });
  await none.input.start();
  none.feed(cat(quiet(1), lunch, quiet(1.5)));
  assert.deepEqual(none.edges, [['start', false], ['end', false]]);
  none.input.stop();
});

// The level check (voice/level.js) over real speech, wired as Live wires it, with every line answered: each teaches it.
/** pcm made louder or quieter so its loudest frame is db, as the detector measures it. @param {Float32Array} pcm @param {number} db */
function at(pcm, db) {
  const seg = /** @type {any} */ (detect(cat(quiet(0.6), pcm, quiet(1))).find((e) => e.type === 'segment'));
  const k = 10 ** ((db - seg.peakDb) / 20);
  return pcm.map((x) => x * k);
}
/** A room whose floor the detector reads at floor dB. @param {number} seconds @param {number} [floor] */
const playing = (seconds, floor = -54) => quiet(seconds, 0.006 * 10 ** ((floor + 54) / 20));
/** LiveInput with the level check, after two loud turns she answered (-12 dB): voiceDb is known. @param {number} [floor] the room's */
async function loudTwice(floor) {
  const level = new VoiceLevel();
  const r = rig({ minDb: (/** @type {number} */ floor) => level.minimum(floor), onTurn: (/** @type {any} */ t) => { if (t.end === 'pause' && t.peakDb !== null) level.heard(t.peakDb); } });
  await r.input.start();
  r.feed(playing(1.5, floor), RATE);
  for (let i = 0; i < 2; i++) r.feed(cat(at(gas, -12), playing(1.5, floor)), RATE);
  const starts = () => r.sent.filter((x) => x === 'start').length;
  assert.equal(starts(), 2);
  assert.ok(Math.abs(/** @type {number} */ (level.db) + 12) < 0.5, `voiceDb ${level.db}`);
  return { r, starts };
}

test('the level check: over something playing, after two loud turns she answered, a question 12 or 17 dB quieter still starts a turn', async () => {
  for (const under of [12, 17]) {
    const { r, starts } = await loudTwice();
    r.feed(cat(at(lunch, -12 - under), playing(1.5)), RATE);
    assert.equal(starts(), 3, `${under} dB under`);
    r.input.stop();
  }
});

test('the level check: after two loud turns, a question whose first words are soft (16 dB under) and whose last are loud has begun its turn before the loud ones', async () => {
  const { r, starts } = await loudTwice();
  r.feed(at(lunch, -28), RATE);
  assert.equal(starts(), 3, 'its turn has begun before its loud words');
  r.feed(cat(at(gas, -12), playing(1.5)), RATE);
  assert.equal(starts(), 3, 'one turn');
  r.input.stop();
});

test('the level check: a lyric well under the voice (24 dB under its loud end) starts no turn; the user after it does', async () => {
  const { r, starts } = await loudTwice();
  r.feed(cat(at(hum(3, 0.1), -36), playing(1)), RATE);
  assert.equal(starts(), 2, 'the lyric opened no turn');
  r.feed(cat(at(lunch, -14), playing(1.5)), RATE);
  assert.equal(starts(), 3);
  r.input.stop();
});

test('the level check: with nothing playing (floors up to -72 dB: a still room, a fan, a car with its music off) no line right after loud ones is too soft to start a turn: a quiet one (12 dB under), a whisper (20), a quiet line from two metres (25)', async () => {
  for (const floor of [-90, -80, -75, -72]) for (const under of [12, 20, 25]) {
    const { r, starts } = await loudTwice(floor);
    r.feed(cat(at(lunch, -12 - under), playing(1.5, floor)), RATE);
    assert.equal(starts(), 3, `${under} dB under, over ${floor} dB`);
    r.input.stop();
  }
});

test("a stop while nobody answers the phone's question: start() is over at once; a microphone let open after it is closed at once and heard by no one, and one refused after it tells no one", async () => {
  for (const late of ['opens', 'is refused']) {
    /** @type {any} */
    let asked = null;
    let closed = 0;
    /** @type {any[]} */
    const told = [];
    const mic = { open: (/** @type {any} */ c) => new Promise((yes, no) => { asked = { c, yes, no }; }) };
    const input = new LiveInput({ mic: /** @type {any} */ (mic), send: { activity: (edge) => told.push(edge), audio: () => told.push('sound') }, onError: (e) => told.push(e) });
    let over = false;
    const start = input.start().then(() => { over = true; });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(over, false, 'it waits for the answer');
    input.stop();
    await inTime(start, 'start() still waits for the microphone after the stop', 500);
    if (late === 'opens') asked.yes({ close: () => { closed++; } });
    else asked.no(new Error('Permission denied'));
    await new Promise((r) => setTimeout(r, 20)); // a refusal nobody takes would fail this test as an unhandled rejection
    if (late === 'opens') asked.c.onFrames(up3(lunch), 48_000);
    assert.deepEqual([closed, told], [late === 'opens' ? 1 : 0, []], late);
  }
});

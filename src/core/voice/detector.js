import { biquad } from './pcm.js';

/**
 * The end-of-sentence detector (spec §10.2). It measures energy in the speech band against a background-noise floor that keeps adapting;
 * speech followed by a pause (700 ms by default, tunable) becomes a segment. It only cuts audio: it never decides to stop listening.
 *
 * Frames are 20 ms. Speech starts when 3 of 4 frames are startDb over the floor, and goes on while frames stay keepDb over it. The floor
 * falls fast and rises slowly. Sound steady for a second (an engine, a fan, a window opened) becomes the new floor: speech rises and
 * falls with every syllable, steady noise doesn't. A segment keeps a little before the speech and after it; one with too little speech
 * in it (a click, a door) is thrown away. A frame of near digital silence (under SILENT_DB, or a quarter of it zeros: a microphone just
 * opened, an iPhone's echo canceller) doesn't move a learned floor, and in speech it is quiet, or a turn runs on.
 * Before any floor, or under a young one, it makes the floor a guess, FLOOR_MIN_DB, so a word said as a new microphone's zeros end is
 * speech; sound over a guess is held until the room is heard. reset() drops a guess. minDb (voice/level.js): a frame under it never
 * starts speech, once the floor is learned. floorDb: a floor learned earlier on this microphone, taken as learned.
 * @typedef {{ type: 'speech' } | { type: 'segment', pcm: Float32Array, sampleRate: number, ms: number, cut: 'pause' | 'cap' | 'end', peakDb: number } | { type: 'discard' }} DetectorEvent
 *   cut: what ended it: its pause, maxMs, or end(); peakDb: its loudest frame
 * @typedef {{ frames: Float32Array[], began: number[], dbs: number[], speech: number, quiet: number, peak: number, rest: number }} Run  speech going on: its frames, their loudness since it began (began: of those that began it, #recent), and counts; rest: the loudest frame of the quiet going on, past its first tailMs
 */

export const FRAME_MS = 20;
const STEADY_FRAMES = 50; // one second
const STEADY_DB = 3;
const FLOOR_MIN_DB = -60;
const SILENT_DB = -90;
const DIP_DB = 10;
const DIP_FRAMES = 5;
/**
 * How far under the loudest frame of their turn quiet must stand for no soft last word to hide in it (spent). In 5,847 made-up turns in the sound of a car or a street 10 to 45 dB under the voice (an even one, one that falls 10 dB
 * at the end, first words 10 dB louder too, a knock or a cough 20 dB over it) nothing that could be heard was cut at 30, 19 turns were at 25 and 92 at 20; it saves from about 28 dB of voice over the noise on. With every quiet
 * spent, real Gemini 3.8 Live lost the last word of 12 of the 22 worst (2026-12-23).
 */
const CLEAR_DB = 30;
/** A floor this many frames old (one second) is learned: before, it may have come from speech, and falls freely. */
const LEARN_FRAMES = 50;

/** @param {number[]} xs */
function spread(xs) {
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  return { mean, std: Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length) };
}

/** Whether a run held over a guess was never speech, judged on what there is of it: nowhere 3 of 4 frames over dB louder than its quietest. @param {number[]} dbs @param {number} over */
function level(dbs, over) {
  const quietest = Math.min(...dbs);
  const loud = dbs.map((x) => x - quietest > over);
  return !loud.some((_, i) => i >= 3 && loud.slice(i - 3, i + 1).filter(Boolean).length >= 3);
}

export class Detector {
  /** How loud the sound is over the floor, 0..1, for the glow (spec §16.3). */
  level = 0;
  /** @type {number | null} dB */
  #floor = null;
  #hp;
  #lp;
  #frame;
  #cur;
  #n = 0;
  #energy = 0;
  /**
   * Samples of the frame being filled that are digital silence: in runs of 2 ms or more (a gate's), as a quiet 16-bit microphone
   * rounds single samples to 0 all the time (its noise, near one step, -90 dBFS); 1e-7 is under any converter's step (24-bit: 1.2e-7).
   */
  #zeros = 0;
  #run = 0;
  #zeroRun;
  /** Frames in a row far under the floor. */
  #dips = 0;
  /** Frames with sound since the floor was set from one: a young floor (a first frame that was speech) falls freely. */
  #learned = 0;
  /** The floor is digital silence's guess (FLOOR_MIN_DB): no sound has said where the room is. */
  #guess = false;
  /** Quiet frames (nothing keepDb over the floor) in a row now, and the most in a row since reset(). */
  #still = 0;
  #gap = 0;
  /** Frames over the floor's keep margin outside speech: noise that never became speech, and a word's first frames. */
  #blips = 0;
  /** Frames over the floor that the minimum kept from starting speech, and the loudest; the last minimum in force. */
  keptFrames = 0;
  /** @type {number | null} */
  keptPeakDb = null;
  /** @type {number | null} */
  minNow = null;
  /** Frames in a row the minimum kept out, for the steady rule. @type {number[]} */
  #under = [];
  /** Frames heard. */
  #count = 0;
  /** Frames heard while waiting for speech, for the bit before it. @type {Float32Array[]} */
  #before = [];
  /** The last 4 frames outside speech: how loud, where loud enough to start it, else -Infinity. @type {number[]} */
  #recent = [];
  /** @type {Run | null} */
  #seg = null;

  /**
   * @param {{ sampleRate: number, pauseMs?: number, startDb?: number, keepDb?: number, prerollMs?: number, tailMs?: number,
   *   minSpeechMs?: number, maxMs?: number, minDb?: (floorDb: number) => number | null, floorDb?: number | null }} o
   */
  constructor({ sampleRate, pauseMs = 700, startDb = 10, keepDb = 6, prerollMs = 300, tailMs = 200, minSpeechMs = 250, maxMs = 30_000, minDb, floorDb = null }) {
    this.sampleRate = sampleRate;
    this.minDb = minDb;
    if (floorDb !== null) {
      this.#floor = floorDb;
      this.#learned = LEARN_FRAMES;
    }
    this.startDb = startDb;
    this.keepDb = keepDb;
    const frames = (/** @type {number} */ msOf) => Math.max(1, Math.round(msOf / FRAME_MS));
    this.pauseFrames = frames(pauseMs);
    this.preroll = frames(prerollMs);
    this.tail = frames(tailMs);
    this.minSpeech = frames(minSpeechMs);
    this.maxFrames = frames(maxMs);
    this.#frame = Math.round((sampleRate * FRAME_MS) / 1000);
    this.#zeroRun = Math.round(sampleRate / 500);
    this.#cur = new Float32Array(this.#frame);
    this.#hp = biquad('highpass', 300, sampleRate);
    this.#lp = biquad('lowpass', 3400, sampleRate);
  }

  /** Whether speech is going on now. */
  get speaking() {
    return this.#seg !== null;
  }

  /** How much of the speech going on was loud enough to be speech, in ms: under minSpeechMs, it may yet be a click; 0 over a guess. */
  get speechMs() {
    return this.#guess ? 0 : (this.#seg?.speech ?? 0) * FRAME_MS;
  }

  /** How long the speech going on has been quiet, in ms: 0 while it is loud. */
  get quietMs() {
    return (this.#seg?.quiet ?? 0) * FRAME_MS;
  }

  /**
   * The quiet going on is past what a segment keeps of it (tailMs), and holds nothing of theirs: it stands CLEAR_DB under the turn's loudest frame. In a loud room it doesn't, and the last word may still be going on in it.
   */
  get spent() {
    const s = this.#seg;
    return s !== null && s.quiet > this.tail && s.peak - s.rest >= CLEAR_DB;
  }

  /** The floor now, in dB; null before the first frame. */
  get floorDb() {
    return this.#floor;
  }

  /** The floor put back (to where it was when a turn began, say). */
  set floorDb(db) {
    this.#floor = db;
  }

  /** How long nothing has been keepDb over the floor, in ms (Infinity before a frame). */
  get stillMs() {
    return this.#count ? this.#still * FRAME_MS : Infinity;
  }

  /** Frames heard over the floor's keep margin outside speech, so far. */
  get blips() {
    return this.#blips;
  }

  /** The longest quiet since reset(), in ms: speech that went on through it is one run, begun before. */
  get gapMs() {
    return this.#gap * FRAME_MS;
  }

  /** The loudest frame of the speech going on, in dB; null with none. */
  get peakDb() {
    return this.#seg?.peak ?? null;
  }

  /** Forgets any speech going on and the frames before it; floor: the floor to go on from. @param {{ floor?: number | null }} [o] */
  reset({ floor } = {}) {
    if (floor !== undefined) this.#floor = floor;
    else if (this.#guess) this.#floor = null;
    this.#guess = false;
    this.#seg = null;
    this.#before = [];
    this.#recent = [];
    this.#still = this.#gap = 0;
    this.level = 0;
  }

  /** @param {Float32Array} pcm @returns {DetectorEvent[]} */
  push(pcm) {
    /** @type {DetectorEvent[]} */
    const events = [];
    for (let i = 0; i < pcm.length; i++) {
      const x = pcm[i];
      this.#cur[this.#n++] = x;
      if (Math.abs(x) >= 1e-7) this.#run = 0;
      else if (++this.#run === this.#zeroRun) this.#zeros += this.#zeroRun;
      else if (this.#run > this.#zeroRun) this.#zeros++;
      const y = this.#lp(this.#hp(x));
      this.#energy += y * y;
      if (this.#n === this.#frame) {
        const raw = this.#cur;
        const db = this.#zeros * 4 > this.#frame ? -Infinity : 10 * Math.log10(this.#energy / this.#frame + 1e-12);
        this.#cur = new Float32Array(this.#frame);
        this.#n = 0;
        this.#energy = 0;
        this.#zeros = 0;
        this.#step(raw, db, events);
      }
    }
    return events;
  }

  /**
   * The microphone is closing: speech still going on becomes a segment, if there is enough of it. A run still held over a guess (the first second after a
   * new microphone's zeros) may be the room alone (a car, a fan): it is judged as its second would be, but by keepDb and with the frames it began with, as a
   * word cut by the close has had little time to rise and fall. Measured 2026-12-26 on made-up voices and made-up noise that is at full level from its first
   * frame, with 0, 20 and 200 ms of it before the zeros: of the 48,861 closes where a microphone that knows the room hears one of 54 lines in nine rooms,
   * the 48,735 that gave a line before (48,837 with sound before the zeros) all still do, where a variant tried, startDb without the frames it began with,
   * lost 447; with nobody speaking, 3,846 of 7,650 closes gave a line before, 1,536 since, all in rooms whose level jumps by 6 dB or more.
   * @returns {DetectorEvent[]}
   */
  end() {
    /** @type {DetectorEvent[]} */
    const events = [];
    const s = this.#seg;
    // began holds -Infinity for a frame that was not loud, one from before the zeros among them: as the quietest, it would leave no run level.
    if (s && this.#guess && level([...s.began.filter(Number.isFinite), ...s.dbs], this.keepDb)) {
      this.#seg = null;
      events.push({ type: 'discard' });
    } else if (s) this.#finish(events, 'end');
    this.level = 0;
    return events;
  }

  /** @param {Float32Array} raw @param {number} db @param {DetectorEvent[]} events */
  #step(raw, db, events) {
    this.#count++;
    if (!this.#seg) this.minNow = !this.#guess && this.#floor !== null && this.#learned >= LEARN_FRAMES ? this.minDb?.(this.#floor) ?? null : null;
    const under = !this.#seg && this.minNow !== null && db < this.minNow;
    this.#still = under || db < SILENT_DB || (this.#floor !== null && db - this.#floor <= this.keepDb) ? this.#still + 1 : 0;
    this.#gap = Math.max(this.#gap, this.#still);
    if (db < SILENT_DB) {
      this.level = 0;
      if (this.#floor === null || (this.#learned < LEARN_FRAMES && this.#floor > FLOOR_MIN_DB)) {
        this.#floor = FLOOR_MIN_DB;
        this.#learned = 0;
        this.#guess = true;
      }
      const s = this.#seg;
      if (!s) return;
      s.frames.push(raw);
      s.quiet++;
      if (s.quiet >= this.pauseFrames || s.frames.length >= this.maxFrames) this.#finish(events);
      return;
    }
    if (this.#floor === null) {
      this.#floor = db;
      this.#learned = 0;
    }
    this.#learned++;
    let over = db - this.#floor;
    if (this.#guess && (over <= this.keepDb || (!this.#seg && over <= this.startDb))) {
      if (over > 0 && !this.#seg) this.#floor = db;
      this.#guess = false;
      over = db - this.#floor;
    }
    this.level = Math.max(0, Math.min(1, over / 30));
    const s = this.#seg;
    if (!s) {
      if (under && over > this.startDb) {
        this.keptFrames++;
        this.keptPeakDb = Math.max(this.keptPeakDb ?? db, db);
      }
      const kept = under && over > this.keepDb;
      if (over > this.keepDb && !under) this.#blips++;
      this.#recent.push(!under && over > this.startDb && db > FLOOR_MIN_DB ? db : -Infinity);
      if (this.#recent.length > 4) this.#recent.shift();
      this.#before.push(raw);
      if (this.#before.length > this.preroll + 4) this.#before.shift();
      if (this.#recent.filter(Number.isFinite).length >= 3) {
        this.#seg = { frames: this.#before, began: this.#recent, dbs: [], speech: 3, quiet: 0, peak: db, rest: -Infinity };
        this.#before = [];
        this.#recent = [];
        events.push({ type: 'speech' });
      } else if (kept) {
        // Lyrics don't raise the floor, or the user's own voice would soon not clear it; a room gone loud for good, steady, does.
        this.#under.push(db);
        if (this.#under.length >= STEADY_FRAMES) {
          const last = spread(this.#under);
          this.#under = [];
          if (last.std < STEADY_DB) this.#floor = last.mean - 1;
        }
      } else {
        this.#under = [];
        this.#floor += (db - this.#floor) * this.#rate(db, 0.005);
      }
      return;
    }
    s.frames.push(raw);
    s.dbs.push(db);
    s.peak = Math.max(s.peak, db);
    if (s.dbs.length >= STEADY_FRAMES) {
      const last = spread(s.dbs.slice(-STEADY_FRAMES));
      if (this.#guess) {
        this.#floor = Math.min(...s.dbs);
        this.#learned = LEARN_FRAMES;
        this.#guess = false;
        const floor = /** @type {number} */ (this.#floor);
        s.speech = s.dbs.filter((x) => x - floor > this.keepDb).length;
        // Her faint echo in duplex, say.
        if (level(s.dbs, this.startDb)) {
          this.#seg = null;
          events.push({ type: 'discard' });
          return;
        }
      }
      if (last.std < STEADY_DB) {
        // Steady sound: the new floor. With no rise and fall in the whole segment, it was never speech.
        this.#floor = last.mean - 1;
        if (spread(s.dbs).std < STEADY_DB + 1) {
          this.#seg = null;
          events.push({ type: 'discard' });
          return;
        }
      }
    }
    if (db - this.#floor > this.keepDb) {
      s.speech++;
      s.quiet = 0;
      s.rest = -Infinity;
    } else if (++s.quiet > this.tail) s.rest = Math.max(s.rest, db);
    this.#floor += (db - this.#floor) * this.#rate(db, 0.002);
    if (s.quiet >= this.pauseFrames || s.frames.length >= this.maxFrames) this.#finish(events);
  }

  /**
   * How fast the floor follows a frame: up slowly, down fast; but once it is learned, a dip of DIP_DB under it only once it has lasted
   * DIP_FRAMES (a gate, not the room). @param {number} db @param {number} up
   */
  #rate(db, up) {
    const floor = /** @type {number} */ (this.#floor);
    this.#dips = db < floor - DIP_DB ? this.#dips + 1 : 0;
    return db >= floor ? up : this.#dips === 0 || this.#dips >= DIP_FRAMES || this.#learned < LEARN_FRAMES ? 0.2 : 0;
  }

  /** @param {DetectorEvent[]} events @param {'pause' | 'cap' | 'end'} [cut] */
  #finish(events, cut) {
    const s = /** @type {Run} */ (this.#seg);
    this.#seg = null;
    if (s.speech < this.minSpeech) {
      events.push({ type: 'discard' });
      return;
    }
    const keep = s.frames.length - s.quiet + Math.min(s.quiet, this.tail);
    const pcm = new Float32Array(keep * this.#frame);
    for (let i = 0; i < keep; i++) pcm.set(s.frames[i], i * this.#frame);
    events.push({ type: 'segment', pcm, sampleRate: this.sampleRate, ms: Math.round((pcm.length / this.sampleRate) * 1000), cut: cut ?? (s.quiet >= this.pauseFrames ? 'pause' : 'cap'), peakDb: s.peak });
  }
}

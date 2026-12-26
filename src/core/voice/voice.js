import { readAppSettings, updateAppSettings } from '../settings.js';
import { voiceMode, routeOf, offNote } from './mode.js';
import { SYS, SYS_DEVICE, ensureDeviceScope, newId } from '../scopes.js';
import { ProviderError } from '../llm/contract.js';
import { COOLDOWN_MS, NETWORK_RETRIES, chatCandidates, nextStep, restOf, linkFailed, deviceOnline } from '../llm/fallback.js';
import { speechKind, modelOf, modelNames, abilityOf, STAND_INS } from '../llm/config.js';
import { Speaker, speechOutEntries, speechOutIds, Arrivals, playStream } from './speaker.js';
import { estimateSeconds } from './stream-start.js';
import { voicePlatform } from './platform.js';
import { voiceSettings } from './settings.js';
import { record } from './recorder.js';
import { HeardMemory, listenKind, resolveSpeech, textVersion, audioFor } from './resolve.js';
import { pickFormat, pickOut, CODEC_ORDER } from './formats.js';
import { listen } from './listening.js';
import { micProblem } from './mic.js';
import { browserVoiceFor } from './where.js';
import { languageSettings, modelLanguages, speakerLine, speechLocale, dictationLocale } from '../languages.js';
import { record as logEvent } from '../agent/log.js';
import { readBlob } from '../reach.js';
import { encodeWav, joinPcm } from './pcm.js';
import { sha256Hex } from '../hash.js';
import { AHEAD_DIR, aheadKey } from './ahead.js';
import { t } from '../l10n.js';
import { sleep } from '../signals.js';

/**
 * Voice (spec §10): annai's speaking and hearing, for the screens and for Shiori. Speech goes through the speech-out list;
 * hearing through the microphone and the end-of-sentence detector. The device side is the voice-browser plugin's.
 * @typedef {import('./speaker.js').Spoken} Spoken
 * @typedef {import('./recorder.js').Segment} Segment
 * @typedef {(level: number, who: 'her' | 'you') => void} LevelListener
 */

/** A sample of sound the level check kept out lasts this long, and one starts at most this often. */
const SAMPLE_S = 3;
const SAMPLE_EVERY_MS = 60_000;

/** A heard segment; a live session's speech comes as its samples. @param {import('./resolve.js').Heard | { id: string, pcm: Int16Array, rate: number }} h */
const segmentOf = (h) => ('pcm' in h ? { id: h.id, audio: { data: encodeWav(h.pcm, h.rate), mediaType: 'audio/wav', seconds: h.pcm.length / h.rate } } : h);

/** How long a failed voice rests: none when the link failed it offline, else what the provider asked for, else the usual cooldown (spec §9.6): a voice after it, the phone's own at last, says it meanwhile. @param {unknown} e */
export function restFor(e) {
  if (e instanceof ProviderError && linkFailed(e.kind) && !deviceOnline()) return 0;
  return e instanceof ProviderError && e.retryAfter !== undefined ? e.retryAfter : COOLDOWN_MS;
}

/** A model's tunables as its calls get them: its type's, its ability's, its own. @param {any} cfg @param {Map<string, { tunables?: Record<string, any> }>} types @param {string} id */
export function tunablesOf(cfg, types, id) {
  const a = abilityOf(cfg, id);
  const rec = cfg.models?.[id];
  return { ...types.get(a?.type ?? '')?.tunables, ...a?.tunables, ...(rec ? modelOf(rec).tunables : {}) };
}

/** The formats a model takes (spec §10.6); WAV, as before, where none says. @param {any} cfg @param {Map<string, any>} types @param {string} id @returns {string[]} */
export function audioIn(cfg, types, id) {
  const a = tunablesOf(cfg, types, id).audioIn;
  return Array.isArray(a) ? a.map(String) : ['wav'];
}

/** What the model that heard a segment as audio is asked, to write it down (spec §10.3). */
export const WRITE_DOWN = /* en */ 'Write down exactly what is said in this audio, in the language it is spoken. Reply with the words only, nothing else. If nothing clear is said, reply with nothing.';

export class Voice {
  /** The conversation speech requests are traced in. */
  scope = SYS;
  /** The level check's sample being taken, and when the next may start. @type {{ pieces: Int16Array[], samples: number, taps: any[] } | null} */
  #sample = null;
  #sampleAfter = 0;
  /** Heard segments, until the turn that used them succeeds (spec §10.3). */
  memory = new HeardMemory();
  /** The wait before a failed upload's same bytes go again (how long: fallback.js nextStep's), callRole's own: a Stop ends it at once. Tests replace it. @type {(ms: number, signal?: AbortSignal) => Promise<void>} */
  sleep = sleep; // the imported one
  /** Models that refused a format they said they take: WAV until annai restarts. @type {Set<string>} */
  wavOnly = new Set();
  /** Voices that refused the format they offered: what to say the phone plays to them, until annai restarts. @type {Map<string, string[]>} */
  voicePlays = new Map();
  /** The voices that answered a 400 naming instructions: asked without their style from then on (until annai restarts). @type {Set<string>} */
  unstyled = new Set();
  /** The transcription models that answered a 400 naming language: asked without the user's languages from then on (until annai restarts). @type {Set<string>} */
  unhinted = new Set();
  /** The voice mode now (spec §10.5); refresh() works it out again. @type {import('./mode.js').VoiceMode} */
  mode = { setting: 'off', on: false, why: 'off' };
  /**
   * Keep my music playing (Settings → Voice, spec §10.1) is on, where the platform can let other apps' music play on (mixes): her sound is the mixing
   * kind (session), and no microphone of hers opens by itself (the agent's #openEarNow). Read with the mode (refresh), so it is as fresh as the mode; a change sets the type at once.
   */
  keepMusic = false;
  /** A tap on the avatar holds voice on (hold). */
  #tapped = false;
  /** Voice was turned off so that it stops at once, by the user or an audio device gone: a live Koe's sentence doesn't end whole. Until voice is on again. */
  stopNow = false;
  /** Why voice is turning itself off: the note said once it is off. @type {'drive' | 'device' | null} */
  #offWhy = null;
  /** The input that went, by name, for the note ('' when it had none). */
  #offName = '';
  /** @type {Set<(note: string) => void>} */
  #notes = new Set();
  /** @type {Set<(m: import('./mode.js').VoiceMode, first: boolean) => void>} */
  #changes = new Set();
  /** The mode has been read once: the first reading, as annai starts, is no change of mode. */
  #read = false;
  #watching = false;
  /** The last route decision traced. */
  #routed = '';
  /** @type {Set<LevelListener>} */
  #levels = new Set();
  /** Sound may play: a tap unlocked it (spec §10.1). */
  #unlocked = false;
  /** @type {Promise<unknown>} */
  #unlocking = Promise.resolve();
  /** @type {Promise<boolean> | null} the unlock still starting, which no other starts over (unlock) */
  #trying = null;
  /** Sound stopped coming out after a tap had unlocked it: the next tap makes the sound anew. */
  #stuck = false;
  /** @type {Set<(stuck: boolean) => void>} */
  #sound = new Set();

  /**
   * @param {{ llm: any, ws: import('../workspace.js').Workspace, registry: import('../registry.js').Registry, store?: import('../types.js').Store,
   *   now?: () => number, locale?: string, where?: 'ios' | 'android' | 'desktop' }} c  store: for kept voice clips; where: which phone, for the steps of a microphone problem
   */
  constructor({ llm, ws, registry, store, now = Date.now, locale, where = 'desktop' }) {
    this.llm = llm;
    this.store = store ?? null;
    this.where = where;
    this.ws = ws;
    this.registry = registry;
    this.now = now;
    this.locale = locale;
    this.speaker = new Speaker({
      locale,
      entries: () => this.outEntries(),
      synthesize: (entry, text, signal) => this.#clip(entry.id, text, signal),
      platform: () => this.platform,
      session: (type) => this.session(type),
      now: () => this.now(),
      onBlocked: () => this.soundStopped(),
      bench: (id, error) => {
        const ms = restFor(error);
        if (ms) this.llm.bench.bench(id, ms, this.now());
      },
      browserOptions: async (text, { before }) => {
        const app = await readAppSettings(this.ws);
        const s = voiceSettings(app);
        // The sentence's own language among those listed, else her reply's so far (a fixed answer language wins): a voice chosen by hand still speaks as it does.
        const lang = speechLocale(languageSettings(app, this.locale), text, { before });
        const system = this.browserVoice(s.browserVoice, lang);
        return { voice: system?.id, rate: s.rate, lang, system };
      },
      onLevel: (x) => this.#level(x, 'her'),
      onVoice: (entry, system) => {
        if (entry.kind !== 'browser' || system?.local) return;
        // The browser sends her words to the voice's service itself: the trace says so (spec §11.7), without the words.
        const named = system ? /* en */ `The browser voice ${system.name} spoke` : /* en */ "The browser voice spoke, with the browser's choice of voice";
        this.#trace(this.scope, { kind: 'voice', voice: system?.name ?? null, local: false, message: /* en */ `${named}: the browser sends her words to that voice's service; annai can't see that request.` });
      },
    });
  }

  /**
   * The browser voice she speaks with (spec §10.1, §11.7): the one chosen; else one on this phone
   * for the language; else the browser's default. @param {string} [chosen] @param {string} [lang] the language (the browser's by default)
   * @returns {import('./platform.js').SystemVoice | null}
   */
  browserVoice(chosen = '', lang = this.locale) {
    try {
      return browserVoiceFor(this.platform?.synth.voices() ?? [], { chosen, lang });
    } catch {
      return null;
    }
  }

  /** What the user speaks (Settings → Languages), the browser's language until they choose. */
  async languages() {
    return languageSettings(await readAppSettings(this.ws), this.locale);
  }

  /**
   * How Shiori sounds: the style of the first Gemini voice in her voices' list, in plain words; '' once the user has cleared it, for a voice
   * that takes none, or with no Gemini voice. Koe live is told it, so it sounds as she does in Classic.
   */
  async speakingStyle() {
    const cfg = await this.llm.config();
    const id = (cfg.roles['speech-out']?.models ?? []).find((/** @type {string} */ i) => abilityOf(cfg, i)?.type === 'gemini-speech');
    if (!id) return '';
    const t = tunablesOf(cfg, this.llm.types(), id);
    return t.styled === false ? '' : String(t.style ?? '').replace(/\s+/g, ' ').trim().slice(0, 200).replace(/[\s.,;:!?]+$/, '');
  }

  /** The language phone dictation listens in: the first the user speaks (it takes one), whatever Shiori answers in. */
  async dictationLocale() {
    return dictationLocale(await this.languages());
  }

  /** A trace line about speech the browser handles itself (spec §11.7): never audio or words. @param {string} scope @param {Record<string, any>} data */
  #trace(scope, data) {
    if (this.store) logEvent(this.store, scope, { type: 'speech.browser', actor: 'system', data }).catch(() => {});
  }

  get platform() {
    return voicePlatform(this.registry);
  }

  /**
   * Sets the audio session type (spec §10.1), every caller's one door: playback is the mixing kind, `ambient`, with Keep my music playing on, so other
   * apps' music plays on under her, not lowered (`transient` maps to the same in WebKit, but the Audio Session draft lets it duck other audio).
   * @param {import('./platform.js').SessionType} type
   */
  session(type) {
    this.platform?.session(type === 'playback' && this.keepMusic ? 'ambient' : type);
  }

  /** What this phone plays (spec §10.6); every browser plays MP3 and WAV. @returns {string[]} */
  plays() {
    return this.platform?.player.plays?.() ?? ['mp3', 'wav'];
  }

  /** @returns {Promise<string[]>} */
  async makes() {
    return [...(await this.platform?.encoder?.makes().catch(() => []) ?? []), 'wav'];
  }

  /** A heard segment as it is kept (spec §10.2): the smallest format the phone makes and plays. @param {import('./resolve.js').Heard} h */
  async clipOf(h) {
    const kept = this.memory.get(h.id) ?? { ...h, transcripts: new Map(), encoded: new Map(h.encoded) };
    return audioFor(kept, CODEC_ORDER.flat().filter((f) => this.plays().includes(f)), this.platform?.encoder);
  }

  /**
   * What a heard entry keeps with "keep voice clips" (spec §10.2): a blob it names (§4.9), as clipOf makes it; nothing without
   * the setting. A live session's speech (K5) comes as its samples. @param {import('./resolve.js').Heard | { id: string, pcm: Int16Array, rate: number }} h
   * @returns {Promise<{ data: Record<string, any>, blobs: { hash: string, bytes: Uint8Array, type: string }[] }>}
   */
  async keep(h) {
    const seg = segmentOf(h);
    const kept = seg.audio && (await this.settings()).keepClips ? await this.clipOf(/** @type {any} */ (seg)).catch(() => null) : null;
    if (!kept) return { data: {}, blobs: [] };
    const hash = await sha256Hex(kept.data);
    return { data: { clip: hash, clipFormat: kept.format, clipBytes: kept.data.length }, blobs: [{ hash, bytes: kept.data, type: kept.mediaType }] };
  }

  /** A plugin has asked to hear what the microphone heard ('heard-clips': Detailed trace). */
  get tapped() {
    return this.registry.entries('heard-clips').length > 0;
  }

  /**
   * Gives those plugins a clip of sound heard, made as a kept clip is (clipOf), under the id its heard entry has or will have. Dictation has no sound.
   * @param {import('./resolve.js').Heard | { id: string, pcm: Int16Array, rate: number }} h @param {'turn' | 'kept'} [kind] kept: a sample of sound the level check kept out
   */
  async tell(h, kind = 'turn') {
    const seg = segmentOf(h);
    const clip = seg.audio ? await this.clipOf(/** @type {any} */ (seg)).catch(() => null) : null;
    if (!clip) return;
    for (const { pluginId, item } of this.registry.entries('heard-clips')) {
      try {
        this.registry.settled(pluginId, /* en */ 'heard-clips', item.clip({ id: seg.id, kind, format: clip.format, mediaType: clip.mediaType, data: clip.data, ms: Math.round((seg.audio?.seconds ?? 0) * 1000) }));
      } catch (e) {
        this.registry.threw(pluginId, /* en */ 'heard-clips', e);
      }
    }
  }

  /** The plugins that listen now, as the items they registered: a sample belongs to the ones that were listening when it began. */
  #listeners() {
    return this.registry.entries('heard-clips').map((e) => e.item);
  }

  /** The level check just kept sound out: at most once a minute, the next SAMPLE_S of sound outside a turn go as a sample, while a plugin listens. */
  keptOut() {
    if (!this.tapped) this.#sample = null;
    if (this.#sample || !this.tapped || this.now() < this.#sampleAfter) return;
    this.#sample = { pieces: [], samples: 0, taps: this.#listeners() };
    this.#sampleAfter = this.now() + SAMPLE_EVERY_MS;
  }

  /** A new microphone input opens: sound taken for a sample on the last one is not the start of this one's. */
  endSample() {
    this.#sample = null;
  }

  /** Sound outside a turn, for the sample being taken. @param {Int16Array} pcm @param {number} rate */
  outside(pcm, rate) {
    const s = this.#sample;
    if (!s) return;
    // Everyone it was taken for must still be listening: turned off, and on again later, is another plugin's sample.
    if (!this.tapped || !s.taps.every((x) => this.#listeners().includes(x))) {
      this.#sample = null;
      return;
    }
    s.pieces.push(pcm);
    s.samples += pcm.length;
    if (s.samples < SAMPLE_S * rate) return;
    this.#sample = null;
    void this.tell({ id: newId('kept'), pcm: joinPcm(s.pieces), rate }, 'kept');
  }

  /** A MediaRecorder type to record alongside, when some receiver would take its format over the encoder's (decision 24). */
  async #recordWith() {
    const enc = this.platform?.encoder;
    const records = enc?.records?.() ?? [];
    if (!records.length) return undefined;
    const cfg = await this.llm.config();
    const types = this.llm.types();
    const list = cfg.roles['speech-in']?.models ?? [];
    const takers = [...(list.includes('send-audio') ? cfg.roles.main?.models ?? [] : []), ...list.filter((/** @type {string} */ id) => speechKind(cfg, types, id) === 'in')];
    const makes = await this.makes();
    return records.find((r) => takers.some((/** @type {string} */ id) => {
      const accepts = audioIn(cfg, types, id);
      return pickFormat(accepts, [...makes, r.format]) === r.format && pickFormat(accepts, makes) !== r.format;
    }));
  }

  /**
   * Unlocks sound (an iPhone rule, spec §10.1): call it inside a tap. Once it worked it does
   * nothing, so a tap never plays the silent clip over her voice. @returns {Promise<boolean>} whether sound may play
   */
  unlock() {
    if (this.#unlocked) return Promise.resolve(true);
    // One at a time: a tap is pointerup, touchend and click, and a tap on Shiori unlocks too; loading the silent clip
    // again over itself wedges WebKit on Linux. Taps wait on one still starting, however long.
    if (this.#trying) return this.#trying;
    // The silent clip that unlocks would pause other apps' music while the type is still `auto` (WebKit takes an audible media element for playback): mixing from the first tap. refresh() already set it, but a type set before any tap is not verified on iOS, so it is set here too.
    if (this.keepMusic && !this.platform?.mic.inUse?.()) this.session('playback');
    /** @type {Promise<boolean> | boolean | undefined} */
    let tried;
    try {
      tried = this.platform?.player.unlock(this.#stuck ? { fresh: true } : undefined);
    } catch {
      tried = undefined;
    }
    if (!tried) return Promise.resolve(false);
    // A platform's unlock may give a plain boolean rather than a promise of one.
    const trying = (this.#unlocking = Promise.resolve(tried).then((ok) => {
      if (ok) {
        this.#unlocked = true;
        if (this.#stuck) this.#tellSound((this.#stuck = false));
      }
      return Boolean(ok);
    }, () => false));
    this.#trying = trying;
    trying.then(() => { if (this.#trying === trying) this.#trying = null; });
    return trying;
  }

  /**
   * Settles once the unlock in progress has started its silent clip or failed, and the player module's load in flight has settled (the
   * platform's loading(), whether a tap, a stream or the microphone started it), at most after limitMs. A page that goes away while the clip
   * starts deadlocks WebKit on Linux, so a tap that leaves the page waits for it. Chromium can lose a restart's skip-waiting to the worklet
   * module's fetch in flight: only settled()'s callers (the restart, Check now, Erase, a plain reload, a prepared piece, a microphone opening
   * while sound is stuck) wait for it, and the unlock and what reads it settle on the clip.
   * @param {number} [limitMs]
   */
  settled(limitMs = 1000) {
    /** @type {any} */
    let t;
    return Promise.race([Promise.all([this.#unlocking, this.platform?.player.loading?.()]), new Promise((r) => { t = setTimeout(r, limitMs); })]).then(() => clearTimeout(t));
  }

  /** Whether a tap has unlocked sound (spec §10.1). */
  get unlocked() {
    return this.#unlocked;
  }

  /**
   * The page may not play sound now, or its sound stopped coming out (a stream that stalled or never ran: an iPhone's audio suspended, or
   * stuck while it reads as running, WebKit 217606): whole clips and no microphone until a tap, which makes the sound anew if it had worked.
   */
  soundStopped() {
    if (this.#unlocked && !this.#stuck) this.#tellSound((this.#stuck = true));
    this.#unlocked = false;
  }

  /** The microphone found the sound stuck: unlocked or not, the next tap makes it anew, and listeners hear it (the tap card). */
  #micStuck() {
    this.#unlocked = false;
    if (!this.#stuck) this.#tellSound((this.#stuck = true));
  }

  /** Whether sound that worked has stopped coming out, until a tap brings it back. */
  get stuck() {
    return this.#stuck;
  }

  /** Hears sound getting stuck (true), and a tap bringing it back (false). @param {(stuck: boolean) => void} fn @returns {() => void} */
  onSound(fn) {
    this.#sound.add(fn);
    return () => this.#sound.delete(fn);
  }

  /** @param {boolean} stuck */
  #tellSound(stuck) {
    for (const fn of this.#sound) fn(stuck);
  }

  /** A live session's sound, for the glow (K5). @param {number} x @param {'her' | 'you'} who */
  level(x, who) {
    this.#level(x, who);
  }

  /** The glow follows the sound (spec §16.3): her voice, or yours. @param {LevelListener} fn @returns {() => void} */
  onLevel(fn) {
    this.#levels.add(fn);
    return () => this.#levels.delete(fn);
  }

  /** @param {number} x @param {'her' | 'you'} who */
  #level(x, who) {
    for (const fn of this.#levels) {
      try {
        fn(x, who);
      } catch (e) {
        console.warn(/* en */ 'a level listener failed', e);
      }
    }
  }

  /** The speech-out entries that can speak now. */
  async outEntries() {
    const cfg = await this.llm.config();
    return speechOutEntries(cfg, { types: this.llm.types(), until: (id) => this.llm.bench.until(id), now: this.now(), browser: Boolean(this.platform?.synth.available()) });
  }

  /** The speech-in list's transcription models, in order. @returns {Promise<string[]>} */
  async transcribers() {
    const cfg = await this.llm.config();
    return (cfg.roles['speech-in']?.models ?? []).filter((/** @type {string} */ id) => speechKind(cfg, this.llm.types(), id) === 'in');
  }

  /**
   * Says a text, start to end, through the speech-out list (Settings → Voice). With trip, her voice kept for it in that trip (plan ahead, part 5) plays
   * first, from the phone, with no request; with none, or one that won't play, the list as always. @param {string} text
   * @param {{ test?: boolean, trip?: string }} [o] test: the voice's Test (Speaker.begin), which looks up no clip; trip: a prepared piece's (Agent.remind, Say it)
   * @returns {Promise<Spoken>}
   */
  say(text, { test = false, trip } = {}) {
    const u = this.speaker.begin({ test, ...(trip && !test ? { ahead: this.#ahead(text, trip) } : {}) });
    u.end(text);
    return u.done;
  }

  /**
   * Speech out's first voice as the config has it, rests ignored (plan ahead, part 5): the voice a clip is made in and looked up for, with all that
   * changes how it sounds. Null when that first entry is the phone's own, none, or a provider's voice that can't speak now (its ability off, or its
   * type not running: its plugin held, failed or switched off): never the voice after it, whose clips would replace its own; then no clip is made
   * or deleted (voice/ahead.js) or played (#ahead), and the kept ones wait for it. baseUrl:
   * the address its calls go to (its ability's, else its provider's); sound: its tunables as its calls get them, less how it travels (stream) and
   * the voices it offers (voices); extra: its ability's and its own Extra request fields as the config gives them (a request merges them over its
   * body). aheadKey sorts their keys. @returns {Promise<import('./ahead.js').FirstVoice | null>}
   */
  async firstVoice() {
    const cfg = await this.llm.config();
    const types = this.llm.types();
    const [id] = speechOutIds(cfg);
    if (!id || speechKind(cfg, types, id) !== 'out') return null;
    const { stream: _s, voices: _v, ...sound } = tunablesOf(cfg, types, id);
    const model = modelOf(cfg.models[id]);
    const a = abilityOf(cfg, id);
    return { id, name: model.name, providerId: model.providerId, baseUrl: a?.baseUrl ?? '', sound, extra: [a?.extraBody ?? {}, model.extraBody ?? {}] };
  }

  /**
   * The kept clip of a text in a trip, in Speech out's first voice: what Utterance plays before its sentences. Null for none, a first voice that is
   * no provider's that can speak now (firstVoice), or any failure (a file whose content is missing from storage). @param {string} text @param {string} trip
   * @returns {Promise<import('./speaker.js').Kept | null>}
   */
  async #ahead(text, trip) {
    try {
      // The tap on Say it may be the one unlocking sound, by a silent clip on the same element: taken over before it has started, sound stays locked though
      // the piece is heard, so the next spot's is silent (and WebKit on Linux can deadlock). 3 s: 95% of 208 starts on a very busy host took 2.9 s or less.
      // Just after annai starts, the voices' types are still loading (llm.ready): until then no voice is first.
      await Promise.all([this.settled(3000), this.llm.ready]);
      const first = await this.firstVoice();
      const got = first ? await this.ws.read(trip, AHEAD_DIR + (await aheadKey(first, text))) : undefined;
      return got && first ? { clip: { data: got.bytes, mediaType: got.entry.type }, voice: { id: first.id, name: first.name, kind: 'api' }, text } : null;
    } catch {
      return null;
    }
  }

  /**
   * A piece's clip made ahead (plan ahead, part 5), whole, in that voice: as #clip makes one, but never a stream, and given the voice's wait plus a
   * second per second of its estimated speech (estimateSeconds): a whole clip has the wait until its headers and again to its last byte
   * (speech.js), and a piece is 20 to 40 s of speech where the wait was set for a sentence; the repo's probe (speech-openai/index.js) made a
   * whole MP3 at about half a second per second of speech, so this is twice that, and the real check (2026-12-07, a free voice; its report is
   * kept outside the repo) ended all 28 makings under half of that limit. Traced where every speech-out request is (scope, the system's
   * log), never in the trip: each device makes its own clips, so making them is no change to the trip. It benches no voice.
   * @param {string} text @param {{ voice: import('./ahead.js').FirstVoice, signal: AbortSignal }} o @returns {Promise<import('./platform.js').Clip>}
   */
  async makeAhead(text, { voice, signal }) {
    const clip = /** @type {import('./platform.js').Clip} */ (await this.#clip(voice.id, text, signal, Math.ceil(estimateSeconds(text) * 1000)));
    if (!clip.data?.byteLength) throw new ProviderError('server', /* en */ 'The voice sent back no audio.'); // never kept: a file that won't play would stay
    return clip;
  }

  /** One voice's clip of a text, or its stream, played: that voice's Test. @param {string} modelId @param {string} text */
  async sample(modelId, text) {
    const platform = this.platform;
    if (!platform) throw new Error(t`This browser can't play sound here.`);
    this.session('playback');
    const got = await this.#clip(modelId, text);
    const o = { signal: new AbortController().signal, onLevel: (/** @type {number} */ x) => this.#level(x, 'her') };
    return 'chunks' in got ? playStream(platform.player, new Arrivals(got, this.now), { ...o, estimatedS: estimateSeconds(text), now: this.now }) : platform.player.play(got, o);
  }

  /**
   * One voice's clip, in the smallest format it offers that the phone plays (spec §10.6). One that refuses it (Speaches refuses opus and aac) is asked
   * for MP3, then WAV, until annai restarts; one that refuses its style is asked without it, as long. A voice streams only once a tap has unlocked
   * sound (G3): before then the stream player might never sound (an iPhone), where a whole clip's refusal says so. A clip made ahead (extraMs) is
   * whole, with that much more than the voice's wait (makeAhead).
   * @param {string} id @param {string} text @param {AbortSignal} [signal] @param {number} [extraMs]
   * @returns {Promise<import('./platform.js').Clip | import('../llm/contract.js').SpeechStream>}
   */
  async #clip(id, text, signal, extraMs) {
    const t = tunablesOf(await this.llm.config(), this.llm.types(), id);
    const asked = (/** @type {string[]} */ plays) => (t.format === 'auto' ? pickOut([].concat(t.audioOut ?? []), plays) : t.format);
    const stream = extraMs === undefined && Boolean(this.#unlocked && this.platform?.player.stream);
    for (let plays = this.voicePlays.get(id) ?? this.plays(); ;) {
      try {
        const r = await this.llm.synthesize({ modelId: id, text, signal, scope: this.scope, plays, ...(stream ? { stream } : {}), ...(this.unstyled.has(id) ? { unstyled: true } : {}), ...(extraMs === undefined ? {} : { extraMs }) });
        return r.stream ?? r.clip;
      } catch (e) {
        // A server that has no instructions field says so in a 400: asked again without the style, once.
        if (e instanceof ProviderError && e.kind === 'bad-request' && /instructions/i.test(e.message) && (t.style || t.instructions) && !this.unstyled.has(id)) {
          this.unstyled.add(id);
          continue;
        }
        const order = ['mp3', 'wav'];
        const next = order.slice(order.indexOf(asked(plays) ?? '') + 1).find((f) => asked([f]) === f);
        if (!(e instanceof ProviderError && e.kind === 'bad-request') || t.format !== 'auto' || !next) throw e;
        this.voicePlays.set(id, (plays = [next]));
      }
    }
  }

  /**
   * Listens until one segment is heard, or for seconds; null when nothing was (Settings → Voice,
   * and a transcription model's Test). The mic is open only meanwhile (spec §10.2).
   * @param {{ seconds?: number, onSpeech?: () => void, signal?: AbortSignal }} [o] @returns {Promise<Segment | null>}
   */
  async listenOnce({ seconds = 15, onSpeech, signal } = {}) {
    const platform = this.platform;
    if (!platform) throw new Error(t`This browser can't use the microphone here.`);
    const { pauseMs } = voiceSettings(await readAppSettings(this.ws));
    const recording = await this.#recordWith();
    if (signal?.aborted) return null; // while it read how to record
    return new Promise((resolve, reject) => {
      /** @type {{ close(): void } | null} */
      let session = null;
      let done = false;
      /** @param {Segment | null} seg @param {unknown} [err] */
      const finish = (seg, err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        session?.close();
        this.session('playback'); // afterwards: full-quality Bluetooth audio again (spec §10.1)
        if (err) reject(err);
        else resolve(seg);
      };
      const timer = setTimeout(() => finish(null), seconds * 1000);
      signal?.addEventListener('abort', () => finish(null), { once: true });
      this.session('play-and-record');
      record({ mic: platform.mic, pauseMs, now: this.now, recording, onSpeech, onLevel: (x) => this.#level(x, 'you'), onSegment: (s) => finish(s), onError: (e) => finish(null, e) })
        .then((s) => {
          session = s;
          if (done) s.close();
        }, (e) => finish(null, e));
    });
  }

  /** What a transcription model hears in a segment, sent in its smallest format. @param {Segment} segment @param {string} modelId */
  async transcribe(segment, modelId) {
    return this.#hear(modelId, { ...segment, source: 'mic', transcripts: new Map(), encoded: new Map(segment.encoded) }, this.scope);
  }

  /**
   * One transcription, in the smallest format both sides handle (spec §10.6). A failed upload goes
   * again with the same bytes, when and after how long chat's one rule says (fallback.js nextStep), and a Stop comes before any of it: it ends the
   * retries and rests no model (restOf). Any refusal of another format is answered with WAV once (whisper.cpp
   * says only "Invalid request"): WAV from then on if that works.
   * @param {string} id @param {import('./resolve.js').Kept} kept @param {string} scope @param {string} [wake] @param {AbortSignal} [signal]
   * @param {boolean} [shared] a half's turn's, timed as its other sends are (speechCall)
   * @param {(e: import('../llm/contract.js').StreamEvent) => void} [onEvent] her turn's call's: told as the recording goes up (speechCall) @param {boolean} [plain]
   * @param {boolean} [linkRetries] false: what the link failed isn't sent again (a quick decision's recording, a write-down nobody waits for)
   * @returns {Promise<string>}
   */
  async #hear(id, kept, scope, wake, signal, shared = false, onEvent = undefined, plain = this.wavOnly.has(id), linkRetries = true) {
    const cfg = await this.llm.config();
    const accepts = plain ? ['wav'] : audioIn(cfg, this.llm.types(), id);
    const audio = await audioFor(kept, accepts, this.platform?.encoder);
    const name = modelOf(cfg.models[id]).name;
    if (!audio) throw new ProviderError('bad-request', /* en */ `${name} takes no audio format this phone makes (${accepts.join(', ')}).`, { said: { code: 'formats', name, formats: accepts } });
    const stopped = (/** @type {unknown} */ cause = undefined) => new ProviderError('cancelled', /* en */ 'Stopped.', { cause, said: { code: 'kind' } });
    for (let retry = 0; ; retry++) {
      if (signal?.aborted) throw stopped();
      try {
        const hints = modelLanguages(await this.languages());
        const languages = this.unhinted.has(id) ? { ...hints, spoken: [] } : hints;
        const text = String((await this.llm.transcribe({ modelId: id, audio: { ...audio, seconds: kept.audio?.seconds }, scope, wake, signal, languages, shared, ...(onEvent ? { onEvent } : {}) })).text ?? '');
        if (plain) this.wavOnly.add(id);
        return text;
      } catch (e) {
        // A Stop first, whatever failed (the last try's error body, read as the traveller stopped, too): the failure it cut short is not the model's to be rested for.
        if (signal?.aborted) throw stopped(e);
        const kind = e instanceof ProviderError ? e.kind : '';
        // A 400 naming the language field: asked again without the user's languages, and not hinted again (as a refused style is dropped).
        if (kind === 'bad-request' && /language/i.test(/** @type {Error} */ (e).message) && !this.unhinted.has(id) && modelLanguages(await this.languages()).spoken.length) {
          this.unhinted.add(id);
          return this.#hear(id, kept, scope, wake, signal, shared, onEvent, plain, linkRetries);
        }
        if (kind === 'bad-request' && audio.format !== 'wav' && audioIn(cfg, this.llm.types(), id).includes('wav')) return this.#hear(id, kept, scope, wake, signal, shared, onEvent, true, linkRetries);
        // Whether to send again, and after how long, is chat's rule, no list of ours (nextStep): never for a rate limit; for no connection or a
        // dropped reply only while online, as chat's are; for a 5xx or an overloaded server. What it leaves is the call's cut list's, or rested by restOf.
        // The link's tries are the recording's: once one ask has used them up, no later one (another transcription model's, the other half's, her next
        // turn's) waits for them again, so a dead spot costs a line once. Asks made at the same moment (the two halves) each keep their own, side by side.
        const link = e instanceof ProviderError && linkFailed(e.kind, e.said);
        const wait = e instanceof ProviderError && !(link && (!linkRetries || kept.linkSpent)) ? nextStep(e, retry).wait : undefined;
        if (wait === undefined) {
          if (link && retry >= NETWORK_RETRIES.length) kept.linkSpent = true;
          throw e;
        }
        await this.sleep(wait, signal);
      }
    }
  }

  /** Settings → Voice. */
  async settings() {
    return voiceSettings(await readAppSettings(this.ws));
  }

  /** Whether voice is on now. */
  get on() {
    return this.mode.on;
  }

  /**
   * Works out the voice mode (spec §10.5): the setting, a tap's hold, and whether the user is driving. Listeners hear a change,
   * and whether it is the first reading (as annai starts, nothing changed: the log doesn't record it).
   * @returns {Promise<boolean>} whether voice is on
   */
  async refresh() {
    const s = await this.settings();
    const keep = s.keepMusic && Boolean(this.platform?.mixes?.()); // shown only where it applies, so a copy restored elsewhere does nothing there
    if (keep !== this.keepMusic) {
      this.keepMusic = keep;
      // Sound that sets no type of its own (Live's reminders and typed lines) plays under whatever type is set, so the flip sets it now, not at the next sentence; never under a microphone.
      if (!this.platform?.mic.inUse?.()) this.session('playback');
    }
    const driving = this.#driving();
    if (driving) this.#offWhy = null; // the drive went on after all
    const next = voiceMode({ setting: s.mode, driving, tapped: this.#tapped });
    this.#watch();
    const first = !this.#read;
    this.#read = true;
    if (next.on !== this.mode.on || next.why !== this.mode.why || next.setting !== this.mode.setting) this.#setMode(next, first);
    return next.on;
  }

  /** @param {import('./mode.js').VoiceMode} next @param {boolean} first */
  #setMode(next, first) {
    this.mode = next;
    if (next.on) this.stopNow = false;
    for (const fn of this.#changes) {
      try {
        fn(next, first);
      } catch (e) {
        console.warn(/* en */ 'a voice listener failed', e);
      }
    }
    if (next.on || !this.#offWhy) return;
    const note = offNote(this.#offWhy, this.#offName);
    this.#offWhy = null;
    for (const fn of this.#notes) fn(note);
  }

  /** A tap on the avatar with voice off, or a reminder as a drive ends: voice is on now, until release(). */
  hold() {
    this.#tapped = true;
    this.#setMode(voiceMode({ setting: this.mode.setting, tapped: true }), false);
  }

  /** That exchange ended: voice is what it would be without it. */
  release() {
    this.#tapped = false;
    return this.refresh();
  }

  /** Live mode's activity sensor (spec §11.2), if it is there. */
  #sensor() {
    return this.registry.list('activity')[0] ?? null;
  }

  /** Whether the sensor says the user is driving: moving fast, or it ended only a moment ago (a light, a queue), and not turned off for this drive. @returns {boolean} */
  #driving() {
    try {
      return this.#sensor()?.held?.() === true;
    } catch {
      return false;
    }
  }

  /**
   * What audio is in use, from the devices' names (spec §10.4): while the microphone is open, the one input it takes (its track's
   * label, else its deviceId's); else those present. Each new decision goes in this device's own Trace, with the names.
   * @param {string[]} [gone] the names of devices that just disappeared
   */
  async route(gone = []) {
    try {
      const devices = (await this.platform?.devices?.()) ?? [];
      const used = this.platform?.mic.inUse?.() ?? null;
      const using = used && (used.label || devices.find((d) => d.deviceId && d.deviceId === used.deviceId)?.label || '');
      // An input no longer among the devices (AirPods taken out, its track still named for them) is unknown.
      const lost = used?.deviceId && devices.some((d) => d.deviceId) && !devices.some((d) => d.deviceId === used.deviceId);
      const route = lost ? 'unknown' : routeOf(used ? [{ kind: 'audioinput', label: /** @type {string} */ (using) }] : devices);
      const data = { route, using, devices: devices.map((d) => d.label), ...(gone.length ? { gone } : {}) };
      const key = JSON.stringify(data);
      if (key !== this.#routed) {
        this.#routed = key;
        // The sound's context goes on the line, outside the key: its clock moves on every time.
        this.#device('voice.route', { ...data, ctx: this.#ctx() });
      }
      return route;
    } catch {
      return 'unknown';
    }
  }

  /**
   * The sound's context for the Trace: state and clock (s), null with none. A clock standing still at "running" dates a dead context.
   * @returns {{ state: string, time: number | null } | null}
   */
  #ctx() {
    const o = this.platform?.player.output?.();
    return o?.state ? { state: o.state, time: o.time ?? null } : null;
  }

  /** A line in this device's own Trace (never backed up). @param {string} type @param {Record<string, any>} data */
  #device(type, data) {
    const store = this.store;
    if (store) ensureDeviceScope(store).then(() => logEvent(store, SYS_DEVICE, { type, actor: 'system', data })).catch(() => {});
  }

  /** The page is back in view: its sound's context, if any, goes in the Trace, to date one that died while hidden. */
  shown() {
    const ctx = this.#ctx();
    if (ctx) this.#device('voice.shown', { ctx });
  }

  /**
   * The input the microphone is open on, when it is no longer among the devices. Nothing else counts: a Receiver that comes and goes with
   * the microphone, a watch, an id with no name. A list with no id or name says nothing about what is connected (the microphone no longer allowed).
   * @param {{ kind: string, label: string, deviceId?: string }[]} devices @returns {{ label: string, deviceId: string } | null}
   */
  #lostInput(devices) {
    const used = this.platform?.mic.inUse?.();
    if (!used || !(used.label || used.deviceId)) return null;
    const inputs = devices.filter((d) => d.kind === 'audioinput' && (d.deviceId || d.label));
    if (!inputs.length || inputs.some((d) => (used.deviceId && d.deviceId === used.deviceId) || (used.label && d.label === used.label))) return null;
    return used;
  }

  /** The audio devices changed: the input the microphone is open on disappearing turns voice off, and goes in the Trace. */
  async #devicesChanged() {
    const devices = (await this.platform?.devices?.().catch(() => [])) ?? [];
    const lost = this.#lostInput(devices);
    await this.route(lost ? [lost.label || lost.deviceId] : []);
    if (lost) await this.#deviceGone(lost.label);
    else await this.refresh();
  }

  /** The microphone's input disappeared: voice goes off at once, mid-word, and stays off for the rest of a drive. Nothing to do with voice off. @param {string} name */
  async #deviceGone(name) {
    if (!this.mode.on) return;
    this.speaker.stop();
    this.stopNow = true;
    this.#tapped = false;
    this.#offWhy = 'device';
    this.#offName = name;
    this.#hush(true);
    const { setting } = this.mode;
    // Written first: a listener works the mode out again from the setting.
    if (setting === 'on') await updateAppSettings(this.ws, { voice: { mode: 'off' } }).catch(() => {});
    this.#setMode(voiceMode({ setting: 'off' }), false);
    await this.refresh();
  }

  /** Whether voice stays off for this drive, though the user is driving: turned off during it. @param {boolean} on */
  #hush(on) {
    try {
      this.#sensor()?.hush?.(on);
    } catch {
      // a sensor that can't: the next change of activity works it out
    }
  }

  /** A drive ended (spec §10.5): voice goes off, even if the user turned it on themselves. Only at that moment: turning it on afterwards stays on. */
  async #driveEnded() {
    if (this.mode.on) this.#offWhy = 'drive';
    if ((await this.settings()).mode === 'on') await updateAppSettings(this.ws, { voice: { mode: 'off' } });
    await this.refresh();
  }

  /**
   * An explicit choice of On or Off (spec §10.5). Off during a drive stays off until the drive ends. Anything but 'on' is Off.
   * @param {string} setting
   */
  async choose(setting) {
    this.unlock(); // a choice is a tap (spec §10.1)
    const on = setting === 'on';
    this.#tapped = false;
    this.#offWhy = null;
    this.stopNow = !on;
    this.#hush(!on);
    await updateAppSettings(this.ws, { voice: { mode: on ? 'on' : 'off' } });
    await this.refresh();
  }

  /** Hears when the voice mode changes; first: it was the first reading. @param {(m: import('./mode.js').VoiceMode, first: boolean) => void} fn @returns {() => void} */
  onChange(fn) {
    this.#changes.add(fn);
    return () => this.#changes.delete(fn);
  }

  /** Hears the note when voice turned itself off, saying why, in the screens' language. @param {(note: string) => void} fn @returns {() => void} */
  onNote(fn) {
    this.#notes.add(fn);
    return () => this.#notes.delete(fn);
  }

  /** Devices coming and going, the activity changing and a drive ending work out the mode again. */
  #watch() {
    if (this.#watching) return;
    const platform = this.platform;
    if (!platform) return;
    this.#watching = true;
    platform.onDeviceChange?.(() => { this.#devicesChanged().catch(() => {}); });
    // Each microphone open, opened or not, in the Trace; one that found the sound stuck marks it here, for every caller (live, classic, the test).
    platform.mic.onOpen?.((m) => {
      this.#device('voice.mic', { firstFrameMs: m.firstFrameMs, renewed: m.renewed, ctx: this.#ctx() });
      if (m.stuck) this.#micStuck();
    });
    this.route().catch(() => {}); // what is there now, for the Trace
    const again = () => { this.refresh().catch(() => {}); };
    // The activity sensor comes with live mode (spec §11.2), maybe after voice started: followed once it is there.
    /** @type {any} */
    let followed = null;
    const follow = (/** @type {boolean} */ late) => {
      const sensor = this.#sensor();
      if (!sensor || sensor === followed) return;
      followed = sensor;
      sensor.onChange?.(again);
      sensor.onDriveEnd?.(() => { this.#driveEnded().catch(() => {}); });
      if (late) again(); // one that came later may already say something
    };
    follow(false); // called from refresh(), which reads the activity itself
    this.registry.onChange(() => follow(true));
  }

  /** An iPhone with no connection, where dictation, which knows many languages by itself, is all that can write a line down at once. */
  #phoneAlone() {
    return this.where === 'ios' && !deviceOnline();
  }

  /**
   * How to listen now (spec §10.3), against the first model of the role that hears (Koe's, or main) that isn't resting; with dictation, records: whether
   * something else could hear a recording, should it fail. @param {string} [role]
   * @returns {Promise<{ kind: 'record' | 'dictation', records?: boolean } | { kind: null, why: string, words: string }>}
   */
  async howToListen(role = 'main') {
    const cfg = await this.llm.config();
    const types = this.llm.types();
    const now = this.now();
    const free = (/** @type {string} */ id) => this.llm.bench.until(id) <= now;
    const mainId = chatCandidates(cfg, role).find((/** @type {string} */ id) => cfg.models[id] && free(id));
    const listed = cfg.roles['speech-in']?.models ?? [];
    // There it is asked first wherever it is listed, so the words are in the chat at once; with one language listed, as it hears one: the first.
    const first = this.#phoneAlone() && listed.includes('dictation') && (await this.languages()).spoken.length === 1;
    const kind = (/** @type {boolean} */ dictation) => listenKind({
      list: first ? ['dictation', ...listed] : listed,
      model: mainId ? modelOf(cfg.models[mainId]) : null,
      asr: (id) => speechKind(cfg, types, id) === 'in' && free(id),
      dictation,
      names: modelNames(cfg),
    });
    const others = kind(false);
    // Dictation that failed rests as a model does (open's onSwitch), but where nothing else hears it is asked all the same. The rest an offline
    // iPhone's takes as it opens ('alone') holds only while it is still offline.
    const rests = !free('dictation') && (this.#phoneAlone() || this.llm.bench.why('dictation') !== 'alone');
    if (!this.platform?.dictation.available() || (others.kind && rests)) return others;
    const how = kind(true);
    return how.kind === 'dictation' ? { kind: how.kind, records: Boolean(others.kind) } : how;
  }

  /**
   * Opens a listening session (spec §10.2): what it hears is kept in memory and handed on; the
   * audio session is play-and-record while it listens (§10.1).
   * The trace notes phone dictation, and each failure of it (spec §11.7).
   * @param {{ kind: 'record' | 'dictation', records?: boolean, onSegment: (h: import('./resolve.js').Heard) => void, onSpeech?: () => void, onQuiet?: () => void, onError: (e: Error) => void, scope?: string }} o
   *   records: howToListen's; scope: the conversation it listens for, for the trace
   */
  async open({ kind, records, onSegment, onSpeech, onQuiet, onError, scope = this.scope }) {
    const platform = this.platform;
    if (!platform) throw new Error(t`This browser can't use the microphone here.`);
    // A microphone runs on the sound that is stuck. The tap that brings it back may still be starting.
    if (this.#stuck) await this.settled(3000);
    if (this.#stuck) throw Object.assign(new Error(t`Sound got stuck, so annai can't hear you. Tap the screen to bring it back.`), { stuck: true });
    const { pauseMs } = await this.settings();
    const recording = kind === 'record' ? await this.#recordWith() : undefined;
    platform.encoder?.makes().catch(() => {}); // tried while she listens, not when the first segment goes
    // There it rests until it gives words: an iPhone's can hear nothing and say so to nobody (WebKit 321436), and the next line is then recorded where something hears it.
    if (kind === 'dictation' && this.#phoneAlone()) this.llm.bench.bench('dictation', COOLDOWN_MS, this.now(), 'alone');
    this.session('play-and-record');
    try {
      const session = await listen({
        // Web Speech takes one language: the first the user speaks (Settings → Languages), else the browser's own.
        platform, kind, records, pauseMs, lang: await this.dictationLocale(), now: this.now, onSpeech, onQuiet, onError, recording,
        onLevel: (x) => this.#level(x, 'you'),
        onSegment: (h) => {
          this.memory.keep(h, scope);
          if (h.source === 'dictation') this.llm.bench.clear('dictation');
          if (this.tapped) void this.tell(h);
          onSegment(h);
        },
        onSwitch: (e) => {
          const code = String(/** @type {any} */ (e).code);
          // Whatever the code: what is said before it fails is lost, so the next tap records where something else hears.
          this.llm.bench.bench('dictation', COOLDOWN_MS, this.now());
          this.#trace(scope, { kind: 'dictation', failed: code, message: /* en */ `Phone dictation failed (${code}).` });
        },
      });
      this.route().catch(() => {}); // the browser names its devices once the microphone was allowed
      if (session.kind === 'dictation') {
        this.#trace(scope, { kind: 'dictation', message: /* en */ "Phone dictation listened: the browser hears it, on the phone or through its maker's service; annai can't see which." });
      }
      return session;
    } catch (e) {
      this.session('playback'); // the microphone didn't open: full-quality Bluetooth audio again (spec §10.1); a stuck one was marked as it failed (#micStuck)
      throw e;
    }
  }

  /**
   * The speech hook for llm.call (spec §10.3): heard speech resolved for each model attempt.
   * Transcriptions are traced in scope, for the wake, and stop with the call's signal. The function's options: plain: the model
   * refused the audio format it was sent: WAV until annai restarts; signal: the call's; standIn: callRole's last pass, where a segment nothing can hear
   * for the model goes as not transcribed (resolveSpeech); linkRetries: false where the call makes no tries for the link (callRole's); unwaited: callRole's too; onEvent: the call's (callRole's), told as a recording goes up for it (speechCall: her turn's dock says Sending…).
   * @param {string} scope @param {string} [wake] @param {string[]} [list] the speech-in list, when not the role's
   * @param {boolean} [shared] a half's turn that shares the link with the other half's: its transcriptions are timed on twice their bytes (§4.8)
   * @returns {(model: { id?: string, name: string, input: string[] }, request: import('../llm/contract.js').Request, o?: { plain?: boolean, signal?: AbortSignal, standIn?: boolean, linkRetries?: boolean, unwaited?: boolean, onEvent?: (e: import('../llm/contract.js').StreamEvent) => void }) => Promise<import('../llm/contract.js').Request>}
   */
  resolver(scope, wake, list, shared = false) {
    /** Transcription models the link failed in this call, their tries done: not asked again in it, as chat asks no such model again (fallback.js linkFailed). @type {Set<string>} */
    const cut = new Set();
    /** The asks that failed in this call, a transcription model's for one segment: not made again in it, whether in a later pass of the list or in the last pass (resolve.js), so a recording a model refused (it rests nothing) goes up once a call. @type {Set<string>} */
    const failed = new Set();
    return async (model, request, { plain, signal, standIn, linkRetries, unwaited, onEvent } = {}) => {
      if (plain && model.id) this.wavOnly.add(model.id);
      const c = await this.#resolve(scope, wake, { signal, shared, cut, failed, onEvent, linkRetries, unwaited });
      return resolveSpeech(request, model, { ...c, ...(list ? { list } : {}), plain: Boolean(model.id && this.wavOnly.has(model.id)), ...(standIn ? { standIn: true } : {}) });
    };
  }

  /**
   * @param {string} scope @param {string} [wake]
   * @param {{ signal?: AbortSignal, shared?: boolean, cut?: Set<string>, failed?: Set<string>, onEvent?: (e: import('../llm/contract.js').StreamEvent) => void, linkRetries?: boolean, unwaited?: boolean }} [o]
   *   cut: the models cut in this call (resolver's); failed: the asks that failed in it (resolver's); onEvent: the call's (resolver's); linkRetries: #hear's;
   *   unwaited: nobody waits for the words, so a model the link failed rests for nobody
   * @returns {Promise<import('./resolve.js').Resolve>}
   */
  async #resolve(scope, wake, { signal, shared = false, cut = new Set(), failed = new Set(), onEvent, linkRetries = true, unwaited = false } = {}) {
    const cfg = await this.llm.config();
    const types = this.llm.types();
    return {
      list: cfg.roles['speech-in']?.models ?? [],
      memory: this.memory,
      failed,
      asr: (id) => speechKind(cfg, types, id) === 'in' && this.llm.bench.until(id) <= this.now() && !cut.has(id),
      transcribe: async (id, kept) => {
        const text = await this.#hear(id, kept, scope, wake, signal, shared, onEvent, undefined, linkRetries);
        if (!unwaited) for (const x of cut) this.llm.bench.bench(x, COOLDOWN_MS, this.now()); // another heard it in their place: the cut ones rest (§10.3)
        return text;
      },
      // A kept clip is read for the conversation it was heard in: another trip's, named by its hash, isn't there (reach.js).
      clip: async (hash) => {
        const b = this.store ? await readBlob(this.store, scope, hash, { quiet: true }) : undefined;
        return b ? { data: new Uint8Array(b.data), mediaType: b.type } : null;
      },
      // The link as likely as the model (linkFailed: chat's rule): it is not asked again in this call (cut), and rests only once another model
      // heard the recording for somebody who waits (transcribe); else the next call's resolver asks it again. Any other failure that is a ProviderError rests as a chat
      // model's does (restOf); one that is not rests COOLDOWN_MS.
      onFail: (id, e) => {
        if (e instanceof ProviderError && linkFailed(e.kind, e.said)) return void cut.add(id);
        const ms = e instanceof ProviderError ? restOf(e) : COOLDOWN_MS;
        if (ms) this.llm.bench.bench(id, ms, this.now());
      },
      accepts: (id) => audioIn(cfg, types, id),
      encoder: this.platform?.encoder,
    };
  }

  /**
   * A segment's words, for the log (spec §10.3): a transcript made already, dictation's, or the
   * first entry that can write it down; for "Send audio to the model", the model that heard it
   * (hearer), of its role, is asked. null when nothing could, or the segment isn't in memory.
   * @param {string} id @param {{ scope: string, wake?: string, hearer?: string, role?: string, linkRetries?: boolean }} o linkRetries: somebody waits for
   *   these words (annai's card, the last chance to write them): what the link failed is tried again, as in any call a person waits on
   * @returns {Promise<{ text: string, by: string } | null>} by: who wrote it down, by name
   */
  async writeDown(id, { scope, wake, hearer, role = 'main', linkRetries = false }) {
    const kept = this.memory.get(id);
    if (!kept) return null;
    let who = hearer ?? '';
    const r = await textVersion(kept, {
      // Where nobody waits for the words, what the link failed isn't sent again for them: the line is written down at a later turn.
      ...(await this.#resolve(scope, wake, { linkRetries, unwaited: !linkRetries })),
      ...(hearer ? {
        hearer: async (/** @type {import('./resolve.js').Kept} */ k) => {
          // The sound goes as each model it reaches takes it, and only as sound.
          const out = await this.llm.call({
            role, prefer: hearer, level: 'off', scope, record: { tag: 'transcribe', ...(wake ? { wake } : {}) }, speech: this.resolver(scope, wake, ['send-audio']), linkRetries,
            request: { system: [WRITE_DOWN, speakerLine(await this.languages())].filter(Boolean).join(' '), messages: [{ role: 'user', parts: [{ type: 'speech', id: k.id }] }], maxOutput: 400 },
          });
          who = out.modelId ?? hearer;
          return String(out.reply.text ?? '').trim();
        },
      } : {}),
    });
    if (!r) return null;
    const by = r.by === 'send-audio' ? who : r.by;
    const cfg = await this.llm.config();
    return { text: r.text, by: STAND_INS[by]?.name ?? (cfg.models[by] ? modelOf(cfg.models[by]).name : by) };
  }

  /** What went wrong with the microphone, with this phone's steps (spec §17 rule 3). @param {unknown} e */
  problem(e) {
    return micProblem(e, this.where);
  }
}

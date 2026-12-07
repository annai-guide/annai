import { PLAN_FILE, pieceSaid, pieceMoment } from '../plan.js';
import { validZone, instantAt, dayIn } from '../time.js';
import { sha256Hex } from '../hash.js';
import { plainWords } from '../markdown.js';
import { shownWithoutSecrets } from '../agent/net.js';
import { forget } from '../forget.js';
import { ProviderError } from '../llm/contract.js';
import { SYS_SETTINGS, kindOf } from '../scopes.js';
import { onItsOwn } from '../pack/keeper.js';

/**
 * Her voice made ahead (plan ahead, part 5): a spoken clip of each prepared piece of the open trip, from today on, in the first voice of Speech
 * out when that is a provider's, kept as a file in the trip and named by the hash of the words and the voice. The file is the whole record:
 * present means kept. A run of its own makes the missing ones, one at a time, soonest first, while annai is on screen with the trip open on a
 * connection annai's own downloads take (onItsOwn), and deletes the ones no piece names; Voice.say plays a kept clip before any request.
 * @typedef {{ id: string, name: string, providerId: string, sound: Record<string, any> }} FirstVoice  Speech out's first voice (Voice.firstVoice):
 *   annai's model id, its name, its provider's model id, and its tunables as its calls get them, less how it travels and its list of voices
 * @typedef {{ path: string, text: string }} Wanted  a piece's clip: its file, and the words annai says there (what the voice is sent)
 */

/** Where a trip keeps her voice: beside the offline pack, under /offline/, which her files tools, the Files screen and read_trip leave out. */
export const AHEAD_DIR = '/offline/voice/';
/** Bumped with any change to how a clip is made or what it holds: every older clip stops matching and goes at the next run (LESSONS: a cache's format version). */
export const AHEAD_FORMAT = 1;
/** A look comes this long after its event, the earliest standing: as the pack's after a poke (keeper.js POKE_MS), so a burst of writes is one look. */
const LOOK_MS = 2000;

/** A clip's name: the SHA-256 of the format, the voice and its sound, and the words. @param {FirstVoice} first @param {string} text */
export const aheadKey = (first, text) => sha256Hex(JSON.stringify([AHEAD_FORMAT, first.id, first.providerId, first.sound, text]));

/**
 * The clips a trip wants, soonest first: one for each plan item whose piece annai says by itself (pieceSaid, pieceMoment), on its zone's today
 * or later (its start's zone, else the trip's as live mode reads it). The text is what Agent.remind gives the voice: plain words, keys blanked.
 * @param {{ ws: import('../workspace.js').Workspace, store: import('../types.js').Store, scope: string, first: FirstVoice, now: number, tz: string }} o
 *   tz: the device's zone, for a trip that names none
 * @returns {Promise<Wanted[]>}
 */
export async function wantedAhead({ ws, store, scope, first, now, tz }) {
  const info = await ws.readJSON(scope, '/trip.json').catch(() => null);
  const fallbackTz = [info?.timezones?.[0], tz].find(validZone) ?? 'UTC';
  /** @type {(Wanted & { at: number })[]} */
  const out = [];
  for (const f of await ws.list(scope, '/plan/')) {
    if (!PLAN_FILE.test(f.path)) continue;
    const item = await ws.readJSON(scope, f.path).catch(() => null);
    const said = pieceSaid(item, { fallbackTz });
    if (!said || !pieceMoment(item, { fallbackTz })) continue;
    const zone = validZone(item.start?.tz) ? item.start.tz : fallbackTz;
    const at = instantAt(item.start?.at, zone);
    if (/** @type {string} */ (dayIn(at, zone)) < /** @type {string} */ (dayIn(now, zone))) continue;
    const text = await shownWithoutSecrets(store, plainWords(said), { own: true });
    out.push({ at, path: AHEAD_DIR + (await aheadKey(first, text)), text });
  }
  return out.sort((a, b) => a.at - b.at).map(({ path, text }) => ({ path, text }));
}

export class VoiceAhead {
  /** The trip a run makes clips for, while one runs; else null. @type {string | null} */
  running = null;
  /** @type {Promise<void> | null} */
  #job = null;
  /** @type {AbortController | null} */
  #abort = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} the one look to come */
  #timer;
  /** A look came while a run went: one more at its end. */
  #again = false;
  /** Pieces the provider refused alone (a bad request, or a time-out a later piece outlived): not asked again until their words or voice change, or annai restarts. */
  #skipped = new Set();
  /** @type {Set<() => void>} */
  #listeners = new Set();
  /** @type {(() => unknown)[]} */
  #offs;

  /**
   * @param {{ store: import('../types.js').Store, ws: import('../workspace.js').Workspace, agent: { target: string | null, on: (kind: 'open', fn: () => void) => () => unknown },
   *   voice: { firstVoice: () => Promise<FirstVoice | null>, makeAhead: (text: string, o: { voice: FirstVoice, scope: string, signal: AbortSignal }) => Promise<{ data: Uint8Array, mediaType: string }>, llm?: { ready?: Promise<unknown> } },
   *   connection: () => string, visible?: () => boolean, hold?: (job: Promise<unknown>) => Promise<unknown>, tz: () => string, now?: () => number, lookMs?: number }} o
   *   connection: connectionOf's; hold: the keep-awake's `during`, so auto-lock doesn't stop a run; tz: the device's zone
   */
  constructor(o) {
    this.o = o;
    this.#offs = [o.ws.onChange((c) => this.#changed(c)), o.agent.on('open', () => this.#opened())];
  }

  /** Something that may let a run go on changed (the connection, the screen): a look comes. */
  look() {
    if (this.#timer) return; // every look is LOOK_MS away: the one standing comes first
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#look();
    }, this.o.lookMs ?? LOOK_MS);
  }

  /** @param {() => void} fn @returns {() => void} */
  onChange(fn) {
    this.#listeners.add(fn);
    return () => { this.#listeners.delete(fn); };
  }

  /** A trip's wanted pieces and how many are kept, for the Offline pack panel; null when the first voice is the phone's own or none is ahead. @param {string} scope */
  async status(scope) {
    const first = await this.o.voice.firstVoice();
    if (!first) return null;
    const wanted = await this.#wanted(scope, first);
    if (!wanted.length) return null;
    const have = await this.#have(scope);
    return { kept: wanted.filter((w) => have.has(w.path)).length, total: wanted.length };
  }

  /** Stops the run, if one goes; settles once it has ended, its last clip written. */
  async stop() {
    this.#abort?.abort();
    await this.#job;
  }

  dispose() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#abort?.abort();
    for (const off of this.#offs) off();
  }

  #emit() {
    for (const fn of this.#listeners) {
      try {
        fn();
      } catch {
        // a listener that fails changes nothing here
      }
    }
  }

  /** A piece written, patched or removed in the open trip, its zones, or Speech out changed (a record under /llm/). Its own clips are neither. @param {{ scope: string, path: string }} c */
  #changed(c) {
    if (c.scope === SYS_SETTINGS ? c.path.startsWith('/llm/') : c.scope === this.o.agent.target && (PLAN_FILE.test(c.path) || c.path === '/trip.json')) this.look();
  }

  #opened() {
    // Another trip, or none: a run for the one left stops.
    if (this.running && this.running !== this.o.agent.target) this.#abort?.abort();
    this.look();
  }

  #look() {
    if (this.#job) {
      this.#again = true;
      return;
    }
    const scope = this.o.agent.target;
    if (!scope) return;
    const abort = new AbortController();
    this.#abort = abort;
    this.running = scope;
    this.#job = this.#run(scope, abort.signal).catch(() => false).then((failed) => {
      this.#job = null;
      this.#abort = null;
      this.running = null;
      this.#emit();
      // A piece written after the run's last plan read: looked at once more, unless the run ended on a failure (a voice failing costs one request a look, not a loop).
      const again = this.#again;
      this.#again = false;
      if (again && !failed) this.look();
    });
  }

  /** Whether a run may go on now: the trip still open, a trip, annai on screen, a connection annai's own downloads take. @param {string} scope */
  #gate(scope) {
    return scope === this.o.agent.target && kindOf(scope) === 'trip' && (this.o.visible?.() ?? true) && onItsOwn(this.o.connection());
  }

  /** @param {string} scope @param {FirstVoice} first */
  #wanted(scope, first) {
    return wantedAhead({ ws: this.o.ws, store: this.o.store, scope, first, now: (this.o.now ?? Date.now)(), tz: this.o.tz() });
  }

  /** @param {string} scope */
  async #have(scope) {
    return new Set((await this.o.ws.list(scope, AHEAD_DIR)).map((f) => f.path));
  }

  /**
   * One run: makes the missing clips one at a time, the plan read again before each (a piece written meanwhile is found), then deletes what no piece
   * names. The screen is held from its first clip to its end. A piece refused alone is skipped; any other failure ends the run, nothing retried.
   * @param {string} scope @param {AbortSignal} signal @returns {Promise<boolean>} whether it ended on a failure
   */
  async #run(scope, signal) {
    await this.o.voice.llm?.ready; // the voices' types load with the plugins: before then the first voice may read as none
    /** @type {Set<string> | null} what the last plan read wanted, for the end's clean-up (null: never read, nothing is deleted) */
    let want = null;
    let wrote = false;
    let failed = false;
    /** Passed over in this run after a time-out; and the last such piece while no later one has been made since. @type {Set<string>} */
    const passed = new Set();
    /** @type {string | null} */
    let timedOut = null;
    /** Lets the screen go: set once the run has a clip to make. @type {(() => void) | null} */
    let release = null;
    try {
      for (;;) {
        if (signal.aborted || !this.#gate(scope)) break;
        const first = await this.o.voice.firstVoice();
        if (!first) break;
        const wanted = await this.#wanted(scope, first);
        want = new Set(wanted.map((w) => w.path));
        const have = await this.#have(scope);
        const next = wanted.find((w) => !have.has(w.path) && !this.#skipped.has(w.path) && !passed.has(w.path));
        if (!next || signal.aborted || !this.#gate(scope)) break;
        if (!release) {
          let done = () => {};
          const held = new Promise((r) => { done = () => r(undefined); });
          release = done;
          void this.o.hold?.(held); // held as her work is (U281): auto-lock doesn't stop it; let go however the run ends
        }
        try {
          const clip = await this.o.voice.makeAhead(next.text, { voice: first, scope, signal });
          // Written even when the run was stopped as it came: it is whole, and a removed trip waits for this write (stop()).
          await this.o.ws.write(scope, next.path, clip.data, { author: 'system', type: clip.mediaType });
          wrote = true;
          if (timedOut) this.#skipped.add(timedOut); // the link works: that time was the piece's own
          timedOut = null;
          this.#emit();
        } catch (e) {
          const kind = e instanceof ProviderError ? e.kind : '';
          if (kind === 'bad-request' && !signal.aborted) {
            this.#skipped.add(next.path);
            continue;
          }
          // A time-out: passed over for this run; a second in a row is the link's (a dead spot with the connection up), and ends it.
          if (kind === 'timeout' && !signal.aborted && !timedOut) {
            timedOut = next.path;
            passed.add(next.path);
            continue;
          }
          failed = !signal.aborted;
          break;
        }
      }
    } finally {
      try {
        // Deletes the clips no piece wants and the folder's history, in one forget: only when this run wrote one or finds one unwanted.
        const have = want ? await this.#have(scope) : new Set();
        const gone = [...have].filter((p) => !want?.has(p));
        if (want && (wrote || gone.length)) {
          const keep = want;
          await forget(this.o.store, scope, { files: (p) => p.startsWith(AHEAD_DIR) && !keep.has(p), history: (p) => p.startsWith(AHEAD_DIR) });
        }
      } catch {
        // a clean-up refused (a full phone) is the next run's
      } finally {
        release?.();
      }
    }
    return failed;
  }
}

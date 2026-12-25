import { PLAN_FILE } from '../plan.js';
import { dayIn } from '../time.js';
import { sha256Hex } from '../hash.js';
import { plainWords } from '../markdown.js';
import { shownWithoutSecrets } from '../agent/net.js';
import { keepBlob } from '../workspace.js';
import { ProviderError } from '../llm/contract.js';
import { StorageFullError } from '../errors.js';
import { SYS_SETTINGS, kindOf, staysStill } from '../scopes.js';
import { onItsOwn } from '../pack/keeper.js';
import { planOf, windowCloses } from '../live/plan-watches.js';

/**
 * Her voice made ahead (plan ahead, part 5): a spoken clip of each prepared piece of the open trip, from today on and any whose window is still
 * open (a stay's check-in until its check-out), in the first voice of Speech out when that is a provider's, kept as a file in the trip and named
 * by the hash of the words and the voice. The file is the whole record: present means kept. A run of its own makes the missing ones, one at a
 * time, upcoming first, while annai is on screen with the trip open on a connection annai's own downloads take (onItsOwn), and deletes the ones
 * no piece names once no piece is left to make and none passed over in the run is missing, or when a full phone refuses a clip (#run); with no
 * provider's voice first that can speak now (the phone's own first, or one switched off or not running) it makes none and deletes none.
 * Voice.say plays a kept clip before any request. Clips are written and deleted with no log entry (keepClip), and their making requests are
 * traced where every speech-out request is, the system's log (Voice.makeAhead): each device makes its own, so none is part of what the trip
 * holds, and making them never makes the trip read changed since its backup.
 * @typedef {{ id: string, name: string, providerId: string, baseUrl: string, sound: Record<string, any>, extra: Record<string, any>[] }} FirstVoice
 *   Speech out's first voice (Voice.firstVoice): annai's model id, its name, its provider's model id, the address its calls go to, its tunables as
 *   its calls get them, less how it travels and its list of voices, and its ability's and its own Extra request fields as the config gives them:
 *   all that changes how it sounds
 * @typedef {{ path: string, text: string }} Wanted  a piece's clip: its file, and the words annai says there (what the voice is sent)
 */

/** Where a trip keeps her voice: beside the offline pack, under /offline/, which her files tools, the Files screen and read_trip leave out. */
export const AHEAD_DIR = '/offline/voice/';
/** Bumped with any change to how a clip is made or what it holds: every older clip stops matching and goes at the next run (LESSONS: a cache's format version). */
export const AHEAD_FORMAT = 1;
/** A look comes this long after its event, the earliest standing: as the pack's after a poke (keeper.js POKE_MS), so a burst of writes is one look. */
const LOOK_MS = 2000;

/** A value with every object's keys sorted, so the same settings saved in another order name the same clip. @param {any} v @returns {any} */
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

/** A clip's name: the SHA-256 of the format, the voice and all that changes its sound, and the words. @param {FirstVoice} first @param {string} text */
export const aheadKey = (first, text) => sha256Hex(JSON.stringify(sorted([AHEAD_FORMAT, first.id, first.providerId, first.baseUrl, first.sound, first.extra, text])));

/**
 * Keeps a piece's clip as a file of the trip, with no log entry (nor does dropping one write any): each device makes its own clips, so none is
 * part of what the trip holds or of its history, and a clip never makes the trip read changed since its backup. A file at the path is replaced,
 * its content freed when nothing else names it.
 * @param {import('../types.js').Store} store @param {string} scope @param {string} path @param {{ data: Uint8Array, mediaType: string }} clip
 */
export async function keepClip(store, scope, path, { data, mediaType }, now = Date.now()) {
  const hash = await sha256Hex(data); // before the transaction: IndexedDB commits early if other work is awaited inside it
  await store.tx(['blobs', 'files', 'events'], 'readwrite', async (t) => {
    const old = await t.getFile(scope, path);
    await keepBlob(t, hash, mediaType, data);
    await t.putFile({ scope, path, hash, size: data.byteLength, type: mediaType, author: 'system', created: old?.created ?? now, modified: now });
    if (old && old.hash !== hash && !(await t.blobInUse(old.hash))) await t.deleteBlob(old.hash);
  });
}

/** Deletes a trip's clips but those kept, with no log entry, as keepClip writes them, freeing the content nothing else names. @param {import('../types.js').Store} store @param {string} scope @param {Set<string>} keep */
export function dropClips(store, scope, keep) {
  return store.tx(['blobs', 'files', 'events'], 'readwrite', async (t) => {
    for (const f of await t.listFiles(scope, AHEAD_DIR)) {
      if (keep.has(f.path)) continue;
      await t.deleteFile(scope, f.path);
      if (!(await t.blobInUse(f.hash))) await t.deleteBlob(f.hash);
    }
  });
}

/**
 * The clips a trip wants, the ones still to come first, then those whose window closed, each soonest first: one for each piece annai says by
 * itself, as the plan's watches have it (planOf: a watch marked prepared, with its words, its time, its zone and its window, a stay's check-in
 * open until its booking's check-out), leaving out those whose window has closed and whose time is before today in their zone. The text is what
 * Agent.remind gives the voice: plain words, keys blanked. A plan read that fails rejects.
 * @param {{ ws: import('../workspace.js').Workspace, store: import('../types.js').Store, scope: string, first: FirstVoice, now: number, tz: string }} o
 *   tz: the device's zone, for a trip that names none
 * @returns {Promise<Wanted[]>}
 */
export async function wantedAhead({ ws, store, scope, first, now, tz }) {
  /** @type {(Wanted & { at: number, gone: boolean })[]} */
  const out = [];
  for (const { prepared, fallback, when } of (await planOf(ws, scope, tz)).watches) {
    if (!prepared) continue;
    const gone = windowCloses(/** @type {any} */ (when)) < now;
    if (gone && /** @type {string} */ (dayIn(when.at, when.tz)) < /** @type {string} */ (dayIn(now, when.tz))) continue;
    const text = await shownWithoutSecrets(store, plainWords(fallback), { own: true });
    out.push({ at: when.at, gone, path: AHEAD_DIR + (await aheadKey(first, text)), text });
  }
  // A piece whose window has closed is said again only by Say it: on a link that keeps failing, the ones whose window is open are kept first.
  return out.sort((a, b) => Number(a.gone) - Number(b.gone) || a.at - b.at).map(({ path, text }) => ({ path, text }));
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
  /** Pieces the provider refused alone (a bad request, or too long): not asked again until their words or voice change, a record of the roles, a model or a provider changes, or annai restarts. */
  #skipped = new Set();
  /** @type {Set<() => void>} */
  #listeners = new Set();
  /** @type {(() => unknown)[]} */
  #offs;

  /**
   * @param {{ store: import('../types.js').Store, ws: import('../workspace.js').Workspace, agent: { target: string | null, on: (kind: 'open', fn: () => void) => () => unknown },
   *   voice: { firstVoice: () => Promise<FirstVoice | null>, makeAhead: (text: string, o: { voice: FirstVoice, signal: AbortSignal }) => Promise<{ data: Uint8Array, mediaType: string }>, llm?: { ready?: Promise<unknown> } },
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

  /** Someone else's pieces are said, and their clips made and counted, once the trip is used here (live.js). @param {string} scope */
  async #still(scope) {
    const rec = await this.o.store.tx(['scopes'], 'readonly', (t) => t.getScope(scope));
    return Boolean(rec && (await staysStill(this.o.store, rec)));
  }

  /** @param {() => void} fn @returns {() => void} */
  onChange(fn) {
    this.#listeners.add(fn);
    return () => { this.#listeners.delete(fn); };
  }

  /** A trip's wanted pieces and how many are kept, for the Offline pack panel; null when the first voice is no provider's that can speak now, or none is ahead. @param {string} scope */
  async status(scope) {
    const first = await this.o.voice.firstVoice();
    if (!first || (await this.#still(scope))) return null;
    const wanted = await this.#wanted(scope, first);
    if (!wanted.length) return null;
    const have = await this.#have(scope);
    return { kept: wanted.filter((w) => have.has(w.path)).length, total: wanted.length };
  }

  /** Stops the run, if one goes, and the look to come; settles once the run has ended, its last clip written. */
  async stop() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#again = false;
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

  /**
   * A piece written, patched or removed in the open trip, its zones, or the voices changed (a record of the roles, a model or a provider, as
   * halves.js reads them; not the uploads' or the kept turns' lists, written as annai goes): then a refusal may have been the voice's settings'
   * (its address, a field), which a change in Speech out mends (the roles' record orders its voices), so every piece is asked again. Its own
   * clips are neither. @param {{ scope: string, path: string }} c
   */
  #changed(c) {
    if (c.scope === SYS_SETTINGS && /^\/llm\/(roles\.json$|models\/|providers\/)/.test(c.path)) this.#skipped.clear();
    else if (c.scope !== this.o.agent.target || !(PLAN_FILE.test(c.path) || c.path === '/trip.json')) return;
    this.look();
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
    // A run that throws ended on a failure: a plan read, a clip's write (a full phone) or a clean-up refused.
    this.#job = this.#run(scope, abort.signal).catch(() => true).then((failed) => {
      this.#job = null;
      this.#abort = null;
      this.running = null;
      this.#emit();
      // A look that came while it went (a piece written after its last plan read, a run that waited for the voices' plugins or ended as another
      // trip opened): one more, unless the run ended on a failure (a voice failing costs two requests a look, not a loop).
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
   * One run: makes the missing clips one at a time, the plan and the first voice read again before each (a piece written meanwhile is found);
   * with no first voice it makes none and deletes none. The screen is held from its first clip to its end. A piece the provider refuses alone
   * (a bad request, or too long) is skipped; any other failure passes its piece over for this run, and a second in a row ends it, nothing
   * retried. A plan read that fails, a clip's write or a clean-up refused ends it too.
   * @param {string} scope @param {AbortSignal} signal @returns {Promise<boolean>} whether it ended on a failure
   */
  async #run(scope, signal) {
    // The voices' types load with the plugins (llm.ready, settled however their start ends): until then a provider's first voice can't speak, and
    // the run would end with nothing made and no look to come once it can.
    await this.o.voice.llm?.ready;
    /** Passed over in this run (missed). @type {Set<string>} */
    const passed = new Set();
    /** Whether the last making request failed other than by the provider refusing its piece. */
    let missed = false;
    /** Lets the screen go: set once the run has a clip to make. @type {(() => void) | null} */
    let release = null;
    // Clips are deleted in two turns only, each what that turn's reading doesn't name: the one with no piece left to make, unless one passed over
    // in this run is still missing (an old voice's stay until the new one's are kept or refused), and the one whose clip a full phone refuses
    // (for room; the run then ends on it). Neither deletes once the run is stopped or the first voice's key has changed since then.
    const drop = async (/** @type {FirstVoice} */ first, /** @type {Wanted[]} */ wanted, /** @type {Set<string>} */ have) => {
      const want = new Set(wanted.map((w) => w.path));
      if (![...have].some((p) => !want.has(p))) return; // nothing to delete: nothing written
      const now = await this.o.voice.firstVoice();
      if (signal.aborted || !now || (await aheadKey(now, '')) !== (await aheadKey(first, ''))) return;
      await dropClips(this.o.store, scope, want);
    };
    try {
      for (;;) {
        if (signal.aborted || !this.#gate(scope)) return false;
        // No voice to make or look up a clip in (the phone's own first, none, or a provider's that can't speak now: held, failed, switched off):
        // none is made and none deleted; the kept ones play again once their voice is first and can speak.
        const first = await this.o.voice.firstVoice();
        if (!first) return false;
        if (await this.#still(scope)) return false;
        const wanted = await this.#wanted(scope, first);
        const have = await this.#have(scope);
        const next = wanted.find((w) => !have.has(w.path) && !this.#skipped.has(w.path) && !passed.has(w.path));
        if (!next) {
          if (!wanted.some((w) => passed.has(w.path) && !have.has(w.path))) await drop(first, wanted, have);
          return false;
        }
        if (signal.aborted || !this.#gate(scope)) return false;
        if (!release) {
          let done = () => {};
          const held = new Promise((r) => { done = () => r(undefined); });
          release = done;
          void this.o.hold?.(held); // held as her work is (U281): auto-lock doesn't stop it; let go however the run ends
        }
        let clip;
        try {
          clip = await this.o.voice.makeAhead(next.text, { voice: first, signal });
        } catch (e) {
          if (signal.aborted) return false;
          if (e instanceof ProviderError && (e.kind === 'bad-request' || e.kind === 'context')) {
            // The provider refused this piece's words: skipped. It answered, so the link works.
            this.#skipped.add(next.path);
            missed = false;
            continue;
          }
          // Anything else (a time-out, a server error or an empty reply, a limit, a key, the link) may be this piece's alone (the limit is an
          // estimate; a voice may fail on one text), so the piece is passed over for this run and the rest go on; a second in a row is the
          // link's or the voice's, and ends it.
          if (missed) return true;
          missed = true;
          passed.add(next.path);
          continue;
        }
        // Written even when the run was stopped as it came: it is whole, and a removed trip waits for this write (stop()).
        try {
          await keepClip(this.o.store, scope, next.path, clip);
        } catch (e) {
          if (e instanceof StorageFullError) await drop(first, wanted, have);
          throw e;
        }
        missed = false;
        this.#emit();
      }
    } finally {
      release?.();
    }
  }
}

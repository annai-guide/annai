import { PLAN_FILE, pieceSaid, pieceMoment } from '../plan.js';
import { validZone, instantAt, dayIn } from '../time.js';
import { sha256Hex } from '../hash.js';
import { plainWords } from '../markdown.js';
import { shownWithoutSecrets } from '../agent/net.js';
import { keepBlob } from '../workspace.js';
import { ProviderError } from '../llm/contract.js';
import { SYS_SETTINGS, kindOf } from '../scopes.js';
import { onItsOwn } from '../pack/keeper.js';
import { windowCloses } from '../live/plan-watches.js';

/**
 * Her voice made ahead (plan ahead, part 5): a spoken clip of each prepared piece of the open trip, from today on, in the first voice of Speech
 * out when that is a provider's, kept as a file in the trip and named by the hash of the words and the voice. The file is the whole record:
 * present means kept. A run of its own makes the missing ones, one at a time, upcoming first, while annai is on screen with the trip open on a
 * connection annai's own downloads take (onItsOwn), and deletes the ones no piece names (all of them with the phone's own voice first); Voice.say
 * plays a kept clip before any request. Clips are written and deleted with no log entry (keepClip), and their making requests are traced where
 * every voice request is, the system's log (Voice.makeAhead): each device makes its own, so none is part of what the trip holds, and making them
 * never makes the trip read changed since its backup.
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
 * The clips a trip wants, the ones still to come first, then those whose time passed today, each soonest first: one for each plan item whose
 * piece annai says by itself (pieceSaid, pieceMoment), on its zone's today or later (its start's zone, else the trip's as live mode reads it).
 * A piece's time has passed once its window closes (windowCloses, the plan watches' own: an arrival can still be said to a traveller late for
 * it). The text is what Agent.remind gives the voice: plain words, keys blanked.
 * @param {{ ws: import('../workspace.js').Workspace, store: import('../types.js').Store, scope: string, first: FirstVoice, now: number, tz: string }} o
 *   tz: the device's zone, for a trip that names none
 * @returns {Promise<Wanted[]>}
 */
export async function wantedAhead({ ws, store, scope, first, now, tz }) {
  const info = await ws.readJSON(scope, '/trip.json').catch(() => null);
  const fallbackTz = [info?.timezones?.[0], tz].find(validZone) ?? 'UTC';
  /** @type {(Wanted & { at: number, gone: boolean })[]} */
  const out = [];
  for (const f of await ws.list(scope, '/plan/')) {
    if (!PLAN_FILE.test(f.path)) continue;
    const item = await ws.readJSON(scope, f.path).catch(() => null);
    const said = pieceSaid(item, { fallbackTz });
    const moment = said ? pieceMoment(item, { fallbackTz }) : null;
    if (!moment) continue;
    const zone = validZone(item.start?.tz) ? item.start.tz : fallbackTz;
    const at = instantAt(item.start?.at, zone);
    if (/** @type {string} */ (dayIn(at, zone)) < /** @type {string} */ (dayIn(now, zone))) continue;
    const end = instantAt(item.end?.at, validZone(item.end?.tz) ? item.end.tz : zone); // as the plan watches read it
    const text = await shownWithoutSecrets(store, plainWords(said), { own: true });
    out.push({ at, gone: windowCloses({ event: moment, at, end: end > at ? end : null }) < now, path: AHEAD_DIR + (await aheadKey(first, text)), text });
  }
  // A piece whose time has passed is said again only by Say it: on a link that keeps failing, the ones still to come are kept first.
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
   *   voice: { firstVoice: () => Promise<FirstVoice | null>, phoneFirst: () => Promise<boolean>, makeAhead: (text: string, o: { voice: FirstVoice, signal: AbortSignal }) => Promise<{ data: Uint8Array, mediaType: string }>, llm?: { ready?: Promise<unknown> } },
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

  /** A trip's wanted pieces and how many are kept, for the Offline pack panel; null when the first voice is no provider's that can speak now, or none is ahead. @param {string} scope */
  async status(scope) {
    const first = await this.o.voice.firstVoice();
    if (!first) return null;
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
   * (its address, a field), so every piece is asked again. Its own clips are neither. @param {{ scope: string, path: string }} c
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
   * names. The screen is held from its first clip to its end. A piece the provider refuses alone is skipped; a time-out, a server error or an
   * empty reply passes its piece over for this run, and a second in a row ends it; any other failure ends the run, nothing retried.
   * @param {string} scope @param {AbortSignal} signal @returns {Promise<boolean>} whether it ended on a failure
   */
  async #run(scope, signal) {
    // The voices' types load with the plugins (llm.ready, settled however their start ends): until then a provider's first voice can't speak, and
    // the run would end with nothing made and no look to come once it can.
    await this.o.voice.llm?.ready;
    /** @type {Set<string> | null} what the last plan read wanted, for the end's clean-up (null: never read, nothing is deleted) */
    let want = null;
    let failed = false;
    /** Passed over in this run (missed). @type {Set<string>} */
    const passed = new Set();
    /** Whether the last making request was passed over (a time-out, a server error or an empty reply). */
    let missed = false;
    /** Lets the screen go: set once the run has a clip to make. @type {(() => void) | null} */
    let release = null;
    try {
      for (;;) {
        if (signal.aborted || !this.#gate(scope)) break;
        const first = await this.o.voice.firstVoice();
        if (!first) {
          // The phone's own voice first: no clip is wanted, so the end deletes them. A provider's voice first that can't speak now (its plugin held,
          // failed or switched off) makes none and deletes none: its clips play again once it can.
          if (await this.o.voice.phoneFirst()) want = new Set();
          break;
        }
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
          const clip = await this.o.voice.makeAhead(next.text, { voice: first, signal });
          // Written even when the run was stopped as it came: it is whole, and a removed trip waits for this write (stop()).
          await keepClip(this.o.store, scope, next.path, clip);
          missed = false;
          this.#emit();
        } catch (e) {
          if (signal.aborted) break;
          const kind = e instanceof ProviderError ? e.kind : '';
          // The provider refused this piece's words (a bad request, or too long): skipped. The provider answered, so the link works.
          if (kind === 'bad-request' || kind === 'context') {
            this.#skipped.add(next.path);
            missed = false;
            continue;
          }
          // A time-out, a server error or an empty reply (makeAhead's 'server') may be this piece's alone (the limit is an estimate; a voice may
          // fail on one text), so the piece is passed over for this run only and the rest go on; a second in a row is the link's or the voice's
          // (a dead spot with the connection up, a server down), and ends it.
          if ((kind === 'timeout' || kind === 'server') && !missed) {
            missed = true;
            passed.add(next.path);
            continue;
          }
          failed = true;
          break;
        }
      }
    } finally {
      try {
        // Deletes the clips no piece wants: only when there is one, so a run with nothing to do writes nothing.
        const keep = want;
        if (keep && [...(await this.#have(scope))].some((p) => !keep.has(p))) await dropClips(this.o.store, scope, keep);
      } catch {
        // a clean-up refused (a full phone) is the next run's
      } finally {
        release?.();
      }
    }
    return failed;
  }
}

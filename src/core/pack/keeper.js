import { planFor, estimate, likelyGuides } from './plan.js';
import { downloadPack, readManifest, counted, wanted, lacksIds, saysDown, DIR, MANIFEST, STALE_MS } from './download.js';
import { loadPack } from './read.js';
import { tracedFetch } from '../agent/net.js';
import { logEvent } from '../events.js';
import { PLAN_FILE } from '../plan.js';
import { APP } from '../settings.js';
import { SYS_SETTINGS } from '../scopes.js';
import { readingEditions, guideEditions } from '../wiki.js';

/**
 * Keeps each trip's offline pack (spec §11.5): what it holds and would take, downloading it when
 * asked, and, once a trip has one, bringing it up to date by itself on Wi-Fi, or a connection the browser doesn't name (onItsOwn), while annai and that
 * trip are open ("whenever the phone is on Wi-Fi"): when the plan changed, the run was stopped, a source is down (late, quiet, cut, unreachable, no answer,
 * a 429 or a 5xx), a file is missing that no failure that stands names (a language added), the guide editions changed with no failure standing, or the pack
 * is a month old (by its oldest file that counts, so once, and again when that one reaches a month: a file already a month old when the last run ended
 * doesn't count, that run didn't bring it; a run that brought only some parts can be followed sooner). Any other failure (Overpass stopping early, no text)
 * waits for Try again or the next month's run. One rule says when: a change to the plan or
 * the languages that no run has begun since waits only for the plan to be quiet; everything else waits an hour from the end of the last run,
 * whoever began it, and so does a change after a run that was stopped (the traveller's Stop is one: a phone on a friend's hotspot says Wi-Fi). The
 * manifest says that a run was stopped and when it ended, so the hold needs no state of its own and a relaunch keeps it. A run the page's end cut off
 * never ended, a first one too: it goes on at the first look, with no hour to wait. A run over a whole pack is the exception (download.js: a month's refresh,
 * an update after the itinerary changed): cut off, the pack reads as it did, and goes on as that pack would, no sooner than an hour after its last run ended.
 * It names places from the
 * open trip's pack for live mode, in the editions the traveller's languages read.
 * @typedef {import('./download.js').Manifest} Manifest
 * @typedef {import('./download.js').Progress} Progress
 * @typedef {'plan' | 'missing' | 'old' | null} Why
 * @typedef {{ stops: number, manifest: Manifest | null, why: Why, news: boolean, byItself: boolean, estimate: number, running: (Progress & { scope: string }) | null }} PackStatus
 *   why: what an update would bring (null: nothing, or no pack yet); news: whether some of it is what the last run didn't go for; byItself: whether annai brings it by itself (onItsOwn), or waits for the
 *   traveller's Try again; estimate: about how many bytes downloading takes now (spec §11.5: shown before downloading)
 */

/** By itself, annai waits for the plan to be quiet this long before it updates the pack. */
export const QUIET_MS = 60_000;
const POKE_MS = 2000;
/** The rest between runs by itself: the pack plan's choice 1, "at most once an hour" (docs/superpowers/plans/2026-10-16-m5c-offline-pack.md): a chosen figure, not a measured one. */
const AUTO_EVERY_MS = 3_600_000;

/**
 * Whether annai's own downloads (the pack's, her voice's: voice/ahead.js) go by themselves on this connection: on Wi-Fi, or on one the browser
 * doesn't name (Safari names none, so every iPhone: "on Wi-Fi" alone would never start one there); never on mobile data the phone names, or none
 * (plan ahead, part 5, §2.6: one rule for both; Q-CN 1: the user's U298). @param {string} c connectionOf's
 */
export const onItsOwn = (c) => c === 'wifi' || c === 'unknown';

export class PackKeeper {
  /** @type {(Progress & { scope: string }) | null} */
  running = null;
  /** @type {Set<() => void>} */
  #listeners = new Set();
  /** @type {AbortController | null} */
  #abort = null;
  /** @type {Promise<Manifest> | null} */
  #job = null;
  /** The download that runs is one annai began by itself, which keeps to Wi-Fi or an unnamed connection (onItsOwn): poke() stops it on named mobile data or none; a tap on Download makes it the traveller's. */
  #byItself = false;
  /** @type {ReturnType<typeof setTimeout> | undefined} the one next look at the pack, due at #due (Date.now()'s ms) */
  #timer;
  #due = 0;
  /** When the plan last changed: a look waits until it has been quiet. */
  #changedAt = 0;
  /** @type {Map<string, number>} when each trip's last run ended this session, whoever began it and however it ended (one that wrote no manifest too) */
  #ranAt = new Map();
  /** The plan or the languages changed and no run has begun since: that change waits for the quiet, not for the hour. */
  #fresh = false;
  /** @type {{ pack: import('./read.js').Pack, editions: string[] } | null} the open trip's pack, for names */
  #named = null;
  /** @type {string | undefined} the editions the languages read as last seen: a settings write that leaves them as they are changes nothing here */
  #seen;
  /** @type {(() => unknown)[]} */
  #offs;

  /**
   * @param {{ store: import('../types.js').Store, ws: import('../workspace.js').Workspace,
   *   agent: { target: string | null, on: (kind: 'open', fn: () => void) => () => unknown },
   *   version: string, locale: string, connection: () => string, visible?: () => boolean, hold?: <T>(job: Promise<T>) => Promise<T>,
   *   fetch?: import('./download.js').Fetch, quietMs?: number, pokeMs?: number, autoMs?: number, gapMs?: number, now?: () => number }} o
   *   locale: the phone's; connection: 'wifi', 'cellular', 'unknown' or 'offline' (ui/platform.js connectionOf); hold: the keep-awake's `during`; fetch: for tests, instead of the traced one;
   *   autoMs: the hour between updates by itself, for tests
   */
  constructor(o) {
    this.o = o;
    this.#offs = [o.ws.onChange((c) => this.#changed(c)), o.agent.on('open', () => this.#opened())];
    this.#loadNames();
    this.#editions().then((e) => {
      this.#seen ??= e.join(' ');
    }, () => {});
  }

  /** @param {() => void} fn @returns {() => void} */
  onChange(fn) {
    this.#listeners.add(fn);
    return () => {
      this.#listeners.delete(fn);
    };
  }

  #editions() {
    return readingEditions(this.o.ws, this.o.locale);
  }

  /**
   * What a trip's pack has, and what downloading would take now. @param {string} scope @param {{ count?: boolean }} [o] count: for whoever says how many
   *   places and summaries it holds: a run counts them at its end, so of one cut off before it every part is read for them
   * @returns {Promise<PackStatus>}
   */
  async status(scope, { count = false } = {}) {
    const { ws } = this.o;
    const now = (this.o.now ?? Date.now)();
    const plan = await planFor(ws, scope);
    const manifest = await readManifest(ws, scope);
    const have = new Set((await ws.list(scope, DIR)).map((f) => f.path));
    const editions = await this.#editions();
    const want = wanted(plan, editions);
    const kept = new Map((manifest?.files ?? []).map((f) => [f.path, f]));
    const lacks = (/** @type {import('./download.js').Want} */ w) => !have.has(w.path) || lacksIds(kept.get(w.path), w.part, editions);
    const missing = want.filter(lacks);
    // Counted for the estimate: those, and the files a month old now (a fresh second stage the download fetches again for a newer list is not).
    const fetched = want.filter((w) => lacks(w) || !(now - (kept.get(w.path)?.at ?? now) <= STALE_MS));
    // The guide editions now, in the reading order. `lacking`: those the pack did not ask (not in the manifest's voyage: a language added, or a pack from
    // before Wikivoyage's editions or before the guides only an edition has, which readManifest reads as English alone); the estimate counts a guide's
    // size in each, and nothing for a reorder or a take-off, whose English texts can't be known before the names are asked, or for a guide a month old: a
    // guess either way (it may read "about 0 bytes").
    const voyage = guideEditions(editions);
    const lacking = manifest ? voyage.filter((e) => !manifest.voyage.includes(e)) : voyage;
    // Any change of the guide editions since the guides were decided decides them again (one added, moved or taken off): the first edition in the
    // order with a page decides a name English lacks (東北: Tohoku in Japanese Wikivoyage, Northeast China in Chinese). manifest.voyage is the order
    // they were asked in; English is asked first wherever it stands, so it is left out of both.
    const others = (/** @type {string[]} */ list) => list.filter((e) => e !== 'en').join();
    const changed = manifest !== null && others(manifest.voyage) !== others(voyage);
    // Old by its oldest part and the last run's end: an update that brought only what the plan changed leaves the rest as old as it was. A file a month old
    // when that run ended doesn't count: its old copy stayed (it failed again: counting it would start a run at every look, for ever), or it turned a month old
    // during the run and was never tried (a later run brings it, at the latest a month after that run).
    const ended = manifest ? Date.parse(manifest.at) : NaN;
    const oldest = manifest ? Math.min(ended, ...manifest.files.filter((f) => ended - f.at <= STALE_MS).map((f) => f.at)) : NaN;
    const old = manifest !== null && !(now - oldest <= STALE_MS);
    /** @type {Why} */
    const why = !manifest ? null
      : manifest.key && manifest.key !== plan.key ? 'plan' // no key: parts with no pack.json, and nothing says which plan's they are
        : missing.length || changed || manifest.failed.length || manifest.stopped ? 'missing'
          : old ? 'old' : null;
    // The files the failures that stand are about. A failure kept by an earlier annai names none: its missing files bring one run, which writes failures that do.
    const failing = new Set((manifest?.failed ?? []).map((f) => f.path));
    // What the last run didn't go for: the plan changed, the guide editions changed with no failure standing (an edition's names lookup that answered
    // something annai can't use is a failure too), or a file is missing that no failure that stands names (a language added).
    const news = manifest !== null && (why === 'plan' || (changed && !manifest.failed.length) || missing.some((w) => !failing.has(w.path)));
    // Whether annai brings it by itself, whatever look asks (#auto says when): that, or the pack is old ('missing' comes first above), the run was stopped,
    // or a source is down (saysDown). An answer annai can't use (Overpass stopping early, no text) would only fail again: it holds back the editions'
    // change and its own part, for Try again or the next month's run.
    const byItself = manifest !== null && why !== null && (news || old || manifest.stopped || manifest.failed.some(saysDown));
    // What downloading brings now: the files it fetches, and its guides in the editions it lacks (with no guides yet, those it would likely get).
    const needed = manifest?.guides.length ? estimate(fetched, manifest.guides.length, lacking) : estimate(fetched, likelyGuides(plan), voyage);
    const running = this.running?.scope === scope ? this.running : null;
    if (count && manifest && !manifest.at && !running) Object.assign(manifest, await counted(ws, scope, manifest.files));
    return {
      stops: plan.stops.length, manifest, why, news, byItself,
      estimate: why === 'old' ? estimate(fetched, likelyGuides(plan), voyage) : needed, running,
    };
  }

  /**
   * Downloads a trip's pack: what it lacks, and what is a month old. One download at a time: a
   * second call while one runs gets that one, and one for another trip begins as that one, stopped, has ended.
   * @param {string} scope @param {{ auto?: boolean }} [o] auto: annai started it by itself
   * @returns {Promise<Manifest>}
   */
  download(scope, { auto = false } = {}) {
    if (this.#job && this.running?.scope !== scope) return this.stop().then(() => this.download(scope, { auto }));
    if (this.#job) {
      if (!auto) this.#byItself = false;
      return this.#job;
    }
    const { store, ws, version } = this.o;
    const abort = new AbortController();
    this.#abort = abort;
    this.#byItself = auto;
    this.#fresh = false;
    this.running = { scope, done: 0, total: 0, label: '' };
    this.#emit();
    const job = this.#editions().then((editions) => downloadPack({
      ws, scope, version, editions, signal: abort.signal, gapMs: this.o.gapMs, now: this.o.now,
      fetch: this.o.fetch ?? tracedFetch(store, scope, { tool: 'offline-pack' }),
      onProgress: (p) => {
        this.running = { scope, ...p };
        this.#emit();
      },
    })).then(async (m) => {
      const data = { files: m.files.length, bytes: m.bytes, guides: m.guides.length, failed: m.failed.length, stopped: m.stopped, auto };
      await logEvent(store, scope, { type: 'pack.download', actor: 'system', data }).catch(() => {});
      return m;
    }).finally(() => {
      this.#job = null;
      this.#abort = null;
      this.running = null;
      this.#emit();
      this.#ranAt.set(scope, (this.o.now ?? Date.now)());
      // A look that fell on it was lost, and what annai may still bring by itself is looked at again, by the same rule as any look.
      this.poke();
    });
    // Whoever began it: a screen that locks by itself stops the page, and the download with it.
    this.#job = this.o.hold?.(job) ?? job;
    return this.#job;
  }

  /** Stops the download that is running; what came stays. Settles once it has ended, its manifest written. Whoever stops it, the stopped run rests an hour from its end before annai goes on by itself (#auto). */
  async stop() {
    this.#abort?.abort();
    await this.#job?.catch(() => {});
  }

  /**
   * The connection or the screen changed: maybe the open trip's pack can be brought up to date; and a download annai began by itself stops
   * on mobile data the phone names, or none (what came stays, the next look on Wi-Fi, or a connection the browser doesn't name, goes on): nothing else bounds one that runs over mobile data.
   */
  poke() {
    // A look while the stopped run winds down is lost (#auto returns while #job is set): the run's end looks again.
    if (this.#job && this.#byItself && !onItsOwn(this.o.connection())) this.stop().catch(() => {});
    this.#schedule(this.o.pokeMs ?? POKE_MS);
  }

  /** The nearest place the open trip's pack names within 500 m, for live mode. @param {{ lat: number, lng: number }} p */
  name(p) {
    return this.#named?.pack.name(p, this.#named.editions) ?? null;
  }

  dispose() {
    this.stop().then(() => clearTimeout(this.#timer)); // after the run it stops, whose end asks for a look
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

  #opened() {
    // Another trip, or none (this one was removed): its download stops.
    if (this.running && this.running.scope !== this.o.agent.target) this.stop().catch(() => {});
    this.#loadNames();
    this.poke();
  }

  /** @param {{ scope: string, path: string }} c */
  #changed(c) {
    // The languages (app settings) change the names and may need another edition's files: looked at when the editions changed.
    if (c.scope === SYS_SETTINGS && c.path === APP) {
      this.#loadNames();
      this.#editions().then((editions) => {
        const now = editions.join(' ');
        if (now !== this.#seen) this.#planChanged();
        this.#seen = now;
      }, () => {});
      return;
    }
    if (c.scope !== this.o.agent.target) return;
    if (c.path === MANIFEST) this.#loadNames();
    else if (PLAN_FILE.test(c.path) || c.path === '/trip.json') this.#planChanged();
  }

  #planChanged() {
    this.#changedAt = Date.now();
    this.#fresh = true;
    this.#schedule(this.o.quietMs ?? QUIET_MS);
  }

  #loadNames() {
    const trip = this.o.agent.target;
    Promise.all([loadPack(this.o.ws, trip), this.#editions()]).then(([pack, editions]) => {
      if (this.o.agent.target === trip) this.#named = pack && { pack, editions };
    }, () => {});
  }

  /** Proposes a look at the pack in ms; the earliest proposed stands, and #auto sets it later when it is too early. @param {number} ms */
  #schedule(ms) {
    const at = Date.now() + ms;
    if (this.#timer && this.#due <= at) return;
    clearTimeout(this.#timer);
    this.#due = at;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#auto().catch(() => {});
    }, ms);
  }

  async #auto() {
    const scope = this.o.agent.target;
    const now = (this.o.now ?? Date.now)();
    if (!scope || this.#job || !onItsOwn(this.o.connection()) || !(this.o.visible?.() ?? true)) return;
    const s = await this.status(scope);
    if (!s.manifest || !s.why || !s.byItself) return;
    const every = this.o.autoMs ?? AUTO_EVERY_MS;
    // When the last run ended: this session's (one that wrote no manifest too), or what the manifest says (a relaunch); a time that is no time (a run the
    // page's end cut off has none), or after now (another clock), says nothing.
    const at = Date.parse(s.manifest.at);
    const ran = this.#ranAt.get(scope) ?? 0;
    const last = Math.max(ran <= now ? ran : 0, at <= now ? at : 0); // a run's end after now: the clock was put back since
    // A change no run has begun since waits only for the quiet, where it is one for the pack (a note written to the plan isn't). A run that was stopped
    // rests an hour whatever changed (the traveller's Stop is one), and so does every retry.
    const rest = this.#fresh && s.news && !s.manifest.stopped ? 0 : every - (now - last);
    // Too early (the plan is still changing, or the hour isn't out): looked at then.
    // Each part at most its own span (a change dated after now, the clock put back, waits the quiet), so no wait passes setTimeout's limit and spins.
    const wait = Math.max((this.o.quietMs ?? QUIET_MS) - Math.max(0, Date.now() - this.#changedAt), rest);
    if (wait > 0) return this.#schedule(wait);
    // The trip, the connection or a download may have changed while the status was read.
    if (this.#job || scope !== this.o.agent.target || !onItsOwn(this.o.connection())) return;
    await this.download(scope, { auto: true });
  }
}

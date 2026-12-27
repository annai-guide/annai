import { checkPlugins, knownUpdates, offerCard } from './plugin-updates.js';
import { QUIET_MS } from '../core/answer.js';
import { t } from './dom.js';

/**
 * Updates (spec §5.3, §17 rule 5), annai's and its plugins'. An iPhone Home Screen app that comes back from
 * the background only resumes, and the browser checks nothing then: annai checks at start, on coming back to
 * the screen, once a day, and on Check now, never offline. Checking isn't installing: what it finds waits
 * for a tap, and a restart waits for Shiori's turn to end.
 * @typedef {import('./plugin-updates.js').Update} Update
 * @typedef {{ offline?: boolean, failed: string[], found: Update[] }} Result
 * @typedef {{ app?: boolean, official?: boolean, address?: boolean, manual?: boolean }} Kinds
 */

/** Coming back checks annai and its official plugins at most this often, and plugins from an address daily. */
export const SOON = 15 * 60_000;
export const DAILY = 24 * 60 * 60_000;

export class Updates {
  /** annai's own, once its service worker is registered. @type {{ check: () => Promise<unknown>, state: () => 'none' | 'downloading' } | null} */
  app = null;
  /** Restarts into the version that waits. @type {(() => void) | null} */
  #swap = null;
  /** @type {Result | null} */
  last = null;
  /** When a check last reached the network. @type {number | null} */
  checkedAt = null;
  /** @type {any} */
  notices = null;
  /** @type {{ busy: boolean, idle: () => Promise<void> } | null} */
  agent = null;
  /** A tap's sound unlock, which nothing a tap starts may outrun. @type {{ settled: (limitMs?: number) => Promise<void> } | null} */
  voice = null;
  /** A check started or ended; waits: what waits changed too. @type {(waits: boolean) => void} */
  changed = () => {};
  #at = -Infinity;
  #addressAt = -Infinity;
  #started = false;
  /** @type {Promise<Result> | null} */
  #running = null;
  /** @type {Promise<boolean> | null} */
  #restarting = null;
  /** What a card offered already, by id and version. */
  #offered = new Set();
  /** What the last check found, and whether this one changed it. */
  #found = '';
  #moved = false;
  /** downloadFailed's words, until annai is checked again. @type {string[]} */
  #lost = [];
  /** @type {(() => void) | null} */
  #card = null;

  /** @param {{ host: any, env?: import('./plugin-updates.js').Env, now?: () => number, online?: () => boolean, reload?: () => void }} o */
  constructor({ host, env = {}, now = () => Date.now(), online = () => navigator.onLine !== false, reload = () => location.reload() }) {
    this.host = host;
    this.env = env;
    this.now = now;
    this.online = online;
    this.reload = reload;
  }

  get checking() {
    return this.#running !== null;
  }

  /** A new version of annai waits. */
  get waiting() {
    return this.#swap !== null;
  }

  /** @returns {Promise<Update[]>} */
  plugins() {
    return knownUpdates(this.host);
  }

  /** A new version of annai has installed: swap restarts into it. @param {() => void} swap */
  ready(swap) {
    this.#swap = swap;
    // A download that didn't finish is said no more: the version has come, by this page's check or not.
    if (this.last) this.last.failed = this.last.failed.filter((w) => !this.#lost.includes(w));
    this.#lost = [];
    this.changed(true);
  }

  /** At start: plugins of both kinds. The browser checks annai itself as it opens the page. */
  start() {
    this.#started = true;
    return this.#check({ official: true, address: true }, this.now());
  }

  /** Coming back, or a day on: whatever is due. @returns {Promise<Result | null>} */
  async auto() {
    const now = this.now();
    const soon = now - this.#at >= SOON;
    const address = now - this.#addressAt >= DAILY;
    if (!this.#started || this.#running || (!soon && !address)) return null;
    return this.#check({ app: soon, official: soon, address }, now);
  }

  /** Check now: annai and every plugin, address ones too. */
  async checkNow() {
    await this.voice?.settled();
    while (this.#running) await this.#running;
    return this.#check({ app: true, official: true, address: true, manual: true }, this.now());
  }

  /** @param {Kinds} what @param {number} at */
  #check(what, at) {
    if (!this.online()) {
      this.last = { offline: true, failed: [], found: [] };
      this.changed(false);
      return Promise.resolve(this.last);
    }
    if (what.app || what.official) this.#at = at;
    if (what.address) this.#addressAt = at;
    const run = this.#run(what).finally(() => {
      this.#running = null;
      this.changed(this.#moved);
    });
    this.#running = run;
    this.changed(false);
    return run;
  }

  /**
   * annai's own, annai's plugins and the addresses are checked side by side, each ending by its own limit (a site's silence, answer.js;
   * annai's own check's 20 s), so none holds another, and the check ends when the last of them has: on a dead link 20 s after the last
   * thing any of its sites sent, and on a slow working link once all it asked for has come.
   * @param {Kinds} what @returns {Promise<Result>}
   */
  async #run(what) {
    if (what.app) this.#lost = [];
    const [own, plugins] = await Promise.all([what.app ? this.#checkApp() : [], checkPlugins(this.host, this.env, what)]);
    this.checkedAt = this.now();
    this.last = { failed: [...own, ...this.#lost, ...plugins.failed], found: plugins.found };
    this.#offer(plugins.found, Boolean(what.manual));
    return this.last;
  }

  /**
   * annai's own check, the one part with a limit on the whole request: a service worker's update has none of its own (it waits for good
   * on a connection gone dead) and shows nothing of what it receives, so a silence can't be told from a slow answer, and it gets QUIET_MS
   * (answer.js) on the whole. That suits it: it fetches one file of annai's own site, sw.js, which the site sends brotli'd (about 8.8 KB)
   * and which, when unchanged, is a 304, so the 20 s mostly covers a cold connection's first answer (answer.js, estimated). The rest of
   * the check has no limit on the whole (#run).
   * @returns {Promise<string[]>} what failed, in words
   */
  async #checkApp() {
    if (!this.app) return [t`annai's offline service hasn't started yet, so annai itself wasn't checked. Try again in a moment.`];
    /** @type {any} */
    let timer;
    try {
      await Promise.race([this.app.check(), new Promise((_, quiet) => { timer = setTimeout(quiet, QUIET_MS); })]);
      return [];
    } catch {
      return [t`annai couldn't check for a new version of itself. Check the connection and try again.`];
    } finally {
      clearTimeout(timer);
    }
  }

  /** New updates get one card, in place of the last; Check now's show where it was tapped. @param {Update[]} found @param {boolean} manual */
  #offer(found, manual) {
    const key = (/** @type {Update} */ u) => `${u.id} ${u.available} ${u.url ?? ''}`;
    const keys = found.map(key).join('\n');
    this.#moved = keys !== this.#found;
    this.#found = keys;
    const fresh = found.some((u) => !this.#offered.has(key(u)));
    for (const u of found) this.#offered.add(key(u));
    if (!fresh || manual || !this.notices) return;
    this.#card?.();
    this.#card = offerCard({ plugins: this.host, notices: this.notices }, found, { ...this.env, reload: () => this.restart(), applied: () => this.changed(true) });
  }

  /** The new version found didn't finish downloading: said, once, beside what else failed, and "It is downloading" goes. Not while a
   * version waits: that one is ready to restart into either way, and the next check tries the newer one again. */
  downloadFailed() {
    if (this.waiting) return;
    this.#lost = [t`The download of the new version didn't finish. annai tries again the next time it checks.`];
    this.last = { failed: [...new Set([...this.last?.failed ?? [], ...this.#lost])], found: this.last?.found ?? [] };
    this.changed(false);
  }

  /** Restarts annai, into the version that waits if one does, once Shiori's turn is over and a tap's unlock and module load settled (up to 2 s). Says whether it did (not if called off). @returns {Promise<boolean>} */
  restart() {
    this.#restarting ??= this.#restartOnce().finally(() => { this.#restarting = null; });
    return this.#restarting;
  }

  /** restart's one run: whether it did. */
  async #restartOnce() {
    let off = false;
    if (this.agent?.busy) {
      // Don't restart ends the wait itself: her turn may go on for minutes, and Settings → Languages says "Restarting…" until then.
      const calledOff = new Promise((end) => {
        this.notices?.card({
          title: t`annai restarts once Shiori has finished`, body: t`She is in the middle of something, and annai never restarts during her turn. Press Stop beside her work to stop her now, or answer her if she is waiting for you.`,
          actions: [{ label: t`Don't restart`, run: () => { off = true; end(undefined); this.changed(false); } }],
        });
      });
      while (this.agent.busy && !off) await Promise.race([this.agent.idle(), calledOff]);
    }
    // Chromium can lose skip-waiting to the player worklet's module fetch in flight, so the restart waits for it. 2 s: MODULE_LOAD_MS
    // (1.5 s) and half a second's margin: that load, started before this call, settles within 1.5 s of its own start, so its own cap ends the wait and this limit
    // binds only when the silent clip's play() itself hangs (the restart then waits 2 s where it waited 1 s before).
    if (!off) await this.voice?.settled(2000);
    if (off) return false;
    (this.#swap ?? this.reload)();
    return true;
  }
}

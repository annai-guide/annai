import { readAppSettings, updateAppSettings } from '../core/settings.js';

/**
 * The screen kept on while GPS is on, or while Shiori is at work, whatever started it (Halves' `atWork`: the user's U272, 2026-12-06, a turn they
 * started; held for any of her work, the user's U281 "As built"), or while a screen's own job runs (`during`: a recap written from its own
 * screen, a model call that is no turn of hers): one setting, on unless the user turned it off, kept in the app settings. The lock is held while
 * any is so, annai is on screen, and the setting says so, and let go once none is (GPS off, her work done or waiting on her card, no job running).
 * A reminder repeating every few minutes may so keep the screen on while annai is on screen, where auto-lock is longer than the gap between her
 * turns (not checked on a phone). It is asked for at every change of GPS, the screen, her work or the jobs while it is wanted and not held, so a
 * lock the browser refused or let go is asked for again at the next one; the browser lets it go off screen. It keeps only auto-lock away: the
 * side button or another app still stops the page.
 * @param {{ live: { on: boolean, shown: boolean, onChange: (fn: () => void) => unknown },
 *   agent?: { atWork: boolean, on: (kind: 'atWork', fn: () => void) => unknown } | null,
 *   ws: import('../core/workspace.js').Workspace, lock?: { request: (type: 'screen') => Promise<any> } | null }} c
 */
export function keepAwake({ live, agent = null, ws, lock = /** @type {any} */ (globalThis.navigator)?.wakeLock ?? null }) {
  let chosen = true;
  /** @type {any} */
  let held = null;
  let asking = false;
  /** The screens' jobs running now (`during`). */
  let jobs = 0;
  /** @type {Set<() => void>} */
  const changes = new Set();
  const tell = () => {
    for (const fn of changes) {
      try {
        fn();
      } catch (e) {
        console.warn(/* en */ 'a wake lock listener failed', e);
      }
    }
  };
  const want = () => Boolean((live.on || agent?.atWork || jobs > 0) && live.shown && chosen);
  const apply = async () => {
    if (want() && !held && lock && !asking) {
      asking = true;
      try {
        const sentinel = await lock.request('screen');
        held = sentinel;
        sentinel?.addEventListener?.('release', () => {
          if (held !== sentinel) return;
          held = null;
          tell();
        });
      } catch {
        held = null; // refused (a browser may, on low battery for one; not seen here): the screen goes off as usual, and the next change asks again
      } finally {
        asking = false;
      }
      if (held && !want()) await apply();
    } else if (!want() && held) {
      const sentinel = held;
      held = null;
      await Promise.resolve(sentinel.release?.()).catch(() => {});
    }
    tell();
  };
  // Made before annai's own start reads the settings (main.js), so a refused read may find none read yet to answer with (readAppSettings): the screen stays on as by default.
  const ready = readAppSettings(ws).then((s) => { chosen = s.live?.keepScreenOn !== false; }, () => {}).then(apply);
  live.onChange(() => { apply().catch(() => {}); });
  agent?.on('atWork', () => { apply().catch(() => {}); });
  return {
    ready,
    available: Boolean(lock),
    get held() {
      return Boolean(held);
    },
    get chosen() {
      return chosen;
    },
    /** Keep the screen on while GPS is on or she is at work, or not. @param {boolean} on */
    async choose(on) {
      chosen = on;
      await updateAppSettings(ws, { live: { keepScreenOn: on } });
      await apply();
    },
    /**
     * Holds the screen on, as her work does, while a screen's own job runs (a recap written from its own screen), and lets it go however the job
     * ends: done, failed, or stopped as the screen is left (its abort). @template T @param {Promise<T>} job @returns {Promise<T>} the job's own outcome
     */
    async during(job) {
      jobs++;
      apply().catch(() => {});
      try {
        return await job;
      } finally {
        jobs--;
        apply().catch(() => {});
      }
    },
    /** @param {() => void} fn */
    onChange(fn) {
      changes.add(fn);
      return () => { changes.delete(fn); };
    },
  };
}

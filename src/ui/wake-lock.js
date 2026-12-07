import { readAppSettings, updateAppSettings } from '../core/settings.js';

/**
 * The screen kept on while GPS is on, or while Shiori works on what the traveller asked (Halves' `watching`: the user's U272, 2026-12-06): one
 * setting, on unless the user turned it off, kept in the app settings. The lock is held while either is so, annai is on screen, and the setting
 * says so, and let go once neither is (GPS off, and her work for them ended or waiting for their answer). The browser lets it go off screen, and
 * it is asked for again on coming back. It keeps only auto-lock away: the side button or another app still stop the page.
 * @param {{ live: { on: boolean, shown: boolean, onChange: (fn: () => void) => unknown },
 *   agent?: { watching: boolean, on: (kind: 'watching', fn: () => void) => unknown } | null,
 *   ws: import('../core/workspace.js').Workspace, lock?: { request: (type: 'screen') => Promise<any> } | null }} c
 */
export function keepAwake({ live, agent = null, ws, lock = /** @type {any} */ (globalThis.navigator)?.wakeLock ?? null }) {
  let chosen = true;
  /** @type {any} */
  let held = null;
  let asking = false;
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
  const want = () => Boolean((live.on || agent?.watching) && live.shown && chosen);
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
        held = null; // refused (low battery, say): the screen goes off as usual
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
  const ready = readAppSettings(ws).then((s) => { chosen = s.live?.keepScreenOn !== false; }, () => {}).then(apply);
  live.onChange(() => { apply().catch(() => {}); });
  agent?.on('watching', () => { apply().catch(() => {}); });
  return {
    ready,
    available: Boolean(lock),
    get held() {
      return Boolean(held);
    },
    get chosen() {
      return chosen;
    },
    /** Keep the screen on while GPS is on or she works on what they asked, or not. @param {boolean} on */
    async choose(on) {
      chosen = on;
      await updateAppSettings(ws, { live: { keepScreenOn: on } });
      await apply();
    },
    /** @param {() => void} fn */
    onChange(fn) {
      changes.add(fn);
      return () => { changes.delete(fn); };
    },
  };
}

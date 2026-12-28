import { plainStart } from './welcome.js';
import { talkHref } from './format.js';
import { phaseOf } from '../core/timeline.js';
import { deviceZone } from '../core/time.js';

/** The timeline design's opening rule: "used" for the 12 hours means the last user line (its Calls), and the user's pick was "Last chat if recent, else timeline". */
const RECENT_MS = 12 * 3_600_000;

/**
 * The conversation last open: a fact of this device, kept with its other annai.* keys (Erase takes them) and in no backup, so looking at a trip is no
 * change to back up.
 */
const OPEN = 'annai.open';

/**
 * Keeps it for the next start, where every opening passes: the agent says what it opened. Not a simulation's trip during its run: a start after the page
 * went away in the middle of one opens the conversation before it (spec §13).
 * @param {{ agent: { on: (kind: 'open', fn: (o: { trip: string | null }) => void) => unknown }, live: { simulating: boolean, play: string | null } }} c
 */
export function keepOpen({ agent, live }) {
  agent.on('open', ({ trip }) => {
    if (!trip || (live.simulating && trip === live.play)) return;
    try { localStorage.setItem(OPEN, trip); } catch { /* storage blocked or full: the next start opens the one kept before */ }
  });
}

/**
 * Null when none is kept. Until 2026-12 the app settings kept it (`activeTrip`): read while this device has none of its own, as at the first start after
 * that update, and never written again.
 * @param {Record<string, any>} settings @returns {string | null}
 */
export function lastOpen(settings) {
  let own = null;
  try { own = localStorage.getItem(OPEN); } catch { /* storage blocked */ }
  return own ?? settings.activeTrip ?? null;
}

/**
 * Where a plain start opens: the conversation that was open, when the user talked in it under 12 hours ago or its trip is happening; else home
 * (null). Only an active trip or chat counts, never the standing draft. A link, a share or a notification that points at a screen is never redirected
 * (plainStart), and the welcome comes first at the first start (main.js asks shouldWelcome before this).
 * @param {any} store @param {string | null} id it, as it is opened now @param {{ hash: string, search: string }} at @param {{ now?: number, zone?: string }} [o]
 * @returns {Promise<string | null>}
 */
export async function screenToResume(store, id, at, { now = Date.now(), zone = deviceZone() } = {}) {
  if (!plainStart(at)) return null;
  const rec = id ? await store.tx(['scopes'], 'readonly', (/** @type {any} */ t) => t.getScope(id)) : null;
  if (rec?.kind !== 'trip' || rec.draft || rec.status !== 'active') return null;
  const recent = typeof rec.talked === 'number' && now - rec.talked < RECENT_MS;
  return recent || phaseOf(rec, now, zone) === 'happening' ? talkHref(rec.id) : null;
}

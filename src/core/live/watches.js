import { newId } from '../scopes.js';
import { notJSON } from '../workspace.js';
import { validate } from '../schema.js';

/**
 * Watches (spec §4.4: "stored as a record so it survives reloads"): /watches/<id>.json in the
 * scope of the conversation they belong to (a trip, or "me"), so removing a trip removes its
 * watches (§4.9). The plan's own watches aren't stored: they come from the plan.
 * @typedef {import('../workspace.js').Workspace} Workspace
 * @typedef {{ id: string, owner: string, when: { type: string, [k: string]: any }, repeat?: boolean, urgent?: boolean, fallback: string, expires?: string, created?: string, setAt?: { lat?: number, lng?: number, km?: number }, path?: string,
 *   say?: import('./plan-watches.js').PlanSay, prepared?: { path: string, title: string } }} Watch
 *   owner: shiori, system or plugin:<id>; setAt: a moved watch's: where the user was at the set, and the odometer's km (read tolerantly: anything else is no place, and no km); path: where it is stored (not part of the record); urgent: its alert loses its point if late, so
 *   live Koe says it at once (drive-test design §7); prepared: a plan watch that carries its item's piece (plan ahead): the item's path, as her tools write it,
 *   and its title; never stored (readWatches drops it from a file: the plan makes these, a file may say anything)
 */

export const WATCH_DIR = '/watches/';
export const WATCH_FILE = /^\/watches\/[^/]+\.json$/;
export const WATCH_SCHEMA = {
  type: 'object', required: ['id', 'owner', 'when', 'fallback'],
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 80 },
    owner: { type: 'string', minLength: 1 },
    when: { type: 'object', required: ['type'], properties: { type: { type: 'string', minLength: 1 } } },
    repeat: { type: 'boolean' },
    urgent: { type: 'boolean' },
    fallback: { type: 'string', minLength: 1, maxLength: 500 },
    expires: { type: 'string', format: 'date-time' },
    created: { type: 'string', format: 'date-time' },
    setAt: { type: 'object' },
  },
};

export const newWatchId = () => newId('w');
/** Whether a watch repeats: every always does, a time or a stay (dwell) never, whatever its file says, the others when asked. @param {string} type @param {unknown} asked */
export const repeats = (type, asked) => type === 'every' || (type !== 'time' && type !== 'dwell' && Boolean(asked));
/** @param {string} id */
export const watchPath = (id) => `${WATCH_DIR}${id}.json`;

/**
 * The watches stored in a scope; a file there that isn't one is left out. A read that fails rejects.
 * @param {Workspace} ws @param {string} scope @returns {Promise<{ watches: Watch[] }>}
 */
export async function readWatches(ws, scope) {
  /** @type {Watch[]} */
  const watches = [];
  for (const f of await ws.list(scope, WATCH_DIR)) {
    if (!WATCH_FILE.test(f.path)) continue;
    const w = await ws.readJSON(scope, f.path).catch(notJSON);
    // By the format every write is checked by, so all that reads a watch can count on its fields: a trip that came in a file can hold anything.
    if (w && !validate(WATCH_SCHEMA, w).length && w.fallback.trim()) {
      const { prepared: _, ...stored } = w; // only the plan's own watches carry a piece: a file that says so is no piece (it would be said as written, with no wake)
      watches.push({ ...stored, repeat: repeats(w.when.type, w.repeat), path: f.path });
    }
  }
  // In the order they were set (ties by id): simultaneous firings keep one order.
  watches.sort((a, b) => String(a.created ?? '').localeCompare(String(b.created ?? '')));
  return { watches };
}

/** @param {Workspace} ws @param {string} scope @param {Watch} w @param {string} author */
export function saveWatch(ws, scope, w, author) {
  const { path, ...record } = w;
  return ws.write(scope, path ?? watchPath(w.id), record, { author });
}

/** Removes a watch; one already gone is fine. @param {Workspace} ws @param {string} scope @param {Watch} w */
export async function removeWatch(ws, scope, w, author = 'system') {
  const path = w.path ?? watchPath(w.id);
  if (await ws.read(scope, path)) await ws.delete(scope, path, { author });
}

/** Whether a watch is past its expiry. @param {Watch} w @param {number} now */
export function expired(w, now) {
  if (!w.expires) return false;
  const t = Date.parse(w.expires);
  return Number.isFinite(t) && now >= t;
}

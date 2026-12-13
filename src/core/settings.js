import { SYS_SETTINGS, SYS_DEVICE } from './scopes.js';
import { mergePatch } from './patch.js';
import { logEvent } from './events.js';
import { StoppedError } from './errors.js';

/** @typedef {import('./workspace.js').Workspace} Workspace */
export const APP = '/app.json';

/** @type {WeakMap<Workspace, Record<string, any>>} */
const lastRead = new WeakMap();

/**
 * The app settings, {} before anything is saved. A refused read (any error but a stopped tab's) gets the last one read, with this page's changes since, and a
 * Trace line if it can be written (spec §4.6); with none read yet, it fails as the read did. @param {Workspace} ws @returns {Promise<Record<string, any>>}
 */
export async function readAppSettings(ws) {
  try {
    const read = (await ws.readJSON(SYS_SETTINGS, APP)) ?? {};
    lastRead.set(ws, structuredClone(read)); // a caller may change what it was given
    return read;
  } catch (e) {
    const last = lastRead.get(ws);
    if (!last || e instanceof StoppedError) throw e;
    logEvent(ws.store, SYS_DEVICE, { type: 'error', data: { kind: 'read', message: `settings: ${e}` } }).catch(() => {}); // the store may refuse it too
    return structuredClone(last);
  }
}

/** The app settings as last read, with this page's changes since; {} before any read. For an answer that can't wait for a read. @param {Workspace} ws */
export const lastAppSettings = (ws) => structuredClone(lastRead.get(ws) ?? {});

/** Merges changes into the app settings (null removes a key), creating the file the first time. @param {Workspace} ws @param {Record<string, any>} changes */
export async function updateAppSettings(ws, changes) {
  const entry = await ws.patch(SYS_SETTINGS, APP, changes, { author: 'system', create: true });
  const last = lastRead.get(ws);
  if (last) lastRead.set(ws, mergePatch(last, changes)); // the same patch, once stored
  return entry;
}

import { SYS_SETTINGS } from './scopes.js';
import { mergePatch } from './patch.js';

/** @typedef {import('./workspace.js').Workspace} Workspace */
export const APP = '/app.json';

/**
 * The settings each workspace last read, as this page's own changes since left them: the answer to a read the phone refuses.
 * @type {WeakMap<Workspace, Record<string, any>>}
 */
const lastRead = new WeakMap();

/**
 * The app settings, {} before anything is saved. A read the phone refuses is answered with the last one read on this page, as this page's own
 * changes since left it (updateAppSettings), so a turn, a heard line or a list saved back whole goes on as the traveller set it, never with the
 * defaults; with none read yet it fails as the read did (annai's start reads them first, main.js, and doesn't start without them).
 * Every error counts as refused: whatever kept the file from being read this time (the store's transaction failing past its own retry, a reopen
 * that failed, its content gone missing, a tab stopped for another one), the last read is what this page knows of the settings, and a list of
 * which failures last would be one more thing to keep in step with the store. A missing file is no error: it reads as {}, and is kept as that.
 * An import that replaces the settings writes them outside updateAppSettings (archive.js): until the next read that answers, a refused one
 * gives the settings from before it.
 * @param {Workspace} ws @returns {Promise<Record<string, any>>}
 */
export async function readAppSettings(ws) {
  /** @type {Record<string, any>} */
  let read;
  try {
    read = (await ws.readJSON(SYS_SETTINGS, APP)) ?? {};
  } catch (e) {
    const last = lastRead.get(ws);
    if (!last) throw e;
    return structuredClone(last);
  }
  lastRead.set(ws, structuredClone(read)); // a caller may change what it was given
  return read;
}

/** Merges changes into the app settings (null removes a key), creating the file the first time. @param {Workspace} ws @param {Record<string, any>} changes */
export async function updateAppSettings(ws, changes) {
  const entry = await ws.patch(SYS_SETTINGS, APP, changes, { author: 'system', create: true });
  // The same patch, once it is stored, on what the last read kept: a refused read after it answers with the change.
  const last = lastRead.get(ws);
  if (last) lastRead.set(ws, mergePatch(last, changes));
  return entry;
}

import { messageOf, t, plural } from './dom.js';
import { isPhotoType } from '../core/photos.js';
import { typeForPath } from '../core/paths.js';
import { addFiles } from './add-files.js';
import { importCalendar, newFilesText } from '../core/imports.js';
import { validZone, deviceZone } from '../core/time.js';

/**
 * Files kept in a scope (spec §7.3): under /files/ (photos through ingest), and in a trip, calendar files made into plan items (§8).
 * Shiori isn't told: the caller does that (bringIn, or a hand-over from the type box). A file that can't be kept stops the rest
 * (addFiles): the calendars kept before it are read all the same, and `failed` says why, for the caller to tell.
 * @param {any} ctx @param {string} scope @param {(Blob & { name?: string })[]} files @param {Parameters<typeof addFiles>[3]} [progress]
 * @returns {Promise<{ paths: string[], kept: number, types: Record<string, string>, notes: string[], problems: string[], planned: string[], plannedBy: Record<string, number>, failed?: unknown }>}
 *   paths, kept, types, notes: as addFiles gives them; problems: calendar files that couldn't be read; plannedBy: how many plan items each calendar file made;
 *   failed: why the file after those kept wasn't kept (addFiles)
 */
export async function keepFiles(ctx, scope, files, progress) {
  const { paths, kept, types, notes, failed } = await addFiles(ctx, scope, files, progress);
  /** @type {string[]} */ const planned = [];
  /** @type {string[]} */ const problems = [];
  /** @type {Record<string, number>} */ const plannedBy = {};
  const trip = await ctx.ws.readJSON(scope, '/trip.json').catch(() => null);
  const defaultTz = [trip?.timezones?.[0], deviceZone()].find(validZone) ?? 'UTC';
  // A calendar by its name, or by its type: a shared invite's name may have no ".ics".
  const calendar = (/** @type {string} */ p) => /\.ics$/i.test(p) || /^text\/calendar\s*(;|$)/i.test(types[p]);
  for (const path of paths.filter(calendar)) {
    try {
      const made = await importCalendar(ctx.ws, scope, path, { defaultTz });
      planned.push(...made);
      if (made.length) plannedBy[path] = made.length;
    } catch (e) {
      problems.push(`${path}: ${messageOf(e)}`);
    }
  }
  return { paths, kept, types, notes, problems, planned, plannedBy, failed };
}

/** Whether a file is a photo, by its type or, when that says nothing, by the ending of its name. @param {{ name?: string, type?: string }} i */
export const isPhoto = (i) => isPhotoType(i.type ?? '') || isPhotoType(typeForPath(i.name ?? ''));

/**
 * What a hand-over added, in words, said once for every screen that says it (the share screen's title, its toast, the trip's toast):
 * `what` is a noun with its count, which the calendar's toast holds as a value; `added` is the plain toast, whole. Photos only, or files.
 * @param {{ name?: string, type?: string }[]} items what was added
 * @returns {{ what: string, added: string }}
 */
export function addedWords(items) {
  const n = items.length;
  return n > 0 && items.every(isPhoto)
    ? { what: plural(n, '# photo', '# photos'), added: plural(n, 'Added # photo', 'Added # photos') }
    : { what: n === 1 ? t`a file` : plural(n, '# file', '# files'), added: n === 1 ? t`Added a file` : plural(n, 'Added # file', 'Added # files') };
}

/**
 * Files the user adds to a trip (spec §7.3): kept (keepFiles), and Shiori woken once to look for bookings among them. She isn't
 * woken when no model is set up, so adding photos never brings up a "no model" card. One that can't be kept stops the rest: she is
 * woken for those kept before it, and `failed` says why, so an add again takes only the rest and nothing is read or told twice.
 * Each file is held in the log as it is kept, under one id the wake then has (Halves.holdLine), so a page closed partway leaves those kept to the next.
 * @param {any} ctx @param {string} scope @param {(Blob & { name?: string })[]} files @param {(done: number, total: number) => void} [progress]
 * @param {boolean} [inbox] they are in annai's share inbox, which brings them back: not held, or she would be told of them twice
 * @returns {Promise<{ paths: string[], kept: number, types: Record<string, string>, notes: string[], problems: string[], planned: string[], failed?: unknown }>}
 *   kept, types, notes, problems, planned: as keepFiles gives them (the wake names each kept path's type)
 */
export async function bringIn(ctx, scope, files, progress, inbox = false) {
  const main = (await ctx.llm?.config().catch(() => null))?.roles?.main?.models ?? [];
  /** @type {any} */ let held;
  const kept = await keepFiles(ctx, scope, files, (done, total, paths, types) => {
    if (!inbox && main.length && paths.length) held = ctx.agent?.holdLine?.(newFilesText(paths.map((p) => ({ path: p, type: types[p] })), []), { scope, line: held?.line, files: [...paths] });
    progress?.(done, total);
  });
  const { paths, types, planned } = kept;
  if (paths.length && main.length && ctx.agent) {
    // For a trip that isn't open, the wake is written into its conversation: wait, so it's there when the trip opens.
    await ctx.agent.wake({ ...held, kind: 'file', scope, files: paths, text: newFilesText(paths.map((p) => ({ path: p, type: types[p] })), planned) });
  }
  return kept;
}

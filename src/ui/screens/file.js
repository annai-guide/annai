import { h, crumb, t, tc, asUser, field, twoStep, messageOf, linkIn } from '../dom.js';
import { readNames } from '../../core/names.js';
import { quotedPath } from '../../core/handover.js';
import { isTextType, isGivenFile, typeForPath } from '../../core/paths.js';
import { text } from '../../core/bytes.js';
import { ValidationError, ChangedError } from '../../core/workspace.js';
import { explainStorageFull } from '../storage-full.js';
import { readAppSettings } from '../../core/settings.js';
import { relTime, size, num, takenText, pathParts, authorName, speaksScreens, list } from '../format.js';
import { readTripFiles, fileDetails, deletionOf, deletesOf, deletedGroup } from '../../core/trip-files.js';
import { BOOKING_FILE, PLAN_FILE } from '../../core/plan.js';
import { checkTimes, isBookingPath } from '../../core/bookings.js';
import { kindOf } from '../../core/scopes.js';
import { deleteGroup, afterDelete, countParts, restoreDeleted, freeableDeleted, deleteForGood, deletedName, forGoodLine } from '../file-delete.js';
import { blobBytes } from '../../core/reach.js';
import { openPhotoViewer } from '../photo-viewer.js';
import { saveFile } from '../save.js';
import { parseHash } from '../router.js';
import { toTalk } from '../open-trip.js';
import { fileCard, pdfPages, imgDrawsPdf } from '../preview.js';
import { MAIL, readMail } from '../../core/mail.js';

/** @type {string | null} */
let objectUrl = null;

/** The screens a file's crumb goes back to, when it was opened from one (?from=), by their words; else the trip. */
const BACK = /** @type {Record<string, string>} */ ({ plan: t`Itinerary`, booking: t`Details`, item: t`Details`, trip: t`Details`, talk: t`Conversation`, recap: t`Recap`, replay: t`Replay` });
/** The words of a screen a crumb goes back to (cameFrom's name). @param {string} name */
export const backLabel = (name) => BACK[name] ?? t`Itinerary`;
/**
 * Where a file opened from: one of BACK's screens of this trip, else null. The Plan by its plain address shows the open trip: for a file of
 * another (the open trip changed since), its own trip's Plan. An old "?from=#/now" (Now went in timeline stage 8) names none of them: the trip.
 * @param {string | undefined} from @param {string} id the file's trip @param {string | null} [open] the open trip
 * @returns {{ hash: string, name: string } | null}
 */
export function cameFrom(from, id, open) {
  if (!from?.startsWith('#/')) return null;
  const r = parseHash(from);
  if (!Object.hasOwn(BACK, r.name)) return null;
  if (r.parts[0] === 'trip') return r.parts[1] === id ? { hash: from, name: r.name } : null;
  if (id === open) return { hash: from, name: r.name };
  return r.name === 'plan' ? { hash: `#/trip/${encodeURIComponent(id)}/plan`, name: 'plan' } : null;
}

/** @param {any} ctx @param {{ name?: string, parts: string[], params: Record<string, string> }} route */
export async function renderFile(ctx, route) {
  const id = route.parts[1];
  const path = route.params.path ?? '';
  // Back is where the file was opened from (Plan → Check # details → Open the original), else the trip.
  const from = cameFrom(route.params.from, id, ctx.agent?.trip ?? null);
  const back = from?.hash ?? `#/trip/${encodeURIComponent(id)}`;
  // Only trips open here (the shell sees to it): a link must not lead someone into editing their profile or annai's own files.
  const scope = ctx.tripScope;
  const names = await readNames(ctx.ws, id);
  const r = await ctx.ws.read(id, path);
  const history = await ctx.ws.history(id, path);
  if (!r) return deletedScreen(ctx, id, path, history, names, { back, from, trip: scope.title });
  const crumbs = h('p', { class: 'crumbs' }, crumb(back, BACK[from?.name ?? 'trip']));
  const head = [crumbs, ...named(names, path, h('h1', { class: 'title mono', dir: 'ltr' }, ...pathParts(path)))];
  const { entry, bytes: content } = r;
  // A file the user gave: its Delete removes what Shiori read from it too, and says so (the file-details design, My call 6).
  const d = isGivenFile(path) ? fileDetails(await readTripFiles(ctx.ws, ctx.store, id), path) : null;
  const also = d ? countParts(d.blocks.length, deletionOf(d).items.length) : [];
  return h('div', { class: 'screen' }, ...head,
    h('p', { class: 'sub', text: [entry.type, size(entry.size), changedText(entry)].join(' · ') }),
    await editor(ctx, id, entry, content),
    historyView(ctx, id, path, history, entry.hash),
    also.length ? h('p', { class: 'sub', text: t`Deleting this file also deletes ${list(also)}.` }) : null,
    h('div', { class: 'acts' }, twoStep(t`Delete file`, t`Tap again to delete`, async () => {
      if (!d) {
        await ctx.ws.delete(id, path, { author: 'user' });
        ctx.go(afterDelete(back, [path], id));
        return;
      }
      const gone = await deleteGroup(ctx, id, d);
      if (gone) ctx.go(afterDelete(back, gone, id));
    })));
}

/**
 * A deleted file's screen: what Restore brings back, Restore itself (first, as this screen has little else), the file's last version,
 * as a waiting file's is shown, and its history, whose own Restore buttons bring back one version. The heading is the name the file had
 * when deleted (the Delete's entry keeps it, as the short name goes with the file). Beside Restore, Delete for good (asks once) when a
 * dry run of forget says it would free space.
 * @param {any} ctx @param {string} id @param {string} path @param {import('../../core/workspace.js').HistoryEntry[]} history
 * @param {Record<string, string>} names @param {{ back: string, from: { name: string } | null, trip: string }} o
 */
async function deletedScreen(ctx, id, path, history, names, o) {
  const crumbs = h('p', { class: 'crumbs' }, crumb(o.back, o.from && o.from.name !== 'trip' ? BACK[o.from.name] : h('span', { dir: 'auto', text: o.trip })));
  const plain = h('h1', { class: 'title mono', dir: 'ltr' }, ...pathParts(path));
  // Freed at its Delete: no version is left to bring back (Delete in Files, when nothing else named it).
  if (!history.length) return h('div', { class: 'screen' }, crumbs, ...named(names, path, plain), h('p', { class: 'empty', text: t`This file was deleted for good.` }));
  const deletes = await deletesOf(ctx.store, id);
  const last = deletes.filter((x) => x.data?.path === path).at(-1);
  const real = path.split('/').pop() ?? path;
  const was = typeof last?.data.name === 'string' && last.data.name !== real ? { ...names, [path]: last.data.name } : names;
  const head = [crumbs, ...named(was, path, plain, false)];
  const version = isGivenFile(path) ? await lastVersion(ctx, id, path, last, history) : null;
  if (!version || !last) {
    return h('div', { class: 'screen' }, ...head, h('p', { class: 'empty', text: t`This file was deleted. You can bring back a version below.` }),
      historyView(ctx, id, path, history, null));
  }
  const free = await freeableDeleted(ctx.ws, id, path);
  const group = (deletedGroup(deletes, path) ?? []).slice(1).map((x) => x.data.path);
  const parts = countParts(group.filter((p) => BOOKING_FILE.test(p)).length, group.filter((p) => PLAN_FILE.test(p)).length);
  const also = free && forGoodLine(free, (p) => deletedName(names, deletes, p));
  return h('div', { class: 'screen' }, ...head,
    h('p', { class: 'empty', text: parts.length ? t`This file was deleted. Restore brings it back with ${list(parts)} that Shiori read from it.` : t`This file was deleted. Restore brings it back.` }),
    h('div', { class: 'acts' }, h('button', { class: 'btn pri', type: 'button', onclick: () => restoreDeleted(ctx, id, path) }, t`Restore`),
      free ? twoStep(t`Delete for good`, t`Tap again to delete for good`, async () => {
        const gone = await deleteForGood(ctx, id, path, was[path] ?? real, free.paths);
        if (gone) ctx.go(afterDelete(o.back, gone, id));
        else await ctx.render();
      }) : null),
    // Named before the tap: the copies and the bookings and plan items that go with it.
    also ? h('p', { class: 'sub', text: also }) : null,
    version,
    historyView(ctx, id, path, history, null, last.data.old));
}

/**
 * A deleted file's last version, shown as a waiting file's is. Null when its last change wasn't a delete of content still here (a move
 * away, or an import that didn't carry it). @param {any} ctx @param {string} id @param {string} path
 * @param {import('../../core/types.js').EventRecord | undefined} e its newest delete @param {import('../../core/workspace.js').HistoryEntry[]} history
 * @returns {Promise<HTMLElement | null>}
 */
async function lastVersion(ctx, id, path, e, history) {
  if (!e || e.seq !== history.at(-1)?.seq || e.data.moved) return null;
  const bytes = await blobBytes(ctx.store, id, e.data.old, { named: e });
  if (!bytes) return null;
  const [saved] = await ctx.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(id, { types: ['file.write'], reverse: true }))
    .then((/** @type {any[]} */ all) => all.filter((x) => x.data?.path === path && x.data?.new === e.data.old));
  const entry = { path, type: typeof saved?.data?.type === 'string' ? saved.data.type : typeForPath(path), size: bytes.byteLength, meta: e.data.meta };
  // No "show Shiori this part" on a photo that isn't in the trip now (its viewer's offer names its path).
  return entry.type.startsWith('image/') ? preview({ ...ctx, agent: null }, id, entry, bytes) : entry.type === 'application/pdf' ? await pdfView(entry, bytes) : download(entry, bytes);
}

/**
 * A file's heading: once Shiori has named it (goal 10), its short name, then its real file name and its path beneath; else as it was.
 * @param {Record<string, string>} names @param {string} path @param {HTMLElement} plain the heading for a file she hasn't named
 * @param {boolean} [showPath] the path beneath too (not on a deleted file's screen, where it is the file name again)
 * @returns {HTMLElement[]}
 */
function named(names, path, plain, showPath = true) {
  if (!Object.hasOwn(names, path)) return [plain];
  const real = path.split('/').pop() ?? path;
  return [h('h1', { class: 'title', dir: 'auto', text: names[path] }),
    h('p', { class: 'sub' }, ...linkIn(t`File name: ${real}`, h('span', { class: 'mono', dir: 'ltr', text: real }))),
    ...(showPath ? [h('p', { class: 'sub mono', dir: 'ltr' }, ...pathParts(path))] : [])];
}

/**
 * Change it's times on a trip's plan item or booking: one it changes is checked as Shiori's are (checkTimes), against what is stored; its
 * words shown as the schema's are. @param {string} id @param {string} path @returns {((before: any, next: any) => any) | undefined}
 */
function timesGuard(id, path) {
  const booking = isBookingPath(id, path);
  if (!(kindOf(id) === 'trip' && PLAN_FILE.test(path)) && !booking) return undefined;
  return (before, next) => {
    try { checkTimes(before, next, { booking }); } catch (e) { throw new ValidationError(path, [/** @type {Error} */ (e).message]); }
    return next;
  };
}

/** What a Save says of a file written since the editor drew it: who changed it, and that Save again puts the typed text in its place. @param {ChangedError} e */
const changedWords = (e) => (e.author === null ? t`This was deleted since you opened it. Your text isn't saved yet: tap Save again to put it back.`
  : t`${authorName(e.author)} changed this since you opened it. Your text isn't saved yet: tap Save again to put it in its place. The other version stays in History.`);

/** @param {any} ctx @param {string} id @param {any} entry @param {Uint8Array} content */
function editor(ctx, id, entry, content) {
  if (entry.type === MAIL) return mailView(entry, content);
  if (isTextType(entry.type)) {
    const area = h('textarea', { id: 'file-content', class: 'editor', rows: '16', spellcheck: entry.type === 'text/markdown' ? 'true' : 'false' });
    area.value = text(content);
    const errors = h('ul', { class: 'errors', role: 'alert', hidden: true });
    /** The version the text was drawn from, or that they were told of: the one a Save may take the place of. */
    let over = entry.hash;
    const save = async () => {
      errors.hidden = true;
      try {
        over = (await ctx.ws.write(id, entry.path, area.value, { author: 'user', type: entry.type, guard: timesGuard(id, entry.path), over })).hash;
        await ctx.render();
        ctx.notices.toast(t`Saved`);
      } catch (e) {
        explainStorageFull(ctx, e);
        if (e instanceof ChangedError) over = e.hash;
        // A schema's refusals are its English (decision 11), marked so.
        errors.replaceChildren(...(e instanceof ValidationError ? e.errors.map((m) => h('li', { lang: 'en', text: m })) : [h('li', { text: e instanceof ChangedError ? changedWords(e) : messageOf(e) })]));
        errors.hidden = false;
      }
    };
    return h('div', { class: 'panel' }, field(t`Content`, area), errors, h('div', { class: 'acts' }, h('button', { class: 'btn pri', type: 'button', onclick: save }, t`Save`)));
  }
  if (entry.type.startsWith('image/')) return preview(ctx, id, entry, content);
  if (entry.type === 'application/pdf') return pdfView(entry, content);
  return download(entry, content);
}

/**
 * A PDF shown by the browser itself, where it has a viewer for one in a page (Chrome and Firefox say so; Safari's <img> drawing a PDF
 * says it is Safari, which shows PDFs in frames); elsewhere its card, with Open (the browser's own handling of the file) and Download.
 * @param {any} entry @param {Uint8Array} content
 */
async function pdfView(entry, content) {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  const url = (objectUrl = URL.createObjectURL(new Blob([/** @type {BlobPart} */ (content)], { type: 'application/pdf' })));
  const name = entry.path.split('/').pop() ?? entry.path;
  const acts = h('div', { class: 'acts' }, h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener' }, t`Open`), download(entry, content));
  // Open and Download stay under the frame too: a viewer that can't draw this one leaves a way to it.
  if (navigator.pdfViewerEnabled || (await imgDrawsPdf())) return h('div', { class: 'original' }, h('iframe', { class: 'pdf-view', src: url, title: name }), acts);
  return h('div', { class: 'original' }, fileCard({ name, type: entry.type, pages: pdfPages(content) }), acts);
}

/**
 * A mail as Shiori reads it (mail.js), as words: its links aren't links and none of its pictures is fetched, so a link's address, often hundreds of characters of
 * a mailer's counting, is left out here. What is attached is named, and so is a picture in its text that isn't kept; the mail itself to save. @param {any} entry @param {Uint8Array} content
 */
function mailView(entry, content) {
  const { head, text: words, attached, pictures } = readMail(content, { addresses: false });
  const sized = (/** @type {{ name: string, bytes: Uint8Array }[]} */ files) => list(files.map((a) => `${a.name} (${size(a.bytes.length)})`), 'plain');
  return h('div', { class: 'panel' },
    head ? h('p', { class: 'wrap-text', dir: 'auto', text: head }) : null,
    attached.length ? h('p', { class: 'sub', dir: 'auto', text: tc('files of a mail')`Attached: ${sized(attached)}` }) : null,
    pictures.length ? h('p', { class: 'sub', dir: 'auto', text: tc('files of a mail')`Pictures in its text, not kept as files: ${sized(pictures)}` }) : null,
    h('p', { class: 'wrap-text', dir: 'auto', text: words || t`annai found no text in this mail.` }),
    download(entry, content));
}

/** A photo, a tap opening it full size. @param {any} ctx @param {string} id its trip, or the waiting space @param {any} entry @param {Uint8Array} content */
function preview(ctx, id, entry, content) {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  const url = (objectUrl = URL.createObjectURL(new Blob([/** @type {BlobPart} */ (content)], { type: entry.type })));
  const img = h('img', { src: url, alt: entry.path });
  const figure = h('figure', { class: 'preview' },
    h('button', {
      class: 'photo', type: 'button', 'aria-label': t`Open the photo full size`,
      // In the trip Shiori is in, the viewer can show her the part on screen (spec §16.2).
      onclick: () => openPhotoViewer(url, entry.path, ctx.agent?.target === id ? {
        onShowPart: async (/** @type {number[]} */ region) => {
          const shown = `/trip${entry.path}`;
          ctx.agent.send(asUser(speaksScreens(await readAppSettings(ctx.ws)))`Look at this part of ${quotedPath(shown)}.`, { photos: [{ path: shown, region }], scope: id });
          toTalk(ctx);
        },
      } : {}),
    }, img),
    photoFacts(entry));
  img.addEventListener('error', () => figure.replaceChildren(
    h('p', { class: 'sub', text: t`This browser can't show this photo. It shows in Safari, and a Share export converts it where it can.` }),
    photoFacts(entry)));
  return figure;
}

/** A file annai doesn't show, to save. @param {any} entry @param {Uint8Array} content */
function download(entry, content) {
  return h('div', { class: 'acts' }, h('button', {
    class: 'btn', type: 'button',
    onclick: () => saveFile(new Blob([/** @type {BlobPart} */ (content)], { type: entry.type }), entry.path.split('/').pop() ?? 'file'),
  }, t`Download`));
}

/** Size, when and where a photo was taken, and whether it is stored as taken. @param {any} entry */
function photoFacts(entry) {
  const m = entry.meta ?? {};
  const facts = [
    // Pixels as cameras write them: no thousands mark.
    m.width && m.height ? `${num(m.width, { useGrouping: false })} × ${num(m.height, { useGrouping: false })}` : null,
    m.taken ? t`Taken ${takenText(m.taken)}` : null,
    m.original ? t`Stored as taken` : null,
  ].filter(Boolean).join(' · ');
  const map = m.place
    ? h('a', { href: `https://www.openstreetmap.org/?mlat=${m.place.lat}&mlon=${m.place.lng}#map=16/${m.place.lat}/${m.place.lng}`, target: '_blank', rel: 'noopener noreferrer' }, t`Where it was taken`)
    : null;
  return h('figcaption', { class: 'sub' }, facts, facts && map ? ' · ' : null, map);
}

/**
 * @param {any} ctx @param {string} id @param {string} path @param {any[]} history @param {string | null} current
 * @param {string} [brought] the version the screen's own Restore brings back, which has no button of its own beside it
 */
function historyView(ctx, id, path, history, current, brought) {
  if (!history.length) return h('p', { class: 'sub', text: t`No earlier versions.` });
  return h('section', { class: 'panel', 'aria-label': t`History` },
    h('h2', { class: 'section', text: t`History` }),
    h('ol', { class: 'history' }, ...history.slice().reverse().map((v) => h('li', {},
      h('span', { text: versionText(v) }),
      // A version an import didn't carry has no content here (spec §12.3), and one may be gone: said, never thrown.
      v.type === 'file.write' && !v.new ? h('span', { class: 'sub', text: t`Not kept in this copy` })
        : v.type === 'file.write' && v.new !== current && v.new !== brought
          ? h('button', { class: 'btn', type: 'button', onclick: async () => {
            try {
              await ctx.ws.restore(id, path, v.new, { author: 'user' });
            } catch (e) {
              if (!explainStorageFull(ctx, e)) ctx.notices.toast(t`That version isn't stored on this device.`);
              return;
            }
            await ctx.render();
            ctx.notices.toast(t`Version restored`);
          } }, t`Restore this version`)
          : v.type === 'file.write' && current && v.new === current ? h('span', { class: 'sub', text: t`Current` }) : null))));
}

/** Who changed a file, and when: "you" has its own message, as the words around it change with it. @param {any} entry */
function changedText(entry) {
  const ago = relTime(entry.modified);
  return entry.author === 'user' ? t`changed by you ${ago}` : t`changed by ${authorName(entry.author)} ${ago}`;
}

/** A version in a file's history: saved or deleted, by whom, when. @param {{ type: string, actor: string, ts: number }} v */
export function versionText(v) {
  const [mine, who, ago] = [v.actor === 'user', authorName(v.actor), relTime(v.ts)];
  if (v.type === 'file.delete') return mine ? t`Deleted by you ${ago}` : t`Deleted by ${who} ${ago}`;
  return mine ? t`Saved by you ${ago}` : t`Saved by ${who} ${ago}`;
}

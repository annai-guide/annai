import { h, crumb, t, plural, field, checkbox, radios, messageOf } from '../dom.js';
import { peekArchive, describeArchive, importArchive, asItCame, serversAt, NeedsPassphraseError } from '../../core/archive.js';
import { PassphraseError } from '../../core/archive-crypto.js';
import { takePendingImport, setPendingImport, isArchiveName, leaveSignal, toldIfLeft } from '../import-state.js';
import { openFileButton } from '../open-file.js';
import { linkedFile, linkForm, homeScreenLine, download, pastedLink } from '../open-link.js';
import { relTime, size, num, list, sentences, asSentence, placeHref, gettingFiles, talkHref } from '../format.js';
import { updateAppSettings } from '../../core/settings.js';
import { listTrips } from '../../core/scopes.js';
import { typeForPath } from '../../core/paths.js';
import { bringIn, addedWords, isPhoto } from '../bring-in.js';
import { explainStorageFull } from '../storage-full.js';
import { restartAnnai } from './plugins.js';
import { keyNames } from './plugin-install.js';
import { forgetMeTalked } from './trips.js';
import { keepUiFrom } from '../languages.js';
import { FOLD_OVER, phaseOf } from '../../core/timeline.js';
import { decodeSafe } from '../../core/agent/net.js';

/** The file to open. A Blob, never its bytes: archives are read a piece at a time (spec §12.1). @typedef {{ name: string, blob: Blob, from?: import('../import-state.js').From | null, link?: { key: string | null, again: () => void, left: AbortSignal } }} Source
 *   from: the backup place it came from (spec §12.4)
 *   link: it came by a link (spec §12.3): the key the link carries, if any, its download again, and the signal that the user left its screen */

/** @typedef {{ key: Request | null, file: File }} InboxFile  key: its entry in the share inbox, if it came that way */

/** More chats than this in a file are one row in its preview, more rows than this a git backup's preview can't tell apart fold under one, and more trips than this one link to Trips afterwards: the timeline's fold count, three rows read at a glance. */
const MANY = FOLD_OVER;

/**
 * The share screen while its add runs: drawn again meanwhile (Back to it, a redraw), it is this same screen, its status and buttons as the add left
 * them, so within this page its files can't be added twice (a second annai page on the device, with the share's address opened there, isn't told). One at
 * a time: an add takes the whole share inbox. @type {HTMLElement | null}
 */
let adding = null;

/**
 * The screen on show, once it has taken what it opens: a link's download, a file picked or dropped, one out of the share inbox. Drawn again at its address
 * (a plugin that starts draws the screen anew), it is this same one, with its preview or the import running on it; the user leaving lets go of it.
 * @type {{ hash: string, screen: HTMLElement } | null}
 */
let onShow = null;
/** @param {HTMLElement} screen @param {AbortSignal} [left] the user left it */
function hold(screen, left = leaveSignal().signal) {
  const mine = onShow = { hash: location.hash, screen };
  left.addEventListener('abort', () => { if (onShow === mine) onShow = null; });
  return screen;
}

/** @param {any} ctx @param {{ params: Record<string, string> }} route */
export async function renderImport(ctx, route) {
  if (route.params.inbox && adding) return adding;
  const pending = route.params.inbox || route.params.url ? null : takePendingImport();
  // By the address as it stands: a link's written another way decodes the same, but the screen on show is being left.
  if (!pending && onShow?.hash === location.hash) return onShow.screen;
  if (route.params.url) return linkScreen(ctx, route.params.url);
  /** @type {InboxFile[]} */
  const came = route.params.inbox ? await inboxFiles() : (pending?.files ?? []).map((file) => ({ key: null, file }));
  // A chat's message shared into annai with an annai link in it opens the link, as a tap would: added to a trip, its key would go to Shiori's model.
  const note = route.params.inbox && came.length === 1 && came[0].file.name === 'shared text.txt' ? await came[0].file.text() : '';
  const link = pastedLink(note);
  if (link && note.includes(link)) return caches.open('annai-inbox').then((c) => c.delete(/** @type {Request} */ (came[0].key))).then(() => ctx.replace(link));
  // A file picked with "Open an annai file" is an archive whatever its name; anything else is one by its name.
  const archive = (/** @type {InboxFile} */ i) => Boolean(pending?.archive) || isArchiveName(i.file.name);
  const forTrip = came.filter((i) => !archive(i));
  if (forTrip.length) {
    const share = fileInbox(ctx, forTrip, (await listTrips(ctx.store)).active, came.filter(archive));
    return pending ? hold(share) : share; // a share's files wait in the inbox still
  }
  const body = h('div', { class: 'screen' });
  // A way back without importing: to the backup place it came from, else Trips; the preview has Cancel too.
  const from = pending?.from;
  const place = from ? await ctx.backups?.get(from.target).catch(() => null) : null;
  const screen = h('div', { class: 'screen' },
    h('p', { class: 'crumbs' }, crumb(leave(from), from ? place?.name ?? t`Backups` : t`Trips`)),
    h('h1', { class: 'title', text: t`Open an annai file` }), body);
  // A backup a git place told by its manifest alone shows at once; its files come when the user imports.
  if (pending?.peeked && from) {
    openPeeked(ctx, body, pending.peeked, from).catch((e) => body.replaceChildren(...notOpen(ctx, e, t`Choose a file instead`)));
    return hold(screen);
  }
  /** @type {Source | null} */
  let source;
  try {
    source = await pickSource(came.filter(archive));
    if (source && pending?.from) source = { ...source, from: pending.from };
  } catch (e) {
    body.append(...notOpen(ctx, e, t`Choose a file instead`));
    return screen;
  }
  if (!source) {
    // The link's field first: Open a link on Trips leads here.
    body.append(linkForm(ctx), h('p', { class: 'empty', text: t`Choose an annai file (.annai.zip or .annai) to open it.` }), openFileButton(ctx, t`Choose a file`));
    return screen;
  }
  // The screen draws at once, saying what it is reading; the preview replaces that when the file's manifest is read.
  step(ctx, body, source);
  return hold(screen);
}

/** Why a file didn't open, and what to do: again (a link's download), or another file. @param {any} ctx @param {unknown} e @param {string} other @param {() => void} [again] */
const notOpen = (ctx, e, other, again) => [
  h('p', { class: 'error', role: 'alert', text: messageOf(e) }),
  again ? h('div', { class: 'acts' }, h('button', { class: 'btn pri', type: 'button', onclick: again }, t`Try again`)) : null,
  openFileButton(ctx, other)].filter(Boolean);

/** A link's file (spec §12.3): the screen at once, then the download, on it; a link that names no file, or was cut, is asked for again. @param {any} ctx @param {string} address */
function linkScreen(ctx, address) {
  const body = h('div', { class: 'screen' });
  const screen = (/** @type {any[]} */ ...below) => h('div', { class: 'screen' },
    h('p', { class: 'crumbs' }, crumb('#/trips', t`Trips`)), h('h1', { class: 'title', text: t`Open an annai file` }), body, ...below);
  /** @type {ReturnType<typeof linkedFile>} */
  let file;
  try {
    file = linkedFile(address);
  } catch (e) {
    body.append(h('p', { class: 'error', role: 'alert', text: messageOf(e) }), linkForm(ctx));
    return screen();
  }
  const { signal } = leaveSignal();
  const shown = hold(screen(...homeScreenLine(ctx)), signal);
  openLink(ctx, body, file, signal);
  return shown;
}

/** Downloads a link's file and shows its preview, or why there is none, and Try again. @param {any} ctx @param {HTMLElement} body @param {ReturnType<typeof linkedFile>} file @param {AbortSignal} signal the user left */
async function openLink(ctx, body, file, signal) {
  const { url, key } = file;
  const again = () => { openLink(ctx, body, file, signal); };
  const status = h('p', { class: 'sub', role: 'status' });
  body.replaceChildren(h('p', { text: t`Downloading from ${url.host}…` }), status, h('div', { class: 'acts' }, h('a', { class: 'btn', href: '#/trips' }, t`Cancel`)));
  let said = 0;
  try {
    const blob = await download(url, { signal, onProgress: (came) => {
      if (Date.now() - said < 1000) return; // a live region: at most once a second, as Import's
      said = Date.now();
      status.textContent = t`${size(came)} so far`;
    } });
    // The address's last part, decoded run by run: a "%" that starts no escape ("50%off.pdf") stays as written.
    const name = decodeSafe(url.pathname.split('/').pop() || t`file`);
    await step(ctx, body, { name, blob, link: { key, again, left: signal } }, key ?? undefined);
  } catch (e) {
    if (!signal.aborted) body.replaceChildren(...notOpen(ctx, e, t`Choose a file instead`, again));
  }
}

/** Where leaving the import screen goes. @param {import('../import-state.js').From | null | undefined} from */
const leave = (from) => (from ? placeHref(from.target) : '#/trips');

/** @param {InboxFile[]} archives @returns {Promise<Source | null>} */
async function pickSource([archive]) {
  if (!archive) return null;
  if (archive.key) await (await caches.open('annai-inbox')).delete(archive.key);
  return { name: archive.file.name, blob: archive.file };
}

/** Whether nothing here was used yet: no trip, or only ones still as they came in someone else's file. @param {any} store @param {any[]} trips */
const unusedYet = async (store, trips) => (await Promise.all(trips.map((s) => asItCame(store, s)))).every(Boolean);

/** Reads a file's manifest, and shows its preview, or what it needs, or why it didn't open. @param {any} ctx @param {HTMLElement} body @param {Source} source @param {string} [passphrase] */
async function step(ctx, body, source, passphrase) {
  const { link } = source;
  body.replaceChildren(h('p', { class: 'sub', text: t`Reading ${source.name}…` }));
  try {
    const opened = await peekArchive(source.blob, passphrase, { sealed: Boolean(link?.key) });
    const { active, archived } = await listTrips(ctx.store);
    const desc = await describeArchive(ctx.store, opened, { changes: Boolean(link) });
    const fresh = await unusedYet(ctx.store, [...active, ...archived]);
    // A link's screen left meanwhile takes no preview: it would hold the file until the next move.
    if (!link?.left.aborted) body.replaceChildren(preview(ctx, body, opened, desc, source.from ?? null, fresh, { link: Boolean(link) }));
  } catch (e) {
    if (e instanceof PassphraseError && link?.key) e.shown = t`This link's key doesn't open its file, or the file is damaged. Ask whoever sent it for a new link.`;
    else if (e instanceof NeedsPassphraseError || e instanceof PassphraseError) {
      body.replaceChildren(passphraseForm(ctx, body, source, e instanceof PassphraseError ? messageOf(e) : null));
      return;
    }
    body.replaceChildren(...notOpen(ctx, e, t`Choose another file`, link?.again));
  }
}

/**
 * The preview of a backup from its manifest alone (spec §12.4: a git place peeks). Nothing else of the backup is sent until Import.
 * @param {any} ctx @param {HTMLElement} body @param {any} manifest @param {import('../import-state.js').From} from
 */
async function openPeeked(ctx, body, manifest, from) {
  const { active, archived } = await listTrips(ctx.store);
  const desc = await describeArchive(ctx.store, { manifest });
  body.replaceChildren(preview(ctx, body, null, desc, from, await unusedYet(ctx.store, [...active, ...archived]), { bring: filesOf(ctx, manifest, from) }));
}

/**
 * Gets a previewed backup's files, up to six at a time (the place does that), and opens them. The archive must carry the manifest
 * that was previewed: the choices on the preview name its trips, and each file is checked against the manifest as it is imported.
 * @param {any} ctx @param {any} manifest @param {import('../import-state.js').From} from
 * @returns {(say: (words: string) => void, signal: AbortSignal) => Promise<any>}
 */
function filesOf(ctx, manifest, from) {
  const shown = JSON.stringify(manifest);
  return async (say, signal) => {
    let said = 0;
    const off = ctx.backups.on(() => {
      const p = ctx.backups.progress(from.target);
      if (p?.phase !== 'downloading' || (Date.now() - said < 1000 && p.done < p.total)) return;
      said = Date.now();
      say(gettingFiles(p));
    });
    try {
      const downloading = ctx.backups.download(from.target, from.remote.id, { signal });
      say(ctx.backups.running().some((/** @type {any} */ r) => r.reason === 'user') ? t`Waiting for the backup that's running to finish…` : gettingFiles(null));
      const opened = await peekArchive(await downloading);
      if (JSON.stringify(opened.manifest) !== shown) throw new Error(t`This backup changed on the server while annai was getting it. Open it again from the backups.`);
      return opened;
    } finally {
      off();
    }
  };
}

/** @param {any} ctx @param {HTMLElement} body @param {Source} source @param {string | null} problem */
function passphraseForm(ctx, body, source, problem) {
  const input = h('input', { id: 'import-pass', type: 'password', autocomplete: 'off' });
  return h('form', { class: 'panel', onsubmit: (/** @type {Event} */ e) => { e.preventDefault(); step(ctx, body, source, input.value); } },
    h('p', { text: t`${source.name} is encrypted.` }),
    problem ? h('p', { class: 'error', role: 'alert', text: problem }) : null,
    field(t`Passphrase`, input),
    h('div', { class: 'acts' }, h('button', { class: 'btn pri', type: 'submit' }, t`Unlock`)));
}

/**
 * @param {any} ctx @param {HTMLElement} body @param {any} opened @param {any} desc
 * @param {import('../import-state.js').From | null} from the backup place it came from
 * @param {boolean} fresh this device has no trips but ones still as they came in a file (unusedYet): restoring the user's own backup onto it brings the profile, settings, plugins and keys too
 * @param {{ link?: boolean, bring?: ((say: (words: string) => void, signal: AbortSignal) => Promise<any>) | null }} [o] link: it came by a link, whose file
 *   its sender may have made anew;
 *   bring: a preview from a manifest alone has no archive (opened is null): this gets the files when the user imports, saying how far it is, and gives
 *   the archive; its signal stops it when the user leaves
 */
function preview(ctx, body, opened, desc, from, fresh, { link = false, bring = null } = {}) {
  // Nothing in a file proves whose it is, so the user says it; one from their backup place is theirs, but not one that isn't encrypted where this device
  // encrypts its own. Not asked of a plain Share, which is taken as someone else's.
  const vouched = Boolean(from) && (desc.encrypted || !from?.encrypts);
  const own = !vouched && (desc.trips.length || desc.waiting) && (desc.kind === 'everything' || desc.include.history || desc.include.memory || desc.trips.some((/** @type {any} */ trip) => trip.reminders))
    ? checkbox(t`My own backup: Shiori carries on, and my reminders come back`, false) : null;
  const me = desc.hasMe ? checkbox(desc.hasInstructions ? t`Replace my profile, memory and Shiori's instructions with the ones in this file`
    : t`Replace my profile and memory with the ones in this file`, vouched && fresh) : null;
  const settings = desc.hasSettings ? checkbox(t`Replace my settings`, vouched && fresh) : null;
  const plugins = desc.hasPlugins ? checkbox(t`Replace my plugins`, vouched && fresh) : null;
  const keys = desc.hasSecrets ? checkbox(t`Restore API keys (keys already on this device are kept)`, vouched && fresh) : null;
  /** The user's own backup: from their backup place, ticked, or taken for theirs with the profile and memory. */
  const ownFile = () => vouched || (own?.input.checked ?? false) || (me?.input.checked ?? false);
  /** The rows that name reminders, which come only with their own: said again at each tick that decides it. @type {(() => void)[]} */
  const retold = [];
  const retell = () => { for (const again of retold) again(); };
  // Someone else's trip is one the user is going on too, or one to look at: nothing in a file says which, so it is asked once, here. Not of a chat,
  // a finished trip or one a backup of everything has in Archived, nor of their own backup, which comes back as it was.
  const reminds = (/** @type {any} */ trip) => !trip.archived && trip.dated !== false && phaseOf(trip, Date.now()) !== 'past';
  const ahead = desc.trips.filter(reminds);
  // Off where each of them is here only in Archived: a newer file or link of a trip they put away is one more to look at.
  const going = ahead.length && !vouched ? checkbox(plural(ahead.length, "I'm going on this trip: remind me of it", "I'm going on these trips: remind me of them"), !ahead.every((/** @type {any} */ trip) => trip.putAway)) : null;
  if (going) retold.push(() => { going.el.hidden = ownFile(); });
  me?.input.addEventListener('change', retell);
  // On a phone as good as new, the one answer brings the profile, settings, plugins and keys too, as a backup place's restore does.
  own?.input.addEventListener('change', () => {
    for (const box of fresh ? [me, settings, plugins, keys] : []) if (box) box.input.checked = own.input.checked;
    retell();
  });
  /** @type {Record<string, 'new'|'replace'>} */
  const trips = {};
  for (const trip of desc.trips) trips[trip.scope] = 'new';
  /** Whether a trip starts on Replace mine: a link's copy unchanged here, or, from a file, one whose copies here are still as they came in a file. @param {any} trip */
  const starts = (trip) => Boolean(trip.existing) && (link ? !trip.changed : trip.unused);
  // Many chats are one row with one choice: a backup of a year's chats would be hundreds of rows.
  const chats = desc.trips.filter((/** @type {any} */ trip) => trip.dated === false);
  const grouped = chats.length > MANY ? chats : [];
  // The one row's choice: Replace mine when each of those here would start on it.
  const together = grouped.every((/** @type {any} */ c) => !c.existing || starts(c)) ? 'replace' : 'new';
  for (const c of grouped) if (c.existing) trips[c.scope] = together;
  const group = grouped.length ? [h('li', { class: 'card' },
    h('span', { class: 'name', text: plural(grouped.length, '# conversation', '# conversations') }),
    h('span', { class: 'sub', text: size(grouped.reduce((n, /** @type {any} */ c) => n + c.bytes, 0)) }),
    grouped.some((/** @type {any} */ c) => c.existing)
      ? radios(t`You already have some of them`, [['new', t`Add as new ones`], ['replace', t`Replace mine (yours move to Archived)`]], together, (v) => { for (const c of grouped) if (c.existing) trips[c.scope] = /** @type {any} */ (v); })
      : null)] : [];
  /**
   * A link opened again is mostly the sender's newer copy of a trip that came by it, so Import takes its place, unless something was done with it here:
   * the new copy wouldn't have that, and it would go to Archived unnoticed. From a file too, a copy gives way only while it is still as it came (the user's
   * own backup opened again, this time ticked).
   * @param {any} trip
   */
  const card = (trip) => {
    if (starts(trip)) trips[trip.scope] = 'replace';
    const facts = h('span', { class: 'sub' });
    const tell = () => { facts.textContent = [plural(trip.files, '# file', '# files'), size(trip.bytes), trip.history ? t`with history` : null, ownFile() && trip.reminders ? plural(trip.reminders, '# reminder', '# reminders') : null].filter(Boolean).join(' · '); };
    tell();
    if (trip.reminders) retold.push(tell);
    return h('li', { class: 'card' },
      h('span', { class: 'name', text: trip.title }),
      facts,
      trip.existing
        ? radios(t`You already have "${trip.existingTitle}"`, [['new', t`Add as a new one`], ['replace', t`Replace mine (yours moves to Archived)`]], trips[trip.scope], (v) => { trips[trip.scope] = /** @type {any} */ (v); })
        : null,
      trip.changed ? h('span', { class: 'sub', text: t`Yours may have things this file doesn't: photos, changes, talks with Shiori. If you replace it, they stay with your copy in Archived.` }) : null,
      // Of two active copies one is in play (live.js #play), but what the other has at the relay still comes: with one of them in Archived, one reminds.
      trip.existing && reminds(trip) ? h('span', { class: 'sub', text: t`If you keep both, archive the one you won't use. Until then, annai may remind you by either.` }) : null);
  };
  // A backup previewed from its manifest alone (a git place's) can't tell a trip from a chat: more than a few such rows fold under one, so
  // Import isn't under hundreds of rows. Each is there, with its own choice, opened; the fold says how many have one.
  const unknown = desc.trips.filter((/** @type {any} */ trip) => trip.dated === null);
  const folded = unknown.length > MANY ? unknown : [];
  const mine = folded.filter((/** @type {any} */ trip) => trip.existing).length;
  const fold = folded.length ? [h('li', { class: 'card many' }, h('details', {},
    h('summary', {},
      h('span', { class: 'name', text: plural(folded.length, '# trip or conversation', '# trips and conversations') }),
      h('span', { class: 'sub', text: [size(folded.reduce((n, /** @type {any} */ c) => n + c.bytes, 0)), mine ? plural(mine, 'you already have # of them', 'you already have # of them') : null].filter(Boolean).join(' · ') })),
    h('ul', { class: 'cards' }, ...folded.map(card))))] : [];
  const rows = desc.trips.filter((/** @type {any} */ trip) => !grouped.includes(trip) && !folded.includes(trip)).map(card);
  const status = h('p', { class: 'sub', role: 'status' });
  // Leaving this screen any way (Cancel, the crumb, Back, the dock) is a Cancel: the download stops and nothing is imported.
  const leaving = leaveSignal();
  const quit = { signal: leaving.signal, abort: leaving.abort };
  const go = h('button', {
    class: 'btn pri', type: 'button',
    onclick: async () => {
      go.disabled = true;
      status.textContent = t`Reading…`;
      let said = 0;
      try {
        const archive = bring ? await bring((words) => { status.textContent = words; }, quit.signal) : opened;
        quit.signal.throwIfAborted();
        status.textContent = t`Reading…`;
        const ownBackup = ownFile();
        // Only to look at: in Archived nothing of it reminds, speaks or is in play, until they tap Unarchive in its Details.
        const looking = going && !ownBackup && !going.input.checked ? ahead.map((/** @type {any} */ trip) => trip.scope) : [];
        const result = await importArchive(ctx.store, archive, {
          trips, link, looking, mine: ownBackup, me: me?.input.checked ? 'replace' : 'keep', settings: settings?.input.checked ? 'replace' : 'keep',
          plugins: plugins?.input.checked ? 'replace' : 'keep', secrets: keys?.input.checked ?? false, signal: quit.signal,
          // A live region: said at most once a second, so a screen reader doesn't chatter through hundreds of entries.
          onProgress: (done, total) => {
            if (Date.now() - said < 1000 && done < total) return;
            said = Date.now();
            status.textContent = t`Reading ${num(Math.min(done + 1, total))} of ${num(total)}…`;
          },
        });
        // The "Shiori, no trip" row on home is read from `me`, which a replaced one changes, and so is the open conversation's snapshot.
        if (result.me) {
          forgetMeTalked();
          ctx.agent?.forgetSnapshot();
        }
        // Files an older backup had waiting with Shiori go into a conversation of their own, before the results are drawn (timeline stage 7).
        await ctx.moveWaiting().catch((/** @type {unknown} */ e) => console.warn(/* en */ "the files waiting with Shiori couldn't be moved into a conversation", e));
        // This device has taken in that backup: its next backup there builds on it (spec §12.4).
        if (from) await ctx.backups?.accept(from.target, from.remote).catch(() => {});
        // Live mode takes in the trips that came and lets go of those archived (their reminders leave the relay).
        if (result.trips.length || result.archived.length) await ctx.live?.tripsChanged().catch(() => {});
        // The screens' language came with the settings: its device copy is written before the restart.
        if (result.settings) await keepUiFrom(ctx.ws);
        const plugged = (result.settings || result.plugins) && ctx.llm ? pluginsBrought(ctx, result.plugins) : null;
        const titles = desc.trips.map((/** @type {any} */ trip) => trip.title);
        // A preview from the manifest alone couldn't say it: said now, before a key is typed for one.
        const at = result.settings && !desc.serversAt ? serversLine(await serversAt(archive)) : null;
        const whose = async (/** @type {string[]} */ ids) => (ids.length ? keyNames(ctx.plugins, ids) : []);
        // The import is over: nothing is listening for the user's leaving, and one who left in its last step is told by a toast.
        leaving.done();
        toldIfLeft(ctx, quit.signal, titles, from ? (await ctx.backups?.get(from.target).catch(() => null))?.name : null);
        body.replaceChildren(h('div', { class: 'panel' },
          h('p', { role: 'status', text: t`Imported.` }),
          looking.length ? h('p', { class: 'sub', text: plural(looking.length, "It's in Archived, where nothing reminds you of it. If you're going after all, open it and tap Unarchive.", "They're in Archived, where nothing reminds you of them. If you're going on one after all, open it and tap Unarchive.") }) : null,
          // The box was there and left unticked: what was left out, and the way back.
          own && !ownBackup && result.trips.length ? h('p', { class: 'sub', text: plural(result.trips.length,
            "Shiori starts fresh in it, and any reminders set in it stayed in the file. If this is your own backup, open the same file again and tick My own backup.",
            "Shiori starts fresh in them, and any reminders set in them stayed in the file. If this is your own backup, open the same file again and tick My own backup.") }) : null,
          h('div', { class: 'acts' }, ...(result.trips.length > MANY ? [h('a', { class: 'btn pri', href: '#/trips' }, t`Go to Trips`)]
            : result.trips.map((id, i) => h('a', { class: 'btn pri', href: `#/trip/${encodeURIComponent(id)}` }, titles[i] ? t`Open ${titles[i]}` : t`Open it`)))),
          result.archived.length ? h('p', { class: 'sub', text: plural(result.archived.length, '# older copy moved to Archived.', '# older copies moved to Archived.') }) : null,
          result.unpacked.length ? h('p', { class: 'sub', text: plural(result.unpacked.length, 'The new copy has no offline pack until you open it and tap Download under Offline pack.', 'The new copies have no offline pack until you open each and tap Download under Offline pack.') }) : null,
          plugged,
          result.pluginsOff.length ? h('p', { class: 'sub', text: t`Switched off as they arrive: ${list(result.pluginsOff, 'plain')}. Turn on the ones you trust in Plugins.` }) : null,
          at,
          result.keptSecrets.length ? h('p', { class: 'sub', text: keptKeys(result.keptSecrets.length, await whose(result.keptSecrets)) }) : null,
          ...keysToType(await whose(result.droppedSecrets), await whose(result.missingSecrets)).map((text) => h('p', { class: 'sub', text })),
          result.settings || result.plugins ? restartPanel(ctx) : null, // below what is said: a tap on it leaves the screen
          from ? h('p', { class: 'sub', text: t`annai's next backup to that place builds on this one.` }) : null));
      } catch (e) {
        if (quit.signal.aborted) return; // the user is gone: nothing was imported, and there is no one to tell
        explainStorageFull(ctx, e);
        status.textContent = messageOf(e);
        go.disabled = false;
      }
    },
  }, t`Import`);
  const [ago, app] = [relTime(desc.created), desc.app];
  const what = desc.kind === 'everything'
    ? (desc.encrypted ? t`A backup of everything exported ${ago} from annai ${app}, encrypted.` : t`A backup of everything exported ${ago} from annai ${app}.`)
    : desc.encrypted ? t`Exported ${ago} from annai ${app}, encrypted.` : t`Exported ${ago} from annai ${app}.`;
  return h('div', { class: 'panel' },
    h('p', { text: what }),
    from && !vouched ? h('p', { class: 'risk-note', text: t`This backup isn't encrypted, though this device encrypts its backups there. Import it only if you know who made it.` }) : null,
    rows.length + group.length + fold.length ? h('ul', { class: 'cards' }, ...rows, ...group, ...fold) : h('p', { class: 'sub', text: t`There are no trips or conversations in this file.` }),
    h('div', { class: 'checks' }, own?.el ?? null, going?.el ?? null, me?.el ?? null, settings?.el ?? null, plugins?.el ?? null, keys?.el ?? null),
    settings ? serversLine(desc.serversAt) : null,
    h('div', { class: 'acts' }, go, h('a', { class: 'btn', href: leave(from), onclick: () => quit.abort() }, t`Cancel`)),
    status);
}

/**
 * The imported settings and plugins are used from the next start: the sentence, and the button that does it. A restart loads the
 * page again at its address, and this screen has nothing left to open then, so annai goes to Trips first, and starts there, where
 * what came in is. @param {any} ctx
 */
function restartPanel(ctx) {
  const b = h('button', {
    class: 'btn pri', type: 'button',
    onclick: () => {
      b.disabled = true;
      b.textContent = t`Restarting…`;
      ctx.go('#/trips');
      restartAnnai(ctx);
    },
  }, t`Restart annai`);
  return h('div', {}, h('p', { class: 'sub', text: t`Restart annai to use the imported settings and plugins.` }), h('div', { class: 'acts' }, b));
}

/** imported: a third party's plugins came with it, switched off. @param {any} ctx @param {boolean} imported @returns {Promise<{ installed: string[], listed: string[], failed: string[], later: boolean }>} */
const restorePlugins = (ctx, imported) => ctx.llm.restorePlugins({ imported }).catch((/** @type {any} */ e) => ({ installed: [], listed: [], failed: [asSentence(messageOf(e))], later: false }));

/**
 * Installs the plugins the providers that came use, and annai's own the file listed, in the same step (spec §12.3): beside the result, which the user reads
 * meanwhile, as a download can be megabytes on a slow link. Then what came, and Try again for what couldn't. @param {any} ctx @param {boolean} imported
 */
function pluginsBrought(ctx, imported) {
  const el = h('div', {});
  const run = async () => {
    el.replaceChildren(h('p', { class: 'sub', role: 'status', text: t`Installing plugins…` }));
    const g = await restorePlugins(ctx, imported);
    el.replaceChildren(
      ...(g.installed.length ? [h('p', { class: 'sub', text: t`Installed what your providers use: ${list(g.installed, 'plain')}.` })] : []),
      ...(g.listed.length ? [h('p', { class: 'sub', text: t`Installed from annai's catalog: ${list(g.listed, 'plain')}.` })] : []),
      ...(g.failed.length ? [h('p', { class: 'error', role: 'alert', text: sentences(...g.failed, ...(g.later ? [t`annai tries again by itself once it has a connection.`] : [])) }),
        h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', onclick: run }, t`Try again`))] : []));
  };
  run();
  return el;
}

/** The keys an import left as they were: how many, and whose, by the names the screens give them (never a key's id). @param {number} n @param {string[]} names */
function keptKeys(n, names) {
  return names.length ? plural(n, "Kept your own API key for {0}; the one in the file wasn't used.", "Kept your own API keys for {0}; the ones in the file weren't used.", list(names, 'plain'))
    : plural(n, "Kept your own API key; the one in the file wasn't used.", "Kept your own API keys; the ones in the file weren't used.");
}

/** Where a file's servers are, by their addresses. @param {string[] | null} at */
const serversLine = (at) => (at?.length ? h('p', { class: 'sub', text: t`The servers in these settings are at ${list(at)}.` }) : null);

/** Whose keys the user types again, by name: this device's that were for another address, and those that didn't come. @param {string[]} dropped @param {string[]} missing */
export function keysToType(dropped, missing) {
  return [
    dropped.length ? plural(dropped.length, "Your key for {0} was given for another address than the one in this file, so it wasn't kept. If the new address is right, type the key again.",
      "Your keys for {0} were given for other addresses than the ones in this file, so they weren't kept. If the new addresses are right, type the keys again.", list(dropped)) : null,
    missing.length ? plural(missing.length, "Your key for {0} wasn't restored. Type it again.", "Your keys for {0} weren't restored. Type them again.", list(missing)) : null,
  ].filter((x) => x !== null);
}

/** Everything waiting in the share inbox. It stays there until it is added to a trip or opened. @returns {Promise<InboxFile[]>} */
async function inboxFiles() {
  const inbox = await caches.open('annai-inbox');
  /** @type {InboxFile[]} */
  const out = [];
  for (const key of await inbox.keys()) {
    const res = await inbox.match(key);
    if (!res) continue;
    // sw.js names every file it keeps here.
    const name = decodeURIComponent(res.headers.get('X-Annai-Name') ?? '');
    const type = (res.headers.get('Content-Type') || typeForPath(name)).split(';')[0].trim();
    out.push({ key, file: new File([await res.blob()], name, { type }) });
  }
  return out;
}

/**
 * Adds what is left of a share, or of files dropped on annai, to a trip or a conversation (bringIn), then lets go of what was kept: out of
 * `items`, and out of annai's inbox once its calendars are read and Shiori is told. An add that stops partway (no room) leaves only the
 * rest, so an add again, from the share screen, its failure card, Back to the share's address or a reload, keeps, reads and tells nothing twice.
 * @param {any} ctx @param {string} id the trip's or conversation's @param {InboxFile[]} items what is left to add, which this shortens
 * @param {(done: number, total: number) => void} [progress]
 * @returns {Promise<{ kept: InboxFile[], notes: string[], problems: string[], planned: string[], failed?: unknown }>} failed: why the rest wasn't added
 */
export async function addLeft(ctx, id, items, progress) {
  const { kept: count, notes, problems, planned, failed } = await bringIn(ctx, id, items.map((i) => i.file), progress, items.some((i) => i.key));
  const kept = items.splice(0, count);
  const inbox = await caches.open('annai-inbox');
  for (const i of kept) if (i.key) await inbox.delete(i.key);
  return { kept, notes, problems, planned, failed };
}

/**
 * Files shared from another app (Android's share sheet) or dropped on annai: the user sees them,
 * then chooses the trip they belong to (spec §7.3, §12.3). A share can come from any site, so
 * nothing is added before that. An annai file that came with them is named, and opens on its own.
 * @param {any} ctx @param {InboxFile[]} items @param {any[]} trips @param {InboxFile[]} archives
 */
function fileInbox(ctx, items, trips, archives) {
  // What is left to add, as the title, the toasts and the card name it: said once, in bring-in.js, as the trip's own toast says it.
  const words = (/** @type {InboxFile[]} */ these) => addedWords(these.map((i) => i.file));
  const status = h('p', { class: 'sub', role: 'status' });
  // The dated trips, and a new conversation: with chats there could be hundreds of undated ones, and a share opens one of its own.
  /** @type {HTMLButtonElement[]} */
  const buttons = [
    ...trips.filter((trip) => trip.start).map((trip) => h('button', { class: 'btn pri', type: 'button', onclick: () => add(() => trip.id, false) }, t`Add to ${trip.title}`)),
    ...(ctx.chats ? [h('button', { class: 'btn', type: 'button', onclick: () => add(() => ctx.chats.whenReady(), true) }, t`New conversation`)] : []),
  ];
  // A share's files wait in annai's inbox until they are added; dropped ones are only here.
  const shared = items.some((i) => i.key);
  /** @type {string[]} the photos' thumbnails, let go of when they are drawn again and once all is added */
  const urls = [];
  /** The title and the files left to add, drawn again when an add kept some of them and stopped. @returns {HTMLElement[]} */
  function left() {
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
    const photos = items.filter((i) => isPhoto(i.file));
    const others = items.filter((i) => !photos.includes(i));
    const shown = photos.slice(0, 12);
    urls.push(...shown.map((i) => URL.createObjectURL(i.file)));
    return [
      h('h1', { class: 'title', text: t`Add ${words(items).what}` }),
      ...(shown.length ? [h('ul', { class: 'thumbs' }, ...shown.map((i, k) => h('li', {}, h('img', { src: urls[k], alt: i.file.name, decoding: 'async' }))))] : []),
      ...(photos.length > shown.length ? [h('p', { class: 'sub', text: plural(photos.length - shown.length, 'and # more photo', 'and # more photos') })] : []),
      ...(others.length ? [h('ul', { class: 'file-names' }, ...others.map((i) => h('li', {}, h('span', { text: `${i.file.name} · ${size(i.file.size)}` }), sharedText(i.file))))] : []),
    ];
  }
  let drawn = left();
  /** @param {() => string | Promise<string>} which the trip's id @param {boolean} chat a new conversation: it opens, as the + does */
  async function add(which, chat) {
    const here = location.hash; // a screen the traveller goes to while the files are added stands (as composer.js's handOver does)
    for (const b of buttons) b.disabled = true;
    if (shared) adding = screen;
    try {
      const id = await which();
      const { kept, notes, problems, planned, failed } = await addLeft(ctx, id, items, (done, total) => {
        status.textContent = t`Adding ${num(Math.min(done + 1, total))} of ${num(total)}…`;
      });
      if (!failed) {
        for (const url of urls) URL.revokeObjectURL(url);
        if (chat && location.hash === here) updateAppSettings(ctx.ws, { activeTrip: id }).catch(() => {});
        if (location.hash === here) ctx.go(chat ? talkHref(id) : `#/trip/${encodeURIComponent(id)}`);
      }
      // What was kept is said, whatever stopped the rest; the rest is what this screen shows now, and the error says why.
      for (const note of notes) ctx.notices.card({ tone: 'warn', title: t`A photo was kept as it is`, body: note });
      for (const problem of problems) ctx.notices.card({ tone: 'warn', title: t`A calendar file couldn't be read`, body: problem });
      const { what, added } = words(kept);
      if (kept.length) ctx.notices.toast(planned.length ? plural(planned.length, 'Added {0}, and # itinerary item from the calendar', 'Added {0}, and # itinerary items from the calendar', what) : added);
      if (failed) {
        if (kept.length) {
          const now = left();
          drawn[0].before(...now);
          for (const el of drawn) el.remove();
          drawn = now;
        }
        throw failed;
      }
    } catch (e) {
      const full = explainStorageFull(ctx, e);
      status.textContent = messageOf(e);
      for (const b of buttons) b.disabled = false;
      if (!screen.isConnected) {
        for (const url of urls) URL.revokeObjectURL(url); // no one sees these thumbnails now, those drawn again for the rest too
        // They don't see its words either: a card says so, as full storage's does, and a share, still in the inbox, opens again from it.
        if (!full) {
          const { what } = words(items);
          ctx.notices.card({ tone: 'warn', title: t`Adding ${what} failed`, body: messageOf(e), errors: [e],
            actions: shared ? [{ label: t`Add ${what}`, primary: true, run: () => ctx.go('#/import?inbox=1') }] : [] });
        }
      }
    } finally {
      if (adding === screen) adding = null;
    }
  }
  /** On the import screen, as if it had come alone; it leaves the share inbox as it opens. @param {InboxFile} a */
  async function openAnnaiFile(a) {
    if (a.key) await (await caches.open('annai-inbox')).delete(a.key);
    for (const url of urls) URL.revokeObjectURL(url);
    setPendingImport([a.file], { archive: true });
    ctx.go('#/import');
  }
  const screen = h('div', { class: 'screen' },
    // The way out without adding: a share from Android or a dropped file opens here, and nothing else on the screen leads home.
    h('p', { class: 'crumbs' }, crumb('#/trips', t`Trips`)),
    ...drawn,
    // Any site can post to the share target (spec §12.3), so the user is asked to add only their own share.
    shared ? h('p', { class: 'sub', text: t`Add only what you just shared yourself.` }) : null,
    h('div', { class: 'acts' }, ...buttons),
    status,
    ...archives.map((a) => h('div', { class: 'panel' },
      h('p', { text: t`Also here: ${a.file.name}, an annai backup or export. It isn't added with the rest; open it on its own.` }),
      h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', onclick: () => openAnnaiFile(a) }, t`Open it`)))));
  return screen;
}

/** The words of shared text, so the user sees what they would add; nothing for other files. @param {File} file */
function sharedText(file) {
  if (!file.type.startsWith('text/') || file.size > 200_000) return null;
  const el = h('blockquote', { class: 'shared-text' });
  file.text().then((words) => { el.textContent = words.length > 600 ? `${words.slice(0, 600)}…` : words; }).catch(() => {});
  return el;
}

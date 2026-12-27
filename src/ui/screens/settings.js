import { h, t, tc, field, savedField, savedCheck, numberIn, crumb } from '../dom.js';
import { readAppSettings, updateAppSettings } from '../../core/settings.js';
import { photoSettings } from '../../core/photos.js';
import { canEncode } from '../photo-codec.js';
import { eraseDatabase } from '../../core/store-idb.js';
import { sleep } from '../../core/signals.js';
import { AHEAD_MS } from '../../core/push/mirror.js';
import { closeNotifications } from '../push.js';
import { SYS } from '../../core/scopes.js';
import { relTime, size, num, numField, list, sentences } from '../format.js';
import { storageStatus, requestPersist, platform, isStandalone } from '../platform.js';
import { exportPanel } from '../export-panel.js';
import { hasLink } from '../../core/share-link.js';
import { openFileButton } from '../open-file.js';
import { slotEntries } from '../slots.js';
import { warnKept, keptWords } from './provider.js';
import { offeredName } from '../plugin-updates.js';
import { LANGUAGE_WORDS as W } from '../../core/languages.js';

/** @param {string} title @param {...any} children */
const section = (title, ...children) => h('section', { class: 'panel', 'aria-label': title }, h('h2', { class: 'section', text: title }), ...children);

/**
 * Settings' sections in the order a user reaches for them, most often first,
 * Erase last; while an update waits, Updates comes before everything.
 * @param {{ waiting: boolean }} o
 */
export function sectionOrder({ waiting }) {
  return [...(waiting ? ['updates'] : []), 'models', 'voice', 'notifications', 'backup', 'shiori', 'languages', 'photos', 'tools', 'plugins', 'storage',
    ...(waiting ? [] : ['updates']), 'about', 'diagnostics', 'developer', 'experimental', 'erase'];
}

/** What waits, in a line: a new version of annai, plugin updates (named as Updates names them); null when nothing does. @param {boolean} app @param {{ id: string, name: string, url?: string }[]} plugins */
export function waitingWords(app, plugins) {
  return sentences(app ? t`A new version of annai is ready.` : '', plugins.length ? t`Plugin updates are ready: ${list(plugins.map(offeredName), 'plain')}.` : '') || null;
}

/**
 * Backups' line: the kinds of place backed up to automatically, each once (a place is named by its kind, so two WebDAV places are one
 * WebDAV). A place counts once it is set up and its plugin runs, and not while it waits for the user (a newer backup, a large one, a failure
 * only they can mend). null: nothing is said, as installed plugins are still starting, and one that isn't running yet may be in a moment.
 * @param {Pick<import('../../core/backup-targets.js').Target, 'type' | 'name' | 'auto' | 'checked' | 'hold'>[]} places Backups' list
 * @param {(type: string) => unknown} typeOf the running kind of a place; nothing where its plugin isn't running @param {boolean} [starting]
 */
export function backupLine(places, typeOf, starting = false) {
  if (starting && !places.every((p) => typeOf(p.type))) return null;
  const runs = places.filter((p) => typeOf(p.type) && p.auto !== 'off' && p.checked && (!p.hold || (p.hold.kind === 'error' && !p.hold.needsYou)));
  if (runs.length) return t`Backing up automatically to ${list([...new Set(runs.map((p) => String(p.name)))], 'plain')}.`;
  return places.length ? t`Nothing is backed up automatically now. Open Automatic backups to see why.` : t`No automatic backups yet. Add a place to back up to, such as a private GitHub repository.`;
}

/** @param {string} line @param {string} href @param {string} label */
const goTo = (line, href, label) => [h('p', { class: 'sub', text: line }), h('div', { class: 'acts' }, h('a', { class: 'btn', href }, label))];

/** @param {any} ctx */
export async function renderSettings(ctx) {
  const st = await storageStatus();
  const app = await readAppSettings(ctx.ws);
  const exportSlot = h('div', {});
  const places = ctx.backups ? await ctx.backups.list().catch(() => null) : []; // null: the phone refused the read, so Settings says nothing of them
  const backedUp = places && backupLine(places, (type) => ctx.backups?.typeOf(type), ctx.pluginsStarting?.());
  const waits = waitingWords(Boolean(ctx.updates.waiting), await ctx.updates.plugins().catch(() => []));
  /** @type {Record<string, () => Promise<any> | any>} */
  const sections = {
    updates: () => section(t`Updates`,
      h('p', { class: 'sub', text: waits ?? t`annai looks for new versions of itself and its plugins when it starts and when you come back to it. Check now, or see which build is running.` }),
      h('div', { class: 'acts' }, h('a', { class: waits ? /* en */ 'btn pri' : 'btn', href: '#/updates' }, t`Updates`))),
    models: () => section(t`Models`, ...goTo(t`The providers and models Shiori uses, the order each role tries them in, what she has spent and may spend a day, the cache, and when she summarizes.`, '#/models', t`Models`)),
    voice: () => section(tc('screen')`Voice`, ...goTo(t`How Shiori speaks and hears you, with a test for each.`, '#/voice', tc('screen')`Voice`)),
    notifications: () => section(t`Notifications`, ...goTo(t`Reminders while annai is closed, through the push relay, and what it learns.`, '#/notifications', t`Notifications`)),
    backup: () => section(t`Backup`,
      h('p', { class: 'sub', text: app.lastExportAt ? t`Last export ${relTime(app.lastExportAt)}.` : t`No export yet. Export regularly: annai keeps everything on this device.` }),
      backedUp && h('p', { class: 'sub', text: backedUp }),
      h('div', { class: 'acts' }, h('button', {
        class: 'btn', type: 'button',
        onclick: () => exportSlot.replaceChildren(exportPanel(ctx, { kind: 'everything' })),
      }, t`Export everything`), h('a', { class: 'btn', href: '#/backups' }, t`Automatic backups`)),
      exportSlot,
      h('p', { class: 'sub', text: t`An export someone sent you, or a backup to bring back:` }),
      openFileButton(ctx)),
    shiori: () => section(/* en */ 'Shiori', ...goTo(t`How she looks, her personality, and how often she acts on her own.`, '#/shiori', /* en */ 'Shiori')),
    languages: () => section(W.heading, ...goTo(t`annai's screens, distances, the languages you speak, and the one Shiori answers in.`, '#/languages', W.heading)),
    photos: async () => section(t`Photos`, ...(await photoControls(ctx, app))),
    tools: () => section(t`Tools`, ...goTo(t`Switches for every tool Shiori has, web search and fetch, and the Jina key.`, '#/tools', t`Tools`)),
    plugins: async () => [section(t`Plugins`, ...goTo(t`Skills and code plugins: install, update, switch off or remove.`, '#/plugins', t`Manage plugins`)), await pluginPages(ctx)],
    storage: () => section(t`Storage`,
      h('p', { text: st.persisted ? t`The browser won't clear annai's data by itself.` : t`The browser may clear annai's data by itself.` }),
      st.quota ? h('p', { class: 'sub', text: t`Using ${size(st.usage)} of about ${size(st.quota)}.` }) : null,
      st.persisted ? null : h('div', { class: 'acts' }, h('button', {
        class: 'btn', type: 'button',
        onclick: async () => {
          const ok = await requestPersist();
          ctx.notices.toast(ok ? t`Your data is now protected.` : t`The browser didn't agree. Installing annai to your Home Screen usually fixes this.`);
          ctx.render();
        },
      }, t`Protect my data`))),
    about: () => section(t`About`, ...goTo(t`annai ${ctx.version}: its licence, its source, the credits, and how your keys and data are kept.`, '#/about', t`About annai`)),
    diagnostics: () => section(t`Diagnostics`,
      h('p', { class: 'sub', text: t`A report of recent errors and system events, without your files or keys, to paste into a bug report.` }),
      h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', onclick: () => copyDiagnostics(ctx) }, t`Copy diagnostics`))),
    developer: () => section(t`Developer`, ...goTo(t`Try GPS, the replay and the recap with a simulated trip.`, '#/simulate', t`Simulate a trip`)),
    experimental: () => section(t`Experimental`, ...goTo(t`Features still being tried, and developer tools such as Remote trace.`, '#/experimental', t`Experimental`)),
    erase: () => section(t`Erase`, eraseControls(ctx)),
  };
  /** @type {any[]} */
  const drawn = [];
  for (const id of sectionOrder({ waiting: waits !== null })) drawn.push(await sections[id]());
  // A way home of its own: the gear on home is the usual way in, and the top bar is gone (timeline stage 8).
  return h('div', { class: 'screen' }, h('p', { class: 'crumbs' }, crumb('#/trips', t`Trips`)), h('h1', { class: 'title', text: t`Settings` }), ...drawn);
}

/**
 * Settings → Photos (spec §4.8): Keep originals, how photos are encoded when they come in, and how
 * large the copies Shiori is sent may be. Each saves as it changes (§16.1).
 * @param {any} ctx @param {Record<string, any>} app
 */
async function photoControls(ctx, app) {
  const s = photoSettings(app);
  const webp = await canEncode('image/webp');
  const save = (/** @type {Record<string, any>} */ photos) => updateAppSettings(ctx.ws, { photos });
  const keep = savedCheck(t`Keep originals: store photos exactly as taken`, s.keepOriginals, (on) => save({ keepOriginals: on }));
  const formats = (/** @type {HTMLSelectElement} */ x) => (x.value === 'jpeg' ? ['image/jpeg'] : ['image/webp', 'image/jpeg']);
  const formatPick = (/** @type {string} */ id, /** @type {string[]} */ now) => {
    const x = h('select', { id }, h('option', { value: 'webp' }, t`WebP, or JPEG where this browser can't write WebP`), h('option', { value: 'jpeg' }, /* en */ 'JPEG'));
    x.value = now[0] === 'image/jpeg' ? 'jpeg' : 'webp';
    return x;
  };
  const number = (/** @type {string} */ id, /** @type {Record<string, string>} */ more, /** @type {number | null} */ value) =>
    h('input', { id, inputmode: 'decimal', placeholder: t`No limit`, ...more, value: numField(value) });
  const format = formatPick('photo-format', s.ingest.formats);
  const quality = number('photo-quality', { placeholder: '' }, s.ingest.quality);
  const edge = number('photo-edge', { inputmode: 'numeric' }, s.ingest.maxEdge);
  const size = number('photo-size', {}, s.ingest.maxBytes === null ? null : s.ingest.maxBytes / 1_000_000);
  const asMB = (/** @type {number | null} */ b) => (b === null ? '' : numField(Math.round(b / 10_000) / 100));
  const sentEdge = number('photo-sent-edge', { inputmode: 'numeric' }, s.request.maxEdge);
  const sentSize = h('input', { id: 'photo-sent-size', inputmode: 'decimal', placeholder: t`No limit`, value: asMB(s.request.maxBytes) });
  const sentFormat = formatPick('photo-sent-format', s.request.formats);
  const sentQuality = number('photo-sent-quality', { placeholder: '' }, s.request.quality);
  const QUALITY = t`Quality goes from ${num(0.5)} to ${num(1)}.`;
  const EDGE = t`The longest side is a whole number of pixels, at least ${num(256)}. Leave it empty for no limit.`;
  // No limit is saved as 0 (photoSettings).
  const bytesOf = (/** @type {HTMLInputElement} */ x, /** @type {string} */ words) => {
    const mb = numberIn(x, 0.1, Infinity, words);
    return mb === null ? null : Math.round(mb * 1_000_000);
  };
  // A size shown rounded and left as it was keeps its exact value (256 KiB shows as 0.26).
  const sentBytes = () => (sentSize.value.trim() === asMB(s.request.maxBytes) ? s.request.maxBytes : bytesOf(sentSize, t`The largest photo sent is at least ${num(0.1)} MB. Leave it empty for no limit.`));
  return [
    h('p', { class: 'sub', text: sentences(t`annai keeps one copy of each photo you add.`, webp ? t`This browser writes WebP.` : t`This browser can't write WebP, so photos are saved as JPEG.`, t`The originals stay in your phone's photo library.`) }),
    keep.el,
    h('div', { class: 'row' },
      savedField(t`Save photos as`, format, () => formats(format), (f) => save({ ingest: { formats: f } })),
      savedField(t`Quality (${num(0.5)} to ${num(1)})`, quality, () => numberIn(quality, 0.5, 1, QUALITY, { need: true }), (q) => save({ ingest: { quality: q } }))),
    h('div', { class: 'row' },
      savedField(t`Longest side, pixels`, edge, () => numberIn(edge, 256, 65535, EDGE, { whole: true }), (e) => save({ ingest: { maxEdge: e ?? 0 } })),
      savedField(t`Largest file, MB`, size, () => bytesOf(size, t`The largest file is at least ${num(0.1)} MB. Leave it empty for no limit.`), (b) => save({ ingest: { maxBytes: b ?? 0 } }))),
    h('h3', { text: t`Photos for Shiori` }),
    h('p', { class: 'sub', text: t`The copies she is sent, made once and kept with the conversation. A closer look always sends more detail, so small settings stay usable.` }),
    h('div', { class: 'row' },
      savedField(t`Longest side sent, pixels`, sentEdge, () => numberIn(sentEdge, 256, 65535, EDGE, { whole: true }), (e) => save({ request: { maxEdge: e ?? 0 } })),
      savedField(t`Largest photo sent, MB`, sentSize, sentBytes, (b) => save({ request: { maxBytes: b ?? 0 } }))),
    h('div', { class: 'row' },
      savedField(t`Send photos as`, sentFormat, () => formats(sentFormat), (f) => save({ request: { formats: f } })),
      savedField(t`Quality sent (${num(0.5)} to ${num(1)})`, sentQuality, () => numberIn(sentQuality, 0.5, 1, QUALITY, { need: true }), (q) => save({ request: { quality: q } }))),
  ];
}

/** Spec §17 rule 4: a redacted report the user chooses to share. @param {any} ctx */
async function copyDiagnostics(ctx) {
  const events = await ctx.store.tx(['events'], 'readonly', (/** @type {any} */ tx) => tx.listEvents(SYS, { reverse: true, limit: 200 }));
  const report = {
    app: ctx.version, platform: platform(), installed: isStandalone(), userAgent: navigator.userAgent,
    storage: await storageStatus(), at: new Date().toISOString(),
    events: events.map((/** @type {any} */ e) => ({ seq: e.seq, ts: e.ts, type: e.type, actor: e.actor, data: e.data })),
  };
  const textOut = JSON.stringify(report, null, 2);
  try {
    await navigator.clipboard.writeText(textOut);
    ctx.notices.toast(t`Diagnostics copied.`);
  } catch {
    ctx.notices.card({ title: t`Copying didn't work here. Select and copy this report:`, body: textOut.slice(0, 6000) });
  }
}

/** The word typed to erase: the same in every language, so it is never a translation's guess. */
const ERASE = /* en */ 'ERASE';

/** How long Erase waits for what takes a connection, all of it side by side: the providers' deletions, the end of the push subscription, annai's own site. */
const ERASE_WAIT_MS = 10_000;

/** Whether p worked within Erase's wait. @param {Promise<unknown>} p */
async function inTime(p) {
  const over = new AbortController();
  const ok = await Promise.race([p.then(() => true, () => false), sleep(ERASE_WAIT_MS, over.signal).then(() => false)]);
  over.abort();
  return ok;
}

/**
 * Erases what annai keeps on this device, and says what of the traveller's may be left. reminders: this phone's push subscription couldn't be ended,
 * so those waiting at the relay may still show; kept: the turns providers still keep. annai's own program files, with the worker that opens annai
 * offline, stay where its site didn't answer to give them again: they hold nothing of the traveller's, so nothing is said of them.
 * @param {any} ctx @returns {Promise<{ reminders: boolean, kept: Parameters<typeof keptWords>[0] | null }>}
 */
export async function eraseAll(ctx) {
  // A live session closes and is forgotten first: its microphone with it.
  ctx.agent?.hush?.('erase');
  // Live mode stops: as the page goes it would write its record again.
  ctx.live?.dispose?.();
  // Shiori's turns stop, and any microphone closes (a tap's too, as at the Stop); what providers keep is deleted while the keys are here (spec §4.9).
  ctx.agent?.leaving?.();
  ctx.agent?.stop?.();
  ctx.agent?.stopKokoro?.();
  const notified = await ctx.push?.status().then((/** @type {any} */ s) => s.on, () => true);
  const [silent, online] = await Promise.all([
    inTime(Promise.resolve(ctx.push?.erase())),
    inTime(fetch('/shell.json', { cache: 'no-store' }).then((r) => r.json())), // past the worker (sw.js); a page in its place is no JSON
    ctx.llm?.forgetAll?.({ timeoutMs: ERASE_WAIT_MS }).catch(() => {}),
  ]);
  // The ones showing are closed once the subscription has ended, or has been given up on, so that none comes after.
  await inTime(closeNotifications());
  // Counted while the store can still be read.
  const kept = await ctx.llm?.keptCount?.().catch(() => null) ?? null;
  ctx.store.close();
  await eraseDatabase();
  try {
    if (online) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  } catch { /* no worker */ }
  try {
    for (const name of await caches.keys()) if (online || !name.startsWith('annai-shell-')) await caches.delete(name);
  } catch { /* no caches */ }
  // What annai keeps in the browser goes too, a sign-in waiting among it (its verifier), as on a new device; this
  // tab's scroll positions as it goes, after the shell has kept them.
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('annai.')) localStorage.removeItem(k);
  } catch { /* storage blocked */ }
  return { reminders: Boolean(notified) && !silent, kept };
}

/** What Erase couldn't end of the traveller's, in words; '' when nothing is left. @param {Awaited<ReturnType<typeof eraseAll>>} left */
export function leftWords({ reminders, kept }) {
  const days = num(AHEAD_MS / 86_400_000, { style: 'unit', unit: 'day', unitDisplay: 'long' });
  const stays = [
    reminders ? t`Reminders set before may still show here for up to ${days}: to stop them, turn off annai's notifications in this device's settings.` : '',
    kept ? keptWords(kept, false) : '',
  ];
  return stays.some(Boolean) ? sentences(t`Your trips, files, settings and keys are gone from this device.`, ...stays) : '';
}

/** @param {{ block: (msg: Parameters<typeof import('../shell.js').showBlocking>[1]) => Promise<boolean>, [k: string]: any }} ctx */
export function eraseControls(ctx) {
  const input = h('input', { id: 'erase-confirm', autocomplete: 'off', autocapitalize: 'characters' });
  const keptWarn = h('p', { class: 'sub' });
  const status = h('p', { class: 'sub', role: 'status' });
  const go = h('button', {
    class: 'btn danger', type: 'button', disabled: true,
    onclick: async () => {
      go.disabled = true;
      status.textContent = t`Erasing…`;
      const left = leftWords(await eraseAll(ctx));
      addEventListener('pagehide', () => { try { sessionStorage.clear(); } catch { /* storage blocked */ } });
      // No hashchange: nothing may render against the closed store before the reload. annai starts again at
      // its plain start, as on a new device, so the welcome shows again.
      history.replaceState(null, '', location.pathname);
      if (left) await ctx.block({ title: t`Erased`, body: left, action: t`Restart annai` });
      // Not while a tap's sound unlock starts its clip: that deadlocks WebKit on Linux (welcome.spec.js).
      await ctx.voice?.settled();
      location.reload();
    },
  }, t`Erase now`);
  input.addEventListener('input', () => {
    go.disabled = input.value.trim() !== ERASE;
    warnKept(ctx, keptWarn); // what providers keep, counted as Erase is typed (G2)
  });
  // Erase takes annai's note of a link with it, not the link: said first, where there is one.
  const linked = h('p', { class: 'sub', hidden: true, text: t`Links you made go on working: take them back first, under each trip's Export → Link.` });
  hasLink(ctx.store).then((has) => { linked.hidden = !has; }, () => {});
  return h('div', { class: 'screen' },
    h('p', { class: 'sub', text: t`Deletes every trip, file, setting and key on this device. Export a backup first.` }),
    linked,
    keptWarn,
    field(t`Type ${ERASE} to confirm`, input),
    h('div', { class: 'acts' }, go),
    status);
}

/** Settings pages plugins add (spec §16.4), each with its plugin's name; nothing when there are none. @param {any} ctx */
async function pluginPages(ctx) {
  const pages = slotEntries(ctx, 'ui:settings-page');
  if (!pages.length) return null;
  const names = new Map((await ctx.plugins?.describe().catch(() => []) ?? []).map((/** @type {any} */ r) => [r.id, r.name]));
  return section(t`From plugins`, h('ul', { class: 'file-list' }, ...pages.map((e) => h('li', {},
    h('a', { href: `#/plugin-page/${encodeURIComponent(e.pluginId)}/${encodeURIComponent(e.item.id)}`, text: t`${e.item.title} (${names.get(e.pluginId) ?? e.pluginId})` })))));
}

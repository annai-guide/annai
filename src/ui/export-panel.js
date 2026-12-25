import { h, t, field, checkbox, radios, messageOf } from './dom.js';
import { exportArchive, PRESETS, isFullBackup } from '../core/archive.js';
import { recordBackup, callMeOf, ME } from '../core/scopes.js';
import { explainStorageFull } from './storage-full.js';
import { updateAppSettings, readAppSettings } from '../core/settings.js';
import { photoSettings, MAX_CANVAS_PIXELS } from '../core/photos.js';
import { codec } from './photo-codec.js';
import { size, list, sentences } from './format.js';
import { saveFile } from './save.js';

let n = 0;
/**
 * Export choices (spec §12.2). Building and saving are two taps, because the
 * share sheet needs a fresh tap and encrypting can take a few seconds.
 * @param {any} ctx
 * @param {{ kind: 'trip'|'everything', scopes?: string[], title?: string }} what
 */
export function exportPanel(ctx, what) {
  const k = n++;
  const isTrip = what.kind === 'trip';
  const history = checkbox(t`History (every version and the log)`, true);
  const memory = checkbox(t`Memory`, true);
  const photos = checkbox(t`Photos`, true);
  const keys = isTrip ? null : checkbox(t`Include API keys (needs a passphrase)`, false);
  const places = checkbox(t`Include where photos were taken and where you went`, true);
  // Share options (§12.2); who made it goes only when ticked (the timeline design, 'Nickname and "From Mia"').
  const madeBy = checkbox(t`Show who made it`, false);
  places.el.hidden = madeBy.el.hidden = true;
  let mode = 'backup';
  // A Share without places carries no History (archive.js), so the box is greyed out.
  const whyNoHistory = h('p', { id: 'export-no-history', class: 'sub', hidden: true, text: t`History holds where you were, so it needs places.` });
  // History never goes without Memory (archive.js), so with it that box is ticked and greyed out; without it, it is as the traveller left it.
  const whyMemory = h('p', { id: 'export-history-memory', class: 'sub' });
  let memoryWanted = true;
  const syncHistory = () => {
    const off = mode === 'share' && !places.input.checked;
    if (off) history.input.checked = false;
    history.input.disabled = off;
    whyNoHistory.hidden = !off;
    if (off) history.input.setAttribute('aria-describedby', whyNoHistory.id);
    else history.input.removeAttribute('aria-describedby');
    const all = history.input.checked;
    memory.input.checked = all || memoryWanted;
    memory.input.disabled = all;
    whyMemory.hidden = !all;
    // A Share goes to someone else, who is told all History holds; a backup or an export of one's own only why Memory goes with it.
    whyMemory.textContent = mode === 'share' ? t`History holds the whole conversation, what Shiori looked up in your other trips, and every version of her memory, your reminders and who is travelling.`
      : t`History holds every version of her memory, so Memory goes with it.`;
    if (all) memory.input.setAttribute('aria-describedby', whyMemory.id);
    else memory.input.removeAttribute('aria-describedby');
  };
  for (const box of [places, history]) box.input.addEventListener('change', syncHistory);
  memory.input.addEventListener('change', () => { memoryWanted = memory.input.checked; });
  syncHistory();
  const preset = isTrip
    ? radios(t`What to include`, [['backup', t`Backup: everything`], ['share', t`Share: itinerary, bookings, files and notes`]], 'backup', (v) => {
      mode = v;
      const p = PRESETS[/** @type {'backup'|'share'} */ (v)];
      history.input.checked = p.history;
      memoryWanted = p.memory;
      photos.input.checked = p.photos;
      places.el.hidden = madeBy.el.hidden = v !== 'share';
      syncHistory();
    })
    : null;
  const pass1 = h('input', { id: `export-pass-${k}`, type: 'password', autocomplete: 'new-password' });
  const pass2 = h('input', { id: `export-pass2-${k}`, type: 'password', autocomplete: 'new-password' });
  const status = h('p', { class: 'sub', role: 'status' });
  /** @type {{ blob: Blob, filename: string, seqs: Map<string, number>, full: boolean } | null} */
  let built = null;
  const saveBtn = h('button', {
    class: 'btn pri', type: 'button', hidden: true,
    onclick: async () => {
      if (!built) return;
      const how = await saveFile(built.blob, built.filename);
      if (how === 'cancelled') return;
      status.textContent = how === 'shared' ? t`Shared.` : t`Saved to your downloads.`;
      try {
        if (built.full) await recordBackup(ctx.store, built.seqs, Date.now());
        await updateAppSettings(ctx.ws, { lastExportAt: Date.now() });
      } catch (e) {
        // The file is saved either way; only annai's note of it failed (spec §17).
        if (!explainStorageFull(ctx, e)) throw e;
      }
    },
  }, t`Save file`);
  // A change after Build, or while it builds, ends that file's Save file: it holds what the boxes said when Build was tapped.
  let edits = 0;
  const changed = () => {
    edits++;
    saveBtn.hidden = true;
    status.textContent = '';
  };
  const build = h('button', {
    class: 'btn pri', type: 'button',
    onclick: async () => {
      if (pass1.value !== pass2.value) { status.textContent = t`The passphrases don't match.`; return; }
      if (keys?.input.checked && !pass1.value) { status.textContent = t`API keys can only be exported with a passphrase.`; return; }
      const at = edits;
      build.disabled = true;
      saveBtn.hidden = true;
      status.textContent = pass1.value ? t`Building and encrypting. This takes a few seconds…` : t`Building…`;
      try {
        // Settings → Shiori's name as it is now; with none, the file goes without and says so.
        const name = mode === 'share' && madeBy.input.checked ? callMeOf((await ctx.ws.readText(ME, '/profile.md')) ?? '') : '';
        const share = mode === 'share' ? { places: places.input.checked, convert: await photoConverter(ctx), madeBy: name } : undefined;
        const include = { history: history.input.checked, memory: memory.input.checked, photos: photos.input.checked };
        const result = await exportArchive(ctx.store, {
          kind: what.kind, scopes: what.scopes, include,
          secrets: keys?.input.checked ?? false, passphrase: pass1.value || undefined, app: ctx.version, share,
        });
        if (at !== edits) return;
        built = { ...result, full: isFullBackup(include, Boolean(share)) };
        const left = result.skipped.length ? t`Left out, because this browser can't remove where they were taken: ${list(result.skipped, 'plain')}.` : '';
        // The name the file carries, or that it carries none, before it goes.
        const who = share && madeBy.input.checked ? (name ? t`It says it's from ${name}.` : t`It doesn't say who made it: Settings → Shiori has no name for you.`) : '';
        status.textContent = sentences(t`Ready: ${result.filename} (${size(result.blob.size)}). Tap Save file.`, left, who);
        saveBtn.hidden = false;
        saveBtn.focus();
      } catch (e) {
        status.textContent = messageOf(e);
      } finally {
        build.disabled = false;
      }
    },
  }, t`Build file`);
  return h('section', { class: 'panel', 'aria-label': t`Export`, oninput: changed },
    h('h2', { class: 'section', text: isTrip ? t`Export ${what.title}` : t`Export everything` }),
    preset,
    h('div', { class: 'checks' }, history.el, whyNoHistory, whyMemory, memory.el, photos.el, places.el, madeBy.el, keys?.el ?? null),
    h('div', { class: 'row' }, field(t`Passphrase (optional)`, pass1), field(t`Repeat passphrase`, pass2)),
    h('p', { class: 'sub', text: t`With a passphrase, the file is encrypted. Without it, anyone with the file can read it.` }),
    h('div', { class: 'acts' }, build, saveBtn),
    status);
}

/** Encodes a photo for a Share with the ingest settings (§12.2). @param {any} ctx */
async function photoConverter(ctx) {
  const s = photoSettings(await readAppSettings(ctx.ws)).ingest;
  return (/** @type {{ type: string }} */ file, /** @type {Uint8Array} */ data) =>
    codec.encode(new Blob([/** @type {BlobPart} */ (data)], { type: file.type }), { ...s, maxPixels: MAX_CANVAS_PIXELS });
}

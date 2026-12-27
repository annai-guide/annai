import { exportArchive, checkManifest, PRESETS, archiveWords, ARCHIVE_CODES } from './archive.js';
import { answerWords, ANSWER_CODES } from './answer.js';
import { recordBackup, SYS } from './scopes.js';
import { logEvent } from './events.js';
import { withoutSecrets, withoutSecretsIn, shownWithoutSecrets } from './agent/net.js';
import { isPluginBug } from './plugins.js';
import { storageTypes, TargetError, NEEDS_YOU, backupFileName } from './storage-types.js';
import { listTargets, getTarget, getTargetAndSecret, addTarget, setTarget, removeTarget, deviceId, targetSecret } from './backup-targets.js';
import { t, lang } from './l10n.js';
import { OFFICIAL_NAMES, STORAGE_NAMES } from './official-names.js';
import { officialName, pluginName } from './llm/official.js';
import { sentences, size } from './intl.js';
import { thrownWords } from './errors.js';
import { aborted } from './signals.js';

/**
 * Backups to the places this device backs up to (spec §12.4); a storage type moves them. Single writer: a place whose newest backup is
 * neither the one this device builds on nor one it made waits until the user chooses: import it as a copy, or back up over it.
 * @typedef {import('./types.js').Store} Store
 * @typedef {import('./workspace.js').Workspace} Workspace
 * @typedef {import('./registry.js').Registry} Registry
 * @typedef {import('./backup-targets.js').Target} Target
 * @typedef {Target & { secret: Record<string, string> }} Place a place with what it signs in with
 * @typedef {import('./backup-targets.js').RemoteBackup} RemoteBackup
 * @typedef {import('./backup-targets.js').Hold} Hold
 * @typedef {import('./backup-targets.js').Auto} Auto
 * @typedef {import('./storage-types.js').StorageType} StorageType
 * @typedef {import('./storage-types.js').TargetContext} TargetContext
 * @typedef {import('./storage-types.js').Progress} Progress
 * @typedef {ReturnType<typeof createBackups>} Backups
 * @typedef {{ code: 'plugin-off' | 'passphrase' | 'offline' | 'large' | 'newer' | 'late', type?: string, noun?: string, bytes?: number }
 *   | import('./answer.js').AnswerSaid | import('./archive.js').ArchiveSaid} Said
 *   one of annai's own errors, as data (a hold keeps it): backup's own (type: the place's kind; noun: this device's; bytes: the upload's
 *   size), a server's (answer.js) or an export's (archive.js)
 */

/**
 * One of annai's own backup errors in the screens' words, made from its data, when thrown and again when a hold that keeps it is shown.
 * null for a code this annai doesn't know (a later one's): the hold's English is shown then, as for one from before holds said what they were.
 * @param {Said} s @param {string} [place] the place's name as the screens show it (its kind's, kindNames); else its type
 * @returns {string | null}
 */
export function backupWords(s, place) {
  const name = place ?? ('type' in s ? s.type : '');
  if (ANSWER_CODES.has(s.code)) return sentences(answerWords(/** @type {import('./answer.js').AnswerSaid} */ (s)), t`annai tries again later.`);
  if (ARCHIVE_CODES.has(s.code)) return archiveWords(/** @type {import('./archive.js').ArchiveSaid} */ (s));
  if (s.code === 'plugin-off') return t`The plugin for ${name} isn't running. Open this backup place in Settings → Backups to turn it on.`;
  if (s.code === 'passphrase') return t`Type the passphrase for the encrypted backups at ${name}, then save.`;
  if (s.code === 'large') return t`This backup would upload ${size(s.bytes ?? 0)}.`;
  if (s.code === 'newer') return t`There is a newer backup at ${name}.`;
  if (s.code === 'late') return sentences(t`An earlier backup from this device arrived at ${name} while this one was on its way, so this one didn't go.`, t`annai tries again later.`);
  if (s.code !== 'offline') return null;
  if (s.noun === 'phone') return t`This phone is offline, so annai couldn't reach this place.`;
  if (s.noun === 'iPad') return t`This iPad is offline, so annai couldn't reach this place.`;
  if (s.noun === 'computer') return t`This computer is offline, so annai couldn't reach this place.`;
  return t`This device is offline, so annai couldn't reach this place.`;
}

/**
 * A kind of backup place by name (no place has a name of its own): shown for the screens, english for the log. From the running plugin;
 * else the installed plugin that provides it; else annai's own kind's, from its catalog's words once read; else its type.
 * @param {Registry} registry @param {import('./plugins.js').PluginHost | null} plugins @param {string} type
 * @returns {Promise<{ shown: string, english: string }>}
 */
export async function kindNames(registry, plugins, type) {
  const state = (await plugins?.installed()) ?? {};
  const gives = (/** @type {any} */ p) => [p?.provides?.['storage-type']].flat().includes(type);
  const id = Object.keys(state).find((x) => gives(state[x])); // provides, kept with each record (filled in at start for one from before)
  const s = id ? state[id] : null;
  const english = /** @type {Record<string, string>} */ (STORAGE_NAMES)[type] ?? s?.name ?? type;
  const running = storageTypes(registry).get(type)?.name;
  if (running) return { shown: running, english };
  if (id && s) return { shown: await pluginName(/** @type {any} */ (plugins), s, id, s.name), english };
  const own = /** @type {Record<string, string>} */ (OFFICIAL_NAMES['storage-type'])[type];
  return { shown: own ? officialName(own, english) : type, english };
}

/**
 * Why backups to a place stopped, as a screen says it: from what the hold keeps where annai wrote it; a plugin's own words when they were
 * kept in the screens' language (a backup can bring the hold to a device in another); else the words as they were written.
 * @param {{ message: string, said?: Said | null, offline?: boolean, shown?: string, lang?: string }} h
 * @param {string} [place] the place's name as the screens show it (Backups' list and get)
 */
export function holdWords(h, place) {
  const why = (h.said ? backupWords(h.said, place) : null) ?? (h.shown && h.lang === lang() ? h.shown : h.message);
  return h.offline ? sentences(why, t`annai tries again once it's back online.`) : why;
}

/**
 * Whether a try failed because the place gave no answer, or not all of one: the link's failure, not the place's (hold). A plugin that says so in words of
 * its own marks its error noAnswer. @param {TargetError & { said?: Said }} e
 */
const unanswered = (e) => Boolean(e.noAnswer) || ['unreachable', 'cut', 'quiet'].includes(e.said?.code ?? '');

/** @returns {DOMException} */
const stopped = () => /* en */ new DOMException('The backup was stopped.', 'AbortError');

/**
 * One of annai's own errors, by the shown rule: its English for the log and the hold (message), the screens' words (shown), and what
 * it was (said). @param {ConstructorParameters<typeof TargetError>[0]} kind @param {string} en @param {Said} said
 * @param {ConstructorParameters<typeof TargetError>[2]} [extra]
 */
const own = (kind, en, said, extra) => Object.assign(new TargetError(kind, en, extra), { shown: backupWords(said) ?? en, said });

/** The newest time of each device's backups in a listing, by that device's own clock. @param {RemoteBackup[]} listed @returns {Record<string, number>} */
function knownOf(listed) {
  /** @type {Record<string, number>} */
  const out = Object.create(null);
  for (const b of listed) out[b.device ?? ''] = Math.max(out[b.device ?? ''] ?? 0, b.at);
  return out;
}

/**
 * The newest backup another device made after the one this device builds on, or null (single writer). Each listed is checked against the
 * newest of its device's seen here (last.known), by that device's clock: one behind is still seen, one never seen is newer. An older
 * record knows its base's time.
 * @param {RemoteBackup[]} listed newest first @param {import('./backup-targets.js').LastBackup | null | undefined} last
 * @param {string} me @param {{ remote: RemoteBackup, known?: Record<string, number> } | null} [over] the hold the user backs
 *   up over, which covers every device listed with it
 */
function newerOf(listed, last, me, over = null) {
  const on = over?.remote ?? last;
  /** @type {Record<string, number>} */
  const known = Object.assign(Object.create(null), last?.known);
  if (over) for (const [d, at] of [...Object.entries(over.known ?? {}), [over.remote.device ?? '', over.remote.at]]) known[d] = Math.max(known[d] ?? 0, Number(at) || 0);
  const unknown = last && !last.known ? on?.at ?? -1 : -1;
  return listed.find((b) => b.device !== me && b.id !== on?.id && b.at > (known[b.device ?? ''] ?? unknown)) ?? null;
}

/** How long annai waits after the count-th failure in a row before trying a place again: 15 minutes, doubling up to 6 hours. @param {number} count */
export function retryDelay(count) {
  return Math.min(15 * 60_000 * 2 ** Math.max(0, count - 1), 6 * 3_600_000);
}

/**
 * @param {{ store: Store, ws: Workspace, registry: Registry, plugins?: import('./plugins.js').PluginHost | null, app: string, label: string, noun?: string,
 *   ensure?: (type: string, o?: { keepOff?: boolean }) => Promise<void>, now?: () => number, online?: () => boolean }} deps
 *   plugins: the plugin host, which names a place whose plugin is installed but not running (kindNames);
 *   label: what this device is called in its backups ("iPhone"); noun: what the user calls it ("phone");
 *   ensure: makes a kind of place available, installing its plugin (spec §5.3); keepOff: one the user turned off stays off;
 *   online: whether the browser says this device has a connection
 */
export function createBackups({ store, ws, registry, plugins = null, app, label, noun = 'device', ensure = async () => {}, now = () => Date.now(), online = () => true }) {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  /** @type {Map<string, Progress & { stop: AbortController, reason: 'auto' | 'user' | 'download' }>} */
  const running = new Map();
  /** When the traveller last stopped a backup to a place (stoppedLately), in memory alone. @type {Map<string, number>} */
  const stoppedAt = new Map();
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();

  const emit = () => {
    for (const fn of listeners) {
      try {
        fn();
      } catch (e) {
        console.warn(/* en */ 'a backup listener failed', e);
      }
    }
  };
  /** One backup or download at a time. @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  const serial = (fn) => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  };
  /** @param {string} type @param {Record<string, any>} data */
  const log = (type, data) => logEvent(store, SYS, { type, actor: 'system', data }).catch(() => {});
  /** @param {string} type */
  const typeOf = (type) => storageTypes(registry).get(type);
  /** Whether a place keeps whole archive files. @param {Target} rec */
  const whole = (rec) => typeOf(rec.type)?.stores === 'file';

  /** A place as Backups shows it: named by its kind (kindNames). A name an annai from before stored is never read. @param {Target} rec */
  const named = async (rec) => ({ ...rec, name: (await kindNames(registry, plugins, rec.type)).shown });
  /**
   * One of annai's own errors about a place: its English names the place's kind in English; said keeps only its type, never the
   * screens' words; shown names it as the screens do.
   * @param {Target} rec @param {ConstructorParameters<typeof TargetError>[0]} kind @param {(name: string) => string} en @param {Said} said
   * @param {ConstructorParameters<typeof TargetError>[2]} [extra]
   */
  const about = async (rec, kind, en, said, extra) => {
    const kept = /** @type {Said} */ ({ ...said, type: rec.type });
    const { shown, english } = await kindNames(registry, plugins, rec.type);
    return Object.assign(own(kind, en(english), kept, extra), { shown: backupWords(kept, shown) ?? en(english) });
  };

  /** The place as stored, with what it signs in with, as one moment has them: what a backup or a look starts with, it ends with. @param {string} id */
  async function target(id) {
    const rec = await getTargetAndSecret(ws, id);
    if (!rec) throw Object.assign(new TargetError('missing', /* en */ "That backup place was removed."), { shown: t`That backup place was removed.` });
    return rec;
  }

  /**
   * The error as annai shows and keeps it: a TargetError without any secret annai keeps (spec §9.9), and
   * the choices a place offers (fields left empty) only as settings of its own fields; none when the keys can't be read to check them.
   * @param {unknown} e @param {Target} [rec] @returns {Promise<TargetError>}
   */
  async function clean(e, rec) {
    const te = e instanceof TargetError ? e : null;
    const message = await withoutSecrets(store, thrownWords(e));
    const choices = rec && Array.isArray(te?.choices)
      ? await withoutSecretsIn(store, te.choices.slice(0, 20).map((c) => ({ label: String(c?.label ?? '').slice(0, 200), config: settingsOf(rec, c?.config) })), { strict: true })
        .catch(() => undefined)
      : undefined;
    const cleaned = new TargetError(te?.kind ?? (/** @type {any} */ (e)?.kind === 'redirect' ? 'setup' : 'other'), message, { remote: te?.remote, bytes: te?.bytes, retryAt: te?.retryAt, noAnswer: te?.noAnswer, ...(choices ? { choices } : {}) });
    // The screens' words and what it was go with it (annai's own errors, an archive's): message stays the English the log keeps.
    const { said } = /** @type {any} */ (e) ?? {};
    const shown = /** @type {any} */ (e)?.shown ?? (said ? backupWords(said) ?? undefined : undefined);
    return Object.assign(cleaned, { ...(typeof shown === 'string' ? { shown: await shownWithoutSecrets(store, shown) } : {}), ...(said ? { said } : {}) });
  }

  /** What a place filled in for fields left empty, or offers: text values of its own fields. @param {Target} rec @param {unknown} config @returns {Record<string, string>} */
  function settingsOf(rec, config) {
    const keys = new Set((typeOf(rec.type)?.fields ?? []).map((f) => f.key));
    /** @type {Record<string, string>} */
    const out = {};
    if (config && typeof config === 'object') for (const [k, v] of Object.entries(config)) if (keys.has(k) && typeof v === 'string' && v.length <= 200) out[k] = v;
    return out;
  }

  /**
   * A backup a place listed, as annai keeps and shows it: only what it needs, and no secret, since
   * its words come from the place (a commit message, a file name). When the keys can't be read, it rejects: its id and
   * device are what annai builds on, restores by and tells another device's backups by, so a note can't stand in for them.
   * @param {any} r @returns {Promise<RemoteBackup>}
   */
  async function keptRemote(r) {
    return withoutSecretsIn(store, {
      id: String(r?.id ?? ''), at: Number.isFinite(r?.at) ? r.at : 0,
      ...(typeof r?.device === 'string' ? { device: r.device.slice(0, 64) } : {}),
      ...(typeof r?.label === 'string' ? { label: r.label.slice(0, 40) } : {}),
      ...(typeof r?.encrypted === 'boolean' ? { encrypted: r.encrypted } : {}),
    }, { strict: true });
  }

  /**
   * Calls a place's type. A bug in its code counts against its plugin (spec §5.5); every other
   * error comes back clean. signal: the traveller's stop, or a restore that goes first, which ends the call at once, whatever the plugin still waits on:
   * the backups behind it wait for this call, not for the plugin to notice.
   * @template T @param {Place} rec @param {string} what @param {(t: StorageType, c: TargetContext) => Promise<T>} fn @param {AbortSignal} [signal] @returns {Promise<T>}
   */
  async function call(rec, what, fn, signal) {
    const type = typeOf(rec.type);
    if (!type) throw await about(rec, 'setup', (name) => /* en */ `The plugin for ${name} isn't running.`, { code: 'plugin-off' });
    // Offline, no place answers, whatever it would guess why (browser access, its address): said so, and tried again once back.
    const offline = () => own('other', /* en */ `This ${noun} is offline.`, { code: 'offline', noun }, { retryAt: now() });
    if (!online()) throw offline();
    const by = registry.owner('storage-type', type.type)?.pluginId; // the plugin that registered it, never a field it carries
    try {
      const id = await deviceId(ws);
      signal?.throwIfAborted();
      const got = await Promise.race([fn(type, { config: { ...rec.config }, secret: { ...rec.secret }, device: { id, label }, app }), aborted(signal)]);
      if (by) registry.succeeded(by); // the place's call returned: its plugin's run of failures is over
      return got;
    } catch (e) {
      // A stop is a stop, in annai's own words: whatever the plugin's error said may hold a secret. It is told by the signal, never by an error's name.
      if (signal?.aborted) throw stopped();
      if (!online()) throw offline();
      const cleaned = await clean(e, rec);
      // A bug counts against the plugin (spec §5.5), told without any secret its message echoed.
      if (isPluginBug(e) && by) registry.fail(by, /* en */ `backup ${what}`, cleaned);
      throw cleaned;
    }
  }

  /**
   * Notes why automatic backups to a place now wait, and returns the error. sent: a whole file was on its way there.
   * @param {Target} rec @param {TargetError} e @param {boolean} [sent]
   */
  async function hold(rec, e, sent = false) {
    const at = now();
    /** @type {Hold} */
    let h;
    if (e.kind === 'newer') {
      const known = /** @type {any} */ (e).known;
      h = { kind: 'newer', remote: await keptRemote(e.remote ?? { id: '', at }), ...(known ? { known } : {}) };
    }
    else if (e.kind === 'large') h = { kind: 'large', bytes: e.bytes ?? 0, at };
    else {
      // What the place answered counts, and waits longer each time, and so does a whole file that was on its way, whatever became of it: each try
      // sends all of it again, over mobile data perhaps, and it may be the place's own limit that no page can read. Any other failure of the link's
      // doesn't count (this device offline, no answer from the place), nor a change while the backup was built ('changed') or an earlier one of
      // this device's arriving under it ('late'): the count stays, and the next try comes after the first wait.
      const was = rec.hold?.kind === 'error' ? rec.hold.count : 0;
      const { said, shown } = /** @type {any} */ (e);
      const theirs = online() && said?.code !== 'changed' && said?.code !== 'late' && (sent || !unanswered(e));
      const count = theirs ? was + 1 : was;
      h = { kind: 'error', message: e.message, said: said ?? null, ...(online() ? {} : { offline: true }), at, count, retryAt: e.retryAt ?? at + retryDelay(theirs ? count : 1), needsYou: NEEDS_YOU.has(e.kind),
        // A place's plugin's own words (annai's own say what they were), kept with their language: a screen in another shows its English.
        ...(!said && typeof shown === 'string' && shown !== e.message ? { shown, lang: lang() } : {}) };
    }
    await setTarget(ws, rec.id, { hold: h }).catch(() => {});
    if (h.kind === 'newer') await log('backup.newer', { target: rec.id, type: rec.type, remote: h.remote });
    else await log('backup.error', { target: rec.id, type: rec.type, kind: e.kind, message: e.message, ...(h.kind === 'large' ? { bytes: h.bytes } : {}) });
    return e;
  }

  /** What a place lists, as annai keeps it. @param {Place} rec @param {AbortSignal} [signal] */
  async function listed(rec, signal) {
    const got = await call(rec, 'list', (t, c) => t.list(c), signal);
    return Promise.all((Array.isArray(got) ? got : []).map(keptRemote));
  }

  /**
   * Before a whole file is built: every backup the place lists (single writer). A newer one is held with what was listed with it. A git place checks
   * this in its own put. A link that is down ends the try here, before this phone has put everything on it into an archive for nothing.
   * @param {Place} rec @param {Extract<Hold, { kind: 'newer' }> | null} over @param {string} me @param {AbortSignal} signal
   */
  async function beforeFile(rec, over, me, signal) {
    const there = await listed(rec, signal);
    const newer = newerOf(there, rec.last, me, over);
    if (newer) throw Object.assign(await about(rec, 'newer', (name) => /* en */ `There is a newer backup at ${name}.`, { code: 'newer' }, { remote: newer }), { known: knownOf(there) });
    return there;
  }

  /**
   * Keeps the last few backups this device made at a whole-file place, deleting older ones;
   * another device's are never touched. A server may keep what came of a broken upload and list it as a whole file (rclone 1.71's WebDAV does,
   * 2026-12-26). annai writes down the name of each file it sends (backup.send) and of each a place accepted (backup): one of this device's own
   * that was sent and never accepted is such a half. It doesn't count, and is deleted, at every clean-up until it is gone. Nothing else is taken
   * for one, as a log that lacks an entry says nothing: a storage gone back to an earlier day lacks its newest ones. A failure here is logged,
   * and the backup still counts.
   * @param {Place} rec as it was before the backup just made @param {string} me @param {RemoteBackup[]} there what the place listed before the
   *   one just made, which is the newest whatever a clock that was wrong dated another @param {AbortSignal} signal
   */
  async function keepLast(rec, me, there, signal) {
    if (typeof typeOf(rec.type)?.delete !== 'function') return;
    try {
      // Of every place, one removed since among them (a listed id is a file's name). rec.last too, whose entry the phone may have refused.
      const entries = await store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['backup', 'backup.send'] }));
      const sent = new Set(entries.filter((e) => e.type === 'backup.send').map((e) => e.data?.name));
      // An entry from before backup.send has no name, and none of its files was written down as sent.
      const accepted = new Set([...entries.filter((e) => e.type === 'backup').map((e) => e.data?.name), rec.last?.id]);
      const half = (/** @type {RemoteBackup} */ x) => sent.has(x.id) && !accepted.has(x.id);
      const mine = there.filter((x) => x.device === me).sort((x, y) => y.at - x.at);
      for (const b of [...mine.filter(half), ...mine.filter((x) => !half(x)).slice(Math.max(1, rec.keep ?? 3) - 1)]) {
        await call(rec, 'delete', (t, c) => /** @type {NonNullable<StorageType['delete']>} */ (t.delete)(c, b.id), signal);
        await log('backup.prune', { target: rec.id, type: rec.type, backup: b.id });
      }
    } catch (e) {
      if (signal.aborted) return; // a Stop, or a restore that goes first: nothing failed, and the next backup cleans up
      await log('backup.error', { target: rec.id, type: rec.type, kind: 'prune', message: (await clean(e)).message });
    }
  }

  /** @param {string} id @param {{ over?: boolean, maxUpload?: number, reason?: 'auto' | 'user' }} o */
  async function backUpNow(id, { over = false, maxUpload = Infinity, reason = 'user' }) {
    const rec = await target(id);
    const stop = new AbortController();
    running.set(id, { phase: 'building', done: 0, total: 0, stop, reason });
    emit();
    const started = now();
    let sent = false;
    try {
      const overHold = over && rec.hold?.kind === 'newer' ? rec.hold : null;
      const base = overHold?.remote.id ?? rec.last?.id ?? null;
      const file = whole(rec);
      const me = await deviceId(ws);
      // A whole-file place may keep its backups encrypted, with the API keys when the user chose (spec §12.2).
      const passphrase = file && rec.encrypt ? rec.secret.passphrase : undefined;
      if (file && rec.encrypt && !passphrase) throw await about(rec, 'setup', (name) => /* en */ `The passphrase for the encrypted backups at ${name} isn't saved.`, { code: 'passphrase' });
      const there = file ? await beforeFile(rec, overHold, me, stop.signal) : null;
      const built = await exportArchive(store, {
        kind: 'everything', include: { ...PRESETS.backup }, app, now: Date.now(), ...(passphrase ? { passphrase, secrets: Boolean(rec.keys) } : {}),
      });
      const name = file ? backupFileName({ at: built.manifest.created, label, device: me, encrypted: Boolean(passphrase) }) : built.filename;
      const bytes = built.blob.size;
      if (file && bytes > maxUpload) throw own('large', /* en */ `This backup would upload ${bytes} bytes.`, { code: 'large', bytes }, { bytes });
      sent = file;
      // Written down before a byte of it goes: keepLast tells what a broken upload left by it.
      if (file) await log('backup.send', { target: id, type: rec.type, name });
      const result = await call(rec, 'put', (t, c) => t.put(c, { blob: built.blob, name, manifest: built.manifest }, {
        base, maxUpload, signal: stop.signal,
        onProgress: (p) => {
          if (running.get(id)?.stop !== stop) return; // a plugin that goes on after a stop
          running.set(id, { ...p, stop, reason });
          emit();
        },
      }), stop.signal);
      const at = Number.isFinite(result?.at) ? result.at : now();
      const made = await keptRemote({ id: result?.id, at });
      await recordBackup(store, built.seqs, at);
      await setTarget(ws, id, { last: { id: made.id, at, seqs: Object.fromEntries(built.seqs), bytes: built.blob.size, ...(there ? { known: knownOf(there) } : {}) }, hold: null });
      await log('backup', { target: id, type: rec.type, reason, backup: made.id, ...(file ? { name } : {}), files: Number.isFinite(result?.files) ? result.files : null, uploaded: Number.isFinite(result?.uploaded) ? result.uploaded : built.blob.size, ms: now() - started });
      if (there) await keepLast(rec, me, there, stop.signal);
      return result;
    } catch (e) {
      if (stop.signal.aborted) throw stopped();
      let why = e instanceof TargetError ? e : await clean(e);
      // A newer backup that this device made is no other device's: an upload that a plugin didn't let go of when it was stopped, or when a
      // restore went first (GitHub's 0.3.4 hands the stop to only some of its requests), arrived while this one was on its way. The next try
      // finds it as its own, and builds on it.
      if (why.kind === 'newer' && why.remote?.device === await deviceId(ws)) {
        why = await about(rec, 'other', (name) => /* en */ `An earlier backup from this device arrived at ${name} while this one was on its way, so this one didn't go.`, { code: 'late' });
      }
      throw await hold(rec, why, sent);
    } finally {
      running.delete(id);
      emit();
    }
  }

  return {
    label,
    noun,
    /** Every place this device backs up to, oldest first. */
    list: async () => Promise.all((await listTargets(ws)).map(named)),
    /** @param {string} id */
    get: async (id) => {
      const rec = await getTarget(ws, id);
      return rec && named(rec);
    },
    typeOf,
    types: () => [...storageTypes(registry).values()],

    /**
     * Adds a place of a kind, installing its plugin when needed (spec §5.3). A plugin the user turned off stays off, and the words say
     * so: the place's Turn it on is the tap for that.
     * @param {string} type @returns {Promise<string>}
     */
    async add(type) {
      try {
        await ensure(type, { keepOff: true });
      } catch (e) {
        throw await clean(e);
      }
      const kind = typeOf(type);
      if (!kind) throw Object.assign(new TargetError('setup', /* en */ "annai couldn't start the plugin for this kind of backup place. Try again."), { shown: t`annai couldn't start the plugin for this kind of backup place. Try again.` });
      const id = await addTarget(ws, { type });
      emit();
      return id;
    },

    /**
     * Changes a place. Changing where it is or how it signs in means it must pass a test again
     * before automatic backups use it; a passphrase for its encrypted backups doesn't.
     * @param {string} id
     * @param {{ config?: Record<string, string>, secret?: Record<string, string>, auto?: Auto, mobileData?: boolean,
     *   encrypt?: boolean, keys?: boolean, keep?: number, passphrase?: string, askAbove?: number | null }} c
     *   askAbove: bytes an automatic backup may upload without asking where the browser can't name the connection; null for no limit
     */
    async update(id, { config, secret, auto, mobileData, encrypt, keys, keep, passphrase, askAbove }) {
      const rec = await target(id);
      if (askAbove !== undefined && askAbove !== null && !(Number.isFinite(askAbove) && askAbove >= 0)) {
        throw Object.assign(new TargetError('setup', /* en */ "Type a number of megabytes, or leave it empty for no limit."), { shown: t`Type a number of megabytes, or leave it empty for no limit.` });
      }
      // An address with a user name and password in it would keep them in the place's record.
      for (const v of Object.values(config ?? {})) {
        /** @type {URL | null} */
        let u = null;
        try {
          u = new URL(String(v));
        } catch {
          // not an address
        }
        if (u && (u.username || u.password)) throw Object.assign(new TargetError('setup', /* en */ "Put the user name and the password in their own fields, not in the address."), { shown: t`Put the user name and the password in their own fields, not in the address.` });
      }
      // The place's screen sends every field with Save and test: only one that changed asks for a new test.
      const moved = Object.entries(config ?? {}).some(([k, v]) => v !== (rec.config[k] ?? '')) || Object.entries(secret ?? {}).some(([k, v]) => v !== (rec.secret[k] ?? ''));
      const encrypting = encrypt ?? rec.encrypt ?? false;
      const withKeys = encrypt === false ? false : keys ?? rec.keys ?? false;
      // Checked before anything is kept: a change that fails keeps no new sign-in or passphrase.
      if (encrypt !== undefined || keys !== undefined || passphrase !== undefined) {
        const hasPassphrase = passphrase !== undefined ? Boolean(passphrase) : Boolean(rec.secret.passphrase);
        if (encrypting && !hasPassphrase) throw Object.assign(new TargetError('setup', /* en */ "Type a passphrase for the encrypted backups, then save."), { shown: t`Type a passphrase for the encrypted backups, then save.` });
        if (withKeys && !encrypting) throw Object.assign(new TargetError('setup', /* en */ 'API keys go only in encrypted backups: tick "Encrypt backups with a passphrase" first.'), { shown: t`API keys go only in encrypted backups: tick "Encrypt backups with a passphrase" first.` });
      }
      await setTarget(ws, id, {
        ...(config ? { config: { ...rec.config, ...config } } : {}),
        ...(auto ? { auto } : {}),
        ...(mobileData === undefined ? {} : { mobileData }),
        ...(askAbove === undefined ? {} : { askAbove: askAbove === null ? null : Math.round(askAbove) }),
        ...(encrypt === undefined && keys === undefined ? {} : { encrypt: encrypting, keys: withKeys }),
        ...(keep === undefined ? {} : { keep: Math.min(30, Math.max(1, Math.round(Number(keep) || 3))) }),
        ...(moved ? { checked: null } : {}),
      }, { secret: { ...secret, ...(passphrase === undefined ? {} : { passphrase }) } });
      emit();
    },

    /** Forgets a place and its secret; the backups there stay. @param {string} id */
    async remove(id) {
      running.get(id)?.stop.abort();
      await removeTarget(ws, id);
      emit();
    },

    /** Which of a place's secret values are saved: their names, never the values. @param {string} id */
    savedSecrets: async (id) => Object.keys(await targetSecret(store, id)),

    /** Starts the plugin of a place's kind again, on the user's tap. @param {string} id */
    async turnOn(id) {
      try {
        await ensure((await target(id)).type);
      } catch (e) {
        throw await clean(e);
      }
      emit();
    },

    /**
     * Tests a place and looks at what is there. A backup this device hasn't taken in, made by
     * another device, waits for the user's choice (single writer).
     * @param {string} id @returns {Promise<{ note: string, newer: RemoteBackup | null }>}
     */
    async check(id) {
      let rec = await target(id);
      const said = await call(rec, 'check', (t, c) => t.check(c));
      const note = await shownWithoutSecrets(store, String(said?.note ?? t`Works.`));
      // What the place filled in for fields left empty is the place's own from now on: later backups don't look again.
      const filled = settingsOf(rec, said?.config);
      if (Object.keys(filled).length) rec = { ...await setTarget(ws, id, { config: { ...rec.config, ...filled } }), secret: rec.secret };
      const there = await listed(rec);
      const me = await deviceId(ws);
      const newer = newerOf(there, rec.last, me);
      const [remote] = there;
      // A backup this device made but didn't get to note is the one to build on, at a git place, where a commit is there whole or not at all. A
      // whole file it didn't note may be half of one (keepLast).
      const mine = !whole(rec) && !newer && remote && remote.id !== rec.last?.id && remote.device === me ? remote : null;
      // What is there, seen: kept as the base's, or with the hold; a git place keeps none.
      const known = whole(rec) ? { known: knownOf(there) } : {};
      await setTarget(ws, id, {
        checked: now(),
        ...(mine ? { last: { id: mine.id, at: mine.at, seqs: {}, bytes: 0, ...known } } : !newer && rec.last ? { last: { ...rec.last, ...known } } : {}),
        // The user is looking at the place's screen, which shows the newer backup: no card for it.
        hold: newer ? { kind: 'newer', remote: newer, seen: true, ...known } : rec.hold?.kind === 'large' ? rec.hold : null,
      });
      emit();
      return { note, newer };
    },

    /**
     * Backs up everything to a place now. over: the user chose to back up over the newer backup
     * there. maxUpload: bytes it may send without asking.
     * @param {string} id @param {{ over?: boolean, maxUpload?: number, reason?: 'auto' | 'user' }} [o]
     */
    backUp: (id, o = {}) => serial(() => backUpNow(id, o)),

    /** The backups at a place, newest first. @param {string} id */
    async remote(id) {
      return listed(await target(id));
    },

    /**
     * What one backup holds, from its manifest alone, for the import screen's preview; null for a place whose type can't peek. It reads
     * nothing else, so an automatic backup running isn't in its way. @param {string} id @param {string} backupId @param {{ signal?: AbortSignal }} [o]
     */
    async peek(id, backupId, o = {}) {
      const rec = await target(id);
      const type = typeOf(rec.type);
      // Only a place that keeps the unpacked tree: a whole archive file may be encrypted, and its preview needs the passphrase form.
      if (type?.stores !== 'tree' || typeof type.peek !== 'function') return null;
      const manifest = await call(rec, 'peek', (t, c) => /** @type {NonNullable<StorageType['peek']>} */ (t.peek)(c, backupId, { signal: o.signal }), o.signal);
      try {
        checkManifest(manifest);
      } catch (e) {
        // What is wrong with it goes to the Trace; the screen says it in a few plain words.
        const why = thrownWords(e);
        await log('backup.peek', { target: id, type: rec.type, backup: backupId, problem: (await withoutSecrets(store, why)).slice(0, 500) });
        if (/** @type {any} */ (e)?.newer) throw Object.assign(new TargetError('other', /* en */ "This backup was made by a newer annai: update annai first."), { shown: t`This backup was made by a newer annai: update annai first.` });
        throw Object.assign(new TargetError('other', /* en */ "This backup is damaged."), { shown: t`This backup is damaged.` });
      }
      return manifest;
    },

    /**
     * Downloads one backup from a place, as an archive file for the import screen (spec §12.3). signal: the user left or cancelled; a
     * download still waiting its turn then never reaches the place, and one under way stops it.
     * @param {string} id @param {string} backupId @param {{ signal?: AbortSignal }} [o]
     */
    download: (id, backupId, { signal } = {}) => {
      // The user is waiting for this: an automatic backup in its way stops, and carries on later as usual.
      for (const p of running.values()) if (p.reason === 'auto') p.stop.abort();
      return serial(async () => {
        if (signal?.aborted) throw stopped();
        const rec = await target(id);
        // A cancel that came while the place's record was read has no listener to reach: look again, then listen, with nothing between.
        if (signal?.aborted) throw stopped();
        const stop = new AbortController();
        const forward = () => stop.abort();
        signal?.addEventListener('abort', forward, { once: true });
        running.set(id, { phase: 'downloading', done: 0, total: 0, stop, reason: 'download' });
        emit();
        try {
          const blob = await call(rec, 'get', (t, c) => t.get(c, backupId, {
            signal: stop.signal,
            onProgress: (p) => {
              if (running.get(id)?.stop !== stop) return;
              running.set(id, { ...p, stop, reason: 'download' });
              emit();
            },
          }), stop.signal);
          await log('backup.download', { target: id, type: rec.type, backup: backupId, bytes: blob.size });
          return blob;
        } finally {
          signal?.removeEventListener('abort', forward);
          running.delete(id);
          emit();
        }
      });
    },

    /** This device took in a backup from a place: its next backup there builds on that one. @param {string} id @param {RemoteBackup} remote */
    async accept(id, remote) {
      const rec = await target(id);
      const had = rec.last?.known ?? {};
      const known = whole(rec) ? { known: { ...had, [remote.device ?? '']: Math.max(had[remote.device ?? ''] ?? 0, remote.at) } } : {};
      await setTarget(ws, id, { last: { id: remote.id, at: remote.at, seqs: {}, bytes: 0, ...known }, hold: null });
      emit();
    },

    /** Stops the backup or download running for a place, on the traveller's word. @param {string} id */
    stop(id) {
      const p = running.get(id);
      if (p && p.reason !== 'download') stoppedAt.set(id, now());
      p?.stop.abort();
    },

    /**
     * Whether the traveller stopped a backup to this place within the last hour: no automatic one starts there then, or what they stopped would go
     * again within a minute, over their data. An hour, as the offline pack's download waits after a Stop of theirs (spec §11.5). @param {string} id
     */
    stoppedLately: (id) => now() - (stoppedAt.get(id) ?? -Infinity) < 3_600_000,

    /** What runs now: a backup (automatic or the user's) or a download, by place. */
    running: () => [...running].map(([id, p]) => ({ id, reason: p.reason, phase: p.phase })),

    /** @param {string} id @returns {Progress | null} */
    progress(id) {
      const p = running.get(id);
      return p ? { phase: p.phase, done: p.done, total: p.total } : null;
    },

    /** Calls fn whenever a place or its progress changes. @param {() => void} fn */
    on(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

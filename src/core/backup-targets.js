import { SYS_DEVICE, ensureDeviceScope, newId } from './scopes.js';
import { NotFoundError, readJSONIn } from './workspace.js';

/**
 * Where this device backs up to (spec §12.4), and what it last did there: one file in this
 * device's own scope, which no archive carries, so a restored backup can't make two devices one.
 * What a place needs to sign in (a token, a key, a password) is a secret, backup:<id>.
 * @typedef {import('./workspace.js').Workspace} Workspace
 * @typedef {import('./types.js').Store} Store
 * @typedef {import('./types.js').Tx} Tx
 * @typedef {'off'|'changes'|'daily'} Auto
 * @typedef {{ id: string, at: number, device?: string, label?: string, encrypted?: boolean }} RemoteBackup
 *   a backup at a place: its id there, when it was made, and the device that made it, when known
 * @typedef {{ kind: 'newer', remote: RemoteBackup, seen?: boolean, known?: Record<string, number> } | { kind: 'large', bytes: number, at: number }
 *   | { kind: 'error', message: string, at: number, count: number, retryAt: number, needsYou: boolean, said?: import('./backup.js').Said | null, offline?: boolean,
 *   shown?: string, lang?: string }} Hold
 *   why automatic backups to a place wait: a backup there this device hasn't taken in; an upload too
 *   large to make without asking; or a failure, tried again at retryAt (needsYou: only the user can fix it). A failure's message
 *   is the log's English, or a place's or plugin's own words; said: what one of annai's own was, which the screens' words are
 *   made from (backup.js holdWords); offline: this device was offline, and annai tries again once it's back. shown and lang: a
 *   plugin's own words in the screens' language when it failed (lang), shown only on screens in that language.
 *   seen: the user found the newer backup themselves, testing the place on its screen; known: as LastBackup's, what
 *   "Back up over it" covers
 * @typedef {{ id: string, at: number, seqs: Record<string, number>, bytes: number, known?: Record<string, number> }} LastBackup
 *   the backup at the place this device builds on, one it made or took in; seqs: each scope's last log entry in it;
 *   known (whole-file places): the newest time of each device's backups there seen then, by its clock. A git place keeps
 *   none: its put decides by its history, timed by its own clock
 * @typedef {{ id: string, type: string, name?: string, config: Record<string, string>, auto: Auto, mobileData: boolean,
 *   created: number, checked: number | null, last: LastBackup | null, hold: Hold | null, encrypt?: boolean, keys?: boolean, keep?: number, askAbove?: number | null }} Target
 *   name: as Backups' list and get give it, its kind's name (backup.js kindNames); one an annai from before stored is never read;
 *   checked: when it last passed a test; automatic backups wait for one. For whole-file places: encrypt, the backups are
 *   encrypted with the passphrase in its secret; keys, and hold the API keys; keep, how many of this device's backups stay there.
 *   askAbove: the bytes an automatic backup may upload without asking on a connection the browser doesn't name
 *   (Safari on iPhone): unset, annai's own limit; null, no limit
 * @typedef {{ device: string | null, targets: Record<string, Target> }} State
 */

const FILE = '/backups.json';

/** @param {Workspace} ws @returns {Promise<State>} */
const read = async (ws) => stateOf(await ws.readJSON(SYS_DEVICE, FILE).catch(() => null));

/** What the file holds, as this annai reads it. @param {any} file @returns {State} */
function stateOf(file) {
  const v = file ?? {};
  const targets = v.targets && typeof v.targets === 'object' && !Array.isArray(v.targets) ? v.targets : {};
  return { device: typeof v.device === 'string' ? v.device : null, targets };
}

/** @type {Promise<unknown>} */
let turn = Promise.resolve();

/**
 * Changes the file one change at a time, so a screen saving a place and a backup noting its result
 * never undo each other. inTx: a change of the secrets that goes in with it, in one transaction. @template T
 * @param {Workspace} ws @param {(v: State) => T} fn changes v in place @param {(t: Tx) => Promise<unknown>} [inTx] @returns {Promise<T>}
 */
function change(ws, fn, inTx) {
  const run = turn.then(async () => {
    await ensureDeviceScope(ws.store, ws.now());
    const v = await read(ws);
    const out = fn(v);
    await ws.writeAcross([{ scope: SYS_DEVICE, path: FILE, content: v, opts: { author: 'system' } }], inTx ? { stores: ['secrets'], inTx } : {});
    return out;
  });
  turn = run.catch(() => {});
  return run;
}

/** Every place this device backs up to, oldest first. @param {Workspace} ws @returns {Promise<Target[]>} */
export async function listTargets(ws) {
  return Object.values((await read(ws)).targets).sort((a, b) => a.created - b.created);
}

/** @param {Workspace} ws @param {string} id @returns {Promise<Target | undefined>} */
export async function getTarget(ws, id) {
  return (await read(ws)).targets[id];
}

/**
 * A place with what it signs in with (secret), read in one transaction, as setTarget writes them: its address and its token are of one moment.
 * @param {Workspace} ws @param {string} id @returns {Promise<(Target & { secret: Record<string, string> }) | undefined>}
 */
export async function getTargetAndSecret(ws, id) {
  return ws.store.tx(['files', 'blobs', 'secrets'], 'readonly', async (t) => {
    const rec = stateOf(await readJSONIn(t, SYS_DEVICE, FILE).catch(() => null)).targets[id];
    return rec ? { ...rec, secret: { ...(await t.getSecret(secretId(id))) } } : undefined;
  });
}

/** This device's id in the backups it makes: random, made once, kept only here. @param {Workspace} ws @returns {Promise<string>} */
export async function deviceId(ws) {
  const had = (await read(ws)).device;
  if (had) return had;
  return change(ws, (v) => (v.device ??= newId('d').slice(2)));
}

/**
 * @param {Workspace} ws @param {{ type: string, config?: Record<string, string>, auto?: Auto, mobileData?: boolean }} t
 *   a place has no name of its own: it is named by its kind where it is shown (backup.js kindNames)
 * @returns {Promise<string>} the new place's id
 */
export async function addTarget(ws, { type, config = {}, auto = 'changes', mobileData = false }) {
  const id = newId('bt');
  await change(ws, (v) => {
    v.targets[id] = { id, type, config, auto, mobileData, created: ws.now(), checked: null, last: null, hold: null, encrypt: false, keys: false, keep: 3 };
  });
  return id;
}

/**
 * Sets some of a place's fields, keeping the others; secret: what it signs in with, changed in the same transaction (as setTargetSecret does).
 * @param {Workspace} ws @param {string} id
 * @param {Partial<Omit<Target, 'id' | 'type' | 'created'>>} fields @param {{ secret?: Record<string, string> }} [o] @returns {Promise<Target>}
 */
export function setTarget(ws, id, fields, { secret } = {}) {
  return change(ws, (v) => {
    const t = v.targets[id];
    if (!t) /* en */ throw new NotFoundError(`backup place ${id}`);
    v.targets[id] = { ...t, ...fields };
    return v.targets[id];
  }, secret && Object.keys(secret).length ? (t) => putSecret(t, id, secret) : undefined);
}

/** Forgets a place and its secret. What is stored at the place stays there. @param {Workspace} ws @param {string} id */
export async function removeTarget(ws, id) {
  await change(ws, (v) => { delete v.targets[id]; });
  await setTargetSecret(ws.store, id, null);
}

/** The ids of backup places' secrets begin so. They never leave this device: not even an encrypted backup with API keys holds them. */
export const BACKUP_SECRET_PREFIX = 'backup:';

/** @param {string} id */
export const secretId = (id) => `${BACKUP_SECRET_PREFIX}${id}`;

/** What a place needs to sign in, such as { token }. @param {Store} store @param {string} id @returns {Promise<Record<string, string>>} */
export async function targetSecret(store, id) {
  const v = await store.tx(['secrets'], 'readonly', (t) => t.getSecret(secretId(id)));
  return v && typeof v === 'object' ? { ...v } : {};
}

/**
 * Keeps the values given (an empty one removes that value); null removes the whole secret.
 * @param {Store} store @param {string} id @param {Record<string, string> | null} values
 */
export async function setTargetSecret(store, id, values) {
  await store.tx(['secrets'], 'readwrite', (t) => (values === null ? t.deleteSecret(secretId(id)) : putSecret(t, id, values)));
}

/** @param {Tx} t @param {string} id @param {Record<string, string>} values */
async function putSecret(t, id, values) {
  /** @type {Record<string, string>} */
  const next = { ...((await t.getSecret(secretId(id))) ?? {}) };
  for (const [k, v] of Object.entries(values)) {
    if (v) next[k] = v;
    else delete next[k];
  }
  return Object.keys(next).length ? t.putSecret(secretId(id), next) : t.deleteSecret(secretId(id));
}

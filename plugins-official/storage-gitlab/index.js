/**
 * GitLab (gitlab.com, or a server of one's own) as a place for annai's backups (spec §12.4). Each backup is one archive file in the
 * package registry of a private project: a generic package named annai-backup, whose version and only file both carry the archive's
 * name. Not commits, so a backup may be encrypted and an old one really goes. GitLab lets any web page use its API: nothing to switch on.
 * The API facts relied on, and where each is from: test/fakes/gitlab.js.
 * @typedef {{ api: string, host: string, path: string, token: string, TargetError: any, backupFiles: { parse: (name: string) => any },
 *   read: (res: Response, how: string, where: string) => Promise<any>, net: (url: string, init?: RequestInit) => Promise<Response>, l10n: any }} G
 *   api: the project's address in the API, "" for one that is no project's; path: "you/annai-backup"; l10n: annai.l10n;
 *   read: annai's reader of a server's answer: whatever is wrong with an answer is the server's doing, never a bug here
 */

const PACKAGE = 'annai-backup';

/** A project from its address as the browser shows it: any page of the project, .git at its end, or no https:// is understood. @param {unknown} typed */
function projectOf(typed) {
  const s = String(typed ?? '').trim();
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`);
    const path = u.pathname.split('/-/')[0].replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
    const safe = u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')); // http for testing
    return { host: u.host, path, api: safe && /^[\w.-]+(\/[\w.-]+)+$/.test(path) ? `${u.origin}/api/v4/projects/${encodeURIComponent(path)}` : '' };
  } catch {
    return { host: '', path: '', api: '' };
  }
}

/**
 * A refusal of kind: its English for the log and a hold, and the screens' words beside it (annai's shown rule; annai.l10n.both).
 * @param {G} g @param {string} kind @param {{ message: string, shown: string }} w @param {object} [extra]
 */
const refuse = (g, kind, w, extra = {}) => new g.TargetError(kind, w.message, { ...extra, shown: w.shown });

/** @param {any} annai */
export function activate(annai) {
  const { TargetError, backupFiles, readAnswer } = annai.helpers;
  /** @param {any} c @returns {G} */
  const client = (c) => ({ ...projectOf(c.config.project), token: String(c.secret.token ?? '').trim(), TargetError, backupFiles, read: readAnswer, net: annai.net.fetch, l10n: annai.l10n });
  const { t } = annai.l10n;
  return annai.storage.register({
    type: 'gitlab',
    name: 'GitLab',
    stores: 'file',
    fields: [{ key: 'project', label: t`Project address`, placeholder: 'https://gitlab.com/you/annai-backup' }],
    secret: [{ key: 'token', label: t`Access token` }],
    help: t`First make a new private project on GitLab for annai's backups. Then make a fine-grained access token for that project only (Edit profile → Access → Personal access tokens → Generate token → Fine-grained token), with Project: Read and Package: Create, Read and Delete, and paste it here. If your server has no fine-grained tokens, use a project access token (the project's Settings → Access tokens) with the api scope and the Maintainer role: a personal token with that scope opens your whole account. The token stays on this device; it is never in a backup. The backups are in the project under Deploy → Package registry.`,
    helpUrl: 'https://gitlab.com/-/user_settings/personal_access_tokens/granular/new',
    helpLabel: t`Make a token on gitlab.com`,
    where: (/** @type {any} */ config) => {
      const { host, path } = projectOf(config.project);
      return path ? `${host}/${path}` : 'GitLab';
    },
    check: (/** @type {any} */ c) => check(client(c)),
    list: (/** @type {any} */ c) => list(client(c)),
    put: (/** @type {any} */ c, /** @type {any} */ a, /** @type {any} */ o) => put(client(c), a, o),
    get: (/** @type {any} */ c, /** @type {string} */ id, /** @type {any} */ o) => get(client(c), id, o),
    delete: (/** @type {any} */ c, /** @type {string} */ id) => remove(client(c), id),
  });
}

/**
 * A backup's upload that got no answer, or a 413. It comes right after a request that did get through, so a proxy's limit on a request's
 * size is as likely as the signal: such a refusal seldom lets a web page read it.
 * @param {G} g @param {string} kind @param {Blob} body @param {object} [extra]
 */
const notTaken = (g, kind, body, extra) => refuse(g, kind, g.l10n.both`The upload to ${g.host} (${g.l10n.format.size(body.size)}) didn't go through. annai tries again later. If it keeps failing on a good connection, that server, or a proxy in front of it, takes no uploads this large: its limit must go up (for nginx, client_max_body_size).`, extra);

/**
 * One request to the project's API, at the address the traveller gave and nowhere else: a browser takes a header of GitLab's own name
 * along to wherever a redirect leads, so none is followed. One that gets no answer goes once more, but not an upload.
 * @param {G} g @param {string} method @param {string} [path] @param {{ body?: Blob, signal?: AbortSignal, backup?: boolean, again?: boolean }} [o]
 *   backup: the body is a backup, not Save and test's few bytes
 */
async function call(g, method, path = '', { body, signal, backup, again = !body } = {}) {
  const { both } = g.l10n;
  if (!g.api) throw refuse(g, 'setup', both`Paste the project's address as your browser shows it. It starts with https://, for example https://gitlab.com/you/annai-backup.`);
  if (!/^[\x21-\x7e]+$/.test(g.token)) throw refuse(g, 'setup', both`Paste the access token, then save.`);
  try {
    return await g.net(g.api + path, {
      method, signal, redirect: 'manual',
      headers: { 'private-token': g.token, ...(body ? { 'content-type': 'application/octet-stream' } : {}) },
      ...(body ? { body } : {}),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    if (again) return call(g, method, path, { signal, again: false });
    if (backup && body) throw notTaken(g, 'other', body, { noAnswer: true });
    // Offline, no such server, a certificate this device doesn't trust, a sign-in page in front: to a web page, each is no answer.
    throw refuse(g, 'other', both`annai couldn't reach ${g.host}. annai tries again later. If this device is online, open ${g.host} in its browser: it must open with no warning, and with no sign-in page but GitLab's own.`, { noAnswer: true });
  }
}

/** Whether an answer sends annai on to another address; a browser doesn't say which. @param {Response} res */
const sentOn = (res) => res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);

/** An answer's JSON; null when it is none (a web page). @param {G} g @param {Response} res */
async function json(g, res) {
  const text = await g.read(res, 'text', g.host);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** @param {G} g */
const notGitLab = (g) => refuse(g, 'setup', g.l10n.both`${g.host} didn't answer as GitLab does. Check the project's address. If that server has a sign-in page of its own in front, annai can't get past it.`);

/** A refusal from GitLab in plain words. @param {G} g @param {Response} res */
async function failure(g, res) {
  const { both } = g.l10n;
  if (sentOn(res)) return refuse(g, 'setup', both`${g.host} sent annai on to another address, and annai doesn't take your access token there. If the project was renamed or moved, paste its new address.`);
  if (res.status === 401) return refuse(g, 'auth', both`${g.host} didn't accept the access token. It may have expired: make a new one, paste it here, and save.`);
  if (res.status === 404) return refuse(g, 'missing', both`annai can't find the project ${g.path} on ${g.host}. Check its address, that the access token is for this project, and that the server has packages turned on.`);
  if (res.status === 429 || res.status >= 500) return refuse(g, 'other', both`${g.host} is busy or has a problem (HTTP ${res.status}). annai tries again later.`);
  // GitLab's own words, as it gave them: they name the permission a token lacks. Cut at a word, so that annai can still tell a key in them.
  const said = await json(g, res).catch(() => null);
  const words = [said?.error_description, said?.message, said?.error].find((x) => typeof x === 'string' && x);
  const why = `HTTP ${res.status}${words ? `: ${words.replace(/^([^]{200}\S*)\s[^]*$/, '$1')}` : ''}`;
  if (res.status === 403) return refuse(g, 'refused', both`${g.host} didn't allow this in ${g.path} (${why}). The access token must be for this project, with Project: Read and Package: Create, Read and Delete. A project access token needs the Maintainer role.`);
  return refuse(g, 'other', both`${g.host} refused this (${why}). annai tries again later.`);
}

/** Refuses a project where others could read the backups. Asked before every backup, as a project can be opened up later. @param {G} g @param {AbortSignal} [signal] */
async function onlyPrivate(g, signal) {
  const { both } = g.l10n;
  const res = await call(g, 'GET', '', { signal });
  if (!res.ok) throw await failure(g, res);
  const p = await json(g, res);
  if (typeof p?.visibility !== 'string') throw notGitLab(g);
  if (p.visibility !== 'private') throw refuse(g, 'refused', both`${g.path} isn't private, so other people could read your trips there. Make it private on GitLab (the project's Settings → General → Visibility, project features, permissions), or use a private project.`);
  // A private project's packages are open to anyone where this is switched on.
  if (p.package_registry_access_level === 'public') throw refuse(g, 'refused', both`Anyone can download packages from ${g.path}, though the project is private, so anyone could read your trips there. On GitLab, turn off "Allow anyone to pull from package registry" (the project's Settings → General → Visibility, project features, permissions).`);
  if (p.package_registry_access_level === 'disabled') throw refuse(g, 'refused', both`The package registry of ${g.path} is off, and annai keeps its backups there. Turn it on in GitLab: the project's Settings → General → Visibility, project features, permissions.`);
}

/** Where a file is: its name is its package's version too. @param {string} name */
const fileAt = (name) => `/packages/generic/${PACKAGE}/${encodeURIComponent(name)}/${encodeURIComponent(name)}`;

/** @param {G} g @param {string} name @param {Blob} body @param {{ signal?: AbortSignal, backup?: boolean }} [o] */
async function send(g, name, body, { signal, backup } = {}) {
  const res = await call(g, 'PUT', fileAt(name), { body, signal, backup });
  if (backup && res.status === 413) throw notTaken(g, 'refused', body);
  if (res.status !== 201) throw await failure(g, res);
}

/**
 * Save and test goes the whole way once with a few bytes, up, back and deleted: a right the token lacks, or a server that keeps its files
 * where a web page can't get them, is told here, not at a restore.
 * @param {G} g
 */
async function check(g) {
  await onlyPrivate(g);
  const name = `test-${Date.now()}`; // no backup's name, so never listed
  await send(g, name, new Blob(['annai']));
  try {
    if (await (await get(g, name)).text() !== 'annai') throw notGitLab(g);
  } catch (e) {
    await remove(g, name).catch(() => {}); // what went wrong first is what the traveller hears
    throw e;
  }
  await remove(g, name);
  return { note: g.l10n.t`Works: annai can keep its backups in ${g.path}, a private project.` };
}

/** annai's packages, newest first; GitLab's filter by name finds longer names too, and 100 is the most it gives at once. @param {G} g @param {string} [query] */
async function packages(g, query = '') {
  const res = await call(g, 'GET', `/packages?package_type=generic&package_name=${PACKAGE}&order_by=created_at&sort=desc&per_page=100${query}`);
  // A registry switched off answers 403 too, and annai lists before it puts: ask the project what it is before the token is blamed.
  if (res.status === 403) await onlyPrivate(g);
  if (!res.ok) throw await failure(g, res);
  const all = await json(g, res);
  if (!Array.isArray(all)) throw notGitLab(g);
  return all.filter((p) => p?.name === PACKAGE);
}

/** The backups in the project, newest first; other packages are left alone. @param {G} g */
async function list(g) {
  return (await packages(g)).map((p) => g.backupFiles.parse(p.version)).filter(Boolean).sort((a, b) => b.at - a.at);
}

/** @param {G} g @param {{ blob: Blob, name: string }} archive @param {{ onProgress?: (p: any) => void, signal?: AbortSignal }} [o] */
async function put(g, archive, { onProgress = () => {}, signal } = {}) {
  onProgress({ phase: 'uploading', done: 0, total: 1 });
  await onlyPrivate(g, signal);
  await send(g, archive.name, archive.blob, { signal, backup: true });
  onProgress({ phase: 'uploading', done: 1, total: 1 });
  return { id: archive.name, at: g.backupFiles.parse(archive.name)?.at ?? Date.now(), uploaded: archive.blob.size, files: 1 };
}

/** @param {G} g @param {string} id @param {{ onProgress?: (p: any) => void, signal?: AbortSignal }} [o] */
async function get(g, id, { onProgress = () => {}, signal } = {}) {
  const { both } = g.l10n;
  onProgress({ phase: 'downloading', done: 0, total: 1 });
  // proxy: GitLab sends the file itself, not annai on to where it keeps files (where that server allows it), and its CDN keeps no copy.
  const res = await call(g, 'GET', `${fileAt(id)}?download_mode=proxy`, { signal });
  if (sentOn(res)) throw refuse(g, 'setup', both`${g.host} keeps its files in another store, and annai doesn't take your access token there, so it can't get backups back. Whoever runs that server can turn on proxy_download for packages. A backup already there can be downloaded on GitLab, under the project's Deploy → Package registry, and imported here as a file.`);
  if (res.status === 404) throw refuse(g, 'missing', both`That backup is no longer in ${g.path}.`);
  if (!res.ok) throw await failure(g, res);
  const blob = await g.read(res, 'blob', g.host);
  onProgress({ phase: 'downloading', done: 1, total: 1 });
  return blob;
}

/** Deletes one backup; one that is already gone is no error. @param {G} g @param {string} id */
async function remove(g, id) {
  for (const p of await packages(g, `&package_version=${encodeURIComponent(id)}`)) {
    if (p.version !== id) continue; // a server older than this filter gives them all
    const res = await call(g, 'DELETE', `/packages/${Number(p.id)}`);
    if (!res.ok && res.status !== 404) throw await failure(g, res);
  }
}

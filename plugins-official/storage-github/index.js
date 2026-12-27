import { blobId, treeId, GitPathError, readInOrder, pathWords } from './git.js';

/**
 * GitHub as a place for annai's backups (spec §12.4), through its Git Data API, which accepts
 * browser calls. A backup is the archive's files as one commit on the repository's default branch,
 * and a file GitHub already has isn't sent again. The repository must be private and hold nothing
 * but annai's backups (a README and the like stay). The token is a fine-grained personal access
 * token with Contents: Read and write for that repository.
 * @typedef {{ base: string, repo: string, token: string, device: { id: string, label: string }, app: string,
 *   TargetError: any, zip: any, read: (res: Response, how: string, where: string, o?: { max?: number }) => Promise<any>,
 *   net: (url: string, init?: RequestInit) => Promise<Response>, seen: Set<string>, l10n: any, signal?: AbortSignal }} G
 *   read: annai's reader of a server's answer: whatever is wrong with an answer is GitHub's doing (a TargetError), never a bug here
 *   seen: blob ids GitHub confirmed in this session, so a later try sends nothing twice; l10n: annai.l10n, its words on annai's screens;
 *   signal: the traveller's stop, on every request, so that nothing goes on after it
 * @typedef {{ sha: string, size: number, mode: string }} RemoteFile
 */

const API = 'https://api.github.com';
/** GitHub holds files up to 100 MB. */
const MAX_FILE = 100 * 1024 * 1024;
/** Text files up to this size travel inside the tree request, many in one request. */
const INLINE_MAX = 256 * 1024;
/** At most this much text in one tree request; the rest goes as blobs. */
const INLINE_TOTAL = 4 * 1024 * 1024;
/** The most annai reads of an error's body: GitHub's are a few hundred bytes. */
const ERROR_MAX = 64 * 1024;
/** The most annai reads of a backup's annai-archive.json: about 250 bytes a file, so some 30,000 files. */
const MANIFEST_MAX = 8 * 1024 * 1024;
/** The longest wait GitHub may ask for that annai sits out; a longer one ends this backup for now. */
const MAX_WAIT = 5 * 60_000;
const MANIFEST = 'annai-archive.json';
/** A repository as owner/name. */
const NAME = /^[\w.-]+\/[\w.-]+$/;
/** The top-level files and folders of annai's backups. */
const OURS = new Set([MANIFEST, 'me', 'trips', 'system', 'blobs']);
/** What else a backup repository may hold at its top; kept as it is. */
const EXTRAS = /^(readme|license|licence|copying|notice)(\.[\w-]+)?$|^\.(gitignore|gitattributes|github)$/i;
const README = '# annai backups\n\nThis private repository holds backups made by annai (https://annai.guide). Each commit is a backup of everything on one device. To restore one, open annai, then Settings → Backups.\n';
const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const enc = new TextEncoder();
/** Blob ids GitHub confirmed in this session, by API address and repository. @type {Map<string, Set<string>>} */
const confirmed = new Map();

/** @param {any} annai */
export function activate(annai) {
  const { TargetError, zip, readAnswer } = annai.helpers;
  /** @param {any} c @param {{ signal?: AbortSignal }} [o] @returns {G} */
  const client = (c, o) => {
    const base = String(c.config.api || API).trim().replace(/\/+$/, '');
    const repo = String(c.config.repo ?? '').trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
    const key = `${base} ${repo}`;
    const seen = confirmed.get(key) ?? new Set();
    confirmed.set(key, seen);
    return { base, repo, token: String(c.secret.token ?? '').trim(), device: c.device, app: c.app, TargetError, zip, read: readAnswer, net: annai.net.fetch, seen, l10n: annai.l10n, signal: o?.signal };
  };
  const { t } = annai.l10n;
  return annai.storage.register({
    type: 'github',
    name: 'GitHub',
    stores: 'tree',
    fields: [
      { key: 'repo', label: t`Repository`, placeholder: 'you/annai-backup' },
      { key: 'api', label: t`GitHub API address`, placeholder: API, advanced: true },
    ],
    secret: [{ key: 'token', label: t`Access token` }],
    help: t`Make a new private repository on GitHub for annai's backups. Then make a fine-grained access token for that repository only, with Contents: Read and write, and paste it here. The token stays on this device; it is never in a backup.`,
    helpUrl: 'https://github.com/settings/personal-access-tokens/new',
    helpLabel: t`Make a token on GitHub`,
    where: (/** @type {any} */ config) => String(config.repo || 'GitHub'),
    check: (/** @type {any} */ c) => check(client(c)),
    list: (/** @type {any} */ c) => list(client(c)),
    put: (/** @type {any} */ c, /** @type {any} */ archive, /** @type {any} */ o) => put(client(c, o), archive, o),
    get: (/** @type {any} */ c, /** @type {string} */ id, /** @type {any} */ o) => get(client(c, o), id, o),
    peek: (/** @type {any} */ c, /** @type {string} */ id, /** @type {any} */ o) => peek(client(c, o), id),
  });
}

/** @param {number} ms @param {AbortSignal} [signal] */
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true });
});
/** @param {string} path */
const top = (path) => path.split('/')[0];
/** A path as the user knows it: a trip's file without the trip's id. @param {string} path */
const shown = (path) => path.replace(/^trips\/[^/]+\//, '/');
/**
 * A refusal of kind: its English for the log and a hold, and the screens' words beside it (annai's shown rule; annai.l10n.both).
 * @param {G} g @param {string} kind @param {{ message: string, shown: string }} w @param {object} [extra]
 */
const refuse = (g, kind, w, extra = {}) => new g.TargetError(kind, w.message, { ...extra, shown: w.shown });
/** An answer from GitHub annai can't use: GitHub's doing, never a bug here (spec §5.5). @param {G} g */
const unreadable = (g) => refuse(g, 'other', g.l10n.both`GitHub answered something annai can't read. annai tries again later.`);
/** A git object id from an answer, or unreadable. @param {G} g @param {unknown} v @returns {string} */
const shaOf = (g, v) => {
  if (typeof v === 'string' && /^[0-9a-f]{40}$/.test(v)) return v;
  throw unreadable(g);
};
/** @param {unknown} v @returns {v is Record<string, any>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {string} branch */
const refPath = (branch) => branch.split('/').map(encodeURIComponent).join('/');

/** @param {Uint8Array} bytes */
function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The bytes as text, when they are UTF-8 that travels unchanged inside JSON; otherwise null. @param {Uint8Array} bytes */
function asText(bytes) {
  if (bytes.includes(0)) return null;
  try {
    return strict.decode(bytes);
  } catch {
    return null;
  }
}

/**
 * One request to the repository's API. A wait GitHub asks for is sat out (up to MAX_WAIT), then
 * the request goes again; a longer one ends the backup with TargetError "rate". One that gets no answer
 * goes once more: a file and a tree are named by what is in them, a commit's name holds its time too, so a
 * second one is only left unused, and put sees a branch that the first one had already set. Not where once
 * is set: an empty repository's first file (a PUT), which a second one would find there, and a large file (upload).
 * @param {G} g @param {string} method @param {string} path after /repos/<owner>/<name>
 * @param {{ body?: any, raw?: boolean, once?: boolean }} [o] @returns {Promise<Response>}
 */
async function call(g, method, path, { body, raw = false, once = method === 'PUT' } = {}) {
  const { signal } = g;
  let again = !once;
  for (let tries = 1; ; tries++) {
    /** @type {Response} */
    let res;
    try {
      res = await g.net(`${g.base}/repos/${g.repo}${path}`, {
        method,
        signal,
        headers: {
          authorization: `Bearer ${g.token}`,
          accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (e) {
      if (!again || signal?.aborted || /** @type {any} */ (e)?.kind === 'redirect') throw e;
      again = false;
      continue;
    }
    const wait = await rateWait(g, res);
    if (wait === null) return res;
    if (wait > MAX_WAIT || tries >= 6) {
      const m = Math.max(1, Math.round(wait / 60_000));
      throw new g.TargetError('rate', `GitHub asked annai to slow down. The backup carries on by itself in about ${m} ${m === 1 ? 'minute' : 'minutes'}.`, {
        retryAt: Date.now() + wait,
        shown: g.l10n.plural(m, 'GitHub asked annai to slow down. The backup carries on by itself in about # minute.', 'GitHub asked annai to slow down. The backup carries on by itself in about # minutes.'),
      });
    }
    await sleep(wait, signal);
  }
}

/** How long GitHub asks annai to wait, or null when this isn't a rate limit. @param {G} g @param {Response} res @returns {Promise<number | null>} */
async function rateWait(g, res) {
  if (res.status !== 403 && res.status !== 429) return null;
  const after = Number(res.headers.get('retry-after'));
  if (Number.isFinite(after) && after > 0) return after * 1000;
  if (res.headers.get('x-ratelimit-remaining') === '0') return Math.max(1000, Number(res.headers.get('x-ratelimit-reset')) * 1000 - Date.now());
  if (res.status === 429) return 60_000;
  return /rate limit/i.test(await g.read(res.clone(), 'text', 'GitHub', { max: ERROR_MAX }).catch(() => '')) ? 60_000 : null;
}

/** A failed answer from GitHub in plain words. @param {G} g @param {Response} res */
async function failure(g, res) {
  let said = '';
  try {
    said = String((await g.read(res, 'json', 'GitHub', { max: ERROR_MAX }))?.message ?? '');
  } catch {
    // not JSON
  }
  const { both } = g.l10n;
  if (res.status === 401) return refuse(g, 'auth', both`GitHub didn't accept the access token. Make a new one, paste it here, and save.`);
  if (res.status === 403) return refuse(g, 'refused', both`The access token isn't allowed to do this in ${g.repo}. Give it Contents: Read and write for this repository.`);
  if (res.status === 404) return refuse(g, 'missing', both`annai can't find ${g.repo} on GitHub. Check the name, and that the token has access to it.`);
  if (res.status >= 500) return refuse(g, 'other', both`GitHub had a problem (HTTP ${res.status}). annai tries again later.`);
  // GitHub's own words, as it gave them.
  return refuse(g, 'other', said ? both`GitHub refused this (HTTP ${res.status}: ${said}). annai tries again later.` : both`GitHub refused this (HTTP ${res.status}). annai tries again later.`);
}

/** A request whose answer must have one of the ok statuses; its JSON. @param {G} g @param {string} method @param {string} path @param {any} [body] @param {number[]} [ok] */
async function json(g, method, path, body, ok = [200]) {
  const res = await call(g, method, path, { body });
  if (!ok.includes(res.status)) throw await failure(g, res);
  return g.read(res, 'json', 'GitHub');
}

/** Whether text is a web address annai may use: https, or http on this computer (for testing). @param {string} u */
function webAddress(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' || (x.protocol === 'http:' && (x.hostname === 'localhost' || x.hostname === '127.0.0.1'));
  } catch {
    return false;
  }
}

/** What can be told without asking GitHub. @param {G} g */
function ready(g) {
  const { both } = g.l10n;
  if (!webAddress(g.base)) throw refuse(g, 'setup', both`Check GitHub's API address: it must be a web address that starts with https://.`);
  if (!NAME.test(g.repo)) throw refuse(g, 'setup', both`Write the repository as owner/name, for example you/annai-backup.`);
  if (!g.token) throw refuse(g, 'setup', both`Paste an access token for the repository, then save.`);
}

/** The repository, refused unless it is private and the token may change it. @param {G} g */
async function repoInfo(g) {
  ready(g);
  const { both } = g.l10n;
  const r = await json(g, 'GET', '');
  if (!isObject(r) || typeof r.full_name !== 'string' || typeof r.default_branch !== 'string') throw unreadable(g);
  if (!r.private) {
    throw refuse(g, 'refused', both`${r.full_name} is public, so anyone could read your trips there. Make it private on GitHub (the repository's Settings, then Change visibility), or choose a private repository.`);
  }
  if (r.permissions?.push === false) throw refuse(g, 'refused', both`The access token can read ${r.full_name} but not change it. Give it Contents: Read and write.`);
  return r;
}

/** @param {G} g */
async function check(g) {
  const r = await repoInfo(g);
  const head = await headOf(g, r.default_branch);
  if (head && head !== 'empty') refuseForeign(g, (await snapshot(g, head)).files);
  return { note: g.l10n.t`Works: annai can reach ${r.full_name}, a private repository.` };
}

/** The branch's last commit: its id, null when there is no such branch, or "empty" for a repository with no commits. @param {G} g @param {string} branch */
async function headOf(g, branch) {
  const res = await call(g, 'GET', `/git/ref/heads/${refPath(branch)}`);
  if (res.status === 404) return null;
  if (res.status === 409) return 'empty';
  if (!res.ok) throw await failure(g, res);
  return shaOf(g, (await g.read(res, 'json', 'GitHub'))?.object?.sha);
}

/** A repository holding anything but annai's own files (and a README and the like) is refused, as Back up now and Save and test both do. @param {G} g @param {Map<string, RemoteFile>} files */
function refuseForeign(g, files) {
  const foreign = [...new Set([...files.keys()].map(top))].filter((t) => !OURS.has(t) && !EXTRAS.test(t));
  if (foreign.length) {
    throw refuse(g, 'refused', g.l10n.both`${g.repo} holds other files (${g.l10n.format.list(foreign.slice(0, 3), 'plain')}), so annai won't back up into it. Make a new private repository for annai's backups.`);
  }
}

/** A commit and its files, by path. @param {G} g @param {string} sha */
async function snapshot(g, sha) {
  const commit = await json(g, 'GET', `/git/commits/${sha}`);
  const tree = await json(g, 'GET', `/git/trees/${shaOf(g, commit?.tree?.sha)}?recursive=1`);
  if (!isObject(tree) || !Array.isArray(tree.tree)) throw unreadable(g);
  if (tree.truncated) throw refuse(g, 'refused', g.l10n.both`${g.repo} holds more files than GitHub lists at once, so annai can't use it. Choose a new private repository.`);
  /** @type {Map<string, RemoteFile>} */
  const files = new Map();
  for (const e of tree.tree) {
    if (isObject(e) && e.type === 'blob' && typeof e.path === 'string' && typeof e.sha === 'string') files.set(e.path, { sha: e.sha, size: Number(e.size) || 0, mode: String(e.mode ?? '100644') });
  }
  return { commit, files };
}

/** A commit as a backup annai lists. @param {{ sha: string, message: string, author?: { date?: string }, committer?: { date?: string } }} c */
function describe(c) {
  const said = typeof c?.message === 'string' ? c.message : '';
  const device = /^Device: (\S+)$/m.exec(said)?.[1];
  const label = /^annai backup from (.+)$/m.exec(said)?.[1];
  return { id: String(c?.sha ?? ''), at: Date.parse(String(c?.author?.date ?? c?.committer?.date ?? '')) || 0, ...(device ? { device } : {}), ...(label ? { label } : {}) };
}

/** A commit annai made: a backup. */
const BACKUP = /^annai backup\b/;

/** @param {G} g */
const message = (g) => `annai backup from ${g.device.label}\n\nDevice: ${g.device.id}\nannai ${g.app}\n`;

/** An empty repository's first commit: GitHub's Git Data API needs one. @param {G} g @returns {Promise<string>} */
async function start(g) {
  const res = await call(g, 'PUT', '/contents/README.md', { body: { message: 'Start annai backups', content: base64(enc.encode(README)) } });
  if (res.status !== 201 && res.status !== 200) throw await failure(g, res);
  return shaOf(g, (await g.read(res, 'json', 'GitHub'))?.commit?.sha);
}

/**
 * Backs up the archive as one commit: its files, plus the README and the like the repository holds.
 * @param {G} g @param {{ blob: Blob }} archive
 * @param {{ base?: string | null, maxUpload?: number, onProgress?: (p: any) => void, maxFile?: number }} [o]
 */
async function put(g, archive, { base = null, maxUpload = Infinity, onProgress = () => {}, maxFile = MAX_FILE } = {}) {
  const { both, format } = g.l10n;
  const repo = await repoInfo(g);
  // Under its name as it is now: a renamed one's old name is answered with a redirect, which an upload doesn't follow. A read does, in Chromium;
  // Linux WebKit leaves the token behind within one address too (test/e2e/redirect.spec.js), so such a read of a private one is refused there and
  // the name has to be corrected. Not measured on an iPhone.
  if (NAME.test(repo.full_name)) g.repo = repo.full_name;
  const branch = repo.default_branch;
  let parent = await headOf(g, branch);
  if (parent === 'empty') parent = await start(g);
  /** @type {Map<string, RemoteFile>} */
  let old = new Map();
  if (parent) {
    const snap = await snapshot(g, parent);
    old = snap.files;
    // A commit made by hand (a README edited on github.com) is no device's backup: the newest backup before it counts (minors 24).
    const remote = BACKUP.test(String(snap.commit?.message ?? '')) ? describe(snap.commit) : (await list(g))[0] ?? describe(snap.commit);
    if (old.has(MANIFEST) && remote.id !== base && remote.device !== g.device.id) throw refuse(g, 'newer', both`There is a newer backup in ${g.repo}.`, { remote });
    refuseForeign(g, old);
  }
  // The backup's files, by git's ids.
  const zipped = await g.zip.ZipReader.open(archive.blob);
  /** @type {string[]} */
  const names = zipped.names();
  /** @type {{ path: string, sha: string, size: number }[]} */
  const entries = [];
  for (const [i, path] of names.entries()) {
    const n = zipped.size(path);
    if (n > maxFile) throw refuse(g, 'refused', both`GitHub can't hold files over ${format.size(maxFile)}, and ${shown(path)} is ${format.size(n)}. Remove it from annai, or back up to another kind of place.`);
    entries.push({ path, sha: await blobId(await zipped.read(path)), size: n });
    onProgress({ phase: 'checking', done: i + 1, total: names.length });
  }
  const extras = [...old].filter(([path]) => EXTRAS.test(top(path))).map(([path, f]) => ({ path, sha: f.sha, mode: f.mode }));
  /** @type {string} */
  let want;
  try {
    want = await treeId([...entries, ...extras]);
  } catch (e) {
    if (e instanceof GitPathError) throw refuse(g, 'refused', pathWords(g.l10n, e));
    throw e;
  }
  // What GitHub doesn't have yet, each content once.
  const have = new Set([...old.values()].map((f) => f.sha));
  /** @type {typeof entries} */
  const send = [];
  for (const e of entries) if (!have.has(e.sha) && !send.some((s) => s.sha === e.sha)) send.push(e);
  const bytes = send.reduce((n, e) => n + e.size, 0);
  if (bytes > maxUpload) throw refuse(g, 'large', both`This backup would upload ${format.size(bytes)}.`, { bytes });
  /** @type {Map<string, string>} content id → text sent inside the tree request */
  const inline = new Map();
  let room = INLINE_TOTAL;
  for (const [i, e] of send.entries()) {
    const content = await zipped.read(e.path);
    const text = e.size <= INLINE_MAX && e.size <= room && !g.seen.has(e.sha) ? asText(content) : null;
    if (text !== null) {
      inline.set(e.sha, text);
      room -= e.size;
    } else {
      await upload(g, e, content);
    }
    onProgress({ phase: 'uploading', done: i + 1, total: send.length });
  }
  const tree = [
    ...entries.map((e) => (inline.has(e.sha)
      ? { path: e.path, mode: '100644', type: 'blob', content: inline.get(e.sha) }
      : { path: e.path, mode: '100644', type: 'blob', sha: e.sha })),
    ...extras.map((e) => ({ path: e.path, mode: e.mode, type: 'blob', sha: e.sha })),
  ];
  const made = await json(g, 'POST', '/git/trees', { tree }, [201]);
  if (made?.sha !== want) throw refuse(g, 'other', both`GitHub stored this backup differently from what annai sent, so annai didn't keep it. annai tries again later.`);
  for (const sha of inline.keys()) g.seen.add(sha);
  const commit = await json(g, 'POST', '/git/commits', { message: message(g), tree: want, parents: parent ? [parent] : [] }, [201]);
  const commitSha = shaOf(g, commit?.sha);
  const moved = parent
    ? await call(g, 'PATCH', `/git/refs/heads/${refPath(branch)}`, { body: { sha: commitSha, force: false } })
    : await call(g, 'POST', '/git/refs', { body: { ref: `refs/heads/${branch}`, sha: commitSha } });
  if (moved.status === 422) {
    const [remote] = await list(g).catch(() => []);
    // This backup itself, where a request whose answer was lost had already set the branch.
    if (remote?.id !== commitSha) throw refuse(g, 'newer', both`Another device backed up to ${g.repo} at the same moment.`, { remote: remote ?? { id: '', at: Date.now() } });
  } else if (!moved.ok) throw await failure(g, moved);
  return { id: commitSha, at: Date.parse(String(commit?.author?.date ?? '')) || Date.now(), uploaded: bytes, files: send.length };
}

/** Sends one file as a blob, unless GitHub has it already (an unfinished try may have left it). @param {G} g @param {{ path: string, sha: string }} e @param {Uint8Array} bytes */
async function upload(g, e, bytes) {
  if (g.seen.has(e.sha)) return;
  const there = await call(g, 'HEAD', `/git/blobs/${e.sha}`);
  if (there.status !== 200) {
    // A large file the link loses leaves nothing at GitHub, and costs its bytes at each try: it goes once a try, and the wait grows (from 700 kB, as at Forgejo).
    const large = bytes.length >= 700_000;
    const res = await call(g, 'POST', '/git/blobs', { body: { content: base64(bytes), encoding: 'base64' }, ...(large ? { once: true } : {}) }).catch((e) => {
      throw large && ['unreachable', 'quiet'].includes(e?.said?.code) ? new g.TargetError('other', e.message, { shown: e.shown }) : e;
    });
    if (res.status !== 201) throw await failure(g, res);
    if ((await g.read(res, 'json', 'GitHub'))?.sha !== e.sha) throw refuse(g, 'other', g.l10n.both`GitHub stored ${shown(e.path)} differently from what annai sent. annai tries again later.`);
  }
  g.seen.add(e.sha);
}

/** The backups on the default branch, newest first. @param {G} g */
async function list(g) {
  const r = await repoInfo(g);
  const res = await call(g, 'GET', `/commits?sha=${encodeURIComponent(r.default_branch)}&per_page=30`);
  if (res.status === 409) return [];
  if (!res.ok) throw await failure(g, res);
  /** @type {any[]} */
  const commits = await g.read(res, 'json', 'GitHub');
  if (!Array.isArray(commits)) throw unreadable(g);
  return commits.filter((c) => isObject(c) && typeof c.sha === 'string' && BACKUP.test(String(c.commit?.message ?? '')))
    .map((c) => describe({ sha: c.sha, message: c.commit.message, author: c.commit.author, committer: c.commit.committer }));
}

/** A backup's annai-archive.json, read. @param {G} g @param {Uint8Array} bytes */
function manifestOf(g, bytes) {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw refuse(g, 'other', g.l10n.both`This backup is damaged: its annai-archive.json is not readable.`);
  }
}

/**
 * What one backup holds, from its annai-archive.json alone: one request, the file at that commit through the contents API
 * (a commit is a ref it takes; the raw media type gives the bytes up to 100 MB), whatever the number of files. The import screen
 * previews with this, and the files come when the user imports (get).
 * @param {G} g @param {string} id
 */
async function peek(g, id) {
  ready(g);
  g.signal?.throwIfAborted();
  const { both } = g.l10n;
  if (!/^[0-9a-f]{40}$/.test(id)) throw refuse(g, 'missing', both`That backup isn't in ${g.repo} on GitHub.`);
  const res = await call(g, 'GET', `/contents/${MANIFEST}?ref=${id}`, { raw: true });
  if (res.status === 404) throw refuse(g, 'missing', both`That commit isn't an annai backup.`);
  if (!res.ok) throw await failure(g, res);
  return manifestOf(g, /** @type {Uint8Array} */ (await g.read(res, 'bytes', 'GitHub', { max: MANIFEST_MAX })));
}

/**
 * One backup, as an archive file annai opens on its import screen: the files the backup's
 * annai-archive.json names, read from that commit.
 * @param {G} g @param {string} id @param {{ onProgress?: (p: any) => void }} [o]
 */
async function get(g, id, { onProgress = () => {} } = {}) {
  ready(g);
  const { both } = g.l10n;
  const { files } = await snapshot(g, id);
  const m = files.get(MANIFEST);
  if (!m) throw refuse(g, 'missing', both`That commit isn't an annai backup.`);
  const manifestBytes = await blob(g, m.sha, MANIFEST_MAX);
  const manifest = manifestOf(g, manifestBytes);
  const lists = [manifest?.files, manifest?.blobs, manifest?.extras].map((l) => (Array.isArray(l) ? l : []));
  const named = lists.flat().map((x) => x?.name);
  const names = [...new Set(named.filter((n) => typeof n === 'string' && n !== MANIFEST))];
  for (const name of names) if (!files.has(name)) throw refuse(g, 'missing', both`This backup is damaged: ${shown(name)} is missing from GitHub.`);
  const out = await readInOrder(`${g.base} ${g.repo} ${id}`, names, (name) => blob(g, /** @type {{ sha: string }} */ (files.get(name)).sha), { zip: g.zip, signal: g.signal, onProgress });
  await out.add(MANIFEST, manifestBytes, { compress: false });
  return out.finish();
}

/** One file's bytes, at most max of them (GitHub holds none larger than MAX_FILE). @param {G} g @param {string} sha @param {number} [max] */
async function blob(g, sha, max = MAX_FILE) {
  const res = await call(g, 'GET', `/git/blobs/${sha}`, { raw: true });
  if (!res.ok) throw await failure(g, res);
  return /** @type {Uint8Array} */ (await g.read(res, 'bytes', 'GitHub', { max }));
}

import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

/**
 * A stand-in for GitHub's gists as its documentation gives them (docs.github.com, "REST API endpoints for gists", "Permissions required for
 * fine-grained personal access tokens", "Rate limits for the REST API", read 2026-12-24): POST, PATCH, DELETE and GET (HEAD) of api.github.com/gists, and
 * the files at gist.githubusercontent.com, of a version or the newest. What the documentation doesn't say and this takes as so: a gist of another
 * account is a 404 to a change; the raw address without its version gives the newest. Both hosts are on one port here: at() says where.
 * @typedef {{ login: string, gists: 'write' | 'none' | 'classic' }} Account gists: the token's right; classic: an older kind of token without it, told 404
 * @typedef {{ id: string, owner: string, public: boolean, description: string, name: string, versions: { sha: string, text: string }[] }} Gist
 * @typedef {{ method: string, url: string, headers: http.IncomingHttpHeaders, body: string }} Seen
 */

const EXPOSE = 'ETag, Link, Location, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Used, X-RateLimit-Reset, X-GitHub-Request-Id';
const API = 'https://api.github.com';
const RAW = 'https://gist.githubusercontent.com';
/** What the API's JSON gives of a file, and what the raw address gives. */
const JSON_MAX = 1_000_000;
const RAW_MAX = 10_000_000;

/** @param {{ accounts?: Record<string, Account> }} [o] by token */
export async function startGists({ accounts = { github_pat_mia: { login: 'mia-example', gists: 'write' } } } = {}) {
  /** @type {Map<string, Gist>} */
  const gists = new Map();
  /** @type {Seen[]} */
  const seen = [];
  /** What comes next instead of the answer, by method. @type {{ method: string, act: (res: http.ServerResponse, answer: () => void) => void }[]} */
  const instead = [];

  /** @param {Gist} g */
  const json = (g) => {
    const { sha, text } = g.versions[g.versions.length - 1];
    return {
      url: `${API}/gists/${g.id}`, id: g.id, html_url: `https://gist.github.com/${g.id}`, public: g.public, description: g.description, truncated: false,
      files: { [g.name]: { filename: g.name, type: 'text/plain', language: 'Text', raw_url: `${RAW}/${g.owner}/${g.id}/raw/${sha}/${g.name}`, size: text.length, truncated: text.length > JSON_MAX, content: text.slice(0, JSON_MAX) } },
      owner: { login: g.owner },
    };
  };
  /** @param {string} text */
  const version = (text) => ({ sha: createHash('sha1').update(`blob ${text.length}\0${text}`).digest('hex'), text });

  /** @param {Seen} r @returns {{ status: number, json?: any, text?: string, headers?: Record<string, string> }} */
  function answer({ method, url, headers, body }) {
    if (method === 'OPTIONS') return { status: 204, headers: { 'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE', 'access-control-allow-headers': 'Authorization, Content-Type, X-GitHub-Api-Version', 'access-control-max-age': '86400' } };
    const missing = { status: 404, json: { message: 'Not Found', documentation_url: 'https://docs.github.com/rest', status: '404' } };
    const raw = /^\/raw-host\/([\w-]+)\/([0-9a-f]+)\/raw(?:\/([0-9a-f]{40}))?\/([^/]+)$/.exec(url);
    if (raw) {
      const g = gists.get(raw[2]);
      const v = raw[3] ? g?.versions.find((x) => x.sha === raw[3]) : g?.versions.at(-1);
      return !g || g.owner !== raw[1] || g.name !== raw[4] || !v || v.text.length > RAW_MAX ? { status: 404, text: '404: Not Found' }
        : { status: 200, text: v.text, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'max-age=300', 'x-content-type-options': 'nosniff' } };
    }
    const who = accounts[String(headers.authorization ?? '').replace(/^Bearer /, '')];
    if (!who) return { status: 401, json: { message: 'Bad credentials', documentation_url: 'https://docs.github.com/rest', status: '401' } };
    const at = /^\/gists(?:\/([0-9a-f]+))?$/.exec(url);
    if (!at) return missing;
    const g = at[1] ? gists.get(at[1]) : undefined;
    if (method === 'GET' || method === 'HEAD') return g ? { status: 200, json: json(g) } : missing;
    if (who.gists === 'none') return { status: 403, json: { message: 'Resource not accessible by personal access token', documentation_url: 'https://docs.github.com/rest/gists/gists', status: '403' } };
    if (who.gists === 'classic') return missing;
    const [[name, file] = []] = Object.entries((body ? JSON.parse(body) : {}).files ?? {});
    if (method === 'POST' && !at[1]) {
      const { description = '', public: open = false } = JSON.parse(body);
      if (!name || !(/** @type {any} */ (file)?.content)) return { status: 422, json: { message: 'Validation Failed', status: '422' } };
      const id = randomBytes(16).toString('hex');
      gists.set(id, { id, owner: who.login, public: open, description, name, versions: [version(/** @type {any} */ (file).content)] });
      return { status: 201, json: json(/** @type {Gist} */ (gists.get(id))), headers: { location: `${API}/gists/${id}` } };
    }
    if (!g || g.owner !== who.login) return missing;
    if (method === 'DELETE') {
      gists.delete(g.id);
      return { status: 204 };
    }
    if (method !== 'PATCH') return missing;
    if (name !== g.name || !(/** @type {any} */ (file)?.content)) return { status: 422, json: { message: 'Validation Failed', status: '422' } };
    g.versions.push(version(/** @type {any} */ (file).content));
    return { status: 200, json: json(g) };
  }

  const server = http.createServer((req, res) => {
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const r = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
      if (r.method !== 'OPTIONS') seen.push(r);
      const say = () => {
        const a = answer(r);
        const payload = a.text ?? (a.json ? JSON.stringify(a.json) : '');
        if (res.destroyed) return;
        // One request a connection: a browser sends a request again by itself when a connection it used before closes without an answer, which
        // would swallow a drop (Chromium does).
        res.writeHead(a.status, { connection: 'close', 'access-control-allow-origin': '*', 'access-control-expose-headers': EXPOSE, ...(a.json ? { 'content-type': 'application/json; charset=utf-8' } : {}), ...a.headers });
        res.end(r.method === 'HEAD' ? undefined : payload);
      };
      const i = instead.findIndex((x) => x.method === r.method);
      if (i < 0) say();
      else instead.splice(i, 1)[0].act(res, say);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  return {
    origin, gists, seen, accounts,
    /** Where an address of GitHub's is here. @param {string} url */
    at: (url) => url.replace(API, origin).replace(RAW, `${origin}/raw-host`),
    /** The next request of this kind is answered so instead. @param {string} method @param {number} status @param {{ headers?: Record<string, string>, body?: string }} [o] */
    refuse(method, status, { headers = {}, body = '{"message":"no"}' } = {}) {
      instead.push({ method, act: (res) => { res.writeHead(status, { connection: 'close', 'access-control-allow-origin': '*', 'access-control-expose-headers': EXPOSE, 'content-type': 'application/json', ...headers }); res.end(body); } });
    },
    /** The connection breaks at the next request of this kind: before GitHub took it, or (done) once it did, its answer lost. @param {string} method @param {{ done?: boolean }} [o] */
    drop(method, { done = false } = {}) {
      instead.push({ method, act: (res, say) => { if (done) { res.socket?.destroy(); say(); } else res.socket?.destroy(); } });
    },
    /** The next request of this kind is never answered; the promise is for when it came. @param {string} method @returns {Promise<void>} */
    hang: (method) => new Promise((came) => { instead.push({ method, act: () => came() }); }),
    stop: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve(undefined));
    }),
  };
}

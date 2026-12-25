import http from 'node:http';

/**
 * A stand-in for the part of GitLab's REST API that annai's GitLab backups use: a project, its generic packages (put, list, get, delete)
 * and what each kind of token may do. Tests run it on a port of its own (port 0).
 *
 * MEASURED, gitlab.com, 2026-12-24 21:34 to 21:42 PST: a preflight for the PUT with private-token answers 200, any origin, the headers
 * asked, max-age 7200; an answer that refuses carries allow-origin too; no token is 401; a public project's package file comes with no redirect.
 * BY READING, 2026-12-24 21:59 to 22:20 PST, gitlab.com/gitlab-org/gitlab, branch master; test/live/gitlab-live.test.js asks a real server:
 * - lib/api/generic_packages.rb, lib/api/project_packages.rb and app/services/packages/generic/create_package_file_service.rb: the routes, their
 *   answers, and that a package and its file are made in one step once the upload is whole. Under one name and version, files add up.
 * - lib/api/helpers.rb: "401 Unauthorized", "404 Project Not Found"; a renamed or moved project sends GET on (301) and refuses the rest (405),
 *   but the generic file routes (lib/api/generic_packages.rb) look the project up without that check: a file goes up at the old path too.
 * - lib/api/helpers/packages_helpers.rb: a project whose registry is off answers 403.
 * - lib/api/api_guard.rb, doc/auth/tokens/fine_grained_access_tokens.md: an expired or revoked token, one without the scope or the permission.
 * - lib/api/entities/project.rb: visibility, and package_registry_access_level: disabled, private, enabled or public.
 * - doc/administration/object_storage.md: with files in object storage a download is sent on (302), and download_mode=proxy changes that only
 *   where the server's owner allows it, which is not the default.
 * - config/application.rb: which headers a web page may read; Retry-After isn't one.
 * - doc/api/packages.md: 20 packages a page unless asked, 100 at most, oldest first; the name filter is a fuzzy one.
 * NOT KNOWN: the words of the 403 for a missing permission past "[Package: Delete]", and whether a fine-grained token for another project
 * gets 403 or 404.
 *
 * @typedef {{ expired?: boolean, revoked?: boolean, scope?: 'api' | 'read_api', may?: string[], projects?: string[], role?: 'developer' }} Token
 *   scope: an older token's, for the whole account; may: a fine-grained one's permissions ("Package: Read"), in projects alone;
 *   role: a member who may publish packages and not delete them
 * @typedef {{ id: number, path: string, was: string[], visibility: string, registry: string }} Project  was: its paths before
 * @typedef {{ id: number, project: number, name: string, version: string, created: number, gone: boolean, files: { name: string, data: Buffer }[] }} Package
 */

export const PROJECT = 'me/annai-backup';
export const TOKEN = 'glpat-stand-in-0001';
const RIGHTS = ['Project: Read', 'Package: Create', 'Package: Read', 'Package: Delete'];

/** A fine-grained token with every right annai asks for, but those left out. @param {string[]} [without] @param {string[]} [projects] @returns {Token} */
export const fine = (without = [], projects = [PROJECT]) => ({ may: RIGHTS.filter((r) => !without.includes(r)), projects });

/**
 * @param {{ projects?: Record<string, { visibility?: string, registry?: string, was?: string[] }>, tokens?: Record<string, Token>,
 *   elsewhere?: boolean | 'or proxy', maxBody?: number }} [o]
 *   elsewhere: the files are in object storage, at another address, as such a server is set up by default; "or proxy": its owner lets
 *   download_mode decide; maxBody: a proxy in front refuses larger requests, with an answer no web page may read
 */
export async function startGitLab({ projects = { [PROJECT]: {} }, tokens = { [TOKEN]: fine() }, elsewhere = false, maxBody = Infinity } = {}) {
  /** @type {Project[]} */
  const all = Object.entries(projects).map(([path, p], i) => ({ id: i + 1, path, was: p.was ?? [], visibility: p.visibility ?? 'private', registry: p.registry ?? 'enabled' }));
  /** @type {Package[]} */
  const packages = [];
  /** @type {{ method: string, path: string, status: number }[]} status 0: no answer was sent */
  const log = [];
  /** @type {import('node:http').IncomingHttpHeaders[]} what the object storage was sent */
  const stored = [];
  /** @type {{ method: string, status: number, body: string, type?: string, readable?: boolean, headers?: Record<string, string> } | null} */
  let next = null;
  /** @type {{ method: string, when: 'halfway' | 'after' } | null} */
  let drop = null;
  let ids = 0;

  const store = http.createServer((req, res) => {
    stored.push(req.headers);
    res.writeHead(200, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'private-token' });
    res.end('from the store');
  });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = req.method ?? 'GET';
    /** @param {number} status @param {any} [body] @param {Record<string, string>} [headers] @param {boolean} [readable] by a web page */
    const reply = (status, body = '', headers = {}, readable = url.pathname.startsWith('/api/')) => {
      const raw = typeof body === 'string' || Buffer.isBuffer(body);
      log.push({ method, path: `${url.pathname}${url.search}`, status });
      res.writeHead(status, { ...(readable ? { 'access-control-allow-origin': '*' } : {}), ...(raw ? {} : { 'content-type': 'application/json' }), ...headers });
      res.end(raw ? body : JSON.stringify(body));
    };
    if (method === 'OPTIONS') {
      return reply(200, '', { 'access-control-allow-methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS', 'access-control-allow-headers': String(req.headers['access-control-request-headers'] ?? ''), 'access-control-max-age': '7200' });
    }
    if (drop?.method === method && drop.when === 'halfway') {
      drop = null;
      log.push({ method, path: url.pathname, status: 0 });
      req.once('data', () => req.socket.destroy());
      return;
    }
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      if (next?.method === method) {
        const n = next;
        next = null;
        return reply(n.status, n.body, { 'content-type': n.type ?? 'application/json', ...n.headers }, n.readable ?? true);
      }
      if (body.length > maxBody) return reply(413, '<html><title>413 Request Entity Too Large</title></html>', { 'content-type': 'text/html' }, false);
      if (!url.pathname.startsWith('/api/v4/')) return reply(200, '<!DOCTYPE html><title>Sign in</title>', { 'content-type': 'text/html' });
      const lost = drop?.method === method;
      if (lost) drop = null;
      answer(url, method, String(req.headers['private-token'] ?? ''), body, lost ? () => {
        log.push({ method, path: url.pathname, status: 0 });
        req.socket.destroy();
      } : reply);
    });
  });

  /** @param {URL} url @param {string} method @param {string} key @param {Buffer} body @param {(status: number, body?: any, headers?: Record<string, string>) => void} reply */
  function answer(url, method, key, body, reply) {
    const no = (/** @type {number} */ status, /** @type {string} */ message) => reply(status, { message });
    const bad = (/** @type {number} */ status, /** @type {string} */ error, /** @type {string} */ error_description, more = {}) => reply(status, { error, error_description, ...more });
    const [, named, rest] = /^\/api\/v4\/projects\/([^/]+)(\/.*)?$/.exec(url.pathname) ?? [];
    if (!named) return no(404, '404 Not Found');
    const file = /^\/packages\/generic\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(rest ?? '');
    const one = /^\/packages\/(\d+)$/.exec(rest ?? '');
    const right = !rest ? 'Project: Read' : method === 'PUT' ? 'Package: Create' : method === 'DELETE' ? 'Package: Delete' : 'Package: Read';
    // The token, before the project.
    const token = Object.hasOwn(tokens, key) ? tokens[key] : null;
    if (!token) return no(401, '401 Unauthorized');
    if (token.expired) return bad(401, 'invalid_token', 'Token is expired. You can either do re-authorization or token refresh.');
    if (token.revoked) return bad(401, 'invalid_token', 'Token was revoked. You have to re-authorize from the user.');
    if (token.scope === 'read_api' && method !== 'GET') return bad(403, 'insufficient_scope', 'The request requires higher privileges than provided by the access token.', { scope: 'api' });
    const id = decodeURIComponent(named);
    const project = all.find((p) => p.path === id || String(p.id) === id || p.was.includes(id));
    if (project && token.may && !(token.may.includes(right) && [project.path, ...project.was].some((p) => token.projects?.includes(p)))) {
      return bad(403, 'insufficient_granular_scope', `Access denied: Your fine-grained personal access token lacks the required permissions: [${right}].`);
    }
    if (!project) return no(404, '404 Project Not Found');
    if (project.was.includes(id) && !file) {
      return method === 'GET' ? reply(301, '', { location: `${origin}/api/v4/projects/${project.id}${rest ?? ''}` }) : no(405, 'Non GET methods are not allowed for moved projects');
    }
    if (!rest) return method === 'GET' ? reply(200, { id: project.id, path_with_namespace: project.path, visibility: project.visibility, packages_enabled: project.registry !== 'disabled', package_registry_access_level: project.registry }) : no(405, '405 Method Not Allowed');
    if (project.registry === 'disabled' || (method === 'DELETE' && token.role === 'developer')) return no(403, '403 Forbidden');
    const here = packages.filter((p) => p.project === project.id && !p.gone);
    if (file) {
      const [name, version, fileName] = file.slice(1).map(decodeURIComponent);
      const had = here.find((p) => p.name === name && p.version === version);
      if (method === 'PUT') {
        if (!/^[A-Za-z0-9._\-+]+$/.test(name)) return reply(400, { error: 'package_name is invalid' });
        if (!/^(?!.*\.\.)[\w+.-]+$/.test(version)) return reply(400, { error: 'package_version is invalid' });
        if (!/^(?![~@])[A-Za-z0-9._\-+~@]+(?<![~@])$/.test(fileName)) return reply(400, { error: 'file_name is invalid' });
        if (had) had.files.push({ name: fileName, data: body });
        else packages.push({ id: ++ids, project: project.id, name, version, created: Date.now() + ids / 1000, gone: false, files: [{ name: fileName, data: body }] });
        return no(201, '201 Created');
      }
      const f = had?.files.findLast((x) => x.name === fileName);
      if (!f) return no(404, '404 Not Found');
      if (elsewhere === true || (elsewhere && url.searchParams.get('download_mode') !== 'proxy')) return reply(302, '', { location: `${storeOrigin}/packages/${had?.id}?X-Amz-Signature=stand-in` });
      return reply(200, f.data, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${fileName}"` });
    }
    if (one && method === 'DELETE') {
      const p = here.find((x) => x.id === Number(one[1]));
      if (!p) return no(404, '404 Not found');
      p.gone = true;
      return reply(204);
    }
    if (rest !== '/packages' || method !== 'GET') return no(404, '404 Not Found');
    const q = url.searchParams;
    const found = here.filter((p) => p.name.toLowerCase().includes((q.get('package_name') ?? '').toLowerCase()) && (!q.get('package_version') || p.version === q.get('package_version')))
      .sort((a, b) => (q.get('sort') === 'desc' ? b.created - a.created : a.created - b.created));
    const per = Math.min(100, Number(q.get('per_page')) || 20);
    const from = ((Number(q.get('page')) || 1) - 1) * per;
    return reply(200, found.slice(from, from + per).map((p) => ({ id: p.id, name: p.name, version: p.version, package_type: 'generic', status: 'default', created_at: new Date(p.created).toISOString(), pipelines: [], tags: [] })));
  }

  const listen = (/** @type {http.Server} */ s) => new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (s.address()).port}`)));
  const [origin, storeOrigin] = /** @type {string[]} */ (await Promise.all([listen(server), listen(store)]));
  return {
    origin, log, stored,
    project: (path = PROJECT) => /** @type {Project} */ (all.find((p) => p.path === path)),
    /** The packages there now, oldest first, by "name version", each with its newest file. @param {string} [path] */
    packages: (path = PROJECT) => new Map(packages.filter((p) => !p.gone && all[p.project - 1].path === path).map((p) => [`${p.name} ${p.version}`, /** @type {{ data: Buffer }} */ (p.files.at(-1)).data])),
    /** The next request with this method gets this answer instead. @param {NonNullable<typeof next>} n */
    answerNext: (n) => { next = n; },
    /** The next request with this method loses its connection: halfway through its body, or once GitLab has done it. @param {string} method @param {'halfway' | 'after'} when */
    dropNext: (method, when) => { drop = { method, when }; },
    stop: () => Promise.all([server, store].map((s) => new Promise((resolve) => {
      s.closeAllConnections?.();
      s.close(() => resolve(undefined));
    }))),
  };
}

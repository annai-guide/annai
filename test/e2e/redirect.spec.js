import { test, expect } from '@playwright/test';
import http from 'node:http';
import { FIRST_DRAW } from './helpers.js';

// What a browser does with a redirect, which net.js's rule for tools' and plugins' requests rests on: a token in Authorization stays behind at
// another origin (within one it goes on in Chromium; Linux WebKit leaves it behind there too), and a request that is to follow none shows only that
// there was one. Node's fetch does the same by the
// standard (test/unit/request-redirect.test.js); this is the engines themselves.

/** A server on this machine that any web app may call, answering with redirects where told to; seen: what reached it. @param {(path: string) => string | null} [to] */
async function server(to = () => null) {
  /** @type {{ method: string, path: string, authorization: string | null, body: string }[]} */
  const seen = [];
  const s = http.createServer((req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Api-Key', 'Access-Control-Allow-Methods': 'GET, POST, PUT' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors).end(); return; }
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const path = req.url ?? '/';
      seen.push({ method: req.method ?? '', path, authorization: req.headers.authorization ?? null, body });
      const next = to(path);
      if (next) res.writeHead(307, { ...cors, Location: next }).end();
      else res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end('{"ok":true}');
    });
  });
  await new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(undefined)));
  return {
    seen, origin: `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (s.address()).port}`,
    close: () => { s.closeAllConnections(); s.close(); },
  };
}

test("a tool's or plugin's request with a body or a key follows no redirect; a read with a token does, and leaves the token behind at another origin", async ({ page, browserName }) => {
  const other = await server();
  const first = await server((path) => (path === '/away' ? `${other.origin}/there` : path === '/moved' ? '/here' : null));
  try {
    await page.goto('/');
    await expect(page.locator('main.view > *').first()).toBeVisible(FIRST_DRAW);
    const got = await page.evaluate(async (origin) => {
      const load = (/** @type {string} */ u) => import(u);
      const { tracedFetch } = await load('/src/core/agent/net.js');
      // A store that keeps no keys, and no log.
      const store = { tx: async (/** @type {any} */ _stores, /** @type {any} */ _mode, /** @type {any} */ fn) => fn({ listSecretIds: async () => [] }) };
      const get = tracedFetch(store, 'sys', { tool: 'plugin:x' });
      const ask = (/** @type {string} */ path, /** @type {any} */ init) => get(`${origin}${path}`, init).then((/** @type {Response} */ r) => r.status, (/** @type {any} */ e) => e.kind);
      const authorization = 'Bearer made-up-token-1';
      return {
        upload: await ask('/away', { method: 'PUT', headers: { authorization, 'content-type': 'text/plain' }, body: 'a backup' }),
        key: await ask('/away', { headers: { 'x-api-key': 'made-up-key-1' } }),
        nearby: await ask('/moved', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
        plain: await ask('/here', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
        readAway: await ask('/away', { headers: { authorization } }),
        readMoved: await ask('/moved', { headers: { authorization } }),
      };
    }, first.origin);
    expect(got).toEqual({ upload: 'redirect', key: 'redirect', nearby: 'redirect', plain: 200, readAway: 200, readMoved: 200 });
    expect(other.seen).toEqual([{ method: 'GET', path: '/there', authorization: null, body: '' }]);
    // Within one address the token may go along. Linux WebKit keeps it or drops it by chance (11 and 1 of 12 runs, 2026-12-25), Chromium keeps it.
    const here = first.seen.filter((r) => r.path === '/here').map((r) => [r.method, r.authorization]);
    expect(here).toEqual([['POST', null], ['GET', browserName === 'webkit' && here[1]?.[1] === null ? null : 'Bearer made-up-token-1']]);
  } finally {
    first.close();
    other.close();
  }
});

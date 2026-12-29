import http from 'node:http';
import { makeRelay, ownLimiter, subscriptionName } from '../../relay/src/relay.js';
import { startRelay } from '../../relay/serve.mjs';
import { memoryNamespace } from '../../relay/memory.js';
import { newVapidJwk, readVapidKey } from '../../relay/src/vapid.js';
import { toB64u } from '../../relay/src/b64.js';

export const APP = 'https://annai.guide';
export const ENDPOINT = 'https://web.push.apple.com/QGuQyavXutnMei7Ldr5a6zf_deadbeef';
export const T0 = Date.parse('2026-11-27T08:00:00Z');
export const MIN = 60_000;
/** A cancel token, as the page makes one. */
export const token = () => toB64u(crypto.getRandomValues(new Uint8Array(32)));
/** n random bytes, base64url. @param {number} n */
export const bytes = (n) => toB64u(crypto.getRandomValues(new Uint8Array(n)));

/**
 * A relay in memory on a clock the test moves. It sends to a recorder that answers 201, or the
 * statuses given in turn (0: no connection), unless send is given (the real fetch, to a stand-in).
 * limit: null leaves the rate-limit binding out (the relay's own limiter); timeout: how long a send may take, in ms.
 * @param {{ limit?: number | null, statuses?: number[], send?: (url: string, init: any) => Promise<Response>, extraPushOrigins?: string[], subject?: string, timeout?: number }} [o]
 */
export async function relayKit({ limit = 300, statuses = [], send, extraPushOrigins = [], subject, timeout } = {}) {
  let t = T0;
  /** @type {{ url: string, init: any }[]} */
  const sent = [];
  const answers = [...statuses];
  const record = async (/** @type {string} */ url, /** @type {any} */ init) => {
    sent.push({ url, init });
    const s = answers.shift() ?? 201;
    if (s === 0) throw new TypeError('fetch failed');
    return new Response(null, { status: s });
  };
  const { worker, PushRelay } = makeRelay({ now: () => t, send: send ?? record, ...(timeout ? { timeout } : {}) });
  const jwk = await newVapidJwk();
  /** @type {any} */
  const env = { VAPID_KEY: jwk, ORIGINS: `${APP}, http://127.0.0.1:8790`, EXTRA_PUSH_ORIGINS: extraPushOrigins.join(','), ...(limit === null ? {} : { LIMIT: ownLimiter(() => t, limit) }), ...(subject ? { VAPID_SUBJECT: subject } : {}) };
  env.RELAY = memoryNamespace(PushRelay, env, { now: () => t, timers: false });
  const key = (await readVapidKey(jwk)).publicKey;
  /**
   * @param {string} method @param {string} path
   * @param {{ body?: any, token?: string, origin?: string, ip?: string, headers?: Record<string, string> }} [o]
   */
  const call = async (method, path, o = {}) => {
    const headers = new Headers(o.headers ?? {});
    if (o.token) headers.set('Authorization', `Bearer ${o.token}`);
    if (o.origin) headers.set('Origin', o.origin);
    headers.set('CF-Connecting-IP', o.ip ?? '203.0.113.7');
    if (o.body !== undefined) headers.set('Content-Type', 'application/json');
    const body = o.body === undefined ? undefined : typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
    const res = await worker.fetch(new Request(`https://push.annai.guide${path}`, { method, headers, body }), env);
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  };
  const object = async (/** @type {string} */ endpoint) => env.RELAY.objects.get(await subscriptionName(endpoint));
  return {
    env, key, sent, call, object,
    /** A request as it is, to the Worker. @param {Request} req */
    raw: (req) => worker.fetch(req, env),
    /**
     * The subscription has had a push through the relay (choice 13), written straight into its object, so a test
     * can hold more than 3 reminders, or ones further ahead, without a send of its own.
     */
    async confirm(endpoint = ENDPOINT) {
      const name = await subscriptionName(endpoint);
      env.RELAY.get(env.RELAY.idFromName(name));
      await env.RELAY.objects.get(name)?.storage.put('confirmed', { at: t });
    },
    /** A valid schedule request's body, changed by o. @param {Record<string, any>} [o] */
    reminder: (o = {}) => ({ endpoint: ENDPOINT, key, sendAt: t + 10 * MIN, ttl: 3600, payload: bytes(3174), ...o }),
    now: () => t,
    /** Moves the clock, and fires the alarms that came due. @param {number} ms */
    async after(ms) {
      t += ms;
      await env.RELAY.runDue();
    },
    /** @returns {Promise<any[]>} every reminder waiting, in every object */
    waiting: () => env.RELAY.waiting(),
    /** Every key stored in a subscription's object. */
    async stored(endpoint = ENDPOINT) {
      return (await object(endpoint))?.storage.keys() ?? [];
    },
    /** The object's alarm. */
    async alarm(endpoint = ENDPOINT) {
      return (await object(endpoint))?.storage.alarm ?? null;
    },
  };
}

/**
 * A port of this machine that was opened and closed, so a connection to it is refused. (Not a low one such as 9: fetch refuses that port
 * by itself, as a "bad port", and never connects.)
 */
export async function closedPort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Gives the made-up name two.invalid two addresses, as a name can have: for Node's --import, before a script that asks it. */
export const TWO_ADDRESSES = `data:text/javascript,${encodeURIComponent(`import dns from 'node:dns';
const real = dns.lookup;
dns.lookup = (name, options, done) => (name === 'two.invalid' ? done(null, [{ address: '127.0.0.1', family: 4 }, { address: '127.0.0.2', family: 4 }]) : real(name, options, done));`)}`;

/**
 * The Node relay (relay/serve.mjs) behind a proxy, as push.annai.guide is: each request goes on to it and its answer comes back, but for
 * one the test answers instead. sent: what the relay sent, which is nothing in a check.
 * @param {import('node:test').TestContext} t
 */
export async function relayBehind(t) {
  /** @type {string[]} */
  const sent = [];
  const relay = await startRelay({ jwk: await newVapidJwk(), limit: 1000, send: async (url) => { sent.push(url); return new Response(null, { status: 201 }); } });
  const site = {
    address: '', key: relay.key, env: relay.env, sent, asked: /** @type {string[]} */ ([]),
    instead: /** @type {(line: string) => { status: number, body?: string } | null} */ (() => null),
    /** Takes the relay away: a connection to its address is refused from then on. */
    async close() { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); },
  };
  const server = http.createServer(async (req, res) => {
    const line = `${req.method} ${req.url}`;
    site.asked.push(line);
    /** @type {Buffer[]} */
    const parts = [];
    for await (const part of req) parts.push(part);
    const own = site.instead(line);
    if (own) { res.writeHead(own.status).end(own.body); return; }
    const answer = await fetch(relay.origin + req.url, { method: req.method, headers: { Authorization: req.headers.authorization ?? '' }, ...(parts.length ? { body: Buffer.concat(parts) } : {}) });
    res.writeHead(answer.status).end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(async () => { server.closeAllConnections(); server.close(); await relay.close(); });
  site.address = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  return site;
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, stat, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startRelay, PER_DAY } from '../../relay/serve.mjs';
import { subscriptionName } from '../../relay/src/relay.js';
import { memoryNamespace } from '../../relay/memory.js';
import { newVapidJwk } from '../../relay/src/vapid.js';
import { toB64u } from '../../relay/src/b64.js';
import { bytes, token } from './relay-kit.js';
import { startPushService } from '../fakes/push-service.js';
import { encryptPush } from '../../src/core/push/webpush.js';
import { utf8 } from '../../src/core/bytes.js';

const serve = fileURLToPath(new URL('../../relay/serve.mjs', import.meta.url));
const MIN = 60_000;
/** A push service that takes everything, with nothing sent. */
const taken = async () => new Response(null, { status: 201 });
const phone = (/** @type {number} */ n) => `https://web.push.apple.com/phone${n}`;
/** A reminder posted for a phone; its answer. @param {{ origin: string, key: string }} r @param {number} n @param {number} sendAt @param {string} [ip] */
const post = async (r, n, sendAt, ip = '198.51.100.7') => {
  const tok = token();
  const res = await fetch(`${r.origin}/v1/schedule`, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'X-Forwarded-For': ip }, body: JSON.stringify({ endpoint: phone(n), key: r.key, sendAt, payload: bytes(200) }) });
  return { status: res.status, tok, ...(await res.json()) };
};

test('the Node runner: the same relay over HTTP, its key in a file only its owner can read, kept across restarts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  try {
    const file = join(dir, 'config', 'vapid.json');
    const a = await startRelay({ origins: ['http://127.0.0.1:8790'], keys: file });
    try {
      assert.equal((await stat(file)).mode & 0o777, 0o600);
      const res = await fetch(`${a.origin}/v1/vapid`, { headers: { Origin: 'http://127.0.0.1:8790' } });
      assert.deepEqual(await res.json(), { key: a.key });
      assert.equal(res.headers.get('access-control-allow-origin'), 'http://127.0.0.1:8790');
    } finally {
      await a.close();
    }
    const b = await startRelay({ keys: file });
    try {
      assert.equal(b.key, a.key, 'the same key after a restart, so phones stay subscribed');
    } finally {
      await b.close();
    }
    assert.ok(JSON.parse(await readFile(file, 'utf8')).d, 'the private key is in that file and nowhere else');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('over HTTP, on real timers, a reminder reaches the push service at its time', async () => {
  const jwk = await newVapidJwk();
  const service = await startPushService();
  const r = await startRelay({ jwk, extraPushOrigins: [service.origin] }).catch(async (e) => {
    await service.stop();
    throw e;
  });
  try {
    const sub = await service.subscribe(r.key);
    const payload = await encryptPush(sub, utf8('Now.'), { pad: 3072 });
    const res = await fetch(`${r.origin}/v1/schedule`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${toB64u(crypto.getRandomValues(new Uint8Array(32)))}` },
      body: JSON.stringify({ endpoint: sub.endpoint, key: r.key, sendAt: Date.now() + 300, payload: toB64u(payload) }),
    });
    assert.equal(res.status, 201);
    for (let i = 0; i < 50 && !service.received.length; i++) await new Promise((done) => setTimeout(done, 100));
    assert.equal(service.received[0]?.plaintext, 'Now.');
  } finally {
    await r.close();
    await service.stop();
  }
});

test("the runner keeps off annai's own ports, and asks for the app's address", async () => {
  // Its own key and data files and a time limit: if a refusal broke, the relay it started would key itself here and be stopped, not run on with the home folder's key.
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  const own = ['--keys', join(dir, 'vapid.json'), '--data', join(dir, 'data.json')];
  // 10 s: about 250 times what a working refusal takes here (about 40 ms), so a loaded machine doesn't trip it in practice and a broken refusal is stopped; SIGKILL, so it holds even for a server that ignores SIGTERM.
  /** @param {string[]} args */
  const run = (args) => spawnSync(process.execPath, [serve, ...args, ...own], { encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL' });
  try {
    const taken = run(['--port', '8790', '--origin', 'https://x.example']);
    assert.equal(taken.status, 1);
    assert.match(taken.stderr, /annai's own/);
    const bare = run(['--port', '0']);
    assert.equal(bare.status, 1);
    assert.match(bare.stderr, /--origin/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('wrangler.toml: one SQLite-backed Durable Object class per subscription, the rate limit, the route, no key; index.js exports both', async () => {
  const toml = await readFile(new URL('../../relay/wrangler.toml', import.meta.url), 'utf8');
  for (const line of ['main = "src/index.js"', 'name = "RELAY"', 'class_name = "PushRelay"', 'new_sqlite_classes = ["PushRelay"]', 'name = "LIMIT"',
    'simple = { limit = 60, period = 60 }', 'pattern = "push.annai.guide"', 'custom_domain = true', 'ORIGINS = "https://annai.guide"']) assert.ok(toml.includes(line), line);
  assert.doesNotMatch(toml, /VAPID_KEY\s*=/, 'the private key is a secret, never in the file');
  const readme = await readFile(new URL('../../relay/README.md', import.meta.url), 'utf8');
  assert.match(readme, /100,000/, 'the Free plan\'s daily caps, in plain words');
  assert.match(readme, /Workers Paid plan/);
  assert.match(readme, /60 requests a minute/);
  assert.ok(readme.includes(`${PER_DAY.toLocaleString('en-US')} requests a day from one address`));
  const mod = await import('../../relay/src/index.js');
  assert.equal(typeof mod.default.fetch, 'function');
  assert.equal(typeof mod.PushRelay.prototype.alarm, 'function');
  const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ['@playwright/test', '@types/node', 'typescript'], 'no wrangler or miniflare');
  assert.equal(pkg.dependencies, undefined);
});

test('with a data file, the reminders waiting and their times survive a restart, in a file only its owner can read', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  const service = await startPushService();
  try {
    const jwk = await newVapidJwk();
    const data = join(dir, 'state', 'relay.json');
    const a = await startRelay({ jwk, data, extraPushOrigins: [service.origin] });
    try {
      const sub = await service.subscribe(a.key);
      const send = async (/** @type {string} */ origin, /** @type {string} */ text, /** @type {number} */ sendAt) => fetch(`${origin}/v1/schedule`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${toB64u(crypto.getRandomValues(new Uint8Array(32)))}` },
        body: JSON.stringify({ endpoint: sub.endpoint, key: a.key, sendAt, payload: toB64u(await encryptPush(sub, utf8(text), { pad: 3072 })) }),
      });
      assert.equal((await send(a.origin, 'Hello.', Date.now())).status, 201, 'a reminder due now confirms the subscription');
      for (let i = 0; i < 50 && service.received.length < 1; i++) await new Promise((done) => setTimeout(done, 50));
      assert.equal((await send(a.origin, 'After the restart.', Date.now() + 1500)).status, 201);
    } finally {
      await a.close();
    }
    const [own, ...more] = await readdir(`${data}.d`);
    assert.deepEqual(more, [], 'one phone, one file');
    assert.equal((await stat(join(`${data}.d`, own))).mode & 0o777, 0o600);
    assert.equal((await stat(`${data}.d`)).mode & 0o777, 0o700);
    const b = await startRelay({ jwk, data, extraPushOrigins: [service.origin] });
    try {
      for (let i = 0; i < 60 && service.received.length < 2; i++) await new Promise((done) => setTimeout(done, 100));
      assert.deepEqual(service.received.map((m) => m.plaintext), ['Hello.', 'After the restart.']);
    } finally {
      await b.close();
    }
  } finally {
    await service.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("each phone's reminders are in a file of their own: another phone's change leaves it alone, and it goes once nothing is kept for that phone", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  const data = join(dir, 'relay.json');
  const r = await startRelay({ jwk: await newVapidJwk(), data, send: taken, timers: false });
  try {
    const file = async (/** @type {number} */ n) => join(`${data}.d`, `${await subscriptionName(phone(n))}.json`);
    const first = await post(r, 1, Date.now() + 5 * MIN);
    assert.equal(first.status, 201);
    const was = await stat(await file(1), { bigint: true });
    for (let i = 0; i < 3; i++) assert.equal((await post(r, 2, Date.now() + 5 * MIN)).status, 201);
    const is = await stat(await file(1), { bigint: true });
    assert.deepEqual([is.ino, is.mtimeNs], [was.ino, was.mtimeNs], 'not written again');
    assert.equal((await readdir(`${data}.d`)).length, 2);
    assert.equal((await fetch(`${r.origin}/v1/schedule/${first.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${first.tok}` } })).status, 204);
    assert.deepEqual(await readdir(`${data}.d`), [`${await subscriptionName(phone(2))}.json`], 'nothing waits for the first phone, so nothing is kept of it');
    assert.equal((await fetch(`${r.origin}/v1/schedule/${await subscriptionName(phone(3))}.${bytes(16)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token()}` } })).status, 404);
    assert.equal((await readdir(`${data}.d`)).length, 1, 'nor of a phone that has nothing here');
  } finally {
    await r.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('the one file that held every phone (until December 2026) is taken over at the first start: every reminder waiting still comes, and the file goes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  const data = join(dir, 'relay.json');
  const jwk = await newVapidJwk();
  let t = Date.now();
  /** @type {string[]} */
  const sent = [];
  const start = () => startRelay({ jwk, data, now: () => t, timers: false, send: async (url) => { sent.push(url); return taken(); } });
  try {
    // As relay/serve.mjs wrote it: { v: 1, objects: { <the phone's name>: { data, alarm } } }.
    /** @type {Record<string, any>} */
    const objects = {};
    for (const n of [1, 2, 3]) {
      const name = await subscriptionName(phone(n));
      const id = `${name}.${bytes(16)}`;
      const sendAt = t + n * 60 * MIN;
      objects[name] = { data: { confirmed: { at: t - MIN }, [`m:${id}`]: { id, endpoint: phone(n), sendAt, next: sendAt, ttl: 3600, urgency: 'high', token: token(), tries: 0 }, [`p:${id}`]: bytes(200) }, alarm: sendAt };
    }
    await writeFile(data, JSON.stringify({ v: 1, objects }));
    // A stop part way through an earlier start left one phone's file already written: the one that held them all still stands for it.
    await mkdir(`${data}.d`);
    const [name] = Object.keys(objects);
    await writeFile(join(`${data}.d`, `${name}.json`), JSON.stringify(objects[name]));
    const a = await start();
    const waiting = await a.env.RELAY.waiting();
    await a.close();
    assert.equal(waiting.length, 3);
    assert.deepEqual(await readdir(dir), ['relay.json.d']);
    for (const [n, o] of Object.entries(objects)) assert.deepEqual(JSON.parse(await readFile(join(`${data}.d`, `${n}.json`), 'utf8')), o);
    const b = await start();
    try {
      for (let i = 0; i < 3; i++) {
        t += 60 * MIN;
        await b.env.RELAY.runDue();
      }
      assert.deepEqual(sent, [phone(1), phone(2), phone(3)], 'each at its time, once');
    } finally {
      await b.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('stopped at once while a reminder is being sent, the relay still sends it, and the others, after it starts again', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  const data = join(dir, 'relay.json');
  const jwk = await newVapidJwk();
  let t = Date.now();
  /** @type {() => void} */
  let began = () => {};
  const begun = new Promise((done) => { began = () => done(undefined); });
  let answer = () => {};
  /** Its second send isn't answered until the test says so. */
  let sends = 0;
  const slow = () => (++sends !== 2 ? taken() : new Promise((/** @type {(r: Response) => void} */ done) => { answer = () => done(new Response(null, { status: 201 })); began(); }));
  const a = await startRelay({ jwk, data, now: () => t, timers: false, send: slow });
  /** @type {any} */
  let b = null;
  try {
    for (const at of [0, 5, 60]) assert.equal((await post(a, 1, t + at * MIN)).status, 201);
    await a.env.RELAY.objects.get(await subscriptionName(phone(1))).storage.delete('jwt'); // so the next send writes a new one first, as after 11 hours
    t += 5 * MIN;
    const cut = a.env.RELAY.runDue();
    await begun;
    // What a power cut leaves: the files as they are now, read by another relay.
    let again = 0;
    b = await startRelay({ jwk, data, now: () => t, timers: false, send: async () => { again++; return taken(); } });
    await b.env.RELAY.runDue();
    assert.equal(again, 1, 'the one that was being sent');
    t += 55 * MIN;
    await b.env.RELAY.runDue();
    assert.equal(again, 2, 'and the one after it, at its time');
    answer();
    await cut;
  } finally {
    answer();
    await a.close();
    await b?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('one address has 3,000 requests a day here, where every phone shares the memory; another address goes on, and the first again the next day', async () => {
  let t = Date.now();
  const r = await startRelay({ jwk: await newVapidJwk(), now: () => t, timers: false, limit: PER_DAY });
  try {
    const get = async (/** @type {string} */ ip) => {
      const res = await fetch(`${r.origin}/v1/vapid`, { headers: { 'X-Forwarded-For': ip } });
      return [res.status, res.headers.get('Retry-After'), (await res.json()).error];
    };
    const ok = [200, null, undefined];
    for (let i = 0; i < PER_DAY; i++) {
      if (i % 1000 === 0) t += MIN; // three minutes of them
      const [status] = await get('198.51.100.7');
      if (status !== 200) assert.fail(`${status} at request ${i + 1}`);
    }
    t += 60 * MIN;
    assert.deepEqual(await get('198.51.100.7'), [429, '60', 'rate'], 'as at the limit a minute: annai tries again by itself');
    assert.deepEqual(await get('198.51.100.8'), ok);
    t += 23 * 60 * MIN;
    assert.deepEqual(await get('198.51.100.7'), ok);
  } finally {
    await r.close();
  }
});

test('a request larger than the relay reads is refused as soon as it is, without waiting for the rest', async () => {
  const r = await startRelay({ jwk: await newVapidJwk() });
  const { request } = await import('node:http');
  try {
    const url = new URL(`${r.origin}/v1/schedule`);
    const status = await new Promise((resolve, reject) => {
      const req = request({ host: url.hostname, port: url.port, path: url.pathname, method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => resolve(res.statusCode));
      req.on('error', (e) => (/** @type {any} */ (e).code === 'ECONNRESET' ? undefined : reject(e)));
      req.write(Buffer.alloc(9000, 0x20)); // chunked, and never ended: a body of any length
      setTimeout(() => resolve('no answer'), 2000);
    });
    assert.equal(status, 413);
  } finally {
    await r.close();
  }
});

test('closing waits for an alarm already running, and arms no timer after, so a restart neither sends twice nor keeps running', async () => {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((done) => { release = () => done(undefined); });
  let started = false;
  class Obj {
    /** @param {{ storage: any }} state */
    constructor(state) {
      this.storage = state.storage;
    }
    async fetch() {
      await this.storage.setAlarm(Date.now());
      return new Response('ok');
    }
    async alarm() {
      started = true;
      await gate;
      await this.storage.setAlarm(Date.now() + 60_000); // as a retry's back-off does
    }
  }
  const ns = memoryNamespace(Obj, {});
  await ns.get(ns.idFromName('x')).fetch(new Request('http://relay/'));
  for (let i = 0; i < 50 && !started; i++) await new Promise((done) => setTimeout(done, 10));
  assert.ok(started);
  let closed = false;
  const closing = Promise.resolve(ns.close()).then(() => { closed = true; });
  await new Promise((done) => setTimeout(done, 30));
  assert.equal(closed, false, 'it waits for the alarm that is running');
  release();
  await closing;
  const o = /** @type {any} */ (ns.objects.get('x'));
  assert.equal(o.timer, null, 'no timer left running');
  assert.ok(o.storage.alarm > Date.now(), 'the time it set is kept, for the next start');
});

test('the runner stops on SIGTERM (systemd stopping it) by closing, so a reminder being sent is written down first', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  try {
    const { spawn } = await import('node:child_process');
    const child = spawn(process.execPath, [serve, '--port', '0', '--origin', 'https://x.example', '--keys', join(dir, 'vapid.json'), '--data', join(dir, 'relay.json')], { stdio: ['ignore', 'pipe', 'pipe'] });
    const exited = new Promise((done) => child.on('exit', (code, signal) => done({ code, signal })));
    await new Promise((done) => child.stdout.on('data', (b) => String(b).includes('annai push relay') && done(undefined)));
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    assert.deepEqual(await exited, { code: 0, signal: null });
    clearTimeout(timer);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the runner starts when it is run through a link, as a release behind a "current" link is', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  try {
    const { symlink } = await import('node:fs/promises');
    await symlink(fileURLToPath(new URL('../../relay', import.meta.url)), join(dir, 'current'));
    const run = spawnSync(process.execPath, [join(dir, 'current', 'serve.mjs'), '--port', '0', '--origin', 'https://x.example', '--keys', join(dir, 'vapid.json')], { encoding: 'utf8', timeout: 3000 });
    assert.match(run.stdout, /annai push relay/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

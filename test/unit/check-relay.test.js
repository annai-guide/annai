import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { closedPort, relayBehind, TWO_ADDRESSES } from './relay-kit.js';

// scripts/check-relay.mjs, run as a program against the Node relay.

const script = fileURLToPath(new URL('../../scripts/check-relay.mjs', import.meta.url));
/** @param {string[]} args Node's own, then the script's @returns {Promise<{ code: number, out: string, err: string }>} */
const run = (args) => new Promise((resolve) => {
  execFile(process.execPath, args, (error, out, err) => resolve({ code: error ? /** @type {number} */ (error.code) : 0, out, err }));
});
/** @param {string[]} args */
const check = (...args) => run([script, ...args]);

test('a relay that works: its key is named, one reminder came and went, and nothing was sent or is kept', async (t) => {
  const r = await relayBehind(t);
  const fine = { code: 0, out: `${r.address} keeps a reminder and calls it off; its key is ${r.key}\n`, err: '' };
  assert.deepEqual(await check(r.address), fine);
  const [id] = /** @type {RegExpExecArray} */ (/[^/]+$/.exec(r.asked[2]));
  assert.deepEqual(r.asked, ['GET /v1/vapid', 'POST /v1/schedule', `DELETE /v1/schedule/${id}`, `DELETE /v1/schedule/${id}`]);
  assert.deepEqual([r.sent, await r.env.RELAY.waiting()], [[], []]);
  for (const o of r.env.RELAY.objects.values()) assert.equal(o.storage.snapshot(), null, 'no key and no alarm is left of the made-up phone');
  // With the address typed with a "/" at its end.
  assert.deepEqual(await check(`${r.address}/`), fine);
  assert.equal(r.env.RELAY.objects.size, 2, 'a phone of its own each time');
});

test('the reminder is due while a relay still keeps one for a phone it does not know, and never at once, with a clock four minutes off either way', async (t) => {
  const r = await relayBehind(t);
  const kept = r.env.RELAY.get;
  /** @type {number[]} */
  const ahead = [];
  r.env.RELAY.get = (/** @type {any} */ id) => {
    const o = kept(id);
    return { fetch: async (/** @type {Request} */ req) => {
      if (req.method === 'POST') ahead.push((await req.clone().json()).sendAt - Date.now());
      return o.fetch(req);
    } };
  };
  assert.equal((await check(r.address)).code, 0);
  assert.ok(ahead.length === 1 && ahead[0] > 4 * 60_000 && ahead[0] < 6 * 60_000, `${ahead}`);
});

test('what is wrong is named: no key, nothing kept, not called off, and called off only in words', async (t) => {
  const r = await relayBehind(t);
  const wrong = (/** @type {string} */ what) => ({ code: 1, out: '', err: `${r.address} ${what}\n` });
  r.instead = (line) => (line.startsWith('POST') ? { status: 500, body: '{"error":"relay","message":"…"}' } : null);
  assert.deepEqual(await check(r.address), wrong("doesn't keep a reminder: 500 relay"));
  r.instead = (line) => (line.startsWith('DELETE') ? { status: 502 } : null);
  assert.deepEqual(await check(r.address), wrong("keeps a reminder but doesn't call it off: 502"));
  r.instead = (line) => (line.startsWith('DELETE') ? { status: 204 } : null);
  assert.deepEqual(await check(r.address), wrong('says a reminder is called off, and still has it: 204'));
  // A page, as from a proxy with something else behind it.
  r.instead = () => ({ status: 200, body: '<!doctype html>' });
  assert.deepEqual(await check(r.address), wrong('gives no key: 200'));
  r.instead = () => null;
  // The relay as it is before its key was put in.
  r.env.VAPID_KEY = '';
  assert.deepEqual(await check(r.address), wrong('gives no key: 503 setup'));
});

test('a relay that is not there, or never answers, could not be checked, and why is said', async (t) => {
  const port = await closedPort();
  assert.deepEqual(await check(`http://127.0.0.1:${port}`), { code: 2, out: '', err: `http://127.0.0.1:${port} could not be checked: fetch failed: connect ECONNREFUSED 127.0.0.1:${port}\n` });
  // Refused at both addresses of a name, Node gives one error with no message of its own: its code says why.
  assert.deepEqual(await run(['--import', TWO_ADDRESSES, script, `http://two.invalid:${port}`]), { code: 2, out: '', err: `http://two.invalid:${port} could not be checked: fetch failed: ECONNREFUSED\n` });
  assert.match((await check(`127.0.0.1:${port}`)).err, /^https:\/\/127\.0\.0\.1:\d+ could not be checked: /, 'an address typed without its scheme is an https one');
  assert.equal((await check()).code, 2, 'no address');
  const silent = http.createServer(() => {});
  await new Promise((resolve) => silent.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(() => { silent.closeAllConnections(); silent.close(); });
  const address = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (silent.address()).port}`;
  assert.deepEqual(await check(address), { code: 2, out: '', err: `${address} could not be checked: no answer within 10 seconds\n` });
});

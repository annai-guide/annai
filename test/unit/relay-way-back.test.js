import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startRelay } from '../../relay/serve.mjs';
import { makeRelay, subscriptionName } from '../../relay/src/relay.js';
import { memoryNamespace } from '../../relay/memory.js';
import { newVapidJwk } from '../../relay/src/vapid.js';
import { bytes, token } from './relay-kit.js';

const wayBack = fileURLToPath(new URL('../../relay/way-back.mjs', import.meta.url));
const MIN = 60_000;
const phone = (/** @type {number} */ n) => `https://web.push.apple.com/phone${n}`;
/** What a relay keeps for a phone that had a push, with one reminder at sendAt and its alarm at alarm. @param {number} n @param {number} sendAt @param {number | null} [alarm] */
async function kept(n, sendAt, alarm = sendAt) {
  const name = await subscriptionName(phone(n));
  const id = `${name}.${bytes(16)}`;
  return [name, { data: { confirmed: { at: sendAt - 90 * MIN }, [`m:${id}`]: { id, endpoint: phone(n), sendAt, next: sendAt, ttl: 3600, urgency: 'high', token: token(), tries: 0 }, [`p:${id}`]: bytes(200) }, alarm }];
}
const run = (/** @type {string} */ dir) => spawnSync(process.execPath, [wayBack, dir], { encoding: 'utf8', timeout: 10_000 });

/**
 * The older release's start, as its load() does it: each phone restored from the one file, its alarm fired when due and never
 * before. Then the clock goes on to each minute; what was sent, by phone and minute.
 * @param {string} data @param {string} jwk @param {number} t0 @param {number[]} minutes
 */
async function older(data, jwk, t0, minutes) {
  let t = t0;
  /** @type {string[]} */
  const sent = [];
  const { PushRelay } = makeRelay({ now: () => t, send: async (url) => { sent.push(`${url.slice(-6)} at ${(t - t0) / MIN}`); return new Response(null, { status: 201 }); } });
  const ns = memoryNamespace(PushRelay, { VAPID_KEY: jwk }, { now: () => t, timers: false });
  for (const [name, s] of Object.entries(JSON.parse(await readFile(data, 'utf8')).objects)) {
    ns.get(ns.idFromName(name));
    ns.objects.get(name)?.storage.restore(/** @type {any} */ (s));
  }
  for (const m of minutes) {
    t = t0 + m * MIN;
    await ns.runDue();
  }
  return sent;
}

test('old store, new store, the way back, the old one again, and twice over: every reminder waiting comes, at its time', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  const data = join(dir, 'relay.json');
  const jwk = await newVapidJwk();
  const t0 = Date.now();
  try {
    // One stopped while its alarm ran (no time set), one stopped before a nearer reminder's time was written (a later time).
    await writeFile(data, JSON.stringify({ v: 1, objects: Object.fromEntries([await kept(1, t0 + 10 * MIN), await kept(2, t0 + 20 * MIN, null), await kept(3, t0 + 30 * MIN, t0 + 500 * MIN)]) }));
    for (let round = 1; round <= 2; round++) {
      // The new relay takes the one file over, and stops.
      const r = await startRelay({ jwk, data, now: () => t0, timers: false });
      await r.close();
      assert.deepEqual((await readdir(dir)).filter((n) => !n.includes('before')), ['relay.json.d'], `taken over, time ${round}`);
      const back = run(dir);
      assert.equal(back.status, 0, back.stderr);
      assert.match(back.stdout, /^3 phones, 3 reminders waiting/);
      assert.equal((await readdir(dir)).filter((n) => n.startsWith('relay.json.d.before-way-back-')).length, round, 'set aside, not deleted');
    }
    assert.deepEqual(await older(data, jwk, t0, [0, 10, 20, 30]), ['phone1 at 10', 'phone2 at 20', 'phone3 at 30']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the way back cut off is run again: a relay.json that does not parse counts as empty, and one more run changes nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  const data = join(dir, 'relay.json');
  const folder = `${data}.d`;
  const t0 = Date.now();
  try {
    await mkdir(folder);
    for (const n of [1, 2]) {
      const [name, o] = await kept(n, t0 + 10 * MIN);
      await writeFile(join(folder, `${name}.json`), JSON.stringify(o));
    }
    await writeFile(join(folder, 'broken.json'), '{"data":{');
    await writeFile(data, '{"v":1,"objects":{"a');
    const cut = run(dir);
    assert.equal(cut.status, 0, cut.stderr);
    assert.match(cut.stdout, /^2 phones, 2 reminders waiting/);
    assert.match(cut.stderr, /broken\.json can't be read: it is left out/, "one phone's file holds up no other phone");
    assert.deepEqual((await older(data, await newVapidJwk(), t0, [0, 10])).sort(), ['phone1 at 10', 'phone2 at 10']);

    // Stopped after the file was written and before the folder was set aside: run again, it finishes.
    const [aside] = (await readdir(dir)).filter((n) => n !== 'relay.json');
    const { rename } = await import('node:fs/promises');
    await rename(join(dir, aside), folder);
    assert.equal(run(dir).status, 0);
    assert.equal((await readdir(dir)).filter((n) => n === 'relay.json.d').length, 0);

    const written = await readFile(data, 'utf8');
    const done = run(dir);
    assert.equal(done.status, 1);
    assert.match(done.stderr, /nothing was changed/);
    assert.equal(await readFile(data, 'utf8'), written);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a way back that was forgotten: what the older relay has kept in relay.json since stays, and a run cut off leaves it whole', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  const data = join(dir, 'relay.json');
  const folder = `${data}.d`;
  const t0 = Date.now();
  try {
    // The folder: phones 1 and 2. relay.json, the older relay's since it started without the way back: phone 2 anew, and phone 3, stopped
    // while its alarm ran (no time set).
    await mkdir(folder);
    for (const n of [1, 2]) {
      const [name, o] = await kept(n, t0 + 10 * MIN);
      await writeFile(join(folder, `${name}.json`), JSON.stringify(o));
    }
    const since = JSON.stringify({ v: 1, objects: Object.fromEntries([await kept(2, t0 + 20 * MIN), await kept(3, t0 + 30 * MIN, null)]) });
    await writeFile(data, since);

    // Cut off while it writes: no file may grow past 512 bytes here, and what it writes is larger.
    const cut = spawnSync('sh', ['-c', 'ulimit -f 1 && exec "$0" "$@"', process.execPath, wayBack, dir], { encoding: 'utf8', timeout: 10_000 });
    assert.notEqual(cut.status, 0);
    assert.equal(await readFile(data, 'utf8'), since, 'the only copy of what the older relay kept');
    assert.ok((await readdir(dir)).includes('relay.json.d'), 'and the folder stays');

    const back = run(dir);
    assert.equal(back.status, 0, back.stderr);
    assert.match(back.stdout, /^3 phones, 3 reminders waiting/);
    assert.deepEqual((await readdir(dir)).filter((n) => n.endsWith('.tmp')), [], 'nothing half written is left');
    assert.deepEqual(await older(data, await newVapidJwk(), t0, [0, 10, 20, 30]), ['phone1 at 10', 'phone2 at 20', 'phone3 at 30']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startRelay } from '../../relay/serve.mjs';
import { subscriptionName } from '../../relay/src/relay.js';
import { newVapidJwk } from '../../relay/src/vapid.js';
import { bytes, token } from './relay-kit.js';

const MIN = 60_000;
const phone = (/** @type {number} */ n) => `https://web.push.apple.com/phone${n}`;
/** What the relay keeps for a phone that had a push, with reminders at these times and its alarm at one. @param {number} n @param {number[]} times @param {number} alarm */
async function kept(n, times, alarm) {
  const name = await subscriptionName(phone(n));
  /** @type {Record<string, any>} */
  const data = { confirmed: { at: times[0] - 90 * MIN } };
  for (const sendAt of times) {
    const id = `${name}.${bytes(16)}`;
    data[`m:${id}`] = { id, endpoint: phone(n), sendAt, next: sendAt, ttl: 3600, urgency: 'high', token: token(), tries: 0 };
    data[`p:${id}`] = bytes(200);
  }
  return { name, text: JSON.stringify({ data, alarm }) };
}
/** A relay started on these files, its clock moved on to each time; what it sent, by phone and minute, and the files it had after starting. @param {[string, string][]} files @param {number} t0 @param {number[]} minutes */
async function startOn(files, t0, minutes) {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  const data = join(dir, 'relay.json');
  let t = t0;
  /** @type {string[]} */
  const sent = [];
  try {
    await mkdir(`${data}.d`);
    for (const [n, text] of files) await writeFile(join(`${data}.d`, n), text);
    const r = await startRelay({ jwk: await newVapidJwk(), data, now: () => t, timers: false, send: async (url) => { sent.push(`${url.slice(-6)} at ${(t - t0) / MIN}`); return new Response(null, { status: 201 }); } });
    const names = (await readdir(`${data}.d`)).sort();
    try {
      for (const m of minutes) {
        t = t0 + m * MIN;
        await r.env.RELAY.runDue();
      }
    } finally {
      await r.close();
    }
    return { sent, names };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("one phone's file that can't be read holds up no other phone: the relay starts, sets that file aside, and their reminders come", async () => {
  const t0 = Date.now();
  const one = await kept(1, [t0 + 20 * MIN], t0 + 20 * MIN);
  const two = await kept(2, [t0 + 20 * MIN], t0 + 20 * MIN);
  for (const text of ['', two.text.slice(0, 300), 'null']) {
    const { sent, names } = await startOn([[`${one.name}.json`, one.text], [`${two.name}.json`, text]], t0, [0, 20]);
    assert.deepEqual(sent, ['phone1 at 20'], JSON.stringify(text.slice(0, 10)));
    assert.deepEqual(names, [`${one.name}.json`, `${two.name}.json.unreadable`].sort(), 'kept for the operator, under another name');
  }
});

test('the one file of the older relay, if it cannot be read, stops the start: it holds every phone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annai-relay-'));
  const data = join(dir, 'relay.json');
  try {
    await writeFile(data, '{"v":1,"objects":{');
    await assert.rejects(startRelay({ jwk: await newVapidJwk(), data, timers: false }).then((r) => r.close()), /relay\.json can't be read.*Move it aside/);
    assert.equal(await readFile(data, 'utf8'), '{"v":1,"objects":{', 'left as it is');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a write that a stop cut short is no phone's, and goes at the next start", async () => {
  const t0 = Date.now();
  const one = await kept(1, [t0 + 20 * MIN], t0 + 20 * MIN);
  const { sent, names } = await startOn([[`${one.name}.json`, one.text], [`${one.name}.json.4711.tmp`, one.text.slice(0, 300)]], t0, [0, 20]);
  assert.deepEqual(names, [`${one.name}.json`]);
  assert.deepEqual(sent, ['phone1 at 20']);
});

test('stopped after a nearer reminder was written down and before its time was: it still comes at its time', async () => {
  const t0 = Date.now();
  const one = await kept(1, [t0 + 20 * MIN, t0 + 150 * MIN], t0 + 150 * MIN);
  const { sent } = await startOn([[`${one.name}.json`, one.text]], t0, [0, 20, 150]);
  assert.deepEqual(sent, ['phone1 at 20', 'phone1 at 150']);
});

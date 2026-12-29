#!/usr/bin/env node
// Whether a push relay (relay/) works: after a release, or for one of your own.
//   node scripts/check-relay.mjs <address>
// Asks the address for its key, has it keep a made-up reminder for a made-up phone, calls that off, and asks once more to see that it is
// gone. So nothing is sent: only a relay that fails to call it off would try, five minutes later, an address at a push service that is no
// phone's. Its line names the key.
// Exits 0 when all of it is right, 1 when an answer is wrong, 2 when there was none.
import { randomBytes } from 'node:crypto';

// For all four requests together. A look at every file of annai.guide, hundreds of them, took 2 to 5 s (check-site.mjs), so a relay that
// needs longer than this for four isn't slow, it hangs.
const SECONDS = 10;
// A relay keeps a reminder for a phone it doesn't know at most 10 minutes ahead (UNCONFIRMED, relay/src/relay.js), and sends one whose time
// has come at once: in the middle, so that a clock some minutes off does neither.
const AHEAD = 5 * 60_000;

const [typed] = process.argv.slice(2);
if (!typed) {
  console.error('Which relay? node scripts/check-relay.mjs <address>');
  process.exit(2);
}
const address = (/^https?:\/\//i.test(typed) ? typed : `https://${typed}`).replace(/\/+$/, '');
const token = randomBytes(32).toString('base64url');
const signal = AbortSignal.timeout(SECONDS * 1000);

/** @param {string} path @param {RequestInit} [init] @returns {Promise<{ status: number, body: any, answer: string }>} answer: the status, and the relay's word for an error */
async function ask(path, init) {
  const res = await fetch(address + path, { ...init, redirect: 'manual', signal, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // no relay's answer, or a 204, which has no body
  }
  return { status: res.status, body, answer: typeof body?.error === 'string' ? `${res.status} ${body.error}` : `${res.status}` };
}

/** @returns {Promise<{ wrong?: string, key?: string }>} what is wrong with the relay, or its key when nothing is */
async function look() {
  const asked = await ask('/v1/vapid');
  const key = asked.body?.key;
  if (typeof key !== 'string') return { wrong: `gives no key: ${asked.answer}` };
  // Of a push service's shape, or the relay refuses it, and new each time.
  const endpoint = `https://fcm.googleapis.com/fcm/send/annai-check-${randomBytes(9).toString('base64url')}`;
  const kept = await ask('/v1/schedule', { method: 'POST', body: JSON.stringify({ endpoint, key, sendAt: Date.now() + AHEAD, payload: randomBytes(200).toString('base64url') }) });
  if (kept.status !== 201) return { wrong: `doesn't keep a reminder: ${kept.answer}` };
  const reminder = `/v1/schedule/${encodeURIComponent(kept.body?.id)}`;
  const off = await ask(reminder, { method: 'DELETE' });
  if (off.status !== 204) return { wrong: `keeps a reminder but doesn't call it off: ${off.answer}` };
  const gone = await ask(reminder, { method: 'DELETE' });
  if (gone.status !== 404) return { wrong: `says a reminder is called off, and still has it: ${gone.answer}` };
  return { key };
}

try {
  const { wrong, key } = await look();
  if (wrong) console.error(`${address} ${wrong}`);
  else console.log(`${address} keeps a reminder and calls it off; its key is ${key}`);
  process.exitCode = wrong ? 1 : 0;
} catch (e) {
  // Every address of a name refused, the causes come as one error with no message of its own, only the code.
  const cause = e instanceof Error && e.cause instanceof Error ? `: ${e.cause.message || /** @type {NodeJS.ErrnoException} */ (e.cause).code}` : '';
  console.error(`${address} could not be checked: ${signal.aborted ? `no answer within ${SECONDS} seconds` : `${e instanceof Error ? e.message : e}${cause}`}`);
  process.exitCode = 2;
}

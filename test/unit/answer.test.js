import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerJSON, answerBytes, ending, QUIET_MS } from '../../src/core/answer.js';
import { sendMs } from '../../src/core/llm/uploads.js';
import { asBrowsers, notFollowed } from '../fakes/browser-fetch.js';
import { dead, watch, turns, fakeTimeouts } from './dead-kit.js';

test("a server's bad answer is a plain Error that names the server, never a SyntaxError", async () => {
  const plain = (/** @type {RegExp} */ re) => (/** @type {any} */ e) => e.constructor === Error && re.test(e.message);
  await assert.rejects(answerJSON(new Response('<html>busy</html>'), 'overpass-api.de'), plain(/^overpass-api\.de sent an answer annai can't read\.$/));
  await assert.rejects(answerJSON(new Response('', { status: 504 }), 'overpass-api.de'), plain(/^overpass-api\.de answered 504\.$/));
  await assert.rejects(answerJSON(new Response('x'.repeat(20)), 'en.wikipedia.org', 10), plain(/^en\.wikipedia\.org sent more than annai reads/));
  assert.deepEqual(await answerJSON(new Response('{"a":1}'), 'x'), { a: 1 });
});

test('an answer cut off is said so; a stopped request stays stopped', async () => {
  const failing = (/** @type {Error} */ e) => new Response(new ReadableStream({ start(c) { c.error(e); } }));
  await assert.rejects(answerJSON(failing(new TypeError('network error')), 'en.wikipedia.org'), (/** @type {any} */ e) => e.constructor === Error && e.message === "en.wikipedia.org's answer was cut off.");
  await assert.rejects(answerJSON(failing(new DOMException('Stopped', 'AbortError')), 'x'), { name: 'AbortError' });
});

test('answerBytes: the bytes, or a plain error for a bad status, too much, or a cut-off answer', async () => {
  assert.deepEqual([...await answerBytes(new Response('abc'), 'trails.example')], [97, 98, 99]);
  await assert.rejects(answerBytes(new Response('x', { status: 404 }), 'trails.example'), /^Error: trails\.example answered 404\.$/);
  await assert.rejects(answerBytes(new Response('x'.repeat(20)), 'trails.example', 10), /sent more than annai reads/);
  const broken = new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); c.error(new TypeError('network')); } }));
  await assert.rejects(answerBytes(broken, 'trails.example'), (e) => !(e instanceof TypeError) && /answer was cut off/.test(/** @type {Error} */ (e).message));
});

test("a fetch with an end of its own gives an answer on as it was: its status, its headers and its body, also a refusal's, and one no Response can be made of", async () => {
  const get = (/** @type {any} */ res) => ending(async () => res, () => 0)('https://dav.example/annai/', { method: 'GET' });
  const no = await get(new Response('{"message":"no"}', { status: 422, headers: { 'retry-after': '7' } }));
  assert.deepEqual([no.status, no.ok, no.headers.get('retry-after'), await no.clone().text(), await no.json()], [422, false, '7', '{"message":"no"}', { message: 'no' }]);
  const none = new Response(null, { status: 204 });
  assert.equal(await get(none), none);
  const odd = { status: 999, body: new ReadableStream(), headers: new Headers() };
  assert.equal(await get(odd), odd);
  // The break of an answer is the reader's to hear of.
  const broken = await get(new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); c.error(new TypeError('network')); } })));
  await assert.rejects(broken.arrayBuffer(), TypeError);
});

test('what a browser hands on that no Response can be made of is given on whole: a status that may have no body with one, and a redirect not followed', async () => {
  for (const res of [asBrowsers(new Response(null, { status: 204 })), asBrowsers(new Response(null, { status: 205 })), asBrowsers(new Response(null, { status: 304 })), notFollowed()]) {
    const got = await ending(async () => res, () => 0)('https://dav.example/annai/', { method: 'DELETE' });
    await new Promise((r) => { setTimeout(r, 10); });
    assert.deepEqual([got === res, got.body?.locked], [true, false], `${res.status}: nothing was taken from it`);
  }
});

test("an answer made anew says of itself what the server's did: its address, whether it was sent on, its kind, status and headers", async () => {
  const res = new Response('abc', { status: 201, statusText: 'Made', headers: { 'x-annai': '1' } });
  Object.defineProperties(res, { url: { value: 'https://dav.example/annai/x' }, redirected: { value: true }, type: { value: 'cors' } });
  const made = await ending(async () => res, () => 0)('https://dav.example/annai/x');
  assert.notEqual(made, res);
  assert.deepEqual([made.url, made.redirected, made.type, made.status, made.statusText, made.headers.get('x-annai'), await made.text()],
    ['https://dav.example/annai/x', true, 'cors', 201, 'Made', '1', 'abc']);
});

test('an answer given up on before it is read stops coming', async () => {
  /** @type {unknown} */
  let why = null;
  const made = await ending(async () => new Response(new ReadableStream({ cancel: (w) => { why = w; } })), () => 0)('https://dav.example/annai/x');
  await made.body?.cancel('too large');
  assert.equal(why, 'too large');
});

test("a form has the time its fields take to go up, not the time of its name", async (t) => {
  fakeTimeouts(t);
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(1_000_000)]), 'a.zip');
  const w = watch(ending((_, init) => dead(init, 'never'), sendMs)('https://up.example/', { method: 'POST', body: form }));
  t.mock.timers.tick(QUIET_MS + sendMs(1_000_000) - 1);
  await turns(() => w.state !== 'pending', 50);
  assert.equal(w.state, 'pending', 'its bytes may still be going up');
  t.mock.timers.tick(1);
  await turns(() => w.state !== 'pending');
  assert.equal(w.state, 'failed');
});

test('answerJSON reads no further than its limit: an answer that never ends is stopped there, not read whole first', async () => {
  let pulled = 0;
  const endless = new Response(new ReadableStream({
    pull(c) {
      pulled++;
      c.enqueue(new TextEncoder().encode(`${' '.repeat(1023)}\n`));
    },
  }));
  await assert.rejects(answerJSON(endless, 'mcp.example', 10 * 1024), /^Error: mcp\.example sent more than annai reads/);
  assert.ok(pulled <= 12, `pulled ${pulled}`);
  // A length said up front that is past the limit isn't read at all.
  await assert.rejects(answerJSON(new Response('{}', { headers: { 'content-length': String(20 * 1024 * 1024) } }), 'mcp.example'), /sent more than annai reads/);
  assert.deepEqual(await answerJSON(new Response('{"ok":"é"}'), 'x'), { ok: 'é' });
});

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { browserFetch } from '../fakes/browser-fetch.js';
import { QUIET_MS } from '../../src/core/answer.js';

// A link's file (spec §12.3): what its address holds, what a pasted text holds, and the download, against a real server on this machine asked as a
// browser asks (test/fakes/browser-fetch.js): an answer without the site's leave can't be read.

const env = /** @type {any} */ (globalThis);
const PAGE = 'https://annai.example.test';
const realFetch = env.fetch;
const asBrowser = browserFetch(PAGE);
Object.assign(env, { location: { href: `${PAGE}/#import=x`, origin: PAGE } });
const { linkedFile, pastedLink, download, FILE_MAX } = await import('../../src/ui/open-link.js');
const { messageOf } = await import('../../src/ui/dom.js');

const KEY = '0123456789abcdef0123456789abcdef';
const CUT = 'This link was cut: copy all of it.';
const NO_LINK = 'There is no link in that. Paste an annai link, or the address of an annai file.';

test('an address gives the file, and the key after its "#"; what a chat adds after a whole key is left out, whatever its case', () => {
  const at = 'https://files.example.test/a%20b.annai';
  const read = (/** @type {string} */ s) => { const { url, key } = linkedFile(s); return [url.href, key]; };
  assert.deepEqual(read(at), [at, null]);
  for (const after of ['', '.', '…', ' see you there', '）です', 'abc', '#more']) assert.deepEqual(read(`${at}#${KEY}${after}`), [at, KEY], after);
  assert.deepEqual(read(`${at}#${KEY.toUpperCase()}`), [at, KEY]);
  // A word or a path is a part of a page's address, as it always was (annai's own screens too): the file opens as one with no key.
  for (const name of ['section', 'facts', 'deck-2', '/trips', '!/x']) assert.deepEqual(read(`${at}#${name}`), [at, null], name);
  assert.deepEqual(read('/shared/50%off.annai.zip'), [`${PAGE}/shared/50%off.annai.zip`, null], 'a relative one is read against the page');
  // annai's pages may ask http of this device alone.
  assert.deepEqual(read('http://files.example.test/a.annai'), ['https://files.example.test/a.annai', null]);
  assert.deepEqual(read('http://127.0.0.1:8080/a.annai'), ['http://127.0.0.1:8080/a.annai', null]);
});

test('a key shorter than 32, or an address that ends inside an escape, says the link was cut', () => {
  const at = 'https://files.example.test/a.annai';
  for (const cut of [`${at}#`, `${at}#0`, `${at}#${KEY.slice(1)}`, `${at}#0123abc…`, `${at}#0123 see you`, `${at}#0123)`, `${at}%`, `${at}%2`]) {
    assert.throws(() => linkedFile(cut), { message: CUT }, cut);
  }
});

test('what is no address of a file says so, and one with a password in it says to leave it out', () => {
  for (const no of ['mailto:a@example.test', 'javascript:alert(1)', 'https://', 'data:text/plain,x']) assert.throws(() => linkedFile(no), { message: NO_LINK }, no);
  assert.throws(() => linkedFile('https://me:pw@files.example.test/a.annai'), { message: 'This address holds a name or password before an @. Leave it out.' });
});

test('a pasted text gives its link: an annai link wherever it leads, else the first address, with the message around it left', () => {
  const at = 'https://files.example.test/a.annai';
  const inner = encodeURIComponent(`${at}#${KEY}`);
  const link = `https://annai.guide/#import=${inner}`;
  assert.equal(pastedLink(link), `#import=${inner}`);
  assert.equal(pastedLink(`  Our trip!\n${link}\nSee you on Friday`), `#import=${inner}`);
  assert.equal(pastedLink(`Map: https://maps.example.test/x and the trip: ${link}`), `#import=${inner}`, 'an annai link goes before another address');
  assert.equal(pastedLink(`annai.guide/#import=${inner}`), `#import=${inner}`, 'with no https://');
  assert.equal(pastedLink(at), `#import=${encodeURIComponent(at)}`);
  assert.equal(pastedLink(`Here it is: ${at}.`), `#import=${encodeURIComponent(at)}`, "the sentence's stop is not the address's");
  assert.equal(pastedLink(`旅のファイル：${at}。どうぞ`), `#import=${encodeURIComponent(at)}`);
  assert.equal(pastedLink('files.example.test/a.annai'), `#import=${encodeURIComponent(at)}`);
  for (const none of ['', '  ', 'our trip', 'see you at 3.30/4', 'annai.guide']) assert.equal(pastedLink(none), null, none);
});

/** @type {http.Server} */
let server;
/** @type {string} */
let site;
/** The requests the site was sent: method and address. @type {string[]} */
let asked = [];
/** What it answers. @type {(req: http.IncomingMessage, res: http.ServerResponse) => void} */
let answer;
before(async () => {
  server = http.createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    answer(req, res);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  site = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  env.fetch = asBrowser;
});
after(() => {
  env.fetch = realFetch;
  server.closeAllConnections();
  server.close();
});
beforeEach(() => { asked = []; });

const OPEN = { 'Access-Control-Allow-Origin': '*' };
/** What this browser says of its storage and connection, for one test. @param {import('node:test').TestContext} ctx @param {any} says */
function browserSays(ctx, says) {
  for (const [k, value] of Object.entries(says)) Object.defineProperty(navigator, k, { value, configurable: true });
  ctx.after(() => { for (const k of Object.keys(says)) delete /** @type {any} */ (navigator)[k]; });
}
/** Downloads /a.annai: the file, or the words of what went wrong; and how far it said it was, each time. @param {{ signal?: AbortSignal }} [o] */
async function get({ signal = new AbortController().signal } = {}) {
  /** @type {number[]} */
  const steps = [];
  const got = await download(new URL('/a.annai', site), { signal, onProgress: (came) => { steps.push(came); } })
    .then((blob) => ({ blob, words: null, name: '' }), (e) => ({ blob: null, words: messageOf(e), name: e.name }));
  return { ...got, steps };
}

test('the file comes whole, in order, and says how much has come', async () => {
  const bytes = Buffer.alloc(2_500_000, 'annai file ');
  answer = (_req, res) => { res.writeHead(200, { ...OPEN, 'Content-Length': bytes.length }); res.end(bytes); };
  const { blob, steps } = await get();
  assert.ok(blob && Buffer.from(await blob.arrayBuffer()).equals(bytes));
  assert.equal(steps.at(-1), bytes.length);
  assert.ok(steps.length > 1 && steps.every((n, i) => i === 0 || n > steps[i - 1]));
  answer = (_req, res) => { res.writeHead(200, OPEN); res.write('abc'); res.end('def'); };
  const chunked = await get();
  assert.equal(await chunked.blob?.text(), 'abcdef');
  assert.equal(chunked.steps.at(-1), 6, "a site that doesn't say how much there is");
});

test('a link that leads nowhere any more, a busy site and any other refusal each say so', async () => {
  const words = async (/** @type {number} */ status) => {
    answer = (_req, res) => { res.writeHead(status, OPEN); res.end('no'); };
    return (await get()).words;
  };
  assert.equal(await words(404), 'There is no trip at this link any more. Ask whoever sent it for a new one.');
  assert.equal(await words(410), 'There is no trip at this link any more. Ask whoever sent it for a new one.');
  const { host } = new URL(site);
  assert.equal(await words(429), `${host} is getting too many requests. Try again in a few minutes.`);
  assert.equal(await words(503), `${host} answered 503.`);
  assert.deepEqual(asked, Array(4).fill('GET /a.annai'), 'an answer that can be read is asked for once');
});

test('a download that breaks off says after how much', async () => {
  answer = (_req, res) => { res.writeHead(200, { ...OPEN, 'Content-Length': 5_000_000 }); res.write(Buffer.alloc(2048), () => res.destroy()); };
  assert.equal((await get()).words, `The download from ${new URL(site).host} broke off after 2.0 kB.`);
});

test("a site that lets no other page read its file and one that can't be reached are told in one sentence, asked once; no connection apart", async (ctx) => {
  answer = (_req, res) => { res.writeHead(200); res.end('a file'); };
  const either = `annai couldn't download it from ${new URL(site).host}: the site can't be reached, or it doesn't let other web apps download its files. Check your connection and try again, or ask whoever sent it for the file.`;
  assert.equal((await get()).words, either);
  answer = (req) => { req.socket.destroy(); };
  assert.equal((await get()).words, either);
  // A connection that drops is not asked about again: an answer to a second request would say nothing of why the first had none.
  assert.deepEqual(asked, ['GET /a.annai', 'GET /a.annai']);
  browserSays(ctx, { onLine: false });
  assert.equal((await get()).words, 'This device is offline.');
});

test('a site that goes quiet is waited for as long as every other server, then says so', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  /** @type {AbortSignal[]} */
  const requests = [];
  env.fetch = (/** @type {string} */ _u, /** @type {{ signal: AbortSignal }} */ { signal }) => new Promise((_, no) => {
    requests.push(signal);
    signal.addEventListener('abort', () => no(signal.reason));
  });
  ctx.after(() => { env.fetch = asBrowser; });
  let done = false;
  const got = get().finally(() => { done = true; });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  ctx.mock.timers.tick(QUIET_MS - 1);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(done, false);
  ctx.mock.timers.tick(1);
  assert.equal((await got).words, `${new URL(site).host} stopped answering. Check the connection and try again.`);
  assert.deepEqual(requests.map((s) => s.aborted), [true], 'the request itself is ended, and none is made after it');
});

test('a download that stalls half way is given up on after as long, and says the site stopped answering', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  env.fetch = async (/** @type {string} */ _u, /** @type {{ signal: AbortSignal }} */ { signal }) => new Response(new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array(2048));
      signal.addEventListener('abort', () => c.error(signal.reason));
    },
  }), { headers: { 'Content-Length': '5000000' } });
  ctx.after(() => { env.fetch = asBrowser; });
  let words = '';
  const got = get().then((g) => { words = g.words ?? 'the file came'; return g; });
  const spin = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => { setImmediate(r); }); };
  await spin();
  ctx.mock.timers.tick(QUIET_MS - 1);
  await spin();
  assert.equal(words, '');
  ctx.mock.timers.tick(1);
  await spin();
  assert.equal(words, `${new URL(site).host} stopped answering. Check the connection and try again.`);
  assert.deepEqual((await got).steps, [2048]);
});

test('a file larger than any annai file is refused before it comes', async () => {
  // Room for all a zip without zip64 holds, so a trip with its photos is never refused.
  assert.ok(FILE_MAX > 4 * 1024 ** 3);
  let closed = Promise.resolve([]);
  answer = (_req, res) => {
    closed = /** @type {any} */ (once(res, 'close'));
    res.writeHead(200, { ...OPEN, 'Content-Length': FILE_MAX + 1 });
    res.write('x');
  };
  const { words, steps } = await get();
  assert.equal(words, 'This file is larger than an annai file can be, so annai stopped downloading it.');
  assert.deepEqual(steps, []);
  await closed; // the connection is let go of
});

test("one that passes the most as it comes is stopped there, when the site didn't say its size", async (ctx) => {
  let cancelled = () => {};
  const let_go = new Promise((r) => { cancelled = () => r(null); });
  // A part that counts for more than a whole file, with none of its bytes.
  env.fetch = async () => new Response(new ReadableStream({ start(c) { c.enqueue({ byteLength: FILE_MAX + 1 }); }, cancel: cancelled }));
  ctx.after(() => { env.fetch = asBrowser; });
  const { words, steps } = await get();
  assert.equal(words, 'This file is larger than an annai file can be, so annai stopped downloading it.');
  assert.deepEqual(steps, []);
  await let_go;
});

test('leaving ends the request, before its answer or in the middle of the file', async () => {
  for (const begun of [false, true]) {
    const left = new AbortController();
    let closed = Promise.resolve([]);
    const came = new Promise((resolve) => {
      answer = (_req, res) => {
        closed = /** @type {any} */ (once(res, 'close'));
        if (begun) {
          res.writeHead(200, { ...OPEN, 'Content-Length': 5_000_000 });
          res.write(Buffer.alloc(2048));
        }
        setTimeout(resolve, 20, null);
      };
    });
    const got = get({ signal: left.signal });
    await came;
    left.abort();
    assert.equal((await got).name, 'AbortError');
    await closed;
  }
  assert.deepEqual(asked, ['GET /a.annai', 'GET /a.annai'], 'a request the user ended is not asked again');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { startGists } from '../fakes/gists.js';
import { browserFetch } from '../fakes/browser-fetch.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, removeTrip, isDeviceSecret, linkSecret, SYS } from '../../src/core/scopes.js';
import { exportArchive, peekArchive, importArchive, PRESETS } from '../../src/core/archive.js';
import { fileRows, readTripFiles } from '../../src/core/trip-files.js';
import { logEvent } from '../../src/core/events.js';
import { tracedFetch } from '../../src/core/agent/net.js';
import { StorageFullError } from '../../src/core/errors.js';
import { sendMs } from '../../src/core/llm/uploads.js';
import { linkOf, linkAddress, hasLink, hasToken, saveToken, sendLink, takeBack, TOKEN, TOKEN_PAGE, TEXT_MAX } from '../../src/core/share-link.js';
import { parseHash } from '../../src/ui/router.js';
import { LOOKUPS } from '../../src/core/pack/download.js';

// A link to a trip (spec §12.2), against a stand-in made from GitHub's documentation (test/fakes/gists.js), asked as a browser asks.

const MIA = 'github_pat_mia';
const HEX32 = /^[0-9a-f]{32}$/;

/** A device with a trip, a token, and GitHub. @param {import('node:test').TestContext} ctx @param {{ token?: string | null, accounts?: any }} [o] */
async function device(ctx, { token = MIA, accounts } = {}) {
  const gh = await startGists(accounts ? { accounts } : {});
  ctx.after(() => gh.stop());
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const trip = await createTrip(ws, { title: 'Harbour weekend', start: '2027-04-02', end: '2027-04-04' });
  await ws.write(trip, '/notes/plan.md', 'Ferry code QX7TRV at nine.', { author: 'user' });
  if (token) await saveToken(store, token);
  const get = browserFetch('https://annai.guide');
  const left = new AbortController();
  const way = { net: tracedFetch(store, SYS, { tool: 'trip link' }, (url, init) => get(gh.at(url), init)), signal: left.signal };
  /** The trip's Share for a link, as the panel builds it. */
  const share = async () => (await exportArchive(store, { kind: 'trip', scopes: [trip], include: PRESETS.link, share: { places: true, link: true }, app: 'test' })).blob;
  const send = async () => sendLink(store, trip, await share(), way);
  /** What a friend's annai gets at a link: its file, opened with its key. @param {string} address */
  const open = async (address) => {
    const [url, key] = parseHash(new URL(address).hash).params.url.split('#');
    const res = await fetch(gh.at(url));
    return res.ok ? peekArchive(await res.blob(), key) : res.status;
  };
  /** A note in what a link opens. @param {string} address */
  const note = async (address) => {
    const o = await open(address);
    assert.ok(typeof o === 'object', `the link opens: ${o}`);
    return new TextDecoder().decode(await o.zip.read(`trips/${trip}/notes/plan.md`));
  };
  return { gh, store, ws, trip, way, left, share, send, open, note };
}
/** What a failure says and asks for. @param {Promise<unknown>} p @returns {Promise<{ words: string, token: boolean, large: boolean }>} */
const failure = (p) => p.then(() => assert.fail('it went through'), (e) => ({ words: e.shown, token: Boolean(e.token), large: Boolean(e.large) }));
/** @param {import('../../src/core/types.js').Store} store */
const secretIds = (store) => store.tx(['secrets'], 'readonly', (t) => t.listSecretIds());

test('a first link: a secret gist that says nothing of the trip, then the encrypted file; the link is its address with the key, and a friend opens it', async (ctx) => {
  const d = await device(ctx);
  const { link, fresh, unsaved } = await d.send();
  assert.equal(fresh, true);
  assert.equal(unsaved, undefined);
  assert.match(link.key, HEX32);
  assert.deepEqual(d.gh.seen.map((r) => `${r.method} ${r.url.replace(link.id, '<id>')}`), ['POST /gists', 'PATCH /gists/<id>']);
  const gist = /** @type {any} */ (d.gh.gists.get(link.id));
  assert.equal(gist.public, false);
  assert.equal(gist.name, 'annai.txt');
  assert.equal(gist.description, 'annai (https://annai.guide): an encrypted file. Only its link opens it.');
  assert.equal(gist.versions[0].text, 'annai', 'nothing of the trip goes before the gist is known');
  assert.match(gist.versions[1].text, /^QU5OQUktRU5DMgoA[A-Za-z0-9+/]+={0,2}$/, 'the encrypted file as base64, and nothing else');
  // The format the import screen reads (spec §12.3): the file's address, "#", 32 hex characters, all of it escaped after "#import=".
  assert.equal(link.url, `https://gist.githubusercontent.com/mia-example/${link.id}/raw/annai.txt`);
  assert.equal(linkAddress(link), `https://annai.guide/#import=${encodeURIComponent(`${link.url}#${link.key}`)}`);
  assert.match(linkAddress(link), /^https:\/\/annai\.guide\/#import=https%3A%2F%2F[\w.%-]+%23[0-9a-f]{32}$/, 'only characters a chat keeps in a link');
  assert.equal(await d.note(linkAddress(link)), 'Ferry code QX7TRV at nine.');
  assert.deepEqual(await linkOf(d.store, d.trip), link);
});

test('nothing readable is sent: no request, header or trace row holds the key, a word of the trip, or in the trace the token or the gist', async (ctx) => {
  const d = await device(ctx);
  const { link } = await d.send();
  await d.send();
  d.gh.drop('DELETE');
  await failure(takeBack(d.store, d.trip, link, d.way));
  await takeBack(d.store, d.trip, link, d.way);
  assert.equal(d.gh.seen.length, 5);
  const asked = JSON.stringify(d.gh.seen);
  for (const w of [link.key, 'Harbour', 'QX7TRV', 'Ferry', 'notes/plan']) {
    assert.ok(!asked.includes(w), w);
    assert.ok(!asked.includes(Buffer.from(w).toString('base64').replace(/=+$/, '').slice(0, -1)), `${w}, as base64`);
  }
  const log = await d.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['net.request'] }));
  assert.deepEqual(log.map((e) => `${e.data.method} ${e.data.url} ${e.data.status}`), [
    'POST https://api.github.com/gists 201', 'PATCH https://api.github.com/gists/«key» 200', 'PATCH https://api.github.com/gists/«key» 200',
    'DELETE https://api.github.com/gists/«key» 0', 'DELETE https://api.github.com/gists/«key» 204']);
  const kept = JSON.stringify(await d.store.tx(['events'], 'readonly', async (t) => [await t.listEvents(SYS, {}), await t.listEvents(d.trip, {})]));
  for (const w of [link.key, link.id, MIA]) assert.ok(!kept.includes(w), w);
});

test('the link and the token stay on this device: no backup holds them, no file brings one in, and a removed trip takes its link along', async (ctx) => {
  const d = await device(ctx);
  await d.send();
  assert.deepEqual((await secretIds(d.store)).sort(), [TOKEN, linkSecret(d.trip)].sort());
  assert.ok((await secretIds(d.store)).every(isDeviceSecret));
  await d.store.tx(['secrets'], 'readwrite', (t) => t.putSecret('endpoint:e', 'sk-model-key-0001'));
  const { blob } = await exportArchive(d.store, { kind: 'everything', include: PRESETS.backup, secrets: true, passphrase: 'correct horse battery', app: 'test' });
  const other = createMemoryStore();
  await ensureBaseScopes(new Workspace(other));
  const opened = await peekArchive(blob, 'correct horse battery');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(await opened.zip.read('system/secrets.json'))).map((/** @type {any} */ s) => s.id), ['endpoint:e']);
  await importArchive(other, opened, { secrets: true });
  assert.deepEqual(await secretIds(other), ['endpoint:e']);
  await removeTrip(d.store, d.trip);
  assert.deepEqual((await secretIds(d.store)).sort(), ['endpoint:e', TOKEN]);
});

test('an update keeps the address and the key, encrypts anew, and the same link opens the new version', async (ctx) => {
  const d = await device(ctx);
  const first = await d.send();
  await d.ws.write(d.trip, '/notes/plan.md', 'Ferry at ten now.', { author: 'user' });
  const { link, fresh } = await d.send();
  assert.equal(fresh, false);
  assert.deepEqual([link.id, link.url, link.key], [first.link.id, first.link.url, first.link.key]);
  assert.ok(Number(link.at) >= Number(first.link.at));
  assert.equal(await d.note(linkAddress(first.link)), 'Ferry at ten now.');
  assert.equal(d.gh.gists.size, 1);
  const [, one, two] = /** @type {any} */ (d.gh.gists.get(link.id)).versions;
  // The salt is new each time (16 bytes after the 15 of the start: characters 20 to 40), so the one key never encrypts two files the same way.
  assert.notEqual(one.text.slice(20, 40), two.text.slice(20, 40));
});

test('no signal half way: it says so, and trying again goes on at the same gist, whether or not GitHub had taken it', async (ctx) => {
  const d = await device(ctx);
  const OFF = "annai couldn't reach GitHub. Is the device offline, or the server down?";
  d.gh.drop('PATCH');
  assert.deepEqual(await failure(d.send()), { words: OFF, token: false, large: false });
  assert.equal((await linkOf(d.store, d.trip))?.at, null, 'no link is said to be there yet');
  d.gh.drop('PATCH', { done: true });
  assert.equal((await failure(d.send())).words, OFF);
  const { link, fresh } = await d.send();
  assert.equal(fresh, true, 'nobody has it yet');
  assert.equal(await d.note(linkAddress(link)), 'Ferry code QX7TRV at nine.');
  assert.equal(d.gh.gists.size, 1);
  // Lost at the very first step, only a gist with nothing in it is left behind.
  const e = await device(ctx);
  e.gh.drop('POST', { done: true });
  assert.equal((await failure(e.send())).words, OFF);
  assert.equal(await linkOf(e.store, e.trip), null);
  await e.send();
  assert.deepEqual([...e.gh.gists.values()].map((g) => g.versions.length), [1, 2]);
});

test('the boxes of a send that breaks off, or whose answer is lost, are noted: the panel opened again puts nothing back', async (ctx) => {
  const all = { history: true, memory: true, places: true, madeBy: true };
  const none = { history: false, memory: false, places: false, madeBy: false };
  for (const done of [false, true]) {
    const d = await device(ctx);
    const send = async (/** @type {typeof all} */ choices) => sendLink(d.store, d.trip, await d.share(), d.way, { choices });
    const noted = async () => (await linkOf(d.store, d.trip))?.choices;
    // A first send, then a second, neither of which the trip reaches.
    d.gh.drop('PATCH');
    await failure(send(all));
    assert.deepEqual(await noted(), all);
    d.gh.drop('PATCH');
    await failure(send(none));
    assert.deepEqual(await noted(), none, 'as asked the second time');
    // An update of a link that is there.
    await send(all);
    d.gh.drop('PATCH', { done });
    await failure(send(none));
    assert.deepEqual(await noted(), none, `the answer lost ${done}`);
  }
});

test('leaving the screen stops it; a server that says nothing is given its silence and the time the body takes, then said to have stopped', async (ctx) => {
  const d = await device(ctx);
  const came = d.gh.hang('PATCH');
  const going = d.send();
  await Promise.race([came, going]);
  d.left.abort();
  // At once, not at the end of the time a silent server is given (20 s): 5 s is a slow machine's.
  const late = new Promise((r) => { ctx.after(() => clearTimeout(timer)); const timer = setTimeout(() => r('still going'), 5000); });
  assert.equal(await Promise.race([late, going.catch((e) => e.name)]), 'AbortError');
  const e = await device(ctx);
  /** @type {{ ms: number, end: AbortController }[]} */
  const limits = [];
  const real = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => { const end = new AbortController(); limits.push({ ms, end }); return end.signal; };
  ctx.after(() => { AbortSignal.timeout = real; });
  const there = e.gh.hang('PATCH');
  const sent = failure(e.send());
  await Promise.race([there, sent]);
  const size = Number(e.gh.seen[1].headers['content-length']);
  assert.deepEqual(limits.map((l) => l.ms), [20_000 + sendMs(e.gh.seen[0].body.length), 20_000 + sendMs(size)]);
  limits[1].end.abort();
  assert.equal((await sent).words, 'GitHub stopped answering. Check the connection and try again.');
});

test('a token that expired, one without the right (two kinds) and none each ask for a new one, before the trip goes up', async (ctx) => {
  const accounts = { github_pat_none: { login: 'a', gists: 'none' }, ghp_classic: { login: 'b', gists: 'classic' } };
  const NOT_ALLOWED = "This token isn't allowed to keep gists. Make a new one, and paste it here.";
  for (const [token, words] of /** @type {[string | null, string][]} */ ([
    ['github_pat_old', "GitHub didn't accept the token: it may have expired. Make a new one, and paste it here."],
    ['github_pat_none', NOT_ALLOWED], ['ghp_classic', NOT_ALLOWED], [null, 'This needs a GitHub token first.']])) {
    const d = await device(ctx, { token, accounts });
    assert.deepEqual(await failure(d.send()), { words, token: true, large: false }, String(token));
    assert.deepEqual(d.gh.seen.map((r) => r.method), token ? ['POST'] : []);
    assert.equal(await linkOf(d.store, d.trip), null);
  }
});

test('no request with the token follows a redirect, and none is answered from a cache', async (ctx) => {
  const d = await device(ctx);
  const other = await startGists();
  ctx.after(() => other.stop());
  d.gh.refuse('POST', 307, { headers: { location: `${other.origin}/gists` } });
  assert.equal((await failure(d.send())).words, 'GitHub answered 307.');
  assert.deepEqual(other.seen, []);
  // A browser gives a redirect it doesn't follow as an answer with no status.
  const none = { ...d.way, net: async () => /** @type {any} */ ({ status: 0, ok: false, type: 'opaqueredirect', headers: new Headers() }) };
  assert.equal((await failure(sendLink(d.store, d.trip, await d.share(), none))).words, "GitHub sent an answer annai can't read.");
  /** @type {any[]} */
  const inits = [];
  const way = { ...d.way, net: (/** @type {string} */ url, /** @type {RequestInit} */ init) => { inits.push(init); return d.way.net(url, init); } };
  const { link } = await sendLink(d.store, d.trip, await d.share(), way);
  d.gh.gists.clear();
  await takeBack(d.store, d.trip, link, way);
  assert.deepEqual(inits.map((i) => i.method), ['POST', 'PATCH', 'DELETE', 'HEAD']);
  assert.ok(inits.every((i) => i.redirect === 'manual' && i.cache === 'no-store' && i.headers.authorization === `Bearer ${MIA}`));
});

test('GitHub asking to slow down, in any of the ways its documentation gives, is said so and is never taken for a wrong token', async (ctx) => {
  const d = await device(ctx);
  const words = async (/** @type {number} */ status, /** @type {any} */ o) => {
    d.gh.refuse('POST', status, o);
    return failure(d.send());
  };
  const WAIT = { words: 'GitHub is getting too many requests. Try again in a few minutes.', token: false, large: false };
  assert.deepEqual(await words(429, {}), WAIT);
  assert.deepEqual(await words(403, { headers: { 'retry-after': '30' } }), WAIT);
  assert.deepEqual(await words(403, { headers: { 'x-ratelimit-remaining': '0' } }), WAIT);
  assert.deepEqual(await words(403, { body: '{"message":"You have exceeded a secondary rate limit."}' }), WAIT);
  assert.equal((await words(403, {})).token, true);
  assert.deepEqual(await words(502, {}), { words: 'GitHub answered 502.', token: false, large: false });
  assert.deepEqual(await words(201, { body: '<html>' }), { words: "GitHub sent an answer annai can't read.", token: false, large: false });
  // An answer that gives no address of the kind annai knows makes no link.
  assert.equal((await words(201, { body: '{"id":"ab12","files":{"annai.txt":{"raw_url":"http://elsewhere.example.test/raw/x/annai.txt"}}}' })).words, "GitHub sent an answer annai can't read.");
  assert.equal(await linkOf(d.store, d.trip), null);
});

test('a gist deleted on GitHub by hand: an update makes a new link, and taking back finds nothing left to do', async (ctx) => {
  const d = await device(ctx);
  const first = await d.send();
  d.gh.gists.clear();
  const { link, fresh, lost } = await d.send();
  assert.deepEqual([fresh, lost, first.lost], [true, true, false]);
  assert.ok(!('lost' in /** @type {any} */ (await linkOf(d.store, d.trip))), 'once it is there and said, the mark goes');
  assert.notEqual(link.id, first.link.id);
  assert.notEqual(link.key, first.link.key);
  assert.equal(await d.note(linkAddress(link)), 'Ferry code QX7TRV at nine.');
  assert.equal(await d.open(linkAddress(first.link)), 404);
  d.gh.gists.clear();
  await takeBack(d.store, d.trip, link, d.way);
  assert.equal(await linkOf(d.store, d.trip), null);
});

test("a link on another account than the token's is never said to be gone or taken back: it still works", async (ctx) => {
  const d = await device(ctx, { accounts: { [MIA]: { login: 'mia-example', gists: 'write' }, github_pat_ben: { login: 'ben-example', gists: 'write' } } });
  const { link } = await d.send();
  await saveToken(d.store, 'github_pat_ben');
  const OTHER = { words: "The link is on another GitHub account, or this token isn't allowed to change it. Paste a token of the account that made the link.", token: true, large: false };
  assert.deepEqual(await failure(takeBack(d.store, d.trip, link, d.way)), OTHER);
  assert.deepEqual(await failure(d.send()), OTHER);
  assert.deepEqual(await linkOf(d.store, d.trip), link);
  assert.equal(await d.note(linkAddress(link)), 'Ferry code QX7TRV at nine.');
  // Whether it is there couldn't be asked: nothing is said of it.
  d.gh.refuse('HEAD', 502);
  assert.equal((await failure(takeBack(d.store, d.trip, link, d.way))).words, 'GitHub answered 502.');
  assert.deepEqual(await linkOf(d.store, d.trip), link);
  await saveToken(d.store, MIA);
  await takeBack(d.store, d.trip, link, d.way);
  assert.equal(await d.open(linkAddress(link)), 404);
  assert.equal(await linkOf(d.store, d.trip), null);
});

test("a file past what GitHub gives whole is refused before anything is sent, with both sizes; one just under goes and comes back", async (ctx) => {
  const d = await device(ctx);
  // Encrypted: 31 bytes ahead, 16 for each MiB; as text: 4 characters for 3 bytes.
  const most = TEXT_MAX / 4 * 3 - 31 - 8 * 16;
  assert.deepEqual(await failure(sendLink(d.store, d.trip, new Blob([new Uint8Array(most + 1)]), d.way)), { words: 'This is 7.2 MB, and a link holds up to 7.1 MB.', token: false, large: true });
  assert.equal(d.gh.seen.length, 0);
  /** @type {number[]} */
  const up = [];
  const { link } = await sendLink(d.store, d.trip, new Blob([new Uint8Array(most)]), { ...d.way, onSend: (n) => up.push(n) });
  assert.equal(/** @type {any} */ (d.gh.gists.get(link.id)).versions[1].text.length, TEXT_MAX);
  assert.deepEqual(up, [Number(d.gh.seen[1].headers['content-length'])]);
});

/** The store, refusing the nth write of a trip's link as a full phone does. @param {import('../../src/core/types.js').Store} store @param {number} nth @returns {any} */
function full(store, nth) {
  let n = 0;
  return { ...store, tx: (/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => store.tx(stores, mode, (t) => fn({ ...t, putSecret: (/** @type {string} */ id, /** @type {any} */ v) => {
    if (id !== TOKEN && ++n === nth) throw new StorageFullError();
    return t.putSecret(id, v);
  } })) };
}

test('a full phone: refused at the first note, nothing of the trip goes out; refused at the last, the link works and is given', async (ctx) => {
  const d = await device(ctx);
  const file = await d.share();
  await assert.rejects(sendLink(full(d.store, 1), d.trip, file, d.way), StorageFullError);
  assert.deepEqual([...d.gh.gists.values()].map((g) => g.versions.map((v) => v.text)), [['annai']], 'a gist with nothing of the trip is left');
  assert.deepEqual(d.gh.seen.map((r) => r.method), ['POST']);
  const { link, fresh, unsaved } = await sendLink(full(d.store, 2), d.trip, file, d.way);
  assert.ok(unsaved instanceof StorageFullError);
  assert.equal(fresh, true);
  assert.equal(await d.note(linkAddress(link)), 'Ferry code QX7TRV at nine.');
  // The next try is at the same gist, and is noted.
  assert.equal((await d.send()).link.id, link.id);
  assert.ok((await linkOf(d.store, d.trip))?.at);
});

test('a trip removed while its gist is made: nothing of it goes, and nothing is noted', async (ctx) => {
  const d = await device(ctx);
  const file = await d.share();
  await removeTrip(d.store, d.trip);
  assert.equal((await failure(sendLink(d.store, d.trip, file, d.way))).words, 'That was already removed.');
  assert.deepEqual(await secretIds(d.store), [TOKEN]);
  assert.deepEqual([...d.gh.gists.values()].map((g) => g.versions.map((v) => v.text)), [['annai']]);
});

test("the token is kept trimmed, what isn't one is refused, and it can be forgotten; GitHub's page is asked for that one right", async () => {
  const store = createMemoryStore();
  await saveToken(store, `  ${MIA}\n`);
  assert.deepEqual(await store.tx(['secrets'], 'readonly', (t) => t.getSecret(TOKEN)), { token: MIA });
  for (const no of ['', '  ', 'github pat', 'ghp_abc…', 'トークン', 'https://github.com/settings']) {
    assert.deepEqual(await failure(saveToken(store, no)), { words: "That isn't a GitHub token. Copy it again, all of it.", token: true, large: false }, no);
  }
  assert.equal(await hasToken(store), true);
  await saveToken(store);
  assert.equal(await hasToken(store), false);
  assert.deepEqual(await secretIds(store), []);
  // The fine-grained kind's page: the classic one reads none of these, and its token would have every right it is ticked for.
  const page = new URL(TOKEN_PAGE);
  assert.equal(`${page.origin}${page.pathname}`, 'https://github.com/settings/personal-access-tokens/new');
  assert.deepEqual(Object.fromEntries(page.searchParams), { name: 'annai links', gists: 'write', expires_in: '366' });
});

test('whether any trip has a link, which Erase says goes on working: only one that has been sent', async (ctx) => {
  const d = await device(ctx);
  assert.equal(await hasLink(d.store), false, 'a token is no link');
  d.gh.drop('PATCH');
  await failure(d.send());
  assert.equal(await hasLink(d.store), false, 'nor is a gist the trip never reached');
  const { link } = await d.send();
  assert.equal(await hasLink(d.store), true);
  await takeBack(d.store, d.trip, link, d.way);
  assert.equal(await hasLink(d.store), false);
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test("what goes: a link leaves out the offline pack, by its files and through History, which a Share file carries; in a link the images Files lists and none of the trip's photos, else what a Share holds", async (ctx) => {
  const d = await device(ctx);
  const { ws, trip } = d;
  // A ticket's screenshot that became a booking (Files lists it), and a photo of the trip.
  await ws.write(trip, '/files/ticket.png', PNG, { type: 'image/png', author: 'user' });
  await ws.write(trip, '/bookings/inn.json', { id: 'inn', kind: 'lodging', status: 'confirmed', source: '/files/ticket.png', title: 'Harbour inn' }, { author: 'shiori' });
  await ws.write(trip, '/files/quay.png', new Uint8Array([...PNG, 0]), { type: 'image/png', author: 'user' });
  // The offline pack, written as pack/download.js writes it, one version of it replaced since.
  for (const found of ['Old Quay Toilets', 'New Quay Toilets']) await ws.write(trip, '/offline/osm/o0.json', JSON.stringify({ places: [found] }), { author: 'system' });
  // A reminder, and who is travelling.
  await ws.write(trip, '/watches/buy.json', { id: 'buy', owner: 'shiori', when: { type: 'enter', lat: 35.12345, lng: 135.12345, radius: 300 }, fallback: 'Buy the ring here' }, { author: 'shiori' });
  await ws.patch(trip, '/trip.json', { party: [{ name: 'Ben Example', age: 7 }] }, { author: 'user' });
  /** An archive of the trip: its files' paths, every entry as text, and who it says is travelling. @param {import('../../src/core/archive.js').Include} include @param {{ places: boolean, link?: boolean }} [share] */
  const holds = async (include, share) => {
    const { blob } = await exportArchive(d.store, { kind: 'trip', scopes: [trip], include, share, app: 'test' });
    const { zip, manifest } = await peekArchive(blob);
    const read = async (/** @type {string} */ n) => new TextDecoder().decode(await zip.read(n));
    return { files: manifest.files.map((f) => f.path).sort(), text: (await Promise.all(zip.names().map(read))).join('\n'), party: JSON.parse(await read(`trips/${trip}/trip.json`)).party };
  };
  for (const history of [false, true]) {
    const link = await holds({ ...PRESETS.link, history }, { places: true, link: true });
    const share = await holds({ ...PRESETS.share, history }, { places: true });
    assert.ok(!link.text.includes('Quay Toilets') && !link.text.includes('/offline/'), `no pack in a link, History ${history}`);
    assert.ok(share.files.includes('/offline/osm/o0.json') && share.text.includes('New Quay Toilets'), `a Share file carries the pack, History ${history}`);
    assert.equal(share.text.includes('Old Quay Toilets'), history, 'and with History what it names');
    assert.equal(link.text.includes('"file.write"'), history, 'History is there to look through when ticked');
    assert.ok(link.files.includes('/files/ticket.png') && link.files.includes('/bookings/inn.json'), 'the ticket goes with its booking');
    assert.ok(!link.files.includes('/files/quay.png') && share.files.includes('/files/quay.png'), 'a photo goes in a Share alone');
    // Reminders and the travel party among the rest: a link holds of them what a Share does.
    assert.deepEqual(link.files, share.files.filter((p) => p !== '/files/quay.png' && !p.startsWith('/offline/')));
    assert.deepEqual(link.party, share.party);
    assert.ok(!link.files.some((p) => p.startsWith('/watches/')), 'no reminder goes');
    assert.deepEqual(link.party, [], 'nobody is named as travelling');
  }
  assert.ok(!(await holds({ ...PRESETS.share, photos: false }, { places: true })).files.includes('/files/ticket.png'), "the rule of the images Files lists is a link's alone");
  // What the pack was told of names speaks of a stop taken off, and of the articles around it, until the first run after a month: a Backup's alone.
  await ws.write(trip, `${LOOKUPS}n1.json`, JSON.stringify({ ask: 'q', titles: ['Secret Clinic'], query: { pages: [] }, got: Date.now() }), { author: 'system' });
  for (const places of [true, false]) assert.ok(!(await holds(PRESETS.share, { places })).text.includes('Secret Clinic'), `places ${places}`);
  const backup = await holds(PRESETS.backup);
  assert.ok(backup.text.includes('Secret Clinic'));
  assert.ok(backup.files.includes('/offline/osm/o0.json') && backup.text.includes('Old Quay Toilets'), 'a Backup keeps the pack, as before');
});

test("a link without photos holds none that came in a mail, though something was made of the mail: a friend's picture beside their booking's words stays behind", async (ctx) => {
  const d = await device(ctx);
  const mail = await d.ws.write(d.trip, '/files/cabin.eml', new TextEncoder().encode('From: ben@example.com\nSubject: Our cabin\n\nBooked.'), { type: 'message/rfc822', author: 'user' });
  await d.ws.write(d.trip, '/files/kids.png', PNG, { type: 'image/png', author: 'user', source: mail.hash }); // as add-files.js keeps what a mail brought
  await d.ws.write(d.trip, '/bookings/cabin.json', { id: 'cabin', kind: 'lodging', status: 'unverified', unsure: [], source: '/trip/files/cabin.eml', title: 'Harbour Row Rooms' }, { author: 'shiori' });
  const { manifest } = await peekArchive(await d.share());
  assert.deepEqual(manifest.files.map((f) => f.path).filter((p) => p.startsWith('/files/') || p.startsWith('/bookings/')).sort(), ['/bookings/cabin.json', '/files/cabin.eml']);
});

test("a photo waiting to be read doesn't go with a link: Files lists it until Shiori has read it", async (ctx) => {
  const d = await device(ctx);
  await d.ws.write(d.trip, '/files/beach.png', PNG, { type: 'image/png', author: 'user' });
  await logEvent(d.store, d.trip, { type: 'wake', actor: 'system', data: { id: 'w-1', reasons: [{ kind: 'file', text: 'A new file: /trip/files/beach.png', files: ['/files/beach.png'] }] } });
  assert.deepEqual(fileRows(await readTripFiles(d.ws, d.store, d.trip)).map((r) => [r.path, r.became[0].kind]), [['/files/beach.png', 'waiting']]);
  const { manifest } = await peekArchive(await d.share());
  assert.ok(!manifest.files.some((f) => f.path === '/files/beach.png'));
});

test('a gist deleted by hand, and the signal lost at either step of its replacement: the next try still says it is a new link', async (ctx) => {
  for (const at of ['POST', 'PATCH']) {
    const d = await device(ctx);
    const first = await d.send();
    d.gh.gists.clear();
    // The change to the old gist is a 404, its absence is asked, and the break comes at the new one.
    if (at === 'PATCH') d.gh.refuse('PATCH', 404);
    d.gh.drop(at);
    assert.equal((await failure(d.send())).words, "annai couldn't reach GitHub. Is the device offline, or the server down?");
    const noted = /** @type {any} */ (await linkOf(d.store, d.trip));
    if (at === 'POST') assert.deepEqual(noted, first.link, 'the old record stays until the new gist is noted');
    else assert.deepEqual([noted.id === first.link.id, noted.at, noted.lost], [false, null, true]);
    // Twice over: the unfilled one gone too, it is still a link in place of one that was sent.
    d.gh.gists.clear();
    const { link, fresh, lost } = await d.send();
    assert.deepEqual([fresh, lost], [true, true], at);
    assert.equal(await d.note(linkAddress(link)), 'Ferry code QX7TRV at nine.');
  }
  // A first send that broke off was no link: the one that follows is simply ready.
  const d = await device(ctx);
  d.gh.drop('PATCH');
  await failure(d.send());
  d.gh.gists.clear();
  assert.equal((await d.send()).lost, false);
});

test("a first send cut off, then a token of another account: a new gist is made, since the unfilled one is nobody's link", async (ctx) => {
  const d = await device(ctx, { accounts: { [MIA]: { login: 'mia-example', gists: 'write' }, github_pat_ben: { login: 'ben-example', gists: 'write' } } });
  d.gh.drop('PATCH');
  await failure(d.send());
  await saveToken(d.store, 'github_pat_ben');
  const { link, fresh, lost } = await d.send();
  assert.deepEqual([fresh, lost], [true, false]);
  assert.match(link.url, /\/ben-example\//);
  assert.equal(await d.note(linkAddress(link)), 'Ferry code QX7TRV at nine.');
});

test('"Replace mine" takes the link to the copy that replaces the trip, to update there; a second linked copy keeps its own', async (ctx) => {
  const d = await device(ctx);
  const { blob } = await exportArchive(d.store, { kind: 'trip', scopes: [d.trip], include: PRESETS.backup, app: 'test' });
  const first = (await d.send()).link;
  const replace = async () => (await importArchive(d.store, await peekArchive(blob), { trips: { [d.trip]: 'replace' } })).trips[0];
  const now = await replace();
  assert.deepEqual([await linkOf(d.store, now), await linkOf(d.store, d.trip)], [first, null]);
  await d.ws.write(now, '/notes/plan.md', 'Ferry at ten now.', { author: 'user' });
  const file = (await exportArchive(d.store, { kind: 'trip', scopes: [now], include: PRESETS.link, share: { places: true, link: true }, app: 'test' })).blob;
  assert.equal((await sendLink(d.store, now, file, d.way)).link.id, first.id, 'the friends have the same link');
  // Two copies of one trip here, each with a link: none is forgotten by a Replace of both.
  const copy = (await importArchive(d.store, await peekArchive(blob))).trips[0];
  const second = (await sendLink(d.store, copy, file, d.way)).link;
  const third = await replace();
  const kept = await Promise.all([third, now, copy].map((id) => linkOf(d.store, id)));
  assert.deepEqual(kept.map((l) => l?.id).filter(Boolean).sort(), [first.id, second.id].sort());
  assert.ok(kept[0], 'the new copy has one of them');
});

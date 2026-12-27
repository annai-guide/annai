import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createMemoryStore } from '../fakes/store-memory.js';
import { browserFetch } from '../fakes/browser-fetch.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip } from '../../src/core/scopes.js';
import { logEvent } from '../../src/core/events.js';
import { exportArchive, importArchive, peekArchive, PRESETS } from '../../src/core/archive.js';

// A trip opened by a link, "#import=<address>" (spec §12.3), on the import screen: the screen first, then the download, every way it can go wrong in
// words of its own with Try again, the link's key, a trip that is here already, and the line for a phone's browser. The file comes from a real server
// on this machine, asked as a browser asks.

// The least DOM the import screen and home touch.
class Node {}
class El extends Node {
  /** @param {string} tag */
  constructor(tag) {
    super();
    this.tag = tag;
    /** @type {any[]} */ this.children = [];
    /** @type {Record<string, string>} */ this.attrs = {};
    /** @type {Record<string, ((e: any) => any)[]>} */ this.on = {};
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classList = { toggle() {} };
  }
  /** @param {string} k @param {string} v */
  setAttribute(k, v) { this.attrs[k] = v; }
  /** @param {string} k @param {(e: any) => any} fn */
  addEventListener(k, fn) { (this.on[k] ??= []).push(fn); }
  /** @param {...any} cs */
  append(...cs) { this.children.push(...cs); }
  /** @param {...any} cs */
  replaceChildren(...cs) { this.children = cs.filter((c) => c !== null && c !== undefined); }
  get hidden() { return 'hidden' in this.attrs; }
  set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  set textContent(v) { this.children = v ? [{ text: String(v) }] : []; }
  /** @returns {string} */
  get textContent() { return this.children.map((c) => c.text ?? c.textContent).join(''); }
  /** Every element in it, itself first. @returns {El[]} */
  get all() { return [this, ...this.children.flatMap((c) => (c instanceof El ? c.all : []))]; }
  select() { selected.push(/** @type {any} */ (this).value); }
}
/** What was selected for the user to copy. @type {string[]} */
const selected = [];

const PAGE = 'https://annai.example.test';
const env = /** @type {any} */ (globalThis);
const real = { fetch: env.fetch, location: env.location };
const asBrowser = browserFetch(PAGE);
const win = new EventTarget();
let standalone = false;
Object.assign(env, {
  Node, location: { href: `${PAGE}/#/import`, hash: '' }, document: Object.assign(new EventTarget(), { createElement: (/** @type {string} */ t) => new El(t), createTextNode: (/** @type {string} */ text) => ({ text }) }),
  matchMedia: () => ({ matches: standalone, addEventListener() {} }), requestAnimationFrame: (/** @type {() => void} */ fn) => setTimeout(fn, 0),
  addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win),
});
const { renderImport } = await import('../../src/ui/screens/import.js');
const { renderTrips } = await import('../../src/ui/screens/trips.js');
const { setPendingImport } = await import('../../src/ui/import-state.js');

/** @type {http.Server} */
let server;
/** @type {string} */
let site;
/** @type {string[]} */
let asked = [];
/** @type {(req: http.IncomingMessage, res: http.ServerResponse) => void} */
let answer;
before(async () => {
  server = http.createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    answer(req, res);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  site = `127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
});
beforeEach(() => {
  leave(); // a failed test's screen is still on show, and the next at its address would be given it
  asked = [];
  standalone = false;
  env.fetch = asBrowser;
});
after(() => {
  server.closeAllConnections();
  server.close();
  env.fetch = real.fetch;
  for (const k of ['document', 'Node', 'matchMedia', 'requestAnimationFrame', 'addEventListener', 'removeEventListener']) delete env[k];
  if (real.location === undefined) delete env.location;
  else env.location = real.location;
});

const KEY = '0123456789abcdef0123456789abcdef';
const OPEN = { 'Access-Control-Allow-Origin': '*' };
/** Answers with a file. @param {Blob} blob */
const gives = (blob) => async (/** @type {any} */ _req, /** @type {http.ServerResponse} */ res) => {
  res.writeHead(200, { ...OPEN, 'Content-Length': blob.size });
  res.end(Buffer.from(await blob.arrayBuffer()));
};
/** Another traveller's trip, and its Share as a file, made anew at each call. */
async function sender(title = 'Shared Big Sur') {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const id = await createTrip(ws, { title });
  const share = async (/** @type {string} */ passphrase = '', history = false) => (await exportArchive(store, { kind: 'trip', scopes: [id], include: { ...PRESETS.share, history }, passphrase: passphrase || undefined, iterations: 100_000, app: '0.1.0' })).blob;
  return { store, ws, id, share };
}
/** A device with annai on it, and what its screens were told. */
async function device() {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  /** @type {string[]} */ const went = [];
  /** @type {string[]} */ const toasts = [];
  const ctx = { store, ws, go: (/** @type {string} */ to) => went.push(to), notices: { toast: (/** @type {string} */ w) => toasts.push(w), card() {} }, moveWaiting: async () => null };
  const active = async () => (await store.tx(['scopes'], 'readonly', (t) => t.listScopes())).filter((s) => s.kind === 'trip' && s.status === 'active');
  return { ctx, store, ws, went, toasts, active };
}
/** The user goes elsewhere. */
const leave = () => win.dispatchEvent(new Event('hashchange'));
/** @param {() => unknown} there @param {() => string} [said] */
async function until(there, said = () => '') {
  for (let i = 0; i < 1000; i++) {
    if (there()) return;
    await new Promise((r) => { setTimeout(r, 5); });
  }
  assert.fail(`it never came: ${said()}`);
}
/** The import screen at a link. @param {any} ctx @param {string} address the file's, with its key if any */
async function at(ctx, address) {
  env.location.hash = `#import=${encodeURIComponent(address)}`;
  env.location.href = `${PAGE}/${env.location.hash}`;
  const screen = /** @type {any} */ (await renderImport(ctx, { params: { url: address } }));
  const button = (/** @type {string} */ name) => screen.all.find((/** @type {El} */ e) => (e.tag === 'button' || e.tag === 'a') && e.textContent === name);
  return {
    screen, button,
    words: () => /** @type {string} */ (screen.textContent),
    wait: (/** @type {RegExp} */ re) => until(() => re.test(screen.textContent), () => screen.textContent),
    tap: (/** @type {string} */ name) => button(name).on.click[0]({}),
    /** The choice drawn as made. @returns {string | undefined} */
    chosen: () => screen.all.find((/** @type {any} */ e) => e.attrs.type === 'radio' && e.checked)?.attrs.value,
  };
}

/**
 * The import screen for a link to url, once it has downloaded the file and read its start: its words, and the address it asked for.
 * @param {string} url @param {Blob} blob
 */
async function opened(url, blob) {
  /** @type {string[]} */
  const from = [];
  env.fetch = async (/** @type {string} */ u) => {
    from.push(u);
    return new Response(blob, { headers: { 'Content-Type': 'application/zip' } });
  };
  const { ctx } = await device();
  const s = await at(ctx, url);
  await s.wait(/is encrypted/);
  leave();
  return { words: s.words(), from };
}

test('an import link whose file name holds a stray "%" opens the file, named as written, and the escapes beside it are read', async () => {
  const blob = await (await sender()).share('p');
  for (const [url, name] of [
    ['https://files.example.test/50%off.annai.zip', '50%off.annai.zip'],
    ['https://files.example.test/50%off%20sale.annai.zip', '50%off sale.annai.zip'],
    ['https://files.example.test/100%25%20done.annai.zip', '100% done.annai.zip'],
    ['https://files.example.test/%E6%97%85.annai.zip', '旅.annai.zip'],
    ['https://files.example.test/bad%ff.annai.zip', 'bad%ff.annai.zip'],
    ['https://files.example.test/caf%E9%20menu.annai.zip', 'caf%E9%20menu.annai.zip'],
  ]) {
    const { words, from } = await opened(url, blob);
    assert.deepEqual(from, [url], 'the address is downloaded as the link gave it');
    assert.ok(words.includes(`${name} is encrypted.`), `${url}: ${words}`);
  }
});

test('a relative import link downloads, and is named by its last part, read against the page', async () => {
  const blob = await (await sender()).share('p');
  for (const [url, name] of [
    ['/zz-shared/trip%20one.annai.zip', 'trip one.annai.zip'],
    ['/zz-shared/50%off.annai.zip', '50%off.annai.zip'],
    ['trip.annai.zip', 'trip.annai.zip'],
  ]) {
    const { words, from } = await opened(url, blob);
    assert.deepEqual(from, [new URL(url, PAGE).href], 'the address is downloaded as the link gave it, from beside the page');
    assert.ok(words.includes(`${name} is encrypted.`), `${url}: ${words}`);
  }
});

test('the screen is there before the file: whose site it comes from, how much has come, and Cancel; then the preview', async (t) => {
  const file = Buffer.from(await (await (await sender()).share()).arrayBuffer());
  /** @type {http.ServerResponse | null} */
  let res = null;
  answer = (_req, r) => { res = r; };
  const { ctx } = await device();
  const s = await at(ctx, `http://${site}/a.annai.zip`);
  assert.match(s.words(), new RegExp(`Downloading from ${site}…`));
  assert.equal(s.button('Cancel').attrs.href, '#/trips');
  await until(() => res);
  const reply = /** @type {http.ServerResponse} */ (/** @type {unknown} */ (res));
  reply.writeHead(200, { ...OPEN, 'Content-Length': file.length });
  reply.write(file.subarray(0, 100));
  await s.wait(/100 bytes so far/);
  // Said at most once a second: a screen reader reads it out.
  const said = s.words();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  reply.write(file.subarray(100, 200));
  await new Promise((r) => { setTimeout(r, 30); });
  assert.equal(s.words(), said);
  reply.end(file.subarray(200));
  await s.wait(/Shared Big Sur/);
  assert.ok(s.button('Import'));
  leave();
});

test('drawn again at its address, it is the same screen and the same download; come to again, a new one', async () => {
  answer = gives(await (await sender()).share());
  const { ctx } = await device();
  const url = `http://${site}/a.annai.zip`;
  const s = await at(ctx, url);
  assert.equal(await renderImport(ctx, { params: { url } }), s.screen, 'while it downloads');
  await s.wait(/Shared Big Sur/);
  assert.equal(await renderImport(ctx, { params: { url } }), s.screen, 'and after');
  assert.deepEqual(asked, ['GET /a.annai.zip']);
  leave();
  const again = await at(ctx, url);
  assert.notEqual(again.screen, s.screen);
  await again.wait(/Shared Big Sur/);
  assert.equal(asked.length, 2);
  leave();
});

test('a file opened from the phone, shared into annai, or a backup previewed, is the same screen when it is drawn again, its preview or its import with it; another file has its own', async (t) => {
  const file = async (/** @type {string} */ title) => new File([await (await sender(title)).share()], 'trip.annai.zip');
  const { ctx, active } = await device();
  const draw = async (params = {}) => /** @type {any} */ (await renderImport(ctx, { params }));
  setPendingImport([await file('Shared Big Sur')], { archive: true });
  const picked = await draw();
  assert.equal(await draw(), picked, 'while the file is read');
  await until(() => /Shared Big Sur/.test(picked.textContent));
  // Drawn again as the import runs, it is the screen that says how it ended.
  picked.all.find((/** @type {El} */ e) => e.tag === 'button' && e.textContent === 'Import').on.click[0]({});
  assert.equal(await draw(), picked);
  await until(() => /Imported\./.test(picked.textContent));
  assert.equal((await active()).length, 1);
  setPendingImport([await file('Shared Kyoto')], { archive: true });
  const next = await draw();
  assert.notEqual(next, picked);
  await until(() => /Shared Kyoto/.test(next.textContent));
  // Files dropped on annai are only here.
  setPendingImport([new File(['x'], 'menu.pdf')]);
  const dropped = await draw();
  assert.match(dropped.textContent, /menu\.pdf/);
  assert.equal(await draw(), dropped);
  leave();
  assert.match((await draw()).textContent, /Choose an annai file/, 'come to again, it has nothing');
  leave();
  // One shared into annai leaves its inbox as it opens.
  const bytes = await (await file('Shared Nara')).arrayBuffer();
  const inbox = new Map([['/inbox/1-trip', new Response(bytes, { headers: { 'X-Annai-Name': 'trip.annai.zip' } })]]);
  Object.defineProperty(env, 'caches', { configurable: true, value: { open: async () => ({ keys: async () => [...inbox.keys()], match: async (/** @type {string} */ k) => inbox.get(k)?.clone(), delete: async (/** @type {string} */ k) => inbox.delete(k) }) } });
  t.after(() => { delete env.caches; });
  const shared = await draw({ inbox: '1' });
  assert.equal(inbox.size, 0);
  assert.equal(await draw({ inbox: '1' }), shared);
  await until(() => /Shared Nara/.test(shared.textContent));
  leave();
  // A backup a git place told by its manifest alone, previewed: its files come as it is imported.
  const { manifest } = await peekArchive(await (await sender('Peeked Oslo')).share());
  setPendingImport([], { archive: true, from: { target: 't', remote: { id: 'c1', at: 0 } }, peeked: manifest });
  const peeked = await draw();
  assert.equal(await draw(), peeked);
  leave();
});

test('a link left while its sealed file is being read draws no preview', async (t) => {
  answer = gives(await (await sender()).share(KEY));
  const { ctx } = await device();
  const replace = El.prototype.replaceChildren;
  t.after(() => { El.prototype.replaceChildren = replace; });
  // Left as the screen says it is reading, before the file is open.
  El.prototype.replaceChildren = function (...cs) {
    replace.call(this, ...cs);
    if (/Reading a\.annai…/.test(this.textContent)) leave();
  };
  const s = await at(ctx, `http://${site}/a.annai#${KEY}`);
  await s.wait(/Reading a\.annai…/);
  await new Promise((r) => { setTimeout(r, 500); }); // far longer than opening this file takes
  assert.ok(!s.button('Import'), s.words());
});

test('another link drawn before this one is let go, even the same address written another way, has a screen of its own', async () => {
  answer = gives(await (await sender()).share());
  const { ctx } = await device();
  const url = `http://${site}/a.annai.zip`;
  const first = await at(ctx, url);
  await first.wait(/Shared Big Sur/);
  // As the shell does it: it draws the new screen in its hashchange listener, before the old screen's own listener runs. A listener added while an
  // event is dispatched does not hear it, so the new screen's go to a target of their own here.
  const { addEventListener, removeEventListener } = env;
  const later = new EventTarget();
  Object.assign(env, { addEventListener: later.addEventListener.bind(later), removeEventListener: later.removeEventListener.bind(later) });
  env.location.hash = env.location.hash.replace('%3A', '%3a');
  const second = /** @type {any} */ (await renderImport(ctx, { params: { url } }));
  Object.assign(env, { addEventListener, removeEventListener });
  leave();
  assert.notEqual(second, first.screen);
  assert.equal(await renderImport(ctx, { params: { url } }), second, 'drawn again, it is the same screen');
  await until(() => /Shared Big Sur/.test(second.textContent), () => second.textContent);
  assert.equal(asked.length, 2);
  later.dispatchEvent(new Event('hashchange'));
  leave();
});

test('leaving stops the download, and the screen left says nothing more', async () => {
  let closed = Promise.resolve([]);
  answer = (_req, res) => {
    closed = /** @type {any} */ (once(res, 'close'));
    res.writeHead(200, { ...OPEN, 'Content-Length': 5_000_000 });
    res.write(Buffer.alloc(2048));
  };
  const { ctx } = await device();
  const s = await at(ctx, `http://${site}/a.annai.zip`);
  await s.wait(/2\.0 kB so far/);
  const words = s.words();
  leave();
  await closed;
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(s.words(), words);
  assert.equal(asked.length, 1);
});

test('each way a download can fail says what it is, and Try again gets the file', async () => {
  const good = gives(await (await sender()).share());
  const { ctx } = await device();
  for (const [bad, words] of /** @type {[typeof answer, RegExp][]} */ ([
    [(_q, r) => { r.writeHead(404, OPEN); r.end(); }, /There is no trip at this link any more\. Ask whoever sent it for a new one\./],
    [(_q, r) => { r.writeHead(429, OPEN); r.end(); }, /is getting too many requests\. Try again in a few minutes\./],
    [(_q, r) => { r.writeHead(200, { ...OPEN, 'Content-Length': 9999 }); r.write('half', () => r.destroy()); }, /broke off after 4 bytes\./],
    [(_q, r) => { r.writeHead(200); r.end('x'); }, /couldn't download it from 127\.0\.0\.1:\d+: the site can't be reached, or it doesn't let other web apps/],
    [(_q, r) => { r.writeHead(200, OPEN); r.end('<!doctype html>'); }, /This file isn't an annai file, or it is damaged/],
  ])) {
    answer = bad;
    const s = await at(ctx, `http://${site}/a.annai.zip`);
    await s.wait(words);
    assert.ok(!s.button('Cancel'), 'nothing is under way');
    answer = good;
    s.tap('Try again');
    assert.match(s.words(), /Downloading from/);
    await s.wait(/Shared Big Sur/);
    leave();
  }
});

test("a link's key opens its file with no question, and goes to no server", async () => {
  answer = gives(await (await sender()).share(KEY));
  const { ctx } = await device();
  const s = await at(ctx, `http://${site}/a.annai#${KEY}…`);
  await s.wait(/Shared Big Sur/);
  assert.ok(s.button('Import'));
  assert.deepEqual(asked, ['GET /a.annai']);
  leave();
  // Without one, the file asks for its passphrase, as it always did.
  const asks = await at(ctx, `http://${site}/a.annai`);
  await asks.wait(/a\.annai is encrypted\./);
  const unlock = (/** @type {string} */ words) => {
    asks.screen.all.find((/** @type {any} */ e) => e.attrs.type === 'password').value = words;
    asks.screen.all.find((/** @type {El} */ e) => e.tag === 'form').on.submit[0]({ preventDefault() {} });
  };
  // A passphrase that is wrong is asked for again: there is no key here to blame.
  unlock('not it');
  await until(() => asks.screen.all.some((/** @type {El} */ e) => e.attrs.role === 'alert'), asks.words);
  assert.ok(asks.button('Unlock'), asks.words());
  unlock(KEY);
  await asks.wait(/Shared Big Sur/);
  leave();
});

test('a link with a key opens only an encrypted file, and a key that fits no file asks for no passphrase', async () => {
  const them = await sender("Somebody else's trip");
  const { ctx } = await device();
  answer = gives(await them.share());
  const swapped = await at(ctx, `http://${site}/a.annai#${KEY}`);
  await swapped.wait(/the file there isn't encrypted, so it isn't the one the link was made for\. Ask whoever sent it for a new link\./);
  assert.ok(!swapped.words().includes("Somebody else's trip"));
  assert.ok(!swapped.button('Import') && swapped.button('Try again'));
  leave();
  // A plain file opens by a link with no key; a word after the "#" is none.
  const plain = await at(ctx, `http://${site}/a.annai.zip#section`);
  await plain.wait(/Somebody else's trip/);
  leave();
  answer = gives(await them.share('typed by hand'));
  const wrong = await at(ctx, `http://${site}/a.annai#${KEY}`);
  await wrong.wait(/This link's key doesn't open its file, or the file is damaged\. Ask whoever sent it for a new link\./);
  assert.ok(!wrong.button('Unlock') && wrong.button('Try again'));
  leave();
});

test('a link that was cut says so and asks no server; the whole one can be pasted there', async () => {
  const { ctx, went } = await device();
  const s = await at(ctx, `http://${site}/a.annai#${KEY.slice(0, 20)}`);
  assert.match(s.words(), /This link was cut: copy all of it\./);
  const form = s.screen.all.find((/** @type {El} */ e) => e.tag === 'form');
  const field = s.screen.all.find((/** @type {El} */ e) => e.tag === 'textarea');
  const open = () => form.on.submit[0]({ preventDefault() {} });
  field.value = 'see you on Friday';
  open();
  assert.match(s.words(), /There is no link in that\. Paste an annai link, or the address of an annai file\./);
  assert.deepEqual(went, []);
  const whole = `#import=${encodeURIComponent(`http://${site}/a.annai#${KEY}`)}`;
  field.value = `Our trip: https://annai.guide/${whole}\nSee you`;
  open();
  assert.deepEqual(went, [whole]);
  assert.deepEqual(asked, []);
});

test("a chat's message shared into annai that holds an annai link opens the link, and is offered to no trip", async (t) => {
  /** @type {Map<string, Response>} */
  const inbox = new Map();
  Object.defineProperty(env, 'caches', { configurable: true, value: { open: async () => ({ keys: async () => [...inbox.keys()], match: async (/** @type {string} */ k) => inbox.get(k)?.clone(), delete: async (/** @type {string} */ k) => inbox.delete(k) }) } });
  t.after(() => { delete env.caches; });
  const { ctx } = await device();
  /** @type {string[]} */
  const replaced = [];
  Object.assign(ctx, { replace: (/** @type {string} */ to) => replaced.push(to) });
  const kept = (/** @type {string} */ words, /** @type {string} */ name) => new Response(words, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Annai-Name': encodeURIComponent(name) } });
  // As sw.js keeps a share's words, and any files that came with them, listed in any order.
  const shared = async (/** @type {string} */ words, /** @type {string[]} */ files = [], name = 'shared text.txt') => {
    inbox.clear();
    inbox.set('/inbox/1-text', kept(words, name));
    for (const file of files) inbox.set(`/inbox/1-${file}`, kept('x', file));
    return /** @type {any} */ (await renderImport(ctx, { params: { inbox: '1' } }));
  };
  const link = `#import=${encodeURIComponent(`https://files.example.test/a.annai#${KEY}`)}`;
  await shared(`Our trip!\n\nhttps://annai.guide/${link}\nSee you`);
  assert.deepEqual([replaced, inbox.size], [[link], 0]);
  // Any other message is offered to a trip as before, one with an address of another kind too.
  const screen = await shared('The menu: https://files.example.test/menu.pdf');
  assert.match(screen.textContent, /shared text\.txt/);
  assert.deepEqual([replaced.length, inbox.size], [1, 1]);
  // So are a text file of theirs with such a link in it, and a message that came with files.
  assert.match((await shared(`https://annai.guide/${link}`, [], 'notes.txt')).textContent, /notes\.txt/);
  assert.match((await shared(`https://annai.guide/${link}`, ['a.pdf'])).textContent, /a\.pdf/);
  assert.equal(replaced.length, 1);
});

test('Trips has Open a link beside Open an annai file; it leads to the import screen, where one is pasted', async () => {
  const { ctx } = await device();
  const home = /** @type {any} */ (await renderTrips(ctx));
  const acts = home.all.filter((/** @type {any} */ e) => e.className === 'acts' && e.textContent.includes('Open an annai file'))[0];
  const link = acts.all.find((/** @type {El} */ e) => e.tag === 'a' && e.textContent === 'Open a link');
  assert.equal(link?.attrs.href, '#/import');
  const empty = /** @type {any} */ (await renderImport(ctx, { params: {} }));
  assert.ok(empty.all.some((/** @type {El} */ e) => e.tag === 'textarea'));
  assert.match(empty.textContent, /An annai link, or the address of an annai file[^]*Choose an annai file/, 'the field first');
});

/** What this browser says it is, for one test. @param {import('node:test').TestContext} t @param {Record<string, unknown>} says */
function browserSays(t, says) {
  for (const [k, value] of Object.entries(says)) Object.defineProperty(navigator, k, { value, configurable: true });
  t.after(() => { for (const k of Object.keys(says)) delete /** @type {any} */ (navigator)[k]; });
}
const HOME = /Have annai on your Home Screen\? A trip opened here may not show there\. Copy the link, then tap Open a link there\./;

test("on a phone whose browser it is, not annai's own window, a line says that a trip opened here may not show on the Home Screen, with Copy link", async (t) => {
  answer = gives(await (await sender()).share(KEY));
  const { ctx, toasts } = await device();
  const file = `http://${site}/a.annai#${KEY}`;
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0';
  for (const [userAgent, own, line] of /** @type {[string, boolean, boolean][]} */ ([
    [IPHONE, false, true],
    ['Mozilla/5.0 (Linux; Android 16; Pixel 9; wv) AppleWebKit/537.36 Chrome/143 Mobile Safari/537.36', false, true],
    [IPHONE, true, false],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143 Safari/537.36', false, false],
  ])) {
    browserSays(t, { userAgent });
    standalone = own;
    const s = await at(ctx, file);
    assert.equal(HOME.test(s.words()), line, `${userAgent}, ${own ? 'installed' : 'in a browser'}`);
    assert.equal(Boolean(s.button('Copy link')), line);
    if (line) assert.match(s.words(), /Downloading from[^]*Have annai on your Home Screen\?/, 'under the download');
    leave();
  }
  browserSays(t, { userAgent: IPHONE });
  standalone = false;
  const s = await at(ctx, file);
  /** @type {string[]} */
  const copied = [];
  browserSays(t, { clipboard: { writeText: async (/** @type {string} */ x) => { copied.push(x); } } });
  await s.tap('Copy link');
  const link = `${PAGE}/#import=${encodeURIComponent(file)}`;
  assert.deepEqual([copied, toasts], [[link], ['Copied']]);
  // A chat app's browser may refuse: the link is there to copy by hand, in a field (Remote trace's copy of a screen reads none).
  const shown = s.screen.all.find((/** @type {El} */ e) => e.tag === 'textarea');
  assert.equal(shown.hidden, true);
  browserSays(t, { clipboard: { writeText: async () => { throw new Error('NotAllowedError'); } } });
  await s.tap('Copy link');
  assert.deepEqual([shown.hidden, shown.value, selected], [false, link, [link]]);
  assert.equal(toasts.at(-1), "Copying didn't work here: it is selected, so copy it yourself.");
  leave();
});

const CHANGED = /Yours may have things this file doesn't: photos, changes, talks with Shiori\. If you replace it, they stay with your copy in Archived\./;

test('a link opened again takes the place of the trip it gave, when nothing was done with it here', async () => {
  const them = await sender();
  const me = await device();
  // What its sender said and wrote before it came is theirs, not this user's.
  await logEvent(them.store, them.id, { type: 'msg.user', actor: 'user', data: { text: 'Somewhere by the sea' } });
  answer = gives(await them.share(KEY, true));
  const url = `http://${site}/a.annai#${KEY}`;
  const first = await at(me.ctx, url);
  await first.wait(/Shared Big Sur/);
  assert.equal(first.chosen(), undefined, 'none here yet: nothing to choose');
  first.tap('Import');
  await first.wait(/Imported\./);
  leave();
  const [mine] = await me.active();
  // annai's own writes are no change of the user's: an offline pack, a name read off a file.
  await me.ws.write(mine.id, '/names.json', '{}', { author: 'system' });
  await logEvent(me.store, mine.id, { type: 'net.request', data: {} });
  // A line set aside is nobody's.
  await logEvent(me.store, mine.id, { type: 'heard', actor: 'user', data: { text: 'two coffees', dismissed: true } });
  await them.ws.write(them.id, '/notes/new.md', 'A new hotel', { author: 'user' });
  answer = gives(await them.share(KEY));
  const again = await at(me.ctx, url);
  await again.wait(/You already have "Shared Big Sur"/);
  assert.equal(again.chosen(), 'replace');
  assert.doesNotMatch(again.words(), CHANGED);
  // The same file picked on the device starts on Replace mine too: nothing of the user's is in the copy here.
  setPendingImport([new File([await them.share()], 'big-sur.annai.zip')], { archive: true });
  const picked = /** @type {any} */ (await renderImport(me.ctx, { params: {} }));
  await until(() => /You already have/.test(picked.textContent));
  assert.equal(picked.all.find((/** @type {any} */ e) => e.attrs.type === 'radio' && e.checked).attrs.value, 'replace');
  again.tap('Import');
  await again.wait(/1 older copy moved to Archived\./);
  leave();
  const now = await me.active();
  assert.equal(now.length, 1);
  assert.equal(await me.ws.readText(now[0].id, '/notes/new.md'), 'A new hotel');
});

test("Replace mine says that the new copy has no offline pack, where the copy it replaces had one and the new one brings none; and says nothing of it otherwise", async () => {
  const NONE = /The new copy has no offline pack until you open it and tap Download under Offline pack\./;
  const packed = (/** @type {any} */ ws, /** @type {string} */ id) => ws.write(id, '/offline/pack.json', JSON.stringify({ format: 1, key: 'k', at: '2026-12-25T09:00:00.000Z', files: [], guides: [], failed: [], stopped: false }), { author: 'system' });
  // A download the last release left cut off: parts and no pack.json, which is a pack all the same. Her voice's clips alone are none.
  const parts = (/** @type {any} */ ws, /** @type {string} */ id) => ws.write(id, '/offline/osm/o1.json', JSON.stringify({ area: { points: [[36.3, -121.9]], radius: 5000 }, rows: [] }), { author: 'system' });
  const clips = (/** @type {any} */ ws, /** @type {string} */ id) => ws.write(id, `/offline/voice/${'ab'.repeat(32)}`, new Uint8Array([1, 2, 3]), { author: 'system', type: 'audio/mpeg' });
  // What the copy here has in its pack's folder, whether the file brings a pack (a Share does, a link never), what is chosen, and whether annai says it.
  for (const [mine, theirs, choice, said] of /** @type {[typeof packed | null, boolean, string, boolean][]} */ ([[packed, false, 'replace', true], [parts, false, 'replace', true], [clips, false, 'replace', false], [null, false, 'replace', false], [packed, true, 'replace', false], [packed, false, 'new', false]])) {
    const them = await sender();
    const me = await device();
    await importArchive(me.store, await peekArchive(await them.share()), { link: true });
    const [had] = await me.active();
    if (mine) await mine(me.ws, had.id);
    // Something done with it here starts the choice on Add as a new one.
    if (choice === 'new') await me.ws.write(had.id, '/notes/mine.md', 'mine', { author: 'user' });
    if (theirs) await packed(them.ws, them.id);
    answer = gives(await them.share(KEY));
    const s = await at(me.ctx, `http://${site}/a.annai#${KEY}`);
    await s.wait(/You already have/);
    assert.equal(s.chosen(), choice);
    s.tap('Import');
    await s.wait(/Imported\./);
    assert.equal(NONE.test(s.words()), said, `mine ${mine?.name}, theirs ${theirs}, ${choice}: ${s.words()}`);
    leave();
  }
});

test('a trip of theirs with changes, talks or a walk of its own is not put away by default, and the preview says where they would go', async () => {
  const them = await sender();
  await them.ws.write(them.id, '/notes/theirs.md', 'theirs', { author: 'user' });
  const file = await them.share();
  answer = gives(file);
  const url = `http://${site}/a.annai.zip`;
  /** @type {[string, (me: Awaited<ReturnType<typeof device>>, id: string) => Promise<unknown>][]} */
  const done = [
    ['a line typed', (me, id) => logEvent(me.store, id, { type: 'msg.user', actor: 'user', data: { text: 'What time is lunch?' } })],
    ['a line heard', (me, id) => logEvent(me.store, id, { type: 'heard', actor: 'user', data: { text: 'What time is lunch?' } })],
    ['a file of theirs', (me, id) => me.ws.write(id, '/notes/mine.md', 'mine', { author: 'user' })],
    ["Shiori's work", (me, id) => me.ws.write(id, '/notes/hers.md', 'hers', { author: 'shiori' })],
    ["a sender's file deleted", (me, id) => me.ws.delete(id, '/notes/theirs.md', { author: 'user' })],
    ['a walk with GPS on', (me, id) => logEvent(me.store, id, { type: 'location', actor: 'system', data: { lat: 1, lng: 2 } })],
  ];
  for (const [what, change] of done) {
    const me = await device();
    await importArchive(me.store, await peekArchive(file), { link: true });
    await change(me, (await me.active())[0].id);
    const s = await at(me.ctx, url);
    await s.wait(/You already have/);
    assert.equal(s.chosen(), 'new', what);
    assert.match(s.words(), CHANGED, what);
    s.tap('Import');
    await s.wait(/Imported\./);
    assert.equal((await me.active()).length, 2, what);
    leave();
  }
  // Their own trip, by their own link: it never came by a link, so the shared copy lacks what they did in it.
  const own = await at({ ...(await device()).ctx, store: them.store, ws: them.ws }, url);
  await own.wait(/You already have/);
  assert.equal(own.chosen(), 'new');
  assert.match(own.words(), CHANGED);
  leave();
});

test('a trip that came in a file, not by a link, is not put away by default: it may hold what a link leaves out', async () => {
  const file = await (await sender()).share();
  answer = gives(file);
  const me = await device();
  setPendingImport([new File([file], 'big-sur.annai.zip')], { archive: true });
  const picked = /** @type {any} */ (await renderImport(me.ctx, { params: {} }));
  const button = () => picked.all.find((/** @type {El} */ e) => e.tag === 'button' && e.textContent === 'Import');
  await until(button);
  button().on.click[0]({});
  await until(() => /Imported\./.test(picked.textContent));
  leave(); // to the link's address
  const s = await at(me.ctx, `http://${site}/a.annai.zip`);
  await s.wait(/You already have/);
  assert.equal(s.chosen(), 'new');
  assert.match(s.words(), CHANGED);
  leave();
});

test('any copy of theirs that was used keeps Add as a new one: Replace would put away every one of them', async () => {
  const file = await (await sender()).share();
  answer = gives(file);
  for (const used of [0, 1]) {
    const me = await device();
    for (let i = 0; i < 2; i++) await importArchive(me.store, await peekArchive(file), { link: true });
    const copies = await me.active();
    assert.equal(copies.length, 2);
    await logEvent(me.store, copies[used].id, { type: 'msg.user', actor: 'user', data: { text: 'lunch?' } });
    const s = await at(me.ctx, `http://${site}/a.annai.zip`);
    await s.wait(/You already have/);
    assert.equal(s.chosen(), 'new', `copy ${used} was used`);
    leave();
  }
});

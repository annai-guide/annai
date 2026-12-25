import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { startGists } from '../fakes/gists.js';
import { browserFetch } from '../fakes/browser-fetch.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, linkSecret, ME } from '../../src/core/scopes.js';
import { peekArchive } from '../../src/core/archive.js';
import { linkOf, linkAddress, saveToken, hasToken } from '../../src/core/share-link.js';
import { StorageFullError } from '../../src/core/errors.js';
import { MAIL } from '../../src/core/mail.js';

// The Export panel's link (spec §12.2): what the boxes, the buttons and the words do, on the least DOM they touch. test/e2e/share-link.spec.js draws it.

class El extends EventTarget {
  /** @param {string} tag */
  constructor(tag) {
    super();
    this.tag = tag;
    /** @type {any[]} */ this.children = [];
    /** @type {any} */ this.parent = null;
    /** @type {Record<string, string>} */ this.attrs = {};
    /** @type {Set<string>} */ this.classes = new Set();
    this.classList = { toggle: (/** @type {string} */ c, /** @type {boolean} */ on) => { if (on) this.classes.add(c); else this.classes.delete(c); } };
    this.style = { setProperty() {} };
    this.hidden = this.disabled = this.checked = this.inert = false;
    this.value = this.words = '';
  }
  /** @param {string} k @param {string} v */
  setAttribute(k, v) {
    this.attrs[k] = v;
    if (k === 'hidden' || k === 'disabled') this[k] = true;
  }
  /** @param {string} k */
  removeAttribute(k) { delete this.attrs[k]; }
  /** @param {...any} cs */
  append(...cs) {
    for (const c of cs) c.parent = this;
    this.children.push(...cs);
  }
  remove() { this.parent.children = this.parent.children.filter((/** @type {any} */ c) => c !== this); }
  set className(/** @type {string} */ v) { this.classes = new Set(v.split(' ')); }
  set textContent(v) { this.children = []; this.words = String(v); }
  /** @returns {string} */
  get textContent() { return this.words + this.children.map((c) => c.textContent).join(''); }
  focus() { focused = this; }
  showModal() {}
  /** @param {string} answer */
  close(answer) {
    this.returnValue = answer;
    this.dispatchEvent(new Event('close'));
  }
  select() {}
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  /** Every element under it that shows. @returns {El[]} */
  shown() { return this.hidden ? [] : [this, ...this.children.filter((c) => c instanceof El).flatMap((c) => c.shown())]; }
}
/** @type {El | null} */
let focused = null;
const env = /** @type {any} */ (globalThis);
const was = { document: env.document, Node: env.Node, fetch: env.fetch, add: env.addEventListener, remove: env.removeEventListener, window: env.window, history: env.history };
const page = new EventTarget();
const body = new El('body');
Object.assign(env, {
  Node: El, document: { body, createElement: (/** @type {string} */ t) => new El(t), createTextNode: (/** @type {string} */ text) => Object.assign(new El('#text'), { words: text }) },
  window: { CloseWatcher: true }, history: { state: null },
  addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page),
});
after(() => Object.assign(env, { document: was.document, Node: was.Node, fetch: was.fetch, addEventListener: was.add, removeEventListener: was.remove, window: was.window, history: was.history }));
const { exportPanel } = await import('../../src/ui/export-panel.js');
const asBrowser = browserFetch('https://annai.guide');

const MIA = 'github_pat_mia';
/** Waits until fn gives something. @template T @param {() => T} fn @param {string} what @returns {Promise<NonNullable<T>>} */
async function until(fn, what) {
  for (let i = 0; i < 500; i++) {
    const got = await fn();
    if (got) return /** @type {any} */ (got);
    await new Promise((r) => setTimeout(r, 10));
  }
  return assert.fail(`never: ${what}`);
}

/** The Export panel of a trip, with its link chosen. @param {import('node:test').TestContext} ctx @param {{ token?: boolean, awake?: { during: (job: Promise<unknown>) => Promise<unknown> } }} [o] */
async function panel(ctx, { token = true, awake } = {}) {
  const gh = await startGists();
  ctx.after(() => gh.stop());
  env.fetch = (/** @type {string} */ url, /** @type {RequestInit} */ init) => asBrowser(gh.at(url), init);
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const trip = await createTrip(ws, { title: 'Harbour weekend', start: '2027-04-02' });
  await ws.write(trip, '/notes/plan.md', 'Ferry at nine.', { author: 'user' });
  await ws.write(trip, '/files/quay.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), { type: 'image/png', author: 'user' });
  if (token) await saveToken(store, MIA);
  /** @type {string[]} */
  const toasts = [];
  const app = { store, ws, version: 'test', awake, notices: { toast: (/** @type {string} */ w) => toasts.push(w), card: () => () => {} } };
  const open = () => /** @type {El} */ (/** @type {any} */ (exportPanel(app, { kind: 'trip', scopes: [trip], title: 'Harbour weekend' })));
  /** What a traveller sees and does on a panel. @param {El} el */
  const on = (el) => {
    const all = () => el.shown();
    const button = (/** @type {string} */ name) => all().find((x) => x.tag === 'button' && x.textContent === name);
    /** A box or a radio by its label. @param {string} label */
    const box = (label) => /** @type {El} */ (all().find((x) => x.tag === 'label' && x.textContent === label)?.children[0]);
    const choose = (/** @type {string} */ label) => { const r = box(label); r.checked = true; r.dispatchEvent(new Event('change')); };
    /** A box ticked or unticked by a tap. @param {string} label @param {boolean} checked */
    const tick = (label, checked) => { const b = box(label); assert.ok(!b.disabled, label); b.checked = checked; b.dispatchEvent(new Event('change')); };
    const said = () => all().filter((x) => x.attrs.role === 'status').map((x) => x.textContent).join('');
    return { el, all, button, box, choose, tick, said, form: () => all().find((x) => x.tag === 'form') };
  };
  const p = on(open());
  p.choose('Link: the same as Share, without photos');
  await until(() => p.button('Get a link'), 'the panel is drawn');
  /** The Export panel opened again, as after leaving the screen, with its link chosen. */
  const again = () => {
    const q = on(open());
    q.choose('Link: the same as Share, without photos');
    return q;
  };
  return { ...p, gh, store, ws, trip, open, again, toasts };
}

test('a link has no photos, no passphrase and no file to save: its box is off and grey, with why; Share gives them back', async (ctx) => {
  const p = await panel(ctx);
  const WHY = "Photos don't go with a link: choose Share, then Build file, to send them.";
  const text = () => p.all().map((x) => x.words).join('\n');
  assert.deepEqual([p.box('Photos').checked, p.box('Photos').disabled], [false, true]);
  assert.ok(text().includes(WHY));
  assert.ok(p.box('Include where photos were taken and where you went') && p.box('Show who made it'), "a Share's own boxes hold for a link");
  assert.ok(!p.button('Build file') && !text().includes('Passphrase'));
  assert.ok(text().includes('your GitHub account, whose name shows in the link'), 'before a link, the screen says the name goes with it');
  assert.ok(text().includes('can find your GitHub email address unless you keep it private on GitHub'), 'and the email address, which git shows with a gist');
  p.choose('Share: itinerary, bookings, files and notes');
  assert.deepEqual([p.box('Photos').checked, p.box('Photos').disabled], [true, false]);
  assert.ok(!text().includes(WHY) && p.button('Build file') && text().includes('Passphrase (optional)') && !p.button('Get a link'));
  assert.ok(!p.button('Save file'), 'the words name the button that is there');
  p.choose('Backup: everything');
  assert.ok(!p.button('Get a link') && !p.box('Show who made it'));
});

test('Get a link sends the trip without its photo, a ticket\'s screenshot with its booking; tapped twice, or the panel closed and opened meanwhile, it goes once, and the boxes wait', async (ctx) => {
  const p = await panel(ctx);
  await p.ws.write(p.trip, '/files/ticket.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), { type: 'image/png', author: 'user' });
  await p.ws.write(p.trip, '/bookings/ferry.json', { id: 'ferry', kind: 'transport', status: 'confirmed', source: '/files/ticket.png', title: 'Harbour ferry' }, { author: 'shiori' });
  const get = await until(() => p.button('Get a link'), 'the button');
  get.click();
  get.dispatchEvent(new Event('click'));
  await until(() => p.el.children.filter((c) => c.inert).length === 2, 'the boxes wait: the link holds what they said');
  assert.ok(p.open() === p.el, 'the panel whose trip is on its way is the one that opens again');
  await until(() => p.button('Copy link'), 'the link');
  assert.match(p.said(), /^The link is ready\.?$/);
  assert.equal(p.el.children.filter((c) => c.inert).length, 0);
  assert.ok(p.open() !== p.el);
  await until(() => focused?.textContent === 'Copy link', 'the next tap at hand');
  assert.deepEqual(p.gh.seen.map((r) => r.method), ['POST', 'PATCH']);
  const link = /** @type {any} */ (await linkOf(p.store, p.trip));
  const { manifest } = await peekArchive(new Blob([/** @type {any} */ (p.gh.gists.get(link.id)).versions[1].text]), link.key);
  assert.deepEqual(manifest.files.map((f) => f.path).sort(), ['/bookings/ferry.json', '/files/ticket.png', '/notes/plan.md', '/trip.json']);
  assert.deepEqual(manifest.include, { history: false, memory: false, photos: false });
  assert.ok(p.button('Update the link') && p.button('Take it back'));
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (/** @type {string} */ s) => { copied = s; } }, configurable: true });
  ctx.after(() => { delete (/** @type {any} */ (navigator)).clipboard; });
  let copied = '';
  p.button('Copy link')?.click();
  await until(() => copied, 'the copy');
  assert.equal(copied, linkAddress(link));
  // It is nowhere on the screen in words: a copy of the screen (Remote trace) can't hold the key.
  assert.ok(!p.el.textContent.includes(link.key));
});

test("a mail with a photo in it doesn't go with a link, which the Ready line names", async (ctx) => {
  const p = await panel(ctx);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const mail = ['From: a@example.com', 'Subject: Room', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=x', '',
    '--x', 'Content-Type: text/plain', '', 'Our room.', '--x', 'Content-Type: image/png; name=room.png', 'Content-Transfer-Encoding: base64', '', png, '--x--', ''].join('\r\n');
  await p.ws.write(p.trip, '/files/stay.eml', new TextEncoder().encode(mail), { author: 'user', type: MAIL });
  p.button('Get a link')?.click();
  await until(() => p.button('Copy link'), 'the link');
  assert.equal(p.said(), 'The link is ready. Left out, because they hold photos: /files/stay.eml.');
  const link = /** @type {any} */ (await linkOf(p.store, p.trip));
  const { manifest } = await peekArchive(new Blob([/** @type {any} */ (p.gh.gists.get(link.id)).versions.at(-1).text]), link.key);
  assert.ok(!manifest.files.some((f) => f.path === '/files/stay.eml'));
});

test('with no token the form comes first, and nothing is built or sent; a saved one goes on to the link by itself; it can be forgotten', async (ctx) => {
  const p = await panel(ctx, { token: false });
  p.button('Get a link')?.click();
  const form = await until(p.form, 'the form');
  assert.ok(!p.button('Forget the token'));
  assert.equal(p.gh.seen.length, 0);
  const typed = /** @type {El} */ (form.shown().find((x) => x.tag === 'input'));
  typed.value = 'not a token';
  form.dispatchEvent(new Event('submit'));
  await until(() => p.said(), 'the words');
  assert.equal(p.said(), "That isn't a GitHub token. Copy it again, all of it.");
  assert.ok(p.form(), 'the form stays');
  typed.value = ` ${MIA} `;
  form.dispatchEvent(new Event('submit'));
  await until(() => p.button('Copy link'), 'the link');
  assert.equal(typed.value, '', 'the token is on the screen no more');
  assert.ok(!p.form());
  p.button('GitHub token')?.click();
  await until(() => p.button('Forget the token'), 'the form, by its button');
  p.button('Forget the token')?.click();
  await until(async () => !(await hasToken(p.store)), 'the token is forgotten');
  await until(() => !p.button('GitHub token'), 'and its button gone');
  assert.ok(p.button('Copy link'), 'the link stays');
});

test('a refused token opens the form and goes on once there is a new one; a trip left half way says nothing after, and the next try works', async (ctx) => {
  const p = await panel(ctx);
  p.gh.refuse('POST', 401);
  p.button('Get a link')?.click();
  const form = await until(p.form, 'the form');
  assert.match(p.said(), /^GitHub didn't accept the token/);
  /** @type {El} */ (form.shown().find((x) => x.tag === 'input')).value = MIA;
  const came = p.gh.hang('PATCH');
  form.dispatchEvent(new Event('submit'));
  await came;
  assert.match(p.said(), /^Sending .* to GitHub… Stay on this screen until it's done\.$/);
  page.dispatchEvent(new Event('hashchange'));
  await until(() => p.button('Get a link')?.disabled === false, 'the button is back');
  assert.ok(!p.button('Copy link'));
  assert.equal(p.said(), '');
  p.gh.drop('PATCH');
  p.button('Get a link')?.click();
  await until(() => /couldn't reach GitHub/.test(p.said()), 'the words');
  p.button('Get a link')?.click();
  await until(() => p.button('Copy link'), 'the link');
  assert.equal(p.gh.gists.size, 1);
});

test('too large says what to untick, and what else to do', async (ctx) => {
  const p = await panel(ctx);
  const ws = new Workspace(p.store);
  const big = new Uint8Array(8_000_000);
  for (let i = 0; i < big.length; i += 65536) crypto.getRandomValues(big.subarray(i, i + 65536));
  await ws.write(p.trip, '/files/tickets.pdf', big, { type: 'application/pdf', author: 'user' });
  p.button('Get a link')?.click();
  await until(() => /holds up to/.test(p.said()), 'the words');
  assert.equal(p.said(), 'This is 7.6 MB, and a link holds up to 7.1 MB. Choose Share, then Build file, to send it.');
  p.box('History (every version and the log)').checked = true;
  p.button('Get a link')?.click();
  await until(() => /Untick/.test(p.said()), 'the words');
  assert.equal(p.said().split('. ')[1], 'Untick History, or choose Share, then Build file.');
  assert.equal(p.gh.seen.length, 0);
});

test('a link is built as a Share and keeps its four boxes: a panel opened later shows them as sent, so Update the link puts nothing back', async (ctx) => {
  const p = await panel(ctx);
  await p.ws.write(ME, '/profile.md', '# Profile\n\n- What to call me: Mia\n', { author: 'user' });
  await p.ws.write(p.trip, '/notes/plan.md', 'Quay at 48.64720, -2.00840 by nine.', { author: 'user' });
  const PLACES = 'Include where photos were taken and where you went';
  const HISTORY = 'History (every version and the log)';
  const boxes = (/** @type {typeof p | ReturnType<typeof p.again>} */ q) => [HISTORY, 'Memory', PLACES, 'Show who made it'].map((l) => q.box(l).checked);
  p.tick(PLACES, false);
  p.tick('Memory', true);
  p.tick('Show who made it', true);
  p.button('Get a link')?.click();
  await until(() => p.button('Copy link'), 'the link');
  const link = /** @type {any} */ (await linkOf(p.store, p.trip));
  /** What the link holds now. */
  const held = async () => {
    const { manifest, zip } = await peekArchive(new Blob([/** @type {any} */ (p.gh.gists.get(link.id)).versions.at(-1).text]), link.key);
    return { madeBy: manifest.scopes[0].record.madeBy, position: new TextDecoder().decode(await zip.read(`trips/${p.trip}/notes/plan.md`)).includes('48.64720') };
  };
  assert.deepEqual(await held(), { madeBy: 'Mia', position: false });
  const q = p.again();
  await until(() => q.button('Update the link') && q.box('Show who made it').checked, 'the boxes as sent');
  assert.deepEqual(boxes(q), [false, true, false, true]);
  assert.ok(q.box(HISTORY).disabled, 'greyed, as places are off');
  q.button('Update the link')?.click();
  await until(() => /^Updated/.test(q.said()), 'the update');
  assert.equal(p.gh.gists.get(link.id)?.versions.length, 3);
  assert.deepEqual(await held(), { madeBy: 'Mia', position: false });
  // Changed and sent: the next panel has the new ones.
  q.tick(PLACES, true);
  q.tick(HISTORY, true);
  assert.ok(q.all().some((x) => x.words.startsWith('History holds the whole conversation')), 'what History holds is said of a link, as of a Share');
  q.tick('Show who made it', false);
  q.button('Update the link')?.click();
  await until(() => p.gh.gists.get(link.id)?.versions.length === 4 && /^Updated/.test(q.said()), 'the second update');
  assert.deepEqual(await held(), { madeBy: undefined, position: true });
  const r = p.again();
  await until(() => r.button('Update the link') && r.box(HISTORY).checked, 'the boxes as sent');
  assert.deepEqual(boxes(r), [true, true, true, false]);
});

test('History ticked alone and then unticked leaves Memory as it was: unticked, on a panel opened later too', async (ctx) => {
  const p = await panel(ctx);
  const HISTORY = 'History (every version and the log)';
  p.tick(HISTORY, true);
  p.button('Get a link')?.click();
  await until(() => p.button('Copy link'), 'the link');
  const q = p.again();
  await until(() => q.button('Update the link') && q.box(HISTORY).checked, 'the boxes as sent');
  q.tick(HISTORY, false);
  assert.equal(q.box('Memory').checked, false);
  // Ticked before History, it is kept: History ticking the box chooses nothing, and takes nothing away.
  const r = await panel(ctx);
  r.tick('Memory', true);
  r.tick(HISTORY, true);
  r.button('Get a link')?.click();
  await until(() => r.button('Copy link'), 'the link');
  const s = r.again();
  await until(() => s.button('Update the link') && s.box(HISTORY).checked, 'the boxes as asked');
  s.tick(HISTORY, false);
  assert.equal(s.box('Memory').checked, true);
});

test('places unticked under Share, then Link chosen again: the boxes are as asked, History too, and Update sends them', async (ctx) => {
  const p = await panel(ctx);
  const PLACES = 'Include where photos were taken and where you went';
  const HISTORY = 'History (every version and the log)';
  p.tick(HISTORY, true);
  p.button('Get a link')?.click();
  await until(() => p.button('Copy link'), 'the link');
  const link = /** @type {any} */ (await linkOf(p.store, p.trip));
  const q = p.again();
  await until(() => q.button('Update the link') && q.box(HISTORY).checked, 'the boxes as asked');
  q.choose('Share: itinerary, bookings, files and notes');
  q.tick(PLACES, false);
  q.choose('Link: the same as Share, without photos');
  await until(() => q.button('Update the link') && q.box(PLACES).checked && q.box(HISTORY).checked, 'as asked again');
  q.button('Update the link')?.click();
  await until(() => /^Updated/.test(q.said()), 'the update');
  const { manifest } = await peekArchive(new Blob([/** @type {any} */ (p.gh.gists.get(link.id)).versions.at(-1).text]), link.key);
  assert.equal(manifest.include.history, true);
});

test('a gist deleted by hand and a send that breaks off: the panel opened again still says the new link is to be sent', async (ctx) => {
  for (const at of ['POST', 'PATCH']) {
    const p = await panel(ctx);
    p.button('Get a link')?.click();
    await until(() => p.button('Copy link'), 'the link');
    p.gh.gists.clear();
    // The change to the old gist is a 404 first: the break comes at the new one.
    if (at === 'PATCH') p.gh.refuse('PATCH', 404);
    p.gh.drop(at);
    p.button('Update the link')?.click();
    await until(() => /couldn't reach GitHub/.test(p.said()) && !p.button('Update the link')?.disabled && !p.button('Get a link')?.disabled, 'the words');
    if (at === 'PATCH') await until(() => p.button('Get a link') && !p.button('Copy link') && !p.button('Take it back'), 'the dead link is not offered');
    const q = p.again();
    const get = await until(() => q.button('Get a link') ?? q.button('Update the link'), 'a button');
    get.click();
    await until(() => q.button('Copy link') && /new link|ready|Updated/.test(q.said()), 'the link');
    assert.equal(q.said(), "The old link's file was gone from GitHub, so this is a new link: send it again.", at);
  }
});

test("a first send that broke off keeps what was asked: the panel opened again doesn't put back the places left out", async (ctx) => {
  const p = await panel(ctx);
  const PLACES = 'Include where photos were taken and where you went';
  p.tick(PLACES, false);
  p.gh.drop('PATCH');
  p.button('Get a link')?.click();
  await until(() => /couldn't reach GitHub/.test(p.said()), 'the words');
  const q = p.again();
  await until(() => q.button('Get a link') && q.box(PLACES).checked === false, 'left out still');
});

test('the screen is held on while the trip goes up, and let go when it has', async (ctx) => {
  let held = 0;
  const p = await panel(ctx, { awake: { during: async (job) => { held++; try { return await job; } finally { held--; } } } });
  const came = p.gh.hang('PATCH');
  p.button('Get a link')?.click();
  await came;
  assert.equal(held, 1);
  page.dispatchEvent(new Event('hashchange'));
  await until(() => held === 0 && p.button('Get a link')?.disabled === false, 'let go');
});

test("a phone too full to note it says so for a new link alone, which would be lost; an update's link was noted long ago", async (ctx) => {
  const p = await panel(ctx);
  const store = /** @type {any} */ (p.store);
  const tx = store.tx;
  let full = false;
  // The store refuses what would note the trip's link once it is filled, as a full phone does.
  store.tx = (/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => tx.call(store, stores, mode, (/** @type {any} */ t) => fn({ ...t, putSecret: (/** @type {string} */ id, /** @type {any} */ v) => {
    if (full && id === linkSecret(p.trip) && v.at) throw new StorageFullError();
    return t.putSecret(id, v);
  } }));
  const NOT_NOTED = /couldn't note it on this device, so send or copy it now/;
  full = true;
  p.button('Get a link')?.click();
  await until(() => /ready/.test(p.said()), 'the link');
  assert.match(p.said(), NOT_NOTED);
  full = false;
  p.button('Update the link')?.click();
  await until(() => /ready|Updated/.test(p.said()) && !NOT_NOTED.test(p.said()) && !p.button('Update the link')?.disabled, 'noted');
  full = true;
  p.button('Update the link')?.click();
  await until(() => /^Updated/.test(p.said()) && !p.button('Update the link')?.disabled, 'the update');
  assert.doesNotMatch(p.said(), NOT_NOTED);
});

test("the warning before another's code plugin installs names GitHub among the keys annai keeps, once there is the links' token", async (ctx) => {
  const p = await panel(ctx, { token: false });
  const { keyNames } = await import('../../src/ui/screens/plugin-install.js');
  const plugins = { ws: p.ws, describe: async () => [] };
  assert.deepEqual(await keyNames(plugins), []);
  await saveToken(p.store, MIA);
  p.button('Get a link')?.click();
  await until(() => p.button('Copy link'), 'the link');
  assert.deepEqual(await keyNames(plugins), ['GitHub'], "the trip's link is no key of its own");
});

test('a panel opened later knows the link: Send link shares it with its key, Update says it is updated, and Take it back takes it off the panel', async (ctx) => {
  /** @type {any[]} */
  const shared = [];
  Object.defineProperty(navigator, 'share', { value: async (/** @type {any} */ data) => { shared.push(data); }, configurable: true });
  ctx.after(() => { delete (/** @type {any} */ (navigator)).share; });
  const p = await panel(ctx);
  p.button('Get a link')?.click();
  await until(() => p.button('Copy link'), 'the link');
  const link = /** @type {any} */ (await linkOf(p.store, p.trip));
  const q = p.again();
  await until(() => q.button('Update the link') && q.button('Send link') && q.button('Copy link') && q.button('Take it back'), 'the link is known');
  q.button('Send link')?.click();
  await until(() => shared.length, 'the share sheet');
  assert.deepEqual(shared, [{ title: 'Harbour weekend', url: linkAddress(link) }]);
  q.button('Update the link')?.click();
  await until(() => q.said() === 'Updated. Within about 5 minutes, the link opens this version.', 'the words');
  await until(() => q.button('Take it back')?.disabled === false, 'idle');
  q.button('Take it back')?.click();
  const asked = await until(() => body.shown().find((x) => x.tag === 'button' && x.textContent === 'Take it back'), 'the question');
  assert.equal(p.gh.gists.size, 1, 'nothing goes before the answer');
  asked.click();
  await until(() => q.said() === 'The link is taken back.' && q.button('Get a link'), 'taken back');
  assert.ok(!q.button('Copy link') && !q.button('Send link') && !q.button('Take it back'));
  assert.equal(p.gh.gists.size, 0);
  assert.equal(await linkOf(p.store, p.trip), null);
});

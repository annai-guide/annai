import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { standInPage, PageElement } from './page-kit.js';
import { noteBlobReads, noteQueries } from './store-spy.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, ME } from '../../src/core/scopes.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { record, INLINE_MAX } from '../../src/core/agent/log.js';

// Every line of a conversation can be read back: the newest 400 lines, and 400 more at each tap on Earlier lines; and a conversation drawn again stays where it
// was read. The page here is laid out by hand (a line is 50 px tall); a real one is the browser tests' (conversation-height.spec.js).

standInPage('#/talk');
const { renderTalk } = await import('../../src/ui/screens/talk.js');

const page = /** @type {any} */ (globalThis);
/** The screen on show. @type {any} */
let shown = null;
/** @type {(() => void)[]} what waits for the next frame */
let frames = [];
/** Where a line stands before the page scrolls: under the head, 50 px each; a photo that has loaded makes its line taller. @param {any} li */
const TOP = 100;
/** The height the cost line above the list takes once it has its words; 0 in the tests that aren't about it. */
let costTall = 0;
const tall = (/** @type {any} */ li) => li.tall ?? 50;
const lines = () => shown?.querySelector('.convo')?.children.filter((/** @type {any} */ li) => !li.hidden) ?? [];
const cost = () => shown?.children.find((/** @type {any} */ x) => x.className === 'sub');
const head = () => TOP + (cost()?.textContent ? costTall : 0);
const height = () => head() + lines().reduce((/** @type {number} */ sum, /** @type {any} */ li) => sum + tall(li), 0);
const toY = (/** @type {number} */ y) => { page.scrollY = Math.max(0, Math.min(y, height() - page.innerHeight)); };
Object.defineProperty(page.document.documentElement, 'scrollHeight', { get: height });
Object.defineProperty(PageElement.prototype, 'isConnected', { configurable: true, get() { return shown?.contains(this) ?? false; } });
PageElement.prototype.getBoundingClientRect = function box() {
  const all = lines();
  const i = all.indexOf(this);
  if (i < 0) return { top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 };
  const top = head() - page.scrollY + all.slice(0, i).reduce((/** @type {number} */ sum, /** @type {any} */ li) => sum + tall(li), 0);
  return { top, bottom: top + tall(this), left: 0, right: 0, height: tall(this), width: 0 };
};
/** The size observers, with what each watches: a change calls back only those that watch what changed, as a browser does. @type {{ fn: () => void, seen: any[] }[]} */
let watching = [];
const resized = (/** @type {any} */ el) => { for (const w of watching) if (w.seen.includes(el)) w.fn(); };
const list = () => shown.querySelector('.convo');
Object.assign(page, {
  scrollTo: (/** @type {number} */ _x, /** @type {number} */ y) => toY(y),
  scrollBy: (/** @type {number} */ _x, /** @type {number} */ by) => toY(page.scrollY + by),
  requestAnimationFrame: (/** @type {() => void} */ fn) => frames.push(fn),
  ResizeObserver: class {
    constructor(/** @type {() => void} */ fn) { watching.push(this.rec = { fn, seen: [] }); }
    observe(/** @type {any} */ el) { this.rec.seen.push(el); }
    disconnect() { this.rec.seen = []; }
  },
});
page.document.querySelector = (/** @type {string} */ s) => shown?.querySelector(s) ?? null;
const frame = () => { for (const fn of frames.splice(0)) fn(); };

beforeEach(() => {
  shown = null;
  page.scrollY = 0;
  costTall = 0;
  [frames, watching] = [[], []];
});

/**
 * A conversation whose log holds these entries, and the screen as the shell puts it on the page: moved to, or drawn again.
 * @param {{ type: string, data: any }[]} entries @param {{ me?: boolean }} [o]
 */
async function conversation(entries, { me = false } = {}) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const trip = me ? ME : await createTrip(ws, { title: 'Testville' });
  const put = (/** @type {{ type: string, data: any }[]} */ list) => store.tx(['events'], 'readwrite', async (t) => {
    let seq = await t.lastSeq(trip);
    const out = [];
    for (const e of list) {
      const rec = { scope: trip, seq: ++seq, ts: seq, at: seq, actor: 'shiori', ...e };
      await t.putEvent(/** @type {any} */ (rec));
      out.push(rec);
    }
    return out;
  });
  await put(entries);
  /** @type {Set<(e: any) => void>} */
  const listening = new Set();
  const agent = { trip: me ? null : trip, target: trip, scope: trip, opening: Promise.resolve(), on: (/** @type {string} */ kind, /** @type {any} */ fn) => { if (kind === 'event') listening.add(fn); return () => listening.delete(fn); }, answer() {}, send() {} };
  const ctx = { ws, store, agent, live: null, registry: null, notices: { toast() {}, card() {} }, plugins: null, llm: null, dock: {}, render: () => draw(false) };
  const draw = async (/** @type {boolean} */ moved) => {
    const screen = await renderTalk({ ...ctx, moved }, { parts: me ? ['talk', 'me'] : ['talk'] });
    new PageElement('main').append(screen);
    shown = screen;
    toY(page.scrollY); // the browser keeps the page's place, within its new end
    frame();
  };
  return {
    store, ws, trip, put, listening, ctx, draw,
    /** Her and their lines, as drawn, in order: the text of each. */
    said: () => lines().map((/** @type {any} */ li) => li.querySelector('p')?.textContent).filter(Boolean),
    earlier: () => shown.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Earlier lines') ?? null,
    /** An entry written now, and told, as the loop does. @param {string} type @param {any} data */
    async tell(type, data) {
      const [e] = await put([{ type, data }]);
      for (const fn of [...listening]) fn(e);
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      return e;
    },
  };
}

/** Exchanges, each two lines and what draws nothing between them, as a talk of two halves with a look-up writes it. @param {number} n */
const exchanges = (n) => Array.from({ length: n }, (_, i) => [
  { type: 'msg.user', data: { text: `you ${i}` } },
  { type: 'wake', data: { id: `w${i}`, half: 'koe', reasons: [{ kind: 'user', text: 'x' }] } },
  { type: 'wake', data: { id: `k${i}`, half: 'kokoro', reasons: [{ kind: 'user', text: 'x' }] } },
  { type: 'tool.result', data: { id: `t${i}` } },
  { type: 'error', data: { quiet: true, message: 'x' } },
  { type: 'out.speak', data: { text: `she ${i}` } },
  { type: 'turn.end', data: { wake: `k${i}` } },
]).flat();
/** The words of exchanges a to b. @param {number} a @param {number} b */
const words = (a, b) => Array.from({ length: b - a }, (_, i) => [`you ${a + i}`, `she ${a + i}`]).flat();

test('the newest 400 lines are drawn, whatever draws nothing between them; Earlier lines draws the 400 before them in front, down to the first', async () => {
  const c = await conversation(exchanges(450));
  await c.draw(true);
  assert.deepEqual(c.said(), words(250, 450));
  await c.earlier().tap();
  assert.deepEqual(c.said(), words(50, 450));
  await c.earlier().tap();
  assert.deepEqual(c.said(), words(0, 450));
  assert.equal(Boolean(c.earlier()), false, 'nothing is older');
});

test('Earlier lines shows only while something is older: not over 400 lines, however much draws nothing', async () => {
  for (const [n, there] of /** @type {[number, boolean][]} */ ([[200, false], [201, true]])) {
    const c = await conversation(exchanges(n));
    await c.draw(true);
    assert.equal(Boolean(c.earlier()), there, `${n * 2} lines`);
  }
});

test("`me`'s old lines, which are only read, go back the same way", async () => {
  const c = await conversation(exchanges(250), { me: true });
  await c.draw(true);
  assert.deepEqual(c.said(), words(50, 250));
  await c.earlier().tap();
  assert.deepEqual(c.said(), words(0, 250));
});

test('while it reads, the button takes no second tap; one whose draw came to nothing takes one again', async () => {
  const c = await conversation(exchanges(201));
  let letGo = () => {};
  /** @type {any} */ (c.ctx).render = () => new Promise((done) => { letGo = () => done(undefined); });
  await c.draw(true);
  const button = c.earlier();
  const tap = button.tap();
  assert.equal(button.disabled, true);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(button.disabled, true, 'until the draw is over');
  letGo();
  await tap;
  assert.equal(button.disabled, false);
});

test('a redraw nobody asked for keeps what was opened, new lines and all; coming to the conversation again starts over from its newest lines', async () => {
  const c = await conversation(exchanges(450));
  await c.draw(true);
  await c.earlier().tap();
  await c.put(exchanges(3).map((e) => (e.data.text ? { ...e, data: { text: `${e.data.text} new` } } : e)));
  await c.draw(false);
  assert.deepEqual(c.said().slice(0, 2), ['you 50', 'she 50'], 'from the same line, though more came since');
  assert.equal(c.said().length, 806);
  await c.draw(true);
  assert.equal(c.said().length, 400);
});

test('the Undo of a hand-over older than the newest 400 lines comes with it, under her line that tells of it', async () => {
  const c = await conversation([{ type: 'msg.user', data: { text: 'Our bookings', handover: 'h-1', handed: [{ path: '/trip/files/a.txt', name: 'a.txt' }] } }]);
  await c.ws.write(c.trip, '/notes/a.md', 'Seat 14D', { author: 'shiori', handover: 'h-1' });
  await c.put([{ type: 'out.speak', data: { text: 'Filed.' } }]);
  await c.put(exchanges(200));
  await c.draw(true);
  assert.equal(shown.querySelectorAll('.undo-line').length, 0); // a count: a failed comparison of nodes would print the whole page
  await c.earlier().tap();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const [, filed, undo] = shown.querySelector('.convo').children;
  assert.equal(filed.querySelector('p').textContent, 'Filed.');
  assert.deepEqual([undo.className, undo.hidden], ['system-line undo-line', false]);
});

test('what they were reading stays where it is under their eyes as older lines come above it, and as a photo among them takes its height', async () => {
  const c = await conversation(exchanges(450));
  await c.draw(true);
  assert.equal(page.scrollY, height() - page.innerHeight, 'come to, it opens at its end');
  toY(0);
  const top = () => lines().find((/** @type {any} */ li) => li.querySelector('p').textContent === 'you 250').getBoundingClientRect().top;
  const was = top();
  await c.earlier().tap();
  assert.equal(top(), was);
  // A photo in an older line loads: the list grows above what they read.
  lines()[3].tall = 350;
  resized(list());
  assert.equal(top(), was);
  // A tap on an iPhone's status bar goes to the top with no event of the page's: nothing takes them back down.
  toY(0);
  lines()[5].tall = 350;
  resized(list());
  assert.equal(page.scrollY, 0);
});

test('the line they read stays where it is as the cost line above the list takes its height, however late the spend is read', async () => {
  const c = await conversation(exchanges(450));
  await c.draw(true);
  toY(0);
  // The spend read is held, its transaction run: the line above the list has no words yet.
  let letGo = () => {};
  const held = new Promise((r) => { letGo = () => r(undefined); });
  const tx = c.store.tx.bind(c.store);
  /** @type {any} */ (c.store).tx = (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => {
    let spend = false;
    const run = tx(names, mode, (/** @type {any} */ t) => fn(new Proxy(t, { get: (o, k) => (k === 'listEvents' ? (/** @type {string} */ s, /** @type {any} */ q) => { spend ||= Boolean(q.types?.includes('model.turn')); return o.listEvents(s, q); } : typeof o[k] === 'function' ? o[k].bind(o) : o[k]) })));
    return run.then(async (/** @type {any} */ x) => { if (spend) await held; return x; });
  };
  costTall = 22;
  await c.earlier().tap();
  const top = () => lines().find((/** @type {any} */ li) => li.querySelector('p').textContent === 'you 250').getBoundingClientRect().top;
  const was = top();
  letGo();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.ok(cost().textContent, 'the spend is read by now');
  resized(cost());
  assert.equal(top(), was);
});

test("a tap on an iPhone's status bar leaves the end, though the page hears of no event: nothing throws them back down", async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  /** A line takes this height, and the browser keeps the page's place within its new end. @param {number} px */
  const grow = (px) => {
    lines().at(-1).tall = px;
    toY(page.scrollY);
    resized(list());
  };
  const atEnd = () => height() - page.innerHeight;
  grow(350); // a photo at the end loads
  assert.equal(page.scrollY, atEnd());
  grow(10); // the page gets shorter: they are moved up with it, at its new end still
  grow(350);
  assert.equal(page.scrollY, atEnd());
  toY(0); // the status bar: no wheel, touchmove or key
  grow(700);
  assert.equal(page.scrollY, 0, 'a photo');
  const d = await conversation(exchanges(30));
  await d.draw(true);
  toY(0);
  await d.tell('out.speak', { text: 'she goes on' });
  assert.equal(page.scrollY, 0, 'a word of hers');
});

test('a redraw nobody asked for stays where the conversation is read, and at its end stays at its end', async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  toY(1000);
  await c.draw(false);
  assert.equal(page.scrollY, 1000);
  toY(height());
  await c.put([{ type: 'out.speak', data: { text: 'one more' } }]);
  await c.draw(false);
  assert.equal(page.scrollY, height() - page.innerHeight);
});

test("a draw reads no look-up's stored result, nor a note it doesn't show", async () => {
  const c = await conversation(exchanges(2));
  await updateAppSettings(c.ws, { shiori: { showHalves: false } });
  await c.draw(true);
  const reads = noteBlobReads(c.store);
  await c.draw(false);
  const without = reads.whole;
  const long = 'x'.repeat(INLINE_MAX + 1); // a blob of its own
  await record(c.store, c.trip, { type: 'tool.result', actor: 'system', data: { id: 'long' }, texts: [['content', long]] });
  await record(c.store, c.trip, { type: 'note', actor: 'shiori', data: { from: 'koe' }, texts: [['text', `${long}!`]] });
  reads.whole = 0;
  await c.draw(false);
  assert.equal(reads.whole, without);
});

test("the conversation's whole spend is read once a turn, not at each record of it", async () => {
  const c = await conversation(exchanges(2));
  const queries = noteQueries(c.store);
  const reads = () => queries.filter((q) => q.types?.includes('model.turn')).length;
  await c.draw(true);
  const once = reads();
  for (const [type, data] of /** @type {[string, any][]} */ ([['msg.user', { text: 'Lunch?' }], ['wake', { id: 'w', reasons: [{ kind: 'user' }] }], ['tool.result', { id: 't' }], ['out.speak', { text: 'Soba.' }]])) await c.tell(type, data);
  assert.equal(reads(), once);
  await c.tell('turn.end', { wake: 'w' });
  assert.equal(reads(), once + 1);
});

test('Start fresh goes to its divider, and scrolls no screen they went to while it ran', async (t) => {
  page.window = page; // a question of annai's looks for CloseWatcher there
  t.after(() => { delete page.window; });
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  for (const left of [false, true]) {
    const c = await conversation(exchanges(30));
    let done = () => {};
    /** @type {any} */ (c.ctx.agent).startFresh = () => new Promise((r) => { done = () => r('done'); });
    /** @type {any} */ (c.ctx).render = async () => {};
    await c.draw(true);
    const tap = shown.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Start fresh').tap();
    await settle();
    await page.document.body.querySelector('dialog').querySelectorAll('button')[1].tap(); // yes
    await settle();
    if (left) shown = new PageElement('main');
    let scrolls = 0;
    const to = page.scrollTo;
    page.scrollTo = () => { scrolls++; };
    done();
    await tap;
    page.scrollTo = to;
    assert.equal(scrolls, left ? 0 : 1, left ? 'they left' : 'they stayed');
  }
});

test('a conversation whose screen never reaches the page stops listening', async () => {
  const c = await conversation(exchanges(2));
  await renderTalk({ ...c.ctx, moved: true }, { parts: ['talk'] });
  frame();
  assert.equal(c.listening.size, 0);
});

test("a conversation that couldn't be read leaves nothing listening", async () => {
  const c = await conversation(exchanges(2));
  const tx = c.store.tx.bind(c.store);
  /** @type {any} */ (c.store).tx = (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => tx(names, mode, (/** @type {any} */ t) => fn(new Proxy(t, { get: (o, k) => (k === 'listEvents' ? (/** @type {string} */ s, /** @type {any} */ q) => (q.types?.includes('turn.end') ? Promise.reject(new Error('the log could not be read')) : o.listEvents(s, q)) : typeof o[k] === 'function' ? o[k].bind(o) : o[k]) })));
  await assert.rejects(c.draw(true), /could not be read/);
  assert.equal(c.listening.size, 0);
});

test('a line that comes while a conversation is still being built scrolls no other screen', async () => {
  const d = await conversation(exchanges(30));
  await d.draw(true);
  toY(200);
  const built = await renderTalk({ ...d.ctx, moved: true }, { parts: ['talk'] }); // ready, and not on the page yet
  assert.ok(built);
  frames = [];
  const [e] = await d.put([{ type: 'msg.user', data: { text: 'said meanwhile' } }]);
  [...d.listening].at(-1)?.(e); // told to the screen still being built alone
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(page.scrollY, 200);
});

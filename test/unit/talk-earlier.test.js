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
const { keepAtEnd } = await import('../../src/ui/at-end.js');

const page = /** @type {any} */ (globalThis);
/** The screen on show. @type {any} */
let shown = null;
/** @type {(() => void)[]} what waits for the next frame */
let frames = [];
/** Where a line stands before the page scrolls: under the head, 50 px each; a photo that has loaded makes its line taller. @param {any} li */
let TOP = 100;
/** The height the cost line above the list takes once it has its words; 0 in the tests that aren't about it. */
let costTall = 0;
/** The room the page keeps below the list for a dock taller than its least. */
let dockTall = 0;
const tall = (/** @type {any} */ li) => li.tall ?? 50;
const lines = () => shown?.querySelector('.convo')?.children.filter((/** @type {any} */ li) => !li.hidden) ?? [];
const cost = () => shown?.children.find((/** @type {any} */ x) => x.className === 'sub');
const head = () => TOP + (cost()?.textContent ? costTall : 0);
const height = () => head() + lines().reduce((/** @type {number} */ sum, /** @type {any} */ li) => sum + tall(li), 0) + dockTall;
/** A scroll is sent as a browser sends it: once, at the next frame, however the page came to move. */
let moved = false;
const toY = (/** @type {number} */ y) => {
  const to = Math.max(0, Math.min(y, height() - page.innerHeight));
  moved ||= to !== page.scrollY;
  page.scrollY = to;
};
/** The window's listeners, by type. @type {Map<string, Set<(e: any) => void>>} */
const heard = new Map();
const say = (/** @type {string} */ type) => { for (const fn of heard.get(type) ?? []) fn({ type }); };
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
/** The frame in which an element's new size is seen: a scroll still to be sent comes first, then the size observers. */
const resized = (/** @type {any} */ el) => {
  frame();
  for (const w of watching) if (w.seen.includes(el)) w.fn();
};
const list = () => shown.querySelector('.convo');
Object.assign(page, {
  scrollTo: (/** @type {number} */ _x, /** @type {number} */ y) => toY(y),
  scrollBy: (/** @type {number} */ _x, /** @type {number} */ by) => toY(page.scrollY + by),
  requestAnimationFrame: (/** @type {() => void} */ fn) => frames.push(fn),
  addEventListener: (/** @type {string} */ type, /** @type {(e: any) => void} */ fn) => heard.set(type, (heard.get(type) ?? new Set()).add(fn)),
  removeEventListener: (/** @type {string} */ type, /** @type {(e: any) => void} */ fn) => heard.get(type)?.delete(fn),
  ResizeObserver: class {
    constructor(/** @type {() => void} */ fn) { watching.push(this.rec = { fn, seen: [] }); }
    observe(/** @type {any} */ el) { this.rec.seen.push(el); }
    disconnect() { this.rec.seen = []; }
  },
});
page.document.querySelector = (/** @type {string} */ s) => shown?.querySelector(s) ?? null;
/** The next frame: the scroll of a page that moved is sent, then what asked for the frame runs. */
const frame = () => {
  if (moved) {
    moved = false;
    say('scroll');
  }
  for (const fn of frames.splice(0)) fn();
};

beforeEach(() => {
  shown = null;
  page.scrollY = 0;
  page.innerHeight = 800;
  [costTall, dockTall] = [0, 0];
  [frames, watching, moved] = [[], [], false];
  heard.clear();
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
  page.end = keepAtEnd(page);
  const ctx = { pageEnd: page.end, ws, store, agent, live: null, registry: null, notices: { toast() {}, card() {} }, plugins: null, llm: null, dock: {}, render: () => draw(false) };
  const draw = async (/** @type {boolean} */ moved) => {
    const screen = await renderTalk({ ...ctx, moved }, { parts: me ? ['talk', 'me'] : ['talk'] });
    new PageElement('main').append(screen);
    shown = screen;
    toY(page.scrollY); // the browser keeps the page's place, within its new end
    frame();
    frame(); // what that frame scrolled is sent
  };
  return {
    store, ws, trip, put, listening, ctx, draw,
    /** Her and their lines, as drawn, in order: the text of each. */
    said: () => lines().map((/** @type {any} */ li) => li.querySelector('p')?.textContent).filter(Boolean),
    earlier: () => shown.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Earlier lines') ?? null,
    /** An entry written now, and told, as the loop does. @param {string} type @param {any} data */
    async tell(type, data) {
      const [e] = await put([{ type, data }]);
      frame(); // time has passed since the last move
      for (const fn of [...listening]) fn(e);
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      frame();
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

test('the newest 400 lines are drawn, though a talk of two halves writes more between them; Earlier lines draws the 400 before them in front, down to the first', async () => {
  const c = await conversation(exchanges(450));
  await c.draw(true);
  assert.deepEqual(c.said(), words(250, 450));
  await c.earlier().tap();
  assert.deepEqual(c.said(), words(50, 450));
  await c.earlier().tap();
  assert.deepEqual(c.said(), words(0, 450));
  assert.equal(Boolean(c.earlier()), false, 'nothing is older');
});

test('by voice, heard words written later, a note not shown, an Undo and a pause take none of the 400 places', async () => {
  const c = await conversation(Array.from({ length: 450 }, (_, i) => [
    { type: 'heard', data: { id: `h${i}`, text: '…' } },
    { type: 'heard.text', data: { of: `h${i}`, text: `you ${i}` } },
    { type: 'note', data: { why: 'card', text: 'x' } },
    { type: 'handover.undo', data: {} },
    { type: 'paused', data: {} },
    { type: 'out.speak', data: { text: `she ${i}`, voice: true } },
  ]).flat());
  await c.draw(true);
  assert.deepEqual(c.said(), words(250, 450));
  assert.equal(shown.querySelectorAll('.halves-note').length, 0); // annai's ask for a word about a card is no note of theirs
});

test('a note of one half to the other is a line with the halves shown, but not the ask for a word about a card', async () => {
  const c = await conversation(exchanges(1));
  await c.draw(true);
  await c.tell('note', { from: 'koe', why: 'relay', text: 'for Kokoro' });
  await c.tell('note', { from: 'kokoro', why: 'card', text: 'say something about the card' });
  assert.equal(shown.querySelectorAll('.halves-note').length, 1);
});

test("the result of the look-up that asked ends her question's buttons", async () => {
  const c = await conversation(exchanges(1));
  await c.draw(true);
  await c.tell('out.ask', { id: 'q1', wake: 'w', question: 'Which?', options: ['A', 'B'] });
  const off = () => shown.querySelectorAll('button').filter((/** @type {any} */ b) => b.textContent === 'A' || b.textContent === 'B').map((/** @type {any} */ b) => Boolean(b.disabled));
  assert.deepEqual(off(), [false, false]);
  await c.tell('tool.result', { id: 'q1' });
  assert.deepEqual(off(), [true, true]);
});

test('a dating older than the newest 400 lines has no place among them, and comes with its page', async () => {
  const c = await conversation([]);
  await c.ws.patch(c.trip, '/trip.json', { start: '2027-05-01', end: '2027-05-02' }, { author: 'shiori' });
  await c.put(exchanges(201));
  await c.draw(true);
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  await settle();
  assert.equal(shown.querySelectorAll('.dates-line').length, 0);
  await c.earlier().tap();
  await settle();
  assert.equal(shown.querySelectorAll('.dates-line').length, 1);
});

test('Earlier lines shows only while something is older: none at 400 lines, however much draws nothing, one at 402', async () => {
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

test('after Earlier lines the new button takes the focus, which the old one took with it, and moves nothing', async (t) => {
  const c = await conversation(exchanges(450));
  await c.draw(true);
  /** @type {[any, any][]} */
  const focused = [];
  const focus = PageElement.prototype.focus;
  /** @type {any} */ (PageElement.prototype).focus = function note(/** @type {any} */ o) { focused.push([this, o]); };
  t.after(() => { PageElement.prototype.focus = focus; });
  await c.earlier().tap();
  assert.equal(focused.length, 1);
  assert.ok(focused[0][0] === c.earlier(), 'the button now on the page'); // compared as a truth: a failed comparison of nodes would print the page
  assert.deepEqual(focused[0][1], { preventScroll: true });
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
  // A tap on an iPhone's status bar goes to the top with no wheel, touch or key: the line held lets go, and nothing takes them back down.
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

/** Where the page stands at its end. */
const atItsEnd = () => height() - page.innerHeight;
/** The last line takes this height (a photo loads, words are written down), and the browser keeps the page's place within its new end. @param {number} px */
const grow = (px) => {
  lines().at(-1).tall = px;
  toY(page.scrollY);
  resized(list());
};
/**
 * The dock changes height, which no size observer of the conversation sees: the page gets its room, the browser keeps the page's place within its new end,
 * and a page seen at its end is put back there (shell.js, at-end.js). @param {number} px
 */
const dock = (px) => {
  page.end.keep(() => { dockTall = px; toY(page.scrollY); });
  frame();
};

test("a tap on an iPhone's status bar leaves the end, with no wheel, touch or key: nothing throws them back down", async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  grow(350); // a photo at the end loads
  assert.equal(page.scrollY, atItsEnd());
  grow(10); // the page gets shorter: they are moved up with it, at its new end still
  grow(350);
  assert.equal(page.scrollY, atItsEnd());
  // The status bar's tap scrolls there bit by bit, the first of it still within the end.
  for (const y of [atItsEnd() - 50, atItsEnd() - 400, 0]) {
    toY(y);
    frame();
  }
  grow(700);
  assert.equal(page.scrollY, 0, 'a photo');
  const d = await conversation(exchanges(30));
  await d.draw(true);
  toY(0);
  await d.tell('out.speak', { text: 'she goes on' });
  assert.equal(page.scrollY, 0, 'a word of hers');
});

test('her bubble over the dock goes, then the words of their long spoken line come: still at the end, and her answer is followed', async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  dock(90); // her words, over the dock
  await c.tell('out.speak', { text: 'What would you like to do?', voice: true });
  await c.tell('heard', { id: 'h1' }); // their answer: its words are written down after her turn
  dock(0); // the bubble goes
  grow(200);
  assert.equal(page.scrollY, atItsEnd(), 'their words');
  await c.tell('out.speak', { text: 'Her answer.', voice: true });
  assert.equal(page.scrollY, atItsEnd(), 'her answer');
});

test('a conversation longer than the screen only by her bubble: it goes, then their long words come, and are followed', async () => {
  const c = await conversation(exchanges(6)); // 12 lines, 700 px of 800
  await c.draw(true);
  dock(90);
  await c.tell('out.speak', { text: 'What would you like to do?', voice: true });
  assert.equal(page.scrollY, 40);
  dock(0); // all of it on screen again
  grow(250);
  assert.equal(page.scrollY, atItsEnd());
});

test('the dock gets lower, or the phone turns, and the page gets shorter with it: still at its end, and what takes its height there is followed', async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  dock(150); // the type box open
  await c.tell('out.speak', { text: 'said while the box is open' });
  dock(0);
  grow(350); // a photo at the end loads
  assert.equal(page.scrollY, atItsEnd(), 'the box closed');
  // A turn: the lines wrap less, and the shell puts the page at its new end before the browser sends the scroll (at-end.js).
  page.innerHeight = 390;
  for (const li of lines()) li.tall = 30;
  toY(height());
  resized(list());
  grow(350);
  assert.equal(page.scrollY, atItsEnd(), 'turned');
});

test("two photos that load one upon the other keep the end, though the first one's scroll is sent after the second took its height", async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  lines().at(-2).tall = 350;
  resized(list()); // followed: its scroll is sent at the next frame,
  lines().at(-1).tall = 350;
  resized(list()); // in which the second has its height already
  assert.equal(page.scrollY, atItsEnd());
});

test('the box closes on Send and their line comes in the same frame; a photo above it that loads before that scroll is sent is followed', async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  dock(150);
  dockTall = 0; // closed: the shell keeps the end, and its scroll is still to be sent
  toY(height());
  const [e] = await c.put([{ type: 'msg.user', data: { text: 'here' } }]);
  for (const fn of [...c.listening]) fn(e);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(page.scrollY, atItsEnd(), 'their line');
  lines().at(-2).tall = 350;
  resized(list());
  assert.equal(page.scrollY, atItsEnd(), 'the photo');
});

test('the box closes, and a photo takes its height before that scroll is sent: still at the end, and her next line is followed', async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  dock(150);
  await c.tell('out.show', { card: { title: 'The pier' } });
  page.end.keep(() => { dockTall = 0; toY(page.scrollY); }); // closed, its scroll still to be sent
  grow(350);
  assert.equal(page.scrollY, atItsEnd(), 'the photo');
  await c.tell('out.speak', { text: 'and she goes on' });
  assert.equal(page.scrollY, atItsEnd(), 'her line');
});

test('they scroll away and back to the end themselves: a photo that loads then is followed; pinched larger, they stay where they look', async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  for (const y of [1000, height()]) {
    say('touchmove');
    toY(y);
    frame();
  }
  grow(350);
  assert.equal(page.scrollY, atItsEnd());
  frame(); // its scroll is sent before they pinch
  page.visualViewport = { scale: 2 };
  const was = page.scrollY;
  grow(700);
  delete page.visualViewport;
  assert.equal(page.scrollY, was);
});

test('all of it fits the screen again (a card at the top goes): a photo that takes its height then is followed, and her next line', async () => {
  const c = await conversation(exchanges(6));
  dockTall = 150; // the card's height, wherever it stands
  await c.draw(true);
  await c.tell('out.show', { card: { title: 'The pier' } });
  assert.equal(page.scrollY, 100, 'at its end, a little longer than the screen');
  dockTall = 0;
  toY(page.scrollY);
  frame();
  assert.equal(page.scrollY, 0, 'all on screen');
  grow(350);
  assert.equal(page.scrollY, atItsEnd(), 'the photo');
  await c.tell('out.speak', { text: 'and she goes on' });
  assert.equal(page.scrollY, atItsEnd(), 'her line');
});

test("annai is behind another app, where no frame runs: her photo loads, a card of annai's lands at the top, she goes on; back in front, they are at its end", async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  frame();
  /** A line of hers with no frame after it. @param {string} type @param {any} data */
  const tell = async (type, data) => {
    const [e] = await c.put([{ type, data }]);
    for (const fn of [...c.listening]) fn(e);
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  await tell('out.show', { card: { title: 'The pier' } });
  lines().at(-1).tall = 350;
  dockTall += 90;
  page.scrollTo(0, page.scrollY + 90); // the card's height, so that what they read stays (notices.js)
  await tell('out.speak', { text: 'she goes on' });
  resized(list());
  frame();
  assert.equal(page.scrollY, atItsEnd());
});

test('a card taller than the screen lands above a short conversation, which is drawn again; one with no line yet is opened under such cards: both stay at the top', async () => {
  try {
    const c = await conversation(exchanges(3));
    await c.draw(true);
    assert.equal(page.scrollY, 0);
    TOP = 700;
    await c.draw(false);
    resized(list()); // a browser calls back once for an element it begins to watch
    frame();
    assert.equal(page.scrollY, 0, 'drawn again');
    TOP = 100;
    const none = await conversation([]);
    page.end.toEnd(); // as a conversation that fits leaves it
    TOP = 900;
    await none.draw(true);
    resized(list());
    frame();
    assert.equal(page.scrollY, 0, 'opened');
  } finally {
    TOP = 100;
  }
});

test('a browser tab, a card above a conversation that fitted: they drag 100 px as its toolbar goes, the scrolls sent before the resize; a photo that loads then moves nothing', async () => {
  const c = await conversation(exchanges(6));
  await c.draw(true);
  const tallWas = page.innerHeight;
  try {
    TOP = 500; // the card, 400 px
    page.innerHeight = tallWas + 50;
    say('touchmove');
    toY(100);
    frame();
    say('resize');
    grow(150);
    assert.equal(page.scrollY, 100);
  } finally {
    TOP = 100;
    page.innerHeight = tallWas;
  }
});

test('all of it fits, and the dock grows over its last line: the page is put at its end; the same growth on another screen moves nothing', async () => {
  for (const talk of [true, false]) {
    const c = await conversation(exchanges(6));
    await c.draw(true);
    assert.equal(page.scrollY, 0);
    page.end.keep(() => { dockTall = 150; }, talk);
    assert.equal(page.scrollY, talk ? 50 : 0);
    dockTall = 0;
  }
});

test('left for another screen that stands at its top, then the phone turned: that screen does not move', async () => {
  for (const n of [2, 30]) {
    const c = await conversation(exchanges(n));
    await c.draw(true); // two exchanges fit the screen: that page stands at 0 at its end
    lines().at(-1).tall = 5000; // the other screen, long
    toY(0);
    frame();
    const width = page.innerWidth;
    page.innerWidth = 844;
    say('resize');
    for (let i = 0; i < 3; i++) frame();
    page.innerWidth = width;
    assert.equal(page.scrollY, 0, `${n} exchanges`);
  }
});

test('drawn again where it stands, at its end, which sends no scroll: one jump to the top still leaves the end', async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  await c.draw(false);
  toY(0);
  grow(700);
  assert.equal(page.scrollY, 0);
});

test('a line of hers that comes before the page has seen what took its height at the end is followed too', async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  lines().at(-1).tall = 350; // not yet seen by the size observer
  await c.tell('out.speak', { text: 'and she goes on' });
  assert.equal(page.scrollY, atItsEnd());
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

test('drawn again while they read in the middle, the line they read stays where it is, not the first of the list', async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  toY(1000);
  await c.draw(false);
  const read = lines().find((/** @type {any} */ li) => li.getBoundingClientRect().bottom > 0);
  const was = read.getBoundingClientRect().top;
  lines()[2].tall = 350; // a line above the one read, below the first, takes its height
  resized(list());
  assert.equal(read.getBoundingClientRect().top, was);
  // One above gets shorter (a button gone): the page moves up with it, away from its end, and the line read is held still.
  lines()[1].tall = 10;
  resized(list());
  frame();
  lines()[2].tall = 450;
  resized(list());
  assert.equal(read.getBoundingClientRect().top, was);
});

test('her line while they read higher up moves nothing, and at the end it is followed; a scroll of theirs near the end keeps them where they are', async () => {
  const c = await conversation(exchanges(30));
  await c.draw(true);
  const wheel = () => say('wheel');
  wheel();
  toY(200);
  await c.tell('out.speak', { text: 'while they read' });
  assert.equal(page.scrollY, 200);
  toY(height());
  await c.tell('out.speak', { text: 'at the end' });
  assert.equal(page.scrollY, height() - page.innerHeight);
  wheel();
  toY(height() - page.innerHeight - 50);
  const stood = page.scrollY;
  lines().at(-1).tall = 60; // a little growth: they stay where their scroll left them
  resized(list());
  assert.equal(page.scrollY, stood);
  // Her next line: followed where her last one was still whole above the dock (the 68 px of the page's foot), not where they had scrolled past it.
  for (const [up, follows] of /** @type {[number, boolean][]} */ ([[68, true], [69, false]])) {
    toY(height() - page.innerHeight - up);
    const at = page.scrollY;
    await c.tell('out.speak', { text: `${up} px from the end` });
    assert.equal(page.scrollY, follows ? atItsEnd() : at, `${up} px`);
  }
});

test("`me`'s lines, which take no more turns, draw no line saying she can still look them up", async () => {
  for (const me of [false, true]) {
    const c = await conversation([...exchanges(1), { type: 'compaction', data: {} }], { me });
    await c.draw(true);
    assert.equal(shown.querySelectorAll('.system-line').length, me ? 0 : 1, me ? '`me`' : 'a trip');
  }
});

test("another conversation on show doesn't say where this one begins", async () => {
  const a = await conversation(exchanges(450));
  await a.draw(true);
  await a.earlier().tap(); // its list begins further back
  const b = await conversation(exchanges(450), { me: true });
  await b.draw(false);
  assert.equal(b.said().length, 400);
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
  assert.equal(once, 1, 'at the open');
  for (const [type, data] of /** @type {[string, any][]} */ ([['msg.user', { text: 'Lunch?' }], ['wake', { id: 'w', reasons: [{ kind: 'user' }] }], ['tool.result', { id: 't' }], ['out.speak', { text: 'Soba.' }]])) await c.tell(type, data);
  assert.equal(reads(), once);
  await c.tell('turn.end', { wake: 'w' });
  assert.equal(reads(), once + 1);
  await c.tell('error', { kind: 'silent' });
  assert.equal(reads(), once + 2);
  await c.tell('out.speak', { text: 'Said live.', live: true }); // a live session has no turn's end of its own
  assert.equal(reads(), once + 3);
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
    /** @type {number[]} where it scrolls to */
    const scrolls = [];
    const to = page.scrollTo;
    page.scrollTo = (/** @type {number} */ _x, /** @type {number} */ y) => { scrolls.push(y); };
    done();
    await tap;
    page.scrollTo = to;
    assert.deepEqual(scrolls, left ? [] : [height()], left ? 'they left' : 'they stayed');
  }
});

test('a conversation whose screen never reaches the page stops listening', async () => {
  const c = await conversation(exchanges(2));
  heard.clear(); // the shell's own (at-end.js) stay
  await renderTalk({ ...c.ctx, moved: true }, { parts: ['talk'] });
  frame();
  assert.equal(c.listening.size, 0);
  assert.deepEqual([...heard].filter(([, fns]) => fns.size).map(([type]) => type), [], "the window's listeners");
});

test("a conversation that couldn't be read leaves nothing listening", async () => {
  const c = await conversation(exchanges(2));
  let open = 0; // listeners at the workspace
  const on = c.ws.onChange.bind(c.ws);
  /** @type {any} */ (c.ws).onChange = (/** @type {any} */ fn) => {
    open++;
    const off = on(fn);
    return () => { open--; off(); };
  };
  const tx = c.store.tx.bind(c.store);
  /** @type {any} */ (c.store).tx = (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => tx(names, mode, (/** @type {any} */ t) => fn(new Proxy(t, { get: (o, k) => (k === 'listEvents' ? (/** @type {string} */ s, /** @type {any} */ q) => (q.types?.includes('turn.end') ? Promise.reject(new Error('the log could not be read')) : o.listEvents(s, q)) : typeof o[k] === 'function' ? o[k].bind(o) : o[k]) })));
  await assert.rejects(c.draw(true), /could not be read/);
  assert.equal(c.listening.size, 0);
  assert.equal(open, 0);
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

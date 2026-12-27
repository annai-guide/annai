import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standInPage, PageElement } from './page-kit.js';
import { liveKit } from './live-kit.js';

// Moves and draws again (shell.js), on a page with an address, a history and presses, and the real home and conversation: a tap opens what it was on, whatever
// is drawn again meanwhile. What a browser does with a press, a scroll and its history is shell-render.spec.js's and trips.spec.js's.

standInPage('#/trips');
const page = /** @type {any} */ (globalThis);
/** @type {Map<string, Set<(e: any) => void>>} */
const heard = new Map();
const on = (/** @type {string} */ where) => ({
  addEventListener: (/** @type {string} */ type, /** @type {any} */ fn) => { heard.set(where + type, (heard.get(where + type) ?? new Set()).add(fn)); },
  removeEventListener: (/** @type {string} */ type, /** @type {any} */ fn) => { heard.get(where + type)?.delete(fn); },
});
const fire = (/** @type {string} */ type, /** @type {any} */ e = {}) => { for (const fn of [...(heard.get(type) ?? [])]) fn({ target: page.document.body, ...e }); };
/** The address: a new one is told in a task of its own, as a browser tells it. */
let hash = '#/trips';
/** @type {any} */
let state = null;
const kept = new Map();
class Field extends PageElement {}
Object.assign(page, {
  ...on(''), window: globalThis, HTMLInputElement: Field, HTMLTextAreaElement: Field, HTMLButtonElement: PageElement,
  sessionStorage: { getItem: (/** @type {string} */ k) => kept.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => kept.set(k, v) },
});
Object.assign(page.document, { ...on('document '), defaultView: globalThis, head: new PageElement('head') });
Object.defineProperty(page.location, 'hash', { get: () => hash, set: (to) => { if (to !== hash) go(to, null); } });
Object.defineProperty(page.history, 'state', { get: () => state });
page.history.replaceState = (/** @type {any} */ s, /** @type {string} */ _t, /** @type {string} */ to) => { [state, hash] = [s, to || hash]; };
/** Another entry of the history, or a new one. @param {string} to @param {any} st */
function go(to, st) {
  [hash, state] = [to, st];
  setTimeout(() => fire('hashchange'), 0);
}
Object.defineProperty(PageElement.prototype, 'isConnected', { configurable: true, get() { return !this.gone && (this === page.document.body || Boolean(this.parentNode?.isConnected)); } });
const { startShell } = await import('../../src/ui/shell.js');
const { h } = await import('../../src/ui/dom.js');

const settle = async (ms = 0) => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

/** annai's shell on a phone with two conversations, A open; its dock is a plugin's, with nothing in it. @param {string} [at] the address it starts at */
async function app(at = '#/trips') {
  heard.clear(); // the page before is gone
  [hash, state] = [at, null];
  page.document.body = new PageElement('body');
  const k = await liveKit();
  const a = k.trip;
  const b = await k.chat('Ramen');
  /** @type {any[]} */
  const items = [{ kind: 'ui:component', pluginId: 'p', item: { name: 'dock', create: () => ({ el: h('nav', {}) }) } }];
  /** @type {(() => void)[]} */
  const changed = [];
  const registry = { entries: (/** @type {string} */ kind) => items.filter((e) => e.kind === kind), list: () => [], onChange: (/** @type {() => void} */ fn) => { changed.push(fn); }, succeeded() {}, settled() {}, threw() {}, fail() {} };
  const agent = {
    trip: a, target: a, scope: a, state: { name: 'sleeping', label: '' }, opening: Promise.resolve(), on: () => () => {}, idle: async () => {},
    /** @param {string} id */
    async open(id) { agent.trip = agent.target = agent.scope = id; },
  };
  const root = new PageElement('div');
  page.document.body.append(root);
  /** @type {Promise<void> | null} what a read of a trip's record waits for, as on a phone that is busy */
  let slow = null;
  const store = { ...k.store, tx: async (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => {
    if (names.join() === 'scopes') await slow;
    return k.store.tx(names, mode, fn);
  } };
  const shell = startShell(/** @type {any} */ (root), /** @type {any} */ ({ store, ws: k.ws, registry, plugins: { langOf: () => undefined, active: new Map() }, agent, live: k.live, updates: {}, moveWaiting: async () => null, version: 'test' }));
  await settle();
  const main = root.querySelector('main');
  return {
    k, a, b, agent, shell, main, home: () => page.document.body.classList.contains('home'),
    /** What is on show. */
    screen: () => main?.childNodes[0],
    /** Reads of a trip's record wait until what this gives is called. @returns {() => void} */
    busy: () => { let done = () => {}; slow = new Promise((r) => { done = () => { slow = null; r(); }; }); return done; },
    /** A plugin adds a tab, or another, so the shell draws again, nobody having asked. */
    plugin: () => { items.push({ kind: 'ui:trip-tab', pluginId: 'p', item: { id: `t${items.length}`, title: 'Tab' } }); for (const fn of changed) fn(); },
  };
}

test('home drawn again by itself (annai comes back to the front) waits for a press to end: the row pressed is the row let go of', async (t) => {
  const w = await app();
  t.after(() => w.k.live.dispose());
  const row = w.screen();
  fire('document pointerdown');
  fire('document visibilitychange');
  await settle(600);
  assert.equal(w.screen(), row, 'the same row while the finger is down');
  fire('document click');
  await settle(600);
  assert.notEqual(w.screen(), row, 'and home is drawn once it is up');
});

test('a draw nobody asked for that comes as a trip is tapped lets the move land: the trip tapped opens', async (t) => {
  for (const [when, told] of /** @type {[string, boolean][]} */ ([['before the move is told', false], ['while the move reads the trip', true]])) {
    const w = await app();
    t.after(() => w.k.live.dispose());
    const free = w.busy();
    page.location.hash = `#/trip/${w.b}/talk`;
    if (told) await settle();
    w.shell.redraw();
    await settle();
    free();
    await settle();
    assert.deepEqual([hash, w.agent.target], [`#/trip/${w.b}/talk`, w.b], when);
    // What asked for the draw (a plugin that started, say) may have come after the move read it: it is drawn once the move has landed.
    const landed = w.screen();
    await settle(600);
    assert.equal(hash, `#/trip/${w.b}/talk`, when);
    assert.equal(w.screen() !== landed, told, when);
  }
});

test('an address no screen has is home, with its +, and its own address after', async (t) => {
  for (const at of ['#/nowhere', '#/constructor', '#/__proto__', '#/nowhere/deep?x=1']) {
    const w = await app(at);
    t.after(() => w.k.live.dispose());
    assert.equal(w.screen()?.querySelector('h1').textContent, 'Trips', at);
    assert.equal(w.home(), true, at);
    assert.equal(hash, '#/trips', at);
  }
});

test('the places kept for a reload are those of the entries used last, home among them, however old it is', async (t) => {
  const w = await app();
  t.after(() => w.k.live.dispose());
  const first = state;
  for (let i = 0; i < 55; i++) {
    page.location.hash = `#/about?n=${i}`;
    await settle();
    page.scrollY = 10 + i;
    fire('scroll');
  }
  go('#/trips', first);
  await settle();
  page.scrollY = 777;
  fire('scroll');
  page.location.hash = '#/about';
  await settle();
  fire('pagehide');
  assert.equal(new Map(JSON.parse(kept.get('annai-scrolls'))).get(first.annaiScroll), 777);
});

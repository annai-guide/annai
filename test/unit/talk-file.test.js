import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { exportArchive, peekArchive, importArchive, PRESETS } from '../../src/core/archive.js';

// The lines a file's maker left in a trip's conversation are read as `me`'s old lines are: no button on one talks or changes anything. The user's own backup's
// lines, and this phone's own after the file, keep theirs. Made-up trips only.

/** The least DOM the conversation touches. */
class Node {}
class El extends Node {
  /** @param {string} tag */
  constructor(tag) {
    super();
    this.tag = tag;
    /** @type {any[]} */ this.children = [];
    /** @type {any} */ this.parent = null;
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
    this.isConnected = true;
  }
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
  /** @param {any[]} cs */
  #take(cs) {
    const all = cs.filter((c) => c !== null && c !== undefined);
    for (const c of all) {
      if (c.parent) c.parent.children = c.parent.children.filter((/** @type {any} */ x) => x !== c);
      if (c instanceof El) c.parent = this;
    }
    return all;
  }
  /** @param {...any} cs */
  append(...cs) { this.children.push(...this.#take(cs)); }
  /** @param {...any} cs */
  prepend(...cs) { this.children.unshift(...this.#take(cs)); }
  /** @param {...any} cs */
  after(...cs) {
    const all = this.parent.#take(cs);
    this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, ...all);
  }
  /** @param {...any} cs */
  replaceChildren(...cs) { this.children = this.#take(cs); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((/** @type {any} */ x) => x !== this); }
  get firstElementChild() { return this.children.find((c) => c instanceof El) ?? null; }
  get nextElementSibling() { return this.parent?.children[this.parent.children.indexOf(this) + 1] ?? null; }
  get childElementCount() { return this.children.filter((c) => c instanceof El).length; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  set textContent(v) { this.children = [{ text: String(v) }]; }
  /** @returns {string} */
  get textContent() { return this.children.map((c) => c.text ?? c.textContent ?? '').join(''); }
  /** @returns {any[]} */
  get all() { return this.children.flatMap((c) => (c instanceof El ? [c, ...c.all] : [])); }
}
const env = /** @type {any} */ (globalThis);
const names = ['Node', 'NodeFilter', 'location', 'document', 'addEventListener', 'removeEventListener', 'requestAnimationFrame', 'ResizeObserver', 'MutationObserver', 'scrollTo', 'innerHeight', 'scrollY', 'reportError'];
const was = Object.fromEntries(names.map((k) => [k, env[k]]));
/** @type {unknown[]} a line that couldn't be drawn */
const broke = [];
Object.assign(env, {
  Node, NodeFilter: { SHOW_TEXT: 4 }, reportError: (/** @type {unknown} */ e) => broke.push(e), location: { href: 'https://annai.example.test/', hash: '#/talk' }, addEventListener() {}, removeEventListener() {}, requestAnimationFrame: () => 0,
  ResizeObserver: class { observe() {} disconnect() {} }, MutationObserver: class { observe() {} disconnect() {} }, scrollTo() {}, innerHeight: 800, scrollY: 0,
  document: { createElement: (/** @type {string} */ t) => new El(t), createTextNode: (/** @type {string} */ text) => ({ text }), createElementNS: (/** @type {string} */ _ns, /** @type {string} */ t) => new El(t), querySelector: () => null, addEventListener() {}, removeEventListener() {}, documentElement: { scrollHeight: 800 }, visibilityState: 'visible', createTreeWalker: () => ({ nextNode: () => null }) },
});
after(() => {
  for (const [k, v] of Object.entries(was)) if (v === undefined) delete env[k]; else env[k] = v;
});
const { renderTalk } = await import('../../src/ui/screens/talk.js');

/** A reply grounded in a search, its one source under a name that isn't its address, and Google's suggestions. @param {any} store @param {string} id */
const searched = (store, id) => record(store, id, { type: 'grounded', actor: 'shiori', data: { source: 'Google Search', links: [{ url: 'https://elsewhere.example/pay', title: 'Your booking' }] }, texts: [['text', 'It is open.'], ['html', '<div>suggestions</div>']] });

/** Mia's conversation, one line of each kind that has a button. */
async function mias() {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const id = await createTrip(ws, { title: 'Ferry chat' });
  await ws.patch(id, '/trip.json', { start: '2027-04-02', end: '2027-04-04' }, { author: 'shiori' }); // "Shiori set the dates"
  await record(store, id, { type: 'heard', actor: 'user', data: { id: 'h-1', text: 'the ferry', dismissed: true, gate: 'chatter' } }); // "This was for Shiori"
  await record(store, id, { type: 'out.show', actor: 'shiori', data: { card: { title: 'Pick a boat', choice: ['MIA card choice'] } } });
  await record(store, id, { type: 'out.show', actor: 'shiori', data: { card: { text: 'I speak plainly now.' }, tune: { name: 'Shiori', old: 'a'.repeat(64) } } });
  await record(store, id, { type: 'out.ask', actor: 'shiori', data: { id: 'ask-1', question: 'Which ferry?', options: ['MIA morning', 'MIA evening'] } });
  await record(store, id, { type: 'out.ask', actor: 'annai', data: { id: 'ask-2', own: true, question: 'Allow MIA?', options: ['MIA allow'] } });
  await searched(store, id);
  await record(store, id, { type: 'paused', actor: 'system', data: {} });
  await record(store, id, { type: 'error', actor: 'system', data: { kind: 'model', message: 'no model' } });
  const { blob } = await exportArchive(store, { kind: 'trip', scopes: [id], include: PRESETS.backup, app: 'test' });
  return peekArchive(new Uint8Array(await blob.arrayBuffer()));
}

/** The conversation as drawn after her file is brought in, its error the newest line, or with one question and one search of this phone's after it. @param {boolean} mine @param {{ asked?: boolean, dated?: boolean }} [o] */
async function drawn(mine, { asked = false, dated = false } = {}) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const { trips: [id] } = await importArchive(store, await mias(), { mine });
  if (asked) await record(store, id, { type: 'out.ask', actor: 'shiori', data: { id: 'ask-3', question: 'Which of yours?', options: ['Own choice'] } });
  if (asked) await searched(store, id);
  // She dates the trip here: the dates that came taken off, then hers set.
  if (dated) {
    await ws.patch(id, '/trip.json', { start: null, end: null }, { author: 'user' });
    await ws.patch(id, '/trip.json', { start: '2027-05-01', end: '2027-05-02' }, { author: 'shiori' });
  }
  const agent = { opening: Promise.resolve(), scope: id, trip: id, target: id, on: () => () => {} };
  const screen = /** @type {any} */ (await renderTalk({ store, ws, agent, llm: { config: async () => ({ providers: {}, models: {}, roles: {} }) }, plugins: { active: new Map() }, notices: {} }));
  await new Promise((done) => setTimeout(done, 50)); // the dates line is read after the lines
  assert.deepEqual(broke, []);
  const of = (/** @type {(e: any) => boolean} */ is) => screen.all.filter(is).map((/** @type {any} */ e) => e.textContent);
  return { buttons: of((e) => e.tag === 'button'), words: /** @type {string} */ (screen.textContent), suggestions: of((e) => e.tag === 'iframe').length, leads: of((e) => e.tag === 'bdi' && e.className === 'leads') };
}

const FILES = ['This was for Shiori', 'MIA card choice', 'Undo', 'MIA morning', 'MIA evening', 'MIA allow', 'Try again'];

test("no button on a line a file's maker left talks or changes anything; this phone's own keep theirs", async () => {
  const theirs = await drawn(false);
  for (const name of FILES) assert.ok(!theirs.buttons.includes(name), `no "${name}" on the file's lines`);
  assert.ok((await drawn(false, { asked: true })).buttons.includes('Own choice'), 'a question asked here keeps its answers');
  assert.doesNotMatch(theirs.words, /Tap to answer|She picks it up/);
  assert.match(theirs.words, /Shiori set the dates/, 'the line stays, with no Undo');
  assert.match(theirs.words, /This came in a file\. Shiori starts fresh here\./, 'the divider says why');
  assert.equal((await drawn(false, { dated: true })).buttons.filter((n) => n === 'Undo').length, 1, 'a dating made here after the file keeps its Undo');
});

test("the user's own backup is drawn with its buttons", async () => {
  const own = await drawn(true);
  for (const name of FILES) assert.ok(own.buttons.includes(name), `"${name}"`);
  assert.equal(own.buttons.filter((n) => n === 'Undo').length, 2, 'the dating and the tuning');
  assert.match(own.words, /Tap to answer/);
  assert.match(own.words, /She picks it up/);
});

test("a search in the file's lines shows where each source leads and draws no suggestions; one made here after it is drawn as Google gave it", async () => {
  const theirs = await drawn(false);
  assert.deepEqual([theirs.leads, theirs.suggestions], [['(elsewhere.example)'], 0]);
  const here = await drawn(false, { asked: true });
  assert.deepEqual([here.leads, here.suggestions], [['(elsewhere.example)'], 1], 'the second is this phone\'s');
  const own = await drawn(true);
  assert.deepEqual([own.leads, own.suggestions], [[], 1]);
});

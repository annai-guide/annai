import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, listTrips, SYS_WAITING } from '../../src/core/scopes.js';
import { exportArchive, PRESETS } from '../../src/core/archive.js';
import { setPendingImport } from '../../src/ui/import-state.js';

// Whose a file is (spec §12.3): the import screen asks it of a file that could be the user's own backup, says nothing of one from their backup place, which
// is theirs, and doesn't ask of a plain Share. The least DOM the preview touches.
class Node {}
class El extends Node {
  /** @param {string} tag */
  constructor(tag) {
    super();
    this.tag = tag;
    /** @type {any[]} */ this.children = [];
    /** @type {Record<string, (e?: any) => any>} */ this.on = {};
    this.dataset = {};
    this.style = { setProperty() {} };
    this.checked = false;
  }
  setAttribute() {}
  /** @param {string} type @param {(e?: any) => any} fn */
  addEventListener(type, fn) { this.on[type] = fn; }
  /** @param {...any} cs */
  append(...cs) { this.children.push(...cs); }
  /** @param {...any} cs */
  replaceChildren(...cs) { this.children = cs.filter((c) => c !== null && c !== undefined); }
  set textContent(v) { this.children = [{ text: String(v) }]; }
  /** @returns {string} */
  get textContent() { return this.children.map((c) => c.text ?? c.textContent).join(''); }
  /** @returns {any[]} */
  get all() { return this.children.flatMap((c) => (c instanceof El ? [c, ...c.all] : [])); }
}
const env = /** @type {any} */ (globalThis);
const was = Object.fromEntries(['Node', 'location', 'document', 'addEventListener', 'removeEventListener'].map((k) => [k, env[k]]));
Object.assign(env, {
  Node, location: { href: 'https://annai.example.test/#/import', hash: '#/import' }, addEventListener() {}, removeEventListener() {},
  document: { createElement: (/** @type {string} */ t) => new El(t), createTextNode: (/** @type {string} */ text) => ({ text }) },
});
after(() => {
  for (const [k, v] of Object.entries(was)) if (v === undefined) delete env[k]; else env[k] = v;
});
const { renderImport } = await import('../../src/ui/screens/import.js');

const TICK = /^My own backup: Shiori carries on, and reminders come back$/;

/** A trip's file, or a backup's. @param {any} o */
async function fileOf({ dates = {}, ...o }) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const id = await createTrip(ws, { title: 'Ferry week', ...dates });
  const { blob } = await exportArchive(store, { ...(o.kind === 'trip' ? { scopes: [id] } : {}), app: 'test', ...o });
  return new File([blob], 'ferry.annai.zip');
}

/** Opens a file on the import screen, ticks what is asked, and imports it. @param {File} file @param {{ from?: any, tick?: boolean }} [o] */
async function imported(file, { from = null, tick = false } = {}) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  await createTrip(ws, { title: 'Lake week' }); // a phone in use: its profile and memory aren't replaced unless asked
  setPendingImport([file], { archive: true, from });
  const screen = /** @type {any} */ (await renderImport({ store, ws, moveWaiting: async () => {} }, { params: {} }));
  const until = async (/** @type {() => any} */ ready) => {
    for (let i = 0; i < 300 && !ready(); i++) await new Promise((done) => setTimeout(done, 10));
    return ready();
  };
  const go = await until(() => screen.all.find((/** @type {any} */ e) => e.tag === 'button' && e.textContent === 'Import'));
  assert.ok(go, screen.textContent);
  const label = screen.all.find((/** @type {any} */ e) => e.tag === 'label' && TICK.test(e.textContent));
  const box = label?.all.find((/** @type {any} */ e) => e.tag === 'input');
  if (box) assert.equal(box.checked, false, 'off until they say so');
  if (tick) box.checked = true;
  await go.on.click();
  const trip = (await listTrips(store)).active.find((s) => s.title === 'Ferry week');
  assert.ok(trip, screen.textContent);
  return { asked: Boolean(label), imported: trip.imported, said: /** @type {string} */ (screen.textContent) };
}
/** Whether it asked, and whose it took the trip for. @param {File} file @param {Parameters<typeof imported>[1]} [o] */
const whose = async (file, o) => {
  const { said: _, ...r } = await imported(file, o);
  return r;
};

test("someone else's dated trip is said to remind once they talk with her there; their own isn't", async () => {
  const file = await fileOf({ kind: 'trip', include: PRESETS.backup, dates: { start: '2027-04-02', end: '2027-04-04' } });
  const sentence = /Shiori reminds you of it once you've talked with her there\./;
  assert.match((await imported(file)).said, sentence);
  assert.doesNotMatch((await imported(file, { tick: true })).said, sentence);
  assert.doesNotMatch((await imported(await fileOf({ kind: 'trip', include: PRESETS.backup }))).said, sentence, 'a chat has no dates to remind of');
});

test("the preview names the reminders and the files waiting with Shiori that can come in: with one's own backup, never a plain Share", async () => {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const id = await createTrip(ws, { title: 'Ferry week' });
  for (const w of ['w-1', 'w-2']) await ws.write(id, `/watches/${w}.json`, { id: w, owner: 'shiori', when: { type: 'time', at: '2027-04-02T09:00:00Z' }, fallback: 'Ferry soon.' }, { author: 'shiori' });
  await ws.write(SYS_WAITING, '/files/ticket.pdf', new Uint8Array([1]), { author: 'user', type: 'application/pdf' });
  /** The rows of a file's preview. @param {Blob} blob @param {any} from */
  const rows = async (blob, from) => {
    const here = createMemoryStore();
    await ensureBaseScopes(new Workspace(here));
    setPendingImport([new File([blob], 'ferry.annai.zip')], { archive: true, from });
    const screen = /** @type {any} */ (await renderImport({ store: here, ws: new Workspace(here) }, { params: {} }));
    for (let i = 0; i < 300 && !/Ferry week/.test(screen.textContent); i++) await new Promise((done) => setTimeout(done, 10));
    return screen.all.filter((/** @type {any} */ e) => e.tag === 'li').map((/** @type {any} */ e) => e.textContent);
  };
  const all = (await exportArchive(store, { kind: 'everything', include: PRESETS.backup, app: 'test' })).blob;
  for (const from of [null, { target: 'bt-1', remote: { id: 'r-1' } }]) {
    const [trip, waiting] = await rows(all, from);
    assert.match(trip, /^Ferry week2 files · .* · with history · 2 reminders$/);
    assert.equal(waiting, 'Waiting with Shiori1 file');
  }
  // A Share an annai before this one made can hold reminders: they don't come in, so they aren't named.
  const { blob } = await exportArchive(store, { kind: 'trip', scopes: [id], include: PRESETS.share, app: 'test' });
  const [trip, more] = await rows(blob, null);
  assert.doesNotMatch(trip, /reminder/);
  assert.equal(more, undefined);
});

test("a file that could be the user's own backup asks whose it is: ticked, its trips are theirs; left off, someone else's", async () => {
  for (const o of [{ kind: 'trip', include: PRESETS.backup }, { kind: 'everything', include: PRESETS.backup }, { kind: 'everything', include: PRESETS.share },
    { kind: 'trip', include: { ...PRESETS.share, history: true }, share: { places: true } }, { kind: 'trip', include: { ...PRESETS.share, memory: true }, share: { places: false } }]) {
    const file = await fileOf(o);
    assert.deepEqual(await whose(file), { asked: true, imported: true });
    assert.deepEqual(await whose(file, { tick: true }), { asked: true, imported: undefined });
  }
});

test("a plain Share isn't asked about: it is someone else's", async () => {
  assert.deepEqual(await whose(await fileOf({ kind: 'trip', include: PRESETS.share, share: { places: false } })), { asked: false, imported: true });
});

test("a backup opened from the user's backup place is their own, with nothing asked", async () => {
  const from = { target: 'bt-1', remote: { id: 'r-1' } };
  assert.deepEqual(await whose(await fileOf({ kind: 'everything', include: PRESETS.backup }), { from }), { asked: false, imported: undefined });
});

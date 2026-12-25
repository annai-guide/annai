import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, listTrips, SYS_WAITING } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { FOLD_OVER } from '../../src/core/timeline.js';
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

const TICK = /^My own backup: Shiori carries on, and my reminders come back$/;

/** A trip's file, or a backup's. @param {any} o */
async function fileOf({ dates = {}, watch = false, second = false, ...o }) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const id = await createTrip(ws, { title: 'Ferry week', ...dates });
  if (watch) await ws.write(id, '/watches/w-1.json', { id: 'w-1', owner: 'shiori', when: { type: 'time', at: '2027-04-02T09:00:00Z' }, fallback: 'Ferry soon.' }, { author: 'shiori' });
  const other = second ? [await createTrip(ws, { title: 'Kyoto days', ...dates })] : [];
  const { blob } = await exportArchive(store, { ...(o.kind === 'trip' ? { scopes: [id, ...other] } : {}), app: 'test', ...o });
  return new File([blob], 'ferry.annai.zip');
}

/** Opens a file on the import screen, ticks what is asked, and imports it. @param {File} file @param {{ from?: any, tick?: boolean, passphrase?: string, used?: boolean }} [o] */
async function imported(file, { from = null, tick = false, passphrase, used = true } = {}) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  if (used) await createTrip(ws, { title: 'Lake week' }); // a phone in use: its profile and memory aren't replaced unless asked
  setPendingImport([file], { archive: true, from });
  const screen = /** @type {any} */ (await renderImport({ store, ws, moveWaiting: async () => {} }, { params: {} }));
  const until = async (/** @type {() => any} */ ready) => {
    for (let i = 0; i < 300 && !ready(); i++) await new Promise((done) => setTimeout(done, 10));
    return ready();
  };
  if (passphrase) {
    const form = await until(() => screen.all.find((/** @type {any} */ e) => e.tag === 'form'));
    form.all.find((/** @type {any} */ e) => e.tag === 'input').value = passphrase;
    form.on.submit({ preventDefault() {} });
  }
  const go = await until(() => screen.all.find((/** @type {any} */ e) => e.tag === 'button' && e.textContent === 'Import'));
  assert.ok(go, screen.textContent);
  const label = screen.all.find((/** @type {any} */ e) => e.tag === 'label' && TICK.test(e.textContent));
  const box = label?.all.find((/** @type {any} */ e) => e.tag === 'input');
  if (box) assert.equal(box.checked, false, 'off until they say so');
  if (tick) box.checked = true;
  const words = screen.textContent;
  const settings = screen.all.find((/** @type {any} */ e) => e.tag === 'label' && e.textContent === 'Replace my settings')?.all.find((/** @type {any} */ e) => e.tag === 'input')?.checked;
  await go.on.click();
  assert.match(screen.textContent, /Imported\./);
  const trip = (await listTrips(store)).active.find((s) => s.title === 'Ferry week');
  assert.ok(trip, screen.textContent);
  return { asked: Boolean(label), imported: trip.imported, words, settings, said: /** @type {string} */ (screen.textContent) };
}
/** Whether it asked, and whose it took the trip for. @param {File} file @param {Parameters<typeof imported>[1]} [o] */
const whose = async (file, o) => {
  const { asked, imported: mark } = await imported(file, o);
  return { asked, imported: mark };
};

test("someone else's dated trip is said to remind once they talk with her there; their own isn't", async () => {
  const file = await fileOf({ kind: 'trip', include: PRESETS.backup, dates: { start: '2027-04-02', end: '2027-04-04' } });
  const sentence = /This trip won't remind you of anything until you talk to Shiori in it\./;
  assert.match((await imported(file)).said, sentence);
  assert.doesNotMatch((await imported(file, { tick: true })).said, sentence);
  assert.doesNotMatch((await imported(await fileOf({ kind: 'trip', include: PRESETS.backup }))).said, sentence, 'a chat has no dates to remind of');
  const two = await fileOf({ kind: 'trip', include: PRESETS.backup, dates: { start: '2027-04-02', end: '2027-04-04' }, second: true });
  assert.match((await imported(two)).said, /These trips won't remind you of anything until you talk to Shiori in each\./);
});

/** A file's preview, on a phone with a trip of its own unless it has none, once its rows are drawn. @param {Blob} blob @param {{ from?: any, fresh?: boolean }} [o] */
async function preview(blob, { from = null, fresh = false } = {}) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  if (!fresh) await createTrip(ws, { title: 'Lake week' });
  setPendingImport([new File([blob], 'ferry.annai.zip')], { archive: true, from });
  const screen = /** @type {any} */ (await renderImport({ store, ws }, { params: {} }));
  for (let i = 0; i < 300 && !/Import/.test(screen.textContent); i++) await new Promise((done) => setTimeout(done, 10));
  /** A tick by its label's words. @param {RegExp} words */
  const box = (words) => screen.all.find((/** @type {any} */ e) => e.tag === 'label' && words.test(e.textContent))?.all.find((/** @type {any} */ e) => e.tag === 'input');
  return {
    box,
    /** @param {any} input @param {boolean} on */
    tick(input, on) {
      input.checked = on;
      input.on.change?.();
    },
    rows: () => screen.all.filter((/** @type {any} */ e) => e.tag === 'li').map((/** @type {any} */ e) => e.textContent),
  };
}
const MINE_TOO = /^Replace my profile and memory/;
const SETTINGS = /^Replace my settings$/;

test("the preview names the reminders only when they come in: with one's own backup, whichever box says so, never a plain Share's", async () => {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const id = await createTrip(ws, { title: 'Ferry week' });
  for (const w of ['w-1', 'w-2']) await ws.write(id, `/watches/${w}.json`, { id: w, owner: 'shiori', when: { type: 'time', at: '2027-04-02T09:00:00Z' }, fallback: 'Ferry soon.' }, { author: 'shiori' });
  await ws.write(SYS_WAITING, '/files/ticket.pdf', new Uint8Array([1]), { author: 'user', type: 'application/pdf' });
  const all = (await exportArchive(store, { kind: 'everything', include: PRESETS.backup, app: 'test' })).blob;
  const p = await preview(all);
  const named = () => p.rows().filter((/** @type {string} */ r) => /reminder/.test(r));
  assert.deepEqual(named(), [], 'the box is off: they stay in the file');
  for (const words of [TICK, MINE_TOO]) {
    p.tick(p.box(words), true);
    assert.match(named()[0], /^Ferry week2 files · .* · with history · 2 reminders$/, String(words));
    p.tick(p.box(words), false);
    assert.deepEqual(named(), [], String(words));
  }
  // From the backup place it is their own. Files waiting with Shiori have no row of their own: only an older annai's backup holds any.
  const theirPlace = await preview(all, { from: { target: 'bt-1', remote: { id: 'r-1' } } });
  assert.match(theirPlace.rows()[0], /2 reminders$/);
  assert.deepEqual([theirPlace.rows().length, p.rows().length], [1, 1]);
  // A Share an annai before this one made can hold reminders: they don't come in with it left off, so they aren't named.
  const { blob } = await exportArchive(store, { kind: 'trip', scopes: [id], include: PRESETS.share, app: 'test' });
  assert.doesNotMatch((await preview(blob)).rows()[0], /reminder/);
});

test('on a phone with no trips yet, the one tick brings the profile and settings too; on a phone in use it brings only itself', async () => {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  await createTrip(ws, { title: 'Ferry week' });
  const all = (await exportArchive(store, { kind: 'everything', include: PRESETS.backup, app: 'test' })).blob;
  const fresh = await preview(all, { fresh: true });
  const boxes = () => [fresh.box(MINE_TOO).checked, fresh.box(SETTINGS).checked];
  assert.deepEqual(boxes(), [false, false]);
  fresh.tick(fresh.box(TICK), true);
  assert.deepEqual(boxes(), [true, true]);
  fresh.tick(fresh.box(TICK), false);
  assert.deepEqual(boxes(), [false, false]);
  const used = await preview(all);
  used.tick(used.box(TICK), true);
  assert.deepEqual([used.box(MINE_TOO).checked, used.box(SETTINGS).checked], [false, false]);
});

test("a Backup with History and Memory unticked is asked about when it holds reminders, which only the user's own brings back; so is one with only files waiting", async () => {
  const bare = { ...PRESETS.backup, history: false, memory: false };
  const file = await fileOf({ kind: 'trip', include: bare, watch: true });
  assert.deepEqual(await whose(file), { asked: true, imported: true });
  assert.deepEqual(await whose(file, { tick: true }), { asked: true, imported: undefined });
  assert.deepEqual(await whose(await fileOf({ kind: 'trip', include: bare })), { asked: false, imported: true }, 'nothing it would decide');
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  await ws.write(SYS_WAITING, '/files/ticket.pdf', new Uint8Array([1]), { author: 'user', type: 'application/pdf' });
  const { blob } = await exportArchive(store, { kind: 'everything', include: PRESETS.backup, app: 'test' });
  assert.ok((await preview(blob)).box(TICK), 'files waiting, and no trip');
});

test('after an import with the box left unticked, the screen says what stayed in the file and how to bring it back; not when ticked, nor for a plain Share', async () => {
  const stayed = /Shiori starts fresh in it, and any reminders set in it stayed in the file\. If this is your own backup, open the same file again and tick My own backup\./;
  const file = await fileOf({ kind: 'trip', include: PRESETS.backup, watch: true });
  assert.match((await imported(file)).said, stayed);
  assert.doesNotMatch((await imported(file, { tick: true })).said, /starts fresh/);
  assert.doesNotMatch((await imported(await fileOf({ kind: 'trip', include: PRESETS.share, share: { places: false } }))).said, /starts fresh/);
  const two = createMemoryStore();
  const ws = new Workspace(two);
  await ensureBaseScopes(ws);
  for (const title of ['Ferry week', 'Lake week']) await createTrip(ws, { title });
  const { blob } = await exportArchive(two, { kind: 'everything', include: PRESETS.backup, app: 'test' });
  assert.match((await imported(new File([blob], 'all.annai.zip'))).said, /Shiori starts fresh in them, and any reminders set in them stayed in the file\./);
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

test("from a place this device encrypts its backups at, one that isn't encrypted is said to be so, and whose it is is asked; an encrypted one is their own", async () => {
  const from = { target: 'bt-1', remote: { id: 'r-1' }, encrypts: true };
  const o = { kind: 'everything', include: PRESETS.backup };
  const NOTE = /This backup isn't encrypted, though this device encrypts its backups there\./;
  const plain = await imported(await fileOf(o), { from, used: false });
  assert.deepEqual([plain.asked, plain.imported, plain.settings, NOTE.test(plain.words)], [true, true, false, true]);
  const sealed = await imported(await fileOf({ ...o, passphrase: 'p', iterations: 100_000 }), { from, passphrase: 'p', used: false });
  assert.deepEqual([sealed.asked, sealed.imported, sealed.settings, NOTE.test(sealed.words)], [false, undefined, true, false]);
  assert.match(sealed.words, /, encrypted\./);
});

test("the box for \"me\" names Shiori's instructions when the file holds the user's own", async () => {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  await createTrip(ws, { title: 'Ferry week' });
  const file = async () => new File([(await exportArchive(store, { kind: 'everything', include: PRESETS.backup, app: 'test' })).blob], 'all.annai.zip');
  assert.match((await imported(await file())).words, /Replace my profile and memory with the ones in this file/);
  await ws.write('me', '/instructions/shiori.md', 'Answer in rhyme.', { author: 'user' });
  assert.match((await imported(await file())).words, /Replace my profile, memory and Shiori's instructions with the ones in this file/);
});

/** A phone that keeps what it holds from one import to the next. */
async function keptPhone() {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  return {
    store,
    /** Opens a file and imports it, My own backup ticked or not; says the two boxes the tick brings, as they stood at Import. @param {File} file @param {boolean} tick */
    async take(file, tick) {
      setPendingImport([file], { archive: true });
      const screen = /** @type {any} */ (await renderImport({ store, ws, moveWaiting: async () => {} }, { params: {} }));
      const find = (/** @type {(e: any) => boolean} */ is) => screen.all.find(is);
      for (let i = 0; i < 300 && !find((e) => e.tag === 'button' && e.textContent === 'Import'); i++) await new Promise((done) => setTimeout(done, 10));
      const box = (/** @type {RegExp} */ words) => find((e) => e.tag === 'label' && words.test(e.textContent))?.all.find((/** @type {any} */ e) => e.tag === 'input');
      if (tick) {
        box(TICK).checked = true;
        box(TICK).on.change();
      }
      const boxes = [box(MINE_TOO)?.checked, box(SETTINGS)?.checked];
      await find((e) => e.tag === 'button' && e.textContent === 'Import').on.click();
      assert.match(screen.textContent, /Imported\./);
      return boxes;
    },
    /** The trips and chats here by title: active as marked imported or not, and how many went to Archived. */
    async held() {
      const { active, archived } = await listTrips(store);
      return { active: active.map((s) => `${s.title}${s.imported ? ' (sent)' : ''}`).sort(), archived: archived.map((s) => s.title).sort() };
    },
  };
}

/** A whole backup of trips and chats with these titles; the dated ones are trips. @param {string[]} trips @param {string[]} [chats] */
async function wholeBackup(trips, chats = []) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  for (const title of trips) await createTrip(ws, { title, start: '2027-04-02', end: '2027-04-04' });
  for (const title of chats) await createTrip(ws, { title });
  const { blob } = await exportArchive(store, { kind: 'everything', include: PRESETS.backup, app: 'test' });
  return new File([blob], 'all.annai.zip');
}

test('the way back after a forgotten tick, on a new phone: one tick brings the trips back as their own, and only copies nobody used go to Archived', async () => {
  const file = await wholeBackup(['Ferry week', 'Hill week']);
  const phone = await keptPhone();
  await phone.take(file, false);
  assert.deepEqual((await phone.held()).active, ['Ferry week (sent)', 'Hill week (sent)']);
  assert.deepEqual(await phone.take(file, true), [true, true], 'still a phone with no trips of its own');
  assert.deepEqual(await phone.held(), { active: ['Ferry week', 'Hill week'], archived: ['Ferry week', 'Hill week'] });
});

test('one of the copies used meanwhile: it stays, the file\'s comes beside it, and the phone is one in use', async () => {
  const file = await wholeBackup(['Ferry week', 'Hill week']);
  const phone = await keptPhone();
  await phone.take(file, false);
  const hill = /** @type {any} */ ((await listTrips(phone.store)).active.find((s) => s.title === 'Hill week'));
  await record(phone.store, hill.id, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'hello']] });
  assert.deepEqual(await phone.take(file, true), [false, false]);
  assert.deepEqual(await phone.held(), { active: ['Ferry week', 'Hill week', 'Hill week (sent)'], archived: ['Ferry week'] });
  const kept = (await listTrips(phone.store)).active.find((s) => s.id === hill.id);
  assert.ok(kept, 'the used one is still active');
});

test('many chats are one choice: Replace mine when nobody used any of them, else Add as new ones', async () => {
  const titles = Array.from({ length: FOLD_OVER + 1 }, (_, i) => `Chat ${i}`);
  const file = await wholeBackup([], titles);
  for (const used of [false, true]) {
    const phone = await keptPhone();
    await phone.take(file, false);
    if (used) {
      const [one] = (await listTrips(phone.store)).active;
      await record(phone.store, one.id, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'hello']] });
    }
    await phone.take(file, true);
    const { active, archived } = await phone.held();
    assert.deepEqual([active.length, archived.length], used ? [titles.length * 2, 0] : [titles.length, titles.length], `used: ${used}`);
  }
});

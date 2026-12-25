import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, listTrips, setTripStatus, SYS_WAITING } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { FOLD_OVER } from '../../src/core/timeline.js';
import { exportArchive, importArchive, peekArchive, PRESETS } from '../../src/core/archive.js';
import { setPendingImport } from '../../src/ui/import-state.js';

// Whose a file is (spec §12.3): the import screen asks it of a file that could be the user's own backup, says nothing of one from their backup place, which
// is theirs, and doesn't ask of a plain Share. And of someone else's trip, whether they are going on it. The least DOM the preview touches.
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
const GOING = /^I'm going on (this trip: remind me of it|these trips: remind me of them)$/;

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

/** A file's preview, on a phone with a trip of its own unless it has none, or on one kept from before, once its rows are drawn. @param {Blob} blob @param {{ from?: any, fresh?: boolean, store?: any }} [o] */
async function preview(blob, { from = null, fresh = false, store = createMemoryStore() } = {}) {
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  if (!fresh) await createTrip(ws, { title: 'Lake week' });
  setPendingImport([new File([blob], 'ferry.annai.zip')], { archive: true, from });
  const screen = /** @type {any} */ (await renderImport({ store, ws }, { params: {} }));
  for (let i = 0; i < 300 && !/Import/.test(screen.textContent); i++) await new Promise((done) => setTimeout(done, 10));
  const label = (/** @type {RegExp} */ words) => screen.all.find((/** @type {any} */ e) => e.tag === 'label' && words.test(e.textContent));
  /** A tick by its label's words. @param {RegExp} words */
  const box = (words) => label(words)?.all.find((/** @type {any} */ e) => e.tag === 'input');
  return {
    box, label,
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
  const phone = {
    store,
    /** The last import's result. */
    said: '',
    /** What was in Archived each time live mode was told that trips changed. @type {string[][]} */
    told: [],
    /**
     * Opens a file and imports it, My own backup ticked or not; says the two boxes the tick brings, as they stood at Import. going: the box that asks
     * whether they are going on it left on. @param {File} file @param {boolean} tick @param {{ going?: boolean }} [o]
     */
    async take(file, tick, { going = true } = {}) {
      setPendingImport([file], { archive: true });
      const live = { tripsChanged: async () => { phone.told.push((await phone.held()).archived); } };
      const screen = /** @type {any} */ (await renderImport({ store, ws, moveWaiting: async () => {}, live }, { params: {} }));
      const find = (/** @type {(e: any) => boolean} */ is) => screen.all.find(is);
      for (let i = 0; i < 300 && !find((e) => e.tag === 'button' && e.textContent === 'Import'); i++) await new Promise((done) => setTimeout(done, 10));
      const box = (/** @type {RegExp} */ words) => find((e) => e.tag === 'label' && words.test(e.textContent))?.all.find((/** @type {any} */ e) => e.tag === 'input');
      if (!going) box(GOING).checked = false;
      if (tick) {
        box(TICK).checked = true;
        box(TICK).on.change();
      }
      const boxes = [box(MINE_TOO)?.checked, box(SETTINGS)?.checked];
      await find((e) => e.tag === 'button' && e.textContent === 'Import').on.click();
      assert.match(screen.textContent, /Imported\./);
      phone.said = screen.textContent;
      return boxes;
    },
    /** The trips and chats here by title: active as marked imported or not, and how many went to Archived. */
    async held() {
      const { active, archived } = await listTrips(store);
      return { active: active.map((s) => `${s.title}${s.imported ? ' (sent)' : ''}`).sort(), archived: archived.map((s) => s.title).sort() };
    },
  };
  return phone;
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

test('the way back after a forgotten tick, on a new phone: one tick brings the trips back as their own, and only copies nobody has talked in go to Archived', async () => {
  const file = await wholeBackup(['Ferry week', 'Hill week']);
  const phone = await keptPhone();
  await phone.take(file, false);
  assert.deepEqual((await phone.held()).active, ['Ferry week (sent)', 'Hill week (sent)']);
  assert.deepEqual(await phone.take(file, true), [true, true], 'still a phone with no trips of its own');
  assert.deepEqual(await phone.held(), { active: ['Ferry week', 'Hill week'], archived: ['Ferry week', 'Hill week'] });
});

test("one of the copies used meanwhile: it stays, the file's comes beside it, and the phone is one in use", async () => {
  const file = await wholeBackup(['Ferry week', 'Hill week']);
  /** @type {[string, (store: any, id: string) => Promise<unknown>][]} */
  const rows = [
    ['a line said there', (store, id) => record(store, id, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'hello']] })],
    ['a booking of their own added', (store, id) => new Workspace(store).write(id, '/bookings/mine.json', '{}', { author: 'user' })],
    ['a copy the last release brought in, which kept no word of whose its file was', (store, id) => store.tx(['events'], 'readwrite', (/** @type {any} */ t) => t.appendEvent(id, { ts: Date.now(), type: 'import', actor: 'user', data: {} }))],
  ];
  for (const [what, use] of rows) {
    const phone = await keptPhone();
    await phone.take(file, false);
    const hill = /** @type {any} */ ((await listTrips(phone.store)).active.find((s) => s.title === 'Hill week'));
    await use(phone.store, hill.id);
    assert.deepEqual(await phone.take(file, true), [false, false], what);
    assert.deepEqual(await phone.held(), { active: ['Ferry week', 'Hill week', 'Hill week (sent)'], archived: ['Ferry week'] }, what);
    const kept = (await listTrips(phone.store)).active.find((s) => s.id === hill.id);
    assert.ok(kept, `${what}: that copy is still active`);
  }
});

test("a trip of the user's own gives way to no file by default, talked in or not", async () => {
  const file = await wholeBackup(['Ferry week']);
  const phone = await keptPhone();
  await phone.take(file, true);
  await phone.take(file, true);
  assert.deepEqual(await phone.held(), { active: ['Ferry week', 'Ferry week'], archived: [] });
  // One opened from a link with My own backup ticked is as much their own.
  const linked = await keptPhone();
  await importArchive(linked.store, await peekArchive(file), { link: true, mine: true });
  await linked.take(file, true);
  assert.deepEqual(await linked.held(), { active: ['Ferry week', 'Ferry week'], archived: [] });
});

test('many chats are one choice: Replace mine when nobody has talked in any of them, else Add as new ones', async () => {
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

/** The day this many days from today: the screen asks by the real clock. @param {number} n */
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const AHEAD = { start: day(20), end: day(23) };
const OVER = { start: day(-23), end: day(-20) };

/** A backup of everything with these trips, by title, each with its dates (none: a chat); those named are archived. @param {Record<string, { start?: string, end?: string }>} trips @param {string[]} [archived] */
async function backupOf(trips, archived = []) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  /** @type {Record<string, string>} */
  const ids = {};
  for (const [title, dates] of Object.entries(trips)) ids[title] = await createTrip(ws, { title, ...dates });
  for (const title of archived) await setTripStatus(store, ids[title], 'archived');
  const file = async (/** @type {any} */ o) => new File([(await exportArchive(store, { include: PRESETS.backup, app: 'test', ...o })).blob], 'ferry.annai.zip');
  return { all: await file({ kind: 'everything' }), one: (/** @type {string} */ title) => file({ kind: 'trip', scopes: [ids[title]] }) };
}
const PLAIN = { kind: 'trip', include: PRESETS.share, share: { places: false } };

test("someone else's trip ahead asks once whether the user is going on it, on at first; not their own backup, nor a chat or a finished trip, which remind of nothing", async () => {
  const from = { target: 'bt-1', remote: { id: 'r-1' } };
  const all = (await backupOf({ 'Ferry week': AHEAD, 'Hill week': AHEAD, 'Old week': OVER, 'What to pack': {} })).all;
  /** @type {[string, Blob, any, string | null][]} */
  const rows = [
    ['a Share', await fileOf({ ...PLAIN, dates: AHEAD }), null, "I'm going on this trip: remind me of it"],
    ['one on now', await fileOf({ ...PLAIN, dates: { start: day(-3), end: day(3) } }), null, "I'm going on this trip: remind me of it"],
    ['two ahead in one file', all, null, "I'm going on these trips: remind me of them"],
    ['a chat', await fileOf(PLAIN), null, null],
    ['a finished trip', await fileOf({ ...PLAIN, dates: OVER }), null, null],
    ['from their backup place', all, from, null],
    ["from there, not encrypted as this device's are", all, { ...from, encrypts: true }, "I'm going on these trips: remind me of them"],
    ['a backup whose only trip ahead is in Archived', (await backupOf({ 'Ferry week': AHEAD }, ['Ferry week'])).all, null, null],
  ];
  for (const [what, blob, place, words] of rows) {
    const p = await preview(blob, { from: place });
    assert.deepEqual([p.label(GOING)?.textContent ?? null, p.box(GOING)?.checked], [words, words === null ? undefined : true], what);
  }
  // Taken for their own, by either box, it isn't asked: their own backup comes back as it was.
  const p = await preview(all);
  for (const words of [TICK, MINE_TOO]) {
    p.tick(p.box(words), true);
    assert.equal(p.label(GOING).hidden, true, String(words));
    p.tick(p.box(words), false);
    assert.equal(p.label(GOING).hidden, false, String(words));
  }
});

test('going on it, the trip is on the timeline and nothing more is said; only to look at, it is in Archived before live mode hears of it, and the screen says the way back', async () => {
  const file = await fileOf({ ...PLAIN, dates: AHEAD });
  const going = await keptPhone();
  await going.take(file, false);
  assert.deepEqual([await going.held(), going.told], [{ active: ['Ferry week (sent)'], archived: [] }, [[]]]);
  assert.match(going.said, /^.*Imported\.Open Ferry week$/);
  const looking = await keptPhone();
  await looking.take(file, false, { going: false });
  assert.deepEqual([await looking.held(), looking.told], [{ active: [], archived: ['Ferry week'] }, [['Ferry week']]]);
  assert.match(looking.said, /Imported\.It's in Archived, where nothing reminds you of it\. If you're going after all, open it and tap Unarchive\.Open Ferry week$/);
});

test('only to look at, the trip is in Archived in the very write that brings it: a page closed right there leaves nothing reminding', async () => {
  const file = await fileOf({ ...PLAIN, dates: AHEAD });
  const phone = await keptPhone();
  const tx = phone.store.tx.bind(phone.store);
  /** @type {string[] | undefined} */
  let written;
  phone.store.tx = /** @type {any} */ (async (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => {
    const out = await tx(names, mode, fn);
    // The import's one write is the only one of these stores together.
    if (mode === 'readwrite' && names.includes('blobs') && names.includes('secrets')) written ??= (await tx(['scopes'], 'readonly', (t) => t.listScopes())).filter((s) => s.kind === 'trip').map((s) => s.status);
    return out;
  });
  await phone.take(file, false, { going: false });
  assert.deepEqual(written, ['archived']);
});

test('only to look at, what the question was not about stays as it comes in: a finished trip and a chat of the same file', async () => {
  const { all } = await backupOf({ 'Ferry week': AHEAD, 'Hill week': AHEAD, 'Old week': OVER, 'What to pack': {} });
  const phone = await keptPhone();
  await phone.take(all, false, { going: false });
  assert.deepEqual(await phone.held(), { active: ['Old week (sent)', 'What to pack (sent)'], archived: ['Ferry week', 'Hill week'] });
  assert.match(phone.said, /They're in Archived, where nothing reminds you of them\. If you're going on one after all, open it and tap Unarchive\./);
  // My own backup ticked after the other box was unticked: theirs, as it was, and nothing goes to Archived.
  const own = await keptPhone();
  await own.take(all, true, { going: false });
  assert.deepEqual(await own.held(), { active: ['Ferry week', 'Hill week', 'Old week', 'What to pack'], archived: [] });
  assert.doesNotMatch(own.said, /in Archived/);
});

test("a backup of everything brings a trip it has in Archived back archived, whoever's it is; one trip's file brings it in active", async () => {
  const { all, one } = await backupOf({ 'Ferry week': AHEAD, 'Hill week': AHEAD }, ['Hill week']);
  /** @type {[File, boolean, { active: string[], archived: string[] }][]} */
  const rows = [
    [all, true, { active: ['Ferry week'], archived: ['Hill week'] }],
    [await one('Hill week'), true, { active: ['Hill week'], archived: [] }],
    [all, false, { active: ['Ferry week (sent)'], archived: ['Hill week'] }],
  ];
  for (const [file, mine, want] of rows) {
    const phone = await keptPhone();
    await phone.take(file, mine);
    assert.deepEqual(await phone.held(), want);
  }
});

/** A backup of everything of what a phone holds. @param {any} store */
const backupFrom = async (store) => new File([(await exportArchive(store, { kind: 'everything', include: PRESETS.backup, app: 'test' })).blob], 'all.annai.zip');

/** A backup from a phone that holds a trip of its own twice, as "Add as a new one" leaves it; the second copy archived or not. @param {boolean} archived */
async function twice(archived) {
  const phone = await keptPhone();
  const file = await fileOf({ kind: 'trip', include: PRESETS.backup, dates: AHEAD });
  await phone.take(file, true);
  await phone.take(file, true);
  if (archived) await setTripStatus(phone.store, (await listTrips(phone.store)).active[1].id, 'archived');
  return backupFrom(phone.store);
}

test('a trip the backup has in Archived comes in beside the copy here: nothing is asked about it', async () => {
  // A friend's trip on two devices: going on it on the phone, only looked at on the tablet.
  const share = await fileOf({ ...PLAIN, dates: AHEAD });
  const phone = await keptPhone();
  await phone.take(share, false);
  const tablet = await keptPhone();
  await tablet.take(share, false, { going: false });
  await phone.take(await backupFrom(tablet.store), true);
  assert.deepEqual(await phone.held(), { active: ['Ferry week (sent)'], archived: ['Ferry week'] });
});

test('a trip held twice in one backup, the second copy archived: the way back after a forgotten tick leaves it on the timeline', async () => {
  const file = await twice(true);
  const phone = await keptPhone();
  await phone.take(file, false);
  await phone.take(file, true);
  assert.deepEqual((await phone.held()).active, ['Ferry week']);
});

test('a newer file of a trip that is here only in Archived has the box off; with a trip the phone lacks beside it, on', async () => {
  const { all, one } = await backupOf({ 'Ferry week': AHEAD, 'Hill week': AHEAD });
  const looked = await keptPhone();
  await looked.take(await one('Ferry week'), false, { going: false });
  await looked.take(await one('Ferry week'), false); // the box as it comes
  assert.deepEqual(await looked.held(), { active: [], archived: ['Ferry week', 'Ferry week'] });
  await looked.take(all, false);
  assert.deepEqual((await looked.held()).active, ['Ferry week (sent)', 'Hill week (sent)']);
});

test('beside a copy that is here, the choice says which of two would remind: not of a chat or a finished trip, which remind of nothing', async () => {
  const { all } = await backupOf({ 'Ferry week': AHEAD, 'Old week': OVER, 'What to pack': {} });
  const phone = await keptPhone();
  await phone.take(all, false);
  const rows = (await preview(all, { store: phone.store })).rows();
  assert.deepEqual(rows.map((row) => /If you keep both, talk with Shiori in the one you.ll use: annai reminds you by the one you last talked in\./.test(row)), rows.map((row) => row.startsWith('Ferry week')));
  assert.equal(rows.filter((row) => /You already have/.test(row)).length, 3, rows.join('\n'));
  // A phone that has none of them yet has no two copies to choose between.
  assert.doesNotMatch((await preview(all)).rows().join('\n'), /If you keep both/);
});

test('two copies of a trip in one file replace the copy here, never each other', async () => {
  const file = await twice(false);
  const phone = await keptPhone();
  await phone.take(file, false);
  await phone.take(file, true);
  assert.deepEqual((await phone.held()).active, ['Ferry week', 'Ferry week']);
});

test("a third file of a friend's trip takes the second's place: the first, in Archived, doesn't turn the box off", async () => {
  const { one } = await backupOf({ 'Ferry week': AHEAD });
  const phone = await keptPhone();
  for (let i = 0; i < 3; i++) await phone.take(await one('Ferry week'), false);
  assert.deepEqual(await phone.held(), { active: ['Ferry week (sent)'], archived: ['Ferry week', 'Ferry week'] });
});

test('two copies here, one of them used: a newer file comes beside both', async () => {
  const { one } = await backupOf({ 'Ferry week': AHEAD });
  const phone = await keptPhone();
  await phone.take(await one('Ferry week'), false);
  const [first] = (await listTrips(phone.store)).active;
  await new Workspace(phone.store).write(first.id, '/notes/mine.md', 'Bring the tickets.', { author: 'user' });
  await phone.take(await one('Ferry week'), false);
  await phone.take(await one('Ferry week'), false);
  assert.deepEqual(await phone.held(), { active: ['Ferry week (sent)', 'Ferry week (sent)', 'Ferry week (sent)'], archived: [] });
});

test("one trip's file is asked about as any, though its maker has the trip in Archived", async () => {
  const { one } = await backupOf({ 'Ferry week': AHEAD }, ['Ferry week']);
  const phone = await keptPhone();
  await phone.take(await one('Ferry week'), false);
  const p = await preview(await one('Ferry week'), { store: phone.store });
  assert.equal(p.box(GOING)?.checked, true);
  assert.match(p.rows().join('\n'), /You already have "Ferry week"/);
});

test('a phone whose only trip of its own is in Archived is one in use', async () => {
  const file = await wholeBackup(['Ferry week']);
  const phone = await keptPhone();
  const own = await createTrip(new Workspace(phone.store), { title: 'Lake week' });
  await setTripStatus(phone.store, own, 'archived');
  assert.deepEqual(await phone.take(file, true), [false, false]);
});

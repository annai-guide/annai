import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, hear, idleAtOnce } from './agent-kit.js';
import { liveKit, at, iso, MONTEREY, BIXBY } from './live-kit.js';
import { useClock } from './clock.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, lastTalked, linesSaid } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { exportArchive, peekArchive, importArchive, PRESETS } from '../../src/core/archive.js';
import { spentIn, costs } from '../../src/core/agent/budgets.js';
import { filesToRead, undoable } from '../../src/core/handover.js';
import { shioriUndos } from '../../src/core/plan.js';
import { selfTools } from '../../src/core/agent/self-tools.js';
import { tripTools } from '../../src/core/agent/trip-tools.js';
import { utf8 } from '../../src/core/bytes.js';

// Where this phone's own log of a trip begins (scopes.js fileEnd): whoever acts on a trip's log, or shows it as this phone's, reads after it, so what a file's
// maker said, spent, did and was told stays theirs. The user's own backup is read whole. Made-up trips only.

/** The least DOM the two screens touch: home's card and Driving's. */
class Node {}
class El extends Node {
  /** @param {string} tag */
  constructor(tag) {
    super();
    this.tag = tag;
    /** @type {any[]} */ this.children = [];
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
    this.isConnected = true;
    this.scrollTop = 0;
  }
  setAttribute() {}
  addEventListener() {}
  /** @param {...any} cs */
  append(...cs) { this.children.push(...cs); }
  /** @param {...any} cs */
  replaceChildren(...cs) { this.children = cs.filter((c) => c !== null && c !== undefined); }
  /** @param {any} c @param {any} before */
  insertBefore(c, before) { this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, c); }
  remove() {}
  set textContent(v) { this.children = [{ text: String(v) }]; }
  /** @returns {string} */
  get textContent() { return this.children.map((c) => c.text ?? c.textContent ?? '').join(''); }
  querySelectorAll() { return []; }
  querySelector() { return null; }
}
const env = /** @type {any} */ (globalThis);
const was = Object.fromEntries(['Node', 'location', 'document', 'addEventListener', 'removeEventListener', 'requestAnimationFrame'].map((k) => [k, env[k]]));
Object.assign(env, {
  Node, location: { href: 'https://annai.example.test/#/trips', hash: '#/trips' }, addEventListener() {}, removeEventListener() {}, requestAnimationFrame: () => 0,
  document: { createElement: (/** @type {string} */ t) => new El(t), createTextNode: (/** @type {string} */ text) => ({ text }), addEventListener() {}, visibilityState: 'visible' },
});
after(() => {
  for (const [k, v] of Object.entries(was)) if (v === undefined) delete env[k]; else env[k] = v;
});
const { renderTrips } = await import('../../src/ui/screens/trips.js');
const { renderDrive } = await import('../../src/ui/screens/drive.js');

async function device() {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  return { store, ws };
}
/** @param {Blob} blob */
const opened = async (blob) => peekArchive(new Uint8Array(await blob.arrayBuffer()));
/** A home screen's ctx over a device, at a moment before the trip. @param {any} b */
const homeCtx = (b) => ({ store: b.store, ws: b.ws, render() {}, live: { clock: { now: () => at('08:30'), set: () => 0, clear() {} }, tripsRead: Promise.resolve(), passed: () => new Set(), timeZone: () => 'UTC' } });

/** Mia's conversation and trip, as her phone exports them: something for every reader below. */
async function mias() {
  const a = await device();
  const id = await createTrip(a.ws, { title: 'Ferry week', start: '2027-04-02', end: '2027-04-04' });
  await record(a.store, id, { type: 'msg.user', actor: 'user', data: { wake: 'w-1' }, texts: [['text', 'MIA: is the ferry on Sunday?']] });
  await record(a.store, id, { type: 'model.turn', actor: 'shiori', data: { wake: 'w-1', role: 'main', answeredBy: 'A', cost: 5 } });
  await record(a.store, id, { type: 'out.speak', actor: 'shiori', data: { wake: 'w-1' }, texts: [['text', 'MIA SAYS it sails at nine.']] });
  await record(a.store, id, { type: 'turn.end', actor: 'system', data: { wake: 'w-1' } });
  await a.ws.write(id, '/files/ticket.pdf', utf8('a ticket'), { author: 'user', type: 'application/pdf', handover: 'h-1' });
  await a.ws.write(id, '/notes/ferry.md', 'MIA: the ferry sails at nine.', { author: 'shiori', handover: 'h-1' });
  await a.ws.write(id, '/plan/pier.json', { id: 'pier', title: 'Pier' }, { author: 'user' });
  await a.ws.write(id, '/plan/pier.json', { id: 'pier', title: 'MIA pier' }, { author: 'shiori' });
  await record(a.store, id, { type: 'wake', actor: 'system', data: { id: 'w-2', reasons: [{ kind: 'trigger', text: 'MIA: new files', files: ['/files/ticket.pdf'] }] } });
  const { blob } = await exportArchive(a.store, { kind: 'trip', scopes: [id], include: PRESETS.backup, app: 'test' });
  return blob;
}

/** Her trip imported on another device, as the user's own or as hers. @param {boolean} mine */
async function imported(mine) {
  const b = await device();
  const { trips: [id] } = await importArchive(b.store, await opened(await mias()), { mine });
  return { b, id };
}

/** A turn of this phone's in a trip after its import, with the kinds of entry and file the file's maker left. @param {any} b @param {string} id */
async function here(b, id) {
  await record(b.store, id, { type: 'msg.user', actor: 'user', data: { wake: 'w-3' }, texts: [['text', 'and on Monday?']] });
  await record(b.store, id, { type: 'model.turn', actor: 'shiori', data: { wake: 'w-3', role: 'main', answeredBy: 'A', cost: 7 } });
  await record(b.store, id, { type: 'out.speak', actor: 'shiori', data: { wake: 'w-3' }, texts: [['text', 'MIA SAYS on Monday it sails at ten.']] });
  await record(b.store, id, { type: 'turn.end', actor: 'system', data: { wake: 'w-3' } });
  await b.ws.write(id, '/files/map.pdf', utf8('a map'), { author: 'user', type: 'application/pdf', handover: 'h-1' });
  await b.ws.write(id, '/plan/pier.json', { id: 'pier', title: 'Quay' }, { author: 'shiori' });
  await b.ws.write(id, '/notes/monday.md', 'The ferry sails at ten.', { author: 'shiori', handover: 'h-1' });
  await record(b.store, id, { type: 'wake', actor: 'system', data: { id: 'w-4', reasons: [{ kind: 'trigger', text: 'new files', files: ['/files/map.pdf'] }] } });
}

/** What each reader makes of the log: of someone else's file nothing, of the user's own backup what was there, and in someone else's trip after a turn here, what this phone added. @type {[string, (b: any, id: string) => Promise<unknown>, unknown, unknown, unknown][]} */
const READERS = [
  ['Spend per day and Spending', async (b) => (await spentIn(b.store, Date.now(), 'UTC', [Infinity])).sums[0], 0, 5, 7],
  ["the conversation's cost so far", async (b, id) => (await costs(b.store, id)).total, 0, 5, 7],
  ['when they last talked there', async (b, id) => (await lastTalked(b.store, id)) !== null, false, true, true],
  ['the lines that light its card', (b, id) => linesSaid(b.store, id, 80), 0, 1, 1],
  ['the files waiting to be read', (b, id) => filesToRead(b.store, id), [], ['/files/ticket.pdf'], ['/files/map.pdf']],
  ["the Itinerary's Undo", async (b, id) => [...(await shioriUndos(b.ws, id, [{ path: '/plan/pier.json', author: 'shiori' }])).keys()], [], ['/plan/pier.json'], ['/plan/pier.json']],
  ["a hand-over's Undo", (b, id) => undoable(b.store, id, 'h-1'), false, true, true],
  ["home's card of a trip ahead, her last line", async (b) => /MIA SAYS/.test((await renderTrips(homeCtx(b))).textContent), false, true, true],
  ["Driving's latest card", async (b, id) => {
    const screen = await renderDrive({ store: b.store, ws: b.ws, agent: { opening: Promise.resolve(), on: () => () => {} }, live: { play: id, tripsRead: Promise.resolve(), onChange: () => () => {}, passed: () => new Set(), now: () => at('08:30') } });
    await new Promise((done) => setImmediate(done));
    return /MIA SAYS/.test(screen.textContent);
  }, false, true, true],
];

for (const [what, read, theirs, own, added] of READERS) {
  test(`${what}: of someone else's file it takes nothing, of the user's own backup what was there`, async () => {
    for (const [mine, want] of /** @type {const} */ ([[false, theirs], [true, own]])) {
      const { b, id } = await imported(mine);
      assert.deepEqual(await read(b, id), want, mine ? 'their own' : "someone else's");
    }
  });
  test(`${what}: in someone else's trip it takes what this phone added after the file`, async () => {
    const { b, id } = await imported(false);
    await here(b, id);
    assert.deepEqual(await read(b, id), added);
  });
}

test("Trace still shows what a file's wakes cost, which the conversation's cost so far leaves out", async () => {
  const { b, id } = await imported(false);
  const c = await costs(b.store, id);
  assert.deepEqual([c.total, c.byWake.get('w-1')], [0, 5]);
});

test("recall searches the words as they were and quotes them after: a word that begins a line is found, and annai's own label is no line's", async () => {
  const a = await device();
  const id = await createTrip(a.ws, { title: 'Ferry week' });
  await record(a.store, id, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'Tickets\nmorning ferry']] });
  await record(a.store, id, { type: 'out.speak', actor: 'shiori', data: {}, texts: [['text', 'Noted.']] });
  const { blob } = await exportArchive(a.store, { kind: 'trip', scopes: [id], include: PRESETS.backup, app: 'test' });
  const b = await device();
  const { trips: [there] } = await importArchive(b.store, await opened(blob));
  for (const line of ['And now?', 'And then?']) await record(b.store, there, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', line]] });
  const recall = /** @type {any} */ (selfTools(/** @type {any} */ ({ store: b.store, scope: there })).find((x) => x.name === 'recall'));
  assert.match(String(await recall.run({ query: 'morning' })), /^#\d+ in the file: "user: Tickets\\nmorning ferry"$/m);
  assert.match(String(await recall.run({ query: 'file' })), /^Nothing found for "file"/);
});

test("a reminder a file's maker was given is not spent here: the plan's own comes; on one's own backup it has come", async () => {
  const a = await liveKit({ start: at('08:00'), plan: { pier: { title: 'Pier', kind: 'activity', fixed: true, start: { at: iso('09:00'), tz: 'America/Los_Angeles' } } } });
  /** Wakes of the plan's "in 15 min". @param {any} k */
  const came = (k) => k.agent.wakes.filter((/** @type {any} */ w) => /Pier/.test(w.text)).length;
  await a.to(at('08:50'));
  assert.equal(came(a), 1, 'her phone gave it');
  const { blob } = await exportArchive(a.store, { kind: 'trip', scopes: [a.trip], include: PRESETS.backup, app: 'test' });
  for (const [mine, given] of /** @type {const} */ ([[false, 1], [true, 0]])) {
    const k = await liveKit({ start: at('08:10') });
    await k.ws.patch(k.trip, '/trip.json', { start: '2026-12-20', end: '2026-12-22' }, { author: 'user' });
    const { trips: [id] } = await importArchive(k.store, await opened(blob), { mine, now: at('08:10') });
    await record(k.store, id, { type: 'msg.user', actor: 'user', now: at('08:11'), data: {}, texts: [['text', 'hello']] });
    k.agent.opened(id);
    await k.live.tripsChanged();
    await k.settle();
    await k.to(at('08:55'));
    assert.equal(came(k), given, mine ? 'their own' : "someone else's");
  }
});

test("where the user was is never where a file's maker was: going away from there is not theirs to have done", async () => {
  const a = await liveKit({ start: at('08:00') });
  await a.fix(at('08:05'), MONTEREY);
  const { blob } = await exportArchive(a.store, { kind: 'trip', scopes: [a.trip], include: PRESETS.backup, app: 'test' });
  for (const [mine, left] of /** @type {const} */ ([[false, false], [true, true]])) {
    const k = await liveKit({ start: at('08:10') });
    await k.ws.patch(k.trip, '/trip.json', { start: '2026-12-20', end: '2026-12-22' }, { author: 'user' });
    const { trips: [id] } = await importArchive(k.store, await opened(blob), { mine, now: at('08:10') });
    await record(k.store, id, { type: 'msg.user', actor: 'user', now: at('08:11'), data: {}, texts: [['text', 'hello']] });
    k.agent.opened(id);
    await k.live.tripsChanged();
    await k.live.setWatch(id, { when: { type: 'leave', ...MONTEREY, radius: 500 }, fallback: 'You have left the harbour.' });
    await k.restart(); // annai starts again, and looks back from where they were
    await k.fix(at('08:20'), BIXBY);
    await k.to(at('08:30'));
    assert.equal(k.agent.wakes.some((/** @type {any} */ w) => /harbour|moved/.test(w.text)), left, mine ? 'their own' : "someone else's");
  }
});

const choose = (/** @type {'A' | 'B'} */ letter) => ({ toolCalls: [{ name: 'decide', input: { option: letter } }] });

test("the line gate is given only what was said here, never a file's maker's lines", async (t) => {
  useClock(t);
  const a = await device();
  const talk = await createTrip(a.ws, { title: 'Ferry week' });
  await record(a.store, talk, { type: 'msg.user', actor: 'user', data: { wake: 'w-1' }, texts: [['text', 'MIA: is the ferry on Sunday?']] });
  await record(a.store, talk, { type: 'model.turn', actor: 'shiori', data: { wake: 'w-1', role: 'main', answeredBy: 'A' } });
  await record(a.store, talk, { type: 'out.speak', actor: 'shiori', data: { wake: 'w-1' }, texts: [['text', 'MIA SAYS it sails at nine.']] });
  await record(a.store, talk, { type: 'turn.end', actor: 'system', data: { wake: 'w-1' } });
  const { blob } = await exportArchive(a.store, { kind: 'trip', scopes: [talk], include: PRESETS.backup, app: 'test' });
  const speaks = { toolCalls: [{ name: 'speak', input: { text: 'Want tacos?' } }] };
  for (const [mine, has] of /** @type {const} */ ([[false, false], [true, true]])) {
    const k = await agentKit([[speaks, speaks, speaks]], { voice: { decide: [choose('B')], speechIn: ['m-hear'], hears: ['turn the radio down'] } });
    const { trips: [id] } = await importArchive(k.store, await opened(blob), { mine });
    await k.agent.open(id);
    k.agent.send('Lunch?');
    await until(() => k.agent.state.name === 'listening');
    await hear(k, 'where-lunch');
    await idleAtOnce(k);
    const gate = k.requests.find((/** @type {any} */ r) => String(r.system ?? '').startsWith('You make one quick decision'));
    assert.equal(/MIA/.test(gate.messages[0].parts[0].text), has, mine ? 'their own' : "someone else's");
  }
});

test("open_trip takes no line of a file's maker along as the user's", async (t) => {
  useClock(t);
  const a = await device();
  const chat = await createTrip(a.ws, { title: 'Ferry chat' });
  await record(a.store, chat, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', "MIA: let's book it in Kyoto"]] });
  const { blob } = await exportArchive(a.store, { kind: 'trip', scopes: [chat], include: PRESETS.backup, app: 'test' });
  for (const [mine, taken] of /** @type {const} */ ([[false, false], [true, true]])) {
    const k = await agentKit([[{ toolCalls: [{ name: 'sleep', input: {} }] }]], { halves: true });
    k.agent.addLoopTools(tripTools(k.agent));
    const kyoto = await createTrip(k.ws, { title: 'Kyoto', start: '2027-04-01', end: '2027-04-08' });
    const { trips: [id] } = await importArchive(k.store, await opened(blob), { mine });
    await k.agent.open(id);
    await k.agent.idle();
    /** @type {any[]} */
    const asks = [];
    k.agent.on('event', (/** @type {any} */ e) => { if (e.type === 'out.ask' && e.data.own) asks.push(e); });
    const open = /** @type {any} */ (k.agent.kokoro.loopTools().find((/** @type {any} */ x) => x.name === 'open_trip'));
    const out = open.run({ trip: kyoto }, { id: 'c', scope: id, trip: id, signal: new AbortController().signal, model: null, wake: 'w', author: 'shiori' });
    await until(() => asks.length === 1);
    k.agent.answer(asks[0].data.tap, 'Open');
    await out;
    await idleAtOnce(k);
    const there = await k.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(kyoto, { types: ['msg.user', 'wake'] }));
    assert.equal(/MIA/.test(JSON.stringify(there)), taken, mine ? 'their own' : "someone else's");
  }
});

test("read_trip marks as the file's only what its maker said: a line said here since the import is the user's", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'sleep', input: {} }] }]], { halves: true });
  k.agent.addLoopTools(tripTools(k.agent));
  const { trips: [id] } = await importArchive(k.store, await opened(await mias()), { mine: false });
  await record(k.store, id, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'We hated the soba place.']] });
  await record(k.store, k.trip, { type: 'trip.grant', actor: 'user', data: { trip: id } });
  const read = /** @type {any} */ (k.agent.kokoro.loopTools().find((/** @type {any} */ x) => x.name === 'read_trip'));
  const out = String(await read.run({ trip: id }, { id: 'c', scope: k.trip, trip: k.trip, signal: new AbortController().signal, model: null, wake: 'w', author: 'shiori' }));
  assert.match(out, /The file's user: "MIA: is the ferry on Sunday\?"/);
  assert.match(out, /The user: "We hated the soba place\."/);
  assert.match(out, /don't speak of its files, or of the lines marked as the file's, as yours or the user's/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, fakeSensors, at, iso, LA, MONTEREY, BIXBY } from './live-kit.js';
import { agentKit, idleAtOnce } from './agent-kit.js';
import { Live } from '../../src/core/live/live.js';
import { ManualClock } from '../../src/core/live/clock.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, staysStill } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { exportArchive, peekArchive, importArchive, PRESETS } from '../../src/core/archive.js';
import { VoiceAhead } from '../../src/core/voice/ahead.js';

// A trip that came in a file stays still until the traveller uses it here (scopes.js staysStill), as a simulation's trip does outside its run: its dates alone
// put nothing of it in play. The user's own, and trips already on phones, are as they were. Made-up trips only.

/** A file's trip with the plan given, as a plain Share unless as is given. @param {Record<string, any>} plan @param {{ start?: string, end?: string, as?: any }} [o] */
async function file(plan, { start = '2026-11-27', end = '2026-11-28', as = { include: PRESETS.share, share: { places: false } } } = {}) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const id = await createTrip(ws, { title: 'Ferry week', start, end });
  for (const [name, item] of Object.entries(plan)) await ws.write(id, `/plan/${name}.json`, { id: name, ...item }, { author: 'shiori' });
  const { blob } = await exportArchive(store, { kind: 'trip', scopes: [id], app: 'test', ...as });
  return peekArchive(new Uint8Array(await blob.arrayBuffer()));
}

/** A piece to say at 08:40, a fixed item at 09:00 and another at 11:00. */
const PLAN = {
  piece: { title: 'Pier', kind: 'activity', start: { at: iso('08:40'), tz: LA }, piece: 'MIA PIECE: the pier is just ahead.' },
  soon: { title: 'MIA SOON', kind: 'activity', fixed: true, start: { at: iso('09:00'), tz: LA } },
  later: { title: 'MIA LATER', kind: 'activity', fixed: true, start: { at: iso('11:00'), tz: LA } },
};

/** The traveller's phone at 08:30, their own trip weeks off, and the file's brought in at 08:31. @param {Awaited<ReturnType<typeof file>>} opened @param {any} [choices] */
async function phone(opened, choices = {}) {
  const k = await liveKit();
  await k.ws.patch(k.trip, '/trip.json', { start: '2026-12-20', end: '2026-12-22' }, { author: 'user' });
  await k.settle();
  const { trips: [id] } = await importArchive(k.store, opened, { now: at('08:31'), ...choices });
  await k.live.tripsChanged();
  await k.settle();
  return { k, id };
}
/** What live mode did about a trip: said or showed, woke her for, and has at the relay. @param {any} k @param {string} id */
async function heard(k, id) {
  const theirs = (/** @type {any[]} */ list) => list.filter((x) => x.scope === id);
  return {
    said: theirs(k.agent.reminders).length,
    woke: theirs(k.agent.wakes).length,
    relay: (await k.live.reminders())?.filter((/** @type {any} */ r) => r.scope === id).length,
  };
}
/** The traveller's first line in a trip, as annai logs it, the screen then on it. @param {any} k @param {string} id @param {number} now */
async function talk(k, id, now) {
  await record(k.store, id, { type: 'msg.user', actor: 'user', now, data: {}, texts: [['text', 'hello']] });
  k.agent.opened(id);
  await k.settle();
}

test("a sent trip nobody has talked in is not in play: nothing is said, woken or sent to the relay; after a line, its plan is", async () => {
  const { k, id } = await phone(await file(PLAN));
  assert.equal(k.live.play, k.trip, 'the open trip is the one in play, not the sent one for its dates');
  assert.deepEqual(await heard(k, id), { said: 0, woke: 0, relay: 0 });
  await k.to(at('09:00'));
  assert.deepEqual(await heard(k, id), { said: 0, woke: 0, relay: 0 });
  await talk(k, id, at('09:01'));
  assert.equal(k.live.play, id);
  assert.ok(/** @type {number} */ ((await heard(k, id)).relay) > 0, 'the plan ahead of them is at the relay');
  await k.to(at('10:50'));
  assert.ok((await heard(k, id)).woke > 0, 'and reminds');
});

test("the sent trip open on the screen stays still, and its first line starts it there: the plan is read then, not at the next open", async () => {
  const { k, id } = await phone(await file(PLAN, { start: '2026-11-28', end: '2026-11-29' }));
  k.agent.opened(id);
  await k.settle();
  assert.equal(k.live.play, id);
  assert.deepEqual(await heard(k, id), { said: 0, woke: 0, relay: 0 });
  await k.fix(at('08:33'), MONTEREY);
  assert.equal((await k.events(['location'], id)).length, 0, 'opened and looked at, no position goes into it');
  await talk(k, id, at('08:35')); // live hears a line as it hears an open: the rows are read again, no trip changed
  assert.ok(/** @type {number} */ ((await heard(k, id)).relay) > 0);
});

test("the traveller's own positions never go into a sent trip nobody has talked in", async () => {
  const { k, id } = await phone(await file({}));
  await k.fix(at('08:35'), MONTEREY);
  await k.fix(at('09:00'), BIXBY);
  assert.equal((await k.events(['location'], id)).length, 0);
  assert.ok((await k.events(['location'])).length > 0, 'they go into the open trip of their own');
  await talk(k, id, at('09:01'));
  await k.fix(at('09:05'), MONTEREY);
  assert.ok((await k.events(['location'], id)).length > 0, 'and into it once they talk there');
});

test("a sent trip whose days cover the first morning of the traveller's own next trip doesn't keep it from the relay", async () => {
  for (const sent of [false, true]) {
    const k = await liveKit({ start: at('20:00') });
    await k.ws.patch(k.trip, '/trip.json', { start: '2026-11-28', end: '2026-11-30' }, { author: 'user' });
    await k.ws.write(k.trip, '/plan/flight.json', { id: 'flight', title: 'Flight AN 12', kind: 'activity', fixed: true, start: { at: iso('07:00', '2026-11-28'), tz: LA } }, { author: 'user' });
    if (sent) await importArchive(k.store, await file({}, { start: '2026-11-26', end: '2026-12-02' }), { now: at('19:30') });
    k.agent.opened(await k.chat('Packing list')); // a quick chat the evening before
    await k.live.tripsChanged();
    await k.settle();
    const relay = await k.live.reminders();
    assert.ok(relay?.some((/** @type {any} */ r) => r.scope === k.trip && /flight/.test(r.watch)), `${sent ? 'with' : 'without'} the sent trip`);
  }
});

test("none of a sent trip's pieces is made into her voice till somebody talks in it", async () => {
  const many = Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`p${i}`, { title: `Stop ${i}`, kind: 'activity', start: { at: iso('12:30'), tz: LA }, piece: `MIA piece ${i}.` }]));
  const { k, id } = await phone(await file(many));
  /** @type {string[]} */
  const asked = [];
  /** @type {(() => void)[]} */
  const opens = [];
  const voice = new VoiceAhead({
    store: k.store, ws: k.ws, agent: { target: id, on: (/** @type {string} */ _kind, /** @type {() => void} */ fn) => { opens.push(fn); return () => {}; } },
    connection: () => 'wifi', visible: () => true, tz: () => LA, now: () => at('08:32'), lookMs: 1,
    voice: { firstVoice: async () => ({ id: 'v', name: 'v', providerId: 'v', baseUrl: 'https://voice.example.test', sound: {}, extra: [] }), makeAhead: async (/** @type {string} */ words) => { asked.push(words); return { data: new Uint8Array([asked.length]), mediaType: 'audio/mpeg' }; } },
  });
  const looked = async () => {
    for (const fn of opens) fn();
    await new Promise((done) => setTimeout(done, 30));
    await voice.stop();
  };
  await looked();
  assert.equal(asked.length, 0);
  assert.equal(await voice.status(id), null, 'no line of clips to keep on the Offline pack panel');
  await record(k.store, id, { type: 'msg.user', actor: 'user', now: at('08:33'), data: {}, texts: [['text', 'hello']] });
  await looked();
  assert.ok(asked.length > 0);
  assert.ok(await voice.status(id));
  voice.dispose();
});

test("trips of the traveller's own, of a simulation and already on phones are in play as they were", async () => {
  // Their own backup, the same file they could leave unticked.
  const own = await phone(await file({ soon: PLAN.soon }, { as: { include: PRESETS.backup } }), { mine: true });
  await own.k.to(at('08:50'));
  assert.ok((await heard(own.k, own.id)).woke > 0, "their own reminds with nothing said here");
  // Imported by an annai that didn't ask whose a file was: marked imported, its entry silent about whose it is, never talked in.
  const k = await liveKit();
  await k.ws.patch(k.trip, '/trip.json', { start: '2026-12-20', end: '2026-12-22' }, { author: 'user' });
  const old = await createTrip(k.ws, { title: 'Ferry week', start: '2026-11-27', end: '2026-11-28' });
  await k.ws.write(old, '/plan/soon.json', { id: 'soon', ...PLAN.soon }, { author: 'user' });
  await record(k.store, old, { type: 'import', actor: 'user', data: { kind: 'trip' } });
  await k.store.tx(['scopes'], 'readwrite', async (t) => t.putScope({ .../** @type {any} */ (await t.getScope(old)), imported: true }));
  await k.live.tripsChanged();
  await k.settle();
  await k.to(at('08:50'));
  assert.ok((await heard(k, old)).woke > 0, 'one already on a phone reminds');
  // A simulation's trip stays still outside its run, talked in or not.
  const sim = await liveKit();
  await sim.ws.patch(sim.trip, '/trip.json', { simulation: true }, { author: 'user' });
  await sim.ws.write(sim.trip, '/plan/soon.json', { id: 'soon', ...PLAN.soon }, { author: 'user' });
  await talk(sim, sim.trip, at('08:31'));
  await sim.to(at('08:50'));
  assert.equal((await heard(sim, sim.trip)).woke, 0);
});

test('GPS turned on in a sent trip ends its stillness: her watches, its plan and the relay work there', async () => {
  const clock = new ManualClock(at('08:30'));
  const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
  const k = await agentKit([[sleep, sleep, sleep, sleep, sleep, sleep]], { agent: { now: clock.now, timeZone: () => LA } });
  const sensors = fakeSensors(k.registry);
  const live = new Live({ store: k.store, ws: k.ws, registry: k.registry, agent: k.agent, clock, timeZone: () => LA });
  await live.start();
  const settle = async () => { await live.settled(); await idleAtOnce(k); await live.settled(); };
  const { trips: [id] } = await importArchive(k.store, await file(PLAN), { now: at('08:31') });
  await live.tripsChanged();
  await k.agent.open(id);
  await settle();
  const log = (/** @type {string} */ type) => k.store.tx(['events'], 'readonly', (t) => t.listEvents(id, { types: [type] }));
  const relay = async () => (await live.reminders())?.filter((/** @type {any} */ r) => r.scope === id).length ?? 0;
  assert.equal(await relay(), 0, 'opened only');
  await live.setLive(true); // the wake the switch starts is what annai logs in the open trip
  await settle();
  assert.ok((await relay()) > 0, 'the plan ahead of them is at the relay');
  await clock.advanceTo(at('08:35'), settle);
  sensors.fix({ ...MONTEREY, accuracy: 8, speed: 0 });
  await settle();
  assert.ok((await log('location')).length > 0, 'their position goes into it');
  const mine = await live.setWatch(id, { when: { type: 'time', at: iso('09:30') }, fallback: 'Time.' });
  await clock.advanceTo(at('10:50'), settle);
  const fired = (await log('trigger.fired')).map((e) => String(e.data.watch));
  assert.ok(fired.includes(mine.id), 'her watch fired there');
  assert.ok(fired.some((w) => w.startsWith('plan:')), 'and the plan reminded');
  live.dispose();
});

test('a file of theirs added to a sent trip ends its stillness, one annai writes there does not', async () => {
  for (const open of [false, true]) {
    const { k, id } = await phone(await file(PLAN));
    if (open) k.agent.opened(id);
    await k.settle();
    await k.ws.write(id, '/names.json', '{}', { author: 'system' });
    await k.settle();
    assert.deepEqual(await heard(k, id), { said: 0, woke: 0, relay: 0 }, 'annai wrote, nobody used it');
    await k.ws.write(id, '/notes/ticket.md', 'mine', { author: 'user' });
    await k.settle();
    assert.ok(/** @type {number} */ ((await heard(k, id)).relay) > 0, `the plan ahead is at the relay (${open ? 'open' : 'not open'})`);
    await k.to(at('10:50'));
    assert.ok((await heard(k, id)).woke > 0, `and reminds (${open ? 'open' : 'not open'})`);
  }
});

test("what counts as use: a place walked and GPS turned on do, a line set aside and annai's own work don't", async () => {
  /** @type {[string, boolean, Record<string, any>][]} */
  const entries = [
    ['a line set aside', true, { type: 'heard', actor: 'user', data: { dismissed: true } }],
    ["annai's own wake of her", true, { type: 'wake', actor: 'system', data: { reasons: [{ kind: 'restart' }] } }],
    ["annai's own write", true, { type: 'file.write', actor: 'system', data: { path: '/names.json' } }],
    ['a place walked', false, { type: 'location', actor: 'system', data: { lat: 1, lng: 2 } }],
    ['GPS turned on', false, { type: 'wake', actor: 'system', data: { reasons: [{ kind: 'live' }] } }],
    ['a file deleted', false, { type: 'file.delete', actor: 'user', data: { path: '/notes/x.md' } }],
  ];
  for (const [what, still, entry] of entries) {
    const { k, id } = await phone(await file({}));
    await k.store.tx(['events'], 'readwrite', (t) => t.appendEvent(id, /** @type {any} */ ({ ts: at('08:35'), ...entry })));
    const rec = await k.store.tx(['scopes'], 'readonly', (t) => t.getScope(id));
    assert.equal(await staysStill(k.store, /** @type {any} */ (rec)), still, what);
  }
});

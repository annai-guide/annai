import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, at, iso, LA, MONTEREY, BIXBY } from './live-kit.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, setTripStatus } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { exportArchive, peekArchive, importArchive, PRESETS } from '../../src/core/archive.js';
import { VoiceAhead } from '../../src/core/voice/ahead.js';
import { watchTools } from '../../src/core/live/watch-tools.js';

// A trip that came in someone else's file (spec §12.3): the import screen asks once whether the user is going on it (import-own.test.js). Going, it works from
// Import as one of their own; only to look at, it is in Archived, where nothing of it reminds, whatever is asked there, till Unarchive. Made-up trips only.

/** A piece to say at 08:40, two fixed items today and a flight the next morning. */
const PLAN = {
  piece: { title: 'Pier', kind: 'activity', start: { at: iso('08:40'), tz: LA }, piece: 'The pier is just ahead.' },
  soon: { title: 'Ferry out', kind: 'activity', fixed: true, start: { at: iso('09:00'), tz: LA } },
  later: { title: 'Lunch', kind: 'activity', fixed: true, start: { at: iso('11:00'), tz: LA } },
  flight: { title: 'Flight AN 12', kind: 'activity', fixed: true, start: { at: iso('07:00', '2026-11-28'), tz: LA } },
};

/** A friend's plain Share, opened. @param {Record<string, any>} plan @param {{ start?: string, end?: string }} [o] */
async function share(plan, { start = '2026-11-27', end = '2026-11-28' } = {}) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const id = await createTrip(ws, { title: 'Ferry week', start, end });
  for (const [name, item] of Object.entries(plan)) await ws.write(id, `/plan/${name}.json`, { id: name, ...item }, { author: 'shiori' });
  const { blob } = await exportArchive(store, { kind: 'trip', scopes: [id], app: 'test', include: PRESETS.share, share: { places: false } });
  return peekArchive(new Uint8Array(await blob.arrayBuffer()));
}

/** Brings the Share in as the import screen does: with the tick left on, or off. @param {any} k @param {any} opened @param {{ going: boolean, now: number }} o */
async function bring(k, opened, { going, now }) {
  const looking = going ? [] : opened.manifest.scopes.filter((/** @type {any} */ s) => s.record.kind === 'trip').map((/** @type {any} */ s) => s.record.id);
  const { trips: [id] } = await importArchive(k.store, opened, { now, looking });
  await k.live.tripsChanged();
  await k.settle();
  return id;
}
/** The user's phone at 08:30, their own trip weeks off, and the friend's Share brought in at 08:31. @param {any} opened @param {boolean} going */
async function phone(opened, going) {
  const k = await liveKit();
  await k.ws.patch(k.trip, '/trip.json', { start: '2026-12-20', end: '2026-12-22' }, { author: 'user' });
  await k.settle();
  return { k, id: await bring(k, opened, { going, now: at('08:31') }) };
}
/** What live mode did about a trip: said or showed, woke her for, and has at the relay. @param {any} k @param {string} id */
async function heard(k, id) {
  const theirs = (/** @type {any[]} */ list) => list.filter((x) => x.scope === id);
  return { said: theirs(k.agent.reminders).length, woke: theirs(k.agent.wakes).length, relay: theirs((await k.live.reminders()) ?? []).map((r) => r.watch) };
}
const QUIET = { said: 0, woke: 0, relay: [] };
/** A question asked in a trip, as annai logs it, the screen on it. @param {any} k @param {string} id @param {number} now */
async function ask(k, id, now) {
  await record(k.store, id, { type: 'msg.user', actor: 'user', now, data: {}, texts: [['text', 'What is that ferry like?']] });
  k.agent.opened(id);
  await k.settle();
}
/** Unarchive, as Details does it. @param {any} k @param {string} id */
async function unarchive(k, id) {
  await setTripStatus(k.store, id, 'active');
  await k.live.tripsChanged();
  await k.settle();
}

test("a friend's trip the user is going on works from Import, with nothing said or opened there: the next morning's flight is at the relay, the plan reminds, and the way goes into it", async () => {
  const { k, id } = await phone(await share(PLAN), true);
  assert.equal(k.live.play, id, 'its days are on, so it is the trip in play');
  assert.ok((await heard(k, id)).relay.some((/** @type {string} */ w) => /flight/.test(w)), JSON.stringify(await heard(k, id)));
  await k.fix(at('08:35'), MONTEREY);
  await k.fix(at('09:00'), BIXBY);
  assert.ok((await k.events(['location'], id)).length > 0);
  await k.to(at('10:50'));
  const { said, woke } = await heard(k, id);
  assert.ok(said > 0 && woke > 0, `said ${said}, woke ${woke}`);
});

test("one only to look at reminds of nothing, a question asked there or not; Unarchive starts it", async () => {
  const { k, id } = await phone(await share(PLAN), false);
  assert.equal(k.live.play, k.trip, "the user's own open trip is the one in play");
  assert.deepEqual(await heard(k, id), QUIET);
  await k.fix(at('08:35'), MONTEREY);
  await k.to(at('08:45'));
  assert.equal((await k.events(['location'], id)).length, 0);
  assert.deepEqual(await heard(k, id), QUIET);
  await ask(k, id, at('08:46'));
  assert.deepEqual(await heard(k, id), QUIET);
  await k.to(at('10:30'));
  assert.deepEqual(await heard(k, id), QUIET);
  await unarchive(k, id);
  assert.ok((await heard(k, id)).relay.some((/** @type {string} */ w) => /flight/.test(w)));
  await k.to(at('10:50'));
  assert.ok((await heard(k, id)).woke > 0);
});

test("one only to look at makes none of her voice ahead, a question asked there or not; Unarchive lets it", async () => {
  const many = Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`p${i}`, { title: `Stop ${i}`, kind: 'activity', start: { at: iso('12:30'), tz: LA }, piece: `Piece ${i}.` }]));
  const { k, id } = await phone(await share(many), false);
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
  await ask(k, id, at('08:33'));
  await looked();
  assert.equal(asked.length, 0);
  assert.equal(await voice.status(id), null, 'no line of clips to keep on the Offline pack panel');
  await unarchive(k, id);
  assert.ok(await voice.status(id));
  for (const fn of opens) fn();
  for (let i = 0; i < 500 && !asked.length; i++) await new Promise((done) => setTimeout(done, 10)); // as long as a busy machine takes
  assert.ok(asked.length > 0);
  await voice.stop();
  voice.dispose();
});

test("the first morning of the user's own next trip stays at the relay beside a friend's trip only to look at, whose days cover it", async () => {
  /** @type {Record<string, boolean>} */
  const got = {};
  for (const sent of ['none', 'to look at', 'going']) {
    const k = await liveKit({ start: at('20:00') });
    await k.ws.patch(k.trip, '/trip.json', { start: '2026-11-28', end: '2026-11-30' }, { author: 'user' });
    await k.ws.write(k.trip, '/plan/own.json', { id: 'own', title: 'Own flight', kind: 'activity', fixed: true, start: { at: iso('07:00', '2026-11-28'), tz: LA } }, { author: 'user' });
    k.agent.opened(await k.chat('Packing list')); // a quick chat the evening before
    await k.settle();
    if (sent !== 'none') await bring(k, await share({}, { start: '2026-11-26', end: '2026-12-02' }), { going: sent === 'going', now: at('19:30') });
    got[sent] = Boolean((await k.live.reminders())?.some((/** @type {any} */ r) => r.scope === k.trip && /own/.test(r.watch)));
  }
  assert.deepEqual(got, { none: true, 'to look at': true, going: false }, 'one they are going on has the evening, as another trip of their own on those days has');
});

test('beside a newer file, a line said in the copy they use brings its own flight back', async () => {
  const { k, id } = await phone(await share({ soon: PLAN.soon }), true);
  await k.ws.write(id, '/plan/home.json', { id: 'home', title: 'Flight home', kind: 'activity', fixed: true, start: { at: iso('18:00', '2026-11-28'), tz: LA } }, { author: 'user' });
  const newer = await bring(k, await share({ soon: PLAN.soon }), { going: true, now: at('08:35') });
  const flight = async () => [k.live.play, (await heard(k, id)).relay.some((/** @type {string} */ w) => /home/.test(w))];
  await ask(k, newer, at('08:36'));
  assert.deepEqual(await flight(), [newer, false]);
  await ask(k, id, at('08:40'));
  assert.deepEqual(await flight(), [id, true]);
});

test('a reminder she sets in an archived trip is said to wait for Unarchive, and then it comes', async () => {
  const { k, id } = await phone(await share({}), false);
  const [set] = watchTools(k.live);
  const ten = { when: { type: 'time', at: iso('10:00') }, fallback: 'Time for the ferry.' };
  const said = await set.run(ten, /** @type {any} */ ({ scope: id }));
  assert.match(String(said), /^Set w-\S+: .*\. This conversation is archived, so nothing in it reminds, its plan included: this waits until the user taps Unarchive in its Details\. Tell them\. Now: /);
  assert.doesNotMatch(String(await set.run(ten, /** @type {any} */ ({ scope: k.trip }))), /archived/);
  await k.to(at('10:01'));
  const fired = async () => (await k.events(['trigger.fired'], id)).length;
  assert.equal(await fired(), 0);
  await unarchive(k, id);
  assert.equal(await fired(), 1);
});

test('what she set in an archived trip is listed and cancelled there, and does not come at Unarchive', async () => {
  const { k, id } = await phone(await share({}), false);
  const tools = Object.fromEntries(watchTools(k.live).map((t) => [t.name, t]));
  const call = /** @type {any} */ ({ scope: id });
  for (const time of ['10:00', '10:30']) await tools.watch_set.run({ when: { type: 'time', at: iso(time) }, fallback: 'Time for the ferry.' }, call);
  await k.settle();
  const listed = async () => String(await tools.watch_list.run({}, call)).match(/^w-[^\t]+/gm) ?? [];
  const both = await listed();
  assert.equal(both.length, 2);
  await tools.watch_cancel.run({ id: both[0] }, call);
  assert.deepEqual(await listed(), [both[1]]);
  await tools.watch_cancel.run({ id: both[1] }, call);
  assert.deepEqual(await listed(), []);
  await unarchive(k, id);
  await k.to(at('10:31'));
  assert.equal((await k.events(['trigger.fired'], id)).length, 0);
});

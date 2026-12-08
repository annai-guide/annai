import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceAhead, wantedAhead, aheadKey, AHEAD_DIR, AHEAD_FORMAT } from '../../src/core/voice/ahead.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { StorageFullError } from '../../src/core/errors.js';
import { SYS_SETTINGS, recordBackup, backupState } from '../../src/core/scopes.js';
import { setWords, key } from '../../src/core/l10n.js';
import { packTrip, fakeAgent } from './pack-kit.js';
import { useClock } from './clock.js';

// Plan ahead, part 5: her voice made ahead (docs/superpowers/specs/2026-12-07-plan-ahead-5-clips-design.md, §2). Made-up places.
const LA = 'America/Los_Angeles';
/** 08:00 on the day, where the trip is. */
const NOW = Date.parse('2026-04-02T08:00:00-07:00');
const KESTREL = { name: 'Kestrel Bridge', lat: 36.35, lng: -121.9 };
const DINER = { name: 'Cliffside Diner', lat: 36.2, lng: -121.8 };
const SPOT = 'Coming up is Kestrel Bridge, the long white arch over the gorge. Look left as you cross.';
const MEAL = 'Ask for the window seats; the chowder is the thing here.';
const SUN = 'In ten minutes the sun sets behind the point.';
/** @param {string} hhmm @param {string} [day] */
const on = (hhmm, day = '2026-04-02') => ({ at: `${day}T${hhmm}`, tz: LA });
const PLAN = {
  '/plan/diner.json': { id: 'diner', title: 'Lunch at Cliffside Diner', fixed: true, start: on('12:00'), place: DINER, piece: MEAL, notes: '  Park behind the diner.  ' },
  '/plan/kestrel.json': { id: 'kestrel', title: 'Kestrel Bridge', kind: 'spot', fixed: false, start: on('09:20'), place: KESTREL, piece: `  ${SPOT}  ` },
  '/plan/sunset.json': { id: 'sunset', title: 'Sunset', fixed: true, start: on('17:10'), piece: SUN },
};
/** What annai says at each, soonest first: the spot's piece, the stop's piece then its notes, the time piece. */
const SAID = [SPOT, `${MEAL} Park behind the diner.`, SUN];
const FIRST = { id: 'm-say', name: 'Say', providerId: 'voice', baseUrl: 'https://voice.example/v1', sound: { format: 'auto', style: 'warm' }, extra: [{}, {}] };

/**
 * A voice for the run: Speech out's first voice (null: none that can speak now, as with the phone's own first), the plugins' start (llm.ready),
 * and its making, which takes makeMs and answers fail(text)'s error when it gives one.
 * @param {{ first?: any, makeMs?: number, fail?: (text: string, n: number) => unknown, abortable?: boolean }} [o]
 */
function fakeVoice({ first = FIRST, makeMs = 10, fail = () => null, abortable = false } = {}) {
  const v = {
    first,
    /** @type {{ ready?: Promise<unknown> } | undefined} */
    llm: undefined,
    /** @type {string[]} */
    asked: [],
    /** When each was asked (the clock's ms). @type {number[]} */
    at: [],
    /** How many makings were in flight at once, at most. */
    most: 0,
    flying: 0,
    async firstVoice() { return v.first; },
    /** @param {string} text @param {{ voice: any, signal: AbortSignal }} o */
    async makeAhead(text, { voice, signal }) {
      v.asked.push(text);
      v.at.push(Date.now());
      v.most = Math.max(v.most, ++v.flying);
      try {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, makeMs);
          if (abortable) signal.addEventListener('abort', () => { clearTimeout(t); reject(new ProviderError('cancelled', 'Stopped.')); }, { once: true });
        });
        const e = fail(text, v.asked.filter((x) => x === text).length);
        if (e) throw e;
        return { data: new TextEncoder().encode(`${voice.id}:${text}`), mediaType: 'audio/mpeg' };
      } finally {
        v.flying--;
      }
    },
  };
  return v;
}

/** @param {{ plan?: Record<string, any>, connection?: string, voice?: Parameters<typeof fakeVoice>[0], now?: number }} [o] */
async function kit(o = {}) {
  const t = await packTrip(o.plan ?? PLAN);
  const agent = fakeAgent(t.trip);
  let connection = o.connection ?? 'wifi';
  let visible = true;
  const voice = fakeVoice(o.voice);
  const holds = { runs: 0, now: 0 };
  const ahead = new VoiceAhead({
    store: t.store, ws: t.ws, agent, voice, connection: () => connection, visible: () => visible, tz: () => 'Europe/Berlin', now: () => o.now ?? NOW,
    hold: async (job) => {
      holds.runs++;
      holds.now++;
      try {
        return await job;
      } finally {
        holds.now--;
      }
    },
  });
  // The screen's hold as each clip is made (it must be held while the run makes them, not only taken and let go).
  /** @type {number[]} */
  const during = [];
  const make = voice.makeAhead;
  voice.makeAhead = async (text, m) => {
    try {
      return await make(text, m);
    } finally {
      during.push(holds.now);
    }
  };
  /** The kept clips' paths. */
  const kept = async () => (await t.ws.list(t.trip, AHEAD_DIR)).map((/** @type {any} */ f) => f.path).sort();
  /** The paths the plan wants now. */
  const wanted = async () => (await wantedAhead({ ws: t.ws, store: t.store, scope: t.trip, first: voice.first, now: o.now ?? NOW, tz: 'Europe/Berlin' })).map((w) => w.path);
  /** The trip's log. @param {string[]} [types] */
  const log = (types) => t.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(t.trip, types ? { types } : {}));
  return { ...t, agent, voice, ahead, holds, during, kept, wanted, log, set: (/** @type {{ connection?: string, visible?: boolean }} */ s) => { connection = s.connection ?? connection; visible = s.visible ?? visible; } };
}

/** Waits on the test's clock until ok, at most ms of it. @param {() => boolean | Promise<boolean>} ok */
async function until(ok, ms = 60_000) {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}
const pass = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/**
 * Every failure of a making but the provider refusing its piece: each kind the spec's failure list names (§2.1, "Anything else"), the address's
 * (blocked, redirect) with them, and a plugin's own error.
 */
const MISSES = [
  ...['timeout', 'server', 'overloaded', 'rate', 'credit', 'auth', 'not-found', 'plugin', 'type-missing', 'network', 'unreachable', 'blocked', 'redirect']
    .map((k) => new ProviderError(/** @type {any} */ (k), 'Failed.')),
  new TypeError('A plugin failed.'),
];
const kindOf = (/** @type {unknown} */ e) => (e instanceof ProviderError ? e.kind : 'a plugin\'s own');

test('aheadKey: the same words and voice give the same key, whatever order its settings were saved in; other words, another voice, provider model or address, any of its sound or of its Extra request fields give another (part 5, §2.2)', async () => {
  const k = await aheadKey(FIRST, SUN);
  // Pinned: what is hashed, or how, changing renames every kept clip (and AHEAD_FORMAT is bumped with a change to how a clip is made). The
  // SHA-256 of [1,"m-say","voice","https://voice.example/v1",{"format":"auto","style":"warm"},[{},{}],"In ten minutes the sun sets behind the point."].
  assert.equal(k, '1e6bcfe689bd758ee3c9a7e8004221bd8789e9c46897b937cbc38e9b571f4a7a');
  assert.equal(await aheadKey({ ...FIRST, sound: { style: 'warm', format: 'auto' } }, SUN), k, 'its sound saved in another order');
  const nested = await aheadKey({ ...FIRST, extra: [{ audio: { rate: 24000, bits: 16 } }, { voice: null }] }, SUN);
  assert.equal(await aheadKey({ ...FIRST, extra: [{ audio: { bits: 16, rate: 24000 } }, { voice: null }] }, SUN), nested, 'a field inside a field, in another order');
  const others = await Promise.all([
    aheadKey(FIRST, `${SUN} `), aheadKey({ ...FIRST, id: 'm-other' }, SUN), aheadKey({ ...FIRST, providerId: 'voice-2' }, SUN),
    aheadKey({ ...FIRST, baseUrl: 'https://other.example/v1' }, SUN),
    aheadKey({ ...FIRST, sound: { ...FIRST.sound, style: 'bright' } }, SUN), aheadKey({ ...FIRST, sound: { ...FIRST.sound, speed: 1.1 } }, SUN),
    aheadKey({ ...FIRST, sound: { ...FIRST.sound, quality: 'phone' } }, SUN),
    // A voice set in Extra request fields, the ability's or the model's (merged over the request's body); any value, as the key takes what it is given.
    aheadKey({ ...FIRST, extra: [{ voice: 'nova' }, {}] }, SUN), aheadKey({ ...FIRST, extra: [{}, { voice: 'nova' }] }, SUN),
    aheadKey({ ...FIRST, extra: [{}, { voice: null }] }, SUN), aheadKey({ ...FIRST, extra: [{}, { speed: 1.5 }] }, SUN), Promise.resolve(nested),
  ]);
  assert.equal(new Set([k, ...others]).size, others.length + 1);
  assert.equal(AHEAD_FORMAT, 1);
  assert.equal(AHEAD_DIR, '/offline/voice/');
});

test('wantedAhead: one clip per piece annai says by itself, from today on in the item\'s own zone, the ones still to come first, soonest first, then those whose window closed today; an arrival\'s words are its piece then its notes, trimmed (part 5, §2.1, §2.2)', async () => {
  const t = await kit({
    plan: {
      ...PLAN,
      // 00:30 on the day in its own zone (Tokyo): already the day after LA's 08:00 there, so today in its zone, wanted; the device is in Berlin.
      '/plan/tokyo.json': { id: 'tokyo', title: 'Tokyo', start: { at: '2026-04-03T00:30', tz: 'Asia/Tokyo' }, piece: 'Tokyo at midnight.' },
      '/plan/yesterday.json': { id: 'yesterday', title: 'Yesterday', start: on('18:00', '2026-04-01'), piece: 'Gone by.' },
      // Its window closed (the plan watches': a time's piece 3 hours after its start, at 07:30): said again only by Say it, so kept after the
      // ones still to come; as is a stop whose end (07:30) has passed.
      '/plan/dawn.json': { id: 'dawn', title: 'Dawn', start: on('04:30'), piece: 'Dawn at the harbour.' },
      '/plan/pier.json': { id: 'pier', title: 'Pier', start: on('06:30'), end: on('07:30'), place: KESTREL, piece: 'The pier at low tide.' },
      // Still to come at 08:00: a stop at 07:00 the traveller is late for (its arrival is said until 3 hours after its start, having no end), and a
      // time's piece at 06:00 (until 09:00; its end at 06:30 doesn't close a time's window).
      '/plan/breakfast.json': { id: 'breakfast', title: 'Breakfast', start: on('07:00'), place: DINER, piece: 'Breakfast by the water.' },
      '/plan/tide.json': { id: 'tide', title: 'Tide', start: on('06:00'), end: on('06:30'), piece: 'The tide turns now.' },
      '/plan/someday.json': { id: 'someday', title: 'Someday', piece: 'No time yet.' },
      '/plan/beach.json': { id: 'beach', title: 'Beach', kind: 'all-day', start: on('00:00'), place: KESTREL, piece: 'A day at the beach.' },
      '/plan/bare.json': { id: 'bare', title: 'Bare', start: on('10:00'), place: DINER },
      // Another place's piece is never kept (Q-CN 4, chief's decision C561); the item's own is.
      '/plan/lunch.json': { id: 'lunch', title: 'Lunch', start: on('13:00', '2026-04-03'), place: DINER, piece: 'Tomorrow\'s lunch.', alternatives: [{ title: 'Harbour Grill', place: KESTREL, piece: 'The grill\'s own piece.' }] },
    },
  });
  const w = await wantedAhead({ ws: t.ws, store: t.store, scope: t.trip, first: FIRST, now: NOW, tz: 'Europe/Berlin' });
  assert.deepEqual(w.map((x) => x.text), ['The tide turns now.', 'Breakfast by the water.', 'Tokyo at midnight.', ...SAID, 'Tomorrow\'s lunch.', 'Dawn at the harbour.', 'The pier at low tide.']);
  for (const x of w) assert.equal(x.path, AHEAD_DIR + (await aheadKey(FIRST, x.text)));
  // The next day, today's are passed.
  const next = await wantedAhead({ ws: t.ws, store: t.store, scope: t.trip, first: FIRST, now: NOW + 86_400_000, tz: 'Europe/Berlin' });
  assert.deepEqual(next.map((x) => x.text), ['Tomorrow\'s lunch.']);
});

test("wantedAhead takes each piece's window from the plan's watches: a stay's check-in piece is still to come until its booking's check-out, wanted past midnight, and gone after it (part 5, §2.1)", async () => {
  const INN = 'Gull Inn sits above the harbour; the lights of the boats come on at dusk.';
  const WALK = 'The bluff path starts behind the inn.';
  const t = await kit({
    plan: {
      // A stay with no end of its own: its arrival is said until the booking's check-out (plan-watches.js), not only 3 hours past check-in.
      '/plan/inn.json': { id: 'inn', title: 'Check in: Gull Inn', kind: 'lodging', fixed: true, start: on('15:00'), place: DINER, booking: '/trip/bookings/inn.json', piece: INN },
      '/plan/walk.json': { id: 'walk', title: 'Morning walk', start: on('09:00', '2026-04-03'), place: KESTREL, piece: WALK },
    },
  });
  await t.ws.write(t.trip, '/bookings/inn.json', { id: 'inn', kind: 'lodging', status: 'confirmed', source: '/files/inn.pdf', title: 'Gull Inn', start: on('15:00'), end: on('11:00', '2026-04-03') }, { author: 'user' });
  const texts = async (/** @type {string} */ at, /** @type {string} */ day) => (await wantedAhead({ ws: t.ws, store: t.store, scope: t.trip, first: FIRST, now: Date.parse(`${day}T${at}:00-07:00`), tz: LA })).map((w) => w.text);
  // 19:00, four hours after check-in, not arrived yet: its window is still open, so it is wanted, and it comes first by its time.
  assert.deepEqual(await texts('19:00', '2026-04-02'), [INN, WALK]);
  // 00:30 the next day, still not arrived: its day has passed, but its window hasn't, so it is still wanted.
  assert.deepEqual(await texts('00:30', '2026-04-03'), [INN, WALK]);
  // Past the check-out: gone; the walk's window closed at 12:00, today, so it is still wanted, as one passed.
  assert.deepEqual(await texts('12:30', '2026-04-03'), [WALK]);
});

test('wantedAhead blanks a stored key as Agent.remind\'s card does, so the words sent to the voice never hold one (part 5, §2.2)', async () => {
  const t = await kit({ plan: { '/plan/sunset.json': { ...PLAN['/plan/sunset.json'], piece: 'Your code is sk-test-AAAABBBBCCCCDDDDEEEEFFFF1234.' } } });
  await t.store.tx(['secrets'], 'readwrite', (/** @type {any} */ x) => x.putSecret('provider:x', 'sk-test-AAAABBBBCCCCDDDDEEEEFFFF1234'));
  const [w] = await wantedAhead({ ws: t.ws, store: t.store, scope: t.trip, first: FIRST, now: NOW, tz: LA });
  assert.ok(!w.text.includes('AAAABBBB'), w.text);
});

test('a write of a plan file, /trip.json or a Speech out record starts a run 2 s later; its own clips start none; it makes the missing soonest first, one at a time, each written under its key with its type, and the screen held while it makes them (part 5, §2.1)', async (t) => {
  useClock(t);
  const k = await kit();
  const at = Date.now();
  await k.ws.write(k.trip, '/plan/sunset.json', { ...PLAN['/plan/sunset.json'], title: 'Sunset at the point' }, { author: 'user' });
  await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
  assert.equal(k.voice.at[0] - at, 2000, 'a look 2 s after the write');
  assert.deepEqual(k.voice.asked, SAID, 'soonest first, the stop\'s with its notes');
  assert.equal(k.voice.most, 1, 'one at a time');
  assert.deepEqual(await k.kept(), [...(await k.wanted())].sort());
  const one = await k.ws.read(k.trip, (await k.wanted())[0]);
  assert.equal(one?.entry.type, 'audio/mpeg');
  assert.equal(new TextDecoder().decode(one?.bytes), `m-say:${SPOT}`);
  assert.equal(k.holds.runs, 1);
  assert.deepEqual(k.during, [1, 1, 1], 'held while each clip is made');
  assert.equal(k.holds.now, 0, 'let go at its end');
  // Its own writes start nothing; nor does a write in another conversation.
  await pass(10_000);
  assert.equal(k.voice.asked.length, 3);
  // /trip.json and a Speech out record look too: with nothing to make, a run holds nothing and asks nothing.
  await k.ws.write(k.trip, '/trip.json', { ...(await k.ws.readJSON(k.trip, '/trip.json')), timezones: [LA] }, { author: 'user' });
  await pass(3000);
  await k.ws.write(SYS_SETTINGS, '/llm/roles.json', {}, { author: 'user' });
  await pass(3000);
  assert.equal(k.voice.asked.length, 3);
  assert.equal(k.holds.runs, 1);
  // A new first voice: every key changes, so the run makes them again, and deletes the old ones once no piece is left to make.
  k.voice.first = { ...FIRST, sound: { ...FIRST.sound, style: 'bright' } };
  await k.ws.write(SYS_SETTINGS, '/llm/roles.json', { changed: true }, { author: 'user' });
  await until(async () => k.voice.asked.length === 6 && !k.ahead.running);
  assert.deepEqual(await k.kept(), [...(await k.wanted())].sort(), 'the old voice\'s clips are gone');
  k.ahead.dispose();
});

test('the gate: no run with annai hidden, another conversation open, on mobile data the phone names, or offline; a run on Wi-Fi and on a connection the phone doesn\'t name (Q-CN 1: the user\'s U298)', async (t) => {
  useClock(t);
  for (const [connection, runs] of /** @type {const} */ ([['cellular', false], ['offline', false], ['wifi', true], ['unknown', true]])) {
    const k = await kit({ connection });
    k.ahead.look();
    await pass(5000);
    assert.equal(k.voice.asked.length > 0, runs, connection);
    k.ahead.dispose();
  }
  const hidden = await kit();
  hidden.set({ visible: false });
  hidden.ahead.look();
  await pass(5000);
  assert.equal(hidden.voice.asked.length, 0, 'hidden');
  // Back on screen: main.js's visibilitychange looks.
  hidden.set({ visible: true });
  hidden.ahead.look();
  await until(async () => (await hidden.kept()).length === 3);
  hidden.ahead.dispose();
  // Hidden while the run reads the plan and the kept clips: the gate is asked again before the request, so none goes.
  const reading = await kit();
  const list = reading.ws.list.bind(reading.ws);
  reading.ws.list = /** @type {any} */ (async (/** @type {string} */ scope, /** @type {string} */ prefix) => {
    if (prefix === AHEAD_DIR) reading.set({ visible: false });
    return list(scope, prefix);
  });
  reading.ahead.look();
  await pass(5000);
  assert.equal(reading.voice.asked.length, 0, 'hidden during the read');
  reading.ahead.dispose();
  const elsewhere = await kit();
  elsewhere.agent.open('me');
  await pass(5000);
  assert.equal(elsewhere.voice.asked.length, 0, 'not a trip');
  elsewhere.ahead.dispose();
});

test('a look during a run looks once more at its end: a run cut short by the gate goes on at the next look, which a look during it asked for (part 5, §2.1)', async (t) => {
  useClock(t);
  const k = await kit({ voice: { makeMs: 3000 } });
  k.ahead.look();
  await until(() => k.voice.asked.length === 1); // at 2 s, until 5 s
  await pass(100);
  k.set({ connection: 'cellular' });
  k.ahead.look(); // the connection changed: this look comes while the run goes
  await until(() => !k.ahead.running); // the first clip written, then the gate ends the run
  assert.equal((await k.kept()).length, 1);
  k.set({ connection: 'wifi' }); // nothing looks for this: only the run's own look once more
  await until(async () => (await k.kept()).length === 3, 20_000);
  assert.equal(k.voice.most, 1);
  k.ahead.dispose();
});

test("a run waits for the voices' plugins to start (llm.ready, settled however their start ends): a look before then makes the clips once the first voice can speak (part 5, §2.1)", async (t) => {
  useClock(t);
  const k = await kit();
  let started = () => {};
  k.voice.llm = { ready: new Promise((r) => { started = () => r(undefined); }) };
  k.voice.first = null; // its type isn't running until the plugins have started
  k.ahead.look();
  await pass(5000);
  assert.equal(k.voice.asked.length, 0);
  k.voice.first = FIRST;
  started();
  await until(async () => (await k.kept()).length === 3);
  assert.deepEqual(k.voice.asked, SAID);
  k.ahead.dispose();
});

test('a piece written during the run is found by it: the plan is read again before each clip (part 5, §2.1)', async (t) => {
  useClock(t);
  const k = await kit({ voice: { makeMs: 1000 } });
  k.ahead.look();
  await until(() => k.voice.asked.length === 1);
  await k.ws.write(k.trip, '/plan/early.json', { id: 'early', title: 'Early', start: on('09:00'), piece: 'An early piece.' }, { author: 'user' });
  await until(async () => (await k.kept()).length === 4 && !k.ahead.running);
  assert.deepEqual(k.voice.asked, [SPOT, 'An early piece.', ...SAID.slice(1)], 'found by the next read, soonest first');
  k.ahead.dispose();
});

test('once no piece is left to make, a run deletes the clips no piece wants; clips are written and deleted with no log entry, so a trip backed up before still reads backed up after; a run with nothing to do writes nothing (part 5, §2.1, §2.4)', async (t) => {
  useClock(t);
  const k = await kit();
  const start = (await k.log()).at(-1).seq;
  await recordBackup(k.store, new Map([[k.trip, start]]), 5000);
  k.ahead.look();
  await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
  assert.equal((await k.log()).at(-1).seq, start, 'no log entry for a clip');
  assert.deepEqual(await backupState(k.store, k.trip), { at: 5000, changed: false });
  // Nothing to do: nothing written.
  k.ahead.look();
  await pass(5000);
  assert.equal((await k.log()).at(-1).seq, start);
  // A piece patched: one request for its new words; the old clip goes once no piece is left to make, its content with it, and the log has the patch alone.
  const old = await k.kept();
  const gone = /** @type {any} */ (await k.ws.read(k.trip, (await k.wanted())[2])).entry.hash;
  await k.ws.write(k.trip, '/plan/sunset.json', { ...PLAN['/plan/sunset.json'], piece: 'The road is closed: the sun sets behind the hill.' }, { author: 'user' });
  await until(() => k.voice.asked.length === 4);
  await until(() => !k.ahead.running);
  assert.deepEqual(k.voice.asked.slice(3), ['The road is closed: the sun sets behind the hill.']);
  const now = await k.kept();
  assert.equal(now.length, 3);
  assert.equal(now.filter((p) => !old.includes(p)).length, 1);
  assert.equal(await k.store.tx(['blobs'], 'readonly', (/** @type {any} */ x) => x.hasBlob(gone)), false, 'its content freed');
  assert.equal((await k.log()).at(-1).seq, start + 1);
  // A piece removed: its clip goes at the next run, which makes nothing.
  await k.ws.delete(k.trip, '/plan/kestrel.json', { author: 'user' });
  await until(async () => (await k.kept()).length === 2);
  assert.equal(k.voice.asked.length, 4);
  assert.equal((await k.log()).at(-1).seq, start + 2);
  k.ahead.dispose();
});

test("no first voice (the phone's own first, or a provider's that can't speak now: its plugin held, failed or switched off): a run makes none and deletes none, and the panel's count goes; with a provider's voice first again its kept clips are the ones wanted, with no request (part 5, §2.1; chief's C566)", async (t) => {
  useClock(t);
  const k = await kit();
  k.ahead.look();
  await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
  const kept = await k.kept();
  // The phone's own voice put first, or a reload past the worker holding the plugins: firstVoice null. A record of the roles written looks.
  k.voice.first = null;
  await k.ws.write(SYS_SETTINGS, '/llm/roles.json', { phone: true }, { author: 'user' });
  await pass(5000);
  // A piece written meanwhile: still nothing made, nothing deleted.
  await k.ws.write(k.trip, '/plan/sunset.json', { ...PLAN['/plan/sunset.json'], piece: 'The sun sets behind the point tonight.' }, { author: 'user' });
  await pass(5000);
  assert.ok(!k.ahead.running);
  assert.deepEqual(await k.kept(), kept, 'every kept clip stays');
  assert.equal(k.voice.asked.length, 3, 'none made');
  assert.equal(await k.ahead.status(k.trip), null, 'the panel says nothing of her voice');
  // A provider's voice first again, the piece as it was: nothing to make.
  await k.ws.write(k.trip, '/plan/sunset.json', PLAN['/plan/sunset.json'], { author: 'user' });
  k.voice.first = FIRST;
  await k.ws.write(SYS_SETTINGS, '/llm/roles.json', {}, { author: 'user' });
  await pass(5000);
  assert.deepEqual(await k.kept(), kept);
  assert.equal(k.voice.asked.length, 3, 'no request: the kept clips play again');
  assert.deepEqual(await k.ahead.status(k.trip), { kept: 3, total: 3 });
  k.ahead.dispose();
});

test("a first voice that drops during a run deletes no other voice's clip, and the next whole run removes the stray; a change of mind (B, then A, then B before A's run ends) costs one request (part 5, §2.1)", async (t) => {
  useClock(t);
  const B = { ...FIRST, id: 'm-b' };
  for (const then of /** @type {const} */ (['dropped', 'back'])) {
    const k = await kit({ voice: { first: B, makeMs: 1000 } });
    k.ahead.look();
    await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
    const kept = await k.kept();
    // Voice A put first: its run makes A's first clip; meanwhile the first voice drops (its plugin held) or goes back to B.
    k.voice.first = FIRST;
    k.ahead.look();
    await until(() => k.voice.asked.length === 4);
    k.voice.first = then === 'dropped' ? null : B;
    await until(() => !k.ahead.running);
    const after = await k.kept();
    assert.deepEqual(after.filter((p) => kept.includes(p)), kept, `${then}: every clip of B's stays`);
    assert.equal(after.length, then === 'dropped' ? 4 : 3, `${then}: A's one is kept until a run with a first voice finds no piece left to make`);
    if (then === 'dropped') {
      k.voice.first = B;
      k.ahead.look();
      await until(async () => (await k.kept()).length === 3);
    }
    await pass(5000);
    assert.deepEqual(await k.kept(), kept, `${then}: B's clips, the stray gone`);
    assert.equal(k.voice.asked.length, 4, `${then}: one request for the change of mind`);
    k.ahead.dispose();
  }
});

test("no clip is deleted while a piece passed over in the run is still missing: a new first voice whose piece times out once keeps the old voice's clips until its own are all kept; a piece the provider refused holds none (part 5, §2.1)", async (t) => {
  useClock(t);
  const B = { ...FIRST, id: 'm-b' };
  for (const then of /** @type {const} */ (['timeout', 'bad-request'])) {
    // B's clips kept; then A put first, whose spot piece (asked a second time: A's first) times out once, or is refused.
    const k = await kit({ voice: { first: B, fail: (text, n) => (text === SPOT && n === 2 ? new ProviderError(then, 'No.') : null) } });
    k.ahead.look();
    await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
    const ofB = await k.kept();
    k.voice.first = FIRST;
    k.ahead.look();
    await until(() => k.voice.asked.length === 6 && !k.ahead.running);
    const after = await k.kept();
    const ofA = await k.wanted();
    if (then === 'timeout') {
      // A's spot is still missing: B's clips stay, so the traveller who goes back to B, offline too, still has them.
      assert.deepEqual(after, [...ofB, ...ofA.slice(1)].sort(), "timeout: B's clips stay beside A's two");
      // The next look makes A's spot; with nothing left to make and none passed over, B's go.
      k.ahead.look();
      await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
      assert.deepEqual(await k.kept(), [...ofA].sort());
      assert.equal(k.voice.asked.length, 7);
    } else {
      // A refused piece is no clip to wait for: B's go once A's other two are kept.
      assert.deepEqual(after, ofA.slice(1).sort(), "bad-request: B's clips gone, A's two kept");
    }
    k.ahead.dispose();
  }
});

test("the turn that deletes reads the first voice and the stop again just before: a first voice changed, or a run stopped, while that turn read the plan and the kept clips deletes nothing (part 5, §2.1)", async (t) => {
  useClock(t);
  const B = { ...FIRST, id: 'm-b' };
  for (const then of /** @type {const} */ (['changed', 'stopped'])) {
    const k = await kit({ voice: { first: B } });
    k.ahead.look();
    await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
    const ofB = await k.kept();
    // A put first: its run keeps A's three; as its last turn lists the kept clips (B's three and A's), B is put first again, or the run is stopped.
    k.voice.first = FIRST;
    const list = k.ws.list.bind(k.ws);
    let armed = true;
    /** @type {Promise<void> | undefined} */
    let stopping;
    k.ws.list = /** @type {any} */ (async (/** @type {string} */ scope, /** @type {string} */ prefix) => {
      const got = await list(scope, prefix);
      if (armed && prefix === AHEAD_DIR && got.length === 6) {
        armed = false;
        if (then === 'changed') k.voice.first = B;
        else stopping = k.ahead.stop();
      }
      return got;
    });
    k.ahead.look();
    await until(() => !armed && !k.ahead.running);
    await stopping;
    assert.equal((await k.kept()).length, 6, `${then}: nothing deleted from a reading the run no longer holds`);
    if (then === 'changed') {
      // The next look, in B: its clips kept, A's go, and the change of mind cost A's three requests only.
      k.ahead.look();
      await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
      assert.deepEqual(await k.kept(), ofB, "changed: B's clips, none made again");
      assert.equal(k.voice.asked.length, 6);
    }
    k.ahead.dispose();
  }
});

test('a plan read that fails ends the run with nothing deleted; the next look finds the clips kept, with no request (part 5, §2.1)', async (t) => {
  useClock(t);
  const k = await kit();
  k.ahead.look();
  await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
  const kept = await k.kept();
  const readJSON = k.ws.readJSON.bind(k.ws);
  let fail = true;
  // A read that fails (not a file that isn't JSON, which reads as no item, as live mode reads it).
  k.ws.readJSON = /** @type {any} */ (async (/** @type {string} */ scope, /** @type {string} */ path) => {
    if (fail && path === '/plan/diner.json') throw new Error('The read failed.');
    return readJSON(scope, path);
  });
  k.ahead.look();
  await pass(5000);
  assert.ok(!k.ahead.running);
  assert.deepEqual(await k.kept(), kept, "the stop's clip stays");
  fail = false;
  k.ahead.look();
  await pass(5000);
  assert.deepEqual(await k.kept(), kept);
  assert.equal(k.voice.asked.length, 3, 'no request to make it again');
  k.ahead.dispose();
});

test('a piece the provider refuses alone (a bad request, or too long) is skipped until its words or the voices\' records (a model, a provider, the roles) change, and the rest are made; any other failure passes its piece over for that run only; two in a row end the run, an answer between them doesn\'t (part 5, §2.1)', async (t) => {
  useClock(t);
  for (const kind of /** @type {const} */ (['bad-request', 'context'])) {
    const refused = await kit({ voice: { fail: (text) => (text === SPOT ? new ProviderError(kind, 'No.') : null) } });
    refused.ahead.look();
    await until(async () => (await refused.kept()).length === 2 && !refused.ahead.running);
    assert.deepEqual(refused.voice.asked, SAID, kind);
    refused.ahead.look();
    await pass(5000);
    assert.equal(refused.voice.asked.length, 3, `${kind}: not asked again at the next look`);
    // A photo uploaded (its list under /llm/, written as annai goes) is no change to the voices: still not asked.
    await refused.ws.write(SYS_SETTINGS, '/llm/uploads.json', { 'po/abc': { at: 1 } }, { author: 'system' });
    refused.ahead.look();
    await pass(5000);
    assert.equal(refused.voice.asked.length, 3, `${kind}: not asked again after an upload's record`);
    await refused.ws.write(refused.trip, '/plan/kestrel.json', { ...PLAN['/plan/kestrel.json'], piece: 'Kestrel Bridge, now with other words.' }, { author: 'user' });
    await until(() => refused.voice.asked.length === 4);
    refused.ahead.dispose();
  }
  // A refusal of the voice's settings (an address or a field refused for every piece): fixed in Speech out (its model, its provider, or the
  // roles' list), every piece is asked again.
  for (const path of ['/llm/models/m-say.json', '/llm/providers/voice.json', '/llm/roles.json']) {
    let wrong = true;
    const settings = await kit({ voice: { fail: () => (wrong ? new ProviderError('bad-request', 'No such voice.') : null) } });
    settings.ahead.look();
    await until(() => settings.voice.asked.length === 3 && !settings.ahead.running);
    wrong = false;
    await settings.ws.write(SYS_SETTINGS, path, { fixed: true }, { author: 'user' });
    await until(async () => (await settings.kept()).length === 3);
    assert.deepEqual(settings.voice.asked, [...SAID, ...SAID], path);
    settings.ahead.dispose();
  }

  const late = new ProviderError('timeout', 'No answer in time.');
  // Every failure but the provider refusing the piece, for one piece: passed over for the run, so one piece can't hold back the rest; a
  // time-out (the limit is an estimate), an empty reply (makeAhead's 'server'), a server busy or failing, a limit, a key, the link, a plugin's own.
  for (const miss of MISSES) {
    const once = await kit({ voice: { fail: (text, n) => (text === SPOT && n === 1 ? miss : null) } });
    once.ahead.look();
    await until(async () => (await once.kept()).length === 2 && !once.ahead.running);
    assert.deepEqual(once.voice.asked, SAID, `${kindOf(miss)}: passed over for the run, which went on`);
    once.ahead.look();
    await until(async () => (await once.kept()).length === 3);
    assert.deepEqual(once.voice.asked, [...SAID, SPOT], `${kindOf(miss)}: asked again at the next look`);
    once.ahead.dispose();
  }

  // A time-out then a server error: two in a row.
  const dead = await kit({ voice: { fail: (text, n) => (n === 1 && text !== SUN ? (text === SPOT ? late : new ProviderError('server', 'Internal error.')) : null) } });
  dead.ahead.look();
  await until(() => dead.voice.asked.length === 2);
  await until(() => !dead.ahead.running);
  await pass(5000);
  assert.equal(dead.voice.asked.length, 2, 'two in a row end the run, and nothing looks again by itself');
  dead.ahead.look();
  await until(async () => (await dead.kept()).length === 3);
  assert.deepEqual(dead.voice.asked, [SAID[0], SAID[1], ...SAID], 'nothing was skipped: the next look makes them all');
  dead.ahead.dispose();

  // A time-out, a refusal (the provider answered: the link works), a time-out: not two in a row, so the piece after them is made.
  const NIGHT = 'The stars come out over the bay tonight.';
  const between = await kit({
    plan: { ...PLAN, '/plan/night.json': { id: 'night', title: 'Night sky', fixed: true, start: on('21:00'), piece: NIGHT } },
    voice: { fail: (text, n) => (text === SAID[1] ? new ProviderError('bad-request', 'No.') : n === 1 && (text === SPOT || text === SUN) ? late : null) },
  });
  between.ahead.look();
  await until(async () => (await between.kept()).length === 1 && !between.ahead.running);
  assert.deepEqual(between.voice.asked, [...SAID, NIGHT]);
  between.ahead.dispose();
  // A time-out, a clip, a time-out: the clip breaks the row too.
  const made = await kit({
    plan: { ...PLAN, '/plan/night.json': { id: 'night', title: 'Night sky', fixed: true, start: on('21:00'), piece: NIGHT } },
    voice: { fail: (text, n) => (n === 1 && (text === SPOT || text === SUN) ? late : null) },
  });
  made.ahead.look();
  await until(async () => (await made.kept()).length === 2 && !made.ahead.running);
  assert.deepEqual(made.voice.asked, [...SAID, NIGHT], 'a clip between two time-outs breaks the row');
  made.ahead.dispose();

  const last = await kit({ plan: { '/plan/sunset.json': PLAN['/plan/sunset.json'] }, voice: { fail: (text, n) => (n === 1 ? late : null) } });
  last.ahead.look();
  await until(() => last.voice.asked.length === 1);
  await until(() => !last.ahead.running);
  last.ahead.look();
  await until(async () => (await last.kept()).length === 1);
  assert.equal(last.voice.asked.length, 2, 'a time-out of the last missing piece is tried again at the next look');
  last.ahead.dispose();
});

test('a voice that keeps failing, whatever the failure, costs two requests a look and skips nothing; a look during a failing run asks nothing more; a full phone ends the run, quietly, and a look during it asks nothing more (part 5, §2.1)', async (t) => {
  useClock(t);
  for (const miss of MISSES) {
    let down = true;
    const k = await kit({ voice: { fail: () => (down ? miss : null) } });
    k.ahead.look();
    await until(() => k.voice.asked.length === 2);
    await until(() => !k.ahead.running);
    assert.deepEqual(k.voice.asked, SAID.slice(0, 2), `${kindOf(miss)}: the first passed over, the second ends the run`);
    await k.ws.write(k.trip, '/trip.json', { ...(await k.ws.readJSON(k.trip, '/trip.json')), timezones: [LA] }, { author: 'user' }); // a look comes at an event
    await until(() => k.voice.asked.length === 4);
    await until(() => !k.ahead.running);
    await pass(20_000);
    assert.equal(k.voice.asked.length, 4, `${kindOf(miss)}: two requests a look, no loop`);
    down = false;
    k.ahead.look();
    await until(async () => (await k.kept()).length === 3);
    assert.deepEqual(k.voice.asked.slice(4), SAID, `${kindOf(miss)}: nothing was skipped`);
    k.ahead.dispose();
  }
  // A look that comes while a failing run goes: the run's end asks no other (a voice failing costs two requests a look, not a loop).
  const slow = await kit({ voice: { makeMs: 3000, fail: () => new ProviderError('network', 'Failed.') } });
  slow.ahead.look();
  await until(() => slow.voice.asked.length === 1); // at 2 s, failing at 5 s; the second until 8 s
  slow.ahead.look(); // comes at 4 s, while it goes
  await until(() => !slow.ahead.running);
  await pass(20_000);
  assert.equal(slow.voice.asked.length, 2);
  slow.ahead.dispose();
  const full = await kit({ voice: { makeMs: 3000 } });
  const tx = full.store.tx.bind(full.store);
  // A clip's write refused (it stores a content): the phone is full.
  full.store.tx = /** @type {any} */ (async (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => {
    if (mode === 'readwrite' && names.includes('blobs')) throw new StorageFullError();
    return tx(names, mode, fn);
  });
  full.ahead.look();
  await until(() => full.voice.asked.length === 1); // at 2 s, its write refused at 5 s
  full.ahead.look(); // comes at 4 s, while it goes
  await until(() => !full.ahead.running);
  await pass(20_000);
  assert.equal(full.voice.asked.length, 1, 'a full phone ends the run, quietly, and the look that came during it asks nothing more');
  full.ahead.dispose();
});

test("a full phone: a clip's write refused for room deletes what that turn's reading doesn't name, such as an old voice's, though a piece passed over in the run is still missing (room comes first), then ends the run on the failure; the next look with room keeps the rest (part 5, §2.1)", async (t) => {
  useClock(t);
  // The spot's piece times out once when asked a second time: its first in the new voice.
  const k = await kit({ voice: { fail: (text, n) => (text === SPOT && n === 2 ? new ProviderError('timeout', 'No answer in time.') : null) } });
  k.ahead.look();
  await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
  // The phone fills up: a write that stores a content is refused; a delete isn't.
  let full = true;
  const tx = k.store.tx.bind(k.store);
  k.store.tx = /** @type {any} */ ((/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) =>
    tx(names, mode, full ? (/** @type {any} */ x) => fn({ ...x, putBlob: async () => { throw new StorageFullError(); } }) : fn));
  // Another voice first: its spot is passed over, its stop's write is refused, and the old voice's clips, which no piece now names, go for
  // room, though the spot is still missing.
  k.voice.first = { ...FIRST, id: 'm-b' };
  k.ahead.look();
  // At least the new voice's first request, not exactly: a run that stops after the spot's time-out, or carries on after the refused write,
  // fails on the count below, not by timing out.
  await until(() => k.voice.asked.length >= 4);
  await pass(20_000);
  assert.equal(k.voice.asked.length, 5, "the run went on past the spot's time-out to the stop, and ended on its refused write");
  assert.ok(!k.ahead.running);
  assert.deepEqual(k.voice.asked.slice(3), SAID.slice(0, 2), "the spot passed over, the stop's write refused");
  assert.deepEqual(await k.kept(), [], "the old voice's clips are gone");
  full = false;
  k.ahead.look();
  await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
  assert.deepEqual(await k.kept(), [...(await k.wanted())].sort());
  assert.equal(k.voice.asked.length, 8);
  k.ahead.dispose();
});

test("a full disk that refuses the delete too (as WebKit's did in the builder's probe, a Linux WebKit, not yet on a phone): the run ends on the failure with the old voice's clips kept, a look during it asks nothing more, and with room again the next run that finds no piece left to make deletes them (part 5, §2.1)", async (t) => {
  useClock(t);
  const k = await kit({ voice: { makeMs: 3000 } });
  k.ahead.look();
  await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
  const old = await k.kept();
  // The phone fills up, and its store refuses the clip's write and the delete too (src/ui/storage-full.js: WebKit's refused a delete when full
  // in the builder's probe, a Linux WebKit, not yet on a phone).
  let full = true;
  const tx = k.store.tx.bind(k.store);
  k.store.tx = /** @type {any} */ (async (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => {
    if (full && mode === 'readwrite' && names.includes('files')) throw new StorageFullError();
    return tx(names, mode, fn);
  });
  // Another voice first: its first clip's write is refused, then the delete of the old voice's clips.
  k.voice.first = { ...FIRST, id: 'm-b' };
  k.ahead.look();
  await until(() => k.voice.asked.length >= 4); // at 2 s, its write refused at 5 s
  k.ahead.look(); // comes at 4 s, while it goes
  await pass(20_000);
  assert.equal(k.voice.asked.length, 4, 'the run ended on the refused delete, and the look that came during it asks nothing more');
  assert.ok(!k.ahead.running);
  assert.deepEqual(await k.kept(), old, "the old voice's clips stay");
  // Room again: the next run keeps the new voice's clips, and its turn with no piece left to make deletes the old voice's.
  full = false;
  k.ahead.look();
  await until(() => k.voice.asked.length === 7 && !k.ahead.running);
  assert.deepEqual(await k.kept(), [...(await k.wanted())].sort());
  assert.equal(k.voice.asked.length, 7);
  k.ahead.dispose();
});

test('stop() aborts the run and settles after its last write, and stops the look to come; another trip opened stops it too (part 5, §2.1)', async (t) => {
  useClock(t);
  const k = await kit({ voice: { makeMs: 1000 } });
  k.ahead.look();
  await until(() => k.voice.asked.length === 1);
  const stopping = k.ahead.stop();
  assert.equal(k.ahead.running, k.trip);
  await stopping;
  assert.equal(k.ahead.running, null);
  assert.equal((await k.kept()).length, 1, 'the clip in hand was written before stop() settled');
  await pass(5000);
  assert.equal(k.voice.asked.length, 1, 'and nothing after');
  k.ahead.dispose();

  // A piece written, then stop() before its look: no run. And a look that came during a run asks no other once stop() ends it.
  const pending = await kit({ voice: { makeMs: 3000 } });
  await pending.ws.write(pending.trip, '/plan/sunset.json', { ...PLAN['/plan/sunset.json'], title: 'Sunset at the point' }, { author: 'user' });
  await pending.ahead.stop();
  await pass(5000);
  assert.equal(pending.voice.asked.length, 0, 'the look to come was stopped');
  pending.ahead.look();
  await until(() => pending.voice.asked.length === 1); // at 2 s, until 5 s
  pending.ahead.look(); // comes at 4 s, while it goes: one more look asked for at its end
  await pass(2500);
  await pending.ahead.stop();
  await pass(10_000);
  assert.equal(pending.voice.asked.length, 1, 'stop() let go of the look asked for during the run');
  pending.ahead.dispose();

  const away = await kit({ voice: { makeMs: 1000, abortable: true } });
  away.ahead.look();
  await until(() => away.voice.asked.length === 1);
  away.agent.open(null);
  await until(() => !away.ahead.running);
  assert.equal((await away.kept()).length, 0, 'its making stopped');
  await pass(5000);
  assert.equal(away.voice.asked.length, 1);
  away.ahead.dispose();
});

test('status: how many of the trip\'s pieces are kept; none with the phone\'s own voice first, or no piece ahead (part 5, §5)', async (t) => {
  useClock(t);
  const k = await kit();
  assert.deepEqual(await k.ahead.status(k.trip), { kept: 0, total: 3 });
  /** @type {number[]} */
  const seen = [];
  k.ahead.onChange(async () => { seen.push((await k.ahead.status(k.trip))?.kept ?? -1); });
  k.ahead.look();
  await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
  await pass(10);
  assert.deepEqual(await k.ahead.status(k.trip), { kept: 3, total: 3 });
  assert.ok(seen.includes(1) && seen.includes(2), `the count climbs as each is kept: ${seen}`);
  k.voice.first = null;
  assert.equal(await k.ahead.status(k.trip), null);
  k.ahead.dispose();
  const none = await kit({ plan: { '/plan/bare.json': { id: 'bare', title: 'Bare', start: on('10:00') } } });
  assert.equal(await none.ahead.status(none.trip), null);
  none.ahead.dispose();
});

test('Japanese: an arrival\'s piece and notes join with no space, as the screens\' language joins them (part 5, §2.2)', async () => {
  setWords('ja', { [key('{0} {1}', 'sentences')]: '{0}{1}' });
  try {
    const t = await kit({ plan: { '/plan/inn.json': { id: 'inn', title: '宿', start: on('16:00'), place: DINER, piece: '今夜の宿は海の見える丘の上です。', notes: '駐車場は裏手です。' } } });
    const [w] = await wantedAhead({ ws: t.ws, store: t.store, scope: t.trip, first: FIRST, now: NOW, tz: LA });
    assert.equal(w.text, '今夜の宿は海の見える丘の上です。駐車場は裏手です。');
  } finally {
    setWords('en', null);
  }
});

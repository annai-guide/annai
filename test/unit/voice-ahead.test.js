import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceAhead, wantedAhead, aheadKey, AHEAD_DIR, AHEAD_FORMAT } from '../../src/core/voice/ahead.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { StorageFullError } from '../../src/core/errors.js';
import { SYS_SETTINGS } from '../../src/core/scopes.js';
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
const FIRST = { id: 'm-say', name: 'Say', providerId: 'voice', sound: { format: 'auto', style: 'warm' } };

/**
 * A voice for the run: Speech out's first voice, and its making, which takes makeMs and answers fail(text)'s error when it gives one.
 * @param {{ first?: any, makeMs?: number, fail?: (text: string, n: number) => unknown, abortable?: boolean }} [o]
 */
function fakeVoice({ first = FIRST, makeMs = 10, fail = () => null, abortable = false } = {}) {
  const v = {
    first,
    /** @type {string[]} */
    asked: [],
    /** When each was asked (the clock's ms). @type {number[]} */
    at: [],
    /** How many makings were in flight at once, at most. */
    most: 0,
    flying: 0,
    async firstVoice() { return v.first; },
    /** @param {string} text @param {{ voice: any, scope: string, signal: AbortSignal }} o */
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
  /** The kept clips' paths. */
  const kept = async () => (await t.ws.list(t.trip, AHEAD_DIR)).map((/** @type {any} */ f) => f.path).sort();
  /** The paths the plan wants now. */
  const wanted = async () => (await wantedAhead({ ws: t.ws, store: t.store, scope: t.trip, first: voice.first, now: o.now ?? NOW, tz: 'Europe/Berlin' })).map((w) => w.path);
  /** The trip's log. @param {string[]} [types] */
  const log = (types) => t.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(t.trip, types ? { types } : {}));
  return { ...t, agent, voice, ahead, holds, kept, wanted, log, set: (/** @type {{ connection?: string, visible?: boolean }} */ s) => { connection = s.connection ?? connection; visible = s.visible ?? visible; } };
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

test('aheadKey: the same words and voice give the same key; other words, another voice, another provider model, or any of its sound give another (part 5, §2.2)', async () => {
  const k = await aheadKey(FIRST, SUN);
  assert.match(k, /^[0-9a-f]{64}$/);
  assert.equal(await aheadKey({ ...FIRST, sound: { ...FIRST.sound } }, SUN), k);
  const others = await Promise.all([
    aheadKey(FIRST, `${SUN} `), aheadKey({ ...FIRST, id: 'm-other' }, SUN), aheadKey({ ...FIRST, providerId: 'voice-2' }, SUN),
    aheadKey({ ...FIRST, sound: { ...FIRST.sound, style: 'bright' } }, SUN), aheadKey({ ...FIRST, sound: { ...FIRST.sound, speed: 1.1 } }, SUN),
    aheadKey({ ...FIRST, sound: { ...FIRST.sound, quality: 'phone' } }, SUN),
  ]);
  assert.equal(new Set([k, ...others]).size, 7);
  assert.equal(AHEAD_FORMAT, 1);
  assert.equal(AHEAD_DIR, '/offline/voice/');
});

test('wantedAhead: one clip per piece annai says by itself, from today on in the item\'s own zone, soonest first; an arrival\'s words are its piece then its notes, trimmed (part 5, §2.2)', async () => {
  const t = await kit({
    plan: {
      ...PLAN,
      // 00:30 on the day in its own zone (Tokyo): already the day after LA's 08:00 there, so today in its zone, wanted; the device is in Berlin.
      '/plan/tokyo.json': { id: 'tokyo', title: 'Tokyo', start: { at: '2026-04-03T00:30', tz: 'Asia/Tokyo' }, piece: 'Tokyo at midnight.' },
      '/plan/yesterday.json': { id: 'yesterday', title: 'Yesterday', start: on('18:00', '2026-04-01'), piece: 'Gone by.' },
      '/plan/someday.json': { id: 'someday', title: 'Someday', piece: 'No time yet.' },
      '/plan/beach.json': { id: 'beach', title: 'Beach', kind: 'all-day', start: on('00:00'), place: KESTREL, piece: 'A day at the beach.' },
      '/plan/bare.json': { id: 'bare', title: 'Bare', start: on('10:00'), place: DINER },
      // Another place's piece is never kept (pending Q-CN 4); the item's own is.
      '/plan/lunch.json': { id: 'lunch', title: 'Lunch', start: on('13:00', '2026-04-03'), place: DINER, piece: 'Tomorrow\'s lunch.', alternatives: [{ title: 'Harbour Grill', place: KESTREL, piece: 'The grill\'s own piece.' }] },
    },
  });
  const w = await wantedAhead({ ws: t.ws, store: t.store, scope: t.trip, first: FIRST, now: NOW, tz: 'Europe/Berlin' });
  assert.deepEqual(w.map((x) => x.text), ['Tokyo at midnight.', ...SAID, 'Tomorrow\'s lunch.']);
  for (const x of w) assert.equal(x.path, AHEAD_DIR + (await aheadKey(FIRST, x.text)));
  // The next day, today's are passed.
  const next = await wantedAhead({ ws: t.ws, store: t.store, scope: t.trip, first: FIRST, now: NOW + 86_400_000, tz: 'Europe/Berlin' });
  assert.deepEqual(next.map((x) => x.text), ['Tomorrow\'s lunch.']);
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
  assert.equal(k.holds.now, 0, 'let go at its end');
  // Its own writes start nothing; nor does a write in another conversation.
  await pass(10_000);
  assert.equal(k.voice.asked.length, 3);
  // /trip.json and a Speech out record look too: with nothing missing, a run holds nothing and asks nothing.
  await k.ws.write(k.trip, '/trip.json', { ...(await k.ws.readJSON(k.trip, '/trip.json')), timezones: [LA] }, { author: 'user' });
  await pass(3000);
  await k.ws.write(SYS_SETTINGS, '/llm/roles.json', {}, { author: 'user' });
  await pass(3000);
  assert.equal(k.voice.asked.length, 3);
  assert.equal(k.holds.runs, 1);
  // A new first voice: every key changes, so the run makes them again, and deletes the old ones at its end.
  k.voice.first = { ...FIRST, sound: { ...FIRST.sound, style: 'bright' } };
  await k.ws.write(SYS_SETTINGS, '/llm/roles.json', { changed: true }, { author: 'user' });
  await until(async () => k.voice.asked.length === 6 && !k.ahead.running);
  assert.deepEqual(await k.kept(), [...(await k.wanted())].sort(), 'the old voice\'s clips are gone');
  k.ahead.dispose();
});

test('the gate: no run with annai hidden, another conversation open, on mobile data the phone names, or offline; a run on Wi-Fi and on a connection the phone doesn\'t name (pending Q-CN 1)', async (t) => {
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

test('at its end a run deletes the clips no piece wants, and the folder\'s history, in one forget; a run with nothing to do touches nothing (part 5, §2.1)', async (t) => {
  useClock(t);
  const k = await kit();
  k.ahead.look();
  await until(async () => (await k.kept()).length === 3 && !k.ahead.running);
  const history = await k.log(['file.write', 'file.delete']);
  assert.ok(!history.some((/** @type {any} */ e) => e.data.path.startsWith(AHEAD_DIR)), 'the clips keep no history');
  // Nothing to do: the log is as it was.
  const before = (await k.log()).at(-1).seq;
  k.ahead.look();
  await pass(5000);
  assert.equal((await k.log()).at(-1).seq, before);
  // A piece patched: one request for its new words; the old clip goes at the run's end.
  const old = await k.kept();
  await k.ws.write(k.trip, '/plan/sunset.json', { ...PLAN['/plan/sunset.json'], piece: 'The road is closed: the sun sets behind the hill.' }, { author: 'user' });
  await until(() => k.voice.asked.length === 4);
  await until(() => !k.ahead.running);
  assert.deepEqual(k.voice.asked.slice(3), ['The road is closed: the sun sets behind the hill.']);
  const now = await k.kept();
  assert.equal(now.length, 3);
  assert.equal(now.filter((p) => !old.includes(p)).length, 1);
  // A piece removed: its clip goes at the next run, which makes nothing.
  await k.ws.delete(k.trip, '/plan/kestrel.json', { author: 'user' });
  await until(async () => (await k.kept()).length === 2);
  assert.equal(k.voice.asked.length, 4);
  k.ahead.dispose();
});

test('a piece the provider refuses alone is skipped until its words change, and the rest are made; a time-out then a made piece skips the first; two time-outs in a row end the run, nothing skipped (part 5, §2.1)', async (t) => {
  useClock(t);
  const refused = await kit({ voice: { fail: (text) => (text === SPOT ? new ProviderError('bad-request', 'No.') : null) } });
  refused.ahead.look();
  await until(async () => (await refused.kept()).length === 2 && !refused.ahead.running);
  assert.deepEqual(refused.voice.asked, SAID);
  refused.ahead.look();
  await pass(5000);
  assert.equal(refused.voice.asked.length, 3, 'not asked again at the next look');
  await refused.ws.write(refused.trip, '/plan/kestrel.json', { ...PLAN['/plan/kestrel.json'], piece: 'Kestrel Bridge, now with other words.' }, { author: 'user' });
  await until(() => refused.voice.asked.length === 4);
  refused.ahead.dispose();

  const late = new ProviderError('timeout', 'No answer in time.');
  const once = await kit({ voice: { fail: (text, n) => (text === SPOT && n === 1 ? late : null) } });
  once.ahead.look();
  await until(async () => (await once.kept()).length === 2 && !once.ahead.running);
  assert.deepEqual(once.voice.asked, SAID, 'passed over for the run, which went on');
  once.ahead.look();
  await pass(5000);
  assert.equal(once.voice.asked.length, 3, 'a later piece was made, so the time was the piece\'s: skipped');
  once.ahead.dispose();

  const dead = await kit({ voice: { fail: (text, n) => (n === 1 && text !== SUN ? late : null) } });
  dead.ahead.look();
  await until(() => dead.voice.asked.length === 2);
  await until(() => !dead.ahead.running);
  await pass(5000);
  assert.equal(dead.voice.asked.length, 2, 'two in a row end the run, and nothing looks again by itself');
  dead.ahead.look();
  await until(async () => (await dead.kept()).length === 3);
  assert.deepEqual(dead.voice.asked, [SAID[0], SAID[1], ...SAID], 'nothing was skipped: the next look makes them all');
  dead.ahead.dispose();

  const last = await kit({ plan: { '/plan/sunset.json': PLAN['/plan/sunset.json'] }, voice: { fail: (text, n) => (n === 1 ? late : null) } });
  last.ahead.look();
  await until(() => last.voice.asked.length === 1);
  await until(() => !last.ahead.running);
  last.ahead.look();
  await until(async () => (await last.kept()).length === 1);
  assert.equal(last.voice.asked.length, 2, 'a time-out of the last missing piece is tried again at the next look');
  last.ahead.dispose();
});

test('a link, a limit or a key that fails ends the run: nothing skipped, nothing scheduled; a full phone ends it without a throw (part 5, §2.1)', async (t) => {
  useClock(t);
  for (const kind of ['rate', 'auth', 'network', 'unreachable', 'server']) {
    let down = true;
    const k = await kit({ voice: { fail: () => (down ? new ProviderError(/** @type {any} */ (kind), 'Failed.') : null) } });
    k.ahead.look();
    await until(() => k.voice.asked.length === 1);
    await until(() => !k.ahead.running);
    await k.ws.write(k.trip, '/trip.json', { ...(await k.ws.readJSON(k.trip, '/trip.json')), timezones: [LA] }, { author: 'user' }); // a look comes at an event: one request
    await until(() => k.voice.asked.length === 2);
    await until(() => !k.ahead.running);
    await pass(20_000);
    assert.equal(k.voice.asked.length, 2, `${kind}: one request a look, no loop`);
    down = false;
    k.ahead.look();
    await until(async () => (await k.kept()).length === 3);
    assert.deepEqual(k.voice.asked.slice(2), SAID, `${kind}: nothing was skipped`);
    k.ahead.dispose();
  }
  const full = await kit();
  const write = full.ws.write.bind(full.ws);
  full.ws.write = async (scope, path, content, opts) => {
    if (path.startsWith(AHEAD_DIR)) throw new StorageFullError();
    return write(scope, path, content, opts);
  };
  full.ahead.look();
  await until(() => full.voice.asked.length === 1);
  await until(() => !full.ahead.running);
  await pass(5000);
  assert.equal(full.voice.asked.length, 1, 'a full phone ends the run, quietly');
  full.ahead.dispose();
});

test('stop() aborts the run and settles after its last write; another trip opened stops it too (part 5, §2.1)', async (t) => {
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

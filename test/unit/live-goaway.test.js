// A GoAway (Gemini asks the session to move, with 300 s left): at the next pause annai closes the connection it leaves, then opens the next with the session's handle
// (live.js #reconnect). Gemini takes a resume only once the old connection is gone: it refused 3 of 3 opened beside it (real Gemini 3.8 Live, 2026-11-30), and the stand-in
// refuses as it did (1008 "already connected"). The Deferred entry "On Gemini Live, the resume a GoAway asks for is refused while the old connection is still open, so the
// session starts fresh", which this change closes. What this file tests: the order and the resume kept (fails on main), a refused resume still falling back to a fresh session
// (as on main), and what the traveller does in the gap: speaking, typing, a reminder coming (each goes into the resumed connection). A tap in the gap: live-reconnect-tap.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './agent-kit.js';
import { liveKit, tone, got, lives, soon, say } from './koe-live-kit.js';
import { textsIn } from './live-flight-kit.js';

/** A GoAway after her first answer, then her answer on the next connection. */
const TURNS = [{ said: 'Hello there.', audio: tone(0.2), handle: 'h-2', goAway: 300 }, { said: 'Yes, I remember.', audio: tone(0.2) }];

/** Each connection annai asks for and each it closes, in the order it asks: 'open n', 'close n' (n from 1). @param {any} k @returns {string[]} */
function timeline(k) {
  /** @type {string[]} */
  const seen = [];
  const llm = k.agent.live.c.llm;
  const live = llm.live;
  llm.live = async (/** @type {any[]} */ ...a) => {
    const n = seen.filter((x) => x.startsWith('open')).length + 1;
    seen.push(`open ${n}`);
    const s = await live.apply(llm, a);
    const close = s.close.bind(s);
    s.close = (/** @type {string} */ why) => {
      seen.push(`close ${n}`);
      return close(why);
    };
    return s;
  };
  return seen;
}

/** Every connection's setup from now on held until release(); asked() counts the setups asked for. @param {any} k */
function holdSetups(k) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  let asked = 0;
  const setup = k.agent.live.c.setup;
  k.agent.live.c.setup = async () => {
    asked += 1;
    await gate;
    return setup();
  };
  return { release, asked: () => asked };
}

/** Each setup the stand-in got: the handle it resumed with, or 'fresh'. @param {any} k */
const setups = (k) => got(k, 'setup').map((/** @type {any} */ m) => m.setup.sessionResumption?.handle ?? 'fresh');

/** What the stand-in got after the n-th setup (from 1), by kind, a run of audio as one. @param {any} k @param {number} n */
function after(k, n) {
  const all = k.server.received();
  const at = all.map((/** @type {any} */ m, /** @type {number} */ i) => (m.setup ? i : -1)).filter((/** @type {number} */ i) => i >= 0)[n - 1];
  /** @type {string[]} */
  const out = [];
  for (const m of all.slice(at + 1)) {
    const r = m.realtimeInput;
    const kind = r?.activityStart ? 'start' : r?.activityEnd ? 'end' : r?.audio ? 'audio' : m.clientContent ? 'text' : Object.keys(m)[0];
    if (kind !== 'audio' || out.at(-1) !== 'audio') out.push(kind);
  }
  return out;
}

/** The session moved and is between turns on its new connection. @param {any} k */
const moved = (k) => k.server.connections().length >= 2 && k.agent.live.state === 'open' && !k.agent.live.busy;

test('Koe live: a GoAway between turns: the connection left closes before the next opens, which resumes the session with its handle (no fresh session), and the conversation goes on there', async () => {
  const k = await liveKit(TURNS);
  try {
    const seen = timeline(k);
    k.agent.send('Hi');
    await soon(async () => (await lives(k, 'goaway')).length === 1, 10_000);
    await until(() => moved(k), 10_000);
    k.agent.send('Do you remember?');
    await soon(async () => (await k.events(['out.speak'])).length === 2, 10_000);
    assert.deepEqual(seen.slice(0, 3), ['open 1', 'close 1', 'open 2'], 'the old connection was closed before the next was asked for');
    assert.deepEqual(setups(k), ['fresh', 'h-2'], 'resumed with the handle, and taken: no fresh session after it');
    const [first, second] = got(k, 'setup');
    assert.deepEqual(second.setup.systemInstruction, first.setup.systemInstruction, 'it goes on from where the session began, not from a fresh setup with the last lines');
    assert.deepEqual(after(k, 2), ['text'], 'the line typed next went to the resumed connection');
    assert.equal((await lives(k, 'resumed')).length, 1);
    await soon(async () => (await lives(k, 'closed')).length === 1, 10_000);
    assert.equal((await lives(k, 'closed'))[0].data.why, 'goaway', 'the trace says why the old one closed');
    assert.equal(k.server.openCount(), 1);
  } finally {
    await k.done();
  }
});

// A resume the provider refuses for its own reason (the handle no longer kept: 1008 "not found or expired") still falls back to a fresh session at once, as on main; the model
// never rests for it.
test('Koe live: a GoAway whose resume Gemini refuses (the handle expired): a fresh session takes over at once, the conversation goes on there, and the model never rests', async () => {
  const k = await liveKit(TURNS, { server: { expired: true } });
  try {
    const seen = timeline(k);
    k.agent.send('Hi');
    await soon(async () => (await lives(k, 'goaway')).length === 1, 10_000);
    await until(() => k.server.connections().length === 3 && moved(k), 10_000);
    k.agent.send('Do you remember?');
    await soon(async () => (await k.events(['out.speak'])).length === 2, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'h-2', 'fresh'], 'the handle refused, then a fresh session');
    assert.deepEqual(seen.slice(0, 4), ['open 1', 'close 1', 'open 2', 'open 3']);
    assert.deepEqual(after(k, 3), ['text'], 'the line went to the fresh session');
    assert.equal(k.agent.koeState, 'live', 'the model does not rest');
    assert.equal(k.server.openCount(), 1);
  } finally {
    await k.done();
  }
});

// The traveller speaks while the session moves (the next connection not ready yet, the old one closed): their turn waits, its start first, and goes into the resumed
// connection, which answers it. The microphone stays open through the move, and the dock hears them.
test('Koe live: the traveller speaks while a GoAway moves the session: their turn goes into the resumed connection, its start first, and she answers it there', async () => {
  const k = await liveKit([
    { heard: 'Where should we eat?', said: 'There is a taco stand ahead.', audio: tone(0.3), handle: 'h-2', goAway: 300 },
    { heard: 'Where should we eat?', said: 'The taco stand, still.', audio: tone(0.3) },
  ]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    const h = holdSetups(k);
    await say(k, 'where-eat');
    await until(() => h.asked() === 1, 10_000); // the move has begun: the next connection is being made
    await until(() => k.server.openCount() === 0, 5000); // the old connection is gone while the next waits to be made
    assert.ok(k.agent.live.listening, 'the microphone stays open');
    await say(k, 'where-eat'); // the whole turn, its start and its end, while nothing is connected
    h.release();
    await soon(async () => (await k.events(['out.speak'])).length === 2, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'h-2']);
    const sent = after(k, 2);
    assert.equal(sent[0], 'start', 'its start first');
    assert.ok(sent.indexOf('audio') > 0 && sent.indexOf('end') > sent.indexOf('audio'), `then their sound, then its end (${sent.join(', ')})`);
    assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text), ['There is a taco stand ahead.', 'The taco stand, still.']);
  } finally {
    await k.done();
  }
});

// A watch's reminder and a typed line coming while the session moves wait for the resumed connection, and go in once, into it: she says the reminder, and nothing is shown
// or handed on.
test('Koe live: a reminder and a typed line come while a GoAway moves the session: each goes in once, into the resumed connection, and nothing is shown or handed on', async () => {
  const k = await liveKit([
    { said: 'Hello there.', audio: tone(0.2), handle: 'h-2', goAway: 300 },
    { said: 'Ten, every day.', audio: tone(0.3) },
    { said: 'The old bridge is just ahead.', audio: tone(0.3) },
  ]);
  try {
    /** @type {any[]} */
    const seen = [];
    const owed = k.agent.live.c.owed;
    k.agent.live.c.owed = (/** @type {any[]} */ notes) => { seen.push(...notes); return owed(notes); };
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    const h = holdSetups(k);
    k.agent.send('Hi');
    await until(() => h.asked() === 1, 10_000);
    k.agent.wake({ kind: 'trigger', text: 'Your watch fired: the old bridge is near.', fallbacks: [{ watch: 'bridge', text: 'The old bridge is near.' }] });
    k.agent.send('When does the museum open?');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(textsIn(k).filter((x) => x.includes('old bridge') || x.includes('museum')).length, 0, 'nothing went in while it moved');
    h.release();
    await soon(async () => (await k.events(['out.speak'])).length === 3, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'h-2']);
    assert.equal(textsIn(k).filter((x) => x.includes('old bridge')).length, 1, 'the reminder went in once');
    assert.equal(textsIn(k).filter((x) => x.includes('museum open')).length, 1, 'the line went in once');
    assert.deepEqual(await k.events(['reminder']), [], 'no reminder shown');
    assert.deepEqual(seen, [], 'nothing handed on');
  } finally {
    await k.done();
  }
});

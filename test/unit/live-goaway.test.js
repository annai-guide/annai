// A GoAway (Gemini asks the session to move, with 300 s left: 3 of 3 real ones, 2026-11-30): at the first rest with no answer due, annai asks the connection it leaves to
// close, then opens a fresh session, told of the talk so far (live.js #idle, #reconnect; no session is picked up again since 2026-12-22, the user's pick "Yes, always fresh"). What this file tests: the order,
// what the traveller does in the gap: speaking, typing, a reminder coming (each goes into the next connection), a GoAway while an answer is due (the move waits for it; Kokoro's note goes in meanwhile as with no
// GoAway), the page out of view in the gap.
// A tap in the gap: live-reconnect-tap.test.js; a GoAway in sound that never stops (no move: Kokoro's sleep note, and a question, go in where the session is): live-mic.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './agent-kit.js';
import { liveKit, tone, got, lives, soon, say, sleep } from './koe-live-kit.js';
import { textsIn, silences, asks, notesIn } from './live-flight-kit.js';
import { clip, quiet, cat, hum } from './voice-kit.js';
import { updateAppSettings } from '../../src/core/settings.js';

/** A GoAway after her first answer, then her answer on the next connection. */
const TURNS = [{ said: 'Hello there.', audio: tone(0.2), goAway: 300 }, { said: 'Yes, I remember.', audio: tone(0.2) }];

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
  k.agent.live.c.setup = async (/** @type {any[]} */ ...a) => {
    asked += 1;
    await gate;
    return setup(...a);
  };
  return { release, asked: () => asked };
}

/** Each setup the stand-in got. @param {any} k */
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
/** The stand-in tells the session to move just as annai first sends it a text turn with these words: the GoAway comes before any of her answer to it. @param {any} k @param {string} words */
function goAwayAt(k, words) {
  const llm = k.agent.live.c.llm;
  const live = llm.live;
  let sent = false;
  llm.live = async (/** @type {any[]} */ ...a) => {
    const s = await live.apply(llm, a);
    const text = s.text.bind(s);
    s.text = (/** @type {string} */ t, /** @type {any} */ o) => {
      if (!sent && t.includes(words)) {
        sent = true;
        k.server.goAway(300);
      }
      return text(t, o);
    };
    return s;
  };
}

/** What Koe said aloud, in order. @param {any} k */
const spoken = async (k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);

test('Koe live: a GoAway between turns: the connection left closes before the next opens, a fresh session told of the talk so far, and the conversation goes on there', async () => {
  const k = await liveKit(TURNS);
  try {
    const seen = timeline(k);
    k.agent.send('Hi');
    await soon(async () => (await lives(k, 'goaway')).length === 1, 10_000);
    await until(() => moved(k), 10_000);
    k.agent.send('Do you remember?');
    await soon(async () => (await k.events(['out.speak'])).length === 2, 10_000);
    assert.deepEqual(seen.slice(0, 3), ['open 1', 'close 1', 'open 2'], 'the old connection was closed before the next was asked for');
    assert.match(got(k, 'setup')[1].setup.systemInstruction.parts[0].text, /The conversation so far:\n\[typed\] "Hi"\n\[you said\] "Hello there\."/);
    assert.deepEqual(after(k, 2), ['text'], 'the line typed next went to the next connection');
    assert.equal((await lives(k, 'ready')).length, 2);
    await soon(async () => (await lives(k, 'closed')).length === 1, 10_000);
    assert.equal((await lives(k, 'closed'))[0].data.why, 'goaway', 'the trace says why the old one closed');
    await soon(async () => k.server.openCount() === 1, 5000); // the stand-in sees the old one's close a moment later
  } finally {
    await k.done();
  }
});

// The traveller speaks while the session moves (the next connection not ready yet, the old one closed): their turn waits, its start first, and goes into the next
// connection, which answers it. The microphone stays open through the move, and the dock hears them.
test('Koe live: the traveller speaks while a GoAway moves the session: their turn goes into the next connection, its start first, and she answers it there', async () => {
  const k = await liveKit([
    { heard: 'Where should we eat?', said: 'There is a taco stand ahead.', audio: tone(0.3), goAway: 300 },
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
    assert.deepEqual(setups(k), ['fresh', 'fresh']);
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
test('Koe live: a reminder and a typed line come while a GoAway moves the session: each goes in once, into the next connection, and nothing is shown or handed on', async () => {
  const k = await liveKit([
    { said: 'Hello there.', audio: tone(0.2), goAway: 300 },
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
    assert.deepEqual(setups(k), ['fresh', 'fresh']);
    assert.equal(textsIn(k).filter((x) => x.includes('old bridge')).length, 1, 'the reminder went in once');
    assert.equal(textsIn(k).filter((x) => x.includes('museum open')).length, 1, 'the line went in once');
    assert.equal(JSON.stringify(got(k, 'setup')[1]).includes('museum open'), false, 'and not in what the next session is told of the talk as well');
    assert.deepEqual(after(k, 2), ['text', 'text'], 'both into the next connection');
    assert.deepEqual(await k.events(['reminder']), [], 'no reminder shown');
    assert.deepEqual(seen, [], 'nothing handed on');
  } finally {
    await k.done();
  }
});

// A note of Kokoro's alone in the move's gap: nothing else comes that would send it in later, so the move's own end does (live.js #reconnect).
test("Koe live: Kokoro's note comes while a GoAway moves the session: it goes in as the next connection comes up, once, and is said", async () => {
  const k = await liveKit([
    { said: 'Hello there.', audio: tone(0.2), goAway: 300 },
    { said: 'The old bridge is just ahead.', audio: tone(0.3) },
  ]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    const h = holdSetups(k);
    k.agent.send('Hi');
    await until(() => h.asked() === 1, 10_000);
    k.agent.channel.send('kokoro', 'Tell the user the old bridge is just ahead.', 'append', 'tool', undefined, undefined, 'The old bridge is just ahead.');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(notesIn(k).length, 0, 'nothing went in while it moved');
    h.release();
    await soon(async () => (await spoken(k)).length === 2, 10_000);
    assert.deepEqual([setups(k), after(k, 2), notesIn(k).length], [['fresh', 'fresh'], ['text'], 1]);
  } finally {
    await k.done();
  }
});

// A GoAway while an answer is due (Gemini's comes at any time, not only after a turn): the move waits for that answer, which comes on the connection that was asked,
// then the session moves (live.js #idle). Moving at once lost it: what the old connection said after its close was never heard, and the next one
// never saw the question (the review's probes A and B, 2026-12-06).
test('Koe live: a GoAway while the traveller speaks: their question is answered on the connection being left, then the session moves', async () => {
  const k = await liveKit([
    { heard: 'Where should we eat?', said: 'There is a taco stand ahead.', audio: tone(0.3) },
    { said: 'Yes, I remember.', audio: tone(0.2) },
  ]);
  try {
    const seen = timeline(k);
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    const words = await clip('where-eat');
    k.platform.mic.feed(cat(quiet(0.3), words.subarray(0, words.length >> 1)), 16_000); // still speaking
    await until(() => k.agent.live.view.name === 'hearing', 5000);
    k.server.goAway(300);
    await soon(async () => (await lives(k, 'goaway')).length === 1, 10_000);
    k.platform.mic.feed(cat(words.subarray(words.length >> 1), quiet(1)), 16_000); // their turn ends
    await soon(async () => (await spoken(k)).length === 1, 10_000);
    await until(() => moved(k), 10_000);
    k.agent.send('Do you remember?');
    await soon(async () => (await spoken(k)).length === 2, 10_000);
    assert.deepEqual(await spoken(k), ['There is a taco stand ahead.', 'Yes, I remember.'], 'their question answered, then the next line on the next connection');
    assert.deepEqual(seen.slice(0, 3), ['open 1', 'close 1', 'open 2']);
    assert.deepEqual(setups(k), ['fresh', 'fresh'], 'moved, once her answer was over');
    assert.deepEqual(after(k, 2), ['text'], 'only the next line went to the next connection');
    assert.deepEqual(await silences(k), [], 'nothing taken as let go');
  } finally {
    await k.done();
  }
});

test('Koe live: a GoAway before her answer to a typed line has begun: she answers it on the connection being left, then the session moves', async () => {
  const k = await liveKit([{ said: 'Ten, every day.', audio: tone(0.2) }, { said: 'Yes, I remember.', audio: tone(0.2) }]);
  try {
    const seen = timeline(k);
    goAwayAt(k, 'museum open');
    k.agent.send('When does the museum open?');
    await soon(async () => (await lives(k, 'goaway')).length === 1, 10_000);
    await soon(async () => (await spoken(k)).length === 1, 10_000);
    await until(() => moved(k), 10_000);
    k.agent.send('Do you remember?');
    await soon(async () => (await spoken(k)).length === 2, 10_000);
    assert.deepEqual(await spoken(k), ['Ten, every day.', 'Yes, I remember.']);
    assert.deepEqual(seen.slice(0, 3), ['open 1', 'close 1', 'open 2']);
    assert.deepEqual(setups(k), ['fresh', 'fresh'], 'moved, and the line went in once');
    assert.equal(textsIn(k).filter((x) => x.includes('museum open')).length, 1, 'the line went in once');
    assert.deepEqual(await silences(k), []);
  } finally {
    await k.done();
  }
});

// A GoAway while Kokoro works on the traveller's question (her turn was tell_kokoro alone): until the first rest everything goes in as it would without a GoAway, so
// Kokoro's note goes in at once on the connection the session is on and is her answer, and the move comes at the rest after it (live.js #idle). Held for the move, the
// note waited for the 8-second rule: "answer them aloud" went in, she answered without Kokoro's answer, and only then the note (re-review 3's R3-1, 2026-12-06).
test("Koe live: a GoAway while Kokoro works on the traveller's question: Kokoro's note goes in at once where the session is, then the session moves at the rest after it", async () => {
  const note = { toolCalls: [{ name: 'tell_koe', input: { text: 'Bixby Bridge is about twenty minutes ahead.', for_user: 'About twenty minutes ahead.' } }, { name: 'sleep', input: {} }] };
  const k = await liveKit([{ heard: 'How far is Bixby Bridge?', tool: { name: 'tell_kokoro', args: { text: 'How far is Bixby Bridge?' } } }, { said: 'About twenty minutes ahead.', audio: tone(0.2) }], {
    kokoro: [{ rules: [{ match: 'Bixby', reply: note }, { match: '.', reply: sleep }] }],
  });
  try {
    await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 300 } });
    const call = k.llm.call;
    k.llm.call = async (/** @type {any} */ c) => { await new Promise((r) => setTimeout(r, 2500)); return call(c); }; // a slow Kokoro (2.5 s): past the 8-second rule, which is 1 s in this kit
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.log.includes('mic open'), 5000);
    await say(k, 'gas-station');
    const asked = () => got(k, 'toolResponse').some((/** @type {any} */ m) => m.toolResponse.functionResponses.some((/** @type {any} */ r) => r.name === 'tell_kokoro'));
    await soon(async () => asked(), 10_000); // her call answered: Kokoro is at work
    k.server.goAway(300);
    await soon(async () => (await lives(k, 'goaway')).length === 1, 10_000);
    await soon(async () => (await spoken(k)).length === 1, 10_000);
    await until(() => moved(k), 10_000);
    assert.deepEqual(await silences(k), [], 'the wait held while Kokoro worked: nothing taken as let go');
    assert.deepEqual(asks(k), [], 'nothing asked again ("answer them aloud")');
    assert.deepEqual(await spoken(k), ['About twenty minutes ahead.'], "Kokoro's answer, said once, and nothing before it");
    assert.equal(notesIn(k).length, 1, "Kokoro's note went in once");
    const first = after(k, 1);
    assert.deepEqual(first.slice(0, first.indexOf('setup')).filter((x) => x !== 'audio'), ['start', 'end', 'toolResponse', 'text'], 'the note went in on the connection the session was on');
    assert.deepEqual(setups(k), ['fresh', 'fresh'], 'then moved at the rest after her answer');
    assert.deepEqual(after(k, 2), [], 'nothing went in again on the next connection');
  } finally {
    await k.done();
  }
});

// The page goes out of view while the session moves (the old connection closed, the next not ready).
test('Koe live: the page goes out of view while a GoAway moves the session: the connection being made is let go, and the next open answers', async () => {
  const k = await liveKit(TURNS);
  try {
    k.agent.send('Hi');
    await until(() => k.agent.live.state === 'open', 5000);
    const h = holdSetups(k);
    await soon(async () => (await lives(k, 'goaway')).length === 1, 10_000);
    await until(() => h.asked() === 1, 10_000); // the move has begun: the old connection closed, the next waits to be made
    k.agent.hush('away');
    h.release();
    await until(() => k.agent.live.state === 'closed' && k.server.openCount() === 0, 5000);
    k.agent.send('Do you remember?');
    await soon(async () => (await spoken(k)).length === 2, 10_000);
    assert.deepEqual(await spoken(k), ['Hello there.', 'Yes, I remember.']);
  } finally {
    await k.done();
  }
});

// The move waits for the answer due, so it can begin where the second turn in a row got nothing back, not even what was heard (#silent): the move is then the
// new connection that rescue makes, and no second one is opened beside it (one was, left open, before the rescue knew of the move).
test('Koe live: a GoAway while a second turn in a row gets nothing back: one move, and no second connection beside it', async () => {
  const k = await liveKit([{ silent: true }]);
  try {
    await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 300 } });
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    const h = holdSetups(k);
    h.release(); // it holds none: it counts the connections asked for
    const sound = () => k.platform.mic.feed(cat(quiet(0.2, 0.006), hum(0.5, 0.5), quiet(1, 0.006)), 16_000);
    sound();
    await soon(async () => (await silences(k)).length === 1, 10_000);
    sound();
    await until(() => got(k, 'realtimeInput').filter((/** @type {any} */ m) => m.realtimeInput.activityEnd).length === 2, 5000);
    k.server.goAway(300);
    await soon(async () => (await lives(k, 'ready')).length === 2, 10_000);
    await until(() => moved(k), 10_000);
    // The rescue asks for its connection in the same breath as the move (#silent, #reconnect's first step): by now both would be counted, with no wait.
    assert.equal(h.asked(), 1, 'one connection asked for');
    assert.deepEqual(setups(k), ['fresh', 'fresh'], 'one new connection');
    assert.equal(k.server.openCount(), 1);
  } finally {
    await k.done();
  }
});

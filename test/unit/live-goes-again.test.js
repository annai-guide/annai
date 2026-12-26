// Koe live: what crosses a drop (live.js #notes). An entry holds the session it went into: a lost session's wait again, and go into the fresh one as they went in: a line with its photos, a spoken turn's sound, a wake.
// What comes while annai connects again waits beside them, and one leaves only when it is over: she has answered it, a call of hers did it, or they went on, or annai's own words cut her, once she had begun on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone, say, got, lives, ARRIVING } from './koe-live-kit.js';
import { wait, textsIn, words, lines as talk, silences, FOR_USER, NOTE, join, zeros } from './live-flight-kit.js';
import { clip, quiet, cat } from './voice-kit.js';
import { GATHER } from '../../src/core/agent/loop.js';

const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const KOE = { type: [asleep, asleep, asleep] };
const RECAP = { kind: 'recap', aloud: true, text: 'Tell the recap of this trip, aloud.' };
const ANSWER = 'The museum is open until five today.';
const ASK = 'Is the museum open?';
/** An answer that never comes while the test runs. */
const NEVER = { said: 'Never sent.', audio: tone(0.3), delayMs: 5000 };
/** @param {any} k */
const drop = (k) => k.server.close(1001, 'Connection lost.');
/** The page has noticed the drop. @param {any} k */
const gone = (k) => until(() => k.agent.live.busy && k.server.openCount() === 0, 5000);
/** @param {any} k */
const back = (k, n = 2) => soon(async () => k.server.connections().length === n && k.server.openCount() === 1 && k.agent.live.state === 'open' && (await lives(k, 'ready')).length === n, 10_000); // the page has the new session: 'open' stays through a reconnect
/** What went into each connection, in order: 'start', ms of sound, 'end', 'photo', a text. @param {any} k @returns {(string | number)[][]} */
const perConnection = (k) => {
  /** @type {any[][]} */
  const out = [];
  for (const m of k.server.received()) {
    if (m.setup) out.push([]);
    const c = out.at(-1) ?? [];
    if (m.realtimeInput?.activityStart) c.push('start');
    if (m.realtimeInput?.activityEnd) c.push('end');
    if (m.realtimeInput?.audio) {
      const ms = Buffer.from(m.realtimeInput.audio.data, 'base64').length / 32;
      if (typeof c.at(-1) === 'number') c[c.length - 1] += ms;
      else c.push(ms);
    }
    for (const t of m.clientContent?.turns ?? []) for (const p of t.parts) c.push(p.inlineData ? 'photo' : p.text);
  }
  return out;
};
/** The same for one connection, by name: 'sound' for its ms, 'note' Kokoro's, 'train' the urgent watch, 'recap'. @param {any} k @param {number} i */
const named = (k, i) => (perConnection(k)[i] ?? []).map((x) => (typeof x === 'number' ? 'sound' : /from_kokoro/.test(x) ? 'note' : /the train leaves/.test(x) ? 'train' : /Tell the recap/.test(x) ? 'recap' : x));
/** Her sound's length in a connection's turns, ms. @param {any} k @param {number} i */
const soundIn = (k, i) => perConnection(k)[i].filter((x) => typeof x === 'number').reduce((n, x) => n + x, 0);
/** Their turns that have ended, whether or not a session heard them. @param {any} k */
const turnsEnded = async (k) => (await k.events(['live.turn'])).filter((/** @type {any} */ e) => !['kept', 'dropped'].includes(e.data.end)).length;
/** They say something, and its turn has ended. @param {any} k */
const says = async (k) => {
  const n = await turnsEnded(k);
  await say(k, 'where-eat');
  await soon(async () => (await turnsEnded(k)) === n + 1, 10_000);
};
/** @param {any} k */
const heard = async (k) => (await k.events(['heard', 'heard.text'])).map((/** @type {any} */ e) => e.data.text);
/** Their words as they come from the session, written or not: resolves once `n` pieces have come. Call before anything is said. @param {any} k */
const hearing = (k) => {
  let got = 0;
  const c = k.agent.live.c;
  const real = c.heard;
  c.heard = (/** @type {any} */ line) => { got += 1; real?.(line); };
  return (/** @type {number} */ n) => soon(async () => got >= n, 10_000);
};
/** Their spoken lines as the talk shows them: each with the words last written for it. @param {any} k */
const lines = async (k) => {
  const events = await k.events(['heard', 'heard.text']);
  const later = new Map(events.filter((/** @type {any} */ e) => e.type === 'heard.text').map((/** @type {any} */ e) => [e.data.of, e.data.text]));
  return events.filter((/** @type {any} */ e) => e.type === 'heard').map((/** @type {any} */ e) => later.get(e.data.id) ?? e.data.text);
};
/** @param {any} k */
const asked = async (k) => {
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await say(k, 'where-eat');
  await soon(async () => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityEnd), 10_000);
};

/** Her tool calls wait for `release()`, then run. @param {any} k */
const heldCalls = (k) => {
  const koe = k.agent.live.c.koe;
  const call = koe.liveCall.bind(koe);
  let release = () => {};
  let came = 0;
  const gate = new Promise((r) => { release = () => r(undefined); });
  koe.liveCall = async (/** @type {any[]} */ ...a) => { came++; await gate; return call(...a); };
  return { release: () => release(), came: () => came };
};

/** @param {any[]} turns @param {(k: any) => Promise<void>} fn @param {any} [more] the agent's second is a real one: the wait before it connects again is a quarter of it */
async function live(turns, fn, more = {}) {
  const k = await liveKit(turns, { pace: 1, koe: KOE, agent: { secondMs: 1000 }, ...more });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await fn(k);
  } finally {
    await k.done();
  }
}

for (const [when, ms] of /** @type {[string, number][]} */ ([['before its words were written', 50], ['with its words come', 600]])) {
  test(`a question asked aloud and the link drops ${when}: its sound goes in again, whole, once; it is answered, and written once`, () => live([
    { ...NEVER, heard: ASK, ...(ms > 100 ? { heardFirst: true } : {}) },
    { heard: ASK, said: ANSWER, audio: tone(0.3) },
  ], async (k) => {
    await asked(k);
    await wait(ms);
    drop(k);
    await soon(async () => (await words(k)).includes(ANSWER), 10_000);
    await idleAtOnce(k);
    const [first, second] = perConnection(k);
    assert.deepEqual(second, first, 'the same turn');
    assert.deepEqual(second.map((x) => typeof x), ['string', 'number', 'string']);
    assert.deepEqual(await heard(k), [ASK]);
    assert.deepEqual(await words(k), [ANSWER]);
  }));
}

for (const [when, ready] of /** @type {[string, (k: any) => Promise<unknown>][]} */ ([['before it is up', (k) => gone(k)], ['once it is up', (k) => back(k)]])) test(`the link drops while they are still asking, and they end ${when}: the next session hears the question from its first word, as one turn, written once`, () => live([
  { heard: ASK, said: ANSWER, audio: tone(0.3) },
], async (k) => {
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
  const at = 16 * 900;
  k.platform.mic.feed(all.subarray(0, at), 16_000);
  await soon(async () => got(k, 'realtimeInput').filter((/** @type {any} */ m) => m.realtimeInput.audio).length >= 3, 10_000);
  drop(k);
  await ready(k);
  k.platform.mic.feed(all.subarray(at), 16_000);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  const [first, second] = perConnection(k);
  assert.deepEqual([second[0], second.length, second[2]], ['start', 3, 'end']);
  assert.ok(Number(second[1]) > Number(first[1]) + 500, `${first} | ${second}`);
  assert.ok(Number(second[1]) >= 1350, `all of it: ${second[1]} ms`);
  assert.deepEqual(await heard(k), [ASK]);
}));

test('the link drops while they are still asking, some of its words come, and they end before the next session is up: the cut words are written, then the whole line on them', () => live([
  { heard: 'Where should we', heardFirst: true, heardAfter: ' eat tonight', said: 'At the pier.', audio: tone(0.2) },
], async (k) => {
  const came = hearing(k);
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
  k.platform.mic.feed(all.subarray(0, 16 * 1000), 16_000);
  await soon(async () => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityStart), 10_000);
  await came(1);
  const open = holdSetup(k);
  drop(k);
  await gone(k);
  await wait(400); // the next connection has begun, its setup held
  k.platform.mic.feed(all.subarray(16 * 1000), 16_000);
  await soon(async () => (await turnsEnded(k)) === 1, 5000);
  assert.equal(k.server.connections().length, 1, 'no next session yet');
  open();
  await soon(async () => (await heard(k)).at(-1) === 'Where should we eat tonight', 10_000);
  // The line with the cut words, then the next session's own first words and its last on that line: one line in the talk.
  assert.deepEqual([await heard(k), await lines(k), named(k, 1)], [['Where should we✂', 'Where should we', 'Where should we eat tonight'], ['Where should we eat tonight'], ['start', 'sound', 'end']]);
  // No wait was set for what ended into no session: it would have held it until that wait ran out.
  assert.deepEqual((await k.events(['error'])).filter((/** @type {any} */ e) => e.data.kind === 'live-silent'), []);
}));

// The cut words are written as the next session takes the turn: it may drop before it writes a word, and no other may come.
const CUT_OFF = { heard: 'Where should we', heardFirst: true, said: 'Never.', delayMs: 8000 };
test('the link drops while they speak, they end in the gap, the next session drops before it writes their words, and no other comes: the cut words stand in the talk', () => live([
  CUT_OFF,
  { said: 'Never.', delayMs: 8000 },
], async (k) => {
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
  k.platform.mic.feed(all.subarray(0, 16 * 1000), 16_000);
  await soon(async () => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityStart), 10_000);
  await wait(100);
  Object.assign(CUT_OFF, { heard: undefined, heardFirst: false }); // the next session writes none of it
  const open = holdSetup(k);
  drop(k);
  await gone(k);
  k.platform.mic.feed(all.subarray(16 * 1000), 16_000);
  await soon(async () => (await turnsEnded(k)) === 1, 5000);
  open();
  await back(k);
  await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
  await wait(100);
  await k.server.stop();
  await until(() => k.agent.live.state === 'closed', 15_000);
  await idleAtOnce(k);
  assert.deepEqual(await lines(k), ['Where should we✂']);
}));

/** No other session comes: the server goes. @param {any} k */
const noOther = async (k) => {
  await k.server.stop();
  await until(() => k.agent.live.state === 'closed', 20_000);
  await idleAtOnce(k);
};

// What of their turns isn't written yet is written as they go in again, on one line, before the next session has written a word: it may drop first, and no other may come.
for (const [how, end] of /** @type {[string, (k: any) => Promise<unknown>][]} */ ([
  ['and no other session comes', noOther],
  ['and the page goes out of view', async (k) => { k.agent.hush('away'); await idleAtOnce(k); }],
])) {
  test(`two spoken turns go in again as one, the second not written yet, ${how} before the next one writes them: the words of both stand in the talk`, () => live([
    { ...NEVER, heard: 'Where should we eat?', heardFirst: true },
    { ...NEVER, heard: 'Hello?', heardFirst: true },
    { said: 'Never.', delayMs: 8000 },
  ], async (k) => {
    const came = hearing(k);
    await asked(k);
    await came(1);
    await says(k);
    await came(2);
    drop(k);
    await back(k);
    await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
    await wait(150);
    await end(k);
    assert.deepEqual(await lines(k), ['Where should we eat? Hello?']);
  }));
}

test('two spoken turns go in again as one, and the link drops twice before a session writes a word: the second drop writes nothing over them', () => live([
  { ...NEVER, heard: 'Where should we eat?', heardFirst: true },
  { ...NEVER, heard: 'Hello?', heardFirst: true },
  { said: 'Never.', delayMs: 8000 },
  { said: 'Never.', delayMs: 8000 },
], async (k) => {
  const came = hearing(k);
  await asked(k);
  await came(1);
  await says(k);
  await came(2);
  drop(k);
  await back(k);
  await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
  await wait(150);
  drop(k);
  await back(k, 3);
  await soon(async () => perConnection(k)[2]?.at(-1) === 'end', 10_000);
  await wait(150);
  await noOther(k);
  assert.deepEqual(await lines(k), ['Where should we eat? Hello?']);
}));

test('a turn said in a session that never wrote the one before it, and the link drops: the line that has the earlier words keeps them', () => live([
  { ...NEVER, heard: 'Where should we eat?', heardFirst: true },
  { said: 'Never.', delayMs: 8000 },
  { ...NEVER, heard: 'And the bay?', heardFirst: true },
  { said: 'Never.', delayMs: 8000 },
], async (k) => {
  const came = hearing(k);
  await asked(k);
  await came(1);
  drop(k);
  await back(k);
  await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
  await says(k);
  await came(2);
  drop(k);
  await back(k, 3);
  await soon(async () => perConnection(k)[2]?.at(-1) === 'end', 10_000);
  await wait(150);
  await noOther(k);
  assert.deepEqual(await lines(k), ['Where should we eat? And the bay?']);
}));

test('an earlier turn is written, they speak again and the link drops, they end in the gap, and no session writes them: the cut words stand with it', () => {
  const second = { ...NEVER, heard: 'Somewhere near', heardFirst: true };
  return live([
    { ...NEVER, heard: 'Where should we eat?', heardFirst: true },
    second,
    { said: 'Never.', delayMs: 8000 },
  ], async (k) => {
    const came = hearing(k);
    await asked(k);
    await came(1);
    const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
    k.platform.mic.feed(all.subarray(0, 16 * 1000), 16_000);
    await came(2);
    Object.assign(second, { heard: undefined, heardFirst: false }); // the next session writes none of it
    const open = holdSetup(k);
    drop(k);
    await gone(k);
    k.platform.mic.feed(all.subarray(16 * 1000), 16_000);
    await soon(async () => (await turnsEnded(k)) === 2, 5000);
    open();
    await back(k);
    await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
    await wait(150);
    await noOther(k);
    assert.deepEqual(await lines(k), ['Where should we eat? Somewhere near✂']);
  });
});

test('two spoken turns go in again as one, and the next session is lost with only their first word written again: the line keeps all their words', () => live([
  { ...NEVER, heard: 'Where should we eat?', heardFirst: true },
  { ...NEVER, heard: 'Hello?', heardFirst: true },
  { ...NEVER, heard: 'Where', heardFirst: true },
], async (k) => {
  const came = hearing(k);
  await asked(k);
  await came(1);
  await says(k);
  await came(2);
  drop(k);
  await back(k);
  await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
  await came(3);
  await noOther(k);
  assert.deepEqual(await lines(k), ['Where should we eat? Hello?']);
}));

// The next session has written only the first of the question, they say "Hello?", and it is lost before writing more: what it had written is on the line already, and the "Hello?" goes there beside it.
test('the next session has written part of their line, they say "Hello?", and it is lost too before writing more: the line keeps the question and the "Hello?"', () => live([
  { ...NEVER, heard: 'Where should we eat?', heardFirst: true },
  { ...NEVER, heard: 'Where', heardFirst: true },
  { ...NEVER, heard: 'Hello?', heardFirst: true },
  NEVER,
], async (k) => {
  const came = hearing(k);
  await asked(k);
  await came(1);
  drop(k);
  await back(k);
  await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
  await came(2);
  await says(k);
  await came(3);
  drop(k);
  await back(k, 3);
  await soon(async () => perConnection(k)[2]?.at(-1) === 'end', 10_000);
  await noOther(k);
  assert.deepEqual(await lines(k), ['Where should we eat? Hello?']);
}));

// And the other way: the next session has written more of the question than the line holds, and is lost before answering: the longer words take its place.
test('the next session writes more of their line than it holds, and is lost too: the line takes the longer words', () => live([
  { ...NEVER, heard: 'Where should we', heardFirst: true },
  { ...NEVER, heard: 'Where should we eat tonight?', heardFirst: true },
  NEVER,
], async (k) => {
  const came = hearing(k);
  await asked(k);
  await came(1);
  drop(k);
  await back(k);
  await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
  await came(2);
  drop(k);
  await back(k, 3);
  await soon(async () => perConnection(k)[2]?.at(-1) === 'end', 10_000);
  await noOther(k);
  assert.deepEqual(await lines(k), ['Where should we eat tonight?']);
}));

test('the link drops while they speak, and they are still speaking as the next session comes up: nothing is written until she answers, then their line once, whole', () => {
  const first = { heard: 'Where should we', heardFirst: true, said: 'Never.', delayMs: 8000 };
  return live([first], async (k) => {
    const came = hearing(k);
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
    k.platform.mic.feed(all.subarray(0, 16 * 1000), 16_000);
    await came(1);
    Object.assign(first, { heard: 'Where should we eat tonight', said: 'At the pier.', audio: tone(0.2), delayMs: 0 });
    drop(k);
    await back(k);
    await soon(async () => got(k, 'realtimeInput').filter((/** @type {any} */ m) => m.realtimeInput.activityStart).length === 2, 10_000);
    k.platform.mic.feed(all.subarray(16 * 1000), 16_000);
    await soon(async () => (await words(k)).includes('At the pier.'), 10_000);
    await idleAtOnce(k);
    assert.deepEqual(await heard(k), ['Where should we eat tonight']);
  });
});

test("annai's own card waits for a tap, someone talks past her and the link drops in the middle of it: the talk isn't written as theirs, and the card still waits", () => {
  const talk = { heard: 'He said the other car park', heardFirst: true, silent: true };
  return live([talk], async (k) => {
    const came = hearing(k);
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    void k.agent.confirm({ id: 'c-1', wake: 'w-1' }, { question: 'Remove the booked dinner?', options: ['Remove it', 'Not now'], no: () => null });
    await soon(async () => k.agent.kokoro.cardWaits, 5000);
    await wait(1500); // annai has said its question
    const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
    k.platform.mic.feed(all.subarray(0, 16 * 1000), 16_000);
    await came(1);
    talk.heard = 'He said the other car park, honey.';
    drop(k);
    await back(k);
    await soon(async () => got(k, 'realtimeInput').filter((/** @type {any} */ m) => m.realtimeInput.activityStart).length === 2, 10_000);
    assert.deepEqual(await heard(k), [], 'not while they still speak');
    k.platform.mic.feed(all.subarray(16 * 1000), 16_000);
    await soon(async () => (await heard(k)).length === 1, 20_000); // she lets it pass: 8 s of none
    const [line] = await k.events(['heard']);
    assert.equal(line.data.dismissed, true, 'she let it pass');
    assert.equal(k.agent.kokoro.cardWaits, true);
    k.agent.kokoro.endCard();
  });
});

test('talk that is not for her, and the link drops: it goes in again as it was, and nothing tells her to answer', () => live([
  { heard: 'No, the other car park, honey.', heardFirst: true, silent: true },
  { heard: 'No, the other car park, honey.', heardFirst: true, silent: true },
], async (k) => {
  await asked(k);
  await wait(300);
  drop(k);
  await back(k);
  await wait(800);
  assert.deepEqual([perConnection(k)[1], textsIn(k), await words(k)], [perConnection(k)[0], [], []]);
}));

for (const [when, turn, ready] of /** @type {[string, any, (k: any) => Promise<unknown>][]} */ ([
  ['before her first word', NEVER, (k) => soon(async () => textsIn(k).length === 1, 5000)],
  ['while her answer arrives', { said: ANSWER, audio: tone(5), ...ARRIVING }, (k) => until(() => k.agent.live.view.name === 'speaking', 10_000)],
])) {
  test(`a photo with a question, and the link drops ${when}: the photo goes in again before its words`, () => live([turn, { said: ANSWER, audio: tone(0.3) }], async (k) => {
    await k.ws.write(k.trip, '/files/p.webp', new TextEncoder().encode('4032x3024'), { author: 'user', type: 'image/webp', meta: { width: 4032, height: 3024 } });
    k.agent.send('What does this sign say?', { photos: [{ path: '/trip/files/p.webp' }] });
    await ready(k);
    await wait(300);
    drop(k);
    await soon(async () => (await words(k)).includes(ANSWER), 10_000);
    await idleAtOnce(k);
    const line = '[typed] What does this sign say?';
    assert.deepEqual(perConnection(k), [['photo', line], ['photo', line]]);
  }));
}

for (const [when, turns] of /** @type {[string, any[]][]} */ ([
  ['while her answer arrives', [{ said: ANSWER, audio: tone(5), ...ARRIVING }]],
  ['after "Let me check." and a lookup', [{ said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400, andThen: true }, NEVER]],
])) {
  test(`they type a question over the recap, and the link drops ${when}: the question goes in again, the recap does not`, () => live([
    { said: 'Recap: the museum, the bridge, the bay.', audio: tone(5), ...ARRIVING },
    ...turns,
    { said: ANSWER, audio: tone(0.3) },
  ], async (k) => {
    k.agent.wake(RECAP);
    await until(() => k.agent.live.view.name === 'speaking', 10_000);
    await wait(300);
    await k.agent.send(ASK);
    await soon(async () => textsIn(k).length === 2, 5000);
    await wait(700);
    drop(k);
    await soon(async () => (await words(k)).at(-1) === ANSWER, 10_000);
    await idleAtOnce(k);
    assert.deepEqual(perConnection(k)[1], [`[typed] ${ASK}`]);
  }));
}

test('a line unanswered, the link drops, and an urgent note comes while annai connects again: the note is said, then the line goes in again', () => live([
  NEVER,
  { said: FOR_USER, audio: tone(0.3) },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 1, 5000);
  await wait(50);
  drop(k);
  await gone(k);
  await k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
  await soon(async () => (await words(k)).includes(ANSWER), 15_000);
  assert.deepEqual(perConnection(k)[1].map((t) => (/from_kokoro/.test(String(t)) ? 'note' : t)), ['note', `[typed] ${ASK}`]);
}));

test("Kokoro's urgent note, and the link drops before she says anything: it goes in again", () => live([
  { said: 'It closes at four.', audio: tone(0.2) },
  NEVER,
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await soon(async () => (await words(k)).length === 1, 10_000);
  await idleAtOnce(k);
  await k.agent.channel.send('kokoro', 'The museum is open until five, not four.', 'immediate', 'tool');
  await soon(async () => textsIn(k).length === 2, 5000);
  await wait(50);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  assert.deepEqual(perConnection(k)[1].map((t) => /until five, not four/.test(String(t))), [true]);
}));

const URGENT = { kind: 'trigger', text: 'Your watch fired: the train leaves in 20 minutes.', urgent: true, fallbacks: [{ watch: 'train', text: 'Train in 20 minutes.' }] };
/** What went into the second connection: 'train' for the urgent watch, else the words. @param {any} k */
const trainFirst = (k) => perConnection(k)[1].map((t) => (/the train leaves/.test(String(t)) ? 'train' : t));

for (const [what, turn, urgent, went] of /** @type {[string, any, (k: any) => unknown, string][]} */ ([
  ['a line unanswered, an urgent watch', NEVER, (k) => k.agent.wake(URGENT), 'train'],
  ["a line unanswered, Kokoro's urgent note", NEVER, (k) => k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER), 'note'],
  ['her lookup for a line still running, an urgent watch', { said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400 }, (k) => k.agent.wake(URGENT), 'train'],
])) {
  test(`${what} goes in after it, and the link drops before she says anything more: the urgent one goes in again first, then the line`, () => live([
    turn,
    NEVER,
    { said: 'Said first.', audio: tone(0.3) },
    { said: ANSWER, audio: tone(0.3) },
  ], async (k) => {
    const calls = heldCalls(k);
    await k.agent.send(ASK);
    await soon(async () => textsIn(k).length === 1 && calls.came() === (turn.tool ? 1 : 0), 5000);
    await wait(turn.tool ? 600 : 0); // her words before the call are said
    await urgent(k);
    await soon(async () => textsIn(k).length === 2, 5000);
    await wait(50);
    drop(k);
    await gone(k);
    calls.release();
    await soon(async () => (await words(k)).includes(ANSWER), 15_000);
    assert.deepEqual(perConnection(k)[1].map((t) => (/the train leaves/.test(String(t)) ? 'train' : /from_kokoro/.test(String(t)) ? 'note' : t)), [went, `[typed] ${ASK}`]);
  }));
}

// An owed reminder says which session it went into, as a list's entry does: lost with the link, it goes first, alone, not in one text behind what waited with it.
test('the recap waits behind her answer, an urgent watch cuts in, and the link drops before she says it: the watch goes in again first, alone, then the recap', () => live([
  { said: ANSWER, audio: tone(4), ...ARRIVING },
  NEVER,
  { said: 'The train leaves soon.', audio: tone(0.3) },
  { said: 'Recap: the museum.', audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  k.agent.wake(RECAP);
  await wait(100);
  await k.agent.wake(URGENT);
  await soon(async () => textsIn(k).length === 2, 5000);
  await wait(50);
  drop(k);
  await soon(async () => (perConnection(k)[1] ?? []).length >= 2, 15_000);
  assert.deepEqual(perConnection(k)[1].slice(0, 2).map((t) => [/the train leaves/.test(String(t)), /Tell the recap/.test(String(t))]), [[true, false], [false, true]]);
}));

/** Holds the next session's setup until release(). @param {any} k */
const holdSetup = (k) => {
  const c = k.agent.live.c;
  const setup = c.setup;
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  c.setup = async (/** @type {any[]} */ ...a) => { await gate; return setup(...a); };
  return () => release();
};
for (const [when, still, went] of /** @type {[string, boolean, string[]][]} */ ([
  ['and they speak meanwhile: what they say is heard, and goes in after the note', false, ['note', 'start', 'sound', 'end']],
  ['and they are still speaking as the next session is up: their turn ends there, before the note', true, ['start', 'sound', 'end', 'note']],
])) {
  test(`an urgent note comes while annai connects again, ${when}`, () => live([
    { said: 'Hello.', audio: tone(0.2) },
    { said: FOR_USER, audio: tone(0.3) },
    { heard: 'And the bay?', said: ANSWER, audio: tone(0.3) },
  ], async (k) => {
    await k.agent.send('Hi.');
    await soon(async () => (await words(k)).length === 1, 10_000);
    await idleAtOnce(k);
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    const open = holdSetup(k);
    drop(k);
    await gone(k);
    await k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
    if (still) {
      const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
      k.platform.mic.feed(all.subarray(0, 16 * 1300), 16_000);
      await wait(400);
    } else await says(k);
    open();
    await soon(async () => (await words(k)).includes(ANSWER), 15_000);
    assert.deepEqual(named(k, 1), went);
  }));
}

for (const [what, begin] of /** @type {[string, (k: any) => unknown][]} */ ([['the recap', (k) => k.agent.wake(RECAP)], ['her answer to a line', (k) => k.agent.send(ASK)]])) {
  test(`an urgent watch cuts ${what}, and the link drops as she says it: the watch goes in again, and what it cut stays cut, as with the link up`, () => live([
    { said: ANSWER, audio: tone(5), ...ARRIVING },
    { said: 'The train leaves in 20 minutes, from platform two.', audio: tone(5), ...ARRIVING },
    { said: 'The train leaves in 20 minutes.', audio: tone(0.3) },
  ], async (k) => {
    begin(k);
    await until(() => k.agent.live.view.name === 'speaking', 10_000);
    await wait(300);
    await k.agent.wake(URGENT);
    await soon(async () => (await words(k)).length === 1 && k.agent.live.view.name === 'speaking', 10_000);
    await wait(300);
    drop(k);
    await soon(async () => (await words(k)).includes('The train leaves in 20 minutes.'), 10_000);
    await idleAtOnce(k);
    await wait(300);
    assert.deepEqual(trainFirst(k), ['train']);
  }));
}

test('a piece annai says cuts the end of her answer with their next line unanswered, and the link drops: that line goes in again', () => live([
  { said: ANSWER, audio: tone(4), interruptOn: 'activity' },
  NEVER,
  { said: 'Ten minutes on.', audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  await k.agent.send('And the bay?');
  await soon(async () => textsIn(k).length === 2, 5000);
  assert.equal(k.agent.live.giveWay(), true);
  await wait(50);
  drop(k);
  await soon(async () => (await words(k)).includes('Ten minutes on.'), 10_000);
  assert.deepEqual(perConnection(k)[1], ['[typed] And the bay?']);
}));

test('a line unanswered, the link drops, and they type another while annai connects again: both go in as one text, in the order they came', () => live([
  NEVER,
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 1, 5000);
  await wait(50);
  drop(k);
  await gone(k);
  await k.agent.send('And the cafe?');
  await soon(async () => (await words(k)).includes(ANSWER), 15_000);
  await idleAtOnce(k);
  assert.deepEqual([perConnection(k)[1], await words(k)], [[`[typed] ${ASK}\n[typed] And the cafe?`], [ANSWER]]);
}));

// Her urgent line is said whole: the microphone is deaf while it plays, link or none (the cut came back when "deaf" asked for a session).
test('in the car, her urgent line has all come and still plays as the link drops: what they say over it does not cut it', () => live([
  { said: FOR_USER, audio: tone(2) },
  { heard: 'And the bay?', said: ANSWER, audio: tone(0.3) },
], async (k) => {
  k.voice.route = async () => 'car'; // where speaking cuts her
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await wait(50); // the route read
  await k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(100);
  drop(k);
  await gone(k);
  await say(k, 'where-eat');
  await soon(async () => (await words(k)).length > 0, 10_000);
  assert.deepEqual((await talk(k)).map((l) => [l.text, l.cut]), [[FOR_USER, false]]);
}));

test('a question asked aloud waits to go in again behind an urgent note, and the session closes: the next one does not hear it', () => live([
  { ...NEVER, heard: ASK },
  { said: FOR_USER, audio: tone(3) },
  { said: 'Ten minutes on.', audio: tone(0.3) },
], async (k) => {
  await asked(k);
  await wait(50);
  drop(k);
  await gone(k);
  await k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  k.agent.live.close('voice off');
  await k.agent.send('And the bay?');
  await soon(async () => (await words(k)).includes('Ten minutes on.'), 10_000);
  await idleAtOnce(k);
  assert.deepEqual(perConnection(k).at(-1), ['[typed] And the bay?']);
}));

test('a question asked aloud waits to go in again behind an urgent note, and they type another over the note: both are answered, in the order they came', () => live([
  { ...NEVER, heard: ASK },
  { said: FOR_USER, audio: tone(3) },
  { heard: ASK, said: ANSWER, audio: tone(0.3) },
  { said: 'Ten minutes on.', audio: tone(0.3) },
], async (k) => {
  await asked(k);
  await wait(50);
  drop(k);
  await gone(k);
  await k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await k.agent.send('And the bay?');
  await soon(async () => (await words(k)).includes('Ten minutes on.'), 10_000);
  await idleAtOnce(k);
  assert.deepEqual(named(k, 1), ['note', 'start', 'sound', 'end', '[typed] And the bay?']);
  assert.deepEqual(await words(k), [FOR_USER, ANSWER, 'Ten minutes on.']);
}));

test('a line unanswered, the link drops, and they correct it aloud before annai has connected again: the line goes in again first, then what they said', () => live([
  { said: 'Hello.', audio: tone(0.2) },
  NEVER,
  { said: ANSWER, audio: tone(0.3) },
  { heard: 'And the bay?', said: 'Ten minutes on.', audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Hi.');
  await soon(async () => (await words(k)).length === 1, 10_000);
  await idleAtOnce(k);
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 2, 5000);
  await wait(50);
  const open = holdSetup(k);
  drop(k);
  await gone(k);
  await wait(400); // the next connection has begun, its setup held: the whole sentence is said while there is none
  await say(k, 'where-eat');
  await soon(async () => (await turnsEnded(k)) === 1, 5000);
  open();
  await soon(async () => (await words(k)).includes('Ten minutes on.'), 15_000);
  assert.deepEqual(perConnection(k)[1].filter((x) => typeof x === 'string'), [`[typed] ${ASK}`, 'start', 'end']);
  // No wait was set for what was said into no session: it would have held everything until it ran out.
  assert.deepEqual((await k.events(['error'])).filter((/** @type {any} */ e) => e.data.kind === 'live-silent'), []);
}));

test('her answer cut by the drop, and they tap while annai connects again: they have the floor, and what they say goes in first, then the question she had not answered whole', () => live([
  { said: ANSWER, audio: tone(5), ...ARRIVING },
  { heard: 'And the bay?', said: 'Ten minutes on.', audio: tone(0.3) },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  drop(k);
  await gone(k);
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await back(k);
  await wait(400);
  await say(k, 'where-eat');
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  assert.deepEqual(named(k, 1), ['start', 'sound', 'end', `[typed] ${ASK}`]);
}));

test('the same, and they say nothing after the tap: the question goes in again once the floor it gives is over', () => live([
  { said: ANSWER, audio: tone(5), ...ARRIVING },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  drop(k);
  await gone(k);
  k.agent.tap();
  const at = Date.now();
  await soon(async () => textsIn(k).length === 2, 10_000);
  assert.ok(Date.now() - at >= 1900, `${Date.now() - at} ms after the tap`);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
}));

test('she wrote the note they asked for, and the link drops as she says so: it is not asked for again', () => live([
  { said: 'Let me note that.', audio: tone(0.3), tool: { name: 'write', args: { path: '/trip/notes/lighthouse.md', content: 'See the lighthouse.' } }, endAt: 400, andThen: true },
  { said: 'Noted: the lighthouse is on the list.', audio: tone(5), ...ARRIVING },
], async (k) => {
  await k.agent.send('Note that we want to see the lighthouse.');
  await soon(async () => got(k, 'toolResponse').length === 1 && (await words(k)).length === 1, 10_000);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  drop(k);
  await back(k);
  await wait(600);
  assert.deepEqual([perConnection(k)[1], got(k, 'toolResponse').length], [[], 1]);
}));

test('she passed their question on without a word, Kokoro still works on it, and the link drops: Kokoro is not asked twice', () => live([
  { heard: 'Where can we eat tonight?', heardFirst: true, tool: { name: 'tell_kokoro', args: { text: 'Where can we eat tonight?' } } },
  { said: 'One moment.', audio: tone(0.3) },
], async (k) => {
  await asked(k);
  await soon(async () => got(k, 'toolResponse').length === 1, 10_000);
  drop(k);
  await back(k);
  await wait(600);
  assert.deepEqual(perConnection(k)[1], []);
}, { hold: async () => { await wait(4000); }, kokoro: [{ rules: [{ match: '.', reply: asleep }] }] }));

test('a line typed while she talks, then a tap to hush her, and the link drops before she answers it: it goes in again', () => live([
  { said: ANSWER, audio: tone(5), endAt: 200 },
  NEVER,
  { said: 'Ten minutes on.', audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(1200);
  await k.agent.send('And the bay?');
  await soon(async () => textsIn(k).length === 2, 5000);
  k.agent.tap();
  await wait(100);
  drop(k);
  await soon(async () => (await words(k)).includes('Ten minutes on.'), 10_000);
  await idleAtOnce(k, GATHER.tap * 1000 + 2000); // Kokoro waits that long after a tap for their words, before his turn on what they typed
  assert.deepEqual(perConnection(k)[1], ['[typed] And the bay?']);
}));

test('the same, and no answer comes within the silent limit before the link drops: it goes in again', () => live([
  { said: ANSWER, audio: tone(5), endAt: 200 },
  { ...NEVER, delayMs: 100_000 },
  { said: 'Ten minutes on.', audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(1200);
  await k.agent.send('And the bay?');
  await soon(async () => textsIn(k).length === 2, 5000);
  k.agent.tap();
  await soon(async () => (await silences(k)).length === 1, 15_000); // nothing is asked: she was stopped
  drop(k);
  await soon(async () => (await words(k)).includes('Ten minutes on.'), 10_000);
  await idleAtOnce(k);
  assert.deepEqual(perConnection(k)[1], ['[typed] And the bay?']);
}));

test('voice goes off as she is about to speak, and the link drops: nothing of it is left for the next session', () => live([
  { said: ANSWER, audio: tone(5), saidAt: 4000 },
  { said: 'Ten minutes on.', audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 1, 5000);
  await wait(120);
  k.agent.live.closeSoon('voice off');
  drop(k);
  await until(() => k.agent.live.state === 'closed', 5000);
  await wait(300);
  await k.agent.send('And the bay?');
  await soon(async () => (await words(k)).includes('Ten minutes on.'), 10_000);
  assert.deepEqual(perConnection(k).at(-1), ['[typed] And the bay?']);
}));

test('a second drop before she answers: it goes in again into each session, once', () => live([
  { ...NEVER, heard: ASK },
  { ...NEVER, heard: ASK },
  { heard: ASK, said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await asked(k);
  await wait(50);
  drop(k);
  await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
  await wait(50);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  const [first, second, third] = perConnection(k);
  assert.deepEqual([second, third], [first, first]);
  assert.deepEqual([await heard(k), await words(k)], [[ASK], [ANSWER]]);
}));

/** "Let me check." and a lookup, whose answer to it never comes. */
const LOOKS = { said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400, andThen: true };
// The end of "Let me check." is no turn that shows the link is well: counted as one, a link that drops at each lookup opened sessions without end, 15 in 20 s.
test('the link drops at each lookup she makes for their line: it gives up after three tries, with the one card', () => live(
  Array.from({ length: 8 }, (_, i) => (i % 2 ? NEVER : LOOKS)),
  async (k) => {
    let n = 0;
    const each = setInterval(() => {
      const r = got(k, 'toolResponse').length;
      if (r > n) { n = r; drop(k); }
    }, 10);
    try {
      await k.agent.send(ASK);
      await soon(async () => cards(k).length > 0 || k.server.connections().length > 4, 20_000);
      await wait(300);
    } finally {
      clearInterval(each);
    }
    assert.deepEqual([k.server.connections().length, cards(k), k.agent.live.state], [4, ['If no answer comes, send your message again.'], 'closed']);
  }));

test('a question answered whole, then the link drops: nothing goes in again', () => live([
  { heard: ASK, said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await asked(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  drop(k);
  await back(k);
  await wait(400);
  assert.deepEqual(perConnection(k)[1], []);
}));

test('OpenAI Realtime: a question asked aloud, and the link drops while her answer is still coming in: its sound goes in again', () => live([
  { ...NEVER, heard: ASK, audio: tone(5) }, // this stand-in answers at once: her answer is long enough to be coming in still
  { heard: ASK, said: ANSWER, audio: tone(0.3) },
], async (k) => {
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await say(k, 'where-eat');
  const appended = () => k.server.received().filter((/** @type {any} */ m) => m.type === 'input_audio_buffer.append').length;
  const commits = () => k.server.received().filter((/** @type {any} */ m) => m.type === 'input_audio_buffer.commit').length;
  await soon(async () => commits() === 1, 10_000);
  const n = appended();
  drop(k);
  await soon(async () => commits() === 2, 10_000);
  assert.equal(appended(), 2 * n);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
}, { live: { type: 'openai-realtime' } }));

// What a call did is let go with what it was for, and their turn's sound follows them into any next connection.

const LIGHTHOUSE = { name: 'write', args: { path: '/trip/notes/lighthouse.md', content: 'See the lighthouse.' } };

test('they ask for a note over the recap, she writes it, and the link drops as she says so: neither the line nor the recap goes in again', () => live([
  { said: 'Recap: the museum, the bridge, the bay.', audio: tone(5), ...ARRIVING },
  { said: 'Let me note that.', audio: tone(0.3), tool: LIGHTHOUSE, endAt: 400, andThen: true },
  { said: 'Noted: the lighthouse is on the list.', audio: tone(5), ...ARRIVING },
], async (k) => {
  k.agent.wake(RECAP);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  await k.agent.send('Note that we want to see the lighthouse.');
  await soon(async () => got(k, 'toolResponse').length === 1 && (await words(k)).includes('Let me note that.'), 10_000);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  drop(k);
  await back(k);
  await wait(600);
  assert.deepEqual(perConnection(k)[1], []);
}));

test('her call for what they asked before ends after they ask something else, and the link drops: what they ask now goes in again', () => live([
  { tool: LIGHTHOUSE },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  const calls = heldCalls(k);
  await k.agent.send('Note that we want to see the lighthouse.');
  await until(() => calls.came() === 1, 5000);
  await k.agent.send(ASK);
  await wait(100);
  assert.equal(textsIn(k).length, 1, 'it waits for her call');
  calls.release();
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  await wait(50);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  assert.deepEqual(perConnection(k)[1], [`[typed] ${ASK}`]);
}));

// What a call does is let go with what she had as she made it, never what went in while it ran (review Y19: a typed line waits for her call now, so it is speech begun before it).
test('they begin to speak before her write comes and end while it runs, the write is done, and the link drops: what they said goes in again', () => live([
  { said: 'Never.', delayMs: 60_000 },
  { said: 'Never either.', delayMs: 60_000 },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  const calls = heldCalls(k);
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await k.agent.send('Note that we want to see the lighthouse.');
  await wait(100);
  const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
  k.platform.mic.feed(all.subarray(0, 16 * 1300), 16_000);
  await soon(async () => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityStart), 10_000);
  k.server.goOn({ said: 'Let me note that.', audio: tone(0.3), tool: LIGHTHOUSE, endAt: 400 });
  await soon(async () => calls.came() === 1, 5000);
  k.platform.mic.feed(all.subarray(16 * 1300), 16_000);
  await soon(async () => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityEnd), 10_000);
  await wait(500);
  calls.release();
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  await wait(100);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  assert.deepEqual(named(k, 1), ['start', 'sound', 'end']);
}));

test('her call for what they asked is refused, and the link drops before she says so: nothing was done, so it goes in again', () => live([
  { tool: { name: 'write', args: { path: '/nowhere/lighthouse.md', content: 'See the lighthouse.' } }, andThen: true },
  NEVER,
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Note that we want to see the lighthouse.');
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  assert.match(JSON.stringify(got(k, 'toolResponse')[0]), /That's a bigger change/);
  await wait(50);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  assert.deepEqual(perConnection(k)[1], ['[typed] Note that we want to see the lighthouse.']);
}));

// A call that did something lets go of what went in before it, never of what still waits for the session.
test('she writes what they asked for while what they said after it waits to go in: what they said still goes in', () => live([
  NEVER,
  { said: 'Let me note that.', audio: tone(0.3), tool: { name: 'write', args: { path: '/trip/notes/lighthouse.md', content: 'See the lighthouse.' } }, endAt: 400, andThen: true },
  { said: 'Noted.', audio: tone(0.3) },
  { heard: 'And the bay?', said: ANSWER, audio: tone(0.3) },
], async (k) => {
  const NOTE_IT = 'Note that we want to see the lighthouse.';
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await k.agent.send(NOTE_IT);
  await soon(async () => textsIn(k).length === 1, 5000);
  await wait(50);
  const open = holdSetup(k);
  drop(k);
  await gone(k);
  await say(k, 'where-eat');
  open();
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  assert.deepEqual(named(k, 1), [`[typed] ${NOTE_IT}`, 'start', 'sound', 'end']);
}));

test('her call comes in a turn she had begun before they asked something else, and the link drops: what they ask now goes in again', () => live([
  { said: 'Let me note that for you.', audio: tone(2.4), gap: { at: 48_000, ms: 1200 }, tool: LIGHTHOUSE, interruptOn: 'activity' },
  NEVER,
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Note that we want to see the lighthouse.');
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(200);
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 2, 5000);
  assert.equal(got(k, 'toolResponse').length, 0, 'the call comes after the question');
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  await wait(50);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  assert.deepEqual(perConnection(k)[1], [`[typed] ${ASK}`]);
}));

test('her call for what they asked ends while it waits to go in again: it is done, so it does not go in', () => live([
  { tool: LIGHTHOUSE },
  { said: FOR_USER, audio: tone(3) },
  { said: 'Noted twice.', audio: tone(0.3) },
], async (k) => {
  const calls = heldCalls(k);
  await k.agent.send('Note that we want to see the lighthouse.');
  await until(() => calls.came() === 1, 5000);
  drop(k);
  await gone(k);
  await k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  calls.release();
  await soon(async () => (await words(k)).includes(FOR_USER), 10_000);
  await idleAtOnce(k);
  await wait(300);
  assert.deepEqual(perConnection(k)[1].map((t) => /from_kokoro/.test(String(t))), [true]);
}));

/** The recap cut by a drop, and a line typed while annai connects again: she is saying her answer to the line, and the recap waits to go in again. @param {any} k */
const recapWaits = async (k) => {
  k.agent.wake(RECAP);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  drop(k);
  await gone(k);
  await k.agent.send(ASK);
  await back(k);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
};
const RECAPS = { said: 'Recap: the museum, the bridge, the bay.', audio: tone(5), ...ARRIVING };

test('the recap waits to go in again behind her answer to a line, and voice goes off in the quiet tail of that answer: the recap is handed on, once', () => live([
  RECAPS,
  { said: ANSWER, audio: join(tone(0.4), zeros(2)) },
], async (k) => {
  const seen = /** @type {any[]} */ ([]);
  const owed = k.agent.live.c.owed;
  k.agent.live.c.owed = (/** @type {any[]} */ notes) => { seen.push(...notes); return owed(notes); };
  await recapWaits(k);
  await wait(700);
  assert.equal(k.agent.live.view.name, 'speaking', 'in its quiet tail');
  k.agent.live.close('voice off');
  assert.deepEqual(seen.map((w) => w.text), [RECAP.text]);
}));

test('the recap waits to go in again behind her answer to a line, and they tap in that answer and say nothing: it goes in once the floor the tap gives is over, as anything that waits does', () => live([
  RECAPS,
  { said: ANSWER, audio: tone(5), endAt: 200 },
  { said: 'Recap: the museum.', audio: tone(0.3) },
], async (k) => {
  await recapWaits(k);
  k.agent.tap();
  const at = Date.now();
  await soon(async () => perConnection(k)[1].length === 2, 10_000);
  assert.ok(Date.now() - at >= 1900, `${Date.now() - at} ms after the tap`);
  await soon(async () => (await words(k)).at(-1) === 'Recap: the museum.', 15_000);
  assert.deepEqual(perConnection(k)[1].map((t) => /Tell the recap/.test(String(t))), [false, true]);
}));

test('they are speaking as a silent session is replaced: the next one hears their turn from its start', () => live([
  { silent: true },
  { heard: 'Where should we eat?', said: 'At the pier.', audio: tone(0.3) },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
  const at = 16 * 900;
  k.platform.mic.feed(all.subarray(0, at), 16_000);
  await soon(async () => got(k, 'realtimeInput').filter((/** @type {any} */ m) => m.realtimeInput.audio).length >= 3, 10_000);
  await k.agent.send(ASK);
  await back(k);
  k.platform.mic.feed(all.subarray(at), 16_000);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  const [first, second] = perConnection(k);
  assert.deepEqual(second.map((x) => (typeof x === 'number' ? 'sound' : x)), ['start', 'sound', 'end', `[typed] ${ASK}`]);
  assert.ok(Number(second[1]) >= 1350, `all of it: ${second[1]} ms after ${first}`);
}, { agent: { secondMs: 125 }, live: { secondMs: 1000 } }));

for (const [when, finish] of /** @type {[string, boolean][]} */ ([['they are still speaking', false], ['they have finished', true]])) {
  test(`the link drops while they are still asking, and it does not come back, ${when} by then: the words heard so far are written once, cut (✂)`, () => live([
    { heard: 'Where should we', heardFirst: true },
  ], async (k) => {
    const came = hearing(k);
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
    const at = 16 * 1300;
    k.platform.mic.feed(all.subarray(0, at), 16_000);
    await soon(async () => got(k, 'realtimeInput').filter((/** @type {any} */ m) => m.realtimeInput.audio).length >= 3, 10_000);
    await came(1);
    drop(k);
    await k.server.stop(); // nothing to connect to
    await gone(k);
    await wait(20);
    if (finish) k.platform.mic.feed(all.subarray(at), 16_000);
    await until(() => k.agent.live.state === 'closed', 10_000);
    await idleAtOnce(k);
    assert.deepEqual(await heard(k), ['Where should we✂']);
  }));
}

test("Kokoro's note cut by the drop: it goes in again, once, alone", () => live([
  { said: 'It closes at four.', audio: tone(0.2) },
  { said: FOR_USER, audio: tone(5), ...ARRIVING },
  { said: FOR_USER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await soon(async () => (await words(k)).length === 1, 10_000);
  await idleAtOnce(k);
  await k.agent.channel.send('kokoro', NOTE, 'append', 'tool', undefined, undefined, FOR_USER);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  drop(k);
  await soon(async () => (await words(k)).at(-1) === FOR_USER, 10_000);
  await idleAtOnce(k);
  assert.deepEqual(perConnection(k)[1].map((t) => /from_kokoro/.test(String(t))), [true]);
}));

// Whatever she hasn't begun on stays, whatever they say or type next, and wherever it stood when the link went.

for (const [when, second] of /** @type {[string, boolean][]} */ ([['before the drop (a pause cut it in two)', false], ['while annai connects again ("hello?")', true]])) {
  test(`they ask aloud and speak again ${when}, with nothing of hers: both go in as one turn, from the first word, answered once`, () => live([
    { ...NEVER, heard: ASK },
    ...(second ? [] : [{ ...NEVER, heard: ASK }]),
    { heard: ASK, said: ANSWER, audio: tone(0.3) },
  ], async (k) => {
    await asked(k);
    if (!second) await says(k);
    await wait(50);
    drop(k);
    if (second) {
      await gone(k);
      await says(k);
    }
    await soon(async () => (await words(k)).includes(ANSWER), 10_000);
    await idleAtOnce(k);
    await wait(300);
    assert.deepEqual(named(k, 1), ['start', 'sound', 'end']);
    assert.ok(soundIn(k, 1) >= (second ? 2 : 1) * soundIn(k, 0), `both: ${soundIn(k, 1)} ms after ${soundIn(k, 0)}`);
    assert.deepEqual([await words(k), await heard(k)], [[ANSWER], [ASK]]);
  }));
}

test('they ask aloud, nothing comes, and the link drops as they speak again, on into the next session: it hears both as one turn, from the first word', () => live([
  { ...NEVER, heard: ASK },
  { heard: ASK, said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await asked(k);
  const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
  k.platform.mic.feed(all.subarray(0, 16 * 1300), 16_000);
  await soon(async () => got(k, 'realtimeInput').filter((/** @type {any} */ m) => m.realtimeInput.activityStart).length === 2, 10_000);
  drop(k);
  await back(k);
  k.platform.mic.feed(all.subarray(16 * 1300), 16_000);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  assert.deepEqual([named(k, 1), await words(k)], [['start', 'sound', 'end'], [ANSWER]]);
  assert.ok(soundIn(k, 1) >= 2700, `both turns: ${soundIn(k, 1)} ms`);
}));

test('a line unanswered, then they speak twice, and the link drops: the line goes in, then what they said as one turn; each is answered, nothing twice', () => live([
  { said: 'Hello.', audio: tone(0.2) },
  NEVER,
  NEVER,
  NEVER,
  { said: 'Ten minutes on.', audio: tone(0.3) },
  { heard: 'And the bay?', said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Hi.');
  await soon(async () => (await words(k)).length === 1, 10_000);
  await idleAtOnce(k);
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 2, 5000);
  await says(k);
  await says(k);
  await wait(50);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 15_000);
  await idleAtOnce(k);
  await wait(300);
  assert.deepEqual([named(k, 1), await words(k)], [[`[typed] ${ASK}`, 'start', 'sound', 'end'], ['Hello.', 'Ten minutes on.', ANSWER]]);
  assert.ok(soundIn(k, 1) >= 2700, `both turns: ${soundIn(k, 1)} ms`);
}));

test('turns she never rules on, as music gives, are kept to what one turn can hold (15.5 s) before the last one, however many there were', () => live([
  { silent: true },
], async (k) => {
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  const some = cat(await clip('where-eat'), await clip('where-lunch'));
  const long = cat(quiet(0.3), some, some, some, some, quiet(1));
  for (let i = 1; i <= 3; i++) {
    k.platform.mic.feed(long, 16_000);
    await soon(async () => (await turnsEnded(k)) === i && perConnection(k)[0].filter((x) => x === 'end').length === i, 10_000);
  }
  const ms = perConnection(k)[0].filter((x) => typeof x === 'number').map(Number);
  assert.ok(ms.length === 3 && ms[0] + ms[1] > 15_500 && ms[1] < 15_500, `the turns before the last are ${ms} ms`);
  drop(k);
  await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
  assert.deepEqual(named(k, 1), ['start', 'sound', 'end']);
  assert.ok(Math.abs(soundIn(k, 1) - ms[1] - ms[2]) < 200, `the last two: ${soundIn(k, 1)} ms of ${ms}`);
}));

// A turn run to the 15 s cap holds more than 15 s (15,104 ms, with what the microphone kept before it), and stays with the one said after it.
test('a turn run to the cap and the words said after it, and the link drops: both go in again, as one turn', () => live([
  { silent: true },
], async (k) => {
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  const some = cat(await clip('where-eat'), await clip('where-lunch'));
  const parts = [quiet(0.3)];
  for (let n = 0; n < 16 * 18_000; n += some.length) parts.push(some);
  k.platform.mic.feed(cat(...parts, quiet(1)), 16_000);
  await soon(async () => (await turnsEnded(k)) === 2 && perConnection(k)[0].filter((x) => x === 'end').length === 2, 10_000);
  const ms = perConnection(k)[0].filter((x) => typeof x === 'number').map(Number);
  assert.ok(ms[0] > 15_000, `the first turn ran to the cap: ${ms} ms`);
  drop(k);
  await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
  assert.deepEqual(named(k, 1), ['start', 'sound', 'end']);
  assert.ok(Math.abs(soundIn(k, 1) - ms[0] - ms[1]) < 200, `both: ${soundIn(k, 1)} ms of ${ms}`);
}));

// What they say or send while she looks something up waits for what she says after it (test/unit/live-look-waits.test.js): a drop meanwhile finds what the look-up was for unanswered, and both go in, theirs first in the order they came.
for (const [what, begin, over, again] of /** @type {[string, (k: any) => unknown, string, string[]][]} */ ([
  ['their question, and they say "Thanks."', (k) => k.agent.send(ASK), 'Thanks.', [`[typed] ${ASK}\n[typed] Thanks.`]],
  ['the recap, and they say "Thanks."', (k) => k.agent.wake(RECAP), 'Thanks.', ['[typed] Thanks.', 'recap']],
  ['what they asked, and they correct it', (k) => k.agent.send('Add dinner at seven.'), 'No wait, make that eight.', ['[typed] Add dinner at seven.\n[typed] No wait, make that eight.']],
])) {
  test(`she looks something up for ${what}, and the link drops: both go in, once each`, () => live([
    { said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400 },
    { said: ANSWER, audio: tone(0.3) },
    { said: 'You are welcome.', audio: tone(0.3) },
  ], async (k) => {
    const calls = heldCalls(k);
    begin(k);
    await soon(async () => calls.came() === 1 && (await words(k)).length === 1, 5000);
    await k.agent.send(over);
    await wait(100);
    drop(k);
    await gone(k);
    calls.release();
    await soon(async () => (await words(k)).includes(again.length > 1 ? 'You are welcome.' : ANSWER), 15_000);
    await wait(300);
    assert.deepEqual([perConnection(k)[0].length, named(k, 1)], [1, again]);
  }));
}

// A look-up of a session that is gone works for nothing any more: what she says in the next counts for what went in there, though the old call still runs.
test("the lost session's look-up still runs, and she answers what it was for in the next: a second drop sends nothing of it again", () => live([
  { heard: ASK, said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400 },
  { heard: ASK, said: ANSWER, audio: tone(0.3) },
], async (k) => {
  const calls = heldCalls(k);
  await asked(k);
  await soon(async () => calls.came() === 1 && (await words(k)).length === 1, 5000);
  const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
  k.platform.mic.feed(all.subarray(0, 16 * 1300), 16_000);
  await until(() => k.agent.live.view.name === 'hearing', 10_000);
  drop(k);
  await back(k); // they are still speaking: both turns go in
  k.platform.mic.feed(all.subarray(16 * 1300), 16_000);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await wait(500);
  await says(k); // the lost session's call still runs: it holds nothing back
  await soon(async () => perConnection(k)[1].filter((x) => x === 'end').length === 2, 5000);
  await soon(async () => (await words(k)).length === 3, 10_000);
  await wait(500);
  drop(k);
  await back(k, 3);
  calls.release(); // what waits goes in once the lost session's call has ended
  await wait(500);
  assert.deepEqual(perConnection(k)[2], []);
}));

// An urgent note and annai's reminder don't wait while she looks something up: what she says to one is no answer to what she looks up (review Y18).
for (const [what, over] of /** @type {[string, (k: any) => unknown][]} */ ([
  ["Kokoro's urgent note", (k) => k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER)],
  ["annai's urgent reminder", (k) => k.agent.wake({ kind: 'trigger', text: 'Leave now', fallbacks: [{ watch: 'ferry', text: 'Leave now for the ferry.' }], urgent: true })],
])) {
  test(`${what} goes in while she looks something up for their question, she says it, and the link drops before she says what she found: the question goes in again`, () => live([
    { said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400 },
    { said: 'Leave now for the ferry.', audio: tone(0.3) },
    { said: ANSWER, audio: tone(0.3) },
  ], async (k) => {
    const calls = heldCalls(k);
    await k.agent.send(ASK);
    await soon(async () => calls.came() === 1 && (await words(k)).length === 1, 5000);
    await over(k);
    await soon(async () => (await words(k)).includes('Leave now for the ferry.'), 10_000);
    await wait(1000);
    drop(k);
    await gone(k);
    calls.release();
    await soon(async () => (await words(k)).includes(ANSWER), 10_000);
    assert.deepEqual(perConnection(k)[1], [`[typed] ${ASK}`]);
  }));
}

// No provider promises her words come before the call they stand beside (Gemini's reference), and written after it they answered the question: the drop lost it.
test('her "Let me check." is written after her look-up is done, and the link drops before she says what she found: the question goes in again', () => live([
  { said: 'Let me check.', audio: tone(1), saidAt: 300, tool: { name: 'list', args: { path: '/trip/' } } },
  NEVER,
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  await wait(600); // her words have come, the call long done
  drop(k);
  await soon(async () => (perConnection(k)[1] ?? []).length >= 1, 10_000);
  assert.deepEqual(perConnection(k)[1], [`[typed] ${ASK}`]);
}));

test('they type a line while they speak, and the link drops after both: the line, sent before their turn ended, goes in again, then what they said', () => live([
  NEVER,
  NEVER,
  { said: ANSWER, audio: tone(0.3) },
  { heard: 'Where should we eat?', said: 'At the pier.', audio: tone(0.3) },
], async (k) => {
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
  k.platform.mic.feed(all.subarray(0, 16 * 1300), 16_000);
  await soon(async () => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityStart), 10_000);
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 1, 5000);
  k.platform.mic.feed(all.subarray(16 * 1300), 16_000);
  await soon(async () => (await turnsEnded(k)) === 1, 10_000);
  await wait(50);
  drop(k);
  await soon(async () => (await words(k)).includes('At the pier.'), 15_000);
  assert.deepEqual(named(k, 1), [`[typed] ${ASK}`, 'start', 'sound', 'end']);
}));

// Theirs go in in the order they came: the newer one, sent while the older waits for the lost session's lookup to end, must not overtake it, and she reads both before she does either.
test('a line waits behind the lost session\'s lookup, and they call it off with another typed line: both go in as one text, the older first', () => live([
  { said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } } },
  { said: 'Added.', audio: tone(0.3) },
  { said: 'Skipped.', audio: tone(0.3) },
], async (k) => {
  const calls = heldCalls(k);
  await k.agent.send('Add a museum at 3.');
  await soon(async () => calls.came() === 1, 5000);
  drop(k);
  await back(k);
  await k.agent.send('Actually, skip the museum.');
  await wait(500);
  assert.deepEqual(perConnection(k)[1], [], 'neither has gone in: the older one waits');
  calls.release();
  await soon(async () => (await words(k)).includes('Added.'), 15_000);
  assert.deepEqual(perConnection(k)[1], ['[typed] Add a museum at 3.\n[typed] Actually, skip the museum.']);
}));

for (const [what, over, first] of /** @type {[string, (k: any) => unknown, string[]][]} */ ([
  ['they type another while annai connects again, and a third while she answers the two', (k) => k.agent.send('And the cafe?'), [`[typed] ${ASK}\n[typed] And the cafe?`, '[typed] And the bay?']],
  ["Kokoro's urgent note comes while annai connects again, and they type another while she says it", (k) => k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER), ['note', `[typed] ${ASK}\n[typed] And the bay?`]],
])) {
  test(`a line unanswered, the link drops, ${what}: none is lost`, () => live([
    NEVER,
    { said: 'Said first.', audio: tone(3) },
    { said: 'Ten minutes on.', audio: tone(0.3) },
    { said: ANSWER, audio: tone(0.3) },
  ], async (k) => {
    await k.agent.send(ASK);
    await soon(async () => textsIn(k).length === 1, 5000);
    await wait(50);
    drop(k);
    await gone(k);
    await over(k);
    await until(() => k.agent.live.view.name === 'speaking', 10_000);
    await k.agent.send('And the bay?');
    await soon(async () => (await words(k)).includes('Ten minutes on.'), 15_000);
    await idleAtOnce(k);
    assert.deepEqual(named(k, 1), first);
  }));
}

// A line that has to wait cuts nothing: cut, her note went silent for the rest of its sound with nothing going in (the provider holds its turn until that sound would have ended).
test("a line waits behind an urgent note, and they type another over her saying it: she says the note whole, and both lines go in after it, as one text in order", () => live([
  NEVER,
  { said: 'Said first.', audio: tone(3) },
  { said: 'Ten minutes on.', audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 1, 5000);
  await wait(50);
  drop(k);
  await gone(k);
  await k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  /** @type {number[]} */
  const cuts = [];
  k.sessions.at(-1).cut = (/** @type {number} */ ms) => { cuts.push(ms); };
  await k.agent.send('And the bay?');
  await soon(async () => (await words(k)).includes('Ten minutes on.'), 10_000);
  await idleAtOnce(k);
  assert.deepEqual(cuts, []);
  assert.deepEqual((await talk(k)).map((l) => [l.text, l.cut]), [['Said first.', false], ['Ten minutes on.', false]]);
  assert.deepEqual(named(k, 1), ['note', `[typed] ${ASK}\n[typed] And the bay?`]);
}));

test('they tap for the recap, and type a line while she looks things up for it, and the link drops: the line goes in again, then the recap', () => live([
  { said: 'Let me look.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400 },
  { said: ANSWER, audio: tone(0.3) },
  { said: 'Recap: the museum.', audio: tone(0.3) },
], async (k) => {
  const calls = heldCalls(k);
  k.agent.wake(RECAP);
  await soon(async () => calls.came() === 1 && (await words(k)).length === 1, 5000);
  await k.agent.send(ASK);
  await wait(50);
  drop(k);
  await gone(k);
  calls.release();
  await soon(async () => (await words(k)).includes('Recap: the museum.'), 15_000);
  assert.deepEqual(named(k, 1), [`[typed] ${ASK}`, 'recap']);
}));

// Over: a call did it, or it was cut with the link up or down alike.

test('in the car they speak over the recap, and the link drops while her answer arrives: what they said goes in again, the recap they went on from does not', () => live([
  { said: 'Recap: the museum, the bridge, the bay.', audio: tone(5), ...ARRIVING },
  { heard: 'Where should we eat?', said: 'By the water, at the pier.', audio: tone(5), ...ARRIVING },
  { heard: 'Where should we eat?', said: 'At the pier.', audio: tone(0.3) },
  { said: 'Told again.', audio: tone(0.3) },
], async (k) => {
  k.voice.route = async () => 'car'; // where speaking cuts her
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  k.agent.wake(RECAP);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  await says(k);
  await until(() => k.platform.streams.length === 2 && k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  drop(k);
  await soon(async () => (await words(k)).includes('At the pier.'), 10_000);
  await idleAtOnce(k);
  await wait(300);
  assert.deepEqual(named(k, 1), ['start', 'sound', 'end']);
}));

// annai can't tell her answer from a "Just a moment." before the same call, which is no answer (live-look-waits.test.js), so where the link drops in the milliseconds the call runs, what she said is told again.
test('she says something to a line and calls already_told, and the link drops while the call runs: the line goes in again', () => live([
  { said: ANSWER, audio: tone(0.3), tool: { name: 'already_told', args: {} } },
  { said: 'Told again.', audio: tone(0.3) },
], async (k) => {
  const calls = heldCalls(k);
  await k.agent.send(ASK);
  await soon(async () => calls.came() === 1 && k.platform.streams[0]?.stopped === false, 5000);
  await wait(700); // her words are said
  drop(k);
  await until(() => k.server.openCount() === 0, 5000);
  await wait(100);
  calls.release();
  await soon(async () => (await words(k)).length === 2, 10_000);
  assert.deepEqual([perConnection(k)[1], await words(k)], [[`[typed] ${ASK}`], [ANSWER, 'Told again.']]);
}));

for (const [name, args, line] of /** @type {[string, any, string][]} */ ([
  ['tell_kokoro', { text: 'Where can we eat tonight?' }, 'Where can we eat tonight?'],
  ['show', { title: 'Museum', text: 'Open until five.' }, 'Show me when it closes.'],
  ['ask', { question: 'Which one?', options: ['The first', 'The second'] }, 'Ask me which one.'],
  ['write', LIGHTHOUSE.args, 'Note that we want to see the lighthouse.'],
  ['edit', { path: '/trip/notes/a.md', old: 'a', new: 'b' }, 'Change a to b in the note.'],
  ['patch', { path: '/trip/notes/a.json', merge: { a: 1 } }, 'Set a to 1.'],
  ['watch_cancel', { id: 'w' }, 'Never mind the reminder.'],
])) {
  const aloud = ['tell_kokoro', 'show', 'ask'].includes(name);
  test(`her ${name} for what they asked is running as the link drops, and has worked before the next session is up: it is not asked for again`, () => live([
    // Any call of hers answers a typed line, so these three are asked aloud, where only what a call did lets their words go.
    { ...(aloud ? { heard: line } : {}), tool: { name, args } },
    { said: 'Done twice.', audio: tone(0.3) },
  ], async (k) => {
    const koe = k.agent.live.c.koe;
    let release = () => {};
    let came = 0;
    let ended = 0;
    const gate = new Promise((r) => { release = () => r(undefined); });
    koe.liveCall = async () => { came++; await gate; ended++; return { content: 'Done.', isError: false }; };
    await (aloud ? asked(k) : k.agent.send(line));
    await until(() => came === 1, 5000);
    drop(k);
    await gone(k);
    release();
    await until(() => ended === 1, 5000);
    assert.equal(k.server.connections().length, 1, 'no next session yet');
    await back(k);
    await wait(500);
    assert.deepEqual(perConnection(k)[1], []);
  }));
}

for (const [what, begin, said] of /** @type {[string, (k: any) => unknown, string][]} */ ([['her answer to a line', (k) => k.agent.send(ASK), ANSWER], ['the recap', (k) => k.agent.wake(RECAP), 'Recap: the museum, the bridge, the bay.']])) {
  for (const [how, over, now, went] of /** @type {[string, (k: any) => unknown, string, string][]} */ ([['an urgent watch cuts it', (k) => k.agent.wake(URGENT), 'The train leaves in 20 minutes.', 'train'], ['they type over it', (k) => k.agent.send('And the bay?'), 'Ten minutes on.', '[typed] And the bay?']])) {
    test(`${what} is all on the phone as the link drops, she says it on, and ${how}: it stays cut, as with the link up`, () => live([
      { said, audio: tone(6) },
      { said: now, audio: tone(0.3) },
      { said: 'Told again.', audio: tone(0.3) },
    ], async (k) => {
      begin(k);
      await until(() => k.agent.live.view.name === 'speaking', 10_000);
      await wait(1500);
      drop(k);
      await until(() => k.server.openCount() === 0, 5000);
      await wait(100);
      assert.equal(k.agent.live.view.name, 'speaking', 'she says it on');
      await over(k);
      await soon(async () => (await words(k)).includes(now), 15_000);
      await idleAtOnce(k);
      await wait(500);
      assert.deepEqual([named(k, 1), k.server.connections().length], [[went], 2]);
    }));
  }

  test(`${what} is cut by the drop, an urgent watch comes while annai connects again, and the link drops once more before she tells it again: it goes in a third time`, () => live([
    { said, audio: tone(5), ...ARRIVING },
    { said: 'The train leaves in 20 minutes.', audio: tone(0.3) },
    NEVER,
    { said, audio: tone(0.3) },
  ], async (k) => {
    begin(k);
    await until(() => k.agent.live.view.name === 'speaking', 10_000);
    await wait(300);
    drop(k);
    await gone(k);
    await k.agent.wake(URGENT);
    await soon(async () => perConnection(k)[1]?.length === 2, 15_000);
    await wait(100);
    drop(k);
    await soon(async () => (await words(k)).at(-1) === said, 15_000);
    await idleAtOnce(k);
    const it = what === 'the recap' ? 'recap' : `[typed] ${ASK}`;
    assert.deepEqual([named(k, 1), named(k, 2)], [['train', it], [it]]);
  }));
}

// Until 2026-12-22 a close before she came to rest told the recap again: in text or by Kokoro at voice off, by her once the page was back.
for (const [how, close, again] of /** @type {[string, (k: any) => void, boolean][]} */ ([['the page goes out of view, and is back', (k) => k.agent.hush('away'), true], ['voice goes off', (k) => k.agent.live.close('voice off'), false]])) {
  test(`an urgent watch cuts the recap, and as she says the watch ${how}: the watch is given again, the recap stays cut`, () => live([
    { said: 'Recap: the museum, the bridge, the bay.', audio: tone(5) },
    { said: 'The train leaves in 20 minutes.', audio: tone(4) },
    { said: 'Told again.', audio: tone(0.3) },
  ], async (k) => {
    const seen = /** @type {any[]} */ ([]);
    const owed = k.agent.live.c.owed;
    k.agent.live.c.owed = (/** @type {any[]} */ notes) => { seen.push(...notes.map((n) => n.kind)); return owed(notes); };
    k.agent.wake(RECAP);
    await until(() => k.agent.live.view.name === 'speaking', 10_000);
    await wait(300);
    await k.agent.wake(URGENT);
    await soon(async () => (await words(k)).length === 1 && k.agent.live.view.name === 'speaking', 10_000);
    close(k);
    await until(() => k.agent.live.state === 'closed', 5000);
    if (again) {
      k.agent.shown();
      await soon(async () => named(k, 1).length > 0, 10_000);
      await wait(600);
    }
    assert.deepEqual([named(k, 1), seen], again ? [['train'], []] : [[], ['trigger']]);
  }));
}

// How it goes in.

test('a line unanswered, an urgent watch with no reminder goes in after it, and the link drops: the watch first, then the line', () => live([
  NEVER,
  NEVER,
  { said: 'The train leaves in 20 minutes.', audio: tone(0.3) },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 1, 5000);
  await k.agent.live.wake({ ...URGENT, fallbacks: undefined });
  await soon(async () => textsIn(k).length === 2, 5000);
  await wait(50);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 15_000);
  assert.deepEqual(named(k, 1), ['train', `[typed] ${ASK}`]);
}));

test('a question asked aloud waits to go in again behind an urgent note, and they tap on the note and say nothing: it is answered aloud', () => live([
  { ...NEVER, heard: ASK },
  { said: FOR_USER, audio: tone(3) },
  { heard: ASK, said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await asked(k);
  await wait(50);
  drop(k);
  await gone(k);
  await k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(200);
  k.agent.tap();
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  const answer = (await k.events(['out.speak'])).find((/** @type {any} */ e) => e.data.text === ANSWER);
  assert.deepEqual([named(k, 1), Boolean(answer.data.voice)], [['note', 'start', 'sound', 'end'], true]);
}));

test("a question asked aloud goes in again, and a note of Kokoro's comes before her answer: it waits for that answer", () => live([
  { ...NEVER, heard: ASK },
  { ...NEVER, heard: ASK },
], async (k) => {
  await asked(k);
  await wait(50);
  drop(k);
  await back(k);
  await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 5000);
  await k.agent.channel.send('kokoro', NOTE, 'append', 'tool', undefined, undefined, FOR_USER);
  await wait(800);
  assert.deepEqual(named(k, 1), ['start', 'sound', 'end']);
}));

test('the words of a question asked aloud had come, the link drops, and the fresh session writes none: they are written', () => live([
  { ...NEVER, heard: ASK, heardFirst: true },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await asked(k);
  await wait(600);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  assert.deepEqual(await heard(k), [ASK]);
}));

test("a session told to go (GoAway) in the middle of an answer that says nothing for the note in flight: the next one gets the note itself, not annai's ask about it", () => live([
  { said: 'Hello.', audio: tone(0.2) },
  { delayMs: 1000 },
  { said: FOR_USER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Hi.');
  await soon(async () => (await words(k)).length === 1, 10_000);
  await idleAtOnce(k);
  await k.agent.channel.send('kokoro', NOTE, 'append', 'tool', undefined, undefined, FOR_USER);
  await soon(async () => textsIn(k).length === 2, 5000);
  k.server.goAway(10);
  await soon(async () => (await words(k)).includes(FOR_USER), 10_000);
  await idleAtOnce(k);
  // The text as it went in the first time, with nothing of annai's ask joined to it (named() would call that a note too).
  assert.deepEqual([perConnection(k)[1], k.server.connections().length], [[textsIn(k)[1]], 2]);
}));

// What goes in is not in the fresh session's "conversation so far" as well: she answered it from there, and passed over the urgent note before it (real Gemini 3.8 Live, 2026-12-22).
/** The conversation each session was told of at its start. @param {any} k @returns {string[]} */
const toldOf = (k) => got(k, 'setup').map((/** @type {any} */ m) => /The conversation so far[^\n]*:\n((?:\[.*(?:\n|$))*)/.exec(m.setup.systemInstruction.parts[0].text)?.[1] ?? '');

test("the first line of a session, and what waits as the link drops, typed or said, go in and are not in the session's conversation so far; what was said before is", () => live([
  { said: 'Hello.', audio: tone(0.2) },
  NEVER,
  { ...NEVER, heard: 'Where should we eat?', heardFirst: true },
  { heard: 'Where should we eat?', said: 'At the pier.', audio: tone(0.3) },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Hi.');
  await soon(async () => (await words(k)).length === 1, 10_000);
  await idleAtOnce(k);
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 2, 5000);
  await says(k);
  await wait(100);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 15_000);
  const [first, second] = toldOf(k);
  assert.equal(first, '');
  assert.deepEqual(second.trim().split('\n'), ['[typed] "Hi."', '[you said] "Hello."']);
}));

test("a line sent while the next session's setup is being read is left out of the conversation it is told, and goes in once", () => live([
  { said: 'Hello.', audio: tone(0.2) },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Hi.');
  await soon(async () => (await words(k)).length === 1, 10_000);
  await idleAtOnce(k);
  const c = k.agent.live.c;
  const setup = c.setup;
  c.setup = async (/** @type {any[]} */ ...a) => { await wait(400); return setup(...a); };
  drop(k);
  await gone(k);
  await wait(250); // the next connection has begun to read its setup
  await k.agent.send(ASK);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  assert.deepEqual([toldOf(k)[1].includes(ASK), named(k, 1)], [false, [`[typed] ${ASK}`]]);
}));

// A spoken question carried into the next session went in as itself, so it is not in that setup: What each half sees shows it, with the words written for it last.
test('What each half sees: a spoken question that goes into the next session is there, with the words written for it last', () => live([
  { heard: 'Where should', heardAfter: ' we eat', said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400 },
  NEVER,
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await asked(k);
  await soon(async () => (await heard(k)).length === 2, 10_000);
  drop(k);
  await soon(async () => perConnection(k)[1]?.at(-1) === 'end', 10_000);
  const seen = await k.agent.sees('koe');
  assert.ok(seen.how === 'live');
  assert.deepEqual(seen.how === 'live' && seen.lines.filter((l) => l.startsWith('[heard]')), ['[heard] Where should we eat']);
}));

test('they ask aloud and speak again with nothing of hers, so the first is written, and the link drops: neither stands in the fresh session\'s conversation so far', () => live([
  { ...NEVER, heard: 'Where should we eat?', heardFirst: true },
  { ...NEVER, heard: 'Hello?' },
  { heard: 'Where should we eat? Hello?', said: 'At the pier.', audio: tone(0.3) },
], async (k) => {
  const came = hearing(k);
  await asked(k);
  await came(1);
  await says(k);
  await soon(async () => (await heard(k)).length === 1, 5000);
  drop(k);
  await soon(async () => (await words(k)).includes('At the pier.'), 10_000);
  await idleAtOnce(k);
  assert.deepEqual([toldOf(k)[1], named(k, 1), await lines(k)], ['', ['start', 'sound', 'end'], ['Where should we eat? Hello?']]);
}));

test('the first is written, they say "hello?" while annai connects again, and both go in as one: the talk shows their words once', () => live([
  { ...NEVER, heard: 'Where should we eat?', heardFirst: true },
  { heard: 'Where should we eat? Hello?', said: 'At the pier.', audio: tone(0.3) },
], async (k) => {
  const came = hearing(k);
  await asked(k);
  await came(1);
  drop(k);
  await gone(k);
  await says(k);
  await soon(async () => (await words(k)).includes('At the pier.'), 10_000);
  await idleAtOnce(k);
  assert.deepEqual(await lines(k), ['Where should we eat? Hello?']);
}));

for (const [begun, title] of /** @type {[boolean, string][]} */ ([[true, 'as she speaks on it: once back nothing opens for it'], [false, 'before anything of hers: it goes in once back']])) {
  test(`a note of Kokoro's for her alone, and the page goes out of view ${title}`, () => live([
    begun ? { said: 'Right, the gate code changed.', audio: tone(5), ...ARRIVING } : NEVER,
    { said: 'Right.', audio: tone(0.3) },
  ], async (k) => {
    void k.agent.live.note('The gate code changed.', 'append');
    await soon(async () => textsIn(k).length === 1 && (!begun || k.agent.live.view.name === 'speaking'), 10_000);
    await wait(200);
    k.agent.hush('away');
    k.agent.shown();
    await wait(1500);
    assert.deepEqual(perConnection(k).map((c) => c.length), begun ? [1] : [1, 1]);
  }));
}

// A close lets go of their words: annai sends no old line by itself later, so a card that says "send your message again" stays true.
/** @param {any} k */
const cards = (k) => k.notices.filter((/** @type {any} */ n) => n.title === "Koe's live voice was interrupted").map((/** @type {any} */ n) => n.body);
/** The next connection fails, as on a dead link. @param {any} k */
const deadOnce = (k) => {
  const llm = k.agent.live.c.llm;
  const real = llm.live;
  llm.live = async () => { llm.live = real; throw new Error('no link'); };
};
for (const [how, close, card] of /** @type {[string, (k: any) => unknown, string[]][]} */ ([
  ['the link is lost for good', (k) => { deadOnce(k); drop(k); }, ['If no answer comes, send your message again.']],
  ['they press Stop', (k) => k.agent.stop(), []],
  ['voice goes off', (k) => k.agent.live.close('voice off'), []],
  ["the day's spend is reached", (k) => k.agent.live.close('budget'), []],
])) {
  test(`a line goes in again after a drop, another waits behind it, and ${how}: ${card.length ? 'one card, and ' : ''}a tap later sends neither by itself`, () => live([
    NEVER,
    { said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } } },
    { said: 'Ten minutes on.', audio: tone(0.3) },
  ], async (k) => {
    const calls = heldCalls(k);
    await k.agent.send(ASK);
    await soon(async () => textsIn(k).length === 1, 5000);
    await wait(50);
    drop(k);
    await gone(k);
    await soon(async () => calls.came() === 1, 10_000); // it went in again, and she looks it up
    await k.agent.send('And the cafe?');
    await wait(200);
    await close(k);
    await until(() => k.agent.live.state === 'closed', 10_000);
    assert.deepEqual(cards(k), card);
    calls.release(); // else her held call keeps every later session busy, and nothing would go in there whatever the close kept
    await wait(300);
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(2400); // past the floor the tap gives
    assert.deepEqual([named(k, 1), named(k, 2)], [[`[typed] ${ASK}`], []]);
  }));
}

// What they say or send while Koe looks something up (live.js #looksUp): it waits in the one list, as annai's own inputs do, until she has said what she found, and goes in then. One that went in at once cut her before her
// first word: she answered it alone, and what she had looked up was never told (real Gemini 3.8 Live, 2026-12-22 and 23: "Let me check." / "Thanks." / "You're welcome.", and nothing more). The stand-in does so too: an
// activityStart drops an answer not begun. The goal: the user, 2026-11-21, "live voice does not work consistently". Lines are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './agent-kit.js';
import { liveKit, soon, tone, got } from './koe-live-kit.js';
import { wait, textsIn, words, lines, asks, silences } from './live-flight-kit.js';
import { clip, quiet, cat, hum } from './voice-kit.js';

const RATE = 16_000;
const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const ASK = 'Is the museum open?';
const ANSWER = 'The museum is open until five today.';
const LIST = { name: 'list', args: { path: '/trip/' } };
/** "Let me check.", and what she says after the look-up comes by itself, a second or two later, as real Gemini's does. */
const LOOKS = { heard: ASK, said: 'Let me check.', audio: tone(0.3), tool: LIST, endAt: 400, andThen: true };
const FOUND = { said: ANSWER, audio: tone(0.5), delayMs: 1800 };
const WELCOME = { heard: 'Thanks.', said: 'Sure.', audio: tone(0.2), saidFirst: true };
const DONE = ['Let me check.', ANSWER, 'Sure.'];

/** What went into the session, in order: 'start', 'end', a text. @param {any} k */
const wire = (k) => got(k, 'realtimeInput').length + textsIn(k).length === 0 ? [] : k.server.received().flatMap((/** @type {any} */ m) => [
  ...(m.realtimeInput?.activityStart ? ['start'] : []), ...(m.realtimeInput?.activityEnd ? ['end'] : []), ...(m.clientContent?.turns ?? []).flatMap((/** @type {any} */ t) => t.parts.map((/** @type {any} */ p) => p.text)),
]);
/** The sound of each of their turns as it went in, ms. @param {any} k */
const sounds = (k) => {
  /** @type {number[]} */
  const out = [];
  for (const m of k.server.received()) {
    if (m.realtimeInput?.activityStart) out.push(0);
    if (m.realtimeInput?.audio) out[out.length - 1] += Buffer.from(m.realtimeInput.audio.data, 'base64').length / 32;
  }
  return out.map((ms) => Math.round(ms));
};
/** Their turns that have ended, whether or not a session has heard them. @param {any} k */
const ended = async (k) => (await k.events(['live.turn'])).filter((/** @type {any} */ e) => !['kept', 'dropped'].includes(e.data.end)).length;
/** They say something, at once, and its turn has ended. @param {any} k @param {Float32Array} [sound] */
const says = async (k, sound) => {
  const n = await ended(k);
  k.platform.mic.feed(cat(quiet(0.6), sound ?? (await clip('where-eat')), quiet(1)), RATE);
  await soon(async () => (await ended(k)) > n, 10_000);
};
/** Her tool calls wait for `release()`, then run. @param {any} k */
const heldCalls = (k) => {
  const { koe } = k.agent.live.c;
  const call = koe.liveCall.bind(koe);
  let release = () => {};
  let came = 0;
  const gate = new Promise((r) => { release = () => r(undefined); });
  koe.liveCall = async (/** @type {any[]} */ ...a) => { came++; await gate; return call(...a); };
  return { release: () => release(), came: () => came };
};

/** They have asked aloud, and "Let me check." has been heard (spoken). @param {any[]} turns @param {(k: any) => Promise<void>} fn @param {any} [more] car: speaking may cut her; before: once she listens */
async function looking(turns, fn, { car = false, spoken = true, before = (/** @type {any} */ _k) => {}, ...more } = {}) {
  const k = await liveKit(turns, { pace: 1, koe: { type: [asleep, asleep, asleep] }, agent: { secondMs: 1000 }, ...more });
  try {
    k.platform.streamSpeed = 1;
    if (car) k.voice.route = async () => 'car';
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    before(k);
    await says(k);
    if (spoken) await soon(async () => (await words(k)).length === 1, 10_000);
    await fn(k);
  } finally {
    await k.done();
  }
}

for (const [habit, reply, told] of /** @type {[string, any, string[]][]} */ ([
  ['"Sure."', WELCOME, DONE],
  ['nothing', { heard: 'Thanks.' }, DONE.slice(0, 2)],
  ['sound with no word', { heard: 'Thanks.', pieces: ['<no ', 'speech>{pause}'], audio: tone(0.3) }, DONE.slice(0, 2)],
])) {
  test(`they say "Thanks." between "Let me check." and her answer: she tells what she found, then answers the thanks with ${habit}, and nothing is asked again`, () => looking([LOOKS, FOUND, reply], async (k) => {
    assert.equal(k.agent.live.view.name, 'thinking');
    await says(k);
    await wait(100);
    assert.deepEqual(wire(k), ['start', 'end'], 'it waits');
    await soon(async () => wire(k).length === 4, 10_000);
    assert.deepEqual(await words(k), DONE.slice(0, 2), 'it goes in once she has said what she found');
    await soon(async () => (await k.events(['heard'])).length === 2, 5000);
    await wait(500);
    assert.deepEqual(await words(k), told);
    assert.deepEqual((await k.events(['heard'])).map((/** @type {any} */ e) => e.data.text), [ASK, 'Thanks.']);
    assert.deepEqual([asks(k), await silences(k), got(k, 'setup').length], [[], [], 1]);
  }));
}

test('the look-up still runs as they say "Thanks.": the same', () => {
  /** @type {ReturnType<typeof heldCalls>} */
  let calls;
  return looking([{ ...LOOKS, andThen: false }, WELCOME], async (k) => {
    assert.equal(k.agent.live.view.name, 'thinking', 'she looks on');
    await says(k);
    await wait(300);
    assert.deepEqual(wire(k), ['start', 'end']);
    calls.release();
    await soon(async () => got(k, 'toolResponse').length === 1, 5000);
    k.server.goOn({ said: ANSWER, audio: tone(0.5) }); // what she says after it, by herself
    await soon(async () => (await words(k)).length === 3, 10_000);
    assert.deepEqual(await words(k), DONE);
  }, { before: (/** @type {any} */ k) => { calls = heldCalls(k); } });
});

test('they type "Thanks." there: it goes in after her answer', () => looking([LOOKS, FOUND, WELCOME], async (k) => {
  await k.agent.send('Thanks.');
  await soon(async () => (await words(k)).length === 3, 10_000);
  assert.deepEqual(await words(k), DONE);
  assert.deepEqual(wire(k), ['start', 'end', '[typed] Thanks.']);
}));

test('she looks up one thing after another, and they speak in each: what they said goes in after her answer, as one turn', () => looking([
  LOOKS, { said: 'Checking the recap.', audio: tone(0.3), tool: LIST, delayMs: 1200, endAt: 400, andThen: true }, FOUND, WELCOME,
], async (k) => {
  await says(k);
  await soon(async () => (await words(k)).length === 2, 10_000);
  await says(k);
  await soon(async () => (await words(k)).length === 4, 10_000);
  assert.deepEqual(await words(k), ['Let me check.', 'Checking the recap.', ANSWER, 'Sure.']);
  assert.deepEqual(wire(k), ['start', 'end', 'start', 'end']);
  const [first, both] = sounds(k);
  assert.ok(both > 1.8 * first, `both of them: ${both} ms, one is ${first}`);
}));

for (const [when, begun, rest] of /** @type {[string, Float32Array, Float32Array][]} */ ([
  ['while they speak', hum(0.6), hum(0.5)],
  ['as they begin, before it is surely speech', hum(0.15), hum(0.8)], // a turn needs 250 ms
])) {
  for (const car of [false, true]) {
    test(`her answer comes ${when}${car ? ', in the car' : ''}: her voice waits until they have done, and says all of it`, () => looking([LOOKS, { ...FOUND, delayMs: 1200 }, WELCOME], async (k) => {
      k.platform.mic.feed(cat(quiet(0.6), begun), RATE);
      const played = k.platform.streams.length;
      await until(() => k.server.ended() === 2, 5000); // all of it has come
      await wait(200);
      assert.equal(k.platform.streams.length, played, 'not over them');
      k.platform.mic.feed(cat(rest, quiet(1)), RATE);
      await soon(async () => (await words(k)).length === 3, 10_000);
      assert.deepEqual((await lines(k)).map((l) => [l.text, l.cut]), DONE.map((x) => [x, false]));
    }, { car }));
  }
}

test('in the car they speak over "Let me check.": her voice stops, and she tells what she found', () => looking([{ ...LOOKS, audio: tone(1.5), endAt: 1600 }, FOUND, WELCOME], async (k) => {
  await until(() => k.agent.live.view.name === 'speaking', 8000);
  await wait(400);
  await says(k, hum(0.6));
  await soon(async () => (await words(k)).length === 3, 10_000);
  const [first, ...rest] = await lines(k);
  assert.ok(first.cut && first.text.length < DONE[0].length, first.text);
  assert.deepEqual(rest.map((l) => [l.text, l.cut]), [[ANSWER, false], ['Sure.', false]]);
}, { car: true, spoken: false }));

test('in the car they speak over "Let me check." with her answer already come: it is said all the same', () => looking([{ ...LOOKS, audio: tone(2.5), endAt: 200 }, { ...FOUND, delayMs: 200 }, WELCOME], async (k) => {
  await until(() => k.agent.live.view.name === 'speaking' && k.server.ended() === 1, 8000);
  await until(() => k.server.ended() === 2, 5000);
  assert.equal(k.platform.streams.length, 1, 'behind "Let me check.", which still sounds');
  await says(k, hum(0.6));
  await soon(async () => (await words(k)).length === 3, 10_000);
  assert.deepEqual((await lines(k)).map((l) => l.cut), [true, false, false]);
  assert.deepEqual((await words(k)).slice(1), DONE.slice(1));
}, { car: true, spoken: false }));

test('what she says after the look-up is a card: what they said goes in after it', () => looking([
  LOOKS, { tool: { name: 'show', args: { card: { title: 'The museum', text: ANSWER } } }, delayMs: 1500 }, WELCOME,
], async (k) => {
  await says(k);
  await soon(async () => (await words(k)).length === 2, 10_000);
  assert.equal((await k.events(['out.show'])).length, 1);
  assert.deepEqual([await words(k), wire(k)], [['Let me check.', 'Sure.'], ['start', 'end', 'start', 'end']]);
}));

test('she writes what they asked for, and they say "Thanks." before she says so: she says it once, and it is not asked again', () => looking([
  { ...LOOKS, said: 'One moment.', tool: { name: 'write', args: { path: '/trip/notes/lighthouse.md', content: 'The lighthouse is closed.' } } }, { said: 'Noted.', audio: tone(0.3), delayMs: 1500 }, WELCOME,
], async (k) => {
  await says(k);
  await soon(async () => (await words(k)).length === 3, 10_000);
  await wait(500);
  assert.deepEqual([await words(k), (await k.events(['tool.call'])).filter((/** @type {any} */ e) => e.data.name === 'write').length, asks(k)], [['One moment.', 'Noted.', 'Sure.'], 1, []]);
}));

test('she says nothing after the look-up: what they said goes in once that wait is over', () => looking([{ ...LOOKS, andThen: false }, WELCOME], async (k) => {
  await says(k);
  await soon(async () => (await words(k)).includes('Sure.'), 5000);
  assert.deepEqual([(await silences(k)).length, wire(k)], [1, ['start', 'end', 'start', 'end']]);
}, { agent: { secondMs: 125 } })); // her words' limit: 1 s

for (const running of [false, true]) {
  test(`they tap ${running ? 'while the look-up runs' : 'before she says what she found'}: they have the floor, and what they say goes in at once`, () => {
    /** @type {ReturnType<typeof heldCalls> | undefined} */
    let calls;
    return looking([{ ...LOOKS, andThen: !running }, ...(running ? [] : [{ ...FOUND, delayMs: 4000 }]), WELCOME], async (k) => {
      assert.equal(k.agent.tap(), 'cut');
      await says(k);
      await soon(async () => wire(k).length === 4, 1500); // long before anything more of hers
      assert.deepEqual(await words(k), ['Let me check.']);
      calls?.release();
    }, { before: (/** @type {any} */ k) => { if (running) calls = heldCalls(k); } });
  });
}

test('the link drops with a "Thanks." waiting: the next session hears the question and it, as one turn, and answers once', () => looking([
  LOOKS, { ...FOUND, delayMs: 5000 }, { heard: `${ASK} Thanks.`, said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await says(k);
  k.server.close(1001, 'Connection lost.');
  await soon(async () => (await words(k)).includes(ANSWER), 15_000);
  await wait(500);
  assert.deepEqual([wire(k), await words(k)], [['start', 'end', 'start', 'end'], ['Let me check.', ANSWER]]);
  const [first, both] = sounds(k);
  assert.ok(both > 1.8 * first, `both of them: ${both} ms, one is ${first}`);
}));

test('the link drops while they still say it: they go on in the next session, from the question on', () => looking([
  LOOKS, { ...FOUND, delayMs: 5000 }, { heard: `${ASK} Thanks.`, said: ANSWER, audio: tone(0.3) },
], async (k) => {
  k.platform.mic.feed(cat(quiet(0.6), hum(1)), RATE);
  await until(() => k.agent.live.view.name === 'hearing', 3000);
  k.server.close(1001, 'Connection lost.');
  await soon(async () => wire(k).length === 3, 10_000);
  k.platform.mic.feed(cat(hum(1), quiet(1)), RATE);
  await soon(async () => (await words(k)).includes(ANSWER), 15_000);
  const [first, both] = sounds(k);
  assert.ok(both > first + 1900, `all of it: ${both} ms, the question is ${first}`);
  assert.deepEqual(wire(k), ['start', 'end', 'start', 'end']);
}));

test('the page goes out of view with a line waiting: it gets the card, and nothing goes in once it is back', () => looking([LOOKS, { ...FOUND, delayMs: 5000 }, WELCOME], async (k) => {
  await k.agent.send('And the bay?');
  await says(k);
  k.agent.hush('away');
  await wait(300);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.body), ['If no answer comes, send your message again.']);
  assert.deepEqual(wire(k), ['start', 'end']);
}));

test('it closes while they still speak: the session is told no end of a turn it never heard', () => looking([LOOKS, { ...FOUND, delayMs: 5000 }], async (k) => {
  k.platform.mic.feed(cat(quiet(0.6), hum(1)), RATE);
  await until(() => k.agent.live.view.name === 'hearing', 3000);
  k.agent.live.close('switch');
  await wait(200);
  assert.deepEqual(wire(k), ['start', 'end']);
}));

test('sound that never stops as she looks something up: her answer does not wait for its end', () => looking([LOOKS, FOUND, { heard: 'la la' }], async (k) => {
  k.platform.mic.feed(cat(quiet(0.6), hum(15.6)), RATE); // a turn run to the cap, and the next going on
  await soon(async () => (await ended(k)) === 2, 5000);
  assert.equal(k.agent.live.view.name, 'hearing');
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await soon(async () => (await words(k)).length === 2, 5000);
  assert.deepEqual(await words(k), DONE.slice(0, 2));
}));

test("her answer says nothing about a turn that waits: how loud their voice is isn't learned from it", () => looking([LOOKS, FOUND, { ...WELCOME, delayMs: 600 }], async (k) => {
  const { level } = k.agent.live;
  assert.equal(level.db, null, 'one turn answered: not known yet');
  await says(k, hum(0.6, 0.5));
  await soon(async () => (await words(k)).length === 2, 10_000);
  assert.equal(level.db, null);
  await soon(async () => (await words(k)).length === 3, 10_000);
  assert.notEqual(level.db, null, 'she answered it: learned');
}));

test('two turns that waited get nothing back: no sign of a dead session, as neither had gone in before', () => looking([LOOKS, { ...FOUND, delayMs: 1200 }, { silent: true }], async (k) => {
  k.platform.mic.feed(cat(quiet(0.6), hum(0.6)), RATE);
  await until(() => k.server.ended() === 2, 5000); // her answer has come, and waits for them
  k.platform.mic.feed(cat(quiet(0.8), hum(0.6), quiet(0.8)), RATE);
  await soon(async () => (await ended(k)) === 3, 5000);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await soon(async () => (await silences(k)).length === 1, 15_000);
  await wait(500);
  assert.equal(got(k, 'setup').length, 1);
}));

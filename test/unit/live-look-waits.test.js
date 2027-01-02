// What they say or send while Koe looks something up (live.js #looksUp): it waits in the one list, as annai's own inputs do, until she has said what she found, and goes in then. One that went in at once cut her before her
// first word: she answered it alone, and what she had looked up was never told (real Gemini 3.8 Live, 2026-12-22 and 23: "Let me check." / "Thanks." / "You're welcome.", and nothing more). The stand-in does so too: an
// activityStart drops an answer not begun. The goal: the user, 2026-11-21, "live voice does not work consistently". Lines are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './agent-kit.js';
import { liveKit, soon, tone, got } from './koe-live-kit.js';
import { wait, textsIn, words, lines, asks, silences, tell, notesIn } from './live-flight-kit.js';
import { clip, quiet, cat, hum, burst } from './voice-kit.js';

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
/** Knocks of 20 ms, louder than the floor and never long enough to be speech (a café, a street): the room has been noisy since their turn (LiveInput's noisy), so she plays at once, whatever is said, but for what she looked up. */
const knocks = () => cat(quiet(0.3), ...Array.from({ length: 8 }, () => cat(burst(0.02, 0.2), quiet(0.24))), quiet(0.9));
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

/** They have asked aloud, and "Let me check." has been heard (spoken). @param {any[]} turns @param {(k: any) => Promise<void>} fn @param {any} [more] car or route: the microphone in use (in the car and with headphones speaking may cut her; else the phone's speaker); before: once she listens */
async function looking(turns, fn, { car = false, route = car ? 'car' : '', spoken = true, before = (/** @type {any} */ _k) => {}, ...more } = {}) {
  const k = await liveKit(turns, { pace: 1, koe: { type: [asleep, asleep, asleep] }, agent: { secondMs: 1000 }, ...more });
  try {
    k.platform.streamSpeed = 1;
    if (route) k.voice.route = async () => route;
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
  LOOKS, { said: 'Checking the recap.', audio: tone(0.3), tool: LIST, delayMs: 2200, endAt: 400, andThen: true }, FOUND, WELCOME,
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
    test(`her answer comes ${when}${car ? ', in the car' : ''}: her voice waits until they have done, and says all of it`, () => looking([LOOKS, { ...FOUND, delayMs: 2200 }, WELCOME], async (k) => {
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

// A room that has been noisy since their turn lets her play at once, and with headphones or in the car speaking over her may cut her; but what they say while she looks something up waits for it and cuts
// nothing, so she doesn't start over it (the user, 2026-11-21, "live voice does not work consistently"): their turn was cut off at 0.8 of 2.6 s on the phone's speaker, and she talked over it elsewhere.
for (const [route, begun, rest, when] of /** @type {[string, Float32Array, Float32Array, string][]} */ ([
  ['speaker', hum(0.6), hum(1.5), 'while they speak'],
  ['speaker', hum(0.15), hum(2), 'as they begin, before it is surely speech'],
  ['headphones', hum(0.6), hum(1.5), 'while they speak'],
  ['car', hum(0.6), hum(1.5), 'while they speak'],
])) {
  test(`in a noisy place, ${route}: her looked-up answer comes ${when}: her voice waits until they have done, and their turn reaches her whole`, () => looking([LOOKS, { ...FOUND, delayMs: 2200 }, WELCOME], async (k) => {
    k.platform.mic.feed(cat(knocks(), quiet(0.6), begun), RATE);
    const played = k.platform.streams.length;
    await until(() => k.server.ended() === 2 || k.platform.streams.length > played, 5000); // all of it has come, or her voice has started
    await wait(200);
    assert.equal(k.platform.streams.length, played, 'not over them');
    k.platform.mic.feed(cat(rest, quiet(1)), RATE);
    await soon(async () => (await words(k)).length === 3, 10_000);
    assert.deepEqual((await lines(k)).map((l) => [l.text, l.cut]), DONE.map((x) => [x, false]));
    assert.deepEqual((await k.events(['live.turn'])).slice(1).map((/** @type {any} */ e) => e.data.end), ['pause'], 'their turn ends at their pause, not at her voice');
    assert.ok(sounds(k)[1] > 2300, `all of it reached her: ${sounds(k)[1]} ms`);
  }, { route }));
}

test('in a noisy place they go on while "Let me check." still waits to sound and the look-up runs: it waits until they have done', () => {
  /** @type {ReturnType<typeof heldCalls>} */
  let calls;
  return looking([{ ...LOOKS, andThen: false }, WELCOME], async (k) => {
    await soon(async () => calls.came() === 1, 5000);
    const played = k.platform.streams.length;
    assert.equal(played, 0, 'her voice waits out the user\'s pause (1.2 s)');
    k.platform.mic.feed(cat(knocks(), quiet(0.2), hum(0.6)), RATE);
    await wait(1700); // past that pause
    assert.equal(k.platform.streams.length, played, 'not over them');
    k.platform.mic.feed(cat(hum(1.5), quiet(1)), RATE);
    await soon(async () => k.platform.streams.length > played, 5000);
    assert.deepEqual((await k.events(['live.turn'])).slice(1).map((/** @type {any} */ e) => e.data.end), ['pause']);
    calls.release();
  }, { spoken: false, before: (/** @type {any} */ k) => { calls = heldCalls(k); } });
});

test('OpenAI Realtime, in a noisy place: her looked-up answer comes while they speak: her voice waits until they have done', () => looking([LOOKS, { ...FOUND, delayMs: 1500 }, WELCOME], async (k) => {
  const made = () => k.server.received().filter((/** @type {any} */ m) => m.type === 'response.create').length;
  await soon(async () => made() === 2, 5000); // the look-up's answer is asked for
  k.platform.mic.feed(cat(knocks(), quiet(0.6), hum(0.6)), RATE);
  const played = k.platform.streams.length;
  await wait(2700); // it comes 1.5 s on, and is made in half a second
  assert.equal(k.platform.streams.length, played, 'not over them');
  k.platform.mic.feed(cat(hum(1.5), quiet(1)), RATE);
  await soon(async () => (await words(k)).length === 3, 10_000);
  assert.deepEqual((await lines(k)).map((l) => [l.text, l.cut]), DONE.map((x) => [x, false]));
}, { live: { type: 'openai-realtime' } }));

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
  assert.deepEqual(wire(k), ['start', 'end'], 'it waits');
  await soon(async () => (await words(k)).includes('Sure.'), 10_000);
  assert.deepEqual([(await silences(k)).length, wire(k)], [1, ['start', 'end', 'start', 'end']]);
}, { agent: { secondMs: 500 } })); // her words' limit: 4 s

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

// A look-up they tapped past still runs: it holds nothing of theirs again, not only the first line after the tap. Kept, a hung one held every later line until it gave up (150 s at most).
const NEVER = { said: 'Never mind then.', audio: tone(0.3) };
const LUNCH = { said: 'Lunch is at noon.', audio: tone(0.3) };
for (const [second, more] of /** @type {[string, any][]} */ ([
  ['typed', {}], ['spoken', {}], ['spoken', { car: true }],
  ['typed', { live: { type: 'openai-realtime' } }], ['spoken', { live: { type: 'openai-realtime' } }],
])) {
  test(`${more.live ? 'OpenAI Realtime: ' : ''}they tap past a look-up that hangs and type a line: the ${second} one after it goes in too${more.car ? ', in the car' : ''}`, () => {
    /** @type {ReturnType<typeof heldCalls>} */
    let calls;
    return looking([{ ...LOOKS, andThen: false }, NEVER, LUNCH], async (k) => {
      await soon(async () => calls.came() === 1, 5000);
      assert.equal(k.agent.tap(), 'cut');
      await k.agent.send('Never mind.');
      await soon(async () => (await words(k)).includes(NEVER.said), 10_000);
      await wait(300);
      if (second === 'typed') await k.agent.send('When is lunch?');
      else await says(k);
      await soon(async () => (await words(k)).includes(LUNCH.said), 5000);
      assert.equal(calls.came(), 1, 'the look-up is still running');
      calls.release();
    }, { ...more, before: (/** @type {any} */ k) => { calls = heldCalls(k); } });
  });
}

/** As `looking`, with their question's look-up held (it hangs until `release()`), and come. @param {any[]} turns @param {(k: any, calls: ReturnType<typeof heldCalls>) => Promise<void>} fn @param {any} [more] */
function lookingLong(turns, fn, more = {}) {
  /** @type {ReturnType<typeof heldCalls>} */
  let calls;
  return looking(turns, async (k) => {
    await soon(async () => calls.came() === 1, 5000);
    await fn(k, calls);
    calls.release();
  }, { ...more, before: (/** @type {any} */ k) => { calls = heldCalls(k); } });
}
const HUNG = { ...LOOKS, andThen: false };

// A line of theirs that already waits for the look-up goes in once they tap past it, and what they say or send after it: kept, they all waited for a hung look-up to end.
for (const second of /** @type {const} */ (['none', 'typed', 'spoken'])) {
  test(`a line waits for a look-up that hangs and they tap past it: it goes in${second === 'none' ? ' once their floor is over' : `, and the ${second} one after it`}`, () => lookingLong([HUNG, NEVER, LUNCH], async (k) => {
    await k.agent.send('Thanks.');
    await wait(200);
    assert.deepEqual(textsIn(k), [], 'it waits');
    assert.equal(k.agent.tap(), 'cut');
    if (second === 'typed') await k.agent.send('When is lunch?');
    if (second === 'spoken') await says(k);
    await soon(async () => textsIn(k).some((x) => x.includes('Thanks.')), 5000);
    if (second === 'typed') assert.match(textsIn(k).at(-1) ?? '', /Thanks\.[\s\S]*When is lunch\?/);
    await soon(async () => (await words(k)).includes(second === 'spoken' ? LUNCH.said : NEVER.said), 5000); // spoken: their words, then the line
  }));
}

// Ended, it is still passed: what she is to say of it holds nothing of theirs, where she says nothing of it and its 8 seconds would have held the next line.
for (const second of /** @type {const} */ (['typed', 'spoken'])) {
  test(`a look-up they tapped past ends and she says nothing of it: the ${second} line after it goes in at once`, () => lookingLong([HUNG, NEVER, LUNCH], async (k, calls) => {
    assert.equal(k.agent.tap(), 'cut');
    await k.agent.send('Never mind.');
    await soon(async () => (await words(k)).includes(NEVER.said), 10_000);
    await wait(300);
    calls.release();
    await soon(async () => got(k, 'toolResponse').length === 1, 5000);
    await wait(300);
    if (second === 'typed') await k.agent.send('When is lunch?');
    else await says(k);
    await soon(async () => (await words(k)).includes(LUNCH.said), 3000);
  }));
}

test('the look-up they tapped past ends while the answer to a newer line is due: the next line goes in at once, both are answered, and what she found is told after', () => lookingLong([
  HUNG, NEVER, { ...LUNCH, delayMs: 2500 }, { said: 'Dinner is at seven.', audio: tone(0.2) },
], async (k, calls) => {
  assert.equal(k.agent.tap(), 'cut');
  await k.agent.send('Never mind.');
  await soon(async () => (await words(k)).includes(NEVER.said), 10_000);
  await k.agent.send('When is lunch?');
  calls.release();
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  await k.agent.send('And dinner?');
  await soon(async () => textsIn(k).some((x) => x.includes('And dinner?')), 1000);
  await soon(async () => (await words(k)).includes(LUNCH.said), 10_000);
  assert.ok((await words(k)).includes('Dinner is at seven.'));
  await wait(500);
  k.server.goOn({ said: ANSWER, audio: tone(0.5) }); // what she says of it, by herself
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
}));

// A second look-up of hers, made after the tap, is not passed: its answer is waited for, though the passed one ends after it.
test('they tap past a look-up, she looks up again, and the old one ends last: the next line waits for what she found the second time', async () => {
  const k = await liveKit([HUNG, { said: 'Let me look.', audio: tone(0.3), tool: LIST, endAt: 400 }, LUNCH], { pace: 1, koe: { type: [asleep, asleep, asleep] }, agent: { secondMs: 1000 } });
  /** @type {(() => void)[]} */
  const ends = [];
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    const { koe } = k.agent.live.c;
    const call = koe.liveCall.bind(koe);
    koe.liveCall = async (/** @type {any[]} */ ...a) => {
      await new Promise((r) => ends.push(() => r(undefined)));
      return call(...a);
    };
    await says(k);
    await soon(async () => ends.length === 1, 5000);
    assert.equal(k.agent.tap(), 'cut');
    await k.agent.send('And the bay?');
    await soon(async () => ends.length === 2, 5000);
    ends[1]();
    await soon(async () => got(k, 'toolResponse').length === 1, 5000);
    ends[0]();
    await soon(async () => got(k, 'toolResponse').length === 2, 5000);
    await k.agent.send('When is lunch?');
    await wait(500);
    assert.ok(!textsIn(k).some((x) => x.includes('When is lunch?')), 'it waits');
    k.server.goOn({ said: ANSWER, audio: tone(0.3) });
    await soon(async () => textsIn(k).some((x) => x.includes('When is lunch?')), 10_000);
  } finally {
    for (const end of ends) end();
    await k.done();
  }
});

// The tap can come before her call does (a slow link, or a pause inside her turn): that look-up is passed from its start.
test('they tap "Let me check." before its look-up has come, and it hangs: both lines after it go in', () => {
  /** @type {ReturnType<typeof heldCalls>} */
  let calls;
  return looking([{ heard: ASK, said: 'Let me check.', audio: tone(1.5), tool: LIST, gap: { at: 48_000, ms: 4000 } }, NEVER, LUNCH], async (k) => {
    await until(() => k.agent.live.view.name === 'speaking', 8000);
    assert.equal(calls.came(), 0, 'the call has not come yet');
    assert.equal(k.agent.tap(), 'cut');
    await soon(async () => calls.came() === 1, 8000);
    await k.agent.send('Never mind.');
    await soon(async () => (await words(k)).includes(NEVER.said), 10_000);
    await wait(300);
    await k.agent.send('When is lunch?');
    await soon(async () => (await words(k)).includes(LUNCH.said), 5000);
    calls.release();
  }, { spoken: false, before: (/** @type {any} */ k) => { calls = heldCalls(k); } });
});

// One that comes back held their line for her words about it, up to 8 s: before the tap (the usual case: her look-ups take under a second) or just after it.
for (const when of /** @type {const} */ (['before the tap', 'just after it'])) test(`a line waits for a look-up they tap past, which comes back ${when}, and she says nothing of it: it goes in once their floor is over`, () => lookingLong([HUNG, NEVER], async (k, calls) => {
  await k.agent.send('Never mind.');
  await wait(200);
  const back = async () => { calls.release(); await soon(async () => got(k, 'toolResponse').length === 1, 5000); };
  if (when === 'before the tap') await back();
  await wait(300);
  assert.equal(textsIn(k).length, 0, 'it waits');
  k.agent.tap();
  if (when === 'just after it') await back();
  await soon(async () => textsIn(k).length === 1, 3500); // 2 s, a tap's floor
}));

// Her call was on its way as they tapped and typed: the line they typed ended the tap's own word for it (#stopped), so the look-up held the next one.
test('they tap "Let me check." and type a line at once, and only then its look-up comes, and hangs: the next line goes in too', () => {
  /** @type {ReturnType<typeof heldCalls>} */
  let calls;
  return looking([{ heard: ASK, said: 'Let me check.', audio: tone(1.5), tool: LIST, gap: { at: 48_000, ms: 1500 }, interruptOn: 'activity' }, NEVER, LUNCH], async (k) => {
    await until(() => k.agent.live.view.name === 'speaking', 8000);
    assert.equal(k.agent.tap(), 'cut');
    await k.agent.send('Never mind.');
    assert.equal(calls.came(), 0, 'the call has not come yet');
    await soon(async () => calls.came() === 1, 8000);
    await soon(async () => (await words(k)).includes(NEVER.said), 10_000);
    await k.agent.send('When is lunch?');
    await soon(async () => textsIn(k).some((x) => x.includes('When is lunch?')), 3000);
    calls.release();
  }, { spoken: false, before: (/** @type {any} */ k) => { calls = heldCalls(k); } });
});

// Her answer to a new question took the look-up they had tapped past for its own as that came back: what they went on to say in her 1.2 s was kept from the session, and she answered half of it.
test('they tap past a look-up and ask something new, and the old one comes back before her answer: what they go on to say goes in at once', () => lookingLong([HUNG, { heard: 'Where can we eat', said: 'There is a noodle place by the station.', audio: tone(1), delayMs: 500 }, { heard: 'that is open now', said: 'It is open until nine.', audio: tone(0.3) }], async (k, calls) => {
  assert.equal(k.agent.tap(), 'cut');
  await wait(400);
  await says(k);
  calls.release();
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  await wait(700); // her answer has come, and waits out the hold
  const starts = () => wire(k).filter((x) => x === 'start').length;
  const n = starts();
  k.platform.mic.feed(hum(1.5), RATE);
  await soon(async () => starts() > n, 1000);
}));

// What annai says by itself goes on waiting for the look-up they tapped past, and for her words after it (live.js #idle).
test("they tap past a look-up that hangs: a note of Kokoro's still waits for it, and for what she says after it", () => lookingLong([HUNG, { said: 'The station is open until ten.', audio: tone(0.3) }], async (k, calls) => {
  assert.equal(k.agent.tap(), 'cut');
  await tell(k);
  await wait(2500); // past the floor a tap gives them
  assert.equal(notesIn(k).length, 0, 'not while it runs');
  calls.release();
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  await wait(500);
  assert.equal(notesIn(k).length, 0, 'nor before she has said what she found');
  k.server.goOn({ said: ANSWER, audio: tone(0.5) });
  await soon(async () => notesIn(k).length === 1, 10_000);
}));

// Her answer to their line marks it answered though a look-up they tapped past still runs (live.js #on): else a drop sent it again, and Kokoro waited for it.
test('they tap past a look-up that hangs and she answers their line: a drop does not send it again, and nothing of theirs is owed', () => lookingLong([HUNG, NEVER, LUNCH], async (k) => {
  assert.equal(k.agent.tap(), 'cut');
  await k.agent.send('Never mind.');
  await soon(async () => (await words(k)).includes(NEVER.said), 10_000);
  await wait(500);
  k.server.close(1001, 'Connection lost.');
  await soon(async () => got(k, 'setup').length === 2, 10_000);
  await wait(1500);
  assert.equal(textsIn(k).filter((x) => x.includes('Never mind.')).length, 1);
  assert.equal(k.agent.live.owesAnswer, false);
}));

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
  k.agent.shown();
  await wait(1000);
  assert.deepEqual(wire(k), ['start', 'end']);
}));

test('it closes while they still speak: the session is told no end of a turn it never heard', () => looking([LOOKS, { ...FOUND, delayMs: 5000 }], async (k) => {
  k.platform.mic.feed(cat(quiet(0.6), hum(1)), RATE);
  await until(() => k.agent.live.view.name === 'hearing', 3000);
  k.agent.live.close('switch');
  await wait(200);
  assert.deepEqual(wire(k), ['start', 'end']);
}));

for (const noisy of [false, true]) test(`sound that never stops as she looks something up${noisy ? ', in a noisy place' : ''}: her answer does not wait for its end`, () => looking([LOOKS, FOUND, { heard: 'la la' }], async (k) => {
  k.platform.mic.feed(cat(noisy ? knocks() : quiet(0.6), hum(15.6)), RATE); // a turn run to the cap, and the next going on
  await soon(async () => (await ended(k)) === 2, 5000);
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  assert.equal(await ended(k), 2); // it goes on: no end of it has come (what she shows as the second turn ends is no measure, a slow machine looks when she has begun)
  await soon(async () => (await words(k)).length === 2, 5000);
  assert.deepEqual(await words(k), DONE.slice(0, 2));
}));

// People talking nearby pause and go on for as long as they talk: each pause ends "their" turn, so a hold counted from the latest one never ran out (her looked-up answer was not said in 40 s, against
// the user's "live voice does not work consistently", 2026-11-21). It is waited out once: a thinking pause is still safe, and at the next she starts.
for (const noisy of [false, true]) test(`beside people talking${noisy ? ', in a noisy place' : ''}: her looked-up answer waits out their first pause only, and starts at their second`, () => looking([LOOKS, { ...FOUND, delayMs: 2200 }, WELCOME], async (k) => {
  k.platform.mic.feed(cat(noisy ? knocks() : quiet(0.6), hum(0.6)), RATE);
  const played = k.platform.streams.length;
  await until(() => k.server.ended() === 2, 5000); // all of it has come
  await wait(200);
  assert.equal(k.platform.streams.length, played, 'not over them');
  k.platform.mic.feed(quiet(0.8), RATE); // their first pause
  await wait(500);
  assert.equal(k.platform.streams.length, played, 'a thinking pause is waited out');
  k.platform.mic.feed(hum(0.6), RATE); // they go on
  await wait(1200); // past the hold after their first pause
  assert.equal(k.platform.streams.length, played, 'not over them');
  k.platform.mic.feed(quiet(0.8), RATE); // their second pause
  await soon(async () => k.platform.streams.length > played, 900); // at once, not 1.2 s after it
}));

// Where speaking cuts her, the beginning of the same sound's next turn cut her a quarter of a second into it: she starts 1.2 s after their second pause, when it has begun.
test('in the car beside people talking: her looked-up answer starts after their second pause, with the talk going on again, and is heard whole', () => looking([LOOKS, { ...FOUND, audio: tone(1), delayMs: 1200 }, { heard: 'la la' }], async (k) => {
  const played = k.platform.streams.length;
  const talk = cat(quiet(0.3), hum(2), quiet(0.9), hum(1), quiet(0.9), hum(4)); // it goes on 0.2 s after each of their turns has ended
  let turns = 0; // how many of theirs had ended as she began
  for (let i = 0; i < talk.length; i += 1600) {
    k.platform.mic.feed(talk.subarray(i, i + 1600), RATE);
    await wait(100); // as it comes
    if (!turns && k.platform.streams.length > played) turns = (await ended(k)) - 1;
  }
  assert.equal(turns, 2);
  assert.deepEqual((await lines(k)).slice(1).map((/** @type {any} */ l) => [l.text, l.cut]), [[ANSWER, false]]);
}, { car: true }));

// A sound begun just before that is held, not yet speech (LiveInput), and she started into it: its beginning cut her a quarter of a second into her answer. She waits for it to be speech, or to be dropped.
for (const [how, after] of /** @type {[string, Float32Array][]} */ ([['goes on to be speech', hum(0.8)], ['is a knock, dropped', quiet(0.8)]])) {
  test(`in the car, a sound begun just before she would start ${how}: she waits for that, then starts and is heard whole`, () => looking([LOOKS, { ...FOUND, audio: tone(1), delayMs: 2200 }, { heard: 'la la' }], async (k) => {
    k.platform.mic.feed(cat(quiet(0.6), hum(0.6)), RATE);
    const played = k.platform.streams.length;
    await until(() => k.server.ended() === 2, 5000); // all of it has come
    k.platform.mic.feed(quiet(0.8), RATE); // their first pause
    await wait(500);
    k.platform.mic.feed(cat(hum(0.6), quiet(0.8), hum(0.1)), RATE); // they go on, pause again, and a sound begins
    await wait(1700); // past the 1.2 s from that pause
    assert.equal(k.platform.streams.length, played, 'not onto it');
    k.platform.mic.feed(after, RATE);
    await soon(async () => k.platform.streams.length > played, 900); // at once
    await soon(async () => (await words(k)).length === 2, 10_000);
    assert.deepEqual((await lines(k)).slice(1).map((/** @type {any} */ l) => [l.text, l.cut]), [[ANSWER, false]]);
  }, { car: true }));
}

// Sound with a beat, no pause of 0.7 s and loud less than half the time, ran their turn to its cap and began the next too late to count as the same sound (AFTER_CAP_MS): her answer was held cap after cap. In
// the car, where she started in the gap before that next one, it cut her; with 0.4 s between beats the next one was still held as she started.
for (const [car, gap] of /** @type {[boolean, number][]} */ ([[false, 0.15], [true, 0.15], [true, 0.4]])) test(`sound with a beat${gap > 0.15 ? `, ${gap} s apart,` : ''} as she looks something up${car ? ', in the car' : ''}: her answer starts after the cap of their turn, and is heard whole`, () => looking([LOOKS, { ...FOUND, audio: tone(1), delayMs: 1200 }, { heard: 'la la' }], async (k) => {
  const played = k.platform.streams.length;
  const beat = cat(...Array.from({ length: Math.ceil(22 / (0.1 + gap)) }, () => cat(hum(0.1), quiet(gap)))); // 22 s
  const most = 13.5 * RATE; // at once, all but the last seconds before the cap (15 s, counted in sound)
  k.platform.mic.feed(cat(knocks(), beat.subarray(0, most)), RATE);
  await until(() => k.server.ended() === 2, 5000); // all of it has come
  await wait(100);
  assert.equal(k.platform.streams.length, played, 'not over it');
  for (let i = most; i < beat.length && (await words(k)).length < 2; i += 1600) {
    k.platform.mic.feed(beat.subarray(i, i + 1600), RATE);
    await wait(100); // as it comes: fed all at once, the next turn begins with no gap after the cap
  }
  assert.equal((await k.events(['live.turn'])).filter((/** @type {any} */ e) => e.data.end === 'cap').length, 1);
  assert.deepEqual((await lines(k)).slice(1).map((/** @type {any} */ l) => [l.text, l.cut]), [[ANSWER, false]]);
}, { car }));

test('a turn of theirs ran to its cap before her word came, and they speak again as it comes: her voice waits', () => lookingLong([HUNG], async (k, calls) => {
  k.platform.mic.feed(cat(quiet(0.6), hum(14.8), quiet(1.2)), RATE);
  await soon(async () => (await ended(k)) >= 2, 10_000);
  await wait(800);
  assert.equal((await k.events(['live.turn'])).at(-1).data.end, 'cap');
  const played = k.platform.streams.length;
  k.platform.mic.feed(cat(quiet(0.3), hum(1)), RATE);
  await until(() => k.agent.live.view.name === 'hearing', 3000);
  calls.release();
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  const n = k.server.ended();
  k.server.goOn({ said: ANSWER, audio: tone(0.5) });
  await soon(async () => k.server.ended() > n, 5000);
  await wait(400);
  assert.equal(k.platform.streams.length, played, 'not over them');
  k.platform.mic.feed(quiet(1.2), RATE);
  await soon(async () => k.platform.streams.length > played, 5000);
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

test('two turns that waited get nothing back: both are let go, and the session stays', () => looking([LOOKS, { ...FOUND, delayMs: 2200 }, { silent: true }], async (k) => {
  k.platform.mic.feed(cat(quiet(0.6), hum(0.6)), RATE);
  await until(() => k.server.ended() === 2, 5000); // her answer has come, and waits for them
  await wait(100); // and its end has reached the page
  k.platform.mic.feed(cat(quiet(0.8), hum(0.6), quiet(0.8)), RATE);
  await soon(async () => (await ended(k)) === 3, 5000);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await soon(async () => (await silences(k)).length === 1, 15_000);
  await wait(500);
  assert.equal(got(k, 'setup').length, 1);
}));

// What they said that waits is older than what they say after it, so it goes in first, or with it, never after (review Y1: "No, day one." waited, a tap, "Day one!": the older correction went in last and was answered again).
const DAY1 = 'On day one you drove down from the city.';
const AGAIN = { heard: 'Thanks. Day one!', said: DAY1, audio: tone(0.3) };

for (const car of [false, true]) {
  test(`a turn of theirs waits, they ${car ? 'speak over her looked-up answer in the car' : 'tap her looked-up answer and speak'}: what waited goes in with it, first, as one turn`, () => looking([LOOKS, { ...FOUND, audio: tone(2.5) }, AGAIN], async (k) => {
    await says(k);
    const streams = k.platform.streams.length;
    await until(() => k.platform.streams.length > streams, 8000); // she tells what she found
    await wait(200);
    if (!car) k.agent.tap();
    await says(k, hum(0.6));
    await soon(async () => (await words(k)).includes(DAY1), 10_000);
    await wait(1500);
    assert.deepEqual(wire(k), ['start', 'end', 'start', 'end']);
    const [first, both] = sounds(k);
    assert.ok(both > first + 900, `the waiting turn and the new one: ${both} ms, the question is ${first}`);
    assert.equal((await words(k)).filter((x) => x === DAY1).length, 1, 'answered once');
  }, { car }));
}

// A typed line that waits goes in after her answer to what they say, and speech goes in at once: sent just ahead of their words, the line lost what it asked of her in 3 of 6 real runs (real Gemini 3.8 Live, 2026-12-23).
for (const twice of [false, true]) test(`a line of theirs waits and they speak over her looked-up answer in the car${twice ? ', and once more before her answer' : ''}: what they say goes in at once, the line after her answer to it`, () => looking([LOOKS, { ...FOUND, audio: tone(2.5) }, ...(twice ? [{ said: 'Never.', audio: tone(0.2), delayMs: 9000 }] : []), { ...AGAIN, delayMs: 1500 }, { said: 'Okay.', audio: tone(0.2) }], async (k) => {
  await k.agent.send('Thanks.');
  const streams = k.platform.streams.length;
  await until(() => k.platform.streams.length > streams, 8000); // she tells what she found
  await wait(200);
  k.platform.mic.feed(cat(quiet(0.6), hum(0.6)), RATE);
  await until(() => k.agent.live.view.name === 'hearing', 3000);
  await wait(100); // the stand-in has what was sent by now
  assert.deepEqual(wire(k), ['start', 'end', 'start'], 'at once, while they still speak; the line waits');
  k.platform.mic.feed(quiet(1), RATE);
  if (twice) {
    await until(() => wire(k).length === 4, 3000);
    await says(k, hum(0.6));
  }
  await soon(async () => (await words(k)).includes('Okay.'), 10_000);
  await wait(500);
  assert.deepEqual([wire(k), (await words(k)).slice(-2)], [['start', 'end', 'start', 'end', ...(twice ? ['start', 'end'] : []), '[typed] Thanks.'], [DAY1, 'Okay.']]);
}, { car: true }));

// The words said at once go in with those that waited, as one turn, and the line after them, though it was typed before the newest words.
test('a turn and a line of theirs wait and they speak over her looked-up answer in the car: both spoken parts go in as one turn, the line after her answer to it', () => looking([LOOKS, { ...FOUND, audio: tone(2.5) }, { ...AGAIN, delayMs: 1500 }, { said: 'Okay.', audio: tone(0.2) }], async (k) => {
  await says(k);
  await k.agent.send('Thanks.');
  const streams = k.platform.streams.length;
  await until(() => k.platform.streams.length > streams, 8000);
  await wait(200);
  await says(k, hum(0.6));
  await soon(async () => (await words(k)).includes('Okay.'), 15_000);
  await wait(500);
  assert.deepEqual([wire(k), (await words(k)).slice(-2)], [['start', 'end', 'start', 'end', '[typed] Thanks.'], [DAY1, 'Okay.']]);
  const [first, both] = sounds(k);
  assert.ok(both > first + 900, `the waiting turn and the new one: ${both} ms, the question is ${first}`);
}, { car: true }));

// Their words went in, the line has not: a drop there gives the next session both again, in the order they came.
test('the link drops after what they say went in, with their line still waiting: the next session gets the line, then what they said, once each', () => looking([
  LOOKS, { ...FOUND, audio: tone(2.5) }, { said: 'Never.', audio: tone(0.2), delayMs: 9000 }, { said: 'Okay.', audio: tone(0.2), delayMs: 500 }, { ...AGAIN, delayMs: 500 },
], async (k) => {
  await k.agent.send('Thanks.');
  const streams = k.platform.streams.length;
  await until(() => k.platform.streams.length > streams, 8000);
  await wait(200);
  await says(k, hum(0.6));
  await soon(async () => wire(k).length === 4, 5000);
  k.server.close(1001, 'Connection lost.');
  await soon(async () => (await words(k)).includes(DAY1), 15_000);
  await wait(500);
  assert.deepEqual([wire(k), (await words(k)).slice(-2)], [['start', 'end', 'start', 'end', '[typed] Thanks.', 'start', 'end'], ['Okay.', DAY1]]);
}, { car: true }));

// A line that waits does not hold back words they are still saying as the next session comes up.
test('the link drops while they still speak behind a waiting line: their turn goes on in the next session at once, the line after her answer to it', () => looking([
  LOOKS, { ...FOUND, delayMs: 30_000 }, { ...AGAIN, delayMs: 500 }, { said: 'Okay.', audio: tone(0.2) },
], async (k) => {
  await k.agent.send('Thanks.');
  k.platform.mic.feed(cat(quiet(0.6), hum(1)), RATE);
  await until(() => k.agent.live.view.name === 'hearing', 3000);
  k.server.close(1001, 'Connection lost.');
  await soon(async () => wire(k).length === 3, 10_000); // while they still speak
  assert.deepEqual(wire(k), ['start', 'end', 'start']);
  k.platform.mic.feed(cat(hum(1), quiet(1)), RATE);
  await soon(async () => (await words(k)).includes('Okay.'), 15_000);
  await wait(500);
  assert.deepEqual([wire(k), (await words(k)).slice(-2)], [['start', 'end', 'start', 'end', '[typed] Thanks.'], [DAY1, 'Okay.']]);
}));

test('a turn and two lines of theirs wait, the lines together: they go in as one text, in order', () => looking([LOOKS, FOUND, WELCOME, WELCOME, WELCOME], async (k) => {
  await says(k);
  await k.agent.send('And the bay?');
  await k.agent.send('No, the harbour.');
  await soon(async () => (await words(k)).length === 4, 15_000);
  await wait(500);
  assert.deepEqual(wire(k), ['start', 'end', 'start', 'end', '[typed] And the bay?\n[typed] No, the harbour.']);
}));

// OpenAI records her words where they were cut off: what goes in with what waited carries where her voice stopped, as any start does.
for (const typed of [false, true]) {
  test(`${typed ? 'a line' : 'a turn'} waits, they speak over her in the car: the provider is told where her voice stopped`, async () => {
  const k = await liveKit([LOOKS, { ...FOUND, audio: tone(2.5) }, AGAIN, { said: 'Okay.', audio: tone(0.2) }], { pace: 1, koe: { type: [asleep] }, agent: { secondMs: 1000 } });
  try {
    k.platform.streamSpeed = 1;
    k.voice.route = async () => 'car';
    const connect = k.agent.live.c.llm.live.bind(k.agent.live.c.llm);
    /** @type {any[]} */
    const starts = [];
    k.agent.live.c.llm.live = async (/** @type {any[]} */ ...a) => {
      const s = await connect(...a);
      const activity = s.activity.bind(s);
      s.activity = (/** @type {'start' | 'end'} */ edge, /** @type {any} */ o) => { if (edge === 'start') starts.push(o ?? {}); return activity(edge, o); };
      const text = s.text.bind(s);
      s.text = (/** @type {string} */ t, /** @type {any} */ o) => { if (o?.playedMs) starts.push(o); return text(t, o); };
      return s;
    };
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await says(k);
    await soon(async () => (await words(k)).length === 1, 10_000);
    if (typed) await k.agent.send('Thanks.');
    else await says(k);
    const streams = k.platform.streams.length;
    await until(() => k.platform.streams.length > streams, 8000);
    await wait(500);
    await says(k, hum(0.6));
    assert.ok(starts.length >= 2, 'the question, then what they say now');
    assert.ok(starts[1].playedMs > 0, `where her voice stopped: ${JSON.stringify(starts)}`);
  } finally {
    await k.done();
  }
  });
}

// Words written late belong to the turn that was sent: one that waits was never heard (review Y2).
test("the last words of their question come after their next turn began: the question's line keeps them, and the next line is its own", () => looking([
  { ...LOOKS, heard: 'Is the museum', endAt: 1300, heardAfter: ' open?' }, FOUND, WELCOME,
], async (k) => {
  await soon(async () => got(k, 'toolResponse').length === 1, 5000); // "Let me check." has begun, its turn not ended yet
  await says(k, hum(0.5));
  await soon(async () => (await words(k)).length === 3, 12_000);
  await wait(500);
  const log = await k.events(['heard', 'heard.text']);
  const lines = new Map();
  for (const e of log) lines.set(e.data.of ?? e.data.id, e.data.text);
  assert.deepEqual([...lines.values()], [ASK, 'Thanks.']);
}, { spoken: false }));

/** ms of the voice kit's 600 Hz hum in the sound of each of their turns as it went in: which of their turns went. @param {any} k */
const hums = (k) => {
  /** @type {number[][]} */
  const turns = [];
  for (const m of k.server.received()) {
    if (m.realtimeInput?.activityStart) turns.push([]);
    if (m.realtimeInput?.audio) { const b = Buffer.from(m.realtimeInput.audio.data, 'base64'); for (let i = 0; i + 1 < b.length; i += 2) turns[turns.length - 1].push(b.readInt16LE(i) / 32768); }
  }
  return turns.map((x) => {
    let ms = 0;
    for (let i = 0; i + 320 <= x.length; i += 320) {
      let c = 0;
      let q = 0;
      let e = 0;
      for (let j = 0; j < 320; j++) { const w = (2 * Math.PI * 600 * j) / RATE; c += x[i + j] * Math.cos(w); q += x[i + j] * Math.sin(w); e += x[i + j] ** 2; }
      if (e > 0.02 && (2 * (c * c + q * q)) / (320 * e) > 0.9) ms += 20;
    }
    return ms;
  });
};

// Talk goes on while she looks something up (her answer waits for a pause): the first thing that waits is kept however much follows it, the oldest after it go (review Y8).
test('their first words after "Let me check." are kept through 25 s of talk after them, and what follows is kept as far as one turn holds', () => {
  /** @type {ReturnType<typeof heldCalls>} */
  let calls;
  return looking([{ ...LOOKS, andThen: false }, { said: ANSWER, audio: tone(0.3) }, WELCOME], async (k) => {
    const one = await clip('where-eat');
    const talk = cat(quiet(0.3), one, quiet(0.2), one, quiet(0.2), one, quiet(1));
    await says(k, hum(0.8)); // what they ask next
    for (let i = 0; i < 6; i++) await says(k, talk);
    calls.release();
    await soon(async () => got(k, 'toolResponse').length === 1, 5000);
    k.server.goOn({ said: ANSWER, audio: tone(0.5) });
    await soon(async () => wire(k).filter((x) => x === 'start').length === 2, 15_000);
    await wait(500);
    const [, held] = hums(k);
    assert.ok(held > 600, `the first: ${held} ms of its hum went in`);
    const [first, all] = sounds(k);
    assert.ok(all > first + 1000 + 2 * (talk.length / RATE) * 1000, `and what followed: ${all} ms`);
    assert.ok(all < 1000 + 15_500 + (talk.length / RATE) * 1000 + 2000, `no more than the first and one turn's worth: ${all} ms`);
  }, { before: (/** @type {any} */ k) => { calls = heldCalls(k); } });
});

// Her already_told for their own words is answered at once, with nothing held for it (review Y15).
test('she answers their "Okay." with already_told alone and says nothing after: what they say next goes in at once', () => looking([
  { heard: 'Okay.', tool: { name: 'already_told', args: {} }, endAt: 200 }, { said: 'Near.', audio: tone(0.2) },
], async (k) => {
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  await wait(300);
  await says(k);
  await soon(async () => wire(k).filter((x) => x === 'start').length === 2, 2500);
}, { spoken: false }));

// The same for a typed line: it is told so too, not answered with silence (review Y10).
test('she answers a typed line with already_told alone: she is told there is no new note, and says it', async () => {
  const k = await liveKit([{ heard: 'Hi.', said: 'Hello.', audio: tone(0.2) }, { tool: { name: 'already_told', args: {} }, andThen: true }, { said: ANSWER, audio: tone(0.3) }], { koe: { type: [asleep] }, agent: { secondMs: 1000 } });
  try {
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await says(k);
    await soon(async () => (await words(k)).length === 1, 10_000);
    await k.agent.send(ASK);
    await soon(async () => (await words(k)).length === 2, 5000);
    const [answer] = got(k, 'toolResponse').flatMap((/** @type {any} */ m) => m.toolResponse.functionResponses);
    assert.match(answer.response.result, /There is no new note/);
    assert.equal(answer.scheduling, undefined, 'she goes on after it');
    const told = (await k.events(['tool.result'])).map((/** @type {any} */ e) => e.data.name);
    assert.deepEqual(told, ['already_told']);
  } finally {
    await k.done();
  }
});

// Her already_told for a question asked again is no answer yet: she is told there is no new note, and says it next. Until she does, it is owed as any question is (second review, opus 2).
const AGAIN_ASKED = 'What time is the ferry again?';
const ASKS_AGAIN = [{ heard: 'What time is the ferry?', said: 'At four.', audio: tone(0.3) }, { heard: AGAIN_ASKED, tool: { name: 'already_told', args: {} }, delayMs: 700, endAt: 200 }];
/** Their two spoken questions, the second answered by already_told alone, and annai has told her there is no new note. @param {any[]} turns @param {(k: any) => Promise<void>} fn @param {(k: any) => Promise<void>} [second] how they ask it */
async function askedAgain(turns, fn, second = says) {
  const k = await liveKit(turns, { pace: 1, koe: { type: [asleep] }, agent: { secondMs: 1000 } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await says(k);
    await soon(async () => (await words(k)).length === 1, 10_000);
    await wait(600);
    await second(k);
    await soon(async () => got(k, 'toolResponse').length === 1, 5000);
    await fn(k);
  } finally {
    await k.done();
  }
}

test("she is told there is no new note for what they ask again: a note of Kokoro's that came as they asked waits until she has said the answer", () => askedAgain(
  [...ASKS_AGAIN, { said: 'The fuel station ahead is open until ten.', audio: tone(0.4) }],
  async (k) => {
    await wait(1200);
    assert.deepEqual(notesIn(k), [], 'the note waits for her answer');
    k.server.goOn({ said: 'At four.', audio: tone(0.3) });
    await soon(async () => notesIn(k).length === 1, 10_000);
  },
  async (k) => {
    const n = await ended(k);
    k.platform.mic.feed(cat(quiet(0.6), await clip('where-eat')), RATE);
    await until(() => k.agent.live.view.name === 'hearing', 5000);
    await tell(k);
    k.platform.mic.feed(quiet(1), RATE);
    await soon(async () => (await ended(k)) > n, 10_000);
  },
));

test('she is told there is no new note for what they ask again, and the link drops before she says the answer: it goes in again', () => askedAgain(
  [...ASKS_AGAIN, { heard: AGAIN_ASKED, said: 'At four.', audio: tone(0.3) }],
  async (k) => {
    await wait(400);
    k.server.close(1001, 'Connection lost.');
    await soon(async () => (await words(k)).length === 2, 10_000);
    assert.deepEqual([got(k, 'setup').length, wire(k).filter((x) => x === 'start').length], [2, 3]);
  },
));

test('the same for a typed line: the link drops before she says the answer, and it goes in again', async () => {
  const k = await liveKit([{ heard: 'Hi.', said: 'Hello.', audio: tone(0.2) }, { tool: { name: 'already_told', args: {} }, delayMs: 600, endAt: 200 }, { said: ANSWER, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep] }, agent: { secondMs: 1000 } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await says(k);
    await soon(async () => (await words(k)).length === 1, 10_000);
    await k.agent.send(ASK);
    await soon(async () => got(k, 'toolResponse').length === 1, 5000);
    await wait(400);
    k.server.close(1001, 'Connection lost.');
    await soon(async () => (await words(k)).length === 2, 10_000);
    assert.deepEqual([(await words(k))[1], textsIn(k).filter((t) => t === `[typed] ${ASK}`).length, got(k, 'setup').length], [ANSWER, 2, 2]);
  } finally {
    await k.done();
  }
});

// A word of hers first ("Just a moment.") ends the wait, and was all that a question asked again got (real Gemini 3.8 Live, 2026-12-22 and 23): her call after it is answered as one with no word before it, and her word is no answer.
/** annai's answers to her calls: the words, and whether she goes on after them. @param {any} k */
const toldBack = (k) => got(k, 'toolResponse').flatMap((/** @type {any} */ m) => m.toolResponse.functionResponses).map((/** @type {any} */ r) => [/There is no new note/.test(r.response.result) ? 'no new note' : r.response.result, r.scheduling ?? 'goes on']);
const MOMENT = { heard: AGAIN_ASKED, said: 'Just a moment.', audio: tone(0.3), tool: { name: 'already_told', args: {} }, delayMs: 700, endAt: 300 };
test('they ask the same again, she says "Just a moment." and calls already_told: she is told there is no new note, and says the answer', () => askedAgain(
  [ASKS_AGAIN[0], MOMENT, { said: 'At four, from the pier.', audio: tone(0.3) }],
  async (k) => {
    k.server.goOn({ said: 'At four, from the pier.', audio: tone(0.3) });
    await soon(async () => (await words(k)).length === 3, 10_000);
    assert.deepEqual([await words(k), toldBack(k)], [['At four.', 'Just a moment.', 'At four, from the pier.'], [['no new note', 'goes on']]]);
    assert.deepEqual([await silences(k), got(k, 'setup').length, textsIn(k)], [[], 1, []], 'nothing asked in annai\'s words, one session');
  },
));

for (const [when, late] of /** @type {[string, any][]} */ ([['before', {}], ['after', { saidAt: 200 }]])) test(`the same for a typed line, her word written ${when} the call, and the link drops: the line goes in again, as her word was no answer`, async () => {
  const k = await liveKit([{ heard: 'Hi.', said: 'Hello.', audio: tone(0.2) }, { ...MOMENT, heard: undefined, delayMs: 300, ...late, ...(when === 'after' ? { endAt: undefined } : {}) }, { said: ANSWER, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep] }, agent: { secondMs: 1000 } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await says(k);
    await soon(async () => (await words(k)).length === 1, 10_000);
    await k.agent.send(ASK);
    await soon(async () => got(k, 'toolResponse').length === 1, 5000);
    assert.deepEqual(toldBack(k), [['no new note', 'goes on']]);
    await wait(600);
    k.server.close(1001, 'Connection lost.');
    await soon(async () => (await words(k)).length === 3, 10_000);
    assert.deepEqual([await words(k), textsIn(k).filter((t) => t === `[typed] ${ASK}`).length], [['Hello.', 'Just a moment.', ANSWER], 2]);
  } finally {
    await k.done();
  }
});

// After a look-up with no word before it, the wait for their question still stands as she says the answer: her call after it, in the same turn, is not taken for theirs.
test('after a look-up with no word before it she says the whole answer and calls already_told: nothing tells her to say it again', () => looking([
  { heard: ASK, tool: LIST, endAt: 200, andThen: true }, { said: ANSWER, audio: tone(0.5), delayMs: 800, tool: { name: 'already_told', args: {} }, endAt: 300 },
], async (k) => {
  await soon(async () => got(k, 'toolResponse').length === 2, 10_000);
  assert.deepEqual(toldBack(k)[1], ['Noted: the user has it already.', 'SILENT']);
  await soon(async () => (await words(k)).length === 1, 10_000);
  assert.deepEqual(await words(k), [ANSWER]);
}, { spoken: false }));

test('she tells a note of Kokoro\'s and calls already_told: never told that there is no new note, whatever they had asked before it', () => looking([
  { heard: ASK, said: ANSWER, audio: tone(0.3) }, { said: 'The fuel station ahead is open until ten.', audio: tone(0.4), tool: { name: 'already_told', args: {} }, endAt: 200 },
], async (k) => {
  await tell(k);
  await soon(async () => got(k, 'toolResponse').length === 1, 10_000);
  await soon(async () => (await words(k)).length === 2, 5000);
  assert.deepEqual(toldBack(k), [['Noted: the user has it already.', 'SILENT']]);
}));

// That wait for her answer is no look-up's and no work of Kokoro's: it ends at its 8 seconds while Kokoro works on another question, and what waits for her goes in.
test("she is told there is no new note for what they ask again and says nothing, while Kokoro works on another question: a note of Kokoro's goes in once her 8 seconds are over", async () => {
  /** @type {() => void} */
  let free = () => {};
  const go = new Promise((r) => { free = () => r(undefined); });
  const k = await liveKit([
    { heard: 'Find us dinner.', said: 'One moment.', audio: tone(0.3), tool: { name: 'tell_kokoro', args: { text: 'Find us dinner.' } }, endAt: 400 }, { heard: 'Find us dinner, please.', tool: { name: 'already_told', args: {} }, delayMs: 700, endAt: 200 },
    { said: 'The fuel station ahead is open until ten.', audio: tone(0.4) },
  ], { pace: 1, koe: { type: [asleep] }, agent: { secondMs: 500 }, hold: async () => { await go; }, kokoro: [{ rules: [{ match: '.', reply: asleep }] }] });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await says(k);
    await soon(async () => got(k, 'toolResponse').length === 1, 8000);
    await wait(700);
    await says(k);
    await soon(async () => got(k, 'toolResponse').length === 2, 8000);
    await tell(k);
    await soon(async () => notesIn(k).length === 1, 10_000);
    assert.ok(k.agent.kokoroWorking, 'Kokoro still works');
  } finally {
    free();
    await k.done();
  }
});

// Kokoro's look-ups hold nothing they say; a line they type meanwhile goes in behind annai's one sentence that he still looks, or she asks him the same again, and when at once, his look-up starts over (real Gemini 3.8 Live, 2026-12-21).
const STILL = '[annai] Your lookup is still running; its answer will come by itself. If asked, say so; answer anything else as usual.';
const HANDS_ON = { said: 'One moment.', audio: tone(0.2), tool: { name: 'tell_kokoro', args: { text: ASK } }, endAt: 200 };
const TELLS_HER = { toolCalls: [{ name: 'tell_koe', input: { text: ANSWER, for_user: ANSWER } }, asleep.toolCalls[0]] };
/**
 * They have typed a question, and she has passed it on to Kokoro, who works until `free()` and then tells her, or does `reply` with her question instead. calls: his model calls so far.
 * @param {any[]} turns @param {(k: any, free: () => void, calls: () => number) => Promise<void>} fn @param {any} [reply] @param {number} [secondMs] the agent's: his turn gathers for 1.5 of them before it begins
 */
async function handedOn(turns, fn, reply = TELLS_HER, secondMs = 1000) {
  /** @type {() => void} */
  let free = () => {};
  const go = new Promise((r) => { free = () => r(undefined); });
  let n = 0;
  const k = await liveKit([HANDS_ON, ...turns], { koe: { type: [asleep] }, agent: { secondMs }, hold: async () => { n++; await go; }, kokoro: [{ rules: [{ match: 'Koe (asks|notes)', times: 1, reply }, { match: '.', reply: asleep }] }] });
  try {
    await k.voice.unlock();
    await k.agent.send(ASK);
    await soon(async () => got(k, 'toolResponse').length === 1 && (await words(k)).length === 1, 10_000);
    await idleAtRest(k);
    await fn(k, free, () => n);
  } finally {
    free();
    await k.done();
  }
}
/** Her session is at rest. @param {any} k */
const idleAtRest = async (k) => { await wait(400); await until(() => !k.agent.live.busy, 5000); };
/** They type it, and she has answered. @param {any} k @param {string} line */
const types = async (k, line) => {
  const n = (await words(k)).length;
  await k.agent.send(line);
  await soon(async () => (await words(k)).length === n + 1, 10_000);
  await idleAtRest(k);
};

test('a line typed while Kokoro still looks for what she asked him goes in behind the sentence that says so, once: not before the question itself, nor before the next line', () => handedOn(
  [{ said: 'Still looking.', audio: tone(0.2) }],
  async (k) => {
    await types(k, 'What did you find?');
    await types(k, 'What time is dinner?');
    assert.deepEqual(textsIn(k), [`[typed] ${ASK}`, `${STILL}\n[typed] What did you find?`, '[typed] What time is dinner?']);
    assert.deepEqual((await k.agent.live.sees()).told.map((/** @type {any} */ x) => x.text), [STILL], 'What each half sees shows it');
  },
));

test('a fresh session is told once too, and so is she of the next question she passes on', () => handedOn(
  [{ said: 'Still looking.', audio: tone(0.2) }, { said: 'Not yet.', audio: tone(0.2) }, HANDS_ON, { said: 'Soon.', audio: tone(0.2) }],
  async (k) => {
    await types(k, 'What did you find?');
    k.server.close(1001, 'Connection lost.');
    await soon(async () => got(k, 'setup').length === 2 && !k.agent.live.busy, 10_000);
    await types(k, 'And now?');
    await types(k, 'Ask for a table outside.'); // passed on
    await types(k, 'Any news?');
    assert.deepEqual(textsIn(k).slice(1), [`${STILL}\n[typed] What did you find?`, `${STILL}\n[typed] And now?`, '[typed] Ask for a table outside.', `${STILL}\n[typed] Any news?`]);
  },
));

// What he found may be on the screen already (his card), with only her word about it still to come: a waiting note says nothing of a lookup, nor does a recap or a reminder that waits.
test('once Kokoro has told her, a line goes in as it is, and so does one typed while a note of his waits for her voice to end', () => handedOn(
  [{ said: ANSWER, audio: tone(0.2) }, { said: 'All right, and the coast road is open all the way down to the lighthouse.', audio: tone(4) }, { said: 'Noted.', audio: tone(0.2) }],
  async (k, free) => {
    free();
    await soon(async () => (await words(k)).length === 2, 10_000);
    await idleAtRest(k);
    k.platform.streamSpeed = 1;
    await k.agent.send('Thanks.');
    await until(() => k.agent.live.view.name === 'speaking', 5000);
    await tell(k);
    await k.agent.send('What time is dinner?');
    await soon(async () => textsIn(k).filter((t) => t.includes('[typed]')).length === 3, 5000);
    assert.deepEqual(textsIn(k).filter((t) => t.includes('[typed]')).slice(1), ['[typed] Thanks.', '[typed] What time is dinner?']);
  },
));

// Nobody waits for Kokoro once her question is off his hands, told or not: the sentence said he still looked, and she said so, and nothing came.
test("the sign's Stop takes her question from Kokoro: a line typed after it goes in as it is", () => handedOn(
  [{ said: 'Lovely.', audio: tone(0.2) }],
  async (k) => {
    assert.equal(k.agent.kokoro.turning, false, 'still gathering: no turn of his ends to say so');
    k.agent.stop();
    await types(k, 'Nice weather, is it not?');
    assert.deepEqual(textsIn(k).slice(1), ['[typed] Nice weather, is it not?']);
  },
  TELLS_HER, 5000, // 7.5 s of gathering: the test must get to its Stop inside them on a loaded host too
));

test('Kokoro ends his turn on her question telling nobody: a line typed then goes in as it is', () => handedOn(
  [{ said: 'Lovely.', audio: tone(0.2) }],
  async (k, free) => {
    free();
    await until(() => !k.agent.kokoro.busy, 5000);
    await types(k, 'Nice weather, is it not?');
    assert.deepEqual(textsIn(k).slice(1), ['[typed] Nice weather, is it not?']);
  },
  asleep,
));

// His turn had not read the line, so his answer did not count for what was typed; it did count for her question.
test("a line typed during Kokoro's call: once he has told her and read it, a fresh session's line goes in as it is", () => handedOn(
  [{ said: 'Still looking.', audio: tone(0.2) }, { said: ANSWER, audio: tone(0.2) }, { said: 'Bye.', audio: tone(0.2) }],
  async (k, free, calls) => {
    await until(() => calls() === 1, 10_000);
    await types(k, 'Nice weather, is it not?');
    free();
    await soon(async () => (await words(k)).length === 3, 10_000);
    await until(() => !k.agent.kokoro.busy, 5000);
    await idleAtRest(k);
    k.server.close(1001, 'Connection lost.');
    await soon(async () => got(k, 'setup').length === 2 && !k.agent.live.busy, 10_000);
    await types(k, 'Good night then.');
    assert.deepEqual(textsIn(k).filter((t) => t.includes('[typed]')).slice(1), [`${STILL}\n[typed] Nice weather, is it not?`, '[typed] Good night then.']);
  },
));

test("a question of hers asked during Kokoro's last call is still looked for when that turn ends telling nobody", async () => {
  /** @type {((v?: unknown) => void)[]} */
  const calls = [];
  const again = { said: 'One moment.', audio: tone(0.2), tool: { name: 'tell_kokoro', args: { text: 'Where do we eat?' } }, endAt: 200 };
  const k = await liveKit([HANDS_ON, again, { said: 'Soon.', audio: tone(0.2) }], { koe: { type: [asleep] }, agent: { secondMs: 1000 }, hold: async () => { await new Promise((r) => { calls.push(r); }); }, kokoro: [{ rules: [{ match: '.', reply: asleep }] }] });
  try {
    await k.voice.unlock();
    await k.agent.send(ASK);
    await until(() => calls.length === 1, 10_000);
    await idleAtRest(k);
    await types(k, 'Where do we eat?'); // passed on: it waits for his turn to end
    calls[0]();
    await until(() => calls.length === 2, 10_000);
    await types(k, 'Any news?');
    assert.equal(textsIn(k).at(-1), `${STILL}\n[typed] Any news?`);
  } finally {
    for (const go of calls) go();
    await k.done();
  }
});

// He can tell her and work on in the same turn (149 of 204 turns in the test talks had another model call after it): from then a line goes in as it is, until she passes him another question, which that turn can take up.
test('once Kokoro has told her, a line goes in as it is though his turn goes on, until a question she passes on after that joins it', async () => {
  /** @type {((v?: unknown) => void)[]} */
  const calls = [];
  const tellsHer = { toolCalls: TELLS_HER.toolCalls.slice(0, 1) };
  const goesOn = { toolCalls: [{ name: 'recall', input: { query: 'ferry' } }] };
  const again = { said: 'Let me ask.', audio: tone(0.2), tool: { name: 'tell_kokoro', args: { text: 'Is the ferry running?' } }, endAt: 200 };
  const k = await liveKit([HANDS_ON, { said: ANSWER, audio: tone(0.2) }, { said: 'You are welcome.', audio: tone(0.2) }, again, { said: 'Not yet.', audio: tone(0.2) }], { koe: { type: [asleep] }, agent: { secondMs: 1000 },
    hold: async () => { await new Promise((r) => { calls.push(r); }); }, kokoro: [[tellsHer, goesOn, asleep]] });
  try {
    await k.voice.unlock();
    await k.agent.send(ASK);
    await until(() => calls.length === 1, 10_000);
    await idleAtRest(k);
    calls[0]();
    await soon(async () => (await words(k)).length === 2, 10_000);
    await until(() => calls.length === 2, 10_000);
    await idleAtRest(k);
    await types(k, 'Thanks.');
    await types(k, 'And the ferry?'); // passed on: it joins the turn at its next step
    calls[1]();
    await until(() => calls.length === 3, 10_000);
    await types(k, 'Any news?');
    assert.deepEqual(textsIn(k).filter((t) => t.includes('[typed]')).slice(1), ['[typed] Thanks.', '[typed] And the ferry?', `${STILL}\n[typed] Any news?`]);
  } finally {
    for (const go of calls) go();
    await k.done();
  }
});

for (const [what, call, told] of /** @type {[string, any, boolean][]} */ ([
  ['her speak, which reaches Koe as a note, has told her: a line goes in as it is', { name: 'speak', input: { text: ANSWER } }, true],
  ['a tell_koe of his that is refused has told her nothing: a line still goes in behind the sentence', { name: 'tell_koe', input: { text: ' ' } }, false],
])) test(`as his turn goes on, ${what}`, async () => {
  /** @type {((v?: unknown) => void)[]} */
  const calls = [];
  const k = await liveKit([HANDS_ON, ...(told ? [{ said: ANSWER, audio: tone(0.2) }] : []), { said: 'You are welcome.', audio: tone(0.2) }], { koe: { type: [asleep] }, agent: { secondMs: 1000 },
    hold: async () => { await new Promise((r) => { calls.push(r); }); }, kokoro: [[{ toolCalls: [call] }, asleep]] });
  try {
    await k.voice.unlock();
    await k.agent.send(ASK);
    await until(() => calls.length === 1, 10_000);
    await idleAtRest(k);
    calls[0]();
    await until(() => calls.length === 2, 10_000);
    if (told) await soon(async () => (await words(k)).length === 2, 10_000);
    await idleAtRest(k);
    await types(k, 'Thanks.');
    assert.equal(textsIn(k).at(-1), told ? '[typed] Thanks.' : `${STILL}\n[typed] Thanks.`);
  } finally {
    for (const go of calls) go();
    await k.done();
  }
});

test('another conversation is opened while Kokoro still gathers her question: a line typed there goes in as it is', () => handedOn(
  [{ said: 'Good morning.', audio: tone(0.2) }],
  async (k) => {
    await k.agent.open(null);
    await k.agent.send('Good morning.');
    await soon(async () => textsIn(k).some((t) => t.includes('Good morning.')), 10_000);
    assert.equal(textsIn(k).at(-1), '[typed] Good morning.');
  },
  TELLS_HER, 5000, // still gathering as it opens, on a loaded host too
));

// Words still being said as the page goes away, begun while she looked something up, are in no list yet: they get the card too (second review, sa F2).
test('the page goes out of view while they still speak during her look-up: it gets the card', () => looking([LOOKS, { ...FOUND, delayMs: 6000 }], async (k) => {
  k.platform.mic.feed(cat(quiet(0.3), hum(1.2)), RATE);
  await until(() => k.agent.live.view.name === 'hearing', 5000);
  await wait(200);
  k.agent.hush('away');
  await wait(300);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.body), ['If no answer comes, send your message again.']);
}));

// Their words don't wait for Kokoro (review Y16): the look-up's own wait ends at its 8 seconds, and a look-up she passed to Kokoro waits for nothing.
for (const [what, turns, to] of /** @type {[string, any[], number][]} */ ([
  ['Kokoro works on another question, and her look-up gets nothing back', [
    { heard: 'Find us dinner.', said: 'One moment.', audio: tone(0.3), tool: { name: 'tell_kokoro', args: { text: 'Find us dinner.' } }, endAt: 400 }, { ...LOOKS, andThen: false }, { heard: 'Hello?', said: 'Yes?', audio: tone(0.2) },
  ], 11_000],
  ['she looks something up and then passes it to Kokoro, saying nothing', [
    { heard: ASK, tool: LIST, endAt: 200, andThen: true }, { tool: { name: 'tell_kokoro', args: { text: ASK } }, delayMs: 800, endAt: 200 }, { heard: 'And the bay?', said: 'Near.', audio: tone(0.2) },
  ], 3000],
])) {
  test(`${what}: what they say next doesn't wait for Kokoro`, async () => {
    /** @type {() => void} */
    let free = () => {};
    const go = new Promise((r) => { free = () => r(undefined); });
    const k = await liveKit(turns, { pace: 1, koe: { type: [asleep] }, agent: { secondMs: 1000 }, hold: async () => { await go; }, kokoro: [{ rules: [{ match: '.', reply: asleep }] }] });
    try {
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.tap();
      await until(() => k.agent.live.listening, 3000);
      for (let i = 0; i < turns.length - 1; i++) {
        await says(k);
        await soon(async () => got(k, 'toolResponse').length === i + 1, 8000);
        await wait(700);
      }
      await says(k);
      const t = Date.now();
      await soon(async () => wire(k).filter((x) => x === 'start').length === turns.length, to);
      assert.ok(k.agent.kokoroWorking, `Kokoro still works; in after ${Date.now() - t} ms`);
    } finally {
      free();
      await k.done();
    }
  });
}

// A provider may send a word before her first sound (OpenAI; not seen on Gemini): it is still what she says after the look-up, and waits for them (review Y17).
for (const car of [false, true]) {
  test(`her first word comes before her first sound${car ? ', in the car' : ''}: her voice waits for them, and they go on after a pause without cutting it`, () => looking([LOOKS, { ...FOUND, audio: tone(0.6), delayMs: 2200, saidFirst: true }, WELCOME], async (k) => {
    const streams = k.platform.streams.length;
    k.platform.mic.feed(cat(quiet(0.6), hum(0.6)), RATE);
    await until(() => k.server.ended() === 2, 5000);
    await wait(200);
    assert.equal(k.platform.streams.length, streams, 'not over them');
    k.platform.mic.feed(cat(quiet(0.8), hum(0.6)), RATE); // a pause, and they go on
    await wait(100);
    k.platform.mic.feed(quiet(1), RATE);
    await soon(async () => (await words(k)).length === 3, 10_000);
    assert.deepEqual((await lines(k)).map((l) => [l.text, l.cut]), DONE.map((x) => [x, false]));
  }, { car }));
}

test('the page goes out of view with what they said waiting: it gets the card', () => looking([LOOKS, { ...FOUND, delayMs: 5000 }, WELCOME], async (k) => {
  await says(k);
  k.agent.hush('away');
  await wait(300);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.body), ['If no answer comes, send your message again.']);
  assert.deepEqual(wire(k), ['start', 'end']);
}));

test('the Stop with what they said waiting: no card, their own act, and nothing goes in', () => looking([LOOKS, { ...FOUND, delayMs: 5000 }, WELCOME], async (k) => {
  await says(k);
  await k.agent.send('And the bay?');
  await wait(300); // it waits in the list
  k.agent.stop();
  await wait(500);
  assert.deepEqual([k.notices.map((/** @type {any} */ n) => n.body), wire(k)], [[], ['start', 'end']]);
  const before = wire(k);
  k.agent.tap(); // a new session: nothing of what they said or typed goes into it
  await until(() => k.agent.live.listening, 3000);
  await wait(1500);
  assert.deepEqual(wire(k), before);
}));

// Her turn that called is still open, the call answered: what she found is still to come, so what they say waits (review Y13).
test('they speak while her turn is still open, after her call: it waits, and goes in once she has said what she found', () => looking([{ ...LOOKS, endAt: 2500 }, FOUND, WELCOME], async (k) => {
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  await says(k);
  assert.equal(k.server.ended(), 0, 'her turn is open');
  assert.deepEqual(wire(k), ['start', 'end']);
  await soon(async () => (await words(k)).length === 3, 12_000);
  assert.deepEqual([await words(k), wire(k)], [DONE, ['start', 'end', 'start', 'end']]);
}, { spoken: false }));

// Nothing is in flight while they talk on: the line waits, no 8 seconds run, and nothing is asked.
test('a line of theirs waits, they tap and talk on past the silent limit: what they say goes in at once, the line after her answer, and nothing is asked while they speak', () => looking([LOOKS, { ...FOUND, audio: tone(2.5) }, AGAIN, { said: 'Okay.', audio: tone(0.2) }], async (k) => {
  await k.agent.send('Thanks.');
  const streams = k.platform.streams.length;
  await until(() => k.platform.streams.length > streams, 8000);
  await wait(200);
  k.agent.tap();
  k.platform.mic.feed(cat(quiet(0.6), hum(1)), RATE);
  await until(() => k.agent.live.view.name === 'hearing', 3000);
  await wait(5000); // past the line's 8 seconds, 4 here
  assert.deepEqual([wire(k), await silences(k), got(k, 'setup').length], [['start', 'end', 'start'], [], 1], 'at once, and nothing more goes in');
  k.platform.mic.feed(cat(hum(1), quiet(1)), RATE);
  await soon(async () => (await words(k)).includes('Okay.'), 15_000);
  assert.deepEqual([(await words(k)).slice(-2), wire(k)], [[DAY1, 'Okay.'], ['start', 'end', 'start', 'end', '[typed] Thanks.']]); // her looked-up answer was cut by the tap
}, { agent: { secondMs: 500 } }));

test('a line and a turn of theirs wait, and the line gets nothing back: a fresh session gets the line again, then what they said', () => looking([LOOKS, { ...FOUND, delayMs: 4000 }, { silent: true }, { said: 'Okay.', audio: tone(0.2) }, AGAIN], async (k) => {
  await k.agent.send('Thanks.');
  await wait(500); // the line is in the list before they speak
  await says(k, hum(0.6));
  await soon(async () => got(k, 'setup').length === 2, 20_000);
  await soon(async () => (await words(k)).includes(DAY1), 15_000);
  assert.deepEqual([(await words(k)).slice(-2), wire(k)], [['Okay.', DAY1], ['start', 'end', '[typed] Thanks.', '[typed] Thanks.', 'start', 'end']]);
}));

// Words written late for a turn that went in before her call, and that nothing marked answered, are written though their next turn waits.
test('their words come late for a turn that went in before her call, while their next one waits: they are written', async () => {
  const k = await liveKit([{ said: 'Never.', delayMs: 60_000 }, { heard: 'And the bay?', said: 'Near.', audio: tone(0.2), delayMs: 3000 }, { said: ANSWER, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep] }, agent: { secondMs: 1000 } });
  const calls = heldCalls(k);
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await k.agent.send(ASK);
    await wait(100);
    const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
    k.platform.mic.feed(all.subarray(0, 16 * 1300), RATE);
    await soon(async () => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityStart), 10_000);
    k.server.goOn({ said: 'Let me check.', audio: tone(0.3), tool: LIST, endAt: 400 });
    await soon(async () => calls.came() === 1, 5000);
    k.platform.mic.feed(all.subarray(16 * 1300), RATE);
    await soon(async () => (await ended(k)) === 1, 5000);
    await says(k, hum(0.6));
    assert.equal(wire(k).filter((x) => x === 'start').length, 1, 'the next one waits');
    await soon(async () => (await k.events(['heard', 'heard.text'])).some((/** @type {any} */ e) => e.data.text === 'And the bay?'), 8000);
  } finally {
    calls.release();
    await k.done();
  }
});

// Two calls in one message, a look-up and a word to Kokoro: she still speaks after the look-up, whichever is answered last.
test('she looks something up and passes something to Kokoro in one message: what they say still waits for what she found', () => looking([{ ...LOOKS, andThen: false, also: { name: 'tell_kokoro', args: { text: ASK } } }], async (k) => {
  await soon(async () => got(k, 'toolResponse').length === 2, 5000);
  await wait(200);
  await says(k);
  assert.deepEqual(wire(k), ['start', 'end'], 'it waits');
  k.server.goOn({ said: ANSWER, audio: tone(0.5) });
  await soon(async () => wire(k).length === 4, 10_000);
}, {
  spoken: false,
  before: (/** @type {any} */ k) => { // the word to Kokoro is answered after the look-up
    const { koe } = k.agent.live.c;
    const call = koe.liveCall.bind(koe);
    koe.liveCall = async (/** @type {any} */ e, /** @type {any[]} */ ...a) => { if (e.name === 'tell_kokoro') await wait(500); return call(e, ...a); };
  },
}));

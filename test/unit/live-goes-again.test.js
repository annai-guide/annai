// Koe live: what crosses a drop (live.js #given, #goAgain): what went into the session that is gone and she hasn't answered whole goes into the fresh one again as it went in: a line with its photos, a spoken turn's sound, a wake.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone, say, got, ARRIVING } from './koe-live-kit.js';
import { wait, textsIn, words, FOR_USER, NOTE, join, zeros } from './live-flight-kit.js';
import { clip, quiet, cat } from './voice-kit.js';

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
const back = (k, n = 2) => soon(async () => k.server.connections().length === n && k.server.openCount() === 1 && k.agent.live.state === 'open', 10_000);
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
/** @param {any} k */
const heard = async (k) => (await k.events(['heard', 'heard.text'])).map((/** @type {any} */ e) => e.data.text);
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

for (const [when, ms] of /** @type {[string, number][]} */ ([['before its words were written', 50], ['with its words written', 600]])) {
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
  const at = 16 * 1300;
  k.platform.mic.feed(all.subarray(0, at), 16_000);
  await soon(async () => got(k, 'realtimeInput').filter((/** @type {any} */ m) => m.realtimeInput.audio).length >= 3, 10_000);
  drop(k);
  await ready(k);
  k.platform.mic.feed(all.subarray(at), 16_000);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  const [first, second] = perConnection(k);
  assert.deepEqual([second[0], second.length, second[2]], ['start', 3, 'end']);
  assert.ok(Number(second[1]) > Number(first[1]) + 500, `${first} | ${second}`);
  assert.ok(Number(second[1]) >= 1900, `all of it: ${second[1]} ms`);
  assert.deepEqual(await heard(k), [ASK]);
}));

test('talk that is not for her, and the link drops: it goes in again as it was, and nothing tells her to answer', () => live([
  { heard: 'No, the other car park, honey.', heardFirst: true, silent: true },
  { heard: 'No, the other car park, honey.', heardFirst: true, silent: true },
], async (k) => {
  await asked(k);
  await wait(300);
  drop(k);
  await back(k);
  await wait(800);
  assert.deepEqual([textsIn(k), await words(k)], [[], []]);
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

test('a line unanswered, the link drops, and they type another while annai connects again, which she passes on to Kokoro: the first goes in again after it', () => live([
  NEVER,
  { tool: { name: 'tell_kokoro', args: { text: 'And the cafe?' } } },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 1, 5000);
  await wait(50);
  drop(k);
  await gone(k);
  await k.agent.send('And the cafe?');
  await soon(async () => (await words(k)).includes(ANSWER), 15_000);
  assert.deepEqual(perConnection(k)[1], ['[typed] And the cafe?', `[typed] ${ASK}`]);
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

test('a question asked aloud waits to go in again behind an urgent note, and they type another over the note: only the new one goes in', () => live([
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
  await k.agent.send('And the bay?');
  await soon(async () => (await words(k)).includes('Ten minutes on.'), 10_000);
  await idleAtOnce(k);
  await wait(300);
  assert.deepEqual(perConnection(k)[1].map((t) => (/from_kokoro/.test(String(t)) ? 'note' : t)), ['note', '[typed] And the bay?']);
}));

test('a line unanswered, the link drops, and they speak while annai connects again: what they said is answered, then the line goes in again', () => live([
  { said: 'Hello.', audio: tone(0.2) },
  NEVER,
  { heard: 'And the bay?', said: 'Ten minutes on.', audio: tone(0.3) },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Hi.');
  await soon(async () => (await words(k)).length === 1, 10_000);
  await idleAtOnce(k);
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 2, 5000);
  await wait(50);
  drop(k);
  await gone(k);
  await say(k, 'where-eat');
  await soon(async () => (await words(k)).includes(ANSWER), 15_000);
  assert.deepEqual(perConnection(k)[1].filter((x) => typeof x === 'string'), ['start', 'end', `[typed] ${ASK}`]);
}));

test('her answer cut by the drop, and they tap while annai connects again: they have the floor, what they say goes in, and the old question does not', () => live([
  { said: ANSWER, audio: tone(5), ...ARRIVING },
  { heard: 'And the bay?', said: 'Ten minutes on.', audio: tone(0.3) },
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
  await soon(async () => (await words(k)).includes('Ten minutes on.'), 10_000);
  await idleAtOnce(k);
  assert.deepEqual(perConnection(k)[1].filter((x) => typeof x === 'string'), ['start', 'end']);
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

test('OpenAI Realtime: a question asked aloud, and the link drops before her answer: its sound goes in again', () => live([
  { ...NEVER, heard: ASK },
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

// The page's own corrections on the rule (lm-owed-build, 2026-12-22): what waits to go in again waits as anything does (live.js #notes), what a call did is let go with what it was for, and their turn's sound follows them into any next connection.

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
  NEVER,
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  const calls = heldCalls(k);
  await k.agent.send('Note that we want to see the lighthouse.');
  await until(() => calls.came() === 1, 5000);
  await k.agent.send(ASK);
  await soon(async () => textsIn(k).length === 2, 5000);
  calls.release();
  await soon(async () => got(k, 'toolResponse').length === 1, 5000);
  await wait(50);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  assert.deepEqual(perConnection(k)[1], [`[typed] ${ASK}`]);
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
  { said: ANSWER, audio: tone(5) },
  { said: 'Recap: the museum.', audio: tone(0.3) },
], async (k) => {
  await recapWaits(k);
  k.agent.tap();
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
  const at = 16 * 1300;
  k.platform.mic.feed(all.subarray(0, at), 16_000);
  await soon(async () => got(k, 'realtimeInput').filter((/** @type {any} */ m) => m.realtimeInput.audio).length >= 3, 10_000);
  await k.agent.send(ASK);
  await back(k);
  k.platform.mic.feed(all.subarray(at), 16_000);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  const [first, second] = perConnection(k);
  assert.deepEqual(second.map((x) => (typeof x === 'number' ? 'sound' : x)), ['start', 'sound', 'end', `[typed] ${ASK}`]);
  assert.ok(Number(second[1]) >= 1900, `all of it: ${second[1]} ms after ${first}`);
}, { agent: { secondMs: 125 } }));

for (const [when, finish] of /** @type {[string, boolean][]} */ ([['they are still speaking', false], ['they have finished', true]])) {
  test(`the link drops while they are still asking, and it does not come back, ${when} by then: the words heard so far are written once, cut (✂)`, () => live([
    { heard: 'Where should we', heardFirst: true },
  ], async (k) => {
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
    const at = 16 * 1300;
    k.platform.mic.feed(all.subarray(0, at), 16_000);
    await soon(async () => got(k, 'realtimeInput').filter((/** @type {any} */ m) => m.realtimeInput.audio).length >= 3, 10_000);
    await wait(50); // the words heard so far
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

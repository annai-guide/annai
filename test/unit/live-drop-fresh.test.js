// Koe live: a session is resumed only where it was left at rest. After a drop, and after a close with something of hers still owed, the next session starts fresh (a resumed Gemini is deaf then: real Gemini 3.8 Live,
// 2026-12-22), and after a drop what she hasn't answered whole goes in again (live.js #goAgain, #closed, close; as it went in: live-goes-again.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone, say, got, ARRIVING } from './koe-live-kit.js';
import { wait, textsIn, words, silences } from './live-flight-kit.js';

const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const KOE = { type: [asleep, asleep, asleep] };
const ANSWER = 'The museum is open until five today.';
const ASKED = /answer them aloud/;
/** Each connection's setup, fresh or resumed. @param {any} k */
const setups = (k) => got(k, 'setup').map((/** @type {any} */ m) => (m.setup.sessionResumption?.handle ? 'resume' : 'fresh'));
/** @param {any} k */
const drop = (k) => k.server.close(1001, 'Connection lost.');
/** @param {any} k */
const back = (k) => soon(async () => k.server.connections().length === 2 && k.server.openCount() === 1 && k.agent.live.state === 'open', 10_000);
/** @param {any} k */
const askedAloud = (k) => textsIn(k).filter((/** @type {string} */ t) => ASKED.test(t)).length;

/** @param {any[]} turns @param {(k: any) => Promise<void>} fn @param {any} [agent] secondMs: 1000: the wait before it connects again is a real quarter of a second */
async function live(turns, fn, agent = {}) {
  const k = await liveKit(turns, { pace: 1, koe: KOE, agent });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await fn(k);
  } finally {
    await k.done();
  }
}

test('a line typed, and the link drops before her first word: the fresh session gets the line again at once, once, and she answers it', () => live([
  { said: 'Never sent.', audio: tone(0.3), delayMs: 3000 },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Is the museum open?');
  await soon(async () => textsIn(k).length === 1, 5000);
  await wait(50);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  assert.deepEqual(setups(k), ['fresh', 'fresh'], 'one new session, never resumed');
  assert.equal(textsIn(k).filter((/** @type {string} */ t) => t.includes('Is the museum open?')).length, 2);
  assert.deepEqual([askedAloud(k), await silences(k)], [0, []], 'not after the 8 seconds of silence, as before');
}));

test('her answer still arriving as the link drops: cut, and their line goes in again: she says it whole', () => live([
  { said: ANSWER, audio: tone(5), ...ARRIVING },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Is the museum open?');
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  const all = await words(k);
  assert.equal(all.length, 2);
  assert.ok(all[0].endsWith('✂'));
  assert.deepEqual([askedAloud(k), textsIn(k)], [0, ['[typed] Is the museum open?', '[typed] Is the museum open?']]);
}));

test('"Let me check.", a lookup answered, and the link drops before what she says after it: their line goes in again, and she answers', () => live([
  { said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400, andThen: true },
  { said: 'Never sent.', audio: tone(0.3), delayMs: 3000 },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Is the museum open?');
  await soon(async () => got(k, 'toolResponse').length === 1 && (await words(k)).length === 1, 10_000);
  drop(k);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  assert.deepEqual([setups(k), askedAloud(k), textsIn(k).length, got(k, 'toolResponse').length], [['fresh', 'fresh'], 0, 2, 1]);
}));

test('nothing owed as the link drops: the fresh session is asked nothing', () => live([{ said: ANSWER, audio: tone(0.3) }], async (k) => {
  await k.agent.send('Is the museum open?');
  await soon(async () => (await words(k)).length === 1, 10_000);
  await idleAtOnce(k);
  drop(k);
  await back(k);
  await wait(400);
  assert.deepEqual([setups(k), textsIn(k).length], [['fresh', 'fresh'], 1]);
}));

test('the link drops with a question unanswered, and they type another while annai connects again: only the new one goes in', () => live([
  { heard: 'Is the museum open?', heardFirst: true, said: 'Never sent.', audio: tone(0.3), delayMs: 3000 },
  { said: 'The bay is ten minutes further on.', audio: tone(0.3) },
], async (k) => {
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await say(k, 'where-eat');
  await soon(async () => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityEnd), 10_000);
  await wait(50);
  drop(k);
  await until(() => k.agent.live.busy, 5000); // in the gap: sent before the page notices the drop, the line goes in once more, as any typed line lost on its way
  assert.equal(k.server.connections().length, 1);
  await k.agent.send('And the bay?');
  await back(k);
  await soon(async () => (await words(k)).length === 1, 10_000);
  await wait(300);
  assert.deepEqual([askedAloud(k), textsIn(k).filter((/** @type {string} */ t) => t.includes('And the bay?')).length], [0, 1]);
}, { secondMs: 1000 }));

for (const [name, turns, second] of /** @type {[string, any[], string][]} */ ([
  ['in the wait for what she says after a lookup', [{ said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400, andThen: true }, { said: 'Never sent.', audio: tone(0.3), delayMs: 5000 }], 'fresh'],
  ['at rest', [{ said: 'Let me check.', audio: tone(0.3) }], 'resume'],
])) {
  test(`the page goes out of view ${name}: the next session is ${second === 'fresh' ? 'fresh' : 'resumed with its handle'}`, () => live([...turns, { said: ANSWER, audio: tone(0.3) }], async (k) => {
    await k.agent.send('Is the museum open?');
    await soon(async () => (await words(k)).length === 1 && (second === 'resume' || got(k, 'toolResponse').length === 1), 10_000);
    if (second === 'resume') await idleAtOnce(k);
    k.agent.hush('away');
    assert.equal(k.agent.live.state, 'closed');
    await k.agent.send('And now?');
    await soon(async () => got(k, 'setup').length === 2, 10_000);
    assert.deepEqual(setups(k), ['fresh', second]);
  }));
}

test('a tap in the gap, in the wait for what she says after a lookup: they have the floor, and the question she has not answered goes in again once it is over', () => live([
  { said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400, andThen: true },
  { said: 'Never sent.', audio: tone(0.3), delayMs: 3000 },
  { said: ANSWER, audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Is the museum open?');
  await soon(async () => got(k, 'toolResponse').length === 1 && (await words(k)).length === 1, 10_000);
  drop(k);
  await until(() => k.agent.live.busy && k.server.openCount() === 0, 5000); // the page has noticed: the tap finds no connection
  assert.equal(k.agent.tap(), 'listening');
  const at = Date.now();
  await back(k);
  await soon(async () => textsIn(k).length === 2, 10_000);
  assert.ok(Date.now() - at >= 1900, `the floor the tap gives first: ${Date.now() - at} ms`);
  assert.deepEqual([setups(k), textsIn(k)], [['fresh', 'fresh'], ['[typed] Is the museum open?', '[typed] Is the museum open?']]);
}, { secondMs: 1000 }));

test("annai's own words told her (fyi), and the link drops before anything came back: the fresh session is asked nothing, as silence answers them", () => live([
  { said: ANSWER, audio: tone(0.3) },
  { said: 'Never sent.', audio: tone(0.3), delayMs: 5000 },
], async (k) => {
  await k.agent.send('Is the museum open?');
  await soon(async () => (await words(k)).length === 1, 10_000);
  await idleAtOnce(k);
  assert.equal(k.agent.live.told(['The ferry leaves at four.']), true);
  await soon(async () => textsIn(k).length === 2, 5000);
  drop(k);
  await back(k);
  await wait(400);
  assert.deepEqual([setups(k), textsIn(k).length, askedAloud(k)], [['fresh', 'fresh'], 2, 0]);
}));

test('her answer cut by a tap, and the link drops after: nothing asks for it again', () => live([
  { said: ANSWER, audio: tone(5), ...ARRIVING },
  { said: 'Never asked.', audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Is the museum open?');
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  assert.equal(k.agent.tap(), 'cut');
  await wait(50);
  drop(k);
  await back(k);
  await wait(400);
  assert.deepEqual([setups(k), askedAloud(k), textsIn(k).length], [['fresh', 'fresh'], 0, 1]);
}));

test("her answer cut by a piece annai says itself (it gives way), and the link drops after: nothing asks for it again, as with the link up", () => live([
  { said: ANSWER, audio: tone(5), ...ARRIVING },
  { said: 'Never asked.', audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Is the museum open?');
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  assert.equal(k.agent.live.giveWay(), true);
  await wait(50);
  drop(k);
  await back(k);
  await wait(400);
  assert.deepEqual([setups(k), askedAloud(k), textsIn(k).length], [['fresh', 'fresh'], 0, 1]);
}));

test('voice goes off in the middle of her turn: the next session is fresh', () => live([
  { said: ANSWER, audio: tone(5), ...ARRIVING },
  { said: 'The bay is ten minutes further on.', audio: tone(0.3) },
], async (k) => {
  await k.agent.send('Is the museum open?');
  await until(() => k.agent.live.view.name === 'speaking', 10_000);
  await wait(300);
  k.agent.live.close('voice off');
  assert.equal(k.agent.live.state, 'closed');
  await k.agent.send('And the bay?');
  await soon(async () => got(k, 'setup').length === 2, 10_000);
  assert.deepEqual(setups(k), ['fresh', 'fresh']);
}));

// OpenAI Realtime has no handle: its session after a drop was fresh already, and now gets what was owed too, by the same path.
for (const [what, turns] of /** @type {[string, any[]][]} */ ([
  ['a line typed, and her answer to it still being made', [{ said: 'Never said whole.', audio: tone(12) }]],
  ['a lookup answered, and her words after it still being made', [{ said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400, andThen: true }, { said: 'Never said whole.', audio: tone(12) }]],
])) {
  test(`OpenAI Realtime, ${what}, and the link drops: the next session gets their line again at once, once, and she answers`, async () => {
    const k = await liveKit([...turns, { said: ANSWER, audio: tone(0.3) }], { pace: 1, koe: KOE, live: { type: 'openai-realtime' } });
    try {
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      await k.agent.send('Is the museum open?');
      const answered = () => k.server.received().some((/** @type {any} */ m) => m.item?.type === 'function_call_output');
      await soon(async () => textsIn(k).length === 1 && (turns.length === 1 || (answered() && (await words(k)).length === 1)), 10_000);
      await wait(50);
      drop(k);
      await soon(async () => (await words(k)).includes(ANSWER), 10_000);
      await idleAtOnce(k);
      assert.equal(k.server.connections().length, 2);
      assert.deepEqual([textsIn(k).length, textsIn(k)[1] === textsIn(k)[0], await silences(k)], [2, true, []]);
    } finally {
      await k.done();
    }
  });
}

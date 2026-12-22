// idle-close-next: Gemini Live closes a session 120 s after her last turn ended, with nothing from annai since, with 1008 "Session closed due to client inactivity." (real
// Gemini 3.8 Live, 2026-12-06: 9 of 9 idle connections; a resume with the handle after it taken 9 of 9). annai reads 1008 as not-found, which rested the
// live model 3 minutes for a session opened without a handle: the toast "Live is resting; Koe · Chat is answering", and Koe · Chat answered. A model gone or
// a handle expired closes before the session is ready, so once ready that close rests nothing (U161, the user's pick of 2026-11-30: only a provider's
// refusals rest it): Koe stays live, and what comes next resumes the session, where it was left at rest (live.js #rest). The guard, a 1008 before ready still resting, is realtime-open.test.js's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, got, texts, soon, tone, say, sleep, blocks, ARRIVING } from './koe-live-kit.js';

const IDLE = 'Session closed due to client inactivity.';
const RESTING = 'Live is resting; Koe · Chat is answering';
/** Koe · Chat, there to answer if the live model rests. */
const CHAT = { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Koe · Chat here.' } }, { name: 'sleep', input: {} }] } }] };
/** @param {any} k */
const setups = (k) => got(k, 'setup').map((/** @type {any} */ m) => (m.setup.sessionResumption?.handle ? 'resume' : 'fresh'));
/** What Koe said, and whether live. @param {any} k */
const said = async (k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.text, Boolean(e.data.live)]);
/** Nothing rests, no toast, Koe live, and Koe · Chat never asked. @param {any} k */
function stillLive(k) {
  assert.equal(k.llm.bench.until('m-live'), 0, 'the live model rests nothing');
  assert.equal(k.agent.koeState, 'live');
  assert.ok(!k.notices.some((/** @type {any} */ n) => n.title === RESTING), 'no "Live is resting" toast');
  assert.equal(k.sent['model-koet'], undefined, 'Koe · Chat was never asked');
}

test("Gemini's inactivity close of a fresh session that was ready rests nothing: no toast, Koe stays live, and the next typed line resumes with the handle and is answered live", async () => {
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.1) }, { said: 'Still here.', audio: tone(0.1) }], { koe: { talk: CHAT } });
  try {
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    k.server.close(1008, IDLE);
    await soon(async () => (await blocks(k)).includes('live-dropped'), 5000);
    await idleAtOnce(k);
    assert.equal(k.agent.live.state, 'closed');
    stillLive(k);
    k.agent.send('Are you there?');
    await soon(async () => (await k.events(['out.speak'])).length === 2, 5000);
    await idleAtOnce(k);
    assert.deepEqual(await said(k), [['Sure.', true], ['Still here.', true]]);
    assert.deepEqual(setups(k), ['fresh', 'resume']);
    assert.equal(texts(k).at(-1), '[typed] Are you there?');
    stillLive(k);
  } finally {
    await k.done();
  }
});

test('the same close in the middle of her answer is no idle one: nothing goes in again, and the next session is fresh, as a session left not at rest is deaf when resumed', async () => {
  const k = await liveKit([{ said: 'Sure, it opens at nine every morning.', audio: tone(5), ...ARRIVING }, { said: 'Still here.', audio: tone(0.1) }], { pace: 1, koe: { talk: CHAT } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Hi');
    await until(() => k.agent.live.view.name === 'speaking', 10_000);
    k.server.close(1008, IDLE);
    await soon(async () => (await blocks(k)).includes('live-dropped'), 5000);
    stillLive(k);
    k.agent.send('Are you there?');
    await soon(async () => (await said(k)).some(([text]) => text === 'Still here.'), 5000);
    assert.deepEqual([setups(k), texts(k)], [['fresh', 'fresh'], ['[typed] Hi', '[typed] Are you there?']]);
  } finally {
    await k.done();
  }
});

test("Kokoro's note that comes after Gemini's inactivity close (Kokoro worked on Koe's question that long) opens a session and is said live", async () => {
  /** @type {() => void} */
  let release = () => {};
  const go = new Promise((r) => { release = () => r(undefined); });
  const note = { toolCalls: [{ name: 'tell_koe', input: { text: 'Bixby Bridge is about twenty minutes ahead.', for_user: 'About twenty minutes ahead.' } }, { name: 'sleep', input: {} }] };
  const k = await liveKit([{ heard: 'How far is Bixby Bridge?', tool: { name: 'tell_kokoro', args: { text: 'How far is Bixby Bridge?' } } }, { said: 'About twenty minutes ahead.', audio: tone(0.2) }], {
    kokoro: [{ rules: [{ match: 'Bixby', reply: note }, { match: '.', reply: sleep }] }],
    koe: { talk: CHAT },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await go; },
  });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.log.includes('mic open'), 5000);
    await say(k, 'gas-station');
    const asked = () => got(k, 'toolResponse').some((/** @type {any} */ m) => m.toolResponse.functionResponses.some((/** @type {any} */ r) => r.name === 'tell_kokoro'));
    await soon(async () => asked(), 10_000); // her call answered: Kokoro is at work, held
    await until(() => k.agent.kokoroWorking, 10_000);
    k.server.close(1008, IDLE);
    await soon(async () => (await blocks(k)).includes('live-dropped'), 5000);
    assert.equal(k.agent.live.state, 'closed');
    release();
    await soon(async () => (await k.events(['out.speak'])).length === 1, 10_000);
    await idleAtOnce(k);
    assert.deepEqual(await said(k), [['About twenty minutes ahead.', true]]);
    assert.deepEqual(setups(k), ['fresh', 'fresh'], 'an answer to them is due as it closes: not at rest');
    stillLive(k);
  } finally {
    release();
    await k.done();
  }
});

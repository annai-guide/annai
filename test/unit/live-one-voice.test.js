// Never two voices at once: annai's own card question and the voice's Test have a live Koe who is talking give way first, and her goodbye, which ends the session,
// waits until annai is done (Halves.makeWay, LiveKoe.closeSoon). The pieces and Say it are in halves-pieces.test.js. On the stand-in realtime servers; made-up places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standInPage } from './page-kit.js';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone, say, lives } from './koe-live-kit.js';
import { textsIn, wait } from './live-flight-kit.js';
import { spokenNo } from '../../src/core/agent/spoken-yes.js';

standInPage('#/voice');
const { renderVoice } = await import('../../src/ui/screens/voice.js');

const LIGHTHOUSE = 'The lighthouse on the point was built in eighteen seventy, and its keeper lived there with his family for forty years.';
const FOR_USER = 'The diner closes at three today.';
const QUESTION = 'Carry on in Otterburn?';
const ALREADY = { tool: { name: 'already_told', args: {} } };
const TYPES = /** @type {const} */ (['gemini-live', 'openai-realtime']);

/** Each clip of annai's own voice, and whether hers was sounding as it began. @param {any} k @returns {[string, boolean][]} */
const overHers = (k) => {
  /** @type {[string, boolean][]} */
  const clips = [];
  const { play } = k.platform.player;
  k.platform.player.play = (/** @type {any} */ clip, /** @type {any} */ o) => {
    clips.push([new TextDecoder().decode(clip.data), k.platform.streams.some((/** @type {any} */ s) => s.playedMs === null)]);
    return play(clip, o);
  };
  return clips;
};
/** annai's card, its question said aloud; what came of it. @param {any} k @returns {Promise<any>} */
const asks = (k) => k.agent.confirm({ id: 'c-1', wake: 'w-1' }, { question: QUESTION, options: ['Open', 'Not now'], no: (/** @type {string} */ heard) => (spokenNo(heard) ? 'Not now' : null) });
/** Kokoro has read their line and has nothing to do: a line still waiting for him would answer the card (Agent.confirm). A little of her sound has played by then. @param {any} k */
const kokoroDone = async (k) => {
  await soon(async () => (await k.events(['turn.end'])).length > 0, 5000);
  await wait(200);
};
/** A tap on Settings → Voice's "Test the voice", the screen drawn. @param {any} k */
const tests = async (k) => {
  const screen = /** @type {any} */ (await renderVoice({ ws: k.ws, store: k.store, llm: k.llm, voice: k.voice, agent: k.agent }));
  const button = screen.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Test the voice');
  return button.tap();
};
/** What annai says over her: what it is called, how it comes, its clip, and what the session is told. @type {[string, (k: any) => unknown, string, RegExp][]} */
const LINES = [
  ["annai's card question", asks, `m-say:${QUESTION}`, /annai is asking the user this itself, on its own card with buttons: \\?"Carry on in Otterburn\?/],
  ["the voice's Test", tests, 'm-say:Hello!', /The user is trying out annai's own voice in Settings/],
];
const TOLD = /annai is asking the user|trying out annai's own voice/;

for (const [what, comes, clip, told] of LINES) {
  for (const type of TYPES) {
    test(`${what} while she talks (${type}): her voice stops before annai's begins, the session is told once, and a note of Kokoro's that waited is said after it`, async () => {
      const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(6) }, ...(type === 'openai-realtime' ? [ALREADY] : []), { said: FOR_USER, audio: tone(0.3) }],
        { pace: 1, server: { onText: { match: TOLD, turn: ALREADY } }, live: { type }, voice: { playMs: 200 } });
      try {
        k.platform.streamSpeed = 1;
        await k.voice.unlock();
        k.agent.send('Tell me about the lighthouse');
        await until(() => k.agent.live.view.name === 'speaking');
        await k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'append', 'tool', undefined, undefined, FOR_USER);
        await kokoroDone(k);
        const clips = overHers(k);
        const at = Date.now();
        void comes(k);
        await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === FOR_USER), 10_000);
        assert.ok(Date.now() - at < 3000, `the note was said ${Date.now() - at} ms after, her cut reply having had 5.6 s to go`);
        await k.voice.speaker.quiet();
        assert.equal(clips[0][0], clip);
        assert.ok(clips.every(([, hers]) => !hers), 'annai speaks with her voice silent');
        assert.equal(textsIn(k).filter((x) => told.test(x)).length, 1, 'told once');
        const said = (await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.text.endsWith('✂'), Boolean(e.data.voice)]);
        assert.deepEqual(said, [[true, true], [false, true]], 'her line up to where it was cut, and the note, aloud');
        assert.equal(k.sessions.length, 1);
      } finally {
        await k.done();
      }
    });
  }

  test(`${what} with a live session open and she silent: it is said, and the session is told nothing for it`, async () => {
    const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }]);
    try {
      await k.voice.unlock();
      k.agent.send('Hi');
      await soon(async () => (await k.events(['out.speak'])).length === 1);
      await idleAtOnce(k);
      const clips = overHers(k);
      void comes(k);
      await until(() => clips.length > 0);
      await k.voice.speaker.quiet();
      await wait(100);
      assert.equal(clips[0][0], clip);
      assert.deepEqual(textsIn(k).filter((x) => TOLD.test(x)), []);
      assert.equal(k.agent.live.state, 'open');
    } finally {
      await k.done();
    }
  });
}

test("annai's card question cuts her, and their spoken no after it is heard and declines the card", async () => {
  const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(6) }, { heard: 'No thanks.', said: 'All right.', audio: tone(0.1) }], { pace: 1, server: { onText: { match: TOLD, turn: ALREADY } }, voice: { playMs: 200 } });
  try {
    k.platform.streamSpeed = 1;
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking', 5000);
    await kokoroDone(k);
    const clips = overHers(k);
    const answer = asks(k);
    await until(() => clips.length === 1);
    await k.voice.speaker.quiet();
    await until(() => k.agent.live.view.name === 'listening', 5000);
    await say(k, 'where-eat'); // any speech: the stand-in hears its next turn's words
    assert.deepEqual(await answer, { chosen: 'Not now', how: 'voice' });
    assert.deepEqual(clips, [[`m-say:${QUESTION}`, false]]);
  } finally {
    await k.done();
  }
});


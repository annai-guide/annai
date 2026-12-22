// Koe live: the session comes back from a drop, she tells the recap whole, and Gemini sends no turnComplete for it (14 of 20 resumed turns, real Gemini 3.8 Live, 2026-11-30). Her turn is all made, so the quiet
// spell ends it (live.js #quietEnd) and the recap counts as told: the close hands nothing on. The "control" tests have the turnComplete. The stand-in's goOn begins a turn by itself, as a resumed Gemini does where a call was waiting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone } from './koe-live-kit.js';
import { wait, textsIn } from './live-flight-kit.js';

const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const RECAP = { kind: 'recap', aloud: true, text: 'Tell the recap of this trip, aloud.' };
const SAID = 'Recap: the museum, the bridge, the bay, and the long drive home along the coast.';
const AGAIN = 'Recap: the museum, the bridge and the bay.';
/** @param {any} k */
const drop = (k) => k.server.close(1001, 'Connection lost.');
/** @param {any} k */
const back = (k) => soon(async () => k.server.connections().length === 2 && k.server.openCount() === 1 && k.agent.live.state === 'open', 10_000);
/** @param {any} k */
const hers = async (k) => (await k.events(['out.speak'])).filter((/** @type {any} */ e) => e.data.live).map((/** @type {any} */ e) => ({ text: e.data.text, cut: Boolean(e.data.cut) }));
/** @param {any} k */
function handedOn(k) {
  const seen = /** @type {any[]} */ ([]);
  const owed = k.agent.live.c.owed;
  k.agent.live.c.owed = (/** @type {any[]} */ notes) => { seen.push(...notes.map((n) => n.kind)); return owed(notes); };
  return seen;
}
/** The session closes by itself (the quiet spell of a session a wake opened: 8 s of the page's, 80 ms here), then all settles. @param {any} k */
const closedByItself = async (k) => {
  await soon(async () => k.agent.live.state === 'closed', 15_000);
  await idleAtOnce(k);
};

/** The lookup shape, the one real Gemini was measured in (2026-11-30: she goes on by herself in 35 of 36; no turnComplete in 14 of 20). */
for (const [name, end] of /** @type {[string, any][]} */ ([['no turnComplete', { noEnd: true }], ['control: turnComplete as usual', {}]])) {
  test(`Koe live, lookup shape, ${name}: a drop in the wait after her lookup, she goes on by herself and tells it whole: the recap is not handed on`, async () => {
    const LOOKUP = [
      { said: 'Let me pull up your recap.', audio: tone(0.4), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 500, andThen: true },
      { said: SAID, audio: tone(2), delayMs: 3000 },
    ];
    const k = await liveKit(LOOKUP, { pace: 1, koe: { type: [asleep, asleep, asleep] } });
    try {
      const seen = handedOn(k);
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.wake(RECAP);
      await soon(async () => (await hers(k)).length === 1, 10_000); // her lookup line, its call answered: the wait for what she says after it
      drop(k);
      await back(k);
      await wait(200); // the resumed connection is set up (annai takes events from it only then); her wait for what follows her call runs 1 s here
      k.server.goOn({ said: SAID, audio: tone(0.6), ...end });
      await closedByItself(k);
      assert.deepEqual((await hers(k)).map((l) => l.cut), [false, false], 'the traveller heard the lookup line and then the recap, whole');
      assert.deepEqual(seen, [], 'and nothing told it again');
    } finally {
      await k.done();
    }
  });
}

/** The put-back shape: a drop while she tells it, annai asks again (the merged recap-drop rule). Real Gemini's turnComplete for this turn was not counted. */
for (const [name, end] of /** @type {[string, any][]} */ ([['no turnComplete', { noEnd: true }], ['control: turnComplete as usual', {}]])) {
  test(`Koe live, asked-again shape, ${name}: a drop while she tells it, she tells it again whole: the recap is not handed on`, async () => {
    // gap: the drop comes while her first telling is still being made (the rest of its sound 4 s later), so it is cut and asked again.
    const k = await liveKit([{ said: SAID, audio: tone(5), gap: { at: 48_000, ms: 4000 } }, { said: AGAIN, audio: tone(0.6), ...end }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
    try {
      const seen = handedOn(k);
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.wake(RECAP);
      await until(() => k.platform.streams.length === 1, 30_000);
      await wait(600);
      drop(k);
      await back(k);
      await soon(async () => textsIn(k).filter((x) => x.includes('Tell the recap')).length === 2, 10_000);
      await closedByItself(k);
      assert.deepEqual((await hers(k)).map((l) => l.cut), [true, false], 'her first telling cut by the drop, the second whole');
      assert.deepEqual(seen, [], 'and nothing told it a third time');
    } finally {
      await k.done();
    }
  });
}

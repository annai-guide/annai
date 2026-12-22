// Koe live: her whole answer is on the phone and waits for annai's own voice (a reminder, a piece), or for the 1.2 s after the traveller's spoken turn, when the link drops: nothing of it needs the link, so she says it
// when its turn comes (live.js #closed). The "control" tests have no drop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone, say, got } from './koe-live-kit.js';
import { wait, textsIn } from './live-flight-kit.js';

const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const ANSWER = 'The museum opens at ten tomorrow.';
/** @param {any} k */
const drop = (k) => k.server.close(1001, 'Connection lost.');
/** @param {any} k */
const back = (k) => soon(async () => k.server.connections().length === 2 && k.server.openCount() === 1 && k.agent.live.state === 'open', 10_000);
/** Her lines: the words, and whether they were spoken. @param {any} k */
const hers = async (k) => (await k.events(['out.speak'])).filter((/** @type {any} */ e) => e.data.live).map((/** @type {any} */ e) => ({ text: e.data.text, voice: Boolean(e.data.voice), cut: Boolean(e.data.cut) }));
const HEARD = [{ text: ANSWER, voice: true, cut: false }];

for (const [name, drops] of /** @type {[string, boolean][]} */ ([['the link drops and comes back', true], ['control: no drop', false]])) {
  test(`Koe live, behind annai's own voice, ${name}: her answer is said once annai is done`, async () => {
    const k = await liveKit([{ said: ANSWER, audio: tone(0.6), delayMs: 300 }], { pace: 0, voice: { playMs: 1500 }, koe: { type: [asleep, asleep, asleep] } });
    try {
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      await k.agent.send('When does the museum open?');
      await soon(async () => got(k, 'clientContent').length === 1, 5000);
      const reminder = k.voice.say('Your reminder, whole.'); // annai speaks as her answer comes
      await soon(async () => k.server.ended() === 1, 5000); // all of her answer is sent, its turn ended
      await wait(150);
      assert.equal(k.voice.speaker.speaking, true, 'annai still speaks');
      assert.deepEqual([k.platform.streams.length, await hers(k)], [0, []], 'her answer waits behind it, whole, on the phone');
      if (drops) {
        drop(k);
        await back(k);
      }
      await reminder;
      await wait(1500);
      await idleAtOnce(k);
      assert.deepEqual(await hers(k), HEARD, 'the traveller heard her answer');
      assert.deepEqual(k.platform.streams.map((/** @type {any} */ x) => [x.stopped, (x.playedMs ?? 0) >= x.ms]), [[false, true]], 'her sound played to its end');
    } finally {
      await k.done();
    }
  });
}

for (const [name, drops] of /** @type {[string, boolean][]} */ ([['the link drops and comes back', true], ['control: no drop', false]])) {
  test(`Koe live, in the 1.2 s after a spoken question, ${name}: her answer is said`, async () => {
    const k = await liveKit([{ heard: 'When does the museum open?', said: ANSWER, audio: tone(0.6) }], { pace: 0, koe: { type: [asleep, asleep, asleep] } });
    try {
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.tap();
      await until(() => k.agent.live.listening, 3000);
      await say(k, 'where-eat');
      await soon(async () => k.server.ended() === 1, 5000);
      await wait(100);
      assert.deepEqual([k.platform.streams.length, await hers(k)], [0, []], 'her answer waits out the pause, whole, on the phone');
      if (drops) {
        drop(k);
        await back(k);
      }
      await wait(2500);
      await idleAtOnce(k);
      assert.deepEqual(await hers(k), HEARD, 'the traveller heard her answer');
      assert.deepEqual(k.platform.streams.map((/** @type {any} */ x) => [x.stopped, (x.playedMs ?? 0) >= x.ms]), [[false, true]], 'her sound played to its end');
    } finally {
      await k.done();
    }
  });
}

// The same moment with the recap asked aloud: the drop's cut writes it and finds the session "at rest" (the dead connection is still in place as it is written), so what she was given is
// let go as told. She never says it, and the resume does not ask it again.
test('Koe live, the recap waiting behind annai\'s voice at a drop: she says it, or is asked it again', async () => {
  const k = await liveKit([{ said: 'Hello.', audio: tone(0.1) }, { said: ANSWER, audio: tone(0.6), delayMs: 300 }, { said: ANSWER, audio: tone(0.3) }], { pace: 0, voice: { playMs: 1500 }, koe: { type: [asleep, asleep, asleep] } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await k.agent.send('Hi');
    await soon(async () => (await hers(k)).length === 1, 5000);
    await idleAtOnce(k);
    k.agent.wake({ kind: 'recap', aloud: true, text: 'Tell the recap of this trip, aloud.' });
    await soon(async () => textsIn(k).some((t) => t.includes('Tell the recap')), 5000);
    const reminder = k.voice.say('Your reminder, whole.');
    await soon(async () => k.server.ended() === 2, 5000);
    await wait(150);
    assert.equal((await hers(k)).length, 1, 'the recap waits behind annai, whole');
    drop(k);
    await back(k);
    await reminder;
    await wait(1500);
    await idleAtOnce(k);
    const told = (await hers(k)).slice(1);
    assert.ok(told.some((l) => l.voice), `the traveller heard the recap (written but not said: ${told.filter((l) => !l.voice).length}, asked: ${textsIn(k).filter((t) => t.includes('Tell the recap')).length})`);
  } finally {
    await k.done();
  }
});

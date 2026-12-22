// Koe live: a short drop while she says an answer that had all arrived (real Gemini 3.8 Live, 2026-12-20: about 84% of her speaking time) cuts nothing: she says it to its end, and only then does annai connect again (live.js
// #closed). One still arriving stays cut, and a question whose answer had not begun gets none (docs/limitations.md, the Deferred entry on both).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone } from './koe-live-kit.js';
import { wait } from './live-flight-kit.js';

const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const ANSWER = 'The museum opens at ten tomorrow, the line is short before noon, and the garden behind it is free to walk through all day.';
/** @param {any} k */
const drop = (k) => k.server.close(1001, 'Connection lost.');
/** @param {any} k */
const back = (k) => soon(async () => k.server.connections().length === 2 && k.server.openCount() === 1 && k.agent.live.state === 'open', 10_000);
/** @param {any} k */
const hers = async (k) => (await k.events(['out.speak'])).filter((/** @type {any} */ e) => e.data.live).map((/** @type {any} */ e) => ({ text: e.data.text, cut: Boolean(e.data.cut) }));

for (const [name, drops] of /** @type {[string, boolean][]} */ ([['the link drops and comes back', true], ['control: no drop', false]])) {
  test(`Koe live, all of it made, ${name}: the traveller hears the whole answer`, async () => {
    const k = await liveKit([{ said: ANSWER, audio: tone(3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
    try {
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      await k.agent.send('When does the museum open?');
      await until(() => k.platform.streams.length === 1, 30_000);
      await wait(600);
      assert.equal(k.agent.live.view.name, 'speaking', 'she is saying it');
      if (drops) {
        drop(k);
        await back(k);
      }
      await wait(3500);
      await idleAtOnce(k);
      const [stream] = k.platform.streams; // her voice: 3 s of sound, "played" by the kit's stream in real time
      assert.deepEqual({ lines: await hers(k), stopped: stream.stopped, allPlayed: (stream.playedMs ?? 0) >= stream.ms },
        { lines: [{ text: ANSWER, cut: false }], stopped: false, allPlayed: true }, 'heard whole');
    } finally {
      await k.done();
    }
  });
}

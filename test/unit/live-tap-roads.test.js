// A tap that stops Koe's answer, with Koe · Live, by every road to it: when Kokoro's own first request goes out after it, and what it holds. What they say after the tap is in it. Where they say
// nothing, an answer to something said is over: nobody goes on with it; one to something typed is told once, 8 s after the tap (their first word has that long). At the stand-in servers' real pace, the
// roads side by side, as each waits most of its time. The user, 2026-11-29: "maybe touching her always wake she up?"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './agent-kit.js';
import { liveKit, soon, tone } from './koe-live-kit.js';
import { wait, tell2 } from './live-flight-kit.js';
import { clip, hum, quiet, cat } from './voice-kit.js';

const LONG = 'Breakfast is at seven thirty, then the falls at nine forty five, coffee at ten forty five, lunch at noon, the beach at two.';
const ENOUGH = "That's enough, thanks.";
const OPENAI = { live: { type: 'openai-realtime' }, pace: 0.05 };
/**
 * long: her answer's seconds; at: when they tap into it, ms; typed: their question was typed, else said; talks: when they talk after the tap, ms, 0 for never; look: a look-up first; note: a note of
 * Kokoro's for them waits. @type {[string, { live?: any, pace?: number, long: number, at: number, typed?: boolean, talks: number, look?: boolean, note?: boolean }][]}
 */
const ROADS = [
  ['in the middle of it', { long: 12, at: 3000, talks: 1000 }],
  ['in the middle of it, and they take their time', { long: 12, at: 3000, talks: 2600 }],
  ['in its last 0.6 s', { long: 5, at: 4400, talks: 1000 }],
  ['22 s into the answer to a typed line', { long: 34, at: 22_000, typed: true, talks: 1000 }],
  ['in what she found in a look-up', { long: 12, at: 3000, talks: 1000, look: true }],
  ['in the middle of it, a note of Kokoro\'s waiting', { long: 12, at: 3000, talks: 2600, note: true }],
  ['in the answer to a typed line, OpenAI Realtime', { ...OPENAI, long: 12, at: 3000, typed: true, talks: 2600 }],
  ['in the middle of it, OpenAI Realtime', { ...OPENAI, long: 12, at: 3000, talks: 1000 }],
  ['in the middle of it, and they say nothing', { long: 12, at: 3000, talks: 0 }],
  ['in the middle of it, a note of Kokoro\'s waiting, and they say nothing', { long: 12, at: 3000, talks: 0, note: true }],
  ['in the middle of it, OpenAI Realtime, and they say nothing', { ...OPENAI, long: 12, at: 3000, talks: 0 }],
  ['in what she found in a look-up, and they say nothing', { long: 12, at: 3000, talks: 0, look: true }], // her "Let me check." had woken him
  ['in the answer to a typed line, and they say nothing', { long: 12, at: 3000, typed: true, talks: 0 }],
];

test('a tap during "Let me check.", their question passed on to Kokoro already: it is kept, and his one turn on it comes 8 s later', async () => {
  /** @type {number[]} */
  const starts = [];
  const k = await liveKit([{ heard: 'Read me my plan.', said: 'Let me check.', audio: tone(3), tool: { name: 'tell_kokoro', args: { text: 'What is their plan today?' } } }],
    { pace: 1, agent: { secondMs: 1000 }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') starts.push(Date.now()); } });
  try {
    k.platform.streamSpeed = 1;
    k.voice.route = async () => 'car';
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    k.platform.mic.feed(cat(quiet(0.6), await clip('where-eat'), quiet(1)), 16_000);
    await soon(async () => (await k.events(['note'])).length === 1 && k.platform.streams.length === 1, 12_000);
    await wait(500);
    assert.equal(starts.length, 0, 'he waits while she says it');
    assert.equal(k.agent.tap(), 'cut');
    const tapped = Date.now();
    await until(() => starts.length > 0, 12_000);
    await soon(async () => (k.sent['model-0'] ?? []).length > 0, 2000);
    assert.ok(starts[0] - tapped >= 7900 && starts[0] - tapped < 8800, `he starts ${starts[0] - tapped} ms after the tap`);
    assert.ok(JSON.stringify(k.sent['model-0'][0].messages).includes('What is their plan today?'), 'and reads the question');
  } finally {
    await k.done();
  }
});

test('a tap that stops her answer, by every road', { concurrency: ROADS.length }, async (t) => {
  await Promise.all(ROADS.map(([name, o]) => t.test(name, async () => {
    /** @type {number[]} */
    const starts = [];
    const k = await liveKit([
      ...(o.look ? [{ heard: 'Read me my plan.', said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400, andThen: true }] : []),
      { ...(o.typed || o.look ? {} : { heard: 'Read me my plan.' }), said: LONG, audio: tone(o.long), ...(o.look ? { delayMs: 600 } : {}) },
      ...(o.note ? [{ said: 'The pass closes at nine.', audio: tone(0.6) }] : []),
      { heard: ENOUGH, said: "You're welcome.", audio: tone(0.5) },
    ], { pace: o.pace ?? 1, ...(o.live ? { live: o.live } : {}), agent: { secondMs: 1000 }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') starts.push(Date.now()); } });
    try {
      k.platform.streamSpeed = 1;
      k.voice.route = async () => 'car';
      await k.voice.unlock();
      k.agent.tap();
      await until(() => k.agent.live.listening, 3000);
      if (o.typed) {
        k.platform.mic.feed(quiet(0.6), 16_000);
        await k.agent.send('Read me my plan.');
      } else k.platform.mic.feed(cat(quiet(0.6), await clip('where-eat'), quiet(1)), 16_000);
      await soon(async () => k.platform.streams.length === (o.look ? 2 : 1), 12_000);
      await wait(o.at);
      assert.equal(starts.length, 0, 'he waits while she tells it');
      assert.equal(k.agent.tap(), 'cut');
      const tapped = Date.now();
      if (o.note) await tell2(k);
      if (o.talks) {
        await wait(o.talks);
        for (let i = 0; i < 26; i++) { // 1.4 s of speech, then quiet, as a microphone gives it
          k.platform.mic.feed(i < 14 ? hum(0.1) : quiet(0.1), 16_000);
          await wait(100);
        }
        await until(() => starts.length > 0, 12_000);
        await soon(async () => (k.sent['model-0'] ?? []).length > 0, 2000);
        assert.ok(JSON.stringify(k.sent['model-0'][0].messages).includes(ENOUGH), `his first request, ${starts[0] - tapped} ms after the tap, has their words`);
      } else {
        await until(() => starts.length > 0 || Date.now() - tapped > 11_000, 12_000);
        if (o.typed) assert.ok(starts[0] - tapped >= 7900 && starts[0] - tapped < 8800, `he starts ${starts[0] - tapped} ms after the tap`);
        else assert.deepEqual(starts, [], 'he never starts');
      }
    } finally {
      await k.done();
    }
  })));
});

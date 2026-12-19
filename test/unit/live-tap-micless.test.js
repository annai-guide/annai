// Live's tap in a session with no microphone (the design check of 2026-11-28, mictap-design-fable.md, the stop half of its option R; the Deferred entry
// "With Keep my music playing on, a tap in the second before Shiori answers a reminder under Live listens instead of stopping her"). A tap decides by
// what she is doing: what annai sent her and she hasn't begun is ended by the Stop, with no microphone opened and the card standing (the user's pick of 2026-11-30:
// the Stop "stops her without opening the microphone, so the card stands and your music plays on"; it replaced the tap's stop of 2026-11-12), microphone or none.
// Lines and places are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, micOpens, idleAtOnce, assertStopOpenedNoMic, assertDockNotListening } from './agent-kit.js';
import { liveKit, tone, texts, soon } from './koe-live-kit.js';
import { clip, quiet, cat } from './voice-kit.js';
import { updateAppSettings } from '../../src/core/settings.js';

const keep = async (/** @type {any} */ k, /** @type {boolean} */ on) => {
  await updateAppSettings(k.ws, { voice: { keepMusic: on } });
  await k.voice.refresh();
};
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const REMINDER = { kind: 'trigger', text: 'Sunset in 30 minutes', fallbacks: [{ watch: 'sun', text: 'Sunset at 18:40' }] };
const URGENT = { kind: 'trigger', text: 'Leave now', fallbacks: [{ watch: 'ferry', text: 'Leave now for the ferry.' }], urgent: true };
const FOR_USER = 'The fuel station ahead is open until ten tonight.';
const cards = async (/** @type {any} */ k) => (await k.events(['reminder'])).map((/** @type {any} */ e) => [e.data.text, Boolean(e.data.aloud)]);
const mics = (/** @type {any} */ k) => k.platform.log.filter((/** @type {string} */ l) => l.startsWith('mic '));
const spoken = async (/** @type {any} */ k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
const SLOW = [{ said: 'The sun sets soon.', audio: tone(0.3), delayMs: 3000 }, { said: 'Okay.', audio: tone(0.1) }];
function hidden(/** @type {boolean} */ on) {
  if (on) /** @type {any} */ (globalThis).document = { visibilityState: 'hidden' };
  else delete /** @type {any} */ (globalThis).document;
}
/** The stand-in's setupComplete held for the connections numbered in `ns` (from 0), each until its release. @param {number[]} ns */
function heldAt(...ns) {
  /** @type {Map<number, { p: Promise<unknown>, release: () => void }>} */
  const m = new Map();
  for (const n of ns) {
    /** @type {() => void} */
    let release = () => {};
    const p = new Promise((r) => { release = () => r(undefined); });
    m.set(n, { p, release });
  }
  return { holdSetup: (/** @type {number} */ i) => m.get(i)?.p, all: () => { for (const x of m.values()) x.release(); } };
}

// ---- 1: what annai sent her to say, gone in and not begun: the Stop ends it, and the card stands, microphone or none ----
/** @type {[string, (k: any) => unknown, string][]} */
const SENT = [
  ['a reminder', (k) => k.agent.wake(REMINDER), 'Sunset at 18:40'],
  ['an urgent watch', (k) => k.agent.wake(URGENT), 'Leave now for the ferry.'],
  ['Kokoro\'s immediate note', (k) => k.agent.channel.send('kokoro', 'Tell the user the fuel station ahead is open until ten tonight.', 'immediate', 'tool', undefined, undefined, FOR_USER), FOR_USER],
  ['Kokoro\'s note said when it is her turn', (k) => k.agent.channel.send('kokoro', 'Tell the user the fuel station ahead is open until ten tonight.', 'append', 'tool', undefined, undefined, FOR_USER), FOR_USER],
];
for (const [name, send, card] of SENT) {
  test(`Keep my music playing on: ${name} opens a session by itself; the sign's Stop before she has begun ends it: no microphone, the music plays on, the card stands`, async () => {
    const k = await liveKit(SLOW, { pace: 1, agent: { secondMs: 1000 } });
    try {
      await keep(k, true);
      await k.voice.unlock();
      const done = Promise.resolve(send(k)).catch(() => {});
      await until(() => k.agent.live.state === 'open' && texts(k).length === 1, 5000);
      await wait(300);
      assert.equal(k.agent.live.view.name, 'thinking', "the dock's state is thinking (the sign's Thinking… and its Stop show on it)");
      k.agent.stop();
      await wait(500);
      assert.equal(k.agent.live.state, 'closed');
      assert.deepEqual(mics(k), [], 'no microphone opened');
      assert.deepEqual([...new Set(k.platform.sessions)], ['ambient'], 'nothing paused the music');
      assert.deepEqual(await cards(k), [[card, false]], 'on a silent card');
      assert.equal(k.agent.live.owing, false, 'not kept for the next session');
      await wait(3500);
      assert.deepEqual(await spoken(k), [], 'she never said it');
      await Promise.race([done, wait(500)]);
    } finally {
      await k.done();
    }
  });
}

// The final review's s09-1 (the tap now listens where it stopped her): the same sessions, a tap instead of the Stop: the tap opens its microphone (the music
// pauses: a tap's listening is the one the user asked for), what was sent is not said over them (they speak past her 3 s: nothing
// plays, and it shows on a silent card instead), and once they have finished she answers them (a reminder and an urgent watch).
for (const [name, send, card] of SENT.slice(0, 2)) {
  test(`Keep my music playing on: ${name} opens a session by itself; a tap before she has begun listens: its microphone opens, she holds her words while the user speaks past her 3 s, and what she held shows on a silent card; then she answers them (s09-1)`, async () => {
    const k = await liveKit(SLOW, { pace: 1, agent: { secondMs: 1000 } });
    try {
      await keep(k, true);
      await k.voice.unlock();
      const done = Promise.resolve(send(k)).catch(() => {});
      await until(() => k.agent.live.state === 'open' && texts(k).length === 1, 5000);
      await wait(300);
      assert.equal(k.agent.live.view.name, 'thinking');
      assert.equal(k.agent.tap(), 'listening');
      await until(() => k.agent.live.listening, 8000);
      assert.equal(mics(k).length, 1, 'the tap opened its microphone');
      const words = await clip('where-eat');
      k.platform.mic.feed(cat(quiet(0.3), words.subarray(0, Math.floor(words.length / 2))), 16_000); // they begin to speak, and are still speaking
      await wait(3500); // past her reply's 3 s (the negative checks: the real time is what they cover)
      assert.equal(k.platform.streams.length, 0, 'she played nothing over them');
      assert.deepEqual(await spoken(k), [], 'and said nothing over them');
      await soon(async () => (await cards(k)).length === 1, 8000);
      assert.deepEqual(await cards(k), [[card, false]], 'what she held shows on a silent card instead of being said');
      k.platform.mic.feed(cat(words.subarray(Math.floor(words.length / 2)), quiet(1.5)), 16_000); // they finish
      await soon(async () => (await spoken(k)).length === 1, 8000);
      await idleAtOnce(k); // everything she does for it is over, so a second line or a second card would show below
      assert.deepEqual(await spoken(k), ['Okay.'], 'she answers them');
      assert.deepEqual(await cards(k), [[card, false]], 'and the reminder shows on a silent card');
      await Promise.race([done, wait(500)]);
    } finally {
      await k.done();
    }
  });
}

test('the switch off, the page back in view says what waited with no microphone: the Stop before she has begun ends it, and no second card', async () => {
  const k = await liveKit(SLOW, { pace: 1, agent: { secondMs: 1000 } });
  try {
    await k.voice.unlock();
    hidden(true);
    const done = Promise.resolve(k.agent.wake(REMINDER)).catch(() => {});
    await wait(300);
    hidden(false);
    k.agent.shown();
    await until(() => k.agent.live.state === 'open' && texts(k).length === 1, 5000);
    await wait(300);
    const micBefore = micOpens(k);
    k.agent.stop();
    await wait(500);
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    assert.equal(k.agent.live.state, 'closed');
    assert.deepEqual(mics(k), []);
    assert.equal((await cards(k)).length, 1, 'the card it had out of view, once');
    await Promise.race([done, wait(500)]);
  } finally {
    hidden(false);
    await k.done();
  }
});

// ---- 2: a pin: with a microphone open, a tap while the session connects again stops it (with no microphone, it opens one there:
// live-reconnect-micless.test.js) ----
test('with a microphone open, the Stop in the reconnect still ends it, as before', async () => {
  const h = heldAt(1);
  const k = await liveKit([], { server: { holdSetup: h.holdSetup } });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    k.server.close(1001, 'Connection lost.');
    await until(() => k.server.connections().length === 2, 5000);
    const micBefore = micOpens(k);
    k.agent.stop();
    assert.equal(k.agent.live.state, 'closed');
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
  } finally {
    h.all();
    await k.done();
  }
});

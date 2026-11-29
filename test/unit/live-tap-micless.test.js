// Live's tap in a session with no microphone (the design check of 2026-11-28, mictap-design-fable.md, the stop half of its option R; the Deferred entry
// "With Keep my music playing on, a tap in the second before Shiori answers a reminder under Live listens instead of stopping her"). A tap decides by
// what she is doing: what annai sent her and she hasn't begun is stopped, the card standing (the user's pick, 2026-11-12, "a tap means stop, and the
// card stands"), microphone or none. The first five fail on main; the last passes there too (a pin). Lines and places are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './agent-kit.js';
import { liveKit, tone, texts } from './koe-live-kit.js';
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
  return { holdSetup: (/** @type {number} */ i) => m.get(i)?.p, release: (/** @type {number} */ n) => m.get(n)?.release(), all: () => { for (const x of m.values()) x.release(); } };
}

// ---- 1: what annai sent her to say, gone in and not begun: a tap means stop, and the card stands, microphone or none ----
/** @type {[string, (k: any) => unknown, string][]} */
const SENT = [
  ['a reminder', (k) => k.agent.wake(REMINDER), 'Sunset at 18:40'],
  ['an urgent watch', (k) => k.agent.wake(URGENT), 'Leave now for the ferry.'],
  ['Kokoro\'s immediate note', (k) => k.agent.channel.send('kokoro', 'Tell the user the fuel station ahead is open until ten tonight.', 'immediate', 'tool', undefined, undefined, false, FOR_USER), FOR_USER],
  ['Kokoro\'s note said when it is her turn', (k) => k.agent.channel.send('kokoro', 'Tell the user the fuel station ahead is open until ten tonight.', 'append', 'tool', undefined, undefined, false, FOR_USER), FOR_USER],
];
for (const [name, send, card] of SENT) {
  test(`Keep my music playing on: ${name} opens a session by itself; a tap before she has begun stops it: no microphone, the music plays on, the card stands`, async () => {
    const k = await liveKit(SLOW, { pace: 1, agent: { secondMs: 1000 } });
    try {
      await keep(k, true);
      await k.voice.unlock();
      const done = Promise.resolve(send(k)).catch(() => {});
      await until(() => k.agent.live.state === 'open' && texts(k).length === 1, 5000);
      await wait(300);
      assert.equal(k.agent.live.view.name, 'thinking', 'the dock: Thinking · tap to stop');
      assert.equal(k.agent.tap(), 'stopped');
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

test('the switch off, the page back in view says what waited with no microphone: a tap before she has begun stops it, and no second card', async () => {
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
    assert.equal(k.agent.tap(), 'stopped');
    await wait(500);
    assert.equal(k.agent.live.state, 'closed');
    assert.deepEqual(mics(k), []);
    assert.equal((await cards(k)).length, 1, 'the card it had out of view, once');
    await Promise.race([done, wait(500)]);
  } finally {
    hidden(false);
    await k.done();
  }
});

// ---- 2: a pin: with a microphone open, a tap while the session connects again stops it (the reconnect tap with no microphone stays as
// on main: the Deferred entry "A tap while a session with no microphone connects again opens no microphone") ----
test('with a microphone open, a tap in the reconnect still stops it, as before', async () => {
  const h = heldAt(1);
  const k = await liveKit([], { server: { holdSetup: h.holdSetup } });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    k.server.close(1001, 'Connection lost.');
    await until(() => k.server.connections().length === 2, 5000);
    assert.equal(k.agent.tap(), 'stopped');
    assert.equal(k.agent.live.state, 'closed');
  } finally {
    h.all();
    await k.done();
  }
});

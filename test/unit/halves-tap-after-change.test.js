// A tap on Shiori right after what Koe's way comes from changed (a chip, Settings, a rest over, the page back). The way is asked again behind the change,
// and until then it is still the one before: a tap in that moment opened Koe · Chat's microphone under Live (7 of 30 in the browser, 2026-12-23).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idleAtOnce, micOpens } from './agent-kit.js';
import { liveKit, soon, sleep } from './koe-live-kit.js';
import { createTrip } from '../../src/core/scopes.js';
import { readConfig, saveRoles } from '../../src/core/llm/config.js';

const koe = { type: { rules: [{ match: '.', reply: sleep }] } };

/**
 * Every re-ask of Koe's way waits from now on, at its read of the model lists, so the moment before it is answered lasts as long as a test needs, on
 * any machine. Every other read goes on, so a turn under way can end. @param {any} k
 */
const holdAsk = (k) => {
  const read = k.llm.config;
  /** @type {() => void} */
  let open = () => {};
  const held = new Promise((r) => { open = () => r(undefined); });
  const holding = { asks: 0, go: () => { k.llm.config = read; open(); } };
  k.llm.config = async (/** @type {any[]} */ ...a) => {
    if (/ #refresh /.test(String(new Error().stack))) {
      holding.asks++;
      await held;
    }
    return read.apply(k.llm, a);
  };
  return holding;
};

/** The tap went to Live: it listens, and Classic's half never opened a microphone. @param {any} k */
const listensLive = async (k) => {
  await soon(async () => k.agent.live.listening, 5000);
  await idleAtOnce(k);
  assert.equal(k.agent.koe.state.name, 'sleeping', "Classic's half never listened");
  assert.equal(micOpens(k), 1);
};

test('voice goes on (the chip, Settings, a drive) and Shiori is tapped before the way is asked again: the tap waits and opens live, with sound unlocked inside the tap; a second tap meanwhile is the same wish', async () => {
  const k = await liveKit([], { koe, voice: { mode: 'off' } });
  try {
    assert.deepEqual([k.voice.on, k.agent.koeState], [false, 'text']);
    const ask = holdAsk(k);
    await k.voice.choose('on');
    assert.deepEqual([k.voice.on, k.agent.koeState], [true, 'text'], 'the way is still the one before');
    k.voice.soundStopped(); // so that an unlock shows
    const before = k.platform.log.length;
    assert.equal(k.agent.tap(), 'listening');
    assert.ok(k.platform.log.slice(before).some((/** @type {string} */ l) => l.startsWith('unlock')), 'unlocked before the tap returned');
    assert.equal(k.agent.tap(), 'listening');
    ask.go();
    await listensLive(k);
  } finally {
    await k.done();
  }
});

test('the Live chip turned on and Shiori tapped while the choice is still being kept: live', async () => {
  const k = await liveKit([], { koe, live: { first: false } });
  try {
    assert.equal(k.agent.koeState, 'text');
    const chose = k.agent.chooseKoe('realtime');
    assert.equal(k.agent.tap(), 'listening');
    await chose;
    await listensLive(k);
  } finally {
    await k.done();
  }
});

test("the Live chip turned off and Shiori tapped at once: Classic's microphone, and no live session", async () => {
  const k = await liveKit([], { koe });
  try {
    assert.equal(k.agent.koeState, 'live');
    const chose = k.agent.chooseKoe('classic');
    assert.equal(k.agent.tap(), 'listening');
    await chose;
    await soon(async () => k.agent.koe.state.name === 'listening', 5000);
    assert.equal(k.server.connections().length, 0);
  } finally {
    await k.done();
  }
});

test("Koe's lists changed (Settings → Models) and Shiori tapped at once: the tap goes by the new lists", async () => {
  const k = await liveKit([], { koe });
  try {
    const cfg = await readConfig(k.ws);
    await saveRoles(k.ws, { ...cfg.roles, 'koe-realtime': { models: [], level: 'off' } });
    assert.equal(k.agent.koeState, 'live', 'the way is still the one before');
    assert.equal(k.agent.tap(), 'listening');
    await soon(async () => k.agent.koe.state.name === 'listening', 5000);
    assert.equal(k.server.connections().length, 0);
  } finally {
    await k.done();
  }
});

test("the live model's rest ends and Shiori is tapped before the way is asked again: live", async () => {
  const k = await liveKit([], { koe });
  try {
    k.llm.bench.bench('m-live', 300);
    assert.equal(await k.agent.split(), true);
    assert.equal(k.agent.koeState, 'text');
    const ask = holdAsk(k);
    await soon(async () => ask.asks > 0, 5000); // the rest's end asks again, and waits for the lists
    assert.equal(k.agent.koeState, 'text');
    assert.equal(k.agent.tap(), 'listening');
    ask.go();
    await listensLive(k);
  } finally {
    await k.done();
  }
});

test('the page comes back after the live model rested while it was away, and Shiori is tapped at once: live', async () => {
  const k = await liveKit([], { koe });
  try {
    k.llm.bench.bench('m-live', 60_000);
    assert.equal(await k.agent.split(), true);
    k.agent.hush('away');
    k.llm.bench.clear('m-live');
    k.agent.shown();
    assert.equal(k.agent.koeState, 'text');
    assert.equal(k.agent.tap(), 'listening');
    await listensLive(k);
  } finally {
    await k.done();
  }
});

test("Stop while a tap still waits for the way: nothing opens", async () => {
  const k = await liveKit([], { koe, voice: { mode: 'off' } });
  try {
    const ask = holdAsk(k);
    await k.voice.choose('on');
    assert.equal(k.agent.tap(), 'listening');
    k.agent.stop();
    ask.go();
    await idleAtOnce(k);
    assert.equal(k.agent.koeState, 'live');
    assert.deepEqual([k.server.connections().length, micOpens(k)], [0, 0]);
  } finally {
    await k.done();
  }
});

test('voice off, a tap while the way is asked again: the hold it puts on voice is let go when the exchange ends', async () => {
  const k = await liveKit([], { koe, voice: { mode: 'off' } });
  try {
    const ask = holdAsk(k);
    const chose = k.agent.chooseKoe('realtime');
    assert.equal(k.agent.tap(), 'listening');
    ask.go();
    await chose;
    await soon(async () => k.agent.live.listening, 5000);
    assert.equal(k.voice.mode.why, 'tapped');
    k.agent.live.close('tap');
    await soon(async () => !k.voice.on, 5000);
  } finally {
    await k.done();
  }
});

test('voice off: a tap, a Stop, a tap that waits for the way, and a Stop again: nothing opens, and voice goes off again', async () => {
  const k = await liveKit([], { koe, voice: { mode: 'off' } });
  try {
    const ask = holdAsk(k);
    assert.equal(k.agent.tap(), 'listening'); // holds voice on, and asks the way
    k.agent.stop();
    assert.equal(k.agent.tap(), 'listening'); // waits: the first's hold must stay for it, and end with it
    k.agent.stop();
    assert.equal(k.voice.on, true);
    ask.go();
    await soon(async () => !k.voice.on, 5000);
    await idleAtOnce(k);
    assert.deepEqual([k.server.connections().length, micOpens(k)], [0, 0]);
  } finally {
    await k.done();
  }
});

test('another conversation opened as the live model\'s rest has just ended, and tapped at once: live', async () => {
  const k = await liveKit([], { koe });
  try {
    k.llm.bench.bench('m-live', 60_000);
    assert.equal(await k.agent.split(), true);
    k.llm.bench.clear('m-live');
    const other = await createTrip(k.ws, { title: 'Kyoto' });
    const opened = k.agent.open(other);
    assert.equal(k.agent.koeState, 'text');
    assert.equal(k.agent.tap(), 'listening');
    await opened;
    await listensLive(k);
  } finally {
    await k.done();
  }
});

// The live model rests, and its rest ends while a half is speaking: that half keeps the voice to its turn's end, where the way is asked once more.
for (const [who, rests] of /** @type {const} */ ([['Koe · Chat', ['m-live']], ['Kokoro, with Koe down,', ['m-live', 'm-koe']]])) {
  test(`Live is back while ${who} speaks: a tap at that turn's end goes live`, async () => {
    const reply = { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'The first stop is Bixby Bridge. The second is Pfeiffer Beach. The third is McWay Falls.' } }, { name: 'sleep', input: {} }] } }] };
    const k = await liveKit([], { voice: { playMs: 300 }, koe: { type: reply }, kokoro: [reply] });
    try {
      await k.voice.unlock();
      for (const id of rests) k.llm.bench.bench(id, id === 'm-live' ? 250 : 60_000);
      assert.equal(await k.agent.split(), true);
      k.agent.send('Where do we stop?');
      const plays = () => k.platform.log.filter((/** @type {string} */ x) => x.startsWith('play ')).length;
      await soon(async () => plays() === 3, 5000); // its last sentence: the turn ends after it
      assert.notEqual(k.agent.koeState, 'live', 'the voice is kept to the turn\'s end');
      const ask = holdAsk(k);
      await soon(async () => ask.asks > 0 && !k.agent.talking.turning && !k.agent.kokoro.turning, 5000);
      assert.equal(k.agent.tap(), 'listening');
      ask.go();
      await soon(async () => k.agent.live.listening, 5000);
    } finally {
      await k.done();
    }
  });
}

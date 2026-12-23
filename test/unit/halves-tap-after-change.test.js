// A tap on Shiori right after what Koe's way comes from changed (a chip, Settings, a rest over, the page back). The way is asked again behind the change,
// and until then it is still the one before: a tap in that moment opened Koe · Chat's microphone under Live (7 of 30 in the browser, 2026-12-23).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idleAtOnce, micOpens, refusing } from './agent-kit.js';
import { liveKit, soon, sleep } from './koe-live-kit.js';
import { clip, quiet, cat } from './voice-kit.js';
import { createTrip } from '../../src/core/scopes.js';
import { readConfig, saveRoles } from '../../src/core/llm/config.js';
import { ProviderError } from '../../src/core/llm/contract.js';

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
  const holding = { asks: 0, go: () => open() }; // goes on counting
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

/**
 * The microphone has closed with nothing said and no turn to end it: Live has the voice from then, and the next tap listens live.
 * @param {any} k @param {any} half whose microphone it was
 */
const liveOnceClosed = async (k, half) => {
  await soon(async () => half.state.name === 'sleeping' && k.agent.koeState === 'live', 5000);
  await idleAtOnce(k);
  const mics = micOpens(k);
  assert.equal(k.agent.tap(), 'listening');
  await soon(async () => k.agent.live.listening, 5000);
  assert.deepEqual([k.agent.koe.state.name, micOpens(k)], ['sleeping', mics + 1], "Classic's half didn't listen again");
};

// Live waits for the half that has the voice (one voice at a time). A turn's end asks Koe's way again; a tap's microphone that closes with nothing said
// ends no turn, and every later tap stayed Classic's (the review of 2026-12-23). secondMs makes a tap's 8 s long enough to act inside.
test('the Live chip turned on while Classic listens and nothing is said: Live once that microphone closes, asked once', async () => {
  const k = await liveKit([], { koe, live: { first: false }, agent: { secondMs: 100 } });
  try {
    k.agent.tap();
    await soon(async () => k.agent.koe.state.name === 'listening', 5000);
    await k.agent.chooseKoe('realtime');
    await idleAtOnce(k); // the re-ask the written lists make too
    assert.deepEqual([k.agent.koeState, k.agent.koe.state.name], ['text', 'listening'], 'Classic keeps the voice while its microphone is open');
    const ask = holdAsk(k);
    k.agent.kokoro.stop(); // a state while Classic still listens asks nothing
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(ask.asks, 0);
    await soon(async () => ask.asks > 0, 5000); // the close asks
    k.agent.kokoro.stop(); // more states while that ask waits
    k.agent.koe.stop();
    ask.go();
    await soon(async () => k.agent.koeState === 'live', 5000);
    await idleAtOnce(k);
    assert.equal(ask.asks, 1, 'one ask, however many states come while it waits');
    await liveOnceClosed(k, k.agent.koe);
  } finally {
    await k.done();
  }
});

for (const wait of [0, 40]) {
  test(`the Live chip turned on while Classic listens and nobody speaks, and Shiori tapped ${wait ? 'a moment later' : 'at once'}: that microphone closes, and the tap is Live's`, async () => {
    const k = await liveKit([], { koe, live: { first: false }, agent: { secondMs: 1000 } });
    try {
      k.agent.tap();
      await soon(async () => k.agent.koe.state.name === 'listening', 5000);
      const chose = k.agent.chooseKoe('realtime');
      if (wait) {
        await chose;
        await idleAtOnce(k);
        assert.equal(k.agent.koeState, 'text', 'Classic keeps the voice while its microphone is open');
        await new Promise((r) => setTimeout(r, wait));
      }
      k.agent.tap();
      await chose;
      await soon(async () => k.agent.live.listening, 5000);
      assert.deepEqual([k.agent.koeState, k.agent.koe.state.name, k.server.connections().length], ['live', 'sleeping', 1]);
    } finally {
      await k.done();
    }
  });
}

test('the Live chip turned on while they speak to Classic, and Shiori tapped in the middle of the line: Classic hears it to its end', async () => {
  const k = await liveKit([], { koe, live: { first: false }, agent: { secondMs: 1000 } });
  try {
    k.agent.tap();
    await soon(async () => k.agent.koe.state.name === 'listening', 5000);
    k.platform.mic.feed(cat(quiet(0.3), await clip('gas-station')), 16_000); // no pause after it yet: they are still speaking
    await soon(async () => k.agent.koe.speakingNow, 5000);
    await k.agent.chooseKoe('realtime');
    k.agent.tap();
    await k.agent.split(); // behind any re-ask the tap queued
    assert.deepEqual([k.agent.koeState, k.agent.live.listening, k.platform.mic.isOpen(), micOpens(k)], ['text', false, true, 1], 'their line is Classic\'s, in the microphone it began in');
    k.platform.mic.feed(quiet(1), 16_000);
    await soon(async () => (await k.events(['heard'])).length === 1, 5000);
  } finally {
    await k.done();
  }
});

test('Live is back while Classic thinks about their line, and Shiori is tapped: her answer to it is still said aloud', async () => {
  /** @type {() => void} */
  let go = () => {};
  const held = new Promise((r) => { go = () => r(undefined); });
  const says = { type: { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'The third one.' } }, { name: 'sleep', input: {} }] } }] } };
  const k = await liveKit([], { koe: says, agent: { secondMs: 1000 }, hold: async (/** @type {any} */ c) => { if (c.model.providerId !== 'model-0') await held; } });
  try {
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    k.agent.tap();
    await soon(async () => k.agent.koe.state.name === 'listening', 5000);
    k.platform.mic.feed(cat(quiet(0.3), await clip('gas-station'), quiet(1)), 16_000);
    await soon(async () => k.agent.koe.turning, 5000);
    k.llm.bench.clear('m-live');
    await k.agent.split();
    k.agent.tap();
    await k.agent.split();
    go();
    await soon(async () => (await k.events(['out.speak'])).length === 1, 5000);
    assert.equal(Boolean((await k.events(['out.speak']))[0].data.voice), true);
  } finally {
    go();
    await k.done();
  }
});

test("a tap while Classic listens and Live isn't chosen: the same microphone listens on", async () => {
  const k = await liveKit([], { koe, live: { first: false }, agent: { secondMs: 1000 } });
  try {
    k.agent.tap();
    await soon(async () => k.agent.koe.state.name === 'listening', 5000);
    k.agent.tap();
    await k.agent.split();
    assert.deepEqual([k.agent.koe.state.name, k.platform.mic.isOpen(), micOpens(k)], ['listening', true, 1]);
  } finally {
    await k.done();
  }
});

for (const when of ['in her turn', 'in the window after she spoke']) {
  test(`Live is back ${when}, and they talk on: Classic hears it and answers aloud, and Live has the voice once that window closes`, async () => {
    const says = { type: { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'On it.' } }, { name: 'tell_kokoro', input: { text: 'Find gas.' } }] } }] } };
    /** @type {() => void} */
    let go = () => {};
    const held = new Promise((r) => { go = () => r(undefined); });
    const k = await liveKit([], { koe: says, kokoro: [{ rules: [{ match: '.', reply: sleep }] }], agent: { secondMs: 200 }, voice: { playMs: 100 }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await held; } }); // Kokoro looks on
    const back = async () => {
      k.llm.bench.clear('m-live');
      await k.agent.split();
    };
    try {
      k.llm.bench.bench('m-live', 60_000);
      await k.agent.split();
      k.agent.tap();
      await soon(async () => k.agent.koe.state.name === 'listening', 5000);
      k.platform.mic.feed(cat(quiet(0.3), await clip('gas-station'), quiet(1)), 16_000);
      await soon(async () => k.agent.koe.state.name === 'speaking', 5000);
      if (when === 'in her turn') await back();
      await soon(async () => !k.agent.koe.turning && k.agent.koe.listensOn && k.platform.mic.isOpen(), 5000);
      if (when !== 'in her turn') await back();
      await k.agent.split();
      assert.deepEqual([k.agent.koeState, k.agent.state.name], ['text', 'listening'], 'the microphone is open, and the dock says so');
      k.platform.mic.feed(cat(quiet(0.3), await clip('thanks'), quiet(1)), 16_000);
      await soon(async () => (await k.events(['out.speak'])).length === 2, 5000);
      assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => Boolean(e.data.voice)), [true, true]);
      await soon(async () => k.agent.koeState === 'live' && !k.platform.mic.isOpen(), 10_000);
    } finally {
      go();
      await k.done();
    }
  });
}

for (const [title, rests, state, half] of /** @type {const} */ ([
  ["the live model's rest ends while Classic listens", [['m-live', 1000]], 'text', 'koe'],
  ['Koe is back while Kokoro listens, Koe having been down', [['m-live', 1000], ['m-koe', 60_000]], 'down', 'kokoro'],
])) {
  test(`${title}, and nothing is said: Live once that microphone closes`, async () => {
    const k = await liveKit([], { koe, agent: { secondMs: 300 } });
    try {
      for (const [id, ms] of rests) k.llm.bench.bench(id, ms);
      assert.equal(await k.agent.split(), true);
      assert.equal(k.agent.koeState, state);
      k.agent.tap();
      await soon(async () => k.agent[half].state.name === 'listening', 5000);
      const ask = holdAsk(k);
      await soon(async () => ask.asks > 0, 5000); // the rest's end asks, while it still listens
      ask.go();
      await idleAtOnce(k);
      assert.deepEqual([k.agent.koeState, k.agent[half].state.name], [state, 'listening'], 'it keeps the voice while its microphone is open');
      await liveOnceClosed(k, k.agent[half]);
    } finally {
      await k.done();
    }
  });
}

test('the voice chip turned on and Shiori tapped while she answers a typed line, and nothing is said: Live once her turn and that microphone have ended', async () => {
  let answer = () => {};
  const held = new Promise((r) => { answer = () => r(undefined); });
  const k = await liveKit([], { koe, voice: { mode: 'off' }, agent: { secondMs: 200 }, hold: async (/** @type {any} */ c) => { if (c.model.providerId !== 'model-0') await held; } });
  try {
    k.agent.send('Where do we stop?');
    await soon(async () => k.agent.koe.turning, 5000);
    await k.voice.choose('on');
    await soon(async () => k.agent.way?.path?.kind === 'live', 5000); // asked: her turn keeps the voice
    const ask = holdAsk(k);
    k.agent.kokoro.stop(); // a state while her turn runs asks nothing
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual([ask.asks, k.agent.koe.turning], [0, true]);
    ask.go();
    k.agent.tap();
    await soon(async () => k.agent.koe.state.name === 'listening', 5000);
    answer();
    await soon(async () => !k.agent.koe.turning, 5000);
    assert.deepEqual([k.agent.koeState, k.agent.koe.state.name], ['text', 'listening'], 'her turn has ended, and the microphone is still open');
    await liveOnceClosed(k, k.agent.koe);
  } finally {
    answer();
    await k.done();
  }
});

test("a Stop closes Classic's microphone while Live waits for it: Live has the voice", async () => {
  const k = await liveKit([], { koe, live: { first: false }, agent: { secondMs: 200 } });
  try {
    k.agent.tap();
    await soon(async () => k.agent.koe.state.name === 'listening', 5000);
    await k.agent.chooseKoe('realtime');
    await idleAtOnce(k);
    assert.equal(k.agent.koeState, 'text');
    k.agent.stop(); // the dock's Stop shows while it listens
    await liveOnceClosed(k, k.agent.koe);
  } finally {
    await k.done();
  }
});

test('a Live chip choice the phone refuses while a re-ask is under way: chooseKoe fails, once, and nothing else is left unhandled', async () => {
  const k = await liveKit([], { koe });
  /** @type {unknown[]} */
  const unhandled = [];
  const seen = (/** @type {unknown} */ e) => { unhandled.push(e); };
  process.on('unhandledRejection', seen);
  try {
    const ask = holdAsk(k);
    const first = k.agent.chooseKoe('realtime');
    await soon(async () => ask.asks > 0, 5000); // kept, and its re-ask holds the queue
    refusing(k).full('all');
    /** @type {unknown[]} */
    const failed = [];
    const chose = k.agent.chooseKoe('classic').catch((e) => { failed.push(e); });
    await new Promise((r) => setTimeout(r, 50)); // the refusal has come, and waits its turn in the queue
    ask.go();
    await Promise.all([first, chose]);
    await idleAtOnce(k);
    assert.deepEqual([failed.length, unhandled.length], [1, 0]);
  } finally {
    process.off('unhandledRejection', seen);
    await k.done();
  }
});

test('the page back with a note waiting and a chat model resting, and Shiori tapped while the note\'s session connects: the tap is that session\'s, and waits for nothing', async () => {
  let connect = () => {};
  const setup = new Promise((r) => { connect = () => r(undefined); });
  const k = await liveKit([], { koe, server: { holdSetup: () => setup } });
  const doc = { visibilityState: 'visible' };
  /** @type {any} */ (globalThis).document = doc;
  try {
    k.llm.bench.bench('m-koe', 60_000); // its rest's end is waited for: the page back asks Koe's way again
    assert.equal(await k.agent.split(), true);
    k.agent.hush('away');
    doc.visibilityState = 'hidden';
    await k.agent.channel.send('kokoro', 'The hotel is booked.', 'append', 'tool', undefined, undefined, 'Your hotel is booked.');
    await idleAtOnce(k);
    doc.visibilityState = 'visible';
    k.agent.shown();
    await soon(async () => k.server.connections().length === 1, 5000);
    assert.equal(k.agent.tap(), 'listening');
    assert.equal(k.agent.state.name, 'opening', 'One moment…: the connection under way is the tap\'s');
    connect();
    await soon(async () => k.agent.live.listening, 5000);
    assert.equal(k.server.connections().length, 1);
  } finally {
    connect();
    /** @type {any} */ (globalThis).document = undefined;
    await k.done();
  }
});

// What they do after a tap that waits ends it, as a Stop does.
for (const [then, act] of /** @type {const} */ ([
  ['voice is turned Off (the chip)', (/** @type {any} */ k) => k.voice.choose('off')],
  ['another conversation is opened', (/** @type {any} */ k, /** @type {string} */ other) => { void k.agent.open(other); }],
])) {
  test(`a tap that waits for the way, and ${then} after it: nothing opens`, async () => {
    const k = await liveKit([], { koe });
    try {
      const other = await createTrip(k.ws, { title: 'Kyoto' });
      const ask = holdAsk(k);
      const chose = k.agent.chooseKoe('realtime');
      assert.equal(k.agent.tap(), 'listening');
      await act(k, other);
      ask.go();
      await chose;
      await idleAtOnce(k);
      assert.deepEqual([k.server.connections().length, micOpens(k)], [0, 0]);
    } finally {
      await k.done();
    }
  });
}

test("a failed live open's follow-up is reading Koe's way when another conversation is opened: no \"Tap to try again.\" card and no microphone follow it", async () => {
  const k = await liveKit([], { koe });
  try {
    const other = await createTrip(k.ws, { title: 'Kyoto' });
    const live = k.llm.live;
    const refresh = k.voice.refresh.bind(k.voice);
    let armed = false;
    /** @type {Promise<unknown> | null} */
    let opened = null;
    k.voice.refresh = async () => { if (armed) { armed = false; opened = k.agent.open(other); } return refresh(); };
    k.llm.live = async () => { k.llm.live = live; armed = true; throw new ProviderError('unreachable', "annai couldn't reach the live service."); };
    assert.equal(k.agent.tap(), 'listening');
    await soon(async () => opened !== null, 5000);
    await opened;
    await idleAtOnce(k);
    assert.deepEqual(k.notices.filter((/** @type {any} */ n) => /couldn't start/.test(n.title)), []);
    assert.equal(micOpens(k), 0);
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

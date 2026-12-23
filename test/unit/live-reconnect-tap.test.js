// A live session connecting again (after a drop, or the provider's goAway) that the traveller stops with the Stop and starts again with a tap: the
// reconnect, let go by that close, leaves the tap's own session alone (the Deferred entry "A tap that stops and restarts Koe while a dropped session
// connects again loses the new session", tap-again-next's re-read, 2026-11-28).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, micOpens, assertStopOpenedNoMic, assertDockNotListening } from './agent-kit.js';
import { liveKit, tone, texts, lives, soon } from './koe-live-kit.js';

/** Every connection's setup from now on held until release() is called; asked() counts the setups asked for. @param {any} k */
function holdSetups(k) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  let asked = 0;
  const setup = k.agent.live.c.setup;
  k.agent.live.c.setup = async (/** @type {any[]} */ ...a) => {
    asked += 1;
    await gate;
    return setup(...a);
  };
  return { release, asked: () => asked };
}

/**
 * The next live connection held where it reaches the provider, after its setup is read and written (a slow link's part), until release(); asked()
 * counts the connections asked for. @param {any} k
 */
function holdConnect(k) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  let asked = 0;
  const llm = k.agent.live.c.llm;
  const live = llm.live;
  llm.live = async (/** @type {any[]} */ ...a) => {
    asked += 1;
    if (asked === 1) await gate;
    return live.apply(llm, a);
  };
  return { release, asked: () => asked };
}

/** The link drops, as in a dead spot (the browser's 1006, a network kind: no model rests; 1011 would rest it, and Koe's next line would move to her text model). @param {any} k */
const drop = (k) => k.server.close(1001, 'Connection lost.');

/** The tap's own session is open and listens, the reconnect's connection let go (closed, or never made: handshake-next): one session open at the stand-in. @param {any} k */
const tapsSession = (k) => k.agent.live.state === 'open' && k.agent.live.listening && k.server.openCount() === 1;

test('a dropped session connecting again: the Stop and a tap that talks meanwhile: the second tap\'s session opens and listens', async () => {
  const k = await liveKit([]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    const h = holdSetups(k);
    drop(k);
    await until(() => h.asked() === 1, 5000); // the drop's retry is connecting
    const micBefore = micOpens(k);
    k.agent.stop();
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing, and closes the first tap's microphone
    assertDockNotListening(k);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => h.asked() === 2, 5000); // and the tap's own session
    h.release();
    await until(() => tapsSession(k), 5000);
    assert.equal(k.platform.log.filter((/** @type {string} */ l) => l === 'mic open').length, 2, 'the first tap\'s microphone and the second\'s');
  } finally {
    await k.done();
  }
});

test('a session the provider moves (goAway) connecting again: the Stop and a tap that talks meanwhile: the second tap\'s session opens and listens', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2), handle: 'h-2', goAway: 10 }, {}]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    const h = holdSetups(k);
    k.agent.send('Hi');
    await until(() => h.asked() === 1, 5000); // the goAway's new connection
    const micBefore = micOpens(k);
    k.agent.stop();
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing, and closes the first tap's microphone
    assertDockNotListening(k);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => h.asked() === 2, 5000);
    h.release();
    await until(() => tapsSession(k), 5000);
  } finally {
    await k.done();
  }
});

test('a dropped session\'s connection that comes after the tap\'s own session is up is let go: a typed line goes to the tap\'s session', async () => {
  const k = await liveKit([{ said: 'Yes.', audio: tone(0.2) }]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    const h = holdConnect(k); // the drop's retry, at the network
    drop(k);
    await until(() => h.asked() === 1, 5000);
    const micBefore = micOpens(k);
    k.agent.stop();
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing, and closes the first tap's microphone
    assertDockNotListening(k);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening, 5000); // the tap's session first
    h.release();
    await soon(async () => (await lives(k, 'closed')).length === 2, 5000); // the drop, then the late connection let go
    k.agent.send('Is the museum open?');
    await until(() => texts(k).some((t) => t.includes('Is the museum open?')), 5000);
    assert.equal((await lives(k, 'open')).length, 3, 'the line went to the tap\'s session: no fresh one for it');
    assert.equal(k.server.openCount(), 1);
  } finally {
    await k.done();
  }
});

test('a session that gave nothing back connecting again fresh: the Stop and a tap that talks meanwhile: the second tap\'s session opens and listens', async () => {
  const k = await liveKit([{ silent: true }, {}]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    const h = holdSetups(k);
    k.agent.send('Hi');
    await until(() => h.asked() === 1, 5000); // nothing came back: the fresh connection
    const micBefore = micOpens(k);
    k.agent.stop();
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing, and closes the first tap's microphone
    assertDockNotListening(k);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => h.asked() === 2, 5000);
    h.release();
    await until(() => tapsSession(k), 5000);
  } finally {
    await k.done();
  }
});

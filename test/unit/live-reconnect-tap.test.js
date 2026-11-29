// A live session connecting again (after a drop, or the provider's goAway) that the traveller stops with a tap and starts again with another: the
// reconnect, let go by that close, leaves the tap's own session alone (the Deferred entry "A tap that stops and restarts Koe while a dropped session
// connects again loses the new session", tap-again-next's re-read, 2026-11-28).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './agent-kit.js';
import { liveKit, tone } from './koe-live-kit.js';

/** Every connection's setup from now on held until the returned function is called; asked() counts the setups asked for. @param {any} k */
function holdSetups(k) {
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  let asked = 0;
  const setup = k.agent.live.c.setup;
  k.agent.live.c.setup = async () => {
    asked += 1;
    await held;
    return setup();
  };
  return { release, asked: () => asked };
}

/** The tap's own session is open and listens, the reconnect's connection let go: one session open at the stand-in. @param {any} k */
const tapsSession = (k) => k.agent.live.state === 'open' && k.agent.live.listening && k.server.connections().length === 3 && k.server.openCount() === 1;

test('a dropped session connecting again: a tap that stops it and a tap that talks meanwhile: the second tap\'s session opens and listens', async () => {
  const k = await liveKit([]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    const h = holdSetups(k);
    k.server.close(1011, 'Internal error encountered.');
    await until(() => h.asked() === 1, 5000); // the drop's retry is connecting
    assert.equal(k.agent.tap(), 'stopped');
    assert.equal(k.agent.tap(), 'listening');
    await until(() => h.asked() === 2, 5000); // and the tap's own session
    h.release();
    await until(() => tapsSession(k), 5000);
    assert.equal(k.platform.log.filter((/** @type {string} */ l) => l === 'mic open').length, 2, 'the first tap\'s microphone and the third\'s');
  } finally {
    await k.done();
  }
});

test('a session the provider moves (goAway) connecting again: a tap that stops it and a tap that talks meanwhile: the second tap\'s session opens and listens', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2), handle: 'h-2', goAway: 10 }, {}]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    const h = holdSetups(k);
    k.agent.send('Hi');
    await until(() => h.asked() === 1, 5000); // the goAway's new connection
    assert.equal(k.agent.tap(), 'stopped');
    assert.equal(k.agent.tap(), 'listening');
    await until(() => h.asked() === 2, 5000);
    h.release();
    await until(() => tapsSession(k), 5000);
  } finally {
    await k.done();
  }
});

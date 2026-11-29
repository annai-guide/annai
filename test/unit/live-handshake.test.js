// A close ends a live connection that isn't ready yet, so the next open waits for no handshake (the Deferred entry "A tap after a tap that stopped a
// connecting session waits for that connection's handshake", reconnect-gone-next's re-read, 2026-11-28): the stand-in holds the stopped connection's
// setupComplete, as a slow link's handshake does, and never lets it go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './agent-kit.js';
import { liveKit } from './koe-live-kit.js';

/** The stand-in's setup for the connection numbered `n` (from 0) held until the test ends. @param {number} n */
function heldAt(n) {
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  return { holdSetup: (/** @type {number} */ i) => (i === n ? held : undefined), release };
}

test('a tap after a tap that stopped a connecting session opens its own at once: the stopped connection, its handshake held, is closed at the stop', async () => {
  const h = heldAt(0);
  const k = await liveKit([], { server: { holdSetup: h.holdSetup } });
  try {
    k.agent.tap();
    await until(() => k.server.connections().length === 1, 5000); // its socket up, its handshake held
    assert.equal(k.agent.tap(), 'stopped');
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening, 5000);
    await until(() => k.server.connections().length === 2 && k.server.openCount() === 1, 5000); // the stopped one's socket closed
  } finally {
    h.release();
    await k.done();
  }
});

test("a dropped session's reconnect whose handshake is held is closed at a tap that stops it: the next tap's session opens and listens", async () => {
  const h = heldAt(1);
  const k = await liveKit([], { server: { holdSetup: h.holdSetup } });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    k.server.close(1001, 'Connection lost.'); // a network kind: no model rests
    await until(() => k.server.connections().length === 2, 5000); // the retry's socket up, its handshake held
    assert.equal(k.agent.tap(), 'stopped');
    await until(() => k.server.openCount() === 0, 5000); // closed at the stop
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening && k.server.openCount() === 1, 5000);
  } finally {
    h.release();
    await k.done();
  }
});

// A close ends a live connection that isn't ready yet, so the next open waits for no handshake (reconnect-gone-next, 2026-11-28, which closed the Deferred entry "A tap
// after a tap that stopped a connecting session waits for that connection's handshake"; the Stop is what ends the connection now, as the tap listens and cuts nothing
// of the kind): the stand-in holds the stopped connection's setupComplete, as a slow link's handshake does, and never lets it go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, micOpens, assertStopOpenedNoMic, assertDockNotListening } from './agent-kit.js';
import { liveKit } from './koe-live-kit.js';

/** Lets the promise chains a close started run to their end, so a no-microphone check reads a settled state (a chain of setImmediate turns, longer than the chains are). */
const flush = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

/** The stand-in's setup for the connection numbered `n` (from 0) held until the test ends. @param {number} n */
function heldAt(n) {
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  return { holdSetup: (/** @type {number} */ i) => (i === n ? held : undefined), release };
}

test('a tap after a Stop that ended a connecting session opens its own session, which listens: the stopped connection, its handshake held, is closed and no longer open', async () => {
  const h = heldAt(0);
  const k = await liveKit([], { server: { holdSetup: h.holdSetup } });
  try {
    k.agent.tap();
    await until(() => k.server.connections().length === 1, 5000); // its socket up, its handshake held
    k.agent.stop();
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening, 5000);
    await until(() => k.server.connections().length === 2 && k.server.openCount() === 1, 5000); // the stopped one's socket closed
  } finally {
    h.release();
    await k.done();
  }
});

test("a dropped session's reconnect whose handshake is held is closed at the Stop: the next tap's session opens and listens", async () => {
  const h = heldAt(1);
  const k = await liveKit([], { server: { holdSetup: h.holdSetup } });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    k.server.close(1001, 'Connection lost.'); // a network kind: no model rests
    await until(() => k.server.connections().length === 2, 5000); // the retry's socket up, its handshake held
    const micBefore = micOpens(k);
    k.agent.stop();
    await until(() => k.server.openCount() === 0, 5000); // closed at the stop
    await flush(); // what the close left to settle has run before the check
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening && k.server.openCount() === 1, 5000);
  } finally {
    h.release();
    await k.done();
  }
});

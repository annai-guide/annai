// What rests the live model when a session can't open (open-reads-next's re-reviews, 2026-11-25): an open still wanted, as a failed call's does; not a
// connection that fails after the traveller's tap let it go (which, since tap-again-next, put the next tap's own session on a resting model), nor its
// protocol not running (plugin-life-fix1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, inTime, micOpens, assertStopOpenedNoMic, assertDockNotListening } from './agent-kit.js';
import { liveKit } from './koe-live-kit.js';
import { ProviderError } from '../../src/core/llm/contract.js';

/** @param {any} k */
const resting = (k) => k.llm.bench.until('m-live') > Date.now();

test("a tap's open that the Stop ended, whose connection then fails at the provider, rests nothing: a tap after it opens its own live session", async () => {
  const k = await liveKit([]);
  try {
    const llm = k.agent.live.c.llm;
    const live = llm.live;
    /** @type {() => void} */
    let release = () => {};
    const gate = new Promise((r) => { release = () => r(undefined); });
    let asked = 0;
    llm.live = async (/** @type {any[]} */ ...a) => {
      asked += 1;
      if (asked > 1) return live.apply(llm, a);
      await gate;
      throw new ProviderError('server', 'The live service failed.'); // a kind that rests a model: only the Stop's generation guard keeps it from resting this one
    };
    k.agent.tap();
    await until(() => asked === 1, 5000);
    const micBefore = micOpens(k);
    k.agent.stop();
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    assert.equal(k.agent.tap(), 'listening'); // waits for the stopped one to end
    release();
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening, 5000);
    assert.equal(resting(k), false);
  } finally {
    await k.done();
  }
});

// A protocol not running is annai's own state, not the provider's refusal (the user's pick of 2026-11-30, U161: only those rest): turned on again, the
// plugin's model answers the next tap at once, not 3 minutes later (plugin-life-fix1, item 3).
test("a tap's open that fails because the live model's protocol plugin isn't running rests nothing: the next tap opens a live session on it", async () => {
  const k = await liveKit([]);
  try {
    const llm = k.agent.live.c.llm;
    const live = llm.live;
    llm.live = async () => {
      llm.live = live; // once: then it is on again
      throw new ProviderError('type-missing', "Google Gemini's Live needs its plugin, which isn't running.");
    };
    k.agent.tap();
    const first = k.agent.live.tapping;
    await inTime(first, 'the tap\'s open never ended', 5000);
    assert.deepEqual([await first, resting(k)], ['failed', false]);
    k.agent.tap();
    await until(() => k.agent.live.state === 'open', 5000);
  } finally {
    await k.done();
  }
});

test("the provider's failure of an open still wanted rests the live model, as a failed call's does", async () => {
  const k = await liveKit([]);
  try {
    const llm = k.agent.live.c.llm;
    const live = llm.live;
    llm.live = async () => {
      llm.live = live; // once
      throw new ProviderError('server', 'The live service failed.');
    };
    k.agent.tap();
    const first = k.agent.live.tapping;
    await inTime(first, 'the tap\'s open never ended', 5000);
    assert.equal(await first, 'failed');
    assert.equal(resting(k), true);
  } finally {
    await k.done();
  }
});

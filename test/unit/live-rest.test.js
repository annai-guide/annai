// What rests the live model when a session can't open (open-reads-next's re-reviews, 2026-11-25): an open still wanted, as a failed call's does; not a
// connection that fails after the traveller's tap let it go (which, since tap-again-next, put the next tap's own session on a resting model).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, inTime } from './agent-kit.js';
import { liveKit } from './koe-live-kit.js';
import { ProviderError } from '../../src/core/llm/contract.js';

/** @param {any} k */
const resting = (k) => k.llm.bench.until('m-live') > Date.now();

test("a tap's open that a tap stopped, whose connection then fails at the provider, rests nothing: a tap after it opens its own live session", async () => {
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
      throw new ProviderError('unreachable', "annai couldn't open a live session with the stand-in.");
    };
    k.agent.tap();
    await until(() => asked === 1, 5000);
    assert.equal(k.agent.tap(), 'stopped');
    assert.equal(k.agent.tap(), 'listening'); // waits for the stopped one to end
    release();
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening, 5000);
    assert.equal(resting(k), false);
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

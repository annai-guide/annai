import { test } from 'node:test';
import assert from 'node:assert/strict';
import { El } from './screen-kit.js';

const { testPanel } = await import('../../src/ui/model-check.js');

const STUCK = "This browser didn't let annai play sound yet. Tap anywhere on the page, then try again.";

/** A live voice model's Test, tapped, its answer's audio played by a player that ends as `done` says; early: what it says while the sound still plays. @param {{ playedMs: number, stalled?: boolean }} done */
async function liveTest(done, sounds = true) {
  let end = (/** @type {any} */ _r) => {};
  const ended = new Promise((r) => { end = r; });
  let stopped = 0;
  /** @type {string[]} what came first: a live Koe asked to give way, or the Test */
  const order = [];
  const ctx = {
    voice: {
      platform: { player: { stream: () => ({ push() {}, end() {}, stop() {}, done: ended }) } },
      session() {},
      soundStopped: () => { stopped++; },
    },
    agent: { makeWay: () => { order.push('makeWay'); } },
    llm: { test: async (/** @type {string} */ _id, /** @type {any} */ o) => { order.push('test'); if (!sounds) throw new Error('The key was refused.'); o.onAudio(new Uint8Array(2), { rate: 24_000 }); return { ok: true, steps: [{ ok: true, detail: 'It answered.' }] }; } },
  };
  const panel = /** @type {InstanceType<typeof El>} */ (/** @type {unknown} */ (testPanel(ctx, 'm1', undefined, 'Test', true)));
  const tapped = panel.button('Test').on.click();
  await new Promise((r) => { setTimeout(r, 20); });
  const early = panel.textContent;
  end(done);
  await tapped;
  return { early, lines: panel.lines, stopped, order };
}

test("a live model's Test whose voice never sounded says so, and the sound is told as stopped, so a tap mends it", async () => {
  const { lines, stopped } = await liveTest({ playedMs: 0, stalled: true });
  assert.ok(lines.includes(STUCK), lines.join('\n'));
  assert.equal(lines.includes('Everything works.'), false);
  assert.equal(stopped, 1);
});

test("a live model's Test whose voice was heard says it works", async () => {
  const { early, lines, stopped, order } = await liveTest({ playedMs: 500 });
  assert.ok(early.includes('It answered.') && !early.includes('Everything works.'), `not before the sound has run: ${early}`);
  assert.ok(lines.includes('Everything works.'), lines.join('\n'));
  assert.equal(stopped, 0);
  assert.deepEqual(order, ['test', 'makeWay'], 'Koe, if she is talking live, gives way as its voice begins');
});

test("a live model's Test that is refused stops no live Koe: nothing of it is heard", async () => {
  const { order } = await liveTest({ playedMs: 0 }, false);
  assert.deepEqual(order, ['test']);
});

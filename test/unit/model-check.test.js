import { test } from 'node:test';
import assert from 'node:assert/strict';
import { El } from './screen-kit.js';

const { testPanel } = await import('../../src/ui/model-check.js');

const STUCK = "This browser didn't let annai play sound yet. Tap anywhere on the page, then try again.";

/** A live voice model's Test, tapped, its answer's audio played by a player that ends as `done` says. @param {{ playedMs: number, stalled?: boolean }} done */
async function liveTest(done) {
  let stopped = 0;
  const ctx = {
    voice: {
      platform: { player: { stream: () => ({ push() {}, end() {}, stop() {}, done: Promise.resolve(done) }) } },
      session() {},
      soundStopped: () => { stopped++; },
    },
    llm: { test: async (/** @type {string} */ _id, /** @type {any} */ o) => { o.onAudio(new Uint8Array(2), { rate: 24_000 }); return { ok: true, steps: [{ ok: true, detail: 'It answered.' }] }; } },
  };
  const panel = /** @type {InstanceType<typeof El>} */ (/** @type {unknown} */ (testPanel(ctx, 'm1', undefined, 'Test', true)));
  await panel.button('Test').on.click();
  return { lines: panel.lines, stopped };
}

test("a live model's Test whose voice never sounded says so, and the sound is told as stopped, so a tap mends it", async () => {
  const { lines, stopped } = await liveTest({ playedMs: 0, stalled: true });
  assert.ok(lines.includes(STUCK), lines.join('\n'));
  assert.equal(lines.includes('Everything works.'), false);
  assert.equal(stopped, 1);
});

test("a live model's Test whose voice was heard says it works", async () => {
  const { lines, stopped } = await liveTest({ playedMs: 500 });
  assert.ok(lines.includes('Everything works.'), lines.join('\n'));
  assert.equal(stopped, 0);
});

// The Stop in her context (tap-talks-next, fix round 6). The real-model check of 2026-12-18 found that after a Stop she went back to the stopped question at the traveller's next
// line: her model saw the earlier line with no answer after it, and the Stop's quiet record stayed out of her context. It now reads one annai line where the Stop happened.
// These read the log as each half's transcript does: one Shiori, Kokoro behind Koe, and Koe's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { modelTrace } from '../../src/core/llm/trace.js';
import { record, TALK_TAG, KOE_TAG } from '../../src/core/agent/log.js';
import { Transcript, STOP_LINE, STOPPED, CUT, linesOf } from '../../src/core/agent/transcript.js';

const SCOPE = 'trip-1';
const NONCE = 'n0nce42';
/** @type {['one' | 'kokoro' | 'koe', string][]} each reader and the tag of its own replies */
const READERS = [['one', TALK_TAG], ['kokoro', TALK_TAG], ['koe', KOE_TAG]];
const FIRST = 'Is the Bixby Bridge pullout open in the evening?';
const THIRD = 'Can you give me three words for a road trip playlist name?';

/** A log of the halves' own turns, as the loop writes them, read by one half. @param {'one' | 'kokoro' | 'koe'} half @param {string} tag */
function world(half, tag) {
  const store = createMemoryStore();
  const mine = half === 'koe' ? 'koe' : 'kokoro';
  const log = (/** @type {any} */ ev) => record(store, SCOPE, ev);
  return {
    typed: (/** @type {string} */ text) => log({ type: 'msg.user', actor: 'user', data: { wake: 'k1', split: true }, texts: [['text', text]] }),
    reply: async (/** @type {any[]} */ parts) => modelTrace(store, SCOPE).turn({ role: half === 'koe' ? 'koe' : 'main', level: 'off', answeredBy: 'A', attempts: [], usage: {}, cost: 0, tag, wake: 'w' }, '', '', parts),
    result: (/** @type {string} */ id, /** @type {string} */ content, cut = true) => log({ type: 'tool.result', actor: 'system', data: { id, name: 'web_search', ok: !cut, half: mine, cut, ms: 0, content } }),
    heard: (/** @type {string} */ text) => log({ type: 'heard', actor: 'user', data: { id: 'h1', half: 'koe', text } }),
    error: (/** @type {string} */ kind, /** @type {string} */ owner = mine, /** @type {any} */ more = {}) => log({ type: 'error', actor: 'system', data: { kind, wake: `w-${kind}`, half: owner, message: kind === 'stopped' ? STOPPED : 'x', quiet: true, ...more } }),
    end: () => log({ type: 'turn.end', actor: 'system', data: { wake: 'w', half: mine, handover: null } }),
    read: async () => Transcript.load(store, SCOPE, { half, nonce: NONCE }),
  };
}
/** What the model reads, line by line (linesOf), and where the Stop's line is in them. @param {Transcript} t */
const lines = (t) => linesOf(t.messages);
const stops = (/** @type {Transcript} */ t) => lines(t).filter((l) => l === STOP_LINE).length;
const call = { type: /** @type {const} */ ('tool_call'), id: 'c1', name: 'web_search', input: { query: 'Bixby Bridge' } };

for (const [half, tag] of READERS) {
  test(`${half}: a Stop that ended her work on a tool puts annai's line after the stopped result, once, and the next line follows it; nothing she owed comes back`, async () => {
    const w = world(half, tag);
    await w.typed(FIRST);
    await w.reply([call]);
    await w.result('c1', STOPPED);
    await w.error('stopped');
    const stopped = await w.read();
    assert.equal(stopped.unanswered, false, 'the Stop settles what came before it, as before');
    assert.equal(stops(stopped), 1);
    await w.typed(THIRD);
    const l = lines(await w.read());
    const at = l.indexOf(STOP_LINE);
    assert.ok(l[at - 1].includes(STOPPED), `after the stopped tool's result: ${JSON.stringify(l)}`);
    assert.ok(l[at + 1].includes('playlist'), `and before the next line: ${JSON.stringify(l)}`);
  });

  test(`${half}: a Stop while her model was still thinking (no tool ran) puts the line right after the line she had not answered`, async () => {
    const w = world(half, tag);
    await w.typed(FIRST);
    await w.error('stopped');
    await w.typed(THIRD);
    const t = await w.read();
    const l = lines(t);
    assert.equal(stops(t), 1);
    assert.ok(l[l.indexOf(STOP_LINE) - 1].includes('Bixby'), JSON.stringify(l));
    assert.ok(l[l.indexOf(STOP_LINE) + 1].includes('playlist'), JSON.stringify(l));
  });

  test(`${half}: no line after what is not a Stop: an open that let her go, an error, a record that she was told already, her own turn's end`, async () => {
    const w = world(half, tag);
    await w.typed(FIRST);
    await w.reply([call]);
    await w.result('c1', CUT);
    await w.error('left');
    await w.error('model');
    await w.error('answered');
    await w.end();
    await w.typed(THIRD);
    assert.equal(stops(await w.read()), 0);
  });
}

for (const half of /** @type {const} */ (['kokoro', 'one'])) {
  test(`${half}: a line that waited for its own turn as the Stop came (waits) follows the Stop's line, stays hers with the time it was sent, and is settled by that turn's answer or its failure`, async () => {
    for (const end of ['answered', 'failed']) {
      const w = world(half, TALK_TAG);
      await w.typed(FIRST);
      await w.reply([call]);
      await w.heard('And is there parking?'); // Koe's to answer, before the Stop: over with it
      const waits = await w.typed(THIRD);
      await w.result('c1', STOPPED);
      await w.error('stopped', undefined, { waits: waits.seq });
      const t = await w.read();
      const l = lines(t);
      const at = l.indexOf(STOP_LINE);
      assert.deepEqual([l[at - 3].includes(STOPPED), l[at - 1].includes('parking'), l[at + 1].includes('playlist'), stops(t), at + 2], [true, true, true, 1, l.length], JSON.stringify(l));
      assert.deepEqual([t.unanswered, t.sentAt], [true, waits.ts]);
      if (end === 'answered') await w.reply([{ type: 'text', text: 'Coast, fog, gold.' }]);
      else await w.error('model', undefined, { to: waits.seq + 2 });
      if (end === 'answered') await w.end();
      assert.equal((await w.read()).unanswered, false, end);
    }
  });
}

test("the other half's Stop is no line of mine: Kokoro reads none for Koe's stopped turn, Koe none for Kokoro's, and one Shiori's heard line Koe kept settles with no line", async () => {
  const kokoro = world('kokoro', TALK_TAG);
  await kokoro.typed(FIRST);
  await kokoro.error('stopped', 'koe');
  assert.equal(stops(await kokoro.read()), 0);
  const koe = world('koe', KOE_TAG);
  await koe.typed(FIRST);
  await koe.error('stopped', 'kokoro');
  assert.equal(stops(await koe.read()), 0);
  const one = world('one', TALK_TAG);
  await one.typed(FIRST);
  await one.error('stopped', 'koe');
  assert.equal(stops(await one.read()), 0);
});

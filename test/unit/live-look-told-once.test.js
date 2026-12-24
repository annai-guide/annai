// A question a live Koe looks up herself: her "Let me check." wakes Kokoro as any line of hers does, and his turn waits until she has told what she found, so he reads it told (halves.js #koeOwes, #hold). Started at
// once, he looked the same up and told it too: the traveller got it twice, 9 of 9 (real Gemini 3.8 Live with Sonnet 5.6, 2026-12-23). The goal: the user, 2026-11-29, "the koe-kokoro split sometimes produce rather
// redundant results". Whatever keeps her from telling it lets him go. Lines are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './agent-kit.js';
import { liveKit, soon, tone, got } from './koe-live-kit.js';
import { wait, words, silences } from './live-flight-kit.js';
import { clip, quiet, cat } from './voice-kit.js';
import { GATHER } from '../../src/core/agent/loop.js';
import { KOE_TELLS_S } from '../../src/core/agent/halves.js';

const ASK = 'Is the museum open?';
const ANSWER = 'The museum is open until five today.';
const LIST = { name: 'list', args: { path: '/trip/' } };
/** "Let me check." and a look-up; what she says after it comes by itself, as real Gemini's does. @param {any} [more] */
const looks = (more) => ({ heard: ASK, said: 'Let me check.', audio: tone(0.3), tool: LIST, endAt: 400, andThen: true, ...more });
/** @param {any} [more] */
const found = (more) => ({ said: ANSWER, audio: tone(0.5), delayMs: 1200, ...more });

/**
 * They have asked aloud, and "Let me check." is written. starts: when each of Kokoro's requests went out. @param {any[]} turns @param {(k: any, starts: number[]) => Promise<void>} fn
 * @param {{ secondMs?: number, ask?: (k: any) => unknown, before?: (k: any) => void, written?: number, car?: boolean }} [o] ask: how they ask, aloud if not given; car: her word is written as it ends (else her voice waits HOLD_MS first); written: how many of her lines are, as fn begins
 */
async function looking(turns, fn, { secondMs = 1000, ask, before = () => {}, written = 1, car = false } = {}) {
  /** @type {number[]} */
  const starts = [];
  const k = await liveKit(turns, { pace: 1, agent: { secondMs }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') starts.push(Date.now()); } });
  try {
    k.platform.streamSpeed = 1;
    if (car) k.voice.route = async () => 'car';
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    before(k);
    if (ask) await ask(k);
    else k.platform.mic.feed(cat(quiet(0.6), await clip('where-eat'), quiet(1)), 16_000);
    await soon(async () => (written ? (await words(k)).length === written : got(k, 'toolResponse').length > 0), 10_000);
    await fn(k, starts);
  } finally {
    await k.done();
  }
}
/** The user's lines of Kokoro's nth request. @param {any} k @param {number} [n] @returns {string} */
const read = (k, n = 0) => JSON.stringify(k.sent['model-0']?.[n]?.messages ?? null);
/** When she told it, by its entry. @param {any} k */
const toldAt = async (k) => (await k.events(['out.speak'])).find((/** @type {any} */ e) => e.data.text === ANSWER)?.ts;

for (const [when, turns] of /** @type {[string, any[]][]} */ ([
  ['a while after it', [looks(), found()]],
  ['while "Let me check." still plays', [looks({ audio: tone(1.2), endAt: 100 }), found({ delayMs: 50 })]],
  ['after a second look-up', [looks(), looks({ heard: undefined, said: 'Checking the recap.', delayMs: 300 }), found()]],
])) {
  test(`Koe looks it up herself, her answer coming ${when}: Kokoro starts once she has told it, and reads it`, () => looking(turns, async (k, starts) => {
    assert.ok(k.agent.kokoroWorking, 'he is woken by her word, as ever');
    await soon(async () => starts.length > 0, 15_000);
    assert.deepEqual((await words(k)).at(-1), ANSWER);
    assert.ok(starts[0] >= Number(await toldAt(k)), 'not before she has told it');
    assert.ok(read(k).includes(`[Koe said aloud] \\"${ANSWER}\\"`), read(k).slice(-900));
    assert.ok(starts[0] - Number(await toldAt(k)) < 5000, 'and at once then');
  }));
}

test('a typed question she looks up herself: the same', () => looking([looks({ heard: undefined }), found()], async (k, starts) => {
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
}, { ask: (/** @type {any} */ k) => k.agent.send(ASK) }));

test('they type while she looks it up, and her telling runs past a typed line\'s bound: he waits until she has told it', () => looking([looks(), found({ audio: tone(2), delayMs: 900 }), { said: 'Sure.', audio: tone(0.2) }], async (k, starts) => {
  assert.ok(k.agent.live.looksUp && !k.platform.streams[1], 'she has begun to tell nothing yet');
  await k.agent.send('Thanks.');
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
  assert.ok(read(k).includes('Thanks.'));
}, { secondMs: 250, car: true })); // SILENT_S is 2 s here, GATHER's cap 5 s, and she has told it about 3 s after they typed

test('her telling runs past the cap of every other wait: he still starts only once she has told it', () => {
  const secondMs = 100;
  const long = 1.4 * GATHER.most * secondMs / 1000;
  return looking([looks(), found({ audio: tone(long), delayMs: 300 })], async (k, starts) => {
    await soon(async () => starts.length > 0, 15_000);
    assert.ok(read(k).includes(ANSWER), `started ${starts[0]} before her ${long} s were told`);
  }, { secondMs });
});

test('her look-up never answers: he starts at KOE_TELLS_S', () => {
  const secondMs = 50;
  return looking([looks({ andThen: false })], async (k, starts) => {
    const said = (await k.events(['out.speak']))[0].ts;
    await soon(async () => starts.length > 0, 15_000);
    const waited = starts[0] - said;
    assert.ok(waited >= KOE_TELLS_S * secondMs - 60 && waited < KOE_TELLS_S * secondMs + 5000, `${waited} ms`);
  }, { secondMs, before: (/** @type {any} */ k) => { k.agent.live.c.koe.liveCall = () => new Promise(() => {}); } });
});

test('she says nothing after her look-up: he starts as that is known, and answers it', () => looking([looks({ andThen: false })], async (k, starts) => {
  await soon(async () => (await silences(k)).length === 1, 15_000);
  await soon(async () => starts.length > 0, 5000);
  assert.ok(read(k).includes(ASK));
}));

test('she passes the question on after her look-up: he starts at once', () => looking([looks(), { tool: { name: 'tell_kokoro', args: { text: ASK } }, delayMs: 2500, endAt: 100 }], async (k, starts) => {
  assert.equal((await k.events(['note'])).length, 0, 'her word is written first, so he waits');
  await soon(async () => (await k.events(['note'])).length === 1, 8000);
  await soon(async () => starts.length > 0, 5000);
  assert.ok(read(k).includes('[Koe asks]') || read(k).includes('[Koe notes]'), read(k).slice(-600));
}));

test('the page goes out of view in her look-up: he starts at once', () => looking([looks({ andThen: false })], async (k, starts) => {
  assert.equal(starts.length, 0);
  k.agent.hush('away');
  await soon(async () => starts.length > 0, 5000);
}));

test('the Stop in her look-up: he never starts', () => looking([looks(), found()], async (k, starts) => {
  k.agent.stop();
  await wait(2500);
  assert.equal(starts.length, 0);
}));

for (const [when, first, written] of /** @type {[string, any, number][]} */ ([['', {}, 1], [', "Let me check." still playing', { audio: tone(1.5) }, 0]])) test(`the link drops in her look-up${when} and comes back: the question goes in again, and he waits for her answer to it`, () => looking([looks({ andThen: false, ...first }), looks({ heard: undefined }), found()], async (k, starts) => {
  assert.equal((await words(k)).length, written);
  k.sockets.at(-1)?.close();
  await soon(async () => got(k, 'setup').length === 2, 10_000);
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
}, { written }));

test('a line she says with no look-up wakes him at once, as ever', () => looking([{ heard: ASK, said: 'It is.', audio: tone(0.3) }], async (k, starts) => {
  const said = (await k.events(['out.speak']))[0].ts;
  await soon(async () => starts.length > 0, 5000);
  assert.ok(starts[0] - said < 8000, `${starts[0] - said} ms`);
}));

test('a typed line she answers herself, her voice ending after a chat Koe\'s bound: he waits for it, as ever', () => looking([{ said: ANSWER, audio: tone(1.2) }], async (k, starts) => {
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
}, { secondMs: 250, ask: (/** @type {any} */ k) => k.agent.send(ASK) })); // KOE_FIRST_S is 0.9 s here, SILENT_S 2 s

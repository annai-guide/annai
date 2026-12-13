// A line the traveller sent to Koe's live voice that it never answered, its link lost for good: a card says so, "Your message wasn't answered. Send it again.",
// under the title of what happened to the live voice (the look of 2026-12-13, its R1 and its third hole; the user, 2026-11-21: "live voice does not work
// consistently", and 2026-11-29: "before we are out in the wild with maybe spotty internet"). The line stays in the conversation as it is; nothing is sent
// again or elsewhere. The first five fail on main; the last two pass there too (pins). Lines are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, tone, texts, soon, sleep } from './koe-live-kit.js';
import { ProviderError } from '../../src/core/llm/contract.js';

const drop = (/** @type {any} */ k) => k.server.close(1001, 'Connection lost.'); // a network kind: no model rests
const notes = (/** @type {any} */ k) => k.notices.map((/** @type {any} */ n) => [n.title, n.body]);
const spoken = async (/** @type {any} */ k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
const lines = async (/** @type {any} */ k) => (await k.events(['msg.user'])).map((/** @type {any} */ e) => e.data.text);
const BODY = "Your message wasn't answered. Send it again.";
const GONE = [["Koe's live voice was interrupted", BODY]];
const COULDNT = [["Koe's live voice couldn't start", BODY]];
const CHAT = { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Koe · Chat here.' } }, { name: 'sleep', input: {} }] } }] };
const LINE = 'Is the museum open?';

/**
 * The link is dead from now: each live connect waits until fail(), then fails as a dead link the phone counts as online does (unreachable, a link
 * kind: nothing rests, U161). asked(): the connects tried since. @param {any} k
 */
function dead(k) {
  const llm = k.agent.live.c.llm;
  let asked = 0;
  /** @type {() => void} */
  let fail = () => {};
  const gate = new Promise((_, rej) => { fail = () => rej(new ProviderError('unreachable', 'No link.')); });
  gate.catch(() => {});
  llm.live = async () => {
    asked += 1;
    await gate;
  };
  return { fail, asked: () => asked };
}
/** A typed line's session, answered and at rest, with no microphone. @param {any} [o] */
async function typed(o = {}) {
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.2) }], o);
  await k.voice.unlock();
  k.agent.send('Hello');
  await soon(async () => (await spoken(k)).length === 1, 5000);
  await until(() => k.agent.live.state === 'open' && !k.agent.live.busy, 5000);
  assert.equal(k.agent.live.listening, false, 'a typed line opens no microphone');
  return k;
}
/** That session drops, a line is typed while it connects again, and connecting again fails. @param {any} k */
async function typedInTheGap(k) {
  const d = dead(k);
  drop(k);
  await until(() => d.asked() === 1, 5000);
  const live = k.agent.live;
  const send = live.send.bind(live);
  let placed = false;
  live.send = async (/** @type {any[]} */ ...a) => {
    const r = await send(...a);
    placed = r;
    return r;
  };
  k.agent.send(LINE);
  await until(() => placed, 5000); // the session took it: it waits for the connection
  assert.deepEqual(await lines(k), ['Hello', LINE]);
  assert.deepEqual(notes(k), [], 'no card while it still connects');
  d.fail();
  await until(() => k.agent.live.state === 'closed', 5000);
  await idleAtOnce(k);
}

for (const [name, o] of /** @type {[string, any][]} */ ([['Kokoro sleeps', {}], ['Kokoro sleeps, Koe · Chat in Koe\'s list', { koe: { talk: CHAT } }]])) {
  test(`a line typed while a session with no microphone connects again, and connecting again fails (${name}): the card, once; the line stays in the conversation, and nothing else answers it`, async () => {
    const k = await typed(o);
    try {
      await typedInTheGap(k);
      assert.deepEqual(notes(k), GONE);
      assert.deepEqual(await lines(k), ['Hello', LINE], 'the line stays as written');
      assert.equal(texts(k).filter((t) => t.includes(LINE)).length, 0, 'it never reached a session');
      assert.deepEqual(await spoken(k), ['Sure.'], 'nothing rerouted: Koe · Chat says nothing');
    } finally {
      await k.done();
    }
  });
}

test('a typed line on a dead link with no session yet (a cold open): the card of a start that failed, with the same words; no session, the line kept', async () => {
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.2) }]);
  try {
    await k.voice.unlock();
    const d = dead(k);
    k.agent.send(LINE);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await soon(async () => notes(k).length > 0, 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), COULDNT);
    assert.equal(k.server.connections().length, 0);
    assert.deepEqual(await lines(k), [LINE]);
    assert.equal(k.agent.live.state, 'closed');
  } finally {
    await k.done();
  }
});

test('a typed line on a link that dies with its socket up: no answer, and the fresh session for it can\'t connect: the card', async () => {
  const k = await liveKit([{ silent: true }]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
    const d = dead(k); // nothing comes back in 8 of its seconds: a fresh connection gets the line, on the dead link
    await until(() => d.asked() === 1, 10_000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), GONE);
    assert.deepEqual(await lines(k), [LINE]);
  } finally {
    await k.done();
  }
});

test('a tapped session listening, a line typed, and the link dies before her answer: the card of the line, not "Tap to try again."', async () => {
  const k = await liveKit([{ said: 'It opens at nine.', audio: tone(0.2), delayMs: 100_000 }]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    k.agent.send(LINE);
    await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), GONE);
    assert.equal(k.platform.mic.isOpen(), false);
  } finally {
    await k.done();
  }
});

test('a line she answered, then the link drops and connecting again fails: no card (a pin)', async () => {
  const k = await typed();
  try {
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), []);
  } finally {
    await k.done();
  }
});

test('a cold open the provider refuses (its model rests) with Koe · Chat next: Koe · Chat answers the line, and no card of the line (a pin)', async () => {
  const k = await liveKit([], { koe: { talk: CHAT }, kokoro: [{ rules: [{ match: '.', reply: sleep }] }] });
  try {
    await k.voice.unlock();
    let asked = 0;
    k.agent.live.c.llm.live = async () => {
      asked += 1;
      throw new ProviderError('auth', 'The key was refused.');
    };
    k.agent.send(LINE);
    await soon(async () => (await spoken(k)).includes('Koe · Chat here.'), 10_000);
    await idleAtOnce(k);
    assert.equal(asked, 1, 'the live open was tried');
    assert.deepEqual(notes(k).filter(([, body]) => body === BODY), []);
  } finally {
    await k.done();
  }
});

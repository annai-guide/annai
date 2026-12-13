// A line the traveller sent to Koe's live voice that it never answered, its link lost for good: a card says so, "Koe didn't answer your message. If no answer
// comes, send it again.", under the title of what happened to the live voice (the look of 2026-12-13, its R1 and its third hole; the user, 2026-11-21: "live
// voice does not work consistently", and 2026-11-29: "before we are out in the wild with maybe spotty internet"). The line stays in the conversation as it is;
// nothing is sent again or elsewhere. LiveKoe marks the line when it is placed (send) and #gone reads the mark: her words or sound, a card (show) or a question
// (ask) of hers, and a close end it; a lookup of hers, her already_told (it never answers the user), or their own speech after the line, does not. Where Kokoro
// answers too, both cards show, and the words stay true.
// Of the first seven tests (the build's) five fail on main and two pass there too (pins); of those after "The final review's rounds", all but the one where Kokoro
// answers fail on the build's commit (c12d2ec46); the one with her already_told fails on fix round 1's (c6854cb45), and the one where the traveller opens another
// conversation is a pin (a close of any kind ends the mark). Lines are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, tone, texts, got, soon, say, sleep } from './koe-live-kit.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { createTrip } from '../../src/core/scopes.js';

const drop = (/** @type {any} */ k) => k.server.close(1001, 'Connection lost.'); // a network kind: no model rests
const notes = (/** @type {any} */ k) => k.notices.map((/** @type {any} */ n) => [n.title, n.body]);
const spoken = async (/** @type {any} */ k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
const lines = async (/** @type {any} */ k) => (await k.events(['msg.user'])).map((/** @type {any} */ e) => e.data.text);
const BODY = "Koe didn't answer your message. If no answer comes, send it again.";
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

// The final review's rounds (live-gone-next, fix round 1): the line is marked, not its wait, so the card shows for every shape of an unanswered line; then Halves' cold open (#live) and its tap's card.

/** The link is dead from now, but each connect waits for release(), and then makes the real one: a connect that ends well, late. @param {any} k */
function held(k) {
  const llm = k.agent.live.c.llm;
  const real = llm.live;
  let asked = 0;
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((resolve) => { release = () => resolve(undefined); });
  llm.live = async (/** @type {string} */ id, /** @type {any[]} */ ...rest) => {
    asked += 1;
    await gate;
    return real(id, ...rest);
  };
  return { release, asked: () => asked };
}
/** The next typed line is placed once send() says so (a session that connects again takes it into its queue). @param {any} k */
function placed(k) {
  const live = k.agent.live;
  const send = live.send.bind(live);
  const st = { done: false };
  live.send = async (/** @type {any[]} */ ...a) => {
    const r = await send(...a);
    st.done = r;
    return r;
  };
  return st;
}
/** Her first turn is a lookup alone: the call is answered, no words follow (the stand-in goes on only with andThen). */
const LOOKUP = { tool: { name: 'list', args: { path: '/trip/' } } };

for (const [name, tap] of /** @type {[string, boolean][]} */ ([['no microphone', false], ['the microphone listening', true]])) {
  test(`a line she answers with a lookup alone, no words yet, and the link drops and connecting again fails (${name}): the card of the line (a lookup is no answer)`, async () => {
    const k = await liveKit([LOOKUP]);
    try {
      await k.voice.unlock();
      if (tap) {
        k.agent.tap();
        await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
      }
      k.agent.send(LINE);
      await soon(async () => got(k, 'toolResponse').length > 0, 10_000);
      const d = dead(k);
      drop(k);
      await until(() => d.asked() === 1, 5000);
      d.fail();
      await until(() => k.agent.live.state === 'closed', 5000);
      await idleAtOnce(k);
      assert.deepEqual(notes(k), GONE);
    } finally {
      await k.done();
    }
  });
}

test('a line she meets only with a silent already_told (it never answers the user), and the link drops and connecting again fails: the card of the line', async () => {
  const k = await liveKit([{ tool: { name: 'already_told', args: {} } }]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await soon(async () => got(k, 'toolResponse').length > 0, 10_000);
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), GONE);
    assert.deepEqual(await spoken(k), [], 'nothing was said to the line');
  } finally {
    await k.done();
  }
});

test('a line, then an urgent note goes in before her answer, and the link drops and connecting again fails: the card of the line (the note is not its answer)', async () => {
  const k = await liveKit([{ silent: true }]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
    k.agent.live.note('Sunset is in 30 minutes.', 'immediate');
    await until(() => texts(k).some((t) => t.includes('Sunset')), 5000);
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), GONE);
  } finally {
    await k.done();
  }
});

test('a line, then they speak before her answer, and the link dies: the card of the line, whose answer never came (their speech is not it), not "Tap to try again."', async () => {
  const k = await liveKit([{ said: 'It opens at nine.', audio: tone(0.2), delayMs: 100_000 }]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    k.agent.send(LINE);
    await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
    await say(k, 'where-eat');
    await soon(async () => (await k.events(['live.turn'])).length >= 1, 8000);
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), GONE);
  } finally {
    await k.done();
  }
});

/** A note goes in, nothing comes back, and the fresh session that is to get it again connects on a dead link: the line is typed while it does. @param {any} k */
async function typedInFreshConnect(k) {
  await k.voice.unlock();
  k.agent.live.note('Sunset is in 30 minutes.', 'append');
  await until(() => texts(k).some((t) => t.includes('Sunset')), 5000);
  const d = dead(k); // nothing back in 8 of its seconds: a fresh connection gets the note again
  await until(() => d.asked() === 1, 10_000);
  const p = placed(k);
  k.agent.send(LINE);
  await until(() => p.done, 5000);
  d.fail();
  await until(() => k.agent.live.state === 'closed', 5000);
  await idleAtOnce(k);
}

test('a line typed while a silent session\'s fresh connection is made on a dead link (no microphone): the card of the line, not the note\'s wait', async () => {
  const k = await liveKit([{ silent: true }]);
  try {
    await typedInFreshConnect(k);
    assert.deepEqual(notes(k), GONE);
    assert.deepEqual(await lines(k), [LINE]);
  } finally {
    await k.done();
  }
});

test('a line typed while a silent session\'s fresh connection is made on a dead link (the microphone listening): the card of the line, not "Tap to try again."', async () => {
  const k = await liveKit([{ silent: true }]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    await typedInFreshConnect(k);
    assert.deepEqual(notes(k), GONE);
  } finally {
    await k.done();
  }
});

test('a line, silence, a fresh session that connects while an urgent note goes in (the line goes back to wait), then the link dies: the card of the line', async () => {
  const k = await liveKit([{ silent: true }]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
    const h = held(k); // nothing back in 8 of its seconds: a fresh connection gets the line again
    await until(() => h.asked() === 1, 10_000);
    k.agent.live.note('Sunset is in 30 minutes.', 'immediate'); // it is the input now: the line waits behind it (#silent)
    h.release();
    await until(() => texts(k).filter((t) => t.includes('Sunset')).length > 0, 10_000);
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), GONE);
  } finally {
    await k.done();
  }
});

// Where Kokoro answers too (her model is reachable though Koe's live socket is not), the card's words stay true: Koe didn't answer.
const KOKORO = [{ rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Kokoro here.' } }, { name: 'sleep', input: {} }] } }] }];

test('a cold open on a dead link where Kokoro answers the line: both show, and the card says only that Koe did not answer', async () => {
  const k = await liveKit([], { kokoro: KOKORO });
  try {
    await k.voice.unlock();
    const d = dead(k);
    k.agent.send(LINE);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await soon(async () => (await spoken(k)).includes('Kokoro here.') || JSON.stringify(notes(k)).includes('Kokoro here.'), 10_000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k).filter(([, body]) => body === BODY), COULDNT);
    assert.ok(JSON.stringify(await k.events(['out.speak', 'out.show'])).includes('Kokoro here.') || JSON.stringify(notes(k)).includes('Kokoro here.'), 'her answer is there too');
  } finally {
    await k.done();
  }
});

/** The provider refuses live's open, whichever model: each rests. @param {any} k */
const refuseAll = (k) => {
  k.llm.live = async () => { throw new ProviderError('server', 'The live service refused the session.'); };
};

test("two live models, both refused on a cold open, Koe · Chat next: Koe · Chat answers the line, and no card says it wasn't answered", async () => {
  const k = await liveKit([], { live: { second: true }, koe: { talk: CHAT } });
  try {
    await k.voice.unlock();
    refuseAll(k);
    k.agent.send(LINE);
    await soon(async () => (await spoken(k)).includes('Koe · Chat here.'), 10_000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k).filter(([, body]) => body === BODY), []);
  } finally {
    await k.done();
  }
});

test('a tap and a typed line failing in one open on a dead link: one card, the line\'s', async () => {
  const k = await liveKit([]);
  try {
    await k.voice.unlock();
    const d = dead(k);
    k.agent.tap();
    await until(() => d.asked() === 1, 5000);
    const live = k.agent.live;
    const send = live.send.bind(live);
    let entered = false;
    live.send = (/** @type {any[]} */ ...a) => { entered = true; return send(...a); };
    k.agent.send(LINE);
    await until(() => entered, 5000); // send() has begun: the line joins the open that is connecting
    d.fail();
    await soon(async () => notes(k).length > 0, 5000);
    await new Promise((r) => setTimeout(r, 300));
    await idleAtOnce(k);
    assert.deepEqual(notes(k), COULDNT);
    assert.equal(d.asked(), 1, 'one open for both');
  } finally {
    await k.done();
  }
});

test("a typed line's open fails and another open begins before Halves has read the failure again (a reminder's open): the card still says it", async () => {
  const k = await liveKit([]);
  try {
    await k.voice.unlock();
    const d = dead(k);
    const refresh = k.voice.refresh.bind(k.voice);
    let again = false;
    k.voice.refresh = async (/** @type {any[]} */ ...a) => {
      if (!again && d.asked() === 1) { // the first open has failed: Halves reads Koe's way again, and an open begins meanwhile (a start sets the failure flag over)
        again = true;
        k.agent.live.open('reminder').catch(() => {});
      }
      return refresh(...a);
    };
    k.agent.send(LINE);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await soon(async () => notes(k).length > 0, 5000);
    await idleAtOnce(k);
    assert.ok(again, 'an open began during the read');
    assert.deepEqual(notes(k).filter(([, body]) => body === BODY), COULDNT);
  } finally {
    await k.done();
  }
});

test("a typed line's open fails and Koe's live voice is off by the time Halves reads its way again: Shiori answers as one, and no card says Koe didn't", async () => {
  const k = await liveKit([], { kokoro: KOKORO });
  try {
    await k.voice.unlock();
    const d = dead(k);
    const refresh = k.voice.refresh.bind(k.voice);
    let off = false;
    k.voice.refresh = async (/** @type {any[]} */ ...a) => {
      if (!off && d.asked() === 1) {
        off = true;
        await updateAppSettings(k.ws, { voice: { mode: 'off' } });
      }
      return refresh(...a);
    };
    k.agent.send(LINE);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await soon(async () => off, 5000);
    await soon(async () => (await spoken(k)).includes('Kokoro here.'), 10_000); // Shiori answered
    await idleAtOnce(k);
    assert.equal(k.agent.koeState, 'off', 'Koe is off by then');
    assert.deepEqual(notes(k).filter(([, body]) => body === BODY), []);
  } finally {
    await k.done();
  }
});

test('a line she never answered, then another conversation is opened and the link drops there: no card of the line in it (a close ends the mark)', async () => {
  const k = await liveKit([{ silent: true }]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
    await k.agent.open(await createTrip(k.ws, { title: 'Other' }));
    await idleAtOnce(k);
    assert.deepEqual(notes(k), [], 'no card for opening another conversation');
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), [["Koe's live voice was interrupted", 'Tap to try again.']], "the tap's own card, not the other conversation's line");
  } finally {
    await k.done();
  }
});

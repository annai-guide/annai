// A line the traveller sent into Koe's live voice (typed, a photo, a tapped choice, a heard line they claimed for Shiori, a hand-over) while the session then ends for good:
// a card says "If no answer comes, send your message again." under the title of what happened to the live voice (the user, 2026-11-21: "live voice does not work
// consistently", and 2026-11-29: "before we are out in the wild with maybe spotty internet"). The line stays in the conversation as it is; nothing sends it again, and another half
// is given the answer only where the live model rests with her answer cut, or after nothing back twice (Halves' hand-on). The card is for a line she hasn't
// answered whole, by the one list of what goes in again after a drop (LiveKoe's #notes), as at the page's close (live-away-card.test.js): a lookup alone and her already_told leave the
// line there, and it gets the card; her answer, a card of hers (show) and an urgent note she says aloud take it out, and it gets none.
// Which card shows is decided by what the page knows (the microphone, a line of theirs, whether the model rests), not by why the session ended, with the one exception that a close read as "not found" gives no "Tap to try again." (the second design check, 2026-12-14, its Rule B): "Tap to try again." where the microphone is listening
// or starting (annai has asked the phone for it) and the model does not rest, so a tap asks for that live voice again (it opens unless a dead link or a refusal stops it, today's spend is at its cap, or a change in Settings left no live model to open), whether or not a line went in (their own speech is pinned in this case only:
// the card is then "Tap to try again." whatever the list holds; no test has them speak with no microphone listening); else the line's card where a line of theirs is in the list, and none where none is.
// A model that rests (a refused key, a server or rate close whose one try fails, a link drop whose one try the provider refuses, nothing back twice) never gets "Tap to try again.":
// a tap would go to Koe's next model and could stop an answer handed on. A tap whose open fails on a dead link gets U161's "Koe's live voice couldn't start. Tap to try again.", and, with Koe
// still live, a line sent into that open also gets its own card, since that open failed for it. Where Kokoro answers too, both cards show, and the words stay true.
// The session ends for good in four ways that give a card (all but the first rest the model): the link is lost and connecting again fails (or the drop's tries run out); the provider ends it (a refused key, or a server or rate close
// whose one try fails); the one try of a link drop is refused in the key's words; or the model gives nothing back twice. Each is pinned here with no microphone
// and with the microphone listening (the microphone still starting: for the link's loss, "Tap to try again.", and for a refused key, none). A close read as "not found" gives no "Tap to try again." (live.js #closed), because Gemini closes an idle session that way (a 1008 whose words name no key and no limit),
// 120 s after her last turn ended, with nothing lost: pinned with Gemini's idle words under a listening microphone; a line she never answered gets its card there too, pinned with "not found" words and no microphone
// (live-idle-close.test.js has the close's other effects: no rest, and the next input answered live).
// No card shows either where something else answers the line (Koe · Chat after a refused open, Shiori when Koe's live voice is off) or where a close let go of it (another conversation opened):
// those tests pin it. Lines are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, tone, texts, got, soon, say, sleep, ARRIVING } from './koe-live-kit.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { createLlm } from '../../src/core/llm/service.js';
import { setKey } from '../../src/core/llm/config.js';
import { Registry } from '../../src/core/registry.js';
import { PluginHost } from '../../src/core/plugins.js';
import { activate as geminiLive } from '../../plugins-official/gemini-live/index.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { createTrip } from '../../src/core/scopes.js';
import { GATHER } from '../../src/core/agent/loop.js';

const drop = (/** @type {any} */ k) => k.server.close(1001, 'Connection lost.'); // a network kind: no model rests
const notes = (/** @type {any} */ k) => k.notices.map((/** @type {any} */ n) => [n.title, n.body]);
const spoken = async (/** @type {any} */ k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
const lines = async (/** @type {any} */ k) => (await k.events(['msg.user'])).map((/** @type {any} */ e) => e.data.text);
const BODY = 'If no answer comes, send your message again.';
const GONE = [["Koe's live voice was interrupted", BODY]];
const TAP = [["Koe's live voice was interrupted", 'Tap to try again.']]; // the microphone listening or starting, and nothing resting: the same card whether or not a line went in
const RESTING = ['Live is resting; Koe · Chat is answering', undefined]; // Halves' note that a model rests and Koe · Chat answers
/** Keep my music playing: a session annai opens by itself (a note's) opens no microphone (spec 10.1). @param {any} k */
const keep = async (k) => { await updateAppSettings(k.ws, { voice: { keepMusic: true } }); await k.voice.refresh(); };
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

test('a tapped session listening, a line typed, and the link dies before her answer: "Tap to try again." (the microphone listening decides the words)', async () => {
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
    assert.deepEqual(notes(k), TAP);
    assert.equal(k.platform.mic.isOpen(), false);
  } finally {
    await k.done();
  }
});

test('a line she answered, then the link drops and connecting again fails before the session closes: no card (nothing of theirs is unanswered)', async () => {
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
    assert.equal(k.llm.bench.until('m-live') > Date.now(), true, 'the refused open rests the model');
    assert.deepEqual(notes(k).filter(([, body]) => body === BODY), []);
  } finally {
    await k.done();
  }
});

// The line is marked, not its wait, so the card shows for every shape of a lost session a line went into; then Halves' cold open (#live) and its tap's card.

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
  test(`a line she answers with a lookup alone, no words yet, and the link drops and connecting again fails (${name}): ${tap ? '"Tap to try again."' : 'the card of the line'}`, async () => {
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
      assert.deepEqual(notes(k), tap ? TAP : GONE);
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

test('a line, then an urgent note goes in before her answer, and the link drops and connecting again fails: the card of the line (Keep my music playing: the note opens no microphone)', async () => {
  const k = await liveKit([{ silent: true }]);
  try {
    await k.voice.unlock();
    await keep(k); // else the urgent note opens the microphone, and the card is its "Tap to try again."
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

test('a line, then they speak before her answer, and the link dies with the microphone listening: "Tap to try again." (their speech does not change the words)', async () => {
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
    assert.deepEqual(notes(k), TAP);
  } finally {
    await k.done();
  }
});

/** A note goes in, nothing comes back, and the fresh session that is to get it again connects on a dead link: the line is typed while it does. @param {any} k */
async function typedInFreshConnect(k, quietly = false) {
  await k.voice.unlock();
  if (quietly) await keep(k);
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
    await typedInFreshConnect(k, true);
    assert.deepEqual(notes(k), GONE);
    assert.deepEqual(await lines(k), [LINE]);
  } finally {
    await k.done();
  }
});

test('a line typed while a silent session\'s fresh connection is made on a dead link (the microphone listening): "Tap to try again."', async () => {
  const k = await liveKit([{ silent: true }]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    await typedInFreshConnect(k);
    assert.deepEqual(notes(k), TAP);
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

// Where Kokoro answers too (her model is reachable though Koe's live socket is not), the card's words stay true: "If no answer comes" claims nothing of hers.
const KOKORO = [{ rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Kokoro here.' } }, { name: 'sleep', input: {} }] } }] }];

test('a cold open on a dead link where Kokoro answers the line: both show, and the card claims nothing of her answer', async () => {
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

test("two live models, both refused on a cold open, Koe · Chat next: Koe · Chat answers the line, and no card of the line", async () => {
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

test('a tap and a typed line failing in one open on a dead link: both cards, the tap\'s ("Tap to try again.", the user\'s pick U161) and the line\'s', async () => {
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
    assert.deepEqual([...notes(k)].sort(), [COULDNT[0], ["Koe's live voice couldn't start", 'Tap to try again.']].sort(), 'each says what it needs: the tap to tap, the line to send it again');
    assert.equal(d.asked(), 1, 'one open for both');
  } finally {
    await k.done();
  }
});

/**
 * Two live models: the first refuses the open (it rests), each connect to it waiting for release(); the next is the stand-in's, or a dead link (dead2: it hangs
 * until fail2()). seen: the models asked, in order. @param {any} k @param {{ held?: boolean, dead2?: boolean }} [o]
 */
function refusedFirst(k, { held = false, dead2 = false } = {}) {
  const real = k.llm.live;
  /** @type {string[]} */
  const seen = [];
  /** @type {() => void} */
  let release = () => {};
  const gate = held ? new Promise((r) => { release = () => r(undefined); }) : null;
  /** @type {() => void} */
  let fail2 = () => {};
  const gate2 = new Promise((_, rej) => { fail2 = () => rej(new ProviderError('unreachable', 'No link.')); });
  gate2.catch(() => {});
  k.llm.live = async (/** @type {string} */ id, /** @type {any[]} */ ...rest) => {
    seen.push(id);
    if (id === 'm-live') {
      await gate;
      throw new ProviderError('server', 'The live service refused the session.');
    }
    if (dead2) await gate2;
    return real(id, ...rest);
  };
  return { seen, release, fail2 };
}
/** It joins the open under way once the session's send() (or wake()) has begun. @param {any} k @param {'send' | 'wake'} [how] */
function joined(k, how = 'send') {
  const live = k.agent.live;
  const fn = live[how].bind(live);
  let entered = false;
  live[how] = (/** @type {any[]} */ ...a) => { entered = true; return fn(...a); };
  return () => entered;
}
const TAPS = ["Koe's live voice couldn't start", 'Tap to try again.'];
/** How long a card that must not come is waited for: it would come within the tap's two reads once the open ends (in memory, milliseconds), so this is slack for a loaded host, not a measure. */
const ABSENT_MS = 300;

// A tap and another input share an open the first live model refuses, and Koe's next live model takes that input: the tap's card waits for that open to end (it was the
// Deferred entry "A failed tap's card can show while Koe's next live model answers", removed with this change; what is left is in the "A tap" bullet of the known limitation on a
// line the link, the provider or the model loses, docs/limitations.md): up, no card; failed, both cards, and the tap asks no model again.
for (const [name, how, input] of /** @type {[string, 'send' | 'wake', (k: any) => unknown][]} */ ([['a typed line', 'send', (k) => k.agent.send(LINE)], ['a reminder', 'wake', (k) => k.agent.wake({ kind: 'trigger', text: 'something fired' })]])) {
  test(`a tap's open the first live model refuses, ${name} sent into it while it connects, and the next live model answers: no card (the tap's "couldn't start" never shows over her answer)`, async () => {
    const k = await liveKit([{ said: 'It opens at nine.', audio: tone(0.2) }], { live: { second: true } });
    try {
      await k.voice.unlock();
      const m = refusedFirst(k, { held: true });
      k.agent.tap();
      await until(() => m.seen.length === 1, 5000);
      const entered = joined(k, how);
      input(k);
      await until(entered, 5000);
      await new Promise((r) => setTimeout(r, 50)); // slack: send() joins the open in the tick it is called (entered); this is margin before the open is released
      m.release();
      await soon(async () => (await spoken(k)).includes('It opens at nine.'), 10_000);
      await new Promise((r) => setTimeout(r, ABSENT_MS));
      await idleAtOnce(k);
      assert.deepEqual(notes(k), []);
      assert.deepEqual(m.seen, ['m-live', 'm-live2'], 'the next model, once');
    } finally {
      await k.done();
    }
  });
}

test("a tap's open the first live model refuses, and the line's open on the next model is up before Halves has read Koe's way again for the tap: no card", async () => {
  const k = await liveKit([{ said: 'It opens at nine.', audio: tone(0.2) }], { live: { second: true } });
  try {
    await k.voice.unlock();
    const m = refusedFirst(k, { held: true });
    const refresh = k.voice.refresh.bind(k.voice);
    let held = false;
    k.voice.refresh = async (/** @type {any[]} */ ...a) => {
      if (!held && String(new Error().stack).includes('liveTapFailed')) { // the tap's read of Koe's way waits until the line's session is up
        held = true;
        await until(() => k.agent.live.state === 'open', 5000);
      }
      return refresh(...a);
    };
    k.agent.tap();
    await until(() => m.seen.length === 1, 5000);
    const entered = joined(k);
    k.agent.send(LINE);
    await until(entered, 5000);
    m.release();
    await soon(async () => (await spoken(k)).includes('It opens at nine.'), 10_000);
    await new Promise((r) => setTimeout(r, ABSENT_MS));
    await idleAtOnce(k);
    assert.ok(held, 'the tap read its way after the session was up');
    assert.deepEqual(notes(k), []);
    assert.deepEqual(m.seen, ['m-live', 'm-live2']);
  } finally {
    await k.done();
  }
});

// The line's open came up while the tap waited for it, and the page went out of view before the tap's second read of Koe's way finished: the session is closed again by then, but the
// tap's card is still not shown (what the awaited open returned decides, not the session's state at the read). The line gets its own card at that close, and that is all.
test("a tap's open the first live model refuses, the line's open on the next model comes up while the tap waits for it, and the page goes out of view before the tap's second read ends: the line's card only, never the tap's", async () => {
  const k = await liveKit([{ said: 'It opens at nine.', audio: tone(0.2), delayMs: 100_000 }], { live: { second: true } });
  try {
    await k.voice.unlock();
    const m = refusedFirst(k, { held: true });
    const refresh = k.voice.refresh.bind(k.voice);
    let reads = 0;
    // What the hook sees is recorded and asserted below, in the test body: a throw here would run in Halves' own call chain (its .catch takes it), and fail the test on something else.
    let underWay = false;
    let stateAtSecond = '';
    k.voice.refresh = async (/** @type {any[]} */ ...a) => {
      if (String(new Error().stack).includes('liveTapFailed')) {
        reads += 1;
        if (reads === 1) underWay = await until(() => k.agent.live.opening, 5000).then(() => true, () => false); // the line's open is under way when the tap looks (it waits for that open)
        if (reads === 2) { // after that open came up: the page goes out of view during the tap's second read
          stateAtSecond = k.agent.live.state;
          /** @type {any} */ (globalThis).document = { visibilityState: 'hidden' };
          k.agent.hush('away');
        }
      }
      return refresh(...a);
    };
    k.agent.tap();
    await until(() => m.seen.length === 1, 5000);
    m.release(); // the tap's open is refused: Halves' follow-up begins
    await until(() => reads === 1, 5000);
    const sending = k.agent.send(LINE);
    await soon(async () => reads === 2, 10_000);
    await Promise.resolve(sending).catch(() => false);
    await until(() => k.agent.live.state === 'closed', 5000);
    await new Promise((r) => setTimeout(r, ABSENT_MS));
    await idleAtOnce(k);
    assert.ok(underWay, "the line's open was under way when the tap looked");
    assert.equal(stateAtSecond, 'open', "the line's session came up before the tap's second read");
    assert.deepEqual(notes(k), GONE, "the line's card at the page's close, and no tap card after it");
    assert.deepEqual(m.seen, ['m-live', 'm-live2']);
  } finally {
    delete /** @type {any} */ (globalThis).document;
    await k.done();
  }
});

test('a tap and a typed line called back to back, the first live model refusing at once, and the next answering the line: no card', async () => {
  const k = await liveKit([{ said: 'It opens at nine.', audio: tone(0.2) }], { live: { second: true } });
  try {
    await k.voice.unlock();
    const m = refusedFirst(k);
    k.agent.tap();
    k.agent.send(LINE);
    await soon(async () => (await spoken(k)).includes('It opens at nine.'), 10_000);
    await new Promise((r) => setTimeout(r, ABSENT_MS));
    await idleAtOnce(k);
    assert.deepEqual(notes(k), []);
    assert.equal(texts(k).filter((t) => t.includes(LINE)).length, 1, 'the next model has the line');
    assert.deepEqual(m.seen, ['m-live', 'm-live2']);
  } finally {
    await k.done();
  }
});

test("a tap and a typed line share an open the first live model refuses, and the next is a dead link: both cards, the tap's and the line's, and the dead one is asked once (a pin)", async () => {
  const k = await liveKit([{ said: 'It opens at nine.', audio: tone(0.2) }], { live: { second: true } });
  try {
    await k.voice.unlock();
    const m = refusedFirst(k, { held: true, dead2: true });
    k.agent.tap();
    await until(() => m.seen.length === 1, 5000);
    const entered = joined(k);
    k.agent.send(LINE);
    await until(entered, 5000);
    await new Promise((r) => setTimeout(r, 50)); // slack, as above
    m.release();
    await until(() => m.seen.includes('m-live2'), 5000);
    await new Promise((r) => setTimeout(r, 100)); // slack: the next model's connect is under way (m.seen has it) before it is made to hang up
    m.fail2();
    await soon(async () => notes(k).length === 2, 10_000);
    await new Promise((r) => setTimeout(r, ABSENT_MS));
    await idleAtOnce(k);
    assert.deepEqual([...notes(k)].sort(), [COULDNT[0], TAPS].sort(), 'the tap to tap, the line to send it again');
    assert.deepEqual(m.seen, ['m-live', 'm-live2'], 'the tap never asks the dead one again');
    assert.equal(k.agent.koeState, 'live');
  } finally {
    await k.done();
  }
});

// The tap's follow-up reads Koe's way again after its open failed; another conversation opened meanwhile is not the tap's: nothing starts there (no microphone opens with no tap).
test("a tap's open fails, and another conversation is opened while Halves reads Koe's way again: no tap follows into it (no microphone opens)", async () => {
  const k = await liveKit([], { live: { second: true } });
  try {
    await k.voice.unlock();
    const real = /** @type {any} */ (k.llm.live);
    k.llm.live = async (/** @type {string} */ id, /** @type {any[]} */ ...rest) => {
      if (id === 'm-live') throw new ProviderError('server', 'The live service refused the session.');
      return real(id, ...rest);
    };
    const refresh = k.voice.refresh.bind(k.voice);
    let switched = false;
    k.voice.refresh = async (/** @type {any[]} */ ...a) => {
      if (!switched && String(new Error().stack).includes('liveTapFailed')) {
        switched = true;
        await k.agent.open(await createTrip(k.ws, { title: 'Other' }));
      }
      return refresh(...a);
    };
    k.agent.tap();
    await until(() => switched, 5000);
    await new Promise((r) => setTimeout(r, 500)); // a microphone a wrongly started tap would open comes within its follow-up (a read, then an open: milliseconds); this is slack for a loaded host
    await idleAtOnce(k);
    assert.equal(k.platform.mic.isOpen(), false, 'no microphone opens in the conversation the tap was not made in');
    assert.equal(k.agent.live.state, 'closed');
    assert.deepEqual(notes(k), [], "and no tap card, the tap's conversation being gone");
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

test("a typed line's open fails and Koe's live voice is off by the time Halves reads its way again: Shiori answers as one, and no card of the line", async () => {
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

test('a line she never answered, then another conversation is opened, a note opens a session there with no microphone, and the link drops: no card (a close lets go of the line; a pin)', async () => {
  const k = await liveKit([{ silent: true }, { said: 'Sunset is soon.', audio: tone(0.2), delayMs: 100_000 }]);
  try {
    await k.voice.unlock();
    await keep(k); // the note's session opens no microphone: only a line that outlived the close could show a card
    k.agent.send(LINE);
    await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
    await idleAtOnce(k); // Kokoro is done with the line: one still at it as the other opens says so, with a card of its own
    await k.agent.open(await createTrip(k.ws, { title: 'Other' }));
    await idleAtOnce(k);
    assert.deepEqual(notes(k), [], 'no card for opening another conversation');
    k.agent.live.note('Sunset is in 30 minutes.', 'append');
    await until(() => texts(k).some((t) => t.includes('Sunset')), 5000);
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), [], "no card: no line of theirs went into this session, and no microphone listened");
  } finally {
    await k.done();
  }
});

// No provider says which input a reply answers: once she speaks, all the session has counts as answered, so the line goes in no second time and gets no card (the page's close has the same: live-away-card.test.js).
test('the line gets nothing back, an urgent note she says aloud, then the link dies, no microphone listening: no card (her words count for all she had)', async () => {
  const k = await liveKit([{ silent: true }, { said: 'Sunset is in thirty minutes.', audio: tone(0.3) }]);
  try {
    await k.voice.unlock();
    await keep(k);
    k.agent.send(LINE);
    await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
    k.agent.live.note('Sunset is in 30 minutes.', 'immediate');
    await soon(async () => (await spoken(k)).length > 0, 8000);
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

test('the line goes back behind an urgent note she answers aloud, goes in again, and the link dies before her answer to it: the card', async () => {
  const k = await liveKit([{ silent: true }], { server: { onText: { match: /Sunset/, turn: { said: 'Sunset is soon.', audio: tone(0.2) } } } });
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
    const h = held(k);
    await until(() => h.asked() === 1, 10_000);
    k.agent.live.note('Sunset is in 30 minutes.', 'immediate');
    h.release();
    await soon(async () => (await spoken(k)).includes('Sunset is soon.'), 10_000);
    await soon(async () => texts(k).filter((t) => t.includes(LINE)).length >= 2, 10_000); // the line went in again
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

test('a line she answers with a card alone (show), then the link dies, no microphone: no card (her card is the answer)', async () => {
  const k = await liveKit([{ tool: { name: 'show', args: { card: { title: 'The museum', text: 'It opens at ten.' } } } }]);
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
    assert.deepEqual(notes(k), []);
  } finally {
    await k.done();
  }
});

for (const [code, reason, as] of /** @type {const} */ ([[1008, 'API key not valid. Please pass a valid API key.', '1008 and "API key not valid" (read as a refused key)'], [1007, 'User location is not supported for the API use.', '1007 and "User location is not supported" (a country it does not serve)']])) for (const [name, tap] of /** @type {[string, boolean][]} */ ([['no microphone', false], ['the microphone listening', true]])) {
  test(`a line in a session the provider closes with ${as}, ${name}: no try is made, the model rests, and the card of the line, never "Tap to try again." (a tap would not reach a model that rests)`, async () => {
    const k = await liveKit([{ silent: true }]);
    try {
      await k.voice.unlock();
      if (tap) {
        k.agent.tap();
        await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
      }
      k.agent.send(LINE);
      await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
      const d = dead(k);
      k.server.close(code, reason);
      await until(() => k.agent.live.state === 'closed', 5000);
      await idleAtOnce(k);
      assert.equal(d.asked(), 0, 'no try is made');
      assert.equal(k.llm.bench.until('m-live') > Date.now(), true, 'the refusal rests the model');
      // Kokoro takes the line once she is down; scripted to sleep, he brings a card of his own where that comes after it (a loaded host): not what this is about.
      assert.deepEqual(notes(k).filter(([title]) => title !== "Shiori didn't answer"), GONE);
    } finally {
      await k.done();
    }
  });
}

for (const [name, tap] of /** @type {[string, boolean][]} */ ([['no microphone', false], ['the microphone listening', true]])) {
  test(`a line, then two silent sessions in a row, ${name}: the model rests, and the card of the line, never "Tap to try again." (a session that was up gave nothing back twice)`, async () => {
    const k = await liveKit([{ silent: true }, { silent: true }]);
    try {
      await k.voice.unlock();
      if (tap) {
        k.agent.tap();
        await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
      }
      k.agent.send(LINE);
      await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
      await until(() => k.agent.live.state === 'closed', 60_000);
      await idleAtOnce(k);
      assert.equal(k.llm.bench.until('m-live') > Date.now(), true, 'the model rests (#silent benches it)');
      assert.deepEqual(notes(k).filter(([, body]) => body === BODY || body === TAP[0][1]), GONE);
    } finally {
      await k.done();
    }
  });
}

// The model rests where the provider ends a session that was up with a refusal: a tap then goes to Koe's next model, so "Tap to try again." is never the card.
const FINISH = { rules: [{ match: 'the live session dropped', reply: { toolCalls: [{ name: 'speak', input: { text: 'Sorry, we got cut off: it has a view south.' } }, { name: 'sleep', input: {} }] } }, { match: '.', reply: sleep }] };
for (const [name, reason] of /** @type {[string, string][]} */ ([['a server error', 'Internal error encountered.'], ['a rate limit', 'Resource exhausted: quota exceeded.']])) {
  for (const [mic, tap] of /** @type {[string, boolean][]} */ ([['no microphone', false], ['the microphone listening', true]])) {
    test(`a line in a session the provider closes with ${name} (1011), and the one try on the same model fails, ${mic}: the model rests, and the card of the line`, async () => {
      const k = await liveKit([{ silent: true }], { koe: { talk: CHAT } });
      try {
        await k.voice.unlock();
        if (tap) {
          k.agent.tap();
          await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
        }
        k.agent.send(LINE);
        await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
        const d = dead(k);
        k.server.close(1011, reason);
        await until(() => d.asked() === 1, 5000);
        d.fail();
        await until(() => k.agent.live.state === 'closed', 5000);
        await idleAtOnce(k);
        assert.equal(d.asked(), 1, 'one try on the same model');
        assert.equal(k.llm.bench.until('m-live') > Date.now(), true, 'the refusal rests the model, and the failed try leaves it resting');
        assert.deepEqual(notes(k).filter(([, body]) => body !== undefined), GONE);
      } finally {
        await k.done();
      }
    });
  }
}

// The rest a refusal made is lifted where the one try connects (live.js #closed): the model is not resting after it, so a later link drop whose try fails is the link's alone,
// and the card is "Tap to try again." (a tap goes to this live model again). Without the lift the old rest would stay, and the card would be none.
test('the microphone listening, a server error (1011) whose one try connects lifts the rest, and a later link drop whose try fails: "Tap to try again." (nothing rests by then)', async () => {
  const k = await liveKit([]);
  try {
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    k.server.close(1011, 'Internal error encountered.');
    await until(() => k.server.connections().length === 2, 5000); // the one try, on the same model
    await until(() => k.agent.live.state === 'open', 5000);
    await idleAtOnce(k);
    assert.equal(k.llm.bench.until('m-live'), 0, 'the try that connected lifts the rest the refusal made');
    assert.equal(k.agent.live.listening, true, 'the microphone still listens');
    assert.deepEqual(notes(k), [], 'nothing shows for a drop that connects again');
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.equal(k.llm.bench.until('m-live'), 0, 'a link rests nothing');
    assert.deepEqual(notes(k), TAP);
  } finally {
    await k.done();
  }
});

// What they said aloud and she hasn't answered is no line to send again (C732): the third case.
for (const [name, code, reason, spoke] of /** @type {[string, number, string, boolean?][]} */ ([['a refused key', 1008, 'API key not valid. Please pass a valid API key.'], ['a server error whose try fails', 1011, 'Internal error encountered.'], ['a refused key, their spoken question not answered yet,', 1008, 'API key not valid. Please pass a valid API key.', true]])) {
  test(`the microphone listening, no line of theirs, and ${name} ends the session: the model rests, and no card (only the note that Koe · Chat answers)`, async () => {
    const k = await liveKit([spoke ? { said: 'It opens at nine.', audio: tone(0.2), delayMs: 100_000 } : { silent: true }], { koe: { talk: CHAT } });
    try {
      k.agent.tap();
      await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
      if (spoke) {
        await say(k, 'where-eat');
        await soon(async () => (await k.events(['live.turn'])).length >= 1, 8000);
      }
      const d = dead(k);
      k.server.close(code, reason);
      if (code === 1011) {
        await until(() => d.asked() === 1, 5000);
        d.fail();
      }
      await until(() => k.agent.live.state === 'closed', 5000);
      await soon(async () => notes(k).length > 0, 5000);
      await idleAtOnce(k);
      assert.equal(k.llm.bench.until('m-live') > Date.now(), true);
      assert.deepEqual(notes(k), [RESTING]);
    } finally {
      await k.done();
    }
  });
}

test('the microphone listening, her answer to a line cut by a server error whose try fails, Koe · Chat next: Koe · Chat finishes it, and no "Tap to try again." beside that (a tap would stop it)', async () => {
  const k = await liveKit([{ said: 'Nepenthe is a restaurant high on the cliffs, and it has been there since 1949, with a view south along the coast.', audio: tone(5), ...ARRIVING }], { pace: 1, koe: { talk: FINISH } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    k.agent.send(LINE);
    await until(() => k.agent.live.view.name === 'speaking', 10_000);
    await until(() => (k.platform.streams[0]?.ms ?? 0) >= 500, 5000); // 500 ms of her 5 s answer has reached the player: the error cuts it part-way
    const d = dead(k);
    k.server.close(1011, 'Internal error encountered.');
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await soon(async () => (await spoken(k)).some((s) => s.startsWith('Sorry, we got cut off')), 10_000);
    await idleAtOnce(k);
    assert.deepEqual([...notes(k)].sort(), [GONE[0], RESTING].sort(), 'the line\'s card and the note that Koe · Chat answers: not "Tap to try again."');
  } finally {
    await k.done();
  }
});

/**
 * The service's own live() opens the sessions from now, in place of the kit's, whose copy of the rest (agent-kit.js live, its own restOnRefusal) would hide a rest the service
 * sets late: the order the card relies on is the service's (service.js live registers its restOnRefusal before it gives the session out, so a try refused before it is ready rests the model before #gone reads it).
 * The protocol is Gemini's real plugin, started as a built-in in a registry of its own; the service's rest goes to the kit's bench, which Halves and LiveKoe read.
 * opened(): the sessions the service has opened. @param {any} k
 */
async function realService(k) {
  const manifest = { id: 'gemini-live', name: 'Gemini Live', version: '1.0.0', api: 1 };
  const plugins = new PluginHost({ registry: new Registry(), workspace: k.ws, importModule: async () => ({ manifest, activate: geminiLive }) });
  await plugins.addBuiltin('gemini-live');
  await setKey(k.store, 'pv-live', 'k-live');
  const service = createLlm({ store: k.store, ws: k.ws, plugins, fetch: async () => { throw new Error('no request'); } });
  service.bench.bench = (/** @type {[string, number]} */ ...a) => k.llm.bench.bench(...a);
  let opened = 0;
  k.llm.live = (/** @type {[string, any, any]} */ ...a) => {
    opened += 1;
    return service.live(...a);
  };
  return { opened: () => opened };
}

// A link drop's one try to connect again is refused by the provider in the key's words (the stand-in holds the second connection's setupComplete, then closes it with 1008 "API key not valid"):
// the model rests though the drop was the link's, and the bench is read before the close lets go of the model, so "Tap to try again." never shows (a tap would go to Koe · Chat), and the line's card does.
// The last row opens its sessions with the service's own live() (realService), where the rest is set: the order is the service's, not the kit's copy of it.
const KEY = 'API key not valid. Please pass a valid API key.';
for (const [name, tap, line, real] of /** @type {[string, boolean, boolean, boolean][]} */ ([['the microphone listening, no line', true, false, false], ['the microphone listening, a line', true, true, false], ['no microphone, a line', false, true, false], ['the microphone listening, no line, the service\'s own live()', true, false, true]])) {
  test(`the link drops and its one try is refused in the key's words (${name}): the model rests, and ${line ? 'the card of the line' : 'no card'}, never "Tap to try again." (only the note that Koe · Chat answers)`, async () => {
    const never = new Promise(() => {}); // the second connection's setup stays held until the stand-in closes it
    const k = await liveKit([{ silent: true }], { koe: { talk: CHAT }, server: { holdSetup: (/** @type {number} */ n) => (n >= 1 ? never : undefined) } });
    try {
      const service = real ? await realService(k) : null;
      await k.voice.unlock();
      if (tap) {
        k.agent.tap();
        await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
      }
      if (line) {
        k.agent.send(LINE);
        await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
      }
      drop(k);
      await until(() => k.server.connections().length === 2, 5000); // the try, its setup held
      await until(() => got(k, 'setup').length === 2, 5000); // and sent: the close below is the provider's answer to it
      k.server.close(1008, KEY);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.equal(notes(k).some(([, body]) => body === TAP[0][1]), false, 'no "Tap to try again." with the close (#gone shows its card as it closes)');
      await soon(async () => notes(k).some(([title]) => title === RESTING[0]), 5000);
      await idleAtOnce(k);
      assert.equal(k.server.connections().length, 2, 'one try');
      assert.equal(k.llm.bench.until('m-live') > Date.now(), true, 'the refusal of the try rests the model');
      assert.deepEqual([...notes(k)].sort(), [...(line ? GONE : []), RESTING].sort());
      assert.equal(k.platform.mic.isOpen(), false, 'the microphone is closed with the session');
      if (service) assert.equal(service.opened(), 2, "the service opened both: the session and the try");
    } finally {
      await k.done();
    }
  });
}

// The drops' tries run out: three drops in a row with no turn's end between each get a try, and a fourth none (a link kind: nothing rests). The tap's card follows it, once; the line was answered, and gets none.
for (const [name, tap, card] of /** @type {[string, boolean, any[]][]} */ ([['no microphone', false, []], ['the microphone listening', true, TAP]])) {
  test(`a typed line she answered, then four drops in a row on a link that comes back each time (${name}): the first three get a try, the fourth none, ${tap ? 'and "Tap to try again." follows once' : 'and no card'}`, async () => {
    // The session's clock is the real one (secondMs 1000), as live-koe-review's probe L: the kit's quiet spell is 300 s on it, from each new session, so a starved CPU's test, that much later to drop the session again, doesn't find it closed for quiet.
    const k = await liveKit([{ said: 'Hi.', audio: tone(0.1), handle: 'h' }], { agent: { secondMs: 1000 } });
    try {
      await k.voice.unlock();
      if (tap) {
        k.agent.tap();
        await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
      }
      k.agent.send(LINE);
      await soon(async () => (await spoken(k)).length === 1, 5000);
      await idleAtOnce(k, GATHER.quiet * k.agent.secondMs + 2000); // Kokoro gathers the typed line for GATHER.quiet, 1.5 s on the real second
      for (let i = 1; i <= 3; i++) {
        drop(k);
        await until(() => k.server.connections().length === i + 1, 3000); // the try's backoff is 250 ms * 2^(i-1) on the real clock, 1 s at the third drop: 3 s is three times that, for a loaded CPU's connect; it only ends a failing test
        await soon(async () => k.agent.live.state === 'open' && !k.agent.live.busy);
      }
      assert.deepEqual(notes(k), [], 'a drop that connects again shows nothing');
      drop(k);
      await until(() => k.agent.live.state === 'closed', 5000);
      await new Promise((r) => setTimeout(r, 2500)); // past a fourth try's backoff (250 ms * 2^3 = 2 s on the real clock), were there one
      await idleAtOnce(k);
      assert.equal(k.server.connections().length, 4, 'no fourth try');
      assert.equal(k.llm.bench.until('m-live'), 0, 'a link rests nothing');
      assert.deepEqual(notes(k), card);
    } finally {
      await k.done();
    }
  });
}

/** The microphone's open held until release(); asked() says annai has asked the phone for it. @param {any} k */
function slowMic(k) {
  const open = k.platform.mic.open;
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((resolve) => { release = () => resolve(undefined); });
  let asked = false;
  k.platform.mic.open = async (/** @type {any} */ o) => {
    asked = true;
    await gate;
    return open.call(k.platform.mic, o);
  };
  return { release, asked: () => asked };
}
// The microphone is "starting" from the moment annai asks the phone for it: the page has no microphone open yet, and the card is already "Tap to try again." (a tap opens that live voice again).
test('the microphone still starting (asked for, not open) when the link drops and connecting again fails: "Tap to try again."; the microphone that finishes opening afterwards is let go', async () => {
  const k = await liveKit([]);
  try {
    const mic = slowMic(k);
    k.agent.tap();
    await until(() => mic.asked() && k.agent.live.state === 'open', 5000);
    assert.equal(k.agent.live.listening, false, 'asked for, not open');
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), TAP);
    mic.release();
    await soon(async () => k.platform.log.includes('mic open') && k.platform.log.at(-1) === 'mic close', 5000);
    assert.equal(k.platform.mic.isOpen(), false);
  } finally {
    await k.done();
  }
});

// The microphone still starting is no reason for "Tap to try again." where the model rests: a refused key rests it, and a tap would go to Koe · Chat (only its note shows).
test('the microphone still starting (asked for, not open) when the provider refuses the key: the model rests, and no "Tap to try again." (only the note that Koe · Chat answers)', async () => {
  const k = await liveKit([{ silent: true }], { koe: { talk: CHAT } });
  try {
    const mic = slowMic(k);
    k.agent.tap();
    await until(() => mic.asked() && k.agent.live.state === 'open', 5000);
    assert.equal(k.agent.live.listening, false, 'asked for, not open');
    k.server.close(1008, 'API key not valid. Please pass a valid API key.');
    await until(() => k.agent.live.state === 'closed', 5000);
    await soon(async () => notes(k).some(([title]) => title === RESTING[0]), 5000);
    await idleAtOnce(k);
    assert.equal(k.llm.bench.until('m-live') > Date.now(), true, 'a refused key rests the model');
    assert.deepEqual(notes(k), [RESTING]);
    mic.release();
    await soon(async () => k.platform.log.includes('mic open') && k.platform.log.at(-1) === 'mic close', 5000);
    assert.equal(k.platform.mic.isOpen(), false, 'the microphone that finishes opening afterwards is let go');
  } finally {
    await k.done();
  }
});

// "Not found" gives no "Tap to try again.": Gemini closes an idle session with a 1008 whose words name no key and no limit, read so, 120 s after her last turn ended (live-idle-close.test.js), and the line was answered minutes before.
test('a typed line Koe answered, the microphone listening, then Gemini\'s idle close (a 1008 with its idle words): no try, nothing rests, and no card of any kind (a pin)', async () => {
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.2) }]);
  try {
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    k.agent.send(LINE);
    await soon(async () => (await spoken(k)).length === 1, 5000);
    await until(() => !k.agent.live.busy, 5000);
    const d = dead(k);
    k.server.close(1008, 'Session closed due to client inactivity.');
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.equal(d.asked(), 0, 'no try is made');
    assert.equal(k.llm.bench.until('m-live'), 0, 'a session that was ready rests nothing');
    assert.deepEqual(notes(k), [], 'no card: nothing was lost');
    assert.equal(k.platform.mic.isOpen(), false);
  } finally {
    await k.done();
  }
});

test('a typed line the model never answers, then the provider closes the session with "not found" and no microphone listens: no try, and the card of the line', async () => {
  const k = await liveKit([{ silent: true }]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => texts(k).some((t) => t.includes(LINE)), 5000);
    const d = dead(k);
    k.server.close(1011, 'Requested entity was not found.');
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.equal(d.asked(), 0, 'no try is made');
    assert.deepEqual(notes(k), GONE);
  } finally {
    await k.done();
  }
});

// A line she passed on to Kokoro (tell_kokoro) has left the list of what goes in again (live.js DID), so the line's card can't speak for it. Where the link then dies for
// both, his "couldn't check" is words for Koe, who has no session left to say it: annai's card says her model can't be reached (halves.js #backstop; plan decision 21).
const PASSED = { said: 'Let me check.', audio: tone(0.2), tool: { name: 'tell_kokoro', args: { text: LINE } } };
const UNREACHED = [{ rules: [{ match: '.', reply: { error: 'unreachable', message: 'No link.' } }] }];
const CANT = [["Shiori can't reach her model", "model-0: annai couldn't reach this address. Your connection may be too weak here, or the address may be down or not allow web apps."]];
/** A typed line passed on, her "Let me check." said and no microphone; every call of Kokoro's waits until free(). @param {any[]} [turns] @param {any[]} [kokoro] */
async function passed(turns = [PASSED], kokoro = UNREACHED) {
  let free = () => {};
  const gate = new Promise((r) => { free = () => r(undefined); });
  const k = await liveKit(turns, { kokoro, hold: () => gate });
  await k.voice.unlock();
  await keep(k);
  k.agent.send(LINE);
  await soon(async () => got(k, 'toolResponse').length > 0 && (await spoken(k)).includes('Let me check.'), 10_000);
  await until(() => !k.agent.live.busy, 5000);
  return { k, free };
}

test('a line she passed on to Kokoro, the link dies, and his request fails after the live session has ended: the card that her model can\'t be reached, once', async () => {
  const { k, free } = await passed();
  try {
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(notes(k), [], 'the line is not in the list: no card of it');
    free();
    await soon(async () => notes(k).length > 0, 10_000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), CANT);
  } finally {
    free();
    await k.done();
  }
});

test('a line she passed on to Kokoro, and his request fails while the live session connects again, which fails: the same card, once', async () => {
  const { k, free } = await passed();
  try {
    const d = dead(k);
    drop(k);
    await until(() => d.asked() === 1, 5000);
    free();
    await until(() => k.agent.live.owing, 5000); // his "couldn't check" waits for the connection
    d.fail();
    await until(() => k.agent.live.state === 'closed', 5000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), CANT);
  } finally {
    free();
    await k.done();
  }
});

test('a line she passed on to Kokoro, his request fails first and the live socket is up but dead: his "couldn\'t check" gets nothing back, no fresh session comes, and the same card, once', async () => {
  const { k, free } = await passed([PASSED, { silent: true }]);
  try {
    const d = dead(k);
    free();
    await soon(async () => texts(k).some((t) => t.includes("couldn't check")), 10_000); // it went into the dead session
    await until(() => d.asked() >= 1, 30_000);
    d.fail();
    await until(() => k.agent.live.state === 'closed', 10_000);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), CANT);
  } finally {
    free();
    await k.done();
  }
});

for (const [name, reply, words] of /** @type {[string, any, string][]} */ ([
  ["his answer", { toolCalls: [{ name: 'tell_koe', input: { text: 'It opens at nine.', for_user: 'It opens at nine.' } }, ...sleep.toolCalls] }, 'It opens at nine.'],
  ["that he couldn't check", { error: 'unreachable', message: 'No link.' }, "I couldn't check."],
])) {
  test(`a line she passed on to Kokoro, and she said ${name} before the link dies: no card`, async () => {
    const { k, free } = await passed([PASSED, { said: words, audio: tone(0.2) }], [{ rules: [{ match: '.', reply }] }]);
    try {
      free();
      await soon(async () => (await spoken(k)).includes(words), 10_000);
      await until(() => !k.agent.live.busy, 5000);
      await idleAtOnce(k);
      const d = dead(k);
      drop(k);
      await until(() => d.asked() === 1, 5000);
      d.fail();
      await until(() => k.agent.live.state === 'closed', 5000);
      await idleAtOnce(k);
      assert.deepEqual(notes(k), []);
    } finally {
      free();
      await k.done();
    }
  });
}

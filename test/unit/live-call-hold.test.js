// With Koe · Live, a call of hers that runs as its session closes answers nobody: the next session starts fresh, what she was given goes in again, and only the traveller's own closes stop the call (live.js close,
// #tool). And a drop while a session that opens waits for annai's own voice, or an urgent note in a drop's gap. The goal: the user, 2026-11-21, "live voice does not work consistently"; 2026-10-19,
// "we are an agent on the go possibly with spotty internet." Those marked (a pin) held before the held answer too. Lines are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce, micOpens } from './agent-kit.js';
import { liveKit, tone, got, soon, sleep, say } from './koe-live-kit.js';
import { textsIn, notesIn, tell, tell2, silences, quietSession, shown, NOTE, FOR_USER, SAID } from './live-flight-kit.js';
import { createTrip } from '../../src/core/scopes.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { ProviderError } from '../../src/core/llm/contract.js';

const LINE = 'What is in my trip folder?';
/** Her lookup line, then her call; what she says after its answer is the next turn (the stand-in says nothing on a toolResponse by itself). */
const LOOKUP = { said: 'Let me look.', audio: tone(0.2), tool: { name: 'list', args: { path: '/trip/' } } };
const NEXT = { said: 'Two files.', audio: tone(0.2) };
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
// What goes over the loopback socket to the stand-in and back: measured with 28 test processes at once on this 32-core host (live-away-card.test.js, 2026-12-14),
// a line reached the stand-in in 63 ms at the worst, and a tap's session was listening in 253 ms. 800 ms is about twelve times the first and over three times the second, for
// something that must not come.
const SETTLE_MS = 800;

/** The page out of view (visibilitychange to hidden: the app's hush('away')), or back in view (shown()). @param {any} k @param {boolean} on */
function hidden(k, on) {
  if (on) {
    /** @type {any} */ (globalThis).document = { visibilityState: 'hidden' };
    k.agent.hush('away');
  } else {
    delete /** @type {any} */ (globalThis).document;
    k.agent.shown();
  }
}
const end = async (/** @type {any} */ k) => {
  delete /** @type {any} */ (globalThis).document;
  await k.done();
};
/** Each card LiveKoe raises, title and body (before Halves' 5 s de-duplication). @param {any} k @returns {string[]} */
function cardsOf(k) {
  const live = k.agent.live;
  const real = live.c.notice;
  /** @type {string[]} */
  const own = [];
  live.c.notice = (/** @type {any} */ n) => {
    own.push(`${n.title}|${n.body}`);
    return real(n);
  };
  return own;
}
/** The line's card ("Tap to try again." is another card under the same title). */
const CARD = ["Koe's live voice was interrupted|If no answer comes, send your message again."];
/** What a close hands on to Halves (Kokoro tells it), by kind. @param {any} k @returns {string[]} */
function handedOn(k) {
  const live = k.agent.live;
  const owed = live.c.owed;
  /** @type {string[]} */
  const seen = [];
  live.c.owed = (/** @type {any[]} */ notes) => {
    seen.push(...notes.map((w) => w.kind));
    return owed(notes);
  };
  return seen;
}
const voiceOff = async (/** @type {any} */ k) => {
  await updateAppSettings(k.ws, { voice: { mode: 'off' } });
  await k.voice.refresh();
};
/** The link drops and annai's one try to connect again fails: the session ends for good (#gone). Returns what puts the link back. @param {any} k */
function dropForGood(k) {
  const llm = /** @type {any} */ (k.agent.live.c.llm);
  const live = llm.live;
  llm.live = async () => { throw new ProviderError('unreachable', 'No link.'); };
  k.server.close(1001, 'Connection lost.');
  return () => { llm.live = live; };
}
/** Her calls, the first held until release(); each one's signal, and whether the first has ended (done). @param {any} k */
function calls(k) {
  const koe = /** @type {any} */ (k.agent.live.c.koe);
  const call = koe.liveCall.bind(koe);
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  const st = { begun: 0, done: 0, /** @type {AbortSignal[]} */ signals: [], release: () => release() };
  koe.liveCall = async (/** @type {any} */ c, /** @type {string} */ w, /** @type {AbortSignal} */ signal) => {
    st.begun += 1;
    st.signals.push(signal);
    const first = st.begun === 1;
    if (first) await gate;
    try {
      return await call(c, w, signal);
    } finally {
      if (first) st.done += 1;
    }
  };
  return st;
}
const spoke = async (/** @type {any} */ k, /** @type {string} */ text) => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === text);
/** Her call's answers the stand-in got, by name. @param {any} k */
const answers = (k) => got(k, 'toolResponse').flatMap((/** @type {any} */ m) => m.toolResponse.functionResponses.map((/** @type {any} */ r) => r.name));
/** Each setup, resumed with a handle or fresh. @param {any} k */
const setups = (k) => got(k, 'setup').map((/** @type {any} */ m) => (m.setup.sessionResumption?.handle ? 'resume' : 'fresh'));
/** The kinds of message the stand-in got, in order. @param {any} k */
const order = (k) => k.server.received().map((/** @type {any} */ m) => Object.keys(m)[0]);
/** The kinds of message after the last setup. @param {any} k */
const afterSetup = (k) => { const o = order(k); return o.slice(o.lastIndexOf('setup') + 1); };
/** A line typed, her lookup line said, and her call running (held). @param {any} k @param {ReturnType<typeof calls>} c */
async function lookupRunning(k, c) {
  await k.voice.unlock();
  k.agent.send(LINE);
  await until(() => c.begun === 1, 8000);
  await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Let me look.'), 8000);
}

// The closes that end her work let its answer go nowhere: nothing of it is sent later, no session opens for it at the page's return, the next one starts fresh, and the dock shows no work of hers.
// Only the traveller's own closes stop it; at any other it runs out. A line typed has the page's one card, at the page's close.
for (const [how, go, stopped] of /** @type {[string, (k: any) => Promise<void> | void, boolean][]} */ ([
  ['the page goes out of view', () => {}, false],
  ['the page goes out of view and voice goes off', (k) => voiceOff(k), false],
  ['the page goes out of view and Koe leaves Live', (k) => k.agent.live.close('pathway'), false],
  ['the page goes out of view and the Stop comes', (k) => k.agent.stop(), true], // the phone's stop key reaches it out of view
  ['the page goes out of view and another conversation opens', async (k) => { await k.agent.open(await createTrip(k.ws, { title: 'Carmel' })); }, true],
])) {
  test(`her lookup runs as ${how}: ${stopped ? 'it is stopped' : 'it runs out'}, its answer goes nowhere, and the next session starts fresh`, async () => {
    const k = await liveKit([LOOKUP, NEXT]);
    const c = calls(k);
    const cards = cardsOf(k);
    try {
      await lookupRunning(k, c);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards, CARD, "the page's card at its close");
      await go(k);
      assert.equal(c.signals[0].aborted, stopped);
      assert.deepEqual([k.agent.live.view.name, k.agent.live.owing], ['sleeping', false]);
      c.release();
      await until(() => c.done === 1, 5000);
      hidden(k, false);
      await wait(SETTLE_MS);
      assert.equal(k.server.connections().length, 1, 'back in view, nothing is owed: no session opens');
      if (how.endsWith('voice goes off')) {
        await updateAppSettings(k.ws, { voice: { mode: 'on' } });
        await k.voice.refresh();
        await soon(async () => k.agent.koeState === 'live', 3000);
      }
      k.agent.tap();
      await until(() => k.agent.live.listening, 5000);
      await wait(SETTLE_MS);
      assert.deepEqual([setups(k), answers(k), cards], [['fresh', 'fresh'], [], CARD]);
    } finally {
      c.release();
      await end(k);
    }
  });
}

// Her sleep drops the handle but stops nothing of hers (live.js close): a lookup it leaves running answers no session, so the dock doesn't show it as her work (a pin).
test('her sleep while her lookup runs: the lookup is no work of the dock\'s (a pin)', async () => {
  const k = await liveKit([{ ...LOOKUP, andThen: true }, { tool: { name: 'sleep', args: {} } }, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    await until(() => k.agent.live.state === 'closed', 8000);
    await until(() => !k.agent.kokoroWorking, 5000); // Kokoro's own turn on the typed line, which would show its work in the sign
    assert.equal(c.done, 0, 'her lookup still runs');
    assert.equal(k.agent.live.view.name, 'sleeping');
    assert.equal(k.agent.state.name, 'sleeping');
    assert.equal(c.signals[0].aborted, false, 'her sleep ends nothing of hers: her lookup is not stopped');
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), ['sleep'], 'only her sleep was answered');
  } finally {
    c.release();
    await end(k);
  }
});

// Only where the provider gives a resume handle (Gemini Live's) is her call's answer held: OpenAI Realtime has none, so a session that comes back never saw the call (community threads show its
// "Tool call ID ... not found in conversation" error for an output; read, not run: whether a fresh session refuses one for a call it never saw is not known). There the answer goes nowhere.
test('OpenAI Realtime, no resume handle: her lookup ends while annai is away: its answer is not held (no dock Stop for it, no session for it, nothing sent later) (a pin)', async () => {
  const k = await liveKit([LOOKUP, NEXT], { live: { type: 'openai-realtime' } });
  const c = calls(k);
  /** The outputs of calls the stand-in got. */
  const outputs = () => k.server.received().filter((/** @type {any} */ m) => m.type === 'conversation.item.create' && m.item?.type === 'function_call_output');
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.equal(k.agent.live.view.name, 'sleeping', 'her answer would go nowhere: no Thinking… with a Stop for it');
    c.release();
    await until(() => c.done === 1, 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'nothing is owed: no session opens');
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(outputs(), [], 'no output for a call the new session never saw');
  } finally {
    c.release();
    await end(k);
  }
});

// A silent call (show, ask, tell_kokoro, already_told, sleep) says nothing in a session of hers: its answer, held while away, opens no session by itself (page back, or a call that ended in view),
// and goes in once a session opens for another reason, with no wait for words after it.
const SILENT_LOOK = { said: 'Let me look.', audio: tone(0.2), tool: { name: 'already_told', args: {} } };

// What she was given (the recap asked aloud), or Kokoro's note in flight, for the lookup her call runs as the page goes out of view: the page's close puts it back, and the session that comes
// back gets her call's answer first, then it again: in a resumed session once her words after the answer have come (here: once that wait, 1 s on this kit, has run out), in a fresh one at
// once. What real Gemini did with the repeat is in spec §10.8 (Going on).
const RECAP = { kind: 'recap', aloud: true, text: 'Tell the recap of this trip, aloud.' };
const RECAP_LOOK = { said: 'Let me pull up your recap.', audio: tone(0.2), tool: { name: 'list', args: { path: '/trip/' } } };
const asked = (/** @type {any} */ k) => textsIn(k).filter((x) => x.includes('Tell the recap')).length;
const RECAP_OR_NOTE = /** @type {[string, (k: any) => void, (k: any) => number][]} */ ([
  ['the recap asked aloud', (k) => k.agent.wake(RECAP), asked],
  ["Kokoro's note in flight", (k) => tell(k), (k) => notesIn(k).length],
]);
for (const [what, drive, count] of RECAP_OR_NOTE) {
  test(`${what}, her lookup for it runs as annai goes away and ends there; back in view, a fresh session has it again at once, once, and nothing of the lookup`, async () => {
    const k = await liveKit([RECAP_LOOK, NEXT]);
    const c = calls(k);
    const cards = cardsOf(k);
    try {
      await k.voice.unlock();
      drive(k);
      await until(() => c.begun === 1, 8000);
      await soon(() => spoke(k, 'Let me pull up your recap.'), 8000);
      assert.equal(count(k), 1);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      hidden(k, false);
      await soon(async () => count(k) === 2, 10_000);
      await wait(SETTLE_MS);
      await idleAtOnce(k, 5000);
      assert.deepEqual([setups(k), afterSetup(k), cards], [['fresh', 'fresh'], ['clientContent'], []]);
      assert.equal(k.agent.live.owing, false, 'nothing is left owing');
    } finally {
      c.release();
      await end(k);
    }
  });
}

// Voice off while her lookup for the recap or Kokoro's note runs, or ended: the recap or the note is handed on (Kokoro tells it), once, as on main, and no card comes, then or as the lookup ends.
for (const [name, drive, kind, away, ended] of /** @type {[string, (k: any) => void, string, boolean, boolean][]} */ ([
  ['the recap asked aloud, her lookup for it running as annai goes away', (k) => k.agent.wake(RECAP), 'recap', true, false],
  ['the recap asked aloud, her lookup for it running in view', (k) => k.agent.wake(RECAP), 'recap', false, false],
  ["Kokoro's note in flight, her lookup for it running in view", (k) => tell(k), 'note', false, false],
  ['the recap asked aloud, her lookup for it ended while away', (k) => k.agent.wake(RECAP), 'recap', true, true],
])) {
  test(`${name}; voice goes off: it is handed on once, with no card (a pin)`, async () => {
    const k = await liveKit([RECAP_LOOK, NEXT]);
    const c = calls(k);
    const cards = cardsOf(k);
    const seen = handedOn(k);
    try {
      await k.voice.unlock();
      drive(k);
      await until(() => c.begun === 1, 8000);
      await soon(() => spoke(k, 'Let me pull up your recap.'), 8000);
      if (away) {
        hidden(k, true);
        await until(() => k.agent.live.state === 'closed', 5000);
      }
      if (ended) {
        c.release();
        await until(() => c.done === 1, 5000);
      }
      assert.deepEqual(seen, [], 'not yet');
      await voiceOff(k);
      await wait(SETTLE_MS);
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      assert.deepEqual(seen, [kind], 'handed on once');
      assert.deepEqual(cards, []);
    } finally {
      c.release();
      await end(k);
    }
  });
}

// The link drops for good while her lookup runs: a typed line's card, the recap handed on (Kokoro tells it), each once (the recap's session has its microphone open, so it has that card too); the lookup's answer goes nowhere, and no session opens for it.
for (const [what, drive, card, handed] of /** @type {[string, (k: any) => void, string[], string[]][]} */ ([
  ['a typed line', (k) => k.agent.send(LINE), CARD, []],
  ['the recap asked aloud', (k) => k.agent.wake(RECAP), ["Koe's live voice was interrupted|Tap to try again."], ['recap']],
])) {
  test(`the link drops for good while her lookup for ${what} runs: ${handed.length ? 'the recap is handed on' : "the line's card"}, once, and nothing of the lookup is sent once the link is back`, async () => {
    const k = await liveKit([LOOKUP, NEXT]);
    const c = calls(k);
    const cards = cardsOf(k);
    const seen = handedOn(k);
    let back = () => {};
    try {
      await k.voice.unlock();
      drive(k);
      await until(() => c.begun === 1, 8000);
      await soon(() => spoke(k, 'Let me look.'), 8000);
      back = dropForGood(k);
      await until(() => k.agent.live.state === 'closed', 8000);
      back();
      c.release();
      await until(() => c.done === 1, 5000);
      hidden(k, true);
      hidden(k, false);
      await wait(SETTLE_MS);
      assert.deepEqual([cards, seen, answers(k)], [card, handed, []]);
      assert.equal(k.server.connections().length, 1, 'nothing is owed: no session opens');
    } finally {
      back();
      c.release();
      await end(k);
    }
  });
}

// Away with her lookup for the recap running, then Koe leaves Live: the recap, put back at the page's close, is handed on with that close (Kokoro tells it), once, with no card (a pin).
test('her lookup for the recap asked aloud runs as annai goes away; Koe leaves Live meanwhile: the recap is handed on, once, with no card (a pin)', async () => {
  const k = await liveKit([RECAP_LOOK, NEXT], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  const cards = cardsOf(k);
  const seen = handedOn(k);
  try {
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await until(() => c.begun === 1, 8000);
    await soon(() => spoke(k, 'Let me pull up your recap.'), 8000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    assert.equal(k.agent.koeState, 'text');
    await wait(SETTLE_MS);
    assert.deepEqual(seen, ['recap'], 'handed on once');
    assert.deepEqual(cards, []);
  } finally {
    c.release();
    await end(k);
  }
});

// Away with her lookup for a typed line running, then Koe leaves Live: its answer is let go; the line's one card is the page's, from its close (a pin).
test('her lookup for a typed line runs as annai goes away; Koe leaves Live meanwhile and its answer is let go: the page\'s card is the one card (a pin)', async () => {
  const k = await liveKit([LOOKUP, NEXT], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  const cards = cardsOf(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards, CARD, 'the page\'s card at its close');
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    assert.equal(k.agent.koeState, 'text');
    c.release();
    await until(() => c.done === 1, 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.deepEqual(cards, CARD, 'none at the pathway or later');
    assert.equal(k.server.connections().length, 1, 'no session opens');
  } finally {
    c.release();
    await end(k);
  }
});

// Koe leaving Live with any call of hers running (one she speaks after, or a silent one alone) lets go of the handle too: a session that resumed would carry a call nobody answers, and be
// silent. In view no card comes, as on main.
for (const [what, first] of /** @type {[string, any][]} */ ([['her lookup', LOOKUP], ['a silent call of hers alone (already_told)', SILENT_LOOK]])) {
  test(`${what} runs as Koe leaves Live (in view), and ends after: the next session starts fresh, with nothing sent into it, and no card`, async () => {
    const k = await liveKit([first, NEXT]);
    const c = calls(k);
    const cards = cardsOf(k);
    try {
      await lookupRunning(k, c);
      k.agent.live.close('pathway');
      assert.equal(c.signals[0].aborted, false, 'Koe leaving Live does not stop her lookup');
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      assert.equal(k.server.connections().length, 1, 'no session opens for it');
      k.agent.tap();
      await until(() => k.agent.live.listening, 5000);
      await wait(SETTLE_MS);
      assert.deepEqual(setups(k), ['fresh', 'fresh'], 'no handle: a resumed session would hold her call open and say nothing');
      assert.deepEqual(answers(k), []);
      assert.deepEqual(cards, []);
    } finally {
      c.release();
      await end(k);
    }
  });
}

// The traveller's Stop ends every lookup of hers, whatever close came before (the user, 2026-11-30, "Tap always talks": "Stop … stops her"): a close that lets a lookup run out (Koe leaving Live,
// the spend, her sleep, another model next) replaces its work without aborting it, so the Stop reaches the work each call runs for, not only the current one. A show of hers that the Stop reached writes no card.
// Main's Stop stopped what Koe leaving Live and the spend left running (a pin); her sleep's lookup it never stopped.
for (const [why, close] of /** @type {[string, string][]} */ ([['Koe leaves Live', 'pathway'], ['the spend is reached', 'budget'], ['her sleep closes the session', 'sleep']])) {
  test(`her lookup runs as ${why}: it runs out unstopped, and the traveller's Stop then stops it${close === 'sleep' ? '' : ' (a pin)'}`, async () => {
    const k = await liveKit([LOOKUP, NEXT]);
    const c = calls(k);
    try {
      await lookupRunning(k, c);
      k.agent.live.close(close);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.equal(c.signals[0].aborted, false, 'the close lets it run out');
      k.agent.stop();
      assert.equal(c.signals[0].aborted, true, 'the Stop stops her lookup');
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      assert.deepEqual(answers(k), [], 'nothing of the stopped lookup is sent');
    } finally {
      c.release();
      await end(k);
    }
  });
}

// The same reach for Start fresh, Erase and another conversation: each stops every call of hers, her sleep's left-over lookup too (main's stopped only the current work). A show of hers that the
// first two stopped writes no card as it ends; for another conversation a no-card check passes without the reach (measured), so only its signal is pinned.
for (const [how, go, noCard] of /** @type {[string, (k: any) => Promise<void> | void, boolean][]} */ ([
  ['Start fresh', (k) => void k.agent.startFresh().catch(() => {}), true],
  ['Erase', (k) => k.agent.hush('erase'), true],
  ['another conversation', async (k) => { await k.agent.open(await createTrip(k.ws, { title: 'Carmel' })); }, false],
])) {
  test(`her sleep leaves her show running; ${how} stops it${noCard ? ': it ends after with no card' : ''}`, async () => {
    const k = await liveKit([{ said: 'Let me look.', audio: tone(0.2), tool: { name: 'show', args: { card: { title: 'Fuel', text: 'Open until ten tonight.' } } } }, NEXT]);
    const c = calls(k);
    try {
      await lookupRunning(k, c);
      k.agent.live.close('sleep');
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.equal(c.signals[0].aborted, false, 'her sleep lets it run out');
      await go(k);
      assert.equal(c.signals[0].aborted, true, `${how} stops her lookup her sleep left running`);
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      if (noCard) assert.equal((await k.events(['out.show'])).length, 0, `no card after ${how}`);
    } finally {
      c.release();
      await end(k);
    }
  });
}

// OpenAI Realtime gives no resume handle, so no call of hers is kept for a session that comes back: Koe leaving Live lets her lookup run out, and the Stop still stops it (a pin).
test('OpenAI Realtime: her lookup runs as Koe leaves Live, and the traveller\'s Stop stops it (a pin)', async () => {
  const k = await liveKit([LOOKUP, NEXT], { live: { type: 'openai-realtime' } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    k.agent.live.close('pathway');
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.equal(c.signals[0].aborted, false, 'Koe leaving Live lets it run out');
    k.agent.stop();
    assert.equal(c.signals[0].aborted, true, 'the Stop stops her lookup');
  } finally {
    c.release();
    await end(k);
  }
});

test('her lookup runs as the refresh finds Koe off Live (its model rests, Classic answers): the traveller\'s Stop stops it (a pin)', async () => {
  const k = await liveKit([LOOKUP, NEXT], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.equal(c.signals[0].aborted, false, 'the refresh lets it run out');
    k.agent.stop();
    assert.equal(c.signals[0].aborted, true, 'the Stop stops her lookup');
  } finally {
    c.release();
    await end(k);
  }
});

test('her show runs as Koe leaves Live, the traveller\'s Stop comes, and it ends after: no card is written (a pin)', async () => {
  const k = await liveKit([{ said: 'Let me look.', audio: tone(0.2), tool: { name: 'show', args: { card: { title: 'Fuel', text: 'Open until ten tonight.' } } } }, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    k.agent.live.close('pathway');
    await until(() => k.agent.live.state === 'closed', 5000);
    k.agent.stop();
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.equal((await k.events(['out.show'])).length, 0, 'no card after the Stop');
  } finally {
    c.release();
    await end(k);
  }
});

test('her lookup runs while annai is away and its model rests, and the return lets its handle go: the traveller\'s Stop stops it (a pin)', async () => {
  const k = await liveKit([LOOKUP, NEXT], { live: { second: true }, koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(c.signals[0].aborted, false, 'the return lets it run out');
    k.agent.stop();
    assert.equal(c.signals[0].aborted, true, 'the Stop stops her lookup');
  } finally {
    c.release();
    await end(k);
  }
});

test('Koe leaves Live with nothing of hers open or held: the handle stays (a tap resumes) (a pin)', async () => {
  const k = await liveKit([LOOKUP, NEXT]);
  try {
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    k.agent.live.close('pathway');
    await until(() => k.agent.live.state === 'closed', 5000);
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    assert.deepEqual(setups(k), ['fresh', 'resume']);
  } finally {
    await end(k);
  }
});

// The link drops while a session that opens waits for annai's own voice: that connection is gone, and annai connects again once the voice is over and the open with it (live.js #closed), so the
// reminder is heard whole, one connection takes what waited (the held answer first), and a drop costs what it costs at any other time. Before, it asked for no model under the reminder ("not found") and closed.
// The reminder here is annai's real voice (Speaker), on the stand-in player, its clip played until ends() (or a stop).
const ASK = 'When does the ferry leave?';
const ANSWERED = { said: 'The ferry leaves at four.', audio: tone(0.2) };
const TOLD = { said: SAID, audio: tone(0.2) };
/**
 * annai's own voice begins a reminder as the next connection is made, so that session waits for it. link: what every connection after it meets ('up': the stand-in). made: connections asked for;
 * ids: by which model; dropped: those ended; ends: the reminder's clip has played out. @param {any} k
 */
function reminderAsItConnects(k) {
  const llm = /** @type {any} */ (k.agent.live.c.llm);
  const live = llm.live;
  const player = k.platform.player;
  const play = player.play;
  const st = { made: 0, dropped: 0, link: /** @type {'up' | 'dead' | 'gone'} */ ('up'), /** @type {any} */ said: null, over: false, ends: () => {}, /** @type {string[]} */ ids: [] };
  llm.live = async (/** @type {any[]} */ ...a) => {
    st.made += 1;
    st.ids.push(a[0]);
    if (st.made === 1) {
      let playing = false;
      player.play = (/** @type {any} */ _clip, /** @type {{ signal: AbortSignal }} */ { signal }) => new Promise((resolve) => {
        player.play = play;
        playing = true;
        st.ends = () => resolve({ ended: true, fraction: 1 });
        signal.addEventListener('abort', () => resolve({ ended: false, fraction: 0.5 }), { once: true });
      });
      st.said = k.voice.say('Your reminder, whole.').then((/** @type {any} */ r) => { st.over = true; return r; });
      await until(() => playing, 5000);
    } else if (st.link === 'dead') throw new ProviderError('unreachable', 'No link.');
    else if (st.link === 'gone') throw new ProviderError('not-found', 'That model is gone.');
    const s = await live.apply(llm, a);
    s.closed.then(() => { st.dropped += 1; });
    return s;
  };
  return st;
}
/** The session just made is up and waits for the reminder; the link drops, and annai's try to connect again would have been due by now (2.5 ms on this kit's clock). @param {any} k @param {ReturnType<typeof reminderAsItConnects>} r @param {number} n connections so far */
async function dropsInTheWait(k, r, n) {
  await until(() => r.made === 1 && setups(k).length === n, 5000);
  await wait(200);
  assert.equal(k.agent.live.state, 'opening', 'it waits for the reminder');
  k.server.close(1001, 'Connection lost.');
  await until(() => r.dropped === 1, 5000);
  await wait(200);
  assert.equal(r.over, false, 'the reminder is still said');
  assert.equal(k.agent.live.state, 'opening', 'the drop ends no open');
  assert.equal(r.made, 1, 'nothing connects under the reminder');
}
/** The reminder plays out: it was heard to its end. @param {ReturnType<typeof reminderAsItConnects>} r */
async function heardWhole(r) {
  r.ends();
  assert.equal((await r.said).cut, null, 'the reminder is heard to its end');
}
/** The link drops the session that is up, and annai's try brings one back. @param {any} k */
async function dropAndBack(k) {
  const n = setups(k).length;
  k.server.close(1001, 'Connection lost.');
  await until(() => setups(k).length === n + 1, 5000);
  await soon(async () => k.agent.live.state === 'open' && !k.agent.live.busy, 5000);
}
/** From here on the link drops every connection as soon as it is up; made counts them. @param {any} k */
function dropsEveryOne(k) {
  const llm = /** @type {any} */ (k.agent.live.c.llm);
  const live = llm.live;
  const st = { made: 0 };
  llm.live = async (/** @type {any[]} */ ...a) => {
    st.made += 1;
    const s = await live.apply(llm, a);
    s.ready.then(() => setTimeout(() => k.server.close(1001, 'Connection lost.'), 20), () => {});
    return s;
  };
  return st;
}

for (const drops of [1, 2, 3]) {
  test(`a session opened for Kokoro's note waits for a reminder of annai's own, and the link drops ${drops === 1 ? 'there' : `there and ${drops - 1} more in a row after it`}: the reminder is heard whole, the session is back and open, and the line typed and the note of the wait are each told once`, async () => {
    const k = await liveKit([TOLD], { server: { onText: { match: /ferry/, turn: ANSWERED } } });
    const cards = cardsOf(k);
    try {
      await k.voice.unlock();
      const r = reminderAsItConnects(k);
      tell(k);
      await dropsInTheWait(k, r, 1);
      k.agent.send(ASK);
      await heardWhole(r);
      for (let n = 1; n < drops; n++) {
        await soon(async () => setups(k).length === 1 + n && afterSetup(k).length > 0, 10_000);
        k.server.close(1001, 'Connection lost.');
      }
      await soon(async () => notesIn(k).length > 0 && (await spoke(k, SAID)), 20_000);
      await wait(SETTLE_MS);
      assert.equal(k.agent.live.state, 'open');
      assert.deepEqual(setups(k), Array(1 + drops).fill('fresh'));
      const said = (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
      assert.deepEqual(said, [ANSWERED.said, SAID], 'the line answered once, then the note told once');
      assert.deepEqual(cards, [], 'no card');
    } finally {
      await end(k);
    }
  });
}

// An immediate note of Kokoro's that opened the session goes in by itself as the open ends (#now), not from what waits (#idle): the reconnect begins first, so the note is not put back and sent twice.
test("Kokoro's immediate note opens a session that waits for a reminder of annai's own, and the link drops: the note goes into the session that comes back, once", async () => {
  const k = await liveKit([TOLD]);
  try {
    await k.voice.unlock();
    const r = reminderAsItConnects(k);
    k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
    await dropsInTheWait(k, r, 1);
    await heardWhole(r);
    await soon(() => spoke(k, SAID), 10_000);
    await wait(SETTLE_MS);
    assert.deepEqual(setups(k), ['fresh', 'fresh']);
    assert.equal(notesIn(k).length, 1, 'once');
    assert.equal((await k.events(['out.speak'])).length, 1, 'told once');
    assert.deepEqual(await shown(k), [], 'and not shown too');
  } finally {
    await end(k);
  }
});

// An urgent note or watch that comes in a drop's gap, before annai's try to connect again (250 ms after a first drop), is sent on the connection that comes, and not put back to wait as one that went in
// before the drop is: put back too, it was said twice. The gap is met in an open session, or as a session that opens for it stops waiting for annai's own voice.
const immediate = (/** @type {any} */ k) => k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
const URGENT = { kind: 'trigger', urgent: true, text: 'The gate closes in ten minutes.', fallbacks: [{ title: 'Gate', text: 'The gate closes in ten minutes.' }] };
/** A session that listens drops, and this comes as annai has seen it, in the same moment. @param {any} k @param {(k: any) => void} comes */
async function dropsListening(k, comes) {
  k.agent.tap();
  await until(() => k.agent.live.listening, 10_000);
  const seen = k.sessions.at(-1).closed.then(() => comes(k)); // after LiveKoe's own, asked for first
  k.server.close(1001, 'Connection lost.');
  await seen;
}
for (const [what, urgent, line] of /** @type {[string, (k: any) => void, string][]} */ ([
  ["Kokoro's immediate note", immediate, SAID],
  ['an urgent watch', (k) => k.agent.live.wake({ ...URGENT, fallbacks: [...URGENT.fallbacks] }), 'The gate closes in ten minutes.'],
])) {
  for (const waits of [false, true]) {
    test(`${what} ${waits ? "opens a session that waits for a reminder of annai's own, the link drops, and the reminder ends in the drop's gap" : "comes in the gap of an open session's link drop"}: it goes into the session that comes back, and is said, once`, async () => {
      // Where the reminder ends in the gap, the gap is 1 s here (250 ms × 4): annai's try must not have come before it, however slow the host.
      const k = await liveKit([{ said: line, audio: tone(0.2) }], { agent: { secondMs: waits ? 4000 : 1000 } });
      try {
        await k.voice.unlock();
        if (waits) {
          const r = reminderAsItConnects(k);
          urgent(k);
          await until(() => r.made === 1 && setups(k).length === 1, 5000);
          await wait(200);
          k.server.close(1001, 'Connection lost.');
          await until(() => r.dropped === 1, 5000);
          await heardWhole(r);
        } else await dropsListening(k, urgent);
        assert.equal(setups(k).length, 1, 'in the gap: no try yet');
        await soon(() => spoke(k, line), 10_000);
        await wait(2000);
        assert.deepEqual(setups(k), ['fresh', 'fresh']);
        assert.equal(textsIn(k).length, 1, 'in once');
        assert.equal((await k.events(['out.speak'])).length, 1, 'said once');
        assert.deepEqual(await shown(k), [], 'and not shown too');
      } finally {
        await end(k);
      }
    });
  }
}

// The reconnect puts back only what was in flight as the link dropped: an earlier note here, which the urgent one replaces, so the urgent one is not put back.
test("Kokoro's immediate note comes in the gap of a link drop that left an earlier note of hers unanswered: it goes in once, and is said once", async () => {
  const k = await liveKit([{ silent: true }, TOLD], { agent: { secondMs: 1000 } });
  try {
    await k.voice.unlock();
    tell2(k);
    await soon(async () => notesIn(k).length === 1, 5000);
    const seen = k.sessions.at(-1).closed.then(() => immediate(k)); // after LiveKoe's own, asked for first
    k.server.close(1001, 'Connection lost.');
    await seen;
    assert.equal(setups(k).length, 1, 'in the gap: no try yet');
    await soon(() => spoke(k, SAID), 10_000);
    await wait(2000);
    assert.equal(notesIn(k).length, 2, 'the earlier one and the urgent one, once each');
    assert.equal((await k.events(['out.speak'])).length, 1, 'said once');
  } finally {
    await end(k);
  }
});

// It is urgent there too: first, whatever waits, the microphone deaf until she has said it, and on a silent card at a Stop before she has (the user's pick, "A silent card at the tap").
test("Kokoro's immediate note comes in the gap of a link drop with a line of theirs unanswered: it goes in as the session is back, before that line's wait is over (a pin)", async () => {
  const k = await liveKit([{ silent: true }, TOLD], { agent: { secondMs: 1000 } });
  try {
    await k.voice.unlock();
    k.agent.send(ASK);
    await soon(async () => textsIn(k).length === 1, 5000);
    k.server.close(1001, 'Connection lost.');
    await until(() => k.agent.live.busy && k.server.openCount() === 0, 5000);
    immediate(k);
    await soon(async () => notesIn(k).length > 0, 5000);
    await soon(() => spoke(k, SAID), 5000);
  } finally {
    await end(k);
  }
});
test("Kokoro's immediate note comes in the gap of a link drop, and the traveller's Stop: it stands on a silent card at once (a pin)", async () => {
  const k = await liveKit([TOLD], { agent: { secondMs: 1000 } });
  try {
    await k.voice.unlock();
    await dropsListening(k, immediate);
    await wait(50);
    assert.equal(setups(k).length, 1, 'in the gap');
    k.agent.stop();
    await soon(async () => (await shown(k)).length > 0, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    assert.equal(notesIn(k).length, 0);
    assert.equal(k.agent.live.state, 'closed');
  } finally {
    await end(k);
  }
});

// The traveller taps in that wait: the tap stops the reminder, as it always does, so the open is over, its microphone opens, and annai connects again.
test("the link drops while a session opened for Kokoro's note waits for a reminder of annai's own, and the traveller taps: the reminder stops, the microphone opens, and the session is back with the note told once", async () => {
  const k = await liveKit([TOLD]);
  try {
    await k.voice.unlock();
    const r = reminderAsItConnects(k);
    tell(k);
    await dropsInTheWait(k, r, 1);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.listening && setups(k).length === 2, 5000);
    assert.notEqual((await r.said).cut, null, 'the tap stopped the reminder');
    await soon(() => spoke(k, SAID), 10_000);
    await wait(SETTLE_MS);
    assert.equal(notesIn(k).length, 1);
    assert.equal(k.agent.live.state, 'open');
  } finally {
    await end(k);
  }
});

// The link never comes back: once the reminder is over the one try fails, and the traveller sees what a drop at any other time shows them: "Tap to try again." where the microphone is open, the line's card
// where a line went in, and Kokoro's note handed on (annai shows it). A session a note opened asks for its microphone only with a connection up (spec §10.8, Going on), so after a drop in the wait it has none, and no card.
const TAP_AGAIN = ["Koe's live voice was interrupted|Tap to try again."];
for (const [what, drive, handed] of /** @type {[string, (k: any) => void, string[]][]} */ ([
  ['a tap', (k) => k.agent.tap(), []],
  ['a typed line', (k) => k.agent.send(ASK), []],
  ["Kokoro's note", (k) => tell(k), ['note']],
])) {
  for (const waits of [true, false]) {
    const cards = what === 'a typed line' ? CARD : what === 'a tap' || !waits ? TAP_AGAIN : [];
    test(`the link drops ${waits ? "while the session waits for a reminder of annai's own" : 'in an open session'} and never comes back, ${what} having opened it: ${[...cards.map(() => 'its card'), ...handed.map(() => 'the note handed on')].join(', ')}, once, and nothing left opening${waits ? '' : ' (a pin)'}`, async () => {
      const k = await liveKit([{ silent: true }]);
      const own = cardsOf(k);
      const seen = handedOn(k);
      try {
        await k.voice.unlock();
        const r = reminderAsItConnects(k);
        if (!waits) {
          r.made = 1; // no reminder
          drive(k);
          await until(() => k.agent.live.state === 'open', 5000);
          if (what === 'a tap') await until(() => k.agent.live.listening, 5000);
          else await soon(async () => textsIn(k).length > 0, 5000);
          r.link = 'dead';
          k.server.close(1001, 'Connection lost.');
        } else {
          drive(k);
          await dropsInTheWait(k, r, 1);
          r.link = 'dead';
          assert.deepEqual(own, [], 'nothing yet');
          await heardWhole(r);
        }
        await until(() => k.agent.live.state === 'closed', 5000);
        await wait(SETTLE_MS);
        assert.equal(k.agent.live.view.name, 'sleeping', 'nothing hangs opening');
        assert.equal(k.agent.live.opening, null);
        assert.deepEqual(own, cards);
        assert.deepEqual(seen, handed);
        assert.equal(k.platform.mic.isOpen(), false);
        assert.equal(r.made, waits ? 2 : 3, 'one try');
      } finally {
        await end(k);
      }
    });
  }
}

// A close in the wait, after the drop: it is the close it is with no drop. Nothing connects again behind it, once the reminder is over or before, and the next session starts fresh.
for (const [how, go] of /** @type {[string, (k: any) => Promise<void> | void][]} */ ([
  ['the page goes away', (k) => hidden(k, true)],
  ['voice goes off', (k) => voiceOff(k)],
  ["the traveller's Stop comes", (k) => k.agent.stop()],
  ['Koe leaves Live', (k) => k.agent.live.close('pathway')],
  ['the spend is reached', (k) => k.agent.live.close('budget')],
])) {
  test(`a tap's session waits for a reminder of annai's own, the link drops, and ${how} in the wait: nothing connects again behind that close`, async () => {
    const k = await liveKit([NEXT]);
    try {
      await k.voice.unlock();
      const r = reminderAsItConnects(k);
      k.agent.tap();
      await dropsInTheWait(k, r, 1);
      await go(k);
      await until(() => k.agent.live.state === 'closed', 5000);
      r.ends(); // where the close did not stop it
      await r.said;
      await until(() => !k.agent.live.opening, 5000);
      await wait(SETTLE_MS);
      assert.deepEqual([r.made, k.agent.live.state], [1, 'closed'], 'nothing connects again');
      if (how === 'voice goes off') {
        await updateAppSettings(k.ws, { voice: { mode: 'on' } });
        await k.voice.refresh();
        await soon(async () => k.agent.koeState === 'live', 3000);
      }
      if (how === 'the page goes away') hidden(k, false);
      k.agent.tap();
      await until(() => r.made === 2 && k.agent.live.state === 'open', 10_000);
      assert.deepEqual(setups(k), ['fresh', 'fresh']);
    } finally {
      await end(k);
    }
  });
}

// The model is really gone by the time annai connects again (the provider's own "not found"): the session ends there, and nothing goes on trying.
test("a tap's session waits for a reminder of annai's own, the link drops, and her model is gone when annai connects again: the one try, by the model's id, then it ends and stays ended", async () => {
  const k = await liveKit([NEXT]);
  try {
    await k.voice.unlock();
    const r = reminderAsItConnects(k);
    k.agent.tap();
    await dropsInTheWait(k, r, 1);
    r.link = 'gone';
    await heardWhole(r);
    await until(() => k.agent.live.state === 'closed', 5000);
    await wait(SETTLE_MS * 2);
    assert.deepEqual(r.ids, ['m-live', 'm-live']);
    assert.deepEqual([k.agent.live.state, k.agent.live.view.name, k.agent.live.owing], ['closed', 'sleeping', false]);
  } finally {
    await end(k);
  }
});

// Each session counts its own drops: three in a row that annai came back from, with no turn of hers between, then the Stop, leave the next session its own three tries.
for (const waits of [false, true]) {
  test(`three drops in a row with no turn of hers, then the Stop: the next session comes back from its first drop${waits ? ", which comes as it waits for a reminder of annai's own" : ''}, with no card`, async () => {
    const k = await liveKit([{ silent: true }]);
    const own = cardsOf(k);
    try {
      await k.voice.unlock();
      k.agent.tap();
      await until(() => k.agent.live.listening, 5000);
      for (let n = 1; n <= 3; n++) await dropAndBack(k);
      k.agent.stop();
      const r = waits ? reminderAsItConnects(k) : null;
      k.agent.tap();
      if (r) {
        await dropsInTheWait(k, r, 5);
        await heardWhole(r);
      } else {
        await until(() => k.agent.live.listening && setups(k).length === 5, 5000);
        await dropAndBack(k);
      }
      await until(() => k.agent.live.listening && setups(k).length === 6, 5000);
      assert.deepEqual(own, []);
    } finally {
      await end(k);
    }
  });
}

// A link that comes up and drops every time, for good: the session has its three tries and ends, and nothing that waited for it opens another, or the tries would never end.
test("every connection drops as soon as it is up, and Kokoro's note waits for a session: three tries, then it ends and stays ended (a pin)", async () => {
  // The session's clock is the real one (secondMs 1000): SILENT_S is 8 s on it, so no unanswered input moves the session before the last drop.
  const k = await liveKit([{ silent: true }], { agent: { secondMs: 1000 } });
  const seen = handedOn(k);
  try {
    const st = dropsEveryOne(k);
    tell(k);
    await until(() => st.made >= 4 && k.agent.live.state === 'closed', 20_000);
    await wait(2500); // past a fourth try's backoff (250 ms * 2^3 = 2 s on the real second), were there one
    assert.equal(st.made, 4, 'the first and three tries');
    assert.deepEqual([k.agent.live.state, k.agent.live.opening, k.agent.live.owing], ['closed', null, false], 'nothing is left for a session');
    assert.deepEqual(seen, ['note'], 'handed on, once');
  } finally {
    await end(k);
  }
});

// A line the traveller types while the session connects again after a drop, her lookup ended in that move: the fresh session never saw her call, so nothing she says after it is due beyond her answer to
// the line, and a tap listens rather than cutting her.
test('a drop, a line typed while the session connects again and her lookup ended in that move: the fresh session gets the line alone, and a tap listens (nothing is due after her call)', async () => {
  const k = await liveKit([LOOKUP, { said: 'Fine.', audio: tone(0.2), delayMs: 2500 }]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    /** @type {() => void} */
    let go = () => {};
    const gate = new Promise((r) => { go = () => r(undefined); });
    let asks = 0;
    const setup = k.agent.live.c.setup;
    k.agent.live.c.setup = async () => { asks += 1; await gate; return setup(); };
    k.server.close(1001, 'Connection lost.');
    await until(() => asks === 1, 8000);
    k.agent.send('And is it open?');
    await wait(200);
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(300);
    go();
    await soon(async () => afterSetup(k).length > 0 && setups(k).length === 2, 10_000);
    await wait(300);
    assert.deepEqual([setups(k), afterSetup(k)], [['fresh', 'fresh'], ['clientContent']], 'the line, once');
    assert.equal(k.agent.tap(), 'listening', 'her answer to the line is due, nothing after her call');
  } finally {
    c.release();
    await end(k);
  }
});

// Today's spend reached (Spend per day) closes the session with the budget card, and a lookup of hers that runs then answers nobody, as when Koe leaves Live: no held answer opens a session
// that would show the card again at every return, and the next session, once the traveller has raised the cap, starts fresh.
const textIn = (/** @type {number} */ n) => ({ promptTokenCount: n, responseTokenCount: 0, promptTokensDetails: [{ modality: 'TEXT', tokenCount: n }] });
const BUDGET = "Shiori stopped: today's budget is spent";
test("today's spend is reached as her lookup for a typed line runs: the budget card shows once, not again as it ends or at a return; her lookup is not stopped", async () => {
  const k = await liveKit([{ ...LOOKUP, usage: textIn(800_000) }, NEXT]);
  const c = calls(k);
  const cards = cardsOf(k);
  const budget = () => cards.filter((x) => x.startsWith(BUDGET)).length;
  try {
    await updateAppSettings(k.ws, { shiori: { budgets: { spendPerDay: 0.5 } } });
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => c.begun === 1, 8000);
    await until(() => k.agent.live.state === 'closed', 8000);
    assert.equal(budget(), 1, 'the card at the close');
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.equal(budget(), 1, 'none as her lookup ends');
    for (let i = 0; i < 2; i++) {
      hidden(k, true);
      await wait(300);
      hidden(k, false);
      await wait(SETTLE_MS);
    }
    assert.equal(budget(), 1, 'none at a return');
    assert.equal(k.server.connections().length, 1, 'no session opens for her answer');
    assert.equal(k.agent.live.owing, false, 'nothing of hers is kept');
    assert.equal(c.signals[0].aborted, false, 'her lookup is not "Stopped by the user"');
    await updateAppSettings(k.ws, { shiori: { budgets: { spendPerDay: 100 } } });
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(setups(k), ['fresh', 'fresh'], 'no handle: the next session starts fresh');
    assert.deepEqual(answers(k), []);
  } finally {
    c.release();
    await end(k);
  }
});

// No handle to keep (OpenAI Realtime, or a Gemini session before its first): a lookup of hers that Koe leaving Live leaves running answers nobody: the session a tap opens after it shows no
// Thinking… for it, is not closed by its sleep, and waits for no words.
for (const [what, first] of /** @type {[string, any][]} */ ([['her lookup', LOOKUP], ['her sleep', { said: 'Let me look.', audio: tone(0.2), tool: { name: 'sleep', args: {} } }]])) {
  for (const how of ['Koe leaves Live', 'the page goes out of view']) test(`OpenAI Realtime, no handle: ${what} runs as ${how}, a tap opens a session, and it ends there: that session is neither thinking for it nor closed by it`, async () => {
    const k = await liveKit([first, NEXT], { live: { type: 'openai-realtime' } });
    const c = calls(k);
    try {
      await lookupRunning(k, c);
      if (how === 'Koe leaves Live') k.agent.live.close('pathway');
      else hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      if (how !== 'Koe leaves Live') hidden(k, false);
      k.agent.tap();
      await until(() => k.agent.live.listening, 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      assert.deepEqual([k.agent.live.state, k.agent.live.listening, k.agent.live.view.name], ['open', true, 'listening'], 'the new session listens, as if the call were not there');
    } finally {
      c.release();
      await end(k);
    }
  });
}

// Kokoro's note in flight for a call of hers that reaches the user (already_told, show) as Koe leaves Live or the spend is reached, with no handle to keep: the close hands the note on and
// the call's end passes nothing on again, so the note is shown once (a pin).
for (const [why, call] of /** @type {[string, any][]} */ ([['pathway', { name: 'already_told', args: {} }], ['budget', { name: 'show', args: { card: { title: 'The fuel', text: 'Open until ten tonight.' } } }]])) {
  test(`OpenAI Realtime, no handle: her ${call.name} for Kokoro's note runs as ${why === 'pathway' ? 'Koe leaves Live' : 'the spend is reached'}: the note is handed on once and shown once (a pin)`, async () => {
    const { k, w } = await quietSession([{ tool: call }, { said: 'Okay.', audio: tone(0.1) }], { live: { type: 'openai-realtime' } });
    const c = calls(k);
    const seen = handedOn(k);
    try {
      await tell(k);
      await until(() => c.begun === 1, 8000);
      k.agent.live.close(why);
      await wait(SETTLE_MS);
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      assert.deepEqual(seen, ['note'], 'handed on once');
      assert.equal((await shown(k)).length, 1, 'shown once');
    } finally {
      c.release();
      w.stop();
      await end(k);
    }
  });
}

// A model that rests with nothing of hers running leaves a handle the next model's session does not take (#start); a session still up that connects again keeps its own handle and answers;
// with no session up and another model next, a held answer goes, as when the only model rests: nothing waits for a model.
test('a model rests while its session is up with nothing of hers running (Halves closes it, the handle kept); a tap opens the next model: a fresh session, not the first one\'s handle', async () => {
  const k = await liveKit([LOOKUP, NEXT], { live: { second: true } });
  try {
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    await until(() => k.agent.live.state === 'closed', 5000);
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    assert.deepEqual(setups(k), ['fresh', 'fresh']);
    assert.equal(k.agent.live.modelId, 'm-live2');
  } finally {
    await end(k);
  }
});

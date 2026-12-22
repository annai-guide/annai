// With Koe · Live, a lookup of hers that ends while annai is away, or while her session comes back, is answered in the session that comes back for that conversation, right after its
// setupComplete, resumed or fresh (live.js #held, #connect; spec §10.8 has the real-Gemini numbers). Every close does what main does with what she was given, Kokoro's notes and the page's
// card. The goal: the user, 2026-11-21, "live voice does not work consistently"; 2026-10-19, "we are an agent on the go possibly with spotty internet." Each test fails on main but those
// marked (a pin), which pass there too. Lines are synthetic.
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
/** From then on the clock reads `set(ms)` ahead of the real one (timers don't: only what is read with Date.now). Call undo() in the finally. @returns {{ set: (ms: number) => void, undo: () => void }} */
function skewed() {
  const real = Date.now;
  let skew = 0;
  Date.now = () => real() + skew;
  return { set: (ms) => { skew = ms; }, undo: () => { Date.now = real; } };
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
/** Her calls, each held until release(i), in the order they began. @param {any} k */
function gated(k) {
  const koe = /** @type {any} */ (k.agent.live.c.koe);
  const call = koe.liveCall.bind(koe);
  /** @type {(() => void)[]} */
  const opens = [];
  koe.liveCall = async (/** @type {any} */ c, /** @type {string} */ w, /** @type {AbortSignal} */ signal) => {
    await new Promise((r) => { opens.push(() => r(undefined)); });
    return call(c, w, signal);
  };
  return { begun: () => opens.length, release: (/** @type {number} */ i) => opens[i]?.() };
}
const spoke = async (/** @type {any} */ k, /** @type {string} */ text) => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === text);
/** Her call's answers the stand-in got, by name. @param {any} k */
const answers = (k) => got(k, 'toolResponse').flatMap((/** @type {any} */ m) => m.toolResponse.functionResponses.map((/** @type {any} */ r) => r.name));
/** What her calls' answers said (their result text), in the order sent. @param {any} k @returns {string[]} */
const results = (k) => got(k, 'toolResponse').flatMap((/** @type {any} */ m) => m.toolResponse.functionResponses.map((/** @type {any} */ r) => String(r.response.result)));
/** Each setup, resumed with a handle or fresh. @param {any} k */
const setups = (k) => got(k, 'setup').map((/** @type {any} */ m) => (m.setup.sessionResumption?.handle ? 'resume' : 'fresh'));
/** The kinds of message the stand-in got, in order. @param {any} k */
const order = (k) => k.server.received().map((/** @type {any} */ m) => Object.keys(m)[0]);
/** The kinds of message after the last setup. @param {any} k */
const afterSetup = (k) => { const o = order(k); return o.slice(o.lastIndexOf('setup') + 1); };
/** The answer went in once, as the first thing after the last setup (right after its setupComplete: nothing else went to that connection before it). @param {any} k @param {string} [name] her call's */
function inRightAfterSetup(k, name = 'list') {
  assert.deepEqual(answers(k), [name], 'her call answered once');
  const o = order(k);
  assert.equal(o[o.lastIndexOf('setup') + 1], 'toolResponse', `right after the setup of the session that came back: ${o.join(' ')}`);
}
/** A line typed, her lookup line said, and her call running (held). @param {any} k @param {ReturnType<typeof calls>} c */
async function lookupRunning(k, c) {
  await k.voice.unlock();
  k.agent.send(LINE);
  await until(() => c.begun === 1, 8000);
  await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Let me look.'), 8000);
}

for (const [name, expired] of /** @type {[string, boolean][]} */ ([['the session resumes with its handle', false], ['the resume is refused (1008 not found), so the session starts fresh', true]])) {
  test(`her lookup ends while annai is away; back in view, ${name}: its answer goes into that session right after its setupComplete, once`, async () => {
    const k = await liveKit([LOOKUP, NEXT], expired ? { server: { expired: true } } : {});
    const c = calls(k);
    try {
      await lookupRunning(k, c);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      assert.deepEqual(answers(k), [], 'no session to take it while away');
      hidden(k, false);
      await soon(async () => answers(k).length > 0, 10_000);
      assert.deepEqual(setups(k), expired ? ['fresh', 'resume', 'fresh'] : ['fresh', 'resume']);
      inRightAfterSetup(k);
      await wait(SETTLE_MS);
      await idleAtOnce(k, 5000);
      assert.deepEqual(answers(k), ['list'], 'once');
      assert.equal(micOpens(k), 0, 'the session the page opened for it has no microphone (a tap gives it one)');
    } finally {
      c.release();
      await end(k);
    }
  });
}

test('her lookup ends while her session is still opening again as the traveller comes back (a tap): its answer goes in once that session is set up, once', async () => {
  /** @type {() => void} */
  let open = () => {};
  const held = new Promise((r) => { open = () => r(undefined); });
  const k = await liveKit([LOOKUP, NEXT], { server: { holdSetup: (i) => (i === 1 ? held : undefined) } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'back with her lookup still running: nothing to say yet, no session opens');
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.server.connections().length === 2 && k.agent.live.state === 'opening', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'the session is not set up yet');
    open();
    await soon(async () => answers(k).length > 0, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'resume']);
    inRightAfterSetup(k);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), ['list'], 'once');
  } finally {
    open();
    c.release();
    await end(k);
  }
});

test('back in view with her lookup still running: the dock shows it as her work beside its Stop; it ends, a session opens for its answer, which goes in right after setupComplete, once', async () => {
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(k.agent.live.state, 'closed');
    assert.deepEqual([k.agent.state.name, k.agent.state.work], ['thinking', 'Thinking…'], 'her lookup is her work, with the Stop beside it');
    c.release();
    await soon(async () => answers(k).length > 0, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'resume']);
    inRightAfterSetup(k);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), ['list'], 'once');
  } finally {
    c.release();
    await end(k);
  }
});

// The dock shows her running lookup as her work, Thinking…, with the sign's Stop, which stops it without opening the microphone (the user, 2026-11-30, "Tap always talks": "Stop is always its own button
// beside "Thinking…" or "Working on…": it stops her without opening the microphone").
test('the dock while away with her lookup running: her work (Thinking…) beside its Stop, away and back; the Stop stops the lookup, and nothing of it is sent later', async () => {
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual([k.agent.state.name, k.agent.state.work], ['thinking', 'Thinking…'], 'away');
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.deepEqual([k.agent.state.name, k.agent.state.work], ['thinking', 'Thinking…'], 'back in view');
    k.agent.stop();
    assert.equal(c.signals[0].aborted, true, 'the Stop stops her lookup');
    c.release();
    await until(() => c.done === 1, 5000);
    await idleAtOnce(k, 5000);
    assert.equal(k.agent.state.name, 'sleeping');
    assert.equal(k.agent.state.work, undefined);
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'nothing of the stopped lookup is sent');
    assert.deepEqual(setups(k), ['fresh', 'fresh'], 'the Stop let go of the handle: the next session starts fresh');
  } finally {
    c.release();
    await end(k);
  }
});

// The closes that drop the handle and her work let go of the held answer too. With her lookup ended (its answer held) these pin that it goes with that close, and only the Stop's fails on
// main (a Stop with nothing of hers running kept the handle there); with it still running, the work check (a call's answer for a work that is gone goes nowhere).
for (const how of /** @type {const} */ (['the Stop', 'another conversation'])) {
  for (const ended of [false, true]) {
    test(`${how} while away, her lookup ${ended ? 'already ended (its answer held): the held answer goes' : 'still running: its answer goes nowhere'}, and nothing is sent later${how === 'the Stop' && ended ? '' : ' (a pin)'}`, async () => {
      const k = await liveKit([LOOKUP, NEXT]);
      const c = calls(k);
      try {
        await lookupRunning(k, c);
        hidden(k, true);
        await until(() => k.agent.live.state === 'closed', 5000);
        if (ended) {
          c.release();
          await until(() => c.done === 1, 5000);
        }
        if (how === 'the Stop') k.agent.stop(); // the phone's stop key reaches the Stop while annai is out of view
        else await k.agent.open(await createTrip(k.ws, { title: 'Carmel' }));
        c.release();
        await until(() => c.done === 1, 5000);
        hidden(k, false);
        await wait(SETTLE_MS);
        assert.equal(k.server.connections().length, 1, 'back in view, nothing is owed: no session opens');
        k.agent.tap();
        await until(() => k.agent.live.listening, 5000);
        await wait(SETTLE_MS);
        assert.deepEqual(answers(k), [], 'nothing of her lookup is sent');
        assert.deepEqual(setups(k), ['fresh', 'fresh']);
      } finally {
        c.release();
        await end(k);
      }
    });
  }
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

// A held answer is told only while it is younger than 5 minutes (HELD_MS; the ages here are absolute, 290 s and 310 s, so a bound outside that band fails): past it the session that held her call is gone (its resume is refused), and a lookup's result that old ("is it open now?") is no news.
// An answer is let go at shown() and at the connect, whichever comes first. The typed line has the page's card at its close, as on main, and the held answer adds none.
for (const [name, age, told] of /** @type {[string, number, boolean][]} */ ([['younger than the bound', 290_000, true], ['older than the bound', 310_000, false]])) {
  test(`her lookup for a typed line ends while away; the page is back ${name}: the page's card at its close, and ${told ? 'its answer goes into the session that comes back' : 'its answer is let go: no session opens for it, and none is sent later (a pin)'}`, async () => {
    const clock = skewed();
    const k = await liveKit([LOOKUP, NEXT]);
    const c = calls(k);
    const cards = cardsOf(k);
    try {
      await lookupRunning(k, c);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards, CARD, 'the page\'s card at its close');
      c.release();
      await until(() => c.done === 1, 5000);
      clock.set(age);
      hidden(k, false);
      if (told) {
        await soon(async () => answers(k).length > 0, 10_000);
        inRightAfterSetup(k);
        await wait(SETTLE_MS);
      } else {
        await wait(SETTLE_MS);
        assert.equal(k.server.connections().length, 1, 'nothing is owed: no session opens');
        k.agent.tap();
        await until(() => k.agent.live.listening, 5000);
        await wait(SETTLE_MS);
        assert.deepEqual(answers(k), [], 'the old answer is not sent into the tap\'s session either');
        assert.deepEqual(setups(k), ['fresh', 'resume']);
      }
      assert.deepEqual(cards, CARD, 'no other card');
    } finally {
      c.release();
      clock.undo();
      await end(k);
    }
  });
}

test('her lookup ends while away and the page comes back unseen by shown() a bound later (a tap): the old answer is let go as the session connects (a pin)', async () => {
  const clock = skewed();
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    clock.set(301_000);
    delete /** @type {any} */ (globalThis).document; // in view again, with no call of shown()
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'the old answer is not sent');
    assert.deepEqual(setups(k), ['fresh', 'resume']);
  } finally {
    c.release();
    clock.undo();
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

// The session a held answer opens has no microphone until a tap: with Keep my music playing off (the default) one opened with no tap would cut the traveller's music on iOS (the user, 2026-11-21:
// "whenever Shiori speaks, the music is cut off and does not return on iOS. that is not really desirable."). A tap gives it the microphone, as it does a typed line's session.
test('back in view with her lookup still running, sound unlocked, Keep my music playing off: the session that opens for its answer opens no microphone, and a tap gives it one', async () => {
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(micOpens(k), 0, 'no microphone yet');
    c.release();
    await soon(async () => answers(k).length > 0, 10_000);
    await wait(SETTLE_MS);
    assert.equal(micOpens(k), 0, 'none opened for her answer');
    assert.equal(k.agent.live.listening, false);
    assert.deepEqual(answers(k), ['list'], 'its answer went in once');
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    assert.equal(micOpens(k), 1, 'a tap gives the session its microphone');
  } finally {
    c.release();
    await end(k);
  }
});

// A silent call (show, ask, tell_kokoro, already_told, sleep) says nothing in a session of hers: its answer, held while away, opens no session by itself (page back, or a call that ended in view),
// and goes in once a session opens for another reason, with no wait for words after it.
const SILENT_LOOK = { said: 'Let me look.', audio: tone(0.2), tool: { name: 'already_told', args: {} } };
test('her silent call ends while annai is away: back in view no session opens for its answer; a tap\'s session takes it, with nothing to wait for', async () => {
  const k = await liveKit([SILENT_LOOK, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'a silent answer is no reason to open a session');
    k.agent.tap();
    await soon(async () => answers(k).length > 0, 10_000);
    inRightAfterSetup(k, 'already_told');
    await wait(2500); // longer than her wait for what she says after a call would run (SILENT_S, 1 s on this kit's clock)
    assert.deepEqual(await silences(k), [], 'a silent answer waits for no words after it');
    assert.equal(micOpens(k), 1, 'the tap\'s own microphone only');
  } finally {
    c.release();
    await end(k);
  }
});

test('her silent call ends in view with no session up (back from away): no session opens for its answer (a pin)', async () => {
  const k = await liveKit([SILENT_LOOK, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'no session opens for a silent answer');
    assert.deepEqual(answers(k), []);
  } finally {
    c.release();
    await end(k);
  }
});

// What she was given (the recap asked aloud), or Kokoro's note in flight, for the lookup her call runs as the page goes out of view: the page's close puts it back, and the session that comes
// back gets her call's answer first, then it again: in a resumed session once her words after the answer have come (here: once that wait, 1 s on this kit, has run out), in a fresh one at
// once. What real Gemini did with the repeat is in spec §10.8 (Going on).
const RECAP = { kind: 'recap', aloud: true, text: 'Tell the recap of this trip, aloud.' };
const RECAP_LOOK = { said: 'Let me pull up your recap.', audio: tone(0.2), tool: { name: 'list', args: { path: '/trip/' } } };
const FERRY_LOOK = { said: 'Let me check the ferry.', audio: tone(0.2), tool: { name: 'list', args: { path: '/ferry/' } } };
const asked = (/** @type {any} */ k) => textsIn(k).filter((x) => x.includes('Tell the recap')).length;
const RECAP_OR_NOTE = /** @type {[string, (k: any) => void, (k: any) => number][]} */ ([
  ['the recap asked aloud', (k) => k.agent.wake(RECAP), asked],
  ["Kokoro's note in flight", (k) => tell(k), (k) => notesIn(k).length],
]);
for (const [what, drive, count] of RECAP_OR_NOTE) {
  for (const [name, expired] of /** @type {[string, boolean][]} */ ([['the session resumes with its handle', false], ['the resume is refused, so the session starts fresh', true]])) {
    test(`${what}, her lookup for it runs as annai goes away and ends there; back in view, ${name}: her call's answer goes in first, then it goes in again`, async () => {
      const k = await liveKit([RECAP_LOOK, NEXT], expired ? { server: { expired: true } } : {});
      const c = calls(k);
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
        await soon(async () => answers(k).length > 0, 10_000);
        assert.deepEqual(setups(k), expired ? ['fresh', 'resume', 'fresh'] : ['fresh', 'resume']);
        inRightAfterSetup(k);
        if (expired) {
          await soon(async () => afterSetup(k).includes('clientContent'), 800); // under the 1 s wait: it is not waited on
          assert.deepEqual(afterSetup(k), ['toolResponse', 'clientContent'], 'the fresh session is not waited on: it goes in at once');
        } else {
          await wait(600); // over half of the 1 s wait
          assert.deepEqual(afterSetup(k), ['toolResponse'], 'her words after the answer are waited for first');
        }
        await soon(async () => count(k) === 2, 5000);
        await wait(SETTLE_MS);
        await idleAtOnce(k, 5000);
        assert.equal(count(k), 2, 'in again once, behind her call\'s answer');
        assert.deepEqual(answers(k), ['list']);
      } finally {
        c.release();
        await end(k);
      }
    });
  }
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

test('her lookup for a typed line runs in view and voice goes off: no card then, as it ends, or at the next line, which Koe · Chat answers; its answer stays held, and with voice back on a tap\'s session takes it first', async () => {
  const k = await liveKit([LOOKUP, NEXT], { koe: { type: { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Koe · Chat here.' } }, { name: 'sleep', input: {} }] } }] } } });
  const c = calls(k);
  const cards = cardsOf(k);
  try {
    await lookupRunning(k, c);
    await voiceOff(k);
    await wait(SETTLE_MS);
    assert.equal(k.agent.live.state, 'closed');
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.equal(k.agent.live.owing, true, 'her answer is held');
    await k.agent.send('And where do I park?');
    await soon(() => spoke(k, 'Koe · Chat here.'), 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(cards, []);
    assert.equal(k.agent.live.owing, true, "the next line's refresh, voice still off, keeps it");
    await updateAppSettings(k.ws, { voice: { mode: 'on' } });
    await k.voice.refresh();
    await soon(async () => k.agent.koeState === 'live', 3000);
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await soon(async () => answers(k).length > 0, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'resume']);
    inRightAfterSetup(k);
  } finally {
    c.release();
    await end(k);
  }
});

// The voice setting off (annai's default): a tap holds voice on for its exchange, so her lookup that ends while annai is away ends that hold, and voice off keeps her answer, at its
// close and at every refresh while voice stays off (a typed line, which Koe · Chat answers, or a bare refresh); back in view nothing opens for it, and the next tap's session takes it first.
for (const between of ['nothing', 'a typed line', 'a bare refresh']) {
  test(`voice setting off, a tap's session, her lookup ends while away; ${between} before the page is back: nothing opens at the return, and the next tap's session takes her answer first`, async () => {
    const k = await liveKit([LOOKUP, NEXT], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
    const c = calls(k);
    try {
      await voiceOff(k);
      await idleAtOnce(k);
      await k.voice.unlock();
      k.agent.tap();
      await soon(async () => k.agent.koeState === 'live' && k.agent.live.listening, 8000);
      k.agent.send(LINE);
      await until(() => c.begun === 1, 8000);
      await soon(() => spoke(k, 'Let me look.'), 8000);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      assert.equal(k.voice.on, false, "the tap's hold ended with her lookup");
      if (between === 'a typed line') await k.agent.send('And where do I park?');
      else if (between === 'a bare refresh') await k.agent.split();
      await wait(SETTLE_MS);
      assert.equal(k.agent.live.owing, true, 'her answer is held');
      hidden(k, false);
      await wait(SETTLE_MS);
      assert.equal(k.server.connections().length, 1, 'no session opens at the return with voice off');
      k.agent.tap();
      await soon(async () => answers(k).length > 0, 10_000);
      assert.deepEqual(setups(k), ['fresh', 'resume']);
      inRightAfterSetup(k);
    } finally {
      c.release();
      await end(k);
    }
  });
}

// Older than the bound, her lookup's answer is let go, untold; what she was given for it, or Kokoro's note, went back at the page's close as on main, so it goes in once back and is told,
// with no card (a pin).
for (const [what, drive, count] of RECAP_OR_NOTE) {
  test(`${what}, her lookup for it ends while away, and the page is back older than the bound: its answer is let go, and it goes in again and is told, with no card (a pin)`, async () => {
    const clock = skewed();
    const k = await liveKit([RECAP_LOOK, NEXT]);
    const c = calls(k);
    const cards = cardsOf(k);
    try {
      await k.voice.unlock();
      drive(k);
      await until(() => c.begun === 1, 8000);
      await soon(() => spoke(k, 'Let me pull up your recap.'), 8000);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      clock.set(301_000);
      hidden(k, false);
      await soon(async () => k.server.connections().length === 2, 10_000);
      await wait(2500); // her wait for what she says after an answer would run out on this kit's clock (SILENT_S): none comes
      await idleAtOnce(k, 5000);
      assert.equal(count(k), 2, 'it goes in again, so she tells it');
      assert.deepEqual(answers(k), [], 'the old answer is not sent');
      assert.deepEqual(cards, []);
      assert.equal(k.agent.live.owing, false, 'nothing is left owing');
    } finally {
      c.release();
      clock.undo();
      await end(k);
    }
  });
}

// A question asked aloud gets no card at the page's close, as on main (a spoken line they did not claim for Shiori: docs/limitations.md, the page's card entry), nor as its lookup's answer is let go (a pin).
test('her lookup for a question asked aloud ends while away, and the page is back older than the bound: its answer is let go (no session opens for it at the return), with no card (a pin)', async () => {
  const clock = skewed();
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  const cards = cardsOf(k);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    await say(k, 'where-eat');
    await until(() => c.begun === 1, 8000);
    await soon(() => spoke(k, 'Let me look.'), 8000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    clock.set(301_000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'nothing is owed: no session opens');
    assert.deepEqual(cards, []);
    assert.deepEqual(answers(k), []);
  } finally {
    c.release();
    clock.undo();
    await end(k);
  }
});

// An answer older than the bound is let go when the page comes back even where a note waits (shown() asks first): the note is told, and the typed line's one card is the page's (a pin).
test('her lookup for a typed line ends while away and a note waits: the page is back older than the bound: the old answer is let go, the note told, and the page\'s card is the one card (a pin)', async () => {
  const clock = skewed();
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  const cards = cardsOf(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards, CARD, 'the page\'s card at its close');
    tell(k);
    c.release();
    await until(() => c.done === 1, 5000);
    clock.set(301_000);
    hidden(k, false);
    await soon(async () => notesIn(k).length === 1, 10_000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'the old answer is not sent');
    assert.deepEqual(cards, CARD, 'no other card');
    assert.equal(k.agent.live.owing, false);
  } finally {
    c.release();
    clock.undo();
    await end(k);
  }
});

// Two lookups run as the page goes: A for the recap asked aloud, B for a typed line. A's answer is older than the bound when the page is back: the recap goes in again behind B's answer, B is
// told, and the typed line's one card is the page's.
for (const running of [false, true]) {
  test(`two lookups of hers, the recap's answer older than the bound when the page is back, the typed line's ${running ? 'still running' : 'held and younger'}: the recap is asked again, the line's lookup told, the page's one card${running ? ' (a pin)' : ''}`, async () => {
    const clock = skewed();
    const k = await liveKit([RECAP_LOOK, FERRY_LOOK, NEXT]);
    const g = gated(k);
    const cards = cardsOf(k);
    try {
      await k.voice.unlock();
      k.agent.wake(RECAP);
      await until(() => g.begun() === 1, 8000);
      await soon(() => spoke(k, 'Let me pull up your recap.'), 8000);
      k.agent.send('What about the ferry?');
      await until(() => g.begun() === 2, 8000);
      await soon(() => spoke(k, 'Let me check the ferry.'), 8000);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards, CARD, 'the page\'s card at its close, for the typed line');
      g.release(0); // A ends while away, held at the real clock
      await wait(SETTLE_MS);
      clock.set(301_000); // A is past the bound from here on
      if (!running) {
        g.release(1); // B ends, held, younger
        await wait(SETTLE_MS);
      }
      hidden(k, false);
      if (running) {
        await soon(async () => k.server.connections().length === 2, 10_000); // a session opens for the recap, which waits while her lookup runs
        g.release(1);
      }
      await soon(async () => answers(k).length > 0 && asked(k) === 2, 10_000);
      await wait(2500);
      await idleAtOnce(k, 5000);
      assert.deepEqual(afterSetup(k), ['toolResponse', 'clientContent'], 'her line\'s answer first, then the recap, behind it');
      assert.equal(results(k).length, 1, 'one answer went in: the recap\'s old one (the trip\'s) is let go');
      assert.match(results(k)[0], /\/ferry\//, 'the typed line\'s lookup (the ferry\'s)');
      assert.equal(asked(k), 2, 'the recap asked again');
      assert.deepEqual(cards, CARD, 'no other card');
    } finally {
      g.release(0);
      g.release(1);
      clock.undo();
      await end(k);
    }
  });
}

// An urgent note of Kokoro's goes in while her lookup for a typed line runs and is not yet said as the page goes; the lookup's answer is older than the bound when the page is back: the note
// goes in again, the old answer is let go, and the typed line's one card is the page's (a pin).
test('an urgent note goes in during her lookup for a typed line, unsaid as the page goes; back after the bound: the note again, the old answer let go, the page\'s one card (a pin)', async () => {
  const clock = skewed();
  const k = await liveKit([LOOKUP, { said: 'Two files.', audio: tone(0.2), delayMs: 60_000 }, NEXT]); // her answer to the note is not said before the page goes
  const c = calls(k);
  const cards = cardsOf(k);
  try {
    await lookupRunning(k, c);
    k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
    await until(() => notesIn(k).length === 1, 8000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards, CARD, 'the page\'s card at its close');
    c.release();
    await until(() => c.done === 1, 5000);
    clock.set(301_000);
    hidden(k, false);
    await soon(async () => notesIn(k).length === 2, 10_000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'the old answer is not sent');
    assert.deepEqual(cards, CARD, 'no other card');
  } finally {
    c.release();
    clock.undo();
    await end(k);
  }
});

// The link drops for good while her lookup for a typed line runs: the line's card (#gone), once; her lookup's answer, held, is let go once older than the bound, and no second card comes (a pin).
test('the link drops for good while her lookup for a typed line runs: the line\'s card, once; its held answer let go after the bound gives no second card (a pin)', async () => {
  const clock = skewed();
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  const cards = cardsOf(k);
  let back = () => {};
  try {
    await lookupRunning(k, c);
    back = dropForGood(k);
    await until(() => k.agent.live.state === 'closed', 8000);
    assert.deepEqual(cards, CARD, 'the line\'s card, at the drop');
    hidden(k, true);
    c.release();
    await until(() => c.done === 1, 5000);
    back();
    clock.set(301_000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'nothing is owed: no session opens');
    assert.deepEqual(answers(k), []);
    assert.deepEqual(cards, CARD, 'no second card');
  } finally {
    back();
    c.release();
    clock.undo();
    await end(k);
  }
});

// The recap's lookup runs in view and the link drops for good: that close hands the recap on (Kokoro tells it), as on main, and her lookup's answer, held, still goes into the session that
// comes back once the link is back; Gemini can tell the recap from that answer too, so it can be told twice (spec §10.8, Going on; this stand-in says nothing after an answer).
test('the recap\'s lookup runs in view and the link drops for good: the recap is handed on once, and her lookup\'s answer goes into the session that comes back', async () => {
  const k = await liveKit([RECAP_LOOK, NEXT]);
  const c = calls(k);
  const seen = handedOn(k);
  let back = () => {};
  try {
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await until(() => c.begun === 1, 8000);
    await soon(() => spoke(k, 'Let me pull up your recap.'), 8000);
    back = dropForGood(k);
    await until(() => k.agent.live.state === 'closed', 8000);
    await wait(SETTLE_MS);
    assert.deepEqual(seen, ['recap'], 'handed on at the drop');
    back();
    c.release();
    await soon(async () => answers(k).length > 0, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'resume']);
    inRightAfterSetup(k);
    await wait(SETTLE_MS);
    assert.deepEqual(seen, ['recap'], 'once');
  } finally {
    back();
    c.release();
    await end(k);
  }
});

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

// After a refused resume (#resume let the handle go) her lookup's answer is still kept, by the handle of the session her call was made in: the dock still says Thinking… with its Stop.
test('away and back, the resume refused, the page goes away again while the fresh session connects, her lookup running: the dock still shows it as her work', async () => {
  /** @type {() => void} */
  let open = () => {};
  const held = new Promise((r) => { open = () => r(undefined); });
  const k = await liveKit([LOOKUP, NEXT], { server: { expired: true, holdSetup: (i) => (i === 2 ? held : undefined) } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    k.agent.tap();
    await until(() => k.server.connections().length === 3 && k.agent.live.state === 'opening', 5000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual([k.agent.state.name, k.agent.state.work], ['thinking', 'Thinking…'], 'her lookup is her work, with the Stop beside it');
    assert.equal(k.agent.live.owing, true);
  } finally {
    open();
    c.release();
    await end(k);
  }
});

test('away and back, the resume refused, her lookup ends while the fresh session connects: its answer goes into that session right after setupComplete, once', async () => {
  /** @type {() => void} */
  let open = () => {};
  const held = new Promise((r) => { open = () => r(undefined); });
  const k = await liveKit([LOOKUP, NEXT], { server: { expired: true, holdSetup: (i) => (i === 2 ? held : undefined) } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    k.agent.tap();
    await until(() => k.server.connections().length === 3 && k.agent.live.state === 'opening', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'the fresh session is not set up yet');
    open();
    await soon(async () => answers(k).length > 0, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'resume', 'fresh']);
    inRightAfterSetup(k);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), ['list'], 'once');
  } finally {
    open();
    c.release();
    await end(k);
  }
});

// A session that opens waits for annai's own voice after its socket is up (a reminder begun as it connected: voiceOut), and her held answer goes into it only once that wait has ended and the open is
// still wanted: a close meanwhile lets the session go with the answer still held, told by the next session that comes back. Stands in for that voice by counting voiceOut's calls: #start's own, first, ends
// at once; #connect's settle, second, holds until open().
/** @param {any} k */
function reminderSpeaks(k) {
  let n = 0;
  /** @type {() => void} */
  let open = () => {};
  const gate = new Promise((r) => { open = () => r(undefined); });
  k.agent.live.c.voiceOut = () => (++n === 2 ? gate : null);
  return { open, waiting: () => n >= 2 };
}
for (const goesAway of [false, true]) {
  test(`her lookup ends while away; back in view a reminder of annai's own is said as her session is set up: its answer goes in when that is over${goesAway ? ', and the page going away meanwhile lets the session go: the next session that comes back takes it, once' : ', once'}`, async () => {
    const k = await liveKit([LOOKUP, NEXT]);
    const c = calls(k);
    /** @type {() => void} */
    let open = () => {};
    try {
      await lookupRunning(k, c);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      const speaks = reminderSpeaks(k);
      open = speaks.open;
      hidden(k, false);
      await until(() => speaks.waiting() && setups(k).length === 2, 5000);
      await wait(SETTLE_MS);
      assert.deepEqual(answers(k), [], 'the session is set up, and nothing goes into it while annai\'s voice is said');
      if (goesAway) {
        hidden(k, true);
        await until(() => k.agent.live.state === 'closed', 5000);
        open();
        await wait(SETTLE_MS);
        assert.deepEqual(answers(k), [], 'nothing was sent into the session that went');
        assert.equal(k.agent.live.owing, true, 'the answer is still held');
        hidden(k, false);
        await until(() => setups(k).length === 3, 10_000);
      } else open();
      await soon(async () => answers(k).length > 0, 10_000);
      assert.deepEqual(setups(k), goesAway ? ['fresh', 'resume', 'resume'] : ['fresh', 'resume']);
      inRightAfterSetup(k);
      await wait(SETTLE_MS);
      assert.deepEqual(answers(k), ['list'], 'once');
    } finally {
      open();
      c.release();
      await end(k);
    }
  });
}

// A second lookup of hers that ends while that session waits for annai's voice is held too, not sent into a session its opener has not confirmed.
test('two lookups of hers; the second ends as the page is back and her session waits for annai\'s own voice, and the page goes away meanwhile: the next session that comes back takes both answers', async () => {
  const k = await liveKit([RECAP_LOOK, FERRY_LOOK, NEXT]);
  const g = gated(k);
  /** @type {() => void} */
  let open = () => {};
  try {
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await until(() => g.begun() === 1, 8000);
    await soon(() => spoke(k, 'Let me pull up your recap.'), 8000);
    k.agent.send('What about the ferry?');
    await until(() => g.begun() === 2, 8000);
    await soon(() => spoke(k, 'Let me check the ferry.'), 8000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    g.release(0); // held while away
    await wait(SETTLE_MS);
    const speaks = reminderSpeaks(k);
    open = speaks.open;
    hidden(k, false);
    await until(() => speaks.waiting() && setups(k).length === 2, 10_000);
    g.release(1); // ends while the session waits for annai's voice
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'nothing goes into a session its opener has not confirmed');
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    open();
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'nothing was sent into the session that went');
    assert.equal(k.agent.live.owing, true, 'both answers are still held');
    hidden(k, false);
    await until(() => setups(k).length === 3, 10_000);
    await soon(async () => answers(k).length === 2, 10_000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), ['list', 'list'], 'once each');
    assert.deepEqual(afterSetup(k).slice(0, 2), ['toolResponse', 'toolResponse'], 'both answers first, in the session that came back');
    assert.match(results(k)[0], /\/trip\/memory\.md/, 'the first held, the recap\'s lookup (the trip\'s)');
    assert.match(results(k)[1], /not \/ferry\//, 'then the second, the line\'s lookup (the ferry\'s)');
  } finally {
    open();
    g.release(0);
    g.release(1);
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

// The voice ends as the link drops, before annai's try to connect again is due: that try has no open to wait for.
test("the link drops while her session waits for annai's own voice, and the voice ends before the reconnect begins: her held answer goes into the session that comes back, once (a pin)", async () => {
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  /** @type {() => void} */
  let open = () => {};
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    const speaks = reminderSpeaks(k);
    open = speaks.open;
    const llm = /** @type {any} */ (k.agent.live.c.llm);
    const live = llm.live;
    let made = 0;
    llm.live = async (/** @type {any[]} */ ...a) => {
      const s = await live.apply(llm, a);
      if (++made === 1) s.closed.then(() => speaks.open());
      return s;
    };
    hidden(k, false);
    await until(() => speaks.waiting() && setups(k).length === 2, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'nothing goes into the session while annai\'s voice is said');
    k.server.close(1001, 'Connection lost.');
    await soon(async () => answers(k).length > 0, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'resume', 'resume']);
    inRightAfterSetup(k);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), ['list'], 'once');
  } finally {
    open();
    c.release();
    await end(k);
  }
});

for (const drops of [1, 2, 3]) {
  test(`her held answer's session waits for a reminder of annai's own, and the link drops ${drops === 1 ? 'there' : `there and ${drops - 1} more in a row after it`}: the reminder is heard whole, the session is back and open, her answer went in first, and the line typed and Kokoro's note of the wait are each told once`, async () => {
    const k = await liveKit([LOOKUP, TOLD], { server: { onText: { match: /ferry/, turn: ANSWERED } } });
    const c = calls(k);
    const cards = cardsOf(k);
    try {
      await lookupRunning(k, c);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      cards.splice(0); // the page's card for the first line
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      const r = reminderAsItConnects(k);
      hidden(k, false);
      await dropsInTheWait(k, r, 2);
      k.agent.send(ASK);
      tell(k);
      await heardWhole(r);
      for (let n = 1; n < drops; n++) {
        await soon(async () => setups(k).length === 2 + n && afterSetup(k).length > 0, 10_000);
        k.server.close(1001, 'Connection lost.');
      }
      await soon(async () => notesIn(k).length > 0 && (await spoke(k, SAID)), 20_000);
      await wait(SETTLE_MS);
      assert.equal(k.agent.live.state, 'open');
      assert.equal(setups(k).length, 2 + drops);
      assert.deepEqual(answers(k), ['list'], 'her call answered once');
      const o = order(k);
      const back = o.indexOf('setup', o.indexOf('setup', 1) + 1); // the first that came back after the wait
      assert.equal(o[back + 1], 'toolResponse', `her answer first: ${o.join(' ')}`);
      const said = (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
      assert.deepEqual(said, ['Let me look.', ANSWERED.said, SAID], 'the line answered once, then the note told once');
      assert.equal(notesIn(k).length, 1);
      assert.deepEqual(cards, [], 'no card');
    } finally {
      c.release();
      await end(k);
    }
  });
}

// Her lookup still runs as a session opens for another reason (Kokoro's note), and ends in the wait, once the link has dropped: its answer waits with the rest and goes in first.
test("her lookup ends while the session opened for Kokoro's note waits for a reminder of annai's own and the link has dropped: her answer goes into the session that comes back, first and once, then the note", async () => {
  const k = await liveKit([LOOKUP, TOLD]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    tell(k); // out of view it waits for the page
    await wait(200);
    const r = reminderAsItConnects(k);
    hidden(k, false);
    await dropsInTheWait(k, r, 2);
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(200);
    assert.equal(r.over, false, 'the answer comes under the reminder');
    assert.deepEqual(answers(k), []);
    await heardWhole(r);
    await soon(() => spoke(k, SAID), 10_000);
    await wait(SETTLE_MS);
    assert.deepEqual(setups(k), ['fresh', 'resume', 'resume']);
    inRightAfterSetup(k);
    assert.equal(notesIn(k).length, 1, 'the note once');
  } finally {
    c.release();
    await end(k);
  }
});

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
    assert.deepEqual(setups(k), ['fresh', 'resume']);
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
        assert.deepEqual(setups(k), ['fresh', 'resume']);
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

// A close in the wait, after the drop: it is the close it is with no drop. The page going away and voice off keep her answer and the handle, for the session a return or a tap opens; the Stop, Koe leaving
// Live (its model rested or gone from the list) and the spend let go of both. Nothing connects again behind the close, once the reminder is over or before.
for (const [how, go, keeps] of /** @type {[string, (k: any) => Promise<void> | void, boolean][]} */ ([
  ['the page goes away', (k) => hidden(k, true), true],
  ['voice goes off', (k) => voiceOff(k), true],
  ["the traveller's Stop comes", (k) => k.agent.stop(), false],
  ['Koe leaves Live', (k) => k.agent.live.close('pathway'), false],
  ['the spend is reached', (k) => k.agent.live.close('budget'), false],
])) {
  test(`her held answer's session waits for a reminder of annai's own, the link drops, and ${how} in the wait: nothing connects again behind that close, and her answer is ${keeps ? 'held for the next session, which resumes and takes it once' : 'let go, with the handle'}`, async () => {
    const k = await liveKit([LOOKUP, NEXT]);
    const c = calls(k);
    try {
      await lookupRunning(k, c);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      const r = reminderAsItConnects(k);
      hidden(k, false);
      await dropsInTheWait(k, r, 2);
      await go(k);
      await until(() => k.agent.live.state === 'closed', 5000);
      r.ends(); // where the close did not stop it
      await r.said;
      await until(() => !k.agent.live.opening, 5000);
      await wait(SETTLE_MS);
      assert.equal(r.made, 1, 'nothing connects again');
      assert.equal(k.agent.live.state, 'closed');
      assert.equal(k.agent.live.owing, keeps, keeps ? 'her answer is still held' : 'nothing is held');
      if (how === 'voice goes off') {
        await updateAppSettings(k.ws, { voice: { mode: 'on' } });
        await k.voice.refresh();
        await soon(async () => k.agent.koeState === 'live', 3000);
      }
      if (how === 'the page goes away') hidden(k, false);
      else k.agent.tap();
      await until(() => r.made === 2 && k.agent.live.state === 'open', 10_000);
      await wait(SETTLE_MS);
      assert.deepEqual(setups(k), ['fresh', 'resume', keeps ? 'resume' : 'fresh']);
      if (keeps) inRightAfterSetup(k);
      else assert.deepEqual(answers(k), []);
    } finally {
      c.release();
      await end(k);
    }
  });
}

// Voice off ends the reminder first, so the open goes on a moment before voice's own close: the answer stays held through it, as voice off keeps it (spec §10.8, Going on).
test("her held answer's session waits for a reminder of annai's own, and voice goes off in the wait: her answer stays held, and the next tap's session takes it, once, with the voice setting still off", async () => {
  const k = await liveKit([LOOKUP, NEXT], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    const r = reminderAsItConnects(k);
    hidden(k, false);
    await until(() => r.made === 1 && setups(k).length === 2, 5000);
    await wait(200);
    assert.equal(k.agent.live.state, 'opening', 'it waits for the reminder');
    await voiceOff(k);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.notEqual((await r.said).cut, null, 'voice off ended the reminder');
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'nothing went into the session that closed');
    assert.equal(k.agent.live.owing, true, 'her answer is still held');
    k.agent.tap();
    await soon(async () => answers(k).length > 0, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'resume', 'resume']);
    inRightAfterSetup(k);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), ['list'], 'once');
  } finally {
    c.release();
    await end(k);
  }
});

// The model is really gone by the time annai connects again (the provider's own "not found", for the resume and for the fresh session behind it), or the link stays dead: the session ends there, and nothing goes
// on trying, for her held answer either.
for (const [what, link, made] of /** @type {[string, 'gone' | 'dead', number][]} */ ([
  ["her model is gone when annai connects again: the resume and one fresh try, by the model's id", 'gone', 3],
  ['the link stays dead: the one try', 'dead', 2],
])) {
  test(`her held answer's session waits for a reminder of annai's own, the link drops, and ${what}, then it ends and stays ended`, async () => {
    const k = await liveKit([LOOKUP, NEXT]);
    const c = calls(k);
    try {
      await lookupRunning(k, c);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      await wait(SETTLE_MS);
      const r = reminderAsItConnects(k);
      hidden(k, false);
      await dropsInTheWait(k, r, 2);
      r.link = link;
      await heardWhole(r);
      await until(() => k.agent.live.state === 'closed', 5000);
      await wait(SETTLE_MS * 2);
      assert.deepEqual(r.ids, Array(made).fill('m-live'));
      assert.equal(k.agent.live.state, 'closed');
      assert.equal(k.agent.live.view.name, 'sleeping');
      assert.equal(k.agent.live.owing, true, 'her answer waits for the next session, as after any drop it does not come back from');
    } finally {
      c.release();
      await end(k);
    }
  });
}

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
for (const held of [false, true]) {
  test(`every connection drops as soon as it is up, and ${held ? 'her held answer' : "Kokoro's note"} waits for a session: three tries, then it ends and stays ended (a pin)`, async () => {
    // The session's clock is the real one (secondMs 1000): SILENT_S is 8 s on it, so no unanswered input moves the session before the last drop.
    const k = await liveKit(held ? [LOOKUP, { silent: true }] : [{ silent: true }], { agent: { secondMs: 1000 } });
    const c = calls(k);
    const seen = handedOn(k);
    try {
      if (held) {
        await lookupRunning(k, c);
        hidden(k, true);
        await until(() => k.agent.live.state === 'closed', 5000);
        c.release();
        await until(() => c.done === 1, 5000);
        await wait(SETTLE_MS);
        assert.equal(k.agent.live.owing, true, 'held while away');
      }
      const st = dropsEveryOne(k);
      if (held) hidden(k, false);
      else tell(k);
      await until(() => st.made >= 4 && k.agent.live.state === 'closed', 20_000);
      await wait(2500); // past a fourth try's backoff (250 ms * 2^3 = 2 s on the real second), were there one
      assert.equal(st.made, 4, 'the first and three tries');
      assert.equal(k.agent.live.state, 'closed');
      assert.equal(k.agent.live.opening, null);
      assert.equal(k.agent.live.owing, false, 'nothing is left for a session');
      assert.deepEqual(seen, held ? [] : ['note'], 'a note is handed on, once');
    } finally {
      c.release();
      await end(k);
    }
  });
}

// Her lookup from before the close still runs once a session is open again (any open for another reason, say the page back with a note waiting: shown()): no turn of hers is going on in it,
// but the lookup is her work, so the dock still says Thinking… with its Stop (the Stop stops it); a tap that opens the microphone says Listening.
test('her lookup still runs when a session opens again for another reason: the dock says Thinking… with its Stop; the Stop stops it; after a tap, Listening', async () => {
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    delete /** @type {any} */ (globalThis).document;
    assert.equal(await k.agent.live.open('shown'), true); // a session with no microphone, nothing to say yet
    await wait(SETTLE_MS);
    assert.deepEqual([k.agent.live.state, k.agent.live.listening, k.agent.state.name, k.agent.state.work], ['open', false, 'thinking', 'Thinking…'], 'her lookup is her work, with the Stop beside it');
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    assert.equal(k.agent.state.name, 'listening', 'a tap that listens says so');
    k.agent.stop();
    assert.equal(c.signals[0].aborted, true, 'the Stop stops her lookup');
  } finally {
    c.release();
    await end(k);
  }
});

// A line the traveller types while the session connects again after a drop, her lookup answered in that move, and a fresh session behind a refused resume: the fresh one never saw her call,
// so nothing she says after it is due beyond her answer to the line (#connect), and a tap listens rather than cutting her.
test('a drop, a line typed while the session connects again and her lookup answered in that move, the resume refused: in the fresh session a tap listens (nothing is due after her call)', async () => {
  const k = await liveKit([LOOKUP, { said: 'Fine.', audio: tone(0.2), delayMs: 2500 }], { server: { expired: true } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    /** @type {() => void} */
    let go = () => {};
    const gate = new Promise((r) => { go = () => r(undefined); });
    let asked = 0;
    const setup = k.agent.live.c.setup;
    k.agent.live.c.setup = async () => { asked += 1; await gate; return setup(); };
    k.server.close(1001, 'Connection lost.');
    await until(() => asked === 1, 8000);
    k.agent.send('And is it open?');
    await wait(200);
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(300);
    go();
    await soon(async () => answers(k).length > 0, 10_000);
    await wait(300);
    assert.deepEqual(setups(k), ['fresh', 'resume', 'fresh']);
    const o = order(k);
    assert.deepEqual(o.slice(o.lastIndexOf('setup') + 1, o.lastIndexOf('setup') + 3), ['toolResponse', 'clientContent'], 'her call\'s answer first, then the line typed while the session connected again');
    assert.equal(k.agent.tap(), 'listening', 'her answer to the line is due, nothing after her call');
  } finally {
    c.release();
    await end(k);
  }
});

// Koe leaving Live with voice on (its model rests) lets a held answer go, handle and all. Voice off keeps it, at every refresh while it stays off: away, it goes in once the page is back
// with voice on (with voice still off, at the next tap: the voice setting's tests above).
for (const [how, goes] of /** @type {[string, boolean][]} */ ([['Koe leaves Live (Classic answers)', true], ['voice goes off and comes back', false]])) {
  test(`her lookup ends while away; ${how} meanwhile: ${goes ? 'its answer is let go, with the handle' : 'its answer is kept, and goes in once the page is back'}`, async () => {
    const k = await liveKit([LOOKUP, NEXT], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } }); // Koe · Chat answers while Live is away
    const c = calls(k);
    try {
      await lookupRunning(k, c);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      if (goes) {
        k.llm.bench.bench('m-live', 60_000);
        await k.agent.split();
        assert.equal(k.agent.koeState, 'text');
        k.llm.bench.clear('m-live');
        await k.agent.split();
        await soon(async () => k.agent.koeState === 'live', 3000);
      } else {
        await updateAppSettings(k.ws, { voice: { mode: 'off' } });
        await k.voice.refresh();
        await wait(SETTLE_MS);
        await updateAppSettings(k.ws, { voice: { mode: 'on' } });
        await k.voice.refresh();
        await soon(async () => k.agent.koeState === 'live', 3000);
      }
      assert.deepEqual(answers(k), [], 'nothing went in meanwhile');
      hidden(k, false);
      if (goes) {
        await wait(SETTLE_MS);
        assert.equal(k.server.connections().length, 1, 'no session opens for it');
        k.agent.tap();
        await until(() => k.agent.live.listening, 5000);
        await wait(SETTLE_MS);
        assert.deepEqual(answers(k), [], 'it was let go with the pathway');
        assert.deepEqual(setups(k), ['fresh', 'fresh'], 'and the handle with it: a resumed session would hold her call open');
      } else {
        await soon(async () => answers(k).length > 0, 10_000);
        inRightAfterSetup(k);
      }
    } finally {
      c.release();
      await end(k);
    }
  });
}

test('her lookup still runs when Koe leaves Live while annai is away, and ends after Live is back: its answer is let go too', async () => {
  const k = await liveKit([LOOKUP, NEXT], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    assert.equal(k.agent.koeState, 'text');
    k.llm.bench.clear('m-live');
    await k.agent.split();
    await soon(async () => k.agent.koeState === 'live', 3000);
    c.release();
    await until(() => c.done === 1, 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'no session opens for it');
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'Koe left Live while it ran: nothing is sent');
    assert.deepEqual(setups(k), ['fresh', 'fresh'], 'and no handle: a session resumed with her call open would say nothing');
  } finally {
    c.release();
    await end(k);
  }
});

// A resumed session waits for what she says after the held answer (#due.more): what waited (a note for the traveller) goes in only once her words come or the wait
// (SILENT_S, 1 s on this kit's clock) runs out; a fresh one is not waited on (live-recap-drop.test.js pins that shape).
test('her lookup ends while away, a note waits for the page: the resumed session takes the answer and waits for her words; the note goes in once that wait has run out', async () => {
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    tell(k); // a note for the traveller, waiting for the page
    c.release();
    await until(() => c.done === 1, 5000);
    hidden(k, false);
    await soon(async () => answers(k).length > 0, 10_000);
    await wait(300);
    assert.deepEqual(afterSetup(k), ['toolResponse'], 'only her call\'s answer so far: her words after it are waited for');
    await soon(async () => afterSetup(k).length > 1, 5000);
    assert.deepEqual(afterSetup(k), ['toolResponse', 'clientContent'], 'the note went in once the wait had run out');
    assert.equal(notesIn(k).length, 1);
  } finally {
    c.release();
    await end(k);
  }
});

// A drop of the session that took the answer, right after, and its connecting again: the answer is not sent into that one too (it went with the first connection only).
test('her lookup ends while away, its answer goes into the session that comes back; that session drops and connects again: the answer is not sent again', async () => {
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    hidden(k, false);
    await soon(async () => answers(k).length > 0, 10_000);
    k.server.close(1001, 'Connection lost.');
    await soon(async () => k.server.connections().length === 3 && k.agent.live.state === 'open', 15_000);
    await wait(SETTLE_MS);
    assert.deepEqual(setups(k), ['fresh', 'resume', 'resume']);
    assert.deepEqual(answers(k), ['list'], 'once');
  } finally {
    c.release();
    await end(k);
  }
});

// A held answer is sent into one session only: a later session of that conversation (another away and back, a tap) is sent nothing of it.
test('her lookup ends while away, its answer goes into the session that comes back; away again and back with a tap: that session gets no second copy', async () => {
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    hidden(k, false);
    await soon(async () => answers(k).length > 0, 10_000);
    await wait(2500);
    await idleAtOnce(k, 5000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(setups(k), ['fresh', 'resume', 'resume']);
    assert.deepEqual(answers(k), ['list'], 'once, in the first session that came back');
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

// The same spend found reached as a session opens (the cap lowered while away, or its read refused): the open ends with the card, and the answer held and the handle go with it, as at the
// close above, so the card shows once and no return opens for it again.
test("today's spend is found reached as a session opens for her held answer: the budget card shows once, not again at a return; nothing of hers is kept", async () => {
  const k = await liveKit([{ ...LOOKUP, usage: textIn(800_000) }, NEXT]);
  const c = calls(k);
  const cards = cardsOf(k);
  const budget = () => cards.filter((x) => x.startsWith(BUDGET)).length;
  try {
    await updateAppSettings(k.ws, { shiori: { budgets: { spendPerDay: 100 } } });
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    await updateAppSettings(k.ws, { shiori: { budgets: { spendPerDay: 0.5 } } });
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.equal(k.agent.live.owing, true, 'her answer is held');
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(budget(), 1, 'the card at the return');
    assert.equal(k.agent.live.owing, false, 'nothing of hers is kept');
    for (let i = 0; i < 2; i++) {
      hidden(k, true);
      await wait(300);
      hidden(k, false);
      await wait(SETTLE_MS);
    }
    assert.equal(budget(), 1, 'none at a later return');
    assert.equal(k.server.connections().length, 1, 'no session opens');
    await updateAppSettings(k.ws, { shiori: { budgets: { spendPerDay: 100 } } });
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(setups(k), ['fresh', 'fresh'], 'no handle: the next session starts fresh');
    assert.deepEqual(answers(k), [], 'her answer is let go');
  } finally {
    c.release();
    await end(k);
  }
});

// No handle to keep (OpenAI Realtime, or a Gemini session before its first): a lookup of hers that Koe leaving Live leaves running answers nobody: the session a tap opens after it shows no
// Thinking… for it, is not closed by its sleep, and waits for no words.
for (const [what, first] of /** @type {[string, any][]} */ ([['her lookup', LOOKUP], ['her sleep', { said: 'Let me look.', audio: tone(0.2), tool: { name: 'sleep', args: {} } }]])) {
  test(`OpenAI Realtime, no handle: ${what} runs as Koe leaves Live, a tap opens a session, and it ends there: that session is neither thinking for it nor closed by it`, async () => {
    const k = await liveKit([first, NEXT], { live: { type: 'openai-realtime' } });
    const c = calls(k);
    try {
      await lookupRunning(k, c);
      k.agent.live.close('pathway');
      await until(() => k.agent.live.state === 'closed', 5000);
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

// A held answer that could not open a session as it arrived waits for the next session: voice back on opens none for it, a tap's does.
test('her lookup for a typed line ends in view while voice is off; voice comes back on: no session opens for it, and the next tap\'s session takes it first, once', async () => {
  const k = await liveKit([LOOKUP, NEXT], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    await voiceOff(k);
    await until(() => k.agent.live.state === 'closed', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'no session can open while voice is off');
    assert.equal(k.agent.live.owing, true, 'her answer is held');
    await updateAppSettings(k.ws, { voice: { mode: 'on' } });
    await k.voice.refresh();
    await soon(async () => k.agent.koeState === 'live', 3000);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'voice back on opens nothing by itself');
    k.agent.tap();
    await soon(async () => answers(k).length > 0, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'resume']);
    inRightAfterSetup(k);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), ['list'], 'once');
  } finally {
    c.release();
    await end(k);
  }
});

// An open a close let go of, still settling as the answer arrives, is waited for: in view, with no tap, a session opens for the answer once it has settled.
test('her lookup ends in view while an open a close let go of (the page went away as a tap opened it) is still under way: once it has settled, a session opens for the answer', async () => {
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  /** @type {() => void} */
  let go = () => {};
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    const gate = new Promise((r) => { go = () => r(undefined); });
    let asked = 0;
    const setup = k.agent.live.c.setup;
    k.agent.live.c.setup = async () => { asked += 1; await gate; return setup(); }; // the tap's open waits here, as a slow read would hold it
    k.agent.tap();
    await until(() => asked === 1, 5000);
    hidden(k, true); // the tap's open is let go of while it waits
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'the let-go open has not settled: nothing connects yet');
    go();
    await soon(async () => answers(k).length > 0, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'resume']);
    inRightAfterSetup(k);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), ['list'], 'once');
  } finally {
    go();
    c.release();
    await end(k);
  }
});

// Her answer held and the page back on a dead link: each event that opens a session tries to connect once (the return, a tap, a typed line) and a bare refresh not at all, counted over
// SETTLE_MS after the return and the refresh and three times that after the tap and the line (no later try is looked for). With the link back, a tap's session takes the answer first.
test('her lookup ends while annai is away and the page is back on a dead link: one try to connect per return, tap or line, none at a bare refresh; with the link back a tap tells it', async () => {
  const k = await liveKit([LOOKUP, NEXT], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  const llm = /** @type {any} */ (k.agent.live.c.llm);
  const live = llm.live;
  let down = false;
  let tries = 0;
  llm.live = async (/** @type {any[]} */ ...a) => {
    if (!down) return live.apply(llm, a);
    tries += 1;
    throw new ProviderError('unreachable', 'No link.');
  };
  /** @param {() => unknown} event @param {number} ms */
  const triesFor = async (event, ms) => {
    const was = tries;
    await event();
    await wait(ms);
    return tries - was;
  };
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    down = true;
    c.release();
    await until(() => c.done === 1, 5000);
    assert.equal(await triesFor(() => hidden(k, false), SETTLE_MS), 1, 'the return');
    assert.equal(await triesFor(() => k.agent.tap(), SETTLE_MS * 3), 1, 'a tap');
    assert.equal(await triesFor(() => k.agent.send('Hello?'), SETTLE_MS * 3), 1, 'a typed line');
    assert.equal(await triesFor(() => k.agent.split(), SETTLE_MS), 0, 'a bare refresh');
    assert.equal(k.agent.live.owing, true, 'her answer is still held');
    down = false;
    k.agent.tap();
    await soon(async () => answers(k).length > 0, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'resume']);
    inRightAfterSetup(k);
  } finally {
    c.release();
    llm.live = live;
    await end(k);
  }
});

// A handle, and the answers held with it, are for the model whose session they came from: with no session up and another model next (the first one's rested), they go at the page's return,
// and a tap opens that model fresh, sent nothing of her call (Halves' own close at the pathway can't tell: an away close has cleared the model by then).
for (const ended of [true, false]) {
  test(`her lookup ${ended ? 'ends (its answer held)' : 'still runs'} while annai is away; her model rests and the next live model opens: a fresh session, with nothing of her call sent into it`, async () => {
    const k = await liveKit([LOOKUP, NEXT], { live: { second: true }, koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
    const c = calls(k);
    try {
      await lookupRunning(k, c);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      k.llm.bench.bench('m-live', 60_000);
      await k.agent.split();
      assert.equal(k.agent.koeState, 'live', 'the other model carries on');
      if (ended) {
        c.release();
        await until(() => c.done === 1, 5000);
      }
      hidden(k, false);
      await wait(SETTLE_MS);
      assert.equal(k.server.connections().length, 1, 'no session opens at the return for another model\'s answer');
      assert.equal(k.agent.live.owing, false, 'let go at the return, with the handle');
      k.agent.tap();
      await until(() => k.agent.live.listening, 5000);
      if (!ended) {
        c.release();
        await until(() => c.done === 1, 5000);
      }
      await wait(SETTLE_MS);
      assert.deepEqual(setups(k), ['fresh', 'fresh'], 'the other model is not resumed with the first one\'s handle');
      assert.equal(k.agent.live.modelId, 'm-live2');
      assert.deepEqual(answers(k), [], 'her call was made in another model\'s session');
    } finally {
      c.release();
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

// Either way her answer goes in (held for the session that connects again, or sent into it just after it is up: the same once, right after its setup, which the test does not tell apart).
for (const ended of [true, false]) {
  test(`the first model is back while a session on the second one is up, and the link drops with her lookup ending ${ended ? 'while the session connects again' : 'just as it is set up'}: the session keeps its own handle, and her answer goes in once, right after its setup (a pin)`, async () => {
    /** @type {() => void} */
    let letIn = () => {};
    const hold = new Promise((r) => { letIn = () => r(undefined); });
    const k = await liveKit([LOOKUP, NEXT], { live: { second: true }, koe: { type: { rules: [{ match: '.', reply: sleep }] } }, server: { holdSetup: (/** @type {number} */ n) => (n === 1 ? hold : undefined) } });
    const c = calls(k);
    try {
      k.llm.bench.bench('m-live', 60_000);
      await k.agent.split();
      await lookupRunning(k, c);
      assert.equal(k.agent.live.modelId, 'm-live2', 'the session is on the second model');
      k.llm.bench.clear('m-live');
      await k.agent.split();
      k.server.close(1001, 'Connection lost.');
      await soon(async () => setups(k).length === 2, 8000);
      if (ended) {
        c.release();
        await until(() => c.done === 1, 5000);
        await wait(SETTLE_MS);
        letIn();
      } else {
        letIn();
        c.release();
      }
      await soon(async () => answers(k).length > 0, 10_000);
      assert.deepEqual(setups(k), ['fresh', 'resume']);
      inRightAfterSetup(k);
      await wait(SETTLE_MS);
      assert.deepEqual(answers(k), ['list'], 'once');
    } finally {
      c.release();
      letIn();
      await end(k);
    }
  });
}

test('in view, her session closed with her lookup running and its model rests; a refresh, then the lookup ends: no session opens for the answer, and it goes with the handle; a tap opens the next model fresh', async () => {
  const k = await liveKit([LOOKUP, NEXT], { live: { second: true }, koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    await k.agent.live.close('quiet');
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'no session opens for another model\'s answer');
    assert.equal(k.agent.live.owing, false, 'let go as it arrived, with the handle');
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(setups(k), ['fresh', 'fresh']);
    assert.equal(k.agent.live.modelId, 'm-live2');
    assert.deepEqual(answers(k), []);
  } finally {
    c.release();
    await end(k);
  }
});

// The session is on the second model (the first rested); the page goes with her lookup running, the first is back by a refresh, and the lookup ends: the first is next and never saw
// her call, so the return lets the answer and the handle go and opens nothing, and a tap opens the first model fresh with nothing sent.
test('her lookup runs in a session of the second model as annai goes away; the first model is back meanwhile and the lookup ends: the return lets it go, and a tap opens the first model fresh', async () => {
  const k = await liveKit([LOOKUP, NEXT], { live: { second: true }, koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  try {
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    await lookupRunning(k, c);
    assert.equal(k.agent.live.modelId, 'm-live2');
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    k.llm.bench.clear('m-live');
    await k.agent.split();
    c.release();
    await until(() => c.done === 1, 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'no session opens at the return');
    assert.equal(k.agent.live.owing, false, 'let go at the return, with the handle');
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(setups(k), ['fresh', 'fresh']);
    assert.equal(k.agent.live.modelId, 'm-live');
    assert.deepEqual(answers(k), [], 'nothing of her call goes to a session that never saw it');
  } finally {
    c.release();
    await end(k);
  }
});

// A held answer is for the model whose session her call was made in, whether or not its handle is still there: a refused resume lets the handle go, and when the fresh try fails too (its model rests),
// the answer stays held for a model that never saw her call.
test('her lookup ends while away; the page is back, the resume is refused and the fresh try fails, so her model rests; a tap opens the next model: a fresh session, with nothing of her call sent into it', async () => {
  const k = await liveKit([LOOKUP, NEXT], { live: { second: true }, koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.equal(k.agent.live.owing, true, 'her answer is held');
    const llm = /** @type {any} */ (k.agent.live.c.llm);
    const live = llm.live;
    let tries = 0;
    llm.live = async (/** @type {any[]} */ ...a) => {
      if (++tries === 1) throw new ProviderError('not-found', 'The provider no longer has the session.'); // the resume is refused (the handle goes)
      if (tries === 2) throw new ProviderError('overloaded', 'Busy.'); // the fresh try fails: the model rests
      return live.apply(llm, a);
    };
    hidden(k, false);
    await until(() => tries === 2, 5000);
    await wait(SETTLE_MS);
    await k.agent.split();
    assert.equal(k.agent.koeState, 'live', 'the other model carries on');
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(SETTLE_MS);
    assert.equal(k.agent.live.modelId, 'm-live2');
    assert.deepEqual(answers(k), [], 'her call was made in another model\'s session');
    assert.equal(k.agent.live.owing, false, 'let go');
  } finally {
    c.release();
    await end(k);
  }
});

// The same with her lookup still running at the switch, not ended: it is kept for the handle's model too, so it goes with the handle (spec §10.8, Handles) and its answer goes into no other model's session.
test('her lookup still runs; the page is back, the resume is refused and the fresh try fails, so her model rests; a tap opens the next model, and the lookup ends in it: its answer is sent nowhere (a pin)', async () => {
  const k = await liveKit([LOOKUP, NEXT], { live: { second: true }, koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    const llm = /** @type {any} */ (k.agent.live.c.llm);
    const live = llm.live;
    let tries = 0;
    llm.live = async (/** @type {any[]} */ ...a) => {
      if (++tries === 1) throw new ProviderError('not-found', 'The provider no longer has the session.'); // the resume is refused (the handle goes)
      if (tries === 2) throw new ProviderError('overloaded', 'Busy.'); // the fresh try fails: the model rests
      return live.apply(llm, a);
    };
    hidden(k, false);
    k.agent.tap();
    await until(() => tries === 2, 5000);
    await wait(SETTLE_MS);
    await k.agent.split();
    assert.equal(k.agent.koeState, 'live', 'the other model carries on');
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await wait(SETTLE_MS);
    assert.equal(k.agent.live.modelId, 'm-live2');
    c.release();
    await until(() => c.done === 1, 5000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'her call was made in another model\'s session');
    assert.equal(k.agent.live.owing, false, 'let go');
  } finally {
    c.release();
    await end(k);
  }
});

// A session of the handle's model already opening keeps what it carries when Koe's way changes before the page's return is handled (#otherModel reads only with none up or opening).
test('her lookup ends while annai is away; back in view a tap opens her model, Koe\'s way changes to the second model as it connects, and then the return is handled: the answer goes in', async () => {
  const k = await liveKit([LOOKUP, NEXT], { live: { second: true }, koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  /** @type {() => void} */
  let go = () => {};
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    delete /** @type {any} */ (globalThis).document; // in view; its shown() comes below
    const gate = new Promise((r) => { go = () => r(undefined); });
    let asked = 0;
    const setup = k.agent.live.c.setup;
    k.agent.live.c.setup = async () => { asked += 1; await gate; return setup(); };
    k.agent.tap();
    await until(() => asked === 1, 5000);
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split(); // the second model is next; a session still opening has no model to close for
    k.agent.shown();
    await wait(SETTLE_MS);
    go();
    await soon(async () => answers(k).length > 0, 10_000);
    assert.deepEqual(setups(k), ['fresh', 'resume']);
    inRightAfterSetup(k);
  } finally {
    go();
    c.release();
    await end(k);
  }
});

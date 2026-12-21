// With Koe · Live, a call of hers (a lookup) that ends while annai is away, or while her session comes back, is answered in the session that comes back for that
// conversation: its answer is held (live.js #held) and goes in right after that session's setupComplete (#connect), resumed or fresh. Real Gemini 3.8 Live (2026-12-20):
// a session resumed with the handle still carries the open call and takes and uses its answer sent right after setupComplete (62 of 62: close or drop, away 0.5 to 295 s, 94
// resumes in all); a late answer too (32 of 32); a fresh session that never saw the call, with no conversation context, takes and uses it too (6 of 6); a handle about 5 minutes
// old is refused with 1008 "not found or expired", which #resume turns into a fresh session. A held answer goes with the closes that drop the handle and her work (the Stop,
// another conversation, Start fresh, Erase, her sleep) and with Koe leaving Live; it is let go once older than the handle's life (HELD_MS); only where the provider gives resume
// handles is it held; the session opened for it has no microphone before her words; the page's close gives no card for a lookup whose answer is held. While away with her lookup running, the dock shows it as her work (Thinking…) with the sign's Stop, which stops it (the user, 2026-11-30, "Tap always talks":
// "Stop is always its own button beside "Thinking…" or "Working on…": it stops her without opening the microphone"). The goal: the user, 2026-11-21, "live voice
// does not work consistently"; 2026-10-19, "we are an agent on the go possibly with spotty internet." Each test fails on main but those marked (a pin). Lines are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce, micOpens } from './agent-kit.js';
import { liveKit, tone, got, soon, sleep, say } from './koe-live-kit.js';
import { textsIn, notesIn, tell, silences } from './live-flight-kit.js';
import { createTrip } from '../../src/core/scopes.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { HELD_MS } from '../../src/core/koe/live.js';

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
/** Each card LiveKoe raises, by title (Halves' own list drops one identical to the one before within 5 s). @param {any} k @returns {string[]} */
function cardsOf(k) {
  const live = k.agent.live;
  const real = live.c.notice;
  /** @type {string[]} */
  const own = [];
  live.c.notice = (/** @type {any} */ n) => {
    own.push(n.title);
    return real(n);
  };
  return own;
}
const CARD = ["Koe's live voice was interrupted"];
/** The clock runs `by` ms ahead from now (timers don't: only what is read with Date.now). Call undo() last. @returns {{ by: (ms: number) => void, undo: () => void }} */
function skewed() {
  const real = Date.now;
  let skew = 0;
  Date.now = () => real() + skew;
  return { by: (ms) => { skew = ms; }, undo: () => { Date.now = real; } };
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
/** Her call's answers the stand-in got, by name. @param {any} k */
const answers = (k) => got(k, 'toolResponse').flatMap((/** @type {any} */ m) => m.toolResponse.functionResponses.map((/** @type {any} */ r) => r.name));
/** Each setup, resumed with a handle or fresh. @param {any} k */
const setups = (k) => got(k, 'setup').map((/** @type {any} */ m) => (m.setup.sessionResumption?.handle ? 'resume' : 'fresh'));
/** The kinds of message the stand-in got, in order. @param {any} k */
const order = (k) => k.server.received().map((/** @type {any} */ m) => Object.keys(m)[0]);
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

// The closes that drop the handle and her work let go of the held answer too. Main sends no such answer at all, so these pass there (a pin), but for the Stop after her lookup
// ended: on main a Stop with nothing of hers running kept the handle, and the next session resumed; a held answer is hers, so the Stop now lets go of both. Those with her
// lookup already ended fail where a held answer outlives that close; those with it still running pin the work check (a call's answer for a work that is gone goes nowhere).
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

// A held answer is told only while it is younger than HELD_MS (the handle's life): later it is a lookup's result the traveller may take as current ("is it open now?"), and Gemini keeps
// nothing of the turn either. An answer is let go at shown() and at the connect, whichever comes first.
for (const [name, age, told] of /** @type {[string, number, boolean][]} */ ([['younger than the bound', HELD_MS - 100_000, true], ['older than the bound', HELD_MS + 1000, false]])) {
  test(`her lookup ends while away; the page is back ${name}: ${told ? 'its answer goes into the session that comes back' : 'its answer is let go: no session opens for it, and none is sent later'}`, async () => {
    const clock = skewed();
    const k = await liveKit([LOOKUP, NEXT]);
    const c = calls(k);
    const cards = cardsOf(k);
    try {
      await lookupRunning(k, c);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards, [], 'none at the page going away: her answer is kept');
      c.release();
      await until(() => c.done === 1, 5000);
      clock.by(age);
      hidden(k, false);
      if (told) {
        await soon(async () => answers(k).length > 0, 10_000);
        inRightAfterSetup(k);
        assert.deepEqual(cards, []);
      } else {
        await wait(SETTLE_MS);
        assert.equal(k.server.connections().length, 1, 'nothing is owed: no session opens');
        assert.deepEqual(cards, CARD, 'one card: nothing was kept for it, so it says to ask again');
        k.agent.tap();
        await until(() => k.agent.live.listening, 5000);
        await wait(SETTLE_MS);
        assert.deepEqual(answers(k), [], 'the old answer is not sent into the tap\'s session either');
        assert.deepEqual(setups(k), ['fresh', 'resume']);
      }
    } finally {
      c.release();
      clock.undo();
      await end(k);
    }
  });
}

test('her lookup ends while away and the page comes back unseen by shown() a bound later (a tap): the old answer is let go as the session connects', async () => {
  const clock = skewed();
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    c.release();
    await until(() => c.done === 1, 5000);
    clock.by(HELD_MS + 1000);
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

// Only where the provider gives a resume handle (Gemini Live's) is her call's answer held: OpenAI Realtime has none, so a session that comes back is a fresh one that never saw the call, and
// an output for a call id it doesn't know is refused there (community reports: "Tool call ID ... not found in conversation"; not run here, no key). There the answer goes nowhere, as on main.
test('OpenAI Realtime, no resume handle: her lookup ends while annai is away: its answer is not held (no dock Stop for it, no session for it, nothing sent later)', async () => {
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

// The session a held answer opens listens to nobody before her words: with Keep my music playing off (the default) a microphone opened with no tap would cut the traveller's music on
// iOS (the user, 2026-11-21: "whenever Shiori speaks, the music is cut off and does not return on iOS. that is not really desirable."), and the spec's note rule has such a session
// listen once she has spoken (§10.8, Opening). A tap gives it the microphone, as it does a typed line's session.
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

test('her silent call ends in view with no session up (back from away): no session opens for its answer', async () => {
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

// What she was given (the recap asked aloud) for the lookup her call runs: the page goes out of view as it runs, and the session that comes back gets its answer, which she tells the recap
// from (real Gemini: it takes and uses such an answer). The recap is not put back to go in once more behind it (it would be told twice); a session that comes back without the handle
// never saw it, so it is asked there, beside the answer (real Gemini 3.8 Live, 2026-12-06: told 4 of 5).
const RECAP = { kind: 'recap', aloud: true, text: 'Tell the recap of this trip, aloud.' };
const RECAP_LOOK = { said: 'Let me pull up your recap.', audio: tone(0.2), tool: { name: 'list', args: { path: '/trip/' } } };
const asked = (/** @type {any} */ k) => textsIn(k).filter((x) => x.includes('Tell the recap')).length;
for (const [name, expired] of /** @type {[string, boolean][]} */ ([['the session resumes with its handle: it is asked once', false], ['the resume is refused, so a fresh session that never saw it: it is asked there too', true]])) {
  test(`the recap asked aloud, her lookup for it runs as annai goes away and ends there; back in view, ${name}`, async () => {
    const k = await liveKit([RECAP_LOOK, NEXT], expired ? { server: { expired: true } } : {});
    const c = calls(k);
    try {
      await k.voice.unlock();
      k.agent.wake(RECAP);
      await until(() => c.begun === 1, 8000);
      await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Let me pull up your recap.'), 8000);
      assert.equal(asked(k), 1);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      hidden(k, false);
      await soon(async () => answers(k).length > 0, 10_000);
      await wait(2500); // her wait for what she says after the answer runs out on this kit's clock (SILENT_S), and what waits goes in then
      await idleAtOnce(k, 5000);
      assert.deepEqual(answers(k), ['list']);
      assert.equal(asked(k), expired ? 2 : 1, expired ? 'asked again in the fresh session, which never saw it' : 'not asked again behind the answer that carries it');
    } finally {
      c.release();
      await end(k);
    }
  });
}

// What she was given while her call runs is still Koe's to say if Koe leaves Live meanwhile (voice off): Halves hands it on, as it does a wake that waits (#notes) for the page.
test('the recap asked aloud, her lookup for it runs as annai goes away; voice goes off meanwhile: the recap is handed on, once', async () => {
  const k = await liveKit([RECAP_LOOK, NEXT]);
  const c = calls(k);
  try {
    /** @type {any[]} */
    const seen = [];
    const owed = k.agent.live.c.owed;
    k.agent.live.c.owed = (/** @type {any[]} */ notes) => { seen.push(...notes); return owed(notes); };
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await until(() => c.begun === 1, 8000);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Let me pull up your recap.'), 8000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(seen, [], 'not yet');
    await updateAppSettings(k.ws, { voice: { mode: 'off' } });
    await k.voice.refresh();
    await wait(SETTLE_MS);
    assert.equal(seen.length, 1, 'handed on once');
    assert.equal(seen[0].kind, 'recap');
  } finally {
    c.release();
    await end(k);
  }
});

// Kokoro's note for the user that went in and isn't passed on is kept in flight the same way (#owed.sent, not put back to go in once more: close's #again), and goes back to wait where the
// session that comes back is fresh.
for (const [name, expired] of /** @type {[string, boolean][]} */ ([['the session resumes with its handle: it is told in once', false], ['the resume is refused, so a fresh session that never saw it: it goes in there too', true]])) {
  test(`Kokoro's note is in flight, her lookup for it runs as annai goes away and ends there; back in view, ${name}`, async () => {
    const k = await liveKit([RECAP_LOOK, NEXT], expired ? { server: { expired: true } } : {});
    const c = calls(k);
    try {
      await k.voice.unlock();
      tell(k);
      await until(() => c.begun === 1, 8000);
      await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Let me pull up your recap.'), 8000);
      assert.equal(notesIn(k).length, 1);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      hidden(k, false);
      await soon(async () => answers(k).length > 0, 10_000);
      await wait(2500);
      await idleAtOnce(k, 5000);
      assert.deepEqual(answers(k), ['list']);
      assert.equal(notesIn(k).length, expired ? 2 : 1, expired ? 'asked again in the fresh session, which never saw it' : 'not sent again behind the answer that carries it');
    } finally {
      c.release();
      await end(k);
    }
  });
}

// A held answer let go untold (older than HELD_MS, or Koe leaves Live) never loses what was kept for it: the recap she was given, or Kokoro's note in flight, goes in again and is told in its
// place; with none kept, one card says to ask again. (The same put-back a session that comes back without the handle does.)
for (const [name, drive, check] of /** @type {[string, (k: any) => void, (k: any) => Promise<void>][]} */ ([
  ['the recap asked aloud', (k) => k.agent.wake(RECAP), async (k) => assert.equal(asked(k), 2, 'the recap is asked again, so she tells it')],
  ["Kokoro's note in flight", (k) => tell(k), async (k) => assert.equal(notesIn(k).length, 2, 'the note goes in again, so she tells it')],
])) {
  test(`${name}, her lookup for it ends while away, and the page is back older than the bound: its answer is let go, and what was kept for it is told in its place, no card`, async () => {
    const clock = skewed();
    const k = await liveKit([RECAP_LOOK, NEXT]);
    const c = calls(k);
    const cards = cardsOf(k);
    try {
      await k.voice.unlock();
      drive(k);
      await until(() => c.begun === 1, 8000);
      await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Let me pull up your recap.'), 8000);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      c.release();
      await until(() => c.done === 1, 5000);
      clock.by(HELD_MS + 1000);
      hidden(k, false);
      await soon(async () => k.server.connections().length === 2, 10_000);
      await wait(2500); // her wait for what she says after an answer would run out on this kit's clock (SILENT_S): none comes
      await idleAtOnce(k, 5000);
      await check(k);
      assert.deepEqual(answers(k), [], 'the old answer is not sent');
      assert.deepEqual(cards, [], 'what was kept is told: no card');
      assert.equal(k.agent.live.owing, false, 'nothing is left owing');
    } finally {
      c.release();
      clock.undo();
      await end(k);
    }
  });
}

// The same, for a question she was asked aloud: nothing was kept for it, so one card says to ask again (a typed line's is pinned with the bound above).
test('her lookup for a question asked aloud ends while away, and the page is back older than the bound: its answer is let go, with one card and no session', async () => {
  const clock = skewed();
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  const cards = cardsOf(k);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    await say(k, 'where-eat');
    await until(() => c.begun === 1, 8000);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Let me look.'), 8000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards, [], 'none at the page going away: her answer is kept');
    c.release();
    await until(() => c.done === 1, 5000);
    clock.by(HELD_MS + 1000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.equal(k.server.connections().length, 1, 'nothing is owed: no session opens');
    assert.deepEqual(cards, CARD);
    assert.deepEqual(answers(k), []);
  } finally {
    c.release();
    clock.undo();
    await end(k);
  }
});

// An answer older than the bound is let go when the page comes back even where a note waits (shown() asks first), and the card comes once.
test('her lookup ends while away and a note waits: the page is back older than the bound: the answer is let go once, with one card, and the note is told', async () => {
  const clock = skewed();
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  const cards = cardsOf(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    tell(k);
    c.release();
    await until(() => c.done === 1, 5000);
    clock.by(HELD_MS + 1000);
    hidden(k, false);
    await soon(async () => notesIn(k).length === 1, 10_000);
    await wait(SETTLE_MS);
    assert.deepEqual(answers(k), [], 'the old answer is not sent');
    assert.deepEqual(cards, CARD, 'one card');
    assert.equal(k.agent.live.owing, false);
  } finally {
    c.release();
    clock.undo();
    await end(k);
  }
});

// An answer let go when Koe leaves Live while annai is away: a typed line's lookup gets the card too (none came at the page's close, her answer being kept), and what was kept (the recap)
// is handed on with the close, as every close but the page's does.
test('her lookup for the recap asked aloud runs as annai goes away; Koe leaves Live meanwhile: the recap is handed on, once, with no card', async () => {
  const k = await liveKit([RECAP_LOOK, NEXT], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  const cards = cardsOf(k);
  try {
    /** @type {any[]} */
    const seen = [];
    const owed = k.agent.live.c.owed;
    k.agent.live.c.owed = (/** @type {any[]} */ notes) => { seen.push(...notes); return owed(notes); };
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await until(() => c.begun === 1, 8000);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Let me pull up your recap.'), 8000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    assert.equal(k.agent.koeState, 'text');
    await wait(SETTLE_MS);
    assert.deepEqual(seen.map((w) => w.kind), ['recap'], 'handed on once');
    assert.deepEqual(cards, []);
  } finally {
    c.release();
    await end(k);
  }
});

test('her lookup for a typed line runs as annai goes away; Koe leaves Live meanwhile and its answer is let go: one card, at that close', async () => {
  const k = await liveKit([LOOKUP, NEXT], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  const c = calls(k);
  const cards = cardsOf(k);
  try {
    await lookupRunning(k, c);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards, []);
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    assert.equal(k.agent.koeState, 'text');
    assert.deepEqual(cards, CARD, 'at the pathway close');
    c.release();
    await until(() => c.done === 1, 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    assert.deepEqual(cards, CARD, 'and no second one');
    assert.equal(k.server.connections().length, 1, 'no session opens');
  } finally {
    c.release();
    await end(k);
  }
});

// Koe leaving Live with her call open or its answer held lets go of the handle too: a session that resumed would carry a call nobody answers, and be silent.
test('her lookup runs as Koe leaves Live (in view), and ends after: the next session starts fresh, with nothing sent into it', async () => {
  const k = await liveKit([LOOKUP, NEXT]);
  const c = calls(k);
  try {
    await lookupRunning(k, c);
    k.agent.live.close('pathway');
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
  } finally {
    c.release();
    await end(k);
  }
});

test('Koe leaves Live with nothing of hers open or held: the handle stays (a tap resumes)', async () => {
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

// A refused resume (#resume cleared the handle), the fresh session still connecting as the page goes away again, her lookup still running: its answer is still kept (the call's own session
// had a handle), so the dock still says Thinking… with its Stop.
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

// Her lookup from before the close still runs once a session is open again (any open for another reason, say the page back with a note waiting: shown()): no turn of hers is going on in it,
// but the lookup is her work, so the dock still says Thinking… with its Stop (the Stop stops it); a tap that opens the microphone says Listening, as in a session whose own turn a tap cut.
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

// Koe leaving Live (its model rests, Live chosen off) lets go of what Live was to tell: a held answer is not sent into the next live session, nor is a lookup's that ends after. Voice off keeps it
// (voice comes back to the same session, within the bound).
for (const [how, goes] of /** @type {[string, boolean][]} */ ([['Koe leaves Live (Classic answers)', true], ['voice goes off and comes back', false]])) {
  test(`her lookup ends while away; ${how} meanwhile: ${goes ? 'its answer is let go' : 'its answer is kept, and goes in with the next session'}`, async () => {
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
  } finally {
    c.release();
    await end(k);
  }
});

// A resumed session waits for what she says after the held answer (#due.more, as at a drop's resume): what waited (a note for the traveller) goes in only once her words come or the wait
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
    const after = () => { const o = order(k); return o.slice(o.lastIndexOf('setup') + 1); };
    await wait(300);
    assert.deepEqual(after(), ['toolResponse'], 'only her call\'s answer so far: her words after it are waited for');
    await soon(async () => after().length > 1, 5000);
    assert.deepEqual(after(), ['toolResponse', 'clientContent'], 'the note went in once the wait had run out');
    assert.equal(notesIn(k).length, 1);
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

// A line the traveller sent into Koe's live voice (typed, a photo, a tapped choice, a heard line they claimed for Shiori, a hand-over), then the page goes out of view (the
// phone locked, another app in front) before anything of hers answered it: the session closes there (its microphone never runs unseen), and the line gets the card every other end
// of a session gives it, "Koe's live voice was interrupted" with "If no answer comes, send your message again.", at that close and once. The page's close lets go of every line of theirs: nothing says
// one again once the page is back, and no later session is sent one as an input (the next session's setup lists it with the conversation so far, as it lists every line)
// (the user, 2026-11-21: "live voice does not work consistently"; chief's decisions C747, C765, C766 and C767, 2026-12-14, not the user's words: the known limitation "A line sent to Koe's
// live voice gets a card, and no line is put back, when the page goes out of view before anything of hers answers it"). What says so is the line's own entry (live.js #notes): she has begun on it where a reply
// of hers answers a wait (#answers: her real words, her turn ending, a card or a question shown), so a line she has begun to answer gets no card; "Let me check" and its lookup are no beginning, so the card comes while
// the lookup runs and until her words after it, or 8 s of none where no tap stopped her, and a set (#coming) covers a line still on its way in, which any close ends. A line a
// close took first (their own Stop, another conversation, a dead link at the line's own open, which has its own card) gets none of the page's either. Each test fails on main, but the ones
// marked (a pin). Lines are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce, inTime, micOpens, assertStopOpenedNoMic, assertDockNotListening } from './agent-kit.js';
import { liveKit, tone, texts, soon, got, say } from './koe-live-kit.js';
import { silences } from './live-flight-kit.js';

/** Lets the promise chains a close started run to their end, so a no-microphone check reads a settled state (a chain of setImmediate turns, longer than the chains are). */
const flush = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
import { ProviderError } from '../../src/core/llm/contract.js';
import { createTrip } from '../../src/core/scopes.js';

const LINE = 'Is the museum open?';
const LINE2 = 'And the cafe next door?';
const ANSWER = 'It opens at nine.';
const CARD = [["Koe's live voice was interrupted", 'If no answer comes, send your message again.']];
/** Her answer that never comes while the test runs. */
const LATE = { said: ANSWER, audio: tone(0.2), delayMs: 100_000 };
const NEXT = { said: ANSWER, audio: tone(0.2) };
const LOOKUP = { tool: { name: 'list', args: { path: '/trip/' } } };
const notes = (/** @type {any} */ k) => k.notices.map((/** @type {any} */ n) => [n.title, n.body]);
/**
 * liveKit, with LiveKoe's own cards counted as it raises them (k.own): Halves' list (k.notices) drops a card identical to the one before it within 5 s (#notice), which
 * would hide a second card for the same line, so "once" counts here. @param {any[]} turns @param {any} [o]
 */
async function kit(turns, o) {
  const k = /** @type {any} */ (await liveKit(turns, o));
  const live = k.agent.live;
  const real = live.c.notice;
  k.own = [];
  live.c.notice = (/** @type {any} */ n) => {
    k.own.push([n.title, n.body]);
    return real(n);
  };
  return k;
}
/**
 * What the traveller is shown, after checking that it is all LiveKoe raised: no card hidden as a repeat, none raised and not shown. Kokoro's own toast for work another conversation's
 * opening cut (loop.js #paused) is left out: on a slow host her turn on the line still runs then, and the toast is true. @param {any} k
 */
function cards(k) {
  const shown = notes(k).filter(([title]) => !title.startsWith('Shiori was in the middle of something'));
  assert.deepEqual(k.own, shown, 'the cards LiveKoe raised are the ones shown, each once');
  return shown;
}
/** Each call of LiveKoe's send() as it is made, to wait for one by its own promise. @param {any} k @returns {Promise<boolean>[]} */
function watchSends(k) {
  const live = k.agent.live;
  const fn = live.send.bind(live);
  /** @type {Promise<boolean>[]} */
  const calls = [];
  live.send = (/** @type {any[]} */ ...a) => {
    const p = fn(...a);
    calls.push(p);
    return p;
  };
  return calls;
}
const spoken = async (/** @type {any} */ k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
const sent = (/** @type {any} */ k, line = LINE) => texts(k).filter((t) => t.includes(line)).length;
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
// The fixed waits, each of one of two sizes. They are slack, not measures: an event is waited on by `until`, `soon`, `idleAtOnce` or `inTime`, and a fixed wait is left only for something that must not
// come (a card, a line sent), or that is already under way and ends of itself (a connect's end, a turn's end), with no event to wait on. A wait too short fails a test that holds (a positive
// check) or lets a bug through (a negative one); too long only costs time.
// SETTLE_MS: what goes over the loopback socket to the stand-in: a session's connect and setup, a line's send, a turn's end. Measured 2026-12-14, with 28 test processes running at once on this
// 32-core host (about 2,100 opens): a line sent to a closed session reached the stand-in in 4 ms (median) and 63 ms (worst), and a tap's session was listening in 4 ms and 253 ms. 800 ms is over three times the worst.
const SETTLE_MS = 800;
// SLACK_MS: what LiveKoe does in its own process, in the microtasks that follow an event (a connect's end, the page's close and its return). A card at the page's close is not waited for: close() decides it in the
// same call, through Halves' synchronous list, so it is asserted at once. koe-live-kit.js measured the kit's first wait (idleAtOnce, in memory) at 47.8 ms at the worst, at a load average of about 155 (1,530 waits,
// 2026-11-22). 300 ms is over six times that.
const SLACK_MS = 300;
/** The page out of view (the app on visibilitychange to hidden), or back in view. @param {any} k @param {boolean} on */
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
/** Back in view: nothing of the line goes in again, and a session a later tap opens gets nothing stale. @param {any} k @param {number} went the times the line went in before */
async function backAndTap(k, went) {
  hidden(k, false);
  await wait(SETTLE_MS);
  await idleAtOnce(k);
  assert.equal(sent(k), went, 'back in view, the line is not said again');
  k.agent.tap();
  await until(() => k.agent.live.listening, 5000);
  await wait(SETTLE_MS);
  assert.equal(sent(k), went, 'a session a tap opens later gets no stale line');
  assert.equal(texts(k).filter((t) => t.includes('typed')).length, went);
}
/** Holds send()'s config read after its open, once, until release(). @param {any} k */
function holdRead(k) {
  const llm = /** @type {any} */ (k.agent.live.c.llm);
  const real = llm.config.bind(llm);
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  const st = { held: 0, release: () => release() };
  llm.config = async (/** @type {any[]} */ ...a) => {
    if (!st.held && k.agent.live.state === 'open' && String(new Error().stack).includes('LiveKoe.send')) {
      st.held += 1;
      await gate;
    }
    return real(...a);
  };
  return st;
}
/** Her tool calls wait for release(), then run; came: how many. @param {any} k */
function heldCalls(k) {
  const koe = /** @type {any} */ (k.agent.live.c.koe);
  const call = koe.liveCall.bind(koe);
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  const st = { came: 0, release: () => release() };
  koe.liveCall = async (/** @type {any[]} */ ...a) => {
    st.came += 1;
    await gate;
    return call(...a);
  };
  return st;
}
/** A connect's setup held until release(): the first only. @returns {{ holdSetup: (n: number) => Promise<unknown> | undefined, release: () => void }} @param {number} n */
function heldSetup(n) {
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  return { holdSetup: (i) => (i === n ? held : undefined), release: () => release() };
}

for (const [name, mic] of /** @type {[string, boolean][]} */ ([['no microphone', false], ['the microphone listening', true]])) {
  test(`a line in (${name}), the page out of view before anything of hers: the line's card at the close, once; back, nothing is said again`, async () => {
    const k = await kit([LATE, NEXT]);
    try {
      if (mic) {
        k.agent.tap();
        await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
      } else await k.voice.unlock();
      k.agent.send(LINE);
      await until(() => sent(k) === 1, 5000);
      hidden(k, true);
      hidden(k, true); // pagehide after visibilitychange
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards(k), CARD);
      assert.equal(k.platform.mic.isOpen(), false, 'no microphone runs unseen');
      await backAndTap(k, 1);
      assert.deepEqual(cards(k), CARD, 'one card');
    } finally {
      await end(k);
    }
  });
}

test('a photo with no words, and a tapped choice, the page out of view before anything of hers: the line\'s card', async () => {
  for (const kind of ['photo', 'choice']) {
    const k = await kit([LATE, NEXT]);
    try {
      await k.ws.write(k.trip, '/files/p.webp', new TextEncoder().encode('4032x3024'), { author: 'user', type: 'image/webp', meta: { width: 4032, height: 3024 } });
      await k.voice.unlock();
      if (kind === 'photo') k.agent.send('', { photos: [{ path: '/trip/files/p.webp' }] });
      else k.agent.send(LINE, { chose: true });
      await until(() => texts(k).length === 1, 5000);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards(k), CARD, kind);
    } finally {
      await end(k);
    }
  }
});

test("the page out of view while the line's session still connects: the card, and no later session is sent the line", async () => {
  const h = heldSetup(0);
  const k = await kit([NEXT, NEXT], { server: { holdSetup: h.holdSetup } });
  try {
    await k.voice.unlock();
    const sends = watchSends(k);
    k.agent.send(LINE);
    await until(() => k.server.connections().length === 1, 5000);
    hidden(k, true);
    h.release();
    await inTime(sends[0], "the line's send never ended", 5000);
    assert.equal(await sends[0], false, 'the line was sent into no session');
    assert.deepEqual(cards(k), CARD);
    await backAndTap(k, 0);
    assert.deepEqual(cards(k), CARD);
  } finally {
    h.release();
    await end(k);
  }
});

test("the page out of view and back within a moment, while the line's own open still reads its setup: the card, and the line is sent into no session", async () => {
  const k = await kit([NEXT, NEXT]);
  try {
    await k.voice.unlock();
    const live = /** @type {any} */ (k.agent.live);
    const real = live.c.setup;
    /** @type {() => void} */
    let release = () => {};
    const gate = new Promise((r) => { release = () => r(undefined); });
    let calls = 0;
    live.c.setup = async (/** @type {any[]} */ ...a) => {
      calls += 1;
      if (calls === 1) await gate;
      return real(...a);
    };
    k.agent.send(LINE);
    await until(() => calls === 1, 5000);
    hidden(k, true);
    hidden(k, false); // away and back within a moment
    await wait(SLACK_MS); // what the page's close and its return start in the microtasks after them (shown()) has begun before the held setup is let go
    release();
    await wait(SETTLE_MS);
    await idleAtOnce(k);
    assert.deepEqual(cards(k), CARD);
    assert.equal(sent(k), 0);
  } finally {
    await end(k);
  }
});

// The count of a line on its way in (#coming) ends at the page's first close: a second close of the same session, with the page back between, finds nothing to give a card for. LiveKoe's own
// cards are counted (k.own), as Halves' list shows one of two equal cards within 5 s (#notice), and a slow link keeps the two closes further apart than that.
test("the page out of view twice while the line's session still connects (back in view between): one card for the one line", async () => {
  const h = heldSetup(0);
  const k = await kit([NEXT, NEXT], { server: { holdSetup: h.holdSetup } });
  try {
    await k.voice.unlock();
    const sends = watchSends(k);
    k.agent.send(LINE);
    await until(() => k.server.connections().length === 1, 5000);
    hidden(k, true);
    assert.deepEqual(k.own, CARD, "the line's card at the first close");
    hidden(k, false);
    hidden(k, true);
    assert.deepEqual(k.own, CARD, 'the page going again gives no second card for the same line');
    h.release();
    await inTime(sends[0], "the line's send never ended", 5000);
    assert.equal(await sends[0], false, 'the line was sent into no session');
    assert.deepEqual(k.own, CARD, 'and none as the open ends');
    await wait(SETTLE_MS); // a line wrongly put in would reach the stand-in
    assert.equal(sent(k), 0);
  } finally {
    h.release();
    await end(k);
  }
});

test("the page out of view inside send()'s reads after its open (and back inside them): the card, and the line is never queued for a later session", async () => {
  for (const backInside of [false, true]) {
    const k = await kit([NEXT, NEXT]);
    try {
      await k.voice.unlock();
      const h = holdRead(k);
      const sends = watchSends(k);
      k.agent.send(LINE);
      await until(() => h.held === 1, 5000);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      if (backInside) hidden(k, false);
      h.release();
      await inTime(sends[0], "the line's send never ended", 5000);
      assert.equal(await sends[0], false, 'the line was sent into no session');
      if (backInside) hidden(k, true);
      assert.deepEqual(cards(k), CARD, `back inside them: ${backInside}`);
      await backAndTap(k, 0);
      assert.deepEqual(cards(k), CARD);
    } finally {
      await end(k);
    }
  }
});

test("the page out of view inside send()'s reads, then back, and a tap's session up before they end: the card, and the line is sent into no session", async () => {
  const k = await kit([NEXT, NEXT]);
  try {
    await k.voice.unlock();
    const h = holdRead(k);
    k.agent.send(LINE);
    await until(() => h.held === 1, 5000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    k.agent.tap();
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening, 5000);
    h.release();
    await wait(SETTLE_MS); // a line wrongly put in would reach the stand-in
    assert.equal(sent(k), 0, "the tap's session has no line");
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

test("the page out of view inside send()'s reads, a tap's session up and a newer line in it before they end: the older line's reads end leaving the newer line's mark, so the page's close gives the newer line its card too", async () => {
  const k = await kit([LATE, LATE]);
  try {
    await k.voice.unlock();
    const h = holdRead(k);
    k.agent.send(LINE);
    await until(() => h.held === 1, 5000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(k.own, CARD, "the first line's card at the close");
    hidden(k, false);
    k.agent.tap();
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening, 5000);
    k.agent.send(LINE2);
    await until(() => sent(k, LINE2) === 1, 5000);
    h.release();
    await wait(SETTLE_MS); // the released reads' end would reach the session, and a line wrongly put in the stand-in
    assert.equal(sent(k), 0, 'the first line was sent into no session');
    assert.equal(k.agent.live.state, 'open');
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(k.own, [...CARD, ...CARD], "and the newer line's card at the next close"); // not cards(k): Halves shows one of two equal cards within 5 s (#notice)
  } finally {
    await end(k);
  }
});

test("the conversation switched inside send()'s reads with the page in view, and a session up for the new one before they end: no session of it is sent the line, and no card (a pin)", async () => {
  const k = await kit([NEXT, NEXT]);
  try {
    await k.voice.unlock();
    const h = holdRead(k);
    k.agent.send(LINE);
    await until(() => h.held === 1, 5000);
    await k.agent.open(await createTrip(k.ws, { title: 'Other' }));
    k.agent.tap();
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening, 5000);
    h.release();
    await wait(SETTLE_MS); // as above
    assert.equal(sent(k), 0, 'no session of the new conversation was sent the line');
    assert.deepEqual(cards(k), []);
  } finally {
    await end(k);
  }
});

// Halves says the line wasn't saved (#alongside's notSaved), and Koe never had it: that card is the one notice. The failed send leaves nothing behind (its count ends with the call),
// and the mark is set only as a line goes in, so a page close afterwards gives no card of its own.
test("send()'s reads throw, then the page goes out of view: the line wasn't saved and Koe never had it, one notice, and the page's close adds no card (a pin)", async () => {
  const k = await kit([NEXT]);
  try {
    await k.voice.unlock();
    const llm = k.agent.live.c.llm;
    const real = llm.config.bind(llm);
    let thrown = false;
    llm.config = async (/** @type {any[]} */ ...a) => {
      if (!thrown && k.agent.live.state === 'open' && String(new Error().stack).includes('LiveKoe.send')) {
        thrown = true;
        throw new Error('The read failed.');
      }
      return real(...a);
    };
    k.agent.send(LINE);
    await until(() => thrown, 5000);
    await idleAtOnce(k);
    assert.equal(k.agent.live.state, 'open', 'the session is still up');
    assert.equal(sent(k), 0, 'Koe never had the line');
    assert.deepEqual(notes(k), [["Something for Shiori wasn't saved", 'The read failed.']], "Halves' card for the failed send, and none of LiveKoe's yet");
    assert.deepEqual(k.own, []);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(k.own, [], "no card of LiveKoe's at the page's close");
    await backAndTap(k, 0);
    assert.deepEqual(k.own, []);
    assert.deepEqual(notes(k), [["Something for Shiori wasn't saved", 'The read failed.']], 'one notice');
  } finally {
    await end(k);
  }
});

test("a line sent on an open the Stop let go, a conversation switch, then a second line: the first never goes in and its open ending leaves the second line's mark, so the page's close gives the second line its card", async () => {
  const k = await kit([LATE, NEXT]);
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  try {
    await k.voice.unlock();
    const live = /** @type {any} */ (k.agent.live);
    const real = live.c.setup;
    let calls = 0;
    live.c.setup = async (/** @type {any[]} */ ...a) => {
      calls += 1;
      if (calls === 1) await gate; // the tap's open reads its setup until the test lets it
      return real(...a);
    };
    const sends = watchSends(k);
    k.agent.tap();
    await until(() => calls === 1, 5000);
    k.agent.stop(); // the stop lets the open go, its setup still being read: a line's open waits for it
    assert.equal(k.agent.live.listening, false, 'the open was let go: nothing listens');
    assertStopOpenedNoMic(k, 0);
    assertDockNotListening(k);
    k.agent.send(LINE);
    await until(() => sends.length === 1, 5000);
    await k.agent.open(await createTrip(k.ws, { title: 'Other' })); // a close of the let-go open's session: the first line's open ends false when it is let go
    k.agent.send(LINE2);
    await until(() => sends.length === 2, 5000);
    release();
    assert.equal(await sends[0], false, 'the first line is no longer this session\'s');
    assert.equal(await sends[1], true, 'the second line went in');
    await until(() => sent(k, LINE2) === 1, 5000);
    assertStopOpenedNoMic(k, 0); // read after the open was released and the lines went in: the held open did not come back to open a microphone
    assertDockNotListening(k);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD, "the second line's card at the close");
  } finally {
    release();
    await end(k);
  }
});

// The first line's open ends false after a close moved the generation, with a second line (sent with the page out) still counted: the first line's end gives no card of its own
// (send checks its generation before it asks for one), or the second line would have two.
test("a line's open let go by the Stop, a conversation switch, the page out of view, and a second line sent into the same wait: the first line's open ending adds no card, and the second line has its one", async () => {
  const k = await kit([NEXT, NEXT]);
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  try {
    await k.voice.unlock();
    const live = /** @type {any} */ (k.agent.live);
    const real = live.c.setup;
    let calls = 0;
    live.c.setup = async (/** @type {any[]} */ ...a) => {
      calls += 1;
      if (calls === 1) await gate; // the tap's open reads its setup until the test lets it
      return real(...a);
    };
    const sends = watchSends(k);
    k.agent.tap();
    await until(() => calls === 1, 5000);
    k.agent.stop(); // the stop lets the open go, its setup still being read: a line's open waits for it
    assert.equal(k.agent.live.listening, false, 'the open was let go: nothing listens');
    assertStopOpenedNoMic(k, 0);
    assertDockNotListening(k);
    k.agent.send(LINE);
    await until(() => sends.length === 1, 5000);
    await k.agent.open(await createTrip(k.ws, { title: 'Other' })); // a close: the first line's count ends with it
    hidden(k, true);
    assert.deepEqual(k.own, [], 'no count left for the page to find');
    k.agent.send(LINE2);
    await until(() => sends.length === 2, 5000);
    release();
    assert.equal(await sends[0], false);
    assert.equal(await sends[1], false);
    assert.deepEqual(k.own, CARD, "the second line's card at its failed send, and no other");
    assert.equal(sent(k, LINE) + sent(k, LINE2), 0, 'no line went into a session');
    assertStopOpenedNoMic(k, 0); // after the release: the held open did not come back to open a microphone
    assertDockNotListening(k);
  } finally {
    release();
    await end(k);
  }
});

test('a line sent with the page already out of view: the card', async () => {
  const k = await kit([NEXT, NEXT]);
  try {
    await k.voice.unlock();
    hidden(k, true);
    k.agent.send(LINE);
    await until(() => k.own.length === 1, 5000);
    assert.deepEqual(cards(k), CARD);
    await backAndTap(k, 0);
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

test("a silent session's fresh one still connecting as the page goes: the card", async () => {
  const h = heldSetup(1);
  const k = await kit([{ silent: true }, NEXT, NEXT], { server: { holdSetup: h.holdSetup } });
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => k.server.connections().length === 2, 15_000);
    hidden(k, true);
    h.release();
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD); // decided at the close
    await backAndTap(k, 1); // its waits are the held connect's end
    assert.deepEqual(cards(k), CARD, 'one card, as the let-go connect ends too');
  } finally {
    h.release();
    await end(k);
  }
});

test("a silent session's first line goes into the fresh one again, a second waits behind it, and the page goes out of view before anything of hers: one card for both, and once back neither goes in (a note of Kokoro's and a wake do)", async () => {
  const k = await kit([{ silent: true }, LOOKUP, NEXT, NEXT]);
  const h = heldCalls(k);
  try {
    await k.voice.unlock();
    const sends = watchSends(k);
    k.agent.send(LINE);
    await until(() => sent(k) === 1, 5000);
    await until(() => h.came === 1, 15_000); // silent: the rescue's fresh session has the line, and looks it up
    k.agent.send(LINE2);
    await until(() => sends.length === 2, 5000);
    await sends[1]; // the second line waits behind the first
    await wait(SLACK_MS);
    assert.deepEqual(cards(k), []);
    assert.equal(await k.agent.live.note('Sunset is in 30 minutes.', 'append'), true, 'a note of Kokoro\'s waits behind her answer, in a session open');
    assert.equal(await k.agent.live.wake({ kind: 'trigger', text: 'The museum closes at five.' }), true, 'so does a wake');
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD, 'the card, once');
    h.release(); // the lost session's look-up ends
    hidden(k, false);
    await soon(async () => texts(k).some((t) => t.includes('Sunset')), 8000);
    await idleAtOnce(k);
    assert.deepEqual([sent(k), sent(k, LINE2)], [2, 0], 'neither, which the card was for, is sent by annai itself');
    assert.equal(texts(k).filter((t) => t.includes('Sunset')).length, 1, "Kokoro's note goes in once, back");
    assert.equal(texts(k).filter((t) => t.includes('closes at five')).length, 1, 'and so does the wake');
    assert.deepEqual(cards(k), CARD, 'and still one card');
  } finally {
    h.release();
    await end(k);
  }
});

test("a silent session's first line goes into the fresh one again, and its answer has begun as the page goes, a second line behind it: the card, for the second, and once back only a note of Kokoro's goes in", async () => {
  // Her words are sent only once the call has ended (goOn), so the first is answered and only the second is owed: the card is for it.
  const k = await kit([{ silent: true }, LOOKUP, NEXT, NEXT], { pace: 1 });
  const h = heldCalls(k);
  try {
    await k.voice.unlock();
    const sends = watchSends(k);
    k.agent.send(LINE);
    await until(() => sent(k) === 1, 5000);
    await until(() => h.came === 1, 15_000);
    k.agent.send(LINE2);
    await until(() => sends.length === 2, 5000);
    await sends[1];
    h.release();
    await soon(async () => got(k, 'toolResponse').length === 1, 5000);
    k.server.goOn({ said: ANSWER, audio: tone(1.5) });
    await soon(async () => k.agent.live.view.name === 'speaking', 8000);
    assert.equal(await k.agent.live.note('Sunset is in 30 minutes.', 'append'), true, "a note of Kokoro's waits behind her answer");
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD, 'nothing answered the second');
    hidden(k, false);
    await soon(async () => texts(k).some((t) => t.includes('Sunset')), 8000); // what waited goes in once back, in one turn: the first line would be in it
    await idleAtOnce(k);
    assert.deepEqual([sent(k), sent(k, LINE2)], [2, 0], 'neither is sent by annai itself');
    assert.equal(texts(k).filter((t) => t.includes('Sunset')).length, 1, "Kokoro's note goes in once, back");
    assert.deepEqual(cards(k), CARD, 'and still one card');
  } finally {
    h.release();
    await end(k);
  }
});

test("a silent session's first line is answered by the fresh one, the second goes in after it, and the page goes out of view before her answer to that: the card, once, and nothing says it again", async () => {
  const k = await kit([{ silent: true }, { ...LOOKUP, andThen: true }, NEXT, LATE, NEXT]);
  const h = heldCalls(k);
  try {
    await k.voice.unlock();
    const sends = watchSends(k);
    k.agent.send(LINE);
    await until(() => sent(k) === 1, 5000);
    await until(() => h.came === 1, 15_000);
    k.agent.send(LINE2);
    await until(() => sends.length === 2, 5000);
    await sends[1];
    h.release();
    await soon(async () => sent(k, LINE2) === 1, 8000); // the second line goes in once her answer to the first is over
    assert.equal(sent(k), 2);
    assert.deepEqual(cards(k), [], 'none before the page goes');
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD, 'she has not answered the second');
    hidden(k, false);
    await wait(SETTLE_MS);
    await idleAtOnce(k);
    assert.deepEqual([sent(k), sent(k, LINE2)], [2, 1], 'nothing is said again');
    assert.equal(k.server.connections().length, 2, 'no session opens for it');
    assert.deepEqual(cards(k), CARD, 'and still one card');
  } finally {
    h.release();
    await end(k);
  }
});

test('a lookup of hers and no words yet, the page out of view: the card', async () => {
  const k = await kit([{ ...LOOKUP, andThen: true }, LATE, NEXT]);
  try {
    await k.voice.unlock();
    const koe = /** @type {any} */ (k.agent.live.c.koe);
    const call = koe.liveCall.bind(koe);
    let done = 0;
    koe.liveCall = async (/** @type {any[]} */ ...a) => {
      const r = await call(...a);
      done += 1;
      return r;
    };
    k.agent.send(LINE);
    await until(() => done === 1, 5000);
    await soon(async () => got(k, 'toolResponse').length === 1, 5000); // the call's answer is in: her words after it are due (#due.more)
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

test('two lines and an urgent note after them, nothing of hers yet, the page out of view: one card', async () => {
  const k = await kit([LATE, LATE, LATE]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => sent(k) === 1, 5000);
    k.agent.send(LINE2);
    await until(() => sent(k, LINE2) === 1, 5000);
    k.agent.live.note('Sunset is in 30 minutes.', 'immediate');
    await until(() => texts(k).some((t) => t.includes('Sunset')), 5000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

test('no card where something of hers came before the page went: her answer whole (with the microphone or without), her words after a lookup, a card, a question, a word to Kokoro or an already_told of hers alone (a pin)', async () => {
  for (const [name, turns, mic] of /** @type {[string, any[], boolean][]} */ ([
    ['whole', [NEXT], false],
    ['whole, the microphone listening', [NEXT], true],
    ['after a lookup', [{ ...LOOKUP, andThen: true }, NEXT], false],
  ])) {
    const k = await kit(turns);
    try {
      if (mic) {
        k.agent.tap();
        await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
      } else await k.voice.unlock();
      k.agent.send(LINE);
      await soon(async () => (await spoken(k)).includes(ANSWER), 8000);
      await idleAtOnce(k);
      assert.equal(k.agent.live.state, 'open', name);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      hidden(k, false);
      await idleAtOnce(k); // back in view, shown() has nothing to say
      assert.deepEqual(cards(k), [], name);
    } finally {
      await end(k);
    }
  }
  for (const [name, tool] of /** @type {[string, { name: string, args: any }][]} */ ([
    ['a card of hers alone', { name: 'show', args: { card: { title: 'The museum', text: 'It opens at ten.' } } }],
    ['a question of hers alone', { name: 'ask', args: { question: 'Do you want the museum or the cafe?', options: ['The museum', 'The cafe'] } }],
    ['a word of hers to Kokoro alone', { name: 'tell_kokoro', args: { text: 'They ask whether the museum is open.' } }],
    ['an already_told of hers alone', { name: 'already_told', args: {} }],
  ])) {
    // Told that there is no new note she owes an answer still; real Gemini gives its mark for quiet, which is one.
    const k = await kit(tool.name === 'already_told' ? [{ tool, andThen: true }, { said: '<no speech>{pause}' }] : [{ tool }]);
    try {
      k.agent.tap();
      await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
      k.agent.send(LINE);
      await until(() => sent(k) === 1, 5000);
      await soon(async () => got(k, 'toolResponse').length === 1, 8000); // her call is answered: one still running counts (#tools; leftover)
      await idleAtOnce(k);
      assert.equal(k.agent.live.state, 'open', name);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards(k), [], name);
    } finally {
      await end(k);
    }
  }
});

test("no card of the page's where another close took the line first: their own Stop, another conversation, a dead link at the line's own open (its own card, once) (a pin)", async () => {
  let k = await kit([LATE]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    k.agent.send(LINE);
    await until(() => sent(k) === 1, 5000);
    const micBefore = micOpens(k);
    k.agent.stop();
    await until(() => k.agent.live.state === 'closed', 5000);
    await flush(); // what the close left to settle has run before the checks
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    hidden(k, true);
    assert.deepEqual(cards(k), [], 'their own Stop');
  } finally {
    await end(k);
  }
  k = await kit([LATE]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => sent(k) === 1, 5000);
    await k.agent.open(await createTrip(k.ws, { title: 'Other' }));
    await idleAtOnce(k);
    hidden(k, true);
    assert.deepEqual(cards(k), [], 'another conversation');
  } finally {
    await end(k);
  }
  k = await kit([NEXT]);
  try {
    await k.voice.unlock();
    k.llm.live = async () => { throw new ProviderError('unreachable', 'No link.'); };
    k.agent.send(LINE);
    await soon(async () => notes(k).length === 1, 5000);
    await idleAtOnce(k);
    hidden(k, true);
    hidden(k, false);
    await idleAtOnce(k); // back in view, shown() has nothing to say: no session opens
    assert.deepEqual(cards(k), [["Koe's live voice couldn't start", 'If no answer comes, send your message again.']], 'a dead link at the open: its own card only');
  } finally {
    await end(k);
  }
});

// Their own Stop closes the session while a line's send() still waits in its reads (the line goes in nowhere, and gets no card of the page's: their own Stop gives none); the page going
// before those reads end finds no count left for that line, and the page going again once they have ended still finds none: the send's end leaves the count (zero since the close) alone,
// as it is no longer in the generation the send began in.
test("their own Stop closes the session while a line's send() waits in its reads, and the page goes out of view before they end and again after: no card of the page's (a Stop's close gives none) (a pin)", async () => {
  const k = await kit([LATE, NEXT]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    const h = holdRead(k);
    const sends = watchSends(k);
    k.agent.send(LINE);
    await until(() => h.held === 1, 5000);
    const micBefore = micOpens(k);
    k.agent.stop();
    await until(() => k.agent.live.state === 'closed', 5000);
    await flush(); // what the close left to settle has run before the checks
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    hidden(k, true);
    assert.deepEqual(k.own, [], 'none at the page going out of view');
    h.release();
    await inTime(sends[0], "the line's send never ended", 5000); // its value is not asserted: that it is false is pinned above, and this test holds on main, whose send() there returns true
    assert.deepEqual(cards(k), [], 'none as the reads end');
    hidden(k, false);
    hidden(k, true);
    assert.deepEqual(cards(k), [], 'none at the page going again: the ended send left the count at zero');
  } finally {
    await end(k);
  }
});

test('after the card, the line sent again in view is answered, and the page going then gives no second card', async () => {
  const k = await kit([LATE, NEXT]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => sent(k) === 1, 5000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    await idleAtOnce(k);
    k.agent.send(LINE);
    await soon(async () => (await spoken(k)).includes(ANSWER), 8000);
    await idleAtOnce(k);
    assert.equal(sent(k), 2);
    hidden(k, true);
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

// From live-away-next, which said the line again: what holds with the card too.
test('a line whose answer had begun when the page went out of view: nothing goes in again once it is back, and no card (a pin)', async () => {
  const k = await kit([{ said: ANSWER, audio: tone(1.5) }], { pace: 1 });
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await soon(async () => k.server.connections().length === 1 && k.agent.live.view.name === 'speaking', 5000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    hidden(k, false);
    await wait(SETTLE_MS);
    await idleAtOnce(k);
    assert.equal(sent(k), 1);
    assert.equal(k.server.connections().length, 1, 'no session opens for it');
    assert.deepEqual(cards(k), []);
  } finally {
    await end(k);
  }
});

test('a line sent from a page out of view: its card at the send, once, and, another conversation opened before the page is back, no session opens for it and nothing is said once back', async () => {
  const k = await kit([NEXT]);
  try {
    await k.voice.unlock();
    hidden(k, true);
    k.agent.send(LINE);
    await until(() => k.own.length === 1, 5000);
    await idleAtOnce(k); // the turn for the line has ended: opened while it runs, annai's own card on what she was in the middle of comes too
    assert.deepEqual(cards(k), CARD);
    await k.agent.open(await createTrip(k.ws, { title: 'Other' }));
    hidden(k, false);
    await wait(SETTLE_MS);
    await idleAtOnce(k);
    assert.equal(sent(k), 0);
    assert.equal(k.server.connections().length, 0);
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

test('a line she meets with a lookup that runs past the silent limit: nothing is sent again meanwhile (a pin)', async () => {
  const k = await kit([LOOKUP, NEXT]);
  try {
    await k.voice.unlock();
    const koe = /** @type {any} */ (k.agent.live.c.koe);
    const call = koe.liveCall.bind(koe);
    koe.liveCall = async (/** @type {any[]} */ ...a) => {
      await wait(2500); // SILENT_S is a second here: this is two and a half times it
      return call(...a);
    };
    k.agent.send(LINE);
    await soon(async () => got(k, 'toolResponse').length > 0, 10_000);
    assert.equal(sent(k), 1);
    assert.equal(k.server.connections().length, 1, 'no fresh session for it');
  } finally {
    await end(k);
  }
});

// The design check's pins (2026-12-14; live.js #away): the mark is set as the line goes in and ends where her reply answers a wait; a count covers its way in; her calls are the session's own state.
const SAID_FIRST = { said: 'Let me check.', audio: tone(0.3), tool: { name: 'list', args: { path: '/trip/' } }, andThen: true };
/** Counts her calls as they are answered, and holds the first until release() where asked. @param {any} k @param {boolean} [hold] */
function calls(k, hold = false) {
  const koe = /** @type {any} */ (k.agent.live.c.koe);
  const call = koe.liveCall.bind(koe);
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  const st = { begun: 0, done: 0, release: () => release() };
  koe.liveCall = async (/** @type {any[]} */ ...a) => {
    st.begun += 1;
    if (hold && st.begun === 1) await gate;
    const r = await call(...a);
    st.done += 1;
    return r;
  };
  return st;
}

// Her instructions ask for a word or two aloud before every call but already_told and sleep (instructions.js KOE_LIVE), so this is the commonest shape of a lookup.
test('"Let me check." aloud, then a lookup, the page out of view before her answer: the card, and the answer of a call still running goes nowhere', async () => {
  for (const running of [false, true]) {
    const k = await kit([SAID_FIRST, LATE, NEXT]);
    const c = calls(k, running);
    try {
      await k.voice.unlock();
      k.agent.send(LINE);
      await until(() => (running ? c.begun === 1 : c.done === 1), 8000);
      await soon(async () => (await spoken(k)).includes('Let me check.'), 8000); // her words, which come in the stand-in's turn before the call, are in, and the call runs (running) or is answered with nothing said after it yet
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards(k), CARD, running ? 'the call still running' : 'the call answered, her answer not begun');
      c.release();
      if (running) {
        await until(() => c.done === 1, 5000);
      }
      await backAndTap(k, 1);
      assert.equal(got(k, 'toolResponse').length, running ? 0 : 1, 'nothing of the call into a later session');
      assert.deepEqual(cards(k), CARD, 'one card');
    } finally {
      c.release();
      await end(k);
    }
  }
});

// A lookup still running at the page's close gives the card, with her words before it or without; its answer is never sent. Her answer not yet begun as the page goes is the test above's (LATE).
for (const [name, first, flavour] of /** @type {[string, any, any][]} */ ([
  ['a lookup alone, no words before it', LOOKUP, {}],
  ['"Let me check." aloud, then a lookup', SAID_FIRST, {}],
  ['"Let me check." aloud, then a lookup, on OpenAI Realtime (a pin)', SAID_FIRST, { live: { type: 'openai-realtime' } }],
])) {
  test(`${name}, still running as the page goes out of view: the card, and its answer is never sent`, async () => {
    const k = await kit([first, NEXT], flavour);
    const c = calls(k, true);
    try {
      await k.voice.unlock();
      k.agent.send(LINE);
      await until(() => c.begun === 1, 8000);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards(k), CARD);
      c.release();
      await until(() => c.done === 1, 5000);
      hidden(k, false);
      await wait(SETTLE_MS);
      assert.deepEqual(k.server.received().filter((/** @type {any} */ m) => m.toolResponse || (m.type === 'conversation.item.create' && m.item?.type === 'function_call_output')), []);
      assert.deepEqual(cards(k), CARD, 'and none later');
    } finally {
      c.release();
      await end(k);
    }
  });
}

// A tap hushes her; it takes what she has begun on, and a line of theirs she has not stays: it was her talk they stopped, not their question (main gave the card).
test('a line typed while she talks, then a tap to hush her, then the page out of view before she answers it: the card', async () => {
  const k = await kit([{ said: ANSWER, audio: tone(5), endAt: 200 }, LATE], { pace: 1 });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => k.agent.live.view.name === 'speaking', 8000);
    await wait(SETTLE_MS);
    k.agent.send(LINE2);
    await soon(async () => sent(k, LINE2) === 1, 8000);
    k.agent.tap();
    await wait(SLACK_MS);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

// The silent limit ends the wait and the session is at rest: after a tap the line they typed is unanswered still, and is not let go with the rest.
test('the same, and no answer comes within the silent limit before the page goes out of view: the card', async () => {
  const k = await kit([{ said: ANSWER, audio: tone(5), endAt: 200 }, LATE], { pace: 1, agent: { secondMs: 1000 } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => k.agent.live.view.name === 'speaking', 8000);
    await wait(SETTLE_MS);
    k.agent.send(LINE2);
    await soon(async () => sent(k, LINE2) === 1, 8000);
    k.agent.tap();
    await soon(async () => (await silences(k)).length === 1, 15_000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

test('"Let me check.", the lookup back, then a tap, then the page out of view before her answer: the card', async () => {
  const k = await kit([SAID_FIRST, LATE], { pace: 1, agent: { secondMs: 1000 } }); // her answer's limit is 8 s, not the test clock's 1 s: a loaded host can't run it out before the page is hidden
  const c = calls(k);
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send(LINE);
    await soon(async () => c.done === 1 && (await spoken(k)).includes('Let me check.'), 8000);
    k.agent.tap();
    await wait(SLACK_MS);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

// No provider promises her words come before the call they stand beside: written after it, "Let me check." answered the line, and the lock gave no card.
test('"Let me check." written after her look-up is done, the page out of view before her answer: the card', async () => {
  const k = await kit([{ ...SAID_FIRST, andThen: false, audio: tone(1), saidAt: 300 }, LATE], { pace: 1, agent: { secondMs: 1000 } });
  const c = calls(k);
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send(LINE);
    await soon(async () => c.done === 1 && got(k, 'toolResponse').length === 1, 8000);
    await wait(SETTLE_MS); // her words have come, the call long done
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

test('a lookup answered and then nothing of hers for the silent limit, the page out of view after it: no card (the wait for her words after a call has run out, as in view) (a pin)', async () => {
  const k = await kit([LOOKUP, NEXT]);
  const c = calls(k);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => c.done === 1, 8000);
    await soon(async () => (await k.events(['error'])).some((/** @type {any} */ e) => e.data.kind === 'live-silent' && e.data.message.includes("of a tool's answer")), 8000); // the wait for her words after a call ran out (#silent): SILENT_S is a second here
    assert.equal(k.agent.live.state, 'open');
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), []);
  } finally {
    await end(k);
  }
});

// The design table's row "Silent action call (mark_done), page goes at once": a call that only records (a Self tool) adds no speech, but it is not one of the calls that answer silently (SILENT), so it
// is a call like a lookup: her words after it are due, and the page's close within that wait gives the card (the same card as for a lookup, until her words after it, or 8 s of none where no tap stopped her).
test('a silent action call of hers (mark_done) and no words after it yet, the page out of view at once: the card', async () => {
  const k = await kit([{ tool: { name: 'mark_done', args: { done: 'the museum question' } } }, NEXT]);
  const c = calls(k);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => c.done === 1, 8000);
    await soon(async () => got(k, 'toolResponse').length === 1, 5000); // the call's answer is in: her words after it are due (#due.more)
    assert.ok((await k.events(['tool.result'])).some((/** @type {any} */ e) => e.data.name === 'mark_done'), 'the call ran');
    assert.equal(k.agent.live.state, 'open');
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

test("the line's own open throws (a settings read the phone refuses), then the page goes out of view: one notice, and the page's close adds no card (a pin)", async () => {
  const k = await kit([NEXT, NEXT]);
  try {
    await k.voice.unlock();
    const v = /** @type {any} */ (k.agent.live.c.voice);
    const real = v.settings.bind(v);
    let thrown = false;
    v.settings = async (/** @type {any[]} */ ...a) => {
      if (!thrown && k.agent.live.state === 'opening') {
        thrown = true;
        throw new Error('The settings read failed.');
      }
      return real(...a);
    };
    k.agent.send(LINE);
    await until(() => thrown, 5000);
    await soon(async () => notes(k).length === 1, 5000); // the failed send's notice is raised in the microtasks after the throw
    await idleAtOnce(k);
    assert.deepEqual(notes(k), [["Something for Shiori wasn't saved", 'The settings read failed.']]);
    hidden(k, true);
    assert.deepEqual(k.own, [], "no card of LiveKoe's for a line Koe never had");
    assert.equal(sent(k), 0);
  } finally {
    await end(k);
  }
});

test("a line whose read throws while a second line is in the same session: the second line's card at the page's close", async () => {
  const k = await kit([LATE, LATE]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE2);
    await until(() => sent(k, LINE2) === 1, 5000);
    const llm = k.agent.live.c.llm;
    const real = llm.config.bind(llm);
    let thrown = false;
    llm.config = async (/** @type {any[]} */ ...a) => {
      if (!thrown && String(new Error().stack).includes('LiveKoe.send')) {
        thrown = true;
        throw new Error('The read failed.');
      }
      return real(...a);
    };
    k.agent.send(LINE);
    await until(() => thrown, 5000);
    await idleAtOnce(k);
    assert.deepEqual(k.own, []);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(k.own, CARD, "the second line's wait still ran");
  } finally {
    await end(k);
  }
});

test("no card in a session no line of theirs went into: a note of Kokoro's in flight as the page goes (a pin)", async () => {
  const k = await kit([LATE, NEXT]);
  try {
    await k.voice.unlock();
    assert.equal(await k.agent.live.note('Sunset is in 30 minutes.', 'append'), true);
    await until(() => texts(k).some((t) => t.includes('Sunset')), 5000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), []);
  } finally {
    await end(k);
  }
});

test("a line she answered, then what annai tells her of its own words (which asks for nothing), the page out of view within that wait: no card (a pin)", async () => {
  const k = await kit([NEXT, LATE]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await soon(async () => (await spoken(k)).includes(ANSWER), 8000);
    await idleAtOnce(k);
    await soon(async () => k.agent.live.told(['The museum is on your left.']), 5000); // goes in once the session is at rest
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), []);
  } finally {
    await end(k);
  }
});

test("a line she answered, then a note of Kokoro's for them in flight as the page goes: no card, and the note is said once back (a pin)", async () => {
  const k = await kit([NEXT, LATE, NEXT]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await soon(async () => (await spoken(k)).includes(ANSWER), 8000);
    await idleAtOnce(k);
    assert.equal(await k.agent.live.note('Sunset is in 30 minutes.', 'append', { kind: 'note', text: 'a note from Kokoro', note: 'Sunset is in 30 minutes.', from: 'kokoro', mode: 'append', why: 'tell_koe' }), true);
    await until(() => texts(k).some((t) => t.includes('Sunset')), 5000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), []);
    hidden(k, false);
    await soon(async () => texts(k).filter((t) => t.includes('Sunset')).length === 2, 8000);
    await idleAtOnce(k);
    assert.equal(sent(k), 1, 'the line is not said again');
    assert.deepEqual(cards(k), []);
  } finally {
    await end(k);
  }
});

test('a line she answered, her turn over (the session at rest), the page out of view: no card, with the microphone listening too (a pin)', async () => {
  for (const mic of [false, true]) {
    const k = await kit([NEXT]);
    try {
      if (mic) {
        k.agent.tap();
        await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
      } else await k.voice.unlock();
      k.agent.send(LINE);
      await soon(async () => (await spoken(k)).includes(ANSWER), 8000);
      await idleAtOnce(k);
      await soon(async () => k.agent.live.view.name === (mic ? 'listening' : 'sleeping'), 5000); // her turn has ended (it comes 10 ms after her sound at the stand-in's pace: tone 0.2 s, pace 0.05): the session is at rest
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards(k), [], `microphone: ${mic}`);
    } finally {
      await end(k);
    }
  }
});

test('the link drops and the session is connecting again as the page goes: the card where the line had no answer yet, none where she had answered it', async () => {
  for (const answered of [false, true]) {
    const h = heldSetup(1);
    const k = await kit([answered ? NEXT : LATE, NEXT], { server: { holdSetup: h.holdSetup } });
    try {
      await k.voice.unlock();
      k.agent.send(LINE);
      if (answered) {
        await soon(async () => (await spoken(k)).includes(ANSWER), 8000);
        await idleAtOnce(k);
      } else await until(() => sent(k) === 1, 5000);
      k.server.close(1001, 'Connection lost.');
      await until(() => k.server.connections().length === 2, 15_000); // connecting again, held
      hidden(k, true);
      h.release();
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards(k), answered ? [] : CARD, `answered: ${answered}`);
    } finally {
      h.release();
      await end(k);
    }
  }
});

test('a line she chose not to answer (her turn ended with nothing, as her instructions ask for a "thanks"), the page out of view later: no card (a pin)', async () => {
  const k = await kit([{}, NEXT]);
  try {
    await k.voice.unlock();
    k.agent.send('Thanks!');
    await until(() => sent(k, 'Thanks!') === 1, 5000);
    await wait(SETTLE_MS); // her empty turn's end has come: the stand-in sends it at once
    assert.equal(k.agent.live.state, 'open');
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), []);
  } finally {
    await end(k);
  }
});

test('a line sent while her reply to an earlier one is still coming, the page out of view before its own answer: the card (a turn begun before the line answers nothing)', async () => {
  // The earlier reply is not cut by a text (interruptOn); its first piece of sound comes at once with no word, and the rest, with its words, 600 ms later (gap): her voice starts only then (her sound is held
  // until a word), after the second line went in, and inside that line's wait (SILENT_S is a second here).
  const k = await kit([{ said: ANSWER, audio: tone(1), interruptOn: 'activity', gap: { at: 0, ms: 600 } }, LATE], { pace: 1 });
  try {
    await k.voice.unlock();
    const live = /** @type {any} */ (k.agent.live);
    k.agent.send(LINE);
    await until(() => sent(k) === 1, 5000);
    await soon(async () => live.view.name === 'thinking', 5000); // her turn is open (her first, wordless sound is in) before the second line: a sound processed after it would be a turn begun after the line, and answer it
    k.agent.send(LINE2);
    await until(() => sent(k, LINE2) === 1, 5000);
    assert.notEqual(live.view.name, 'speaking', 'the rest of the earlier reply has not come yet');
    await soon(async () => live.view.name === 'speaking', 5000); // it comes now, after the second line: sound and words of a turn begun before that line
    assert.equal(sent(k, LINE2), 1);
    hidden(k, true);
    await until(() => live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD);
  } finally {
    await end(k);
  }
});

test("a line, then an urgent note of Kokoro's for them goes in before her answer, the page out of view: the line's card, and the note is said once back", async () => {
  const k = await kit([LATE, LATE, NEXT]);
  try {
    await k.voice.unlock();
    k.agent.send(LINE);
    await until(() => sent(k) === 1, 5000);
    assert.equal(await k.agent.live.note('Sunset is in 30 minutes.', 'immediate', { kind: 'note', text: 'a note from Kokoro', note: 'Sunset is in 30 minutes.', from: 'kokoro', mode: 'immediate', why: 'tell_koe' }), true);
    await until(() => texts(k).some((t) => t.includes('Sunset')), 5000);
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), CARD);
    hidden(k, false);
    await soon(async () => texts(k).filter((t) => t.includes('Sunset')).length === 2, 8000);
    await idleAtOnce(k);
    assert.equal(sent(k), 1, 'the line is not said again');
    assert.deepEqual(cards(k), CARD, 'one card');
  } finally {
    await end(k);
  }
});

test('they speak after the line, the page out of view before her answer: the card where the line had no answer yet (their speech takes the wait, not the mark), none where she had answered it (what they say aloud is not a line they sent)', async () => {
  for (const answered of [false, true]) {
    const k = await kit(answered ? [NEXT, LATE] : [{ silent: true }, LATE]);
    try {
      k.agent.tap();
      await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
      k.agent.send(LINE);
      if (answered) {
        await soon(async () => (await spoken(k)).includes(ANSWER), 8000);
        await idleAtOnce(k);
      } else await until(() => sent(k) === 1, 5000);
      await say(k, 'where-eat');
      await soon(async () => (await k.events(['live.turn'])).length >= 1, 8000); // their turn has ended: its answer is due
      assert.equal(k.agent.live.state, 'open');
      assert.deepEqual(cards(k), []);
      hidden(k, true);
      await until(() => k.agent.live.state === 'closed', 5000);
      assert.deepEqual(cards(k), answered ? [] : CARD, `answered: ${answered}`);
    } finally {
      await end(k);
    }
  }
});

test('they speak after the line and she answers both with a card alone, the page out of view later: no card (a pin)', async () => {
  const k = await kit([{ silent: true }, { tool: { name: 'show', args: { card: { title: 'The museum', text: 'It opens at ten.' } } } }]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.mic.isOpen(), 5000);
    k.agent.send(LINE);
    await until(() => sent(k) === 1, 5000);
    await say(k, 'where-eat');
    await soon(async () => (await k.events(['out.show'])).length === 1, 8000);
    await soon(async () => got(k, 'toolResponse').length === 1, 8000); // her call is answered: one still running counts (#tools; leftover)
    await idleAtOnce(k);
    assert.equal(k.agent.live.state, 'open');
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), []);
  } finally {
    await end(k);
  }
});

test("no card in a session no line of theirs went into: a note of Kokoro's she meets with a lookup, the page out of view before her words after it (a pin)", async () => {
  const k = await kit([{ ...LOOKUP, andThen: true }, LATE, NEXT]);
  const c = calls(k);
  try {
    await k.voice.unlock();
    assert.equal(await k.agent.live.note('Sunset is in 30 minutes.', 'append'), true);
    await until(() => c.done === 1, 8000);
    await soon(async () => got(k, 'toolResponse').length === 1, 8000); // the call's answer is in: her words after it are due (#due.more), and no line is in the session
    hidden(k, true);
    await until(() => k.agent.live.state === 'closed', 5000);
    assert.deepEqual(cards(k), []);
  } finally {
    await end(k);
  }
});

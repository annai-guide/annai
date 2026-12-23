// Heard whole from the provider's own "all made": her turn counts as heard whole once all of it is made (Gemini's generationComplete, the
// protocol's `made`) and played past her last loud sample (the end of her last 20 ms frame at -40 dBFS rms or above), its sound begun. So the user
// answering once her sound has played out, or in the quiet tail real Gemini's sound ends in, before the provider ends her turn, gets no silent
// copy of the note they heard; and a tap or a close in a pause of her sound, while the provider still makes the rest, is a cut, whose rest is
// shown. A provider that never says (its type has no `made`) keeps the rules from before. Timings are real Gemini's (2026-11-12):
// generationComplete right after the last audio chunk, turnComplete 0.19 to 0.63 s after her last audible sound, about when the player's queue
// would empty, a quiet tail of 0.22 to 0.56 s, pauses up to 1.23 s. Lines and places are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, texts, soon, tone, say } from './koe-live-kit.js';
import { hum, quiet, cat } from './voice-kit.js';

const RATE = 16_000;
const FOR_USER = 'The fuel station ahead is open until ten tonight.';
const NOTE = 'Tell the user the fuel station ahead is open until ten tonight.';
const SAID = 'The fuel station ahead is open until ten tonight.';
/** Kokoro's tell_koe with for_user, as its tool sends it. @param {any} k */
const tell = (k) => k.agent.channel.send('kokoro', NOTE, 'append', 'tool', undefined, undefined, FOR_USER);
/** What annai showed for Shiori in the conversation open, and whether its own voice said it. @param {any} k */
const shown = async (k) => (await k.events(['reminder'])).map((/** @type {any} */ e) => [e.data.text, Boolean(e.data.aloud)]);
/** What a trip's conversation holds of annai's cards for her. @param {any} k @param {string} trip */
const cards = async (k, trip) => (await k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(trip, { types: ['reminder'] }))).map((/** @type {any} */ e) => e.data.text);
/** Her lines, as written: words, and whether cut. @param {any} k */
const lines = async (k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.text, Boolean(e.data.cut)]);
/** How many times the note was written heard whole. @param {any} k */
const wholeNotes = async (k) => (await lines(k)).filter(([text, cut]) => text === SAID && !cut).length;
/** How many times the note went into a session. @param {any} k */
const wentIn = (k) => texts(k).filter((/** @type {string} */ t) => t.includes('<from_kokoro')).length;
/** annai's asks once more. @param {any} k */
const asks = (k) => texts(k).filter((/** @type {string} */ t) => /^\[annai\] /.test(t));
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** The page out of view, or back, as the browser says it. @param {boolean} on */
function hidden(on) {
  if (on) /** @type {any} */ (globalThis).document = { visibilityState: 'hidden' };
  else delete (/** @type {any} */ (globalThis).document);
}
/** Her answer to what the user says next, so the note isn't the answer again (the stand-in's last turn repeats). */
const ANSWER = { said: 'Yes, until ten.', audio: tone(0.3), delayMs: 300 };
/** A pause of 1.5 s in her sound after its first 1.2 s (six pieces of 9,600 bytes), the provider still making the rest. */
const PAUSED = { said: SAID, audio: tone(3), gap: { at: 48_000, ms: 1500 } };

/**
 * A live session in the car (sound may cut her), the user in it, a real second; Kokoro's note, which she begins to say. Resolves as her sound for it
 * starts, with when. made false: the provider's plugin from before it said when her turn is all made.
 * pace: how long the stand-in's turns stay open, as a share of their sound's length (2: turnComplete 1.5 s after 1.5 s of sound, and cut by the
 * user's turn beginning, as Gemini's are).
 * @param {{ note?: any, turns?: any[], made?: false, pace?: number }} [o] @returns {Promise<[any, number]>}
 */
async function noteSaid({ note = { said: SAID, audio: tone(1.5) }, turns = [ANSWER], made, pace = 1 } = {}) {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, note, ...turns], { pace, agent: { secondMs: 1000 }, ...(made === false ? { live: { made } } : {}) });
  await k.voice.unlock();
  k.voice.route = async () => 'car';
  k.platform.streamSpeed = 1;
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await say(k, 'where-eat');
  await soon(async () => (await k.events(['out.speak'])).length === 1, 4000);
  await idleAtOnce({ agent: k.agent.live });
  k.platform.mic.feed(quiet(0.5), RATE);
  await tell(k);
  await soon(async () => k.agent.live.view.name === 'speaking', 3000);
  return [k, Date.now()];
}

/** The user speaks once her sound has played out (soundMs from its start), timed; resolves with how long after her sound the provider was told their turn began. @param {any} k @param {number} at @param {number} soundMs */
async function answersAtOnce(k, at, soundMs) {
  await wait(Math.max(0, at + soundMs + 20 - Date.now()));
  const before = k.server.received().filter((/** @type {any} */ m) => m.realtimeInput?.activityStart).length;
  k.platform.mic.feed(cat(hum(0.8), quiet(1)), RATE);
  await soon(async () => k.server.received().filter((/** @type {any} */ m) => m.realtimeInput?.activityStart).length > before, 3000);
  return Date.now() - (at + soundMs);
}

/** The same where she looks something up: their turn waits, so the provider is told nothing yet, and the dock hears them. @param {any} k @param {number} at @param {number} soundMs */
async function speaksOver(k, at, soundMs) {
  await wait(Math.max(0, at + soundMs + 20 - Date.now()));
  k.platform.mic.feed(cat(hum(0.8), quiet(0.3)), RATE);
  await soon(async () => k.agent.live.view.name === 'hearing', 3000);
  const after = Date.now() - (at + soundMs);
  k.platform.mic.feed(quiet(0.7), RATE);
  return after;
}

test('the user answers once all of her sound has played, before the provider ends her turn 1.5 s later: the note is heard whole, and no silent copy of it is shown', async () => {
  // A stand-in whose sound has no quiet tail and whose turnComplete comes 1.5 s after it (longer than real Gemini's 0.63 at most, so that a slow
  // machine keeps their turn's start, which can come 600 ms late on a loaded one, inside it): it begins once all of her sound has played.
  const [k, at] = await noteSaid({ pace: 2 });
  try {
    const after = await answersAtOnce(k, at, 1500);
    assert.ok(after < 1400, `their turn began ${after} ms after her sound, before the provider's end`);
    await soon(async () => (await lines(k)).some(([text]) => text === ANSWER.said), 8000);
    await wait(1000);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [], 'nothing shown: they heard it');
    assert.equal(await wholeNotes(k), 1, 'her line written whole, once');
    assert.deepEqual(asks(k), [], 'nothing asked again');
    assert.equal(wentIn(k), 1);
  } finally {
    await k.done();
  }
});

/** Bytes of 24 kHz 16-bit silence, seconds long. @param {number} seconds */
const zeros = (seconds) => new Uint8Array(Math.round(24_000 * seconds) * 2);
/** @param {Uint8Array} a @param {Uint8Array} b */
const join = (a, b) => { const x = new Uint8Array(a.length + b.length); x.set(a); x.set(b, a.length); return x; };

/** 24 kHz 16-bit PCM at a steady level, seconds long, as loud as the dBFS says (rms). @param {number} seconds @param {number} dbfs */
const steady = (seconds, dbfs) => new Uint8Array(new Int16Array(Math.round(24_000 * seconds)).fill(Math.round(10 ** (dbfs / 20) * 0x8000)).buffer);

// The shape of real Gemini's reply: her last loud sample comes about 0.3 s before the end of her sound (a quiet tail, median 300 ms, which the
// player still holds), and the provider's end at the sound's real-time end. A user answering as her last word ends begins in the tail, with her
// sound still queued, but nothing she has left to say: it is heard whole, so no card, and her line is written whole (50 of 50 such real answers
// got a card and a ✂ line before). The tail here is 1.5 s, much longer than real ones (220 to 560 ms), so that a slow machine (their turn can begin
// 600 ms late on a loaded one) keeps the start in it.
test('the user answers in the quiet tail of her sound, as real Gemini\'s ends: past her last loud sample, so the note is heard whole, no silent copy of it is shown', async () => {
  const [k, at] = await noteSaid({ note: { said: SAID, audio: join(tone(1.5), zeros(1.5)) }, pace: 1 });
  try {
    const after = await answersAtOnce(k, at, 1500);
    assert.ok(after < 1400, `their turn began ${after} ms after her last loud sample, inside the 1.5 s tail`);
    await soon(async () => (await lines(k)).some(([text]) => text === ANSWER.said), 8000);
    await wait(500);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [], 'nothing shown: they heard it');
    assert.equal(await wholeNotes(k), 1, 'her line written whole, once');
    assert.deepEqual(asks(k), []);
    assert.equal(wentIn(k), 1);
  } finally {
    await k.done();
  }
});

// A reply with no loud frame at all (not one of 222 real ones: her level ran -25 to -11 dBFS): there is no last loud sample, so it is heard whole
// only once all of it has played, not as soon as it is all made.
test('her note is all made and has no loud frame: a tap while it plays is a cut, and the note is shown', async () => {
  const [k, at] = await noteSaid({ note: { said: SAID, audio: steady(3, -60) } });
  try {
    await wait(at + 1000 - Date.now());
    k.agent.tap();
    await wait(1000);
    await idleAtOnce(k, 3000 + 2000); // the cut turn still ends at its 3 s of sound, as Gemini's do, on the real clock (996 ms after the 1 s, measured)
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    assert.equal(await wholeNotes(k), 0);
  } finally {
    await k.done();
  }
});

test('her note has no loud frame, and a tap after all of it has played: heard whole, nothing shown', async () => {
  const [k, at] = await noteSaid({ note: { said: SAID, audio: steady(1.5, -60), endAt: 2100 }, turns: [{ said: SAID, audio: tone(0.3) }] });
  try {
    await wait(at + 1650 - Date.now());
    k.agent.tap();
    await soon(async () => (await lines(k)).length === 2, 5000);
    assert.deepEqual(await lines(k), [['Hello there.', false], [SAID, false]]);
    assert.deepEqual(await shown(k), []);
  } finally {
    await k.done();
  }
});

// The level is -40 dBFS rms for a frame of 20 ms. A last syllable under it that the user begins in counts as heard (they heard all but its fade);
// one at or over it, still to play, is a cut.
for (const [what, dbfs, heardWhole] of /** @type {const} */ ([['a soft last syllable (-46 dBFS)', -46, true], ['a last syllable over the level (-34 dBFS)', -34, false]])) {
  test(`the user begins in ${what} of her note: ${heardWhole ? 'heard whole, no card' : 'a cut, so the note is shown'}`, async () => {
    const [k, at] = await noteSaid({ note: { said: SAID, audio: join(tone(1.2), join(steady(1.5, dbfs), zeros(0.1))) }, pace: 1 });
    try {
      const after = await answersAtOnce(k, at, 1200);
      assert.ok(after < 1400, `their turn began ${after} ms after her loud words, inside the 1.5 s syllable`);
      await soon(async () => (await lines(k)).some(([text]) => text === ANSWER.said), 8000);
      await wait(500);
      await idleAtOnce(k);
      assert.deepEqual(await shown(k), heardWhole ? [] : [[FOR_USER, false]]);
      assert.equal(await wholeNotes(k), heardWhole ? 1 : 0);
    } finally {
      await k.done();
    }
  });
}

test('a tap in a pause of her sound, the provider still making the rest of the note: a cut, and the note is shown, silently', async () => {
  const [k, at] = await noteSaid({ note: PAUSED });
  try {
    await wait(at + 1350 - Date.now()); // her 1.2 s have played; the rest comes at 1.5 s
    assert.equal(k.agent.live.view.name, 'speaking');
    k.agent.tap();
    await wait(2500); // the rest, made and ended meanwhile, changes nothing
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [[FOR_USER, false]], 'what they never heard is shown, and not said');
    assert.equal(await wholeNotes(k), 0);
    assert.ok((await lines(k)).some(([text, cut]) => cut && /✂$/.test(String(text))), JSON.stringify(await lines(k)));
    assert.ok(!k.said.some((/** @type {string} */ t) => t.includes('fuel station')), "annai's own voice says nothing of it");
  } finally {
    await k.done();
  }
});

test('another trip opened in a pause of her sound: a cut, so the note is shown in the trip left', async () => {
  const [k, at] = await noteSaid({ note: PAUSED });
  try {
    await wait(at + 1350 - Date.now());
    const { createTrip } = await import('../../src/core/scopes.js');
    const other = await createTrip(k.ws, { title: 'Carmel' });
    await k.agent.open(other);
    await idleAtOnce(k);
    await wait(300);
    assert.deepEqual(await cards(k, k.trip), [FOR_USER], 'shown in the trip left');
    assert.deepEqual(await cards(k, other), []);
  } finally {
    await k.done();
  }
});

test('the page out of view in a pause of her sound, and back: a cut, so the note goes in again and she says it', async () => {
  const [k, at] = await noteSaid({ note: PAUSED, turns: [{ said: SAID, audio: tone(0.3) }] });
  try {
    await wait(at + 1350 - Date.now());
    hidden(true);
    k.agent.hush('away');
    await wait(1000);
    hidden(false);
    await k.agent.shown();
    await soon(async () => (await wholeNotes(k)) === 1, 8000);
    await idleAtOnce(k);
    assert.equal(wentIn(k), 2, 'it went in again: they never heard its rest');
    assert.deepEqual(await shown(k), []);
  } finally {
    hidden(false);
    await k.done();
  }
});

for (const how of /** @type {const} */ (['a tap', 'the page out of view'])) {
  test(`${how} after her sound for a note all made has played out, before the provider ends her turn: heard whole, nothing shown or sent again`, async () => {
    const [k, at] = await noteSaid({ note: { said: SAID, audio: tone(1.5), endAt: 2100 }, turns: [{ said: SAID, audio: tone(0.3) }] });
    try {
      await wait(at + 1650 - Date.now());
      if (how === 'a tap') k.agent.tap();
      else {
        hidden(true);
        k.agent.hush('away');
        await wait(1000);
        hidden(false);
        await k.agent.shown();
      }
      await wait(2500);
      await idleAtOnce(k);
      assert.deepEqual(await shown(k), []);
      assert.equal(await wholeNotes(k), 1, 'written whole, once');
      assert.equal(wentIn(k), 1, 'not sent again');
    } finally {
      hidden(false);
      await k.done();
    }
  });
}

// A turn counted heard whole is written whole. Nearly every real reply's sound is not a whole number of ms (the player's heard ms is rounded, a
// byte the provider's chunk ends on is dropped), so counting its share of its length would cut its last word, with no ✂.
test('a tap after her sound for a note all made has played out, its sound 1500.42 ms long: her line is written whole, its last word kept', async () => {
  const [k, at] = await noteSaid({ note: { said: SAID, audio: tone(36_010 / 24_000), endAt: 2100 }, turns: [{ said: SAID, audio: tone(0.3) }] });
  try {
    await wait(at + 1650 - Date.now());
    k.agent.tap();
    await soon(async () => (await lines(k)).length === 2, 5000);
    assert.deepEqual(await lines(k), [['Hello there.', false], [SAID, false]]);
    assert.deepEqual(await shown(k), []);
  } finally {
    await k.done();
  }
});

test('a tap while her sound for a note all made still plays (the provider had made it, as in 3 of 5 real cuts): a cut, and the note is shown', async () => {
  const [k, at] = await noteSaid({ note: { said: SAID, audio: tone(3) } });
  try {
    await wait(at + 1000 - Date.now());
    k.agent.tap();
    await wait(1000);
    await idleAtOnce(k, 3000 + 2000); // the cut turn still ends at its 3 s of sound, as Gemini's do, on the real clock (995 ms after the 1 s, measured)
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    assert.equal(await wholeNotes(k), 0);
  } finally {
    await k.done();
  }
});

// Her reply to the note speaks and calls a tool she speaks after (watch_list: annai answers it without `silent`). Real Gemini's order (39 of 39
// `list` calls, 2026-11-12): generationComplete 0 to 6 ms after the call, before it knows what the answer is; the first turn's turnComplete 16 ms to
// 2.2 s after the call (median 1.2 s); and what she says once annai answers, a new turn of its own 2.4 to 7.2 s after it. More of her answer comes after
// the call, so the turn is not all made at its generationComplete: a tap in the gap is a cut, and the note shows; what the user says there waits for her
// continuation, which says the note (it would drop it, as the stand-in's delayed turn is dropped).
const LOOKS = { said: 'Checking your notes.', audio: tone(0.8), tool: { name: 'watch_list', args: {} }, endAt: 1200, andThen: true };
const CONTINUES = { said: 'Nothing there, but the station is open until ten.', audio: tone(0.5), delayMs: 3000 };

for (const [when, startAt] of /** @type {const} */ ([['before', 1000], ['after', 1700]])) {
  test(`the user speaks in the gap ${when} the first turn's turnComplete, her words for the note played, her continuation still to come: she says the note, then answers them`, async () => {
    const [k, at] = await noteSaid({ note: LOOKS, turns: [CONTINUES, ANSWER] });
    try {
      await speaksOver(k, at, startAt - 20);
      assert.deepEqual((await k.events(['tool.call'])).map((/** @type {any} */ e) => e.data.name), ['watch_list']);
      await soon(async () => (await lines(k)).some(([text]) => text === ANSWER.said), 12_000);
      assert.deepEqual((await lines(k)).map(([text]) => text), ['Hello there.', LOOKS.said, CONTINUES.said, ANSWER.said]);
      assert.deepEqual([await shown(k), wentIn(k)], [[], 1]);
    } finally {
      await k.done();
    }
  });
}

test('a tap in the gap before the first turn\'s turnComplete, her words for the note played: a cut, and the note is shown', async () => {
  const [k, at] = await noteSaid({ note: LOOKS, turns: [CONTINUES, ANSWER] });
  try {
    await wait(at + 1000 - Date.now());
    k.agent.tap();
    await soon(async () => (await shown(k)).length > 0, 5000);
    await wait(500);
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    assert.equal(await wholeNotes(k), 0);
  } finally {
    await k.done();
  }
});

test('the user says nothing in the gap: her continuation, a turn of its own, says the note, so it is passed on once her words for it have played: nothing shown, nothing asked again', async () => {
  const [k] = await noteSaid({ note: LOOKS, turns: [CONTINUES, ANSWER] });
  try {
    await soon(async () => (await lines(k)).some(([text]) => text === CONTINUES.said), 12_000);
    await wait(500);
    await idleAtOnce(k);
    assert.deepEqual((await lines(k)).map(([text]) => text).slice(-2), ['Checking your notes.', CONTINUES.said]);
    assert.deepEqual(await shown(k), []);
    assert.deepEqual(asks(k), []);
    assert.equal(wentIn(k), 1);
  } finally {
    await k.done();
  }
});

// The same turn, its own end (turnComplete) at 0.9 s, inside her quiet tail: her words end at 0.8 s and her player holds 1.5 s more near-silence
// (much longer than a real tail, so a slow machine keeps the start inside it). The turn is ended and played past her last loud sample, so her
// line is heard whole, but it goes on after the call: her words are not the answer to the note yet. A tap or a close in the tail passes no note on (one rule,
// #passes), nor does the user's start, which waits for her continuation: dropped, the note was lost (the re-review's probe F).
const LOOKS_TAIL = { ...LOOKS, audio: join(tone(0.8), zeros(1.5)), endAt: 900 };
const IN_TAIL = 1100;

test("the user speaks in the quiet tail of a turn that goes on, after its turnComplete: her line is whole, and she says the note before she answers them", async () => {
  const [k, at] = await noteSaid({ note: LOOKS_TAIL, turns: [CONTINUES, ANSWER] });
  try {
    const after = await speaksOver(k, at, IN_TAIL - 20);
    assert.ok(after < 1000, `their turn began ${after} ms past ${IN_TAIL - 20}, inside her tail`);
    await soon(async () => (await lines(k)).some(([text]) => text === ANSWER.said), 12_000);
    assert.deepEqual(await lines(k), [['Hello there.', false], ['Checking your notes.', false], [CONTINUES.said, false], [ANSWER.said, false]], 'her line, heard whole, is written whole');
    assert.deepEqual(await shown(k), []);
  } finally {
    await k.done();
  }
});

test("a tap in the quiet tail of a turn that goes on, after its turnComplete: her line is whole, and the note is shown", async () => {
  const [k, at] = await noteSaid({ note: LOOKS_TAIL, turns: [CONTINUES, ANSWER] });
  try {
    await wait(at + IN_TAIL - Date.now());
    k.agent.tap();
    await soon(async () => (await shown(k)).length > 0, 5000);
    await wait(500);
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    assert.deepEqual((await lines(k)).slice(0, 2), [['Hello there.', false], ['Checking your notes.', false]]);
  } finally {
    await k.done();
  }
});

test("the page out of view in the quiet tail of a turn that goes on, after its turnComplete, and back: the note goes in again and she says it", async () => {
  const [k, at] = await noteSaid({ note: LOOKS_TAIL, turns: [CONTINUES, { said: SAID, audio: tone(0.3) }] });
  try {
    await wait(at + IN_TAIL - Date.now());
    hidden(true);
    k.agent.hush('away');
    await wait(1000);
    hidden(false);
    await k.agent.shown();
    await soon(async () => (await wholeNotes(k)) === 1, 8000);
    await idleAtOnce(k);
    assert.equal(wentIn(k), 2, 'it went in again: her continuation, which would have said it, never came');
    assert.deepEqual(await shown(k), []);
  } finally {
    hidden(false);
    await k.done();
  }
});

// A provider whose plugin never says when her turn is all made keeps the rules from before: all played is heard whole at a tap or a close, and
// the user's turn beginning shows what went in.
test('a provider that never says: the user answering at once still gets the silent copy of the note, as before', async () => {
  const [k, at] = await noteSaid({ pace: 1.4, made: false });
  try {
    await answersAtOnce(k, at, 1500);
    await soon(async () => (await lines(k)).some(([text]) => text === ANSWER.said), 8000);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    assert.equal(await wholeNotes(k), 1);
  } finally {
    await k.done();
  }
});

test('a provider that never says: a tap in a pause of her sound counts the note as heard whole, as before', async () => {
  const [k, at] = await noteSaid({ note: PAUSED, made: false });
  try {
    await wait(at + 1350 - Date.now());
    k.agent.tap();
    await wait(2500);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), []);
    assert.equal(await wholeNotes(k), 0, 'its line holds only what had come, unmarked');
    assert.ok((await lines(k)).some(([text, cut]) => !cut && String(text).startsWith('The fuel')), JSON.stringify(await lines(k)));
  } finally {
    await k.done();
  }
});

test('a provider that never says: another trip opened in a pause of her sound shows nothing in the trip left, as before', async () => {
  const [k, at] = await noteSaid({ note: PAUSED, made: false });
  try {
    await wait(at + 1350 - Date.now());
    const { createTrip } = await import('../../src/core/scopes.js');
    const other = await createTrip(k.ws, { title: 'Carmel' });
    await k.agent.open(other);
    await idleAtOnce(k);
    await wait(300);
    assert.deepEqual(await cards(k, k.trip), []);
  } finally {
    await k.done();
  }
});

// "One moment." and tell_kokoro, then no turnComplete (19 of 121 real tell_kokoro turns): annai ended her turn 2 s past her sound, and until then
// the dock said she was speaking and Kokoro's note waited. All made, it ends as her sound does.
const CHECKING = { heard: 'where to', said: 'One moment.', audio: tone(0.8), tool: { name: 'tell_kokoro', args: { text: 'Where should we stop?' } }, noEnd: true };
const FUEL = { said: 'The fuel station ahead is open until ten.', audio: tone(0.3) };

/** The user asks; she says "One moment." and asks Kokoro, whose note is ready at once. Resolves with when her sound began. @param {{ made?: false, turns?: any[] }} [o] @returns {Promise<[any, number]>} */
async function oneMoment({ made, turns = [CHECKING, FUEL] } = {}) {
  const k = await liveKit(turns, { pace: 1, agent: { secondMs: 1000 }, ...(made === false ? { live: { made } } : {}) });
  await k.voice.unlock();
  k.voice.route = async () => 'car';
  k.platform.streamSpeed = 1;
  k.agent.tap();
  await until(() => k.agent.live.listening, 3000);
  await say(k, 'where-eat');
  await soon(async () => k.agent.live.view.name === 'speaking', 5000);
  const at = Date.now();
  await soon(async () => (await k.events(['tool.result'])).some((/** @type {any} */ e) => e.data.half === 'koe'), 3000);
  await tell(k);
  return [k, at];
}
/** When the note went into the session, polled. @param {any} k */
async function noteIn(k) {
  await soon(async () => wentIn(k) === 1, 6000);
  return Date.now();
}

test('a silent tool call\'s turn with no turnComplete, all made: it ends as her sound does, so the dock leaves "speaking" and Kokoro\'s note goes in then', async () => {
  const [k, at] = await oneMoment();
  try {
    const inAt = await noteIn(k);
    assert.notEqual(k.platform.streams[0].playedMs, null, 'her stream for "One moment." is over: the dock no longer says she speaks it');
    assert.ok(inAt - (at + 800) < 600, `the note went in ${inAt - at - 800} ms after her sound`);
    await soon(async () => (await lines(k)).some(([text]) => text === FUEL.said), 5000);
    assert.deepEqual((await lines(k)).map(([text]) => text).slice(-2), ['One moment.', FUEL.said]);
  } finally {
    await k.done();
  }
});

test('a provider that never says: that turn still ends 2 s past her sound, the note waiting, as before', async () => {
  const [k, at] = await oneMoment({ made: false });
  try {
    await wait(at + 1300 - Date.now());
    assert.equal(k.agent.live.view.name, 'speaking', 'her sound is over, but her stream is not ended: the dock still says she speaks');
    const inAt = await noteIn(k);
    assert.ok(inAt - (at + 800) >= 1500, `the note went in ${inAt - at - 800} ms after her sound`);
  } finally {
    await k.done();
  }
});

// The same turn when its turnComplete does come, 100 ms after her sound: the note goes in at made, before it, and Gemini ends the turn it meets
// with interrupted and its turnComplete 20 ms later (19 of 19 real turns, 2026-11-12). That is the end of the turn annai had ended, not an answer
// to the note: the note's 8 s wait runs on, and a session that is silent on it is asked again (as it is when no turnComplete came at all).
const CHECKING_ENDS = { ...CHECKING, noEnd: false, endAt: 900 };

test('the provider ends that turn with interrupted after the note went in, and is silent on the note: the wait for its answer runs on, the note is asked again and said', async () => {
  const [k] = await oneMoment({ turns: [CHECKING_ENDS, { silent: true }, FUEL] });
  try {
    await noteIn(k);
    await soon(async () => (await k.events(['error'])).some((/** @type {any} */ e) => e.data.kind === 'live-silent'), 12_000);
    await soon(async () => (await lines(k)).some(([text]) => text === FUEL.said), 8000);
    assert.equal(wentIn(k), 2, 'a fresh session got the note again');
    assert.deepEqual((await lines(k)).map(([text]) => text).slice(-2), ['One moment.', FUEL.said]);
  } finally {
    await k.done();
  }
});

test("the provider ends that turn with interrupted after the note went in: the first words of its answer, before its first sound, are kept in her line", async () => {
  const [k] = await oneMoment({ turns: [CHECKING_ENDS, { ...FUEL, saidFirst: true }] });
  try {
    await soon(async () => (await lines(k)).length === 2, 5000);
    assert.deepEqual(await lines(k), [['One moment.', false], [FUEL.said, false]]);
  } finally {
    await k.done();
  }
});

// A tap stops the turn that sounds, and what waits behind it with it: she doesn't go on with the next sentence after the user stopped her. "One
// moment." and tell_kokoro, its turnComplete 300 ms in (while her 0.8 s still play, as in 52 of 102 real tool-call replies), and the provider goes
// on by itself with a second turn that waits behind it.
test('a tap while her sound plays and a second turn of hers waits behind it: the second is written, silently, and she says nothing more', async () => {
  const k = await liveKit([{ ...CHECKING, noEnd: false, endAt: 300, andThen: true }, { said: 'Also, the station closes at ten tonight.', audio: tone(0.1) }], { pace: 1, agent: { secondMs: 1000 } });
  try {
    await k.voice.unlock();
    k.voice.route = async () => 'car';
    k.platform.streamSpeed = 1;
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => k.agent.live.view.name === 'speaking', 5000);
    await wait(500);
    k.agent.tap();
    await soon(async () => (await lines(k)).length === 2, 5000);
    await wait(1500); // the second would have been heard by now (its turn ended while the first sounded, so it is written whole)
    const written = await lines(k);
    assert.ok(/^One\S*✂$/.test(String(written[0][0])), `the first is cut where she was heard: ${JSON.stringify(written)}`);
    assert.deepEqual(written[1], ['Also, the station closes at ten tonight.', false], 'the second is written whole, as her answer');
    assert.equal(k.platform.streams.length, 1, 'no sound for the second');
  } finally {
    await k.done();
  }
});

// What waits behind her sound when the user begins to speak was never heard, and isn't written, even though the provider ended it: only a turn
// that was heard whole is written whole, whatever its sound's length.
test('the user speaks while her sound plays and a second turn of hers, ended, waits behind it: the second is let go, unwritten', async () => {
  const k = await liveKit([{ ...CHECKING, noEnd: false, endAt: 300, andThen: true }, { said: 'Also, the station closes at ten tonight.', audio: tone(0.1) }, { said: 'Yes, until ten.', audio: tone(0.3), delayMs: 300 }], { pace: 1, agent: { secondMs: 1000 } });
  try {
    await k.voice.unlock();
    k.voice.route = async () => 'car';
    k.platform.streamSpeed = 1;
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => k.agent.live.view.name === 'speaking', 5000);
    await wait(500);
    k.platform.mic.feed(cat(hum(0.8), quiet(1)), RATE);
    await soon(async () => (await lines(k)).some(([text]) => text === 'Yes, until ten.'), 8000);
    const written = (await lines(k)).map(([text]) => String(text));
    assert.ok(!written.some((text) => text.startsWith('Also')), JSON.stringify(written));
    assert.ok(/^One\S*✂$/.test(written[0]), JSON.stringify(written));
  } finally {
    await k.done();
  }
});

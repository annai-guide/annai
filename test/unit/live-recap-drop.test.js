// A wake the live session was given to say with nothing owed (the recap asked aloud, a watch with no reminder) and a drop the session comes back from (the Deferred entry "A drop the
// live session comes back from loses the rest of a recap Koe was saying", which this change closes; spec §10.8, Closing and Going on). What she was given is let go when the session
// is at rest (live.js #given, #rest). The drop took her answer, still arriving, with it, and a resume after a drop in her answer says nothing by itself (real Gemini 3.8 Live, 2026-11-30), so a resume
// that finds the session at rest has what she was given go in again from its start, as after the page was out of view; anything else due decides as with no drop (the entry's own
// rule). What this file tests: what the branch changes: a drop in her answer while it is still arriving (the recap, a watch with no reminder, two drops in a row, a watch she owes a reminder
// for with the recap in one text, a resume the provider refuses), a drop for good in the quiet tail of a line heard whole (it hands nothing on now: it narrows C332), and a GoAway; what stays as it was (an owed reminder alone, the wake's
// own text still due, a call of hers running or the wait for what she says after its answer, the recap said whole and the session at rest, the quiet tail of a line heard whole at a
// drop that comes back, the same with a line due, a tap during the reconnect); a line typed or spoken while the session connects again (answered, the recap not asked again; a tap or Start
// fresh after it lets nothing come back); and, at a resume, the known limitation C332's kind (OpenAI Realtime). Then, behind a refused resume, a drop in her lookup's window
// (the fresh session ends the wait for what she says after her call and is asked again; her call still running once it is up: its answer goes into that session).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce, micOpens, assertStopOpenedNoMic, assertDockNotListening } from './agent-kit.js';
import { liveKit, soon, tone, texts, say, got, lives, ARRIVING } from './koe-live-kit.js';
import { wait, join, zeros, textsIn, silences } from './live-flight-kit.js';
import { clip, quiet as hush, cat } from './voice-kit.js';

const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const RECAP = { kind: 'recap', aloud: true, text: 'Tell the recap of this trip, aloud.' };
/** A watch's wake whose reminder the phone's notification showed already: nothing owed, hers to say. */
const MUSEUM = { kind: 'trigger', text: 'Your watch fired: the museum opens at ten.', fallbacks: [] };
/** A watch's wake with a reminder: owed, so annai says it if she doesn't (#owed, #again). */
const BRIDGE = { kind: 'trigger', text: 'Your watch fired: the old bridge is near.', fallbacks: [{ watch: 'bridge', text: 'The old bridge is near.' }] };
const SAID = 'Recap: the museum, the bridge, the bay, and the long drive home along the coast.';
const AGAIN = 'Recap: the museum, the bridge and the bay.';
/** The link drops, as in a dead spot: a network kind, so the session connects again with its handle and no model rests (U161). @param {any} k */
const drop = (k) => k.server.close(1001, 'Connection lost.');
/** The session is back: its n-th connection open at the stand-in, the one before gone. @param {any} k @param {number} [n] */
const back = (k, n = 2) => soon(async () => k.server.connections().length === n && k.server.openCount() === 1 && k.agent.live.state === 'open', 10_000);
/** Until nothing more can run. */
const settled = () => new Promise((r) => setTimeout(r, 30));
/** The text turns the session got that carry these words, of either flavour. @param {any} k @param {string} words */
const given = (k, words) => textsIn(k).filter((x) => x.includes(words)).length;
/** Everything settled, twice: a resume, and the turn it starts. @param {any} k */
const quiet = async (k) => {
  await settled();
  await idleAtOnce(k);
  await settled();
  await idleAtOnce(k);
};
/** Her lines in the session, as written: words and whether cut. @param {any} k @returns {Promise<{ text: string, cut: boolean }[]>} */
const hers = async (k) => (await k.events(['out.speak'])).filter((/** @type {any} */ e) => e.data.live).map((/** @type {any} */ e) => ({ text: e.data.text, cut: Boolean(e.data.cut) }));
/** The halves whose wake records in the trip's conversation carry these words. @param {any} k @param {string} words */
const wokeIn = async (k, words) => (await k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(k.trip, { types: ['wake'] })))
  .filter((/** @type {any} */ e) => JSON.stringify(e.data).includes(words)).map((/** @type {any} */ e) => e.data.half ?? 'one');
/** Every wake a close handed on (Halves' #handOn), seen at the close's own call. @param {any} k @returns {any[]} */
function handedOn(k) {
  const seen = /** @type {any[]} */ ([]);
  const owed = k.agent.live.c.owed;
  k.agent.live.c.owed = (/** @type {any[]} */ notes) => { seen.push(...notes); return owed(notes); };
  return seen;
}
/** Every connection's setup from now on held until release(); asked() counts the setups asked for. @param {any} k */
function holdSetups(k) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  let asked = 0;
  const setup = k.agent.live.c.setup;
  k.agent.live.c.setup = async () => {
    asked += 1;
    await gate;
    return setup();
  };
  return { release, asked: () => asked };
}

/** Her answer to what was given is playing in real time, a moment in: what a drop now cuts. @param {any} k @param {(k: any) => unknown} send @param {string} words */
async function saying(k, send, words) {
  k.platform.streamSpeed = 1;
  await k.voice.unlock();
  await send(k);
  await soon(async () => given(k, words) === 1);
  await until(() => k.platform.streams.length === 1, 30_000);
  await wait(600);
  assert.equal(k.agent.live.view.name, 'speaking', 'she is saying it');
}

const OPENS = 'The museum opens at ten, and the line there is short in the morning.';
const OPENS_AGAIN = 'The museum opens at ten.';
for (const [what, wake, words, said, again] of /** @type {[string, any, string, string, string][]} */ ([
  ['the recap asked aloud', RECAP, 'Tell the recap', SAID, AGAIN],
  ['a watch with no reminder', MUSEUM, 'museum opens', OPENS, OPENS_AGAIN],
])) {
  test(`Koe live: the session drops while she says ${what} and comes back: it is asked again from its start, said whole, and nothing more`, async () => {
    const k = await liveKit([{ said, audio: tone(5), ...ARRIVING }, { said: again, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
    try {
      const seen = handedOn(k);
      await saying(k, (x) => x.agent.wake(wake), words);
      const woke = await wokeIn(k, words);
      drop(k);
      await back(k);
      await quiet(k);
      assert.equal(given(k, words), 2, 'the session that came back was asked it again, once');
      await soon(async () => (await hers(k)).length === 2, 10_000);
      await quiet(k);
      const [cut, whole, ...more] = await hers(k);
      assert.ok(cut.cut && cut.text.endsWith('✂') && said.startsWith(cut.text.slice(0, -1)), 'her line was cut where the drop cut it');
      assert.deepEqual([whole, more], [{ text: again, cut: false }, []], 'then said whole, once');
      assert.deepEqual(seen, [], 'nothing was handed on');
      k.agent.live.close('quiet'); // a close that hands on what is still held
      assert.deepEqual(seen, [], 'and it was let go once said: that close had nothing to hand on');
      assert.deepEqual(await wokeIn(k, words), woke, 'no other half has it');
      assert.equal(k.agent.live.owing, false, 'nothing is left for a later session');
    } finally {
      await k.done();
    }
  });
}

// Two drops in a row, each in her answer: each resume asks it again from its start, and the last answer, said whole, lets it go.
test('Koe live: the session drops twice while she says the recap asked aloud, coming back each time: it is asked again each time, said whole the last, and nothing more', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5), ...ARRIVING }, { said: SAID, audio: tone(5), ...ARRIVING }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    drop(k);
    await back(k, 2);
    await until(() => k.platform.streams.length === 2, 30_000);
    await wait(600);
    assert.equal(k.agent.live.view.name, 'speaking', 'she is saying it again');
    drop(k);
    await back(k, 3);
    await soon(async () => (await hers(k)).length === 3, 10_000);
    await quiet(k);
    assert.equal(given(k, 'Tell the recap'), 3, 'asked again at each resume, once');
    assert.deepEqual((await hers(k)).map((l) => l.cut), [true, true, false], 'cut twice, then said whole');
    assert.deepEqual(seen, [], 'nothing was handed on');
    k.agent.live.close('quiet'); // a close that hands on what is still held
    assert.deepEqual(seen, [], 'and it was let go once said');
    assert.equal(k.agent.live.owing, false);
  } finally {
    await k.done();
  }
});

// A resume the provider refuses (its handle is gone: 1008) opens a fresh session, which never saw her line: the session is at rest there too, so what she was given goes in again and she
// tells it from its start (real Gemini 3.8 Live, 2026-11-30: 17 of 17).
test('Koe live: the session drops while she says the recap asked aloud and the provider refuses the resume: a fresh session is asked it again from its start, said whole, and nothing more', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5), ...ARRIVING }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, server: { expired: true }, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    drop(k);
    await soon(async () => (await hers(k)).length === 2, 10_000);
    await quiet(k);
    await wait(500);
    await quiet(k);
    assert.deepEqual(got(k, 'setup').map((/** @type {any} */ m) => (m.setup.sessionResumption?.handle ? 'resume' : 'fresh')), ['fresh', 'resume', 'fresh'], 'the handle was refused, and a fresh session opened');
    assert.equal(given(k, 'Tell the recap'), 2, 'the fresh session was asked it, once');
    const [cut, whole, ...more] = await hers(k);
    assert.ok(cut.cut && cut.text.endsWith('✂'), 'her line was cut where the drop cut it');
    assert.deepEqual([whole, more], [{ text: AGAIN, cut: false }, []], 'then said whole, once');
    k.agent.live.close('quiet');
    assert.deepEqual(seen, [], 'nothing was handed on, before or at the close');
    assert.equal(k.agent.live.owing, false);
  } finally {
    await k.done();
  }
});

// The pins of what stays as it was.

// Her answer had not begun at the drop: the wait for it carries over to the connection that comes back (#due), and with nothing from it in 8 s a fresh session gets the
// text again (#silent), as with no drop. Had the resume also put the recap back to wait, it would (by reading, not run) go in a third time and be said twice.
test('Koe live: the session drops after the recap asked aloud went in and before her answer began, and comes back: it is said once, never twice', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5), delayMs: 3000 }, { said: AGAIN, audio: tone(0.3) }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => given(k, 'Tell the recap') === 1);
    drop(k);
    await soon(async () => (await hers(k)).length === 1, 10_000);
    await quiet(k);
    await wait(1500); // past another 8-second wait (125 ms a second at the least)
    await quiet(k);
    assert.deepEqual(await hers(k), [{ text: AGAIN, cut: false }], 'said once, whole');
    assert.equal(given(k, 'Tell the recap'), 2, 'the fresh session got it again, and nothing else did');
    assert.deepEqual(seen, [], 'nothing was handed on');
    assert.equal(k.agent.live.owing, false);
  } finally {
    await k.done();
  }
});

// A watch whose reminder she owes, and the recap, went in as one text; the drop comes before her answer. The reminder goes in again at the resume (#again, which lets the wait
// for that text go), and the recap with it: before, the resume found the session at rest and let the recap go, and only the reminder went in again.
test('Koe live: a watch she owes a reminder for and the recap asked aloud went in as one text, the session drops before her answer and comes back: both go in again, once', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5), delayMs: 3000 }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    k.agent.wake(BRIDGE);
    await soon(async () => given(k, 'Tell the recap') === 1);
    assert.ok(texts(k)[0].includes('old bridge'), 'one text');
    drop(k);
    await back(k);
    await soon(async () => (await hers(k)).length === 1, 10_000);
    await quiet(k);
    assert.equal(given(k, 'old bridge'), 2, 'the reminder went in again, once');
    assert.equal(given(k, 'Tell the recap'), 2, 'and the recap with it, once');
    assert.ok(texts(k)[1].includes('old bridge') && texts(k)[1].includes('Tell the recap'), 'as one text again');
    assert.deepEqual(seen, [], 'nothing was handed on');
    assert.equal(k.agent.live.owing, false);
  } finally {
    await k.done();
  }
});

// A watch whose reminder she owes: #again had it go in again at a resume already, and the resume adds nothing: it goes in once more, never twice.
test('Koe live: the session drops while she says a watch she owes a reminder for, and comes back: it goes in again once', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5), ...ARRIVING }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.wake(BRIDGE), 'old bridge');
    drop(k);
    await back(k);
    await soon(async () => (await hers(k)).length === 2, 10_000);
    await quiet(k);
    assert.equal(given(k, 'old bridge'), 2, 'in again once');
    assert.deepEqual(seen, [], 'nothing was handed on');
    assert.equal(k.agent.live.owing, false);
  } finally {
    await k.done();
  }
});

// Said whole, and the session at rest: let go there (#idle), so a drop after it has nothing to put back. A typed line opened the session, which listens for the quiet spell.
test('Koe live: the session said the recap asked aloud whole and is at rest when it drops and comes back: nothing more of it', async () => {
  const k = await liveKit([{ said: 'Hello.', audio: tone(0.2) }, { said: SAID, audio: tone(0.5) }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Hello');
    await soon(async () => (await hers(k)).length === 1, 10_000);
    k.agent.wake(RECAP);
    await soon(async () => (await hers(k)).length === 2, 10_000);
    await quiet(k);
    assert.equal(k.agent.live.state, 'open', 'the session stays for its quiet spell');
    drop(k);
    await back(k);
    await quiet(k);
    assert.equal(given(k, 'Tell the recap'), 1, 'the session that came back was not asked it again');
    assert.deepEqual((await hers(k)).map((l) => l.text), ['Hello.', SAID]);
    assert.deepEqual(seen, [], 'nothing was handed on');
  } finally {
    await k.done();
  }
});

// The close's quiet-tail rule (spec §10.8, Closing), at a drop: her line heard whole, the link drops in the quiet tail her player still holds. That is at rest, so nothing
// goes back once the session is back, nor to another half when it doesn't come back.
for (const [how, after] of /** @type {[string, (k: any) => Promise<unknown>][]} */ ([
  ['comes back', async (k) => back(k)],
  ['does not come back', async (k) => { await k.server.stop(); await until(() => k.agent.live.state === 'closed', 30_000); }],
])) {
  test(`Koe live: the session said the recap asked aloud whole and drops in the quiet tail of her sound, and ${how}: nothing more of it`, async () => {
    const k = await liveKit([{ said: SAID, audio: join(tone(0.4), zeros(1.5)), endAt: 500 }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, kokoro: [{ rules: [{ match: '.', reply: asleep }] }], koe: { type: [asleep, asleep, asleep] } });
    try {
      const seen = handedOn(k);
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.wake(RECAP);
      await soon(async () => k.agent.live.view.name === 'speaking', 6000);
      await wait(750);
      assert.equal(k.agent.live.view.name, 'speaking', 'still in her sound: its quiet tail');
      if (how === 'comes back') drop(k);
      await after(k);
      await quiet(k);
      assert.equal(given(k, 'Tell the recap'), 1, 'no session was asked it again');
      assert.deepEqual(seen, [], 'nothing was handed on');
      assert.deepEqual(await wokeIn(k, 'Tell the recap'), [], 'no other half has it');
      assert.deepEqual(await hers(k), [{ text: SAID, cut: false }], 'her line was heard whole');
    } finally {
      await k.done();
    }
  });
}

// The same quiet tail with a line due in it (a line typed there): the session is not at rest at the drop or at the resume, so nothing goes back: the recap was heard whole, and it is told
// once. The resumed session says nothing to the line, a fresh one gets it after 8 seconds (#silent) and answers it.
test('Koe live: the session said the recap asked aloud whole, a line is typed in the quiet tail of her sound, and the session drops and comes back before it is answered: the recap is told once', async () => {
  const k = await liveKit([{ said: SAID, audio: join(tone(0.4), zeros(1.5)), endAt: 500 }, { silent: true }, { said: 'Ten, every day.', audio: tone(0.3) }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, kokoro: [{ rules: [{ match: '.', reply: asleep }] }], koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await wait(650);
    k.agent.send('When does the museum open?');
    await soon(async () => given(k, 'museum open') === 1);
    assert.equal(k.agent.live.view.name, 'speaking', 'still in her sound: its quiet tail, with the line due');
    drop(k);
    await back(k);
    await soon(async () => (await hers(k)).length === 2, 15_000);
    await quiet(k);
    await wait(1500); // past another 8-second wait
    await quiet(k);
    assert.equal(given(k, 'Tell the recap'), 1, 'told once');
    assert.equal(given(k, 'museum open'), 2, 'the line went in again, to a fresh session, which answered it');
    assert.deepEqual((await hers(k)).map((l) => [l.text.split(/[\s,✂]/)[0], l.cut]), [['Recap:', false], ['Ten', false]], 'the recap whole, her answer to the line');
    k.agent.live.close('quiet');
    assert.deepEqual(seen, [], 'nothing was handed on');
    assert.equal(k.agent.live.owing, false);
  } finally {
    await k.done();
  }
});

// The Stop during the reconnect stops her (the user's pick of 2026-11-12, "a tap means stop, and the card stands", whose stop is the Stop since 2026-11-30): the close lets go of what she was given, and the reconnect,
// let go by it, puts nothing back. Had the drop itself put it back to wait, the tap would keep it for the next session.
test('Koe live: the session drops while she says the recap asked aloud, and the Stop ends it as it connects again: nothing more of it, in this session or the next', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5), ...ARRIVING }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    const h = holdSetups(k);
    drop(k);
    await until(() => h.asked() === 1, 5000); // the drop's reconnect
    const micBefore = micOpens(k);
    k.agent.stop();
    h.release();
    await until(() => k.agent.live.state === 'closed', 5000);
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    await quiet(k);
    assert.equal(k.agent.live.owing, false, 'nothing waits for the next session');
    assert.equal(k.agent.tap(), 'listening'); // the next session
    await until(() => k.agent.live.listening, 5000);
    await wait(1500); // past the floor a tap gives the traveller first
    await quiet(k);
    assert.equal(given(k, 'Tell the recap'), 1, 'no session was asked it again');
    assert.deepEqual(seen, [], 'nothing was handed on');
    assert.deepEqual(await wokeIn(k, 'Tell the recap'), [], 'no other half has it');
  } finally {
    await k.done();
  }
});

// The kind of the known limitation "With Koe · Realtime, a recap Koe has just said can be told a second time when the live session closes before it has come to rest" (C332), at a resume: OpenAI
// Realtime answers one response at a time, so a line typed while she says the recap is answered after it, whole; the drop in that answer takes it with it, the resume finds
// the session at rest, and the recap goes in again: told once more, as a close there hands it on. Never more than once more.
// Her answer to the line is 12 s long, so that the stand-in (0.4 of real time: 4.8 s) is still making it as the link drops, about 2.6 s after it began: one all made is said to its end.
test('OpenAI Realtime: the session says the recap asked aloud whole, a line typed meanwhile is answered next, and the session drops in that answer and comes back: the recap is told once more, never twice', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(3) }, { said: 'Yes, until ten tonight, and the line is short.', audio: tone(12) }, { said: AGAIN, audio: tone(0.3) }, { said: 'Fine.', audio: tone(0.2) }], { pace: 0.4, live: { type: 'openai-realtime' }, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await wait(1500); // the recap is all made (1.2 s)
    k.agent.send('When does the museum open?');
    await soon(async () => (await hers(k)).some((l) => l.text === SAID), 10_000); // her recap, whole
    await soon(async () => k.agent.live.view.name === 'speaking', 6000); // her answer to the line
    await wait(1000);
    drop(k);
    await back(k);
    await soon(async () => (await hers(k)).length === 3, 10_000);
    await quiet(k);
    await wait(500);
    await quiet(k);
    assert.equal(given(k, 'Tell the recap'), 2, 'told once more, never twice');
    assert.deepEqual((await hers(k)).map((l) => [l.text.split(/[\s,✂]/)[0], l.cut]), [['Recap:', false], ['Yes', true], ['Recap:', false]], 'the recap whole, her answer to the line cut by the drop (U161), the recap again');
    assert.deepEqual(seen, [], 'nothing was handed on');
  } finally {
    await k.done();
  }
});

// A line that comes while the session connects again: an answer is due at the resume, so the session is not at rest and nothing goes back (#reconnect). Her answer to the line is what
// she says next, and the rest after it lets the recap go (#idle): its line stays cut (✂), as on main (a known limitation: chief's decision C364, 2026-12-01, in C335's entry). The pins here are that it is not asked again, and that
// nothing is left for a close to hand on.
test('Koe live: the session drops while she says the recap asked aloud and a line is typed while it connects again: the line is answered, the recap is not asked again, and it was let go', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5), ...ARRIVING }, { said: 'Ten, every day.', audio: tone(0.3) }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    const h = holdSetups(k);
    drop(k);
    await until(() => h.asked() === 1, 5000);
    k.agent.send('When does the museum open?');
    await soon(async () => (await k.events(['msg.user'])).length === 1);
    await wait(100); // on its way to the session, waiting for it: the answer is due
    h.release();
    await back(k);
    await soon(async () => (await hers(k)).length === 2, 10_000);
    await quiet(k);
    await wait(500);
    await quiet(k);
    assert.equal(given(k, 'Tell the recap'), 1, 'never asked again');
    assert.deepEqual((await hers(k)).map((l) => [l.text.split(/[\s,✂]/)[0], l.cut]), [['Recap:', true], ['Ten', false]], 'her line cut, her answer to the typed line, and nothing more');
    k.agent.live.close('quiet'); // a close that hands on what is still held
    assert.deepEqual(seen, [], 'and it was let go once the line was answered: that close had nothing to hand on');
    assert.deepEqual(await wokeIn(k, 'Tell the recap'), [], 'no other half has it');
    assert.equal(k.agent.live.owing, false);
  } finally {
    await k.done();
  }
});

// The same line, which the resumed session never answers: after 8 seconds a fresh session gets the line again (#silent), and the recap, let go at the rest after that answer, is not.
test('Koe live: a line typed while the session connects again after a drop in the recap is never answered: a fresh session gets the line again, and the recap is not asked again', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5), ...ARRIVING }, { silent: true }, { said: 'Ten, every day.', audio: tone(0.3) }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    const h = holdSetups(k);
    drop(k);
    await until(() => h.asked() === 1, 5000);
    k.agent.send('When does the museum open?');
    await soon(async () => (await k.events(['msg.user'])).length === 1);
    await wait(100);
    h.release();
    await soon(async () => (await hers(k)).length === 2, 15_000);
    await quiet(k);
    await wait(1500); // past another 8-second wait
    await quiet(k);
    assert.equal(given(k, 'museum open'), 2, 'the fresh session got the line again');
    assert.equal(given(k, 'Tell the recap'), 1, 'the recap never went in again');
    assert.deepEqual((await hers(k)).map((l) => [l.text.split(/[\s,✂]/)[0], l.cut]), [['Recap:', true], ['Ten', false]]);
    k.agent.live.close('quiet');
    assert.deepEqual(seen, [], 'nothing was handed on');
    assert.equal(k.agent.live.owing, false);
  } finally {
    await k.done();
  }
});

// The Stop or Start fresh after a line typed while the session connects again, before her answer to it: the recap she was given stays in #given (the line's answer is due, so nothing went
// back), and the close lets it go as it does with no drop: the Stop stops her and the card stands (the user's pick of 2026-11-12, the stop moved to the Stop on 2026-11-30), Start fresh hands on nothing that went in.
for (const [how, act] of /** @type {[string, (k: any) => Promise<unknown>][]} */ ([
  ['a Stop stops her', async (k) => { k.agent.stop(); await until(() => k.agent.live.state === 'closed', 5000); }],
  ['Start fresh runs', async (k) => { assert.equal(await k.agent.startFresh(), 'done'); }],
])) {
  test(`Koe live: the session drops while she says the recap asked aloud, a line is typed while it connects again, and ${how} before her answer to it: nothing of the recap comes back or is left for a later session`, async () => {
    const k = await liveKit([{ said: SAID, audio: tone(5), ...ARRIVING }, { said: 'Ten, every day.', audio: tone(0.3), delayMs: 3000 }, { said: AGAIN, audio: tone(0.3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
    try {
      const seen = handedOn(k);
      await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
      const h = holdSetups(k);
      drop(k);
      await until(() => h.asked() === 1, 5000);
      k.agent.send('When does the museum open?');
      await soon(async () => (await k.events(['msg.user'])).length === 1);
      await wait(100);
      h.release();
      await back(k);
      await soon(async () => given(k, 'museum open') === 1);
      await act(k);
      await quiet(k);
      assert.equal(k.agent.live.owing, false, 'nothing waits for the next session');
      assert.deepEqual(seen.filter((w) => w.kind === 'recap'), [], 'nothing was handed on');
      assert.deepEqual(await wokeIn(k, 'Tell the recap'), [], 'no other half has it');
      assert.equal(given(k, 'Tell the recap'), 1, 'no session was asked it again');
      assert.deepEqual(seen.filter((w) => w.kind === 'recap'), [], 'and nothing was handed on since');
    } finally {
      await k.done();
    }
  });
}

// The traveller's turn going on or answered at the resume is an input due: the session is not at rest, nothing goes back, and the recap is let go at the rest after her answer to them
// (a line of hers the drop cut stays cut, as on main). The stand-in is Gemini's; speech goes in as it does with a tap: the dock listens, the microphone is open.
for (const [how, speaking] of /** @type {[string, boolean][]} */ ([['is still speaking', true], ['has finished speaking, and her answer is due', false]])) {
  test(`Koe live: the session drops while she says the recap asked aloud, and the traveller ${how} when it connects again: she answers them, and the recap is not asked again`, async () => {
    const k = await liveKit([
      { heard: 'Where should we eat?', said: 'There is a taco stand ahead.', audio: tone(0.5) },
      { said: SAID, audio: tone(5), ...ARRIVING },
      { heard: 'Where should we eat?', said: 'The taco stand, still.', audio: tone(0.5) },
      { said: AGAIN, audio: tone(0.3) },
    ], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
    try {
      const seen = handedOn(k);
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.tap();
      await until(() => k.agent.live.listening, 3000);
      await say(k, 'where-eat');
      await soon(async () => (await hers(k)).length === 1, 10_000);
      await idleAtOnce(k);
      k.platform.mic.feed(hush(0.5), 16_000);
      await wait(100);
      k.agent.wake(RECAP);
      await soon(async () => given(k, 'Tell the recap') === 1);
      await until(() => k.platform.streams.length === 2, 30_000);
      await wait(600);
      assert.equal(k.agent.live.view.name, 'speaking', 'she is saying it');
      const h = holdSetups(k);
      drop(k);
      await until(() => h.asked() === 1, 5000);
      const where = await clip('where-eat');
      if (speaking) {
        k.platform.mic.feed(cat(hush(0.3), where.subarray(0, where.length >> 1)), 16_000);
        await soon(async () => k.agent.live.view.name === 'hearing', 6000);
      } else await say(k, 'where-eat');
      await wait(100);
      h.release();
      await back(k);
      if (speaking) k.platform.mic.feed(cat(where.subarray(where.length >> 1), hush(1)), 16_000);
      await soon(async () => (await hers(k)).length === 3, 10_000);
      await quiet(k);
      await wait(500);
      await quiet(k);
      assert.equal(given(k, 'Tell the recap'), 1, 'never asked again');
      assert.deepEqual((await hers(k)).map((l) => [l.text.split(/[\s,✂]/)[0], l.cut]), [['There', false], ['Recap:', true], ['The', false]], 'her answer to them, the recap cut, her answer to them, and nothing more');
      k.agent.live.close('quiet');
      assert.deepEqual(seen, [], 'nothing was handed on');
      assert.equal(k.agent.live.owing, false);
    } finally {
      await k.done();
    }
  });
}

// Where a resumed Gemini goes on by herself, nothing is asked again: a drop while her call for the recap runs, or in the wait for what she says after its answer (real Gemini 3.8
// Live, 2026-11-30: 35 of 36 went on by herself, never asked again; in the wait after the lookup's answer a quiet close handed the recap on after she had told it in 3 of 10 runs,
// C332's kind), so the wait carries over to the connection that comes back and the rest after her decides, as with no drop. The stand-in never speaks after a resume, so what these
// tests pin is that nothing was asked again: the lookup line alone, and 8 seconds on, the wait runs out (C335's second shape, an accepted limitation).
const LOOKUP = [
  { said: 'Let me pull up your recap.', audio: tone(0.4), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 500, andThen: true },
  { said: SAID, audio: tone(2), delayMs: 3000 },
  { said: AGAIN, audio: tone(0.3) },
];
for (const [what, held] of /** @type {[string, boolean][]} */ ([['while her call for it runs', true], ['in the wait for what she says after its answer', false]])) {
  test(`Koe live: the session drops ${what}, and comes back: the recap is not asked again`, async () => {
    const k = await liveKit(LOOKUP, { pace: 1, koe: { type: [asleep, asleep, asleep] } });
    try {
      const seen = handedOn(k);
      /** @type {() => void} */
      let release = () => {};
      let called = 0;
      if (held) {
        const gate = new Promise((r) => { release = () => r(undefined); });
        const call = k.agent.koe.liveCall.bind(k.agent.koe);
        k.agent.koe.liveCall = async (/** @type {any} */ c, /** @type {string} */ w) => { called += 1; await gate; return call(c, w); };
      }
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.wake(RECAP);
      await soon(async () => (held ? called === 1 : (await hers(k)).length === 1), 10_000);
      await wait(200);
      drop(k);
      await back(k);
      release();
      await soon(async () => (await silences(k)).length === 1, 15_000); // the wait ran out: nothing is said after the lookup line, which is what is asserted next
      await quiet(k);
      assert.equal(given(k, 'Tell the recap'), 1, 'the session that came back was not asked it again');
      assert.deepEqual((await hers(k)).map((l) => l.text.split(/[\s,✂]/)[0]), ['Let'], 'her lookup line alone');
      assert.equal((await silences(k)).length, 1, 'her wait for what she says after it ran out, once');
      assert.deepEqual(seen, [], 'nothing was handed on');
      assert.equal(k.agent.live.owing, false);
    } finally {
      await k.done();
    }
  });
}

// Behind a refused resume a fresh session opens, which never saw her call: the connection installed without the handle ends the wait for what she says after it (#connect), so
// the session is at rest and what she was given goes in again, as after a drop in her spoken answer (the refused-resume Deferred entry's second part): a drop in the wait after
// her call's answer, or while her call runs and is answered as the session connects again. Her call still running once the fresh session is up: its answer goes into that session; the stand-in says
// nothing after a call's answer, so here the wait runs out and the recap is not told (what real Gemini does is in docs/limitations.md, the refused-resume Deferred entry).
for (const [what, when, told] of /** @type {[string, 'answered' | 'before' | 'after', boolean][]} */ ([
  ['in the wait for what she says after its answer', 'answered', true],
  ['while her call for it runs, answered as it connects again', 'before', true],
  ['while her call for it runs, answered once the fresh session is up', 'after', false],
])) {
  test(`Koe live: the session drops ${what}, and the provider refuses the resume: ${told ? 'the fresh session is asked the recap again at once, and she tells it' : 'its answer goes into the fresh session, and on the stand-in, which says nothing after it, the recap is not told'}`, async () => {
    const k = await liveKit(LOOKUP, { pace: 1, server: { expired: true }, koe: { type: [asleep, asleep, asleep] } });
    try {
      const seen = handedOn(k);
      /** @type {() => void} */
      let release = () => {};
      let called = 0;
      let answered = 0;
      const gate = when === 'answered' ? Promise.resolve() : new Promise((r) => { release = () => r(undefined); }); // P5's call is answered at once
      const call = k.agent.koe.liveCall.bind(k.agent.koe);
      k.agent.koe.liveCall = async (/** @type {any} */ c, /** @type {string} */ w) => {
        called += 1;
        await gate;
        const out = await call(c, w);
        answered += 1;
        return out;
      };
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.wake(RECAP);
      if (when === 'answered') await soon(async () => (await hers(k)).length === 1 && answered === 1, 10_000); // her lookup line, and her call answered: the wait after it
      else {
        await soon(async () => called === 1, 10_000);
        await wait(200);
      }
      const h = holdSetups(k);
      drop(k);
      await until(() => h.asked() === 1, 5000); // it connects again
      if (when === 'before') {
        release();
        await until(() => answered === 1, 5000);
        await settled();
      }
      h.release();
      await back(k, 3); // the resume refused, then the fresh session
      if (when === 'after') {
        await soon(async () => (await lives(k, 'ready')).length === 2, 10_000); // the fresh session is the session's: back() can be true before annai has it
        release();
        await soon(async () => (await silences(k)).length === 1, 15_000); // the wait for what she says after it ran out
      } else await soon(async () => (await hers(k)).length === 2, 10_000);
      await quiet(k);
      assert.deepEqual(got(k, 'setup').map((/** @type {any} */ m) => (m.setup.sessionResumption?.handle ? 'resume' : 'fresh')), ['fresh', 'resume', 'fresh'], 'the handle was refused, and a fresh session opened');
      if (told) {
        assert.equal(given(k, 'Tell the recap'), 2, 'the fresh session was asked it, once');
        const lines = await hers(k);
        assert.deepEqual(lines.map((l) => l.text.split(/[\s,✂]/)[0]), ['Let', 'Recap:'], 'her lookup line, then the recap');
        assert.equal(lines[1].cut, false, 'told whole');
        assert.equal((await silences(k)).length, 0, 'no wait ran out: it ended as the fresh session came');
        assert.equal(got(k, 'toolResponse').length, 1, 'her call answered once');
      } else {
        assert.equal(given(k, 'Tell the recap'), 1, 'not asked again');
        assert.deepEqual((await hers(k)).map((l) => l.text.split(/[\s,✂]/)[0]), ['Let'], 'her lookup line alone');
        const order = k.server.received().map((/** @type {any} */ m) => Object.keys(m)[0]);
        assert.ok(order.lastIndexOf('setup') < order.indexOf('toolResponse'), 'her call answered in the fresh session (on main: sent nowhere)');
        assert.equal(order.filter((x) => x === 'toolResponse').length, 1, 'once');
      }
      k.agent.live.close('quiet');
      assert.deepEqual(seen, [], 'nothing was handed on');
      assert.equal(k.agent.live.owing, false);
    } finally {
      await k.done();
    }
  });
}

// A GoAway moves the session with its handle (#reconnect('goaway')), as a drop does: the reminder and the recap went in as one text and her answer had not begun, so both go in
// again as one text; the wait for the text, which the reminder's owed word ends (#again), carries nothing over.
test('Koe live: a GoAway comes after a reminder she owes and the recap asked aloud went in as one text and before her answer: both go in again, once, as one text', async () => {
  const k = await liveKit([{ said: 'Hello.', delayMs: 400, goAway: 5 }, { said: SAID, audio: tone(0.3), delayMs: 2500 }, { said: AGAIN, audio: tone(0.3) }, { said: 'Third.', audio: tone(0.3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.agent.send('Hello');
    await soon(async () => texts(k).length === 1);
    k.agent.wake(RECAP);
    k.agent.wake(BRIDGE);
    await soon(async () => k.server.connections().length === 2 && k.agent.live.state === 'open', 10_000);
    await soon(async () => texts(k).length === 3, 10_000);
    await quiet(k);
    assert.equal(given(k, 'Tell the recap'), 2, 'the recap went in again, once');
    assert.equal(given(k, 'old bridge'), 2, 'and the reminder with it');
    assert.ok(texts(k)[2].includes('old bridge') && texts(k)[2].includes('Tell the recap'), 'as one text again');
    assert.deepEqual(seen, [], 'nothing was handed on');
  } finally {
    await k.done();
  }
});

// The close's quiet-tail rule keeps its condition (spec §10.8, Closing): in the quiet tail of her line heard whole, with an answer still due (a line typed in it), the session is
// not at rest, so a drop for good hands the recap on, once, as a close there does (C332's accepted double).
test('Koe live: the session said the recap asked aloud whole, a line is typed in the quiet tail of her sound, and the session drops for good before it is answered: the recap is handed on, once', async () => {
  const k = await liveKit([{ said: SAID, audio: join(tone(0.4), zeros(1.5)), endAt: 500 }, { said: 'Ten, every day.', audio: tone(0.3), delayMs: 5000 }], { pace: 1, kokoro: [{ rules: [{ match: '.', reply: asleep }] }], koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await wait(650);
    k.agent.send('When does the museum open?');
    await soon(async () => given(k, 'museum open') === 1);
    assert.equal(k.agent.live.view.name, 'speaking', 'still in her sound: its quiet tail, with the line due');
    await k.server.stop();
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual(seen.map((w) => w.kind), ['recap'], 'handed on, once');
    assert.deepEqual(await wokeIn(k, 'Tell the recap'), ['kokoro'], 'Kokoro has it, once (U161)');
  } finally {
    await k.done();
  }
});

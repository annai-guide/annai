// A wake the live session was given to say, with nothing owed (the recap asked aloud, a watch with no reminder), whose answer a close cuts (the Deferred entry "Voice
// going off while Koe says a recap loses the rest of it", which this change closes; spec §10.8, Closing). Such a wake went in as text and was tracked nowhere once in,
// so the close had nothing to hand on: the answer stopped where it was cut, and nothing said or showed the rest. Now the session keeps it, from when it goes in until her
// answer to it ends (live.js #given), and a close cuts it: voice off, the pathway, a switch, a drop and the day's spend hand it on with the reminders (Halves' #handOn):
// Koe · Chat answers it, or, with Koe live and no session, or down, the recap is Kokoro's (#backstop), always in its own conversation, and as the phone's voice mode is then
// (in text with voice off, spoken with voice on). A tap, her sleep and Start fresh stop her: what went in is let go (the user's pick of 2026-11-12, "a tap means stop, and
// the card stands"); the page going out of view has it go in again once back, as a reminder in flight does; Erase forgets it. Beside it: a recap asked aloud whose route
// fails before any hand-on (a read its refresh needs refused) is Kokoro's too (#liveFailed), not lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce, raw } from './agent-kit.js';
import { liveKit, soon, tone, texts, lives } from './koe-live-kit.js';
import { wait, join, zeros } from './live-flight-kit.js';
import { createTrip } from '../../src/core/scopes.js';

const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const RECAP = { kind: 'recap', aloud: true, text: 'Tell the recap of this trip, aloud.' };
/** A watch's wake whose reminder the phone's notification showed already: nothing owed, hers to say. */
const MUSEUM = { kind: 'trigger', text: 'Your watch fired: the museum opens at ten.', fallbacks: [] };
/** A watch's wake with only a cue (a place, the road): owed only until a model has it, then hers to say. */
const BRIDGE = { kind: 'trigger', text: 'Your watch fired: the old bridge is near.', fallbacks: [{ watch: 'bridge', text: 'The old bridge is near.', cue: true }] };
const SAID = 'Recap: the museum, the bridge, the bay, and the long drive home along the coast.';
/** Until nothing more can run. */
const settled = () => new Promise((r) => setTimeout(r, 30));
/** @param {any} k @param {string} scope @param {string} type */
const recordsIn = async (k, scope, type) => k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(scope, { types: [type] }));
/** The halves whose wake records in a conversation carry these words, one per record ('one': Shiori as one). @param {any} k @param {string} scope @param {string} words */
const wokeIn = async (k, scope, words) => (await recordsIn(k, scope, 'wake')).filter((/** @type {any} */ e) => JSON.stringify(e.data).includes(words)).map((/** @type {any} */ e) => e.data.half ?? 'one');
/** The text turns the session got that carry these words. @param {any} k @param {string} words */
const given = (k, words) => texts(k).filter((/** @type {string} */ x) => x.includes(words)).length;
/** Everything settled, twice: a hand-on is a route, and the turn it starts. @param {any} k */
const quiet = async (k) => {
  await settled();
  await idleAtOnce(k);
  await settled();
  await idleAtOnce(k);
};

/**
 * Her answer to what was given is playing in real time (5 s of it), a moment in: what a close now cuts. @param {any} k @param {(k: any) => unknown} send
 * @param {string} words the given text's
 */
async function saying(k, send, words) {
  k.platform.streamSpeed = 1;
  await k.voice.unlock();
  await send(k);
  await soon(async () => given(k, words) === 1);
  await until(() => k.platform.streams.length === 1, 30_000);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(k.agent.live.view.name, 'speaking', 'she is saying it');
}

/** What Koe · Chat or Kokoro says of the recap handed on: a line, to be shown as text with voice off, or said with voice on. */
const speaks = { toolCalls: [{ name: 'speak', input: { text: 'Recap: the museum.' } }, { name: 'sleep', input: {} }] };
/** Koe on a chat model: Koe · Chat answers what the close hands on. No Koe model: with voice off Shiori is one, and Kokoro answers the recap. */
const MODES = /** @type {[string, any, string][]} */ ([
  [' (Koe on a chat model)', { koe: { type: [speaks, asleep, asleep] } }, 'koe'],
  [' (no Koe model)', { kokoro: [{ rules: [{ match: 'Tell the recap', reply: speaks }, { match: '.', reply: asleep }] }] }, 'one'],
]);

/**
 * Every wake the session's close handed on (Halves' #handOn), seen at the close's own call: a hand-on that comes late can't hide from a test that nothing was handed on.
 * @param {any} k @returns {any[]}
 */
function handedOn(k) {
  const seen = /** @type {any[]} */ ([]);
  const owed = k.agent.live.c.owed;
  k.agent.live.c.owed = (/** @type {any[]} */ notes) => { seen.push(...notes); return owed(notes); };
  return seen;
}
/** Those with these words. @param {any[]} seen @param {string} words */
const of = (seen, words) => seen.filter((w) => String(w.text).includes(words));

for (const [mode, koe, who] of MODES) {
  const name = who === 'koe' ? 'Koe · Chat' : 'Kokoro';
  test(`Koe live: the session is saying the recap asked aloud when voice goes off (the chip): it is answered once more, in text, in its own conversation, never by the session again${mode}`, async () => {
    const k = await liveKit([{ said: SAID, audio: tone(5) }], { pace: 1, ...koe });
    try {
      const seen = handedOn(k);
      await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
      await k.voice.choose('off');
      await until(() => k.agent.live.state === 'closed', 30_000);
      await quiet(k);
      assert.equal(of(seen, 'Tell the recap').length, 1, 'the close handed it on, once');
      assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [who], `${name} has it, once`);
      assert.equal(given(k, 'Tell the recap'), 1, 'the session was given it once');
      const lines = await k.events(['out.speak']);
      assert.equal(lines.find((/** @type {any} */ e) => e.data.live).data.cut, true, 'her line was cut where it was heard');
      const [answer] = lines.filter((/** @type {any} */ e) => !e.data.live);
      assert.equal(answer?.data.text, 'Recap: the museum.', `${name} answered it`);
      assert.ok(!answer.data.voice && !k.platform.log.some((/** @type {string} */ l) => l.includes('Recap: the museum.')), 'in text: the traveller turned voice off, and nothing is said aloud');
    } finally {
      await k.done();
    }
  });

  test(`Koe live: the recap asked aloud waits behind her answer to a typed line when voice goes off: it is answered once, and the session never had it${mode}`, async () => {
    const k = await liveKit([{ said: 'Hello! Lovely to hear from you on this long and winding road.', audio: tone(5) }], { pace: 1, ...koe });
    try {
      await saying(k, (x) => x.agent.send('Hello there'), '[typed] Hello there');
      const wake = k.agent.live.wake.bind(k.agent.live);
      let took = false;
      k.agent.live.wake = (/** @type {any} */ w) => wake(w).then((/** @type {boolean} */ ok) => (took = ok));
      k.agent.wake(RECAP);
      await until(() => took, 30_000); // the session has it, waiting for her answer to end
      await k.voice.choose('off');
      await until(() => k.agent.live.state === 'closed', 30_000);
      await quiet(k);
      assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [who], `${name} has it, once`);
      assert.equal(given(k, 'Tell the recap'), 0, 'the session never had it');
      assert.equal(k.agent.live.owing, false, 'nothing is left for a later session');
    } finally {
      await k.done();
    }
  });

  // A drop the session doesn't come back from, with voice still on: the recap is handed on and answered as any answer is (spoken), and that turn is the finish: no
  // second turn is asked to "finish briefly" what the first just told.
  test(`Koe live: the session is saying the recap asked aloud when it drops for good: it is answered once, spoken, and no second turn is asked to finish it${mode}`, async () => {
    const k = await liveKit([{ said: SAID, audio: tone(5) }], { pace: 1, ...koe });
    try {
      // What Kokoro is handed is read at its queue: a Kokoro that speaks the recap leaves no wake record for a note it was handed after it.
      const noted = /** @type {any[]} */ ([]);
      const enqueue = k.agent.kokoro.enqueue.bind(k.agent.kokoro);
      k.agent.kokoro.enqueue = (/** @type {any} */ w) => { noted.push(w); return enqueue(w); };
      await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
      await k.server.stop();
      await soon(async () => (await wokeIn(k, k.trip, 'Tell the recap')).length > 0, 10_000);
      await quiet(k);
      assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [who === 'koe' ? 'koe' : 'kokoro'], `${name} has it, once`);
      assert.deepEqual(await wokeIn(k, k.trip, 'finish briefly'), [], 'no cue to finish it');
      assert.deepEqual(await wokeIn(k, k.trip, "Koe can't speak"), [], 'nor a second turn for Kokoro');
      assert.deepEqual(noted.filter((w) => String(w.text).includes("Koe can't speak")), [], 'Kokoro is not handed the Koe-down note');
      assert.ok(k.platform.log.includes('play m-say:Recap: the museum.'), 'spoken: voice is on');
    } finally {
      await k.done();
    }
  });
}

// A watch with no reminder (the phone's notification showed it), or only a cue: Kokoro has the wake from the start, as ever, and Koe · Chat answers what the cut
// session didn't say. With no Koe model, Kokoro alone answers, as it had it already: nothing more (never twice).
for (const [what, w, words] of /** @type {[string, any, string][]} */ ([['a watch whose reminder the phone showed', MUSEUM, 'museum opens'], ['a watch with only a cue', BRIDGE, 'old bridge']])) {
  test(`Koe live: the session is saying ${what} when voice goes off: Koe · Chat answers it, once (Koe on a chat model)`, async () => {
    const k = await liveKit([{ said: SAID, audio: tone(5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
    try {
      await saying(k, (x) => x.agent.wake(w), words);
      await k.voice.choose('off');
      await until(() => k.agent.live.state === 'closed', 30_000);
      await quiet(k);
      assert.deepEqual((await wokeIn(k, k.trip, words)).sort(), ['koe', 'kokoro'], "Kokoro's wake as it came, and Koe · Chat's, once");
      assert.equal(given(k, words), 1, 'the session was given it once');
    } finally {
      await k.done();
    }
  });

  test(`Koe live: the session is saying ${what} when voice goes off: Kokoro had it from the start, and nothing more (no Koe model)`, async () => {
    const k = await liveKit([{ said: SAID, audio: tone(5) }], { pace: 1 });
    try {
      await saying(k, (x) => x.agent.wake(w), words);
      await k.voice.choose('off');
      await until(() => k.agent.live.state === 'closed', 30_000);
      await quiet(k);
      assert.deepEqual(await wokeIn(k, k.trip, words), ['kokoro'], "Kokoro's wake as it came, alone");
      assert.equal(given(k, words), 1, 'the session was given it once');
    } finally {
      await k.done();
    }
  });
}

test('Koe live: the session is saying the recap asked aloud when another conversation opens: it is written into its own conversation, and nothing of it in the one opened', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const other = await createTrip(k.ws, { title: 'Kyoto' });
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    await k.agent.open(other);
    await quiet(k);
    assert.equal((await wokeIn(k, k.trip, 'Tell the recap')).length, 1, 'written into its own conversation, once, for when it is opened again');
    assert.deepEqual(await wokeIn(k, other, 'Tell the recap'), [], 'nothing in the one opened');
    assert.equal(given(k, 'Tell the recap'), 1, 'the session was given it once');
  } finally {
    await k.done();
  }
});

// A wake Halves.remind gives the session (reminders from another conversation, said as a trigger is) names no conversation: the session stamps the open one's as it
// takes it, so a hand-on after a switch can't land it in the conversation opened.
test("Koe live: reminders of another conversation are waiting in the session when a third opens: the wake handed on names the conversation the session was in, and none lands in the one opened", async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const [elsewhere, opened] = [await createTrip(k.ws, { title: 'Kyoto' }), await createTrip(k.ws, { title: 'Nara' })];
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.send('Hello there'), '[typed] Hello there');
    const wake = k.agent.live.wake.bind(k.agent.live);
    let took = false;
    k.agent.live.wake = (/** @type {any} */ w) => wake(w).then((/** @type {boolean} */ ok) => (took = ok));
    k.agent.remind([{ watch: 'bridge', text: 'The old bridge is near.' }], elsewhere);
    await until(() => took, 30_000); // waiting for her answer to end
    await k.agent.open(opened);
    await quiet(k);
    const [reminders] = of(seen, 'Reminders for the user');
    assert.equal(reminders?.scope, k.trip, 'the conversation the session was in');
    assert.deepEqual(await wokeIn(k, opened, 'Reminders for the user'), [], 'nothing in the one opened');
  } finally {
    await k.done();
  }
});

// Start fresh stops both halves' turns (spec §6.5): what went in is let go, as a tap lets go of it (the recap stays readable on its screen); what still waits, never begun,
// is handed on (Kokoro answers it below the divider, as a recap that waited on a connecting session always was).
test('Koe live: the session is saying the recap asked aloud when Start fresh runs: it is let go, and nobody has it', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    assert.equal(await k.agent.startFresh(), 'done');
    await quiet(k);
    assert.deepEqual(of(seen, 'Tell the recap'), [], 'the close handed nothing on');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'nobody has it');
    assert.equal(given(k, 'Tell the recap'), 1, 'the session was given it once');
  } finally {
    await k.done();
  }
});

test('Koe live: the recap asked aloud waits behind her answer to a typed line when Start fresh runs: Kokoro has it, once, after the divider', async () => {
  const k = await liveKit([{ said: 'Hello! Lovely to hear from you on this long and winding road.', audio: tone(5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    await saying(k, (x) => x.agent.send('Hello there'), '[typed] Hello there');
    const wake = k.agent.live.wake.bind(k.agent.live);
    let took = false;
    k.agent.live.wake = (/** @type {any} */ w) => wake(w).then((/** @type {boolean} */ ok) => (took = ok));
    k.agent.wake(RECAP);
    await until(() => took, 30_000);
    assert.equal(await k.agent.startFresh(), 'done');
    await quiet(k);
    const woke = (await recordsIn(k, k.trip, 'wake')).filter((/** @type {any} */ e) => JSON.stringify(e.data).includes('Tell the recap'));
    const [fresh] = (await recordsIn(k, k.trip, 'compaction')).filter((/** @type {any} */ e) => e.data.mode === 'fresh');
    assert.deepEqual(woke.map((/** @type {any} */ e) => [e.data.half, e.seq > fresh.seq]), [['kokoro', true]], "Kokoro's wake carries it, once, below the divider");
    assert.equal(given(k, 'Tell the recap'), 0, 'the session never had it');
  } finally {
    await k.done();
  }
});

test('Koe live: the session is saying the recap asked aloud when the page goes out of view: the session is given it again once the page is back, and no other half has it', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5) }, { said: SAID, audio: tone(0.5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    k.agent.hush('away');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    k.platform.streamSpeed = 20; // what she says once back plays quickly
    k.agent.shown();
    await quiet(k);
    assert.equal(given(k, 'Tell the recap'), 2, 'the session is given it again once the page is back');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'no other half has it');
  } finally {
    await k.done();
  }
});

// Erase forgets what went in and what waits: nothing handed on, nothing said.
test('Koe live: the session is saying the recap asked aloud when everything is erased: it is forgotten, and nobody has it', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    k.agent.hush('erase');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual(of(seen, 'Tell the recap'), [], 'the close handed nothing on');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'nobody has it');
    assert.equal(k.agent.live.owing, false, 'nothing is left for a later session');
  } finally {
    await k.done();
  }
});

// Her sleep stops her as a tap does: what went in is let go, and nothing is handed on (her line of the recap is written, cut, at the typed line).
test('Koe live: the session is saying the recap asked aloud and the traveller types "go to sleep": she sleeps, and nobody has the recap', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] }, server: { onText: { match: /go to sleep/, turn: { tool: { name: 'sleep', args: {} } } } } });
  try {
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    k.agent.send('Stop, go to sleep.');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual(of(seen, 'Tell the recap'), [], 'the close handed nothing on');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'nobody has it');
    assert.equal(given(k, 'Tell the recap'), 1, 'the session was given it once');
  } finally {
    await k.done();
  }
});

// Her sleep keeps what still waits for the next session, as a tap does: a recap that hadn't gone in (it waits behind her answer to a typed line) is neither handed on at her
// sleep nor said by a session that opens right after "go to sleep".
test('Koe live: the recap asked aloud waits behind her answer to a typed line and the traveller types "go to sleep": she sleeps, and the recap waits for the next session, unsaid', async () => {
  const k = await liveKit([{ said: 'Hello! Lovely to hear from you on this long and winding road.', audio: tone(5) }], {
    pace: 1,
    kokoro: [{ rules: [{ match: 'Tell the recap', reply: speaks }, { match: '.', reply: asleep }] }],
    server: { onText: { match: /go to sleep/, turn: { tool: { name: 'sleep', args: {} } } } },
  });
  try {
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.send('Hello there'), '[typed] Hello there');
    const wake = k.agent.live.wake.bind(k.agent.live);
    let took = false;
    k.agent.live.wake = (/** @type {any} */ w) => wake(w).then((/** @type {boolean} */ ok) => (took = ok));
    k.agent.wake(RECAP);
    await until(() => took, 30_000); // the session has it, waiting for her answer to end
    k.agent.send('Stop, go to sleep.');
    await until(() => k.agent.live.state === 'closed', 30_000);
    assert.deepEqual(of(seen, 'Tell the recap'), [], 'the close handed nothing on'); // read at the close's own call: a hand-on that comes late can't hide
    await quiet(k);
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'nobody has it');
    assert.equal((await lives(k, 'open')).length, 1, 'no session opened to say it');
    assert.equal(k.agent.live.owing, true, 'it waits for the next session');
  } finally {
    await k.done();
  }
});

// What stays as it was: a tap stops her (the user's pick, "a tap means stop, and the card stands": nothing handed on, nothing said); her line heard whole has answered
// it, so a close after it hands nothing on (never twice), and so does a drive's end, which lets her sentence end whole before it closes.
for (const [what, then] of /** @type {[string, (k: any) => Promise<unknown>][]} */ ([
  ['a tap stops her, and voice then goes off', async (k) => {
    assert.equal(k.agent.tap(), 'cut');
    await until(() => k.agent.live.listening, 30_000);
    await k.voice.choose('off');
  }],
  ['a drive ends (voice off once her sentence has ended)', async (k) => k.agent.live.closeSoon('voice off')],
])) {
  test(`Koe live: the session is saying the recap asked aloud and ${what}: nothing more of it`, async () => {
    const k = await liveKit([{ said: SAID, audio: tone(3) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
    try {
      const seen = handedOn(k);
      await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
      await then(k);
      await until(() => k.agent.live.state === 'closed', 30_000);
      await quiet(k);
      assert.deepEqual(of(seen, 'Tell the recap'), [], 'the close handed nothing on');
      assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'nobody has it again');
      assert.equal(given(k, 'Tell the recap'), 1, 'the session was given it once');
    } finally {
      await k.done();
    }
  });
}

test('Koe live: the session said the recap asked aloud whole, and voice then goes off: nothing more of it', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(0.5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.live));
    await settled();
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual(of(seen, 'Tell the recap'), [], 'the close handed nothing on');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'nobody has it again');
  } finally {
    await k.done();
  }
});

// The close's own rule, for a line heard whole whose end the session hasn't written yet (her sound played past her last loud sample, the quiet tail her player still
// holds): the recap is said, and a voice off in the tail hands nothing on. Without it the recap is told again.
test('Koe live: the session said the recap asked aloud whole, and voice goes off in the quiet tail of her sound: nothing more of it', async () => {
  const k = await liveKit([{ said: SAID, audio: join(tone(0.4), zeros(1.5)), endAt: 500 }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await wait(750);
    assert.equal(k.agent.live.view.name, 'speaking', 'still in her sound: its quiet tail');
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual(of(seen, 'Tell the recap'), [], 'the close handed nothing on');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'nobody has it again');
    assert.notEqual((await k.events(['out.speak'])).find((/** @type {any} */ e) => e.data.live)?.data.cut, true, 'her line was heard whole');
  } finally {
    await k.done();
  }
});

// OpenAI Realtime answers one response at a time: a line typed while she says the recap waits for it, and her recap is said whole before her answer to the line. Her
// first whole line has answered the recap, so voice off during the second answer hands nothing on (never twice).
test('OpenAI Realtime: the session says the recap asked aloud whole, a line typed meanwhile is answered next, and voice goes off in that answer: nothing more of the recap', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(3) }, { said: 'Yes, until ten tonight, and the line is short.', audio: tone(5) }], { pace: 0.05, live: { type: 'openai-realtime' }, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await wait(500);
    k.agent.send('When does the museum open?');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.live && e.data.text === SAID), 10_000); // her recap, whole
    await soon(async () => k.agent.live.view.name === 'speaking', 6000); // her answer to the line
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.equal((await k.events(['out.speak'])).find((/** @type {any} */ e) => e.data.live)?.data.cut, undefined, 'her recap was heard whole');
    assert.deepEqual(of(seen, 'Tell the recap'), [], 'the close handed nothing on');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'nobody has it again');
  } finally {
    await k.done();
  }
});

// Her answer to a wake may end with no whole line of hers (here a card alone, which a close can't tell from a cut): the session lets go of the wake when nothing of hers
// goes on and no answer is due, so a later voice off doesn't have it answered again.
test('Koe live: a watch with no reminder is answered by a card alone, and voice goes off after it: nothing more of it', async () => {
  const k = await liveKit([{ tool: { name: 'show', args: { card: { title: 'The museum', text: 'It opens at ten.' } } } }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(MUSEUM);
    await soon(async () => (await k.events(['out.show'])).length > 0, 10_000);
    await quiet(k);
    assert.equal(given(k, 'museum opens'), 1, 'the session was given it once');
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual(of(seen, 'museum opens'), [], 'the close handed nothing on');
    assert.deepEqual(await wokeIn(k, k.trip, 'museum opens'), ['kokoro'], "Kokoro's wake as it came, alone");
  } finally {
    await k.done();
  }
});

// The recap has gone in and her answer hasn't begun: nothing of hers goes on, and no answer is due only once her turn begins. Anything that looks at the session then
// (here a second wake, whose placing opens the session and asks it what goes in next) must not take the recap for answered.
test('Koe live: the recap asked aloud went in and her answer has not begun, a second wake comes, and voice goes off: the recap is answered once', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(3), delayMs: 1500 }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => given(k, 'Tell the recap') === 1);
    const wake = k.agent.live.wake.bind(k.agent.live);
    let took = false;
    k.agent.live.wake = (/** @type {any} */ w) => wake(w).then((/** @type {boolean} */ ok) => (took = ok));
    k.agent.wake(MUSEUM);
    await until(() => took, 30_000); // placed: its #idle has run
    assert.equal(k.agent.live.view.name, 'thinking', 'her answer has not begun');
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.equal(of(seen, 'Tell the recap').length, 1, 'the close handed it on');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['koe'], 'Koe · Chat has it, once');
  } finally {
    await k.done();
  }
});

// A tap that closes the session leaves a recap that waits in memory for the next session; voice going off after it hands it on, once (it was kept in memory for whichever
// session opened next, hours later, before).
test('Koe live: the recap asked aloud waits behind her answer to a typed line, a tap closes the session, and voice then goes off: it is answered once', async () => {
  const k = await liveKit([{ said: 'Hello! Lovely to hear from you on this long and winding road.', audio: tone(5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.send('Hello there'), '[typed] Hello there');
    const wake = k.agent.live.wake.bind(k.agent.live);
    let took = false;
    k.agent.live.wake = (/** @type {any} */ w) => wake(w).then((/** @type {boolean} */ ok) => (took = ok));
    k.agent.wake(RECAP);
    await until(() => took, 30_000);
    assert.equal(k.agent.tap(), 'cut');
    await until(() => k.agent.live.listening, 30_000);
    assert.equal(k.agent.tap(), 'stopped');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual(of(seen, 'Tell the recap'), [], 'the tap handed nothing on');
    assert.equal(k.agent.live.owing, true, 'it waits for the next session');
    await k.voice.choose('off');
    await quiet(k);
    assert.equal(of(seen, 'Tell the recap').length, 1, 'voice off handed it on');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['koe'], 'Koe · Chat has it, once');
    assert.equal(k.agent.live.owing, false, 'nothing is left');
  } finally {
    await k.done();
  }
});

// The recap asked aloud whose route fails before any hand-on (a read its refresh needs refused): Kokoro has it, and the failure is told. On main the route's
// catch showed a wake's reminders only, so the recap was answered by no one.
test("Koe live: a read the recap's route needs is refused: Kokoro has it, once, and the failure is told", async () => {
  const k = await liveKit([{ said: SAID, audio: tone(1) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    await k.voice.unlock();
    const cards = raw(k);
    const config = k.llm.config.bind(k.llm);
    k.llm.config = async () => {
      k.llm.config = config;
      throw new Error('the read was refused');
    };
    k.agent.wake(RECAP);
    await soon(async () => cards.some((n) => n.body === 'the read was refused'));
    await quiet(k);
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['kokoro'], 'Kokoro has it, once');
    assert.deepEqual(cards.filter((n) => n.body === 'the read was refused').length, 1, 'the failure told once');
    assert.equal(given(k, 'Tell the recap'), 0, 'the session never had it');
  } finally {
    await k.done();
  }
});

// OpenAI Realtime makes one response at a time, and the recap's usual shape is a lookup first ("Let me pull up your recap." and a call): a line typed meanwhile is answered
// before the recap itself. Her answer to the line is a whole line, but it is no answer to the recap (it began after the line went in): voice off in the recap hands it on.
test('OpenAI Realtime: a line typed while she looks up the recap asked aloud is answered first, and voice goes off in the recap: it is handed on, once', async () => {
  const k = await liveKit([
    { said: 'Let me pull up your recap.', audio: tone(1), tool: { name: 'list', args: { path: '/trip/' } } },
    { said: 'Yes, until ten tonight, and the line is short.', audio: tone(1.5) },
    { said: SAID, audio: tone(5) },
  ], { pace: 0.5, agent: { secondMs: 1000 }, live: { type: 'openai-realtime' }, koe: { type: [speaks, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    k.agent.send('When does the museum open?');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.live && e.data.text.startsWith('Yes, until ten')), 10_000); // her answer to the line, whole
    await soon(async () => k.agent.live.view.name === 'speaking', 6000); // the recap
    await wait(800);
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.equal(of(seen, 'Tell the recap').length, 1, 'the close handed it on, once');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['koe'], 'Koe · Chat has it, once');
  } finally {
    await k.done();
  }
});

// An urgent watch with no reminder cuts in on the quiet tail of her last line (its loud part has played, its sound has not ended): that line, heard whole and written after the
// watch went in, was no answer to it. Voice off in her answer to the watch hands the watch on, once.
for (const [flavour, live] of /** @type {[string, any][]} */ ([['Gemini Live', {}], ['OpenAI Realtime', { type: 'openai-realtime' }]])) {
  test(`${flavour}: an urgent watch with no reminder cuts in on the quiet tail of her last line, and voice goes off in her answer to it: it is handed on, once`, async () => {
    const k = await liveKit([
      { said: 'Hello! Lovely to hear from you.', audio: join(tone(0.4), zeros(1.5)), endAt: 500 },
      { said: 'Turn left at the bridge, and then follow the signs for the coast road.', audio: tone(5) },
    ], { pace: live.type ? 0.05 : 1, agent: { secondMs: 1000 }, live, koe: { type: [asleep, asleep, asleep] } });
    try {
      const seen = handedOn(k);
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.send('Hello there');
      await soon(async () => k.agent.live.view.name === 'speaking', 6000);
      await wait(650);
      assert.equal(k.platform.streams.length, 1, 'still in her first line: its quiet tail');
      k.agent.wake({ kind: 'trigger', urgent: true, text: 'Your watch fired: the pass road is closed ahead.', fallbacks: [] });
      await until(() => k.platform.streams.length === 2, 30_000); // her answer to the watch
      await wait(800);
      await k.voice.choose('off');
      await until(() => k.agent.live.state === 'closed', 30_000);
      await quiet(k);
      assert.equal(of(seen, 'pass road is closed').length, 1, 'the close handed it on, once');
      assert.deepEqual((await wokeIn(k, k.trip, 'pass road is closed')).sort(), ['koe', 'kokoro'], "Kokoro's wake as it came, and Koe · Chat's, once");
    } finally {
      await k.done();
    }
  });
}

// The traveller cuts the recap with a line of their own, and the session drops for good while she answers it: the recap is handed on (it was cut, and said again from its
// start), and her answer to their line, cut too, is still finished: the cue stays, as it did before the recap was kept.
test('Koe live: the traveller cuts the recap asked aloud with a typed line, and the session drops for good in her answer to it: the recap is handed on, and her answer is finished too', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5) }, { said: 'The museum opens at ten tonight, and the line is short.', audio: tone(5) }], { pace: 1, koe: { type: [speaks, asleep, asleep] } });
  try {
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    k.agent.send('When does the museum open?');
    await until(() => k.platform.streams.length === 2, 30_000); // her answer to the line
    await wait(600);
    await k.server.stop();
    await soon(async () => (await wokeIn(k, k.trip, 'Tell the recap')).length > 0, 10_000);
    await quiet(k);
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['koe'], 'Koe · Chat has the recap, once');
    assert.deepEqual(await wokeIn(k, k.trip, 'finish briefly'), ['koe'], 'and the cue to finish her answer to the line');
  } finally {
    await k.done();
  }
});

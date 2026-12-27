// A wake the live session was given to say, with nothing owed (the recap asked aloud, a watch with no reminder), whose answer a close cuts (the Deferred entry "Voice
// going off while Koe says a recap loses the rest of it", which this change closes; spec §10.8, Closing). Such a wake went in as text and was tracked nowhere once in,
// so the close had nothing to hand on: the answer stopped where it was cut, and nothing said or showed the rest. Now the session keeps it, from when it goes in until the
// session is next at rest (live.js #notes, #rest) or they go on from it once she has begun on it, and a close before that hands it on: voice off, the pathway, a switch, a drop and the day's spend, with the reminders (Halves' #handOn):
// Koe · Chat answers it, or, with Koe live and no session, or down, the recap is Kokoro's (#backstop), always in its own conversation, and as the phone's voice mode is then
// (in text with voice off, spoken with voice on). The Stop, her sleep and Start fresh stop her: what went in is let go (the user's pick of 2026-11-12, "a tap means stop, and
// the card stands"), and the Stop drops a recap that still waits for its turn; the page going out of view has it go in again once back, as a reminder in flight does; Erase forgets it. Beside it: a recap asked aloud whose route
// fails before any hand-on (a read its refresh needs refused) is Kokoro's too (#liveFailed), not lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce, raw, micOpens, assertStopOpenedNoMic, assertDockNotListening } from './agent-kit.js';
import { liveKit, soon, tone, texts, lives, ARRIVING } from './koe-live-kit.js';
import { wait, join, zeros } from './live-flight-kit.js';
import { clip, quiet as hush, cat } from './voice-kit.js';
import { createTrip } from '../../src/core/scopes.js';
import { Registry } from '../../src/core/registry.js';
import { ProviderError } from '../../src/core/llm/contract.js';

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
/** Kokoro, who says the recap when it is hers. */
const KOKORO = [{ rules: [{ match: 'Tell the recap', reply: speaks }, { match: '.', reply: asleep }] }];
/** Koe on a chat model: Koe · Chat answers what the close hands on. No Koe model: with voice off Shiori is one, and Kokoro answers the recap. */
const MODES = /** @type {[string, any, string][]} */ ([
  [' (Koe on a chat model)', { koe: { type: [speaks, asleep, asleep] } }, 'koe'],
  [' (no Koe model)', { kokoro: KOKORO }, 'one'],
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

  // A drop the session doesn't come back from, with voice still on: Koe stays live (a dropped link rests nothing, U161), so the recap handed on is Kokoro's, spoken,
  // never Koe · Chat's, and no cue asks for a second turn.
  test(`Koe live: the session is saying the recap asked aloud when it drops for good: Kokoro has it, once, spoken, and no second turn is asked to finish it${mode}`, async () => {
    const k = await liveKit([{ said: SAID, audio: tone(5), ...ARRIVING }], { pace: 1, kokoro: KOKORO, ...koe });
    try {
      // What Kokoro is handed is read at its queue: a Kokoro that speaks the recap leaves no wake record for a note it was handed after it.
      const noted = /** @type {any[]} */ ([]);
      const enqueue = k.agent.kokoro.enqueue.bind(k.agent.kokoro);
      k.agent.kokoro.enqueue = (/** @type {any} */ w) => { noted.push(w); return enqueue(w); };
      await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
      await k.server.stop();
      await soon(async () => (await wokeIn(k, k.trip, 'Tell the recap')).length > 0, 10_000);
      await quiet(k);
      assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['kokoro'], 'Kokoro has it, once: Koe stays live');
      assert.deepEqual(await wokeIn(k, k.trip, 'finish briefly'), [], 'no cue to finish it');
      assert.deepEqual(await wokeIn(k, k.trip, "Koe can't speak"), [], 'nor a second turn for Kokoro');
      assert.deepEqual(noted.filter((w) => String(w.text).includes("Koe can't speak")), [], 'Kokoro is not handed the Koe-down note');
      assert.ok(k.platform.log.includes('play m-say:Recap: the museum.'), 'spoken: voice is on');
    } finally {
      await k.done();
    }
  });
}

// A session whose protocol's plugin is turned off ends as a drop of kind type-missing (plugin-life-next): its one try to connect again finds no protocol
// running, and what it owed is handed on by the drop's own path, once (plugin-life-fix1, item 5).
test("Koe live: the session is saying the recap asked aloud when its protocol's plugin is turned off: the drop hands it on, once, nothing connects again, and no model rests", async () => {
  const registry = new Registry();
  const k = await liveKit([{ said: SAID, audio: tone(5), ...ARRIVING }], { pace: 1, kokoro: KOKORO, live: { registry } });
  try {
    const off = registry.add('gemini-live', 'endpoint-type', k.llm.types().get('gemini-live'));
    const seen = handedOn(k);
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    // Turned off: its type leaves the registry; in the app a connection's look-up then finds none (service.js resolve), which llm.live below stands in for.
    k.llm.types().delete('gemini-live');
    k.llm.live = async () => { throw new ProviderError('type-missing', "Google Gemini's Live needs its plugin, which isn't running."); };
    off();
    await until(() => k.agent.live.state === 'closed', 10_000);
    assert.deepEqual((await lives(k, 'closed')).map((e) => e.data.kind), ['type-missing'], 'closed by the turn-off, not by its quiet spell (plugin-life-fix4)');
    await quiet(k);
    assert.equal(of(seen, 'Tell the recap').length, 1, 'the drop handed it on, once');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['kokoro'], 'Kokoro has it, once');
    assert.deepEqual([k.server.connections().length, k.llm.bench.until('m-live')], [1, 0], 'no connection after it, and no model rests');
  } finally {
    await k.done();
  }
});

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

// The recap went in and she has not begun on it: her sleep stops it as a tap does, and no later session says it.
test('Koe live: the recap asked aloud went in, unanswered, and the traveller types "go to sleep": the next session is not given it', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5), delayMs: 6000 }, { said: 'Noted.', audio: tone(0.2) }], { pace: 1, koe: { type: [asleep, asleep, asleep] }, server: { onText: { match: /go to sleep/, turn: { tool: { name: 'sleep', args: {} } } } } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => given(k, 'Tell the recap') === 1);
    k.agent.send('Stop, go to sleep.');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    await k.agent.send('And now?');
    await soon(async () => given(k, 'And now?') === 1, 8000);
    await wait(1500);
    assert.equal(given(k, 'Tell the recap'), 1, 'the recap was not given to the next session');
  } finally {
    await k.done();
  }
});

// A tap stops what she was looking things up for: a line of theirs stays, to be answered, a wake of annai's does not.
test('Koe live: the recap asked aloud, "Let me look.", a tap, then voice off: nobody is handed the recap', async () => {
  const k = await liveKit([{ said: 'Let me look.', audio: tone(1), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400 }, { said: 'x', audio: tone(0.3), delayMs: 5000 }], { pace: 1, agent: { secondMs: 1000 }, koe: { type: [asleep, asleep, asleep] } });
  let release = () => {};
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    const seen = handedOn(k);
    const koe = k.agent.live.c.koe;
    const call = koe.liveCall.bind(koe);
    const gate = new Promise((r) => { release = () => r(undefined); });
    let came = 0;
    koe.liveCall = async (/** @type {any[]} */ ...a) => { came++; await gate; return call(...a); };
    k.agent.wake(RECAP);
    await soon(async () => came === 1 && k.agent.live.view.name === 'speaking', 8000);
    await wait(200);
    k.agent.tap();
    await wait(200);
    k.agent.live.close('voice off');
    await wait(300);
    assert.deepEqual(of(seen, 'Tell the recap'), [], 'the close handed nothing on');
  } finally {
    release();
    await k.done();
  }
});

// Her sleep keeps what still waits for the next session, as a tap does: a recap that hadn't gone in (it waits behind her answer to a typed line) is neither handed on at her
// sleep nor said by a session that opens right after "go to sleep". Their Stop after that drops it, with no session up too.
test('Koe live: the recap asked aloud waits behind her answer to a typed line and the traveller types "go to sleep": she sleeps, and the recap waits for the next session, unsaid, until their Stop', async () => {
  const k = await liveKit([{ said: 'Hello! Lovely to hear from you on this long and winding road.', audio: tone(5) }], {
    pace: 1,
    kokoro: KOKORO,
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
    k.agent.stop();
    assert.equal(k.agent.live.owing, false, 'their Stop drops it');
  } finally {
    await k.done();
  }
});

// What stays as it was, in this loop's two cases: a tap cuts her and listens, and voice then goes off; a drive ends (her sentence ends whole before the session closes). Her line heard whole has
// answered the recap, so a close after it hands nothing on (never twice). The Stop's own case (the user's pick of 2026-11-12, "a tap means stop, and the card stands", whose stop is the Stop since
// 2026-11-30: nothing handed on, and one that still waits is dropped) is the test of the Stop that closes the session, below.
for (const [what, then] of /** @type {[string, (k: any) => Promise<unknown>][]} */ ([
  ['a tap cuts her and listens, and voice then goes off', async (k) => {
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

// OpenAI Realtime answers one response at a time: a line typed while she says the recap waits for it, and her recap is said whole before her answer to the line. They went on from the
// recap with that line, so voice off in her answer to it hands nothing on (until 2026-12-22 it did, and the recap was told twice: L1).
test('OpenAI Realtime: the session says the recap asked aloud whole, a line typed meanwhile is answered next, and voice goes off in that answer: the recap is not told again', async () => {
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
    assert.deepEqual([of(seen, 'Tell the recap'), await wokeIn(k, k.trip, 'Tell the recap')], [[], []], 'nothing is handed on');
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

// Their own Stop drops a recap that still waits for its turn, as in Koe · Chat and with Kokoro: kept, she told it at their next tap on her (until 2026-12-27 it waited for that session). The button tells it again.
test('Koe live: the recap asked aloud waits behind her answer to a typed line, then the Stop: nobody tells it, then or at their next tap, and the button tells it again', async () => {
  const k = await liveKit([{ said: 'Hello! Lovely to hear from you on this long and winding road.', audio: tone(5) }, { said: SAID, audio: tone(0.5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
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
    const micBefore = micOpens(k);
    k.agent.stop();
    await until(() => k.agent.live.state === 'closed', 30_000);
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    await quiet(k);
    assert.deepEqual([of(seen, 'Tell the recap'), await wokeIn(k, k.trip, 'Tell the recap'), k.agent.live.owing], [[], [], false], 'nobody has it, and nothing waits');
    k.agent.tap();
    await until(() => k.agent.live.listening, 30_000);
    await new Promise((r) => setTimeout(r, 2500)); // past the 2 s a tap gives them first
    assert.equal(given(k, 'Tell the recap'), 0, 'their next session is not given it');
    k.agent.wake(RECAP);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === SAID), 30_000);
    assert.equal(given(k, 'Tell the recap'), 1);
  } finally {
    await k.done();
  }
});

test('Koe live: a watch whose reminder the phone showed waits behind her answer to a typed line, then the Stop: it is still owed, and their next session says it, once', async () => {
  const k = await liveKit([{ said: 'Hello! Lovely to hear from you on this long and winding road.', audio: tone(5) }, { said: SAID, audio: tone(0.5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    await saying(k, (x) => x.agent.send('Hello there'), '[typed] Hello there');
    const wake = k.agent.live.wake.bind(k.agent.live);
    let took = false;
    k.agent.live.wake = (/** @type {any} */ w) => wake(w).then((/** @type {boolean} */ ok) => (took = ok));
    k.agent.wake(MUSEUM);
    await until(() => took, 30_000);
    assert.equal(k.agent.tap(), 'cut');
    await until(() => k.agent.live.listening, 30_000);
    k.agent.stop();
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual([k.agent.live.owing, given(k, 'museum opens')], [true, 0], 'only a recap is dropped');
    k.agent.tap();
    await soon(async () => given(k, 'museum opens') === 1, 30_000);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === SAID), 30_000);
    await quiet(k);
    assert.equal(given(k, 'museum opens'), 1, 'once');
  } finally {
    await k.done();
  }
});

test('Koe live: the Stop while a session connects for the recap asked aloud: nobody tells it', async () => {
  let connect = () => {};
  const held = new Promise((r) => { connect = () => r(undefined); });
  const k = await liveKit([{ said: SAID, audio: tone(0.5) }], { pace: 1, server: { holdSetup: () => held }, kokoro: KOKORO, koe: { type: [asleep, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.agent.wake(RECAP);
    await soon(async () => k.server.received().some((/** @type {any} */ m) => m.setup));
    assert.equal(k.agent.live.state, 'opening');
    k.agent.stop();
    connect();
    await quiet(k);
    assert.deepEqual([of(seen, 'Tell the recap'), await wokeIn(k, k.trip, 'Tell the recap'), given(k, 'Tell the recap'), k.agent.live.owing], [[], [], 0, false]);
  } finally {
    connect();
    await k.done();
  }
});

// Only their own Stop drops it: a link that drops keeps it, and the session that comes back is given it.
test('Koe live: the recap asked aloud waits behind her answer to a typed line and the link drops: the session that comes back is given it, once', async () => {
  const k = await liveKit([{ said: 'Hello! Lovely to hear from you on this long and winding road.', audio: tone(5) }, { said: SAID, audio: tone(0.5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    await saying(k, (x) => x.agent.send('Hello there'), '[typed] Hello there');
    const wake = k.agent.live.wake.bind(k.agent.live);
    let took = false;
    k.agent.live.wake = (/** @type {any} */ w) => wake(w).then((/** @type {boolean} */ ok) => (took = ok));
    k.agent.wake(RECAP);
    await until(() => took, 30_000);
    k.server.close(1001, 'Connection lost.');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === SAID), 30_000);
    await quiet(k);
    assert.deepEqual([given(k, 'Tell the recap'), await wokeIn(k, k.trip, 'Tell the recap')], [1, []], 'the session has it, and no other half');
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

// The recap's usual shape is a lookup first ("Let me pull up your recap." and a call): a line typed meanwhile waits for what she says after it, the recap. Voice off in the recap hands it on.
const OPENAI = { pace: 0.5, agent: { secondMs: 1000 }, live: { type: 'openai-realtime' }, koe: { type: [speaks, asleep, asleep] } };
const ANSWER = 'Yes, until ten tonight, and the line is short.';
/** Her lookup line, the recap, her answer to the line typed meanwhile. @param {Uint8Array} recap @param {Uint8Array} answer */
const lookup = (recap, answer) => [
  { said: 'Let me pull up your recap.', audio: tone(1), tool: { name: 'list', args: { path: '/trip/' } } },
  { said: SAID, audio: recap },
  { said: ANSWER, audio: answer },
];
/** The traveller types a line as she looks it up. @param {any} k */
const typedInLookup = async (k) => {
  k.platform.streamSpeed = 1;
  await k.voice.unlock();
  k.agent.wake(RECAP);
  await soon(async () => k.agent.live.view.name === 'speaking' && (await k.events(['tool.call'])).length === 1, 6000);
  k.agent.send('When does the museum open?');
};
// On Gemini what goes in cuts what she has not begun, so only the wait has the recap said first; OpenAI's plugin holds what annai sends while a response is made, whatever annai does (review Y5).
test('Gemini Live: a line typed while she looks up the recap asked aloud waits for it', async () => {
  const k = await liveKit([
    { said: 'Let me pull up your recap.', audio: tone(1), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 400, andThen: true }, // long enough to type over on a loaded host
    { said: SAID, audio: tone(1), delayMs: 1500 },
    { said: ANSWER, audio: tone(0.3) },
  ], { pace: 1, agent: { secondMs: 1000 }, koe: { type: [speaks, asleep, asleep] } });
  try {
    await typedInLookup(k);
    const hers = async () => (await k.events(['out.speak'])).filter((/** @type {any} */ e) => e.data.live).map((/** @type {any} */ e) => e.data.text);
    await soon(async () => (await hers()).includes(ANSWER) && (await hers()).includes(SAID), 15_000);
    assert.deepEqual(await hers(), ['Let me pull up your recap.', SAID, ANSWER]);
  } finally {
    await k.done();
  }
});

test('OpenAI Realtime: a line typed while she looks up the recap asked aloud, and voice goes off in the recap: it is handed on, once', async () => {
  const k = await liveKit(lookup(tone(5), tone(1.5)), OPENAI);
  try {
    const seen = handedOn(k);
    await typedInLookup(k);
    await until(() => k.platform.streams.length === 2, 30_000); // the recap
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

// An urgent watch with no reminder cuts in on the quiet tail of her last line (its loud part has played, its sound has not ended): the session is not at rest until her
// answer to the watch ends. Voice off in that answer hands the watch on, once.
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
      assert.equal(k.platform.streams.length, 1, 'still in her first line');
      assert.equal(k.agent.live.view.name, 'speaking', 'in its quiet tail');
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

// The traveller cuts the recap with a line of their own, and the session drops for good while she answers it: they went on from the recap, so it stays cut, as with the link up; so does her answer
// to their line, as any answer a dropped link cut (U161).
test("Koe live: the traveller cuts the recap asked aloud with a typed line, and the session drops for good in her answer to it: nobody tells the recap again, and no cue comes", async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5) }, { said: 'The museum opens at ten tonight, and the line is short.', audio: tone(5), ...ARRIVING }], { pace: 1, koe: { type: [speaks, asleep, asleep] } });
  try {
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    k.agent.send('When does the museum open?');
    await until(() => k.platform.streams.length === 2, 30_000); // her answer to the line
    await wait(600);
    await k.server.stop();
    await until(() => k.agent.live.state === 'closed', 10_000);
    await quiet(k);
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'the recap stays cut');
    assert.deepEqual(await wokeIn(k, k.trip, 'finish briefly'), [], 'no cue: her cut answer stays cut');
  } finally {
    await k.done();
  }
});

// The one rule (recap-cut-next round 3): what she was given is let go when the session is at rest, and handed on at a close before that. A close in the quiet tail of her
// last line, heard whole, counts as at rest. Each fixed wait below is checked: she is still speaking, so a stall can only fail a test, never pass it.

// The recap's usual shape on Gemini: her lookup line and its call, and the recap after it by itself. Voice off in the lookup line's quiet tail: the recap is still to come,
// so it is handed on, once (probe P5v).
test('Gemini Live: voice goes off in the quiet tail of her lookup line for the recap asked aloud: it is handed on, once', async () => {
  const k = await liveKit([
    { said: 'Let me pull up your recap.', audio: join(tone(0.4), zeros(1.5)), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 500, andThen: true },
    { said: SAID, audio: tone(5) },
  ], { pace: 1, koe: { type: [speaks, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await wait(750);
    assert.equal(k.platform.streams.length, 1, 'still in her lookup line');
    assert.equal(k.agent.live.view.name, 'speaking', 'in its quiet tail');
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.equal(of(seen, 'Tell the recap').length, 1, 'the close handed it on, once');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['koe'], 'Koe · Chat has it, once');
  } finally {
    await k.done();
  }
});

// One silent spell: no answer within 8 s, so a fresh session is given the recap again, and she says it whole there. Voice off in its quiet tail: at rest, so nothing more
// of it (probe P2; round 2's input stamp told it twice).
test('Koe live: the session answers the recap asked aloud with nothing, a fresh one says it whole, and voice goes off in its quiet tail: nothing more of it', async () => {
  const k = await liveKit([{ silent: true }, { said: SAID, audio: join(tone(0.4), zeros(1.5)), endAt: 500 }], { pace: 1, koe: { type: [speaks, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => given(k, 'Tell the recap') === 2); // the fresh session
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await wait(750);
    assert.equal(k.agent.live.view.name, 'speaking', 'still in her sound: its quiet tail');
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual(of(seen, 'Tell the recap'), [], 'the close handed nothing on');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'nobody has it again');
  } finally {
    await k.done();
  }
});

// The page goes out of view in the recap's quiet tail: at rest, so nothing goes in again once the page is back (probe F2).
test('Koe live: the session says the recap asked aloud whole, and the page goes out of view in its quiet tail: it is not said again once the page is back', async () => {
  const k = await liveKit([{ said: SAID, audio: join(tone(0.4), zeros(1.5)), endAt: 500 }, { said: SAID, audio: tone(0.5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await wait(750);
    assert.equal(k.agent.live.view.name, 'speaking', 'still in her sound: its quiet tail');
    k.agent.hush('away');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    k.platform.streamSpeed = 20;
    k.agent.shown();
    await quiet(k);
    assert.equal(given(k, 'Tell the recap'), 1, 'the session was given it once');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'no other half has it');
  } finally {
    await k.done();
  }
});

// The recap went in, and the traveller starts speaking before her answer begins (the provider lets that answer go): nothing of hers goes on and no answer is due, but the
// session is not at rest while they speak. A second wake placed meanwhile (its #idle) must not let the recap go: voice off then hands it on, once.
test('Koe live: the recap asked aloud went in, the traveller speaks before her answer begins, a second wake comes, and voice goes off as they speak: the recap is handed on, once', async () => {
  const k = await liveKit([
    { heard: 'Where should we eat?', said: 'There is a taco stand ahead.', audio: tone(0.5) },
    { said: SAID, audio: tone(3), delayMs: 1500 },
  ], { pace: 1, koe: { type: [speaks, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 30_000);
    const words = await clip('where-eat');
    k.platform.mic.feed(cat(hush(0.3), words, hush(1)), 16_000);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.live), 10_000); // her answer to them
    await until(() => k.agent.live.listening && !k.agent.live.busy, 30_000);
    k.agent.wake(RECAP);
    await soon(async () => given(k, 'Tell the recap') === 1);
    k.platform.mic.feed(cat(hush(0.3), words.subarray(0, words.length >> 1)), 16_000); // still speaking
    await until(() => k.agent.live.view.name === 'hearing', 30_000);
    const wake = k.agent.live.wake.bind(k.agent.live);
    let took = false;
    k.agent.live.wake = (/** @type {any} */ w) => wake(w).then((/** @type {boolean} */ ok) => (took = ok));
    k.agent.wake(MUSEUM);
    await until(() => took, 30_000); // placed: its #idle has run
    assert.equal(k.agent.live.view.name, 'hearing', 'they are still speaking');
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.equal(of(seen, 'Tell the recap').length, 1, 'the close handed it on, once');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['koe'], 'Koe · Chat has it, once');
  } finally {
    await k.done();
  }
});

// An urgent watch with no reminder waits on the session another tap opened, and the traveller's Stop ends it as it connects (#now's tap branch, U160, now given a wake with
// nothing owed): nothing is shown or said (Kokoro had the watch from the start), and no later session gets it.
test('Koe live: the Stop ends the session a tap opened while an urgent watch with no reminder waits on it: nothing is shown or said, and no later session gets it', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(1) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    await k.voice.unlock();
    const cards = raw(k);
    const seen = handedOn(k);
    let open = () => {};
    const door = new Promise((r) => { open = () => r(undefined); });
    const live = k.llm.live.bind(k.llm);
    let reached = false;
    k.llm.live = async (/** @type {any} */ ...a) => { reached = true; await door; return /** @type {any} */ (live)(...a); }; // a slow connection
    k.agent.tap();
    await until(() => reached, 30_000);
    const wake = k.agent.live.wake.bind(k.agent.live);
    let woke = false;
    k.agent.live.wake = (/** @type {any} */ w) => { woke = true; return wake(w); };
    k.agent.wake({ ...MUSEUM, urgent: true });
    await until(() => woke, 30_000); // it waits on the held connection
    const micBefore = micOpens(k);
    k.agent.stop();
    open();
    await until(() => k.agent.live.state === 'closed', 30_000);
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    await quiet(k);
    assert.deepEqual(cards.filter((n) => n.title === 'Reminder'), [], 'no card');
    assert.deepEqual(await recordsIn(k, k.trip, 'reminder'), [], 'no entry');
    assert.deepEqual(of(seen, 'museum opens'), [], 'nothing handed on');
    assert.deepEqual(await wokeIn(k, k.trip, 'museum opens'), ['kokoro'], "Kokoro's wake as it came, alone");
    assert.equal(k.agent.live.owing, false, 'nothing kept for a later session');
    k.agent.tap();
    await until(() => k.agent.live.listening, 30_000);
    await quiet(k);
    assert.equal(given(k, 'museum opens'), 0, 'no session was given it');
  } finally {
    await k.done();
  }
});

/**
 * The stand-in's second connection (the fresh session a silent spell opens) waits at a door: a line typed meanwhile is the new input, and what went in the first time is
 * put back behind it (live.js #silent). `server.holdSetup` goes into liveKit's options.
 */
function door() {
  let reached = false;
  let open = () => {};
  const held = new Promise((r) => { open = () => r(undefined); });
  return { reached: () => reached, open, server: { holdSetup: (/** @type {number} */ n) => (n === 1 ? ((reached = true), held) : undefined) } };
}
const TYPED = 'When does the museum open?';
/** How often these words went into the session, in every text it got together. @param {any} k @param {string} words */
const times = (k, words) => texts(k).join('\n').split(words).length - 1;
/**
 * What went in once as one text with nothing back; a line is typed as the fresh session connects, and the door opens: the held window, her answer to the line begun and not
 * over, what went in the first time waiting behind it. @param {any} k @param {ReturnType<typeof door>} d
 */
async function typedInTheConnect(k, d) {
  await until(() => d.reached(), 30_000); // the silent spell: a fresh session connects, and its setup waits
  k.agent.send(TYPED);
  await wait(300);
  d.open();
  await soon(async () => given(k, TYPED) === 1, 10_000); // the line is in the fresh session
}

// A silent spell, a line typed while the fresh session connects, and voice off in the recap that follows (probe Q2): the recap's words go back to wait behind the new input
// as the wake they are, so the rest at the line's answer lets go of nothing, and the close in the recap hands it on, once. On main and on every branch head before this fix
// the words went back as plain text: the rest let go of the wake, and the close had nothing.
test('Gemini Live: the session answers the recap asked aloud with nothing, a line is typed as the fresh one connects, and voice goes off in the recap: it is handed on, once', async () => {
  const d = door();
  const k = await liveKit([{ silent: true }, { said: ANSWER, audio: tone(2) }, { said: SAID, audio: tone(5) }], { pace: 1, koe: { type: [speaks, asleep, asleep] }, server: d.server });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => given(k, 'Tell the recap') === 1);
    await typedInTheConnect(k, d);
    // The line landed in the connect (not after it: the recap would be sent again first, and be hers to say): what went in waits behind it as a wake.
    assert.equal(k.agent.live.owing, true, 'the recap waits behind the line');
    assert.equal(texts(k)[1], `[typed] ${TYPED}`, 'the line was the fresh session\'s first input');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.live && e.data.text === ANSWER), 10_000); // her answer to the line, whole
    await until(() => k.platform.streams.length === 2, 30_000); // the recap, on the fresh session
    await wait(800);
    assert.equal(k.agent.live.view.name, 'speaking', 'she is saying the recap');
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.equal(of(seen, 'Tell the recap').length, 1, 'the close handed it on, once');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['koe'], 'Koe · Chat has it, once');
  } finally {
    await k.done();
  }
});

// Two wakes that went in as one text, then the same (probe B, the watch first, the recap second): each goes back to wait as its own entry, so a close in the recap hands on both.
// The one entry with one wake before this fix handed on whichever came first, and the other was lost.
test('Gemini Live: a watch with no reminder and the recap asked aloud went in as one text, a line is typed as the fresh session connects, and voice goes off in the recap: both are handed on, once', async () => {
  const d = door();
  const k = await liveKit([{ silent: true }, { said: ANSWER, audio: tone(2) }, { said: SAID, audio: tone(5) }], { pace: 1, koe: { type: [speaks, asleep, asleep] }, server: d.server });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(MUSEUM);
    k.agent.wake(RECAP);
    await soon(async () => given(k, 'Tell the recap') === 1);
    assert.ok(texts(k)[0].includes('museum opens') && texts(k)[0].includes('Tell the recap'), 'one text');
    await typedInTheConnect(k, d);
    assert.equal(k.agent.live.owing, true, 'they wait behind the line');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.live && e.data.text === ANSWER), 10_000);
    await until(() => k.platform.streams.length === 2, 30_000);
    await wait(800);
    assert.equal(k.agent.live.view.name, 'speaking', 'she is saying them');
    assert.equal(times(k, 'Tell the recap'), 2, 'the recap went in again once');
    assert.equal(times(k, 'museum opens'), 2, 'the watch went in again once');
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.equal(of(seen, 'Tell the recap').length, 1, 'the close handed the recap on, once');
    assert.equal(of(seen, 'museum opens').length, 1, 'and the watch, once');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['koe'], 'Koe · Chat has the recap, once');
    assert.deepEqual(await wokeIn(k, k.trip, 'museum opens'), ['kokoro', 'koe'], 'Kokoro had the watch as it came, Koe · Chat has it, once');
  } finally {
    await k.done();
  }
});

// The same two wakes, and the page goes out of view in the held window (probe H): each goes in again once the page is back, once, never a line twice in one text.
test('Gemini Live: a watch with no reminder and the recap asked aloud went in as one text, a line is typed as the fresh session connects, and the page goes out of view: each goes in again once, when it is back', async () => {
  const d = door();
  const k = await liveKit([{ silent: true }, { said: ANSWER, audio: tone(2) }, { said: SAID, audio: tone(0.5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] }, server: d.server });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(MUSEUM);
    k.agent.wake(RECAP);
    await soon(async () => given(k, 'Tell the recap') === 1);
    await typedInTheConnect(k, d);
    k.agent.hush('away');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual(seen, [], 'the page out of view hands nothing on');
    k.platform.streamSpeed = 20; // what she says once back plays quickly
    k.agent.shown();
    await quiet(k);
    assert.equal(times(k, 'Tell the recap'), 2, 'the recap went in again once');
    assert.equal(times(k, 'museum opens'), 2, 'the watch went in again once');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'no other half has the recap');
  } finally {
    await k.done();
  }
});

// A recap that went in with something owed in flight (probe F: a watch's reminder; Haiku's F3: a note of Kokoro for the user): the typed line shows it at once, on a silent card, and
// the recap, nothing of whose is owed, waits behind the line and is said after it. It was dropped with the owed one's text, and never told.
for (const [what, owe, words] of /** @type {[string, (k: any) => unknown, string][]} */ ([
  ['a watch whose reminder is owed', (k) => k.agent.wake({ kind: 'trigger', text: 'Your watch fired: the old bridge is near.', fallbacks: [{ watch: 'bridge', text: 'The old bridge is near.' }] }), 'old bridge is near'],
  ['a note of Kokoro for the user', (k) => k.agent.live.note('Fuel is low.', 'append', { kind: 'note', text: 'a note from Kokoro', note: 'Fuel is low.', from: 'kokoro', mode: 'append', why: 'tell_koe' }), 'Fuel is low'],
])) {
  test(`Gemini Live: the recap asked aloud went in with ${what}, the session says nothing, a line is typed as the fresh one connects, and voice goes off in the recap: it is handed on, once`, async () => {
    const d = door();
    const k = await liveKit([{ silent: true }, { said: ANSWER, audio: tone(2) }, { said: SAID, audio: tone(5) }], { pace: 1, koe: { type: [speaks, asleep, asleep] }, server: d.server });
    try {
      const seen = handedOn(k);
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.wake(RECAP);
      owe(k);
      await soon(async () => given(k, 'Tell the recap') === 1);
      assert.ok(texts(k)[0].includes(words), 'one text, the owed one in flight');
      await typedInTheConnect(k, d);
      assert.equal(k.agent.live.owing, true, 'the recap waits behind the line');
      await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.live && e.data.text === ANSWER), 10_000);
      await until(() => k.platform.streams.length === 2, 30_000);
      await wait(800);
      assert.equal(k.agent.live.view.name, 'speaking', 'she is saying the recap');
      assert.equal(times(k, 'Tell the recap'), 2, 'the recap went in again once');
      assert.equal(times(k, words), 1, 'the owed one did not: its card stands');
      await k.voice.choose('off');
      await until(() => k.agent.live.state === 'closed', 30_000);
      await quiet(k);
      assert.equal(of(seen, 'Tell the recap').length, 1, 'the close handed it on, once');
      assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['koe'], 'Koe · Chat has it, once');
    } finally {
      await k.done();
    }
  });
}

// A Kokoro note that went in with the recap, in one text (Haiku's F1): voice goes off in the held window. The close hands the recap on (it is a wake), and the note, which no
// close hands on, is sent in the next session: with the whole text as one entry carrying the recap's wake, the close handed that entry on as a wake and the note went with it.
test('Gemini Live: a note of Kokoro and the recap asked aloud went in as one text, a line is typed as the fresh session connects, and voice goes off in the held window: the recap is handed on, once, and the note goes in the next session', async () => {
  const d = door();
  const k = await liveKit([{ silent: true }, { said: ANSWER, audio: tone(2) }, { said: 'Fine.', audio: tone(0.3) }, { said: 'Fine.', audio: tone(0.3) }], { pace: 1, koe: { type: [speaks, asleep, asleep] }, server: d.server });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.live.note('Fuel is low.', 'append');
    k.agent.wake(RECAP);
    await soon(async () => given(k, 'Tell the recap') === 1);
    assert.ok(texts(k)[0].includes('Fuel is low'), 'one text');
    await typedInTheConnect(k, d);
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.equal(of(seen, 'Tell the recap').length, 1, 'the close handed the recap on, once');
    assert.equal(of(seen, 'Fuel is low').length, 0, 'and not the note');
    await k.voice.choose('on');
    k.platform.streamSpeed = 20;
    k.agent.send('Where are we?');
    await soon(async () => given(k, 'Where are we?') === 1, 30_000);
    await quiet(k);
    assert.equal(times(k, 'Fuel is low'), 2, 'the note went in the next session');
    assert.equal(times(k, 'Tell the recap'), 1, 'the recap did not');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['koe'], 'Koe · Chat has the recap, once');
  } finally {
    await k.done();
  }
});

// A link gone dead mid-recap (probe Q1): her sound stops coming and nothing ends her turn, the socket still up. Her turn, cut by the quiet spell, never ended, so the session
// is not at rest (#rest's turn term), and the quiet spell's close hands the recap on: Kokoro's, as Koe stays live. Without the turn term the recap was lost here.
test('Gemini Live: her sound stops coming mid-recap on a link gone dead, and the quiet spell closes the session: the recap is handed on, once, and Kokoro has it', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(3), gap: { at: 48_000, ms: 600_000 } }], { pace: 1, koe: { type: [speaks, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await until(() => k.agent.live.state === 'closed', 60_000); // the quiet spell
    await quiet(k);
    assert.equal(of(seen, 'Tell the recap').length, 1, 'the close handed it on, once');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['kokoro'], 'Kokoro has it, once: Koe stays live');
  } finally {
    await k.done();
  }
});

// Her answer to the recap has ended and waits behind her lookup line's sound (#rest's queue term): voice off in the line's quiet tail hands the recap on, once. Without the
// term the session looked at rest, and the recap was lost.
test("Gemini Live: her answer to the recap asked aloud has ended and waits behind her lookup line, and voice goes off in that line's quiet tail: it is handed on, once", async () => {
  const k = await liveKit([
    { said: 'Let me pull up your recap.', audio: join(tone(0.4), zeros(1.5)), endAt: 500, andThen: true },
    { said: SAID, audio: tone(0.1) },
  ], { pace: 1, koe: { type: [speaks, asleep, asleep] } });
  try {
    const seen = handedOn(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await wait(1200); // her answer (0.1 s) has ended by now; its sound waits for the line's 1.9 s
    assert.equal(k.platform.streams.length, 1, 'still in her lookup line: her answer waits');
    assert.equal(k.agent.live.view.name, 'speaking', "in the line's quiet tail");
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.equal(of(seen, 'Tell the recap').length, 1, 'the close handed it on, once');
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), ['koe'], 'Koe · Chat has it, once');
  } finally {
    await k.done();
  }
});

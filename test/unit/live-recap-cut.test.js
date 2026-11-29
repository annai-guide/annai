// A wake the live session was given to say, with nothing owed (the recap asked aloud, a watch with no reminder), whose answer a close cuts (the Deferred entry "Voice
// going off while Koe says a recap loses the rest of it", which this change closes; spec §10.8, Closing). Such a wake went in as text and was tracked nowhere once in,
// so the close had nothing to hand on: the answer stopped where it was cut, and nothing said or showed the rest. Now the session keeps it from going in until her answer
// to it ends (live.js #given), and a close cuts it: voice off, the pathway, a switch, Start fresh and a drop hand it on with the reminders (Halves' #handOn): Koe · Chat
// answers it, or, with Koe live and no session, or down, the recap is Kokoro's (#backstop), always in its own conversation; the page going out of view has it go in
// again once back, as a reminder in flight does; the traveller's tap lets go of it, as it stops her (the user's pick of 2026-11-12, "a tap means stop, and the card
// stands"). Beside it: a recap asked aloud whose route fails before any hand-on (a read its refresh needs refused) is Kokoro's too (#liveFailed), not lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce, raw } from './agent-kit.js';
import { liveKit, soon, tone, texts } from './koe-live-kit.js';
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

/** Koe on a chat model: Koe · Chat answers what the close hands on. No Koe model: with voice off Shiori is one, and Kokoro answers the recap. */
const MODES = /** @type {[string, any, string][]} */ ([[' (Koe on a chat model)', { koe: { type: [asleep, asleep, asleep] } }, 'koe'], [' (no Koe model)', {}, 'one']]);

for (const [mode, koe, who] of MODES) {
  test(`Koe live: the session is saying the recap asked aloud when voice goes off (the chip): it is answered once more, in its own conversation, never by the session again${mode}`, async () => {
    const k = await liveKit([{ said: SAID, audio: tone(5) }], { pace: 1, ...koe });
    try {
      await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
      await k.voice.choose('off');
      await until(() => k.agent.live.state === 'closed', 30_000);
      await quiet(k);
      assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [who], `${who === 'koe' ? 'Koe · Chat' : 'Kokoro'} has it, once`);
      assert.equal(given(k, 'Tell the recap'), 1, 'the session was given it once');
      const [line] = (await k.events(['out.speak'])).filter((/** @type {any} */ e) => e.data.live);
      assert.equal(line.data.cut, true, 'her line was cut where it was heard');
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
      assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [who], `${who === 'koe' ? 'Koe · Chat' : 'Kokoro'} has it, once`);
      assert.equal(given(k, 'Tell the recap'), 0, 'the session never had it');
      assert.equal(k.agent.live.owing, false, 'nothing is left for a later session');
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

test('Koe live: the session is saying the recap asked aloud when Start fresh runs: Kokoro has it, once, after the divider', async () => {
  const k = await liveKit([{ said: SAID, audio: tone(5) }], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
  try {
    await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
    assert.equal(await k.agent.startFresh(), 'done');
    await quiet(k);
    const woke = (await recordsIn(k, k.trip, 'wake')).filter((/** @type {any} */ e) => JSON.stringify(e.data).includes('Tell the recap'));
    const [fresh] = (await recordsIn(k, k.trip, 'compaction')).filter((/** @type {any} */ e) => e.data.mode === 'fresh');
    assert.deepEqual(woke.map((/** @type {any} */ e) => [e.data.half, e.seq > fresh.seq]), [['kokoro', true]], "Kokoro's wake carries it, once, below the divider");
    assert.equal(given(k, 'Tell the recap'), 1, 'the session was given it once');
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
      await saying(k, (x) => x.agent.wake(RECAP), 'Tell the recap');
      await then(k);
      await until(() => k.agent.live.state === 'closed', 30_000);
      await quiet(k);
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
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.wake(RECAP);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.live));
    await settled();
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual(await wokeIn(k, k.trip, 'Tell the recap'), [], 'nobody has it again');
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

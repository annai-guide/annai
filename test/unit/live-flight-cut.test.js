// Cutting in (spec §7.1): anything that cuts in on her (the user's spoken start, a line they send: typed, a tapped choice, a hand-over; annai's
// own urgent reminder) passes the note in flight on if her turn was heard whole, else shows it on a silent card, and stops her voice. Kokoro's
// own immediate note replaces the note she is saying (the user's pick, 2026-11-12). Lines and places are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tone, soon } from './koe-live-kit.js';
import { SAID, PASS, FOR_USER, LOOKS, CONT, tell, tell2, notesIn, shown, lines, words, cues, wait, start, quietSession } from './live-flight-kit.js';
import { idleAtOnce } from './agent-kit.js';
import { quiet, cat, hum } from './voice-kit.js';

const LUNCH = { said: 'Lunch is at noon.', audio: tone(0.5) };
const OKAY = { said: 'Okay.', audio: tone(0.3) };

for (const [what, send] of /** @type {const} */ ([['a typed line', (/** @type {any} */ k) => k.agent.send('What about lunch?')], ['a tapped choice', (/** @type {any} */ k) => k.agent.answer('call_gone', 'Lunch')]])) {
  test(`${what} in the quiet after "Checking your notes.": she says the note, then answers it, and nothing is shown for her`, async () => {
    const { k, w } = await start({ turns: [LOOKS, CONT, LUNCH, OKAY] });
    try {
      await wait(1500);
      send(k);
      await soon(async () => (await words(k)).includes(LUNCH.said), 10_000);
      await wait(500);
      assert.deepEqual(await words(k), ['Hello there.', LOOKS.said, CONT.said, LUNCH.said]);
      assert.deepEqual(await shown(k), []);
    } finally {
      w.stop();
      await k.done();
    }
  });
}

test('a typed line while "Checking your notes." still plays: it waits and cuts nothing, she says the note, then answers it', async () => {
  const { k, w } = await start({ turns: [LOOKS, CONT, LUNCH, OKAY] });
  try {
    await wait(300);
    k.agent.send('What about lunch?');
    await soon(async () => (await words(k)).includes(LUNCH.said), 10_000);
    await wait(500);
    assert.deepEqual((await lines(k)).map((l) => [l.text, l.cut]), [['Hello there.', false], [LOOKS.said, false], [CONT.said, false], [LUNCH.said, false]]);
    assert.deepEqual(await shown(k), []);
  } finally {
    w.stop();
    await k.done();
  }
});

// With no lookup of hers running, a typed line cuts in at once (review Y19).
test('a typed line while she says a note cuts in: the note is shown on a silent card, and she answers the line', async () => {
  const { k, w } = await quietSession([{ said: SAID, audio: tone(3) }, LUNCH, OKAY]);
  try {
    await tell(k);
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await wait(800);
    await k.agent.send('What about lunch?');
    await soon(async () => (await words(k)).includes(LUNCH.said), 10_000);
    await wait(500);
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    assert.ok((await lines(k)).some((l) => l.text.startsWith('The fuel') && l.cut));
  } finally {
    w.stop();
    await k.done();
  }
});

/** annai's urgent reminder (an urgent watch fired), with its words for the user. @param {any} k */
const urgent = (k) => k.agent.wake({ kind: 'trigger', text: 'Leave now', fallbacks: [{ watch: 'ferry', text: 'Leave now for the ferry.' }], urgent: true });

test('annai\'s urgent reminder cuts in while she says a note: the note is shown on a silent card, and the reminder is said', async () => {
  const { k, w } = await start({ turns: [{ said: SAID, audio: tone(3) }, { said: 'Leave now for the ferry.', audio: tone(0.8) }, OKAY] });
  try {
    await wait(800);
    await urgent(k);
    await soon(async () => (await words(k)).includes('Leave now for the ferry.'), 8000);
    await wait(500);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [[FOR_USER, false]], 'the note, not the reminder');
    assert.ok((await lines(k)).some((l) => l.text.startsWith('The fuel') && l.cut));
  } finally {
    w.stop();
    await k.done();
  }
});

test('annai\'s urgent reminder cuts in on a note, and her answer to it says nothing: the reminder is still asked for', async () => {
  const { k, w } = await start({ turns: [{ said: SAID, audio: tone(3) }, { said: '' }, { said: 'Leave now for the ferry.', audio: tone(0.8) }, OKAY] });
  try {
    await wait(800);
    await urgent(k);
    await soon(async () => cues(k).length > 0, 14_000); // once the urgent mark's own bound has passed (URGENT_S, 8 s: no sound of hers came)
    await soon(async () => (await words(k)).includes('Leave now for the ferry.'), 8000);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
  } finally {
    w.stop();
    await k.done();
  }
});

// Kokoro's own immediate note replaces the note she is saying (the user's pick, 2026-11-12: "Urgent replaces it"): tell_koe tells Kokoro so.
test('Kokoro\'s immediate note cuts in while she says a note, and a tap stops her answer to it: only the immediate note is shown', async () => {
  const NOW = 'The road ahead is closed; take the coast road.';
  const { k, w } = await start({ turns: [{ said: SAID, audio: tone(3) }, { said: NOW, audio: tone(3) }, OKAY] });
  try {
    await wait(800);
    await k.agent.channel.send('kokoro', `Tell the user: ${NOW}`, 'immediate', 'tool', undefined, undefined, NOW);
    await soon(async () => k.platform.streams.length === 3, 8000); // her answer to it plays
    await wait(800);
    k.agent.tap();
    await wait(1000);
    await idleAtOnce(k, 3000 + 2000); // the cut turn still ends at its 3 s (tone(3)), as Gemini's do, on the real clock (1197 ms after the 1 s, measured)
    assert.deepEqual(await shown(k), [[NOW, false]], 'the first note, replaced, is neither shown nor asked for');
    assert.deepEqual(cues(k), []);
  } finally {
    w.stop();
    await k.done();
  }
});

// Real run 2 (2026-11-12, one of ten): Kokoro's plan note was still waiting when its immediate correction went in, and was said after it, so the user
// heard the old time again. "Urgent replaces it" covers every note of Kokoro's that Koe has not said: in flight, and still waiting.
test('Kokoro\'s immediate note replaces Kokoro\'s notes still waiting too: one for the user and a plain one, behind the note in flight, are never sent', async () => {
  const NOW = 'The road ahead is closed; take the coast road.';
  const { k, w } = await quietSession([{ said: SAID, audio: tone(3) }, { said: NOW, audio: tone(0.8) }, OKAY]);
  try {
    await tell(k); // in flight
    await wait(300);
    await tell2(k); // waits behind it, owed to the user
    await k.agent.channel.send('kokoro', 'Mention that it is windy on the pass.', 'append', 'tool'); // waits too, for Koe alone
    await wait(300);
    await k.agent.channel.send('kokoro', `Tell the user: ${NOW}`, 'immediate', 'tool', undefined, undefined, NOW);
    await soon(async () => (await words(k)).includes(NOW), 10_000);
    await wait(2500); // what waits would go in now
    await idleAtOnce(k);
    w.stop();
    assert.ok(!notesIn(k).some((t) => /pass closes|windy/.test(t)), `the waiting notes never went in: ${JSON.stringify(notesIn(k))}`);
    assert.ok(!(await words(k)).includes(PASS), 'the waiting note was never said');
    assert.deepEqual(cues(k), []);
  } finally {
    w.stop();
    await k.done();
  }
});

// annai's own reminder in flight is not Kokoro's note: Kokoro's immediate note replaces Kokoro's own, but cuts in on a reminder as annai's urgent
// reminder does, a silent card unless she said it whole. (Review of 2026-11-12, F1: the reminder was neither said nor shown.)
test('Kokoro\'s immediate note cuts in while she says annai\'s reminder: the reminder is shown on a silent card, and the note is said', async () => {
  const REMIND = 'In ten minutes, leave for the ferry at pier three.';
  const NOW = 'The road ahead is closed; take the coast road.';
  const { k, w } = await quietSession([{ said: REMIND, audio: tone(3) }, { said: NOW, audio: tone(0.8) }, OKAY]);
  try {
    await k.agent.wake({ kind: 'trigger', text: 'Leave soon', fallbacks: [{ watch: 'ferry', text: REMIND }] });
    await soon(async () => k.agent.live.view.name === 'speaking', 8000);
    await wait(400);
    await k.agent.channel.send('kokoro', `Tell the user: ${NOW}`, 'immediate', 'tool', undefined, undefined, NOW);
    await soon(async () => (await words(k)).includes(NOW), 8000);
    await wait(500);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [[REMIND, false]], 'the reminder, on a silent card, and not the note she said');
    assert.deepEqual(cues(k), []);
  } finally {
    w.stop();
    await k.done();
  }
});

// Her words for a note and a look-up in one turn, spoken over (in the car or with headphones, where she is heard while she speaks): what they say waits for what she looks up, but the note they did not
// hear whole stands on a card, as at a tap. Until then what she said after the look-up passed it on: never seen, never heard, and a reminder was written as told.
const PRICE = { said: 'Your list has no price for it.', audio: tone(0.6), delayMs: 1500 };
const SURE = { heard: 'Thanks.', said: 'Sure.', audio: tone(0.2) };
/** Her words, then a look-up, in one turn. @param {string} said */
const thenLooks = (said) => ({ said: `${said} Let me check.`, audio: tone(3), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 3100, andThen: true });
/** They speak over her, and go quiet. @param {any} k */
const speak = (k) => k.platform.mic.feed(cat(quiet(0.3), hum(0.6), quiet(1)), 16_000);

for (const [where, more] of /** @type {[string, any][]} */ ([['in the car', {}], ['with headphones', { route: 'headphones' }], ['in the car, on OpenAI Realtime', { live: { type: 'openai-realtime' }, pace: 0.05 }]])) {
  test(`${where}, they speak over Kokoro's note and a look-up in one turn: the note stands on a card`, async () => {
    const { k, w } = await start({ turns: [thenLooks(SAID), PRICE, SURE], ...more });
    try {
      await wait(800);
      speak(k);
      await soon(async () => (await words(k)).includes(SURE.said), 12_000);
      await wait(500);
      await idleAtOnce(k);
      assert.deepEqual(await shown(k), [[FOR_USER, false]]);
      assert.ok((await lines(k)).some((l) => l.text.startsWith('The fuel') && l.cut), 'her line was cut');
    } finally {
      w.stop();
      await k.done();
    }
  });
}

test('in the car, they speak over annai\'s reminder and a look-up in one turn: the reminder stands on a card, and is not written as told', async () => {
  const REMIND = 'In ten minutes, leave for the ferry at pier three.';
  const { k, w } = await quietSession([thenLooks(REMIND), PRICE, SURE]);
  try {
    await k.agent.wake({ kind: 'trigger', text: 'Leave soon', fallbacks: [{ watch: 'ferry', text: REMIND }] });
    await soon(async () => k.agent.live.view.name === 'speaking', 8000);
    await wait(500);
    speak(k);
    await soon(async () => (await words(k)).includes(SURE.said), 15_000);
    await wait(1000);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [[REMIND, false]]);
    assert.deepEqual(await k.events(['reminder.told']), []);
  } finally {
    w.stop();
    await k.done();
  }
});

// Known and accepted: annai can't tell which of her words are the note's, so over "Checking your notes." it shows the note, and she says it after the look-up too.
test('in the car, they speak over "Checking your notes.": the note stands on a card, and she says it too', async () => {
  const { k, w } = await start({ turns: [{ ...LOOKS, audio: tone(2.5), endAt: 2600 }, { ...CONT, delayMs: 1500 }, SURE] });
  try {
    await wait(800);
    speak(k);
    await soon(async () => (await words(k)).includes(SURE.said), 12_000);
    await wait(500);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    assert.equal((await lines(k)).filter((l) => l.text === CONT.said && !l.cut).length, 1);
  } finally {
    w.stop();
    await k.done();
  }
});

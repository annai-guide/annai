// With Koe · Live, Koe can make up a lookup's answer while the lookup still runs, or its note still waits to go in: her turn opens as a note of Kokoro's, `<from_kokoro id="…">`, though none went in (real Gemini 3.8 Live, 2026-12-21: 5 of 473
// runs, all in that form, 4 with the conversation's real id; 2 more on the built page). It is no answer (live.js #on): not said, not shown, not kept, and the line waits for one. The same form is told as
// before with nothing running or waiting, on the answer to a note that did come or to the ask for one, after a call of hers (6 seen), and after words of hers. The goal: the user, 2026-11-21, "live voice does not
// work consistently". Each test fails without the rule, or without her sound alone waiting for its turn's end, but those marked (a pin). Lines are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, tone, got, soon, sleep, say } from './koe-live-kit.js';
import { asks, notesIn, textsIn, silences, tell, words, wait, NOTE, FOR_USER, SAID } from './live-flight-kit.js';
import { clip, quiet, cat } from './voice-kit.js';

const ASK = 'Is the fuel station open?';
const LINE = 'What did you find?';
const FALSE = 'It is closed until Wednesday.';
const inForm = (/** @type {string} */ text, id = 'x') => `<from_kokoro id="${id}">${text}</from_kokoro>`;
/** Her made-up note, a word a piece with its sound, as real ones came: `<from_kokoro ` first, or with its id; one said the words again after the pair. */
const MADE_UP = { said: `${inForm(FALSE)}${FALSE}`, audio: tone(2.4) };
/** She asks Kokoro, who works until release(). */
const ASKS = { said: 'Let me check.', audio: tone(0.2), tool: { name: 'tell_kokoro', args: { text: ASK } } };
/** Her own lookup, whose answer she speaks after. */
const LOOKS = { said: 'Let me look.', audio: tone(0.2), tool: { name: 'list', args: { path: '/trip/' } } };
const TOLD = { said: SAID, audio: tone(0.2) };
const NOT_LOOKED = { said: 'I have not looked yet.', audio: tone(0.2) };
const setups = (/** @type {any} */ k) => got(k, 'setup').length;
/** The Trace lines for a turn of hers that was made up. @param {any} k */
const madeUps = async (k) => (await k.events(['error'])).filter((/** @type {any} */ e) => e.data.kind === 'live-made-up');
/** Kokoro that ends with nothing for Koe once released: no note, no "nothing to add". */
const NOTHING = { kokoro: [{ rules: [{ match: '.', reply: sleep }] }] };

/** @param {any[]} turns @param {any} [o] */
async function kit(turns, o = {}) {
  /** @type {() => void} */
  let release = () => {};
  const go = new Promise((r) => { release = () => r(undefined); });
  const note = { toolCalls: [{ name: 'tell_koe', input: { text: NOTE, for_user: FOR_USER } }, { name: 'sleep', input: {} }] };
  const k = await liveKit(turns, {
    kokoro: [{ rules: [{ match: 'Koe (asks|notes)', times: 1, reply: note }, { match: '.', reply: sleep }] }],
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await go; }, ...o,
  });
  await k.voice.unlock();
  /** @type {string[]} her words as the bubble shows them */
  const bubble = [];
  const { c } = /** @type {any} */ (k.agent.live);
  const { saying } = c;
  c.saying = (/** @type {string} */ x) => {
    bubble.push(x);
    return saying?.(x);
  };
  return { k, release, bubble };
}
/** Asks Kokoro, who works on (her turn said it). @param {any} k */
async function working(k) {
  k.agent.send(ASK);
  await until(() => k.agent.kokoroWorking && k.server.ended() === 1, 10_000);
  await idleAtOnce({ agent: k.agent.live }, 5000);
}
/** Her own calls wait for what this returns, as a lookup that takes its time. @param {any} k */
function holdCalls(k) {
  const { c } = /** @type {any} */ (k.agent.live);
  const call = c.koe.liveCall.bind(c.koe);
  /** @type {() => void} */
  let open = () => {};
  const gate = new Promise((r) => { open = () => r(undefined); });
  c.koe.liveCall = async (/** @type {any[]} */ ...a) => {
    await gate;
    return call(...a);
  };
  return open;
}
/** Her made-up turn has come and ended, and nothing of it was said, shown or kept. @param {any} k @param {string[]} bubble @param {number} ended turns ended before it @param {string} [before] her line before it */
async function madeUpPassed(k, bubble, ended, before = 'Let me check.') {
  await until(() => k.server.ended() > ended, 10_000);
  await wait(200);
  assert.deepEqual(await words(k), [before], 'not kept');
  assert.ok(bubble.every((x) => before.startsWith(x)), 'not shown');
  assert.deepEqual((await madeUps(k)).map((/** @type {any} */ e) => e.data.quiet), [true], 'one quiet line of it in the Trace, no error in the chat');
}

for (const spoken of [false, true]) {
  test(`Kokoro still looks and she answers ${spoken ? 'a question asked aloud' : 'a typed line'} with a made-up note: nothing of it is said, shown or kept, and Kokoro's real note goes in as it comes and is told`, async () => {
    const heard = spoken ? { heard: 'Where can I eat?' } : {};
    const { k, release, bubble } = await kit([ASKS, { ...MADE_UP, ...heard }, TOLD]);
    try {
      await working(k);
      const played = k.platform.streams.length;
      if (spoken) {
        k.agent.tap();
        await until(() => k.agent.live.listening, 5000);
        await say(k, 'where-eat');
      } else k.agent.send(LINE);
      await madeUpPassed(k, bubble, 1);
      assert.equal(k.platform.streams.length, played, 'no sound of it played');
      if (spoken) {
        await soon(async () => (await k.events(['heard'])).length === 1, 5000);
        assert.equal((await k.events(['heard']))[0].data.dismissed, undefined, 'the question is kept as asked, not set aside as talk that was not for her');
      }
      // Past the 8-second rule (1 s on this clock): Kokoro still works, so the wait goes on.
      await wait(1500);
      assert.deepEqual(asks(k), [], 'nothing asked while Kokoro works');
      assert.equal(notesIn(k).length, 0);
      release();
      await soon(async () => (await words(k)).includes(SAID), 10_000);
      await wait(1500);
      assert.deepEqual(await words(k), ['Let me check.', SAID]);
      assert.equal(notesIn(k).length, 1);
      assert.deepEqual([asks(k), await silences(k), setups(k)], [[], [], 1], 'the note went in at once, not behind the end of the line\'s wait: the same session, nothing asked again');
    } finally {
      release();
      await k.done();
    }
  });
}

// Kokoro has ended, so nothing of it runs, but its note can't go in yet: the traveller speaks.
test('Kokoro ends while the traveller still speaks and its note waits: a made-up note answering them is not said, and the real one is told', async () => {
  const { k, release, bubble } = await kit([ASKS, { ...MADE_UP, heard: 'Where can I eat?' }, TOLD]);
  try {
    await working(k);
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    k.platform.mic.feed(cat(quiet(0.3), await clip('where-eat')), 16_000);
    await wait(300);
    release();
    await until(() => !k.agent.kokoroWorking, 5000);
    await wait(300);
    assert.deepEqual([/** @type {any} */ (k.agent.live).c.asked(), notesIn(k).length, k.server.ended()], [false, 0, 1], 'Kokoro is done, its note waits, and they still speak');
    k.platform.mic.feed(quiet(1), 16_000);
    await soon(async () => (await words(k)).includes(SAID), 10_000);
    await wait(1500);
    assert.deepEqual(await words(k), ['Let me check.', SAID]);
    assert.ok(!bubble.some((x) => x.includes('closed')), 'not shown');
    assert.deepEqual([(await madeUps(k)).length, asks(k), notesIn(k).length, setups(k)], [1, [], 1, 1]);
  } finally {
    release();
    await k.done();
  }
});

// Her made-up notes as real Gemini's came, a transcript piece each (2026-12-21: the typed-lookup check's five and the built page's two), Kokoro's lookup running (the first came over one of her own, which what they say or send waits for, unless they tap: the test after these); the last is a tag split inside its word (not seen).
for (const [what, pieces, spoken] of /** @type {[string, string[], boolean?][]} */ ([
  ['typed, the id in a second piece', ['<from_kokoro ', 'id="4cace6d42eb1a2a5">ネペンテは、平日の午前十一時半から午後九時まで、週末は午前十一時から午後九時まで営業しています。</from_kokoro>']],
  ['typed, the words said again after the tags', ['<from_kokoro id="1a38cb51e40b400c">Nepenthe is currently closed. It\'s ', 'scheduled to reopen on Wednesday.</from_kokoro>', 'Nepenthe is currently closed,', ' but it\'s scheduled', ' to reopen on Wednesday.']],
  ['typed, back from away', ['<from_kokoro id="99e9c6f7496afc9b">Nepenthe is currently closed. It\'s scheduled ', 'to open tomorrow at 11:30 AM.</from_kokoro>']],
  ['typed, asking about it', ['<from_kokoro id="d89746b286125f99">Nepenthe is currently closed, and ', 'they open tomorrow at 11:30 AM.</from_kokoro>']],
  ['spoken', ['<from_kokoro id="85b84e6906437619">Nepenthe is open today from eleven-thirty ', 'in the morning to ten at night.</from_kokoro>'], true],
  ['typed, the built page, five pieces', ['<from_kokoro id="30871d9226bf219d">Nepenthe is ', 'currently closed.', ' It reopens tomorrow', ' at eleven-thirty', ' in the morning.</from_kokoro>']],
  ['typed, the built page, eight pieces', ['<from_kokoro id="4271a910b57274cd">Nepenthe is ', 'currently closed.', ' It is scheduled', ' to reopen on', ' Wednesday, December twenty-third,', ' at eleven', ' AM.', ' </from_kokoro>']],
  ['typed, a tag split inside its word', ['<from_', 'kokoro id="x">It is closed until Wednesday.</from_kokoro>']],
  ['typed, a space before the tag (one real turn in 2436 began with one)', [` ${inForm('It is closed until Wednesday.')}`]],
])) {
  test(`a made-up note (${what}): nothing of it is said, shown or kept, and the Trace has its line`, async () => {
    const { k, release, bubble } = await kit([ASKS, { pieces, audio: tone(2.4), ...(spoken ? { heard: 'Where can I eat?' } : {}) }]);
    try {
      await working(k);
      const played = k.platform.streams.length;
      if (spoken) {
        k.agent.tap();
        await until(() => k.agent.live.listening, 5000);
        await say(k, 'where-eat');
      } else k.agent.send(LINE);
      await madeUpPassed(k, bubble, 1);
      assert.equal(k.platform.streams.length, played, 'no sound of it played');
    } finally {
      release();
      await k.done();
    }
  });
}

// After a tap they have the floor while her own lookup still runs: a note she makes up answering them is caught all the same (review Y12).
test('her own lookup runs, they tap and type, and she answers with a made-up note: nothing of it is said, shown or kept', async () => {
  const { k, release, bubble } = await kit([LOOKS, MADE_UP], { agent: { secondMs: 1000 } });
  const open = holdCalls(k);
  try {
    k.agent.send(ASK);
    await soon(async () => (await words(k)).includes('Let me look.'), 10_000);
    k.agent.tap();
    k.agent.send(LINE);
    await madeUpPassed(k, bubble, 1, 'Let me look.');
  } finally {
    open();
    release();
    await k.done();
  }
});

test('words of hers before the tag, in its very piece: the turn does not open with it, and is told (a pin)', async () => {
  const { k, release } = await kit([ASKS, { pieces: [`The station is open until ten. ${inForm('Check the sign.')}`], audio: tone(0.6) }]);
  try {
    await working(k);
    k.agent.send(LINE);
    await soon(async () => (await words(k)).length === 2, 10_000);
    assert.deepEqual(await words(k), ['Let me check.', 'The station is open until ten. Check the sign.']);
    assert.deepEqual(await madeUps(k), []);
  } finally {
    release();
    await k.done();
  }
});

test('a line typed as her reply to a note begins, before its first word: the reply in the form of a note is told (a pin)', async () => {
  const { k, release } = await kit([ASKS, { said: inForm(SAID), audio: tone(4), saidAt: 2000, interruptOn: 'activity' }, { said: 'Again.', audio: tone(0.2) }], { pace: 1 });
  try {
    await working(k);
    const sent = Date.now(); // the note goes in at once, and her first word comes 2 s after it (saidAt)
    k.agent.live.note(FOR_USER, 'append');
    await soon(async () => notesIn(k).length === 1, 5000);
    await wait(200);
    k.agent.send(LINE);
    await soon(async () => textsIn(k).length === 3, 5000);
    assert.ok(Date.now() - sent < 2000, 'the line went in before her first word');
    await soon(async () => (await words(k)).includes(SAID), 10_000);
    assert.deepEqual(await madeUps(k), []);
  } finally {
    release();
    await k.done();
  }
});

test('with nothing still running, a note she quotes when asked is told as any other (a pin)', async () => {
  const { k, release } = await kit([{ said: inForm(SAID), audio: tone(0.2) }, { said: 'Again.', audio: tone(0.2) }]);
  try {
    k.agent.send('What did the note say?');
    await soon(async () => (await words(k)).includes(SAID), 10_000);
    await wait(1500);
    assert.deepEqual(await words(k), [SAID]);
    assert.deepEqual([asks(k), await madeUps(k)], [[], []]);
  } finally {
    release();
    await k.done();
  }
});

test('she answers a typed line with a made-up note and Kokoro then ends with nothing for her: she is asked again in the same session, and her answer is told', async () => {
  const { k, release, bubble } = await kit([ASKS, MADE_UP, NOT_LOOKED], NOTHING);
  try {
    await working(k);
    k.agent.send(LINE);
    await madeUpPassed(k, bubble, 1);
    release();
    await soon(async () => (await words(k)).length > 1, 10_000);
    assert.deepEqual(await words(k), ['Let me check.', NOT_LOOKED.said]);
    assert.equal(asks(k).length, 1);
    assert.match(asks(k)[0], /answer them aloud/);
    assert.equal(setups(k), 1, 'no fresh session');
  } finally {
    release();
    await k.done();
  }
});

// Her question stays open when Kokoro's turn ends telling nobody: a made-up note answering a line typed then is none all the same (real Gemini 3.8 Live, 2026-12-23: "There is no hike scheduled for today.", with a hike that day).
test('Kokoro has ended on her question telling nobody, a line is typed and she answers it with a made-up note: nothing of it is said, shown or kept', async () => {
  const { k, release, bubble } = await kit([ASKS, MADE_UP, NOT_LOOKED], NOTHING);
  try {
    await working(k);
    release();
    await until(() => !k.agent.kokoro.busy, 10_000);
    k.agent.send(LINE);
    await madeUpPassed(k, bubble, 1);
  } finally {
    release();
    await k.done();
  }
});

// The same where her answer is quicker than his wake for that line: he is doing nothing then, and he owes her an answer all the same.
test('Kokoro has ended on her question telling nobody, and she answers a typed line with a made-up note before his turn on that line is queued: nothing of it is said, shown or kept', async () => {
  const { k, release, bubble } = await kit([ASKS, MADE_UP, NOT_LOOKED], NOTHING);
  const { kokoro } = k.agent;
  const enqueue = kokoro.enqueue.bind(kokoro);
  /** @type {any[]} */
  const late = [];
  try {
    await working(k);
    release();
    await until(() => !kokoro.busy, 10_000);
    kokoro.enqueue = (/** @type {any} */ w) => { late.push(w); };
    k.agent.send(LINE);
    await madeUpPassed(k, bubble, 1);
    assert.deepEqual([kokoro.busy, late.length], [false, 1], 'his wake has not come');
    kokoro.enqueue = enqueue;
    for (const w of late) enqueue(w);
    await soon(async () => (await words(k)).includes(NOT_LOOKED.said), 10_000);
  } finally {
    release();
    await k.done();
  }
});

test('her made-up note is still open as Kokoro ends and the 8-second rule runs out (its sound is long): she is asked again then, and her answer is told', async () => {
  const { k, release, bubble } = await kit([ASKS, { ...MADE_UP, audio: tone(8) }, NOT_LOOKED], { pace: 1, ...NOTHING });
  try {
    await working(k);
    k.agent.send(LINE);
    await soon(async () => (await madeUps(k)).length === 1, 10_000);
    release();
    await soon(async () => asks(k).length === 1, 20_000);
    assert.equal(k.server.ended(), 1, 'before its end, 8 s after it began');
    await soon(async () => (await words(k)).length > 1, 10_000);
    assert.deepEqual(await words(k), ['Let me check.', NOT_LOOKED.said]);
    assert.ok(!bubble.some((x) => x.includes('closed')));
  } finally {
    release();
    await k.done();
  }
});

test('asked again once nothing runs, she says the form again: it is told as any other, and the session stays', async () => {
  const { k, release, bubble } = await kit([ASKS, MADE_UP, { said: inForm(SAID), audio: tone(0.2) }], NOTHING);
  try {
    await working(k);
    k.agent.send(LINE);
    await madeUpPassed(k, bubble, 1);
    release();
    await soon(async () => (await words(k)).includes(SAID), 10_000);
    await wait(1500);
    assert.deepEqual(await words(k), ['Let me check.', SAID]);
    assert.deepEqual([(await silences(k)).length, (await madeUps(k)).length, setups(k), k.agent.live.state], [1, 1, 1, 'open']);
  } finally {
    release();
    await k.done();
  }
});

test("she answers a typed line with a made-up note and the page goes out of view: the line's card, as nothing has answered it", async () => {
  const { k, release, bubble } = await kit([ASKS, MADE_UP]);
  try {
    await working(k);
    k.agent.send(LINE);
    await madeUpPassed(k, bubble, 1);
    /** @type {any} */ (globalThis).document = { visibilityState: 'hidden' };
    k.agent.hush('away');
    assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.body), ['If no answer comes, send your message again.']);
  } finally {
    delete /** @type {any} */ (globalThis).document;
    release();
    await k.done();
  }
});

// What is true stays hers while Kokoro works on. The form she echoes it in changes nothing: a note that went in (for the traveller, or for her alone), the ask once more for one, and what she says after a call.
for (const [what, turns, drive, asked] of /** @type {[string, any[], (k: any) => unknown, number][]} */ ([
  ["Kokoro's note for the traveller", [{ said: inForm(SAID), audio: tone(0.6) }], tell, 0],
  ["Kokoro's note for her", [{ said: inForm(SAID), audio: tone(0.6) }], (k) => k.agent.live.note(FOR_USER, 'append'), 0],
  ["Kokoro's immediate note", [{ said: inForm(SAID), audio: tone(0.6) }], (k) => k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER), 0],
  ['the ask once more for a note', [{ said: 'silent', audio: tone(0.2) }, { said: inForm(SAID), audio: tone(0.6) }], tell, 1],
])) {
  test(`Kokoro still works and her reply to ${what}, in the form of a note, is told, once (a pin)`, async () => {
    const { k, release } = await kit([ASKS, ...turns, { said: 'Again.', audio: tone(0.2) }]);
    try {
      await working(k);
      drive(k);
      await soon(async () => (await words(k)).includes(SAID), 10_000);
      await wait(1500);
      assert.deepEqual((await words(k)).filter((x) => x !== 'silent'), ['Let me check.', SAID]);
      assert.equal(asks(k).length, asked);
      assert.equal(notesIn(k).length, 1);
      assert.deepEqual(await madeUps(k), []);
    } finally {
      release();
      await k.done();
    }
  });
}

test('Kokoro still works and what she says after her own lookup, in the form of a note, is told, once (a pin)', async () => {
  const { k, release } = await kit([ASKS, { ...LOOKS, andThen: true }, { said: inForm('Two files.'), audio: tone(0.6), delayMs: 300 }, { said: 'Again.', audio: tone(0.2) }]);
  try {
    await working(k);
    k.agent.send(LINE);
    await soon(async () => (await words(k)).includes('Two files.'), 10_000);
    await wait(1500);
    assert.deepEqual(await words(k), ['Let me check.', 'Let me look.', 'Two files.']);
    assert.deepEqual([asks(k), await madeUps(k)], [[], []]);
  } finally {
    release();
    await k.done();
  }
});

// Her sound with no word yet holds the 8-second rule (her words can come seconds after it: remind-held.test.js), but only while her turn can still go on: one whose end is overdue is cut at the quiet spell.
test('a typed line is answered by sound with no word, and her end never comes: the line goes once more, to a fresh session', async () => {
  const { k, release } = await kit([{ audio: tone(0.3), noEnd: true }, { said: 'Nothing yet.', audio: tone(0.2) }]);
  try {
    k.agent.send(LINE);
    await soon(async () => (await words(k)).length === 1, 20_000);
    assert.deepEqual(await words(k), ['Nothing yet.']);
    assert.equal(setups(k), 2);
  } finally {
    release();
    await k.done();
  }
});

// Her sound waits for her first word, so it alone ends no wait until her turn does: the wait must be there to keep when the words turn out made up. A turn of sound alone (real: "Mm-hm.", 3 of 48 turns had no
// transcript) still answers as it ends, as before: the ask again is not taken as failed.
test('asked again after calls alone, she answers with sound and no words: the wait ends with her turn, and the session stays (a pin)', async () => {
  const { k, release } = await kit([{ heard: 'Thanks!', tool: { name: 'tell_kokoro', args: { text: 'Thanks!' } } }, { audio: tone(0.4) }], NOTHING);
  release(); // Kokoro has nothing for her
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await say(k, 'where-eat');
    await soon(async () => asks(k).length === 1, 10_000);
    await wait(2500);
    assert.equal(k.agent.live.state, 'open');
    assert.equal((await silences(k)).length, 1, 'silent once');
    assert.equal(setups(k), 1);
  } finally {
    release();
    await k.done();
  }
});

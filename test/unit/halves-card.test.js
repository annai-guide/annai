// Kokoro's card while Koe talks (Halves' #cards): it goes on the screen once, as she made it, and Koe says a word about it. Its first pins are in halves.test.js
// (the gate); here, who says the word, and when nobody is asked for one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce, refusing, until } from './agent-kit.js';
import { clockOf, useClock } from './clock.js';
import { liveKit, texts, got, soon, sleep, tone, say, ARRIVING } from './koe-live-kit.js';
import { KOKORO_PART } from '../../src/core/koe/instructions.js';
import { KOE_REST_MS } from '../../src/core/agent/halves.js';
import { createTrip } from '../../src/core/scopes.js';
import { StorageFullError } from '../../src/core/errors.js';

/** A scripted reply of these calls, then sleep. @param {...[string, any]} list */
const calls = (...list) => ({ toolCalls: [...list.map(([name, input]) => ({ name, input })), { name: 'sleep', input: {} }] });
/** One that goes on. @param {...[string, any]} list */
const goesOn = (...list) => ({ toolCalls: list.map(([name, input]) => ({ name, input })) });
const MENU = { title: 'Lunch', text: 'Which one?', choice: ['Soba', 'Tempura'], links: [{ label: 'Reserve', url: 'https://example.org/reserve?party=2' }] };
const SPOT = { title: 'Pier 9', place: { name: 'Pier 9' } };
const MENU_LINE = '[shown to the user] "Lunch: Which one? (choices: [\\"Soba\\",\\"Tempura\\"]) (links: [{\\"label\\":\\"Reserve\\",\\"url\\":\\"https://example.org/reserve?party=2\\"}])"';
const SPOT_LINE = '[shown to the user] "Pier 9 (place: {\\"name\\":\\"Pier 9\\"})"';
const SEEN = 'The user sees the card above on their screen already, its buttons too.';
const UP = `${SEEN} Only speak of it: no show or ask of the card again.`;
const ASKS = "Tell the user aloud, in one short sentence of your own, what matters on the card above, with its question if it asks one. If they have answered it, ask them nothing; if you have nothing to add then, call already_told.";
/** The same for a chat Koe who has a note of Kokoro's still untold. */
const ASKS_NOTE_TOO = "Tell the user aloud, in a short sentence of your own, what matters on the card above, with its question if it asks one, and first any note above that you haven't told them yet. If they have answered it, ask them nothing; if you have nothing to add then, call already_told.";
/** What the conversation shows: each line with who made it. @param {any} k */
const shown = async (k) => (await k.events(['out.speak', 'out.show', 'out.ask', 'reminder'])).map((/** @type {any} */ e) => `${e.type.replace('out.', '')} ${e.data.half ?? 'annai'}: ${e.data.text ?? e.data.question ?? e.data.card.title}`);
/** The notes Kokoro's side wrote for Koe. @param {any} k */
const notes = async (k) => (await k.events(['note'])).filter((/** @type {any} */ e) => e.data.from === 'kokoro').map((/** @type {any} */ e) => [e.data.why, e.data.text, ...(e.data.up ? [e.data.up] : [])]);
const HOLD = goesOn(['speak', { text: 'One moment.' }], ['tell_kokoro', { text: 'Where can we eat?' }], ['wait', { seconds: 60 }]);
/** A chat Koe: a word to hold on, then a word on what Kokoro's note brings. */
const KOE = { rules: [{ match: 'the user wrote', reply: HOLD }, { match: '.', reply: calls(['speak', { text: 'Soba or tempura?' }]) }] };
/**
 * A live kit whose Koe has said a first line, then turns. Kokoro answers once that line is written: else on a loaded host her card raced it, and the lines came in
 * another order (or the card's note cut the line). @param {any[]} turns @param {any[]} kokoro @param {Parameters<typeof liveKit>[1]} [o]
 */
const liveWith = async (turns, kokoro, o) => {
  /** @type {any} */
  let k = null;
  k = await liveKit([{ said: 'Let me check.', tool: { name: 'tell_kokoro', args: { text: 'Where can we eat?' } }, audio: tone(0.2) }, ...turns], { ...o, kokoro,
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await soon(async () => (await k.events(['out.speak'])).length > 0); } });
  return k;
};

test('a live Koe gets the card whole in the one note that asks for a word about it, and what each half sees shows it once', async () => {
  const k = await liveWith([{ said: 'Soba or tempura?', audio: tone(0.2) }], [[calls(['show', { card: MENU }]), sleep]]);
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), ['speak koe: Let me check.', 'show kokoro: Lunch', 'speak koe: Soba or tempura?']);
    const given = texts(k).filter((/** @type {string} */ x) => x.includes('<from_kokoro'));
    assert.deepEqual(given, [`<from_kokoro id="${k.agent.nonce}">${MENU_LINE}\n${ASKS}\n${UP}</from_kokoro>`]);
    assert.deepEqual((await k.events(['note'])).filter((/** @type {any} */ e) => e.data.why === 'card').map((/** @type {any} */ e) => e.data.mode), ['append'], 'the ask waits its turn and cuts nobody off');
    const { lines } = /** @type {any} */ (await k.agent.sees('koe'));
    assert.equal(lines.filter((/** @type {string} */ x) => x.includes('Which one?')).length, 1, JSON.stringify(lines));
    assert.ok(lines.includes(`<from_kokoro id="${k.agent.nonce}">${ASKS}\n${UP}</from_kokoro>`), JSON.stringify(lines));
  } finally {
    await k.done();
  }
});

test("several cards and Kokoro's own words beside them, on Koe · Live: every card is up, and Koe has them all in her one note, her words for the user too where the note only points at them", async () => {
  const words = 'Two places near the pier, each on a card: soba at one and tempura at the other, both a few minutes on foot from here. Which one?';
  const k = await liveWith([{ said: 'Two places near the pier.', audio: tone(0.2) }], [[calls(['tell_koe', { text: 'Tell them the two.', for_user: words }], ['show', { card: MENU }], ['show', { card: SPOT }]), sleep]]);
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), ['speak koe: Let me check.', 'show kokoro: Lunch', 'show kokoro: Pier 9', 'speak koe: Two places near the pier.']);
    assert.deepEqual(texts(k).filter((/** @type {string} */ x) => x.includes('<from_kokoro')), [`<from_kokoro id="${k.agent.nonce}">${MENU_LINE}\n${SPOT_LINE}\nTell them the two.\nfor_user: ${words}\n${UP}</from_kokoro>`]);
    assert.equal((await notes(k)).length, 1, 'no second ask');
  } finally {
    await k.done();
  }
});

test("a live Koe silent on Kokoro's card, asked once more too, or who says she has told them: the card stands once, and annai shows nothing beside it", async () => {
  for (const silent of [true, false]) {
    const k = await liveWith(silent ? [{}, {}] : [{ tool: { name: 'already_told', args: {} } }, {}], [[calls(['show', { card: MENU }]), sleep]]);
    try {
      k.agent.send('Where can we eat?');
      await soon(async () => texts(k).filter((/** @type {string} */ x) => x.includes('from_kokoro') || x.includes("Kokoro's note hasn't reached")).length === (silent ? 2 : 1) && (silent || (await k.events(['tool.result'])).some((/** @type {any} */ e) => e.data.name === 'already_told')));
      await new Promise((r) => setTimeout(r, 200));
      await idleAtOnce(k);
      assert.deepEqual(await shown(k), ['speak koe: Let me check.', 'show kokoro: Lunch']);
      assert.deepEqual(k.notices, []);
      assert.deepEqual((await k.events(['error'])).filter((/** @type {any} */ e) => e.data.kind === 'unshown'), []);
    } finally {
      await k.done();
    }
  }
});

/** A card line beside Kokoro's own question: with her answers on the card as buttons, and without. */
const HAS = `${SEEN} No show, no ask: its buttons put the question. Say aloud what matters on the card, and the question.`;
const LACKS = `${SEEN} No show. Put the question with ask. Say aloud what matters on the card, and the question.`;

test("Kokoro's own question beside her card: Koe is told the card is up, and puts the question unless its answers are the card's buttons already", async (t) => {
  useClock(t);
  for (const [card, options, line] of /** @type {[any, string[], string][]} */ ([
    [SPOT, ['Yes', 'No'], LACKS],
    [MENU, ['Soba', 'Tempura'], HAS],
    [MENU, ['Tempura '], HAS], // one of the card's choices, as it shows it
    [MENU, ['Soba', 'Neither'], LACKS], // an answer with no button
  ])) {
    const k = await agentKit([[calls(['ask', { question: 'Put it in the plan?', options }], ['show', { card }]), sleep]], { voice: {}, koe: { type: KOE } });
    k.agent.send('Where can we eat?');
    await idleAtOnce(k);
    assert.deepEqual(await notes(k), [['gated:ask', `Kokoro wants to ask: Put it in the plan? (options: ${JSON.stringify(options)})`, line]], `${card.title} ${options}`);
  }
});

test('two cards beside her question: its buttons on one of them are enough', async (t) => {
  useClock(t);
  const k = await agentKit([[calls(['show', { card: MENU }], ['show', { card: SPOT }], ['ask', { question: 'Which one?', options: ['Soba', 'Tempura'] }]), sleep]], { voice: {}, koe: { type: KOE } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k);
  assert.deepEqual(await notes(k), [['gated:ask', 'Kokoro wants to ask: Which one? (options: ["Soba","Tempura"])', HAS]]);
});

test("on Koe · Live, the question's note says whether the card has its buttons", async () => {
  for (const [options, line] of /** @type {[string[], string][]} */ ([[['Soba', 'Tempura'], HAS], [['Yes', 'No'], LACKS]])) {
    const k = await liveWith([{ said: 'Which one?', audio: tone(0.2) }], [[calls(['show', { card: MENU }], ['ask', { question: 'Which one?', options }]), sleep]]);
    try {
      k.agent.send('Where can we eat?');
      await soon(async () => texts(k).some((/** @type {string} */ x) => x.includes('Kokoro wants to ask')));
      await idleAtOnce(k);
      assert.deepEqual(texts(k).filter((/** @type {string} */ x) => x.includes('<from_kokoro')), [`<from_kokoro id="${k.agent.nonce}">${MENU_LINE}\nKokoro wants to ask: Which one? (options: ${JSON.stringify(options)})\n${line}</from_kokoro>`]);
    } finally {
      await k.done();
    }
  }
});

test("a card after Kokoro's last words to Koe asks for its own word; what she tells Koe later carries no card that is told of already", async (t) => {
  useClock(t);
  const k = await agentKit([[goesOn(['tell_koe', { text: 'Your table is at noon.' }]), goesOn(['show', { card: MENU }]), calls(['tell_koe', { text: 'Ask which one.' }]), calls(['tell_koe', { text: 'Saved.' }])]], { voice: {}, koe: { type: KOE } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k);
  k.agent.send('Save it');
  await idleAtOnce(k);
  assert.deepEqual(await notes(k), [['tool', 'Your table is at noon.'], ['tool', 'Ask which one.', UP], ['tool', 'Saved.']]);
  // A note she has told before the card comes up: the ask speaks of the card alone.
  /** @type {any} */
  let later = null;
  later = await agentKit([[goesOn(['tell_koe', { text: 'Your table is at noon.' }]), calls(['show', { card: MENU }]), sleep]], { voice: {}, koe: { type: KOE },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && later.sent['model-0'].length === 2) await soon(async () => (await later.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Soba or tempura?') && !later.agent.koe.busy); } });
  later.agent.send('Where can we eat?');
  await idleAtOnce(later, 20_000);
  assert.deepEqual(await notes(later), [['tool', 'Your table is at noon.'], ['card', ASKS, UP]]);
});

/** A scripted call held until it is cut (a Stop, an urgent note): it never answers. @param {AbortSignal} signal */
const untilCut = (signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)));

test("what Kokoro told Koe just ahead of her card isn't lost behind it: with that note still untold, a chat Koe reads it and is asked to tell it first, then what matters on the card", async (t) => {
  useClock(t);
  /** @type {any} */
  let k = null;
  // Koe's first words are held until the ask is written: the note is still untold then.
  k = await agentKit([[goesOn(['tell_koe', { text: 'Your table is at noon.' }]), calls(['show', { card: MENU }]), sleep]], { voice: {}, koe: { type: KOE },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe' && k.sent['model-koe'].length === 1) await soon(async () => (await notes(k)).some(([why]) => why === 'card')); } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k, 20_000);
  assert.deepEqual(await notes(k), [['tool', 'Your table is at noon.'], ['card', ASKS_NOTE_TOO, UP]]);
  const read = JSON.stringify(k.sent['model-koe'].at(-1));
  const note = read.indexOf('Your table is at noon.');
  assert.ok(note >= 0 && note < read.indexOf(ASKS_NOTE_TOO), read);
});

// A Stop means quiet: what a chat Koe was telling as they stopped her isn't asked for again, whichever comes first after their next line, her word or Kokoro's card.
for (const first of ["Koe's word", "Kokoro's card"]) test(`with a chat Koe, a Stop as she takes up Kokoro's note, then another question, ${first} first: she is asked about the card alone, not for what they stopped`, async (t) => {
  useClock(t);
  /** @type {any} */
  let k = null;
  k = await agentKit([[goesOn(['tell_koe', { text: 'Your table is at noon.' }]), calls(['show', { card: SPOT }]), sleep]], { voice: {}, koe: { type: KOE },
    hold: async (/** @type {any} */ c) => {
      const n = k.sent[c.model.providerId].length;
      if (n === 2) await untilCut(c.signal); // Koe's call on the note, and Kokoro's next one, are under way as they stop her
      if (first === "Kokoro's card" && c.model.providerId === 'model-koe' && n === 3) await soon(async () => (await notes(k)).some(([why]) => why === 'card'));
    } });
  k.agent.send('When is lunch?');
  await soon(async () => k.sent['model-0']?.length === 2 && k.sent['model-koe']?.length === 2);
  k.agent.stop();
  await idleAtOnce(k);
  k.agent.send('Where can we eat?');
  await idleAtOnce(k, 20_000);
  const order = (await k.events(['out.speak', 'note'])).flatMap((/** @type {any} */ e) => (e.data.why === 'card' ? ['card'] : e.data.text === 'One moment.' ? ['word'] : []));
  assert.deepEqual(order, first === "Koe's word" ? ['word', 'word', 'card'] : ['word', 'card', 'word']);
  assert.deepEqual((await notes(k)).filter(([why]) => why === 'card'), [['card', ASKS, UP]]);
});

test("on Koe · Live, a Stop keeps a note that still waits for her next session: should Koe go down then, Kokoro is told it didn't reach them", async () => {
  // Kokoro answers once their line is in the session, so her first reply is still arriving as the note is written and the note waits: a Stop leaves it for her next session.
  /** @type {any} */
  let k = null;
  k = await liveKit([{ said: 'Let me check.', tool: { name: 'tell_kokoro', args: { text: 'Where can we eat?' } }, audio: tone(6), ...ARRIVING }], { kokoro: [[goesOn(['tell_koe', { text: 'Your table is at noon.' }]), sleep]],
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await soon(async () => texts(k).length > 0); } });
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => k.agent.live.owing); // the session has it: its entry is in the log a moment before
    assert.ok(!texts(k).some((/** @type {string} */ x) => x.includes('Your table is at noon.')), 'the note still waits');
    k.agent.stop();
    k.llm.bench?.bench('m-live', 60_000);
    await k.agent.split(); // Koe's way is read again: no model of hers can talk
    await idleAtOnce(k);
    assert.deepEqual((await k.events(['halves'])).map((/** @type {any} */ e) => e.data.text).filter((/** @type {string} */ x) => x.startsWith("Koe can't speak")),
      ["Koe can't speak right now; talk to the user directly. What you last told Koe didn't reach the user."]);
  } finally {
    await k.done();
  }
});

test('with a chat Koe, a correction she has said before the card comes up: she is asked about the card alone, not for the note it replaced', async (t) => {
  useClock(t);
  /** @type {any} */
  let k = null;
  k = await agentKit([[goesOn(['tell_koe', { text: 'The museum closes at six.' }]), goesOn(['tell_koe', { text: 'Correction: the museum closes at five.', mode: 'immediate' }]), calls(['show', { card: SPOT }]), sleep]],
    { voice: {}, koe: { type: { rules: [{ match: 'the user wrote', reply: HOLD }, { match: '.', reply: calls(['speak', { text: 'The museum closes at five.' }]) }] } },
      hold: async (/** @type {any} */ c) => {
        const n = k.sent[c.model.providerId].length;
        if (c.model.providerId === 'model-koe') {
          if (n === 2) await untilCut(c.signal); // on the first note, until the correction cuts it
        } else if (n === 2) await soon(async () => k.sent['model-koe'].length === 2);
        else if (n === 3) await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'The museum closes at five.') && !k.agent.koe.busy);
      } });
  k.agent.send('When does the museum close?');
  await idleAtOnce(k, 20_000);
  assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text).filter((/** @type {string} */ x) => x.includes('six')), [], 'the first note was never said');
  assert.deepEqual((await notes(k)).filter(([why]) => why === 'card'), [['card', ASKS, UP]]);
});

test("on Koe · Live, a tap that cuts her as she says Kokoro's note, her card up behind it: she is asked about the card alone, not for what they tapped away", async () => {
  // Real seconds: what waits goes in once the provider has ended the reply they cut, and on the kit's 10 ms second the session would be asleep by then.
  const k = await liveWith([{ said: 'Your table is at noon, and I am still looking.', audio: tone(6), ...ARRIVING }, { said: 'Soba or tempura?', audio: tone(0.2) }],
    [[goesOn(['tell_koe', { text: 'Your table is at noon.' }]), calls(['show', { card: MENU }]), sleep]], { agent: { secondMs: 1000 } });
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => texts(k).some((/** @type {string} */ x) => x.includes('Your table is at noon.')) && (await notes(k)).some(([why]) => why === 'card'));
    await new Promise((r) => setTimeout(r, 700)); // she is saying it, not heard whole (the audio's gap, ARRIVING)
    assert.equal(k.agent.tap(), 'cut');
    const asks = () => texts(k).filter((/** @type {string} */ x) => x.includes('what matters on the card above'));
    const onNote = (/** @type {any} */ e) => e.type === 'out.speak' && e.data.text.startsWith('Your table');
    await soon(async () => asks().length > 0 && (await k.events(['out.speak'])).some(onNote));
    assert.deepEqual(asks(), [`[annai] The user stopped you there: that reply is over, never go back to it.\n<from_kokoro id="${k.agent.nonce}">${MENU_LINE}\n${ASKS}\n${UP}</from_kokoro>`]);
    const order = (await k.events(['note', 'out.speak'])).flatMap((/** @type {any} */ e) => (e.data.why === 'card' ? ['the ask'] : onNote(e) ? ['her line on the note'] : []));
    assert.deepEqual(order, ['the ask', 'her line on the note'], 'the note was untold as the ask was written');
  } finally {
    await k.done();
  }
});

test("Kokoro's plain words that end a turn which showed a card are her own notes: Koe is asked for a word about the card, not given them", async (t) => {
  useClock(t);
  const k = await agentKit([[goesOn(['show', { card: MENU }]), { text: 'Shown the lunch card; waiting for their pick.' }]], { voice: {}, koe: { type: KOE } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k);
  assert.deepEqual((await notes(k)).map(([why]) => why), ['card']);
});

test("in text a card says itself: in a turn annai started with voice off, Koe is asked for no word about it, nor given Kokoro's plain words after it", async (t) => {
  useClock(t);
  const k = await agentKit([[goesOn(['show', { card: SPOT }]), { text: 'Shown the pier card.' }]], { koe: { type: { rules: [{ match: '.', reply: calls(['speak', { text: 'Time to leave.' }]) }] } } });
  k.agent.wake({ kind: 'trigger', text: 'Time to leave for the pier.', fallbacks: [{ watch: 'w-1', text: 'Leave for the pier.' }] });
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).sort(), ['show kokoro: Pier 9', 'speak koe: Time to leave.']);
  assert.deepEqual(await notes(k), []);
  // A Koe that waits for her in such a turn is told all the same: it would wait on for a note that never comes.
  /** @type {any} */
  let w = null;
  const asks = goesOn(['speak', { text: 'Time to leave.' }], ['tell_kokoro', { text: 'Anything to add?' }], ['wait', { seconds: 60 }]);
  w = await agentKit([[calls(['show', { card: SPOT }]), sleep]], { koe: { type: [asks, calls(['speak', { text: 'Pier 9 it is.' }]), sleep] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && w.sent['model-0'].length === 1) await until(() => w.agent.koe.waiting, 5000); } });
  w.agent.wake({ kind: 'trigger', text: 'Time to leave for the pier.', fallbacks: [{ watch: 'w-1', text: 'Leave for the pier.' }] });
  await idleAtOnce(w);
  assert.deepEqual(await shown(w), ['speak koe: Time to leave.', 'show kokoro: Pier 9', 'speak koe: Pier 9 it is.']);
  assert.deepEqual((await notes(w)).map(([why]) => why), ['card']);
});

test("the sign's Stop after Kokoro's card is up and before her turn has ended: the card stands, no word is asked for, and her next note doesn't bring it along", async () => {
  const k = await liveWith([{ said: 'Saved.', audio: tone(0.2) }], [[goesOn(['show', { card: MENU }]), { delayMs: 60_000, ...sleep }, calls(['tell_koe', { text: 'It is saved.' }]), sleep]]);
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => (await k.events(['out.show'])).length === 1 && k.sent['model-0'].length === 2);
    k.agent.stop();
    await idleAtOnce(k);
    assert.deepEqual(await notes(k), [['stopped', 'Kokoro was stopped.']]); // nothing of the card in it either
    k.agent.send('Save it');
    await soon(async () => (await notes(k)).some(([why]) => why === 'tool'));
    await idleAtOnce(k);
    assert.deepEqual(await notes(k), [['stopped', 'Kokoro was stopped.'], ['tool', 'It is saved.']]);
    assert.ok(!texts(k).some((/** @type {string} */ x) => x.includes('<from_kokoro') && x.includes('Which one?')), JSON.stringify(texts(k)));
    assert.equal((await k.events(['out.show'])).length, 1);
    // The Stop closed the live session: the next one is told of the card with the talk so far, so "the second one" is answered.
    const setups = got(k, 'setup').map((/** @type {any} */ m) => m.setup.systemInstruction.parts[0].text);
    assert.ok(setups.length === 2 && setups[1].includes(MENU_LINE), JSON.stringify(setups.map((/** @type {string} */ x) => x.slice(x.indexOf('The conversation so far')))));
  } finally {
    await k.done();
  }
});

// Koe's list fails on the note that asks for a word: Kokoro is told to talk directly, and says it. The card reached the user, so annai doesn't say that what she told Koe didn't:
// with that line she would show it a second time.
test("Koe goes down before her word about Kokoro's card: Kokoro is woken to talk directly, not told that what she told Koe is lost, and the word is hers; told Koe something beside it, she is", async (t) => {
  useClock(t);
  const DOWN = "Koe can't speak right now; talk to the user directly.";
  const LOST = " What you last told Koe didn't reach the user.";
  for (const [beside, block] of /** @type {[[string, any][], string][]} */ ([[[], DOWN], [[['tell_koe', { text: 'Ask which one.' }]], `${DOWN}${LOST}`]])) {
    const koe = { rules: [{ match: 'the user wrote', reply: HOLD }, { match: '.', reply: { error: 'auth', message: 'bad key' } }] };
    const k = await agentKit([{ rules: [{ match: "Koe can't speak", reply: calls(['speak', { text: 'Soba or tempura?' }]) }, { match: '.', reply: calls(['show', { card: MENU }], ...beside) }] }], { voice: {}, koe: { type: koe } });
    k.agent.send('Where can we eat?');
    await idleAtOnce(k, 20_000);
    assert.equal(k.agent.koeState, 'down');
    assert.deepEqual((await k.events(['halves'])).map((/** @type {any} */ e) => e.data.text), [block]);
    assert.deepEqual(await shown(k), ['speak koe: One moment.', 'show kokoro: Lunch', 'speak kokoro: Soba or tempura?']);
  }
});

test("the card's ask, waiting as her line on Kokoro's note is written, is no note untold: she goes down on it, and Kokoro isn't told that what she told Koe is lost", async () => {
  // Koe's calls in order: on their line, on Kokoro's note, and on the card's ask, which fails.
  const koe = [HOLD, { toolCalls: [{ name: 'speak', input: { text: 'Your table is at noon.' } }, { name: 'sleep', input: {} }], stream: true, pieceMs: 1000 }, { error: 'auth', message: 'bad key' }];
  /** @type {any} */
  let k = null;
  // Her card comes while Koe's line on the note still streams in.
  k = await agentKit([[goesOn(['tell_koe', { text: 'Your table is at noon.' }]), calls(['show', { card: MENU }]), sleep]], { voice: {}, koe: { type: koe },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && k.sent['model-0'].length === 2) { await soon(async () => k.sent['model-koe'].length === 2); await new Promise((r) => setTimeout(r, 1500)); } } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k, 40_000);
  assert.equal(k.agent.koeState, 'down');
  assert.deepEqual((await k.events(['halves'])).map((/** @type {any} */ e) => e.data.text), ["Koe can't speak right now; talk to the user directly."]);
});

test("two notes of Kokoro's that Koe told in one line are told: she goes down at their next line, and Kokoro isn't told that what she told Koe is lost", async () => {
  const BOTH = 'Your table is at noon, and the pharmacy shuts at five.';
  // Koe's calls in order: on their line, on the first note (her request holds both already), on the second, which she has told, and on their next line, which fails.
  const koe = [HOLD, calls(['speak', { text: BOTH }]), sleep, { error: 'auth', message: 'bad key' }];
  const k = await agentKit([[goesOn(['tell_koe', { text: 'Your table is at noon.' }], ['tell_koe', { text: 'The pharmacy shuts at five.' }]), sleep, sleep]], { voice: {}, koe: { type: koe } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k, 40_000);
  assert.equal((await k.events(['out.speak'])).filter((/** @type {any} */ e) => e.data.text === BOTH).length, 1, 'one line for both');
  k.agent.send('How long is the walk?');
  await idleAtOnce(k, 40_000);
  assert.equal(k.agent.koeState, 'down');
  assert.deepEqual((await k.events(['halves'])).map((/** @type {any} */ e) => e.data.text), ["Koe can't speak right now; talk to the user directly."]);
});

test("Koe goes down while Kokoro's turn that showed a card and told Koe the words still goes on: her card isn't her talking to the user, so she is woken all the same", async (t) => {
  useClock(t);
  const koe = { rules: [{ match: 'the user wrote', reply: HOLD }, { match: '.', reply: { error: 'auth', message: 'bad key' } }] };
  /** @type {any} */
  let k = null;
  // Her last call answers only once Koe is down and the wake to talk directly has come.
  k = await agentKit([[goesOn(['show', { card: MENU }], ['tell_koe', { text: 'Ask which one.' }]), sleep, calls(['speak', { text: 'Soba or tempura?' }])]], { voice: {}, koe: { type: koe },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && k.sent['model-0'].length === 2) { await until(() => k.agent.koeState === 'down', 5000); await new Promise((r) => setTimeout(r, 100)); } } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k, 20_000);
  assert.deepEqual(await shown(k), ['speak koe: One moment.', 'show kokoro: Lunch', 'speak kokoro: Soba or tempura?']);
});

test("Kokoro's own words beside her card, which Koe never says: annai shows those words alone, nothing of what it told Koe of the card", async (t) => {
  useClock(t);
  const k = await agentKit([[calls(['show', { card: MENU }], ['speak', { text: 'Soba or tempura?' }]), sleep]], { voice: {}, koe: { type: { rules: [{ match: 'the user wrote', reply: HOLD }, { match: '.', reply: sleep }] } } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k);
  assert.deepEqual(await shown(k), ['speak koe: One moment.', 'show kokoro: Lunch', 'reminder annai: Soba or tempura?']);
});

test("a chat Koe's note beside a card: Kokoro's words, her words for the user where they only point at them, once, then annai's line, every bracket in them escaped", async (t) => {
  useClock(t);
  const words = 'Two places near the pier, each on a card: soba at one and tempura at the other, both a few minutes on foot from here. Which one?';
  for (const [text, more] of [['Tell them the two.', `\nfor_user: ${words}`], [`Say <this>: ${words}`, '']]) {
    const k = await agentKit([[calls(['show', { card: MENU }], ['tell_koe', { text, for_user: words }]), sleep]], { voice: {}, koe: { type: KOE } });
    k.agent.send('Where can we eat?');
    await idleAtOnce(k);
    const read = JSON.stringify(k.sent['model-koe'].at(-1).messages);
    assert.ok(read.includes(JSON.stringify(`">${text.replace('<', '‹').replace('>', '›')}${more}\n${UP}</from_kokoro>`).slice(1, -1)), read);
  }
});

test("Kokoro's instructions say that show puts her card on the screen while Koe talks, and that Koe says a word about it", () => {
  assert.match(KOKORO_PART, /\(speak and ask become notes to it; show puts your card on the user's screen as you made it, and Koe says a word about it\)/);
});

test("a note about a card that lands once another conversation is open takes the card with it: the next note, in the one open, brings none along", async () => {
  const k = await liveWith([{ said: 'Saved.', audio: tone(0.2) }], [[sleep]]);
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    await k.agent.kokoro.log({ type: 'out.show', actor: 'shiori', data: { id: 'c1', card: MENU } });
    const other = await createTrip(k.ws, { title: 'Carmel' });
    k.agent.channel.deliver.koe({ kind: 'note', logged: true, from: 'kokoro', note: ASKS, mode: 'append', why: 'card', scope: other, text: 'a note from Kokoro' }); // written there as they left it
    await k.agent.channel.send('kokoro', 'Say: it is saved.', 'append', 'tool');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await idleAtOnce(k);
    assert.deepEqual(texts(k).filter((/** @type {string} */ x) => x.includes('<from_kokoro')), [`<from_kokoro id="${k.agent.nonce}">Say: it is saved.</from_kokoro>`]);
  } finally {
    await k.done();
  }
});

test("a tuning's card, annai's own, asks Koe for no word", async (t) => {
  useClock(t);
  const k = await agentKit([{ rules: [{ match: '.', reply: sleep }] }], { voice: {}, koe: { type: KOE } });
  await k.agent.kokoro.log({ type: 'out.show', actor: 'shiori', data: { id: 't1', card: { title: 'I adjusted my personality', text: 'Shorter.' }, tune: { name: 'shiori', old: null } } });
  k.agent.send('Hello');
  await idleAtOnce(k);
  assert.deepEqual((await notes(k)).filter(([why]) => why === 'card'), []);
});

test("No Koe, or voice off: Kokoro's reply runs in the order she wrote it, and her card is no note's", async (t) => {
  useClock(t);
  const reply = calls(['speak', { text: 'Here.' }], ['show', { card: MENU }]);
  const one = await agentKit([[reply]]);
  one.agent.send('Where can we eat?');
  await idleAtOnce(one);
  assert.deepEqual((await one.events(['out.speak', 'out.show'])).map((/** @type {any} */ e) => e.type), ['out.speak', 'out.show']);
  const off = await agentKit([[reply]], { koe: { type: { rules: [{ match: 'the user wrote', reply: calls(['speak', { text: 'One moment.' }], ['tell_kokoro', { text: 'Where?' }]) }, { match: '.', reply: sleep }] } } });
  off.agent.send('Where can we eat?'); // voice off: she tells the user herself
  await idleAtOnce(off);
  assert.deepEqual(await shown(off), ['speak koe: One moment.', 'speak kokoro: Here.', 'show kokoro: Lunch']);
  assert.deepEqual(await notes(off), []);
});

/** Koe's list fails once, at the user's first words, and it rests; once back it asks and waits. */
const FAILS_ONCE = { rules: [{ match: 'the user wrote', times: 1, reply: { error: 'auth', message: 'bad key' } }, { match: 'the user wrote', reply: HOLD }, { match: '.', reply: sleep }] };

test('while Koe is down Kokoro\'s reply runs in the order she wrote it, and once Koe is back no note brings that card', async (t) => {
  useClock(t);
  const k = await agentKit([{ rules: [{ match: "Koe can't speak", times: 1, reply: calls(['speak', { text: 'Here.' }], ['show', { card: MENU }]) }, { match: 'the user wrote', reply: calls(['tell_koe', { text: 'It is saved.' }]) }, { match: '.', reply: sleep }] }], { voice: {}, koe: { type: FAILS_ONCE } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k, 20_000);
  assert.equal(k.agent.koeState, 'down');
  assert.deepEqual(await shown(k), ['speak kokoro: Here.', 'show kokoro: Lunch']);
  k.llm.bench.clear('m-koe'); // its list answers again, and the rest is over
  await new Promise((r) => setTimeout(r, 10 * 60_000));
  k.agent.send('Save it');
  await idleAtOnce(k, 20_000);
  assert.equal(k.agent.koeState, 'text');
  assert.deepEqual((await notes(k)).filter(([why]) => why === 'tool'), [['tool', 'It is saved.']]);
});

test('a card Kokoro shows while Koe is down is no card of hers to tell of, though Koe is back before her turn ends', async (t) => {
  const jump = clockOf(t);
  /** @type {any} */
  let k = null;
  // Voice off: with it on, Koe comes back only once Kokoro is done with the voice.
  k = await agentKit([[goesOn(['show', { card: MENU }]), sleep]], { koe: { type: FAILS_ONCE },
    hold: async (/** @type {any} */ c) => {
      if (c.model.providerId !== 'model-0') return;
      if (k.sent['model-0'].length === 1) return void await until(() => k.agent.koeState === 'down', 5000); // the card comes with Koe down
      k.llm.bench.clear('m-koe'); // and Koe's rest is over before the turn's end
      jump(KOE_REST_MS + 1000);
      await k.agent.split(); // Koe's way is read again
      assert.equal(k.agent.koeState, 'text');
      await k.agent.channel.send('kokoro', 'It is saved.', 'append', 'tool'); // her next note
    } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k, 20_000);
  assert.deepEqual((await notes(k)).filter(([why]) => why === 'tool'), [['tool', 'It is saved.']]);
});

/** A look-up of Kokoro's that runs until her turn is cut. @param {{ running?: boolean }} mark */
const slow = (mark) => ({ name: 'slow', pluginId: 'core', group: 'Talk', description: 'A slow look-up.', input: { type: 'object', properties: {} },
  run: async (/** @type {any} */ _i, /** @type {any} */ call) => {
    mark.running = true;
    await new Promise((r) => { if (call.signal.aborted) r(undefined); else call.signal.addEventListener('abort', () => r(undefined), { once: true }); });
    return { content: 'cut', isError: true };
  } });
/** Her card, then the look-up. */
const CARD_THEN_SLOW = goesOn(['show', { card: MENU }], ['slow', {}]);
/** What cuts her turn. @type {[string, (k: any) => Promise<unknown>][]} */
const CUTS = [
  ["the sign's Stop", async (k) => k.agent.stop()],
  ['Start fresh', (k) => k.agent.startFresh()],
  ['another conversation opened, and this one again', async (k) => { const left = k.trip; await k.agent.open(await createTrip(k.ws, { title: 'Carmel' })); await idleAtOnce(k); await k.agent.open(left); }],
];

for (const [name, cut] of CUTS) {
  test(`${name} while a look-up of hers runs after her card: the card stands, and no word is asked for, said, or put into a note`, async (t) => {
    useClock(t);
    const k = await agentKit([[CARD_THEN_SLOW, sleep, sleep]], { voice: {}, koe: { type: KOE } });
    /** @type {{ running?: boolean }} */
    const mark = {};
    k.agent.addLoopTools([slow(mark)]);
    k.agent.send('Where can we eat?');
    await until(() => Boolean(mark.running) && k.agent.koe.waiting, 20_000);
    await cut(k);
    await idleAtOnce(k, 20_000);
    assert.deepEqual(await shown(k), ['speak koe: One moment.', 'show kokoro: Lunch']);
    assert.deepEqual((await notes(k)).filter(([why, , up]) => why === 'card' || up), []);
  });
}

test("on Koe · Live, the Stop or Start fresh while a look-up of hers runs after her card opens no session to tell of it", async () => {
  for (const [, cut] of CUTS.slice(0, 2)) {
    const k = await liveWith([{ said: 'WORD', audio: tone(0.2) }], [[CARD_THEN_SLOW, sleep, sleep]]);
    /** @type {{ running?: boolean }} */
    const mark = {};
    k.agent.addLoopTools([slow(mark)]);
    try {
      k.agent.send('Where can we eat?');
      await soon(async () => Boolean(mark.running) && (await k.events(['out.speak'])).length === 1);
      await cut(k);
      await idleAtOnce(k);
      await new Promise((r) => setTimeout(r, 300));
      await idleAtOnce(k);
      assert.equal(got(k, 'setup').length, 1, 'no session opened again');
      assert.deepEqual(texts(k).filter((/** @type {string} */ x) => x.includes('from_kokoro')), []);
    } finally {
      await k.done();
    }
  }
});

test("her next call fails after her card: Koe is asked for a word about the card and never told she couldn't check, and her failure has its card", async (t) => {
  useClock(t);
  const fails = [goesOn(['show', { card: MENU }]), { error: 'auth', message: 'bad key' }];
  // Asked for, Koe waiting on her; and in a turn annai started.
  for (const start of [(/** @type {any} */ k) => k.agent.send('Where can we eat?'), (/** @type {any} */ k) => k.agent.wake({ kind: 'trigger', text: 'Time for lunch.' })]) {
    const k = await agentKit([fails], { voice: {}, koe: { type: { rules: [{ match: 'the user wrote', reply: HOLD }, { match: '.', reply: calls(['speak', { text: 'Soba or tempura?' }]) }] } } });
    start(k);
    await idleAtOnce(k, 20_000);
    assert.deepEqual(await notes(k), [['card', ASKS, UP]]);
    assert.ok((await shown(k)).includes('speak koe: Soba or tempura?'), JSON.stringify(await shown(k)));
    assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ["Shiori can't reach her model"]);
  }
});

test('a card note a full phone refuses is let go: no later note tells of that card', async (t) => {
  useClock(t);
  const k = await agentKit([[calls(['show', { card: MENU }]), calls(['tell_koe', { text: 'It is saved.' }])]], { voice: {}, koe: { type: KOE } });
  const store = refusing(k, { error: () => new StorageFullError() });
  store.full((/** @type {any} */ ev) => ev.type === 'note' && ev.data.why === 'card');
  k.agent.send('Where can we eat?');
  await idleAtOnce(k, 20_000);
  assert.equal(store.tried.length, 1);
  store.full(null);
  k.agent.send('Save it');
  await idleAtOnce(k, 20_000);
  assert.deepEqual(await notes(k), [['tool', 'It is saved.']]);
});

test("a chat Koe that only waits and says nothing of her card: no \"Shiori didn't answer\" stands beside it, with Kokoro's words to Koe or without", async (t) => {
  useClock(t);
  for (const beside of /** @type {[string, any][][]} */ ([[], [['tell_koe', { text: 'It is open.' }]]])) {
    const k = await agentKit([[calls(['show', { card: SPOT }], ...beside), sleep]], { voice: {}, koe: { type: [goesOn(['wait', { seconds: 600 }]), sleep, sleep] } });
    k.agent.send('Is Pier 9 open?');
    await idleAtOnce(k, 20_000);
    assert.deepEqual(await shown(k), ['show kokoro: Pier 9']);
    assert.deepEqual(k.notices, []);
    assert.deepEqual((await k.events(['error'])).map((/** @type {any} */ e) => e.data.kind), []);
  }
});

test("a note told again that came with a card is no answer to the user's next words: left unsaid again, \"Shiori didn't answer\" stands", async (t) => {
  useClock(t);
  const k = await agentKit([[calls(['show', { card: SPOT }], ['tell_koe', { text: 'It is open.' }]), sleep, sleep, sleep]], { voice: {}, koe: { type: [goesOn(['wait', { seconds: 600 }]), sleep] } });
  k.agent.send('Is Pier 9 open?');
  await idleAtOnce(k, 20_000);
  assert.deepEqual(k.notices, []);
  k.agent.send('And the pharmacy?');
  await idleAtOnce(k, 20_000);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ["Shiori didn't answer"]);
});

test("Koe goes down after Kokoro's card and before her turn ends: the card is told of by no later note, once Koe is back", async (t) => {
  const jump = clockOf(t);
  /** @type {any} */
  let k = null;
  k = await agentKit([[goesOn(['show', { card: MENU }]), sleep]], { voice: {}, koe: { type: [HOLD, { error: 'auth', message: 'bad key' }, sleep] },
    hold: async (/** @type {any} */ c) => {
      if (c.model.providerId !== 'model-0' || k.sent['model-0'].length !== 2) return;
      k.agent.send('Hurry up'); // Koe fails at this line, and rests
      await until(() => k.agent.koeState === 'down', 5000);
    } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k, 20_000);
  assert.equal(k.agent.koeState, 'down');
  k.llm.bench.clear('m-koe');
  jump(KOE_REST_MS + 1000);
  await k.agent.split();
  assert.equal(k.agent.koeState, 'text');
  await k.agent.channel.send('kokoro', 'It is saved.', 'append', 'tool');
  await idleAtOnce(k, 20_000);
  assert.deepEqual((await notes(k)).filter(([why]) => why === 'tool'), [['tool', 'It is saved.']]);
});

test('a chat Koe slower than Kokoro, which passes the line on once her card is up: the card is the answer, and she is not asked again (no card twice)', async (t) => {
  useClock(t);
  /** @type {any} */
  let k = null;
  const koe = { rules: [{ match: 'the user wrote', reply: HOLD }, { match: '.', reply: calls(['speak', { text: 'Pier 9.' }]) }] };
  k = await agentKit([{ rules: [{ match: '.', reply: calls(['show', { card: SPOT }]) }] }], { voice: {}, koe: { type: koe },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe' && k.sent['model-koe'].length === 1) await until(() => k.sent['model-0']?.length > 0 && !k.agent.kokoro.busy, 5000); } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k, 20_000);
  assert.equal(k.sent['model-0'].length, 1);
  assert.equal((await k.events(['out.show'])).length, 1);
});

test("a note Koe never said, told again with the user's next words, brings none of its turn's card: not its line, nor what not to do about it", async () => {
  const k = await liveWith([{}, {}, { said: 'A timer, sure.', audio: tone(0.2) }, {}, {}], [[calls(['show', { card: SPOT }], ['tell_koe', { text: 'Ask which one.' }]), sleep, sleep, sleep, sleep]]);
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => texts(k).filter((/** @type {string} */ x) => x.includes('from_kokoro') || x.includes("Kokoro's note hasn't reached")).length === 2);
    await new Promise((r) => setTimeout(r, 300));
    await idleAtOnce(k);
    const before = texts(k).length;
    k.agent.send('And set a timer for ten minutes');
    await soon(async () => texts(k).slice(before).some((/** @type {string} */ x) => x.includes('from_kokoro')));
    const again = texts(k).slice(before).find((/** @type {string} */ x) => x.includes('from_kokoro')) ?? '';
    assert.ok(again.includes(`<from_kokoro id="${k.agent.nonce}">Ask which one.</from_kokoro>`), again);
  } finally {
    await k.done();
  }
});

test("an old note told again takes no card of her turn now: the next note still tells of it", async () => {
  const k = await liveWith([{ said: 'Saved.', audio: tone(0.2) }, { said: 'Sure.', audio: tone(0.2) }], [[sleep]]);
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    await k.agent.kokoro.log({ type: 'out.show', actor: 'shiori', data: { id: 'c1', card: SPOT } });
    k.agent.channel.deliver.koe({ kind: 'note', logged: true, from: 'kokoro', note: 'Ask which one.', mode: 'append', why: 'tool', retold: true, text: 'a note from Kokoro' });
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await idleAtOnce(k);
    await k.agent.channel.send('kokoro', 'Say: it is saved.', 'append', 'tool');
    await soon(async () => (await k.events(['out.speak'])).length === 3);
    await idleAtOnce(k);
    const given = texts(k).filter((/** @type {string} */ x) => x.includes('<from_kokoro'));
    assert.deepEqual(given, [`<from_kokoro id="${k.agent.nonce}">Ask which one.</from_kokoro>`, `<from_kokoro id="${k.agent.nonce}">${SPOT_LINE}\nSay: it is saved.\n${UP}</from_kokoro>`]);
  } finally {
    await k.done();
  }
});

test("a card's word that never came is let go: the user's next words bring no ask about it", async () => {
  const k = await liveWith([{}, {}, { said: 'Sure.', audio: tone(0.2) }, {}], [[calls(['show', { card: MENU }]), sleep, sleep, sleep]]);
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => texts(k).filter((/** @type {string} */ x) => x.includes('from_kokoro') || x.includes("Kokoro's note hasn't reached")).length === 2);
    await new Promise((r) => setTimeout(r, 300));
    await idleAtOnce(k);
    const before = texts(k).length;
    k.agent.send('Thanks');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await new Promise((r) => setTimeout(r, 300));
    await idleAtOnce(k);
    assert.deepEqual(texts(k).slice(before).filter((/** @type {string} */ x) => x.includes('from_kokoro')), []);
  } finally {
    await k.done();
  }
});

test('behind Koe a card goes before the notes written just before it, and before nothing else', async (t) => {
  useClock(t);
  const show = /** @type {[string, any]} */ (['show', { card: SPOT }]);
  const tell = /** @type {[string, any]} */ (['tell_koe', { text: 'Ask which one.' }]);
  const write = /** @type {[string, any]} */ (['write', { path: '/trip/notes.md', content: 'x' }]);
  for (const [written, run] of /** @type {[[string, any][], string[]][]} */ ([
    [[write, show, tell], ['write', 'show', 'tell_koe']],
    [[write, tell, show], ['write', 'show', 'tell_koe']],
    [[tell, write, show], ['tell_koe', 'write', 'show']],
    [[tell, ['ask', { question: 'Which one?', options: ['Soba', 'Tempura'] }], show], ['show', 'tell_koe', 'ask']], // before both notes, not between them
  ])) {
    const k = await agentKit([[calls(...written), sleep]], { voice: {}, koe: { type: KOE } });
    k.agent.send('Where can we eat?');
    await idleAtOnce(k);
    assert.deepEqual((await k.events(['tool.call'])).filter((/** @type {any} */ e) => e.data.half === 'kokoro').map((/** @type {any} */ e) => e.data.name).slice(0, 3), run);
  }
});

test('behind Koe a card written after a call that failed is not put up, and she reads why', async (t) => {
  useClock(t);
  const k = await agentKit([[calls(['write', { path: '/sys/nope.json', content: '{}' }], ['show', { card: { title: 'Filed: dinner at 19:00' } }], ['tell_koe', { text: 'Filed.' }]), calls(['tell_koe', { text: 'I could not file it.' }])]], { voice: {}, koe: { type: KOE } });
  k.agent.send('File the dinner booking');
  await idleAtOnce(k);
  assert.equal((await k.events(['out.show'])).length, 0);
  const card = (await k.events(['tool.result'])).find((/** @type {any} */ e) => e.data.half === 'kokoro' && e.data.name === 'show');
  assert.equal(card?.data.ok, false);
  assert.deepEqual((await notes(k)).map(([why, text]) => [why, text]), [['tool', 'I could not file it.']]);
});

/**
 * A live kit where Kokoro shows these cards and her turn waits to end: `release` lets it end. Koe says a line to the tool's answer, and one more to what comes next.
 * @param {any[]} cards @param {any} [second] what Koe's second turn is
 */
const heldAfter = async (cards, second = { said: 'Tempura it is.', audio: tone(0.2) }) => {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  /** @type {any} */
  let k = null;
  let n = 0;
  k = await liveKit([{ said: 'Let me check.', tool: { name: 'tell_kokoro', args: { text: 'Where can we eat?' } }, audio: tone(0.2) }, second, { said: 'Tempura, good.', audio: tone(0.2) }], {
    kokoro: [[goesOn(...cards.map((card) => /** @type {[string, any]} */ (['show', { card }]))), sleep, sleep]],
    hold: async (/** @type {any} */ c) => {
      if (c.model.providerId !== 'model-0') return;
      n++;
      if (n === 1) await soon(async () => (await k.events(['out.speak'])).length > 0);
      if (n === 2) await gate;
    } });
  k.agent.send('Where can we eat?');
  await soon(async () => (await k.events(['out.show'])).length === cards.length);
  return { k, release };
};
/** Ends her turn, and the card's ask, if it is one, is the one note in the session: `lines` are the cards it brings. @param {any} k @param {() => void} release @param {string[]} lines */
const askedFor = async (k, release, lines) => {
  release();
  if (lines.length) await soon(async () => texts(k).some((/** @type {string} */ x) => x.includes('<from_kokoro')));
  else await new Promise((r) => setTimeout(r, 300));
  await idleAtOnce(k);
  assert.deepEqual(texts(k).filter((/** @type {string} */ x) => x.includes('<from_kokoro')), lines.length ? [`<from_kokoro id="${k.agent.nonce}">${lines.join('\n')}\n${ASKS}\n${UP}</from_kokoro>`] : []);
};

// A tap is the one answer annai knows for certain: asked about the card after it, Koe · Live put the question again. Every other line leaves Koe to judge from one sentence.
for (const [how, line, asked] of /** @type {[string, [string, any?] | null, boolean][]} */ ([
  ['a tap on a choice of it answers it: no word about it is asked', ['Tempura', { chose: true }], false],
  ['a tap on something else leaves its ask', ['What is next?', { chose: true }], true],
  ["a typed line leaves its ask, in a choice's own words too", ['Tempura'], true],
  ['a spoken line leaves its ask', null, true],
])) test(`on Koe · Live, before her turn that showed a card ends, ${how}`, async () => {
  const { k, release } = await heldAfter([MENU], line ? undefined : { heard: 'Tempura', said: 'Tempura it is.', audio: tone(0.2) });
  try {
    if (line) k.agent.send(...line);
    else {
      if (!k.agent.live.listening) k.agent.tap();
      await until(() => k.agent.live.listening);
      await say(k, 'where-eat');
      await soon(async () => (await k.events(['heard'])).length === 1);
    }
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await askedFor(k, release, asked ? [MENU_LINE] : []);
  } finally {
    release();
    await k.done();
  }
});

// The same with a chat Koe; and a choice she wrote with spaces around it is the button's words all the same.
for (const [how, line, asked] of /** @type {[string, string, number][]} */ ([['a tap on a choice of it asks for no word about it', 'Tempura', 0], ['a tap on something else leaves its ask', 'What is next?', 1]])) test(`with a chat Koe, before her turn that showed a card ends, ${how}`, async (t) => {
  useClock(t);
  /** @type {any} */
  let k = null;
  k = await agentKit([[goesOn(['show', { card: { ...MENU, choice: ['Soba', 'Tempura '] } }]), sleep, sleep]], { voice: {}, koe: { type: KOE },
    hold: async (/** @type {any} */ c) => {
      if (c.model.providerId !== 'model-0' || k.sent['model-0'].length !== 2) return;
      k.agent.send(line, { chose: true });
      await soon(async () => (await k.events(['msg.user'])).length === 2, 5000);
    } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k, 20_000);
  assert.equal((await notes(k)).filter(([why]) => why === 'card').length, asked);
});

test('on Koe · Live, a tap on a choice of one of two cards answers that one alone: the other still has its word asked, and only its line goes into the session', async () => {
  const { k, release } = await heldAfter([MENU, SPOT]);
  try {
    k.agent.send('Tempura', { chose: true });
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await askedFor(k, release, [SPOT_LINE]);
  } finally {
    release();
    await k.done();
  }
});

// Koe was told "no ask: its buttons put the question". Cut by their tap while she said it, saying she had told them, or silent twice, the question is still the card's to
// put: annai shows it itself only where the card has no button for an answer.
test("Kokoro's question in the note that brings its card, its buttons on it, is not put up by annai again: cut by their tap on one, on already_told, or Koe silent twice", async () => {
  const question = calls(['show', { card: MENU }], ['ask', { question: 'Which one?', options: ['Soba', 'Tempura'] }]);
  for (const [how, turns] of /** @type {[string, any[]][]} */ ([
    ['a tap as she says it', [{ said: 'Soba or tempura, which one would you like?', audio: tone(6), ...ARRIVING }, { said: 'Soba it is.', audio: tone(0.2) }]],
    ['already_told', [{ tool: { name: 'already_told', args: {} } }, {}]],
    ['silent twice', [{}, {}]],
  ])) {
    const k = await liveWith(turns, [[question, sleep]]);
    try {
      k.agent.send('Where can we eat?');
      if (how === 'a tap as she says it') {
        await soon(async () => texts(k).some((/** @type {string} */ x) => x.includes('Kokoro wants to ask')));
        await new Promise((r) => setTimeout(r, 700)); // she is saying it, not heard whole (the audio's gap, ARRIVING)
        k.agent.send('Soba', { chose: true });
        await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Soba it is.'));
      } else await soon(async () => (how === 'already_told' ? (await k.events(['tool.result'])).some((/** @type {any} */ e) => e.data.name === 'already_told') : texts(k).some((/** @type {string} */ x) => x.includes("Kokoro's note hasn't reached"))));
      await new Promise((r) => setTimeout(r, 300));
      await idleAtOnce(k);
      assert.deepEqual((await shown(k)).filter((/** @type {string} */ x) => !x.startsWith('speak koe')), ['show kokoro: Lunch'], how);
      assert.deepEqual(k.notices, [], how);
      assert.deepEqual((await k.events(['error'])).filter((/** @type {any} */ e) => e.data.kind === 'unshown'), [], how);
    } finally {
      await k.done();
    }
  }
});

test("Kokoro's question beside a card with no buttons for it, Koe silent twice: annai shows the question", async () => {
  const k = await liveWith([{}, {}], [[calls(['show', { card: MENU }], ['ask', { question: 'Put it in the plan?', options: ['Yes', 'No'] }]), sleep]]);
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => (await k.events(['out.ask'])).length === 1);
    await idleAtOnce(k);
    assert.deepEqual((await shown(k)).filter((/** @type {string} */ x) => !x.startsWith('speak koe')), ['show kokoro: Lunch', 'ask kokoro: Put it in the plan?']);
  } finally {
    await k.done();
  }
});

test("a card's own ask that no card went with (a Stop took them as it was written) is asked once more as it was, never as a note that didn't reach the user", async (t) => {
  useClock(t);
  const k = await agentKit([[sleep]], { voice: {}, koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  await k.agent.channel.send('kokoro', ASKS, 'append', 'card');
  await idleAtOnce(k);
  assert.ok(k.sent['model-koe'][1].tail.includes(`woke for: ${ASKS}\n`), k.sent['model-koe'][1].tail);
});

for (const [when, setup] of /** @type {[string, boolean][]} */ ([['', false], [', even as her turn on the second is still setting up when the card comes', true]])) {
  test(`with a chat Koe, a second note that comes while her line on the first is still arriving isn't taken as told by that line${when}: she is asked for it ahead of the card`, async () => {
    /** @type {any} */
    let k = null;
    let held = false;
    const said = async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Your table is at noon.');
    // Her line on the first note streams in pieces a second apart, so the second note cuts nothing and waits; the card comes once that line is written.
    const first = { toolCalls: [{ name: 'speak', input: { text: 'Your table is at noon.' } }, { name: 'sleep', input: {} }], stream: true, pieceMs: 1000 };
    k = await agentKit([[goesOn(['tell_koe', { text: 'Your table is at noon.' }]), goesOn(['tell_koe', { text: 'The pharmacy shuts at five.' }]), calls(['show', { card: SPOT }]), sleep]], {
      voice: {}, koe: { type: { rules: [{ match: 'the user wrote', reply: HOLD }, { match: '.', reply: first }] } },
      hold: async (/** @type {any} */ c) => {
        if (c.model.providerId !== 'model-0') return;
        const n = k.sent['model-0'].length;
        if (n === 2) { await soon(async () => k.sent['model-koe'].length === 2); await new Promise((r) => setTimeout(r, 1500)); }
        if (n === 3) await soon(async () => (await said()) && (!setup || held));
      } });
    if (setup) {
      // Her turn for the second note has taken it out of her queue and owes nothing yet while it reads its settings: held there until the card's ask is written.
      const settings = k.agent.koe.settings.bind(k.agent.koe);
      k.agent.koe.settings = async () => {
        if (!held && (await said())) { held = true; await soon(async () => (await notes(k)).some(([why]) => why === 'card')); }
        return settings();
      };
    }
    k.agent.send('Where can we eat?');
    await idleAtOnce(k, 40_000);
    assert.ok(!JSON.stringify(k.sent['model-koe'][1].messages).includes('shuts at five'), 'her line was made without the second note');
    assert.deepEqual((await notes(k)).filter(([why]) => why === 'card'), [['card', ASKS_NOTE_TOO, UP]]);
    assert.equal(held, setup);
  });
}

for (const [what, second, waits] of /** @type {[string, any, (n: any[]) => boolean][]} */ ([
  ["a second note of Kokoro's", goesOn(['tell_koe', { text: 'The ferry leaves at three.' }]), (n) => n.filter(([why]) => why === 'tool').length === 2],
  ["annai's ask about Kokoro's card", calls(['show', { card: SPOT }]), (n) => n.some(([why]) => why === 'card')],
])) {
  test(`with a chat Koe, a Stop in her line while ${what} waits behind it: she stays quiet`, async (t) => {
    useClock(t);
    /** @type {any} */
    let k = null;
    k = await agentKit([[goesOn(['tell_koe', { text: 'Your table is at noon.' }]), second, sleep, sleep]], { voice: { playMs: 5000 }, koe: { type: KOE },
      hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && k.sent['model-0'].length === 2) await soon(async () => (await k.events(['out.speak'])).length === 2 && k.voice.speaker.speaking); } });
    k.agent.send('Where can we eat?');
    await soon(async () => waits(await notes(k)));
    await new Promise((r) => { setTimeout(r, 300); });
    const [asked, said] = [k.sent['model-koe'].length, (await k.events(['out.speak'])).length];
    k.agent.stop();
    await idleAtOnce(k, 60_000);
    assert.deepEqual([k.sent['model-koe'].length, (await k.events(['out.speak'])).length], [asked, said], 'no turn of hers, nothing said');
  });
}

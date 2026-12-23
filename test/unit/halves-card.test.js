// Kokoro's card while Koe talks (Halves' #cards): it goes on the screen once, as she made it, and Koe says a word about it. Its first pins are in halves.test.js
// (the gate); here, who says the word, and when nobody is asked for one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce, until } from './agent-kit.js';
import { useClock } from './clock.js';
import { liveKit, texts, soon, sleep, tone } from './koe-live-kit.js';
import { KOKORO_PART } from '../../src/core/koe/instructions.js';
import { createTrip } from '../../src/core/scopes.js';

/** A scripted reply of these calls, then sleep. @param {...[string, any]} list */
const calls = (...list) => ({ toolCalls: [...list.map(([name, input]) => ({ name, input })), { name: 'sleep', input: {} }] });
/** One that goes on. @param {...[string, any]} list */
const goesOn = (...list) => ({ toolCalls: list.map(([name, input]) => ({ name, input })) });
const MENU = { title: 'Lunch', text: 'Which one?', choice: ['Soba', 'Tempura'], links: [{ label: 'Reserve', url: 'https://example.org/reserve?party=2' }] };
const SPOT = { title: 'Pier 9', place: { name: 'Pier 9' } };
const MENU_LINE = '[shown to the user] "Lunch: Which one? (choices: [\\"Soba\\",\\"Tempura\\"]) (links: [{\\"label\\":\\"Reserve\\",\\"url\\":\\"https://example.org/reserve?party=2\\"}])"';
const SPOT_LINE = '[shown to the user] "Pier 9 (place: {\\"name\\":\\"Pier 9\\"})"';
const SEEN = 'The user sees the card above on their screen already, its buttons too.';
const UP = `${SEEN} Only speak: no show, no ask.`;
const ASKS = 'The user is looking at the card above. Tell them aloud, in one short sentence of your own, what matters on it, with its question if it asks one.';
/** What the conversation shows: each line with who made it. @param {any} k */
const shown = async (k) => (await k.events(['out.speak', 'out.show', 'out.ask', 'reminder'])).map((/** @type {any} */ e) => `${e.type.replace('out.', '')} ${e.data.half ?? 'annai'}: ${e.data.text ?? e.data.question ?? e.data.card.title}`);
/** The notes Kokoro's side wrote for Koe. @param {any} k */
const notes = async (k) => (await k.events(['note'])).filter((/** @type {any} */ e) => e.data.from === 'kokoro').map((/** @type {any} */ e) => [e.data.why, e.data.text, ...(e.data.up ? [e.data.up] : [])]);
const HOLD = goesOn(['speak', { text: 'One moment.' }], ['tell_kokoro', { text: 'Where can we eat?' }], ['wait', { seconds: 60 }]);
/** A chat Koe: a word to hold on, then a word on what Kokoro's note brings. */
const KOE = { rules: [{ match: 'the user wrote', reply: HOLD }, { match: '.', reply: calls(['speak', { text: 'Soba or tempura?' }]) }] };
/** A live kit whose Koe has said a first line, then turns. @param {any[]} turns @param {any[]} kokoro */
const liveWith = (turns, kokoro) => liveKit([{ said: 'Let me check.', tool: { name: 'tell_kokoro', args: { text: 'Where can we eat?' } }, audio: tone(0.2) }, ...turns], { kokoro });

test('a live Koe gets the card whole in the one note that asks for a word about it, and what each half sees shows it once', async () => {
  const k = await liveWith([{ said: 'Soba or tempura?', audio: tone(0.2) }], [[calls(['show', { card: MENU }]), sleep]]);
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), ['speak koe: Let me check.', 'show kokoro: Lunch', 'speak koe: Soba or tempura?']);
    const given = texts(k).filter((/** @type {string} */ x) => x.includes('<from_kokoro'));
    assert.deepEqual(given, [`<from_kokoro id="${k.agent.nonce}">${MENU_LINE}\n${ASKS}\n${UP}</from_kokoro>`]);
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

test("Kokoro's own question beside her card: Koe is told the card is up, and still puts the question", async (t) => {
  useClock(t);
  const k = await agentKit([[calls(['ask', { question: 'Put it in the plan?', options: ['Yes', 'No'] }], ['show', { card: SPOT }]), sleep]], { voice: {}, koe: { type: KOE } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k);
  assert.deepEqual(await notes(k), [['gated:ask', 'Kokoro wants to ask: Put it in the plan? (options: ["Yes","No"])', `${SEEN} No show. Put the question with ask, as its buttons are not on the card; what matters on the card and the question are said aloud too.`]]);
});

test("a card after Kokoro's last words to Koe asks for its own word; what she tells Koe later carries no card that is told of already", async (t) => {
  useClock(t);
  const k = await agentKit([[goesOn(['tell_koe', { text: 'Your table is at noon.' }]), goesOn(['show', { card: MENU }]), calls(['tell_koe', { text: 'Ask which one.' }]), calls(['tell_koe', { text: 'Saved.' }])]], { voice: {}, koe: { type: KOE } });
  k.agent.send('Where can we eat?');
  await idleAtOnce(k);
  k.agent.send('Save it');
  await idleAtOnce(k);
  assert.deepEqual(await notes(k), [['tool', 'Your table is at noon.'], ['tool', 'Ask which one.', UP], ['tool', 'Saved.']]);
  const later = await agentKit([[goesOn(['tell_koe', { text: 'Your table is at noon.' }]), calls(['show', { card: MENU }]), sleep]], { voice: {}, koe: { type: KOE } });
  later.agent.send('Where can we eat?');
  await idleAtOnce(later);
  assert.deepEqual(await notes(later), [['tool', 'Your table is at noon.'], ['card', ASKS, UP]]);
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
    assert.deepEqual((await notes(k)).filter(([why]) => why !== 'stopped'), []);
    k.agent.send('Save it');
    await soon(async () => (await notes(k)).some(([why]) => why === 'tool'));
    await idleAtOnce(k);
    assert.deepEqual((await notes(k)).filter(([why]) => why !== 'stopped'), [['tool', 'It is saved.']]);
    assert.ok(!texts(k).some((/** @type {string} */ x) => x.includes('<from_kokoro') && x.includes('Which one?')), JSON.stringify(texts(k)));
    assert.equal((await k.events(['out.show'])).length, 1);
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

test("Koe down or no Koe: Kokoro's reply runs in the order she wrote it, and her card is no note's", async (t) => {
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

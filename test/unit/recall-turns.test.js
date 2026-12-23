// recall shows an answer with its question, however it was given, and an offer with what came of it (spec §7.2), on logs the loop itself writes; and the
// turn she is in stays out, but nothing before it does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce, until, hear, rescript } from './agent-kit.js';
import { liveKit, soon, sleep, tone } from './koe-live-kit.js';
import { useClock } from './clock.js';
import { createTrip } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { selfTools } from '../../src/core/agent/self-tools.js';
import { tripTools } from '../../src/core/agent/trip-tools.js';

/** @param {...[string, any]} list */
const calls = (...list) => ({ toolCalls: list.map(([name, input]) => ({ name, input })) });
/** @param {string} text */
const say = (text) => calls(['speak', { text }], ['sleep', {}]);
const DINNER = { question: 'Which one tonight?', options: ['Sushi at the harbor', 'Pizza in Forks'] };
const BOOKED = 'Done, a table for four at eight, under your name.';

/** What a search gives in a later turn of the user's. @param {any} k @param {string} query */
async function after(k, query) {
  k.agent.send('What was that again?');
  await idleAtOnce(k);
  return String(await selfTools(/** @type {any} */ ({ store: k.store, scope: k.trip })).find((x) => x.name === 'recall')?.run({ query }, /** @type {any} */ ({ wake: 'w-look' })));
}
/** What a search she made in the turn gave. @param {any} k */
const inTurn = async (k) => String((await k.events(['tool.result'])).find((/** @type {any} */ e) => e.data.name === 'recall')?.data.content);
/** The id her card waits on. @param {any} k */
const pending = async (k) => {
  await until(() => Boolean(k.agent.pendingId));
  return k.agent.pendingId;
};
/** She has said a line that begins so. @param {any} k @param {string} text */
const said = (k, text) => soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => String(e.data.text).startsWith(text)));
/** A live answer: her words, and a tool she calls after them. @param {string} words @param {any} [args] her card's */
const live = (words, args) => ({ said: words, audio: tone(0.1), ...(args ? { tool: { name: 'ask', args } } : {}) });
/** Her nth card is up in a live session. @param {any} k @param {number} n */
const card = async (k, n) => {
  await soon(async () => (await k.events(['out.ask'])).length === n);
  await idleAtOnce(k);
  return (await k.events(['out.ask']))[n - 1].data.id;
};
/** The card, their answer and what she did with it, one line after another. @param {string} answer */
const whole = (answer) => new RegExp(`Shiori asked: Which one tonight\\? \\(Sushi at the harbor / Pizza in Forks\\)\\n#\\d+ ${answer}\\n#\\d+ Shiori said: Done, a table for four`);

test('her card, tapped or typed: the answer and what she did with it stay with the question', async (t) => {
  useClock(t);
  for (const [how, answer] of [['tapped', 'user: Pizza in Forks'], ['typed', 'user: The pizza one']]) {
    const k = await agentKit([[calls(['ask', DINNER]), say(BOOKED), say('ok')]]);
    k.agent.send('Where should we have dinner?');
    const id = await pending(k);
    if (how === 'tapped') k.agent.answer(id, 'Pizza in Forks');
    else k.agent.send('The pizza one');
    await idleAtOnce(k);
    assert.match(await after(k, 'where should we have dinner'), whole(answer), how);
  }
});

test('her card, answered aloud: the answer stays with the question', async (t) => {
  useClock(t);
  const k = await agentKit([[calls(['ask', DINNER]), say(BOOKED), say('ok')]], { voice: { speechIn: ['m-hear'], hears: ['the pizza one'] } });
  k.agent.send('Where should we have dinner?');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.match(await after(k, 'dinner'), whole('user said: the pizza one'));
});

const FULL = 'That boat is full; I booked the five o\'clock one instead.';
test('a yes said to an offer she spoke: it is shown behind the offer, and what came of it too, though neither holds a word to find it by', async (t) => {
  useClock(t);
  const k = await agentKit([[calls(['speak', { text: 'Shall I book the ferry at three?' }]), say(FULL), say('ok')]], { voice: { speechIn: ['m-hear'], hears: ['yes'] } });
  k.agent.send('We want to cross tomorrow afternoon.');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.match(await after(k, 'ferry'), /Shiori said: Shall I book the ferry at three\?\n#\d+ user said: yes\n#\d+ Shiori said: That boat is full; I booked the five o'clock one instead\.$/);
  assert.match(await after(k, 'full'), /Shall I book the ferry at three\?\n#\d+ user said: yes\n#\d+ Shiori said: That boat is full/, 'searched by what came of it, the offer is there');
});

test('live: a yes, "One moment.", they talk on while Kokoro books, and then what came of it: all behind the offer', async (t) => {
  /** @type {any} */
  let k;
  let n = 0;
  const told = 'It was full, so I took the five o\'clock one.';
  k = await liveKit([live('Shall I book the ferry at three?'), live('One moment.'), live('Lovely, isn\'t it.'), live(told), live('ok')], {
    kokoro: [[sleep, calls(['tell_koe', { text: 'Booked the five o\'clock one.', for_user: told }]), sleep, sleep, sleep, sleep, sleep]],
    // Kokoro's second call, the booking, takes as long as they need to say something else.
    hold: async () => {
      if (++n !== 2) return;
      k.agent.send('Look at that lighthouse.');
      await said(k, 'Lovely');
    },
  });
  t.after(() => k.done());
  k.agent.send('We want to cross tomorrow afternoon.');
  await said(k, 'Shall I');
  await idleAtOnce(k);
  k.agent.send('yes');
  await said(k, 'It was full');
  await idleAtOnce(k);
  assert.match(await after(k, 'ferry'), /ferry at three\?\n#\d+ user: yes\n#\d+ Shiori said: One moment\.\n#\d+ user: Look at that lighthouse\.\n#\d+ Shiori said: Lovely, isn't it\.\n#\d+ Shiori said: It was full/);
});

test('a chain of cards, and a question typed at the last: what they told at the first is found, not hidden with the turn she is in', async (t) => {
  useClock(t);
  const pack = (/** @type {number} */ i) => ['ask', { question: i ? `Pack item ${i}?` : 'Do you take the binoculars?', options: ['Yes', 'No, they are broken'] }];
  const k = await agentKit([[...[0, 1, 2].map((i) => calls(/** @type {any} */ (pack(i)))), calls(['recall', { query: 'binoculars' }]), say('ok')]]);
  k.agent.send('Help me with the packing list.');
  let had = null;
  for (const answer of ['No, they are broken', 'Yes', null]) {
    await until(() => Boolean(k.agent.pendingId) && k.agent.pendingId !== had);
    had = k.agent.pendingId;
    if (answer) k.agent.answer(had, answer);
    else k.agent.send('What did I say about the binoculars?');
  }
  await idleAtOnce(k);
  assert.match(await inTurn(k), /Do you take the binoculars\?[^\n]*\n#\d+ user: No, they are broken\n/);
  assert.doesNotMatch(await inTurn(k), /What did I say about/, 'the question itself stays out');
});

test('a card left alone, then Start fresh: the question about it finds it', async (t) => {
  useClock(t);
  const k = await agentKit([[calls(['ask', DINNER]), calls(['recall', { query: 'dinner places' }]), say('ok')]]);
  k.agent.send('Where should we have dinner tonight?');
  await pending(k);
  k.agent.stop();
  await idleAtOnce(k);
  assert.equal(await k.agent.startFresh(), 'done');
  k.agent.send('What were those dinner places you asked me about?');
  await idleAtOnce(k);
  assert.match(await inTurn(k), /user: Where should we have dinner tonight\?\n#\d+ Shiori asked: Which one tonight\? \(Sushi at the harbor/);
});

test('live: a card, something else between, and a late tap: the tap and what she did with it are behind the card', async (t) => {
  const between = {
    'a reminder of annai\'s': async (/** @type {any} */ k) => k.agent.wake({ kind: 'trigger', text: 'Train in 20 minutes', fallbacks: [{ watch: 'train', text: 'Train at 10:40' }] }),
    'a line of theirs': async (/** @type {any} */ k) => k.agent.send('Will it rain today?'),
  };
  for (const [what, go] of Object.entries(between)) {
    const k = await liveKit([live('Which one?', DINNER), live('In between.'), live(BOOKED), live('ok')]);
    t.after(() => k.done());
    k.agent.send('Where should we have dinner?');
    const id = await card(k, 1);
    await go(k);
    await said(k, 'In between');
    await idleAtOnce(k);
    k.agent.answer(id, 'Pizza in Forks');
    await said(k, 'Done');
    await idleAtOnce(k);
    assert.match(await after(k, 'dinner'), /Shiori asked: Which one tonight\?[^]*\n#\d+ user: Pizza in Forks\n#\d+ Shiori said: Done, a table for four/, what);
  }
});

test('live: two cards in a row: searched from the question or from the booking, both taps and the booking are there', async (t) => {
  const k = await liveKit([live('Which one?', DINNER), live('And when?', { question: 'What time?', options: ['Six', 'Eight'] }), live(BOOKED), live('ok')]);
  t.after(() => k.done());
  k.agent.send('Where should we have dinner?');
  k.agent.answer(await card(k, 1), 'Pizza in Forks');
  k.agent.answer(await card(k, 2), 'Eight');
  await said(k, 'Done');
  await idleAtOnce(k);
  const all = /user: Pizza in Forks\n#\d+ Shiori asked: What time\?[^\n]*\n#\d+ Shiori said: And when\?\n#\d+ user: Eight\n#\d+ Shiori said: Done, a table for four/;
  assert.match(await after(k, 'dinner'), all);
  assert.match(await after(k, 'table for four'), all, 'searched by what came of them');
});

test('her card in a live session, where the tap comes as a turn of its own: it stays with the question', async (t) => {
  const k = await liveKit([{ said: 'Which one?', audio: tone(0.2), tool: { name: 'ask', args: DINNER } }, { said: BOOKED, audio: tone(0.2) }, { said: 'ok', audio: tone(0.1) }, { said: 'By the door.', audio: tone(0.1) }]);
  t.after(() => k.done());
  k.agent.send('Where should we have dinner?');
  await soon(async () => (await k.events(['out.ask'])).length === 1);
  await idleAtOnce(k);
  k.agent.answer((await k.events(['out.ask']))[0].data.id, 'Pizza in Forks');
  await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === BOOKED));
  k.agent.send('And where do we park?');
  await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'ok'));
  await idleAtOnce(k);
  k.agent.send('And the toilets?');
  await said(k, 'By the door');
  const out = await after(k, 'dinner');
  assert.match(out, /Pizza in Forks\)\n#\d+ Shiori said: Which one\?\n#\d+ user: Pizza in Forks\n#\d+ Shiori said: Done, a table for four/);
  assert.match(out, /a table for four at eight, under your name\.\n#\d+ user: And where do we park\?\n#\d+ Shiori said: ok$/, 'two of their turns behind it, no more');
});

test("annai's own card: the tap and what she read after it stay with the question", async (t) => {
  useClock(t);
  const k = await agentKit([[say('ok')]]);
  k.agent.addLoopTools(tripTools(k.agent));
  const kyoto = await createTrip(k.ws, { title: 'Kyoto', start: '2027-04-01' });
  await k.ws.write(kyoto, '/notes/food.md', 'Ramen by the station', { author: 'user' });
  await rescript(k, [calls(['read_trip', { trip: kyoto, path: '/notes/food.md' }]), say('I booked that ramen place for Friday.'), say('ok')]);
  k.agent.send('What was our favourite restaurant last time?');
  k.agent.answer(await pending(k), 'Allow');
  await idleAtOnce(k);
  assert.match(await after(k, 'favourite restaurant'), /Read Kyoto[^\n]*\n#\d+ user: Allow\n[^]*?I booked that ramen place for Friday\./);
});

test('a line typed while she works: her answer stays with the question before it, and the turn she is in stays out', async (t) => {
  useClock(t);
  let first = true;
  const k = await agentKit([[calls(['list', { path: '/trip/' }]), say('It is open until midnight.'), say('ok')]], {
    hold: async () => { if (first) { first = false; k.agent.send('And when is lunch?'); } },
  });
  k.agent.send('How late can we leave the car in the parking garage?');
  await idleAtOnce(k);
  assert.match(await after(k, 'parking garage'), /parking garage\?\n[^]*?user: And when is lunch\?\n#\d+ Shiori said: It is open until midnight\./);
  first = true;
  const never = await agentKit([[calls(['list', { path: '/trip/' }]), calls(['recall', { query: 'sunglasses' }]), say('ok')]], {
    hold: async () => { if (first) { first = false; never.agent.send('And what is for dinner?'); } },
  });
  never.agent.send('What did I say about my sunglasses?');
  await idleAtOnce(never);
  assert.match(await inTurn(never), /^Nothing found/);
});

test('a line said aloud while she works: the turn she is in stays out too', async (t) => {
  useClock(t);
  /** @type {any} */
  let k;
  let first = true;
  k = await agentKit([[calls(['list', { path: '/trip/' }]), calls(['recall', { query: 'sunglasses' }]), say('ok')]], {
    voice: { speechIn: ['m-hear'], hears: ['and hurry'] },
    hold: async () => {
      if (!first) return;
      first = false;
      k.agent.tap();
      await until(() => k.platform.mic.isOpen());
      await hear(k, 'first-one');
      await new Promise((r) => setImmediate(r));
    },
  });
  k.agent.send('What did I say about my sunglasses?');
  await idleAtOnce(k);
  assert.equal((await k.events(['heard']))[0]?.data.meanwhile, true, 'said while she works');
  assert.match(await inTurn(k), /^Nothing found/);
});

test('a restart: her answer in the restart turn stays with the question, and until she gives it the question stays out', async (t) => {
  useClock(t);
  /** A question typed, and annai gone before she answered. @param {string} words @param {any[]} script */
  const reopened = async (words, script) => {
    const k = await agentKit([script], { open: false });
    await record(k.store, k.trip, { type: 'wake', actor: 'system', data: { id: 'w-0', reasons: [{ kind: 'user', text: 'typed' }] } });
    await record(k.store, k.trip, { type: 'msg.user', actor: 'user', data: { wake: 'w-0' }, texts: [['text', words]] });
    await k.agent.open(k.trip);
    await idleAtOnce(k);
    return k;
  };
  const k = await reopened('How late can we leave the car in the parking garage?', [say('It is open until midnight.'), say('ok')]);
  assert.match(await after(k, 'parking garage'), /parking garage\?\n#\d+ \[annai\] annai restarted[^\n]*\n#\d+ Shiori said: It is open until midnight\./);
  const never = await reopened('What did I say about my sunglasses?', [calls(['recall', { query: 'sunglasses' }]), say('ok')]);
  assert.match(await inTurn(never), /^Nothing found/);
});

const SEAT = { kind: /** @type {const} */ ('trigger'), text: 'Seat watch: a seat is free at five', fallbacks: [{ watch: 'seat', text: 'Seat free at five' }] };
test('what she did in a turn of her own right after the found line is there when they ask', async (t) => {
  useClock(t);
  const k = await agentKit([[say('I will watch it.'), say('One came free; I took the five o\'clock one.'), say('ok'), say('ok')]]);
  k.agent.send('Get us on the ferry if a seat opens.');
  await idleAtOnce(k);
  await k.agent.wake(SEAT);
  await idleAtOnce(k);
  assert.match(await after(k, 'ferry'), /I will watch it\.\n#\d+ Shiori said: One came free; I took the five o'clock one\.$/);
});

test('a yes typed while she works on a reminder is theirs: it is behind the offer though another reminder follows', async (t) => {
  useClock(t);
  /** @type {any} */
  let k;
  let n = 0;
  k = await agentKit([[say('Shall I book the ferry at three?'), calls(['speak', { text: 'Your train leaves in twenty minutes.' }], ['list', { path: '/trip/' }]), say(FULL), say('The lighthouse is on your left.'), say('Any time.'), say('ok')]], {
    // The second call is the reminder's: they type while it is under way.
    hold: async () => { if (++n === 2) k.agent.send('yes'); },
  });
  k.agent.send('We want to cross tomorrow afternoon.');
  await idleAtOnce(k);
  await k.agent.wake({ kind: 'trigger', text: 'Train in 20 minutes', fallbacks: [] });
  await idleAtOnce(k);
  await k.agent.wake({ kind: 'trigger', text: 'You are near the lighthouse', fallbacks: [] });
  await idleAtOnce(k);
  k.agent.send('Thanks!');
  await idleAtOnce(k);
  assert.ok((await k.events(['msg.user'])).some((/** @type {any} */ e) => e.data.meanwhile), 'typed while she works');
  assert.match(await after(k, 'ferry'), /ferry at three\?\n(?:#\d+ .*\n)*?#\d+ user: yes\n#\d+ Shiori said: That boat is full; I booked the five o'clock one instead\./);
});

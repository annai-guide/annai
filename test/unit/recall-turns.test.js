// recall keeps a turn together (spec §7.2), on logs the loop itself writes: an answer stays with its question, however it was given; and the turn she
// is in stays out, whatever joined it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce, until, hear, rescript } from './agent-kit.js';
import { liveKit, soon, tone } from './koe-live-kit.js';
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
/** The card, their answer and what she did with it, one line after another: one place. @param {string} answer */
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

test('a yes said to an offer she spoke: it is shown behind the offer, though it holds no word to find it by', async (t) => {
  useClock(t);
  const k = await agentKit([[calls(['speak', { text: 'Shall I book the ferry at three?' }]), say('Booked, two seats.'), say('ok')]], { voice: { speechIn: ['m-hear'], hears: ['yes'] } });
  k.agent.send('We want to cross tomorrow afternoon.');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.match(await after(k, 'ferry'), /Shiori said: Shall I book the ferry at three\?\n#\d+ user said: yes$/);
});

test('her card in a live session, where the tap comes as a turn of its own: it stays with the question; the line after it starts afresh', async (t) => {
  const k = await liveKit([{ said: 'Which one?', audio: tone(0.2), tool: { name: 'ask', args: DINNER } }, { said: BOOKED, audio: tone(0.2) }, { said: 'ok', audio: tone(0.1) }]);
  t.after(() => k.done());
  k.agent.send('Where should we have dinner?');
  await soon(async () => (await k.events(['out.ask'])).length === 1);
  await idleAtOnce(k);
  k.agent.answer((await k.events(['out.ask']))[0].data.id, 'Pizza in Forks');
  await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === BOOKED));
  k.agent.send('And where do we park?');
  await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'ok'));
  const out = await after(k, 'dinner');
  assert.match(out, /Pizza in Forks\)\n#\d+ Shiori said: Which one\?\n#\d+ user: Pizza in Forks\n#\d+ Shiori said: Done, a table for four/);
  assert.match(out, /a table for four at eight, under your name\.\n#\d+ user: And where do we park\?$/, 'their next line behind it, not her answer to that');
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

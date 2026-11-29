// A line typed as another conversation opens, with Koe on a text model or down (the Deferred entry "With Koe on text or down, a line typed as another
// conversation opens is written and answered there"): the line keeps the conversation it was typed in, written there and taken up when it is next opened,
// as a wake for a conversation no longer open is (Agent.wake's #keepFor). On main it went into the one opened and was answered there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, idleAtOnce } from './agent-kit.js';
import { liveKit, tone, texts } from './koe-live-kit.js';
import { createTrip } from '../../src/core/scopes.js';

const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
/** A reply that calls tools, then sleeps. @param {...[string, any]} calls */
const calls = (...calls) => ({ toolCalls: [...calls.map(([name, input]) => ({ name, input })), { name: 'sleep', input: {} }] });
/** Every text of a request's user messages. @param {any} req */
const userTexts = (req) => req.messages.filter((/** @type {any} */ m) => m.role === 'user').flatMap((/** @type {any} */ m) => m.parts.filter((/** @type {any} */ p) => p.type === 'text').map((/** @type {any} */ p) => p.text));
/** @param {any} k @param {string} scope @param {string} type */
const recordsIn = async (k, scope, type) => k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(scope, { types: [type] }));
/** How many of a conversation's typed lines hold the words. @param {any} k @param {string} scope @param {string} words */
const typedIn = async (k, scope, words) => (await recordsIn(k, scope, 'msg.user')).filter((/** @type {any} */ e) => JSON.stringify(e).includes(words)).length;
/** Whether any request so far carried the words. @param {any} k @param {string} words */
const asked = (k, words) => k.requests.some((/** @type {any} */ r) => userTexts(r).some((x) => x.includes(words)));

const KOE = { rules: [{ match: '.', reply: calls(['speak', { text: 'On it.' }]) }] };
const KOKORO = { rules: [{ match: '.', reply: sleep }] };

/**
 * The route's settings read held until another conversation has opened (the window a phone's read leaves, tens of milliseconds): the switch lands
 * after the line was typed and before it is handed to a half. @param {any} k @param {string} other @returns {{ opened: () => Promise<void> | undefined }}
 */
function switchInRoute(k, other) {
  const config = k.llm.config.bind(k.llm);
  /** @type {Promise<void> | undefined} */
  let opening;
  k.llm.config = async (/** @type {any[]} */ ...a) => {
    if (!opening) {
      opening = k.agent.open(other);
      await opening;
      k.llm.config = config;
    }
    return config(...a);
  };
  return { opened: () => opening };
}

for (const [what, opts] of /** @type {[string, any][]} */ ([
  ['Koe on a text model', { koe: { type: KOE } }],
  ['one Shiori (no Koe)', { halves: true }],
])) {
  test(`${what}: a line typed as another conversation opens stays in its own, unanswered there until it is next opened, and the one opened never gets it`, async () => {
    const k = await agentKit([KOKORO], opts);
    const other = await createTrip(k.ws, { title: 'Kyoto' });
    const sw = switchInRoute(k, other);
    k.agent.send('Where does the ferry leave from?', { typed: true });
    await until(() => sw.opened() !== undefined);
    await sw.opened();
    await idleAtOnce(k);
    assert.equal(await typedIn(k, k.trip, 'ferry'), 1, 'written in its own conversation');
    assert.equal(await typedIn(k, other, 'ferry'), 0, 'not in the one opened');
    assert.equal(asked(k, 'ferry'), false, 'no model was asked it in the one opened');
    // Opened again, its conversation takes it up.
    await k.agent.open(k.trip);
    await idleAtOnce(k);
    await until(() => asked(k, 'ferry'));
    assert.equal(await typedIn(k, k.trip, 'ferry'), 1, 'written once');
  });
}

// With Koe live, the same switch landing in the route's reads, before the line is written (typed-scope-next kept it only from its write on): it is
// written in its own conversation and no session gets it, in either conversation.
test('Koe live: a line typed as another conversation opens, the switch landing before its write, stays in its own and no session gets it', async () => {
  const k = await liveKit([{ said: 'The ferry leaves from pier 2.', audio: tone(1) }], { pace: 1 });
  try {
    await k.voice.unlock();
    const other = await createTrip(k.ws, { title: 'Kyoto' });
    const sw = switchInRoute(k, other);
    k.agent.send('Where does the ferry leave from?', { typed: true });
    await until(() => sw.opened() !== undefined, 30_000);
    await sw.opened();
    await idleAtOnce(k);
    assert.equal(await typedIn(k, k.trip, 'ferry'), 1, 'written in its own conversation');
    assert.equal(await typedIn(k, other, 'ferry'), 0, 'not in the one opened');
    // A line typed in the conversation opened goes to its session; the one left behind never does.
    k.agent.send('What is the weather in Kyoto?', { typed: true });
    await until(() => texts(k).some((x) => x.includes('weather')), 30_000);
    assert.deepEqual(texts(k).filter((x) => x.includes('ferry')), [], 'no session was given it');
  } finally {
    await k.done();
  }
});

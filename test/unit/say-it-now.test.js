// A reminder that wakes Shiori is said in that turn (spec §11.3, §6.3): any line of hers that reaches the user settles every reminder her turn owes, whatever
// it says, so a watch's wake with a reminder owed ends by asking her to say it, with whatever else she says. The look of 2026-12-09 (the free model,
// gemini-3.5-flash-lite, the user's words and a reminder in one turn): 27 of 27 lost without the sentence, 52 of 60 said with it (the build's 28 of 30,
// the fix round's 24 of 30). Not for a cue (a place, the road: hers to say or let pass), not for a reminder annai showed already (its own note says so),
// not on Kokoro's wake while Koe says the reminders, and not on Koe-down's wake, whose words name no reminder. The sentence stays in her wake's record, so
// a later turn reads it too: every line annai shows for a reminder says the user has it (transcript.js), so a later turn doesn't say it again. Made-up places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce } from './agent-kit.js';
import { createTrip } from '../../src/core/scopes.js';
import { told } from '../../src/core/agent/loop.js';

const SAY_IT = 'Say it to the user in this turn, in your own words, together with anything else you say.';
const SHOWN = '(annai has already shown the user its reminder.)';
/** What the transcript's line for a reminder annai showed ends with: a later turn reads the wake's sentence, and this tells her the user has it. */
const HAS_IT = ' The user has it; there is nothing more to tell them about it.';
/** A time watch's wake, as live mode makes it (live.js #reason, #deliver): its reminder owed. */
const TEA = { kind: /** @type {const} */ ('trigger'), text: 'Your watch w1 (at 15:30) fired: the time came. Its reminder: "Tea at the pier."', fallbacks: [{ watch: 'w1', text: 'Tea at the pier.' }] };
/** A place watch's: a cue, hers to say or let pass. */
const PIER = { kind: /** @type {const} */ ('trigger'), text: 'Your watch p1 (entering the pier) fired: you entered the pier. Its reminder: "The pier café is on the left."', fallbacks: [{ watch: 'p1', text: 'The pier café is on the left.', cue: true }] };
const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
/** @param {any} k @param {string} [scope] the wake records' reason texts */
const woke = async (k, scope = k.trip) => (await k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(scope, { types: ['wake'] })))
  .flatMap((/** @type {any} */ e) => e.data.reasons.map((/** @type {any} */ r) => String(r.text)));
/** The text of a request's user lines. @param {any} req */
const userTexts = (req) => req.messages.filter((/** @type {any} */ m) => m.role === 'user').flatMap((/** @type {any} */ m) => m.parts.filter((/** @type {any} */ p) => p.type === 'text').map((/** @type {any} */ p) => p.text));

test('told: a watch\'s wake (a trigger, a catch-up) with a reminder owed asks her to say it now; a cue, a shown one, Kokoro\'s copy and Koe-down\'s wake do not', () => {
  assert.equal(told(TEA), `${TEA.text} ${SAY_IT}`, 'on main: the words alone');
  assert.equal(told({ ...TEA, kind: 'catch-up' }), `${TEA.text} ${SAY_IT}`, 'a catch-up too; on main: the words alone');
  assert.equal(told({ ...TEA, fallbacks: [...PIER.fallbacks, ...TEA.fallbacks] }), `${TEA.text} ${SAY_IT}`, 'a reminder beside a cue');
  assert.equal(told(PIER), PIER.text, 'a cue alone: hers to say or let pass');
  assert.equal(told({ ...TEA, fallbacks: [] }), TEA.text, 'nothing owed (her add-on, a watch whose notification was shown)');
  assert.equal(told({ ...TEA, fallbacks: [], shown: true }), `${TEA.text} ${SHOWN}`, 'annai showed it: its note, not the sentence');
  assert.equal(told({ ...TEA, shown: true }), `${TEA.text} ${SHOWN}`, 'shown wins over anything left on the wake');
  // Halves.wake: Kokoro's copy while Koe says the reminders carries none of them.
  const kokoro = { ...TEA, text: `${TEA.text} Koe is saying these reminders to the user now: "Tea at the pier.". Don't pass them on.`, fallbacks: [] };
  assert.equal(told(kokoro), kokoro.text, "Kokoro's wake: Koe says it");
  // Halves #talkDirectly: a live session failed to start; the reminders it carries were named in an earlier wake, so "say it" here could only mean its own words.
  const down = { kind: /** @type {const} */ ('halves'), text: "Koe can't speak right now; talk to the user directly.", fallbacks: TEA.fallbacks };
  assert.equal(told(down), down.text, "Koe-down's wake names no reminder");
  assert.equal(told({ ...down, shown: true }), `${down.text} ${SHOWN}`, "Koe-down's wake, once annai showed the reminders it carries (the loop marks a queued wake so): its note");
});

test('one Shiori: a reminder that wakes her is said in that turn: her request and her wake\'s record ask it of her; a cue\'s do not', async () => {
  const k = await agentKit([[asleep, asleep]]);
  await k.agent.wake(TEA);
  await idleAtOnce(k);
  assert.equal(k.requests.length, 1);
  assert.ok(k.requests[0].tail.includes(`woke for: ${TEA.text} ${SAY_IT}`), `on main: the words alone. ${k.requests[0].tail}`);
  assert.ok(userTexts(k.requests[0]).includes(`[annai] ${TEA.text} ${SAY_IT}`), 'the transcript reads the record');
  assert.deepEqual(await woke(k), [`${TEA.text} ${SAY_IT}`], 'its record, which a reload reads back');
  await k.agent.wake(PIER);
  await idleAtOnce(k);
  assert.equal(k.requests.length, 2);
  assert.ok(k.requests[1].tail.includes(`woke for: ${PIER.text}`) && !k.requests[1].tail.includes(SAY_IT), k.requests[1].tail);
  assert.deepEqual((await woke(k)).slice(1), [PIER.text]);
});

test('a reminder for a conversation that isn\'t open is shown by annai: the wake written there says so, and asks nothing more of her when it opens', async () => {
  const k = await agentKit([[asleep]]);
  const other = await createTrip(k.ws, { title: 'Other' });
  await k.agent.wake({ ...TEA, scope: other });
  await idleAtOnce(k);
  assert.deepEqual(await woke(k, other), [`${TEA.text} ${SHOWN}`]);
  await k.agent.open(other);
  await idleAtOnce(k);
  assert.equal(k.requests.length, 1, 'taken up as it opens');
  assert.ok(userTexts(k.requests[0]).includes(`[annai] ${TEA.text} ${SHOWN}`));
  assert.ok(!JSON.stringify(k.requests[0]).includes(SAY_IT));
});

test('with Koe on a chat model: Koe, who says the reminder, is asked to say it now; Kokoro, told Koe is saying it, is not', async () => {
  const k = await agentKit([{ rules: [{ match: '.', reply: asleep }] }], {
    koe: { type: { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Tea at the pier, at half past three.' } }, { name: 'sleep', input: {} }] } }] } },
  });
  await k.agent.wake(TEA);
  await idleAtOnce(k);
  const [koe] = k.sent['model-koe'];
  const [kokoro] = k.sent['model-0'];
  assert.ok(koe.tail.includes(`woke for: ${TEA.text} ${SAY_IT}`), `on main: the words alone. ${koe.tail}`);
  assert.ok(kokoro.tail.includes('Koe is saying these reminders to the user now'), kokoro.tail);
  assert.ok(!JSON.stringify(kokoro).includes(SAY_IT), "Kokoro's request");
  assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text), ['Tea at the pier, at half past three.'], 'said once, by Koe');
});

// The wake's sentence stays in her record, so a later turn reads "Say it to the user in this turn" about a reminder annai showed after it: the line that says
// annai showed it must say the user has it, whatever the reason it was shown for (the review's repeat, which the free model did not make in 17 two-turn runs).
for (const [why, script, shownFor] of /** @type {[string, any[], string][]} */ ([
  ['her turn ended without telling the user', [asleep, asleep], 'your turn ended without telling the user'],
  ['no model could be reached', [{ error: 'credit', status: 402 }, asleep], "you couldn't be reached"],
])) {
  test(`a reminder annai showed because ${why}, then the user's next line: her request reads the wake with the sentence, then annai's line that the user has it, then their words`, async () => {
    const k = await agentKit([script]);
    await k.agent.wake(TEA);
    await idleAtOnce(k);
    assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text), ['Tea at the pier.'], 'annai showed it, once');
    assert.ok(k.notices.some((/** @type {any} */ n) => n.title === 'Reminder' && n.body === 'Tea at the pier.'), 'its card');
    const before = k.requests.length;
    k.llm.bench.clear('m-0'); // her model, back (a refused one rests for the page)
    k.agent.send('Where can we eat tonight?');
    await idleAtOnce(k);
    assert.ok(k.requests.length > before, 'their line went to her');
    const lines = userTexts(k.requests[before]);
    const wake = lines.indexOf(`[annai] ${TEA.text} ${SAY_IT}`);
    const shown = lines.indexOf(`[annai] Shown by annai itself, since ${shownFor}: "Tea at the pier."${HAS_IT}`);
    assert.ok(wake >= 0, `the wake line, with the sentence: ${JSON.stringify(lines)}`);
    assert.ok(shown > wake, `annai's line after it, ending that the user has it: ${JSON.stringify(lines)}`);
    assert.ok(lines.findIndex((l) => l.includes('Where can we eat tonight?')) > shown, 'and then their words');
  });
}

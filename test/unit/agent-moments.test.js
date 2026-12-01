// Plan ahead, part 2: an item's end in the agent and both halves (docs/superpowers/specs/2026-11-30-plan-ahead-2-moments-design.md, §3.2, §3.4, §4):
// the trigger route, unchanged, and quiet hours, which say annai's line at once and drop a wake of only ends (`fleeting`). Made-up places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce, raw } from './agent-kit.js';
import { liveKit, texts, soon, tone } from './koe-live-kit.js';
import { useClock } from './clock.js';
import { updateAppSettings } from '../../src/core/settings.js';

const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const speaks = { toolCalls: [{ name: 'speak', input: { text: 'Nothing more is on the plan; enjoy the evening.' } }, { name: 'sleep', input: {} }] };
const KOE = { koe: { type: [asleep] } };
const ALL = /** @type {[string, any][]} */ ([['', {}], [' (Koe and Kokoro, Koe on a chat model)', KOE], [' (two halves, Kokoro alone)', { halves: true }]]);
const REASON = 'Plan: the planned time of "Supper at the pier" (21:00–22:30) is over, and the user is still there; nothing more is on the plan. The on-the-day skill says what to say.';
/** annai's own line for the end, as live mode hands it on: a cue, with the plan's data. */
const LINE = { watch: 'plan:supper:ended', text: 'Supper at the pier: its planned time is over. Nothing more is on the plan.', plan: { event: 'ended', title: 'Supper at the pier', next: null }, cue: true };
/** A wake of only an item's end, as live mode makes it online (live.js #deliver). @param {Record<string, any>} [o] */
const ended = (o = {}) => ({ kind: 'trigger', text: REASON, fallbacks: [LINE], titles: ['Supper at the pier'], fleeting: true, ...o });
/** The reminders' cards, by their words. @param {any[]} cards */
const reminders = (cards) => cards.filter((n) => n.title === 'Reminder').map((n) => n.body);
/** The wake records in the trip's conversation, by their reasons' words. @param {any} k */
const woke = async (k) => (await k.events(['wake'])).flatMap((/** @type {any} */ e) => e.data.reasons.map((/** @type {any} */ r) => String(r.text)));

for (const [mode, o] of ALL) {
  test(`quiet hours: a wake of only an item's end says annai's line at once and is dropped, nothing wakes her as they end; another wake is held as today${mode} (plan ahead, part 2, §3.4)`, async (t) => {
    useClock(t);
    const k = await agentKit([[asleep], [asleep], [asleep]], o);
    await idleAtOnce(k);
    const cards = raw(k);
    const hh = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(11, 16);
    await updateAppSettings(k.ws, { shiori: { budgets: { quietHours: { from: hh(Date.now() - 3_600_000), to: hh(Date.now() + 3_600_000) } } } });
    const before = k.requests.length;
    k.agent.wake(ended());
    await idleAtOnce(k);
    assert.deepEqual(reminders(cards), ['Supper at the pier: its planned time is over. Nothing more is on the itinerary.'], "annai's line, at once, in the screens' words");
    assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => [e.data.text, e.data.plan?.event]), [[LINE.text, 'ended']]);
    // Another wake in the same quiet hours is held, as today.
    k.agent.wake({ kind: 'trigger', text: 'Your watch fired: tea.', fallbacks: [{ watch: 'w1', text: 'Tea.' }] });
    await idleAtOnce(k);
    assert.equal(k.requests.length, before, 'nobody woken during quiet hours');
    await new Promise((r) => setTimeout(r, 2 * 3_600_000)); // the test's clock: quiet hours end
    await idleAtOnce(k);
    if (o.koe) await idleAtOnce(k);
    assert.ok(k.requests.length > before, 'the held wake woke her as they ended');
    assert.ok(k.requests.every((/** @type {any} */ r) => !JSON.stringify(r).includes('planned time of')), 'the end woke nobody, then or after');
    assert.deepEqual((await woke(k)).filter((x) => x.includes('planned time')), []);
    assert.deepEqual(reminders(cards), ['Supper at the pier: its planned time is over. Nothing more is on the itinerary.', 'Tea.'], 'each said once');
  });
}

// The real check's row A: with the Quiet personality Koe slept at an end and Kokoro, taking Koe to have said it, slept too, in 4 of 6 runs: nobody spoke, and
// annai said nothing. The user, 2026-11-16: "currently it looks like everytime auto wake shiori just choose to sleep again?"
for (const [mode, o] of ALL) {
  for (const talks of [false, true]) {
    test(`an end ${talks ? 'she speaks to: annai says nothing more' : 'her turn only sleeps through: annai says its own line, once'}${mode} (plan ahead, part 2, §3.3)`, async (t) => {
      useClock(t);
      const answer = talks ? speaks : asleep;
      const k = await agentKit([[answer], [asleep], [asleep]], o.koe ? { koe: { type: [answer] } } : o);
      await idleAtOnce(k);
      const cards = raw(k);
      k.agent.wake(ended());
      await idleAtOnce(k);
      await idleAtOnce(k);
      const line = 'Supper at the pier: its planned time is over. Nothing more is on the itinerary.';
      assert.deepEqual(reminders(cards), talks ? [] : [line], talks ? 'annai says nothing after her words' : "annai's line, in the screens' words, once");
      assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => [e.data.text, e.data.plan?.event]), talks ? [] : [[LINE.text, 'ended']]);
      // Her own words are what reached them (with Koe up its one scripted answer serves both its turns, so they are spoken twice there: the set-up, not the product).
      const said = (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
      assert.equal(said.includes('Nothing more is on the plan; enjoy the evening.'), talks, said.join(' | '));
    });
  }
}

test("admit: a fleeting wake in quiet hours is never woken again at their end; any other is (plan ahead, part 2, §3.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[asleep]]);
  const hh = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(11, 16);
  await updateAppSettings(k.ws, { shiori: { budgets: { quietHours: { from: hh(Date.now() - 3_600_000), to: hh(Date.now() + 3_600_000) } } } });
  /** @type {any[]} */
  const again = [];
  assert.equal(await k.agent.admit({ ...ended(), scope: k.trip }, (w) => { again.push(w); }), false);
  assert.equal(await k.agent.admit({ kind: 'trigger', text: 'Your watch fired: tea.', fallbacks: [], scope: k.trip }, (w) => { again.push(w); }), false);
  await new Promise((r) => setTimeout(r, 2 * 3_600_000));
  assert.deepEqual(again.map((w) => w.text), ['Your watch fired: tea.']);
});

test("Koe and Kokoro: an end's wake as live mode makes it (fleeting) goes to both as a trigger, Koe on its words, Kokoro told what Koe says: the trigger route, unchanged (plan ahead, part 2, §3.2)", async () => {
  const k = await agentKit([[asleep]], KOE);
  await idleAtOnce(k);
  k.agent.wake(ended());
  await idleAtOnce(k);
  await idleAtOnce(k);
  const [kokoro] = k.sent['model-0'] ?? [];
  assert.ok(kokoro, 'Kokoro was woken');
  assert.ok(String(kokoro.tail).includes(`woke for: ${REASON} Koe is saying these reminders to the user now: "${LINE.text}". Don't pass them on.`), kokoro.tail);
  const koe = Object.entries(k.sent).filter(([id]) => id !== 'model-0').flatMap(([, r]) => r);
  assert.ok(koe.some((/** @type {any} */ r) => String(r.tail).includes(REASON)), 'Koe was woken with its words');
});

const LUNCH = 'Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is still there. The on-the-day skill says what to say.';

test("Koe · Realtime: an end's wake as live mode makes it (fleeting) goes into the live session as any trigger: a session opens for it, and she says it, so annai says nothing more (plan ahead, part 2, §4)", async () => {
  const k = await liveKit([{ said: 'Lunch is over: Gull Point is next, at half past two, about twenty-five minutes away.', audio: tone() }]);
  try {
    await k.voice.unlock();
    await k.agent.wake(ended({ text: LUNCH }));
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    assert.deepEqual(texts(k), [`[annai] ${JSON.stringify(LUNCH)}`]);
    const [said] = await k.events(['out.speak']);
    assert.deepEqual([said.data.voice, said.data.live, said.data.half], [true, true, 'koe']);
    assert.deepEqual(await k.events(['reminder']), [], 'she reached them: annai does not say its line too');
  } finally {
    await k.done();
  }
});

// The same rule as the loop's (letGo): an end stays owed until she reaches the user, so a session that only sleeps leaves annai's line to say, once.
test("Koe · Realtime: an end the live session only sleeps through is annai's own line, once (plan ahead, part 2, §3.3)", async () => {
  const k = await liveKit([{ tool: { name: 'sleep', args: {} } }]);
  try {
    await k.voice.unlock();
    const cards = raw(k);
    await k.agent.wake(ended({ text: LUNCH }));
    await soon(async () => (await k.events(['reminder'])).length >= 1);
    await idleAtOnce(k);
    assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => [e.data.text, e.data.plan?.event]), [[LINE.text, 'ended']]);
    assert.deepEqual(reminders(cards), ['Supper at the pier: its planned time is over. Nothing more is on the itinerary.']);
    assert.deepEqual(await k.events(['out.speak']), [], 'nothing was said but annai\'s line, which the card carries');
  } finally {
    await k.done();
  }
});

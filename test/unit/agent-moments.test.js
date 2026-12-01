// Plan ahead, part 2: an item's end in the agent and both halves (docs/superpowers/specs/2026-11-30-plan-ahead-2-moments-design.md, §3.2, §3.4, §4), as live mode
// hands it on (the design check's option 2): annai's own line first (remind), then, with time to fill, her wake to add to it: a trigger with no fallbacks, so
// nothing is owed and her turn may speak or sleep, and fleeting, so quiet hours drop it. Made-up places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce, raw } from './agent-kit.js';
import { liveKit, texts, soon, tone } from './koe-live-kit.js';
import { useClock } from './clock.js';
import { updateAppSettings } from '../../src/core/settings.js';

const IDEA = 'The harbour lookout is a few minutes up the road, worth a stop before Gull Point.';
const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const speaks = { toolCalls: [{ name: 'speak', input: { text: IDEA } }, { name: 'sleep', input: {} }] };
const KOE = { koe: { type: [asleep] } };
const ALL = /** @type {[string, any][]} */ ([['', {}], [' (Koe and Kokoro, Koe on a chat model)', KOE], [' (two halves, Kokoro alone)', { halves: true }]]);
const REASON = 'Plan: the planned time of "Supper at the pier" (21:00–22:30) is over, and the user is still there; nothing more is on the plan. annai itself has told them what is next and when: don\'t say it again. The on-the-day skill says what you may add.';
/** annai's own line for the end, as live mode hands it on: a cue, with the plan's data. */
const LINE = { watch: 'plan:supper:ended', text: 'Supper at the pier: its planned time is over. Nothing more is on the plan.', plan: { event: 'ended', title: 'Supper at the pier', next: null }, cue: true };
/** The line on its card, in the screens' words. */
const SAID = 'Supper at the pier: its planned time is over. Nothing more is on the itinerary.';
/** Her wake to add to annai's line, as live mode makes it (live.js #deliver). @param {Record<string, any>} [o] */
const addOn = (o = {}) => ({ kind: 'trigger', text: REASON, fallbacks: [], titles: ['Supper at the pier'], fleeting: true, ...o });
/** An end as live mode hands it on: annai's line, said and logged, then her wake. @param {any} k @param {Record<string, any>} [o] */
const end = async (k, o) => {
  await k.agent.remind([LINE]);
  return k.agent.wake(addOn(o));
};
/** The reminders' cards, by their words. @param {any[]} cards */
const reminders = (cards) => cards.filter((n) => n.title === 'Reminder').map((n) => n.body);
/** The wake records in the trip's conversation, by their reasons' words. @param {any} k */
const woke = async (k) => (await k.events(['wake'])).flatMap((/** @type {any} */ e) => e.data.reasons.map((/** @type {any} */ r) => String(r.text)));
/** The `reminder` entries: the words, the plan event, and whether annai said one because her turn told the user nothing. @param {any} k */
const entries = async (k) => (await k.events(['reminder'])).map((/** @type {any} */ e) => [e.data.text, e.data.plan?.event ?? null, Boolean(e.data.unsaid)]);

for (const [mode, o] of ALL) {
  test(`quiet hours${mode}: an end's line at once, and her wake to add to it dropped, then and as they end; an end beside another reminder in one look, both lines at once, and as they end she is woken for the other alone, with no end's words (plan ahead, part 2, §3.4)`, async (t) => {
    useClock(t);
    const k = await agentKit([[asleep], [asleep], [asleep]], o);
    await idleAtOnce(k);
    const cards = raw(k);
    const hh = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(11, 16);
    await updateAppSettings(k.ws, { shiori: { budgets: { quietHours: { from: hh(Date.now() - 3_600_000), to: hh(Date.now() + 3_600_000) } } } });
    const before = k.requests.length;
    await end(k);
    await idleAtOnce(k);
    assert.deepEqual(reminders(cards), [SAID], "annai's line, at once, in the screens' words");
    // Another look: lunch's end beside her watch for tea, as live mode hands them on: the end's line, and a wake with the watch's reason and reminder only.
    const lunch = { watch: 'plan:lunch:ended', text: 'Lunch at the pier: its planned time is over. Nothing more is on the plan.', plan: { event: 'ended', title: 'Lunch at the pier', next: null }, cue: true };
    await k.agent.remind([lunch]);
    k.agent.wake({ kind: 'trigger', text: 'Your watch fired: tea.', fallbacks: [{ watch: 'w1', text: 'Tea.' }] });
    await idleAtOnce(k);
    const both = [SAID, 'Lunch at the pier: its planned time is over. Nothing more is on the itinerary.', 'Tea.'];
    assert.deepEqual(reminders(cards), both, 'both lines at once');
    assert.equal(k.requests.length, before, 'nobody woken during quiet hours');
    await new Promise((r) => setTimeout(r, 2 * 3_600_000)); // the test's clock: quiet hours end
    await idleAtOnce(k);
    if (o.koe) await idleAtOnce(k);
    assert.ok(k.requests.length > before, 'the held wake woke her as they ended');
    assert.ok(k.requests.every((/** @type {any} */ r) => !JSON.stringify(r).includes('planned time of')), 'no end woke her, then or after');
    assert.deepEqual((await woke(k)).filter((x) => x.includes('planned time')), []);
    assert.ok((await woke(k)).some((x) => x.includes('Your watch fired: tea.')), 'the held wake is the watch\'s');
    assert.deepEqual(reminders(cards), both, 'each said once');
  });
}

// The real check's row A: with the Quiet personality nobody spoke at an end, and annai said nothing (the user, 2026-11-16: "currently it looks like everytime
// auto wake shiori just choose to sleep again?"). annai's line now comes first and is owed to nobody: her turn to add to it may speak or sleep.
for (const [mode, o] of ALL) {
  for (const talks of [false, true]) {
    test(`her wake to add to annai's line at an end${mode}: ${talks ? 'she speaks, and her words reach them' : 'she only sleeps'}; annai's line is said once, before it, and never again (plan ahead, part 2, §3.2, §3.3)`, async (t) => {
      useClock(t);
      const answer = talks ? speaks : asleep;
      const k = await agentKit([[answer], [asleep], [asleep]], o.koe ? { koe: { type: [answer] } } : o);
      await idleAtOnce(k);
      const cards = raw(k);
      await end(k);
      await idleAtOnce(k);
      await idleAtOnce(k);
      assert.ok(k.requests.some((/** @type {any} */ r) => JSON.stringify(r).includes('planned time of')), 'she was woken to add to it');
      assert.deepEqual(reminders(cards), [SAID], "annai's line, in the screens' words, once");
      assert.deepEqual(await entries(k), [[LINE.text, 'ended', false]], 'no second line for a turn that told them nothing: nothing was owed');
      // Her own words are what reached them (with Koe up its one scripted answer serves both its turns, so they are spoken twice there: the set-up, not the product).
      const said = (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
      assert.equal(said.includes(IDEA), talks, said.join(' | '));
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
  assert.equal(await k.agent.admit({ ...addOn(), scope: k.trip }, (w) => { again.push(w); }), false);
  assert.equal(await k.agent.admit({ kind: 'trigger', text: 'Your watch fired: tea.', fallbacks: [], scope: k.trip }, (w) => { again.push(w); }), false);
  await new Promise((r) => setTimeout(r, 2 * 3_600_000));
  assert.deepEqual(again.map((w) => w.text), ['Your watch fired: tea.']);
});

test("Koe and Kokoro: her wake to add to an end's line goes to both as a trigger, Koe on its words, Kokoro on them with no reminders to leave to Koe (nothing owed): the trigger route, unchanged (plan ahead, part 2, §3.2)", async () => {
  const k = await agentKit([[asleep]], KOE);
  await idleAtOnce(k);
  await end(k);
  await idleAtOnce(k);
  await idleAtOnce(k);
  const [kokoro] = k.sent['model-0'] ?? [];
  assert.ok(kokoro, 'Kokoro was woken');
  assert.ok(String(kokoro.tail).includes(`woke for: ${REASON}`), kokoro.tail);
  assert.doesNotMatch(String(kokoro.tail), /Koe is saying these reminders/);
  const koe = Object.entries(k.sent).filter(([id]) => id !== 'model-0').flatMap(([, r]) => r);
  assert.ok(koe.some((/** @type {any} */ r) => String(r.tail).includes(REASON)), 'Koe was woken with its words');
});

const LUNCH = 'Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is still there; next on the plan: "Gull Point" (14:30), 14.2 km away in a straight line, about 24 min by car, to leave by 14:06: about 62 min free before then. annai itself has told them what is next and when: don\'t say it again. The on-the-day skill says what you may add.';

for (const talks of [true, false]) {
  test(`Koe · Realtime: annai's line, then her wake to add to it goes into a live session opened for it, as any trigger; the session ${talks ? 'speaks: her words reach them' : 'only sleeps'}, and annai's line is said once, never again (plan ahead, part 2, §3.2, §4)`, async () => {
    const k = await liveKit([talks ? { said: 'The harbour lookout is a few minutes up the road, worth a stop.', audio: tone() } : { tool: { name: 'sleep', args: {} } }]);
    try {
      await k.voice.unlock();
      const cards = raw(k);
      await end(k, { text: LUNCH });
      await soon(async () => texts(k).length >= 1);
      if (talks) await soon(async () => (await k.events(['out.speak'])).length === 1);
      await idleAtOnce(k);
      assert.deepEqual(texts(k), [`[annai] ${JSON.stringify(LUNCH)}`]);
      assert.deepEqual(reminders(cards), [SAID]);
      assert.deepEqual(await entries(k), [[LINE.text, 'ended', false]], 'no second line, on a card or aloud');
      const spoken = await k.events(['out.speak']);
      assert.deepEqual(spoken.map((/** @type {any} */ e) => [e.data.voice, e.data.live, e.data.half]), talks ? [[true, true, 'koe']] : []);
    } finally {
      await k.done();
    }
  });
}

// Plan ahead, part 2: an item's end in the agent and both halves (docs/superpowers/specs/2026-11-30-plan-ahead-2-moments-design.md, §3.2, §3.4, §4), as live mode
// hands it on (the design check's option 2): annai's own line first (remind), then, with time to fill, her wake to add to it: a trigger with no fallbacks, so
// nothing is owed and her turn may speak or sleep, and fleeting, so quiet hours drop it. Made-up places. The two calls are built by hand here (`end`), as
// live.js #deliver makes them: what #deliver hands on, and when, is pinned in live-moments.test.js; this file pins what the agent and the halves do with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce, raw, until } from './agent-kit.js';
import { liveKit, texts, soon, tone } from './koe-live-kit.js';
import { useClock } from './clock.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { createTrip } from '../../src/core/scopes.js';

const IDEA = 'The harbour lookout is a few minutes up the road, worth a stop before Gull Point.';
const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const speaks = { toolCalls: [{ name: 'speak', input: { text: IDEA } }, { name: 'sleep', input: {} }] };
const KOE = { koe: { type: [asleep] } };
const ALL = /** @type {[string, any][]} */ ([['', {}], [' (Koe and Kokoro, Koe on a chat model)', KOE], [' (two halves, Kokoro alone)', { halves: true }]]);
const REASON = 'Plan: the planned time of "Supper at the pier" (21:00–22:30) is over, and the user is still there; nothing more is on the plan. annai itself has told them what is next and when: don\'t say it again unless they ask. The on-the-day skill says what you may add.';
/** annai's own line for the end, as live mode hands it on: the plan's data, no cue mark (it is annai's reminder, said as written). */
const LINE = { watch: 'plan:supper:ended', text: 'Supper at the pier: its planned time is over. Nothing more is on the plan.', plan: { event: 'ended', title: 'Supper at the pier', next: null } };
/** The line on its card, in the screens' words. */
const SAID = 'Supper at the pier: its planned time is over. Nothing more is on the itinerary.';
/** The lunch's end, with a next stop (the Koe · Realtime rows, whose wake is the lunch's). */
const LUNCH_LINE = { watch: 'plan:lunch:ended', text: 'Lunch at Cliffside Diner: its planned time is over. Next on the plan: Gull Point at 14:30. About 24 min by car. Leave by 14:06.', plan: { event: 'ended', title: 'Lunch at Cliffside Diner', next: { title: 'Gull Point', at: Date.parse('2026-11-27T14:30:00Z'), tz: 'UTC' }, minutes: 24, mode: 'drive', leave: Date.parse('2026-11-27T14:06:00Z') } };
const LUNCH_SAID = 'Lunch at Cliffside Diner: its planned time is over. Next on the itinerary: Gull Point at 14:30. About 24 min by car. Leave by 14:06.';
/** Her wake to add to annai's line, as live mode makes it (live.js #deliver). @param {Record<string, any>} [o] */
const addOn = (o = {}) => ({ kind: 'trigger', text: REASON, fallbacks: [], titles: ['Supper at the pier'], fleeting: true, ...o });
/** An end as live mode hands it on: annai's line, said as written (aloud) and logged, then her wake. @param {any} k @param {Record<string, any>} [o] @param {typeof LINE} [line] */
const end = async (k, o, line = LINE) => {
  await k.agent.remind([line], k.trip, { aloud: true });
  return k.agent.wake(addOn(o));
};
/** The reminders' cards, by their words. @param {any[]} cards */
const reminders = (cards) => cards.filter((n) => n.title === 'Reminder').map((n) => n.body);
/** The wake records in the trip's conversation, by their reasons' words. @param {any} k */
const woke = async (k) => (await k.events(['wake'])).flatMap((/** @type {any} */ e) => e.data.reasons.map((/** @type {any} */ r) => String(r.text)));
/** The `reminder` entries: the words, the plan event, and whether annai said one because her turn told the user nothing. @param {any} k */
const entries = async (k) => (await k.events(['reminder'])).map((/** @type {any} */ e) => [e.data.text, e.data.plan?.event ?? null, Boolean(e.data.unsaid)]);

for (const [mode, o] of ALL) {
  test(`quiet hours${mode}: an end's line at once, and her wake to add to it dropped, then and as they end; a second end's line and her watch's wake handed on after it: the lines and the watch's reminder at once, and as they end she is woken for the watch alone, with no end's words, and told annai showed its reminder (plan ahead, part 2, §3.4)`, async (t) => {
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
    // Another look: lunch's end beside her watch for tea, as live mode hands them on (two calls here): the end's line, and a wake with the watch's reason and reminder only.
    const lunch = { watch: 'plan:lunch:ended', text: 'Lunch at the pier: its planned time is over. Nothing more is on the plan.', plan: { event: 'ended', title: 'Lunch at the pier', next: null } };
    await k.agent.remind([lunch], k.trip, { aloud: true });
    k.agent.wake({ kind: 'trigger', text: 'Your watch fired: tea.', fallbacks: [{ watch: 'w1', text: 'Tea.' }] });
    await idleAtOnce(k);
    const both = [SAID, 'Lunch at the pier: its planned time is over. Nothing more is on the itinerary.', 'Tea.'];
    assert.deepEqual(reminders(cards), both, "the first end's line, the second's and the watch's reminder: three cards, all at once");
    assert.equal(k.requests.length, before, 'nobody woken during quiet hours');
    await new Promise((r) => setTimeout(r, 2 * 3_600_000)); // the test's clock: quiet hours end
    await idleAtOnce(k);
    if (o.koe) await idleAtOnce(k);
    assert.ok(k.requests.length > before, 'the held wake woke her as they ended');
    assert.ok(k.requests.every((/** @type {any} */ r) => !JSON.stringify(r).includes('planned time of')), 'no end woke her, then or after');
    assert.deepEqual((await woke(k)).filter((x) => x.includes('planned time')), []);
    assert.ok((await woke(k)).some((x) => x.includes('Your watch fired: tea.')), 'the held wake is the watch\'s');
    // Its reminder was shown at once, so the held wake says so: she doesn't say the tea again (the marker #keepIn and #takeQueued set on a wake whose reminders went out).
    assert.ok(k.requests.some((/** @type {any} */ r) => JSON.stringify(r).includes('Your watch fired: tea. (annai has already shown the user its reminder.)')), 'told annai showed it');
    assert.deepEqual(reminders(cards), both, 'each said once');
  });
}

// The real check's row A: with the Quiet personality nobody spoke at an end, and annai said nothing (the user, 2026-11-16: "currently it looks like everytime
// auto wake shiori just choose to sleep again?"). annai's line now comes first and is owed to nobody: her turn to add to it may speak or sleep.
for (const [mode, o] of ALL) {
  for (const talks of [false, true]) {
    test(`given annai's line and then her add-on with no fallbacks${mode}: ${talks ? 'she speaks, and her words reach them' : 'she only sleeps'}, and the agent owes nothing for the line: one card and one entry, no second line (plan ahead, part 2, §3.2, §3.3)`, async (t) => {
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

test("Koe and Kokoro: her add-on, a trigger with no fallbacks, goes to both halves, Koe on its words, Kokoro on them with no reminders to leave to Koe (nothing owed): the trigger route, unchanged (plan ahead, part 2, §3.2)", async () => {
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

const LUNCH = 'Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is still there; next on the plan: "Gull Point" (14:30), 14.2 km away in a straight line, about 24 min by car, to leave by 14:06: about 62 min free before then. annai itself has told them what is next and when: don\'t say it again unless they ask. The on-the-day skill says what you may add.';

for (const talks of [true, false]) {
  test(`Koe · Realtime, no session open when the line comes: the lunch's line, then her add-on goes into a live session opened for it, as any trigger; the session ${talks ? 'speaks: her words reach them' : 'only sleeps'}, and the line is not told to it or said a second time (plan ahead, part 2, §3.2, §4)`, async () => {
    const k = await liveKit([talks ? { said: 'The harbour lookout is a few minutes up the road, worth a stop.', audio: tone() } : { tool: { name: 'sleep', args: {} } }]);
    try {
      await k.voice.unlock();
      const cards = raw(k);
      await end(k, { text: LUNCH, titles: ['Lunch at Cliffside Diner'] }, LUNCH_LINE);
      await soon(async () => texts(k).length >= 1);
      if (talks) await soon(async () => (await k.events(['out.speak'])).length === 1);
      await idleAtOnce(k);
      assert.deepEqual(texts(k), [`[annai] ${JSON.stringify(LUNCH)}`], 'no session was open for the line: it is told to none, and the add-on opens one');
      assert.deepEqual(reminders(cards), [LUNCH_SAID]);
      assert.deepEqual(await entries(k), [[LUNCH_LINE.text, 'ended', false]], 'no second line, on a card or aloud');
      const spoken = await k.events(['out.speak']);
      assert.deepEqual(spoken.map((/** @type {any} */ e) => [e.data.voice, e.data.live, e.data.half]), talks ? [[true, true, 'koe']] : []);
    } finally {
      await k.done();
    }
  });
}

const LIGHTHOUSE = 'The lighthouse on the point was built in eighteen seventy, and its keeper lived there with his family for forty years.';
/** What the told text about an end's line is, as it reaches the session (its quotes escaped once more by the wrapping). */
const END_TOLD = /annai has just said this to the user itself, as its own line at the end of \\"Lunch at Cliffside Diner\\": \\"Lunch at Cliffside Diner: its planned time is over\./;

test("Koe · Realtime, a session open and voiced with her turn sounding at the end: annai's line cuts her turn at once, is said by annai's voice (no card alone) and told to the session as a piece's is; her add-on goes in after it; the line is said, shown and told once (plan ahead, part 2, §3.4, Q-BK 6)", async () => {
  const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(6) }, { said: IDEA, audio: tone(0.5) }], { pace: 1, server: { onText: { match: /as its own line at the end of/, turn: { tool: { name: 'already_told', args: {} } } } } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    const cards = raw(k);
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking');
    await new Promise((r) => setTimeout(r, 400)); // some of her sound has played, so the provider has a position to be told
    /** @type {any[]} */
    const cuts = [];
    const s = k.sessions.at(-1);
    const cut = s.cut;
    s.cut = (/** @type {any} */ ms) => { cuts.push(ms); return cut(ms); };
    const done = k.agent.remind([LUNCH_LINE], k.trip, { aloud: true });
    assert.ok(k.platform.streams[0].stopped, 'her voice stopped at once, before the card and the voice were made');
    assert.equal(cuts.length, 1, 'the provider is told where her voice stopped');
    await done;
    await soon(async () => texts(k).some((x) => END_TOLD.test(x)), 2000);
    await until(() => k.said.join(' ').includes(LUNCH_SAID)); // annai's voice says it, whole
    // Her add-on, after it.
    await k.agent.wake(addOn({ text: LUNCH, titles: ['Lunch at Cliffside Diner'] }));
    await soon(async () => texts(k).some((x) => x.includes(JSON.stringify(LUNCH))));
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await idleAtOnce(k);
    const sent = texts(k);
    assert.equal(sent.filter((x) => END_TOLD.test(x)).length, 1, 'told once');
    assert.ok(sent.findIndex((x) => END_TOLD.test(x)) < sent.findIndex((x) => x.includes(JSON.stringify(LUNCH))), 'the line first, then her add-on');
    const [first, idea] = (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
    assert.match(first, /✂$/, 'her sentence was cut where it was heard');
    assert.equal(idea, IDEA);
    assert.deepEqual(reminders(cards), [LUNCH_SAID], 'one card');
    assert.equal(k.said.join(' ').split(LUNCH_SAID).length, 2, 'said once');
    assert.deepEqual(await entries(k), [[LUNCH_LINE.text, 'ended', false]], 'one entry, no second line');
    assert.equal((await k.events(['reminder']))[0].data.aloud, true);
    assert.deepEqual(await k.events(['reminder.held']), [], 'nothing owed');
  } finally {
    await k.done();
  }
});

/** The wake records of a conversation, by their reasons' words. @param {any} k @param {string} scope */
const wokeIn = async (k, scope) => (await k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(scope, { types: ['wake'] }))).flatMap((/** @type {any} */ e) => e.data.reasons.map((/** @type {any} */ r) => String(r.text)));

test("a fleeting wake whose conversation isn't open is let go, written nowhere: a wake that lands after a switch is not kept to be answered at that conversation's next open, hours late; any other wake is kept (plan ahead, part 2, §3.2)", async () => {
  const k = await agentKit([[asleep, asleep, asleep]]);
  const other = await createTrip(k.ws, { title: 'Elsewhere' });
  await k.agent.wake(addOn({ scope: other }));
  await k.agent.wake({ kind: 'trigger', text: 'Your watch fired: tea.', fallbacks: [], scope: other });
  await idleAtOnce(k);
  assert.deepEqual(await wokeIn(k, other), ['Your watch fired: tea.'], "only the watch's wake is kept for it");
  await k.agent.open(other);
  await idleAtOnce(k);
  assert.ok(k.requests.some((/** @type {any} */ r) => JSON.stringify(r).includes('Your watch fired: tea.')), 'the kept wake is answered when it opens');
  assert.ok(k.requests.every((/** @type {any} */ r) => !JSON.stringify(r).includes('planned time of')), 'her add-on never is');
});

test("her add-on queued behind a running turn is let go when the user opens another conversation: back in the trip, nothing of it is answered (plan ahead, part 2, §3.2)", async () => {
  /** @type {(v?: unknown) => void} */
  let release = () => {};
  const held = new Promise((r) => { release = r; });
  let calls = 0;
  const k = await agentKit([[asleep, asleep, asleep]], { hold: async () => { if (++calls === 1) await held; } });
  const other = await createTrip(k.ws, { title: 'Elsewhere' });
  k.agent.send('Is the chowder good here?'); // her turn is running (its model call is held)
  await until(() => calls === 1);
  await end(k); // annai's line, then her add-on: admitted, and queued behind the turn
  await new Promise((r) => setTimeout(r, 30));
  const opened = k.agent.open(other);
  release();
  await opened;
  await idleAtOnce(k);
  await k.agent.open(k.trip);
  await idleAtOnce(k);
  assert.deepEqual((await wokeIn(k, k.trip)).filter((x) => x.includes('planned time of')), [], 'not written into the trip');
  assert.ok(k.requests.every((/** @type {any} */ r) => !JSON.stringify(r).includes('planned time of')), 'not answered when the trip opens again');
});

test("the hourly limit drops her add-on with no \"skipped a wake\" card (its line was said, nothing is owed), and one that woke her takes the hour's slot as any wake does (plan ahead, part 2, §3.2)", async (t) => {
  useClock(t);
  const k = await agentKit([[asleep, asleep, asleep]]);
  await updateAppSettings(k.ws, { shiori: { budgets: { wakesPerHour: 1 } } });
  const skipped = () => k.notices.filter((/** @type {any} */ n) => n.title === 'Shiori skipped a wake').length;
  k.agent.wake({ kind: 'plugin', plugin: 'tides', text: 'Low tide in 30 minutes.' }); // the hour's one wake
  await idleAtOnce(k);
  const spent = k.requests.length;
  await end(k);
  await idleAtOnce(k);
  assert.equal(k.requests.length, spent, 'her add-on was dropped');
  assert.deepEqual(reminders(k.notices), [SAID], "annai's line was said");
  // An hour on, the add-on is admitted and wakes her; it took the slot, so the next wake is the one skipped, with its card.
  await new Promise((r) => setTimeout(r, 61 * 60_000));
  k.agent.wake(addOn());
  await idleAtOnce(k);
  assert.equal(k.requests.length, spent + 1, 'her add-on woke her');
  k.agent.wake({ kind: 'plugin', plugin: 'tides', text: 'Low tide now.' });
  await idleAtOnce(k);
  assert.equal(k.requests.length, spent + 1, 'the next wake was dropped');
  await until(() => skipped() > 0); // a card is made a few ticks after the wake is dropped
  await new Promise((r) => setTimeout(r, 1000)); // the clock's: past any card the first drop (the add-on's) would have made as well
  assert.equal(skipped(), 1, "one card, for the wake that is not fleeting: none for the add-on that was dropped");
});

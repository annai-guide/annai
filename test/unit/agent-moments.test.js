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
import { Live } from '../../src/core/live/live.js';
import { ManualClock } from '../../src/core/live/clock.js';
import { Agent } from '../../src/core/agent/loop.js';
import { Transcript } from '../../src/core/agent/transcript.js';
import { record } from '../../src/core/agent/log.js';
import { NETWORK_RETRIES } from '../../src/core/llm/fallback.js';
import { fakeSensors, at, iso, off, LA, NEPENTHE } from './live-kit.js';

const IDEA = 'The harbour lookout is a few minutes up the road, worth a stop before Gull Point.';
const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const speaks = { toolCalls: [{ name: 'speak', input: { text: IDEA } }, { name: 'sleep', input: {} }] };
const KOE = { koe: { type: [asleep] } };
const ALL = /** @type {[string, any][]} */ ([['', {}], [' (Koe and Kokoro, Koe on a chat model)', KOE], [' (two halves, Kokoro alone)', { halves: true }]]);
const REASON = 'Plan: the planned time of "Supper at the pier" (21:00–22:30) is over, and the user is there; nothing more is on the plan. annai itself has told them what is next and when: don\'t say it again unless they ask. The on-the-day skill says what you may add.';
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
    // Its reminder was shown at once, so the held wake says so: she doesn't say the tea again (the `shown` marker admit's held copy carries when the wake had reminders; #keepIn and #takeQueued set it elsewhere).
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

const LUNCH = 'Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is there; next on the plan: "Gull Point" (14:30), 14.2 km away in a straight line, about 24 min by car, to leave by 14:06: about 62 min free before then. annai itself has told them what is next and when: don\'t say it again unless they ask. The on-the-day skill says what you may add.';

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
      assert.deepEqual(spoken.map((/** @type {any} */ e) => e.data.text), talks ? ['The harbour lookout is a few minutes up the road, worth a stop.'] : [], 'her words');
      assert.equal(k.said.join(' ').split(LUNCH_SAID).length, 2, "annai's voice said the line once");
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

// The two places her add-on can be when the user opens another conversation, each taken: queued behind the running turn (after the wait, `admit` has settled and `enqueue` queued
// it), and straight after it came in (no wait: `admit` is still pending, so it lands in #keepFor once it settles). Both end in #keepIn's let-go.
for (const waited of [true, false]) {
  test(`her add-on that comes while her turn is running is let go when the user opens another conversation, ${waited ? 'after it waited behind the turn' : 'straight after it came in, its admission still pending'}: nothing of it is written into the trip or answered when the trip opens again (plan ahead, part 2, §3.2)`, async () => {
    /** @type {(v?: unknown) => void} */
    let release = () => {};
    const held = new Promise((r) => { release = r; });
    let calls = 0;
    const k = await agentKit([[asleep, asleep, asleep]], { hold: async () => { if (++calls === 1) await held; } });
    const other = await createTrip(k.ws, { title: 'Elsewhere' });
    k.agent.send('Is the chowder good here?'); // her turn is running (its model call is held)
    await until(() => calls === 1);
    await end(k); // annai's line, then her add-on comes in: queued behind the turn once admitted (after the wait), or still pending (no wait)
    if (waited) await new Promise((r) => setTimeout(r, 30));
    const opened = k.agent.open(other);
    release();
    await opened;
    await idleAtOnce(k);
    await k.agent.open(k.trip);
    await idleAtOnce(k);
    assert.deepEqual((await wokeIn(k, k.trip)).filter((x) => x.includes('planned time of')), [], 'not written into the trip');
    assert.ok(k.requests.every((/** @type {any} */ r) => !JSON.stringify(r).includes('planned time of')), 'not answered when the trip opens again');
  });
}

// A page that dies in her turn on the add-on (iOS closes it in the background, a crash) leaves its records, the wake's with `fleeting`: the next open takes none of
// it up, however the turn was cut, so no restart turn says an idea hours late. Any other trigger's turn is taken up, as ever ("You haven't answered this yet", "annai
// restarted in the middle of your turn", "annai restarted while you were working").
const DIES = ['in her first model call', 'in her next model call, a call of hers back', 'while a call of hers runs'];
for (const dies of DIES) {
  for (const fleeting of [true, false]) {
    test(`the page dies ${dies}, on ${fleeting ? 'her add-on: its record says fleeting, and the next open takes nothing up' : "a watch's wake: the next open takes it up, as ever"} (plan ahead, part 2, §3.2)`, async (t) => {
      useClock(t);
      // Every try of her model call fails as the page goes (the call retries a network failure); the next page's model would answer.
      const killed = Array(1 + NETWORK_RETRIES.length).fill({ delayMs: 30, error: 'network', message: 'Load failed' });
      const first = dies === DIES[1] ? [{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }] : dies === DIES[2] ? [{ toolCalls: [{ name: 'linger', input: {} }] }] : [];
      const k = await agentKit([[...first, ...(dies === DIES[2] ? [] : killed), speaks]]);
      let lingering = false;
      k.agent.addLoopTools([{ name: 'linger', pluginId: 'core', group: 'Time', description: 'Wait.', input: { type: 'object' }, run: () => { lingering = true; return new Promise(() => {}); } }]);
      await idleAtOnce(k);
      k.agent.wake(fleeting ? addOn() : { kind: 'trigger', text: 'Your watch fired: tea.', fallbacks: [] });
      if (dies === DIES[2]) await until(() => lingering); // the page dies here: this one writes nothing more
      else {
        await until(() => k.requests.length === 1 + first.length);
        k.agent.leaving();
        await idleAtOnce(k);
      }
      const [kept] = await k.events(['wake']);
      assert.deepEqual(kept.data.reasons.map((/** @type {any} */ r) => [r.kind, r.fleeting]), [['trigger', fleeting || undefined]], 'the record says what the wake was');
      const asked = k.requests.length;
      k.llm.bench.clear('m-0'); // a new page starts with no model benched
      const next = new Agent({ store: k.store, ws: k.ws, llm: k.llm, registry: k.registry, timeZone: () => 'UTC', secondMs: 10 });
      await next.open(k.trip);
      await idleAtOnce({ agent: next });
      const restarts = (await k.events(['wake'])).flatMap((/** @type {any} */ e) => e.data.reasons).filter((/** @type {any} */ r) => r.kind === 'restart');
      assert.equal(restarts.length, fleeting ? 0 : 1);
      assert.equal(k.requests.length, asked + (fleeting ? 0 : 1), fleeting ? 'nobody woken for it' : 'her restart turn');
    });
  }
}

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

// One rule for annai's own line, said as written (`asWritten`, loop.js): the door (Halves.remind) and the sound gate (Agent.remind) ask the same predicate, so an end's line
// with voice on and sound not unlocked is what a piece is: the card alone, no aloud in its entry, told to a session as shown.
test("sound not unlocked (no tap in annai since it started): an item's end is the card alone, as a piece is: not said, now or after the tap, and its entry has no aloud; any other reminder keeps today's rule (plan ahead, part 2, §3.4)", async () => {
  const k = await agentKit([[asleep]], { voice: {} });
  assert.equal(k.voice.unlocked, false);
  assert.equal(await k.agent.remind([LINE], k.trip, { aloud: true }), false, 'not said');
  await idleAtOnce(k);
  assert.deepEqual(reminders(k.notices), [SAID], 'its card');
  assert.deepEqual(k.said, [], 'nothing said');
  await k.voice.unlock(); // the tap that unlocks sound says nothing of a line that came before it
  await idleAtOnce(k);
  assert.deepEqual(k.said, [], 'nor after the tap');
  assert.equal((await k.events(['reminder']))[0].data.aloud, undefined, 'no aloud: her transcript says it was shown, not said');
  await k.agent.remind([{ watch: 'w', text: 'Tea time.' }], k.trip); // another reminder is said with voice on, as today
  assert.equal((await k.events(['reminder'])).at(-1).data.aloud, true);
});

test("Koe · Realtime, a session open with sound not unlocked: an item's end is shown on its card alone, and the session is told it was shown, not said (plan ahead, part 2, §3.4)", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.3) }], { server: { onText: { match: /as its own line at the end of/, turn: { tool: { name: 'already_told', args: {} } } } } });
  try {
    const cards = raw(k);
    assert.equal(k.voice.unlocked, false);
    k.agent.send('Hi');
    await soon(async () => k.agent.live.state === 'open');
    await idleAtOnce(k);
    assert.equal(k.agent.live.voiced, false, 'a session with sound locked is not voiced');
    await k.agent.remind([LUNCH_LINE], k.trip, { aloud: true });
    await soon(async () => texts(k).some((x) => /annai has just shown this to the user itself, on a card, as its own line at the end of \\"Lunch at Cliffside Diner\\": \\"Lunch at Cliffside Diner: its planned time is over\..*It is shown: call already_told and say nothing more/.test(x)));
    assert.ok(texts(k).every((x) => !/just said this to the user/.test(x)), 'never told as said');
    assert.deepEqual(reminders(cards), [LUNCH_SAID], 'its card, once');
    assert.deepEqual(k.said, [], "annai's voice said nothing");
    assert.equal((await k.events(['reminder']))[0].data.aloud, undefined);
  } finally {
    await k.done();
  }
});

/** The text turns of a session that carry these words. @param {any} k @param {string} words */
const given = (k, words) => texts(k).filter((x) => x.includes(words)).length;
/**
 * Her answer is playing in real time, a moment in, and returns its stream: the last one made, annai's own lines (a reminder said before it) having made theirs earlier.
 * Her answers here are 30 s of tone, long beside the steps that follow even on a starved CPU: a test ends the session (done, a close) long before they would. Each test
 * gives the answer it waits on that length (the through-#deliver test, whose session's first turn is the GPS-on wake's, gives the second). @param {any} k
 */
const sounding = async (k) => {
  await until(() => k.agent.live.view.name === 'speaking', 30_000);
  await new Promise((r) => setTimeout(r, 400)); // some of her sound has played, so the provider has a position to be told
  assert.equal(k.agent.live.view.name, 'speaking', 'she is saying it');
  return k.platform.streams.at(-1);
};
/** Everything settled, twice: a close's hand-on is a route, and the turn it starts. @param {any} k */
const quiet = async (k) => {
  for (let i = 0; i < 2; i++) {
    await new Promise((r) => setTimeout(r, 30));
    await idleAtOnce(k);
  }
};

test("her add-on went into a voiced session and the page goes away while her idea sounds: it is let go with that session, so the next one, once the page is back, isn't given it again (plan ahead, part 2, §3.2)", async () => {
  const k = await liveKit([{ said: IDEA, audio: tone(30) }, { said: IDEA, audio: tone(0.5) }], { pace: 1 });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await k.agent.wake(addOn({ text: LUNCH, titles: ['Lunch at Cliffside Diner'] }));
    await soon(async () => given(k, 'planned time of') === 1);
    await sounding(k);
    k.agent.hush('away'); // the phone is locked
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    k.platform.streamSpeed = 20;
    k.agent.shown(); // unlocked: the page is back in view
    await quiet(k);
    assert.equal(given(k, 'planned time of'), 1, 'the add-on went in once');
    assert.equal(k.server.connections().length, 1, 'no second session was opened for it');
  } finally {
    await k.done();
  }
});

test("her add-on waiting behind her answer when the traveller taps to stop her is let go, while any other wake waiting there is kept for the next session (plan ahead, part 2, §3.2)", async () => {
  const MUSEUM = { kind: 'trigger', text: 'Your watch fired: the museum opens at ten.', fallbacks: [] };
  const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(30) }, { said: IDEA, audio: tone(0.5) }, { said: IDEA, audio: tone(0.5) }], { pace: 1 });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await sounding(k);
    k.agent.wake(addOn({ text: LUNCH, titles: ['Lunch at Cliffside Diner'] })); // both wait for her line to end
    k.agent.wake(MUSEUM);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(given(k, 'planned time of') + given(k, 'the museum opens'), 0, 'both wait');
    k.agent.live.close('tap');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    k.platform.streamSpeed = 20;
    k.agent.send('And the museum?'); // the next session
    await soon(async () => given(k, 'the museum opens') === 1);
    await quiet(k);
    assert.equal(given(k, 'planned time of'), 0, "her add-on isn't given to it");
  } finally {
    await k.done();
  }
});

test("Koe · Realtime: quiet hours hold her watch's wake and its reminder is shown at once; at their end the session's line for the held wake says annai showed it, as Shiori's does, so Koe doesn't say it again (plan ahead, part 2, §3.4: one composition of the note)", async () => {
  let now = Date.parse('2026-11-27T00:59:59Z'); // a second before quiet hours end: the held wake waits its floor of a second
  const k = await liveKit([{ tool: { name: 'sleep', args: {} } }], { agent: { now: () => now } });
  try {
    const cards = raw(k);
    await k.voice.unlock();
    await updateAppSettings(k.ws, { shiori: { budgets: { quietHours: { from: '00:00', to: '01:00' } } } });
    k.agent.wake({ kind: 'trigger', text: 'Your watch fired: tea.', fallbacks: [{ watch: 'w1', text: 'Tea.' }] });
    await soon(async () => reminders(cards).length === 1);
    assert.deepEqual(reminders(cards), ['Tea.'], 'its reminder, at once');
    assert.deepEqual(texts(k), [], 'nobody woken in quiet hours');
    now = Date.parse('2026-11-27T01:00:05Z');
    await soon(async () => texts(k).length === 1, 10_000);
    assert.deepEqual(texts(k), ['[annai] "Your watch fired: tea. (annai has already shown the user its reminder.)"']);
    assert.deepEqual(reminders(cards), ['Tea.'], 'shown once');
  } finally {
    await k.done();
  }
});

test("through live mode's own hand-on (#deliver): an item's end under a voiced session whose answer is sounding cuts her turn, is said by annai's voice and recorded aloud, and the session is told it was said, then her add-on goes in (plan ahead, part 2, §3.4, Q-BK 6)", async () => {
  // The stand-in's turns go one to a request: the GPS-on wake `live.setLive(true)` sends takes the first, her answer to the typed line the second (30 s of tone, so the end cuts it
  // with the whole of it still to play, not a 0.5 s one with about 100 ms to spare), and her add-on the third. The told text takes `onText`'s turn, which counts none.
  const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(30) }, { said: LIGHTHOUSE, audio: tone(30) }, { said: IDEA, audio: tone(0.5) }], { pace: 1, server: { onText: { match: /as its own line at the end of/, turn: { tool: { name: 'already_told', args: {} } } } } });
  const clock = new ManualClock(at('08:30'));
  const live = new Live({ store: k.store, ws: k.ws, registry: k.registry, agent: k.agent, clock, timeZone: () => LA });
  const sensors = fakeSensors(k.registry);
  try {
    const cards = raw(k);
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    const CLIFF = off(NEPENTHE, 0, -40_000);
    await k.ws.write(k.trip, '/plan/lunch.json', { id: 'lunch', title: 'Lunch at Cliffside Diner', fixed: true, start: { at: iso('12:00'), tz: LA }, end: { at: iso('13:00'), tz: LA }, place: { name: 'Cliffside Diner', ...CLIFF } }, { author: 'user' });
    await live.start();
    await live.setLive(true);
    await live.settled();
    for (let t = at('11:58'); t <= at('12:59'); t += 60_000) { // they are at the diner, and have been
      await clock.advanceTo(t, () => live.settled());
      sensors.fix({ ...CLIFF, accuracy: 8, speed: 0 });
      await live.settled();
    }
    k.agent.send('Tell me about the lighthouse');
    const hers = await sounding(k);
    const ended = async () => (await k.events(['reminder'])).filter((/** @type {any} */ e) => e.data.watch === 'plan:lunch:ended');
    assert.deepEqual(await ended(), [], 'not yet');
    await clock.advanceTo(at('13:00'), () => live.settled()); // the look at its end: the fix of 12:59 is fresh and inside
    await soon(async () => (await ended()).length === 1);
    const LINE_NOW = 'Lunch at Cliffside Diner: its planned time is over. Nothing more is on the itinerary.';
    assert.ok(hers.stopped, 'her voice stopped');
    await soon(async () => k.said.join(' ').includes(LINE_NOW)); // annai's voice says it
    assert.equal((await ended())[0].data.aloud, true, 'recorded as said');
    await soon(async () => texts(k).some((x) => /annai has just said this to the user itself, as its own line at the end of \\"Lunch at Cliffside Diner\\"/.test(x)));
    assert.deepEqual(reminders(cards).filter((x) => x === LINE_NOW), [LINE_NOW], 'one card');
    await soon(async () => given(k, 'planned time of') === 1); // her add-on, after the line
  } finally {
    live.dispose();
    await k.done();
  }
});

/** The page out of view, or back, as the browser says it. @param {boolean} on */
const hidden = (on) => {
  if (on) /** @type {any} */ (globalThis).document = { visibilityState: 'hidden' };
  else delete (/** @type {any} */ (globalThis).document);
};

test("Koe · Realtime: her add-on that reaches Halves' route once the page is out of view (the phone locked as the end fired) is let go there, before Kokoro or a session has it: back in view, nothing of it goes in; a watch's wake with nothing owed that came the same way goes in, as before (plan ahead, part 2, §3.2)", async () => {
  const MUSEUM = { kind: 'trigger', text: 'Your watch fired: the museum opens at ten.', fallbacks: [] };
  const k = await liveKit([{ said: 'The museum opens at ten.', audio: tone(0.5) }]);
  try {
    await k.voice.unlock();
    const before = k.requests.length;
    hidden(true);
    k.agent.hush('away'); // the app, on visibilitychange to hidden
    await k.agent.wake(addOn({ text: LUNCH, titles: ['Lunch at Cliffside Diner'] }));
    await k.agent.wake(MUSEUM);
    await quiet(k);
    assert.equal(k.server.connections().length, 0, 'no session while out of view');
    hidden(false);
    k.agent.shown(); // the app, on visibilitychange to visible
    await soon(async () => given(k, 'the museum opens') === 1);
    await quiet(k);
    assert.equal(given(k, 'planned time of'), 0, 'her add-on never goes in');
    assert.ok(k.requests.slice(before).every((/** @type {any} */ r) => !JSON.stringify(r).includes('planned time of')), 'nor is Kokoro woken for it');
  } finally {
    hidden(false);
    await k.done();
  }
});

test("quiet hours: a reminder annai shows itself is read back to her as come due in quiet hours (she was reachable, and held), not as one she couldn't be reached for; an entry from before the field reads as before (spec §11.3)", async (t) => {
  useClock(t);
  const k = await agentKit([[asleep]]);
  await idleAtOnce(k);
  const hh = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(11, 16);
  await updateAppSettings(k.ws, { shiori: { budgets: { quietHours: { from: hh(Date.now() - 3_600_000), to: hh(Date.now() + 3_600_000) } } } });
  k.agent.wake({ kind: 'trigger', text: 'Your watch fired: tea.', fallbacks: [{ watch: 'w1', text: 'Tea.' }] });
  await idleAtOnce(k);
  assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => [e.data.text, e.data.quietHours]), [['Tea.', true]]);
  await record(k.store, k.trip, { type: 'reminder', actor: 'system', data: { watch: 'w2', text: 'Scones.' } }); // as a release before the field wrote one
  const lines = (await Transcript.load(k.store, k.trip)).messages.flatMap((m) => m.parts).flatMap((p) => (p.type === 'text' && p.text.startsWith('[annai] Shown') ? [p.text] : []));
  assert.deepEqual(lines, ["[annai] Shown by annai itself, since it came due in the user's quiet hours, when annai doesn't wake you: \"Tea.\"", '[annai] Shown by annai itself, since you couldn\'t be reached: "Scones."']);
});

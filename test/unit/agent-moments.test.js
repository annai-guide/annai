// Plan ahead, part 2: an item's end in the agent and both halves (docs/superpowers/specs/2026-11-30-plan-ahead-2-moments-design.md, §3.2, §3.4, §4), as live mode
// hands it on (the design check's option 2): annai's own line first (remind), then, with time to fill, her wake to add to it: a trigger with no fallbacks, so
// nothing is owed and her turn may speak or sleep, and fleeting: it comes now or never, to Kokoro alone (one Shiori, or Kokoro, whose note Koe says), only with annai
// in front and nothing in its way, and a turn of it alone that the user hasn't joined is let go when the page goes out of view (§3.2). Made-up places. The two calls
// are built by hand here (`end`), as live.js #deliver makes them: what #deliver hands on, and when, is pinned in live-moments.test.js; this file pins what the agent
// and the halves do with it.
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
import { dueWords } from '../../src/core/time.js';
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
/** Her idea as it reaches Koe from Kokoro: in her note's form (blocks.js), not as a line of anyone else's. */
const NOTE = new RegExp(`<from_kokoro id=[^>]*>${IDEA.replaceAll('.', '\\.')}</from_kokoro>`);
/** Kokoro, who passes her idea on to Koe for an add-on (with two halves the idea is her note), and sleeps for anything else. */
const KOKORO_TELLS = [{ rules: [{ match: 'planned time of', reply: { toolCalls: [{ name: 'tell_koe', input: { text: IDEA } }, { name: 'sleep', input: {} }] } }, { match: '.', reply: asleep }] }];
/** A watch's wake with nothing owed: the guard beside her add-on, which every way below takes up as ever. */
const WATCH = { kind: 'trigger', text: 'Your watch fired: tea.', fallbacks: [] };
/** Her question, which waits on the user. */
const ASKS = { toolCalls: [{ name: 'ask', input: { question: 'Shall I find you the way to the lookout?', options: ['Yes', 'No'] } }] };
/** Every try of her model call fails as the page goes (the call retries a network failure); the next page's model would answer. */
const KILLED = Array(1 + NETWORK_RETRIES.length).fill({ delayMs: 30, error: 'network', message: 'Load failed' });
/** A tool of hers that runs until released (a search under way). @param {any} k */
const slowTool = (k) => {
  const s = { running: false, release: () => {} };
  k.agent.addLoopTools([{ name: 'slow', pluginId: 'core', group: 'Time', description: 'Wait.', input: { type: 'object' }, run: () => new Promise((r) => { s.running = true; s.release = () => r('Done.'); }) }]);
  return s;
};
const SLOW = { toolCalls: [{ name: 'slow', input: {} }] };
/** Counts the wakes that reach an agent's `enqueue` from now on, their budgets read: queued there, or let go (now or never). @param {any} a an Agent */
const reaching = (a) => {
  const seen = { n: 0 };
  const enqueue = a.enqueue.bind(a);
  a.enqueue = (/** @type {any} */ w) => {
    seen.n++;
    return enqueue(w);
  };
  return seen;
};
/** A model call of hers held until released: the n-th from now (agentKit's hold). @param {number} n */
const holding = (n) => {
  const h = { calls: 0, release: () => {}, hold: async () => {} };
  const held = new Promise((r) => { h.release = () => r(undefined); });
  h.hold = async () => { if (++h.calls === n) await held; };
  return h;
};
/** The page dies (leaving, as her call fails), and a new page opens the trip; the restart wakes in its log. @param {any} k */
const reopened = async (k) => {
  k.agent.leaving();
  await idleAtOnce(k);
  k.llm.bench.clear('m-0'); // a new page starts with no model benched
  const next = new Agent({ store: k.store, ws: k.ws, llm: k.llm, registry: k.registry, timeZone: () => 'UTC', secondMs: 10 });
  await next.open(k.trip);
  await idleAtOnce({ agent: next });
  return (await k.events(['wake'])).flatMap((/** @type {any} */ e) => e.data.reasons).filter((/** @type {any} */ r) => r.kind === 'restart').length;
};
/** The page out of view, or back, as the browser says it. @param {boolean} on */
const hidden = (on) => {
  if (on) /** @type {any} */ (globalThis).document = { visibilityState: 'hidden' };
  else delete (/** @type {any} */ (globalThis).document);
};
/** The `error` entries' kinds. @param {any} k */
const errors = async (k) => (await k.events(['error'])).map((/** @type {any} */ e) => e.data.kind);
/** What she said. @param {any} k */
const spoke = async (k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
/** The text turns of a session that carry these words. @param {any} k @param {string} words */
const given = (k, words) => texts(k).filter((x) => x.includes(words)).length;
/** Everything settled, twice: a close's hand-on is a route, and the turn it starts. @param {any} k */
const quiet = async (k) => {
  for (let i = 0; i < 2; i++) {
    await new Promise((r) => setTimeout(r, 30));
    await idleAtOnce(k);
  }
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

test("Koe · Chat, in view: her add-on is Kokoro's alone (now or never): she is woken on its words with no reminders to leave to Koe, Koe makes no turn on it, and Koe gets her idea as her note (plan ahead, part 2, §3.2)", async () => {
  const k = await agentKit(KOKORO_TELLS, KOE);
  await idleAtOnce(k);
  await end(k);
  await idleAtOnce(k);
  await idleAtOnce(k);
  const [kokoro] = k.sent['model-0'] ?? [];
  assert.ok(kokoro, 'Kokoro was woken');
  assert.ok(String(kokoro.tail).includes(`woke for: ${REASON}`), kokoro.tail);
  assert.doesNotMatch(String(kokoro.tail), /Koe is saying these reminders/);
  const koe = Object.entries(k.sent).filter(([id]) => id !== 'model-0').flatMap(([, r]) => r);
  assert.ok(koe.length > 0 && koe.every((/** @type {any} */ r) => !JSON.stringify(r).includes('planned time of')), 'Koe makes no turn on it');
  assert.ok(koe.some((/** @type {any} */ r) => NOTE.test(JSON.stringify(r))), 'Koe gets her idea, as her note');
});

const LUNCH = 'Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is there; next on the plan: "Gull Point" (14:30), 14.2 km away in a straight line, about 24 min by car, to leave by 14:06: about 62 min free before then. annai itself has told them what is next and when: don\'t say it again unless they ask. The on-the-day skill says what you may add.';

for (const talks of [true, false]) {
  test(`Koe · Realtime, in view, no session open when the line comes: the lunch's line, then her add-on is Kokoro's alone and opens no session; ${talks ? 'her note opens one, which says her idea once' : 'she sleeps, and none opens'}; the line is not told to a session or said a second time (plan ahead, part 2, §3.2, §4)`, async () => {
    const h = holding(1);
    const k = await liveKit([{ said: IDEA, audio: tone() }], { ...(talks ? { kokoro: KOKORO_TELLS } : {}), hold: h.hold });
    try {
      await k.voice.unlock();
      const cards = raw(k);
      await end(k, { text: LUNCH, titles: ['Lunch at Cliffside Diner'] }, LUNCH_LINE);
      await until(() => h.calls === 1);
      await new Promise((r) => setTimeout(r, 50)); // a route that would open a session for it has run
      assert.equal(k.server.connections().length, 0, 'no session for her add-on while Kokoro works');
      h.release();
      if (talks) await soon(async () => (await k.events(['out.speak'])).length === 1);
      await quiet(k);
      assert.equal(k.server.connections().length, talks ? 1 : 0, talks ? "one, for Kokoro's note" : 'none');
      assert.equal(given(k, 'planned time of'), 0, 'her add-on is never given to a session');
      assert.equal(given(k, 'its planned time is over'), 0, 'the line is not told to a session');
      assert.equal(given(k, IDEA), talks ? 1 : 0, 'her note, once');
      assert.equal(texts(k).filter((x) => NOTE.test(x)).length, talks ? 1 : 0, "in her note's form");
      const spoken = await k.events(['out.speak']);
      assert.deepEqual(spoken.map((/** @type {any} */ e) => [e.data.text, e.data.voice, e.data.live, e.data.half]), talks ? [[IDEA, true, true, 'koe']] : [], 'her idea, said once');
      assert.deepEqual(reminders(cards), [LUNCH_SAID]);
      assert.deepEqual(await entries(k), [[LUNCH_LINE.text, 'ended', false]], 'no second line, on a card or aloud');
      assert.equal(k.said.join(' ').split(LUNCH_SAID).length, 2, "annai's voice said the line once");
    } finally {
      h.release();
      await k.done();
    }
  });
}

const LIGHTHOUSE = 'The lighthouse on the point was built in eighteen seventy, and its keeper lived there with his family for forty years.';
/** What the told text about an end's line is, as it reaches the session (its quotes escaped once more by the wrapping). */
const END_TOLD = /annai has just said this to the user itself, as its own line at the end of \\"Lunch at Cliffside Diner\\": \\"Lunch at Cliffside Diner: its planned time is over\./;

test("Koe · Realtime, a session open and voiced with her turn sounding at the end: annai's line cuts her turn at once, is said by annai's voice (no card alone) and told to the session as a piece's is; her add-on is Kokoro's, whose note goes in after it; the line is said, shown and told once (plan ahead, part 2, §3.4, Q-BK 6)", async () => {
  const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(6) }, { said: IDEA, audio: tone(0.5) }], { pace: 1, kokoro: KOKORO_TELLS, server: { onText: { match: /as its own line at the end of/, turn: { tool: { name: 'already_told', args: {} } } } } });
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
    await until(() => k.voice.speaker.speaking, 2000);
    assert.ok(k.platform.streams[0].stopped, "her voice stopped as annai's began");
    assert.equal(cuts.length, 1, 'the provider is told where her voice stopped');
    await done;
    await soon(async () => texts(k).some((x) => END_TOLD.test(x)), 2000);
    await until(() => k.said.join(' ').includes(LUNCH_SAID)); // annai's voice says it, whole
    // Her add-on, after it, with Kokoro free (busy, it would be let go: now or never).
    await idleAtOnce({ agent: k.agent.kokoro });
    await k.agent.wake(addOn({ text: LUNCH, titles: ['Lunch at Cliffside Diner'] }));
    await soon(async () => texts(k).some((x) => x.includes(IDEA)));
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await idleAtOnce(k);
    const sent = texts(k);
    assert.equal(sent.filter((x) => END_TOLD.test(x)).length, 1, 'told once');
    assert.ok(sent.findIndex((x) => END_TOLD.test(x)) < sent.findIndex((x) => x.includes(IDEA)), "the line first, then Kokoro's note");
    assert.equal(given(k, 'planned time of'), 0, 'her add-on is never given to the session');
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

// Her add-on coming while her turn runs, then the user opens another conversation: admitted before the open, `enqueue` lets it go (she is busy: now or never); its
// admission still pending at the open, it lands in #keepFor once that settles, and #keepIn lets it go. These pin the outcome (were it queued, the open would let it
// go too: #keepIn); enqueue's drop is pinned by the busy tests below.
for (const waited of [true, false]) {
  test(`her add-on that comes while her turn is running, the user opening another conversation ${waited ? 'after its admission' : 'with its admission still pending'}: let go, nothing of it written into the trip or answered when the trip opens again (plan ahead, part 2, §3.2)`, async () => {
    /** @type {(v?: unknown) => void} */
    let release = () => {};
    const held = new Promise((r) => { release = r; });
    let calls = 0;
    const k = await agentKit([[asleep, asleep, asleep]], { hold: async () => { if (++calls === 1) await held; } });
    const other = await createTrip(k.ws, { title: 'Elsewhere' });
    k.agent.send('Is the chowder good here?'); // her turn is running (its model call is held)
    await until(() => calls === 1);
    const reached = reaching(k.agent);
    await end(k); // annai's line, then her add-on comes in: admitted and let go at enqueue (waited), or its admission still pending
    if (waited) await until(() => reached.n === 1);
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

// The turn of her add-on becomes the user's too once they answer, type or speak in it (loop.js #userIn, Transcript.fleeting's clear rule): a cut takes it up, as
// any such turn's. Each with a watch's wake as guard.
for (const add of [true, false]) {
  for (const how of ['the page dies in her next model call', 'they open another conversation and come back']) {
    test(`${add ? 'her add-on' : "a watch's wake"} asks, the user taps an answer, and ${how}: the turn is theirs too, so it is taken up${how.startsWith('they') ? ', with the paused line and its toast' : ''} (plan ahead, part 2, §3.2)`, async (t) => {
      useClock(t);
      const dies = how.startsWith('the page');
      const k = await agentKit([[ASKS, ...(dies ? KILLED : [SLOW]), speaks, asleep]]);
      const slow = slowTool(k);
      await idleAtOnce(k);
      k.agent.wake(add ? addOn() : WATCH);
      await until(() => k.agent.pendingId !== null);
      k.agent.answer(/** @type {string} */ (k.agent.pendingId), 'Yes');
      if (dies) {
        await until(() => k.requests.length === 2);
        assert.equal(await reopened(k), 1, 'her restart turn');
        return;
      }
      await until(() => slow.running);
      const A = k.trip;
      await k.agent.open(await createTrip(k.ws, { title: 'Elsewhere' }));
      await idleAtOnce(k);
      assert.equal((await k.events(['paused'])).length, 1, 'the paused line');
      assert.equal(k.notices.filter((/** @type {any} */ n) => n.toast).length, 1, 'its toast');
      const before = k.requests.length;
      await k.agent.open(A);
      await idleAtOnce(k);
      assert.equal((await k.events(['wake'])).flatMap((/** @type {any} */ e) => e.data.reasons).filter((/** @type {any} */ r) => r.kind === 'restart').length, 1, 'taken up');
      assert.equal(k.requests.length, before + 1);
    });
  }
}

// What comes while her add-on's first call runs, then the page dies in her next one: a typed line or a watch's wake joins her turn, which no longer owes her add-on
// alone, so it is taken up (the watch's wake needs Transcript.fleeting's clear in the unanswered setter; the typed line is kept by either clear, so it fails only
// with both gone; the user-line clear alone is pinned by the answer tests above); a second add-on is let go as she is busy (now or never), so nothing of it is
// written or taken up.
for (const [what, follow, restarts] of /** @type {[string, (k: any) => unknown, number][]} */ ([
  ['a line the user types', (k) => k.agent.send('Is the lookout open now?'), 1],
  ["a watch's wake", (k) => k.agent.wake(WATCH), 1],
  ['a second add-on', (k) => k.agent.wake(addOn({ text: 'Plan: a second end, with time to fill.' })), 0],
])) {
  test(`${what} while her add-on's call runs, then the page dies in her next call: ${restarts ? 'it joined her turn, so the next open takes it up' : 'let go as she is busy, so nothing of it is written or taken up'} (plan ahead, part 2, §3.2)`, async (t) => {
    useClock(t);
    const k = await agentKit([[SLOW, ...KILLED, speaks]]);
    const slow = slowTool(k);
    await idleAtOnce(k);
    k.agent.wake(addOn());
    await until(() => slow.running);
    const reached = reaching(k.agent);
    follow(k);
    await until(() => reached.n === (what.endsWith('types') ? 0 : 1)); // its budgets read: queued, or let go (a typed line is queued at once, past them)
    slow.release();
    await until(() => k.requests.length === 2);
    assert.equal(await reopened(k), restarts);
    assert.deepEqual((await woke(k)).filter((x) => x.includes('a second end')), [], 'no second add-on written');
  });
}

test("her add-on that comes while she is busy with the user's turn is let go (now or never): no record of it, and neither her turn's next request nor its restart after the page dies carries it; a watch's wake that came with it joins the turn, as ever (plan ahead, part 2, §3.2)", async (t) => {
  useClock(t);
  const k = await agentKit([[SLOW, ...KILLED, speaks]]);
  const slow = slowTool(k);
  await idleAtOnce(k);
  k.agent.send('Is the chowder good here?');
  await until(() => slow.running);
  const reached = reaching(k.agent);
  await end(k);
  k.agent.wake(WATCH);
  await until(() => reached.n === 2); // their budgets read: her add-on let go, the watch's wake queued
  slow.release();
  await until(() => k.requests.length === 2);
  assert.equal(await reopened(k), 1, "the user's turn is taken up");
  assert.deepEqual((await woke(k)).filter((x) => x.includes('planned time of')), [], 'no record of it');
  assert.ok((await woke(k)).includes(WATCH.text), "the watch's wake joined");
  assert.ok(k.requests.every((/** @type {any} */ r) => !JSON.stringify(r).includes('planned time of')), 'no request carries it, the restart included');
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
    await soon(async () => (await k.events(['out.speak'])).length === 1); // her answer is in: a session busy with one is told of no line (told now or never)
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

test("Koe · Realtime: the page goes out of view while Kokoro's call on her add-on runs: her turn is cut and let go (`left`), so no note of hers reaches Koe, then or once the page is back, and no session opens for it (plan ahead, part 2, §3.2)", async () => {
  const h = holding(1);
  const k = await liveKit([{ said: IDEA, audio: tone(0.5) }], { kokoro: KOKORO_TELLS, hold: h.hold });
  try {
    await k.voice.unlock();
    await k.agent.wake(addOn({ text: LUNCH, titles: ['Lunch at Cliffside Diner'] }));
    await until(() => h.calls === 1);
    hidden(true);
    k.agent.hush('away'); // the app, on visibilitychange to hidden
    h.release();
    await quiet(k);
    hidden(false);
    k.agent.shown(); // the app, on visibilitychange to visible
    await quiet(k);
    assert.deepEqual(await errors(k), ['left'], 'her turn let go');
    assert.deepEqual(await k.events(['note']), [], 'no note of hers');
    assert.equal(k.server.connections().length, 0, 'no session');
    assert.equal(given(k, IDEA) + given(k, 'planned time of'), 0);
  } finally {
    hidden(false);
    h.release();
    await k.done();
  }
});

test("a watch's wake waiting behind her answer when the traveller taps to stop her is kept for the next session; her add-on that came with it is Kokoro's alone, so no session is given it (plan ahead, part 2, §3.2)", async () => {
  const MUSEUM = { kind: 'trigger', text: 'Your watch fired: the museum opens at ten.', fallbacks: [] };
  const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(30) }, { said: IDEA, audio: tone(0.5) }, { said: IDEA, audio: tone(0.5) }], { pace: 1 });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await sounding(k);
    await until(() => (k.sent['model-0'] ?? []).length > 0 && !k.agent.kokoro.busy, 30_000); // done with their line: an add-on that finds Kokoro at work is let go
    k.agent.wake(addOn({ text: LUNCH, titles: ['Lunch at Cliffside Diner'] })); // Kokoro's, never the session's
    k.agent.wake(MUSEUM); // waits for her line to end
    await soon(async () => (k.sent['model-0'] ?? []).some((/** @type {any} */ r) => JSON.stringify(r).includes('planned time of'))); // Kokoro has her add-on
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

test("through live mode's own hand-on (#deliver): an item's end under a voiced session whose answer is sounding cuts her turn, is said by annai's voice and recorded aloud, and the session is told it was said, then her add-on goes to Kokoro alone, never the session (plan ahead, part 2, §3.2, §3.4, Q-BK 6)", async () => {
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
    await idleAtOnce({ agent: k.agent.kokoro }); // Kokoro free at the end (busy, her add-on would be let go: now or never)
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
    await soon(async () => (k.sent['model-0'] ?? []).some((/** @type {any} */ r) => JSON.stringify(r).includes('planned time of'))); // her add-on, after the line: Kokoro's
    await quiet(k);
    assert.equal(given(k, 'planned time of'), 0, 'never the session');
  } finally {
    live.dispose();
    await k.done();
  }
});

/** Koe off (one Shiori), down, on a chat model, and live: the kits, Koe's state made so. @type {[string, () => Promise<any>][]} */
const WAYS = [
  ['Koe off (one Shiori)', async () => agentKit([[asleep]], { halves: true })],
  ['Koe down', async () => {
    const k = await agentKit([[asleep]], KOE);
    k.llm.bench.bench('m-koe', 60_000);
    await k.agent.split();
    return k;
  }],
  ['Koe · Chat', async () => agentKit([[asleep]], KOE)],
  ['Koe · Realtime', async () => liveKit([{ tool: { name: 'sleep', args: {} } }])],
];
for (const [way, kit] of WAYS) {
  test(`${way}: her add-on that reaches Halves' route once the page is out of view (the phone locked as the end fired) is let go there, before Kokoro, Koe or a session has it and before the hourly limit counts it: back in view, nothing of it goes in, and a watch's wake the limit allows wakes her (plan ahead, part 2, §3.2)`, async () => {
    const k = await kit();
    try {
      assert.equal(k.agent.koeState, { 'Koe off (one Shiori)': 'off', 'Koe down': 'down', 'Koe · Chat': 'text', 'Koe · Realtime': 'live' }[way]);
      await updateAppSettings(k.ws, { shiori: { budgets: { wakesPerHour: 1 } } });
      const before = k.requests.length;
      hidden(true);
      k.agent.hush('away'); // the app, on visibilitychange to hidden
      await k.agent.wake(addOn());
      await quiet(k);
      assert.equal(k.requests.length, before, 'nobody woken');
      assert.deepEqual(await woke(k), [], 'no wake record');
      assert.equal(k.server?.connections().length ?? 0, 0, 'no session');
      hidden(false);
      k.agent.shown(); // the app, on visibilitychange to visible
      await k.agent.wake(WATCH);
      await quiet(k);
      if (k.server) await soon(async () => given(k, 'Your watch fired') === 1);
      assert.ok(k.requests.some((/** @type {any} */ r) => JSON.stringify(r).includes('Your watch fired: tea.')), "the watch's wake woke her: the hour's one slot was free");
      assert.ok(k.requests.every((/** @type {any} */ r) => !JSON.stringify(r).includes('planned time of')), 'nothing of her add-on');
      if (k.server) assert.equal(given(k, 'planned time of'), 0);
    } finally {
      hidden(false);
      await (k.done?.() ?? Promise.resolve());
    }
  });
}

test("her add-on's turn fails as it sets up: it is no turn under way any more, so the page going out of view later cuts no reminder being said", async (t) => {
  useClock(t);
  const k = await agentKit([[speaks, asleep]], { voice: { playMs: 3000 } });
  const refresh = k.voice.refresh.bind(k.voice);
  let failed = 0;
  k.voice.refresh = async () => { failed++; throw new Error('The phone refused the read.'); };
  k.agent.wake(addOn());
  await until(() => failed > 0);
  await idleAtOnce(k);
  assert.deepEqual([k.agent.turning, k.agent.voicing], [false, false]);
  k.voice.refresh = refresh;
  void k.agent.remind([{ watch: 'train', text: 'Train at 10:40.' }], k.trip, { aloud: true });
  await until(() => k.voice.speaker.speaking);
  k.agent.away();
  await new Promise((r) => setTimeout(r, 500)); // a stop has faded out by now
  assert.equal(k.voice.speaker.speaking, true, 'she finishes what she is saying');
});

// One Shiori (Halves with Koe off, as the app runs her): the page going out of view (Halves.hush('away')) cuts a turn of her add-on alone that the user
// hasn't joined, and lets it go (`left`), as an open lets go of a turn annai started; one the user joined, or a wake joined, goes on.
test("one Shiori: the page goes out of view while her call on her add-on runs: the turn is cut and let go (`left`), nothing is said then or once it is back, and the next open takes nothing up (plan ahead, part 2, §3.2)", async () => {
  const h = holding(1);
  const k = await agentKit([[speaks, asleep]], { halves: true, hold: h.hold });
  try {
    await idleAtOnce(k);
    k.agent.wake(addOn());
    await until(() => h.calls === 1);
    hidden(true);
    k.agent.hush('away');
    h.release();
    await idleAtOnce(k);
    hidden(false);
    k.agent.shown();
    await idleAtOnce(k);
    assert.deepEqual(await errors(k), ['left']);
    assert.match((await k.events(['error']))[0].data.message, /out of view/);
    assert.deepEqual(await spoke(k), [], 'nothing said');
    assert.equal(await reopened(k), 0);
  } finally {
    hidden(false);
    h.release();
  }
});

test("one Shiori: her add-on's question waits on the user and the page goes out of view: let go, the question's result saying so in its own words, no paused line, nothing taken up (plan ahead, part 2, §3.2)", async () => {
  const k = await agentKit([[ASKS, asleep]], { halves: true });
  try {
    await idleAtOnce(k);
    k.agent.wake(addOn());
    await until(() => k.agent.kokoro.pendingId !== null);
    hidden(true);
    k.agent.hush('away');
    await idleAtOnce(k);
    const [asked] = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'ask');
    assert.equal(asked?.data.content, "Let go: annai went out of view before the user joined in; don't take it up unless they ask.");
    assert.deepEqual(await errors(k), ['left']);
    assert.deepEqual(await k.events(['paused']), []);
    assert.equal(await reopened(k), 0);
  } finally {
    hidden(false);
  }
});

for (const how of ['the user taps an answer to her question', "a watch's wake joins it"]) {
  test(`one Shiori: ${how} in her add-on's turn, then the page goes out of view: no longer her add-on alone, so the turn goes on (plan ahead, part 2, §3.2)`, async () => {
    const h = holding(2);
    const answers = how.startsWith('the user');
    const k = await agentKit([[answers ? ASKS : SLOW, speaks, asleep]], { halves: true, hold: h.hold });
    const slow = slowTool(k);
    try {
      await idleAtOnce(k);
      k.agent.wake(addOn());
      if (answers) {
        await until(() => k.agent.kokoro.pendingId !== null);
        k.agent.answer(/** @type {string} */ (k.agent.kokoro.pendingId), 'Yes');
      } else {
        await until(() => slow.running);
        const reached = reaching(k.agent.kokoro);
        k.agent.wake(WATCH);
        await until(() => reached.n === 1); // its route and budgets: queued
        slow.release();
      }
      await until(() => h.calls === 2);
      hidden(true);
      k.agent.hush('away');
      h.release();
      await idleAtOnce(k);
      assert.deepEqual(await spoke(k), [IDEA], 'she went on');
      assert.deepEqual(await errors(k), []);
    } finally {
      hidden(false);
      h.release();
    }
  });
}

test("the page being left (pagehide: leaving, then hush('away')) during her add-on's call: cut, with no `left` written (a page being left writes nothing of a cut), nothing said, and the next open takes nothing up (plan ahead, part 2, §3.2)", async () => {
  const h = holding(1);
  const k = await agentKit([[speaks, asleep]], { halves: true, hold: h.hold });
  try {
    await idleAtOnce(k);
    k.agent.wake(addOn());
    await until(() => h.calls === 1);
    k.agent.leaving();
    hidden(true);
    k.agent.hush('away');
    h.release();
    await idleAtOnce(k);
    assert.deepEqual(await errors(k), []);
    assert.deepEqual(await spoke(k), [], 'nothing said');
    assert.equal(await reopened(k), 0);
  } finally {
    hidden(false);
    h.release();
  }
});

// The user's own Stop, or Start fresh, during her add-on's call stops it as it stops any turn (`stopped`): not let go (`left`), as the page going out of view lets it go.
for (const how of ['the user stops her', 'Start fresh']) {
  test(`one Shiori: ${how} during her add-on's call: stopped as any turn is (\`stopped\`, not let go), nothing said, and the next open takes nothing up (plan ahead, part 2, §3.2)`, async () => {
    const h = holding(1);
    const k = await agentKit([[speaks, asleep]], { halves: true, hold: h.hold });
    try {
      await idleAtOnce(k);
      k.agent.wake(addOn());
      await until(() => h.calls === 1);
      const stopped = how === 'Start fresh' ? k.agent.startFresh() : k.agent.interrupt(); // interrupt: a tap on Shiori while she works
      h.release();
      await stopped;
      await idleAtOnce(k);
      assert.deepEqual(await errors(k), ['stopped']);
      assert.deepEqual(await spoke(k), [], 'nothing said');
      assert.equal(await reopened(k), 0);
    } finally {
      h.release();
    }
  });
}

test("one Shiori: her add-on that comes while Start fresh runs (stopping the user's turn) is let go, as anything in its way lets it go (now or never): no record of it, nothing said then or after (plan ahead, part 2, §3.2)", async () => {
  const h = holding(1);
  const k = await agentKit([[asleep, speaks, asleep]], { halves: true, hold: h.hold });
  try {
    await idleAtOnce(k);
    k.agent.send('Is the chowder good here?');
    await until(() => h.calls === 1);
    const fresh = k.agent.startFresh(); // stops her turn, and waits for its call to end
    const reached = reaching(k.agent.kokoro);
    k.agent.wake(addOn());
    await until(() => reached.n === 1);
    h.release();
    await fresh;
    await idleAtOnce(k);
    assert.deepEqual(await spoke(k), [], 'nothing said');
    assert.deepEqual((await woke(k)).filter((x) => x.includes('planned time of')), [], 'no record of it');
    assert.ok(k.requests.every((/** @type {any} */ r) => !JSON.stringify(r).includes('planned time of')), 'nobody woken for it');
  } finally {
    h.release();
  }
});

// Her add-on's mark ends with its turn (loop.js #turn's end): the page going out of view after that cuts nothing that runs next, as it cuts nothing at any other time.
test("one Shiori: the page goes out of view after her add-on's turn has ended, during Summarize now (as during warm housekeeping, the same summary): the summary is not cut (plan ahead, part 2, §3.2)", async () => {
  const say = (/** @type {number} */ i) => ({ toolCalls: [{ name: 'speak', input: { text: `Answer ${i} about herons.` } }, { name: 'sleep', input: {} }] });
  let summary = false;
  const h = holding(1);
  const k = await agentKit([[...[0, 1, 2, 3, 4].map(say), asleep, { text: 'They asked about herons.' }]], { halves: true, hold: () => (summary ? h.hold() : Promise.resolve()) });
  try {
    for (let i = 0; i < 5; i++) { // five exchanges: enough for Summarize now to have something to summarize (one gives 'nothing')
      k.agent.send(`Question ${i} about herons`);
      await idleAtOnce(k);
    }
    k.agent.wake(addOn());
    await idleAtOnce(k);
    assert.ok(k.requests.at(-1) && JSON.stringify(k.requests.at(-1)).includes('planned time of'), 'her add-on had its turn');
    summary = true;
    const done = k.agent.summarizeNow();
    await until(() => h.calls === 1);
    hidden(true);
    k.agent.hush('away');
    h.release();
    assert.equal(await done, 'done');
    assert.equal((await k.events(['compaction'])).length, 1);
  } finally {
    hidden(false);
    h.release();
  }
});

test("the budget that kept her from being woken, on a reminder annai shows itself: quiet hours, or the hourly limit, is read back to her as such (she was reachable), not as one she couldn't be reached for; an entry from before the field reads as before (spec §6.6, §11.3)", async (t) => {
  useClock(t);
  const k = await agentKit([[asleep]]);
  await idleAtOnce(k);
  const hh = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(11, 16);
  await updateAppSettings(k.ws, { shiori: { budgets: { quietHours: { from: hh(Date.now() - 3_600_000), to: hh(Date.now() + 3_600_000) } } } });
  k.agent.wake({ kind: 'trigger', text: 'Your watch fired: tea.', fallbacks: [{ watch: 'w1', text: 'Tea.' }] });
  await idleAtOnce(k);
  await updateAppSettings(k.ws, { shiori: { budgets: { quietHours: null, wakesPerHour: 1 } } });
  k.agent.wake({ kind: 'plugin', plugin: 'tides', text: 'Low tide in 30 minutes.' }); // the hour's one wake
  await idleAtOnce(k);
  k.agent.wake({ kind: 'trigger', text: 'Your watch fired: cake.', fallbacks: [{ watch: 'w3', text: 'Cake.' }] });
  await idleAtOnce(k);
  assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => [e.data.text, e.data.budget]), [['Tea.', 'quietHours'], ['Cake.', 'wakesPerHour']]);
  const [tea, cake] = (await k.events(['reminder'])).map((/** @type {any} */ e) => dueWords(e.data.at));
  assert.match(tea, /^\w{3} \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(GMT\)$/);
  await record(k.store, k.trip, { type: 'reminder', actor: 'system', data: { watch: 'w2', text: 'Scones.' } }); // as a release before the fields wrote one
  const lines = (await Transcript.load(k.store, k.trip)).messages.flatMap((m) => m.parts).flatMap((p) => (p.type === 'text' && p.text.startsWith('[annai] Shown') ? [p.text] : []));
  assert.deepEqual(lines, [
    `[annai] Shown by annai itself at ${tea}, since it came due in the user's quiet hours, when annai doesn't wake you: "Tea."`,
    `[annai] Shown by annai itself at ${cake}, since annai had already woken you as often this hour as the user allows: "Cake."`,
    '[annai] Shown by annai itself, since you couldn\'t be reached: "Scones."',
  ]);
});

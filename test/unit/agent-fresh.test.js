import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, idleAtOnce, inTime, hear } from './agent-kit.js';
import { useClock } from './clock.js';
import { Transcript, STOP_LINE } from '../../src/core/agent/transcript.js';

// "do you think we should have some way to let the user compact or clear the transcript / session manually?" (the user, 2026-10-23):
// Summarize now, and Start fresh (spec §6.5, §16.2).
const say = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }] });
const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };

/** Five exchanges, each with words of its own. @param {any} k */
async function talk(k) {
  for (let i = 0; i < 5; i++) {
    k.agent.send(`Question ${i} about pelicans`);
    await idleAtOnce(k);
  }
}

test('Start fresh: the context holds none of the earlier lines, the next request neither, and the log, the divider and recall keep them all', async () => {
  const k = await agentKit([[...Array.from({ length: 5 }, (_, i) => say(`Answer ${i} about pelicans`)), say('A fresh answer'), { toolCalls: [{ name: 'recall', input: { query: 'Question 0' } }] }, sleep]]);
  await talk(k);
  assert.equal(await k.agent.startFresh(), 'done');
  const [c] = await k.events(['compaction']);
  assert.equal(c.data.mode, 'fresh');
  assert.equal(c.data.summary, undefined, 'no summary: nothing of the earlier lines is carried');
  const context = JSON.stringify(k.agent.transcript.messages);
  assert.equal(context.includes('pelicans'), false, 'none of the earlier lines are in her context');
  assert.match(context, /Started fresh: at the user's request, the conversation before this point \(events \d+–\d+\) is not in your context/, 'the note names the events recall brings back');
  assert.deepEqual((await Transcript.load(k.store, k.trip)).messages, k.agent.transcript.messages, 'a fresh read of the log agrees');
  // The next turn is sent without them.
  k.agent.send('Hello again');
  await idleAtOnce(k);
  const sent = JSON.stringify(k.requests.at(-1).messages);
  assert.equal(sent.includes('pelicans'), false);
  assert.match(sent, /Hello again/);
  // Nothing was deleted: every earlier line is still in the log, in order, and recall finds them.
  const said = (await k.events(['msg.user'])).map((e) => e.data.text);
  assert.deepEqual(said.slice(0, 5), Array.from({ length: 5 }, (_, i) => `Question ${i} about pelicans`));
  k.agent.send('What was my first question?');
  await idleAtOnce(k);
  const recalled = (await k.events(['tool.result'])).find((e) => e.data.name === 'recall');
  assert.match(recalled.data.content ?? '', /user: Question 0 about pelicans/);
  assert.match(recalled.data.content ?? '', /Shiori said: Answer 0 about pelicans/);
});

test('Start fresh with nothing in the conversation, or twice in a row, starts nothing, and says which', async () => {
  const k = await agentKit([[say('Hi')]]);
  assert.equal(await k.agent.startFresh(), 'nothing');
  assert.deepEqual(await k.events(['compaction']), []);
  k.agent.send('Hello');
  await idleAtOnce(k);
  assert.equal(await k.agent.startFresh(), 'done');
  assert.equal(await k.agent.startFresh(), 'already', 'nothing came since');
  assert.equal((await k.events(['compaction'])).length, 1);
});

test('a later housekeeping after Start fresh summarizes only what came after it', async () => {
  const k = await agentKit([[...Array.from({ length: 8 }, (_, i) => say(`Reply ${i}`))]], { utility: [{ text: 'Only the new part.' }] });
  for (let i = 0; i < 3; i++) {
    k.agent.send(`Old ${i}`);
    await idleAtOnce(k);
  }
  await k.agent.startFresh();
  for (let i = 0; i < 4; i++) {
    k.agent.send(`New ${i}`);
    await idleAtOnce(k);
  }
  assert.equal(await k.agent.compact('cold'), true);
  const asked = JSON.stringify(k.requests.at(-1).messages);
  assert.equal(asked.includes('Old 0'), false, 'the summary is made from after the fresh start');
  assert.match(asked, /New 0/);
});

test('Summarize now, while her cache is warm: the model that holds it writes the summary; too little to summarize says so; the earlier words are still recallable', async () => {
  const k = await agentKit([[...Array.from({ length: 5 }, (_, i) => say(`Answer ${i} about herons`)), { text: 'They asked about herons.' }, { toolCalls: [{ name: 'recall', input: { query: 'One question' } }] }, sleep]]);
  k.agent.send('One question about herons');
  await idleAtOnce(k);
  assert.equal(await k.agent.summarizeNow(), 'nothing', 'one exchange is too little');
  assert.deepEqual(await k.events(['compaction']), []);
  for (let i = 1; i < 5; i++) {
    k.agent.send(`Question ${i} about herons`);
    await idleAtOnce(k);
  }
  assert.equal(await k.agent.summarizeNow(), 'done');
  const [c] = await k.events(['compaction']);
  assert.equal(c.data.mode, 'warm');
  assert.match(JSON.stringify(k.agent.transcript.messages[0]), /They asked about herons\./);
  k.agent.send('What did I ask first?');
  await idleAtOnce(k);
  const recalled = (await k.events(['tool.result'])).find((e) => e.data.name === 'recall');
  assert.match(recalled.data.content ?? '', /user: One question about herons/);
});

test('Summarize now, once her cache has gone cold: the utility model writes it', async () => {
  let clock = Date.now();
  const k = await agentKit([[...Array.from({ length: 5 }, (_, i) => say(`Answer ${i}`))]], { utility: [{ text: 'A cold summary.' }], agent: { now: () => clock } });
  for (let i = 0; i < 5; i++) {
    k.agent.send(`Question ${i}`);
    await idleAtOnce(k);
  }
  clock += 3 * 3600_000;
  assert.equal(await k.agent.summarizeNow(), 'done');
  assert.equal((await k.events(['compaction']))[0].data.mode, 'cold');
  assert.match(JSON.stringify(k.agent.transcript.messages[0]), /A cold summary\./);
});

test('Start fresh with both halves: each reads the conversation again from there, and a live session is closed with its handle forgotten', async () => {
  const KOE = { rules: [{ match: 'the user wrote', reply: { toolCalls: [{ name: 'speak', input: { text: 'Koe says hello' } }, { name: 'sleep', input: {} }] } }] };
  const KOKORO = { rules: [{ match: 'the user wrote', reply: sleep }] };
  const k = await agentKit([KOKORO], { koe: { type: KOE } });
  k.agent.send('Tell me about otters');
  await idleAtOnce(k);
  assert.match(JSON.stringify(k.agent.koe.transcript.messages), /otters/);
  assert.match(JSON.stringify(k.agent.kokoro.transcript.messages), /otters/);
  /** @type {any[]} */
  const closed = [];
  const close = k.agent.live.close.bind(k.agent.live);
  k.agent.live.close = (/** @type {string} */ why, /** @type {any} */ o) => { closed.push([why, o]); return close(why, o); };
  assert.equal(await k.agent.startFresh(), 'done');
  assert.deepEqual(closed, [['fresh', { forget: true }]]);
  assert.equal(JSON.stringify(k.agent.koe.transcript.messages).includes('otters'), false, 'Koe starts fresh');
  assert.equal(JSON.stringify(k.agent.kokoro.transcript.messages).includes('otters'), false, 'Kokoro starts fresh');
  k.agent.send('Something new');
  await idleAtOnce(k);
  for (const r of k.requests.slice(-2)) assert.equal(JSON.stringify(r.messages).includes('otters'), false);
});

// Fix pass 2, item 2: the user's own Summarize now kept the last third of the threshold, so on a long window only the oldest
// exchange went. Asked for by hand, it keeps only the last exchange word for word (spec §6.5); the overflow-forced path is unchanged.
for (const window of [null, 1_000_000]) {
  test(`Summarize now on eight exchanges keeps only the last one word for word (window ${window ?? 'unknown'})`, async () => {
    const k = await agentKit([[...Array.from({ length: 8 }, (_, i) => say(`Answer ${i}`)), { text: 'SUMMARY' }]], window ? { models: [{ contextWindow: window }] } : {});
    for (let i = 0; i < 8; i++) {
      k.agent.send(`Question ${i}`);
      await idleAtOnce(k);
    }
    assert.equal(await k.agent.summarizeNow(), 'done');
    const ctx = JSON.stringify(k.agent.transcript.messages);
    assert.deepEqual(Array.from({ length: 8 }, (_, i) => i).filter((i) => ctx.includes(`Question ${i}`)), [7]);
    assert.match(ctx, /SUMMARY/);
  });
}

// Fix pass 2, item 4: as her stopped turn ended, a due housekeeping started cold at once, and its compaction, written after the
// fresh one, brought the old lines back (the review's repro: compactions 48:fresh:4-47, then 51:cold:48-21).
const big = (/** @type {string} */ text) => ({ ...say(text), usage: { input: 12000, output: 5 } });

test('Start fresh while housekeeping is due as her turn stops: no housekeeping runs under it, and her context holds none of the earlier lines', async () => {
  let clock = Date.now();
  const k = await agentKit([[big('Answer A about pelicans'), big('Answer B about pelicans'), big('Answer C about pelicans'), big('Answer D about pelicans'),
    { toolCalls: [{ name: 'ask', input: { question: 'Which beach?', options: ['North', 'South'] } }], usage: { input: 12000, output: 5 } }, say('A fresh reply')]], {
    models: [{ contextWindow: 16000 }], utility: [{ text: 'OLD SUMMARY: they asked about pelicans.' }],
    agent: { now: () => clock, timers: { set: () => 1, clear: () => {} } },
  });
  // Due by the provider's count (12,000 of 16,000 is over the 70% threshold), and under the forced 90% (14,400) by the estimate with room for her
  // instructions to grow: with a 10,000 window and 7,500 counted, the estimate was 8,939 at 4,000 characters a question, her stand-in line (2026-11-28)
  // took it past 9,000, at 3,600 Q4's request was 8,701 and plan ahead part 3's swap_place definition and core sentence (291 tokens by the estimate)
  // took Q5's past it, and at 3,200 Q4's is 8,535 (measured 2026-12-01). The 16,000 window is the room; and it makes the stale count the one thing that
  // would make the next turn start housekeeping: 12,000 counted, which the next message below reads unless Start fresh set it back to 0.
  for (const q of ['Q1 pelicans', 'Q2 pelicans', 'Q3 pelicans', 'Q4 pelicans']) {
    k.agent.send(`${q} ${'x'.repeat(3200)}`);
    await idleAtOnce(k);
  }
  k.agent.send('Q5 pelicans');
  await until(() => k.agent.pendingId); // she waits on the user's answer
  /** @type {string[]} */
  const ran = [];
  const compact = k.agent.compact.bind(k.agent);
  k.agent.compact = async (/** @type {any[]} */ ...a) => { ran.push(a[0]); return compact(...a); };
  const call = k.agent.llm.call.bind(k.agent.llm);
  k.agent.llm.call = async (/** @type {any} */ c) => { if (c.role === 'utility') await new Promise((r) => setTimeout(r, 200)); return call(c); };
  // Every read and write a little slower, as on a phone, so housekeeping started at the turn's end reads before the fresh start writes.
  const tx = k.store.tx.bind(k.store);
  k.store.tx = async (/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => { await new Promise((r) => setTimeout(r, 5)); return tx(stores, mode, fn); };
  clock += 10 * 60_000; // past her cache's life: a due housekeeping waits for the next cold turn (#schedule), which is the next message
  assert.equal(await k.agent.startFresh(), 'done');
  await idleAtOnce(k);
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(ran, [], 'no housekeeping ran under Start fresh');
  // The next turn is cold and reads her count of the conversation: of the fresh one (none), not the 12,000 of the one before. With the old count it would
  // start housekeeping first, which is what this test is for (it fails without `#lastPrompt = 0` in startFresh).
  k.agent.send('Next question');
  await idleAtOnce(k);
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(ran, [], 'no housekeeping ran at the next turn either');
  assert.deepEqual((await k.events(['compaction'])).map((e) => e.data.mode), ['fresh']);
  const t = await Transcript.load(k.store, k.trip);
  assert.equal(/pelicans/.test(JSON.stringify(t.messages)), false);
  assert.equal(/pelicans/.test(JSON.stringify(k.agent.transcript.messages)), false);
});

test('a housekeeping that began before Start fresh wrote its compaction drops its own, so the old lines never come back', async () => {
  const k = await agentKit([[...Array.from({ length: 5 }, (_, i) => say(`Answer ${i} about pelicans`))]], { utility: [{ text: 'OLD SUMMARY: pelicans.' }] });
  await talk(k);
  const call = k.agent.llm.call.bind(k.agent.llm);
  k.agent.llm.call = async (/** @type {any} */ c) => { if (c.role === 'utility') await new Promise((r) => setTimeout(r, 200)); return call(c); };
  const cold = k.agent.compact('cold', { forced: true, keepTokens: 0 }); // its summary takes a while
  await until(() => k.agent.state.name === 'away');
  assert.equal(await k.agent.startFresh(), 'done');
  assert.equal(await cold, false, 'the conversation started fresh under it');
  assert.deepEqual((await k.events(['compaction'])).map((e) => e.data.mode), ['fresh']);
  assert.equal(/pelicans/.test(JSON.stringify((await Transcript.load(k.store, k.trip)).messages)), false);
});

test('Start fresh while the conversation is still opening says so, and starts nothing', async () => {
  const k = await agentKit([[say('Hi')]]);
  k.agent.send('Hello');
  await idleAtOnce(k);
  const opening = k.agent.open(k.trip);
  assert.equal(await k.agent.startFresh(), 'opening');
  await opening;
  assert.deepEqual(await k.events(['compaction']), []);
});

test("the fresh note's range starts at the conversation's first event, even after a summary (fix pass 3, item 13)", async () => {
  const k = await agentKit([[...Array.from({ length: 6 }, (_, i) => say(`Answer ${i}`)), { text: 'SUMMARY' }, say('x')]]);
  for (let i = 0; i < 5; i++) {
    k.agent.send(`Question ${i}`);
    await idleAtOnce(k);
  }
  assert.equal(await k.agent.summarizeNow(), 'done');
  k.agent.send('Question 5');
  await idleAtOnce(k);
  assert.equal(await k.agent.startFresh(), 'done');
  const [first] = await k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(k.agent.scope, { limit: 1 }));
  const fresh = (await k.events(['compaction'])).at(-1);
  assert.equal(fresh.data.from, first.seq);
  assert.match(k.agent.transcript.messages[0].parts[0].text, new RegExp(`\\(events ${first.seq}–${fresh.data.to}\\)`));
});

// Spec §6.5: what waited behind the stopped turn is written down as stopped before the fresh compaction, which covers it: its Stop line would otherwise open the fresh context
// ("The user stopped you here…" with nothing before it) and its line would sit in it unanswered.
test('Start fresh with a line waiting behind the turn it stops: that line and its stopped record come before the fresh cut, and the fresh context holds neither it nor the Stop line', async () => {
  const k = await agentKit([[say('First answer.'), { delayMs: 20_000, ...say('Slow answer.') }, say('Back.')]]);
  k.agent.send('First question');
  await idleAtOnce(k);
  k.agent.send('Second question');
  await until(() => k.requests.length === 2);
  k.agent.send('Third question, queued behind');
  assert.equal(await k.agent.startFresh(), 'done');
  await idleAtOnce(k, 10_000);
  const [fresh] = await k.events(['compaction']);
  const queued = (await k.events(['msg.user'])).find((/** @type {any} */ e) => e.data.text === 'Third question, queued behind');
  const stops = (await k.events(['error'])).filter((/** @type {any} */ e) => e.data.kind === 'stopped');
  assert.ok(queued && queued.seq <= fresh.data.to, 'the queued line is written before the cut, so it is covered');
  assert.ok(stops.length === 2 && stops.every((/** @type {any} */ e) => e.seq <= fresh.data.to), `both stopped records come before the cut: ${stops.map((/** @type {any} */ e) => e.seq)} against ${fresh.data.to}`);
  const seen = JSON.stringify(k.agent.transcript.messages);
  assert.ok(!seen.includes(STOP_LINE) && !seen.includes('Third question'), 'the fresh context starts with neither');
});

// Start fresh's busy spell has its controller, as housekeeping's, Summarize now's and a turn's have, so the Stop is read in Start fresh's too: a Stop there, then a line said into a tap, and the dock shows the open microphone (Hearing you, then
// Listening), as after any other Stop, instead of Thinking… until Start fresh ends.
test("Start fresh's own spell: the Stop, then a line said into a tap, leaves the dock on Hearing you, then Listening, never Thinking…", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Lunch at the bakery.')]], { voice: { speechIn: ['m-hear'], hears: ['where can we have lunch'] } });
  // Start fresh's spell is held at the step where it drops what waited.
  const drop = k.agent.dropWaiting.bind(k.agent);
  /** @type {() => void} */
  let reach = () => {};
  const reached = new Promise((r) => { reach = () => r(undefined); });
  /** @type {() => void} */
  let open = () => {};
  const door = new Promise((r) => { open = () => r(undefined); });
  k.agent.dropWaiting = async () => { reach(); await door; return drop(); };
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', (s) => states.push(`${s.name}${s.work ? `[${s.work}]` : ''}`));
  const fresh = k.agent.startFresh();
  await inTime(reached, 'Start fresh never reached the step where it drops what waited');
  assert.equal(k.agent.busy, true, "in Start fresh's own busy spell");
  k.agent.stop();
  assert.equal(k.agent.tap(), 'listening');
  await until(() => k.platform.mic.isOpen(), 20_000);
  const from = states.length;
  await hear(k, 'where-lunch');
  await new Promise((r) => setTimeout(r, 2 * k.agent.secondMs)); // two of her seconds, well inside the tap's 8: the line is heard and routed
  assert.deepEqual(states.slice(from), ['hearing', 'listening'], `Hearing you, then Listening, no Thinking…: ${states.slice(from)}`);
  open();
  await fresh;
  await idleAtOnce(k);
  assert.equal(k.requests.length, 1, 'the line she heard was her turn once Start fresh let go');
});

test('what waited behind her turn is marked stopped only when Start fresh goes ahead: a conversation opening during its hold keeps it (follow-up 1)', async () => {
  const k = await agentKit([[{ ...sleep, delayMs: 800 }, say('Answered.')]]);
  const first = k.trip;
  const { createTrip } = await import('../../src/core/scopes.js');
  const other = await createTrip(k.ws, { title: 'Kyoto' });
  k.agent.send('First question');
  await until(() => k.requests.length >= 1); // her slow turn is under way
  k.agent.send('Second question, waiting');
  k.agent.wake({ kind: 'plugin', plugin: 'timers', text: 'Leave at five', fallbacks: [{ watch: '', text: 'Leave at five', title: 'Reminder' }] });
  await new Promise((r) => setTimeout(r, 50)); // its budgets checked, it waits in the queue
  // Another conversation opens as soon as anything of what waited is written down (here, the reminder's words).
  /** @type {Promise<unknown> | null} */
  let opened = null;
  const off = k.agent.on('event', (/** @type {any} */ e) => { if (!opened && e.type === 'reminder') opened = k.agent.open(other); });
  const result = await k.agent.startFresh();
  off();
  await opened;
  await idleAtOnce(k);
  const there = await k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(first, {}));
  const wake = there.find((/** @type {any} */ e) => e.type === 'wake' && JSON.stringify(e.data).includes('Second question'));
  const stopped = Boolean(wake && there.some((/** @type {any} */ e) => e.type === 'error' && e.data.kind === 'stopped' && e.data.wake === wake.data.id));
  const fresh = there.some((/** @type {any} */ e) => e.type === 'compaction' && e.data.mode === 'fresh');
  if (stopped) assert.deepEqual([result, fresh], ['done', true], 'marked stopped only when Start fresh went ahead');
  else assert.ok(there.some((/** @type {any} */ e) => JSON.stringify(e.data ?? {}).includes('Second question, waiting')), 'kept in its own conversation');
});

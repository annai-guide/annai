// Plan ahead, part 2: the moments, on the live engine (docs/superpowers/specs/2026-11-30-plan-ahead-2-moments-design.md, §2.1, §2.4, §3.2, §3.4).
// A made-up day: lunch at Cliffside Diner 12:00–13:00, then Gull Point, flexible, at 14:30, 14.2 km on. Every end is annai's own line, at once; she is
// woken after it only to add to it (the design check's option 2), when the end fired alone, online, in the open conversation, for an item whose piece
// wasn't given there (none, or no arrival seen there to give it: U192, chief's C475), with time to fill or nothing more on the plan today (§3.2, U192).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, at, iso, off, LA, MONTEREY } from './live-kit.js';

const CLIFF = { name: 'Cliffside Diner', ...off(MONTEREY, 0, -40_000) };
const GULL = { name: 'Gull Point', ...off(CLIFF, 0, -14_200) };
const LUNCH = { title: 'Lunch at Cliffside Diner', kind: 'meal', fixed: true, start: { at: iso('12:00'), tz: LA }, end: { at: iso('13:00'), tz: LA }, place: CLIFF };
const PLAN = {
  lunch: LUNCH,
  gull: { title: 'Gull Point', fixed: false, start: { at: iso('14:30'), tz: LA }, end: { at: iso('15:00'), tz: LA }, place: GULL },
};
const PIECE = 'Ask for the window seats; the chowder is the thing here.';
const ADD = "annai itself has told them what is next and when: don't say it again unless they ask. The on-the-day skill says what you may add";
/** Her wake's words at the lunch's end, with so many minutes free. @param {number} free */
const endText = (free) => `Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is there; next on the plan: "Gull Point" (14:30), 14.2 km away in a straight line, about 24 min by car, to leave by 14:06: about ${free} min free before then. ${ADD}`;
const LINE = 'Lunch at Cliffside Diner: its planned time is over. Next on the plan: Gull Point at 14:30. About 24 min by car. Leave by 14:06.';
/** annai's own line as the engine hands it to the agent: the watch, the English, the plan's data, handed on as written (aloud) and no cue mark: it is no cue of hers. @param {any} k */
const line = (k) => ({ watch: 'plan:lunch:ended', text: LINE, plan: { event: 'ended', title: 'Lunch at Cliffside Diner', next: { title: 'Gull Point', at: at('14:30'), tz: LA }, minutes: 24, mode: 'drive', leave: at('14:06') }, scope: k.trip, aloud: true });
/** The wakes for the lunch's end. @param {any} k */
const endWakes = (k) => k.agent.wakes.filter((/** @type {any} */ w) => /planned time of "Lunch/.test(String(w.text)));
/** When the lunch's arrival was made (logged as fired). @param {any} k */
const arrivals = async (k) => (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.watch === 'plan:lunch:arrived').map((/** @type {any} */ e) => e.ts);
/** The ends made (logged as fired). @param {any} k */
const made = async (k) => (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.event === 'ended').map((/** @type {any} */ e) => [e.data.watch, e.data.late ?? 0, Boolean(e.data.offline)]);
/** What the engine handed the agent, in order: "remind <watch>…" and "wake <kind>". @param {any} k */
const handed = (k) => {
  /** @type {string[]} */
  const order = [];
  const { wake, remind } = k.agent;
  k.agent.wake = (/** @type {any} */ w) => { order.push(`wake ${w.kind}`); return wake(w); };
  k.agent.remind = (/** @type {any[]} */ list, /** @type {any} */ scope, /** @type {any} */ o) => { order.push(`remind ${list.map((r) => r.watch).join(' ')}`); return remind(list, scope, o); };
  return order;
};

/** Stops at the diner from 11:58 to 12:02, with annai in front: the arrival is made at 12:00, after two minutes stopped. @param {any} k */
const arrive = async (k) => {
  await k.stay(CLIFF, at('11:58'), at('12:02'));
  assert.ok((await k.events(['trigger.fired'])).some((/** @type {any} */ e) => e.data.watch === 'plan:lunch:arrived'), 'arrived');
};

test("online, an item's end with no piece and time to fill: annai's own line at once, then one wake for her to add to it, fleeting, owing nothing (no fallbacks), with its reason and title; spent once, also after its end moves (plan ahead, part 2, §2.1, §3.2, §3.4)", async () => {
  const k = await liveKit({ plan: PLAN });
  await arrive(k);
  assert.match(String(k.agent.wakes.at(-1)?.text), /you arrived at Cliffside Diner for "Lunch at Cliffside Diner" \(can't be moved, 12:00\)\. The on-the-day skill says what to say\.$/);
  const before = k.agent.wakes.length;
  const order = handed(k);
  await k.stay(CLIFF, at('12:55'), at('12:59:50'));
  assert.equal(k.agent.wakes.length, before, 'nothing before its end');
  // At 13:00 the clock looks (its end is when it next looks), and the fix of 12:59:50 is fresh and inside: the end fires.
  await k.to(at('13:00'));
  assert.deepEqual(order, ['remind plan:lunch:ended', 'wake trigger'], "annai's line is handed on first, then her wake (this agent asks no model)");
  assert.deepEqual(k.agent.reminders, [line(k)], "handed on as written (aloud), as a piece is: a voiced Live session gives way to it (agent-moments.test.js pins the agent's and the session's side, and #deliver's hand-on in a voiced session)");
  const [w] = endWakes(k);
  assert.equal(endWakes(k).length, 1);
  assert.equal(w.kind, 'trigger');
  assert.equal(w.text, `${endText(66)}.`);
  assert.deepEqual(w.fallbacks, [], 'nothing owed: her turn may sleep');
  assert.deepEqual(w.titles, ['Lunch at Cliffside Diner']);
  assert.equal(w.fleeting, true);
  assert.equal(w.scope, k.trip);
  assert.deepEqual(await made(k), [['plan:lunch:ended', 0, false]], 'an end found by a fresh fix in an ordinary look is not late');
  // Once: still there, nothing more; its end moved later after it fired, nothing more.
  await k.stay(CLIFF, at('13:10'), at('13:11'));
  await k.ws.patch(k.trip, '/plan/lunch.json', { end: { at: iso('13:30'), tz: LA } }, { author: 'shiori' });
  await k.settle();
  await k.stay(CLIFF, at('13:31'), at('13:32'));
  assert.equal(endWakes(k).length, 1);
  assert.equal(k.agent.reminders.length, 1);
  k.live.dispose();
});

test("with little time to fill (under 45 min before leaving), an end is annai's own line and nobody is woken; with nothing more on the plan today, she is woken to add to it (plan ahead, part 2, §3.2)", async () => {
  // Gull Point at 13:45: to leave by 13:21, 21 min after the end.
  const soon = await liveKit({ plan: { ...PLAN, gull: { ...PLAN.gull, start: { at: iso('13:45'), tz: LA } } } });
  await arrive(soon);
  const wakes = soon.agent.wakes.length;
  await soon.stay(CLIFF, at('12:59'), at('13:00'));
  assert.deepEqual(soon.agent.reminders.map((/** @type {any} */ r) => r.text), ['Lunch at Cliffside Diner: its planned time is over. Next on the plan: Gull Point at 13:45. About 24 min by car. Leave by 13:21.']);
  assert.equal(soon.agent.wakes.length, wakes, 'no wake to add to it');
  soon.live.dispose();
  // The lunch is the day's last item.
  const last = await liveKit({ plan: { lunch: LUNCH } });
  await arrive(last);
  await last.stay(CLIFF, at('12:59'), at('13:00'));
  assert.deepEqual(last.agent.reminders.map((/** @type {any} */ r) => r.text), ['Lunch at Cliffside Diner: its planned time is over. Nothing more is on the plan.']);
  const [w] = endWakes(last);
  assert.equal(w.text, `Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is there; nothing more is on the plan. ${ADD}.`);
  assert.deepEqual([w.fallbacks, w.fleeting], [[], true]);
  last.live.dispose();
});

test("an end beside another firing in the same look is annai's own line at once, and the wake has the other's reason and reminder only: not fleeting, so quiet hours hold it as today, with no end's words; no wake to add to the end (plan ahead, part 2, §3.4)", async () => {
  // Her own watch for 13:00 fires in the same look as the end.
  const k = await liveKit({ plan: PLAN });
  const watch = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('13:00') }, fallback: 'Tea time.' });
  await arrive(k);
  const order = handed(k);
  await k.stay(CLIFF, at('12:59'), at('13:00'));
  assert.deepEqual(order, ['remind plan:lunch:ended', 'wake trigger']);
  assert.deepEqual(k.agent.reminders, [line(k)]);
  const w = k.agent.wakes.at(-1);
  assert.equal(w.text, `Your watch ${watch.id} (at Fri 2026-11-27 13:00 (GMT-8)) fired: the time came: Fri 2026-11-27 13:00 (GMT-8). Its reminder: "Tea time."`);
  assert.deepEqual(w.fallbacks.map((/** @type {any} */ r) => r.watch), [watch.id]);
  assert.equal(w.fleeting, undefined);
  assert.equal(endWakes(k).length, 0);
  k.live.dispose();
});

test("an item with a piece said on arriving: its end is annai's own line, handed on aloud, with no wake and no model, online and offline (U192; the spec's reason, §3.1: what to do with the time was in the piece)", async () => {
  for (const online of [true, false]) {
    const k = await liveKit({ plan: { ...PLAN, lunch: { ...LUNCH, piece: PIECE } } });
    await arrive(k);
    assert.deepEqual(k.agent.reminders.map((/** @type {any} */ r) => [r.watch, r.text, Boolean(r.aloud)]), [['plan:lunch:arrived', PIECE, true]], 'the piece on arriving');
    if (!online) {
      k.sensors.online(false);
      await k.settle();
    }
    const wakes = k.agent.wakes.length;
    await k.stay(CLIFF, at('12:59'), at('13:04'));
    assert.deepEqual(k.agent.reminders.slice(1), [line(k)], `annai's line (online: ${online}), handed on as written (aloud) as the piece's is`);
    assert.equal(k.agent.wakes.length, wakes, 'nobody is woken');
    k.sensors.online(true);
    await k.settle();
    assert.equal(k.agent.wakes.length, wakes, 'nothing was held for the connection');
    assert.deepEqual(await made(k), [['plan:lunch:ended', 0, !online]]);
    k.live.dispose();
  }
});

test("offline, an end is annai's own line and nothing is held: the connection coming back wakes nobody for it; beside another firing, the held text has the other's reason only (plan ahead, part 2, §3.4)", async () => {
  const k = await liveKit({ plan: PLAN });
  await arrive(k);
  k.sensors.online(false);
  await k.settle();
  const wakes = k.agent.wakes.length;
  await k.stay(CLIFF, at('12:59'), at('13:04'));
  assert.deepEqual(k.agent.reminders, [line(k)]);
  k.sensors.online(true);
  await k.settle();
  assert.equal(k.agent.wakes.length, wakes, 'reconnecting wakes nobody: the end was alone');
  k.live.dispose();
  // With her own watch for 13:00: it fires in the same look, and is held; the end is not.
  const c = await liveKit({ plan: PLAN });
  const watch = await c.live.setWatch(c.trip, { when: { type: 'time', at: iso('13:00') }, fallback: 'Tea time.' });
  await arrive(c);
  c.sensors.online(false);
  await c.settle();
  await c.stay(CLIFF, at('12:59'), at('13:00'));
  assert.deepEqual(c.agent.reminders.map((/** @type {any} */ r) => r.watch), ['plan:lunch:ended', watch.id]);
  c.sensors.online(true);
  await c.settle();
  const back = String(c.agent.wakes.at(-1)?.text);
  assert.match(back, /^While there was no connection .*Your watch .* fired: the time came: .* Its reminder: "Tea time\."$/);
  assert.doesNotMatch(back, /planned time/);
  c.live.dispose();
});

test("an end is made only with annai in front: a hidden look doesn't make it; a catch-up's look before its fix (the fix from before annai went away) doesn't, and a page that leaves before the fix makes nothing; coming back still there within the hour, annai's line at once and her wake to add to it, as a catch-up, late (plan ahead, part 2, §2.4)", async () => {
  const k = await liveKit({ plan: PLAN });
  await arrive(k);
  await k.fix(at('12:58'), CLIFF);
  k.sensors.visible(false); // the phone goes in a pocket at the table
  await k.settle();
  // At 13:01 the plan is read again with the page hidden: the look sees the fix from 12:58, still fresh, inside; it makes nothing.
  await k.to(at('13:01'));
  await k.ws.patch(k.trip, '/plan/gull.json', { notes: 'Bring a jacket.' }, { author: 'user' });
  await k.settle();
  assert.deepEqual(await made(k), []);
  // Back on screen at 13:02: the catch-up waits for a fix; the plan read again meanwhile sees only the 12:58 fix, from before annai went away
  // (where they were, not where they are), and makes nothing; the page goes away before the fix comes: nothing made. That is the newer-fix rule's
  // (CHECK.ended): an end is only ever collected by the first fix, which ends the catch-up in the same task, so #endCatchUp's onScreen filter has no
  // end to drop here (it is the filter a piece needs: live-pieces.test.js).
  await k.to(at('13:02'));
  k.sensors.visible(true);
  await k.settle();
  await k.ws.patch(k.trip, '/plan/gull.json', { notes: 'Bring a coat.' }, { author: 'user' });
  await k.settle();
  k.sensors.visible(false);
  await k.settle();
  assert.deepEqual(await made(k), [], 'unmade');
  assert.deepEqual(k.agent.reminders, []);
  assert.equal(endWakes(k).length, 0);
  // Back at 13:07, still inside: the catch-up's first look (where they were) makes nothing; the first fix does, late by 7 min.
  await k.to(at('13:07'));
  k.sensors.visible(true);
  await k.settle();
  assert.equal(endWakes(k).length, 0, "the catch-up's first look");
  await k.fix(at('13:07:05'), CLIFF);
  assert.deepEqual(k.agent.reminders, [line(k)]);
  const [w] = endWakes(k);
  assert.equal(w.kind, 'catch-up');
  assert.match(String(w.text), /^Catch-up: annai was off screen for [^.]* \(since 13:02\)\. Plan: the planned time of "Lunch at Cliffside Diner" \(12:00–13:00\) is over, and the user is there; next on the plan: "Gull Point" \(14:30\), 14\.2 km away in a straight line, about 24 min by car, to leave by 14:06: about 59 min free before then\. annai itself has told them what is next and when: don't say it again unless they ask\. The on-the-day skill says what you may add \(late by 7 min: annai was off screen\)\.$/);
  assert.deepEqual([w.fallbacks, w.fleeting], [[], true]);
  assert.deepEqual(await made(k), [['plan:lunch:ended', 7, false]]);
  k.live.dispose();
});

test("coming back elsewhere, or after the hour, nothing: a moment never wakes her just because annai came back, nor on the fix from before annai went away, which a look before the first fix still sees (the end-to-end test's shape: back 2 km away at 13:04) (plan ahead, part 2, §2.4)", async () => {
  for (const [hhmm, where] of /** @type {[string, { lat: number, lng: number }][]} */ ([['13:04', off(CLIFF, 0, -2000)], ['13:20', off(CLIFF, 0, -2000)], ['14:05', CLIFF]])) {
    const k = await liveKit({ plan: PLAN });
    await arrive(k);
    await k.fix(at('12:58'), CLIFF);
    k.sensors.visible(false);
    await k.settle();
    await k.to(at(hhmm));
    k.sensors.visible(true);
    await k.settle();
    // A look before the first fix (a plan file read again): the 12:58 fix is still fresh at 13:04, but it is where they were.
    await k.ws.patch(k.trip, '/plan/gull.json', { notes: 'Bring a jacket.' }, { author: 'user' });
    await k.settle();
    await k.fix(at(hhmm) + 5000, where);
    await k.stay(where, at(hhmm) + 10_000, at(hhmm) + 120_000);
    assert.equal(endWakes(k).length, 0, hhmm);
    assert.deepEqual(k.agent.reminders, [], hhmm);
    assert.deepEqual(await made(k), [], hhmm);
    k.live.dispose();
  }
});

// The end reads no time of the arrival (Q-BM). The 12:45 case is where most ends are heard (my reading): at the table since noon, the phone pocketed before
// the arrival's 2 minutes, a glance at 12:45 (annai makes the arrival then), and the end at 13:00.
test("an end comes however long after its arrival was made: four minutes, or 15 min when annai made the arrival on coming back (plan ahead, part 2, §2.1)", async () => {
  // Stopped from 12:54, so the arrival is made at 12:56, four minutes before the end.
  const just = await liveKit({ plan: PLAN });
  await just.stay(CLIFF, at('12:54'), at('12:58'));
  assert.deepEqual(await arrivals(just), [at('12:56')], 'arrived at 12:56, four minutes before the end');
  await just.stay(CLIFF, at('12:59'), at('13:10'));
  assert.deepEqual(await made(just), [['plan:lunch:ended', 0, false]]);
  assert.deepEqual(just.agent.reminders, [line(just)]);
  just.live.dispose();
  // Out of the page's sight from before they sat down, back on screen at 12:45 still there: the arrival is inferred then, and the end comes at 13:00.
  const back = await liveKit({ plan: PLAN });
  await back.fix(at('11:55'), off(CLIFF, 0, -5000));
  back.sensors.visible(false);
  await back.settle();
  await back.to(at('12:45'));
  back.sensors.visible(true);
  await back.settle();
  await back.stay(CLIFF, at('12:45:05'), at('12:59:50'));
  assert.deepEqual(await arrivals(back), [at('12:45:05')], 'arrived on coming back at 12:45:05, 15 min before the end');
  assert.deepEqual(back.agent.reminders, [], 'not before its end');
  await back.to(at('13:00'));
  assert.deepEqual(await made(back), [['plan:lunch:ended', 0, false]]);
  assert.deepEqual(back.agent.reminders, [line(back)]);
  back.live.dispose();
});

// U195 (the user's pick, 2026-12-01): annai's line with no arrival condition, held back only while annai counts them as moving fast; U245 (their pick,
// 2026-12-05, "Idea with no arrival seen"): the idea also comes when annai is opened at the place after the item's end, not moving fast, with 45 minutes or
// more free; her add-on follows the line, so mid-drive and at a skipped item too (chief's decision C476). Their own flow: park at the diner,
// pocket the phone before annai makes the arrival (2 minutes stopped), eat, open annai at 13:04.
/** Their own flow, to annai's open at 13:04 (not its first fix): parked at the diner at 11:58, pocketed 30 s later, no arrival made. @param {Record<string, any>} [plan] */
const ownFlow = async (plan = PLAN) => {
  const k = await liveKit({ plan });
  await k.drive(off(CLIFF, 0, 8000), CLIFF, at('11:50'), at('11:58'));
  await k.stay(CLIFF, at('11:58'), at('11:58:30')); // still moving fast to annai: leaving it takes a minute of slow speeds
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('13:04'));
  return k;
};

test("their own flow: parked at 11:58, the phone pocketed 30 s later (no arrival made), annai opened at 13:04 still at the diner: annai's line then, and her wake to add to it, 62 min free (U245); found by the catch-up (late by 4 min) when the first fix back carries the GPS's own speed, and with none at 13:04:25, once annai reads a speed from 15 s of fixes (U195; plan ahead, part 2, §2.1, §3.2)", async () => {
  for (const speed of [0, null]) {
    const k = await ownFlow();
    const wakes = k.agent.wakes.length;
    k.sensors.visible(true);
    await k.settle();
    // With no speed of the GPS's own, every fix: annai reads one from fixes 15 s apart, so moving fast ends at the third (13:04:25), not before.
    for (const t of speed === null ? [at('13:04:05'), at('13:04:15'), at('13:04:25')] : [at('13:04:05')]) await k.fix(t, CLIFF, { speed });
    assert.deepEqual(await arrivals(k), [], 'no arrival: pocketed within its 2 minutes, and its window closed at 13:00');
    assert.deepEqual(k.agent.reminders, [line(k)], `annai's line (speed ${speed})`);
    assert.deepEqual(await made(k), [['plan:lunch:ended', speed === 0 ? 4 : 0, false]], speed === 0 ? 'found by the catch-up: late by 4 min' : 'found in an ordinary look after the catch-up');
    if (speed === null) assert.deepEqual((await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.event === 'ended').map((/** @type {any} */ e) => e.ts), [at('13:04:25')]);
    assert.equal(k.agent.wakes.length, wakes + 1, 'one wake, to add to it: 62 min free, with no arrival annai saw (U245)');
    const [w] = endWakes(k);
    // The catch-up's wake is late by 4 min; found after the catch-up, an ordinary trigger.
    assert.equal(w.kind, speed === 0 ? 'catch-up' : 'trigger');
    if (speed === 0) assert.match(String(w.text), /^Catch-up: annai was off screen for [^.]* \(since 11:58\)\. Plan: .* about 62 min free before then\. .* \(late by 4 min: annai was off screen\)\.$/);
    else assert.equal(w.text, `${endText(62)}.`);
    assert.ok(String(w.text).includes(endText(62)), 'the words as with an arrival');
    assert.deepEqual([w.fallbacks, w.fleeting, w.titles], [[], true, ['Lunch at Cliffside Diner']]);
    k.live.dispose();
  }
});

test("their own flow with no arrival (U245), her wake to add keeps its other conditions: none offline (and nothing held for the connection), or with under 45 min free, a piece or not; with a piece, which needed the arrival and so was never said, her wake (chief's C475); with nothing more on the plan today (§3.2's rule since U192, not U245's), her wake (plan ahead, part 2, §3.2)", async () => {
  /** Opened at 13:04 at the diner, online or not: what annai said of the lunch, and the end's wakes, before and after the connection is back. @param {Record<string, any>} plan */
  const opened = async (plan, online = true) => {
    const k = await ownFlow(plan);
    if (!online) k.sensors.online(false);
    k.sensors.visible(true);
    await k.settle();
    await k.fix(at('13:04:05'), CLIFF);
    const said = k.agent.reminders.map((/** @type {any} */ r) => r.watch);
    const wakes = endWakes(k).map((/** @type {any} */ w) => w.kind);
    k.sensors.online(true);
    await k.settle();
    const after = endWakes(k).length;
    k.live.dispose();
    return { said, wakes, after };
  };
  const prepared = { ...LUNCH, piece: PIECE };
  assert.deepEqual(await opened({ ...PLAN, lunch: prepared }), { said: ['plan:lunch:ended'], wakes: ['catch-up'], after: 1 }, "a piece, which needed the arrival and so was never said: annai's line, and her wake to add (chief's C475)");
  for (const lunch of [LUNCH, prepared]) {
    const piece = lunch === prepared ? 'a piece' : 'no piece';
    assert.deepEqual(await opened({ ...PLAN, lunch }, false), { said: ['plan:lunch:ended'], wakes: [], after: 0 }, `offline, ${piece}: the line alone, nothing held`);
    // Gull Point at 13:45: to leave by 13:21, 17 min after 13:04.
    assert.deepEqual(await opened({ lunch, gull: { ...PLAN.gull, start: { at: iso('13:45'), tz: LA } } }), { said: ['plan:lunch:ended'], wakes: [], after: 0 }, `17 min free, ${piece}`);
  }
  assert.deepEqual(await opened({ lunch: LUNCH }), { said: ['plan:lunch:ended'], wakes: ['catch-up'], after: 1 }, 'nothing more today (§3.2, U192): her wake to add, with no arrival (U245)');
});

test("their own flow on a prepared day (chief's C475): the lunch's piece needed the arrival, so it was never said; opened at 13:04 at the diner, annai's line, and her wake to add to it, fleeting, owing nothing, in the words of a lunch with no piece (62 min free); with its arrival made, the piece said on arriving, the line alone, as the test of an item with a piece above pins (U192) (plan ahead, part 2, §3.2)", async () => {
  const k = await ownFlow({ ...PLAN, lunch: { ...LUNCH, piece: PIECE } });
  const wakes = k.agent.wakes.length;
  k.sensors.visible(true);
  await k.settle();
  await k.fix(at('13:04:05'), CLIFF, { speed: 0 });
  assert.deepEqual(await arrivals(k), [], 'no arrival, so no piece');
  assert.deepEqual(k.agent.reminders, [line(k)], "annai's line, and no piece");
  assert.equal(k.agent.wakes.length, wakes + 1, 'one wake, to add to it');
  const [w] = endWakes(k);
  assert.equal(w.kind, 'catch-up');
  assert.match(String(w.text), /^Catch-up: annai was off screen for [^.]* \(since 11:58\)\. Plan: .* \(late by 4 min: annai was off screen\)\.$/);
  assert.ok(String(w.text).includes(endText(62)), 'the words of a lunch with no piece: nothing new tells her of the piece (the skill: woken only when its piece was not said)');
  assert.deepEqual([w.fallbacks, w.fleeting, w.titles], [[], true, ['Lunch at Cliffside Diner']]);
  k.live.dispose();
});

test("arriving after its end: at 13:10 by car, annai's line about a minute after parking (13:11: to annai they move fast until 60 s of slow speeds, the activity's own hold), on foot as they come within its 300 m; no arrival, and her wake to add to it with the line, with its free time (her add-on needs no arrival: U245; the line as U195 picked it; U244: a known limitation, 2026-12-05; plan ahead, part 2, §2.1)", async () => {
  const car = await liveKit({ plan: PLAN });
  await car.drive(off(CLIFF, 0, 10_000), CLIFF, at('13:00'), at('13:10'));
  await car.stay(CLIFF, at('13:10'), at('13:10:50'));
  assert.deepEqual(await made(car), [], 'parked: still moving fast to annai');
  assert.equal(endWakes(car).length, 0, 'nor her wake');
  await car.stay(CLIFF, at('13:11'), at('13:15'));
  assert.deepEqual(await made(car), [['plan:lunch:ended', 0, false]]);
  assert.deepEqual((await car.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.event === 'ended').map((/** @type {any} */ e) => e.ts), [at('13:11')]);
  assert.deepEqual(car.agent.reminders.map((/** @type {any} */ r) => r.watch), ['plan:lunch:ended']);
  assert.deepEqual(await arrivals(car), [], "the arrival's window closed at 13:00");
  assert.deepEqual(endWakes(car).map((/** @type {any} */ w) => [w.kind, w.text, w.fleeting]), [['trigger', `${endText(55)}.`, true]], 'her wake to add to it: 55 min free at 13:11 (U245)');
  car.live.dispose();
  // On foot from 1 km, 13:00 to 13:15: walking is no drive, so the line comes at the first fix inside its 300 m.
  const foot = await liveKit({ plan: PLAN });
  await foot.drive(off(CLIFF, 0, 1000), CLIFF, at('13:00'), at('13:15'), 10);
  const fired = (await foot.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.event === 'ended').map((/** @type {any} */ e) => e.ts);
  assert.equal(fired.length, 1);
  assert.ok(fired[0] >= at('13:10:30') && fired[0] <= at('13:11'), `inside 300 m at about 13:10:30 (${new Date(fired[0]).toISOString()})`);
  assert.equal(endWakes(foot).length, 1, 'her wake to add to it (U245)');
  assert.match(String(endWakes(foot)[0].text), /: about 5\d min free before then\. /);
  foot.live.dispose();
});

const NORTH = off(CLIFF, 0, 5000);
/** When the ends were made (logged as fired). @param {any} k */
const endedAt = async (k) => (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.event === 'ended').map((/** @type {any} */ e) => e.ts);

test("a drive past the place after its end gets nothing, with its arrival made earlier too: passing within its 300 m at speed, or a light of 45 s 100 m past it (still moving fast to annai: leaving it takes 60 s of slow speeds); a stop of 1.5 min there gets the line as moving fast ends (as U195 picked it, held only while annai counts them as moving fast; U244: a known limitation, 2026-12-05); parked at the diner, the line a minute after (as U195 picked it; U244: a known limitation, 2026-12-05); a lunch they skipped, the same stop: the line and her add-on, with no arrival (U245; plan ahead, part 2, §2.1)", async () => {
  const SOUTH = off(CLIFF, 0, -5000);
  const LIGHT = off(CLIFF, 0, -100);
  /** Lunch from 12:02, left at 12:40; back south past the diner from 13:13, stopped `stop` minutes 100 m past it at 13:20, then on. @param {number} stop */
  const pass = async (stop) => {
    const k = await liveKit({ plan: PLAN });
    await arrive(k);
    await k.stay(CLIFF, at('12:02'), at('12:40'));
    await k.drive(CLIFF, NORTH, at('12:40'), at('12:47')); // lunch over early: they left
    await k.stay(NORTH, at('12:47'), at('13:12'));
    if (stop) {
      await k.drive(NORTH, LIGHT, at('13:13'), at('13:20'));
      await k.stay(LIGHT, at('13:20'), at('13:20') + stop * 60_000, 5);
      await k.drive(LIGHT, SOUTH, at('13:20') + stop * 60_000 + 5000, at('13:28') + stop * 60_000);
    } else await k.drive(NORTH, SOUTH, at('13:13'), at('13:27'));
    return k;
  };
  for (const stop of [0, 0.75]) {
    const k = await pass(stop);
    assert.deepEqual(await made(k), [], `stopped ${stop} min`);
    assert.deepEqual(k.agent.reminders.filter((/** @type {any} */ r) => r.watch === 'plan:lunch:ended'), [], `stopped ${stop} min`);
    k.live.dispose();
  }
  // The shape as U195 picked it (U244: a known limitation, 2026-12-05): stopped from 13:20, annai no longer counts them as moving fast at 13:21 and the
  // line comes then, at the light; with 45 min free (to leave by 14:06), her add-on too (U245: arrived or not; its arrival was made at 12:00 here).
  const atLight = await pass(1.5);
  assert.deepEqual(await endedAt(atLight), [at('13:21')], 'stopped 1.5 min: the line mid-drive (as U195 picked it; U244: a known limitation, 2026-12-05)');
  assert.equal(endWakes(atLight).length, 1);
  atLight.live.dispose();
  // A lunch they skipped (at NORTH from 12:30, never at the diner): the same 1.5-minute stop gets the line and her add-on, with no arrival (U245).
  const skipped = await liveKit({ plan: PLAN });
  await skipped.stay(NORTH, at('12:30'), at('13:12'));
  await skipped.drive(NORTH, LIGHT, at('13:13'), at('13:20'));
  await skipped.stay(LIGHT, at('13:20'), at('13:21:30'), 5);
  assert.deepEqual(await arrivals(skipped), []);
  assert.deepEqual(await endedAt(skipped), [at('13:21')]);
  assert.equal(endWakes(skipped).length, 1, 'her add-on, with no arrival (U245)');
  const [idea] = endWakes(skipped);
  assert.match(String(idea.text), /, to leave by 14:06: about 45 min free before then\. annai itself has told them what is next and when/);
  assert.deepEqual([idea.fallbacks, idea.fleeting, idea.titles], [[], true, ['Lunch at Cliffside Diner']]);
  skipped.live.dispose();
  // Parked at the diner instead, back at 13:20: moving fast ends at 13:21, and annai's line comes then.
  const back = await liveKit({ plan: PLAN });
  await arrive(back);
  await back.stay(CLIFF, at('12:02'), at('12:40'));
  await back.drive(CLIFF, NORTH, at('12:40'), at('12:47'));
  await back.stay(NORTH, at('12:47'), at('13:12'));
  await back.drive(NORTH, CLIFF, at('13:13'), at('13:20'));
  await back.stay(CLIFF, at('13:20'), at('13:27'));
  assert.deepEqual(await endedAt(back), [at('13:21')]);
  back.live.dispose();
});

test("an end as they pull out of the car park: rolling for under 30 s when it falls, annai's line (with her add-on, its arrival made), as on main for an arrived item, and with no arrival made, the same line and one add-on in the same words (U245): annai counts moving fast after 30 s of fast speeds (the activity's SETTLE_MS); fast for 30 s or more before it falls, so moving fast when it falls, then out of the circle: nothing (U195; plan ahead, part 2, §2.1)", async () => {
  // Rolling north at 10 m/s from 12:59:45: 150 m out at 13:00, 15 s of fast speeds.
  const roll = await liveKit({ plan: PLAN });
  await arrive(roll);
  await roll.stay(CLIFF, at('12:02'), at('12:59:40'));
  await roll.drive(CLIFF, NORTH, at('12:59:45'), at('13:08:05'));
  assert.deepEqual(await endedAt(roll), [at('13:00')]);
  assert.deepEqual(roll.agent.reminders.map((/** @type {any} */ r) => r.watch), ['plan:lunch:ended']);
  assert.equal(endWakes(roll).length, 1);
  /** The end's line and her wake's words in a kit (its own scope aside). @param {any} k */
  const said = (k) => [k.agent.reminders.filter((/** @type {any} */ r) => r.watch === 'plan:lunch:ended').map((/** @type {any} */ r) => [r.text, r.plan, r.aloud]), endWakes(k).map((/** @type {any} */ w) => [w.kind, w.text, w.fleeting])];
  const rolled = said(roll);
  roll.live.dispose();
  // With no arrival made: driven in from 8 km, parked at 12:58:30 for a minute (under arrived's 2 minutes stopped; moving fast ends at 12:59:30), then the
  // same pull-out: the same line at 13:00, and one wake to add to it, in the same words (U245).
  const fresh = await liveKit({ plan: PLAN });
  await fresh.drive(off(CLIFF, 0, 8000), CLIFF, at('12:50:30'), at('12:58:30'));
  await fresh.stay(CLIFF, at('12:58:30'), at('12:59:40'));
  await fresh.drive(CLIFF, NORTH, at('12:59:45'), at('13:08:05'));
  assert.deepEqual(await arrivals(fresh), []);
  assert.deepEqual(await endedAt(fresh), [at('13:00')]);
  assert.deepEqual(said(fresh), rolled, 'the same line, and one wake to add, in the same words as with the arrival (U245)');
  fresh.live.dispose();
  // Rolling north at 5.5 m/s from 12:59:20: moving fast to annai from 12:59:50, 220 m out at 13:00, out of its 300 m at 13:00:15.
  const gone = await liveKit({ plan: PLAN });
  await arrive(gone);
  await gone.stay(CLIFF, at('12:02'), at('12:59:10'));
  await gone.drive(CLIFF, off(CLIFF, 0, 5500), at('12:59:20'), at('13:16'));
  assert.deepEqual(await made(gone), []);
  assert.deepEqual(gone.agent.reminders, []);
  assert.equal(endWakes(gone).length, 0);
  gone.live.dispose();
});

test("no end with GPS off (plan ahead, part 2, §2.1)", async () => {
  // GPS turned off after the arrival: no fix, no moment, at its end or after.
  const gps = await liveKit({ plan: PLAN });
  await arrive(gps);
  await gps.live.setLive(false);
  await gps.settle();
  await gps.to(at('13:30'));
  assert.deepEqual(await made(gps), []);
  assert.deepEqual(gps.agent.reminders, []);
  assert.equal(endWakes(gps).length, 0);
  gps.live.dispose();
});

test("an end while another conversation is open is annai's own line in the trip's conversation, and no wake is written there to add to it (plan ahead, part 2, §3.4)", async () => {
  const k = await liveKit({ plan: PLAN });
  await arrive(k);
  const chat = await k.chat('A quick chat');
  k.agent.opened(chat);
  const wakes = k.agent.wakes.length;
  await k.stay(CLIFF, at('12:59'), at('13:04'));
  assert.deepEqual(k.agent.reminders, [line(k)], "annai's line, in the trip's own conversation");
  assert.equal(k.agent.wakes.length, wakes, 'no wake written into it, to be answered when it opens, hours later');
  assert.deepEqual(await made(k), [['plan:lunch:ended', 0, false]]);
  k.live.dispose();
});

test("an end found with a note the user opened from a notification: annai's line at once, and the catch-up wake carries the note with no end's words, not fleeting (plan ahead, part 2, §3.4)", async () => {
  /** @type {any[]} */
  const news = [];
  const k = await liveKit({ plan: PLAN, news: async () => news.splice(0) });
  await arrive(k);
  await k.fix(at('12:58'), CLIFF);
  k.sensors.visible(false);
  await k.settle();
  news.push({ kind: 'opened', key: `${k.trip}|w-1`, scope: k.trip, watch: 'w-1', title: 'Big Sur', body: 'Tea time.', t: at('13:03') });
  await k.to(at('13:05'));
  k.sensors.visible(true);
  await k.settle();
  await k.fix(at('13:05:05'), CLIFF);
  assert.deepEqual(k.agent.reminders, [line(k)]);
  const w = k.agent.wakes.at(-1);
  assert.equal(w.kind, 'catch-up');
  assert.ok(String(w.text).includes('The user opened the reminder "Tea time." from its notification at 13:03.'), w.text);
  assert.doesNotMatch(String(w.text), /planned time/);
  assert.equal(w.fleeting, undefined, 'quiet hours would drop a fleeting wake, and the note with it');
  assert.equal(endWakes(k).length, 0);
  k.live.dispose();
});

test("two items ending together at one place are two lines of annai's, both handed on aloud, and nobody is woken (each has the next stop, 66 min free): her wake is for an end alone in its conversation (plan ahead, part 2, §3.2)", async () => {
  // A pie tasting 12:30–13:00 at the same diner ends in the same look as the lunch; each has the next stop, 66 min of free time.
  const tasting = { title: 'Pie tasting at Cliffside Diner', kind: 'meal', fixed: true, start: { at: iso('12:30'), tz: LA }, end: { at: iso('13:00'), tz: LA }, place: CLIFF };
  const k = await liveKit({ plan: { ...PLAN, tasting } });
  await arrive(k);
  const wakes = k.agent.wakes.length;
  await k.stay(CLIFF, at('12:59'), at('13:00'));
  assert.deepEqual(k.agent.reminders.map((/** @type {any} */ r) => r.watch).sort(), ['plan:lunch:ended', 'plan:tasting:ended'], "both lines, annai's own");
  assert.ok(k.agent.reminders.every((/** @type {any} */ r) => r.aloud === true), 'each handed on aloud');
  assert.equal(k.agent.wakes.length, wakes, 'nobody is woken for two ends in one look: neither is alone');
  k.live.dispose();
});

test("an end is alone in its conversation: another conversation's watch that fires in the same look gets its own reminder and wake there, and the open trip's end still gets her wake to add to it (plan ahead, part 2, §3.2)", async () => {
  const k = await liveKit({ plan: PLAN });
  await k.live.setWatch('me', { when: { type: 'time', at: iso('13:00') }, fallback: 'Call Grandma.' });
  await arrive(k);
  await k.stay(CLIFF, at('12:59'), at('13:00'));
  assert.deepEqual(k.agent.reminders.map((/** @type {any} */ r) => [r.watch.startsWith('plan:') ? r.watch : 'hers', r.scope]).sort(), [['hers', 'me'], ['plan:lunch:ended', k.trip]]);
  assert.equal(endWakes(k).length, 1, "the trip's wake to add to annai's line");
  assert.equal(endWakes(k)[0].scope, k.trip);
  const hers = k.agent.wakes.filter((/** @type {any} */ w) => w.scope === 'me');
  assert.equal(hers.length, 1, "the other conversation's own wake");
  assert.doesNotMatch(String(hers[0].text), /planned time/);
  k.live.dispose();
});

test("a reload after the piece was given on arriving keeps it given: arrived at 12:00 (the piece said), the page gone at 12:30 and started again, annai opened at the diner at 13:04: annai's line, and no wake (the arrival's firing, with its place, is read back from the log: live.js #recall) (U192; plan ahead, part 2, §3.2)", async () => {
  const k = await liveKit({ plan: { ...PLAN, lunch: { ...LUNCH, piece: PIECE } } });
  await arrive(k);
  await k.stay(CLIFF, at('12:02:30'), at('12:30'));
  await k.reload();
  const wakes = k.agent.wakes.length;
  await k.to(at('13:04'));
  k.sensors.visible(true);
  await k.settle();
  await k.fix(at('13:04:05'), CLIFF, { speed: 0 });
  assert.deepEqual(k.agent.reminders.map((/** @type {any} */ r) => [r.watch, r.text]), [['plan:lunch:arrived', PIECE], ['plan:lunch:ended', LINE]], "the piece on arriving, then annai's line");
  assert.equal(k.agent.wakes.length, wakes, 'nobody is woken');
  k.live.dispose();
});

// GPS that dies with annai open (the user's pick of 2026-11-05, "Fire at 5.5 minutes"): with no reading for 330 s moving fast ends, a stop like any
// other, so the last fix inside under 10 minutes old gets the line: silence can't tell a garage from the road.
const PAST = off(CLIFF, 0, -200);
/** Pocketed on the way in, at `out` m north of the diner at `t0` after a drive from 8 km at 60 km/h; opened at `t1`, one fix at the diner 5 s later with `o`, then none to 13:30: when the ends were made. @param {number} out @param {string} t0 @param {string} t1 @param {Record<string, any>} o @param {boolean} [reload] the page reloaded as annai opened */
const pocketed = async (out, t0, t1, o, reload = false) => {
  const k = await liveKit({ plan: PLAN });
  await k.drive(off(CLIFF, 0, 8000 + out), off(CLIFF, 0, out), at(t0) - 480_000, at(t0));
  k.sensors.visible(false);
  await k.settle();
  await k.to(at(t1));
  if (reload) await k.reload();
  k.sensors.visible(true);
  await k.settle();
  await k.fix(at(t1) + 5000, CLIFF, o);
  await k.to(at('13:30'));
  const r = await endedAt(k);
  k.live.dispose();
  return r;
};
/** With GPS dead after `go` (fixes by hand, annai on screen) to 13:30: when the ends were made, and the activity then. @param {(k: any) => Promise<void>} go */
const deadAfter = async (go) => {
  const k = await liveKit({ plan: PLAN });
  await go(k);
  await k.to(at('13:30'));
  const r = [await endedAt(k), k.live.activity];
  k.live.dispose();
  return r;
};

test("dead GPS reads as a stop: parked in the diner's garage after a drive in (its last fix there at 13:10), moving fast until the bound, 13:15:29, the line at it, 13:15:30, and only that line when GPS is back; on a drive past in its 300 m, the line where the car is by then: 200 m past it at 36 or 50 km/h, dead from 13:10 (13:15:30), past it before its end, dead 200 m past at 12:57 (13:02:30), counted fast, then a 14 km/h crawl into the circle, dead at 13:07:15 (13:12:45); dead 400 m before it: nothing (the user's pick of 2026-11-05; plan ahead, part 2, §2.1)", async () => {
  const k = await liveKit({ plan: PLAN });
  await k.drive(off(CLIFF, 0, 10_000), CLIFF, at('13:00'), at('13:10'));
  await k.to(at('13:15:29'));
  const garage = [[await endedAt(k), k.live.activity]];
  await k.to(at('13:19:55'));
  garage.push([await endedAt(k), k.live.activity]);
  await k.fix(at('13:20'), CLIFF);
  garage.push([await endedAt(k), k.agent.reminders.map((/** @type {any} */ r) => r.watch)]);
  k.live.dispose();
  const shapes = {
    garage,
    A36: await deadAfter((k) => k.drive(NORTH, PAST, at('13:01:20'), at('13:10'))),
    A50: await deadAfter((k) => k.drive(NORTH, PAST, at('13:03:45'), at('13:10'))),
    G: await deadAfter((k) => k.drive(off(CLIFF, 0, 1000), PAST, at('12:55'), at('12:57'))),
    K2: await deadAfter(async (k) => {
      await k.drive(NORTH, off(CLIFF, 0, 400), at('13:00'), at('13:04:40'));
      await k.drive(off(CLIFF, 0, 400), PAST, at('13:04:45'), at('13:07:15')); // 4 m/s: between, which neither starts nor ends moving fast
    }),
    before: await deadAfter((k) => k.drive(NORTH, off(CLIFF, 0, 400), at('13:01:20'), at('13:10'))),
  };
  assert.deepEqual(shapes, {
    garage: [[[], 'moving-fast'], [[at('13:15:30')], 'still'], [[at('13:15:30')], ['plan:lunch:ended']]],
    A36: [[at('13:15:30')], 'still'], A50: [[at('13:15:30')], 'still'], G: [[at('13:02:30')], 'still'], K2: [[at('13:12:45')], 'still'], before: [[], 'still'],
  });
});

test("their own flow, pocketed on the way in, opened at the diner with one fix that can't say they stopped, then none: the line as moving fast ends: pocketed 1 km out at 12:58, opened 13:10, a fix with no speed (a slow way since: 2 minutes of silence, 13:12:05), at 150 m accuracy (the bound, 13:15:30) or speed 0 at 60 m (the bound); pocketed 6 km out, no speed (a fast way: the bound); a reload as annai opens at 13:02, pocketed 200 m out at 13:00, no speed (13:04:05); parked at 11:58, opened at 13:04, one coarse fix (the bound, 13:09:30) (U244: \"about 5½ minutes on fixes over 100 m\"; plan ahead, part 2, §2.1)", async () => {
  const k = await ownFlow();
  k.sensors.visible(true);
  await k.settle();
  await k.fix(at('13:04:05'), CLIFF, { accuracy: 150 });
  await k.to(at('13:30'));
  const coarse = await endedAt(k);
  k.live.dispose();
  const shapes = {
    B1: await pocketed(1000, '12:58', '13:10', { speed: null }),
    C1: await pocketed(1000, '12:58', '13:10', { accuracy: 150 }),
    B8: await pocketed(1000, '12:58', '13:10', { speed: 0, accuracy: 60 }),
    B6: await pocketed(6000, '12:58', '13:10', { speed: null }),
    B7: await pocketed(200, '13:00', '13:02', { speed: null }, true),
    coarse,
  };
  assert.deepEqual(shapes, {
    B1: [at('13:12:05')], C1: [at('13:15:30')], B8: [at('13:15:30')], B6: [at('13:15:30')], B7: [at('13:04:05')], coarse: [at('13:09:30')],
  });
});

test("a stop seen before GPS dies keeps its line as moving fast ends: one still fix 200 m past it at 13:09:05, then dead: 13:10:05 (U244's stop of more than about a minute); a 14 km/h crawl never counted fast: the line at its first fix inside, 13:06:05 (plan ahead, part 2, §2.1)", async () => {
  const P0 = await deadAfter(async (k) => {
    await k.drive(NORTH, PAST, at('13:01:20'), at('13:09'));
    await k.fix(at('13:09:05'), PAST);
  });
  assert.deepEqual(P0, [[at('13:10:05')], 'still']);
  const K = await deadAfter((k) => k.drive(off(CLIFF, 0, 1000), PAST, at('13:03'), at('13:08:10'))); // 3.9 m/s
  assert.deepEqual(K[0], [at('13:06:05')]);
});

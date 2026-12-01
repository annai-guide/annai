// Plan ahead, part 2: the moments, on the live engine (docs/superpowers/specs/2026-11-30-plan-ahead-2-moments-design.md, §2.1, §2.4, §3.4).
// A made-up day: lunch at Cliffside Diner 12:00–13:00, then Gull Point, flexible, at 14:30, 14.2 km on.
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
/** Her wake's words at the lunch's end, with so many minutes free. @param {number} free */
const endText = (free) => `Plan: the planned time of "Lunch at Cliffside Diner" (12:00–13:00) is over, and the user is still there; next on the plan: "Gull Point" (14:30), 14.2 km away in a straight line, about 24 min by car, to leave by 14:06: about ${free} min free before then. The on-the-day skill says what to say`;
const LINE = 'Lunch at Cliffside Diner: its planned time is over. Next on the plan: Gull Point at 14:30. About 24 min by car. Leave by 14:06.';
/** annai's own line as the engine hands it to the agent: the watch, the English, the plan's data, a cue. @param {any} k */
const line = (k) => ({ watch: 'plan:lunch:ended', text: LINE, plan: { event: 'ended', title: 'Lunch at Cliffside Diner', next: { title: 'Gull Point', at: at('14:30'), tz: LA }, minutes: 24, mode: 'drive', leave: at('14:06') }, cue: true, scope: k.trip });
/** The wakes for the lunch's end. @param {any} k */
const endWakes = (k) => k.agent.wakes.filter((/** @type {any} */ w) => /planned time of "Lunch/.test(String(w.text)));
/** The ends made (logged as fired). @param {any} k */
const made = async (k) => (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.event === 'ended').map((/** @type {any} */ e) => [e.data.watch, e.data.late ?? 0, Boolean(e.data.offline)]);

/** Arrives at the diner at 12:02 (stopped there 2 min), with annai in front. @param {any} k */
const arrive = async (k) => {
  await k.stay(CLIFF, at('11:58'), at('12:02'));
  assert.ok((await k.events(['trigger.fired'])).some((/** @type {any} */ e) => e.data.watch === 'plan:lunch:arrived'), 'arrived');
};

test("online, an item's end with no piece wakes her once, still there at its end, as a trigger with its reason, a cue fallback and its title; the wake is fleeting; spent once, also after its end moves (plan ahead, part 2, §2.1, §3.2)", async () => {
  const k = await liveKit({ plan: PLAN });
  await arrive(k);
  assert.match(String(k.agent.wakes.at(-1)?.text), /you arrived at Cliffside Diner for "Lunch at Cliffside Diner" \(can't be moved, 12:00\)\. The on-the-day skill says what to say\.$/);
  const before = k.agent.wakes.length;
  await k.stay(CLIFF, at('12:55'), at('12:59:50'));
  assert.equal(k.agent.wakes.length, before, 'nothing before its end');
  // At 13:00 the clock looks (its end is when it next looks), and the fix of 12:59:50 is fresh and inside: the end fires.
  await k.to(at('13:00'));
  const [w] = endWakes(k);
  assert.equal(endWakes(k).length, 1);
  assert.equal(w.kind, 'trigger');
  assert.equal(w.text, `${endText(66)}.`);
  const { scope, ...fallback } = line(k);
  assert.deepEqual(w.fallbacks, [fallback]);
  assert.deepEqual(w.titles, ['Lunch at Cliffside Diner']);
  assert.equal(w.fleeting, true);
  assert.equal(w.scope, k.trip);
  assert.deepEqual(k.agent.reminders, [], 'annai says nothing itself online: she does');
  assert.deepEqual(await made(k), [['plan:lunch:ended', 0, false]], 'an end found by a fresh fix in an ordinary look is not late');
  // Once: still there, nothing more; its end moved later after it fired, nothing more.
  await k.stay(CLIFF, at('13:10'), at('13:11'));
  await k.ws.patch(k.trip, '/plan/lunch.json', { end: { at: iso('13:30'), tz: LA } }, { author: 'shiori' });
  await k.settle();
  await k.stay(CLIFF, at('13:31'), at('13:32'));
  assert.equal(endWakes(k).length, 1);
  k.live.dispose();
});

test("a wake with an end and another firing beside it isn't fleeting: both reasons, both fallbacks (plan ahead, part 2, §3.4)", async () => {
  // Her own watch for 13:00 fires in the same look as the end.
  const k = await liveKit({ plan: PLAN });
  const watch = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('13:00') }, fallback: 'Tea time.' });
  await arrive(k);
  await k.stay(CLIFF, at('12:59'), at('13:00'));
  const w = k.agent.wakes.at(-1);
  assert.equal(w.text, `Your watch ${watch.id} (at Fri 2026-11-27 13:00 (GMT-8)) fired: the time came: Fri 2026-11-27 13:00 (GMT-8). Its reminder: "Tea time." ${endText(66)}.`);
  assert.deepEqual(w.fallbacks.map((/** @type {any} */ r) => [r.watch, Boolean(r.cue)]), [[watch.id, false], ['plan:lunch:ended', true]]);
  assert.equal(w.fleeting, undefined);
  k.live.dispose();
});

test("an item with a piece: its end is annai's own line, said, with no wake and no model, online and offline", async () => {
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
    assert.deepEqual(k.agent.reminders.slice(1), [line(k)], `annai's line (online: ${online}), not aloud-forced: a voiced Live session shows it on its card`);
    assert.equal(k.agent.wakes.length, wakes, 'nobody is woken');
    k.sensors.online(true);
    await k.settle();
    assert.equal(k.agent.wakes.length, wakes, 'nothing was held for the connection');
    assert.deepEqual(await made(k), [['plan:lunch:ended', 0, !online]]);
    k.live.dispose();
  }
});

test("offline, any end is annai's own line and nothing is held: the connection coming back wakes nobody for it; beside another firing, the held text has the other's reason only (plan ahead, part 2, §3.4)", async () => {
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

test("an end is made only with annai in front: a hidden look doesn't make it; a catch-up's look before its fix (the fix from before annai went away) doesn't, and a page that leaves before the fix makes nothing; coming back still there within the hour, the catch-up delivers it late (plan ahead, part 2, §2.4)", async () => {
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
  assert.equal(endWakes(k).length, 0);
  // Back at 13:07, still inside: the catch-up's first look (where they were) makes nothing; the first fix does, late by 7 min.
  await k.to(at('13:07'));
  k.sensors.visible(true);
  await k.settle();
  assert.equal(endWakes(k).length, 0, "the catch-up's first look");
  await k.fix(at('13:07:05'), CLIFF);
  const [w] = endWakes(k);
  assert.equal(w.kind, 'catch-up');
  assert.match(String(w.text), /^Catch-up: annai was off screen for [^.]* \(since 13:02\)\. Plan: the planned time of "Lunch at Cliffside Diner" \(12:00–13:00\) is over, and the user is still there; next on the plan: "Gull Point" \(14:30\), 14\.2 km away in a straight line, about 24 min by car, to leave by 14:06: about 59 min free before then\. The on-the-day skill says what to say \(late by 7 min: annai was off screen\)\.$/);
  assert.equal(w.fleeting, true);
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
    assert.deepEqual(await made(k), [], hhmm);
    k.live.dispose();
  }
});

// The end reads no time of the arrival (Q-BM's recommended form: no rule). The 12:45 case is where most ends are heard: at the table since noon, the phone
// pocketed before the arrival's 2 minutes, a glance at 12:45 (annai makes the arrival then), and the end at 13:00.
test("an end comes however long after its arrival was made: two minutes, or 15 min when annai made the arrival on coming back (plan ahead, part 2, §2.1)", async () => {
  // Arrived at 12:54 to 12:58, so the arrival is made two minutes before the end.
  const just = await liveKit({ plan: PLAN });
  await just.stay(CLIFF, at('12:54'), at('12:58'));
  assert.ok((await just.events(['trigger.fired'])).some((/** @type {any} */ e) => e.data.watch === 'plan:lunch:arrived'), 'arrived');
  await just.stay(CLIFF, at('12:59'), at('13:10'));
  assert.deepEqual(await made(just), [['plan:lunch:ended', 0, false]]);
  assert.equal(endWakes(just).length, 1);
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
  assert.ok((await back.events(['trigger.fired'])).some((/** @type {any} */ e) => e.data.watch === 'plan:lunch:arrived'), 'arrived, on coming back');
  assert.equal(endWakes(back).length, 0, 'not before its end');
  await back.to(at('13:00'));
  assert.deepEqual(await made(back), [['plan:lunch:ended', 0, false]]);
  assert.equal(endWakes(back).length, 1);
  back.live.dispose();
});

test("no end for one who arrives after it, or with GPS off (plan ahead, part 2, §2.1)", async () => {
  // Arriving at 13:10: the arrival's window ended at 13:00, so no arrival, and no end as they sit down.
  const late = await liveKit({ plan: PLAN });
  await late.stay(CLIFF, at('13:10'), at('13:30'));
  assert.deepEqual(await made(late), []);
  late.live.dispose();
  // GPS turned off after the arrival: no fix, no moment, at its end or after.
  const gps = await liveKit({ plan: PLAN });
  await arrive(gps);
  await gps.live.setLive(false);
  await gps.settle();
  await gps.to(at('13:30'));
  assert.deepEqual(await made(gps), []);
  assert.equal(endWakes(gps).length, 0);
  gps.live.dispose();
});

test("an end while another conversation is open is annai's own line in the trip's conversation and no wake kept there (plan ahead, part 2, §3.4)", async () => {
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

test("an end found with a note the user opened from a notification isn't fleeting: the note still reaches her (plan ahead, part 2, §3.4)", async () => {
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
  const [w] = endWakes(k);
  assert.equal(w.kind, 'catch-up');
  assert.ok(String(w.text).includes('The user opened the reminder "Tea time." from its notification at 13:03.'), w.text);
  assert.equal(w.fleeting, undefined, 'quiet hours would drop a fleeting wake, and the note with it');
  k.live.dispose();
});

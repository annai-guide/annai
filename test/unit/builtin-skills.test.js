import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadBuiltinSkills, BUILT_IN } from '../../src/plugins/skills/index.js';

const read = async (/** @type {string} */ p) => readFile(new URL(`../..${p}`, import.meta.url), 'utf8').catch(() => null);

test("Shiori's own skills are SKILL.md files in skills/, in the format third parties use (spec §19, §5.1)", async () => {
  const skills = await loadBuiltinSkills(read);
  assert.deepEqual(skills.map((s) => s.name), BUILT_IN);
  assert.deepEqual(BUILT_IN, ['driving-companion', 'replanning', 'plan-a-trip', 'prepare-a-day', 'on-the-day']);
  for (const s of skills) {
    assert.ok(s.description.length > 20, s.name);
    assert.doesNotMatch(s.text, /^---/);
  }
  assert.match(skills[0].text, /^# Driving companion\n/);
  assert.match(skills[1].description, /off plan or running late/);
});

test('a built-in skill that is missing is left out; the others still load', async () => {
  const skills = await loadBuiltinSkills(async (p) => (p.includes('replanning') ? null : read(p)));
  assert.deepEqual(skills.map((s) => s.name), ['driving-companion', 'plan-a-trip', 'prepare-a-day', 'on-the-day']);
});

test("the plan-a-trip skill gives a booking no status and says nothing of confirming one: annai writes the field itself (booking-fill-next)", async () => {
  const skill = (await loadBuiltinSkills(read)).find((s) => s.name === 'plan-a-trip');
  assert.ok(skill);
  assert.doesNotMatch(skill.text, /status|confirms a booking/i);
});

// A meal's kind is "meal" (or "restaurant"), said as a rule, not an example: Prepare this day asks a meal with no end for its piece and other places only
// by those words (prepares, src/core/plan.js; the gaps-next review: a "lunch" or "dinner" kind was never marked), and no list of words in the code can
// cover the languages she writes in. A rental car's is "car", which prepares never asks (the skill gives a car no other places); a car written with a word of
// her own ("rental car") is asked as a stop, a Deferred kind entry (docs/limitations.md). An item keeps its own word on any booking, so a shuttle or a bag
// drop on a flight's confirmation is not read as the flight (2026-12-23); the line never says a booked item's kind is its booking's (the design check of the
// gaps-next re-review: that clause gave a meal on a stay's booking two answers).
test("the plan-a-trip skill's line on a plan item's kind is pinned, and each kind it names is a word of the reminders' table (a stay with no place still gets \"coming up\", so it says no leave or running-late reminder, not none); a meal's is \"meal\" and a rental car's \"car\", as Prepare this day's gaps read them (U312)", async () => {
  const { KINDS } = await import('../../src/core/plan.js');
  const skill = (await loadBuiltinSkills(read)).find((s) => s.name === 'plan-a-trip');
  const line = skill?.text.split('\n').find((l) => l.startsWith('- kind is "flight"'));
  assert.equal(line, `- kind is "flight" for a flight, "rail" for a train, "ferry", "bus" or "coach" for those rides, and "lodging" for a stay's check-in or check-out: annai times reminders by these (a flight's leave reminder aims at the airport 2 hours early; a stay gets no leave or running-late reminder). A meal's is "meal", a rental car's or a taxi's "car", a shuttle's "bus", a bag drop's "other", whatever booking it is on; anything else takes a word of your own.`);
  for (const w of [...String(line).matchAll(/"([^"]+)"/g)].map((m) => m[1])) assert.ok(KINDS.has(w), w);
});

test("the prepare-a-day skill (plan ahead): its kind words are words of the reminders' table, and its \"about 1 km\", like her instructions' line on a piece, is the spot's circle (SPOT_M), so the three can't drift apart; the arriving line is for a stop, which a spot is not; and the words the real check showed it needs are pinned", async () => {
  const { KINDS } = await import('../../src/core/plan.js');
  const { SPOT_M } = await import('../../src/core/live/plan-watches.js');
  const { CORE } = await import('../../src/core/agent/instructions.js');
  const skill = (await loadBuiltinSkills(read)).find((s) => s.name === 'prepare-a-day');
  assert.ok(skill);
  assert.match(skill.description, /prepare a day or a drive ahead/);
  assert.match(skill.text, /^# Preparing a day\n/);
  // Every kind word the skill writes is a word of the table, so a later edit can't have her write a kind the reminders don't read.
  const kinds = [...skill.text.matchAll(/"?kind"?:? *"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(kinds.includes('spot'));
  for (const w of kinds) assert.ok(KINDS.has(w), w);
  const km = SPOT_M / 1000;
  // A spot's piece is said within its circle, never "on arriving": the skill says arriving is for a stop, which a spot is not.
  assert.match(skill.text, /- on arriving, for a stop \(an item with a place with lat and lng that isn't a spot\);/);
  assert.match(skill.text, new RegExp(`on coming within about ${km} km of it, for a spot`));
  // A place with a name and no lat and lng has no arrival to see: its piece is said at the item's start (pieceMoment), as for an item with no place.
  assert.match(skill.text, /- at its start, for an item with no place, or a place with no lat and lng \(no arrival can be seen there\)\./);
  assert.match(skill.text, new RegExp(`A spot's piece starts about ${km} km before it`));
  const line = CORE.split('\n').find((l) => l.startsWith('- A plan item may carry "piece"'));
  assert.equal(line, `- A plan item may carry "piece": words you wrote ahead that annai says there by itself, word for word, with no model: on arriving at a stop; for kind "spot" (a place passed on the road), on coming within about ${km} km of it; at its start when it has no place. You aren't woken for it. The prepare-a-day skill says how to write them.`);
  // What the real check on two real models needed said (2026-11-30): a length in words and characters (asked in seconds, pieces came a third to half too
  // short), a file name like the other items' and never the item's time, a patch and never a write or an edit for an item already there, the spacing as
  // a check made before writing, the writing as the point of preparing (pinned once, with the walk's start, in part 4's test below), and a closing that
  // names what was written.
  assert.match(skill.text, /Four or five sentences, about 60 to 90 words \(Japanese about 150 to 250 characters, five or six sentences\)/);
  assert.match(skill.text, /No opening hours or prices/);
  assert.doesNotMatch(skill.text, /seconds spoken/);
  assert.match(skill.text, /one per file: `\/trip\/plan\/<short-name>\.json`, a name like the other items' \(never its time\)/);
  // Every item read, one read each (the named model's real check of 2026-12-08: two runs of six read 5 of the day's 8 items, and the rock got nothing).
  assert.match(skill.text, /1\. `list` \/trip\/plan\/ and `read` every item of the day in time order, one read each, none left out, their file names too\./);
  assert.match(skill.text, /An item already there gets one `patch`, never a `write` or an `edit`:/);
  assert.match(skill.text, /Before you write, check what you kept: two spots within 2 km of each other, or one within 1 km of a stop, become one piece on the stop or the first spot/);
  // A meal she adds on the drive is a meal by its kind word, as plan-a-trip's (Prepare this day's gaps read a meal by it: U312).
  assert.match(skill.text, /Somewhere they will stop and spend time is an ordinary item, not a spot; a meal's kind is "meal"\./);
  assert.ok(KINDS.has('meal'));
  assert.match(skill.text, /name each spot you added[^\n]*If you wrote nothing, say so\./);
  // Where to look is said as an instruction, with no sentence for her to repeat (LESSONS, "Never quote words for a model to say").
  assert.match(skill.text, /it says where to look first \(which side, ahead, what it looks like\), then what it is, then the story/);
  // A piece is said again once when its item gains or loses a place or a spot becomes a stop, which the old "one is said once" left out (re-review 2's P4);
  // and, since plan ahead part 3, when its place moves or is renamed (an arrival is spent for the place it was made at), on arriving there. Each case
  // names its own moment (the final review's finding 1): a spot's is within about 1 km, an item with no place's is its start; not all "on arriving there".
  // Since 2026-12-08 (docs/lessons-full.md) her patch that renames the place, or takes it away, takes off what was found for the old place (the piece too,
  // written for it) and the place's lat, lng and address, unless it gives them again (withNewPlace).
  assert.match(skill.text, /but giving its item a place, moving or renaming a stop's place \(swap_place too\), or turning a spot into a stop says it once more, on arriving there \(not when they switch to another place and back before reaching it\); taking its place away says it at the item's start, and turning a stop into a spot, within about 1 km of it\. Your patch that renames its place or takes it away takes off its why, hours, piece and other places, and the place's lat, lng and address, unless the same patch gives them again\./);
  // The Itinerary's name is the app's own word in each language: the skill's copy is checked against the rows of the three words' files, so a retranslation of that one word fails this until the skill is edited by hand (SKILL.md is static).
  const ownWord = async (/** @type {string} */ lang) => {
    const row = String(await read(`/l10n/${lang}.tsv`)).split('\n').map((l) => l.split('\t')).find((c) => c[2] === 'Itinerary');
    return row?.[3];
  };
  assert.equal(await ownWord('ja'), '旅程');
  assert.equal(await ownWord('zh-Hans'), '行程');
  assert.equal(await ownWord('zh-Hant'), '行程');
  assert.match(skill.text, new RegExp(`in the Itinerary \\(${await ownWord('ja')} in Japanese, ${await ownWord('zh-Hans')} in Chinese\\)`));
  // The replanning skill keeps pieces in step with a moved item.
  const replanning = (await loadBuiltinSkills(read)).find((s) => s.name === 'replanning');
  assert.match(String(replanning?.text), /\n6\. A moved or swapped item's piece may no longer fit \(a time it names, what comes next\): patch it, or take it off with piece: null\.$/);
});

test("the moments' words (plan ahead, part 2): the skill the plan's wakes name is built in, and the skills say the end's conditions, what each wake brings (her add-on: add one thing, don't say annai's line again unless they ask, Quiet sleeps), the arrival's meal and sight lines and the free time, where \"45 minutes\" is FREE_MIN, and the driving companion counts what annai has told them since they stopped; her core instructions say how a picked place is added to the plan (and, since part 3, that one of the other places of the item for this time is switched to, not added) and that a suggested one comes as a card; Koe names only what the wake and the plan say", async () => {
  const { PLAN, planWatches, FREE_MIN } = await import('../../src/core/live/plan-watches.js');
  const { CORE } = await import('../../src/core/agent/instructions.js');
  const { KOE_CORE, KOE_LIVE } = await import('../../src/core/koe/instructions.js');
  const skills = await loadBuiltinSkills(read);
  const skill = skills.find((s) => s.name === 'on-the-day');
  assert.ok(skill);
  assert.match(skill.text, /^# On the day\n/);
  // Its description names the moments and the user's own asks, so she loads it at a moment and on an ordinary "where should we eat?".
  assert.match(skill.description, /arriving at a stop, an item's planned time over/);
  assert.match(skill.description, /where to eat or what to do next/);
  // The wakes that name a skill (an arrival, an item's end) name this one, by its name, and it is built in.
  const LA = 'America/Los_Angeles';
  const place = { name: 'Cliffside Diner', lat: 36.2, lng: -121.9 };
  const [arrived, ended] = ['arrived', 'ended'].map((event) => /** @type {any} */ (planWatches([{ path: '/plan/lunch.json', item: { title: 'Lunch', start: { at: '2026-11-27T12:00:00-08:00', tz: LA }, end: { at: '2026-11-27T13:00:00-08:00', tz: LA }, place } }], new Map(), { fallbackTz: LA }).find((w) => w.when.event === event)).when);
  const fix = { ...place, accuracy: 10, speed: null, heading: null, source: 'gps' };
  const t0 = Date.parse('2026-11-27T12:05:00-08:00');
  const m = (/** @type {number} */ now, /** @type {any} */ o = {}) => ({ now, fix: { ...fix, at: now }, newFix: true, past: false, live: true, activity: 'still', change: null, odometer: 0, stop: null, gap: null, fastEnded: null, fired: () => true, ...o });
  const texts = [PLAN.check(arrived, /** @type {any} */ (m(t0, { stop: { ...place, since: t0 - 3 * 60_000 } })), {})?.text, PLAN.check(ended, /** @type {any} */ (m(Date.parse('2026-11-27T13:04:00-08:00'))), {})?.text];
  for (const text of texts) {
    const named = /The (\S+) skill says what (?:to say|you may add)$/.exec(String(text))?.[1];
    assert.equal(named, 'on-the-day', text);
    assert.ok(BUILT_IN.includes(named), named);
  }
  // "45 minutes" in each skill that says it stands for FREE_MIN, the number the end's wake calls free time from. on-the-day says none: an arrival's
  // free time was counted without the drive to the next stop, and free time is the end's, where her wake says how long.
  assert.equal(FREE_MIN, 45);
  const of = (/** @type {string} */ name) => String(skills.find((s) => s.name === name)?.text);
  for (const name of ['prepare-a-day', 'driving-companion']) {
    const said = [...of(name).matchAll(/(\d+) minutes or more/g)].map((x) => Number(x[1]));
    assert.ok(said.length >= 1, name);
    for (const n of said) assert.equal(n, FREE_MIN, name);
  }
  assert.doesNotMatch(of('on-the-day'), /\d+ minutes/);
  assert.match(of('prepare-a-day'), new RegExp(`A stop followed by ${FREE_MIN} minutes or more before they must leave for the next: say what to do with that time, near there\\.`));
  assert.match(of('driving-companion'), /^## When driving starts\n- Say where the drive goes: /m);
  // An item's end (the design check's option 2): annai's own line at every end, written once, in on-the-day, with its conditions (U195: there and not
  // moving fast, no arrival condition); she is woken after it only to add, with time to fill or nothing more on the plan today (§3.2, U192), arrived or not (U245, "Idea with no arrival seen":
  // the idea also comes when annai is opened at the place after the item's end, not moving fast, with 45 minutes or more free; that it follows the line
  // mid-drive and at a skipped item too: chief's C476), when its piece wasn't said (none, or no arrival seen there to say it: U192, chief's C475), and doesn't say the line again unless they ask. Quiet sleeps there: said where she decides, before what any other personality adds (the rerun: Quiet added an idea 6 of 6 with the
  // rule as the section's last line), and the wake asks nothing (her personality's "answer what's asked").
  assert.match(of('on-the-day'), /At the end of a stop with lat and lng and an end \(not a spot, an all-day item, a flight, train, ferry, bus or coach\), while they are there and not moving fast, annai says its own short line: what is next, how far and when to leave\. When there is time to fill \(your wake says how long\) or nothing more is on the plan today, and the item's piece wasn't said \(it has none, or annai didn't see them arrive\), annai then wakes you in case you have an idea; the wake asks nothing\. A personality that speaks only when asked sleeps, unless what is next isn't on; any other adds one thing annai's line didn't say, and sleeps only when nothing fits\. Don't say its line again unless they ask\./);
  assert.doesNotMatch(of('on-the-day'), /saw them arrive|sleeps here/);
  // Setting off: what annai told them at the end counts as told, as her own words do; where to eat still comes when its line applies (the review's skills-2 2).
  assert.match(of('driving-companion'), /If you or annai have told them what is next since they stopped, only the thing on the way \(and where to eat, when the next line applies\)\./);
  assert.equal(of('on-the-day').match(/its own short line/g)?.length, 1);
  assert.doesNotMatch(of('on-the-day'), /Little time/);
  // The end's watch is made for a timed stop whose place has lat and lng (plan-watches.js: inside `if (place)`, not a spot, not all day, not a carrier) and
  // fires on a fix of now inside its place, whether or not the arrival was made (U195): prepare-a-day and plan-a-trip name it too and say so ("while they are there"),
  // with no arrival condition; a name-only stop, a spot or an all-day item gets none (the review's skills-1 F-A).
  assert.match(of('prepare-a-day'), /At the end of a stop with lat and lng and an end \(not a spot, an all-day item, a flight, train, ferry, bus or coach\), while they are there, annai says its own short line by itself; the on-the-day skill says what it holds\./);
  assert.match(of('plan-a-trip'), /- Give a meal or a visit its end when you know how long it takes: annai says what comes next at the end of a stop with lat and lng and an end \(not a spot, an all-day item, a flight, train, ferry, bus or coach\), while they are there\./);
  for (const name of ['prepare-a-day', 'plan-a-trip']) assert.doesNotMatch(of(name), /saw them arrive/, name);
  // The first paragraph says what each wake brings, and that an arrival gets a word: an item's end is annai's own line, and her add-on's conditions are below.
  assert.match(of('on-the-day'), /annai wakes you at an arrival with where they are \(what is next is in your block\)\. At an item's end annai tells them what is next itself, and may then wake you to add an idea \(below\)\. An arrival gets a word from you/);
  // What the real check found at an arrival (plan ahead, part 2, rows N to Q): no dish no tool returned, no seat or view; a line of history at a sight, always,
  // and what history is: the rerun's lines said what the place is (its height, its look) 6 of 6, though her results had who named it.
  assert.match(of('on-the-day'), /only from a menu or a review of the place itself that a look-up returned now; an article about its town is not one\. Found none: say what kind of place it is from its name, and name no dish, no view and no seat\./);
  assert.match(of('on-the-day'), /- A sight or a visit: always a line of its history or culture, from a look-up you make now \(guide, or an article near here\): who built, owned or named it and when, why it is there, or what it means to people here; its size and looks are not history\. Then what to look at first/);
  assert.doesNotMatch(of('on-the-day'), /what it is and why it matters/);
  // Where to eat on the drive (the rerun: 1 of 6): a condition first, "also" beside the one thing on the way; the meal time between now and when they are
  // due, and that meal nowhere in today's plan, a meal already eaten and one at the stop or later counting as planned (fix round 3, call 29: "no meal is
  // planned from now until then" read as asking for a place to eat right after a planned lunch; fix round 4, call 39: "not" in the parentheses, which read as
  // the cases outside the plan; U245's fix round 7, call 8: the parentheses whole, since "check today's items in /trip/plan/: not eaten already, not at that stop or later"
  // read literally narrowed the items she reads to those), food on the way first and near that stop only when none is (the review's skills-1 F-B to F-D).
  assert.match(of('driving-companion'), /^- When lunch or dinner time falls between now and when they are due at the next stop, and that meal is nowhere in today's plan \(read all of today's items in \/trip\/plan\/, including meals already eaten and items at that stop or later\), also say where to eat: look for food on the way \(nearby, kinds food\), or near that stop when none is on the way, and name one place, as a card with its place\.$/m);
  // At an item's end, free time with a meal time in it: the same condition (fix round 4, call 39: "no meal is planned" read as asking where to eat in the free
  // stretch before a lunch planned after it; U245's fix round 7, call 8: the parentheses rewritten whole, as above).
  assert.match(of('on-the-day'), /^- A meal time falls in it and that meal is nowhere in today's plan \(read all of today's items in \/trip\/plan\/, including meals already eaten and items at the next stop or later\): where to eat\.$/m);
  // Adding a place the traveller picks is her core instructions' (the ordinary ask loaded no skill: 0 of 6): a plan item with its place, a start and an end.
  assert.doesNotMatch(of('on-the-day'), /add it to the plan|Somewhere to go/);
  const add = CORE.split('\n').find((l) => l.startsWith('- When the user picks a place you suggested'));
  // Plan ahead, part 3 (§5.4): one of the other places of the plan item for this time is swapped in, never added as a second item beside the old one;
  // one of another time's item is a new item (a drink now, from the other places of tonight's dinner, is not a switch of dinner).
  assert.equal(add, "- When the user picks a place you suggested and is going there now, add it as its own plan item (an object, in /trip/plan/<short-name>.json, fixed false) with its place (lat and lng), the time they will get there as its start and an end you expect, and say you added it only once the write has gone through. annai then wakes you on arriving, and says what is next at its end. When it is one of the other places of the plan item for this time, use swap_place instead (one of another time's item: add it as above).");
  // Her core instructions' card line: any place she suggests comes as a card with its place, unasked; no plugin's tool named (maps_link is the Go
  // plugin's, which she may not have) and no count with no reason.
  const card = CORE.split('\n').find((l) => l.startsWith('- When you suggest somewhere to go'));
  assert.equal(card, '- When you suggest somewhere to go (to eat, to see, to stop), show each in the same turn as a card with its place, without being asked, with a line on why.');
  assert.doesNotMatch(String(card), /maps_link|\d|at most/);
  // Free time: one thing worth doing (annai's line said what is next and when to leave).
  assert.match(of('on-the-day'), /\n- Free time: one thing worth doing with the time, near here or on the way \(not a spot with a piece: annai tells those\)\.\n/);
  // Koe's line at a moment (6 of 9 first lines at an arrival invented a seat or a view): at an arrival only that they arrived and what is next and when (the
  // skill's "at least what is next and when"); the rest of the place waits for Kokoro.
  for (const koe of [KOE_CORE, KOE_LIVE]) assert.match(koe, /- A reminder or trigger: say simple things at once, naming only what the wake and the plan say\. At an arrival, say that they arrived, and what is next and when, and nothing about the place itself \(its food, seats, view, history\) beyond what the wake and the plan say: the rest of it, and anything that needs judgement, waits for Kokoro's note\./);
});

test("other places' words (plan ahead, part 3, §5): prepare-a-day writes alternatives with why and dated hours, up to five, on every meal and stop it may (or names those left without), and a piece that mentions an item that has them calls it by what it is (a piece names its own place); on-the-day switches without asking first when told a place is closed or full, looking its hours up first when they weren't checked today, and reads the item when asked what else there is; replanning proposes and asks, both with swap_place, a registered tool whose definition says the same three and what follows the swap (the arrival and piece of a place with coordinates before the item's end, the piece at the start of one with a name only)", async () => {
  const skills = await loadBuiltinSkills(read);
  const of = (/** @type {string} */ name) => String(skills.find((s) => s.name === name)?.text);
  const prepare = skills.find((s) => s.name === 'prepare-a-day');
  assert.match(String(prepare?.description), /other places for meals and stops/);
  assert.match(of('prepare-a-day'), /\n## Other places for a meal or a stop\n/);
  // A car is named among the ones that get none: prepares (core plan.js) never asks one, so its mark would never clear (the gaps-next re-review).
  assert.match(of('prepare-a-day'), /- Only on items with a place, fixed false and no booking: not a spot, a stay, a car, a flight, train, ferry, bus or coach\./);
  // Q-BP 1 (how many): pending the user's or chief's answer; the recommended form is written here, in this one line of the skill.
  assert.match(of('prepare-a-day'), /\n- Up to five, fewer where fewer are worth going to: /);
  assert.match(of('prepare-a-day'), /"hours": \{ "text": "…", "checked": "YYYY-MM-DD" \}\. Found none: leave hours out\. Never write hours you didn't find\./);
  assert.match(of('prepare-a-day'), /- "why": one line in the user's language: /);
  assert.match(of('prepare-a-day'), /changes: \{ why: "…", hours: \{ … \}, alternatives: \[ \{ title, place, why, hours, piece \}, … \] \}/);
  // Whose piece: one that mentions another item with other places (the morning stop's "then on to Cliffside Diner"); a place's own piece names it (the
  // final review's finding 1: "in any piece" read as barring Harbour Grill's own piece from naming Harbour Grill).
  assert.match(of('prepare-a-day'), /- A piece that mentions another item that has other places calls that item by what it is \(lunch, the afternoon walk\), not by its place's name: on the day it may be another\. A piece names its own place, as any stop's does\./);
  assert.doesNotMatch(of('prepare-a-day'), /In any piece, call an item/);
  assert.match(of('prepare-a-day'), /name each item that has other places by its own name, one by one, never as a group, and say they are in each item's details, and where to read what annai says at each stop: /);
  // Every meal and stop they spend time at gets other places, or is named in her closing words with why (the real check: 16 of 24 stops covered, two days
  // of six stopped after the first, and nothing said of the rest). Since the named model's rerun (2026-12-07) it is the walk's step 5 and "## After"'s look, pinned below.
  assert.doesNotMatch(of('prepare-a-day'), /Give every such meal and stop other places/);
  // Q-BP 2 (does she switch by herself): chief's decision C373: told a place is closed or full, or a clear "not this one", she switches without asking
  // first and says which; replanning on her own, she proposes and asks. Hours checked on another day are looked up first when she can (the final review's
  // code-1 F6), so she doesn't send them to a place closed today. Asked what else there is, the item's other places come first (the real check: in
  // Japanese she looked places up afresh, 3 of 3, and one run then switched to a place she never named).
  assert.match(of('on-the-day'), /\n- They say it is closed or full, or a clear "not this one": if the item has other places \(read it\), switch to the one that fits best now with swap_place, without asking first \(one tap switches back\), looking its hours up first when they weren't checked today and you can \(web_search, or its own page where nearby or a search gave it\), and say which and why in a sentence; the others are one tap away in its details\. With none, suggest one or two near here\. Asked what else there is, read the item: its other places come first\.\n/);
  assert.match(of('replanning'), /A flexible item with other places \(read it\): when one fits the new plan better \(nearer, open at the new time\), propose it and ask; on a yes, switch with swap_place\./);
  // swap_place is a tool Shiori has (the Files plugin's), and its definition, which is in every request, names the field and when to use it.
  /** @type {any[]} */
  const registered = [];
  const files = await import('../../src/plugins/files/index.js');
  files.activate({ files: {}, helpers: { tsv: () => '' }, tools: { register: (/** @type {any} */ t) => { registered.push(t); return () => {}; } } });
  const swap = registered.find((t) => t.name === 'swap_place');
  assert.ok(swap);
  assert.match(swap.description, /"alternatives"/);
  // The real check's three (fix round 4), in the one text she reads on every ask (on-the-day isn't loaded when she's told "it's full": 0 of 6): told the
  // place is closed or full she switched in 7 of 18 runs and asked "Shall we head there instead?" in the rest; she looked no hours up before a switch (0
  // of 5); asked what else there is, in Japanese she looked places up afresh (3 of 3).
  assert.match(swap.description, /closed or full: then switch without asking first \(one tap switches back\) to the one that fits best, looking its hours up first if not checked today and you can, and say which\./);
  assert.match(swap.description, /Asked what else there is, read the item: its other places come first\./);
  // What follows the swap is told as it is: a place with coordinates gets its arrival and its piece there while the arrival window is open (it ends at the
  // item's end: plan-watches.js inPlace), and the directions (the timetable's legs, Driving's next stop and its Directions need a point; only Open in Maps
  // reaches a place with a name); one with no coordinates has no arrival to fire, so its piece is said at the item's start (pieceMoment: 'start'), unless
  // the swap's look comes 2 minutes or more after it (one before the start is never late): a start piece found 2 minutes late is not said (live.js LATE_MS).
  assert.match(swap.description, /A place with coordinates gets annai's arrival and its piece there before the item's end, and the directions; one with no coordinates, its piece at the item's start, or not said by itself if it is switched to 2 minutes or more after the start\./);
  assert.doesNotMatch(swap.description, /the directions follow the new place/);
});

// Plan ahead, part 4 (§7): Prepare this day sends the same ask again after a Stop or a change, and is on today's tab too, so the skill says what a
// second ask does (move her own spots with what moved, do only what is missing or out of date; since the real check of 2026-12-08 a piece is kept unless
// it names what changed in step 4 itself, below, which "out of date" points to) and what today's does (only what is still ahead), at the end of "## When".
// The real check (2026-12-06, on the substitute model) asked for two more: asked again after later stops she said the day was prepared without reading
// it (3 of 4 ended in 1 to 3 calls), never noticed lunch moved (0 of 2) and left pieces naming its old time (0 of 2), so the second ask reads the day
// again as it is and patches what names a change; part-done days were common (9 of 16) and her closing words named what was left in none, so "## After"
// names each gap, a short clause each in a sentence of its own, after one sentence on what she wrote. Her walk starts with no line to the user: one was
// taken out after re-review 3 (with voice on, a speak that was all of her first reply and heard nothing ended her turn, nothing written); the first pin
// keeps it out. Since the real check of 2026-12-08 "## After" opens with the last look (the walk's step 7 never ran: 0 of 12 runs read an item after
// writing and before speaking; she wrote the day in one batch and spoke in the next reply, or spoke between writes): her closing never shares a reply
// with a write, and comes after a reply of reads and the patches they call for, so she also sees a failed patch before she speaks. Its re-read (2026-12-08):
// the patches wait for the reads' results and add only what is missing, the look reaches only what is still ahead (as today's ask does), "If you wrote
// nothing" comes before the question her closing ends on, and that question only when the item has other places. On the named model she never took the
// look (0 of 20 runs over its two placements, step 7 and here). The user's U312 (2026-12-08, "Name gaps, tap fills (Recommended)") answered Q-CX with code:
// annai works out what each meal or stop still lacks (lacks, src/core/plan.js) and her write's result says it, so "## After"'s read goes and one sentence
// points at that result instead; her closing names each item with other places by its own name, never as a group (two English closings had claimed other
// places for their meals and stops that weren't there), and where to read what annai says at each stop, not "the pieces" (two Japanese closings said
// 「ピース」). Neither word is quoted to her: a model repeats quoted words (docs/lessons.md, 2026-11-14 "Her words come in the user's language").
test("prepare-a-day's \"## When\" ends with what a second ask and an ask for today do, its walk starts with no line to the user, and \"## After\" says the result of a write that gives a piece or other places to an item with no booking names what it still lacks, to be filled in with a patch before her closing, which never shares a reply with a write, names items with other places one by one and names each gap (plan ahead, part 4, §7; the user's U312), word for word", async () => {
  const skill = (await loadBuiltinSkills(read)).find((s) => s.name === 'prepare-a-day');
  assert.match(String(skill?.text), /\n## When\nWhen the user asks, before the day or the drive, while there is a connection: the evening before, or days ahead\. For several days, one day after another\.\nA day that already has spots, pieces or other places \(asked again, after they stopped you or after the day changed\): read its items again first, as they are now, not as you remember them\. Move your own spots with what moved, and do only what is missing or out of date \(step 4\)\. Asked for today: only what is still ahead\.\n\n## Walking the day\nPreparing a day means writing plan items, pieces and other places; talking about the day is not preparing it\.\n1\. /);
  // "## After" whole: it is the skill's last section, so the pin runs to the text's end.
  assert.match(String(skill?.text), /\n## After\nYour closing never shares a reply with a write\. A write that gives a piece or other places to an item with no booking says in its result what it still lacks: fill it in with a patch before your closing\.\nThen tell the user in one sentence what you wrote: name each spot you added, name each item that has other places by its own name, one by one, never as a group, and say they are in each item's details, and where to read what annai says at each stop: in the Itinerary \(旅程 in Japanese, 行程 in Chinese\)\. If you wrote nothing, say so\. Then name each item still missing what steps 4 and 5 ask of it, and why, in a short clause each: only what you looked for and couldn't find\. An item's own place you found closed: say so, and, when it has other places, end by asking whether to switch it to the best of them, by name\. When the plan changes later, patch a piece that no longer fits \(a time it names, what comes next\), or take it off\.$/);
  // The look as a sentence goes (0 of 20 on the named model): the write's result carries the gap instead. Her closing's sentence no longer calls them
  // pieces.
  assert.doesNotMatch(String(skill?.text), /`read` again each of the day's meals|Only then tell the user|where to read the pieces/);
});

// The named model's rerun (gemini-3-flash-preview, 2026-12-07; .superpowers/briefs/plan-ahead-4-real2-report.md): the day was whole after one tap in 1 of
// 6 runs. Other places on each meal and stop 15 of 30 (meals 11 of 12, stops 4 of 18: the rock, McWay and the castle mostly without; the walk's steps
// never named other places, and their section named stops only as "a sight, a walk, a beach"), so the walk gives each meal and stop that isn't booked
// its other places in a step of its own (step 5: its rule is pinned, not its examples). Her closing named 0 of 15 missing items on 5 days with gaps, and
// asked again after a Stop she said "prepared" with things missing 2 of 2: she never looked, so the walk ends with a look at each meal, stop and spot
// that patches in what steps 4 and 5 ask, and her closing names only what she looked for and couldn't find (step 7, which "## After" points to). With
// lunch moved, one run rewrote 3 pieces that named no time: a second ask patches only a piece that names what changed, moves her own spots with what
// moved, and leaves the others (pinned above). Twice in 6 she changed the traveller's own breakfast item unasked (once its title and place after a
// search said it was closed): chief's C373 has her propose and ask when she replans on her own, so she changes no item's title, place, times or notes
// unless they asked (her own spots' times may move with the day), and a closed place she finds herself is said and asked about, not switched.
// The named model's real check of those words (2026-12-08; .superpowers/briefs/skill-words-real2-report.md): the traveller's items changed unasked 0 of
// 12, but the day whole after one tap 0 of 6. The look, never taken, moved to "## After"'s first line, and then went for her write's result (U312, pinned above), so the walk ends at step 6. Stops got
// other places 0 of 18 (meals 10 of 12) while the section's examples were all food: it gives a stop's examples too, and looks with nearby's sights at
// the stop (pinned word for word since the re-read of 2026-12-08: a rain clause had taken the meal's "indoors when the plan is outdoors" out, and a
// rain needs a forecast the skill never asks for; the plan's own place says whether it is outdoors, for a meal or a stop). Asked again with lunch moved, one run rewrote all five pieces, three naming no time, and another left
// one naming the old time: step 4 itself keeps a piece unless it names what changed ("## When" had said it, and she follows the numbered steps). A
// closed place was said and never asked about: "## After" has her end on that question, and the section's line points there.
// U312's real check (2026-12-12; .superpowers/briefs/gaps-real-report.md): the booked dinner had its piece after one tap on 4 of 12 days (prepares, core
// plan.js, asks a meal's piece booked or not, and step 4 named only stops "where something is worth saying"), so step 4 names each meal, booked or not;
// and on the second tap she gave the booked dinner other places on 3 of 4 Japanese days, so step 5 says "never" in a sentence of its own.
test("prepare-a-day's walk gives each meal a piece, booked or not, keeps a piece unless it names what changed, gives each meal and stop its other places (a stop's looked for among sights near it) and a booked or fixed item never, and changes no item unasked but for her spots' times; a closed place she finds is asked about, not switched (the named model's rerun, 2026-12-07, its review's fix round 1, and its real checks, 2026-12-08 and 2026-12-12), word for word", async () => {
  const text = String((await loadBuiltinSkills(read)).find((s) => s.name === 'prepare-a-day')?.text);
  assert.match(text, /\n4\. Write a piece on each spot, on each meal with a start time, booked or not, and on each other stop where something is worth saying on arriving: /);
  assert.match(text, / An item that already has a piece keeps it, unless the piece names a time or an item that changed: then patch it\.\n5\. /);
  // Step 5 by its rule: the stops it names as examples may change (the review: "a castle" named the test day's own castle, so it went).
  // "booked or fixed", as the Other places bullet and lacks (core plan.js) read it: a fixed item is given none either.
  assert.match(text, /\n5\. Give its other places \(below\) to each meal, and each stop where they spend time \([^)\n]+\); a booked or fixed item never gets them\.\n6\. An item already there gets one `patch`/);
  assert.match(text, /; piece: null takes one off\. Never change an item's title, place, times or notes unless they asked; your own spots' times may move with the day\.\n\n## Writing a piece\n/);
  assert.match(text, /\(for a meal another kind of food, quick or sit-down; for a stop another viewpoint, a short walk or a beach near it; indoors when the plan is outdoors\)\. Use nearby at the item's place \(kinds sights for a stop\), guide and web_search\.\n/);
  assert.match(text, /\n- If you find the item's own place closed at its time \(they haven't told you\), don't switch it yourself: ask in your closing\.\n/);
  // The rules these replaced don't come back: a second ask's "keep what still fits", a closed place "offered", a closing that names gaps with no look,
  // the section's opening naming which stops get other places (step 5's now), the look as a step of the walk, the second ask's piece rule outside step
  // 4, and a closed place asked about only in a clause.
  assert.doesNotMatch(text, /offer the best of its other places|keep what is written and still fits|only what you can't write|A meal, and a stop where they will spend time|\n7\. |\(step 7\)|Patch only a piece that names|ask about any own place you found closed/);
});

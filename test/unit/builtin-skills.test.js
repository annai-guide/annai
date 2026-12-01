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

test("the plan-a-trip skill's line on a plan item's kind is pinned, and each kind it names is a word of the reminders' table (a stay with no place still gets \"coming up\", so it says no leave or running-late reminder, not none)", async () => {
  const { KINDS } = await import('../../src/core/plan.js');
  const skill = (await loadBuiltinSkills(read)).find((s) => s.name === 'plan-a-trip');
  const line = skill?.text.split('\n').find((l) => l.startsWith('- kind is "flight"'));
  assert.equal(line, `- kind is "flight" for a flight, "rail" for a train, "ferry", "bus" or "coach" for those rides, and "lodging" for a stay's check-in or check-out: annai times reminders by these (a flight's leave reminder aims at the airport 2 hours early; a stay gets no leave or running-late reminder). Anything else takes a word of your own, such as "meal".`);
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
  assert.match(skill.text, /- on arriving, for a stop \(an item with a place that isn't a spot\);/);
  assert.match(skill.text, new RegExp(`on coming within about ${km} km of it, for a spot`));
  assert.match(skill.text, new RegExp(`A spot's piece starts about ${km} km before it`));
  const line = CORE.split('\n').find((l) => l.startsWith('- A plan item may carry "piece"'));
  assert.equal(line, `- A plan item may carry "piece": words you wrote ahead that annai says there by itself, word for word, with no model: on arriving at a stop; for kind "spot" (a place passed on the road), on coming within about ${km} km of it; at its start when it has no place. You aren't woken for it. The prepare-a-day skill says how to write them.`);
  // What the real check on two real models needed said (2026-11-30): a length in words and characters (asked in seconds, pieces came a third to half too
  // short), a file name like the other items' and never the item's time, a patch and never a write or an edit for an item already there, the spacing as
  // a check made before writing, the writing as the point of preparing, and a closing that names what was written.
  assert.match(skill.text, /Four or five sentences, about 60 to 90 words \(Japanese about 150 to 250 characters, five or six sentences\)/);
  assert.match(skill.text, /No opening hours or prices/);
  assert.doesNotMatch(skill.text, /seconds spoken/);
  assert.match(skill.text, /one per file: `\/trip\/plan\/<short-name>\.json`, a name like the other items' \(never its time\)/);
  assert.match(skill.text, /1\. `list` \/trip\/plan\/ and read the day's plan items in time order, their file names too\./);
  assert.match(skill.text, /An item already there gets one `patch`, never a `write` or an `edit`:/);
  assert.match(skill.text, /Before you write, check what you kept: two spots within 2 km of each other, or one within 1 km of a stop, become one piece on the stop or the first spot/);
  assert.match(skill.text, /Preparing a day means writing plan items and pieces; talking about the day is not preparing it\./);
  assert.match(skill.text, /name each spot you added[^\n]*If you wrote nothing, say so\./);
  // Where to look is said as an instruction, with no sentence for her to repeat (LESSONS, "Never quote words for a model to say").
  assert.match(skill.text, /it says where to look first \(which side, ahead, what it looks like\), then what it is, then the story/);
  // A piece is said again once when its item gains or loses a place or a spot becomes a stop, which the old "one is said once" left out (re-review 2's P4).
  assert.match(skill.text, /giving its item a place, taking its place away, or turning a spot into a stop or a stop into a spot says it once more/);
  // The Itinerary's name is the app's own word in each language: the skill's copy is checked against the rows of the three words' files, so a retranslation of that one word fails this until the skill is edited by hand (SKILL.md is static).
  const ownWord = async (/** @type {string} */ lang) => {
    const row = String(await read(`/l10n/${lang}.tsv`)).split('\n').map((l) => l.split('\t')).find((c) => c[2] === 'Itinerary');
    return row?.[3];
  };
  assert.equal(await ownWord('ja'), '旅程');
  assert.equal(await ownWord('zh-Hans'), '行程');
  assert.equal(await ownWord('zh-Hant'), '行程');
  assert.match(skill.text, new RegExp(`the Itinerary by the name the app shows in their language \\(Japanese ${await ownWord('ja')}, Chinese ${await ownWord('zh-Hans')}\\)`));
  // The replanning skill keeps pieces in step with a moved item.
  const replanning = (await loadBuiltinSkills(read)).find((s) => s.name === 'replanning');
  assert.match(String(replanning?.text), /\n6\. A moved or swapped item's piece may no longer fit \(a time it names, what comes next\): patch it, or take it off with piece: null\.$/);
});

test("the on-the-day skill (plan ahead, part 2): the skill the plan's wakes name is a built-in one; each skill's \"45 minutes\" is FREE_MIN; the add-to-plan line writes a plan item the moments reach; her core instructions' card line names no tool and no count", async () => {
  const { PLAN, planWatches, FREE_MIN } = await import('../../src/core/live/plan-watches.js');
  const { CORE } = await import('../../src/core/agent/instructions.js');
  const { KINDS } = await import('../../src/core/plan.js');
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
  const m = (/** @type {number} */ now, /** @type {any} */ o = {}) => ({ now, fix: { ...fix, at: now }, newFix: true, past: false, live: true, activity: 'still', change: null, odometer: 0, stop: null, gap: null, fastEnded: null, fired: () => true, ...o });
  const t0 = Date.parse('2026-11-27T12:05:00-08:00');
  const texts = [PLAN.check(arrived, /** @type {any} */ (m(t0, { stop: { ...place, since: t0 - 3 * 60_000 } })), {})?.text, PLAN.check(ended, /** @type {any} */ (m(Date.parse('2026-11-27T13:04:00-08:00'))), {})?.text];
  for (const text of texts) {
    const named = /The (\S+) skill says what to say$/.exec(String(text))?.[1];
    assert.equal(named, 'on-the-day', text);
    assert.ok(BUILT_IN.includes(named), named);
  }
  // "45 minutes" in each skill that says it stands for FREE_MIN, the number the end's wake calls free time from.
  assert.equal(FREE_MIN, 45);
  const of = (/** @type {string} */ name) => String(skills.find((s) => s.name === name)?.text);
  for (const name of ['on-the-day', 'prepare-a-day', 'driving-companion']) {
    const said = [...of(name).matchAll(/(\d+) minutes or more/g)].map((x) => Number(x[1]));
    assert.ok(said.length >= 1, name);
    for (const n of said) assert.equal(n, FREE_MIN, name);
  }
  assert.match(of('on-the-day'), new RegExp(`- ${FREE_MIN} minutes or more before a fixed item's time: how long they have, and one thing to do with it near here\\. Not at an airport, a station or a port: being early there is the plan\\.`));
  assert.match(of('prepare-a-day'), new RegExp(`A stop followed by ${FREE_MIN} minutes or more before they must leave for the next: say what to do with that time, near there\\.`));
  assert.match(of('driving-companion'), /^## When driving starts\n- Say where the drive goes: /m);
  // A prepared item's end is annai's own line (Q-BJ 1: pending the user's or chief's answer; the recommended form is written here): both skills say so.
  assert.match(of('on-the-day'), /An item with a piece doesn't wake you here: annai says its own short line, what is next, how far and when to leave\./);
  assert.match(of('prepare-a-day'), /At the end of an item with a piece and an end, annai says its own short line by itself: what is next, how far, and when to leave\./);
  assert.match(of('plan-a-trip'), /- Give a meal or a visit its end when you know how long it takes: annai wakes you at its end while they are still there, to say what comes next\./);
  // A place the traveller picks is added as a plan item the moments reach: a place with lat and lng, a start, an end, fixed false; no kind she must pick.
  assert.match(of('on-the-day'), /add it to the plan: its own item, `\/trip\/plan\/<short-name>\.json`, a name like the other items', with its place \(lat and lng\), fixed false, the time they will get there as its start, and an end you expect\./);
  for (const w of [...of('on-the-day').matchAll(/kind "([^"]+)"/g)].map((x) => x[1])) assert.ok(KINDS.has(w), w);
  // Her core instructions' card line: any place she suggests comes as a card with its place, unasked; no plugin's tool named (maps_link is the Go
  // plugin's, which she may not have) and no count with no reason.
  const card = CORE.split('\n').find((l) => l.startsWith('- When you suggest somewhere to go'));
  assert.equal(card, '- When you suggest somewhere to go (to eat, to see, to stop), show each in the same turn as a card with its place, without being asked, with a line on why.');
  assert.doesNotMatch(String(card), /maps_link|\d|at most/);
});

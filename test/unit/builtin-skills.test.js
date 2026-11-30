import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadBuiltinSkills, BUILT_IN } from '../../src/plugins/skills/index.js';

const read = async (/** @type {string} */ p) => readFile(new URL(`../..${p}`, import.meta.url), 'utf8').catch(() => null);

test("Shiori's own skills are SKILL.md files in skills/, in the format third parties use (spec §19, §5.1)", async () => {
  const skills = await loadBuiltinSkills(read);
  assert.deepEqual(skills.map((s) => s.name), BUILT_IN);
  assert.deepEqual(BUILT_IN, ['driving-companion', 'replanning', 'plan-a-trip', 'prepare-a-day']);
  for (const s of skills) {
    assert.ok(s.description.length > 20, s.name);
    assert.doesNotMatch(s.text, /^---/);
  }
  assert.match(skills[0].text, /^# Driving companion\n/);
  assert.match(skills[1].description, /off plan or running late/);
});

test('a built-in skill that is missing is left out; the others still load', async () => {
  const skills = await loadBuiltinSkills(async (p) => (p.includes('replanning') ? null : read(p)));
  assert.deepEqual(skills.map((s) => s.name), ['driving-companion', 'plan-a-trip', 'prepare-a-day']);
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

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

test("the prepare-a-day skill (plan ahead): its kind words are words of the reminders' table, and its \"about 1 km\", like her instructions' line on a piece, is the spot's circle (SPOT_M), so the three can't drift apart", async () => {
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
  // The replanning skill keeps pieces in step with a moved item.
  const replanning = (await loadBuiltinSkills(read)).find((s) => s.name === 'replanning');
  assert.match(String(replanning?.text), /\n6\. A moved or swapped item's piece may no longer fit \(a time it names, what comes next\): patch it, or take it off with piece: null\.$/);
});

// A tool call whose long value was cut while it streamed, on Claude, whose API doesn't check a call's JSON once a tool streams its values as they are
// written (eager_input_streaming, claude-rest): never half a write, and she writes it whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, hear, idleAtOnce } from './agent-kit.js';
import { useClock } from './clock.js';
import { anthropicStandIn } from '../fakes/anthropic-binding.js';
import { ME } from '../../src/core/scopes.js';

const AT = { type: 'anthropic-messages', baseUrl: 'https://api.anthropic.com' };
const CLAUDE = { providerId: 'claude-sonnet-5-6', contextWindow: 1000000, input: ['text', 'image', 'pdf'] };
const NOTE = '土曜日はビクスビー橋から。"霧"の前に着く。\n昼は川辺で、日没はビーチで。\n'.repeat(40);
let n = 0;
/** @param {string} name @param {any} [input] */
const use = (name, input = {}) => ({ type: 'tool_use', id: `toolu_${++n}`, name, input });
/** The tool results the request's last message brings. @param {any} body */
const results = (body) => body.messages.at(-1).content.filter((/** @type {any} */ b) => b.type === 'tool_result');
const DONE = () => [use('speak', { text: 'Saved.' }), use('sleep')];

/**
 * An answer cut halfway through the last call's arguments: its read fails, as a browser's does when the link drops, or (closed) it just ends, as when
 * something between closes it. @param {Response} res @param {boolean} closed
 */
async function dropped(res, closed) {
  const events = (await res.text()).split('\n\n');
  const at = events.flatMap((e, i) => (e.includes('input_json_delta') ? [i] : []));
  assert.ok(at.length > 20, 'its arguments came in pieces');
  const bytes = new TextEncoder().encode(`${events.slice(0, at[at.length >> 1]).join('\n\n')}\n\n`);
  let sent = false;
  const body = new ReadableStream({
    pull(c) {
      if (sent) return closed ? c.close() : c.error(new TypeError('network error'));
      sent = true;
      c.enqueue(bytes);
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
/** What was written, by path: each file's versions. @param {any} k @param {string[]} paths */
const versions = async (k, paths) => Promise.all(paths.map(async (p) => (await k.ws.history(k.trip, p)).length));

for (const closed of [false, true]) {
  test(`a reply cut in the middle of a long note (its stream ${closed ? 'just ends' : 'fails'}) writes nothing, nor runs the whole call before it: it is asked for again, and each file is written once`, async (t) => {
    useClock(t);
    const claude = anthropicStandIn((body) => (results(body).length ? DONE()
      : [use('write', { path: '/trip/notes/first.md', content: 'First.' }), use('write', { path: '/trip/notes/day.md', content: NOTE })]));
    /** @type {(number)[]} what stood in the files when each request went */
    const stood = [];
    /** @type {any} */
    let k = null;
    const fetch = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
      stood.push(...(await versions(k, ['/notes/first.md', '/notes/day.md'])));
      const res = await claude.fetch(url, init);
      return claude.bodies.length === 1 ? dropped(res, closed) : res;
    };
    k = await agentKit([{ ability: AT }], { models: [CLAUDE], fetch });
    k.agent.send('Save my Saturday.');
    await idleAtOnce(k);
    assert.equal(claude.bodies.length, 3, 'the cut one, the same again, and the step after the writes');
    assert.deepEqual(stood, [0, 0, 0, 0, 1, 1], 'nothing was written before the reply came whole');
    assert.equal(await k.ws.readText(k.trip, '/notes/day.md'), NOTE);
    assert.deepEqual(await versions(k, ['/notes/first.md', '/notes/day.md']), [1, 1]);
    assert.deepEqual((await k.events(['tool.call'])).map((/** @type {any} */ e) => e.data.name), ['write', 'write', 'speak', 'sleep']);
    assert.ok(claude.bodies.every((b) => b.tools.every((/** @type {any} */ x) => x.eager_input_streaming === true)));
    for (const b of claude.bodies) assert.deepEqual(b.tools, claude.bodies[0].tools, 'the tools never change inside the turn');
    assert.deepEqual([claude.refused, k.notices], [[], []]);
  });
}

for (const [stop, why] of [['max_tokens', "at the reply's limit"], ['tool_use', 'broken by the model itself']]) {
  test(`a call whose arguments end part-way, ${why}, isn't run: she reads why, and writes the note whole`, async (t) => {
    useClock(t);
    const claude = anthropicStandIn((body) => {
      const got = results(body);
      if (!got.length) return { content: [use('write', JSON.stringify({ path: '/trip/notes/day.md', content: NOTE }).slice(0, 900))], stop };
      return got.at(-1).is_error ? [use('write', { path: '/trip/notes/day.md', content: NOTE })] : DONE();
    });
    const k = await agentKit([{ ability: AT }], { models: [CLAUDE], fetch: claude.fetch });
    k.agent.send('Save my Saturday.');
    await idleAtOnce(k);
    assert.deepEqual(claude.refused, []);
    assert.equal(claude.bodies.length, 3);
    // The cut call goes back with an empty input, which the API takes, and the result that says it didn't run.
    assert.deepEqual(claude.bodies[1].messages.at(-2).content.filter((/** @type {any} */ b) => b.type === 'tool_use').map((/** @type {any} */ b) => b.input), [{}]);
    const [refused] = results(claude.bodies[1]);
    assert.deepEqual([refused.is_error, refused.content], [true, "Error: the input for write wasn't valid JSON."]);
    assert.equal(await k.ws.readText(k.trip, '/notes/day.md'), NOTE);
    assert.deepEqual(await versions(k, ['/notes/day.md']), [1], 'written once, whole');
  });
}

/** A scripted reply that calls tools, then sleeps. @param {...[string, any]} list */
const then = (...list) => ({ toolCalls: [...list.map(([name, input]) => ({ name, input })), { name: 'sleep', input: {} }] });
/** Koe says it is checking, then says Kokoro's note in its own words. */
const KOE = { rules: [
  { match: 'the user wrote', reply: then(['speak', { text: "I'm checking." }]) },
  { match: 'a note from Kokoro', reply: then(['speak', { text: "It's open till ten." }]) },
] };

for (const [name, whole, broken, note] of /** @type {[string, any, any, string][]} */ ([
  ['speak', { text: 'Nepenthe is open till ten.' }, '{"text":"Nepenthe is open till', 'Nepenthe is open till ten.'],
  ['speak', { text: 'Nepenthe is open till ten.' }, ['Nepenthe is open till ten.'], 'Nepenthe is open till ten.'],
  ['show', { card: { type: 'text', title: 'Nepenthe', text: 'Open till ten' } }, '{"card":{"type":"text","title":"Nepen', 'Open till ten'],
  ['ask', { question: 'Shall I book Nepenthe?', options: ['Yes', 'No'] }, '{"question":"Shall I book', 'Shall I book Nepenthe? (Yes, No)'],
])) {
  test(`Koe on, Kokoro's ${name} with ${Array.isArray(broken) ? 'a list for its arguments' : 'broken arguments'} is not passed on as said: she reads why, and her resend reaches Koe (claude-rest)`, async (t) => {
    useClock(t);
    const claude = anthropicStandIn((body) => (results(body).some((/** @type {any} */ r) => r.is_error) ? [use(name, whole), use('sleep')] : results(body).length ? [use('sleep')] : [use(name, broken), use('sleep')]));
    const k = await agentKit([{ ability: AT }], { models: [CLAUDE], fetch: claude.fetch, koe: { type: KOE } });
    k.agent.send('Is Nepenthe open?');
    await idleAtOnce(k);
    const said = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.half === 'kokoro' && e.data.name === name);
    assert.deepEqual(said.map((/** @type {any} */ e) => e.data.ok), [false, true]);
    assert.equal(said[0].data.content, `Error: the input for ${name} wasn't valid JSON.`);
    const notes = (await k.events(['note'])).filter((/** @type {any} */ e) => e.data.why === `gated:${name}`);
    assert.equal(notes.length, 1, 'only the whole call reached Koe');
    assert.ok(notes[0].data.text.includes(note), notes[0].data.text);
    assert.ok((await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === "It's open till ten."), 'the traveller hears the answer');
  });
}

test("the helper's broken calls get the same words and are not run: cut arguments, a list, null (claude-rest)", async (t) => {
  useClock(t);
  const main = anthropicStandIn((body) => (results(body).length ? [use('sleep')] : [use('task', { prompt: 'Save a note.' })]));
  const cut = '{"path":"/trip/notes/a.md","content":"Lunch';
  const helper = anthropicStandIn((body) => (results(body).length ? [{ type: 'text', text: 'done' }] : [use('write', cut), use('write', ['/trip/notes/a.md', 'Lunch']), use('list', 'null')]));
  const fetch = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => (JSON.parse(String(init.body)).model === 'claude-haiku-5-5' ? helper : main).fetch(url, init);
  const k = await agentKit([{ ability: AT }], { models: [CLAUDE], fetch, utility: { ability: AT }, utilityModel: { providerId: 'claude-haiku-5-5', contextWindow: 200000, input: ['text'] } });
  k.agent.send('Have a helper save it.');
  await idleAtOnce(k);
  const ran = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.task);
  assert.deepEqual(ran.map((/** @type {any} */ e) => e.data.content), ['write', 'write', 'list'].map((x) => `Error: the input for ${x} wasn't valid JSON.`));
  assert.deepEqual([main.refused, helper.refused], [[], []]);
  assert.equal(await k.ws.read(k.trip, '/notes/a.md'), undefined);
});

test('a broken memory move while tidying up gets the same words, not "only memory moves", and she moves it then (claude-rest)', async (t) => {
  useClock(t);
  const move = { path: '/me/memory.md', old: '# Memory', new: '# Memory\n- Vegetarian' };
  const hi = then(['speak', { text: 'Hi.' }]);
  const k = await agentKit([[hi, hi, hi, hi, { toolCalls: [{ name: 'edit', input: JSON.stringify(move).slice(0, -5) }] }, { toolCalls: [{ name: 'edit', input: move }] }, { text: 'They are vegetarian.' }]]);
  for (let i = 0; i < 4; i++) {
    k.agent.send(`Hi ${i}`);
    await idleAtOnce(k);
  }
  assert.equal(await k.agent.compact('warm'), true);
  const moves = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'edit');
  assert.equal(moves[0].data.content, "Error: the input for edit wasn't valid JSON.");
  assert.match(await k.ws.readText(ME, '/memory.md'), /Vegetarian/);
});

/** A reply whose end comes ms after the rest of it (the test's clock), a second unless said, so what has arrived is said by then. @param {Response} res @param {number} [ms] */
async function endsLate(res, ms = 1000) {
  const all = await res.text();
  const at = all.indexOf('event: message_delta');
  let pulls = 0;
  const body = new ReadableStream({
    async pull(c) {
      if (!pulls++) return c.enqueue(new TextEncoder().encode(all.slice(0, at)));
      await new Promise((r) => setTimeout(r, ms));
      c.enqueue(new TextEncoder().encode(all.slice(at)));
      c.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const OPEN = 'Nepenthe is open till ten.';
const BOTH = `${OPEN} The beach gate closes at eight.`;
for (const [what, name, broken, after, heard, lines, playMs, held] of /** @type {[string, string, string, [string, any][], string, [string, boolean][], number?, number?][]} */ ([
  ['a speak that breaks after its first sentence: written as far as it was said, above her retry, and she is told', 'speak', `{"text":"${OPEN} The beach gate cl`, [], OPEN, [[OPEN, true], [BOTH, false]]],
  ['a speak that breaks while its line is still playing: stopped at the refusal, and only what was heard is written and told', 'speak', `{"text":"${OPEN} The beach gate cl`, [], 'Nepenthe is…', [['Nepenthe is…', true], [BOTH, false]], 300, 100],
  ['a speak that breaks before a sentence is whole: nothing was heard, so she is told of none', 'speak', '{"text":"Nepenthe is op', [], '', [[BOTH, false]]],
  ['a write that breaks before her line: the line is not cut for it', 'write', '{"path":"/trip/notes/a.md","content":"Lu', [['speak', { text: OPEN }]], '', [[OPEN, false]]],
])) {
  test(`voice on, ${what} (claude-rest)`, async (t) => {
    useClock(t);
    const claude = anthropicStandIn((body) => {
      if (!results(body).length) return [use(name, broken), ...after.map(([n2, i]) => use(n2, i)), use('sleep')];
      return name === 'speak' && results(body).some((/** @type {any} */ r) => r.is_error) ? [use('speak', { text: BOTH }), use('sleep')] : [use('sleep')];
    });
    const fetch = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
      const res = await claude.fetch(url, init);
      return claude.bodies.length === 1 ? endsLate(res, held) : res;
    };
    const k = await agentKit([{ ability: AT }], { models: [CLAUDE], fetch, voice: { playMs } });
    k.agent.send('Is Nepenthe open?');
    await idleAtOnce(k);
    const [refused] = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === name);
    assert.equal(refused.data.content, `Error: the input for ${name} wasn't valid JSON.${heard ? ` They heard "${heard}", so go on from there.` : ''}`);
    assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.text, Boolean(e.data.cut)]), lines);
  });
}

for (const [what, makes, told] of /** @type {[string, number, string][]} */ ([
  ['in the middle of her first sentence', 0, 'The user stopped you after: "Nepenthe is…".'],
  ['before her first sound', 500, 'The user stopped you before you said anything.'],
])) {
  test(`voice on, a speak that ends broken, stopped by a tap ${what}: she listens, as after a whole line, before she goes on (claude-rest)`, async (t) => {
    useClock(t);
    const claude = anthropicStandIn((body) => {
      if (!results(body).length) return [use('speak', `{"text":"${OPEN} The beach gate cl`), use('sleep')];
      return results(body).some((/** @type {any} */ r) => r.is_error) ? [use('speak', { text: 'Sure.' }), use('sleep')] : [use('sleep')];
    });
    const fetch = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
      const res = await claude.fetch(url, init);
      return claude.bodies.length === 1 ? endsLate(res) : res;
    };
    // A second of hers is a second here: a tap's window and the one she listens in keep their lengths beside the reply's held end.
    const k = await agentKit([{ ability: AT }], { models: [CLAUDE], fetch, voice: { playMs: 300, speechIn: ['m-hear'], hears: ['where should we eat'] }, agent: { secondMs: 1000 } });
    const make = k.llm.synthesize;
    k.llm.synthesize = async (/** @type {any} */ c) => { await new Promise((r) => setTimeout(r, makes)); return make(c); };
    k.agent.send('Is Nepenthe open?');
    await until(() => k.agent.state.name === 'speaking');
    assert.equal(k.agent.tap(), 'cut');
    await new Promise((r) => setTimeout(r, 2000)); // past the reply's end
    assert.equal(claude.bodies.length, 1, 'no request goes until they have said it');
    await hear(k, 'where-eat');
    await idleAtOnce(k, 100_000);
    const [refused] = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'speak');
    assert.equal(refused.data.content, `Error: the input for speak wasn't valid JSON. ${told} The user said:`);
    assert.equal(refused.data.heard?.length, 1, 'their words follow the result');
  });
}

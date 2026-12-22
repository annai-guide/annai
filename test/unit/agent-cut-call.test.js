// A tool call whose long value was cut while it streamed, on Claude, whose API doesn't check a call's JSON once a tool streams its values as they are
// written (eager_input_streaming, claude-rest): never half a write, and she writes it whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce } from './agent-kit.js';
import { useClock } from './clock.js';
import { anthropicStandIn } from '../fakes/anthropic-binding.js';

const AT = { type: 'anthropic-messages', baseUrl: 'https://api.anthropic.com', tunables: { eagerInput: true } };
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

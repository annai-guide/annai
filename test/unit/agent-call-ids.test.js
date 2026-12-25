// A call is one call from its first streamed piece to its result, whatever ids its server gives (spec §10.1): servers that end a reply inside a call and never
// give it, that give no id at all, or that give a call no place, through annai's own protocols. vLLM's and mlx_lm's streams are as their public
// source writes them; where a shape is not verified, it says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce } from './agent-kit.js';
import { useClock } from './clock.js';
import { loadGemini } from './gemini-kit.js';
import { sse } from '../../src/core/llm/sse.js';
import { parsePartialJSON } from '../../src/core/llm/partial-json.js';
import { retry } from '../../src/core/llm/retry.js';
import { ProviderError, errorFromResponse } from '../../src/core/llm/contract.js';
import { bodyText } from '../fakes/body.js';
import { activate as responses } from '../../plugins-official/openai-responses/index.js';

/** @typedef {{ name: string, input: any, cut?: boolean }} Call  cut: the reply ends inside it, its arguments cut after CUT_AT */
const CUT_AT = 'at ni';
/** @param {Call} c its arguments, as text */
const argsOf = (c) => { const s = JSON.stringify(c.input); return c.cut ? s.slice(0, s.indexOf(CUT_AT) + CUT_AT.length) : s; };
/** @param {string} s in pieces of 12 characters */
const inPieces = (s) => s.match(/[^]{1,12}/g) ?? [];
/** @param {any[]} events each { type, … } as the event of its name @param {string} [key] */
const eventStream = (events, key = 'type') => events.map((e) => `event: ${e[key]}\ndata: ${JSON.stringify(e)}\n\n`).join('');

/** An answer whose events come 20 ms apart, slower than her sentences play here, so what came whole has been heard by the time its reply ends. @param {string} text */
const slowly = (text) => {
  const events = text.split(/(?<=\n\n)/);
  return new ReadableStream({ async pull(c) { await new Promise((done) => { setTimeout(done, 20); }); const e = events.shift(); if (e) c.enqueue(new TextEncoder().encode(e)); else c.close(); } });
};

/** OpenAI Responses, as vLLM's gpt-oss path writes it up to 0.24.0: a call the reply ends inside gets no output_item.done, and the reply ends response.completed with status
 * incomplete (from 0.25.0 it is given, its arguments cut). ids: a call's id as begun and as done. @param {(n: string) => [string, string]} ids */
const viaResponses = (ids) => (/** @type {Call[]} */ calls, /** @type {number} */ n) => {
  const cut = calls.some((c) => c.cut);
  return eventStream([
    { type: 'response.created', response: { id: `resp_${n}`, store: false } },
    ...calls.flatMap((c, i) => {
      const [begun, done] = ids(`${n}_${i}`);
      const item = { type: 'function_call', id: `fc_item_${n}_${i}`, name: c.name };
      return [
        { type: 'response.output_item.added', output_index: i, item: { ...item, call_id: begun, arguments: '', status: 'in_progress' } },
        ...inPieces(argsOf(c)).map((delta) => ({ type: 'response.function_call_arguments.delta', item_id: item.id, output_index: i, delta })),
        ...(c.cut ? [] : [{ type: 'response.output_item.done', output_index: i, item: { ...item, call_id: done, arguments: argsOf(c), status: 'completed' } }]),
      ];
    }),
    { type: 'response.completed', response: { id: `resp_${n}`, status: cut ? 'incomplete' : 'completed', ...(cut ? { incomplete_details: { reason: 'max_output_tokens' } } : {}), usage: { input_tokens: 10, output_tokens: 5 } } },
  ]);
};
/** OpenAI Responses as llama.cpp wrote it until its 1ba568c5ad (2026-10-20): no output_index, and every call given at the reply's end. @param {Call[]} calls @param {number} n */
const viaLlama = (calls, n) => {
  const item = calls.map((c, i) => ({ type: 'function_call', id: `fc_l${n}_${i}`, call_id: `call_l${n}_${i}`, name: c.name, arguments: argsOf(c), status: 'completed' }));
  return eventStream([
    { type: 'response.created', response: { id: `resp_${n}`, status: 'in_progress' } },
    ...item.flatMap((x) => [
      { type: 'response.output_item.added', item: { ...x, arguments: '', status: 'in_progress' } },
      ...inPieces(x.arguments).map((delta) => ({ type: 'response.function_call_arguments.delta', item_id: x.id, delta })),
    ]),
    ...item.map((x) => ({ type: 'response.output_item.done', item: x })),
    { type: 'response.completed', response: { id: `resp_${n}`, status: 'completed', usage: { input_tokens: 10, output_tokens: 5 } } },
  ]);
};
/** @param {(id: string) => any} own what a call's place in the reply (its index, its id) is written as @param {boolean} [whole] each call comes whole, one a chunk, the reply ending "stop" (mlx_lm.server) */
const viaChat = (own, whole = false) => (/** @type {Call[]} */ calls, /** @type {number} */ n) => {
  const chunk = (/** @type {any} */ delta, /** @type {string | null} */ finish = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  const first = calls.map((c, i) => ({ ...own(`${n}_${i}`), type: 'function', function: { name: c.name, arguments: whole ? argsOf(c) : '' } }));
  return [
    ...(whole ? first.map((x) => chunk({ role: 'assistant', content: '', tool_calls: [x] }))
      : calls.flatMap((c, i) => [chunk({ tool_calls: [first[i]] }), ...inPieces(argsOf(c)).map((x) => chunk({ tool_calls: [{ index: i, function: { arguments: x } }] }))])),
    chunk({}, calls.some((c) => c.cut) ? 'length' : whole ? 'stop' : 'tool_calls'), 'data: [DONE]\n\n',
  ].join('');
};
/** Anthropic Messages: a block the reply ends inside gets no content_block_stop, as its docs say of a strict tool cut at max_tokens (annai sends no strict tool: not verified for its own). @param {Call[]} calls @param {number} n */
const viaMessages = (calls, n) => eventStream([
  { type: 'message_start', message: { id: `msg_${n}`, usage: { input_tokens: 10, output_tokens: 1 } } },
  ...calls.flatMap((c, i) => [
    { type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: `toolu_${n}_${i}`, name: c.name, input: {} } },
    ...inPieces(argsOf(c)).map((x) => ({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: x } })),
    ...(c.cut ? [] : [{ type: 'content_block_stop', index: i }]),
  ]),
  { type: 'message_delta', delta: { stop_reason: calls.some((c) => c.cut) ? 'max_tokens' : 'tool_use' }, usage: { output_tokens: 5 } },
  { type: 'message_stop' },
]);
/** Gemini's interactions: a step the reply ends inside gets no step.stop (not verified: its server's source isn't public). @param {Call[]} calls @param {number} n */
const viaGemini = (calls, n) => eventStream([
  ...calls.flatMap((c, i) => [
    { event_type: 'step.start', index: i, step: { type: 'function_call', id: `gem_${n}_${i}`, name: c.name, arguments: {} } },
    ...inPieces(argsOf(c)).map((x) => ({ event_type: 'step.delta', index: i, delta: { type: 'arguments_delta', arguments: x } })),
    ...(c.cut ? [] : [{ event_type: 'step.stop', index: i }]),
  ]),
  { event_type: 'interaction.completed', interaction: { status: calls.some((c) => c.cut) ? 'incomplete' : 'requires_action' } },
], 'event_type');

/** What each protocol's request holds, in order: her calls ({ id, name, input }) and their results ({ of, text }). @type {Record<string, (body: any) => any[]>} */
const HELD = {
  'openai-responses': (b) => b.input.flatMap((/** @type {any} */ x) => (x.type === 'function_call' ? [{ id: x.call_id, name: x.name, input: JSON.parse(x.arguments) }] : x.type === 'function_call_output' ? [{ of: x.call_id, text: x.output }] : [])),
  'chat-completions': (b) => b.messages.flatMap((/** @type {any} */ m) => (m.tool_calls ? m.tool_calls.map((/** @type {any} */ c) => ({ id: c.id, name: c.function.name, input: JSON.parse(c.function.arguments) })) : m.role === 'tool' ? [{ of: m.tool_call_id, text: m.content }] : [])),
  'anthropic-messages': (b) => b.messages.flatMap((/** @type {any} */ m) => m.content.flatMap((/** @type {any} */ x) => (x.type === 'tool_use' ? [{ id: x.id, name: x.name, input: x.input }] : x.type === 'tool_result' ? [{ of: x.tool_use_id, text: typeof x.content === 'string' ? x.content : x.content[0].text }] : []))),
  gemini: (b) => b.input.flatMap((/** @type {any} */ x) => (x.type === 'function_call' ? [{ id: x.id, name: x.name, input: x.arguments }] : x.type === 'function_result' ? [{ of: x.call_id, text: x.result[0].text }] : [])),
};

/**
 * A model on such a server: it gives the first reply of its plan whose calls the request doesn't show with their results, and a whole call refused again; so one that
 * never sees a result says the same thing again, and one told a whole call was broken makes it again. held: what each request held.
 * @param {string} type @param {(calls: Call[], n: number) => string} write @param {Call[][]} plan
 */
function server(type, write, plan) {
  /** @type {any[][]} */
  const held = [];
  const fetch = async (/** @type {string} */ _url, /** @type {any} */ init) => {
    const has = HELD[type](JSON.parse(bodyText(init)));
    held.push(has);
    let at = 0;
    for (let i = 0; at < plan.length - 1 && plan[at].every((c, j) => has[i + j]?.name === c.name && has[i + plan[at].length + j]?.of === has[i + j].id && (c.cut || !/wasn't valid JSON/.test(has[i + plan[at].length + j].text))); at++) i += 2 * plan[at].length;
    if (held.length > 12) throw new Error('she goes round in circles');
    return new Response(slowly(write(plan[at], held.length)), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  return { ability: { type, baseUrl: 'https://server.test/v1' }, fetch, held };
}

const CARD = { name: 'show', input: { card: { title: 'Nepenthe', text: 'On the cliffs.' } } };
const speak = (/** @type {string} */ text, cut = false) => ({ name: 'speak', input: { text }, ...(cut ? { cut } : {}) });
const WAIT = { name: 'wait', input: { seconds: 5 } };
const SLEEP = { name: 'sleep', input: {} };
const TWO = 'Where to next? The coast road is clear.';
const CUT = `${TWO} The cafe opens at nine.`;
const own = (/** @type {string} */ n) => ({ index: Number(n.split('_')[1]), id: `call_s${n}` });

/** Who the model is: with voice off, one Shiori who speaks, and Koe (a typed line is hers to answer). @type {[string, any][]} */
const WHO = [['voice off', null], ['one Shiori, voice on', { voice: { speechIn: ['m-hear'], hears: [], playMs: 10 } }], ['Koe · Chat, voice on', { voice: { speechIn: ['m-hear'], hears: [], playMs: 10 }, koe: true }]];
const MODEL = { providerId: 'local', contextWindow: 131072, input: ['text'] };
/** The trip's kit with that model, and the protocols the kit has not. @param {ReturnType<typeof server>} s @param {any} who */
async function kitOf(s, who) {
  const k = await agentKit(who?.koe ? [[{ toolCalls: [SLEEP] }]] : [{ ability: s.ability }], { models: who?.koe ? [] : [MODEL], fetch: s.fetch, ...(who ? { voice: who.voice } : {}), ...(who?.koe ? { koe: { type: { ability: s.ability }, input: ['text'], model: MODEL } } : {}) });
  responses({ providers: { register: (/** @type {any} */ x) => { k.llm.types().set(x.type, { ...x, pluginId: 'openai-responses' }); return () => {}; } }, helpers: { sse, parsePartialJSON, ProviderError, errorFromResponse, retry } });
  k.llm.types().set('gemini', { ...loadGemini(), pluginId: 'gemini-api' });
  return k;
}
/** Each call the last request held once, with an id of its own, its own result after its reply's calls. @param {any[]} has @param {Call[][]} plan */
function assertPaired(has, plan) {
  assert.deepEqual(has.map((x) => x.name ?? 'result'), plan.flatMap((calls) => [...calls.map((c) => c.name), ...calls.map(() => 'result')]));
  const ids = has.filter((x) => x.id).map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, 'no two calls of one id');
  let i = 0;
  for (const calls of plan) {
    calls.forEach((_, j) => assert.equal(has[i + calls.length + j].of, has[i + j].id));
    i += 2 * calls.length;
  }
}

/** @type {[string, string, (calls: Call[], n: number) => string][]} */
const SERVERS = [
  ['its own ids (vLLM now)', 'openai-responses', viaResponses((n) => [`call_a${n}`, `call_a${n}`])],
  ['no place on a call, all given at the end (llama.cpp to 2026-10-20)', 'openai-responses', viaLlama],
  ['neither an id nor an index (mlx_lm.server to 0.30.0)', 'chat-completions', viaChat(() => ({ id: null }), true)],
  ['no ids, in pieces (no server known)', 'chat-completions', viaChat((n) => ({ index: own(n).index }))],
];
for (const [who, o] of WHO) {
  for (const [what, type, write] of SERVERS) {
    test(`${who}, a server that gives ${what}: each line is said once and each call has its own result, two in a reply too`, async (t) => {
      useClock(t);
      const plan = [[speak(TWO), CARD], [WAIT, speak('It opens at nine.'), CARD], [speak('See you there.'), SLEEP]];
      const s = server(type, write, plan);
      const k = await kitOf(s, o);
      k.agent.send('Plan the day');
      await idleAtOnce(k, 120_000);
      assert.deepEqual((await k.events(['out.speak'])).filter((/** @type {any} */ e) => e.data.half !== 'kokoro').map((/** @type {any} */ e) => [e.data.text, e.data.cut ?? false]), [[TWO, false], ['It opens at nine.', false], ['See you there.', false]]);
      if (o) assert.deepEqual(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('play ')).map((/** @type {string} */ l) => l.replace(/^play m-say:/, '')), ['Where to next?', 'The coast road is clear.', 'It opens at nine.', 'See you there.']);
      assert.equal(s.held.length, 3);
      assertPaired(/** @type {any[]} */ (s.held.at(-1)), plan.slice(0, 2));
      assert.deepEqual((await k.events(['tool.result'])).filter((/** @type {any} */ e) => !e.data.ok), []);
      assert.deepEqual([k.agent.state.name, k.notices], ['sleeping', []]);
    });
  }

  test(`${who}, a reply that ends inside a call it never gives (vLLM's gpt-oss at the output limit, up to 0.24.0): told once each time, she goes on with no tap; the call before it runs`, async (t) => {
    useClock(t);
    const plan = [[speak(CUT, true)], [CARD, speak(CUT, true)], [speak('It opens at nine.'), SLEEP]];
    const s = server('openai-responses', viaResponses((n) => [`call_a${n}`, `call_a${n}`]), plan);
    const k = await kitOf(s, o);
    k.agent.send('Plan the day');
    await idleAtOnce(k, 120_000);
    assert.equal(s.held.length, 3);
    const has = /** @type {any[]} */ (s.held.at(-1));
    assertPaired(has, plan.slice(0, 2));
    const cuts = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'speak' && !e.data.ok).map((/** @type {any} */ e) => e.data.content);
    assert.equal(cuts.length, 2);
    for (const c of cuts) assert.match(c, o ? /^Error: the input for speak wasn't valid JSON\. They heard "Where to next\? The coast road is clear\.", so go on from there\.$/ : /^Error: the input for speak wasn't valid JSON\.$/);
    assert.deepEqual([has[1].text, has[5].text], cuts);
    assert.deepEqual([has[0].input, has[3].input], [{}, {}], 'half a call is never sent back as one');
    assert.equal((await k.events(['out.show'])).length, 1);
    assert.deepEqual((await k.events(['out.speak'])).filter((/** @type {any} */ e) => !e.data.cut).map((/** @type {any} */ e) => e.data.text), ['It opens at nine.']);
    assert.deepEqual([k.agent.state.name, k.notices], ['sleeping', []]);
  });
}

for (const [type, write] of /** @type {[string, (calls: Call[], n: number) => string][]} */ ([
  ['anthropic-messages', viaMessages], ['openai-responses', viaResponses((n) => [`call_a${n}`, `call_a${n}`])], ['gemini', viaGemini], ['chat-completions', viaChat(own)],
])) {
  test(`${type}: a write the reply ends inside isn't run; the next request holds it with an empty input and why, after the whole one before it, and she writes it`, async (t) => {
    useClock(t);
    const note = (/** @type {string} */ path, cut = false) => ({ name: 'write', input: { path: `/trip/notes/${path}.md`, content: 'The cafe opens at nine.' }, ...(cut ? { cut } : {}) });
    const plan = [[note('a'), note('b', true)], [note('b')], [speak('Saved.'), SLEEP]];
    const s = server(type, write, plan);
    const k = await kitOf(s, null);
    k.agent.send('Save it');
    await idleAtOnce(k, 120_000);
    assert.deepEqual(k.notices, []);
    assertPaired(s.held[1], [plan[0]]);
    assert.deepEqual([s.held[1][1].input, s.held[1][3].text], [{}, "Error: the input for write wasn't valid JSON."]);
    assert.deepEqual([s.held.length, (await k.ws.history(k.trip, '/notes/a.md')).length, (await k.ws.history(k.trip, '/notes/b.md')).length], [3, 1, 1]);
    assert.equal(await k.ws.readText(k.trip, '/notes/b.md'), 'The cafe opens at nine.');
  });
}

/** Gemini's interactions, its safety filter blocking the reply inside its last call: an error event in place of the call's end (composed from a refused request's words; not verified in a stream). @param {Call[]} calls @param {number} n */
const viaBlocked = (calls, n) => eventStream([
  { event_type: 'step.start', index: 0, step: { type: 'function_call', id: `gem_${n}`, name: calls.at(-1)?.name, arguments: {} } },
  ...inPieces(argsOf(/** @type {Call} */ (calls.at(-1)))).map((x) => ({ event_type: 'step.delta', index: 0, delta: { type: 'arguments_delta', arguments: x } })),
  { event_type: 'error', error: { code: 'invalid_request', message: 'The response was blocked due to safety (harmful content).' } },
], 'event_type');

// Each try differs, as a model's does, so no three calls are identical: a server that cuts or blocks every reply inside a call was asked again without end.
for (const [who, o] of WHO) {
  for (const [what, type, write, before] of /** @type {[string, string, (calls: Call[], n: number) => string, Call[]][]} */ ([
    ['is cut inside a call it never gives', 'openai-responses', viaResponses((n) => [`call_a${n}`, `call_a${n}`]), []],
    ['is cut so, after a whole card', 'openai-responses', viaResponses((n) => [`call_a${n}`, `call_a${n}`]), [CARD]],
    ['is blocked for safety inside a call', 'gemini', viaBlocked, []],
    ['is cut inside a call it gives as text', 'chat-completions', viaChat(own), []],
  ])) {
    test(`${who}, ${type}: every reply ${what}, in other words each time: the third ends the turn`, async (t) => {
      useClock(t);
      const s = server(type, (_, n) => write([...before, speak(`Take ${n}. ${CUT}`, true)], n), [[]]);
      const k = await kitOf(s, o);
      k.agent.send('Plan the day');
      await idleAtOnce(k, 120_000);
      assert.equal(s.held.length, 3);
      assert.deepEqual([k.agent.state.name, k.notices.map((/** @type {any} */ x) => x.title)], ['sleeping', ['Shiori stopped: she got stuck']]);
      assert.equal((await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'speak' && !e.data.ok).length, 3);
    });
  }
}

test('cut replies are counted in a row: two, a whole one, two more, and the turn goes on to its end', async (t) => {
  useClock(t);
  const cut = (/** @type {string} */ first) => [speak(`${first} ${CUT}`, true)];
  const plan = [cut('One.'), cut('Two.'), [{ name: 'write', input: { path: '/trip/notes/a.md', content: 'The cafe opens at nine.' } }], cut('Three.'), cut('Four.'), [speak('Saved.'), SLEEP]];
  const s = server('openai-responses', viaResponses((n) => [`call_a${n}`, `call_a${n}`]), plan);
  const k = await kitOf(s, null);
  k.agent.send('Save it');
  await idleAtOnce(k, 120_000);
  assert.deepEqual([s.held.length, k.agent.state.name, k.notices], [6, 'sleeping', []]);
});

test('a reply with words and no call ends the row too: two cut replies, words alone, one more cut, and the turn goes on to its end', async (t) => {
  useClock(t);
  const cut = (/** @type {string} */ first) => [speak(`${first} ${CUT}`, true)];
  const words = `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'Let me try that again.' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`;
  const replies = [cut('One.'), cut('Two.'), null, cut('Three.'), [speak('Saved.'), SLEEP]];
  const s = server('chat-completions', (_, n) => (replies[n - 1] ? viaChat(own)(/** @type {Call[]} */ (replies[n - 1]), n) : words), [[]]); // by request number: words leave no call to see in the next request
  const k = await kitOf(s, null);
  k.agent.send('Save it');
  await idleAtOnce(k, 120_000);
  assert.deepEqual([s.held.length, k.agent.state.name, k.notices], [5, 'sleeping', []]);
});

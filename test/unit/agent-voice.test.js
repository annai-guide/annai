import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, hear, idleAtOnce } from './agent-kit.js';
import { clip, quiet, cat } from './voice-kit.js';
import { useClock } from './clock.js';
import { createTrip } from '../../src/core/scopes.js';
import { ProviderError } from '../../src/core/llm/contract.js';

/** speak, as a model whose arguments stream would send it. @param {string} text @param {any} [more] */
const speakStep = (text, more = {}) => ({ stream: true, toolCalls: [{ name: 'speak', input: { text } }], ...more });
const say = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }] });
/** What played, in order. @param {any} k */
const plays = (k) => k.platform.log.filter((/** @type {string} */ l) => l.startsWith('play ')).map((/** @type {string} */ l) => l.replace(/^play m-say:/, ''));
/** The microphone's openings and closings, in order. @param {any} k */
const mics = (k) => k.platform.log.filter((/** @type {string} */ l) => l.startsWith('mic '));
/** Each call of a tool's result, in order. @param {any} k @param {string} name */
const results = async (k, name) => (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === name);

test('speak plays as the reply streams in, sentence by sentence, then listens; the spoken answer comes back as heard speech (spec §7.1, §10.1)', async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep('There is a taco stand ahead. Want to stop?', { pieceMs: 15 }), say('Great.')]], { voice: { speechIn: ['m-hear'], hears: ['yes the first one'] } });
  let playedBeforeTheCall = -1;
  k.agent.on('event', (e) => { if (e.type === 'tool.call' && e.data.name === 'speak' && playedBeforeTheCall < 0) playedBeforeTheCall = plays(k).length; });
  k.agent.send('Where should we eat?');
  await until(() => k.agent.state.name === 'listening');
  assert.ok(playedBeforeTheCall >= 1, 'the first sentence played before the reply was complete');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.deepEqual(plays(k), ['There is a taco stand ahead.', 'Want to stop?', 'Great.']);
  const [speak] = await results(k, 'speak');
  assert.equal(speak.data.content, 'Said aloud. The user said:');
  const [heard] = await k.events(['heard']);
  assert.deepEqual(speak.data.heard, [heard.data.id]);
  assert.equal(heard.data.answer, speak.data.id);
  const last = k.requests[1].messages.at(-1);
  assert.deepEqual(last.parts.slice(0, 2), [{ type: 'tool_result', id: last.parts[0].id, content: 'Said aloud. The user said:' }, { type: 'text', text: 'yes the first one' }]);
  assert.deepEqual(k.transcribed, ['m-hear']);
  assert.equal(k.agent.state.name, 'sleeping');
  assert.equal(mics(k).at(-1), 'mic close');
  assert.deepEqual(k.platform.sessions, ['playback', 'play-and-record', 'playback', 'playback']);
});

test('sleep in the same reply: she speaks and does not listen; the microphone never opens (spec §7.1)', async (t) => {
  useClock(t);
  const k = await agentKit([[say('Noted.')]], { voice: {} });
  k.agent.send('Dinner is at 6:30');
  await idleAtOnce(k);
  assert.deepEqual(plays(k), ['Noted.']);
  assert.equal(k.platform.opens, 0);
  assert.equal((await results(k, 'speak'))[0].data.content, 'Said aloud.');
  assert.equal((await k.events(['out.speak']))[0].data.voice, true);
  assert.equal(k.agent.state.name, 'sleeping');
});

test('heard nothing: speak stops listening after the silence limit (spec §7.1)', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Anything else?' } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: {} });
  k.agent.send('Thanks');
  await idleAtOnce(k);
  assert.equal((await results(k, 'speak'))[0].data.content, 'Said aloud. Heard nothing (20 seconds).');
  assert.deepEqual(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('mic')), ['mic open', 'mic close']);
});

test('voice off: speak shows a bubble and listens to nothing; the now block says which; voice on asks for first words sooner (spec §6.3, §9.6)', async (t) => {
  useClock(t);
  const off = await agentKit([[say('Here.')]], { voice: { mode: 'off' } });
  off.agent.send('Hi');
  await idleAtOnce(off);
  assert.deepEqual(plays(off), []);
  assert.equal((await results(off, 'speak'))[0].data.content, 'shown');
  assert.match(off.requests[0].tail, /voice: off/);
  const on = await agentKit([[say('Here.')]], { voice: {} });
  /** @type {any[]} */
  const calls = [];
  const call = on.llm.call;
  on.llm.call = (/** @type {any} */ c) => { calls.push(c); return call(c); };
  on.agent.send('Hi');
  await idleAtOnce(on);
  assert.match(on.requests[0].tail, /voice: on/);
  assert.equal(calls[0].firstOutputMs, 15_000);
  assert.equal(typeof calls[0].speech, 'function');
});

test('tapping her while she speaks stops her, keeps where, and opens the microphone; what is said next answers (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep('Bixby Bridge is two miles ahead. It opened in 1932.'), say('OK, the beach.')]], { voice: { playMs: 60, speechIn: ['m-hear'], hears: ['tell me about the beach'] } });
  k.agent.send('What is ahead?');
  await until(() => plays(k).length === 1);
  assert.equal(k.agent.tap(), 'cut');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-lunch');
  await idleAtOnce(k);
  assert.equal((await results(k, 'speak'))[0].data.content, 'The user stopped you after: "Bixby Bridge is…". The user said:');
  assert.ok(!plays(k).includes('It opened in 1932.'));
  assert.equal(k.platform.log.filter((/** @type {string} */ l) => l === 'mic open').length, 1, 'one listening window, from the tap');
  assert.equal(k.requests.length, 2);
});

test('a spoken question answered only in plain text is asked again too, as a typed one is (review a2)', async (t) => {
  useClock(t);
  const k = await agentKit([[{ text: 'Nepenthe is a good choice.' }, say('Nepenthe, on the cliffs.')]], { voice: { playMs: 5, speechIn: ['m-hear'], hears: ['where should we eat'] } });
  assert.equal(k.agent.tap(), 'listening');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-lunch');
  await idleAtOnce(k);
  assert.equal(k.requests.length, 2);
  assert.match(k.requests[1].tail, /The user hasn't been answered/);
  assert.deepEqual((await k.events(['out.speak'])).map((e) => e.data.text), ['Nepenthe, on the cliffs.']);
});

test('a heard segment, once it has come, is not still "speaking": the turn it wakes starts at once (GATHER; the full e2e run)', async (t) => {
  useClock(t);
  const k = await agentKit([[say('Nepenthe.')]], { voice: { playMs: 5, speechIn: ['m-hear'], hears: ['where should we eat'] }, agent: { secondMs: 1000 } });
  assert.equal(k.agent.tap(), 'listening');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-lunch');
  await until(() => k.requests.length === 1, 10_000);
  const heard = (await k.events(['heard']))[0];
  assert.ok(Date.now() - heard.ts < 3000, `${Date.now() - heard.ts} ms after the words came (the cap is 20 s)`);
  await idleAtOnce(k);
});

test('two speaks in one streamed reply: the second plays after the first has listened, never over the open microphone (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[
    { stream: true, toolCalls: [{ name: 'speak', input: { text: 'First thing.' } }, { name: 'speak', input: { text: 'Second thing.' } }] },
    { toolCalls: [{ name: 'sleep', input: {} }] },
  ]], { voice: { playMs: 40, speechIn: ['m-hear'] } });
  k.agent.send('Hi');
  await idleAtOnce(k);
  assert.deepEqual(k.platform.log, ['play m-say:First thing.', 'mic open', 'mic close', 'play m-say:Second thing.', 'mic open', 'mic close']);
});

test('once she is stopped, a later speak in the same reply is not said and does not listen; it shows as a bubble (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[
    { stream: true, toolCalls: [{ name: 'speak', input: { text: 'Bixby Bridge is two miles ahead. It opened in 1932.' } }, { name: 'speak', input: { text: 'Want to stop there?' } }] },
    say('OK, the beach.'),
  ]], { voice: { playMs: 60, speechIn: ['m-hear'], hears: ['tell me about the beach'] } });
  k.agent.send('What is ahead?');
  await until(() => plays(k).length === 1);
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-lunch');
  await idleAtOnce(k);
  const [a, b] = await results(k, 'speak');
  assert.match(a.data.content, /^The user stopped you after: "Bixby Bridge is…"\. The user said:/);
  assert.equal(b.data.content, 'Not said aloud: the user stopped you. It was shown on screen.');
  assert.ok(!plays(k).includes('Want to stop there?'));
  assert.equal(k.platform.log.filter((/** @type {string} */ l) => l === 'mic open').length, 1, 'one listening window, from the tap');
  assert.equal((await k.events(['out.speak']))[1].data.voice, undefined, 'shown, not said');
  assert.equal(k.requests.length, 2);
});

test('tapping her while she sleeps starts listening; the first thing said wakes her; the microphone closes after her turn (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[say('Yes, there is a café ahead.')]], { voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'] } });
  assert.equal(k.agent.tap(), 'listening');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'gas-station');
  await idleAtOnce(k);
  assert.deepEqual(k.requests[0].messages.at(-1).parts.slice(0, 2), [{ type: 'text', text: '[heard]' }, { type: 'text', text: 'is there coffee nearby' }]);
  assert.match(k.requests[0].tail, /woke for: the user spoke/);
  assert.deepEqual(plays(k), ['Yes, there is a café ahead.']);
  assert.equal(mics(k).at(-1), 'mic close');
  assert.equal(k.agent.state.name, 'sleeping');
});

test('a tap nobody speaks into closes after the silence limit; a tap while she listens stops listening; voice off opens typing', async (t) => {
  useClock(t);
  const k = await agentKit([[say('x')]], { voice: {} });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await until(() => k.agent.state.name === 'sleeping', 1000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
  assert.equal(k.requests.length, 0);
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  assert.equal(k.agent.tap(), 'stopped');
  assert.equal(k.agent.state.name, 'sleeping');
  assert.equal(mics(k).at(-1), 'mic close');
  const off = await agentKit([[say('x')]], { voice: { mode: 'off' } });
  assert.equal(off.agent.tap(), 'typing');
});

test('while she thinks, the microphone keeps recording; what is heard reaches her next call as heard while you were thinking (spec §6.1, §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[
    { toolCalls: [{ name: 'speak', input: { text: 'Want tacos?' } }] },
    { delayMs: 120, toolCalls: [{ name: 'list', input: { path: '/trip/' } }] },
    say('Tacos and a coffee, noted.'),
  ]], { voice: { speechIn: ['m-hear'], hears: ['yes please', 'and a coffee'] } });
  k.agent.send('Lunch ideas?');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await until(() => k.requests.length === 2);
  await hear(k, 'gas-station');
  await idleAtOnce(k);
  assert.deepEqual(k.requests[2].messages.at(-1).parts.slice(-2), [{ type: 'text', text: '[heard while you were thinking]' }, { type: 'text', text: 'and a coffee' }]);
  assert.deepEqual((await k.events(['heard'])).map((/** @type {any} */ e) => [Boolean(e.data.answer), Boolean(e.data.meanwhile)]), [[true, false], [false, true]]);
});

test('speech heard while she thinks: her next speak does not wait a silence for an answer; what was said reaches her at once (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[
    { toolCalls: [{ name: 'speak', input: { text: 'Want tacos?' } }] },
    { delayMs: 120, toolCalls: [{ name: 'speak', input: { text: 'Tacos it is.' } }] },
    say('And a coffee, noted.'),
  ]], { voice: { speechIn: ['m-hear'], hears: ['yes please', 'and a coffee'] } });
  k.agent.send('Lunch ideas?');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await until(() => k.requests.length === 2);
  await hear(k, 'gas-station');
  await idleAtOnce(k);
  const second = (await results(k, 'speak'))[1];
  assert.equal(second.data.content, 'Said aloud. Not listening for an answer: the user spoke while you were thinking; it follows.');
  assert.ok(second.data.ms < 80, `it took ${second.data.ms} ms: no silence limit (80 ms here) was waited`);
  assert.deepEqual(k.requests[2].messages.at(-1).parts.slice(-2), [{ type: 'text', text: '[heard while you were thinking]' }, { type: 'text', text: 'and a coffee' }]);
});

test('nothing heard is lost: speech that comes as she goes to sleep starts a new turn (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[
    { toolCalls: [{ name: 'speak', input: { text: 'Anything else?' } }] },
    { delayMs: 120, toolCalls: [{ name: 'sleep', input: {} }] },
    say('Got it, a gas station.'),
  ]], { voice: { speechIn: ['m-hear'], hears: ['no thanks', 'actually find gas'] } });
  k.agent.send('Thanks');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await until(() => k.requests.length === 2);
  await hear(k, 'gas-station');
  await idleAtOnce(k);
  assert.equal(k.requests.length, 3);
  assert.equal((await k.events(['wake'])).length, 2);
  assert.match(JSON.stringify(k.requests[2].messages.at(-1)), /actually find gas/);
  assert.equal(plays(k).at(-1), 'Got it, a gas station.');
});

test('speech still going on when the microphone closes for her to speak is kept, and reaches her (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[
    { toolCalls: [{ name: 'speak', input: { text: 'One moment.' } }] },
    { delayMs: 60, stream: true, toolCalls: [{ name: 'speak', input: { text: 'Here is what I found.' } }] },
    say('And the rest, noted.'),
  ]], { voice: { speechIn: ['m-hear'], hears: ['ok', 'and also'] } });
  k.agent.send('Find a park');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await until(() => k.requests.length === 2);
  k.platform.mic.feed(cat(quiet(0.3), (await clip('gas-station')).subarray(0, 12_000)), 16_000); // mid-sentence when she starts to speak
  await idleAtOnce(k);
  assert.deepEqual(k.requests[2].messages.at(-1).parts.slice(-2), [{ type: 'text', text: '[heard while you were thinking]' }, { type: 'text', text: 'and also' }]);
});

test('a reply that breaks off mid-speak stops what it had begun; the next model says its own, whole (spec §9.6)', async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep('First sentence here. Second one never comes.', { breakAt: 4 })], [say('From the other model.')]], { voice: {} });
  k.agent.send('Hi');
  await idleAtOnce(k);
  assert.equal(plays(k).at(-1), 'From the other model.');
  assert.ok(!plays(k).includes('Second one never comes.'));
  assert.equal((await k.events(['out.speak'])).length, 1);
  assert.equal(k.agent.state.name, 'sleeping');
});

/** What she said aloud, as the log has it: each out.speak line's text, marked when cut. @param {any} k */
const saidAloud = async (k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => `${e.data.text}${e.data.cut ? ' [cut]' : ''}`);

for (const waits of [false, true]) {
  test(`a spoken reply that breaks off on every try (one model, ${waits ? 'its real retry delays' : 'no delays'}): what she said before each break is written once, cut, the last try's too (spec §9.6)`, async (t) => {
    useClock(t);
    const k = await agentKit([[speakStep('First sentence here. Second one never comes.', { breakAt: 4, pieceMs: 20 })]], { voice: {}, waits });
    k.agent.send('Hi');
    await idleAtOnce(k, 120_000);
    assert.equal(k.requests.length, 3, 'one try and its two retries, all broken off');
    assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ["Shiori can't reach her model"]);
    assert.deepEqual(await saidAloud(k), ['First sentence here. [cut]', 'First sentence here. [cut]', 'First sentence here. [cut]'], 'each try said its first sentence before it broke off; each is written, the last one too');
  });
}

test("a spoken reply that breaks off on every try of two models: the last model's words are written too, named by it (spec §9.6)", async (t) => {
  useClock(t);
  const broken = (/** @type {string} */ text) => speakStep(`${text} Second one never comes.`, { breakAt: 4, pieceMs: 20 });
  const k = await agentKit([[broken('Model one says this.')], [broken('Model two says that.')]], { voice: {} });
  k.agent.send('Hi');
  await idleAtOnce(k, 120_000);
  assert.equal(k.requests.length, 6, 'each model, three tries, all broken off');
  assert.deepEqual(await saidAloud(k), [...Array(3).fill('Model one says this. [cut]'), ...Array(3).fill('Model two says that. [cut]')]);
  const by = (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.by?.name);
  assert.deepEqual(by, [...Array(3).fill('model-0'), ...Array(3).fill('model-1')], 'each line names the model whose speech it was');
});

const LONG = 'First sentence here. Second sentence follows. Third one comes last.';

test("the user's Stop while her reply still streams in, during her first sentence: what was heard of it is written once, cut, named by her model (spec §6.7, §10.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep(LONG, { pieceMs: 100 })]], { voice: {} });
  k.agent.send('Hi');
  await until(() => plays(k).length > 0);
  k.agent.interrupt();
  await idleAtOnce(k);
  const lines = await k.events(['out.speak']);
  assert.equal(lines.length, 1);
  assert.deepEqual([lines[0].data.text, lines[0].data.cut], ['First…', true], 'what was heard of her first sentence, cut');
  assert.equal(lines[0].data.by?.name, 'model-0');
  assert.equal(k.requests.length, 1, 'no try after a Stop');
});

test('a speak whose call never ran, cut before it began (a Stop while an earlier call of the reply waits): what was said as it streamed is written once, cut, named by the model that answered (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[{ stream: true, pieceMs: 100, toolCalls: [{ name: 'wait', input: { seconds: 30 } }, { name: 'speak', input: { text: LONG } }] }]], { voice: {} });
  k.agent.send('Hi');
  await until(() => plays(k).length > 0 && k.agent.state.name !== 'speaking');
  await until(() => k.agent.state.name === 'listening' || k.agent.state.name === 'waiting');
  k.agent.interrupt();
  await idleAtOnce(k);
  assert.deepEqual((await results(k, 'speak')).map((/** @type {any} */ e) => e.data.content), ['Stopped by the user.'], 'the call never ran');
  const lines = await k.events(['out.speak']);
  assert.equal(lines.length, 1);
  assert.deepEqual([lines[0].data.text, lines[0].data.cut], ['First sentence here. Second sentence follows. Third one…', true], 'what was said as it streamed before the Stop, cut');
  assert.equal(lines[0].data.by?.name, 'model-0');
});

// A speak call's own line is the record of its words: what began to play for it and isn't said by #say must not be written again as cut speech.
test("a speak whose call ran as a bubble because voice went off while it streamed: its one line, and no cut line for what was said before (spec §10.5)", async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep(LONG, { pieceMs: 100 }), { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { mode: 'on' } });
  k.agent.send('Hi');
  await until(() => plays(k).length > 0);
  await k.voice.choose('off');
  await idleAtOnce(k);
  assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.text, Boolean(e.data.voice), Boolean(e.data.cut)]), [[LONG, false, false]]);
});

test('a Stop between a speak call\'s line and its saying: its one line, and no cut line for what was said as it streamed (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep(LONG, { pieceMs: 100 })]], { voice: {} });
  k.agent.on('event', (e) => { if (e.type === 'out.speak') k.agent.interrupt(); });
  k.agent.send('Hi');
  await idleAtOnce(k);
  assert.ok(plays(k).length > 0, 'a sentence was said as it streamed');
  assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.text, Boolean(e.data.cut)]), [[LONG, false]]);
});

// A line cut while she said it settles nothing she owed (transcript.js reaches; spec §11.3, "a double rather than a loss"): what the traveller heard is in the
// conversation, cut, and a reminder she owed still shows: at worst they have both. Each row failed on the branch before reaches left cut lines out.
const TEA = 'Tea at the pier, 15:30.';
const tea = () => ({ kind: 'trigger', text: 'A reminder came.', fallbacks: [{ watch: 'tea', text: TEA }] });
const SAYS_TEA = 'Time for tea. Second one never comes.';
/** The reminder as the traveller got it: its entries in the log (of scope, the open conversation by default) and the cards that carry it. @param {any} k @param {string} [scope] */
const gotTea = async (k, scope = k.trip) => ({
  entries: (await k.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(scope, { types: ['reminder'] }))).map((/** @type {any} */ e) => e.data.text),
  cards: k.notices.filter((/** @type {any} */ n) => n.body === TEA).length,
});
/** Her lines and the reminder, in the order the log has them: what she said is written (#cutSpeech is awaited) before the reminder's entry. @param {any} k */
const logOrder = async (k) => (await k.events(['out.speak', 'reminder'])).map((/** @type {any} */ e) => e.type);

test("a reminder owed and said as it streams in, the user's Stop during its first sentence: the words heard are written cut, and the reminder shows once, silently (spec §6.7)", async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep(`Time for tea. ${LONG}`, { pieceMs: 100 })]], { voice: {} });
  k.agent.wake(tea());
  await until(() => plays(k).length > 0);
  k.agent.interrupt();
  await idleAtOnce(k);
  assert.deepEqual(await saidAloud(k), ['Time… [cut]'], 'what was heard of her first sentence');
  assert.deepEqual(await gotTea(k), { entries: [TEA], cards: 1 });
  assert.deepEqual(await logOrder(k), ['out.speak', 'reminder'], 'the cut line is written before the reminder');
  assert.ok(!plays(k).includes(TEA), 'a Stop shows it silently');
});

test('a reminder owed and said as it streams in, another conversation opened during its first sentence: the words heard are written cut, and the reminder shows once (spec §6.7)', async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep(`Time for tea. ${LONG}`, { pieceMs: 100 })]], { voice: {} });
  const first = k.trip;
  k.agent.wake(tea());
  await until(() => plays(k).length > 0);
  await k.agent.open(await createTrip(k.ws, { title: 'Kyoto' }));
  await idleAtOnce(k);
  assert.deepEqual((await k.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(first, { types: ['out.speak'] }))).map((/** @type {any} */ e) => `${e.data.text}${e.data.cut ? ' [cut]' : ''}`), ['Time… [cut]'], 'what was heard of her first sentence');
  assert.deepEqual(await gotTea(k, first), { entries: [TEA], cards: 1 });
});

test("a reminder owed and said, every try of the list breaks off after its first sentence: each is written cut, and the reminder shows once beside the card that she can't reach her model (spec §9.6, §6.7)", async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep(SAYS_TEA, { breakAt: 4, pieceMs: 20 })]], { voice: {} });
  k.agent.wake(tea());
  await idleAtOnce(k, 120_000);
  assert.equal(k.requests.length, 3);
  assert.deepEqual(await saidAloud(k), Array(3).fill('Time for tea. [cut]'));
  assert.deepEqual(await gotTea(k), { entries: [TEA], cards: 1 });
  assert.deepEqual(await logOrder(k), [...Array(3).fill('out.speak'), 'reminder'], 'each cut line is written before the reminder');
  assert.ok(k.notices.some((/** @type {any} */ n) => n.title === "Shiori can't reach her model"));
});

test("a reminder owed and said, the list's first tries fail and only the last speaks before it breaks off: that one's words are written cut, and the reminder shows once (spec §9.6, §6.7)", async (t) => {
  useClock(t);
  const k = await agentKit([[{ error: 'network', message: 'down' }, { error: 'network', message: 'down' }, speakStep(SAYS_TEA, { breakAt: 4, pieceMs: 20 })]], { voice: {} });
  k.agent.wake(tea());
  await idleAtOnce(k, 120_000);
  assert.equal(k.requests.length, 3);
  assert.deepEqual(await saidAloud(k), ['Time for tea. [cut]']);
  assert.deepEqual(await gotTea(k), { entries: [TEA], cards: 1 });
  assert.ok(k.notices.some((/** @type {any} */ n) => n.title === "Shiori can't reach her model"));
});

test('a reminder owed and said, the first try breaks off after its first sentence and the next only sleeps: the words are written cut, and the reminder shows once (spec §6.7)', async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep(SAYS_TEA, { breakAt: 4, pieceMs: 20 }), { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: {} });
  k.agent.wake(tea());
  await idleAtOnce(k, 120_000);
  assert.deepEqual(await saidAloud(k), ['Time for tea. [cut]']);
  assert.deepEqual(await gotTea(k), { entries: [TEA], cards: 1 });
});

// cut means "her call for this line never ran", on every line #cutSpeech writes, not only one the speaker stopped mid-text: her voice failing after a whole
// sentence is no stop (Spoken.cut is null), yet the line was heard and its call never ran, so it settles nothing she owed (the design check's probe 2).
test("a reminder owed and said, 'Time for tea.' whole as it streams in, her voice then fails on the second sentence and the stream breaks on every try: the line is written cut, and the reminder shows once (spec §6.7)", async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep('Time for tea. Second sentence follows. Third sentence follows too. Fourth one never comes.', { breakAt: 12, pieceMs: 20 })]], { voice: {} });
  const synthesize = k.llm.synthesize;
  k.llm.synthesize = async (/** @type {any} */ c) => {
    if (c.text.startsWith('Second')) throw new ProviderError('server', 'The voice is down.');
    return synthesize(c);
  };
  k.agent.wake(tea());
  await idleAtOnce(k, 120_000);
  assert.equal(k.requests.length, 3, 'one try and its two retries, all broken off');
  assert.deepEqual(plays(k), ['Time for tea.'], 'her voice said the first sentence whole and failed on the second; it rests for the tries after, which say nothing');
  assert.deepEqual(await saidAloud(k), ['Time for tea. [cut]'], 'the line is flagged cut, though the speaker stopped nothing');
  assert.deepEqual(await gotTea(k), { entries: [TEA], cards: 1 });
  assert.deepEqual(await logOrder(k), ['out.speak', 'reminder'], 'the cut line is written before the reminder');
  assert.ok(k.notices.some((/** @type {any} */ n) => n.title === "Shiori can't reach her model"));
});

// A line cut while she says it, her turn going on (a tap, voice going off), settles nothing either: it was written whole and counted as it was written,
// so what it carried shows at the cut, on a silent card, once, and its entry settles it (U160, "A silent card at the tap"). On main every row showed no
// card and filed no entry (the turn-end look's shape 3). At the cut: the entry comes before her turn's end, which is the last of the turn's records.
const TEA_LINE = 'Time for tea at the pier. It starts at half past three. Bring a coat.';
for (const [row, stream, how, kit] of /** @type {[string, boolean, string, boolean | 'koe'][]} */ ([['a tap', false, 'tap', false], ['a tap as it streams in', true, 'tap', false], ['voice going off', false, 'off', false], ['Kokoro alone, a tap', false, 'tap', true], ['Koe Classic, a tap', false, 'tap', 'koe'], ['Koe Classic, voice going off', false, 'off', 'koe']])) {
  test(`a reminder owed and said, ${row} while she says it: the line stays whole, the reminder shows at once, silently, once (spec §11.3)`, async (t) => {
    useClock(t);
    const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
    const speak = { ...(stream ? { stream: true, pieceMs: 15 } : {}), toolCalls: [{ name: 'speak', input: { text: TEA_LINE } }, { name: 'sleep', input: {} }] };
    const k = kit === 'koe' ? await agentKit([{ rules: [{ match: '.', reply: sleep }] }], { koe: { talk: [speak] }, voice: { playMs: 1000 }, halves: true })
      : await agentKit([[speak, sleep]], { voice: { playMs: 1000 }, halves: kit });
    k.agent.wake(tea());
    await until(() => plays(k).length > 0);
    if (how === 'tap') assert.equal(k.agent.tap(), 'cut');
    else await k.voice.choose('off');
    await idleAtOnce(k, 20_000);
    assert.deepEqual(await saidAloud(k), [TEA_LINE], 'her line, whole');
    assert.deepEqual(await gotTea(k), { entries: [TEA], cards: 1 });
    assert.ok(!plays(k).includes(TEA), 'shown, not said over the user');
    assert.equal((await k.events(['reminder', 'turn.end'])).at(-1)?.type, 'turn.end', 'at the cut: its entry is written before her turn ends');
    assert.equal(kit === 'koe' ? k.sent['model-koet'].length : k.requests.length, 1, 'she is not asked again');
  });
}

// Kokoro's immediate note cuts in on Koe's whole line that says the reminder: the cut is as a tap's (the line was written whole and counted), so the reminder
// shows at once, silently, once; Koe's next line says the note. On main it showed nothing (the design check's N).
test("a reminder owed and said in Koe's whole line, Kokoro's immediate note cutting in while it plays: the reminder shows at once, silently, once (spec §11.3)", async (t) => {
  useClock(t);
  const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
  const k = await agentKit([{ rules: [{ match: '.', reply: sleep }] }], {
    koe: { talk: [say(TEA_LINE), say('One more thing: the pier car park is full.'), sleep] }, voice: { playMs: 1000 }, halves: true,
  });
  k.agent.wake(tea());
  await until(() => plays(k).length > 0);
  await k.agent.channel.send('kokoro', 'The pier car park is full.', 'immediate', 'tool', undefined, undefined, 'The pier car park is full.');
  await idleAtOnce(k, 20_000);
  assert.deepEqual(await saidAloud(k), [TEA_LINE, 'One more thing: the pier car park is full.'], 'her line whole, then the note');
  assert.deepEqual(await gotTea(k), { entries: [TEA], cards: 1 });
  assert.ok(!plays(k).includes(TEA), 'shown, not said over the user');
  assert.equal((await k.events(['reminder', 'turn.end'])).at(-1)?.type, 'turn.end', 'at the cut: its entry is written before her turn ends');
});

// The two cuts the rule leaves as on main: her question aloud, cut, stays on screen with its buttons and counts as shown (the answer settles the reminder, no
// card of annai's), and a note's cut-in while her reply still streams a speak makes the call never run, so the reminder stays owed for the call that goes again (E1,
// E2 of the design check: no card at the cut; if she then only sleeps, annai says it at the turn's end, once; if her next line says other words it settles the
// reminder, as on main: the open row "A line of Shiori's that doesn't carry a reminder or Kokoro's note still settles it").
test('a reminder owed and her question said aloud, a tap while she asks it: the question stands, with its buttons, and no card of annai\'s comes (spec §10.4, §11.3)', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'ask', input: { question: 'Stop there for lunch?', options: ['Yes', 'No'] } }] }, say('Lunch it is.')]], { voice: { playMs: 1000 } });
  k.agent.wake(tea());
  await until(() => plays(k).length > 0);
  assert.equal(k.agent.tap(), 'cut');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(await gotTea(k), { entries: [], cards: 0 }, 'nothing of annai\'s at the cut: the question was written whole');
  assert.equal((await k.events(['out.ask'])).length, 1, 'the question stands, with its buttons');
  k.agent.send('Yes');
  await idleAtOnce(k, 20_000);
  assert.deepEqual(await gotTea(k), { entries: [], cards: 0 }, 'as on main, her question counted as reaching the user: nothing of annai\'s after the answer either');
  assert.equal((await k.events(['out.ask'])).length, 1, 'asked once');
});

test('a reminder owed and said as it streams in, a note cutting in during its first sentence, then she only sleeps: no card at the cut; annai says the reminder at her turn\'s end, once (spec §11.3; a guard: the branch\'s first fix showed a card at the cut)', async (t) => {
  useClock(t);
  let requests = 0;
  /** @type {() => void} */
  let release = () => {};
  const rerun = new Promise((r) => { release = () => r(undefined); });
  const k = await agentKit([[speakStep(TEA_LINE, { pieceMs: 100 }), { toolCalls: [{ name: 'sleep', input: {} }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { playMs: 1000 }, hold: async () => { if (++requests === 2) await rerun; } });
  k.agent.wake(tea());
  await until(() => plays(k).length > 0, 60_000);
  k.agent.cutIn();
  await until(() => requests === 2, 60_000); // the call goes again; its answer is held
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(await gotTea(k), { entries: [], cards: 0 }, 'nothing of annai\'s at the cut: the call that goes again still owes it');
  release();
  await idleAtOnce(k, 60_000);
  const said = await saidAloud(k);
  assert.equal(said.length, 1, 'what was heard of her first sentence, written cut');
  assert.match(said[0], /^Time.* \[cut\]$/);
  assert.deepEqual(await gotTea(k), { entries: [TEA], cards: 1 }, 'once, at her turn\'s end');
  assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => Boolean(e.data.aloud)), [true], 'said aloud: annai\'s entry says so');
  await until(() => plays(k).includes(TEA), 20_000); // annai says it, after her turn's own speech
  assert.equal(k.requests.length, 2, 'the call went again');
});

// The cut shows what her turn still owes whatever her line says: annai can't tell what a line carried. The design check's M (a tap on her first line, which says
// something else: main lost the reminder, as the turn ended after the line), P6b (a streamed line that voice going off cuts, her next request still to come) and
// P3 (a first line said whole, the tap on the second: the reminder shows beside the line that may have carried it, "a double rather than a loss", Q-DL).
const MENU = 'Here is the menu for tonight, all the fish.';
test("a reminder owed and a first line that doesn't carry it, a tap while she says it: the reminder shows at once, silently, once (spec §11.3)", async (t) => {
  useClock(t);
  const k = await agentKit([[say(MENU)]], { voice: { playMs: 1000 } });
  k.agent.wake(tea());
  await until(() => plays(k).length > 0);
  assert.equal(k.agent.tap(), 'cut');
  await until(() => k.notices.some((/** @type {any} */ n) => n.body === TEA), 20_000); // at the cut, not after her turn went on
  await idleAtOnce(k, 20_000);
  assert.deepEqual(await saidAloud(k), [MENU], 'her line, whole');
  assert.deepEqual(await gotTea(k), { entries: [TEA], cards: 1 });
  assert.ok(!plays(k).includes(TEA), 'shown, not said over the user');
  assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => Boolean(e.data.aloud)), [false], 'silent: annai\'s entry says it was not said');
  assert.equal((await k.events(['reminder', 'turn.end'])).at(-1)?.type, 'turn.end', 'at the cut: its entry is written before her turn ends');
  assert.equal(k.requests.length, 1, 'she is not asked again');
});

test("a reminder owed and a streamed line that doesn't carry it, voice going off while she says it: the reminder shows silently, once (spec §11.3)", async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep(MENU, { pieceMs: 100 }), { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { playMs: 1000 } });
  k.agent.wake(tea());
  await until(() => plays(k).length > 0, 60_000);
  await k.voice.choose('off');
  await idleAtOnce(k, 20_000);
  assert.deepEqual(await saidAloud(k), [MENU], 'her line, whole');
  assert.deepEqual(await gotTea(k), { entries: [TEA], cards: 1 });
  assert.ok(!plays(k).includes(TEA), 'shown, not said (voice is off)');
  assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => Boolean(e.data.aloud)), [false], 'silent: annai\'s entry says it was not said');
});

test("a reminder owed, a first line said whole, then a tap while she says a second line of the same reply: the reminder shows silently, once, beside the lines, a double rather than a loss (spec §11.3, Q-DL)", async (t) => {
  useClock(t);
  const second = 'Second line, the tap comes here, and it runs on a while.';
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Here is the menu for tonight.' } }, { name: 'speak', input: { text: second } }, { name: 'sleep', input: {} }] }]], { voice: { playMs: 1000 } });
  k.agent.wake(tea());
  await until(() => plays(k).includes(second), 20_000);
  assert.equal(k.agent.tap(), 'cut');
  await idleAtOnce(k, 20_000);
  assert.deepEqual(await saidAloud(k), ['Here is the menu for tonight.', second]);
  assert.deepEqual(await gotTea(k), { entries: [TEA], cards: 1 });
  assert.ok(!plays(k).includes(TEA), 'shown, not said over the user');
  assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => Boolean(e.data.aloud)), [false], 'silent: annai\'s entry says it was not said');
  assert.equal(k.requests.length, 1);
});

// A note's cut-in on an ask aloud leaves no flag behind: her next speak in the same reply, which a tap cuts, is the user's cut and is told so (a stale flag told
// her "A note stopped you", though the user had).
test('a note cuts her question aloud, and the user taps on a line that follows it in the same reply: she is told the user stopped her, not a note', async (t) => {
  useClock(t);
  const reply = { toolCalls: [{ name: 'speak', input: { text: 'Let me think.' } }, { name: 'ask', input: { question: 'Stop there for lunch?', options: ['Yes', 'No'] } }, { name: 'speak', input: { text: 'Lunch it is, then. I will book the table for one.' } }, { name: 'sleep', input: {} }] };
  const k = await agentKit([[reply, { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { playMs: 1000 } });
  k.agent.send('Where shall we eat?');
  await until(() => plays(k).includes('Stop there for lunch?'));
  k.agent.cutIn();
  await new Promise((r) => setTimeout(r, 300));
  k.agent.send('Yes');
  await until(() => plays(k).includes('Lunch it is, then.'), 20_000);
  assert.equal(k.agent.tap(), 'cut');
  await idleAtOnce(k, 20_000);
  assert.match((await results(k, 'speak')).at(-1).data.content, /^The user stopped you after: /);
});

// The rule shows; it takes nothing back: a tap that cuts her answer to the user's own line doesn't have her asked again, as the tap is theirs to talk
// (the look's shape 3b: #halt's takeback copied into tap() asked her again and she said it all again).
test("a spoken answer to the user's line, their tap while she says it: she isn't asked again (spec §10.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Yes, the ferry leaves at five from pier two. Bring your ticket.'), say('AGAIN: the ferry leaves at five.'), { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { playMs: 1000 } });
  k.agent.send('When does the ferry leave?');
  await until(() => plays(k).length > 0);
  assert.equal(k.agent.tap(), 'cut');
  await idleAtOnce(k, 20_000);
  assert.equal(k.requests.length, 1);
  assert.deepEqual(await saidAloud(k), ['Yes, the ferry leaves at five from pier two. Bring your ticket.']);
});

// What was never said is nothing to write, and nothing to wait for: her streamed speech begins no utterance behind what annai is saying (a piece, Speaker.begin;
// #streamed), so cutting it can't wait for the piece to end. Measured before the fix (a probe, 3 sentences of 8 s): the card and idle at 24 s; with none playing, at 0.3 s.
test("a spoken reply that breaks off on every try while annai's own piece is being said (Voice.say): nothing of hers was heard, so the card that she can't reach her model comes at once, not when the piece ends (spec §9.6)", async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep(SAYS_TEA, { breakAt: 4, pieceMs: 20 })]], { voice: { playMs: 8000 } });
  await k.voice.unlock();
  const said = k.voice.say('The weather for tomorrow is fine. A little cloud in the morning. Rain by the evening.');
  await until(() => plays(k).length > 0);
  k.agent.send('Hi');
  await idleAtOnce(k); // the kit's own bound (2 s on the test's clock), not a widened one: the piece takes 24 s
  assert.equal(k.requests.length, 3, 'one try and its two retries, all broken off');
  assert.ok(k.notices.some((/** @type {any} */ n) => n.title === "Shiori can't reach her model"));
  assert.deepEqual(await saidAloud(k), [], 'nothing of hers was heard: no line');
  assert.equal(k.voice.speaker.speaking, true, 'the piece is still being said');
  k.voice.speaker.stop();
  await said;
});

// Her streamed speak begins no utterance behind other speech (it is said when its call runs): so the dock, which that utterance had set to Speaking, says
// Thinking while the retry thinks, and not Speaking with nothing said once the piece is over.
test("a spoken reply breaks off while annai's own piece is being said and the retry only thinks: once the piece ends the dock reads Thinking, not Speaking with nothing said (spec §9.6, §16.3)", async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep(SAYS_TEA, { breakAt: 4, pieceMs: 20 }), { delayMs: 10_000, toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { playMs: 2000 } });
  await k.voice.unlock();
  const said = k.voice.say('The weather for tomorrow is fine. A little cloud in the morning.');
  await until(() => plays(k).length > 0);
  k.agent.send('Hi');
  await until(() => k.requests.length === 2);
  assert.equal(k.voice.speaker.speaking, true, 'the piece is still being said while the retry thinks');
  await said;
  await until(() => !k.voice.speaker.speaking);
  assert.equal(k.agent.state.name, 'thinking', 'the piece is over and the retry still thinks: not Speaking with nothing said');
  await idleAtOnce(k, 30_000); // the retry's thinking takes 10 s
  assert.deepEqual(await saidAloud(k), [], 'nothing of hers was heard: no line');
});

// The mirror: her speech comes first and annai's piece queues behind it. Her reply breaks off (once, or twice, the retry's speak held behind the piece) and the retry
// only thinks: the dock reads Thinking from the break, whatever the piece's sound (#silentSpeaking asks about her own streamed speech, not the shared speaker), so it
// does not stay at Speaking after the piece. Before: Speaking, with nothing said, until the next state change.
for (const breaks of [1, 2]) {
  test(`her spoken reply breaks off ${breaks === 1 ? 'once' : 'twice'} with annai's own piece queued behind her speech and the retry only thinks: once the piece ends the dock reads Thinking, not Speaking with nothing said (spec §9.6, §16.3)`, async (t) => {
    useClock(t);
    const k = await agentKit([[...Array(breaks).fill(speakStep(SAYS_TEA, { breakAt: 4, pieceMs: 100 })), { delayMs: 10_000, toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { playMs: 2000 } });
    await k.voice.unlock();
    k.agent.send('Hi');
    await until(() => plays(k).length > 0); // her first sentence is playing
    const said = k.voice.say('The weather for tomorrow is fine. A little cloud in the morning.'); // behind it
    await until(() => k.requests.length === breaks + 1);
    assert.equal(k.voice.speaker.speaking, true, 'the piece is being said while the retry thinks');
    await said;
    await until(() => !k.voice.speaker.speaking);
    assert.equal(k.agent.state.name, 'thinking', 'the piece is over and the retry still thinks: not Speaking with nothing said');
    await idleAtOnce(k, 30_000); // the retry's thinking takes 10 s
  });
}

// A tap while annai's own piece is being said and her speak still streams in behind it stops the piece, and the rest of her speak begins no utterance (#streamed): its call
// writes it as a bubble, "Not said aloud", as for a later speak of the reply, and not whole as said (voice: true) though nothing played.
test("a tap stops annai's own piece while her speak still streams in behind it: her line is a bubble, not marked said, and what the user says next reaches her (spec §10.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep(LONG, { pieceMs: 400 }), say('OK, the beach.')]], { voice: { playMs: 2000, speechIn: ['m-hear'], hears: ['tell me about the beach'] } });
  await k.voice.unlock();
  const said = k.voice.say('The weather for tomorrow is fine. A little cloud in the morning.');
  await until(() => plays(k).length > 0);
  k.agent.send('Hi');
  await until(() => k.requests.length === 1);
  await new Promise((r) => setTimeout(r, 1000)); // her speak is streaming in behind the piece (it takes 4 s)
  assert.equal(k.agent.tap(), 'cut');
  await said;
  await until(() => mics(k).includes('mic open')); // the tap's window, which serves her turn while it works
  await hear(k, 'where-lunch');
  await idleAtOnce(k, 20_000); // her next line takes 2 s to say
  assert.equal((await results(k, 'speak'))[0].data.content, 'Not said aloud: the user stopped you. It was shown on screen.');
  const [line] = await k.events(['out.speak']);
  assert.deepEqual([line.data.text, line.data.voice, line.data.cut], [LONG, undefined, undefined], 'shown, not said');
  assert.ok(!plays(k).includes('First sentence here.'), 'nothing of hers played');
  assert.equal(k.platform.log.filter((/** @type {string} */ l) => l === 'mic open').length, 1, 'one listening window, from the tap');
  assert.ok(k.requests[1].messages.at(-1).parts.some((/** @type {any} */ p) => p.text === 'tell me about the beach'), 'what the user said reaches her');
});

test('ask is spoken too, and a spoken answer answers it; wait listens (spec §7.1)', async (t) => {
  useClock(t);
  const k = await agentKit([[
    { toolCalls: [{ name: 'ask', input: { question: 'Keep the 6:30 dinner?', options: ['Keep it', 'Move it'] } }] },
    { toolCalls: [{ name: 'wait', input: { seconds: 10 } }] },
    { toolCalls: [{ name: 'wait', input: { seconds: 10 } }] },
    { toolCalls: [{ name: 'sleep', input: {} }] },
  ]], { voice: { speechIn: ['m-hear'], hears: ['keep it', 'one more thing'] } });
  k.agent.send('We are late');
  await until(() => k.agent.state.name === 'listening');
  assert.deepEqual(plays(k), ['Keep the 6:30 dinner?']);
  await hear(k, 'first-one');
  await until(() => k.requests.length === 2 && k.agent.state.name === 'listening');
  await hear(k, 'gas-station');
  await idleAtOnce(k);
  assert.equal((await results(k, 'ask'))[0].data.content, 'The user said:');
  assert.deepEqual((await results(k, 'wait')).map((/** @type {any} */ e) => e.data.content), ['The user said:', 'Nothing yet (10 seconds).']);
});

test('her spoken question beside a sleep: the spoken answer reaches her, and she answers it (the real runs: an ask and a sleep in one reply)', async (t) => {
  useClock(t);
  const k = await agentKit([[
    { toolCalls: [{ name: 'ask', input: { question: 'Keep the 6:30 dinner?', options: ['Keep it', 'Move it'] } }, { name: 'sleep', input: {} }] },
    say('Kept.'),
  ]], { voice: { speechIn: ['m-hear'], hears: ['keep it'] } });
  k.agent.send('We are late');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.equal(k.requests.length, 2, 'a second request carries what they said');
  assert.equal((await results(k, 'ask'))[0].data.content, 'The user said:');
  assert.equal((await k.events(['out.speak'])).at(-1).data.text, 'Kept.');
  assert.equal(k.agent.state.name, 'sleeping');
});

test('one half: a claim answers a wait as the words it is, and the line says so; and the voice mode holds on a tap with voice off, as one half too', async (t) => {
  useClock(t);
  const k = await agentKit([{ rules: [{ match: '.', reply: { toolCalls: [{ name: 'sleep', input: {} }] } }] }], { voice: { mode: 'off', speechIn: ['m-hear'] }, halves: true });
  k.agent.send('Is there parking?', { claim: 'h1' });
  await idleAtOnce(k);
  assert.equal((await k.events(['msg.user']))[0].data.claim, 'h1');
  assert.match(JSON.stringify(k.sent['model-0'][0]), /\[the user says this was for you\] \\+"Is there parking\?/);
  assert.equal(k.agent.tap(), 'listening');
  assert.equal(k.voice.on, true);
  await until(() => k.agent.state.name === 'listening');
  k.agent.tap();
  await until(() => !k.voice.on);
});

// Voice turning off while she says a speak line or a question aloud (by hand, or auto mode as the car slows): her speech is cut, and nothing
// listens for the turn after it. The microphone stays shut, the dock doesn't say Listening, and what is said next answers nothing; speak says
// voice mode is off, and her question goes straight on to its buttons.
for (const how of ['by hand', 'auto mode as the car slows']) {
  /**
   * A kit whose voice is on, and a way to turn it off: the chip's tap, or the drive ending under auto (voice off, on only while driving).
   * @param {any[]} script
   */
  const kitWithVoiceOff = async (script) => {
    const k = await agentKit([script], { voice: { mode: how === 'by hand' ? 'on' : 'off', playMs: 5000, speechIn: ['m-hear'], hears: ['the first one'] } });
    /** @type {Set<() => void>} */
    const changes = new Set();
    let driving = how !== 'by hand';
    if (driving) {
      k.registry.add('live', 'activity', { now: () => (driving ? 'moving-fast' : 'still'), held: () => driving, onChange: (/** @type {() => void} */ fn) => { changes.add(fn); } });
      await until(() => changes.size === 1);
      for (const fn of changes) fn();
      await until(() => k.voice.on);
    }
    const off = async () => {
      if (how === 'by hand') await k.voice.choose('off');
      else {
        driving = false;
        for (const fn of changes) fn();
      }
      await until(() => !k.voice.on);
      await new Promise((r) => setTimeout(r, 20)); // far less than her question's 8 s or the 20 s of silence
    };
    /** What is said into the microphone now: nobody hears it, whatever the dock says. */
    const speaks = async () => {
      k.platform.mic.feed(cat(quiet(0.3), await clip('first-one'), quiet(1)), 16_000);
      await new Promise((r) => setTimeout(r, 30));
    };
    return { k, off, speaks };
  };

  test(`voice turning off ${how} while she says a speak line: the microphone doesn't open, the dock doesn't say Listening, what is said next isn't her answer, and speak says voice mode is off (spec §10.5)`, async (t) => {
    useClock(t);
    const { k, off, speaks } = await kitWithVoiceOff([{ toolCalls: [{ name: 'speak', input: { text: 'Which day would you like?' } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]);
    /** @type {string[]} */
    const states = [];
    k.agent.on('state', (/** @type {any} */ s) => states.push(s.name));
    k.agent.send('Plan our day');
    await until(() => k.said.includes('Which day would you like?') && k.agent.state.name === 'speaking');
    await off();
    await speaks();
    await idleAtOnce(k);
    assert.deepEqual(mics(k), [], 'the microphone never opened');
    assert.ok(!states.includes('listening') && !states.includes('hearing'), `the dock never said Listening: ${states}`);
    assert.deepEqual(k.transcribed, [], 'what was said into it was heard by no one');
    assert.deepEqual(await k.events(['heard']), []);
    assert.equal((await results(k, 'speak'))[0].data.content, `The user stopped you after: "Which day…". annai couldn't listen: voice mode is off. The user may type.`);
    assert.equal(k.agent.state.name, 'sleeping');
  });

  test(`voice turning off ${how} while she says her question aloud: the microphone doesn't open, the dock says she waits, what is said next isn't the answer, and the buttons still answer a tap (spec §10.5)`, async (t) => {
    useClock(t);
    const { k, off, speaks } = await kitWithVoiceOff([{ toolCalls: [{ name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]);
    /** @type {string[]} */
    const states = [];
    k.agent.on('state', (/** @type {any} */ s) => states.push(s.name));
    k.agent.send('Plan our day');
    await until(() => k.said.includes('Lunch or dinner?') && k.agent.state.name === 'speaking');
    await off();
    await speaks();
    assert.deepEqual(mics(k), [], 'the microphone never opened');
    assert.ok(!states.includes('listening') && !states.includes('hearing'), `the dock never said Listening: ${states}`);
    assert.equal(k.agent.state.name, 'waiting', 'it waits for the buttons');
    assert.notEqual(k.agent.pendingId, null, 'the question still waits');
    assert.deepEqual(k.transcribed, [], 'what was said into it was heard by no one');
    await new Promise((r) => setTimeout(r, 200)); // past her question's 8 s: still waiting
    assert.notEqual(k.agent.pendingId, null, 'it waits for a tap, with no time limit');
    k.agent.answer(/** @type {string} */ (k.agent.pendingId), 'Lunch');
    await idleAtOnce(k);
    assert.equal((await results(k, 'ask'))[0].data.content, 'The user chose: Lunch');
    assert.deepEqual(mics(k), []);
  });

  test(`voice turning off ${how} while she says a speak line that sleeps in the same reply: the result doesn't say the microphone is open (spec §10.5)`, async (t) => {
    useClock(t);
    const { k, off } = await kitWithVoiceOff([{ toolCalls: [{ name: 'speak', input: { text: 'Which day would you like?' } }, { name: 'sleep', input: {} }] }]);
    k.agent.send('Plan our day');
    await until(() => k.said.includes('Which day would you like?') && k.agent.state.name === 'speaking');
    await off();
    await idleAtOnce(k);
    assert.deepEqual(mics(k), [], 'the microphone never opened');
    assert.equal((await results(k, 'speak'))[0].data.content, 'The user stopped you after: "Which day…".');
    assert.equal(k.agent.state.name, 'sleeping');
  });
}

test('a tap on Shiori while she says a speak line that sleeps in the same reply: the microphone opens, and the result says so (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Which day would you like?' } }, { name: 'sleep', input: {} }] }]], { voice: { playMs: 5000, speechIn: ['m-hear'], hears: ['the first one'] } });
  k.agent.send('Plan our day');
  await until(() => k.said.includes('Which day would you like?') && k.agent.state.name === 'speaking');
  assert.equal(k.agent.tap(), 'cut');
  await until(() => mics(k).includes('mic open'));
  await idleAtOnce(k);
  assert.equal((await results(k, 'speak'))[0].data.content, 'The user stopped you after: "Which day…". The microphone is open: what they say next wakes you.');
});

// Voice turning off inside the awaits that open her microphone (the speech-in list is read, her settings are read first): the one place every
// listening window of a turn opens says no when voice is off, whoever asks. Nothing opens, the dock never says Listening, and each falls back as it
// does when it can't listen: speak says so, her question and the wait tool go to typing and the buttons.
/**
 * A kit whose voice is on, and whose first listening window turns voice off by hand as it opens (the chip's tap lands in the microphone's own awaits).
 * @param {any[]} script @param {boolean} [off] false: voice stays on, the same wrapper only counts
 */
const kitVoiceOffWhileOpening = async (script, off = true) => {
  const k = await agentKit([script], { voice: { speechIn: ['m-hear'], hears: ['the first one'] } });
  const howToListen = k.voice.howToListen.bind(k.voice);
  let asked = 0;
  k.voice.howToListen = async (/** @type {string} */ role) => {
    if (!asked++ && off) await k.voice.choose('off');
    return howToListen(role);
  };
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', (/** @type {any} */ s) => states.push(s.name));
  return { k, states, asked: () => asked };
};

test('voice turning off as the microphone opens for speak: no microphone, no Listening, and speak says it could not listen (spec §10.5)', async (t) => {
  useClock(t);
  const { k, states } = await kitVoiceOffWhileOpening([{ toolCalls: [{ name: 'speak', input: { text: 'Which day would you like?' } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]);
  k.agent.send('Plan our day');
  await idleAtOnce(k);
  assert.ok(k.said.includes('Which day would you like?'), 'said aloud first');
  assert.deepEqual(mics(k), [], 'the microphone never opened');
  assert.ok(!states.includes('listening') && !states.includes('hearing'), `the dock never said Listening: ${states}`);
  assert.equal((await results(k, 'speak'))[0].data.content, "Said aloud. annai couldn't listen: voice mode is off. The user may type.");
  assert.equal(k.agent.state.name, 'sleeping');
});

test('voice turning off as the microphone opens for her question: no microphone, no Listening, and the buttons wait with no time limit (spec §10.5)', async (t) => {
  useClock(t);
  const { k, states } = await kitVoiceOffWhileOpening([{ toolCalls: [{ name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]);
  k.agent.send('Plan our day');
  await until(() => k.said.includes('Lunch or dinner?') && k.agent.state.name === 'waiting');
  await new Promise((r) => setTimeout(r, 200)); // far past her question's 8 s: still waiting
  assert.deepEqual(mics(k), [], 'the microphone never opened');
  assert.ok(!states.includes('listening') && !states.includes('hearing'), `the dock never said Listening: ${states}`);
  assert.notEqual(k.agent.pendingId, null, 'it waits for a tap, with no time limit');
  k.agent.answer(/** @type {string} */ (k.agent.pendingId), 'Lunch');
  await idleAtOnce(k);
  assert.equal((await results(k, 'ask'))[0].data.content, 'The user chose: Lunch');
  assert.deepEqual(mics(k), []);
});

test('voice turning off as the microphone opens for the wait tool: no microphone, no Listening, and it waits for typing as with voice off (spec §10.5)', async (t) => {
  useClock(t);
  const { k, states } = await kitVoiceOffWhileOpening([{ toolCalls: [{ name: 'wait', input: { seconds: 10 } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]);
  k.agent.send('Give me a minute');
  await until(() => ['waiting', 'listening'].includes(k.agent.state.name));
  assert.deepEqual(mics(k), [], 'the microphone never opened');
  assert.ok(!states.includes('listening') && !states.includes('hearing'), `the dock never said Listening: ${states}`);
  assert.equal(k.agent.state.name, 'waiting');
  k.agent.send('Ready');
  await idleAtOnce(k);
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user wrote: Ready');
});

test('voice on throughout: the same openings listen as they always did, and a tap on Shiori opens the microphone (spec §10.4)', async (t) => {
  useClock(t);
  const speak = await kitVoiceOffWhileOpening([{ toolCalls: [{ name: 'speak', input: { text: 'Which day would you like?' } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }], false);
  speak.k.agent.send('Plan our day');
  await until(() => speak.k.agent.state.name === 'listening');
  await hear(speak.k, 'first-one');
  await idleAtOnce(speak.k);
  assert.equal(speak.asked(), 1);
  assert.ok(speak.states.includes('listening'));
  assert.equal(mics(speak.k)[0], 'mic open');
  assert.equal((await results(speak.k, 'speak'))[0].data.content, 'Said aloud. The user said:');
  // A tap, with voice on by its setting and with voice off, which a tap holds on for its exchange.
  for (const mode of ['on', 'off']) {
    const tapped = await agentKit([{ rules: [{ match: '.', reply: { toolCalls: [{ name: 'sleep', input: {} }] } }] }], { halves: true, voice: { mode: /** @type {'on' | 'off'} */ (mode), speechIn: ['m-hear'], hears: ['the first one'] } });
    assert.equal(tapped.agent.tap(), 'listening');
    await until(() => tapped.agent.state.name === 'listening');
    assert.equal(tapped.voice.on, true);
    assert.deepEqual(mics(tapped), ['mic open'], `a tap with voice ${mode} opens the microphone`);
    tapped.agent.tap();
    await until(() => !tapped.voice.on || mode === 'on');
  }
});

// Voice turning off inside the open itself, past the check above (the browser still starting the microphone): the microphone it opened closes
// again, and each listening falls back as above.
/** @param {any[]} script */
const kitVoiceOffInsideOpen = async (script) => {
  const k = await agentKit([script], { voice: { speechIn: ['m-hear'], hears: ['the first one'] } });
  const open = k.voice.open.bind(k.voice);
  let opened = 0;
  k.voice.open = async (/** @type {any} */ o) => {
    if (!opened++) await k.voice.choose('off');
    return open(o);
  };
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', (/** @type {any} */ s) => states.push(s.name));
  return { k, states };
};

test('voice turning off inside the microphone\'s own opening for speak: it closes again, no Listening, and speak says it could not listen (spec §10.5)', async (t) => {
  useClock(t);
  const { k, states } = await kitVoiceOffInsideOpen([{ toolCalls: [{ name: 'speak', input: { text: 'Which day would you like?' } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]);
  k.agent.send('Plan our day');
  await idleAtOnce(k);
  assert.ok(!states.includes('listening') && !states.includes('hearing'), `the dock never said Listening: ${states}`);
  assert.notEqual(mics(k).at(-1), 'mic open', `none left open: ${mics(k)}`);
  assert.equal((await results(k, 'speak'))[0].data.content, "Said aloud. annai couldn't listen: voice mode is off. The user may type.");
  assert.equal(k.agent.state.name, 'sleeping');
});

test('voice turning off inside the microphone\'s own opening for her question: no Listening, and the buttons wait with no time limit (spec §10.5)', async (t) => {
  useClock(t);
  const { k, states } = await kitVoiceOffInsideOpen([{ toolCalls: [{ name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]);
  k.agent.send('Plan our day');
  await until(() => k.said.includes('Lunch or dinner?') && !k.voice.on);
  await new Promise((r) => setTimeout(r, 200)); // far past her question's 8 s: still waiting
  assert.ok(!states.includes('listening') && !states.includes('hearing'), `the dock never said Listening: ${states}`);
  assert.notEqual(mics(k).at(-1), 'mic open', `none left open: ${mics(k)}`);
  assert.notEqual(k.agent.pendingId, null, 'it waits for a tap, with no time limit');
  k.agent.answer(/** @type {string} */ (k.agent.pendingId), 'Lunch');
  await idleAtOnce(k);
  assert.equal((await results(k, 'ask'))[0].data.content, 'The user chose: Lunch');
});

test('voice turning off inside the microphone\'s own opening for the wait tool: no Listening, and it waits for typing (spec §10.5)', async (t) => {
  useClock(t);
  const { k, states } = await kitVoiceOffInsideOpen([{ toolCalls: [{ name: 'wait', input: { seconds: 10 } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]);
  k.agent.send('Give me a minute');
  await until(() => !k.voice.on);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(!states.includes('listening') && !states.includes('hearing'), `the dock never said Listening: ${states}`);
  assert.deepEqual([k.agent.state.name, k.agent.state.label], ['waiting', 'Your turn']);
  assert.notEqual(mics(k).at(-1), 'mic open', `none left open: ${mics(k)}`);
  k.agent.send('Ready');
  await idleAtOnce(k);
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user wrote: Ready');
});

// A Stop, or another conversation opening, while the microphone is still opening for a listening: the tool's run goes on behind the ended turn, and
// when the microphone opens it must leave no wait behind (a wait with no turn took the user's next line as its answer, and nothing replied).
for (const how of ['Stop', 'switch']) {
  // quiet: nothing is left listening (a Stop closes the window she listens on after her line too; a switch's is a different matter)
  for (const [what, script, ready, quiet] of /** @type {[string, any[], (k: any) => boolean, boolean][]} */ ([
    ['the wait tool', [{ toolCalls: [{ name: 'wait', input: { seconds: 600 } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }], () => true, true],
    ['her question aloud', [{ toolCalls: [{ name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }], (k) => k.said.includes('Lunch or dinner?'), true],
    ['a line she says (the listening after it)', [{ toolCalls: [{ name: 'speak', input: { text: 'Which day would you like?' } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }], (k) => k.said.includes('Which day would you like?'), how === 'Stop'],
  ])) {
    test(`a ${how} while the microphone opens for ${what}: no wait is left behind, and the user's next line is a turn of its own, answered`, async (t) => {
      useClock(t);
      const k = await agentKit([script], { voice: { speechIn: ['m-hear'], hears: ['the first one'] } });
      const open = k.voice.open.bind(k.voice);
      /** @type {() => void} */
      let release = () => {};
      const held = new Promise((r) => { release = () => r(undefined); });
      let opening = false;
      k.voice.open = async (/** @type {any} */ o) => {
        opening = true;
        await held;
        return open(o);
      };
      k.agent.send('Plan our day');
      await until(() => opening && ready(k));
      /** @type {string | null} */
      let other = null;
      if (how === 'Stop') k.agent.interrupt();
      else {
        other = await createTrip(k.ws, { title: 'Carmel' });
        await k.agent.open(other);
      }
      release();
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(k.agent.pendingId, null, 'no wait is left');
      if (quiet) {
        assert.equal(k.agent.state.name, 'sleeping');
        assert.notEqual(mics(k).at(-1), 'mic open', `none left open: ${mics(k)}`);
      }
      const requests = k.requests.length;
      k.agent.send('Something else');
      await idleAtOnce(k);
      assert.ok(k.requests.length > requests, 'the line woke her: it was no one\'s answer');
      const lines = (await k.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(other ?? k.trip, { types: ['msg.user'] }))).map((/** @type {any} */ e) => [e.data.text ?? '', Boolean(e.data.answer)]);
      assert.deepEqual(lines.at(-1), ['Something else', false], 'written as a line of theirs, not as the stopped call\'s answer');
    });
  }
}

// The dock's Stop (a tap while she thinks) as her turn ends, while the listening after her line is open or still opening (the backlog triage's pick,
// 2026-11-13, "Approve all"): the Stop takes, so nothing listens on and the dock doesn't say Listening. open: her line's own listening heard the answer,
// and the turn writes it down; opening: the answer was typed, so the microphone opens anew as the turn ends.
for (const when of ['open', 'opening']) {
  test(`a Stop as her turn ends with the listening after her line ${when}: the microphone closes, the dock doesn't say Listening, and she sleeps (backlog 24)`, async (t) => {
    useClock(t);
    let go = () => {};
    const gate = new Promise((r) => { go = () => r(undefined); });
    let calls = 0;
    const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Which day?' } }] }, { text: 'Tuesday it is.' }]], {
      voice: { speechIn: ['m-hear'], hears: ['the first one'] },
      hold: async () => { if (!calls++ && when === 'opening') await gate; },
    });
    /** @type {string[]} */
    const states = [];
    k.agent.on('state', (/** @type {any} */ s) => states.push(s.name));
    /** @type {string | null} */
    let stop = null;
    let from = 0;
    /** The dock's Stop, once the listening after her line is under way and her turn still runs. */
    const press = () => {
      if (stop !== null || !k.agent.listensOn || !k.agent.busy) return;
      from = states.length;
      stop = k.agent.tap();
    };
    if (when === 'open') {
      const writeDown = k.voice.writeDown.bind(k.voice);
      k.voice.writeDown = async (/** @type {any[]} */ ...a) => { press(); return writeDown(...a); };
    } else {
      const howToListen = k.voice.howToListen.bind(k.voice);
      k.voice.howToListen = async (/** @type {string} */ role) => { press(); return howToListen(role); };
    }
    k.agent.send('Plan our day');
    if (when === 'open') {
      await until(() => k.platform.mic.isOpen());
      await hear(k, 'where-eat');
    } else {
      await until(() => calls === 1);
      k.agent.send('Tuesday'); // typed before her line listens: it answers at once, and nothing is open as the turn ends
      go();
    }
    await idleAtOnce(k);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(stop, 'stopped', 'the tap was a Stop');
    assert.equal(k.platform.mic.isOpen(), false, `none left open: ${mics(k)}`);
    assert.ok(!states.slice(from).includes('listening'), `the dock didn't say Listening after the Stop: ${states}`);
    assert.equal(k.agent.state.name, 'sleeping');
  });
}

test('voice turning off as the microphone opens for the window after she speaks: no microphone, no Listening, and the dock says she sleeps (spec §10.5)', async (t) => {
  useClock(t);
  const { k, states } = await kitVoiceOffWhileOpening([{ toolCalls: [{ name: 'speak', input: { text: 'Let me check.' } }, { name: 'note_it', input: {} }] }, { text: 'Done.' }]);
  k.registry.add('test', 'tool', { name: 'note_it', description: 'Notes it.', input: { type: 'object' }, run: async () => 'noted' });
  k.agent.send('Is it open?');
  await idleAtOnce(k);
  assert.ok(k.said.includes('Let me check.'), 'said aloud first');
  assert.deepEqual(mics(k), [], 'the microphone never opened');
  assert.ok(!states.includes('listening') && !states.includes('hearing'), `the dock never said Listening: ${states}`);
  assert.equal(k.agent.state.name, 'sleeping');
});

// speak, then ask, in one reply: the ask listens by itself, so speak doesn't (spec §7.1, §10.7). A tap that cut her line keeps its own window.
const speakAsk = [{ name: 'speak', input: { text: 'Nepenthe is on the cliffs.' } }, { name: 'ask', input: { question: 'Stop there for lunch?', options: ['Yes', 'No'] } }];
for (const who of ['one Shiori', 'Koe on a chat model']) {
  /** A kit whose reply is speak then ask (or the calls given), then sleep once they are answered; and how the user starts the turn. @param {any} [voice] @param {any[]} [calls] @param {any} [agent] */
  const kit = async (voice = {}, calls = speakAsk, agent = {}) => {
    const reply = { toolCalls: calls };
    const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
    if (who === 'one Shiori') {
      const k = await agentKit([[reply, sleep]], { voice, agent });
      return { k, start: () => k.agent.send('Lunch?') };
    }
    const k = await agentKit([{ rules: [{ match: '.', reply: sleep }] }], { koe: { talk: { rules: [{ match: 'the user spoke', times: 1, reply }, { match: '.', reply: sleep }] } }, voice: { ...voice, hears: ['where should we eat', ...(voice.hears ?? [])] }, agent });
    return { k, start: async () => { k.agent.tap(); await until(() => k.agent.state.name === 'listening'); await hear(k, 'where-lunch'); } };
  };
  const tapWindow = who === 'one Shiori' ? [] : ['mic open', 'mic close'];

  test(`${who}, voice on, speak then ask in one reply: speak doesn't listen; the question shows and is said when her line ends, and its own listening answers it (spec §7.1)`, async (t) => {
    useClock(t);
    const { k, start } = await kit({ speechIn: ['m-hear'], hears: ['yes please'] });
    await start();
    await until(() => plays(k).includes('Stop there for lunch?') || (k.agent.state.name === 'listening' && mics(k).length > tapWindow.length), 30_000);
    assert.equal((await k.events(['out.ask'])).length, 1, 'the question is up before any listening of speak');
    assert.deepEqual(plays(k), ['Nepenthe is on the cliffs.', 'Stop there for lunch?'], 'the question follows her line at once');
    const [line] = await k.events(['out.speak']);
    const [question] = await k.events(['out.ask']);
    assert.ok(question.ts - line.ts < 5000, `the question came ${question.ts - line.ts} ms after her line began (speak's silence limit is 20 s)`);
    await until(() => k.agent.state.name === 'listening');
    await hear(k, 'first-one');
    await idleAtOnce(k);
    assert.equal((await results(k, 'speak'))[0].data.content, 'Said aloud.');
    assert.equal((await results(k, 'ask'))[0].data.content, 'The user said:');
    const reply = k.platform.log.filter((/** @type {string} */ l) => l !== 'unlock').slice(tapWindow.length);
    assert.deepEqual(reply.slice(0, 3), ['play m-say:Nepenthe is on the cliffs.', 'play m-say:Stop there for lunch?', 'mic open'], "no microphone between her line and her question: the reply's listening is the ask's");
  });

  test(`${who}, voice on, a tap cuts her line before her question: the tap's window listens and the words answer speak, then the question is said, as before (spec §10.4)`, async (t) => {
    useClock(t);
    const { k, start } = await kit({ playMs: 60, speechIn: ['m-hear'], hears: ['tell me about the beach'] });
    await start();
    await until(() => plays(k).includes('Nepenthe is on the cliffs.') && k.agent.state.name === 'speaking', 30_000);
    assert.equal(k.agent.tap(), 'cut');
    await until(() => k.agent.state.name === 'listening');
    assert.equal((await k.events(['out.ask'])).length, 0, 'the question waits while the tap listens');
    await hear(k, 'gas-station');
    await until(() => plays(k).includes('Stop there for lunch?'), 30_000);
    const [speak] = await results(k, 'speak');
    assert.match(speak.data.content, /^The user stopped you after: .*The user said:$/);
    assert.ok(speak.data.heard?.length, 'their words came back on speak');
    const [asked] = await k.events(['out.ask']);
    k.agent.answer(asked.data.id, 'No');
    await idleAtOnce(k);
  });

  // The cut guard is the ask's alone: her question closes the tap's microphone and is said over the user; a wait says nothing and listens on that microphone.
  test(`${who}, voice on, a tap cuts her line before a wait: the wait listens on the tap's window, so the answer reaches her then, not when the wait runs out (spec §7.1)`, async (t) => {
    useClock(t);
    const { k, start } = await kit({ playMs: 60, speechIn: ['m-hear'], hears: ['tell me about the beach'] }, [speakAsk[0], { name: 'wait', input: { seconds: 30 } }], { secondMs: 1000 });
    /** @type {number[]} */
    const waited = [];
    k.agent.on('event', (/** @type {any} */ e) => { if (e.type === 'tool.result' && e.data.name === 'wait') waited.push(Date.now()); });
    await start();
    await until(() => plays(k).includes('Nepenthe is on the cliffs.') && k.agent.state.name === 'speaking', 30_000);
    assert.equal(k.agent.tap(), 'cut');
    await until(() => k.agent.state.name === 'listening');
    const at = Date.now();
    await hear(k, 'gas-station');
    await until(() => waited.length > 0, 60_000);
    assert.ok(waited[0] - at < 10_000, `the wait answered ${waited[0] - at} ms after their words (it is 30 s)`);
    await idleAtOnce(k);
    assert.match((await results(k, 'speak'))[0].data.content, /^The user stopped you after: [^]*"\.$/, "speak didn't listen: the wait did");
    assert.equal((await results(k, 'wait'))[0].data.content, 'The user said:');
  });

  test(`${who}, voice on, a tap cuts her line before a question and a wait: the question's guard decides, the tap's window listens first (spec §7.1)`, async (t) => {
    useClock(t);
    const { k, start } = await kit({ playMs: 60, speechIn: ['m-hear'], hears: ['tell me about the beach'] }, [...speakAsk, { name: 'wait', input: { seconds: 30 } }]);
    await start();
    await until(() => plays(k).includes('Nepenthe is on the cliffs.') && k.agent.state.name === 'speaking', 30_000);
    assert.equal(k.agent.tap(), 'cut');
    await until(() => k.agent.state.name === 'listening');
    assert.equal((await k.events(['out.ask'])).length, 0, 'the question waits while the tap listens');
    await hear(k, 'gas-station');
    await until(() => plays(k).includes('Stop there for lunch?'), 30_000);
    assert.match((await results(k, 'speak'))[0].data.content, /^The user stopped you after: .*The user said:$/);
    const [asked] = await k.events(['out.ask']);
    k.agent.answer(asked.data.id, 'No');
    await idleAtOnce(k);
  });
}

// Only the call right after speak counts: with another tool between, speak listens as it always did (show and other tools after a speak are not in this change).
for (const what of ['ask', 'wait']) {
  test(`one Shiori, voice on, speak then a card then a ${what}: speak still listens first, as before (spec §7.1)`, async (t) => {
    useClock(t);
    const card = { name: 'show', input: { card: { title: 'Nepenthe', text: 'On the cliffs.' } } };
    const after = what === 'ask' ? speakAsk[1] : { name: 'wait', input: { seconds: 30 } };
    const k = await agentKit([[{ toolCalls: [speakAsk[0], card, after] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: {}, agent: { secondMs: 1000 } });
    k.agent.send('Lunch?');
    if (what === 'ask') {
      await until(() => plays(k).includes('Stop there for lunch?'), 60_000);
      k.agent.answer((await k.events(['out.ask']))[0].data.id, 'Yes');
    }
    await idleAtOnce(k, 50_000 + 2000); // speak's 20 s window, then the wait's 30 s, on her 1000 ms second (50 005 ms on the clock, measured)
    assert.equal((await results(k, 'speak'))[0].data.content, 'Said aloud. Heard nothing (20 seconds).', "speak listened to the end of its window");
    assert.equal((await k.events(['out.show'])).length, 1, 'the card was shown, not refused');
  });
}

test('controls for speak then ask: with sleep in the reply, and with voice off, the question is up at once as before; speak alone still listens', async (t) => {
  useClock(t);
  const sleep = { name: 'sleep', input: {} };
  // Her question comes back answered, so the sleep beside it doesn't end her turn: a second step reads the answer, tells them, and sleeps (a bare sleep
  // after their answer would be asked once more: their answer is owed a reply).
  const asleep = await agentKit([[{ toolCalls: [...speakAsk, sleep] }, { toolCalls: [{ name: 'speak', input: { text: 'Lunch it is.' } }, sleep] }]], { voice: {} });
  asleep.agent.send('Lunch?');
  await until(() => asleep.agent.state.name === 'listening');
  assert.equal((await asleep.events(['out.ask'])).length, 1);
  asleep.agent.answer((await asleep.events(['out.ask']))[0].data.id, 'Yes');
  await idleAtOnce(asleep);
  assert.equal((await results(asleep, 'speak'))[0].data.content, 'Said aloud.');
  // The change this test pins: the answered question keeps her turn going (a second model request reads it), so the sleep beside it says "Not asleep".
  assert.equal(asleep.requests.length, 2);
  assert.match((await results(asleep, 'sleep'))[0].data.content, /^Not asleep: your question came back/);
  const off = await agentKit([[{ toolCalls: speakAsk }, say('Lunch it is.')]], { voice: { mode: 'off' } });
  off.agent.send('Lunch?');
  await until(() => off.agent.pendingId !== null);
  assert.equal((await results(off, 'speak'))[0].data.content, "Shown on screen. Voice is off, so you didn't listen; the user may type.");
  off.agent.answer(/** @type {string} */ (off.agent.pendingId), 'Yes');
  await idleAtOnce(off);
  assert.equal((await results(off, 'ask'))[0].data.content, 'The user chose: Yes');
  assert.deepEqual(mics(off), []);
  // speak followed by show (not an ask) listens as before.
  const shown = await agentKit([[{ toolCalls: [speakAsk[0], { name: 'show', input: { card: { title: 'Nepenthe', text: 'On the cliffs.' } } }] }, { toolCalls: [sleep] }]], { voice: {} });
  shown.agent.send('Lunch?');
  await idleAtOnce(shown);
  assert.equal((await results(shown, 'speak'))[0].data.content, 'Said aloud. Heard nothing (20 seconds).');
  assert.equal((await shown.events(['out.show'])).length, 1, 'the card was shown, not refused');
});

test('one Shiori, voice on, speak then wait in one reply: speak doesn\'t listen; an answer in the wait reaches her at once, not after the wait (spec §7.1)', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Want the beach?' } }, { name: 'wait', input: { seconds: 30 } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { speechIn: ['m-hear'], hears: ['yes the beach'] }, agent: { secondMs: 1000 } });
  k.agent.send('Plans?');
  await until(() => k.agent.state.name === 'listening', 30_000);
  const at = Date.now();
  await hear(k, 'first-one');
  await until(() => k.requests.length === 2, 60_000);
  assert.ok(Date.now() - at < 10_000, `her next step came ${Date.now() - at} ms after the words (the wait is 30 s)`);
  await idleAtOnce(k);
  assert.equal((await results(k, 'speak'))[0].data.content, 'Said aloud.');
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user said:');
  assert.deepEqual(mics(k).slice(0, 1), ['mic open']);
});

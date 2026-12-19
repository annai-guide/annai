import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, hear, idleAtOnce, inTime, micOpens, assertStopOpenedNoMic, assertDockNotListening, holdNextStep } from './agent-kit.js';
import { clip, quiet, cat } from './voice-kit.js';
import { useClock } from './clock.js';
import { createTrip } from '../../src/core/scopes.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { STOP_LINE } from '../../src/core/agent/transcript.js';
import { WRITE_DOWN } from '../../src/core/voice/voice.js';

/** speak, as a model whose arguments stream would send it. @param {string} text @param {any} [more] */
const speakStep = (text, more = {}) => ({ stream: true, toolCalls: [{ name: 'speak', input: { text } }], ...more });
const say = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }] });
const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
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

test('tapping her while she speaks cuts her voice, keeps where, and opens the microphone; what is said next answers (spec §10.4)', async (t) => {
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
  assert.ok(JSON.stringify(k.requests[1].messages).includes('tell me about the beach'), 'her next request carries the line heard');
  // A tap that only cut her voice is no Stop: her turn went on, and her next request carries the cut line ("The user stopped you after: …") but no Stop line (STOP_LINE is for a turn the user ended).
  assert.ok(!JSON.stringify(k.requests[1].messages).includes(STOP_LINE), 'no Stop line after a tap that cut her voice');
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

test('a tap nobody speaks into closes after the silence limit; the Stop while she listens stops listening; voice off opens typing', async (t) => {
  useClock(t);
  const k = await agentKit([[say('x')]], { voice: {} });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await until(() => k.agent.state.name === 'sleeping', 1000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
  assert.equal(k.requests.length, 0);
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  k.agent.stop();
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
test("a tap cuts annai's own piece while her speak still streams in behind it: her line is a bubble, not marked said, and what the user says next reaches her (spec §10.4)", async (t) => {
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

// One Shiori (the user's pick of 2026-11-30: the Stop "stops her without opening the microphone"): the Stop ends every running turn of hers, her question too, whatever it is doing; nothing
// listens after it (the Stop closes her own listening), and what the traveller says next is a turn of its own.
for (const phase of ['being said', 'her own listening for the answer', 'waiting for its buttons']) {
  test(`the Stop while her spoken question is ${phase} (one Shiori): the question ends, "Stopped by the user.", nothing listens, and the next line is a turn of its own`, async (t) => {
    useClock(t);
    const k = await agentKit([[{ toolCalls: [{ name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }] }, say('Dinner it is.')]], { voice: { speechIn: ['m-hear'], hears: [], playMs: 1000 } });
    /** @type {string[]} */
    const told = [];
    k.agent.on('state', (/** @type {any} */ s) => told.push(`${s.name}/${s.wait ?? ''}`));
    k.agent.send('Where should we eat?');
    await until(() => (phase === 'being said' ? k.voice.speaker.speaking : k.agent.state.name === 'listening'));
    if (phase === 'waiting for its buttons') await until(() => k.agent.state.name === 'waiting', 40_000);
    const opens = micOpens(k);
    const from = told.length;
    k.agent.stop();
    await idleAtOnce(k);
    await new Promise((r) => setTimeout(r, 300));
    assertStopOpenedNoMic(k, opens);
    assert.ok(!told.slice(from).some((x) => x.startsWith('listening') || x.startsWith('opening')), `nothing listens after the Stop: ${told.slice(from)}`);
    assert.ok(!told.slice(from).some((x) => x.startsWith('waiting')), `the dock never says Waiting for your OK after the Stop (interrupt() ends her question first, so her listening's close sets no wait for it): ${told.slice(from)}`);
    assert.deepEqual([k.agent.state.name, k.agent.pendingId, k.agent.busy], ['sleeping', null, false], 'nothing of hers is left asking');
    assert.deepEqual((await results(k, 'ask')).map((e) => e.data.content), ['Stopped by the user.'], 'the question ended with her turn');
    k.agent.send('Dinner');
    await idleAtOnce(k);
    assert.equal(k.requests.length, 2, 'the line is a turn of its own, answered by the model');
    assert.equal(JSON.stringify(k.requests[1].messages.at(-1)).includes('Dinner'), true, 'what the traveller said is what the model was given');
    assert.deepEqual(plays(k).slice(-1), ['Dinner it is.']);
  });
}

// The Stop puts the dock to sleep at once (Agent.stop); the turn it stopped winds down after that (its next request prepared, its last writes), and nothing of that sets Thinking…
// and the sign's Stop again: the loop checks the Stop before it says Thinking… and before it asks her model, and a tap in the wind-down shows no work of the stopped turn.
test('the Stop between her steps (her next request being prepared): the dock stays sleeping, no Thinking… and no new request after it', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, sleep]]);
  const step = holdNextStep(k);
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', (s) => states.push(`${s.name}${s.work ? `[${s.work}]` : ''}`));
  k.agent.send('What files do we have?');
  await inTime(step.reached, 'her turn never reached the preparation of its next request');
  const from = states.length;
  k.agent.stop();
  assert.deepEqual([k.agent.state.name, k.agent.state.work], ['sleeping', undefined], 'asleep at once, before the turn winds down');
  step.open();
  await idleAtOnce(k);
  assert.deepEqual([...new Set(states.slice(from))], ['sleeping'], `only sleeping after the Stop: ${states.slice(from)}`);
  assert.equal(k.requests.length, 1, 'her model was not asked again after the Stop');
  assert.deepEqual((await k.events(['error'])).filter((/** @type {any} */ e) => e.data.kind === 'stopped').length, 1, 'her turn ended as stopped');
});

test('a tap in the stopped turn\'s wind-down listens ("One moment…", Listening) with no work of hers beside it', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, sleep]], { voice: { speechIn: ['m-hear'], hears: [] } });
  const step = holdNextStep(k);
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', (s) => states.push(`${s.name}${s.work ? `[${s.work}]` : ''}`));
  k.agent.send('What files do we have?');
  await inTime(step.reached, 'her turn never reached the preparation of its next request');
  const from = states.length;
  k.agent.stop();
  assert.equal(k.agent.tap(), 'listening', 'a tap after the Stop talks');
  assert.deepEqual([k.agent.state.name, k.agent.state.work], ['opening', undefined], 'One moment…, with no work of the stopped turn beside it');
  await until(() => k.platform.mic.isOpen(), 20_000);
  assert.equal(k.agent.state.name, 'listening');
  assert.equal(k.agent.state.work, undefined, 'no work of the stopped turn beside it');
  step.open();
  await idleAtOnce(k);
  assert.deepEqual([...new Set(states.slice(from))].filter((x) => x.includes('[')), [], `no sign after the Stop: ${states.slice(from)}`);
  assert.equal(k.requests.length, 1, 'her model was not asked again after the Stop');
});

// A tap in the stopped turn's wind-down whose microphone can't open (denied) shows the dock's work again for a turn still busy (#rework): after a Stop that is no work of hers.
test("the Stop, then a tap whose microphone is refused, both inside the stopped turn's wind-down: the dock goes back to sleeping, no Thinking… and no Stop come back", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, sleep]], { voice: { speechIn: ['m-hear'], hears: [], micFails: 'NotAllowedError' } });
  const step = holdNextStep(k);
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', (s) => states.push(`${s.name}${s.work ? `[${s.work}]` : ''}`));
  k.agent.send('What files do we have?');
  await inTime(step.reached, 'her turn never reached the preparation of its next request');
  const from = states.length;
  k.agent.stop();
  assert.equal(k.agent.tap(), 'listening', 'the tap started');
  await until(() => !k.agent.tapOpening, 20_000);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ["annai can't use the microphone"], "the refusal's card");
  assert.deepEqual([k.agent.state.name, k.agent.state.work], ['sleeping', undefined], 'the refused tap leaves the dock asleep, her turn still winding down');
  step.open();
  await idleAtOnce(k);
  assert.deepEqual([...new Set(states.slice(from))].filter((x) => x.includes('[')), [], `no sign after the Stop: ${states.slice(from)}`);
  assert.equal(k.requests.length, 1, 'her model was not asked again after the Stop');
});

// The tap's microphone opened in the stopped turn's wind-down hears a line: the line is the next turn, and until its Thinking… the dock shows the open microphone, Hearing you while they
// speak and then Listening (the rule for a stopped spell, #setState), then Thinking…. It never shows "Tap to talk" while that microphone is open: that is the Stop's sleeping with no
// microphone open, and the stopped turn winding down has no work to show again for the line. Once the stopped turn ends it closes that microphone (#afterTurn), and the dock follows the
// close (the door in #closeEar: for a stopped spell, the Stop's sleeping), true until the line's own turn begins with Thinking….
test("the Stop, a tap in the stopped turn's wind-down, then a line said into it: the dock shows Hearing you, then Listening while the microphone is open, and Tap to talk only once the stopped turn's end closes it", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, say('Lunch at the bakery.')]], { voice: { speechIn: ['m-hear'], hears: ['where can we have lunch'] } });
  const step = holdNextStep(k);
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', (s) => states.push(`${s.name}${s.work ? `[${s.work}]` : ''}`));
  k.agent.send('What files do we have?');
  await inTime(step.reached, 'her turn never reached the preparation of its next request');
  k.agent.stop();
  assert.equal(k.agent.tap(), 'listening');
  await until(() => k.platform.mic.isOpen(), 20_000);
  const from = states.length;
  await hear(k, 'where-lunch');
  // Two of her seconds, well inside the tap's 8: the line is heard and routed, and her stopped turn still winds down, held at its door.
  await new Promise((r) => setTimeout(r, 2 * k.agent.secondMs));
  assert.equal(k.requests.length, 1, 'her stopped turn is still winding down');
  assert.deepEqual(states.slice(from), ['hearing', 'listening'], `Hearing you, then Listening, and no Tap to talk after it: ${states.slice(from)}`);
  assert.equal(k.agent.state.name, 'listening');
  step.open();
  await idleAtOnce(k);
  assert.deepEqual(states.slice(from, states.indexOf('thinking[Thinking…]', from) + 1), ['hearing', 'listening', 'sleeping', 'thinking[Thinking…]'], `Hearing you, Listening, the Stop's sleeping once the stopped turn's end closes the microphone, then her next turn's Thinking…: ${states.slice(from)}`);
  assert.equal(k.requests.length, 2, 'the line was her next turn');
});

// The wind-down of a stopped turn can last seconds (her turn writes down what it heard: a real speech-to-text call). A tap made in it opens a microphone, and the dock says what
// is true of it while it is open: Listening once the line is said (not Hearing you after they stopped, not Tap to talk), until the tap's own 8 s end closes it (nothing said moves it), and then Tap to talk.
for (const how of ['stop', 'open']) {
  test(`${how === 'stop' ? 'the Stop' : 'another conversation opened'} while her turn, which has spoken, writes down what it heard, then a tap and a line: the dock says Listening with the microphone open until the tap's 8 s end, over the held wind-down`, async (t) => {
    useClock(t);
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((r) => { release = () => r(undefined); });
    let writing = false;
    const k = await agentKit([[say('Somewhere near.'), { text: 'where should we eat' }, say('Hello there.'), { text: 'what about dinner' }]], {
      models: [{ input: ['text', 'image', 'audio'] }], voice: { speechIn: ['send-audio'] },
      hold: async (/** @type {any} */ c) => { if (c.request.system === WRITE_DOWN) { writing = true; await held; } },
    });
    const other = await createTrip(k.ws, { title: 'Ramen crawl' });
    const dock = () => `${k.agent.state.name}${k.agent.state.work ? `[${k.agent.state.work}]` : ''}, microphone ${k.platform.mic.isOpen() ? 'open' : 'closed'}`;
    k.agent.tap();
    await until(() => mics(k).at(-1) === 'mic open');
    await hear(k, 'where-eat');
    await until(() => writing, 20_000); // her turn has spoken and writes down what it heard
    const opening = how === 'open' ? k.agent.open(other) : null;
    if (how === 'stop') k.agent.stop();
    assert.equal(k.agent.tap(), 'listening');
    await until(() => mics(k).at(-1) === 'mic open', 20_000);
    await new Promise((r) => setTimeout(r, 5 * k.agent.secondMs)); // the line comes late in the tap's 8 s: the tap's own end (3 s after the line) stands, and the line does not move it
    await hear(k, 'first-one');
    /** @type {string[]} */
    const seen = [];
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 0.5 * k.agent.secondMs));
      seen.push(`${(i + 1) * 0.5} s: ${dock()}`);
    }
    // Half a second apart, from the line to 2.5 s: Listening and the microphone open. The tap's 8 s end (3 s after the line) closes it: Tap to talk, no microphone, for good.
    assert.deepEqual(seen.slice(0, 5), Array.from({ length: 5 }, (_, i) => `${(i + 1) * 0.5} s: listening, microphone open`), `Listening while the microphone is open: ${seen}`);
    assert.deepEqual(seen.slice(6), ['3.5 s: sleeping, microphone closed', '4 s: sleeping, microphone closed'], `the tap's 8 s end closes the microphone and the dock goes with it: ${seen}`);
    release();
    if (opening) await opening;
    await until(() => k.said.includes('Hello there.'), 20_000);
    await idleAtOnce(k);
  });

  // Its held wait is a transcription that ignores the signal: a kit's. A real one takes the call's signal (voice.js #resolve, #hear), and a Stop or an open cuts it, so the spell is
  // soon over; what this pins is the dock's rule for a wind-down held that long. The write-down of the test above (#afterTurn's, no signal) is the field's.
  test(`${how === 'stop' ? 'the Stop' : 'another conversation opened'} while her turn waits for what it heard to be written down, then a tap and two lines into it: Listening 3 s after the first line and 4 s after the second, the microphone open`, async (t) => {
    useClock(t);
    const k = await agentKit([[sleep, say('Somewhere near.'), sleep, sleep, sleep]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat', 'ramen please', 'and a beer'] } });
    const transcribe = k.llm.transcribe;
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((r) => { release = () => r(undefined); });
    let writing = false;
    let n = 0;
    k.llm.transcribe = async (/** @type {any} */ c) => { if (++n === 1) { writing = true; await held; } return transcribe(c); };
    const other = await createTrip(k.ws, { title: 'Ramen crawl' });
    const dock = () => `${k.agent.state.name}, microphone ${k.platform.mic.isOpen() ? 'open' : 'closed'}`;
    k.agent.send('Show me the hotel.');
    await idleAtOnce(k);
    k.agent.tap();
    await until(() => mics(k).at(-1) === 'mic open');
    await hear(k, 'where-eat');
    await until(() => writing, 20_000); // her turn waits for its words
    const opening = how === 'open' ? k.agent.open(other) : null;
    if (how === 'stop') k.agent.stop();
    k.agent.tap();
    await until(() => mics(k).at(-1) === 'mic open', 20_000);
    await hear(k, 'first-one');
    await new Promise((r) => setTimeout(r, 3 * k.agent.secondMs));
    assert.equal(dock(), 'listening, microphone open', 'three seconds after the first line');
    await hear(k, 'first-one'); // a second line into the same microphone
    await new Promise((r) => setTimeout(r, 4 * k.agent.secondMs));
    assert.equal(dock(), 'listening, microphone open', 'four seconds after the second line');
    release();
    if (opening) await opening;
    await idleAtOnce(k, 60_000);
  });
}

// The door (#closeEar): the dock never says Listening or Hearing you while no microphone is open, whoever closed it. Every close passes #closeEar, and a close that leaves the dock on
// those words makes it follow: her work again while a turn runs (a stopped spell: the Stop's sleeping), else she sleeps. The pins below are the closes that once set nothing: each reads the
// dock and the microphone after the close (every half second; the interrupt() pin reads once). The last, a tap still opening, is the rule's own (#setState reads an open microphone from the
// ear's session), not the door's.
/** The dock's words and whether the fake microphone is open. @param {any} k */
const dockAndMic = (k) => `${k.agent.state.name}${k.agent.state.work ? `[${k.agent.state.work}]` : ''} mic=${k.platform.mic.isOpen() ? 'open' : 'closed'}`;
/** The dock and the microphone, read every half second, n times. @param {any} k @param {number} n */
const readsOf = async (k, n) => {
  /** @type {string[]} */
  const got = [];
  for (let i = 0; i < n; i++) {
    await new Promise((r) => setTimeout(r, 0.5 * k.agent.secondMs));
    got.push(dockAndMic(k));
  }
  return got;
};
/** Every read is `want`. @param {string[]} got @param {string} want @param {string} why */
const allReads = (got, want, why) => assert.deepEqual([...new Set(got)], [want], `${why}: ${got.join(' | ')}`);
/** A door a test holds shut until it lets go. */
const latch = () => {
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  return { held, release };
};
/** A kit whose model hears sound, so her turn writes down what it heard at its end; that write-down is held until `release`. @param {any[]} script */
const heldWriteDown = async (script) => {
  const wd = latch();
  const w = { writing: false, release: wd.release };
  const k = await agentKit([script], {
    models: [{ input: ['text', 'image', 'audio'] }], voice: { speechIn: ['send-audio'] },
    hold: async (/** @type {any} */ c) => { if (c.request.system === WRITE_DOWN) { w.writing = true; await wd.held; } },
  });
  return { k, w };
};
/** Her model's first call is held: she thinks until it is let go. @param {any[]} script */
const heldThinking = async (script) => {
  const model = latch();
  let calls = 0;
  const k = await agentKit([script], { voice: { speechIn: ['m-hear'], hears: [] }, hold: async () => { if (++calls === 1) await model.held; } });
  k.agent.send('Where should we eat?');
  await until(() => calls === 1);
  return { k, release: model.release };
};

// The plainest path: no Stop, no tap over her work, no other conversation. Older than the branch, but not the same on base: there the close set nothing and over() set Thinking… only while it was
// routing a line, so the dock read Listening over the closed microphone through the write-down; the door (#closeEar) is what shows her work instead.
test("a voice turn, she speaks as her last call and listens, nobody answers: once her listening's time has closed the microphone the dock shows her work to her turn's end (it writes down what it heard), never Listening", async (t) => {
  useClock(t);
  const { k, w } = await heldWriteDown([{ toolCalls: [{ name: 'speak', input: { text: 'Lunch or dinner?' } }] }, { text: 'where should we eat' }]);
  k.agent.tap();
  await until(() => mics(k).at(-1) === 'mic open');
  await hear(k, 'where-eat');
  await until(() => w.writing, 120_000);
  allReads(await readsOf(k, 6), 'thinking[Thinking…] mic=closed', 'her work, while her turn writes down what it heard');
  w.release();
  await idleAtOnce(k, 60_000);
  assert.equal(dockAndMic(k), 'sleeping mic=closed');
});

for (const how of ['stop', 'open']) {
  test(`${how === 'stop' ? 'the Stop' : 'another conversation opened'}, a tap and a line, then the stopped turn's end closes the line's microphone: the dock says she sleeps while that turn writes down what it heard, never Listening`, async (t) => {
    useClock(t);
    const wd = latch();
    let writing = 0;
    const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Let me check.' } }, { name: 'list', input: { path: '/trip/' } }] }, { text: 'where should we eat' }, say('Hello there.'), { text: 'what about dinner' }]], {
      models: [{ input: ['text', 'image', 'audio'] }], voice: { speechIn: ['send-audio'] },
      hold: async (/** @type {any} */ c) => { if (c.request.system === WRITE_DOWN && ++writing === 1) await wd.held; },
    });
    const other = await createTrip(k.ws, { title: 'Ramen crawl' });
    const step = holdNextStep(k);
    k.agent.tap();
    await until(() => mics(k).at(-1) === 'mic open');
    await hear(k, 'where-eat');
    await inTime(step.reached, 'her turn never reached the preparation of its next request');
    const opening = how === 'open' ? k.agent.open(other) : null;
    if (how === 'stop') k.agent.stop();
    k.agent.tap();
    await until(() => mics(k).at(-1) === 'mic open', 20_000);
    await hear(k, 'first-one');
    await new Promise((r) => setTimeout(r, 2 * k.agent.secondMs));
    assert.equal(dockAndMic(k), 'listening mic=open', 'the line is said, its microphone open: Listening');
    step.open();
    allReads(await readsOf(k, 10), 'sleeping mic=closed', "the stopped turn's end closed the microphone");
    wd.release();
    if (opening) await opening;
    await idleAtOnce(k, 60_000);
  });
}

for (const stopped of [true, false]) {
  test(`${stopped ? 'the Stop, a tap and a line' : 'a tap listening over her work'}, then another conversation opens while her turn still writes down what it heard: the dock ${stopped ? 'says she sleeps' : 'shows her work'}, never Listening`, async (t) => {
    useClock(t);
    const { k, w } = await heldWriteDown([say('Somewhere near.'), { text: 'where should we eat' }, say('Hello there.'), { text: 'what about dinner' }]);
    const other = await createTrip(k.ws, { title: 'Ramen crawl' });
    k.agent.tap();
    await until(() => mics(k).at(-1) === 'mic open');
    await hear(k, 'where-eat');
    await until(() => w.writing, 20_000);
    if (stopped) k.agent.stop();
    k.agent.tap();
    await until(() => mics(k).at(-1) === 'mic open', 20_000);
    if (stopped) await hear(k, 'first-one');
    await new Promise((r) => setTimeout(r, 1 * k.agent.secondMs));
    assert.equal(dockAndMic(k), stopped ? 'listening mic=open' : 'listening[Thinking…] mic=open');
    const opening = k.agent.open(other);
    allReads(await readsOf(k, 8), stopped ? 'sleeping mic=closed' : 'thinking[Thinking…] mic=closed', 'the open closed the microphone');
    w.release();
    await opening;
    await idleAtOnce(k, 60_000);
  });
}

test('voice goes off while a tap listens over her work: the dock shows her work again, never Listening', async (t) => {
  useClock(t);
  const { k, release } = await heldThinking([say('Here.')]);
  k.agent.tap();
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  assert.equal(dockAndMic(k), 'listening[Thinking…] mic=open');
  await k.voice.choose('off');
  allReads(await readsOf(k, 4), 'thinking[Thinking…] mic=closed', 'voice going off closed the microphone');
  release();
  await idleAtOnce(k, 60_000);
});

test('the microphone stops (sound stuck) while a tap listens over her work: the card says why and the dock shows her work again, never Listening', async (t) => {
  useClock(t);
  const { k, release } = await heldThinking([say('Here.')]);
  await k.voice.unlock();
  k.agent.tap();
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  assert.equal(dockAndMic(k), 'listening[Thinking…] mic=open');
  k.voice.soundStopped();
  allReads(await readsOf(k, 4), 'thinking[Thinking…] mic=closed', 'the failure closed the microphone');
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ['Tap the screen so Shiori can speak'], "the card says why: sound got stuck");
  release();
  await idleAtOnce(k, 60_000);
});

// Older than the branch (base's interrupt() has the same line). On the kit clock, as the pins around it: the poll below and the window's own time are both virtual, so the poll sees the open
// window before its time can pass (the real-clock version waited for a window of 190 ms, polled every 2 ms).
test('asleep, the window after she spoke listening, then interrupt() (Erase\'s, Start fresh\'s): the dock says she sleeps, not Listening for good', async (t) => {
  useClock(t);
  const model = latch();
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Which day?' } }] }, { text: 'Tuesday it is.' }]], {
    voice: { speechIn: ['m-hear'], hears: ['the first one'] }, hold: async () => { if (!calls++) await model.held; },
  });
  k.agent.send('Plan our day');
  await until(() => calls === 1);
  k.agent.send('Tuesday'); // typed before her line listens: nothing is open as the turn ends, so the window after her line opens anew
  model.release();
  await until(() => k.agent.listensOn && !k.agent.busy && k.platform.mic.isOpen(), 20_000);
  k.agent.interrupt();
  assert.equal(dockAndMic(k), 'sleeping mic=closed');
  await idleAtOnce(k, 60_000);
});

// A tap over her work, its open still inside Voice.open (the ear is set, no microphone yet): her next step sets Thinking…, and the rule reads an open microphone from the ear's session.
test('a tap over her work whose microphone is still opening when her next step sets Thinking…: the dock keeps One moment…, not Listening before any microphone', async (t) => {
  useClock(t);
  const first = latch();
  const second = latch();
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], {
    voice: { speechIn: ['m-hear'], hears: [] }, hold: async () => { calls++; if (calls === 1) await first.held; else if (calls === 2) await second.held; },
  });
  const how = k.voice.howToListen.bind(k.voice);
  let armed = false;
  k.voice.howToListen = async (/** @type {any[]} */ ...a) => { const r = await how(...a); armed = true; return r; };
  const settings = k.voice.settings.bind(k.voice);
  const open = latch();
  let reached = false;
  k.voice.settings = async (/** @type {any[]} */ ...a) => { if (armed && !reached) { reached = true; await open.held; } return settings(...a); };
  /** @type {string[]} */
  const states = [];
  k.agent.send('What files do we have?');
  await until(() => calls === 1);
  k.agent.on('state', () => states.push(dockAndMic(k)));
  k.agent.tap();
  await until(() => reached, 20_000); // inside Voice.open: the ear is set, no microphone yet
  first.release();
  await until(() => calls === 2, 20_000); // her next step has set Thinking… under the tap, and her second call is held: her turn still runs
  assert.ok(states.includes('opening[Thinking…] mic=closed'), `her next step's Thinking… was recorded under the opening tap: ${states.join(' | ')}`);
  assert.deepEqual(states.filter((s) => /^(listening|hearing).*mic=closed$/.test(s)), [], `Listening before the microphone opened: ${states.join(' | ')}`);
  assert.equal(dockAndMic(k), 'opening[Thinking…] mic=closed');
  open.release();
  await until(() => k.platform.mic.isOpen(), 20_000);
  await until(() => k.agent.state.name === 'listening', 20_000);
  assert.equal(dockAndMic(k), 'listening[Thinking…] mic=open');
  k.agent.stop();
  second.release();
  await idleAtOnce(k, 60_000);
});

// The door's Hearing you arm: a close while a line is being said (the dock says Hearing you) must not leave those words over the closed microphone. Voice going off flushes the line as a segment, which
// routes after the close, so the door (#closeEar) is what clears the words there; another conversation opening lets the line go (#route drops it) and sets the dock itself (open(): sleeping), so there
// the door is not the only thing that clears them. Free: the window after she spoke, nothing busy.
/** Someone starts a line and is still saying it: a fed clip with no pause after it. @param {any} k */
const midLine = async (k) => k.platform.mic.feed(cat(quiet(0.3), (await clip('gas-station')).subarray(0, 12_000)), 16_000);
for (const [how, want] of /** @type {const} */ ([['voice goes off', 'thinking[Thinking…] mic=closed'], ['another conversation opens', 'sleeping mic=closed']])) {
  test(`${how} while a line is said into a tap's microphone over her work: the dock never says Hearing you after the close`, async (t) => {
    useClock(t);
    const { k, release } = await heldThinking([sleep]);
    const other = await createTrip(k.ws, { title: 'Ramen crawl' });
    k.agent.tap();
    await until(() => mics(k).at(-1) === 'mic open', 20_000);
    await midLine(k);
    await until(() => k.agent.state.name === 'hearing', 20_000);
    const opening = how === 'voice goes off' ? k.voice.choose('off') : k.agent.open(other);
    allReads(await readsOf(k, 4), want, `the close came while they spoke (${how})`);
    release();
    await opening;
    await idleAtOnce(k, 60_000);
  });
}

test('voice goes off while a line is said into the window after she spoke (nothing busy): the dock says she sleeps, never Hearing you or Listening over the closed microphone', async (t) => {
  useClock(t);
  const model = latch();
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Which day?' } }] }, { text: 'Tuesday it is.' }, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['the first one'] }, hold: async () => { if (!calls++) await model.held; },
  });
  /** @type {string[]} */
  const states = [];
  k.agent.send('Plan our day');
  await until(() => calls === 1);
  k.agent.send('Tuesday'); // typed before her line listens: nothing is open as the turn ends, so the window after her line opens anew
  model.release();
  await until(() => k.agent.listensOn && !k.agent.busy && k.platform.mic.isOpen(), 20_000);
  await midLine(k);
  await until(() => k.agent.state.name === 'hearing', 20_000);
  k.agent.on('state', () => states.push(dockAndMic(k)));
  await k.voice.choose('off');
  await idleAtOnce(k, 60_000);
  assert.deepEqual(states.filter((s) => /^(hearing|listening)/.test(s)), [], `no Hearing you or Listening after the close: ${states.join(' | ')}`);
  assert.equal(dockAndMic(k), 'sleeping mic=closed');
});

/**
 * A conversation of five long answers (111,030 tokens of prompt each), an hour and a minute ago, whose next turn starts cold and due: it tidies up the conversation first (a slow
 * summary: the dock says "Working on tidying up the conversation"). Her voice is on, the clock the kit's. @param {import('node:test').TestContext} t
 */
const dueCold = async (t) => {
  useClock(t);
  const LONG = { input: 460, cacheRead: 100131, cacheWrite: 8718, cacheWrite1h: 1721, output: 893, reasoning: 0 };
  const k = await agentKit([[...Array.from({ length: 5 }, (_, i) => ({ ...say(`Answer ${i}`), usage: LONG })), say('Back.')]], {
    models: [{ providerId: 'claude-opus-5-5', contextWindow: 1_000_000, cacheTtls: ['5m', '1h'] }], utility: [{ text: 'Too slow.', delayMs: 20_000 }],
    agent: { timers: { set: () => 1, clear: () => {} } }, voice: { speechIn: ['m-hear'], hears: [] },
  });
  for (const line of ['Question 0', 'Question 1', 'Question 2', 'Question 3', 'Question 4']) {
    k.agent.send(line);
    await idleAtOnce(k, 60_000);
  }
  await new Promise((r) => setTimeout(r, 61 * 60_000));
  return k;
};

// The door's #rework gives her work back whatever it is: while she tidies up the conversation (the cold summary before her turn), a tap's 8 s close leaves her tidying on the dock, not Thinking….
test('a tap listens while she tidies up the conversation, then its 8 s close the microphone: the dock says she is tidying again, not Thinking…', async (t) => {
  const k = await dueCold(t);
  k.agent.send('I am back');
  await until(() => k.agent.state.name === 'away', 20_000); // the summary is being made (slow)
  assert.equal(k.agent.state.work, 'Working on tidying up the conversation');
  k.agent.tap();
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  assert.deepEqual([k.agent.state.name, k.agent.state.work], ['listening', 'Working on tidying up the conversation'], 'the tap listens beside her work');
  await until(() => mics(k).at(-1) === 'mic close', 20_000); // the tap's 8 s
  assert.deepEqual([k.agent.state.name, k.agent.state.work], ['away', 'Working on tidying up the conversation'], 'her tidying again, not Thinking…');
  k.agent.stop();
  await idleAtOnce(k, 60_000);
});

// The stopped spell's rule (#setState): a call that sets her work after the Stop (here the tidy-up, whose state is set after reads the Stop landed in) shows the open microphone of a tap made after
// the Stop, and once a line has made it her turn's (no longer the tap's) the rule's stopped branch decides: Hearing you while a second line is being said (it has no pause after it), not Listening.
test('the Stop while the turn reads her to-do list, then a tap, a line, and a second line being said, then the tidy-up sets its state: the dock says Hearing you, not Listening or tidying', async (t) => {
  const k = await dueCold(t);
  const read = latch();
  const readText = k.ws.readText.bind(k.ws);
  let reached = false;
  k.ws.readText = async (/** @type {string} */ scope, /** @type {string} */ path) => {
    if (path === '/todo.md' && !reached) { reached = true; await read.held; }
    return readText(scope, path);
  };
  k.agent.send('I am back');
  await until(() => reached, 20_000);
  k.agent.stop();
  assert.equal(k.agent.tap(), 'listening');
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  await hear(k, 'first-one'); // the tap's line: it makes the microphone her turn's
  await new Promise((r) => setTimeout(r, 1 * k.agent.secondMs));
  assert.equal(dockAndMic(k), 'listening mic=open', 'the line is routed');
  await midLine(k);
  await until(() => k.agent.state.name === 'hearing', 20_000);
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', () => states.push(dockAndMic(k)));
  read.release(); // the turn goes on to its tidy-up, and the rule decides what its state shows
  await idleAtOnce(k, 60_000);
  // The tidy-up's state shows the open microphone, Hearing you (never Listening, never tidying); then the stopped turn's end closes the microphone, and the line's own turn (tidying again) follows.
  assert.deepEqual(states.slice(0, 2), ['hearing mic=open', 'sleeping mic=closed'], `the tidy-up's state after the Stop, then the stopped turn's end: ${states.join(' | ')}`);
});

// The door's offline arm: a close with nothing busy says Offline when annai is offline, not Tap to talk.
test("a tap's 8 s close the microphone with nothing busy while annai is offline: the dock says Offline, not Tap to talk", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Hello.')]], { voice: { speechIn: ['m-hear'], hears: [] }, agent: { online: () => false } });
  k.agent.tap();
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  assert.equal(dockAndMic(k), 'listening mic=open');
  await new Promise((r) => setTimeout(r, 9 * k.agent.secondMs));
  assert.equal(dockAndMic(k), 'offline mic=closed', "the tap's 8 s closed the microphone and the dock says Offline");
});

// A tap's microphone already open over her work when she asks with buttons (her turn began with voice off, so her question is no spoken one: #waitFor): it serves her question as a
// microphone that opens after it does (#tapListen). The dock says Listening, the line said into it answers her question (not a line queued behind it, "[heard while you were
// thinking]"), her reply to it is said aloud, and with nothing said the card waits for its buttons once the tap's 8 s have closed it.
for (const said of [true, false]) {
  test(`a tap's microphone is open over her work when she asks with buttons (voice off at her turn's start): it listens for the answer, ${said ? 'the line said into it answers her question' : 'and when its 8 s close it the card waits for its buttons'}`, async (t) => {
    useClock(t);
    const model = latch();
    let calls = 0;
    const k = await agentKit([[{ toolCalls: [{ name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }] }, say('Lunch it is.')]], {
      voice: { speechIn: ['m-hear'], hears: ['where can we have lunch'] }, hold: async () => { if (++calls === 1) await model.held; },
    });
    await k.voice.choose('off');
    k.agent.send('Plan our lunch');
    await until(() => calls === 1);
    await k.voice.choose('on');
    k.agent.tap();
    await until(() => mics(k).at(-1) === 'mic open', 20_000);
    model.release();
    await until(() => k.agent.asking && k.agent.pendingId !== null, 20_000);
    assert.equal(dockAndMic(k), 'listening mic=open', 'her question waits and the open microphone listens for its answer');
    if (said) {
      await hear(k, 'where-eat');
      await idleAtOnce(k, 60_000);
      assert.deepEqual((await results(k, 'ask')).map((/** @type {any} */ e) => e.data.content), ['The user said:'], 'the line answered her question');
      assert.deepEqual(k.requests[1].messages.at(-1).parts.map((/** @type {any} */ p) => p.text ?? p.content), ['The user said:', 'where can we have lunch'], 'her next request carries it as the answer, no line queued behind it');
      assert.deepEqual(plays(k), ['Lunch it is.'], 'her reply to an answer said into the microphone is said aloud');
    } else {
      await new Promise((r) => setTimeout(r, 9 * k.agent.secondMs)); // the tap's 8 s and a second
      allReads(await readsOf(k, 4), 'waiting mic=closed', "the tap's 8 s closed the microphone and her question waits for its buttons");
      assert.equal(k.agent.asking, true);
      k.agent.stop();
      await idleAtOnce(k, 60_000);
    }
  });
}

// A tap's microphone while she works ends 8 s from the tap, and nothing said or judged moves it (spec §10.4): a second line inside those 8 s is heard, a line after them needs another tap.
// Each line takes 3 s to say (the speech, the clock, then the pause).
/** One line said over 3 s: its first half, the clock 3 s on, then the rest and the pause that ends it. @param {any} k @param {string} name */
const saidOver3s = async (k, name) => {
  const full = await clip(name);
  k.platform.mic.feed(cat(quiet(0.3), full.subarray(0, 8_000)), 16_000);
  await new Promise((r) => setTimeout(r, 3 * k.agent.secondMs));
  k.platform.mic.feed(cat(full.subarray(8_000), quiet(1)), 16_000);
};
test("lines said into a tap's microphone while she works: a second line inside the tap's 8 s is heard, and the second moves nothing: the microphone closes at the tap's end", async (t) => {
  useClock(t);
  const model = latch();
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['line one', 'line two', 'line three'] }, hold: async () => { if (++calls === 1) await model.held; },
  });
  const secondMs = k.agent.secondMs;
  k.agent.send('What files do we have?');
  await until(() => calls === 1);
  k.agent.tap();
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  await saidOver3s(k, 'where-eat'); // 0 to 3 s from the tap
  await new Promise((r) => setTimeout(r, 1 * secondMs));
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', "4 s from the tap, after the first line's end");
  await saidOver3s(k, 'first-one'); // 4 to 7 s: inside the tap's 8 s
  await new Promise((r) => setTimeout(r, 0.5 * secondMs));
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', "7.5 s from the tap, a half second before its 8 s end: the second line moved nothing");
  await new Promise((r) => setTimeout(r, 1 * secondMs));
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "the tap's 8 s end closed it, and her work shows");
  model.release();
  await idleAtOnce(k, 60_000);
  const joined = k.requests[1].messages.at(-1).parts.filter((/** @type {any} */ x) => x.type === 'text').map((/** @type {any} */ x) => x.text);
  assert.deepEqual(joined.filter((/** @type {string} */ x) => x.startsWith('[')), Array(2).fill('[heard while you were thinking]'), 'both lines inside the tap joined her turn');
});

// A line said after the tap's 8 s while she works is not heard: the microphone is closed and the dock shows her work. A tap then opens a fresh 8 s, and a line said in it is heard.
test("a line said after the tap's 8 s while she works is not heard, and a tap in that state opens a fresh 8 s for the next line", async (t) => {
  useClock(t);
  const model = latch();
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['line one', 'line two'] }, hold: async () => { if (++calls === 1) await model.held; },
  });
  const secondMs = k.agent.secondMs;
  k.agent.send('What files do we have?');
  await until(() => calls === 1);
  k.agent.tap();
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  const tapped = Date.now();
  await new Promise((r) => setTimeout(r, 5 * secondMs));
  await hear(k, 'where-eat'); // 5 s into the tap's 8: a window of its own from this line would run to 13 s
  await new Promise((r) => setTimeout(r, Math.max(0, tapped + 8.5 * secondMs - Date.now()))); // 8.5 s from the tap: a line said now finds nothing listening
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "8.5 s from the tap, half a second after its 8 s: the microphone is closed (a line said now is not heard) and the dock shows her work");
  k.agent.tap(); // a tap in that state: a fresh 8 s
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  const tapped2 = Date.now();
  await new Promise((r) => setTimeout(r, 7 * secondMs));
  assert.equal(dockAndMic(k), 'listening[Thinking…] mic=open', "7 s after the second tap, a second before its 8 s end");
  await hear(k, 'first-one'); // a second before the tap's 8 s end (fed at once on the test's clock): a window of its own from the line's end would run to about 15 s
  await new Promise((r) => setTimeout(r, Math.max(0, tapped2 + 8.5 * secondMs - Date.now())));
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "8.5 s after the second tap, half a second past its 8 s: the tap's end closed it, not a window from the line");
  model.release();
  await idleAtOnce(k, 60_000);
  const joined = k.requests[1].messages.at(-1).parts.filter((/** @type {any} */ x) => x.type === 'text').map((/** @type {any} */ x) => x.text);
  assert.deepEqual(joined.filter((/** @type {string} */ x) => x.startsWith('[')), Array(2).fill('[heard while you were thinking]'), 'the line before the close and the line after the second tap joined her turn');
});

// Chatter heard while she works gives her working microphone nothing (spec §10.4): a line the gate sets aside 5 s into the window leaves its end where the tap set it.
test("chatter said into her working microphone 5 s into the tap's 8: the microphone still closes 8 s after the tap, not after the chatter", async (t) => {
  useClock(t);
  const model = latch();
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['line one', 'the radio'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'B' } }] }] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId !== 'model-d' && ++calls === 1) await model.held; },
  });
  const secondMs = k.agent.secondMs;
  k.agent.send('What files do we have?');
  await until(() => calls === 1);
  k.agent.tap();
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  await hear(k, 'where-eat');
  await new Promise((r) => setTimeout(r, 5 * secondMs));
  await hear(k, 'first-one'); // the gate sets it aside
  await new Promise((r) => setTimeout(r, 2.5 * secondMs));
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', "7.5 s after the first line's end, 2.5 s after the chatter");
  await new Promise((r) => setTimeout(r, 1 * secondMs));
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "8.5 s after the first line's end: the tap's 8 s are over, and the chatter gave the microphone no time of its own");
  model.release();
  await idleAtOnce(k, 60_000);
});

// Talk radio over her working microphone (spec §10.4): chatter lines each begun before the verdict on the one before it hold nothing. The chain's first line begins inside the tap's 8 s and is heard to its
// end; the microphone closes there, before any verdict (the gate takes 1 s or 2 s), so the next chatter line would find nothing open (before, each line's own 8 s kept it open for as long as the chatter came).
// The test feeds that first chatter line and checks the microphone closed at its end; the next line is not fed.
for (const gateS of [1, 2]) {
  test(`radio chatter, gate ${gateS} s: her working microphone closes at the first chatter line's end after the tap's 8 s, before any verdict`, async (t) => {
    useClock(t);
    const model = latch();
    let calls = 0;
    const gates = [{ toolCalls: [{ name: 'decide', input: { option: 'B' } }] }];
    const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, sleep]], {
      voice: { speechIn: ['m-hear'], hears: ['line one', 'radio 0'], decide: gates },
      hold: async (/** @type {any} */ c) => {
        if (c.model.providerId === 'model-d') return new Promise((r) => setTimeout(r, gateS * k.agent.secondMs));
        if (++calls === 1) await model.held;
      },
    });
    const secondMs = k.agent.secondMs;
    const pause = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
    k.agent.send('What files do we have?');
    await until(() => calls === 1);
    k.agent.tap();
    await until(() => mics(k).at(-1) === 'mic open', 20_000);
    await hear(k, 'where-eat');
    await pause(7 * secondMs);
    const full = await clip('gas-station');
    k.platform.mic.feed(cat(quiet(0.3), full.subarray(0, 12_000)), 16_000); // the first chatter line begins inside the tap's 8 s
    await pause(1.5 * secondMs); // and is still being said past it
    assert.equal(dockAndMic(k), 'hearing[Thinking…] mic=open', "the first chatter line is heard to its end past the tap's 8 s");
    k.platform.mic.feed(cat(full.subarray(12_000), quiet(1)), 16_000); // it ends
    await pause(0.25 * secondMs); // the next one would begin before its verdict
    assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "the microphone closed at the chatter line's end, before any verdict: the next line has nothing to be heard in");
    await pause(3 * secondMs);
    assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', 'and stays closed');
    model.release();
    await idleAtOnce(k, 60_000);
  });
}

// A line that begins inside her working microphone's 8 s and ends after it is heard to its end, and the microphone closes then (#armEar is not armed while someone speaks, and the line's end arms it
// at the tap's time, already past), with the quick gate taking 0 s or 1 s to judge it, and with no gate at all but a config read that yields (#gate always awaits it; the kit's read is held by the
// clock, so the test makes it yield as a real read does). The verdict comes after the close and moves nothing: the line still joins her turn.
/**
 * @param {import('node:test').TestContext} t @param {{ gateS?: number, yields?: boolean }} o gateS: the gate's seconds (none: no quick-decision model); yields: the config read takes a turn of the clock
 */
const straddleKit = async (t, { gateS, yields = false }) => {
  useClock(t);
  const model = latch();
  let calls = 0;
  const pause = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
  const gates = ['A', 'A', 'A'].map((option) => ({ toolCalls: [{ name: 'decide', input: { option } }] }));
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['line one', 'line two', 'line three'], ...(gateS === undefined ? {} : { decide: gates }) },
    hold: async (/** @type {any} */ c) => {
      if (c.model.providerId === 'model-d') return pause(Number(gateS) * k.agent.secondMs);
      if (++calls === 1) await model.held;
    },
  });
  if (yields) {
    const read = k.llm.config;
    k.llm.config = async () => { await pause(0); return read(); };
  }
  const secondMs = k.agent.secondMs;
  k.agent.send('What files do we have?');
  await until(() => calls === 1);
  k.agent.tap();
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  await hear(k, 'where-eat');
  await pause(7 * secondMs);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', "7 s after line one, a second before the tap's 8 s end");
  const full = await clip('gas-station');
  k.platform.mic.feed(cat(quiet(0.3), full.subarray(0, 12_000)), 16_000); // line two begins inside the tap's 8 s
  await pause(1.5 * secondMs); // past the tap's end, still being said
  assert.equal(dockAndMic(k), 'hearing[Thinking…] mic=open', "line two is still being said past the tap's end: the microphone stays until its end");
  k.platform.mic.feed(cat(full.subarray(12_000), quiet(1)), 16_000); // and ends after it
  const ended = Date.now();
  return { k, model, pause, ended };
};
for (const o of /** @type {const} */ ([{ name: 'gate 0 s', gateS: 0 }, { name: 'gate 1 s', gateS: 1 }, { name: 'no gate, a config read that yields', yields: true }])) {
  test(`a line begun inside her working microphone's 8 s and ended after it, ${o.name}: it is heard whole, and the microphone closes at its end`, async (t) => {
    const { k, model, pause, ended } = await straddleKit(t, o);
    const secondMs = k.agent.secondMs;
    await pause((o.gateS ?? 0) * secondMs + 0.25 * secondMs - (Date.now() - ended)); // a quarter second past the verdict, which comes at the gate's seconds (at once with none)
    assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "a quarter second after the verdict on line two, the microphone is closed: nothing said or judged moved the tap's end");
    model.release();
    await idleAtOnce(k, 60_000);
    // Her call after the tool result: the gate's calls come before it, and a nudge after.
    const texts = (/** @type {any} */ r) => r.messages.at(-1).parts.filter((/** @type {any} */ x) => x.type === 'text').map((/** @type {any} */ x) => x.text);
    const joined = k.requests.map(texts).find((/** @type {string[]} */ x) => x.some((y) => y.startsWith('[heard while'))) ?? [];
    assert.deepEqual(joined.filter((/** @type {string} */ x) => x.startsWith('[')), Array(2).fill('[heard while you were thinking]'), 'both lines joined her turn, the straddling one whole');
  });
}
test("a line begun inside her working microphone's 8 s and ended after it, judged for 1 s: the microphone closes at its end, not at the verdict", async (t) => {
  const { k, model, pause, ended } = await straddleKit(t, { gateS: 1 });
  const secondMs = k.agent.secondMs;
  await pause(0.5 * secondMs - (Date.now() - ended));
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "a half second after the line's end, the verdict still 0.5 s off: closed");
  model.release();
  await idleAtOnce(k, 60_000);
});

// A Stop between the tap and its microphone (the read of how to listen, or an open that holds the lock): the tap's open gives up before it opens, so the audio session never goes to
// play-and-record and the microphone never flickers on (the music keeps playing); a tap after the Stop listens.
test('a tap, then the Stop while it reads how to listen: no microphone opens and the audio session stays; a fresh tap after listens', async (t) => {
  useClock(t);
  const k = await agentKit([[say('Okay.')]], { voice: { speechIn: ['m-hear'], hears: [] } });
  const how = k.voice.howToListen.bind(k.voice);
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  k.voice.howToListen = async (/** @type {any[]} */ ...a) => { await gate; return how(...a); };
  const sessions = k.platform.sessions.length;
  assert.equal(k.agent.tap(), 'listening');
  k.agent.stop();
  release();
  await new Promise((r) => setTimeout(r, 200));
  assertStopOpenedNoMic(k, 0);
  assert.deepEqual(k.platform.sessions.slice(sessions), [], 'no play-and-record');
  assert.ok(!['listening', 'opening'].includes(k.agent.state.name), `the dock says ${k.agent.state.name}`);
  k.voice.howToListen = how;
  assert.equal(k.agent.tap(), 'listening');
  await until(() => k.agent.state.name === 'listening');
  assert.equal(micOpens(k), 1, 'the fresh tap opened one');
});

/** Holds howToListen (the read before a microphone opens): `reached` counts the calls waiting, `release` lets them all go. @param {any} k */
function gateHow(k) {
  const how = k.voice.howToListen.bind(k.voice);
  const g = { reached: 0, release: () => {} };
  const gate = new Promise((r) => { g.release = () => r(undefined); });
  k.voice.howToListen = async (/** @type {any[]} */ ...a) => { g.reached++; await gate; return how(...a); };
  return g;
}

// The Stop opens nothing, whoever asked for the microphone: one count of the Stop (Agent#stops), read when an open is asked, lets every open asked before it go
// (a tap's, the turn's own listening, the window after her line), and a tap after the Stop is its own.
test('the Stop while the window after her line still reads how to listen, and she is no longer busy: no microphone opens and the dock never says Listening', async (t) => {
  useClock(t);
  let go = () => {};
  const gate = new Promise((r) => { go = () => r(undefined); });
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Which day?' } }] }, { text: 'Tuesday it is.' }]], {
    voice: { speechIn: ['m-hear'], hears: ['the first one'] },
    hold: async () => { if (!calls++) await gate; },
  });
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', (/** @type {any} */ s) => states.push(s.name));
  const g = gateHow(k);
  k.agent.send('Plan our day');
  await until(() => calls === 1);
  k.agent.send('Tuesday'); // typed before her line listens: nothing is open as the turn ends, so the window after her line opens anew
  go();
  await until(() => g.reached >= 1 && k.agent.listensOn && !k.agent.busy);
  const from = states.length;
  const before = micOpens(k);
  k.agent.stop();
  g.release();
  await new Promise((r) => setTimeout(r, 300));
  assertStopOpenedNoMic(k, before);
  assert.ok(!states.slice(from).includes('listening'), `the dock said Listening after the Stop: ${states.slice(from)}`);
  assertDockNotListening(k);
});

test("the Stop while her line's own listening (the turn's) still reads how to listen: no microphone opens, not even to close again", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Which day would you like?' } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { speechIn: ['m-hear'], hears: [] } });
  const g = gateHow(k);
  k.agent.send('Plan our day');
  await until(() => g.reached >= 1 && k.said.includes('Which day would you like?'));
  const before = micOpens(k);
  const sessions = k.platform.sessions.length;
  k.agent.stop();
  g.release();
  await new Promise((r) => setTimeout(r, 300));
  await idleAtOnce(k);
  assertStopOpenedNoMic(k, before);
  assert.ok(!k.platform.sessions.slice(sessions).includes('play-and-record'), `play-and-record after the Stop: ${k.platform.sessions.slice(sessions)}`);
});

test("the Stop with her turn's listening queued behind a tap's microphone that still opens: neither opens", async (t) => {
  useClock(t);
  let go = () => {};
  const gate = new Promise((r) => { go = () => r(undefined); });
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Which day would you like?' } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], {
    voice: { speechIn: ['m-hear'], hears: [] },
    hold: async () => { if (!calls++) await gate; },
  });
  const g = gateHow(k);
  k.agent.send('Plan our day');
  await until(() => calls === 1);
  k.agent.tap(); // while she thinks: the tap's open reads how to listen and holds the lock
  await until(() => g.reached >= 1);
  go(); // her line is said and its listening queues behind the tap's open
  await until(() => k.said.includes('Which day would you like?'));
  await new Promise((r) => setTimeout(r, 100));
  const before = micOpens(k);
  const sessions = k.platform.sessions.length;
  k.agent.stop();
  g.release();
  await new Promise((r) => setTimeout(r, 300));
  await idleAtOnce(k);
  assertStopOpenedNoMic(k, before);
  assert.ok(!k.platform.sessions.slice(sessions).includes('play-and-record'), `play-and-record after the Stop: ${k.platform.sessions.slice(sessions)}`);
});

test('a tap pressed after the Stop, while the open the Stop let go is still reading how to listen, listens: one microphone, the fresh tap\'s', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { speechIn: ['m-hear'], hears: [] } });
  const g = gateHow(k);
  assert.equal(k.agent.tap(), 'listening');
  await until(() => g.reached >= 1);
  k.agent.stop();
  assert.equal(k.agent.tap(), 'listening'); // queued behind the first open, still held in howToListen
  g.release();
  await until(() => k.agent.state.name === 'listening');
  assert.equal(micOpens(k), 1, `one microphone, the fresh tap's: ${mics(k)}`);
  assert.equal(k.platform.mic.isOpen(), true);
});

// A Stop that lands inside Voice.open's own reads (after the loop's last check, before the platform's session is set) can't call that open off: the microphone's mark may flash, but the
// audio session it set after the Stop's own close goes back to playback, so the traveller's music plays on.
test("the Stop while Voice.open still reads its settings (past the loop's last check): the audio session ends on playback and no microphone is left open", async (t) => {
  useClock(t);
  const k = await agentKit([[sleep]], { voice: { speechIn: ['m-hear'], hears: [] } });
  const how = k.voice.howToListen.bind(k.voice);
  let armed = false;
  k.voice.howToListen = async (/** @type {any[]} */ ...a) => { const r = await how(...a); armed = true; return r; };
  const settings = k.voice.settings.bind(k.voice);
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  let reached = false;
  k.voice.settings = async (/** @type {any[]} */ ...a) => {
    if (armed && !reached) {
      reached = true;
      await gate;
    }
    return settings(...a);
  };
  assert.equal(k.agent.tap(), 'listening');
  await until(() => reached);
  const from = k.platform.sessions.length;
  k.agent.stop();
  release();
  await until(() => !k.agent.tapOpening, 20_000); // cleared once the open has resolved, after its let-go branch
  assert.deepEqual(k.platform.sessions.slice(from), ['playback', 'play-and-record', 'playback'], 'the Stop closed to playback, the open set play-and-record, and its let-go set playback again');
  assert.equal(k.platform.mic.isOpen(), false, 'no microphone is left open');
  assert.ok(!['listening', 'opening', 'hearing'].includes(k.agent.state.name), `the dock says ${k.agent.state.name}`);
});

// A line of the user's already queued when her question is asked ends it before it is put: neither shown nor said (voice on or off), and she is told, as for a line that came while it waited.
for (const voice of /** @type {const} */ (['on', 'off'])) {
  test(`her question asked after a line of the user's was queued (voice ${voice}): neither shown nor said, and she is told it was not put and the line follows (her next request carries it)`, async (t) => {
    useClock(t);
    /** @type {() => void} */
    let release = () => {};
    const gate = new Promise((r) => { release = () => r(undefined); });
    let calls = 0;
    const k = await agentKit([[{ toolCalls: [{ name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }] }, say('Near the station, then.')]], { voice: { mode: voice, speechIn: ['m-hear'], hears: [] }, hold: async () => { if (++calls === 1) await gate; } });
    k.agent.send('Where should we eat?');
    await until(() => calls === 1);
    k.agent.send('Somewhere near the station'); // typed while her turn runs: queued
    release();
    await idleAtOnce(k);
    assert.equal((await k.events(['out.ask'])).length, 0, 'not shown');
    assert.ok(!k.said.includes('Lunch or dinner?'), 'not said');
    assert.match((await results(k, 'ask'))[0].data.content, /^Your question was not put, neither shown nor said: the user sent a message before it could be, so it has no buttons\. What they sent follows/);
    assert.equal(k.requests.length, 2, 'her turn went on with one more request');
    assert.ok(JSON.stringify(k.requests[1].messages).includes('Somewhere near the station'), "the line follows: her next request carries it");
  });
}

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

// The dock's Stop (its own button, agent.stop()) as her turn ends, while the listening after her line is open or still opening (the backlog triage's pick,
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
    let stop = false;
    let from = 0;
    /** The dock's Stop, once the listening after her line is under way and her turn still runs. */
    const press = () => {
      if (stop || !k.agent.listensOn || !k.agent.busy) return;
      from = states.length;
      k.agent.stop();
      stop = true;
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
    assert.ok(stop, 'the Stop was pressed');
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

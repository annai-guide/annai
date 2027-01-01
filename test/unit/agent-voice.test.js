import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, hear, idleAtOnce, inTime, micOpens, assertStopOpenedNoMic, assertDockNotListening, holdNextStep, holdAtDoor, rescript } from './agent-kit.js';
import { clip, quiet, cat } from './voice-kit.js';
import { useClock } from './clock.js';
import { createTrip } from '../../src/core/scopes.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { STOP_LINE } from '../../src/core/agent/transcript.js';
import { WRITE_DOWN } from '../../src/core/voice/voice.js';
import { NOT_TRANSCRIBED } from '../../src/core/voice/resolve.js';
import { readConfig, saveRoles } from '../../src/core/llm/config.js';
import { updateAppSettings } from '../../src/core/settings.js';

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

test("with voice on, each half waits for its model's first words the shorter of the voice's wait and its role's own: Koe · Chat the 8 s its field shows, or what is typed there, never the voice's 15 (20.3)", async (t) => {
  useClock(t);
  for (const [typed, koes] of /** @type {[number | undefined, number][]} */ ([[undefined, 8_000], [12, 12_000], [40, 15_000]])) {
    const k = await agentKit([{ rules: [{ match: '.', reply: { toolCalls: [{ name: 'sleep', input: {} }] } }] }], { koe: { talk: { rules: [{ match: '.', reply: say('Here.') }] } }, voice: {} });
    if (typed) {
      const { roles } = await readConfig(k.ws);
      await saveRoles(k.ws, { ...roles, 'koe-classic': { ...roles['koe-classic'], firstOutputSeconds: typed } });
    }
    /** @type {any[]} */
    const calls = [];
    const call = k.llm.call;
    k.llm.call = (/** @type {any} */ c) => { calls.push(c); return call(c); };
    k.agent.send('Hi');
    await idleAtOnce(k);
    assert.equal(calls.find((c) => c.role === 'koe-classic').firstOutputMs, koes, `Koe · Chat, ${typed ?? 'nothing'} typed`);
  }
});

test("voice's wait for her first words over 30 s holds for one Shiori and Kokoro with nothing typed for their role, as only Koe · Chat has a shorter wait unset; a wait typed for the role still holds where it is shorter (spec §9.6)", async (t) => {
  useClock(t);
  const quiet = { toolCalls: [{ name: 'sleep', input: {} }] };
  for (const [name, koe, typed, wants] of /** @type {[string, boolean, number | undefined, number][]} */ ([['one Shiori', false, undefined, 60_000], ['one Shiori, 20 typed', false, 20, 20_000], ['Kokoro beside Koe', true, undefined, 60_000]])) {
    // Kokoro has voice's wait only while she talks herself, with Koe down (a refused key here).
    const k = await agentKit([[say('Here.'), quiet]], { voice: {}, ...(koe ? { koe: { talk: [{ error: 'auth', message: 'bad key' }] } } : {}) });
    await updateAppSettings(k.ws, { voice: { firstWordsSeconds: 60 } });
    if (typed) {
      const { roles } = await readConfig(k.ws);
      await saveRoles(k.ws, { ...roles, main: { ...roles.main, firstOutputSeconds: typed } });
    }
    /** @type {any[]} */
    const calls = [];
    const call = k.llm.call;
    k.llm.call = (/** @type {any} */ c) => { calls.push(c); return call(c); };
    k.agent.send('Hi');
    await idleAtOnce(k);
    if (koe) {
      assert.equal(k.agent.koeState, 'down');
      calls.length = 0;
      k.agent.send('And lunch?');
      await idleAtOnce(k);
    }
    assert.equal(calls.find((c) => c.role === 'main').firstOutputMs, wants, name);
  }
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
  const k = await agentKit([[broken('Model one says this.')], [broken('Model two says that.')]], { voice: {}, waits: true });
  k.agent.send('Hi');
  await idleAtOnce(k, 120_000);
  assert.equal(k.requests.length, 6, 'a reply that broke off had got through, so each model has both of its tries, all broken off');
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
  const k = await agentKit([[{ stream: true, pieceMs: 100, toolCalls: [{ name: 'wait', input: { seconds: 30 } }, { name: 'speak', input: { text: LONG } }] }]], { voice: { playMs: 200 } });
  k.agent.send('Hi');
  await until(() => plays(k).length === 3); // her last sentence plays as the wait's call runs
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual((await k.events(['tool.call'])).map((/** @type {any} */ e) => e.data.name), ['wait']);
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

/** Voice goes off just as her nth line of a type is written: after its write, before her voice begins. @param {any} k @param {string} type @param {number} n */
function offAsWritten(k, type, n) {
  const tx = k.store.tx.bind(k.store);
  let off = false;
  k.store.tx = async (/** @type {any[]} */ ...a) => {
    const r = await tx(...a);
    if (!off && a[1] === 'readwrite' && (await tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(k.trip, { types: [type] }))).length === n) {
      off = true;
      await k.voice.choose('off');
    }
    return r;
  };
}

test('voice goes off between a line\'s write and her voice: the second line of a reply is shown, not said, and no microphone opens (spec §10.5)', async (t) => {
  useClock(t);
  // sleep is a reply of its own: she listens after the first line, and would after the second.
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Line one.' } }, { name: 'speak', input: { text: 'There is a taco stand ahead.' } }] }, sleep]], { voice: { mode: 'on' } });
  offAsWritten(k, 'out.speak', 2);
  k.agent.send('Hi');
  await idleAtOnce(k);
  assert.equal(k.voice.mode.on, false);
  assert.deepEqual(plays(k), ['Line one.'], 'before 2026-12-24 the second was said aloud with voice off');
  assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text), ['Line one.', 'There is a taco stand ahead.']);
  assert.deepEqual(mics(k), ['mic open', 'mic close'], 'the first line\'s window only: none opens once voice is off');
});

test('voice goes off between a question\'s write and her voice: it isn\'t said, and its buttons wait and answer (spec §10.5)', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'ask', input: { question: 'Stop at the beach?', options: ['Yes', 'No'] } }] }, sleep]], { voice: { mode: 'on' } });
  offAsWritten(k, 'out.ask', 1);
  k.agent.send('Hi');
  await until(() => k.agent.state.name === 'waiting', 60_000);
  assert.equal(k.voice.mode.on, false);
  assert.deepEqual(plays(k), [], 'before 2026-12-24 it was said aloud with voice off');
  assert.deepEqual(mics(k), []);
  k.agent.answer(/** @type {string} */ (k.agent.pendingId), 'Yes');
  await idleAtOnce(k);
  assert.equal((await results(k, 'ask'))[0].data.content, 'The user chose: Yes');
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

// What they are saying as they press the Stop is let go, as with phone dictation (with Koe · Live the words written down by then stay, marked ✂): only a line said whole before it is theirs.
for (const how of ['asleep before their tap', 'at work as they tapped']) {
  test(`the Stop while they speak, she ${how}: what they were saying goes nowhere, and she says nothing`, async (t) => {
    useClock(t);
    let go = () => {};
    const door = new Promise((r) => { go = () => r(undefined); });
    const k = await agentKit([[say('Nothing.'), say('You said something.')]], { voice: { speechIn: ['m-hear'], hears: ['well maybe we'] }, hold: () => door });
    if (how === 'at work as they tapped') {
      k.agent.send('Where should we eat?');
      await until(() => k.requests.length === 1);
    }
    const before = k.requests.length;
    k.agent.tap();
    await until(() => k.agent.state.name === 'listening');
    const line = await clip('where-eat');
    k.platform.mic.feed(cat(quiet(0.3), line.subarray(0, Math.round(line.length * 0.6))), 16_000);
    assert.equal(k.agent.state.name, 'hearing');
    k.agent.stop();
    go();
    await idleAtOnce(k);
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual([k.requests.length - before, k.transcribed, plays(k), (await k.events(['heard'])).length], [0, [], [], 0]);
    assert.deepEqual([k.agent.state.name, k.platform.mic.isOpen()], ['sleeping', false]);
    k.agent.tap(); // and the next tap is as any
    await until(() => k.agent.state.name === 'listening');
    await hear(k, 'where-eat');
    await idleAtOnce(k);
    assert.equal((await k.events(['heard'])).length, 1);
  });
}

for (const [what, tool] of /** @type {const} */ ([
  ['after she spoke', { name: 'speak', input: { text: 'Which day?' } }],
  ['in her wait', { name: 'wait', input: { seconds: 60 } }],
  ['in her question', { name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }],
])) {
  test(`the Stop while they speak into her own listening, ${what}: what they were saying goes nowhere`, async (t) => {
    useClock(t);
    const k = await agentKit([[{ toolCalls: [tool] }, sleep, sleep]], { voice: { speechIn: ['m-hear'], hears: ['well maybe we'] } });
    k.agent.send('Plan our day');
    await until(() => k.agent.state.name === 'listening');
    const line = await clip('where-eat');
    k.platform.mic.feed(cat(quiet(0.3), line.subarray(0, Math.round(line.length * 0.6))), 16_000);
    await until(() => k.agent.state.name === 'hearing');
    const before = k.requests.length;
    k.agent.stop();
    await idleAtOnce(k);
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual([k.requests.length - before, k.transcribed, (await k.events(['heard'])).length, k.platform.mic.isOpen()], [0, [], 0, false]);
  });
}

test('a line said whole before the Stop, still judged as it comes while another sound is under way, is theirs and is answered; the one under way goes nowhere', async (t) => {
  useClock(t);
  let open = () => {};
  const door = new Promise((r) => { open = () => r(undefined); });
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Which beach?' } }] }, say('North it is.')]], {
    voice: { speechIn: ['m-hear'], hears: ['the north one', 'and then'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'A' } }] }] },
    hold: (/** @type {any} */ c) => (c.model.providerId === 'model-d' ? door : Promise.resolve()),
  });
  k.agent.send('Take me to the sea');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat'); // into her own listening: the quick decision judges it
  await until(() => (k.sent['model-d'] ?? []).length === 1);
  const line = await clip('where-eat');
  k.platform.mic.feed(cat(quiet(0.3), line.subarray(0, Math.round(line.length * 0.6))), 16_000);
  assert.equal(k.agent.state.name, 'hearing');
  k.agent.stop();
  open();
  await new Promise((r) => setTimeout(r, 300));
  await idleAtOnce(k);
  assert.deepEqual((await k.events(['heard.text'])).map((/** @type {any} */ e) => e.data.text), ['the north one']);
  assert.deepEqual(plays(k), ['Which beach?', 'North it is.']);
});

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

test('a question of hers that no voice could say: a card says why it was silent, as for a line of hers, and she is told with the answer', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'ask', input: { question: 'Shall I move the dinner?', options: ['Yes', 'No'] } }] }, say('Moved.')]], { voice: {} });
  k.llm.synthesize = async () => { throw new Error('no connection'); };
  k.agent.send('We are running late');
  await until(() => k.agent.pendingId !== null, 60_000);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ["Shiori couldn't speak aloud"]);
  assert.deepEqual(mics(k), []); // nobody heard a question: nothing listens for its answer
  k.agent.answer(k.agent.pendingId, 'Yes');
  await idleAtOnce(k, 60_000);
  assert.equal((await results(k, 'ask'))[0].data.content, 'Not said aloud: no voice in the speech-out list could speak. It was shown on screen instead; the user may type. The user chose: Yes');
});

test('a line of hers that no voice could say: the same card says why it was silent', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Shall we go?' } }] }, sleep]], { voice: {} });
  k.llm.synthesize = async () => { throw new Error('no connection'); };
  k.agent.send('We are running late');
  await idleAtOnce(k, 60_000);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ["Shiori couldn't speak aloud"]);
});

/** A tap's microphone opens for what waits by hand, then fails. @param {any} k */
async function tapFails(k) {
  k.voice.hold(); // the app's tap: with voice off too, voice holds on for the exchange (halves.js tap)
  k.agent.tap();
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  await until(() => k.agent.state.name === 'listening', 20_000);
  k.voice.soundStopped();
  await new Promise((r) => setTimeout(r, 200));
  await k.voice.unlock();
}

// A failure ends a wait's or speak's listening; what waits for its buttons goes on waiting (spec §10.4). Before 2026-12-24 it ended the question (its buttons too), and her card.
for (const mode of /** @type {const} */ (['off', 'on'])) {
  test(`voice ${mode}: a tapped microphone fails, twice, while her question waits: the question stands, a card says why, and its button answers it (spec §10.4)`, async (t) => {
    useClock(t);
    const k = await agentKit([[{ toolCalls: [{ name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }] }, say('Lunch it is.')]], { voice: { mode, speechIn: ['m-hear'], hears: [], playMs: 300 } });
    await k.voice.unlock();
    k.agent.send('Where should we eat?');
    await until(() => k.agent.state.name === 'waiting', 40_000);
    const id = /** @type {string} */ (k.agent.pendingId);
    for (const n of [1, 2]) {
      await tapFails(k);
      assert.deepEqual([k.agent.pendingId, dockAndMic(k)], [id, 'waiting mic=closed'], `failure ${n}`);
      assert.equal(k.notices.length, n, 'a card says why');
    }
    k.agent.answer(id, 'Lunch');
    await idleAtOnce(k, 60_000);
    assert.deepEqual((await results(k, 'ask')).map((/** @type {any} */ e) => e.data.content), ['The user chose: Lunch']);
  });
}

test("the microphone fails while she listens after her line: the listening ends at once, and she is told annai couldn't listen, not that nothing was heard (spec §10.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Which day?' } }] }, sleep]], { voice: { mode: 'on', speechIn: ['m-hear'], hears: [], playMs: 300 } });
  await k.voice.unlock();
  k.agent.send('Plan the trip');
  await until(() => k.agent.state.name === 'listening', 20_000);
  k.voice.soundStopped();
  await idleAtOnce(k, 60_000);
  assert.match((await results(k, 'speak'))[0].data.content, /^Said aloud\. annai couldn't listen: .+ The user may type\.$/);
});

test("a tapped microphone fails while annai's own card waits: the card stands, and its button answers it (spec §10.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[]], { voice: { mode: 'on', speechIn: ['m-hear'], hears: [], playMs: 300 } });
  await k.voice.unlock();
  const got = k.agent.confirm({ id: 'c1', wake: 'w1' }, { question: 'Carry on in Kyoto?', options: ['Open', 'Not now'] });
  await until(() => k.agent.state.name === 'waiting' && !k.voice.speaker.speaking, 40_000);
  await tapFails(k);
  assert.equal(k.agent.cardWaits, true);
  k.agent.answer(/** @type {string} */ (k.agent.pendingId), 'Open');
  assert.deepEqual(await got, { chosen: 'Open', how: 'tap' });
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

// ---- mic-own-next: every microphone has one end, set as it opens, and nothing said or judged moves it (spec §10.4) ----
// A line taken from a microphone (an answer, a line that wakes her or joins her work) makes it her turn's and leaves its end where it is, unless a tap has claimed it
// since the line began (a dictated line begins when its words arrive); her own listening holds it past that end while it waits (never with Keep my music playing on, and
// not once its time has passed with only a verdict to come), and once that listening ends, however it ends, the end counts again. A line said across the end is heard to
// its end, and the microphone closes then, unless her listening holds it (above); a later thought needs a tap. A tap on any open microphone makes it the tap's, 8 s from the tap whatever her work does, and it
// outlives her turn's end.
// Each pin reads the dock and the microphone at the moments that matter, on the kit's clock (1 s is secondMs), counted from the microphone's opening.
/** Waits until `s` seconds after `t0` on the kit's clock. @param {any} k @param {number} t0 @param {number} s */
const atS = (k, t0, s) => new Promise((r) => setTimeout(r, Math.max(0, t0 + s * k.agent.secondMs - Date.now())));
const lookup = { toolCalls: [{ name: 'list', input: { path: '/trip/' } }] };
/** Her model's nth call is held until `release`: her silent work (a lookup). @param {number} n */
const heldCall = (n) => {
  const model = latch();
  const c = { calls: 0, release: model.release, hold: async () => { if (++c.calls === n) await model.held; } };
  return c;
};
/** Waits for the microphone to open; its opening is the pin's 0 s. @param {any} k */
const opened = async (k) => {
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  return Date.now();
};
/** The bracketed marks of what reached her in her requests ("[heard]", "[heard while you were thinking]"). @param {any} k */
const heardMarks = (k) => k.requests.flatMap((/** @type {any} */ r) => r.messages.at(-1).parts.filter((/** @type {any} */ x) => x.type === 'text' && /^\[heard/.test(x.text)).map((/** @type {any} */ x) => x.text));
test("her answer to her speak, 2 s into its 20 s, then her long silent lookup: the microphone closes at her listening's end, 20 s, and a second thought after it is not heard (1065-a)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Where to?' } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: ['to the coast', 'a second thought'] }, hold: c.hold });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 2);
  await hear(k, 'where-eat'); // the answer: the microphone is her turn's, its end still 20 s
  await until(() => c.calls === 2, 20_000);
  await atS(k, t0, 19.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', 'her lookup runs, the microphone still inside its end');
  await atS(k, t0, 20.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her listening's end closed it: nothing she took from it moved that end");
  await hear(k, 'first-one'); // a second thought, with nothing listening
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(heardMarks(k), [], 'only the answer reached her (as speak\'s result); the second thought found the microphone closed');
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("asleep, a tap, and a line 2 s in wakes her, then her long silent lookup: the microphone closes at the tap's 8 s (1065-b)", async (t) => {
  useClock(t);
  const c = heldCall(1);
  const k = await agentKit([[lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby', 'a second thought'] }, hold: c.hold });
  k.agent.tap();
  const t0 = await opened(k);
  await atS(k, t0, 2);
  await hear(k, 'gas-station'); // wakes her: the microphone is her turn's, its end still the tap's
  await until(() => c.calls === 1, 20_000);
  await atS(k, t0, 7.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', "she works, the microphone inside the tap's 8 s");
  await atS(k, t0, 8.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "the tap's 8 s closed it, her work going on");
  await atS(k, t0, 30);
  await hear(k, 'first-one');
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(heardMarks(k), ['[heard]'], 'the waking line reached her; the later one found nothing listening');
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("a line begun 7 s into a tap's microphone, while she sleeps, and ended at 9.5 s, across the tap's 8 s: it is heard to its end and wakes her, and the microphone closes then (P1)", async (t) => {
  useClock(t);
  const c = heldCall(1);
  const k = await agentKit([[lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'] }, hold: c.hold });
  k.agent.tap();
  const t0 = await opened(k);
  const full = await clip('gas-station');
  await atS(k, t0, 7);
  k.platform.mic.feed(cat(quiet(0.3), full.subarray(0, 12_000)), 16_000); // the line begins inside the tap's 8 s
  await atS(k, t0, 8.5);
  assert.equal(dockAndMic(k), 'hearing mic=open', "still being said past the tap's 8 s: the microphone stays, nothing cuts the line");
  await atS(k, t0, 9.5);
  k.platform.mic.feed(cat(full.subarray(12_000), quiet(1)), 16_000); // and ends at 9.5 s
  await until(() => c.calls === 1, 20_000);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "heard to its end, it woke her, and the microphone closed at that end: the tap's had passed");
  await atS(k, t0, 30);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', 'and stays closed through her work');
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(heardMarks(k), ['[heard]'], 'the line woke her');
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her wait(30) answered 2 s in, then her long silent lookup: the microphone closes at the wait's 30 s (1065-d)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 30 } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: ['to the coast'] }, hold: c.hold });
  k.agent.send('Plan the day', { typed: true });
  const t0 = await opened(k);
  await atS(k, t0, 2);
  await hear(k, 'where-eat');
  await until(() => c.calls === 2, 20_000);
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user said:', 'the line answered her wait at once');
  await atS(k, t0, 29);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', "an early answer leaves the microphone to the wait's end");
  await atS(k, t0, 31);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "the wait's 30 s closed it");
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her wait(30), voice off 5 s in and on again at 10 s: the microphone opens again to the same end, and an answer at 11.9 s leaves it to that end, 30 s (P5)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 30 } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: ['to the coast'] }, hold: c.hold });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 5);
  await k.voice.choose('off');
  await atS(k, t0, 6);
  assert.equal(dockAndMic(k), 'waiting mic=closed', 'voice off: it waits for typing');
  await atS(k, t0, 10);
  await k.voice.choose('on');
  await atS(k, t0, 11.9);
  assert.equal(dockAndMic(k), 'listening mic=open', 'voice on again before its time: her microphone opens again');
  await hear(k, 'where-eat');
  await until(() => c.calls === 2, 20_000);
  await atS(k, t0, 29);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', 'opened again to the end it had: 30 s from the first opening');
  await atS(k, t0, 31);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed');
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close', 'mic open', 'mic close']);
});

test("her wait(30) opening its microphone while a typed line comes: the wait returns at once, and the microphone it opened closes at the wait's 30 s, not at her turn's end (P8)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 30 } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  const how = k.voice.howToListen.bind(k.voice);
  const g = latch();
  let reached = 0;
  k.voice.howToListen = async (/** @type {any[]} */ ...a) => { reached++; await g.held; return how(...a); };
  k.agent.send('Plan the day');
  await until(() => reached === 1, 20_000);
  k.agent.send('and book a table', { typed: true }); // while the microphone opens: queued
  g.release();
  const t0 = await opened(k);
  await until(() => c.calls === 2, 20_000);
  assert.match(String((await results(k, 'wait'))[0].data.content), /^Not waiting for an answer: the user sent a message/, 'the wait returned at once');
  await atS(k, t0, 29);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', 'nothing waits on it, and it keeps the end it opened with');
  await atS(k, t0, 31);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', 'closed at that end, her lookup going on');
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her wait(5) hears nothing, then her long silent lookup: the microphone closes at the wait's 5 s, not at her turn's end (1065-g)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 5 } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: ['a late thought'] }, hold: c.hold });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 4);
  assert.equal(dockAndMic(k), 'listening mic=open');
  await atS(k, t0, 6);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "its time closed the microphone: she works with nothing listening");
  await until(() => c.calls === 2, 20_000);
  await atS(k, t0, 30);
  await hear(k, 'first-one'); // a late thought
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(heardMarks(k), [], 'the late thought found the microphone closed');
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her speak with more of her reply to come (a lookup after it) listens 20 s and hears nothing: the microphone closes at those 20 s, not at her turn's end (1065-e)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Let me look.' } }, { name: 'list', input: { path: '/trip/' } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 19);
  assert.equal(dockAndMic(k), 'listening mic=open');
  await atS(k, t0, 21);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', 'her listening ended at its time, and the microphone with it');
  await until(() => c.calls === 2, 20_000);
  await atS(k, t0, 40);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', 'and stays closed through her lookup');
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her speak and a wait(2) in one reply, nobody answers, then her lookup: the microphone closes at the window after she spoke, 20 s from her words, not at 2 s nor at her turn's end (P4)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'One moment.' } }, { name: 'wait', input: { seconds: 2 } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 3);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', 'her wait is over; its microphone runs to the window after she spoke');
  await atS(k, t0, 19);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open');
  await atS(k, t0, 21);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', 'the window after she spoke ended it');
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her answer 2 s into her speak's 20 s, a second line at 10 s, inside them, is heard; a third at 25 s, after them, is not (P3)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Where to?' } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: ['to the coast', 'and lunch first', 'a third thought'] }, hold: c.hold });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 2);
  await hear(k, 'where-eat');
  await until(() => c.calls === 2, 20_000);
  await atS(k, t0, 10);
  await hear(k, 'first-one'); // inside the end: joins her work
  await atS(k, t0, 19);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', 'the second line moved nothing: still the 20 s end');
  await atS(k, t0, 21);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed');
  await atS(k, t0, 25);
  await hear(k, 'gas-station'); // after it: nothing listens
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(heardMarks(k), ['[heard while you were thinking]'], 'the second line joined her work; the third was not heard');
});

test("a tap's microphone open over her work when she asks with buttons; the answer, said into it 3 s from the tap, makes it her turn's: it closes at the tap's 8 s, her lookup going on (1065-h)", async (t) => {
  useClock(t);
  const model = latch();
  const model2 = latch();
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }] }, lookup, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['dinner please'] }, hold: async () => { ++calls; if (calls === 1) await model.held; if (calls === 2) await model2.held; },
  });
  await k.voice.choose('off');
  k.agent.send('Plan our lunch');
  await until(() => calls === 1);
  await k.voice.choose('on');
  k.agent.tap();
  const t0 = await opened(k);
  model.release();
  await until(() => k.agent.asking && k.agent.pendingId !== null, 20_000);
  await atS(k, t0, 3);
  await hear(k, 'where-eat'); // the answer
  await until(() => calls === 2, 20_000);
  assert.equal((await results(k, 'ask'))[0].data.content, 'The user said:');
  await atS(k, t0, 7.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open');
  await atS(k, t0, 8.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "the tap's 8 s closed it: the answer moved nothing");
  model2.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her question aloud, answered by voice 2 s in, then her long silent lookup: the microphone closes at her question's 8 s, the answer moved nothing (1065-i)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: ['where-eat'] }, hold: c.hold });
  k.agent.send('Plan our lunch');
  const t0 = await opened(k);
  await atS(k, t0, 2);
  await hear(k, 'where-eat');
  await until(() => c.calls === 2, 20_000);
  assert.equal((await results(k, 'ask'))[0].data.content, 'The user said:', 'the spoken answer answered her question');
  await atS(k, t0, 7.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', "inside her question's 8 s");
  await atS(k, t0, 8.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her question's 8 s closed it: the answer moved nothing");
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

// A tap's 8 s run from the tap, whatever her work does, not again from her turn's end.
test("speak as her last call listens 20 s, a tap at 16 s claims its microphone, nothing said: it is the tap's, so her turn's end at 20 s leaves it open to the tap's 8 s, Listening (1071-a)", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Where to?' } }] }, sleep]], { voice: { speechIn: ['m-hear'], hears: [] } });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 16);
  assert.equal(k.agent.tap(), 'listening');
  await atS(k, t0, 20.5);
  assert.equal(dockAndMic(k), 'listening mic=open', "her listening and turn are over: the tap's microphone outlives them");
  await atS(k, t0, 23.5);
  assert.equal(dockAndMic(k), 'listening mic=open', "inside the tap's 8 s");
  await atS(k, t0, 24.5);
  assert.equal(dockAndMic(k), 'sleeping mic=closed', "the tap's 8 s closed it");
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her wait(30), a tap at 5 s claims its microphone, a typed line at 7 s ends her wait and she sleeps: the tap's microphone listens past her turn's end, to the tap's 8 s (1071-b)", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 30 } }] }, sleep]], { voice: { speechIn: ['m-hear'], hears: [] } });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 5);
  assert.equal(k.agent.tap(), 'listening');
  await atS(k, t0, 7);
  k.agent.send('never mind', { typed: true });
  await until(() => !k.agent.busy, 20_000);
  assert.equal(dockAndMic(k), 'listening mic=open', "her turn is over inside the tap's 8 s: the tap's microphone stays");
  await atS(k, t0, 12.5);
  assert.equal(dockAndMic(k), 'listening mic=open', "inside the tap's 8 s");
  await atS(k, t0, 13.5);
  assert.equal(dockAndMic(k), 'sleeping mic=closed', "the tap's 8 s closed it");
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("a tap while she looks something up, her work ends 1 s later, nothing said: the microphone closes 8 s from the tap, not 8 s from her work's end (no refresh)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  k.agent.send('Plan the day');
  await until(() => c.calls === 2, 20_000);
  assert.equal(k.agent.tap(), 'listening');
  const t0 = await opened(k);
  await atS(k, t0, 1);
  c.release();
  await idleAtOnce(k, 60_000);
  await atS(k, t0, 7.5);
  assert.equal(dockAndMic(k), 'listening mic=open', "her work is over: the tap's microphone outlives it");
  await atS(k, t0, 8.5);
  assert.equal(dockAndMic(k), 'sleeping mic=closed', "the tap's 8 s closed it");
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her wait(60), a tap at 5 s claims its microphone; a typed line at 20 s, past the tap's 8 s, ends her wait: the microphone closes then, and the dock shows her work (1071-c)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 60 } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 5);
  assert.equal(k.agent.tap(), 'listening');
  await atS(k, t0, 19.9);
  assert.equal(dockAndMic(k), 'listening mic=open', "her wait still listens on it, past the tap's 8 s");
  k.agent.send('never mind', { typed: true });
  await until(() => c.calls === 2, 20_000);
  await atS(k, t0, 21);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her wait ended: the tap's end, passed, closed it at once, and her work shows");
  await atS(k, t0, 80);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed');
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("speak as her last call listens 20 s, a tap at 2 s claims its microphone, nothing said: the tap's 8 s passed while her listening held it, so it closes when her listening ends, at her turn's end, not 8 s later (B3)", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Where to?' } }] }, sleep]], { voice: { speechIn: ['m-hear'], hears: [] } });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 2);
  assert.equal(k.agent.tap(), 'listening');
  await atS(k, t0, 15);
  assert.equal(dockAndMic(k), 'listening mic=open', "her listening holds the tap's microphone past the tap's 8 s");
  await atS(k, t0, 19.5);
  assert.equal(dockAndMic(k), 'listening mic=open', 'and to its own end');
  await atS(k, t0, 20.5);
  assert.equal(dockAndMic(k), 'sleeping mic=closed', "her listening ended with her turn at 20 s: the tap's 8 s had passed, so it closed then, with no 8 s more");
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her wait(5), voice off at 2 s and on again at 3 s, the read of how to listen takes until 9 s: no microphone opens for the end that passed, so the audio session never flickers to play-and-record (B9)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 5 } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  const how = k.voice.howToListen.bind(k.voice);
  const slow = latch();
  k.voice.howToListen = async (/** @type {any[]} */ ...a) => { await slow.held; return how(...a); };
  await atS(k, t0, 2);
  await k.voice.choose('off');
  await atS(k, t0, 3);
  await k.voice.choose('on'); // her wait's time is not up: its microphone is asked for again, and the read is slow
  await until(() => c.calls === 2, 20_000);
  await atS(k, t0, 9);
  slow.release(); // her wait's 5 s passed meanwhile
  await atS(k, t0, 10);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed');
  assert.deepEqual(mics(k), ['mic open', 'mic close'], 'no microphone opened for an end that had passed');
  assert.equal(k.platform.sessions.filter((/** @type {string} */ s) => s === 'play-and-record').length, 1, 'the audio session went to play-and-record once');
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("she speaks and sleeps in one trip, another trip opens at once, and there her wait(2) hears nothing: it closes at the wait's 2 s, not at the other trip's 20 s after her words (B8)", async (t) => {
  useClock(t);
  const c = heldCall(4);
  const k = await agentKit([[say('Noted.'), { toolCalls: [{ name: 'wait', input: { seconds: 2 } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  k.agent.send('Dinner is at 6:30');
  await idleAtOnce(k, 60_000); // she spoke and slept: the window after her words (20 s) was set in this trip
  await k.agent.open(await createTrip(k.ws, { title: 'Ramen crawl' }));
  await new Promise((r) => setTimeout(r, 1 * k.agent.secondMs));
  k.agent.send('Where next?'); // the other trip: her wait(2), then a silent lookup
  const t0 = await opened(k);
  await atS(k, t0, 1);
  assert.equal(dockAndMic(k), 'listening mic=open');
  await until(() => c.calls === 4, 20_000);
  await atS(k, t0, 2.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her wait's 2 s closed it: the other trip's window after her words is not hers");
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("she is still speaking in one trip when another opens, and there her wait(2) hears nothing: it closes at the wait's 2 s, not at the first trip's 20 s after the words she was cut in (B8, cut mid-speech)", async (t) => {
  useClock(t);
  const c = heldCall(4);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Here is the plan for the whole day, hour by hour, with every stop we make.' } }, { name: 'sleep', input: {} }] }, { toolCalls: [{ name: 'wait', input: { seconds: 2 } }] }, lookup, sleep]], {
    voice: { speechIn: ['m-hear'], hears: [], playMs: 400 }, hold: c.hold,
  });
  k.agent.send('Plan our day');
  await until(() => k.voice.speaker.speaking, 20_000);
  await new Promise((r) => setTimeout(r, 1 * k.agent.secondMs)); // some of her words are said
  await k.agent.open(await createTrip(k.ws, { title: 'Ramen crawl' })); // the open cuts her speech
  await idleAtOnce(k, 60_000);
  k.agent.send('Where next?'); // the other trip: her wait(2), then a lookup that stays
  const t0 = await opened(k);
  await atS(k, t0, 1);
  assert.equal(dockAndMic(k), 'listening mic=open', 'her wait listens in the other trip');
  await until(() => c.calls === 4, 20_000);
  await atS(k, t0, 2.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her wait's 2 s closed it: the window after the words she was cut in belongs to the trip she left");
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her speak and a wait(18), a line at 17 s whose verdict is held past the microphone's own 20 s: the microphone closes at 20 s, not at the verdict, and the verdict still answers her wait (B4)", async (t) => {
  useClock(t);
  const g = latch();
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'One moment.' } }, { name: 'wait', input: { seconds: 18 } }] }, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'A' } }] }] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-d') await g.held; },
  });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 17);
  await hear(k, 'gas-station'); // judged for her: held
  await atS(k, t0, 19);
  assert.equal(k.platform.mic.isOpen(), true, "her wait's 18 s are over, its verdict to come: the microphone's own 20 s are not");
  await atS(k, t0, 20.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', 'closed at its own end, the verdict still to come');
  await atS(k, t0, 25);
  assert.equal(k.platform.mic.isOpen(), false);
  g.release();
  await idleAtOnce(k, 60_000);
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user said:', 'the line, heard whole in time, answered her wait');
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her wait(30), a line begun at 10 s whose verdict is held past 30 s, a tap at 11 s claims the microphone mid-line: it closes at her wait's 30 s, as it does with no tap, not at the verdict (B4, tap-claimed)", async (t) => {
  useClock(t);
  const g = latch();
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 30 } }] }, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'A' } }] }] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-d') await g.held; },
  });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  const full = await clip('gas-station');
  await atS(k, t0, 10);
  k.platform.mic.feed(cat(quiet(0.3), full.subarray(0, 12_000)), 16_000); // the line begins, judged for her at its end
  await atS(k, t0, 11);
  assert.equal(k.agent.tap(), 'listening'); // the tap's 8 s (19 s) pass under her wait's hold
  await atS(k, t0, 12);
  k.platform.mic.feed(cat(full.subarray(12_000), quiet(1)), 16_000);
  await atS(k, t0, 29.5);
  assert.equal(k.platform.mic.isOpen(), true, "her wait's 30 s are not up: her listening holds the microphone past the tap's 8 s");
  await atS(k, t0, 30.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her wait's time came with the verdict still out: the microphone's own end, passed, closes it then");
  await atS(k, t0, 34.5);
  assert.equal(k.platform.mic.isOpen(), false);
  g.release();
  await idleAtOnce(k, 60_000);
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user said:', 'the line, heard whole in time, answered her wait');
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her wait(30) joins the window after she spoke, a line at 21 s whose verdict is held past her wait: the window's 20 s pass under her wait, which closes it at its 30 s, not at the verdict, and the verdict still answers it (B4, R1 on the window)", async (t) => {
  useClock(t);
  const g = latch();
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Noted.' } }, { name: 'wait', input: { seconds: 2 } }] }, { text: 'Noted.' }, { toolCalls: [{ name: 'wait', input: { seconds: 30 } }] }, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'A' } }] }] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-d') await g.held; else calls++; },
  });
  k.agent.send('Dinner is at 6:30');
  const t0 = await opened(k);
  const full = await clip('gas-station');
  await until(() => calls === 2, 20_000);
  await atS(k, t0, 3);
  assert.equal(dockAndMic(k), 'listening mic=open', 'the window after she spoke is open');
  k.agent.send('Where next?', { typed: true }); // her wait(30) joins the window, to about 33 s
  await until(() => calls === 3, 20_000);
  await atS(k, t0, 21);
  k.platform.mic.feed(cat(quiet(0.3), full.subarray(0, 12_000)), 16_000);
  await atS(k, t0, 21.5);
  k.platform.mic.feed(cat(full.subarray(12_000), quiet(1)), 16_000); // judged for her, held
  await atS(k, t0, 32.5);
  assert.equal(k.platform.mic.isOpen(), true, "her wait holds the window past its 20 s");
  await atS(k, t0, 33.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her wait's time came with the verdict out: the window's end, passed, closes it then");
  g.release();
  await idleAtOnce(k, 60_000);
  assert.equal((await results(k, 'wait')).at(-1).data.content, 'The user said:', 'the line, heard whole in time, answered her wait');
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

// A line takes a microphone for her turn only if no tap has claimed it since the line began (Began.mark; a dictated line begins when its words arrive): a tap's claim stands whatever becomes of an earlier line.
/** Phone dictation's opens and closes, in order. @param {any} k */
const dictations = (k) => k.platform.log.filter((/** @type {string} */ l) => l.startsWith('dictation '));
/** What was heard, in order: its words, the gate's verdict, and whether it was set aside. @param {any} k */
const heardLines = async (k) => (await k.events(['heard'])).map((/** @type {any} */ e) => [e.data.text ?? null, e.data.gate ?? null, e.data.dismissed ?? null]);
/** Dictation; her wait(30), then her lookup (her second call, held when `work` is given) and sleep; the gate's first verdict is held until `g` lets it go.
 * @param {{ held: Promise<unknown> }} g @param {{ held: Promise<unknown> } | null} work */
const tapAfterLineKit = (g, work) => {
  let gateCalls = 0;
  let calls = 0;
  return agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 30 } }] }, ...(work ? [lookup] : []), sleep, sleep]], {
    voice: { dictation: true, speechIn: ['dictation'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'A' } }] }, { toolCalls: [{ name: 'decide', input: { option: 'B' } }] }] },
    hold: async (/** @type {any} */ c) => {
      if (c.model.providerId === 'model-d') { if (gateCalls++ === 0) await g.held; return; }
      if (++calls === 2 && work) await work.held;
    },
  });
};

test("her wait(30), a line at 10 s judged for her with its verdict held, a tap at 11 s claims the microphone; the verdict at 12 s answers her wait and she sleeps: the microphone is still the tap's, open past her turn's end to the tap's 8 s (G2)", async (t) => {
  useClock(t);
  const g = latch();
  const k = await tapAfterLineKit(g, null);
  k.agent.send('Plan the day');
  const t0 = Date.now();
  await until(() => dictations(k).at(-1) === 'dictation open', 20_000);
  await atS(k, t0, 10);
  k.platform.dictation.say('is there coffee nearby');
  await atS(k, t0, 11);
  assert.equal(k.agent.tap(), 'listening');
  await atS(k, t0, 12);
  g.release();
  await until(() => !k.agent.busy, 20_000);
  await atS(k, t0, 18.5);
  assert.equal(dockAndMic(k).split(' ')[0], 'listening', "her turn's end left the tap's microphone open");
  assert.deepEqual(dictations(k), ['dictation open']);
  await atS(k, t0, 20.5);
  assert.deepEqual(dictations(k), ['dictation open', 'dictation close'], "closed by the tap's 8 s");
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user said:', 'the line answered her wait');
});

test("her wait(30), a line at 10 s judged for her with its verdict held, a tap at 11 s; the verdict answers her wait and her lookup runs; a line said into the tap's microphone at 12.5 s is the tap's: for her, never judged (G2, the line after)", async (t) => {
  useClock(t);
  const g = latch();
  const work = latch();
  const k = await tapAfterLineKit(g, work);
  k.agent.send('Plan the day');
  const t0 = Date.now();
  await until(() => dictations(k).at(-1) === 'dictation open', 20_000);
  await atS(k, t0, 10);
  k.platform.dictation.say('is there coffee nearby');
  await atS(k, t0, 11);
  assert.equal(k.agent.tap(), 'listening');
  await atS(k, t0, 12);
  g.release();
  await atS(k, t0, 12.5);
  k.platform.dictation.say('and a place to eat');
  await atS(k, t0, 13.5);
  work.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(await heardLines(k), [['is there coffee nearby', 'shiori', null], ['and a place to eat', null, null]], "the tap's line reached her, not judged");
});

test("a line judged with its verdict held, a tap, the tap's line, a second tap, then the verdict and a third line: the third is the second tap's, for her, never judged (G2, two taps)", async (t) => {
  useClock(t);
  const g = latch();
  const work = latch();
  const k = await tapAfterLineKit(g, work);
  k.agent.send('Plan the day');
  const t0 = Date.now();
  await until(() => dictations(k).at(-1) === 'dictation open', 20_000);
  await atS(k, t0, 10);
  k.platform.dictation.say('is there coffee nearby'); // judged, its verdict held
  await atS(k, t0, 11);
  assert.equal(k.agent.tap(), 'listening');
  await atS(k, t0, 12);
  k.platform.dictation.say('and a place to eat'); // the first tap's: it waits behind the verdict
  await atS(k, t0, 13);
  assert.equal(k.agent.tap(), 'listening'); // the second tap claims the microphone again
  await atS(k, t0, 13.5);
  g.release();
  await atS(k, t0, 14.5);
  k.platform.dictation.say('one more thing');
  await atS(k, t0, 15.5);
  work.release();
  await idleAtOnce(k, 60_000);
  const heard = await heardLines(k);
  assert.deepEqual(heard.find((h) => h[0] === 'one more thing'), ['one more thing', null, null], `the second tap's line reached her, not judged: ${JSON.stringify(heard)}`);
});

test("her wait(30), a line at 10 s whose verdict is held past her wait's 30 s, a tap at 31 s whose 8 s pass at 39 s before the verdict: the dock keeps Thinking… with her wait's Stop, never Your turn, and the verdict still answers her wait", async (t) => {
  useClock(t);
  const g = latch();
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 30 } }] }, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'A' } }] }] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-d') await g.held; },
  });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  await atS(k, t0, 10);
  k.platform.mic.feed(cat(quiet(0.3), await clip('gas-station'), quiet(1)), 16_000); // judged for her, the verdict held
  await atS(k, t0, 30.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her wait's time came with the verdict out");
  await atS(k, t0, 31);
  assert.equal(k.agent.tap(), 'listening'); // after her wait's time: its microphone listens for the traveller, not for her wait
  await atS(k, t0, 35);
  assert.equal(k.platform.mic.isOpen(), true, "the tap's microphone is open");
  await atS(k, t0, 39.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "the tap's 8 s passed with the verdict still out: her work again, not Your turn");
  g.release();
  await idleAtOnce(k, 60_000);
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user said:', 'the verdict answered her wait');
});

test("her wait(30), a tap at 5 s, a line begun at 10 s in its microphone, a second tap at 11 s while it is said, its end at 11.5 s answers her wait and she sleeps: the microphone is still the second tap's, open past her turn's end to 19 s", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 30 } }] }, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'A' } }] }] },
  });
  k.agent.send('Plan the day');
  const t0 = await opened(k);
  const full = await clip('gas-station');
  await atS(k, t0, 5);
  assert.equal(k.agent.tap(), 'listening');
  await atS(k, t0, 10);
  k.platform.mic.feed(cat(quiet(0.3), full.subarray(0, 12_000)), 16_000); // the line begins in the first tap's microphone
  await atS(k, t0, 11);
  assert.equal(k.agent.tap(), 'listening'); // the second tap claims it while the line is being said: 19 s
  await atS(k, t0, 11.5);
  k.platform.mic.feed(cat(full.subarray(12_000), quiet(1)), 16_000);
  await until(() => !k.agent.busy, 20_000);
  await atS(k, t0, 13);
  assert.equal(dockAndMic(k), 'listening mic=open', "her turn's end left the second tap's microphone open: the line began before that tap and took nothing");
  await atS(k, t0, 18.5);
  assert.equal(dockAndMic(k), 'listening mic=open');
  await atS(k, t0, 19.5);
  assert.equal(dockAndMic(k), 'sleeping mic=closed', "closed by the second tap's 8 s");
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user said:', 'the line answered her wait');
});

// A line's mark of the microphone is its claim count, which only a tap's claim moves: the open re-reading the end as it hears (a permission prompt, say) does not.
test("a tap whose microphone is still opening when their first words begin, the open finishing 1.5 s later: the line is the tap's and takes the microphone for her turn, which closes at her turn's end", async (t) => {
  useClock(t);
  const k = await agentKit([[{ text: 'Okay.' }, sleep]], { voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'] } });
  const full = await clip('gas-station');
  const open = k.platform.mic.open;
  const slow = latch();
  k.platform.mic.open = async (/** @type {any} */ o) => {
    const opened = await open(o);
    k.platform.mic.open = open;
    k.platform.mic.feed(cat(quiet(0.3), full.subarray(0, 12_000)), 16_000); // the first words arrive while the open is still finishing
    await slow.held;
    return opened;
  };
  assert.equal(k.agent.tap(), 'listening');
  const t0 = Date.now();
  await atS(k, t0, 1.5);
  slow.release();
  await until(() => k.agent.state.name === 'listening', 20_000);
  k.platform.mic.feed(cat(full.subarray(12_000), quiet(1)), 16_000);
  await until(() => !k.agent.busy && heardMarks(k).length > 0, 20_000);
  await new Promise((r) => setTimeout(r, 0.5 * k.agent.secondMs));
  assert.equal(dockAndMic(k), 'sleeping mic=closed', "the line made the microphone her turn's: her turn's end closed it, not the tap's 8 s");
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("a line begun inside a tap's 8 s ends after them, in the same batch of sound as the next line begins: the microphone closes then, the next line does not keep it open and no third is heard (B5)", async (t) => {
  useClock(t);
  const c = heldCall(1);
  const k = await agentKit([[lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby', 'and one more thing', 'a third thought'] }, hold: c.hold });
  k.agent.tap();
  const t0 = await opened(k);
  const full = await clip('gas-station');
  await atS(k, t0, 7);
  k.platform.mic.feed(cat(quiet(0.3), full.subarray(0, 12_000)), 16_000); // line one begins inside the tap's 8 s
  await atS(k, t0, 8.5);
  k.platform.mic.feed(cat(full.subarray(12_000), quiet(1), full.subarray(0, 12_000)), 16_000); // one batch: line one's end, its pause, and line two's first words
  await atS(k, t0, 9);
  assert.equal(k.platform.mic.isOpen(), false, "line one ended past the tap's 8 s: the microphone closed there, whatever began in the same batch");
  await atS(k, t0, 12);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed');
  k.platform.mic.feed(cat(quiet(0.3), full, quiet(1)), 16_000); // a later line: nothing listens
  await atS(k, t0, 14);
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
  assert.equal(heardMarks(k).length, 1, 'line one woke her, and line two and the third line joined nothing more after it closed');
});

test("a tap at 10 s whose microphone takes 12 s to open, and a button at 12 s ends her question's listening meanwhile: the microphone is not closed before it hears, and listens 8 s from when it opens (B2)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'ask', input: { question: 'Lunch or dinner?', options: ['Lunch', 'Dinner'] } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  k.agent.send('Plan our lunch');
  const t0 = await opened(k);
  await atS(k, t0, 9);
  assert.equal(dockAndMic(k), 'waiting mic=closed', "her question's 8 s are over: it waits for its buttons");
  const open = k.platform.mic.open;
  const slow = latch();
  k.platform.mic.open = async (/** @type {any} */ o) => { await slow.held; k.platform.mic.open = open; return open(o); }; // the tap's microphone takes its time (a permission prompt, say)
  await atS(k, t0, 10);
  assert.equal(k.agent.tap(), 'listening');
  await atS(k, t0, 12);
  k.agent.send('Dinner', { chose: true }); // her question's listening ends, and her lookup begins
  await until(() => c.calls === 2, 20_000);
  await atS(k, t0, 19); // past the tap's own 8 s, still opening
  assert.equal(dockAndMic(k), 'opening[Thinking…] mic=closed', 'still opening');
  await atS(k, t0, 22);
  slow.release();
  await atS(k, t0, 22.5);
  assert.equal(dockAndMic(k), 'listening[Thinking…] mic=open', "it opened, and listens: nothing closed it before it could hear, and nothing is armed that can't hear");
  await atS(k, t0, 29.5);
  assert.equal(dockAndMic(k), 'listening[Thinking…] mic=open', "8 s from when it opened, not from the tap");
  await atS(k, t0, 30.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', 'and closed 8 s from when it opened');
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close', 'mic open', 'mic close']);
});

// The dock at her work's end follows a tap's microphone as it does at work (#tapLook): "One moment…" until it can hear, never Listening or Tap to talk before.
test("a tap while she works, whose microphone takes its time to open, and her turn ends meanwhile: the dock says One moment… until it can hear, then Listening (G3)", async (t) => {
  useClock(t);
  const c = heldCall(1);
  const k = await agentKit([[lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  k.agent.send('Plan the day');
  await until(() => c.calls === 1, 20_000);
  const open = k.platform.mic.open;
  const slow = latch();
  k.platform.mic.open = async (/** @type {any} */ o) => { await slow.held; k.platform.mic.open = open; return open(o); };
  assert.equal(k.agent.tap(), 'listening');
  c.release();
  await until(() => !k.agent.busy, 20_000);
  assert.equal(dockAndMic(k), 'opening mic=closed', 'One moment… while it opens');
  slow.release();
  await opened(k);
  await until(() => k.agent.state.name === 'listening', 20_000);
  assert.equal(dockAndMic(k), 'listening mic=open');
});

test("a tap while she works, whose open still reads how to listen when her turn ends: the dock says One moment… until it can hear, not Tap to talk (G3b)", async (t) => {
  useClock(t);
  const c = heldCall(1);
  const k = await agentKit([[lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  const how = k.voice.howToListen.bind(k.voice);
  const slow = latch();
  k.voice.howToListen = async (/** @type {any[]} */ ...a) => { await slow.held; return how(...a); };
  k.agent.send('Plan the day');
  await until(() => c.calls === 1, 20_000);
  assert.equal(k.agent.tap(), 'listening');
  c.release();
  await until(() => !k.agent.busy, 20_000);
  assert.equal(dockAndMic(k), 'opening mic=closed', 'One moment… while it opens');
  slow.release();
  await opened(k);
  await until(() => k.agent.state.name === 'listening', 20_000);
  assert.equal(dockAndMic(k), 'listening mic=open');
});

// The window after she spoke ends at her last words plus Listen for an answer: that time is the turn's that spoke (#facts.until), carried into the next turn only
// by a line heard in that window (Wake.window), so no later turn's wait runs on to it, however the window closed or whether one opened at all.
/** Her speak and wait(2), then her turn ends as text: the window after she spoke is open, to her words plus 20 s. A typed line then starts a turn whose wait(2) is
 * followed by a held lookup. @param {(k: any) => Promise<void>} close what closes the window at 5 s */
const windowClosedEarly = async (/** @type {any} */ t, close) => {
  useClock(t);
  const c = heldCall(4);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Noted.' } }, { name: 'wait', input: { seconds: 2 } }] }, { text: 'Noted.' }, { toolCalls: [{ name: 'wait', input: { seconds: 2 } }] }, lookup, sleep]], {
    voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold,
  });
  k.agent.send('Dinner is at 6:30');
  const t0 = await opened(k);
  await atS(k, t0, 5);
  assert.equal(dockAndMic(k), 'listening mic=open', 'the window after she spoke is open');
  await close(k);
  assert.equal(k.platform.mic.isOpen(), false, 'closed early');
  await idleAtOnce(k, 60_000);
  await atS(k, t0, 6);
  k.agent.send('Where next?', { typed: true });
  const t1 = await opened(k);
  await until(() => c.calls === 4, 20_000);
  await atS(k, t1, 2.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her wait's own 2 s closed it: the closed window's end is no later wait's");
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close', 'mic open', 'mic close']);
};

test("the Stop closes the window after she spoke at 5 s; a typed line's turn then waits 2 s and looks something up: its microphone closes at the wait's 2 s, not at the window's 20 s (G1)", async (t) => {
  await windowClosedEarly(t, async (k) => k.agent.stop());
});

test("voice off and on closes the window after she spoke at 5 s; a typed line's turn then waits 2 s and looks something up: its microphone closes at the wait's 2 s (G1, voice off)", async (t) => {
  await windowClosedEarly(t, async (k) => {
    await k.voice.choose('off');
    await k.voice.choose('on');
  });
});

test("her speak ends whole and her wait(30) listens; the Stop at 3 s ends her turn; the next turn's wait(2) and a lookup: its microphone closes at the wait's 2 s, not at the stopped turn's window end (G1b)", async (t) => {
  useClock(t);
  const c = heldCall(3);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Noted.' } }, { name: 'wait', input: { seconds: 30 } }] }, { toolCalls: [{ name: 'wait', input: { seconds: 2 } }] }, lookup, sleep]], {
    voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold,
  });
  k.agent.send('Dinner is at 6:30');
  const t0 = await opened(k);
  await atS(k, t0, 3);
  assert.equal(dockAndMic(k), 'listening mic=open', 'her wait(30) listens');
  k.agent.stop();
  await idleAtOnce(k, 60_000);
  await atS(k, t0, 4);
  k.agent.send('Where next?', { typed: true });
  const t1 = await opened(k);
  await until(() => c.calls === 3, 20_000);
  await atS(k, t1, 2.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her wait's own 2 s closed it: the stopped turn's window end is not this turn's");
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close', 'mic open', 'mic close']);
});

test("she speaks and sleeps in one reply, so no window opens; a typed line 3 s later, and that turn's wait(2) and a lookup: its microphone closes at the wait's 2 s (G1c)", async (t) => {
  useClock(t);
  const c = heldCall(3);
  const k = await agentKit([[say('Noted.'), { toolCalls: [{ name: 'wait', input: { seconds: 2 } }] }, lookup, sleep]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  k.agent.send('Dinner is at 6:30');
  await idleAtOnce(k, 60_000);
  const t0 = Date.now();
  assert.equal(dockAndMic(k), 'sleeping mic=closed', 'no window after she spoke');
  await atS(k, t0, 3);
  k.agent.send('Where next?', { typed: true });
  const t1 = await opened(k);
  await until(() => c.calls === 3, 20_000);
  await atS(k, t1, 2.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her wait's own 2 s closed it: her words in the turn before set no end for this one");
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("the Stop cuts her speak mid-line; her next turn's wait(2) and a lookup: its microphone closes at the wait's 2 s, not at the cut speech's window end (R2, the Stop)", async (t) => {
  useClock(t);
  const c = heldCall(3);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Here is the plan for the whole day, hour by hour, with every stop we make.' } }, { name: 'sleep', input: {} }] }, { toolCalls: [{ name: 'wait', input: { seconds: 2 } }] }, lookup, sleep]], {
    voice: { speechIn: ['m-hear'], hears: [], playMs: 400 }, hold: c.hold,
  });
  k.agent.send('Plan our day');
  await until(() => k.voice.speaker.speaking, 20_000);
  await new Promise((r) => setTimeout(r, 1 * k.agent.secondMs)); // some of her words are said
  k.agent.stop();
  await idleAtOnce(k, 60_000);
  k.agent.send('Where next?');
  const t0 = await opened(k);
  await atS(k, t0, 1);
  assert.equal(dockAndMic(k), 'listening mic=open', 'her wait listens');
  await until(() => c.calls === 3, 20_000);
  await atS(k, t0, 2.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her wait's 2 s closed it");
  c.release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her speak and wait(2) in one reply, then a long lookup; a line at 4 s, inside Listen for an answer: it is heard, and one microphone serves her reply and the window after it (Call 5)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Shall I look for coffee?' } }, { name: 'wait', input: { seconds: 2 } }] }, lookup, { text: 'Here it is.' }, sleep, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['yes please'] }, hold: c.hold,
  });
  k.agent.send('Find coffee');
  const t0 = await opened(k);
  await until(() => c.calls === 2, 20_000);
  await atS(k, t0, 2.5);
  assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=open', 'past her wait, the microphone listens on to her words plus 20 s');
  await atS(k, t0, 4);
  k.platform.mic.feed(cat(quiet(0.3), await clip('gas-station'), quiet(1)), 16_000);
  await atS(k, t0, 7);
  c.release();
  await idleAtOnce(k, 60_000);
  assert.equal((await k.events(['heard'])).length, 1, 'the line said at 4 s was heard');
  assert.equal(mics(k).filter((l) => l === 'mic open').length, 1, 'one microphone, opened once');
});

test("a line in the window after she spoke wakes her, and her turn ends without a word aloud: the window goes on to its own end, her last words plus 20 s (the window kept)", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Noted.' } }, { name: 'wait', input: { seconds: 2 } }] }, { text: 'Noted.' }, { text: 'Fine.' }, sleep]], {
    voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'] },
  });
  k.agent.send('Dinner is at 6:30');
  const t0 = await opened(k);
  await atS(k, t0, 5);
  assert.equal(dockAndMic(k), 'listening mic=open', 'the window after she spoke is open');
  k.platform.mic.feed(cat(quiet(0.3), await clip('gas-station'), quiet(1)), 16_000); // it wakes her; her turn says nothing aloud
  await idleAtOnce(k, 60_000);
  await atS(k, t0, 19.5);
  assert.equal(dockAndMic(k), 'listening mic=open', 'still open just before its end');
  await atS(k, t0, 21);
  assert.equal(dockAndMic(k), 'sleeping mic=closed', 'closed at its own end');
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

// A line said in the window after she spoke and still being judged when a Stop closes the window: its verdict still wakes her (the Stop stops her work, and a line she
// heard is hers), but the window's end it carries is gone by then, so it opens nothing and no wait of hers runs on to it.
/** The window after she spoke is open to her words plus 20 s; a line said in it at 4 s is judged with its verdict held, the Stop at rest closes the window at 7 s,
 * and the verdict then wakes her. @param {any} t @param {any[]} script her replies after the first @param {{ hold: () => Promise<void> }} c holds one of them
 * @param {(k: any, t0: number) => Promise<void>} then */
const windowClosedUnderALine = async (/** @type {any} */ t, /** @type {any[]} */ script, /** @type {any} */ c, then) => {
  useClock(t);
  const g = latch();
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Noted.' } }, { name: 'wait', input: { seconds: 2 } }] }, { text: 'Noted.' }, ...script]], {
    voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'A' } }] }] },
    hold: async (/** @type {any} */ call) => { if (call.model.providerId === 'model-d') await g.held; else await c.hold(); },
  });
  k.agent.send('Dinner is at 6:30');
  const t0 = await opened(k);
  await atS(k, t0, 4);
  assert.equal(dockAndMic(k), 'listening mic=open', 'the window after she spoke is open');
  k.platform.mic.feed(cat(quiet(0.3), await clip('gas-station'), quiet(1)), 16_000); // judged for her, its verdict held
  await atS(k, t0, 7);
  k.agent.stop();
  assert.equal(dockAndMic(k), 'sleeping mic=closed', 'the Stop closed the window');
  g.release(); // the verdict comes: she is woken by a line she heard
  await then(k, t0);
};

test("a line said in the window after she spoke, its verdict out across the Stop at 7 s, wakes her; her wait(2) and a lookup: its microphone closes at the wait's 2 s, not at the Stopped window's end", async (t) => {
  const c = heldCall(4);
  await windowClosedUnderALine(t, [{ toolCalls: [{ name: 'wait', input: { seconds: 2 } }] }, lookup, sleep], c, async (k) => {
    const t1 = await opened(k);
    await until(() => c.calls === 4, 20_000);
    await atS(k, t1, 2.5);
    assert.equal(dockAndMic(k), 'thinking[Thinking…] mic=closed', "her wait's own 2 s closed it: the window the Stop closed leaves no end");
    c.release();
    await idleAtOnce(k, 60_000);
    assert.deepEqual(mics(k), ['mic open', 'mic close', 'mic open', 'mic close']);
  });
});

test("a line said in the window after she spoke, its verdict out across the Stop at 7 s, wakes her; her reply is text only: no microphone opens again, the Stop's sleeping stands", async (t) => {
  await windowClosedUnderALine(t, [{ text: 'Fine.' }, sleep], heldCall(99), async (k, t0) => {
    await idleAtOnce(k, 60_000);
    await new Promise((r) => setTimeout(r, 1 * k.agent.secondMs));
    for (const s of [9, 12, 19.5]) {
      await atS(k, t0, s);
      assert.equal(dockAndMic(k), 'sleeping mic=closed', `${s} s: no window opens after the Stop`);
    }
    assert.deepEqual(mics(k), ['mic open', 'mic close']);
  });
});

test("her speak with a lookup after it listens its 20 s and hears nothing, then her next reply speaks and waits 2 s: the window after she spoke ends 20 s after those last words, not after the first (several speaks)", async (t) => {
  useClock(t);
  const c = heldCall(2);
  const k = await agentKit([[
    { toolCalls: [{ name: 'speak', input: { text: 'First.' } }, lookup] },
    { toolCalls: [{ name: 'speak', input: { text: 'Second.' } }, { name: 'wait', input: { seconds: 2 } }] },
    { text: 'Done.' },
  ]], { voice: { speechIn: ['m-hear'], hears: [] }, hold: c.hold });
  k.agent.send('Plan the day');
  await until(() => c.calls === 2, 20_000); // her first words are said and listened past, her lookup ran; her next reply is held
  await new Promise((r) => setTimeout(r, 6 * k.agent.secondMs));
  c.release();
  const t0 = Date.now();
  await idleAtOnce(k, 60_000);
  assert.equal(dockAndMic(k), 'listening mic=open', "the window is open after her turn: the first words' 20 s are long past, the last words' are not");
  await atS(k, t0, 19);
  assert.equal(dockAndMic(k), 'listening mic=open', 'still open 19 s after her last words');
  await atS(k, t0, 21.5);
  assert.equal(dockAndMic(k), 'sleeping mic=closed', '20 s after her last words, it closed');
});

/**
 * Holds every read-write store write from the moment her streamed speech begins until `release`: her reply's own writes, and so her speak's call, wait until
 * after her words have ended. @param {any} k
 */
function holdWrites(k) {
  let holding = false;
  const door = holdAtDoor(k, (_stores, mode) => holding && mode === 'readwrite');
  const begin = k.voice.speaker.begin.bind(k.voice.speaker);
  k.voice.speaker.begin = (/** @type {any} */ o) => { holding = true; return begin(o); };
  return { release: () => { holding = false; door.open(); } };
}

test("her speech streams and ends before her speak's call runs; a tap in between: the call's run closes nothing, the tap's microphone stays open under her listening", async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep('Where to?'), sleep]], { voice: { speechIn: ['m-hear'], hears: [], playMs: 40 } });
  const w = holdWrites(k);
  k.agent.send('Plan the day');
  await until(() => k.voice.speaker.speaking, 20_000);
  await until(() => !k.voice.speaker.speaking, 20_000); // her words have ended; her call has not run
  assert.equal(k.agent.tap(), 'listening');
  const t0 = await opened(k);
  await atS(k, t0, 4);
  assert.equal((await k.events(['out.speak'])).length, 0, 'her call has not run: its write is held');
  w.release(); // her call runs
  await atS(k, t0, 5);
  assert.deepEqual(mics(k), ['mic open'], "her call's run did not close the tap's microphone");
  assert.equal(dockAndMic(k), 'listening mic=open');
});

test("her speech streams and ends 3 s before her speak's call runs, then her wait(2): the window after she spoke ends 20 s after her last words, not after her call", async (t) => {
  useClock(t);
  const k = await agentKit([[{ stream: true, toolCalls: [{ name: 'speak', input: { text: 'Where to?' } }, { name: 'wait', input: { seconds: 2 } }] }, sleep]], { voice: { speechIn: ['m-hear'], hears: [], playMs: 40 } });
  const w = holdWrites(k);
  k.agent.send('Plan the day');
  await until(() => k.voice.speaker.speaking, 20_000);
  await until(() => !k.voice.speaker.speaking, 20_000);
  const t0 = Date.now(); // her last audible word
  await atS(k, t0, 3);
  assert.equal((await k.events(['out.speak'])).length, 0, 'her call has not run, 3 s after her last word: its write is held');
  w.release();
  await idleAtOnce(k, 60_000);
  await atS(k, t0, 19);
  assert.equal(dockAndMic(k), 'listening mic=open', 'still open 19 s after her last words');
  await atS(k, t0, 21.5);
  assert.equal(dockAndMic(k), 'sleeping mic=closed', '20 s after her last words it closed, not 20 s after her call ran');
});

test("her speak's call runs while her streamed words still play, after a tap's line cut as they began took the dock to her work: the dock says Speaking again, not Thinking", async (t) => {
  useClock(t);
  const c = heldCall(1);
  const k = await agentKit([[speakStep('Where to? The coast is clear today.', { pieceMs: 20 }), sleep]], { voice: { speechIn: ['m-hear'], hears: ['find me gas'], playMs: 3000 }, hold: c.hold });
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', (/** @type {any} */ s) => states.push(s.name));
  /** @type {string[]} */
  const atCall = [];
  k.agent.on('event', (e) => { if (e.type === 'tool.call' && e.data.name === 'speak') atCall.push(k.agent.state.name); });
  k.agent.send('Plan the day');
  await until(() => c.calls === 1);
  k.agent.tap();
  await opened(k);
  await midLine(k); // a line under way: her words' beginning cuts it, and it joins her turn
  c.release();
  await until(() => atCall.length > 0, 20_000);
  assert.deepEqual(atCall, ['thinking'], 'the line took the dock');
  await atS(k, Date.now(), 1);
  assert.equal(k.voice.speaker.speaking, true, 'her words still play');
  assert.equal(dockAndMic(k), 'speaking mic=closed', 'the dock says Speaking while her words play');
});

test("her wait(30) answered 2 s in leaves its microphone open; her next speak in the same reply (not the first, so not streamed) closes it as it runs, and it stays closed while her words play", async (t) => {
  useClock(t);
  const calls = [{ name: 'speak', input: { text: 'One moment.' } }, { name: 'wait', input: { seconds: 30 } }, { name: 'speak', input: { text: 'Found it.' } }, { name: 'sleep', input: {} }];
  const k = await agentKit([[{ stream: true, toolCalls: calls }]], { voice: { speechIn: ['m-hear'], hears: ['to the coast'], playMs: 3000 } });
  /** @type {boolean[]} */
  const openAtCall = []; // the microphone as each speak's call is taken, before it runs
  k.agent.on('event', (e) => { if (e.type === 'tool.call' && e.data.name === 'speak') openAtCall.push(k.platform.mic.isOpen()); });
  k.agent.send('Plan the day');
  const t0 = await opened(k); // her first words have played; her wait's microphone is open
  await atS(k, t0, 2);
  await hear(k, 'where-eat'); // answers her wait at once: the microphone is left to the wait's end
  await until(() => k.voice.speaker.speaking, 20_000);
  const t1 = Date.now();
  await atS(k, t1, 1);
  assert.equal(openAtCall[1], true, "the wait's microphone is still open when her next speak's call runs: the answer did not close it");
  assert.equal(k.voice.speaker.speaking, true, 'her second words play');
  assert.equal(dockAndMic(k), 'speaking mic=closed', "her speak's run closed the wait's microphone: her voice does not play into an open one");
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test("her speech streams and ends before her speak's call runs; a tap, and a line of the traveller's under way as the call runs: the run cuts nothing, the line is heard to its end and answers her speak", async (t) => {
  useClock(t);
  const k = await agentKit([[speakStep('Where to?'), sleep]], { voice: { speechIn: ['m-hear'], hears: ['to the coast'], playMs: 40 } });
  const w = holdWrites(k);
  k.agent.send('Plan the day');
  await until(() => k.voice.speaker.speaking, 20_000);
  await until(() => !k.voice.speaker.speaking, 20_000);
  assert.equal(k.agent.tap(), 'listening');
  const t0 = await opened(k);
  await atS(k, t0, 1);
  const c = await clip('where-eat');
  k.platform.mic.feed(quiet(0.3), 16_000);
  k.platform.mic.feed(c.subarray(0, Math.floor(c.length / 2)), 16_000); // the line, under way
  await atS(k, t0, 1.5);
  assert.equal((await k.events(['out.speak'])).length, 0, 'her call has not run: its write is held');
  w.release(); // her call runs while the line is being said
  await atS(k, t0, 2.5);
  assert.deepEqual(mics(k), ['mic open'], "her call's run closed nothing under the line");
  k.platform.mic.feed(c.subarray(Math.floor(c.length / 2)), 16_000);
  k.platform.mic.feed(quiet(1), 16_000);
  await idleAtOnce(k, 60_000);
  const [speak] = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'speak');
  assert.equal(speak.data.content, 'Said aloud. The user said:', "the line answered her speak: it was not cut in half ('it follows')");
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

// Half-duplex (spec §10.4): no microphone opens while her streamed words play, whoever asked for it (#openEar); it opens as they end. In these her reply has its wait before its speak,
// so her words play (30 s here) while the wait's call runs.
const waitFirst = (/** @type {number} */ seconds) => ({ stream: true, toolCalls: [{ name: 'wait', input: { seconds } }, { name: 'speak', input: { text: 'Where to?' } }] });
/** Whether she was speaking at each opening of the microphone, in order. @param {any} k @returns {boolean[]} */
const overHer = (k) => {
  /** @type {boolean[]} */
  const at = [];
  const open = k.platform.mic.open;
  k.platform.mic.open = (/** @type {any} */ o) => { at.push(k.voice.speaker.speaking); return open(o); };
  return at;
};
/** Her words play and her wait's call has run into them. @param {any} k @returns {Promise<number>} when */
const waitsUnderWords = async (k) => {
  await until(() => k.voice.speaker.speaking, 20_000);
  const t0 = Date.now();
  await atS(k, t0, 5);
  assert.deepEqual((await k.events(['tool.call'])).map((/** @type {any} */ e) => e.data.name), ['wait'], "her wait's call runs");
  assert.equal(dockAndMic(k), 'speaking mic=closed', 'her words play, and no microphone is open under them');
  return t0;
};

test("a wait before her speak in one reply: no microphone opens over her streamed words; it opens as they end, with the wait's whole time, and what is said then answers it (spec §10.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[waitFirst(5), sleep]], { voice: { speechIn: ['m-hear'], hears: ['to the coast'], playMs: 300 } });
  const over = overHer(k);
  k.agent.send('Plan the day');
  await waitsUnderWords(k);
  const t0 = await opened(k);
  assert.deepEqual(over, [false], 'it opened once her words had ended');
  await atS(k, t0, 4);
  assert.equal(dockAndMic(k), 'listening mic=open', "the wait's 5 s count from when it can hear, not from under her words");
  await hear(k, 'where-eat');
  await until(() => k.voice.speaker.speaking === false && k.transcribed.length > 0, 20_000);
  await idleAtOnce(k, 60_000);
  assert.deepEqual((await results(k, 'wait')).map((/** @type {any} */ e) => e.data.content), ['The user said:']);
  assert.deepEqual(plays(k), ['Where to?'], 'her words are said once');
});

test("a tap over her words while her wait's microphone waits for them to end: they stop and it opens at once, for the tap's 8 s (spec §10.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[waitFirst(5), sleep]], { voice: { speechIn: ['m-hear'], hears: [], playMs: 300 } });
  const over = overHer(k);
  k.agent.send('Plan the day');
  await waitsUnderWords(k);
  const t0 = Date.now();
  assert.equal(k.agent.tap(), 'cut');
  await atS(k, t0, 1);
  assert.equal(dockAndMic(k), 'listening mic=open');
  await atS(k, t0, 7);
  assert.equal(dockAndMic(k), 'listening mic=open', "past the wait's 5 s: the microphone is the tap's");
  assert.deepEqual([over, mics(k)], [[false], ['mic open']], 'one microphone, opened with her words stopped');
});

test('a tap whose microphone still reads how to listen as her words begin: it is let go, as one further on in opening is, and her own opens as they end (spec §10.4)', async (t) => {
  useClock(t);
  const c = heldCall(1);
  const k = await agentKit([[speakStep('Where to?'), sleep]], { voice: { speechIn: ['m-hear'], hears: [], playMs: 300 }, hold: c.hold });
  const over = overHer(k);
  const g = gateHow(k);
  k.agent.send('Plan the day');
  await until(() => c.calls === 1);
  assert.equal(k.agent.tap(), 'listening');
  await until(() => g.reached === 1);
  c.release();
  await until(() => k.voice.speaker.speaking, 20_000);
  const t0 = Date.now();
  g.release();
  await atS(k, t0, 20);
  assert.equal(dockAndMic(k), 'speaking mic=closed', 'her words play: no microphone under them');
  assert.equal(k.agent.tapOpening, false);
  await opened(k);
  assert.deepEqual(over, [false], 'her listening opened it, once they had ended');
});

// The open itself can be slow (a permission prompt, a slow iPhone): a tap whose open comes back over her words is let go without a word to the dock.
test('a tap whose microphone is still opening as her words begin: when the open comes back the dock goes on saying Speaking, not Thinking (spec §10.4)', async (t) => {
  useClock(t);
  const c = heldCall(1);
  const k = await agentKit([[speakStep('Where to?'), sleep]], { voice: { speechIn: ['m-hear'], hears: [], playMs: 3000 }, hold: c.hold });
  const open = k.platform.mic.open;
  const prompt = latch();
  let asked = 0;
  k.platform.mic.open = async (/** @type {any} */ o) => {
    if (!asked++) await prompt.held;
    return open(o);
  };
  k.agent.send('Plan the day');
  await until(() => c.calls === 1);
  assert.equal(k.agent.tap(), 'listening');
  await until(() => asked === 1);
  c.release();
  await until(() => k.voice.speaker.speaking, 20_000);
  const t0 = Date.now();
  prompt.release();
  await atS(k, t0, 5);
  assert.equal(dockAndMic(k), 'speaking mic=closed');
  assert.equal(k.agent.tapOpening, false);
});

// The phone's question about the microphone can go unanswered for good: getUserMedia then never settles, and opens run one after another. The Stop lets it go.
for (const whose of ["a tap's", "her own listening's"]) for (const late of ['is let open', 'is refused']) test(`${whose} microphone nobody answers the phone's question about is let go by the Stop, and the next tap listens; the first one, when it ${late} after that, is heard by no one and leaves the sound as it is`, async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Where to?' } }] }, sleep]], { voice: { speechIn: ['m-hear'], hears: [] } });
  const open = k.platform.mic.open;
  let asked = 0;
  let closed = 0;
  /** @type {any} */
  let answer = null;
  k.platform.mic.open = () => { asked++; return new Promise((yes, no) => { answer = { yes, no }; }); };
  if (whose === "a tap's") k.agent.tap();
  else k.agent.send('Plan the day');
  await until(() => asked === 1, 20_000);
  const given = latch();
  k.platform.mic.open = async (/** @type {any} */ o) => { await given.held; return open(o); };
  k.agent.stop();
  k.agent.tap();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([k.agent.tapOpening, k.agent.state.name], [true, 'opening'], "the new tap's microphone is on its way");
  given.release();
  await until(() => k.agent.state.name === 'listening', 20_000);
  assert.deepEqual([mics(k), k.agent.tapOpening, k.platform.sessions.at(-1)], [['mic open'], false, 'play-and-record']);
  if (late === 'is let open') answer.yes({ close: () => { closed++; } });
  else answer.no(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([closed, k.platform.sessions.at(-1), k.agent.state.name, k.notices], [late === 'is let open' ? 1 : 0, 'play-and-record', 'listening', []]);
});

// One tap, one microphone (spec §10.4): a tap made while one opens asks the phone for nothing, so the one already asked for is the one that listens, her own included.
for (const taps of [2, 3]) test(`${taps} taps, a pause between, while her speak's listening opens: the phone is asked once, and what the traveller says next is her answer`, async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Where to?' } }] }, sleep]], { voice: { speechIn: ['m-hear'], hears: ['to the pier'] } });
  const open = k.platform.mic.open;
  const given = latch();
  let asked = 0;
  k.platform.mic.open = async (/** @type {any} */ o) => { asked++; await given.held; return open(o); };
  k.agent.send('Plan the day');
  await until(() => asked === 1, 20_000);
  for (let i = 0; i < taps; i++) {
    k.agent.tap();
    await new Promise((r) => setTimeout(r, 100));
  }
  given.release();
  await until(() => k.platform.mic.isOpen(), 20_000);
  await hear(k, 'where-eat');
  await idleAtOnce(k, 60_000);
  const [said] = await k.events(['tool.result']);
  assert.match(said.data.content, /^Said aloud\. The user said:/);
  assert.ok(JSON.stringify(k.requests.slice(1)).includes('to the pier'), 'what was said reached her');
  assert.equal(asked, 1);
});

test("a tap every 0.6 s while a tap's microphone takes 1 s to open: the phone is asked once, and it listens at 1 s (spec §10.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[sleep]], { voice: { speechIn: ['m-hear'], hears: [] } });
  const open = k.platform.mic.open;
  let asked = 0;
  k.platform.mic.open = async (/** @type {any} */ o) => {
    asked++;
    await new Promise((r) => setTimeout(r, k.agent.secondMs));
    return open(o);
  };
  const t0 = Date.now();
  k.agent.tap();
  await atS(k, t0, 0.6);
  k.agent.tap();
  await atS(k, t0, 1.1);
  assert.deepEqual([asked, k.agent.state.name, mics(k)], [1, 'listening', ['mic open']]);
});

test('the phone never answers for the window after she spoke, which opens by itself, and they tap: One moment, with the Stop, which lets it go; the next tap listens', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'The pier is open.' } }, { name: 'ask', input: { question: 'Go there now?', options: ['Yes', 'No'] } }] }, { text: 'done' }, sleep]], { voice: { speechIn: ['m-hear'], hears: ['to the pier'] } });
  k.agent.send('Where is it?');
  await opened(k);
  await atS(k, Date.now(), 9); // her question's own 8 s are over
  const open = k.platform.mic.open;
  let asked = 0;
  k.platform.mic.open = () => { asked++; return new Promise(() => {}); };
  k.agent.answer(k.agent.pendingId, 'Yes');
  await until(() => asked === 1 && !k.agent.busy, 60_000);
  assert.equal(k.agent.tap(), 'listening');
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([k.agent.state.name, asked], ['opening', 1]);
  k.platform.mic.open = open;
  k.agent.stop();
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening', 20_000);
  assert.ok(k.platform.mic.isOpen());
});

test('the read of how to listen fails as the window after she spoke opens: nothing listens on, and nothing is left waiting for it', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Here you are.' } }, { name: 'list', input: { path: '/trip/' } }] }, { text: 'done' }]], { voice: { speechIn: ['m-hear'], hears: [] } });
  let reads = 0;
  k.voice.howToListen = async () => { reads++; throw new Error('The phone refused the read.'); };
  k.agent.send('Where is it?');
  await until(() => reads > 0, 20_000);
  await idleAtOnce(k, 60_000);
  assert.deepEqual([k.agent.listensOn, k.agent.state.name], [false, 'sleeping']);
});

// A phone's player can hang as it starts (a play() that never settles), so its stop is never told: the tap's microphone waits for no such word.
test("her words that never end, not even when stopped (a voice stuck), before her wait's microphone: none opens over them, and a tap listens at once (spec §10.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[waitFirst(5), sleep]], { voice: { speechIn: ['m-hear'], hears: [] } });
  k.platform.player.play = () => new Promise(() => {});
  k.agent.send('Plan the day');
  const t0 = await waitsUnderWords(k);
  await atS(k, t0, 600);
  assert.equal(dockAndMic(k), 'speaking mic=closed', 'ten minutes on');
  const t1 = Date.now();
  assert.equal(k.agent.tap(), 'cut');
  await atS(k, t1, 1);
  assert.equal(dockAndMic(k), 'listening[Thinking…] mic=open', 'her turn still waits on that voice: the Stop ends it');
  await atS(k, t1, 9);
  assert.deepEqual(mics(k), ['mic open', 'mic close'], "the tap's 8 s, and no other microphone");
});

test("a tap on annai's own words as her speak's line is being written: her speak isn't said, and the tap's microphone stays open (spec §10.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Where to?' } }] }, sleep]], { voice: { speechIn: ['m-hear'], hears: [], playMs: 3000 } });
  let holding = false;
  const door = holdAtDoor(k, (_stores, mode) => holding && mode === 'readwrite');
  k.agent.on('event', (e) => { if (e.type === 'tool.call') holding = true; }); // her speak's own line, next, waits at the door
  k.voice.say('Tea at the pier, 15:30.');
  k.agent.send('Plan the day');
  await until(() => holding, 20_000);
  assert.equal(k.agent.tap(), 'cut');
  const t0 = await opened(k);
  holding = false;
  door.open();
  await atS(k, t0, 5);
  assert.deepEqual([plays(k), mics(k)], [['Tea at the pier, 15:30.'], ['mic open']]);
  assert.equal(dockAndMic(k), 'listening mic=open');
});

for (const how of ['the Stop', 'another conversation opens']) {
  test(`${how} over her words while her wait's microphone waits for them to end: none opens (spec §10.4)`, async (t) => {
    useClock(t);
    const k = await agentKit([[waitFirst(60), sleep]], { voice: { speechIn: ['m-hear'], hears: [], playMs: 300 } });
    const other = await createTrip(k.ws, { title: 'Kyoto' });
    k.agent.send('Plan the day');
    const t0 = await waitsUnderWords(k);
    if (how === 'the Stop') k.agent.stop();
    else await k.agent.open(other);
    await idleAtOnce(k);
    await atS(k, t0, 100);
    assertStopOpenedNoMic(k, 0);
    assertDockNotListening(k);
  });
}

test("voice goes off over her words while her wait's microphone waits for them to end: none opens, and typing answers the wait (spec §10.4, §10.5)", async (t) => {
  useClock(t);
  const k = await agentKit([[waitFirst(60), sleep]], { voice: { speechIn: ['m-hear'], hears: [], playMs: 300 } });
  k.agent.send('Plan the day');
  await waitsUnderWords(k);
  await k.voice.choose('off');
  await until(() => k.agent.state.name === 'waiting', 20_000);
  k.agent.send('To the coast');
  await idleAtOnce(k, 60_000);
  assert.equal(micOpens(k), 0);
  assert.match((await results(k, 'wait'))[0].data.content, /The user wrote: "?To the coast/);
});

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

  // Her question closes the tap's microphone and is said over them wherever it comes in the reply, so a line a tap cut listens first, whatever stands between and with sleep behind it.
  const card = { name: 'show', input: { card: { title: 'Nepenthe', text: 'On the cliffs.' } } };
  const passOn = { name: 'tell_kokoro', input: { text: 'They ask about lunch.' } };
  const bed = { name: 'sleep', input: {} };
  for (const [what, calls] of /** @type {[string, any[]][]} */ ([
    ['a question and sleep', [...speakAsk, bed]],
    ['a card, a question and sleep', [speakAsk[0], card, speakAsk[1], bed]],
    ...(who === 'one Shiori' ? [] : [['a note to Kokoro and a question', [speakAsk[0], passOn, speakAsk[1]]], ['a card, a note to Kokoro, a question and a wait', [speakAsk[0], card, passOn, speakAsk[1], { name: 'wait', input: { seconds: 30 } }]]]),
  ])) {
    test(`${who}, voice on, a tap cuts her line before ${what}: what they say is heard on the tap's microphone and answers speak, then the question is said (spec §7.1, §10.4)`, async (t) => {
      useClock(t);
      const { k, start } = await kit({ playMs: 60, speechIn: ['m-hear'], hears: ['tell me about the beach'] }, calls);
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
  }

  test(`${who}, voice on, a tap cuts her line before a wait and then a question: the wait listens on the tap's window, as with no question after it (spec §7.1)`, async (t) => {
    useClock(t);
    const { k, start } = await kit({ playMs: 60, speechIn: ['m-hear'], hears: ['tell me about the beach'] }, [speakAsk[0], { name: 'wait', input: { seconds: 30 } }, speakAsk[1]], { secondMs: 1000 });
    await start();
    await until(() => plays(k).includes('Nepenthe is on the cliffs.') && k.agent.state.name === 'speaking', 30_000);
    assert.equal(k.agent.tap(), 'cut');
    await until(() => k.agent.state.name === 'listening');
    await hear(k, 'gas-station');
    await until(() => plays(k).includes('Stop there for lunch?'), 60_000);
    assert.match((await results(k, 'speak'))[0].data.content, /^The user stopped you after: [^]*"\.$/, "speak didn't listen: the wait did");
    assert.equal((await results(k, 'wait'))[0].data.content, 'The user said:');
    k.agent.answer((await k.events(['out.ask']))[0].data.id, 'No');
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
  assert.equal((await results(off, 'speak'))[0].data.content, 'Shown on screen. Voice is off, so nothing listens: what they type next wakes you. Call sleep if you have nothing left to do, also when you asked them something.');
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

/** Transcriptions that fail as `fails` says, the next call of each, then hear as the kit does. @param {any} k @param {(n: number) => string | null} fails */
function deafFor(k, fails) {
  const hears = k.llm.transcribe;
  let n = 0;
  k.llm.transcribe = async (/** @type {any} */ c) => {
    const kind = fails(n++);
    if (kind) throw new ProviderError(/** @type {any} */ (kind), 'Failed to fetch');
    return hears(c);
  };
}

test("a spoken no to annai's card is written down over a blip, as somebody waits with the card up: one dropped upload, and the card is declined", async (t) => {
  useClock(t);
  const k = await agentKit([[]], { voice: { mode: 'on', speechIn: ['m-hear'], hears: ['no, not now'], playMs: 300 } });
  await k.voice.unlock();
  const got = k.agent.confirm({ id: 'c1', wake: 'w1' }, { question: 'Carry on in Kyoto?', options: ['Open', 'Not now'], no: (h) => (/^no/i.test(h) ? 'Not now' : null) });
  await until(() => k.agent.state.name === 'waiting' && !k.voice.speaker.speaking, 40_000);
  deafFor(k, (n) => (n === 0 ? 'network' : null));
  k.voice.hold();
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening', 20_000);
  await hear(k, 'where-lunch');
  assert.equal((await got).chosen, 'Not now');
});

test("Start fresh is a line's last chance to be written down: a write-down that drops there is sent again, and the words are kept; in a dead spot its lines wait for the link once, not once a line", async (t) => {
  useClock(t);
  const drop = { error: 'network', message: 'The connection dropped.' };
  // The turn's own write-down drops on every try, then, a minute later, Start fresh's drops once.
  const k = await agentKit([[say('Tacos.'), drop, drop, drop, drop, { text: 'where is lunch' }]], { models: [{ input: ['text', 'audio'] }], voice: { speechIn: ['send-audio'] }, waits: true });
  const line = async (/** @type {any} */ on) => {
    on.agent.tap();
    await until(() => on.agent.state.name === 'listening', 60_000);
    await hear(on, 'where-lunch');
    await idleAtOnce(on, 600_000);
  };
  await line(k);
  assert.equal((await k.events(['heard.text'])).length, 0);
  await new Promise((r) => setTimeout(r, 60_000));
  assert.equal(await k.agent.startFresh(), 'done');
  assert.deepEqual((await k.events(['heard.text'])).map((/** @type {any} */ e) => e.data.text), ['where is lunch']);
  const dead = await agentKit([[{ error: 'unreachable', message: 'Failed to fetch' }]], { models: [{ input: ['text', 'audio'] }], voice: { speechIn: ['send-audio', 'm-hear'] }, waits: true });
  deafFor(dead, () => 'unreachable');
  for (let i = 0; i < 3; i++) await line(dead);
  assert.equal(dead.agent.transcript.unwritten().length, 3);
  await new Promise((r) => setTimeout(r, 60_000));
  const from = Date.now();
  await dead.agent.startFresh();
  assert.ok(Date.now() - from < 4500, `${Date.now() - from} ms`);
});

test("Try again, a while after the card, is waited for as the line was: an upload that drops as they tap it is sent again, and she gets the words", async (t) => {
  useClock(t);
  const k = await agentKit([[{ error: 'unreachable', message: 'Failed to fetch' }]], { models: [{ input: ['text'] }], voice: { speechIn: ['m-hear'] }, waits: true });
  deafFor(k, () => 'unreachable');
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening', 60_000);
  await hear(k, 'where-lunch');
  await until(() => k.notices.some((/** @type {any} */ n) => /can't reach/.test(n.title)), 600_000);
  await idleAtOnce(k, 600_000);
  await new Promise((r) => setTimeout(r, 5000));
  let n = 0;
  k.llm.transcribe = async () => { if (n++ === 0) throw new ProviderError('network', 'The connection dropped.'); return { text: 'what was said', cost: 0, ms: 1 }; };
  await rescript(k, [say('Tacos it is.')]);
  const before = k.requests.length;
  k.agent.tryAgain();
  await idleAtOnce(k, 600_000);
  const sent = k.requests[before].messages.flatMap((/** @type {any} */ m) => m.parts).map((/** @type {any} */ p) => p.text ?? '').join('\n');
  assert.match(sent, /what was said/);
  assert.ok(!sent.includes(NOT_TRANSCRIBED), sent);
});

// What comes between two lines of hers with voice on starts anew the count that ends her turn at the third (spec §6.6): words of theirs, the same each time too.
for (const way of ['said', 'typed into her listening']) {
  test(`one Shiori, voice on, the same words ${way} after each line: she goes on answering them`, async (t) => {
    useClock(t);
    const speak = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }] });
    const k = await agentKit([[speak('Tacos?'), speak('The first one?'), speak('Shall I add it?'), speak('To Friday?'), say('Added.')]], { voice: { speechIn: ['m-hear'], hears: ['yes'] } });
    k.agent.send('Where should we eat?');
    for (let i = 1; i <= 4; i++) {
      await until(() => k.agent.state.name === 'listening' && k.requests.length === i);
      if (way === 'said') await hear(k, 'first-one');
      else k.agent.send('yes', { typed: true });
      await until(() => k.requests.length === i + 1);
    }
    await idleAtOnce(k);
    assert.deepEqual([(await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text), k.notices], [['Tacos?', 'The first one?', 'Shall I add it?', 'To Friday?', 'Added.'], []]);
  });
}

// "I've added your flight" beside a write that failed: a silence ended her turn before she read the error, and nothing was saved (spec §7.1, §10.4).
const refused = { name: 'write', input: { path: '/nowhere/x.json', content: '{}' } };
const beside = (/** @type {string} */ text, /** @type {any} */ call = refused) => ({ toolCalls: [call, { name: 'speak', input: { text } }] });

test('one Shiori, voice on: a write that fails in every reply: a silence ends nothing twice, so three lines; with voice off a line uses up none of that', async (t) => {
  useClock(t);
  const run = async (/** @type {any[]} */ script, /** @type {any} */ opts) => {
    const k = await agentKit([script], opts);
    k.agent.send('Our flight.');
    await idleAtOnce(k);
    return [(await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text), k.requests.length, k.notices];
  };
  const added = beside('Added.');
  assert.deepEqual(await run([added, added, added, added, added, sleep], { voice: {} }), [['Added.', 'Added.', 'Added.'], 3, []]);
  assert.deepEqual(await run([beside('Added.', { name: 'list', input: { path: '/trip/' } }), sleep], { voice: {} }), [['Added.'], 1, []]);
  assert.deepEqual(await run([added, added, { toolCalls: [refused, { name: 'sleep', input: {} }] }, say('It did not save.')], {}), [['Added.', 'Added.', 'It did not save.'], 4, []]);
});

test('one Shiori, voice on: another conversation opened while she listens beside a failed call pauses the turn, and the write is made on return', async (t) => {
  useClock(t);
  const fixed = { name: 'write', input: { path: '/trip/notes/flight.md', content: 'AS 123' } };
  const k = await agentKit([[beside('Added.'), { toolCalls: [fixed] }, sleep]], { voice: {} });
  const here = k.trip;
  k.agent.send('Our flight.');
  await until(() => k.agent.state.name === 'listening');
  await k.agent.open(await createTrip(k.ws, { title: 'Kyoto' }));
  await idleAtOnce(k);
  await k.agent.open(here);
  await idleAtOnce(k);
  assert.deepEqual([(await k.events(['paused'])).length, (await k.events(['file.write'])).filter((/** @type {any} */ e) => e.actor === 'shiori').map((/** @type {any} */ e) => e.data.path)], [1, ['/notes/flight.md']]);
});

test('one Shiori, voice on: a question beside a failed call is heard and answered', async (t) => {
  useClock(t);
  const k = await agentKit([[beside('Two places. Which one?'), say('The first it is.')]], { voice: { speechIn: ['m-hear'], hears: ['the first one'] } });
  k.agent.send('Dinner?');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.equal((await results(k, 'speak'))[0].data.content, 'Said aloud. The user said:');
});

test('one Shiori, voice on: a tap on a line beside a failed call, and what they say comes back in its result', async (t) => {
  useClock(t);
  const k = await agentKit([[beside('Added your flight to Sunday.'), say('The sixteenth, then.')]], { voice: { playMs: 60, speechIn: ['m-hear'], hears: ['no, the sixteenth'] } });
  k.agent.send('Our flight.');
  await until(() => plays(k).length === 1);
  assert.equal(k.agent.tap(), 'cut');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.match((await results(k, 'speak'))[0].data.content, /^The user stopped you after: ".+"\. The user said:$/);
});

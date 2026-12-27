import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, hear, idleAtOnce } from './agent-kit.js';
import { useClock } from './clock.js';
import { createTrip } from '../../src/core/scopes.js';
import { WRITE_DOWN } from '../../src/core/voice/voice.js';

const choose = (/** @type {'A' | 'B'} */ letter) => ({ toolCalls: [{ name: 'decide', input: { option: letter } }] });
const speakOnly = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }] });
const say = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }] });
/** The main model's requests, not the gate's. @param {any} k */
const mainRequests = (k) => k.requests.filter((/** @type {any} */ r) => !String(r.system ?? '').startsWith('You make one quick decision'));
/** The gate's requests. @param {any} k */
const gateRequests = (k) => k.requests.filter((/** @type {any} */ r) => String(r.system ?? '').startsWith('You make one quick decision'));

test('chatter after she speaks is recorded, and when her window ends she goes back to sleep without a call (spec §10.4, the second drive, item 10)', async (t) => {
  useClock(t);
  const k = await agentKit([[speakOnly('Bixby Bridge is ahead.')]], { voice: { decide: [choose('B')], speechIn: ['m-hear'], hears: ['turn the radio down'] } });
  k.agent.send('What is ahead?');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-lunch');
  await idleAtOnce(k);
  const speak = (await k.events(['tool.result'])).find((/** @type {any} */ e) => e.data.name === 'speak');
  assert.equal(speak.data.content, 'Said aloud. Heard nothing (20 seconds).');
  const [heard] = await k.events(['heard']);
  assert.deepEqual([heard.data.dismissed, heard.data.gate], [true, 'chatter']);
  assert.equal(mainRequests(k).length, 1, 'no call for chatter');
  assert.match(JSON.stringify(gateRequests(k)[0].messages), /turn the radio down/);
  assert.match(gateRequests(k)[0].messages[0].parts[0].text, /She: "Bixby Bridge is ahead\."/);
  assert.equal(k.platform.log.at(-1), 'mic close');
  assert.equal(k.agent.state.name, 'sleeping');
});

test('meant for Shiori, or unsure: it reaches the main model (spec §10.4)', async (t) => {
  useClock(t);
  for (const [decide, gate] of /** @type {[any[], string][]} */ ([[[choose('A')], 'shiori'], [[{ error: 'bad-request', status: 400 }], 'unsure']])) {
    const k = await agentKit([[speakOnly('Want tacos?'), say('Tacos it is.')]], { voice: { decide, speechIn: ['m-hear'], hears: ['yes please'] } });
    k.agent.send('Lunch?');
    await until(() => k.agent.state.name === 'listening');
    await hear(k, 'first-one');
    await idleAtOnce(k);
    assert.equal(mainRequests(k).length, 2, String(gate));
    assert.equal((await k.events(['heard']))[0].data.gate, gate);
  }
});

test("a tap's first words need no gate; without a quick-decision model there is none", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Sure.')]], { voice: { decide: [choose('B')], speechIn: ['m-hear'] } });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await idleAtOnce(k);
  assert.equal(gateRequests(k).length, 0);
  assert.equal(mainRequests(k).length, 1);
  const plain = await agentKit([[speakOnly('Want tacos?'), say('OK.')]], { voice: { speechIn: ['m-hear'] } });
  plain.agent.send('Lunch?');
  await until(() => plain.agent.state.name === 'listening');
  await hear(plain, 'first-one');
  await idleAtOnce(plain);
  assert.equal((await plain.events(['heard']))[0].data.gate, undefined);
  assert.equal(mainRequests(plain).length, 2);
});

test('chatter while she thinks is written in at her next step, and wakes nothing (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[
    speakOnly('Want tacos?'),
    { delayMs: 120, toolCalls: [{ name: 'list', input: { path: '/trip/' } }] },
    say('Tacos, noted.'),
  ]], { voice: { decide: [choose('A'), choose('B')], speechIn: ['m-hear'], hears: ['yes please', 'did you lock the car'] } });
  k.agent.send('Lunch?');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await until(() => mainRequests(k).length === 2);
  await hear(k, 'gas-station');
  await idleAtOnce(k);
  assert.equal(mainRequests(k).length, 3, 'chatter wakes no turn of its own');
  assert.deepEqual(mainRequests(k)[2].messages.at(-1).parts.slice(-2), [{ type: 'text', text: '[heard, not meant for you]' }, { type: 'text', text: 'did you lock the car' }]);
  const chatter = (await k.events(['heard']))[1];
  assert.deepEqual([chatter.data.dismissed, chatter.data.meanwhile], [true, true]);
});

for (const when of ["while her turn's end writes down what it heard", 'while the next turn still waits for what they type']) test(`chatter judged ${when} is written in the conversation it was said in, not in the one opened next`, async (t) => {
  useClock(t);
  const atEnd = /turn's end/.test(when);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  let writing = 0;
  const k = await agentKit([[speakOnly('Want tacos?'), { toolCalls: [{ name: 'sleep', input: {} }] }, { text: 'yes the first one' }, { toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, say('Hello.')]], {
    models: [{ input: ['text', 'image', 'audio'] }], voice: { decide: [choose('A'), choose('B')], gateHears: true, speechIn: ['send-audio'] },
    hold: async (/** @type {any} */ c) => { if (c.request.system === WRITE_DOWN && ++writing === 1 && atEnd) await held; },
  });
  const other = await createTrip(k.ws, { title: 'Kyoto' });
  k.agent.send('Lunch?');
  await until(() => k.agent.state.name === 'listening', 20_000);
  await hear(k, 'first-one');
  await until(() => writing === 1 && (atEnd || !k.agent.busy), 20_000);
  if (!atEnd) {
    k.agent.typing(true);
    k.agent.send('And');
    await until(() => k.agent.busy);
  }
  assert.ok(k.platform.mic.isOpen(), 'the window after she spoke is open');
  await hear(k, 'gas-station');
  await until(() => { if (!atEnd) k.agent.typing(true); return gateRequests(k).length === 2; }, 20_000);
  await new Promise((r) => setTimeout(r, 10));
  if (!atEnd) assert.equal(k.agent.turning, false, 'no turn has begun');
  if (atEnd) {
    release();
    await idleAtOnce(k, 60_000);
  }
  await k.agent.open(other);
  k.agent.typing(false);
  k.agent.send('Hi');
  await idleAtOnce(k, 60_000);
  const heard = async (/** @type {string} */ scope) => (await k.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(scope, { types: ['heard'] }))).map((/** @type {any} */ e) => Boolean(e.data.dismissed));
  assert.deepEqual([await heard(k.trip), await heard(other)], [[false, true], []]);
});

test('chatter during an ask is written in, and the buttons keep waiting (spec §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[
    { toolCalls: [{ name: 'ask', input: { question: 'Keep the 6:30 dinner?', options: ['Keep it', 'Move it'] } }] },
    say('Kept.'),
  ]], { voice: { decide: [choose('B')], speechIn: ['m-hear'], hears: ['pass the water'] } });
  k.agent.send('We are late');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-lunch');
  await until(() => k.agent.state.name === 'waiting');
  const ask = (await k.events(['tool.call'])).find((/** @type {any} */ e) => e.data.name === 'ask');
  k.agent.answer(ask.data.id, 'Keep it');
  await idleAtOnce(k);
  assert.equal((await k.events(['tool.result'])).find((/** @type {any} */ e) => e.data.name === 'ask').data.content, 'The user chose: Keep it');
  const heard = await k.events(['heard']);
  assert.equal(heard.length, 1);
  assert.equal(heard[0].data.dismissed, true);
});

test('chatter leaves her turn going: a later speak in the same reply is said; the gate is told only what she said (spec §10.4, the second drive, item 10)', async (t) => {
  useClock(t);
  const k = await agentKit([[
    { toolCalls: [{ name: 'speak', input: { text: 'Bixby Bridge is ahead.' } }, { name: 'speak', input: { text: 'Want to stop there?' } }] },
    { delayMs: 150, toolCalls: [{ name: 'sleep', input: {} }] },
  ]], { voice: { decide: [choose('B'), choose('B')], speechIn: ['m-hear'], hears: ['turn the radio down', 'is there gas', 'pass the water'] } });
  k.agent.send('What is ahead?');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-lunch');
  await idleAtOnce(k);
  const [a, b] = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'speak');
  assert.match(a.data.content, /Heard nothing/);
  assert.match(b.data.content, /Heard nothing/);
  assert.ok(k.platform.log.includes('play m-say:Want to stop there?'));
  assert.equal(mainRequests(k).length, 1);
  // Her next turn: speech heard while she thinks goes to the gate, which is told what she last said aloud.
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'gas-station');
  await until(() => mainRequests(k).length === 2);
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.match(gateRequests(k)[0].messages[0].parts[0].text, /She: "Bixby Bridge is ahead\."/, 'the speak it listens after');
  assert.match(gateRequests(k).at(-1).messages[0].parts[0].text, /She: "Bixby Bridge is ahead\."\nShe: "Want to stop there\?"/);
  assert.doesNotMatch(gateRequests(k).at(-1).messages[0].parts[0].text, /turn the radio down/, 'what it set aside, written at the turn\'s end, is not a line');
});

test("the gate is shown the question an ask just spoke aloud, so the answer to it ('the coastal one') is judged with the question in view", async (t) => {
  useClock(t);
  const k = await agentKit([[
    { toolCalls: [{ name: 'ask', input: { question: 'Coastal or inland?', options: ['Coastal', 'Inland'] } }] },
    say('Coastal it is.'),
  ]], { voice: { decide: [choose('A')], speechIn: ['m-hear'], hears: ['the coastal one'] } });
  k.agent.send('Which way should we go?');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-lunch');
  await idleAtOnce(k);
  assert.match(gateRequests(k)[0].messages[0].parts[0].text, /She: "Coastal or inland\?"/);
});

// mic-own-next (spec §10.4): her answer leaves her speak's microphone its end, so radio chatter after it is heard only until then; before, the microphone stayed open through
// her silent work, and the gate judged and recorded every line the radio said.
test('with the gate, her answer 2 s into her speak\'s 20 s, then radio chatter every 10 s through her 40 s lookup: only the line inside the 20 s is heard (1065-f)', async (t) => {
  useClock(t);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  let calls = 0;
  const k = await agentKit([[speakOnly('Where to?'), { toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], {
    voice: { speechIn: ['m-hear'], hears: ['to the coast', 'radio 0', 'radio 1', 'radio 2', 'radio 3'], decide: [choose('A'), choose('B'), choose('B'), choose('B'), choose('B')] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId !== 'model-d' && ++calls === 2) await held; },
  });
  const at = (/** @type {number} */ t0, /** @type {number} */ s) => new Promise((r) => setTimeout(r, Math.max(0, t0 + s * k.agent.secondMs - Date.now())));
  k.agent.send('Plan the day');
  await until(() => k.platform.log.at(-1) === 'mic open', 20_000);
  const t0 = Date.now();
  await at(t0, 2);
  await hear(k, 'where-eat'); // the answer, for her
  await until(() => calls === 2, 20_000);
  /** @type {boolean[]} */
  const open = [];
  for (const s of [10, 20, 30, 40]) {
    await at(t0, s);
    open.push(k.platform.mic.isOpen());
    await hear(k, 'gas-station'); // the radio, heard only while the microphone is open
  }
  assert.deepEqual(open, [true, false, false, false], 'open at 10 s, inside her listening\'s end; closed from 20 s on');
  release();
  await idleAtOnce(k, 60_000);
  const aside = (await k.events(['heard'])).filter((/** @type {any} */ e) => e.data.dismissed);
  assert.equal(aside.length, 1, 'one radio line heard and set aside, not four');
  assert.deepEqual(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('mic ')), ['mic open', 'mic close']);
});

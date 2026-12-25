// Out of view (another app in front, the phone locked, another tab) annai doesn't listen, with the classic voice as with Live: README, Notifications; spec §10.4.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, hear, idleAtOnce, micOpens, refusing } from './agent-kit.js';
import { clip, quiet, cat } from './voice-kit.js';
import { useClock } from './clock.js';

/** The page's own view, as main.js follows it: going, the app hushes her. @param {any} t @param {any} k */
function page(t, k) {
  t.after(() => { delete /** @type {any} */ (globalThis).document; });
  const see = (/** @type {'visible' | 'hidden'} */ v) => { /** @type {any} */ (globalThis).document = { visibilityState: v }; };
  see('visible');
  return { leave: () => { see('hidden'); k.agent.hush('away'); }, back: () => { see('visible'); k.agent.shown(); } };
}
const plays = (/** @type {any} */ k) => k.platform.log.filter((/** @type {string} */ l) => l.startsWith('play ')).map((/** @type {string} */ l) => l.replace(/^play m-say:/, ''));
const speak = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }] });
const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const pause = (/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); });
/** They begin to speak and are not done. @param {any} k */
const speaking = async (k) => {
  const line = await clip('where-eat');
  k.platform.mic.feed(cat(quiet(0.3), line.subarray(0, Math.round(line.length * 0.6))), 16_000);
};

for (const who of ['one Shiori', 'Koe · Chat']) {
  test(`${who}: they leave annai as they speak: the microphone closes at once, she answers that line aloud, and nothing listens after it`, async (t) => {
    useClock(t);
    // She who talks answers with one line and doesn't sleep; Kokoro behind Koe sleeps.
    const one = who === 'one Shiori';
    const talks = { rules: [{ match: '.', reply: speak('Open till five.') }] };
    const k = await agentKit([one ? talks : { rules: [{ match: '.', reply: sleep }] }], { halves: true, ...(one ? {} : { koe: { type: talks } }), voice: { speechIn: ['m-hear'], hears: ['is the bank open'] } });
    const { leave, back } = page(t, k);
    k.agent.tap();
    await until(() => k.agent.state.name === 'listening');
    await speaking(k);
    assert.equal(k.agent.state.name, 'hearing');
    leave();
    assert.equal(k.platform.mic.isOpen(), false, 'closed as they leave');
    const opens = micOpens(k);
    await until(() => plays(k).length > 0);
    await idleAtOnce(k);
    await pause(400); // 40 s of hers
    assert.deepEqual([plays(k), micOpens(k) - opens, k.platform.mic.isOpen()], [['Open till five.'], 0, false], 'she answers, and none opens by itself');
    assert.equal(k.sent[one ? 'model-0' : 'model-koe'].length, 1, 'no call more for an answer nobody can give');
    assert.equal(k.agent.state.name, 'sleeping');
    back();
    await pause(50);
    assert.equal(k.platform.mic.isOpen(), false, 'back in view it opens only at a tap');
    k.agent.tap();
    await until(() => k.agent.state.name === 'listening');
    assert.equal(k.platform.mic.isOpen(), true);
    k.agent.stop();
  });
}

test("they ask, leave, and she answers out of view: her line is said whole, her long wait doesn't listen, and a tap back in view answers it", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Low tide is at four.' } }, { name: 'wait', input: { seconds: 600 } }] }, sleep]],
    { halves: true, voice: { speechIn: ['m-hear'], hears: ['and tomorrow'], playMs: 100 } });
  const { leave, back } = page(t, k);
  k.agent.send('When is low tide?');
  await until(() => k.voice.speaker.speaking);
  leave();
  await until(() => k.agent.state.name === 'waiting');
  await pause(1000);
  assert.deepEqual([plays(k), micOpens(k)], [['Low tide is at four.'], 0]);
  assert.ok(!k.platform.log.some((/** @type {string} */ l) => l.startsWith('stop')), 'she ends what she is saying');
  back();
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await idleAtOnce(k);
  const wait = (await k.events(['tool.result'])).find((/** @type {any} */ e) => e.data.name === 'wait');
  assert.deepEqual([wait.data.content, k.requests.length], ['The user said:', 2]);
});

test('the window after she spoke, open as they leave, closes', async (t) => {
  useClock(t);
  const k = await agentKit([[speak('There it is.')]], { halves: true, voice: { speechIn: ['m-hear'] } });
  const { leave } = page(t, k);
  k.agent.send('Look');
  await until(() => k.agent.state.name === 'listening');
  leave();
  assert.deepEqual([k.platform.mic.isOpen(), k.platform.sessions.at(-1)], [false, 'playback']);
  await idleAtOnce(k);
  assert.equal(k.agent.state.name, 'sleeping');
});

test("a headset's or a car's key out of view: it cuts her voice, as in view, and opens no microphone", async (t) => {
  useClock(t);
  const k = await agentKit([[speak('A long story. It goes on.')]], { halves: true, voice: { speechIn: ['m-hear'], playMs: 100 } });
  const { leave } = page(t, k);
  k.agent.send('Tell me');
  await until(() => k.voice.speaker.speaking);
  leave();
  k.agent.tap(); // the keys' tap is the dock's (media-keys.js)
  await idleAtOnce(k);
  assert.deepEqual(plays(k), ['A long story.'], 'cut');
  k.agent.tap();
  await pause(50);
  assert.deepEqual([micOpens(k), k.platform.mic.isOpen(), k.agent.state.name, k.notices], [0, false, 'sleeping', []], 'and one while she rests opens nothing');
});

test('they leave while a tap reads how to listen, before the microphone: none opens', async (t) => {
  useClock(t);
  const k = await agentKit([[sleep]], { halves: true, voice: { speechIn: ['m-hear'] } });
  const { leave } = page(t, k);
  const how = k.voice.howToListen.bind(k.voice);
  let asked = false;
  let go = () => {};
  const door = new Promise((r) => { go = () => r(undefined); });
  k.voice.howToListen = async (/** @type {any[]} */ ...a) => { asked = true; await door; return how(...a); };
  k.agent.tap();
  await until(() => asked);
  leave();
  go();
  await pause(20); // two seconds of hers, inside a tap's 8 s
  assert.deepEqual([micOpens(k), k.platform.mic.isOpen(), k.agent.state.name], [0, false, 'sleeping']);
});

test('they leave as a tap’s microphone opens: none is left open', async (t) => {
  useClock(t);
  const k = await agentKit([[sleep]], { halves: true, voice: { speechIn: ['m-hear'] } });
  const { leave } = page(t, k);
  const open = k.platform.mic.open;
  let asks = 0;
  k.platform.mic.open = async (/** @type {any} */ o) => {
    asks++;
    leave(); // while the browser opens it
    return open(o);
  };
  k.agent.tap();
  await until(() => asks === 1 && k.agent.state.name === 'sleeping');
  await pause(50);
  assert.equal(k.platform.mic.isOpen(), false);
});

test('annai opened in another tab as they speak: the microphone closes and the closed store fails quietly, nothing sent, nothing opened again', async (t) => {
  useClock(t);
  const k = await agentKit([[speak('Open till five.')]], { halves: true, voice: { speechIn: ['m-hear'] } });
  page(t, k); // in a window of its own it is still in view
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await speaking(k);
  // main.js, onStolen.
  k.agent.leaving();
  k.agent.hush('away');
  refusing(k).full('everything');
  assert.equal(k.platform.mic.isOpen(), false);
  const opens = micOpens(k);
  await pause(100);
  k.agent.tap(); // a headset's key: the screen's own buttons are gone
  await pause(100);
  assert.deepEqual([k.requests.length, k.transcribed, plays(k), micOpens(k) - opens, k.platform.mic.isOpen()], [0, [], [], 0, false]);
});

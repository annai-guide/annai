// Keep my music playing (Settings → Voice, spec §10.1, §10.4; the user's report of 2026-11-21 and their answer U114 of 2026-11-26): on, her sound is
// the mixing kind (`ambient`) wherever it was `playback`, so other apps' music plays on under her, and no microphone opens by itself (a session Live opens by itself has none either); a tap still listens,
// and play-and-record stops the music then. Off, everything is as before. Turning it on sets the type at once, because Live's own sound sets none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, hear, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone } from './koe-live-kit.js';
import { useClock } from './clock.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { voiceSettings } from '../../src/core/voice/settings.js';

/** Turns the switch on or off as the Voice screen does: saved, then the voice worked out again. @param {any} k @param {boolean} on */
const keep = async (k, on) => {
  await updateAppSettings(k.ws, { voice: { keepMusic: on } });
  await k.voice.refresh();
};
/** The same, with the flip's own session type forgotten: the test sees only what the sound after it sets. @param {any} k @param {boolean} on */
const keepClear = async (k, on) => {
  await keep(k, on);
  k.platform.sessions.length = 0;
};
const speak = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }] });
const say = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }] });
/** The microphone's openings and closings, in order. @param {any} k */
const mics = (k) => k.platform.log.filter((/** @type {string} */ l) => l.startsWith('mic '));
/** Each call of a tool's result, in order. @param {any} k @param {string} name */
const results = async (k, name) => (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === name);
const MUSIC = "annai couldn't listen: the user keeps their music playing, so the microphone opens only when they tap you. What they type next wakes you. Call sleep if you have nothing left to do, also when you asked them something.";

test('the setting: off unless saved as true', () => {
  assert.equal(voiceSettings({}).keepMusic, false);
  assert.equal(voiceSettings({ voice: { keepMusic: true } }).keepMusic, true);
  for (const v of ['true', 1, 'on', null]) assert.equal(voiceSettings({ voice: { keepMusic: v } }).keepMusic, false, String(v));
});

test('off: speak, then her listening, a tap and the first tap set the audio session exactly as before (spec §10.1)', async (t) => {
  useClock(t);
  const k = await agentKit([[speak('Want to stop for tacos?'), say('Great.'), say('Here.')]], { voice: { speechIn: ['m-hear'], hears: ['yes the first one', 'is there coffee nearby'] } });
  await keep(k, false);
  k.voice.unlock();
  assert.deepEqual(k.platform.sessions, [], 'the first tap sets nothing: the type stays auto');
  k.agent.send('Where should we eat?');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.deepEqual(k.platform.sessions, ['playback', 'play-and-record', 'playback', 'playback'], 'speaking, speak listening, its close, speaking again');
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
  assert.equal((await results(k, 'speak'))[0].data.content, 'Said aloud. The user said:');
  assert.equal(k.agent.tap(), 'listening');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'gas-station');
  await idleAtOnce(k);
  assert.deepEqual(k.platform.sessions.slice(4), ['play-and-record', 'playback', 'playback'], 'the tap listening, her answer, and after it');
  assert.ok(!k.platform.sessions.includes('ambient'));
});

test('on: she speaks with the mixing kind, no microphone opens, and the turn ends with her words, for no model call', async (t) => {
  useClock(t);
  const k = await agentKit([[speak('Anything else?'), say('unused')]], { voice: { speechIn: ['m-hear'] } });
  await keepClear(k, true);
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', (/** @type {any} */ s) => states.push(s.name));
  k.agent.send('Thanks');
  await idleAtOnce(k);
  await new Promise((r) => setTimeout(r, 300)); // past her 20 s of listening (10 ms a second): nothing opened meanwhile
  assert.deepEqual(k.platform.sessions, ['ambient', 'ambient'], 'speaking, and the core\'s own call after the turn (#afterTurn: the browser plugin skips a type it has already, this fake records every call)');
  assert.equal(k.platform.opens, 0);
  assert.deepEqual(mics(k), []);
  assert.equal((await results(k, 'speak'))[0].data.content, `Said aloud. ${MUSIC}`);
  assert.equal(k.requests.length, 1, 'she would only have called sleep');
  assert.ok(!states.includes('listening') && !states.includes('hearing'), `the dock never said Listening: ${states}`);
  assert.equal(k.agent.state.name, 'sleeping');
});

test('on: a tap still listens (play-and-record, which stops the music), her answer is the mixing kind again, and she does not listen on after it', async (t) => {
  useClock(t);
  const k = await agentKit([[speak('Yes, there is a café ahead.'), say('unused')]], { voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'] } });
  await keepClear(k, true);
  assert.equal(k.agent.tap(), 'listening');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'gas-station');
  await idleAtOnce(k);
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(k.platform.sessions, ['ambient', 'play-and-record', 'ambient', 'ambient'], 'the tap\'s unlock, its microphone, her answer, and after it');
  assert.deepEqual(mics(k), ['mic open', 'mic close'], 'the tap\'s microphone only');
  assert.equal((await results(k, 'speak'))[0].data.content, `Said aloud. ${MUSIC}`);
  assert.equal(k.requests.length, 1);
  assert.equal(k.agent.state.name, 'sleeping');
});

test('on: her wait opens no microphone, and a tap while she waits listens for its answer', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 600 } }] }, say('Ramen it is.')]], { voice: { speechIn: ['m-hear'], hears: ['the first one'] } });
  await keep(k, true);
  k.agent.send('Give me a minute');
  await until(() => k.agent.state.name === 'waiting');
  assert.equal(k.platform.opens, 0, 'her wait opened nothing');
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user said:');
  assert.equal(k.platform.opens, 1, 'the tap\'s');
  assert.ok(!k.platform.sessions.includes('playback'), `${k.platform.sessions}`);
});

test('on: her question aloud opens no microphone, and waits for a tap on its buttons', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'ask', input: { question: 'Tacos or ramen?', options: ['Tacos', 'Ramen'] } }] }, say('Tacos it is.')]], { voice: { speechIn: ['m-hear'] } });
  await keep(k, true);
  k.agent.send('Where to eat?');
  await until(() => k.said.includes('Tacos or ramen?') && k.agent.state.name === 'waiting');
  await new Promise((r) => setTimeout(r, 200)); // past her question's 8 s: still waiting, by hand
  assert.equal(k.platform.opens, 0);
  assert.equal(k.agent.state.label, 'Waiting for your OK');
  k.agent.answer(/** @type {string} */ (k.agent.pendingId), 'Tacos');
  await idleAtOnce(k);
  assert.equal((await results(k, 'ask'))[0].data.content, 'The user chose: Tacos');
  assert.equal(k.platform.opens, 0);
  assert.deepEqual([...new Set(k.platform.sessions)], ['ambient']);
});

test('on: the wait tool waits for typing, with no microphone', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'wait', input: { seconds: 10 } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { speechIn: ['m-hear'] } });
  await keep(k, true);
  k.agent.send('Give me a minute');
  await until(() => k.agent.state.name === 'waiting');
  assert.deepEqual([k.agent.state.name, k.agent.state.label], ['waiting', 'Your turn']);
  k.agent.send('Ready');
  await idleAtOnce(k);
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user wrote: Ready');
  assert.equal(k.platform.opens, 0);
});

test('turned on while she listens: voice off and on again does not open her microphone again (spec §10.5)', async (t) => {
  useClock(t);
  const k = await agentKit([[speak('Which day would you like?'), { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { speechIn: ['m-hear'] } });
  k.agent.send('Plan our day');
  await until(() => k.agent.state.name === 'listening');
  await keep(k, true);
  await k.voice.choose('off');
  await k.voice.choose('on');
  await idleAtOnce(k);
  assert.deepEqual(mics(k), ['mic open', 'mic close'], 'opened before the switch, and not again');
});

test('on: the first tap sets the mixing kind before the silent clip that unlocks sound plays, but never under an open microphone', async (t) => {
  useClock(t);
  const k = await agentKit([[say('x')]], { voice: {} });
  await keepClear(k, true);
  /** @type {string[][]} */
  const at = [];
  const unlock = k.platform.player.unlock;
  k.platform.player.unlock = (/** @type {any} */ o) => { at.push([...k.platform.sessions]); return unlock(o); };
  await k.voice.unlock();
  assert.deepEqual(at, [['ambient']]);
  // Sound that got stuck while a microphone is open: the next tap's unlock leaves play-and-record alone, and still unlocks the player.
  k.platform.sessions.length = 0;
  k.voice.soundStopped();
  k.voice.session('play-and-record');
  const used = k.platform.mic.inUse;
  k.platform.mic.inUse = () => ({ label: 'iPhone Microphone', deviceId: 'm1' });
  await k.voice.unlock();
  k.platform.mic.inUse = used;
  assert.deepEqual(k.platform.sessions, ['play-and-record']);
  assert.deepEqual(at, [['ambient'], ['play-and-record']], 'the player was unlocked again, with the session as it was');
});

test("where the browser has no audio session (Chrome), a saved switch does nothing: she speaks with playback and listens as before", async (t) => {
  useClock(t);
  const k = await agentKit([[speak('Anything else?'), { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { speechIn: ['m-hear'] } });
  k.platform.audioSession = false;
  await keep(k, true);
  k.agent.send('Thanks');
  await idleAtOnce(k);
  assert.equal(k.platform.sessions[0], 'playback');
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
  assert.equal((await results(k, 'speak'))[0].data.content, 'Said aloud. Heard nothing (20 seconds).');
});

test('Live with the switch on: a tap\'s microphone is play-and-record for the session as before (it stops the music), and its close is the mixing kind', async () => {
  const k = await liveKit([]);
  try {
    await keep(k, true);
    k.agent.tap();
    await until(() => k.agent.live.listening);
    assert.equal(k.platform.sessions.at(-1), 'play-and-record');
    k.agent.live.close('voice');
    assert.equal(k.platform.sessions.at(-1), 'ambient');
    assert.ok(!k.platform.sessions.includes('playback'), `${k.platform.sessions}`);
  } finally {
    await k.done();
  }
});

// Her turn with a call after speak, then words with no sleep: with the switch off her speak listens (the turn's own listening), with it on nothing opens.
const SPEAK_SHOW = { toolCalls: [{ name: 'speak', input: { text: 'Here it is.' } }, { name: 'show', input: { card: { title: 'Bixby Bridge', text: 'Ahead.' } } }] };

test('on: the window after she spoke stays shut: speak with another call after it, then words with no sleep, and no microphone opens at all', async (t) => {
  useClock(t);
  const k = await agentKit([[SPEAK_SHOW, { text: 'Done.' }]], { voice: { speechIn: ['m-hear'] } });
  await keep(k, true);
  /** @type {string[]} */
  const states = [];
  k.agent.on('state', (/** @type {any} */ s) => states.push(s.name));
  k.agent.send('What is ahead?');
  await idleAtOnce(k);
  await new Promise((r) => setTimeout(r, 300)); // past her 20 s of listening and the window's
  assert.equal(k.requests.length, 2, 'speak and show, then her words: the turn did not end at speak');
  assert.equal((await results(k, 'speak'))[0].data.content, `Said aloud. ${MUSIC}`);
  assert.equal(k.platform.opens, 0);
  assert.deepEqual(mics(k), []);
  assert.ok(!states.includes('listening'), `the dock never said Listening: ${states}`);
  assert.equal(k.agent.state.name, 'sleeping');
  // The same turn with the switch off: speak's own listening opens a microphone, so the zero above is not for want of a turn that listens. The window after she spoke itself is the tap test's below.
  const off = await agentKit([[SPEAK_SHOW, { text: 'Done.' }]], { voice: { speechIn: ['m-hear'] } });
  await keep(off, false);
  off.agent.send('What is ahead?');
  await until(() => off.agent.state.name === 'listening');
  assert.ok(off.platform.opens >= 1);
});

test('on: a tap answers her wait, and her reply has no speech: the tap\'s microphone closes with her turn, and is not made the window after she spoke', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Take your time.' } }, { name: 'wait', input: { seconds: 600 } }] }, { text: 'Noted.' }]], { voice: { speechIn: ['m-hear'], hears: ['the first one'] } });
  await keep(k, true);
  k.agent.send('Give me a minute');
  await until(() => k.agent.state.name === 'waiting');
  assert.equal(k.platform.opens, 0, 'her wait opened nothing');
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.equal((await results(k, 'wait'))[0].data.content, 'The user said:');
  assert.equal(k.platform.mic.isOpen(), false, 'closed at the turn\'s end, not left open for the window after she spoke');
  assert.equal(k.agent.state.name, 'sleeping');
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
  assert.equal(k.platform.sessions.at(-1), 'ambient');
});

// mic-own-next (spec §10.4): the line a tap's microphone hears wakes her and leaves the tap's 8 s, so the session goes back to the mixing kind at them, her lookup going on; before,
// play-and-record held until her turn ended (whether the music the phone paused starts again is the phone's, spec §10.1).
test('on: a tap, a line 2 s in wakes her, then her silent lookup: the tap\'s microphone closes at its 8 s, and the mixing kind comes back then, not at her turn\'s end (P6)', async (t) => {
  useClock(t);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, speak('Here you go.'), { toolCalls: [{ name: 'sleep', input: {} }] }]], {
    voice: { speechIn: ['m-hear'], hears: ['is there coffee nearby'] }, hold: async () => { if (++calls === 1) await held; },
  });
  await keepClear(k, true);
  const at = (/** @type {number} */ t0, /** @type {number} */ s) => new Promise((r) => setTimeout(r, Math.max(0, t0 + s * k.agent.secondMs - Date.now())));
  k.agent.tap();
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  const t0 = Date.now();
  await at(t0, 2);
  await hear(k, 'gas-station'); // wakes her: the microphone is her turn's, its end the tap's
  await until(() => calls === 1, 20_000);
  await at(t0, 7.5);
  assert.deepEqual([k.platform.mic.isOpen(), k.platform.sessions.at(-1)], [true, 'play-and-record'], "inside the tap's 8 s: the music is held down");
  await at(t0, 8.5);
  assert.deepEqual([k.platform.mic.isOpen(), k.platform.sessions.at(-1)], [false, 'ambient'], "the tap's 8 s closed it: the mixing kind is back, her lookup going on");
  assert.equal(k.agent.busy, true);
  release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close'], 'and nothing opened again for her line after the lookup');
  assert.ok(!k.platform.sessions.includes('playback'), `never playback: ${k.platform.sessions}`);
});

// mic-own-next, B1: with the switch on, her own listening never holds a tap's microphone past its 8 s (the hold is for the switch off, where her listening opens
// microphones of its own): the session goes back to the mixing kind at the tap's end, and her wait goes on waiting for a tap or typing.
test('on: a tap while she works, then her wait(60) inside its 8 s, nobody answers: the tap\'s microphone closes at its 8 s and the mixing kind comes back; her wait goes on waiting (B1)', async (t) => {
  useClock(t);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, { toolCalls: [{ name: 'wait', input: { seconds: 60 } }] }, { text: 'Noted.' }]], {
    voice: { speechIn: ['m-hear'], hears: [] }, hold: async () => { if (++calls === 2) await held; },
  });
  await keepClear(k, true);
  const at = (/** @type {number} */ t0, /** @type {number} */ s) => new Promise((r) => setTimeout(r, Math.max(0, t0 + s * k.agent.secondMs - Date.now())));
  k.agent.send('Find me a place');
  await until(() => calls === 2, 20_000);
  k.agent.tap(); // while her lookup runs
  await until(() => k.agent.state.name === 'listening', 20_000);
  const t0 = Date.now();
  release(); // her wait(60) starts inside the tap's 8 s and joins its microphone
  await at(t0, 7.5);
  assert.deepEqual([k.platform.mic.isOpen(), k.platform.sessions.at(-1)], [true, 'play-and-record'], "inside the tap's 8 s: the music is held down");
  await at(t0, 8.5);
  assert.deepEqual([k.platform.mic.isOpen(), k.platform.sessions.at(-1), k.agent.state.name], [false, 'ambient', 'waiting'], "the tap's 8 s closed it though her wait joined it: the mixing kind is back, her wait goes on");
  await at(t0, 30);
  assert.deepEqual([k.platform.mic.isOpen(), k.platform.sessions.at(-1), k.agent.state.name], [false, 'ambient', 'waiting'], 'and nothing opened again for her wait');
  await idleAtOnce(k, 120_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
  assert.ok(!k.platform.sessions.includes('playback'), `never playback: ${k.platform.sessions}`);
});

test('on: a tap while her lookup runs, the lookup ends 1 s later and nothing is said: the tap\'s microphone closes at its 8 s, not 8 s from her work\'s end, and the mixing kind comes back then (B1, her work\'s end)', async (t) => {
  useClock(t);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, { text: 'Noted.' }]], {
    voice: { speechIn: ['m-hear'], hears: [] }, hold: async () => { if (++calls === 1) await held; },
  });
  await keepClear(k, true);
  const at = (/** @type {number} */ t0, /** @type {number} */ s) => new Promise((r) => setTimeout(r, Math.max(0, t0 + s * k.agent.secondMs - Date.now())));
  k.agent.send('Find me a place');
  await until(() => calls === 1, 20_000);
  k.agent.tap(); // while her lookup runs
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  const t0 = Date.now();
  await at(t0, 1);
  release();
  await until(() => !k.agent.busy, 20_000);
  await at(t0, 7.5);
  assert.deepEqual([k.platform.mic.isOpen(), k.platform.sessions.at(-1)], [true, 'play-and-record'], "inside the tap's 8 s: the music is held down");
  await at(t0, 8.5);
  assert.deepEqual([k.platform.mic.isOpen(), k.platform.sessions.at(-1)], [false, 'ambient'], "the tap's 8 s closed it, her work's end gave it no more: the mixing kind is back");
  await idleAtOnce(k, 60_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
  assert.ok(!k.platform.sessions.includes('playback'), `never playback: ${k.platform.sessions}`);
});

test('on: a tap while she speaks, then speak\'s own listening (Listen for an answer) joins it, nobody answers: the tap\'s microphone closes at its 8 s, the mixing kind back (B1)', async (t) => {
  useClock(t);
  const k = await agentKit([[{ stream: true, toolCalls: [{ name: 'speak', input: { text: 'Bixby Bridge is two miles ahead. It opened in 1932.' } }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], {
    voice: { playMs: 60, speechIn: ['m-hear'], hears: [] },
  });
  await keepClear(k, true);
  const at = (/** @type {number} */ t0, /** @type {number} */ s) => new Promise((r) => setTimeout(r, Math.max(0, t0 + s * k.agent.secondMs - Date.now())));
  k.agent.send('What is ahead?');
  await until(() => k.platform.log.some((/** @type {string} */ l) => l.startsWith('play ')), 20_000);
  assert.equal(k.agent.tap(), 'cut'); // her line is cut; her speak goes on to listen, and joins the tap's microphone
  await until(() => mics(k).at(-1) === 'mic open', 20_000);
  const t0 = Date.now();
  await at(t0, 7.5);
  assert.deepEqual([k.platform.mic.isOpen(), k.platform.sessions.at(-1)], [true, 'play-and-record'], "inside the tap's 8 s: the music is held down");
  await at(t0, 8.5);
  assert.deepEqual([k.platform.mic.isOpen(), k.platform.sessions.at(-1), k.agent.state.name], [false, 'ambient', 'waiting'], "the tap's 8 s closed it though her listening joined it: the mixing kind is back, and the dock says she waits");
  await idleAtOnce(k, 120_000);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
  assert.ok(!k.platform.sessions.includes('playback'), `never playback: ${k.platform.sessions}`);
});

test('on: a tap\'s microphone that hears nothing closes on its time with the mixing kind, never playback', async (t) => {
  useClock(t);
  const k = await agentKit([[say('x')]], { voice: { speechIn: ['m-hear'] } });
  await keepClear(k, true);
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await until(() => k.platform.sessions.at(-1) === 'ambient' && mics(k).length === 2, 3000); // its 8 s: 80 ms here
  assert.deepEqual(k.platform.sessions, ['ambient', 'play-and-record', 'ambient']);
  assert.deepEqual(mics(k), ['mic open', 'mic close']);
});

test('on: a voice\'s Test, a microphone test and a microphone that failed to open all leave the mixing kind, never playback', async () => {
  const k = await agentKit([[say('x')]], { voice: { speechIn: ['m-hear'] } });
  await keepClear(k, true);
  await k.voice.sample('m-say', 'Hello there.');
  assert.deepEqual(k.platform.sessions, ['ambient'], 'a voice\'s Test (Voice.sample)');
  k.platform.sessions.length = 0;
  assert.equal(await k.voice.listenOnce({ seconds: 0.02 }), null);
  assert.deepEqual(k.platform.sessions, ['play-and-record', 'ambient'], 'a microphone test\'s end (listenOnce)');
  const bad = await agentKit([[say('x')]], { voice: { speechIn: ['m-hear'], micFails: 'NotAllowedError' } });
  await keep(bad, true);
  bad.platform.sessions.length = 0;
  await assert.rejects(bad.voice.open({ kind: 'record', onSegment: () => {}, onError: () => {} }), /Permission denied/);
  assert.deepEqual(bad.platform.sessions, ['play-and-record', 'ambient'], 'a microphone that failed to open (Voice.open)');
});

/** The session types set, one each. @param {any} k */
const kinds = (k) => [...new Set(k.platform.sessions)];
const REMINDER = { kind: 'trigger', text: 'Sunset in 30 minutes', fallbacks: [{ watch: 'sun', text: 'Sunset at 18:40' }] };
const URGENT = { kind: 'trigger', text: 'Leave now', fallbacks: [{ watch: 'ferry', text: 'Leave now for the ferry.' }], urgent: true };

for (const [name, wake] of /** @type {[string, any][]} */ ([['a trigger', REMINDER], ['an urgent watch', URGENT]])) {
  test(`Live, the switch on and sound unlocked: ${name} opens a session by itself that speaks, listens to nothing, and closes by itself; a tap on it then listens`, async () => {
    const k = await liveKit([{ said: 'The sun sets soon.', audio: tone(0.1) }, { said: 'Go ahead.', audio: tone(0.1) }]);
    try {
      await keep(k, true);
      await k.voice.unlock();
      await k.agent.wake(wake); // it returns once the session has spoken and gone quiet
      await soon(async () => (await k.events(['out.speak'])).length === 1, 5000);
      assert.equal(k.platform.opens, 0, 'no microphone');
      assert.deepEqual(kinds(k), ['ambient'], 'her sound is the mixing kind, and nothing paused the music');
      await until(() => k.agent.live.state === 'closed', 3000); // by itself: its answer time ran out with nobody there
      assert.equal(k.platform.opens, 0);
      assert.deepEqual(kinds(k), ['ambient']);
      assert.deepEqual(mics(k), []);
      // A tap on one still open: it listens (play-and-record, which stops the music), and its close sets the mixing kind.
      const again = k.agent.wake(wake);
      await soon(async () => (await k.events(['out.speak'])).length === 2, 5000);
      await until(() => k.agent.live.state === 'open' && k.agent.live.view.name === 'sleeping', 3000); // "Go ahead." has ended: the tap opens a microphone on the open session
      assert.equal(k.platform.opens, 0);
      assert.equal(k.agent.tap(), 'listening');
      await until(() => k.agent.live.listening, 3000);
      assert.equal(k.platform.opens, 1, 'the tap\'s');
      assert.equal(k.platform.sessions.at(-1), 'play-and-record');
      k.agent.live.close('voice');
      await until(() => k.platform.sessions.at(-1) === 'ambient', 1000); // at once, or once her voice has faded out
      assert.ok(!k.platform.sessions.includes('playback'), `${k.platform.sessions}`);
      await again;
    } finally {
      await k.done();
    }
  });

  test(`Live, the switch off: ${name} listens after her as before (play-and-record, a microphone)`, async () => {
    const k = await liveKit([{ said: 'The sun sets soon.', audio: tone(0.1) }]);
    try {
      await keep(k, false);
      await k.voice.unlock();
      await k.agent.wake(wake);
      await until(() => k.agent.live.listening, 3000);
      assert.equal(k.platform.opens, 1);
      assert.ok(k.platform.sessions.includes('play-and-record'));
      assert.ok(!k.platform.sessions.includes('ambient'));
    } finally {
      await k.done();
    }
  });
}

for (const [name, mode] of /** @type {[string, 'immediate' | 'append'][]} */ ([['said at once', 'immediate'], ['said when it is her turn', 'append']])) {
  test(`Live, the switch on and sound unlocked: a Kokoro note ${name} opens no microphone`, async () => {
    const k = await liveKit([{ said: 'Ferry at nine.', audio: tone(0.1) }]);
    try {
      await keep(k, true);
      await k.voice.unlock();
      await k.agent.live.note('Ferry at nine.', mode);
      await soon(async () => (await k.events(['out.speak'])).length === 1, 5000);
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(k.platform.opens, 0, 'no microphone');
      assert.deepEqual(kinds(k), ['ambient']);
    } finally {
      await k.done();
    }
  });
}

test('Live, the switch turned on in Settings after voice was used with it off: the type is the mixing kind at once, so her next reminder and typed answer play over the music; off again, it is playback', async () => {
  const k = await liveKit([{ said: 'The sun sets soon.', audio: tone(0.1) }, { said: 'It is on your left.', audio: tone(0.1) }]);
  try {
    await keep(k, false);
    k.agent.tap(); // voice used with the switch off: a tap's live session and its close leave the type at playback
    await until(() => k.agent.live.listening, 3000);
    k.agent.live.close('voice');
    await until(() => k.platform.sessions.at(-1) === 'playback', 1000); // at once, or once her voice has faded out
    k.platform.sessions.length = 0;
    await keep(k, true);
    assert.deepEqual(k.platform.sessions, ['ambient'], 'set at the flip: Live\'s own sound sets no type');
    await k.agent.wake(REMINDER);
    await soon(async () => (await k.events(['out.speak'])).length === 1, 5000);
    assert.deepEqual(kinds(k), ['ambient'], 'a reminder: never playback while she speaks');
    await until(() => k.agent.live.state === 'closed', 3000);
    k.agent.send('Where is it?');
    await soon(async () => (await k.events(['out.speak'])).length === 2, 5000);
    assert.deepEqual(kinds(k), ['ambient'], 'a typed answer: the same');
    assert.equal(k.platform.opens, 1, 'only the first tap\'s microphone');
    await keep(k, false);
    assert.equal(k.platform.sessions.at(-1), 'playback', 'off again: as before');
    await keep(k, true);
    assert.equal(k.platform.sessions.at(-1), 'ambient');
  } finally {
    await k.done();
  }
});

test('Live, the switch turned on while a microphone is open: no type is set under her microphone, and the close sets the mixing kind', async () => {
  const k = await liveKit([]);
  try {
    k.platform.input = { label: 'iPhone Microphone', deviceId: 'm1' }; // what an open microphone reports as in use
    await keep(k, false);
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    k.platform.sessions.length = 0;
    await keep(k, true);
    assert.deepEqual(k.platform.sessions, [], 'nothing set under her microphone');
    k.agent.live.close('voice');
    assert.equal(k.platform.sessions.at(-1), 'ambient');
  } finally {
    await k.done();
  }
});

test('Live with the switch on: a microphone that failed leaves the mixing kind, and the close of a session whose voice is still fading too, never playback', async () => {
  const failing = await liveKit([], { voice: { micFails: 'NotAllowedError' } });
  try {
    await keepClear(failing, true);
    failing.agent.tap();
    await until(() => failing.notices.some((/** @type {any} */ n) => n.tone === 'warn'), 3000);
    assert.deepEqual(failing.platform.sessions.slice(0, 3), ['ambient', 'play-and-record', 'ambient'], 'the first tap, the microphone asked for, the failure (#deaf)');
    assert.ok(!failing.platform.sessions.includes('playback'), `${failing.platform.sessions}`);
  } finally {
    await failing.done();
  }
  const k = await liveKit([{ said: 'The bridge ahead was built in 1932 and it is one of the most photographed on the coast.', audio: tone(3) }], { pace: 1 });
  try {
    await keep(k, true);
    k.platform.streamSpeed = 1;
    k.agent.tap();
    await until(() => k.agent.live.listening);
    k.agent.send('Tell me about the bridge');
    await until(() => k.agent.live.view.name === 'speaking');
    await new Promise((r) => setTimeout(r, 300));
    k.agent.live.close('voice');
    assert.equal(k.platform.sessions.at(-1), 'play-and-record', 'not yet: her voice is fading out');
    await until(() => k.platform.sessions.at(-1) === 'ambient', 1000); // once the fade is over
    assert.ok(!k.platform.sessions.includes('playback'), `${k.platform.sessions}`);
  } finally {
    await k.done();
  }
});

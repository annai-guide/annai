// Live's tap while a session with no microphone (a typed line's, a reminder's, the page back in view) connects again after a drop or a move: the tap's
// microphone opens at once, while it still connects, as on a session that drops while it listens: what is said waits for the new connection (the design
// check of 2026-12-12, micless3-design-fable.md, its route T, which closed a Deferred entry of this shape). A tap on Shiori is to mean that the traveller wants to talk
// (the user's pick, 2026-11-30, "Tap always talks"; not built yet as a whole: a second tap here still stops the session, as on a listening one). Without route T every test
// here fails but five (built and run, 2026-12-14: #listen's two checks back to `this.#s` alone, as before route T: 21 of the 26 fail): a reminder's microphone stays let go (two pins), and a session ends that the link did not lose (three: Gemini's idle close shows no card, twice; the model silent twice shows the card of its own end). Lines and places are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce, micOpens, assertStopOpenedNoMic, assertDockNotListening } from './agent-kit.js';
import { liveKit, tone, texts, got, soon, say, sleep, blocks, ARRIVING } from './koe-live-kit.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { clip, quiet, cat } from './voice-kit.js';

const keep = async (/** @type {any} */ k, /** @type {boolean} */ on) => {
  await updateAppSettings(k.ws, { voice: { keepMusic: on } });
  await k.voice.refresh();
};
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const REMINDER = { kind: 'trigger', text: 'Sunset in 30 minutes', fallbacks: [{ watch: 'sun', text: 'Sunset at 18:40' }] };
const cards = async (/** @type {any} */ k) => (await k.events(['reminder'])).map((/** @type {any} */ e) => [e.data.text, Boolean(e.data.aloud)]);
const mics = (/** @type {any} */ k) => k.platform.log.filter((/** @type {string} */ l) => l.startsWith('mic '));
const opens = (/** @type {any} */ k) => mics(k).filter((/** @type {string} */ l) => l === 'mic open').length;
const spoken = async (/** @type {any} */ k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
const setups = (/** @type {any} */ k) => got(k, 'setup').length;
const couldnt = (/** @type {any} */ k) => k.notices.filter((/** @type {any} */ n) => n.title === "Koe's live voice couldn't start").length;
const notes = (/** @type {any} */ k) => k.notices.map((/** @type {any} */ n) => [n.title, n.body]);
/** What went to the newest connection since its setup, in order: 'start' and 'end' (activity), 'audio', 'text'. */
const sent = (/** @type {any} */ k) => {
  const all = k.server.received();
  return all.slice(all.map((/** @type {any} */ m) => Object.keys(m)[0]).lastIndexOf('setup') + 1)
    .map((/** @type {any} */ m) => (m.clientContent ? 'text' : m.realtimeInput?.activityStart ? 'start' : m.realtimeInput?.activityEnd ? 'end' : m.realtimeInput?.audio ? 'audio' : null))
    .filter(Boolean);
};
/** The stand-in's setupComplete held for the connections numbered in `ns` (from 0), each until its release. @param {number[]} ns */
function heldAt(...ns) {
  /** @type {Map<number, { p: Promise<unknown>, release: () => void }>} */
  const m = new Map();
  for (const n of ns) {
    /** @type {() => void} */
    let release = () => {};
    const p = new Promise((r) => { release = () => r(undefined); });
    m.set(n, { p, release });
  }
  return { holdSetup: (/** @type {number} */ i) => m.get(i)?.p, release: (/** @type {number} */ n) => m.get(n)?.release(), all: () => { for (const x of m.values()) x.release(); } };
}
/** The next read of the voice settings by the session held until release(); asked() counts the reads since. @param {any} k */
function holdSettings(k) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  let asked = 0;
  const v = k.agent.live.c.voice;
  const settings = v.settings.bind(v);
  v.settings = async () => {
    asked += 1;
    if (asked === 1) await gate;
    return settings();
  };
  return { release, asked: () => asked };
}
/** The voice settings read that a microphone's own start makes (live.js #listen), by a caller that is not a tap, held until release(): not the reads of the path that asked for it. @param {any} k */
function holdListenSettings(k) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => { release = () => r(undefined); });
  let asked = 0;
  let arm = false;
  const live = k.agent.live;
  const v = live.c.voice;
  const settings = v.settings.bind(v);
  const listen = live.listen.bind(live);
  live.listen = (/** @type {boolean} */ tap) => { // #listen asks for the settings before it first waits
    arm = !tap && asked === 0;
    const p = listen(tap);
    arm = false;
    return p;
  };
  v.settings = async () => {
    if (arm) {
      arm = false;
      asked += 1;
      await gate;
    }
    return settings();
  };
  return { release, asked: () => asked };
}
const drop = (/** @type {any} */ k) => k.server.close(1001, 'Connection lost.'); // a network kind: no model rests
/** A typed line's session, answered and at rest, with no microphone. @param {ReturnType<typeof heldAt>} h @param {any[]} [turns] @param {any} [o] */
async function typed(h, turns = [{ said: 'Sure.', audio: tone(0.2) }], o = {}) {
  const k = await liveKit(turns, { server: { holdSetup: h.holdSetup }, ...o });
  await k.voice.unlock();
  k.agent.send('Hello');
  await soon(async () => (await spoken(k)).length === 1, 5000);
  await until(() => k.agent.live.state === 'open' && !k.agent.live.busy, 5000);
  assert.equal(k.agent.live.listening, false, 'a typed line opens no microphone');
  return k;
}
/** That session dropped, its retry's handshake held (connection 1). @param {ReturnType<typeof heldAt>} h @param {any[]} [turns] */
async function droppedTyped(h, turns) {
  const k = await typed(h, turns);
  drop(k);
  await until(() => k.server.connections().length === 2, 5000);
  return k;
}
const listens = (/** @type {any} */ k) => k.agent.live.state === 'open' && k.agent.live.listening && !k.agent.live.busy;

test('a typed line\'s session drops and connects again; a tap meanwhile: One moment…, then Listening while it still connects, never Tap to talk; once back it listens on, one microphone, no third connection', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h);
  try {
    assert.equal(k.agent.tap(), 'listening');
    assert.equal(k.agent.state.name, 'opening', 'the dock: One moment…');
    await until(() => k.agent.live.listening, 5000);
    assert.equal(k.agent.state.name, 'listening');
    assert.equal(k.agent.live.busy, true, 'still connecting again');
    h.release(1);
    await until(() => listens(k), 5000);
    assert.equal(k.agent.state.name, 'listening');
    assert.deepEqual(mics(k), ['mic open']);
    assert.equal(await k.agent.live.tapping, 'ok');
    assert.equal(setups(k), 2, 'the session went on: no third connection');
  } finally {
    h.all();
    await k.done();
  }
});

test('the Stop in that wait ends it: closed, the retry let go, no microphone left open, and the next tap listens', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h);
  try {
    assert.equal(k.agent.tap(), 'listening');
    const first = k.agent.live.tapping; // the second tap resets `tapping`: keep the first's
    await until(() => k.agent.live.listening, 5000);
    const micBefore = micOpens(k);
    k.agent.stop();
    assert.equal(k.agent.live.state, 'closed');
    assert.equal(k.agent.state.name, 'sleeping');
    await until(() => k.server.openCount() === 0, 5000);
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    assert.equal(k.platform.mic.isOpen(), false);
    assert.equal(await Promise.race([first, wait(1000).then(() => 'pending')]), 'ok', 'the first tap\'s wait ended');
    assert.equal(k.agent.tap(), 'listening');
    await until(() => listens(k), 5000);
    assert.equal(k.platform.mic.isOpen(), true);
    assert.deepEqual(notes(k), [], 'no card: the traveller closed it');
  } finally {
    h.all();
    await k.done();
  }
});

test('the reconnect fails for good after the tap, what they said waiting: closed, its microphone closed, one card (it was live and was cut off), the dock Tap to talk, and the next tap starts a session of its own', async () => {
  const k = await typed(heldAt());
  try {
    const llm = k.agent.live.c.llm;
    /** @type {() => void} */
    let fail = () => {};
    const gate = new Promise((_, rej) => { fail = () => rej(Object.assign(new Error('unreachable'), { kind: 'unreachable' })); });
    let asked = 0;
    const live = llm.live;
    llm.live = async () => { asked += 1; await gate; };
    drop(k);
    await until(() => asked === 1, 5000);
    assert.equal(k.agent.tap(), 'listening');
    const tapping = k.agent.live.tapping;
    await until(() => k.agent.live.listening, 5000);
    assert.equal(k.agent.state.name, 'listening', 'the dock in the wait');
    k.platform.mic.feed(cat(quiet(0.3), await clip('where-eat'), quiet(1)), 16_000);
    await soon(async () => k.agent.live.view.name !== 'hearing' && (await k.events(['live.turn'])).length >= 1, 8000); // their turn ended; nothing can be sent yet
    assert.deepEqual(notes(k), [], 'no card while it still connects');
    fail();
    llm.live = live;
    await until(() => k.agent.live.state === 'closed', 5000);
    const r = await Promise.race([tapping, wait(1000).then(() => 'pending')]);
    assert.equal(r, 'ok', 'the tap\'s wait ended');
    assert.equal(k.platform.mic.isOpen(), false);
    assert.deepEqual(mics(k), ['mic open', 'mic close']);
    assert.equal(k.agent.state.name, 'sleeping');
    assert.equal(couldnt(k), 0, 'not the card of a start that failed');
    assert.deepEqual(notes(k), [["Koe's live voice was interrupted", 'Tap to try again.']]);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => listens(k), 5000);
  } finally {
    await k.done();
  }
});

// The card is for a link that failed. Where the provider closed it (Gemini's inactivity close, read as not found: no retry) or the model rests, nothing was lost to the link.
const IDLE_CLOSE = 'Session closed due to client inactivity.';
const CHAT = { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Koe · Chat here.' } }, { name: 'sleep', input: {} }] } }] };

test('Gemini\'s inactivity close while Kokoro works on Koe\'s question and the tapped microphone listens: no card, and Kokoro\'s note is said live when it comes', async () => {
  /** @type {() => void} */
  let release = () => {};
  const go = new Promise((r) => { release = () => r(undefined); });
  const note = { toolCalls: [{ name: 'tell_koe', input: { text: 'Bixby Bridge is about twenty minutes ahead.', for_user: 'About twenty minutes ahead.' } }, { name: 'sleep', input: {} }] };
  const k = await liveKit([{ heard: 'How far is Bixby Bridge?', tool: { name: 'tell_kokoro', args: { text: 'How far is Bixby Bridge?' } } }, { said: 'About twenty minutes ahead.', audio: tone(0.2) }], {
    kokoro: [{ rules: [{ match: 'Bixby', reply: note }, { match: '.', reply: sleep }] }],
    koe: { talk: CHAT },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await go; },
  });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.log.includes('mic open'), 5000);
    await say(k, 'gas-station');
    await soon(async () => got(k, 'toolResponse').some((/** @type {any} */ m) => m.toolResponse.functionResponses.some((/** @type {any} */ r) => r.name === 'tell_kokoro')), 10_000);
    await until(() => k.agent.kokoroWorking, 10_000);
    k.server.close(1008, IDLE_CLOSE);
    await soon(async () => (await blocks(k)).includes('live-dropped'), 5000);
    assert.deepEqual(notes(k), [], 'no card at the provider\'s own close');
    release();
    await soon(async () => (await spoken(k)).length === 1, 10_000);
    assert.deepEqual(await spoken(k), ['About twenty minutes ahead.']);
    await idleAtOnce(k);
    assert.deepEqual(notes(k), []);
  } finally {
    release();
    await k.done();
  }
});

test('a tapped session left listening, Gemini closes it for inactivity: closed, the dock asleep, no card', async () => {
  const k = await liveKit([], { koe: { talk: CHAT } });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.log.includes('mic open'), 5000);
    k.server.close(1008, IDLE_CLOSE);
    await soon(async () => (await blocks(k)).includes('live-dropped'), 5000);
    await idleAtOnce(k);
    assert.equal(k.agent.live.state, 'closed');
    assert.equal(k.agent.state.name, 'sleeping');
    assert.deepEqual(notes(k), [], 'no card at the provider\'s own close');
  } finally {
    await k.done();
  }
});

test('the model silent twice on a typed line while the tapped microphone listens: Koe · Chat answers, and the notices are the card of the line (never "Tap to try again.": the model rests) and that Live rests', async () => {
  const k = await liveKit([{ silent: true }], { koe: { talk: CHAT } });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.log.includes('mic open'), 5000);
    k.agent.send('Hello?');
    await soon(async () => (await k.events(['error'])).filter((/** @type {any} */ e) => e.data.kind === 'live-silent').length === 2, 8000);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => !e.data.live && /Koe · Chat here/.test(e.data.text)), 8000);
    assert.deepEqual([...notes(k)].sort(), [["Koe's live voice was interrupted", 'If no answer comes, send your message again.'], ['Live is resting; Koe · Chat is answering', undefined]].sort());
  } finally {
    await k.done();
  }
});

test('the new connection drops during the microphone\'s own reads: the tap still gets its microphone, once', async () => {
  const h = heldAt(1, 2);
  const k = await droppedTyped(h);
  try {
    const s = holdSettings(k);
    assert.equal(k.agent.tap(), 'listening');
    h.release(1);
    await until(() => s.asked() >= 1 && k.server.openCount() === 1, 5000); // the microphone's read of the settings is held, the new connection in
    await wait(50);
    drop(k);
    await until(() => k.server.connections().length === 3, 5000); // the second retry, held
    s.release();
    await until(() => k.agent.live.listening, 5000);
    assert.notEqual(k.agent.state.name, 'sleeping', 'the dock in the second wait');
    h.release(2);
    await until(() => listens(k), 5000); // back: listens() needs her not busy, which a session still connecting is
    assert.equal(opens(k), 1);
  } finally {
    h.all();
    await k.done();
  }
});

test('the same window with no reconnect before it: the connection drops during the reads of a tap\'s microphone on a session at rest, and the tap still gets its microphone', async () => {
  const h = heldAt(1);
  const k = await typed(h);
  try {
    const s = holdSettings(k);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => s.asked() >= 1, 5000);
    drop(k);
    await until(() => k.server.connections().length === 2, 5000);
    s.release();
    await until(() => k.agent.live.listening, 5000);
    h.release(1);
    await until(() => listens(k), 5000); // back: listens() needs her not busy, which a session still connecting is
    assert.equal(opens(k), 1);
  } finally {
    h.all();
    await k.done();
  }
});

test('a reminder opens a session and its microphone starts (the switch off), the link drops during its settings read, and a tap: the tap joins that start, and its microphone opens once it has given up, once', async () => {
  const h = heldAt(1);
  const k = await liveKit([{ said: 'The sun sets soon.', audio: tone(0.2) }], { server: { holdSetup: h.holdSetup } });
  try {
    await k.voice.unlock();
    const s = holdListenSettings(k);
    const done = Promise.resolve(k.agent.wake(REMINDER)).catch(() => {});
    await until(() => s.asked() === 1, 5000);
    drop(k);
    await until(() => k.server.connections().length === 2, 5000);
    assert.equal(k.agent.tap(), 'listening');
    s.release();
    await until(() => k.agent.live.listening, 5000); // in the gap: the reminder's start has no connection and lets go, the tap's own follows
    assert.deepEqual(mics(k), ['mic open']);
    h.release(1);
    await until(() => listens(k), 5000);
    assert.equal(opens(k), 1);
    assert.equal(await Promise.race([k.agent.live.tapping, wait(1000).then(() => 'pending')]), 'ok');
    await Promise.race([done, wait(300)]);
  } finally {
    h.all();
    await k.done();
  }
});

test('Keep my music playing switched on during the wait: the tap\'s microphone still opens (a tap\'s always does)', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h);
  try {
    assert.equal(k.agent.tap(), 'listening');
    await wait(50);
    await keep(k, true);
    h.release(1);
    await until(() => listens(k), 5000);
    assert.equal(opens(k), 1);
  } finally {
    h.all();
    await k.done();
  }
});

test('only what was asked a microphone gets one: a reminder that comes while it connects again, with Keep my music playing on, is said once back with no microphone (a pin)', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h, [{ said: 'Sure.', audio: tone(0.2) }, { said: 'The sun sets soon.', audio: tone(0.2) }]);
  try {
    await keep(k, true);
    const done = Promise.resolve(k.agent.wake(REMINDER)).catch(() => {});
    await wait(100);
    h.release(1);
    await soon(async () => (await spoken(k)).length === 2, 5000);
    assert.deepEqual(mics(k), [], 'no microphone');
    assert.deepEqual([...new Set(k.platform.sessions)].filter((x) => x === 'play-and-record'), [], 'nothing paused the music');
    await Promise.race([done, wait(300)]);
  } finally {
    h.all();
    await k.done();
  }
});

test('the switch off, a reminder\'s own session drops as its microphone starts, and another comes while it connects again: each is said once back, with no microphone, as only a tap\'s starts with no connection (a pin)', async () => {
  const h = heldAt(1);
  const k = await liveKit([{ said: 'The sun sets soon.', audio: tone(0.2) }, { said: 'The museum closes soon.', audio: tone(0.2) }], { server: { holdSetup: h.holdSetup } });
  try {
    await k.voice.unlock();
    const s = holdListenSettings(k);
    const done = Promise.resolve(k.agent.wake(REMINDER)).catch(() => {});
    await until(() => s.asked() === 1, 5000);
    drop(k);
    await until(() => k.server.connections().length === 2, 5000);
    s.release(); // that start finds no connection, and lets go
    await wait(50);
    const more = Promise.resolve(k.agent.wake({ kind: 'trigger', text: 'The museum closes in an hour', fallbacks: [{ watch: 'museum', text: 'The museum closes at five.' }] })).catch(() => {});
    await wait(100);
    h.release(1);
    await soon(async () => (await spoken(k)).length === 2, 5000);
    await wait(100);
    assert.deepEqual(mics(k), []);
    assert.equal((await spoken(k)).filter((t) => t.includes('sun sets')).length, 1, 'she said it once');
    await Promise.race([Promise.all([done, more]), wait(300)]);
  } finally {
    h.all();
    await k.done();
  }
});

test('a line typed while it connects again, then a tap: the line reaches her once it is back and is answered aloud, and she listens', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h, [{ said: 'Sure.', audio: tone(0.2) }, { said: 'It opens at nine.', audio: tone(0.2) }]);
  try {
    k.agent.send('Is the museum open?');
    await wait(100);
    assert.equal(k.agent.tap(), 'listening');
    await wait(50);
    h.release(1);
    await soon(async () => (await spoken(k)).some((t) => t.includes('It opens at nine.')), 5000);
    assert.equal(texts(k).filter((t) => t.includes('Is the museum open?')).length, 1, 'the line went in once');
    await until(() => listens(k), 5000);
    assert.equal(opens(k), 1);
    assert.equal(setups(k), 2, 'on the session that came back');
  } finally {
    h.all();
    await k.done();
  }
});

test('the silent session\'s rescue: a typed line got no answer, a fresh session is connecting for it, and a tap: the line goes in again there and is answered, and she listens', async () => {
  const h = heldAt(1);
  const k = await liveKit([{ silent: true }, { said: 'It opens at nine.', audio: tone(0.2) }], { server: { holdSetup: h.holdSetup } });
  try {
    await k.voice.unlock();
    k.agent.send('Is the museum open?');
    await until(() => k.server.connections().length === 2, 10_000); // nothing came back in 8 of its seconds: the fresh connection, held
    assert.equal(k.agent.tap(), 'listening');
    await wait(50);
    h.release(1);
    await soon(async () => (await spoken(k)).some((t) => t.includes('It opens at nine.')), 5000);
    assert.equal(texts(k).filter((t) => t.includes('Is the museum open?')).length, 2, 'once to each session');
    await until(() => listens(k), 5000);
    assert.equal(opens(k), 1);
    assert.equal(setups(k), 2);
  } finally {
    h.all();
    await k.done();
  }
});

test('a tool call running at the drop, and a tap while it connects again: its answer goes nowhere, the fresh connection never having had the call, and she listens', async () => {
  const h = heldAt(1);
  const k = await liveKit([{ said: 'Let me look.', audio: tone(0.2), tool: { name: 'list', args: { path: '/trip/' } }, andThen: true }, { said: 'Two files.', audio: tone(0.2) }], { server: { holdSetup: h.holdSetup } });
  try {
    await k.voice.unlock();
    /** @type {() => void} */
    let release = () => {};
    const gate = new Promise((r) => { release = () => r(undefined); });
    let called = 0;
    const call = k.agent.koe.liveCall.bind(k.agent.koe);
    k.agent.koe.liveCall = async (/** @type {any} */ c, /** @type {string} */ w) => { called += 1; await gate; return call(c, w); };
    k.agent.send('What is in my trip folder?');
    await until(() => called === 1, 5000);
    await wait(50);
    drop(k);
    await until(() => k.server.connections().length === 2, 5000);
    assert.equal(k.agent.tap(), 'listening');
    await wait(50);
    h.release(1);
    await until(() => k.server.openCount() === 1, 5000);
    await wait(50);
    release();
    await wait(200);
    assert.equal(got(k, 'toolResponse').length, 0);
    assert.equal(setups(k), 2);
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening, 5000);
    assert.equal(opens(k), 1);
  } finally {
    h.all();
    await k.done();
  }
});

test('a session the provider moves (GoAway) connecting again, and a tap: she listens there, and a line typed after is answered there', async () => {
  const h = heldAt(1);
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2), goAway: 10 }, { said: 'It opens at nine.', audio: tone(0.2) }], { server: { holdSetup: h.holdSetup } });
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await until(() => k.server.connections().length === 2, 5000); // at the rest after her answer it moves: the new connection, held
    assert.equal(k.agent.live.listening, false);
    assert.equal(k.agent.tap(), 'listening');
    await wait(50);
    h.release(1);
    await until(() => listens(k), 5000);
    assert.equal(opens(k), 1);
    assert.equal(setups(k), 2);
    k.agent.send('Is the museum open?');
    await soon(async () => (await spoken(k)).some((t) => t.includes('It opens at nine.')), 5000);
    assert.equal(setups(k), 2);
  } finally {
    h.all();
    await k.done();
  }
});

test('Keep my music playing on, a reminder she was saying when the link dropped, and a tap while it connects again: she says it once it is back, once, no card, and listens', async () => {
  const h = heldAt(1);
  const k = await liveKit([{ said: 'The sun sets in thirty minutes.', audio: tone(3), ...ARRIVING }, { said: 'The sun sets in thirty minutes.', audio: tone(0.3) }], { pace: 1, agent: { secondMs: 1000 }, server: { holdSetup: h.holdSetup } });
  try {
    await keep(k, true);
    await k.voice.unlock();
    k.platform.streamSpeed = 1;
    const done = Promise.resolve(k.agent.wake(REMINDER)).catch(() => {});
    await until(() => k.agent.live.view.name === 'speaking', 5000);
    await wait(300);
    drop(k);
    await until(() => k.server.connections().length === 2, 5000);
    await wait(100);
    assert.equal(k.agent.tap(), 'listening');
    await wait(100);
    h.release(1);
    await until(() => texts(k).filter((t) => t.includes('Sunset in 30 minutes')).length === 2, 8000);
    await soon(async () => (await spoken(k)).filter((t) => !t.endsWith('✂')).length === 1, 8000);
    await idleAtOnce({ agent: k.agent.live });
    assert.deepEqual(await cards(k), []);
    assert.equal((await k.events(['reminder.told'])).length, 1);
    assert.equal(k.agent.live.listening, true);
    assert.equal(opens(k), 1);
    await Promise.race([done, wait(500)]);
  } finally {
    h.all();
    await k.done();
  }
});

// The floor after a tap (the user's pick, 2026-11-12, "Wait for you, briefly"): what waits goes in after the traveller's first turn, or after 2 s with no speech.
for (const after of [0, 300, 1200]) {
  test(`Keep my music playing on, a reminder in flight at the drop, a tap in the gap, and the traveller speaks ${after} ms after it is back: their turn goes in first, the reminder after and said once, no silent card`, async () => {
    const h = heldAt(1);
    const k = await liveKit([{ said: 'The sun sets in thirty minutes.', audio: tone(3), ...ARRIVING }, { heard: 'Where can we eat?', said: 'There is a diner ahead.', audio: tone(0.3) }, { said: 'The sun sets in thirty minutes.', audio: tone(0.3) }], { pace: 1, agent: { secondMs: 1000 }, server: { holdSetup: h.holdSetup } });
    try {
      await keep(k, true);
      await k.voice.unlock();
      k.platform.streamSpeed = 1;
      const done = Promise.resolve(k.agent.wake(REMINDER)).catch(() => {});
      await until(() => k.agent.live.view.name === 'speaking', 5000);
      await wait(300);
      drop(k);
      await until(() => k.server.connections().length === 2, 5000);
      await wait(100);
      assert.equal(k.agent.tap(), 'listening');
      await until(() => k.agent.live.listening, 5000);
      h.release(1);
      await until(() => k.server.openCount() === 1, 5000);
      await wait(after);
      k.platform.mic.feed(cat(quiet(0.3), await clip('where-eat'), quiet(1)), 16_000);
      await soon(async () => (await spoken(k)).filter((t) => !t.endsWith('✂')).length === 2, 8000);
      assert.deepEqual((await spoken(k)).filter((t) => !t.endsWith('✂')), ['There is a diner ahead.', 'The sun sets in thirty minutes.'], 'she answered them, then said the reminder');
      assert.deepEqual(sent(k).filter((x) => x !== 'audio'), ['start', 'end', 'text'], 'their turn went in before the reminder');
      await idleAtOnce({ agent: k.agent.live });
      assert.deepEqual(await cards(k), [], 'no silent card');
      assert.equal((await k.events(['reminder.told'])).length, 1);
      assert.equal(opens(k), 1);
      await Promise.race([done, wait(500)]);
    } finally {
      h.all();
      await k.done();
    }
  });
}

// The same floor where nothing is owed: a wake with no reminders (a recap asked aloud, a watch with none) is kept and put back at the drop, and goes in after their turn too.
for (const after of [300, 1200]) {
  test(`Keep my music playing on, a wake with no reminder being said at the drop, a tap in the gap, and the traveller speaks ${after} ms after it is back: their turn goes in first, the wake after`, async () => {
    const h = heldAt(1);
    const k = await liveKit([{ said: 'The sun sets in thirty minutes.', audio: tone(3), ...ARRIVING }, { heard: 'Where can we eat?', said: 'There is a diner ahead.', audio: tone(0.3) }, { said: 'The sun sets in thirty minutes.', audio: tone(0.3) }], { pace: 1, agent: { secondMs: 1000 }, server: { holdSetup: h.holdSetup } });
    try {
      await keep(k, true);
      await k.voice.unlock();
      k.platform.streamSpeed = 1;
      const done = Promise.resolve(k.agent.wake({ kind: 'trigger', text: 'Sunset in 30 minutes', fallbacks: [] })).catch(() => {});
      await until(() => k.agent.live.view.name === 'speaking', 5000);
      await wait(300);
      drop(k);
      await until(() => k.server.connections().length === 2, 5000);
      await wait(100);
      assert.equal(k.agent.tap(), 'listening');
      await until(() => k.agent.live.listening, 5000);
      h.release(1);
      await until(() => k.server.openCount() === 1, 5000);
      await wait(after);
      k.platform.mic.feed(cat(quiet(0.3), await clip('where-eat'), quiet(1)), 16_000);
      await soon(async () => (await spoken(k)).filter((t) => !t.endsWith('✂')).length === 2, 8000);
      assert.deepEqual((await spoken(k)).filter((t) => !t.endsWith('✂')), ['There is a diner ahead.', 'The sun sets in thirty minutes.'], 'she answered them, then said the wake');
      assert.deepEqual(sent(k).filter((x) => x !== 'audio'), ['start', 'end', 'text'], 'their turn went in before the wake');
      assert.equal(opens(k), 1);
      await Promise.race([done, wait(500)]);
    } finally {
      h.all();
      await k.done();
    }
  });
}

test('a close from elsewhere while the tap\'s microphone listens in the gap (the quiet spell\'s): closed, its microphone closed, no card', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h);
  try {
    assert.equal(k.agent.tap(), 'listening');
    const tapping = k.agent.live.tapping;
    await until(() => k.agent.live.listening, 5000);
    k.agent.live.close('quiet');
    const r = await Promise.race([tapping, wait(1000).then(() => 'pending')]);
    await wait(200);
    assert.equal(r, 'ok');
    assert.equal(k.agent.live.state, 'closed');
    assert.equal(k.platform.mic.isOpen(), false);
    assert.equal(k.agent.state.name, 'sleeping');
    assert.deepEqual(notes(k), [], 'no card: the quiet spell closed it');
  } finally {
    h.all();
    await k.done();
  }
});

test('what the traveller says after the tap, before it is back: it waits for the new connection, goes there whole and is answered', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h, [{ said: 'Sure.', audio: tone(0.2) }, { heard: 'Where can we eat?', said: 'There is a diner ahead.', audio: tone(0.2) }]);
  try {
    const words = cat(quiet(0.3), await clip('where-eat'), quiet(1));
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.listening, 5000); // the microphone is open while it connects again
    k.platform.mic.feed(words, 16_000);
    await soon(async () => k.agent.live.view.name !== 'hearing' && got(k, 'realtimeInput').length === 0 && k.platform.mic.isOpen() && (await k.events(['live.turn'])).length >= 1, 8000); // their turn ended, nothing sent yet
    h.release(1);
    await soon(async () => (await spoken(k)).some((t) => t.includes('diner')), 8000);
    const now = sent(k);
    assert.equal(now.filter((x) => x === 'start').length, 1, 'one activity start on the new connection');
    assert.equal(now.filter((x) => x === 'end').length, 1, 'one activity end');
    assert.ok(now.includes('audio'), 'what was said went to the new connection');
    assert.equal(opens(k), 1);
  } finally {
    h.all();
    await k.done();
  }
});

test('a line typed while it connects again, then a tap and then the Stop in the wait: the tap listens, the Stop ends it, as on any listening session, and the line then gets no answer', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h, [{ said: 'Sure.', audio: tone(0.2) }, { said: 'It opens at nine.', audio: tone(0.2) }]);
  try {
    k.agent.send('Is the museum open?');
    await wait(100);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.listening, 5000);
    const micBefore = micOpens(k);
    k.agent.stop();
    await wait(50);
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    h.release(1);
    await wait(1500); // the stand-in answers in milliseconds: nothing more comes
    assert.equal(k.agent.live.state, 'closed');
    assert.equal(texts(k).filter((t) => t.includes('Is the museum open?')).length, 0, 'the line never reached her');
    assert.deepEqual(await spoken(k), ['Sure.']);
    assert.equal(k.agent.state.name, 'sleeping');
    assert.equal(k.platform.mic.isOpen(), false);
  } finally {
    h.all();
    await k.done();
  }
});

test('in the wait for what she says after a call (Thinking… beside its Stop), the session drops and connects again, and a tap: it listens, there and once back, and the question goes in again after the floor it gives', async () => {
  const h = heldAt(1);
  const k = await liveKit([{ said: 'Let me look.', audio: tone(0.2), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 200, andThen: true }, { said: 'Two files.', audio: tone(0.2), delayMs: 3000 }, { said: 'Yes?', audio: tone(0.2) }], { pace: 1, server: { holdSetup: h.holdSetup } });
  try {
    await k.voice.unlock();
    k.agent.send('What is in my trip folder?');
    await until(() => got(k, 'toolResponse').length === 1, 5000);
    await soon(async () => (await spoken(k)).length === 1, 5000);
    await wait(300);
    assert.equal(k.agent.state.name, 'thinking');
    drop(k);
    await until(() => k.server.connections().length === 2, 5000);
    assert.equal(k.agent.state.name, 'thinking', 'the dock in the wait');
    const at = Date.now();
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.listening, 5000);
    assert.equal(k.agent.state.name, 'listening');
    h.release(1);
    await soon(async () => got(k, 'clientContent').length === 2, 5000); // the question, once the floor the tap gives is over (1 s here)
    assert.ok(Date.now() - at >= 900, `${Date.now() - at} ms after the tap`);
    assert.equal(k.agent.live.state, 'open');
    assert.equal(k.agent.live.listening, true);
    assert.deepEqual(mics(k), ['mic open']);
  } finally {
    h.all();
    await k.done();
  }
});

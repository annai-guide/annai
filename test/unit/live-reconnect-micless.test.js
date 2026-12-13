// Live's tap while a session with no microphone (a typed line's, a reminder's, the page back in view) connects again after a drop or a move: the tap's
// microphone opens at once, while it still connects, as on a session that drops while it listens: what is said waits for the new connection (the design
// check of 2026-12-12, micless3-design-fable.md, its route T; the Deferred entry "A tap while a session with no microphone connects again opens no
// microphone"). A tap on Shiori always means "I want to talk" (the user's pick, 2026-11-30, "Tap always talks"). On main every test here fails but three:
// a reminder's microphone stays let go (two pins) and a close from elsewhere ends the wait (a pin). Lines and places are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, tone, texts, got, soon } from './koe-live-kit.js';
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
const setups = (/** @type {any} */ k) => got(k, 'setup').map((/** @type {any} */ m) => m.setup.sessionResumption?.handle ?? 'fresh');
const couldnt = (/** @type {any} */ k) => k.notices.filter((/** @type {any} */ n) => n.title === "Koe's live voice couldn't start").length;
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
    assert.deepEqual(setups(k).length, 2, 'the session went on: no third connection');
  } finally {
    h.all();
    await k.done();
  }
});

test('a second tap in that wait stops it: closed, the retry let go, no microphone left open, and the next tap listens', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h);
  try {
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.listening, 5000);
    assert.equal(k.agent.tap(), 'stopped');
    assert.equal(k.agent.live.state, 'closed');
    assert.equal(k.agent.state.name, 'sleeping');
    await until(() => k.server.openCount() === 0, 5000);
    assert.equal(k.platform.mic.isOpen(), false);
    assert.equal(await Promise.race([k.agent.live.tapping ?? 'none', wait(1000).then(() => 'pending')]) !== 'pending', true, 'the first tap\'s wait ended');
    assert.equal(k.agent.tap(), 'listening');
    await until(() => listens(k), 5000);
    assert.equal(k.platform.mic.isOpen(), true);
    assert.equal(couldnt(k), 0);
  } finally {
    h.all();
    await k.done();
  }
});

test('the reconnect fails for good after the tap: as a session that drops for good while it listens: closed, its microphone closed, no card, and the next tap starts a session of its own', async () => {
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
    fail();
    llm.live = live;
    await until(() => k.agent.live.state === 'closed', 5000);
    const r = await Promise.race([tapping, wait(1000).then(() => 'pending')]);
    assert.equal(r, 'ok', 'the tap\'s wait ended');
    assert.equal(k.platform.mic.isOpen(), false);
    assert.deepEqual(mics(k), ['mic open', 'mic close']);
    assert.equal(k.agent.state.name, 'sleeping');
    assert.equal(couldnt(k), 0);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => listens(k), 5000);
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
    await until(() => listens(k), 5000); // back: listens() asks for her not busy, which a session connecting again is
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
    await until(() => listens(k), 5000); // back: listens() asks for her not busy, which a session connecting again is
    assert.equal(opens(k), 1);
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

test('the switch off, a reminder that comes while it connects again is said once back, once, with no microphone: only a tap\'s opens then (a pin)', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h, [{ said: 'Sure.', audio: tone(0.2) }, { said: 'The sun sets soon.', audio: tone(0.2) }]);
  try {
    const done = Promise.resolve(k.agent.wake(REMINDER)).catch(() => {});
    await wait(100);
    h.release(1);
    await soon(async () => (await spoken(k)).length === 2, 5000);
    await wait(100);
    assert.deepEqual(mics(k), []);
    assert.equal((await spoken(k)).filter((t) => t.includes('sun sets')).length, 1, 'she said it once');
    await Promise.race([done, wait(300)]);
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
    assert.equal(setups(k).length, 2, 'on the session that came back');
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
    assert.equal(setups(k).length, 2);
  } finally {
    h.all();
    await k.done();
  }
});

test('a tool call running at the drop, and a tap while it connects again: its answer goes to the connection that resumed it, and she listens', async () => {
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
    await until(() => got(k, 'toolResponse').length === 1, 5000);
    const order = k.server.received().map((/** @type {any} */ m) => Object.keys(m)[0]);
    assert.ok(order.lastIndexOf('setup') < order.indexOf('toolResponse'), 'on the connection that came back');
    assert.notEqual(setups(k)[1], 'fresh', 'resumed with its handle');
    await until(() => k.agent.live.state === 'open' && k.agent.live.listening, 5000);
    assert.equal(opens(k), 1);
  } finally {
    h.all();
    await k.done();
  }
});

test('a session the provider moves (GoAway) connecting again, and a tap: it resumes with its handle, she listens, and a line typed after is answered there', async () => {
  const h = heldAt(1);
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2), handle: 'h-2', goAway: 10 }, { said: 'It opens at nine.', audio: tone(0.2) }], { server: { holdSetup: h.holdSetup } });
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
    assert.deepEqual(setups(k), ['fresh', 'h-2']);
    k.agent.send('Is the museum open?');
    await soon(async () => (await spoken(k)).some((t) => t.includes('It opens at nine.')), 5000);
    assert.equal(setups(k).length, 2);
  } finally {
    h.all();
    await k.done();
  }
});

test('Keep my music playing on, a reminder she was saying when the link dropped, and a tap while it connects again: she says it once it is back, once, no card, and listens', async () => {
  const h = heldAt(1);
  const k = await liveKit([{ said: 'The sun sets in thirty minutes.', audio: tone(3) }, { said: 'The sun sets in thirty minutes.', audio: tone(0.3) }], { pace: 1, agent: { secondMs: 1000 }, server: { holdSetup: h.holdSetup } });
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

test('a close from elsewhere during the wait (the quiet spell\'s): the tap\'s wait ends, nothing listens, no card (a pin)', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h);
  try {
    assert.equal(k.agent.tap(), 'listening');
    const tapping = k.agent.live.tapping;
    await wait(50);
    k.agent.live.close('quiet');
    const r = await Promise.race([tapping, wait(1000).then(() => 'pending')]);
    await wait(200);
    assert.equal(r, 'ok');
    assert.equal(k.agent.live.state, 'closed');
    assert.equal(k.platform.mic.isOpen(), false);
    assert.equal(k.agent.state.name, 'sleeping');
    assert.equal(couldnt(k), 0);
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
    const order = k.server.received().map((/** @type {any} */ m) => Object.keys(m)[0]);
    const after = order.slice(order.lastIndexOf('setup') + 1);
    assert.ok(after.includes('realtimeInput'), 'what was said went to the new connection');
    assert.equal(opens(k), 1);
  } finally {
    h.all();
    await k.done();
  }
});

test('a line typed while it connects again, then two taps in the wait: the first listens, the second stops it, as on any listening session, and the line then gets no answer', async () => {
  const h = heldAt(1);
  const k = await droppedTyped(h, [{ said: 'Sure.', audio: tone(0.2) }, { said: 'It opens at nine.', audio: tone(0.2) }]);
  try {
    k.agent.send('Is the museum open?');
    await wait(100);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.listening, 5000);
    assert.equal(k.agent.tap(), 'stopped');
    await wait(50);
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

test('in the wait for what she says after a call (Thinking · tap to stop), the session drops and connects again, and a tap: it stops her and listens, there and once back', async () => {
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
    assert.equal(k.agent.tap(), 'cut');
    await until(() => k.agent.live.listening, 5000);
    assert.equal(k.agent.state.name, 'listening');
    h.release(1);
    await until(() => k.server.openCount() === 1, 5000);
    await wait(500);
    assert.equal(k.agent.live.state, 'open');
    assert.equal(k.agent.live.listening, true);
    assert.equal(k.agent.state.name, 'listening');
    assert.deepEqual(mics(k), ['mic open']);
  } finally {
    h.all();
    await k.done();
  }
});

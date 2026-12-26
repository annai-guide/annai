// K5's fix pass: the privacy and security review's findings, each from its probe (scratchpad review-koe-k5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, idleAtOnce } from './agent-kit.js';
import { liveKit, got, texts, soon, tone, say, sleep, blocks, lives } from './koe-live-kit.js';
import { startRealtimeServer } from '../fakes/realtime-server.js';
import { GATHER } from '../../src/core/agent/loop.js';
import { isPluginBug } from '../../src/core/registry.js';

const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** The page out of view, or back. @param {boolean} on */
function hidden(on) {
  if (on) /** @type {any} */ (globalThis).document = { visibilityState: 'hidden' };
  else delete (/** @type {any} */ (globalThis).document);
}
/** Voice settings that take a while, so a listen() spans a close. @param {any} k @param {number} ms */
function slowSettings(k, ms) {
  const orig = k.voice.settings.bind(k.voice);
  k.voice.settings = async () => { await wait(ms); return orig(); };
}
/**
 * Voice settings read while the session is open (listen()'s) wait until go(), so a listen() spans what the test does meanwhile; waiting() says
 * one waits. With a 60 ms read instead, a starved CPU's test was 60 ms late to close it, and the microphone opened.
 * @param {any} k
 */
function heldSettings(k) {
  const orig = k.voice.settings.bind(k.voice);
  let n = 0;
  let go = () => {};
  const gate = new Promise((r) => { go = () => r(undefined); });
  k.voice.settings = async () => {
    if (k.agent.live.state === 'open') {
      n++;
      await gate;
    }
    return orig();
  };
  return { waiting: () => n > 0, go };
}
const speak = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }] });

test("item 1 (probe K2): a typed message when no live session can open: Kokoro is woken to answer directly, at once, and a card says Koe's voice couldn't start", async () => {
  const server = await startRealtimeServer({ flavour: 'gemini', turns: [], closeWith: { code: 1011, reason: 'Internal error encountered.' } });
  const k = await agentKit([{ rules: [
    { match: 'the user wrote', reply: { delayMs: 150, ...speak('Kokoro here: tacos ahead.') } },
    { match: "Koe can't speak", reply: speak('Kokoro, directly: tacos ahead.') },
    { match: '.', reply: sleep },
  ] }], { live: { origin: server.origin }, voice: { speechIn: ['m-hear'] } }).catch(async (e) => {
    await server.stop();
    throw e;
  });
  try {
    await idleAtOnce(k);
    assert.equal(k.agent.koeState, 'live');
    k.agent.send('Where can we eat?');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.half === 'kokoro'), 3000);
    await idleAtOnce(k);
    assert.equal(k.agent.koeState, 'down');
    const said = (await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.half, e.data.text]);
    assert.ok(said.some(([half, text]) => half === 'kokoro' && /tacos ahead/.test(text)), JSON.stringify(said));
    assert.ok(k.notices.some((/** @type {any} */ n) => /Koe's live voice couldn't start/.test(n.title)), JSON.stringify(k.notices));
    assert.ok((await blocks(k)).includes('koe-down'));
  } finally {
    k.agent.hush('away');
    await server.stop();
  }
});

test('item 2 (probe O): an append note that comes while a tool call is still being worked out goes in once it is answered', async () => {
  const k = await liveKit([{ said: 'Let me look.', audio: tone(0.1), tool: { name: 'list', args: { path: '/trip/' } } }, { said: 'Noted.', audio: tone(0.1) }], { pace: 0 });
  try {
    await k.voice.unlock();
    const orig = k.agent.koe.liveCall.bind(k.agent.koe);
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((r) => { release = () => r(undefined); });
    k.agent.koe.liveCall = async (/** @type {any} */ c, /** @type {string} */ w) => { await held; return orig(c, w); };
    k.agent.send('List my trip');
    await soon(async () => (await k.events(['out.speak'])).length === 1); // the turn ended; the call is still held
    await k.agent.channel.send('kokoro', 'The trip has three days.', 'append', 'tool');
    await wait(50);
    assert.ok(!texts(k).some((t) => t.includes('three days')), 'not while the call is open');
    release();
    await until(() => texts(k).some((t) => t.includes('three days')), 3000);
  } finally {
    await k.done();
  }
});

test('item 3 (probe E2): two listen() calls in flight open one microphone, and closing the session closes it', async () => {
  const k = await liveKit([{ said: 'A long answer about the coast and its history that goes on for a while.', audio: tone(3) }, { said: 'Noted.', audio: tone(0.1) }], { pace: 1 });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me');
    await until(() => k.agent.live.view.name === 'speaking', 3000);
    slowSettings(k, 40);
    k.agent.tap(); // she stops, and it listens
    await k.agent.live.wake({ kind: 'trigger', text: 'Fuel is low' }); // a trigger opens with the microphone too
    await wait(300);
    const count = (/** @type {string} */ l) => k.platform.log.filter((/** @type {string} */ x) => x === l).length;
    assert.equal(count('mic open'), 1, JSON.stringify(k.platform.log));
    k.agent.hush('away');
    assert.equal(count('mic close'), 1, 'every microphone opened is closed');
    assert.equal(k.agent.live.listening, false);
  } finally {
    await k.done();
  }
});

test('item 3 (probe A3): a close while listen() waits opens no microphone and throws nothing; a trigger that lost its session has its reminder shown, and is not said later', async () => {
  /** @type {string[]} */
  const rejections = [];
  const onRejection = (/** @type {any} */ e) => { rejections.push(String(e?.message ?? e)); };
  process.on('unhandledRejection', onRejection);
  const k = await liveKit([{ said: 'Sunset soon.', audio: tone(0.1) }]);
  try {
    const held = heldSettings(k);
    await k.voice.unlock();
    const p = k.agent.live.open('tap', { mic: true });
    await until(() => held.waiting(), 3000); // listen() waits for the settings
    hidden(true);
    k.agent.hush('away');
    held.go();
    assert.equal(await p, true);
    await wait(120);
    hidden(false);
    assert.ok(!k.platform.log.includes('mic open'), JSON.stringify(k.platform.log));
    assert.equal(k.agent.live.listening, false);
    assert.deepEqual(rejections, []);
    // A trigger whose session closes as its microphone opens (the quiet spell, say).
    k.agent.send('x');
    await until(() => k.agent.live.state === 'open', 3000);
    await idleAtOnce(k);
    const listen = k.agent.live.listen.bind(k.agent.live);
    k.agent.live.listen = async () => { k.agent.live.close('quiet'); return listen(); };
    await k.agent.wake({ kind: 'trigger', text: 'Sunset in 30 minutes', fallbacks: [{ watch: 'sun', text: 'Sunset at 18:40' }] });
    await idleAtOnce(k);
    await until(() => k.notices.some((/** @type {any} */ n) => n.body === 'Sunset at 18:40'), 2000); // its reminder is shown
    k.agent.live.listen = listen;
    k.agent.send('y');
    await until(() => k.server.connections().length === 3, 3000);
    await idleAtOnce(k);
    assert.ok(!texts(k).some((t) => t.includes('Sunset in 30 minutes')), JSON.stringify(texts(k)));
    assert.deepEqual(rejections, []);
  } finally {
    hidden(false);
    process.off('unhandledRejection', onRejection);
    await k.done();
  }
});

test('item 4 (probe H): a tap that cuts Koe off tells the provider how much of her turn was heard (cut), for one that truncates its record there', async () => {
  const k = await liveKit([{ said: 'Bixby Bridge is a concrete arch from 1932, and one of the most photographed bridges on the coast.', audio: tone(4) }], { pace: 1 });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the bridge');
    await until(() => k.agent.live.view.name === 'speaking', 3000);
    await wait(500);
    /** @type {number[]} */
    const cuts = [];
    k.sessions.at(-1).cut = (/** @type {number} */ ms) => { cuts.push(ms); };
    assert.equal(k.agent.tap(), 'cut');
    assert.equal(cuts.length, 1);
    assert.ok(cuts[0] >= 400 && cuts[0] < 1500, String(cuts[0]));
  } finally {
    await k.done();
  }
});

test('item 5 (probe L): a server that drops every new session is given up on after three tries with no turn between them, waiting longer each time; Koe goes on without it', async () => {
  // The session's clock is the real one (secondMs 1000): the kit's quiet spell is 300 s on it, from each new session, so a starved CPU's test, that much
  // later to drop the session again, doesn't find it closed for quiet (no new session to count); on the kit's 10 ms a second it is 3 s.
  const k = await liveKit([{ said: 'Hi.', audio: tone(0.1) }], { agent: { secondMs: 1000 } });
  try {
    await k.voice.unlock();
    k.agent.send('Hello');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k, GATHER.quiet * k.agent.secondMs + 2000); // Kokoro gathers the typed line for GATHER.quiet, 1.5 s on the real second (1490 ms measured)
    for (let i = 1; i <= 3; i++) {
      const dropped = performance.now();
      k.server.close(1011, 'Internal error encountered.');
      await until(() => k.server.connections().length === i + 1, 3000);
      // Waiting longer each time: 250 ms, 500, 1000. A lower bound can't fail on a loaded host; 2 ms for a timer that fires a tick early.
      assert.ok(performance.now() - dropped >= 250 * 2 ** (i - 1) - 2, `try ${i} came after ${Math.round(performance.now() - dropped)} ms`);
      await soon(async () => k.agent.live.state === 'open' && !k.agent.live.busy);
    }
    k.server.close(1011, 'Internal error encountered.');
    await wait(2500); // past a fourth try's backoff (250 ms * 2^3 = 2 s on the real clock), were there one
    assert.equal(k.server.connections().length, 4, 'no fourth session');
    await soon(async () => (await blocks(k)).includes('live-dropped'));
    assert.notEqual(k.agent.koeState, 'live');
    assert.ok(k.llm.bench.until('m-live') > Date.now(), 'the live model rests');
  } finally {
    await k.done();
  }
});

test('item 14 (K6): a drop goes on in a fresh session (OpenAI Realtime)', async () => {
  // The session's clock is the real one (secondMs 1000), as item 5's: the kit's quiet spell is 300 s on it, from her line, so the drop comes inside
  // it; on the kit's 10 ms a second it is 3 s.
  const k = await liveKit([{ said: 'Hi.', audio: tone(0.1) }, { said: 'Still here.', audio: tone(0.1) }], { live: { type: 'openai-realtime' }, agent: { secondMs: 1000 } });
  try {
    k.agent.send('Hello');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k, GATHER.quiet * k.agent.secondMs + 2000); // Kokoro gathers the typed line for GATHER.quiet, 1.5 s on the real second (1490 ms measured)
    k.server.close(1011, 'server_error');
    await until(() => k.server.connections().length === 2, 3000);
    await soon(async () => k.agent.live.state === 'open' && !k.agent.live.busy);
    k.agent.send('Are you there?');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    assert.equal(k.agent.koeState, 'live');
    assert.deepEqual(await blocks(k), ['live-open'], 'one session, as Kokoro sees it');
  } finally {
    await k.done();
  }
});

test('item 6 (probe M): a tool call being worked out when the session drops is answered nowhere: the fresh session never had it, and gets their line again', async () => {
  const k = await liveKit([{ said: 'Looking.', audio: tone(0.1), tool: { name: 'list', args: { path: '/trip/' } } }, { said: 'Two files.', audio: tone(0.1) }], { pace: 1 });
  try {
    await k.voice.unlock();
    const orig = k.agent.koe.liveCall.bind(k.agent.koe);
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((r) => { release = () => r(undefined); });
    k.agent.koe.liveCall = async (/** @type {any} */ c, /** @type {string} */ w) => { await held; return orig(c, w); };
    k.agent.send('List my trip');
    await until(() => k.agent.live.busy && k.server.received().some((/** @type {any} */ m) => m.clientContent), 3000);
    await wait(80); // the call has come, and is held
    k.server.close(1011, 'Internal error encountered.');
    await until(() => k.server.connections().length === 2 && k.agent.live.state === 'open' && k.server.openCount() === 1, 3000);
    await wait(200);
    assert.equal(texts(k).length, 1, 'their line waits for the call of the session that is gone: one that did what they asked would be done twice');
    release();
    await soon(async () => texts(k).length === 2, 3000);
    await wait(200);
    assert.deepEqual([texts(k), got(k, 'toolResponse').length], [['[typed] List my trip', '[typed] List my trip'], 0]);
  } finally {
    await k.done();
  }
});

test('item 7 (probe C): a session closed while it opens tells Kokoro nothing: no live-closed without its live-open', async () => {
  const k = await liveKit([]);
  try {
    // The opening is held at its connection, so "while it opens" is a state the test waits for and keeps: polling for it every 2 ms missed it
    // on a loaded host (the session opened in between, and the wait ran out).
    const live = k.llm.live;
    let connecting = false;
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((r) => { release = () => r(undefined); });
    k.llm.live = async (/** @type {string} */ id, /** @type {any} */ setup, /** @type {any} */ o) => {
      connecting = true;
      await held;
      return live(id, setup, o);
    };
    k.agent.tap();
    await until(() => connecting, 3000);
    assert.equal(k.agent.live.state, 'opening');
    k.agent.hush('away');
    release();
    await idleAtOnce(k); // the held connection is made, and let go: the opening ends, and what it told Kokoro is written
    assert.equal(k.sessions.length, 1, 'the connection was made, and closed');
    assert.deepEqual(await blocks(k), []);
  } finally {
    await k.done();
  }
});

test("item 8 (probe G): a close while the user speaks keeps their half line, marked ✂, as a drop does", async () => {
  const k = await liveKit([{ heard: 'Where should we', heardFirst: true, said: 'x', audio: tone(0.1) }]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening);
    const { clip, quiet, cat } = await import('./voice-kit.js');
    const words = await clip('where-eat');
    k.platform.mic.feed(cat(quiet(0.3), words.subarray(0, Math.floor(words.length / 2))), 16_000);
    await until(() => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityStart));
    await wait(30);
    k.agent.hush('away');
    await soon(async () => (await k.events(['heard'])).length === 1);
    assert.equal((await k.events(['heard']))[0].data.text, 'Where should we✂');
  } finally {
    await k.done();
  }
});

test('item 10: a GoAway\'s move closes the old connection as it begins, not when the new one is ready, so a hush during the move waits for no close of it', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1), goAway: 10 }]);
  try {
    const live = k.llm.live;
    let moving = false;
    let asked = false;
    k.llm.live = async (/** @type {string} */ id, /** @type {any} */ setup, /** @type {any} */ o) => {
      if (k.sessions.length) {
        moving = true;
        await wait(400); // the new connection takes a while
      }
      const s = await live(id, setup, o);
      if (k.sessions.length === 1) {
        const close = s.close.bind(s);
        s.close = (/** @type {string} */ why) => { asked = true; return close(why); };
      }
      return s;
    };
    k.agent.send('Hi');
    await until(() => k.agent.live.busy && k.sessions.length === 1, 3000);
    await soon(async () => (await lives(k, 'goaway')).length === 1);
    await until(() => moving, 3000); // the move has begun
    // Asked to close before the new one is asked for, so a hush meanwhile waits for no close handshake (it timed out under a loaded host, 2026-11-08).
    const old = k.sessions[0];
    assert.ok(asked, 'the old connection was closed as the move began');
    k.agent.hush('away');
    await old.closed;
  } finally {
    await k.done();
  }
});

test('item 9 (probe I): a trigger while the page is out of view shows its reminder now, as annai does for any, and Koe says it when the page is back', async () => {
  const k = await liveKit([{ said: 'Your train leaves in twenty minutes.', audio: tone(0.1) }]);
  try {
    await k.voice.unlock();
    hidden(true);
    await k.agent.wake({ kind: 'trigger', text: 'Train in 20 minutes', fallbacks: [{ watch: 'train', text: 'Train at 10:40' }] });
    await idleAtOnce(k);
    await until(() => k.notices.some((/** @type {any} */ n) => n.body === 'Train at 10:40'), 2000);
    assert.equal(k.server.connections().length, 0);
    hidden(false);
    k.agent.shown();
    await soon(async () => (await k.events(['out.speak'])).length === 1);
  } finally {
    hidden(false);
    await k.done();
  }
});

test('"Hear Shiori tell it" after Kokoro has told something: what a live Koe passes on for it is taken up, and he tells it; the ask itself is no turn she owes at a reload', async () => {
  const { TELL_RECAP } = await import('../../src/core/after/recap.js');
  const { Transcript } = await import('../../src/core/agent/transcript.js');
  const tells = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'tell_koe', input: { text, for_user: text } }, { name: 'sleep', input: {} }] });
  const k = await liveKit([
    { said: 'One moment.', audio: tone(0.2) }, { said: 'Nepenthe is open till ten.', audio: tone(0.2) },
    { said: 'One moment.', audio: tone(0.2), tool: { name: 'tell_kokoro', args: { text: 'Tell the recap.' } } }, { said: 'We drove the coast.', audio: tone(0.2) },
  ], { kokoro: [[tells('Nepenthe is open till 10.'), tells('We drove the coast.')]] });
  try {
    await k.voice.unlock();
    k.agent.send('Is Nepenthe open?');
    await soon(async () => (await k.events(['out.speak'])).length === 2, 5000);
    await idleAtOnce(k);
    await k.agent.wake({ kind: 'recap', aloud: true, text: TELL_RECAP });
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'We drove the coast.'), 5000);
    assert.equal(k.sent['model-0'].length, 2);
    const asked = (await k.events(['recap.asked']))[0];
    for (const half of /** @type {const} */ (['koe', 'kokoro', 'one'])) {
      const x = new Transcript({ half });
      x.apply({ ...asked, seq: 1 }, { texts: {}, images: [] });
      assert.deepEqual([x.unanswered, x.messages], [false, []], half);
    }
  } finally {
    await k.done();
  }
});

test('the page comes back in a dead spot: what Kokoro told while it was out of view is shown and said by annai, not kept until their next tap', async () => {
  const k = await liveKit([{ said: 'The station is open until ten.', audio: tone(0.1) }]);
  try {
    await k.voice.unlock();
    hidden(true);
    await k.agent.channel.send('kokoro', 'Tell the user the station is open until ten.', 'append', 'tool', undefined, undefined, 'The station is open until ten.');
    await idleAtOnce(k);
    assert.deepEqual([k.server.connections().length, (await k.events(['reminder'])).length], [0, 0], 'it waits for the page');
    k.server.goDead('refused');
    hidden(false);
    k.agent.shown();
    await soon(async () => (await k.events(['reminder'])).length === 1, 5000);
    await idleAtOnce(k);
    assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text), ['The station is open until ten.'], 'once');
    k.server.goDead('works');
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await idleAtOnce({ agent: k.agent.live });
    await wait(2500); // a tap holds what is kept about 2 s: a note still there would be told by now
    assert.deepEqual(await k.events(['out.speak']), [], 'and never told again by the next session');
  } finally {
    hidden(false);
    await k.done();
  }
});

test('the page comes back, and the Stop comes as its session still connects: what Kokoro told stays for the next session, as after any Stop, and nothing is shown', async () => {
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  const k = await liveKit([{ said: 'The station is open until ten.', audio: tone(0.1) }], { server: { holdSetup: (n) => (n === 0 ? held : undefined) } });
  try {
    await k.voice.unlock();
    hidden(true);
    await k.agent.channel.send('kokoro', 'Tell the user the station is open until ten.', 'append', 'tool', undefined, undefined, 'The station is open until ten.');
    await idleAtOnce(k);
    hidden(false);
    k.agent.shown();
    await soon(async () => k.server.connections().length === 1, 5000);
    k.agent.stop();
    release();
    await wait(200);
    assert.deepEqual(await k.events(['reminder']), []);
    k.agent.tap();
    await soon(async () => (await k.events(['out.speak'])).length === 1, 5000);
  } finally {
    release();
    hidden(false);
    await k.done();
  }
});

test("item 11 (consent): a session a trigger opened listens after it speaks only for the answer window (Settings → Voice's \"Listen for an answer\"), not the quiet spell; once the user taps (or types, or she answers what she heard), the spell holds", async () => {
  const { updateAppSettings } = await import('../../src/core/settings.js');
  const k = await liveKit([{ said: 'The sun sets in half an hour.', audio: tone(0.1) }, { heard: 'thanks', said: 'You are welcome.', audio: tone(0.1) }]);
  try {
    await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 300 } });
    k.agent.live.answerSeconds = 2; // 3 s and 20 ms here
    await k.voice.unlock();
    // Whether it listens is read as her line is written, not when the test looks: the answer window is 20 ms here, and a look from the test
    // can come after it on a slow machine.
    /** @type {boolean | null} */
    let listensAfter = null;
    k.agent.on('event', (/** @type {any} */ e) => { if (e.type === 'out.speak' && listensAfter === null) listensAfter = k.agent.live.listening; });
    await k.agent.wake({ kind: 'trigger', text: 'Sunset in 30 minutes' });
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    assert.ok(listensAfter, 'it listens after');
    await until(() => k.agent.live.state === 'closed', 1000); // the answer window, not the 3 s spell
    // Tapped open, the spell holds, a trigger after it changing nothing.
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await k.agent.wake({ kind: 'trigger', text: 'Fuel is low' });
    await wait(400);
    assert.equal(k.agent.live.state, 'open');
  } finally {
    await k.done();
  }
});

test("item 11b: a trigger's first words come later than the answer window: the session waits for them, she says it, and only then does the window run", async () => {
  const { updateAppSettings } = await import('../../src/core/settings.js');
  // The answer takes 400 ms to begin; the window is 20 ms here ("Listen for an answer" at 2 s), and a slow network or model is longer.
  const k = await liveKit([{ said: 'The sun sets in half an hour.', audio: tone(0.1), delayMs: 400 }]);
  try {
    await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 300 } });
    k.agent.live.answerSeconds = 2;
    await k.voice.unlock();
    await k.agent.wake({ kind: 'trigger', text: 'Sunset in 30 minutes' });
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    assert.equal((await k.events(['out.speak']))[0].data.text, 'The sun sets in half an hour.');
    // Said, the window runs as before: it closes for the quiet, not for what it was waiting for.
    await until(() => k.agent.live.state === 'closed', 1500);
    await soon(async () => (await lives(k, 'closed')).length === 1);
    assert.equal((await lives(k, 'closed'))[0].data.why, 'quiet');
  } finally {
    await k.done();
  }
});

test("item 11c: a trigger a session never answers is waited for only as long as the watchdog allows: asked again, replaced once, then the session is let go", async () => {
  const { updateAppSettings } = await import('../../src/core/settings.js');
  const k = await liveKit([{ silent: true }]);
  try {
    await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 300 } });
    k.agent.live.answerSeconds = 2;
    await k.voice.unlock();
    await k.agent.wake({ kind: 'trigger', text: 'Sunset in 30 minutes' });
    await until(() => k.agent.live.state === 'open', 5000);
    await until(() => k.agent.live.state === 'closed', 10_000); // two rounds of 8 s at 125 ms a second, and a connection between
    // The answer window (20 ms) never closed it: the watchdog spoke first and the silent connection was replaced; it spoke again, and the
    // session was let go (dropped), not for quiet.
    await soon(async () => (await lives(k, 'closed')).length === 2);
    const trail = (await k.events(['error', 'live.session'])).map((e) => (e.type === 'error' ? `error:${e.data.kind}` : `${e.data.state}${e.data.state === 'closed' ? `:${e.data.why}` : ''}`)).filter((x) => /silent|closed/.test(x));
    assert.deepEqual(trail, ['error:live-silent', 'closed:silent', 'error:live-silent', 'closed:dropped']);
    assert.deepEqual(await k.events(['out.speak']), []);
  } finally {
    await k.done();
  }
});

test('item 12 (probe B3): a tap that first unlocks sound on a session already open gives Koe her voice', async () => {
  // Voice on, sound not unlocked yet: a typed message opens a session (since 2026-10-22 voice off types through Classic, so the
  // session is opened with voice on, its first words unheard until a tap unlocks sound).
  const k = await liveKit([{ said: 'First.', audio: tone(0.2) }, { heard: 'where to eat', said: 'Tacos ahead.', audio: tone(0.2) }]);
  try {
    k.agent.send('Hello');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    assert.equal(k.voice.unlocked, false);
    k.platform.player.unlock = async () => { await wait(80); return true; }; // an unlock slower than the microphone
    k.agent.tap(); // the first unlock, then the microphone
    await until(() => k.agent.live.listening, 3000);
    await until(() => k.voice.unlocked); // done long before a real sentence and its pause
    await say(k, 'where-eat');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    assert.equal((await k.events(['out.speak']))[1].data.voice, true);
  } finally {
    await k.done();
  }
});

test("item 13: the quiet spell doesn't run out while Kokoro works on Koe's question: its answer is said in the same session", async () => {
  const k = await liveKit([
    { heard: 'Is Nepenthe open?', said: "I'm checking.", audio: tone(0.1), tool: { name: 'tell_kokoro', args: { text: 'Is Nepenthe open now?' } } },
    { said: "It's open until ten tonight.", audio: tone(0.1) },
  ], {
    // The quiet spell is 1 s here (100 s at the kit's 10 ms a second): longer than the user's 0.3 s before speaking, with room for an event-loop
    // stall of a loaded host (up to 400 ms), which the default's 300 ms (30 s) wasn't. It runs out first at about 1 s, while Koe's own answer
    // (held 1.2 s after the user's turn ends, half-duplex) is still pending, which re-arms it; then at about 2.2 s, when that answer has been
    // said and only Kokoro's work is left. Kokoro's 3.5 s outlasts that by 1.3 s, so it is `asked()` that holds the session: with `asked()` removed
    // the test fails for any delay from about 2.5 s (with 2 s, Koe's answer alone held it, and the test passed); the rest of the 1.3 s is for
    // the 2.2 s quiet check slipping on a loaded host.
    voice: { closeAfterSeconds: 100 },
    kokoro: [{ rules: [{ match: 'Koe (asks|notes)', reply: { delayMs: 3_500, toolCalls: [{ name: 'tell_koe', input: { text: 'Open until 22:00 (nepenthe.com).' } }, { name: 'sleep', input: {} }] } }, { match: '.', reply: sleep }] }],
  });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening);
    await say(k, 'where-eat');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    assert.equal(k.server.connections().length, 1, 'one session');
    assert.deepEqual(await blocks(k), ['live-open']);
  } finally {
    await k.done();
  }
});

test("item 14 (K6): a kept clip of what was said live is at the session's own rate (OpenAI's μ-law: 8 kHz), not a 16 kHz guess", async () => {
  const k = await liveKit([{ heard: 'Where should we eat?', said: 'Tacos.', audio: tone(0.2) }], {
    live: { type: 'openai-realtime' }, voice: { keepClips: true, encoder: { makes: ['ogg'] }, plays: ['ogg', 'mp3', 'wav'] },
  });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening);
    await say(k, 'where-eat');
    await soon(async () => (await k.events(['heard'])).length === 1);
    const [heard] = await k.events(['heard']);
    const { blobBytes } = await import('../../src/core/reach.js');
    const clip = new TextDecoder().decode(/** @type {Uint8Array} */ (await blobBytes(k.store, heard.scope, heard.data.clip)));
    assert.match(clip, /^ogg<\d+@8000>$/, clip);
  } finally {
    await k.done();
  }
});

// A tool call of hers that lands while what was heard is being written, after the Stop closed the session: it runs nothing (Kokoro's lookup would show the sign again) and
// answers nothing (what it would do to the state of the session is not for the next one).
test('a live tool call that waits for what was heard to be written, closed by the Stop meanwhile, calls nothing and answers nothing', async () => {
  const k = await liveKit([{ heard: 'Is Nepenthe open?', said: "I'm checking.", audio: tone(0.1), tool: { name: 'list', args: { path: '/trip/' } } }, { said: 'Noted.', audio: tone(0.1) }], { pace: 0 });
  try {
    await k.voice.unlock();
    const orig = k.agent.koe.liveCall.bind(k.agent.koe);
    let calls = 0;
    k.agent.koe.liveCall = async (/** @type {any} */ c, /** @type {string} */ w) => { calls++; return orig(c, w); };
    const write = k.agent.koe.log.bind(k.agent.koe);
    /** @type {() => void} */
    let release = () => {};
    const gate = new Promise((r) => { release = () => r(undefined); });
    let writing = false;
    k.agent.koe.log = async (/** @type {any} */ ev, /** @type {any} */ o) => {
      if (ev.type === 'heard') { writing = true; await gate; }
      return write(ev, o);
    };
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => writing, 5000); // her call waits for the heard line to be written
    await wait(100);
    k.agent.stop();
    release();
    await k.agent.live.idle(); // the gated write is over and her call has ended (a tool in flight keeps her busy)
    assert.equal(calls, 0, 'no tool ran for a session the Stop had closed');
    assert.equal(answers(k).length, 0, 'and nothing was answered to it');
  } finally {
    await k.done();
  }
});

/** The tool answers the stand-in got, and how many sessions were set up. @param {any} k */
const answers = (k) => got(k, 'toolResponse').flatMap((/** @type {any} */ m) => m.toolResponse.functionResponses);
/** A line typed into the open session, and waited for at the stand-in: it arrives after anything the session was sent before it (one socket, in order). @param {any} k @param {string} [line] a second marker in one test needs a line of its own */
async function marker(k, line = 'Thanks, that is all.') {
  k.agent.send(line);
  await soon(async () => texts(k).some((t) => t.includes(line)), 5000);
}
const setups = (/** @type {any} */ k) => got(k, 'setup').length;
const SLOW_TURNS = [{ heard: 'Is Nepenthe open?', said: "I'm checking.", audio: tone(0.1), tool: { name: 'slow_probe', args: {} } }, { said: 'Noted.', audio: tone(0.1) }];
/** A tool among Koe's live ones that runs until the test lets it go, and keeps its signal. @param {any} k */
function slowTool(k) {
  const s = { /** @type {AbortSignal | null} */ signal: null, release: () => {} };
  const gate = new Promise((r) => { s.release = () => r(undefined); });
  const orig = k.agent.koe.liveTools.bind(k.agent.koe);
  const mine = { name: 'slow_probe', description: 'Looks something up.', input: { type: 'object' }, run: async (/** @type {any} */ _i, /** @type {any} */ call) => { s.signal = call.signal; await gate; return 'open until nine'; } };
  k.agent.koe.liveTools = async () => [...(await orig()), mine];
  return s;
}

// Her tool call in flight is ended by what the traveller does to her work: the Stop, Start fresh and Erase say "Stopped by the user." ("only Stop ends her work", the user, 2026-12-16),
// opening another conversation leaves the call cut (CUT: it may have finished). The signal's reason is an AbortError (an answer, not a crash of a plugin's tool: isPluginBug).
for (const [what, close, words] of /** @type {[string, (k: any) => void, string][]} */ ([
  ['the Stop', (k) => k.agent.stop(), 'Stopped by the user.'],
  ['Start fresh', (k) => k.agent.live.close('fresh', { forget: true }), 'Stopped by the user.'],
  ['Erase', (k) => k.agent.live.close('erase', { forget: true }), 'Stopped by the user.'],
  ['another conversation opening', (k) => k.agent.live.close('switch', { forget: true }), 'Cut off: another conversation was opened while this ran. It may have finished: check before you do it again.'],
])) {
  test(`${what} while her live tool call runs aborts it, and its result says ${words.startsWith('Stopped') ? 'the user stopped it' : 'it was cut'}; nothing is answered to the closed session`, async (t) => {
    const k = await liveKit(SLOW_TURNS, { pace: 0 });
    const tool = slowTool(k);
    try {
      await k.voice.unlock();
      k.agent.tap();
      await until(() => k.agent.live.listening, 3000);
      await say(k, 'where-eat');
      await soon(async () => tool.signal !== null, 5000);
      close(k);
      await soon(async () => (await k.events(['tool.result'])).some((/** @type {any} */ e) => e.data.name === 'slow_probe'), 5000);
      const results = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'slow_probe').map((/** @type {any} */ e) => e.data.content);
      assert.equal(tool.signal?.aborted, true, 'the running tool was told to stop');
      assert.ok(tool.signal?.reason instanceof Error && !isPluginBug(tool.signal.reason), `its reason is an error that is no plugin's crash: ${tool.signal?.reason}`);
      assert.deepEqual(results, [words]);
      assert.equal(answers(k).length, 0, 'nothing is answered to a session the traveller closed');
      // The next tap opens a session, and the call, ending after it opened, answers nothing into it.
      k.agent.tap();
      await soon(async () => k.agent.live.state === 'open' && k.server.connections().length === 2, 5000);
      assert.equal(setups(k), 2);
      tool.release();
      await k.agent.live.idle(); // the tool's own run ends now, into nothing: her call returned at the close and its result is written
      await marker(k);
      // A consistency check only: her call returned at the close, so nothing could answer. The guard on a call whose own return comes late (live.js #tool, `s !== this.#s`) is pinned by the next test.
      assert.equal(answers(k).length, 0, 'nothing is answered into the new session by the tool that ended after it opened (the late return itself is pinned by the next test)');
    } finally {
      tool.release();
      await k.done();
    }
  });
}

// A call whose return comes late, after the Stop's close and a new session's whole life (its own turn, the page out of view, another session): the session it was
// made for is gone, so it answers nothing into the one that is up now (#tool's guard on the session).
test('her live tool call whose return comes after the Stop, a new session and another after the page was away answers nothing into the last one', async () => {
  const k = await liveKit([...SLOW_TURNS.slice(0, 1), { said: 'Noted.', audio: tone(0.1) }], { pace: 0 });
  const tool = slowTool(k);
  try {
    await k.voice.unlock();
    const orig = k.agent.koe.liveCall.bind(k.agent.koe);
    /** @type {() => void} */
    let release = () => {};
    const gate = new Promise((r) => { release = () => r(undefined); });
    k.agent.koe.liveCall = async (/** @type {any[]} */ ...a) => { const out = await orig(...a); await gate; return out; }; // the call's return waits, its result is written
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => tool.signal !== null, 5000);
    k.agent.stop();
    await soon(async () => (await k.events(['tool.result'])).some((/** @type {any} */ e) => e.data.name === 'slow_probe'), 5000);
    // The next session has a turn of its own; the page goes out of view and back, and a tap opens another.
    k.agent.tap();
    await soon(async () => k.agent.live.state === 'open' && k.server.connections().length === 2, 5000);
    await marker(k, 'Thanks for the table.');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Noted.'), 5000); // its own turn's line, not the first session's "I'm checking."
    hidden(true);
    k.agent.hush('away');
    await until(() => k.agent.live.state === 'closed', 3000);
    hidden(false);
    k.agent.shown();
    k.agent.tap();
    await soon(async () => k.agent.live.state === 'open' && k.server.connections().length === 3, 5000);
    assert.equal(setups(k), 3);
    release();
    await k.agent.live.idle();
    await wait(200);
    assert.notEqual(k.agent.live.view.name, 'thinking', 'nothing she would say after it is due there');
    await marker(k, 'And that is all.'); // arrives after anything the session was sent before it
    assert.equal(answers(k).length, 0, 'the call that returned late answered nothing');
  } finally {
    hidden(false);
    tool.release();
    await k.done();
  }
});

// Her live call's words come from its abort reason alone: a Classic turn of Koe stopped earlier leaves its flag (#userStop) set until the next Classic turn, and a switch that cuts
// a live call later is a cut ("check before you do it again"), not "Stopped by the user."
test("the live session closed for another conversation (a switch close, as an open makes it) while her live tool call runs, after a Classic turn of Koe was stopped earlier: the result says it was cut, not stopped", async () => {
  const k = await liveKit(SLOW_TURNS, { pace: 0 });
  const tool = slowTool(k);
  try {
    await k.voice.unlock();
    k.agent.koe.interrupt(); // the traveller's Stop of an earlier Classic turn of Koe: #userStop stays set
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => tool.signal !== null, 5000);
    k.agent.live.close('switch', { forget: true });
    await soon(async () => (await k.events(['tool.result'])).some((/** @type {any} */ e) => e.data.name === 'slow_probe'), 5000);
    assert.deepEqual((await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'slow_probe').map((/** @type {any} */ e) => e.data.content),
      ['Cut off: another conversation was opened while this ran. It may have finished: check before you do it again.']);
  } finally {
    tool.release();
    await k.done();
  }
});

// A close that keeps her call (the page out of view) leaves the session closed with the call still running: the traveller's Stop then ends it, as it does in an open session, and the next
// session starts with no call left open in it.
test('the Stop while her live tool call runs on a session the page out of view closed: the call is stopped ("Stopped by the user."), and the next tap starts a new session with nothing answered into it', async () => {
  const k = await liveKit(SLOW_TURNS, { pace: 0 });
  const tool = slowTool(k);
  try {
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => tool.signal !== null, 5000);
    hidden(true);
    k.agent.hush('away');
    await until(() => k.agent.live.state === 'closed', 3000);
    assert.equal(tool.signal?.aborted, false, 'a page out of view ends no call');
    hidden(false);
    k.agent.shown();
    k.agent.stop(); // the session is closed, her call runs on
    await soon(async () => (await k.events(['tool.result'])).some((/** @type {any} */ e) => e.data.name === 'slow_probe'), 5000);
    assert.equal(tool.signal?.aborted, true, 'the Stop told the running tool to stop');
    assert.deepEqual((await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'slow_probe').map((/** @type {any} */ e) => e.data.content), ['Stopped by the user.']);
    k.agent.tap();
    await soon(async () => k.agent.live.state === 'open' && k.server.connections().length === 2, 5000);
    assert.equal(setups(k), 2, 'a new session after the tap');
    tool.release();
    await k.agent.live.idle(); // the tool's own run ends now, into nothing: her call returned at the close and its result is written (a call whose own return comes late is pinned by its own test)
    await marker(k);
    assert.equal(answers(k).length, 0, 'the call answered nothing into the new session');
  } finally {
    hidden(false);
    tool.release();
    await k.done();
  }
});

// The page out of view during her tool call lets the call run out (no Stop), answering nobody: a tap before it ends opens a fresh session, which never had it.
test('the page goes out of view during her live tool call and a tap opens a session before the call ends: the call is not aborted, and is answered nowhere', async () => {
  const k = await liveKit(SLOW_TURNS, { pace: 0 });
  const tool = slowTool(k);
  try {
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => tool.signal !== null, 5000);
    hidden(true);
    k.agent.hush('away');
    await wait(50);
    hidden(false);
    k.agent.shown();
    k.agent.tap();
    await soon(async () => k.agent.live.state === 'open' && k.server.connections().length === 2, 5000);
    assert.equal(setups(k), 2);
    assert.equal(tool.signal?.aborted, false, 'a page out of view ends no call');
    tool.release();
    await k.agent.live.idle();
    await wait(200);
    assert.equal(answers(k).length, 0);
    assert.notEqual(k.agent.live.view.name, 'thinking', 'nothing she would say after it is due in the session that is up');
  } finally {
    hidden(false);
    tool.release();
    await k.done();
  }
});

test('"Hear Shiori tell it" after a Stop of Kokoro\'s work: what a live Koe passes on for it is taken up, as after a line of theirs', async () => {
  const { TELL_RECAP } = await import('../../src/core/after/recap.js');
  const { STOP_HELD } = await import('../../src/core/agent/halves.js');
  const tells = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'tell_koe', input: { text, for_user: text } }, { name: 'sleep', input: {} }] });
  const k = await liveKit([
    { said: 'One moment.', audio: tone(0.2) },
    { said: 'One moment.', audio: tone(0.2), tool: { name: 'tell_kokoro', args: { text: 'Tell the recap.' } } }, { said: 'We drove the coast.', audio: tone(0.2) },
  ], { kokoro: [[{ delayMs: 4000, ...tells('Nepenthe is open till 10.') }, tells('We drove the coast.')]] });
  const passed = async () => (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'tell_kokoro').map((/** @type {any} */ e) => e.data.content);
  try {
    await k.voice.unlock();
    k.agent.send('Is Nepenthe open?');
    await soon(async () => (k.sent['model-0'] ?? []).length === 1, 5000);
    k.agent.stopKokoro();
    await idleAtOnce(k);
    await k.agent.wake({ kind: 'recap', aloud: true, text: TELL_RECAP });
    await soon(async () => (await passed()).length === 1, 5000);
    assert.notEqual((await passed())[0], STOP_HELD);
    await soon(async () => k.sent['model-0'].length === 2, 5000);
    await idleAtOnce(k);
  } finally {
    await k.done();
  }
});

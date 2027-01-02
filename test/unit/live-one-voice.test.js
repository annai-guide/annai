// Never two voices at once: annai's own card question and a voice's Test have a live Koe who is talking give way first, and her goodbye, which ends the session,
// waits until annai is done (Halves.makeWay, LiveKoe.closeSoon); a tap, something urgent, or a line of theirs while it waits or sounds (LiveKoe.tap, #now, send).
// The pieces and Say it are in halves-pieces.test.js. On the stand-in realtime servers; made-up places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standInPage } from './page-kit.js';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone, say, lives, got } from './koe-live-kit.js';
import { clip, quiet, cat, hum } from './voice-kit.js';
import { textsIn, wait, shown } from './live-flight-kit.js';
import { spokenNo } from '../../src/core/agent/spoken-yes.js';
import { updateAppSettings } from '../../src/core/settings.js';

standInPage('#/voice');
const { renderVoice } = await import('../../src/ui/screens/voice.js');
const { speechTestPanel } = await import('../../src/ui/speech-check.js');

const LIGHTHOUSE = 'The lighthouse on the point was built in eighteen seventy, and its keeper lived there with his family for forty years.';
const FOR_USER = 'The diner closes at three today.';
const QUESTION = 'Carry on in Otterburn?';
const ALREADY = { tool: { name: 'already_told', args: {} } };
const TYPES = /** @type {const} */ (['gemini-live', 'openai-realtime']);

/** Each clip of annai's own voice, and whether hers was sounding as it began. @param {any} k @returns {[string, boolean][]} */
const overHers = (k) => {
  /** @type {[string, boolean][]} */
  const clips = [];
  const { play } = k.platform.player;
  k.platform.player.play = (/** @type {any} */ clip, /** @type {any} */ o) => {
    clips.push([new TextDecoder().decode(clip.data), k.platform.streams.some((/** @type {any} */ s) => s.playedMs === null)]);
    return play(clip, o);
  };
  return clips;
};
/** annai's card, its question said aloud; what came of it. @param {any} k @returns {Promise<any>} */
const asks = (k) => k.agent.confirm({ id: 'c-1', wake: 'w-1' }, { question: QUESTION, options: ['Open', 'Not now'], no: (/** @type {string} */ heard) => (spokenNo(heard) ? 'Not now' : null) });
/** Kokoro has read their line and has nothing to do: a line still waiting for him would answer the card (Agent.confirm). A little of her sound has played by then. @param {any} k */
const kokoroDone = async (k) => {
  await soon(async () => (await k.events(['turn.end'])).length > 0, 5000);
  await wait(200);
};
/** A tap on Settings → Voice's "Test the voice", the screen drawn. @param {any} k */
const tests = async (k) => {
  const screen = /** @type {any} */ (await renderVoice({ ws: k.ws, store: k.store, llm: k.llm, voice: k.voice, agent: k.agent }));
  const button = screen.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Test the voice');
  return button.tap();
};
/** A tap on "Play a sample", a voice model's Test in Settings → Models and on its provider's screen (one panel). @param {any} k */
const samples = async (k) => {
  const panel = /** @type {any} */ (speechTestPanel({ ws: k.ws, store: k.store, voice: k.voice, agent: k.agent }, /** @type {any} */ ({ id: 'm-say' }), 'out', undefined));
  return panel.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Play a sample').tap();
};
/** What annai says over her: what it is called, how it comes, its clip, and what the session is told. @type {[string, (k: any) => unknown, string, RegExp][]} */
const LINES = [
  ["annai's card question", asks, `m-say:${QUESTION}`, /annai is asking the user this itself, on its own card with buttons: \\?"Carry on in Otterburn\?/],
  ["the voice's Test", tests, 'm-say:Hello!', /The user is trying out a voice in Settings/],
  ["a voice model's Test", samples, 'm-say:Hello! This is how I sound when I talk to you.', /The user is trying out a voice in Settings/],
];
const TOLD = /annai is asking the user|trying out a voice in Settings/;

for (const [what, comes, clip, told] of LINES) {
  for (const type of TYPES) {
    test(`${what} while she talks (${type}): her voice stops before annai's begins, the session is told once, and a note of Kokoro's that waited is said after it`, async () => {
      const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(6) }, ...(type === 'openai-realtime' ? [ALREADY] : []), { said: FOR_USER, audio: tone(0.3) }],
        { pace: 1, server: { onText: { match: TOLD, turn: ALREADY } }, live: { type }, voice: { playMs: 200 } });
      try {
        k.platform.streamSpeed = 1;
        await k.voice.unlock();
        k.agent.send('Tell me about the lighthouse');
        await until(() => k.agent.live.view.name === 'speaking');
        await k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'append', 'tool', undefined, undefined, FOR_USER);
        await kokoroDone(k);
        const clips = overHers(k);
        const at = Date.now();
        void comes(k);
        await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === FOR_USER), 10_000);
        assert.ok(Date.now() - at < 3000, `the note was said ${Date.now() - at} ms after, her cut reply having had 5.6 s to go`);
        await k.voice.speaker.quiet();
        assert.equal(clips[0][0], clip);
        assert.ok(clips.every(([, hers]) => !hers), 'annai speaks with her voice silent');
        assert.equal(textsIn(k).filter((x) => told.test(x)).length, 1, 'told once');
        const said = (await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.text.endsWith('✂'), Boolean(e.data.voice)]);
        assert.deepEqual(said, [[true, true], [false, true]], 'her line up to where it was cut, and the note, aloud');
        assert.equal(k.sessions.length, 1);
      } finally {
        await k.done();
      }
    });
  }

  test(`${what} with a live session open and she silent: it is said, and the session is told nothing for it`, async () => {
    const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }]);
    try {
      await k.voice.unlock();
      k.agent.send('Hi');
      await soon(async () => (await k.events(['out.speak'])).length === 1);
      await idleAtOnce(k);
      const clips = overHers(k);
      void comes(k);
      await until(() => clips.length > 0);
      await k.voice.speaker.quiet();
      await wait(100);
      assert.equal(clips[0][0], clip);
      assert.deepEqual(textsIn(k).filter((x) => TOLD.test(x)), []);
      assert.equal(k.agent.live.state, 'open');
    } finally {
      await k.done();
    }
  });
}

test("annai's card question cuts her, and their spoken no after it is heard and declines the card", async () => {
  const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(6) }, { heard: 'No thanks.', said: 'All right.', audio: tone(0.1) }], { pace: 1, server: { onText: { match: TOLD, turn: ALREADY } }, voice: { playMs: 200 } });
  try {
    k.platform.streamSpeed = 1;
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking', 5000);
    await kokoroDone(k);
    const clips = overHers(k);
    const answer = asks(k);
    await until(() => clips.length === 1);
    await k.voice.speaker.quiet();
    await until(() => k.agent.live.view.name === 'listening', 5000);
    await say(k, 'where-eat'); // any speech: the stand-in hears its next turn's words
    assert.deepEqual(await answer, { chosen: 'Not now', how: 'voice' });
    assert.deepEqual(clips, [[`m-say:${QUESTION}`, false]]);
  } finally {
    await k.done();
  }
});

// They type "good night" while annai says a piece: her goodbye ends the session (her sleep).
const PIECE = 'Coming up is Kestrel Bridge, the long white arch over the gorge.';
const NIGHT = { said: 'Good night.', audio: tone(0.3), tool: { name: 'sleep', args: {} } };
/**
 * annai says a piece, and her goodbye has come and waits, her sleep with it. @param {any} [o] liveKit's
 * @param {(k: any) => void} [first] before annai begins @param {any[]} [more] her turns after it
 */
async function goodbye(o = {}, first = () => {}, more = []) {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, NIGHT, ...more], { voice: { playMs: 1500, ...o.voice } });
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    k.platform.streamSpeed = 1;
    first(k);
    const said = k.voice.say(PIECE);
    k.agent.send('Good night');
    await until(() => got(k, 'toolResponse').length > 0, 5000); // her own call to sleep is answered (Kokoro's `sleep` is in the log too)
    await wait(100);
    assert.equal(k.platform.streams.length, 1, 'her goodbye waits: only her first line has sounded');
    assert.equal(k.agent.live.state, 'open');
    return { k, said };
  } catch (e) {
    await k.done(); // else the open socket keeps the run from ending
    throw e;
  }
}
/**
 * As goodbye(), but a note of Kokoro's opened the session and nothing of theirs is in it, so a note opens a microphone there: she has said it, the microphone
 * on, and her good night answers a wake of annai's. @param {any[]} turns hers after hello @param {{ piece?: boolean, playMs?: number }} [o] piece: annai begins one first
 */
async function noteGoodbye(turns, { piece = false, playMs = 1500 } = {}) {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, ...turns], { voice: { playMs } });
  try {
    await k.voice.unlock();
    k.agent.live.answerSeconds = 1000; // such a session's quiet spell, not to run out mid-row
    await k.agent.channel.send('kokoro', 'Say hello to them.', 'append', 'tool');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    assert.equal(k.platform.mic.isOpen(), true, 'the note opened one');
    k.platform.streamSpeed = 1;
    const said = piece ? k.voice.say(PIECE) : null;
    await k.agent.wake({ kind: 'trigger', text: 'Say good night to them.' });
    await until(() => got(k, 'toolResponse').length > 0, 5000);
    await until(() => !k.platform.mic.isOpen(), 5000); // her sleep has closed it
    if (piece) assert.equal(k.platform.streams.length, 1, 'her goodbye waits: only her first line has sounded');
    assert.equal(k.agent.live.state, 'open');
    return { k, said };
  } catch (e) {
    await k.done();
    throw e;
  }
}
/** Closed by her sleep, her goodbye said whole and aloud. @param {any} k */
async function saidAndClosed(k) {
  await soon(async () => k.agent.live.state === 'closed', 5000);
  await soon(async () => (await lives(k, 'closed')).length === 1, 5000);
  const last = (await k.events(['out.speak'])).at(-1).data;
  assert.deepEqual([last.text, last.voice, last.cut], ['Good night.', true, undefined]);
  assert.equal((await lives(k, 'open')).length, 1, 'no other session was opened');
}

test('they type "good night" while annai says a piece: the piece is said whole, then her goodbye, and the session closes after it', async () => {
  const { k, said } = await goodbye();
  try {
    const r = await said;
    assert.deepEqual([r.said, r.cut], [1, null], 'the piece, whole');
    assert.equal(k.platform.streams.length, 1, 'hers not begun yet');
    await saidAndClosed(k);
    assert.equal((await lives(k, 'closed'))[0].data.why, 'sleep');
  } finally {
    await k.done();
  }
});

for (const [how, ends] of /** @type {[string, (k: any) => unknown][]} */ ([
  ["annai's piece is stopped", (k) => k.voice.speaker.stop()],
  ['the link drops meanwhile', (k) => k.server.close(1011, 'Internal error.')],
])) {
  test(`her goodbye waits behind a piece of annai's, and ${how}: it is said, and the session closes after it`, async () => {
    const { k } = await goodbye();
    try {
      ends(k);
      await saidAndClosed(k);
    } finally {
      await k.done();
    }
  });
}

test("her goodbye waits behind a piece of annai's whose voice fails: it is said, and the session closes after it", async () => {
  /** @type {(e: Error) => void} */
  let fail = () => {};
  const { k, said } = await goodbye({}, (x) => { x.platform.player.play = () => new Promise((_, r) => { fail = r; }); });
  try {
    fail(new Error('The clip broke off.'));
    k.llm.synthesize = async () => { throw new Error('no connection'); };
    assert.equal((await said).failed, 'no-voice');
    await saidAndClosed(k);
  } finally {
    await k.done();
  }
});

test("her goodbye waits behind a piece of annai's, and they tap Shiori: annai stops, the goodbye is written and not said over them, a note that waited gives them the floor, and the session is theirs until nothing more is said", async () => {
  // 300: a quiet spell of 3 s here, longer than the floor a tap gives them (1 s from when the microphone hears).
  const { k, said } = await goodbye({ voice: { closeAfterSeconds: 300 } }, () => {}, [{ said: FOR_USER, audio: tone(0.3) }]);
  try {
    await k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'append', 'tool', undefined, undefined, FOR_USER);
    await wait(100);
    assert.equal(k.agent.tap(), 'listening');
    assert.equal((await said).cut?.index, 0, 'annai stopped');
    await wait(300);
    assert.equal(k.platform.streams.length, 1, 'nothing of hers, her goodbye least of all, is said over the floor they took');
    const last = (await k.events(['out.speak'])).at(-1).data;
    assert.deepEqual([last.text, last.voice, last.cut], ['Good night.', undefined, undefined]);
    assert.deepEqual(textsIn(k).filter((x) => /diner closes early/.test(x)), [], 'the note waits for them');
    await soon(async () => k.agent.live.listening, 5000);
    await soon(async () => k.agent.live.state === 'closed', 15_000);
    await soon(async () => (await lives(k, 'closed'))[0]?.data.why === 'quiet', 5000);
    assert.equal((await k.events(['out.speak'])).at(-1).data.text, FOR_USER, 'the note, said once they had the floor');
  } finally {
    await k.done();
  }
});

test("an answer of hers that is no goodbye waits behind a piece of annai's, and they tap Shiori: annai stops, and the answer is said", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, { said: 'The museum closes at five.', audio: tone(0.3) }], { voice: { playMs: 1500 } });
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    k.platform.streamSpeed = 1;
    const said = k.voice.say(PIECE);
    k.agent.send('When does the museum close?');
    await wait(400);
    assert.equal(k.platform.streams.length, 1, 'it waits');
    k.agent.tap();
    assert.equal((await said).cut?.index, 0, 'annai stopped');
    await soon(async () => (await k.events(['out.speak'])).length === 2, 5000);
    const last = (await k.events(['out.speak'])).at(-1).data;
    assert.deepEqual([last.text, last.voice, last.cut], ['The museum closes at five.', true, undefined]);
  } finally {
    await k.done();
  }
});

// Gemini has no cancel: the call of a turn they cut still comes.
test("her words of goodbye have come, her sleep not yet, and they tap Shiori: the session stays theirs, and ends by the quiet spell", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, { ...NIGHT, audio: tone(3), gap: { at: 96_000, ms: 800 } }], { pace: 1, voice: { closeAfterSeconds: 300 } });
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    k.platform.streamSpeed = 1;
    k.agent.send('Good night');
    await until(() => k.agent.live.view.name === 'speaking', 5000);
    assert.deepEqual(got(k, 'toolResponse'), [], 'her sleep has not come');
    assert.equal(k.agent.tap(), 'cut');
    await until(() => got(k, 'toolResponse').length > 0, 5000);
    await wait(300);
    assert.equal(k.agent.live.state, 'open', 'they are about to talk');
    await soon(async () => (await lives(k, 'closed'))[0]?.data.why === 'quiet', 15_000);
  } finally {
    await k.done();
  }
});

test("her goodbye waits behind a voice of annai's that never ends: after the longest wait there is, it is written, not said, and the session closes", async () => {
  const { k } = await goodbye({}, (x) => { x.platform.player.play = () => new Promise(() => {}); });
  try {
    await soon(async () => k.agent.live.state === 'closed', 15_000); // 60 of the session's seconds, 125 ms each here: 7.5 s
    const last = (await k.events(['out.speak'])).at(-1).data;
    assert.deepEqual([last.text, last.voice, last.cut], ['Good night.', undefined, undefined]);
    assert.equal(k.platform.streams.length, 1, 'never over annai');
    await soon(async () => (await lives(k, 'closed'))[0]?.data.why === 'sleep');
  } finally {
    await k.done();
  }
});

// What can't wait has one door (LiveKoe #now): Kokoro's urgent note, and an urgent watch's trigger.
const LEAVE = 'Leave now or you miss the last boat.';
for (const [what, comes] of /** @type {[string, (k: any) => unknown][]} */ ([
  ["Kokoro's urgent note", (k) => k.agent.channel.send('kokoro', 'Tell them to leave now.', 'immediate', 'tool', undefined, undefined, LEAVE)],
  ["Kokoro's urgent note with no words for the user", (k) => k.agent.channel.send('kokoro', 'Tell them to leave now.', 'immediate', 'tool')],
  ["an urgent watch's trigger", (k) => k.agent.wake({ kind: 'trigger', urgent: true, text: 'Your watch fired: the last boat is leaving.', fallbacks: [{ watch: 'boat', text: LEAVE }] })],
])) {
  test(`her goodbye waits behind a piece of annai's, and ${what} comes: the goodbye is written, and she says it aloud right after the piece, in the session there is`, async () => {
    const { k, said } = await goodbye({}, () => {}, [{ said: LEAVE, audio: tone(0.3) }]);
    try {
      await comes(k);
      assert.equal((await said).cut, null, 'the piece, whole');
      await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === LEAVE), 10_000);
      const lines = (await k.events(['out.speak'])).slice(1).map((/** @type {any} */ e) => [e.data.text, e.data.voice]);
      assert.deepEqual(lines, [['Good night.', undefined], [LEAVE, true]]);
      assert.deepEqual(await shown(k), [], 'hers to say, no card of annai\'s in her place');
      await soon(async () => (await lives(k, 'closed'))[0]?.data.why === 'quiet', 15_000);
      assert.equal((await lives(k, 'open')).length, 1);
    } finally {
      await k.done();
    }
  });
}

test("her goodbye waits behind a piece of annai's in a session a note opened, something urgent comes, and the microphone is slow to open: no word of the goodbye is said before it", async () => {
  const { k, said } = await noteGoodbye([NIGHT, { said: LEAVE, audio: tone(0.3) }], { piece: true });
  try {
    const { open } = k.platform.mic;
    k.platform.mic.open = async (/** @type {any[]} */ ...a) => { await wait(600); return open.apply(k.platform.mic, a); };
    await k.agent.channel.send('kokoro', 'Tell them to leave now.', 'immediate', 'tool', undefined, undefined, LEAVE);
    await said;
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === LEAVE), 10_000);
    const lines = (await k.events(['out.speak'])).slice(1).map((/** @type {any} */ e) => [e.data.text, e.data.voice]);
    assert.deepEqual(lines, [['Good night.', undefined], [LEAVE, true]]);
  } finally {
    await k.done();
  }
});

test("her goodbye is being said, a note of Kokoro's waits, and his urgent one replaces it: the old one is neither said nor shown", async () => {
  const [older, newer] = ['The museum opens at nine.', 'Correction: the museum opens at ten.'];
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, { ...NIGHT, audio: tone(3) }, { said: newer, audio: tone(0.3) }, { said: older, audio: tone(0.3) }], { pace: 1, voice: { playMs: 800 } });
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    k.platform.streamSpeed = 1;
    k.agent.send('Good night');
    await until(() => got(k, 'toolResponse').length > 0, 5000);
    await k.agent.channel.send('kokoro', 'Tell them the museum opens at nine.', 'append', 'tool', undefined, undefined, older);
    await wait(100);
    await k.agent.channel.send('kokoro', 'Correct that: it opens at ten.', 'immediate', 'tool', undefined, undefined, newer);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === newer && e.data.voice), 10_000);
    await soon(async () => k.agent.live.state === 'closed', 15_000);
    assert.deepEqual((await k.events(['reminder', 'out.speak'])).filter((/** @type {any} */ e) => e.data.text === older), []);
  } finally {
    await k.done();
  }
});

// A note of Kokoro's opens a microphone for their answer in a session a note opened (LiveKoe #go), but not once that session is about to close.
for (const [when, piece, playMs] of /** @type {[string, boolean, number][]} */ ([['is being said', false, 100], ["waits behind a piece of annai's", true, 800]])) {
  test(`her goodbye ${when}, in a session a note opened, and another note comes: no microphone opens again, and annai says the note once the session has closed`, async () => {
    const { k } = await noteGoodbye([{ ...NIGHT, audio: tone(1) }], { piece, playMs });
    try {
      let opened = 0;
      const { open } = k.platform.mic;
      k.platform.mic.open = (/** @type {any[]} */ ...a) => { opened++; return open.apply(k.platform.mic, a); };
      await k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'append', 'tool', undefined, undefined, FOR_USER);
      await saidAndClosed(k);
      await soon(async () => (await shown(k)).length === 1, 5000);
      assert.deepEqual(await shown(k), [[FOR_USER, true]]);
      assert.equal(opened, 0, 'she has said good night');
    } finally {
      await k.done();
    }
  });
}

test('voice goes off while she speaks and is on again, and they tap her within that sentence: she stops and listens, and their question is answered in the same session', async () => {
  const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(6) }, { heard: 'Where can we eat?', said: 'There is a diner by the bridge.', audio: tone(0.3) }], { pace: 1 });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking', 5000);
    for (const mode of /** @type {const} */ (['off', 'on'])) {
      await updateAppSettings(k.ws, { voice: { mode } });
      await k.voice.refresh();
      await wait(100);
    }
    assert.equal(k.agent.tap(), 'cut');
    await until(() => k.agent.live.listening, 2000);
    await say(k, 'where-eat');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => /diner/.test(e.data.text)), 10_000);
    assert.equal((await lives(k, 'open')).length, 1);
  } finally {
    await k.done();
  }
});

// The other close that waits for her sentence: a drive's end turning voice off. With voice off Halves hands a live session nothing, so only voice turned on again meets it.
test("a drive's end lets her sentence end, voice is turned on again meanwhile, and an urgent note comes: she says it in a session of its own", async () => {
  const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(3) }, { said: LEAVE, audio: tone(0.3) }], { pace: 1 });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking', 5000);
    for (const mode of /** @type {const} */ (['off', 'on'])) {
      await updateAppSettings(k.ws, { voice: { mode } });
      await k.voice.refresh();
      await wait(100);
    }
    await k.agent.channel.send('kokoro', 'Tell them to leave now.', 'immediate', 'tool', undefined, undefined, LEAVE);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === LEAVE && e.data.voice), 10_000);
    assert.deepEqual(await shown(k), []);
    assert.equal((await lives(k, 'open')).length, 2);
    assert.equal((await lives(k, 'closed'))[0].data.why, 'voice off');
  } finally {
    await k.done();
  }
});

// Her goodbye is being said, and a line of theirs comes, typed or a card's button: it keeps the session, as a tap does (LiveKoe.send). One that comes before her sleep is taken is Kokoro's, who has every typed line.
const ASK = 'When does the museum close?';
const ANSWER = 'The museum closes at five.';
/** The provider has the answer to her call, so annai is done with it, its sleep included. @param {any} k */
const slept = (k) => k.server.received().some((/** @type {any} */ m) => m.toolResponse || m.item?.type === 'function_call_output');
/**
 * She has said hello, the microphone on since their tap, and they type "Good night" (spoken: say it); her sound plays in real time. A second is 250 ms: her answer has 2 s to begin (SILENT_S), and the quiet spell is 3 s, the kit's.
 * @param {any[]} turns hers after hello @param {any} [o] liveKit's @param {(k: any) => void} [first] before it goes @param {boolean} [spoken]
 */
async function night(turns, o = {}, first = () => {}, spoken = false) {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, ...turns], { pace: 1, ...o, agent: { secondMs: 250 }, voice: { closeAfterSeconds: 12, ...o.voice } });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1, 5000);
    await idleAtOnce(k);
    k.platform.streamSpeed = 1;
    first(k);
    if (spoken) await say(k, 'where-eat'); // any speech: the stand-in hears its next turn's words
    else k.agent.send('Good night');
    return k;
  } catch (e) {
    await k.done();
    throw e;
  }
}
/** Her lines said aloud. @param {any} k @returns {Promise<string[]>} */
const aloud = async (k) => (await k.events(['out.speak'])).filter((/** @type {any} */ e) => e.data.voice).map((/** @type {any} */ e) => e.data.text);
/** Her goodbye, and an answer that begins only once it is over. */
const LATE = [{ ...NIGHT, audio: tone(0.8) }, { said: ANSWER, audio: tone(0.3), delayMs: 1200 }];
for (const [what, text, sent, o, first] of /** @type {[string, string, any, any, ((k: any) => void)?][]} */ ([
  ['a line typed as her goodbye plays (gemini-live)', ASK, {}, {}],
  ['a line typed as her goodbye plays (openai-realtime)', ASK, {}, { live: { type: 'openai-realtime' }, pace: 0.1 }],
  ["a card's button tapped as her goodbye plays", 'Show me tomorrow', { chose: true }, {}],
  ["a line typed as her goodbye waits behind a piece of annai's", ASK, {}, { voice: { playMs: 600 } }, (k) => void k.voice.say(PIECE)],
])) {
  test(`${what}: the goodbye is said whole, then the line is answered in the same session; the microphone is closed as she answers`, async () => {
    const k = await night(LATE, o, first);
    try {
      await until(() => slept(k), 5000);
      assert.equal(k.platform.mic.isOpen(), false, 'they have said good night');
      k.agent.send(text, sent);
      await soon(async () => (await aloud(k)).includes(ANSWER), 10_000);
      assert.deepEqual((await aloud(k)).slice(1), ['Good night.', ANSWER]);
      assert.deepEqual([k.platform.mic.isOpen(), k.agent.live.state, (await lives(k, 'open')).length], [false, 'open', 1]);
    } finally {
      await k.done();
    }
  });
}

// In that session a note of Kokoro's opens no microphone: only their tap does (spec §10.8), a good night said aloud and answered no less.
test("good night said aloud, a typed line as her goodbye plays, her answer, then a note of Kokoro's: the microphone stays closed until they tap", async () => {
  const k = await night([{ ...LATE[0], heard: 'Good night.' }, LATE[1], { said: FOR_USER, audio: tone(0.3) }], {}, () => {}, true);
  try {
    await until(() => slept(k), 8000);
    k.agent.send(ASK);
    await soon(async () => (await aloud(k)).includes(ANSWER), 10_000);
    await k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'append', 'tool', undefined, undefined, FOR_USER);
    await soon(async () => (await aloud(k)).includes(FOR_USER), 10_000);
    assert.deepEqual([k.platform.mic.isOpen(), (await lives(k, 'open')).length], [false, 1]);
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
  } finally {
    await k.done();
  }
});

// The note opens no microphone there, but waits for annai's voice as where it does: gone in at once, her line on it waited behind that voice, and their line (or annai's next piece) cut it unsaid.
test("a talk they typed into, a note of Kokoro's while annai says a piece, and a line typed before it ends: both are said, the note once annai is done", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, { said: ANSWER, audio: tone(0.3) }], { pace: 1, agent: { secondMs: 1000 }, voice: { playMs: 2000 }, server: { onText: { match: /diner closes early/, turn: { said: FOR_USER, audio: tone(0.3) } } } });
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1, 10_000);
    await idleAtOnce(k);
    k.platform.streamSpeed = 1;
    void k.voice.say(PIECE);
    await wait(200);
    void k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'append', 'tool', undefined, undefined, FOR_USER);
    await wait(800);
    assert.equal(k.voice.speaker.speaking, true, 'annai still speaks');
    k.agent.send(ASK);
    await soon(async () => (await aloud(k)).length === 3, 15_000);
    assert.deepEqual((await aloud(k)).slice(1).sort(), [FOR_USER, ANSWER]);
    assert.deepEqual([await k.events(['reminder']), k.platform.log.includes('mic open')], [[], false]);
  } finally {
    await k.done();
  }
});

test('a line sent as her goodbye plays is answered though what it reads first outlasts the goodbye; the dock says Tap to talk, a tap opens the microphone, and the quiet spell ends the session', async () => {
  const k = await night([LATE[0], { said: ANSWER, audio: tone(0.3) }]);
  try {
    let read = () => {};
    const gate = new Promise((/** @type {(v?: any) => void} */ r) => { read = r; });
    const { llm } = k.agent.live.c;
    await until(() => slept(k), 5000);
    k.agent.live.c.llm = { live: llm.live.bind(llm), bench: llm.bench, config: async () => { await gate; return llm.config(); } };
    k.agent.send(ASK);
    await until(() => k.agent.live.view.name !== 'speaking', 5000);
    await wait(300); // a close at her goodbye's end would have come by now
    read();
    await soon(async () => (await aloud(k)).includes(ANSWER), 10_000);
    await until(() => k.agent.live.view.name === 'sleeping', 5000);
    assert.deepEqual([k.platform.mic.isOpen(), k.agent.state.label], [false, 'Tap to talk']);
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await soon(async () => (await lives(k, 'closed'))[0]?.data.why === 'quiet', 15_000);
  } finally {
    await k.done();
  }
});

// Her good night is taken as the answer to both lines: no provider says which it answers. What is left is Kokoro's road, which every typed line has.
test('a line typed before anything of her goodbye has come: the microphone and the session close at it, and Kokoro, who reads the line and the close, has the answer said', async () => {
  const tells = { toolCalls: [{ name: 'tell_koe', input: { text: 'Tell them the museum closes at five.', for_user: ANSWER } }, { name: 'sleep', input: {} }] };
  const k = await night([{ ...NIGHT, delayMs: 600 }, LATE[1]], { live: { type: 'openai-realtime' }, pace: 0.1, kokoro: [[{ toolCalls: [{ name: 'sleep', input: {} }] }, tells, { toolCalls: [{ name: 'sleep', input: {} }] }]] });
  try {
    await until(() => textsIn(k).some((x) => x.includes('Good night')), 5000);
    k.agent.send(ASK);
    await soon(async () => (await lives(k, 'closed'))[0]?.data.why === 'sleep', 5000);
    // Its microphone closed with it; Kokoro's note may have opened the next session's by the time this looks.
    assert.deepEqual(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('mic ')).slice(0, 2), ['mic open', 'mic close']);
    assert.deepEqual((await aloud(k)).slice(1), ['Good night.'], 'Koe has not answered it');
    await soon(async () => (await aloud(k)).includes(ANSWER), 10_000);
    const read = JSON.stringify(k.sent['model-0'][1].messages);
    for (const x of [ASK, '[Koe said aloud] \\"Good night.\\"', 'The live voice session closed.']) assert.ok(read.includes(x), x);
    assert.equal((await lives(k, 'open')).length, 2, 'a session of its own');
  } finally {
    await k.done();
  }
});

// Her voice begins only once annai's is done and the floor a tap gives them is over (LiveKoe #mayPlay); annai's voice cuts only what sounds (giveWay). Her answers take a real second to their first sound here, as
// a provider's do: made at once, the moments between the two voices don't show.
const FERRY_CARD = 'Leave soon for the ferry.';
const FERRY_SAID = 'Leave in ten minutes for the ferry.';
const CAFE = 'There is a cafe by the quay.';
const PARK = 'Where do we park?';
const PARK_SAID = 'The car park is behind the old mill.';
const GARDEN = { watch: 'plan:garden:near', text: 'Next is the garden.', prepared: { path: '/trip/plan/garden.json', title: 'Garden' } };
const PIER = { watch: 'plan:pier:near', text: 'Next is the pier.', prepared: { path: '/trip/plan/pier.json', title: 'Pier' } };
/** @param {any} k @param {boolean} [urgent] */
const ferry = (k, urgent = false) => void k.agent.wake({ kind: 'trigger', text: 'Leave soon: the ferry.', fallbacks: [{ watch: 'ferry', text: FERRY_CARD }], ...(urgent ? { urgent: true } : {}) });
/**
 * A talk at rest, its microphone open, or a typed one with none. before: what she does with their turns ahead of the one she answers; ferryMs: how late her
 * line on the reminder comes; route: 'car', where their words are heard over her. @param {{ mic?: boolean, playMs?: number, before?: any[], ferryMs?: number, route?: 'car' }} [o] @returns {Promise<any>}
 */
async function talk({ mic = true, playMs = 6000, before = [], ferryMs = 1000, route = undefined } = {}) {
  /** @type {any} */
  let turn;
  const made = { audio: tone(0.5), delayMs: 1000 };
  const answers = /** @type {[RegExp, any][]} */ ([[/Leave soon/, { said: FERRY_SAID, ...made, delayMs: ferryMs }], [/Where do we park/, { said: PARK_SAID, ...made }], [/annai has just said/, ALREADY]]);
  const onText = /** @type {any} */ ({ match: { test: (/** @type {string} */ s) => Boolean((turn = answers.find(([re]) => re.test(s))?.[1])) }, get turn() { return turn; } });
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, ...before, { heard: 'Where can we eat?', said: CAFE, ...made }], { pace: 1, agent: { secondMs: 1000 }, voice: { playMs }, server: { onText } });
  await k.voice.unlock();
  if (route) k.voice.route = async () => route;
  if (mic) {
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
  }
  k.agent.send('Hi');
  await soon(async () => (await aloud(k)).length === 1, 10_000);
  await idleAtOnce(k, 10_000);
  if (mic) await wait(2100); // the floor of that tap is over
  k.platform.streamSpeed = 1;
  return k;
}
/** They tap Shiori and ask something aloud about a second later. @param {any} k */
const tapAndAsk = async (k) => {
  k.agent.tap();
  await until(() => k.agent.live.listening, 5000);
  await wait(1000);
  await say(k, 'where-eat');
};
/** @param {any} k */
const heard = async (k) => (await k.events(['heard'])).map((/** @type {any} */ e) => e.data.text);
/** Sound into the microphone at the pace it is recorded, 20 ms at a time, so that time passes in their turn as it does on a phone. @param {any} k @param {...Float32Array} parts */
const speak = async (k, ...parts) => {
  const pcm = cat(...parts);
  const from = Date.now();
  for (let i = 0; i < pcm.length; i += 320) {
    const left = from + (i + 320) / 16 - Date.now();
    if (left > 0) await wait(left);
    k.platform.mic.feed(pcm.subarray(i, i + 320), 16_000);
  }
};
/** Why each of their turns ended. @param {any} k */
const ends = async (k) => (await k.events(['live.turn'])).map((/** @type {any} */ e) => e.data.end);

for (const [what, comes, words] of /** @type {[string, (k: any) => unknown, string][]} */ ([
  ['a reminder', (k) => ferry(k), FERRY_SAID],
  ['an urgent reminder', (k) => ferry(k, true), FERRY_SAID],
  ['a question they type', (k) => k.agent.send(PARK), PARK_SAID],
])) {
  test(`${what} while annai says a piece, and a second piece right behind it: what she has ready waits for both, and she says it then`, async () => {
    const k = await talk({ playMs: 3000 });
    try {
      const clips = overHers(k);
      await k.agent.remind([GARDEN], k.trip, { aloud: true });
      await wait(700); // she has answered the told text
      void comes(k);
      await wait(1600); // her answer is here
      await k.agent.remind([PIER], k.trip, { aloud: true });
      await soon(async () => (await aloud(k)).includes(words), 10_000);
      assert.deepEqual(clips.map(([, hers]) => hers), [false, false], 'never two voices at once');
      assert.deepEqual(await shown(k), [[GARDEN.text, true], [PIER.text, true]], 'nothing of hers on a silent card');
    } finally {
      await k.done();
    }
  });
}

for (const [urgent, ms] of /** @type {[boolean, number][]} */ ([[false, 2200], [true, 300]])) {
  test(`${urgent ? 'an urgent' : 'a'} reminder waits for annai's voice, ${ms > 1000 ? 'her line on it all made' : 'her line on it still to come'}, and they tap to ask something: they are heard and answered, and the reminder stands on a silent card`, async () => {
    const k = await talk();
    try {
      void k.voice.say(PIECE);
      await wait(200);
      ferry(k, urgent);
      await wait(ms);
      await tapAndAsk(k);
      await soon(async () => (await aloud(k)).includes(CAFE), 10_000);
      assert.deepEqual([await heard(k), (await aloud(k)).slice(1), await shown(k)], [['Where can we eat?'], [CAFE], [[FERRY_CARD, false]]]);
    } finally {
      await k.done();
    }
  });
}

test("a reminder waits for annai's voice, they tap and say nothing: she says it once they have had their 2 s", async () => {
  const k = await talk();
  try {
    void k.voice.say(PIECE);
    await wait(200);
    ferry(k);
    await wait(2200);
    const sounds = k.platform.streams.length;
    const tapped = Date.now();
    k.agent.tap();
    await until(() => k.platform.streams.length > sounds, 5000);
    assert.ok(Date.now() - tapped >= 1900, `she began ${Date.now() - tapped} ms after the tap`);
    await soon(async () => (await aloud(k)).includes(FERRY_SAID), 5000);
    assert.deepEqual(await shown(k), []);
  } finally {
    await k.done();
  }
});

test("in a typed talk a reminder waits for annai's voice to go in, and they tap to ask something: they are heard and answered, then she says it", async () => {
  const k = await talk({ mic: false });
  try {
    void k.voice.say(PIECE);
    await wait(200);
    ferry(k);
    await wait(500);
    await tapAndAsk(k);
    await soon(async () => (await aloud(k)).length === 3, 15_000);
    assert.deepEqual([await heard(k), (await aloud(k)).slice(1), await shown(k)], [['Where can we eat?'], [CAFE, FERRY_SAID], []]);
  } finally {
    await k.done();
  }
});

test("her answer to what they typed waits for annai's voice, and they tap to ask something else: they are heard and answered, and the first answer is written", async () => {
  const k = await talk();
  try {
    void k.voice.say(PIECE);
    await wait(200);
    k.agent.send(PARK);
    await wait(2200);
    await tapAndAsk(k);
    await soon(async () => (await aloud(k)).includes(CAFE), 10_000);
    const said = (await k.events(['out.speak'])).slice(1).map((/** @type {any} */ e) => [e.data.text, Boolean(e.data.voice)]);
    assert.deepEqual([await heard(k), said], [['Where can we eat?'], [[PARK_SAID, false], [CAFE, true]]]);
  } finally {
    await k.done();
  }
});

// Their question runs past the 2 s, with a pause in it that ends their first turn after them: the mark of what was urgent must not deafen the microphone then.
test("they tap over annai's voice, and something urgent comes before they speak: they are heard to the end and answered, and it stands on a silent card", async () => {
  const k = await talk();
  try {
    void k.voice.say(PIECE);
    await wait(500);
    k.agent.tap();
    setTimeout(() => ferry(k, true), 300);
    await speak(k, quiet(1), await clip('where-eat'), quiet(0.9), await clip('where-lunch'), quiet(1));
    await soon(async () => (await aloud(k)).includes(CAFE), 10_000);
    assert.deepEqual([await ends(k), (await aloud(k)).slice(1), await shown(k)], [['pause', 'pause'], [CAFE], [[FERRY_CARD, false]]]);
  } finally {
    await k.done();
  }
});

test("they tap over annai's voice, something urgent comes, and a sound of the room is let go before they ask: their question is heard and answered", async () => {
  const k = await talk({ before: [{ delayMs: 1000 }] }); // she lets the room's sound go, saying nothing
  try {
    void k.voice.say(PIECE);
    await wait(500);
    k.agent.tap();
    setTimeout(() => ferry(k, true), 300);
    // 0.75 s of someone else's talk 0.7 s after the tap; their question 3.6 s after the urgent one.
    await speak(k, quiet(0.7), (await clip('where-eat')).subarray(0, 12_000), quiet(2.45), await clip('where-lunch'), quiet(1));
    await soon(async () => (await aloud(k)).includes(CAFE), 10_000);
    assert.deepEqual([await ends(k), (await aloud(k)).slice(1), await shown(k)], [['pause', 'pause'], [CAFE], [[FERRY_CARD, false]]]);
  } finally {
    await k.done();
  }
});

// Their first word as the 2 s end: speech the microphone holds, not yet a turn, keeps the floor. Else her waiting answer was dropped when the turn began.
test("her answer to what they typed waits for annai's voice, and their first word comes as their 2 s end: they are heard, and the answer is written or said", async () => {
  const k = await talk();
  try {
    void k.voice.say(PIECE);
    await wait(200);
    k.agent.send(PARK);
    await wait(2200);
    const question = await clip('where-lunch'); // read before the tap: when their word comes is counted from it
    k.agent.tap();
    await speak(k, quiet(1.8), question, quiet(1));
    await soon(async () => (await aloud(k)).includes(CAFE), 10_000);
    assert.ok((await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === PARK_SAID), 'the answer that waited');
  } finally {
    await k.done();
  }
});

// Once their words are a turn the floor is over. In the car she speaks while they can be heard, and sound that never stops is a turn for 15 s: a floor as long would hold her answer to a typed line all
// that time, and the same sound's next turn would then cut it.
test("in the car, they tap over annai's voice with sound going on that doesn't stop, and type a line: her answer is said whole, soon after it", async () => {
  const k = await talk({ route: 'car' });
  try {
    void k.voice.say(PIECE);
    await wait(200);
    k.agent.tap();
    setTimeout(() => k.agent.send(PARK), 4000);
    await speak(k, quiet(0.5), hum(8)); // it ends 4.5 s after their line, which she answers within 2
    assert.deepEqual((await aloud(k)).slice(1), [PARK_SAID]);
  } finally {
    await k.done();
  }
});

// A line of hers that may begin as the 2 s end begins in that step. A look later the microphone is deaf again for what was urgent, which is not quiet, and she came a second late.
test('something urgent comes in the floor and nobody speaks: her voice begins as their 2 s end, and the dock says so', async () => {
  const k = await talk({ ferryMs: 500 }); // her line is here well before the 2 s end
  try {
    void k.voice.say(PIECE);
    await wait(200);
    /** @type {string[]} */
    const seen = [];
    k.agent.on('state', (/** @type {any} */ s) => seen.push(s.name));
    k.agent.tap();
    const atTheirEnd = new Promise((r) => { setTimeout(() => r(seen.at(-1)), 2000); }); // as long as the floor and set after it: it runs right behind it
    setTimeout(() => ferry(k, true), 800);
    await speak(k, quiet(2.5));
    assert.equal(await atTheirEnd, 'speaking');
  } finally {
    await k.done();
  }
});

// The dock in the floor: what waits behind it doesn't show, and is told to the dock where the floor begins and ends.
for (const [what, urgent, states] of /** @type {[string, boolean, string[]][]} */ ([
  ['Listening until she begins', false, ['thinking', 'listening', 'speaking']],
  ['something urgent comes whose line is still to come as the 2 s end: Thinking… from then', true, ['thinking', 'listening', 'thinking', 'speaking']],
])) {
  test(`they tap over annai's voice with a line of hers waiting (${what})`, async () => {
    const k = await talk({ ferryMs: 3500 });
    try {
      void k.voice.say(PIECE);
      await wait(200);
      k.agent.send(PARK);
      await wait(2200); // her answer is here, and waits
      const seen = [k.agent.state.name];
      k.agent.on('state', (/** @type {any} */ s) => { if (s.name !== seen.at(-1)) seen.push(s.name); });
      k.agent.tap();
      assert.deepEqual(seen, ['thinking', 'listening'], 'at once');
      if (urgent) setTimeout(() => ferry(k, true), 300);
      // Told as their 2 s end, not only when what she says comes: her line on the urgent one is over a second later.
      await until(() => seen.length > 2, 3000);
      await until(() => seen.includes('speaking'), 10_000);
      assert.deepEqual(seen.slice(0, states.length), states);
    } finally {
      await k.done();
    }
  });
}

test("her first word comes while the phone still reads the words of a piece's card: annai begins with her voice silent", async () => {
  const k = await talk({ playMs: 1000 });
  try {
    const clips = overHers(k);
    const { kokoro } = k.agent;
    const remind = kokoro.remind.bind(kokoro);
    kokoro.remind = async (/** @type {any[]} */ ...a) => { await wait(400); return remind(...a); }; // a phone slow to read its store
    k.agent.send(PARK);
    await wait(850);
    await k.agent.remind([GARDEN], k.trip, { aloud: true });
    await until(() => clips.length === 1, 5000);
    assert.equal(clips[0][1], false, 'never two voices at once');
  } finally {
    await k.done();
  }
});

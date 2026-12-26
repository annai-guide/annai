// Koe live on a link that dies with its socket up (a tunnel, a lift, Wi-Fi left behind): no close comes and nothing says so. The session's own limit (openLive: nothing at all back, where something must come) ends it, and the rest is what a
// drop does: the next session gets what she hasn't answered, as it went in. The stand-in's goDead() is that link; the session's seconds are 125 ms here (3 of them after their words' start and end, 5 for what she makes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone, say, got, lives, ARRIVING } from './koe-live-kit.js';
import { wait, textsIn, words, lines, silences, shown, tell, notesIn, SAID } from './live-flight-kit.js';
import { clip, quiet, cat } from './voice-kit.js';

const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const HELLO = { heard: 'Good morning.', said: 'Good morning.', audio: tone(0.2) };
const ASK = 'Is the museum open?';
const ANSWER = 'The museum is open until five today.';
const ANSWERED = { heard: ASK, said: ANSWER, audio: tone(0.3) };
const LOOKS = { heard: ASK, said: 'Let me check.', audio: tone(0.2), tool: { name: 'watch_list', args: {} } };
const TAP = "Koe's live voice was interrupted";
/** @param {any} k */
const ready = async (k) => (await lives(k, 'ready')).length;
/** @param {any} k */
const cards = (k) => k.notices.filter((/** @type {any} */ n) => n.title === TAP).map((/** @type {any} */ n) => n.body);
/** @param {any} k */
const heard = async (k) => (await k.events(['heard', 'heard.text'])).map((/** @type {any} */ e) => e.data.text);
/** What went into each connection of their speech, in order: 'start', ms of sound, 'end'. @param {any} k @returns {(string | number)[][]} */
const speech = (k) => {
  /** @type {any[][]} */
  const out = [];
  for (const m of k.server.received()) {
    if (m.setup) out.push([]);
    const c = out.at(-1) ?? [];
    if (m.realtimeInput?.activityStart) c.push('start');
    if (m.realtimeInput?.activityEnd) c.push('end');
    if (m.realtimeInput?.audio) {
      const ms = Buffer.from(m.realtimeInput.audio.data, 'base64').length / 32;
      if (typeof c.at(-1) === 'number') c[c.length - 1] += ms;
      else c.push(ms);
    }
  }
  return out;
};
/** @param {any[]} turns @param {(k: any) => Promise<void>} fn @param {any} [more] */
async function live(turns, fn, more = {}) {
  const k = await liveKit(turns, { pace: 1, koe: { type: [asleep, asleep, asleep] }, agent: { secondMs: 1000 }, ...more, live: { secondMs: 125, ...more.live } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await fn(k);
  } finally {
    await k.done();
  }
}
/** An exchange before the link dies, as in most sessions: the session has shown that the provider answers the start of their words. @param {any} k */
const exchanged = async (k) => {
  const all = cat(quiet(0.3), await clip('gas-station'), quiet(1));
  k.platform.mic.feed(all.subarray(0, 16 * 1000), 16_000);
  await soon(async () => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityStart), 5000);
  await wait(50); // its answer has come, while they speak
  k.platform.mic.feed(all.subarray(16 * 1000), 16_000);
  await soon(async () => (await words(k)).length === 1, 10_000);
  await idleAtOnce({ agent: k.agent.live });
};

test('the link died before they speak: the next session gets their question whole, once, and she answers it; no card, nothing asked in annai\'s words', () => live([HELLO, ANSWERED], async (k) => {
  await exchanged(k);
  k.server.goDead();
  await say(k, 'where-eat');
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  const [, second] = speech(k);
  assert.deepEqual([second[0], second.length, second[2]], ['start', 3, 'end']);
  assert.ok(Number(second[1]) >= 1350, `all of it: ${second[1]} ms`);
  assert.deepEqual([await words(k), await heard(k), textsIn(k), cards(k)], [['Good morning.', ANSWER], ['Good morning.', ASK], [], []]);
  assert.equal(k.server.connections().length, 2);
  const [closed] = await lives(k, 'closed');
  assert.deepEqual([closed.data.kind, closed.data.why], ['network', 'nothing came back'], 'the Trace says why');
}));

test('the link died before they speak: the new session is there while they still speak, and hears them from their first word', () => live([HELLO, ANSWERED], async (k) => {
  await exchanged(k);
  k.server.goDead();
  const all = cat(quiet(0.3), await clip('where-eat'), quiet(1));
  k.platform.mic.feed(all.subarray(0, 16 * 900), 16_000);
  await soon(async () => (await ready(k)) === 2, 10_000);
  assert.equal(k.agent.live.view.name, 'hearing');
  k.platform.mic.feed(all.subarray(16 * 900), 16_000);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  const [, second] = speech(k);
  assert.deepEqual([second[0], second.length, second[2]], ['start', 3, 'end']);
  assert.ok(Number(second[1]) >= 1350, `all of it: ${second[1]} ms`);
}));

test('they say it again before the wait ends: the next session gets both as one turn', () => live([HELLO, ANSWERED], async (k) => {
  await exchanged(k);
  k.server.goDead();
  const n = (await k.events(['live.turn'])).length;
  await say(k, 'where-eat');
  await say(k, 'where-eat');
  await soon(async () => (await k.events(['live.turn'])).length === n + 2, 5000);
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  const [, second] = speech(k);
  assert.deepEqual([second[0], second.length, second[2]], ['start', 3, 'end'], 'one turn');
  assert.ok(Number(second[1]) >= 2700, `both: ${second[1]} ms`);
  assert.equal(k.server.connections().length, 2);
}));

// Their 2.3 s, fed at once, are given 6.2 s to go up at 128 kbit/s, and 3 s more: longer than the 8 s after which a turn with no answer is taken as let go.
test('the first words of a session, a long question: her silence is not taken for an answer while the session may still be sending it, so it is not let go before the link is found dead', () => live([ANSWERED], async (k) => {
  k.server.goDead();
  await say(k, 'where-lunch');
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  assert.deepEqual([await silences(k), k.server.connections().length], [[], 2]);
}, { agent: { secondMs: 125 } }));

// On a slow link what she heard comes back long after their last word, and her answer a second after it: her 8 seconds run from there. They ran from their turn's end, 0.7 s after their last word, so a question of 4.6 s at 150 kbit/s, heard 7.7 s after that end and answered at 8.5, was marked
// "heard · she didn't answer" at 8 (real Gemini 3.8 Live, 2026-12-23).
// On a slow link her words come back just before Gemini's answer to the end of their turn (193 of 193 test talks, 0 to 11 ms), and a step of the 8 seconds can fall before both. Nothing of theirs is on its way up from her words on:
// the 8 seconds run once, from there.
test('a step of the 8 seconds falls while their turn is still going up, then her words come and nothing after them: she let the line pass 8 seconds after she heard it, and a note of Kokoro\'s waits no longer', () => live([
  { heard: ASK, heardAt: 3000, delayMs: 30_000 }, { said: SAID, audio: tone(0.3) },
], async (k) => {
  await say(k, 'where-eat');
  await soon(async () => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityEnd), 10_000);
  await wait(500);
  await tell(k);
  await wait(4000);
  assert.deepEqual([await silences(k), notesIn(k)], [[], []], 'not yet');
  await soon(async () => (await silences(k)).length === 1 && notesIn(k).length === 1, 1500);
  // The wait is 2 s here: its first step at 2 finds the turn going up, her words come at 3 and the end's answer with them, the mark and the note at 5; a second whole wait would end at 7.
}, { agent: { secondMs: 250 }, live: { secondMs: 2000 }, server: { endEchoMs: 3010 } }));

for (const answers of [true, false]) test(`their words come back just before the 8 seconds are over, ${answers ? 'and her answer just after: it is no line she let pass' : 'and nothing after them: she let the line pass, 8 seconds after she heard it'}`, () => live([
  { heard: ASK, heardAt: 1500, ...(answers ? { delayMs: 2600, said: ANSWER, audio: tone(0.3) } : { delayMs: 20_000 }) },
], async (k) => {
  await say(k, 'where-eat');
  if (answers) await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  else {
    await wait(2500);
    assert.deepEqual(await silences(k), [], 'not yet');
    await soon(async () => (await silences(k)).length === 1, 5000);
  }
  await wait(50);
  assert.deepEqual([(await k.events(['heard'])).map((/** @type {any} */ e) => [e.data.text, e.data.dismissed]), (await silences(k)).length], [[[ASK, answers ? undefined : true]], answers ? 0 : 1]);
  // The wait is 2 s: their words at 1.5, her answer at 2.6, the mark at 3.5; half a second and more either way for a loaded host.
}, { agent: { secondMs: 250 }, live: { secondMs: 1000 } }));

test('the link dies while she looks something up: the next session gets the question again, and she looks again and tells it', () => live([LOOKS, LOOKS, { said: ANSWER, audio: tone(0.3) }], async (k) => {
  const koe = k.agent.live.c.koe;
  const call = koe.liveCall.bind(koe);
  koe.liveCall = async (/** @type {any[]} */ ...a) => { if (k.server.connections().length === 1) k.server.goDead(); return call(...a); };
  await say(k, 'where-eat');
  await soon(async () => (await ready(k)) === 2, 10_000);
  await soon(async () => got(k, 'toolResponse').length === 1, 10_000);
  k.server.goOn({ said: ANSWER, audio: tone(0.3) });
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  const [first, second] = speech(k);
  assert.deepEqual(second, first, 'the same turn');
  assert.deepEqual(await silences(k), [], 'no answer of hers was given up on');
  assert.deepEqual(textsIn(k), []);
}));

test('the link dies while she speaks: what had come is written cut, and the next session is asked again and tells it whole', () => live([{ ...ANSWERED, audio: tone(4), ...ARRIVING }, ANSWERED], async (k) => {
  await say(k, 'where-eat');
  await until(() => k.platform.streams.length === 1, 10_000);
  k.server.goDead();
  await soon(async () => (await words(k)).at(-1) === ANSWER, 10_000);
  const [first, second, ...rest] = await lines(k);
  assert.ok(first.cut && ANSWER.startsWith(first.text.slice(0, -1)), first.text);
  assert.deepEqual([second.text, second.cut, rest.length], [ANSWER, false, 0]);
  const [one, two] = speech(k);
  assert.deepEqual(two, one);
}, { live: { secondMs: 1000 } })); // a real second: the stand-in's pause in her sound is 4 s

test('a note of Kokoro\'s she was about to say as the link died goes into the next session, and is said once', () => live([HELLO, { ...LOOKS, heard: undefined }, { said: SAID, audio: tone(0.3) }], async (k) => {
  await exchanged(k);
  const koe = k.agent.live.c.koe;
  const call = koe.liveCall.bind(koe);
  koe.liveCall = async (/** @type {any[]} */ ...a) => { k.server.goDead(); return call(...a); };
  await tell(k);
  await soon(async () => (await words(k)).includes(SAID), 10_000);
  await idleAtOnce(k);
  assert.equal((await words(k)).filter((x) => x === SAID).length, 1);
  assert.equal(textsIn(k).filter((x) => /fuel station/.test(x)).length, 2, 'once into each session');
  assert.deepEqual(await shown(k), []);
}));

test('no network at all: one card says to tap again, and the session is over', () => live([HELLO], async (k) => {
  await exchanged(k);
  k.server.goDead('refused');
  await say(k, 'where-eat');
  await until(() => k.agent.live.state === 'closed', 10_000);
  await idleAtOnce(k);
  assert.deepEqual(cards(k), ['Tap to try again.']);
  assert.equal(k.llm.bench.until('m-live') > Date.now(), false, "the link's fault rests no model");
}));

test('each session that comes dies too: three tries, then the card', () => live([HELLO], async (k) => {
  await exchanged(k);
  k.server.goDead('dies');
  await say(k, 'where-eat');
  await until(() => k.agent.live.state === 'closed', 20_000);
  await idleAtOnce(k);
  assert.equal(k.server.connections().length, 4);
  assert.deepEqual(cards(k), ['Tap to try again.']);
}));

test('a link that works, and she lets what she hears go, turn after turn: no new session, and nothing goes in again', () => live([{ heard: 'la la la', heardFirst: true, silent: true }], async (k) => {
  for (const n of [1, 2]) {
    await say(k, 'where-eat');
    await soon(async () => (await silences(k)).length === n, 12_000);
  }
  await wait(1000);
  assert.deepEqual([k.server.connections().length, k.agent.live.listening, speech(k)[0].filter((x) => x === 'start').length], [1, true, 2]);
}));

test('the link dies again on the turn sent again, as soon as it has answered the start of it: found again, and the third session gets the turn and she answers it', () => live([HELLO, ANSWERED], async (k) => {
  await exchanged(k);
  k.server.goDead('dies-at-start');
  await say(k, 'where-eat');
  await soon(async () => speech(k)[1]?.[0] === 'start', 10_000);
  k.server.goDead(); // the next one works
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  assert.deepEqual([k.server.connections().length, await heard(k), await silences(k), cards(k)], [3, ['Good morning.', ASK], [], []]);
}));

test('each new session dies as soon as it has answered the start of the turn sent again: three tries, then the card', () => live([HELLO], async (k) => {
  await exchanged(k);
  k.server.goDead('dies-at-start');
  await say(k, 'where-eat');
  await until(() => k.agent.live.state === 'closed', 20_000);
  await idleAtOnce(k);
  assert.deepEqual([k.server.connections().length, cards(k)], [4, ['Tap to try again.']]);
}));

// Real Gemini sends the calling turn's own last messages after annai's answer to its call, and her words only later: the link dies in between. The stand-in says no words after a call's answer, so this passes with the link up too:
// what it pins is that the calling turn's own end does not end the wait for her words.
test('the link dies after the calling turn\'s own end has come, before her words for what she looked up: the next session gets the question again', () => live([LOOKS, ANSWERED], async (k) => {
  await say(k, 'where-eat');
  await soon(async () => got(k, 'toolResponse').length === 1 && k.server.ended() === 1, 10_000);
  await wait(20); // its messages are here
  k.server.goDead();
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  const [first, second] = speech(k);
  assert.deepEqual(second, first, 'the same turn');
  assert.deepEqual([k.server.connections().length, await silences(k)], [2, []]);
}));

// What she looked up can take longer to go up than annai's 8 s wait: a long file at 128 kbit/s. The 8 s and the session's 5 s keep their real ratio here, 2 s and 1.25 s; the result needs 3.5 s more.
test('the link dies as a large result of her look-up goes up: the question is not let go meanwhile, and the next session gets it again', () => live([LOOKS, ANSWERED], async (k) => {
  const koe = k.agent.live.c.koe;
  const call = koe.liveCall.bind(koe);
  koe.liveCall = async (/** @type {any[]} */ ...a) => ({ ...(await call(...a)), content: 'x'.repeat(200_000) });
  await say(k, 'where-eat');
  await soon(async () => got(k, 'toolResponse').length === 1, 10_000);
  k.server.goDead();
  await soon(async () => k.server.connections().length === 2, 10_000);
  await soon(async () => (await words(k)).includes(ANSWER), 5000);
  await idleAtOnce(k);
  const [first, second] = speech(k);
  assert.deepEqual(second, first, 'the same turn');
  assert.deepEqual(await silences(k), []);
}, { agent: { secondMs: 250 }, live: { secondMs: 250 } }));

// This too passes with the link up, the stand-in saying nothing after the call's answer: what it pins is that the line goes to the next session.
test('a typed line, her first answer to it a look-up with no words, and the link dies once that turn has ended: the next session gets the line again', () => live([{ tool: { name: 'watch_list', args: {} } }, ANSWERED], async (k) => {
  k.agent.send('Is the museum open?');
  await soon(async () => got(k, 'toolResponse').length === 1, 10_000);
  await wait(20);
  k.server.goDead();
  await soon(async () => (await words(k)).includes(ANSWER), 10_000);
  await idleAtOnce(k);
  assert.deepEqual([k.server.connections().length, textsIn(k).filter((x) => /museum/.test(x)).length, cards(k)], [2, 2, []]);
}));

for (const when of ['while her call still runs, annai\'s answer to it going after the tap', 'after annai\'s answer to her call went']) {
  test(`a tap stops her during a look-up, ${when}, and nothing comes: no new session, and nothing is asked again`, () => live([{ heard: ASK, tool: { name: 'watch_list', args: {} } }, ANSWERED], async (k) => {
    let release = () => {};
    let running = false;
    if (/still runs/.test(when)) {
      const koe = k.agent.live.c.koe;
      const call = koe.liveCall.bind(koe);
      const held = new Promise((r) => { release = () => r(undefined); });
      koe.liveCall = async (/** @type {any[]} */ ...a) => { running = true; await held; return call(...a); };
    }
    await say(k, 'where-eat');
    await soon(async () => (/still runs/.test(when) ? running : got(k, 'toolResponse').length === 1), 10_000);
    assert.equal(k.agent.tap(), 'cut');
    release();
    await soon(async () => got(k, 'toolResponse').length === 1, 10_000);
    await wait(1500); // twice the session's limit, at 125 ms a second
    assert.deepEqual([k.server.connections().length, await words(k), speech(k)[0].filter((x) => x === 'start').length, k.agent.live.state], [1, [], 1, 'open']);
  }));
}

// A typed line's upload is given its time by the 8 s wait too: a photo, or a long line, on a slow link.
test('a typed line that takes longer to go up than the 8 s wait, answered late: one session, and nothing is given up on', async () => {
  const k = await liveKit([{ ...ANSWERED, heard: undefined, delayMs: 1500 }], { agent: { secondMs: 125 }, live: { secondMs: 500 } });
  try {
    k.agent.send(`What is this? ${'a'.repeat(100_000)}`); // about 3 s to go up at 128 kbit/s, at 500 ms a session's second; the 8 s are 1 s here
    await soon(async () => (await words(k)).includes(ANSWER), 10_000);
    await idleAtOnce(k);
    assert.deepEqual([k.server.connections().length, await silences(k)], [1, []]);
  } finally {
    await k.done();
  }
});

test('a step of the 8 seconds finds a photo and its line still going up, and her answer comes after the step that follows: the wait ran whole from the first, and they are not sent again', async () => {
  const k = await liveKit([{ ...ANSWERED, heard: undefined, delayMs: 5000 }], { agent: { secondMs: 250 }, live: { secondMs: 500 } });
  try {
    await k.ws.write(k.trip, '/files/p.webp', new TextEncoder().encode('4032x3024'), { author: 'user', type: 'image/webp', meta: { width: 4032, height: 3024 } });
    // About 3.3 s to go up (the kit's photo copy is a few bytes: the long words are what take time). The 8 s are 2 s here: the step at 2 finds it going up, the one at 4 finds it up, and her answer comes at 5.
    k.agent.send(`What is this? ${'a'.repeat(100_000)}`, { photos: [{ path: '/trip/files/p.webp' }] });
    await soon(async () => (await words(k)).includes(ANSWER), 10_000);
    await idleAtOnce(k);
    const photos = got(k, 'clientContent').filter((/** @type {any} */ m) => m.clientContent.turns[0].parts[0].inlineData);
    assert.deepEqual([k.server.connections().length, await silences(k), photos.length], [1, [], 1]);
  } finally {
    await k.done();
  }
});

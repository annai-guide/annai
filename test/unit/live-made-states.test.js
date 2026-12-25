// Koe live: the link drops while she says an answer that had all arrived, and something else comes meanwhile (live.js #closed): she says it to its end, and only then does annai connect again
// or give up. Each test is one thing that can come in that wait: the link gone for good, a second drop, the traveller's tap, typed line or voice, a note, an urgent
// note, a piece of annai's, voice off, another conversation, the page out of view, the spend, a GoAway, and the voices that never end, which must not hold the next connection for good.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone, say, got, blocks, ARRIVING } from './koe-live-kit.js';
import { wait, textsIn, notesIn, tell, FOR_USER, NOTE, shown } from './live-flight-kit.js';
import { clip, quiet as hush, cat } from './voice-kit.js';

const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const KOE = { type: [asleep, asleep, asleep] };
const ASK = 'When does the museum open?';
const ANSWER = 'The museum opens at ten tomorrow, the line is short before noon, and the garden behind it is free to walk through all day.';
const NEXT = 'The bay is ten minutes further on.';
const RECAP = { kind: 'recap', aloud: true, text: 'Tell the recap of this trip, aloud.' };
/** The link drops, as in a dead spot: a network kind, so no model rests. @param {any} k */
const drop = (k) => k.server.close(1001, 'Connection lost.');
/** @param {any} k */
const links = (k) => k.server.connections().length;
/** The n-th connection is up, its setup in. @param {any} k @param {number} [n] */
const back = (k, n = 2) => soon(async () => links(k) === n && k.server.openCount() === 1 && got(k, 'setup').length === n && k.agent.live.state === 'open', 15_000);
/** Her lines, as written. @param {any} k @returns {Promise<{ text: string, cut: boolean }[]>} */
const hers = async (k) => (await k.events(['out.speak'])).filter((/** @type {any} */ e) => e.data.live).map((/** @type {any} */ e) => ({ text: e.data.text, cut: Boolean(e.data.cut) }));
const WHOLE = [{ text: ANSWER, cut: false }];
/** Whether each of her voices played to its end. @param {any} k */
const played = (k) => k.platform.streams.map((/** @type {any} */ x) => !x.stopped && (x.playedMs ?? 0) >= x.ms);
/** Every wake and note a close handed on. @param {any} k */
function handedOn(k) {
  const seen = /** @type {string[]} */ ([]);
  const owed = k.agent.live.c.owed;
  k.agent.live.c.owed = (/** @type {any[]} */ notes) => { seen.push(...notes.map((n) => n.kind)); return owed(notes); };
  return seen;
}
/** What the traveller said, as it went to the newest connection: 'start', 'end', 'audio', 'text', the runs of audio as one. @param {any} k */
const sent = (k) => {
  const all = k.server.received();
  return all.slice(all.map((/** @type {any} */ m) => Object.keys(m)[0]).lastIndexOf('setup') + 1)
    .map((/** @type {any} */ m) => (m.clientContent ? 'text' : m.realtimeInput?.activityStart ? 'start' : m.realtimeInput?.activityEnd ? 'end' : m.realtimeInput?.audio ? 'audio' : null))
    .filter((/** @type {any} */ x, /** @type {number} */ i, /** @type {any[]} */ l) => x && !(x === 'audio' && l[i - 1] === 'audio'));
};
/**
 * She is saying ANSWER, 3 s long and all made, and the link drops 600 ms in. @param {any[]} turns the stand-in's after it @param {any} [o] liveKit's; ask: what she answers; mic: a tap first
 */
async function dropped(turns, { ask, mic = false, first = {}, ...o } = /** @type {any} */ ({})) {
  const k = await liveKit([{ said: ANSWER, audio: tone(3), ...first }, ...turns], { pace: 1, koe: KOE, ...o });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    if (mic) {
      k.agent.tap();
      await until(() => k.agent.live.listening, 3000);
    }
    await (ask ? ask(k) : k.agent.send(ASK));
    await until(() => k.platform.streams.length === 1 && k.agent.live.view.name === 'speaking', 30_000);
    await wait(600);
    drop(k);
    await soon(async () => k.server.openCount() === 0, 5000);
    await wait(50); // annai has the close
    assert.equal(k.agent.live.view.name, 'speaking', 'she speaks on');
    assert.equal(k.platform.streams[0].stopped, false);
    return k;
  } catch (e) {
    await k.done();
    throw e;
  }
}
/** The traveller speaks on as the connection comes back: the first half of their words before it, the rest after. @param {any} k */
async function speaksAcross(k) {
  const words = await clip('where-eat');
  const half = Math.floor(words.length / 2);
  k.platform.mic.feed(cat(hush(0.3), words.subarray(0, half)), 16_000);
  await wait(20);
  assert.equal(k.agent.live.view.name, 'hearing', 'their turn has begun');
  assert.equal(links(k), 1, 'before annai connects again');
  await back(k);
  k.platform.mic.feed(cat(words.subarray(half), hush(1)), 16_000);
}
/** Runs a test's body on a kit, which is let go however it ends. @param {Promise<any>} made @param {(k: any) => Promise<void>} fn */
async function on(made, fn) {
  const k = await made;
  try {
    await fn(k);
  } finally {
    await k.done();
  }
}

test('Koe live: she speaks on after a drop, and annai connects again only once she has finished, fresh', () => on(dropped([{ said: NEXT, audio: tone(0.3) }]), async (k) => {
  await wait(1200);
  assert.deepEqual([k.agent.live.view.name, links(k)], ['speaking', 1], 'nothing connects under her voice');
  await back(k);
  assert.deepEqual([await hers(k), played(k)], [WHOLE, [true]], 'heard whole');
  await k.agent.send('And the bay?');
  await soon(async () => (await hers(k)).some((l) => l.text === NEXT), 10_000);
  assert.equal(links(k), 2);
}));

for (const [what, o] of /** @type {[string, any][]} */ ([['Gemini Live', {}], ['OpenAI Realtime', { live: { type: 'openai-realtime' }, pace: 0.05 }]])) {
  test(`Koe live: she speaks on after a drop, ${what}: the fresh session is told her answer, whole, once`, () => on(dropped([{ said: NEXT, audio: tone(0.3) }], o), async (k) => {
    await soon(async () => k.agent.live.state === 'open' && !k.agent.live.busy && k.server.openCount() === 1, 15_000);
    assert.deepEqual([await hers(k), played(k)], [WHOLE, [true]], 'heard whole');
    const last = k.server.received().filter((/** @type {any} */ m) => m.setup || m.type === 'session.update').at(-1);
    assert.equal(JSON.stringify(last).split(ANSWER).length - 1, 1, 'its conversation so far holds the answer once');
    assert.ok(!JSON.stringify(last).includes('✂'), 'and not as a cut line');
  }));
}

for (const [name, mic, cards] of /** @type {[string, boolean, string[]][]} */ ([['the microphone listening', true, ['Tap to try again.']], ['no microphone', false, []]])) {
  test(`Koe live: she speaks on after a drop for good, ${name}: she finishes, ${mic ? 'then the card comes' : 'and no card asks for the line she answered again'}, and the session is closed`, () => on(dropped([], { mic }), async (k) => {
    const gone = k.server.stop();
    await wait(1000);
    assert.deepEqual([k.agent.live.view.name, k.notices.length], ['speaking', 0], 'no card over her voice');
    await until(() => k.agent.live.state === 'closed', 15_000);
    await idleAtOnce(k);
    assert.deepEqual([await hers(k), played(k)], [WHOLE, [true]], 'heard whole');
    assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.body), cards);
    assert.ok((await blocks(k)).includes('live-dropped'), 'Kokoro is told');
    await gone;
  }));
}

// Where the provider's refusal rests her model, Koe · Chat finishes an answer the drop cut; one she said to its end is finished.
for (const [what, turn, asked] of /** @type {[string, any, number][]} */ ([['all made', { said: ANSWER, audio: tone(2) }, 0], ['still arriving', { said: ANSWER, audio: tone(5), ...ARRIVING }, 1]])) {
  test(`Koe live: a server error she can't come back from, her answer ${what}: ${asked ? 'Koe · Chat is asked to finish it' : 'nobody is asked to finish it'}`, async () => {
    const k = await liveKit([turn], { pace: 1, koe: { talk: { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'We were cut off.' } }, { name: 'sleep', input: {} }] } }] } } });
    try {
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      await k.agent.send(ASK);
      await until(() => k.agent.live.view.name === 'speaking', 30_000);
      await wait(500);
      k.server.close(1011, 'Internal error.');
      await k.server.stop();
      await until(() => k.agent.live.state === 'closed', 15_000);
      await wait(300);
      await idleAtOnce(k);
      assert.equal(k.agent.koeState, 'text', 'her live model rests');
      assert.equal(JSON.stringify(k.sent['model-koet'] ?? []).split('finish briefly').length - 1 > 0 ? 1 : 0, asked);
      assert.equal((await hers(k))[0].cut, Boolean(asked));
    } finally {
      await k.done();
    }
  });
}

test('Koe live: a provider that never says a turn is all made: a drop once all of the recap has played counts it as told; one with sound left cuts it, and it is asked again', async () => {
  for (const [waited, asks] of [[2600, 1], [300, 2]]) { // 2 s of sound: both drops keep their side of it on a loaded host
    const k = await liveKit([{ said: ANSWER, audio: tone(2), endAt: 5000 }, { said: NEXT, audio: tone(0.2) }], { pace: 1, live: { made: false }, koe: KOE });
    try {
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.wake(RECAP);
      await until(() => k.agent.live.view.name === 'speaking', 30_000);
      await wait(waited);
      drop(k);
      await back(k);
      await wait(800);
      await idleAtOnce(k);
      assert.equal(textsIn(k).filter((/** @type {string} */ t) => t.includes('Tell the recap')).length, asks);
      assert.equal((await hers(k))[0].cut, asks === 2);
    } finally {
      await k.done();
    }
  }
});

test('Koe live: idle() settles only once she has finished, whatever changes meanwhile', async () => {
  const k = await liveKit([{ said: ANSWER, audio: tone(1) }], { pace: 1, koe: KOE });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await k.agent.send(ASK);
    await until(() => k.agent.live.view.name === 'speaking', 30_000);
    const idle = k.agent.live.idle().then(() => k.agent.live.busy);
    void k.agent.channel.send('kokoro', 'The pass is open.', 'append', 'tool'); // a change while she speaks
    assert.equal(await idle, false);
    assert.deepEqual(await hers(k), WHOLE);
  } finally {
    await k.done();
  }
});

for (const [what, end] of /** @type {[string, (k: any) => unknown][]} */ ([['the link lost for good', (k) => k.server.stop()], ['a refused key, with no try to connect again', () => undefined]])) {
  test(`Koe live: the recap asked aloud, all made, plays on at ${what}: nothing tells it again`, async () => {
    const key = what.startsWith('a refused');
    const k = await liveKit([{ said: ANSWER, audio: tone(2) }], { pace: 1, koe: KOE });
    try {
      const seen = handedOn(k);
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.wake(RECAP);
      await until(() => k.agent.live.view.name === 'speaking', 30_000);
      await wait(500);
      if (key) k.server.close(1008, 'API key not valid. Please pass a valid API key.');
      else end(k);
      await until(() => k.agent.live.state === 'closed', 15_000);
      await idleAtOnce(k);
      assert.deepEqual([await hers(k), played(k)], [WHOLE, [true]], 'heard whole');
      assert.deepEqual(seen, [], 'nothing was handed on');
      assert.equal(k.agent.live.owing, false);
      assert.equal(links(k), 1);
    } finally {
      await k.done();
    }
  });
}

// The approved entry of 2026-11-13, "A connection that drops for good while she says a note shows the note and lets her say it too", which this ends: the drop is taken up after her line, which passes the note on.
for (const [what, close] of /** @type {[string, (k: any) => void][]} */ ([
  ['a refused key', (k) => k.server.close(1008, 'API key not valid. Please pass a valid API key.')],
  ['the link lost for good', (k) => { void k.server.stop(); }],
])) {
  test(`Koe live: the connection drops for good (${what}) while she says a note, all made: said once, never shown too`, async () => {
    const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, { said: FOR_USER, audio: tone(2) }], { pace: 1, koe: KOE });
    try {
      const seen = handedOn(k);
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      await k.agent.send('Hi');
      await soon(async () => (await hers(k)).length === 1, 5000);
      await idleAtOnce({ agent: k.agent.live });
      await tell(k);
      await until(() => k.platform.streams.length === 2 && k.agent.live.view.name === 'speaking', 30_000);
      await wait(500);
      close(k);
      await until(() => k.agent.live.state === 'closed', 15_000);
      await idleAtOnce(k);
      assert.deepEqual((await hers(k)).at(-1), { text: FOR_USER, cut: false }, 'she said it whole');
      assert.deepEqual([seen, await shown(k)], [[], []], 'handed to nobody, on no card');
    } finally {
      await k.done();
    }
  });
}

test('Koe live: a second drop, in her next answer: each is said whole, and the session comes back each time', () => on(dropped([{ said: NEXT, audio: tone(1.5) }, { said: 'You are welcome.', audio: tone(0.2) }]), async (k) => {
  await back(k);
  await k.agent.send('And the bay?');
  await until(() => k.platform.streams.length === 2 && k.agent.live.view.name === 'speaking', 30_000);
  await wait(300);
  drop(k);
  await back(k, 3);
  assert.deepEqual([await hers(k), played(k)], [[...WHOLE, { text: NEXT, cut: false }], [true, true]]);
  await k.agent.send('Thanks');
  await soon(async () => (await hers(k)).length === 3, 10_000);
}));

test('Koe live: she speaks on after a drop, and a tap cuts her: the microphone opens at once, and what is said goes into the connection that comes back', () => on(dropped([{ heard: 'And the bay?', said: NEXT, audio: tone(0.3) }], { agent: { secondMs: 1000 } }), async (k) => {
  assert.equal(k.agent.tap(), 'cut');
  await until(() => k.agent.live.listening, 5000);
  await say(k, 'where-eat');
  await soon(async () => (await hers(k)).some((l) => l.text === NEXT), 15_000);
  const [cut] = await hers(k);
  assert.ok(cut.cut && cut.text.endsWith('✂'), 'her line, cut where the tap cut it');
  assert.deepEqual([sent(k), links(k)], [['start', 'audio', 'end'], 2], 'their turn, once, with what they said');
}));

test('Koe live: she speaks on after a drop, and a line typed over her cuts her: it goes in once, as the connection comes back, and is answered', () => on(dropped([{ said: NEXT, audio: tone(0.3) }]), async (k) => {
  await k.agent.send('And the bay?');
  await until(() => k.platform.streams[0].stopped, 1000);
  await soon(async () => (await hers(k)).some((l) => l.text === NEXT), 15_000);
  const [cut] = await hers(k);
  assert.ok(cut.cut && cut.text.endsWith('✂'), 'her line, cut where the typed line cut it');
  assert.equal(textsIn(k).filter((/** @type {string} */ t) => t.includes('And the bay?')).length, 1);
}));

test('Koe live: a line typed while her answer waits behind annai\'s own voice, the link gone: the answer is written, shown, and the line is answered', async () => {
  const k = await liveKit([{ said: ANSWER, audio: tone(0.6), delayMs: 300 }, { said: NEXT, audio: tone(0.3) }], { pace: 0, voice: { playMs: 1500 }, koe: KOE });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await k.agent.send(ASK);
    await soon(async () => got(k, 'clientContent').length === 1, 5000);
    const reminder = k.voice.say('Your reminder, whole.');
    await soon(async () => k.server.ended() === 1, 5000);
    await wait(150);
    drop(k);
    await soon(async () => k.server.openCount() === 0, 5000);
    await wait(50);
    assert.deepEqual([k.platform.streams.length, await hers(k)], [0, []], 'it waits still');
    await k.agent.send('And the bay?');
    await reminder;
    await soon(async () => (await hers(k)).length === 2, 15_000);
    assert.deepEqual(await hers(k), [...WHOLE, { text: NEXT, cut: false }], 'neither is lost');
    assert.equal(k.platform.streams.length, 1, 'only the second was spoken');
  } finally {
    await k.done();
  }
});

test('Koe live: a line typed over her after a drop for good gets the line\'s card: it is not lost in silence', () => on(dropped([]), async (k) => {
  void k.server.stop();
  await k.agent.send('And the bay?');
  await until(() => k.agent.live.state === 'closed', 15_000);
  await soon(async () => k.notices.length > 0, 5000);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => [n.title, n.body]), [["Koe's live voice was interrupted", 'If no answer comes, send your message again.']]);
}));

test('Koe live, in the car: she speaks on after a drop, and the traveller speaks over her: she stops, and their turn, begun once, goes into the connection that comes back', () => on(dropped([{ heard: 'And the bay?', said: NEXT, audio: tone(0.3) }], {
  agent: { secondMs: 4000 }, mic: true, // annai connects again 1 s after she ends: room for a loaded host before it (speaksAcross)
  ask: async (/** @type {any} */ k) => {
    k.voice.route = async () => 'car';
    k.agent.live.unmute(); // the route is read again
    await wait(50);
    await k.agent.send(ASK);
  },
}), async (k) => {
  assert.equal(k.agent.live.listening, true);
  await speaksAcross(k);
  await soon(async () => (await hers(k)).some((l) => l.text === NEXT), 15_000);
  const [cut] = await hers(k);
  assert.ok(cut.cut && cut.text.endsWith('✂'), 'their voice cut her');
  assert.deepEqual([sent(k), links(k)], [['start', 'audio', 'end'], 2], 'their turn, begun once, whole');
}));

// The turn begins again only where the connection went in it: one that begins after the drop has its own start waiting already.
test('Koe live: the link drops while annai listens, and the traveller speaks before it connects again: their turn goes in begun once', async () => {
  const k = await liveKit([{ heard: 'And the bay?', said: NEXT, audio: tone(0.3) }], { pace: 1, agent: { secondMs: 4000 }, koe: KOE });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 5000);
    await clip('where-eat'); // read before the drop
    drop(k); // annai connects again after a quarter of the page's second: 1 s here
    await soon(async () => k.server.openCount() === 0, 5000);
    await wait(50);
    await speaksAcross(k); // at once: begun before the try
    await soon(async () => (await hers(k)).length === 1, 20_000);
    assert.deepEqual([sent(k), links(k)], [['start', 'audio', 'end'], 2]);
  } finally {
    await k.done();
  }
});

test('Koe live: a note of Kokoro\'s that comes while she speaks on waits for the connection, and is said once', () => on(dropped([{ said: FOR_USER, audio: tone(0.3) }]), async (k) => {
  await tell(k);
  await wait(300);
  assert.deepEqual([k.agent.live.view.name, k.platform.streams[0].stopped], ['speaking', false], 'it does not cut her');
  await back(k);
  await soon(async () => (await hers(k)).length === 2, 10_000);
  await idleAtOnce(k);
  assert.deepEqual([await hers(k), notesIn(k).length, await shown(k)], [[...WHOLE, { text: FOR_USER, cut: false }], 1, []]);
}));

test('Koe live: an urgent note that comes while she speaks on cuts her, goes in once, as the connection comes back, and the microphone is deaf until she has said it', () => on(dropped([{ said: FOR_USER, audio: tone(1) }], { agent: { secondMs: 1000 }, mic: true }), async (k) => {
  await k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
  await until(() => k.platform.streams[0].stopped, 1000);
  await until(() => k.platform.streams.length === 2 && k.agent.live.view.name === 'speaking', 15_000);
  k.voice.route = async () => 'car'; // where sound could cut her
  k.agent.live.unmute();
  await wait(50);
  await say(k, 'where-eat');
  await soon(async () => (await hers(k)).length === 2, 10_000);
  const [cut, note] = await hers(k);
  assert.ok(cut.cut, 'her answer, cut where the note cut it');
  assert.deepEqual([note, notesIn(k).length, links(k)], [{ text: FOR_USER, cut: false }, 1, 2], 'said whole, over the sound');
}));

test('Koe live: a piece of annai\'s that comes while she speaks on cuts her, and the recap she was telling is not asked again', () => on(dropped([{ said: NEXT, audio: tone(0.3) }], { ask: (/** @type {any} */ k) => k.agent.wake(RECAP) }), async (k) => {
  const seen = handedOn(k);
  assert.equal(k.agent.live.giveWay(), true);
  await back(k);
  await wait(500);
  await idleAtOnce(k);
  assert.deepEqual([(await hers(k)).map((l) => l.cut), textsIn(k).filter((/** @type {string} */ t) => t.includes('Tell the recap')).length, seen], [[true], 1, []], 'as with the link up (its line stays, cut)');
}));

test('Koe live: voice goes off at a drive\'s end while she tells the recap on after a drop: she finishes, the session closes, and nothing tells it again', () => on(dropped([], { ask: (/** @type {any} */ k) => k.agent.wake(RECAP) }), async (k) => {
  const seen = handedOn(k);
  k.agent.live.closeSoon('voice off');
  await until(() => k.agent.live.state === 'closed', 15_000);
  await wait(300);
  assert.deepEqual([await hers(k), played(k), seen, links(k)], [WHOLE, [true], [], 1]);
}));

for (const [what, close, handed] of /** @type {[string, (k: any) => void, string[]][]} */ ([
  ['voice goes off by hand', (k) => k.agent.live.close('voice off'), ['recap']],
  ['another conversation opens', (k) => k.agent.live.close('switch', { forget: true }), ['recap']],
  ["the day's spend is reached", (k) => k.agent.live.close('budget'), ['recap']],
  ['the page goes out of view', (k) => k.agent.live.close('away'), []],
  ['the Stop', (k) => k.agent.live.stop(), []],
])) {
  test(`Koe live: ${what} while she tells the recap on after a drop: it closes as with the link up, and nothing connects again`, () => on(dropped([], { ask: (/** @type {any} */ k) => k.agent.wake(RECAP) }), async (k) => {
    const seen = handedOn(k);
    close(k);
    await until(() => k.platform.streams[0].stopped, 1000);
    await wait(500);
    assert.deepEqual([k.agent.live.state, links(k), seen], ['closed', 1, handed]);
    assert.deepEqual((await hers(k)).map((l) => l.cut), [true], 'her line, cut there');
    assert.equal(k.agent.live.owing, what.startsWith('the page'), 'only the page keeps it, to say it once back');
  }));
}

test('Koe live: a session told to go (GoAway) drops while she speaks: she finishes, and it connects again once', () => on(dropped([{ said: NEXT, audio: tone(0.3) }], {
  ask: async (/** @type {any} */ k) => {
    await k.agent.send(ASK);
    await until(() => k.agent.live.view.name === 'speaking', 30_000);
    k.server.goAway(10);
  },
}), async (k) => {
  await back(k);
  await wait(500);
  await idleAtOnce(k);
  assert.deepEqual([await hers(k), played(k), links(k)], [WHOLE, [true], 2]);
}));

test('OpenAI Realtime: the link drops while she says one answer whole and the next is still arriving behind it: the first plays to its end, the second is written as far as it came, and she is asked for it again: said whole', async () => {
  const k = await liveKit([{ said: ANSWER, audio: tone(3) }, { said: NEXT, audio: tone(9) }], { pace: 0.4, live: { type: 'openai-realtime' }, koe: KOE });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await k.agent.send(ASK);
    await until(() => k.agent.live.view.name === 'speaking', 30_000);
    await wait(1400); // the first is all made (1.2 s)
    await k.agent.send('And the bay?');
    await wait(400);
    drop(k);
    await soon(async () => k.agent.live.state === 'open' && !k.agent.live.busy && k.server.openCount() === 1, 20_000);
    await soon(async () => (await hers(k)).length === 3, 10_000);
    assert.deepEqual(await hers(k), [{ text: `${NEXT}✂`, cut: true }, ...WHOLE, { text: NEXT, cut: false }], 'written at the drop, the first as she ends, then the second again');
    assert.equal(played(k)[0], true);
  } finally {
    await k.done();
  }
});

// What can never end must not hold the next connection: her sound (its stream stalls), annai's own voice before hers, the microphone's sound before hers.
test('Koe live: her sound gets stuck after a drop (a call comes in): the speech voice says her words, and annai connects again', () => on(dropped([]), async (k) => {
  k.platform.streams[0].stall();
  await back(k);
  await soon(async () => (await hers(k)).length === 1, 10_000);
  assert.deepEqual(await hers(k), WHOLE, 'nothing of it is lost');
  assert.ok(k.platform.log.some((/** @type {string} */ l) => l.includes('The museum opens at ten tomorrow')), "in annai's own voice");
}));

test('Koe live: annai\'s own voice never ends, her answer waiting behind it, and the link drops: after a minute the answer is written, shown, and annai connects again', async () => {
  const k = await liveKit([{ said: ANSWER, audio: tone(0.6), delayMs: 300 }], { pace: 0, voice: { playMs: 60_000 }, koe: KOE });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await k.agent.send(ASK);
    await soon(async () => got(k, 'clientContent').length === 1, 5000);
    k.voice.say('A reminder that never ends.').catch(() => {});
    await soon(async () => k.server.ended() === 1, 5000);
    await wait(150);
    drop(k);
    await wait(3000);
    assert.deepEqual([links(k), await hers(k)], [1, []], 'it waits its turn');
    await back(k); // a minute is 7.5 s on this kit's clock
    assert.deepEqual([await hers(k), k.platform.streams.length, k.voice.speaker.speaking], [WHOLE, 0, true], 'written whole, not spoken');
  } finally {
    await k.done();
  }
});

test('Koe live: the microphone stops in the middle of a word just as her answer waits for it, and the link drops: after a minute the answer is written, shown, and annai connects again', async () => {
  const k = await liveKit([{ heard: ASK, said: ANSWER, audio: tone(0.6) }], { pace: 0, koe: KOE });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => k.server.ended() === 1, 5000);
    k.platform.mic.feed((await clip('gas-station')).subarray(0, 3200), 16_000); // 200 ms of speech: begun, not yet a turn, and no sound comes after it
    await wait(50);
    drop(k);
    await wait(3000);
    assert.deepEqual([links(k), await hers(k)], [1, []], 'her voice is held for what they began to say');
    await back(k); // a minute is 7.5 s on this kit's clock
    assert.deepEqual([await hers(k), k.platform.streams.length], [WHOLE, 0], 'written whole, not spoken');
  } finally {
    await k.done();
  }
});

test('Koe live: one still arriving at the drop is cut at once, and annai connects again at once', () => on((async () => {
  const k = await liveKit([{ said: ANSWER, audio: tone(5), ...ARRIVING }], { pace: 1, koe: KOE });
  k.platform.streamSpeed = 1;
  await k.voice.unlock();
  await k.agent.send(ASK);
  await until(() => k.agent.live.view.name === 'speaking', 30_000);
  await wait(500);
  return k;
})(), async (k) => {
  drop(k);
  await back(k);
  assert.deepEqual([k.platform.streams[0].stopped, (await hers(k)).map((l) => l.cut)], [true, [true]]);
}));

// With the connection gone what waits to sound had all arrived: whoever cuts in on it, it is written (#cutIn), never let go.
test('Koe live: her answer is held a moment after the traveller\'s words, the link gone, and they speak again: the answer is written, and what they then say is answered', async () => {
  const k = await liveKit([{ heard: ASK, said: ANSWER, audio: tone(0.6) }, { heard: 'And the bay?', said: NEXT, audio: tone(0.3) }], { pace: 0, koe: KOE, agent: { secondMs: 1000 } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => k.server.ended() === 1, 5000);
    await wait(80);
    drop(k);
    await soon(async () => k.server.openCount() === 0, 5000);
    await wait(50);
    assert.deepEqual([k.platform.streams.length, await hers(k)], [0, []], 'it waits still');
    await say(k, 'gas-station');
    await soon(async () => (await hers(k)).length === 2, 15_000);
    assert.deepEqual(await hers(k), [...WHOLE, { text: NEXT, cut: false }], 'neither is lost');
  } finally {
    await k.done();
  }
});

test('Koe live: her answer waits behind annai\'s own voice, the link gone, and an urgent note comes: the answer is written, and the note is said', async () => {
  const k = await liveKit([{ said: ANSWER, audio: tone(0.6), delayMs: 300 }, { said: FOR_USER, audio: tone(0.3) }], { pace: 0, voice: { playMs: 4000 }, koe: KOE });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await k.agent.send(ASK);
    await soon(async () => got(k, 'clientContent').length === 1, 5000);
    const reminder = k.voice.say('Your reminder, whole.').catch(() => {});
    await soon(async () => k.server.ended() === 1, 5000);
    await wait(150);
    drop(k);
    await soon(async () => k.server.openCount() === 0, 5000);
    await wait(50);
    assert.deepEqual([k.platform.streams.length, await hers(k)], [0, []], 'it waits still');
    await k.agent.channel.send('kokoro', NOTE, 'immediate', 'tool', undefined, undefined, FOR_USER);
    await reminder;
    await soon(async () => (await hers(k)).length === 2, 15_000);
    assert.deepEqual(await hers(k), [...WHOLE, { text: FOR_USER, cut: false }], 'neither is lost');
  } finally {
    await k.done();
  }
});

test('Koe live: two of her finished lines wait behind one whose sound gets stuck after a drop: each is written, and annai connects again', async () => {
  const k = await liveKit([{ said: 'Line one is long.', audio: tone(4), endAt: 100 }], { pace: 1, koe: KOE });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await k.agent.send(ASK);
    await soon(async () => k.platform.streams.length === 1, 10_000);
    await wait(400);
    k.server.goOn({ said: 'Line two.', audio: tone(0.4), endAt: 50 });
    await wait(300);
    k.server.goOn({ said: 'Line three.', audio: tone(0.4), endAt: 50 });
    await wait(300);
    drop(k);
    await wait(200);
    k.platform.streams[0].stall(); // a call comes in
    await back(k);
    await soon(async () => (await hers(k)).length === 3, 10_000);
    assert.deepEqual((await hers(k)).map((l) => l.text), ['Line one is long.', 'Line two.', 'Line three.']);
  } finally {
    await k.done();
  }
});

// A provider's refusal rests her model when annai gives up on it, not while it is about to connect again: a rest at the close had Halves close Live under her voice at
// the next thing that read Koe's way, a typed line say.
for (const connects of [true, false]) {
  test(`Koe live: a server error while she speaks on, then a typed line, and the try ${connects ? 'connects: Live answers the line, and nothing rests' : 'fails for the link: the model rests'}`, async () => {
    const chat = { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Chat here.' } }, ...asleep.toolCalls] } }] };
    const k = await liveKit([{ said: ANSWER, audio: tone(3) }, { said: NEXT, audio: tone(0.3) }], { pace: 1, koe: { talk: chat } });
    try {
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      await k.agent.send(ASK);
      await until(() => k.agent.live.view.name === 'speaking', 30_000);
      await wait(600);
      k.server.close(1011, 'Internal error.');
      await soon(async () => k.server.openCount() === 0, 5000);
      if (!connects) await k.server.stop();
      await wait(50);
      await k.agent.send('And the bay?');
      const resting = () => k.notices.some((/** @type {any} */ n) => n.title === 'Live is resting; Koe · Chat is answering');
      if (connects) {
        await soon(async () => (await hers(k)).some((l) => l.text === NEXT), 15_000);
        await idleAtOnce(k);
        assert.deepEqual([links(k), k.llm.bench.until('m-live') > Date.now(), resting()], [2, false, false]);
      } else {
        await until(() => k.agent.live.state === 'closed', 15_000);
        await soon(async () => resting(), 5000);
        await idleAtOnce(k);
        assert.equal(k.llm.bench.until('m-live') > Date.now(), true);
      }
    } finally {
      await k.done();
    }
  });
}

test('Koe live: a lookup of hers still runs at a drop and ends while she speaks on: its answer goes nowhere, and their line goes into the fresh connection again, once', () => on(dropped([{ said: NEXT, audio: tone(0.3) }], {
  first: { tool: { name: 'list', args: { path: '/trip/' } } },
  ask: async (/** @type {any} */ k) => {
    const gate = new Promise((r) => { k.release = r; });
    const call = k.agent.koe.liveCall.bind(k.agent.koe);
    k.agent.koe.liveCall = async (/** @type {any} */ c, /** @type {string} */ w) => { await gate; return call(c, w); };
    await k.agent.send(ASK);
  },
}), async (k) => {
  k.release();
  await wait(300);
  assert.deepEqual([k.agent.live.view.name, links(k)], ['speaking', 1], 'she speaks on');
  await back(k);
  await wait(500);
  const all = k.server.received();
  const after = all.slice(all.map((/** @type {any} */ m) => Boolean(m.setup)).lastIndexOf(true) + 1);
  assert.deepEqual([after.flatMap((/** @type {any} */ m) => m.clientContent?.turns[0].parts[0].text ?? []), all.filter((/** @type {any} */ m) => m.toolResponse).length], [[`[typed] ${ASK}`], 0]);
  assert.deepEqual([(await hers(k))[0], played(k)[0]], [WHOLE[0], true], 'heard whole');
}));

test('Koe live: the link drops while she says a note, all made, and comes back: the note is said once, and not sent again', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, { said: FOR_USER, audio: tone(2) }, { said: FOR_USER, audio: tone(0.3) }], { pace: 1, koe: KOE });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await k.agent.send('Hi');
    await soon(async () => (await hers(k)).length === 1, 5000);
    await idleAtOnce({ agent: k.agent.live });
    await tell(k);
    await until(() => k.platform.streams.length === 2 && k.agent.live.view.name === 'speaking', 30_000);
    await wait(500);
    drop(k);
    await back(k);
    await wait(800);
    await idleAtOnce(k);
    assert.deepEqual([(await hers(k)).map((l) => l.text), notesIn(k).length, await shown(k)], [['Hello there.', FOR_USER], 1, []]);
  } finally {
    await k.done();
  }
});

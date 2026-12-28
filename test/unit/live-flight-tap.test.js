// The tap (spec §10.8): a tap cuts her while she sounds, or while what she says after a call is due (the quiet after "Checking your notes."):
// the card for the note in flight, the microphone listens, the session stays; whatever she makes before the next input (the user speaks, any
// text goes in, a close) is written as her answer and never spoken. The Stop in that quiet closes. Lines and places are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tone, soon, liveKit, say, ARRIVING } from './koe-live-kit.js';
import { until, idleAtOnce, micOpens, assertStopOpenedNoMic, assertDockNotListening } from './agent-kit.js';
import { hum, quiet, cat } from './voice-kit.js';
import { GATHER } from '../../src/core/agent/loop.js';
import { RATE, PASS, FOR_USER, LOOKS, CONT, tell, tell2, shown, lines, words, cues, asks, wait, start, quietSession, lineAt, join, zeros, textsIn } from './live-flight-kit.js';

const OKAY = { said: 'Okay.', audio: tone(0.3) };
/** For everything to be done after a tap where they had typed: Kokoro waits GATHER.tap for their words before his turn on that line. */
const HIS = GATHER.tap * 1000 + 2000;

/** The user speaks, and the stand-in hears their turn end. @param {any} k */
const speaks = (k) => k.platform.mic.feed(cat(hum(0.8), quiet(1)), RATE);
const YES = { said: 'Yes, until ten.', audio: tone(0.3), delayMs: 300 };

test('a tap in the quiet after "Checking your notes." has played out: the note on a card, her continuation written and not heard, the session open, and the next question answered aloud', async () => {
  const { k, w } = await start({ turns: [LOOKS, CONT, YES] });
  try {
    await wait(1500);
    assert.equal(k.agent.live.view.name, 'thinking', 'the dock: she isn\'t done');
    assert.equal(k.agent.tap(), 'cut');
    await wait(100);
    assert.equal(k.agent.live.view.name, 'listening');
    assert.equal(k.agent.live.state, 'open');
    await soon(async () => (await words(k)).includes(CONT.said), 8000);
    await wait(500);
    speaks(k);
    await soon(async () => (await words(k)).includes(YES.said), 8000);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    const all = await lines(k);
    assert.deepEqual(all.map((l) => [l.text, l.voice, l.cut]), [['Hello there.', true, false], ['Checking your notes.', true, false], [CONT.said, false, false], [YES.said, true, false]]);
    assert.equal(k.platform.streams.length, 3, 'no stream for the continuation');
  } finally {
    w.stop();
    await k.done();
  }
});

test('the Stop in that quiet closes the session', async () => {
  const { k, w } = await start({ turns: [LOOKS, CONT, OKAY] });
  try {
    await wait(1500);
    assert.equal(k.agent.tap(), 'cut');
    await wait(400);
    const micBefore = micOpens(k);
    k.agent.stop();
    await wait(300);
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    assert.equal(k.agent.live.state, 'closed');
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
  } finally {
    w.stop();
    await k.done();
  }
});

test('a note that comes after a tap in that quiet goes in once her unspoken continuation has ended, and is said aloud, not asked for', async () => {
  const { k, t0, w } = await start({ turns: [LOOKS, CONT, { said: PASS, audio: tone(0.8) }, OKAY] });
  try {
    await wait(1500);
    k.agent.tap();
    await wait(500);
    await tell2(k);
    await soon(async () => (await words(k)).includes(PASS), 10_000);
    await idleAtOnce(k);
    const pass = (await lines(k)).find((l) => l.text === PASS);
    assert.ok(pass?.voice && !pass.cut, 'said aloud');
    assert.deepEqual(cues(k), []);
    assert.ok(w.at(/pass closes/) >= (await lineAt(k, t0, CONT.said)) - 100, 'after her unspoken continuation');
  } finally {
    w.stop();
    await k.done();
  }
});

// A tap in the quiet tail of her words (her player still holds 1.5 s of near-silence), the provider's end at 0.9 s.
const LOOKS_TAIL = { ...LOOKS, audio: join(tone(0.8), zeros(1.5)), endAt: 900 };

test('a tap in the quiet tail of a turn that goes on, a note in flight: a card, and her continuation written without voice', async () => {
  const { k, w } = await start({ turns: [LOOKS_TAIL, CONT, YES] });
  try {
    await wait(1100);
    k.agent.tap();
    await soon(async () => (await words(k)).includes(CONT.said), 8000);
    await wait(500);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    const cont = (await lines(k)).find((l) => l.text === CONT.said);
    assert.ok(cont && !cont.voice && !cont.cut, 'written whole, not heard');
  } finally {
    w.stop();
    await k.done();
  }
});

test('a tap in the quiet tail of her own lookup for the user: her answer is written, not spoken', async () => {
  const { k, w } = await start({ note: false, turns: [LOOKS_TAIL, { ...CONT, said: 'You have two reminders set.' }, OKAY] });
  try {
    await wait(1100);
    k.agent.tap();
    await soon(async () => (await words(k)).includes('You have two reminders set.'), 8000);
    await wait(500);
    await idleAtOnce(k);
    const cont = (await lines(k)).find((l) => l.text === 'You have two reminders set.');
    assert.ok(cont && !cont.voice, 'written, not spoken');
    assert.deepEqual(await shown(k), []);
  } finally {
    w.stop();
    await k.done();
  }
});

// What a tap does not cut cleanly (review of 2026-11-12, F5): a turn of hers that has begun, and isn't heard yet. A tap cuts her while a turn of
// hers is open and not cut (the dock says Thinking or Speaking): the card, nothing of what she makes before the next input is heard, and the
// rest of a half-made continuation is written whole when it is all made, not cut off at the tap; one all made by then is written at the tap.
const LOOKS_LONG = { ...LOOKS, audio: tone(3) };

test('a tap while "Checking your notes." still plays and her continuation has sound but no word yet: the card, and the continuation written, not heard', async () => {
  const { k, w } = await start({ turns: [LOOKS_LONG, { ...CONT, audio: tone(2.5), delayMs: 300, saidAt: 1500 }, YES] });
  try {
    await wait(2000);
    assert.equal(k.agent.tap(), 'cut');
    await soon(async () => (await words(k)).includes(CONT.said), 8000);
    await wait(500);
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    const cont = (await lines(k)).find((l) => l.text === CONT.said);
    assert.ok(cont && !cont.voice && !cont.cut, 'written whole, not heard');
    assert.equal(k.platform.streams.length, 2, 'no stream for the continuation');
  } finally {
    w.stop();
    await k.done();
  }
});

test('a tap while nothing plays and her continuation has sound but no word yet: the dock says Thinking, so the tap cuts her turn (card, session open), and closes nothing', async () => {
  const { k, w } = await start({ turns: [LOOKS, { ...CONT, audio: tone(2.5), delayMs: 300, saidAt: 1500 }, YES] });
  try {
    await wait(2000);
    assert.equal(k.agent.live.view.name, 'thinking');
    assert.equal(k.agent.tap(), 'cut');
    assert.equal(k.agent.live.state, 'open');
    await soon(async () => (await words(k)).includes(CONT.said), 8000);
    await wait(500);
    assert.deepEqual(await shown(k), [[FOR_USER, false]]);
    const cont = (await lines(k)).find((l) => l.text === CONT.said);
    assert.ok(cont && !cont.voice && !cont.cut, 'written whole, not heard');
  } finally {
    w.stop();
    await k.done();
  }
});

for (const half of [true, false]) test(`a tap while her own lookup's continuation is ${half ? 'half made' : 'all made'} and waits behind the line still playing: it is written whole ${half ? 'when it is all made' : 'at the tap'}, not cut off`, async () => {
  const ALL = 'The pass is open until nine tonight.';
  // Half made: its rest and its generationComplete come 4 s after its first burst. All made: only its turnComplete is still to come.
  const { k, t0, w } = await start({ note: false, turns: [LOOKS_LONG, { said: ALL, audio: tone(2.5), delayMs: 300, ...(half ? ARRIVING : { endAt: 3500 }) }, OKAY] });
  try {
    await wait(2200); // the continuation's words are in and queued behind "Checking your notes."
    assert.equal(k.agent.tap(), 'cut');
    const tapped = Date.now() - t0;
    await soon(async () => (await words(k)).some((x) => x.startsWith('The pass')), 10_000);
    const [line] = (await lines(k)).filter((l) => l.text.startsWith('The pass'));
    assert.deepEqual([line.text, line.voice, line.cut], [ALL, false, false], 'whole, not heard, no ✂');
    const after = line.ts - t0 - tapped;
    assert.ok(half ? after > 1500 : after < 500, `written ${after} ms after the tap`);
  } finally {
    w.stop();
    await k.done();
  }
});

// What waits goes in once the 2 s a tap gives the user are up. With her line not written at the tap, it waited for the provider's end of the reply: some 10 s here, 22 to 33 s real.
test('a tap before her voice starts on a look-up\'s answer that is all made: her line is written at the tap, and Kokoro\'s note goes in 2 s after it, after annai\'s line', async () => {
  const LONG = 'Nothing there, but the station is open until ten, and the shop beside it until nine.';
  const CHECK = { said: 'Checking your notes.', audio: tone(6), tool: { name: 'watch_list', args: {} }, endAt: 300, andThen: true };
  const { k, t0, w } = await start({ turns: [CHECK, { said: LONG, audio: tone(12), delayMs: 300 }, { said: PASS, audio: tone(0.8) }, OKAY] });
  try {
    await wait(2500); // her answer is made and queued behind "Checking your notes.", which plays for 6 s
    assert.equal(k.agent.tap(), 'cut');
    const tapped = Date.now() - t0;
    await tell2(k);
    await soon(async () => (await words(k)).includes(PASS), 25_000);
    const [line] = (await lines(k)).filter((l) => l.text === LONG);
    assert.deepEqual([line.voice, line.cut, line.ts - t0 - tapped < 500], [false, false, true], `whole, not heard, written ${line.ts - t0 - tapped} ms after the tap`);
    const went = w.at(/pass closes/) - tapped;
    assert.ok(went < 3500, `the note went in ${went} ms after the tap`);
    assert.ok(textsIn(k).some((x) => OVER.test(x)), 'the provider still has the reply to end, so annai\'s line goes ahead of the note');
  } finally {
    w.stop();
    await k.done();
  }
});

// The reply is written after the cards: written first, with nothing sounding, it passed its note on, and nobody had heard it.
const REMIND = 'The ferry leaves in 20 minutes.';
for (const [what, put, card] of /** @type {[string, (k: any) => any, string][]} */ ([
  ["Kokoro's note", (k) => tell(k), FOR_USER],
  ['a reminder', (k) => k.agent.wake({ kind: 'trigger', text: 'Leave soon', fallbacks: [{ watch: 'ferry', text: REMIND }] }), REMIND],
])) test(`a tap while annai's own voice speaks and her line for ${what}, all made, waits for it: nobody heard it, so it shows on a silent card and isn't told`, async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, { said: 'One thing for you.', audio: tone(6) }, { said: 'Okay.', audio: tone(0.3) }], { pace: 1, agent: { secondMs: 1000 }, voice: { playMs: 20_000 } });
  try {
    await k.voice.unlock();
    k.voice.route = async () => 'car';
    k.platform.streamSpeed = 1;
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => (await words(k)).length === 1, 6000);
    await idleAtOnce({ agent: k.agent.live });
    k.platform.mic.feed(quiet(0.5), RATE);
    k.voice.say('A piece annai says by itself.').catch(() => {});
    await wait(100);
    await put(k);
    await wait(1000); // her reply is all made, and her voice waits for annai's
    assert.equal(k.platform.streams.length, 1, 'nothing of it sounded');
    assert.equal(k.agent.tap(), 'cut');
    await soon(async () => (await words(k)).includes('One thing for you.'), 8000);
    await wait(300);
    assert.deepEqual(await shown(k), [[card, false]]);
    assert.equal((await k.events(['reminder.told'])).length, 0);
  } finally {
    await k.done();
  }
});

// A line all made whose call still runs is not ended: written and marked done at the tap, it took in what she said after the answer.
test('a tap while a second look-up of hers runs, its own line all made and waiting, and the provider never ends that turn: her answer after it is written, and what waits goes in then', async () => {
  const FIRST = { said: 'Checking your notes.', audio: tone(6), tool: { name: 'watch_list', args: {} }, endAt: 300, andThen: true };
  const SECOND = { said: 'Let me look once more.', audio: tone(4), delayMs: 300, tool: { name: 'list', args: { path: '/trip/' } }, noEnd: true };
  const { k, t0, w } = await start({ note: false, turns: [FIRST, SECOND, { said: PASS, audio: tone(0.6) }, { said: 'Okay.', audio: tone(0.3) }] });
  try {
    const call = k.agent.koe.liveCall.bind(k.agent.koe);
    k.agent.koe.liveCall = async (/** @type {any[]} */ ...a) => {
      if (a[0].name !== 'list') return call(...a);
      await wait(4000); // a slow look-up: it still runs as they tap
      const r = await call(...a);
      setTimeout(() => k.server.goOn({ said: 'The station is open until ten.', audio: tone(2), delayMs: 500 }), 300); // what she says after it, by herself
      return r;
    };
    await wait(2500);
    assert.equal(k.agent.tap(), 'cut');
    const tapped = Date.now() - t0;
    await tell2(k);
    await soon(async () => (await words(k)).includes(PASS), 15_000);
    assert.ok((await words(k)).includes('The station is open until ten.'), `her answer is lost: ${JSON.stringify(await lines(k))}`);
    const went = w.at(/pass closes/) - tapped;
    assert.ok(went < 6000, `the note went in ${went} ms after the tap`);
  } finally {
    w.stop();
    await k.done();
  }
});

// Review F4: sound stuck after the tap; the turn the tap cut is written, never read aloud by the speech voice.
test('sound goes stuck after a tap in the wait: her continuation is written, and the speech voice does not read it aloud', async () => {
  const { k, w } = await start({ turns: [LOOKS, CONT, YES] });
  try {
    await wait(1500);
    assert.equal(k.agent.tap(), 'cut');
    k.voice.soundStopped();
    await soon(async () => (await words(k)).includes(CONT.said), 8000);
    await wait(500);
    assert.ok(!k.platform.log.some((/** @type {string} */ l) => l.includes(`play m-say:${CONT.said}`)), 'not read aloud');
  } finally {
    w.stop();
    await k.done();
  }
});

// Review F2, with the user's pick (2026-11-12): a tap that cuts her keeps annai from asking her aloud, and a new note waits for their first sentence.
test('a tap in the wait after her lookup for the user\'s own question, and no continuation: nothing is asked aloud at 8 s, no answer is played, the session stays open', async () => {
  const k = await liveKit([{ tool: { name: 'watch_list', args: {} } }, { said: 'You have two reminders set.', audio: tone(0.5) }], { pace: 1, agent: { secondMs: 1000 } });
  try {
    await k.voice.unlock();
    k.voice.route = async () => 'car';
    k.platform.streamSpeed = 1;
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => (await k.events(['tool.result'])).some((/** @type {any} */ e) => e.data.half === 'koe'), 8000);
    assert.equal(k.agent.live.view.name, 'thinking');
    assert.equal(k.agent.tap(), 'cut');
    await wait(10_000); // past the 8 s of the user's turn
    assert.deepEqual(asks(k).filter((x) => /answer them aloud/.test(x)), [], 'nothing asked aloud');
    assert.deepEqual(await words(k), []);
    assert.equal(k.agent.live.state, 'open');
    assert.equal(k.agent.live.view.name, 'listening');
  } finally {
    await k.done();
  }
});

test('a note waiting when the user taps her goes in once 2 s pass with no speech, and is said; it does not go in at the tap', async () => {
  const { k, t0, w } = await start({ turns: [{ said: FOR_USER, audio: tone(1.5) }, { said: PASS, audio: tone(0.8) }, OKAY] });
  try {
    await tell2(k);
    await wait(500);
    assert.equal(k.agent.tap(), 'cut'); // her turn has about a second to go: it ends, and the note could go in at once
    const tapped = Date.now() - t0;
    await soon(async () => (await words(k)).includes(PASS), 12_000);
    await idleAtOnce(k);
    const went = w.at(/pass closes/) - tapped;
    assert.ok(went >= 1900 && went < 4000, `the note went in ${went} ms after the tap (the user's 2 s: #hearFirst)`);
    const pass = (await lines(k)).find((l) => l.text === PASS);
    assert.ok(pass?.voice && !pass.cut, 'said aloud, whole');
    assert.deepEqual(await shown(k), [[FOR_USER, false]], 'the cut note alone is shown');
  } finally {
    w.stop();
    await k.done();
  }
});

// The provider ends the reply a tap cut only when all of it would have played (real Gemini: 16 to 17 s after the tap, 2026-12-25), and nobody hears it: once its line is written it holds
// nothing, and the note's own text ends it there. annai's line goes ahead of the note: without it she went back to that reply first in 3 of 8 real runs.
const OVER = /^\[annai\] The user stopped you there: /;
test('a tap in the middle of a long reply, a note half a second later: it goes in once their 2 s are up, not when the rest of that reply is made, told that the reply is over, and is said once', async () => {
  const { k, t0, w } = await start({ note: false, turns: [{ said: 'It is a long story, told slowly, about the coast.', audio: tone(9) }, { said: PASS, audio: tone(0.8) }, OKAY] });
  try {
    await wait(800);
    assert.equal(k.agent.tap(), 'cut');
    const tapped = Date.now() - t0;
    await wait(500);
    await tell2(k);
    await soon(async () => (await words(k)).includes(PASS), 12_000);
    await idleAtOnce(k);
    const went = w.at(/pass closes/) - tapped;
    assert.ok(went >= 1900 && went < 4000, `the note went in ${went} ms after the tap`);
    assert.match(textsIn(k).at(-1) ?? '', new RegExp(`${OVER.source}[^\\n]*\\n<from_kokoro [^\\n]*pass closes`), "annai's line, then the note, as one text");
    assert.ok((await k.agent.live.sees()).told.some((/** @type {any} */ x) => OVER.test(x.text)), 'What each half sees shows it');
    const all = await lines(k);
    assert.deepEqual(all.map((l) => [l.voice, l.cut]), [[true, true], [true, false]], 'the cut line, and the note, said aloud, whole, once');
    assert.equal(all[1].text, PASS);
    assert.deepEqual([await shown(k), cues(k), k.server.connections().length], [[], [], 1], 'no card, nothing asked once more, the same session');
  } finally {
    w.stop();
    await k.done();
  }
});

test('a tap in the quiet after "Checking your notes.", her unspoken continuation all made long before the provider would end it: written whole as it is made, and the note goes in at their 2 s', async () => {
  const LONG = 'Nothing there, but the station is open until ten, and the shop beside it until nine.';
  const { k, t0, w } = await start({ turns: [LOOKS, { said: LONG, audio: tone(12), delayMs: 1500 }, { said: PASS, audio: tone(0.8) }, OKAY] });
  try {
    await wait(1500);
    assert.equal(k.agent.tap(), 'cut');
    const tapped = Date.now() - t0;
    await wait(500);
    await tell2(k);
    await soon(async () => (await words(k)).includes(PASS), 15_000);
    await idleAtOnce(k);
    const went = w.at(/pass closes/) - tapped;
    assert.ok(went >= 1900 && went < 4000, `the note went in ${went} ms after the tap; the provider would end the continuation some 12 s after it began`);
    assert.match(textsIn(k).at(-1) ?? '', new RegExp(`${OVER.source}[^\\n]*\\n<from_kokoro [^\\n]*pass closes`), "annai's line, then the note, as one text");
    const all = await lines(k);
    assert.deepEqual(all.map((l) => [l.text, l.voice, l.cut]), [['Hello there.', true, false], ['Checking your notes.', true, false], [LONG, false, false], [PASS, true, false]]);
    assert.deepEqual([await shown(k), cues(k), k.server.connections().length], [[[FOR_USER, false]], [], 1], 'the note she was answering on its silent card, nothing asked once more, the same session');
  } finally {
    w.stop();
    await k.done();
  }
});

// A browser's player says late how much it played (its report comes back as a message), so all-made can come first: the stream's own end says what was heard.
test('a tap as the last of her sounding reply is being made, her player late to say how much it played: the line is still cut where it was heard', async () => {
  const LONG = 'It is a long story, told slowly, about the coast and the old road along it, and it ends at the pier.';
  const { k, w } = await quietSession([{ said: LONG, audio: tone(6), gap: { at: 96_000, ms: 2000 } }, OKAY]);
  try {
    const open = k.platform.player.stream.bind(k.platform.player);
    k.platform.player.stream = (/** @type {any} */ o) => {
      const s = open(o);
      return { ...s, done: s.done.then(async (/** @type {any} */ r) => { await wait(800); return r; }) };
    };
    await k.agent.send('Tell me about the coast.');
    await soon(async () => k.agent.live.view.name === 'speaking', 6000);
    await wait(1600);
    assert.equal(k.agent.tap(), 'cut'); // the rest of it, and that it is all made, come 0.4 s on
    await soon(async () => (await words(k)).length === 2, 8000);
    const line = (await lines(k))[1];
    assert.ok(line.cut && line.text.length < LONG.length / 2, line.text);
  } finally {
    w.stop();
    await k.done();
  }
});

test('a tap in the quiet after "Checking your notes.", her unspoken continuation half made when their 2 s are up: it is written whole, and the note goes in after it', async () => {
  const LONG = 'Nothing there, but the station is open until ten, and the shop beside it until nine.';
  const { k, t0, w } = await start({ turns: [LOOKS, { said: LONG, audio: tone(4), delayMs: 1500, gap: { at: 96_000, ms: 2500 } }, { said: PASS, audio: tone(0.8) }, OKAY] });
  try {
    await wait(1500);
    assert.equal(k.agent.tap(), 'cut');
    await wait(500);
    await tell2(k);
    await soon(async () => (await words(k)).includes(PASS), 15_000);
    await idleAtOnce(k);
    const all = await lines(k);
    assert.deepEqual(all.map((l) => [l.text, l.voice, l.cut]), [['Hello there.', true, false], ['Checking your notes.', true, false], [LONG, false, false], [PASS, true, false]]);
    assert.ok(w.at(/pass closes/) >= (await lineAt(k, t0, LONG)) - 100, 'after her unspoken continuation');
    assert.ok(textsIn(k).some((x) => OVER.test(x)), 'the provider still has it to end, so annai\'s line goes ahead of the note');
  } finally {
    w.stop();
    await k.done();
  }
});

// Whatever goes in first over a reply their tap stopped says so, not only a note that waited (live.js #text): a line of theirs, an urgent note or watch, a piece annai says itself.
const STORY = { said: 'It is a long story, told slowly, about the coast.', audio: tone(9) };
/** The texts that went in after the tap, each as whether annai's line opens it and where its own words are. @param {any} k @param {RegExp} own */
const openings = (k, own) => textsIn(k).filter((x) => own.test(x)).map((x) => [(x.match(/The user stopped you there/g) ?? []).length, OVER.test(x)]);
const BRIDGE = { watch: 'plan:kestrel:near', text: 'Coming up is Kestrel Bridge.', prepared: { path: '/trip/plan/kestrel.json', title: 'Kestrel Bridge' } };
/** @param {any} k */
const urgentWatch = (k) => k.agent.wake({ kind: 'trigger', text: 'Leave now', fallbacks: [{ watch: 'ferry', text: 'Leave now for the ferry.' }], urgent: true });
/** @param {any} k */
const urgentNote = (k) => k.agent.channel.send('kokoro', 'Tell the user the pass closes at nine.', 'immediate', 'tool', undefined, undefined, PASS);
// A reply that also showed a card, told Kokoro or put buttons up: annai ends that turn itself once all of it is made (live.js #endNow), while the provider has it open and its voice plays.
const CALLS = { show: { card: { title: 'The coast', text: 'Cliffs and a pier.' } }, tell_kokoro: { text: 'Which places are near?' }, ask: { question: 'Shall I go on?', options: ['Yes', 'No'] } };
/** @param {keyof typeof CALLS} name */
const calling = (name) => ({ ...STORY, tool: { name, args: CALLS[name] } });
/** @typedef {[string, { does: (k: any) => unknown, in: RegExp, route?: string, after?: number, reply?: object }]} Goes */
for (const [what, o] of /** @type {Goes[]} */ ([
  ['a line they type', { does: (k) => k.agent.send('Is the station open?'), in: /Is the station open/ }],
  ...Object.keys(CALLS).map((name) => /** @type {Goes} */ ([`a line they type, the reply having called ${name},`, { does: (/** @type {any} */ k) => k.agent.send('Is the station open?'), in: /Is the station open/, reply: calling(/** @type {keyof typeof CALLS} */ (name)) }])),
  ["Kokoro's note that waited, the reply having called show,", { does: tell2, in: /pass closes/, reply: calling('show') }],
  ["a line they type, on the phone's speaker", { does: (k) => k.agent.send('Is the station open?'), in: /Is the station open/, route: 'speaker' }],
  ["Kokoro's immediate note", { does: urgentNote, in: /pass closes/ }],
  ["annai's urgent reminder", { does: urgentWatch, in: /Leave now/ }],
  ['a piece annai says itself, once their 2 s are over', { does: (k) => k.agent.remind([BRIDGE], k.trip, { aloud: true }), in: /Kestrel Bridge/, after: 2300 }],
])) {
  test(`${what} goes in over a long reply a tap stopped: annai's line that the reply is over goes first, once, and not with what goes in next`, async () => {
    const { k, w } = await start({ note: false, turns: [o.reply ?? STORY, YES, OKAY], ...(o.route ? { route: o.route } : {}) });
    try {
      await wait(800);
      assert.equal(k.agent.tap(), 'cut');
      await wait(o.after ?? 300);
      assert.equal(k.server.ended(), 0, 'the provider still has the reply open');
      await o.does(k);
      await soon(async () => openings(k, o.in).length === 1, 5000);
      assert.deepEqual(openings(k, o.in), [[1, true]], textsIn(k).join('\n'));
      assert.ok((await k.agent.live.sees()).told.some((/** @type {any} */ x) => OVER.test(x.text)), 'What each half sees shows it');
      await soon(async () => (await words(k)).includes(YES.said), 8000);
      await idleAtOnce(k, HIS);
      await k.agent.send('And the shop?');
      await soon(async () => (await words(k)).includes(OKAY.said), 8000);
      assert.deepEqual(openings(k, /And the shop/), [[0, false]], 'her answer to it was no reply they stopped');
      assert.equal(k.server.connections().length, 1, 'the same session');
    } finally {
      w.stop();
      await k.done();
    }
  });
}

test('a tap on a reply that showed a card, still sounding after the provider ended it: a line they type says nothing of a stopped reply', async () => {
  const { k, w } = await start({ note: false, turns: [{ ...calling('show'), endAt: 900 }, YES, OKAY] });
  try {
    await wait(1500);
    assert.equal(k.server.ended(), 1, 'the provider ended it');
    assert.equal(k.agent.tap(), 'cut');
    await wait(300);
    await k.agent.send('Is the station open?');
    await soon(async () => openings(k, /Is the station open/).length === 1, 5000);
    assert.deepEqual(openings(k, /Is the station open/), [[0, false]], textsIn(k).join('\n'));
    await soon(async () => (await words(k)).includes(YES.said), 8000);
  } finally {
    w.stop();
    await k.done();
  }
});

test('a photo they send over a reply a tap stopped: the photo, then annai\'s line that the reply is over and their line, as one text', async () => {
  const { k, w } = await start({ note: false, turns: [STORY, YES, OKAY] });
  try {
    await k.ws.write(k.trip, '/files/p.webp', new Uint8Array([1, 2, 3]), { author: 'user', type: 'image/webp' });
    await wait(800);
    assert.equal(k.agent.tap(), 'cut');
    await k.agent.send('What is this?', { photos: [{ path: '/trip/files/p.webp' }] });
    await soon(async () => openings(k, /What is this/).length === 1, 5000);
    assert.deepEqual(openings(k, /What is this/), [[1, true]]);
    const parts = k.server.received().flatMap((/** @type {any} */ m) => (m.clientContent?.turns ?? []).flatMap((/** @type {any} */ t) => t.parts.map((/** @type {any} */ p) => (p.text ? 'text' : 'photo'))));
    assert.deepEqual(parts, ['photo', 'text']);
    await soon(async () => (await words(k)).includes(YES.said), 8000);
  } finally {
    w.stop();
    await k.done();
  }
});

test('a line typed while she looks something up, then a tap in what she found: it goes in once their 2 s are over, after annai\'s line that the reply is over', async () => {
  const LONG = 'Nothing there, but the station is open until ten, and the shop beside it until nine.';
  const { k, w } = await start({ note: false, turns: [LOOKS, { said: LONG, audio: tone(12), delayMs: 1500 }, YES, OKAY] });
  try {
    await wait(1200);
    await k.agent.send('Is the station open?');
    await wait(200);
    assert.deepEqual(textsIn(k), [], 'it waits for what she looks up');
    assert.equal(k.agent.tap(), 'cut');
    await soon(async () => openings(k, /Is the station open/).length === 1, 8000);
    assert.ok((await words(k)).includes(LONG), 'what she found is written, whole');
    assert.deepEqual(openings(k, /Is the station open/), [[1, true]], textsIn(k).join('\n'));
    await soon(async () => (await words(k)).includes(YES.said), 8000);
  } finally {
    w.stop();
    await k.done();
  }
});

// "Let me check." is no answer she could go back to, and what she looks up is still theirs to hear (they asked it): told that the reply is over, she could leave it out.
test('a line typed as they tap past a look-up that still runs: nothing says that the reply is over, as what she looks up may still be told', async () => {
  const { k, w } = await quietSession([LOOKS, YES, OKAY]);
  /** @type {() => void} */
  let release = () => {};
  try {
    const koe = k.agent.koe;
    const call = koe.liveCall.bind(koe);
    let running = false;
    koe.liveCall = async (/** @type {any[]} */ ...a) => {
      running = true;
      await new Promise((r) => { release = () => r(undefined); });
      return call(.../** @type {[any, string]} */ (a));
    };
    await k.agent.send('What reminders do I have?');
    await until(() => running, 5000);
    await wait(300);
    assert.equal(k.agent.tap(), 'cut');
    await k.agent.send('Is the station open?');
    await soon(async () => openings(k, /Is the station open/).length === 1, 5000);
    assert.deepEqual(openings(k, /Is the station open/), [[0, false]], textsIn(k).join('\n'));
  } finally {
    release();
    w.stop();
    await k.done();
  }
});

test('a tap on "Checking your notes." that annai has ended early and the provider has not: a typed line says nothing of a stopped reply', async () => {
  const { k, w } = await start({ note: false, turns: [{ ...LOOKS, audio: tone(6), endAt: 5000 }, { ...CONT, delayMs: 6000 }, YES, OKAY] });
  try {
    await wait(900);
    assert.equal(k.server.ended(), 0, 'the provider still has it open');
    assert.equal(k.agent.tap(), 'cut');
    await wait(100);
    await k.agent.send('Is the station open?');
    await soon(async () => textsIn(k).some((x) => /Is the station open/.test(x)), 8000);
    const sent = textsIn(k).find((x) => /Is the station open/.test(x));
    assert.ok(!/stopped you there/.test(sent), sent);
  } finally {
    w.stop();
    await k.done();
  }
});

for (const [what, cuts] of /** @type {[string, (k: any) => unknown][]} */ ([
  ['a line they type over her voice', () => {}],
  ["a line they type over a piece of annai's that cut her", (k) => k.agent.remind([BRIDGE], k.trip, { aloud: true })],
])) {
  test(`${what}: no tap stopped her, so nothing says one did`, async () => {
    const { k, w } = await start({ note: false, turns: [STORY, YES, OKAY] });
    try {
      await wait(800);
      await cuts(k);
      await k.agent.send('Is the station open?');
      await soon(async () => textsIn(k).some((x) => /Is the station open/.test(x)), 8000);
      assert.ok(!textsIn(k).some((x) => /stopped you there/.test(x)), textsIn(k).join('\n'));
    } finally {
      w.stop();
      await k.done();
    }
  });
}

// OpenAI Realtime stops a reply when it is told to (response.cancel); Gemini Live has nothing to tell it by, so there her reply is made to its end, written and not heard
// (above). So a tap tells the provider with nothing of hers sounded yet too: before, her reply ran on there, paid for, and what the user typed next waited behind it.
// The stand-in is made from OpenAI's own documentation (developers.openai.com, the Realtime client and server events, read 2026-12-24): no key was at hand, so none of
// this has been run against the real service.
const OPENAI = { live: { type: 'openai-realtime' }, pace: 0.05 };
/** What annai sent OpenAI of one type. @param {any} k @param {string} type */
const told = (k, type) => k.server.received().filter((/** @type {any} */ m) => m.type === type);

test('OpenAI Realtime: a tap while her answer to a lookup is being made, none of it come, cancels it there: it is never written, what she said before stays heard whole, and a note that waits goes in once the user\'s 2 s pass', async () => {
  const { k, t0, w } = await start({ ...OPENAI, turns: [LOOKS, CONT, { said: PASS, audio: tone(0.8) }, OKAY] });
  try {
    await wait(1500);
    assert.equal(k.agent.live.view.name, 'thinking', 'nothing of the answer has come');
    const host = k.agent.live.c;
    const { changed } = host;
    /** What Kokoro, who waits while she owes them an answer, is told at each change. @type {boolean[]} */
    const owes = [];
    host.changed = () => { owes.push(k.agent.live.owesAnswer); changed(); };
    assert.equal(k.agent.tap(), 'cut');
    const tapped = Date.now() - t0;
    await wait(500);
    assert.equal(owes.at(-1), false, 'she owes no answer once OpenAI has ended the reply, and Kokoro hears of it then');
    host.changed = changed;
    await tell2(k);
    await soon(async () => (await words(k)).includes(PASS), 12_000);
    await idleAtOnce(k);
    assert.equal(told(k, 'response.cancel').length, 1, 'cancelled, once');
    assert.deepEqual(told(k, 'conversation.item.truncate'), [], '"Checking your notes." was heard whole');
    const went = w.at(/pass closes/) - tapped;
    assert.ok(went >= 1900 && went < 4000, `the note went in ${went} ms after the tap: it waits for the user's 2 s, not 8 s for an answer that isn't coming`);
    assert.deepEqual((await lines(k)).map((l) => [l.text, l.voice, l.cut]), [['Hello there.', true, false], ['Checking your notes.', true, false], [PASS, true, false]]);
    assert.deepEqual(await shown(k), [[FOR_USER, false]], 'the note she was answering, on a silent card');
  } finally {
    w.stop();
    await k.done();
  }
});

test('OpenAI Realtime: what the user types after that tap goes in at once, not behind the reply it cancelled', async () => {
  const { k, t0, w } = await start({ ...OPENAI, note: false, turns: [LOOKS, CONT, YES] });
  try {
    await wait(1500);
    assert.equal(k.agent.tap(), 'cut');
    const tapped = Date.now() - t0;
    await k.agent.send('Is the station open?');
    await soon(async () => (await words(k)).includes(YES.said), 8000);
    await idleAtOnce(k);
    const went = w.at(/Is the station open/) - tapped;
    assert.ok(went < 1000, `it went in ${went} ms after the tap; the reply had 1.5 s or more to go`);
    const yes = (await lines(k)).find((l) => l.text === YES.said);
    assert.ok(yes?.voice && !yes.cut, 'answered aloud');
  } finally {
    w.stop();
    await k.done();
  }
});

test('OpenAI Realtime: a tap while her words are in and her voice still waits for the user\'s pause cancels the reply, and OpenAI is told none of it was heard', async () => {
  const SAY = 'The pier is open until nine tonight.';
  const k = await liveKit([{ said: SAY, audio: tone(3) }, OKAY], { ...OPENAI, pace: 1, agent: { secondMs: 1000 } });
  try {
    await k.voice.unlock();
    k.voice.route = async () => 'speaker';
    k.platform.streamSpeed = 1;
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await until(() => k.agent.live.view.name === 'thinking', 6000);
    await wait(100); // her words, behind her first sound; her voice waits 1.2 s from the end of the user's
    assert.equal(k.agent.tap(), 'cut');
    await soon(async () => (await words(k)).length === 1, 6000);
    assert.equal(told(k, 'response.cancel').length, 1);
    assert.deepEqual(told(k, 'conversation.item.truncate').map((/** @type {any} */ m) => m.audio_end_ms), [0]);
    assert.deepEqual((await lines(k)).map((l) => [l.text, l.voice, l.cut]), [[`${SAY}✂`, false, true]], 'what had come of it is written, marked cut, and not heard');
    assert.equal(k.platform.streams.length, 0, 'nothing sounded');
  } finally {
    await k.done();
  }
});

test('OpenAI Realtime: a tap once her first sound is in and before her first word cancels the reply, and what the user asked stays a line of theirs, never one she let go', async () => {
  // A sound with no words stands in for the moment before the first word: OpenAI's documentation gives no order for the two.
  const k = await liveKit([{ heard: 'Where should we eat?', audio: tone(3) }, OKAY], { ...OPENAI, pace: 1, agent: { secondMs: 125 } });
  try {
    await k.voice.unlock();
    k.voice.route = async () => 'speaker';
    k.platform.streamSpeed = 1;
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await until(() => k.agent.live.view.name === 'thinking', 6000);
    assert.equal(k.agent.tap(), 'cut');
    await wait(1500); // past the 8 s of a turn with no answer, 125 ms each here
    assert.equal(told(k, 'response.cancel').length, 1);
    assert.deepEqual(told(k, 'conversation.item.truncate').map((/** @type {any} */ m) => m.audio_end_ms), [0], 'her sound came, and none of it was played');
    assert.deepEqual((await k.events(['heard'])).map((/** @type {any} */ e) => [e.data.text, Boolean(e.data.dismissed)]), [['Where should we eat?', false]]);
    assert.deepEqual((await k.events(['error'])).map((/** @type {any} */ e) => e.data.kind), [], 'no silence is noted');
    assert.equal(k.agent.live.state, 'open');
  } finally {
    await k.done();
  }
});

test('OpenAI Realtime: the Stop while her answer to a lookup is being made cancels it there before the session closes', async () => {
  const { k, w } = await start({ ...OPENAI, note: false, turns: [LOOKS, CONT, OKAY] });
  try {
    await wait(1500);
    k.agent.stop();
    await soon(async () => k.server.openCount() === 0, 5000);
    assert.equal(k.agent.live.state, 'closed');
    assert.equal(told(k, 'response.cancel').length, 1);
  } finally {
    w.stop();
    await k.done();
  }
});

test('OpenAI Realtime: a line typed before the tap, behind the reply the tap cuts, is still waited for: its answer is written, not spoken, and a note that waits goes in after it', async () => {
  const { k, t0, w } = await start({ ...OPENAI, pace: 1, note: false, turns: [{ said: 'The pier is open until nine tonight.', audio: tone(4) }, { ...YES, delayMs: 3500 }, { said: PASS, audio: tone(0.8) }, OKAY] });
  try {
    await wait(300);
    await k.agent.send('Is the station open?');
    await wait(100);
    assert.equal(k.agent.tap(), 'cut');
    await tell2(k);
    await soon(async () => (await words(k)).includes(PASS), 15_000);
    await idleAtOnce(k, HIS);
    const all = await lines(k);
    assert.deepEqual(all.slice(1).map((l) => [l.text, l.voice, l.cut]), [[YES.said, false, false], [PASS, true, false]]);
    assert.ok(w.at(/pass closes/) >= (await lineAt(k, t0, YES.said)) - 100, 'one input at a time: the note waits for the answer to their line');
  } finally {
    w.stop();
    await k.done();
  }
});

// The response.done of the reply a tap cancelled comes behind all of it that was already sent: on a slow link, later than the 2 s the user gets for a first word
// (#holdForUser), after which nothing but that end is left to let what waits go in. The stand-in's cancelLagMs gives that late end.
const LATE = { ...OPENAI, server: { cancelLagMs: 2600 } };
const PIER = { said: 'The pier is open until nine tonight.', audio: tone(4) };

for (const [what, o] of /** @type {[string, any][]} */ ([
  ['a note that waits, the tap in the quiet after "Checking your notes."', { turns: [LOOKS, CONT, { said: PASS, audio: tone(0.8) }, OKAY], at: 1500, send: tell2, says: PASS, in: /pass closes/ }],
  ['a line typed behind the look-up', { turns: [LOOKS, CONT, YES], at: 1200, before: (/** @type {any} */ k) => k.agent.send('Is the station open?'), says: YES.said, in: /Is the station open/ }],
  ['a note that waits, the tap in the middle of her voice', { turns: [PIER, { said: PASS, audio: tone(0.8) }, OKAY], pace: 1, at: 800, send: tell2, says: PASS, in: /pass closes/ }],
])) {
  test(`OpenAI Realtime: the end of the reply a tap cut comes late: ${what} goes in when it does`, async () => {
    const { k, t0, w } = await start({ ...LATE, ...(o.pace ? { pace: o.pace } : {}), note: false, turns: o.turns });
    try {
      await wait(o.at);
      await o.before?.(k);
      await wait(300);
      assert.equal(k.agent.tap(), 'cut');
      const tapped = Date.now() - t0;
      await o.send?.(k);
      await soon(async () => (await words(k)).includes(o.says), 10_000);
      await idleAtOnce(k, HIS);
      const went = w.at(o.in) - tapped;
      assert.ok(went >= 2500 && went < 4500, `it went in ${went} ms after the tap; the end came 2600 ms after it`);
    } finally {
      w.stop();
      await k.done();
    }
  });
}

// The look-up's answer comes after the reply that called for it: the end of that reply, cut, is not the end of the wait for it.
for (const [what, o] of /** @type {[string, any][]} */ ([
  ['and ends at once', { turns: [{ ...LOOKS, audio: tone(4) }, CONT], at: 600 }],
  // Her sound over, annai has ended that turn itself (TURN_END_S past it, for a provider whose own end never comes) before the provider's end comes.
  ['and ends only after annai has ended that turn itself', { turns: [LOOKS, CONT], at: 200, server: { cancelLagMs: 3500 } }],
])) {
  test(`OpenAI Realtime: a tap while the reply that called a look-up is still being made, ${what}: the look-up's answer is written, not spoken, and a note that waits goes in after it`, async () => {
    const { k, t0, w } = await start({ ...OPENAI, pace: 1, note: false, turns: [...o.turns, { said: PASS, audio: tone(0.8) }, OKAY], ...(o.server ? { server: o.server } : {}) });
    try {
      await wait(o.at);
      assert.equal((await k.events(['tool.result'])).length, 1, 'the look-up is answered, its reply still being made');
      assert.equal(k.agent.tap(), 'cut');
      await tell2(k);
      await soon(async () => (await words(k)).includes(PASS), 15_000);
      await idleAtOnce(k);
      const cont = (await lines(k)).find((l) => l.text === CONT.said);
      assert.deepEqual([cont?.voice, cont?.cut], [false, false], 'written, not spoken');
      assert.ok(w.at(/pass closes/) >= (await lineAt(k, t0, CONT.said)) - 100, 'one input at a time: the note waits for it');
    } finally {
      w.stop();
      await k.done();
    }
  });
}

// The look-up outlasts the reply that called it: that reply has ended by itself, so the one the tap cuts is the answer's, and no answer is to come.
test('OpenAI Realtime: a tap while the answer to a look-up that outlasted the reply calling it is being made: nothing waits for that answer', async () => {
  const { k, t0, w } = await quietSession([LOOKS, CONT, { said: PASS, audio: tone(0.8) }, OKAY], OPENAI);
  try {
    const koe = k.agent.koe;
    const call = koe.liveCall.bind(koe);
    koe.liveCall = async (/** @type {any[]} */ ...a) => {
      await wait(1500);
      return call(.../** @type {[any, string]} */ (a));
    };
    await k.agent.send('What reminders do I have?');
    await soon(async () => told(k, 'conversation.item.create').some((/** @type {any} */ m) => m.item.type === 'function_call_output'), 8000);
    await wait(500);
    assert.equal(k.agent.tap(), 'cut');
    const tapped = Date.now() - t0;
    await tell2(k);
    await soon(async () => (await words(k)).includes(PASS), 15_000);
    await idleAtOnce(k, HIS);
    const went = w.at(/pass closes/) - tapped;
    assert.ok(went >= 1900 && went < 4000, `the note went in ${went} ms after the tap: the user's 2 s, not the 8 s of an answer that isn't coming`);
  } finally {
    w.stop();
    await k.done();
  }
});

// OpenAI applies what was heard to the newest reply's audio: what was heard of the one playing when that is the newest, and nothing of one waiting behind it.
const CUTS = /** @type {[string, (k: any) => unknown][]} */ ([['taps her', (k) => k.agent.tap()], ['speaks over her', speaks]]);
for (const [how, cuts] of CUTS) {
  test(`OpenAI Realtime: the user ${how} while her reply is still being made: OpenAI is told how much of it was heard`, async () => {
    const { k, w } = await start({ ...OPENAI, pace: 1, note: false, turns: [PIER, OKAY] });
    try {
      await wait(800);
      await cuts(k);
      await soon(async () => told(k, 'conversation.item.truncate').length === 1, 8000);
      const [{ audio_end_ms: heard }] = told(k, 'conversation.item.truncate');
      assert.ok(heard > 0 && heard < 4000, `${heard} ms of 4000`);
    } finally {
      w.stop();
      await k.done();
    }
  });

  test(`OpenAI Realtime: the user ${how} while the answer to a line typed meanwhile waits behind her voice: OpenAI is told none of that one was heard`, async () => {
    const { k, w } = await start({ ...OPENAI, note: false, turns: [PIER, { said: 'Yes, the station is open until ten.', audio: tone(4) }, OKAY] });
    try {
      await wait(400);
      await k.agent.send('Is the station open?');
      await wait(600);
      await cuts(k);
      await soon(async () => told(k, 'conversation.item.truncate').length === 2, 8000);
      const [playing, waiting] = told(k, 'conversation.item.truncate').map((/** @type {any} */ m) => m.audio_end_ms);
      assert.ok(playing > 0, `the one playing was heard so far: ${playing} ms`);
      assert.equal(waiting, 0, 'the one behind it was never played');
    } finally {
      w.stop();
      await k.done();
    }
  });
}

test('OpenAI Realtime: the user speaks over her while the next reply has sound and no word yet: OpenAI is told none of that one was heard', async () => {
  // A quarter of the pace: her first reply is all made 1 s in, with 3 s of its voice to go, and the typed line's answer is being made behind it.
  const { k, w } = await start({ ...OPENAI, pace: 0.25, note: false, turns: [PIER, { audio: tone(4) }, OKAY] });
  try {
    await wait(400);
    await k.agent.send('Is the station open?');
    await wait(900);
    speaks(k);
    await soon(async () => told(k, 'conversation.item.truncate').length === 2, 8000);
    const [playing, unheard] = told(k, 'conversation.item.truncate').map((/** @type {any} */ m) => m.audio_end_ms);
    assert.ok(playing > 0, `the one playing was heard so far: ${playing} ms`);
    assert.equal(unheard, 0, 'the one behind it was never played');
  } finally {
    w.stop();
    await k.done();
  }
});

// Her turn with a call, which annai has ended itself, is still sounding; the typed line interrupts it, and the tap comes before Gemini's `interrupted`.
test('a tap before the `interrupted` a typed line brought is in: the line is still waited for, and a note that waits goes in after its answer', async () => {
  const ASKS = { said: 'I will ask Kokoro about that.', audio: tone(4), tool: { name: 'tell_kokoro', args: { text: 'Where can we eat?' } }, endAt: 6000 };
  const { k, t0, w } = await start({ pace: 0.1, note: false, turns: [ASKS, { ...YES, delayMs: 3500 }, { said: PASS, audio: tone(0.8) }, OKAY] });
  const send = WebSocket.prototype.send;
  try {
    await wait(1000);
    let did = '';
    // The tap as soon as the line has left, before anything can be read off the socket.
    WebSocket.prototype.send = function (d) {
      send.call(this, d);
      if (!did && String(d).includes('Is the station open')) {
        did = 'sent';
        queueMicrotask(() => { did = String(k.agent.tap()); });
      }
    };
    await k.agent.send('Is the station open?');
    await soon(async () => did === 'cut', 5000);
    await tell2(k);
    await soon(async () => (await words(k)).includes(PASS), 25_000);
    await idleAtOnce(k, HIS);
    assert.ok(w.at(/pass closes/) >= (await lineAt(k, t0, YES.said)) - 100, 'one input at a time: the note waits for the answer to their line');
  } finally {
    WebSocket.prototype.send = send;
    w.stop();
    await k.done();
  }
});

test('with no tap, the end of a turn an urgent note cut (Gemini Live) ends no wait: the note, asked while her lookup runs and answered by nothing, goes to a fresh session', async () => {
  const URGENT = 'Tell the user the fuel station ahead is open until ten tonight.';
  const k = await liveKit([{ tool: { name: 'watch_list', args: {} }, noEnd: true }, { silent: true }, { said: FOR_USER, audio: tone(0.3) }], { agent: { secondMs: 125 } });
  try {
    await k.voice.unlock();
    // The lookup's answer goes in once the note has, and before Gemini's `interrupted` for the turn the note met has come back: setImmediate runs before the next read of a socket.
    const koe = k.agent.koe;
    const call = koe.liveCall.bind(koe);
    const noteIn = () => k.server.received().some((/** @type {any} */ m) => JSON.stringify(m.clientContent ?? '').includes('until ten tonight'));
    let running = false;
    koe.liveCall = async (/** @type {any[]} */ ...a) => {
      const out = await call(.../** @type {[any, string]} */ (a));
      running = true;
      while (!noteIn()) await new Promise((r) => { setImmediate(r); });
      return out;
    };
    await k.agent.send('What reminders do I have?');
    await until(() => running, 5000);
    await k.agent.channel.send('kokoro', URGENT, 'immediate', 'tool', undefined, undefined, FOR_USER);
    await soon(async () => (await words(k)).includes(FOR_USER), 10_000);
    assert.equal(k.server.connections().length, 2, 'asked again, in a fresh session');
  } finally {
    await k.done();
  }
});

// Haiku, slice a: the dock says Thinking… beside its Stop from the moment an urgent note is sent, before she has begun. The Stop there closes the session
// (nothing of hers is begun to stop), and the note, which a close would hand back to wait for the next session, is shown on a silent card: the card stands
// (the user's picks of 2026-11-12 and, for the Stop's button, 2026-11-30).
test('the Stop after Kokoro\'s immediate note went in and before she has begun: the note is shown on a silent card, not kept for the next session', async () => {
  const { k, w } = await quietSession([{ said: 'The station is open until ten.', audio: tone(0.8), delayMs: 4000 }, OKAY]);
  try {
    await k.agent.channel.send('kokoro', 'Tell the user the fuel station ahead is open until ten tonight.', 'immediate', 'tool', undefined, undefined, FOR_USER);
    await wait(500);
    assert.equal(k.agent.live.view.name, 'thinking');
    const micBefore = micOpens(k);
    k.agent.stop();
    await idleAtOnce(k);
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    assert.deepEqual(await shown(k), [[FOR_USER, false]], 'the note, on a silent card');
    assert.equal(k.agent.live.owing, false, 'nothing is kept for the next session');
  } finally {
    w.stop();
    await k.done();
  }
});

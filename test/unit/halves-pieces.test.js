// Plan ahead, part 1: a piece Shiori wrote ahead, said by annai as written: the card, the voice and the entry (Agent.remind), and with two halves and
// a live session (Halves.remind, LiveKoe), docs/superpowers/specs/2026-11-30-plan-ahead-design.md §5 and §6.2. Made-up places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, idleAtOnce } from './agent-kit.js';
import { liveKit, texts, soon, tone, got } from './koe-live-kit.js';
import { textsIn } from './live-flight-kit.js';
import { clip, quiet as hush, cat } from './voice-kit.js';
import { sayPiece } from '../../src/ui/screens/item.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { AHEAD_DIR, aheadKey, wantedAhead } from '../../src/core/voice/ahead.js';
import { planWatches } from '../../src/core/live/plan-watches.js';
import { setWords, key } from '../../src/core/l10n.js';
import { record } from '../../src/core/agent/log.js';

const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const PIECE = 'Coming up is Kestrel Bridge, the long white arch over the gorge. Look left as you cross.';
const PREPARED = { path: '/trip/plan/kestrel.json', title: 'Kestrel Bridge' };
const piece = (text = PIECE) => ({ watch: 'plan:kestrel:near', text, prepared: PREPARED });
const TOLD = /annai has just said this to the user itself, word for word, written ahead for \\"Kestrel Bridge\\": \\"Coming up is Kestrel Bridge/;
/** What annai's voice said, whole: it says a text sentence by sentence. @param {any} k */
const voiced = (k) => k.said.join(' ');
/**
 * Her second turn waits behind the first, which is still sounding: the stand-in has sent both whole, and the page, on a local socket in this process, has them
 * a moment later. 50 ms, because the page held the second turn 0.2 to 0.5 ms after the stand-in sent it (5 runs at a load average of about 25, a probe of fix
 * round 2's second opinion), and the nearest measure of a socket's delay under load is koe-live-kit.js's first wait, 2.3 ms at light load and 47.8 ms at a load
 * average of about 155. If the page were slower still, the second turn would not yet wait when the piece comes, and the test's order check (the waiting line whole, first)
 * would fail, not pass with less checked. @param {any} k
 */
const secondWaits = async (k) => {
  await soon(async () => k.server.ended() >= 2);
  await new Promise((r) => setTimeout(r, 50));
};
/** Kokoro's words for the user with its note. */
const FOR_USER = 'The diner closes at three today.';
/** A second piece, of another item, due in the same look. */
const GULL = { watch: 'plan:gull:near', text: 'Gull Point: the seals haul out on the rocks below.', prepared: { path: '/trip/plan/gull.json', title: 'Gull Point' } };
/** The stand-in answers the told text as a real Gemini did (12 of 12 and 4 of 4, the real check): already_told. */
const answersTold = { onText: { match: /written ahead for/, turn: { tool: { name: 'already_told', args: {} } } } };
/** The text turns that told the session of a piece. @param {any} k */
const toldTurns = (k) => got(k, 'clientContent').filter((/** @type {any} */ m) => JSON.stringify(m).includes('written ahead for')).length;
/** Her already_told calls answered. @param {any} k */
const alreadyTold = async (k) => (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'already_told').length;
/** Everything settled, twice: a close's hand-on is a route, and the turn it starts. @param {any} k */
const quiet = async (k) => {
  for (let i = 0; i < 2; i++) {
    await new Promise((r) => setTimeout(r, 30));
    await idleAtOnce(k);
  }
};
/** The halves whose wake records in the trip's conversation carry these words ('one': Shiori as one). @param {any} k @param {string} words */
const wokeIn = async (k, words) => (await k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(k.trip, { types: ['wake'] })))
  .filter((/** @type {any} */ e) => JSON.stringify(e.data).includes(words)).map((/** @type {any} */ e) => e.data.half ?? 'one');

test('a prepared piece: a "Prepared by Shiori" card with the piece as plain words, said aloud once sound is unlocked, and an entry that keeps it as a piece (plan ahead, §5)', async () => {
  const k = await agentKit([[sleep]], { voice: {} });
  await k.voice.unlock();
  const said = await k.agent.remind([piece('Coming up is **Kestrel Bridge**: look left, at [the gorge](https://example.org/gorge).')], k.trip, { aloud: true });
  assert.equal(said, true);
  const card = k.notices.find((n) => n.title === 'Prepared by Shiori');
  assert.equal(card?.body, 'Coming up is Kestrel Bridge: look left, at the gorge.'); // marks gone, a link by its name
  await until(() => k.said.includes('Coming up is Kestrel Bridge: look left, at the gorge.'));
  const [entry] = await k.events(['reminder']);
  assert.deepEqual(entry.data, { watch: 'plan:kestrel:near', text: 'Coming up is **Kestrel Bridge**: look left, at [the gorge](https://example.org/gorge).', prepared: PREPARED, at: entry.data.at, aloud: true });
  assert.match(entry.data.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
});

test('with sound not unlocked (no tap in annai since it started), a piece shows on a silent card and its entry has no aloud: the record "Not heard" reads (plan ahead, §5; Q-BF 3)', async () => {
  const k = await agentKit([[sleep]], { voice: {} });
  assert.equal(k.voice.unlocked, false);
  const said = await k.agent.remind([piece()], k.trip, { aloud: true });
  assert.equal(said, false);
  assert.ok(k.notices.some((n) => n.title === 'Prepared by Shiori' && n.body === PIECE));
  await idleAtOnce(k);
  assert.ok(!voiced(k).includes('Kestrel'), 'not said');
  // Nor later: the tap that unlocks sound says nothing of a piece that came before it.
  await k.voice.unlock();
  await idleAtOnce(k);
  assert.ok(!voiced(k).includes('Kestrel'), 'not said after the tap either');
  const [entry] = await k.events(['reminder']);
  assert.equal(entry.data.aloud, undefined);
  assert.deepEqual(entry.data.prepared, PREPARED);
  // Another reminder (not a piece) keeps today's rule: written aloud with voice on, whatever the speaker does.
  await k.agent.remind([{ watch: 'w', text: 'Tea time.' }], k.trip);
  assert.equal((await k.events(['reminder'])).at(-1).data.aloud, true);
});

// The silent card's Say it (the user, 2026-12-24: "Yes, only on that card").
/** The pieces' cards. @param {any} k */
const pieceCards = (k) => k.notices.filter((/** @type {any} */ n) => n.title === 'Prepared by Shiori');
/** A phone that plays nothing before a tap (an iPhone's rule): the tap's silent clip takes a moment to start, and a clip before then is refused. @param {any} k @param {boolean} [ever] false: no tap lets it */
const needsTap = (k, ever = true) => {
  let may = false;
  const { play } = k.platform.player;
  k.platform.player.unlock = () => new Promise((r) => { setTimeout(() => r(may = ever), 30); });
  k.platform.player.play = (/** @type {any} */ clip, /** @type {any} */ o) => (may ? play(clip, o) : Promise.reject(Object.assign(new Error('Not before a tap.'), { name: 'NotAllowedError' })));
};
/** A tap on a card's own button, as the page gives it: sound is let play first, at the window (ui/unlock.js), then the button's work, in the same tap. @param {any} k @param {any} card */
const tapCard = (k, card) => {
  void k.voice.unlock();
  card.actions[0].run();
};
/** What the phone played. @param {any} k */
const played = (k) => k.platform.log.filter((/** @type {string} */ l) => l.startsWith('play '));

test("a piece's silent card has Say it: that one tap lets sound play and says the piece as written, once, and writes nothing, so its entry stays the silent one", async () => {
  const k = await agentKit([[sleep]], { voice: {} });
  needsTap(k);
  await k.agent.remind([piece()], k.trip, { aloud: true });
  const [card] = pieceCards(k);
  assert.deepEqual(card.actions?.map((/** @type {any} */ a) => a.label), ['Say it']);
  assert.equal(card.folds, true, 'it folds with the other pieces\' cards all the same');
  tapCard(k, card);
  await k.voice.speaker.quiet();
  assert.deepEqual(played(k), ['play m-say:Coming up is Kestrel Bridge, the long white arch over the gorge.', 'play m-say:Look left as you cross.']);
  assert.equal(voiced(k), PIECE);
  await idleAtOnce(k);
  const entries = await k.events(['reminder']);
  assert.deepEqual(entries.map((/** @type {any} */ e) => e.data), [{ watch: 'plan:kestrel:near', text: PIECE, prepared: PREPARED, at: entries[0].data.at }], 'one entry, with no aloud: "Not heard" stays, as after any Say it');
  assert.equal(k.notices.length, 1, 'no other card');
});

test("the silent card's Say it plays her voice kept for the piece, with no request, in the piece's own trip after another conversation is opened", async () => {
  const k = await agentKit([[sleep]], { voice: {} });
  needsTap(k);
  await k.ws.write(k.trip, AHEAD_DIR + (await aheadKey(/** @type {any} */ (await k.voice.firstVoice()), PIECE)), new TextEncoder().encode('kept piece'), { author: 'system', type: 'audio/mpeg' });
  await k.agent.remind([piece()], k.trip, { aloud: true });
  await k.agent.open(null); // the conversation outside any trip: the card still stands
  tapCard(k, pieceCards(k)[0]);
  await k.voice.speaker.quiet();
  assert.deepEqual(played(k), ['play kept piece']);
  assert.deepEqual(k.said, [], 'no voice was asked for it');
});

test('two pieces before the first tap: each silent card has its own Say it, and the second tapped while the first is being said is said after it', async () => {
  const k = await agentKit([[sleep]], { voice: { playMs: 100 } });
  needsTap(k);
  await k.agent.remind([piece(), GULL], k.trip, { aloud: true });
  const [first, second] = pieceCards(k);
  tapCard(k, first);
  await until(() => played(k).length === 1); // the first is sounding
  tapCard(k, second);
  await k.voice.speaker.quiet();
  assert.equal(voiced(k), `${PIECE} ${GULL.text}`);
});

test("Say it is on a piece's silent card only: not with voice off, nor on a piece that is said, an item's end line, another reminder, or Kokoro's answer", async () => {
  const end = { watch: 'plan:lunch:ended', text: 'Lunch: its planned time is over.', plan: { event: 'ended', title: 'Lunch', next: null, minutes: null, km: null, by: null, free: null } };
  const off = await agentKit([[sleep]], { voice: { mode: 'off' } });
  await off.agent.remind([piece()], off.trip, { aloud: true });
  const k = await agentKit([[sleep]], { voice: {} });
  await k.agent.remind([/** @type {any} */ (end), { watch: 'w', text: 'Tea time.' }], k.trip, { aloud: true });
  await k.agent.remind([{ watch: '', text: 'The diner closes at three.', answer: true }], k.trip, { silent: true });
  await k.voice.unlock();
  await k.agent.remind([piece()], k.trip, { aloud: true });
  assert.deepEqual([off.notices.length, k.notices.length], [1, 4]);
  for (const n of [...off.notices, ...k.notices]) assert.equal(n.actions, undefined, n.title);
});

test('a piece said by Say it and then stopped by a tap is no failure: no card says annai couldn\'t speak', async () => {
  const k = await agentKit([[sleep]], { voice: { playMs: 100 } });
  needsTap(k);
  await k.agent.remind([piece()], k.trip, { aloud: true });
  tapCard(k, pieceCards(k)[0]);
  await until(() => played(k).length === 1); // it sounds
  k.agent.stop(); // the sign's Stop
  await k.voice.speaker.quiet();
  await quiet(k); // a card that came would be out by now
  assert.equal(played(k).length, 1, 'the second sentence was never said');
  assert.equal(k.notices.length, 1, 'only the piece\'s own card');
});

test("a tap on Say it that nothing could say is told, in the words of a line of hers that couldn't be said", async () => {
  const down = await agentKit([[sleep]], { voice: {} });
  needsTap(down);
  down.llm.synthesize = async () => { throw new Error('no connection'); };
  await down.agent.remind([piece()], down.trip, { aloud: true });
  tapCard(down, pieceCards(down)[0]);
  await until(() => down.notices.length === 2);
  assert.equal(down.notices[1].title, "Shiori couldn't speak aloud");
  const refused = await agentKit([[sleep]], { voice: {} });
  needsTap(refused, false);
  await refused.agent.remind([piece()], refused.trip, { aloud: true });
  tapCard(refused, pieceCards(refused)[0]);
  await until(() => refused.notices.length === 2);
  assert.equal(refused.notices[1].title, 'Tap the screen so Shiori can speak');
});

test("with a live session open and sound not unlocked, a piece's silent card has Say it too: annai says the piece, and the session, told of the card, is told nothing more", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.3) }], { server: answersTold });
  try {
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await soon(async () => (await alreadyTold(k)) === 1);
    tapCard(k, pieceCards(k)[0]);
    await k.voice.speaker.quiet();
    assert.equal(voiced(k), PIECE);
    await quiet(k);
    assert.equal(toldTurns(k), 1);
    assert.equal(k.sessions.length, 1);
  } finally {
    await k.done();
  }
});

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
const LIGHTHOUSE = 'The lighthouse on the point was built in eighteen seventy, and its keeper lived there with his family for forty years.';
/** Both Say its: a tap on the piece's silent card, and one in the item's details. @type {[string, (k: any) => unknown][]} */
const SAY_ITS = [
  ["a piece's silent card", (k) => tapCard(k, pieceCards(k)[0])],
  ["an item's details", (k) => sayPiece({ voice: k.voice, store: k.store, agent: k.agent }, k.trip, PIECE, PREPARED)],
];
for (const [where, sayIt] of SAY_ITS) {
  for (const type of /** @type {const} */ (['gemini-live', 'openai-realtime'])) {
    test(`Say it in ${where} while she talks (${type}): her voice stops before annai says the piece, the session is told of it, and a note of Kokoro's that waited is said after it`, async () => {
      const k = await liveKit([{ said: LIGHTHOUSE, audio: tone(6) }, ...(type === 'openai-realtime' ? [{ tool: { name: 'already_told', args: {} } }] : []), { said: FOR_USER, audio: tone(0.3) }], { pace: 1, server: answersTold, live: { type }, voice: { playMs: 200 } });
      try {
        k.platform.streamSpeed = 1;
        await k.agent.remind([piece()], k.trip, { aloud: true }); // silent: no tap yet
        await k.voice.unlock(); // another tap in annai
        k.agent.send('Tell me about the lighthouse');
        await until(() => k.agent.live.view.name === 'speaking');
        await k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'append', 'tool', undefined, undefined, FOR_USER);
        await new Promise((r) => setTimeout(r, 400));
        const clips = overHers(k);
        const at = Date.now();
        void sayIt(k);
        await soon(async () => (await k.events(['out.speak'])).some((e) => e.data.text === FOR_USER), 10_000);
        assert.ok(Date.now() - at < 3000, `the note was said ${Date.now() - at} ms after the tap, her cut reply having had 5.6 s to go`);
        await k.voice.speaker.quiet();
        assert.deepEqual(clips, [['m-say:Coming up is Kestrel Bridge, the long white arch over the gorge.', false], ['m-say:Look left as you cross.', false]], 'the piece, whole, with her voice silent');
        assert.equal(textsIn(k).filter((x) => TOLD.test(x)).length, 1, 'told once');
        const said = (await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.text.endsWith('✂'), Boolean(e.data.voice)]);
        assert.deepEqual(said, [[true, true], [false, true]], 'her line up to where it was cut, and the note, aloud');
        assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.aloud), [undefined], 'Say it writes nothing: only the silent card\'s entry');
      } finally {
        await k.done();
      }
    });
  }

  test(`Say it in ${where} with a live session open and she silent: the piece is said, and the session is told nothing for it`, async () => {
    const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }], { server: answersTold });
    try {
      await k.agent.remind([piece()], k.trip, { aloud: true });
      await k.voice.unlock();
      k.agent.send('Hi');
      await soon(async () => (await k.events(['out.speak'])).length === 1);
      await idleAtOnce(k);
      void sayIt(k);
      await until(() => voiced(k) === PIECE);
      await quiet(k);
      assert.equal(toldTurns(k), 0);
      assert.equal(k.agent.live.state, 'open');
    } finally {
      await k.done();
    }
  });
}

test('Say it while what she is to say of a look-up is still to come: the piece is said, and her answer after it, aloud', async () => {
  const k = await liveKit([
    { said: 'Let me check.', audio: tone(0.8), tool: { name: 'watch_list', args: {} }, endAt: 900, andThen: true }, { said: FOR_USER, audio: tone(0.3), delayMs: 300 },
  ], { pace: 1, server: answersTold, voice: { playMs: 600 } });
  try {
    k.platform.streamSpeed = 1;
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await k.voice.unlock();
    k.agent.send('When does the diner close?');
    await until(() => k.agent.live.view.name === 'speaking');
    await new Promise((r) => setTimeout(r, 200));
    const clips = overHers(k);
    tapCard(k, pieceCards(k)[0]);
    await until(() => clips.length === 2);
    assert.ok(!(await k.events(['out.speak'])).some((e) => e.data.text === FOR_USER), 'it waits for the piece');
    await soon(async () => (await k.events(['out.speak'])).some((e) => e.data.text === FOR_USER && e.data.voice), 10_000);
    assert.deepEqual(clips.map(([, hers]) => hers), [false, false]);
  } finally {
    await k.done();
  }
});

test('her answer waits behind a piece they had said, and they tap Say it on another: both are said, and then her answer, aloud', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }, { said: 'By the pier.', audio: tone(0.3) }], { server: answersTold, voice: { playMs: 400 } });
  try {
    await k.agent.remind([piece(), GULL], k.trip, { aloud: true });
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    const clips = overHers(k);
    const [first, second] = pieceCards(k);
    tapCard(k, first);
    await until(() => clips.length === 1);
    k.agent.send('Where do we park?');
    await until(() => k.agent.live.view.name === 'thinking');
    await secondWaits(k); // all of her answer is here, and waits for annai's voice
    tapCard(k, second);
    await soon(async () => (await k.events(['out.speak'])).some((e) => e.data.text === 'By the pier.' && e.data.voice), 10_000);
    assert.equal(voiced(k), `${PIECE} ${GULL.text}`);
    assert.ok(clips.every(([, hers]) => !hers), 'never two voices at once');
    assert.equal(toldTurns(k), 0);
  } finally {
    await k.done();
  }
});

// A session a reminder opened before any tap has no sound yet, and takes the voice at the first thing it does after one: that let go of annai's voice, mid-sentence.
for (const [what, comes] of /** @type {[string, (k: any) => unknown][]} */ ([
  ['a line they type', (k) => k.agent.send('Where do we park?')],
  ['a reminder that wakes her', (k) => k.agent.wake({ kind: 'trigger', text: 'Your watch fired.', fallbacks: [{ watch: 'w', text: 'Tea at the pier.' }] })],
])) {
  test(`a live session open before any tap, Say it the first tap, and ${what} while the piece is said: it is said whole, and her answer comes after it, aloud`, async () => {
    const k = await liveKit([{ said: 'Hello there.', audio: tone(0.3) }, { said: 'By the pier.', audio: tone(0.3) }], { server: answersTold, voice: { playMs: 400 } });
    try {
      k.agent.send('Hi');
      await soon(async () => (await k.events(['out.speak'])).length === 1);
      await idleAtOnce(k);
      await k.agent.remind([piece()], k.trip, { aloud: true });
      assert.deepEqual([k.agent.live.state, k.agent.live.voiced], ['open', false]);
      tapCard(k, pieceCards(k)[0]);
      await until(() => played(k).length === 1);
      void comes(k);
      await k.voice.speaker.quiet();
      assert.equal(played(k).length, 2, 'both its sentences');
      assert.deepEqual(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('stop ')), [], 'neither stopped');
      assert.equal(k.platform.streams.length, 0, 'she says nothing meanwhile');
      await soon(async () => (await k.events(['out.speak'])).some((e) => e.data.text === 'By the pier.' && e.data.voice), 10_000);
    } finally {
      await k.done();
    }
  });
}

// A turn of hers begun with sound, and cut by an urgent note before its word, sounds nothing when that word comes: it takes no voice from annai (it stopped the piece there).
test('a live session open before any tap, Say it between her first sound and her first word, and an urgent note cuts that turn: the piece is said whole', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.3) }, { said: 'By the pier, on the left.', audio: tone(4), saidAt: 1500, interruptOn: 'activity' }, { said: 'The road is closed.', audio: tone(0.3) }],
    { pace: 1, server: answersTold, agent: { secondMs: 1000 }, voice: { playMs: 1500 } });
  try {
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await updateAppSettings(k.ws, { voice: { keepMusic: true } }); // else the urgent note waits out annai's voice before it cuts
    await k.voice.refresh();
    k.agent.send('Where do we park?');
    await soon(async () => texts(k).some((/** @type {string} */ x) => x.includes('Where do we park?')));
    await new Promise((r) => setTimeout(r, 300)); // her sound has come, no word yet
    tapCard(k, pieceCards(k)[0]);
    await until(() => played(k).length === 1);
    void k.agent.live.note('The road ahead is closed.', 'immediate');
    await soon(async () => (await k.events(['out.speak'])).some((e) => e.data.text === 'By the pier, on the left.'), 10_000); // the cut turn's word came
    await k.voice.speaker.quiet();
    assert.equal(played(k).length, 2, 'both its sentences');
    assert.deepEqual(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('stop ')), [], 'neither stopped');
  } finally {
    await k.done();
  }
});

// Only while annai speaks does such a session wait for its voice: otherwise a refresh of the way gives it one (a settings write, a route or drive change).
test('a live session open before any tap, with nothing of annai\'s being said, takes the voice at the next refresh after a tap that is no Say it', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.1) }]);
  try {
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    assert.equal(k.agent.live.voiced, false);
    await k.voice.unlock();
    await k.agent.split();
    assert.equal(k.agent.live.voiced, true);
  } finally {
    await k.done();
  }
});

test("a piece is not held for what is being said first: remind returns while the line before it is still sounding, with its card out and its entry aloud (plan ahead, §5; the wait taken out in fix round 2)", async () => {
  const k = await agentKit([[sleep]], { voice: { playMs: 3000 } }); // the earlier line sounds for 3 s, long beside remind's own work (the card and the entry, in memory)
  await k.voice.unlock();
  let sounding = true;
  k.voice.say('The weather for tomorrow is fine, with a little cloud in the morning.').then(() => { sounding = false; }, () => { sounding = false; });
  await until(() => voiced(k).includes('The weather')); // its clip is made: the sound is under way
  assert.equal(await k.agent.remind([piece()], k.trip, { aloud: true }), true);
  assert.equal(sounding, true, 'remind returned with the earlier line still being said');
  assert.ok(k.notices.some((n) => n.title === 'Prepared by Shiori' && n.body === PIECE));
  assert.equal((await k.events(['reminder']))[0].data.aloud, true);
  k.voice.speaker.stop(); // the piece waits behind that line in the speaker's queue: nothing more to hear
});

test('with voice off a piece is the card and the line, nothing said (plan ahead, §6.3)', async () => {
  const k = await agentKit([[sleep]], { voice: { mode: 'off' } });
  await k.voice.unlock();
  assert.equal(await k.agent.remind([piece()], k.trip, { aloud: true }), false);
  assert.ok(k.notices.some((n) => n.title === 'Prepared by Shiori'));
  await idleAtOnce(k);
  assert.ok(!voiced(k).includes('Kestrel'), 'nothing said');
  const [entry] = await k.events(['reminder']);
  assert.equal(entry.data.aloud, undefined);
});

test("with a live session open and her turn sounding, a piece cuts her turn at once, annai's voice says it, and the session is told of it at once, while the provider still makes her cut turn, by a text turn of its own with no reminders, which she answers with already_told (plan ahead, §6.2)", async () => {
  // Gemini's pace (pace 1): her turn's end comes only when playing it would end, 6 s on; the told text is what ends it at once (the design check, 3.5 item 1).
  const k = await liveKit([{ said: 'The lighthouse on the point was built in eighteen seventy, and its keeper lived there with his family for forty years.', audio: tone(6) }], {
    pace: 1, server: { onText: { match: /written ahead for/, turn: { tool: { name: 'already_told', args: {} } } } },
  });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking');
    await new Promise((r) => setTimeout(r, 400)); // some of her sound has played, so the provider has a position to be told
    const s = k.sessions.at(-1);
    /** @type {any[]} */
    const cuts = [];
    const cut = s.cut;
    s.cut = (/** @type {any} */ ms) => { cuts.push(ms); return cut(ms); };
    const at = Date.now();
    /** Whether her voice had stopped once the step annai's began in was over. @type {boolean[]} */
    const stopped = [];
    const annai = k.voice.say.bind(k.voice);
    k.voice.say = (/** @type {any[]} */ ...a) => { queueMicrotask(() => stopped.push(k.platform.streams[0].stopped)); return annai(...a); };
    const done = k.agent.remind([piece()], k.trip, { aloud: true });
    await until(() => stopped.length > 0, 2000);
    assert.deepEqual(stopped, [true], "her voice stopped in the step annai's began in");
    // The provider is told where her voice stopped, as at a tap (a protocol that cuts its record there: OpenAI's truncate): some, not all, of her 6 s.
    assert.equal(cuts.length, 1);
    assert.ok(cuts[0] > 0 && cuts[0] < 6000, String(cuts[0]));
    await done;
    // Told within 2 s of the piece (measured 6 to 15 ms with the route), not when the provider ends her cut turn (5.6 s on, as the told text waited for
    // that before; at Gemini's own pace 32 to 41 s, the real check).
    await soon(async () => texts(k).some((x) => TOLD.test(x)), 2000);
    assert.ok(Date.now() - at < 2000, String(Date.now() - at));
    await until(() => voiced(k).includes(PIECE));
    const told = /** @type {string} */ (texts(k).find((x) => TOLD.test(x)));
    assert.match(told, /It is said: call already_told and say nothing more; if they ask about it, answer\./);
    assert.ok(!told.includes('Reminders for the user'));
    // Her line is kept up to where it was cut; she said nothing to the told turn but already_told.
    await soon(async () => (await k.events(['tool.result'])).some((e) => e.data.name === 'already_told'));
    const [line] = await k.events(['out.speak']);
    assert.match(line.data.text, /✂$/);
    assert.equal((await k.events(['out.speak'])).length, 1);
    // Nothing owed for it: no reminder held for the session, and annai shows it no second time.
    assert.deepEqual(await k.events(['reminder.held']), []);
    const reminders = await k.events(['reminder']);
    assert.deepEqual(reminders.map((e) => [e.data.watch, e.data.aloud, e.data.prepared]), [['plan:kestrel:near', true, PREPARED]]);
    assert.equal(k.notices.filter((n) => n.title === 'Prepared by Shiori').length, 1);
  } finally {
    await k.done();
  }
});

test("a piece gives way only when annai will say it, which needs voice on: in the moment a drive's end has turned voice off and the route has not yet worked Koe's way out, her sentence is not cut, and the piece is a silent card (plan ahead, §6.2; re-review 4's A1)", async () => {
  const SAID = 'The lighthouse on the point was built in eighteen seventy, and its keeper lived there with his family for forty years.';
  const k = await liveKit([{ said: SAID, audio: tone(2) }], { pace: 1, server: answersTold });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking');
    const s = k.sessions.at(-1);
    /** @type {any[]} */
    const cuts = [];
    const cut = s.cut;
    s.cut = (/** @type {any} */ ms) => { cuts.push(ms); return cut(ms); };
    // Once voice is off the route works Koe's way out again (Koe is no longer live, and a drive's end lets her sentence end whole: closeSoon); until it has,
    // between the voice's change and the route's turn, Koe is still live and voiced. A piece that fires in that moment (this listener runs right after
    // the halves' own, in the same tick) is annai's to show only: it will not say it, so nothing of hers is cut for it.
    /** @type {Promise<unknown>} */
    let reminded = Promise.resolve();
    k.voice.onChange((/** @type {any} */ m) => {
      if (m.on) return;
      assert.equal(k.agent.koeState, 'live', 'the route has not yet worked Koe out again');
      assert.equal(k.agent.live.voiced, true);
      reminded = k.agent.remind([piece()], k.trip, { aloud: true });
    });
    // What a drive's end does (Voice #driveEnded): the setting goes off, and the voice reads it.
    await updateAppSettings(k.ws, { voice: { mode: 'off' } });
    await k.voice.refresh();
    assert.ok(!k.platform.streams[0].stopped, 'her voice goes on');
    assert.deepEqual(cuts, [], 'the provider is told of no cut');
    await reminded;
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    const [line] = await k.events(['out.speak']);
    assert.equal(line.data.text, SAID, 'her sentence, whole');
    assert.equal((await k.events(['out.speak'])).length, 1);
    assert.ok(!voiced(k).includes('Kestrel'), 'annai said nothing of the piece');
    assert.ok(k.notices.some((n) => n.title === 'Prepared by Shiori' && n.body === PIECE), 'its card shows');
    assert.equal((await k.events(['reminder']))[0].data.aloud, undefined);
  } finally {
    await k.done();
  }
});

test("a session a trigger opened (no one asked to talk), her answer to it sounding: a piece cuts her, and the session is told at once: the told text goes in once her answer has begun (plan ahead, §6.2; the end-to-end test's drive)", async () => {
  const k = await liveKit([{ said: 'The lighthouse on the point was built in eighteen seventy, and its keeper lived there with his family for forty years.', audio: tone(6) }], { pace: 1, server: answersTold });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    void k.agent.wake({ kind: 'trigger', text: 'Your watch fired: the lighthouse is near.', fallbacks: [] });
    await until(() => k.agent.live.view.name === 'speaking');
    await new Promise((r) => setTimeout(r, 400));
    const at = Date.now();
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await soon(async () => toldTurns(k) === 1, 10_000);
    assert.ok(Date.now() - at < 2000, String(Date.now() - at));
    await soon(async () => (await alreadyTold(k)) === 1);
    const [line] = await k.events(['out.speak']);
    assert.match(line.data.text, /✂$/);
  } finally {
    await k.done();
  }
});

test("a piece gives way without letting go of what she was answering: a turn of hers waiting behind the one sounding is written too, whole, as a close writes it, and the one that sounded is cut where it was heard (plan ahead, §6.2)", async () => {
  const k = await liveKit([
    { said: 'The lighthouse on the point was built in eighteen seventy.', audio: tone(6), andThen: true },
    { said: 'Its keeper lived there with his family for forty years.', audio: tone(1) },
  ], { server: answersTold });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking');
    await secondWaits(k);
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await until(() => voiced(k).includes(PIECE));
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    // As a close writes them (#cut(true), main's order): the one that waited, whole, at the cut; the one that sounded once its sound has stopped.
    const [waited, sounded] = await k.events(['out.speak']);
    assert.equal(waited.data.text, 'Its keeper lived there with his family for forty years.', 'what she was answering stays answered, whole');
    // Hers, cut where it sounded: some words of her sentence, not all and not none.
    assert.match(sounded.data.text, /✂$/);
    const heard = sounded.data.text.slice(0, -1);
    assert.ok(heard.length > 0 && 'The lighthouse on the point was built in eighteen seventy.'.startsWith(heard) && heard !== 'The lighthouse on the point was built in eighteen seventy.', sounded.data.text);
  } finally {
    await k.done();
  }
});

test("a note of Kokoro's for the user waits while she speaks; a piece cuts her: the told text goes in at once and alone, and the note goes in after her already_told and is said, no silent card, within 2 s of the piece (plan ahead, §6.2)", async () => {
  const k = await liveKit([
    { said: 'The lighthouse on the point was built in eighteen seventy.', audio: tone(6) },
    { said: FOR_USER, audio: tone(0.3) },
  ], { pace: 1, server: answersTold });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking');
    await k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'append', 'tool', undefined, undefined, FOR_USER);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(texts(k).length, 1, 'the note waits while she speaks');
    const at = Date.now();
    await k.agent.remind([piece()], k.trip, { aloud: true });
    // Measured 0.36 s with the route; 5.9 s when the told text waited for the provider's end of her cut turn.
    await soon(async () => (await k.events(['out.speak'])).some((e) => e.data.text === FOR_USER), 10_000);
    assert.ok(Date.now() - at < 2000, String(Date.now() - at));
    const [, told, note] = texts(k);
    assert.match(told, TOLD);
    assert.ok(!told.includes('diner closes'), 'alone');
    assert.match(note, /diner closes early/);
    await quiet(k);
    // Her already_told answered the told text alone: the note was passed on by her words, never shown on a silent card for her.
    assert.ok(!k.notices.some((n) => n.body === FOR_USER), 'the note was not settled by the already_told');
    assert.equal(await alreadyTold(k), 1);
  } finally {
    await k.done();
  }
});

test('nothing of a piece waits past a close: the microphone open (a tap), her turn sounding, a piece, and the page away 100 ms later and back: the session was told once, and no second one opens (plan ahead, §6.2; P1)', async () => {
  const k = await liveKit([{ said: 'The lighthouse on the point was built in eighteen seventy.', audio: tone(5) }, { said: 'Hello again.', audio: tone(0.3) }], { pace: 1, server: answersTold });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.listening);
    const tapped = Date.now();
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking');
    // The tap's first 2 s of the agent's second (1 s at the kit's 10 ms) are the user's (#hearFirst): the piece comes after them.
    await new Promise((r) => setTimeout(r, Math.max(400, 1200 - (Date.now() - tapped))));
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await soon(async () => toldTurns(k) === 1); // told before the page goes away, not after
    await new Promise((r) => setTimeout(r, 100));
    k.agent.hush('away');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    k.agent.shown();
    await quiet(k);
    assert.equal(toldTurns(k), 1, 'told once, before the page went away');
    assert.equal(k.server.connections().length, 1, 'no second session opens for it');
  } finally {
    await k.done();
  }
});

test("nothing of a piece is handed on: Koe on a chat model after the live one, her turn sounding, a piece, then voice off: the close hands nothing of it on, and Koe · Chat is not woken for it (plan ahead, §6.2; P2)", async () => {
  const k = await liveKit([{ said: 'The lighthouse on the point was built in eighteen seventy.', audio: tone(5) }], { pace: 1, koe: { type: [sleep, sleep, sleep] }, server: answersTold });
  try {
    const seen = /** @type {any[]} */ ([]);
    const owed = k.agent.live.c.owed;
    k.agent.live.c.owed = (/** @type {any[]} */ notes) => { seen.push(...notes); return owed(notes); };
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking');
    await new Promise((r) => setTimeout(r, 400));
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await k.voice.choose('off');
    await until(() => k.agent.live.state === 'closed', 30_000);
    await quiet(k);
    assert.deepEqual(seen.filter((w) => /written ahead for/.test(String(w.text))), [], 'the close hands nothing of it on');
    assert.deepEqual(await wokeIn(k, 'written ahead for'), [], 'no half is woken for it');
  } finally {
    await k.done();
  }
});

test("nowhere while she answers: a piece that comes while her answer to a typed line is still being made doesn't tell the session, and her answer is written whole (plan ahead, §6.2)", async () => {
  const ANSWER = 'The lighthouse on the point was built in eighteen seventy.';
  const k = await liveKit([{ said: ANSWER, audio: tone(1), delayMs: 600 }], { server: answersTold });
  try {
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await soon(async () => texts(k).length === 1);
    await new Promise((r) => setTimeout(r, 150));
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await quiet(k);
    assert.equal((await k.events(['out.speak']))[0].data.text, ANSWER, 'her answer, whole');
    assert.equal(toldTurns(k), 0, 'the session is not told');
  } finally {
    await k.done();
  }
});

test("nowhere with a note in flight: a note of Kokoro's for the user gone in, her answer still to come, and a piece: she says the note, no silent card, and the session is not told (plan ahead, §6.2)", async () => {
  const k = await liveKit([{ said: FOR_USER, audio: tone(0.3), delayMs: 600 }], { server: answersTold });
  try {
    await k.voice.unlock();
    await k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'append', 'tool', undefined, undefined, FOR_USER);
    await soon(async () => texts(k).some((x) => /diner closes early/.test(x)));
    await new Promise((r) => setTimeout(r, 150));
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await soon(async () => (await k.events(['out.speak'])).some((e) => e.data.text === FOR_USER));
    await quiet(k);
    assert.ok(!k.notices.some((n) => n.body === FOR_USER), 'no silent card: she said it');
    assert.equal(toldTurns(k), 0, 'the session is not told');
  } finally {
    await k.done();
  }
});

test("no microphone opens for it: a session a typed line opened has no microphone, and a piece tells it at once and opens none (plan ahead, §6.2)", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }], { server: answersTold });
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    assert.ok(!k.platform.log.includes('mic open'), 'no microphone before it');
    const at = Date.now();
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await soon(async () => toldTurns(k) === 1, 2000);
    assert.ok(Date.now() - at < 2000, String(Date.now() - at)); // at once (measured 6 to 15 ms)
    await soon(async () => (await alreadyTold(k)) === 1);
    await quiet(k);
    assert.ok(!k.platform.log.includes('mic open'), 'no microphone');
    assert.equal(k.agent.live.listening, false);
  } finally {
    await k.done();
  }
});

test("a tap gives the traveller the floor first: a piece that comes in the first 2 s after a tap that stopped her answer is not told to the session, and none is told later (plan ahead, §6.2; the user's pick, 2026-11-12, \"Wait for you, briefly\")", async () => {
  const k = await liveKit([{ said: 'The lighthouse on the point was built in eighteen seventy, and its keeper lived there with his family for forty years.', audio: tone(6) }], { pace: 1, server: answersTold });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking');
    await new Promise((r) => setTimeout(r, 400));
    const tapped = Date.now();
    assert.equal(k.agent.tap(), 'cut'); // a tap stops her: the floor is the traveller's until their first turn ends or 2 s pass (1 s on the agent's 10 ms second)
    await until(() => k.agent.live.listening);
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await new Promise((r) => setTimeout(r, 300)); // a fixed look: nothing settles to wait for here, the text is never sent
    assert.equal(toldTurns(k), 0, 'the session is not told');
    assert.ok(voiced(k).includes(PIECE), 'annai said it');
    // And not when the floor ends: a text held through it would go in then (1 s after the tap; 500 ms more for it to be sent).
    await new Promise((r) => setTimeout(r, Math.max(0, 1500 - (Date.now() - tapped))));
    await quiet(k);
    assert.equal(toldTurns(k), 0, 'none is told after the floor either');
  } finally {
    await k.done();
  }
});

test("the traveller is speaking: a piece that comes while they are heard mid-sentence is not told to the session (plan ahead, §6.2)", async () => {
  const k = await liveKit([{ heard: 'Where is lunch?', said: 'Hello there.', audio: tone(0.2) }], { server: answersTold });
  try {
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening);
    await new Promise((r) => setTimeout(r, 1200)); // past the tap's floor (2 s, 1 s here): what is held now is the speech alone
    const lunch = await clip('where-lunch');
    k.platform.mic.feed(cat(hush(0.5), lunch.subarray(0, lunch.length >> 1)), 16_000); // still speaking
    await until(() => k.agent.live.view.name === 'hearing');
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(toldTurns(k), 0, 'the session is not told');
    assert.equal(k.agent.live.view.name, 'hearing', 'they are still speaking');
  } finally {
    await k.done();
  }
});

test("a connection dropped and being made again (a dead spot): a piece that comes meanwhile is not told, to the new connection either; the page still says it (plan ahead, §6.2)", async () => {
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }], { server: { ...answersTold, holdSetup: (/** @type {number} */ n) => (n === 1 ? held : undefined) } });
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    k.server.close(1001, 'Connection lost.'); // a network kind: the same conversation on a new connection, whose setup is held
    await soon(async () => k.server.connections().length === 2);
    await new Promise((r) => setTimeout(r, 50)); // the page has the new connection, and no session in use until its setup is complete
    await k.agent.remind([piece()], k.trip, { aloud: true });
    release();
    await soon(async () => k.agent.live.state === 'open' && k.agent.live.view.name !== 'thinking');
    await quiet(k);
    assert.equal(toldTurns(k), 0, 'not told, then or after');
    assert.ok(voiced(k).includes(PIECE), 'annai said it');
  } finally {
    await k.done();
  }
});

test("an urgent note of Kokoro's that no answer has begun (its session, which a watch opened before any tap, waits for annai's own voice to end before the microphone opens): a piece that comes then is not told ahead of it, and the note still goes in (plan ahead, §6.2)", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }, { said: FOR_USER, audio: tone(0.3) }], { server: answersTold, voice: { playMs: 3000 } });
  try {
    k.agent.live.answerSeconds = 1000; // a session annai opened: its quiet spell, not to run out mid-row
    await k.agent.wake({ kind: 'trigger', text: 'Your watch fired.' }); // sound isn't unlocked yet: no microphone opens with it
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    await k.voice.unlock();
    void k.voice.say('The weather for tomorrow is fine, with a little cloud in the morning.');
    await until(() => voiced(k).includes('The weather')); // annai's voice is under way: the note's open waits for it before it opens the microphone (#listen)
    void k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'immediate', 'tool', undefined, undefined, FOR_USER);
    await new Promise((r) => setTimeout(r, 100));
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(k.platform.mic.isOpen(), false, 'it waits for annai');
    assert.equal(toldTurns(k), 0, 'the note goes first: the session is not told');
    k.voice.speaker.stop(); // nothing more to hear of the voice: the note goes in
    await soon(async () => texts(k).some((x) => /diner closes early/.test(x)));
    await quiet(k);
    assert.equal(toldTurns(k), 0, 'not told after it either');
  } finally {
    await k.done();
  }
});

test('two pieces of one look go in as one text turn, a line each, which she answers with one already_told (plan ahead, §6.2)', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }], { server: answersTold });
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    await k.agent.remind([piece(), GULL], k.trip, { aloud: true });
    await soon(async () => (await alreadyTold(k)) === 1);
    await quiet(k);
    assert.equal(toldTurns(k), 1);
    const told = /** @type {string} */ (texts(k).find((x) => /written ahead for/.test(x)));
    const lines = told.split('\n');
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^\[annai\] ".*Kestrel Bridge/);
    assert.match(lines[1], /^\[annai\] ".*Gull Point/);
    assert.equal(await alreadyTold(k), 1);
  } finally {
    await k.done();
  }
});

test("silence asks nothing: a session that says nothing back to the told text is left alone (one session, still open, Koe still live, the text not sent again), the Trace has one line, and a note that waited then goes in (plan ahead, §6.2)", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }, { said: FOR_USER, audio: tone(0.3) }], { server: { onText: { match: /written ahead for/, turn: { silent: true } } } });
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await soon(async () => toldTurns(k) === 1);
    // A note for the user waits for her answer to the told text, which never comes: it goes in once its wait has run out (SILENT_S).
    await k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'append', 'tool', undefined, undefined, FOR_USER);
    await soon(async () => (await k.events(['out.speak'])).some((e) => e.data.text === FOR_USER));
    await quiet(k);
    assert.equal(k.server.connections().length, 1, 'no fresh session');
    assert.equal(k.agent.live.state, 'open');
    assert.equal(k.agent.koeState, 'live');
    assert.equal(toldTurns(k), 1, 'not sent again');
    const silent = (await k.events(['error'])).filter((e) => e.data.kind === 'live-silent');
    assert.equal(silent.length, 1);
    assert.match(silent[0].data.message, /being told what annai said: nothing is asked/);
  } finally {
    await k.done();
  }
});

test('with Live chosen and no session open, a piece is said by annai, nothing is told and no session opens; a piece for another conversation with a session open sends no "Reminders for the user" line (plan ahead, §5, §6.2)', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }]);
  try {
    await k.voice.unlock();
    assert.equal(k.agent.koeState, 'live');
    assert.equal(k.agent.sessionOpen, false);
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await until(() => voiced(k).includes(PIECE));
    await idleAtOnce(k);
    assert.equal(k.sessions.length, 0, 'none opens for it');
    assert.equal(got(k, 'clientContent').length, 0);
    // A session open and voiced, and a piece from another conversation: told of it once, never in the "Reminders for the user" line.
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    assert.ok(k.agent.live.voiced);
    assert.equal(toldTurns(k), 0, 'the piece said before the session opened is never told to it');
    await k.agent.remind([piece('Gull Point: the seals haul out on the rocks below.')], 'elsewhere', { aloud: true });
    await until(() => voiced(k).includes('Gull Point: the seals haul out on the rocks below.'));
    await soon(async () => texts(k).some((x) => /written ahead for/.test(x)));
    assert.ok(!texts(k).some((x) => /Reminders for the user/.test(x)));
    // A line the piece had gone into for her next turn would reach her only with it: one more user turn, then nothing about it but the told text.
    k.agent.send('Thanks');
    await soon(async () => (await k.events(['out.speak'])).length >= 2); // the stand-in answers the told text too: a loaded host can go from one to three between two looks
    await idleAtOnce(k);
    assert.ok(!texts(k).some((x) => /Reminders for the user/.test(x)));
    assert.equal(texts(k).filter((x) => /Gull Point: the seals/.test(x)).length, 1);
  } finally {
    await k.done();
  }
});

test("a live session that opens after annai said a piece, showed a reminder and put an answer of Kokoro's on a card has all three in its setup, as said or as shown, each with when, so what they ask of one is answered at once", async () => {
  let clock = Date.parse('2026-11-27T09:00:00Z');
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }], { agent: { now: () => clock } });
  try {
    await k.agent.remind([piece('The mill on your left ground flour until 1950.')], k.trip, { aloud: true }); // sound not unlocked: shown, not said
    await k.voice.unlock();
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await until(() => voiced(k).includes(PIECE));
    // Kokoro's answer, shown long after he wrote it: its time is when he wrote it, as its card says, and no line of theirs sent late.
    await record(k.store, k.trip, { type: 'reminder', actor: 'system', data: { watch: '', text: 'The ferry runs until ten.', answer: true, sent: '2026-11-27T08:00:00-08:00', at: '2026-11-27T19:00:00-08:00' } });
    await idleAtOnce(k);
    clock += 25 * 60_000;
    k.agent.send('What was that bridge?');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    const context = got(k, 'setup')[0].setup.systemInstruction.parts[0].text;
    assert.deepEqual((/The conversation so far[^\n]*:\n((?:\[.*\n?)*)/.exec(context)?.[1] ?? '').trim().split('\n'),
      ['[shown to the user at Fri 2026-11-27 09:00 (GMT), not now] "The mill on your left ground flour until 1950."', `[said to the user at Fri 2026-11-27 09:00 (GMT), not now] "${PIECE}"`,
        '[shown to the user at Fri 2026-11-27 08:00 (GMT-8), not now] "The ferry runs until ten."']);
  } finally {
    await k.done();
  }
});

test("an old line of annai's says when it was said, on the clock it was said by though they are in another zone since, and no line of the traveller's or of Koe's does: read 25 minutes later, \"Leave in about 10 min\" is not said now", async () => {
  let clock = Date.parse('2026-11-27T13:12:00+09:00');
  let zone = 'Asia/Tokyo';
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }], { agent: { now: () => clock, timeZone: () => zone } });
  try {
    const leave = 'Leave in about 10 min: Harbour Ferry at 13:30. About 8 min on foot.';
    const line = (/** @type {string} */ type, /** @type {string} */ actor, /** @type {any} */ data) => record(k.store, k.trip, { now: clock, type, actor, data });
    await line('msg.user', 'user', { text: 'When is the ferry?', split: true });
    await k.agent.remind([{ watch: 'plan:ferry:leave', text: leave }], k.trip);
    await line('heard', 'user', { id: 'h-1', ms: 900, source: 'live', text: 'Okay.' });
    await line('out.speak', 'shiori', { id: 's-1', half: 'koe', live: true, text: 'Sure.' });
    await line('out.speak', 'shiori', { id: 's-2', half: 'kokoro', text: 'It stays dry tomorrow.' });
    clock += 25 * 60_000;
    zone = 'Asia/Taipei';
    const seen = await k.agent.sees('koe');
    assert.ok(seen.how === 'live');
    if (seen.how !== 'live') return;
    assert.deepEqual((/The conversation so far[^\n]*:\n((?:\[.*\n?)*)/.exec(seen.context)?.[1] ?? '').trim().split('\n'),
      ['[typed] "When is the ferry?"', `[said to the user at Fri 2026-11-27 13:12 (GMT+9), not now] "${leave}"`, '[heard] "Okay."', '[you said] "Sure."', '[said to the user] "It stays dry tomorrow."']);
  } finally {
    await k.done();
  }
});

test("a piece said by annai starts no 3-minute review: the count begins at the traveller's first heard line, not at the piece's entry (plan ahead, §5)", async () => {
  let clock = Date.parse('2026-11-27T09:00:00-08:00');
  const k = await agentKit([{ rules: [{ match: '.', reply: sleep }] }], { koe: { type: [sleep] }, voice: { speechIn: ['m-hear'] }, agent: { now: () => clock } });
  await k.voice.unlock();
  assert.equal(k.agent.koeState, 'text');
  /** Kokoro's wakes that are a review. */
  const reviews = () => (k.sent['model-0'] ?? []).filter((/** @type {any} */ r) => /a review: 3 minutes or more/.test(JSON.stringify(r.tail ?? '')) || /a review: 3 minutes or more/.test(JSON.stringify(r.messages)));
  await k.agent.remind([piece()], k.trip, { aloud: true });
  await idleAtOnce(k);
  clock += 4 * 60_000;
  // A heard line, which the review counts (dismissed chatter). Had the piece started the count, this one would be past 3 minutes.
  await k.agent.koe.log({ type: 'heard', actor: 'user', data: { id: 'h1', dismissed: true, source: 'mic', text: 'chatter' } });
  await idleAtOnce(k);
  assert.equal(reviews().length, 0);
  // The count began at that line: 3 minutes on, the next starts a review (the rule this pins is live).
  clock += 4 * 60_000;
  await k.agent.koe.log({ type: 'heard', actor: 'user', data: { id: 'h2', dismissed: true, source: 'mic', text: 'more chatter' } });
  await until(() => reviews().length === 1);
});

test("the live session's giveWay does nothing with no turn of hers sounding: nothing is cut, and the provider is told nothing (plan ahead, §6.2)", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }]);
  try {
    await k.voice.unlock();
    assert.equal(k.agent.live.giveWay(), false); // no session at all
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    const s = k.sessions.at(-1);
    /** @type {any[]} */
    const cuts = [];
    const cut = s.cut;
    s.cut = (/** @type {any} */ ms) => { cuts.push(ms); return cut(ms); };
    assert.equal(k.agent.live.giveWay(), false);
    assert.deepEqual(cuts, []);
    const [line] = await k.events(['out.speak']);
    assert.equal(line.data.text, 'Hello there.');
  } finally {
    await k.done();
  }
});

// Plan ahead, part 5: her voice kept for a piece, looked up where Agent.remind says it (docs/superpowers/specs/2026-12-07-plan-ahead-5-clips-design.md, §3).
/** What the voice was asked to say, and with what. @param {any} k */
const sayings = (k) => {
  /** @type {[string, any][]} */
  const out = [];
  const say = k.voice.say.bind(k.voice);
  k.voice.say = (/** @type {string} */ text, /** @type {any} */ o) => { out.push([text, o]); return say(text, o); };
  return out;
};

test("a prepared piece is said with its trip, so her voice kept for it there plays; another reminder isn't (part 5, §3)", async () => {
  const k = await agentKit([[sleep]], { voice: {} });
  await k.voice.unlock();
  const asked = sayings(k);
  await k.agent.remind([piece()], k.trip, { aloud: true });
  await k.agent.remind([{ watch: 'w', text: 'Tea time.' }], k.trip);
  assert.deepEqual(asked.map(([text, o]) => [text, o?.trip]), [[PIECE, k.trip], ['Tea time.', undefined]]);
});

test("with the first voice resting after a hang, a piece whose voice is kept plays it at once with no request, while a reminder goes to the next voice (part 5, §3, §7)", async () => {
  const k = await agentKit([[sleep]], { voice: { speechOut: ['m-say', 'browser-voice'] } });
  await k.voice.unlock();
  const first = await k.voice.firstVoice();
  await k.ws.write(k.trip, AHEAD_DIR + (await aheadKey(first, PIECE)), new TextEncoder().encode('kept piece'), { author: 'system', type: 'audio/mpeg' });
  k.llm.bench.bench('m-say', 180_000, Date.now());
  await k.agent.remind([piece()], k.trip, { aloud: true });
  await k.agent.remind([{ watch: 'w', text: 'Tea time.' }], k.trip);
  await until(() => k.platform.log.includes('browser Tea time.'));
  assert.deepEqual(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('play ') || l.startsWith('browser ')), ['play kept piece', 'browser Tea time.']);
  assert.deepEqual(k.said, [], 'no voice was asked for the piece');
});

test('the words her kept voice is made from are the words Agent.remind says: a spot, a stop with notes and a time piece, a stored key blanked in both, in English and Japanese (part 5, §2.2)', async () => {
  for (const ja of [false, true]) {
    if (ja) setWords('ja', { [key('{0} {1}', 'sentences')]: '{0}{1}' });
    try {
      const k = await agentKit([[sleep]], { voice: {} });
      await k.voice.unlock();
      const KEY = 'sk-test-AAAABBBBCCCCDDDDEEEEFFFF1234';
      await k.store.tx(['secrets'], 'readwrite', (/** @type {any} */ t) => t.putSecret('provider:x', KEY));
      const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
      const items = {
        '/plan/kestrel.json': { id: 'kestrel', title: 'Kestrel Bridge', kind: 'spot', fixed: false, start: { at: `${day}T09:20:00Z`, tz: 'UTC' }, place: { name: 'Kestrel Bridge', lat: 36.35, lng: -121.9 }, piece: ja ? '間もなくケストレル橋です。' : 'Coming up is **Kestrel Bridge**.' },
        '/plan/diner.json': { id: 'diner', title: 'Cliffside Diner', fixed: true, start: { at: `${day}T12:00:00Z`, tz: 'UTC' }, place: { name: 'Cliffside Diner', lat: 36.2, lng: -121.8 }, piece: ja ? '窓際の席を頼みましょう。' : 'Ask for the window seats.', notes: ja ? ` 予約コードは${KEY}です。 ` : ` Booking code ${KEY}. ` },
        '/plan/sunset.json': { id: 'sunset', title: 'Sunset', fixed: false, start: { at: `${day}T17:10:00Z`, tz: 'UTC' }, piece: ja ? 'まもなく日が沈みます。' : 'In ten minutes the sun sets.' },
      };
      for (const [path, item] of Object.entries(items)) await k.ws.write(k.trip, path, item, { author: 'user' });
      const watches = planWatches(Object.entries(items).map(([path, item]) => ({ path, item })), new Map(), { fallbackTz: 'UTC' }).filter((w) => w.prepared);
      const asked = sayings(k);
      // As live mode delivers a fired piece: its watch's fallback, trimmed (reminderData).
      await k.agent.remind(watches.map((w) => ({ watch: w.id, text: w.fallback, prepared: /** @type {any} */ (w.prepared) })), k.trip, { aloud: true });
      const first = /** @type {any} */ (await k.voice.firstVoice());
      const wanted = await wantedAhead({ ws: k.ws, store: k.store, scope: k.trip, first, now: Date.now(), tz: 'UTC' });
      assert.deepEqual(asked.map(([text]) => text), wanted.map((w) => w.text), ja ? 'ja' : 'en');
      assert.ok(wanted.every((w) => !w.text.includes(KEY)), 'blanked');
      assert.equal(wanted.length, 3);
    } finally {
      setWords('en', null);
    }
  }
});

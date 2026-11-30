// Plan ahead, part 1: a piece Shiori wrote ahead, said by annai as written: the card, the voice and the entry (Agent.remind), and with two halves and
// a live session (Halves.remind, LiveKoe), docs/superpowers/specs/2026-11-30-plan-ahead-design.md §5 and §6.2. Made-up places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, idleAtOnce } from './agent-kit.js';
import { liveKit, texts, soon, tone, got } from './koe-live-kit.js';

const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const PIECE = 'Coming up is Kestrel Bridge, the long white arch over the gorge. Look left as you cross.';
const PREPARED = { path: '/trip/plan/kestrel.json', title: 'Kestrel Bridge' };
const piece = (text = PIECE) => ({ watch: 'plan:kestrel:near', text, prepared: PREPARED });
const TOLD = /annai has just said this to the user itself, word for word, written ahead for \\"Kestrel Bridge\\": \\"Coming up is Kestrel Bridge/;
/** What annai's voice said, whole: it says a text sentence by sentence. @param {any} k */
const voiced = (k) => k.said.join(' ');
/** Kokoro's words for the user with its note. */
const FOR_USER = 'The diner closes at three today.';

test('a prepared piece: a "Prepared by Shiori" card with the piece as plain words, said aloud once sound is unlocked, and an entry that keeps it as a piece (plan ahead, §5)', async () => {
  const k = await agentKit([[sleep]], { voice: {} });
  await k.voice.unlock();
  const said = await k.agent.remind([piece('Coming up is **Kestrel Bridge**: look left, at [the gorge](https://example.org/gorge).')], k.trip, { aloud: true });
  assert.equal(said, true);
  const card = k.notices.find((n) => n.title === 'Prepared by Shiori');
  assert.equal(card?.body, 'Coming up is Kestrel Bridge: look left, at the gorge.'); // marks gone, a link by its name
  await until(() => k.said.includes('Coming up is Kestrel Bridge: look left, at the gorge.'));
  const [entry] = await k.events(['reminder']);
  assert.deepEqual(entry.data, { watch: 'plan:kestrel:near', text: 'Coming up is **Kestrel Bridge**: look left, at [the gorge](https://example.org/gorge).', prepared: PREPARED, aloud: true });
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

test('a piece no voice can say (the one voice in the list is down: offline with API voices only) shows its card and has no aloud, and says so; a voice that answers keeps it (plan ahead, §5, F4)', async () => {
  const k = await agentKit([[sleep]], { voice: { failing: ['m-say'] } });
  await k.voice.unlock();
  const said = await k.agent.remind([piece()], k.trip, { aloud: true });
  assert.equal(said, false, 'remind says what was said');
  assert.ok(k.notices.some((n) => n.title === 'Prepared by Shiori' && n.body === PIECE));
  const [entry] = await k.events(['reminder']);
  assert.equal(entry.data.aloud, undefined, 'the record says it was not heard');
  // Another reminder keeps today's rule: written aloud with voice on, whatever the voice does.
  await k.agent.remind([{ watch: 'w', text: 'Tea time.' }], k.trip);
  assert.equal((await k.events(['reminder'])).at(-1).data.aloud, true);
  // The phone's own voice in the list, which answers: aloud.
  const ok = await agentKit([[sleep]], { voice: { failing: ['m-say'], speechOut: ['m-say', 'browser-voice'] } });
  await ok.voice.unlock();
  assert.equal(await ok.agent.remind([piece()], ok.trip, { aloud: true }), true);
  assert.equal((await ok.events(['reminder']))[0].data.aloud, true);
});

test("a piece made while annai's voice is already speaking is recorded aloud without waiting for it: the voice that is speaking is the answer (plan ahead, §5)", async () => {
  const k = await agentKit([[sleep]], { voice: { playMs: 400 } });
  await k.voice.unlock();
  k.voice.say('The weather for tomorrow is fine, with a little cloud in the morning.').catch(() => {});
  const at = Date.now();
  assert.equal(await k.agent.remind([piece()], k.trip, { aloud: true }), true);
  assert.ok(Date.now() - at < 300, 'not held for what is being said first');
  assert.equal((await k.events(['reminder']))[0].data.aloud, true);
  await until(() => voiced(k).includes(PIECE));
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

test("with a live session open and her turn sounding, a piece cuts her turn at once, annai's voice says it, and the session is told of it by a text turn of its own with no reminders, which she answers with already_told (plan ahead, §6.2)", async () => {
  const k = await liveKit([{ said: 'The lighthouse on the point was built in eighteen seventy, and its keeper lived there with his family for forty years.', audio: tone(6) }], {
    server: { onText: { match: /written ahead for/, turn: { tool: { name: 'already_told', args: {} } } } },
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
    const done = k.agent.remind([piece()], k.trip, { aloud: true });
    // At once: before its card, its voice and its entry are made, not after them (nothing has been awaited).
    assert.ok(k.platform.streams[0].stopped, 'her voice stopped');
    // The provider is told where her voice stopped, as at a tap (a protocol that cuts its record there: OpenAI's truncate): some, not all, of her 6 s.
    assert.equal(cuts.length, 1);
    assert.ok(cuts[0] > 0 && cuts[0] < 6000, String(cuts[0]));
    await done;
    await until(() => voiced(k).includes(PIECE));
    await soon(async () => texts(k).some((x) => TOLD.test(x)));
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

test("a piece gives way without letting go of what she was answering: a turn of hers waiting behind the one sounding is written too, cut (plan ahead, §6.2)", async () => {
  const k = await liveKit([
    { said: 'The lighthouse on the point was built in eighteen seventy.', audio: tone(6), andThen: true },
    { said: 'Its keeper lived there with his family for forty years.', audio: tone(1) },
  ], { server: { onText: { match: /written ahead for/, turn: { tool: { name: 'already_told', args: {} } } } } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking');
    await new Promise((r) => setTimeout(r, 600)); // her second turn came, and waits behind the first, which is still sounding
    await k.agent.remind([piece()], k.trip, { aloud: true });
    await until(() => voiced(k).includes(PIECE));
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    const [first, second] = await k.events(['out.speak']);
    assert.match(first.data.text, /^The.*✂$/, 'hers, cut where it sounded, comes first');
    assert.match(second.data.text, /^Its keeper lived there with his family for forty years\./, 'what she was answering stays answered');
  } finally {
    await k.done();
  }
});

test('the told turn goes in alone, with a note of Kokoro\'s for the user waiting beside it: her already_told for it settles no note, which goes in after it and is said (plan ahead, §6.2)', async () => {
  const k = await liveKit([
    { said: 'The lighthouse on the point was built in eighteen seventy.', audio: tone(1.5) },
    { said: FOR_USER, audio: tone(0.3) },
  ], { server: { onText: { match: /written ahead for/, turn: { tool: { name: 'already_told', args: {} } } } } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about the lighthouse');
    await until(() => k.agent.live.view.name === 'speaking');
    // Kokoro's note for the user, and the text telling her of a piece annai said, both wait for her turn to end.
    await k.agent.channel.send('kokoro', 'Tell them the diner closes early today.', 'append', 'tool', undefined, undefined, false, FOR_USER);
    void k.agent.live.wake({ kind: 'trigger', text: `annai has just said this to the user itself, word for word, written ahead for ${JSON.stringify('Kestrel Bridge')}: ${JSON.stringify(PIECE)}. It is said: call already_told and say nothing more; if they ask about it, answer.`, piece: true });
    // Both wait until her turn has ended (her line is written), not only at one instant of it: polled up to it, with a limit that only a failing test reaches.
    for (const end = Date.now() + 10_000; (await k.events(['out.speak'])).length === 0 && Date.now() < end;) {
      assert.equal(texts(k).length, 1, 'both wait while she speaks');
      await new Promise((r) => setTimeout(r, 5));
    }
    await soon(async () => texts(k).length >= 3);
    const [, told, note] = texts(k);
    assert.match(told, TOLD);
    assert.ok(!told.includes('diner closes'), 'alone');
    assert.match(note, /diner closes early/);
    await soon(async () => (await k.events(['out.speak'])).some((e) => e.data.text === FOR_USER));
    await idleAtOnce(k);
    // Her already_told answered the piece's turn alone: the note was passed on by her words, never shown on a silent card for her.
    assert.ok(!k.notices.some((n) => n.body === FOR_USER), 'the note was not settled by the already_told');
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
    await k.agent.remind([piece('Gull Point: the seals haul out on the rocks below.')], 'elsewhere', { aloud: true });
    await until(() => voiced(k).includes('Gull Point: the seals haul out on the rocks below.'));
    await soon(async () => texts(k).some((x) => /written ahead for/.test(x)));
    assert.ok(!texts(k).some((x) => /Reminders for the user/.test(x)));
    // A line the piece had gone into for her next turn would reach her only with it: one more user turn, then nothing about it but the told text.
    k.agent.send('Thanks');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await idleAtOnce(k);
    assert.ok(!texts(k).some((x) => /Reminders for the user/.test(x)));
    assert.equal(texts(k).filter((x) => /Gull Point: the seals/.test(x)).length, 1);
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

test("the live session's giveWay does nothing with no turn of hers sounding or waiting: nothing is cut, and the provider is told nothing (plan ahead, §6.2)", async () => {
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

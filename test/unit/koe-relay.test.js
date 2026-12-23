// Fixes 2, item 1: Koe owes the user Kokoro's note, and a message that reached it inside its wait (the emulator re-check: 5 of 5 answers lost).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit as kit, until, idleAtOnce } from './agent-kit.js';

/** With voice on: with it off Kokoro tells the user herself, and Koe has no note to say (halves-text.test.js). @type {typeof kit} */
const agentKit = (scripts, o) => kit(scripts, { voice: {}, ...o });

const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
/** @param {...[string, any]} calls */
const calls = (...calls) => ({ toolCalls: calls.map(([name, input]) => ({ name, input })) });
const SAY = 'Say: sunset tonight is at 6:23 PM, but it is overcast.';
/** Kokoro's exact words for the user with it (tell_koe's for_user). */
const FOR_USER = 'Sunset is at 6:23 PM tonight, though it is overcast.';
const RELAY = { text: 'x', toolCalls: [{ name: 'speak', input: { text: 'Sunset is at 6:23, though it is overcast.' } }, { name: 'sleep', input: {} }] };
const CHECK = calls(['speak', { text: 'Let me check.' }], ['tell_kokoro', { text: 'When is sunset?' }], ['wait', { seconds: 600 }]);
/** Kokoro tells Koe and sleeps. @param {string} [text] @param {string} [forUser] its words for the user */
const kokoro = (text = SAY, forUser = text === SAY ? FOR_USER : undefined) => [{ toolCalls: [{ name: 'tell_koe', input: { text, ...(forUser ? { for_user: forUser } : {}) } }, { name: 'sleep', input: {} }] }];
/** What Koe said to the user. @param {any} k */
const said = async (k) => (await k.events(['out.speak'])).filter((e) => e.data.half === 'koe').map((e) => e.data.text);

test('Koe ends its wait on a bare sleep: it is asked once more, with the request forced, and says the note', async () => {
  const k = await agentKit([kokoro()], { koe: { type: [CHECK, sleep, RELAY] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  assert.deepEqual(await said(k), ['Let me check.', 'Sunset is at 6:23, though it is overcast.']);
  const koe = k.sent['model-koe'];
  assert.equal(koe.length, 3);
  assert.equal(koe[1].toolRequired, true, 'forcing stays on while the note is unsaid');
  assert.match(JSON.stringify(koe[2].messages.at(-1)), /Kokoro's note hasn't reached the user/);
  assert.deepEqual(k.notices, []);
});

test('Koe relays the note as plain text: that is private; it is asked once more', async () => {
  const k = await agentKit([kokoro()], { koe: { type: [CHECK, { text: 'Sunset is at 6:23, though overcast.' }, RELAY] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  assert.deepEqual(await said(k), ['Let me check.', 'Sunset is at 6:23, though it is overcast.']);
  assert.equal(k.sent['model-koe'].length, 3);
});

test('Koe only asks Kokoro a follow-up after the note: a note to Kokoro does not reach the user', async () => {
  const k = await agentKit([kokoro()], { koe: { type: [CHECK, { toolCalls: [{ name: 'tell_kokoro', input: { text: 'Retry in ten minutes?' } }, { name: 'sleep', input: {} }] }, RELAY] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  assert.deepEqual((await said(k)).slice(0, 2), ['Let me check.', 'Sunset is at 6:23, though it is overcast.']);
});

test('the note wakes Koe on its own (it had slept) and Koe sleeps at once: asked once more', async () => {
  const k = await agentKit([kokoro()], { koe: { type: [calls(['speak', { text: 'Let me check.' }], ['sleep', {}]), sleep, RELAY] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  assert.deepEqual(await said(k), ['Let me check.', 'Sunset is at 6:23, though it is overcast.']);
});

test('the user wrote again inside the wait, and Koe ends without answering: asked once more', async () => {
  const k = await agentKit([[{ delayMs: 1000, ...sleep }]], { koe: { type: [CHECK, { text: 'ok' }, { toolCalls: [{ name: 'speak', input: { text: 'Tomorrow is dry.' } }, { name: 'sleep', input: {} }] }] } });
  k.agent.send('Will it rain in Carmel tomorrow?');
  await until(() => k.agent.koe.waiting);
  k.agent.send('Which day is it?');
  await idleAtOnce(k, 2 * 1000 + 2000); // Kokoro's model takes its 1000 ms (delayMs) a call, and the second line can come in her first call and make one more (2034 ms under load, measured)
  assert.equal((await k.events(['tool.result'])).find((e) => e.data.name === 'wait')?.data.content, 'The user wrote: Which day is it?');
  assert.equal(k.sent['model-koe'].length, 3, 'asked once more');
  assert.equal(k.sent['model-koe'][1].toolRequired, true);
  assert.deepEqual((await said(k)).at(-1), 'Tomorrow is dry.');
});

test('Koe still says nothing after being asked: annai shows Kokoro\'s words for the user (for_user), with no "didn\'t answer" card', async () => {
  const k = await agentKit([kokoro()], { koe: { type: [CHECK, sleep] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  const shown = (await k.events(['reminder'])).map((e) => [(e.data.answer && "Shiori's answer"), e.data.text, e.data.unsaid]);
  assert.deepEqual(shown, [["Shiori's answer", FOR_USER, true]]);
  assert.ok(!k.notices.some((/** @type {any} */ n) => /didn't answer/.test(n.title)));
});

test('"Kokoro has nothing to add" and "was stopped" are not for the user: Koe may end quietly', async () => {
  const k = await agentKit([[sleep]], { koe: { type: [calls(['speak', { text: 'Let me look.' }], ['tell_kokoro', { text: 'Anything?' }], ['wait', { seconds: 600 }]), sleep] } });
  k.agent.send('Anything to see here?');
  await idleAtOnce(k);
  assert.equal(k.sent['model-koe'].length, 2);
  assert.deepEqual(k.notices, []);
  assert.deepEqual(await k.events(['reminder']), []);
});

// Item 3 (F25 again): Koe asked Kokoro anew 4 s after hearing "Kokoro was stopped", and the plan went on.
test("after the user's Stop, Koe's tell_kokoro is refused in words until the user writes again; then it goes through", async () => {
  // The delay holds Kokoro's first turn until the Stop cuts it; any later turn answers at once.
  const k = await agentKit([[{ delayMs: 30_000, ...sleep }, sleep]], { koe: { type: [
    CHECK,
    calls(['tell_kokoro', { text: 'Plan it anyway.' }], ['speak', { text: 'Stopped.' }], ['sleep', {}]),
    calls(['tell_kokoro', { text: 'Plan it, as asked.' }], ['sleep', {}]),
    sleep,
  ] } });
  const turns = () => (k.sent['model-0'] ?? []).length;
  k.agent.send('Plan our afternoon around the sunset');
  await until(() => turns() === 1 && k.agent.koe.waiting, 8000);
  k.agent.stopKokoro();
  await idleAtOnce(k);
  const asks = (await k.events(['tool.result'])).filter((e) => e.data.name === 'tell_kokoro');
  assert.equal(asks.length, 2);
  assert.equal(asks[1].data.ok, false);
  assert.match(asks[1].data.content, /the user stopped Kokoro/i);
  assert.equal(turns(), 1, 'Kokoro was not asked again');
  assert.deepEqual((await k.events(['note'])).filter((e) => e.data.from === 'koe').map((e) => e.data.text), ['When is sunset?']);
  // The user writes again: Koe may ask.
  k.agent.send('Yes, plan it.');
  await idleAtOnce(k);
  assert.equal((await k.events(['tool.result'])).filter((e) => e.data.name === 'tell_kokoro').at(-1).data.ok, true);
  // In the wake the user's words started, or a turn after it if it landed mid-turn: by design either way.
  assert.ok(k.sent['model-0'].some((/** @type {any} */ r) => JSON.stringify(r).includes('Plan it, as asked.')), "Koe's note reached Kokoro");
});

// The fix pass (M1): annai shows only what Kokoro meant the user to have, and a card or a question as itself.
/** Kokoro calls one tool while Koe talks (gated), then sleeps. @param {string} name @param {any} input */
const gated = (name, input) => [{ toolCalls: [{ name, input }, { name: 'sleep', input: {} }] }];
/** What annai showed by itself: reminders, and the cards it put up. @param {any} k */
const backstop = async (k) => (await k.events(['reminder'])).map((e) => [(e.data.answer && "Shiori's answer"), e.data.text]);

test("Kokoro's list fails and Koe never tells the user so, asked once more: still no card (plan decision 21)", async () => {
  // It fails once Koe waits for it: a failure nobody waited for gets a card, by #kokoroFailed's rule.
  /** @type {any} */
  let k = null;
  const hold = (/** @type {any} */ c) => (c.model.providerId === 'model-0' ? until(() => k?.agent.koe.waiting, 60_000) : Promise.resolve());
  k = await agentKit([[{ error: 'auth', message: 'bad key' }]], { koe: { type: [CHECK, sleep, sleep] }, hold });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.equal(k.sent['model-koe'].length, 3, 'asked once more');
  assert.match(JSON.stringify(k.sent['model-koe'][2].messages.at(-1)), /Kokoro's note/);
  assert.deepEqual(await backstop(k), []);
  assert.deepEqual(k.notices, []);
});

test("Kokoro's plain final text that Koe never says: Koe is asked once more, and annai shows nothing", async () => {
  const k = await agentKit([[{ text: 'Koe already answered this; nothing for me to do here.' }]], { koe: { type: [CHECK, sleep, sleep] } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual((await k.events(['note'])).filter((e) => e.data.from === 'kokoro').map((e) => e.data.why), ['final-text']);
  assert.equal(k.sent['model-koe'].length, 3, 'asked once more');
  assert.deepEqual(await backstop(k), []);
  assert.deepEqual(k.notices, []);
});

test("Kokoro's card, gated while Koe talks, that Koe never passes on: annai shows the card itself, whole, with no wrapper", async () => {
  const card = { title: 'Nepenthe', text: 'Open 11:30–22:00 today.', links: [{ label: 'Site', url: 'https://nepenthe.com' }] };
  const k = await agentKit([gated('show', { card })], { koe: { type: [CHECK, sleep, sleep] } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.equal(k.sent['model-koe'].length, 3, 'asked once more');
  const shows = await k.events(['out.show']);
  assert.equal(shows.length, 1);
  assert.deepEqual(shows[0].data.card, card);
  assert.deepEqual(await backstop(k), []);
  assert.deepEqual(k.notices, []);
  assert.ok(!JSON.stringify(await k.events(['reminder', 'out.show', 'out.ask', 'out.speak'])).includes('Kokoro wants to'));
});

test("Kokoro's question, gated, that Koe never asks: annai asks it with its buttons, and a tap reaches Koe", async () => {
  const k = await agentKit([gated('ask', { question: 'Which table time?', options: ['18:00', '19:30'] }), [sleep]], { koe: { type: [CHECK, sleep, sleep, calls(['speak', { text: 'Booked for 19:30.' }], ['sleep', {}])] } });
  k.agent.send('Book us at Nepenthe');
  await idleAtOnce(k);
  const asks = await k.events(['out.ask']);
  assert.deepEqual(asks.map((e) => [e.data.question, e.data.options]), [['Which table time?', ['18:00', '19:30']]]);
  assert.deepEqual(await backstop(k), []);
  assert.deepEqual(k.notices, []);
  k.agent.answer(asks[0].data.id, '19:30');
  await idleAtOnce(k);
  assert.equal((await k.events(['msg.user'])).at(-1).data.text, '19:30');
  assert.equal((await k.events(['out.speak'])).at(-1).data.text, 'Booked for 19:30.');
});

test("Kokoro's speak, gated, that Koe never passes on: annai shows it as Shiori's answer", async () => {
  const k = await agentKit([gated('speak', { text: 'It opens at 11:30 today.' })], { koe: { type: [CHECK, sleep, sleep] } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual(await backstop(k), [["Shiori's answer", 'It opens at 11:30 today.']]);
});

// The note annai gives answers the user's own message too (spec §7.1), whatever Koe said before it: on main, a Koe that had said nothing at all (nor asked
// Kokoro, which exempts a turn) got the "didn't answer" card beside the note, and its turn's end wasn't written (the turn-end look's observation 4).
test('Koe says nothing at all to the user\'s message, only waits, and never passes the note on: annai shows the note, which answers them: no "didn\'t answer" card, and Koe\'s turn ends', async () => {
  const k = await agentKit([kokoro()], { koe: { type: [calls(['wait', { seconds: 600 }]), sleep, sleep] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  assert.deepEqual(await said(k), []);
  assert.deepEqual(await backstop(k), [["Shiori's answer", FOR_USER]]);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ["Shiori's answer"]);
  assert.deepEqual((await k.events(['turn.end'])).filter((e) => e.data.half === 'koe').length, 1);
});

// Changed with the turn-end look's fix round 1: the note annai gives answers the user whatever they wrote, so this one, a line typed into Koe's wait, brings no
// "didn't answer" card either (it did before: a note shown that way counted only when the user had said nothing new); the card was the same shape's split by timing.
test('Koe owes a note and a message the user wrote in its wait, and says nothing: annai shows the note, which answers them, and no "didn\'t answer" card comes (spec §7.1)', async () => {
  const k = await agentKit([[{ delayMs: 300, toolCalls: [{ name: 'tell_koe', input: { text: SAY, for_user: FOR_USER } }, { name: 'sleep', input: {} }] }, sleep]], { koe: { type: [CHECK, { delayMs: 600, ...sleep }, sleep] } });
  k.agent.send('A sunset drink in Carmel');
  await until(() => k.agent.koe.waiting);
  k.agent.send('Which day is it?');
  await idleAtOnce(k);
  assert.deepEqual(await backstop(k), [["Shiori's answer", FOR_USER]]);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title).filter((t) => /didn't answer/.test(t)), []);
});

// The fix pass's security review: what annai shows for Kokoro is checked as Shiori's own show and ask check it.
test("a gated card of a kind no plugin draws isn't shown as a card: annai gives its words instead, as show refuses it", async () => {
  const k = await agentKit([gated('show', { card: { type: 'ferries', title: 'Nepenthe', text: 'Open till 10.', data: {} } })], { koe: { type: [CHECK, sleep, sleep] } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual(await k.events(['out.show']), []);
  assert.deepEqual(await backstop(k), [["Shiori's answer", 'Nepenthe: Open till 10.']]);
});

test('a gated card annai shows keeps only http(s) links, a photo and a booking inside the trip, and choices that are words, as show does', async () => {
  const card = {
    title: 'Nepenthe', text: 'Open till 10.',
    links: [{ label: 'Site', url: 'https://nepenthe.com' }, { label: 'Run', url: 'javascript:alert(1)' }, { label: 'Data', url: 'data:text/html,<script>1</script>' }],
    image: '/trip/../../me/secret.webp', booking: '/etc/passwd', choice: ['Book', 7],
  };
  const k = await agentKit([gated('show', { card })], { koe: { type: [CHECK, sleep, sleep] } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  const [shown] = await k.events(['out.show']);
  assert.deepEqual(shown.data.card, { title: 'Nepenthe', text: 'Open till 10.', links: [{ label: 'Site', url: 'https://nepenthe.com' }], choice: ['Book'] });
});

test("a gated question with an option that isn't words isn't asked: annai gives its words instead, as ask refuses it", async () => {
  const k = await agentKit([gated('ask', { question: 'Which table time?', options: ['18:00', 7] })], { koe: { type: [CHECK, sleep, sleep] } });
  k.agent.send('Book us at Nepenthe');
  await idleAtOnce(k);
  assert.deepEqual(await k.events(['out.ask']), []);
  assert.deepEqual(await backstop(k), [["Shiori's answer", 'Which table time? (18:00, 7)']]);
});

// The fix pass (S1): the cue asks for what the note adds, and Koe settles a note it has already said with already_told.
test("Koe already said what Kokoro's note says, and settles it with already_told: nothing is shown and Koe isn't asked again (probe P4)", async () => {
  const k = await agentKit([kokoro('Say: Nepenthe is open until 10 PM today.')], { koe: { type: { rules: [
    { match: 'the user wrote', reply: calls(['speak', { text: 'Nepenthe is open until 10 tonight.' }], ['sleep', {}]) },
    { match: 'a note from Kokoro', reply: calls(['already_told', {}], ['sleep', {}]) },
  ] } } });
  k.agent.send('Is Nepenthe open tonight?');
  await idleAtOnce(k);
  assert.deepEqual(await said(k), ['Nepenthe is open until 10 tonight.']);
  assert.equal(k.sent['model-koe'].length, 2, 'no cue');
  assert.deepEqual(await backstop(k), []);
  assert.deepEqual(k.notices, []);
});

test("the cue asks Koe for what the note adds, without changing what it claims, and names already_told; Koe answers it after the cue with already_told, and the note is shown on a silent card", async () => {
  const k = await agentKit([kokoro()], { koe: { type: [CHECK, sleep, calls(['already_told', {}], ['sleep', {}])] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  assert.equal(k.sent['model-koe'].length, 3);
  const cue = JSON.stringify(k.sent['model-koe'][2].messages.at(-1));
  assert.match(cue, /what it adds, without changing what it claims/);
  assert.match(cue, /already_told/);
  assert.doesNotMatch(cue, /Say what the note says/);
  assert.deepEqual(await backstop(k), [["Shiori's answer", FOR_USER]], 'the note, once, for a Koe that only says she told it');
});

// The user's pick (2026-11-12, "Show it silently"), for Koe · Chat as for a live Koe: a note she claims she already told is shown on a silent card,
// never settled on her word alone. A note she reached the user after is settled: the same step's speak does it.
test("Koe · Chat: already_told for a note it never said shows the note on a silent card, not aloud", async () => {
  const k = await agentKit([kokoro()], { koe: { type: [CHECK, sleep, calls(['already_told', {}], ['sleep', {}])] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  const cards = await k.events(['reminder']);
  assert.deepEqual(cards.map((e) => [e.data.text, Boolean(e.data.aloud)]), [[FOR_USER, false]]);
});

test("Koe · Chat: already_told in the reply that says the note too: nothing is shown, the user heard it", async () => {
  const k = await agentKit([kokoro()], { koe: { type: [CHECK, sleep, calls(['speak', { text: 'Sunset is at 6:23, though it is overcast.' }], ['already_told', {}], ['sleep', {}])] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  assert.deepEqual(await backstop(k), []);
  assert.deepEqual(await said(k), ['Let me check.', 'Sunset is at 6:23, though it is overcast.']);
});

test("already_told settles Kokoro's note, not a message the user wrote in Koe's wait: that is still owed", async () => {
  const k = await agentKit([[{ delayMs: 300, toolCalls: [{ name: 'tell_koe', input: { text: SAY } }, { name: 'sleep', input: {} }] }, sleep]], { koe: { type: [CHECK, { delayMs: 600, ...sleep }, calls(['already_told', {}], ['sleep', {}]), sleep] } });
  k.agent.send('A sunset drink in Carmel');
  await until(() => k.agent.koe.waiting);
  k.agent.send('Which day is it?');
  await idleAtOnce(k);
  assert.deepEqual(await backstop(k), []);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ["Shiori didn't answer"]);
});

test("Koe's instructions say a note it has already said is settled with already_told, and the tool is always on", async () => {
  const k = await agentKit([[sleep]], { koe: { type: [CHECK, sleep] } });
  k.agent.send('Hi');
  await idleAtOnce(k);
  const koe = k.sent['model-koe'][0];
  assert.match(koe.system, /if it adds nothing, call already_told/);
  assert.ok(koe.tools.some((/** @type {any} */ t) => t.name === 'already_told'));
  const { ALWAYS_ON } = await import('../../src/core/agent/tools.js');
  assert.ok(ALWAYS_ON.includes('already_told'));
});

// The fix pass (S3): forcing is bounded without a step limit.
test("Koe owes a note and keeps asking Kokoro instead: the cue comes after its first such step, two steps more at most, then annai shows the note (probe P5b)", async () => {
  const more = Array.from({ length: 40 }, (_, j) => calls(['tell_kokoro', { text: `More ${j}` }]));
  const k = await agentKit([kokoro('Say: it is open.', 'It is open.')], { koe: { type: [CHECK, ...more] } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  const koe = k.sent['model-koe'];
  assert.equal(koe.length, 4, 'the step that owed, then two more after the cue');
  assert.match(JSON.stringify(koe[2].messages.at(-1)), /Kokoro's note hasn't reached the user/);
  assert.deepEqual(await backstop(k), [["Shiori's answer", 'It is open.']]);
  assert.ok(!k.notices.some((/** @type {any} */ n) => /step limit/.test(n.title)));
});

test('Koe looks something up after the note, then says it: the cue comes once, and nothing is shown', async () => {
  const k = await agentKit([kokoro()], { koe: { type: [CHECK, calls(['recall', { query: 'sunset spots' }]), RELAY] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  assert.equal(k.sent['model-koe'].length, 3);
  assert.deepEqual((await said(k)).at(-1), 'Sunset is at 6:23, though it is overcast.');
  assert.deepEqual(await backstop(k), []);
});

// The fix pass (S2): "woke for" gives each reason once, so a cue already acted on isn't read again at every step.
test('"woke for" gives the wake\'s reasons on the first request only, and each reason or cue that joins later once, on the next; the lines stay in the transcript (probe P8)', async () => {
  const { NOTE_UNSAID } = await import('../../src/core/agent/loop.js');
  const k = await agentKit([kokoro('Say: sunset is at 6:23 PM.')], { koe: { type: [CHECK, sleep, calls(['speak', { text: 'Sunset is at 6:23.' }], ['recall', { query: 'sunset spots' }]), sleep] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  const woke = k.sent['model-koe'].map((/** @type {any} */ r) => String(r.tail).split('\n').find((l) => l.startsWith('woke for')) ?? '');
  assert.deepEqual(woke, ['woke for: the user wrote', 'woke for: a note from Kokoro', `woke for: ${NOTE_UNSAID}`, '']);
  const last = JSON.stringify(k.sent['model-koe'][3].messages);
  assert.ok(last.includes('sunset is at 6:23 PM') && last.includes("Kokoro's note hasn't reached the user"), 'the note and the cue are in the conversation');
});

test("the user's Try again after the Stop lifts its hold: Koe's tell_kokoro goes through again (the fix pass)", async () => {
  const k = await agentKit([[{ delayMs: 30_000, ...sleep }, sleep]], { koe: { type: [CHECK, sleep, calls(['tell_kokoro', { text: 'Plan it, as asked.' }], ['sleep', {}]), sleep] } });
  k.agent.send('Plan our afternoon around the sunset');
  await until(() => (k.sent['model-0'] ?? []).length === 1 && k.agent.koe.waiting, 8000);
  k.agent.stopKokoro();
  await idleAtOnce(k);
  k.agent.tryAgain();
  await idleAtOnce(k);
  const asks = (await k.events(['tool.result'])).filter((e) => e.data.name === 'tell_kokoro');
  assert.deepEqual(asks.map((e) => e.data.ok), [true, true]);
  assert.equal(k.sent['model-0'].length, 2, 'Kokoro was asked again');
});

// The second fix pass (M7): a gated card or question too broken to show reaches the user as its words, or as nothing but a Trace line.
test("a gated card with nothing annai can show and no words of its own: no card, nothing shown, and a line in the Trace", async () => {
  const k = await agentKit([gated('show', { card: { links: [{ label: 'Run', url: 'javascript:alert(1)' }] } })], { koe: { type: [CHECK, sleep, sleep] } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual(await k.events(['out.show']), []);
  assert.deepEqual(await backstop(k), []);
  const trace = (await k.events(['error'])).filter((e) => e.data.kind === 'unshown');
  assert.equal(trace.length, 1);
  assert.equal(trace[0].data.quiet, true);
});

test('a gated question too broken to ask reaches the user as its words, cut as a card\'s text is', async () => {
  const k = await agentKit([gated('ask', { question: `Which table? ${'x'.repeat(5000)}`, options: [] })], { koe: { type: [CHECK, sleep, sleep] } });
  k.agent.send('Book us at Nepenthe');
  await idleAtOnce(k);
  const [[title, text]] = await backstop(k);
  assert.equal(title, "Shiori's answer");
  assert.ok(text.startsWith('Which table?') && text.length <= 4000, String(text.length));
});

// voice-fix item 2 (the iPhone trace, 2026-10-22: "Tell them a short Big Sur story…" was shown, and read aloud): a note is words for Koe.
test("Kokoro's note with no words for the user that Koe never says: nothing is shown or said; Koe gets it again with the user's next message, and after that only the Trace has it", async () => {
  const note = 'Tell them sunset is at 6:23 PM tonight (timeanddate.com), and that it is overcast.';
  const k = await agentKit([kokoro(note), [sleep], [sleep]], { voice: { mode: 'on' }, koe: { type: [CHECK, sleep, sleep, sleep, sleep, sleep] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  assert.equal(k.sent['model-koe'].length, 3, 'asked once more');
  assert.deepEqual(await backstop(k), [], 'not shown');
  assert.ok(!k.said.some((/** @type {string} */ t) => t.includes('6:23')), 'not said');
  k.agent.send('And the weather?');
  await idleAtOnce(k);
  const after = k.sent['model-koe'].slice(3).map((/** @type {any} */ r) => JSON.stringify(r.messages)).join('');
  assert.ok(after.includes('sunset is at 6:23 PM tonight'), "the note is in Koe's next turn");
  assert.deepEqual(await backstop(k), []);
  assert.ok(!k.said.some((/** @type {string} */ t) => t.includes('6:23')));
  assert.equal((await k.events(['error'])).filter((e) => e.data.kind === 'unshown').length, 1, 'a quiet Trace line, once');
});

test("tell_koe gives Kokoro for_user, and Kokoro's instructions say to fill it when it has the user's answer", async () => {
  const k = await agentKit([kokoro()], { koe: { type: [CHECK, RELAY] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  const tell = k.sent['model-0'][0].tools.find((/** @type {any} */ t) => t.name === 'tell_koe');
  assert.deepEqual(tell.input.properties.for_user, { type: 'string' });
  assert.match(k.sent['model-0'][0].system, /for_user: the exact words for them/);
  const [note] = (await k.events(['note'])).filter((e) => e.data.from === 'kokoro');
  assert.equal(note.data.forUser, FOR_USER, 'kept with the note in the conversation');
});

// The review's minors: the words annai shows keep the old tidying, and a gated speak with no words leaves a Trace line.
test('for_user that starts "Say:" is shown without it, with a capital', async () => {
  const k = await agentKit([kokoro('Tell them sunset is at 6:23 PM.', 'say: sunset is at 6:23 PM tonight.')], { koe: { type: [CHECK, sleep, sleep] } });
  k.agent.send('A sunset drink in Carmel');
  await idleAtOnce(k);
  assert.deepEqual(await backstop(k), [["Shiori's answer", 'Sunset is at 6:23 PM tonight.']]);
});

test("Kokoro's speak with no words, gated, that Koe never passes on: nothing shown, and a quiet line in the Trace (review: it vanished)", async () => {
  const k = await agentKit([gated('speak', {})], { koe: { type: [CHECK, sleep, sleep] } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual(await backstop(k), []);
  assert.equal((await k.events(['error'])).filter((e) => e.data.kind === 'unshown' && e.data.quiet).length, 1);
});

// With voice off, a tap on Shiori holds voice on and opens the microphone for Koe's question: Kokoro's note still reaches the user, as it does with no tap.
// With no tap, Kokoro's words show as hers and the question stays up.
for (const tap of [false, true]) {
  test(`voice off, Koe asks the user a question with buttons and Kokoro answers while it waits${tap ? ' after a tap on Shiori, whose microphone is open for the answer: the question closes and Koe says the note' : ': her answer shows, and the question still waits for its tap'}`, async () => {
    /** @type {any} */
    let k = null;
    let go = false;
    const hold = (/** @type {any} */ c) => (c.model.providerId === 'model-0' ? until(() => go, 60_000) : Promise.resolve());
    k = await agentKit([tap ? kokoro() : [RELAY]], { koe: { type: [calls(['speak', { text: 'Let me look.' }], ['tell_kokoro', { text: 'When is sunset?' }], ['ask', { question: 'Want ideas for the evening?', options: ['Yes', 'No'] }]), RELAY] }, voice: { mode: 'off', speechIn: ['m-hear'] }, hold });
    k.agent.send('A sunset drink in Carmel');
    await until(() => k.agent.koe.pendingId !== null, 8000);
    if (tap) {
      assert.equal(k.agent.tap(), 'listening');
      await until(() => k.platform.log.includes('mic open'), 8000);
    }
    go = true;
    if (!tap) {
      await until(() => (k.sent['model-0'] ?? []).length === 1 && !k.agent.kokoro.busy, 8000);
      assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.half, e.data.text]), [['koe', 'Let me look.'], ['kokoro', 'Sunset is at 6:23, though it is overcast.']]);
      assert.notEqual(k.agent.koe.pendingId, null, 'the question still waits');
      k.agent.koe.interrupt();
      return void await idleAtOnce(k);
    }
    await until(() => k.agent.koe.pendingId === null, 8000);
    await idleAtOnce(k);
    assert.deepEqual(await said(k), ['Let me look.', 'Sunset is at 6:23, though it is overcast.']);
    assert.match((await k.events(['tool.result'])).find((e) => e.data.name === 'ask')?.data.content, /^Kokoro: see the note below\. Your question is closed/);
    assert.deepEqual(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('mic ')), ['mic open', 'mic close'], 'the listening ended at its silence limit, and none is left open');
  });
}

// Whatever ends a tap's listening lets the note rule look again: voice going off (the chip, or the earbuds taken out) closes the microphone under the tap's listening
// after Kokoro's note came and was held behind it, and the note is then taken, not held until the user answers (which may never happen).
test("voice off, Koe asks the user a question with buttons, a tap on Shiori opens the microphone, Kokoro's note comes while it listens and voice goes off before its silence limit: the question closes and Koe says the note", async () => {
  let go = false;
  const hold = (/** @type {any} */ c) => (c.model.providerId === 'model-0' ? until(() => go, 60_000) : Promise.resolve());
  // 8 s of the kit's time is 2 s here: room to turn voice off after the note and before the limit, on the real clock.
  const k = await agentKit([kokoro()], { koe: { type: [calls(['speak', { text: 'Let me look.' }], ['tell_kokoro', { text: 'When is sunset?' }], ['ask', { question: 'Want ideas for the evening?', options: ['Yes', 'No'] }]), RELAY] }, voice: { mode: 'off', speechIn: ['m-hear'] }, hold, agent: { secondMs: 250 } });
  k.agent.send('A sunset drink in Carmel');
  await until(() => k.agent.koe.pendingId !== null, 8000);
  assert.equal(k.agent.tap(), 'listening');
  await until(() => k.platform.log.includes('mic open'), 8000);
  go = true;
  // Kokoro's note is written, then queued to Koe: look at the log every millisecond, so voice goes off right after it.
  for (let i = 0; i < 8000 && !(await k.events(['note'])).some((/** @type {any} */ e) => e.data.from === 'kokoro'); i++) await new Promise((r) => setTimeout(r, 1));
  assert.notEqual(k.agent.koe.pendingId, null, 'the note is held behind the listening');
  await k.voice.choose('off');
  await until(() => k.agent.koe.pendingId === null, 1500);
  await idleAtOnce(k);
  assert.deepEqual(await said(k), ['Let me look.', 'Sunset is at 6:23, though it is overcast.']);
  assert.match((await k.events(['tool.result'])).find((e) => e.data.name === 'ask')?.data.content, /^Kokoro: see the note below\. Your question is closed/);
});

// Voice going off under Koe's own listening after it spoke (not a tap's, not a question's): the microphone is closed, so only typing answers it now, and Kokoro's answer shows as
// she makes it, not at that listening's silence limit.
test("voice on, Koe has spoken and listens for the user, voice goes off, and Kokoro answers before the 20 s are over: her answer shows at once, and Koe says nothing more", async () => {
  let go = false;
  const hold = (/** @type {any} */ c) => (c.model.providerId === 'model-0' ? until(() => go, 60_000) : Promise.resolve());
  // 20 s of the kit's time is 5 s here: room to turn voice off and have the note come, on the real clock.
  const k = await agentKit([[RELAY]], { koe: { type: [calls(['tell_kokoro', { text: 'When is sunset?' }], ['speak', { text: 'Let me look.' }]), sleep] }, voice: { mode: 'on', speechIn: ['m-hear'] }, hold, agent: { secondMs: 250 } });
  k.agent.send('A sunset drink in Carmel');
  await until(() => k.agent.koe.pendingId !== null && k.agent.state.name === 'listening', 8000);
  await k.voice.choose('off');
  await until(() => k.agent.koe.state.label === 'Your turn', 1500); // Koe's own words: the dock says Thinking while Kokoro's call is held (halves.js: state)
  go = true;
  await until(() => k.sent['model-0']?.length === 1 && !k.agent.kokoro.busy, 1500);
  const all = async () => (await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.half, e.data.text]);
  assert.deepEqual(await all(), [['koe', 'Let me look.'], ['kokoro', 'Sunset is at 6:23, though it is overcast.']]);
  await idleAtOnce(k, 8000);
  assert.equal((await all()).length, 2);
});

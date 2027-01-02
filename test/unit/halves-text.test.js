// With voice off, Kokoro tells the user herself (the user, 2026-12-22): her speak, show and ask reach the screen as she made them, and Koe says the first word
// only. With voice on, Live, and a turn annai starts, her words go through Koe (halves.test.js, koe-relay.test.js, halves-live.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, idleAtOnce, hear, rescript } from './agent-kit.js';
import { soon } from './koe-live-kit.js';
import { createTrip } from '../../src/core/scopes.js';
import { Halves } from '../../src/core/agent/halves.js';
import { selfTools } from '../../src/core/agent/self-tools.js';
import { syncPersonalities } from '../../src/core/agent/personalities.js';
import { useClock } from './clock.js';
import { utf8 } from '../../src/core/bytes.js';

const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
/** A reply that calls tools, then sleeps. @param {...[string, any]} calls */
const calls = (...calls) => ({ toolCalls: [...calls.map(([name, input]) => ({ name, input })), { name: 'sleep', input: {} }] });
/** A reply that calls tools, and her turn goes on. @param {...[string, any]} calls */
const goesOn = (...calls) => ({ toolCalls: calls.map(([name, input]) => ({ name, input })) });
/** Every text of a request's user messages. @param {any} req */
const userTexts = (req) => req.messages.filter((/** @type {any} */ m) => m.role === 'user').flatMap((/** @type {any} */ m) => m.parts.filter((/** @type {any} */ p) => p.type === 'text').map((/** @type {any} */ p) => p.text));
/** What the conversation shows, with who made it. @param {any} k @param {string} [scope] */
const shown = async (k, scope = k.trip) => (await k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(scope, { types: ['msg.user', 'out.speak', 'out.show', 'out.ask', 'reminder'] })))
  .map((/** @type {any} */ e) => [e.type, e.data.half ?? '', e.data.text ?? e.data.question ?? e.data.card?.title ?? e.data.reminders?.[0]?.text ?? '']);
/** Each call of a half's tool, as its result. @param {any} k @param {string} half @param {string} name */
const results = async (k, half, name) => (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.half === half && e.data.name === name).map((/** @type {any} */ e) => e.data.content);

/** Koe's usual reply to a typed line: a word or two, the line passed on, and a wait. */
const PASSED = goesOn(['speak', { text: 'One moment.' }], ['tell_kokoro', { text: 'Is Nepenthe open?' }], ['wait', { seconds: 30 }]);
/** Asked again, Koe would say something: a test sees it. */
const KOE = { rules: [{ match: 'the user wrote', reply: PASSED }, { match: '.', reply: calls(['speak', { text: 'Koe again.' }]) }] };
const ANSWER = 'Nepenthe is open till 10 tonight.';
const REPLY = calls(['speak', { text: ANSWER }]);
/**
 * The kit with a Koe as slow as a real one: each of its replies comes 2 s after it is asked (20 ms at the kit's secondMs 10; GATHER.quiet is 1.5 s), so Kokoro's turn
 * begins at Koe's first words, before its tell_kokoro, as in the real runs' records. A test's own hold runs after it. (Under useClock, as every test here is.)
 * @param {Parameters<typeof agentKit>[0]} scripts @param {NonNullable<Parameters<typeof agentKit>[1]>} [o]
 */
const slowKit = (scripts, o = {}) => agentKit(scripts, { ...o, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe') await new Promise((r) => { setTimeout(r, 20); }); await o.hold?.(c); } });

test("voice off, a typed question: Koe's first word, then Kokoro's answer as she wrote it, once; Koe makes one request, and reads the answer at the next line", async (t) => {
  useClock(t);
  const k = await slowKit([{ rules: [{ match: 'the user wrote', times: 1, reply: REPLY }, { match: '.', reply: sleep }] }], { koe: { type: { rules: [{ match: 'the user wrote', times: 1, reply: PASSED }, { match: '.', reply: calls(['speak', { text: "You're welcome." }]) }] } } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual(await shown(k), [['msg.user', '', 'Is Nepenthe open?'], ['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', ANSWER]]);
  assert.equal(k.sent['model-koe'].length, 1, 'its wait ends its turn, and nothing wakes it');
  assert.deepEqual(await results(k, 'koe', 'wait'), ['Kokoro tells the user itself.']);
  assert.deepEqual((await k.events(['note'])).map((e) => e.data.from), ['koe'], 'no note to Koe');
  assert.match(k.sent['model-0'][0].tail, /^koe: gives the first word, as voice is off: tell the user the rest directly/m);
  assert.match(k.sent['model-koe'][0].tail, /^Voice is off: Kokoro tells the user its answers itself, .*; a note it sends you, you still say\. .*thanks, an “ok” or a “never mind” that answers no question of Shiori's \(never silence\)/m);
  k.agent.send('Thanks!');
  await idleAtOnce(k);
  assert.ok(userTexts(k.sent['model-koe'][1]).includes(`[said to the user] "${ANSWER}"`), JSON.stringify(userTexts(k.sent['model-koe'][1])));
  assert.deepEqual((await shown(k)).slice(3), [['msg.user', '', 'Thanks!'], ['out.speak', 'koe', "You're welcome."]], 'Koe answered it alone, and Kokoro is not asked for more');
});

/** A write that is refused. */
const BAD = /** @type {[string, any]} */ (['write', { path: '/nowhere/x.json', content: '{}' }]);

test("voice off, words of hers written after a failed call of the same reply are not shown: only what she says once she has seen the error, or what a reply holds whose sleep ends the turn all the same", async (t) => {
  useClock(t);
  for (const [tool, input] of /** @type {const} */ ([['speak', { text: 'Filed your booking.' }], ['show', { card: { title: 'Filed', text: 'Your booking.' } }], ['ask', { question: 'Filed. Add it to the plan?', options: ['Yes', 'No'] }]])) {
    const k = await slowKit([[calls(BAD, [tool, input]), calls(['speak', { text: "Sorry, it isn't filed." }])]], { koe: { type: KOE } });
    k.agent.send('File my booking.');
    await idleAtOnce(k);
    assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', "Sorry, it isn't filed."]], tool);
    assert.match((await results(k, 'kokoro', tool))[0], /^Not shown: a call before it/);
  }
  // Her turn goes on past a sleep twice at most: the third reply's sleep ends it, and held, its words would reach no one.
  const k = await slowKit([[calls(BAD, ['speak', { text: 'One.' }]), calls(BAD, ['speak', { text: 'Two.' }]), calls(BAD, ['speak', { text: "I couldn't file it." }])]], { koe: { type: KOE } });
  k.agent.send('File my booking.');
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', "I couldn't file it."]]);
});

test("a tell_koe written after a failed call of the same reply: with voice off the tool's own refusal answers it, which never says to tell Koe; with voice on it is held, not sent to Koe", async (t) => {
  useClock(t);
  for (const [voice, want] of /** @type {[any, RegExp][]} */ ([[undefined, /^Not sent: tell the user yourself/], [{ mode: 'on', speechIn: ['m-hear'] }, /^Not sent to Koe: a call before it/]])) {
    const k = await slowKit([[calls(BAD, ['tell_koe', { text: 'Filed.' }]), calls(['speak', { text: "It isn't filed." }])]], { koe: { type: KOE }, ...(voice ? { voice } : {}) });
    k.agent.send('File my booking.');
    await idleAtOnce(k);
    assert.match((await results(k, 'kokoro', 'tell_koe'))[0], want);
  }
});

test("voice off, a card of Koe's refused beside its wait, where Kokoro tells the user itself: the wait doesn't end Koe's turn, so it reads the error", async (t) => {
  useClock(t);
  const k = await slowKit([[REPLY]], { koe: { type: [goesOn(['show', {}], ['tell_kokoro', { text: 'Is Nepenthe open?' }], ['wait', { seconds: 30 }]), sleep] } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual([k.sent['model-koe'].length, await results(k, 'koe', 'wait')], [2, ['Kokoro tells the user itself.']]);
});

test('voice on, his speak or his question after a failed call of the same reply is held as a tell_koe is: Koe gets no note of it, only what he says once he has seen the error', async (t) => {
  useClock(t);
  for (const [tool, input] of /** @type {[string, any][]} */ ([['speak', { text: 'Filed.' }], ['ask', { question: 'Filed. Add it to the plan?', options: ['Yes', 'No'] }]])) {
    const k = await slowKit([[calls(BAD, [tool, input]), calls(['speak', { text: "It isn't filed." }])]], { koe: { type: KOE }, voice: { mode: 'on', speechIn: ['m-hear'] } });
    k.agent.send('File my booking.');
    await idleAtOnce(k);
    assert.match((await results(k, 'kokoro', tool))[0], /^Not sent to Koe: a call before it/);
    assert.deepEqual((await k.events(['note'])).filter((e) => e.data.from === 'kokoro').map((e) => e.data.text), ["It isn't filed."], tool);
  }
  // A card held the same way was never for Koe: it reads that it wasn't shown.
  const k = await slowKit([[calls(BAD, ['show', { card: { title: 'Nepenthe', text: 'Open till 10.' } }]), calls(['speak', { text: "It isn't filed." }])]], { koe: { type: KOE }, voice: { mode: 'on', speechIn: ['m-hear'] } });
  k.agent.send('File my booking.');
  await idleAtOnce(k);
  assert.match((await results(k, 'kokoro', 'show'))[0], /^Not shown: a call before it/);
});

test("voice off, Koe's note landing after Kokoro's turn began is no new line: a reply that answered without sleep is not asked for again", async (t) => {
  useClock(t);
  for (const first of [goesOn(['speak', { text: ANSWER }]), goesOn(['show', { card: { title: 'Nepenthe', text: 'Open till 10.' } }])]) {
    const k = await slowKit([[first, sleep, REPLY]], { koe: { type: KOE } });
    k.agent.send('Is Nepenthe open?');
    await idleAtOnce(k);
    assert.equal((await shown(k)).filter(([, half]) => half === 'kokoro').length, 1, 'answered once');
    assert.deepEqual([k.sent['model-0'].length, k.notices.length], [2, 0]);
  }
});

test("voice off, a Koe slower than the 3.5 s Kokoro waits for it, passing the line on after her words are out: her question stays up, and an answer without a sleep is not asked for again", async (t) => {
  useClock(t);
  const late = async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe') await new Promise((r) => { setTimeout(r, 30); }); }; // with slowKit's 2 s: 5 s
  const q = await slowKit([[goesOn(['ask', { question: 'Which day?', options: ['Thu', 'Fri'] }]), sleep]], { koe: { type: KOE }, hold: late });
  q.agent.send('Plan the mission visit.');
  await until(() => q.sent['model-koe']?.length === 1 && !q.agent.koe.busy, 5000);
  assert.deepEqual([q.agent.kokoro.pendingId !== null, await results(q, 'kokoro', 'ask')], [true, []]);
  assert.deepEqual((await shown(q)).slice(1), [['out.ask', 'kokoro', 'Which day?'], ['out.speak', 'koe', 'One moment.']]);
  q.agent.stop();
  await idleAtOnce(q);
  /** @type {any} */
  let k = null;
  k = await slowKit([[goesOn(['speak', { text: ANSWER }]), sleep, calls(['speak', { text: 'Again.' }])]], { koe: { type: KOE },
    hold: async (/** @type {any} */ c) => { await late(c); if (c.model.providerId === 'model-0' && k.sent['model-0'].length === 2) await until(() => k.sent['model-koe']?.length === 1 && !k.agent.koe.busy, 5000); } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'kokoro', ANSWER], ['out.speak', 'koe', 'One moment.']]);
  assert.deepEqual([k.sent['model-0'].length, k.notices.length], [2, 0]);
});

test('voice off, "never mind" typed while Kokoro works, which Koe answers alone: the line before, passed on, is not asked for again, and no card says she didn\'t answer', async (t) => {
  useClock(t);
  const look = goesOn(['list', { path: '/trip/' }]);
  const again = calls(['speak', { text: 'Again.' }]);
  // It comes while her first step runs, so both of Koe's lines join her at once; or a step later, the passed one already hers.
  for (const [script, at] of /** @type {[any, number][]} */ ([[{ rules: [{ match: "hasn't been answered", reply: again }, { match: '.', reply: sleep }] }, 1], [[look, look, sleep, again], 2]])) {
    let go = false;
    /** @type {any} */
    let k = null;
    k = await slowKit([script], { koe: { type: [PASSED, calls(['speak', { text: 'Okay.' }]), sleep] }, hold: async (/** @type {any} */ c) => {
      const n = c.model.providerId === 'model-0' ? k.sent['model-0'].length : 0;
      if (n && n <= at) await until(() => (n < at ? k.sent['model-koe']?.length === 1 && !k.agent.koe.busy : go), 60_000);
    } });
    k.agent.send('Is Nepenthe open?');
    await until(() => k.sent['model-0']?.length === at && !k.agent.koe.busy);
    k.agent.send('never mind');
    await until(() => k.sent['model-koe'].length === 2 && !k.agent.koe.busy);
    go = true;
    await idleAtOnce(k);
    assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], ['msg.user', '', 'never mind'], ['out.speak', 'koe', 'Okay.']], String(at));
    assert.deepEqual([k.sent['model-0'].length, k.notices.length], [at === 1 ? 2 : 3, 0]);
  }
});

/**
 * A Kokoro who looks it up, then does what annai's last line asks, as a small model does: with one that names what has had no answer he gives his reply, with none he goes to sleep.
 * His look-up is out until go(). @param {any} k @param {any} reply
 */
const obeys = (k, reply) => {
  const scripted = k.llm.types().get('scripted');
  const run = scripted.run;
  let n = 0;
  scripted.run = (/** @type {any} */ c) => {
    if (c.model.providerId !== 'model-0') return run(c);
    const script = [++n === 1 ? goesOn(['list', { path: '/trip/' }]) : /\n\[annai\] They have had no answer yet to "Is Nepenthe open\?": .*$/.test(c.request.tail) ? reply : sleep];
    return run({ ...c, endpoint: { ...c.endpoint, id: `obeys-${n}`, tunables: { script } } });
  };
};
// They ask for something that takes a look, and say thanks while he looks: what he found reaches them all the same, once, whether they type or talk.
for (const how of ['typed, voice off', 'said, voice on']) test(`"okay, thanks" ${how}, while Kokoro looks up what they asked, which Koe answers: they still get what he found, once`, async (t) => {
  useClock(t);
  const aloud = how.startsWith('said');
  let go = false;
  /** @type {any} */
  let k = null;
  k = await slowKit([[sleep]], {
    koe: { type: [PASSED, aloud ? goesOn(['speak', { text: "You're welcome." }]) : calls(['speak', { text: "You're welcome." }]), calls(['speak', { text: ANSWER }]), calls(['speak', { text: 'Koe again.' }])] },
    ...(aloud ? { voice: { speechIn: ['m-hear'], hears: ['is Nepenthe open', 'okay, thanks'] }, agent: { secondMs: 1000 } } : {}),
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && k.sent['model-0'].length === 1) await until(() => go, 60_000); },
  });
  obeys(k, aloud ? calls(['tell_koe', { text: ANSWER, for_user: ANSWER }]) : REPLY);
  const line = async (/** @type {string} */ text) => {
    if (!aloud) return k.agent.send(text);
    if (k.agent.state.name !== 'listening') k.agent.tap();
    await until(() => k.agent.state.name === 'listening', 60_000);
    await hear(k, 'where-eat');
  };
  await line('Is Nepenthe open?');
  await until(() => k.sent['model-0']?.length === 1 && k.sent['model-koe']?.length === 1, 60_000);
  await line('Okay, thanks');
  const said = async () => (await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.half, e.data.text]);
  await soon(async () => (await said()).length === 2, 60_000);
  go = true;
  await idleAtOnce(k, 1e6);
  assert.deepEqual(await said(), [['koe', 'One moment.'], ['koe', "You're welcome."], [aloud ? 'koe' : 'kokoro', ANSWER]]);
});

test("voice off, a file handed over that Koe takes without passing anything on, and Kokoro files and reports in plain words: Koe says them, a clash among them", async (t) => {
  useClock(t);
  const k = await slowKit([{ rules: [{ match: '.', times: 1, reply: goesOn(['write', { path: '/trip/notes.md', content: 'Ferry, Friday.' }]), then: { text: 'Filed your ferry ticket; the 9:00 sailing clashes with breakfast.' } }] }],
    { koe: { type: { rules: [{ match: 'a note from Kokoro', reply: calls(['speak', { text: 'Filed, but it clashes with breakfast.' }]) }, { match: '.', reply: calls(['speak', { text: 'Got it.' }]) }] } } });
  await k.ws.write(k.trip, '/files/ferry.pdf', utf8('%PDF-1.4'), { author: 'user', type: 'application/pdf' });
  k.agent.send('', { handed: [{ path: '/files/ferry.pdf', name: 'ferry.pdf', type: 'application/pdf', size: 8 }], handover: 'h-1' });
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'Got it.'], ['out.speak', 'koe', 'Filed, but it clashes with breakfast.']]);
});

/** Makes Kokoro's first reply one grounded in the provider's own search ("From Google Search"). @param {any} k */
const searched = (k) => {
  const scripted = k.llm.types().get('scripted');
  const run = scripted.run;
  let once = true;
  scripted.run = async function* (/** @type {any} */ c) {
    for await (const e of run(c)) {
      if (e.type === 'stop' && once && c.model.providerId === 'model-0') {
        once = false;
        yield { type: 'attribution', source: 'Google Search', text: 'Open till 10.', links: [{ url: 'https://nepenthe.com', title: 'nepenthe.com' }] };
      }
      yield e;
    }
  };
};

test("voice off, Kokoro's search card (From Google Search) is her answer: Koe doesn't say its words again, and a failure of her model after it is a card, not a note to say; with voice on Koe says them, as ever", async (t) => {
  useClock(t);
  const found = { text: 'Open till 10.', toolCalls: [{ name: 'list', input: { path: '/trip/' } }] };
  const koe = { rules: [{ match: 'a note from Kokoro', reply: calls(['speak', { text: 'Open till ten.' }]) }, { match: '.', reply: PASSED }] };
  for (const [script, voice, lines, cards] of /** @type {const} */ ([
    [{ rules: [{ match: '.', reply: { text: 'Open till 10.' } }] }, 'off', [['out.speak', 'koe', 'One moment.']], 0],
    [[found, { error: 'auth', message: 'bad key' }], 'off', [['out.speak', 'koe', 'One moment.']], 1],
    [[found, calls(['speak', { text: 'And parking is free.' }])], 'off', [['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', 'And parking is free.']], 0],
    [{ rules: [{ match: '.', reply: { text: 'Open till 10.' } }] }, 'on', [['out.speak', 'koe', 'One moment.'], ['out.speak', 'koe', 'Open till ten.']], 0],
  ])) {
    const k = await slowKit([script], { koe: { type: koe }, ...(voice === 'on' ? { voice: { mode: voice, speechIn: ['m-hear'] } } : {}) });
    searched(k);
    k.agent.send('Is Nepenthe open?');
    await idleAtOnce(k);
    assert.equal((await k.events(['grounded'])).length, 1);
    assert.deepEqual([(await shown(k)).slice(1), k.notices.length], [lines, cards], voice);
    assert.deepEqual((await k.events(['note'])).filter((e) => e.data.from === 'kokoro').map((e) => e.data.why), voice === 'on' ? ['final-text'] : []);
  }
  // In a reminder's turn it is as with voice on, voice off or not: Koe says her words beside the card.
  const rem = await slowKit([[{ text: 'Open till 10.' }, sleep]], { koe: { type: { rules: [koe.rules[0], { match: '.', reply: calls(['speak', { text: 'Time to leave.' }]) }] } } });
  searched(rem);
  rem.agent.wake({ kind: 'trigger', text: 'Time to leave for Nepenthe.', fallbacks: [{ watch: 'w-1', text: 'Leave for Nepenthe.' }] });
  await idleAtOnce(rem);
  assert.deepEqual([(await rem.events(['grounded'])).length, await shown(rem)], [1, [['out.speak', 'koe', 'Time to leave.'], ['out.speak', 'koe', 'Open till ten.']]]);
  // With voice on the card settles nothing: Koe passes the line on after it, her next call fails, and Koe says so aloud, with no card.
  /** @type {any} */
  let on = null;
  on = await slowKit([[found, { error: 'auth', message: 'bad key' }]], {
    koe: { type: { rules: [{ match: 'a note from Kokoro', reply: calls(['speak', { text: "I couldn't check that." }]) }, { match: '.', reply: calls(['speak', { text: 'One moment.' }], ['tell_kokoro', { text: 'Is Nepenthe open?' }]) }] } },
    voice: { mode: 'on', speechIn: ['m-hear'] }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && on.sent['model-0'].length === 2) await until(() => on.sent['model-koe']?.length === 1 && !on.agent.koe.busy, 5000); },
  });
  searched(on);
  on.agent.send('Is Nepenthe open?');
  await idleAtOnce(on);
  assert.deepEqual([on.said, on.notices], [['One moment.', "I couldn't check that."], []]);
});

test("a card a tool of hers writes (tune_personality): with voice on it says nothing for her, so Koe still says her plain words, or hears at once that there is nothing to add; with voice off it is her answer on screen, and her plain words are her own notes", async (t) => {
  useClock(t);
  const tune = goesOn(['tune_personality', { text: '# Shiori\nShorter.\n', reason: 'shorter answers' }]);
  const NOTED = calls(['speak', { text: 'I moved your 9:00 note too.' }]);
  for (const [voice, end, why] of /** @type {[string, any, string[]][]} */ ([['on', { text: 'Moved the 9:00 note.' }, ['final-text']], ['on', sleep, ['nothing-to-add']], ['off', { text: 'Moved the 9:00 note.' }, []], ['off', sleep, []]])) {
    const k = await slowKit([[tune, end, sleep]], { koe: { type: { rules: [{ match: 'a note from Kokoro', reply: NOTED }, { match: 'the user wrote', reply: PASSED }, { match: '.', reply: sleep }] } },
      utility: [{ toolCalls: [{ name: 'review', input: { approve: true, why: 'ok' } }] }], ...(voice === 'on' ? { voice: { mode: voice, speechIn: ['m-hear'] } } : {}) });
    await syncPersonalities({ ws: k.ws, presets: k.presets });
    k.agent.send('Talk shorter, and move my 9:00 note.');
    await idleAtOnce(k, 60_000);
    assert.deepEqual((await k.events(['note'])).filter((e) => e.data.from === 'kokoro').map((e) => e.data.why), why, voice);
    assert.deepEqual((await shown(k)).slice(2), [['out.show', 'kokoro', 'I adjusted my personality'], ...(voice === 'on' ? [['out.speak', 'koe', 'I moved your 9:00 note too.']] : [])], voice);
    assert.deepEqual(await results(k, 'koe', 'wait'), [voice === 'on' ? 'Kokoro: see the note below.' : 'Kokoro tells the user itself.']); // never its whole 30 s
  }
});

test("voice off: Kokoro's card is shown whole, with its links and all its words, and her question waits for its tap: Koe says neither, and the dock shows the question, not Thinking…", async (t) => {
  useClock(t);
  const card = { title: 'Carmel Mission', text: `**Thu:** 10 am to 4 pm. ${'Tickets at the gate. '.repeat(20).trim()}`, links: [{ label: 'Visit', url: 'https://carmelmission.org/visit/' }], place: { name: 'Carmel Mission', lat: 36.54, lng: -121.92 } };
  const k = await slowKit([{ rules: [{ match: 'the user wrote', reply: goesOn(['show', { card }], ['ask', { question: 'Add it to the plan?', options: ['Yes', 'No'] }]), then: calls(['speak', { text: 'Added.' }]) }] }], { koe: { type: KOE } });
  k.agent.send('A card for the mission, please.');
  await until(() => k.agent.kokoro.pendingId !== null);
  assert.deepEqual([k.agent.state.name, k.agent.state.wait], ['waiting', 'ask']);
  const [e] = await k.events(['out.show']);
  assert.deepEqual([e.data.half, e.data.card], ['kokoro', card]);
  k.agent.answer(/** @type {string} */ (k.agent.kokoro.pendingId), 'Yes');
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.show', 'kokoro', 'Carmel Mission'], ['out.ask', 'kokoro', 'Add it to the plan?'], ['msg.user', '', 'Yes'], ['out.speak', 'kokoro', 'Added.']]);
  assert.equal(k.sent['model-koe'].length, 1);
  k.agent.send('And the card said?');
  await until(() => k.sent['model-koe'].length === 2);
  const [line] = userTexts(k.sent['model-koe'][1]).filter((/** @type {string} */ x) => x.startsWith('[shown to the user]'));
  assert.ok(line.includes(JSON.stringify(card.text).slice(1, -1)), "all the card's words are Koe's to answer from");
  k.agent.stop();
  await idleAtOnce(k);
});

test("voice off: a tap Kokoro's question got is owed an answer: a turn that only sleeps on it is asked once more", async (t) => {
  useClock(t);
  const k = await slowKit([{ rules: [{ match: "hasn't been answered", reply: calls(['speak', { text: 'Added.' }]) }, { match: 'the user wrote', reply: goesOn(['ask', { question: 'Add it?', options: ['Yes', 'No'] }]), then: sleep }] }], { koe: { type: KOE } });
  k.agent.send('The mission looks nice.');
  await until(() => k.agent.kokoro.pendingId !== null);
  k.agent.answer(/** @type {string} */ (k.agent.kokoro.pendingId), 'Yes');
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).at(-1), ['out.speak', 'kokoro', 'Added.']);
});

test("voice off, a line typed instead of a tap on Kokoro's question, a yes too, gets Koe's word as any line does and ends her question as her answer; annai's own card still takes what is typed, and Koe is not asked", async (t) => {
  useClock(t);
  const ask = goesOn(['ask', { question: 'Add it?', options: ['Yes', 'No'] }]);
  /** A kit whose Kokoro, as a real one, answers after Koe has given its word to the line. */
  const after = async (/** @type {any} */ reply) => {
    /** @type {any} */
    let k = null;
    k = await slowKit([[ask, reply]], { koe: { type: KOE }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && k.sent['model-0'].length === 2) await until(() => k.sent['model-koe']?.length === 2 && !k.agent.koe.busy, 5000); } });
    await k.ws.write(k.trip, '/files/flight.pdf', utf8('%PDF-1.4'), { author: 'user', type: 'application/pdf' });
    k.agent.send('The mission looks nice.');
    await until(() => k.agent.kokoro.pendingId !== null);
    return k;
  };
  for (const typed of ['yes', 'And the museum?']) {
    const k = await after(calls(['speak', { text: 'Done.' }]));
    k.agent.send(typed);
    await idleAtOnce(k);
    assert.deepEqual((await shown(k)).slice(2), [['out.ask', 'kokoro', 'Add it?'], ['msg.user', '', typed], ['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', 'Done.']], typed);
    assert.match((await results(k, 'kokoro', 'ask'))[0], /^Your question is closed, its buttons too: what the user sent follows\./);
    assert.ok(userTexts(k.sent['model-0'][1]).includes(`[the user typed] "${typed}"`), JSON.stringify(userTexts(k.sent['model-0'][1])));
    assert.deepEqual([k.sent['model-koe'].length, k.sent['model-0'].length], [2, 2]);
  }
  // Should Koe keep such a line to itself, it has ended her question all the same: nothing is left waiting for a tap.
  /** @type {any} */
  let a = null;
  a = await slowKit([[ask, calls(['speak', { text: 'Done.' }])]], { koe: { type: [PASSED, calls(['speak', { text: 'Okay.' }]), sleep] }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && a.sent['model-0'].length === 2) await until(() => a.sent['model-koe']?.length === 2 && !a.agent.koe.busy, 5000); } });
  a.agent.send('The mission looks nice.');
  await until(() => a.agent.kokoro.pendingId !== null && !a.agent.koe.busy);
  a.agent.send('yes');
  await idleAtOnce(a);
  assert.deepEqual((await shown(a)).slice(-2), [['out.speak', 'koe', 'Okay.'], ['out.speak', 'kokoro', 'Done.']]);
  // Files handed over end it too, as for one Shiori: nothing waits for a tap to be filed.
  const f = await after(calls(['speak', { text: 'Filed.' }]));
  f.agent.send('', { handed: [{ path: '/files/flight.pdf', name: 'flight.pdf', type: 'application/pdf', size: 8 }], handover: 'h-1' });
  await idleAtOnce(f);
  assert.deepEqual((await shown(f)).slice(-1), [['out.speak', 'kokoro', 'Filed.']]);
  assert.equal(f.sent['model-koe'].length, 2);
  // Her question went out before their yes, so it is no answer to it: where Koe passes the yes on once she has acted on it without a word, she is asked for one.
  /** @type {any} */
  let y = null;
  y = await slowKit([[ask, calls(['write', { path: '/trip/notes.md', content: 'The mission, Thursday.' }]), sleep, calls(['speak', { text: 'Added.' }])]], { koe: { type: KOE },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe' && y.sent['model-koe'].length === 2) await until(() => y.sent['model-0'].length === 2 && !y.agent.kokoro.busy, 5000); } });
  y.agent.send('The mission looks nice.');
  await until(() => y.agent.kokoro.pendingId !== null && !y.agent.koe.busy);
  y.agent.send('yes');
  await idleAtOnce(y);
  assert.deepEqual((await shown(y)).slice(-2), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', 'Added.']]);
  assert.match(y.sent['model-0'][3].tail, /hasn't been answered/);
  const c = await slowKit([[sleep]], { koe: { type: KOE } });
  const got = c.agent.confirm({ id: 'x-1', wake: 'w-1' }, { question: 'May I?', options: ['Yes', 'No'] });
  await until(() => c.agent.kokoro.pendingId !== null);
  c.agent.send('What for?');
  await got;
  await idleAtOnce(c);
  assert.equal(c.sent['model-koe'], undefined, 'as before: it ends the card, and Kokoro reads it');
});

test("voice off: Kokoro's tell_koe is refused, and its reply's sleep waits until she has read that: a card and a note with the same words show the card once, and a note that is all she sent, her answer after a \"let me check\" too, she then says herself", async (t) => {
  useClock(t);
  const card = { title: 'Cannery Row to Carmel', text: 'About 15 minutes.' };
  const both = await slowKit([[calls(['show', { card }], ['tell_koe', { text: 'About 15 minutes.', for_user: 'About 15 minutes.' }]), sleep]], { koe: { type: KOE } });
  both.agent.send('How long is the drive?');
  await idleAtOnce(both);
  assert.deepEqual((await shown(both)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.show', 'kokoro', 'Cannery Row to Carmel']]);
  assert.match((await results(both, 'kokoro', 'tell_koe'))[0], /^Not sent: tell the user yourself/);
  assert.match((await results(both, 'kokoro', 'sleep'))[0], /^Not asleep: a call in this reply failed/);
  assert.equal(both.sent['model-0'].length, 2, 'the card reached them: she adds nothing, and is asked for nothing');
  const look = goesOn(['speak', { text: 'Let me check the hours.' }], ['list', { path: '/trip/' }]);
  for (const first of [[], [look]]) {
    const alone = await slowKit([[...first, calls(['tell_koe', { text: 'Say for_user.', for_user: ANSWER }]), REPLY]], { koe: { type: KOE } });
    alone.agent.send('Is Nepenthe open?');
    await idleAtOnce(alone);
    assert.deepEqual((await shown(alone)).slice(1), [['out.speak', 'koe', 'One moment.'], ...first.map(() => ['out.speak', 'kokoro', 'Let me check the hours.']), ['out.speak', 'kokoro', ANSWER]]);
    assert.deepEqual([...both.notices, ...alone.notices], []);
  }
  // A correction nobody asked for, sent the old way: Koe had answered alone.
  const fixed = await slowKit([[calls(['tell_koe', { text: 'It closes at 9 today.' }]), calls(['speak', { text: 'It closes at 9 today.' }])]], { koe: { type: { rules: [{ match: '.', reply: calls(['speak', { text: 'It closes at 10.' }]) }] } } });
  fixed.agent.send('When does it close?');
  await idleAtOnce(fixed);
  assert.deepEqual((await shown(fixed)).slice(1), [['out.speak', 'koe', 'It closes at 10.'], ['out.speak', 'kokoro', 'It closes at 9 today.']]);
});

test("voice off while she works, after a first note: her last words, refused as a note, she then says herself", async (t) => {
  useClock(t);
  let go = false;
  /** @type {any} */
  let k = null;
  k = await slowKit([[goesOn(['tell_koe', { text: 'Say you are saving it.' }]), calls(['tell_koe', { text: 'Saved: bring coats.' }]), calls(['speak', { text: 'Saved your note.' }])]], {
    koe: { type: { rules: [{ match: 'the user wrote', reply: PASSED }, { match: 'a note from Kokoro', reply: calls(['speak', { text: 'Saving it now.' }]) }, { match: '.', reply: sleep }] } },
    voice: { mode: 'on', speechIn: ['m-hear'] }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && k.sent['model-0'].length === 2) await until(() => go, 60_000); },
  });
  k.agent.send('Save a note: bring coats');
  await until(() => k.sent['model-0']?.length === 2 && !k.agent.koe.busy, 20_000);
  await k.voice.choose('off');
  go = true;
  await idleAtOnce(k, 60_000);
  assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'koe', 'Saving it now.'], ['out.speak', 'kokoro', 'Saved your note.']]);
});

test("voice off, what Koe passed on is Kokoro's to answer: ending with nothing said, or in plain words once Koe's line has reached her, she is asked once more; silent again, the card says so. What Koe answered alone, she may leave", async (t) => {
  useClock(t);
  const words = { text: 'It is open till 10, I think.' };
  // Her plain words come after a look-up here, by when Koe has passed the line on: the note is in her next step.
  for (const script of [{ rules: [{ match: "hasn't been answered", reply: REPLY }, { match: '.', reply: sleep }] }, [goesOn(['list', { path: '/trip/' }]), words, REPLY]]) {
    /** @type {any} */
    let k = null;
    k = await slowKit([script], { koe: { type: KOE }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && Array.isArray(script) && k.sent['model-0'].length === 1) await until(() => k.sent['model-koe']?.length === 1 && !k.agent.koe.busy, 5000); } });
    k.agent.send('Is Nepenthe open?');
    await idleAtOnce(k);
    assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', ANSWER]]);
    assert.deepEqual(k.notices, []);
  }
  // Ending before Koe has passed the line on, her plain words are Koe's to say, as with voice on: once.
  const early = await slowKit([[words]], { koe: { type: { rules: [{ match: 'a note from Kokoro', reply: calls(['speak', { text: 'Open till ten, I think.' }]) }, { match: '.', reply: PASSED }] } } });
  early.agent.send('Is Nepenthe open?');
  await idleAtOnce(early);
  assert.deepEqual((await shown(early)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'koe', 'Open till ten, I think.']]);
  assert.deepEqual([early.sent['model-0'].length, early.notices.length], [1, 0]);
  const silent = await slowKit([{ rules: [{ match: '.', reply: sleep }] }], { koe: { type: KOE } });
  silent.agent.send('Is Nepenthe open?');
  await idleAtOnce(silent);
  assert.deepEqual(silent.notices.map((n) => n.title), ["Shiori didn't answer"]);
  assert.equal(silent.sent['model-koe'].length, 1);
  await rescript(silent, { rules: [{ match: "hasn't been answered", reply: REPLY }, { match: '.', reply: sleep }] });
  silent.notices[0].actions[0].run(); // Try again: Kokoro's alone, so a turn of hers that says nothing is asked once more too
  await idleAtOnce(silent);
  assert.deepEqual((await shown(silent)).at(-1), ['out.speak', 'kokoro', ANSWER]);
  // A reminder that fires while she looks it up is nobody's answer: the line is still owed.
  /** @type {any} */
  let r = null;
  let go = false;
  const look = goesOn(['list', { path: '/trip/' }]);
  r = await slowKit([[look, look, sleep, REPLY]], { koe: { type: { rules: [{ match: 'the user wrote', reply: PASSED }, { match: '.', reply: calls(['speak', { text: 'Time to leave.' }]) }] } }, hold: async (/** @type {any} */ c) => {
    const n = c.model.providerId === 'model-0' ? r.sent['model-0'].length : 0;
    if (n === 1 || n === 2) await until(() => (n === 1 ? r.sent['model-koe']?.length === 1 && !r.agent.koe.busy : go), 60_000);
  } });
  r.agent.send('Is Nepenthe open?');
  await until(() => r.sent['model-0']?.length === 2 && !r.agent.koe.busy);
  r.agent.wake({ kind: 'trigger', text: 'Time to leave for the walk.', fallbacks: [{ watch: 'w-1', text: 'Leave for the walk.' }] });
  await until(() => r.sent['model-koe'].length >= 2 && !r.agent.koe.busy);
  go = true;
  await idleAtOnce(r);
  assert.deepEqual((await shown(r)).slice(2), [['out.speak', 'koe', 'Time to leave.'], ['out.speak', 'kokoro', ANSWER]]);
  // What Koe answered alone she may leave; words she ends that in go to Koe, as with voice on, which hears them and says nothing more.
  for (const end of [sleep, { text: 'Koe answered this.' }]) {
    const alone = await slowKit([{ rules: [{ match: '.', reply: end }] }], { koe: { type: { rules: [{ match: 'a note from Kokoro', reply: calls(['already_told', {}]) }, { match: '.', reply: calls(['speak', { text: 'Hello! Off to Carmel at nine.' }]) }] } } });
    alone.agent.send('Good morning!');
    await idleAtOnce(alone);
    assert.deepEqual((await shown(alone)).slice(1), [['out.speak', 'koe', 'Hello! Off to Carmel at nine.']]);
    assert.deepEqual([alone.sent['model-koe'].length, alone.sent['model-0'].length, alone.notices.length], [end === sleep ? 1 : 2, 1, 0]);
  }
});

test("voice off, her answer out and then a tell_koe of the same words: she reads that it is refused, and isn't told the user hasn't been answered", async (t) => {
  useClock(t);
  const k = await slowKit([{ rules: [{ match: "hasn't been answered", reply: calls(['speak', { text: 'Again.' }]) }, { match: 'the user wrote', times: 1, reply: goesOn(['speak', { text: ANSWER }]), then: calls(['tell_koe', { text: ANSWER }]) }, { match: '.', reply: sleep }] }], { koe: { type: KOE } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', ANSWER]]);
  assert.match((await results(k, 'kokoro', 'tell_koe'))[0], /^Not sent: tell the user yourself/);
  assert.deepEqual([k.sent['model-0'].length, k.notices.length], [3, 0]);
});

test("voice off, a line typed into a reminder's turn that has told Koe its part: her answer, refused as a note, is still owed, and she is asked for it", async (t) => {
  useClock(t);
  /** @type {() => void} */ let go = () => {};
  const first = new Promise((r) => { go = () => r(undefined); });
  const tick = () => new Promise((r) => { setTimeout(r, 2); });
  let n = 0;
  const k = await slowKit([[goesOn(['tell_koe', { text: 'Traffic is light.' }]), calls(['tell_koe', { text: 'Park at the Foam Street garage.' }]), sleep, calls(['speak', { text: 'Park at the Foam Street garage.' }])]], {
    koe: { type: { rules: [{ match: 'a note from Kokoro', reply: calls(['speak', { text: 'Traffic is light.' }]) }, { match: 'the user wrote', reply: PASSED }, { match: '.', reply: calls(['speak', { text: 'Time to leave.' }]) }] } },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && n++ === 0) await first; },
  });
  k.agent.wake({ kind: 'trigger', text: 'Leave for the aquarium now.', fallbacks: [{ watch: 'w1', text: 'Leave for the aquarium now.' }] });
  while (!(await shown(k)).some(([, half]) => half === 'koe')) await tick();
  k.agent.send('where can we park');
  while (!(await results(k, 'koe', 'tell_kokoro')).length) await tick();
  go();
  await idleAtOnce(k);
  assert.deepEqual(await results(k, 'kokoro', 'tell_koe').then((r) => r.map((x) => x.startsWith('Not sent'))), [false, true]);
  assert.deepEqual((await shown(k)).filter(([, half]) => half === 'kokoro'), [['out.speak', 'kokoro', 'Park at the Foam Street garage.']]);
  assert.deepEqual(k.notices.map((/** @type {any} */ x) => x.title), []);
});

test("voice off, a tap on another card's choice while Kokoro's question waits: it closes the question, and she doesn't read it as its answer", async (t) => {
  useClock(t);
  const k = await slowKit([[goesOn(['ask', { question: 'Move dinner to 7?', options: ['Yes', 'No'] }]), calls(['speak', { text: 'Sushi it is; dinner stays at 6.' }])]], { koe: { type: KOE } });
  k.agent.send('Move dinner?');
  await until(() => k.agent.kokoro.pendingId !== null && !k.agent.koe.busy);
  k.agent.send('Sushi', { chose: true });
  await idleAtOnce(k);
  const [ask] = await results(k, 'kokoro', 'ask');
  assert.doesNotMatch(ask, /chose|Sushi/);
  assert.deepEqual((await shown(k)).filter(([, half]) => half === 'kokoro'), [['out.ask', 'kokoro', 'Move dinner to 7?'], ['out.speak', 'kokoro', 'Sushi it is; dinner stays at 6.']]);
});

test("where Kokoro doesn't talk to the user herself (Koe down), a tell_koe refused after one that went through leaves her turn having told Koe, as with voice on", async (t) => {
  useClock(t);
  /** @type {any} */
  let k = null;
  k = await slowKit([[goesOn(['tell_koe', { text: 'Say you are saving it.' }]), calls(['tell_koe', { text: 'Saved.' }]), calls(['speak', { text: 'Saved your note.' }])]], {
    koe: { type: { rules: [{ match: 'a note from Kokoro', reply: { error: 'auth', message: 'bad key' } }, { match: '.', reply: PASSED }] } }, voice: { mode: 'on', speechIn: ['m-hear'] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && k.sent['model-0'].length === 2) await until(() => k.agent.koeState === 'down', 60_000); },
  });
  k.agent.send('Save a note: bring coats');
  await idleAtOnce(k, 60_000);
  assert.match((await results(k, 'kokoro', 'tell_koe'))[1], /^Not sent: tell the user yourself/);
  assert.equal((await results(k, 'kokoro', 'sleep'))[0], 'asleep', "its reply's sleep runs");
  assert.equal(k.sent['model-0'].some((/** @type {any} */ r) => /hasn't been answered/.test(r.tail)), false);
});

test("voice off, a slow Koe that passes the line on once Kokoro has answered it: its wait ends its turn, and nobody is asked again", async (t) => {
  useClock(t);
  /** @type {any} */
  let k = null;
  k = await slowKit([{ rules: [{ match: '.', reply: REPLY }] }], { koe: { type: KOE }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe') await until(() => k.sent['model-0']?.length > 0 && !k.agent.kokoro.busy, 5000); } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'kokoro', ANSWER], ['out.speak', 'koe', 'One moment.']]);
  assert.deepEqual([k.sent['model-koe'].length, k.sent['model-0'].length], [1, 1]);
});

test("the same where Kokoro's search card is the whole answer: nobody is asked again", async (t) => {
  useClock(t);
  /** @type {any} */
  let k = null;
  k = await slowKit([{ rules: [{ match: '.', reply: { text: 'Open till 10.', toolCalls: [{ name: 'sleep', input: {} }] } }] }], { koe: { type: KOE }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe') await until(() => k.sent['model-0']?.length > 0 && !k.agent.kokoro.busy, 5000); } });
  searched(k);
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual([(await k.events(['grounded'])).length, (await shown(k)).slice(1)], [1, [['out.speak', 'koe', 'One moment.']]]);
  assert.deepEqual([k.sent['model-koe'].length, k.sent['model-0'].length], [1, 1]);
  // Left and come back to, the log alone decides what she told: the card is marked as her answer, so nobody goes back to it.
  await k.agent.open(await createTrip(k.ws, { title: 'Carmel' }));
  await idleAtOnce(k);
  await k.agent.open(k.trip);
  await idleAtOnce(k);
  assert.deepEqual([k.sent['model-0'].length, (await k.events(['grounded']))[0].data.direct], [1, true]);
});

test("voice off, Kokoro's whole reply a changed personality: it answers nothing, so Koe's question that comes late is still hers to answer, on the open page as after a reload", async (t) => {
  useClock(t);
  const tune = calls(['tune_personality', { text: '# Shiori\nShorter.\n', reason: 'shorter answers' }]);
  /** @type {any} */
  let k = null;
  k = await slowKit([[tune, REPLY]], { koe: { type: KOE }, utility: [{ toolCalls: [{ name: 'review', input: { approve: true, why: 'ok' } }] }],
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe') await until(() => k.sent['model-0']?.length > 0 && !k.agent.kokoro.busy, 5000); } });
  await syncPersonalities({ ws: k.ws, presets: k.presets });
  k.agent.send('Is Nepenthe open? And talk shorter.');
  await idleAtOnce(k, 60_000);
  assert.equal(k.sent['model-0'].length, 2, 'Koe asked, and the card was no answer');
  assert.deepEqual((await shown(k)).slice(-1), [['out.speak', 'kokoro', ANSWER]]);
});

test("voice off, Koe waits without passing anything on, and Kokoro has nothing to say: Koe hears so and answers, as ever", async (t) => {
  useClock(t);
  const k = await slowKit([{ rules: [{ match: '.', reply: sleep }] }], { koe: { type: { rules: [{ match: 'the user wrote', reply: goesOn(['speak', { text: 'One moment.' }], ['wait', { seconds: 30 }]), then: calls(['speak', { text: 'I have nothing on that.' }]) }] } } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'koe', 'I have nothing on that.']]);
});

test("voice off, a reminder: Koe says it at once, and what Kokoro adds goes through Koe, who has said it; a line typed into that turn is answered once, through a Koe that waits for it, or by Kokoro where Koe doesn't", async (t) => {
  useClock(t);
  const koe = { rules: [{ match: 'a note from Kokoro', reply: calls(['speak', { text: 'And bring a coat.' }]) }, { match: 'the user wrote', reply: PASSED }, { match: '.', reply: calls(['speak', { text: 'Time to leave.' }]) }] };
  const wake = { kind: /** @type {const} */ ('trigger'), text: 'Time to leave for the walk.', fallbacks: [{ watch: 'w-1', text: 'Leave for the walk.' }] };
  for (const adds of [calls(['tell_koe', { text: 'It is cold there: bring a coat.', for_user: 'Bring a coat.' }]), { text: 'It is cold there: bring a coat.' },
    calls(['speak', { text: 'It is cold there: bring a coat.' }]), calls(['show', { card: { title: 'Bring a coat', text: 'It is cold there.' } }])]) {
    const k = await slowKit([[adds, REPLY]], { koe: { type: koe } });
    k.agent.wake(wake);
    await idleAtOnce(k);
    // Her card goes up as she made it, and in text says itself: Koe is asked for no word about it.
    const card = adds.toolCalls?.[0].name === 'show';
    // (With this slow Koe it is up before her line, as Kokoro's turn starts at once.)
    assert.deepEqual(await shown(k), card ? [['out.show', 'kokoro', 'Bring a coat'], ['out.speak', 'koe', 'Time to leave.']] : [['out.speak', 'koe', 'Time to leave.'], ['out.speak', 'koe', 'And bring a coat.']]);
    assert.equal((await k.events(['note'])).length, card ? 0 : 1);
    assert.match(k.sent['model-0'][0].tail, /^koe: talking with the user \(use tell_koe\)$/m);
    k.agent.send('Is Nepenthe open?'); // the next line is Kokoro's to answer again
    await idleAtOnce(k);
    assert.deepEqual((await shown(k)).slice(2), [['msg.user', '', 'Is Nepenthe open?'], ['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', ANSWER]]);
  }
  // Koe passes something on as it says it: still a reminder's turn, so its wait and her note are as ever.
  const asks = goesOn(['speak', { text: 'Time to leave.' }], ['tell_kokoro', { text: 'Anything to add?' }], ['wait', { seconds: 30 }]);
  for (const adds of [true, false]) {
    /** @type {any} */
    let a = null;
    a = await slowKit([adds ? [calls(['tell_koe', { text: 'Bring a coat.' }])] : { rules: [{ match: '.', reply: sleep }] }], { koe: { type: [asks, calls(['speak', { text: adds ? 'And bring a coat.' : 'Nothing more on it.' }]), sleep] }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && a.sent['model-0'].length === 1) await until(() => a.agent.koe.waiting, 5000); } });
    a.agent.wake(wake);
    await idleAtOnce(a);
    assert.deepEqual(await shown(a), [['out.speak', 'koe', 'Time to leave.'], ['out.speak', 'koe', adds ? 'And bring a coat.' : 'Nothing more on it.']]);
    assert.deepEqual(await results(a, 'koe', 'wait'), ['Kokoro: see the note below.']);
  }
  // They write while Kokoro works on it.
  for (const waits of [true, false]) {
    /** @type {any} */
    let j = null;
    const typed = waits ? PASSED : calls(['speak', { text: 'One moment.' }], ['tell_kokoro', { text: 'Is Nepenthe open?' }]);
    j = await slowKit([[goesOn(['tell_kokoro', {}]), REPLY]], { koe: { type: { rules: [{ match: 'a note from Kokoro', reply: calls(['speak', { text: 'Open till ten.' }]) }, { match: 'the user wrote', reply: typed }, { match: '.', reply: calls(['speak', { text: 'Time to leave.' }]) }] } },
      hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0' && j.sent['model-0'].length === 1) await until(() => j.sent['model-koe']?.length > 1 && (j.agent.koe.waiting || !j.agent.koe.busy), 5000); } });
    j.agent.wake(wake);
    await until(() => j.sent['model-0']?.length === 1);
    j.agent.send('Is Nepenthe open?');
    await idleAtOnce(j);
    assert.match(j.sent['model-0'][1].tail, waits ? /^koe: talking with the user/m : /^koe: gives the first word/m);
    assert.deepEqual(await shown(j), [['out.speak', 'koe', 'Time to leave.'], ['msg.user', '', 'Is Nepenthe open?'], ['out.speak', 'koe', 'One moment.'], waits ? ['out.speak', 'koe', 'Open till ten.'] : ['out.speak', 'kokoro', ANSWER]]);
  }
});

test("voice off, Kokoro's turn on a typed line ends telling nobody before Koe waits: her wait still ends on it, as no note of his can come", async (t) => {
  useClock(t);
  /** @type {any} */
  let k = null;
  let asks = 0;
  k = await slowKit([{ rules: [{ match: '.', reply: sleep }] }], { koe: { type: [goesOn(['speak', { text: 'One moment.' }], ['tell_kokoro', { text: 'Is Nepenthe open?' }]), goesOn(['wait', { seconds: 1 }]), sleep] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe' && ++asks === 2) await until(() => k.sent['model-0']?.length > 0 && !k.agent.kokoro.busy, 5000); } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual(await results(k, 'koe', 'wait'), ['Kokoro tells the user itself.']);
});

test("voice off, Kokoro has answered in one conversation, and Koe waits in another where he hasn't: her wait runs there", async (t) => {
  useClock(t);
  const k = await slowKit([{ rules: [{ match: '.', reply: REPLY }] }], { koe: { type: [PASSED, goesOn(['speak', { text: 'Let me see.' }], ['wait', { seconds: 1 }]), sleep] } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).at(-1), ['out.speak', 'kokoro', ANSWER]);
  const other = await createTrip(k.ws, { title: 'Elsewhere' });
  await k.agent.open(other);
  k.agent.send('Hello');
  await idleAtOnce(k);
  const waited = (await k.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(other, { types: ['tool.result'] }))).filter((/** @type {any} */ e) => e.data.half === 'koe' && e.data.name === 'wait').map((/** @type {any} */ e) => e.data.content);
  assert.equal(waited.length, 1);
  assert.notEqual(waited[0], 'Kokoro tells the user itself.');
});

test("voice off, Undo's Stop falls after Koe passed the line on and before her wait: the wait ends at once all the same, so Undo doesn't sit it out", async (t) => {
  useClock(t);
  /** @type {() => void} */
  let go = () => {};
  const gate = new Promise((r) => { go = () => r(undefined); });
  let asks = 0;
  const k = await slowKit([{ rules: [{ match: '.', reply: sleep }] }], { koe: { type: [goesOn(['speak', { text: 'One moment.' }], ['tell_kokoro', { text: 'Is Nepenthe open?' }]), goesOn(['wait', { seconds: 30 }]), sleep] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe' && ++asks === 2) await gate; } });
  k.agent.send('Is Nepenthe open?');
  await until(() => asks === 2, 5000);
  k.agent.stopKokoro();
  go();
  await idleAtOnce(k);
  assert.deepEqual(await results(k, 'koe', 'wait'), ['Kokoro tells the user itself.']);
});

test("voice off, after a reminder's turn, a line Koe passes on before Kokoro's turn has begun: its wait ends on it as for any typed line", async (t) => {
  useClock(t);
  // A fast Koe here: its tell_kokoro and wait run before Kokoro's turn starts, so the turn that counts is not the reminder's before it.
  const passes = goesOn(['tell_kokoro', { text: 'Is Nepenthe open?' }], ['wait', { seconds: 30 }]);
  const k = await agentKit([[sleep, REPLY]], { koe: { type: [calls(['speak', { text: 'Time to leave.' }]), passes, sleep] } });
  k.agent.wake({ kind: 'trigger', text: 'Time to leave for the walk.', fallbacks: [{ watch: 'w-1', text: 'Leave for the walk.' }] });
  await idleAtOnce(k);
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual(await results(k, 'koe', 'wait'), ['Kokoro tells the user itself.']);
});

test("voice off, a reminder Koe asks Kokoro about after Kokoro's turn on it ended: Koe's wait runs, no card says Shiori didn't answer, and Koe's block doesn't say whose the answers are", async (t) => {
  useClock(t);
  /** @type {any} */
  let k = null;
  k = await slowKit([{ rules: [{ match: '.', reply: sleep }] }], { koe: { type: [goesOn(['speak', { text: 'Time to leave.' }], ['tell_kokoro', { text: 'Anything to add about the walk?' }], ['wait', { seconds: 30 }]), calls(['speak', { text: 'Nothing more on it.' }]), sleep] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe') await until(() => k.sent['model-0']?.length > 0 && !k.agent.kokoro.busy, 5000); } });
  k.agent.wake({ kind: 'trigger', text: 'Time to leave for the walk.', fallbacks: [{ watch: 'w-1', text: 'Leave for the walk.' }] });
  await idleAtOnce(k);
  assert.deepEqual(await shown(k), [['out.speak', 'koe', 'Time to leave.'], ['out.speak', 'koe', 'Nothing more on it.']]);
  assert.deepEqual([k.notices.length, k.sent['model-koe'].length, (await results(k, 'koe', 'wait'))[0]], [0, 2, 'Kokoro: see the note below.']);
  assert.equal(k.sent['model-koe'].some((/** @type {any} */ r) => /Voice is off/.test(r.tail)), false);
});

test("voice off, Koe cuts Kokoro's reminder turn with the line they typed into it: she answers it herself", async (t) => {
  useClock(t);
  const cut = calls(['speak', { text: 'One moment.' }], ['tell_kokoro', { text: 'Is Nepenthe open?', mode: 'immediate' }]);
  const k = await slowKit([[{ delayMs: 60_000, ...sleep }, REPLY]], { koe: { type: { rules: [{ match: 'the user wrote', reply: cut }, { match: '.', reply: calls(['speak', { text: 'Time to leave.' }]) }] } } });
  k.agent.wake({ kind: 'trigger', text: 'Time to leave for the walk.', fallbacks: [{ watch: 'w-1', text: 'Leave for the walk.' }] });
  await until(() => k.sent['model-0']?.length === 1);
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).at(-1), ['out.speak', 'kokoro', ANSWER]);
  assert.match(k.sent['model-0'][1].tail, /^koe: gives the first word/m);
});

test("voice turned on while Kokoro works: her answer goes through Koe, aloud; turned off while Koe waits for it: through Koe too, in text. Once each way", async (t) => {
  useClock(t);
  for (const to of /** @type {const} */ (['on', 'off'])) {
    let go = false;
    const k = await slowKit([{ rules: [{ match: 'the user wrote', reply: REPLY }, { match: '.', reply: sleep }] }], {
      koe: { type: { rules: [{ match: 'the user wrote', times: 1, reply: PASSED, then: calls(['speak', { text: 'Open till ten.' }]) }, { match: '.', reply: calls(['speak', { text: 'Open till ten.' }]) }] } },
      voice: { mode: to === 'on' ? 'off' : 'on', speechIn: ['m-hear'] }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await until(() => go, 60_000); },
    });
    k.agent.send('Is Nepenthe open?');
    await until(() => k.sent['model-0']?.length === 1 && (to === 'on' ? !k.agent.koe.busy : k.agent.koe.waiting), 20_000);
    await k.voice.choose(to);
    go = true;
    await idleAtOnce(k, 60_000);
    assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'koe', 'Open till ten.']], to);
    assert.equal(k.said.includes('Open till ten.'), to === 'on', to);
    const [first, last] = [k.sent['model-koe'][0], k.sent['model-koe'].at(-1)].map((/** @type {any} */ r) => /Voice is off: Kokoro tells/.test(r.tail));
    assert.deepEqual([first, last], to === 'on' ? [true, false] : [false, true], `${to}: Koe's block says whose the answers are with voice off alone`);
  }
});

test("voice off, a tap on Shiori and a spoken line: the exchange is voice's, so Koe says Kokoro's answer aloud", async (t) => {
  useClock(t);
  const k = await slowKit([{ rules: [{ match: '.', reply: REPLY }] }], { koe: { type: { rules: [{ match: 'the user spoke', reply: PASSED }, { match: 'a note from Kokoro', reply: calls(['speak', { text: 'Open till ten.' }]) }, { match: '.', reply: sleep }] } }, voice: { mode: 'off', speechIn: ['m-hear'], hears: ['is Nepenthe open'] } });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await idleAtOnce(k, 60_000);
  assert.deepEqual((await shown(k)).filter(([type]) => type.startsWith('out.')), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'koe', 'Open till ten.']]);
  assert.ok(k.said.includes('Open till ten.'));
});

test("voice off, a tap on Shiori while Kokoro's question waits: once Koe has answered the spoken line, voice is let go, though her question stays up", async (t) => {
  useClock(t);
  const k = await slowKit([[goesOn(['ask', { question: 'Move it?', options: ['Yes', 'No'] }]), calls(['speak', { text: 'Moved.' }])]],
    { koe: { type: { rules: [{ match: 'the user spoke', reply: calls(['speak', { text: 'Dinner is at 6:30.' }]) }, { match: 'the user wrote', reply: PASSED }, { match: '.', reply: sleep }] } }, voice: { mode: 'off', speechIn: ['m-hear'], hears: ['when is dinner'] } });
  k.agent.send('Do they feed the otters?');
  await until(() => k.agent.kokoro.pendingId !== null);
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await until(() => k.said.includes('Dinner is at 6:30.') && !k.voice.on, 20_000);
  assert.equal(k.agent.kokoro.pendingId !== null, true);
  k.agent.stop();
  await idleAtOnce(k);
});

test("voice off, a tap on Shiori while annai's own card waits for its buttons: the card is not her question, so voice is held and it is said aloud", async (t) => {
  useClock(t);
  const question = 'Open your Kyoto trip?';
  let go = false;
  /** @type {any} */
  let k = null;
  k = await slowKit([[goesOn(['grant', {}]), calls(['speak', { text: 'Done.' }])]], {
    koe: { type: { rules: [{ match: 'the user spoke', reply: goesOn(['speak', { text: 'One moment.' }], ['tell_kokoro', { text: 'Open the Kyoto trip.' }], ['wait', { seconds: 30 }]) }, { match: '.', reply: sleep }] } },
    voice: { mode: 'off', speechIn: ['m-hear'], hears: ['open my Kyoto trip'], playMs: 40 }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await until(() => go, 60_000); },
  });
  k.agent.addLoopTools([{ name: 'grant', pluginId: 'core', group: 'Trips', description: 'x', input: { type: 'object', properties: {} }, run: async (/** @type {any} */ _i, /** @type {any} */ call) => JSON.stringify(await k.agent.confirm(call, { question, options: ['Open', 'Not now'] })) }]);
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await until(() => k.said.includes('One moment.') && !k.agent.koe.busy && !k.agent.koe.listensOn && !k.agent.koe.voicing, 60_000); // Koe is quiet when the card goes up
  go = true;
  await until(() => k.platform.log.includes(`play m-say:${question}`), 60_000);
  assert.equal(k.voice.on, true);
  k.agent.stop();
  await idleAtOnce(k, 60_000);
});

test("voice off, Kokoro's models fail after Koe's first word: Koe tells the user it couldn't be checked", async (t) => {
  useClock(t);
  const k = await slowKit([[{ error: 'auth', message: 'bad key' }]], { koe: { type: { rules: [{ match: 'the user wrote', reply: PASSED }, { match: '.', reply: calls(['speak', { text: "I couldn't check that. Shall I try again?" }]) }] } } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'koe', "I couldn't check that. Shall I try again?"]]);
});

test("voice off, Kokoro's next call fails after her answer is on screen: Koe isn't told she couldn't check, a card says the failure, and the line's Try again wakes her", async (t) => {
  useClock(t);
  const k = await slowKit([[goesOn(['speak', { text: ANSWER }]), { error: 'auth', message: 'bad key' }]], { koe: { type: { rules: [{ match: '.', reply: PASSED }] } } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', ANSWER]]);
  assert.deepEqual([(await k.events(['note'])).map((e) => e.data.from), k.sent['model-koe'].length, k.notices.length], [['koe'], 1, 1]);
  await rescript(k, [calls(['speak', { text: 'It has parking too.' }])]);
  k.llm.bench.clear('m-0');
  k.agent.tryAgain();
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).slice(3), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', 'It has parking too.']]);
  // "Thanks" typed before the answer was out, which Koe answers alone, changes nothing of it.
  let go = false;
  const w = await slowKit([[REPLY, { error: 'auth', message: 'bad key' }]], { koe: { type: { rules: [{ match: 'a note from Kokoro', reply: calls(['speak', { text: "I couldn't check that." }]) }, { match: 'the user wrote', times: 1, reply: PASSED }, { match: '.', reply: calls(['speak', { text: "You're welcome." }]) }] } },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await until(() => go, 60_000); } });
  w.agent.send('Is Nepenthe open?');
  await until(() => w.sent['model-0']?.length === 1 && !w.agent.koe.busy);
  w.agent.send('thanks');
  await until(() => w.sent['model-koe'].length === 2 && !w.agent.koe.busy);
  go = true;
  await idleAtOnce(w);
  assert.deepEqual((await shown(w)).slice(1), [['out.speak', 'koe', 'One moment.'], ['msg.user', '', 'thanks'], ['out.speak', 'koe', "You're welcome."], ['out.speak', 'kokoro', ANSWER]]);
  assert.equal(w.notices.length, 1);
});

test("voice off, a line typed while Kokoro works on the one before: Koe's word to it, then her answers, and Koe says none of them", async (t) => {
  useClock(t);
  let go = false;
  const k = await slowKit([[goesOn(['speak', { text: ANSWER }]), calls(['speak', { text: 'And the museum opens at 10.' }])]], { koe: { type: KOE }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await until(() => go, 60_000); } });
  k.agent.send('Is Nepenthe open?');
  await until(() => k.sent['model-0']?.length === 1);
  k.agent.send('And the museum?');
  await until(() => k.sent['model-koe'].length === 2 && !k.agent.koe.busy);
  go = true;
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).filter(([type]) => type === 'out.speak'), [['out.speak', 'koe', 'One moment.'], ['out.speak', 'koe', 'One moment.'], ['out.speak', 'kokoro', ANSWER], ['out.speak', 'kokoro', 'And the museum opens at 10.']]);
  assert.equal(k.sent['model-koe'].length, 2);
});

test("voice off, a second line typed while her first call runs: her answer to the first, out before she has read the second, answers the first alone, and the second is still owed", async (t) => {
  useClock(t);
  let go = false;
  const k = await slowKit([{ rules: [{ match: "hasn't been answered", reply: calls(['speak', { text: 'The museum opens at 10.' }]) }, { match: 'the user wrote', times: 1, reply: goesOn(['speak', { text: ANSWER }]) }, { match: '.', reply: sleep }] }],
    { koe: { type: KOE }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await until(() => go, 60_000); } });
  k.agent.send('Is Nepenthe open?');
  await until(() => k.sent['model-0']?.length === 1 && !k.agent.koe.busy);
  k.agent.send('And the museum?');
  await until(() => k.sent['model-koe'].length === 2 && !k.agent.koe.busy);
  go = true;
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).filter(([type, half]) => type === 'out.speak' && half === 'kokoro').map(([, , text]) => text), [ANSWER, 'The museum opens at 10.']);
});

test("voice off, Kokoro leaves a line unanswered: the conversation keeps its own line of it, with Try again, not set aside", async (t) => {
  useClock(t);
  const k = await slowKit([{ rules: [{ match: '.', reply: sleep }] }], { koe: { type: KOE } });
  k.agent.send('Is Nepenthe open?');
  await idleAtOnce(k);
  const [e] = await k.events(['error']);
  assert.deepEqual([e.data.half, e.data.kind, Boolean(e.data.aside || e.data.quiet)], ['kokoro', 'silent', false]);
});

test("voice off, annai reloaded while Kokoro works on a typed line: the turn she takes up reaches them, her speak as she wrote it, her plain words through Koe", async (t) => {
  useClock(t);
  for (const end of [REPLY, { text: ANSWER }]) {
    const k = await slowKit([{ rules: [{ match: 'the user wrote', reply: { delayMs: 60_000, ...sleep } }, { match: 'restarted', reply: end }, { match: '.', reply: sleep }] }],
      { koe: { type: { rules: [{ match: 'the user wrote', reply: PASSED }, { match: 'a note from Kokoro', reply: calls(['speak', { text: 'Open till ten.' }]) }, { match: '.', reply: sleep }] } } });
    const llm = { ...k.llm };
    k.agent.send('Is Nepenthe open?');
    await until(() => k.sent['model-0']?.length === 1 && !k.agent.koe.busy);
    k.agent.leaving(true); // the page dies: nothing of the old halves writes again
    k.llm.call = () => new Promise(() => {});
    const fresh = new Halves({ store: k.store, ws: k.ws, llm, registry: k.registry, codec: k.codec, voice: null, timeZone: () => 'UTC', secondMs: 10 });
    fresh.addLoopTools(selfTools(fresh.kokoro));
    await fresh.open(k.trip);
    await idleAtOnce({ agent: fresh });
    const want = 'text' in end ? ['out.speak', 'koe', 'Open till ten.'] : ['out.speak', 'kokoro', ANSWER];
    assert.deepEqual((await shown(k)).slice(1), [['out.speak', 'koe', 'One moment.'], want]);
  }
});

test("voice off, a file brought in that Kokoro reads and answers in plain words: Koe says it, as before", async (t) => {
  useClock(t);
  const k = await slowKit([{ rules: [{ match: '.', reply: { text: 'It is a ferry ticket for Friday.' } }] }],
    { koe: { type: { rules: [{ match: 'a note from Kokoro', reply: calls(['speak', { text: 'A ferry ticket, Friday.' }]) }, { match: '.', reply: sleep }] } } });
  await k.agent.wake({ kind: 'file', scope: k.trip, text: 'New files were added: /trip/files/ferry.pdf. Read them.', files: ['/files/ferry.pdf'] });
  await idleAtOnce(k);
  assert.deepEqual((await shown(k)).slice(-1), [['out.speak', 'koe', 'A ferry ticket, Friday.']]);
});

test("voice off, the Stop while Kokoro works: she stops, and nobody says a word more; another conversation opened meanwhile: her answer comes when they come back, there", async (t) => {
  useClock(t);
  for (const stop of [true, false]) {
    let go = false;
    const k = await slowKit([{ rules: [{ match: '.', reply: REPLY }] }], { koe: { type: KOE }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await until(() => go, 60_000); } });
    const other = await createTrip(k.ws, { title: 'Kyoto' });
    k.agent.send('Is Nepenthe open?');
    await until(() => k.sent['model-0']?.length === 1 && !k.agent.koe.busy);
    if (stop) k.agent.stop();
    else await k.agent.open(other);
    go = true;
    await idleAtOnce(k);
    const first = [['msg.user', '', 'Is Nepenthe open?'], ['out.speak', 'koe', 'One moment.']];
    assert.deepEqual(await shown(k), first);
    if (stop) continue;
    assert.deepEqual(await shown(k, other), []);
    await k.agent.open(k.trip);
    await idleAtOnce(k);
    assert.deepEqual(await shown(k), [...first, ['out.speak', 'kokoro', ANSWER]]);
    assert.equal(k.sent['model-koe'].length, 1);
  }
});

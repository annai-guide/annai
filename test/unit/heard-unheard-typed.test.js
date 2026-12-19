// A heard line nothing could write down, for a model that takes no audio (spec §10.3): the flake look's lead (2026-11-25), where a typed "Hello" after
// such a clip failed with "Nothing in the speech-in list worked" until the clip left memory. The turn's own call asks the models it passed over for the line
// once more, with it as "[audio, not transcribed]" (callRole's last pass, standIn): the line's own turn is answered, and so is every later one, while a model
// later in the list that can hear it (an awake one, or the one resting model a call asks) still gets it first. Its sound stays for a write-down; three turns that worked and couldn't write it down, its own among
// them, give it up (WRITE_TRIES).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, hear, idleAtOnce } from './agent-kit.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { COOLDOWN_MS } from '../../src/core/llm/fallback.js';
import { Agent } from '../../src/core/agent/loop.js';
import { selfTools } from '../../src/core/agent/self-tools.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { NOT_TRANSCRIBED } from '../../src/core/voice/resolve.js';
import { WRITE_DOWN } from '../../src/core/voice/voice.js';
import { KOE_REST_MS } from '../../src/core/agent/halves.js';
import { STOP_LINE } from '../../src/core/agent/transcript.js';
import { useClock } from './clock.js';

const say = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }] });
const speakOnly = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }] });
const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const choose = (/** @type {'A' | 'B'} */ letter) => ({ toolCalls: [{ name: 'decide', input: { option: letter } }] });
/** Taps Shiori and says one of the clips. @param {any} k @param {string} name */
async function tapAndSay(k, name) {
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, name);
  await idleAtOnce(k);
}
/** The requests that hold this text. @param {any[]} requests @param {string} text */
const holding = (requests, text) => requests.filter((r) => JSON.stringify(r.messages).includes(text));
/** What a request sent for its heard lines: the part after each label. @param {any} r */
const heardAs = (r) => {
  assert.ok(r, 'the request reached her model');
  const parts = r.messages.flatMap((/** @type {any} */ m) => m.parts);
  return parts.flatMap((/** @type {any} */ p, /** @type {number} */ i) => (p.type === 'text' && /^\[heard[\],]/.test(p.text) ? [parts[i + 1]] : []));
};
/** How many parts of a request are a line as not transcribed: a heard line's, or a spoken answer's in her speak's result. @param {any} r */
const standIns = (r) => r.messages.flatMap((/** @type {any} */ m) => m.parts).filter((/** @type {any} */ p) => p.type === 'text' && p.text === NOT_TRANSCRIBED).length;
/** Every error's words, in order. @param {any} k */
const errors = async (k) => (await k.events(['error'])).map((/** @type {any} */ e) => e.data.message);
/** What was said aloud, by whom. @param {any} k */
const spoken = async (k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.half ?? 'one', e.data.text]);
/** What the heard lines were written down as. @param {any} k */
const written = async (k) => (await k.events(['heard.text'])).map((/** @type {any} */ e) => e.data.text);
const STAND_IN = { type: 'text', text: NOT_TRANSCRIBED };

/** The transcription model's failures, how long each rests it, and (for those that rest it not at all) how many times it is asked before her model's first
 * request: a cut send or a model that can't be reached is not asked again in the call (voice.js's cut), and a refused recording is asked once a call
 * (resolve.js's failed asks), though nothing rests either; for one recording either keeps it to one ask. A timeout arrives at once here: no send time
 * passes in these tests. The row with no failure to throw is the real local refusal (voice.js's #hear): the model takes a format this phone can't make, so nothing is ever sent to it. */
const FAILURES = /** @type {const} */ ([
  ['unreachable, as on a dead link', () => new ProviderError('unreachable', 'no route to the server'), 0, 1],
  ['cut after its send time (the timeout arrives at once here)', () => new ProviderError('timeout', 'No answer in 12 seconds.', { said: { code: 'send', seconds: 12 } }), 0, 1],
  ['refusing the recording', () => new ProviderError('bad-request', 'audio too short', { status: 400 }), 0, 1],
  ['taking no audio format this phone makes (refused here, before any upload)', null, 0, 0],
  ['down', () => new ProviderError('server', 'down'), COOLDOWN_MS, null],
  ['rate-limited', () => new ProviderError('rate', 'slow down', { status: 429 }), COOLDOWN_MS, null],
  ['out of credit', () => new ProviderError('credit', 'out of credit', { status: 402 }), COOLDOWN_MS, null],
]);

/**
 * One Shiori, every chat model text-only, the transcription model failing with fail() until back() is called; with no fail() it takes mp3 alone, and this
 * phone's encoder makes ogg: it can't be sent anything. The ledger: the asks the transcription model got, how many of them the write-downs made, and how many
 * it had got when her model's first request came.
 * @param {any[]} replies @param {(() => Error) | null} fail
 */
async function deafKit(replies, fail) {
  /** @type {{ asks: number, writes: number, beforeFirst: number | null }} */
  const ledger = { asks: 0, writes: 0, beforeFirst: null };
  const k = await agentKit([replies], {
    voice: { speechIn: ['m-hear'], hears: ['where should we eat'], ...(fail ? {} : { encoder: { makes: ['ogg'] } }) },
    hold: async () => { ledger.beforeFirst ??= ledger.asks; },
  });
  if (!fail) /** @type {any} */ (k.llm.types().get('hear')).tunables = { audioIn: ['mp3'] };
  const hears = k.llm.transcribe;
  let down = true;
  k.llm.transcribe = async (/** @type {any} */ c) => {
    ledger.asks++;
    if (down) throw fail ? fail() : new Error('a model that takes no format this phone makes was sent a recording');
    return hears(c);
  };
  // The asks a write-down itself makes (the turn's own call asks first): what "each turn's try asked the transcription model" is pinned through.
  const writeDown = k.voice.writeDown.bind(k.voice);
  k.voice.writeDown = async (/** @type {string} */ id, /** @type {any} */ o) => {
    const before = ledger.asks;
    try { return await writeDown(id, o); } finally { ledger.writes += ledger.asks - before; }
  };
  return { k, back: () => { down = false; }, ledger };
}

for (const [how, fail, rests, askedBefore] of FAILURES) {
  test(`one Shiori, every model text-only, the transcription model ${how}: the heard line's own turn is answered with it as not transcribed, so is a line typed after it${fail ? ', and its words come once the model hears again' : ', and the third turn that worked gives the line up'}`, async (t) => {
    useClock(t);
    const { k, back, ledger } = await deafKit([say('I could not hear that.'), say('Hello there.'), say('Lunch is near.')], fail);
    await tapAndSay(k, 'where-eat');
    assert.equal(k.requests.length, 1, 'its own turn reached her model');
    if (askedBefore !== null) assert.equal(ledger.beforeFirst, askedBefore, 'the transcription model was asked once before her model was: the last pass makes no second ask');
    assert.deepEqual(heardAs(k.requests[0]), [STAND_IN]);
    assert.deepEqual(await errors(k), [], 'no card');
    assert.equal(k.voice.memory.size, 1, 'the sound is kept, to be written down');
    k.agent.send('Hello');
    await idleAtOnce(k);
    const [typed] = holding(k.requests, 'Hello');
    assert.deepEqual(heardAs(typed), [STAND_IN]);
    assert.deepEqual(await spoken(k), [['one', 'I could not hear that.'], ['one', 'Hello there.']]);
    assert.deepEqual(await errors(k), []);
    assert.deepEqual(await written(k), []);
    if (rests) await new Promise((r) => setTimeout(r, rests));
    back();
    k.agent.send('And now?');
    await idleAtOnce(k);
    const [next] = holding(k.requests, 'And now?');
    if (fail) {
      // The model hears again (after its rest, if it took one): the third turn that works is sent the words, and they are written down.
      assert.deepEqual(heardAs(next), [{ type: 'text', text: 'where should we eat' }]);
      assert.deepEqual(await written(k), ['where should we eat']);
    } else {
      // A model that takes no format this phone makes hears nothing later either: the third turn that worked gives the line up.
      assert.deepEqual(heardAs(next), [STAND_IN]);
      assert.deepEqual(await written(k), [NOT_TRANSCRIBED]);
      assert.equal(ledger.asks, 0, 'nothing was ever sent');
    }
    assert.equal(k.voice.memory.size, 0);
  });

  // The count as before the clip-typed branch: each turn that works tries to write the line down, and the third that can't writes it as not transcribed,
  // whatever the failure, a model resting through all three included. Its own turn is the first.
  test(`one Shiori, every model text-only, the transcription model ${how}: by the end of the third turn that worked, its own among them, the heard line is written as not transcribed, and a model back later is not given it`, async (t) => {
    useClock(t);
    const { k, back, ledger } = await deafKit([say('I could not hear that.'), say('One.'), say('Two.'), say('Three.')], fail);
    await tapAndSay(k, 'where-eat');
    // Three, written out (WRITE_TRIES): the line is kept after the first and the second turn that worked, and given up at the third.
    const asks = [ledger.asks];
    const writes = [ledger.writes];
    for (const line of ['Line 1', 'Line 2']) {
      assert.deepEqual(await written(k), [], `kept after ${asks.length} turn(s) that worked`);
      assert.equal(k.voice.memory.size, 1, 'and its sound with it');
      k.agent.send(line);
      await idleAtOnce(k);
      asks.push(ledger.asks);
      writes.push(ledger.writes);
    }
    assert.deepEqual(await written(k), [NOT_TRANSCRIBED]);
    assert.equal(k.voice.memory.size, 0, 'its sound is let go');
    if (rests) assert.deepEqual(asks, [asks[0], asks[0], asks[0]], 'a model in its rest is asked nothing by the lines typed in it, or by their write-downs');
    else if (!fail) assert.deepEqual(asks, [0, 0, 0], 'a model that takes no format this phone makes is sent nothing, by a turn or by its write-down');
    else assert.ok(writes[0] < writes[1] && writes[1] < writes[2], "each turn's write-down asked the transcription model itself, one that rests not at all");
    if (rests) await new Promise((r) => setTimeout(r, rests));
    back();
    k.agent.send('Can you hear me now?');
    await idleAtOnce(k);
    assert.deepEqual(heardAs(holding(k.requests, 'Can you hear me now?')[0]), [STAND_IN], 'the line stays not transcribed');
    assert.deepEqual(await errors(k), []);
  });
}

// Each line is asked on its own in a write-down (write-pass-next, 2026-11-28: a pass that stopped at a cut line held a short one behind it, its re-read's F4): a
// long line cut at its send time every time (a slow uplink) doesn't hold a short one the model hears in time.
test('a long line cut at its send time every time, then a short one the model hears: the short line is written at its own turn\'s end, the long one kept', async (t) => {
  useClock(t);
  const { k, back, ledger } = await deafKit([say('I could not hear that.'), say('Got it.')], FAILURES[1][1]);
  back();
  const hears = k.llm.transcribe;
  k.llm.transcribe = async (/** @type {any} */ c) => {
    if (c.audio.seconds > 2) {
      ledger.asks++;
      throw /** @type {any} */ (FAILURES[1][1])();
    }
    return hears(c);
  };
  await tapAndSay(k, 'gas-station'); // a segment of about 2.4 s
  await tapAndSay(k, 'where-eat'); // about 1.4 s
  // A call asks its heard lines newest first, so the short line she answers is heard in its own turn though the long one is cut in that call (one ask a
  // call): before, the long line was asked first and the short one went as not transcribed.
  assert.deepEqual(heardAs(k.requests[1]), [STAND_IN, { type: 'text', text: 'where should we eat' }]);
  assert.deepEqual(await written(k), ['where should we eat'], 'written at its own turn\'s end');
  assert.equal(k.voice.memory.size, 1, 'the long one kept, to be written down');
  assert.deepEqual(await errors(k), []);
});

// A last chance asks each line (final: its sound goes either way): Start fresh, with the model cut on the first line and hearing again for the second,
// writes the second's words (write-pass-next's second opinion: a cut list shared across the pass wrote both as not transcribed).
test('Start fresh with two lines not yet written down, the transcription model cut on the first and hearing again: the second line is written with its words', async (t) => {
  useClock(t);
  const { k, back, ledger } = await deafKit([say('I could not hear that.'), say('Nor that.')], FAILURES[1][1]);
  await tapAndSay(k, 'where-eat');
  await tapAndSay(k, 'gas-station');
  assert.equal(k.voice.memory.size, 2);
  const before = ledger.writes;
  const asks = k.llm.transcribe;
  let first = true;
  k.llm.transcribe = async (/** @type {any} */ c) => {
    if (first) first = false;
    else back();
    return asks(c);
  };
  assert.equal(await k.agent.startFresh(), 'done');
  assert.equal(ledger.writes - before, 2, 'each line asked');
  assert.deepEqual(await written(k), [NOT_TRANSCRIBED, 'where should we eat']);
  assert.equal(k.voice.memory.size, 0);
});

// The count is of turns that worked (WRITE_TRIES): housekeeping's write-down, in the cold start's tidy-up and the warm timer, keeps the sound and counts nothing,
// so a line is not given up after one turn that worked and a quiet spell (Haiku src-b F1 of the clip-route-next review).
test("housekeeping's tries to write the heard line down keep its sound and count nothing: after one turn that worked, the cold tidy-up and the warm timer leave it, and the third turn that worked gives it up", async (t) => {
  useClock(t);
  const refused = { error: 'bad-request', status: 400 };
  const k = await agentKit([[say('I could not hear that.'), refused, refused, refused, refused, say('Two.'), say('Three.')]], {
    utility: [{ text: 'Someone spoke.' }], voice: { speechIn: ['m-hear'], hears: ['where should we eat'] },
  });
  let asks = 0;
  k.llm.transcribe = async () => { asks++; throw new ProviderError('unreachable', 'no route to the server'); };
  await tapAndSay(k, 'where-eat'); // the first turn that worked (1)
  // Four typed lines whose turns fail (no count), so the heard line is in the part housekeeping would summarize: five exchanges, three kept word for word.
  for (let i = 0; i < 4; i++) {
    k.agent.send(`Message ${i}`);
    await idleAtOnce(k);
  }
  const before = asks;
  assert.equal(await k.agent.compact('cold'), false, 'the cold start\'s tidy-up: the sound is still at hand');
  const cold = asks;
  assert.equal(await k.agent.compact('warm'), false, "the warm timer's: the same");
  assert.ok(before < cold && cold < asks, "each of them tried: the transcription model was asked by the tidy-up's write-down and by the timer's");
  assert.equal((await k.events(['compaction'])).length, 0);
  assert.deepEqual(await written(k), [], 'not given up by housekeeping');
  assert.equal(k.voice.memory.size, 1);
  k.agent.send('Line two');
  await idleAtOnce(k); // the second turn that worked (2)
  assert.deepEqual(await written(k), [], 'kept after the second');
  k.agent.send('Line three');
  await idleAtOnce(k); // the third (3)
  assert.deepEqual(await written(k), [NOT_TRANSCRIBED]);
  assert.equal(k.voice.memory.size, 0);
});

// A heard line written down late, in a later turn (its words, or its give-up), is written once: housekeeping's write-down lists the lines before its
// cut from the log as it stood there, which doesn't hold that later write, so on main it wrote the line again as not transcribed, after that record, and
// the last record won (the bubble, the summary, her next request). The heard-twice look (2026-11-29): #writeDown passes over a line the live transcript
// has written already.
for (const [how, fixTo] of /** @type {[string, (k: any, real: any) => void][]} */ ([
  ['its words came at the next turn', (k, real) => { k.llm.transcribe = real; }],
  ['the next turns gave it up', () => {}],
])) {
  test(`a heard line written down after its turn (${how}) is written once when the conversation is summarized`, async (t) => {
    useClock(t);
    const refused = { error: 'bad-request', status: 400 };
    const k = await agentKit([[say('I could not hear that.'), say('Two.'), say('Three.'), say('Four.'), refused, refused]], {
      utility: [{ text: 'They asked where to eat.' }], voice: { speechIn: ['m-hear'], hears: ['where should we eat'] },
    });
    const real = k.llm.transcribe;
    k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
    await tapAndSay(k, 'where-eat'); // answered with the line as not transcribed
    fixTo(k, real);
    for (const line of ['Line two', 'Line three', 'Line four']) {
      k.agent.send(line);
      await idleAtOnce(k); // the words come at the first of them (or the third gives the line up)
    }
    const once = how.startsWith('its words') ? ['where should we eat'] : [NOT_TRANSCRIBED];
    assert.deepEqual(await written(k), once);
    // Two typed lines whose turns fail, so the heard line's exchange is in the part summarized and its write-down after the cut.
    for (const line of ['Message 0', 'Message 1']) {
      k.agent.send(line);
      await idleAtOnce(k);
    }
    assert.equal(await k.agent.compact('cold'), true, 'summarized');
    assert.deepEqual(await written(k), once, 'written once: housekeeping wrote nothing over it');
    const summary = JSON.stringify(k.sent['model-u'].at(-1).messages);
    if (how.startsWith('its words')) assert.match(summary, /where should we eat/, 'the summary is made from its words');
  });
}

// The same with Koe · Chat (the look's probe H): Koe's turn writes the words down, Kokoro's housekeeping summarizes, and reads Koe's write through her
// live transcript, so it writes nothing over them (on main: the words, then "[audio, not transcribed]" after them).
test("Halves, Koe · Chat: a heard line Koe writes down two turns late is written once when Kokoro's housekeeping summarizes the conversation", async (t) => {
  useClock(t);
  const k = await agentKit([{ rules: [{ match: '.', reply: sleep }] }], { koe: KOE_TYPE, utility: [{ text: 'They asked where to eat.' }], voice: { speechIn: ['m-hear'], hears: ['where should we eat'] } });
  const real = k.llm.transcribe;
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  await tapAndSay(k, 'where-eat');
  k.agent.send('Line two');
  await idleAtOnce(k); // still out
  k.llm.transcribe = real;
  for (const line of ['Line three', 'Line four', 'Line five']) {
    k.agent.send(line);
    await idleAtOnce(k); // the words come at the first of them, in Koe's turn
  }
  assert.deepEqual(await written(k), ['where should we eat']);
  assert.equal(await k.agent.kokoro.compact('cold'), true, 'summarized');
  assert.deepEqual(await written(k), ['where should we eat'], 'written once');
});

// Every later turn, whatever woke it, goes the same way: a watch's wake, the user's Try again, two lines nothing could hear.
test('after a heard line nothing could write down, a watch firing, Try again, and a second such line are each answered, the lines as not transcribed', async (t) => {
  useClock(t);
  const { k } = await deafKit([say('I could not hear that.'), say('The time came.'), say('Again: I could not hear that.'), say('Nor that.')], () => new ProviderError('unreachable', 'no route to the server'));
  await tapAndSay(k, 'where-eat');
  k.agent.wake({ kind: 'trigger', text: 'Your watch w-1 fired: the time came.', fallbacks: [] });
  await idleAtOnce(k);
  assert.deepEqual(heardAs(holding(k.requests, 'Your watch w-1 fired')[0]), [STAND_IN], "the watch's wake");
  assert.deepEqual(await written(k), [], 'kept after the second turn that worked, the watch');
  k.agent.tryAgain();
  await idleAtOnce(k);
  assert.deepEqual(heardAs(k.requests[2]), [STAND_IN], 'Try again');
  assert.deepEqual(await written(k), [NOT_TRANSCRIBED], 'given up at the third turn that worked, Try again, not before or after');
  assert.equal(k.voice.memory.size, 0);
  await tapAndSay(k, 'gas-station');
  assert.deepEqual(heardAs(k.requests[3]), [STAND_IN, STAND_IN], 'a second heard line, beside the first');
  assert.equal(k.voice.memory.size, 1, "the second's sound is kept");
  assert.equal(k.requests.length, 4);
  assert.deepEqual(await errors(k), []);
  assert.deepEqual((await spoken(k)).map(([, text]) => text), ['I could not hear that.', 'The time came.', 'Again: I could not hear that.', 'Nor that.']);
});

// The last pass still resolves each line for the model it goes to: a line a transcription model can hear goes as words beside one it refused.
test('one recording the transcription model refuses and the next it hears: the next turn sends the first as not transcribed and the second as its words', async (t) => {
  useClock(t);
  const k = await agentKit([[say('I could not hear that.'), say('Gas is near.')]], { voice: { speechIn: ['m-hear'], hears: ['find a gas station'] } });
  const hears = k.llm.transcribe;
  /** @type {number | undefined} */
  let refused;
  k.llm.transcribe = async (/** @type {any} */ c) => {
    refused ??= c.audio.data.length;
    if (c.audio.data.length === refused) throw new ProviderError('bad-request', 'audio too short', { status: 400 });
    return hears(c);
  };
  await tapAndSay(k, 'where-eat');
  assert.deepEqual(heardAs(k.requests[0]), [STAND_IN]);
  await tapAndSay(k, 'gas-station');
  assert.deepEqual(heardAs(k.requests[1]), [STAND_IN, { type: 'text', text: 'find a gas station' }]);
  assert.deepEqual(await errors(k), []);
});

// A Stop while the heard line's transcription is under way: the last pass meets the Stop as any later model does, and the turn ends as stopped, with no card
// for the line beside "Stopped by the user." (one came before the last pass: "Nothing in the speech-in list worked").
test("the user's Stop during the heard line's transcription ends the turn as stopped, with no card for the line", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Hello there.')]], { voice: { speechIn: ['m-hear'] } });
  let asked = false;
  k.llm.transcribe = (/** @type {any} */ c) => new Promise((_, reject) => {
    asked = true;
    c.signal?.addEventListener('abort', () => reject(new ProviderError('cancelled', 'Stopped.')));
  });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await until(() => asked);
  k.agent.stop(); // the sign's Stop
  await idleAtOnce(k);
  assert.deepEqual(await errors(k), ['Stopped by the user.']);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), []);
  assert.deepEqual(await spoken(k), []);
});

// The same Stop, then a line typed: the stopped turn's line is read as not transcribed, and the typed line is answered; the model hears the Stop as annai's one line, between them
// (the real-model check of 2026-12-18: with no word of it she went back to the stopped question at the next line).
test("a Stop during the heard line's transcription, then a typed line: the typed line is answered with the stopped line as not transcribed, and no card comes", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Again.')]], { voice: { speechIn: ['m-hear'] } });
  let asked = false;
  k.llm.transcribe = (/** @type {any} */ c) => new Promise((_, reject) => {
    asked = true;
    c.signal?.addEventListener('abort', () => reject(new ProviderError('cancelled', 'Stopped.')));
  });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await until(() => asked);
  k.agent.stop(); // the sign's Stop
  await idleAtOnce(k);
  assert.deepEqual(await errors(k), ['Stopped by the user.']);
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  k.agent.send('Hello');
  await idleAtOnce(k);
  const [typed] = holding(k.requests, 'Hello');
  assert.deepEqual(heardAs(typed), [STAND_IN]);
  const lines = typed.messages.flatMap((/** @type {any} */ m) => m.parts.filter((/** @type {any} */ p) => p.type === 'text').map((/** @type {any} */ p) => p.text));
  assert.deepEqual(lines.slice(-2), [STOP_LINE, 'Hello'], 'the Stop is one line of annai\'s, just before the typed line');
  assert.equal(lines.filter((/** @type {string} */ x) => /stopped/i.test(x)).length, 1, 'and it is the only word of it');
  assert.deepEqual(await errors(k), ['Stopped by the user.']);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), [], 'no card comes');
  assert.deepEqual(await spoken(k), [['one', 'Again.']]);
});

// Her question, answered by voice: the answer is heard inside her turn, and the turn's next request is answered with it as not transcribed.
test('a spoken answer to her question nothing could write down is answered in that turn', async (t) => {
  useClock(t);
  const { k } = await deafKit([speakOnly('Want tacos?'), say('I could not hear you. Tacos, then?')], () => new ProviderError('unreachable', 'no route to the server'));
  k.agent.send('Lunch?');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.equal(k.requests.length, 2);
  assert.equal(standIns(k.requests[1]), 1, "the answer, in her speak's result");
  assert.deepEqual(await errors(k), []);
  assert.deepEqual((await spoken(k)).map(([, text]) => text), ['Want tacos?', 'I could not hear you. Tacos, then?']);
});

// The same answer, in a turn that ends (here at a step budget of one) before any request sent it: the next typed line is answered at once.
test('a spoken answer to her question, in a turn that ends before its next request: the next typed line is answered, with it as not transcribed', async (t) => {
  useClock(t);
  const { k } = await deafKit([speakOnly('Want tacos?'), say('Hello there.')], () => new ProviderError('unreachable', 'no route to the server'));
  await updateAppSettings(k.ws, { shiori: { budgets: { stepsPerWake: 1 } } });
  k.agent.send('Thanks');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.equal(k.requests.length, 1, 'the step budget ended the turn before a request sent the answer');
  k.agent.send('Hello');
  await idleAtOnce(k);
  const [typed] = holding(k.requests, 'Hello');
  assert.ok(typed, 'the typed line reached her model');
  assert.equal(standIns(typed), 1, "the answer, in her speak's result");
  assert.equal((await errors(k)).filter((m) => /speech-in list/.test(m)).length, 0, 'no card for the line');
  assert.deepEqual((await spoken(k)).at(-1), ['one', 'Hello there.']);
});

// Chatter the gate set aside in the window after her turn, while no turn ran: the next typed line is answered, with it as not transcribed. The gate takes
// audio (so it hears the line while the transcription model is out); every chat model doesn't. The transcription model goes out just before the chatter.
test('chatter set aside while no turn ran, which nothing could write down: the next typed line is answered, with it as not transcribed', async (t) => {
  useClock(t);
  const k = await agentKit([[speakOnly('Anything else?'), { text: 'Enjoy the drive.' }, say('Hello there.')]], {
    voice: { speechIn: ['send-audio', 'm-hear'], decide: [choose('A'), choose('B')], gateHears: true, hears: ['no thanks'] },
  });
  k.agent.send('Thanks');
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'first-one'); // for her: it ends speak's wait, and she answers in words, not asleep: the window after her turn opens
  await idleAtOnce(k);
  assert.deepEqual(await written(k), ['no thanks']);
  await until(() => k.agent.state.name === 'listening');
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  await hear(k, 'gas-station');
  await idleAtOnce(k);
  const heard = await k.events(['heard']);
  assert.deepEqual(heard.map((/** @type {any} */ e) => e.data.gate), ['shiori', 'chatter']);
  assert.ok(!heard[1].data.wake, 'set aside with no turn');
  const before = k.requests.length;
  k.agent.send('Hello');
  await idleAtOnce(k);
  const [typed] = holding(k.requests.slice(before), 'Hello');
  assert.ok(typed, 'the typed line reached her model');
  assert.equal(standIns(typed), 1, 'the chatter, as not transcribed');
  assert.deepEqual(await errors(k), []);
  assert.deepEqual((await spoken(k)).at(-1), ['one', 'Hello there.']);
});

// With Keep voice clips on, a restart reads the clip back from the conversation, and nothing tells its first turn from a later one: the first line typed
// after the restart is answered. The heard line's own turn fails here for its model's own reason (a 400), the same with or without the last pass.
test('Keep voice clips on, annai restarted after a heard line nothing could write down: the first line typed after it is answered, with it as not transcribed', async (t) => {
  useClock(t);
  const k = await agentKit([{ rules: [{ match: 'the user wrote', reply: say('Hello there.') }, { match: '.', reply: { error: 'bad-request', status: 400 } }] }], { voice: { speechIn: ['m-hear'], keepClips: true } });
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  await tapAndSay(k, 'where-eat');
  assert.equal((await errors(k)).length, 1, 'its own turn failed');
  const [heard] = await k.events(['heard']);
  assert.ok(heard.data.clip, 'its clip is kept');
  // The restart: the page and its memory are gone; a new agent opens the conversation, with the clip in it.
  k.agent.leaving();
  k.voice.memory.drop(heard.data.id);
  const again = new Agent({ store: k.store, ws: k.ws, llm: k.llm, registry: k.registry, codec: k.codec, voice: k.voice, timeZone: () => 'UTC', secondMs: 10 });
  again.addLoopTools(selfTools(again));
  await again.open(k.trip);
  await idleAtOnce({ agent: again });
  const before = k.requests.length;
  again.send('Hello');
  await idleAtOnce({ agent: again });
  const [typed] = holding(k.requests.slice(before), 'Hello');
  assert.ok(typed, 'the first typed line reached her model');
  assert.deepEqual(heardAs(typed), [STAND_IN]);
  assert.equal((await errors(k)).length, 1, 'no second card');
  assert.deepEqual((await spoken(k)).at(-1), ['one', 'Hello there.'], 'it was answered');
  assert.equal(k.voice.memory.size, 1, 'the clip read back is in memory, to be written down');
});

// A text-only model ahead of an audio model resting after a rate limit, and the reverse: the heard line's own turn is answered by the text-only model with
// it as not transcribed; the next line asks the resting audio model first (one resting model a turn, §9.6), which hears it and writes it down.
for (const order of /** @type {const} */ (['text-only first', 'audio first'])) {
  test(`one Shiori, a text-only model and an audio one (${order}), the transcription model unreachable: the audio model rate-limited, the heard line is answered by the text-only one, and the next line gives the audio model the sound`, async (t) => {
    useClock(t);
    const deaf = [say('I could not hear that.'), say('Never.')];
    const ears = [{ error: 'rate', message: 'slow down', status: 429 }, say('Tacos are near.'), { text: 'where should we eat' }];
    const first = order === 'text-only first';
    const k = await agentKit(first ? [deaf, ears] : [ears, deaf], { models: first ? [{}, { input: ['text', 'image', 'audio'] }] : [{ input: ['text', 'image', 'audio'] }, {}], voice: { speechIn: ['send-audio', 'm-hear'] } });
    k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
    const [text, audio] = first ? ['model-0', 'model-1'] : ['model-1', 'model-0'];
    await tapAndSay(k, 'where-eat');
    assert.deepEqual(heardAs((k.sent[text] ?? [])[0]), [STAND_IN], 'the text-only model answered it as not transcribed');
    assert.equal((k.sent[audio] ?? []).length, 1, 'the audio model was asked once, and was rate-limited');
    assert.deepEqual(await errors(k), []);
    k.agent.send('Hello');
    await idleAtOnce(k);
    const [heard] = holding(k.sent[audio] ?? [], 'Hello');
    assert.equal(heardAs(heard)[0]?.type, 'audio', 'the resting audio model was asked, with the sound');
    assert.equal((k.sent[text] ?? []).length, 1, 'the text-only model was sent nothing more');
    assert.deepEqual(await written(k), ['where should we eat'], 'and it wrote the line down');
    assert.deepEqual((await spoken(k)).map(([, s]) => s), ['I could not hear that.', 'Tacos are near.']);
  });
}

// A turn that worked whose write-down failed leaves the line in memory; when her audio model fails the next line, the text-only model behind it answers it.
test("her audio model heard the line and its write-down failed; when it fails the next line, the text-only model behind it answers, with the line as not transcribed", async (t) => {
  useClock(t);
  const fail = { error: 'bad-request', status: 400 };
  const k = await agentKit([[say('Hello there.'), fail, fail], [say('From the other one.')]], { models: [{ input: ['text', 'image', 'audio'] }, {}], voice: { speechIn: ['send-audio'] } });
  await tapAndSay(k, 'where-eat');
  assert.equal((k.sent['model-0'] ?? []).length, 2, 'the audio model answered it, and was asked to write it down');
  assert.ok(JSON.stringify(k.sent['model-0'][1]).includes(WRITE_DOWN), "its second request is the write-down's");
  assert.deepEqual(await written(k), [], 'its write-down failed');
  assert.equal(k.voice.memory.size, 1);
  k.agent.send('Hello');
  await idleAtOnce(k);
  const [other] = holding(k.sent['model-1'] ?? [], 'Hello');
  assert.ok(other, 'the text-only model was sent the typed line');
  assert.deepEqual(heardAs(other), [STAND_IN]);
  assert.deepEqual(await errors(k), [], 'no card');
  assert.deepEqual(await spoken(k), [['one', 'Hello there.'], ['one', 'From the other one.']]);
});

// Halves, every chat model text-only, the transcription model unreachable: Koe answers the heard line with it as not transcribed, and is not down; so is a
// line typed after it.
test('Koe and Kokoro on text-only models, the transcription model unreachable: Koe answers the heard line, with it as not transcribed, and stays up; a typed line after it is answered too', async (t) => {
  useClock(t);
  const k = await agentKit([{ rules: [{ match: '.', reply: sleep }] }], {
    koe: { type: { rules: [{ match: 'the user spoke', reply: say('Sorry, I missed that.') }, { match: 'the user wrote', reply: say('Koe here.') }] } },
    voice: { speechIn: ['m-hear'] },
  });
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  /** The write-downs that were run (the loop's, after a turn that worked), by segment: each fails, the transcription model being out. @type {string[]} */
  const writeDowns = [];
  const writeDown = k.voice.writeDown.bind(k.voice);
  k.voice.writeDown = async (/** @type {string} */ id, /** @type {any} */ o) => { writeDowns.push(id); return writeDown(id, o); };
  await tapAndSay(k, 'where-eat');
  assert.equal(writeDowns.length, 1, "after Koe's answer the line's write-down was tried");
  assert.notEqual(k.agent.koeState, 'down');
  assert.deepEqual(heardAs((k.sent['model-koe'] ?? [])[0]), [STAND_IN]);
  assert.deepEqual(await errors(k), [], 'no card from either half');
  k.agent.send('Hello');
  await idleAtOnce(k);
  const [koe] = holding(k.sent['model-koe'] ?? [], 'Hello');
  assert.deepEqual(heardAs(koe), [STAND_IN]);
  assert.deepEqual((await spoken(k)).map(([half, s]) => `${half}: ${s}`), ['koe: Sorry, I missed that.', 'koe: Koe here.']);
  assert.deepEqual(await errors(k), []);
  assert.equal(writeDowns.length, 2, "and after the second turn's");
  assert.equal(k.voice.memory.size, 1, "the sound is kept: the transcription model could write nothing down in either of Koe's turns");
});

// Halves, Koe on text-only models, Kokoro's main model takes audio ("Send audio to the model" is in the list), the transcription model unreachable: Kokoro's
// settings give her an ear and her last call didn't fail, so Koe's turn does not take the last pass. Koe's call fails quietly, Kokoro answers the line from its
// sound and her audio model writes the words down. (Koe answering from the stand-in left the line unwritten for good: Koe's role hears nothing.)
test("Halves, Koe on text-only models and Kokoro's model takes audio: Koe's turn is not answered with the line as not transcribed; Kokoro hears it, answers it aloud, and writes the words down", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Tacos are near.'), { text: 'where should we eat' }]], {
    models: [{ input: ['text', 'image', 'audio'] }],
    koe: { type: { rules: [{ match: '.', reply: say('Koe: I could not hear that.') }] } },
    voice: { speechIn: ['send-audio', 'm-hear'] },
  });
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  await tapAndSay(k, 'where-eat');
  assert.deepEqual(k.sent['model-koe'] ?? [], [], "Koe's text-only model was sent nothing: no stand-in");
  assert.equal(k.agent.koeState, 'down', "Koe's call failed quietly, as designed, and Kokoro has the voice");
  const [first] = k.sent['model-0'] ?? [];
  assert.equal(heardAs(first)[0]?.type, 'audio', "Kokoro's audio model was sent the sound");
  assert.deepEqual((await spoken(k)).map(([half, s]) => `${half}: ${s}`), ['kokoro: Tacos are near.']);
  assert.deepEqual(await written(k), ['where should we eat'], 'and its audio model wrote the line down');
  assert.equal(k.voice.memory.size, 0);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), [], 'no notice');
  assert.deepEqual(await errors(k), ['model-koe: Nothing in the speech-in list worked for model-koe.'], "the one error is Koe's own failure, not shown as a card");
});

/** Koe · Classic's one model, text-only: a line it can't hear it answers as not heard, a typed one with "Koe here." */
const KOE_TYPE = { type: { rules: [{ match: 'the user spoke', reply: say('Koe: I could not hear that.') }, { match: 'the user wrote', reply: say('Koe here.') }] } };

// Halves, Kokoro's one main model takes audio and fails each time it is asked, the transcription model unreachable: Koe's rule reads how Kokoro's last call
// ended, not her bench. On the heard line her model is asked and fails (the card); until a turn of Kokoro's works, Koe takes the last pass, so the line typed
// after Koe's own rest (KOE_REST_MS) is Koe's, the heard line as not transcribed, whatever the failure: one that rests the model or a 400 that rests nothing.
const KOKORO_FAILS = /** @type {const} */ ([
  ['out of credit', { error: 'credit', status: 402, message: 'out of credit' }],
  ['rate-limited again each time it is asked', { error: 'rate', status: 429, message: 'slow down' }],
  ['rate-limited with a long rest the provider stated', { error: 'rate', retryAfter: 18 * 3_600_000, message: 'You exceeded your current quota, please check your plan and billing details.' }],
  ['refusing each request with a 400, which rests nothing', { error: 'bad-request', status: 400, message: 'refused' }],
]);
/**
 * Halves, Koe on a text-only model, Kokoro's one model takes audio and fails with failure each time it is asked, the transcription model unreachable: the heard
 * line is said. Kokoro's settings give her an ear and her last call didn't fail, so Koe takes no stand-in (its call fails quietly) and her call sends her model
 * the sound, which fails: the card. @param {any} failure
 */
async function kokoroFails(failure) {
  const k = await agentKit([[failure]], {
    models: [{ input: ['text', 'image', 'audio'] }],
    koe: KOE_TYPE,
    voice: { speechIn: ['send-audio', 'm-hear'] },
  });
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  await tapAndSay(k, 'where-eat');
  assert.deepEqual(k.sent['model-koe'] ?? [], [], "Koe's model was sent nothing on the tap");
  assert.equal(heardAs((k.sent['model-0'] ?? [])[0])[0]?.type, 'audio', 'her audio model was sent the sound, and failed');
  assert.equal(k.agent.koeState, 'down');
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ["Shiori can't reach her model"]);
  return k;
}
for (const [how, failure] of KOKORO_FAILS) {
  test(`Halves, Koe on text-only models, Kokoro's one audio model ${how}, the transcription model unreachable: Koe answers the line typed after Koe's own rest, with the heard line as not transcribed`, async (t) => {
    useClock(t);
    const k = await kokoroFails(failure);
    await new Promise((r) => setTimeout(r, KOE_REST_MS + 1_000));
    k.agent.send('Hello there');
    await idleAtOnce(k);
    const [koe] = holding(k.sent['model-koe'] ?? [], 'Hello there');
    assert.deepEqual(heardAs(koe), [STAND_IN], 'Koe answered it, with the heard line as not transcribed');
    assert.deepEqual((await spoken(k)).map(([half, s]) => `${half}: ${s}`), ['koe: Koe here.']);
    assert.notEqual(k.agent.koeState, 'down');
    assert.equal(k.voice.memory.size, 1, 'the sound is kept: nothing could write it down yet');
  });
}

// The same with lines typed after her model's rest has run out (COOLDOWN_MS; a 400 rests nothing, so for that row the wait only matches the others): her call
// asks it again for each line, and it fails again; Koe answers each, the heard line as not transcribed, and the third of Koe's turns that worked gives the line
// up (WRITE_TRIES).
for (const [how, failure] of KOKORO_FAILS.filter(([, f]) => !('retryAfter' in f))) {
  test(`Halves, Koe on text-only models, Kokoro's one audio model ${how}, the transcription model unreachable: Koe answers every line typed after her model's rest (if it rests) has run out`, async (t) => {
    useClock(t);
    const k = await kokoroFails(failure);
    for (const line of ['Line 1', 'Line 2', 'Line 3']) {
      await new Promise((r) => setTimeout(r, COOLDOWN_MS + KOE_REST_MS + 1_000));
      k.agent.send(line);
      await idleAtOnce(k);
      assert.equal(holding(k.sent['model-0'] ?? [], line).length, 1, `her model was asked again for ${line}, and failed`);
      assert.deepEqual(heardAs(holding(k.sent['model-koe'] ?? [], line)[0]), [STAND_IN], `Koe answered ${line}, with the heard line as not transcribed`);
      assert.notEqual(k.agent.koeState, 'down');
    }
    assert.deepEqual((await spoken(k)).map(([half, s]) => `${half}: ${s}`), ['koe: Koe here.', 'koe: Koe here.', 'koe: Koe here.']);
    assert.deepEqual(await written(k), [NOT_TRANSCRIBED], "the third of Koe's turns that worked gave the line up");
    assert.equal(k.voice.memory.size, 0);
  });
}

// Kokoro's rules for the two tests below: her write-down's request has no "woke for" line (^$); a rule with times answers once.
const WRITES_IT = { match: '^$', reply: { text: 'where should we eat' } };
const TACOS = { match: '.', reply: say('Tacos are near.') };

// Koe comes back by herself once her rest after a failed list runs out (spec §6.8, §10.7): spoken lines only, nothing typed. On main nothing asked Koe's way
// again (a spoken line refreshes nothing), so after one refused call every spoken line went to Kokoro alone until a typed line brought Koe back (the
// koe-down look, 2026-11-29).
test("Halves, Koe · Chat refused once: after Koe's minute of rest, with nothing typed, Koe is back and answers the next spoken line", async (t) => {
  useClock(t);
  const KOE = { type: { rules: [{ match: '.', reply: { error: 'bad-request', status: 400, message: 'refused' }, times: 1 }, ...KOE_TYPE.type.rules] } };
  const k = await agentKit([{ rules: [{ match: '.', reply: say('Kokoro: I could not hear that.') }] }], { koe: KOE, voice: { speechIn: ['m-hear'] } });
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  await tapAndSay(k, 'where-eat');
  assert.equal(k.agent.koeState, 'down', "Koe's call was refused: she rests, and Kokoro has the voice");
  await new Promise((r) => setTimeout(r, KOE_REST_MS + 1_000));
  await idleAtOnce(k);
  assert.equal(k.agent.koeState, 'text', 'back once her rest ran out, with nothing typed');
  await tapAndSay(k, 'gas-station');
  assert.deepEqual((await spoken(k)).map(([half, s]) => `${half}: ${s}`), ['kokoro: Kokoro: I could not hear that.', 'koe: Koe: I could not hear that.']);
});

// Her audio model rate-limited once and answering when her call asks it in its rest (one resting model a call, §9.6): her call failed on the heard line, so
// Koe answers the typed line, the heard line as not transcribed. Kokoro's turn then hears the sound; Koe can't say her note about a line it can't hear (its
// call fails quietly), so Kokoro answers aloud and writes the words down.
test("Halves, Koe on text-only models, Kokoro's one audio model rate-limited once and answering when asked in its rest, the transcription model unreachable: Koe answers the typed line, then Kokoro answers aloud from the sound and writes it down", async (t) => {
  useClock(t);
  const k = await agentKit([{ rules: [{ match: '.', reply: { error: 'rate', status: 429, message: 'slow down' }, times: 1 }, WRITES_IT, TACOS] }], {
    models: [{ input: ['text', 'image', 'audio'] }], koe: KOE_TYPE, voice: { speechIn: ['send-audio', 'm-hear'] },
  });
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  await tapAndSay(k, 'where-eat');
  assert.equal((k.sent['model-0'] ?? []).length, 1, 'her audio model was sent the sound, and rate-limited');
  await new Promise((r) => setTimeout(r, KOE_REST_MS + 1_000));
  assert.ok(k.llm.bench.until('m-0') > Date.now(), 'her model still rests at the typed line: it is asked in its rest');
  const cards = k.notices.length;
  k.agent.send('Hello there');
  await idleAtOnce(k);
  assert.deepEqual(heardAs(holding(k.sent['model-koe'] ?? [], 'Hello there')[0]), [STAND_IN], 'Koe answered the typed line, with the heard line as not transcribed');
  assert.equal(heardAs(holding(k.sent['model-0'] ?? [], 'Hello there')[0])[0]?.type, 'audio', 'her resting model was asked, with the sound');
  assert.deepEqual((await spoken(k)).map(([half, s]) => `${half}: ${s}`), ['koe: Koe here.', 'kokoro: Tacos are near.']);
  assert.deepEqual(await written(k), ['where should we eat']);
  assert.equal(k.voice.memory.size, 0);
  assert.equal(k.notices.length, cards, 'no card');
});

// Kokoro's call failed on an earlier line (out of credit) and her model works again by the time a line is said that nothing can write down: Koe reads that
// failure, so Koe answers the heard line as not heard; Kokoro's turn after it hears the sound, and (Koe can't say her note) answers aloud and writes the words
// down. No card: with the bench forecast, and on main, Koe's quiet failure met the stale failure of Kokoro's and showed the card for both halves.
test("Halves, Koe on text-only models, Kokoro's call failed on an earlier line and her audio model works again, the transcription model unreachable: Koe answers the heard line as not heard, then Kokoro answers it aloud from the sound and writes it down, with no card", async (t) => {
  useClock(t);
  const k = await agentKit([{ rules: [{ match: 'the user wrote', reply: { error: 'credit', status: 402, message: 'out of credit' }, times: 1 }, WRITES_IT, TACOS] }], {
    models: [{ input: ['text', 'image', 'audio'] }], koe: KOE_TYPE, voice: { speechIn: ['send-audio', 'm-hear'] },
  });
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  k.agent.send('Hello');
  await idleAtOnce(k);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ["Shiori can't reach her model"], "Kokoro's call failed");
  await new Promise((r) => setTimeout(r, COOLDOWN_MS + 1_000)); // her model's rest is over: it works again
  const asked = { koe: (k.sent['model-koe'] ?? []).length, kokoro: (k.sent['model-0'] ?? []).length };
  await tapAndSay(k, 'where-eat');
  assert.deepEqual(heardAs((k.sent['model-koe'] ?? [])[asked.koe]), [STAND_IN], 'Koe was sent the heard line as not transcribed');
  assert.equal(heardAs((k.sent['model-0'] ?? [])[asked.kokoro])[0]?.type, 'audio', 'her model was sent the sound');
  assert.deepEqual((await spoken(k)).map(([half, s]) => `${half}: ${s}`), ['koe: Koe here.', 'koe: Koe: I could not hear that.', 'kokoro: Tacos are near.']);
  assert.deepEqual(await written(k), ['where should we eat']);
  assert.equal(k.voice.memory.size, 0);
  assert.equal(k.notices.length, 1, 'no card');
});

// Her audio model out of credit ahead of a text-only model of hers that works: her call answers (the text-only model, the line as not transcribed), so it
// didn't fail, and Koe's call fails quietly on each line while the heard line is unwritten: Kokoro answers the heard line and the lines typed after it as not
// heard, aloud, with Koe down, until the third of her turns that worked gives the line up; then Koe answers.
test("Halves, Koe on text-only models, Kokoro's audio model out of credit ahead of a text-only model of hers that works, the transcription model unreachable: Kokoro answers the heard line and the lines typed after it as not heard until the line is given up, then Koe answers", async (t) => {
  useClock(t);
  const k = await agentKit([[{ error: 'credit', status: 402, message: 'out of credit' }], { rules: [{ match: '.', reply: say('Kokoro: I could not hear that.') }] }], {
    models: [{ input: ['text', 'image', 'audio'] }, {}], koe: KOE_TYPE, voice: { speechIn: ['send-audio', 'm-hear'] },
  });
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  await tapAndSay(k, 'where-eat');
  assert.equal(heardAs((k.sent['model-0'] ?? [])[0])[0]?.type, 'audio', 'her audio model was sent the sound, and failed');
  assert.deepEqual(heardAs((k.sent['model-1'] ?? [])[0]), [STAND_IN], 'her text-only model answered, the line as not transcribed');
  for (const line of ['Line 1', 'Line 2']) {
    await new Promise((r) => setTimeout(r, KOE_REST_MS + 1_000));
    k.agent.send(line);
    await idleAtOnce(k);
    assert.deepEqual(holding(k.sent['model-koe'] ?? [], line), [], `Koe was sent nothing for ${line}`);
    assert.deepEqual(heardAs(holding(k.sent['model-1'] ?? [], line)[0]), [STAND_IN], `Kokoro answered ${line}, the heard line as not transcribed`);
    assert.equal(k.agent.koeState, 'down');
  }
  assert.deepEqual(await written(k), [NOT_TRANSCRIBED], 'the third of her turns that worked gave the line up');
  await new Promise((r) => setTimeout(r, KOE_REST_MS + 1_000));
  k.agent.send('Line 3');
  await idleAtOnce(k);
  assert.deepEqual((await spoken(k)).map(([half, s]) => `${half}: ${s}`), [...Array(3).fill('kokoro: Kokoro: I could not hear that.'), 'koe: Koe here.']);
  assert.notEqual(k.agent.koeState, 'down');
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title).filter((x) => x === "Shiori can't reach her model"), [], 'no card for her model');
});

// Once a turn of Kokoro's works again, Koe's rule stops reading her failure: after the one heard line Koe answers as not heard (the test above), a later heard line
// she can hear gets no stand-in from Koe (its call fails quietly, as for any line Kokoro hears), and Kokoro answers it from the sound.
test("Halves, Koe on text-only models, Kokoro's call failed on an earlier line and her audio model works again, the transcription model unreachable: once a turn of hers has worked, a later heard line gets no stand-in from Koe", async (t) => {
  useClock(t);
  const k = await agentKit([{ rules: [{ match: 'the user wrote', reply: { error: 'credit', status: 402, message: 'out of credit' }, times: 1 }, WRITES_IT, TACOS] }], {
    models: [{ input: ['text', 'image', 'audio'] }], koe: KOE_TYPE, voice: { speechIn: ['send-audio', 'm-hear'] },
  });
  k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
  k.agent.send('Hello');
  await idleAtOnce(k);
  await new Promise((r) => setTimeout(r, COOLDOWN_MS + 1_000)); // her model's rest is over: it works again
  const first = { koe: (k.sent['model-koe'] ?? []).length };
  await tapAndSay(k, 'where-eat');
  assert.deepEqual(heardAs((k.sent['model-koe'] ?? [])[first.koe]), [STAND_IN], "the first heard line: Koe is sent it as not transcribed (Kokoro's last call failed)");
  const second = { koe: (k.sent['model-koe'] ?? []).length, kokoro: (k.sent['model-0'] ?? []).length };
  await tapAndSay(k, 'gas-station');
  assert.deepEqual((k.sent['model-koe'] ?? []).slice(second.koe), [], "the second heard line: Koe is sent nothing, a turn of Kokoro's has worked since");
  assert.equal(heardAs((k.sent['model-0'] ?? [])[second.kokoro]).at(-1)?.type, 'audio', 'her model was sent the sound of the second line (the first is words by now)');
  assert.deepEqual((await spoken(k)).at(-1), ['kokoro', 'Tacos are near.'], 'and she answered it aloud');
});

// The two halves of Koe's rule that a main model can fail: a main model that takes audio but no "Send audio to the model" in the list (it is not sent the
// sound), and "Send audio to the model" in the list but no main model that takes audio. Koe answers at once, with the stand-in, and stays up.
for (const [how, models, speechIn] of /** @type {[string, any[], string[]][]} */ ([
  ['"Send audio to the model" is not in the speech-in list, though her model takes audio', [{ input: ['text', 'image', 'audio'] }], ['m-hear']],
  ['"Send audio to the model" is in the speech-in list, but no main model takes audio', [{}], ['send-audio', 'm-hear']],
])) {
  test(`Halves, Koe on text-only models, the transcription model unreachable, ${how}: Koe answers the heard line with it as not transcribed, and stays up`, async (t) => {
    useClock(t);
    const k = await agentKit([[say('Tacos are near.'), { text: 'where should we eat' }]], {
      models,
      koe: { type: { rules: [{ match: 'the user spoke', reply: say('Koe: I could not hear that.') }] } },
      voice: { speechIn },
    });
    k.llm.transcribe = async () => { throw new ProviderError('unreachable', 'no route to the server'); };
    await tapAndSay(k, 'where-eat');
    assert.deepEqual(heardAs((k.sent['model-koe'] ?? [])[0]), [STAND_IN], 'Koe was sent the line as not transcribed');
    assert.notEqual(k.agent.koeState, 'down');
    assert.deepEqual((await spoken(k)).map(([half, s]) => `${half}: ${s}`), ['koe: Koe: I could not hear that.']);
    assert.deepEqual(await errors(k), [], 'no card');
  });
}

// Halves, Koe hearing the line as sound, Kokoro text-only, and Koe's write-down slow: Kokoro's turn for Koe's answer, before the words exist, is answered
// with the line as not transcribed, with no card (it showed the card "Nothing in the speech-in list worked" though Koe had answered).
test("Halves, Koe hears the line as sound and Kokoro is text-only: Kokoro's turn before Koe's write-down is answered, with the line as not transcribed, and no card", async (t) => {
  useClock(t);
  const k = await agentKit([{ rules: [{ match: '.', reply: sleep }] }], {
    koe: { talk: [say('Sure.'), { delayMs: 500, text: 'where should we eat' }], input: ['text', 'audio'] },
    voice: { speechIn: ['send-audio'] },
  });
  await tapAndSay(k, 'where-eat');
  const kokoro = k.sent['model-0'] ?? [];
  assert.ok(kokoro.length >= 1, 'Kokoro was asked');
  assert.deepEqual(heardAs(kokoro[0]), [STAND_IN], 'before the words were written down');
  assert.deepEqual(await errors(k), [], 'no card');
  assert.deepEqual(await written(k), ['where should we eat'], "Koe's write-down wrote the words");
});

// Halves, Kokoro's list a text-only model then an audio one: its turn passes the text-only model over and gives the audio one the sound.
test("Halves, Kokoro's text-only model ahead of an audio one: Kokoro's turn before Koe's write-down gives the audio model the sound, and the text-only one is sent nothing", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Never.')], [sleep]], {
    models: [{}, { input: ['text', 'image', 'audio'] }],
    koe: { talk: [say('Sure.'), { delayMs: 500, text: 'where should we eat' }], input: ['text', 'audio'] },
    voice: { speechIn: ['send-audio'] },
  });
  await tapAndSay(k, 'where-eat');
  assert.deepEqual(k.sent['model-0'] ?? [], [], 'the text-only model was sent nothing');
  assert.equal(heardAs((k.sent['model-1'] ?? [])[0])[0]?.type, 'audio');
  assert.deepEqual(await errors(k), []);
  assert.deepEqual(await written(k), ['where should we eat'], "Koe's write-down wrote the words");
});

// What the stand-in means is in the instructions of each half that can be sent it (one Shiori, Kokoro, Koe on a text model; a live session hears the sound
// itself), once, naming its exact words (the Deferred entry "With route (c1), nothing on screen names the transcription model that can't hear").
test('"[audio, not transcribed]" is explained, once, in the instructions of Shiori, Kokoro and a text Koe, and keeps her listening; not in a live session\'s', async () => {
  const { CORE } = await import('../../src/core/agent/instructions.js');
  const { KOE_CORE, KOE_LIVE, KOKORO_PART } = await import('../../src/core/koe/instructions.js');
  for (const text of [CORE, `${CORE}\n\n${KOKORO_PART}`, KOE_CORE]) assert.equal(text.split(NOT_TRANSCRIBED).length, 2);
  assert.match(CORE, /Unless its label says it wasn't for you, say you couldn't make it out and that typing works, and keep listening;/);
  assert.ok(!KOE_LIVE.includes(NOT_TRANSCRIBED));
});

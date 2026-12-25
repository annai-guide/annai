// A question a live Koe looks up herself: her "Let me check." wakes Kokoro as any line of hers does, and his turn waits until she has told what she found, so he reads it told (halves.js #hold). Started at
// once, he looked the same up and told it too: the traveller got it twice, 9 of 9 (real Gemini 3.8 Live with Sonnet 5.6, 2026-12-23). The goal: the user, 2026-11-29, "the koe-kokoro split sometimes produce rather
// redundant results". It goes on until she owes them nothing (live.js owesAnswer), so a question typed meanwhile is answered first. Whatever keeps her from telling it lets him go, and while he only waits for her,
// she doesn't wait for him. A typed line is the same from Send on, however late it is written or her answer to it begins, and where her model refuses it and the next Koe takes it. Lines are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, agentKit } from './agent-kit.js';
import { liveKit, soon, tone, got } from './koe-live-kit.js';
import { wait, words, silences, tell } from './live-flight-kit.js';
import { clip, quiet, cat } from './voice-kit.js';
import { GATHER } from '../../src/core/agent/loop.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { KOE_TELLS_S } from '../../src/core/agent/halves.js';
import { SILENT_S } from '../../src/core/koe/live.js';

const ASK = 'Is the museum open?';
const ANSWER = 'The museum is open until five today.';
const SECOND = 'Dinner is at seven.';
const CARD = { card: { title: 'The museum', text: 'Open until five today.' } };
const LIST = { name: 'list', args: { path: '/trip/' } };
/** Something she answers and passes on to Kokoro, who sleeps on it: from then on a question of hers is out to him. */
const REMARK = { heard: 'It is windy today.', said: 'It certainly is.', audio: tone(0.3), tool: { name: 'tell_kokoro', args: { text: 'It is windy today.' } }, endAt: 400 };
/** "Let me check." and a look-up; what she says after it comes by itself, as real Gemini's does. @param {any} [more] */
const looks = (more) => ({ heard: ASK, said: 'Let me check.', audio: tone(0.3), tool: LIST, endAt: 400, andThen: true, ...more });
/** @param {any} [more] */
const found = (more) => ({ said: ANSWER, audio: tone(0.5), delayMs: 1200, ...more });

/**
 * They have asked aloud, and "Let me check." is written. starts: when each of Kokoro's requests went out. @param {any[]} turns @param {(k: any, starts: number[]) => Promise<void>} fn
 * @param {{ secondMs?: number, ask?: (k: any) => unknown, before?: (k: any) => void, written?: number | null, car?: boolean, busy?: (n: number) => Promise<unknown> | undefined, koe?: any }} [o] ask: how they ask, aloud if not given; car: her word is written as it ends (else her voice waits HOLD_MS first); written: how many of her lines are, as fn begins (0: none, but a call of hers is answered; null: it begins at once); busy: what Kokoro's nth request waits for
 */
async function looking(turns, fn, { secondMs = 1000, ask, before = () => {}, written = 1, car = false, busy, koe } = {}) {
  /** @type {number[]} */
  const starts = [];
  const k = await liveKit(turns, { pace: 1, agent: { secondMs }, koe, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') { starts.push(Date.now()); await busy?.(starts.length - 1); } } });
  try {
    k.platform.streamSpeed = 1;
    if (car) k.voice.route = async () => 'car';
    await k.voice.unlock();
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    before(k);
    if (ask) await ask(k);
    else k.platform.mic.feed(cat(quiet(0.6), await clip('where-eat'), quiet(1)), 16_000);
    if (written !== null) await soon(async () => (written ? (await words(k)).length === written : got(k, 'toolResponse').length > 0), 10_000);
    await fn(k, starts);
  } finally {
    await k.done();
  }
}
/** They say something that she passes on, and then ask. @param {(k: any) => Promise<unknown>} passed done once Kokoro has her question */
const passedOnFirst = (passed) => async (/** @type {any} */ k) => {
  const say = async () => k.platform.mic.feed(cat(quiet(0.6), await clip('where-eat'), quiet(1)), 16_000);
  await say();
  await soon(async () => k.server.ended() === 1, 10_000); // a turnComplete that came after the next question would end that one's wait
  await passed(k);
  await say();
};
/** The user's lines of Kokoro's nth request. @param {any} k @param {number} [n] @returns {string} */
const read = (k, n = 0) => JSON.stringify(k.sent['model-0']?.[n]?.messages ?? null);
/** When she told it (or another line of hers), by its entry. @param {any} k @param {string} [text] */
const toldAt = async (k, text = ANSWER) => (await k.events(['out.speak'])).find((/** @type {any} */ e) => e.data.text === text)?.ts;

for (const [when, turns] of /** @type {[string, any[]][]} */ ([
  ['a while after it', [looks(), found()]],
  ['while "Let me check." still plays', [looks({ audio: tone(1.2), endAt: 100 }), found({ delayMs: 50 })]],
  ['after a second look-up', [looks(), looks({ heard: undefined, said: 'Checking the recap.', delayMs: 300 }), found()]],
])) {
  test(`Koe looks it up herself, her answer coming ${when}: Kokoro starts once she has told it, and reads it`, () => looking(turns, async (k, starts) => {
    assert.ok(k.agent.kokoroWorking, 'he is woken by her word, as ever');
    await soon(async () => starts.length > 0, 15_000);
    assert.deepEqual((await words(k)).at(-1), ANSWER);
    assert.ok(starts[0] >= Number(await toldAt(k)), 'not before she has told it');
    assert.ok(read(k).includes(`[Koe said aloud] \\"${ANSWER}\\"`), read(k).slice(-900));
    assert.ok(starts[0] - Number(await toldAt(k)) < 5000, 'and at once then');
  }));
}

test('a typed question she looks up herself, her telling past the cap of every other wait: the same', () => looking([looks({ heard: undefined }), found({ audio: tone(3.9), delayMs: 300 })], async (k, starts) => {
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
}, { secondMs: 150, car: true, ask: (/** @type {any} */ k) => k.agent.send(ASK) })); // GATHER's cap is 3 s here, KOE_TELLS_S 6 s; she has told it about 4.7 s after they typed

test('they type while she looks it up, and her telling runs past the cap of every other wait: he waits until she has told it', () => looking([looks(), found({ audio: tone(4.2), delayMs: 900 }), { said: 'Sure.', audio: tone(0.2) }], async (k, starts) => {
  assert.ok(k.agent.live.owesAnswer && !k.platform.streams[1], 'she has begun to tell nothing yet');
  await k.agent.send('Thanks.');
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
  assert.ok(read(k).includes('Thanks.'));
}, { secondMs: 200, car: true })); // GATHER's cap is 4 s here, KOE_TELLS_S 8 s; she has told it about 5 s after they typed

test('a question they type in her look-up: he starts once she has answered both, and reads both', () => looking([looks(), found(), { said: SECOND, audio: tone(1), delayMs: 500 }], async (k, starts) => {
  await k.agent.send('When is dinner?');
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER) && read(k).includes(SECOND), read(k).slice(-900));
  assert.ok(starts[0] >= Number(await toldAt(k, SECOND)), 'not before her second answer');
}, { car: true }));

test('her telling runs past the cap of every other wait: he still starts only once she has told it', () => {
  const secondMs = 100;
  const long = 1.4 * GATHER.most * secondMs / 1000;
  return looking([looks(), found({ audio: tone(long), delayMs: 300 })], async (k, starts) => {
    await soon(async () => starts.length > 0, 15_000);
    assert.ok(read(k).includes(ANSWER), `started ${starts[0]} before her ${long} s were told`);
  }, { secondMs });
});

test('they type on as she tells, past the cap of every other wait: he still starts only once she has told it', () => {
  /** @type {any} */
  let keys;
  return looking([looks(), found({ audio: tone(4), delayMs: 300 })], async (k, starts) => {
    keys = setInterval(() => k.agent.typing(true), 200);
    await soon(async () => starts.length > 0, 15_000);
    assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
  }, { secondMs: 150, car: true }).finally(() => clearInterval(keys)); // GATHER's cap is 3 s here, KOE_TELLS_S 6 s; she has told it about 4.7 s after her word
});

test('her look-up never answers: he starts at KOE_TELLS_S', () => {
  const secondMs = 50;
  return looking([looks({ andThen: false })], async (k, starts) => {
    const said = (await k.events(['out.speak']))[0].ts;
    await soon(async () => starts.length > 0, 15_000);
    const waited = starts[0] - said;
    assert.ok(waited >= KOE_TELLS_S * secondMs - 60 && waited < KOE_TELLS_S * secondMs + 1500, `${waited} ms`);
  }, { secondMs, before: (/** @type {any} */ k) => { k.agent.live.c.koe.liveCall = () => new Promise(() => {}); } });
});

test('a question she passed on before, which he let be: talk she lets pass in her look-up is waited out in her own 8 seconds, and he starts then', () => {
  const secondMs = 200; // her 8 s are 1.6 s here, KOE_TELLS_S 8 s
  return looking([REMARK, looks(), found({ delayMs: 500 }), { silent: true }], async (k, starts) => {
    const said = Number(await toldAt(k, 'Let me check.'));
    k.platform.mic.feed(cat(quiet(0.3), await clip('where-eat'), quiet(1)), 16_000); // talk around them
    await soon(async () => starts.length > 1, 20_000);
    assert.ok(starts[1] - said < KOE_TELLS_S * secondMs * 0.75, `${starts[1] - said} ms`);
    assert.ok(read(k, 1).includes(ANSWER), read(k, 1).slice(-900));
  }, { secondMs, car: true, written: 2, ask: passedOnFirst((k) => soon(async () => Boolean(k.sent['model-0']?.length) && !k.agent.kokoro.busy, 10_000)) });
});

test('a question she passed on that he is still at work on: her 8 seconds run on for him, as ever', () => {
  const secondMs = 150; // her 8 s are 1.2 s here
  /** @type {(v?: unknown) => void} */
  let done = () => {};
  const work = new Promise((r) => { done = r; });
  return looking([REMARK, looks(), found({ delayMs: 500 }), { silent: true }], async (k) => {
    k.platform.mic.feed(cat(quiet(0.3), await clip('where-eat'), quiet(1)), 16_000); // talk around them
    try {
      await soon(async () => (await words(k)).includes(ANSWER), 15_000);
      await wait(SILENT_S * secondMs * 3);
      assert.deepEqual(await silences(k), []);
    } finally {
      done();
    }
  }, { secondMs, car: true, written: 2, busy: (n) => (n === 0 ? work : undefined), ask: passedOnFirst((k) => soon(async () => Boolean(k.sent['model-0']?.length), 10_000)) });
});

test('she says nothing after her look-up: he starts as that is known, and answers it', () => looking([looks({ andThen: false })], async (k, starts) => {
  await soon(async () => (await silences(k)).length === 1, 15_000);
  await soon(async () => starts.length > 0, 5000);
  const silent = (await k.events(['error'])).find((/** @type {any} */ e) => e.data.kind === 'live-silent').ts;
  assert.ok(starts[0] >= silent, `began ${silent - starts[0]} ms before it was known`);
  assert.ok(read(k).includes(ASK));
}));

for (const [what, last] of /** @type {[string, any][]} */ ([
  ['an empty turn', {}],
  ['already_told alone', { tool: { name: 'already_told', args: {} } }],
  ['sound with no word', { pieces: ['<no ', 'speech>{pause}'], audio: tone(0.3) }],
])) test(`her turn after the look-up brings ${what}: nothing is to be written, so he starts as it ends`, () => looking([looks(), { delayMs: 1500, ...last }], async (k, starts) => {
  const said = (await k.events(['out.speak']))[0].ts;
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(starts[0] - said < KOE_TELLS_S * 500 / 2, `${starts[0] - said} ms`);
}, { secondMs: 500 }));

test('"Just a moment." and already_told on their words is no answer: he waits for the one she then gives', () => looking([
  { heard: ASK, said: 'Just a moment.', audio: tone(0.3), tool: { name: 'already_told', args: {} }, endAt: 400, andThen: true },
  { said: ANSWER, audio: tone(3), delayMs: 1500 },
], async (k, starts) => {
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(starts[0] >= Number(await toldAt(k)), 'not before she has told it');
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
}, { car: true }));

test('a card she shows as she tells: he waits for her words all the same',() => looking([looks(), found({ audio: tone(3), delayMs: 1500, tool: { name: 'show', args: CARD } })], async (k, starts) => {
  await soon(async () => starts.length > 0, 15_000);
  assert.equal((await k.events(['out.show'])).length, 1, 'she showed it');
  assert.ok(starts[0] >= Number(await toldAt(k)), 'not before she has told it');
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
}, { car: true }));

test('she does what they asked and says so after: he waits for that word, though the call did it', () => looking([
  { heard: 'Note that we need water.', said: 'Let me add that.', audio: tone(0.3), tool: { name: 'write', args: { path: '/trip/notes/water.md', content: 'Bring water.' } }, endAt: 400, andThen: true },
  { said: 'Added.', audio: tone(0.5), delayMs: 2000 },
], async (k, starts) => {
  await soon(async () => starts.length > 0, 15_000);
  assert.equal(await k.ws.readText(k.trip, '/notes/water.md'), 'Bring water.');
  assert.ok(read(k).includes('Added.'), read(k).slice(-900));
}, { car: true }));

test('a reminder that comes while she tells waits with it, past the cap of every other wait: he starts once she has told it, and reads both', () => looking([looks(), found({ audio: tone(4), delayMs: 300 }), { said: 'Time to leave.', audio: tone(0.2) }], async (k, starts) => {
  await k.agent.wake({ kind: 'trigger', text: 'Check out is at nine.', fallbacks: [{ watch: 'w', text: 'Check out is at nine.' }] });
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER) && read(k).includes('Check out is at nine.'), read(k).slice(-900));
}, { secondMs: 150, car: true })); // GATHER's cap is 3 s here, KOE_TELLS_S 6 s; she has told it about 4.7 s after her word

for (const [when, holding] of /** @type {[string, number][]} */ ([['while "Let me check." plays', 1.5], ['after it', 0.3]])) test(`a tap ${when}: her answer still comes, written, and he waits for it`, () => looking([looks({ audio: tone(holding), endAt: 100 }), found({ delayMs: 1500 })], async (k, starts) => {
  await wait(100);
  k.agent.tap();
  await soon(async () => (await words(k)).includes(ANSWER), 15_000);
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(starts[0] >= Number(await toldAt(k)), 'not before it is written');
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
}, { car: true, written: holding > 1 ? 0 : 1 }));

test('they talk over "Let me check.": he starts once she has told what she found and answered them', () => looking([looks({ audio: tone(1.5), endAt: 100 }), found({ delayMs: 1500 }), { heard: 'Thanks.', said: 'You are welcome.', audio: tone(0.5) }], async (k, starts) => {
  await wait(100);
  k.platform.mic.feed(cat(await clip('where-eat'), quiet(1.5)), 16_000);
  await soon(async () => (await words(k)).includes('You are welcome.'), 15_000);
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(starts[0] >= Number(await toldAt(k, 'You are welcome.')), 'not before both are told');
  assert.ok(read(k).includes(ANSWER) && read(k).includes('You are welcome.'), read(k).slice(-900));
}, { car: true, written: 0 }));

/** Her told line takes a while to be written, as on a busy phone; meanwhile: done as that begins. @param {any} k @param {(() => unknown) | undefined} meanwhile */
function slowWrite(k, meanwhile) {
  const koe = k.agent.live.c.koe;
  const log = koe.log.bind(koe);
  koe.log = async (/** @type {any} */ e, /** @type {any} */ o) => {
    if (e.type === 'out.speak' && e.texts?.[0]?.[1] === ANSWER) {
      await meanwhile?.();
      await wait(600);
    }
    return log(e, o);
  };
}

for (const [what, typed, turns] of /** @type {[string, string, any[]][]} */ ([
  ['', '', [found()]],
  [', and they type as it is written', 'When is dinner?', [found(), { said: SECOND, audio: tone(3), delayMs: 500 }]],
])) test(`her answer is written slowly${what}: he starts only once all of it is written`, () => looking([looks(), ...turns], async (k, starts) => {
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
  if (typed) assert.ok(read(k).includes(SECOND), read(k).slice(-900));
}, { car: true, before: (/** @type {any} */ k) => slowWrite(k, typed ? () => k.agent.send(typed) : undefined) }));

test('something of annai\'s that waits to be said to her doesn\'t hold him once she has told', () => looking([looks(), found({ audio: tone(1.5), delayMs: 500 }), { said: 'Time to leave.', audio: tone(6), delayMs: 1000 }], async (k, starts) => {
  await k.agent.wake({ kind: 'trigger', text: 'Your watch fired: check out is at nine.' });
  await soon(async () => starts.length > 0, 20_000);
  const after = starts[0] - Number(await toldAt(k));
  assert.ok(after >= 0 && after < 3000, `${after} ms after she told it`);
}, { car: true }));

test('a typed line she has answered keeps the cap of every other wait, while they go on typing', () => {
  const secondMs = 150; // GATHER's cap is 3 s here, KOE_TELLS_S 6 s
  /** @type {any} */
  let keys;
  let sent = 0;
  return looking([{ said: ANSWER, audio: tone(0.5), delayMs: 100 }], async (k, starts) => {
    await soon(async () => starts.length > 0, 15_000);
    const waited = starts[0] - sent;
    assert.ok(waited >= GATHER.most * secondMs - 100 && waited < GATHER.most * secondMs + 1500, `${waited} ms`);
  }, {
    secondMs, car: true,
    ask: async (/** @type {any} */ k) => {
      keys = setInterval(() => k.agent.typing(true), 200);
      k.agent.typing(true);
      sent = Date.now();
      await k.agent.send(ASK);
    },
  }).finally(() => clearInterval(keys));
});

test('a chat Koe: a typed line\'s turn keeps the cap of every other wait, while they go on typing', async () => {
  const secondMs = 100; // GATHER's cap is 2 s here
  /** @type {number[]} */
  const starts = [];
  const k = await agentKit([{ rules: [{ match: '.', reply: { toolCalls: [{ name: 'sleep', input: {} }] } }] }], { koe: { type: [{ toolCalls: [{ name: 'speak', input: { text: 'On it.' } }] }] }, agent: { secondMs }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') starts.push(Date.now()); } });
  const keys = setInterval(() => k.agent.typing(true), 200); // a keystroke every 2 s, as it runs here
  try {
    k.agent.typing(true);
    const sent = Date.now();
    await k.agent.send(ASK);
    await soon(async () => starts.length > 0, 10_000);
    const waited = starts[0] - sent;
    assert.ok(waited >= GATHER.most * secondMs - 100 && waited < GATHER.most * secondMs + 1500, `${waited} ms`);
  } finally {
    clearInterval(keys);
    k.agent.typing(false);
    k.agent.stop();
  }
});

test('the link drops in her look-up and stays off: he starts as annai gives the session up', () => looking([looks({ andThen: false })], async (k, starts) => {
  const off = Date.now();
  await k.server.stop();
  await soon(async () => starts.length > 0, 20_000);
  assert.ok(starts[0] - off < KOE_TELLS_S * 1000 / 2, `${starts[0] - off} ms`);
  assert.ok(read(k).includes(ASK));
}));

test('she passes the question on after her look-up: he starts at once', () => looking([looks(), { tool: { name: 'tell_kokoro', args: { text: ASK } }, delayMs: 2500, endAt: 100 }], async (k, starts) => {
  assert.equal((await k.events(['note'])).length, 0, 'her word is written first, so he waits');
  await soon(async () => (await k.events(['note'])).length === 1, 8000);
  await soon(async () => starts.length > 0, 5000);
  assert.ok(read(k).includes('[Koe asks]') || read(k).includes('[Koe notes]'), read(k).slice(-600));
}));

test('she passes the question on as her voice still plays: he starts at once, not as it ends', () => looking([{ heard: ASK, said: 'I will ask.', audio: tone(4), tool: { name: 'tell_kokoro', args: { text: ASK } } }], async (k, starts) => {
  await soon(async () => starts.length > 0, 10_000);
  assert.deepEqual(await words(k), [], 'her line is not written yet');
}, { secondMs: 300, car: true, written: 0 }));

// The provider ends a reply the tap cut only when all of it would have played, nobody hearing it (real Gemini 3.8 Live: 16 to 17 s after the tap, 2026-12-25); he waited for that.
// A tap gives the user the floor first, 2 s here, and he waits that out too: they tapped to talk.
test('a tap in the middle of her answer, and they say nothing: he starts once the floor the tap gave them is over and reads the line cut, not when the provider ends the reply', () => looking([{ heard: ASK, said: ANSWER, audio: tone(9) }], async (k, starts) => {
  await soon(async () => k.agent.live.view.name === 'speaking', 8000);
  await wait(800);
  assert.equal(starts.length, 0, 'he waits while she tells');
  assert.equal(k.agent.tap(), 'cut');
  const tapped = Date.now();
  await soon(async () => starts.length > 0, 15_000);
  const after = starts[0] - tapped;
  assert.ok(after >= 1900 && after < 3000, `${after} ms after the tap; the floor is 2 s, and the reply had some 8 s to go`);
  assert.ok(read(k).includes('✂'), read(k).slice(-900));
}, { car: true, written: null }));

// Started at once, he had none of their words and told the rest of what they had just stopped.
test('a tap in the middle of her answer, and they talk: he starts once she has answered that, and his first request has it', () => looking([{ heard: ASK, said: ANSWER, audio: tone(9) }, { heard: "That's enough, thanks.", said: "You're welcome.", audio: tone(0.5) }], async (k, starts) => {
  await soon(async () => k.agent.live.view.name === 'speaking', 8000);
  await wait(1500);
  assert.equal(k.agent.tap(), 'cut');
  await wait(1200); // inside the floor
  k.platform.mic.feed(cat(await clip('where-eat'), quiet(1.2)), 16_000);
  await soon(async () => starts.length > 0, 10_000);
  assert.ok(read(k).includes("That's enough"), read(k).slice(-900));
}, { car: true, written: null }));

test('the page goes out of view in her look-up: he starts at once',() => looking([looks({ andThen: false })], async (k, starts) => {
  assert.equal(starts.length, 0);
  k.agent.hush('away');
  await soon(async () => starts.length > 0, 5000);
}));

test('the Stop in her look-up: he never starts', () => looking([looks(), found()], async (k, starts) => {
  k.agent.stop();
  await wait(2500);
  assert.equal(starts.length, 0);
}));

for (const [when, first, written] of /** @type {[string, any, number][]} */ ([['', {}, 1], [', "Let me check." still playing', { audio: tone(1.5) }, 0]])) test(`the link drops in her look-up${when} and comes back: the question goes in again, and he waits for her answer to it`, () => looking([looks({ andThen: false, ...first }), looks({ heard: undefined }), found()], async (k, starts) => {
  assert.equal((await words(k)).length, written);
  k.sockets.at(-1)?.close();
  await soon(async () => got(k, 'setup').length === 2, 10_000);
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
}, { written }));

test('a line she says with no look-up wakes him at once, as ever', () => looking([{ heard: ASK, said: 'It is.', audio: tone(0.3) }], async (k, starts) => {
  const said = (await k.events(['out.speak']))[0].ts;
  await soon(async () => starts.length > 0, 5000);
  assert.ok(starts[0] - said < 8000, `${starts[0] - said} ms`);
}));

test('a typed line she begins to answer within her 8 seconds: he waits until she has told it, however long that takes', () => {
  const secondMs = 150; // her 8 s are 1.2 s here, GATHER's cap 3 s, KOE_TELLS_S 6 s
  return looking([{ said: ANSWER, audio: tone(3.6), delayMs: 300 }], async (k, starts) => {
    await soon(async () => starts.length > 0, 15_000);
    assert.ok(starts[0] >= Number(await toldAt(k)), 'not before she has told it');
    assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
  }, { secondMs, car: true, ask: (/** @type {any} */ k) => k.agent.send(ASK) });
});

test('a typed line she answers herself, her voice beginning after a chat Koe\'s bound: he waits for it, as ever', () => looking([{ said: ANSWER, audio: tone(1.2), delayMs: 1400 }], async (k, starts) => {
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
}, { secondMs: 250, ask: (/** @type {any} */ k) => k.agent.send(ASK) })); // KOE_FIRST_S is 0.9 s here

// Her answer to a typed line can begin later than her own 8 seconds (1.2 s in these).
test("a typed line while annai's own voice speaks: her answer waits for it, and he waits for her answer", () => looking([{ said: ANSWER, audio: tone(1), delayMs: 100 }], async (k, starts) => {
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
}, {
  secondMs: 150, car: true, ask: async (/** @type {any} */ k) => {
    const done = Date.now() + 2500;
    Object.defineProperty(k.voice.speaker, 'speaking', { get: () => Date.now() < done, configurable: true });
    await k.agent.send(ASK);
  },
}));

test('a typed line as her session is slow to come up: he waits for her answer', async () => {
  /** @type {number[]} */
  const starts = [];
  const k = await liveKit([{ said: ANSWER, audio: tone(1) }], { pace: 1, server: { holdSetup: () => wait(2500) }, agent: { secondMs: 150 }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') starts.push(Date.now()); } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await k.agent.send(ASK);
    await soon(async () => starts.length > 0, 15_000);
    assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
  } finally {
    await k.done();
  }
});

test('a question typed in a look-up of hers that takes long: he starts once both are answered', () => looking([looks(), found(), { said: SECOND, audio: tone(0.5), delayMs: 100 }], async (k, starts) => {
  await k.agent.send('When is dinner?');
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER) && read(k).includes(SECOND), read(k).slice(-900));
}, {
  secondMs: 150, car: true, before: (/** @type {any} */ k) => {
    const koe = k.agent.live.c.koe;
    const call = koe.liveCall.bind(koe);
    koe.liveCall = async (/** @type {any[]} */ ...a) => { await wait(2500); return call(...a); };
  },
}));

test('they ask on and on, each time over her answer to the last: he starts at KOE_TELLS_S from the first line', () => {
  const secondMs = 100; // KOE_TELLS_S is 4 s here
  let sent = 0;
  return looking([{ said: ANSWER, audio: tone(4) }, { said: SECOND, audio: tone(4) }, { said: 'Seven.', audio: tone(4) }], async (k, starts) => {
    for (const line of ['When is dinner?', 'And where?']) {
      await wait(1500);
      await k.agent.send(line);
    }
    await soon(async () => starts.length > 0, 15_000);
    assert.ok(starts[0] - sent >= KOE_TELLS_S * secondMs - 60 && starts[0] - sent < KOE_TELLS_S * secondMs + 1500, `${starts[0] - sent} ms`);
  }, { secondMs, car: true, written: null, ask: (/** @type {any} */ k) => { sent = Date.now(); return k.agent.send(ASK); } });
});

test('a typed line she gives nothing back to, and a fresh session answers: he waits for that answer', () => looking([{ silent: true }, { said: ANSWER, audio: tone(0.5) }], async (k, starts) => {
  assert.equal((await silences(k)).length, 1);
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
}, { secondMs: 250, ask: (/** @type {any} */ k) => k.agent.send(ASK) }));

test('a typed line, a tap in her look-up, and nothing more from her: he starts as her 8 seconds are over', () => {
  const secondMs = 250; // her 8 s are 2 s here, KOE_TELLS_S 10 s
  return looking([looks({ heard: undefined, andThen: false })], async (k, starts) => {
    const said = Number(await toldAt(k, 'Let me check.'));
    k.agent.tap();
    await soon(async () => starts.length > 0, 20_000);
    assert.equal((await silences(k)).length, 1);
    assert.ok(starts[0] - said < KOE_TELLS_S * secondMs / 2, `${starts[0] - said} ms`);
  }, { secondMs, car: true, ask: (/** @type {any} */ k) => k.agent.send(ASK) });
});

test('a line typed as the link is down, then a tap: it goes in only after the floor the tap gives them, and he waits for its answer', () => looking([{ heard: ASK, said: 'It is.', audio: tone(0.3) }, { said: SECOND, audio: tone(1), delayMs: 700 }], async (k, starts) => {
  await soon(async () => starts.length === 1 && !k.agent.kokoro.busy, 10_000);
  k.sockets.at(-1)?.close();
  await until(() => k.agent.live.view.name === 'thinking' || k.agent.live.busy, 3000);
  await k.agent.send('When is dinner?');
  k.agent.tap();
  await soon(async () => starts.length > 1, 15_000);
  assert.ok(read(k, starts.length - 1).includes(SECOND), read(k, starts.length - 1).slice(-900));
}, { car: true }));

test('she passes one question on and looks the other up in the same turn: he starts on his at once', () => looking([looks({ also: { name: 'tell_kokoro', args: { text: 'Will it rain?' } } }), found({ audio: tone(4) })], async (k, starts) => {
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes('Will it rain?'), read(k).slice(-600));
  assert.equal(await toldAt(k), undefined, 'she still tells the other');
}, { car: true }));

test('they type on after a question she passed on, before he has begun on it: he waits for her answer to the line, the last of the two', () => looking([
  { heard: 'Will it rain?', said: 'I will ask.', audio: tone(0.3), tool: { name: 'tell_kokoro', args: { text: 'Will it rain?' } }, endAt: 400 },
  { said: SECOND, audio: tone(2), delayMs: 700 },
], async (k, starts) => {
  await soon(async () => (await k.events(['note'])).length === 1, 8000);
  await k.agent.send('When is dinner?');
  k.agent.typing(false);
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes('Will it rain?') && read(k).includes(SECOND), read(k).slice(-900));
}, { car: true, before: (/** @type {any} */ k) => k.agent.typing(true) }));

test('non-stop sound wakes him at once, whatever the session still writes: a line she let pass, written then, is a wake of its own', () => looking([], async (k, starts) => {
  k.agent.live.written = () => new Promise(() => {});
  k.agent.live.c.noisy('la la');
  await soon(async () => starts.length > 0, 3000);
}, { written: null, ask: () => {} }));

test('a line at their own level that she let pass wakes him while she says a note: he waits for no answer', () => looking([{ said: 'The pass closes at nine.', audio: tone(5) }], async (k, starts) => {
  const came = Date.now();
  await k.agent.koe.log({ type: 'heard', actor: 'user', data: { id: 'h-1', ms: 900, source: 'live', text: 'Book it for eight.', dismissed: true, ownLevel: true } });
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(starts[0] - came < 2000, `${starts[0] - came} ms`);
  assert.ok(k.agent.live.owesAnswer, 'she is still saying it');
}, {
  car: true, written: null, ask: async (/** @type {any} */ k) => {
    await k.agent.channel.send('kokoro', 'Tell the user the pass closes at nine.', 'append', 'tool', undefined, undefined, 'The pass closes at nine.');
    await soon(async () => k.agent.live.view.name === 'speaking', 8000);
  },
}));

/** A chat Koe's reply: she says the answer. */
const SAYS = { toolCalls: [{ name: 'speak', input: { text: ANSWER } }] };
/** And one that does nothing more. */
const SLEEPS = { toolCalls: [{ name: 'sleep', input: {} }] };

test('a typed line whose photos take long to copy, written past the quiet: he waits for her answer to it', () => {
  const secondMs = 200; // GATHER's quiet is 0.3 s here
  return looking([{ said: ANSWER, audio: tone(0.5) }], async (k, starts) => {
    await soon(async () => starts.length > 0, 15_000);
    assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
  }, {
    secondMs, car: true, written: null, ask: async (/** @type {any} */ k) => {
      await k.ws.write(k.trip, '/files/sign.webp', new TextEncoder().encode('4032x3024'), { author: 'user', type: 'image/webp', meta: { width: 4032, height: 3024 } });
      const encode = k.codec.encode.bind(k.codec);
      k.codec.encode = async (/** @type {any[]} */ ...a) => { await wait(4 * GATHER.quiet * secondMs); return encode(...a); };
      await k.agent.send(ASK, { photos: [{ path: '/trip/files/sign.webp' }] });
    },
  });
});

test('a typed line sent as annai starts, written only once its plugins are ready: he waits for her answer to it', async () => {
  const secondMs = 200; // GATHER's quiet is 0.3 s here
  /** @type {number[]} */
  const starts = [];
  const k = await liveKit([{ said: ANSWER, audio: tone(0.5) }], { pace: 1, agent: { secondMs }, ready: wait(5 * GATHER.quiet * secondMs), hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') starts.push(Date.now()); } });
  try {
    k.platform.streamSpeed = 1;
    await k.agent.send(ASK);
    await soon(async () => starts.length > 0, 15_000);
    assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
  } finally {
    await k.done();
  }
});

for (const [who, refused, opts] of /** @type {[string, string[], { chat?: boolean, second?: boolean }][]} */ ([
  ['Koe · Chat', ['m-live'], { chat: true }],
  ['the next live model', ['m-live'], { second: true }],
  ['Koe · Chat after the next live model refuses it too', ['m-live', 'm-live2'], { chat: true, second: true }],
])) test(`her live model refuses a typed line only after the quiet, and ${who} takes it: he waits for that answer`, async () => {
  const secondMs = 400; // GATHER's quiet is 0.6 s here, KOE_FIRST_S 1.4 s
  /** @type {number[]} */
  const starts = [];
  const k = await liveKit([{ said: ANSWER, audio: tone(0.5) }], {
    pace: 1, agent: { secondMs }, ...(opts.second ? { live: { second: true } } : {}), ...(opts.chat ? { koe: { type: [SAYS, SLEEPS] } } : {}),
    // Koe's chat model takes 1 s to its first words: within KOE_FIRST_S of when it gets the line, past it from Send
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') starts.push(Date.now()); else if (c.model.providerId === 'model-koe') await wait(2.5 * secondMs); },
  });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    const open = /** @type {(...a: any[]) => any} */ (k.llm.live);
    k.llm.live = async (/** @type {string} */ id, /** @type {any[]} */ ...rest) => {
      if (!refused.includes(id)) return open(id, ...rest);
      await wait(3 * GATHER.quiet * secondMs);
      k.llm.bench.bench(id, 600_000);
      throw new ProviderError('rate', 'refused');
    };
    await k.agent.send(ASK);
    await soon(async () => starts.length > 0, 20_000);
    assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
  } finally {
    await k.done();
  }
});

for (const answered of [false, true]) test(`a chat Koe looks something up before her words, and they say something meanwhile: he still waits for her words${answered ? ', after a line she has answered too' : ''}`, async () => {
  const secondMs = 600; // GATHER's quiet is 0.9 s here, KOE_FIRST_S 2.1 s
  /** @type {number[]} */
  const starts = [];
  let calls = 0;
  const k = await agentKit([{ rules: [{ match: '.', reply: SLEEPS }] }], {
    koe: { type: [...(answered ? [{ toolCalls: [{ name: 'speak', input: { text: SECOND } }] }, SLEEPS] : []), { toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, SAYS, SLEEPS] }, agent: { secondMs },
    hold: async (/** @type {any} */ c) => {
      if (c.model.providerId === 'model-0') return void starts.push(Date.now());
      if (c.model.providerId !== 'model-koe') return;
      if (++calls === (answered ? 3 : 1)) k.agent.koe.enqueue({ kind: 'heard', text: '', heard: { id: 'h-1', ms: 900, at: Date.now(), source: 'mic', text: 'And parking?' } });
      if (calls === (answered ? 4 : 2)) await wait(2.5 * secondMs);
    },
  });
  try {
    if (answered) {
      await k.agent.send('When is dinner?');
      await soon(async () => starts.length > 0 && !k.agent.kokoro.busy && !k.agent.koe.busy, 15_000);
      starts.length = 0;
    }
    await k.agent.send(ASK);
    await soon(async () => starts.length > 0, 15_000);
    const [heard] = await k.events(['heard']);
    const answer = (await k.events(['out.speak'])).find((/** @type {any} */ e) => e.data.text === ANSWER);
    assert.ok(heard && (!answer || heard.seq < answer.seq), 'what they said is in before her words');
    const first = JSON.stringify(k.sent['model-0']?.at(-1)?.messages ?? null);
    assert.ok(first.includes(ANSWER), first.slice(-900));
  } finally {
    k.agent.stop();
  }
});

test('the conversation is opened again while he waits for her: the restart turn has its time, so his 40 s end holds and no timer is set with no number', () => {
  const secondMs = 100; // KOE_TELLS_S is 4 s here
  let sent = 0;
  return looking([{ said: ANSWER, audio: tone(7) }], async (k, starts) => {
    const real = globalThis.setTimeout;
    let bad = 0;
    globalThis.setTimeout = /** @type {any} */ ((/** @type {any} */ fn, /** @type {any} */ ms, /** @type {any[]} */ ...a) => { if (Number.isNaN(ms)) bad++; return real(fn, ms, ...a); });
    try {
      await soon(async () => k.agent.live.view.name === 'speaking', 8000);
      await k.agent.open(k.trip);
      await soon(async () => starts.length > 0, 20_000);
      assert.equal(bad, 0);
      assert.ok(starts[0] - sent < KOE_TELLS_S * secondMs + 1500, `${starts[0] - sent} ms`);
    } finally {
      globalThis.setTimeout = real;
    }
  }, { secondMs, car: true, written: null, ask: (/** @type {any} */ k) => { sent = Date.now(); return k.agent.send(ASK); } });
});

test('the link drops in a slow look-up of hers and stays off: the call of a session that is gone owes nothing', () => {
  const secondMs = 200; // KOE_TELLS_S is 8 s here
  return looking([looks({ andThen: false })], async (k, starts) => {
    const off = Date.now();
    await k.server.stop();
    await soon(async () => starts.length > 0, 20_000);
    assert.ok(starts[0] - off < KOE_TELLS_S * secondMs / 2, `${starts[0] - off} ms`);
  }, { secondMs, before: (/** @type {any} */ k) => { k.agent.live.c.koe.liveCall = () => new Promise(() => {}); } });
});

for (const typed of [false, true]) test(`voice turns itself off as she tells what she looked up, the question ${typed ? 'typed' : 'spoken'}: she ends her sentence, and he waits for it`, () => looking([looks({ heard: typed ? undefined : ASK }), found({ audio: tone(3) })], async (k, starts) => {
  await soon(async () => Boolean(k.platform.streams[1]) && k.agent.live.view.name === 'speaking', 10_000);
  await updateAppSettings(k.ws, { voice: { mode: 'off' } });
  await k.voice.refresh();
  await soon(async () => starts.length > 0, 15_000);
  assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
  assert.ok(starts[0] >= Number(await toldAt(k)), 'not before she has told it');
}, { car: true, koe: { type: [SLEEPS] }, ...(typed ? { ask: (/** @type {any} */ k) => k.agent.send(ASK) } : {}) }));

test('voice has turned itself off as she tells, and a line they type closes the session on her: her cut line is no word of Koe · Chat\'s, and he waits for that one\'s answer', () => looking([looks(), found({ audio: tone(4) })], async (k, starts) => {
  await soon(async () => Boolean(k.platform.streams[1]) && k.agent.live.view.name === 'speaking', 10_000);
  await updateAppSettings(k.ws, { voice: { mode: 'off' } });
  await k.voice.refresh();
  await wait(500); // some of her words are out
  await k.agent.send('When is dinner?');
  await soon(async () => starts.length > 0, 15_000);
  assert.ok((await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.cut), 'she was cut');
  assert.ok(read(k).includes(SECOND), read(k).slice(-900));
}, { car: true, koe: { type: [{ delayMs: 2300, toolCalls: [{ name: 'speak', input: { text: SECOND } }] }, SLEEPS] } }));

test('her live model gives nothing back to a typed line, twice, and Koe · Chat takes it: he waits for that answer', async () => {
  const secondMs = 400; // her 8 s are 3.2 s here, GATHER's quiet 0.6 s, KOE_FIRST_S 1.4 s
  /** @type {number[]} */
  const starts = [];
  const k = await liveKit([{ silent: true }, { silent: true }], {
    pace: 1, agent: { secondMs }, koe: { type: [SAYS, SLEEPS] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') starts.push(Date.now()); else if (c.model.providerId === 'model-koe') await wait(2.5 * secondMs); },
  });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await k.agent.send(ASK);
    await soon(async () => starts.length > 0, 20_000);
    assert.equal((await silences(k)).length, 2);
    assert.ok(read(k).includes(ANSWER), read(k).slice(-900));
  } finally {
    await k.done();
  }
});

test('a typed line opens her session, longer than his quiet, and she passes it on: he starts at once, his quiet counted from their line', async () => {
  /** @type {number[]} */
  const starts = [];
  const k = await liveKit([{ tool: { name: 'tell_kokoro', args: { text: ASK } } }, { silent: true }], { pace: 1, agent: { secondMs: 1000 }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') starts.push(Date.now()); } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    const open = /** @type {(...a: any[]) => any} */ (k.llm.live);
    k.llm.live = async (/** @type {string} */ id, /** @type {any[]} */ ...rest) => { await wait((GATHER.quiet + 0.5) * 1000); return open(id, ...rest); };
    await k.agent.send(ASK);
    await soon(async () => starts.length > 0, 20_000);
    const note = (await k.events(['note'])).find((/** @type {any} */ e) => e.data.from === 'koe');
    assert.ok(starts[0] - note.ts < GATHER.quiet * 1000 / 2, `${starts[0] - note.ts} ms`);
  } finally {
    await k.done();
  }
});

test('a line typed with the link dead: no session takes it, she owes no answer, and he starts at once', async () => {
  const secondMs = 200; // KOE_TELLS_S is 8 s here
  /** @type {number[]} */
  const starts = [];
  const k = await liveKit([{ said: ANSWER, audio: tone(0.1) }], { pace: 1, agent: { secondMs }, live: { secondMs: 500 }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') starts.push(Date.now()); } });
  try {
    await k.voice.unlock();
    await k.server.stop();
    const sent = Date.now();
    await k.agent.send(ASK);
    await soon(async () => starts.length > 0, 20_000);
    assert.ok(starts[0] - sent < KOE_TELLS_S * secondMs / 2, `${starts[0] - sent} ms`);
  } finally {
    await k.done();
  }
});

/** She passes a spoken question on with no word. */
const PASSES = { heard: 'Will it rain?', tool: { name: 'tell_kokoro', args: { text: 'Will it rain?' } } };

test('she passed a question on with no word, and they type on past her 8 seconds before he begins on it: she is not asked to speak', () => {
  const secondMs = 250; // her 8 s are 2 s here, GATHER's cap 5 s
  /** @type {any} */
  let keys;
  return looking([PASSES, { silent: true }], async (k, starts) => {
    keys = setInterval(() => k.agent.typing(true), 100);
    await wait(SILENT_S * secondMs * 1.8);
    assert.deepEqual(await silences(k), []);
    assert.equal(starts.length, 0, 'he waits for them');
  }, { secondMs, written: 0 }).finally(() => clearInterval(keys));
});

test('a line they send after a question she passed on is hers to answer, and he waits for it: as they type on, her 8 seconds run as ever', () => {
  const secondMs = 250; // her 8 s are 2 s here, KOE_TELLS_S 10 s
  /** @type {any} */
  let keys;
  return looking([PASSES, { silent: true }, { silent: true }], async (k) => {
    await k.agent.send('When is dinner?');
    keys = setInterval(() => k.agent.typing(true), 100);
    await soon(async () => (await silences(k)).length > 0, SILENT_S * secondMs * 2);
  }, { secondMs, written: 0 }).finally(() => clearInterval(keys));
});

test('a question she passed on that he let be: their typing holds no wait of hers for a note of his', () => {
  const secondMs = 200; // her 8 s are 1.6 s here
  /** @type {any} */
  let keys;
  return looking([PASSES, { silent: true }], async (k) => {
    await soon(async () => Boolean(k.sent['model-0']?.length) && !k.agent.kokoro.busy, 10_000);
    keys = setInterval(() => k.agent.typing(true), 100);
    await tell(k);
    await soon(async () => (await silences(k)).length > 0, SILENT_S * secondMs * 2);
  }, { secondMs, written: 0 }).finally(() => clearInterval(keys));
});

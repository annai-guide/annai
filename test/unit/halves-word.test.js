// What they say while Kokoro works is Koe's to answer first: his next request waits for her word to it, and for what she passes on, so it holds both and nothing is answered twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, idleAtOnce, hear } from './agent-kit.js';
import { soon } from './koe-live-kit.js';
import { useClock } from './clock.js';
import { createTrip } from '../../src/core/scopes.js';
import { readConfig, saveRoles } from '../../src/core/llm/config.js';

/** A reply that calls tools, and the turn goes on. @param {...[string, any]} calls */
const goesOn = (...calls) => ({ toolCalls: calls.map(([name, input]) => ({ name, input })) });
/** A reply that calls tools, then sleeps. @param {...[string, any]} c */
const calls = (...c) => goesOn(...c, ['sleep', {}]);
const sleep = calls();
const LOOK = goesOn(['list', { path: '/trip/' }]);
/** Koe's reply to a line she passes on, in one go, as a chat Koe's is: a word, the line, and a wait. @param {string} text */
const passes = (text) => goesOn(['speak', { text: 'One moment.' }], ['tell_kokoro', { text }], ['wait', { seconds: 30 }]);
const pause = (/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); });
/** Every text of a request's user messages. @param {any} req @returns {string[]} */
const userTexts = (req) => req.messages.filter((/** @type {any} */ m) => m.role === 'user').flatMap((/** @type {any} */ m) => m.parts.filter((/** @type {any} */ p) => p.type === 'text').map((/** @type {any} */ p) => p.text));
/** Both halves' lines, as [half, words]. @param {any} k */
const said = async (k) => (await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.half, e.data.text]);
/** What he told them, himself or through Koe. @param {any} k */
const told = async (k) => (await k.events(['out.speak', 'note'])).filter((/** @type {any} */ e) => (e.type === 'note' ? e.data.from : e.data.half) === 'kokoro').map((/** @type {any} */ e) => e.data.text);
/** His answer, himself with voice off, else through Koe. @param {string} how @param {string} text @returns {[string, any]} */
const tells = (how, text) => (how.endsWith('off') ? ['speak', { text }] : ['tell_koe', { text, for_user: text }]);

const [FIRST, NEVER, MARKET] = ['Is Nepenthe open?', 'never mind', 'When does the market close?'];
const WAYS = ['typed, voice off', 'typed, voice on', 'said, voice on'];

/**
 * They ask something, Koe passes it on, and while his look-up is out they say one thing more; his reply to that look-up comes as soon as their line stands in the log. Koe's reply to a line takes
 * koeMs, and a spoken line of hers 1.2 s. he: his replies from the second request on, by the request; second: hers from their second line on; meanwhile: what else happens once that line is in the log.
 * @param {any} t @param {string} how @param {string} line
 * @param {{ he?: (request: any, n: number) => any, second?: any[], koeMs?: number, meanwhile?: (k: any) => unknown, koeWaits?: number }} [o] koeWaits: Koe's "Wait for the first words", in seconds
 */
async function talk(t, how, line, { he = () => sleep, second = [], koeMs = 2000, meanwhile = () => {}, koeWaits } = {}) {
  useClock(t);
  /** @type {any} */
  let k = null;
  const lines = async () => (await k.events(['msg.user', 'heard'])).length;
  /** When each of his requests went out. @type {number[]} */
  const out = [];
  k = await agentKit([[sleep]], {
    koe: { type: [passes(FIRST), ...second, sleep] }, agent: { secondMs: 1000 },
    voice: { mode: how.endsWith('off') ? 'off' : 'on', speechIn: ['m-hear'], hears: [FIRST, line], playMs: 1200 },
    hold: async (/** @type {any} */ c) => {
      if (c.model.providerId === 'model-koe') return pause(k.sent['model-koe'].length === 1 ? 2000 : koeMs);
      out.push(Date.now());
      if (out.length === 1) await soon(async () => (await lines()) === 2);
    },
  });
  if (koeWaits) {
    const { roles } = await readConfig(k.ws);
    await saveRoles(k.ws, { ...roles, 'koe-classic': { ...roles['koe-classic'], firstOutputSeconds: koeWaits } });
  }
  const scripted = k.llm.types().get('scripted');
  const run = scripted.run;
  let n = 0;
  scripted.run = (/** @type {any} */ c) => {
    if (c.model.providerId !== 'model-0') return run(c);
    const step = ++n === 1 ? LOOK : he(c.request, n);
    return run({ ...c, endpoint: { ...c.endpoint, id: `he-${n}`, tunables: { script: [step] } } });
  };
  const say = async (/** @type {string} */ text) => {
    if (how.startsWith('typed')) return k.agent.send(text);
    if (k.agent.state.name !== 'listening') k.agent.tap();
    await until(() => k.agent.state.name === 'listening', 60_000);
    await hear(k, 'where-eat');
  };
  await say(FIRST);
  await until(() => out.length === 1 && (k.agent.koe.waiting || !k.agent.koe.busy), 60_000);
  await say(line);
  await soon(async () => (await lines()) === 2);
  const at = Date.now();
  await meanwhile(k);
  await idleAtOnce(k, 1e6);
  return { k, after: out.slice(1).map((x) => x - at) };
}
/** ms, within the polls and pauses of the kit. @param {number} ms @param {number} wanted @param {string} [why] */
const about = (ms, wanted, why = '') => assert.ok(ms > wanted - 60 && ms < wanted + 60, `${why} ${ms} ms, not ${wanted}`);

// A small model answers a line of theirs that stands in its request with no word of Koe's after it, and Koe's question when it comes, whatever it has said (Gemini 3.5 Flash-Lite, 2026-12-27).
for (const how of WAYS) test(`"never mind" ${how}, while Kokoro looks up what they asked: Koe answers it, and he doesn't answer it once more`, async (t) => {
  const { k, after } = await talk(t, how, NEVER, {
    second: [calls(['speak', { text: 'Okay, never mind.' }])],
    he: (request) => {
      const texts = userTexts(request);
      const at = texts.findLastIndex((x) => x.includes(NEVER) && !x.startsWith('[Koe'));
      return at < 0 || texts.slice(at).some((x) => /^\[Koe said/.test(x)) ? sleep : calls(tells(how, 'Got it, never mind.'));
    },
  });
  assert.deepEqual([(await said(k)).slice(1), await told(k)], [[['koe', 'Okay, never mind.']], []]);
  about(after[0], 2000, 'at her first word, not once her voice is done:');
});

for (const how of WAYS) test(`a second question ${how}, while Kokoro looks up the first, which Koe passes on: his next request has it with her note, and he answers it once`, async (t) => {
  const { k, after } = await talk(t, how, MARKET, {
    second: [passes(MARKET)],
    he: (request, n) => (n === 2 || /^woke for: .*Koe asks.*market/m.test(request.tail) ? goesOn(tells(how, 'The market closes at two.')) : sleep),
  });
  assert.deepEqual(await told(k), ['The market closes at two.']);
  about(after[0], how.endsWith('off') ? 2000 : 3200, 'once her note is his, after her voice:');
});

// Whatever keeps her word from coming, he goes on: at once where none is to come (typed with voice off, annai asks her for it once more, 2 s), else 8 s from the line, her own model's wait with none set.
for (const [how, what, reply, wanted, o] of /** @type {[string, string, any, number, any][]} */ ([
  ['typed, voice off', 'she only waits, twice', goesOn(['wait', { seconds: 30 }]), 4000, {}],
  ['said, voice on', 'she only waits for him', goesOn(['wait', { seconds: 30 }]), 2000, {}],
  ['typed, voice off', 'she goes to sleep on it, twice', sleep, 4000, {}],
  ['said, voice on', 'she goes to sleep on it', sleep, 2000, {}],
  ['typed, voice off', 'her model fails', { error: 'auth', message: 'bad key' }, 2000, {}],
  ['said, voice on', 'her model fails', { error: 'auth', message: 'bad key' }, 2000, {}],
  ['typed, voice off', 'her model gives nothing back for 20 s, as they let it', calls(['speak', { text: 'Okay.' }]), 8000, { koeMs: 20_000, koeWaits: 30 }],
  ['said, voice on', 'her model gives nothing back for 20 s, as they let it', calls(['speak', { text: 'Okay.' }]), 8000, { koeMs: 20_000, koeWaits: 30 }],
])) test(`a line ${how}, and ${what}: Kokoro goes on ${wanted / 1000} s after it`, async (t) => {
  const { after } = await talk(t, how, NEVER, { second: [reply], ...o });
  about(after[0], wanted);
});

test('a reminder that comes while he waits for her word is in the same request, and a tap that cuts her "One moment." ends his wait with it', async (t) => {
  const { k, after } = await talk(t, 'typed, voice on', MARKET, { second: [passes(MARKET)], meanwhile: async (k) => {
    await pause(500);
    k.agent.kokoro.enqueue({ kind: 'trigger', text: 'a watch: rain', logged: false });
    await pause(2000); // her voice sounds from 2.0 s to 3.2 s
    assert.equal(k.voice.speaker.speaking, true);
    k.agent.tap();
  } });
  about(after[0], 2500);
  const woke = /^woke for: .*$/m.exec(k.sent['model-0'][1].tail)?.[0] ?? '';
  assert.match(woke, /a watch: rain/);
  assert.match(woke, /Koe asks.*market/);
});

test("nothing of theirs is unread: his next request goes out at once, though Koe is saying what he told", async (t) => {
  useClock(t);
  /** @type {{ who: string, at: number }[]} */
  const out = [];
  const k = await agentKit([[goesOn(tells('on', 'Open till ten.')), LOOK, LOOK, sleep]], {
    koe: { type: [passes(FIRST), calls(['speak', { text: "It's open till ten." }]), sleep] }, voice: { speechIn: ['m-hear'], playMs: 1200 }, agent: { secondMs: 1000 },
    hold: async (/** @type {any} */ c) => {
      out.push({ who: c.model.providerId === 'model-0' ? 'he' : 'koe', at: Date.now() });
      await pause(c.model.providerId === 'model-0' ? 300 : 500);
    },
  });
  k.agent.send(FIRST);
  await idleAtOnce(k, 1e6);
  const his = out.filter((x) => x.who === 'he').map((x) => x.at);
  assert.deepEqual(his.slice(1).map((x, i) => x - his[i]), [300, 300, 300]);
  assert.ok(out.some((x) => x.who === 'koe' && x.at >= his[1] && x.at <= his[2]), 'Koe was at his note meanwhile');
});

/** Whether a request holds her word after their line. @param {any} request @param {string} line */
const answeredIn = (request, line) => {
  const texts = userTexts(request);
  const at = texts.findLastIndex((x) => x.includes(line) && !x.startsWith('[Koe'));
  return at >= 0 && texts.slice(at).some((x) => /^\[Koe said/.test(x));
};

for (const how of WAYS) test(`"never mind" ${how}, which Koe passes on with no word of hers and answers in her next reply: his next request waits for that word`, async (t) => {
  const { k } = await talk(t, how, NEVER, { second: [goesOn(['tell_kokoro', { text: NEVER }]), calls(['speak', { text: 'Okay, never mind.' }])] });
  assert.equal(answeredIn(k.sent['model-0'][1], NEVER), true);
});

test('a spoken line she only waited on, which he has read, and then a note of his: none of his requests waits for her word to the note', async (t) => {
  const how = 'said, voice on';
  const { after } = await talk(t, how, 'ok', {
    second: [goesOn(['wait', { seconds: 30 }]), calls(['speak', { text: "It's open till ten." }])],
    he: (request, n) => (n === 2 ? goesOn(tells(how, 'Open till ten.')) : n < 5 ? LOOK : sleep),
  });
  assert.ok(after.length > 3, `${after.length} requests`);
  for (const x of after.slice(0, 4)) about(x, 2000, 'all four at her wait:'); // a later turn of his, woken by her answer, has its own start
});

/**
 * A talk with no line held back: when each of his requests went out. his: his replies' times, ms, in order (the last for the rest); hers: the same for Koe.
 * @param {any[]} he @param {any[]} koe @param {{ his: number[], hers: number[], playMs?: number, hears?: string[] }} o
 */
async function timed(he, koe, { his, hers, playMs = 1200, hears }) {
  /** @type {number[]} */
  const out = [];
  let n = 0;
  const k = await agentKit([he], {
    koe: { type: koe }, voice: { speechIn: ['m-hear'], playMs, ...(hears ? { hears } : {}) }, agent: { secondMs: 1000 },
    hold: async (/** @type {any} */ c) => {
      if (c.model.providerId !== 'model-0') return pause(hers[Math.min(n++, hers.length - 1)]);
      out.push(Date.now());
      await pause(his[Math.min(out.length, his.length) - 1]);
    },
  });
  return { k, out, apart: () => out.slice(1).map((x, i) => x - out[i]) };
}

test('the first question, which Koe passes on behind a sentence of 3 s: his first request has read it, so his next one waits for nothing', async (t) => {
  useClock(t);
  const { k, apart } = await timed([LOOK, LOOK, sleep], [passes(FIRST), sleep], { his: [300], hers: [500], playMs: 3000 });
  k.agent.send(FIRST);
  await idleAtOnce(k, 1e6);
  about(apart()[0], 300);
});

test('a line said aloud after she has told what he found, he still at work: his next request waits for her word to it', async (t) => {
  useClock(t);
  const { k } = await timed([goesOn(tells('on', 'Open till ten.'), ['list', { path: '/trip/' }]), LOOK, LOOK, sleep],
    [passes(FIRST), calls(['speak', { text: "It's open till ten." }]), calls(['speak', { text: 'Okay, never mind.' }]), sleep], { his: [500, 4500, 500], hers: [1000, 1000, 3000, 1000], hears: [NEVER] });
  k.agent.send(FIRST);
  await until(async () => (await said(k)).some(([, x]) => x === "It's open till ten."), 60_000);
  await pause(2000);
  if (k.agent.state.name !== 'listening') k.agent.tap();
  await until(() => k.agent.state.name === 'listening', 60_000);
  await hear(k, 'where-eat');
  await idleAtOnce(k, 1e6);
  const first = k.sent['model-0'].find((/** @type {any} */ r) => userTexts(r).some((x) => x.includes(NEVER)));
  assert.equal(answeredIn(first, NEVER), true);
});

test('a reminder that comes after her word to their line: his next request does not wait for another', async (t) => {
  useClock(t);
  const { k, apart } = await timed([LOOK, sleep], [passes(FIRST), goesOn(['speak', { text: 'Okay.' }]), sleep], { his: [10_000, 500], hers: [1000] });
  k.agent.send(FIRST);
  await pause(8000);
  k.agent.send('ok');
  await pause(2000);
  k.agent.wake({ kind: 'trigger', text: 'a watch: rain' });
  await idleAtOnce(k, 1e6);
  about(apart()[0], 10_000);
});

// What ends his turn ends that wait with it, and what they said meanwhile is not the stopped turn's.
for (const what of ['the Stop', "Undo's Stop of him alone", 'Start fresh', 'another conversation']) test(`${what} while he waits for her word: his turn is over at once`, async (t) => {
  let ms = Infinity;
  const { k } = await talk(t, 'typed, voice off', NEVER, { second: [sleep], koeMs: 5000, meanwhile: async (k) => {
    const other = await createTrip(k.ws, { title: 'Elsewhere' });
    await pause(500);
    assert.ok(k.agent.kokoro.turning, 'he waits');
    const at = Date.now();
    if (what === 'the Stop') k.agent.stop();
    else if (what === 'Start fresh') k.agent.startFresh();
    else if (what === 'another conversation') k.agent.open(other);
    else k.agent.stopKokoro();
    await until(() => !k.agent.kokoro.turning, 60_000);
    ms = Date.now() - at;
  } });
  assert.ok(ms < 100, `${ms} ms`);
  if (!what.includes('Stop')) return;
  const wakes = (await k.events(['wake'])).filter((/** @type {any} */ e) => e.data.half === 'kokoro').map((/** @type {any} */ e) => [e.data.meanwhile ?? false, ...e.data.reasons.map((/** @type {any} */ r) => r.text)]);
  assert.deepEqual(wakes, [[false, FIRST], [false, NEVER]], 'their line has a turn of its own, as what they send while he works does');
});

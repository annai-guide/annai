// What the user sends is in the log the moment it is sent (spec §6.1): a `msg.held` record, before any wait. Its own `msg.user`, written when a turn takes it, settles
// it, and the next page's open queues again what a page that died held and never wrote. A test is a kill: from it on the old page's store answers nothing, so
// what the next page finds is only what was written by then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, idleAtOnce, refusing, holdAtDoor } from './agent-kit.js';
import { liveKit, tone, soon } from './koe-live-kit.js';
import { Agent, lineOf } from '../../src/core/agent/loop.js';
import { Halves } from '../../src/core/agent/halves.js';
import { selfTools } from '../../src/core/agent/self-tools.js';
import { Transcript, STOP_LINE, linesOf } from '../../src/core/agent/transcript.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { ME, createTrip } from '../../src/core/scopes.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { isoInZone, dueWords } from '../../src/core/time.js';
import { lineKind } from '../../src/ui/line-kind.js';
import { handOver } from '../../src/ui/composer.js';
import { bringIn } from '../../src/ui/bring-in.js';
import { addLeft } from '../../src/ui/screens/import.js';
import { undoable, filesToRead } from '../../src/core/handover.js';
import { moveFile } from '../../src/core/waiting.js';
import { useClock } from './clock.js';

const KOE = { koe: { type: [{ text: '' }] } };
/** The set-ups: the one Agent, Halves with no Koe model (one Shiori, the default), and two halves. @type {Record<string, any>} */
const SETUPS = {
  'the one Agent': {}, 'one Shiori': { halves: true }, 'two halves, voice off': KOE, 'two halves, voice on': { ...KOE, voice: { mode: 'on', speechIn: ['m-hear'] } },
};
const [ONE, TWO, ALOUD] = ['one Shiori', 'two halves, voice off', 'two halves, voice on'];
const PHOTO = '/trip/files/p.webp';
const LONG = `Q2 ${'a long line, '.repeat(200)}?`;

/** The words of a request's parts. @param {any} p */
const textOf = (p) => (p.type === 'text' ? p.text : p.type === 'tool_result' ? String(p.content) : '');
/** What a request holds: its lines ("Q2"), and what she has said ("A2") or passed on. @param {any} request */
const holds = (request) => {
  const all = (/** @type {string} */ role) => request.messages.filter((/** @type {any} */ m) => m.role === role).flatMap((/** @type {any} */ m) => m.parts);
  const heard = all('user').map(textOf).join('\n');
  const calls = all('assistant').filter((/** @type {any} */ p) => p.type === 'tool_call').map((/** @type {any} */ p) => `${p.name} ${JSON.stringify(p.input)}`).join('\n');
  return { heard, lines: [...new Set(heard.match(/Q\d/g) ?? [])], notes: [...heard.matchAll(/<from_kokoro[^>]*>([\s\S]*?)<\/from_kokoro>/g)].flatMap((x) => x[1].match(/A\d/g) ?? []), calls, woke: /^woke for: (.*)$/m.exec(String(request.tail ?? ''))?.[1] ?? '' };
};
const S = { name: 'sleep', input: {} };
const speak = (/** @type {string} */ text) => ({ name: 'speak', input: { text } });

/**
 * A kit whose models are functions of what their request holds. Shiori (or Kokoro) says "A2" to each line "Q2" she has not answered; Koe passes each line on and says
 * Kokoro's notes. at.hang: which requests never answer; at.reply: another reply (calls, or an error) in place of those.
 * @param {string} setup @param {{ hang?: (half: string, holds: any) => boolean | Promise<unknown>, reply?: (half: string, holds: any) => any, kit?: any }} [o]
 */
async function kit(setup, { hang = () => false, reply = () => null, kit: more = {} } = {}) {
  const k = /** @type {any} */ (await agentKit([[{ text: '' }]], { ...SETUPS[setup], ...more }));
  k.setup = setup;
  k.at = { hang, reply };
  /** What each request of hers held, in order. @type {any[]} */
  k.asked = [];
  /** And Koe's. @type {any[]} */
  k.koeAsked = [];
  k.llm.types().get('scripted').run = async function* (/** @type {any} */ { model, request, signal }) {
    const half = model.providerId === 'model-koe' ? 'koe' : 'kokoro';
    const has = holds(request);
    (half === 'kokoro' ? k.asked : k.koeAsked).push(has);
    if (await k.at.hang(half, has)) await new Promise((_, no) => { signal?.addEventListener('abort', () => no(signal.reason), { once: true }); });
    const own = k.at.reply(half, has);
    if (own?.error) throw new ProviderError(own.error, 'Scripted failure.', own.status ? { status: own.status } : {});
    const news = has.lines.filter((q) => !has.calls.includes(half === 'koe' ? `ask ${q}` : `A${q[1]}`));
    const notes = has.notes.filter((a) => !has.calls.includes(a));
    const calls = own?.calls ?? (own ? [] : half === 'koe'
      ? [...(notes.length ? [speak(notes.join(' '))] : []), ...(news.length ? [speak('One moment.'), { name: 'tell_kokoro', input: { text: `ask ${news.join(' ask ')}` } }] : []), S]
      : [...(news.length ? [speak(news.map((q) => `A${q[1]}`).join(' '))] : []), S]);
    if (own?.text) yield { type: 'text', text: own.text };
    for (const c of calls) yield { type: 'tool_call', id: `c${k.asked.length}_${Math.random().toString(36).slice(2)}`, ...c };
    yield { type: 'usage', usage: { input: 1, output: 1 } };
    yield { type: 'stop', reason: calls.length ? 'tool' : 'end' };
  };
  await k.ws.write(k.trip, '/files/p.webp', new TextEncoder().encode('4032x3024'), { author: 'user', type: 'image/webp', meta: { width: 4032, height: 3024 } });
  return k;
}
/** A store that answers nothing any more: what a page that died can still do. */
const GONE = { tx: () => new Promise(() => {}) };
/**
 * The page dies and annai is opened again, in the same conversation: its plugins start only after the open, as in the app.
 * @param {any} k @param {{ setup?: string, open?: (agent: any) => Promise<unknown>, idle?: boolean }} [o]
 */
async function nextPage(k, { setup = k.setup, open = (agent) => agent.open(k.trip), idle = true } = {}) {
  const old = k.agent;
  old.leaving(true);
  for (const half of old.kokoro ? [old.kokoro, old.koe] : [old]) half.store = GONE;
  const llm = { ...k.llm };
  k.llm.call = () => new Promise(() => {});
  k.llm = llm;
  k.at.hang = () => false;
  k.at.reply = () => null;
  let started = () => {};
  llm.ready = new Promise((r) => { started = () => r(undefined); });
  const c = { store: k.store, ws: k.ws, llm, registry: k.registry, codec: k.codec, voice: k.voice, timeZone: () => 'UTC', secondMs: 10 };
  k.agent = setup === 'the one Agent' ? new Agent(c) : new Halves(c);
  k.agent.addLoopTools(selfTools(k.agent.kokoro ?? k.agent));
  k.notices = [];
  k.agent.on('notice', (/** @type {any} */ n) => k.notices.push(n));
  k.asked.length = 0;
  await open(k.agent);
  started();
  if (idle) await idleAtOnce(k, 1e6);
}
/** @param {any} k @param {string[]} types @param {string} [scope] @returns {Promise<any[]>} */
const eventsIn = (k, types, scope = k.trip) => k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(scope, { types }));
/** How often a line is in the chat, and how often it was answered there. @param {any} k @param {number} n @param {string} [scope] */
const counts = async (k, n, scope) => {
  const all = await eventsIn(k, ['msg.user', 'out.speak'], scope);
  const has = (/** @type {string} */ type, /** @type {string} */ word) => all.filter((e) => e.type === type && new RegExp(`${word}\\b`).test(e.data.text ?? (e.data.stored ? 'Q2' : ''))).length;
  return { written: has('msg.user', `Q${n}`), answered: has('out.speak', `A${n}`) };
};
const ONCE = { written: 1, answered: 1 };
/** The lines a conversation's log still holds for no turn, by their words. @param {any} k @param {string} [scope] */
const heldIn = async (k, scope = k.trip) => [...(await Transcript.load(k.store, scope)).heldLines.values()].flatMap((x) => (x ? [x.wake.text] : []));
/** Q1 sent and her request for it never answering, with two halves Koe's too, so what is sent next waits in memory. @param {string} setup @param {any} [o] */
const working = async (setup, o = {}) => {
  const k = await kit(setup, { hang: () => true, ...o });
  k.agent.send('Q1 Is Nepenthe open?');
  await until(() => k.requests.length > 0 || k.asked.length > 0 || k.agent.koe?.busy, 5000);
  await new Promise((r) => setTimeout(r, 200));
  return k;
};
const pause = (ms = 50) => new Promise((r) => { setTimeout(r, ms); });

for (const setup of Object.keys(SETUPS)) {
  test(`a line typed while she works is in the log at once, and the next page takes it up, once (${setup})`, async (t) => {
    useClock(t);
    const k = await working(setup);
    k.agent.send('Q2 And the museum?', { typed: true });
    await pause();
    assert.deepEqual(await counts(k, 2), { written: 0, answered: 0 }, 'no turn has it: not in the chat yet, as before');
    assert.deepEqual(await heldIn(k), ['Q2 And the museum?']);
    await nextPage(k);
    assert.deepEqual([await counts(k, 1), await counts(k, 2)], [ONCE, ONCE]);
    assert.deepEqual(await heldIn(k), []);
    // Every later page has nothing to do.
    await nextPage(k);
    assert.deepEqual([k.asked.length, await counts(k, 2)], [0, ONCE]);
  });
}

test('a line sent before the plugins have started, which waits in Halves\' route, is in the log at once', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    const k = await kit(setup, { kit: { ready: new Promise(() => {}) } });
    k.agent.send('Q2 And the museum?', { typed: true });
    await pause();
    assert.equal(k.asked.length, 0);
    assert.deepEqual(await heldIn(k), ['Q2 And the museum?'], setup);
    await nextPage(k);
    assert.deepEqual(await counts(k, 2), ONCE, setup);
  }
});

test('whatever they sent comes back whole: the next page writes what this one would have', async (t) => {
  useClock(t);
  const flight = { path: '/trip/files/flight.pdf', type: 'application/pdf', name: 'flight.pdf', new: true };
  /** @type {[string, string, any][]} */
  const roads = [
    ['typed', 'Q2 And the museum?', { typed: true }], ['long words, a blob of their own', LONG, { typed: true }], ['a tap that comes as words', 'Q2 Yes?', { chose: true }],
    ['"This was for Shiori"', 'Q2 And the museum?', { claim: 'h-1' }], ['a photo alone', '', { photos: [{ path: PHOTO }] }], ['words and a photo\'s part', 'Q2 This one?', { typed: true, photos: [{ path: PHOTO, region: [0, 0, 0.5, 0.5] }] }],
    ['a hand-over', 'Q2 And this?', { typed: true, handed: [flight], handover: 'h-2' }], ['files alone', '', { handed: [flight], handover: 'h-2' }],
  ];
  for (const setup of [ONE, TWO]) {
    for (const [what, words, o] of roads) {
      const line = async (/** @type {any} */ k) => {
        const e = (await eventsIn(k, ['msg.user'])).at(-1);
        const { wake: _w, line: id, split: _s, meanwhile: _m, ...rest } = e.data;
        assert.match(id, /^l-/);
        return { ...rest, refs: e.refs };
      };
      const free = await kit(setup);
      free.agent.send(words, o);
      await idleAtOnce(free);
      const k = await working(setup);
      k.agent.send(words, o);
      await pause();
      await nextPage(k);
      assert.equal((await eventsIn(k, ['msg.user'])).length, 2, `${setup}, ${what}: written once`);
      assert.deepEqual(await line(k), await line(free), `${setup}, ${what}`);
      if (o.handover) assert.ok((await eventsIn(k, ['wake'])).some((e) => e.data.half !== 'koe' && e.data.handover === 'h-2'), `${setup}, ${what}: her turn carries the hand-over, so its Undo covers what she does with it`);
      assert.deepEqual(await heldIn(k), []);
    }
  }
});

test('with nothing else owed no restart is told: the line is the turn; and what an open cut or the page left owed is told as before, beside it', async (t) => {
  useClock(t);
  const k = await kit(ONE, { kit: { ready: new Promise(() => {}) } });
  k.agent.send('Q2 And the museum?');
  await pause();
  await nextPage(k);
  assert.deepEqual((await eventsIn(k, ['wake'])).map((e) => e.data.reasons.map((/** @type {any} */ r) => r.kind)), [['user']]);
  assert.equal(k.asked[0].woke, 'the user wrote');
  const w = await working(ONE);
  w.agent.send('Q2 And the museum?');
  await pause();
  await nextPage(w);
  assert.deepEqual((await eventsIn(w, ['wake'])).map((e) => e.data.reasons.map((/** @type {any} */ r) => r.kind)), [['user'], ['restart', 'user']], 'one turn takes both, the restart\'s first');
  assert.deepEqual(w.asked.map((/** @type {any} */ x) => x.lines), [['Q1', 'Q2']], 'in one request');
});

test('each way a line is taken settles it: nothing is left for the next page', async (t) => {
  useClock(t);
  /** @type {[string, string, (k: any) => Promise<unknown>][]} */
  const ways = [
    ['it joins her turn', ONE, async (k) => {
      k.at.hang = () => pause(300).then(() => false);
      k.at.reply = (/** @type {string} */ _half, /** @type {any} */ has) => (has.calls ? null : { calls: [{ name: 'list', input: { path: '/trip/' } }] });
      k.agent.send('Q1 a?');
      await until(() => k.asked.length === 1);
      assert.ok(k.agent.kokoro.busy);
      k.agent.send('Q2 b?');
    }],
    ['typed into her question', ONE, async (k) => { asks(k); k.agent.send('Q1 a?'); await until(() => k.agent.kokoro.pendingId); k.agent.send('Q2 b?', { typed: true }); }],
    ['words and a photo into her question', ONE, async (k) => { asks(k); k.agent.send('Q1 a?'); await until(() => k.agent.kokoro.pendingId); k.agent.send('Q2 b?', { photos: [{ path: PHOTO }] }); }],
    ['a photo alone into her question', ONE, async (k) => { asks(k); k.agent.send('Q1 a?'); await until(() => k.agent.kokoro.pendingId); k.agent.send('', { photos: [{ path: PHOTO }] }); }],
    ['a tap that came before her question is its answer', ONE, async (k) => { asks(k); k.at.hang = () => pause(300).then(() => false); k.agent.send('Q1 a?'); await until(() => k.asked.length === 1); k.agent.send('Yes', { chose: true }); }],
    ["typed into Koe's wait", ALOUD, async (k) => { waits(k); k.agent.send('Q1 a?'); await until(() => k.agent.koe.waiting); k.agent.send('Q2 b?'); }],
    ["typed into annai's card", ONE, async (k) => {
      const said = k.agent.kokoro.confirm({ id: 'c1', wake: 'w-1' }, { question: 'Open Kyoto?', options: ['Open', 'Not now'] });
      await until(() => k.agent.kokoro.cardWaits);
      k.agent.send('Q2 b?');
      await said;
    }],
    ['stopped while she gathers', ONE, async (k) => { k.agent.typing(true); k.agent.send('Q2 b?'); await pause(20); assert.equal(k.asked.length, 0); k.agent.stop(); k.agent.typing(false); }],
    ['Start fresh drops what waits', ONE, async (k) => { k.at.hang = () => true; k.agent.send('Q1 a?'); await until(() => k.asked.length === 1); k.agent.send('Q2 b?'); await pause(); k.at.hang = () => false; await k.agent.startFresh(); }],
    ['another conversation opens', ONE, async (k) => { k.at.hang = () => true; k.agent.send('Q1 a?'); await until(() => k.asked.length === 1); k.agent.send('Q2 b?'); await pause(); await k.agent.open(k.other); }],
    ['Koe busy, then free', TWO, async (k) => { k.at.hang = () => pause(300).then(() => false); k.agent.send('Q1 a?'); await pause(100); k.agent.send('Q2 b?'); }],
  ];
  for (const [what, setup, way] of ways) {
    const k = await kit(setup);
    k.other = await createTrip(k.ws, { title: 'Kyoto' });
    await way(k);
    await idleAtOnce(k, 1e6);
    const own = await eventsIn(k, ['msg.held', 'msg.user']);
    assert.ok(own.some((e) => e.type === 'msg.held'), `${what}: held`);
    assert.deepEqual(await heldIn(k), [], what);
    // One msg.user for each line held, but words with a photo typed into her question, whose photo follows as a line of its own.
    assert.equal(own.filter((e) => e.type === 'msg.user').length, new Set(own.filter((e) => e.type === 'msg.held').map((e) => e.data.line)).size, what);
  }
});
/** Her first reply asks a question. @param {any} k */
function asks(k) {
  k.at.reply = (/** @type {string} */ half, /** @type {any} */ has) => (half === 'kokoro' && !has.calls.includes('ask ') ? { calls: [{ name: 'ask', input: { question: 'Which?', options: ['Yes', 'No'] } }] } : null);
}
/** Koe passes the first line on and waits for Kokoro, who never answers it. @param {any} k */
function waits(k) {
  k.at.reply = (/** @type {string} */ half, /** @type {any} */ has) => (half === 'koe' && !has.calls.includes('wait ') ? { calls: [speak('One moment.'), { name: 'tell_kokoro', input: { text: 'ask Q1' } }, { name: 'wait', input: { seconds: 30 } }] } : null);
  k.at.hang = (/** @type {string} */ half, /** @type {any} */ has) => half === 'kokoro' && !has.lines.includes('Q2');
}

test('a line for a conversation no longer open is held and written there, and a page that died before it was written leaves it to that one\'s next open', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
  k.agent.send('Q2 And there?', { scope: kyoto });
  await idleAtOnce(k);
  assert.deepEqual([await counts(k, 2, kyoto), await heldIn(k, kyoto)], [{ written: 1, answered: 0 }, []]);
  const w = await kit(ONE, { kit: { ready: new Promise(() => {}) } });
  const there = await createTrip(w.ws, { title: 'Kyoto' });
  w.agent.send('Q2 And there?', { scope: there });
  await pause();
  await nextPage(w);
  assert.deepEqual([await counts(w, 2), await heldIn(w, there)], [{ written: 0, answered: 0 }, ['Q2 And there?']], 'not in the one that opened');
  await w.agent.open(there);
  await idleAtOnce(w, 1e6);
  assert.deepEqual([await counts(w, 2, there), await heldIn(w, there)], [ONCE, []]);
});

test('a held copy that lands after its line (a line for another conversation is written outside the writes\' turn) is settled all the same', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
  // A write of hers is slow: what comes after it in the writes' turn waits, the held copy with it.
  let first = true;
  const door = holdAtDoor(k, (_stores, mode) => mode === 'readwrite' && first && !(first = false));
  k.agent.kokoro.log({ type: 'state', actor: 'system', data: { voice: 'on' } });
  k.agent.send('Q2 And there?', { scope: kyoto });
  while (!(await eventsIn(k, ['msg.user'], kyoto)).length) await pause(5);
  door.open();
  await pause();
  assert.deepEqual((await eventsIn(k, ['msg.user', 'msg.held'], kyoto)).map((e) => e.type), ['msg.user', 'msg.held'], 'in that order');
  assert.deepEqual(await heldIn(k, kyoto), []);
});

test('the page that holds a line keeps it to itself: opening its conversation again, twice in a row or by way of another, sends it once', async (t) => {
  useClock(t);
  const k = await working(ONE);
  k.agent.send('Q2 And the museum?');
  await pause();
  k.at.hang = () => false;
  await k.agent.open(k.trip);
  await idleAtOnce(k, 1e6);
  assert.deepEqual([await counts(k, 1), await counts(k, 2)], [ONCE, ONCE], 'the page that holds it');
  // The last with the box typed in again: her turn waits for them, and the line in her queue.
  for (const again of [(/** @type {any} */ x) => [x.agent.open(x.trip)], (/** @type {any} */ x) => [x.agent.open(x.there), x.agent.open(x.trip)], null]) {
    const w = await working(ONE);
    w.there = await createTrip(w.ws, { title: 'Kyoto' });
    w.agent.send('Q2 And the museum?');
    await pause();
    await nextPage(w, { idle: false, open: (a) => { a.typing(!again); return a.open(w.trip); } });
    if (!again) await pause(20); // less than typing counts for
    await Promise.all(again?.(w) ?? []);
    await w.agent.open(w.trip);
    w.agent.typing(false);
    await idleAtOnce(w, 1e6);
    assert.deepEqual([await counts(w, 1), await counts(w, 2)], [ONCE, ONCE], 'the next page');
  }
});

test('a line that waits as annai starts, its conversation left and opened again meanwhile, is sent once', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    let started = () => {};
    const k = await kit(setup, { kit: { ready: new Promise((r) => { started = () => r(undefined); }) } });
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    k.agent.send('Q2 And the museum?', { typed: true });
    await pause();
    await k.agent.open(kyoto);
    await k.agent.open(k.trip);
    await pause();
    started();
    await idleAtOnce(k, 1e6);
    assert.deepEqual(await counts(k, 2), ONCE, setup);
  }
});

test("with Koe · Live a line is held as it is sent, and settled once the live voice has written it: the next page sends nothing again", async (t) => {
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.2) }]);
  t.after(() => k.done());
  await k.voice.unlock();
  k.agent.send('Q2 And the museum?');
  await soon(async () => (await eventsIn(k, ['out.speak'])).length === 1, 5000);
  const written = await eventsIn(k, ['msg.held', 'msg.user']);
  assert.deepEqual(written.map((e) => [e.type, e.data.text ?? null]), [['msg.held', 'Q2 And the museum?'], ['msg.user', 'Q2 And the museum?']]);
  assert.equal(written[1].data.line, written[0].data.line);
  assert.deepEqual(await heldIn(k), []);
  // One typed while a session still opens waits for it, and is in the log all the same.
  await soon(async () => k.agent.live.state === 'open' && !k.agent.busy, 5000);
  k.agent.live.close('away');
  let open = () => {};
  k.agent.koe.opening = new Promise((r) => { open = () => r(undefined); });
  k.agent.send('Q3 And lunch?');
  await soon(async () => (await heldIn(k)).length === 1, 5000);
  assert.equal((await counts(k, 3)).written, 0);
  open();
  await soon(async () => (await counts(k, 3)).written === 1 && !(await heldIn(k)).length, 5000);
  await idleAtOnce(k, 1e6);
  k.agent.hush('away');
  const next = new Halves({ store: k.store, ws: k.ws, llm: k.llm, registry: k.registry, codec: k.codec, timeZone: () => 'UTC', secondMs: 10 });
  next.addLoopTools(selfTools(next.kokoro));
  await next.open(k.trip);
  await idleAtOnce({ agent: next }, 1e6);
  assert.deepEqual([(await counts(k, 2)).written, (await counts(k, 3)).written], [1, 1], 'the next page sends nothing again');
});

test('a phone that refuses the held copy: the line goes on as it did, with no card; one that refuses the line itself gives the words back, and no later page sends them', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    const k = await kit(setup);
    const store = refusing(k);
    store.full((/** @type {any} */ ev) => ev.type === 'msg.held');
    k.agent.send('Q2 And the museum?', { typed: true });
    await idleAtOnce(k);
    assert.deepEqual([await counts(k, 2), store.back, k.notices, store.tried.length], [ONCE, [], [], 1], setup);
    const w = await kit(setup);
    const full = refusing(w);
    full.full('lines');
    w.agent.send('Q2 And the museum?', { typed: true });
    await idleAtOnce(w);
    assert.deepEqual(full.back.map((x) => x.words), ['Q2 And the museum?'], `${setup}: back in the box, once`);
    assert.deepEqual(await heldIn(w), [], `${setup}: theirs to send again`);
    full.full(null);
    w.agent.send('Q2 And the museum?', { typed: true });
    await idleAtOnce(w);
    await nextPage(w);
    assert.deepEqual([await counts(w, 2), w.asked.length], [ONCE, 0], setup);
  }
});

test('a line for another conversation, given back: its held copy is let go in the one it was sent for', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
  const store = refusing(k);
  store.full('lines');
  k.agent.send('Q2 And there?', { typed: true, scope: kyoto });
  await idleAtOnce(k);
  assert.deepEqual(store.back.map((x) => x.words), ['Q2 And there?']);
  assert.deepEqual([(await eventsIn(k, ['msg.held'], kyoto)).length, (await eventsIn(k, ['msg.held'])).length, await heldIn(k, kyoto)], [2, 0, []]);
});

test('a tap or a photo whose line the phone refused is gone with the card, as before: no later page sends it, and one sent again by hand goes once (typed-now review, Z10)', async (t) => {
  useClock(t);
  /** @type {[string, string, any][]} */
  const roads = [['a tap', 'Q2 Yes?', { chose: true }], ['a photo alone', '', { photos: [{ path: PHOTO }] }]];
  for (const [what, words, o] of roads) {
    const k = await kit(ONE);
    const store = refusing(k);
    store.full('lines');
    k.agent.send(words, o);
    await idleAtOnce(k);
    assert.deepEqual([(await eventsIn(k, ['msg.user'])).length, store.back, k.notices.length, await heldIn(k)], [0, [], 1, []], `${what}: told, and let go`);
    store.full(null);
    k.agent.send(words, o);
    await idleAtOnce(k);
    await nextPage(k);
    assert.deepEqual([(await eventsIn(k, ['msg.user'])).length, k.asked.length], [1, 0], `${what}: once`);
  }
});

test('a tap dropped with the card for a conversation that is not open, and a queued one her question took as its answer, are let go too', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
  const store = refusing(k);
  store.full('lines');
  k.agent.send('Q2 Yes?', { chose: true, scope: kyoto });
  await idleAtOnce(k);
  assert.deepEqual([(await eventsIn(k, ['msg.held'], kyoto)).length, await heldIn(k, kyoto), k.notices.length], [2, [], 1], 'kept for another conversation');
  const w = await kit(ONE);
  asks(w);
  const full = refusing(w);
  full.full((/** @type {any} */ ev) => ev.type === 'msg.user' && Boolean(ev.data.answer));
  // Her question is up, its wait not yet: the tap goes to his agent itself, as Halves.send gets there only later, when the wait is up.
  w.agent.on('event', (/** @type {any} */ e) => {
    const at = w.agent.kokoro.target ?? ME;
    if (e.type === 'out.ask') w.agent.kokoro.send('Yes', { chose: true, ...w.agent.kokoro.holdLine(lineOf('Yes', { chose: true }), at) });
  });
  w.agent.send('Q1 a?');
  await idleAtOnce(w, 1e6);
  assert.equal(full.tried.length, 1, 'the tap was her question\'s answer');
  assert.deepEqual(await heldIn(w), []);
  full.full(null);
  await nextPage(w);
  assert.equal((await eventsIn(w, ['msg.user'])).filter((e) => e.data.chose).length, 0);
});

test('a line still queued behind a turn the phone stopped keeps its held copy, for the page that opens if it dies first', async (t) => {
  useClock(t);
  const k = await kit('the one Agent', { kit: { agent: { secondMs: 100_000 } } });
  const store = refusing(k);
  let refused = false;
  store.full((/** @type {any} */ ev) => {
    if (ev.type !== 'wake' || refused) return false;
    refused = true;
    k.agent.typing(true); // the next turn waits for them
    k.agent.send('Q3 And lunch?', { chose: true });
    return true;
  });
  k.agent.send('Q2 Yes?', { chose: true });
  await until(() => refused);
  await pause();
  assert.deepEqual(await heldIn(k), ['Q3 And lunch?']);
  await nextPage(k);
  assert.deepEqual([(await counts(k, 2)).written, await counts(k, 3)], [0, ONCE]);
});

test('what comes in the instant between her reply\'s record and its taking leaves that reply in her next request, and her transcript is what the log reads as', async (t) => {
  useClock(t);
  /** @type {[string, (half: any) => unknown][]} */
  const comes = [
    ['a line of theirs', (half) => half.send('Q2 And the museum?')],
    ['a reminder, held as it comes due', (half) => half.wake({ kind: 'trigger', text: 'Your watch fired.', fallbacks: [{ watch: 'w1', text: 'Leave by 14:10' }] })],
    ['a reminder annai shows by itself', (half) => half.remind([{ watch: 'w1', text: 'Leave by 14:10' }])],
  ];
  for (const [setup, [what, come]] of [ONE, TWO].flatMap((s) => comes.map((c) => /** @type {const} */ ([s, c])))) {
    const k = await kit(setup);
    const real = k.store.tx.bind(k.store);
    let sent = false;
    k.store.tx = (/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => {
      let hers = false;
      return real(stores, mode, (/** @type {any} */ x) => fn({ ...x, appendEvent: (/** @type {string} */ scope, /** @type {any} */ ev) => { hers ||= ev.type === 'model.turn' && ev.data.tag === 'conversation'; return x.appendEvent(scope, ev); } })).then((/** @type {any} */ r) => {
        if (hers && !sent) {
          sent = true;
          come(k.agent.kokoro);
        }
        return r;
      });
    };
    k.agent.send('Q1 Is Nepenthe open?');
    await idleAtOnce(k, 1e6);
    assert.ok(sent);
    assert.deepEqual([await counts(k, 1), (await counts(k, 2)).answered], [ONCE, what === 'a line of theirs' ? 1 : 0], `${setup}, ${what}`);
    const half = k.agent.kokoro;
    assert.deepEqual(half.transcript.messages, (await Transcript.load(k.store, k.trip, { half: half.transcript.half })).messages, `${setup}, ${what}`);
    // Her next request says what she said: she doesn't say it again.
    k.agent.send('Q3 And lunch?');
    await idleAtOnce(k, 1e6);
    assert.deepEqual([await counts(k, 1), await counts(k, 3)], [ONCE, ONCE], `${setup}, ${what}`);
    assert.deepEqual(half.transcript.messages, (await Transcript.load(k.store, k.trip, { half: half.transcript.half })).messages, `${setup}, ${what}: the next one too`);
  }
});

test('a line her requests never change for: with no page dying they are what they were, and the conversation shows the same lines in the same order', async (t) => {
  useClock(t);
  // Joined mid-turn: after her reply's result, and labelled as before.
  const k = await kit(ONE, { hang: () => pause(300).then(() => false), reply: (_half, has) => (has.calls ? null : { calls: [{ name: 'list', input: { path: '/trip/' } }] }) });
  k.agent.send('Q1 a?');
  await until(() => k.asked.length === 1);
  k.agent.send('Q2 b?');
  await idleAtOnce(k, 1e6);
  const user = k.agent.kokoro.transcript.messages.filter((/** @type {any} */ m) => m.role === 'user').map((/** @type {any} */ m) => m.parts.map((/** @type {any} */ p) => (p.type === 'text' ? p.text : p.type)));
  assert.deepEqual(user, [['Q1 a?'], ['tool_result', '[meanwhile, the user wrote] Q2 b?'], ['tool_result', 'tool_result']]);
  assert.deepEqual((await eventsIn(k, ['msg.user', 'tool.call', 'out.speak'])).map((e) => e.data.text ?? e.data.name), ['Q1 a?', 'list', 'Q2 b?', 'speak', 'A1 A2', 'sleep']);
});

// How a turn ends without a reply that read the line: whatever ended it, it settles what the turn had taken, never a line written since, which is Kokoro's still to
// answer (with two halves Koe writes it while she works). Not a rule for each ending: the record says how far the turn had taken the log (`to`).
const LIST = { calls: [{ name: 'list', input: { path: '/trip/' } }] };
/** Kokoro works on Q1 until Q2 is in the log, Koe having written it; then her turn ends as `reply` has it, and Q2's own turn never answers. @param {any} o */
const endedWith = async ({ reply, kit: more = {}, before = async () => {}, at = 1, start = (/** @type {any} */ k) => k.agent.send('Q1 a?') }) => {
  /** @type {() => void} */
  let go = () => {};
  const typed = new Promise((r) => { go = () => r(false); });
  const k = await kit(TWO, { kit: more, reply, hang: (half, has) => (half === 'koe' ? false : has.lines.includes('Q2') ? true : k.asked.length === at ? typed : false) });
  await before(k);
  await start(k);
  await until(() => k.asked.length === at && !k.agent.koe.busy, 5000);
  k.agent.send('Q2 And the museum?');
  while (!(await counts(k, 2)).written) await pause(5);
  await until(() => !k.agent.koe.busy, 5000);
  go();
  while (!(await eventsIn(k, ['error'])).some((e) => e.data.half === 'kokoro')) await pause(5);
  await pause();
  return k;
};
/** @type {[string, any][]} */
const ENDINGS = [
  ['every model failing', { reply: (/** @type {string} */ half) => (half === 'kokoro' ? { error: 'network' } : null) }],
  ['stuck', { at: 3, reply: (/** @type {string} */ half) => (half === 'kokoro' ? LIST : null) }],
  ['silent', { at: 2, reply: (/** @type {string} */ half) => (half === 'kokoro' ? { text: 'My own notes.' } : null) }],
  ['compaction', {
    reply: (/** @type {string} */ half, /** @type {any} */ has) => (half === 'kokoro' && has.lines.includes('Q1') ? { error: 'context', status: 413 } : null),
    before: async (/** @type {any} */ k) => {
      for (const n of [3, 4]) { k.at.reply = () => null; k.asked.length = 0; const hang = k.at.hang; k.at.hang = () => false; k.agent.send(`Q${n} a?`); await idleAtOnce(k, 1e6); k.at.hang = hang; }
      k.asked.length = 0;
      k.at.reply = (/** @type {string} */ half, /** @type {any} */ has) => (half === 'kokoro' && has.lines.includes('Q1') ? { error: 'context', status: 413 } : null);
      const call = (k.works = k.llm.call);
      k.llm.call = (/** @type {any} */ c) => (c.record?.tag === 'compaction' ? Promise.reject(new ProviderError('server', 'Scripted failure.')) : call(c));
    },
  }],
];
for (const [kind, o] of ENDINGS) {
  test(`two halves: a line typed during the last request of a turn that ends without reading it stays hers: ${kind}`, async (t) => {
    useClock(t);
    const k = await endedWith(o);
    assert.deepEqual((await eventsIn(k, ['error'])).filter((e) => e.data.half === 'kokoro').map((e) => e.data.kind), [kind === 'every model failing' ? 'model' : kind]);
    if (k.works) k.llm.call = k.works;
    await nextPage(k);
    assert.deepEqual(await counts(k, 2), ONCE);
    await nextPage(k);
    assert.equal(k.asked.length, 0, 'once');
  });
}

test("two halves: a line typed during a turn annai started stays hers when another conversation opens and that turn is let go: answered on coming back, once, as one Shiori's is", async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    const k = await kit(setup, { hang: (half) => half === 'kokoro' });
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    k.agent.wake({ kind: 'live', text: 'GPS is on: they are near Bixby Bridge' });
    await until(() => k.asked.length === 1);
    k.agent.send('Q2 And the museum?');
    await pause(300);
    await k.agent.open(kyoto);
    await pause();
    assert.deepEqual((await eventsIn(k, ['error'])).map((e) => e.data.kind), ['left'], `${setup}: annai's own turn is let go`);
    k.at.hang = () => false;
    await k.agent.open(k.trip);
    await idleAtOnce(k, 1e6);
    assert.deepEqual(await counts(k, 2), ONCE, setup);
    const asked = k.asked.length;
    await k.agent.open(kyoto);
    await k.agent.open(k.trip);
    await idleAtOnce(k, 1e6);
    assert.equal(k.asked.length, asked, `${setup}: once`);
  }
});

/**
 * Koe's line lands before Kokoro's first request is made, so that request holds it, and the turn fails; annai is closed before the line's own turn. write: sets
 * where in Kokoro's setting up it lands. Then the next page.
 * @param {any} t @param {string} setup @param {(k: any, send: () => Promise<void>) => void} write
 */
const lineAsSheSetsUp = async (t, setup, write) => {
  let failed = false;
  let sent = false;
  const k = await kit(setup, { reply: (half) => (half === 'kokoro' ? { error: 'network' } : null), hang: (half) => half === 'kokoro' && failed });
  k.agent.on('event', (/** @type {any} */ e) => { failed ||= e.type === 'error' && e.data.half === 'kokoro'; });
  write(k, async () => {
    if (sent) return;
    sent = true;
    k.agent.send('Q2 And the museum?');
    while (!(await counts(k, 2)).written) await pause(5);
    await pause();
  });
  k.agent.send('Q1 a?');
  await until(() => failed && k.asked.length > 1, 60000);
  assert.ok(k.asked[0].lines.includes('Q2'), `${setup}: her failed request held it`);
  const [[kind, to]] = await takenBy(k);
  assert.equal(kind, 'model');
  assert.ok(to >= await seqOf(k, 1) && to < await seqOf(k, 2), `${setup}: her turn had taken Q1, not Q2: ${to}`);
  await nextPage(k);
  assert.deepEqual(await counts(k, 2), ONCE, setup);
  await nextPage(k);
  assert.equal(k.asked.length, 0, `${setup}: once`);
  return k;
};

test("two halves: a line typed as Kokoro's turn sets up, after its first record, stays hers when that turn fails: answered on the next page, once", async (t) => {
  useClock(t);
  for (const setup of [TWO, ALOUD]) {
    await lineAsSheSetsUp(t, setup, (k, send) => {
      const ko = k.agent.kokoro;
      const settings = ko.settings.bind(ko);
      ko.settings = async () => {
        // The settings and the snapshot are read after her turn's first record: a phone takes its time.
        if (ko.turning && (await eventsIn(k, ['wake'])).some((e) => e.data.half === 'kokoro')) await send();
        return settings();
      };
    });
  }
});

test("two halves: a line written between her turn's taking and its first record stays hers too", async (t) => {
  useClock(t);
  const open = Transcript.prototype.open;
  t.after(() => { Transcript.prototype.open = open; });
  let written = false;
  const k = await lineAsSheSetsUp(t, TWO, (k) => {
    const ko = k.agent.kokoro;
    // Her turn has taken Q1 and gives its open calls results, in the writes' turn: a write of Koe's asked for now is next, ahead of her first record.
    Transcript.prototype.open = function () {
      if (this === ko.transcript && ko.turning && !written) {
        written = true;
        void k.agent.koe.logUser('Q2 And the museum?', []);
      }
      return open.call(this);
    };
  });
  const first = (await eventsIn(k, ['wake'])).find((e) => e.data.half === 'kokoro');
  assert.ok(await seqOf(k, 2) < first.seq, 'it was written before her first record');
});

test('two halves: her error counts the line that joined her turn, not one written after it that the failed request never had', async (t) => {
  useClock(t);
  let failed = false;
  let sent = false;
  /** @type {() => void} */
  let go = () => {};
  const typed = new Promise((r) => { go = () => r(false); });
  const k = await kit(TWO, {
    reply: (half, has) => (half !== 'kokoro' ? null : has.lines.includes('Q2') ? { error: 'network' } : LIST),
    // Her first request waits for Q2, which then joins her turn. The request that holds Q2 waits for Q3, and fails. Q3's own turn never answers.
    hang: async (half, has) => {
      if (half !== 'kokoro') return false;
      if (failed) return true;
      if (!has.lines.includes('Q2')) return typed;
      if (!sent) {
        sent = true;
        k.agent.send('Q3 And the zoo?');
        while (!(await counts(k, 3)).written) await pause(5);
        await pause();
      }
      return false;
    },
  });
  k.agent.on('event', (/** @type {any} */ e) => { failed ||= e.type === 'error' && e.data.half === 'kokoro'; });
  k.agent.send('Q1 a?');
  await until(() => k.asked.length === 1 && !k.agent.koe.busy, 5000);
  k.agent.send('Q2 And the museum?');
  while (!(await counts(k, 2)).written) await pause(5);
  await until(() => !k.agent.koe.busy, 5000);
  go();
  await until(() => failed && k.asked.some((/** @type {any} */ x) => x.lines.includes('Q3')), 60000);
  const [[kind, to]] = await takenBy(k);
  assert.equal(kind, 'model');
  assert.ok(to >= await seqOf(k, 2) && to < await seqOf(k, 3), `her turn had taken Q2, not Q3: ${to}`);
  await nextPage(k);
  assert.deepEqual(await counts(k, 3), ONCE);
  await nextPage(k);
  assert.equal(k.asked.length, 0, 'once');
});

test("two halves: a restart's turn that fails counts what the log held as it took it, so a line typed meanwhile still has its turn", async (t) => {
  useClock(t);
  const k = await kit(TWO, { hang: (half) => half === 'kokoro' });
  k.agent.send('Q1 a?');
  await until(() => k.asked.length === 1 && !k.agent.koe.busy, 5000);
  let failed = false;
  let sent = false;
  await nextPage(k, {
    idle: false,
    open: async (a) => {
      k.at.reply = (/** @type {string} */ half) => (half === 'kokoro' ? { error: 'network' } : null);
      k.at.hang = async (/** @type {string} */ half) => {
        if (half !== 'kokoro') return false;
        if (failed) return true;
        if (!sent) {
          sent = true;
          a.send('Q2 And the museum?');
          while (!(await counts(k, 2)).written) await pause(5);
          await pause();
        }
        return false;
      };
      a.on('event', (/** @type {any} */ e) => { failed ||= e.type === 'error' && e.data.half === 'kokoro'; });
      await a.open(k.trip);
    },
  });
  await until(() => failed && k.asked.length > 1, 60000);
  const [[kind, to]] = await takenBy(k);
  assert.equal(kind, 'model');
  assert.ok(to >= await seqOf(k, 1) && to < await seqOf(k, 2), `the restart's turn had taken Q1, not Q2: ${to}`);
  await nextPage(k);
  assert.deepEqual(await counts(k, 2), ONCE);
  await nextPage(k);
  assert.equal(k.asked.length, 0, 'once');
});

test('two halves: a line Koe passes on while she works on the one before, annai closed, her turn after the restart fails: one failure, and the next page asks nothing', async (t) => {
  useClock(t);
  for (const setup of [TWO, ALOUD]) {
    const k = await kit(setup, { hang: (half) => half === 'kokoro' });
    k.agent.send('Q1 a?');
    await until(() => k.asked.length === 1 && !k.agent.koe.busy, 5000);
    k.agent.send('Q2 And the museum?');
    while (!(await counts(k, 2)).written) await pause(5);
    await until(() => !k.agent.koe.busy, 5000);
    await pause(100);
    await nextPage(k, { open: (a) => { k.at.reply = (/** @type {string} */ half) => (half === 'kokoro' ? { error: 'network' } : null); return a.open(k.trip); } });
    assert.ok(k.asked.length, `${setup}: the restart's turn ran and failed`);
    await nextPage(k);
    assert.equal(k.asked.length, 0, `${setup}: a failed turn is over`);
  }
});

test("two halves: a line typed while a held photo's line is being written, her turn then failing and annai closed: the next page answers both, once", async (t) => {
  useClock(t);
  const k = await working(TWO);
  k.agent.send('Q2 This one?', { typed: true, photos: [{ path: PHOTO }] });
  await pause();
  let sent = false;
  let failed = false;
  const read = k.ws.read.bind(k.ws);
  // The next page writes the held line once its photo's copy is made; Koe writes Q3 meanwhile, ahead of it.
  k.ws.read = async (/** @type {any[]} */ ...a) => {
    if (!sent && String(a[1]).endsWith('p.webp') && k.agent.kokoro.turning) {
      sent = true;
      k.agent.send('Q3 And the zoo?', { typed: true });
      while (!(await counts(k, 3)).written || k.agent.koe.busy) await pause(5);
      await pause();
    }
    return read(...a);
  };
  await nextPage(k, {
    idle: false,
    open: async (a) => {
      k.at.reply = (/** @type {string} */ half) => (half === 'kokoro' ? { error: 'network' } : null);
      k.at.hang = () => failed;
      a.on('event', (/** @type {any} */ e) => { failed ||= e.type === 'error' && e.data.half === 'kokoro'; });
      await a.open(k.trip);
    },
  });
  await until(() => failed, 60000);
  await pause(200);
  assert.ok(await seqOf(k, 3) < await seqOf(k, 2), 'Koe wrote Q3 before her turn wrote the photo\'s line');
  await nextPage(k);
  assert.deepEqual([await counts(k, 2), await counts(k, 3)], [ONCE, ONCE]);
  const asked = k.asked.length;
  await nextPage(k);
  assert.deepEqual([asked > 0, k.asked.length], [true, 0], 'once');
});

test('how far a turn had read is each conversation\'s own: an error written in one just opened, with no turn of hers there yet, says none, and settles as before', async (t) => {
  useClock(t);
  const k = await kit(TWO);
  const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
  k.agent.send('Q1 a?');
  await idleAtOnce(k);
  await k.agent.open(kyoto);
  const e = await k.agent.kokoro.log({ type: 'error', actor: 'system', data: { kind: 'budget', wake: 'w-9', message: 'x', quiet: true } });
  assert.equal('to' in e.data, false);
});

test("Koe asks once more about what she has told her, and a line typed to Koe comes in the same moment: the note owes nothing, the line is hers (typed-now review, Z4)", async (t) => {
  useClock(t);
  const k = await kit(TWO);
  k.agent.send('Q1 a?');
  await idleAtOnce(k);
  const had = (await eventsIn(k, ['note'])).length;
  await Promise.all([
    k.agent.channel.send('koe', 'ask Q1', 'append', 'tool'),
    k.agent.koe.log({ type: 'msg.user', actor: 'user', data: { wake: 'w-8', split: true }, texts: [['text', 'Q2 And the museum?']] }),
  ]);
  await idleAtOnce(k, 1e6);
  const note = (await eventsIn(k, ['note']))[had];
  const line = (await eventsIn(k, ['msg.user'])).at(-1);
  assert.ok(note.seq < line.seq, 'the note, then the line');
  assert.deepEqual(await eventsIn(k, ['error']), [], 'no record of the note');
  const read = async (/** @type {number} */ before) => (await Transcript.load(k.store, k.trip, { half: 'kokoro', before })).unanswered;
  assert.deepEqual([await read(line.seq), await read(line.seq + 1)], [false, true], 'the note alone; then the line');
});

test('a limit settles the line its turn had taken: the card is its end, and no later open takes the line up or shows the card again', async (t) => {
  useClock(t);
  /** @type {[string, any, any][]} */
  const limits = [
    // The line joins at the step's end, and the limit comes before the next request.
    ['steps a wake', { stepsPerWake: 1 }, { reply: (/** @type {string} */ half) => (half === 'kokoro' ? LIST : null) }],
    // Spent by the first line's turn: the second one's turn makes no request at all.
    ['spend a day', { spendPerDay: 0.000001 }, {}],
  ];
  for (const setup of [ONE, TWO]) {
    for (const [what, budgets, o] of limits) {
      const k = await kit(setup, { ...o, hang: () => pause(300).then(() => false) });
      await updateAppSettings(k.ws, { shiori: { budgets } });
      k.agent.send('Q1 a?');
      await until(() => k.asked.length === 1);
      await pause(100);
      k.agent.send('Q2 And the museum?');
      await idleAtOnce(k, 1e6);
      const kinds = (await eventsIn(k, ['error'])).filter((e) => e.data.half !== 'koe').map((e) => e.data.kind);
      assert.ok(kinds.length && kinds.every((/** @type {string} */ x) => x === 'budget'), `${setup}, ${what}`);
      assert.deepEqual([(await counts(k, 2)).written, await heldIn(k)], [1, []], `${setup}, ${what}`);
      for (const _ of [1, 2]) {
        await nextPage(k);
        assert.deepEqual([k.asked.length, k.notices.length], [0, 0], `${setup}, ${what}`);
      }
    }
  }
});

/** The place in the log of what says Q`n`. @param {any} k @param {number} n */
const seqOf = async (k, n) => (await eventsIn(k, ['msg.user', 'heard'])).find((e) => new RegExp(`Q${n}\\b`).test(e.data.text))?.seq;
/** Each error of hers (not Koe's): its kind, and how far its turn had taken the log (`to`). @param {any} k */
const takenBy = async (k) => (await eventsIn(k, ['error'])).filter((e) => e.data.half !== 'koe').map((e) => [e.data.kind, e.data.to]);

test('two halves: a line Koe writes after a line has joined her turn, before the limit that ends it, is not settled by the card: it has its own turn', async (t) => {
  useClock(t);
  let written = false;
  const k = await kit(TWO, { reply: (half) => (half === 'kokoro' ? LIST : null), hang: (half, has) => (half === 'koe' ? false : has.lines.includes('Q3') ? true : pause(300).then(() => false)) });
  await updateAppSettings(k.ws, { shiori: { budgets: { stepsPerWake: 1 } } });
  // The limit's card goes up before its entry is written: Koe's line lands between the two.
  k.agent.on('notice', () => {
    if (!written) void k.agent.koe.logUser('Q3 And the zoo?', []);
    written = true;
  });
  k.agent.send('Q1 a?');
  await until(() => k.asked.length === 1);
  await pause(100);
  k.agent.send('Q2 And the museum?');
  await until(() => k.asked.some((/** @type {any} */ x) => x.lines.includes('Q3')), 5000);
  const [[kind, to]] = await takenBy(k);
  assert.equal(kind, 'budget');
  assert.ok(to >= await seqOf(k, 2) && to < await seqOf(k, 3), `the card's turn had taken Q2, not Q3: ${to}`);
  await nextPage(k);
  assert.deepEqual(await counts(k, 3), ONCE);
  await nextPage(k);
  assert.equal(k.asked.length, 0, 'once');
});

test('two lines held for one page go in the order they were sent, a long one before a short one too', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    const k = await kit(setup, { kit: { ready: new Promise(() => {}) } });
    // Its words are over a record's size, so they are stored before the record is written.
    k.agent.send(LONG, { typed: true });
    k.agent.send('Q3 No, Friday?', { typed: true });
    await pause();
    assert.deepEqual(await heldIn(k), [LONG, 'Q3 No, Friday?']);
    await nextPage(k);
    assert.deepEqual((await eventsIn(k, ['msg.user'])).map((e) => (e.data.stored ? 'long' : e.data.text)), ['long', 'Q3 No, Friday?'], setup);
  }
});

test('a held typed line is typed still: a phone that refuses it at the next start gives its words back to the box', async (t) => {
  useClock(t);
  const k = await kit(ONE, { kit: { ready: new Promise(() => {}) } });
  k.agent.send('Q2 And the museum?', { typed: true });
  await pause();
  /** @type {any} */
  let store;
  await nextPage(k, { open: (a) => { store = refusing(k); store.full('lines'); return a.open(k.trip); } });
  assert.deepEqual(store.back.map((/** @type {any} */ x) => x.words), ['Q2 And the museum?']);
});

test('a page that starts on a full phone gives a held line back to the box once, however often its conversation is opened, and once there is room sends nothing of its own; a later page still finds it', async (t) => {
  useClock(t);
  const k = await kit(ONE, { kit: { ready: new Promise(() => {}) } });
  const there = await createTrip(k.ws, { title: 'Kyoto' });
  k.agent.send('Q2 And the museum?', { typed: true });
  k.agent.send('Q3 Yes?', { chose: true });
  await pause();
  /** @type {any} */
  let store;
  await nextPage(k, { open: (a) => { store = refusing(k); store.full('all'); return a.open(k.trip); } });
  for (const scope of [there, k.trip, there, k.trip, k.trip]) {
    await k.agent.open(scope);
    await idleAtOnce(k, 1e6);
  }
  assert.deepEqual(store.back.map((/** @type {any} */ x) => x.words), ['Q2 And the museum?']);
  store.full(null);
  await k.agent.open(there);
  await k.agent.open(k.trip);
  await idleAtOnce(k, 1e6);
  assert.deepEqual([(await counts(k, 2)).written, (await counts(k, 3)).written], [0, 0], "neither goes of itself: the typed words are in the box, theirs to send, and the tap waits for annai's next start");
  assert.deepEqual(await heldIn(k), ['Q2 And the museum?', 'Q3 Yes?'], 'the phone refused to let them go too');
});

test('a line typed during Start fresh outlives the page, also with something written after it before the mark (typed-now review, Z2)', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    const k = await kit(setup);
    k.agent.send('Q1 a?');
    await idleAtOnce(k);
    // The page dies as the fresh start's mark is written: nothing after it is.
    const real = k.store.tx.bind(k.store);
    let marked = false;
    k.store.tx = (/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => (marked && mode === 'readwrite' ? new Promise(() => {}) : real(stores, mode, (/** @type {any} */ x) => fn({ ...x, appendEvent: (/** @type {string} */ scope, /** @type {any} */ ev) => { marked ||= ev.type === 'compaction'; return x.appendEvent(scope, ev); } })));
    k.agent.typing(true); // they go on typing: her turn waits for them
    const fresh = k.agent.startFresh();
    k.agent.send('Q2 And the museum?', { typed: true });
    void k.agent.kokoro.log({ type: 'state', actor: 'system', data: { voice: 'off' } });
    await until(() => marked, 5000);
    await pause(5);
    k.store.tx = real;
    void fresh.catch(() => {});
    const before = (await eventsIn(k, ['msg.user'])).length;
    await nextPage(k);
    assert.deepEqual([before, await counts(k, 2), await heldIn(k)], [1, ONCE, []], setup);
  }
});

test('a tidy-up past a line no turn has written leaves it to the next open', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  k.agent.send('Q1 a?');
  await idleAtOnce(k);
  // Held by this page and not yet written, as a line that still waits for Koe is.
  k.agent.kokoro.holdLine({ text: 'Q2 And the museum?' }, k.trip);
  for (const n of [3, 4]) {
    k.agent.send(`Q${n} a?`);
    await idleAtOnce(k);
  }
  k.at.reply = () => ({ text: 'A summary.' });
  assert.equal(await k.agent.kokoro.summarizeNow(), 'done');
  const [mark] = (await eventsIn(k, ['compaction'])).slice(-1);
  assert.ok((await eventsIn(k, ['msg.held'])).find((e) => e.data.text === 'Q2 And the museum?').seq <= mark.data.to, 'the line lies in what the summary covers');
  await nextPage(k);
  assert.deepEqual(await counts(k, 2), ONCE);
});

test('two lines no turn has written, one in what a tidy-up covers and one after it: the next open takes them up in the order they were sent', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  k.agent.send('Q1 a?');
  await idleAtOnce(k);
  k.agent.kokoro.holdLine({ text: 'Q2 book Thursday' }, k.trip);
  for (const n of [3, 4]) {
    k.agent.send(`Q${n} a?`);
    await idleAtOnce(k);
  }
  k.agent.kokoro.holdLine({ text: 'Q5 no, Friday' }, k.trip);
  await pause();
  k.at.reply = () => ({ text: 'A summary.' });
  assert.equal(await k.agent.kokoro.summarizeNow(), 'done');
  await nextPage(k);
  assert.deepEqual((await eventsIn(k, ['msg.user'])).slice(-2).map((e) => e.data.text), ['Q2 book Thursday', 'Q5 no, Friday']);
});

test('a line taken up late says when they sent it: in what she reads, the log and the chat; one taken up at once says nothing (typed-now review, Z7)', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    for (const [wait, late] of [[3 * 3_600_000, true], [26 * 3_600_000, true], [60_000, false]]) {
      const k = await kit(setup, { kit: { ready: new Promise(() => {}) } });
      k.agent.send('Q2 Remind me in 20 minutes?', { typed: true });
      await pause();
      const [held] = await eventsIn(k, ['msg.held']);
      await pause(/** @type {number} */ (wait));
      await nextPage(k);
      const [line] = await eventsIn(k, ['msg.user']);
      assert.equal(line.data.sent, late ? isoInZone(held.ts, 'UTC') : undefined, `${setup}, ${wait}`);
      const read = k.asked[0].heard;
      if (late) assert.match(read, /^\[the user sent this at [A-Z][a-z]{2} \d{4}-\d\d-\d\d \d\d:\d\d \(GMT\), not now\] Q2 Remind me in 20 minutes\?$/m, setup);
      else assert.match(read, /^Q2 Remind me in 20 minutes\?$/m, setup);
      const label = lineKind({ type: 'msg.user', data: { ...line.data, text: 'Q2' } })?.label ?? '';
      if (late) assert.match(label, Number(wait) > 24 * 3_600_000 ? /^typed · [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d\d/ : /^typed · .*\d{1,2}:\d\d/, label);
      else assert.equal(label, 'typed');
    }
  }
});

test('a late line held over a Start fresh keeps the time they sent it', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  k.agent.send('Q1 a?');
  await idleAtOnce(k);
  k.agent.kokoro.holdLine({ text: 'Q2 And the museum?' }, k.trip);
  await pause();
  const [held] = (await eventsIn(k, ['msg.held'])).slice(-1);
  await pause(3 * 3_600_000);
  assert.equal(await k.agent.startFresh(), 'done');
  await nextPage(k);
  assert.equal((await eventsIn(k, ['msg.user'])).at(-1).data.sent, isoInZone(held.ts, 'UTC'));
});

/** The box's hand-over as the app makes it (composer.js), on this kit's phone. @param {any} k @param {{ ws?: any, store?: any }} [o] */
const boxOf = (k, o = {}) => {
  globalThis.location ??= /** @type {any} */ ({ hash: '#/talk', replace: () => {} });
  return { agent: k.agent, ws: o.ws ?? k.ws, store: o.store ?? k.store, notices: { card: () => {}, toast: () => {} }, go: () => {}, replace: () => {} };
};
const NOTE = () => ({ file: Object.assign(new Blob(['Gate B 12'], { type: 'text/plain' }), { name: 'gate.txt' }) });

test('words sent with new files are kept before the files are: closed while they are kept, the words come back; closed after, the files too (typed-now review, Z11)', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    for (const at of ['while the files are kept', 'once they are']) {
      const k = await kit(setup, { kit: { ready: new Promise(() => {}) } });
      // While the files are kept: the write of the file never ends.
      const ws = at === 'once they are' ? k.ws : new Proxy(k.ws, { get: (/** @type {any} */ w, p) => (p === 'write' ? () => new Promise(() => {}) : typeof w[p] === 'function' ? w[p].bind(w) : w[p]) });
      let passed = false;
      void handOver(boxOf(k, { ws }), 'What does this say?', [NOTE()]).then(() => { passed = true; });
      await pause();
      await pause();
      assert.equal(passed, at === 'once they are', `${setup}, ${at}`);
      await nextPage(k);
      const lines = await eventsIn(k, ['msg.user']);
      assert.deepEqual(lines.map((e) => [e.data.text, e.data.handed?.map((/** @type {any} */ f) => f.name) ?? [], Boolean(e.data.handover), e.data.coming]),
        [['What does this say?', at === 'once they are' ? ['gate.txt'] : [], at === 'once they are', at === 'once they are' ? undefined : 1]], `${setup}, ${at}`);
      assert.deepEqual(await heldIn(k), []);
    }
  }
});

test('another conversation opened while the files are kept: the message is written where they were kept for, and the words held first are settled with it', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
  await handOver(boxOf(k), 'What does this say?', [NOTE()], { progress: (done) => { if (!done) void k.agent.open(kyoto); } });
  await idleAtOnce(k, 1e6);
  assert.deepEqual([(await eventsIn(k, ['msg.user'])).length, await heldIn(k)], [1, []]);
  await nextPage(k);
  assert.equal((await eventsIn(k, ['msg.user'])).length, 1, 'once');
});

test('a hand-over whose kept file can\'t be read holds nothing, and keeps no new file: the words are the box\'s again', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  const filed = async () => (await k.ws.list(k.trip, '/files/')).map((/** @type {any} */ f) => f.path);
  const before = await filed();
  const store = { ...k.store, tx: (/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => (stores[0] === 'files' ? Promise.reject(new Error('The store failed.')) : k.store.tx(stores, mode, fn)) };
  await assert.rejects(handOver(boxOf(k, { store }), 'And this?', [NOTE(), { scope: k.trip, path: '/files/p.webp' }]), /The store failed/);
  await pause();
  assert.deepEqual(await filed(), before);
  assert.deepEqual(await heldIn(k), []);
  await nextPage(k);
  assert.equal((await eventsIn(k, ['msg.user'])).length, 0);
});

/** This kit's files, but a write of one never ends: annai is closed while it keeps them. @param {any} k */
const neverKept = (k) => new Proxy(k.ws, { get: (/** @type {any} */ w, p) => (p === 'write' ? () => new Promise(() => {}) : typeof w[p] === 'function' ? w[p].bind(w) : w[p]) });
const WAITING = { kit: { ready: new Promise(() => {}) } };

test('annai closed while it keeps what they sent: the next page tells her how many files were coming, none of which came, and where those kept are, once; the chat says they were not sent', async (t) => {
  useClock(t);
  /** The camera button's hold, as the dock makes it (dock.js). */
  const photo = (/** @type {any} */ k) => k.agent.holdLine('(a photo)', { scope: k.trip, coming: 1 });
  /** @type {[string, (k: any) => unknown, string, number, string][]} */
  const roads = [
    ['words and one file', (k) => handOver(boxOf(k, { ws: neverKept(k) }), 'Q2 What does this say?', [NOTE()]), 'Q2 What does this say?', 1, "typed · 1 file wasn't sent"],
    ['words and three', (k) => handOver(boxOf(k, { ws: neverKept(k) }), 'Q2 What do these say?', [NOTE(), NOTE(), NOTE()]), 'Q2 What do these say?', 3, "typed · 3 files weren't sent"],
    ['files alone', (k) => handOver(boxOf(k, { ws: neverKept(k) }), '', [NOTE(), NOTE()]), '(files)', 2, "2 files weren't sent"],
    ['a photo from the camera button', photo, '(a photo)', 1, "1 file wasn't sent"],
  ];
  for (const setup of [ONE, TWO]) {
    for (const [what, send, words, n, label] of roads) {
      const k = await kit(setup, WAITING);
      void send(k);
      await pause();
      await pause();
      await nextPage(k);
      const lines = await eventsIn(k, ['msg.user']);
      assert.deepEqual(lines.map((e) => [e.data.text, e.data.coming, e.data.handed]), [[words, n, undefined]], `${setup}, ${what}`);
      const told = n === 1 ? "[annai] A photo or file the user sent here didn't reach you: annai was still keeping it. If it was kept after all, it is in /trip/files; if not, ask them to send it again."
        : `[annai] ${n} photos or files the user sent here didn't reach you: annai was still keeping them. Those that were kept are in /trip/files; ask them to send the rest again.`;
      assert.ok(k.asked[0].heard.includes(`${words}\n${told}`), `${setup}, ${what}: ${k.asked[0].heard}`);
      assert.equal(k.asked[0].heard.split("didn't reach you").length, 2, `${setup}, ${what}: said once`);
      assert.equal(lineKind({ type: 'msg.user', data: lines[0].data })?.label, label);
      await nextPage(k);
      assert.deepEqual([k.asked.length, await heldIn(k)], [0, []], `${setup}, ${what}: nothing left to do`);
    }
  }
});

test('what is sent with files on a page that lives is as before: once they are kept nothing says they were coming, and files alone that could not be kept leave nothing', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    for (const words of ['Q2 What does this say?', '']) {
      const k = await kit(setup);
      await handOver(boxOf(k), words, [NOTE()]);
      await idleAtOnce(k, 1e6);
      const [line, ...more] = await eventsIn(k, ['msg.user']);
      assert.deepEqual([more.length, line.data.text, line.data.handed.length, 'coming' in line.data, await heldIn(k)], [0, words || '(files)', 1, false, []], setup);
      // The phone is full: the card says the file wasn't kept, and with no words nothing was sent.
      const full = await kit(setup);
      const ws = new Proxy(full.ws, { get: (/** @type {any} */ w, p) => (p === 'write' ? () => Promise.reject(new Error('No room.')) : typeof w[p] === 'function' ? w[p].bind(w) : w[p]) });
      await handOver(boxOf(full, { ws }), words, [NOTE()]);
      await idleAtOnce(full, 1e6);
      assert.deepEqual([(await eventsIn(full, ['msg.user'])).map((e) => [e.data.text, 'coming' in e.data]), await heldIn(full)], [words ? [[words, false]] : [], []], setup);
      await nextPage(full);
      assert.equal(full.asked.length, 0, `${setup}: and no later page sends it`);
    }
    // A file kept already, asked about with no words: nothing is coming, so nothing is held before it is sent.
    const k = await kit(setup);
    await handOver(boxOf(k), '', [{ scope: k.trip, path: '/files/p.webp' }]);
    await idleAtOnce(k, 1e6);
    assert.deepEqual((await eventsIn(k, ['msg.held'])).map((e) => Boolean(e.data.handed)), [true], setup);
  }
});

test('words held before their files are typed still: a phone that refuses the line at the next start gives them back to the box; files sent alone give it nothing', async (t) => {
  useClock(t);
  for (const [words, back] of /** @type {[string, string[]][]} */ ([['Q2 What does this say?', ['Q2 What does this say?']], ['', []]])) {
    const k = await kit(ONE, WAITING);
    void handOver(boxOf(k, { ws: neverKept(k) }), words, [NOTE()]);
    await pause();
    await pause();
    /** @type {any} */
    let store;
    await nextPage(k, { open: (a) => { store = refusing(k); store.full('lines'); return a.open(k.trip); } });
    assert.ok(store.tried.length > 0, `${words}: refused`);
    assert.deepEqual(store.back.map((/** @type {any} */ x) => x.words), back, words || 'files alone');
  }
});

test('a file annai has already, sent beside a new one that never came, goes with the words: she is told of both, and the chat counts only the new one', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    for (const [words, label] of [['Q2 Does this match the booking?', "typed · 1 file wasn't sent"], ['', "1 file wasn't sent"]]) {
      const k = await kit(setup, WAITING);
      void handOver(boxOf(k, { ws: neverKept(k) }), words, [{ scope: k.trip, path: '/files/p.webp' }, NOTE()]);
      await pause();
      await pause();
      await nextPage(k);
      const [line, ...more] = await eventsIn(k, ['msg.user']);
      assert.deepEqual([more.length, line.data.text, line.data.coming, line.data.handed.map((/** @type {any} */ f) => [f.path, f.new]), /^h-/.test(line.data.handover)],
        [0, words || '(files)', 1, [['/trip/files/p.webp', false]], true], `${setup}, ${words}`);
      const read = k.asked[0].heard;
      assert.ok(read.includes('[annai] The user is asking about "/trip/files/p.webp": read it before you answer.'), `${setup}, ${words}: ${read}`);
      assert.ok(read.includes("[annai] A photo or file the user sent here didn't reach you"), `${setup}, ${words}: ${read}`);
      assert.equal(lineKind({ type: 'msg.user', data: line.data })?.label, label);
    }
    // On a page that lives the order is as before: what was kept now, then what she had.
    const k = await kit(setup);
    await handOver(boxOf(k), 'Q2 And these?', [{ scope: k.trip, path: '/files/p.webp' }, NOTE()]);
    await idleAtOnce(k, 1e6);
    assert.deepEqual((await eventsIn(k, ['msg.user']))[0].data.handed.map((/** @type {any} */ f) => f.new), [true, false], setup);
  }
});

const HOURS = 3 * 3_600_000;
/** Annai's newest line to her of a restart, as the page's first request has it. @param {any} k */
const restart = (k) => [...(k.asked[0]?.heard ?? '').matchAll(/\[annai\] "?(?:annai restarted|Another conversation was opened|You haven't answered this yet)[^\n]*/g)].at(-1)?.[0] ?? '';
/** annai is closed, and opened again that much later. @param {any} k @param {number} wait @param {any} [o] */
const openedLater = (k, wait, o = {}) => nextPage(k, { ...o, open: async (a) => { await pause(wait); await a.open(k.trip); } });
const SENT = /The user's last message above was sent at ([A-Z][a-z]{2} \d{4}-\d\d-\d\d \d\d:\d\d \(GMT\))\./;

test('a line in the log that she had not answered as annai was closed: opened hours later, the restart says when it was sent; a minute later, nothing', async (t) => {
  useClock(t);
  const look = { calls: [{ name: 'list', input: { path: '/trip/' } }] };
  /** Where annai is closed. @type {[string, any][]} */
  const where = [
    ['her first request out', {}],
    ['her tool calls back, her next request out', { hang: (/** @type {string} */ _half, /** @type {any} */ has) => Boolean(has.calls), reply: () => look }],
  ];
  for (const setup of [ONE, TWO]) {
    for (const [what, o] of where) {
      for (const [wait, late] of /** @type {[number, boolean][]} */ ([[HOURS, true], [60_000, false]])) {
        const k = await kit(setup, { hang: (half) => half === 'kokoro', ...o });
        k.agent.send('Q1 Remind me in 20 minutes?', { typed: true });
        await until(() => k.asked.length === (o.reply ? 2 : 1), 5000);
        await pause(200);
        const [line] = await eventsIn(k, ['msg.user']);
        await openedLater(k, wait);
        const said = restart(k);
        assert.ok(said, `${setup}, ${what}, ${wait}`);
        assert.equal(SENT.exec(said)?.[1], late ? dueWords(isoInZone(line.ts, 'UTC')) : undefined, `${setup}, ${what}, ${wait}: ${said}`);
        assert.equal((await counts(k, 1)).answered, 1);
      }
    }
  }
});

test('the time is that of their first sending, however often annai is closed before she answers', async (t) => {
  useClock(t);
  const k = await kit(ONE, WAITING);
  k.agent.send('Q2 Remind me in 20 minutes?', { typed: true });
  await pause();
  const [held] = await eventsIn(k, ['msg.held']);
  const at = dueWords(isoInZone(held.ts, 'UTC'));
  for (const _ of [1, 2]) {
    const opened = openedLater(k, HOURS, { idle: false });
    k.at.hang = () => true;
    await opened;
    await until(() => k.asked.length === 1, 5000);
    await pause();
  }
  // Written by the first of them, late; the second restart says the same time.
  assert.ok(k.asked[0].heard.includes(`[the user sent this at ${at}, not now] Q2 Remind me in 20 minutes?`));
  assert.equal(SENT.exec(restart(k))?.[1], at);
});

test('back in a conversation hours after leaving it with a line unanswered, she is told when it was sent; a wake of annai\'s own that waits there says nothing of the user\'s last line', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    const k = await kit(setup, { hang: (half) => half === 'kokoro' });
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    k.agent.send('Q1 Remind me in 20 minutes?');
    await until(() => k.asked.length === 1, 5000);
    await pause(200);
    await k.agent.open(kyoto);
    await pause(HOURS);
    k.asked.length = 0;
    k.at.hang = () => false;
    await k.agent.open(k.trip);
    await idleAtOnce(k, 1e6);
    assert.match(restart(k), /Another conversation was opened/, setup);
    assert.match(restart(k), SENT, setup);
    // Files added there while it was closed: hers to look at, no line of the user's is owed.
    await k.agent.open(kyoto);
    await pause(HOURS);
    await k.agent.wake({ kind: 'file', scope: k.trip, files: ['/files/p.webp'], text: 'New files: /trip/files/p.webp' });
    k.asked.length = 0;
    await k.agent.open(k.trip);
    await idleAtOnce(k, 1e6);
    assert.match(restart(k), /You haven't answered this yet/, setup);
    assert.doesNotMatch(restart(k), SENT, setup);
  }
});

test('a line that waited in a page the phone froze for hours says when it was sent, in the log and what each half reads; one that waited a minute says nothing', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    for (const [wait, late] of /** @type {[number, boolean][]} */ ([[HOURS, true], [60_000, false]])) {
      let thaw = () => {};
      const frozen = new Promise((r) => { thaw = () => r(false); });
      const k = await kit(setup, { hang: (_half, has) => (has.lines.includes('Q2') ? false : frozen) });
      k.agent.send('Q1 Is Nepenthe open?');
      await until(() => k.asked.length > 0 || k.agent.koe?.busy, 5000);
      await pause(200);
      k.agent.send('Q2 Remind me in 20 minutes?', { typed: true });
      await pause();
      const held = (await eventsIn(k, ['msg.held'])).at(-1);
      // Nothing of the page ran meanwhile: its clock jumps, and no timer of its came due before it woke.
      for (const half of [k.agent.kokoro, k.agent.koe]) half.now = () => Date.now() + wait;
      thaw();
      await idleAtOnce(k, 1e6);
      const line = (await eventsIn(k, ['msg.user'])).at(-1);
      const at = isoInZone(held.ts, 'UTC');
      assert.deepEqual([line.data.text, line.data.sent], ['Q2 Remind me in 20 minutes?', late ? at : undefined], `${setup}, ${wait}`);
      for (const half of setup === ONE ? [k.agent.kokoro] : [k.agent.kokoro, k.agent.koe]) {
        const read = half.transcript.messages.flatMap((/** @type {any} */ m) => m.parts).map(textOf).find((/** @type {string} */ x) => /Q2 Remind/.test(x)) ?? '';
        assert.equal(read.startsWith(`[the user sent this at ${dueWords(at)}, not now] `), late, `${setup}, ${wait}: ${read}`);
      }
    }
  }
});

/** This kit's files, but a write of one waits for `door`: annai is still keeping them. @param {any} k @param {Promise<unknown>} door */
const slowKept = (k, door) => new Proxy(k.ws, { get: (/** @type {any} */ w, p) => (p === 'write' ? async (/** @type {any[]} */ ...a) => { await door; return w.write(...a); } : typeof w[p] === 'function' ? w[p].bind(w) : w[p]) });

test('the time of a line is when they sent it, whatever it waited for before a turn had it: a page the phone froze while it kept their files or their camera photo, or while annai was starting; closed after that thaw, the next start says the same time', async (t) => {
  useClock(t);
  /** Each road a line goes by; starting: annai's plugins are still starting until the door opens. @type {[string, boolean, (k: any, door: Promise<unknown>) => unknown][]} */
  const roads = [
    ['words with a file', false, (k, door) => handOver(boxOf(k, { ws: slowKept(k, door) }), 'Q2 Remind me in 20 minutes?', [NOTE()])],
    ['files alone', false, (k, door) => handOver(boxOf(k, { ws: slowKept(k, door) }), '', [NOTE()])],
    // As the camera button (dock.js) holds it, then sends it once it is kept.
    ['the camera button', false, async (k, door) => { const own = k.agent.holdLine('(a photo)', { scope: k.trip, coming: 1 }); await door; k.agent.send('', { photos: [{ path: PHOTO }], scope: k.trip, ...own }); }],
    ['a line that waits as annai starts', true, (k) => k.agent.send('Q2 Remind me in 20 minutes?', { typed: true })],
  ];
  for (const setup of [ONE, TWO]) {
    for (const [what, starting, send] of roads) {
      for (const dies of [false, true]) {
        let thaw = () => {};
        const door = new Promise((r) => { thaw = () => r(undefined); });
        const k = await kit(setup, { kit: dies ? { ready: new Promise(() => {}) } : starting ? { ready: door } : {} });
        const sending = send(k, door);
        await pause();
        await pause();
        const [held] = await eventsIn(k, ['msg.held']);
        // Nothing of the page ran meanwhile: its clock jumps, and no timer of its came due before it woke.
        for (const half of [k.agent.kokoro, k.agent.koe]) half.now = () => Date.now() + HOURS;
        thaw();
        await sending;
        await pause();
        await pause();
        if (dies) {
          await pause(HOURS);
          await nextPage(k);
        } else await idleAtOnce(k, 1e6);
        const at = isoInZone(held.ts, 'UTC');
        const [line] = await eventsIn(k, ['msg.user']);
        const where = `${setup}, ${what}${dies ? ', closed after the thaw' : ''}`;
        assert.equal(line.data.sent, at, where);
        assert.ok(k.asked.at(-1).heard.includes(`[the user sent this at ${dueWords(at)}, not now] `), `${where}: ${k.asked.at(-1).heard}`);
      }
    }
  }
});

test('a line whose files were kept only after the phone had annai frozen, another conversation open by then, says when it was sent', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
  let thaw = () => {};
  const door = new Promise((r) => { thaw = () => r(undefined); });
  const sending = handOver(boxOf(k, { ws: slowKept(k, door) }), 'Q2 Remind me in 20 minutes?', [NOTE()]);
  await pause();
  await pause();
  const [held] = await eventsIn(k, ['msg.held']);
  for (const half of [k.agent.kokoro, k.agent.koe]) half.now = () => Date.now() + HOURS;
  await k.agent.open(kyoto);
  thaw();
  await sending;
  await idleAtOnce(k, 1e6);
  const [line] = await eventsIn(k, ['msg.user']);
  assert.deepEqual([line.data.text, line.data.sent], ['Q2 Remind me in 20 minutes?', isoInZone(held.ts, 'UTC')]);
});

test('a line that waited hours and is then written into the conversation that was left says when it was sent', async (t) => {
  useClock(t);
  const k = await working(ONE);
  const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
  k.agent.send('Q2 Remind me in 20 minutes?', { typed: true });
  await pause();
  const held = (await eventsIn(k, ['msg.held'])).at(-1);
  for (const half of [k.agent.kokoro, k.agent.koe]) half.now = () => Date.now() + HOURS;
  await k.agent.open(kyoto);
  await idleAtOnce(k, 1e6);
  const line = (await eventsIn(k, ['msg.user'])).at(-1);
  assert.deepEqual([line.data.text, line.data.sent], ['Q2 Remind me in 20 minutes?', isoInZone(held.ts, 'UTC')]);
});

test('a line is late from two minutes on: two minutes and a second says so, a second short of two does not', async (t) => {
  useClock(t);
  for (const [wait, late] of /** @type {[number, boolean][]} */ ([[121_000, true], [118_000, false]])) {
    const k = await kit(ONE, WAITING);
    k.agent.send('Q2 a?', { typed: true });
    await pause();
    await pause(wait);
    await nextPage(k);
    assert.equal(Boolean((await eventsIn(k, ['msg.user']))[0].data.sent), late, String(wait));
  }
});

/** What they sent three hours ago, its route or its files only now done with it (a page the phone froze). @param {any} k @param {string} text @param {any} [o] @returns {string} the words before it, for her */
const thawed = (k, text, o = {}) => {
  const sent = Date.now() - HOURS;
  k.agent.send(text, { typed: true, ...o, sent });
  return `[the user sent this at ${dueWords(isoInZone(sent, 'UTC'))}, not now] `;
};

test('a late line that answers her wait or her question says when they sent it, in what she reads, the log and the chat; one of a minute ago does not', async (t) => {
  useClock(t);
  /** What she has open, its call, and how annai puts what they sent; a claim's quotes the words in its own label. @type {[string, string, any, any, string, string?][]} */
  const open = [
    ['one Shiori waits', ONE, { name: 'wait', input: { seconds: 60 } }, {}, 'The user wrote: '],
    ['one Shiori has asked', ONE, { name: 'ask', input: { question: 'When?', options: ['Now', 'Later'] } }, {}, 'The user wrote: '],
    ['Koe waits for Kokoro', ALOUD, { name: 'wait', input: { seconds: 60 } }, {}, 'The user wrote: '],
    ['a tap that comes as words, into her wait', ONE, { name: 'wait', input: { seconds: 60 } }, { chose: true, typed: false }, 'The user chose: '],
    ['"This was for Shiori", into her wait', ONE, { name: 'wait', input: { seconds: 60 } }, { claim: 'h-1', typed: false }, '', '[the user says this was for you] "Q2 Remind me in 20 minutes?"'],
  ];
  for (const [what, setup, call, o, lead, said = 'Q2 Remind me in 20 minutes?'] of open) {
    for (const late of [true, false]) {
      let done = false;
      /** What Koe's requests held. @type {string[]} */
      const koes = [];
      const k = await kit(setup, {
        hang: (half) => (half === 'kokoro' && setup === ALOUD ? pause(500).then(() => false) : false), // Kokoro at work, so Koe's wait goes on
        reply: (half, has) => {
          if (half === 'koe') koes.push(has.heard);
          if (done || (half === 'koe') !== (setup === ALOUD)) return null;
          done = true;
          return { calls: [call] };
        },
      });
      k.agent.send('Q1 a?');
      const half = setup === ALOUD ? k.agent.koe : k.agent.kokoro;
      await until(() => half.waiting || half.asking, 5000);
      await pause();
      const words = late ? thawed(k, 'Q2 Remind me in 20 minutes?', o) : (k.agent.send('Q2 Remind me in 20 minutes?', { typed: true, ...o, sent: Date.now() - 60_000 }), '');
      await idleAtOnce(k, 1e6);
      const line = (await eventsIn(k, ['msg.user'])).at(-1);
      assert.ok(line.data.answer, `${what}: it answers her call`);
      assert.equal(Boolean(line.data.sent), late, what);
      assert.equal(/\d:\d\d/.test(lineKind({ type: 'msg.user', data: line.data })?.label ?? ''), late, what);
      const read = setup === ALOUD ? koes : k.asked.map((/** @type {any} */ x) => x.heard);
      assert.ok(read.some((/** @type {string} */ x) => x.includes(`${lead}${words}${said}`)), `${what}: ${read.at(-1)}`);
      if (setup === ALOUD) assert.ok(k.asked.some((/** @type {any} */ x) => x.heard.includes(`${words}[the user typed] "Q2 Remind me in 20 minutes?"`)), 'Kokoro reads it too');
    }
  }
});

test("an English answer with a name in Han says it is English in the tool result that carries it: typed into her speak, her ask and her wait, one Shiori's and Koe's, and said by phone dictation", async (t) => {
  useClock(t);
  const ASKED = 'What is 白山市 known for?';
  const listens = [speak('Which one?'), { name: 'ask', input: { question: 'Which?', options: ['A', 'B'] } }, { name: 'wait', input: { seconds: 60 } }];
  /** @param {string} setup @param {any} call @param {(k: any, half: any) => unknown} answer @param {any} [voice] one Shiori's */
  const resultOf = async (setup, call, answer, voice = { mode: 'on', speechIn: ['m-hear'] }) => {
    let done = false;
    const k = await kit(setup, {
      hang: (half) => (half === 'kokoro' && setup === ALOUD ? pause(500).then(() => false) : false), // Kokoro at work, so Koe's wait goes on
      reply: (half) => {
        if (done || (half === 'koe') !== (setup === ALOUD)) return null;
        done = true;
        return { calls: [call] };
      },
      ...(setup === ONE ? { kit: { voice } } : {}),
    });
    k.agent.send('Plan the day'); // no Q: the scripted Kokoro has nothing to say of it
    const half = setup === ALOUD ? k.agent.koe : k.agent.kokoro;
    await until(() => half.pendingId, 5000);
    await pause();
    await answer(k, half);
    await idleAtOnce(k, 1e6);
    // Koe's call: Kokoro's of the same name is a note to Koe.
    return (await eventsIn(k, ['tool.result'])).find((e) => e.data.name === call.name && (setup !== ALOUD || e.data.half === 'koe')).data.content;
  };
  for (const setup of [ONE, ALOUD]) {
    for (const call of listens) {
      const content = await resultOf(setup, call, (k) => k.agent.send(ASKED, { typed: true }));
      assert.ok(content.endsWith(`The user wrote, in English: ${ASKED}`), `${setup}, ${call.name}: ${content}`);
    }
  }
  const content = await resultOf(ONE, speak('Which one?'), async (k) => {
    await until(() => k.platform.log.includes('dictation open'), 5000);
    k.platform.dictation.say(ASKED);
  }, { mode: 'on', speechIn: ['dictation'], dictation: true });
  assert.equal(content, 'Said aloud. The user said, in English:');
  // A tap's words are annai's or hers, not the user's: no mark.
  assert.equal(await resultOf(ONE, listens[2], (k) => k.agent.send(ASKED, { chose: true, typed: false })), `The user chose: ${ASKED}`);
});

test('a queued tap that becomes the answer to her question, up already, says when they made it, once that is long ago', async (t) => {
  useClock(t);
  const k = await kit(ONE, { reply: (_, has) => (has.lines.includes('Q1') && !has.heard.includes('Q2') ? { calls: [{ name: 'ask', input: { question: 'When?', options: ['Q2 Now', 'Later'] } }] } : null) });
  let words = '';
  k.agent.on('event', (/** @type {any} */ e) => { if (e.type === 'out.ask') words = thawed({ agent: k.agent.kokoro }, 'Q2 Now', { chose: true, typed: false }); }); // before its wait exists
  k.agent.send('Q1 a?');
  await idleAtOnce(k, 1e6);
  const line = (await eventsIn(k, ['msg.user'])).at(-1);
  assert.deepEqual([Boolean(line.data.answer), Boolean(line.data.sent)], [true, true]);
  assert.ok(k.asked.some((/** @type {any} */ x) => x.heard.includes(`The user chose: ${words}Q2 Now`)), k.asked.at(-1).heard);
});

test("a late line typed into annai's own card says when they sent it, in what the card gives back and in the log", async (t) => {
  useClock(t);
  const k = await kit(ONE);
  const said = k.agent.kokoro.confirm({ id: 'c1', wake: 'w-1' }, { question: 'Open Kyoto?', options: ['Open', 'Not now'] });
  await until(() => k.agent.kokoro.cardWaits);
  const words = thawed(k, 'Q2 Remind me in 20 minutes?');
  const out = await said;
  assert.ok(String(out.said).includes(`${words}Q2`), String(out.said));
  const line = (await eventsIn(k, ['msg.user'])).at(-1);
  assert.deepEqual([Boolean(line.data.answer), Boolean(line.data.sent)], [true, true]);
});

test('with Koe · Live a late line says when they sent it: in what the session is sent, in the lines a fresh session starts with, for Kokoro, in the log and the chat', async (t) => {
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.2) }]);
  t.after(() => k.done());
  await k.voice.unlock();
  const words = thawed(k, 'Q2 Remind me in 20 minutes?');
  await soon(async () => (await eventsIn(k, ['out.speak'])).length === 1, 5000);
  const [line] = await eventsIn(k, ['msg.user']);
  assert.ok(line.data.sent && /\d:\d\d/.test(lineKind({ type: 'msg.user', data: line.data })?.label ?? ''));
  const sent = () => JSON.stringify(k.server.received());
  assert.ok(sent().includes(`${words}[typed] Q2 Remind me in 20 minutes?`), 'the text turn');
  await soon(async () => k.requests.length > 0, 5000);
  assert.ok(k.requests[0].messages.flatMap((/** @type {any} */ m) => m.parts.map(textOf)).some((/** @type {string} */ x) => x.startsWith(`${words}[the user typed]`)), 'Kokoro');
  await soon(async () => k.agent.live.state === 'open' && !k.agent.busy, 5000);
  const seen = /** @type {any} */ (await k.agent.sees('koe'));
  assert.ok(seen.lines.some((/** @type {string} */ x) => x.startsWith(`${words}[typed]`)), `What she sees: ${seen.lines.join(' | ')}`);
  k.agent.live.close('away');
  k.agent.send('Q3 And lunch?');
  await soon(async () => (await eventsIn(k, ['out.speak'])).length === 2, 5000);
  const setup = k.server.received().findLast((/** @type {any} */ m) => m.setup || JSON.stringify(m).includes('The conversation so far'));
  assert.ok(JSON.stringify(setup).includes(`${words}[typed]`), 'a fresh session\'s first lines');
});

test('words whose files were coming, held again before Start fresh, keep how many', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  k.agent.send('Q1 a?');
  await idleAtOnce(k);
  k.agent.holdLine('Q2 this one?', { scope: k.trip, typed: true, coming: 2 });
  await pause();
  assert.equal(await k.agent.startFresh(), 'done');
  await nextPage(k);
  assert.equal((await eventsIn(k, ['msg.user'])).at(-1).data.coming, 2);
});

test('Koe is told of files that never came', async (t) => {
  useClock(t);
  const k = await kit(TWO, WAITING);
  k.agent.holdLine('Q2 this one?', { scope: k.trip, typed: true, coming: 2 });
  await pause();
  await nextPage(k);
  await k.agent.koe.open(k.trip);
  const read = (await Transcript.load(k.store, k.trip, { half: 'koe' })).messages.flatMap((m) => m.parts).map(textOf).join('\n');
  assert.match(read, /2 photos or files the user sent here didn't reach you/);
});

/** A turn her model can't be reached for. */
const offline = () => ({ error: 'network' });
/** Annai's newest words of a Try again, in any request of either half. @param {any[]} requests */
const tried = (requests) => requests.flatMap((x) => x.heard.match(/the user tapped Try again[^\n"]*/g) ?? []).at(-1) ?? '';

test('Try again hours after a turn that failed says when the line was sent, as a restart does, and a minute after it says nothing more', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO, ALOUD]) {
    for (const [wait, late] of /** @type {[number, boolean][]} */ ([[HOURS, true], [60_000, false]])) {
      const k = await kit(setup, { reply: offline });
      /** Every request, of both halves. @type {any[]} */
      const all = [];
      k.at.hang = (/** @type {string} */ _half, /** @type {any} */ has) => (all.push(has), false);
      k.agent.send('Q2 Remind me in 20 minutes?', { typed: true });
      await idleAtOnce(k, 1e6);
      const [line] = await eventsIn(k, ['msg.user']);
      await pause(wait);
      k.at.reply = () => null;
      all.length = 0;
      k.agent.tryAgain();
      await idleAtOnce(k, 1e6);
      const said = tried(all);
      const want = late ? `the user tapped Try again: answer their last message. The user's last message above was sent at ${dueWords(isoInZone(line.ts, 'UTC'))}.` : 'the user tapped Try again: answer their last message';
      assert.equal(said, want, `${setup}, ${wait}`);
    }
  }
});

test('the Try again on the card of a turn that said nothing says when the line was sent too', async (t) => {
  useClock(t);
  const k = await kit(ONE, { reply: () => ({ calls: [S] }) });
  k.agent.send('Q2 Remind me in 20 minutes?', { typed: true });
  await idleAtOnce(k, 1e6);
  const card = k.notices.find((/** @type {any} */ n) => n.title === "Shiori didn't answer");
  assert.ok(card, k.notices.map((/** @type {any} */ n) => n.title).join());
  const [line] = await eventsIn(k, ['msg.user']);
  await pause(HOURS);
  k.at.reply = () => null;
  k.asked.length = 0;
  card.actions[0].run();
  await idleAtOnce(k, 1e6);
  assert.ok(tried(k.asked).endsWith(`sent at ${dueWords(isoInZone(line.ts, 'UTC'))}.`), tried(k.asked));
});

test('the Try again on the card of a conversation that is no longer open says no time of the open one\'s line; opened again, that one says its own', async (t) => {
  useClock(t);
  const k = await kit(ONE, { reply: () => ({ calls: [S] }) });
  const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
  k.agent.send('Q2 Remind me in 20 minutes?', { typed: true });
  await idleAtOnce(k, 1e6);
  const card = k.notices.find((/** @type {any} */ n) => n.title === "Shiori didn't answer");
  const [line] = await eventsIn(k, ['msg.user']);
  await pause(HOURS);
  await k.agent.open(kyoto);
  k.at.reply = offline;
  k.agent.send('Q3 Another?', { typed: true });
  await idleAtOnce(k, 1e6);
  await pause(HOURS);
  card.actions[0].run();
  await idleAtOnce(k, 1e6);
  const again = (await eventsIn(k, ['wake'])).flatMap((e) => e.data.reasons).filter((/** @type {any} */ r) => /Try again/.test(r.text));
  assert.deepEqual(again.map((/** @type {any} */ r) => r.text), ['the user tapped Try again: answer their last message']);
  k.at.reply = () => null;
  k.asked.length = 0;
  await k.agent.open(k.trip);
  await idleAtOnce(k, 1e6);
  assert.equal(SENT.exec(restart(k))?.[1], dueWords(isoInZone(line.ts, 'UTC')), restart(k));
});

test('a line held by the annai before this, whose record has no time of its own, is late by when it was written', async (t) => {
  useClock(t);
  const k = await kit(ONE, WAITING);
  const { record } = await import('../../src/core/agent/log.js');
  const old = await record(k.store, k.trip, { type: 'msg.held', actor: 'user', data: { line: 'l-old', page: 'p-old', typed: true }, texts: [['text', 'Q2 Remind me in 20 minutes?']], now: Date.now() });
  await openedLater(k, HOURS);
  assert.equal((await eventsIn(k, ['msg.user']))[0].data.sent, isoInZone(old.ts, 'UTC'));
});

/** The set-ups for what is said aloud: phone dictation gives its words at once. */
const DICTATES = { voice: { mode: 'on', speechIn: ['dictation'], dictation: true } };
/** They tap her and say it, while she works. @param {any} k @param {string} words */
const say = async (k, words) => {
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening', 5000);
  k.platform.dictation.say(words);
  await pause();
};

test('what they say while she works is in the log once it has words, and the next page takes it up, once: words they said, and Kokoro\'s to answer', async (t) => {
  useClock(t);
  for (const setup of [ONE, ALOUD]) {
    const k = await kit(setup, { hang: () => true, kit: DICTATES });
    k.agent.send('Q1 Is Nepenthe open?');
    await until(() => k.asked.length > 0 || k.agent.koe?.busy, 5000);
    await pause(200);
    await say(k, 'Q2 and the museum');
    assert.deepEqual([(await eventsIn(k, ['heard'])).length, await heldIn(k)], [0, ['Q2 and the museum']], `${setup}: no turn has it yet`);
    await nextPage(k);
    const own = (await eventsIn(k, ['msg.user', 'heard'])).filter((e) => /Q2/.test(e.data.text));
    assert.deepEqual(own.map((e) => [e.type, typeof e.data.claim, lineKind(e)?.label]), [['msg.user', 'string', 'spoken']], setup);
    // No one said it was for her: it reads as what the microphone heard while she worked, to each half that reads it.
    assert.ok(k.asked.some((/** @type {any} */ x) => x.heard.includes('[heard while you were thinking] "Q2 and the museum"')), setup);
    assert.ok(!JSON.stringify(k.asked).includes('says this was for you'), setup);
    if (setup === ALOUD) assert.ok(k.agent.koe.transcript.messages.flatMap((/** @type {any} */ m) => m.parts).map(textOf).includes('[heard while you were thinking] "Q2 and the museum"'), setup);
    assert.deepEqual([await counts(k, 2), await heldIn(k)], [ONCE, []], setup);
    await nextPage(k);
    assert.deepEqual([k.asked.length, await counts(k, 2)], [0, ONCE], `${setup}: nothing left`);
  }
});

test('on a page that lives a spoken line goes as before: it is heard once, its record settles the held copy, and the next page has nothing to do', async (t) => {
  useClock(t);
  for (const setup of [ONE, ALOUD]) {
    const k = await kit(setup, { hang: () => pause(300).then(() => false), kit: DICTATES });
    k.agent.send('Q1 Is Nepenthe open?');
    await pause(100);
    await say(k, 'Q2 and the museum');
    await idleAtOnce(k, 1e6);
    const own = (await eventsIn(k, ['msg.user', 'heard'])).filter((e) => /Q2/.test(e.data.text));
    assert.deepEqual(own.map((e) => [e.type, 'line' in e.data, 'claim' in e.data]), [['heard', false, false]], setup);
    assert.ok((await eventsIn(k, ['msg.held'])).some((e) => e.data.line === own[0].data.id), `${setup}: held as it was said`);
    assert.deepEqual(await heldIn(k), [], setup);
    await nextPage(k);
    assert.equal(k.asked.length, 0, setup);
  }
});

test('an error that ends her turn counts a spoken line the turn wrote, as it does a typed one', async (t) => {
  useClock(t);
  const k = await kit(ONE, { kit: DICTATES, reply: (_half, has) => (has.heard.includes('Q2') ? { error: 'network' } : LIST), hang: () => pause(300).then(() => false) });
  k.agent.send('Q1 a?');
  await until(() => k.asked.length === 1, 5000);
  await say(k, 'Q2 and the museum');
  await idleAtOnce(k, 1e6);
  const [[kind, to]] = await takenBy(k);
  assert.equal(kind, 'model');
  assert.ok(to >= await seqOf(k, 2), `the card's turn had taken the spoken line: ${to}`);
});

test('what they said that waited in a page the phone froze for hours says when they said it too, to her and in the chat', async (t) => {
  useClock(t);
  for (const setup of [ONE, ALOUD]) {
    let thaw = () => {};
    const frozen = new Promise((r) => { thaw = () => r(false); });
    const k = await kit(setup, { hang: (_half, has) => (has.lines.includes('Q2') ? false : frozen), kit: DICTATES });
    k.agent.send('Q1 a?');
    await until(() => k.asked.length > 0 || k.agent.koe?.busy, 5000);
    await pause(200);
    await say(k, 'Q2 remind me in 20 minutes');
    const held = (await eventsIn(k, ['msg.held'])).at(-1);
    for (const half of [k.agent.kokoro, k.agent.koe]) half.now = () => Date.now() + HOURS;
    thaw();
    await idleAtOnce(k, 1e6);
    const at = isoInZone(held.ts, 'UTC');
    const [heard] = await eventsIn(k, ['heard']);
    assert.deepEqual([heard.data.text, heard.data.sent], ['Q2 remind me in 20 minutes', at], setup);
    assert.match(lineKind(heard)?.label ?? '', /^spoken · phone dictation · .*\d{1,2}:\d\d/, setup);
    for (const half of setup === ONE ? [k.agent.kokoro] : [k.agent.kokoro, k.agent.koe]) {
      const read = half.transcript.messages.flatMap((/** @type {any} */ m) => m.parts).map(textOf);
      assert.ok(read.some((/** @type {string} */ x) => x.startsWith(`[the user sent this at ${dueWords(at)}, not now] [heard`)), `${setup}: ${read}`);
    }
  }
});

test('a recording that waits is held at once as not transcribed, and the next page says so, once: to her as what the microphone heard, in the chat in the screens\' words', async (t) => {
  useClock(t);
  const recorded = () => ({ kind: 'heard', text: '', heard: { id: 's-9', source: 'mic', ms: 900, at: Date.now(), audio: { data: new Uint8Array(8), mediaType: 'audio/wav', seconds: 1 } } });
  for (const setup of [ONE, ALOUD]) {
    const k = await kit(setup, { hang: () => true });
    k.agent.send('Q1 Is Nepenthe open?');
    await until(() => k.asked.length > 0 || k.agent.koe?.busy, 5000);
    await pause(200);
    (setup === ONE ? k.agent.kokoro : k.agent.koe).enqueue(recorded());
    await pause();
    assert.deepEqual(await heldIn(k), ['[audio, not transcribed]'], setup);
    await nextPage(k);
    const lines = (await eventsIn(k, ['msg.user', 'heard'])).filter((e) => e.data.claim);
    assert.deepEqual(lines.map((e) => [e.type, e.data.text, lineKind(e)?.label]), [['msg.user', '[audio, not transcribed]', 'spoken · not written down']], setup);
    assert.ok(k.asked.some((/** @type {any} */ x) => x.heard.includes('[heard while you were thinking] "[audio, not transcribed]"')), setup);
    // Kokoro knows what to do with one, as one Shiori does: her instructions are part of its.
    assert.ok((await k.agent.sees('kokoro')).system.includes('"[audio, not transcribed]" is something the user said'), setup);
    await nextPage(k);
    assert.equal(k.asked.length, 0, `${setup}: nothing left`);
  }
});

test('a line heard in the window after she spoke is not held, which may be no one\'s', async (t) => {
  useClock(t);
  const k = await kit('the one Agent', { hang: () => true });
  k.agent.send('Q1 a?');
  await until(() => k.asked.length === 1);
  const heard = (/** @type {any} */ h) => ({ kind: 'heard', text: '', heard: { id: 's-1', source: 'mic', ms: 0, at: Date.now(), ...h } });
  k.agent.enqueue({ ...heard({ source: 'dictation', text: 'Q3 no, the other one' }), window: Date.now() });
  k.agent.enqueue({ ...heard({ audio: { data: new Uint8Array(8), mediaType: 'audio/wav', seconds: 1 } }), window: Date.now() });
  await pause();
  assert.deepEqual((await eventsIn(k, ['msg.held'])).map((e) => e.data.text), ['Q1 a?']);
});

test('a spoken line the phone refused is gone with the card, as before: its held copy is let go, and no later page sends it', async (t) => {
  useClock(t);
  for (const card of [false, true]) {
    const k = await kit('the one Agent', { hang: () => pause(300).then(() => false), kit: DICTATES });
    // annai's card takes what they said just before it as its answer.
    if (card) k.at.reply = (/** @type {string} */ _half, /** @type {any} */ has) => (has.calls ? null : { calls: [{ name: 'ask_card', input: {} }] });
    k.agent.addLoopTools([{ name: 'ask_card', pluginId: 'core', description: 'A card.', input: { type: 'object', properties: {} }, run: async (/** @type {any} */ _i, /** @type {any} */ c) => String((await k.agent.confirm(c, { question: 'Open Kyoto?', options: ['Open', 'Not now'] })).said ?? '') }]);
    const store = refusing(k);
    k.agent.send('Q1 a?');
    await until(() => k.asked.length === 1);
    store.full((/** @type {any} */ ev) => ev.type === 'heard');
    await say(k, 'Q2 and the museum');
    await idleAtOnce(k, 1e6);
    assert.ok(store.tried.length > 0, `card ${card}: refused`);
    assert.deepEqual(await heldIn(k), [], `card ${card}`);
    store.full(null);
    await nextPage(k);
    assert.equal((await counts(k, 2)).written, 0, `card ${card}`);
  }
});

test('a turn that stops as it sets up, before it wrote what it took: typed words go back to the box, and a tap and a photo taken with them are let go with the card', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  const store = refusing(k);
  const half = k.agent.kokoro;
  // The read of the conversation at the turn's start fails, once: she became two halves, or one again, since.
  half.reread = () => { delete half.reread; return Promise.reject(new Error('The read failed.')); };
  half.transcript.half = 'kokoro';
  k.agent.typing(true); // so one turn takes all three
  k.agent.send('Q2 And the museum?', { typed: true });
  k.agent.send('Q3 Yes?', { chose: true });
  k.agent.send('', { photos: [{ path: PHOTO }] });
  await pause(20); // less than typing counts for
  assert.equal((await heldIn(k)).length, 3);
  k.agent.typing(false);
  await idleAtOnce(k, 1e6);
  assert.deepEqual([k.notices.map((/** @type {any} */ n) => n.title), store.back.map((x) => x.words), await heldIn(k)], [['Shiori stopped'], ['Q2 And the museum?'], []]);
  await nextPage(k);
  assert.deepEqual([(await eventsIn(k, ['msg.user'])).length, k.asked.length], [0, 0], 'no later page sends them');
});

test('a line a dead page held outlives a tidy-up of the next page, and that page too, if it dies before the line\'s turn', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  k.agent.send('Q1 a?');
  await idleAtOnce(k);
  k.agent.kokoro.holdLine({ text: 'Q2 And the museum?' }, k.trip);
  for (const n of [3, 4]) {
    k.agent.send(`Q${n} a?`);
    await idleAtOnce(k);
  }
  await nextPage(k, { idle: false, open: (a) => { a.typing(true); return a.open(k.trip); } }); // its turn waits for them, the line in it
  k.at.reply = () => ({ text: 'A summary.' });
  assert.equal(await k.agent.kokoro.compact('cold', { forced: true, keepTokens: 0 }), true);
  const [mark] = (await eventsIn(k, ['compaction'])).slice(-1);
  assert.ok((await eventsIn(k, ['msg.held'])).find((e) => e.data.text === 'Q2 And the museum?').seq <= mark.data.to, 'the line lies in what the summary covers');
  assert.equal((await counts(k, 2)).written, 0, 'no turn had it yet');
  await nextPage(k);
  assert.deepEqual(await counts(k, 2), ONCE);
});

test('typed words that end annai\'s card, refused by the phone, go back to the box and are let go; so do those that came with a spoken no the phone refused', async (t) => {
  useClock(t);
  for (const no of [false, true]) {
    const k = await kit(ONE, { kit: DICTATES });
    const store = refusing(k);
    store.full((/** @type {any} */ ev) => (no ? ev.type === 'heard' : ev.type === 'msg.user'));
    const said = k.agent.kokoro.confirm({ id: 'c1', wake: 'w-1' }, { question: 'Open Kyoto?', options: ['Open', 'Not now'], no: (/** @type {string} */ x) => (/^no\b/i.test(x) ? 'Not now' : null) });
    said.catch(() => {});
    await until(() => k.agent.kokoro.cardWaits);
    if (no) {
      k.agent.tap();
      await until(() => k.agent.state.name === 'listening', 5000);
      k.platform.dictation.say('No');
      await pause(10); // the card has it, and waits a moment for more (SETTLE_S)
    }
    k.agent.send('Q2 b?', { typed: true });
    await assert.rejects(said);
    await pause();
    assert.deepEqual([store.back.map((x) => x.words), await heldIn(k), store.tried.map((e) => e.type)], [['Q2 b?'], [], [no ? 'heard' : 'msg.user']], `with a no: ${no}`);
  }
});

/** A file handed to her, by its name. @param {string} name */
const handedFile = (name) => ({ path: `/trip/files/${name}.pdf`, type: 'application/pdf', name: `${name}.pdf`, new: true });
/** @param {string} name */
const noting = (name) => ({ calls: [{ name: 'write', input: { path: `/trip/notes/${name}.md`, content: name } }] });
/** She writes a note of what she was handed, and one for the dinner once Q3 asks for it. @param {string} half @param {any} has */
const filing = (half, has) => (half === 'koe' ? null : !has.calls.includes('booking') ? noting('booking') : has.lines.includes('Q3') && !has.calls.includes('dinner') ? noting('dinner') : null);
/** After the next page's turn, a line with nothing handed: that turn was h-2's, and nothing of it reaches the later line. @param {any} k @param {string} setup */
const theSecondIsCarried = async (k, setup) => {
  k.agent.send('Q3 And dinner at seven.');
  await idleAtOnce(k, 1e6);
  const notes = (await eventsIn(k, ['file.write'])).filter((e) => e.data.path.startsWith('/notes/')).map((e) => [e.data.path, e.data.handover ?? null]);
  assert.deepEqual(notes, [['/notes/booking.md', 'h-2'], ['/notes/dinner.md', null]], setup);
  // The Undo line stands under the last message that handed something: its Undo takes back the turn's work.
  assert.equal((await eventsIn(k, ['msg.user'])).findLast((e) => e.data.handover).data.handover, 'h-2', setup);
  assert.deepEqual([await undoable(k.store, k.trip, 'h-2'), await undoable(k.store, k.trip, 'h-1')], [true, false], setup);
};

test("two hand-overs, annai closed while the second waits: the turn that takes both up is the second's, under whose message Undo stands", async (t) => {
  useClock(t);
  for (const setup of Object.keys(SETUPS)) {
    const k = await kit(setup, { hang: () => true });
    k.agent.send('Q1 File this.', { typed: true, handed: [handedFile('a')], handover: 'h-1' });
    await until(() => k.asked.length > 0 || k.agent.koe?.busy, 5000);
    await pause(100);
    k.agent.send('Q2 And this.', { typed: true, handed: [handedFile('b')], handover: 'h-2' });
    await pause();
    await nextPage(k, { open: (a) => { k.at.reply = filing; return a.open(k.trip); } });
    await theSecondIsCarried(k, setup);
  }
});

test("two halves: a hand-over Koe writes as annai opens, taken with the restart: that turn is the new one's, and the old one is not owed past it", async (t) => {
  useClock(t);
  const k = await kit(TWO, { hang: (half) => half === 'kokoro' });
  k.agent.send('Q1 File this.', { typed: true, handed: [handedFile('a')], handover: 'h-1' });
  await until(() => k.asked.length === 1 && !k.agent.koe.busy, 5000);
  await nextPage(k, {
    open: async (a) => {
      k.at.reply = filing;
      await a.open(k.trip);
      // The plugins haven't started, so no turn has: Koe's line, written as a live voice writes one, is taken together with the restart.
      await a.koe.open(k.trip);
      await a.koe.logUser('Q2 And this.', [], { handed: [handedFile('b')], handover: 'h-2' });
    },
  });
  const taken = (await eventsIn(k, ['wake'])).filter((e) => e.data.half === 'kokoro').map((e) => e.data.reasons.map((/** @type {any} */ r) => r.kind));
  assert.deepEqual(taken.at(-1), ['restart', 'user'], 'one turn takes both');
  await theSecondIsCarried(k, TWO);
});

test('two halves, voice on: a line said to Koe while a held photo\'s line is being written, passed on by her, Kokoro\'s turn then failing and annai closed: the next page answers both, once', async (t) => {
  useClock(t);
  const k = await kit(ALOUD, { hang: () => true, kit: DICTATES });
  k.agent.send('Q1 Is Nepenthe open?');
  await until(() => k.asked.length > 0 || k.agent.koe?.busy, 5000);
  await pause(200);
  k.agent.send('Q2 This one?', { typed: true, photos: [{ path: PHOTO }] });
  await pause();
  let sent = false;
  let failed = false;
  const passedOn = async () => (await eventsIn(k, ['note'])).find((e) => e.data.from === 'koe' && /Q3/.test(e.data.text));
  const read = k.ws.read.bind(k.ws);
  // The next page writes the held line once its photo's copy is made; Koe hears Q3 meanwhile, says "One moment." and passes it on: only her note is Kokoro's to answer.
  k.ws.read = async (/** @type {any[]} */ ...a) => {
    if (!sent && String(a[1]).endsWith('p.webp') && k.agent.kokoro.turning) {
      sent = true;
      await say(k, 'Q3 and the zoo');
      while (!(await passedOn()) || k.agent.koe.busy) await pause(5);
      await pause();
    }
    return read(...a);
  };
  await nextPage(k, {
    idle: false,
    open: async (a) => {
      k.at.reply = (/** @type {string} */ half) => (half === 'kokoro' ? { error: 'network' } : null);
      k.at.hang = () => failed;
      a.on('event', (/** @type {any} */ e) => { failed ||= e.type === 'error' && e.data.half === 'kokoro'; });
      await a.open(k.trip);
    },
  });
  await until(() => failed, 60000);
  await pause(200);
  assert.ok((await passedOn()).seq < await seqOf(k, 2), 'Koe passed it on before her turn wrote the photo\'s line');
  await nextPage(k);
  assert.deepEqual([(await counts(k, 2)).answered, (await counts(k, 3)).answered], [1, 1]);
  const asked = k.asked.length;
  await nextPage(k);
  assert.deepEqual([asked > 0, k.asked.length], [true, 0], 'once');
});

test('two halves: a photo line written to Koe as annai\'s own turn sets up, another conversation opened while its copy is made: that turn, let go, doesn\'t settle it', async (t) => {
  useClock(t);
  const k = await kit(TWO);
  const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
  const ko = k.agent.kokoro;
  let ready = () => {};
  let go = () => {};
  const [setUp, copied] = [new Promise((r) => { ready = () => r(undefined); }), new Promise((r) => { go = () => r(undefined); })];
  let setting = false;
  let copying = false;
  const settings = ko.settings.bind(ko);
  ko.settings = async () => {
    if (!setting && ko.turning && (await eventsIn(k, ['wake'])).some((e) => e.data.half === 'kokoro')) { setting = true; await setUp; }
    return settings();
  };
  k.agent.wake({ kind: 'live', text: 'GPS is on: they are near Bixby Bridge' });
  await until(() => setting && !k.agent.koe.busy, 5000);
  const read = k.ws.read.bind(k.ws);
  k.ws.read = async (/** @type {any[]} */ ...a) => {
    if (!copying && String(a[1]).endsWith('p.webp')) { copying = true; await copied; }
    return read(...a);
  };
  const wrote = k.agent.koe.logUser('Q2 This one?', [{ path: PHOTO }], { scope: k.trip });
  await until(() => copying, 5000);
  const opened = k.agent.open(kyoto);
  go();
  const line = await wrote;
  await pause();
  ready();
  await opened;
  const left = (await eventsIn(k, ['error'])).find((e) => e.data.kind === 'left');
  assert.ok(left.data.to < line.seq, `let go: ${left.data.to}, the line: ${line.seq}`);
  await idleAtOnce(k, 1e6);
  assert.equal(k.asked.length, 0, 'and no turn in Kyoto for it');
  await k.agent.open(k.trip);
  await idleAtOnce(k, 1e6);
  assert.deepEqual(await counts(k, 2), ONCE);
});

/** Q2, a photo's line, typed to Koe, whose copy is being made until the function this gives back is called; that one waits for the line. @param {any} k */
const copying = async (k) => {
  let go = () => {};
  const copied = new Promise((r) => { go = () => r(undefined); });
  let begun = false;
  const read = k.ws.read.bind(k.ws);
  k.ws.read = async (/** @type {any[]} */ ...a) => {
    if (!begun && String(a[1]).endsWith('p.webp')) { begun = true; await copied; }
    return read(...a);
  };
  k.agent.send('Q2 This one?', { typed: true, photos: [{ path: PHOTO }] });
  await until(() => begun, 5000);
  return async () => {
    go();
    while (!(await eventsIn(k, ['msg.user'])).some((e) => /^Q2/.test(e.data.text))) await pause(5);
    await pause();
  };
};

for (const when of ['once it is open', 'as it opens']) {
  test(`a photo line typed to Koe, another conversation opened while its copy is made, which is done ${when}: Shiori has no turn there for it, and answers it on coming back`, async (t) => {
    useClock(t);
    const k = await kit(TWO);
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    // Owed there since a page before this one: shown as it opens.
    await k.agent.kokoro.log({ type: 'reminder.held', actor: 'system', data: { page: 'p-before', reminders: [{ watch: 'w-1', text: 'The gate closes at five.' }] } }, { scope: kyoto });
    k.agent.send('Q1 a?');
    await idleAtOnce(k, 1e6);
    k.asked.length = 0;
    const done = await copying(k);
    const remind = k.agent.kokoro.remind.bind(k.agent.kokoro);
    let shown = 0;
    k.agent.kokoro.remind = async (/** @type {any[]} */ ...a) => {
      if (!shown++ && when === 'as it opens') await done();
      return remind(...a);
    };
    const opened = k.agent.open(kyoto);
    await until(() => shown > 0, 5000);
    if (when !== 'as it opens') { await pause(100); await done(); }
    await opened;
    await idleAtOnce(k, 1e6);
    assert.deepEqual([k.asked.length, k.agent.kokoro.busy], [0, false], 'no turn in Kyoto');
    await k.agent.open(k.trip);
    await idleAtOnce(k, 1e6);
    assert.deepEqual(await counts(k, 2), ONCE);
    // Koe's running turn wrote it, not its queue: she is told of the switch all the same.
    assert.match(k.asked[0].heard, /Another conversation was opened before you answered/);
    assert.doesNotMatch(k.asked[0].heard, /annai restarted/);
  });
}

test('the same, with a line in the conversation that opens that she is at work on by then: that one is all she answers there, and she is done after it', async (t) => {
  useClock(t);
  const k = await kit(TWO, { hang: (half) => half === 'kokoro' });
  const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
  await k.agent.open(kyoto);
  k.agent.send('Q3 a?');
  await until(() => k.asked.length === 1 && !k.agent.koe.busy, 5000);
  await k.agent.open(k.trip);
  let answer = () => {};
  const answered = new Promise((r) => { answer = () => r(false); });
  k.asked.length = 0;
  k.at.hang = () => answered;
  const done = await copying(k);
  const opened = k.agent.open(kyoto);
  await until(() => k.asked.length === 1, 5000);
  await done();
  answer();
  await opened;
  await idleAtOnce(k, 1e6);
  assert.deepEqual([k.asked.length, k.agent.kokoro.busy, await counts(k, 3, kyoto)], [1, false, ONCE]);
  await k.agent.open(k.trip);
  await idleAtOnce(k, 1e6);
  assert.deepEqual(await counts(k, 2), ONCE);
});

// The Stop (spec §6.7) ends what she was doing. What they typed meanwhile "starts a new turn at once, with all of it", and is hers until that turn has answered. With two halves Koe has
// written that line before the Stop's record, which says so (`waits`).
/** She works on Q1, `lines` are typed meanwhile, then the Stop. @param {string} setup @param {string[]} [lines] @param {any} [more] */
const stoppedWith = async (setup, lines = ['Q2 And the museum?'], more = {}) => {
  const k = await kit(setup, { hang: (half) => half === 'kokoro', ...more });
  k.agent.send('Q1 a?', { typed: true });
  await until(() => k.asked.length === 1 && !k.agent.koe?.busy, 5000);
  await pause(100);
  for (const line of lines) {
    k.agent.send(line, { typed: true });
    await pause(200);
    await until(() => !k.agent.koe?.busy, 5000);
  }
  k.agent.stop();
  return k;
};
/** Whether these words stand in this order in what she read. */
const inOrder = (/** @type {string} */ heard, /** @type {string[]} */ ...words) => words.map((x) => heard.indexOf(x)).every((at, i, all) => at >= 0 && (!i || at > all[i - 1]));

for (const [setup, how] of [ONE, TWO, ALOUD].flatMap((s) => ['closed', 'left'].map((h) => [s, h]))) {
  test(`a line typed while she works, then her Stop, and annai ${how === 'closed' ? 'closed' : 'left for another conversation'} before that line's own turn has answered: it is answered on coming back, once (${setup})`, async (t) => {
    useClock(t);
    const k = await stoppedWith(setup);
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    await until(() => k.asked.length === 2, 5000);
    assert.ok(inOrder(k.asked[1].heard, 'Q1', STOP_LINE, 'Q2'), `its own turn began at once, and only the line before the Stop reads as dropped: ${k.asked[1].heard}`);
    const live = linesOf(k.agent.kokoro.transcript.messages);
    assert.deepEqual(live, linesOf((await Transcript.load(k.store, k.trip, { half: setup === ONE ? 'one' : 'kokoro' })).messages), 'and the log reads the same');
    if (how === 'closed') await nextPage(k);
    else {
      await k.agent.open(kyoto);
      k.at.hang = () => false;
      k.asked.length = 0;
      await k.agent.open(k.trip);
      await idleAtOnce(k, 1e6);
    }
    assert.deepEqual(await counts(k, 2), ONCE);
    assert.ok(inOrder(k.asked[0].heard, 'Q1', STOP_LINE, 'Q2'), k.asked[0].heard);
    await nextPage(k);
    assert.equal(k.asked.length, 0, 'once');
  });
}

test('two lines typed while she works, then her Stop: both are hers still, in one turn, and neither reads as dropped', async (t) => {
  useClock(t);
  for (const setup of [TWO, ALOUD]) {
    const k = await stoppedWith(setup, ['Q2 And the museum?', 'Q3 And the zoo?']);
    await until(() => k.asked.length === 2, 5000);
    await nextPage(k);
    assert.ok(inOrder(k.asked[0].heard, 'Q1', STOP_LINE, 'Q2', 'Q3'), `${setup}: ${k.asked[0].heard}`);
    assert.deepEqual([await counts(k, 2), await counts(k, 3)], [ONCE, ONCE], setup);
  }
});

test('a Stop with nothing sent meanwhile, one after the line has its own turn, and one before a typed line\'s turn has begun: all of it is over, and the next page asks nothing', async (t) => {
  useClock(t);
  /** @type {[string, (setup: string) => Promise<any>][]} */
  const stops = [
    ['nothing sent meanwhile', (setup) => stoppedWith(setup, [])],
    ['a second Stop, in the line\'s own turn', async (setup) => {
      const k = await stoppedWith(setup);
      await until(() => k.asked.length === 2, 5000);
      k.agent.stop();
      return k;
    }],
    ['still gathering', async (setup) => {
      const k = await kit(setup);
      k.agent.typing(true);
      k.agent.send('Q1 a?', { typed: true });
      await pause(20); // less than typing counts for
      await until(() => !k.agent.koe?.busy, 5000);
      assert.equal(k.asked.length, 0);
      k.agent.stop();
      k.agent.typing(false);
      return k;
    }],
  ];
  for (const [what, stop] of stops) {
    for (const setup of [ONE, TWO, ALOUD]) {
      const k = await stop(setup);
      await idleAtOnce(k, 1e6);
      const last = (await eventsIn(k, ['error'])).filter((e) => e.data.kind === 'stopped' && e.data.half !== 'koe').at(-1);
      assert.ok(last && !('waits' in last.data), `${setup}, ${what}: ${JSON.stringify(last?.data)}`);
      await nextPage(k);
      assert.deepEqual([k.asked.length, (await counts(k, 1)).answered], [0, 0], `${setup}, ${what}`);
    }
  }
});

test("two halves, voice on: Kokoro's answer that waits for Koe is no line of theirs, so Koe's own Stop settles it as before", async (t) => {
  useClock(t);
  let answer = () => {};
  const answered = new Promise((r) => { answer = () => r(false); });
  const k = await kit(ALOUD, { hang: (half, has) => (half === 'kokoro' ? (has.lines.includes('Q2') ? true : answered) : has.lines.includes('Q2')) });
  k.agent.send('Q1 a?', { typed: true });
  await until(() => k.asked.length === 1 && !k.agent.koe.busy, 5000);
  k.agent.send('Q2 b?', { typed: true });
  await until(() => k.agent.koe.turning, 5000);
  await pause(200);
  answer();
  while (!(await eventsIn(k, ['note'])).some((e) => e.data.from === 'kokoro')) await pause(5);
  await pause();
  k.agent.stop();
  await pause(200);
  const koes = (await eventsIn(k, ['error'])).filter((e) => e.data.kind === 'stopped' && e.data.half === 'koe');
  assert.deepEqual(koes.map((e) => 'waits' in e.data), [false]);
});

test('two halves: a line typed while the conversation is tidied up before her first answer, so her request holds it, then a look-up, her Stop, and annai closed: it is answered on coming back, and she isn\'t told to go on with the stopped turn', async (t) => {
  useClock(t);
  const k = await kit(TWO, { kit: { models: [{ contextWindow: 1_000_000 }], utility: [{ text: 'They said hello.' }] } });
  await updateAppSettings(k.ws, { shiori: { compaction: { threshold: 0.001 } } });
  let hung = () => {};
  const running = new Promise((r) => { hung = () => r(undefined); });
  k.registry.add('test', 'tool', { name: 'hang', description: 'Never ends.', input: { type: 'object' }, run: () => { hung(); return new Promise(() => {}); } });
  for (const n of [5, 6, 7, 8]) { k.agent.send(`Q${n} a?`, { typed: true }); await idleAtOnce(k, 1e6); }
  await pause(3 * 3_600_000); // the cache is cold: housekeeping runs before her first request
  k.asked.length = 0;
  let tidying = false;
  let go = () => {};
  const gate = new Promise((r) => { go = () => r(undefined); });
  k.at.hang = async (/** @type {string} */ half) => { if (half === 'kokoro' && !tidying) { tidying = true; await gate; } return false; };
  k.at.reply = (/** @type {string} */ half, /** @type {any} */ has) => (half !== 'kokoro' ? null : k.asked.length === 1 ? { text: 'A summary.' } : !has.calls.includes('hang') ? { calls: [{ name: 'hang', input: {} }] } : null);
  k.agent.send('Q1 a?', { typed: true });
  await until(() => tidying, 60000);
  k.agent.send('Q2 And the museum?', { typed: true });
  while (!(await eventsIn(k, ['msg.user'])).some((e) => /^Q2/.test(e.data.text))) await pause(5);
  await pause(200);
  go();
  await running;
  assert.ok(k.asked[1].lines.includes('Q2'), 'her request holds it, though it still waits for a turn');
  k.at.hang = (/** @type {string} */ half) => half === 'kokoro';
  k.agent.stop();
  await until(() => k.asked.length === 3, 60000);
  await nextPage(k);
  assert.deepEqual(await counts(k, 2), ONCE);
  const restart = (await eventsIn(k, ['wake'])).flatMap((e) => e.data.reasons).find((/** @type {any} */ r) => r.kind === 'restart');
  assert.doesNotMatch(restart.text, /in the middle of your turn/);
});

// A file added while she works (Add in its Files, a share, a drop) waits in memory as a line does, so it is held as one is: `msg.held` with `kind: 'file'` and its `files`.
// Its `wake` record is written where a turn takes it, as before, and lets the held copy go.
const FERRY = '/files/ferry.pdf';
const HOTEL = '/files/hotel.pdf';
/** How often the chat draws "Shiori woke to look at…" for a file: once for each wake that isn't Kokoro's (talk.js). @param {any} k @param {string} [scope] */
const drawn = async (k, scope) => (await eventsIn(k, ['wake'], scope)).filter((e) => e.data.half !== 'kokoro' && e.data.reasons.some((/** @type {any} */ r) => r.kind === 'file')).length;
/** They add a file to the open conversation, as bring-in.js does. @param {any} k @param {string} [path] */
const addFile = async (k, path = FERRY) => {
  await k.ws.write(k.trip, path, new TextEncoder().encode('%PDF'), { author: 'user', type: 'application/pdf' });
  await k.agent.wake({ kind: 'file', scope: k.trip, files: [path], text: `The user added a file: /trip${path}` });
};
/** Her turns' records (not Koe's) that a file woke, each as its files. @param {any} k @returns {Promise<string[][]>} */
const wokeFor = async (k) => (await eventsIn(k, ['wake'])).filter((e) => e.data.half !== 'koe')
  .map((e) => e.data.reasons.flatMap((/** @type {any} */ r) => (r.kind === 'file' ? r.files : []))).filter((files) => files.length);
/** Which of her requests name each file. @param {any} k @param {string[]} paths */
const naming = (k, ...paths) => k.asked.flatMap((/** @type {any} */ x, /** @type {number} */ i) => (paths.every((p) => x.heard.includes(p)) ? [i] : []));

for (const setup of Object.keys(SETUPS)) {
  test(`two files added one after the other while she works, and annai closed: Files says they wait, and the next page's one turn reads both, once (${setup})`, async (t) => {
    useClock(t);
    // Koe answers and is done with her own wake for them: only the half that reads files lets them go.
    const k = await kit(setup, { hang: (half) => half === 'kokoro' });
    k.agent.send('Q1 a?');
    await until(() => k.asked.length === 1, 5000);
    await addFile(k);
    await addFile(k, HOTEL);
    await pause(200);
    assert.deepEqual(await filesToRead(k.store, k.trip), [FERRY, HOTEL], 'Files says they wait');
    assert.deepEqual(await wokeFor(k), [], 'she has not woken for them, and the chat says nothing yet');
    const theirs = (await eventsIn(k, ['msg.user'])).length;
    await nextPage(k);
    assert.deepEqual(naming(k, FERRY, HOTEL)[0], 0, 'her first request names both');
    assert.deepEqual(await wokeFor(k), [[FERRY, HOTEL]], 'one turn, one line in the chat');
    assert.equal((await eventsIn(k, ['msg.user'])).length, theirs, 'no line of theirs is made of them');
    assert.deepEqual([await filesToRead(k.store, k.trip), await heldIn(k)], [[], []]);
    await nextPage(k);
    assert.equal(k.asked.length, 0, 'nobody wakes again');
  });

  test(`a file added while she works, on a page that stays open: the log and her requests are as they were, but for the held copy (${setup})`, async (t) => {
    useClock(t);
    let go = () => {};
    const gate = new Promise((r) => { go = () => r(false); });
    let first = true;
    const k = await kit(setup, { hang: (half) => { if (half !== 'kokoro' || !first) return false; first = false; return gate; } });
    k.agent.send('Q1 a?');
    await until(() => !first, 5000);
    await addFile(k);
    await addFile(k, HOTEL);
    await pause(200);
    const before = (await eventsIn(k, ['wake'])).filter((e) => e.data.half !== 'koe').length;
    assert.deepEqual([before, await filesToRead(k.store, k.trip)], [1, [FERRY, HOTEL]]);
    go();
    await idleAtOnce(k, 1e6);
    assert.deepEqual([naming(k, FERRY, HOTEL), k.asked.length, await wokeFor(k)], [[1], 2, [[FERRY, HOTEL]]], 'one more turn, for both');
    const wakes = (await eventsIn(k, ['wake'])).filter((e) => e.data.half !== 'koe');
    assert.deepEqual([wakes.length, wakes[1].data.reasons.map((/** @type {any} */ r) => Object.keys(r).join())], [2, ['kind,text,files', 'kind,text,files']], 'her record as it was, with no key more');
    const held = (await eventsIn(k, ['msg.held'])).filter((e) => !/^Q/.test(e.data.text ?? ''));
    assert.deepEqual(held.map((e) => [e.actor, e.data.kind ?? null, e.data.files ?? null]), [['system', 'file', [FERRY]], ['system', 'file', [HOTEL]], ['user', null, null], ['user', null, null]]);
    assert.deepEqual([await filesToRead(k.store, k.trip), await heldIn(k), k.notices], [[], [], []]);
    await nextPage(k);
    assert.equal(k.asked.length, 0);
  });
}

test('a file whose held copy the phone refuses goes on as it did, with no card; one whose wake it refuses is told once, Files says it waits also after a turn of hers, and the next page reads it', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    const k = await kit(setup);
    const store = refusing(k);
    store.full((/** @type {any} */ ev) => ev.type === 'msg.held');
    await addFile(k);
    await idleAtOnce(k, 1e6);
    assert.deepEqual([await wokeFor(k), k.notices, await filesToRead(k.store, k.trip)], [[[FERRY]], [], []], setup);
    const w = await kit(setup);
    const full = refusing(w);
    full.full((/** @type {any} */ ev) => ev.type === 'wake' && ev.data.half !== 'koe');
    await addFile(w);
    await idleAtOnce(w, 1e6);
    assert.deepEqual([w.notices.length, w.asked.length, await filesToRead(w.store, w.trip)], [1, 0, [FERRY]], `${setup}: Files still says it waits`);
    full.full(null);
    w.agent.send('Q1 a?'); // her turn reads past the held record, and doesn't have the file
    await idleAtOnce(w, 1e6);
    assert.deepEqual([w.asked.length > 0, naming(w, FERRY), await filesToRead(w.store, w.trip)], [true, [], [FERRY]], `${setup}: it waits all the same`);
    await nextPage(w);
    assert.deepEqual([await wokeFor(w), await filesToRead(w.store, w.trip)], [[[FERRY]], []], setup);
    await nextPage(w);
    assert.equal(w.asked.length, 0, setup);
  }
});

test('a file added while she works that is gone by the next opening, removed or moved to another trip: Files says nothing waits, and one turn is told of it, once', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) for (const how of ['removed', 'moved']) {
    const k = await working(setup);
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    await addFile(k);
    await pause();
    if (how === 'moved') await moveFile(k.ws, { scope: k.trip, path: FERRY }, kyoto, { author: 'user' });
    else await k.ws.delete(k.trip, FERRY, { author: 'user' });
    assert.deepEqual(await filesToRead(k.store, k.trip), [], `${setup}, ${how}`);
    await nextPage(k);
    assert.deepEqual(await wokeFor(k), [[FERRY]], `${setup}, ${how}: one turn`);
    await nextPage(k);
    assert.equal(k.asked.length, 0, `${setup}, ${how}`);
  }
});

test("only what they sent and files are held: a plugin's wake is not, and a line's record says no kind", async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    const k = await working(setup);
    k.agent.wake({ kind: 'plugin', plugin: 'tides', text: 'a tide' });
    await pause();
    assert.deepEqual((await eventsIn(k, ['msg.held'])).map((e) => [e.data.text, 'kind' in e.data]), [['Q1 Is Nepenthe open?', false]], setup);
  }
});

test('a file added as annai starts, before its plugins are there, is held at once, and the next page reads it', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    const k = await kit(setup, { kit: { ready: new Promise(() => {}) } });
    await addFile(k);
    await pause();
    assert.deepEqual(await filesToRead(k.store, k.trip), [FERRY], setup);
    await nextPage(k);
    assert.deepEqual([await wokeFor(k), await filesToRead(k.store, k.trip)], [[[FERRY]], []], setup);
  }
});

test('a file added while she works, then another conversation opened: it is written into its own, its held copy let go there, and read once on coming back', async (t) => {
  useClock(t);
  for (const setup of [ONE, TWO]) {
    const k = await kit(setup, { hang: (half) => half === 'kokoro' });
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    k.agent.send('Q1 a?');
    await until(() => k.asked.length === 1, 5000);
    await addFile(k);
    await pause(200);
    k.at.hang = () => false;
    await k.agent.open(kyoto);
    await idleAtOnce(k, 1e6);
    assert.deepEqual([await wokeFor(k), await heldIn(k), await filesToRead(k.store, k.trip), (await eventsIn(k, ['msg.held'], kyoto)).length], [[[FERRY]], [], [FERRY], 0], setup);
    assert.equal(await drawn(k), 1, setup);
    await nextPage(k);
    assert.deepEqual([await wokeFor(k), await filesToRead(k.store, k.trip)], [[[FERRY]], []], setup);
    await nextPage(k);
    assert.equal(k.asked.length, 0, setup);
  }
});

// A line still in Koe's queue as a conversation is left is written into it by Koe's half: annai did not restart, whoever wrote it.
for (const setup of [TWO, ALOUD]) {
  test(`a line Koe still held as another conversation is opened: coming back, she is told of that, not that annai restarted (${setup})`, async (t) => {
    useClock(t);
    const k = await kit(setup);
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    k.at.hang = (half) => half === 'koe';
    k.agent.send('Q1 a?', { typed: true });
    await until(() => k.koeAsked.length === 1, 5000);
    k.agent.send('Q2 b?', { typed: true });
    await pause(200);
    k.at.hang = () => false;
    await k.agent.open(kyoto);
    await idleAtOnce(k, 1e6);
    k.asked.length = 0;
    await k.agent.open(k.trip);
    await idleAtOnce(k, 1e6);
    assert.match(k.asked[0].heard, /Another conversation was opened before you answered/);
    assert.doesNotMatch(k.asked[0].heard, /annai restarted/);
  });
}

// Coming back, Koe stands down while Kokoro takes up what she owes: why the conversation was left is kept for Koe's own line, taken up at a later return.
for (const setup of [TWO, ALOUD]) {
  test(`a line Koe takes up only at a second return to its conversation is told of the switch, not that annai restarted (${setup})`, async (t) => {
    useClock(t);
    const k = await kit(setup, { hang: () => true });
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    k.agent.send('Q1 a?', { typed: true });
    await until(() => k.koeAsked.length === 1 && k.asked.length === 1, 5000);
    await pause(100);
    k.at.hang = () => false;
    k.at.reply = (/** @type {string} */ half) => (half === 'kokoro' ? { calls: [S] } : null); // she says nothing of it, so Koe still owes it
    for (let n = 0; n < 2; n++) {
      await k.agent.open(kyoto);
      await idleAtOnce(k, 1e6);
      k.koeAsked.length = 0;
      await k.agent.open(k.trip);
      await idleAtOnce(k, 1e6);
      assert.equal(k.koeAsked.length, n, 'Koe takes nothing at the first return');
    }
    assert.match(k.koeAsked[0].woke, /^Another conversation was opened before you answered/);
  });
}

// With two halves a file added while Koe is busy waits in its queue, and in Kokoro's too while she is busy (not read by then). A conversation left writes each half's copy into it, marked as one written in its turn is.
for (const setup of [TWO, ALOUD]) for (const read of [true, false]) {
  test(`a file added while Koe is busy, the conversation then left: she is told of it once, and it is in what Koe reads (${read ? 'read by her before' : 'not read by then'}; ${setup})`, async (t) => {
    useClock(t);
    const k = await kit(setup, { hang: (half) => half === 'koe' || !read });
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    k.agent.send('Q1 a?');
    await until(() => k.koeAsked.length === 1, 5000);
    if (!read) await until(() => k.asked.length === 1, 5000).then(() => pause(200)); // her turn has begun too, so the file waits in both queues
    await addFile(k);
    await pause(200);
    k.at.hang = () => false;
    await k.agent.open(kyoto);
    await idleAtOnce(k, 1e6);
    assert.deepEqual(await filesToRead(k.store, k.trip), read ? [] : [FERRY]);
    k.asked.length = k.koeAsked.length = 0;
    await k.agent.open(k.trip);
    await idleAtOnce(k, 1e6);
    assert.deepEqual([k.asked.map((/** @type {any} */ x) => x.heard.split(FERRY).length - 1), await filesToRead(k.store, k.trip)], [read ? [] : [1], []]);
    // Koe owes nothing for the file, which she doesn't read: with voice off she is not woken. With voice on she takes up the line of theirs that was cut, or says Kokoro's note.
    const koeWoke = setup === TWO ? [] : [read ? 'Another conversation was opened before you answered' : 'a note from Kokoro'];
    assert.deepEqual(k.koeAsked.map((/** @type {any} */ x) => x.woke.split('.')[0]), koeWoke);
    assert.equal(await drawn(k), 1);
    const koes = (await Transcript.load(k.store, k.trip, { half: 'koe' })).messages;
    assert.match(linesOf(koes).join('\n'), /added a file: \/trip\/files\/ferry\.pdf/);
  });
}

for (const setup of [ONE, TWO, ALOUD]) {
  test(`a file added to a trip that isn't open: its line stands in that trip's chat (${setup})`, async (t) => {
    useClock(t);
    const k = await kit(setup);
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    await k.ws.write(kyoto, FERRY, new TextEncoder().encode('%PDF'), { author: 'user', type: 'application/pdf' });
    await k.agent.wake({ kind: 'file', scope: kyoto, files: [FERRY], text: `The user added a file: /trip${FERRY}` });
    await idleAtOnce(k, 1e6);
    assert.equal(await drawn(k, kyoto), 1);
  });
}

// A recap asked aloud is Koe's alone (Halves.wake): written into a conversation that was left, it keeps no mark, so Kokoro takes it from there.
for (const setup of [TWO, ALOUD]) {
  test(`the recap asked aloud while both are busy, the conversation then left: back, it is told, once (${setup})`, async (t) => {
    useClock(t);
    const k = await kit(setup, { hang: () => true });
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    k.agent.send('Q1 a?');
    await until(() => k.koeAsked.length === 1, 5000);
    await pause(200);
    k.agent.wake({ kind: 'recap', aloud: true, text: 'TELLRECAP' });
    await pause(200);
    k.at.hang = () => false;
    await k.agent.open(kyoto);
    await idleAtOnce(k, 1e6);
    k.asked.length = k.koeAsked.length = 0;
    await k.agent.open(k.trip);
    await idleAtOnce(k, 1e6);
    const has = (/** @type {any} */ x) => x.heard.includes('TELLRECAP');
    assert.deepEqual([k.asked.filter(has).length, k.koeAsked.filter(has).length], [1, 0]);
    await k.agent.open(kyoto);
    await idleAtOnce(k, 1e6);
    k.asked.length = k.koeAsked.length = 0;
    await k.agent.open(k.trip);
    await idleAtOnce(k, 1e6);
    assert.deepEqual([k.asked.length, k.koeAsked.length], [0, 0]);
  });
}

// The recap is written apart from what waited beside it (#keepWakes): a file keeps Koe's mark, or Kokoro, who has it already, reads it as new again.
for (const setup of [TWO, ALOUD]) {
  test(`a file added and the recap asked aloud while both are busy, the conversation then left: back, the recap is told, and Kokoro has the file once (${setup})`, async (t) => {
    useClock(t);
    const k = await kit(setup, { hang: () => true });
    const kyoto = await createTrip(k.ws, { title: 'Kyoto' });
    k.agent.send('Q1 a?');
    await until(() => k.koeAsked.length === 1 && k.asked.length === 1, 5000);
    await pause(200);
    await addFile(k);
    k.agent.wake({ kind: 'recap', aloud: true, text: 'TELLRECAP' });
    await pause(200);
    k.at.hang = () => false;
    await k.agent.open(kyoto);
    await idleAtOnce(k, 1e6);
    k.asked.length = k.koeAsked.length = 0;
    await k.agent.open(k.trip);
    await idleAtOnce(k, 1e6);
    const has = (/** @type {any} */ x) => x.heard.includes('TELLRECAP');
    assert.deepEqual([k.asked.filter(has).length, k.koeAsked.filter(has).length, k.asked[0].heard.split(FERRY).length - 1], [1, 0, 1]);
  });
}

test('a file no turn has taken, in what a tidy-up covers, is read on the next page', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  k.agent.send('Q1 a?');
  await idleAtOnce(k);
  await k.ws.write(k.trip, FERRY, new TextEncoder().encode('%PDF'), { author: 'user', type: 'application/pdf' });
  k.agent.kokoro.holdLine({ kind: 'file', files: [FERRY], text: `The user added a file: /trip${FERRY}` }, k.trip);
  for (const n of [3, 4]) {
    k.agent.send(`Q${n} a?`);
    await idleAtOnce(k);
  }
  k.at.reply = () => ({ text: 'A summary.' });
  assert.equal(await k.agent.kokoro.summarizeNow(), 'done');
  const [mark] = (await eventsIn(k, ['compaction'])).slice(-1);
  assert.ok((await eventsIn(k, ['msg.held'])).find((e) => e.data.kind === 'file').seq <= mark.data.to, 'it lies in what the summary covers');
  const theirs = (await eventsIn(k, ['msg.user'])).length;
  await nextPage(k);
  assert.deepEqual([await wokeFor(k), (await eventsIn(k, ['msg.user'])).length], [[[FERRY]], theirs]);
});

test('a Stop during a tidy-up writes down a file that waited behind it: her next turn has it, and Files says until then that it waits', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  for (const n of [1, 3, 4]) {
    k.agent.send(`Q${n} a?`);
    await idleAtOnce(k);
  }
  k.at.hang = () => true;
  k.asked.length = 0;
  void k.agent.kokoro.summarizeNow().catch(() => {});
  await until(() => k.asked.length === 1, 5000);
  await addFile(k);
  await pause();
  k.agent.stop();
  k.at.hang = () => false;
  await idleAtOnce(k, 1e6);
  assert.deepEqual([await wokeFor(k), await heldIn(k), await filesToRead(k.store, k.trip), k.asked.length], [[[FERRY]], [], [FERRY], 1], 'written, nothing answers it, and it waits');
  k.asked.length = 0;
  k.agent.send('Q5 a?');
  await idleAtOnce(k, 1e6);
  assert.deepEqual([naming(k, FERRY), await filesToRead(k.store, k.trip)], [[0], []], 'one question more: she has it');
  assert.ok(inOrder(k.asked[0].heard, STOP_LINE, FERRY, 'Q5'), `below the line that drops what they asked: ${k.asked[0].heard}`);
  await nextPage(k);
  assert.deepEqual([k.asked.length, await wokeFor(k)], [0, [[FERRY]]], 'and no later page wakes for it');
});

test('a held file that an older annai held again as a line of theirs, and sent, waits no more', async (t) => {
  useClock(t);
  const k = await kit(ONE);
  const { record } = await import('../../src/core/agent/log.js');
  const text = `The user added a file: /trip${FERRY}`;
  await k.ws.write(k.trip, FERRY, new TextEncoder().encode('%PDF'), { author: 'user', type: 'application/pdf' });
  const put = (/** @type {string} */ type, /** @type {any} */ data) => record(k.store, k.trip, { type, actor: 'user', data: { line: 'l-f', ...data }, texts: [['text', text]], now: Date.now() });
  await put('msg.held', { page: 'p-old', kind: 'file', files: [FERRY] });
  assert.deepEqual(await filesToRead(k.store, k.trip), [FERRY]);
  await put('msg.held', { page: 'p-older', files: [FERRY] });
  await put('msg.user', {});
  assert.deepEqual(await filesToRead(k.store, k.trip), []);
});

test("with Koe · Live a file added while Kokoro works is held, and the next page reads it, once", async (t) => {
  /** @type {any} */
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.2) }], { hold: () => new Promise(() => {}) });
  t.after(() => { k.agent.kokoro.interrupt(); return k.done(); }); // the request that never answers has a limit of its own: ended, it keeps no timer
  await k.voice.unlock();
  k.agent.send('Q1 a?');
  await soon(async () => k.requests.length > 0 && (await eventsIn(k, ['out.speak'])).length === 1, 5000); // her request is out, and never answered
  await addFile(k);
  await soon(async () => (await filesToRead(k.store, k.trip)).length === 1, 5000);
  assert.equal(k.agent.koeState, 'live');
  assert.deepEqual(await wokeFor(k), []);
  k.agent.leaving(true);
  k.agent.hush('away');
  for (const half of [k.agent.kokoro, k.agent.koe]) half.store = GONE;
  /** @type {any[]} */
  const asked = [];
  const llm = { ...k.llm };
  k.llm.call = () => new Promise(() => {}); // the old page makes no other
  k.llm.types().get('scripted').run = async function* (/** @type {any} */ { request }) {
    asked.push(holds(request).heard);
    yield { type: 'tool_call', id: `n${asked.length}`, ...S };
    yield { type: 'usage', usage: { input: 1, output: 1 } };
    yield { type: 'stop', reason: 'tool' };
  };
  const opened = async () => {
    asked.length = 0;
    const next = new Halves({ store: k.store, ws: k.ws, llm, registry: k.registry, codec: k.codec, timeZone: () => 'UTC', secondMs: 10 });
    next.addLoopTools(selfTools(next.kokoro));
    await next.open(k.trip);
    await idleAtOnce({ agent: next }, 1e6);
    next.hush('away');
    return asked.filter((x) => x.includes(FERRY)).length;
  };
  assert.ok(await opened() > 0, 'she is told of it');
  assert.deepEqual([await wokeFor(k), await filesToRead(k.store, k.trip)], [[[FERRY]], []]);
  assert.deepEqual([await opened(), (await wokeFor(k)).length, asked.length], [0, 1, 0], 'once');
});

// Several files added at once are each held as they are kept, under one id that the wake then has: annai closed partway leaves those already kept to the next page.
/** A file of an add; `stuck`: its bytes never come, as when the page is closed while it is kept. @param {string} name @param {{ stuck?: boolean }} [o] */
const picked = (name, { stuck = false } = {}) => {
  const file = new File(['%PDF'], name, { type: 'application/pdf' });
  return stuck ? Object.assign(file, { arrayBuffer: () => new Promise(() => {}) }) : file;
};
/** What an add is given in the app. @param {any} k @param {any} [llm] */
const adding = (k, llm = k.llm) => ({ ws: k.ws, store: k.store, agent: k.agent, llm });

for (const setup of [ONE, TWO]) {
  for (const when of ['while the third is kept', 'once both are kept, before she is woken']) {
    test(`files added at once, annai closed ${when}: Files says the two kept wait, and the next page's one turn reads both, once (${setup})`, async (t) => {
      useClock(t);
      const k = await kit(setup);
      const three = when === 'while the third is kept';
      const ctx = three ? adding(k) : { ...adding(k), agent: { holdLine: k.agent.holdLine.bind(k.agent), wake: () => new Promise(() => {}) } };
      void bringIn(ctx, k.trip, [picked('ferry.pdf'), picked('hotel.pdf'), ...(three ? [picked('bus.pdf', { stuck: true })] : [])]);
      await pause(200);
      assert.deepEqual([await filesToRead(k.store, k.trip), await wokeFor(k), k.asked.length], [[FERRY, HOTEL], [], 0], 'not woken yet, and Files says they wait');
      await nextPage(k);
      assert.deepEqual([naming(k, FERRY, HOTEL)[0], await wokeFor(k), await filesToRead(k.store, k.trip)], [0, [[FERRY, HOTEL]], []]);
      await nextPage(k);
      assert.equal(k.asked.length, 0);
    });
  }

  test(`annai closed while the first of the files is kept: nothing is held, and nobody wakes (${setup})`, async (t) => {
    useClock(t);
    const k = await kit(setup);
    void bringIn(adding(k), k.trip, [picked('ferry.pdf', { stuck: true })]);
    await pause(200);
    assert.deepEqual([(await eventsIn(k, ['msg.held'])).length, await filesToRead(k.store, k.trip)], [0, []]);
    await nextPage(k);
    assert.equal(k.asked.length, 0);
  });

  test(`a saved mail with a photo, annai closed as the photo is kept: Files says the mail and its document wait, and the next page's one turn reads both, once (${setup})`, async (t) => {
    useClock(t);
    const k = await kit(setup);
    const attached = (/** @type {string} */ name, /** @type {string} */ type, /** @type {string} */ bytes) => [
      '--xx', `Content-Type: ${type}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', btoa(bytes)];
    const mail = ['From: Hotel <desk@example.com>', 'Subject: Booking', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="xx"', '', '--xx', 'Content-Type: text/plain', '', 'Your booking',
      ...attached('voucher.pdf', 'application/pdf', '%PDF'), ...attached('map.jpg', 'image/jpeg', '\xff\xd8\xff\xe0'), '--xx--', ''].join('\r\n');
    // The page is closed as the photo is kept: its write never ends.
    const ws = new Proxy(k.ws, { get: (/** @type {any} */ w, p) => (p === 'write' ? (/** @type {any[]} */ ...a) => (String(a[3]?.type).startsWith('image/') ? new Promise(() => {}) : w.write(...a)) : typeof w[p] === 'function' ? w[p].bind(w) : w[p]) });
    void bringIn({ ...adding(k), ws }, k.trip, [new File([mail], 'booking.eml', { type: 'message/rfc822' })]);
    await pause(200);
    const both = ['/files/booking.eml', '/files/voucher.pdf'];
    assert.deepEqual([await filesToRead(k.store, k.trip), k.asked.length], [both, 0]);
    await nextPage(k);
    assert.deepEqual([naming(k, ...both)[0], await wokeFor(k), await filesToRead(k.store, k.trip)], [0, [both], []]);
    await nextPage(k);
    assert.equal(k.asked.length, 0);
  });

  test(`several files added on a page that stays open: she is woken once for all, and no held copy is left to the next page (${setup})`, async (t) => {
    useClock(t);
    const k = await kit(setup);
    await bringIn(adding(k), k.trip, [picked('ferry.pdf'), picked('hotel.pdf')]);
    await idleAtOnce(k, 1e6);
    assert.deepEqual([k.asked.length, naming(k, FERRY, HOTEL), await wokeFor(k), await heldIn(k), await filesToRead(k.store, k.trip)], [1, [0], [[FERRY, HOTEL]], [], []]);
    assert.equal(new Set((await eventsIn(k, ['msg.held'])).map((e) => e.data.line)).size, 1, 'one id for all its copies');
    await nextPage(k);
    assert.equal(k.asked.length, 0);
  });
}

test("a drop's add cut off is held as Files' is; a share's is not, as its inbox brings its files back; nor is anything with no model set", async (t) => {
  useClock(t);
  const had = globalThis.caches;
  t.after(() => { globalThis.caches = had; });
  globalThis.caches = /** @type {any} */ ({ open: async () => ({ delete: async () => true }) });
  const noModel = { config: async () => ({ roles: { main: { models: [] } } }) };
  for (const [what, key, llm, waits] of /** @type {[string, string | null, any, string[]][]} */ ([
    ['dropped', null, undefined, [FERRY]], ['shared', '/inbox/ferry.pdf', undefined, []], ['dropped, with no model set', null, noModel, []],
  ])) {
    const k = await kit(ONE);
    void addLeft(adding(k, llm), k.trip, [{ key: /** @type {any} */ (key), file: picked('ferry.pdf') }, { key: /** @type {any} */ (key), file: picked('hotel.pdf', { stuck: true }) }]);
    await pause(200);
    assert.deepEqual([await filesToRead(k.store, k.trip), (await eventsIn(k, ['msg.held'])).length > 0], [waits, waits.length > 0], what);
  }
});

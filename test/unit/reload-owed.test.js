// What annai still owes the traveller after a phone closed it. A talk is run again and again, the page dying (its store answers nothing more) as soon as one entry of its
// log is written, each entry in turn, and annai is opened twice as main.js opens it, its plugins starting after: each question in the log is answered at the first
// opening, and twice only where its line was written and not yet said. The models are functions of what their requests hold, as a sensible Koe and Kokoro.
// Then the cases of a Koe that is live, or that has no chat model, and what Koe's reading of the log takes to be still owed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce } from './agent-kit.js';
import { liveKit, tone, soon, ARRIVING } from './koe-live-kit.js';
import { useClock } from './clock.js';
import { Halves } from '../../src/core/agent/halves.js';
import { selfTools } from '../../src/core/agent/self-tools.js';
import { Transcript } from '../../src/core/agent/transcript.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, createTrip } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { syncNames } from '../../src/core/names.js';
import { Voice } from '../../src/core/voice/voice.js';
import { updateAppSettings } from '../../src/core/settings.js';

const SLEEP = { name: 'sleep', input: {} };
const LOOK = { name: 'list', input: { path: '/trip/' } };
const wait = (/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); });
/** The questions (Q1) or answers (A1) named in a text. @param {unknown} x @param {'Q' | 'A'} c */
const nums = (x, c) => [...String(x).matchAll(new RegExp(`\\b${c}(\\d+)\\b`, 'g'))].map((m) => Number(m[1]));

/** A request's words, each with the call it answers: [call | null, text]. A line heard stands in a part of its own, after its label. @param {any} req @returns {[any, string][]} */
function lines(req) {
  /** @type {Map<string, any>} */
  const calls = new Map();
  /** @type {[any, string][]} */
  const out = [];
  let label = '';
  for (const m of req.messages) for (const p of m.parts) {
    if (p.type === 'tool_call') calls.set(p.id, p);
    else if (p.type === 'tool_result') out.push([calls.get(p.id), String(p.content)]);
    else if (m.role === 'user' && p.text) {
      out.push([null, `${label}${p.text}`]);
      label = p.text === '[heard]' ? '[heard] ' : '';
    }
  }
  return out;
}

/**
 * Kokoro, or one Shiori: answers what was typed or passed on and has no answer yet; what was only heard is Koe's to pass on, unless annai says that she has not answered.
 * @param {any} req @param {any} o look: she looks something up before her first answer; goesOn: and does more after it; bare: she gives Koe no words for the user
 */
function kokoro(req, o) {
  const two = String(req.system).includes('# Working behind Koe');
  const again = lines(req).some(([call, x]) => !call && x.includes('annai restarted'));
  const asked = new Set();
  const answered = new Set();
  let looked = false;
  for (const [call, x] of lines(req)) {
    if (call?.name === 'list') looked = true;
    if (call ? ['speak', 'tell_koe'].includes(call.name) && !/^(Not s|interrupted)/.test(x) : /by annai itself|\[Koe said/.test(x)) for (const n of nums(call ? JSON.stringify(call.input) : x, 'A')) answered.add(n);
    if (!call && (again || !two || !x.startsWith('[heard] '))) for (const n of nums(x, 'Q')) asked.add(n);
  }
  const words = [...asked].filter((n) => !answered.has(n)).map((n) => `A${n}`).join(' ');
  if (o.look && !looked) return [LOOK];
  if (!words) return [SLEEP];
  return [two ? { name: 'tell_koe', input: { text: words, ...(o.bare ? {} : { for_user: words }) } } : { name: 'speak', input: { text: words } }, o.goesOn ? LOOK : SLEEP];
}

/** Koe: passes a question on, once, with a word; says a note, once. @param {any} req @param {any} o sleeps: she waits for no note */
function koe(req, o) {
  const asked = new Set();
  const notes = new Set();
  const done = new Set();
  for (const [call, x] of lines(req)) {
    if (call && ['speak', 'tell_kokoro'].includes(call.name) && !x.startsWith('interrupted')) for (const n of [...nums(JSON.stringify(call.input), 'A'), ...nums(JSON.stringify(call.input), 'Q')]) done.add(n);
    if (/by annai itself/.test(x)) for (const n of nums(x, 'A')) notes.delete(n);
    else if (x.startsWith('<from_kokoro')) for (const n of nums(x, 'A')) { notes.add(n); done.delete(n); }
    else for (const n of nums(x, 'Q')) asked.add(n);
    if (call?.name === 'speak' && !x.startsWith('interrupted')) for (const n of nums(JSON.stringify(call.input), 'A')) notes.delete(n);
  }
  const ask = [...asked].filter((n) => !done.has(n) && !notes.has(n));
  return [...(notes.size ? [{ name: 'speak', input: { text: [...notes].map((n) => `A${n}`).join(' ') } }] : []),
    ...(ask.length ? [{ name: 'speak', input: { text: 'One moment.' } }, { name: 'tell_kokoro', input: { text: `they ask ${ask.map((n) => `Q${n}`).join(' ')}` } }] : []),
    ask.length && !o.sleeps ? { name: 'wait', input: { seconds: 30 } } : SLEEP];
}

/**
 * A page as main.js makes one, over the kit's store, its plugins starting after. @param {any} k @param {any} llm0 @param {{ secondMs?: number, store?: any, ws?: any }} [o]
 */
async function page(k, llm0, o = {}) {
  let started = () => {};
  const llm = { ...llm0, ready: new Promise((r) => { started = () => r(undefined); }) };
  const store = o.store ?? k.store;
  const ws = o.ws ?? new Workspace(store, { schemaFor: makeSchemaFor(k.registry, kindOf) });
  syncNames(ws);
  const voice = k.voice ? new Voice({ llm, ws, registry: k.registry, store, locale: 'en', where: 'ios' }) : null;
  if (voice) { voice.sleep = async () => {}; await voice.refresh(); }
  const agent = new Halves({ store, ws, llm, registry: k.registry, codec: k.codec, voice, timeZone: () => 'UTC', secondMs: o.secondMs ?? 10 });
  agent.addLoopTools(selfTools(agent.kokoro));
  return { agent, voice, ws, started };
}

/**
 * The talk, its page dying once `at` entries are written (0: it lives), then two pages more. @param {any} k @param {any} o the talk
 * @param {number} at @param {(k: any, sent: number[], gone: () => boolean) => Promise<unknown>} talk
 * @returns {Promise<{ cut: any, all: any[], answered: Record<number, [number, number]> }>} the line of theirs written and not yet said as it died; the log at the end;
 *   how often each question was answered, at the first opening and in the end (said, or on annai's card)
 */
async function run(k, o, at, talk) {
  let pages = 1;
  let dead = false;
  let id = 0;
  const asked = { k: 0, koe: 0 };
  k.llm.types().get('scripted').run = async function* (/** @type {any} */ { model, request, signal }) {
    const [born, who] = [pages, model.providerId === 'model-koe' ? /** @type {const} */ ('koe') : /** @type {const} */ ('k')];
    const ms = born > 1 ? 20 : (o[who] ?? [15])[Math.min(asked[who]++, (o[who] ?? [15]).length - 1)];
    await new Promise((ok, no) => { const h = setTimeout(ok, ms); signal?.addEventListener('abort', () => { clearTimeout(h); no(signal.reason); }, { once: true }); });
    if (dead && born === 1) await new Promise(() => {});
    for (const c of who === 'k' ? kokoro(request, o) : koe(request, o)) yield { type: 'tool_call', id: `c${pages}_${id++}`, ...c };
    yield { type: 'usage', usage: { input: 1, output: 1 } };
    yield { type: 'stop', reason: 'tool' };
  };
  const real = k.store.tx.bind(k.store);
  const log = async () => real(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(k.trip, {}));
  let n = 0;
  let died = () => {};
  const death = new Promise((r) => { died = () => r(undefined); });
  const never = () => new Promise(() => {});
  k.store.tx = (/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => {
    if (dead) return never();
    let hit = false;
    return real(stores, mode, (/** @type {any} */ x) => fn({ ...x, appendEvent: async (/** @type {string} */ scope, /** @type {any} */ ev) => {
      const e = await x.appendEvent(scope, ev);
      if (scope === k.trip && ++n === at) hit = true;
      return e;
    } })).then((/** @type {any} */ r) => {
      if (!hit) return r;
      dead = true;
      died();
      return never();
    });
  };
  await k.agent.voice?.unlock?.();
  /** @type {number[]} */
  const sent = [];
  await Promise.race([talk(k, sent, () => dead), death]);
  const had = await log();
  const line = had.findLast((/** @type {any} */ e) => e.type === 'out.speak');
  const cut = dead && line && !had.some((/** @type {any} */ e) => e.type === 'tool.result' && e.data.name === 'speak' && e.seq > line.seq) ? line : null;
  const held = nums(JSON.stringify(had.filter((/** @type {any} */ e) => ['msg.held', 'msg.user', 'heard'].includes(e.type)).map((/** @type {any} */ e) => e.data.text)), 'Q'); // what the log had of theirs
  /** @type {any[]} */
  let first = [];
  if (dead) {
    const old = k.agent;
    old.leaving(true);
    for (const half of [old.kokoro, old.koe]) { half.release(); half.store = { tx: never }; }
    const llm0 = { ...k.llm };
    k.llm.call = never;
    await wait(3000); // what the dead page had under way meets its dead store
    k.store.tx = real;
    for (pages = 2; pages <= 3; pages++) {
      const fresh = await page(k, llm0, { store: { ...k.store, tx: real } }); // its own workspace: the dead page's may hold its turn for good
      k.agent = fresh.agent;
      await k.agent.open(k.trip);
      fresh.started();
      await wait(1);
      await idleAtOnce(k, 1e6);
      if (pages === 2) first = await log();
      k.agent.leaving(true);
    }
  }
  const all = await log();
  const count = (/** @type {any[]} */ es, /** @type {number} */ q) => es.filter((e) => (e.type === 'reminder' || (e.type.startsWith('out.') && !e.data.cut)) && nums(e.data.text, 'A').includes(q)).length;
  return { cut, all, answered: Object.fromEntries(sent.filter((q) => held.includes(q)).map((q) => [q, [count(dead ? first : all, q), count(all, q)]])) };
}

/** What the traveller does: lines [at ms, spoken], numbered as they come. @param {[number, boolean?][]} says */
const saying = (says) => async (/** @type {any} */ k, /** @type {number[]} */ sent, /** @type {() => boolean} */ gone) => {
  const t0 = Date.now();
  for (const [i, [at, spoken]] of says.entries()) {
    await wait(Math.max(1, at - (Date.now() - t0)));
    if (gone()) return;
    if (spoken) {
      k.agent.tap();
      for (let w = 0; w < 200 && k.agent.state.name !== 'listening'; w++) await wait(2);
      if (gone()) return;
      k.platform.dictation.say(`Q${i + 1} line`);
    } else k.agent.send(`Q${i + 1} line`);
    sent.push(i + 1);
  }
  await wait(1);
  await idleAtOnce(k, 1e6);
};

const TALKS = {
  'one Shiori, a second line while she works': { one: true, says: [[0], [40]], k: [60, 60, 40], look: true },
  'Koe · Chat, one question': { says: [[0]], k: [80] },
  "Koe · Chat, Kokoro's turn going on after she told Koe": { says: [[0]], k: [80, 100], koe: [15, 60], goesOn: true },
  "Koe · Chat, Kokoro's note come while Koe's word was being made, and Koe asleep after it": { says: [[0]], k: [10], koe: [120, 60], sleeps: true, bare: true },
  'Koe · Chat, a second line spoken while her last request is out': { says: [[0], [140, true]], k: [80, 80, 60], koe: [15, 20, 30], look: true },
};
for (const [name, o] of Object.entries(TALKS)) {
  test(`${name}: the page dies after any one entry of the talk, and each question in the log is answered at the first opening, and twice only where its line was not said`, async (t) => {
    useClock(t);
    const kit = () => agentKit([[{ text: '' }]], 'one' in o ? { halves: true } : { koe: { type: [{ text: '' }] }, voice: { mode: 'on', dictation: true, speechIn: ['dictation'] } });
    const says = saying(/** @type {[number, boolean?][]} */ (o.says));
    const whole = await kit();
    const before = (await whole.events()).length;
    const lived = await run(whole, o, 0, says);
    assert.deepEqual(Object.values(lived.answered), o.says.map(() => [1, 1]), 'the page that lives');
    for (let at = 1; at <= lived.all.length - before; at++) {
      const { cut, answered } = await run(await kit(), o, at, says);
      // A line of theirs written, and the page gone before it was said: annai can't know that it was read, so what it names is said again.
      for (const [q, [first, n]] of Object.entries(answered)) {
        assert.ok(first >= 1, `Q${q} not answered at the first opening, the page gone after entry ${at}`);
        assert.ok(n === 1 || (n === 2 && cut && nums(cut.data.text, 'A').includes(Number(q))), `Q${q} answered ${n} times, the page gone after entry ${at}`);
      }
    }
  });
}

test('Koe · Chat: a note never said is taken up at the first opening, Kokoro taken up too, and Koe is told when the line was sent, though her own turn had ended before the note', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [SLEEP] }]], { open: false, koe: { type: { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'A1' } }, SLEEP] } }] } }, voice: {} });
  const at = Date.now() - 12 * 3600_000;
  const log = (/** @type {any} */ ev) => record(k.store, k.trip, { now: at, ...ev });
  const m = await log({ type: 'msg.user', actor: 'user', data: { wake: 'w1', split: true }, texts: [['text', 'Q1 line']] });
  await log({ type: 'model.turn', actor: 'shiori', data: { tag: 'koe', half: 'koe', wake: 'w1', endLogged: true, context: { from: 1, to: m.seq }, usage: {} }, texts: [['parts', '[]']] });
  await log({ type: 'turn.end', actor: 'system', data: { wake: 'w1', half: 'koe', handover: null } });
  await log({ type: 'note', actor: 'shiori', data: { id: 'n1', from: 'kokoro', half: 'kokoro', mode: 'append', why: 'tool', by: null }, texts: [['text', 'A1'], ['forUser', 'A1']] });
  await k.agent.open(k.trip);
  await idleAtOnce(k, 1e6);
  const koes = (await k.events(['wake'])).filter((/** @type {any} */ e) => e.data.half === 'koe').flatMap((/** @type {any} */ e) => e.data.reasons);
  assert.match(koes.find((/** @type {any} */ r) => r.kind === 'restart')?.text ?? '', /The user's last message above was sent at /);
  assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text), ['A1']);
});

const RAMEN = 'Ramen Nagi is open until ten.';
/** A live kit with a conversation a dead page left: a line of theirs, and notes of Kokoro's for the user Koe never said. @param {any[]} notes [why, text, forUser] each */
async function owing(notes) {
  const k = await liveKit([{ said: 'x', audio: tone(0.3) }], { open: false, kokoro: [{ rules: [{ match: '.', reply: { toolCalls: [SLEEP] } }] }], server: { onText: { match: /from_kokoro/, turn: { said: RAMEN, audio: tone(0.3) } } } });
  const at = Date.now() - 3600_000;
  const log = (/** @type {any} */ ev) => record(k.store, k.trip, { now: at, ...ev });
  await log({ type: 'msg.user', actor: 'user', data: { wake: 'w1', split: true }, texts: [['text', 'Where shall we eat?']] });
  for (const [i, [why, text, forUser]] of notes.entries()) await log({ type: 'note', actor: 'shiori', data: { id: `n${i}`, from: 'kokoro', half: 'kokoro', mode: 'append', why, by: null }, texts: [['text', text], ...(forUser ? [['forUser', forUser]] : [])] });
  return k;
}
/** What a trip's log shows of annai's own cards, and the errors. @param {any} k @param {string} [trip] */
const shown = async (k, trip = k.trip) => (await k.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(trip, { types: ['reminder', 'out.speak', 'out.ask', 'error'] })))
  .map((/** @type {any} */ e) => `${e.type}${e.data.aloud ? ' aloud' : ''} ${e.data.text ?? e.data.question ?? e.data.message ?? ''}`);
/** Nothing annai started by itself: no session, the microphone never opened, nothing said to it. @param {any} k @param {Halves} a @param {number} [before] sessions opened before */
const quiet = (k, a, before = 0) => assert.deepEqual([k.server.connections().length - before, k.platform.mic.isOpen(), a.live.state], [0, false, 'closed'], 'no session, no microphone');

const NOTES = [['tool', 'Ramen Nagi is open until ten', RAMEN], ['gated:speak', 'Ichiran is open all night.'], ['gated:ask', 'Kokoro wants to ask: which? (options: ["a","b"])'], ['tool', 'a note with no words for the user']];
for (const how of ['opened on that trip', 'opened on another and switched to it, with sound unlocked']) {
  test(`Koe · Live, ${how}: the answers never said are on silent cards, once, with no session, microphone or sound, and no error in the log`, async () => {
    const k = await owing(NOTES);
    const other = await createTrip(k.ws, { title: 'Kyoto' });
    const llm0 = { ...k.llm };
    for (let opening = 1; opening <= 2; opening++) {
      const a = await page(k, llm0, { secondMs: 1000 });
      if (how.startsWith('opened on another')) {
        await a.agent.open(other);
        a.started();
        await a.voice?.unlock();
        await a.agent.open(k.trip);
      } else {
        await a.agent.open(k.trip);
        a.started();
      }
      await soon(async () => (await shown(k)).length >= 2, 5000);
      await wait(300);
      quiet(k, a.agent);
      assert.deepEqual((await shown(k)).filter((/** @type {string} */ x) => /^(reminder|error)/.test(x)), [`reminder ${RAMEN}`, 'reminder Ichiran is open all night.'], `opening ${opening}`);
      a.agent.hush('away');
      a.agent.leaving(true);
    }
    await k.done();
  });
}

test('Koe · Live: a line cut as the phone locked leaves its answer owed, shown silently when annai opens again', async () => {
  const k = await liveKit([{ said: 'x', audio: tone(0.1) }], { kokoro: [{ rules: [{ match: '.', reply: { toolCalls: [SLEEP] } }] }], server: { onText: { match: /from_kokoro/, turn: { said: RAMEN, audio: tone(4), ...ARRIVING } } } });
  await k.agent.voice?.unlock();
  await k.agent.channel.send('kokoro', RAMEN, 'append', 'tool', undefined, undefined, RAMEN);
  await soon(async () => k.agent.live.view.name === 'speaking', 20_000);
  await wait(300);
  k.agent.hush('away'); // the phone locks: what she had not said of the line is cut
  await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.cut), 20_000);
  k.agent.leaving(true);
  const n = k.server.connections().length;
  const a = await page(k, { ...k.llm }, { secondMs: 1000 });
  await a.agent.open(k.trip);
  a.started();
  await soon(async () => (await k.events(['reminder'])).length === 1, 10_000);
  await wait(300);
  quiet(k, a.agent, n);
  assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text), [RAMEN]);
  a.agent.hush('away');
  a.agent.leaving(true);
  await k.server.stop();
});

for (const [name, tool] of Object.entries({
  card: { name: 'show', args: { card: { title: 'Ramen Nagi', text: 'Open until ten.' } } },
  question: { name: 'ask', args: { question: 'Ramen Nagi or Ichiran?', options: ['Ramen Nagi', 'Ichiran'] } },
})) {
  test(`Koe · Live: a ${name} Koe put up with no word, then three openings: no session, and nothing more after the first`, async () => {
    const k = await liveKit([{ said: 'x', audio: tone(0.1) }], { kokoro: [{ rules: [{ match: '.', reply: { toolCalls: [SLEEP] } }] }], server: { onText: { match: /from_kokoro/, turn: { tool } } } });
    await k.agent.voice?.unlock();
    await k.agent.channel.send('kokoro', 'Ramen Nagi is open until ten, or Ichiran.', 'append', 'tool', undefined, undefined, RAMEN);
    await soon(async () => (await k.events([name === 'card' ? 'out.show' : 'out.ask'])).length === 1, 10_000);
    k.agent.hush('away');
    k.agent.leaving(true);
    const llm0 = { ...k.llm };
    const n = k.server.connections().length;
    /** @type {number[]} */
    const after = [];
    for (let opening = 1; opening <= 3; opening++) {
      const a = await page(k, llm0, { secondMs: 1000 });
      await a.agent.open(k.trip);
      a.started();
      await wait(600);
      quiet(k, a.agent, n);
      after.push((await k.events()).filter((/** @type {any} */ e) => ['reminder', 'out.speak', 'out.show', 'out.ask'].includes(e.type)).length);
      a.agent.hush('away');
      a.agent.leaving(true);
    }
    assert.deepEqual(after.slice(1), [after[0], after[0]]);
    await k.server.stop();
  });
}

test('a Koe with a Live list alone, voice turned off: opening the conversation shows the answer on a card, with no card saying that there is no model', async () => {
  const k = await owing([['tool', 'Ramen Nagi is open until ten', RAMEN]]);
  const other = await createTrip(k.ws, { title: 'Kyoto' });
  const a = await page(k, { ...k.llm }, { secondMs: 1000 });
  /** @type {string[]} */
  const notices = [];
  a.agent.on('notice', (/** @type {any} */ x) => notices.push(String(x.title ?? x.key)));
  await a.agent.open(other);
  a.started();
  await soon(async () => a.agent.koeState === 'live' && !a.agent.busy, 10_000);
  await updateAppSettings(k.ws, { voice: { mode: 'off' } });
  await a.voice?.refresh();
  await soon(async () => a.agent.koeState === 'off' && !a.agent.busy, 10_000);
  await a.agent.open(k.trip);
  await soon(async () => (await shown(k)).length >= 1, 5000);
  await wait(600);
  await soon(async () => !a.agent.busy, 10_000);
  quiet(k, a.agent);
  assert.deepEqual([await shown(k), notices], [[`reminder ${RAMEN}`], ["Shiori's answer"]]);
  a.agent.hush('away');
  a.agent.leaving(true);
  await k.done();
});

test('another conversation opened as annai is about to show what one owes: the card goes into its own, and nothing into the one opened', async () => {
  const k = await owing([['tool', 'Ramen Nagi is open until ten', RAMEN]]);
  const other = await createTrip(k.ws, { title: 'Kyoto' });
  const a = await page(k, { ...k.llm }, { secondMs: 1000 });
  // Koe has read the conversation, and waits for Kokoro's open, when the other one is opened.
  let go = () => {};
  const { koe: talks, kokoro: thinks } = a.agent;
  const open = talks.open.bind(talks);
  talks.open = (/** @type {any[]} */ ...args) => {
    talks.open = open;
    const real = thinks.opening;
    thinks.opening = new Promise((r) => { go = () => r(real); });
    return open(.../** @type {[any, any]} */ (args));
  };
  const opening = a.agent.open(k.trip);
  a.started();
  await soon(async () => talks.open === open, 5000);
  await wait(50);
  const switched = a.agent.open(other);
  go();
  await Promise.all([opening, switched]);
  await soon(async () => (await shown(k)).length >= 1, 5000);
  await wait(300);
  assert.deepEqual([await shown(k), await shown(k, other)], [[`reminder ${RAMEN}`], []]);
  a.agent.hush('away');
  a.agent.leaving(true);
  await k.done();
});

test('a Koe opened late on a page that lives, for a note of Kokoro\'s: her voice says it, and annai puts up no card beside it', async () => {
  const k = await liveKit([{ said: 'x', audio: tone(0.1) }], { voice: { mode: 'off' }, server: { onText: { match: /from_kokoro/, turn: { said: RAMEN, audio: tone(0.5) } } } });
  await updateAppSettings(k.ws, { voice: { mode: 'on' } });
  await k.agent.voice?.refresh();
  await soon(async () => k.agent.koeState === 'live', 5000);
  await k.agent.voice?.unlock();
  await k.agent.channel.send('kokoro', RAMEN, 'append', 'tool', undefined, undefined, RAMEN);
  await soon(async () => (await k.events(['out.speak'])).length === 1, 10_000);
  await wait(300);
  assert.deepEqual(await shown(k), [`out.speak ${RAMEN}`]);
  await k.done();
});

test("what Koe's reading takes to be still owed of Kokoro's notes", () => {
  let seq = 0;
  /** @param {string} type @param {any} data @param {Record<string, string>} [texts] */
  const ev = (type, data, texts = {}) => [{ type, seq: ++seq, ts: 1000 * seq, scope: 't1', data }, { texts, images: [] }];
  const said = () => ev('msg.user', { split: true, wake: 'w1' }, { text: 'Q?' });
  const note = (/** @type {number} */ n, why = 'tool') => ev('note', { from: 'kokoro', why }, { text: `n${n}`, forUser: `A${n}` });
  /** @param {any[][]} log */
  const owed = (...log) => {
    const t = new Transcript({ half: 'koe' });
    for (const [e, r] of /** @type {any} */ (log)) t.apply(e, r);
    return t.noted?.map((/** @type {any} */ w) => w.forUser) ?? null;
  };
  /** @param {() => any[][]} log */
  const of = (log) => { seq = 0; return owed(...log()); };
  assert.deepEqual(of(() => [said(), note(1)]), ['A1']);
  assert.deepEqual(of(() => [said(), note(1), note(2)]), ['A1', 'A2'], 'two in a row, both');
  assert.ok(of(() => [said(), note(1), said(), note(2)])?.includes('A2'), 'the note after their later line');
  assert.deepEqual(of(() => [said(), note(1), ev('model.turn', { tag: 'koe', half: 'koe', context: { from: 1, to: 1 } }, { parts: '[]' })]), ['A1'], 'a reply whose request did not hold it');
  assert.deepEqual(of(() => [said(), note(1), ev('grounded', { wake: 'w2', links: [] }, { text: 'x' })]), ['A1'], "a search card of Kokoro's is not Koe saying it");
  assert.deepEqual(of(() => [said(), note(1), ev('out.speak', { half: 'koe', live: true, cut: true }, { text: 'A✂' })]), ['A1'], 'her line cut short');
  assert.equal(of(() => [said(), note(1), ev('out.speak', { half: 'koe', live: true }, { text: 'A1' })]), null, 'said');
  assert.equal(of(() => [said(), note(1), ev('reminder', { answer: true }, { text: 'A1' })]), null, 'shown by annai');
  assert.equal(of(() => [said(), note(1), ev('out.ask', { half: 'kokoro', question: 'Q?', options: ['a', 'b'] })]), null, 'asked on the screen for Kokoro');
  assert.equal(of(() => [said(), ev('note', { from: 'kokoro', why: 'nothing-to-add' }, { text: 'nothing' })]), null);
  assert.deepEqual(of(() => [said(), ev('note', { from: 'kokoro', why: 'gated:speak' }, { text: 'Her own words.' })]), ['Her own words.']);
});
after(() => { setTimeout(() => process.exit(), 300).unref(); }); // a dead page leaves waits that nothing ends

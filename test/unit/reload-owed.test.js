// What annai still owes the traveller after a phone closed it. A talk is run again and again, the page dying (its store answers nothing more) as soon as one entry of its
// log is written, each entry in turn, and annai is opened twice as main.js opens it, its plugins starting after: each question in the log is answered at the first
// opening, and twice only where its line was written and not yet said. With the two halves it is run once more with no signal at the first opening (every model call
// fails) and two openings with signal after: an answer Kokoro had told Koe is on annai's silent card at the first of the three. The models are functions of what their
// requests hold, as a sensible Koe and Kokoro (this Koe heeds annai's line that it showed an answer; what she reads there has its pin in halves-transcript). Then who
// is woken for such an answer (nobody), a Koe that is live or has no chat model, and what the log is read to owe. Last, the page that lives, the signal going before Koe can say an answer,
// and what a card or a question of Kokoro's leaves owed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce, until } from './agent-kit.js';
import { liveKit, tone, soon, say, ARRIVING } from './koe-live-kit.js';
import { useClock } from './clock.js';
import { Halves } from '../../src/core/agent/halves.js';
import { selfTools } from '../../src/core/agent/self-tools.js';
import { lineKind } from '../../src/ui/line-kind.js';
import { Transcript } from '../../src/core/agent/transcript.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, createTrip } from '../../src/core/scopes.js';
import { record, TALK_TAG } from '../../src/core/agent/log.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { syncNames } from '../../src/core/names.js';
import { Voice } from '../../src/core/voice/voice.js';
import { when } from '../../src/core/intl.js';

const SLEEP = { name: 'sleep', input: {} };
const sleep = { toolCalls: [SLEEP] };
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
 * @param {any} req @param {any} o look: she looks something up before her first answer; goesOn: and does more after it; card: her answer to the first is a card alone
 */
function kokoro(req, o) {
  const heard = lines(req).map(([call, x]) => (call ? '' : x));
  const down = heard.findLastIndex((x) => x.includes("Koe can't speak right now")) > heard.findLastIndex((x) => x.includes('Koe is speaking again'));
  const two = String(req.system).includes('# Working behind Koe') && !down;
  const again = lines(req).some(([call, x]) => !call && x.includes('annai restarted'));
  const asked = new Set();
  const answered = new Set();
  let looked = false;
  for (const [call, x] of lines(req)) {
    if (call?.name === 'list') looked = true;
    if (!call && x.includes("What you last told Koe didn't reach the user")) answered.clear();
    if (call ? ['speak', 'tell_koe', 'show'].includes(call.name) && !/^(Not s|interrupted)/.test(x) : /by annai itself|\[Koe said/.test(x)) for (const n of nums(call ? JSON.stringify(call.input) : x, 'A')) answered.add(n);
    if (!call && (again || !two || !x.startsWith('[heard] '))) for (const n of nums(x, 'Q')) asked.add(n);
  }
  const words = [...asked].filter((n) => !answered.has(n)).map((n) => `A${n}`).join(' ');
  if (o.look && !looked) return [LOOK];
  if (!words) return [SLEEP];
  if (o.card && words === 'A1') return [{ name: 'show', input: { card: { title: 'A1' } } }, SLEEP];
  return [two ? { name: 'tell_koe', input: { text: words, for_user: words } } : { name: 'speak', input: { text: words } }, o.goesOn ? LOOK : SLEEP];
}

/** Koe: passes a question on, once, with a word; says a note, once. @param {any} req @param {any} o sleeps: she waits for no note; own: she answers the first herself; alone: her word comes in a reply of its own, the question in the next */
function koe(req, o) {
  const asked = new Set();
  const notes = new Set();
  const done = new Set();
  let words = 0;
  for (const [call, x] of lines(req)) {
    if (call?.name === 'speak' && /One moment/.test(JSON.stringify(call.input))) words++;
    if (call && ['speak', 'tell_kokoro'].includes(call.name) && !x.startsWith('interrupted')) for (const n of [...nums(JSON.stringify(call.input), 'A'), ...nums(JSON.stringify(call.input), 'Q')]) done.add(n);
    if (/by annai itself|\[said to the user\]/.test(x)) for (const n of nums(x, 'A')) notes.delete(n);
    else if (x.startsWith('<from_kokoro')) for (const n of nums(x, 'A')) { notes.add(n); done.delete(n); }
    else for (const n of nums(x, 'Q')) asked.add(n);
    if (call?.name === 'speak' && !x.startsWith('interrupted')) for (const n of nums(JSON.stringify(call.input), 'A')) notes.delete(n);
  }
  const ask = [...asked].filter((n) => !done.has(n) && !notes.has(n));
  if (o.own && ask.join() === '1') return [{ name: 'speak', input: { text: 'A1' } }, SLEEP];
  const word = { name: 'speak', input: { text: 'One moment.' } };
  if (o.alone && ask.length && words < asked.size) return [word];
  return [...(notes.size ? [{ name: 'speak', input: { text: [...notes].map((n) => `A${n}`).join(' ') } }] : []),
    ...(ask.length ? [...(o.alone ? [] : [word]), { name: 'tell_kokoro', input: { text: `they ask ${ask.map((n) => `Q${n}`).join(' ')}` } }] : []),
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
 * The talk, its page dying once `at` entries are written (0: it lives), then two pages more (three with no signal at the first). @param {any} k @param {any} o the talk
 * @param {number} at @param {(k: any, sent: number[], gone: () => boolean) => Promise<unknown>} talk
 * @returns {Promise<{ cut: any, told: number[], all: any[], answered: Record<number, [number, number]> }>} the line or card of theirs written as it died, its call not over; the
 *   questions whose answer Kokoro had told Koe by then; the log at the end; how often each question was answered, at the first opening and in the end (said, or on annai's card)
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
    if (o.offline && born === 2) throw new ProviderError('network', 'no signal');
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
  const line = had.findLast((/** @type {any} */ e) => e.type === 'out.speak' || e.type === 'out.show');
  const cut = dead && line && !had.some((/** @type {any} */ e) => e.type === 'tool.result' && e.data.name === line.type.slice(4) && e.seq > line.seq) ? line : null;
  // What the log had of theirs. A line heard in her wait counts once the wait's result has it: between the two writes the words are in no request of hers (main the same).
  const taken = (/** @type {any} */ e) => e.type !== 'heard' || !e.data.answer || had.some((/** @type {any} */ r) => r.type === 'tool.result' && r.data.id === e.data.answer);
  const held = nums(JSON.stringify(had.filter((/** @type {any} */ e) => ['msg.held', 'msg.user', 'heard'].includes(e.type) && taken(e)).map((/** @type {any} */ e) => e.data.text)), 'Q');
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
    for (pages = 2; pages <= (o.offline ? 4 : 3); pages++) {
      if (o.offline && pages === 3) await wait(3_600_000); // signal comes back an hour on: her models are no longer resting from the page without it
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
  const count = (/** @type {any[]} */ es, /** @type {number} */ q) => es.filter((e) => (e.type === 'reminder' || (e.type.startsWith('out.') && !e.data.cut)) && nums(JSON.stringify([e.data.text, e.data.card]), 'A').includes(q)).length;
  return { cut, told: nums(JSON.stringify(had.filter((/** @type {any} */ e) => e.type === 'note' && e.data.from === 'kokoro').map((/** @type {any} */ e) => e.data.text)), 'A'), all, answered: Object.fromEntries(sent.filter((q) => held.includes(q)).map((q) => [q, [count(dead ? first : all, q), count(all, q)]])) };
}

/** What the traveller does: lines [at ms, spoken, how long they speak in ms], numbered as they come. @param {[number, boolean?, number?][]} says */
const saying = (says) => async (/** @type {any} */ k, /** @type {number[]} */ sent, /** @type {() => boolean} */ gone) => {
  const t0 = Date.now();
  for (const [i, [at, spoken, lasts]] of says.entries()) {
    await wait(Math.max(1, at - (Date.now() - t0)));
    if (gone()) return;
    if (spoken) {
      if (!lasts) k.agent.tap(); // else into the wait she listens in
      for (let w = 0; w < 200 && k.agent.state.name !== 'listening'; w++) await wait(2);
      if (gone()) return;
      if (lasts) {
        k.platform.dictation.begin();
        await wait(lasts);
        if (gone()) return;
        k.platform.dictation.late(`Q${i + 1} line`);
      } else k.platform.dictation.say(`Q${i + 1} line`);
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
  "Koe · Chat, Kokoro's answer come while Koe's word on the next line was being made": { says: [[0], [70]], k: [80, 60], koe: [15, 60, 30], sleeps: true },
  'Koe · Chat, a second line spoken while her last request is out': { says: [[0], [140, true]], k: [80, 80, 60], koe: [15, 20, 30], look: true },
  // Kokoro's last request held the second line and not Koe's note about it, and she answers the first alone, or had nothing to tell.
  'Koe · Chat, a second line spoken just before her last request, passed on while it is out': { says: [[0], [60, true]], k: [80, 120, 60], koe: [15, 70, 30], look: true },
  'Koe · Chat, the same, passed on once her turn is over': { says: [[0], [60, true]], k: [80, 50, 60], koe: [15, 200, 30], look: true },
  'Koe · Chat, the same, Koe having answered the first herself': { says: [[0], [60, true]], k: [80, 120, 60], koe: [15, 70, 30], look: true, own: true },
  "Koe · Chat, the same, Koe's word about it in a reply of its own, which wakes her before it is passed on": { says: [[0], [60, true]], k: [80, 120, 60], koe: [15, 15, 70, 250, 30], look: true, alone: true },
  "Koe · Chat, a second line spoken, Kokoro's card for the first up before Koe has replied to it": { says: [[0], [180, true]], k: [80, 120, 60], koe: [15, 70, 30], look: true, card: true, sleeps: true },
  'Koe · Chat, a second line spoken, the first answer come while she says "One moment" for it': { says: [[0], [4000, true]], k: [4500, 60], koe: [15, 20, 30], playMs: 1000 },
  'Koe · Chat, a line spoken into her wait, the first answer come while they speak': { says: [[0], [100, true, 500]], k: [300, 60], koe: [15, 20, 30] },
};
for (const [name, talk] of Object.entries(TALKS)) for (const offline of 'one' in talk ? [false] : [false, true]) {
  const o = { ...talk, offline };
  test(`${name}${offline ? ', no signal at the first opening' : ''}: the page dies after any one entry of the talk, and ${offline ? "each answer Kokoro had told Koe is there at the first opening" : 'each question in the log is answered at the first opening'}, and twice only where its line was not said`, async (t) => {
    useClock(t);
    const kit = () => agentKit([[{ text: '' }]], 'one' in o ? { halves: true } : { koe: { type: [{ text: '' }] }, voice: { mode: 'on', dictation: true, speechIn: ['dictation'], ...('playMs' in o ? { playMs: o.playMs } : {}) } });
    const says = saying(/** @type {[number, boolean?, number?][]} */ (o.says));
    const whole = await kit();
    const before = (await whole.events()).length;
    const lived = await run(whole, o, 0, says);
    assert.deepEqual(Object.values(lived.answered), o.says.map(() => [1, 1]), 'the page that lives');
    for (let at = 1; at <= lived.all.length - before; at++) {
      const { cut, told, answered } = await run(await kit(), o, at, says);
      // A line of theirs written, and the page gone before it was said: annai can't know that it was read, so what it names is said again.
      for (const [q, [first, n]] of Object.entries(answered)) {
        // With no signal, a question that was still Kokoro's to answer waits for her, as ever: only an answer she had told Koe is annai's to show.
        const waits = offline && !told.includes(Number(q));
        if (!waits) assert.ok(first >= 1, `Q${q} not answered at the first opening, the page gone after entry ${at}`);
        assert.ok(n === 1 || (waits && !n) || (n === 2 && cut && nums(JSON.stringify([cut.data.text, cut.data.card]), 'A').includes(Number(q))), `Q${q} answered ${n} times, the page gone after entry ${at}`);
      }
    }
  });
}

const RAMEN = 'Ramen Nagi is open until ten.';
const HOURS = 12 * 3600_000;
/** An entry a page that is gone wrote. @param {any} k @param {any} ev @param {number} [ago] ms */
const wrote = (k, ev, ago = HOURS) => record(k.store, k.trip, { now: Date.now() - ago, ...ev });
/** A note of Kokoro's for Koe. @param {string} text @param {string} [forUser] @param {any} [data] */
const fromKokoro = (text, forUser, data = {}) => ({ type: 'note', actor: 'shiori', data: { id: 'n1', from: 'kokoro', half: 'kokoro', mode: 'append', why: 'tool', by: null, ...data }, texts: [['text', text], ...(forUser ? [['forUser', forUser]] : [])] });
/** What a trip's log shows of annai's own cards, and the errors. @param {any} k @param {string} [trip] */
const shown = async (k, trip = k.trip) => (await k.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(trip, { types: ['reminder', 'out.speak', 'out.ask', 'error'] })))
  .map((/** @type {any} */ e) => `${e.type}${e.data.aloud ? ' aloud' : ''} ${e.data.text ?? e.data.question ?? e.data.message ?? ''}`);
/**
 * annai opened again on the kit's trip, or on another first and switched to it with sound unlocked, once Koe is there too; it opened no session and no microphone by itself; then the page goes.
 * @param {any} k @param {any} llm0 @param {{ other?: string, before?: number }} [o] before: sessions opened before
 */
async function reopened(k, llm0, { other, before = 0 } = {}) {
  const a = await page(k, llm0, { secondMs: 1000 });
  /** @type {any[]} */
  const cards = [];
  a.agent.on('notice', (/** @type {any} */ x) => cards.push(x));
  await a.agent.open(other ?? k.trip);
  a.started();
  if (other) {
    await a.voice?.unlock();
    await a.agent.open(k.trip);
  }
  if (a.agent.koeState !== 'off') await soon(async () => a.agent.koe.scope === k.trip, 5000);
  await a.agent.idle();
  assert.deepEqual([k.server.connections().length - before, k.platform.mic.isOpen(), a.agent.live.state], [0, false, 'closed'], 'no session, no microphone');
  a.agent.hush('away');
  a.agent.leaving(true);
  return cards;
}

/** Koe · Chat, a page gone as Koe, who had passed their line on, waited for Kokoro's answer: it is there, and Kokoro's turn has no end. @param {any} k @param {any} answer */
async function waitedFor(k, answer) {
  const line = await wrote(k, { type: 'msg.user', actor: 'user', data: { wake: 'w1', split: true }, texts: [['text', 'Q1 line']] });
  for (const [half, tag, parts] of /** @type {[string, string, any[]][]} */ ([['koe', 'koe', [{ type: 'tool_call', id: 'k1', name: 'wait', input: { seconds: 60 } }]], ['kokoro', TALK_TAG, []]])) {
    await wrote(k, { type: 'model.turn', actor: 'shiori', data: { tag, half, wake: `${half}1`, endLogged: true, context: { from: 1, to: line.seq }, usage: {} }, texts: [['parts', JSON.stringify(parts)]] });
  }
  await wrote(k, answer);
}

test(`Koe · Chat, voice on: an answer Koe was still waiting for is on annai's silent card when annai opens again, once, with when Kokoro wrote it, and no model is called for it, so it needs no signal`, async (t) => {
  useClock(t);
  const k = await agentKit([[{ text: '' }]], { open: false, koe: { type: [{ text: '' }] }, voice: { mode: 'on', dictation: true, speechIn: ['dictation'] } });
  let calls = 0;
  k.llm.types().get('scripted').run = async function* () {
    calls++;
    throw new ProviderError('network', 'no signal');
  };
  await waitedFor(k, fromKokoro('Tell them A1', 'say: a1 is open until ten'));
  await wrote(k, { type: 'turn.end', actor: 'system', data: { wake: 'kokoro1', half: 'kokoro', handover: null } });
  const llm0 = { ...k.llm };
  for (let opening = 1; opening <= 2; opening++) {
    const a = await page(k, llm0);
    k.agent = a.agent;
    /** @type {any[]} */
    const cards = [];
    a.agent.on('notice', (/** @type {any} */ x) => cards.push(x));
    await a.agent.open(k.trip);
    a.started();
    await wait(1);
    await idleAtOnce(k, 1e6);
    a.agent.leaving(true);
    assert.deepEqual([calls, await shown(k)], [0, ['reminder A1 is open until ten']], `opening ${opening}`);
    const [note] = await k.events(['note']);
    assert.deepEqual(cards.map((x) => [x.title, x.body]), opening === 1 ? [["Shiori's answer", `${when(note.ts)} · A1 is open until ten`]] : []);
  }
  const [card] = await k.events(['reminder']);
  assert.match(lineKind({ type: 'reminder', data: card.data })?.label ?? '', /^Kokoro's words · shown · .*\d:\d\d/);
});

test("Koe · Chat, switched to: Kokoro, taken up, tells more, and Koe says that alone, as she reads that annai showed the first answer; Kokoro is told of no reminder", async (t) => {
  useClock(t);
  const k = await agentKit([[{ text: '' }]], { open: false, koe: { type: [{ text: '' }] }, voice: {} });
  await waitedFor(k, fromKokoro('A1', 'A1'));
  let id = 0;
  /** @type {string[]} */
  const read = [];
  k.llm.types().get('scripted').run = async function* (/** @type {any} */ { model, request }) {
    const kokoros = model.providerId !== 'model-koe';
    if (kokoros) read.push(JSON.stringify(request.messages));
    for (const c of !kokoros ? koe(request, { sleeps: true }).filter((x) => x === SLEEP || /A\d/.test(x.input.text)) : read.length === 1 ? [{ name: 'tell_koe', input: { text: 'A2', for_user: 'A2' } }, SLEEP] : [SLEEP]) yield { type: 'tool_call', id: `c${++id}`, ...c };
    yield { type: 'stop', reason: 'tool' };
  };
  const a = await page(k, { ...k.llm });
  k.agent = a.agent;
  await a.agent.open(await createTrip(k.ws, { title: 'Kyoto' }));
  a.started();
  await wait(1);
  await idleAtOnce(k, 1e6);
  // Koe's open is not over before Kokoro's, or she could read the conversation without the card.
  const { kokoro: thinks, koe: talks } = a.agent;
  const remind = thinks.remind.bind(thinks);
  /** @type {boolean[]} */
  const open = [];
  thinks.remind = async (/** @type {any[]} */ ...args) => { await wait(50); open.push(talks.scope === k.trip); return remind(.../** @type {[any]} */ (args)); };
  await a.agent.open(k.trip);
  await idleAtOnce(k, 1e6);
  assert.deepEqual([open, await shown(k)], [[false], ['reminder A1', 'out.speak A2']]);
  assert.ok(read[0].includes('annai restarted') && !read[0].includes('already shown the user its reminder'), read[0]);
});

test("the page that lives shows a long answer whole, past a card's own 4,000 characters, so its card settles the note and it does not come back", async (t) => {
  useClock(t);
  const k = await agentKit([{ rules: [{ match: '.', reply: sleep }] }], { koe: { type: [{ toolCalls: [{ name: 'already_told', input: {} }] }] } });
  const long = `A1 ${'and more. '.repeat(410)}`.trim();
  await k.agent.channel.send('kokoro', 'Tell them A1', 'append', 'tool', undefined, undefined, long);
  await idleAtOnce(k);
  assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text), [long]);
  assert.deepEqual((await Transcript.load(k.store, k.trip)).owedReminders, []);
});

/** A live kit with a conversation a dead page left: a line of theirs, and notes of Kokoro's Koe never said. @param {any[]} notes fromKokoro's, each @param {any} [voice] */
async function owing(notes, voice) {
  const k = await liveKit([{ said: 'x', audio: tone(0.3) }], { open: false, ...(voice ? { voice } : {}), kokoro: [{ rules: [{ match: '.', reply: { toolCalls: [SLEEP] } }] }], server: { onText: { match: /from_kokoro/, turn: { said: RAMEN, audio: tone(0.3) } } } });
  await wrote(k, { type: 'msg.user', actor: 'user', data: { wake: 'w1', split: true }, texts: [['text', 'Where shall we eat?']] });
  for (const n of notes) await wrote(k, fromKokoro(.../** @type {[string]} */ (n)));
  return k;
}

for (const how of ['opened on that trip', 'opened on another and switched to it, with sound unlocked']) {
  test(`Koe · Live, ${how}: the answers never said are on silent cards, the oldest first, once, with no session, microphone or sound, and no error in the log`, async () => {
    const k = await owing([['Ramen Nagi is open until ten', RAMEN], ['Ichiran is open all night.', undefined, { why: 'gated:speak' }], ['Kokoro wants to ask: which? (options: ["a","b"])', undefined, { why: 'gated:ask' }], ['a note with no words for the user']]);
    const other = how.startsWith('opened on another') ? await createTrip(k.ws, { title: 'Kyoto' }) : undefined;
    const llm0 = { ...k.llm };
    for (let opening = 1; opening <= 2; opening++) {
      await reopened(k, llm0, { other });
      assert.deepEqual(await shown(k), [`reminder ${RAMEN}`, 'reminder Ichiran is open all night.'], `opening ${opening}`);
    }
    await k.done();
  });
}

test('a Koe with a Live list alone and voice off: the answer is on the card at the first opening, with no card saying that there is no model', async () => {
  const k = await owing([['Ramen Nagi is open until ten', RAMEN]], { mode: 'off' });
  assert.deepEqual((await reopened(k, { ...k.llm })).map((x) => x.title), ["Shiori's answer"]);
  assert.deepEqual(await shown(k), [`reminder ${RAMEN}`]);
  await k.done();
});

/** Kokoro's answer goes to a live Koe, whose turn for it is given; the page goes once `over`, and annai is opened twice. @param {any} turn @param {(k: any) => Promise<unknown>} over @param {any[]} [turns] */
async function toldLive(turn, over, turns = [{ said: 'x', audio: tone(0.1) }]) {
  const k = await liveKit(turns, { kokoro: [{ rules: [{ match: '.', reply: { toolCalls: [SLEEP] } }] }], server: { onText: { match: /from_kokoro/, turn } } });
  await k.agent.voice?.unlock();
  await k.agent.channel.send('kokoro', RAMEN, 'append', 'tool', undefined, undefined, RAMEN);
  await over(k);
  k.agent.hush('away');
  k.agent.leaving(true);
  const llm0 = { ...k.llm };
  const before = k.server.connections().length;
  for (let opening = 1; opening <= 2; opening++) await reopened(k, llm0, { before });
  await k.server.stop();
  return k;
}
/** @param {any} k @param {string} type @param {(e: any) => boolean} [is] */
const logged = (k, type, is = () => true) => soon(async () => (await k.events([type])).some(is), 20_000);

test('Koe · Live: a line cut as the phone locked leaves its answer owed, shown silently and once when annai opens again', async () => {
  const k = await toldLive({ said: RAMEN, audio: tone(4), ...ARRIVING }, async (k) => {
    await soon(async () => k.agent.live.view.name === 'speaking', 20_000);
    await wait(300); // some of the line has been said when it is cut
    k.agent.hush('away'); // the phone locks: what she had not said of the line is cut
    await logged(k, 'out.speak', (e) => e.data.cut);
  });
  assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text), [RAMEN]);
});

for (const [type, tool] of Object.entries({
  'out.show': { name: 'show', args: { card: { title: 'Ramen Nagi', text: 'Open until ten.' } } },
  'out.ask': { name: 'ask', args: { question: 'Ramen Nagi or Ichiran?', options: ['Ramen Nagi', 'Ichiran'] } },
})) test(`Koe · Live: an answer she put up with no word (${type}) counts as passed on, as on the page that lives: no card at the next openings`, async () => {
  assert.deepEqual(await (await toldLive({ tool }, (k) => logged(k, type))).events(['reminder']), []);
});

for (const [name, turn, over] of /** @type {[string, any, (k: any) => Promise<unknown>][]} */ ([
  ['they say that is all, and she sleeps with no word', { heard: 'That is all, stop listening.', tool: { name: 'sleep', args: {} } }, (k) => soon(async () => k.agent.live.state === 'closed', 20_000)],
  ['the phone locks as she answers their next question', { heard: 'And how far is it?', said: 'About three hundred metres down the road to the left.', audio: tone(4), ...ARRIVING }, async (k) => {
    await soon(async () => k.agent.live.view.name === 'speaking', 20_000);
    k.agent.hush('away');
    // Her line is written cut where any of it was heard by then, and not at all otherwise: nothing here hangs on which.
    await soon(async () => k.agent.live.state === 'closed', 20_000);
    await k.agent.idle();
  }],
])) test(`Koe · Live: an answer she said does not come back when ${name}`, async () => {
  const k = await toldLive({ said: RAMEN, audio: tone(0.3) }, async (k) => {
    await logged(k, 'out.speak');
    await soon(async () => k.platform.mic.isOpen() && k.agent.live.view.name === 'listening', 10_000);
    await say(k, 'where-eat');
    await logged(k, 'heard');
    await over(k);
  }, [turn]);
  assert.deepEqual(await k.events(['reminder']), []);
  // Wherever in that talk the page might have died: the answer is owed from its note until her line, and never after it, whatever was said then.
  const all = await k.events();
  const note = all.findIndex((/** @type {any} */ e) => e.type === 'note' && e.data.from === 'kokoro');
  const line = all.findIndex((/** @type {any} */ e) => e.type === 'out.speak');
  assert.ok(note >= 0 && line > note && all.length > line + 1, 'the talk has her note, her line and more after it');
  for (const [i, e] of all.entries()) assert.deepEqual((await Transcript.load(k.store, k.trip, { before: e.seq + 1 })).owedReminders.map((r) => r.text), i >= note && i < line ? [RAMEN] : [], `after entry ${i + 1}, ${e.type}`);
});

test("Koe · Chat: another conversation opened as Koe holds a question of Kokoro's and an answer: the answer is on the card in the one left, and coming back she asks the question", async (t) => {
  useClock(t);
  let release = () => {};
  const go = new Promise((r) => { release = () => r(undefined); });
  let koeCalls = 0;
  const KOE = { rules: [
    { match: 'the user wrote', reply: { toolCalls: [{ name: 'speak', input: { text: 'Let me look.' } }, { name: 'tell_kokoro', input: { text: 'Where is fuel?' } }, { name: 'wait', input: { seconds: 60 } }] } },
    { match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Which fuel do you want?' } }, SLEEP] } },
  ] };
  const k = await agentKit([[sleep, sleep, sleep]], { voice: {}, koe: { type: KOE }, hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-koe' && ++koeCalls === 2) await go; } });
  k.agent.send('Where is fuel?');
  await until(() => k.agent.koe.waiting);
  await k.agent.channel.send('kokoro', 'Ask which fuel they want.', 'append', 'tool');
  await k.agent.channel.send('kokoro', 'The station is open until ten', 'append', 'tool', undefined, undefined, 'The station is open until ten.');
  await until(() => koeCalls === 2 && !k.agent.kokoro.busy);
  const left = k.trip;
  const other = await createTrip(k.ws, { title: 'Carmel' });
  await k.agent.open(other);
  release();
  await idleAtOnce(k);
  const paused = await k.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(left, { types: ['paused'] }));
  assert.equal(paused.length, 1, 'she picks the question up');
  await k.agent.open(left);
  await idleAtOnce(k);
  assert.deepEqual(await shown(k, left), ['out.speak Let me look.', 'reminder The station is open until ten.', 'out.speak Which fuel do you want?']);
});

test("what the log is read to owe of Kokoro's answers, by each half's rules, and what is left for Koe to take up", () => {
  let seq = 0;
  /** @param {string} type @param {any} data @param {Record<string, string>} [texts] */
  const ev = (type, data, texts = {}, actor = 'shiori') => [{ type, seq: ++seq, ts: 1000 * seq, scope: 't1', actor, data }, { texts, images: [] }];
  const typed = () => ev('msg.user', { split: true, wake: 'w1' }, { text: 'Q?' });
  const heard = () => ev('heard', { half: 'koe', id: `h${seq}`, text: 'thanks' });
  const note = (/** @type {number} */ n, /** @type {any} */ data = {}) => ev('note', { from: 'kokoro', half: 'kokoro', why: 'tool', mode: 'append', ...data }, { text: `n${n}`, forUser: `A${n}` });
  const bare = (why = 'gated:ask') => ev('note', { from: 'kokoro', half: 'kokoro', why }, { text: 'Kokoro wants to ask: which?' });
  /** A chat Koe's reply, which had read the log to `to`, its calls with no result yet. @param {number} to @param {...string} calls */
  const reply = (to, ...calls) => ev('model.turn', { tag: 'koe', half: 'koe', wake: 'w1', endLogged: true, context: { from: 1, to } }, { parts: JSON.stringify((calls.length ? calls : ['speak']).map((name, i) => ({ type: 'tool_call', id: `c${seq}.${i}`, name, input: {} }))) });
  const line = (type = 'out.speak') => ev(type, { half: 'koe', id: 'c1', wake: 'w1', card: { title: 'x' }, question: 'q', options: [] }, { text: 'A' });
  const live = (/** @type {any} */ data = {}, type = 'out.speak') => ev(type, { half: 'koe', wake: 'l1', live: true, card: { title: 'x' }, ...data }, { text: 'A' });
  const card = (text = 'A1', data = {}) => ev('reminder', { watch: '', answer: true, ...data, text }, {}, 'system');
  const error = (/** @type {string} */ kind) => ev('error', { half: 'koe', wake: 'w1', kind }, {}, 'system');
  /** @type {[string, () => any[][], string, boolean][]} what is owed, and whether Koe is woken for something of hers */
  const rows = [
    ['told, never said', () => [typed(), reply(1), note(1)], 'A1', true], // her turn was cut at something else
    ['told as she waited for it', () => [typed(), reply(1, 'wait'), note(1)], 'A1', false],
    ['told as she waited, with a sleep after the wait', () => [typed(), reply(1, 'wait', 'sleep'), note(1)], 'A1', false],
    ['told as she waited, with words of hers after the wait', () => [typed(), reply(1, 'wait', 'speak'), note(1)], 'A1', true],
    ['told as they spoke into her wait', () => [typed(), reply(1, 'wait'), note(1), ev('heard', { half: 'koe', id: 'h9', answer: 'c1.0', text: 'And parking?' }), ev('tool.result', { half: 'koe', id: 'c1.0', name: 'wait', ok: true, heard: ['h9'] }, { content: 'The user said:' })], 'A1', true],
    // Not begun: her wait stands behind a call still running, and what that turn had still to do (their next line, to pass on) is hers to take up.
    ['told as she says her word on their next line, not yet passed on', () => [heard(), reply(1, 'speak', 'tell_kokoro', 'wait'), note(1)], 'A1', true],
    ['told as she still says the answer before', () => [typed(), reply(1, 'speak', 'wait'), note(1)], 'A1', true],
    ['told as she thinks on what her tool read for their line', () => { const t = heard(); const r = reply(1, 'list'); return [t, r, ev('tool.result', { half: 'koe', id: `c${seq - 1}.0`, name: 'list', ok: true }, { content: 'x' }), note(1)]; }, 'A1', true],
    ['two in a row', () => [typed(), reply(1, 'wait'), note(1), note(2)], 'A1 A2', false],
    ['an urgent one takes back the one before it', () => [typed(), reply(1, 'wait'), note(1), note(2, { mode: 'immediate' })], 'A2', false],
    ["an urgent question of Koe's does not", () => [typed(), reply(1, 'wait'), note(1), ev('note', { from: 'koe', half: 'koe', why: 'tool', mode: 'immediate' }, { text: 'Q2' })], 'A1', false],
    ['said whole in Live, then they speak', () => [typed(), note(1), live(), heard()], '', true],
    ['cut in Live', () => [typed(), note(1), live({ cut: true })], 'A1', false],
    ['a card of a live Koe, after a chat reply that had not read it', () => [typed(), reply(1), note(1), live({}, 'out.show')], '', true],
    ['said by a chat Koe who had read it', () => [typed(), note(1), reply(2), line()], '', true],
    ["a chat Koe's word from a reply that had not", () => [typed(), note(1), reply(1), line()], 'A1', true],
    ['the next one comes as she says the first', () => [typed(), note(1), reply(2), note(2), line()], 'A2', true],
    ['her question with buttons', () => [typed(), note(1), reply(2, 'ask'), line('out.ask'), error('left')], '', false],
    ['a model that fails', () => [typed(), note(1), error('model')], 'A1', false],
    ["a question of Kokoro's, then an answer, then its card", () => [typed(), reply(1, 'wait'), bare(), note(2), card('A2')], '', true],
    ['two, the first on its card', () => [typed(), reply(1, 'wait'), note(1), note(2), card()], 'A2', false],
    ["an older annai's card, with no mark of an answer, matched by its words", () => [typed(), reply(1, 'wait'), note(1), card('A1', { answer: undefined, title: "Shiori's answer" })], '', false],
    ["a timer's card", () => [typed(), reply(1, 'wait'), note(1), card('pill', { watch: 'w', answer: undefined })], 'A1', false],
    ["Kokoro's own card", () => [typed(), reply(1, 'wait'), note(1), ev('out.show', { half: 'kokoro', card: { title: 'Map' } })], 'A1', false],
    ["Koe's own note, then her call for what they said into her wait fails: that turn is over", () => [heard(), reply(1, 'tell_kokoro', 'wait'), ev('note', { from: 'koe', half: 'koe', why: 'tool' }, { text: 'Q?' }), ev('heard', { half: 'koe', id: 'h9', answer: 'c1.1', text: 'And parking?' }), ev('tool.result', { half: 'koe', id: 'c1.1', name: 'wait', ok: true, heard: ['h9'] }, { content: 'The user said:' }), ev('error', { half: 'koe', wake: 'w1', kind: 'model', to: 1 }, {}, 'system')], '', false],
    ["Kokoro's card after a line of theirs", () => [heard(), ev('out.show', { half: 'kokoro', card: { title: 'Map' } })], '', true],
    ["Kokoro's own words after a line of theirs", () => [heard(), ev('out.speak', { half: 'kokoro' }, { text: 'A1' })], '', false],
    ["Kokoro's question after a line of theirs", () => [heard(), ev('out.ask', { half: 'kokoro', question: 'Which?', options: ['A'] })], '', false],
    ["a live Koe's card after a line of theirs", () => [heard(), live({}, 'out.show')], '', false],
    ["one Shiori's card, with no half, after a line it heard: annai had one Shiori then", () => [ev('heard', { id: 'h1', text: 'x' }), ev('out.show', { card: { title: 'Map' } })], '', false],
    ["Kokoro's search card", () => [typed(), reply(1, 'wait'), note(1), ev('grounded', { half: 'kokoro', wake: 'w2', links: [] }, { text: 'x' })], 'A1', false],
    ["Kokoro's own words", () => [typed(), reply(1, 'wait'), note(1), ev('out.speak', { half: 'kokoro' }, { text: 'A1' })], '', false],
    ["annai's own question", () => [typed(), reply(1, 'wait'), note(1), ev('out.ask', { half: 'kokoro', own: true, question: 'Remove it?', options: ['Yes'] }, {}, 'system')], 'A1', false],
    ['no words for them', () => [typed(), reply(1, 'wait'), bare('tool')], '', true],
  ];
  for (const [name, log, owed, takesUp] of rows) {
    for (const half of /** @type {('one' | 'kokoro' | 'koe')[]} */ (['one', 'kokoro', 'koe'])) {
      seq = 0;
      const t = new Transcript({ half });
      for (const [e, r] of /** @type {any} */ (log())) t.apply(e, r);
      assert.equal(t.owedReminders.map((r) => r.text).join(' '), owed, `${name}, ${half}`);
      if (half === 'koe') assert.equal(t.unanswered, takesUp, name);
    }
  }
});
test('Koe · Chat, voice on: a reminder owed beside an answer is still said aloud, the answer not', async (t) => {
  useClock(t);
  const k = await agentKit([[{ text: '' }]], { open: false, koe: { type: [{ text: '' }] }, voice: {} });
  await waitedFor(k, fromKokoro('A1', 'A1'));
  await wrote(k, { type: 'reminder.held', actor: 'system', data: { reminders: [{ watch: 'w', text: 'Leave now' }], page: 'gone' } });
  const a = await page(k, { ...k.llm });
  k.agent = a.agent;
  await a.agent.open(k.trip);
  a.started();
  await wait(1);
  await idleAtOnce(k, 1e6);
  await wait(100);
  assert.deepEqual([k.said, await shown(k)], [['Leave now'], ['reminder A1', 'reminder aloud Leave now']]);
  a.agent.leaving(true);
});

test('Koe · Chat, voice on: they speak into her wait as the first answer comes and open another conversation while she thinks on it: coming back, that line is answered', async (t) => {
  useClock(t);
  const k = await agentKit([[{ text: '' }]], { koe: { type: [{ text: '' }] }, voice: { mode: 'on', dictation: true, speechIn: ['dictation'] } });
  let id = 0;
  const made = { koe: 0, kokoro: 0 };
  k.llm.types().get('scripted').run = async function* (/** @type {any} */ { model, request, signal }) {
    const who = model.providerId === 'model-koe' ? 'koe' : 'kokoro';
    const ms = who === 'koe' ? [15, 2000, 30][Math.min(made.koe++, 2)] : [300, 60][Math.min(made.kokoro++, 1)];
    await new Promise((ok, no) => { const h = setTimeout(ok, ms); signal?.addEventListener('abort', () => { clearTimeout(h); no(signal.reason); }, { once: true }); });
    for (const c of who === 'kokoro' ? kokoro(request, {}) : koe(request, {})) yield { type: 'tool_call', id: `c${id++}`, ...c };
    yield { type: 'stop', reason: 'tool' };
  };
  k.agent.send('Q1 line');
  await until(() => k.agent.state.name === 'listening' && k.agent.koe.busy);
  k.platform.dictation.begin();
  while (!(await k.events(['note'])).some((/** @type {any} */ e) => e.data.from === 'kokoro')) await wait(2);
  await wait(20);
  k.platform.dictation.late('Q2 line');
  await until(() => made.koe === 2);
  await wait(300); // her request on it is out
  const left = k.trip;
  await k.agent.open(await createTrip(k.ws, { title: 'Carmel' }));
  await idleAtOnce(k, 1e6);
  await k.agent.open(left);
  await idleAtOnce(k, 1e6);
  assert.ok((await shown(k, left)).some((x) => /A2/.test(x)), JSON.stringify(await shown(k, left)));
});

test('Koe · Chat, voice on: they say a line, open another conversation before Koe has passed it on, and are answered there: coming back, the line is answered', async (t) => {
  useClock(t);
  const k = await agentKit([[{ text: '' }]], { koe: { type: [{ text: '' }] }, voice: { mode: 'on', dictation: true, speechIn: ['dictation'] } });
  let id = 0;
  let asked = 0;
  k.llm.types().get('scripted').run = async function* (/** @type {any} */ { model, request, signal }) {
    const who = model.providerId === 'model-koe' ? 'koe' : 'kokoro';
    const ms = who === 'koe' && !asked++ ? 60_000 : 20; // her first reply never comes: the switch cuts it
    await new Promise((ok, no) => { const h = setTimeout(ok, ms); signal?.addEventListener('abort', () => { clearTimeout(h); no(signal.reason); }, { once: true }); });
    for (const c of who === 'kokoro' ? kokoro(request, {}) : koe(request, {})) yield { type: 'tool_call', id: `c${id++}`, ...c };
    yield { type: 'stop', reason: 'tool' };
  };
  await k.agent.voice?.unlock?.();
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.say('Q1 line');
  await until(() => asked === 1);
  const left = k.trip;
  const other = await createTrip(k.ws, { title: 'Carmel' });
  await k.agent.open(other);
  k.agent.send('Q2 line');
  await idleAtOnce(k, 1e6);
  assert.ok((await shown(k, other)).some((x) => /A2/.test(x)), 'answered there');
  await k.agent.open(left);
  await idleAtOnce(k, 1e6);
  assert.deepEqual((await shown(k, left)).filter((x) => /A1/.test(x)).length, 1, JSON.stringify(await shown(k, left)));
});

const VOICE = { mode: /** @type {const} */ ('on'), dictation: true, speechIn: ['dictation'] };
const [NOBODY, ANSWER] = ["Shiori can't reach her model", "Shiori's answer"];
/**
 * Koe · Chat on the page that lives: the signal goes as Kokoro tells Koe A1, and is back `back` ms later. A call without it fails as `kind`: 'unreachable' at once, 'network' (a reply that
 * drops) asked again after 1 s and 3 s, as the app asks. Five minutes on, with signal, they write again; then annai is opened again.
 * @param {import('node:test').TestContext} t @param {{ kind?: 'unreachable' | 'network', back?: number, only?: string, goesOn?: boolean, asked?: (k: any) => void, leaves?: boolean }} o
 *   only: whose calls fail (all); asked: as Kokoro is asked to tell them herself; leaves: the page goes then
 * @returns {Promise<{ told: string[], cards: string[], said: string[] }>} each answer the log says they got, annai's cards, and the answers said aloud
 */
async function signalGoes(t, { kind = 'unreachable', back = Infinity, only = '', goesOn, asked, leaves }) {
  useClock(t);
  const k = await agentKit([[{ text: '' }]], { koe: { type: [{ text: '' }] }, voice: VOICE, waits: true });
  let on = true;
  let id = 0;
  k.llm.types().get('scripted').run = async function* (/** @type {any} */ { model, request, signal }) {
    const who = model.providerId === 'model-koe' ? 'koe' : 'kokoro';
    if (!on && who === 'kokoro' && JSON.stringify(request.messages).includes("Koe can't speak right now")) {
      if (leaves) k.agent.leaving(true);
      asked?.(k);
    }
    await new Promise((ok, no) => { const h = setTimeout(ok, only && who === 'koe' ? 40 : 20); signal?.addEventListener('abort', () => { clearTimeout(h); no(signal.reason); }, { once: true }); });
    if (!on && who.startsWith(only)) throw new ProviderError(kind, 'no signal');
    const calls = who === 'koe' ? koe(request, {}) : kokoro(request, { goesOn });
    for (const c of calls) yield { type: 'tool_call', id: `c${id++}`, ...c };
    if (calls.some((c) => c.name === 'tell_koe' && c.input.text === 'A1')) {
      on = false;
      if (back < Infinity) setTimeout(() => { on = true; }, back);
    }
    yield { type: 'stop', reason: 'tool' };
  };
  /** @type {string[]} */
  const cards = [];
  k.agent.on('notice', (/** @type {any} */ x) => cards.push(x.title));
  await k.agent.voice?.unlock();
  k.agent.send('Q1 line');
  await wait(1);
  await idleAtOnce(k, 1e6);
  await wait(300_000);
  on = true;
  if (!leaves) k.agent.send('Q2 line');
  await wait(1);
  await idleAtOnce(k, 1e6);
  k.agent.leaving(true);
  const a = await page(k, { ...k.llm });
  k.agent = a.agent;
  a.agent.on('notice', (/** @type {any} */ x) => cards.push(x.title));
  await a.agent.open(k.trip);
  a.started();
  await wait(1);
  await idleAtOnce(k, 1e6);
  a.agent.leaving(true);
  const answers = (/** @type {string[]} */ xs) => xs.filter((x) => nums(x, 'A').length);
  return { told: answers(await shown(k)), cards, said: answers(k.said) };
}
for (const [name, o, told, cards, said] of /** @type {[string, Parameters<typeof signalGoes>[1], string[], string[], string[]][]} */ ([
  ['for good, each call failing at once: the answer is on a card and said aloud', {}, ['reminder aloud A1', 'out.speak A2'], [NOBODY, ANSWER], ['A1', 'A2']],
  ['for good, each reply dropping: the answer is on a card and said aloud once neither half gets through', { kind: 'network' }, ['reminder aloud A1', 'out.speak A2'], [NOBODY, ANSWER], ['A1', 'A2']],
  ['and is back after 3 s: Koe, asked again, says it, with no card', { kind: 'network', back: 3000 }, ['out.speak A1', 'out.speak A2'], [], ['A1', 'A2']],
  ['and is back after 6 s, neither half through: the answer is on a card and said aloud, as with no signal at all', { kind: 'network', back: 6000 }, ['reminder aloud A1', 'out.speak A2'], [NOBODY, ANSWER], ['A1', 'A2']],
  ["for Kokoro's next step alone: Koe says it, with no card", { goesOn: true, only: 'kokoro' }, ['out.speak A1', 'out.speak A2'], [], ['A1', 'A2']],
  ['for good, and they stop her: no card at the Stop, and Koe says it with their next line', { asked: (k) => k.agent.stop() }, ['out.speak A1', 'out.speak A2'], [], ['A1', 'A2']],
  ['for good, and the page goes before Kokoro has given up: the next opening shows it, silently', { leaves: true }, ['reminder A1'], [ANSWER], []],
])) test(`Koe · Chat, voice on: the signal goes as Koe is told an answer, ${name}; once, whatever comes after`, async (t) => {
  assert.deepEqual(await signalGoes(t, o), { told, cards, said });
});

test('Koe · Chat, no signal: two answers Koe had to say are both on cards, in order, once', async (t) => {
  useClock(t);
  const none = [{ error: 'unreachable', message: 'no signal' }];
  const k = await agentKit([none], { koe: { type: none }, voice: VOICE });
  for (const a of ['A1', 'A2']) await k.agent.channel.send('kokoro', a, 'append', 'tool', undefined, undefined, a);
  await idleAtOnce(k, 1e6);
  assert.deepEqual((await shown(k)).filter((x) => x.startsWith('reminder')), ['reminder aloud A1', 'reminder aloud A2']);
});

test('Koe · Chat: an answer comes while her word on their line is being made, and the signal goes after that word: it is on a card, as her word had not read it', async (t) => {
  useClock(t);
  const none = { error: 'unreachable', message: 'no signal' };
  const k = await agentKit([[none]], { koe: { type: [{ delayMs: 50, toolCalls: [{ name: 'speak', input: { text: 'One moment.' } }, LOOK] }, none] }, voice: VOICE });
  k.agent.send('Q1 line');
  await wait(30);
  await k.agent.channel.send('kokoro', 'A1', 'append', 'tool', undefined, undefined, 'A1');
  await idleAtOnce(k, 1e6);
  assert.deepEqual((await shown(k)).filter((x) => !x.startsWith('error')), ['out.speak One moment.', 'reminder aloud A1']);
});

test("Koe · Chat, voice off: her model refuses as a watch fires, and answers again before Kokoro is done looking it up: she tells Koe, who says it, and no card shows it too", async (t) => {
  useClock(t);
  const calls = (/** @type {any[]} */ ...toolCalls) => ({ toolCalls });
  const k = await agentKit([[calls({ name: 'linger', input: {} }), calls({ name: 'tell_koe', input: { text: 'A1', for_user: 'A1' } }), sleep]],
    { koe: { type: [{ error: 'auth', message: 'bad key' }, calls({ name: 'speak', input: { text: 'A1' } }, SLEEP)] }, voice: { mode: 'off' } });
  k.agent.addLoopTools([{ name: 'linger', pluginId: 'core', group: 'Talk', description: 'Looks for long.', input: { type: 'object', properties: {} }, run: async () => { k.llm.bench.clear('m-koe'); await wait(100_000); return 'Found.'; } }]);
  k.agent.wake({ kind: 'trigger', text: 'Your watch fired: near the shop.' });
  await idleAtOnce(k, 1e6);
  assert.deepEqual((await shown(k)).filter((x) => !x.startsWith('error')), ['out.speak A1']);
});

/** A card or a question of Kokoro's with no `speak`, Koe down: [what it is called, the entry it leaves, her reply's events, what they tap on it]. @type {[string, string, any[], string?][]} */
const UNSPOKEN = [
  ['on a card', 'out.show', [{ type: 'tool_call', id: 'p', name: 'show', input: { card: { title: 'Ramen Nagi', text: RAMEN } } }, { type: 'tool_call', id: 's', name: 'sleep', input: {} }, { type: 'stop', reason: 'tool' }]],
  ['in a question with buttons', 'out.ask', [{ type: 'tool_call', id: 'p', name: 'ask', input: { question: `${RAMEN} Shall I add it?`, options: ['Yes', 'No'] } }, { type: 'stop', reason: 'tool' }], 'No'],
];
for (const [how, entry, reply, tap] of UNSPOKEN) for (const later of ['their next line finds no signal', 'annai is opened again']) test(`Koe · Chat's model fails as it is given an answer, and Kokoro, asked to tell them herself, does so ${how}: no card of annai's in that turn; ten minutes on ${later}: it is on a silent card that begins with when it was written`, async (t) => {
  useClock(t);
  const k = await agentKit([[{ text: '' }]], { koe: { type: [{ text: '' }] }, voice: VOICE });
  let gone = false;
  let asked = 0;
  k.llm.types().get('scripted').run = async function* (/** @type {any} */ { model }) {
    await wait(20);
    if (model.providerId === 'model-koe' || gone) throw new ProviderError('unreachable', 'no signal');
    yield* asked++ ? [{ type: 'tool_call', id: `s${asked}`, name: 'sleep', input: {} }, { type: 'stop', reason: 'tool' }] : reply;
  };
  /** @type {string[]} */
  const cards = [];
  const hear = (/** @type {any} */ agent) => agent.on('notice', (/** @type {any} */ x) => { if (x.title === ANSWER) cards.push(x.body); });
  hear(k.agent);
  await k.agent.voice?.unlock();
  await k.agent.channel.send('kokoro', RAMEN, 'append', 'tool', undefined, undefined, RAMEN);
  if (tap) {
    for (let i = 0; i < 100 && !(await k.events(['out.ask'])).length; i++) await wait(100);
    k.agent.send(tap);
  }
  await idleAtOnce(k, 1e6);
  assert.deepEqual([(await k.events([entry])).length, await k.events(['reminder'])], [1, []]);
  await wait(600_000); // Koe's rest is over
  gone = true;
  if (later === 'annai is opened again') {
    k.agent.leaving(true);
    const a = await page(k, { ...k.llm });
    k.agent = a.agent;
    hear(a.agent);
    await a.agent.open(k.trip);
    a.started();
  } else k.agent.send('Q2 line');
  await wait(1);
  await idleAtOnce(k, 1e6);
  k.agent.leaving(true);
  const [note] = await k.events(['note']);
  assert.deepEqual([(await shown(k)).filter((x) => x.startsWith('reminder')), cards], [[`reminder ${RAMEN}`], [`${when(note.ts)} · ${RAMEN}`]]);
});

test("Koe · Chat, voice on: her model refuses as she is given an answer, a map of Kokoro's made before she had read so comes up, and the signal goes: no card of annai's in that turn, and annai opened again ten minutes on shows the answer on a silent one", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'tell_koe', input: { text: 'A1', for_user: 'A1' } }] }, { delayMs: 3000, toolCalls: [{ name: 'show', input: { card: { title: 'Map', text: 'The way there' } } }, LOOK] }, { error: 'unreachable', message: 'no signal' }]],
    { koe: { type: [{ error: 'auth', message: 'bad key' }] }, voice: VOICE });
  k.agent.kokoro.wake({ kind: 'trigger', text: 'Your watch fired: near the shop.' });
  await idleAtOnce(k, 1e6);
  assert.deepEqual([(await k.events(['out.show'])).length, await k.events(['reminder'])], [1, []]);
  await wait(600_000);
  k.agent.leaving(true);
  const a = await page(k, { ...k.llm });
  k.agent = a.agent;
  await a.agent.open(k.trip);
  a.started();
  await wait(1);
  await idleAtOnce(k, 1e6);
  a.agent.leaving(true);
  assert.deepEqual((await shown(k)).filter((x) => x.startsWith('reminder')), ['reminder A1']);
});

test("Koe · Chat, voice on: Koe is down, Kokoro's reply searches and looks up her notes with no word of the answer, and the signal goes: it is on a card", async (t) => {
  useClock(t);
  const k = await agentKit([[{ text: '' }]], { koe: { type: [{ text: '' }] }, voice: VOICE });
  let asked = 0;
  k.llm.types().get('scripted').run = async function* (/** @type {any} */ { model }) {
    await wait(20);
    if (model.providerId === 'model-koe' || asked++) throw new ProviderError('unreachable', 'no signal');
    yield { type: 'attribution', source: 'google', links: [{ url: 'https://example.com', title: 'Ramen Nagi' }], text: '', html: '' };
    yield { type: 'tool_call', id: 'l', ...LOOK };
    yield { type: 'stop', reason: 'tool' };
  };
  await k.agent.voice?.unlock();
  await k.agent.channel.send('kokoro', RAMEN, 'append', 'tool', undefined, undefined, RAMEN);
  await idleAtOnce(k, 1e6);
  assert.deepEqual([(await k.events(['grounded'])).length, (await shown(k)).filter((x) => x.startsWith('reminder'))], [1, [`reminder aloud ${RAMEN}`]]);
});

test('Koe · Chat, voice on: they stop her before Koe says an answer, and two minutes on there is no signal: it is on a card that begins with when it was written, and is not read aloud', async (t) => {
  useClock(t);
  const none = { error: 'unreachable', message: 'no signal' };
  const k = await agentKit([[none]], { koe: { type: [{ delayMs: 5000, toolCalls: [{ name: 'speak', input: { text: 'A1' } }, SLEEP] }, none] }, voice: VOICE });
  /** @type {string[]} */
  const cards = [];
  k.agent.on('notice', (/** @type {any} */ x) => { if (x.title === ANSWER) cards.push(x.body); });
  await k.agent.voice?.unlock();
  await k.agent.channel.send('kokoro', 'A1', 'append', 'tool', undefined, undefined, 'A1');
  await wait(1000); // Koe's request with the note is out
  k.agent.stop();
  await idleAtOnce(k, 1e6);
  await wait(120_000); // LATE_MS: from two minutes on it isn't read aloud
  k.agent.send('Q2 line');
  await wait(1);
  await idleAtOnce(k, 1e6);
  const [note] = await k.events(['note']);
  assert.deepEqual([(await shown(k)).filter((x) => x.startsWith('reminder')), cards, k.said.filter((x) => x.includes('A1'))], [['reminder A1'], [`${when(note.ts)} · A1`], []]);
});

test('Koe · Chat, voice on: a link that hangs, Koe 8 s and then Kokoro 30 s: the card is still read aloud', async (t) => {
  useClock(t);
  const none = { error: 'unreachable', message: 'no signal' };
  const k = await agentKit([[{ delayMs: 30_000, ...none }]], { koe: { type: [{ delayMs: 8_000, ...none }] }, voice: VOICE });
  await k.agent.voice?.unlock();
  await k.agent.channel.send('kokoro', 'A1', 'append', 'tool', undefined, undefined, 'A1');
  await wait(1);
  await idleAtOnce(k, 1e6);
  assert.deepEqual((await shown(k)).filter((x) => x.startsWith('reminder')), ['reminder aloud A1']);
});

test('Koe · Chat, voice on: Koe gives up on an answer while Kokoro is still looking something up, the word of it joining that turn, and the signal is gone as it ends: it is on a card', async (t) => {
  useClock(t);
  const none = { error: 'unreachable', message: 'no signal' };
  const k = await agentKit([[{ toolCalls: [{ name: 'tell_koe', input: { text: 'A1', for_user: 'A1' } }, { name: 'linger', input: {} }] }, none]], { koe: { type: [none] }, voice: VOICE });
  k.agent.addLoopTools([{ name: 'linger', pluginId: 'core', group: 'Talk', description: 'Looks for long.', input: { type: 'object', properties: {} }, run: async () => { await wait(5000); return 'Found.'; } }]);
  k.agent.kokoro.wake({ kind: 'trigger', text: 'Your watch fired: near the shop.' });
  await idleAtOnce(k, 1e6);
  assert.deepEqual((await shown(k)).filter((x) => x.startsWith('reminder')), ['reminder aloud A1']);
});

test('Koe · Chat, voice off: Koe still owes an answer a watch brought, and the signal goes: it is on a silent card', async (t) => {
  useClock(t);
  const none = { error: 'unreachable', message: 'no signal' };
  const k = await agentKit([[{ toolCalls: [{ name: 'tell_koe', input: { text: 'A1', for_user: 'A1' } }, SLEEP] }, none]], { koe: { type: [sleep, none] }, voice: { mode: 'off' } });
  k.agent.kokoro.wake({ kind: 'trigger', text: 'Your watch fired: near the shop.' });
  await idleAtOnce(k, 1e6);
  assert.deepEqual((await shown(k)).filter((x) => x.startsWith('reminder')), ['reminder A1']);
});

test('Koe · Chat, voice on: another conversation is opened while Kokoro is asked to tell them: no card then, in the one being left, and a silent one when they come back', async (t) => {
  useClock(t);
  const none = { error: 'unreachable', message: 'no signal' };
  const k = await agentKit([[{ delayMs: 2000, ...none }]], { koe: { type: [none] }, voice: VOICE });
  const other = await createTrip(k.ws, { title: 'Oslo' });
  await k.agent.channel.send('kokoro', 'A1', 'append', 'tool', undefined, undefined, 'A1');
  await wait(300);
  await k.agent.open(other);
  await idleAtOnce(k, 1e6);
  assert.deepEqual((await shown(k)).filter((x) => x.startsWith('reminder')), []);
  await k.agent.open(k.trip);
  await idleAtOnce(k, 1e6);
  assert.deepEqual((await shown(k)).filter((x) => x.startsWith('reminder')), ['reminder A1']);
});

test("Koe · Live's session is refused, with no chat model for her, and Kokoro has no signal: the answer, and a reminder that came with it, are each on a card and said aloud, and not again at the next opening", async () => {
  const k = await liveKit([], { kokoro: [[{ error: 'unreachable', message: 'no signal' }]], server: { closeWith: { code: 1011, reason: 'Internal error encountered.' } } });
  await k.agent.voice?.unlock();
  await k.agent.channel.send('kokoro', RAMEN, 'append', 'tool', undefined, undefined, RAMEN);
  k.agent.wake({ kind: 'trigger', text: 'Your watch fired: Leave now.', fallbacks: [{ watch: 'w', text: 'Leave now' }] });
  await logged(k, 'reminder', (e) => e.data.answer);
  await k.agent.idle();
  const before = k.server.connections().length;
  k.agent.hush('away');
  k.agent.leaving(true);
  await reopened(k, { ...k.llm }, { before });
  assert.deepEqual((await shown(k)).filter((x) => x.startsWith('reminder')), ['reminder aloud Leave now', `reminder aloud ${RAMEN}`]);
  await k.server.stop();
});
after(() => { setTimeout(() => process.exit(), 300).unref(); }); // a dead page leaves waits that nothing ends

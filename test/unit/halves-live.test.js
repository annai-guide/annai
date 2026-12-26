// K5: Koe live (the Koe and Kokoro design, "Realtime sessions"; plan K5), against the stand-in realtime server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProviderError } from '../../src/core/llm/contract.js';
import { until, rescript, slowEntry, settlesOnlyAfter, raw, watchShared, idleAtOnce, micOpens, assertStopOpenedNoMic, assertDockNotListening } from './agent-kit.js';
import { tripTools } from '../../src/core/agent/trip-tools.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { readConfig, saveRoles } from '../../src/core/llm/config.js';
import { liveKit, lives, blocks, got, texts, soon, tone, say, sleep, ARRIVING } from './koe-live-kit.js';
import { quiet, cat } from './voice-kit.js';
import { createTrip, ME } from '../../src/core/scopes.js';
import { isoInZone } from '../../src/core/time.js';
import { tapShiori } from '../../src/ui/plus.js';
import { pluginUi } from '../../src/ui/slots.js';
import { mediaKeys } from '../../src/ui/media-keys.js';
import { Live } from '../../src/core/live/live.js';
import { ManualClock } from '../../src/core/live/clock.js';
import { at, iso, off, LA, BIXBY } from './live-kit.js';
import { GATHER } from '../../src/core/agent/loop.js';

/** @param {any[]} cards @param {string} title */
const count = (cards, title) => cards.filter((n) => n.title === title).length;

// Task 1: choosing the pathway.
test("a realtime model first in Koe's list: Koe is live; resting, the text model after it talks", async () => {
  const k = await liveKit([], { koe: { talk: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    assert.equal(k.agent.koeState, 'live');
    k.llm.bench.bench('m-live', 60_000);
    assert.equal(await k.agent.split(), true);
    assert.equal(k.agent.koeState, 'text');
  } finally {
    await k.done();
  }
});

/**
 * Koe · Live, a talk whose entries are written by hand: what they say, what Koe passes on; Koe says each note of Kokoro's. @param {any[]} replies Kokoro's
 * @param {(n: number, w: { heard: (id: string, text: string) => Promise<any>, typed: (text: string) => Promise<any>, asks: (text: string) => Promise<any> }) => Promise<unknown> | void} during while her nth request is out
 * @param {number} [delayMs] how long Koe takes to say a note
 */
async function byHand(replies, during, delayMs = 0) {
  let calls = 0;
  /** @type {any} */
  let k = null;
  const w = {
    heard: (/** @type {string} */ id, /** @type {string} */ text) => k.agent.koe.log({ type: 'heard', actor: 'user', data: { id, ms: 900, source: 'live', text } }),
    typed: (/** @type {string} */ text) => k.agent.koe.log({ type: 'msg.user', actor: 'user', data: { wake: 'l1', split: true }, texts: [['text', text]] }),
    asks: (/** @type {string} */ text) => k.agent.channel.send('koe', text, 'append', 'tool'),
  };
  k = await liveKit([], {
    kokoro: [replies],
    server: { onText: { match: /from_kokoro/, turn: { said: 'Here it is.', audio: tone(0.3), delayMs } } },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await during(++calls, w); },
  });
  assert.equal(k.agent.koeState, 'live');
  /** What she has told Koe, and her requests, once all is quiet. */
  const all = async () => { await k.agent.idle(); return [(await k.events(['note'])).filter((/** @type {any} */ e) => e.data.from === 'kokoro').map((/** @type {any} */ e) => e.data.text), calls]; };
  /** The same after another conversation was opened and this one again. */
  const back = async () => { await k.agent.open(await createTrip(k.ws, { title: 'Elsewhere' })); await k.agent.idle(); await k.agent.open(k.trip); return all(); };
  return { k, w, all, back };
}
const TELLS = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'tell_koe', input: { text, for_user: text } }, { name: 'sleep', input: {} }] });
const LOOKS = { toolCalls: [{ name: 'list', input: { path: '/trip/' } }] };

// Koe · Live as in chat: what Koe heard and passes on is written as she does it (0 of 527 notes of a real live Koe came before the line).
test("Koe live: a second question said while Kokoro works, passed on while her last request, which has the line, is out: she answers both, and Koe's note takes no turn, nor does the same asked again, nor coming back", async () => {
  const both = 'Check-in is at 3, and parking is free.';
  const { k, w, all, back } = await byHand([LOOKS, TELLS(both), TELLS('Again.')], (n, w) => (n === 1 ? w.heard('h-2', 'and is there parking') : n === 2 ? w.asks('Is there parking?') : undefined));
  try {
    await w.heard('h-1', 'when is check-in');
    await w.asks('When is check-in?');
    await soon(async () => (await k.events(['note'])).some((/** @type {any} */ e) => e.data.from === 'kokoro'), 10_000);
    const after = [[both], 2];
    assert.deepEqual(await all(), after);
    assert.ok(JSON.stringify(k.sent['model-0'][1].messages).includes('and is there parking') && !JSON.stringify(k.sent['model-0'][1].messages).includes('Is there parking?'), 'her second request has the line, not the question');
    await w.asks('Is there parking?');
    assert.deepEqual(await all(), after);
    assert.deepEqual(await back(), after, 'nothing taken up');
  } finally {
    await k.done();
  }
});

// Koe saying the first answer wakes Kokoro once more, with the second line in her request ("Koe answered the user"): she can answer it there, before Koe has passed it on.
test('Koe live: Koe says the first answer before it passes on a second line, and Kokoro, woken for that, answers it: the note takes no turn of hers, and coming back takes nothing up', async () => {
  const { k, w, all, back } = await byHand([LOOKS, TELLS('Check-in is at 3.'), TELLS('Parking is free.'), sleep, TELLS('Again.')], (n, w) => (n === 1 ? w.heard('h-2', 'and is there parking') : undefined));
  try {
    await w.heard('h-1', 'when is check-in');
    await w.asks('When is check-in?');
    await soon(async () => (await k.events(['wake'])).some((/** @type {any} */ e) => e.data.reasons.some((/** @type {any} */ x) => x.text === 'Koe answered the user')), 20_000);
    const after = [['Check-in is at 3.', 'Parking is free.'], 3];
    assert.deepEqual(await all(), after, 'woken for what Koe said');
    await w.asks('Is there parking?');
    assert.deepEqual(await all(), after);
    assert.deepEqual(await back(), after, 'nothing taken up');
  } finally {
    await k.done();
  }
});

// The order of a kept test talk: what they typed is passed on only after they have taken it back aloud and she has said so.
for (const stale of ['Please move our dinner tonight to eight.', 'They want dinner tonight at eight.']) for (const late of ['while her request is out', 'once her turn is over']) test(`Koe live: a line they typed, passed on as "${stale}" ${late}, after they took it back aloud and Koe said so: no turn of hers, and coming back takes nothing up`, async () => {
  const { k, w, all, back } = await byHand([LOOKS, TELLS('Dinner stays at seven.'), sleep, TELLS('Dinner is moved to eight.')],
    (n, w) => (n === 1 ? w.heard('h-1', 'No, keep it at seven.') : n === 3 && late === 'while her request is out' ? w.asks(stale) : undefined));
  try {
    await w.typed('Please move our dinner tonight to eight.');
    await soon(async () => (await k.events(['wake'])).some((/** @type {any} */ e) => e.data.reasons.some((/** @type {any} */ x) => x.text === 'Koe answered the user')), 20_000);
    if (late === 'once her turn is over') {
      await all();
      await w.asks(stale);
    }
    const after = [['Dinner stays at seven.'], 3];
    assert.deepEqual(await all(), after);
    assert.deepEqual(await back(), after, 'nothing taken up');
  } finally {
    await k.done();
  }
});

test("Koe live: a typed question Kokoro has left to Koe, passed on word for word once she has told Koe what they said since: the note itself wakes nobody, Koe's next word does, and she answers it", async () => {
  const { k, w, all, back } = await byHand([LOOKS, TELLS('Parking is free.'), TELLS('Your trip is nine days.'), sleep], (n, w) => (n === 1 ? w.heard('h-1', 'and is there parking') : undefined), 700);
  try {
    await w.typed('How many days is this trip?');
    await soon(async () => (await k.events(['note'])).length > 0 && !k.agent.kokoro.busy, 10_000);
    await w.asks('How many days is this trip?');
    await soon(async () => (await k.events(['note'])).filter((/** @type {any} */ e) => e.data.from === 'kokoro').length > 1, 10_000);
    const after = [['Parking is free.', 'Your trip is nine days.'], 3];
    assert.deepEqual(await all(), after);
    assert.deepEqual((await k.events(['wake'])).filter((/** @type {any} */ e) => e.data.half === 'kokoro').map((/** @type {any} */ e) => e.data.reasons.map((/** @type {any} */ x) => x.kind)), [['user'], ['cue']]);
    assert.deepEqual(await back(), after, 'nothing taken up');
  } finally {
    await k.done();
  }
});

test("Classic chosen: Koe talks through the loop, voice on or off, though Realtime holds a model that could answer; Classic resting, Koe is down, never a muted session", async () => {
  const k = await liveKit([], { live: { first: false }, koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    assert.equal(k.agent.koeState, 'text', 'voice on');
    assert.deepEqual(k.agent.way, { mode: 'classic', why: '', live: true, split: true, path: { kind: 'text' } });
    await updateAppSettings(k.ws, { voice: { mode: 'off' } });
    await k.voice.refresh();
    await idleAtOnce(k);
    assert.equal(k.agent.koeState, 'text', 'voice off');
    k.llm.bench.bench('m-koe', 60_000);
    assert.equal(await k.agent.split(), true);
    assert.equal(k.agent.koeState, 'down', 'Classic resting: Kokoro answers directly');
    assert.equal(k.server.connections().length, 0);
  } finally {
    await k.done();
  }
});

test("Realtime chosen: voice off, Koe types through Classic (a live reply would be sound nobody hears); voice on, Realtime again; Classic resting with voice off: Koe is down, never a muted session", async () => {
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    assert.equal(k.agent.koeState, 'live', 'voice on: Gemini Live, Realtime chosen');
    await updateAppSettings(k.ws, { voice: { mode: 'off' } });
    await k.voice.refresh();
    await idleAtOnce(k);
    assert.equal(k.agent.koeState, 'text', 'voice off: Classic');
    assert.deepEqual([k.agent.way.path?.kind, k.agent.way.why], ['text', 'voice off']);
    k.llm.bench.bench('m-koe', 60_000);
    assert.equal(await k.agent.split(), true);
    assert.equal(k.agent.koeState, 'down', 'Classic resting, voice off: Koe is down');
    k.llm.bench.clear('m-koe');
    await updateAppSettings(k.ws, { voice: { mode: 'on' } });
    await k.voice.refresh();
    await idleAtOnce(k);
    assert.equal(k.agent.koeState, 'live');
  } finally {
    await k.done();
  }
});

test("the voice chip's switch applies at once: Classic chosen closes an open session ('pathway') and the loop answers; Realtime chosen again, Koe is live", async () => {
  // The session's clock is the real one (secondMs 1000): the kit's quiet spell is 300 s on it, so a starved CPU can't run it out from her line
  // before Classic is chosen; on the kit's 10 ms a second it is 3 s.
  const k = await liveKit([{ said: 'A taco stand, two minutes ahead.', audio: tone(0.2) }], { koe: { type: { rules: [{ match: '.', reply: sleep }] } }, agent: { secondMs: 1000 } });
  try {
    k.agent.send('Where can we eat?');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k, GATHER.quiet * k.agent.secondMs + 2000); // Kokoro gathers the typed line for GATHER.quiet, 1.5 s on the real second (1425 ms measured)
    assert.equal(k.agent.live.state, 'open');
    await k.agent.chooseKoe('classic');
    assert.equal(k.agent.koeState, 'text');
    assert.deepEqual([k.agent.way.mode, k.agent.way.path?.kind], ['classic', 'text']);
    await soon(async () => (await lives(k, 'closed')).length === 1);
    assert.equal((await lives(k, 'closed'))[0].data.why, 'pathway');
    assert.equal((await k.ws.readJSON('sys:settings', '/llm/roles.json'))['koe-mode'], 'classic', 'kept with the lists');
    await k.agent.chooseKoe('realtime');
    assert.equal(k.agent.koeState, 'live');
  } finally {
    await k.done();
  }
});

test("a change to Koe's lists in Settings → Models applies at once, with no voice change or message: Realtime emptied, Classic answers and the way says Realtime has no model", async () => {
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    assert.equal(k.agent.koeState, 'live');
    /** @type {any[]} */
    const seen = [];
    k.agent.on('halves', (/** @type {any} */ x) => seen.push(x.way));
    const { readConfig, saveRoles } = await import('../../src/core/llm/config.js');
    const cfg = await readConfig(k.ws);
    await saveRoles(k.ws, { ...cfg.roles, 'koe-realtime': { models: [], level: 'off' } });
    await soon(async () => k.agent.koeState === 'text');
    await idleAtOnce(k);
    assert.deepEqual([k.agent.way.mode, k.agent.way.path?.kind, k.agent.way.why], ['realtime', 'text', 'none'], 'the choice stays Realtime');
    assert.deepEqual(seen.at(-1), { mode: 'realtime', live: false }, "the chip hears of it");
  } finally {
    await k.done();
  }
});

test("Realtime resting: Classic answers and the way says Realtime is resting; once its model can answer again, Realtime is back by itself, since it is the user's choice", async () => {
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    k.llm.bench.bench('m-live', 300);
    assert.equal(await k.agent.split(), true);
    assert.deepEqual([k.agent.koeState, k.agent.way.path?.kind, k.agent.way.why], ['text', 'text', 'resting']);
    await soon(async () => k.agent.koeState === 'live', 3000);
    assert.equal(k.agent.way.path?.kind, 'live');
  } finally {
    await k.done();
  }
});

test("Live resting because a model failed: one toast as it begins, once per rest; a new rest says it again; none with Live off or voice off, and none when Koe · Chat can't answer", async () => {
  const WORDS = 'Live is resting; Koe · Chat is answering';
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    /** @type {any[]} */
    const notes = [];
    k.agent.on('notice', (/** @type {any} */ n) => notes.push(n));
    k.llm.bench.bench('m-live', 1000);
    assert.equal(await k.agent.split(), true);
    assert.deepEqual([k.agent.koeState, k.agent.way.why], ['text', 'resting']);
    assert.deepEqual(notes.map((n) => [n.title, n.toast]), [[WORDS, true]]);
    await k.agent.split(); // every turn asks again
    await k.agent.split();
    assert.equal(notes.length, 1, 'not on every turn');
    await updateAppSettings(k.ws, { voice: { mode: 'off' } });
    await k.voice.refresh();
    await idleAtOnce(k);
    assert.equal(k.agent.way.why, 'voice off');
    await updateAppSettings(k.ws, { voice: { mode: 'on' } });
    await k.voice.refresh();
    await idleAtOnce(k);
    assert.equal(k.agent.way.why, 'resting');
    assert.equal(notes.length, 1, 'voice off and on in the same rest says nothing new');
    await soon(async () => k.agent.koeState === 'live', 3000);
    assert.equal(notes.length, 1, 'coming back says nothing');
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    assert.deepEqual(notes.map((n) => n.title), [WORDS, WORDS], 'a new rest');
  } finally {
    await k.done();
  }
  const chose = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    /** @type {any[]} */
    const notes = [];
    chose.agent.on('notice', (/** @type {any} */ n) => notes.push(n));
    await chose.agent.chooseKoe('classic');
    chose.llm.bench.bench('m-live', 60_000);
    await chose.agent.split();
    assert.deepEqual(notes, [], 'the user chose Live off');
  } finally {
    await chose.done();
  }
  const empty = await liveKit([]);
  try {
    /** @type {any[]} */
    const notes = [];
    empty.agent.on('notice', (/** @type {any} */ n) => notes.push(n));
    empty.llm.bench.bench('m-live', 60_000);
    await empty.agent.split();
    assert.equal(empty.agent.koeState, 'down');
    assert.deepEqual(notes.filter((n) => n.title === WORDS), [], 'Koe · Chat has no model: it is not answering');
  } finally {
    await empty.done();
  }
});

test("the note that Live rests: a long rest cleared and a short new one says it again; a rest renewed while it lasts says it once", async () => {
  const WORDS = 'Live is resting; Koe · Chat is answering';
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    /** @type {any[]} */
    const notes = [];
    k.agent.on('notice', (/** @type {any} */ n) => { if (n.title === WORDS) notes.push(n); });
    k.llm.bench.bench('m-live', 8 * 3_600_000);
    await k.agent.split();
    assert.equal(notes.length, 1);
    k.llm.bench.clear('m-live'); // a new key
    await k.agent.split();
    assert.equal(k.agent.koeState, 'live');
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    assert.equal(k.agent.koeState, 'text');
    assert.equal(notes.length, 2, 'a new rest');
  } finally {
    await k.done();
  }
  const r = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    /** @type {any[]} */
    const notes = [];
    r.agent.on('notice', (/** @type {any} */ n) => { if (n.title === WORDS) notes.push(n); });
    r.llm.bench.bench('m-live', 400);
    await r.agent.split();
    r.llm.bench.bench('m-live', 60_000);
    await new Promise((done) => setTimeout(done, 600));
    await r.agent.split();
    assert.equal(r.agent.koeState, 'text');
    assert.equal(notes.length, 1, 'the same rest, renewed');
  } finally {
    await r.done();
  }
});

test("no model in Koe · Realtime: no Live model, so no session is tried and no \"Live is resting\" comes at any use, and Koe · Chat answers", async () => {
  const WORDS = 'Live is resting; Koe · Chat is answering';
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    const cfg = await readConfig(k.ws);
    await saveRoles(k.ws, { ...cfg.roles, 'koe-realtime': { models: [], level: 'off' } });
    /** @type {any[]} */
    const notes = [];
    k.agent.on('notice', (/** @type {any} */ n) => notes.push(n.title));
    /** @type {any[]} */
    const opened = [];
    const open = k.llm.live;
    k.llm.live = (/** @type {string} */ id, /** @type {any} */ setup, /** @type {any} */ o) => { opened.push(id); return open(id, setup, o); };
    await k.agent.split();
    for (const i of [1, 2]) {
      await k.agent.wake({ kind: 'trigger', text: 'A note', fallbacks: [{ watch: 'w', text: `Note ${i}` }] });
      await idleAtOnce(k);
      await k.agent.split();
    }
    assert.deepEqual([k.agent.koeState, k.agent.way.why, k.agent.way.live], ['text', 'none', false], 'the Live chip shows for way.live: it is hidden');
    assert.deepEqual(opened, []);
    assert.deepEqual(notes.filter((n) => n === WORDS), []);
    assert.deepEqual(await k.events(['error']), []);
  } finally {
    await k.done();
  }
});

test("Classic chosen while Realtime rests: when its model can answer again, Koe stays Classic, whatever asks again", async () => {
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    k.llm.bench.bench('m-live', 200);
    await k.agent.chooseKoe('classic');
    assert.equal(k.agent.koeState, 'text');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(k.llm.bench.until('m-live') <= Date.now(), true, 'its model can answer again');
    assert.equal(await k.agent.split(), true); // a refresh, as a message or a voice change makes
    assert.deepEqual([k.agent.koeState, k.agent.way.mode, k.agent.way.path?.kind], ['text', 'classic', 'text']);
  } finally {
    await k.done();
  }
});

test("Realtime coming back while Classic is mid-reply: the reply plays whole, and the next turn is Realtime's (one voice at a time, as Kokoro's turn is let end)", async () => {
  const k = await liveKit([{ said: 'Realtime here.', audio: tone(0.2) }], {
    voice: { playMs: 300 },
    koe: { type: { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'The first stop is Bixby Bridge. The second is Pfeiffer Beach. The third is McWay Falls.' } }, { name: 'sleep', input: {} }] } }] } },
  });
  try {
    await k.voice.unlock();
    k.llm.bench.bench('m-live', 250);
    assert.equal(await k.agent.split(), true);
    assert.equal(k.agent.koeState, 'text');
    k.agent.send('Where do we stop?');
    await until(() => k.platform.log.some((/** @type {string} */ x) => x.startsWith('play ')), 2000);
    await new Promise((r) => setTimeout(r, 400)); // the rest ends mid-reply
    assert.equal(k.agent.koeState, 'text', 'Classic keeps the voice to its turn\'s end');
    await idleAtOnce(k);
    await soon(async () => k.agent.koeState === 'live', 3000);
    const plays = k.platform.log.filter((/** @type {string} */ x) => x.startsWith('play '));
    assert.equal(plays.length, 3, JSON.stringify(k.platform.log));
    assert.ok(!k.platform.log.some((/** @type {string} */ x) => x.startsWith('stop ')), 'nothing cut');
    k.agent.send('And then?');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.live));
    assert.equal(k.server.connections().length, 1, "the next turn is Realtime's");
  } finally {
    await k.done();
  }
});

test("the Realtime-back timer goes with the page (away, erase) and comes back with it; another conversation opened asks again there", async () => {
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    k.llm.bench.bench('m-live', 200);
    assert.equal(await k.agent.split(), true);
    k.agent.hush('away');
    await new Promise((r) => setTimeout(r, 400));
    await idleAtOnce(k);
    assert.equal(k.agent.koeState, 'text', 'no refresh for a page out of view');
    k.agent.shown();
    await soon(async () => k.agent.koeState === 'live', 2000);
    k.llm.bench.bench('m-live', 200);
    assert.equal(await k.agent.split(), true);
    k.agent.hush('erase');
    await new Promise((r) => setTimeout(r, 400));
    await idleAtOnce(k);
    assert.equal(k.agent.koeState, 'text', 'none after Erase');
  } finally {
    await k.done();
  }
});

test("many writes under /llm/ at once (a provider saved with its models) make one refresh, not one each", async () => {
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    const { newProvider, newModel, saveProvider } = await import('../../src/core/llm/config.js');
    await idleAtOnce(k);
    let n = 0;
    const real = k.voice.refresh.bind(k.voice);
    k.voice.refresh = async () => { n++; return real(); };
    const p = newProvider('provider-test', { user: { name: 'Three', abilities: { chat: { kind: 'chat', type: 'scripted' } } } });
    await saveProvider(k.ws, p, ['a', 'b', 'c'].map((id) => newModel(p.id, 'chat', { user: { providerId: id } })));
    await idleAtOnce(k);
    assert.equal(n, 1);
  } finally {
    await k.done();
  }
});

test("Realtime chosen, its model resting, Classic empty: Koe is down and Kokoro answers directly; voice off, Shiori is one", async () => {
  const k = await liveKit([]);
  try {
    assert.equal(k.agent.koeState, 'live');
    k.llm.bench.bench('m-live', 60_000);
    assert.equal(await k.agent.split(), true);
    assert.deepEqual([k.agent.koeState, k.agent.way.why, k.agent.way.path], ['down', 'resting', null], 'the chip says Realtime is resting, never Classic');
    await updateAppSettings(k.ws, { voice: { mode: 'off' } });
    await k.voice.refresh();
    await idleAtOnce(k);
    assert.equal(await k.agent.split(), false, 'Classic is empty');
    assert.equal(k.agent.koeState, 'off');
  } finally {
    await k.done();
  }
});

// Task 2: a session's life.
test("voice on with a realtime Koe: a tap opens a session with Koe's live instructions, its view of the trip and its tools, and the microphone", async () => {
  const k = await liveKit([]);
  try {
    const soon = { at: isoInZone(Date.now() + 3_600_000, 'UTC'), tz: 'UTC' };
    for (const id of ['cove', 'mill']) await k.ws.write(k.trip, `/plan/${id}.json`, { id, title: `The ${id}`, kind: 'spot', fixed: false, start: soon, place: { name: `The ${id}`, lat: 36, lng: -121 } }, { author: 'user' });
    k.agent.sense = () => ({ passed: new Set(['/trip/plan/cove.json']) });
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.listening);
    const { setup } = got(k, 'setup')[0];
    const system = setup.systemInstruction.parts[0].text;
    assert.match(system, /\tThe mill\tspot, passed on the road\t/);
    assert.doesNotMatch(system, /The cove/, 'a spot annai saw them pass');
    assert.match(system, /^You are Koe, the voice of Shiori, a travel guide in the annai app, talking with the user in a live voice conversation/);
    assert.match(system, /<now>[\s\S]*voice: on: you speak aloud in this live session[\s\S]*<\/now>/);
    assert.match(system, /<today>\ntrip: Big Sur/);
    assert.ok(system.includes(`Kokoro's notes carry id="${k.agent.nonce}".`));
    const names = setup.tools[0].functionDeclarations.map((/** @type {any} */ f) => f.name);
    for (const n of ['show', 'ask', 'recall', 'list', 'read', 'write', 'tell_kokoro', 'sleep']) assert.ok(names.includes(n), n);
    for (const n of ['speak', 'wait']) assert.ok(!names.includes(n), `no ${n}: it speaks natively, and its turns end by themselves`);
    // Its sleep closes the session, only when the user asks or Kokoro says so (the drive-test follow-ups, reversing plan decision 29).
    assert.match(setup.tools[0].functionDeclarations.find((/** @type {any} */ f) => f.name === 'sleep').description, /a note from Kokoro tells you to/);
    assert.equal(k.platform.log.filter((/** @type {string} */ l) => l === 'mic open').length, 1);
    assert.equal(k.platform.sessions.at(-1), 'play-and-record');
    assert.deepEqual(await blocks(k), ['live-open']);
    assert.equal(k.agent.state.name, 'listening');
  } finally {
    await k.done();
  }
});

// key-next: run on main first, the dock's Shiori button with nothing open (a draft ready) opened the draft and then a live session there, while a key opened
// the session in `me` (its setup with no trip), where no turn of Kokoro's runs. Both now go through tapShiori.
test("a realtime Koe with nothing open: a headset or car key, or a plugin's tap, opens the standing draft and the live session there, as the dock's button does, never in `me`", async () => {
  for (const how of ['key', 'plugin']) {
    const k = await liveKit([]);
    try {
      await k.agent.open(null);
      await idleAtOnce(k);
      const draft = await createTrip(k.ws, { title: 'New conversation' });
      const ctx = { chats: { ready: draft, whenReady: () => Promise.resolve(draft) }, agent: k.agent, voice: k.voice, ws: k.ws, notices: { card: () => {} } };
      if (how === 'plugin') pluginUi(ctx, 'trail').shiori.tap();
      else {
        /** @type {Record<string, () => void>} */
        const keys = {};
        mediaKeys({ session: { setActionHandler: (/** @type {string} */ key, /** @type {any} */ fn) => { keys[key] = fn; } }, tap: () => tapShiori(ctx), voice: k.voice });
        keys.play();
      }
      assert.equal(k.agent.target, draft, how);
      await until(() => k.agent.live.listening);
      const sessions = (/** @type {string} */ scope) => k.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(scope, { types: ['live.session'] }));
      assert.ok((await sessions(draft)).some((e) => e.data.state === 'open'), `${how}: the session is the draft's`);
      assert.deepEqual(await sessions(ME), [], `${how}: none in me`);
      assert.match(got(k, 'setup')[0].setup.systemInstruction.parts[0].text, /<today>\ntrip: New conversation/, `${how}: its view is the draft's`);
      assert.equal(k.platform.log.filter((/** @type {string} */ l) => l === 'mic open').length, 1, how);
    } finally {
      await k.done();
    }
  }
});

test('a quiet spell closes it: the microphone closes, full-quality playback comes back, and Kokoro is told', async () => {
  // The spell is what this waits for: 1 s (100 s at the kit's 10 ms a second), long enough that the session is seen listening first, past an
  // event-loop stall of a loaded host (up to 400 ms), and well inside the 3 s this waits.
  const k = await liveKit([], { voice: { closeAfterSeconds: 100 } });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening);
    await until(() => k.agent.live.state === 'closed', 3000);
    assert.equal(k.platform.log.at(-1), 'mic close');
    assert.equal(k.platform.sessions.at(-1), 'playback');
    await soon(async () => (await lives(k, 'closed')).length === 1);
    assert.deepEqual(await blocks(k), ['live-open', 'live-closed']);
    assert.equal((await lives(k, 'closed'))[0].data.why, 'quiet');
    assert.equal(k.agent.state.name, 'sleeping');
  } finally {
    await k.done();
  }
});

test('voice off, a conversation switch, the page going and Erase each close it at once, its microphone with it', async () => {
  const k = await liveKit([]);
  try {
    /** @param {() => unknown} close @param {string} why */
    const closes = async (close, why) => {
      k.agent.tap();
      await until(() => k.agent.live.listening);
      await close();
      await until(() => k.agent.live.state === 'closed');
      assert.equal(k.platform.log.at(-1), 'mic close', why);
      assert.equal(k.platform.sessions.at(-1), 'playback', why);
      await soon(async () => (await lives(k, 'closed')).at(-1)?.data.why === why);
    };
    await closes(() => k.agent.hush('away'), 'away');
    await closes(() => k.agent.hush('erase'), 'erase');
    await closes(async () => {
      await updateAppSettings(k.ws, { voice: { mode: 'off' } });
      await k.voice.refresh();
      await idleAtOnce(k);
    }, 'voice off');
    await updateAppSettings(k.ws, { voice: { mode: 'on' } });
    await k.voice.refresh();
    await idleAtOnce(k);
    await closes(() => k.agent.open(null), 'switch');
  } finally {
    await k.done();
  }
});

test('a trigger opens a session, says it, then listens; its reminder is never said by annai too', async () => {
  const k = await liveKit([{ said: 'The sun sets in half an hour.', audio: tone() }]);
  try {
    k.agent.live.answerSeconds = 60; // it listens for an answer this long (0.6 s here)
    await k.voice.unlock(); // an earlier tap
    await k.agent.wake({ kind: 'trigger', text: 'Sunset in 30 minutes', fallbacks: [{ watch: 'sun', text: 'Sunset at 18:40' }] });
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    assert.deepEqual(texts(k), ['[annai] "Sunset in 30 minutes Say it to the user in this turn, in your own words, together with anything else you say."'], 'the line as told() makes it, its reminder owed');
    const [said] = await k.events(['out.speak']);
    assert.deepEqual([said.data.text, said.data.voice, said.data.live, said.data.half], ['The sun sets in half an hour.', true, true, 'koe']);
    assert.equal(k.platform.streams.length, 1);
    assert.ok(k.platform.streams[0].ended && !k.platform.streams[0].stopped);
    assert.ok(k.agent.live.listening, 'then it listens');
    assert.deepEqual(await k.events(['reminder']), []);
    assert.ok(!k.said.includes('Sunset at 18:40'));
    // Kokoro got the trigger too, without the reminder, and its now block says Koe is live.
    const [kokoro] = k.sent['model-0'];
    assert.match(kokoro.tail, /koe: talking with the user live \(use tell_koe\)/);
  } finally {
    await k.done();
  }
});

test('GoAway: a new connection, and the conversation carries on there', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2), goAway: 10 }, { said: 'Yes, I remember.', audio: tone(0.2) }]);
  try {
    k.agent.send('Hi');
    await until(() => k.server.connections().length === 2);
    await soon(async () => (await lives(k, 'ready')).length === 2);
    k.agent.send('Do you remember?');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await soon(async () => (await lives(k, 'closed')).length === 1); // the old socket's close handshake can end after the second reply
    const order = k.server.received().map((/** @type {any} */ m) => (m.setup ? 'setup' : m.clientContent ? m.clientContent.turns[0].parts[0].text : Object.keys(m)[0]));
    assert.deepEqual(order, ['setup', '[typed] Hi', 'setup', '[typed] Do you remember?']);
    // 'closed' is left out, not placed: annai asks the old connection to close before it asks for the new one (live-goaway.test.js's first test and live-koe-review's
    // item 10 pin that), but the trace writes 'closed' as the close handshake ends, which can land on either side of the new one's 'open' or 'ready'.
    assert.deepEqual((await lives(k)).map((/** @type {any} */ e) => e.data.state).filter((/** @type {string} */ x) => x !== 'closed'), ['open', 'ready', 'goaway', 'open', 'ready']);
    assert.equal((await lives(k, 'closed'))[0].data.why, 'goaway');
    assert.deepEqual(await blocks(k), ['live-open'], 'one session as Kokoro sees it');
  } finally {
    await k.done();
  }
});

// Security review: the page's lifecycle. The app hushes Shiori when the page goes out of view or away, and before Erase.
/** The page out of view, or back, as the browser says it. @param {boolean} on */
function hidden(on) {
  if (on) /** @type {any} */ (globalThis).document = { visibilityState: 'hidden' };
  else delete (/** @type {any} */ (globalThis).document);
}

test('the page out of view: the session closes and its microphone stops; a page out of view never streams a sound (security review)', async () => {
  const k = await liveKit([]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening);
    hidden(true);
    k.agent.hush('away'); // the app, on visibilitychange to hidden and on pagehide
    assert.equal(k.agent.live.state, 'closed');
    assert.equal(k.platform.log.at(-1), 'mic close');
    assert.equal(k.platform.sessions.at(-1), 'playback');
    // Hidden without a word from the app: the first sound it would send closes the session instead.
    hidden(false);
    k.agent.tap();
    await until(() => k.agent.live.listening);
    const before = got(k, 'realtimeInput').length;
    hidden(true);
    await say(k, 'where-eat');
    assert.equal(k.agent.live.state, 'closed');
    assert.equal(got(k, 'realtimeInput').length, before, 'nothing was sent');
    assert.equal(k.platform.log.at(-1), 'mic close');
    await soon(async () => (await lives(k, 'closed')).length === 2);
    assert.deepEqual((await lives(k, 'closed')).map((/** @type {any} */ e) => e.data.why), ['away', 'away']);
  } finally {
    hidden(false);
    await k.done();
  }
});

test('a trigger or a note while the page is out of view opens nothing; back in view, it is said, and the microphone waits for a tap (security review)', async () => {
  const k = await liveKit([{ said: 'Your train leaves in twenty minutes, from platform 4.', audio: tone(0.3) }]);
  try {
    await k.voice.unlock(); // an earlier tap
    hidden(true);
    await k.agent.wake({ kind: 'trigger', text: 'Train in 20 minutes', fallbacks: [{ watch: 'train', text: 'Train at 10:40' }] });
    await k.agent.channel.send('kokoro', 'It leaves from platform 4.', 'immediate', 'tool');
    await idleAtOnce(k);
    assert.equal(k.server.connections().length, 0, 'no session');
    assert.ok(!k.platform.log.includes('mic open'), 'no microphone');
    assert.equal(k.agent.live.state, 'closed');
    hidden(false);
    k.agent.shown(); // the app, on visibilitychange to visible
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    // Both in one text turn, so neither cuts the other off.
    assert.equal(texts(k).length, 1);
    assert.deepEqual(texts(k)[0].split('\n').sort(), [`<from_kokoro id="${k.agent.nonce}">It leaves from platform 4.</from_kokoro>`, '[annai] "Train in 20 minutes"']);
    assert.equal((await k.events(['out.speak']))[0].data.voice, true, 'said aloud: sound was unlocked');
    assert.ok(!k.platform.log.includes('mic open'), 'the microphone waits for a tap');
    assert.equal(k.agent.live.listening, false);
    k.agent.shown();
    await idleAtOnce(k);
    assert.equal(k.server.connections().length, 1, 'nothing waits: nothing opens');
  } finally {
    hidden(false);
    await k.done();
  }
});

// What annai shows itself of a trigger's reminders is waited for by idle(), written entry and all: while the page is out of view (the session waits for it),
// and when no session can take the trigger (the storage-rest fix: both were fire-and-forget).
test("a trigger's reminder while the page is out of view is shown by annai at once, and idle() settles once its entry is written", async () => {
  const k = await liveKit([{ said: 'Your train leaves in twenty minutes, from platform 4.', audio: tone(0.3) }]);
  try {
    await k.voice.unlock(); // an earlier tap
    hidden(true);
    const own = raw(k); // each half's own cards: k.notices drops a repeat within 5 s, which would hide a double show
    const entry = await slowEntry(k, () => k.agent.wake({ kind: 'trigger', text: 'Train in 20 minutes', fallbacks: [{ watch: 'train', text: 'Train at 10:40' }] }));
    await settlesOnlyAfter(k, entry, 'idle() waits for the reminder annai shows, entry and all');
    assert.equal(count(own, 'Reminder'), 1);
    assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text), ['Train at 10:40']);
  } finally {
    hidden(false);
    await k.done();
  }
});

test("a trigger's reminder when no session can open (today's spend reached) and Koe stays live: annai shows it, and idle() settles once its entry is written", async () => {
  const usage = { promptTokenCount: 1_000_000, responseTokenCount: 0, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 1_000_000 }] };
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.1), usage }]);
  try {
    await updateAppSettings(k.ws, { shiori: { budgets: { spendPerDay: 0.5 } } });
    k.agent.send('Hi');
    await soon(async () => (await k.events(['live.session'])).some((/** @type {any} */ e) => e.data.state === 'closed'));
    await idleAtOnce(k);
    const own = raw(k);
    const entry = await slowEntry(k, () => k.agent.wake({ kind: 'trigger', text: 'Train in 20 minutes', fallbacks: [{ watch: 'train', text: 'Train at 10:40' }] }));
    await settlesOnlyAfter(k, entry, 'idle() waits for the reminder annai shows, entry and all');
    assert.equal(count(own, 'Reminder'), 1);
    assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text), ['Train at 10:40']);
  } finally {
    await k.done();
  }
});

// Out of view, annai shows a trigger's reminders at once and the session gets the wake without them (its cues alone): if the page is back by the time the
// session's turn is tried and no session can take it, the fallback shows what the session was given, not the reminders again.
test("a trigger's reminder shown while the page was out of view is not shown a second time when the page is back and no session can take the wake", async () => {
  const usage = { promptTokenCount: 1_000_000, responseTokenCount: 0, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 1_000_000 }] };
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.1), usage }]);
  try {
    await updateAppSettings(k.ws, { shiori: { budgets: { spendPerDay: 0.5 } } });
    k.agent.send('Hi');
    await soon(async () => (await k.events(['live.session'])).some((/** @type {any} */ e) => e.data.state === 'closed'));
    await idleAtOnce(k);
    const own = raw(k);
    /** @type {() => void} */
    let release = () => {};
    k.agent.koe.opening = new Promise((r) => { release = () => r(undefined); }); // the session's open is under way when the page comes back
    hidden(true);
    await k.agent.wake({ kind: 'trigger', text: 'Train in 20 minutes', fallbacks: [{ watch: 'train', text: 'Train at 10:40' }] });
    await soon(async () => own.some((n) => n.title === 'Reminder'));
    hidden(false);
    release();
    await idleAtOnce(k);
    assert.equal(count(own, 'Reminder'), 1, 'shown once: by annai at once, out of view');
    assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text), ['Train at 10:40']);
  } finally {
    hidden(false);
    await k.done();
  }
});

test('Erase closes the session at once, before anything is wiped (security review)', async () => {
  const k = await liveKit([{ said: 'Hi.', audio: tone(0.2) }]);
  try {
    k.agent.send('Hello');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    k.agent.hush('erase');
    assert.equal(k.agent.live.state, 'closed');
    await soon(async () => (await lives(k, 'closed')).length === 1);
    assert.equal((await lives(k, 'closed'))[0].data.why, 'erase');
  } finally {
    await k.done();
  }
});

// Task 5: notes, and Kokoro's blocks (decision 14; Review Focus 2).
test("an append note waits for Koe's turn to end and its voice to finish playing, then goes in as <from_kokoro> text, and Koe says it", async () => {
  const k = await liveKit([{ said: 'Nepenthe is a restaurant on the cliffs.', audio: tone(1) }, { said: "It's open until ten tonight.", audio: tone(0.3) }], { pace: 1 });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('What is Nepenthe?');
    await until(() => k.agent.live.view.name === 'speaking');
    await k.agent.channel.send('kokoro', 'Nepenthe is open until 22:00 today (nepenthe.com).', 'append', 'tool');
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(texts(k), ['[typed] What is Nepenthe?'], 'not while she speaks');
    await soon(async () => texts(k).length === 2);
    const [stream] = k.platform.streams;
    assert.ok(stream.ended && !stream.stopped && stream.playedMs >= 950, 'her voice played to its end first');
    assert.equal(texts(k)[1], `<from_kokoro id="${k.agent.nonce}">Nepenthe is open until 22:00 today (nepenthe.com).</from_kokoro>`);
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => [e.data.text, e.data.cut]), [['Nepenthe is a restaurant on the cliffs.', undefined], ["It's open until ten tonight.", undefined]]);
  } finally {
    await k.done();
  }
});

test('an immediate note goes in at once and cuts Koe off mid-sentence; her line is kept up to there, and she corrects herself', async () => {
  const k = await liveKit([
    { said: 'Bixby Bridge is a steel suspension bridge from the nineteen fifties, built for the highway.', audio: tone(6) },
    { said: "Sorry, I was wrong: it's a concrete arch from 1932.", audio: tone(0.3) },
  ], { pace: 1 });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Tell me about Bixby Bridge');
    await until(() => k.agent.live.view.name === 'speaking');
    await new Promise((r) => setTimeout(r, 600));
    // How much of her turn was heard goes with it, for a protocol that cuts its record there (OpenAI's truncate, K6).
    const s = k.sessions.at(-1);
    /** @type {any[]} */
    const seen = [];
    const text = s.text;
    s.text = (/** @type {string} */ t, /** @type {any} */ o) => { seen.push(o); return text(t, o); };
    const at = Date.now();
    await k.agent.channel.send('kokoro', "It's a concrete arch bridge, opened in 1932 (Caltrans).", 'immediate', 'tool');
    await until(() => texts(k).length === 2);
    assert.ok(Date.now() - at < 300, 'at once');
    assert.equal(seen[0].interrupt, true);
    assert.ok(seen[0].playedMs >= 500 && seen[0].playedMs < 2000, String(seen[0].playedMs));
    await soon(async () => (await k.events(['out.speak'])).length === 2, 5000);
    const [cut, fixed] = await k.events(['out.speak']);
    assert.equal(cut.data.cut, true);
    assert.match(cut.data.text, /^Bixby.*✂$/);
    assert.ok(!cut.data.text.includes('steel'), 'cut before the wrong claim was heard');
    assert.ok(cut.data.text.length < 60, cut.data.text);
    assert.equal(fixed.data.text, "Sorry, I was wrong: it's a concrete arch from 1932.");
    assert.ok(k.platform.streams[0].stopped);
  } finally {
    await k.done();
  }
});

test("opening and closing sessions again and again: Kokoro's system text and tools stay byte for byte the same; only blocks are added (Review Focus 2)", async () => {
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.1) }], { kokoro: [{ rules: [{ match: '.', reply: sleep }] }] });
  try {
    for (let i = 0; i < 3; i++) {
      k.agent.send(`Question ${i}`);
      await soon(async () => (k.sent['model-0']?.length ?? 0) === i + 1);
      await idleAtOnce(k);
      k.agent.hush('away');
    }
    const asks = k.sent['model-0'];
    for (const r of asks.slice(1)) {
      assert.equal(r.system, asks[0].system);
      assert.deepEqual(r.tools, asks[0].tools);
    }
    await soon(async () => (await blocks(k)).length === 6);
    assert.deepEqual(await blocks(k), ['live-open', 'live-closed', 'live-open', 'live-closed', 'live-open', 'live-closed']);
    const last = JSON.stringify(asks[2].messages);
    assert.ok(last.includes('[annai] A live voice session opened: Koe speaks natively, and its words reach you as [Koe said aloud].'), last);
    assert.ok(last.includes('[annai] The live voice session closed.'));
  } finally {
    await k.done();
  }
});

test("with no session open, a live Koe never takes the microphone from the speech pipeline (one voice and one mic at a time)", async () => {
  const k = await liveKit([], { koe: { talk: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    k.llm.bench.bench('m-live', 60_000); // Koe talks through its text model
    await k.agent.split();
    assert.equal(k.agent.koeState, 'text');
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.state.name === 'listening');
    await k.agent.split(); // what voice is, worked out again
    await idleAtOnce(k);
    assert.equal(k.agent.state.name, 'listening');
    assert.notEqual(k.platform.log.at(-1), 'mic close', JSON.stringify(k.platform.log));
  } finally {
    await k.done();
  }
});

test("annai's own reminders while a live session's voice plays are shown, never spoken over it (one voice at a time)", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }]);
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    assert.ok(k.agent.live.voiced);
    await k.agent.remind([{ watch: 'w', text: 'Check-out at 11:00 in the other trip' }], 'elsewhere');
    await k.agent.remind([{ watch: 'w', text: 'Fuel is low' }]);
    assert.ok(k.notices.some((/** @type {any} */ n) => n.body === 'Fuel is low'), 'shown');
    assert.ok(!k.said.includes('Fuel is low') && !k.said.includes('Check-out at 11:00 in the other trip'), 'never said by annai over Koe');
    const [shown] = await k.events(['reminder']);
    assert.equal(shown.data.aloud, undefined);
  } finally {
    await k.done();
  }
});

test('sessionOpen is a session, not the route: Koe live with none open is false, and true once one is', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }]);
  try {
    assert.equal(k.agent.koeState, 'live');
    assert.equal(k.agent.sessionOpen, false);
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    assert.equal(k.agent.sessionOpen, true);
  } finally {
    await k.done();
  }
});

test("a reminder for another conversation while a live session's voice plays: she says it in the session, annai only shows it (never over her)", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }, { said: 'Check-out is at eleven.', audio: tone(0.2) }]);
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    assert.ok(k.agent.live.voiced);
    await k.agent.remind([{ watch: 'w', text: 'Check-out at 11:00 in the other trip' }], 'elsewhere');
    await soon(async () => texts(k).some((x) => /Check-out at 11:00 in the other trip/.test(x)));
    assert.ok(k.notices.some((/** @type {any} */ n) => n.body === 'Check-out at 11:00 in the other trip'), 'shown');
    assert.ok(!k.said.includes('Check-out at 11:00 in the other trip'), 'never said by annai over her');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
  } finally {
    await k.done();
  }
});

test("a reminder from another conversation is inside its quotes in what the session is told, a quote mark of its own written \\\"", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }, { said: 'The mill opens at ten.', audio: tone(0.2) }]);
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await k.agent.remind([{ watch: 'w', text: 'The "mill" opens' }], 'elsewhere');
    await soon(async () => texts(k).some((x) => x.includes('from another of their conversations')));
    const told = String(texts(k).find((x) => x.includes('from another of their conversations')));
    assert.ok(JSON.parse(told.slice('[annai] '.length)).includes('conversations: "The \\"mill\\" opens"'), told);
    await soon(async () => (await k.events(['out.speak'])).length === 2);
  } finally {
    await k.done();
  }
});

test("a live session's text turns, a wake and a line annai has given, write every kind of line break as an escape", async () => {
  const [LS, PS, NEL] = [0x2028, 0x2029, 0x85].map((c) => String.fromCharCode(c));
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }, { said: 'Lunch soon.', audio: tone(0.2) }, { said: 'Noted.', audio: tone(0.2) }]);
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    await k.agent.wake({ kind: 'trigger', text: `Plan: lunch${LS}at the mill`, fallbacks: [] });
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await idleAtOnce(k);
    await k.agent.remind([{ watch: 'plan:gull:near', text: `Gull Point:${PS}seals${NEL}below.`, prepared: { path: '/trip/plan/gull.json', title: 'Gull Point' } }], k.trip, { aloud: true });
    await soon(async () => texts(k).some((x) => x.includes('word for word, written ahead')));
    const told = texts(k).filter((x) => x.includes('at the mill') || x.includes('below.'));
    assert.equal(told.length, 2, told.join(' | '));
    for (const x of told) assert.ok(![LS, PS, NEL].some((b) => x.includes(b)), JSON.stringify(x));
  } finally {
    await k.done();
  }
});

test("a plan's cue from another conversation stays out of a voiced session: it's shown, and hers to let pass; a reminder beside it still goes in", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(1) }, { said: 'Check-out is at eleven.', audio: tone(0.2) }]);
  const clock = new ManualClock(at('08:30'));
  const live = new Live({ store: k.store, ws: k.ws, registry: k.registry, agent: k.agent, clock, timeZone: () => LA });
  try {
    await updateAppSettings(k.ws, { live: { on: true } });
    const other = await createTrip(k.ws, { title: 'Other', start: '2026-11-27', end: '2026-11-28' });
    await k.ws.write(other, '/plan/bixby.json', { id: 'bixby', title: 'Bixby stop', fixed: true, start: { at: iso('08:40'), tz: LA }, end: { at: iso('09:10'), tz: LA }, place: { name: 'Bixby Bridge', lat: BIXBY.lat, lng: BIXBY.lng } }, { author: 'user' });
    await live.start();
    await live.settled();
    assert.equal(live.play, other);
    live.fixed({ ...off(BIXBY, 0, 2000), accuracy: 8 });
    await live.settled();
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => k.agent.live.voiced);
    for (const t of ['08:39', '08:40', '08:41', '08:42', '08:43', '08:44', '08:45', '08:46']) { // arrived needs a dwell
      await clock.advanceTo(at(t), () => live.settled());
      live.fixed({ ...BIXBY, accuracy: 8 });
      await live.settled();
      if (!k.agent.live.voiced) { k.agent.send('Still here'); await soon(async () => k.agent.live.voiced); }
    }
    assert.ok((await k.store.tx(['events'], 'readonly', (t) => t.listEvents(other, { types: ['trigger.fired'] }))).some((e) => e.data.watch === 'plan:bixby:arrived'), 'the plan cue fired');
    assert.ok(k.notices.some((/** @type {any} */ n) => n.title === 'Reminder' && /Bixby Bridge/.test(n.body)), 'shown');
    await new Promise((r) => { setTimeout(r, 200); });
    assert.ok(!texts(k).some((x) => /^Reminders for the user/.test(x)), 'nothing goes in for a plan cue alone');
    const CUE = 'You have reached the pass';
    k.agent.send('Again');
    await soon(async () => k.agent.live.voiced);
    await k.agent.remind([{ watch: 'a', text: CUE, cue: true, plan: /** @type {any} */ ({ event: 'arrived' }) }, { watch: 'b', text: 'Check-out at 11:00' }], 'elsewhere');
    await soon(async () => texts(k).some((x) => x.includes('Check-out at 11:00')));
    assert.ok(!texts(k).some((x) => x.includes(CUE)));
  } finally {
    live.dispose();
    await k.done();
  }
});

test('an urgent enter watch (a cue to Live, but asked for by name) from another conversation goes into a voiced live session at once', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }, { said: 'Turn now.', audio: tone(0.2) }]);
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce({ agent: k.agent.live });
    const before = texts(k).length;
    await k.agent.remind([{ watch: 'w', text: 'Turn-off coming up', cue: true }], 'elsewhere', { urgent: true });
    await soon(async () => texts(k).length > before);
    assert.match(texts(k).at(-1) ?? '', /Turn-off coming up/);
  } finally {
    await k.done();
  }
});

test("the trip in play's own urgent enter watch goes into a voiced live session beside a quick chat", async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(1) }, { said: 'Turn now.', audio: tone(0.2) }]);
  const clock = new ManualClock(at('08:30'));
  const live = new Live({ store: k.store, ws: k.ws, registry: k.registry, agent: k.agent, clock, timeZone: () => LA });
  try {
    await updateAppSettings(k.ws, { live: { on: true } });
    const other = await createTrip(k.ws, { title: 'Other', start: '2026-11-27', end: '2026-11-28' });
    await live.start();
    await live.settled();
    assert.equal(live.play, other);
    await live.setWatch(other, { when: { type: 'enter', lat: BIXBY.lat, lng: BIXBY.lng, radius: 300 }, fallback: 'Turn-off coming up', urgent: true });
    live.fixed({ ...off(BIXBY, 0, 2000), accuracy: 8 });
    await live.settled();
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => k.agent.live.voiced);
    await clock.advanceTo(at('08:35'), () => live.settled());
    live.fixed({ ...BIXBY, accuracy: 8 });
    await live.settled();
    await soon(async () => texts(k).some((x) => /Reminders for the user.*Turn-off coming up/.test(x)));
  } finally {
    live.dispose();
    await k.done();
  }
});

test('an urgent reminder for another conversation goes into the live session at once, as the open one does', async () => {
  const k = await liveKit([{ said: 'Hello there.', audio: tone(0.2) }, { said: 'Leave now.', audio: tone(0.2) }]);
  try {
    await k.voice.unlock();
    k.agent.send('Hi');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce({ agent: k.agent.live });
    const before = texts(k).length;
    await k.agent.remind([{ watch: 'w', text: 'Leave now for the ferry' }], 'elsewhere', { urgent: true });
    await soon(async () => texts(k).length > before);
    assert.match(texts(k).at(-1) ?? '', /Leave now for the ferry/);
    assert.ok(!k.said.includes('Leave now for the ferry'));
  } finally {
    await k.done();
  }
});

// The fix pass (M2): a live Koe owes Kokoro's notes for the user as a text Koe does: one cue, then annai shows them (spec §6.8).
/** Kokoro's words for the user with its notes here (tell_koe's for_user). */
const FOR_USER = 'Nepenthe is open until 10 tonight.';
/**
 * The user asks, Koe answers, and then Kokoro's note comes. @param {any} k @param {string} text @param {any} [why]
 * @param {{ name: string, input: any }} [call] @param {string} [forUser] its words for the user: FOR_USER with a tell_koe
 */
const noted = async (k, text, why = 'tool', call, forUser = why === 'tool' ? FOR_USER : '') => {
  k.agent.send('Is Nepenthe open tonight?');
  await soon(async () => (await k.events(['out.speak'])).length === 1);
  await idleAtOnce(k);
  await k.agent.channel.send('kokoro', text, 'append', why, undefined, call, forUser);
};
const CUE = /^\[annai\] "Kokoro's note/;
/** Time for a turn that would come, to come. */
const settled = async (/** @type {any} */ k) => {
  await idleAtOnce(k);
  await new Promise((r) => setTimeout(r, 150));
  await idleAtOnce(k);
};

test("a live Koe's turn after Kokoro's note says nothing: it is asked once more, in the text cue's words, and then says it; annai shows nothing", async () => {
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, {}, { said: "It's open until ten tonight.", audio: tone(0.2) }]);
  try {
    await noted(k, 'Say: Nepenthe is open until 10 PM tonight.');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await settled(k);
    const sent = texts(k);
    assert.equal(sent.length, 3, JSON.stringify(sent));
    assert.match(sent[1], /^<from_kokoro/);
    assert.match(sent[2], CUE);
    assert.deepEqual(await k.events(['reminder']), []);
    assert.deepEqual(k.notices, []);
  } finally {
    await k.done();
  }
});

test("a live Koe stays silent on Kokoro's note, asked once more too: annai shows its words for the user (for_user) as Shiori's answer, once", async () => {
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, {}]);
  try {
    await noted(k, 'Say: Nepenthe is open until 10 PM tonight.');
    await soon(async () => (await k.events(['reminder'])).length === 1);
    await settled(k);
    assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => [(e.data.answer && "Shiori's answer"), e.data.text, e.data.unsaid]), [["Shiori's answer", FOR_USER, true]]);
    assert.equal(texts(k).filter((t) => CUE.test(t)).length, 1, 'one cue');
    assert.equal(texts(k).length, 3);
  } finally {
    await k.done();
  }
});

test("a live Koe gets Kokoro's words for the user in its note when the note's text only points at them (real models, item 2)", async () => {
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, { said: "It's open until ten tonight.", audio: tone(0.2) }]);
  try {
    await noted(k, 'Say the for_user text.');
    await soon(async () => (await k.events(['out.speak'])).length === 2);
    await settled(k);
    assert.equal(texts(k)[1], `<from_kokoro id="${k.agent.nonce}">Say the for_user text.\nfor_user: ${FOR_USER}</from_kokoro>`);
  } finally {
    await k.done();
  }
});

test('a live Koe silent on "Kokoro couldn\'t check": asked once more, and nothing is shown (plan decision 21)', async () => {
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, {}]);
  try {
    await noted(k, "Kokoro couldn't check: The key was rejected. Tell the user you couldn't check, and offer to try again.", 'kokoro-failed');
    await soon(async () => texts(k).length === 3);
    await settled(k);
    assert.match(texts(k)[2], CUE);
    assert.deepEqual(await k.events(['reminder']), []);
    assert.deepEqual(k.notices, []);
  } finally {
    await k.done();
  }
});

test("a live Koe silent on Kokoro's gated question: annai shows the question itself", async () => {
  const ask = { question: 'Book a table?', options: ['Yes', 'No'] };
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, {}]);
  try {
    await noted(k, 'Kokoro wants to ask: Book a table?', 'gated:ask', { name: 'ask', input: ask });
    await soon(async () => (await k.events(['out.ask'])).length === 1);
    await settled(k);
    const [{ data }] = await k.events(['out.ask']);
    assert.deepEqual([data.question, data.options], [ask.question, ask.options]);
    assert.deepEqual(await k.events(['reminder']), []);
  } finally {
    await k.done();
  }
});

test("a live Koe that shows a card after Kokoro's note has passed it on: no cue", async () => {
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, { tool: { name: 'show', args: { card: { title: 'Nepenthe', text: 'Open till 10 tonight.' } } } }, {}]);
  try {
    await noted(k, 'Say: Nepenthe is open until 10 PM tonight.');
    await soon(async () => (await k.events(['out.show'])).length === 1);
    await settled(k);
    assert.equal(texts(k).length, 2, JSON.stringify(texts(k)));
    assert.deepEqual(await k.events(['reminder']), []);
  } finally {
    await k.done();
  }
});

// The fix pass (S1): a live Koe answers a note it has already said with already_told; since 2026-11-12 (the user's pick, "Show it silently") her word
// settles nothing alone, as she may mean another note: the note is shown on a silent card, never asked for again.
test("a live Koe that answers Kokoro's note with already_told: no cue, the note on a silent card, and the tool's answer adds no speech", async () => {
  const k = await liveKit([{ said: "It's open until ten tonight.", audio: tone(0.2) }, { tool: { name: 'already_told', args: {} } }, {}]);
  try {
    await noted(k, 'Say: Nepenthe is open until 10 PM tonight.');
    await soon(async () => (await k.events(['tool.result'])).some((/** @type {any} */ e) => e.data.name === 'already_told'));
    await settled(k);
    assert.equal(texts(k).length, 2, JSON.stringify(texts(k)));
    assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => [e.data.text, Boolean(e.data.aloud)]), [[FOR_USER, false]]);
    const answer = got(k, 'toolResponse').at(-1).toolResponse.functionResponses[0];
    assert.equal(answer.scheduling, 'SILENT');
  } finally {
    await k.done();
  }
});

// The second fix pass (L1): a note is never lost to a close, a drop, a GoAway or Koe moving to text; it is passed on or shown once.
/** What annai showed for Koe. @param {any} k */
const answers = async (k) => (await k.events(['reminder'])).map((/** @type {any} */ e) => [(e.data.answer && "Shiori's answer"), e.data.text]);
/** What the stand-in got, in order: setup, or a text turn's words. @param {any} k */
const order = (k) => k.server.received().filter((/** @type {any} */ m) => m.setup || m.clientContent).map((/** @type {any} */ m) => (m.setup ? 'setup' : m.clientContent.turns[0].parts[0].text));
const SHOWN = [["Shiori's answer", FOR_USER]];

test('L1: the connection drops right after the cue: the next session hears the note again, and annai shows it once when Koe stays silent', async () => {
  const k = await liveKit([
    { said: 'Let me check.', audio: tone(0.2) },
    {}, // silent on the note
    { audio: tone(3), saidAfter: "It's open until ten.", ...ARRIVING }, // the cue's answer, cut by the drop before a word of it
    {}, {}, // the next session: silent on the note, then on the cue
  ], { pace: 1 });
  try {
    await noted(k, 'Say: Nepenthe is open until 10 PM tonight.');
    await soon(async () => texts(k).some((t) => CUE.test(t)));
    await new Promise((r) => setTimeout(r, 200));
    k.server.close(1011, 'Internal error encountered.');
    await until(() => k.server.connections().length === 2);
    await soon(async () => (await answers(k)).length === 1, 5000);
    await settled(k);
    assert.deepEqual(await answers(k), SHOWN);
    const next = order(k).slice(order(k).lastIndexOf('setup'));
    assert.match(next[1], /^<from_kokoro/, 'the note went in again');
  } finally {
    await k.done();
  }
});

// The GoAway comes after the ask once more went in: the move waits for its answer, which comes on the connection it went into (live.js #idle), so nothing goes in twice.
test('L1: a GoAway on the silent turn after the note: the ask once more is answered where it went in, the session moves after it, and annai shows the note once when Koe stays silent', async () => {
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, { goAway: 10 }, {}, {}]);
  try {
    await noted(k, 'Say: Nepenthe is open until 10 PM tonight.');
    await until(() => k.server.connections().length === 2);
    await soon(async () => (await answers(k)).length === 1, 5000);
    await settled(k);
    assert.deepEqual(await answers(k), SHOWN);
    const all = order(k);
    assert.equal(all.filter((x) => x.startsWith('<from_kokoro')).length, 1, 'the note went in once');
    assert.equal(all.filter((x) => CUE.test(x)).length, 1, 'the ask once more went in once');
    assert.equal(all.lastIndexOf('setup'), all.length - 1, 'both before the move');
  } finally {
    await k.done();
  }
});

test('L1: Koe moves to its text model between the note and the cue: the text Koe owes the note, and passes it on', async () => {
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, { audio: tone(2) }], { pace: 1, koe: { type: { rules: [
    { match: 'a note from Kokoro', reply: { toolCalls: [{ name: 'speak', input: { text: "It's open until ten tonight." } }, { name: 'sleep', input: {} }] } },
    { match: '.', reply: sleep },
  ] } } });
  try {
    await noted(k, 'Say: Nepenthe is open until 10 PM tonight.');
    await soon(async () => texts(k).length === 2);
    k.llm.bench.bench('m-live', 60_000);
    await k.agent.split();
    assert.equal(k.agent.koeState, 'text');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => !e.data.live && e.data.text === "It's open until ten tonight."));
    await settled(k);
    assert.deepEqual(await answers(k), []);
  } finally {
    await k.done();
  }
});

// The second fix pass (L3): a note no session could take goes to the text Koe alone, never again into a later session.
test('L3: no live session could open for the note: the text Koe has it, and a later session never gets it again; shown once', async () => {
  const k = await liveKit([{ said: "You're welcome.", audio: tone(0.2) }], { koe: { type: [sleep] } });
  try {
    const live = k.llm.live;
    k.llm.live = async () => { k.llm.live = live; throw new ProviderError('server', 'The live service refused the session.'); };
    await k.agent.channel.send('kokoro', 'Say: Nepenthe is open until 10 PM tonight.', 'append', 'tool', undefined, undefined, FOR_USER);
    await soon(async () => (await answers(k)).length === 1, 5000);
    await idleAtOnce(k);
    k.llm.bench.clear('m-live');
    assert.equal(await k.agent.split(), true);
    assert.equal(k.agent.koeState, 'live');
    k.agent.send('Thanks');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.live));
    await settled(k);
    assert.deepEqual(await answers(k), SHOWN);
    assert.ok(!texts(k).some((t) => t.startsWith('<from_kokoro')), 'the note never went into the session');
  } finally {
    await k.done();
  }
});

// The second fix pass (L2): a live show or ask that annai refuses passes nothing on.
for (const [what, tool] of /** @type {const} */ ([
  ['show of a card of a kind no plugin draws', { name: 'show', args: { card: { type: 'ferries', title: 'Nepenthe' } } }],
  ['ask with no options', { name: 'ask', args: { question: 'Shall I book?', options: [] } }],
])) {
  test(`L2: after Kokoro's note, a live Koe's ${what} is refused: Koe gets the cue, then annai shows the note`, async () => {
    const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, { tool }, {}]);
    try {
      await noted(k, 'Say: Nepenthe is open until 10 PM tonight.');
      await soon(async () => (await answers(k)).length === 1, 5000);
      await settled(k);
      assert.equal((await k.events(['tool.result'])).find((/** @type {any} */ e) => e.data.name === tool.name)?.data.ok, false);
      assert.equal(texts(k).filter((t) => CUE.test(t)).length, 1);
      assert.deepEqual(await answers(k), SHOWN);
      assert.deepEqual(await k.events(['out.show', 'out.ask']), []);
    } finally {
      await k.done();
    }
  });
}

// voice-fix item 2 (the iPhone trace, 2026-10-22): Kokoro's notes are words for Koe; annai never shows or says them as they are.
const STORY = 'Tell them a short Big Sur story (source: Wikivoyage, Big Sur). Highway 1 took from 1919 to 1937 to build.';
/** What annai showed or said with the story's words in it: reminders, the voice's clips, the browser voice. @param {any} k */
const storyOut = async (k) => [
  ...(await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text), ...k.said, ...k.platform.log.filter((/** @type {string} */ l) => l.startsWith('browser')),
].filter((t) => /Big Sur|Highway 1/.test(t));

test("a live Koe silent on Kokoro's note with no words for the user: nothing is shown or said; the note goes to Koe again with the user's next words", async () => {
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, {}, {}, { said: 'Highway one took eighteen years to build.', audio: tone(0.2) }]);
  try {
    await noted(k, STORY, 'tool', undefined, '');
    await soon(async () => texts(k).filter((t) => CUE.test(t)).length === 1);
    await settled(k);
    assert.deepEqual(await storyOut(k), [], 'never shown or said as it is');
    assert.equal(texts(k).filter((t) => t.includes('Big Sur story')).length, 1);
    k.agent.send('And the story?');
    await soon(async () => texts(k).filter((t) => t.includes('Big Sur story')).length === 2);
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => /eighteen years/.test(e.data.text)));
    await settled(k);
    assert.deepEqual(await storyOut(k), []);
  } finally {
    await k.done();
  }
});

test("the Stop that closes a live session with Kokoro's note still owed says and shows nothing of it: the note goes into the next session", async () => {
  const k = await liveKit([{ heard: 'Tell me a story.', said: 'Sure.', audio: tone(0.2) }]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening);
    const { clip } = await import('./voice-kit.js');
    const lunch = await clip('where-lunch');
    k.platform.mic.feed(cat(quiet(0.5), lunch.subarray(0, lunch.length >> 1)), 16_000); // the user is still speaking
    await until(() => k.agent.live.view.name === 'hearing');
    await k.agent.channel.send('kokoro', STORY, 'append', 'tool', undefined, undefined, 'Highway 1 through Big Sur took from 1919 to 1937 to build.');
    await until(() => k.agent.live.owing, 3000); // the note is owed (waiting for the user to finish) before the Stop comes
    const micBefore = micOpens(k);
    k.agent.stop();
    await settled(k);
    assertStopOpenedNoMic(k, micBefore); // the Stop opens nothing
    assertDockNotListening(k);
    assert.equal(k.agent.live.state, 'closed');
    assert.deepEqual(await storyOut(k), [], 'no voice.say, no reminder with its words');
    assert.ok(!texts(k).some((t) => t.includes('Big Sur story')), 'it never went in');
    await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 300 } }); // 3 s here: past the 1 s a tap's session holds kept notes for
    k.agent.tap();
    await until(() => k.agent.live.listening);
    await soon(async () => texts(k).some((t) => t.includes('Big Sur story')));
  } finally {
    await k.done();
  }
});

test("a sleep (Koe's, from Kokoro or the user) that closes a live session with Kokoro's note still owed hands it on, its words for the user shown, as any close but a tap does (fix pass 1)", async () => {
  const k = await liveKit([{ heard: 'Tell me a story.', said: 'Sure.', audio: tone(0.2) }]);
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening);
    const { clip } = await import('./voice-kit.js');
    const lunch = await clip('where-lunch');
    k.platform.mic.feed(cat(quiet(0.5), lunch.subarray(0, lunch.length >> 1)), 16_000); // the user is still speaking
    await until(() => k.agent.live.view.name === 'hearing');
    await k.agent.channel.send('kokoro', STORY, 'append', 'tool', undefined, undefined, 'Highway 1 took from 1919 to 1937 to build.');
    await until(() => k.agent.live.owing);
    k.agent.live.close('sleep');
    await settled(k);
    assert.equal(k.agent.live.state, 'closed');
    assert.ok(!texts(k).some((t) => t.includes('Big Sur story')), 'it never went in');
    const shown = (await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text);
    assert.deepEqual(shown, ['Highway 1 took from 1919 to 1937 to build.'], 'shown as text, not lost with the sleep');
  } finally {
    await k.done();
  }
});

test("review S3: the session a tap opens holds a kept note while the user starts to speak: it goes in after their activityEnd, not over them", async () => {
  const k = await liveKit([{ heard: 'Tell me a story.', said: 'Sure.', audio: tone(0.2) }]);
  try {
    await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 300 } });
    const { clip } = await import('./voice-kit.js');
    const lunch = await clip('where-lunch');
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.log.includes('mic open'));
    k.platform.mic.feed(cat(quiet(0.5), lunch.subarray(0, lunch.length >> 1)), 16_000);
    await until(() => k.agent.live.view.name === 'hearing');
    await k.agent.channel.send('kokoro', STORY, 'append', 'tool', undefined, undefined, 'Highway 1 took from 1919 to 1937 to build.');
    await until(() => k.agent.live.owing);
    const opened = micOpens(k);
    k.agent.stop();
    await settled(k);
    assertStopOpenedNoMic(k, opened); // the count stays where it was: the tap below is what opens the second
    assertDockNotListening(k);
    k.agent.tap(); // a tap to talk
    await until(() => k.agent.live.listening && k.platform.log.filter((/** @type {string} */ l) => l === 'mic open').length >= 2);
    await new Promise((r) => setTimeout(r, 150)); // they start a moment after the tap
    k.platform.mic.feed(cat(quiet(0.3), lunch, quiet(1)), 16_000);
    await soon(async () => texts(k).some((t) => t.includes('Big Sur story')));
    const all = k.server.received();
    const second = all.slice(all.findIndex((/** @type {any} */ m, /** @type {number} */ i) => m.setup && i > 0));
    const order = second.filter((/** @type {any} */ m) => m.realtimeInput?.activityStart || m.realtimeInput?.activityEnd || m.clientContent).map((/** @type {any} */ m) => (m.clientContent ? 'note' : Object.keys(m.realtimeInput)[0]));
    assert.deepEqual(order, ['activityStart', 'activityEnd', 'note']);
  } finally {
    await k.done();
  }
});

test("review S4: switching to another trip with Kokoro's note still owed shows its words for the user (for_user) in the trip left, not aloud; a note without them shows nothing", async () => {
  const k = await liveKit([{ heard: 'Tell me a story.', said: 'Sure.', audio: tone(0.2) }]);
  try {
    const { clip } = await import('./voice-kit.js');
    const { createTrip } = await import('../../src/core/scopes.js');
    const lunch = await clip('where-lunch');
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.log.includes('mic open'));
    k.platform.mic.feed(cat(quiet(0.5), lunch.subarray(0, lunch.length >> 1)), 16_000); // still speaking: the notes wait
    await until(() => k.agent.live.view.name === 'hearing');
    await k.agent.channel.send('kokoro', STORY, 'append', 'tool', undefined, undefined, 'Highway 1 took from 1919 to 1937 to build.');
    await k.agent.channel.send('kokoro', 'Tell them to check the tide table too.', 'append', 'tool');
    await until(() => k.agent.live.owing);
    const other = await createTrip(k.ws, { title: 'Carmel' });
    await k.agent.open(other);
    await idleAtOnce(k);
    const shown = (await k.events(['reminder'])).map((/** @type {any} */ e) => [(e.data.answer && "Shiori's answer"), e.data.text, e.data.unsaid, e.data.aloud]);
    assert.deepEqual(shown, [["Shiori's answer", 'Highway 1 took from 1919 to 1937 to build.', true, undefined]]);
    assert.ok(!k.said.some((/** @type {string} */ t) => t.includes('Highway')), 'not said');
  } finally {
    await k.done();
  }
});

// One input at a time (spec §7.1, 2026-11-12): a note that waits as the user's turn ends goes in once her answer to that turn has ended, alone.
test("the review's minors: a note retold goes in once Koe's answer to the user's next spoken turn has ended, as an append", async () => {
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, {}, {}, { heard: 'And the story?', said: 'Highway one took eighteen years.', audio: tone(2) }], { pace: 1 });
  try {
    await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 300 } });
    await noted(k, STORY, 'tool', undefined, '');
    await soon(async () => texts(k).filter((t) => CUE.test(t)).length === 1);
    await settled(k);
    const { clip } = await import('./voice-kit.js');
    const lunch = await clip('where-lunch');
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.log.includes('mic open'));
    k.platform.mic.feed(cat(quiet(0.5), lunch, quiet(1)), 16_000);
    const answered = soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => /eighteen/.test(e.data.text)));
    await soon(async () => texts(k).filter((t) => t.includes('Big Sur story')).length === 2);
    const last = k.server.received().slice(k.server.received().map((/** @type {any} */ m) => Boolean(m.realtimeInput?.activityEnd)).lastIndexOf(true));
    assert.ok(last.some((/** @type {any} */ m) => m.clientContent?.turns[0].parts[0].text.includes('Big Sur story')), 'after the activityEnd');
    assert.ok((await k.events(['out.speak'])).some((/** @type {any} */ e) => /eighteen/.test(e.data.text)), 'once Koe answered the spoken turn');
    await answered;
  } finally {
    await k.done();
  }
});

test("the review's minors: a note held to be retold is let go once Koe reaches the user anyway", async () => {
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }, {}, {}, { said: 'Sunset is soon.', audio: tone(0.2) }, { said: 'Sure.', audio: tone(0.2) }]);
  try {
    await noted(k, STORY, 'tool', undefined, '');
    await soon(async () => texts(k).filter((t) => CUE.test(t)).length === 1);
    await settled(k);
    await k.agent.wake({ kind: 'trigger', text: 'Sunset in 30 minutes', fallbacks: [] });
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Sunset is soon.'));
    await settled(k);
    k.agent.send('Thanks');
    await soon(async () => (await k.events(['out.speak'])).some((/** @type {any} */ e) => e.data.text === 'Sure.'));
    assert.equal(texts(k).filter((t) => t.includes('Big Sur story')).length, 1, 'not retold');
  } finally {
    await k.done();
  }
});

test("Kokoro's note that comes while the user is still speaking goes in once Koe's answer to them has ended, not as they finish (one input at a time)", async () => {
  const k = await liveKit([{ heard: 'Where should we eat?', said: 'There is a taco stand ahead, and a diner after the bridge.', audio: tone(2) }, { said: 'And Nepenthe is open.', audio: tone(0.2) }], { pace: 1 });
  try {
    k.agent.tap();
    await until(() => k.agent.live.listening);
    const { clip } = await import('./voice-kit.js');
    const lunch = await clip('where-lunch');
    k.platform.mic.feed(cat(quiet(0.5), lunch.subarray(0, lunch.length >> 1)), 16_000);
    await until(() => k.agent.live.view.name === 'hearing');
    await k.agent.channel.send('kokoro', 'Say: Nepenthe is open until 10 PM tonight.', 'append', 'tool', undefined, undefined, FOR_USER);
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(!texts(k).length, 'not while they speak');
    k.platform.mic.feed(cat(lunch.subarray(lunch.length >> 1), quiet(1)), 16_000);
    await soon(async () => got(k, 'realtimeInput').some((/** @type {any} */ m) => m.realtimeInput.activityEnd));
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(!texts(k).length, 'not as they finish: her answer to them first');
    await soon(async () => texts(k).length > 0, 10_000);
    const answer = (await k.events(['out.speak'])).find((/** @type {any} */ e) => /taco stand/.test(e.data.text));
    assert.ok(answer, 'her answer to them was written before the note went in');
  } finally {
    await k.done();
  }
});

test("Start fresh with Kokoro's note still owed shows its words for the user (for_user) above the divider, not aloud, and the fresh context holds none of it (fix pass 6)", async () => {
  const k = await liveKit([{ heard: 'Tell me a story.', said: 'Sure.', audio: tone(0.2) }]);
  try {
    const { clip } = await import('./voice-kit.js');
    const lunch = await clip('where-lunch');
    k.agent.tap();
    await until(() => k.agent.live.listening && k.platform.log.includes('mic open'));
    k.platform.mic.feed(cat(quiet(0.5), lunch.subarray(0, lunch.length >> 1)), 16_000); // still speaking: the notes wait
    await until(() => k.agent.live.view.name === 'hearing');
    await k.agent.channel.send('kokoro', STORY, 'append', 'tool', undefined, undefined, 'Highway 1 took from 1919 to 1937 to build.');
    await until(() => k.agent.live.owing);
    assert.equal(await k.agent.startFresh(), 'done');
    const all = await k.events(['reminder', 'compaction']);
    assert.deepEqual(all.map((/** @type {any} */ e) => e.type), ['reminder', 'compaction'], 'the words come before the fresh start');
    assert.deepEqual([(all[0].data.answer && "Shiori's answer"), all[0].data.text, all[0].data.unsaid, all[0].data.aloud], ["Shiori's answer", 'Highway 1 took from 1919 to 1937 to build.', true, undefined]);
    assert.ok(!k.said.some((/** @type {string} */ t) => t.includes('Highway')), 'not said');
    assert.equal(k.agent.live.owing, false);
    assert.equal(JSON.stringify(k.agent.kokoro.transcript.messages).includes('Highway'), false);
  } finally {
    await k.done();
  }
});

test("Summarize now while a live session is opening or replying says busy and writes nothing under it (fix pass 2)", async () => {
  const k = await liveKit([{ said: 'Let me check.', audio: tone(0.2) }]);
  try {
    k.agent.tap(); // the session is opening
    assert.equal(k.agent.live.busy, true);
    assert.equal(await k.agent.summarizeNow(), 'busy');
    assert.deepEqual(await k.events(['compaction']), []);
  } finally {
    await k.done();
  }
});

/** The conversation a live session's setup gave it. @param {any} k */
const setups = (k) => got(k, 'setup').map((/** @type {any} */ m) => m.setup.systemInstruction.parts[0].text);

test('after Start fresh, the next live session opens with none of the earlier lines (fix pass 2, item 1)', async () => {
  const k = await liveKit([{ said: 'Otters hold hands.', audio: tone(0.1) }, { said: 'Something new.', audio: tone(0.1) }]);
  try {
    k.agent.send('Tell me about otters please');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    assert.doesNotMatch(setups(k).at(-1), /The conversation so far/, 'the line that opened it goes in as itself, and nothing came before');
    assert.match((await k.agent.live.c.setup()).context, /The conversation so far[^\n]*:\n\[typed\] "Tell me about otters please"/, 'the next would be told of it');
    assert.equal(await k.agent.startFresh(), 'done');
    assert.equal(/otters/i.test((await k.agent.live.c.setup()).context), false, 'the next session starts from the fresh start');
    k.agent.send('Something new');
    await soon(async () => (await k.events(['out.speak'])).length === 2, 5000);
    assert.equal(setups(k).length, 2);
    assert.equal(/otters/i.test(setups(k).at(-1)), false, 'the fresh session holds none of the old lines');
    assert.ok(texts(k).some((/** @type {string} */ t) => t.includes('Something new')), 'the new one goes in as itself');
  } finally {
    await k.done();
  }
});

test("a note that comes while Start fresh runs waits for it: the session it opens holds none of the earlier lines (fix pass 2, item 1's second path)", async () => {
  const k = await liveKit([{ said: 'Otters hold hands.', audio: tone(0.1) }, { said: 'Noted.', audio: tone(0.1) }]);
  try {
    k.agent.send('Tell me about otters please');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    // Kokoro's part of Start fresh is held, as a slow phone would: meanwhile a note of Kokoro's comes for Koe.
    /** @type {() => void} */
    let go = () => {};
    const gate = new Promise((r) => { go = () => r(undefined); });
    const fresh = k.agent.kokoro.startFresh.bind(k.agent.kokoro);
    k.agent.kokoro.startFresh = async () => { await gate; return fresh(); };
    const started = k.agent.startFresh();
    await k.agent.channel.send('kokoro', 'The weather turns at four.', 'append', 'tool', undefined, undefined, 'Rain comes at four.');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(setups(k).length, 1, 'no session opens while Start fresh runs');
    go();
    assert.equal(await started, 'done');
    await soon(async () => setups(k).length === 2, 5000);
    assert.equal(/otters/i.test(setups(k).at(-1)), false, 'the session the note opened holds none of the old lines');
  } finally {
    await k.done();
  }
});

test("in Koe · Realtime her words come as the transcript grows, while she speaks, before her line is written (fix pass 2, item 3: the dock's bubble)", async () => {
  const k = await liveKit([{ heard: 'Where should we eat?', said: "There's a taco stand two miles ahead, on the left.", audio: tone(1.0) }]);
  try {
    /** @type {string[]} */
    const seq = [];
    k.agent.on('saying', (/** @type {string} */ text) => seq.push(`saying(${k.agent.state.name}): ${text}`));
    k.agent.on('event', (/** @type {any} */ e) => { if (e.type === 'out.speak') seq.push('out.speak'); });
    k.agent.tap();
    await until(() => k.agent.live.listening);
    await say(k, 'where-eat');
    await soon(async () => (await k.events(['out.speak'])).length === 1, 8000);
    await idleAtOnce(k);
    const saying = seq.filter((x) => x.startsWith('saying'));
    assert.ok(saying.length >= 1, `her words come while she speaks: ${seq.join(' | ')}`);
    assert.ok(seq.indexOf('out.speak') > seq.indexOf(saying.at(-1)), 'all before her line is written');
    assert.ok(saying.every((x) => x.startsWith('saying(speaking): ')), 'only while she speaks');
    assert.equal(saying.at(-1), "saying(speaking): There's a taco stand two miles ahead, on the left.");
    assert.equal((await k.events(['out.speak'])).length, 1, 'her line is written once, at the end, as before');
  } finally {
    await k.done();
  }
});

// Fix pass 3: what the verification's probes found in Koe · Realtime.
/** Start fresh with Kokoro's own part held until go(). @param {any} k */
function gated(k) {
  /** @type {() => void} */
  let go = () => {};
  const gate = new Promise((r) => { go = () => r(undefined); });
  const orig = k.agent.kokoro.startFresh.bind(k.agent.kokoro);
  k.agent.kokoro.startFresh = async () => { await gate; return orig(); };
  return { started: k.agent.startFresh(), go };
}

test('a message typed while Start fresh runs is written below the divider, and answered after it (fix pass 3, item 3)', async () => {
  const k = await liveKit([{ said: 'Otters hold hands.', audio: tone(0.1) }, { said: 'Something new, yes.', audio: tone(0.1) }]);
  try {
    k.agent.send('Tell me about otters please');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    const { started, go } = gated(k);
    await new Promise((r) => setTimeout(r, 50));
    k.agent.send('Something new');
    await new Promise((r) => setTimeout(r, 300));
    go();
    assert.equal(await started, 'done');
    await soon(async () => (await k.events(['out.speak'])).length === 2, 5000);
    await idleAtOnce(k);
    const ev = (await k.events(['msg.user', 'compaction'])).map((/** @type {any} */ e) => `${e.type}:${e.data.mode ?? e.data.text}`);
    assert.deepEqual(ev, ['msg.user:Tell me about otters please', 'compaction:fresh', 'msg.user:Something new']);
  } finally {
    await k.done();
  }
});

test("Kokoro's note for the user while Start fresh runs, then a switch to another trip: its words are shown once (fix pass 3, item 10)", async () => {
  const k = await liveKit([{ said: 'Otters hold hands.', audio: tone(0.1) }]);
  try {
    k.agent.send('Tell me about otters please');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce(k);
    const { started, go } = gated(k);
    await k.agent.channel.send('kokoro', 'The weather turns at four.', 'append', 'tool', undefined, undefined, 'Rain comes at four.');
    await new Promise((r) => setTimeout(r, 100));
    const { createTrip } = await import('../../src/core/scopes.js');
    const other = await createTrip(k.ws, { title: 'Yosemite' });
    const opened = k.agent.open(other);
    go();
    await started.catch(() => {});
    await opened;
    await idleAtOnce(k);
    await new Promise((r) => setTimeout(r, 300));
    const left = (await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text);
    const there = (await k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(other, { types: ['reminder'] }))).map((/** @type {any} */ e) => e.data.text);
    assert.equal([...left, ...there].filter((t) => /Rain comes at four/.test(t)).length, 1);
  } finally {
    await k.done();
  }
});

test('words she says after the provider ends her turn, while her voice still plays, reach the bubble (fix pass 3, item 9)', async () => {
  const k = await liveKit([{ said: 'It is open', saidAfter: ' until ten tonight.', audio: tone(1.5) }]);
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    /** @type {string[]} */
    const seq = [];
    k.agent.on('saying', (/** @type {string} */ t) => seq.push(t));
    k.agent.send('Is it open?');
    await soon(async () => (await k.events(['out.speak'])).length === 1, 8000);
    await idleAtOnce(k);
    assert.match(seq.at(-1) ?? '', /until ten tonight/);
  } finally {
    await k.done();
  }
});

test('a live session is told the Gemini voice\'s speaking style as one stable line, only while it is set (nit: Koe sounds as Classic does)', async () => {
  const { newProvider, newModel, saveProvider, saveRoles, readConfig } = await import('../../src/core/llm/config.js');
  const k = await liveKit([]);
  try {
    const p = newProvider('provider-gemini', { user: { name: 'Gemini Voice', abilities: { voice: { kind: 'voice', type: 'gemini-speech' } } } });
    const m = newModel(p.id, 'voice', { user: { providerId: 'gemini-3.8-flash-lite-tts', tunables: { style: 'young, cheerful and lively, yet calm and gentle' } } });
    await saveProvider(k.ws, p, [m]);
    await saveRoles(k.ws, { ...(await readConfig(k.ws)).roles, 'speech-out': { models: [m.id], level: 'off' } });
    k.agent.tap();
    await until(() => k.agent.live.listening);
    const text = (/** @type {number} */ n) => got(k, 'setup')[n].setup.systemInstruction.parts[0].text;
    assert.match(text(0), /\n\n# Voice\nYour speaking style: young, cheerful and lively, yet calm and gentle\.\n\n/);
    assert.equal(text(0).split('# Voice').length, 2, 'once');
    k.agent.hush('away');
    await soon(async () => k.agent.live.state === 'closed');
    m.user.tunables = { style: '' };
    await saveProvider(k.ws, p, [m]);
    k.agent.tap();
    await soon(async () => got(k, 'setup').length === 2);
    assert.doesNotMatch(text(1), /# Voice/, 'a cleared style: no line');
  } finally {
    await k.done();
  }
});

test("a live Koe's words reach the bubble only once her voice is heard (the stream player's started), never before it, and none for a stream that never plays (with pops-fix)", async () => {
  for (const plays of [true, false]) {
    const k = await liveKit([{ said: 'Rain comes at four, so bring a coat.', audio: tone(1.0) }]);
    try {
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      /** @type {((ok: boolean) => void) | null} */
      let start = null;
      const stream = k.platform.player.stream.bind(k.platform.player);
      k.platform.player.stream = (/** @type {any} */ o) => ({ ...stream(o), started: new Promise((r) => { start = r; }) });
      /** @type {string[]} */
      const seq = [];
      k.agent.on('saying', (/** @type {string} */ t) => seq.push(t));
      k.agent.send('Will it rain?');
      await until(() => start !== null, 5000);
      await new Promise((r) => setTimeout(r, 200));
      assert.deepEqual(seq, [], 'nothing before her voice starts');
      /** @type {any} */ (start)(plays);
      await new Promise((r) => setTimeout(r, 100));
      if (plays) assert.equal(seq.at(-1), 'Rain comes at four, so bring a coat.');
      else assert.deepEqual(seq, [], 'a stream that never plays shows no words');
    } finally {
      await k.done();
    }
  }
});

test("a session whose audio rate is missing doesn't stop her voice at once (follow-up 6)", async () => {
  const k = await liveKit([{ said: 'Rain comes at four, so bring a coat.', audio: tone(0.8) }]);
  try {
    const live = k.agent.llm.live.bind(k.agent.llm);
    k.agent.llm.live = async (/** @type {any[]} */ ...a) => {
      const s = await live(...a);
      Object.defineProperty(s, 'audioOut', { value: { ...s.audioOut, rate: undefined }, configurable: true });
      return s;
    };
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    k.agent.send('Will it rain?');
    await soon(async () => (await k.events(['out.speak'])).length === 1, 8000);
    await idleAtOnce(k);
    const [line] = await k.events(['out.speak']);
    assert.equal(Boolean(line.data.cut), false, 'not cut');
    assert.ok(k.platform.streams.at(-1).playedMs > 500, 'played through');
  } finally {
    await k.done();
  }
});

test('voice off, Live on: a tap works Koe out again and opens a live session, held on until it closes; its line names its model; then Classic again', async () => {
  const k = await liveKit([{ said: 'Left at the light.', audio: tone(0.2) }], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    await updateAppSettings(k.ws, { voice: { mode: 'off' } });
    await k.voice.refresh();
    await idleAtOnce(k);
    assert.deepEqual([k.voice.on, k.agent.koeState], [false, 'text']);
    assert.equal(k.agent.tap(), 'listening');
    assert.equal(k.voice.mode.why, 'tapped');
    await soon(async () => k.agent.koeState === 'live' && k.agent.live.state === 'open');
    await soon(async () => k.agent.live.listening);
    k.agent.send('Which way?');
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    const said = (await k.events(['out.speak']))[0];
    assert.equal(said.data.live, true);
    assert.deepEqual(said.data.by, { name: 'Gemini 3.8 Live', first: null, tried: false });
    assert.equal(k.voice.on, true, 'the session is open: the exchange goes on');
    k.agent.live.close('tap');
    await soon(async () => !k.voice.on);
    await soon(async () => k.agent.koeState === 'text');
    assert.equal(k.voice.mode.why, 'off');
  } finally {
    await k.done();
  }
});

test('voice off, Live on: two quick taps open live, not Classic\'s microphone (the second drive): the second is the same wish, while Koe\'s way is worked out', async () => {
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } }, voice: { mode: 'off' } });
  try {
    await idleAtOnce(k);
    assert.deepEqual([k.voice.on, k.agent.koeState], [false, 'text']);
    assert.equal(k.agent.tap(), 'listening');
    assert.equal(k.agent.tap(), 'listening');
    await soon(async () => k.agent.live.listening);
    assert.equal(k.agent.koeState, 'live');
    assert.equal(k.agent.koe.state.name, 'sleeping', 'Classic\'s half never listened');
    assert.equal(k.platform.log.filter((/** @type {string} */ l) => l === 'mic open').length, 1);
  } finally {
    await k.done();
  }
});

test('a claim in a live session goes in as a text turn that says it was for her, in the log as a msg.user with claim', async () => {
  const k = await liveKit([{ said: 'Yes.', audio: tone(0.2) }], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    k.agent.send('Is there parking?', { claim: 'h1' });
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    assert.deepEqual((await k.events(['msg.user'])).map((e) => [e.data.claim, e.data.text]), [['h1', 'Is there parking?']]);
    assert.ok(texts(k).some((x) => x.includes('[the user says this was for you] "Is there parking?"')), JSON.stringify(texts(k)));
  } finally {
    await k.done();
  }
});

// Fix pass 1, finding 4: a tap whose live session can't open did nothing the user could see. A provider's refusal rests the live model (U161, 2026-11-30).
for (const mode of /** @type {const} */ (['auto', 'on'])) {
  test(`${mode}: a tap whose live session the provider refuses falls back to Classic's microphone, and voice stays on`, async () => {
    const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } }, voice: { mode: mode === 'on' ? 'on' : 'auto' } });
    try {
      if (mode === 'auto') {
        await k.voice.refresh();
        await idleAtOnce(k);
      }
      k.llm.live = async () => { throw new ProviderError('server', 'The live service refused the session.'); };
      assert.equal(k.agent.tap(), 'listening');
      await soon(async () => k.agent.koeState === 'text');
      await soon(async () => k.agent.state.name === 'listening');
      assert.equal(k.voice.on, true);
      assert.ok(k.platform.log.some((/** @type {string} */ l) => l.startsWith('mic open')), 'Classic opened the microphone');
    } finally {
      await k.done();
    }
  });
}

test("a tap whose live session the provider refuses, with Classic resting too, says so in the card that sends use", async () => {
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    k.llm.bench.bench('m-koe', 60_000);
    k.llm.live = async () => { throw new ProviderError('server', 'The live service refused the session.'); };
    assert.equal(k.agent.tap(), 'listening');
    await soon(async () => k.notices.some((/** @type {any} */ n) => n.title === "Koe's live voice couldn't start" && /Shiori answers you directly/.test(n.body)));
  } finally {
    await k.done();
  }
});

// U161 (the user's pick, 2026-11-30, "Only provider refusals"): a tap whose session the link couldn't open, or that failed for anything not the provider's
// (no ProviderError: annai's own code or reads), rests nothing: Koe stays live, the card says to tap again, and the next tap opens a session.
for (const [what, fail] of /** @type {const} */ ([
  ['the service unreachable', () => new ProviderError('unreachable', "annai couldn't reach the live service.")],
  ['a connection that timed out', () => new ProviderError('timeout', "The live session didn't start in time.")],
  ['a failure that is not the provider\'s', () => new Error('Something of annai\'s own failed.')],
])) {
  test(`a tap whose live session can't open (${what}): the live model doesn't rest, Koe stays live, the card says to tap again, and the next tap listens`, async () => {
    const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
    try {
      const live = k.llm.live;
      k.llm.live = async () => { k.llm.live = live; throw fail(); };
      assert.equal(k.agent.tap(), 'listening');
      await soon(async () => k.notices.some((/** @type {any} */ n) => n.title === "Koe's live voice couldn't start"));
      await idleAtOnce(k);
      assert.deepEqual(k.notices.filter((/** @type {any} */ n) => /couldn't start/.test(n.title)).map((/** @type {any} */ n) => n.body), ['Tap to try again.']);
      assert.equal(k.llm.bench.until('m-live'), 0, "the live model doesn't rest");
      assert.equal(k.agent.koeState, 'live');
      assert.equal(k.platform.log.some((/** @type {string} */ l) => l.startsWith('mic open')), false, "Classic's microphone never opened");
      assert.equal(k.agent.tap(), 'listening');
      await soon(async () => k.agent.live.state === 'open' && k.agent.live.listening);
    } finally {
      await k.done();
    }
  });
}

// U161, a typed line: its session the link couldn't open rests nothing, so Koe stays live and Koe · Chat doesn't take it; Kokoro, woken by every typed line,
// answers it, and with no session to take her answer annai shows it ("Shiori's answer"), as when the day's spend is reached (halves.js #live).
test("a typed line to a live Koe whose session the link can't open: the live model doesn't rest, and Kokoro's answer shows on a card", async () => {
  const k = await liveKit([], { kokoro: [{ rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Nepenthe is open till 10.' } }, { name: 'sleep', input: {} }] } }] }], koe: { type: { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Koe: open till ten.' } }, { name: 'sleep', input: {} }] } }] } } });
  try {
    k.llm.live = async () => { throw new ProviderError('unreachable', "annai couldn't reach the live service."); };
    k.agent.send('Is Nepenthe open?');
    await soon(async () => k.notices.some((/** @type {any} */ n) => n.title === "Shiori's answer"), 10_000);
    await idleAtOnce(k);
    assert.deepEqual(k.notices.filter((/** @type {any} */ n) => n.title === "Shiori's answer").map((/** @type {any} */ n) => n.body), ['Nepenthe is open till 10.']);
    assert.equal(k.llm.bench.until('m-live'), 0, "the live model doesn't rest");
    assert.equal(k.agent.koeState, 'live');
    assert.equal(k.sent['model-koe'], undefined, "Koe's chat model was never asked");
  } finally {
    await k.done();
  }
});

// Fix pass 2.
/** The second tap's fallback tests: the provider refuses live's open, which rests it. @param {any} k */
const refuse = (k, only = null) => {
  const real = k.llm.live;
  k.llm.live = async (/** @type {string} */ id, /** @type {any} */ ...rest) => { if (only && id !== only) return real(id, ...rest); throw new ProviderError('server', 'The live service refused the session.'); };
};

test("Koe live: Kokoro's turn is shared, as beside Koe's text turns: a live session sends the photo on the same link (photo-wait's follow-ups, 5)", async () => {
  const k = await liveKit([], { kokoro: [[{ toolCalls: [{ name: 'speak', input: { text: 'Here is the note.' } }] }, sleep]], koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    k.llm.bench.bench('m-koe', 60_000);
    assert.equal(await k.agent.split(), true);
    assert.equal(k.agent.koeState, 'live');
    const seen = watchShared(k);
    k.agent.kokoro.send('Where are we?');
    await idleAtOnce(k);
    assert.ok(seen.length > 0 && seen.every(([role, shared, state]) => role === 'main' && shared === true && state === 'live'), JSON.stringify(seen));
  } finally {
    await k.done();
  }
});

test("fix pass 2, finding 2: a tap whose live session the provider refuses leaves a Kokoro turn that is working alone (no Stopped by the user), and says so", async () => {
  const k = await liveKit([], { kokoro: [[{ delayMs: 400, toolCalls: [{ name: 'speak', input: { text: 'Here is the note.' } }] }, sleep]], koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    k.llm.bench.bench('m-koe', 60_000);
    assert.equal(await k.agent.split(), true);
    assert.equal(k.agent.koeState, 'live');
    refuse(k);
    k.agent.kokoro.send('Where are we?'); // Kokoro is working on its own
    await soon(async () => k.agent.kokoro.state.name === 'thinking');
    assert.equal(k.agent.tap(), 'listening');
    await soon(async () => k.notices.some((/** @type {any} */ n) => n.title === "Koe's live voice couldn't start"));
    await idleAtOnce(k);
    const spoken = (await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text);
    assert.deepEqual(spoken, ['Here is the note.']);
    assert.doesNotMatch(JSON.stringify(await k.events(['msg.tool', 'msg.assistant', 'tool.result'])), /Stopped by the user/);
  } finally {
    await k.done();
  }
});

test("fix pass 2, finding 2: On, tapped then typed while the provider refuses the open: the typed message's fallback is not stopped by the tap's", async () => {
  const k = await liveKit([], { kokoro: [[{ delayMs: 300, toolCalls: [{ name: 'speak', input: { text: 'Typed answer.' } }] }, sleep]], koe: { type: { rules: [{ match: '.', reply: sleep }] } }, voice: { mode: 'on' } });
  try {
    k.llm.bench.bench('m-koe', 60_000);
    assert.equal(await k.agent.split(), true);
    k.llm.live = async () => { await new Promise((r) => setTimeout(r, 150)); throw new ProviderError('server', 'The live service refused the session.'); };
    assert.equal(k.agent.tap(), 'listening'); // the open is under way
    k.agent.send('Where are we?');
    await idleAtOnce(k);
    await new Promise((r) => setTimeout(r, 600));
    await idleAtOnce(k);
    assert.deepEqual((await k.events(['out.speak'])).map((/** @type {any} */ e) => e.data.text), ['Typed answer.']);
  } finally {
    await k.done();
  }
});

test("fix pass 2, finding 3: spend reached: a tap shows the budget card and not 'Koe's live voice couldn't start'", async () => {
  const usage = { promptTokenCount: 1_000_000, responseTokenCount: 0, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 1_000_000 }] };
  const k = await liveKit([{ said: 'Sure.', audio: tone(0.1), usage }]);
  try {
    await updateAppSettings(k.ws, { shiori: { budgets: { spendPerDay: 0.5 } } });
    k.agent.send('Hi');
    await soon(async () => (await k.events(['live.session'])).some((/** @type {any} */ e) => e.data.state === 'closed'));
    await idleAtOnce(k);
    const budget = () => k.notices.filter((/** @type {any} */ n) => n.title === "Shiori stopped: today's budget is spent").length;
    assert.equal(budget(), 1);
    assert.equal(k.agent.tap(), 'listening');
    await new Promise((r) => setTimeout(r, 400));
    await idleAtOnce(k);
    assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title).filter((/** @type {string} */ t) => /couldn't start/.test(t)), []);
  } finally {
    await k.done();
  }
});

test("fix pass 2, finding 4: two Realtime models, the first refusing: one tap opens the second and Koe listens, without a card", async () => {
  const k = await liveKit([], { live: { second: true }, koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    refuse(k, 'm-live');
    assert.equal(k.agent.tap(), 'listening');
    await soon(async () => k.agent.live.state === 'open' && k.agent.live.listening);
    assert.equal(k.agent.live.modelId, 'm-live2');
    assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title).filter((/** @type {string} */ t) => /couldn't start/.test(t)), []);
  } finally {
    await k.done();
  }
});

test("fix pass 2, finding 5 (Step): two quick taps on the avatar while the first's refresh runs: the microphone opens and stays open", async () => {
  const k = await liveKit([], { live: { first: false }, koe: { type: { rules: [{ match: '.', reply: sleep }] } }, voice: { mode: 'off' } });
  try {
    await k.voice.refresh();
    await idleAtOnce(k);
    assert.equal(k.agent.tap(), 'listening'); // voice off: held on, the route works Koe's way out
    const second = k.agent.tap();
    assert.equal(second, 'listening');
    await idleAtOnce(k);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(k.agent.state.name, 'listening', `the second tap's listening was shut by the first's re-run (${second})`);
    assert.ok(k.platform.log.some((/** @type {string} */ l) => l.startsWith('mic open')));
  } finally {
    await k.done();
  }
});

/** The microphones opened so far. @param {any} k */
const mics = (k) => k.platform.log.filter((/** @type {string} */ l) => l.startsWith('mic open')).length;

test("a tap as annai starts, before Koe's way is known, waits for it: live opens, and Kokoro's microphone never opens under a live Koe", async (t) => {
  /** @type {() => void} */
  let started = () => {};
  const k = await liveKit([], { open: false, ready: new Promise((resolve) => { started = () => resolve(undefined); }) }); // plugins start after the shell is up: the dock is there first
  t.after(k.done);
  await k.agent.open(k.trip);
  assert.equal(k.agent.koeState, 'off', "the dock is there while Halves doesn't know yet");
  assert.equal(k.agent.tap(), 'listening');
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.equal(mics(k), 0, 'nothing listens yet: Koe may be the one who should');
  started();
  await soon(async () => k.agent.live.listening);
  assert.equal(k.agent.state.name, k.agent.live.view.name);
  assert.equal(mics(k), 1, "one microphone, the live session's");
  assert.notEqual(k.agent.kokoro.state.name, 'listening');
});

test("a second tap while the first waits for Koe's way is the same wish", async (t) => {
  /** @type {() => void} */
  let started = () => {};
  const k = await liveKit([], { open: false, ready: new Promise((resolve) => { started = () => resolve(undefined); }) });
  t.after(k.done);
  await k.agent.open(k.trip);
  k.agent.tap();
  assert.equal(k.agent.tap(), 'listening');
  started();
  await soon(async () => k.agent.live.listening);
  assert.equal(mics(k), 1);
});

// Timeline stage 6 with a live session open (the design's Voice risk: open closes it), as annai's card (the user's pick of 2026-11-11).
test("a move with a live session open: annai's card is said aloud, and at Open the session closes once, for the switch; the trip opens and she answers there in a new session; nothing is said twice", async () => {
  const k = await liveKit([{ said: 'One moment.', audio: tone(0.2) }, { said: 'Here in Kyoto: the ramen place is by the station.', audio: tone(0.2) }]);
  try {
    k.agent.addLoopTools(tripTools(k.agent));
    await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 300 } }); // 3 s here: no quiet spell closes a session while Kokoro works, however slow the host
    await k.voice.refresh();
    const kyoto = await createTrip(k.ws, { title: 'Kyoto', start: '2027-04-01', end: '2027-04-08' });
    await rescript(k, { rules: [
      { match: 'You moved the user here', reply: { toolCalls: [{ name: 'tell_koe', input: { text: 'Tell them the ramen place is by the station.' } }, { name: 'sleep', input: {} }] } },
      // As a model takes a moment: Koe has answered the typed line by then.
      { match: 'the user wrote', reply: { delayMs: 100, toolCalls: [{ name: 'open_trip', input: { trip: kyoto, recap: 'We were looking for the ramen place.' } }] } },
    ] });
    /** @type {any[]} */
    const asks = [];
    k.agent.on('event', (/** @type {any} */ e) => { if (e.type === 'out.ask' && e.data.own) asks.push(e); });
    await idleAtOnce(k);
    k.agent.send("Let's carry on in Kyoto");
    await soon(async () => asks.length === 1 && k.said.includes(asks[0].data.question), 5_000);
    assert.equal(k.agent.trip, k.trip, 'nothing moved before the answer');
    k.agent.answer(asks[0].data.tap, 'Open');
    /** @param {string} scope @param {string[]} types */
    const log = (scope, types) => k.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(scope, { types }));
    await soon(async () => (await log(kyoto, ['out.speak'])).length > 0);
    await idleAtOnce(k);
    await new Promise((r) => setTimeout(r, 300)); // time for anything said twice to come
    await idleAtOnce(k);
    assert.equal(k.agent.trip, kyoto);
    // The chat's session closed once, for the switch.
    assert.deepEqual((await lives(k, 'closed')).map((/** @type {any} */ e) => e.data.why), ['switch']);
    const said = async (/** @type {string} */ scope) => (await log(scope, ['out.speak', 'out.show', 'out.ask', 'reminder'])).map((/** @type {any} */ e) => [e.type, e.data.text ?? e.data.question ?? '']);
    assert.deepEqual(await said(k.trip), [['out.speak', 'One moment.'], ['out.ask', asks[0].data.question]]);
    // In the trip a new session took Kokoro's note, and Koe said it once; annai showed nothing in its place.
    assert.deepEqual(await said(kyoto), [['out.speak', 'Here in Kyoto: the ramen place is by the station.']]);
    const notes = texts(k).filter((x) => x.startsWith('<from_kokoro'));
    assert.deepEqual(notes.map((x) => x.replace(/<[^>]*>/g, '')), ['Tell them the ramen place is by the station.']);
    assert.equal(k.server.connections().length, 2, 'one session in each conversation');
    // No call failed (a real sleep: the stage 6 re-review's R8), the move included: the user's Open is what open_trip was for.
    const failed = async (/** @type {string} */ scope) => (await log(scope, ['tool.result'])).filter((/** @type {any} */ e) => !e.data.ok).map((/** @type {any} */ e) => [e.data.name, e.data.content]);
    assert.deepEqual(await failed(k.trip), []);
    assert.deepEqual(await failed(kyoto), []);
  } finally {
    await k.done();
  }
});

// The dock while Kokoro works behind Koe (the user, 2026-11-16: "when kokoro is thinking and koe is ready, it currently says your turn. maybe that is
// confusing? maybe put thinking"): over a live Koe with no session open (it is asleep, as a text Koe is) it is Thinking too. A live view never says
// Your turn, so it is Thinking while the session is closed, or open and not listening; listening, hearing or speaking show their own states.
test("Koe live with no session open and Kokoro working on a note: the dock's sign says Thinking…, told as the sign comes, and Tap to talk with no sign once Kokoro is done", async () => {
  /** @type {() => void} */
  let release = () => {};
  const go = new Promise((r) => { release = () => r(undefined); });
  const k = await liveKit([], { hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-0') await go; } });
  try {
    assert.equal(k.agent.koeState, 'live');
    assert.equal(k.agent.sessionOpen, false);
    assert.deepEqual([k.agent.state.name, k.agent.state.label], ['sleeping', 'Tap to talk']);
    /** @type {string[]} */
    const told = [];
    k.agent.on('state', (/** @type {any} */ s) => told.push(`${s.name} ${s.work ?? s.label}`));
    await k.agent.channel.send('koe', 'Is Nepenthe open now?', 'append', 'tool');
    await until(() => k.agent.kokoroWorking, 20_000);
    assert.deepEqual([k.agent.state.name, k.agent.state.label, k.agent.state.work, k.agent.state.over], ['thinking', 'Tap to talk', 'Thinking…', 'sleeping']);
    assert.equal(told.at(-1), 'thinking Thinking…', 'the dock was told');
    release();
    await until(() => !k.agent.kokoroWorking, 20_000);
    assert.deepEqual([k.agent.state.name, k.agent.state.label], ['sleeping', 'Tap to talk']);
    assert.equal(told.at(-1), 'sleeping Tap to talk', 'the dock was told');
  } finally {
    release();
    await k.done();
  }
});

/** Lets what a settled promise chain started run to its end (the follow-up's own awaits are promises of a memory store, so a chain of setImmediate turns is longer than they are). */
const flush = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

// The final review's Astra 2 (the main session's call 3), first half: a Stop while a tap's live open is still failing. The Stop's close ends that open through Live's
// generation, so the tap ends 'ok', not 'failed', and its failure never reaches the follow-up (#liveTapFailed): nothing listens and no card "Tap to try again." shows.
// (The follow-up's own check of the Stop, the mark at halves.js's #liveTapFailed, is what the next test pins: with the generation alone broken, the tap would end 'failed'
// here, and the mark would still keep the card and the microphone away, so this test reads how the tap ended.)
test("a Stop while a tap's live session is still failing to open: the Stop's close ends the open through Live's generation, so no microphone and no \"Tap to try again.\" card follow it (Astra 2)", async () => {
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    const live = k.llm.live;
    /** @type {(e: Error) => void} */
    let fail = () => {};
    const failing = new Promise((_, rej) => { fail = rej; });
    let started = false;
    k.llm.live = /** @type {any} */ (async () => { k.llm.live = live; started = true; await failing; });
    assert.equal(k.agent.tap(), 'listening');
    await soon(async () => started);
    const tapping = k.agent.live.tapping;
    k.agent.stop();
    fail(new ProviderError('unreachable', "annai couldn't reach the live service."));
    await flush();
    await idleAtOnce(k);
    assert.equal(await tapping, 'ok', "the tap's open ended with the Stop's close, not as a failure");
    assert.deepEqual(k.notices.filter((/** @type {any} */ n) => /couldn't start/.test(n.title)), [], 'no card after the Stop');
    assert.equal(k.platform.log.some((/** @type {string} */ l) => l.startsWith('mic open')), false, 'no microphone after the Stop');
  } finally {
    await k.done();
  }
});

test("the review waits for a live Koe's answer, and for what she said to be written: Kokoro's one request holds it", async () => {
  let clock = Date.parse('2026-11-26T12:00:00Z');
  const ANSWER = 'The gas station is two miles on.';
  const k = await liveKit([{ heard: 'Where is the gas?', said: ANSWER, audio: tone(0.5), delayMs: 600 }], { agent: { now: () => clock, secondMs: 100 } });
  try {
    const log = k.agent.koe.log.bind(k.agent.koe);
    k.agent.koe.log = async (/** @type {any} */ ev, /** @type {any} */ o) => { if (ev.type === 'out.speak') await new Promise((r) => { setTimeout(r, 300); }); return log(ev, o); }; // a slow write
    await k.voice.unlock();
    await log({ type: 'heard', actor: 'user', data: { id: 'h-0', ms: 900, source: 'live', text: 'La la la.', dismissed: true } }); // a line Kokoro hasn't seen
    clock += 4 * 60_000;
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => (k.sent['model-0'] ?? []).length > 0, 6000);
    await idleAtOnce(k, 6000);
    const [first] = k.sent['model-0'];
    assert.match(first.tail, /woke for: a review: /);
    assert.ok(JSON.stringify(first.messages).includes(ANSWER), 'her answer is in it');
    assert.equal(k.sent['model-0'].length, 1);
  } finally {
    await k.done();
  }
});

test('a tap that stops her answer takes the review that waits for it: nobody is woken until they say something', async () => {
  let clock = Date.parse('2026-11-26T12:00:00Z');
  const k = await liveKit([{ heard: 'Where is the gas?', said: 'The gas station is two miles on, past the bridge, and it closes at ten.', audio: tone(5) }], { pace: 1, agent: { now: () => clock, secondMs: 100 } });
  try {
    k.platform.streamSpeed = 1;
    await k.voice.unlock();
    await k.agent.koe.log({ type: 'heard', actor: 'user', data: { id: 'h-0', ms: 900, source: 'live', text: 'La la la.', dismissed: true } });
    clock += 4 * 60_000;
    k.agent.tap();
    await until(() => k.agent.live.listening, 3000);
    await say(k, 'where-eat');
    await soon(async () => k.platform.streams.length === 1, 6000);
    await new Promise((r) => { setTimeout(r, 500); });
    assert.equal(k.agent.tap(), 'cut');
    await new Promise((r) => { setTimeout(r, 2500); }); // the 8 seconds after a tap are 0.8 here
    assert.equal(k.sent['model-0'], undefined);
  } finally {
    await k.done();
  }
});

// Second half: the open has failed already and the follow-up is reading Koe's way again when the Stop comes; only the follow-up's own check of the Stop (the mark) keeps
// the card and the microphone away.
test("a Stop pressed while a failed live open's follow-up reads Koe's way again: no \"Tap to try again.\" card and no microphone follow it (Astra 2)", async () => {
  const k = await liveKit([], { koe: { type: { rules: [{ match: '.', reply: sleep }] } } });
  try {
    const live = k.llm.live;
    const refresh = k.voice.refresh.bind(k.voice);
    let armed = false;
    /** @type {Promise<unknown> | null} the follow-up's refresh that the Stop came in the middle of */
    let reading = null;
    k.voice.refresh = async () => { if (armed) { armed = false; k.agent.stop(); reading = refresh(); return reading; } return refresh(); };
    k.llm.live = async () => { k.llm.live = live; armed = true; throw new ProviderError('unreachable', "annai couldn't reach the live service."); };
    assert.equal(k.agent.tap(), 'listening');
    await soon(async () => reading !== null);
    await reading; // the follow-up's refresh is done: what it decides next is what is checked
    await flush();
    await idleAtOnce(k);
    assert.deepEqual(k.notices.filter((/** @type {any} */ n) => /couldn't start/.test(n.title)), [], 'no card after the Stop');
    assert.equal(k.platform.log.some((/** @type {string} */ l) => l.startsWith('mic open')), false, 'no microphone after the Stop');
  } finally {
    await k.done();
  }
});

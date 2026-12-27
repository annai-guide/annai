import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, idleAtOnce, untimed } from './agent-kit.js';
import { fakeSensors, at, iso, off, LA, NEPENTHE } from './live-kit.js';
import { Live } from '../../src/core/live/live.js';
import { ManualClock } from '../../src/core/live/clock.js';
import { watchTools } from '../../src/core/live/watch-tools.js';
import { readWatches } from '../../src/core/live/watches.js';
import { Transcript } from '../../src/core/agent/transcript.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { logEvent } from '../../src/core/events.js';
import { record } from '../../src/core/agent/log.js';
import { createTrip } from '../../src/core/scopes.js';

const sleep = { name: 'sleep', input: {} };
const say = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }, sleep] });
const NEP = { id: 'nepenthe', title: 'Lunch at Nepenthe', fixed: true, start: { at: iso('12:00'), tz: LA }, end: { at: iso('13:15'), tz: LA }, place: { name: 'Nepenthe', ...NEPENTHE } };

/**
 * agentKit with live mode's engine on a manual clock at 08:30, the Time tools, and the now block's place.
 * @param {Parameters<typeof agentKit>[0]} scripts @param {Parameters<typeof agentKit>[1]} [o]
 */
async function liveAgent(scripts, o = {}) {
  const clock = new ManualClock(at('08:30'));
  const k = await agentKit(scripts, { ...o, agent: { now: clock.now, timeZone: () => LA, ...(o.agent ?? {}) } });
  const sensors = fakeSensors(k.registry);
  const live = new Live({ store: k.store, ws: k.ws, registry: k.registry, agent: k.agent, clock, timeZone: () => LA });
  k.agent.addLoopTools(watchTools(live));
  k.agent.sense = () => live.nowInfo();
  await live.start();
  const settle = async () => {
    let before;
    do {
      before = k.requests.length;
      await live.settled();
      await idleAtOnce(k);
      await live.settled();
    } while (k.requests.length !== before);
  };
  await settle();
  return { ...k, clock, sensors, live, settle, to: (/** @type {number} */ t) => clock.advanceTo(t, settle) };
}

test('a watch fires and Shiori answers: she is told why, and annai shows no reminder of its own', async () => {
  const k = await liveAgent([[say('Tea time, as you asked.')]]);
  const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
  await k.to(at('10:00'));
  assert.equal(k.requests.length, 1);
  assert.match(k.requests[0].tail, new RegExp(`woke for: Your watch ${w.id} \\(at Fri 2026-11-27 10:00 \\(GMT-8\\)\\) fired: the time came`));
  assert.deepEqual((await k.events(['wake']))[0].data.reasons.map((/** @type {any} */ r) => [r.kind, r.titles]), [['trigger', ['Tea time.']]], 'what fired, for the line the screens make');
  assert.deepEqual(await k.events(['reminder']), []);
  assert.deepEqual(k.notices, []);
});

test('a watch fires and Shiori only sleeps: the reminder is still owed, so annai shows it itself (emulator pass m6 #16, #17)', async () => {
  const k = await liveAgent([[{ toolCalls: [sleep] }]]);
  await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Look at the view!' });
  await k.to(at('10:00'));
  assert.equal(k.requests.length, 1, 'she was woken, and answered');
  assert.deepEqual((await k.events(['reminder'])).map((e) => e.data.text), ['Look at the view!']);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => [n.title, n.body]), [['Reminder', 'Look at the view!']]);
  const t = await Transcript.load(k.store, k.trip);
  assert.ok(untimed(JSON.stringify(t.messages)).includes(`[annai] Shown by annai itself, since your turn ended without telling the user: \\"Look at the view!\\"`), JSON.stringify(t.messages));
});

test("a cue for her (a place, the road), not a reminder: when she lets it pass in silence, annai shows nothing; when no model answers, its fallback", async () => {
  const k = await liveAgent([[{ toolCalls: [sleep] }]]);
  await k.agent.wake({ kind: 'trigger', text: 'Your watch w-road (activity) fired: moving fast.', fallbacks: [{ watch: 'w-road', text: 'On the road again.', cue: true }] });
  await idleAtOnce(k);
  assert.deepEqual(await k.events(['reminder']), []);
  const down = await liveAgent([[{ error: 'credit', status: 402 }]]);
  await down.agent.wake({ kind: 'trigger', text: 'Your watch w-road (activity) fired: moving fast.', fallbacks: [{ watch: 'w-road', text: 'On the road again.', cue: true }] });
  await idleAtOnce(down);
  assert.deepEqual((await down.events(['reminder'])).map((e) => e.data.text), ['On the road again.']);
});

test("a watch fires and Shiori speaks, works on, then sleeps: what she said reached the user, so annai shows nothing more", async () => {
  const k = await liveAgent([[{ toolCalls: [{ name: 'speak', input: { text: 'Look up: the view!' } }, { name: 'list', input: { path: '/trip/' } }] }, { toolCalls: [sleep] }]]);
  await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Look at the view!' });
  await k.to(at('10:00'));
  assert.deepEqual(await k.events(['reminder']), []);
  assert.deepEqual(k.notices, []);
});

test("no model can be reached: annai shows the watch's reminder, says it with voice on, and Shiori hears of it later (spec §11.3)", async () => {
  const k = await liveAgent([[{ error: 'credit', status: 402 }]], { voice: { mode: 'on' } });
  await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
  await k.to(at('10:00'));
  await until(() => k.said.includes('Tea time.'));
  const [r] = await k.events(['reminder']);
  assert.equal(r.data.text, 'Tea time.');
  assert.equal(r.data.aloud, true);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ["Shiori can't reach her model", 'Reminder']);
  assert.equal(k.notices[1].body, 'Tea time.');
  const t = await Transcript.load(k.store, k.trip);
  assert.ok(untimed(JSON.stringify(t.messages)).includes(`[annai] Shown and said aloud by annai itself, since you couldn't be reached: \\"Tea time.\\"`));
  assert.equal(t.unanswered, false); // a reminder isn't something for her to answer at the next start
});

test('a reminder that comes while another is being said is said after it, not dropped', async () => {
  const k = await liveAgent([[{ error: 'credit', status: 402 }]], { voice: { mode: 'on', playMs: 50 } });
  await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
  await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:01') }, fallback: 'Then cake.' });
  await k.to(at('10:01'));
  await until(() => k.said.includes('Then cake.'));
  assert.deepEqual((await k.events(['reminder'])).map((e) => [e.data.text, e.data.aloud]), [['Tea time.', true], ['Then cake.', true]]);
});

test('with no model set at all, the reminder still comes (spec §17 rule 2)', async () => {
  const k = await liveAgent([]);
  await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
  await k.to(at('10:00'));
  assert.deepEqual((await k.events(['reminder'])).map((e) => e.data.text), ['Tea time.']);
  assert.ok(k.notices.some((/** @type {any} */ n) => n.title === 'Reminder'));
});

test('a trigger wake the hourly limit drops still reminds; quiet hours hold Shiori, not the reminder; turning live mode on is the user’s own tap (spec §6.6)', async () => {
  const k = await liveAgent([[say('Hi.')]]);
  await updateAppSettings(k.ws, { shiori: { budgets: { wakesPerHour: 1 } } });
  await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'One.' });
  await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:01') }, fallback: 'Two.' });
  await k.to(at('10:01'));
  assert.equal(k.requests.length, 1);
  assert.deepEqual((await k.events(['reminder'])).map((e) => e.data.text), ['Two.']);
  assert.ok(k.notices.some((/** @type {any} */ n) => n.title === 'Shiori skipped a wake'));
  const q = await liveAgent([[say('Hi.')]]);
  await updateAppSettings(q.ws, { shiori: { budgets: { quietHours: { from: '22:00', to: '07:00' } } } });
  await q.live.setWatch(q.trip, { when: { type: 'time', at: iso('23:00') }, fallback: 'Late call.' });
  await q.to(at('23:00'));
  assert.equal(q.requests.length, 0);
  assert.deepEqual((await q.events(['reminder'])).map((e) => e.data.text), ['Late call.']);
  await q.live.setLive(true);
  await q.settle();
  assert.equal(q.requests.length, 1);
  assert.match(q.requests[0].tail, /woke for: The user turned GPS on/);
});

test('the now block says where the user is and what they are doing (spec §6.3)', async () => {
  const k = await liveAgent([[say('Nepenthe is just ahead.')]]);
  await k.ws.write(k.trip, '/plan/nepenthe.json', NEP, { author: 'user' });
  await k.live.setLive(true);
  await k.settle();
  for (let s = 0; s <= 60; s += 5) {
    await k.to(at('11:40') + s * 1000);
    k.sensors.fix({ ...off(NEPENTHE, 0, 1500 - s * 15), accuracy: 8, speed: 15 });
    await k.settle();
  }
  k.agent.send('Where are we?');
  await k.settle();
  const tail = String(k.requests.at(-1).tail);
  assert.match(tail, /^place: near Nepenthe \(600 m\) · 36\.\d{5}, -121\.75670 \(±8 m\)$/m);
  assert.match(tail, /^activity: moving fast, about 54 km\/h$/m);
});

test('voice hears "moving fast" from an activity sensor that came after voice started (spec §10.5)', async () => {
  const k = await agentKit([[say('Hi.')]], { voice: { mode: 'off' } });
  assert.equal(k.voice.mode.on, false);
  /** @type {Set<() => void>} */
  const fns = new Set();
  let activity = 'still';
  k.registry.add('live', 'activity', { now: () => activity, held: () => activity === 'moving-fast', onChange: (/** @type {() => void} */ fn) => { fns.add(fn); } });
  await until(() => fns.size === 1);
  activity = 'moving-fast';
  for (const fn of fns) fn();
  await until(() => k.voice.mode.on);
  assert.equal(k.voice.mode.why, 'driving');
});

test('Shiori sets, lists and cancels watches with her Time tools (spec §7.2)', async () => {
  const k = await liveAgent([[
    { toolCalls: [{ name: 'watch_set', input: { when: { type: 'moved', km: 15 }, repeat: true, fallback: 'Point Sur is ahead.' } }] },
    { toolCalls: [{ name: 'watch_list', input: {} }] },
    { toolCalls: [{ name: 'watch_cancel', input: { id: 'plan:nepenthe:leave' } }, sleep] },
  ]]);
  await k.ws.write(k.trip, '/plan/nepenthe.json', NEP, { author: 'user' });
  k.agent.send('Tell me about the road as we go.');
  await k.settle();
  const results = await k.events(['tool.result']);
  assert.match(results[0].data.content, /^Set w-\S+: after 15 km travelled, every time\. GPS is off, so it waits until the user turns it on\. Now: /);
  assert.match(results[1].data.content, /^id\towner\twhen\trepeat\treminder\texpires\tlast_fired\n/);
  assert.match(results[1].data.content, /\tshiori\tafter 15 km travelled\tyes\tPoint Sur is ahead\.\t/);
  assert.match(results[1].data.content, /plan:nepenthe:leave\tsystem\t/);
  assert.equal(results[2].data.ok, false);
  assert.match(results[2].data.content, /follows the plan/);
  const { watches } = await readWatches(k.ws, k.trip);
  assert.equal(watches.length, 1);
  assert.equal((await k.ws.list(k.trip, '/watches/'))[0].author, 'shiori');
  const set = k.requests[0].tools.find((/** @type {any} */ t) => t.name === 'watch_set');
  assert.deepEqual(set.input.properties.when.properties.type.enum, ['time', 'every', 'enter', 'leave', 'dwell', 'moved', 'activity']);
  assert.match(set.description, /fallback \(required\)/);
  assert.match(set.description, /need GPS on/);
  assert.match(set.description, /moving fast stops after about a minute standing, at a long light or a queue too/, 'what she has for "tell me when we stop"');
  assert.match(set.description, /every always repeats; time and dwell never do/);
  assert.doesNotMatch(set.description, /live mode/i, 'the mode is called GPS wherever Shiori is told');
  assert.ok(k.requests[0].tools.some((/** @type {any} */ t) => t.name === 'watch_list') && k.requests[0].tools.some((/** @type {any} */ t) => t.name === 'watch_cancel'));
});

test('thousands of location points never reach her context, and housekeeping does not weigh them (Review Focus 6)', async () => {
  const k = await agentKit([[say('OK.')]], { models: [{ contextWindow: 20_000 }], utility: [{ text: 'Earlier: some short exchanges.' }] });
  for (let i = 1; i <= 5; i++) {
    if (i === 5) for (let j = 0; j < 2000; j++) await logEvent(k.store, k.trip, { type: 'location', data: { lat: 36 + j / 1e5, lng: -121.9, accuracy: 8, speed: 20 } });
    k.agent.send(`Message ${i}`);
    await idleAtOnce(k);
  }
  const loaded = await Transcript.load(k.store, k.trip);
  assert.deepEqual(loaded.messages, k.agent.transcript.messages);
  assert.ok(!JSON.stringify(k.requests.at(-1)).includes('36.01'));
  assert.equal(await k.agent.compact('cold'), true);
  const wakes = await k.events(['wake']);
  const [c] = await k.events(['compaction']);
  assert.equal(c.data.to, wakes[1].seq - 1); // only the oldest exchange: the points weighed nothing
});

test('opening a conversation tells live mode, so it follows the open trip (spec §11)', async () => {
  const k = await agentKit([[say('Hi.')]], { open: false });
  /** @type {any[]} */
  const opened = [];
  k.agent.on('open', (o) => opened.push(o));
  await k.agent.open(k.trip);
  await k.agent.open(null);
  assert.deepEqual(opened, [{ trip: k.trip, scope: k.trip }, { trip: null, scope: 'me' }]);
});

test("a reminder for a conversation that isn't open is said aloud too, with voice on (choice 3)", async () => {
  const k = await liveAgent([], { voice: { mode: 'on' } });
  await k.live.setWatch('me', { when: { type: 'time', at: iso('18:00') }, fallback: 'Call Grandma.' });
  await k.to(at('18:00'));
  await until(() => k.said.includes('Call Grandma.'));
  const [r] = await k.store.tx(['events'], 'readonly', (t) => t.listEvents('me', { types: ['reminder'] }));
  assert.equal(r.data.aloud, true);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => [n.title, n.body]), [['Reminder', 'Call Grandma.']]);
});

test('a reminder annai says while the conversation is still being opened (as annai starts) is in what Shiori knows, so she never says it again', async () => {
  const k = await agentKit([[say('Hi.')]], { open: false });
  // Live mode's catch-up says a reminder just as the conversation's log has been read, before it is open.
  /** @type {Promise<void> | null} */
  let reminding = null;
  const tx = k.store.tx.bind(k.store);
  k.store.tx = (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => tx(names, mode, (/** @type {any} */ t) => fn(new Proxy(t, {
    get(o, key) {
      const v = o[key];
      if (key !== 'listEvents') return typeof v === 'function' ? v.bind(o) : v;
      return async (/** @type {string} */ scope, /** @type {any} */ q = {}) => {
        const out = await o.listEvents(scope, q);
        if (!reminding && scope === k.trip && q.types?.includes('msg.user')) reminding = k.agent.remind([{ watch: 'w-1', text: 'Leave for the airport now.' }]);
        return out;
      };
    },
  })));
  await k.agent.open(k.trip);
  await reminding;
  assert.ok(reminding);
  k.agent.send('Hello');
  await idleAtOnce(k);
  assert.ok(JSON.stringify(k.requests[0].messages).includes('Leave for the airport now.'));
  assert.deepEqual((await k.events(['reminder'])).length, 1);
});

test("a reminder written while its conversation is being opened, before its log is read, is told to the screens once (Driving's latest card hears it), and is in what Shiori knows once", async () => {
  const k = await agentKit([[say('Hi.')]], { open: false });
  /** @type {any[]} */
  const told = [];
  k.agent.on('event', (/** @type {any} */ e) => { if (e.type === 'reminder') told.push(e); });
  // The open has begun (its trip is the target) and nothing of its log is read yet: the reminder is written first, so the reading has it.
  let reminded = false;
  const tx = k.store.tx.bind(k.store);
  k.store.tx = (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => {
    if (reminded || k.agent.target !== k.trip) return tx(names, mode, fn);
    reminded = true; // before remind, whose own write comes through here
    return k.agent.remind([{ watch: 'w-1', text: 'Leave for the airport now.' }]).then(() => tx(names, mode, fn));
  };
  await k.agent.open(k.trip);
  assert.ok(reminded, 'written in the opening window');
  const [r] = await k.events(['reminder']);
  assert.ok(r.seq <= k.agent.transcript.through, 'the reading had it');
  assert.deepEqual(told.map((e) => [e.scope, e.seq, e.data.text]), [[k.trip, r.seq, 'Leave for the airport now.']]);
  k.agent.send('Hello');
  await idleAtOnce(k);
  assert.equal(JSON.stringify(k.requests[0].messages).split('Leave for the airport now.').length, 2, 'Shiori is given it once');
});

test("a reminder written while its conversation is being opened is told to the screens too when another open overtakes that one: it is then a write to a conversation that isn't open", async () => {
  const k = await agentKit([[say('Hi.')]], { open: false });
  const other = await createTrip(k.ws, { title: 'Kyoto' });
  /** @type {any[]} */
  const told = [];
  k.agent.on('event', (/** @type {any} */ e) => { if (e.type === 'reminder') told.push(e); });
  let reminded = false;
  /** @type {Promise<void> | null} */
  let overtaking = null;
  const tx = k.store.tx.bind(k.store);
  k.store.tx = (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => {
    if (reminded || k.agent.target !== k.trip) return tx(names, mode, fn);
    reminded = true;
    return k.agent.remind([{ watch: 'w-1', text: 'Leave for the airport now.' }]).then(() => {
      overtaking = k.agent.open(other); // the user moved on before the first open was read
      return tx(names, mode, fn);
    });
  };
  await k.agent.open(k.trip);
  await overtaking;
  assert.equal(k.agent.scope, other);
  const [r] = await k.events(['reminder']);
  assert.deepEqual(told.map((e) => [e.scope, e.seq, e.data.text]), [[k.trip, r.seq, 'Leave for the airport now.']]);
  // Its seq is above Kyoto's last, so only the scope keeps it out of Kyoto's transcript and so out of what Shiori is given there.
  assert.ok(!JSON.stringify(k.agent.transcript.messages).includes('Leave for the airport now.'), "the left trip's reminder is not in Kyoto's transcript");
  k.agent.send('Hello');
  await idleAtOnce(k);
  assert.ok(!JSON.stringify(k.requests[0].messages).includes('Leave for the airport now.'), "nor in Kyoto's first request");
});

/**
 * A reminder written while the trip that is open is being opened again, right after the reading listed its log: the reading lacks it, as a
 * long line in the log (over 2,000 characters, kept as a blob) is read from its blob after the write is queued. failRead: the open's first
 * read of a stored text fails, so the open fails. @param {any} k @param {{ failRead?: boolean }} [o] @returns {Promise<{ reminding: () => Promise<void> | null }>}
 */
async function remindWhileReopening(k, { failRead = false } = {}) {
  await record(k.store, k.trip, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'Please remember this. '.repeat(120)]] });
  /** @type {Promise<void> | null} */
  let reminding = null;
  let failed = false;
  const tx = k.store.tx.bind(k.store);
  k.store.tx = (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any} */ fn) => tx(names, mode, (/** @type {any} */ t) => fn(new Proxy(t, {
    get(o, key) {
      const v = o[key];
      if (key === 'getBlob' && failRead && reminding && !failed && mode === 'readonly') {
        failed = true; // once: the turn after reads again
        return async () => { throw new Error('the read failed'); };
      }
      if (key !== 'listEvents') return typeof v === 'function' ? v.bind(o) : v;
      return async (/** @type {string} */ scope, /** @type {any} */ q = {}) => {
        const out = await o.listEvents(scope, q);
        if (!reminding && scope === k.trip && q.types?.includes('msg.user')) reminding = k.agent.remind([{ watch: 'w-1', text: 'Leave for the airport now.' }]);
        return out;
      };
    },
  })));
  return { reminding: () => reminding };
}

test("a reminder written while the trip that is open is being opened again is in what Shiori knows once, though the reading was made before it was written (a long line in the log is read from its blob, after the write is queued)", async () => {
  const k = await agentKit([[say('Hi.')]]);
  /** @type {any[]} */
  const told = [];
  k.agent.on('event', (/** @type {any} */ e) => { if (e.type === 'reminder') told.push(e); });
  const { reminding } = await remindWhileReopening(k);
  await k.agent.open(k.trip);
  await reminding();
  assert.ok(reminding(), 'written in the opening window, after the log was listed');
  k.agent.send('Hello');
  await idleAtOnce(k);
  assert.equal(JSON.stringify(k.requests[0].messages).split('Leave for the airport now.').length, 2, 'Shiori is given it once');
  assert.equal((await k.events(['reminder'])).length, 1, 'stored once');
  assert.deepEqual(told.map((e) => e.data.text), ['Leave for the airport now.'], 'told to the screens once');
});

test("a reminder written while the trip that is open is being opened again is in the transcript that stays open when that open fails: #write applies it there, as the splice never comes", async () => {
  const k = await agentKit([[say('Hi.')]]);
  /** @type {any[]} */
  const told = [];
  k.agent.on('event', (/** @type {any} */ e) => { if (e.type === 'reminder') told.push(e); });
  const { reminding } = await remindWhileReopening(k, { failRead: true });
  await assert.rejects(k.agent.open(k.trip), /the read failed/);
  await reminding();
  assert.ok(reminding(), 'written in the opening window, after the log was listed');
  assert.equal(JSON.stringify(k.agent.transcript.messages).split('Leave for the airport now.').length, 2, 'in the transcript still open, once');
  k.agent.send('Hello');
  await idleAtOnce(k);
  assert.equal(JSON.stringify(k.requests[0].messages).split('Leave for the airport now.').length, 2, 'Shiori is given it once');
  assert.equal((await k.events(['reminder'])).length, 1, 'stored once');
  assert.deepEqual(told.map((e) => e.data.text), ['Leave for the airport now.'], 'told to the screens once');
});

test("one reminder, one time: Kokoro's watch_set result and Koe's view name it in the same words, its weekday and zone said, whatever the phone's zone (real models: Koe took it back from its own view, item 6)", async () => {
  const set = { name: 'watch_set', input: { when: { type: 'time', at: '2026-11-27T18:00:00-08:00' }, fallback: 'Pack the chargers.' } };
  const k = await liveAgent([{ rules: [{ match: 'the user wrote', times: 1, reply: { toolCalls: [set, sleep] } }, { match: '.', reply: { toolCalls: [sleep] } }] }], {
    koe: { type: { rules: [{ match: '.', reply: { toolCalls: [{ name: 'speak', input: { text: 'Okay.' } }, sleep] } }] } },
    agent: { timeZone: () => 'Europe/Berlin' }, // the phone is at home; the trip, and its reminder, are in California
  });
  // As the app wires it (main.js): Koe's view names the open conversation's next reminder.
  k.agent.next = () => k.live.next(k.agent.scope);
  k.agent.send('Remind me at six to pack the chargers.');
  await k.settle();
  const result = (await k.events(['tool.result'])).find((e) => e.data.name === 'watch_set');
  assert.match(result?.data.content, /^Set w-\S+: at Fri 2026-11-27 18:00 \(GMT-8\)\./);
  k.agent.send('When is it again?');
  await k.settle();
  assert.match(k.sent['model-koe'].at(-1).tail, /\nnext reminder at a set time \(watch_list has those that wait for a place or a move\): Fri 2026-11-27 18:00 \(GMT-8\) Pack the chargers\.\n/);
  assert.match((await k.live.listWatches(k.trip)), /\tat Fri 2026-11-27 18:00 \(GMT-8\)\t/);
  assert.equal(await k.live.next('another conversation'), null, "this one's reminder is no other's, and none is said to be none");
  // While a trip is simulated live mode can't say what waits, and Koe is not told "none".
  const giveBack = await k.live.simulate({ clock: new ManualClock(at('11:00')), timeZone: () => LA, trip: k.trip });
  k.agent.send('And now?');
  await k.settle();
  assert.match(k.sent['model-koe'].at(-1).tail, /\nnext reminder at a set time \(watch_list has those that wait for a place or a move\): not known now; ask Kokoro\n/);
  await giveBack();
});

test("a prepared item's end is annai's own line: its card in the screens' words, said with voice on, no model request, and Shiori reads it as annai's own line, not \"you couldn't be reached\", with \"don't say it again unless they ask\" (plan ahead, part 2, §3.4)", async () => {
  const k = await liveAgent([[say('Hi.')]], { voice: { mode: 'on' } });
  await k.voice.unlock();
  const CLIFF = off(NEPENTHE, 0, -40_000);
  await k.ws.write(k.trip, '/plan/lunch.json', { id: 'lunch', title: 'Lunch at Cliffside Diner', fixed: true, start: { at: iso('12:00'), tz: LA }, end: { at: iso('13:00'), tz: LA }, place: { name: 'Cliffside Diner', ...CLIFF }, piece: 'The chowder is the thing here.' }, { author: 'user' });
  await k.live.setLive(true);
  await k.settle();
  await k.to(at('11:57')); // its "Leave soon" came at 11:30, with no position: she was woken for that
  const before = k.requests.length;
  for (let t = at('11:58'); t <= at('13:02'); t += 60_000) {
    await k.to(t);
    k.sensors.fix({ ...CLIFF, accuracy: 8, speed: 0 });
    await k.settle();
  }
  assert.equal(k.requests.length, before, `no model request for the piece or the end: ${k.requests.slice(before).map((/** @type {any} */ r) => /woke for: .*/.exec(String(r.tail))?.[0]).join(' / ')}`);
  const line = 'Lunch at Cliffside Diner: its planned time is over. Nothing more is on the itinerary.';
  assert.deepEqual(k.notices.filter((/** @type {any} */ n) => n.title === 'Reminder').map((/** @type {any} */ n) => n.body), [line]);
  await until(() => k.said.join(' ').includes(line)); // the voice says it sentence by sentence
  const entries = (await k.events(['reminder'])).map((e) => [e.data.watch, e.data.plan?.event ?? null, e.data.aloud ?? false]);
  assert.deepEqual(entries, [['plan:lunch:arrived', null, true], ['plan:lunch:ended', 'ended', true]]);
  const t = await Transcript.load(k.store, k.trip);
  assert.ok(untimed(JSON.stringify(t.messages)).includes(`[annai] Shown and said aloud by annai itself, since it is annai's own line at the end of a plan item: \\"Lunch at Cliffside Diner: its planned time is over. Nothing more is on the plan.\\" The user has it: don't say it again unless they ask.`), JSON.stringify(t.messages));
});

test("quiet hours, an item's end beside her own watch in one look: annai's line and the watch's reminder at once, with no request; as quiet hours end she is woken for the watch alone, with no end's words, and told annai already showed its reminder, so she doesn't say the tea again (plan ahead, part 2, §3.4; it woke her with the end's words: fix round 2's re-review)", async () => {
  const k = await liveAgent([{ rules: [{ match: '.', reply: { toolCalls: [sleep] } }] }]);
  const CLIFF = off(NEPENTHE, 0, -40_000);
  // The lunch and her watch both at 12:59:59, a second before quiet hours end at 13:00: the held wake waits a second of real time (admit's floor).
  await updateAppSettings(k.ws, { shiori: { budgets: { quietHours: { from: '12:30', to: '13:00' } } } });
  await k.ws.write(k.trip, '/plan/lunch.json', { id: 'lunch', title: 'Lunch at Cliffside Diner', fixed: true, start: { at: iso('12:00'), tz: LA }, end: { at: iso('12:59:59'), tz: LA }, place: { name: 'Cliffside Diner', ...CLIFF } }, { author: 'user' });
  await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('12:59:59') }, fallback: 'Tea time.' });
  await k.live.setLive(true);
  await k.settle();
  /** @type {number} */
  let before = 0;
  for (let t = at('11:58'); t <= at('12:59'); t += 60_000) {
    await k.to(t);
    k.sensors.fix({ ...CLIFF, accuracy: 8, speed: 0 });
    await k.settle();
    before = k.requests.length;
  }
  assert.ok((await k.events(['trigger.fired'])).some((e) => e.data.watch === 'plan:lunch:arrived'), 'arrived, before quiet hours');
  // The cards from now on (her "Leave soon" for the lunch came at 11:30, and her turn for it only slept, so annai showed it then).
  const shown = k.notices.length;
  const reminders = () => k.notices.slice(shown).filter((/** @type {any} */ n) => n.title === 'Reminder').map((/** @type {any} */ n) => n.body);
  await k.to(at('12:59:59'));
  assert.deepEqual(reminders(), ['Lunch at Cliffside Diner: its planned time is over. Nothing more is on the itinerary.', 'Tea time.'], 'both lines at once');
  assert.equal(k.requests.length, before, 'nobody woken in quiet hours');
  await k.to(at('13:01'));
  await until(() => k.requests.length > before, 10_000);
  await k.settle();
  const woke = k.requests.slice(before).map((/** @type {any} */ r) => String(r.tail));
  assert.equal(woke.length, 1, woke.join('\n---\n'));
  assert.match(woke[0], /woke for: Your watch .* fired: the time came/);
  assert.doesNotMatch(woke[0], /planned time of/);
  // Its reminder was shown at 12:59:59, and the held wake says so: she doesn't say the tea again.
  assert.match(woke[0], /Its reminder: "Tea time\." \(annai has already shown the user its reminder\.\)/);
  assert.equal(reminders().length, 2, 'each said once');
});

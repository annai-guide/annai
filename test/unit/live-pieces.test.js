// Plan ahead, part 1: a piece on a plan item, said as written, on the live engine (docs/superpowers/specs/2026-11-30-plan-ahead-design.md, §4 to §6.1).
// Made-up places along a made-up coast road south of the kit's first point.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, at, iso, off, LA, MONTEREY } from './live-kit.js';
import { Live } from '../../src/core/live/live.js';
import { planWatches } from '../../src/core/live/plan-watches.js';

const KESTREL = { name: 'Kestrel Bridge', ...off(MONTEREY, 0, -10_000) };
const GULL = { name: 'Gull Point', ...off(MONTEREY, 0, -20_000) };
const DINER = { name: 'Cliffside Diner', ...off(MONTEREY, 0, -40_000) };
const PIECES = {
  kestrel: 'Coming up is Kestrel Bridge, the long white arch over the gorge. Look left as you cross.',
  gull: 'Gull Point is on your right: the rocks below are where the seals haul out.',
  diner: 'Ask for the window seats; the chowder is the thing here.',
  sunset: 'In ten minutes the sun sets behind the point.',
};
const PLAN = {
  kestrel: { title: 'Kestrel Bridge', kind: 'spot', fixed: false, start: { at: iso('09:20'), tz: LA }, place: KESTREL, piece: PIECES.kestrel },
  gull: { title: 'Gull Point', kind: 'spot', fixed: false, start: { at: iso('09:35'), tz: LA }, place: GULL, piece: PIECES.gull },
  diner: { title: 'Lunch at Cliffside Diner', fixed: true, start: { at: iso('12:00'), tz: LA }, end: { at: iso('13:00'), tz: LA }, place: DINER, piece: PIECES.diner },
  sunset: { title: 'Sunset', fixed: true, start: { at: iso('17:10'), tz: LA }, piece: PIECES.sunset },
};
/** The pieces annai was asked to say, as [watch, aloud]. @param {any} k */
const said = (k) => k.agent.reminders.map((/** @type {any} */ r) => [r.watch, Boolean(r.aloud), r.prepared?.path]);
/** The pieces made (logged as fired). @param {any} k */
const made = async (k) => (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.prepared).map((/** @type {any} */ e) => [e.data.watch, e.data.late ?? 0]);

test("online, a spot's piece is said as written on coming within 1 km, once, with aloud and no wake (no model request); live mode then holds the spot as passed", async () => {
  const k = await liveKit({ plan: PLAN });
  await k.drive(MONTEREY, off(KESTREL, 0, 2000), at('09:00'), at('09:08'));
  assert.deepEqual(said(k), []);
  assert.equal(k.live.passed(k.trip).size, 0);
  await k.drive(off(KESTREL, 0, 2000), off(KESTREL, 0, -2000), at('09:08'), at('09:12'));
  assert.deepEqual(said(k), [['plan:kestrel:near', true, '/trip/plan/kestrel.json']]);
  assert.deepEqual(k.agent.reminders[0], { watch: 'plan:kestrel:near', text: PIECES.kestrel, prepared: { path: '/trip/plan/kestrel.json', title: 'Kestrel Bridge' }, scope: k.trip, aloud: true });
  assert.equal(k.agent.wakes.length, 0, 'nobody is woken');
  const [fired] = (await k.events(['trigger.fired'])).filter((e) => e.data.watch === 'plan:kestrel:near');
  assert.equal(fired.data.prepared, true);
  assert.equal(fired.data.fallback, PIECES.kestrel);
  assert.deepEqual([...k.live.passed(k.trip)], ['/trip/plan/kestrel.json']);
  assert.equal(k.live.passed('another-trip').size, 0); // only the trip in play's plan is followed
  // Back into the circle: said once only.
  await k.drive(off(KESTREL, 0, -2000), KESTREL, at('09:12'), at('09:13'));
  assert.equal(k.agent.reminders.length, 1);
  // Its piece fired from the log after a reload: still passed, still said once.
  await k.reload();
  k.sensors.visible(true);
  await k.fix(at('09:14'), KESTREL);
  assert.deepEqual([...k.live.passed(k.trip)], ['/trip/plan/kestrel.json']);
  assert.equal(k.agent.reminders.length, 1);
  k.live.dispose();
});

test('offline, the same: said as written, no wake held; the connection coming back wakes nobody for it (plan ahead, §5)', async () => {
  const k = await liveKit({ plan: PLAN });
  await k.fix(at('09:00'), MONTEREY);
  k.sensors.online(false);
  await k.settle();
  await k.drive(off(KESTREL, 0, 2000), off(KESTREL, 0, -500), at('09:08'), at('09:10'));
  assert.deepEqual(said(k), [['plan:kestrel:near', true, '/trip/plan/kestrel.json']]);
  const [fired] = (await k.events(['trigger.fired'])).filter((e) => e.data.prepared);
  assert.equal(fired.data.offline, true);
  k.sensors.online(true);
  await k.settle();
  assert.equal(k.agent.wakes.length, 0, 'no wake was held for when the connection came back');
  k.live.dispose();
});

test("a look while the page is hidden makes no piece: a piece patched on while away is said when annai is back on screen and finds them inside its circle (plan ahead, §6.1)", async () => {
  const { kestrel, ...rest } = PLAN;
  const k = await liveKit({ plan: { ...rest, kestrel: { ...kestrel, piece: undefined } } });
  await k.fix(at('09:10'), KESTREL);
  assert.deepEqual(said(k), []);
  k.sensors.visible(false);
  await k.settle();
  // Shiori adds the piece while annai is away: the plan is read again, and looked at, with the page hidden.
  await k.ws.patch(k.trip, '/plan/kestrel.json', { piece: PIECES.kestrel }, { author: 'shiori' });
  await k.settle();
  assert.deepEqual(said(k), []);
  assert.deepEqual(await made(k), []);
  k.sensors.visible(true);
  await k.settle();
  assert.deepEqual(said(k), [], "the catch-up's first look sees where they were, not where they are");
  await k.fix(at('09:12'), KESTREL);
  assert.deepEqual(said(k), [['plan:kestrel:near', true, '/trip/plan/kestrel.json']]);
  assert.equal(k.agent.wakes.length, 0);
  k.live.dispose();
});

test("a catch-up the page leaves before its fix leaves a time piece unmade, found again at the next look; one ended by its first fix, or by its timer, makes and says it (plan ahead, §6.1)", async () => {
  const k = await liveKit({ plan: PLAN });
  await k.fix(at('17:00'), DINER);
  const before = k.agent.wakes.length; // the diner's own reminders, earlier in the day
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('17:10:30'));
  k.sensors.visible(true); // the catch-up collects the sunset's piece, and waits for a fix
  await k.settle();
  k.sensors.visible(false); // put away before the fix
  await k.settle();
  assert.deepEqual(said(k), []);
  assert.deepEqual(await made(k), [], 'unmade');
  await k.to(at('17:11'));
  k.sensors.visible(true);
  await k.settle();
  await k.fix(at('17:11:05'), DINER);
  assert.deepEqual(said(k), [['plan:sunset:start', true, '/trip/plan/sunset.json']]);
  assert.deepEqual(await made(k), [['plan:sunset:start', 0]]);
  assert.equal(k.agent.wakes.length, before, 'a catch-up that made only a piece wakes nobody');
  // The timer: no fix comes, and after 15 s the catch-up ends and says what it found.
  const t = await liveKit({ plan: PLAN, start: at('17:00') });
  t.sensors.visible(false);
  await t.settle();
  const first = t.agent.wakes.length; // the sunset's coming-up wake, made as annai starts at 17:00 (not a piece)
  await t.to(at('17:10:30'));
  t.sensors.visible(true);
  await t.settle();
  assert.deepEqual(said(t), []);
  await t.to(at('17:10:46'));
  assert.deepEqual(said(t), [['plan:sunset:start', true, '/trip/plan/sunset.json']]);
  assert.equal(t.agent.wakes.length, first);
  k.live.dispose();
  t.live.dispose();
});

test('a catch-up that begins with the page hidden (annai started out of view) makes no piece; it is said once annai is on screen', async () => {
  const k = await liveKit({ plan: PLAN, start: at('17:00') });
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('17:10:20'));
  // annai starts again out of view: its visibility says so as it starts, so the start's catch-up ends at once, hidden (the look makes no piece while the
  // page is hidden, whatever the catch-up does at its end).
  k.registry.add('test-hidden', 'sensor', { kind: 'visibility', start: (/** @type {(v: boolean) => void} */ emit) => { emit(false); } });
  await k.restart();
  assert.equal(k.live.shown, false);
  assert.deepEqual(said(k), []);
  assert.deepEqual(await made(k), []);
  k.sensors.visible(true);
  await k.settle();
  await k.fix(at('17:10:40'), DINER);
  assert.deepEqual(said(k), [['plan:sunset:start', true, '/trip/plan/sunset.json']]);
  k.live.dispose();
});

test("back on screen inside a spot's circle: its piece is said; a spot passed while away never fires, also after coming back (plan ahead, §6.1)", async () => {
  const k = await liveKit({ plan: PLAN });
  await k.drive(MONTEREY, off(KESTREL, 0, 3000), at('09:00'), at('09:07'));
  k.sensors.visible(false); // locked before Kestrel Bridge
  await k.settle();
  await k.to(at('09:20'));
  k.sensors.visible(true); // back on screen inside Gull Point's circle
  await k.settle();
  assert.deepEqual(said(k), []);
  await k.fix(at('09:20:05'), off(GULL, 0, 600));
  assert.deepEqual(said(k), [['plan:gull:near', true, '/trip/plan/gull.json']]);
  assert.equal(k.agent.wakes.length, 0);
  // Driving on, Kestrel Bridge is behind them: never said.
  await k.drive(off(GULL, 0, 600), off(GULL, 0, -5000), at('09:21'), at('09:25'));
  assert.deepEqual(said(k).map((x) => x[0]), ['plan:gull:near']);
  assert.deepEqual([...k.live.passed(k.trip)], ['/trip/plan/gull.json']);
  k.live.dispose();
});

test("a time piece a catch-up finds 2 min late or more is made, logged as fired, and not said; one under 2 min late is said (plan ahead, §6.1)", async () => {
  const late = await liveKit({ plan: PLAN, start: at('17:00') });
  late.sensors.visible(false);
  await late.settle();
  const first = late.agent.wakes.length; // the sunset's coming-up wake, made as annai starts at 17:00 (not a piece)
  await late.to(at('17:12'));
  late.sensors.visible(true);
  await late.settle();
  await late.fix(at('17:12:05'), DINER);
  assert.deepEqual(said(late), []);
  assert.deepEqual(await made(late), [['plan:sunset:start', 2]], 'made, so it never comes again');
  assert.equal(late.agent.wakes.length, first);
  await late.to(at('17:20'));
  assert.deepEqual(said(late), []);
  const soon = await liveKit({ plan: PLAN, start: at('17:00') });
  soon.sensors.visible(false);
  await soon.settle();
  await soon.to(at('17:11:50'));
  soon.sensors.visible(true);
  await soon.settle();
  await soon.fix(at('17:11:55'), DINER);
  assert.deepEqual(said(soon), [['plan:sunset:start', true, '/trip/plan/sunset.json']]);
  late.live.dispose();
  soon.live.dispose();
});

test("a catch-up tells the screens once more after its pieces are delivered, when their entries are written: the Itinerary reads the heard set on that signal (plan ahead, §6.1, §7.1)", async () => {
  const k = await liveKit({ plan: PLAN, start: at('17:00') });
  /** What each tell found: its level, and the pieces delivered by then (the fake agent's remind has returned, as the real one's does once the entry is written). @type {[string, number][]} */
  const tells = [];
  let delivered = 0;
  const remind = k.agent.remind;
  k.agent.remind = async (/** @type {any[]} */ ...a) => {
    await remind.apply(k.agent, /** @type {[any, any, any]} */ (a));
    delivered = k.agent.reminders.length;
  };
  k.live.onReminders((level) => tells.push([level, delivered]));
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('17:10:30'));
  k.sensors.visible(true);
  await k.settle();
  await k.fix(at('17:10:40'), DINER);
  assert.deepEqual(said(k), [['plan:sunset:start', true, '/trip/plan/sunset.json']]);
  const urgent = tells.filter(([level]) => level === 'urgent');
  assert.ok(urgent.length >= 1);
  assert.equal(urgent.at(-1)?.[1], 1, 'told after the piece was delivered, not only before');
  k.live.dispose();
});

test("a cold start: tripsRead settles once the plan is loaded and the log's firings are recalled, so a screen that waits for it (home's card, the conversation's Next line, the Itinerary's piece lines) reads a spot passed before the restart, with no tell (plan ahead, §3, f2-src-ui C1)", async () => {
  const k = await liveKit({ plan: PLAN });
  await k.drive(MONTEREY, off(KESTREL, 0, -2000), at('09:00'), at('09:12'));
  assert.deepEqual([...k.live.passed(k.trip)], ['/trip/plan/kestrel.json']);
  k.sensors.visible(false);
  await k.settle();
  k.live.dispose();
  // The page starts again: a screen draws before live mode has read anything (start is not awaited at boot), and waits for tripsRead before it reads passed().
  const next = new Live({ store: k.store, ws: k.ws, registry: k.registry, agent: k.agent, clock: k.clock, keep: k.keep, timeZone: () => LA });
  assert.equal(next.passed(k.trip).size, 0, 'nothing is known before the start has read the plan');
  const read = next.tripsRead.then(() => [...next.passed(k.trip)]);
  await next.start();
  await next.settled();
  assert.deepEqual(await read, ['/trip/plan/kestrel.json'], 'read as tripsRead settles: the spot passed already');
  next.dispose();
});

test("a time piece found late by any look, not only a catch-up's, is made and logged and not said: one patched onto an item that began 2 h 50 min ago; one under 2 min late is said (plan ahead, §6.1)", async () => {
  const { sunset, ...rest } = PLAN;
  const bare = { ...rest, sunset: { ...sunset, piece: undefined } };
  const late = await liveKit({ plan: bare, start: at('17:00') });
  await late.to(at('20:00'));
  await late.ws.patch(late.trip, '/plan/sunset.json', { piece: PIECES.sunset }, { author: 'shiori' });
  await late.settle();
  assert.deepEqual(said(late), []);
  assert.deepEqual(await made(late), [['plan:sunset:start', 170]], 'made, so it never comes again');
  await late.to(at('20:05'));
  assert.deepEqual(said(late), []);
  const soon = await liveKit({ plan: bare, start: at('17:00') });
  await soon.to(at('17:10:30'));
  await soon.ws.patch(soon.trip, '/plan/sunset.json', { piece: PIECES.sunset }, { author: 'shiori' });
  await soon.settle();
  assert.deepEqual(said(soon), [['plan:sunset:start', true, '/trip/plan/sunset.json']]);
  assert.deepEqual(await made(soon), [['plan:sunset:start', 0]]);
  late.live.dispose();
  soon.live.dispose();
});

test("with GPS off a time piece is still said at its start (it needs no fix) and wakes nobody; a spot's circle needs a fix and never fires (plan ahead, §6.1)", async () => {
  const k = await liveKit({ plan: PLAN, live: false, start: at('09:00') });
  // Inside Kestrel Bridge's window (09:20, and three hours either side) with no fix: nothing is said, and no spot is passed.
  await k.to(at('09:25'));
  assert.deepEqual(said(k), []);
  assert.deepEqual([...k.live.passed(k.trip)], [], 'no spot is passed without a fix');
  assert.deepEqual((await k.events(['trigger.fired'])).filter((e) => e.data.watch === 'plan:kestrel:near'), []);
  await k.to(at('17:09'));
  const before = k.agent.wakes.length; // the sunset's coming-up wake, which is not a piece
  await k.to(at('17:10:05'));
  assert.deepEqual(said(k), [['plan:sunset:start', true, '/trip/plan/sunset.json']]);
  assert.equal(k.agent.wakes.length, before, 'the piece wakes nobody');
  assert.equal(k.live.on, false);
  k.live.dispose();
});

test("a stop's piece rides on its arrival: said as written in place of \"place: title\", and the arrival still stops its running late (plan ahead, §4)", async () => {
  const k = await liveKit({ plan: PLAN });
  await k.to(at('11:49'));
  const before = k.agent.wakes.length; // its leave reminder, with no position: half an hour before
  await k.stay(DINER, at('11:50'), at('11:53'));
  assert.deepEqual(said(k), [['plan:diner:arrived', true, '/trip/plan/diner.json']]);
  assert.equal(k.agent.reminders[0].text, PIECES.diner);
  assert.equal(k.agent.wakes.length, before, 'the arrival wakes nobody: the piece is what she prepared to say there');
  // Driven 5 km off at 12:10: no "running late", since they arrived.
  await k.drive(DINER, off(DINER, 0, -5000), at('12:05'), at('12:10'));
  assert.ok(!(await k.events(['trigger.fired'])).some((e) => e.data.watch === 'plan:diner:late'));
  assert.equal(k.agent.wakes.length, before);
  k.live.dispose();
});

test("a piece is never mirrored to the push relay: its watches are no reminders there, and a fixed item's coming-up beside its piece is still there (plan ahead, §5)", async () => {
  const k = await liveKit({ plan: PLAN, live: false });
  const list = await k.live.reminders();
  assert.deepEqual(list?.map((r) => r.watch), ['plan:diner:leave', 'plan:sunset:coming-up']);
  k.live.dispose();
});

test("the item's details ask live mode, by the item's own watch, whether its piece is spent: a spot's circle, an arrival for the place it was made at, a time; never another trip's (it said \"annai says it by itself\" after it had)", async () => {
  const k = await liveKit({ plan: PLAN });
  /** The item's own watch, as its details make it. @param {keyof typeof PLAN} name @param {Record<string, any>} [o] */
  const own = (name, o = {}) => /** @type {any} */ (planWatches([{ path: `/plan/${name}.json`, item: { id: name, ...PLAN[name], ...o } }], new Map(), { fallbackTz: LA }).find((w) => w.prepared));
  const asked = () => /** @type {const} */ (['kestrel', 'diner', 'sunset']).map((n) => k.live.spent(k.trip, own(n)));
  assert.deepEqual(asked(), [false, false, false]);
  await k.drive(MONTEREY, off(KESTREL, 0, -2000), at('09:00'), at('09:12'));
  assert.deepEqual(asked(), [true, false, false]);
  await k.stay(DINER, at('11:50'), at('11:53'));
  assert.deepEqual(asked(), [true, true, false]);
  // Moved to another place since, it is said there.
  assert.equal(k.live.spent(k.trip, own('diner', { place: GULL })), false);
  await k.to(at('17:10:05'));
  assert.deepEqual(asked(), [true, true, true]);
  assert.equal(k.live.spent('another-trip', own('sunset')), false); // firings are each trip's own
  k.live.dispose();
});

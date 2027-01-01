import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { standInPage } from './page-kit.js';
import { liveKit, at, iso, off, LA, BIXBY, NEPENTHE, RIVER_INN, MONTEREY } from './live-kit.js';
import { createTrip } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { StorageFullError } from '../../src/core/errors.js';
import { loadLinks } from '../../src/core/links.js';
import { ManualClock } from '../../src/core/live/clock.js';

// Driving, the Next line and the Itinerary say the plan as it is now (W2, 2026-12-25): a change made by voice reaches them where they are, a tap on a card goes to
// the conversation the card is in, and a change nobody could make on a full phone says so. Whole screens on the stand-in page, over a real live mode.

standInPage('#/drive');
Object.defineProperty(globalThis, 'window', { value: { CloseWatcher: class {} }, configurable: true }); // a question's Back (ask.js)
const { renderDrive } = await import('../../src/ui/screens/drive.js');
const { renderPlan } = await import('../../src/ui/screens/plan.js');
const { renderFile } = await import('../../src/ui/screens/file.js');
const { renderItem } = await import('../../src/ui/screens/item.js');
const { renderBooking } = await import('../../src/ui/screens/booking.js');
const { nextLine } = await import('../../src/ui/screens/talk.js');

/** @param {string} from @param {string | null} to @param {Record<string, any>} [o] */
const item = (from, to, o = {}) => ({ title: 'Stop', fixed: false, start: { at: iso(from), tz: LA }, ...(to ? { end: { at: iso(to), tz: LA } } : {}), ...o });
const DINER = { name: 'Cliffside Diner', ...NEPENTHE };
const GRILL = { name: 'Harbor Grill', ...RIVER_INN };
const LUNCH = item('12:00', '13:00', { title: 'Lunch', fixed: true, place: DINER });

/** Waits for a condition, or says it never came. @param {() => boolean} ok @param {string} what */
async function until(ok, what) {
  for (let i = 0; i < 300 && !ok(); i++) await new Promise((done) => setTimeout(done, 10));
  assert.ok(ok(), what);
}

/** The trip of the live kit with this plan, and a screen's context over it; what Shiori is sent and what the notices say, kept. @param {Parameters<typeof liveKit>[0]} [o] */
async function kit(o) {
  const k = await liveKit(o);
  await loadLinks({ ws: k.ws, fetch: async () => new Response(await readFile(new URL('../../catalog/links.json', import.meta.url))) }); // the maps apps' links, as a page online has them
  /** @type {any[]} */
  const said = [];
  /** @type {any[]} */
  const sent = [];
  const agent = {
    target: /** @type {string | null} */ (k.trip), trip: k.trip, sessionOpen: false, opening: Promise.resolve(), on: () => () => {}, idle: async () => {},
    open: async (/** @type {string | null} */ id) => { agent.target = id; }, send: (/** @type {string} */ text, /** @type {any} */ x) => { sent.push([agent.target, text, x]); },
  };
  const scope = await k.store.tx(['scopes'], 'readonly', (t) => t.getScope(k.trip));
  /** @type {any} */
  const ctx = {
    ws: k.ws, store: k.store, live: k.live, registry: k.registry, agent, plugins: null, llm: null, pack: null, ahead: null, dock: { setLarge: (/** @type {boolean} */ v) => said.push(['dock', v]) },
    notices: { toast: (/** @type {string} */ x) => said.push(['toast', x]), card: (/** @type {any} */ c) => { said.push(['card', c.title]); return () => {}; } },
    tripScope: scope, moved: false, entry: 'e', go: (/** @type {string} */ h) => said.push(['go', h]), render: async () => { said.push(['render']); },
  };
  return { ...k, ctx, agent, said, sent };
}
/** What the road ahead lists, by name, and where Directions go. @param {any} screen */
const road = (screen) => ({
  stops: screen.querySelector('.route-strip').querySelectorAll('.name').map((/** @type {any} */ n) => n.textContent),
  to: screen.querySelector('.maps-card').querySelector('strong')?.textContent ?? null,
  links: screen.querySelector('.maps-card').querySelectorAll('a').map((/** @type {any} */ a) => a.href ?? a.getAttribute('href')),
});

test('Driving follows a change of the plan where it is: the stops, Directions and "How long?" are the new place at once, with no other screen opened (it kept the plan it opened with, and Directions led to the place they had left)', async () => {
  const k = await kit({ plan: { lunch: LUNCH } });
  const screen = await renderDrive(k.ctx);
  const leads = (/** @type {{ lat: number, lng: number }} */ p) => road(screen).links.length > 0 && road(screen).links.every((/** @type {string} */ x) => decodeURIComponent(x).includes(`${p.lat},${p.lng}`));
  assert.deepEqual([road(screen).stops, road(screen).to, leads(DINER)], [['Cliffside Diner'], 'Directions to Cliffside Diner', true]);
  // "Let's take the other lunch place", said on the road: Shiori writes the item, whatever screen is up.
  await k.ws.patch(k.trip, '/plan/lunch.json', { place: GRILL }, { author: 'shiori' });
  await until(() => road(screen).stops[0] === 'Harbor Grill', `the new place on the strip: ${JSON.stringify(road(screen))}`);
  assert.deepEqual([road(screen).to, leads(GRILL)], ['Directions to Harbor Grill', true]);
  await screen.querySelector('.quick-ask').querySelectorAll('button').at(-1).tap();
  assert.match(String(k.sent[0]?.[1]), /Harbor Grill/);
  // A stop she takes off, one she adds, and a booking's: each as it is written.
  await k.ws.delete(k.trip, '/plan/lunch.json', { author: 'shiori' });
  await until(() => road(screen).stops.length === 0, `nothing left: ${JSON.stringify(road(screen))}`);
  await k.ws.write(k.trip, '/bookings/tour.json', { id: 'tour', kind: 'event', status: 'confirmed', source: '/files/t.pdf', title: 'Lighthouse tour', start: { at: iso('15:00'), tz: LA }, place: { name: 'Old Lighthouse', ...BIXBY } }, { author: 'shiori' });
  await until(() => road(screen).stops[0] === 'Old Lighthouse', `a booking's: ${JSON.stringify(road(screen))}`);
  k.live.dispose();
});

test('the Next line follows a plan made or changed in the conversation it sits on: none at first, then the first item she plans, then its new time, then nothing', async () => {
  const k = await kit();
  const line = /** @type {any} */ (await nextLine(k.ctx, k.trip));
  assert.equal(line.hidden, true, 'nothing planned: no line');
  await k.ws.write(k.trip, '/plan/lunch.json', { id: 'lunch', ...LUNCH }, { author: 'shiori' });
  await until(() => line.textContent === 'Next: 12:00 Lunch' && !line.hidden, `the first item planned: ${line.textContent}`);
  await k.ws.patch(k.trip, '/plan/lunch.json', { start: { at: iso('14:00') }, end: { at: iso('15:00') } }, { author: 'shiori' });
  await until(() => line.textContent === 'Next: 14:00 Lunch', `its new time: ${line.textContent}`);
  // Read again and the words the same: the link stays, or a tap on it could be lost.
  const link = line.childNodes[0];
  await k.ws.patch(k.trip, '/plan/lunch.json', { notes: 'x' }, { author: 'shiori' });
  await k.settle();
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(line.childNodes[0], link);
  await k.ws.delete(k.trip, '/plan/lunch.json', { author: 'shiori' });
  await until(() => line.style.visibility === 'hidden', 'nothing planned any more: the line says nothing, its place kept');
  assert.equal(line.hidden, false);
  k.live.dispose();
});

/** A workspace for the screens whose read of `path` (or list of `dir`) is refused while `failing()` says so; live mode reads through the real one. */
function refusing(/** @type {any} */ ws, /** @type {string} */ path, /** @type {() => boolean} */ failing, /** @type {() => Error} */ error = () => new DOMException('Connection to Indexed Database server lost', 'UnknownError')) {
  const broken = () => Promise.reject(error());
  return new Proxy(ws, {
    get: (t, p) => {
      if (p === 'readJSON' || p === 'list') return (/** @type {string} */ scope, /** @type {string} */ x) => (failing() && x === path ? broken() : t[p](scope, x));
      return typeof t[p] === 'function' ? t[p].bind(t) : t[p];
    },
  });
}
/** A minute on live mode's clock: the screens draw again, and read again while a read is owed. @param {Awaited<ReturnType<typeof kit>>} k */
const minute = async (k) => {
  await k.to(k.clock.now() + 61_000);
  await new Promise((done) => setTimeout(done, 100));
};
const SEA = { name: 'Sea Table', ...BIXBY };

test("a plan file, or a folder of them, that can't be read as it is read again takes nothing off Driving or the Next line: they keep what they show (Driving dropped the stop and led to the one after it), and read again each minute until they can, with nothing written meanwhile (they waited for the next change)", async () => {
  for (const what of ['/plan/lunch.json', '/plan/']) {
    const k = await kit({ plan: { lunch: LUNCH, tea: item('15:00', '16:00', { title: 'Tea', place: GRILL }) } });
    let failing = false;
    k.ctx.ws = refusing(k.ws, what, () => failing);
    const screen = await renderDrive(k.ctx);
    const line = /** @type {any} */ (await nextLine(k.ctx, k.trip));
    const shows = () => [road(screen).stops, road(screen).to, line.textContent];
    const was = [['Cliffside Diner', 'Harbor Grill'], 'Directions to Cliffside Diner', 'Next: 12:00 Lunch'];
    assert.deepEqual(shows(), was, what);
    failing = true;
    await k.ws.patch(k.trip, '/plan/lunch.json', { title: 'Late lunch', place: SEA }, { author: 'shiori' });
    await k.settle();
    await new Promise((done) => setTimeout(done, 100));
    assert.deepEqual(shows(), was, what);
    await minute(k);
    assert.deepEqual(shows(), was, `${what}: still unreadable`);
    failing = false;
    await minute(k);
    assert.deepEqual(shows(), [['Sea Table', 'Harbor Grill'], 'Directions to Sea Table', 'Next: 12:00 Late lunch'], what);
    k.live.dispose();
  }
});

test("a booking that can't be read at all holds nothing up, and one that reads after all is shown at the next minute (one missing record stopped Driving and the Next line following any change)", async () => {
  const tour = { id: 'tour', kind: 'event', status: 'confirmed', source: '/files/t.pdf', title: 'Lighthouse tour', start: { at: iso('17:00'), tz: LA }, place: { name: 'Old Lighthouse', ...BIXBY } };
  for (const comesBack of [false, true]) {
    const k = await kit({ plan: { lunch: LUNCH }, bookings: { tour } });
    let failing = true;
    k.ctx.ws = refusing(k.ws, '/bookings/tour.json', () => failing);
    const screen = await renderDrive(k.ctx);
    const line = /** @type {any} */ (await nextLine(k.ctx, k.trip));
    assert.deepEqual([road(screen).stops, line.textContent], [['Cliffside Diner'], 'Next: 12:00 Lunch']);
    if (comesBack) {
      failing = false;
      await minute(k);
      assert.deepEqual(road(screen).stops, ['Cliffside Diner', 'Old Lighthouse']);
    } else {
      await k.ws.patch(k.trip, '/plan/lunch.json', { title: 'Late lunch', place: GRILL }, { author: 'shiori' });
      await until(() => line.textContent === 'Next: 12:00 Late lunch' && road(screen).stops[0] === 'Harbor Grill', `the change reaches both: ${line.textContent}, ${JSON.stringify(road(screen))}`);
    }
    k.live.dispose();
  }
});

test('with no position, GPS denied, a place said or GPS off, Driving and the Next line pass a stop a second past its minute, as the clock does (Driving kept Directions to the lunch at 14:00, with GPS off too)', async () => {
  for (const [gps, said] of /** @type {const} */ ([['denied', false], ['denied', true], ['off', false]])) {
    const k = await kit({ plan: { lunch: LUNCH, tea: item('15:00', '16:00', { title: 'Tea', place: GRILL }) }, live: gps !== 'off' });
    if (gps === 'denied') k.sensors.error('denied');
    await k.settle();
    if (said) {
      await k.live.place({ name: 'Bixby', ...BIXBY });
      await k.settle();
    }
    const screen = await renderDrive(k.ctx);
    const line = /** @type {any} */ (await nextLine(k.ctx, k.trip));
    assert.deepEqual(road(screen).stops, ['Cliffside Diner', 'Harbor Grill'], `${gps}, said: ${said}`);
    await k.to(at('13:00') + 1000);
    assert.deepEqual([road(screen).stops, road(screen).to, line.textContent], [['Harbor Grill'], 'Directions to Harbor Grill', 'Next: 15:00 Tea'], `${gps}, said: ${said}`);
    k.live.dispose();
  }
});

test("the screens keep their minute only while there is something to move on to, and only while they are on the page", async () => {
  // The screens' timers alone, on a clock of their own: live mode's are its own business.
  const screens = async (/** @type {Parameters<typeof kit>[0]} */ o = {}) => {
    const k = await kit(o);
    const clock = new ManualClock(k.clock.now());
    k.ctx.live = new Proxy(k.live, { get: (t, p) => (p === 'clock' ? clock : typeof (/** @type {any} */ (t))[p] === 'function' ? (/** @type {any} */ (t))[p].bind(t) : (/** @type {any} */ (t))[p]) });
    const screen = await renderDrive(k.ctx);
    const line = /** @type {any} */ (await nextLine(k.ctx, k.trip));
    return { k, clock, nodes: [screen.querySelector('.route-strip'), line] };
  };
  const none = await screens();
  assert.equal(none.clock.pending, 0, 'nothing planned: no timer of either');
  const one = await screens({ plan: { lunch: LUNCH } });
  assert.equal(one.clock.pending, 2);
  await one.k.ws.patch(one.k.trip, '/plan/lunch.json', { title: 'Late lunch' }, { author: 'shiori' });
  await one.k.settle();
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(one.clock.pending, 2, 'one timer a screen, however often the plan changes');
  for (const node of one.nodes) Object.defineProperty(node, 'isConnected', { get: () => false, configurable: true });
  await one.clock.advanceTo(one.clock.now() + 61_000);
  assert.equal(one.clock.pending, 0, 'left: both stop');
  none.k.live.dispose();
  one.k.live.dispose();
});

test('a minute or a calm look takes no button from under a finger: "Where are you?" and "Turn GPS on" stay the same buttons, and a fix\'s look draws nothing', async () => {
  const k = await kit({ plan: { lunch: LUNCH, tea: item('15:00', '16:00', { title: 'Tea', place: GRILL }) } });
  k.sensors.error('denied');
  await k.settle();
  /** @type {((level: string) => void)[]} */
  const heard = [];
  const on = k.live.onReminders.bind(k.live);
  k.live.onReminders = (/** @type {any} */ fn) => { heard.push(fn); return on(fn); };
  const screen = await renderDrive(k.ctx);
  const places = () => screen.querySelectorAll('button').filter((/** @type {any} */ b) => b.textContent === 'Harbor Grill');
  const [offered] = places();
  await minute(k);
  assert.equal(places()[0], offered);
  const you = screen.querySelector('.you');
  for (const fn of heard) fn('calm');
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(screen.querySelector('.you'), you);
  // A place corrected under the same name is another button: the old one would send the old point.
  await k.ws.patch(k.trip, '/plan/tea.json', { place: { ...GRILL, lat: GRILL.lat + 0.01 } }, { author: 'shiori' });
  await k.settle();
  await new Promise((done) => setTimeout(done, 100));
  assert.notEqual(places()[0], offered);
  assert.equal(places().length, 1);
  k.live.dispose();
  const l = await kit({ plan: { lunch: LUNCH }, live: false });
  const off = await renderDrive(l.ctx);
  const on_ = () => off.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Turn GPS on');
  const button = on_();
  assert.ok(button);
  await minute(l);
  assert.equal(on_(), button);
  l.live.dispose();
});

test("a choice tapped on Driving's card goes to the conversation the card is in: opened first when another is open, a live session there or not (it went into the chat that was open, a stray \"Tempura\")", async () => {
  for (const sessionOpen of [false, true]) {
    const k = await kit({ plan: { lunch: LUNCH } });
    await record(k.store, k.trip, { type: 'out.show', actor: 'shiori', data: { id: 'c1', half: 'kokoro', card: { title: 'Lunch near the pier', choice: ['Soba', 'Tempura'] } } });
    k.agent.target = await createTrip(k.ws, { title: 'A quick chat' });
    k.agent.sessionOpen = sessionOpen;
    const screen = await renderDrive(k.ctx);
    const tempura = screen.querySelector('.drive-latest').querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Tempura');
    await /** @type {any} */ (tempura).tap();
    await until(() => k.sent.length > 0, 'the choice is sent');
    assert.deepEqual(k.sent, [[k.trip, 'Tempura', { chose: true }]], `a live session open: ${sessionOpen}`);
    k.live.dispose();
  }
  // One that can't be opened sends nothing, and says so.
  const k = await kit({ plan: { lunch: LUNCH } });
  await record(k.store, k.trip, { type: 'out.show', actor: 'shiori', data: { id: 'c1', half: 'kokoro', card: { title: 'Lunch near the pier', choice: ['Soba'] } } });
  k.agent.target = await createTrip(k.ws, { title: 'A quick chat' });
  k.agent.open = async () => { throw new Error('no'); };
  const screen = await renderDrive(k.ctx);
  await screen.querySelector('.drive-latest').querySelectorAll('button')[0].tap();
  await until(() => k.said.some((x) => x[0] === 'card'), 'a card says so');
  assert.deepEqual([k.sent, k.said.filter((x) => x[0] === 'card')], [[], [['card', "Shiori wasn't asked"]]]);
  k.live.dispose();
});

test('"Where are you?" offers the places of today first, then of the days nearest to it, eight at most: a booked hotel they are staying at is one, a spot is none (it offered the first eight by file name)', async () => {
  /** @type {Record<string, any>} */
  const plan = {};
  // Ten places of tomorrow, whose files sort before today's.
  for (let n = 0; n < 10; n++) plan[`a${n}`] = item(`1${n % 10}:00`, null, { title: `Later ${n}`, start: { at: iso(`1${n}:00`, '2026-11-28'), tz: LA }, place: { name: `Later ${n}`, ...off(MONTEREY, n * 500, 0) } });
  // One long past, first by the clock.
  plan.old = item('09:00', null, { title: 'Old', start: { at: iso('09:00', '2026-11-20'), tz: LA }, place: { name: 'Later past', ...MONTEREY } });
  plan.lunch = LUNCH;
  plan.walk = item('10:00', null, { title: 'Walk', place: { name: 'Beach path', ...BIXBY } });
  plan.view = item('11:00', null, { title: 'View', kind: 'spot', place: { name: 'View point', ...BIXBY } });
  const inn = { id: 'inn', kind: 'lodging', status: 'confirmed', source: '/files/i.pdf', title: 'River Inn', start: { at: iso('15:00', '2026-11-26'), tz: LA }, end: { at: iso('11:00', '2026-11-28'), tz: LA }, place: { name: 'River Inn', ...RIVER_INN } };
  const k = await kit({ plan, bookings: { inn } });
  const places = async () => {
    Object.defineProperty(k.live, 'gps', { value: 'denied', configurable: true });
    const screen = await renderDrive(k.ctx);
    return screen.querySelectorAll('button').map((/** @type {any} */ b) => b.textContent).filter((/** @type {string} */ x) => /^(Later|River|Beach|Cliffside|View)/.test(x));
  };
  const offered = await places();
  assert.deepEqual(offered.slice(0, 3).sort(), ['Beach path', 'Cliffside Diner', 'River Inn']);
  assert.deepEqual(offered.slice(3), ['Later 0', 'Later 1', 'Later 2', 'Later 3', 'Later 4']);
  k.live.dispose();
});

test('"No time yet" has no legs: what stands beside each other there does so by name alone ("≈ 12 km apart · Directions" between two wishes)', async () => {
  const k = await kit({ plan: { a: { title: 'Aquarium', fixed: false, place: { name: 'Aquarium', ...MONTEREY } }, b: { title: 'Bridge', fixed: false, place: { name: 'Bridge', ...BIXBY } }, lunch: LUNCH, tea: item('15:00', '16:00', { title: 'Tea', place: GRILL }) } });
  const screen = await renderPlan(k.ctx, { parts: ['trip', k.trip, 'plan'] });
  assert.equal(screen.querySelectorAll('.leg').length, 1, "today's stops have theirs");
  await screen.querySelectorAll('.tab').find((/** @type {any} */ b) => b.textContent.startsWith('No time yet')).tap();
  assert.match(screen.querySelector('.plan-day').textContent, /Aquarium.*Bridge/);
  assert.equal(screen.querySelectorAll('.leg').length, 0);
  k.live.dispose();
});

test("Change it's Save doesn't take away what was written since the editor opened without a word: it says who changed it, keeps the typed text, and a second Save writes it; the other version stays in History", async () => {
  const k = await kit({ plan: { lunch: LUNCH } });
  const open = () => renderFile(k.ctx, { name: 'file', parts: ['trip', k.trip, 'file'], params: { path: '/plan/lunch.json' } });
  const screen = await open();
  const area = screen.querySelector('textarea');
  const save = () => screen.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Save').tap();
  const stored = () => k.ws.readJSON(k.trip, '/plan/lunch.json');
  // Prepare this day writes the stop meanwhile.
  await k.ws.patch(k.trip, '/plan/lunch.json', { piece: 'The pie is the thing here.' }, { author: 'shiori' });
  area.value = JSON.stringify({ ...LUNCH, id: 'lunch', title: 'Late lunch' });
  await save();
  assert.equal((await stored()).piece, 'The pie is the thing here.', 'nothing was written');
  assert.match(screen.querySelector('.errors').textContent, /Shiori changed this/);
  assert.equal(area.value.includes('Late lunch'), true, 'the typed text stays');
  assert.ok(!k.said.some((x) => x[1] === 'Saved'));
  await save();
  assert.deepEqual([(await stored()).title, (await stored()).piece], ['Late lunch', undefined]);
  assert.ok(k.said.some((x) => x[1] === 'Saved'));
  const history = await k.ws.history(k.trip, '/plan/lunch.json');
  assert.ok((await Promise.all(history.map((v) => k.store.tx(['blobs'], 'readonly', (t) => t.getBlob(String(v.new)))))).some((b) => new TextDecoder().decode(/** @type {any} */ (b).data).includes('The pie is the thing')));
  // Changed once more between the two taps: said once more.
  const again = await open();
  const box = again.querySelector('textarea');
  const tap = () => again.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Save').tap();
  box.value = JSON.stringify({ ...LUNCH, id: 'lunch', title: 'Early lunch' });
  for (const notes of ['one', 'two']) {
    await k.ws.patch(k.trip, '/plan/lunch.json', { notes }, { author: 'shiori' });
    await tap();
    assert.equal((await stored()).notes, notes);
  }
  // Deleted meanwhile: said too, and the second Save brings it back.
  await k.ws.delete(k.trip, '/plan/lunch.json', { author: 'shiori' });
  await tap();
  assert.equal(await stored(), undefined);
  await tap();
  assert.equal((await stored()).title, 'Early lunch');
  // Nothing written meanwhile: one Save, as ever; a note's text, which has no format, is held to the same.
  await k.ws.write(k.trip, '/notes/a.md', 'mine', { author: 'user' });
  const note = await renderFile(k.ctx, { name: 'file', parts: ['trip', k.trip, 'file'], params: { path: '/notes/a.md' } });
  const write = async (/** @type {string} */ words) => { note.querySelector('textarea').value = words; await note.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Save').tap(); };
  await write('mine, longer');
  assert.equal(await k.ws.readText(k.trip, '/notes/a.md'), 'mine, longer');
  await write('mine, longer still'); // the same screen, saved again: what it saved itself is no change of another's
  assert.equal(await k.ws.readText(k.trip, '/notes/a.md'), 'mine, longer still');
  await k.ws.write(k.trip, '/notes/a.md', 'hers', { author: 'shiori' });
  await write('mine again');
  assert.equal(await k.ws.readText(k.trip, '/notes/a.md'), 'hers');
  k.live.dispose();
});

test("on a full phone the Itinerary's Undo, both of them, and History's Restore say that there is no room (Undo said nothing, and Restore that the version isn't stored)", async () => {
  const k = await kit({ plan: { lunch: LUNCH } });
  await record(k.store, k.trip, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'Move lunch.']] });
  await k.ws.patch(k.trip, '/plan/lunch.json', { title: 'Lunch by the sea' }, { author: 'shiori' });
  await k.ws.write(k.trip, '/plan/tea.json', { id: 'tea', ...item('15:00', '16:00', { title: 'Tea' }) }, { author: 'shiori' });
  const plan = await renderPlan(k.ctx, { parts: ['trip', k.trip, 'plan'] });
  const file = await renderFile(k.ctx, { name: 'file', parts: ['trip', k.trip, 'file'], params: { path: '/plan/lunch.json' } });
  const chip = (/** @type {string} */ words) => plan.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === words);
  const tx = k.store.tx.bind(k.store);
  k.store.tx = (stores, mode, fn) => (mode === 'readwrite' ? Promise.reject(new StorageFullError()) : tx(stores, mode, fn));
  const cards = async (/** @type {() => Promise<unknown>} */ act) => { k.said.length = 0; await act(); return k.said.filter((x) => x[0] === 'card' || x[0] === 'toast'); };
  assert.deepEqual(await cards(() => chip('Changed by Shiori · Undo').tap()), [['card', "There's no room left"]]);
  assert.deepEqual(await cards(() => file.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Restore this version').tap()), [['card', "There's no room left"]]);
  // The one she added asks first (ask.js): answered as its button does.
  const asked = chip('Added by Shiori · Undo').tap();
  const remove = () => /** @type {any} */ (globalThis).document.body.querySelectorAll('button').find((/** @type {any} */ x) => x.textContent === 'Remove');
  await until(() => Boolean(remove()), 'it asks');
  k.said.length = 0;
  await remove().tap();
  await asked;
  assert.deepEqual(k.said.filter((x) => x[0] === 'card' || x[0] === 'toast'), [['card', "There's no room left"]]);
  k.live.dispose();
});

test("a read that fails on an item's or a booking's details is said as an error, not as something deleted (the screen said it may have been deleted or renamed); a file that isn't JSON is still not there", async () => {
  const tour = { id: 'tour', kind: 'event', status: 'confirmed', source: '/files/t.pdf', title: 'Lighthouse tour', start: { at: iso('17:00'), tz: LA } };
  const k = await kit({ plan: { lunch: LUNCH }, bookings: { tour } });
  for (const [render, screen, path] of /** @type {const} */ ([[renderItem, 'item', '/plan/lunch.json'], [renderBooking, 'booking', '/bookings/tour.json']])) {
    const details = () => render(k.ctx, { parts: ['trip', k.trip, screen], params: { path } });
    k.ctx.ws = refusing(k.ws, path, () => true);
    await assert.rejects(details(), /Connection to Indexed Database server lost/, screen);
    k.ctx.ws = k.ws;
    k.ctx.ws = refusing(k.ws, path, () => true, () => new SyntaxError('Unexpected token')); // as a file that isn't JSON reads
    assert.match((await details()).querySelector('h1').textContent, screen === 'item' ? /isn't on the itinerary/ : /can't be found/);
  }
  k.live.dispose();
});

test("a cancelled flight on the screens: the Itinerary's one line for it opens its booking, whose code stays; its plan item is next, in Driving and in the saved calendar while it is there, its own screen calling it booked as any item's, and in none of them once it is deleted", async (t) => {
  const AIRPORT = { name: 'Test Airport', ...MONTEREY };
  const booking = { id: 'an124', kind: 'flight', status: 'cancelled', title: 'AN 124', start: { at: iso('10:00'), tz: LA }, place: AIRPORT, confirmation: 'QH7L2M', unsure: [] };
  const fly = item('10:00', null, { title: 'Fly to Monterey', kind: 'flight', fixed: true, place: AIRPORT, piece: 'Sit on the left.', booking: '/trip/bookings/an124.json' });
  // A hotel booked with the flight, which still stands, links the same booking.
  const inn = item('15:00', null, { title: 'Gull Inn', kind: 'lodging', fixed: true, place: { name: 'Gull Inn', ...RIVER_INN }, booking: '/trip/bookings/an124.json' });
  const k = await kit({ plan: { fly, lunch: LUNCH, inn }, bookings: { an124: booking } });
  const own = await renderItem(k.ctx, { parts: ['trip', k.trip, 'item'], params: { path: '/plan/fly.json' } });
  assert.match(own.textContent, /annai says it by itself while it is on screen, with GPS on\..*Booked: AN 124/);
  assert.doesNotMatch(own.textContent, /Cancelled/);
  const next = /** @type {any} */ (await nextLine(k.ctx, k.trip));
  assert.equal(next.textContent, 'Next: 10:00 Fly to Monterey');
  assert.deepEqual(road(await renderDrive(k.ctx)).stops, ['1 Test Airport', '2 Cliffside Diner', '3 Gull Inn']);
  await k.ws.delete(k.trip, '/plan/fly.json', { author: 'shiori' });
  await until(() => next.textContent === 'Next: 12:00 Lunch', `deleted: ${next.textContent}`);
  assert.deepEqual(road(await renderDrive(k.ctx)).stops, ['Cliffside Diner', 'Gull Inn']);
  const plan = await renderPlan(k.ctx, { parts: ['trip', k.trip, 'plan'] });
  const line = plan.querySelector('.night').querySelector('a');
  const at = (/** @type {any} */ a) => Object.fromEntries(new URLSearchParams(String(a.href ?? a.getAttribute('href')).split('?')[1]));
  assert.deepEqual([plan.querySelectorAll('.night').length, line.textContent, at(line).path], [1, 'Cancelled · AN 124', '/bookings/an124.json']);
  assert.deepEqual(plan.querySelectorAll('.what').map((/** @type {any} */ a) => a.querySelector('.name').textContent), ['Lunch', 'Gull Inn']);
  const details = await renderBooking(k.ctx, { parts: ['trip', k.trip, 'booking'], params: { path: '/bookings/an124.json' } });
  assert.match(details.textContent, /Cancelled · Flight · Fri, Nov 27.*QH7L2M/);
  assert.deepEqual(details.querySelectorAll('li').map((/** @type {any} */ li) => li.querySelector('a').textContent), ['Gull Inn · Fri, Nov 27']);
  /** @type {File[]} */
  const shared = [];
  for (const [name, value] of /** @type {const} */ ([['canShare', () => true], ['share', async (/** @type {{ files: File[] }} */ x) => { shared.push(...x.files); }]])) Object.defineProperty(navigator, name, { value, configurable: true });
  t.after(() => { for (const name of ['canShare', 'share']) delete /** @type {any} */ (navigator)[name]; });
  await plan.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Add to calendar').tap();
  assert.deepEqual((await shared[0].text()).match(/SUMMARY:.*/g)?.map((x) => x.trim()).sort(), ['SUMMARY:Gull Inn', 'SUMMARY:Lunch']);
  // On after all: the flight is next again, from its booking.
  await k.ws.patch(k.trip, '/bookings/an124.json', { status: 'unverified' }, { author: 'shiori' });
  await until(() => next.textContent === 'Next: 10:00 AN 124', `back: ${next.textContent}`);
  k.live.dispose();
});

test("the way home that still goes isn't called cancelled on its own screen: one booking holds both ways and is marked for the way out, and the way home's item calls it booked", async () => {
  const booking = { id: 'an124', kind: 'flight', status: 'cancelled', title: 'AN 124 and AN 125', start: { at: iso('10:00'), tz: LA }, confirmation: 'QH7L2M', unsure: [] };
  const back = item('17:20', null, { title: 'Fly home', kind: 'flight', fixed: true, booking: '/trip/bookings/an124.json' });
  const k = await kit({ plan: { back }, bookings: { an124: booking } });
  const own = await renderItem(k.ctx, { parts: ['trip', k.trip, 'item'], params: { path: '/plan/back.json' } });
  assert.match(own.textContent, /Booked: AN 124 and AN 125/);
  assert.doesNotMatch(own.textContent, /Cancelled/);
  k.live.dispose();
});

test("Driving doesn't size the dock: the shell does, by the address on show, so a Driving left while it was still being built leaves no big dock behind", async () => {
  const k = await kit({ plan: { lunch: LUNCH } });
  await renderDrive(k.ctx);
  assert.deepEqual(k.said.filter((x) => x[0] === 'dock'), []);
  k.live.dispose();
});

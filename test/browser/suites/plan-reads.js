import { createMemoryStore } from '../../fakes/store-memory.js';
import { Workspace } from '../../../src/core/workspace.js';
import { createTrip } from '../../../src/core/scopes.js';
import { record } from '../../../src/core/agent/log.js';
import { realClock } from '../../../src/core/live/clock.js';
import { renderPlan } from '../../../src/ui/screens/plan.js';
import { renderTrips } from '../../../src/ui/screens/trips.js';
import { renderDrive } from '../../../src/ui/screens/drive.js';
import { nextLine } from '../../../src/ui/screens/talk.js';
import { startShell } from '../../../src/ui/shell.js';
import { Registry } from '../../../src/core/registry.js';

// What the screens that read live mode's passed() (home's card, the conversation's Next line, the Itinerary's piece lines, Driving's strip) do when live
// mode's first read of the plan comes late (tripsRead), and when one of its urgent reminders is told while a screen is being drawn (plan ahead, §3, fix
// round 4); and that they follow a change of the plan (W2). In a real DOM, over the memory store, with live mode as a stand-in that tells what a test says. Made-up places along a made-up coast road.

/** 12:00 on 2027-04-02, UTC: live mode's clock. */
const NOW = Date.parse('2027-04-02T12:00:00Z');
const at = (/** @type {string} */ hhmm) => ({ at: `2027-04-02T${hhmm}:00Z`, tz: 'UTC' });
/** A spot on the coast road. @param {string} id @param {string} title @param {string} hhmm @param {number} lat */
const spot = (id, title, hhmm, lat) => ({ id, title, kind: 'spot', fixed: false, start: at(hhmm), place: { name: title, lat, lng: 98.7654 }, piece: `${title} is on your right, above the rocks.` });
/** The spots' paths, as live mode names them. */
const PATH = { kestrel: '/trip/plan/kestrel.json', gull: '/trip/plan/gull.json' };

const sleep = (/** @type {number} */ ms) => new Promise((done) => setTimeout(done, ms));

/** Waits for a condition, or says it never came. @param {() => boolean} ok @param {string} what */
async function until(ok, what) {
  const end = Date.now() + 3000;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`never: ${what}`);
    await sleep(20);
  }
}

/**
 * A happening trip with two spots (Kestrel Bridge at 12:05, Gull Point at 12:15), live mode as a stand-in, and the screens' context over them.
 * late: tripsRead stays open until `release()`; hold: the first read after live mode's `passed` has been asked ('asked'), or the first read of the log
 * ('log': the Itinerary's of the reminders), is held once it has read, until `let()`. tell(spot): the spot's piece is made and said (its entry written, passed() has it),
 * and live mode tells its listeners, urgent.
 * @param {{ late?: boolean, hold?: 'asked' | 'log' }} [o]
 */
async function kit({ late = false, hold } = {}) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  const trip = await createTrip(ws, { title: 'Test coast', start: '2027-04-01', end: '2027-04-03' });
  await ws.write(trip, '/plan/kestrel.json', spot('kestrel', 'Kestrel Bridge', '12:05', 12.2556), { author: 'shiori' });
  await ws.write(trip, '/plan/gull.json', spot('gull', 'Gull Point', '12:15', 12.1656), { author: 'shiori' });
  /** @type {Set<string>} */
  const passed = new Set();
  /** @type {Set<(level: 'calm' | 'prompt' | 'urgent') => void>} */
  const listeners = new Set();
  /** @type {() => void} */
  let release = () => {};
  const tripsRead = late ? new Promise((done) => { release = () => done(undefined); }) : Promise.resolve();
  const asked = { passed: 0 };
  const clock = { ...realClock(), now: () => NOW };
  const live = {
    play: trip, on: false, gps: 'off', activity: 'unknown', fix: null, clock, timeZone: () => 'UTC', tripsRead,
    passed: () => { asked.passed++; return new Set(passed); },
    onReminders: (/** @type {any} */ fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    onChange: () => () => {}, near: () => null,
  };
  /** @type {() => void} */
  let reached = () => {};
  /** @type {() => void} */
  let let_ = () => {};
  const read = new Promise((done) => { reached = () => done(undefined); });
  const gate = new Promise((done) => { let_ = () => done(undefined); });
  let held = false;
  const slow = {
    ...store,
    tx: (/** @type {any[]} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => {
      const r = store.tx(stores, mode, fn);
      if (!hold || held || mode !== 'readonly' || (hold === 'asked' ? !asked.passed : !stores.includes('events'))) return r;
      held = true;
      return r.then(async (v) => { reached(); await gate; return v; });
    },
  };
  const scope = await store.tx(['scopes'], 'readonly', (/** @type {any} */ t) => t.getScope(trip));
  /** @type {number} */
  let redraws = 0;
  const ctx = {
    store: slow, ws, live, tripScope: scope, entry: 'one', moved: false, notices: { card() {}, toast() {} },
    agent: { target: trip, opening: Promise.resolve(), sessionOpen: false, on: () => () => {}, send() {} },
    render: () => { redraws++; },
  };
  return {
    ctx, store, trip, release, read, let: let_, redraws: () => redraws, listening: () => listeners.size,
    /** Live mode has passed the spot (its piece made) and is of that: before this, passed() doesn't have it. @param {'kestrel' | 'gull'} id */
    pass: (id) => { passed.add(PATH[id]); },
    /** The spot's piece is said (its entry) and passed, and live mode tells it. @param {'kestrel' | 'gull'} id */
    async tell(id) {
      await record(store, trip, { type: 'reminder', actor: 'system', data: { watch: `plan:${id}:near`, text: `${id} piece`, aloud: true, prepared: { path: PATH[id], title: id } } });
      passed.add(PATH[id]);
      for (const fn of [...listeners]) fn('urgent');
    },
    /** Shiori changes the plan, and live mode tells it once it has read the change. @param {() => Promise<unknown>} write */
    async change(write) {
      await write();
      for (const fn of [...listeners]) fn('prompt');
    },
  };
}

/** The Itinerary's row of a spot, on the page. @param {HTMLElement} screen @param {string} name */
const rowOf = (screen, name) => /** @type {HTMLElement} */ ([...screen.querySelectorAll('.plan-row')].find((r) => (r.textContent ?? '').includes(name)));

/**
 * @param {any} test @param {any} assert
 */
export default function (test, assert) {
  test("the conversation's Next line waits for live mode's read of the plan: a spot passed before this start is not \"Next\"", async () => {
    const k = await kit({ late: true });
    const drawing = nextLine(k.ctx, k.trip);
    await sleep(150); // its rows are read; live mode's read is not done
    k.pass('kestrel'); // what live mode's start recalls from the log
    k.release();
    const line = /** @type {HTMLElement} */ (await drawing);
    assert.equal(line.textContent, 'Next: 12:15 Gull Point');
  });

  test('the Itinerary waits for live mode\'s read of the plan: a spot passed before this start, never heard, is marked "Not heard" at its first draw', async () => {
    const k = await kit({ late: true });
    const drawing = renderPlan(k.ctx, { parts: [] });
    await sleep(150);
    k.pass('kestrel');
    k.release();
    const screen = await drawing;
    document.body.append(screen);
    assert.equal(rowOf(screen, 'Kestrel Bridge').querySelectorAll('.not-heard').length, 1);
    assert.equal(rowOf(screen, 'Gull Point').querySelectorAll('.not-heard').length, 0);
    screen.remove();
  });

  test("Driving waits for live mode's read of the plan: its first strip has a spot passed before this start behind You", async () => {
    const k = await kit({ late: true });
    let done = false;
    const drawing = renderDrive(k.ctx).then((s) => { done = true; return s; });
    await sleep(150);
    assert.equal(done, false, 'the strip is not drawn before live mode has read the plan');
    k.pass('kestrel');
    k.release();
    const screen = await drawing;
    document.body.append(screen);
    // The prepared day's strip: what is behind (over, or passed) above You, then the stops ahead.
    const behind = [...screen.querySelectorAll('.route-strip li.behind .name')].map((n) => n.textContent);
    assert.deepEqual(behind, ['1 Kestrel Bridge']);
    screen.remove();
  });

  test('Driving draws again when a piece is said: the spot goes behind You at once, with no fix and no change of live mode to say so (urgent reminders)', async () => {
    const k = await kit();
    const screen = await renderDrive(k.ctx);
    document.body.append(screen);
    const behind = () => [...screen.querySelectorAll('.route-strip li.behind .name')].map((n) => n.textContent);
    assert.deepEqual(behind(), [], 'both spots ahead before the piece');
    await k.tell('kestrel'); // live mode's onChange (the stand-in's never fires) is not what tells it: only a reminder is
    await until(() => behind().length === 1, `the spot goes behind You; behind: ${behind()}`);
    assert.deepEqual(behind(), ['1 Kestrel Bridge']);
    screen.remove();
    assert.equal(k.listening(), 1, 'Driving hears live mode\'s reminders');
    await k.tell('gull'); // a screen that is gone is not drawn, and stops listening
    assert.equal(k.listening(), 0);
  });

  test('Driving follows a change of the plan: a stop changed by voice is the new place on the strip and in Directions, with the screen as it was', async () => {
    const k = await kit();
    const { ws } = k.ctx;
    for (const id of ['kestrel', 'gull']) await ws.delete(k.trip, `/plan/${id}.json`, { author: 'user' });
    const lunch = (/** @type {string} */ name, /** @type {number} */ lat) => ({ id: 'lunch', title: 'Lunch', fixed: true, start: at('13:00'), place: { name, lat, lng: 98.7654 } });
    await ws.write(k.trip, '/plan/lunch.json', lunch('Cliffside Diner', 12.2), { author: 'shiori' });
    const screen = await renderDrive(k.ctx);
    document.body.append(screen);
    const names = () => [...screen.querySelectorAll('.route-strip .name')].map((n) => n.textContent);
    const leads = () => [...screen.querySelectorAll('.maps-card a')].map((a) => decodeURIComponent(/** @type {HTMLAnchorElement} */ (a).href));
    assert.deepEqual(names(), ['Cliffside Diner']);
    assert.ok(leads().length > 0 && leads().every((x) => x.includes('12.2,98.7654')), String(leads()));
    const quick = screen.querySelector('.quick-ask');
    await k.change(() => ws.write(k.trip, '/plan/lunch.json', lunch('Harbor Grill', 12.1), { author: 'shiori' }));
    await until(() => names()[0] === 'Harbor Grill', `the new place on the strip; it shows ${names()}`);
    assert.equal(screen.querySelector('.maps-card .card-title')?.textContent, 'Directions to Harbor Grill');
    assert.ok(leads().every((x) => x.includes('12.1,98.7654')), String(leads()));
    assert.equal(screen.querySelector('.quick-ask'), quick, 'the same screen, drawn in place');
    screen.remove();
  });

  test("the conversation's Next line comes when the first item is planned there, and the words under it stay where they are", async () => {
    const k = await kit();
    const { ws } = k.ctx;
    for (const id of ['kestrel', 'gull']) await ws.delete(k.trip, `/plan/${id}.json`, { author: 'user' });
    const line = await nextLine(k.ctx, k.trip);
    const words = Object.assign(document.createElement('p'), { textContent: 'What about lunch by the sea?' });
    const tall = Object.assign(document.createElement('div'), {});
    tall.style.setProperty('height', '3000px');
    const page = document.createElement('div');
    page.append(line, words, tall);
    document.body.append(page);
    document.documentElement.style.setProperty('overflow-anchor', 'none'); // as in annai (base.css): the page holds nothing still by itself
    assert.equal(line.getBoundingClientRect().height, 0, 'no line, and no room for one, while nothing is planned');
    scrollTo(0, 200);
    const was = words.getBoundingClientRect().top;
    await k.change(() => ws.write(k.trip, '/plan/lunch.json', { id: 'lunch', title: 'Lunch', fixed: true, start: at('13:00') }, { author: 'shiori' }));
    await until(() => line.textContent === 'Next: 13:00 Lunch', `the line comes; it says "${line.textContent}"`);
    assert.ok(line.getBoundingClientRect().height > 0);
    assert.ok(Math.abs(words.getBoundingClientRect().top - was) <= 1, `the words moved by ${words.getBoundingClientRect().top - was}`);
    scrollTo(0, 0);
    document.documentElement.style.removeProperty('overflow-anchor');
    page.remove();
  });

  test('a reminder told while the Itinerary reads the pieces heard is not missed: the piece said then is not "Not heard"', async () => {
    const k = await kit({ hold: 'log' });
    const drawing = renderPlan(k.ctx, { parts: [] });
    await k.read; // the heard set is read, with nothing heard yet
    await k.tell('kestrel');
    k.let();
    const screen = await drawing;
    document.body.append(screen);
    assert.equal(rowOf(screen, 'Kestrel Bridge').querySelectorAll('.not-heard').length, 0, 'said, so not "Not heard"');
    screen.remove();
  });

  test("a reminder told while home draws its cards is not missed: the card's Next goes on from the spot, as home is drawn once more when the screen lands", async () => {
    const k = await kit({ hold: 'asked' });
    // An archived trip's card is read after the happening one's (drawTrips), which has read passed() by then.
    const old = await createTrip(k.ctx.ws, { title: 'Old trip', start: '2026-01-01', end: '2026-01-02' });
    await k.ctx.store.tx(['scopes'], 'readwrite', async (/** @type {any} */ t) => { t.putScope({ ...(await t.getScope(old)), status: 'archived' }); });
    /** @type {HTMLElement} */
    let screen;
    let redraws = 0;
    k.ctx.redraw = async () => { // the shell's: home drawn again, in place
      redraws++;
      const fresh = await renderTrips(k.ctx);
      screen.replaceWith(fresh);
      screen = fresh;
    };
    const drawing = renderTrips(k.ctx);
    await k.read; // the cards have read passed(); the archived trip's card is still being read
    await k.tell('kestrel');
    k.let();
    screen = await drawing;
    document.body.append(screen);
    const next = () => screen.querySelector('.trip-card .sub.next')?.textContent;
    assert.equal(next(), 'Next: 12:05 Kestrel Bridge', 'the first draw read passed() before the tell');
    assert.equal(redraws, 0, 'not before the screen is on the page');
    await until(() => next() === 'Next: 12:15 Gull Point', `the card's Next goes on from the spot; it says "${next()}"`);
    assert.equal(redraws, 1);
    screen.remove();
  });

  // Last: it starts a shell, which follows this page's address from then on.
  test("the shell: the dock is big on Driving alone, also when Driving is left while it is still being built; and home's card follows a change of the plan once the app is idle", async () => {
    const k = await kit({ late: true });
    const go = (/** @type {string} */ hash) => new Promise((done) => {
      addEventListener('hashchange', done, { once: true });
      location.hash = hash;
    });
    await go('#/about');
    const agent = {
      ...k.ctx.agent, state: { name: 'sleeping', label: '' }, trip: k.trip, scope: k.trip, open: async () => {}, typing() {}, tap() {}, idle: async () => {},
    };
    const root = document.createElement('div');
    document.body.append(root);
    startShell(root, /** @type {any} */ ({
      registry: new Registry(), plugins: { active: new Map(), langOf: () => 'en' }, store: k.store, ws: k.ctx.ws, live: k.ctx.live, agent, version: 'test',
      updates: { restart: async () => {}, waiting: false, plugins: async () => [] },
    }));
    const big = () => root.querySelector('nav.dock')?.classList.contains('voice');
    await until(() => (root.textContent ?? '').includes('About'), 'the first screen');
    assert.equal(big(), false);
    // Driving waits for live mode's first read of the plan (late): left before it comes.
    await go('#/drive');
    await sleep(100);
    assert.equal(big(), true);
    await go('#/about');
    k.release();
    await sleep(300);
    assert.equal(big(), false, 'left while it was being built');
    await go('#/drive');
    await until(() => Boolean(root.querySelector('.screen.drive')), 'Driving is on the page');
    assert.equal(big(), true);
    await go('#/trips');
    const next = () => root.querySelector('.trip-card .sub.next')?.textContent;
    await until(() => next() === 'Next: 12:05 Kestrel Bridge', `home's card; it says "${next()}"`);
    assert.equal(big(), false);
    // Shiori, still at work on the plan while they are home.
    await k.ctx.ws.write(k.trip, '/plan/lunch.json', { id: 'lunch', title: 'Lunch', fixed: true, start: at('12:02') }, { author: 'shiori' });
    await until(() => next() === 'Next: 12:02 Lunch', `home's card follows; it says "${next()}"`);
    // Their details follow a change too: an item's, and a booking's (their Open in Maps would lead to the old place).
    const title = () => root.querySelector('.details h1.title')?.textContent;
    await k.ctx.ws.write(k.trip, '/bookings/tour.json', { id: 'tour', kind: 'event', status: 'confirmed', source: '/files/t.pdf', title: 'Lighthouse tour', start: at('15:00') }, { author: 'shiori' });
    for (const [screen, path, was, now] of /** @type {[string, string, string, string][]} */ ([['item', '/plan/lunch.json', 'Lunch', 'Lunch by the sea'], ['booking', '/bookings/tour.json', 'Lighthouse tour', 'Lantern tour']])) {
      await go(`#/trip/${encodeURIComponent(k.trip)}/${screen}?path=${encodeURIComponent(path)}`);
      await until(() => title() === was, `the ${screen}'s details; they say "${title()}"`);
      await k.ctx.ws.patch(k.trip, path, { title: now }, { author: 'shiori' });
      await until(() => title() === now, `the ${screen}'s details follow; they say "${title()}"`);
    }
    // A link to one of a file's bookings lands on its block, and drawn again the screen stays where they are (it jumped back to the block).
    await k.ctx.ws.write(k.trip, '/files/tours.txt', 'Two tours', { author: 'user' });
    for (const [id, name, hhmm] of [['dawn', 'Dawn tour', '06:00'], ['dusk', 'Dusk tour', '18:00']]) await k.ctx.ws.write(k.trip, `/bookings/${id}.json`, { id, kind: 'event', status: 'confirmed', source: '/files/tours.txt', title: name, start: at(hhmm) }, { author: 'shiori' });
    await go(`#/trip/${encodeURIComponent(k.trip)}/booking?path=${encodeURIComponent('/bookings/dusk.json')}`);
    await until(() => document.activeElement?.id === 'block-1', `it lands on the block; focus is on "${document.activeElement?.textContent?.slice(0, 40)}"`);
    await k.ctx.ws.patch(k.trip, '/bookings/dusk.json', { title: 'Dusk cruise' }, { author: 'shiori' });
    await until(() => (root.textContent ?? '').includes('Dusk cruise'), 'drawn again');
    await sleep(100);
    assert.equal(document.activeElement?.id ?? '', '');
    // A change that lands while a screen is being drawn, after it has read what changed, is drawn too (the redraw stood back at the screen left, and the old words stayed).
    const readJSON = k.ctx.ws.readJSON;
    let reached = () => {};
    let letGo = () => {};
    const readIt = new Promise((ok) => { reached = () => ok(undefined); });
    const held = new Promise((ok) => { letGo = () => ok(undefined); });
    k.ctx.ws.readJSON = async (/** @type {string} */ scope, /** @type {string} */ path) => {
      const value = await readJSON.call(k.ctx.ws, scope, path);
      if (path === '/plan/lunch.json') {
        k.ctx.ws.readJSON = readJSON;
        reached();
        await held;
      }
      return value;
    };
    location.hash = `#/trip/${encodeURIComponent(k.trip)}/item?path=${encodeURIComponent('/plan/lunch.json')}`;
    await readIt;
    await k.ctx.ws.patch(k.trip, '/plan/lunch.json', { title: 'Lunch on the cliff' }, { author: 'shiori' });
    await sleep(100);
    letGo();
    await until(() => title() === 'Lunch on the cliff', `the item's details are drawn as it is now; they say "${title()}"`);
    // Their own Delete is not drawn over while it runs (the screen said "This file can't be found" before it went back).
    await go(`#/trip/${encodeURIComponent(k.trip)}/booking?path=${encodeURIComponent('/bookings/dawn.json')}`);
    await until(() => title() === 'Dawn tour · Dusk cruise', `the file's details; they say "${title()}"`);
    const tx = k.store.tx;
    let free = () => {};
    const freed = new Promise((ok) => { free = () => ok(undefined); });
    let writes = 0;
    k.store.tx = /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => (mode === 'readwrite' && ++writes === 2
      ? freed.then(() => tx.call(k.store, stores, mode, fn)) : tx.call(k.store, stores, mode, fn)));
    const remove = /** @type {HTMLButtonElement} */ (root.querySelector('.two-step'));
    remove.click();
    remove.click();
    await sleep(700); // past the half second a waiting draw looks again
    assert.equal(remove.disabled, true, 'the delete is still running');
    assert.ok(!/can.t be found/.test(root.textContent ?? ''), 'the screen stays while its own delete runs');
    free();
    await until(() => !location.hash.includes('/booking'), 'it goes on once deleted');
    k.store.tx = tx;
    // Her turn ends in the very moment of a tap on another trip's conversation, its move not yet heard: the redraw of home stands back (it took the tap back to the open one's).
    await go('#/trips');
    const other = await createTrip(k.ctx.ws, { title: 'Another coast' });
    await until(() => (root.textContent ?? '').includes('Another coast'), 'home, drawn again');
    let done = () => {};
    agent.idle = () => new Promise((ok) => { done = () => ok(undefined); });
    await k.ctx.ws.patch(k.trip, '/plan/lunch.json', { notes: 'x' }, { author: 'shiori' });
    location.hash = `#/trip/${other}/talk`;
    done();
    for (let i = 0; i < 5; i++) await null;
    const after = location.hash;
    location.hash = '#/about';
    assert.equal(after, `#/trip/${other}/talk`);
    await sleep(100);
    root.remove();
  });
}

import { test, expect } from '@playwright/test';
import { openApp, FIRST_DRAW, waitForServiceWorker, startModelServer, addProvider, anthropicToolReply, writeRecords, writeEvent, happeningTrip, openTalk, pickProvider, savedBy, leaveSaved, modelSetUp, koeSetUp, goToHash, userLines, breakOpen, catchAgent, fakeWakeLock, screenHeld, onMobileData, startServer, allFiles, pressStop } from './helpers.js';
import { readFileSync } from 'node:fs';
import { startRealtimeServer } from '../fakes/realtime-server.js';
import { encodeWav } from '../../src/core/voice/pcm.js';
import { key } from '../../src/core/l10n.js';

// Plan ahead, part 1: a piece on a plan item, said as written (docs/superpowers/specs/2026-11-30-plan-ahead-design.md, §12.2). Made-up places
// along a made-up coast road, in UTC, the phone's zone in the tests' browsers.

const wav = { status: 200, type: 'audio/wav', body: Buffer.from(encodeWav(Float32Array.from({ length: 4800 }, (_, i) => 0.3 * Math.sin(i / 3)), 16000)) };
const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
const sleep = { name: 'sleep', input: {} };
/** Meters in a degree of latitude, as annai counts them. */
const DEG = (6_371_000 * Math.PI) / 180;
/** A point some meters south of the harbor (the road runs south). @param {number} m */
const south = (m) => ({ lat: 12.3456 - m / DEG, lng: 98.7654 });
const HARBOR = { name: 'Harbor Test Inn', ...south(0) };
const KESTREL = { name: 'Kestrel Bridge', ...south(10_000) };
const GULL = { name: 'Gull Point', ...south(20_000) };
const HOLLOW = { name: 'Hollow Creek viewpoint', ...south(30_000) };
const DINER = { name: 'Cliffside Diner', ...south(40_000) };
const PIECES = {
  harbor: 'Good morning from the harbor. The coast road starts here.',
  kestrel: 'Coming up is Kestrel Bridge, the long white arch over the gorge. Look left as you cross.',
  gull: 'Gull Point is on your right. The rocks below are where the seals haul out.',
  hollow: 'Hollow Creek runs under the road here. The viewpoint is just after the bend.',
  diner: 'Ask for the window seats. The chowder is the thing here.',
  sunset: 'In ten minutes the sun sets behind the point. Pull over at the next turnout.',
  market: 'The harbor market sells smoked fish and fresh bread all day. Go early for the bread.',
};
/** Two of them as Shiori might write one with marks in it (a bold word, a link): the screens and the voice say the plain words, so each is as the plain one above. */
const MARKED = {
  kestrel: PIECES.kestrel.replace('Kestrel Bridge', '**Kestrel Bridge**').replace('cross.', '[cross](https://example.org/cross).'),
  diner: PIECES.diner.replace('window seats', '**window seats**'),
};
/** The first sentence, as a list shows it. @param {string} s */
const first = (s) => s.split('. ')[0].replace(/\.$/, '');

/** The day, 2027-04-02, on the phone's clock (UTC). @param {string} hhmm */
const iso = (hhmm, day = '2027-04-02') => `${day}T${hhmm}:00Z`;
/** A plan item at a time, in UTC. @param {string} hhmm @param {string} [day] */
const at = (hhmm, day) => ({ at: iso(hhmm, day), tz: 'UTC' });
const PLAN = {
  '/plan/harbor.json': { id: 'harbor', title: 'Harbor Test Inn', fixed: false, start: at('10:30'), place: HARBOR, piece: PIECES.harbor },
  '/plan/kestrel.json': { id: 'kestrel', title: 'Kestrel Bridge', kind: 'spot', fixed: false, start: at('12:10'), place: KESTREL, piece: PIECES.kestrel },
  '/plan/gull.json': { id: 'gull', title: 'Gull Point', kind: 'spot', fixed: false, start: at('12:20'), place: GULL, piece: PIECES.gull },
  '/plan/hollow.json': { id: 'hollow', title: 'Hollow Creek viewpoint', kind: 'spot', fixed: false, start: at('12:30'), place: HOLLOW, piece: PIECES.hollow },
  '/plan/diner.json': { id: 'diner', title: 'Lunch at Cliffside Diner', kind: 'meal', fixed: true, start: at('13:00'), end: at('14:00'), place: DINER, booking: '/trip/bookings/diner.json', piece: PIECES.diner },
  '/plan/sunset.json': { id: 'sunset', title: 'Sunset', fixed: true, start: at('18:10'), piece: PIECES.sunset },
  // An all-day item: its piece is never said by itself (it has no moment), so it is never "Not heard".
  '/plan/market.json': { id: 'market', title: 'Harbor market day', kind: 'all-day', fixed: false, start: at('00:00'), piece: PIECES.market },
  '/plan/ferry.json': { id: 'ferry', title: 'Ferry to Test Island', fixed: true, start: at('09:00', '2027-04-03'), place: { name: 'Test Pier', ...south(50_000) } },
  '/bookings/diner.json': { id: 'diner', kind: 'restaurant', status: 'confirmed', source: '/files/diner.pdf', title: 'Cliffside Diner', start: at('13:00'), place: DINER },
};

/** A speech-out voice at the stand-in, so what annai says can be counted. @param {import('@playwright/test').Page} page @param {string} origin */
async function speechOut(page, origin) {
  await addProvider(page, 'Custom provider', { ability: 'Voice', name: 'Voice', url: `${origin}/voice`, key: 'sk-voice-test', model: 'voice' });
  await page.getByLabel('Add a model to speech-out').selectOption({ label: 'Voice / voice' });
  await page.getByRole('button', { name: 'Add to speech-out' }).click();
  await expect(page.getByText('1. Voice / voice')).toBeVisible();
}

test("a prepared day on the screens: the Itinerary numbers it, with each piece's line and no Say it, and draws no leg to or from a spot; an item's details say its piece, when, and Say it; a booking shows its item's piece; Driving's strip is the whole day, scrolled to You; directions skip spots; the conversation's top bar opens the Itinerary (plan ahead, §7)", async ({ page }) => {
  const server = await startModelServer({ '/voice/audio/speech': wav });
  try {
    await page.clock.install({ time: new Date(iso('12:00')) });
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await speechOut(page, server.origin);
    await page.goto('/#/trips');
    const trip = await happeningTrip(page, 'Test coast');
    await writeRecords(page, trip, { write: { ...PLAN, '/plan/kestrel.json': { ...PLAN['/plan/kestrel.json'], piece: MARKED.kestrel }, '/plan/diner.json': { ...PLAN['/plan/diner.json'], piece: MARKED.diner } } });
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
    const day = page.getByRole('tabpanel');
    // Today is prepared: its rows with a place are numbered 1 to 5, spots too; the sunset (no place) has its piece's line and no number.
    await expect(day.locator('.plan-row .stop-n')).toHaveText(['1', '2', '3', '4', '5']);
    await expect(day.getByRole('link', { name: /2 Kestrel Bridge/ })).toBeVisible();
    await expect(day.locator('.piece-line .piece')).toHaveText([first(PIECES.market), first(PIECES.harbor), first(PIECES.kestrel), first(PIECES.gull), first(PIECES.hollow), first(PIECES.diner), first(PIECES.sunset)]);
    await expect(day.getByRole('button', { name: 'Say it' })).toHaveCount(0);
    // One leg, from the inn to the diner, past the spots between them.
    await expect(day.locator('.leg')).toHaveCount(1);
    await expect(day.locator('.timetable > li').nth(5)).toHaveClass(/\bleg\b/);
    await expect(day.locator('.timetable > li').nth(6)).toContainText('Lunch at Cliffside Diner');
    // The harbor's row is over and its piece was never said: Not heard. The spots ahead are not, nor is the all-day item's, which annai never says by itself.
    await expect(day.locator('.not-heard')).toHaveText(['Not heard']);
    await expect(day.locator('.plan-row', { hasText: 'Harbor market day' }).locator('.not-heard')).toHaveCount(0);
    await expect(day.locator('.plan-row', { hasText: 'Harbor Test Inn' }).locator('.not-heard')).toBeVisible();
    // Another day: no numbers.
    await page.getByRole('tab', { name: /Apr 3/ }).click();
    await expect(day.locator('.stop-n')).toHaveCount(0);
    await expect(day).toContainText('Ferry to Test Island');
    await page.getByRole('tab', { name: /Apr 2/ }).click();

    // A spot's details: the piece, when it is said, and Say it, which speaks through the speech-out stand-in.
    await day.getByRole('link', { name: /Kestrel Bridge/ }).click();
    const says = page.getByRole('region', { name: 'What Shiori says here' });
    await expect(says).toContainText(PIECES.kestrel);
    await expect(says).toContainText(/When you come within (0\.6 mi|1 km) · annai says it by itself while it is on screen, with GPS on\./);
    await expect(page.getByText('Along the way')).toBeVisible();
    await says.getByRole('button', { name: 'Say it' }).click();
    await expect.poll(() => server.bodies('/voice/audio/speech').map((/** @type {any} */ b) => b.input).join(' '), { timeout: 20_000 }).toContain('Look left as you cross.');
    await page.goBack();
    // A time piece: at its start, with no GPS words.
    await day.getByRole('link', { name: /Sunset/ }).click();
    await expect(page.getByRole('region', { name: 'What Shiori says here' })).toContainText(/At 18:10 · annai says it by itself while it is on screen\.Say it/);
    await expect(page.getByRole('region', { name: 'What Shiori says here' }).locator('.piece')).toHaveText(PIECES.sunset);
    await page.goBack();
    // A booked stop's row opens its booking: its item's piece shows under it; the item's own details say "When you arrive".
    await day.getByRole('link', { name: /Lunch at Cliffside Diner/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Cliffside Diner' })).toBeVisible();
    const listed = page.getByRole('region', { name: 'On the itinerary' });
    await expect(listed.locator('.piece')).toHaveText(PIECES.diner);
    await listed.getByRole('link', { name: /Lunch at Cliffside Diner/ }).click();
    await expect(page.getByRole('region', { name: 'What Shiori says here' })).toContainText(/When you arrive · annai says it by itself while it is on screen, with GPS on\./);
    await expect(page.getByRole('region', { name: 'What Shiori says here' }).locator('.piece')).toHaveText(PIECES.diner);

    // Driving: the whole day, numbered, the inn behind, You, then the stops ahead with each piece's line; no Say it; directions to the diner past three spots.
    await page.goto('/#/drive');
    const strip = page.getByRole('list', { name: 'The road ahead' });
    await expect(strip.locator('li')).toHaveText([/^1 Harbor Test Inn/, /^You/, /^2 Kestrel Bridge/, /^3 Gull Point/, /^4 Hollow Creek viewpoint/, /^5 Cliffside Diner/]);
    await expect(strip.locator('li.behind')).toHaveCount(1);
    await expect(strip.locator('.piece')).toHaveText([first(PIECES.harbor), first(PIECES.kestrel), first(PIECES.gull), first(PIECES.hollow), first(PIECES.diner)]);
    await expect(page.getByRole('button', { name: 'Say it' })).toHaveCount(0);
    // Opened scrolled to You: You is whole in the box (the last pixel's fraction at its edge is rounding), and the row behind it is above the box.
    await expect(strip.locator('li.you')).toBeInViewport({ ratio: 0.99 });
    await expect(strip.locator('li.behind')).not.toBeInViewport();
    await expect(page.locator('.maps-card')).toContainText('Directions to Cliffside Diner');

    // The conversation's top bar: Itinerary opens the sheet, and phone Back closes it.
    await openTalk(page);
    await page.locator('.talk-head').getByRole('link', { name: 'Itinerary' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Itinerary' })).toBeVisible();
    await page.goBack();
    await expect(page.locator('.talk-head')).toBeVisible();
    await expect(page.locator('.next-line')).toContainText('Kestrel Bridge');
    // One said on arriving has no start to be late for: the harbor's (10:30, no end) is past its start at 13:00, its arrival window open till 13:30
    // (plan-watches.js windowCloses).
    await page.clock.setSystemTime(new Date(iso('13:00')));
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}/item?path=${encodeURIComponent('/plan/harbor.json')}`);
    await expect(page.getByRole('region', { name: 'What Shiori says here' })).toContainText('When you arrive · annai says it by itself while it is on screen, with GPS on.');
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}/talk`);
    // Once live mode would no longer say it, the details say so: arriving, past that window (the harbor's 3 hours, the diner's end, a spot's 3 hours), and a
    // time piece found 2 minutes late (live.js LATE_MS). A stay with no end of its own is arrived at until its booking's check-out, the next day.
    await writeRecords(page, trip, { write: {
      '/plan/lodge.json': { id: 'lodge', title: 'Test Lodge', kind: 'lodging', fixed: true, start: at('10:30'), place: HARBOR, booking: '/trip/bookings/lodge.json', piece: PIECES.harbor },
      '/bookings/lodge.json': { id: 'lodge', kind: 'lodging', status: 'confirmed', source: '/files/lodge.pdf', title: 'Test Lodge', start: at('10:30'), end: at('11:00', '2027-04-03'), place: HARBOR },
    } });
    for (const [now, id, words] of /** @type {const} */ ([
      ['13:31', 'harbor', /When you arrive · annai won't say it by itself any more\./],
      ['13:31', 'lodge', /When you arrive · annai says it by itself while it is on screen, with GPS on\./],
      ['13:59', 'diner', /When you arrive · annai says it by itself while it is on screen, with GPS on\./],
      ['14:01', 'diner', /When you arrive · annai won't say it by itself any more\./],
      ['15:09', 'kestrel', /When you come within (0\.6 mi|1 km) · annai says it by itself while it is on screen, with GPS on\./],
      ['15:11', 'kestrel', /When you come within (0\.6 mi|1 km) · annai won't say it by itself any more\./],
      ['18:11', 'sunset', /At 18:10 · annai says it by itself while it is on screen\./],
      ['18:12', 'sunset', /At 18:10 · annai won't say it by itself any more\./],
    ])) {
      await page.clock.setSystemTime(new Date(iso(now)));
      await goToHash(page, `#/trip/${encodeURIComponent(trip)}/item?path=${encodeURIComponent(`/plan/${id}.json`)}`);
      await expect(page.getByRole('region', { name: 'What Shiori says here' })).toContainText(words);
      await goToHash(page, `#/trip/${encodeURIComponent(trip)}/talk`);
    }
  } finally {
    await server.stop();
  }
});

test("an item's details stop promising its piece once annai has said it (\"annai says it by itself\" stayed until its time had passed: at a stay, until check-out)", async ({ page }) => {
  await page.clock.install({ time: new Date(iso('12:00')) });
  await openApp(page);
  const trip = await happeningTrip(page, 'Test coast');
  // A time piece whose moment is now: annai says it (with GPS off too), as it is read again.
  await writeRecords(page, trip, { write: { '/plan/sunset.json': { ...PLAN['/plan/sunset.json'], start: at('12:00') } } });
  await page.reload();
  // The trip's own conversation, where the piece is logged: the open one is the standing draft.
  await goToHash(page, `#/trip/${encodeURIComponent(trip)}/talk`);
  await expect(page.locator('.convo li.line-piece .line-label')).toHaveText([/^Prepared by Shiori for Sunset/], { timeout: 20_000 });
  await page.clock.setSystemTime(new Date(iso('12:01'))); // before 2 minutes late: its time hasn't passed
  await goToHash(page, `#/trip/${encodeURIComponent(trip)}/item?path=${encodeURIComponent('/plan/sunset.json')}`);
  const how = page.getByRole('region', { name: 'What Shiori says here' }).locator('p.sub').first();
  await expect(how).toHaveText('At 12:00 · annai won\'t say it by itself any more.');
  // Opened cold, the screen waits for live mode's read of the log (tripsRead) before it asks what was said.
  await page.reload();
  await expect(how).toHaveText('At 12:00 · annai won\'t say it by itself any more.');
});

/** The simulated drive's day: one already past, so the Itinerary reads its rows as over once it has ended. */
const DAY = '2026-04-02';
/**
 * A made-up drive, as the bundled simulation is written: from the harbor at 09:00 to the diner at 09:50, 40 km south at 48 km/h, past four spots
 * 8 km apart; the connection is gone from 09:15 to 09:23 (past Gull Point), and the phone is locked from 09:26 to 09:39 (past Hollow Creek,
 * unlocked inside Osprey Cove's circle).
 */
const DRIVE = {
  name: 'Test coast drive',
  start: `${DAY}T08:30:00Z`, timezone: 'UTC', everySec: 5, stillSec: 10, accuracy: 8, endMin: 20,
  route: [{ name: 'Harbor Test Inn', ...south(0), leave: '09:00' }, { name: 'Cliffside Diner', ...south(40_000), arrive: '09:50' }],
  marks: [{ at: '09:15', kind: 'offline' }, { at: '09:23', kind: 'online' }, { at: '09:26', kind: 'hide' }, { at: '09:39', kind: 'show' }],
  plan: {
    harbor: { id: 'harbor', title: 'Harbor Test Inn', fixed: false, start: at('08:30', DAY), place: HARBOR, piece: PIECES.harbor },
    kestrel: { id: 'kestrel', title: 'Kestrel Bridge', kind: 'spot', fixed: false, start: at('09:10', DAY), place: { name: 'Kestrel Bridge', ...south(8000) }, piece: PIECES.kestrel },
    gull: { id: 'gull', title: 'Gull Point', kind: 'spot', fixed: false, start: at('09:20', DAY), place: { name: 'Gull Point', ...south(16_000) }, piece: PIECES.gull },
    hollow: { id: 'hollow', title: 'Hollow Creek viewpoint', kind: 'spot', fixed: false, start: at('09:30', DAY), place: { name: 'Hollow Creek viewpoint', ...south(24_000) }, piece: PIECES.hollow },
    osprey: { id: 'osprey', title: 'Osprey Cove', kind: 'spot', fixed: false, start: at('09:40', DAY), place: { name: 'Osprey Cove', ...south(32_000) }, piece: 'Osprey Cove is below on the left. Watch for the nest on the sea stack.' },
    diner: { id: 'diner', title: 'Lunch at Cliffside Diner', fixed: false, start: at('09:50', DAY), place: DINER, piece: PIECES.diner },
  },
};

test("passing spots on a simulated drive: each piece said as written on a card, with no model request, online and offline; locked past one spot and back inside the next, only the next is said, and the Itinerary marks the missed one Not heard (plan ahead, §5, §6)", async ({ page }) => {
  test.setTimeout(240_000);
  const server = await startModelServer({ '/b/v1/messages': sse(anthropicToolReply([sleep])), '/voice/audio/speech': wav });
  // On mobile data the phone names: no voice is kept ahead (part 5), so the pieces go through the speech-out list, counted here.
  await onMobileData(page);
  try {
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${server.origin}/b`, key: 'sk-test-b', model: 'b-model' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await expect(page.getByText('1. Stand-in / b-model')).toBeVisible();
    await speechOut(page, server.origin);
    await page.goto('/#/voice');
    await page.getByRole('radio', { name: 'On', exact: true }).check();
    await expect(page.getByText('Voice is on.')).toBeVisible();
    await page.goto('/#/simulate');
    await page.getByLabel('An itinerary file').check();
    await page.getByLabel('Itinerary file', { exact: true }).setInputFiles({ name: 'drive.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(DRIVE)) });
    await page.getByLabel('Speed').selectOption('fast');
    await page.getByRole('button', { name: 'Start the simulation' }).click(); // a tap: annai may play sound
    await expect(page.getByText('The simulation has ended.')).toBeVisible({ timeout: 180_000 });
    // Only live mode coming on reached Shiori: no piece woke her, online or off, and the one request is that wake, with none of the pieces in it.
    expect(server.bodies('/b/v1/messages')).toHaveLength(1);
    const request = JSON.stringify(server.bodies('/b/v1/messages')[0]);
    expect(request).toContain('The user turned GPS on');
    for (const piece of [PIECES.harbor, PIECES.kestrel, PIECES.gull, PIECES.hollow, DRIVE.plan.osprey.piece, PIECES.diner]) expect(request).not.toContain(piece);
    const trip = await page.evaluate(async () => {
      const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
      const { listTrips } = await import(/** @type {string} */ ('/src/core/scopes.js'));
      const store = await createIdbStore();
      const { active } = await listTrips(store);
      store.close();
      return /** @type {string} */ (active.find((/** @type {any} */ s) => /\(simulation\)/.test(s.title))?.id);
    });
    const logged = await page.evaluate(async (trip) => {
      const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
      const store = await createIdbStore();
      const list = await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(trip, { types: ['reminder', 'trigger.fired'] }));
      store.close();
      return list.map((/** @type {any} */ e) => ({ ...e.data, entry: e.type }));
    }, trip);
    const said = logged.filter((e) => e.entry === 'reminder');
    expect(said.map((e) => [e.watch, e.aloud, e.prepared?.path])).toEqual([
      ['plan:harbor:arrived', true, '/trip/plan/harbor.json'],
      ['plan:kestrel:near', true, '/trip/plan/kestrel.json'],
      ['plan:gull:near', true, '/trip/plan/gull.json'],
      ['plan:osprey:near', true, '/trip/plan/osprey.json'],
      ['plan:diner:arrived', true, '/trip/plan/diner.json'],
    ]);
    // Each as written, in the plan's order.
    const written = [DRIVE.plan.harbor, DRIVE.plan.kestrel, DRIVE.plan.gull, DRIVE.plan.osprey, DRIVE.plan.diner].map((i) => i.piece);
    expect(said.map((e) => e.text)).toEqual(written);
    // Gull Point's was said with no connection, as written.
    expect(logged.find((e) => e.entry === 'trigger.fired' && e.watch === 'plan:gull:near')).toMatchObject({ offline: true, prepared: true });
    expect(logged.some((e) => e.watch === 'plan:hollow:near')).toBe(false);
    // As fast as the simulation goes, the voice says the first piece before the next ones come (the rest queue behind it, and the trip open before opens
    // again at the end, which stops them): what it was asked to say is the start of the five pieces' words, in order, as written. That the passed
    // spot was never said is the record above (no entry, no firing).
    await expect.poll(() => server.bodies('/voice/audio/speech').map((/** @type {any} */ b) => b.input).join(' ')).toContain(PIECES.harbor);
    expect(written.join(' ').startsWith(server.bodies('/voice/audio/speech').map((/** @type {any} */ b) => b.input).join(' '))).toBe(true);
    // Its cards: one stack, "Prepared by Shiori".
    await expect(page.locator('.notices .notice-stack', { hasText: /^Prepared by Shiori \(5\)/ })).toHaveCount(1);
    // The conversation keeps each, its words under "Prepared by Shiori for …, said aloud".
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/talk`);
    const line = page.locator('.convo li.line-piece', { hasText: PIECES.kestrel });
    await expect(line.locator('.line-label')).toHaveText('Prepared by Shiori for Kestrel Bridge · said aloud');
    await expect(page.locator('.convo li.line-piece')).toHaveCount(5);
    // The Itinerary: the day numbered, and Hollow Creek, passed while the phone was locked, "Not heard".
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
    await page.getByRole('tab', { name: /Apr 2/ }).click();
    const day = page.getByRole('tabpanel');
    await expect(day.locator('.stop-n')).toHaveText(['1', '2', '3', '4', '5', '6']);
    await expect(day.locator('.not-heard')).toHaveCount(1);
    await expect(day.locator('.plan-row', { hasText: 'Hollow Creek viewpoint' }).locator('.not-heard')).toHaveText('Not heard');
  } finally {
    await server.stop();
  }
});

/** A position emulated for the page, and time for the GPS to tell it. @param {import('@playwright/test').Page} page @param {import('@playwright/test').BrowserContext} context @param {{ lat: number, lng: number }} p */
async function goTo(page, context, p) {
  await context.setGeolocation({ latitude: p.lat, longitude: p.lng, accuracy: 10 });
  await page.clock.fastForward(5000);
}

test("before any tap after annai starts, a spot's piece shows on its card, silent, and is marked Not heard; Say it on that card, the first tap, says it, and the next is said by itself; the Next line drops each spot as its piece is given; no model request (plan ahead, §5, §6.3, §7)", async ({ page, context }) => {
  const server = await startModelServer({ '/b/v1/messages': sse(anthropicToolReply([sleep])), '/voice/audio/speech': wav });
  // On mobile data the phone names: no voice is kept ahead (part 5), so the pieces go through the speech-out list, counted here.
  await onMobileData(page);
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: HARBOR.lat, longitude: HARBOR.lng, accuracy: 10 });
    await page.clock.install({ time: new Date(iso('12:00')) });
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${server.origin}/b`, key: 'sk-test-b', model: 'b-model' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await expect(page.getByText('1. Stand-in / b-model')).toBeVisible();
    await speechOut(page, server.origin);
    await page.goto('/#/voice');
    await page.getByRole('radio', { name: 'On', exact: true }).check();
    await expect(page.getByText('Voice is on.')).toBeVisible();
    await page.goto('/#/trips');
    const trip = await happeningTrip(page, 'Test coast');
    await writeRecords(page, trip, { write: {
      '/plan/kestrel.json': { ...PLAN['/plan/kestrel.json'], start: at('12:05') },
      '/plan/gull.json': { ...PLAN['/plan/gull.json'], start: at('12:15') },
      // Flexible: no leave reminder of its own to be said meanwhile.
      '/plan/diner.json': { ...PLAN['/plan/diner.json'], fixed: false, booking: undefined },
    } });
    // GPS on as the page starts (a switch left on), with no tap since: annai may not play sound yet.
    await page.evaluate(async () => {
      const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
      const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
      const { updateAppSettings } = await import(/** @type {string} */ ('/src/core/settings.js'));
      const store = await createIdbStore();
      await updateAppSettings(new Workspace(store), { live: { on: true } });
      store.close();
    });
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/talk`);
    await page.reload();
    await expect(page.locator('.live-chip')).toHaveText(/^GPS on/, FIRST_DRAW);
    await expect(page.locator('.next-line')).toHaveText('Next: 12:05 Kestrel Bridge');
    // Inside Kestrel Bridge's circle: its card, silent.
    await goTo(page, context, { ...south(9300) });
    const card = page.locator('.notices .notice', { hasText: PIECES.kestrel });
    await expect(card).toContainText('Prepared by Shiori');
    await expect(page.locator('.convo li.line-piece .line-label')).toHaveText(['Prepared by Shiori for Kestrel Bridge · shown']);
    await expect(page.locator('.next-line')).toHaveText('Next: 12:15 Gull Point');
    await page.clock.fastForward(2000);
    expect(server.bodies('/voice/audio/speech')).toHaveLength(0);
    // Say it on the card, the first tap in annai: the same tap lets it play sound, so the piece is said, as written, through the voice, and the card goes.
    const asked = () => server.bodies('/voice/audio/speech').map((/** @type {any} */ b) => b.input).join(' ');
    await card.getByRole('button', { name: 'Say it' }).click();
    await expect(card).toHaveCount(0);
    await expect.poll(asked, { timeout: 20_000 }).toBe(PIECES.kestrel);
    // Sound plays from then on: the next piece is said by itself, after it, and its card has no Say it.
    await goTo(page, context, { ...south(19_500) });
    await expect(page.locator('.convo li.line-piece .line-label')).toHaveText(['Prepared by Shiori for Kestrel Bridge · shown', 'Prepared by Shiori for Gull Point · said aloud']);
    await expect.poll(asked, { timeout: 20_000 }).toBe(`${PIECES.kestrel} ${PIECES.gull}`);
    await expect(page.locator('.notices')).not.toContainText('Tap the screen so Shiori can speak'); // the browser let the first one play
    const next = page.locator('.notices .notice', { hasText: PIECES.gull });
    await expect(next.getByRole('button', { name: 'Dismiss' })).toBeVisible();
    await expect(next.getByRole('button', { name: 'Say it' })).toHaveCount(0);
    await expect(page.locator('.next-line')).toHaveText('Next: 13:00 Lunch at Cliffside Diner');
    // The Itinerary: Kestrel Bridge's piece is still "Not heard", as after any Say it.
    await page.locator('.talk-head').getByRole('link', { name: 'Itinerary' }).click();
    const day = page.getByRole('tabpanel');
    await expect(day.locator('.not-heard')).toHaveCount(1);
    await expect(day.locator('.plan-row', { hasText: 'Kestrel Bridge' }).locator('.not-heard')).toHaveText('Not heard');
    // No piece reached a model: a wake sent behind the speaker would have gone out by now (a second is past Gull Point's 0.3 s clip and what queues behind it).
    await page.waitForTimeout(1000);
    expect(server.bodies('/b/v1/messages')).toHaveLength(0);
  } finally {
    await server.stop();
  }
});


test("the Itinerary open while the car drives draws its marks as pieces are made: a spot passed with voice off is Not heard at once, without drawing the page again by hand; a spot ahead and an all-day item are not (plan ahead, §7.1)", async ({ page, context }) => {
  const server = await startModelServer({ '/b/v1/messages': sse(anthropicToolReply([sleep])), '/voice/audio/speech': wav });
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: HARBOR.lat, longitude: HARBOR.lng, accuracy: 10 });
    await page.clock.install({ time: new Date(iso('12:00')) });
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${server.origin}/b`, key: 'sk-test-b', model: 'b-model' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await expect(page.getByText('1. Stand-in / b-model')).toBeVisible();
    await page.goto('/#/trips');
    const trip = await happeningTrip(page, 'Test coast');
    await writeRecords(page, trip, { write: {
      '/plan/kestrel.json': { ...PLAN['/plan/kestrel.json'], start: at('12:05') },
      '/plan/gull.json': { ...PLAN['/plan/gull.json'], start: at('12:15') },
      '/plan/market.json': PLAN['/plan/market.json'],
    } });
    await page.evaluate(async () => {
      const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
      const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
      const { updateAppSettings } = await import(/** @type {string} */ ('/src/core/settings.js'));
      const store = await createIdbStore();
      await updateAppSettings(new Workspace(store), { live: { on: true } });
      store.close();
    });
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
    await page.reload();
    await expect(page.locator('.live-chip')).toHaveText(/^GPS on/, FIRST_DRAW);
    const day = page.getByRole('tabpanel');
    await expect(day.locator('.piece-line')).toHaveCount(3);
    await expect(day.locator('.not-heard')).toHaveCount(0);
    // Inside Kestrel Bridge's circle with voice off: its card, never heard. The page is not drawn again by hand: the mark comes with the reminder.
    await goTo(page, context, { ...south(9300) });
    await expect(page.locator('.notices .notice', { hasText: PIECES.kestrel })).toBeVisible();
    await expect(day.locator('.plan-row', { hasText: 'Kestrel Bridge' }).locator('.not-heard')).toHaveText('Not heard');
    // Gull Point, ahead by its time, is not marked; the all-day item never is.
    await expect(day.locator('.not-heard')).toHaveCount(1);
    await goTo(page, context, { ...south(19_500) });
    await expect(day.locator('.plan-row', { hasText: 'Gull Point' }).locator('.not-heard')).toHaveText('Not heard');
    await expect(day.locator('.plan-row', { hasText: 'Harbor market day' }).locator('.not-heard')).toHaveCount(0);
    // A second for a wake the pieces made to have gone out, were there one.
    await page.waitForTimeout(1000);
    expect(server.bodies('/b/v1/messages')).toHaveLength(0);
  } finally {
    await server.stop();
  }
});


test("Trips' card for a happening trip goes on from a spot as its piece is made, as the conversation's Next line does, with no hand redraw, and after a cold start (plan ahead, §3)", async ({ page, context }) => {
  const server = await startModelServer({ '/b/v1/messages': sse(anthropicToolReply([sleep])) });
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: HARBOR.lat, longitude: HARBOR.lng, accuracy: 10 });
    await page.clock.install({ time: new Date(iso('12:00')) });
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${server.origin}/b`, key: 'sk-test-b', model: 'b-model' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await expect(page.getByText('1. Stand-in / b-model')).toBeVisible();
    await page.goto('/#/trips');
    const trip = await happeningTrip(page, 'Test coast');
    await writeRecords(page, trip, { write: {
      '/plan/kestrel.json': { ...PLAN['/plan/kestrel.json'], start: at('12:05') },
      '/plan/gull.json': { ...PLAN['/plan/gull.json'], start: at('12:15') },
    } });
    await page.evaluate(async () => {
      const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
      const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
      const { updateAppSettings } = await import(/** @type {string} */ ('/src/core/settings.js'));
      const store = await createIdbStore();
      await updateAppSettings(new Workspace(store), { live: { on: true } });
      store.close();
    });
    await page.goto('/#/trips');
    await page.reload();
    const next = page.locator('.trip-card .sub.next');
    await expect(next).toHaveText('Next: 12:05 Kestrel Bridge');
    // Inside Kestrel Bridge's circle (voice off: its card shows): the spot is passed, so the card's Next goes on to Gull Point, though its time is still ahead.
    await goTo(page, context, { ...south(9300) });
    await expect(page.locator('.notices .notice', { hasText: PIECES.kestrel })).toBeVisible();
    await expect(next).toHaveText('Next: 12:15 Gull Point');
    // A cold start: home is drawn before live mode (not awaited at boot) has read the plan and recalled that Kestrel Bridge's piece was made, and goes on from it once it has.
    await page.reload();
    await expect(next).toHaveText('Next: 12:15 Gull Point', FIRST_DRAW);
  } finally {
    await server.stop();
  }
});


/** The page as if the phone locked (true) or unlocked (false). @param {import('@playwright/test').Page} page @param {boolean} hidden */
async function locked(page, hidden) {
  await page.evaluate((h) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

test("the Itinerary open while the phone is locked and unlocked inside a spot's circle: the piece annai says in the catch-up is not marked Not heard, as it is said or on a tap of today's tab once its time is over; a spot whose time is over and that wasn't said is (plan ahead, §6.1, §7.1)", async ({ page, context }) => {
  const server = await startModelServer({ '/b/v1/messages': sse(anthropicToolReply([sleep])), '/voice/audio/speech': wav });
  // On mobile data the phone names: no voice is kept ahead (part 5), so the pieces go through the speech-out list, counted here.
  await onMobileData(page);
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: HARBOR.lat, longitude: HARBOR.lng, accuracy: 10 });
    await page.clock.install({ time: new Date(iso('12:00')) });
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${server.origin}/b`, key: 'sk-test-b', model: 'b-model' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await expect(page.getByText('1. Stand-in / b-model')).toBeVisible();
    await speechOut(page, server.origin);
    await page.goto('/#/voice');
    await page.getByRole('radio', { name: 'On', exact: true }).check();
    await expect(page.getByText('Voice is on.')).toBeVisible();
    await page.goto('/#/trips');
    const trip = await happeningTrip(page, 'Test coast');
    await writeRecords(page, trip, { write: {
      '/plan/kestrel.json': { ...PLAN['/plan/kestrel.json'], start: at('12:05') },
      '/plan/gull.json': { ...PLAN['/plan/gull.json'], start: at('12:15') },
    } });
    await page.evaluate(async () => {
      const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
      const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
      const { updateAppSettings } = await import(/** @type {string} */ ('/src/core/settings.js'));
      const store = await createIdbStore();
      await updateAppSettings(new Workspace(store), { live: { on: true } });
      store.close();
    });
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
    await page.reload();
    await expect(page.locator('.live-chip')).toHaveText(/^GPS on/, FIRST_DRAW);
    const day = page.getByRole('tabpanel');
    await expect(day.locator('.piece-line')).toHaveCount(2);
    // A tap in annai lets it play sound. The phone locks; the car comes within Kestrel Bridge's circle meanwhile; the phone unlocks.
    await page.getByRole('tab', { name: /Apr 2/ }).click();
    await page.waitForTimeout(2000); // the unlock's silent clip starts (WebKit takes a moment)
    await locked(page, true);
    await context.setGeolocation({ latitude: south(9300).lat, longitude: south(9300).lng, accuracy: 10 });
    await page.clock.fastForward(60_000);
    await locked(page, false);
    await page.clock.fastForward(5000); // the first fix after coming back ends the catch-up, which says the piece
    await expect.poll(() => server.bodies('/voice/audio/speech').map((/** @type {any} */ b) => b.input).join(' '), { timeout: 20_000 }).toBe(PIECES.kestrel);
    await expect(page.locator('.notices .notice', { hasText: PIECES.kestrel })).toBeVisible();
    // It was said, so the Itinerary has no mark on it: drawn again once its entry is written, not before.
    await expect(day.locator('.plan-row', { hasText: 'Kestrel Bridge' }).locator('.not-heard')).toHaveCount(0);
    // Past Kestrel Bridge's time and Gull Point's: a tap of today's tab draws the day again at the new time. Gull Point's piece was never said, so it is marked now;
    // Kestrel Bridge's was, so it still is not.
    await page.clock.fastForward(50 * 60_000);
    await page.getByRole('tab', { name: /Apr 2/ }).click();
    await expect(day.locator('.plan-row', { hasText: 'Gull Point' }).locator('.not-heard')).toHaveText('Not heard');
    await expect(day.locator('.plan-row', { hasText: 'Kestrel Bridge' }).locator('.not-heard')).toHaveCount(0);
    await expect(day.locator('.not-heard')).toHaveCount(1);
  } finally {
    await server.stop();
  }
});


/** A Gemini Live key for the stand-in: made up, in a Gemini key's shape as the other Live tests' are (one of another shape didn't open a session here). */
const KEY = 'AIzaTestOnlyTestOnlyTestOnlyTestOnly123';
/** Seconds of a voice-like tone, as 24 kHz 16-bit PCM bytes. @param {number} seconds */
const tone = (seconds) => new Uint8Array(Int16Array.from({ length: Math.round(24_000 * seconds) }, (_, i) => Math.round(6000 * Math.sin((2 * Math.PI * 220 * i) / 24_000) * (0.6 + 0.4 * Math.sin((2 * Math.PI * 4 * i) / 24_000)))).buffer);
const usage = { promptTokenCount: 900, responseTokenCount: 40, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 600 }, { modality: 'AUDIO', tokenCount: 300 }], responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 40 }] };

test("with Live open and her turn sounding, a spot's piece cuts her (✂), annai says it as written, and the session is told of it in a text turn of its own, which she answers with already_told (plan ahead, §6.2)", async ({ page, context }) => {
  const s = await startRealtimeServer({
    flavour: 'gemini', key: KEY,
    turns: [{ said: 'The lighthouse on the point was built a long time ago, and its keeper lived there with his family for forty years, through every storm.', audio: tone(8), usage }],
    onText: { match: /written ahead for/, turn: { tool: { name: 'already_told', args: {} }, usage } },
  });
  const kokoro = await startModelServer({ '/kokoro/v1/messages': sse(anthropicToolReply([sleep])), '/voice/audio/speech': wav });
  // On a connection the browser doesn't name (neither engine here names one), the spot's voice is kept ahead (part 5) about 2 s after the trip
  // opens: the car comes within its circle once its clip is there, so the one request to the stand-in voice is its making, and Live's cut plays
  // the kept clip. (Sooner, the piece goes through the speech-out list: a piece written moments before its spot isn't kept yet, and the cut
  // asks the voice for its sentences.)
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: HARBOR.lat, longitude: HARBOR.lng, accuracy: 10 });
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Kokoro stand-in', url: `${kokoro.origin}/kokoro`, key: 'sk-test-kokoro', model: 'kokoro-model' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Kokoro stand-in / kokoro-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await expect(page.getByText('1. Kokoro stand-in / kokoro-model')).toBeVisible();
    await speechOut(page, kokoro.origin);
    await pickProvider(page, 'Google Gemini');
    await page.getByLabel('API key').fill(KEY);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', /^saved/);
    const region = page.getByRole('region', { name: 'Live voice', exact: true });
    const use = region.getByLabel('Use Live voice');
    await use.check();
    await expect(savedBy(use)).toHaveText('Saved', { timeout: 30_000 });
    const address = region.getByLabel('Its own address');
    await address.fill(s.origin);
    await leaveSaved(address);
    await page.goto('/#/models');
    await page.getByLabel('Add a model to Koe · Live').selectOption({ label: 'Google Gemini / Gemini 3.8 Live' });
    await page.getByRole('button', { name: 'Add to Koe · Live' }).click();
    await expect(page.getByRole('region', { name: 'Roles' }).locator('.role').nth(1).getByText('1. Google Gemini / Gemini 3.8 Live')).toBeVisible();
    await page.goto('/#/trips');
    const trip = await happeningTrip(page, 'Test coast');
    const soon = new Date(Date.now() + 10 * 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
    await writeRecords(page, trip, { write: { '/plan/kestrel.json': { ...PLAN['/plan/kestrel.json'], start: { at: soon, tz: 'UTC' } } } });
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/talk`);
    await expect(page.locator('.koe-live-chip')).toBeVisible(); // it moves the chips beside it as it comes (docs/limitations.md)
    await page.locator('.voice-chip').click();
    await expect(page.locator('.voice-chip')).toHaveText('Voice on');
    // GPS on wakes Shiori: Koe's live session opens for it, and her answer plays; then the car comes within Kestrel Bridge's circle.
    await page.locator('.live-chip').click();
    await expect(page.locator('.live-chip')).toHaveText(/^GPS on/);
    await expect(page.locator('.dock .talk-label')).toHaveText('Tap to interrupt', { timeout: 20_000 });
    await page.waitForTimeout(800);
    await expect.poll(() => keptClips(page, trip), { timeout: 20_000 }).toHaveLength(1);
    await expect.poll(() => kokoro.bodies('/kokoro/v1/messages').length, { timeout: 20_000 }).toBe(1); // GPS coming on woke Kokoro too, on a loaded machine a while after Koe: the piece adds none to it
    await context.setGeolocation({ latitude: south(9300).lat, longitude: south(9300).lng, accuracy: 10 });
    await expect.poll(() => kokoro.bodies('/voice/audio/speech').map((/** @type {any} */ b) => b.input).join(' '), { timeout: 20_000 }).toBe(PIECES.kestrel);
    // Her line was cut where her voice stopped.
    await expect(page.locator('.convo .shiori.said')).toHaveCount(1, { timeout: 20_000 });
    await expect(page.locator('.convo .shiori.said')).toContainText('✂');
    await expect(page.locator('.convo .shiori.said')).not.toContainText('through every storm');
    await expect(page.locator('.convo li.line-piece .line-label')).toHaveText('Prepared by Shiori for Kestrel Bridge · said aloud');
    // The session is told, in a text turn of its own, and she answers it with already_told: nothing more is said.
    const texts = () => s.received().filter((/** @type {any} */ m) => m.clientContent).map((/** @type {any} */ m) => m.clientContent.turns[0].parts[0].text);
    await expect.poll(texts, { timeout: 20_000 }).toContainEqual(expect.stringMatching(/annai has just said this to the user itself, word for word, written ahead for \\"Kestrel Bridge\\": \\"Coming up is Kestrel Bridge/));
    await expect.poll(() => s.received().filter((/** @type {any} */ m) => m.toolResponse).map((/** @type {any} */ m) => m.toolResponse.functionResponses[0].name), { timeout: 20_000 }).toContain('already_told');
    // Past the silence rescue's 8 s (SILENT_S, koe/live.js): were the told turn left unanswered, it would be sent again into a fresh session and she could speak
    // about the piece. Nothing more is said, the piece is told once, and no model request came of it.
    await page.waitForTimeout(9000);
    await expect(page.locator('.convo .shiori.said')).toHaveCount(1);
    expect(texts().filter((/** @type {string} */ x) => /written ahead for/.test(x))).toHaveLength(1);
    expect(kokoro.bodies('/kokoro/v1/messages')).toHaveLength(1);
    // One speech request in all, the spot's making as the trip opened: the cut played the kept clip, with no request of its own.
    expect(kokoro.bodies('/voice/audio/speech')).toHaveLength(1);
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});


// Plan ahead, part 4: Prepare this day (docs/superpowers/specs/2026-12-06-plan-ahead-4-prepare-day-design.md, Tests). The phone's clock is Fri, Apr 2
// 2027 at noon (UTC); the trip runs Thu, Apr 1 (past) to Sun, Apr 4 (nothing planned), and tomorrow goes from the inn to lunch at the diner.
const PREP = {
  '/plan/ferry-back.json': { id: 'ferry-back', title: 'Ferry from Test Island', fixed: true, start: at('16:00', '2027-04-01'), place: { name: 'Test Pier', ...south(50_000) } },
  '/plan/market.json': { id: 'market', title: 'Harbor market', fixed: false, start: at('15:00'), place: HARBOR },
  '/plan/inn.json': { id: 'inn', title: 'Harbor Test Inn', fixed: false, start: at('09:00', '2027-04-03'), place: HARBOR },
  '/plan/lunch.json': { id: 'lunch', title: 'Lunch at Cliffside Diner', kind: 'meal', fixed: false, start: at('13:00', '2027-04-03'), end: at('14:00', '2027-04-03'), place: DINER },
  '/plan/souvenirs.json': { id: 'souvenirs', title: 'Buy souvenirs', fixed: false }, // no time yet
  '/bookings/museum.json': { id: 'museum', kind: 'event', status: 'confirmed', source: '/files/museum.pdf', title: 'Museum pass' }, // not on a day
};
const PREP_DATES = { start: '2027-04-01', end: '2027-04-04' };
/** The spot Shiori writes on tomorrow's drive, with its piece. */
const SPOT = { id: 'gull', title: 'Gull Point', kind: 'spot', fixed: false, start: at('11:00', '2027-04-03'), place: GULL, piece: PIECES.gull };
const SAT = 'Please prepare Sat, Apr 3 for us.';
/** What Saturday still lacks once the spot made it a prepared day: lunch lacks both (the user's U312). */
const SAT_MISSING = 'Still missing: what Shiori says at Lunch at Cliffside Diner; other places for Lunch at Cliffside Diner.';
/** The line again then, with what is still missing: the plan's names in it quoted, as they are no words of the traveller's. */
const SAT_GAPS = `${SAT} Still missing: what Shiori says at "Lunch at Cliffside Diner"; other places for "Lunch at Cliffside Diner".`;
/** Prepare this day's line on a day it hasn't prepared, or has with nothing missing ahead; on a part-prepared day, what is missing comes first, then KEEP. */
const PREPARE_LINE = "Shiori adds spots on the way, what she says at each stop, and other places for meals and stops. Keep annai on screen until she's done.";
const KEEP = 'Keep annai on screen until Shiori is done.';
/** How many times a request holds a text. @param {any} body @param {string} text */
const times = (body, text) => JSON.stringify(body?.messages ?? []).split(inJson(text)).length - 1;
/** A text as it stands inside a request's JSON. @param {string} text */
const inJson = (text) => JSON.stringify(text).slice(1, -1);

test("Prepare this day (plan ahead, part 4): on a day's tab from today on, with its line, never a past day, an empty one, No time yet or Not on a day; a tap sends the traveller's own line into the trip and shows the conversation; the dock's Stop keeps the spot she wrote, with its Undo; the button again goes on, with both lines and the spot in her request; the Itinerary then numbers the day and shows the pieces", async ({ page }) => {
  const sse = (/** @type {any[]} */ calls) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply(calls) });
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  const server = await startModelServer({ '/b/v1/messages': [
    sse([{ name: 'write', input: { path: '/trip/plan/gull.json', content: SPOT } }]),
    { ...sse([{ name: 'speak', input: { text: 'Held answer, never shown.' } }, sleep]), until: held }, // she works on, until the Stop; its words show if the Stop's turn ever takes the answer up
    sse([{ name: 'patch', input: { path: '/trip/plan/lunch.json', changes: { piece: PIECES.diner } } }, { name: 'speak', input: { text: 'Saturday is prepared: I kept Gull Point.' } }, sleep]),
  ] });
  try {
    await page.clock.install({ time: new Date(iso('12:00')) });
    await modelSetUp(page, server.origin, 'Test coast', { dates: PREP_DATES });
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    await writeRecords(page, trip, { write: PREP });
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}/plan`);
    const day = page.getByRole('tabpanel');
    const prepare = day.getByRole('button', { name: 'Prepare this day' });
    // Today's tab: the button, below today's top, and its one line (Q-CC: pending; option (a)'s words).
    await expect(page.getByRole('tab', { name: 'Fri, Apr 2' })).toHaveAttribute('aria-selected', 'true');
    await expect(prepare).toBeVisible();
    await expect(day.getByText(PREPARE_LINE)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Not on a day' }).getByRole('button')).toHaveCount(0);
    for (const [tab, has] of /** @type {const} */ ([['Thu, Apr 1', 0], ['Sun, Apr 4', 0], ['No time yet (1)', 0], ['Sat, Apr 3', 1]])) {
      await page.getByRole('tab', { name: tab }).click();
      await expect(prepare, tab).toHaveCount(has);
    }
    await expect(day).toContainText('Lunch at Cliffside Diner');

    // The tap: the traveller's own line in the trip's conversation, tapped, as her request's last message.
    await prepare.click();
    await expect(page.locator('.talk-head')).toBeVisible();
    expect(new URL(page.url()).hash).toBe(`#/trip/${encodeURIComponent(trip)}/talk`);
    await expect(page.locator('.convo .you p')).toHaveText([SAT]);
    await expect(page.locator('.convo .you .line-label')).toHaveText(['tapped']);
    await expect.poll(() => server.bodies('/b/v1/messages').length).toBe(2);
    expect(JSON.stringify(server.bodies('/b/v1/messages')[0].messages.at(-1))).toContain(SAT);
    // The sign's Stop (one Shiori, beside her Thinking…); the spot she wrote stays, with its Undo.
    await expect(page.locator('.halves-sign .chip')).toHaveText('Thinking…');
    await page.getByRole('button', { name: 'Stop Shiori' }).click();
    await expect(page.locator('.talk-label')).toHaveText('Tap to talk'); // the Stop ended her turn and the sign is gone
    await expect(page.getByRole('button', { name: 'Stop Shiori' })).toBeHidden(); // the sign's Stop is gone with her turn
    release();
    // The Stop ended her turn, so the answer held until now is not taken up: the sign stays down. Its words ('Held answer, never shown.') never show, and no request
    // follows it. None of that can be seen at this instant (the stand-in serves the held reply after it, and has no event for a reply the page already gave up), so it is
    // checked below: the next prepare's request (bodies[2]), and at the end, once the page has settled, the sign and the count of requests again.
    await page.locator('.talk-head').getByRole('link', { name: 'Itinerary' }).click();
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await expect(day.locator('.plan-row', { hasText: 'Gull Point' }).getByRole('button', { name: 'Added by Shiori · Undo' })).toBeVisible();
    // Saturday is a prepared day now: lunch is marked with what it still lacks (U312); the inn, a stop with a start and no end time, and the spot are not. The button's
    // line says first what the tap will ask for.
    await expect(day.locator('.plan-row', { hasText: 'Lunch at Cliffside Diner' }).locator('.gap')).toHaveText(['Nothing to say here yet', 'No other places']);
    await expect(day.locator('.gap')).toHaveCount(2);
    await expect(day.locator('.prepare-day .sub')).toHaveText(`${SAT_MISSING} ${KEEP}`);

    // Go on: the button again, a second line naming what is still missing; her next request holds both lines and the spot's write.
    await prepare.click();
    await expect(page.locator('.convo .you p')).toHaveText([SAT, SAT_GAPS]);
    await expect(page.locator('.convo .shiori p').last()).toHaveText('Saturday is prepared: I kept Gull Point.');
    await expect(page.locator('.convo')).not.toContainText('Held answer, never shown.'); // the answer held through the Stop was never taken up
    const again = server.bodies('/b/v1/messages')[2];
    expect(times(again, SAT)).toBe(2);
    expect(times(again, SAT_GAPS)).toBe(1);
    expect(JSON.stringify(again.messages)).toContain('/trip/plan/gull.json');
    // Looked at again once the page has settled (the held reply was served long ago; a request it started would have come by now): no sign, and still three requests.
    await page.waitForTimeout(600);
    await expect(page.getByRole('button', { name: 'Stop Shiori' })).toBeHidden();
    expect(server.bodies('/b/v1/messages')).toHaveLength(3);

    // The Itinerary, opened again: the day numbered, the inn, the spot and lunch, with the pieces' lines; lunch still has no other places.
    await page.locator('.talk-head').getByRole('link', { name: 'Itinerary' }).click();
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await expect(day.locator('.plan-row .stop-n')).toHaveText(['1', '2', '3']);
    await expect(day.locator('.piece-line .piece')).toHaveText([first(PIECES.gull), first(PIECES.diner)]);
    await expect(day.locator('.gap')).toHaveText(['No other places']);
    await expect(day.locator('.prepare-day .sub')).toHaveText(`Still missing: other places for Lunch at Cliffside Diner. ${KEEP}`);
  } finally {
    release();
    await server.stop();
  }
});

// Prepare this day's gaps (the user's U312, 2026-12-08: "Name gaps, tap fills (Recommended)"): a prepared day marks what each meal or stop still lacks, and
// the button's line on it, and the line its tap sends, name those still ahead. Today (Fri) has a breakfast already over that lacks both and a stop ahead
// that lacks nothing; Saturday a lunch with its piece and no other places, a stop with other places and no piece, a booked dinner with no piece (asked for
// its piece, never its other places; it has no kind and no end of its own, so it is a meal only by its restaurant booking's kind, which the Itinerary
// reads as the Plan's rows do: without it the dinner would not be asked), a two-day festival with other places and no piece, stargazing that ends after midnight with nothing, and the rows
// nothing is asked of (a stop with a start and no end time, the inn; two spots); Sunday, nobody prepared it, a lunch with nothing (and the ends of the festival and the stargazing).
const QUAY = { name: 'Quay Café', ...south(500) };
const LIGHT = { name: 'Test Lighthouse', ...south(45_000) };
const GRILL = { name: 'Harbor Grill', ...south(41_000) };
const DUNE = { name: 'Dune Café', ...south(39_000) };
const GREEN = { name: 'Test Green', ...south(42_000) };
const LOOKOUT = { name: 'Test Lookout', ...south(46_000) };
const GAPS = {
  '/plan/breakfast.json': { id: 'breakfast', title: 'Breakfast at Quay Café', kind: 'meal', fixed: false, start: at('08:00'), end: at('09:00'), place: QUAY },
  '/plan/kestrel.json': { id: 'kestrel', title: 'Kestrel Bridge walk', fixed: false, start: at('14:00'), end: at('15:00'), place: KESTREL, piece: PIECES.kestrel, alternatives: [{ title: 'Gull Point walk', place: GULL }] },
  '/plan/inn.json': { id: 'inn', title: 'Harbor Test Inn', fixed: false, start: at('09:00', '2027-04-03'), place: HARBOR },
  '/plan/festival.json': { id: 'festival', title: 'Harbor festival', fixed: false, start: at('10:00', '2027-04-03'), end: at('18:00', '2027-04-04'), place: GREEN, alternatives: [{ title: 'Gull Point walk', place: GULL }] },
  '/plan/gull.json': SPOT,
  '/plan/hollow.json': { id: 'hollow', title: 'Hollow Creek viewpoint', kind: 'spot', fixed: false, start: at('11:30', '2027-04-03'), place: HOLLOW },
  '/plan/lunch.json': { id: 'lunch', title: 'Lunch at Cliffside Diner', kind: 'meal', fixed: false, start: at('13:00', '2027-04-03'), end: at('14:00', '2027-04-03'), place: DINER, piece: PIECES.diner },
  '/plan/light.json': { id: 'light', title: 'Test Lighthouse', fixed: false, start: at('15:00', '2027-04-03'), end: at('16:00', '2027-04-03'), place: LIGHT, alternatives: [{ title: 'Hollow Creek walk', place: HOLLOW }] },
  '/plan/dinner.json': { id: 'dinner', title: 'Dinner at Harbor Grill', fixed: false, start: at('19:00', '2027-04-03'), place: GRILL, booking: '/trip/bookings/dinner.json' },
  '/bookings/dinner.json': { id: 'dinner', kind: 'restaurant', status: 'confirmed', source: '/files/dinner.pdf', title: 'Harbor Grill', start: at('19:00', '2027-04-03'), place: GRILL },
  '/plan/stars.json': { id: 'stars', title: 'Stargazing at the lookout', fixed: false, start: at('22:00', '2027-04-03'), end: at('00:30', '2027-04-04'), place: LOOKOUT },
  '/plan/dune.json': { id: 'dune', title: 'Lunch at Dune Café', kind: 'meal', fixed: false, start: at('12:00', '2027-04-04'), end: at('13:00', '2027-04-04'), place: DUNE },
};
/** What Saturday lacks at first, as the tap sends it (the plan's names quoted), and as the button's line says it. */
const SAT_ASKS = 'Still missing: what Shiori says at "Harbor festival", "Test Lighthouse", "Dinner at Harbor Grill", and "Stargazing at the lookout"; other places for "Lunch at Cliffside Diner" and "Stargazing at the lookout".';
const SAT_LACKS = 'Still missing: what Shiori says at Harbor festival, Test Lighthouse, Dinner at Harbor Grill, and Stargazing at the lookout; other places for Lunch at Cliffside Diner and Stargazing at the lookout.';
/** Her result for the piece she writes on the stargazing in her turn: it still has no other places. */
const STARS_PATCHED = 'Patched /trip/plan/stars.json. It still has no other places: patch them in before your closing, or name it in your closing, and why.';

test("Prepare this day's gaps (the user's U312): a prepared day marks a meal or stop with no piece and one with no other places where their lines would be, a booked meal for its piece alone, never a stop with a start and no end time (the inn, say) or a spot, nor a day nobody prepared; a stop that ends after midnight or on another day is marked as her write's result says (the item as stored, not its row's view), on its start row and never on its end row; the button's line on a prepared day, and the line its tap sends, name what is still missing ahead, by name, in one sentence for both kinds or one for each alone, and are plain on a day with nothing missing ahead or not prepared; a day whose only prepared content is other places counts as prepared", async ({ page }) => {
  const done = sse(anthropicToolReply([{ name: 'speak', input: { text: 'Done.' } }, sleep]));
  const stars = sse(anthropicToolReply([{ name: 'patch', input: { path: '/trip/plan/stars.json', changes: { piece: PIECES.sunset } } }, { name: 'speak', input: { text: 'Done.' } }, sleep]));
  const server = await startModelServer({ '/b/v1/messages': [done, stars, done] });
  try {
    await page.clock.install({ time: new Date(iso('12:00')) });
    await modelSetUp(page, server.origin, 'Test coast', { dates: PREP_DATES });
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    await writeRecords(page, trip, { write: GAPS });
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}/plan`);
    const day = page.getByRole('tabpanel');
    const gaps = (/** @type {string} */ title) => day.locator('.plan-row', { hasText: title }).locator('.gap');
    const prepare = day.getByRole('button', { name: 'Prepare this day' });
    /** Taps Prepare this day on a tab, then back to the Itinerary once her turn (the nth request) is over. @param {string} tab @param {number} n */
    const tap = async (tab, n) => {
      await page.getByRole('tab', { name: tab }).click();
      await prepare.click();
      await expect(page.locator('.talk-head')).toBeVisible();
      await expect.poll(() => server.bodies('/b/v1/messages').length).toBe(n);
      await expect(page.locator('.talk-label')).toHaveText('Tap to talk');
      await expect(page.getByRole('button', { name: 'Stop Shiori' })).toBeHidden(); // her turn is over: the label alone reads "Tap to talk" while she thinks too
      await page.locator('.talk-head').getByRole('link', { name: 'Itinerary' }).click();
    };

    const line = day.locator('.prepare-day .sub');

    // Today: prepared (the walk has its piece); breakfast, over, is marked with both; the walk, which has a piece and other places, with neither; the
    // button's line as on any day, nothing ahead missing.
    await expect(page.getByRole('tab', { name: 'Fri, Apr 2' })).toHaveAttribute('aria-selected', 'true');
    await expect(gaps('Breakfast at Quay Café')).toHaveText(['Nothing to say here yet', 'No other places']);
    await expect(day.locator('.plan-row', { hasText: 'Kestrel Bridge walk' })).toHaveCount(1);
    await expect(gaps('Kestrel Bridge walk')).toHaveCount(0);
    await expect(day.locator('.plan-row', { hasText: 'Kestrel Bridge walk' }).locator('.others-line')).toHaveText('1 other place');
    await expect(line).toHaveText(PREPARE_LINE);
    // Saturday: lunch has its piece, not other places; the lighthouse its other places, not a piece; the booked dinner no piece, and is never asked for
    // other places; the festival (to Sunday) no piece, and the stargazing (to 00:30) nothing, on their start rows, as the items stored; nothing under the
    // inn or the spots.
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await expect(gaps('Lunch at Cliffside Diner')).toHaveText(['No other places']);
    await expect(gaps('Test Lighthouse')).toHaveText(['Nothing to say here yet']);
    await expect(day.locator('.plan-row', { hasText: 'Test Lighthouse' }).locator('.others-line')).toHaveText('1 other place');
    await expect(gaps('Dinner at Harbor Grill')).toHaveText(['Nothing to say here yet']);
    await expect(gaps('Harbor festival')).toHaveText(['Nothing to say here yet']);
    await expect(gaps('Stargazing at the lookout')).toHaveText(['Nothing to say here yet', 'No other places']);
    for (const title of ['Harbor Test Inn', 'Gull Point', 'Hollow Creek viewpoint']) {
      await expect(day.locator('.plan-row', { hasText: title }), title).toHaveCount(1);
      await expect(gaps(title), title).toHaveCount(0);
    }
    await expect(day.locator('.gap')).toHaveCount(6);
    // The button's line: what the tap will ask for, first.
    await expect(line).toHaveText(`${SAT_LACKS} ${KEEP}`);
    // Sunday: nobody prepared it; its lunch, with nothing, has no marks, nor the festival's and the stargazing's ends; the line as on any day.
    await page.getByRole('tab', { name: 'Sun, Apr 4' }).click();
    await expect(day.locator('.plan-row', { hasText: 'Lunch at Dune Café' })).toHaveCount(1);
    await expect(day.locator('.gap')).toHaveCount(0);
    await expect(line).toHaveText(PREPARE_LINE);

    // The button on each: today names nothing (breakfast is over), Saturday its gaps, Sunday nothing (not prepared). On Saturday she writes the stargazing's
    // piece, and her result says it still has no other places.
    await tap('Fri, Apr 2', 1);
    await tap('Sat, Apr 3', 2);
    await tap('Sun, Apr 4', 3);
    const lines = ['Please prepare Fri, Apr 2 for us.', `Please prepare Sat, Apr 3 for us. ${SAT_ASKS}`, 'Please prepare Sun, Apr 4 for us.'];
    expect(await userLines(page, trip)).toEqual(lines);
    // Each reached her as the traveller's own line, the last message of its request.
    expect(server.bodies('/b/v1/messages').map((/** @type {any} */ b) => lines.findIndex((l) => JSON.stringify(b.messages.at(-1)).includes(inJson(l))))).toEqual([0, 1, 2]);
    expect(JSON.stringify(server.bodies('/b/v1/messages')[2].messages)).toContain(STARS_PATCHED);
    // The Itinerary and the button's line agree with her result: the stargazing lacks only its other places.
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await expect(gaps('Stargazing at the lookout')).toHaveText(['No other places']);
    await expect(line).toHaveText(`Still missing: what Shiori says at Harbor festival, Test Lighthouse, and Dinner at Harbor Grill; other places for Lunch at Cliffside Diner and Stargazing at the lookout. ${KEEP}`);

    // One kind alone, one sentence each: the pieces written (other places still missing for the lunch and the stargazing); then those two given other
    // places and the lighthouse's piece taken off (only its piece missing).
    await writeRecords(page, trip, { patch: { '/plan/festival.json': { piece: PIECES.harbor }, '/plan/light.json': { piece: PIECES.hollow }, '/plan/dinner.json': { piece: PIECES.diner } } });
    await page.reload();
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await expect(line).toHaveText(`Still missing: other places for Lunch at Cliffside Diner and Stargazing at the lookout. ${KEEP}`);
    const others = { alternatives: [{ title: 'Gull Point walk', place: GULL }] };
    await writeRecords(page, trip, { patch: { '/plan/lunch.json': others, '/plan/stars.json': others, '/plan/light.json': { piece: null } } });
    await page.reload();
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await expect(line).toHaveText(`Still missing: what Shiori says at Test Lighthouse. ${KEEP}`);
    await expect(day.locator('.gap')).toHaveText(['Nothing to say here yet']);

    // An end row is never marked, nor named, whatever the day: Sunday, once its dune lunch has a piece (so it is a prepared day), shows the festival's
    // and the stargazing's "Ends ·" rows bare, one mark (the lunch's other places) and the line for the lunch alone. Both items lack their piece and
    // other places again first, as stored, so a reader that asked an end row (they share the item's path) would mark it and name it: only their start
    // rows, on Saturday, stand for them.
    const bare = { piece: null, alternatives: [] };
    await writeRecords(page, trip, { patch: { '/plan/dune.json': { piece: PIECES.market }, '/plan/festival.json': bare, '/plan/stars.json': bare } });
    await page.reload();
    await page.getByRole('tab', { name: 'Sun, Apr 4' }).click();
    for (const title of ['Ends · Harbor festival', 'Ends · Stargazing at the lookout']) {
      await expect(day.locator('.plan-row', { hasText: title }), title).toHaveCount(1);
      await expect(gaps(title), title).toHaveCount(0);
    }
    await expect(day.locator('.gap')).toHaveText(['No other places']);
    await expect(line).toHaveText(`Still missing: other places for Lunch at Dune Café. ${KEEP}`);

    // A day whose only prepared content is other places is a prepared day too (the final review): the dune lunch has them and no piece, so it is marked for
    // its piece and the line names it, as her write's result does; no stop is numbered (a piece numbers).
    await writeRecords(page, trip, { patch: { '/plan/dune.json': { piece: null, alternatives: [{ title: 'Lunch at Harbor Grill', place: GRILL }] } } });
    await page.reload();
    await page.getByRole('tab', { name: 'Sun, Apr 4' }).click();
    await expect(day.locator('.plan-row', { hasText: 'Lunch at Dune Café' }).locator('.others-line')).toHaveText('1 other place');
    await expect(day.locator('.gap')).toHaveText(['Nothing to say here yet']);
    await expect(line).toHaveText(`Still missing: what Shiori says at Lunch at Dune Café. ${KEEP}`);
    await expect(day.locator('.plan-row .stop-n')).toHaveCount(0);
    // Taken away again, nothing on Sunday is prepared: no marks and the plain line.
    await writeRecords(page, trip, { patch: { '/plan/dune.json': { alternatives: [] } } });
    await page.reload();
    await page.getByRole('tab', { name: 'Sun, Apr 4' }).click();
    await expect(day.locator('.plan-row', { hasText: 'Lunch at Dune Café' })).toHaveCount(1);
    await expect(day.locator('.gap')).toHaveCount(0);
    await expect(line).toHaveText(PREPARE_LINE);
  } finally {
    await server.stop();
  }
});

test("Prepare this day: an Itinerary opened while she works draws what she wrote once her turn ends, without leaving it; with GPS off, the screen is kept on while she works and let go when her turn ends (plan ahead, part 4; the user's U272)", async ({ page }) => {
  const sse = (/** @type {any[]} */ calls) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply(calls) });
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  const server = await startModelServer({ '/b/v1/messages': [
    { ...sse([{ name: 'write', input: { path: '/trip/plan/gull.json', content: SPOT } }]), until: held }, // her write comes once the Itinerary is open
    sse([{ name: 'speak', input: { text: 'Saturday is prepared.' } }, sleep]),
  ] });
  try {
    await fakeWakeLock(page);
    await page.clock.install({ time: new Date(iso('12:00')) });
    await modelSetUp(page, server.origin, 'Test coast', { dates: PREP_DATES });
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    await writeRecords(page, trip, { write: PREP });
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}/plan`);
    await expect(page.locator('.live-chip')).toHaveText('GPS off');
    expect(await screenHeld(page)).toBe(false);
    const day = page.getByRole('tabpanel');
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await day.getByRole('button', { name: 'Prepare this day' }).click();
    await expect(page.locator('.halves-sign .chip')).toHaveText('Thinking…');
    await expect.poll(() => server.bodies('/b/v1/messages').length).toBe(1);
    await expect.poll(() => screenHeld(page), 'held while she works on their line').toBe(true);
    // The Itinerary, opened while she works: Saturday as it was.
    await page.locator('.talk-head').getByRole('link', { name: 'Itinerary' }).click();
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await expect(day).toContainText('Lunch at Cliffside Diner');
    await expect(day.locator('.plan-row', { hasText: 'Gull Point' })).toHaveCount(0);
    // She writes the spot and ends her turn: the Itinerary shows it, numbered, on the tab picked, with no move.
    release();
    await expect(page.locator('.talk-label')).toHaveText('Tap to talk');
    await expect(page.getByRole('button', { name: 'Stop Shiori' })).toBeHidden(); // her turn is over: the label alone reads "Tap to talk" while she thinks too
    await expect(day.locator('.plan-row', { hasText: 'Gull Point' }).getByRole('button', { name: 'Added by Shiori · Undo' })).toBeVisible();
    await expect(day.locator('.plan-row .stop-n')).toHaveText(['1', '2', '3']);
    await expect(page.getByRole('tab', { name: 'Sat, Apr 3' })).toHaveAttribute('aria-selected', 'true');
    expect(new URL(page.url()).hash).toBe(`#/trip/${encodeURIComponent(trip)}/plan`);
    expect(server.bodies('/b/v1/messages')).toHaveLength(2);
    await expect.poll(() => screenHeld(page), 'let go when her turn ends').toBe(false);
  } finally {
    release();
    await server.stop();
  }
});

test("an Itinerary on screen while she is idle draws what she wrote once a turn begun from outside it ends (a line sent through agent.send, with no move), on the tab picked (plan ahead, part 4)", async ({ page }) => {
  const sse = (/** @type {any[]} */ calls) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply(calls) });
  const server = await startModelServer({ '/b/v1/messages': [
    sse([{ name: 'write', input: { path: '/trip/plan/gull.json', content: SPOT } }]),
    sse([{ name: 'speak', input: { text: 'Saturday is prepared.' } }, sleep]),
  ] });
  try {
    await page.clock.install({ time: new Date(iso('12:00')) });
    await modelSetUp(page, server.origin, 'Big Sur');
    const other = await anotherTrip(page);
    await catchAgent(page); // the page's agent, from the open the move to the other trip's Itinerary makes
    await goToHash(page, `#/trip/${encodeURIComponent(other)}/plan`);
    const day = page.getByRole('tabpanel');
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await expect(day).toContainText('Lunch at Cliffside Diner');
    await expect(day.locator('.plan-row', { hasText: 'Gull Point' })).toHaveCount(0);
    await expect(page.locator('.talk-label')).toHaveText('Tap to talk');
    await expect(page.getByRole('button', { name: 'Stop Shiori' })).toBeHidden(); // her turn is over: the label alone reads "Tap to talk" while she thinks too
    // A line from outside the screen: no tap on it, no move.
    await page.evaluate((line) => /** @type {any} */ (window).agent.send(line), SAT);
    await expect.poll(() => server.bodies('/b/v1/messages').length).toBe(2);
    await expect(day.locator('.plan-row', { hasText: 'Gull Point' }).getByRole('button', { name: 'Added by Shiori · Undo' })).toBeVisible();
    await expect(day.locator('.plan-row .stop-n')).toHaveText(['1', '2', '3']);
    await expect(page.getByRole('tab', { name: 'Sat, Apr 3' })).toHaveAttribute('aria-selected', 'true');
    expect(new URL(page.url()).hash).toBe(`#/trip/${encodeURIComponent(other)}/plan`);
  } finally {
    await server.stop();
  }
});

test("an Itinerary on screen is drawn again only for a turn of hers that changed what it shows: a turn that wrote nothing draws nothing, one that writes a spot draws once, when it ends, on the tab picked, and her rename of the trip shows in the crumb (plan ahead, part 4)", async ({ page }) => {
  const sse = (/** @type {any[]} */ calls) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply(calls) });
  const server = await startModelServer({ '/b/v1/messages': [
    sse([{ name: 'speak', input: { text: 'Saturday looks good as it is.' } }, sleep]),
    sse([{ name: 'write', input: { path: '/trip/plan/gull.json', content: SPOT } }]),
    sse([{ name: 'speak', input: { text: 'Saturday is prepared.' } }, sleep]),
    sse([{ name: 'patch', input: { path: '/trip/trip.json', changes: { title: 'Test coast north' } } }]),
    sse([{ name: 'speak', input: { text: 'Renamed.' } }, sleep]),
  ] });
  try {
    await page.clock.install({ time: new Date(iso('12:00')) });
    await modelSetUp(page, server.origin, 'Big Sur');
    const other = await anotherTrip(page);
    await catchAgent(page);
    await goToHash(page, `#/trip/${encodeURIComponent(other)}/plan`);
    const day = page.getByRole('tabpanel');
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await expect(day).toContainText('Lunch at Cliffside Diner');
    await expect(page.locator('.talk-label')).toHaveText('Tap to talk');
    await expect(page.getByRole('button', { name: 'Stop Shiori' })).toBeHidden(); // her turn is over: the label alone reads "Tap to talk" while she thinks too
    // Every screen put on the page from here on.
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      w.screens = 0;
      new MutationObserver((ms) => { for (const m of ms) w.screens += [...m.addedNodes].filter((n) => n instanceof Element && n.classList.contains('screen')).length; })
        .observe(/** @type {HTMLElement} */ (document.getElementById('view')), { childList: true });
    });
    const screens = () => page.evaluate(() => /** @type {any} */ (window).screens);
    const said = (/** @type {string} */ line) => page.evaluate((l) => /** @type {any} */ (window).agent.send(l), line);
    const idle = () => page.evaluate(() => /** @type {any} */ (window).agent.idle());
    // A turn that writes nothing.
    await said('How does Saturday look?');
    await expect.poll(() => server.bodies('/b/v1/messages').length).toBe(1);
    await idle();
    // A turn that writes the spot: drawn once, when it ends.
    await said(SAT);
    await expect.poll(() => server.bodies('/b/v1/messages').length).toBe(3);
    await expect(day.locator('.plan-row', { hasText: 'Gull Point' }).getByRole('button', { name: 'Added by Shiori · Undo' })).toBeVisible();
    await idle();
    expect(await screens()).toBe(1);
    await expect(page.getByRole('tab', { name: 'Sat, Apr 3' })).toHaveAttribute('aria-selected', 'true');
    // Her rename of the trip (its record, /trip.json): the crumb says the new name.
    await said('Please call this trip Test coast north.');
    await expect(page.locator('.crumbs')).toContainText('Test coast north');
    await idle();
    expect(await screens()).toBe(2);
    expect(new URL(page.url()).hash).toBe(`#/trip/${encodeURIComponent(other)}/plan`);
  } finally {
    await server.stop();
  }
});

test("a press held on an Itinerary's row while a turn of hers that wrote ends: the screen waits for its release, which opens that row's details, and the spot is there on coming back (plan ahead, part 4)", async ({ page }) => {
  const sse = (/** @type {any[]} */ calls) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply(calls) });
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  const server = await startModelServer({ '/b/v1/messages': [
    { ...sse([{ name: 'write', input: { path: '/trip/plan/gull.json', content: SPOT } }]), until: held }, // her write comes once the press is down
    sse([{ name: 'speak', input: { text: 'Saturday is prepared.' } }, sleep]),
  ] });
  try {
    await page.clock.install({ time: new Date(iso('12:00')) });
    await modelSetUp(page, server.origin, 'Big Sur');
    const other = await anotherTrip(page);
    await catchAgent(page);
    await goToHash(page, `#/trip/${encodeURIComponent(other)}/plan`);
    const day = page.getByRole('tabpanel');
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await expect(day).toContainText('Lunch at Cliffside Diner');
    await page.evaluate((line) => /** @type {any} */ (window).agent.send(line), SAT);
    await expect.poll(() => server.bodies('/b/v1/messages').length).toBe(1);
    // A mouse press on lunch's row, held while she writes the spot and her turn ends.
    await day.locator('.plan-row', { hasText: 'Lunch at Cliffside Diner' }).getByRole('link').first().hover(); // in view, not under the dock
    await page.mouse.down();
    release();
    await expect.poll(() => server.bodies('/b/v1/messages').length).toBe(2);
    await page.evaluate(() => /** @type {any} */ (window).agent.idle());
    await page.waitForTimeout(1500); // three of the shell's half-second looks: drawn by now, were it not held
    await expect(day.locator('.plan-row', { hasText: 'Gull Point' })).toHaveCount(0);
    await page.mouse.up();
    await expect(page.getByRole('heading', { level: 1, name: 'Lunch at Cliffside Diner' })).toBeVisible();
    await page.goBack();
    await expect(day.locator('.plan-row', { hasText: 'Gull Point' }).getByRole('button', { name: 'Added by Shiori · Undo' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Sat, Apr 3' })).toHaveAttribute('aria-selected', 'true');
  } finally {
    release();
    await server.stop();
  }
});

test("Prepare this day with two halves: Koe passes the line on, the sign's Stop ends Kokoro's turn, wakes no Koe and keeps the spot she wrote, and the button again goes on with both lines and the spot in Kokoro's request (plan ahead, part 4)", async ({ page }) => {
  const sse = (/** @type {any[]} */ calls) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply(calls) });
  const never = new Promise(() => {});
  const llm = await startModelServer({
    // Koe by what it is told last: a line of the traveller's, or the Stop.
    '/koe/v1/messages': (/** @type {any} */ body) => {
      const last = JSON.stringify(body?.messages?.at(-1) ?? '');
      if (last.includes('Kokoro was stopped')) return sse([{ name: 'speak', input: { text: "Okay, I've stopped." } }, sleep]);
      if (last.includes('Please prepare')) return sse([{ name: 'speak', input: { text: 'On it.' } }, { name: 'tell_kokoro', input: { text: 'The traveller wants Saturday prepared.' } }, sleep]);
      return sse([sleep]);
    },
    // Kokoro: the spot, then held until the Stop; with the second line, done.
    '/kokoro/v1/messages': (/** @type {any} */ body) => {
      if (times(body, SAT) >= 2) return sse([sleep]);
      if (JSON.stringify(body?.messages ?? []).includes('/trip/plan/gull.json')) return { ...sse([sleep]), until: never };
      return sse([{ name: 'write', input: { path: '/trip/plan/gull.json', content: SPOT } }]);
    },
  });
  try {
    await page.clock.install({ time: new Date(iso('12:00')) });
    await koeSetUp(page, llm.origin, 'Test coast');
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    await writeRecords(page, trip, { write: PREP });
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}/plan`);
    const day = page.getByRole('tabpanel');
    const prepare = day.getByRole('button', { name: 'Prepare this day' });
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await prepare.click();
    await expect(page.locator('.convo .shiori p').first()).toHaveText('On it.');
    const sign = page.getByRole('status').filter({ hasText: /^(Thinking…|Working on|Sending…|Waiting)/ });
    await expect(sign).toBeVisible();
    await expect.poll(() => llm.bodies('/kokoro/v1/messages').some((/** @type {any} */ b) => JSON.stringify(b.messages).includes('/trip/plan/gull.json'))).toBe(true);
    // Koe passed the line on: Kokoro's first request holds the traveller's line; Koe's note reaches Kokoro too (with it, or as it works).
    const kokoro = llm.bodies('/kokoro/v1/messages').map((/** @type {any} */ b) => JSON.stringify(b.messages));
    expect(kokoro[0]).toContain(JSON.stringify(`[the user chose] "${SAT}"`).slice(1, -1));
    expect(kokoro.some((m) => m.includes(JSON.stringify('[Koe notes] "The traveller wants Saturday prepared."').slice(1, -1)))).toBe(true);
    const koeAsked = llm.bodies('/koe/v1/messages').length;
    await pressStop(page);
    await expect(sign).toBeHidden();
    // A Stop means quiet: Koe's note "Kokoro was stopped" is written for its next turn and wakes nothing.
    await page.waitForTimeout(500);
    expect(llm.bodies('/koe/v1/messages').length).toBe(koeAsked);
    await expect(page.locator('.convo .shiori p').last()).toHaveText('On it.');
    await page.locator('.talk-head').getByRole('link', { name: 'Itinerary' }).click();
    await page.getByRole('tab', { name: 'Sat, Apr 3' }).click();
    await expect(day.locator('.plan-row', { hasText: 'Gull Point' }).getByRole('button', { name: 'Added by Shiori · Undo' })).toBeVisible();
    const before = llm.bodies('/kokoro/v1/messages').length;
    await prepare.click();
    await expect.poll(() => llm.bodies('/kokoro/v1/messages').slice(before).some((/** @type {any} */ b) => times(b, SAT) >= 2 && JSON.stringify(b.messages).includes('/trip/plan/gull.json')), { timeout: 20_000 }).toBe(true);
    await expect(sign).toBeHidden();
  } finally {
    await llm.stop();
  }
});

/** Another trip with PREP's dates and plan, made as the app makes one, not opened. @param {import('@playwright/test').Page} page @returns {Promise<string>} its id */
async function anotherTrip(page) {
  const other = await page.evaluate(async (dates) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { Workspace } = await load('/src/core/workspace.js');
    const { createTrip } = await load('/src/core/scopes.js');
    const store = await createIdbStore();
    try {
      return /** @type {string} */ (await createTrip(new Workspace(store), { title: 'Test coast', ...dates }));
    } finally {
      store.close();
    }
  }, PREP_DATES);
  await writeRecords(page, other, { write: PREP });
  return other;
}

test("Prepare this day on another trip's Itinerary after its open failed: the tap tries the open again, says so again, and sends nothing to either trip (plan ahead, part 4)", async ({ page }) => {
  const server = await startModelServer({ '/b/v1/messages': [{ status: 200, type: 'text/event-stream', body: anthropicToolReply([sleep]) }] });
  try {
    await page.clock.install({ time: new Date(iso('12:00')) });
    await modelSetUp(page, server.origin, 'Big Sur');
    const open = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    const other = await anotherTrip(page);
    const tried = await breakOpen(page);
    await goToHash(page, `#/trip/${encodeURIComponent(other)}/plan`);
    await expect(page.getByRole('heading', { level: 1, name: 'Itinerary' })).toBeVisible();
    await expect(page.getByText("That conversation didn't open").first()).toBeVisible();
    await expect.poll(tried).toBe(1);
    await page.getByRole('tabpanel').getByRole('button', { name: 'Prepare this day' }).click();
    await expect.poll(tried).toBe(2);
    // Said again: the second card folds into the first's, counted.
    await expect(page.getByText("That conversation didn't open (2)")).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Itinerary' })).toBeVisible(); // still here: nothing was sent
    expect(await userLines(page, open)).toEqual([]);
    expect(await userLines(page, other)).toEqual([]);
    expect(server.bodies('/b/v1/messages')).toHaveLength(0);
  } finally {
    await server.stop();
  }
});

test("Prepare this day while the Itinerary's trip is still opening and the traveller opens another conversation: the line stays in the Itinerary's trip, never the other, and the screen doesn't move to the other's conversation (plan ahead, part 4)", async ({ page }) => {
  const server = await startModelServer({ '/b/v1/messages': [{ status: 200, type: 'text/event-stream', body: anthropicToolReply([sleep]) }] });
  try {
    await page.clock.install({ time: new Date(iso('12:00')) });
    await modelSetUp(page, server.origin, 'Big Sur');
    const first = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    const other = await anotherTrip(page);
    // The move to the other trip's Itinerary doesn't open its conversation (as when that open failed); the tap's open does, and before it is done the
    // traveller opens the first trip's conversation again, which supersedes it.
    await page.evaluate(async (back) => {
      const { Halves } = await import(/** @type {string} */ ('/src/core/agent/halves.js'));
      const open = Halves.prototype.open;
      let tries = 0;
      Halves.prototype.open = function (/** @type {any} */ trip, /** @type {any} */ o) {
        if (++tries === 1) return Promise.reject(new Error('The store failed.'));
        Halves.prototype.open = open;
        const opening = open.call(this, trip, o);
        open.call(this, back).catch(() => {});
        return opening;
      };
    }, first);
    await goToHash(page, `#/trip/${encodeURIComponent(other)}/plan`);
    await expect(page.getByText("That conversation didn't open").first()).toBeVisible();
    await page.getByRole('tabpanel').getByRole('button', { name: 'Prepare this day' }).click();
    const line = 'Please prepare Fri, Apr 2 for us.';
    await expect.poll(() => userLines(page, other)).toEqual([line]);
    expect(await userLines(page, first)).toEqual([]);
    expect(server.bodies('/b/v1/messages')).toHaveLength(0);
    // The open that overtook the tap's is the traveller's own move: the tap takes them nowhere (the move, made before the line is written, would show by now).
    expect(new URL(page.url()).hash).toBe(`#/trip/${encodeURIComponent(other)}/plan`);
  } finally {
    await server.stop();
  }
});

// The new words in each language annai's screens are in (localization design: what ships is l10n/<tag>.json). Today, prepared, also has a tea with its
// piece and no other places and a walk with other places and no piece, both ahead (Prepare this day's gaps, the user's U312).
const WORDS_GAPS = {
  '/plan/tea.json': { id: 'tea', title: 'Tea at Test Tea House', kind: 'meal', fixed: false, start: at('16:00'), place: { name: 'Test Tea House', ...south(25_000) }, piece: PIECES.diner },
  // Its name has a sentence's end inside: the line sent has it whole.
  '/plan/cove.json': { id: 'cove', title: 'Test Cove walk. Low tide', fixed: false, start: at('17:00'), end: at('17:30'), place: { name: 'Test Cove', ...south(35_000) }, alternatives: [{ title: 'Test Dunes walk', place: { name: 'Test Dunes', ...south(36_000) } }] },
};
for (const tag of ['ja', 'zh-Hans', 'zh-Hant']) {
  test(`plan ahead's words in ${tag}: the item's section, Say it, a spot's kind, "Not heard" and a piece's line in the conversation; Prepare this day, its line, and the traveller's line it sends, in their language when they speak it (part 4), with what is still missing marked, said first in the button's line and named in the line it sends, both kinds in one sentence or each alone (U312)`, async ({ page }) => {
    const words = /** @type {Record<string, string>} */ (JSON.parse(readFileSync(new URL(`../../l10n/${tag}.json`, import.meta.url), 'utf8')));
    /** A word of annai's in this language. @param {string} en @param {string} [context] */
    const w = (en, context) => {
      const got = words[key(en, context)];
      expect(got, en).toBeTruthy();
      return got;
    };
    await page.addInitScript((t) => { try { localStorage.setItem('annai.ui', t); } catch { /* storage blocked */ } }, tag);
    await page.clock.install({ time: new Date(iso('12:00')) });
    await openApp(page, '#/trips');
    const trip = await happeningTrip(page, 'Test coast');
    await writeRecords(page, trip, { write: { ...PLAN, ...WORDS_GAPS } });
    await writeEvent(page, trip, { type: 'reminder', data: { watch: 'plan:kestrel:near', text: PIECES.kestrel, prepared: { path: '/trip/plan/kestrel.json', title: 'Kestrel Bridge' }, aloud: true } });
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
    const day = page.getByRole('tabpanel');
    await expect(day.locator('.plan-row', { hasText: 'Harbor Test Inn' }).locator('.not-heard')).toHaveText(w('Not heard'));
    await day.getByRole('link', { name: /Kestrel Bridge/ }).click();
    const section = page.locator('.piece-section');
    await expect(section.getByRole('heading', { level: 2 })).toHaveText(w('What Shiori says here'));
    await expect(section.getByRole('button')).toHaveText(w('Say it'));
    await expect(page.getByText(w('Along the way'))).toBeVisible();
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/talk`);
    await expect(page.locator('.convo li.line-piece .line-label')).toHaveText(w('Prepared by Shiori for {0} · said aloud').replace('{0}', 'Kestrel Bridge'));
    // Part 4: today's tab has Prepare this day and its line; the traveller speaks the screens' language, so the line it sends is in it, with the day as
    // the tab names it.
    await page.evaluate(async (tag) => {
      const load = (/** @type {string} */ url) => import(url);
      const { createIdbStore } = await load('/src/core/store-idb.js');
      const { Workspace } = await load('/src/core/workspace.js');
      const { updateAppSettings } = await load('/src/core/settings.js');
      const store = await createIdbStore();
      await updateAppSettings(new Workspace(store), { languages: { spoken: [tag] } });
      store.close();
    }, { ja: 'ja', 'zh-Hans': 'zh', 'zh-Hant': 'zh-Hant' }[tag]); // the Languages list's ids
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
    // What the tea and the walk still lack, marked; the button's line says it first, and the line its tap sends names both after the day's sentence (no
    // space between sentences in Japanese and Chinese).
    await expect(day.locator('.plan-row', { hasText: 'Test Tea House' }).locator('.gap')).toHaveText([w('No other places')]);
    await expect(day.locator('.plan-row', { hasText: 'Test Cove walk' }).locator('.gap')).toHaveText([w('Nothing to say here yet')]);
    const gaps = w('Still missing: what Shiori says at {0}; other places for {1}.');
    const both = gaps.replace('{0}', 'Test Cove walk. Low tide').replace('{1}', 'Tea at Test Tea House');
    // In the line a tap sends, the plan's names are quoted.
    const asked = gaps.replace('{0}', '"Test Cove walk. Low tide"').replace('{1}', '"Tea at Test Tea House"');
    const line = day.locator('.prepare-day .sub');
    await expect(line).toHaveText(`${both}${w('Keep annai on screen until Shiori is done.')}`);
    const label = String(await page.getByRole('tab', { selected: true }).textContent());
    await day.getByRole('button', { name: w('Prepare this day') }).click();
    const sent = `${w('Please prepare {0} for us.').replace('{0}', label)}${asked}`;
    await expect(page.locator('.convo .you p')).toHaveText([sent]);
    await expect.poll(() => userLines(page, trip)).toEqual([sent]);
    // One kind alone, in three writes: the walk's piece written (the tea still lacks other places); the tea's other places written and the walk's piece
    // taken off (the walk lacks its piece); the walk's piece written again, so nothing is missing and the line is the day's.
    for (const [patch, said] of /** @type {[Record<string, any>, string][]} */ ([
      [{ '/plan/cove.json': { piece: PIECES.kestrel } }, `${w('Still missing: other places for {0}.').replace('{0}', 'Tea at Test Tea House')}${w('Keep annai on screen until Shiori is done.')}`],
      [{ '/plan/cove.json': { piece: null }, '/plan/tea.json': { alternatives: [{ title: 'Test Dunes café', place: { name: 'Test Dunes', ...south(36_000) } }] } }, `${w('Still missing: what Shiori says at {0}.').replace('{0}', 'Test Cove walk. Low tide')}${w('Keep annai on screen until Shiori is done.')}`],
      [{ '/plan/cove.json': { piece: PIECES.kestrel } }, w("Shiori adds spots on the way, what she says at each stop, and other places for meals and stops. Keep annai on screen until she's done.")],
    ])) {
      await writeRecords(page, trip, { patch });
      await page.goto('/#/trips'); // away and back: the Itinerary is drawn again
      await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
      await expect(line).toHaveText(said);
    }
  });
}

// Plan ahead, part 5: her voice made ahead (docs/superpowers/specs/2026-12-07-plan-ahead-5-clips-design.md, §Tests). Neither engine here names its
// connection (Chrome names it on Android, src/ui/platform.js connectionOf; this Chromium on Linux gives no type though it emulates a Pixel 7; WebKit
// has none), so annai reads it as one the browser doesn't name, where its own downloads go by themselves (Q-CN 1: the user's U298).
/** Every sound the page started, by its size in bytes (the unlock's silent clip is a blob too, a smaller one). @param {import('@playwright/test').Page} page */
const played = (page) => page.evaluate(() => /** @type {number[]} */ (/** @type {any} */ (window).played));
/** The kept clips' paths in a trip, as the page's store has them. @param {import('@playwright/test').Page} page @param {string} trip */
const keptClips = (page, trip) => page.evaluate(async (trip) => {
  const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
  const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
  const store = await createIdbStore();
  const files = await new Workspace(store).list(trip, '/offline/voice/');
  store.close();
  return files.map((/** @type {any} */ f) => f.path).sort();
}, trip);

test("her voice made ahead: a day's pieces kept in the first voice, said from the phone with no request after a reload with annai's server gone, Say it and a spot never passed before included; a patched piece made again; none in a Backup; with the phone's own voice first none is made and the kept ones stay, played again with no request once the provider's voice is first again (plan ahead, part 5; chief's C566)", async ({ page, context }, testInfo) => {
  test.setTimeout(240_000);
  // annai from a server of the test's own, so annai's own origin can go for real by stopping it (WebKit's offline mode also blocks what the service
  // worker answers). The stand-in voice is another server, left running.
  const port = 8861 + testInfo.parallelIndex;
  const routes = /** @type {Record<string, any>} */ ({ '/voice/audio/speech': wav });
  /** @type {{ origin: string, stop: () => Promise<void> } | undefined} */
  let app;
  /** @type {Awaited<ReturnType<typeof startModelServer>> | undefined} */
  let server;
  try {
    app = await startServer(port);
    server = await startModelServer(routes);
    const voices = server;
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      w.played = [];
      /** @type {Map<string, number>} */
      const sizes = new Map();
      const make = URL.createObjectURL;
      URL.createObjectURL = (/** @type {any} */ b) => {
        const url = make(b);
        sizes.set(url, b?.size ?? -1);
        return url;
      };
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        w.played.push(sizes.get(this.src) ?? -1);
        return play.call(this);
      };
    });
    /** The kept clip, as the stand-in voice made it: its WAV's bytes. */
    const CLIP = wav.body.length;
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: HARBOR.lat, longitude: HARBOR.lng, accuracy: 10 });
    await page.clock.install({ time: new Date(iso('12:00')) });
    await page.goto(`${app.origin}/#/models`);
    await expect(page.locator('main.view > *')).toBeVisible({ timeout: 30_000 });
    await waitForServiceWorker(page);
    await speechOut(page, voices.origin);
    await goToHash(page, '#/voice');
    await page.getByRole('radio', { name: 'On', exact: true }).check();
    await expect(page.getByText('Voice is on.')).toBeVisible();
    await goToHash(page, '#/trips');
    const trip = await happeningTrip(page, 'Test coast');
    const NOTES = 'Park behind the diner.';
    await writeRecords(page, trip, { write: {
      '/plan/kestrel.json': { ...PLAN['/plan/kestrel.json'], start: at('12:05') },
      // A spot passed only after the reload with annai's server gone.
      '/plan/hollow.json': PLAN['/plan/hollow.json'],
      // A stop with notes: what annai says on arriving is its piece, then its notes. Flexible: no leave reminder of its own.
      '/plan/diner.json': { ...PLAN['/plan/diner.json'], fixed: false, booking: undefined, notes: NOTES },
      '/plan/sunset.json': PLAN['/plan/sunset.json'],
    } });
    // GPS on (a switch left on), for the spots' circles later.
    await page.evaluate(async () => {
      const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
      const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
      const { updateAppSettings } = await import(/** @type {string} */ ('/src/core/settings.js'));
      const store = await createIdbStore();
      await updateAppSettings(new Workspace(store), { live: { on: true } });
      store.close();
    });
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}`);
    await page.reload();
    // Kept a couple of seconds after the trip opens, soonest first: the panel's count climbs to 4 of 4.
    const panel = page.getByRole('region', { name: 'Offline pack' });
    await expect(panel).toContainText("Shiori's voice for what she says at each stop from today on: 4 of 4 kept on this phone, for when there's no connection.", { timeout: 60_000 });
    const said = () => voices.bodies('/voice/audio/speech').map((/** @type {any} */ b) => b.input);
    expect(said()).toEqual([PIECES.kestrel, PIECES.hollow, `${PIECES.diner} ${NOTES}`, PIECES.sunset]);
    const clips = await keptClips(page, trip);
    expect(clips).toHaveLength(4);
    // Not among the trip's files, which the same page lists.
    await allFiles(page);
    const files = page.getByRole('region', { name: 'All files' });
    await expect(files).toContainText('kestrel.json');
    for (const clip of clips) await expect(files).not.toContainText(/** @type {string} */ (clip.split('/').pop()));
    await expect(files).not.toContainText('offline/');

    // The car passes the first spot, after a tap in annai (sound may play): its card, and the kept clip plays, with no request to the stand-in,
    // which still answers.
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}/talk`);
    await expect(page.locator('.live-chip')).toHaveText(/^GPS on/);
    await page.getByText('This trip so far').click();
    await page.waitForTimeout(2000); // the unlock's silent clip starts (WebKit takes a moment)
    const before = (await played(page)).length;
    await goTo(page, context, { ...south(9300) });
    await expect(page.locator('.notices .notice', { hasText: PIECES.kestrel })).toContainText('Prepared by Shiori');
    await expect(page.locator('.convo li.line-piece .line-label')).toHaveText(['Prepared by Shiori for Kestrel Bridge · said aloud']);
    await expect.poll(async () => (await played(page)).slice(before), { timeout: 20_000 }).toContain(CLIP);
    expect(said()).toHaveLength(4);

    // annai's own server stopped, and annai started again: its files from the service worker, the voice's type from storage. The stand-in voice
    // has no speech route now, so any speech request that reaches it is refused (a 404), and counted.
    await app.stop();
    delete routes['/voice/audio/speech'];
    await page.reload();
    await expect(page.locator('main.view > *')).toBeVisible({ timeout: 30_000 });
    for (const [id, words] of /** @type {const} */ ([['kestrel', PIECES.kestrel], ['hollow', PIECES.hollow], ['diner', `${PIECES.diner} ${NOTES}`], ['sunset', PIECES.sunset]])) {
      await goToHash(page, `#/trip/${encodeURIComponent(trip)}/item?path=${encodeURIComponent(`/plan/${id}.json`)}`);
      const says = page.getByRole('region', { name: 'What Shiori says here' });
      // What annai says there, as Say it says it: a stop's piece, then its notes.
      await expect(says.locator('.piece')).toHaveText(words);
      const before = (await played(page)).length;
      await says.getByRole('button', { name: 'Say it' }).click();
      await expect.poll(async () => (await played(page)).slice(before), { timeout: 20_000 }).toContain(CLIP);
      await expect(says.getByRole('status')).toHaveText('');
    }
    expect(said()).toHaveLength(4);
    // The car passes a spot it never passed before, with annai's server still gone: after a reload a new activity holds 30 s before it counts
    // (SETTLE_MS, src/core/live/activity.js), so the car stays near it a while: its card, the kept clip, no request.
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}/talk`);
    await expect(page.locator('.live-chip')).toHaveText(/^GPS on/);
    const passing = (await played(page)).length;
    if (testInfo.project.name === 'webkit') {
      // The rig's: in Playwright's WebKit, after this reload the positions setGeolocation gives next never reached annai's watch until the page
      // asked for one itself, which brings them from then on (without these two lines 0 of 3 runs passed, 2026-12-07; Chromium 3 of 3). A probe
      // on a bare page (2026-12-07) saw a watch started after a reload get only its first position; the file's other reload tests move with no
      // such call, so the rule is narrower than every reload, and what in this one stops them wasn't found. Whether a phone's GPS ever stalls so after
      // a reload is unverified (the phone check).
      await context.setGeolocation({ latitude: south(29_300).lat, longitude: south(29_300).lng, accuracy: 10 });
      await page.evaluate(() => { navigator.geolocation.getCurrentPosition(() => {}, () => {}); });
    }
    for (let i = 0; i < 9; i++) await goTo(page, context, { ...south(29_300 + (i % 2) * 20) });
    await expect(page.locator('.notices .notice', { hasText: PIECES.hollow })).toContainText('Prepared by Shiori', { timeout: 20_000 });
    await expect.poll(async () => (await played(page)).slice(passing), { timeout: 20_000 }).toContain(CLIP);
    expect(said()).toHaveLength(4);
    // Driving may have taken the screen once the car moved fast: the conversation keeps both lines.
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}/talk`);
    await expect(page.locator('.convo li.line-piece .line-label')).toHaveText(['Prepared by Shiori for Kestrel Bridge · said aloud', 'Prepared by Shiori for Hollow Creek viewpoint · said aloud']);

    // A piece patched, then annai's server back: one request for its new words; the old clip goes at the run's end.
    const PATCHED = 'The road to the point is closed today. Watch the sunset from the turnout instead.';
    await writeRecords(page, trip, { patch: { '/plan/sunset.json': { piece: PATCHED } } });
    app = await startServer(port);
    routes['/voice/audio/speech'] = wav;
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}`);
    await page.reload();
    await expect(panel).toContainText(': 4 of 4 kept', { timeout: 60_000 });
    // The run's end deletes the old clip: then one clip is new, and its words were asked for once.
    await expect.poll(async () => { const now = await keptClips(page, trip); return [now.length, now.filter((p) => !clips.includes(p)).length]; }, { timeout: 30_000 }).toEqual([4, 1]);
    expect(said()).toEqual([PIECES.kestrel, PIECES.hollow, `${PIECES.diner} ${NOTES}`, PIECES.sunset, PATCHED]);

    // In each language, the panel's line.
    for (const [tag, line] of /** @type {const} */ ([
      ['ja', '今日以降の各立ち寄り先での案内は、4件中4件がShioriの声でこの端末に保存済みです。オフラインでも再生できます。'],
      ['zh-Hans', '今天及以后每一站的讲解已用 Shiori 的声音保存在这部手机上（4/4 段），没有网络时也能播放。'],
      ['zh-Hant', '今天及之後每一站的導覽已用 Shiori 的聲音儲存在這支手機上（4/4 段），沒有網路時也能播放。'],
    ])) {
      await page.evaluate((t) => localStorage.setItem('annai.ui', t), tag);
      await page.reload();
      await expect(page.locator('section.pack')).toContainText(line, { timeout: 30_000 });
    }
    await page.evaluate(() => localStorage.setItem('annai.ui', 'en'));

    // A Backup of the trip carries none of it.
    const backedUp = await page.evaluate(async (trip) => {
      const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
      const { exportArchive, PRESETS } = await import(/** @type {string} */ ('/src/core/archive.js'));
      const store = await createIdbStore();
      const { manifest } = await exportArchive(store, { kind: 'trip', scopes: [trip], include: PRESETS.backup, app: '0.1.0' });
      store.close();
      return manifest.files.map((/** @type {any} */ f) => f.path);
    }, trip);
    expect(backedUp.some((p) => p.startsWith('/offline/voice/'))).toBe(false);
    expect(backedUp).toContain('/plan/sunset.json');

    // The phone's own voice first: nothing is made, the kept clips stay (chief's C566), and the panel says nothing of her voice.
    const kept = await keptClips(page, trip);
    /** Puts the phone's own voice first in Speech out, or back after the stand-in. @param {boolean} phone */
    const setPhoneFirst = (phone) => page.evaluate(async (phone) => {
      const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
      const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
      const { readConfig, saveRoles } = await import(/** @type {string} */ ('/src/core/llm/config.js'));
      const store = await createIdbStore();
      const ws = new Workspace(store);
      const { roles } = await readConfig(ws);
      const out = roles['speech-out'];
      const rest = out.models.filter((/** @type {string} */ m) => m !== 'browser-voice');
      await saveRoles(ws, { ...roles, 'speech-out': { ...out, models: phone ? ['browser-voice', ...rest] : [...rest, 'browser-voice'] } });
      store.close();
    }, phone);
    await setPhoneFirst(true);
    await writeRecords(page, trip, { write: { '/plan/gull.json': { ...PLAN['/plan/gull.json'] } } });
    await page.reload();
    await expect(panel).toBeVisible(FIRST_DRAW);
    await page.clock.fastForward(5000);
    await expect(panel).not.toContainText("Shiori's voice");
    expect(await keptClips(page, trip)).toEqual(kept);
    expect(said()).toHaveLength(5);
    // The stand-in first again: the kept clips are the ones wanted, so the one request is the piece written meanwhile.
    await setPhoneFirst(false);
    await page.reload();
    await expect(panel).toContainText(': 5 of 5 kept', { timeout: 60_000 });
    expect(said()).toEqual([PIECES.kestrel, PIECES.hollow, `${PIECES.diner} ${NOTES}`, PIECES.sunset, PATCHED, PIECES.gull]);
    expect((await keptClips(page, trip)).filter((p) => kept.includes(p))).toEqual(kept);
    // And a kept one plays again from the phone: Say it on the spot kept since the first run, with no request.
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}/item?path=${encodeURIComponent('/plan/kestrel.json')}`);
    const again = page.getByRole('region', { name: 'What Shiori says here' });
    const replayed = (await played(page)).length;
    await again.getByRole('button', { name: 'Say it' }).click();
    await expect.poll(async () => (await played(page)).slice(replayed), { timeout: 20_000 }).toContain(CLIP);
    await expect(again.getByRole('status')).toHaveText('');
    expect(said()).toHaveLength(6);
  } finally {
    await server?.stop();
    await app?.stop();
  }
});

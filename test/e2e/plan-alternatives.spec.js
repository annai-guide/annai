import { test, expect } from '@playwright/test';
import { openApp, waitForServiceWorker, startModelServer, addProvider, anthropicToolReply, writeRecords, happeningTrip } from './helpers.js';
import { readFileSync } from 'node:fs';
import { encodeWav } from '../../src/core/voice/pcm.js';
import { key } from '../../src/core/l10n.js';

// Plan ahead, part 3: other places for a meal or a stop (docs/superpowers/specs/2026-12-01-plan-ahead-3-alternatives-design.md, "End to end"). A made-up
// day on a made-up coast road, in UTC: lunch at Cliffside Diner 12:00 to 13:00 with a piece and three other places (Harbour Grill 2 km on, with a piece;
// Dune Café, with no piece; the Pier Kiosk, with no hours), then Gull Point at 14:30; the screens' tests also have the inn at 10:30 before it. The page's
// clock and its emulated GPS drive the day, as plan-moments.spec.js's do; the stand-in model counts what reached her.
test.use({ timezoneId: 'UTC' }); // the day's times are UTC, whatever the host's zone: a phone's zone, which the trip's day (happeningTrip) is dated in

const wav = { status: 200, type: 'audio/wav', body: Buffer.from(encodeWav(Float32Array.from({ length: 4800 }, (_, i) => 0.3 * Math.sin(i / 3)), 16000)) };
const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
const sleep = { name: 'sleep', input: {} };
/** Meters in a degree of latitude, as annai counts them. */
const DEG = (6_371_000 * Math.PI) / 180;
/** A point some meters south of the harbor (the road runs south). @param {number} m */
const south = (m) => ({ lat: 12.3456 - m / DEG, lng: 98.7654 });
const INN = { name: 'Harbor Test Inn', ...south(0) };
const CLIFF = { name: 'Cliffside Diner', ...south(40_000) };
const HARBOUR = { name: 'Harbour Grill', ...south(42_000) };
const DUNE = { name: 'Dune Café', ...south(39_800) };
const KIOSK = { name: 'Pier Kiosk', ...south(41_000) };
const GULL = { name: 'Gull Point', ...south(54_200) };
const PIECES = {
  cliff: 'On your left as you park is the diner\'s lookout. Ask for the window seats; the chowder is the thing here.',
  harbour: 'Harbour Grill sits on the old ferry pier. The fish soup is the thing here.',
};
/** The first sentence, as a list shows it. @param {string} s */
const first = (s) => s.split('. ')[0].replace(/\.$/, '');

/** The day, 2027-04-02, on the phone's clock (UTC). @param {string} hhmm */
const iso = (hhmm, day = '2027-04-02') => `${day}T${hhmm.length === 5 ? `${hhmm}:00` : hhmm}Z`;
/** A plan item's time, in UTC. @param {string} hhmm */
const at = (hhmm) => ({ at: iso(hhmm), tz: 'UTC' });
const LUNCH = {
  id: 'lunch', title: 'Lunch at Cliffside Diner', kind: 'meal', fixed: false, start: at('12:00'), end: at('13:00'), place: CLIFF,
  why: 'Chowder on the cliff edge, and quick at lunch.', hours: { text: '11:30–15:00, closed Wednesdays', checked: '2027-04-01' }, piece: PIECES.cliff,
  alternatives: [
    { title: 'Lunch at Harbour Grill', place: HARBOUR, why: 'Fish soup and a terrace over the harbour; 2 km on.', hours: { text: '11:00–21:00 every day', checked: '2027-04-01' }, piece: PIECES.harbour },
    { title: 'Lunch at Dune Café', place: DUNE, why: 'Sandwiches to take to the beach; the quickest choice.', hours: { text: '10:00–16:00', checked: '2027-04-01' } },
    { title: 'Lunch at the Pier Kiosk', place: KIOSK, why: 'Fish and chips on the old pier.' },
  ],
};
/** Lunch as the traveller had it before Shiori prepared the day. */
const { why: _w, hours: _h, piece: _p, alternatives: _a, ...PLAIN } = LUNCH;
const PLAN = {
  '/plan/inn.json': { id: 'inn', title: 'Harbor Test Inn', fixed: false, start: at('10:30'), place: INN },
  '/plan/lunch.json': LUNCH,
  '/plan/gull.json': { id: 'gull', title: 'Gull Point', fixed: false, start: at('14:30'), end: at('15:00'), place: GULL },
};

/** The trip's lunch as the page's store holds it. @param {import('@playwright/test').Page} page @param {string} trip */
const stored = (page, trip) => page.evaluate(async (trip) => {
  const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
  const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
  const store = await createIdbStore();
  try {
    return await new Workspace(store).readJSON(trip, '/plan/lunch.json');
  } finally {
    store.close();
  }
}, trip);
/** What the core's swap gives for an item and an index, worked out in the page. @param {import('@playwright/test').Page} page @param {any} item @param {number} k */
const swappedIn = (page, item, k) => page.evaluate(async ({ item, k }) => (await import(/** @type {string} */ ('/src/core/plan.js'))).swapped(item, k), { item, k });

/** A trip happening today with the plan written, at 11:00, the Itinerary open. @param {import('@playwright/test').Page} page */
async function itinerary(page, plan = PLAN) {
  await page.clock.install({ time: new Date(iso('11:00')) });
  await openApp(page, '#/trips');
  const trip = await happeningTrip(page, 'Test coast');
  await writeRecords(page, trip, { write: plan });
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
  return trip;
}

test("the Itinerary's row says how many other places; the details show the item's own why and dated hours, then Other places with each why, hours, its piece's first sentence, Open in Maps and Go here instead; Go here instead swaps it in, as the core's swap does, with no Undo chip, and the legs, Driving's strip and its maps card follow; the same tap under the old place gives the item back, value for value (part 3, §4)", async ({ page }) => {
  const trip = await itinerary(page);
  const day = page.getByRole('tabpanel');
  await expect(day.locator('.plan-row', { hasText: 'Lunch at Cliffside Diner' }).locator('.others-line')).toHaveText('3 other places');
  await expect(day.locator('.others-line')).toHaveCount(1);
  await day.getByRole('link', { name: /Lunch at Cliffside Diner/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lunch at Cliffside Diner');
  await expect(page.locator('.details > .why')).toHaveText(LUNCH.why);
  await expect(page.locator('.details > .hours')).toHaveText('Hours · 11:30–15:00, closed Wednesdays · noted by Shiori on Thu, Apr 1');
  const others = page.getByRole('region', { name: 'Other places' });
  const entries = others.getByRole('listitem');
  await expect(entries).toHaveCount(3);
  await expect(entries.locator('.other-title')).toHaveText(['Lunch at Harbour Grill', 'Lunch at Dune Café', 'Lunch at the Pier Kiosk']);
  await expect(entries.locator('.why')).toHaveText(LUNCH.alternatives.map((a) => a.why));
  await expect(entries.locator('.hours')).toHaveText(['Hours · 11:00–21:00 every day · noted by Shiori on Thu, Apr 1', 'Hours · 10:00–16:00 · noted by Shiori on Thu, Apr 1']); // none for the kiosk
  await expect(entries.nth(2).locator('.hours')).toHaveCount(0);
  await expect(entries.locator('.piece')).toHaveText([first(PIECES.harbour)]);
  await expect(others.getByRole('button', { name: 'Go here instead' })).toHaveCount(3);
  await expect(others.getByRole('link', { name: 'Open in Maps' })).toHaveCount(3);

  // Harbour Grill instead: the toast names the places; the details are Harbour Grill's, its piece whole; the diner is where Harbour Grill was.
  await entries.nth(0).getByRole('button', { name: 'Go here instead' }).click();
  await expect(page.locator('.toast', { hasText: 'is the plan now' })).toHaveText('Harbour Grill is the plan now. Cliffside Diner is under Other places.');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lunch at Harbour Grill');
  await expect(page.locator('.details > .why')).toHaveText(LUNCH.alternatives[0].why);
  await expect(page.locator('.details > .hours')).toHaveText('Hours · 11:00–21:00 every day · noted by Shiori on Thu, Apr 1');
  await expect(page.getByRole('region', { name: 'What Shiori says here' }).locator('.piece')).toHaveText(PIECES.harbour);
  await expect(entries.locator('.other-title')).toHaveText(['Lunch at Cliffside Diner', 'Lunch at Dune Café', 'Lunch at the Pier Kiosk']);
  await expect(entries.nth(0).locator('.piece')).toHaveText(first(PIECES.cliff));
  expect(await stored(page, trip)).toEqual(await swappedIn(page, LUNCH, 0));

  // The Itinerary: the traveller's change has no Undo chip; the leg from the inn goes to Harbour Grill.
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
  const row = day.locator('.plan-row', { hasText: 'Lunch at Harbour Grill' });
  await expect(row.locator('.others-line')).toHaveText('3 other places');
  await expect(row.locator('.chip.undo')).toHaveCount(0);
  const to = await day.locator('.leg').first().getByRole('link', { name: 'Directions' }).getAttribute('href');
  expect(decodeURIComponent(String(to))).toContain(`${HARBOUR.lat},${HARBOUR.lng}`);
  // Driving: the strip and the maps card go to Harbour Grill.
  await page.goto('/#/drive');
  const strip = page.getByRole('list', { name: 'The road ahead' });
  await expect(strip).toContainText('Harbour Grill');
  await expect(strip).not.toContainText('Cliffside Diner');
  await expect(page.locator('.maps-card')).toContainText('Directions to Harbour Grill');

  // Back: Go here instead under Cliffside Diner gives the item back as it was, value for value.
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
  await day.getByRole('link', { name: /Lunch at Harbour Grill/ }).click();
  await entries.nth(0).getByRole('button', { name: 'Go here instead' }).click();
  await expect(page.locator('.toast', { hasText: 'Cliffside Diner is the plan now' })).toHaveText('Cliffside Diner is the plan now. Harbour Grill is under Other places.');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lunch at Cliffside Diner');
  expect(await stored(page, trip)).toEqual(LUNCH);
});

test("a booked lunch switched to another place: its details' Booked line names the place the booking is at, and not once switched back", async ({ page }) => {
  await itinerary(page, {
    ...PLAN, '/plan/lunch.json': { ...LUNCH, fixed: true, booking: '/bookings/lunch.json' },
    '/bookings/lunch.json': { id: 'lunch', kind: 'restaurant', status: 'unverified', title: 'Lunch for two', unsure: [], start: at('12:00'), place: { name: 'Cliffside Diner' } },
  });
  await page.getByRole('tabpanel').getByRole('link', { name: /Lunch at Cliffside Diner/ }).click();
  // A booked item's row opens its booking: the item's details are one tap further, from "On the itinerary".
  await page.getByRole('region', { name: 'On the itinerary' }).getByRole('link', { name: /^Lunch at Cliffside Diner/ }).click();
  const booked = page.getByRole('main').getByRole('link', { name: /^Booked: / });
  await expect(booked).toHaveText('Booked: Lunch for two');
  const instead = page.getByRole('region', { name: 'Other places' }).getByRole('listitem').nth(0).getByRole('button', { name: 'Go here instead' });
  await instead.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lunch at Harbour Grill');
  await expect(booked).toHaveText('Booked: Lunch for two (Cliffside Diner)');
  await instead.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lunch at Cliffside Diner');
  await expect(booked).toHaveText('Booked: Lunch for two');
});

test("a list changed after the details were drawn (a write of Shiori's), the entry's words or the entry gone: the tap is refused with one toast, true for both, nothing is written, and the details are drawn again (part 3, §4.1)", async ({ page }) => {
  const trip = await itinerary(page);
  await page.getByRole('tabpanel').getByRole('link', { name: /Lunch at Cliffside Diner/ }).click();
  const others = page.getByRole('region', { name: 'Other places' });
  await expect(others.getByRole('listitem')).toHaveCount(3);
  const toast = page.locator('.toast', { hasText: 'other places' });
  const words = "That place has changed or isn't among this item's other places any more, so nothing was switched.";
  // The entry's words changed (the entry is still in the list).
  const changed = { ...LUNCH, alternatives: LUNCH.alternatives.map((a, k) => (k === 0 ? { ...a, why: 'Fish soup, and the terrace opens at noon.' } : a)) };
  await writeRecords(page, trip, { author: 'shiori', write: { '/plan/lunch.json': changed } });
  await others.getByRole('listitem').nth(0).getByRole('button', { name: 'Go here instead' }).click();
  await expect(toast).toHaveText(words);
  expect(await stored(page, trip)).toEqual(changed);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lunch at Cliffside Diner');
  await expect(others.getByRole('listitem').nth(0).locator('.why')).toHaveText('Fish soup, and the terrace opens at noon.');
  // The entry gone (the details drawn again hold the changed entry; it is taken away while they stay as drawn).
  await expect(toast).toHaveCount(0, { timeout: 20_000 }); // the first toast has gone: the next one is the second tap's
  const gone = { ...LUNCH, alternatives: LUNCH.alternatives.slice(1) };
  await writeRecords(page, trip, { author: 'shiori', write: { '/plan/lunch.json': gone } });
  await others.getByRole('listitem').nth(0).getByRole('button', { name: 'Go here instead' }).click();
  await expect(toast).toHaveText(words);
  expect(await stored(page, trip)).toEqual(gone);
  await expect(others.getByRole('listitem')).toHaveCount(2);
});

test("a list reordered after the details were drawn: the tap still swaps the place they tapped, found by what it holds, and its toast is true; an item deleted meanwhile: the tap says \"This isn't on the itinerary\" and nothing is written (part 3, §4.1)", async ({ page }) => {
  const trip = await itinerary(page);
  await page.getByRole('tabpanel').getByRole('link', { name: /Lunch at Cliffside Diner/ }).click();
  const others = page.getByRole('region', { name: 'Other places' });
  await expect(others.getByRole('listitem')).toHaveCount(3);
  // Another order, written by Shiori while the details stay as drawn: Harbour Grill's entry, drawn first, is now last.
  const reordered = { ...LUNCH, alternatives: [...LUNCH.alternatives].reverse() };
  await writeRecords(page, trip, { author: 'shiori', write: { '/plan/lunch.json': reordered } });
  await others.getByRole('listitem').nth(0).getByRole('button', { name: 'Go here instead' }).click();
  await expect(page.locator('.toast', { hasText: 'is the plan now' })).toHaveText('Harbour Grill is the plan now. Cliffside Diner is under Other places.');
  expect(await stored(page, trip)).toEqual(await swappedIn(page, reordered, 2));
  // Deleted meanwhile (the details the swap drew, Pier Kiosk's entry first now): the screen's own words, the file still gone.
  await page.evaluate(async (trip) => {
    const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
    const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
    const store = await createIdbStore();
    await new Workspace(store).delete(trip, '/plan/lunch.json', { author: 'user' });
    store.close();
  }, trip);
  await others.getByRole('listitem').nth(0).getByRole('button', { name: 'Go here instead' }).click();
  await expect(page.locator('.toast', { hasText: "This isn't on the itinerary" })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("This isn't on the itinerary");
  expect(await stored(page, trip)).toBeUndefined();
});

test("Change it, another place's name typed over the diner's in lunch's text: stored as typed, the diner's why, hours, piece, other places and point kept beside the new name (only her patch takes them off: docs/lessons-full.md, 2026-12-08; docs/limitations.md)", async ({ page }) => {
  const trip = await itinerary(page);
  const day = page.getByRole('tabpanel');
  await day.getByRole('link', { name: /Lunch at Cliffside Diner/ }).click();
  await page.getByRole('link', { name: 'Change it' }).click();
  const text = page.getByLabel('Content');
  await expect(text).toHaveValue(/"name": "Cliffside Diner"/);
  await text.fill((await text.inputValue()).replace('"name": "Cliffside Diner"', '"name": "Gull Café"'));
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast', { hasText: 'Saved' })).toBeVisible();
  expect(await stored(page, trip)).toEqual({ ...LUNCH, place: { ...CLIFF, name: 'Gull Café' } });
});

/** A speech-out voice at the stand-in, so what annai says can be counted. @param {import('@playwright/test').Page} page @param {string} origin */
async function speechOut(page, origin) {
  await addProvider(page, 'Custom provider', { ability: 'Voice', name: 'Voice', url: `${origin}/voice`, key: 'sk-voice-test', model: 'voice' });
  await page.getByLabel('Add a model to speech-out').selectOption({ label: 'Voice / voice' });
  await page.getByRole('button', { name: 'Add to speech-out' }).click();
  await expect(page.getByText('1. Voice / voice')).toBeVisible();
}

/** The stand-in model as Shiori. @param {import('@playwright/test').Page} page @param {string} origin */
async function standIn(page, origin) {
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${origin}/b`, key: 'sk-test-b', model: 'b-model' });
  await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
  await page.getByRole('button', { name: 'Add to main' }).click();
  await expect(page.getByText('1. Stand-in / b-model')).toBeVisible();
}

/**
 * annai with the stand-in as Shiori, its speech-out voice, voice on, a trip happening today with the plan, GPS on from the start (a switch left on) at the
 * diner at 12:00, the conversation open, and a tap in it (annai may play sound). As plan-moments.spec.js's `ready`.
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').BrowserContext} context @param {any} server
 */
async function ready(page, context, server) {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: CLIFF.lat, longitude: CLIFF.lng, accuracy: 10 });
  await page.clock.install({ time: new Date(iso('12:00')) });
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await standIn(page, server.origin);
  await speechOut(page, server.origin);
  await page.goto('/#/voice');
  await page.getByRole('radio', { name: 'On', exact: true }).check();
  await expect(page.getByText('Voice is on.')).toBeVisible();
  await page.goto('/#/trips');
  const trip = await happeningTrip(page, 'Test coast');
  await writeRecords(page, trip, { write: { '/plan/lunch.json': LUNCH, '/plan/gull.json': PLAN['/plan/gull.json'] } });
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
  await expect(page.locator('.live-chip')).toHaveText(/^GPS on/);
  // The agent as window.agent from its next reminder on (a piece and annai's line at an end come through one): `played` reads its speaker.
  await page.evaluate(async () => {
    const { Halves } = await import(/** @type {string} */ ('/src/core/agent/halves.js'));
    const was = Halves.prototype.remind;
    Halves.prototype.remind = function (/** @type {any[]} */ ...a) {
      /** @type {any} */ (window).agent = this;
      return /** @type {Function} */ (was).apply(this, a);
    };
  });
  await page.locator('.talk-head').click({ position: { x: 2, y: 2 } }); // a tap in annai: it may play sound
  await page.waitForTimeout(2000); // the unlock's silent clip starts (WebKit takes a moment)
  return trip;
}

/**
 * Waits until annai's voice has played out what it was asked to say (the speaker's own flag, on the agent `ready` caught), as plan-moments.spec.js's
 * `played`: a clip still playing when the page's clock jumps 40 minutes (the day's longest jump) reads as a stalled voice, which rests, and a line after it finds no
 * voice. Ask it after the line reached the voice (voiced). @param {import('@playwright/test').Page} page
 */
const played = (page) => expect.poll(() => page.evaluate(() => /** @type {any} */ (window).agent?.voice.speaker.speaking), { timeout: 20_000 }).toBe(false);

/** The page's clock moved on to hhmm (timers due on the way fire). @param {import('@playwright/test').Page} page @param {string} hhmm */
async function until(page, hhmm) {
  const now = await page.evaluate(() => Date.now());
  const to = Date.parse(iso(hhmm));
  if (to > now) await page.clock.fastForward(to - now);
}

/** The phone at p, with a fresh fix: a few meters' jitter, so the emulated GPS tells the page again. @param {import('@playwright/test').Page} page @param {import('@playwright/test').BrowserContext} context @param {{ lat: number, lng: number }} p */
async function goTo(page, context, p) {
  const n = (goTo.n = (goTo.n ?? 0) + 1);
  await context.setGeolocation({ latitude: p.lat + (n % 2 ? 2 : -2) / DEG, longitude: p.lng, accuracy: 10 });
  await page.clock.fastForward(5000);
}
/** @type {number | undefined} */
goTo.n = undefined;

/** What the speech-out voice was asked to say, all of it. @param {any} server */
const voiced = (server) => server.bodies('/voice/audio/speech').map((/** @type {any} */ b) => b.input).join(' ');

for (const connection of ['online', 'offline']) {
  test(`a day on the road, ${connection === 'online' ? 'online' : 'with the network cut after the swap'}: arriving at the diner, its piece; full, Go here instead under Harbour Grill; parked there, Harbour Grill's piece${connection === 'online' ? ', word for word,' : ' on its card,'} at 13:00 still there, annai's end line; and no request to the main model at all${connection === 'online' ? '' : ' after the cut'} (part 3, §1, §3.3, §3.6)`, async ({ page, context }) => {
    const server = await startModelServer({ '/b/v1/messages': sse(anthropicToolReply([sleep])), '/voice/audio/speech': wav });
    try {
      const trip = await ready(page, context, server);
      await until(page, '12:02');
      await goTo(page, context, CLIFF);
      await until(page, '12:05');
      await goTo(page, context, CLIFF);
      await expect.poll(() => voiced(server), { timeout: 20_000 }).toContain(PIECES.cliff);
      await played(page);
      // Full: the Itinerary from the conversation's top bar, lunch, Go here instead under Harbour Grill.
      await page.locator('.talk-head').getByRole('link', { name: 'Itinerary' }).click();
      await page.getByRole('tabpanel').getByRole('link', { name: /Lunch at Cliffside Diner/ }).click();
      await page.getByRole('region', { name: 'Other places' }).getByRole('listitem').nth(0).getByRole('button', { name: 'Go here instead' }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lunch at Harbour Grill');
      // The offline day: the network is cut now, after the swap, so that the loopback stand-ins can't answer. The cut fails every request in the browser,
      // before it reaches them, so what the page asks of a model after it is counted at the page (a request event comes for one that fails too), not at the
      // stand-in; annai does try the voice first and falls over, so no count is made of that.
      /** @type {string[]} */
      const asked = [];
      page.on('request', (r) => { if (r.url().includes('/b/v1/messages')) asked.push(r.url()); });
      if (connection === 'offline') {
        await context.setOffline(true);
        expect(await page.evaluate(() => navigator.onLine), 'the cut is felt in the page').toBe(false);
      }
      // At the harbour ten minutes later, walked there (2 km in 10 min is under moving fast's 5 m/s: a drive's end turns voice off, part 1's rule and no
      // part of this test's): its piece, as written, on its card and in the voice.
      await until(page, '12:15');
      await goTo(page, context, HARBOUR);
      await until(page, '12:18');
      await goTo(page, context, HARBOUR);
      // A card, not the stack the two pieces' cards make together.
      const card = (/** @type {string | RegExp} */ text) => page.locator('.notices .notice:not(.notice-stack)', { hasText: text });
      await expect(card(PIECES.harbour)).toContainText('Prepared by Shiori', { timeout: 20_000 });
      if (connection === 'online') await expect.poll(() => voiced(server), { timeout: 20_000 }).toContain(PIECES.harbour);
      await played(page);
      // Still there at 13:00: annai's own end line, for Harbour Grill.
      await until(page, '12:58');
      await goTo(page, context, HARBOUR);
      await until(page, '13:00:30');
      await goTo(page, context, HARBOUR);
      const line = /Lunch at Harbour Grill: its planned time is over\. Next on the itinerary: Gull Point at 14:30\./;
      await expect(card('its planned time is over')).toHaveCount(1, { timeout: 20_000 });
      await expect(card('its planned time is over')).toContainText(line);
      if (connection === 'online') await expect.poll(() => voiced(server), { timeout: 20_000 }).toMatch(/Lunch at Harbour Grill: its planned time is over\./);
      // Nothing of it reached the main model (the speech-out voice is another request: what it was asked is checked above, online only): the pieces are annai's, the swap was a tap, and the end with a piece wakes nobody.
      await page.waitForTimeout(1000); // a wake that was going to come goes out within a look; a second is past it (as plan-ahead.spec.js settles)
      expect(server.bodies('/b/v1/messages')).toHaveLength(0);
      expect(asked, 'the page sent no main-model request after the swap').toEqual([]);
      // The conversation keeps each piece, the diner's and Harbour Grill's, and no line for the swap (a toast's words never reach it).
      await page.goto(`/#/trip/${encodeURIComponent(trip)}/talk`);
      await expect(page.locator('.convo li.line-piece')).toHaveCount(2);
      await expect(page.locator('.convo')).not.toContainText('is the plan now');
    } finally {
      await server.stop();
    }
  });
}

for (const undo of ['Go here instead', 'the Undo chip']) {
  test(`Shiori told "Cliffside Diner is full" switches lunch with swap_place: the row says "Changed by Shiori · Undo"; ${undo === 'Go here instead' ? 'Go here instead under Cliffside Diner gives back the lunch she prepared' : 'its Undo chip brings back the lunch she prepared too, and is gone'} (part 3, §3.2, §5.4)`, async ({ page }) => {
    const server = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'swap_place', input: { path: '/trip/plan/lunch.json', to: 'Harbour Grill' } }])), sse(anthropicToolReply([sleep]))] });
    try {
      await page.clock.install({ time: new Date(iso('11:00')) });
      await openApp(page, '#/models');
      await waitForServiceWorker(page);
      await standIn(page, server.origin);
      await page.goto('/#/trips');
      const trip = await happeningTrip(page, 'Test coast');
      // The traveller's lunch, then her prepare the evening before (the why, hours, piece and other places), both before the day.
      await writeRecords(page, trip, { write: { ...PLAN, '/plan/lunch.json': PLAIN } });
      await writeRecords(page, trip, { author: 'shiori', write: { '/plan/lunch.json': LUNCH } });
      await page.goto(`/#/trip/${encodeURIComponent(trip)}/talk`);
      await page.getByRole('button', { name: 'Type' }).click();
      await page.getByLabel('Message to Shiori').fill('Cliffside Diner is full');
      await page.getByRole('button', { name: 'Send' }).click();
      await expect.poll(() => stored(page, trip).then((x) => x.title), { timeout: 20_000 }).toBe('Lunch at Harbour Grill');
      expect(await stored(page, trip)).toEqual(await swappedIn(page, LUNCH, 0));
      // Her tool's answer says what lunch is now and where the old place went.
      const answer = 'Switched /trip/plan/lunch.json to \\"Lunch at Harbour Grill\\"; \\"Lunch at Cliffside Diner\\" is among its other places now.';
      await expect.poll(() => server.bodies('/b/v1/messages').some((/** @type {any} */ b) => JSON.stringify(b.messages.at(-1)).includes(answer)), { timeout: 20_000 }).toBe(true);
      await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
      const day = page.getByRole('tabpanel');
      const row = day.locator('.plan-row', { hasText: 'Lunch at Harbour Grill' });
      await expect(row.getByRole('button', { name: 'Changed by Shiori · Undo' })).toBeVisible();
      if (undo === 'Go here instead') {
        await day.getByRole('link', { name: /Lunch at Harbour Grill/ }).click();
        await page.getByRole('region', { name: 'Other places' }).getByRole('listitem').nth(0).getByRole('button', { name: 'Go here instead' }).click();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lunch at Cliffside Diner');
        expect(await stored(page, trip)).toEqual(LUNCH);
      } else {
        // The chip takes back what she changed last, the switch alone: the evening's prepare stays.
        await row.getByRole('button', { name: 'Changed by Shiori · Undo' }).click();
        await expect(day.locator('.plan-row', { hasText: 'Lunch at Cliffside Diner' })).toBeVisible();
        expect(await stored(page, trip)).toEqual(LUNCH);
        await expect(day.locator('.others-line')).toHaveCount(1);
        await expect(day.getByRole('button', { name: /Undo/ })).toHaveCount(0);
      }
    } finally {
      await server.stop();
    }
  });
}

// The day follows her hours on the same line, so a long one wraps on a phone (.details .hours); a run of text with no space in it breaks too.
test('at 360 px long hours and the words after them wrap inside the screen, the last word in view, the item\'s own and another place\'s alike', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const long = { text: `Mon–Thu 11:30–15:00 and 17:30–21:00, Fri–Sun 11:00–22:00, closed the first Wednesday of the month; www.${'cliffside-diner-'.repeat(4)}example.com`, checked: '2027-04-01' };
  await itinerary(page, { ...PLAN, '/plan/lunch.json': { ...LUNCH, hours: long, alternatives: [{ ...LUNCH.alternatives[0], hours: long }] } });
  await page.getByRole('tabpanel').getByRole('link', { name: /Lunch at Cliffside Diner/ }).click();
  const lines = page.locator('.details .hours');
  await expect(lines).toHaveText([/ · noted by Shiori on Thu, Apr 1$/, / · noted by Shiori on Thu, Apr 1$/]);
  for (const line of await lines.all()) {
    const at = await line.evaluate((el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      const all = text.getBoundingClientRect();
      return { left: all.left, right: all.right, rows: all.height / parseFloat(getComputedStyle(el).fontSize) };
    });
    expect(at.left).toBeGreaterThanOrEqual(0);
    expect(at.right).toBeLessThanOrEqual(360);
    expect(at.rows).toBeGreaterThan(3); // it wrapped: one row of text is under 2 font sizes high
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

// The new words in each language annai's screens are in (localization design: what ships is l10n/<tag>.json).
for (const tag of ['ja', 'zh-Hans', 'zh-Hant']) {
  test(`other places' words in ${tag}: the row's count, the hours line, the section, Go here instead and its toast (part 3, §4.4)`, async ({ page }) => {
    const words = /** @type {Record<string, any>} */ (JSON.parse(readFileSync(new URL(`../../l10n/${tag}.json`, import.meta.url), 'utf8')));
    /** A word of annai's in this language. @param {string} en */
    const w = (en) => {
      const got = words[key(en)];
      expect(got, en).toBeTruthy();
      return String(got);
    };
    const count = String(words[key('# other place\0# other places')]?.other);
    expect(count).toContain('#');
    await page.addInitScript((t) => { try { localStorage.setItem('annai.ui', t); } catch { /* storage blocked */ } }, tag);
    await itinerary(page);
    const day = page.getByRole('tabpanel');
    await expect(day.locator('.others-line')).toHaveText(count.replace('#', '3'));
    await day.getByRole('link', { name: /Lunch at Cliffside Diner/ }).click();
    const hours = page.locator('.details > .hours');
    await expect(hours).toContainText(`${w('Hours')} · 11:30–15:00, closed Wednesdays · `);
    for (const part of w('noted by Shiori on {0}').split('{0}').filter(Boolean)) await expect(hours).toContainText(part);
    const others = page.getByRole('region', { name: w('Other places') });
    await expect(others.getByRole('heading', { level: 2 })).toHaveText(w('Other places'));
    await others.getByRole('listitem').nth(0).getByRole('button', { name: w('Go here instead') }).click();
    await expect(page.locator('.toast').first()).toHaveText(w('{0} is the plan now. {1} is under Other places.').replace('{0}', 'Harbour Grill').replace('{1}', 'Cliffside Diner'));
  });
}

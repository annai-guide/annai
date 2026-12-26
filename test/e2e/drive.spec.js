import { test, expect } from '@playwright/test';
import { openApp, waitForServiceWorker, startModelServer, addProvider, anthropicToolReply, startTrip, writeRecords, happeningTrip, userLines } from './helpers.js';

const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });

test('Driving: the Itinerary hands over when moving fast; the road ahead, directions, big quick-ask buttons, the big dock, and voice Auto on (spec §16.2, §10.5)', async ({ page, context }) => {
  // Live mode coming on: she sleeps. A quick-ask is the user's: she answers it (a turn of theirs that says nothing is asked again, spec §7.1).
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'sleep', input: {} }])), sse(anthropicToolReply([{ name: 'show', input: { card: { title: 'Fuel', text: 'A station in Big Sur village, 25 miles on.' } } }, { name: 'sleep', input: {} }]))] });
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 36.60, longitude: -121.89, accuracy: 10 });
    await page.clock.install({ time: new Date() });
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${llm.origin}/b`, key: 'sk-test-b', model: 'b-model' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await page.goto('/#/trips');
    const trip = await startTrip(page, 'Big Sur');
    const lunch = new Date(Date.now() + 2 * 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z');
    await writeRecords(page, trip, { write: { '/plan/lunch.json': { id: 'lunch', title: 'Lunch at Nepenthe', fixed: true, start: { at: lunch, tz: 'UTC' }, place: { name: 'Nepenthe', lat: 36.2213, lng: -121.7567 } } } });
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`); // the Itinerary (Now until timeline stage 8)
    await page.locator('.live-chip').click();
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(1); // she was told live mode is on
    await expect(page.locator('.talk-label')).toHaveText('Tap to talk');
    for (let i = 1; i <= 10; i++) {
      await context.setGeolocation({ latitude: 36.60 - i * 0.0011, longitude: -121.89, accuracy: 10 }); // 122 m every 5 s: 88 km/h
      await page.clock.fastForward(5000);
    }
    await expect(page.getByRole('heading', { name: 'Driving' })).toBeVisible();
    await expect(page.locator('.voice-chip')).toHaveText('Voice on · driving');
    await expect(page.locator('nav.dock')).toHaveClass(/\bvoice\b/);
    const strip = page.getByRole('list', { name: 'The road ahead' });
    await expect(strip.locator('li').first()).toHaveText('You');
    await expect(strip).toContainText('Nepenthe');
    await expect(strip).toContainText(/≈ \d+ (mi|km) · about (\d+ hr, )?\d+ min/);
    await expect(page.getByRole('link', { name: 'Apple Maps' })).toHaveAttribute('href', /^https:\/\/maps\.apple\.com\/\?daddr=36\.2213%2C-121\.7567&dirflg=d&saddr=/);
    await expect(page.getByRole('link', { name: 'Google Maps' })).toHaveAttribute('href', /^https:\/\/www\.google\.com\/maps\/dir\//);
    await page.getByRole('button', { name: 'Fuel' }).click();
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(2);
    expect(JSON.stringify(llm.bodies('/b/v1/messages')[1])).toContain('Where is the next fuel station or charger?');
    await page.getByRole('main').getByRole('link', { name: 'Back', exact: true }).click();
    await expect(page.locator('nav.dock')).toHaveClass(/\bvoice\b/); // voice is still on: the dock stays big for it
    // Back on the Itinerary while still moving fast: the next fixes keep it on screen (B2).
    await expect(page.getByRole('heading', { level: 1, name: 'Itinerary' })).toBeVisible();
    for (let i = 11; i <= 13; i++) {
      await context.setGeolocation({ latitude: 36.60 - i * 0.0011, longitude: -121.89, accuracy: 10 });
      await page.clock.fastForward(5000);
    }
    await expect(page.locator('.live-chip')).toHaveText('GPS on');
    await expect(page.getByRole('heading', { level: 1, name: 'Itinerary' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Driving' })).toHaveCount(0);
  } finally {
    await llm.stop();
  }
});

/**
 * A plan item at this moment on the page's clock, in the phone's own zone, so the trip's Itinerary has a today tab (its top: where you are, the chips,
 * Driving). @param {any} page @param {string} trip
 */
async function itemNow(page, trip) {
  const start = await page.evaluate(async () => {
    const { isoInZone, deviceZone } = await import(/** @type {string} */ ('/src/core/time.js'));
    return { at: isoInZone(Date.now(), deviceZone()), tz: deviceZone() };
  });
  await writeRecords(page, trip, { write: { '/plan/now.json': { id: 'now', title: 'On the road', fixed: false, start } } });
}

/** A trip open and GPS on, standing at the start of the road. @param {any} page @param {any} context */
async function atTheStart(page, context) {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 36.60, longitude: -121.89, accuracy: 10 });
  await page.clock.install({ time: new Date() });
  await openApp(page);
  const trip = await startTrip(page, 'Testville');
  await page.locator('.live-chip').click();
  await expect(page.locator('.live-chip')).toHaveText(/^GPS on\b/);
  return trip;
}

/** Fixes `from` to `to` along the road: 122 m every 5 s, 88 km/h. @param {any} page @param {any} context @param {number} from @param {number} to */
async function roll(page, context, from, to) {
  for (let i = from; i <= to; i++) {
    await context.setGeolocation({ latitude: 36.60 - i * 0.0011, longitude: -121.89, accuracy: 10 });
    await page.clock.fastForward(5000);
  }
}

for (const [where, at] of [['home', '#/trips'], ['the conversation', '#/talk'], ['the Itinerary', '#/plan']]) {
  test(`moving fast begun on ${where}: Driving takes over once, ← returns there, and the next fixes leave you there`, async ({ page, context }) => {
    const trip = await atTheStart(page, context);
    await page.goto(`/${at}`);
    const here = at === '#/trips' ? at : `#/trip/${trip}/${at.slice(2)}`; // the open trip's own address (timeline stage 3)
    await expect.poll(() => new URL(page.url()).hash).toBe(here);
    await roll(page, context, 1, 10);
    await expect(page.getByRole('heading', { name: 'Driving' })).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: at === '#/trips' ? 'Trips' : 'Back', exact: true }).click(); // home by its name
    await expect(page.getByRole('heading', { name: 'Driving' })).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).hash).toBe(here);
    await roll(page, context, 11, 13);
    await expect(page.locator('.live-chip')).toHaveText('GPS on');
    await expect(page.getByRole('heading', { name: 'Driving' })).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).hash).toBe(here);
  });
}

test('a reload after leaving Driving: the drive goes on and Driving stays away', async ({ page, context }) => {
  const trip = await atTheStart(page, context);
  await page.goto('/#/talk');
  await expect.poll(() => new URL(page.url()).hash).toBe(`#/trip/${trip}/talk`);
  await roll(page, context, 1, 10);
  await expect(page.getByRole('heading', { name: 'Driving' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Driving' })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.live-chip')).toHaveText(/^GPS on\b/);
  await roll(page, context, 11, 13);
  await expect(page.getByRole('heading', { name: 'Driving' })).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).hash).toBe(`#/trip/${trip}/talk`);
});

test("typing in the dock's box as moving fast begins: no take-over, the box keeps its words, and that drive doesn't take over later", async ({ page, context }) => {
  const trip = await atTheStart(page, context);
  await itemNow(page, trip);
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`); // today's Itinerary, whose chips say moving fast (Now's did until timeline stage 8)
  await page.getByRole('button', { name: 'Type' }).click();
  const box = page.getByLabel('Message to Shiori');
  await box.fill('Where should we');
  await roll(page, context, 1, 10);
  await expect(page.locator('.today-top .chips')).toContainText('GPS on · moving fast');
  await expect(page.getByRole('heading', { name: 'Driving' })).toHaveCount(0);
  await expect(box).toHaveValue('Where should we');
  await box.blur();
  await roll(page, context, 11, 13);
  await expect(page.getByRole('heading', { name: 'Driving' })).toHaveCount(0);
});

test("Driving's ← goes where it was entered from, not where an earlier take-over came from", async ({ page, context }) => {
  const trip = await atTheStart(page, context);
  await itemNow(page, trip);
  await page.goto('/#/trips');
  await roll(page, context, 1, 10);
  await expect(page.getByRole('heading', { name: 'Driving' })).toBeVisible();
  const today = `#/trip/${encodeURIComponent(trip)}/plan`; // today's Itinerary links to Driving (Now did until timeline stage 8)
  await page.goto(`/${today}`);
  await page.getByRole('main').getByRole('link', { name: 'Driving' }).click();
  await expect(page.getByRole('heading', { name: 'Driving' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Back', exact: true }).click();
  await expect.poll(() => new URL(page.url()).hash).toBe(today);
});

test("a fix on Driving keeps the quick asks and the maps links under a finger: a tap across one isn't lost, and the links start from the new place", async ({ page, context }) => {
  const trip = await atTheStart(page, context);
  const lunch = new Date(Date.now() + 2 * 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z');
  await writeRecords(page, trip, { write: { '/plan/lunch.json': { id: 'lunch', title: 'Lunch at Nepenthe', fixed: true, start: { at: lunch, tz: 'UTC' }, place: { name: 'Nepenthe', lat: 36.2213, lng: -121.7567 } } } });
  await page.goto('/#/drive');
  const fuel = page.getByRole('button', { name: 'Fuel' });
  const map = page.getByRole('link', { name: 'Apple Maps' });
  await roll(page, context, 0, 1); // the first fix: a start for the links
  await expect(map).toHaveAttribute('href', /saddr=/);
  const was = await map.getAttribute('href');
  for (const el of [fuel, map]) await el.evaluate((x) => { /** @type {any} */ (x).marker = true; });
  await roll(page, context, 2, 3);
  await expect(map).not.toHaveAttribute('href', /** @type {string} */ (was));
  expect(await fuel.evaluate((x) => /** @type {any} */ (x).marker)).toBe(true);
  expect(await map.evaluate((x) => /** @type {any} */ (x).marker)).toBe(true);
});

test("a quick chat open as moving fast begins: Driving shows the trip in play's road, and a quick ask opens that trip first", async ({ page, context }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'sleep', input: {} }])), sse(anthropicToolReply([{ name: 'sleep', input: {} }])), sse(anthropicToolReply([{ name: 'sleep', input: {} }]))] });
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 36.60, longitude: -121.89, accuracy: 10 });
    await page.clock.install({ time: new Date() });
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${llm.origin}/b`, key: 'sk-test-b', model: 'b-model' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await page.goto('/#/trips');
    const road = await happeningTrip(page, 'Big Sur');
    const lunch = new Date(Date.now() + 2 * 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z');
    await writeRecords(page, road, { write: { '/plan/lunch.json': { id: 'lunch', title: 'Lunch at Nepenthe', fixed: true, start: { at: lunch, tz: 'UTC' }, place: { name: 'Nepenthe', lat: 36.2213, lng: -121.7567 } } } });
    const chat = await startTrip(page, 'Ramen');
    await page.locator('.live-chip').click();
    await expect(page.locator('.live-chip')).toHaveText(/^GPS on\b/);
    await page.goto('/#/talk');
    await roll(page, context, 1, 10);
    await expect(page.getByRole('heading', { name: 'Driving' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'The road ahead' })).toContainText('Nepenthe');
    await page.reload(); // the quick chat is still the open one: Driving learns the trip in play only once live mode has read its rows
    await expect(page.getByRole('list', { name: 'The road ahead' })).toContainText('Nepenthe');
    await page.getByRole('button', { name: 'Fuel' }).click();
    await expect.poll(() => userLines(page, road)).toContainEqual(expect.stringContaining('Where is the next fuel station or charger?'));
    expect(await userLines(page, chat)).toEqual([]);
  } finally {
    await llm.stop();
  }
});

test("asked on the road for the other lunch place, Shiori changes the plan, and Driving leads there: the strip, Directions and what \"How long?\" asks, with the screen never left (it kept the plan it opened with)", async ({ page, context }) => {
  const other = { name: 'Harbor Grill', lat: 36.27, lng: -121.807 };
  const llm = await startModelServer({ '/b/v1/messages': [
    sse(anthropicToolReply([{ name: 'sleep', input: {} }])), // live mode coming on
    sse(anthropicToolReply([{ name: 'patch', input: { path: '/trip/plan/lunch.json', changes: { place: other } } }])),
    sse(anthropicToolReply([{ name: 'sleep', input: {} }])),
  ] });
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 36.60, longitude: -121.89, accuracy: 10 });
    await page.clock.install({ time: new Date() });
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${llm.origin}/b`, key: 'sk-test-b', model: 'b-model' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await page.goto('/#/trips');
    const trip = await startTrip(page, 'Big Sur');
    const lunch = new Date(Date.now() + 2 * 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z');
    await writeRecords(page, trip, { write: { '/plan/lunch.json': { id: 'lunch', title: 'Lunch', fixed: true, start: { at: lunch, tz: 'UTC' }, place: { name: 'Nepenthe', lat: 36.2213, lng: -121.7567 } } } });
    await page.goto('/#/talk');
    await page.locator('.live-chip').click();
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(1);
    await expect(page.locator('.talk-label')).toHaveText('Tap to talk');
    await page.goto('/#/drive');
    const strip = page.getByRole('list', { name: 'The road ahead' });
    await expect(strip).toContainText('Nepenthe');
    await expect(page.getByText('Directions to Nepenthe')).toBeVisible();
    await page.getByRole('button', { name: 'Food' }).click(); // the user's words, whatever they are: the stand-in changes the lunch place
    await expect(strip).toContainText('Harbor Grill');
    await expect(strip).not.toContainText('Nepenthe');
    await expect(page.getByText('Directions to Harbor Grill')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Apple Maps' })).toHaveAttribute('href', /daddr=36\.27%2C-121\.807/);
    await page.getByRole('button', { name: 'How long?' }).click();
    await expect.poll(() => userLines(page, trip)).toContainEqual(expect.stringContaining('Harbor Grill'));
  } finally {
    await llm.stop();
  }
});

test('the big dock is Driving\'s alone, with voice off: on as it opens, gone as it is left, and when it is left before it has come', async ({ page }) => {
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  await page.goto('/#/talk');
  await expect.poll(() => new URL(page.url()).hash).toBe(`#/trip/${trip}/talk`);
  const dock = page.locator('nav.dock');
  await expect(dock).not.toHaveClass(/\bvoice\b/);
  await page.goto('/#/drive');
  await expect(page.getByRole('heading', { name: 'Driving' })).toBeVisible();
  await expect(dock).toHaveClass(/\bvoice\b/);
  await page.getByRole('main').getByRole('link', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Driving' })).toHaveCount(0);
  await expect(dock).not.toHaveClass(/\bvoice\b/);
  // There and back in one go: Driving's draw is given up part way.
  await page.evaluate(async (away) => {
    const moved = () => new Promise((done) => { addEventListener('hashchange', done, { once: true }); });
    const there = moved();
    location.hash = '#/drive';
    await there;
    const back = moved();
    location.hash = away;
    await back;
  }, `#/trip/${trip}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Big Sur' })).toBeVisible();
  await expect(dock).not.toHaveClass(/\bvoice\b/);
});

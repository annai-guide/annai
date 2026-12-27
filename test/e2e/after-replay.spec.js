import { test, expect } from '@playwright/test';
import { openApp, startTrip, watchConsole, writeRecords } from './helpers.js';
import { seedMorning, at } from './after-kit.js';

test('the replay: the timeline, the route on a flat map and in words, scrubbing and playback (spec §13, §16.5)', async ({ page }) => {
  const errors = watchConsole(page);
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  await seedMorning(page, trip);
  await writeRecords(page, trip, { patch: { '/trip.json': { start: '2026-11-27', end: '2026-11-27' } } }); // Details offers a replay once dated
  await page.goto('/#/trips'); // and back: Details is drawn again, dated
  await page.goto(`/#/trip/${encodeURIComponent(trip)}`);
  await page.getByRole('link', { name: 'Replay' }).click();
  await expect(page.getByRole('heading', { name: 'Replay' })).toBeVisible();
  const timeline = page.getByRole('list', { name: 'Timeline' });
  await expect(timeline.getByRole('button')).toHaveText([
    /^\d\d:\d\dDrove \d+(\.\d)? mi · 30 min$/, /Bixby Creek Bridge · 20 min · stamp/, /^09:35Shiori: Bixby Creek Bridge$/,
    /^09:36You: Sam wants to see the sea lions\.$/, /^09:45Photo 2026-11-27-0945\.jpg$/, /^\d\d:\d\dDrove .*partly unseen/, /^16:40–18:15Hearst Castle · 1 hr, 35 min$/,
  ]);
  await expect(timeline.locator('li.card')).toHaveCount(0); // a card entry isn't drawn as a card box
  const map = page.getByRole('img', { name: /^The route: \d+(\.\d)? mi on the road, from Bixby Creek Bridge to Hearst Castle, with 2 stops and 1 stamp\.$/ });
  await expect(map).toBeVisible();
  expect((await page.locator('svg.route-map polyline.route-all').first().getAttribute('points'))?.split(' ').length).toBeGreaterThan(100);
  await expect(page.locator('svg.route-map line.route-jump')).toHaveCount(1);
  const scrub = page.getByLabel('Time in the trip');
  await scrub.fill(String(at('09:40')));
  await expect(page.locator('.replay-where')).toHaveText('At Bixby Creek Bridge');
  await expect(page.locator('.replay-shown')).toContainText('Sam wants to see the sea lions.');
  await expect(scrub).toHaveAttribute('aria-valuetext', /09:40, At Bixby Creek Bridge$/);
  await timeline.getByRole('button', { name: /Photo 2026-11-27-0945\.jpg/ }).click();
  await expect(page.locator('.replay-shown img')).toHaveAttribute('src', /^blob:/);
  await timeline.getByRole('button', { name: /Shiori: Bixby Creek Bridge/ }).click();
  await expect(page.locator('.replay-shown .card-title')).toHaveText('Bixby Creek Bridge'); // the card, through the card renderer
  await expect(page.locator('.replay-shown .md strong')).toHaveText('1932');
  await page.getByLabel('Speed').selectOption({ label: '1 hour a second' });
  const time = page.locator('.replay-time');
  const was = await time.textContent();
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(time).not.toHaveText(/** @type {string} */ (was));
  await expect(page.locator('.replay-where')).toHaveText('At Hearst Castle', { timeout: 20_000 }); // it plays to the end and stops there
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await page.getByRole('button', { name: 'Play' }).click(); // at the end: it starts again
  await page.goto('/#/trips'); // leaving while it plays
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test("the replay of a trip planned weeks before opens as the trip begins, with its own photos: no planning line, no day of it, and no booking's picture, which is in Files", async ({ page }) => {
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur', { start: '2026-11-27', end: '2026-11-28' });
  await seedMorning(page, trip);
  await page.evaluate(async (trip) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { Workspace } = await load('/src/core/workspace.js');
    const { logEvent } = await load('/src/core/events.js');
    const store = await createIdbStore();
    const ws = new Workspace(store);
    const at = Date.parse('2026-11-06T20:00:00-08:00');
    await logEvent(store, trip, { type: 'msg.user', actor: 'user', data: { text: 'Plan us a weekend by the sea.' } }, at);
    // GPS left on at home: the first reading after the conversation is opened is kept.
    await logEvent(store, trip, { type: 'location', actor: 'system', data: { lat: 37.9, lng: -122.5, accuracy: 8 } }, at + 60_000);
    // A stop there that earned a stamp: no day of the trip for that.
    await logEvent(store, trip, { type: 'trigger.fired', actor: 'system', data: { type: 'plan', event: 'arrived', place: { name: 'Ticket office', lat: 37.9, lng: -122.5 } } }, at + 120_000);
    await ws.write(trip, '/files/confirmation.jpg', await (await fetch('/assets/icons/icon-192.png')).arrayBuffer().then((b) => new Uint8Array(b)), { author: 'user', type: 'image/png', meta: { taken: '2026-11-27T08:00:00' } });
    await ws.write(trip, '/bookings/inn.json', { id: 'inn', kind: 'lodging', status: 'unverified', unsure: [], source: '/trip/files/confirmation.jpg', title: 'Test Harbour Inn', start: { at: '2026-11-27T19:00:00-08:00', tz: 'America/Los_Angeles' } }, { author: 'shiori' });
    store.close();
  }, trip);
  await page.goto('/#/trips'); // and back: Details is drawn again, with its files
  await page.goto(`/#/trip/${encodeURIComponent(trip)}`);
  await expect(page.locator('.trip-files')).toContainText('Test Harbour Inn');
  await page.getByRole('link', { name: 'Replay' }).click();
  const timeline = page.getByRole('list', { name: 'Timeline' });
  await expect(timeline.getByRole('button')).toHaveCount(7); // the morning's own, as in the test above
  await expect(timeline).not.toContainText('Plan us a weekend');
  await expect(timeline).not.toContainText('Ticket office');
  await expect(timeline).not.toContainText('confirmation');
  await expect(timeline.getByRole('button', { name: /^09:45\s*Photo 2026-11-27-0945\.jpg/ })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Days' })).toHaveCount(0); // one day: no tabs
  const scrub = page.getByLabel('Time in the trip');
  await expect(scrub).toHaveAttribute('min', String(at('09:00')));
  await expect(page.locator('.replay-where')).toHaveText('Driving');
});

test('two photos with no date, added after the trip, stand at one moment: each is shown at its own tap, and says no time', async ({ page }) => {
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur', { start: '2026-11-27', end: '2026-11-27' });
  await seedMorning(page, trip);
  await page.evaluate(async (trip) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { Workspace } = await load('/src/core/workspace.js');
    const store = await createIdbStore();
    const ws = new Workspace(store);
    ws.now = () => Date.parse('2026-12-05T10:00:00-08:00');
    for (const size of [192, 512]) await ws.write(trip, `/files/friend-${size}.png`, new Uint8Array(await (await fetch(`/assets/icons/icon-${size}.png`)).arrayBuffer()), { author: 'user', type: 'image/png' });
    store.close();
  }, trip);
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/replay`);
  const timeline = page.getByRole('list', { name: 'Timeline' });
  const picture = page.locator('.replay-shown img');
  for (const name of ['friend-192.png', 'friend-512.png', 'friend-192.png']) {
    await timeline.getByRole('button', { name: `Photo ${name}`, exact: true }).click(); // the row's words hold no time
    await expect(picture).toHaveAttribute('alt', `Photo ${name}`);
    await expect(picture).toHaveAttribute('src', /^blob:/);
    await expect(page.locator('.replay-shown figcaption .sub')).toHaveText('');
    await expect(timeline.locator('.replay-entry.now')).toContainText(name);
  }
});

test("the moment's spoken line never tells another moment than the scrubber's, after a drag or a tap on a stop", async ({ page }) => {
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  await seedMorning(page, trip);
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/replay`);
  const told = page.locator('.replay-now [aria-live]');
  const scrub = page.getByLabel('Time in the trip');
  await page.getByLabel('Speed').selectOption({ label: '1 hour a second' });
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(told).toHaveText(/^\d\d:\d\d, \S/); // told as the place changes, while it plays
  await expect(page.locator('.replay-where')).toHaveText('At Hearst Castle', { timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(told).toHaveText(''); // stopped at the end, past the moment last told: the scrubber says it
  const timeline = page.getByRole('list', { name: 'Timeline' });
  await timeline.getByRole('button', { name: /Hearst Castle · 1 hr, 35 min/ }).click(); // a tap on a stop: that moment, told
  await expect(told).toHaveText('16:40, At Hearst Castle');
  await expect(scrub).toHaveAttribute('aria-valuetext', /16:40, At Hearst Castle$/);
  await scrub.fill(String(at('09:40'))); // a drag, paused
  await expect(page.locator('.replay-where')).toHaveText('At Bixby Creek Bridge');
  await expect(told).toHaveText('');
  await timeline.getByRole('button', { name: /Bixby Creek Bridge · 20 min/ }).click();
  await expect(told).toHaveText(/^09:\d\d, At Bixby Creek Bridge$/);
});

test('a trip with nothing recorded has nothing to replay, and says why', async ({ page }) => {
  await openApp(page);
  const trip = await startTrip(page, 'Not yet');
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/replay`);
  await expect(page.getByText(/^Nothing to replay yet on the dates set in Details\./)).toBeVisible();
});

test("leaving the replay while it is paused on a photo lets the photo's memory go", async ({ page }) => {
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  await seedMorning(page, trip);
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/replay`);
  await page.getByRole('list', { name: 'Timeline' }).getByRole('button', { name: /Photo 2026-11-27-0945\.jpg/ }).click();
  const img = page.locator('.replay-shown img');
  await expect(img).toHaveAttribute('src', /^blob:/);
  const url = /** @type {string} */ (await img.getAttribute('src'));
  /** Whether the photo at a blob: address can still be loaded. @param {string} u */
  const loads = (u) => page.evaluate((src) => new Promise((resolve) => {
    const i = new Image();
    i.onload = () => resolve('kept');
    i.onerror = () => resolve('gone');
    i.src = src;
  }), u);
  expect(await loads(url)).toBe('kept');
  await page.goto('/#/trips'); // paused: no playback loop to notice
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
  await expect.poll(() => loads(url)).toBe('gone');
});

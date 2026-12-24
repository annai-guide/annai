import { test, expect } from '@playwright/test';
import { openApp, FIRST_DRAW, pastWelcome, waitForServiceWorker, startModelServer, addProvider, anthropicToolReply, startTrip, writeRecords, writeEvent, filterTrace, goToHash } from './helpers.js';

const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
const sleep = { name: 'sleep', input: {} };
const BIXBY = { name: 'Bixby Creek Bridge', lat: 36.3715, lng: -121.9017 };
/** An ISO time some minutes after t, in UTC. @param {number} t @param {number} min */
const plus = (t, min) => new Date(t + min * 60_000).toISOString().replace(/\.\d+Z$/, 'Z');

/** Shiori's main model on a stand-in Anthropic endpoint, and a trip. @param {any} page @param {string} origin */
async function setUp(page, origin) {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${origin}/b`, key: 'sk-test-b', model: 'b-model' });
  await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
  await page.getByRole('button', { name: 'Add to main' }).click();
  await page.goto('/#/trips');
  return startTrip(page, 'Big Sur');
}

/** Turns live mode on from the chip. @param {any} page */
async function liveOn(page) {
  await page.locator('.live-chip').click();
}

/** Waits until her watch_set of this trip has run: "Tap to talk" shows before her reply too. @param {any} page @param {string} trip */
async function watchStands(page, trip) {
  await expect.poll(() => page.evaluate(async (trip) => {
    const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
    const store = await createIdbStore();
    const done = await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(trip, { types: ['tool.result'] }));
    store.close();
    return done.map((/** @type {any} */ e) => e.data.name);
  }, trip)).toContain('watch_set');
}

/** The page as if the phone locked (true) or unlocked (false). @param {any} page @param {boolean} hidden */
async function locked(page, hidden) {
  await page.evaluate((h) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

test('a watch Shiori sets fires on arriving; she is told where you are; the trace shows the road (spec §11.3, §6.3)', async ({ page, context }) => {
  const llm = await startModelServer({
    '/b/v1/messages': [
      sse(anthropicToolReply([{ name: 'watch_set', input: { when: { type: 'enter', lat: BIXBY.lat, lng: BIXBY.lng, radius: 200, name: 'Bixby Bridge' }, fallback: 'Bixby Bridge, just ahead.' } }, sleep])),
      sse(anthropicToolReply([{ name: 'speak', input: { text: 'Bixby Bridge is on your right.' } }, sleep])),
    ],
  });
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 36.40, longitude: -121.90, accuracy: 10 });
    const trip = await setUp(page, llm.origin);
    await writeRecords(page, trip, { write: { '/plan/bixby.json': { id: 'bixby', title: 'Bixby Bridge photo stop', fixed: false, start: { at: plus(Date.now(), 60), tz: 'UTC' }, place: BIXBY } } });
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}`); // a screen with the dock
    await page.reload(); // written outside the app's own files layer: live mode reads the plan again as it starts
    await expect(page.getByRole('heading', { name: 'Big Sur' })).toBeVisible(FIRST_DRAW);
    await liveOn(page);
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(1);
    expect(JSON.stringify(llm.bodies('/b/v1/messages')[0])).toContain('The user turned GPS on');
    // Her watch must stand before the phone moves: one set there already tells nothing.
    await watchStands(page, trip);
    await context.setGeolocation({ latitude: BIXBY.lat, longitude: BIXBY.lng, accuracy: 10 });
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(2);
    const second = JSON.stringify(llm.bodies('/b/v1/messages')[1]);
    expect(second).toContain('fired: you entered Bixby Bridge');
    expect(second).toContain('place: near Bixby Creek Bridge');
    await page.goto('/#/talk');
    await expect(page.locator('.convo .shiori p').last()).toHaveText('Bixby Bridge is on your right.');
    await page.goto('/#/trace');
    await filterTrace(page, { kind: 'GPS' });
    await expect(page.locator('ol.trace .k', { hasText: 'trigger.fired' }).first()).toBeVisible();
    await filterTrace(page, { kind: 'Location' });
    await expect(page.locator('ol.trace .k', { hasText: 'location' }).first()).toBeVisible();
    await filterTrace(page, { kind: 'Everything' });
    await expect(page.locator('ol.trace .k', { hasText: /^location$/ })).toHaveCount(0);
  } finally {
    await llm.stop();
  }
});

test("no model can be reached: annai shows the plan's reminder itself, and the conversation says so (spec §11.3, §17)", async ({ page }) => {
  const refused = { status: 401, type: 'application/json', body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) };
  const llm = await startModelServer({ '/b/v1/messages': refused });
  try {
    const start = Date.now();
    await page.clock.install({ time: start });
    const trip = await setUp(page, llm.origin);
    await writeRecords(page, trip, { write: { '/plan/tea.json': { id: 'tea', title: 'Tea at the inn', fixed: true, start: { at: plus(start, 16), tz: 'UTC' } } } });
    await page.reload(); // written outside the app's own files layer: it reads the plan again as it starts
    await expect(page.locator('main.view > *')).toBeVisible(FIRST_DRAW);
    // The plan's "coming up" is due 15 minutes before the start, at +1 min; the clock jumps to +4 min, so it fires late and counts the 12 minutes left
    // (11 if the page ran 30 s or more on its own clock before), as the phone's own notification does.
    await page.clock.fastForward(240_000);
    await expect(page.locator('.notice', { hasText: 'Reminder' })).toContainText(/In 1[12] min: Tea at the inn at/);
    await expect(page.locator('.notice', { hasText: "Shiori can't reach her model" })).toBeVisible();
    await page.goto('/#/talk');
    await expect(page.locator('.convo .line-reminder').filter({ hasText: 'annai · shown' })).toContainText(/In 1[12] min: Tea at the inn at/);
  } finally {
    await llm.stop();
  }
});

test('the phone locked and unlocked: one catch-up wake, with the time away and what came due, late (spec §11.4)', async ({ page, context }) => {
  const start = Date.now();
  const llm = await startModelServer({
    '/b/v1/messages': [
      sse(anthropicToolReply([{ name: 'watch_set', input: { when: { type: 'time', at: plus(start, 10) }, fallback: 'Ten minutes are up.' } }, sleep])),
      sse(anthropicToolReply([sleep])),
    ],
  });
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 36.40, longitude: -121.90, accuracy: 10 });
    await page.clock.install({ time: start });
    const trip = await setUp(page, llm.origin);
    await goToHash(page, `#/trip/${encodeURIComponent(trip)}`); // a screen with the dock
    await liveOn(page);
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(1);
    await watchStands(page, trip); // the phone locks and the clock jumps only once it stands: run after the jump, its time has passed
    await expect(page.locator('.talk-label')).toHaveText('Tap to talk');
    await locked(page, true);
    await page.clock.fastForward('15:00');
    expect(llm.bodies('/b/v1/messages').length).toBe(1); // nothing while locked
    await locked(page, false);
    await context.setGeolocation({ latitude: 36.41, longitude: -121.90, accuracy: 10 });
    await page.clock.fastForward(16_000); // at most 15 s for a fix
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(2);
    const body = JSON.stringify(llm.bodies('/b/v1/messages')[1]);
    expect(body).toMatch(/Catch-up: annai was off screen for 15 min/);
    expect(body).toMatch(/fired: the time came: \w{3} \d{4}-\d\d-\d\d \d\d:\d\d \(GMT[^)]*\) \(late by 5 min: annai was off screen\)/);
  } finally {
    await llm.stop();
  }
});

test('the drive\'s one record is kept in this browser as the page goes off screen, and Erase takes it, though the page goes after it', async ({ page, context }) => {
  const record = () => page.evaluate(() => JSON.parse(localStorage.getItem('annai.drive') ?? 'null'));
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 36.40, longitude: -121.90, accuracy: 10 });
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  await goToHash(page, `#/trip/${encodeURIComponent(trip)}`); // a screen with the dock
  await liveOn(page);
  // Off screen and back until the first fix has come: the record then says where the odometer counts from.
  await expect.poll(async () => {
    await locked(page, true);
    await locked(page, false);
    return (await record())?.odo?.lat;
  }).toBe(36.40);
  expect((await record()).odometer).toBe(0);
  await page.goto('/#/settings');
  await page.getByLabel('Type ERASE to confirm').fill('ERASE');
  await page.getByRole('button', { name: 'Erase now' }).click();
  await pastWelcome(page);
  expect(await record()).toBeNull();
});

test('location refused: a card with steps for this phone, and "Where are you?" with the plan\'s places (spec §17)', async ({ page }) => {
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  // At this moment in the phone's own zone, so the Itinerary has a today tab at any hour (the item's day in UTC is another day for hours of every day elsewhere).
  const start = await page.evaluate(async () => {
    const { isoInZone, deviceZone } = await import(/** @type {string} */ ('/src/core/time.js'));
    return { at: isoInZone(Date.now(), deviceZone()), tz: deviceZone() };
  });
  await writeRecords(page, trip, { write: { '/plan/bixby.json': { id: 'bixby', title: 'Bixby Bridge photo stop', fixed: false, start, place: BIXBY } } });
  await goToHash(page, `#/trip/${encodeURIComponent(trip)}`); // a screen with the dock
  await page.reload(); // written outside the app's own files layer: live mode reads the plan again as it starts
  await expect(page.getByRole('heading', { name: 'Big Sur' })).toBeVisible(FIRST_DRAW); // a first draw, as openApp's and startTrip's
  await liveOn(page);
  const card = page.locator('.notice', { hasText: "annai can't see where you are" });
  await expect(card).toContainText(/On (iPhone|Android):/);
  await expect(page.locator('.live-chip')).toHaveText('No GPS');
  // The card's button goes to Driving, where "Where are you?" is (timeline stage 8: in place of the path in words, through Now).
  await card.getByRole('button', { name: 'Say where you are' }).click();
  await expect.poll(() => new URL(page.url()).hash).toBe('#/drive');
  await expect(card).toHaveCount(0); // a card's button dismisses it
  await page.getByRole('button', { name: 'Bixby Creek Bridge' }).click();
  await goToHash(page, `#/trip/${encodeURIComponent(trip)}/plan`); // today's Itinerary says where you are (Now did until stage 8)
  await expect(page.locator('.today-top .now-place')).toHaveText('At Bixby Creek Bridge');
  // annai starts again with location still refused: the card isn't shown again.
  await page.reload();
  await expect(page.locator('.live-chip')).toHaveText('No GPS', FIRST_DRAW);
  await expect(page.locator('.notice', { hasText: "annai can't see where you are" })).toHaveCount(0);
});

test('a plan item Shiori changed can be put back with one tap (spec §11.5)', async ({ page }) => {
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  const at = plus(Date.parse('2026-11-27T21:45:00Z'), 0);
  await writeRecords(page, trip, { write: { '/plan/mcway.json': { id: 'mcway', title: 'McWay Falls', fixed: false, start: { at, tz: 'UTC' } } } });
  await writeRecords(page, trip, { author: 'shiori', patch: { '/plan/mcway.json': { start: { at: '2026-11-27T22:00:00Z', tz: 'UTC' } } } });
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
  await page.getByRole('tab').first().click();
  await expect(page.locator('.plan-row')).toContainText('22:00');
  await page.getByRole('button', { name: 'Changed by Shiori · Undo' }).click();
  await expect(page.locator('.plan-row')).toContainText('21:45');
  await expect(page.getByRole('button', { name: 'Changed by Shiori · Undo' })).toHaveCount(0);
});

test('Undo takes back all that Shiori changed for the last request and nothing they have not seen, named as the item is after, and removes one she added, after asking (B3)', async ({ page }) => {
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  const start = (/** @type {string} */ at) => ({ at: `2026-11-27T${at}:00Z`, tz: 'UTC' });
  await writeRecords(page, trip, { write: { '/plan/mcway.json': { id: 'mcway', title: 'McWay Falls', fixed: false, start: start('21:45') }, '/plan/bixby.json': { id: 'bixby', title: 'Bixby Bridge', fixed: false, start: start('22:30') } } });
  // The traveller's line, logged before what she writes for it, as the loop does.
  const asked = () => writeEvent(page, trip, { type: 'msg.user', data: {} });
  const hers = (/** @type {Record<string, any>} */ patch) => writeRecords(page, trip, { author: 'shiori', patch });
  await asked();
  await hers({ '/plan/mcway.json': { start: start('22:00') } });
  await hers({ '/plan/mcway.json': { notes: 'Later, for the light.' } });
  await writeRecords(page, trip, { author: 'shiori', write: { '/plan/pfeiffer.json': { id: 'pfeiffer', title: 'Pfeiffer Beach', fixed: false, start: start('23:00') } } });
  await asked();
  await hers({ '/plan/bixby.json': { title: 'Bixby Viewpoint' } });
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
  await page.getByRole('tab').first().click();
  const mcway = page.locator('.plan-row', { hasText: 'McWay' });
  await expect(mcway).toContainText('22:00');
  // She writes for a new request while the Itinerary stands: the tap shows it, and takes nothing back that they haven't seen.
  await asked();
  await hers({ '/plan/mcway.json': { title: 'McWay Cove' } });
  await hers({ '/plan/mcway.json': { start: start('22:20') } });
  await mcway.getByRole('button', { name: 'Changed by Shiori · Undo' }).click();
  await expect(mcway).toContainText('McWay Cove');
  await expect(mcway).toContainText('22:20');
  await expect(page.locator('.toast')).toHaveCount(0);
  // The next tap takes back that request, all its changes (one written since the row was drawn too), and not the one before it.
  await hers({ '/plan/mcway.json': { notes: 'The view is best from the overlook.' } });
  await mcway.getByRole('button', { name: 'Changed by Shiori · Undo' }).click();
  await expect(mcway.getByRole('button', { name: /Undo/ })).toHaveCount(0);
  await expect(mcway).toContainText('McWay Falls');
  await expect(mcway).toContainText('22:00');
  await expect(page.locator('.toast')).toContainText("Undone: McWay Falls is back as it was before Shiori's last change.");
  // Named as it is after the Undo: the place it is back at, not the one just left.
  await page.locator('.plan-row', { hasText: 'Bixby Viewpoint' }).getByRole('button', { name: 'Changed by Shiori · Undo' }).click();
  await expect(page.locator('.toast').last()).toContainText("Undone: Bixby Bridge is back as it was before Shiori's last change.");
  await page.locator('.plan-row', { hasText: 'Pfeiffer Beach' }).getByRole('button', { name: 'Added by Shiori · Undo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.plan-row', { hasText: 'Pfeiffer Beach' })).toHaveCount(0);
  await expect(mcway).toBeVisible();
});

test("Trace → Live shows the firings, reminders and switches however many location points came after them; Location shows the points (B5)", async ({ page }) => {
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  await page.evaluate(async (scope) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { logEvent } = await load('/src/core/events.js');
    const store = await createIdbStore();
    await logEvent(store, scope, { type: 'trigger.fired', actor: 'system', data: { watch: 'plan:lunch:leave', text: 'Plan: time to leave soon for "Lunch at Nepenthe"' } });
    for (let i = 0; i < 400; i++) await logEvent(store, scope, { type: 'location', actor: 'system', data: { lat: 36.3 + i / 1e4, lng: -121.9, accuracy: 8 } });
    store.close();
  }, trip);
  await page.goto('/#/trace');
  await filterTrace(page, { kind: 'GPS' });
  await expect(page.locator('ol.trace .k', { hasText: 'trigger.fired' })).toHaveCount(1);
  await expect(page.locator('ol.trace .k', { hasText: /^location$/ })).toHaveCount(0);
  await filterTrace(page, { kind: 'Location' });
  await expect(page.locator('ol.trace .k', { hasText: /^location$/ })).toHaveCount(300);
  await filterTrace(page, { kind: 'GPS', type: 'trigger' });
  await expect(page.locator('ol.trace .k', { hasText: 'trigger.fired' })).toHaveCount(1);
});

test('the GPS chip is a switch on a narrow phone: no menu; with no location, Driving asks where you are, from the plan\'s places', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  await writeRecords(page, trip, { write: { '/plan/bixby.json': { id: 'bixby', title: 'Bixby Bridge photo stop', fixed: false, start: { at: plus(Date.now(), 60), tz: 'UTC' }, place: BIXBY } } });
  await goToHash(page, `#/trip/${encodeURIComponent(trip)}`); // a screen with the dock
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Big Sur' })).toBeVisible(FIRST_DRAW);
  const chip = page.locator('.live-chip');
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(chip).not.toHaveAttribute('aria-haspopup', /./);
  await liveOn(page);
  await expect(chip).toHaveText('No GPS');
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'GPS' })).toHaveCount(0);
  await page.goto('/#/drive');
  await expect(page.locator('.screen.drive').getByText('Where are you?')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Bixby Creek Bridge' })).toHaveCount(1);
  await chip.click();
  await expect(chip).toHaveText('GPS off');
  await expect(page.locator('.screen.drive').getByText('Where are you?')).toHaveCount(0);
});

import { test, expect } from '@playwright/test';
import { openApp, waitForServiceWorker, startModelServer, addProvider, anthropicToolReply, startTrip, watchConsole, writeEvent, writeRecords, fakeWakeLock, screenHeld } from './helpers.js';
import { seedMorning } from './after-kit.js';

const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
const sleep = { name: 'sleep', input: {} };
/**
 * How long the screen may take to be let go once the page shows the write ended: it is let go as the write ends (`during`'s finally in
 * src/ui/wake-lock.js), so it can be short, and 2 s is shorter than the stand-in model's answer to a stopped write (3 s after its request),
 * so a let-go that waits for that answer, or comes seconds late, fails. Given in expect.poll's options form, as a message string alone takes the
 * expect's 10 s.
 */
const LET_GO_MS = 2_000;
const RECAP = '# A morning on Highway 1\n\n## Friday, November 27\n\nThe fog lifted over **Bixby Creek Bridge**. [More](javascript:alert(1)) <img src=x onerror="window.__pwned=1">';

/** Shiori's main model and a utility model, each on a stand-in Anthropic endpoint. @param {any} page @param {string} origin */
async function models(page, origin) {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${origin}/b`, key: 'sk-test-b', model: 'b-model' });
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Writer', url: `${origin}/u`, key: 'sk-test-u', model: 'u-model' });
  // Each role's list is drawn again once a model joins it: wait for that before the next.
  await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
  await page.getByRole('button', { name: 'Add to main' }).click();
  await expect(page.getByLabel('Add a model to main').locator('option', { hasText: 'b-model' })).toHaveCount(0);
  await page.getByLabel('Add a model to utility').selectOption({ label: 'Writer / u-model' });
  await page.getByRole('button', { name: 'Add to utility' }).click();
  await expect(page.getByLabel('Add a model to utility').locator('option', { hasText: 'u-model' })).toHaveCount(0);
}

test('the recap: written by the utility model from the trip in words, shown safely, told by Shiori (spec §13)', async ({ page }) => {
  const errors = watchConsole(page);
  const llm = await startModelServer({ '/b/v1/messages': sse(anthropicToolReply([sleep])), '/u/v1/messages': sse(anthropicToolReply([], RECAP)) });
  try {
    await models(page, llm.origin);
    // Custom provider's look at each address is answered 404 and 400 by design, which a browser logs as failed loads.
    errors.splice(0, errors.length, ...errors.filter((e) => !/^Failed to load resource: the server responded with a status of 40[045] /.test(e)));
    await page.goto('/#/trips');
    const trip = await startTrip(page, 'Big Sur');
    await seedMorning(page, trip);
    await writeRecords(page, trip, { patch: { '/trip.json': { start: '2026-11-27', end: '2026-11-27' } } }); // Details offers a recap once dated
    // A stop logged now, outside the trip's dates: its stamp is on the trip's page and the Recap screen; what is sent for the recap leaves it out.
    await writeEvent(page, trip, { type: 'trigger.fired', data: { type: 'plan', event: 'arrived', place: { name: 'Ticket office', lat: 37.9, lng: -122.5 } } });
    // A friend's photo with no date of its own, added a week after the trip: it goes with no time and no stop's name.
    await page.evaluate(async (trip) => {
      const load = (/** @type {string} */ url) => import(url);
      const { createIdbStore } = await load('/src/core/store-idb.js');
      const { Workspace } = await load('/src/core/workspace.js');
      const store = await createIdbStore();
      const ws = new Workspace(store);
      ws.now = () => Date.parse('2026-12-05T10:00:00-08:00');
      await ws.write(trip, '/files/friend.jpg', new Uint8Array([1]), { author: 'user', type: 'image/jpeg' });
      store.close();
    }, trip);
    await page.goto('/#/trips'); // and back: Details is drawn again, dated
    await page.goto(`/#/trip/${encodeURIComponent(trip)}`);
    await expect(page.getByRole('img', { name: /^2 stamps: / })).toBeVisible();
    await page.getByRole('link', { name: 'Recap' }).click();
    await expect(page.getByRole('heading', { name: 'Recap' })).toBeVisible();
    await expect(page.getByText(/^No recap yet\..*what you said, the cards Shiori showed you/)).toBeVisible();
    await expect(page.getByRole('img', { name: /^2 stamps: / })).toBeVisible();
    await page.getByText(/^What goes to Writer \/ u-model/).click();
    await expect(page.locator('.sent li')).toHaveText([/name, dates and time zone, and the travel party/, /^Where you stayed/, /^How far you drove/, /from those days/, /notes and memory/, /^Each photo's file name and size in pixels, its date and time,/, /^Up to 6 photos/]);
    await page.getByRole('button', { name: 'Write the recap' }).click();
    const text = page.locator('.recap-text');
    await expect(text).toContainText('The fog lifted over Bixby Creek Bridge.', { timeout: 20_000 });
    await expect(text.locator('strong')).toHaveText('Bixby Creek Bridge');
    await expect(text.locator('a')).toHaveCount(0); // a javascript: link stays text
    expect(await page.evaluate(() => /** @type {any} */ (window).__pwned)).toBeUndefined();
    const sent = JSON.stringify(llm.bodies('/u/v1/messages')[0]);
    expect(sent).toContain('stayed\\tBixby Creek Bridge\\t\\tyes');
    expect(sent).not.toContain('Ticket office');
    expect(sent).toContain('Sam wants to see the sea lions.');
    expect(sent).toContain('/trip/files/2026-11-27-0945.jpg'); // listed
    expect(sent).toContain('not known\\t/trip/files/friend.jpg\\t\\t'); // nothing made up for it
    expect(sent).not.toContain('"type":"image"'); // not sent: this model takes no photos (7a choice 4)
    expect((sent.match(/-121\.\d{3,}/g) ?? []).length).toBeLessThanOrEqual(2); // never the track itself
    await page.getByRole('button', { name: 'Hear Shiori tell it' }).click();
    await expect.poll(() => JSON.stringify(llm.bodies('/b/v1/messages').at(-1) ?? '')).toContain("asked to hear the trip's recap");
    await expect(page.getByRole('button', { name: 'Write it again' })).toBeVisible();
    await page.getByRole('link', { name: 'Edit' }).click();
    await expect(page.getByRole('heading', { name: '/recap.md' })).toBeVisible();
    await expect(page.locator('.crumbs a')).toContainText('Recap'); // Back goes to where Edit was tapped, by its name
    expect(errors).toEqual([]);
  } finally {
    await llm.stop();
  }
});

test("a recap that can't be written says why and what to do; with no model the button waits for one; the screen is kept on while it is tried, GPS off, and let go when it fails", async ({ page }) => {
  const refused = { status: 401, type: 'application/json', body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) };
  const llm = await startModelServer({ '/b/v1/messages': refused, '/u/v1/messages': { ...refused, delayMs: 2000 } }); // the refusal waits, so the poll can see the screen held while it is tried
  try {
    await fakeWakeLock(page);
    await openApp(page);
    const bare = await startTrip(page, 'No models yet');
    await page.goto(`/#/trip/${encodeURIComponent(bare)}/recap`);
    await expect(page.getByRole('button', { name: 'Write the recap' })).toBeDisabled();
    await expect(page.getByText('No model is set up to write it yet.')).toBeVisible();
    await models(page, llm.origin);
    await page.goto(`/#/trip/${encodeURIComponent(bare)}/recap`);
    await expect.poll(() => screenHeld(page)).toBe(false);
    await page.getByRole('button', { name: 'Write the recap' }).click();
    await expect.poll(() => screenHeld(page), 'held while it is tried').toBe(true);
    const card = page.locator('.notice', { hasText: "The recap wasn't written" });
    await expect(card).toContainText('Check Settings → Models, then try again.');
    // Each model that failed, by its provider's name first (the user, 2026-11-16).
    await expect(card).toContainText('No model could write it. Writer / u-model: ');
    await expect(page.getByRole('button', { name: 'Write the recap' })).toBeEnabled();
    await expect.poll(() => screenHeld(page), { message: 'let go once it failed', timeout: LET_GO_MS }).toBe(false);
  } finally {
    await llm.stop();
  }
});

test('a recap being written is remembered when the screen is drawn again, so it is written once; leaving the screen stops it; the screen is kept on while it is written, GPS off, and let go when it is written or stopped', async ({ page }) => {
  const slow = { ...sse(anthropicToolReply([], RECAP)), delayMs: 3000 };
  const llm = await startModelServer({ '/b/v1/messages': sse(anthropicToolReply([sleep])), '/u/v1/messages': slow });
  try {
    await fakeWakeLock(page);
    await models(page, llm.origin);
    await page.goto('/#/trips');
    const trip = await startTrip(page, 'Big Sur');
    await seedMorning(page, trip);
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/recap`);
    await expect.poll(() => screenHeld(page), 'GPS off, and nothing of hers running').toBe(false);
    await page.getByRole('button', { name: 'Write the recap' }).click();
    await expect.poll(() => llm.bodies('/u/v1/messages').length).toBe(1);
    await expect.poll(() => screenHeld(page), 'held while it is written').toBe(true);
    await page.evaluate(() => dispatchEvent(new HashChangeEvent('hashchange'))); // the screen is drawn again
    await expect(page.getByRole('button', { name: 'Write the recap' })).toBeDisabled();
    await expect(page.getByRole('status').filter({ hasText: 'Writing it' })).toBeVisible();
    await expect(page.locator('.recap-text')).toContainText('The fog lifted over Bixby Creek Bridge.', { timeout: 20_000 });
    expect(llm.bodies('/u/v1/messages').length).toBe(1);
    await expect.poll(() => screenHeld(page), { message: 'let go once written', timeout: LET_GO_MS }).toBe(false);
    // Write it again, then leave: it stops, and the recap stays as it was.
    await page.getByRole('button', { name: 'Write it again' }).click();
    await expect.poll(() => llm.bodies('/u/v1/messages').length).toBe(2);
    await expect.poll(() => screenHeld(page), 'held again').toBe(true);
    await page.goto('/#/trips');
    await expect.poll(() => screenHeld(page), { message: 'let go once the screen is left: the write stopped, not at its answer', timeout: LET_GO_MS }).toBe(false);
    await page.waitForTimeout(4000); // the model's answer came meanwhile, to a request that was stopped
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/recap`);
    await expect(page.getByRole('button', { name: 'Write it again' })).toBeEnabled();
    const versions = await page.evaluate(async (id) => {
      const load = (/** @type {string} */ url) => import(url);
      const { createIdbStore } = await load('/src/core/store-idb.js');
      const { Workspace } = await load('/src/core/workspace.js');
      const store = await createIdbStore();
      const n = (await new Workspace(store).history(id, '/recap.md')).length;
      store.close();
      return n;
    }, trip);
    expect(versions).toBe(1);
  } finally {
    await llm.stop();
  }
});

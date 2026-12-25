import { test, expect } from '@playwright/test';
import { startModelServer, anthropicToolReply, fixtureFiles, zipOf, modelSetUp, pickFile, atConversation, goHome, onTrip, openTalk } from './helpers.js';

const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });

/**
 * Installs a package from a zip through the Add screen and its install screen; one that replaces annai's
 * own parts is installed and used (milestone 6). @param {any} page @param {Buffer} zip @param {string} name @param {string} [button]
 */
export async function install(page, zip, name, button = 'Install anyway') {
  await pickFile(page, { name: `${name}.zip`, mimeType: 'application/zip', buffer: zip });
  await page.getByRole('button', { name: button, exact: true }).click();
  await expect(page.locator('.card', { hasText: name }).getByText('On', { exact: true })).toBeVisible();
}

test("a plugin's slots, plan row, screen and theme appear, and go when it is turned off (spec §16.4)", async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'sleep', input: {} }]))] });
  try {
    await modelSetUp(page, llm.origin);
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    await page.evaluate(async (trip) => {
      const at = (/** @type {string} */ p) => p;
      const { createIdbStore } = await import(at('/src/core/store-idb.js'));
      const { Workspace } = await import(at('/src/core/workspace.js'));
      const store = await createIdbStore();
      await new Workspace(store).write(trip, '/plan/falls.json', { id: 'falls', title: 'Pfeiffer Falls', kind: 'sight', fixed: false, priority: 1, start: { at: '2030-11-27T10:00:00-08:00', tz: 'America/Los_Angeles' } }, { author: 'user' });
      store.close();
    }, trip);
    await install(page, await zipOf(await fixtureFiles('trail-ui')), 'Trail UI', 'Install anyway and use it');
    const dock = page.getByRole('navigation', { name: 'Shiori' });
    await onTrip(page, async () => { // her bar, and the plugin's chips and actions in it, are on a trip's screens only
      await expect(dock.getByText('Trail ok')).toBeVisible();
      await dock.getByRole('button', { name: 'Trail check' }).click();
      await expect(page.getByText('Trail checked')).toBeVisible();
    });
    // Its screen with a tab is a link in home's row (a top-bar tab until timeline stage 8).
    await goHome(page);
    await page.locator('main .home-links').getByRole('link', { name: 'Hike' }).click();
    await expect(page.getByText('Hike screen')).toBeVisible();
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ai').trim())).toBe('rgb(0, 128, 96)');
    // Its plan row on the Itinerary (its section, at the top of today's, has its own test below).
    await page.goto('/#/plan');
    await expect(page.getByText('Pfeiffer Falls (trail row)')).toBeVisible();
    await page.goto(`/#/trip/${encodeURIComponent(trip)}`);
    await page.getByRole('link', { name: 'Trail log' }).click();
    await expect(page.getByText(`Trail log for ${trip}`)).toBeVisible();
    await page.goto('/#/settings');
    await page.getByRole('link', { name: /Trail settings/ }).click();
    await expect(page.getByText('Trail settings page')).toBeVisible();
    await expect(dock).toBeHidden(); // a plugin's page is a settings page: no bar
    // A write the app makes (a tool switch) reaches the plugin's hook.
    await page.goto('/#/tools');
    await page.getByRole('checkbox', { name: 'fetch', exact: true }).uncheck();
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).__trailWrites ?? 0)).toBeGreaterThan(0);
    await page.goto('/#/plugins');
    const restarted = page.waitForEvent('load'); // by itself: a third party's code ran
    await page.locator('.card', { hasText: 'Trail UI' }).getByRole('button', { name: 'Turn off' }).click();
    await restarted;
    await onTrip(page, () => expect(dock.getByText('Trail ok')).toHaveCount(0));
    await goHome(page);
    await expect(page.locator('main .home-links')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Hike' })).toHaveCount(0);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ai').trim())).not.toBe('rgb(0, 128, 96)');
  } finally {
    await llm.stop();
  }
});

test("a plugin can replace the avatar, the Now card (the top of the Itinerary's today) and the dock; turned off, annai's own come back", async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'sleep', input: {} }]))] });
  try {
    await page.clock.setFixedTime(NOON);
    await modelSetUp(page, llm.origin);
    await happeningToday(page);
    await install(page, await zipOf(await fixtureFiles('trail-look')), 'Trail look', 'Install anyway and use it');
    const dock = page.getByRole('navigation', { name: 'Shiori' });
    await onTrip(page, async () => { // her bar is on a trip's screens only
      await expect(dock.getByRole('button', { name: 'Talk to Shiori' })).toBeVisible();
      await expect(dock.getByRole('button', { name: 'Type' })).toHaveCount(0);
    });
    await page.goto('/#/plan');
    await expect(page.locator('.today-top').getByText('Trail Now card: Big Sur')).toBeVisible();
    await page.goto('/#/plugins');
    const restarted = page.waitForEvent('load'); // by itself: a third party's code ran
    await page.locator('.card', { hasText: 'Trail look' }).getByRole('button', { name: 'Turn off' }).click();
    await restarted;
    await onTrip(page, async () => {
      await expect(dock.getByRole('button', { name: 'Type' })).toBeVisible();
      await expect(dock.getByRole('button', { name: 'Talk to Shiori' })).toHaveCount(0);
    });
    await page.goto('/#/plan'); // and today's top on the Itinerary is annai's own again
    await expect(page.locator('.today-top .now-place')).toBeVisible();
    await expect(page.getByText('Trail Now card')).toHaveCount(0);
  } finally {
    await llm.stop();
  }
});

/** Makes the open trip one happening today by the test's clock, with an item today. @param {any} page */
async function happeningToday(page) {
  const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
  await page.evaluate(async (trip) => {
    const at = (/** @type {string} */ p) => p;
    const { createIdbStore } = await import(at('/src/core/store-idb.js'));
    const { Workspace } = await import(at('/src/core/workspace.js'));
    const store = await createIdbStore();
    const ws = new Workspace(store);
    await ws.patch(trip, '/trip.json', { start: '2030-11-26', end: '2030-11-28' }, { author: 'user' });
    await ws.write(trip, '/plan/falls.json', { id: 'falls', title: 'Testville Falls', kind: 'sight', fixed: false, priority: 1, start: { at: '2030-11-27T13:00:00Z', tz: 'UTC' } }, { author: 'user' });
    store.close();
  }, trip);
}
const NOON = new Date('2030-11-27T12:00:00Z'); // the same calendar day from Honolulu to Tokyo

test("the Itinerary's today draws a plugin's Now card and sections (Now's too, until timeline stage 8)", async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'sleep', input: {} }]))] });
  try {
    await page.clock.setFixedTime(NOON);
    await modelSetUp(page, llm.origin);
    await happeningToday(page);
    await install(page, await zipOf(await fixtureFiles('trail-ui')), 'Trail UI', 'Install anyway and use it');
    await install(page, await zipOf(await fixtureFiles('trail-look')), 'Trail look', 'Install anyway and use it');
    await page.goto('/#/plan');
    const top = page.locator('.today-top');
    await expect(top.getByText('Trail Now card: Big Sur')).toBeVisible();
    await expect(top.getByRole('region', { name: 'Trail' }).getByText('Trail section')).toBeVisible();
  } finally {
    await llm.stop();
  }
});

test("a Now card that throws on the Itinerary leaves annai's own there, and the day tabs work", async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'sleep', input: {} }]))] });
  try {
    await page.clock.setFixedTime(NOON);
    await modelSetUp(page, llm.origin);
    await happeningToday(page);
    const broken = {
      'annai-plugin.json': Buffer.from(JSON.stringify({ id: 'card-break', name: 'Card break', version: '1.0.0', api: 1, entry: 'index.js', replaces: ['now-card'] })),
      'index.js': Buffer.from(`export function activate(annai) {
        return annai.ui.component('now-card', { render: () => { throw new TypeError('now card broke'); } });
      }`),
    };
    await install(page, await zipOf(broken), 'Card break', 'Install anyway and use it');
    await page.goto('/#/plan');
    await expect(page.locator('.today-top .now-place')).toHaveText("GPS is off, so annai isn't following where you are.");
    await page.getByRole('tab').first().click();
    await expect(page.locator('.today-top')).toBeHidden();
    await page.getByRole('tab').nth(1).click();
    await expect(page.locator('.today-top .now-place')).toBeVisible();
    await expect(page.locator('.timetable .plan-row').filter({ hasText: 'Testville Falls' })).toBeVisible();
  } finally {
    await llm.stop();
  }
});

test("a status chip that throws doesn't break the dock; it counts against its plugin", async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'sleep', input: {} }]))] });
  try {
    await modelSetUp(page, llm.origin);
    const broken = {
      'annai-plugin.json': Buffer.from(JSON.stringify({ id: 'chip-breaks', name: 'Chip breaks', version: '1.0.0', api: 1, entry: 'index.js' })),
      'index.js': Buffer.from("export function activate(annai) { return annai.ui.slot('status-chip', { id: 'boom', render: () => { throw new TypeError('chip broke'); } }); }"),
    };
    await install(page, await zipOf(broken), 'Chip breaks');
    await onTrip(page, () => expect(page.getByRole('navigation', { name: 'Shiori' }).getByRole('button', { name: 'Type' })).toBeVisible());
    await page.goto('/#/trace?kind=Plugins');
    await expect(page.getByText(/chip broke/).first()).toBeVisible();
  } finally {
    await llm.stop();
  }
});

test("Shiori shows a plugin's kind of card: the plugin draws it, and its label names the kind", async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [
    // The second names choices and a photo the plugin does not draw: the announcer does not read what the card does not show.
    sse(anthropicToolReply([{ name: 'show', input: { card: { type: 'trail', data: { name: 'Pfeiffer Falls' } } } },
      { name: 'show', input: { card: { type: 'trail', data: { name: 'Hidden Beach' }, choice: ['Go', 'Stay'], image: '/trip/files/beach.jpg' } } }, { name: 'sleep', input: {} }])),
  ] });
  try {
    await modelSetUp(page, llm.origin);
    await install(page, await zipOf(await fixtureFiles('trail-ui')), 'Trail UI', 'Install anyway and use it');
    await page.goto('/#/talk');
    await atConversation(page);
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      const announcer = /** @type {HTMLElement} */ (document.querySelector('main [aria-live="polite"]'));
      w.announced = [];
      new MutationObserver(() => w.announced.push(announcer.textContent)).observe(announcer, { childList: true, characterData: true, subtree: true });
    });
    await page.getByRole('button', { name: 'Type' }).click();
    await page.getByLabel('Message to Shiori').fill('Show me the falls');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('.convo .trail-card')).toHaveText(['Trail: Pfeiffer Falls', 'Trail: Hidden Beach']);
    await expect(page.locator('.convo .who').last()).toHaveText('Shiori · Trail'); // in capitals by CSS
    // The announcer names her, as it does for a spoken line, rather than running the label into the card's words.
    expect(await page.evaluate(() => /** @type {any} */ (window).announced)).toEqual(['Shiori (Trail): Trail: Pfeiffer Falls', 'Shiori (Trail): Trail: Hidden Beach']);
  } finally {
    await llm.stop();
  }
});

test("a plugin's page saves the settings its schema asks for; a secret is kept as one and never shown", async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'sleep', input: {} }]))] });
  try {
    await modelSetUp(page, llm.origin);
    await install(page, await zipOf(await fixtureFiles('trail-ui')), 'Trail UI', 'Install anyway and use it');
    await page.getByRole('link', { name: 'Trail UI' }).click();
    await expect(page.getByRole('heading', { name: 'Trail UI' })).toBeVisible();
    await expect(page.getByText('This plugin gets full access to your trips and API keys.')).toBeVisible();
    await page.getByLabel('Trailhead').fill('Pfeiffer Big Sur'); // saved once it is left
    await page.getByLabel('Token').fill('trail-secret-123456');
    await page.getByRole('button', { name: 'Save', exact: true }).click(); // a secret has its own Save
    await expect(page.getByLabel('Token')).toHaveAttribute('placeholder', 'saved');
    await page.reload();
    await expect(page.getByLabel('Trailhead')).toHaveValue('Pfeiffer Big Sur');
    await expect(page.getByLabel('Token')).toHaveAttribute('placeholder', 'saved');
    expect(await page.content()).not.toContain('trail-secret-123456');
    const stored = await page.evaluate(async () => {
      const at = (/** @type {string} */ p) => p;
      const { createIdbStore } = await import(at('/src/core/store-idb.js'));
      const { Workspace } = await import(at('/src/core/workspace.js'));
      const store = await createIdbStore();
      const out = { file: await new Workspace(store).readText('sys:settings', '/plugin-settings/trail-ui.json'), secret: await store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.getSecret('plugin:trail-ui:token')) };
      store.close();
      return out;
    });
    expect(stored.file).toContain('Pfeiffer Big Sur');
    expect(stored.file).not.toContain('trail-secret-123456');
    expect(stored.secret).toBe('trail-secret-123456');
  } finally {
    await llm.stop();
  }
});

test("Reset on a plugin's page clears its settings and its secret: after a reload the form shows the defaults, and IndexedDB holds neither", async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'sleep', input: {} }]))] });
  try {
    await modelSetUp(page, llm.origin);
    await install(page, await zipOf(await fixtureFiles('trail-ui')), 'Trail UI', 'Install anyway and use it');
    await page.getByRole('link', { name: 'Trail UI' }).click();
    await expect(page.getByLabel('Trailhead')).toHaveValue('Big Sur Station');
    await page.getByLabel('Trailhead').fill('Pfeiffer Big Sur'); // saved once it is left
    await page.getByLabel('Token').fill('trail-secret-123456');
    await page.getByRole('button', { name: 'Save', exact: true }).click(); // a secret has its own Save
    await expect(page.getByLabel('Token')).toHaveAttribute('placeholder', 'saved');
    await page.getByRole('button', { name: 'Reset settings' }).click();
    await page.getByRole('button', { name: 'Tap again to reset' }).click();
    await expect(page.getByText('Cleared its settings (Trailhead) and its secrets (Token).')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Trailhead')).toHaveValue('Big Sur Station');
    await expect(page.getByLabel('Token')).toHaveValue('');
    await expect(page.getByLabel('Token')).toHaveAttribute('placeholder', '');
    // The plugin is still there and running.
    await onTrip(page, () => expect(page.getByRole('navigation', { name: 'Shiori' }).getByText('Trail ok')).toBeVisible());
    const stored = await page.evaluate(async () => {
      const at = (/** @type {string} */ p) => p;
      const { createIdbStore } = await import(at('/src/core/store-idb.js'));
      const { Workspace } = await import(at('/src/core/workspace.js'));
      const store = await createIdbStore();
      const ws = new Workspace(store);
      const out = {
        file: (await ws.readText('sys:settings', '/plugin-settings/trail-ui.json')) ?? null,
        history: (await ws.history('sys:settings', '/plugin-settings/trail-ui.json')).length,
        secrets: (await store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.listSecretIds())).filter((/** @type {string} */ s) => s.startsWith('plugin:trail-ui:')),
      };
      store.close();
      return out;
    });
    expect(stored).toEqual({ file: null, history: 0, secrets: [] });
  } finally {
    await llm.stop();
  }
});

test('8b-2: with a plugin\'s dock, the Conversation shows what Shiori says, and nothing goes wrong', async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'speak', input: { text: 'About two miles.' } }, { name: 'sleep', input: {} }]))] });
  /** @type {string[]} */
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  try {
    await modelSetUp(page, llm.origin);
    await install(page, await zipOf(await fixtureFiles('trail-look')), 'Trail look', 'Install anyway and use it');
    await openTalk(page); // her bar is on a trip's screens only
    await page.getByRole('navigation', { name: 'Shiori' }).getByRole('button', { name: 'Ask about the trail' }).click();
    await expect(page.locator('.convo .shiori p')).toHaveText('About two miles.');
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await llm.stop();
  }
});

test("8b-3: a Now card or plan row that fails is drawn by annai instead, whether it throws or its promise fails", async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'sleep', input: {} }]))] });
  try {
    await page.clock.setFixedTime(NOON); // the trip dated around it below: the Itinerary opens on today's, with its Now card
    await modelSetUp(page, llm.origin);
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    await page.evaluate(async (trip) => {
      const at = (/** @type {string} */ p) => p;
      const { createIdbStore } = await import(at('/src/core/store-idb.js'));
      const { Workspace } = await import(at('/src/core/workspace.js'));
      const store = await createIdbStore();
      const ws = new Workspace(store);
      await ws.patch(trip, '/trip.json', { start: '2030-11-26', end: '2030-11-28' }, { author: 'user' });
      await ws.write(trip, '/plan/falls.json', { id: 'falls', title: 'Pfeiffer Falls', kind: 'sight', fixed: false, priority: 1, start: { at: '2030-11-27T10:00:00-08:00', tz: 'America/Los_Angeles' } }, { author: 'user' });
      store.close();
    }, trip);
    const broken = {
      'annai-plugin.json': Buffer.from(JSON.stringify({ id: 'looks-break', name: 'Looks break', version: '1.0.0', api: 1, entry: 'index.js', replaces: ['now-card', 'plan-row'] })),
      'index.js': Buffer.from(`export function activate(annai) {
        const a = annai.ui.component('now-card', { render: () => { throw new TypeError('now card broke'); } });
        const b = annai.ui.component('plan-row', { render: async () => { throw new TypeError('row broke'); } });
        return () => { a(); b(); };
      }`),
    };
    await install(page, await zipOf(broken), 'Looks break', 'Install anyway and use it');
    await page.goto('/#/plan');
    await expect(page.locator('.today-top').getByText("GPS is off, so annai isn't following where you are.")).toBeVisible();
    await expect(page.locator('.today-top').getByRole('button', { name: 'Turn GPS on' })).toBeVisible();
    await expect(page.locator('.timetable .plan-row').filter({ hasText: 'Pfeiffer Falls' })).toBeVisible();
    expect(await page.locator('.plan-row:not(:visible)').count()).toBe(0);
  } finally {
    await llm.stop();
  }
});

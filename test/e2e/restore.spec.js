import { test, expect } from '@playwright/test';
import { startModelServer, anthropicToolReply, modelSetUp, buildAndSave, pastWelcome, goToHash, openApp, FIRST_DRAW } from './helpers.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, SYS_PLUGINS } from '../../src/core/scopes.js';
import { exportArchive, PRESETS } from '../../src/core/archive.js';

const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });

// The emulator pass (m9 #20, shot 310): a restore brought the providers back with the settings, but none of the
// plugins they need, and Custom provider could then be installed from nowhere.
test('a restore brings the providers back with the plugins they use, in one step, and Shiori answers', async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [sse(anthropicToolReply([{ name: 'speak', input: { text: 'Welcome back to Big Sur.' } }, { name: 'sleep', input: {} }]))] });
  try {
    await modelSetUp(page, llm.origin);
    await goToHash(page, '#/settings');
    await page.getByRole('button', { name: 'Export everything' }).click();
    const file = await buildAndSave(page);
    await page.getByLabel('Type ERASE to confirm').fill('ERASE');
    await page.getByRole('button', { name: 'Erase now' }).click();
    await pastWelcome(page);

    await page.getByLabel('Open an annai file').setInputFiles(file);
    await expect(page.getByRole('heading', { name: 'Open an annai file' })).toBeVisible();
    await page.getByLabel('Replace my settings').check();
    await page.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByText(/^Installed what your providers use: .*Custom provider/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^Installed what your providers use: .*Anthropic Messages/)).toBeVisible();

    // The sentence asking to restart comes with the button that does it (the second emulator re-check).
    await expect(page.getByText('Restart annai to use the imported settings and plugins.')).toBeVisible();
    // Pressing it restarts annai: the page loads again and annai is back.
    const restarted = page.waitForEvent('load');
    await page.getByRole('button', { name: 'Restart annai' }).click();
    await restarted;
    await expect(page.locator('main.view > *')).toBeVisible(FIRST_DRAW);
    // It starts on Trips, not on the import screen with nothing left to open (the third emulator pass).
    await expect(page.getByRole('heading', { name: 'Trips', level: 1 })).toBeVisible();
    expect(new URL(page.url()).hash).toBe('#/trips');
    await expect(page.getByRole('heading', { name: 'Open an annai file' })).toHaveCount(0);

    await page.goto('/#/plugins');
    await expect(page.getByRole('heading', { name: 'Plugins' })).toBeVisible();
    await expect(page.locator('.card', { hasText: 'Custom provider' }).getByText('On', { exact: true })).toBeVisible();
    // As the import asks: annai has restarted, and the provider is there with its plugin.
    await page.goto('/#/trips');
    await page.getByRole('link', { name: /Big Sur/ }).click();
    await page.getByRole('button', { name: 'Type' }).click();
    await page.getByLabel('Message to Shiori').fill('Hello again');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('.convo .shiori p')).toHaveText('Welcome back to Big Sur.');
  } finally {
    await llm.stop();
  }
});

// annai's own plugins never come out of a file: "Replace my plugins" takes the names it lists to annai's catalog, and from a file opened by hand they arrive off.
test("Replace my plugins brings the plugins a file lists from annai's catalog, switched off from a file opened by hand", async ({ page }) => {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  await ws.write(SYS_PLUGINS, '/installed.json', { 'search-tavily': { version: '0.2.2', name: 'Tavily Search', enabled: true, installed: 1, source: 'official' } }, { author: 'system' });
  const { blob } = await exportArchive(store, { kind: 'everything', include: PRESETS.backup, app: '0.1.0' });
  await openApp(page);
  await page.getByLabel('Open an annai file').setInputFiles({ name: 'list.annai.zip', mimeType: 'application/zip', buffer: Buffer.from(await blob.arrayBuffer()) });
  await expect(page.getByRole('heading', { name: 'Open an annai file' })).toBeVisible();
  await page.getByLabel('Replace my plugins').check();
  await page.getByRole('button', { name: 'Import' }).click();
  await expect(page.getByText("Installed from annai's catalog: Tavily Search.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Switched off as they arrive: Tavily Search. Turn on the ones you trust in Plugins.')).toBeVisible();
  await goToHash(page, '#/plugins');
  await expect(page.locator('.card', { hasText: 'Tavily Search' }).getByRole('button', { name: 'Turn on' })).toBeVisible();
});

import { test, expect } from '@playwright/test';
import { openApp, startModelServer, pickAddress, pickFile, pickProvider, goToHash, zipOf } from './helpers.js';

// Install fresh over a third party's provider takes the providers made from it: the install screen names them before the tap, and they are gone after it.

/** A data-only provider package, its chat at base. @param {string} version @param {string} base */
const maple = (version, base) => JSON.stringify({ id: 'maple-llm', name: 'Maple LLM', version, api: 1, requires: [{ id: 'chat-completions', version: '^0' }],
  provider: { baseUrl: base, key: 'required', abilities: { chat: { kind: 'chat', type: 'chat-completions', models: [{ providerId: 'm-1', name: 'Maple 1' }] } } } });

/** The ids of the provider keys kept on the phone. @param {import('@playwright/test').Page} page */
const keysKept = (page) => page.evaluate(async () => {
  const at = (/** @type {string} */ p) => p;
  const { createIdbStore } = await import(at('/src/core/store-idb.js'));
  const store = await createIdbStore();
  const ids = await store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.listSecretIds());
  return ids.filter((/** @type {string} */ id) => id.startsWith('llm:'));
});

test('installing fresh from another place names the providers it removes, and removes them with their keys', async ({ page }) => {
  /** @type {Record<string, any>} */
  const routes = {};
  const site = await startModelServer(routes);
  try {
    routes['/maple/annai-plugin.json'] = { status: 200, type: 'application/json', body: maple('1.0.0', `${site.origin}/v1`) };
    await openApp(page, '#/add');
    await pickAddress(page, `${site.origin}/maple/annai-plugin.json`);
    await expect(page.getByRole('heading', { name: 'Install Maple LLM?' })).toBeVisible();
    await page.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(page).toHaveURL(/#\/plugins$/);
    await goToHash(page, '#/models');
    await pickProvider(page, 'Maple LLM');
    const key = page.getByLabel('API key');
    await key.fill('made-up-key-maple');
    await page.getByRole('button', { name: 'Save' }).click();
    // Saving draws the screen again: its key field says a key is saved.
    await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', /^saved/, { timeout: 30_000 });
    expect(await keysKept(page)).toHaveLength(1);
    await goToHash(page, '#/models');
    await expect(page.getByRole('link', { name: /^Maple LLM/ })).toHaveCount(1);
    // The same id from a file: another place than the address.
    const zip = await zipOf({ 'annai-plugin.json': Buffer.from(maple('1.0.1', 'https://llm.else.example/v1')) });
    await pickFile(page, { name: 'maple.zip', mimeType: 'application/zip', buffer: zip });
    await expect(page.getByRole('heading', { name: 'Install Maple LLM?' })).toBeVisible();
    await expect(page.getByText(/Installing fresh also removes Maple LLM, with its key and models\./)).toBeVisible();
    await page.getByRole('button', { name: 'Install fresh', exact: true }).click();
    await expect(page).toHaveURL(/#\/plugins$/);
    await goToHash(page, '#/models');
    await expect(page.getByRole('heading', { level: 1, name: 'Models' })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Maple LLM/ })).toHaveCount(0);
    expect(await keysKept(page)).toEqual([]);
  } finally {
    await site.stop();
  }
});

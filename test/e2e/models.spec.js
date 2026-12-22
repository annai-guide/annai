import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openApp, waitForServiceWorker, startModelServer, addProvider, filterTrace, responsesReply, anthropicToolReply, savedBy, leaveSaved, pickProvider, startSettled, startTrip, goToHash, writeEvent, openTalk } from './helpers.js';

/** The plugins installed, by id. @param {import('@playwright/test').Page} page @returns {Promise<string[]>} */
const installedIds = (page) => page.evaluate(async () => {
  const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
  const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
  const store = await createIdbStore();
  const state = await new Workspace(store).readJSON('sys:plugins', '/installed.json');
  store.close();
  return Object.keys(state ?? {}).sort();
});

test('providers, models and roles are set in Settings → Models, survive a reload, and the key is never shown', async ({ page }) => {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Chat Completions', name: 'Endpoint A', url: 'https://a.example.test/v1', key: 'sk-test-secret-a', model: 'a-model', look: false });
  await page.getByLabel('Add a model to main').selectOption({ label: 'Endpoint A / a-model' });
  await page.getByRole('button', { name: 'Add to main' }).click();
  await expect(page.getByText('1. Endpoint A / a-model')).toBeVisible();
  await page.getByLabel('Reasoning for main').selectOption('high');
  await expect(savedBy(page.getByLabel('Reasoning for main'))).toHaveText('Saved');
  await page.reload();
  await expect(page.getByText('1. Endpoint A / a-model')).toBeVisible();
  await expect(page.getByLabel('Reasoning for main')).toHaveValue('high');
  await page.getByRole('region', { name: 'Providers' }).getByRole('link', { name: /Endpoint A/ }).click();
  await expect(page.getByLabel('API key')).toHaveValue('');
  await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', /saved/);
  expect(await page.content()).not.toContain('sk-test-secret-a');
});

test('a model is edited on its own page', async ({ page }) => {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Chat Completions', name: 'Endpoint A', url: 'https://a.example.test/v1', key: 'sk-a', model: 'a-model', look: false });
  await page.getByRole('link', { name: /Endpoint A/ }).click();
  await page.getByRole('link', { name: /^a-model/ }).click();
  await expect(page.getByLabel('Provider model id')).toHaveValue('a-model');
  // Each saves as it changes: no Save button (the user, 2026-10-18).
  await expect(page.getByRole('region', { name: 'Model', exact: true }).getByRole('button')).toHaveCount(0);
  await page.getByLabel('Name', { exact: true }).fill('Fast one');
  await page.getByLabel('Context window (tokens)').fill('32000');
  await page.getByLabel('Takes photos').check();
  await expect(savedBy(page.getByLabel('Takes photos'))).toHaveText('Saved');
  // Beside it, the spec's Takes PDFs (§9.6): a model that reads them gets a PDF itself.
  await expect(page.getByLabel('Takes PDFs')).not.toBeChecked();
  await page.getByLabel('Takes PDFs').check();
  await expect(savedBy(page.getByLabel('Takes PDFs'))).toHaveText('Saved');
  await expect(page.getByRole('heading', { name: 'Fast one', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'Endpoint A', exact: true }).click();
  await expect(page.getByRole('link', { name: /^Fast one/ })).toContainText('32K context');
});

test('the Test button checks access, the key, tool calls and photos', async ({ page }) => {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  // The scripted model is for developers: Add a provider opens on model providers, so that chip comes off.
  await startSettled(page);
  await page.getByRole('link', { name: 'Add a provider', exact: true }).click();
  await page.getByRole('button', { name: 'Model providers', exact: true }).click();
  await page.getByLabel('Search the catalog').fill('scripted');
  await page.getByRole('button', { name: 'Add Scripted model (for testing)' }).click();
  await expect(page.getByRole('heading', { name: 'Scripted model (for testing)' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel('API key')).toHaveCount(0); // it needs none
  await page.getByLabel('Tunables (JSON)').fill(JSON.stringify({ script: [{ text: 'OK' }, { toolCalls: [{ name: 'report_color', input: { color: 'red' } }] }] }));
  await leaveSaved(page.getByLabel('Tunables (JSON)'));
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(page.getByText('Everything works.')).toBeVisible();
  await expect(page.getByText('✓ Photos work: it saw the red square.')).toBeVisible();
});

test('a conversation falls back from one provider to another, and the trace shows every request (milestone 2, part 1)', async ({ page }) => {
  const llm = await startModelServer({
    '/a/v1/chat/completions': { status: 402, type: 'application/json', body: JSON.stringify({ error: { message: 'Insufficient credits', code: 402 } }) },
    '/b/v1/messages': { status: 200, type: 'text/event-stream', body: anthropicToolReply([{ name: 'speak', input: { text: 'Hello from B.' } }, { name: 'sleep', input: {} }]) },
  });
  try {
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Chat Completions', name: 'Endpoint A', url: `${llm.origin}/a/v1`, key: 'sk-test-secret-a', model: 'a-model' });
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Endpoint B', url: `${llm.origin}/b`, key: 'sk-test-secret-b', model: 'b-model' });
    for (const m of ['Endpoint A / a-model', 'Endpoint B / b-model']) {
      await page.getByLabel('Add a model to main').selectOption({ label: m });
      await page.getByRole('button', { name: 'Add to main' }).click();
    }
    await expect(page.getByText('2. Endpoint B / b-model')).toBeVisible();
    // Talking to the models is Shiori's conversation now; each model's page has "Try this model" (the user, 2026-10-18).
    await openTalk(page); // her bar is on a trip's screens only
    await page.getByRole('button', { name: 'Type' }).click();
    await page.getByLabel('Message to Shiori').fill('Hello');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.convo .shiori p').last()).toHaveText('Hello from B.');
    await goToHash(page, '#/trace');
    await page.getByLabel('Type contains').fill('model.turn');
    await expect(page.getByText(/main: Endpoint B \/ b-model · 2 attempts/)).toBeVisible();
    await filterTrace(page, { kind: 'Models', type: 'net.request' });
    // The two attempts (Custom provider's look at each server is in the trace too, as web requests without a key).
    await expect(page.locator('ol.trace > li').filter({ hasText: /[ab]-model · / })).toHaveCount(2);
    await expect(page.getByText(/a-model · credit \(402\)/)).toBeVisible();
    await expect(page.getByText(/b-model · ok \(200\)/)).toBeVisible();
    for (const summary of await page.locator('ol.trace summary').all()) await summary.click();
    expect(await page.locator('ol.trace').innerText()).not.toContain('sk-test-secret');
  } finally {
    await llm.stop();
  }
});

// The user, 2026-11-16: "for the models, maybe put the provider also before the model name? I have official a\ api and openrouter, they both
// have opus 5.5 and stuff, hard to distinguish which one if from openrouter and which one if from official api". Both official providers, at
// the stand-in: nothing reaches a real service.
test("Opus from Anthropic and from OpenRouter are told apart by their provider's name: in a role's list and picker, to a screen reader, at a phone's width, on her line and in the Trace", async ({ page }, testInfo) => {
  const llm = await startModelServer({
    '/api/v1/chat/completions': { status: 402, type: 'application/json', body: JSON.stringify({ error: { message: 'Insufficient credits', code: 402 } }) },
    '/anthropic/v1/messages': { status: 200, type: 'text/event-stream', body: anthropicToolReply([{ name: 'speak', input: { text: 'Hello from Anthropic.' } }, { name: 'sleep', input: {} }]) },
  });
  try {
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    for (const [provider, path] of [['Anthropic', '/anthropic'], ['OpenRouter', '/api/v1']]) {
      await pickProvider(page, provider);
      // Anthropic's page says what a day with its recommended main model costs, above the button that takes it (the user, 2026-12-21).
      if (provider === 'Anthropic') await expect(page.getByText(/recommends Claude Sonnet 5\.6 for Main.*\$0\.55.*Claude Sonnet 5\.5 \(about \$0\.30\).*put Sonnet 5\.5 first in Main/)).toBeVisible();
      await page.getByLabel('Address', { exact: true }).fill(`${llm.origin}${path}`);
      await page.getByLabel('API key').fill(`sk-test-${provider.toLowerCase()}`);
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', /^saved/);
      await page.getByRole('link', { name: 'Models', exact: true }).click();
    }
    const router = 'OpenRouter / Anthropic: Claude Opus 5.5';
    const anthropic = 'Anthropic / Claude Opus 5.5';
    // Main's picker offers both, each by its provider's name first.
    const pick = page.getByLabel('Add a model to main');
    await expect.poll(() => pick.locator('option').allTextContents()).toEqual(expect.arrayContaining([router, anthropic]));
    // Main had Anthropic's recommended model: OpenRouter's Opus goes first, then Anthropic's. Each change draws Models again: the next
    // choice waits for it.
    const main = page.locator('.role', { has: page.getByRole('heading', { name: 'Main: talks with you' }) });
    await page.getByRole('button', { name: 'Remove Anthropic / Claude Sonnet 5.6 from main' }).click();
    await expect(main.locator('.role-item')).toHaveCount(0);
    for (const m of [router, anthropic]) {
      await pick.selectOption({ label: m });
      await page.getByRole('button', { name: 'Add to main' }).click();
      await expect(pick.locator('option', { hasText: m })).toHaveCount(0);
    }
    await expect(main.locator('.role-item > span')).toHaveText([`1. ${router}`, `2. ${anthropic}`]);
    // A screen reader hears the provider too: in the link to the model's page, and on its handle.
    await expect(main.getByRole('link', { name: router, exact: true })).toBeVisible();
    await expect(main.getByRole('button', { name: `Reorder ${anthropic}, 2 of 2` })).toBeVisible();
    // At 360 px (a small phone), the longest entry wraps inside the list: nothing is cut, and the page doesn't scroll sideways.
    await page.setViewportSize({ width: 360, height: 780 });
    const fits = () => page.evaluate(() => {
      const wide = document.documentElement.scrollWidth <= innerWidth;
      const items = [...document.querySelectorAll('.role-item')].every((li) => [...li.querySelectorAll('*')].every((x) => x.getBoundingClientRect().right <= li.getBoundingClientRect().right + 0.5));
      return { wide, items };
    });
    expect(await fits()).toEqual({ wide: true, items: true });
    await main.scrollIntoViewIfNeeded();
    await main.screenshot({ path: `.superpowers/evidence/model-provider/main-role-360-${testInfo.project.name}.png` });

    // Her line says which answered, and which didn't: OpenRouter's is out of credit, so Anthropic's answers.
    await openTalk(page);
    await page.getByRole('button', { name: 'Type' }).click();
    await page.getByLabel('Message to Shiori').fill('Hello');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const line = page.locator('.convo .shiori').last();
    await expect(line.locator('p')).toHaveText('Hello from Anthropic.');
    await expect(line.locator('.line-label')).toHaveText(`${anthropic} · ${router} didn't answer`);
    expect(await fits()).toEqual({ wide: true, items: true });
    const box = /** @type {any} */ (await line.boundingBox());
    const label = /** @type {any} */ (await line.locator('.line-label').boundingBox());
    expect(label.x + label.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
    await line.screenshot({ path: `.superpowers/evidence/model-provider/her-line-360-${testInfo.project.name}.png` });
    // The Trace names them the same way (by its address: the top bar's Trace went in timeline stage 8).
    await goToHash(page, '#/trace');
    await filterTrace(page, { kind: 'Models', type: 'model.turn' });
    await expect(page.getByText(`main: ${anthropic} · 2 attempts`, { exact: false })).toBeVisible();
    await filterTrace(page, { kind: 'Models', type: 'net.request' });
    await expect(page.getByText(`${router} · credit (402)`, { exact: false })).toBeVisible();
    await expect(page.getByText(`${anthropic} · ok (200)`, { exact: false })).toBeVisible();
  } finally {
    await llm.stop();
  }
});

/**
 * Anthropic and OpenRouter, both pointed at the stand-in: nothing reaches a real service.
 * @param {import('@playwright/test').Page} page @param {string} origin
 */
async function bothProviders(page, origin) {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  for (const [provider, path] of [['Anthropic', '/anthropic'], ['OpenRouter', '/api/v1']]) {
    await pickProvider(page, provider);
    await page.getByLabel('Address', { exact: true }).fill(`${origin}${path}`);
    await page.getByLabel('API key').fill(`sk-test-${provider.toLowerCase()}`);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', /^saved/);
    await page.getByRole('link', { name: 'Models', exact: true }).click();
  }
}

// Settings → Tools names a provider tool by its own name, and the models that have it by theirs: the provider is in the tool's name already
// (the final review of the provider-first names, finding 3).
test("Settings → Tools lists the models of a provider's tool by their own names, without the provider's name before each", async ({ page }) => {
  const llm = await startModelServer({});
  try {
    await bothProviders(page, llm.origin);
    await page.goto('/#/tools');
    const own = page.locator('.tool-switches > div').filter({ has: page.getByRole('heading', { name: "Your models' own tools" }) });
    const row = own.locator('li', { hasText: 'Anthropic web search' });
    await expect(row).toHaveCount(1);
    await expect(row.locator('.sub')).toHaveText(/^ \(Claude (Sonnet|Haiku|Opus) 5\.[56](, Claude (Sonnet|Haiku|Opus) 5\.[56])*\)$/);
    await expect(own).not.toContainText(' / ');
  } finally {
    await llm.stop();
  }
});

// A tool's note ("(Claude Sonnet 5.5, Claude Haiku 5.5, ...)") is long: the checkbox beside it was squeezed to 2 to 10 px, so a phone showed
// hardly whether the tool was on (found in the final review of the provider-first names; main's own bug).
test("Settings → Tools: a switch's checkbox keeps its size beside a long note, which wraps; at 360 and 393 px", async ({ page }, testInfo) => {
  const llm = await startModelServer({});
  try {
    await bothProviders(page, llm.origin);
    for (const width of [360, 393]) {
      await page.setViewportSize({ width, height: 780 });
      await page.goto('/#/tools');
      const own = page.locator('.tool-switches > div').filter({ has: page.getByRole('heading', { name: "Your models' own tools" }) });
      await expect(own.locator('li')).not.toHaveCount(0);
      const sizes = await page.evaluate(() => [...document.querySelectorAll('.tool-switches input[type=checkbox]')].map((x) => {
        const r = x.getBoundingClientRect();
        return [Math.round(r.width), Math.round(r.height)];
      }));
      expect(sizes.length).toBeGreaterThan(5);
      expect(sizes.filter(([w, h]) => w !== 22 || h !== 22), `every switch is 22 px at ${width}`).toEqual([]);
      // The note wraps inside its row: nothing sticks out of it, and the page doesn't scroll sideways.
      const fits = await page.evaluate(() => [...document.querySelectorAll('.tool-switches li')].every((li) => [...li.querySelectorAll('*')].every((x) => x.getBoundingClientRect().right <= li.getBoundingClientRect().right + 0.5)));
      expect(fits).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (width === 360) {
        await page.evaluate(() => document.querySelectorAll('.toasts, .notices').forEach((x) => { /** @type {HTMLElement} */ (x).style.display = 'none'; })); // the picture is of the rows, not of what floats over them
        await own.scrollIntoViewIfNeeded();
        await own.screenshot({ path: `.superpowers/evidence/model-provider/tools-rows-360-${testInfo.project.name}.png` });
      }
    }
  } finally {
    await llm.stop();
  }
});

test('"Try this model" on a model\'s page answers from that model alone: one that fails says so, and no other model is asked; Models has no "Talk to your models"', async ({ page }) => {
  const reply = await readFile(new URL('../fixtures/llm/anthropic/text.sse', import.meta.url), 'utf8');
  const llm = await startModelServer({
    '/a/v1/chat/completions': { status: 402, type: 'application/json', body: JSON.stringify({ error: { message: 'Insufficient credits', code: 402 } }) },
    '/b/v1/messages': { status: 200, type: 'text/event-stream', body: reply },
  });
  try {
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Chat Completions', name: 'Endpoint A', url: `${llm.origin}/a/v1`, key: 'sk-test-secret-a', model: 'a-model' });
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Endpoint B', url: `${llm.origin}/b`, key: 'sk-test-secret-b', model: 'b-model' });
    for (const m of ['Endpoint A / a-model', 'Endpoint B / b-model']) {
      await page.getByLabel('Add a model to main').selectOption({ label: m });
      await page.getByRole('button', { name: 'Add to main' }).click();
    }
    await expect(page.getByText('2. Endpoint B / b-model')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Talk to your models' })).toHaveCount(0);
    await expect(page.getByLabel('Message', { exact: true })).toHaveCount(0);
    // B answers itself, with its tokens and cost.
    await page.getByRole('region', { name: 'Providers' }).getByRole('link', { name: /Endpoint B/ }).click();
    await page.getByRole('link', { name: /^b-model/ }).click();
    const tryIt = page.getByRole('region', { name: 'Try this model' });
    await expect(tryIt).toContainText('no other model answers');
    await tryIt.getByLabel('Message', { exact: true }).fill('Hello');
    await tryIt.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(tryIt.locator('.talk-text').last()).toHaveText('Hello from B.');
    await expect(tryIt.getByText(/^[\d,]+ tokens · /)).toBeVisible();
    expect(llm.bodies('/b/v1/messages')).toHaveLength(1);
    // A is out of credit: it says so, and B, next in the main role, isn't asked.
    await page.goto('/#/models');
    await page.getByRole('region', { name: 'Providers' }).getByRole('link', { name: /Endpoint A/ }).click();
    await page.getByRole('link', { name: /^a-model/ }).click();
    await tryIt.getByLabel('Message', { exact: true }).fill('Hello');
    await tryIt.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(tryIt.getByText(/^a-model didn't answer: out of credit .*No other model was asked\.$/)).toBeVisible();
    expect(llm.bodies('/a/v1/chat/completions')).toHaveLength(1);
    expect(llm.bodies('/b/v1/messages')).toHaveLength(1);
    expect(await page.content()).not.toContain('sk-test-secret');
    // Nothing is kept but the trace.
    await goToHash(page, '#/trace');
    await page.getByLabel('Type contains').fill('model.turn');
    await expect(page.getByText(/try: Endpoint B \/ b-model · 1 attempt/)).toBeVisible();
    await expect(page.getByText(/try: no answer · 1 attempt/)).toBeVisible();
  } finally {
    await llm.stop();
  }
});

test('Sign in with OpenRouter: the key arrives and free models fill the roles (OpenRouter stood in for)', async ({ page, browserName }) => {
  // WebKit doesn't let page.route stand in for requests from a page a service worker controls, so there the
  // exchange would reach the real OpenRouter. The unit tests and the device checklist cover Safari.
  test.skip(browserName === 'webkit', "Playwright can't stand in for OpenRouter here in WebKit");
  let authUrl = '';
  await page.route('https://openrouter.ai/auth**', (route) => {
    authUrl = route.request().url();
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>OpenRouter</p>' });
  });
  await page.route('https://openrouter.ai/api/v1/auth/keys', (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = route.request().postDataJSON();
    if (body.code !== 'test-code' || body.code_challenge_method !== 'S256' || !body.code_verifier) return route.fulfill({ status: 400, headers: cors, body: '{}' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ key: 'sk-or-test-key-123' }) });
  });
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  const origin = new URL(page.url()).origin;
  await page.getByRole('button', { name: 'Sign in with OpenRouter' }).click();
  await expect.poll(() => authUrl).toContain('code_challenge_method=S256');
  const sent = new URL(authUrl);
  expect(sent.searchParams.get('callback_url')).toBe(`${origin}/`);
  await page.goto(`/?code=test-code&state=${sent.searchParams.get('state')}`);
  await expect(page.getByText(/Signed in with OpenRouter/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('1. OpenRouter / Google: Gemma 4 31B (free)')).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
  expect(await page.content()).not.toContain('sk-or-test-key-123');
});

test("on an iPhone Home Screen app, Models with no providers draws Sign in with OpenRouter from its plugin, installed in the background: the link has its address before the tap, opens OpenRouter for a code, and the paste box waits, also after annai reopens", async ({ page, context, browserName }) => {
  test.skip(browserName !== 'webkit', 'the iPhone Home Screen path');
  // Safari opens a page only from the tap itself, not after an await (the user's bug, 2026-10-18).
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }));
  await context.route('https://openrouter.ai/auth**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Your code</p>' }));
  await openApp(page, '#/models');
  const link = page.getByRole('link', { name: 'Sign in with OpenRouter' });
  // The featured provider's plugin comes from annai's catalog as the screen opens, once the offline service runs.
  await expect(link).toHaveAttribute('href', /^https:\/\/openrouter\.ai\/auth\?/, { timeout: 30_000 });
  expect(await installedIds(page)).toEqual(['chat-completions', 'provider-openrouter', 'speech-openai']);
  await expect(link).toHaveAttribute('target', '_blank');
  const href = /** @type {string} */ (await link.getAttribute('href'));
  const sent = new URL(href);
  expect(sent.searchParams.get('callback_url')).toBeNull();
  expect(sent.searchParams.get('code_challenge')).toBeTruthy();
  const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  expect(popup.url()).toBe(href);
  await popup.close();
  await expect(page.getByLabel('Paste the code OpenRouter showed you')).toBeVisible();
  // iPhone may close annai while the user is in Safari: the same sign-in is still waiting for its code.
  await page.reload();
  await expect(page.getByLabel('Paste the code OpenRouter showed you')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with OpenRouter' })).toHaveAttribute('href', href);
});

test.describe('without the offline service', () => {
  test.use({ serviceWorkers: 'block' });
  test('while the featured provider\'s plugin installs, the start is a disabled button, never a link without an address; without the offline service, it says so after a few seconds', async ({ page }) => {
    // An installed plugin's files load through the offline service: without it, the start waits.
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }));
    await openApp(page, '#/models');
    const start = page.getByRole('region', { name: 'Sign in' });
    await expect(start.getByRole('button', { name: 'Getting the sign-in ready…' })).toBeDisabled();
    await page.waitForTimeout(1000);
    await expect(start.getByRole('button', { name: 'Getting the sign-in ready…' })).toBeDisabled();
    await expect(start.getByRole('link')).toHaveCount(0);
    await expect(start.getByText("Plugins load through annai's offline service, which isn't running yet. Reload annai and try again.")).toBeVisible();
    await expect(start.getByRole('button', { name: 'Getting the sign-in ready…' })).toBeDisabled();
  });
});

// A first visit on a slow connection: annai's offline service is still downloading its shell, none active yet (claim.js). The browser's own worker
// is stood in for, so it stays "installing" for as long as the test says: failInstall() makes it redundant, as a failed download does.
test.describe('a first visit whose offline service is still installing', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const worker = Object.assign(new EventTarget(), { state: 'installing', postMessage() {} });
      const reg = Object.assign(new EventTarget(), { installing: /** @type {any} */ (worker), waiting: null, active: null, scope: '/', update: async () => {} });
      const sw = Object.assign(new EventTarget(), { controller: null, ready: new Promise(() => {}), register: async () => reg, getRegistration: async () => reg, getRegistrations: async () => [reg], startMessages() {} });
      Object.defineProperty(Navigator.prototype, 'serviceWorker', { get: () => sw, configurable: true });
      /** @type {any} */ (window).failInstall = () => {
        reg.installing = null;
        worker.state = 'redundant';
        worker.dispatchEvent(new Event('statechange'));
      };
    });
  });

  test("Models' sign-in says annai is getting ready for offline use, never to reload: a reload wouldn't make it sooner", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }));
    await openApp(page, '#/models');
    const start = page.getByRole('region', { name: 'Sign in' });
    await expect(start.getByRole('button', { name: 'Getting the sign-in ready…' })).toBeDisabled();
    await expect(start.getByText("Getting annai ready for offline use… This goes on by itself once it's ready.")).toBeVisible(); // after 3 s
    await expect(start.getByText(/Reload annai/)).toHaveCount(0); // before: "…isn't running yet. Reload annai and try again."
    await expect(page.getByText('annai needs a reload')).toHaveCount(0);
  });

  test("a plugin's Install waits for annai's offline service, saying so, instead of asking for a reload; if its install fails, then it asks", async ({ page }) => {
    await openApp(page, '#/add');
    await page.getByRole('button', { name: 'Install PDF pages' }).click();
    await expect(page.locator('.toast', { hasText: "Getting annai ready for offline use… This goes on by itself once it's ready." })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByText("PDF pages wasn't installed")).toHaveCount(0); // before: at once, "…Reload annai and try again."
    await expect(page.getByRole('button', { name: 'Install PDF pages' })).toBeDisabled(); // it waits
    await page.evaluate(() => /** @type {any} */ (window).failInstall());
    const card = page.locator('.notices .notice', { hasText: "PDF pages wasn't installed" });
    await expect(card).toContainText("Plugins load through annai's offline service, which isn't running yet. Reload annai and try again.");
    await expect(page.getByRole('button', { name: 'Install PDF pages' })).toBeEnabled();
  });
});

test('an ability whose protocol stores files has a switch for photo uploads, kept when saved (spec §4.8)', async ({ page }) => {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: 'https://llm.invalid/b', key: 'sk-test-b', model: 'b-model', look: false });
  await page.getByRole('link', { name: /Stand-in/ }).click();
  const uploads = page.getByLabel('Upload photos to this provider (each expires after 48 hours)');
  // Off by default for Anthropic Messages: Anthropic's own files API refuses a browser (2026-11-13). A server that takes uploads turns it on.
  await expect(uploads).not.toBeChecked();
  await uploads.check();
  await expect(savedBy(uploads)).toHaveText('Saved'); // as it changes: the Save button is the connection's
  await expect(page.locator('#ability-messages-tunables')).toHaveValue(/"uploads": true/); // shown once it is saved
  await page.reload();
  await expect(page.getByLabel('Upload photos to this provider (each expires after 48 hours)')).toBeChecked();
});

test('a model keeps its photo limits on its page, to see and change (spec §9.2)', async ({ page }) => {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: 'https://llm.invalid/b', key: 'sk-test-b', model: 'b-model', look: false });
  await page.getByRole('link', { name: /Stand-in/ }).click();
  await page.getByRole('link', { name: /^b-model/ }).click();
  const limits = page.getByLabel('Photo limits (JSON)');
  await expect(limits).toHaveValue('{}');
  await limits.fill('{ "maxEdge": 1568, "maxBytes": 3000000 }');
  await leaveSaved(limits);
  await expect(page.getByLabel('Photo limits (JSON)')).toHaveValue(/\n  "maxEdge": 1568/); // shown again, formatted, once saved
  await page.reload();
  await expect(page.getByLabel('Photo limits (JSON)')).toHaveValue(/"maxBytes": 3000000/);
  // A limit the model's settings refuse says which, and isn't saved (review, 2026-10-18).
  await page.getByLabel('Photo limits (JSON)').fill('{ "maxEdge": 10 }');
  await page.getByLabel('Photo limits (JSON)').blur();
  await expect(page.getByRole('alert')).toHaveText('maxEdge must be at least 16');
  await page.reload();
  await expect(page.getByLabel('Photo limits (JSON)')).toHaveValue(/"maxEdge": 1568/);
  // Added by id to an Anthropic Messages ability, it takes both cache lifetimes, so it gets the hour (review, 2026-10-18).
  await expect(page.getByLabel('Cache lifetimes (5m, 1h)')).toHaveValue('5m, 1h');
  // A save that fails puts the field back to what is stored, and says why.
  await page.getByRole('link', { name: 'Stand-in', exact: true }).click();
  await page.getByLabel('Add a model by id').fill('c-model');
  await page.getByRole('button', { name: 'Add model' }).click();
  await page.getByRole('link', { name: /^c-model/ }).click();
  await expect(page.getByRole('heading', { name: 'c-model', level: 1 })).toBeVisible(); // not the provider's Name, still shown a moment
  const name = page.getByLabel('Name', { exact: true });
  await name.fill('b-model');
  await name.blur();
  await expect(page.getByRole('alert')).toHaveText('"b-model" is already used by another model');
  await expect(name).toHaveValue('c-model');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
});

test('Custom provider with OpenAI Responses switched on: its model list, the Test button with the tool, the photo and the upload, and a conversation with one tool call (stood in for)', async ({ page }) => {
  const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
  const encrypted = 'gAAAAABe2eEncryptedReasoning==';
  const llm = await startModelServer({
    '/v1/models': { status: 200, type: 'application/json', body: JSON.stringify({ object: 'list', data: [{ id: 'gpt-6-luna', object: 'model', owned_by: 'system' }, { id: 'gpt-6.1-sol', object: 'model', owned_by: 'system' }] }) },
    '/v1/files': { status: 200, type: 'application/json', body: JSON.stringify({ id: 'file-e2e', object: 'file', purpose: 'vision', expires_at: Math.floor(Date.now() / 1000) + 3600 }) },
    '/v1/responses': [
      sse(responsesReply({ text: 'OK' })), // Test: the tiny request
      sse(responsesReply({ calls: [{ name: 'report_color', input: { color: 'red' } }] })), // Test: the tool and the photo
      sse(responsesReply({ reasoning: { id: 'rs_e2e', summary: 'Show the hours.', encrypted }, calls: [{ name: 'show', input: { card: { title: 'Nepenthe', text: 'Open till 10.' } } }] })),
      sse(responsesReply({ text: 'Shown.' })),
    ],
  });
  try {
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await pickProvider(page, 'Custom provider');
    await page.getByLabel('Name', { exact: true }).fill('Responses stand-in');
    await page.getByLabel('Address', { exact: true }).fill(`${llm.origin}/v1`);
    await page.getByLabel('API key').fill('sk-test-secret-r');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { name: 'Responses stand-in' })).toBeVisible();
    await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', /^saved/);
    // Custom provider's abilities start off: switching one on installs its protocol, and its panel opens.
    const responses = page.getByRole('region', { name: 'OpenAI Responses', exact: true });
    await expect(responses.getByRole('button', { name: 'Fetch model list' })).toHaveCount(0);
    await responses.getByLabel('Use OpenAI Responses').check();
    await expect(responses.getByLabel('Upload photos to this provider (each expires after 48 hours)')).toBeChecked({ timeout: 30_000 });
    // The model list, from GET /models.
    await page.getByRole('button', { name: 'Fetch model list' }).click();
    await expect(page.getByText('2 models.')).toBeVisible();
    await page.getByRole('button', { name: 'Add gpt-6-luna' }).click();
    await page.getByRole('link', { name: /^gpt-6-luna/ }).click();
    await page.getByLabel('Takes photos').check();
    await expect(savedBy(page.getByLabel('Takes photos'))).toHaveText('Saved');
    await page.getByRole('link', { name: 'Responses stand-in', exact: true }).click();
    // The model's page has a Test button too: its provider's page first (CI, 2026-10-19).
    await expect(page.getByRole('heading', { level: 1, name: 'Responses stand-in', exact: true })).toBeVisible();
    // The Test button: access and the key, then the tool with the photo, then an upload.
    await page.getByRole('button', { name: 'Test', exact: true }).click();
    await expect(page.getByText('Everything works.')).toBeVisible();
    await expect(page.getByText('✓ Tool calls work.')).toBeVisible();
    await expect(page.getByText('✓ Photos work: it saw the red square.')).toBeVisible();
    await expect(page.getByText(/^✓ Photo uploads work/)).toBeVisible();
    expect(llm.bodies('/v1/files').length).toBe(1);
    const photo = llm.bodies('/v1/responses')[1].input[0].content;
    expect(photo.find((/** @type {any} */ c) => c.type === 'input_image').image_url).toMatch(/^data:image\/png;base64,/);
    // A conversation: Shiori shows a card, then says she has.
    await page.getByRole('link', { name: 'Models', exact: true }).click();
    await page.getByLabel('Add a model to main').selectOption({ label: 'Responses stand-in / gpt-6-luna' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await expect(page.getByText('1. Responses stand-in / gpt-6-luna')).toBeVisible();
    await page.goto('/#/trips');
    await startTrip(page, 'Big Sur');
    await page.getByRole('button', { name: 'Type' }).click();
    await page.getByLabel('Message to Shiori').fill('When does Nepenthe close?');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('.convo .card-title')).toHaveText('Nepenthe');
    await expect.poll(() => llm.bodies('/v1/responses').length).toBe(4);
    const [first, second] = llm.bodies('/v1/responses').slice(2);
    for (const body of [first, second]) {
      expect(body.store).toBe(false);
      expect(body.stream).toBe(true);
      expect(body.input.at(-1).role).toBe('developer'); // the now block, out of the cached prefix
    }
    expect(first.instructions).toBeTruthy();
    expect(first.tools.find((/** @type {any} */ t) => t.name === 'show')).toMatchObject({ type: 'function', strict: false });
    // The second request carries the first reply back: its encrypted reasoning, then the call, then the call's result.
    const items = second.input;
    const at = items.findIndex((/** @type {any} */ x) => x.type === 'reasoning');
    expect(items[at]).toEqual({ id: 'rs_e2e', type: 'reasoning', summary: [{ type: 'summary_text', text: 'Show the hours.' }], encrypted_content: encrypted });
    expect(items[at + 1]).toMatchObject({ type: 'function_call', name: 'show' });
    expect(items[at + 2]).toMatchObject({ type: 'function_call_output', call_id: items[at + 1].call_id });
    expect(await page.content()).not.toContain('sk-test-secret-r');
  } finally {
    await llm.stop();
  }
});

// The verification: typing a new Provider model id and tapping Test at once sent the old id, because Test read the model
// before the save the field's change had started landed. With a finger, the change comes at the tap, just before the click.
for (const how of ['touch', 'mouse']) {
  test(`Test sent at once after typing a new provider model id carries the new id (${how})`, async ({ page }) => {
    const chat = { status: 200, type: 'application/json', body: JSON.stringify({ id: 'c', object: 'chat.completion', model: 'x', choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) };
    const server = await startModelServer({ '/v1/chat/completions': chat });
    try {
      await openApp(page, '#/models');
      await waitForServiceWorker(page);
      await addProvider(page, 'Custom provider', { ability: 'Chat Completions', name: 'Endpoint A', url: `${server.origin}/v1`, key: 'sk-a', model: 'a-model', look: false });
      await page.getByRole('link', { name: /Endpoint A/ }).click();
      await page.getByRole('link', { name: /^a-model/ }).click();
      const id = page.getByLabel('Provider model id');
      await expect(id).toHaveValue('a-model');
      await id.fill('');
      await id.pressSequentially('b-model');
      const test = page.getByRole('region', { name: 'Test', exact: true }).getByRole('button', { name: 'Test', exact: true });
      await test.scrollIntoViewIfNeeded();
      const at = /** @type {{ x: number, y: number, width: number, height: number }} */ (await test.boundingBox());
      if (how === 'touch') await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
      else await test.click();
      await expect.poll(() => server.bodies('/v1/chat/completions').length).toBeGreaterThan(0);
      expect(server.bodies('/v1/chat/completions').every((b) => b.model === 'b-model'), JSON.stringify(server.bodies('/v1/chat/completions').map((b) => b.model))).toBe(true);
    } finally {
      await server.stop();
    }
  });
}

// The cost display (the user, 2026-11-16: "also seems like a good idea to have a cost display available to be checked somewhere? like 1d 7d
// 1m total or similar ranges"; their answer to its design, 2026-11-19: "All recommended"): Settings → Models → Spending, beside the budget.
test("Settings → Models → Spending: Today, 7 days, 30 days and All time from a trip's, Me's and the System log's entries, a line for calls to models with no prices only when there are some, then Spend per day, which still saves", async ({ page }) => {
  await openApp(page, '#/models');
  const spending = page.getByRole('region', { name: 'Spending', exact: true });
  const line = "What Shiori's model calls, voices and live talk have cost on this phone, in all your trips and conversations; annai's own calls, such as Try this model, count too. A day starts at midnight here.";
  const budget = "What Shiori's model calls, voices and live talk may cost in a day, in all your trips and conversations; annai's own calls, such as Try this model, count too. Once it is spent, her turn ends with a card, and she goes on the next day. Empty: no limit.";
  await expect(spending.locator('dl.facts dt')).toHaveText(['Today', '7 days', '30 days', 'All time']);
  await expect(spending.locator('dl.facts dd')).toHaveText(['$0.00', '$0.00', '$0.00', '$0.00']); // nothing spent yet: $0.00, not "free"
  await expect(spending.locator('p.sub')).toHaveText([line, budget]);
  const kyoto = await startTrip(page, 'Kyoto');
  await page.evaluate(async (kyoto) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { logEvent } = await load('/src/core/events.js');
    const store = await createIdbStore();
    const day = 86_400_000;
    /** @type {[string, number, any][]} scope, how long ago, entry */
    const entries = [
      ['sys', 100 * day, { type: 'model.turn', data: { answeredBy: 'A', cost: 2.22 } }], // annai's own log, months ago: all time only
      [kyoto, 20 * day, { type: 'model.turn', data: { answeredBy: 'A', cost: 0.76 } }],
      ['me', 3 * day, { type: 'net.request', data: { kind: 'speech-out', outcome: 'ok', cost: 1.98 } }], // her voice
      [kyoto, 0, { type: 'model.turn', data: { answeredBy: 'A', cost: 0.18 } }],
      [kyoto, 0, { type: 'net.request', data: { kind: 'model', outcome: 'ok', cost: 0.18 } }], // its attempt, whose cost the turn holds
      [kyoto, 0, { type: 'model.turn', data: { answeredBy: null } }], // a call that failed before using anything
    ];
    for (const [scope, ago, e] of entries) await logEvent(store, scope, e, Date.now() - ago);
    store.close();
  }, kyoto);
  await goToHash(page, '#/models'); // startTrip opened the trip
  await expect(spending.locator('dl.facts dd')).toHaveText(['$0.18', '$2.16', '$2.92', '$5.14']);
  await expect(spending.locator('p.sub')).toHaveText([line, budget]);
  // A call to a model with no prices that answered: one line under the figures, which stay as they were.
  await writeEvent(page, kyoto, { type: 'model.turn', data: { answeredBy: 'Own server' } });
  await page.reload();
  const notCounted = (/** @type {string} */ n) => `Not counted: ${n}. A model's page takes its prices, 0 for a server of your own.`;
  await expect(spending.locator('p.sub')).toHaveText([line, notCounted('1 call to a model with no prices'), budget]);
  await expect(spending.locator('dl.facts dd')).toHaveText(['$0.18', '$2.16', '$2.92', '$5.14']);
  await writeEvent(page, 'me', { type: 'net.request', data: { kind: 'speech-out', outcome: 'ok' } }); // a voice with no prices
  await page.reload();
  await expect(spending.locator('p.sub').nth(1)).toHaveText(notCounted('2 calls to models with no prices'));
  // The budget's field, still in the section, saves as before.
  const spend = spending.getByLabel('Spend per day (USD)');
  await spend.fill('2.5');
  await spend.press('Tab');
  await expect(savedBy(spend)).toHaveText('Saved');
  await page.reload();
  await expect(spending.getByLabel('Spend per day (USD)')).toHaveValue('2.5');
});

// Formats follow the screens' language with the phone's region (localization L2): a German phone gets English screens with German
// number marks, and a number typed the German way is read the German way.
test.describe('on a German phone', () => {
  test.use({ locale: 'de-DE' });

  test('the screens stay English, the formats are en-DE, and a spend typed "1,5" is saved as 1.5', async ({ page }) => {
    await openApp(page, '#/models');
    await expect(page.getByRole('heading', { name: 'Models', level: 1 })).toBeVisible();
    expect(await page.evaluate(async () => {
      const { locale, num, size } = await import(/** @type {string} */ ('/src/ui/format.js'));
      return [document.documentElement.lang, locale(), num(1234.5), size(1536)];
    })).toEqual(['en', 'en-DE', '1.234,5', '1,5 kB']);
    const spend = page.getByLabel('Spend per day (USD)');
    await spend.fill('1,5');
    await spend.press('Tab');
    await expect(savedBy(spend)).toHaveText('Saved');
    expect(await page.evaluate(async () => {
      const load = (/** @type {string} */ url) => import(url);
      const { createIdbStore } = await load('/src/core/store-idb.js');
      const { Workspace } = await load('/src/core/workspace.js');
      const { readAppSettings } = await load('/src/core/settings.js');
      const store = await createIdbStore();
      try {
        return (await readAppSettings(new Workspace(store))).shiori?.budgets?.spendPerDay;
      } finally {
        store.close();
      }
    })).toBe(1.5);
    await page.reload();
    await expect(page.getByLabel('Spend per day (USD)')).toHaveValue('1,5'); // shown the way it is typed here
    await page.getByLabel('Spend per day (USD)').fill('lots');
    await page.getByLabel('Spend per day (USD)').press('Tab');
    await expect(page.getByText('A day costs at least $0.01; leave it empty for no limit.')).toBeVisible();
  });
});

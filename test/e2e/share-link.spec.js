import { test, expect } from '@playwright/test';
import { openApp, startTrip, writeRecords, goToHash, goHome } from './helpers.js';
import { startGists } from '../fakes/gists.js';

// A link to a trip (spec §12.2), sender's side, in both browsers: the stand-in is GitHub from its documentation (test/fakes/gists.js). The page's own
// fetch is sent there, since WebKit can't route requests from a page a service worker controls.

const TOKEN = 'github_pat_mia';

/** The page's requests to GitHub go to the stand-in. @param {import('@playwright/test').Page} page @param {string} origin */
const toStandIn = (page, origin) => page.addInitScript((origin) => {
  const real = window.fetch.bind(window);
  window.fetch = (url, init) => real(typeof url === 'string' ? url.replace('https://api.github.com', origin).replace('https://gist.githubusercontent.com', `${origin}/raw-host`) : url, init);
}, origin);

/** Details → Export → Link, of the trip on show. @param {import('@playwright/test').Page} page */
async function chooseLink(page) {
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByLabel('Link: the same as Share, without photos').check();
  return page.locator('section[aria-label="Export"]');
}

test('a trip gets a link, asked for a token once; it is updated, taken back, and Remove says what a link does', async ({ page }) => {
  const gh = await startGists();
  try {
    await toStandIn(page, gh.origin);
    // What Copy link writes, read by the test: a headless browser's clipboard needs leave of its own.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (/** @type {string} */ s) => { /** @type {any} */ (window).copied = s; } } });
    });
    await openApp(page);
    const id = await startTrip(page, 'Harbour weekend', { start: '2027-04-02', end: '2027-04-04' });
    await writeRecords(page, id, { write: { '/notes/plan.md': 'Ferry code QX7TRV at nine.' } });
    let panel = await chooseLink(page);
    await expect(panel.getByLabel('Photos', { exact: true })).toBeDisabled();
    await expect(panel.getByLabel('Photos', { exact: true })).not.toBeChecked();
    await expect(panel.getByText("Photos don't go with a link")).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Build file' })).toBeHidden();
    await expect(panel.getByLabel('Passphrase (optional)')).toBeHidden();

    await panel.getByRole('button', { name: 'Get a link' }).click();
    await expect(panel.getByRole('link', { name: 'Make a token on GitHub' })).toHaveAttribute('href', /gists=write/);
    expect(gh.seen).toEqual([]);
    await panel.getByRole('textbox', { name: 'GitHub token' }).fill(TOKEN);
    await panel.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(panel.getByText('The link is ready')).toBeVisible({ timeout: 30_000 });
    await panel.getByRole('button', { name: 'Copy link' }).click();
    const link = await page.evaluate(() => /** @type {any} */ (window).copied);
    expect(link).toMatch(/^https:\/\/annai\.guide\/#import=https%3A%2F%2Fgist\.githubusercontent\.com%2Fmia-example%2F[0-9a-f]+%2Fraw%2Fannai\.txt%23[0-9a-f]{32}$/);
    expect(JSON.stringify(gh.seen)).not.toContain(link.slice(-32));

    await panel.getByRole('button', { name: 'Update the link' }).click();
    await expect(panel.getByText('Updated. Within about 5 minutes, the link opens this version.')).toBeVisible({ timeout: 30_000 });
    expect(gh.gists.size).toBe(1);

    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Its link goes on working: to end it, take it back first, under Export → Link.');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

    const trip = `#/trip/${encodeURIComponent(id)}`;
    const backToTrip = async () => {
      await goToHash(page, trip);
      await expect(page.getByRole('heading', { level: 1, name: 'Harbour weekend', exact: true })).toBeVisible();
      return chooseLink(page);
    };
    const erasing = page.getByText('Links you made go on working: take them back first');
    await goToHash(page, '#/settings');
    await expect(erasing).toBeVisible();
    panel = await backToTrip();

    await panel.getByRole('button', { name: 'Take it back' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Take it back' }).click();
    await expect(panel.getByText('The link is taken back.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Get a link' })).toBeVisible();
    expect(gh.gists.size).toBe(0);
    await goToHash(page, '#/settings');
    await expect(page.getByRole('button', { name: 'Erase now' })).toBeVisible();
    await expect(erasing).toBeHidden();
  } finally {
    await gh.stop();
  }
});

test('the signal goes half way, and the screen is left half way: the words say so, and the next try makes the one link', async ({ page }) => {
  const gh = await startGists();
  try {
    await toStandIn(page, gh.origin);
    await openApp(page);
    const id = await startTrip(page, 'Harbour weekend', { start: '2027-04-02', end: '2027-04-04' });
    let panel = await chooseLink(page);
    await panel.getByRole('button', { name: 'Get a link' }).click();
    await panel.getByRole('textbox', { name: 'GitHub token' }).fill(TOKEN);
    gh.drop('PATCH');
    await panel.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(panel.getByText("annai couldn't reach GitHub.")).toBeVisible({ timeout: 30_000 });
    const came = gh.hang('PATCH');
    await panel.getByRole('button', { name: 'Get a link' }).click();
    await came;
    await expect(panel.getByText("Stay on this screen until it's done.")).toBeVisible();
    await goHome(page);
    await goToHash(page, `#/trip/${encodeURIComponent(id)}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Harbour weekend', exact: true })).toBeVisible();
    panel = await chooseLink(page);
    await panel.getByRole('button', { name: 'Get a link' }).click();
    await expect(panel.getByText('The link is ready')).toBeVisible({ timeout: 30_000 });
    expect(gh.gists.size).toBe(1);
  } finally {
    await gh.stop();
  }
});

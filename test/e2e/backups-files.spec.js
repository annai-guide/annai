import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openApp, pastWelcome, allFiles, startTrip, goToHash, waitForServiceWorker, pickFile } from './helpers.js';
import { startS3, ACCESS, SECRET } from '../fakes/s3.js';
import { startWebDAV, USER, PASSWORD } from '../fakes/webdav.js';
import { startGitLab, PROJECT, TOKEN } from '../fakes/gitlab.js';
import { ZipWriter } from '../../src/core/zip.js';

/** Automatic backups on a short clock. @param {import('@playwright/test').Page} page */
async function fastBackups(page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('annai.backupTimings', JSON.stringify({ tickMs: 300, quietMs: 300, gapMs: 0 }));
    } catch {
      // storage blocked
    }
  });
}

/** @param {import('@playwright/test').Page} page @param {string} title @param {string} path @param {string} content */
async function tripWithNote(page, title, path, content) {
  await startTrip(page, title);
  await allFiles(page);
  await page.getByLabel('File path').fill(path);
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByLabel('Content').fill(content);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true }).last()).toBeVisible(); // two trips made one after the other leave two
}

/**
 * Settings → Automatic backups → a kind of place, filled in. Save and test is left to the caller.
 * @param {import('@playwright/test').Page} page @param {string} kind @param {Record<string, string>} fields
 */
async function addPlace(page, kind, fields) {
  await goToHash(page, '#/settings');
  await page.getByRole('link', { name: 'Automatic backups' }).click();
  await page.getByLabel('Add a place to back up to').selectOption({ label: kind });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('heading', { name: kind, exact: true })).toBeVisible({ timeout: 30_000 });
  for (const [label, value] of Object.entries(fields)) await page.getByLabel(label, { exact: true }).fill(value);
  // Nothing on the place's screen scrolls sideways, the browser-access rules included.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('S3: encrypted automatic backups, and a wiped phone restores one with its passphrase (spec §12.4)', async ({ page }) => {
  const s3 = await startS3({ buckets: ['trips'] });
  const fields = { 'S3 address': s3.origin, Region: 'us-east-1', Bucket: 'trips', 'Access key ID': ACCESS, 'Secret access key': SECRET };
  try {
    await fastBackups(page);
    await openApp(page);
    await tripWithNote(page, 'Big Sur', '/notes/bixby.md', 'Bixby Bridge, 1932');
    await addPlace(page, 'S3-compatible storage', fields);
    // The exact CORS rules to paste, with this page's origin.
    await expect(page.locator('pre', { hasText: '"AllowedOrigins"' })).toContainText(`"${new URL(page.url()).origin}"`);
    await page.getByLabel('Encrypt backups with a passphrase').check();
    await page.getByLabel('Passphrase', { exact: true }).fill('pine needle');
    await page.getByLabel('Repeat passphrase').fill('pine needle');
    await page.getByRole('button', { name: 'Save and test' }).click();
    await expect(page.getByText('Works: annai can reach trips and keep its backups in annai/.')).toBeVisible();
    await expect(page.getByText(/^Last backup/)).toBeVisible({ timeout: 30_000 });
    const [key, bytes] = [...s3.objects('trips')][0];
    expect(key).toMatch(/^annai\/annai-backup-\d{8}T\d{9}Z-(android-phone|iphone)-[0-9a-z]{8,}\.annai$/);
    expect(bytes.subarray(0, 10).toString()).toBe('ANNAI-ENC2');

    // This phone is wiped; the same bucket brings the trip back, with the passphrase.
    await goToHash(page, '#/settings');
    await page.getByLabel('Type ERASE to confirm').fill('ERASE');
    await page.getByRole('button', { name: 'Erase now' }).click();
    await pastWelcome(page);
    await expect(page.getByText('Tap + to talk to Shiori.')).toBeVisible();
    await addPlace(page, 'S3-compatible storage', fields);
    await page.getByRole('button', { name: 'Save and test' }).click();
    await expect(page.getByRole('heading', { name: 'A backup is already here' })).toBeVisible();
    await page.getByRole('button', { name: 'Import it as a copy' }).click();
    await expect(page.getByRole('heading', { name: 'Open an annai file' })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Passphrase').fill('pine needle');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await page.getByRole('button', { name: 'Import' }).click();
    await page.getByRole('link', { name: 'Open Big Sur' }).click();
    await allFiles(page);
    await page.getByRole('link', { name: /bixby\.md/ }).click();
    await expect(page.getByLabel('Content')).toHaveValue('Bixby Bridge, 1932');
  } finally {
    await s3.stop();
  }
});

test('GitLab: an encrypted backup goes to the project, a wiped phone restores it, and a project opened up later is refused (spec §12.4)', async ({ page }) => {
  const lab = await startGitLab();
  const fields = { 'Project address': `${lab.origin}/${PROJECT}`, 'Access token': TOKEN };
  try {
    await fastBackups(page);
    await openApp(page);
    await tripWithNote(page, 'Big Sur', '/notes/bixby.md', 'Bixby Bridge, 1932');
    await addPlace(page, 'GitLab', fields);
    await expect(page.getByRole('link', { name: 'Make a token on gitlab.com' })).toHaveAttribute('href', 'https://gitlab.com/-/user_settings/personal_access_tokens/granular/new');
    await expect(page.getByRole('heading', { name: 'Browser access' })).toHaveCount(0);
    await page.getByLabel('Encrypt backups with a passphrase').check();
    await page.getByLabel('Passphrase', { exact: true }).fill('pine needle');
    await page.getByLabel('Repeat passphrase').fill('pine needle');
    await page.getByRole('button', { name: 'Save and test' }).click();
    await expect(page.getByText(`Works: annai can keep its backups in ${PROJECT}, a private project.`)).toBeVisible();
    await expect(page.getByText(/^Last backup/)).toBeVisible({ timeout: 30_000 });
    const [name, bytes] = [...lab.packages()][0];
    expect(name).toMatch(/^annai-backup annai-backup-\d{8}T\d{9}Z-(android-phone|iphone)-[0-9a-z]{8,}\.annai$/);
    expect(bytes.subarray(0, 10).toString()).toBe('ANNAI-ENC2');

    // This phone is wiped; the same project brings the trip back, with the passphrase.
    await goToHash(page, '#/settings');
    await page.getByLabel('Type ERASE to confirm').fill('ERASE');
    await page.getByRole('button', { name: 'Erase now' }).click();
    await pastWelcome(page);
    await expect(page.getByText('Tap + to talk to Shiori.')).toBeVisible();
    await addPlace(page, 'GitLab', fields);
    await page.getByRole('button', { name: 'Save and test' }).click();
    await expect(page.getByRole('heading', { name: 'A backup is already here' })).toBeVisible();
    await page.getByRole('button', { name: 'Import it as a copy' }).click();
    await expect(page.getByRole('heading', { name: 'Open an annai file' })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Passphrase').fill('pine needle');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await page.getByRole('button', { name: 'Import' }).click();
    await page.getByRole('link', { name: 'Open Big Sur' }).click();
    await allFiles(page);
    await page.getByRole('link', { name: /bixby\.md/ }).click();
    await expect(page.getByLabel('Content')).toHaveValue('Bixby Bridge, 1932');

    lab.project().visibility = 'public';
    await goToHash(page, '#/backups');
    await page.getByRole('link', { name: /^GitLab · / }).click();
    await page.getByRole('button', { name: 'Save and test' }).click();
    await expect(page.locator('.screen').getByRole('status').filter({ hasText: `${PROJECT} isn't private` })).toBeVisible();
    // A renamed project: a real browser's redirect that isn't followed.
    Object.assign(lab.project(), { visibility: 'private', was: [PROJECT], path: 'me/renamed' });
    await page.getByRole('button', { name: 'Save and test' }).click();
    await expect(page.locator('.screen').getByRole('status').filter({ hasText: 'If the project was renamed or moved, paste its new address.' })).toBeVisible();
  } finally {
    await lab.stop();
  }
});

test('WebDAV: automatic backups go to a folder annai makes, and any of them opens again (spec §12.4)', async ({ page }) => {
  const dav = await startWebDAV({ folders: ['/dav/'] });
  try {
    await fastBackups(page);
    await openApp(page);
    await tripWithNote(page, 'Kyoto', '/notes/fushimi.md', 'Fushimi Inari at dawn');
    await addPlace(page, 'WebDAV', { 'Folder address': `${dav.origin}/dav/annai`, 'User name': USER, Password: PASSWORD });
    await expect(page.locator('pre', { hasText: 'Access-Control-Allow-Origin' })).toContainText(new URL(page.url()).origin);
    await page.getByRole('button', { name: 'Save and test' }).click();
    await expect(page.getByText(/^Works: annai made the folder 127\.0\.0\.1:\d+\/dav\/annai\/ and can keep its backups there\.$/)).toBeVisible();
    await expect(page.getByText(/^Last backup/)).toBeVisible({ timeout: 30_000 });
    expect([...dav.files().keys()].some((p) => /^\/dav\/annai\/annai-backup-.+\.annai\.zip$/.test(p))).toBe(true);
    await page.getByRole('button', { name: 'Show the backups here' }).click();
    await page.getByRole('button', { name: 'Open', exact: true }).first().click();
    await expect(page.getByRole('heading', { name: 'Open an annai file' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('You already have "Kyoto"')).toBeVisible();
    // A way back to the place it came from, as well as Cancel.
    await expect(page.locator('.crumbs a')).toHaveAttribute('href', /^#\/backups\/place\?id=/);
    await expect(page.getByRole('link', { name: 'Cancel', exact: true })).toHaveAttribute('href', /^#\/backups\/place\?id=/);
    await page.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByRole('link', { name: 'Open Kyoto' })).toBeVisible();
  } finally {
    await dav.stop();
  }
});

// A deletion is answered 204 at both, which a real engine hands on with a body where Node hands none: each older backup goes with one request.
for (const [label, start, fields, held] of /** @type {const} */ ([
  ['WebDAV', () => startWebDAV({ folders: ['/dav/'] }), (/** @type {any} */ s) => ({ 'Folder address': `${s.origin}/dav/annai`, 'User name': USER, Password: PASSWORD }), (/** @type {any} */ s) => s.files().size],
  ['S3-compatible storage', () => startS3({ buckets: ['trips'] }), (/** @type {any} */ s) => ({ 'S3 address': s.origin, Region: 'us-east-1', Bucket: 'trips', 'Access key ID': ACCESS, 'Secret access key': SECRET }), (/** @type {any} */ s) => s.objects('trips').size],
])) {
  test(`${label}: with one backup kept, each older one goes with one request, and no error is noted`, async ({ page }) => {
    const server = await start();
    const uploads = () => server.log.filter((/** @type {any} */ r) => r.method === 'PUT' && r.status < 300).length;
    const deletes = () => server.log.filter((/** @type {any} */ r) => r.method === 'DELETE');
    try {
      await fastBackups(page);
      await openApp(page);
      await tripWithNote(page, 'Kyoto', '/notes/fushimi.md', 'Fushimi Inari at dawn');
      await addPlace(page, label, fields(server));
      await page.getByLabel("Keep this many of this device's backups here").fill('1');
      await page.getByRole('button', { name: 'Save and test' }).click();
      await expect.poll(uploads, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
      for (const title of ['Nara', 'Uji']) {
        const before = uploads();
        await tripWithNote(page, title, '/notes/day.md', title);
        await expect.poll(uploads, { timeout: 30_000 }).toBeGreaterThan(before);
      }
      await expect.poll(() => [held(server), uploads() - deletes().length], { timeout: 30_000 }).toEqual([1, 1]);
      expect(new Set(deletes().map((/** @type {any} */ r) => r.path)).size).toBe(deletes().length);
      expect(deletes().every((/** @type {any} */ r) => r.status === 204)).toBe(true);
      await goToHash(page, '#/backups');
      await page.getByRole('link', { name: new RegExp(`^${label} · `) }).click();
      await expect(page.locator('.screen')).toContainText('Last backup');
      await expect(page.locator('.screen')).not.toContainText('The last try failed');
      await goToHash(page, '#/trace');
      await expect(page.locator('.trace li', { hasText: 'deleted an older backup' }).first()).toBeVisible();
      await expect(page.locator('.trace li', { hasText: '· prune:' })).toHaveCount(0);
    } finally {
      await server.stop();
    }
  });
}

/** The fixture plugin whose start the page can hold (form-keep.spec.js), as a zip. */
async function slowZip() {
  const z = new ZipWriter();
  for (const name of ['annai-plugin.json', 'index.js']) await z.add(`slow/${name}`, new Uint8Array(await readFile(new URL(`../fixtures/plugins/slow/${name}`, import.meta.url))));
  return Buffer.from(await z.finish().arrayBuffer());
}

// While installed plugins start, nothing is said of a place's: once they have, the screen open is drawn again (main.js).
test("a place whose plugin is off: after a reload, Settings says nothing is backed up now, and Backups that the plugin isn't running", async ({ page }) => {
  const dav = await startWebDAV({ folders: ['/dav/'] });
  try {
    await openApp(page);
    await waitForServiceWorker(page);
    await pickFile(page, { name: 'slow.zip', mimeType: 'application/zip', buffer: await slowZip() });
    await page.getByRole('button', { name: 'Install anyway' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Plugins' })).toBeVisible();
    await addPlace(page, 'WebDAV', { 'Folder address': `${dav.origin}/dav/annai`, 'User name': USER, Password: PASSWORD });
    await page.getByRole('button', { name: 'Save and test' }).click();
    await expect(page.getByText(/^Works/)).toBeVisible({ timeout: 30_000 });
    await goToHash(page, '#/plugins/storage-webdav');
    await page.getByRole('button', { name: 'Turn off' }).click();
    await expect(page.getByRole('button', { name: 'Turn on' })).toBeVisible();
    await goToHash(page, '#/settings');
    // From the next load on, the plugins are still starting until the slow one's start is let go.
    await page.addInitScript(() => { /** @type {any} */ (globalThis).__hold = true; });
    await page.reload();
    const line = page.getByText('Nothing is backed up automatically now. Open Automatic backups to see why.');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible({ timeout: 30_000 });
    await page.waitForFunction(() => typeof (/** @type {any} */ (globalThis)).__release === 'function');
    await expect(line).toHaveCount(0);
    await page.evaluate(() => (/** @type {any} */ (globalThis)).__release());
    await expect(line).toBeVisible({ timeout: 30_000 });
    await page.getByRole('link', { name: 'Automatic backups' }).click();
    await expect(page.getByText("The plugin for WebDAV isn't running, so annai can't back up here.")).toBeVisible();
  } finally {
    await dav.stop();
  }
});

test("the limit for connections annai can't name is yours: at 0 MB, each automatic backup waits for your OK, also one given with no connection", async ({ page, context }) => {
  const dav = await startWebDAV({ folders: ['/dav/'] });
  try {
    await fastBackups(page);
    await openApp(page);
    await tripWithNote(page, 'Kyoto', '/notes/fushimi.md', 'Fushimi Inari at dawn');
    await addPlace(page, 'WebDAV', { 'Folder address': `${dav.origin}/dav/annai`, 'User name': USER, Password: PASSWORD });
    const limit = page.getByLabel('Upload without asking up to, MB');
    await expect(limit).toHaveValue('25');
    await limit.fill('0');
    await limit.blur();
    await expect(page.getByText(/larger than 0 bytes wait for your OK/)).toBeVisible();
    await page.getByRole('button', { name: 'Save and test' }).click();
    await expect(page.getByText('A large backup is waiting')).toBeVisible({ timeout: 30_000 });
    expect(dav.files().size).toBe(0);
    await page.evaluate(() => { location.hash = '#/trips'; });
    await context.setOffline(true);
    await page.locator('.notices').getByRole('button', { name: 'Back up now' }).click();
    const failed = page.locator('.notice', { hasText: "The backup didn't finish" });
    await expect(failed).toContainText("offline, so annai couldn't reach this place.");
    await expect(page.getByText('A large backup is waiting')).toHaveCount(0);
    await context.setOffline(false);
    // The card that asked went with the tap: this one leads to the page that still asks.
    await failed.getByRole('button', { name: 'Open Backups' }).click();
    await expect(page.getByText(/Waiting for your OK to upload/)).toBeVisible();
    await page.getByRole('region', { name: 'A large backup' }).getByRole('button', { name: 'Back up now' }).click();
    await expect.poll(() => dav.files().size, { timeout: 30_000 }).toBe(1);
  } finally {
    await dav.stop();
  }
});

import { test, expect, devices } from '@playwright/test';
import { openApp, filterTrace, pastWelcome, allFiles, startTrip, goToHash, goHome } from './helpers.js';
import { startGitHub } from '../fakes/github.js';

const REPO = 'me/annai-backup';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** Automatic backups on a short clock: a look every 300 ms, 300 ms after the last change, no gap between backups. @param {import('@playwright/test').Page} page */
async function fastBackups(page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('annai.backupTimings', JSON.stringify({ tickMs: 300, quietMs: 300, gapMs: 0 }));
    } catch {
      // storage blocked
    }
  });
}

/** @param {import('@playwright/test').Page} page @param {string} path @param {string} content */
async function writeNote(page, path, content) {
  await allFiles(page);
  await page.getByLabel('File path').fill(path);
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByLabel('Content').fill(content);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

/** Settings → Automatic backups → GitHub, filled in and tested. @param {import('@playwright/test').Page} page @param {any} gh */
async function addGitHub(page, gh) {
  await goToHash(page, '#/settings');
  await page.getByRole('link', { name: 'Automatic backups' }).click();
  await expect(page.getByRole('heading', { name: 'Backups' })).toBeVisible();
  await page.getByLabel('Add a place to back up to').selectOption({ label: 'GitHub' });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'GitHub', exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Repository').fill(REPO);
  await page.getByLabel('Access token').fill(gh.token);
  await page.getByText('More', { exact: true }).click();
  await page.getByLabel('GitHub API address').fill(gh.origin);
  await page.getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText(`Works: annai can reach ${REPO}, a private repository.`)).toBeVisible();
}

test('automatic backups go to GitHub, only what changed is sent, and a wiped phone gets everything back (spec §12.4)', async ({ page }) => {
  const gh = await startGitHub({ repos: { [REPO]: {} } });
  try {
    await fastBackups(page);
    await openApp(page);
    const bigSur = await startTrip(page, 'Big Sur', { start: '2026-12-01', end: '2026-12-05' }); // dated: a card, which says when it was backed up
    await writeNote(page, '/notes/bixby.md', 'Bixby Bridge, 1932');
    await page.getByRole('link', { name: 'Details', exact: true }).click();
    await page.getByLabel('Add photos or files').setInputFiles({ name: 'gate.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByRole('link', { name: /\/files\/gate\.(webp|jpg)/ })).toBeVisible();
    await addGitHub(page, gh);

    // Nothing more to do: the backup goes up by itself, as files.
    await expect(page.getByText(/^Last backup/)).toBeVisible({ timeout: 30_000 });
    expect(gh.commits(REPO).map((c) => c.message.split('\n')[0])).toEqual([expect.stringMatching(/^annai backup from /), 'Start annai backups']);
    const files = gh.files(REPO);
    const note = /** @type {string} */ ([...files.keys()].find((p) => /^trips\/[^/]+\/notes\/bixby\.md$/.test(p)));
    expect(files.get(note)?.toString()).toBe('Bixby Bridge, 1932');
    expect(files.has('annai-archive.json')).toBe(true);
    expect([...files.keys()].some((p) => /^trips\/[^/]+\/files\/gate\.(webp|jpg)$/.test(p))).toBe(true);
    expect(gh.count('POST', '/git/blobs')).toBe(1);
    await goHome(page);
    await expect(page.getByText(/backed up (just now|\d+ seconds? ago)/)).toBeVisible();

    // A change goes up by itself too, and the photo isn't sent again.
    await goToHash(page, `#/trip/${bigSur}`); // a card's tap opens its conversation (timeline stage 4)
    await page.getByRole('link', { name: /bixby\.md/ }).click();
    await page.getByLabel('Content').fill('Bixby Bridge, 1932, at dawn');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => gh.files(REPO).get(note)?.toString(), { timeout: 30_000 }).toBe('Bixby Bridge, 1932, at dawn');
    expect(gh.count('POST', '/git/blobs')).toBe(1);

    // The trace shows each request annai sent to GitHub.
    await goToHash(page, '#/trace');
    await filterTrace(page, { kind: 'Web' });
    await expect(page.locator('.trace li', { hasText: 'plugin:storage-github · PATCH' }).first()).toBeVisible();
    await filterTrace(page, { kind: 'Backups' });
    await expect(page.locator('.trace li', { hasText: 'github · auto' }).first()).toBeVisible();

    // This phone is wiped. The same place, set up again, brings everything back.
    await goToHash(page, '#/settings');
    await page.getByLabel('Type ERASE to confirm').fill('ERASE');
    await page.getByRole('button', { name: 'Erase now' }).click();
    await pastWelcome(page);
    await expect(page.getByText('Tap + to talk to Shiori.')).toBeVisible();
    await addGitHub(page, gh);
    await expect(page.getByRole('heading', { name: 'A backup is already here' })).toBeVisible();
    await expect(page.getByText(/^An? (iPhone|Android phone|computer) backed up to me\/annai-backup/)).toBeVisible();
    const mark = gh.log.length;
    await page.getByRole('button', { name: 'Import it as a copy' }).click();
    await expect(page.getByRole('heading', { name: 'Open an annai file' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('Replace my profile and memory with the ones in this file')).toBeChecked();
    await expect(page.getByLabel('Replace my settings')).toBeChecked();
    await page.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByText("annai's next backup to that place builds on this one.")).toBeVisible();
    // The backup it imported is the commit it read first, from the stand-in's own log: not the newest at the wipe, which a backup still
    // going out from the old phone as it was erased could have replaced.
    const imported = gh.log.slice(mark).map((l) => (l.method === 'GET' ? /\/git\/commits\/([0-9a-f]{40})$/.exec(l.path)?.[1] : undefined)).find(Boolean);
    expect(imported, 'the import read a backup commit').toBeDefined();
    await page.getByRole('link', { name: 'Open Big Sur' }).click();
    await allFiles(page);
    await page.getByRole('link', { name: /bixby\.md/ }).click();
    await expect(page.getByLabel('Content')).toHaveValue('Bixby Bridge, 1932, at dawn');
    await expect(page.getByRole('button', { name: 'Restore this version' })).toHaveCount(2);
    await page.getByRole('link', { name: 'Details', exact: true }).click();
    await page.getByRole('link', { name: /\/files\/gate\.(webp|jpg)/ }).click();
    await expect(page.getByRole('img', { name: /\/files\/gate\.(webp|jpg)/ })).toBeVisible();

    // The restored phone builds on that backup: its next one goes on top, with no warning. (How many it makes while the test looks at the
    // photo depends on how slowly it goes: on a slow machine the backup of what the restore changed can come in two, so its count is not
    // asserted; the one that must stand on the backup that was restored is the first, and it is polled for itself.)
    await expect.poll(() => gh.commits(REPO).find((c) => c.parents[0] === imported)?.parents, { timeout: 30_000, message: 'a backup made after the restore, on top of the one imported' }).toEqual([imported]);
  } finally {
    await gh.stop();
  }
});

/**
 * Whether annai has something to back up to its one place, by the rule its own looks go by (changedSince).
 * @param {import('@playwright/test').Page} page @returns {Promise<boolean>}
 */
const toBackUp = (page) => page.evaluate(async () => {
  const load = (/** @type {string} */ url) => import(url);
  const { createIdbStore } = await load('/src/core/store-idb.js');
  const { Workspace } = await load('/src/core/workspace.js');
  const { listTargets } = await load('/src/core/backup-targets.js');
  const { changedSince } = await load('/src/core/backup-auto.js');
  const store = await createIdbStore();
  try {
    const [place] = await listTargets(new Workspace(store));
    return (await changedSince(store, place.last?.seqs ?? null)).changed;
  } finally {
    store.close();
  }
});

test('opening another trip and coming back, only to look, makes no backup', async ({ page }) => {
  const gh = await startGitHub({ repos: { [REPO]: {} } });
  try {
    await fastBackups(page);
    await openApp(page);
    const kyoto = await startTrip(page, 'Kyoto');
    const nara = await startTrip(page, 'Nara');
    await addGitHub(page, gh);
    await expect(page.getByText(/^Last backup/)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => toBackUp(page), { timeout: 30_000, message: 'all of it is backed up' }).toBe(false);
    const [last] = gh.commits(REPO);

    for (const [id, title] of [[kyoto, 'Kyoto'], [nara, 'Nara']]) {
      await goToHash(page, `#/trip/${id}`);
      await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
      await expect.poll(() => page.evaluate(() => localStorage.getItem('annai.open')), { message: `${title} is the open one` }).toBe(id);
    }
    // Nothing waits for annai's next look, and none has sent anything: a change would show in one or the other, whenever its look comes.
    expect(await toBackUp(page)).toBe(false);
    expect(gh.commits(REPO)[0].sha).toBe(last.sha);
  } finally {
    await gh.stop();
  }
});

test('a newer backup from another phone pauses this one, and comes in as a copy (spec §12.4: single writer)', async ({ page, browser, baseURL }) => {
  test.slow(); // two phones, each the whole app: 48 to 73 s with six workers on a loaded machine, and past the 90 s on a more loaded one (2026-12-28)
  const gh = await startGitHub({ repos: { [REPO]: {} } });
  const other = await browser.newContext({ ...devices[test.info().project.name === 'webkit' ? 'iPhone 15' : 'Pixel 7'], baseURL, acceptDownloads: true });
  try {
    await fastBackups(page);
    await openApp(page);
    const kyoto = await startTrip(page, 'Kyoto');
    await addGitHub(page, gh);
    await expect.poll(() => gh.commits(REPO).length, { timeout: 30_000 }).toBe(2);

    // The second phone finds that backup and takes it in as a copy, then backs up on top of it.
    const second = await other.newPage();
    await fastBackups(second);
    await openApp(second);
    await addGitHub(second, gh);
    await expect(second.getByRole('heading', { name: 'A backup is already here' })).toBeVisible();
    await second.getByRole('button', { name: 'Import it as a copy' }).click();
    await expect(second.getByRole('heading', { name: 'Open an annai file' })).toBeVisible({ timeout: 30_000 });
    await second.getByRole('button', { name: 'Import' }).click();
    await second.getByRole('link', { name: 'Open Kyoto' }).click();
    await writeNote(second, '/notes/fushimi.md', 'Fushimi Inari at dawn');
    // Its note is backed up as written (it is created, then saved); then the second phone is put away, so it backs up no more.
    await expect.poll(() => [...gh.files(REPO)].some(([p, b]) => p.endsWith('/notes/fushimi.md') && b.toString() === 'Fushimi Inari at dawn'), { timeout: 30_000 }).toBe(true);
    await second.close();

    // The first phone's next backup meets it: a card, and nothing is overwritten.
    const commits = gh.commits(REPO).length;
    await goToHash(page, `#/trip/${kyoto}`); // a row's tap opens its conversation (timeline stage 4)
    await writeNote(page, '/notes/kiyomizu.md', 'Kiyomizu-dera');
    await expect(page.getByText('A newer backup is on GitHub')).toBeVisible({ timeout: 30_000 });
    // On both phones (Pixel 7, iPhone 15) the card shows its title and its three buttons, and its words behind More (phone-fixes-1's reviews).
    await page.locator('.notice', { hasText: 'A newer backup is on GitHub' }).getByRole('button', { name: 'More' }).click();
    await expect(page.getByText(/^An? (iPhone|Android phone) backed up to me\/annai-backup .*\. That was after this phone's last backup\./)).toBeVisible();
    expect(gh.commits(REPO).length).toBe(commits);
    const theirs = gh.commits(REPO)[0].sha; // the other phone's newest backup
    await page.getByRole('button', { name: 'Import it as a copy' }).click();
    await expect(page.getByRole('heading', { name: 'Open an annai file' })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Replace mine (yours moves to Archived)').check();
    await page.getByRole('button', { name: 'Import' }).click();
    await page.getByRole('link', { name: 'Open Kyoto' }).click();
    await allFiles(page);
    await expect(page.getByRole('link', { name: /fushimi\.md/ })).toBeVisible();

    // From now on it builds on the other phone's backup: its next one goes on top of that. How many follow is not asserted: what the import changed can
    // come in two on a slow machine.
    await expect.poll(() => gh.commits(REPO).find((c) => c.parents[0] === theirs)?.parents, { timeout: 30_000, message: "a backup on top of the other phone's" }).toEqual([theirs]);
  } finally {
    await other.close();
    await gh.stop();
  }
});

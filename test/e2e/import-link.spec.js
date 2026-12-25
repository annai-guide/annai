import { test, expect } from '@playwright/test';
import http from 'node:http';
import { once } from 'node:events';
import { FIRST_DRAW, openApp, goHome, waitForServiceWorker } from './helpers.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip } from '../../src/core/scopes.js';
import { exportArchive, PRESETS } from '../../src/core/archive.js';

// A trip opened by a link (spec §12.3), in real engines: what each says of a site that refuses other pages, of one that isn't there and of a file cut
// short is theirs, so the words chosen from it are checked here (test/unit/import-link.test.js has every road, against stand-ins for the browser).
// The site is a server on this machine: annai's CSP allows http://127.0.0.1, and a stand-in can hold an answer or cut it, which page.route can't.

const KEY = '0123456789abcdef0123456789abcdef';
const OPEN = { 'Access-Control-Allow-Origin': '*' };

/** @typedef {(req: http.IncomingMessage, res: http.ServerResponse) => void} Answer */
/** A site on this machine; `answer` is what it does with a request, and may change. @param {Answer} answer */
async function site(answer) {
  const s = { answer, /** @type {string[]} */ asked: [], url: '', host: '', close: () => {} };
  const server = http.createServer((req, res) => {
    s.asked.push(`${req.method} ${req.url}`);
    s.answer(req, res);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  s.host = `127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  s.url = `http://${s.host}`;
  s.close = () => {
    server.closeAllConnections();
    server.close();
  };
  return s;
}

/** A made-up trip's Share, encrypted with a passphrase if one is given. @param {string} [passphrase] @param {{ start?: string, end?: string }} [dates] */
async function share(passphrase, dates = {}) {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const id = await createTrip(ws, { title: 'Shared Big Sur', ...dates });
  await ws.write(id, '/notes/bixby.md', 'Bixby Bridge, 1932', { author: 'user' });
  const { blob } = await exportArchive(store, { kind: 'trip', scopes: [id], include: PRESETS.share, passphrase, iterations: 100_000, app: '0.1.0' });
  return Buffer.from(await blob.arrayBuffer());
}
/** @param {Buffer} file @returns {Answer} */
const gives = (file) => (_req, res) => { res.writeHead(200, { ...OPEN, 'Content-Length': file.length }); res.end(file); };
const linkTo = (/** @type {string} */ address) => `#import=${encodeURIComponent(address)}`;

test('the screen is there before the file, with the site, how much has come and Cancel, which ends the download', async ({ page }) => {
  const file = await share();
  /** @type {Promise<unknown>} */
  let closed = Promise.resolve();
  const s = await site((_req, res) => {
    closed = once(res, 'close');
    // With its type: an engine may hold back a few hundred bytes of an answer to guess it from.
    res.writeHead(200, { ...OPEN, 'Content-Type': 'application/zip', 'Content-Length': file.length });
    res.write(file.subarray(0, 300));
  });
  try {
    await openApp(page, linkTo(`${s.url}/a.annai.zip`));
    await expect(page.getByText(`Downloading from ${s.host}…`)).toBeVisible();
    await expect(page.getByText('300 bytes so far')).toBeVisible();
    await page.getByRole('link', { name: 'Cancel' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Trips', exact: true })).toBeVisible();
    await closed;
    // Back opens the link again, from its start.
    s.answer = gives(file);
    await page.goBack();
    await expect(page.getByText('Shared Big Sur')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Import' })).toBeVisible();
  } finally {
    s.close();
  }
});

test('a site that refuses other pages, one that cuts the file, no connection, and one that is gone each say so; Try again gets the file', async ({ page, context }) => {
  const file = await share();
  const s = await site((_req, res) => { res.writeHead(200); res.end(file); });
  const again = page.getByRole('button', { name: 'Try again' });
  // What a browser can't tell apart: a site that lets no other page read the file, and one that can't be reached.
  const either = page.getByText(`annai couldn't download it from ${s.host}: the site can't be reached, or it doesn't let other web apps download its files. Check your connection and try again, or ask whoever sent it for the file.`);
  try {
    await openApp(page, linkTo(`${s.url}/a.annai.zip`));
    await expect(either).toBeVisible();
    s.answer = (_req, res) => { res.writeHead(200, { ...OPEN, 'Content-Length': 5_000_000 }); res.write(Buffer.alloc(200_000), () => setTimeout(() => res.destroy(), 300)); };
    await again.click();
    await expect(page.getByText(new RegExp(`^The download from ${s.host} broke off after .+\\.$`))).toBeVisible();
    s.answer = (_req, res) => { res.writeHead(404, OPEN); res.end(); };
    await again.click();
    await expect(page.getByText('There is no trip at this link any more. Ask whoever sent it for a new one.')).toBeVisible();
    await context.setOffline(true);
    await again.click();
    await expect(page.getByText('This device is offline.')).toBeVisible();
    await context.setOffline(false);
    s.answer = (req) => { req.socket.destroy(); };
    await again.click();
    await expect(either).toBeVisible();
    s.answer = gives(file);
    await again.click();
    await expect(page.getByText('Shared Big Sur')).toBeVisible();
  } finally {
    s.close();
  }
});

test("a link's key opens the file with no question and goes to no server; opened again, the link starts on Replace mine, though the trip was looked at", async ({ page }) => {
  const s = await site(gives(await share(KEY)));
  try {
    await openApp(page, linkTo(`${s.url}/a.annai#${KEY}`));
    await expect(page.getByText('Shared Big Sur')).toBeVisible();
    await expect(page.getByLabel('Passphrase')).toHaveCount(0);
    await page.getByRole('button', { name: 'Import' }).click();
    await page.getByRole('link', { name: 'Open Shared Big Sur' }).click();
    await page.locator('main .crumbs').getByRole('link', { name: 'Conversation' }).click();
    await expect(page.locator('main .talk-head')).toBeVisible();
    await page.goto('/' + linkTo(`${s.url}/a.annai#${KEY}`)); // one goBack() would land on the trip's Details
    await expect(page.getByText('You already have "Shared Big Sur"')).toBeVisible();
    await expect(page.getByLabel('Replace mine (yours moves to Archived)')).toBeChecked();
    await page.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByText('1 older copy moved to Archived.')).toBeVisible();
    expect(s.asked).toEqual(['GET /a.annai', 'GET /a.annai']);
    // A plain file put at the address since is refused.
    s.answer = gives(await share());
    await page.reload();
    await expect(page.getByText("This link has a key, but the file there isn't encrypted, so it isn't the one the link was made for. Ask whoever sent it for a new link.")).toBeVisible(FIRST_DRAW);
    await expect(page.getByRole('button', { name: 'Import' })).toHaveCount(0);
  } finally {
    s.close();
  }
});

/** A day this many days from today: the screen asks by the real clock. @param {number} n */
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

for (const going of [true, false]) {
  test(`someone else's trip ahead is asked about once: ${going ? 'going on it, it is on the timeline' : 'only to look at, it is in Archived, and the screen says the way back'}`, async ({ page }) => {
    const s = await site(gives(await share(undefined, { start: day(20), end: day(23) })));
    try {
      await openApp(page, linkTo(`${s.url}/a.annai.zip`));
      const tick = page.getByLabel("I'm going on this trip: remind me of it");
      await expect(tick).toBeChecked();
      await tick.setChecked(going);
      await page.getByRole('button', { name: 'Import' }).click();
      await expect(page.getByText('Imported.')).toBeVisible();
      await expect(page.getByText("It's in Archived, where nothing reminds you of it. If you're going after all, open it and tap Unarchive.")).toHaveCount(going ? 0 : 1);
      await goHome(page);
      await expect(page.locator('.rows .trip-card', { hasText: 'Shared Big Sur' })).toHaveCount(going ? 1 : 0);
      if (going) await expect(page.getByText(/^Archived \(/)).toHaveCount(0);
      else {
        await page.getByText('Archived (1)').click();
        await expect(page.getByRole('link', { name: /Shared Big Sur/ })).toBeVisible();
      }
    } finally {
      s.close();
    }
  });
}

test('Open a link on Trips takes a pasted message; a link that was cut says so, and takes the whole one', async ({ page }) => {
  const s = await site(gives(await share(KEY)));
  const link = `https://annai.guide/${linkTo(`${s.url}/a.annai#${KEY}`)}`;
  const field = page.getByLabel('An annai link, or the address of an annai file');
  const open = page.getByRole('button', { name: 'Open', exact: true });
  try {
    await openApp(page);
    await page.getByRole('link', { name: 'Open a link' }).click();
    await field.fill('see you on Friday');
    await open.click();
    await expect(page.getByRole('alert')).toHaveText('There is no link in that. Paste an annai link, or the address of an annai file.');
    await field.fill(link.slice(0, -10));
    await open.click();
    await expect(page.getByText('This link was cut: copy all of it.')).toBeVisible();
    await field.fill(`Our trip!\n${link}\nSee you on Friday`);
    await open.click();
    await expect(page.getByText('Shared Big Sur')).toBeVisible();
  } finally {
    s.close();
  }
});

test("a chat's message shared into annai opens the link in it", async ({ page }) => {
  const s = await site(gives(await share(KEY)));
  try {
    await openApp(page);
    await waitForServiceWorker(page);
    await page.evaluate(async (words) => {
      const form = new FormData();
      form.append('text', words);
      await fetch('/share-target', { method: 'POST', body: form, redirect: 'manual' });
    }, `Our trip!\nhttps://annai.guide/${linkTo(`${s.url}/a.annai#${KEY}`)}`);
    await page.goto('/#/import?inbox=1');
    await expect(page.getByText('Shared Big Sur')).toBeVisible();
    await expect(page).toHaveURL(/#import=/);
    await expect(page.getByRole('button', { name: 'Import' })).toBeVisible();
    expect(await page.evaluate(async () => (await (await caches.open('annai-inbox')).keys()).length)).toBe(0);
  } finally {
    s.close();
  }
});

const LINE = 'Have annai on your Home Screen? A trip opened here may not show there. Copy the link, then tap Open a link there.';

test("in a phone's browser a line offers the link for annai on the Home Screen, copied or shown to copy", async ({ page }) => {
  const s = await site(gives(await share(KEY)));
  try {
    await openApp(page, linkTo(`${s.url}/a.annai#${KEY}`));
    await expect(page.getByText(LINE)).toBeVisible();
    await page.getByRole('button', { name: 'Copy link' }).click();
    // An engine copies, or refuses; refused, the link is there, selected.
    await expect(page.getByText('Copied', { exact: true }).or(page.getByRole('textbox', { name: 'Link', exact: true }))).toBeVisible();
    await expect(page.getByText('Shared Big Sur')).toBeVisible();
  } finally {
    s.close();
  }
});

test.describe('on a computer', () => {
  test.use({ userAgent: 'Mozilla/5.0 (X11; Linux x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', hasTouch: false, isMobile: false });
  test('there is no such line', async ({ page }) => {
    const s = await site(gives(await share(KEY)));
    try {
      await openApp(page, linkTo(`${s.url}/a.annai#${KEY}`));
      await expect(page.getByText('Shared Big Sur')).toBeVisible();
      await expect(page.getByText(LINE)).toHaveCount(0);
    } finally {
      s.close();
    }
  });
});

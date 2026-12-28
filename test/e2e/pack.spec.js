import { test, expect } from '@playwright/test';
import { openApp, startTrip, writeRecords, goToHash, onMobileData, fakeWakeLock, screenHeld, FIRST_DRAW } from './helpers.js';

// Playwright stands in for OpenStreetMap, Wikipedia and Wikivoyage. In WebKit it can't for a page a
// service worker controls, so the service worker is off here, as in the hosted-archive test.
test.use({ serviceWorkers: 'block' });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'api-user-agent', 'access-control-allow-methods': 'GET, POST' };
const at = (/** @type {number} */ h) => `2026-11-27T${String(h).padStart(2, '0')}:00:00Z`;
const STOPS = {
  '/plan/bixby.json': { id: 'bixby', title: 'Bixby Bridge photo stop', fixed: false, start: { at: at(17), tz: 'America/Los_Angeles' }, place: { name: 'Bixby Creek Bridge', lat: 36.3715, lng: -121.9017 } },
  '/plan/lunch.json': { id: 'lunch', title: 'Lunch at Nepenthe', fixed: true, start: { at: at(20), tz: 'America/Los_Angeles' }, place: { name: 'Nepenthe', lat: 36.2213, lng: -121.7567 } },
};

/** Stands in for the three services and notes what each was asked. @param {import('@playwright/test').Page} page */
async function services(page) {
  /** @type {{ host: string, url: string, body: string, agent: string }[]} */
  const asked = [];
  const json = (/** @type {any} */ v) => ({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(v) });
  await page.route(/^https:\/\/(overpass-api\.de|maps\.mail\.ru|en\.wikipedia\.org|en\.wikivoyage\.org)\//, (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    asked.push({ host: url.hostname, url: req.url(), body: decodeURIComponent(req.postData() ?? ''), agent: req.headers()['api-user-agent'] ?? '' });
    if (url.pathname.endsWith('/api/interpreter')) {
      return route.fulfill(json({ elements: [{ type: 'node', id: 1, lat: 36.3712, lon: -121.902, tags: { name: 'Bixby Bridge Vista Point', tourism: 'viewpoint' } }, { type: 'node', id: 2, lat: 36.2203, lon: -121.7612, tags: { name: 'Nepenthe', amenity: 'restaurant' } }] }));
    }
    if (url.hostname === 'en.wikipedia.org') return route.fulfill(json({ query: { pages: [{ title: 'Big Sur', coordinates: [{ lat: 36.2704, lon: -121.8081 }], extract: 'Big Sur is a rugged section of the Central Coast of California.' }] } }));
    if (url.searchParams.get('prop') === 'pageprops') {
      return route.fulfill(json({ query: { pages: (url.searchParams.get('titles') ?? '').split('|').map((t) => (t === 'Big Sur' ? { title: t } : { title: t, missing: true })) } }));
    }
    return route.fulfill(json({ query: { pages: [{ title: 'Big Sur', extract: 'Big Sur is a region.\n\n== Eat ==\nNepenthe.' }] } }));
  });
  return asked;
}

test('the offline pack: its size before downloading, then OpenStreetMap, Wikipedia and Wikivoyage into the trip; on a connection the browser doesn\'t name, kept up to date by itself (spec §11.5; plan ahead, part 5, §2.6)', async ({ page }) => {
  const asked = await services(page);
  await page.clock.install();
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  await writeRecords(page, trip, { write: STOPS });
  await page.reload();
  const panel = page.getByRole('region', { name: 'Offline pack' });
  await expect(panel).toContainText("For when there's no connection", FIRST_DRAW); // a load again, and the service worker is off here: a first draw each time
  const download = panel.getByRole('button', { name: /^Download \(about \d+(\.\d)? kB\)$/ });
  await expect(download).toBeVisible();
  expect(asked).toEqual([]); // nothing goes before the tap
  await download.click();
  await expect(panel).toContainText(/Downloaded just now · [\d.]+ (bytes|kB) · 2 places, 1 Wikipedia summary, 1 Wikivoyage guide\./, { timeout: 30_000 });
  await expect(panel).toContainText('Guides: Big Sur.');
  // Neither engine names its connection here, as Safari never does (every iPhone): annai's own downloads go by themselves on it (Q-CN 1: the user's U298).
  await expect(panel).toContainText("annai keeps it up to date by itself while this conversation is open, on any connection: this browser doesn't say whether it is on Wi-Fi.");
  await expect(panel).not.toContainText('null'); // nothing left out shows as a word
  await expect(panel.getByRole('link', { name: 'OpenStreetMap contributors' })).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
  const overpass = asked.filter((a) => a.host === 'overpass-api.de').map((a) => a.body);
  expect(overpass.some((b) => b.includes('around:5000,36.3715,-121.9017'))).toBe(true);
  expect(overpass.some((b) => b.includes('around:3000,36.3715,-121.9017,36.2213,-121.7567'))).toBe(true);
  expect(asked.filter((a) => a.host === 'maps.mail.ru')).toEqual([]); // VK's server: its switch is off by default
  for (const a of asked.filter((x) => x.host.startsWith('en.'))) expect(a.agent).toMatch(/^annai\/\d+\.\d+\.\d+ \(https:\/\/annai\.guide\)$/);
  for (const a of asked.filter((x) => x.host === 'en.wikivoyage.org')) expect(a.url).not.toMatch(/coord|36\.\d|121\.\d/); // names, never a position (§11.7)
  await expect(page.getByRole('link', { name: /pack\.json|^o[0-9a-z]+\.json$/ })).toHaveCount(0); // the pack's files stay out of the file list
  await page.reload();
  await expect(panel).toContainText(/Downloaded .+ · /, FIRST_DRAW);
  await goToHash(page, `#/trip/${encodeURIComponent(trip)}/plan`); // the pack's line is on the Itinerary (Now's until timeline stage 8)
  await expect(page.locator('main .pack-line')).toContainText('Offline pack: downloaded');
  await writeRecords(page, trip, { write: { '/plan/mcway.json': { id: 'mcway', title: 'McWay Falls', fixed: false, start: { at: at(21), tz: 'America/Los_Angeles' }, place: { name: 'McWay Falls', lat: 36.158, lng: -121.672 } } } });
  await page.goto(`/#/trip/${encodeURIComponent(trip)}`);
  await expect(panel).toContainText('The itinerary changed since.');
  await expect(panel.getByRole('button', { name: /^Update \(about \d+(\.\d)? kB\)$/ })).toBeVisible();
  // By itself: a change this page didn't make (written here past annai's own files) waits for the hour since the last run, then the update comes.
  const before = asked.length;
  await page.reload();
  await expect(panel).toContainText('The itinerary changed since.', FIRST_DRAW);
  await page.clock.fastForward(3_700_000);
  // A look under way as the clock moved had read the time from before, and sets the next one an hour on. So the page comes back into view once, as a
  // phone does that was away for the hour: annai looks again (main.js), and the hour is out however the look before went.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(panel).not.toContainText('The itinerary changed since.', { timeout: 30_000 });
  await expect(panel).toContainText(/Downloaded just now · /);
  expect(asked.length).toBeGreaterThan(before);
});

test('a page closed in the middle of a download: what came is the pack, the Itinerary says it isn\'t complete, and the download goes on by itself as annai is opened again; the screen is held on while it runs', async ({ page, context }) => {
  await fakeWakeLock(page);
  await services(page);
  // The second of OpenStreetMap's three parts is never answered: the page goes away while it waits.
  let asked = 0;
  await page.route(/^https:\/\/overpass-api\.de\//, (route) => (route.request().method() === 'POST' && ++asked === 2 ? undefined : route.fallback()));
  await openApp(page);
  const trip = await startTrip(page, 'Big Sur');
  await writeRecords(page, trip, { write: STOPS });
  await page.reload();
  const details = `#/trip/${encodeURIComponent(trip)}`;
  const download = page.getByRole('region', { name: 'Offline pack' }).getByRole('button', { name: /^Download \(about / });
  await expect(download).toBeVisible(FIRST_DRAW);
  expect(await screenHeld(page)).toBe(false);
  await download.click();
  await expect.poll(() => screenHeld(page)).toBe(true);
  await expect.poll(() => asked, { timeout: 30_000 }).toBe(2);
  await page.close();

  // The next day, on mobile data the phone names, where nothing goes by itself.
  const next = await context.newPage();
  await onMobileData(next);
  const since = await services(next);
  await openApp(next, details);
  const panel = next.getByRole('region', { name: 'Offline pack' });
  await expect(panel).toContainText(/Downloaded [a-z0-9 ]+ · [\d.]+ (bytes|kB) · 2 places, 1 Wikipedia summary, 1 Wikivoyage guide\./);
  await expect(panel).toContainText('The download was stopped before the end.');
  await expect(panel.getByRole('button', { name: /^Download the rest \(about / })).toBeVisible();
  // What came is read, by the parts' own files: the first stop's places, and its guide.
  const read = await next.evaluate(async (id) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { Workspace } = await load('/src/core/workspace.js');
    const { loadPack } = await load('/src/core/pack/read.js');
    const store = await createIdbStore();
    try {
      const pack = await loadPack(new Workspace(store), id);
      return { bixby: pack.covers({ lat: 36.3715, lng: -121.9017 }, 1000), nepenthe: pack.covers({ lat: 36.2213, lng: -121.7567 }, 1000), guide: (await pack.guide('Big Sur', ['en']))[0]?.text ?? '' };
    } finally {
      store.close();
    }
  }, trip);
  expect([read.bixby, read.nepenthe]).toEqual([true, false]);
  expect(read.guide).toContain('Big Sur is a region.');
  await goToHash(next, `${details}/plan`);
  await expect(next.locator('main .pack-line')).toContainText('The offline pack still has something to download.');
  expect(since).toEqual([]);
  await next.close();

  // On a connection the browser doesn't name (neither engine here names one, as every iPhone), with no tap: the rest comes, and nothing that came is asked for again.
  const back = await context.newPage();
  const rest = await services(back);
  await openApp(back, details);
  const packPanel = back.getByRole('region', { name: 'Offline pack' });
  await expect.poll(() => rest.filter((a) => a.host === 'overpass-api.de').length, { timeout: 30_000 }).toBe(2);
  await expect(packPanel).toContainText(/Downloaded just now · [\d.]+ (bytes|kB) · 2 places, /);
  await expect(packPanel).not.toContainText('The download was stopped before the end.');
  await expect(packPanel.getByRole('button', { name: /^Download the rest / })).toHaveCount(0);
  expect(rest.filter((a) => a.host === 'overpass-api.de')).toHaveLength(2);
  expect(rest.filter((a) => a.host === 'en.wikipedia.org')).toEqual([]);
});

/** Stands in for Overpass, English and Japanese Wikipedia, Wikidata and English and Japanese Wikivoyage near Nakatsu Station, and notes what each was asked. @param {import('@playwright/test').Page} page */
async function nakatsu(page) {
  /** @type {{ host: string, url: string }[]} */
  const asked = [];
  const json = (/** @type {any} */ v) => ({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(v) });
  const near = (/** @type {string} */ title) => ({ title, coordinates: [{ lat: 33.6078, lon: 131.1883 }], extract: `${title}.` });
  await page.route(/^https:\/\/(overpass-api\.de|maps\.mail\.ru|(en|ja)\.wikipedia\.org|(en|ja)\.wikivoyage\.org|www\.wikidata\.org)\//, (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    asked.push({ host: url.hostname, url: req.url() });
    if (url.pathname.endsWith('/api/interpreter')) return route.fulfill(json({ elements: [{ type: 'node', id: 1, lat: 33.6075, lon: 131.1875, tags: { name: '中津駅', railway: 'station', tourism: 'information' } }] }));
    if (url.hostname === 'www.wikidata.org') return route.fulfill(json({ entities: {}, success: 1 }));
    // Each Wikipedia's nearest: English's names Kyushu, Japanese's the town, 中津市, whose guide only Japanese Wikivoyage has (real, 2026-12-15).
    if (url.hostname === 'en.wikipedia.org') return route.fulfill(json({ query: { pages: [near('Kyushu')] } }));
    if (url.hostname === 'ja.wikipedia.org') return route.fulfill(json({ query: { pages: [near('中津市')] } }));
    const titles = (url.searchParams.get('titles') ?? '').split('|');
    const has = url.hostname === 'en.wikivoyage.org' ? 'Kyushu' : '中津市';
    if (url.searchParams.get('prop')?.startsWith('pageprops')) return route.fulfill(json({ query: { pages: titles.map((t) => (t === has ? { title: t } : { title: t, missing: true })) } }));
    if (url.searchParams.get('prop') === 'langlinks') return route.fulfill(json({ query: { pages: titles.map((t) => ({ title: t })) } }));
    return route.fulfill(json({ query: { pages: [{ title: has, extract: has === 'Kyushu' ? 'Kyushu is an island.' : '中津市は大分県北部の市。' }] } }));
  });
  return asked;
}

test('with Japanese listed, a guide only Japanese Wikivoyage has comes into the pack, found by Japanese Wikipedia\'s titles near the stop, counted and named on the panel; Wikivoyage is sent names only', async ({ page }) => {
  const asked = await nakatsu(page);
  await openApp(page);
  const trip = await startTrip(page, 'Ōita');
  await writeRecords(page, trip, { write: { '/plan/nakatsu.json': { id: 'nakatsu', title: 'Nakatsu Station', fixed: false, start: { at: '2026-11-27T01:00:00Z', tz: 'Asia/Tokyo' }, place: { name: 'Nakatsu Station', lat: 33.6075, lng: 131.1875 } } } });
  await page.evaluate(async () => {
    const at = (/** @type {string} */ p) => p;
    const { createIdbStore } = await import(at('/src/core/store-idb.js'));
    const { Workspace } = await import(at('/src/core/workspace.js'));
    const { updateAppSettings } = await import(at('/src/core/settings.js'));
    const store = await createIdbStore();
    await updateAppSettings(new Workspace(store), { languages: { spoken: ['en', 'ja'] } });
    store.close();
  });
  await page.reload();
  const panel = page.getByRole('region', { name: 'Offline pack' });
  await panel.getByRole('button', { name: /^Download \(about / }).click(FIRST_DRAW);
  await expect(panel).toContainText(/Downloaded just now · .+, 2 Wikivoyage guides\./, { timeout: 30_000 });
  await expect(panel).toContainText('Guides: Kyushu, 中津市.');
  const byName = asked.filter((a) => a.host === 'ja.wikivoyage.org' && new URL(a.url).searchParams.get('prop')?.startsWith('pageprops'));
  expect(byName.flatMap((a) => (new URL(a.url).searchParams.get('titles') ?? '').split('|'))).toContain('中津市');
  for (const a of asked.filter((x) => x.host.endsWith('wikivoyage.org'))) expect(a.url).not.toMatch(/coord|33\.\d|131\.\d/); // names, never a position (§11.7)
});

test("with English alone, a stop in Italy brings Italian Wikipedia's articles too, after English's and before OpenStreetMap, and no Italian guide; the panel said before the tap what is sent", async ({ page }) => {
  /** @type {{ host: string, url: string, agent: string }[]} */
  const asked = [];
  const json = (/** @type {any} */ v) => ({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(v) });
  const near = (/** @type {string} */ title, /** @type {string} */ id) => ({ title, coordinates: [{ lat: 42.6351, lon: 11.6689 }], pageprops: { wikibase_item: id }, extract: `${title}.` });
  const lists = /** @type {Record<string, any[]>} */ ({ 'en.wikipedia.org': [near('Pitigliano', 'Q214929')], 'it.wikipedia.org': [near('Pitigliano', 'Q214929'), near('Acquedotto mediceo', 'Q1')] });
  await page.route(/^https:\/\/(overpass-api\.de|maps\.mail\.ru|[a-z-]+\.wikipedia\.org|[a-z-]+\.wikivoyage\.org|www\.wikidata\.org)\//, (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    asked.push({ host: url.hostname, url: req.url(), agent: req.headers()['api-user-agent'] ?? '' });
    if (url.pathname.endsWith('/api/interpreter')) return route.fulfill(json({ elements: [] }));
    if (url.hostname === 'www.wikidata.org') return route.fulfill(json({ entities: { Q214929: { id: 'Q214929', sitelinks: { enwiki: { title: 'Pitigliano' }, itwiki: { title: 'Pitigliano' } } }, Q1: { id: 'Q1', sitelinks: { itwiki: { title: 'Acquedotto mediceo' } } } }, success: 1 }));
    if (url.hostname.endsWith('.wikipedia.org')) return route.fulfill(json({ query: { pages: lists[url.hostname] ?? [] } }));
    return route.fulfill(json({ query: { pages: (url.searchParams.get('titles') ?? '').split('|').map((title) => ({ title, missing: true })) } }));
  });
  await openApp(page);
  const trip = await startTrip(page, 'Tuscany');
  await writeRecords(page, trip, { write: { '/plan/town.json': { id: 'town', title: 'Pitigliano', fixed: false, start: { at: '2026-11-27T09:00:00Z', tz: 'Europe/Rome' }, place: { name: 'Pitigliano', lat: 42.635, lng: 11.669 } } } });
  await page.reload();
  const panel = page.getByRole('region', { name: 'Offline pack' });
  await expect(panel).toContainText('for places where annai reads Wikipedia in another language besides English, it also sends Wikidata item ids to Wikidata', FIRST_DRAW);
  await panel.getByRole('button', { name: /^Download \(about / }).click();
  await expect(panel).toContainText(/Downloaded just now · .+2 Wikipedia summaries/, { timeout: 30_000 });
  const hosts = asked.map((a) => a.host).filter((h, i, all) => h !== all[i - 1]);
  expect(hosts).toEqual(['en.wikipedia.org', 'en.wikivoyage.org', 'it.wikipedia.org', 'overpass-api.de', 'www.wikidata.org']);
  for (const a of asked.filter((x) => x.host !== 'overpass-api.de' && !x.host.endsWith('wikivoyage.org'))) expect(a.agent).toMatch(/^annai\//);
  for (const a of asked.filter((x) => x.host === 'www.wikidata.org')) expect(a.url).not.toMatch(/coord|42\.\d|11\.\d/); // item ids, never a position (§11.7)
});

test('a trip with no places in its plan says how the pack works, and offers no download', async ({ page }) => {
  await openApp(page);
  await startTrip(page, 'Somewhere');
  const panel = page.getByRole('region', { name: 'Offline pack' });
  await expect(panel).toContainText('The pack follows the itinerary: once the itinerary has places, it can be downloaded here.');
  await expect(panel.getByRole('button')).toHaveCount(0);
});

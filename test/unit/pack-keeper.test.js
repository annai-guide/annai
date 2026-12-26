import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PackKeeper } from '../../src/core/pack/keeper.js';
import { STALE_MS, guideFile, downloadPack, MANIFEST, pathOf } from '../../src/core/pack/download.js';
import { packTrip, services, fakeAgent, wikipedia as kitWikipedia, wikivoyage as kitGuides, voyageWorld, STOPS, YUFUIN, yufuinStop, yufuinAnswer, INLAND, inlandAnswer, yufuinWikipedia, wikidataOf } from './pack-kit.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { createTrip } from '../../src/core/scopes.js';
import { SIZES, planFor } from '../../src/core/pack/plan.js';
import { readFile } from 'node:fs/promises';
import { packWords } from '../../src/ui/offline-pack.js';

/** @param {() => boolean | Promise<boolean>} ok */
async function until(ok, ms = 2000) {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** @param {{ connection?: string, visible?: boolean, now?: () => number }} [o] */
async function kit(o = {}) {
  const t = await packTrip();
  const agent = fakeAgent(t.trip);
  const net = services();
  // Mobile data the phone names unless a test says: no run by itself, so a test's own downloads never race one (on a connection the browser
  // doesn't name annai's own downloads go by themselves: onItsOwn).
  let connection = o.connection ?? 'cellular';
  let visible = o.visible ?? true;
  // A short "hour": it counts from the end of the last run, whoever began it.
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent, locale: 'en-US', version: '1.2.3', connection: () => connection, visible: () => visible, fetch: net.fetch, quietMs: 20, pokeMs: 10, autoMs: 30, gapMs: 0, now: o.now });
  return { ...t, agent, net, keeper, set: (/** @type {{ connection?: string, visible?: boolean }} */ s) => { connection = s.connection ?? connection; visible = s.visible ?? visible; } };
}

test('status before any download: the stops, about how much it takes, nothing outdated', async () => {
  const t = await kit();
  const { keeper, trip } = t;
  const s = await keeper.status(trip);
  assert.equal(s.stops, 2);
  assert.equal(s.manifest, null);
  assert.equal(s.why, null);
  // Both stops' places, the 21 km between, both stops' summaries, and one guide (one for every two names), at the measured sizes.
  const plan = await planFor(t.ws, trip);
  const km = plan.parts.reduce((n, p) => n + (p.kind === 'osm' ? p.km : 0), 0);
  assert.equal(s.estimate, Math.round(2 * SIZES.osmStop + km * SIZES.osmPerKm + 2 * SIZES.wikipedia + SIZES.guide), String(s.estimate));
  assert.equal(s.running, null);
  keeper.dispose();
});

test("one download at a time, with progress; then the pack is up to date, and the trip's log says so", async () => {
  const { keeper, trip, store } = await kit();
  /** @type {any[]} */
  const seen = [];
  keeper.onChange(() => seen.push(keeper.running && { ...keeper.running }));
  const a = keeper.download(trip);
  assert.equal(keeper.download(trip), a);
  const m = await a;
  assert.equal(m.files.length, 7);
  assert.ok(seen.some((r) => r?.total > 0 && r.label));
  assert.equal(seen.at(-1), null);
  const s = await keeper.status(trip);
  assert.equal(s.why, null);
  assert.ok(s.manifest);
  const log = await store.tx(['events'], 'readonly', (t) => t.listEvents(trip, { types: ['pack.download'] }));
  assert.deepEqual(log.map((e) => e.data), [{ files: 7, bytes: m.bytes, guides: 2, failed: 0, stopped: false, auto: false }]);
  keeper.dispose();
});

test('why an update: the plan changed, parts are missing, or it is a month old', async () => {
  let now = Date.now();
  const { keeper, trip, ws } = await kit({ now: () => now });
  await keeper.download(trip);
  await ws.write(trip, '/plan/mcway.json', { id: 'mcway', title: 'McWay Falls', fixed: false, start: { at: '2026-11-27T21:45:00Z' }, place: { name: 'McWay Falls', lat: 36.158, lng: -121.672 } }, { author: 'user' });
  const changed = await keeper.status(trip);
  assert.equal(changed.why, 'plan');
  assert.ok(changed.estimate > 0);
  await ws.delete(trip, '/plan/mcway.json', { author: 'user' });
  const m = /** @type {any} */ (await ws.readJSON(trip, '/offline/pack.json'));
  await ws.delete(trip, m.files[0].path, { author: 'user' });
  assert.equal((await keeper.status(trip)).why, 'missing');
  await keeper.download(trip);
  assert.equal((await keeper.status(trip)).why, null);
  now += STALE_MS + 1;
  assert.equal((await keeper.status(trip)).why, 'old');
  keeper.dispose();
});

test('stop() stops the download; what came stays', async () => {
  const { keeper, trip } = await kit();
  const off = keeper.onChange(() => { if ((keeper.running?.done ?? 0) >= 2) keeper.stop(); });
  const m = await keeper.download(trip);
  off();
  assert.equal(m.stopped, true);
  assert.equal((await keeper.status(trip)).why, 'missing');
  keeper.dispose();
});

test('opening another trip stops a running download (choice 10)', async () => {
  const { keeper, trip, agent } = await kit();
  const off = keeper.onChange(() => { if (keeper.running?.done === 1) agent.open(null); });
  const m = await keeper.download(trip);
  off();
  assert.equal(m.stopped, true);
  keeper.dispose();
});

test('on Wi-Fi an outdated pack is brought up to date by itself once the plan is quiet; not on mobile data, not before a first download, not hidden', async () => {
  const { keeper, trip, ws, net, set } = await kit({ connection: 'cellular' });
  const plan = (/** @type {number} */ lat) => ws.write(trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat } }, { author: 'user' });
  await plan(36.2);
  set({ connection: 'wifi' });
  keeper.poke();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(net.asked.length, 0, 'no first download by itself');
  await keeper.download(trip);
  const asked = net.asked.length;
  set({ connection: 'cellular' });
  await plan(36.19);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(net.asked.length, asked, 'not on mobile data');
  set({ connection: 'wifi', visible: false });
  keeper.poke();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(net.asked.length, asked, 'not while annai is hidden');
  set({ visible: true });
  keeper.poke();
  await until(async () => (await keeper.status(trip)).why === null && net.asked.length > asked);
  const log = await keeper.o.store.tx(['events'], 'readonly', (t) => t.listEvents(trip, { types: ['pack.download'] }));
  assert.equal(log.at(-1)?.data.auto, true);
  keeper.dispose();
});

test('by itself at most once an hour, even when parts keep failing', async () => {
  const t = await packTrip();
  const agent = fakeAgent(t.trip);
  let fail = false;
  const net = services({ overpass: (url, init) => (fail ? new Response('', { status: 503 }) : { elements: [] }) });
  let now = Date.now();
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent, locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, gapMs: 0, now: () => now });
  await keeper.download(t.trip);
  now += 2 * 3_600_000; // the hour from the run by hand is out
  fail = true;
  await t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.2 } }, { author: 'user' });
  await until(async () => ((await keeper.status(t.trip)).manifest?.failed.length ?? 0) > 0); // the update by itself ran, and failed in part
  const asked = net.asked.length;
  keeper.poke();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(net.asked.length, asked);
  keeper.dispose();
});

test("live mode's names come from the open trip's pack", async () => {
  const { keeper, trip, agent } = await kit();
  const here = { lat: 36.3715, lng: -121.9017 };
  assert.equal(keeper.name(here), null);
  await keeper.download(trip);
  await until(() => keeper.name(here) !== null);
  assert.equal(keeper.name(here)?.name, 'Bixby Creek Bridge');
  agent.open(null);
  await until(() => keeper.name(here) === null);
  keeper.dispose();
});

test('a plan change while a download runs is kept: once it ends, annai brings the pack up to date by itself on Wi-Fi', async () => {
  const t = await packTrip();
  const agent = fakeAgent(t.trip);
  /** @type {(v?: unknown) => void} */
  let open = () => {};
  const gate = new Promise((r) => { open = r; });
  let calls = 0;
  let waiting = false;
  const net = services({ overpass: async () => {
    if (++calls === 2) {
      waiting = true;
      await gate;
    }
    return { elements: [] };
  } });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent, locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, gapMs: 0 });
  const running = keeper.download(t.trip);
  await until(() => waiting);
  // The plan changes while the second Overpass part waits for its answer.
  await t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.2 } }, { author: 'user' });
  await new Promise((r) => setTimeout(r, 40)); // the plan is quiet: annai would update, but a download runs
  open();
  await running;
  await until(async () => (await keeper.status(t.trip)).why === null, 3000);
  const log = await t.store.tx(['events'], 'readonly', (x) => x.listEvents(t.trip, { types: ['pack.download'] }));
  assert.deepEqual(log.map((e) => e.data.auto), [false, true]);
  keeper.dispose();
});

test('a pack an older annai stopped at its size limit (full: true) is missing what it lacks: "Download the rest", and on Wi-Fi it comes by itself', async () => {
  const t = await packTrip();
  const agent = fakeAgent(t.trip);
  const net = services();
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent, locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 30, gapMs: 0 });
  try {
    const m = await keeper.download(t.trip);
    // As an older annai left it: a part it had no room for, and full.
    await t.ws.delete(t.trip, m.files[0].path, { author: 'system' });
    await t.ws.write(t.trip, '/offline/pack.json', JSON.stringify({ ...(await t.ws.readJSON(t.trip, '/offline/pack.json')), files: m.files.slice(1), full: true }), { author: 'system' });
    const s = await keeper.status(t.trip);
    assert.equal(s.why, 'missing');
    assert.match(String(packWords(s, 'wifi').button), /^Download the rest \(about /);
    assert.ok(packWords(s, 'wifi').lines.every((l) => !/limit|longer than a pack/.test(l)), 'no limit, and nothing left out');
    keeper.poke();
    await until(async () => (await keeper.status(t.trip)).why === null);
    assert.ok(!('full' in /** @type {any} */ (await t.ws.readJSON(t.trip, '/offline/pack.json'))));
  } finally {
    keeper.dispose();
  }
});

test("a pack the release before wrote with Japanese listed (its Wikipedia lists in both editions, no second stage, its guides English's only, no voyage) is missing its Japanese guides and second stages alone: \"Download the rest\", about them, and nothing else is asked", async () => {
  const t = await packTrip();
  const agent = fakeAgent(t.trip);
  const net = services();
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent, locale: 'en-US', version: '1', connection: () => 'cellular', fetch: net.fetch, quietMs: 10, pokeMs: 5, gapMs: 0 });
  try {
    await updateAppSettings(t.ws, { languages: { spoken: ['ja'], answer: 'follow' } });
    await keeper.download(t.trip);
    // As the release before wrote it: no voyage, no also, no Japanese guide's file, and no second stage.
    const m = /** @type {any} */ (await t.ws.readJSON(t.trip, '/offline/pack.json'));
    const ja = m.guides.flatMap((/** @type {any} */ g) => g.also.map((/** @type {any} */ a) => guideFile(g.title, a.edition).path));
    const stages = m.files.filter((/** @type {any} */ f) => f.kind === 'wikipedia-editions').map((/** @type {any} */ f) => f.path);
    assert.ok(ja.length > 0);
    assert.equal(stages.length, 2);
    for (const path of [...ja, ...stages]) await t.ws.delete(t.trip, path, { author: 'system' });
    await t.ws.write(t.trip, '/offline/pack.json', JSON.stringify({ ...m, voyage: undefined, files: m.files.filter((/** @type {any} */ f) => !ja.includes(f.path) && !stages.includes(f.path)), guides: m.guides.map((/** @type {any} */ g) => ({ title: g.title, asked: g.asked, path: g.path })) }), { author: 'system' });
    const s = await keeper.status(t.trip);
    assert.equal(s.why, 'missing');
    assert.equal(s.estimate, m.guides.length * SIZES.guideEdition + 2 * SIZES.wikiMore, 'its guides in Japanese, and its two parts\' second stages, nothing more');
    const asked = net.asked.length;
    await keeper.download(t.trip);
    const since = net.asked.slice(asked);
    assert.deepEqual(since.filter((a) => a.url.includes('wikipedia.org') || a.url.includes('overpass') || (a.url.includes('en.wikivoyage') && new URL(a.url).searchParams.get('prop') === 'extracts')), []);
    assert.equal(since.filter((a) => a.url.includes('wikidata.org')).length, 2, "each part's second stage");
    assert.deepEqual(since.filter((a) => a.url.includes('ja.wikivoyage.org') && new URL(a.url).searchParams.get('prop') === 'extracts').map((a) => new URL(a.url).searchParams.get('titles')), ['カンブリア']);
    assert.equal((await keeper.status(t.trip)).why, null);
  } finally {
    keeper.dispose();
  }
});

test("a pack from before the guides only an edition has, with Japanese listed (voyage names Japanese, no editionOnly): status says missing and by itself (byItself; with a failure annai can't use standing, it waits for Try again), and a download then brings the Japanese guides alone, English's guides and their parts not asked again", async () => {
  // The run by itself for a language newly lacking is the test "a change of languages is noticed" below; for the guide editions moved or taken off, the tests "a reorder of the guide editions" and "Japanese taken off" below: this one reads status, then downloads by hand.
  const t = await packTrip();
  await t.ws.patch(t.trip, '/trip.json', { places: ['中津市'] }, { author: 'user' });
  // Japanese Wikivoyage has a page for 中津市 with no English twin (real, 2026-12-15); the kit's Wikivoyage has the rest.
  const voyage = (/** @type {string} */ url) => {
    const u = new URL(url);
    const titles = (u.searchParams.get('titles') ?? '').split('|');
    if (u.hostname !== 'ja.wikivoyage.org' || !titles.includes('中津市')) return kitGuides(url);
    if (u.searchParams.get('prop')?.startsWith('pageprops')) return { batchcomplete: true, query: { pages: titles.map((title) => (title === '中津市' ? { title } : { title, missing: true })) } };
    if (u.searchParams.get('prop') === 'langlinks') return { batchcomplete: true, query: { pages: titles.map((title) => ({ title })) } };
    return { query: { pages: [{ title: '中津市', extract: '中津市は大分県北部の市。' }] } };
  };
  const net = services({ wikivoyage: voyage });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'cellular', fetch: net.fetch, quietMs: 10, pokeMs: 5, gapMs: 0 });
  try {
    await updateAppSettings(t.ws, { languages: { spoken: ['ja'], answer: 'follow' } });
    const m = await keeper.download(t.trip);
    assert.deepEqual(m.guides.map((g) => [g.edition ?? 'en', g.title]), [['en', 'Cambria (California)'], ['en', 'Big Sur'], ['ja', '中津市']]);
    assert.equal((await keeper.status(t.trip)).why, null);
    // As the release before wrote it: English's guides and their Japanese parts, voyage with Japanese, and no editionOnly (nor its file).
    const stored = /** @type {any} */ (await t.ws.readJSON(t.trip, MANIFEST));
    const own = guideFile('ja:中津市', 'ja').path;
    await t.ws.delete(t.trip, own, { author: 'system' });
    const before = { ...stored, editionOnly: undefined, files: stored.files.filter((/** @type {any} */ f) => f.path !== own) };
    await t.ws.write(t.trip, MANIFEST, JSON.stringify(before), { author: 'system' });
    const s = await keeper.status(t.trip);
    assert.deepEqual(s.manifest?.voyage, ['en'], 'read as English alone: it kept nothing Japanese had alone');
    assert.deepEqual([s.why, s.byItself], ['missing', true], 'on a connection annai\'s own downloads take, it comes by itself');
    assert.match(String(packWords(s, 'wifi').button), /^Download the rest \(about /);
    // A failure annai can't use standing (a guide with no text): it waits for Try again, as such packs do.
    const said = { code: 'no-text', where: 'Wikivoyage', title: 'Big Sur' };
    await t.ws.write(t.trip, MANIFEST, JSON.stringify({ ...before, failed: [{ label: 'Wikivoyage: Big Sur', why: 'Wikivoyage sent no text for Big Sur.', part: { source: 'wikivoyage', title: 'Big Sur' }, said }] }), { author: 'system' });
    assert.deepEqual(await keeper.status(t.trip).then((x) => [x.why, x.byItself]), ['missing', false]);
    await t.ws.write(t.trip, MANIFEST, JSON.stringify(before), { author: 'system' });
    const asked = net.asked.length;
    await keeper.download(t.trip);
    const since = net.asked.slice(asked);
    assert.deepEqual(since.filter((a) => a.url.includes('wikipedia.org') || a.url.includes('overpass') || new URL(a.url).searchParams.get('prop') === 'extracts' && !a.url.includes('ja.wikivoyage.org')), [], "English's guides and every part are fresh");
    assert.deepEqual(since.filter((a) => a.url.includes('ja.wikivoyage.org') && new URL(a.url).searchParams.get('prop') === 'extracts').map((a) => new URL(a.url).searchParams.get('titles')), ['中津市'], 'its Japanese part of Cambria is fresh too');
    const after = await keeper.status(t.trip);
    assert.equal(after.why, null);
    assert.deepEqual(after.manifest?.voyage, ['en', 'ja']);
  } finally {
    keeper.dispose();
  }
});

test("a pack without its second stages (an older annai's, or its download over this one's) reads as missing, and on Wi-Fi annai brings them by itself, asking nothing else", async () => {
  const t = await packTrip({ '/plan/yufuin.json': yufuinStop('Yufuin Station', YUFUIN, 1) });
  const net = services({ overpass: () => ({ elements: [] }), wikipedia: yufuinWikipedia, wikidata: wikidataOf() });
  let connection = 'cellular';
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => connection, fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 30, gapMs: 0 });
  try {
    await updateAppSettings(t.ws, { languages: { spoken: ['ja'], answer: 'follow' } });
    await keeper.download(t.trip);
    const m = /** @type {any} */ (await t.ws.readJSON(t.trip, MANIFEST));
    const stage = m.files.find((/** @type {any} */ f) => f.kind === 'wikipedia-editions');
    assert.ok(stage);
    // An older annai's download over it: it doesn't know the kind, so its manifest drops the entry and its download the file.
    await t.ws.delete(t.trip, stage.path, { author: 'system' });
    await t.ws.write(t.trip, MANIFEST, JSON.stringify({ ...m, files: m.files.filter((/** @type {any} */ f) => f !== stage && f.path !== stage.path) }), { author: 'system' });
    const s = await keeper.status(t.trip);
    // About its second stage (and, as for any pack with no guide yet, the guide it would likely get).
    assert.deepEqual([s.why, s.byItself, s.estimate], ['missing', true, SIZES.wikiMore + SIZES.guide + SIZES.guideEdition]);
    assert.match(String(packWords(s, 'wifi').button), /^Download the rest \(about /);
    const asked = net.asked.length;
    connection = 'wifi';
    keeper.poke();
    await until(async () => (await keeper.status(t.trip)).why === null);
    const since = net.asked.slice(asked).filter((a) => !a.url.includes('wikivoyage'));
    assert.deepEqual(since.map((a) => [new URL(a.url).hostname, new URL(a.url).searchParams.has('titles')]), [['www.wikidata.org', false], ['ja.wikipedia.org', true], ['en.wikipedia.org', true]]);
    assert.ok((await t.ws.list(t.trip, '/offline/')).some((f) => f.path === stage.path));
  } finally {
    keeper.dispose();
  }
});

test("a language added: the pack's guides are missing in its edition (\"Download the rest\", about its guides and summaries there); on Wi-Fi they come by themselves, English's guides not again; a language taken off decides the guides again by itself too, and its files go", async () => {
  const t = await packTrip();
  const agent = fakeAgent(t.trip);
  const net = services();
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent, locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 30, gapMs: 0 });
  try {
    await keeper.download(t.trip);
    assert.equal((await keeper.status(t.trip)).why, null);
    // Chinese and Korean added: two Wikipedia parts in each edition, each part's second stage in the three editions, and the pack's two guides in
    // Chinese Wikivoyage; Korean has no Wikivoyage.
    await updateAppSettings(t.ws, { languages: { spoken: ['en', 'zh', 'ko'], answer: 'follow' } });
    const s = await keeper.status(t.trip);
    assert.equal(s.why, 'missing');
    assert.equal(s.estimate, 4 * SIZES.wikiEdition + 2 * 2 * SIZES.wikiMore + 2 * SIZES.guideEdition);
    assert.match(String(packWords(s, 'wifi').button), /^Download the rest \(about /);
    const asked = net.asked.length;
    await until(async () => (await keeper.status(t.trip)).why === null);
    const since = net.asked.slice(asked);
    assert.deepEqual(since.filter((a) => a.url.includes('en.wikivoyage.org') && new URL(a.url).searchParams.get('prop') === 'extracts'), [], "English's guides are not downloaded again");
    assert.deepEqual(since.filter((a) => a.url.includes('zh.wikivoyage.org') && new URL(a.url).searchParams.get('prop') === 'extracts').map((a) => new URL(a.url).searchParams.get('titles')), ['大蘇爾']);
    assert.ok(since.every((a) => !a.url.includes('ko.wikivoyage') && new URL(a.url).searchParams.get('lllang') !== 'ko'), 'nothing asked of a Wikivoyage there is none of');
    assert.deepEqual((await keeper.status(t.trip)).manifest?.voyage, ['en', 'zh']);
    // Chinese and Korean taken off: the editions the guides were decided by changed (Korean has no Wikivoyage, so it counts for nothing), so they are
    // decided again, by itself on Wi-Fi; English's guides, fresh, are not downloaded again, and Chinese's files, Wikipedia's lists too, go.
    const zhFiles = async () => (await t.ws.list(t.trip, '/offline/')).filter((f) => f.path.includes('.zh.')).length;
    assert.ok(await zhFiles() > 0);
    const now = net.asked.length;
    await updateAppSettings(t.ws, { languages: { spoken: ['en'], answer: 'follow' } });
    const off = await keeper.status(t.trip);
    assert.deepEqual([off.why, off.byItself], ['missing', true]);
    await until(async () => (await keeper.status(t.trip)).why === null);
    assert.deepEqual((await keeper.status(t.trip)).manifest?.voyage, ['en']);
    assert.equal(await zhFiles(), 0, "the space comes back: no Chinese file stays, Wikipedia's lists and second stages included");
    const taken = net.asked.slice(now);
    assert.deepEqual(taken.filter((a) => new URL(a.url).hostname !== 'en.wikivoyage.org' || new URL(a.url).searchParams.get('prop') === 'extracts'), [], "English's guides are fresh, and only English Wikivoyage is asked, for names");
    // It ran once: nothing loops.
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(net.asked.length, now + taken.length);
  } finally {
    keeper.dispose();
  }
});

/**
 * The real shape of 東北 (checked 2026-12-15, the texts made up): English Wikivoyage has no page by the name. Japanese's 東北 redirects to 東北地方,
 * whose English link is Tohoku (in Japan), and Chinese's 東北 to 中国东北, whose English link is Northeast China; English's two pages link back to those
 * titles. The first edition in the reading order with a page decides the place. (The live pages also link Tohoku to zh 东北地方 (日本) and Northeast
 * China to ja 中国東北部; the fixture leaves those two links out.)
 */
const TOHOKU = {
  en: { Tohoku: { links: { ja: '東北地方' }, text: 'Tohoku is the northeast of Honshu, in Japan.' }, 'Northeast China': { links: { zh: '中国东北' }, text: 'Northeast China is a region of China.' } },
  ja: { 東北: { to: '東北地方' }, 東北地方: { en: 'Tohoku', text: '東北は本州の北東部。' } },
  zh: { 東北: { to: '中国东北' }, 中国东北: { en: 'Northeast China', text: '東北是中國的東北地區。' } },
};

/**
 * A trip naming 東北 and nothing else (no stops, so no Wikipedia part: with stops, a language taken off also renames the second stages' files, and the
 * pack is missing for that alone, whatever the keeper does about the guides), a keeper on a connection annai's own downloads don't take (mobile data), and
 * the guides the manifest holds, by title and the editions they are in.
 */
async function tohokuKit() {
  const t = await packTrip({});
  await t.ws.patch(t.trip, '/trip.json', { places: ['東北'] }, { author: 'user' });
  const net = services({ wikivoyage: voyageWorld(TOHOKU) });
  let connection = 'cellular';
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => connection, fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 30, gapMs: 0 });
  const guides = async () => (await keeper.status(t.trip)).manifest?.guides.map((g) => [g.title, g.also.map((a) => `${a.edition} ${a.title}`)]);
  return { ...t, net, keeper, guides, wifi: () => { connection = 'wifi'; keeper.poke(); } };
}

test("a reorder of the guide editions since the download decides the guides again (東北: English has no page, Japanese's is Tohoku in Japan, Chinese's is Northeast China): missing, and by itself, the next download answers by the new order; English moving asks for nothing", async () => {
  const { keeper, ws, trip, store, net, guides, wifi } = await tohokuKit();
  try {
    await updateAppSettings(ws, { languages: { spoken: ['ja', 'zh'], answer: 'follow' } });
    const m = await keeper.download(trip);
    assert.deepEqual(m.voyage, ['en', 'ja', 'zh']);
    assert.deepEqual(await guides(), [['Tohoku', ['ja 東北地方']]], 'Japanese first: Japan');
    assert.equal((await keeper.status(trip)).why, null);
    // Chinese moved before Japanese: the same editions, asked in another order, so the pack's answer for the name is another place's.
    await updateAppSettings(ws, { languages: { spoken: ['zh', 'ja'], answer: 'follow' } });
    const s = await keeper.status(trip);
    assert.deepEqual([s.why, s.byItself], ['missing', true], 'on a connection annai\'s own downloads take, it comes by itself');
    wifi();
    await until(async () => (await keeper.status(trip)).why === null);
    assert.deepEqual(await guides(), [['Northeast China', ['zh 中国东北']]], 'Chinese first: China');
    assert.deepEqual((await keeper.status(trip)).manifest?.voyage, ['en', 'zh', 'ja']);
    const log = await store.tx(['events'], 'readonly', (x) => x.listEvents(trip, { types: ['pack.download'] }));
    assert.deepEqual(log.map((e) => e.data.auto), [false, true]);
    // English before them: English is asked first whatever the order, so the order of the others is as the pack asked it.
    const asked = net.asked.length;
    await updateAppSettings(ws, { languages: { spoken: ['en', 'zh', 'ja'], answer: 'follow' } });
    assert.equal((await keeper.status(trip)).why, null);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(net.asked.length, asked);
  } finally {
    keeper.dispose();
  }
});

test("Japanese taken off since the download (東北: Japanese's Tohoku held, Chinese's is Northeast China): the guides are decided again, by itself on Wi-Fi, and Japanese's files go", async () => {
  const { keeper, ws, trip, net, guides, wifi } = await tohokuKit();
  try {
    await updateAppSettings(ws, { languages: { spoken: ['ja', 'zh'], answer: 'follow' } });
    await keeper.download(trip);
    assert.deepEqual(await guides(), [['Tohoku', ['ja 東北地方']]], 'Japanese first: Japan');
    const jaFiles = async () => (await ws.list(trip, '/offline/')).filter((f) => f.path.includes('.ja.')).length;
    assert.ok(await jaFiles() > 0);
    await updateAppSettings(ws, { languages: { spoken: ['zh'], answer: 'follow' } });
    const s = await keeper.status(trip);
    assert.deepEqual([s.why, s.byItself], ['missing', true], 'on a connection annai\'s own downloads take, it comes by itself');
    wifi();
    await until(async () => (await keeper.status(trip)).why === null);
    assert.deepEqual(await guides(), [['Northeast China', ['zh 中国东北']]], 'Chinese: China');
    assert.deepEqual((await keeper.status(trip)).manifest?.voyage, ['en', 'zh']);
    assert.equal(await jaFiles(), 0, 'the space comes back: no Japanese file stays');
    // It ran once: nothing loops.
    const asked = net.asked.length;
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(net.asked.length, asked);
  } finally {
    keeper.dispose();
  }
});

test('stop() can be awaited: once it settles, the download has ended and what came is written down', async () => {
  const t = await packTrip();
  let waiting = false;
  const net = services({ overpass: async (url, init) => {
    waiting = true;
    // Overpass takes its time; the stop cuts the wait short.
    await new Promise((r) => { init.signal.addEventListener('abort', r, { once: true }); });
    throw new DOMException('Stopped.', 'AbortError');
  } });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, gapMs: 0 });
  const running = keeper.download(t.trip);
  await until(() => waiting);
  await keeper.stop();
  assert.equal(keeper.running, null);
  assert.equal((await keeper.status(t.trip)).manifest?.stopped, true);
  assert.equal((await running).stopped, true);
  await keeper.stop(); // nothing running: settles at once
  keeper.dispose();
});

test('a pack is old once its oldest part is a month old, however recent its last update', async () => {
  let now = Date.now();
  const { keeper, trip, ws } = await kit({ now: () => now });
  await keeper.download(trip);
  now += 20 * 86_400_000;
  // Twenty days later the plan changes near Nepenthe: only the parts there are downloaded again.
  await ws.write(trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.2 } }, { author: 'user' });
  await keeper.download(trip);
  assert.equal((await keeper.status(trip)).why, null);
  now += 11 * 86_400_000; // the parts around Bixby are now 31 days old
  assert.equal((await keeper.status(trip)).why, 'old');
  keeper.dispose();
});

test('a plan change while an update annai began by itself runs: once it ends, the pack is brought up to date again, without waiting an hour (fix pass L2)', async () => {
  const t = await packTrip();
  const agent = fakeAgent(t.trip);
  /** @type {(v?: unknown) => void} */
  let open = () => {};
  const gate = new Promise((r) => { open = r; });
  let gateOn = false;
  let waiting = false;
  const net = services({ overpass: async () => {
    if (gateOn && !waiting) {
      waiting = true;
      await gate;
    }
    return { elements: [] };
  } });
  let now = Date.now();
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent, locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, gapMs: 0, now: () => now });
  await keeper.download(t.trip); // the first, by hand
  now += 2 * 3_600_000;
  gateOn = true;
  await t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.2 } }, { author: 'user' });
  await until(() => waiting); // annai's own update runs, waiting on Overpass
  // The plan changes again in the middle of it.
  await t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.21 } }, { author: 'user' });
  await new Promise((r) => setTimeout(r, 40));
  open();
  await until(async () => (await keeper.status(t.trip)).why === null, 3000);
  const log = await t.store.tx(['events'], 'readonly', (x) => x.listEvents(t.trip, { types: ['pack.download'] }));
  assert.deepEqual(log.map((e) => e.data.auto), [false, true, true]);
  keeper.dispose();
});

test("a change of languages is noticed: on Wi-Fi the new edition's files come by themselves, Japanese moved before English brings nothing, and live mode's names follow the order and the files", async () => {
  const t = await packTrip({ '/plan/yufuin.json': yufuinStop('Yufuin Station', INLAND, 1) });
  const agent = fakeAgent(t.trip);
  const net = services({ overpass: () => ({ elements: [] }), wikipedia: (url) => inlandAnswer(url) });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent, locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 30, gapMs: 0 });
  try {
    await keeper.download(t.trip); // by hand: the hour is 30 ms here
    const station = { lat: 33.2626, lng: INLAND.lng - 0.0002 };
    // 湯布院町 is a Japanese article alone: English Wikipedia names another place at its point.
    const town = { lat: 33.26442, lng: INLAND.lng + 0.00028 };
    await until(() => keeper.name(station)?.name === 'Yufuin Station');
    assert.equal(keeper.name(town)?.name, 'Yufuin Onsen');
    assert.equal((await keeper.status(t.trip)).why, null);
    const hosts = () => net.asked.filter((a) => a.url.includes('wikipedia.org')).map((a) => new URL(a.url).hostname);
    assert.deepEqual(hosts(), ['en.wikipedia.org']);
    // Japanese added, after English: its files are missing, about one other edition's part, and annai brings them by itself.
    await updateAppSettings(t.ws, { languages: { spoken: ['en', 'ja'], answer: 'follow' } });
    const s = await keeper.status(t.trip);
    assert.equal(s.why, 'missing');
    assert.equal(s.estimate, SIZES.wikiEdition + SIZES.wikiMore + SIZES.guide + SIZES.guideEdition); // its second stage, and a guide, in English and Japanese, as the pack has none yet
    await until(async () => hosts().length === 2 && (await keeper.status(t.trip)).why === null);
    assert.deepEqual(hosts(), ['en.wikipedia.org', 'ja.wikipedia.org']);
    // The names read the new files (the pack is read again), English first all the same where English has an article.
    await until(() => keeper.name(town)?.name === '湯布院町');
    assert.equal(keeper.name(station)?.name, 'Yufuin Station', 'English first');
    // Japanese moved first: nothing to download, and the names are Japanese Wikipedia's.
    const asked = net.asked.length;
    await updateAppSettings(t.ws, { languages: { spoken: ['ja', 'en'], answer: 'follow' } });
    await until(() => keeper.name(station)?.name === '由布院駅');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(net.asked.length, asked);
  } finally {
    keeper.dispose();
  }
});

test("a pack from before editions, with Japanese listed: its English parts count as missing too, and come again with their ids; English alone, nothing", async () => {
  const t = await packTrip();
  const before = /** @type {Record<string, string>} */ (JSON.parse(await readFile(new URL('../fixtures/places/pack-before-editions.json', import.meta.url), 'utf8')));
  for (const [path, text] of Object.entries(before)) await t.ws.write(t.trip, path, text, { author: 'system' });
  const net = services({ overpass: () => ({ elements: [] }) });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'cellular', fetch: net.fetch, gapMs: 0, now: () => Date.parse('2026-11-19T09:00:00Z') });
  try {
    assert.equal((await keeper.status(t.trip)).why, null, 'English alone: as it was');
    await updateAppSettings(t.ws, { languages: { spoken: ['ja', 'en'], answer: 'follow' } });
    const s = await keeper.status(t.trip);
    assert.equal(s.why, 'missing');
    assert.equal(s.estimate, 2 * SIZES.wikipedia + 2 * SIZES.wikiEdition + 2 * SIZES.wikiMore + 2 * SIZES.guideEdition); // two parts, each in English again, in Japanese and its second stage, and its two guides in Japanese
    await keeper.download(t.trip);
    assert.deepEqual(net.asked.filter((a) => a.url.includes('wikipedia.org')).map((a) => new URL(a.url).hostname).sort(), ['en.wikipedia.org', 'en.wikipedia.org', 'ja.wikipedia.org', 'ja.wikipedia.org']);
    assert.equal((await keeper.status(t.trip)).why, null, 'every part has its edition now');
  } finally {
    keeper.dispose();
  }
});

test("a download cut off before its end: the pack is said to lack something, the files it left are not asked again, and then the keeper is content", async () => {
  const t = await packTrip({ '/plan/yufuin.json': yufuinStop('Yufuin Station', YUFUIN, 1) });
  const net = services({ overpass: () => ({ elements: [] }), wikipedia: (url) => yufuinAnswer(url) });
  const keeper = (/** @type {string} */ locale) => new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale, version: '1', connection: () => 'cellular', fetch: net.fetch, gapMs: 0 });
  const english = keeper('en-US');
  const japanese = keeper('ja-JP');
  try {
    const { at } = await english.download(t.trip);
    assert.equal((await japanese.status(t.trip)).why, 'missing', 'Japanese is listed, its files are not there');
    // The page is closed after the files are written and before the manifest is.
    const anyWs = /** @type {any} */ (t.ws);
    const writeMany = anyWs.writeMany;
    anyWs.writeMany = async () => { throw new Error('the page closed'); };
    await assert.rejects(japanese.download(t.trip), /the page closed/);
    anyWs.writeMany = writeMany;
    const cut = await japanese.status(t.trip);
    assert.deepEqual([cut.why, cut.byItself, cut.manifest?.stopped, cut.manifest?.at], ['missing', true, false, at], 'every list the pack wants is there (a place reads its own Japanese), only Japanese guides to come: it is the pack it was');
    const asked = net.asked.length;
    await japanese.download(t.trip);
    // Wikipedia was asked twice in all, English's part by the English keeper and Japanese's by the Japanese download that stopped; this one asked it nothing.
    assert.equal(net.asked.filter((a) => a.url.includes('wikipedia.org')).length, 2);
    assert.deepEqual(net.asked.slice(asked).filter((a) => !a.url.includes('wikivoyage')), []);
    assert.equal((await japanese.status(t.trip)).why, null);
  } finally {
    english.dispose();
    japanese.dispose();
  }
});

/** A keeper on Wi-Fi with a short "hour", over a trip with the two Big Sur stops, and the plan change that makes an update due. @param {Parameters<typeof services>[0]} [o] @param {number} [autoMs] the hour, in ms */
async function hourly(o = {}, autoMs = 400) {
  const t = await packTrip();
  const net = services({ overpass: () => ({ elements: [] }), ...o });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs, gapMs: 0 });
  const move = (/** @type {number} */ lat) => t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat } }, { author: 'user' });
  const autoRuns = async () => (await t.store.tx(['events'], 'readonly', (x) => x.listEvents(t.trip, { types: ['pack.download'] }))).filter((e) => e.data.auto);
  const { began, ended } = watching(keeper);
  return { ...t, net, keeper, move, autoRuns, began, ended };
}

/** When each of a keeper's downloads began and ended (the hour is counted from a run's end). @param {PackKeeper} keeper */
function watching(keeper) {
  /** @type {number[]} */
  const began = [];
  /** @type {number[]} */
  const ended = [];
  let on = false;
  keeper.onChange(() => {
    if (keeper.running && !on) began.push(Date.now());
    if (!keeper.running && on) ended.push(Date.now());
    on = keeper.running !== null;
  });
  return { began, ended };
}

test("a change right after an update annai began by itself is not held for the hour: annai brings the pack up to date by itself once the plan is quiet", async () => {
  const { keeper, trip, move, autoRuns, began } = await hourly({}, 1000);
  try {
    await keeper.download(trip); // by hand
    await move(36.2);
    await until(async () => (await autoRuns()).length === 1);
    const at = Date.now();
    await move(36.19); // inside the hour
    await until(async () => (await autoRuns()).length === 2 && (await keeper.status(trip)).why === null, 3000);
    assert.equal(began.length, 3, 'by hand, and twice by itself');
    assert.ok(began[2] - at < 500, `the second run began ${began[2] - at} ms after the change: the quiet (10 ms here), not the hour (1000)`);
  } finally {
    keeper.dispose();
  }
});

test("an update annai began by itself that failed in part is tried again by itself, once an hour at most, with nothing else to wake it", async () => {
  let down = false;
  const { keeper, trip, net, move, autoRuns, began, ended } = await hourly({ overpass: () => (down ? new Response('', { status: 503 }) : { elements: [] }) });
  try {
    await keeper.download(trip);
    down = true;
    await move(36.2);
    await until(async () => ((await keeper.status(trip)).manifest?.failed.length ?? 0) > 0);
    down = false;
    const asked = net.asked.length;
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(net.asked.length, asked, 'not before the hour is out');
    await until(async () => (await keeper.status(trip)).why === null, 3000);
    assert.equal((await autoRuns()).length, 2);
    assert.ok(began[2] - ended[1] >= 380, `the retry began an hour (400 ms here) after the failed run's end: ${began[2] - ended[1]}`);
    // It worked: nothing more is tried.
    const done = net.asked.length;
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(net.asked.length, done);
  } finally {
    keeper.dispose();
  }
});

test("a plan change while an update annai began by itself runs, and that fails in part, is looked at at once: the failure's hour doesn't put it off", async () => {
  const t = await packTrip();
  /** @type {(v?: unknown) => void} */
  let open = () => {};
  const gate = new Promise((r) => { open = r; });
  let gateOn = false;
  let waiting = false;
  let refuse = 0;
  const net = services({ overpass: async () => {
    if (gateOn && !waiting) {
      waiting = true;
      await gate;
      refuse = 3; // every server, for the first part
    }
    return refuse-- > 0 ? new Response('', { status: 503 }) : { elements: [] };
  } });
  let now = Date.now();
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, gapMs: 0, now: () => now });
  try {
    await keeper.download(t.trip); // by hand
    now += 2 * 3_600_000;
    gateOn = true;
    await t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.2 } }, { author: 'user' });
    await until(() => waiting);
    await t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.21 } }, { author: 'user' });
    await new Promise((r) => setTimeout(r, 40));
    open();
    // The run ends with a part failed, and the change made during it is looked at within the poke (5 ms here), not at the hour's end (the clock doesn't move).
    await until(async () => (await keeper.status(t.trip)).why === null, 3000);
    const log = await t.store.tx(['events'], 'readonly', (x) => x.listEvents(t.trip, { types: ['pack.download'] }));
    assert.deepEqual(log.map((e) => [e.data.auto, e.data.failed > 0]), [[false, false], [true, true], [true, false]]);
  } finally {
    keeper.dispose();
  }
});

test("the plan is looked at once it has been quiet for the quiet time: changes that keep coming keep the update off until they stop", async () => {
  const t = await packTrip();
  const net = services({ overpass: () => ({ elements: [] }) });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 150, pokeMs: 5, autoMs: 30, gapMs: 0 });
  /** @type {number[]} */
  const began = [];
  let on = false;
  keeper.onChange(() => {
    if (keeper.running && !on) began.push(Date.now());
    on = keeper.running !== null;
  });
  try {
    await keeper.download(t.trip);
    let last = 0;
    for (let k = 0; k < 4; k++) {
      await t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.2 + k / 100 } }, { author: 'user' });
      last = Date.now();
      await new Promise((r) => setTimeout(r, 60));
    }
    await until(() => began.length === 2, 3000);
    assert.ok(began[1] - last >= 140, `the update began ${began[1] - last} ms after the last change, not 150 after the first`);
    await until(async () => (await keeper.status(t.trip)).why === null, 3000);
  } finally {
    keeper.dispose();
  }
});

test("a settings write looks at the pack only when the languages' editions changed: a switch, or the same languages again, changes nothing here", async () => {
  const t = await packTrip();
  const net = services({ overpass: () => ({ elements: [] }) });
  /** @type {string} */
  let connection = 'cellular';
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => connection, fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 30, gapMs: 0 });
  try {
    await keeper.download(t.trip);
    // The plan changes on mobile data: an update is due, and waits for Wi-Fi (nothing pokes the keeper when the phone joins it, here).
    await t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.2 } }, { author: 'user' });
    await new Promise((r) => setTimeout(r, 60));
    connection = 'wifi';
    const asked = net.asked.length;
    await updateAppSettings(t.ws, { places: { vkOverpass: true } });
    await updateAppSettings(t.ws, { languages: { spoken: ['en'], answer: 'follow' } }); // the same editions: English
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(net.asked.length, asked, 'nothing asked for a setting that is not a language');
    await updateAppSettings(t.ws, { languages: { spoken: ['en', 'ja'], answer: 'follow' } });
    await until(async () => net.asked.length > asked && (await keeper.status(t.trip)).why === null, 3000);
  } finally {
    keeper.dispose();
  }
});

test("a plan change after annai's own update, then a language added: each comes by itself once the plan is quiet, not an hour on; then nothing more is asked (shape 4)", async () => {
  const { keeper, trip, ws, net, move, autoRuns, began } = await hourly({}, 1000);
  try {
    await keeper.download(trip);
    let at = Date.now();
    await move(36.2);
    await until(async () => (await autoRuns()).length === 1 && (await keeper.status(trip)).why === null);
    assert.ok(began[1] - at < 500, `the plan change's run began ${began[1] - at} ms after it`);
    const asked = net.asked.length;
    at = Date.now();
    await updateAppSettings(ws, { languages: { spoken: ['en', 'ja'], answer: 'follow' } });
    await until(async () => (await autoRuns()).length === 2 && (await keeper.status(trip)).why === null, 3000);
    assert.ok(began[2] - at < 500, `the language's run began ${began[2] - at} ms after it: the quiet (10 ms here), not the hour (1000)`);
    assert.ok(net.asked.slice(asked).some((a) => a.url.includes('ja.wikipedia.org')));
    const done = net.asked.length;
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(net.asked.length, done, 'nothing more is asked');
    assert.equal(began.length, 3);
  } finally {
    keeper.dispose();
  }
});

/**
 * A keeper whose connection the test sets, over the two Big Sur stops, with Overpass held at its next request when armed: that request ends
 * only with the run's own signal (as a real fetch's does), or when the test lets it go.
 */
async function leaving(autoMs = 30) {
  const t = await packTrip();
  let connection = 'wifi';
  let armed = false;
  let waiting = false;
  /** @type {boolean | undefined} */
  let cutShort;
  /** @type {() => void} */
  let release = () => {};
  const letGo = new Promise((r) => { release = () => r(undefined); });
  const net = services({ overpass: async (url, init) => {
    if (!armed) return { elements: [] };
    armed = false;
    waiting = true;
    await Promise.race([letGo, new Promise((r) => init.signal.addEventListener('abort', r, { once: true }))]);
    cutShort = init.signal.aborted;
    if (cutShort) throw new DOMException('Stopped.', 'AbortError');
    return { elements: [] };
  } });
  const agent = fakeAgent(t.trip);
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent, locale: 'en-US', version: '1', connection: () => connection, fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs, gapMs: 0 });
  const move = (/** @type {number} */ lat) => t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat } }, { author: 'user' });
  const log = async () => (await t.store.tx(['events'], 'readonly', (x) => x.listEvents(t.trip, { types: ['pack.download'] }))).map((e) => e.data);
  return { ...t, agent, net, keeper, move, log, release: () => release(), arm: () => { armed = true; waiting = false; }, waiting: () => waiting, cutShort: () => cutShort, set: (/** @type {string} */ c) => { connection = c; } };
}

test('an update annai began by itself on Wi-Fi stops when the phone leaves Wi-Fi: what came stays, and the next look on Wi-Fi goes on', async () => {
  const k = await leaving();
  const { keeper, trip, net } = k;
  try {
    await keeper.download(trip); // by hand
    k.arm();
    await k.move(36.2);
    await until(() => k.waiting()); // annai's own update runs, waiting on Overpass
    k.set('cellular');
    keeper.poke(); // the connection changed (main.js pokes on it)
    await until(async () => keeper.running === null && (await k.log()).length === 2);
    assert.equal(k.cutShort(), true, 'the request it waited for was cut short by the stop');
    const s = await keeper.status(trip);
    assert.equal(s.manifest?.stopped, true);
    assert.equal(s.why, 'missing');
    assert.ok((s.manifest?.files.length ?? 0) > 0, 'what came stays');
    const asked = net.asked.length;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(net.asked.length, asked, 'nothing more over mobile data, though the hour is out');
    // Back on Wi-Fi: the next look goes on, and finishes the pack.
    k.set('wifi');
    keeper.poke();
    await until(async () => (await keeper.status(trip)).why === null, 3000);
    assert.deepEqual((await k.log()).map((d) => d.auto), [false, true, true]);
  } finally {
    keeper.dispose();
  }
});

test('a download the traveller started goes on when the phone leaves Wi-Fi: the stop is for what annai began by itself', async () => {
  const k = await leaving();
  const { keeper, trip } = k;
  try {
    k.arm();
    const running = keeper.download(trip); // by hand
    await until(() => k.waiting());
    k.set('cellular');
    keeper.poke();
    await new Promise((r) => setTimeout(r, 60));
    assert.notEqual(keeper.running, null, 'still running');
    k.release();
    const m = await running;
    assert.equal(k.cutShort(), false);
    assert.equal(m.stopped, false);
  } finally {
    keeper.dispose();
  }
});

test("an update that failed in part is tried again by itself only where a source is down: an answer annai can't use (Overpass stopping early) waits for the traveller's Try again", async () => {
  let mode = 'fine';
  const { keeper, trip, net, move, autoRuns } = await hourly({ overpass: () => (mode === 'early' ? { elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 61 seconds.' } : { elements: [] }) });
  try {
    await keeper.download(trip);
    mode = 'early';
    await move(36.2);
    await until(async () => (await autoRuns()).length === 1);
    const asked = net.asked.length;
    await new Promise((r) => setTimeout(r, 700)); // the hour here is 400 ms
    assert.equal((await autoRuns()).length, 1, 'not tried again by itself');
    assert.equal(net.asked.length, asked);
    const s = await keeper.status(trip);
    assert.equal(s.why, 'missing', 'the panel still offers Try again');
    assert.ok((s.manifest?.failed.length ?? 0) > 0);
  } finally {
    keeper.dispose();
  }
});

test("one rule for every look: an update that failed in part on an answer annai can't use is not started again by a poke after the hour either (the app opened, back to the tab); the traveller's Try again does it", async () => {
  let mode = 'fine';
  const { keeper, trip, net, move, autoRuns } = await hourly({ overpass: () => (mode === 'early' ? { elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 61 seconds.' } : { elements: [] }) });
  try {
    await keeper.download(trip);
    mode = 'early';
    await move(36.2);
    await until(async () => (await autoRuns()).length === 1);
    await new Promise((r) => setTimeout(r, 450)); // the hour here is 400 ms
    const asked = net.asked.length;
    keeper.poke();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await autoRuns()).length, 1, 'a poke does not ask again');
    assert.equal(net.asked.length, asked);
    // The traveller's Try again does, and it works once Overpass does.
    mode = 'fine';
    await keeper.download(trip);
    assert.equal((await keeper.status(trip)).why, null);
  } finally {
    keeper.dispose();
  }
});

/**
 * A keeper over the two stops (or the plan given) whose clock the test moves, with Overpass saying what `overpass.mode` says ('fine', 'early': stopped
 * early, an answer annai can't use, or 'down': a 503) to the requests `overpass.on` picks (by default every one), Wikipedia what `wiki.mode` says
 * ('fine', or 'error': an error answer) to the requests `wiki.on` picks (by default every one), Wikidata what `wikidata.mode` says to every Wikidata request, and Wikivoyage what `guides.mode` says ('fine', 'no-text': a guide's text comes
 * empty, or 'error': its names lookup answers an error). @param {Record<string, any>} [plan] plan files by path
 */
async function aging(plan) {
  const t = await packTrip(plan);
  const overpass = { mode: 'fine', on: (/** @type {string} */ _q) => true };
  const wiki = { mode: 'fine', on: (/** @type {string} */ _url) => true };
  const wikidata = { mode: 'fine' };
  const guides = { mode: 'fine' };
  const net = services({
    overpass: (/** @type {string} */ _url, /** @type {any} */ init) => {
      const mode = overpass.on(decodeURIComponent(String(init?.body ?? '')).replace(/\+/g, ' ')) ? overpass.mode : 'fine';
      return mode === 'early' ? { elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 61 seconds.' } : mode === 'down' ? new Response('', { status: 503 }) : { elements: [] };
    },
    wikipedia: (url) => (wiki.mode === 'error' && wiki.on(url) ? { error: { code: 'badvalue', info: 'Unrecognized value' } } : kitWikipedia(url)),
    wikidata: (url) => (wikidata.mode === 'error' ? { error: { code: 'badvalue', info: 'Unrecognized value' } } : wikidataOf({})(url)),
    wikivoyage: (url) => {
      const prop = new URL(url).searchParams.get('prop');
      if (guides.mode === 'no-text' && prop === 'extracts') return { query: { pages: [{ title: 'x', extract: '' }] } };
      if (guides.mode === 'error' && prop === 'pageprops') return { error: { code: 'badvalue', info: 'Unrecognized value' } };
      return kitGuides(url);
    },
  });
  const clock = { now: Date.now() };
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 400, gapMs: 0, now: () => clock.now });
  const autoRuns = async () => (await t.store.tx(['events'], 'readonly', (x) => x.listEvents(t.trip, { types: ['pack.download'] }))).filter((e) => e.data.auto);
  return { ...t, net, keeper, overpass, wiki, wikidata, guides, clock, autoRuns };
}

test("a pack that is a month old is brought up to date by itself even where an answer annai can't use is among its failures (a failure leaves 'missing' first, 'old' still counts)", async () => {
  const { keeper, trip, overpass, clock, autoRuns } = await aging();
  try {
    overpass.mode = 'early';
    await keeper.download(trip);
    const s = await keeper.status(trip);
    assert.equal(s.why, 'missing');
    assert.equal(s.byItself, false, 'a failure annai would only meet again waits for Try again');
    clock.now += STALE_MS + 1;
    const old = await keeper.status(trip);
    assert.equal(old.why, 'missing', 'a failure still comes first in the panel');
    assert.equal(old.byItself, true);
    keeper.poke();
    await until(async () => (await autoRuns()).length === 1);
    await until(() => keeper.running === null);
    // That was the one run: the failure stands, and the pack, whose other parts are new, is no longer old.
    assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', false], 'nothing more by itself');
    clock.now += 1000; // the hour (400 ms here) from that run is out
    keeper.poke();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await autoRuns()).length, 1, 'not again at the next hourly look');
  } finally {
    keeper.dispose();
  }
});

// A part that keeps failing with an answer annai can't use, its old copy kept: once that copy is a month old at the run's end its age is not the pack's (it
// would only fail again, and stay as old as it was, and the pack would go on by itself every hour for ever). Each shape of failure is about its part another
// way: a part of the plan by its place and its file, a guide by its title, the guides' lookup by nothing; the age takes none of them.
for (const [name, fail, free] of /** @type {[string, (k: Awaited<ReturnType<typeof aging>>) => void, (k: Awaited<ReturnType<typeof aging>>) => void][]} */ ([
  ["an OpenStreetMap part that stops early (a failure of a plan part)", (k) => { k.overpass.mode = 'early'; }, (k) => { k.overpass.mode = 'fine'; }],
  ["a Wikipedia list that answers an error (a failure of a plan part)", (k) => { k.wiki.mode = 'error'; }, (k) => { k.wiki.mode = 'fine'; }],
  ["a guide that comes with no text (a failure by title)", (k) => { k.guides.mode = 'no-text'; }, (k) => { k.guides.mode = 'fine'; }],
  ["the guides' lookup that answers an error (a failure by nothing: the guides as a whole)", (k) => { k.guides.mode = 'error'; }, (k) => { k.guides.mode = 'fine'; }],
])) {
  test(`a pack a month old whose part keeps failing, its old copy kept, is brought up to date by itself once: the part waits for Try again, not for the hour: ${name}`, async () => {
    const k = await aging();
    const { keeper, trip, clock, net, autoRuns } = k;
    try {
      await keeper.download(trip);
      clock.now += STALE_MS + 1;
      fail(k);
      await keeper.download(trip); // by hand: the part fails, its copy of a month and a day ago stays; the rest is new
      const failed = (await keeper.status(trip)).manifest?.failed.length ?? 0;
      assert.ok(failed > 0, 'the part failed');
      assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', false], "the part's old copy is not the pack's age");
      clock.now += STALE_MS + 1; // a month on, the rest is old
      assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', true], 'the rest is a month old: by itself');
      keeper.poke();
      await until(async () => (await autoRuns()).length === 1);
      await until(() => keeper.running === null);
      const s = await keeper.status(trip);
      assert.equal(s.manifest?.failed.length, failed, 'the part failed again');
      assert.deepEqual([s.why, s.byItself], ['missing', false], 'once: now it waits for Try again');
      assert.ok(!packWords(s, 'wifi').lines.some((l) => /by itself/.test(l)), 'the panel does not say annai keeps it up to date by itself');
      assert.match(String(packWords(s, 'wifi').button), /^Try again/);
      const asked = net.asked.length;
      for (let h = 0; h < 3; h++) {
        clock.now += 3_600_000;
        keeper.poke();
        await new Promise((r) => setTimeout(r, 40));
      }
      assert.equal((await autoRuns()).length, 1, 'no run at the hourly looks');
      assert.equal(net.asked.length, asked, 'nothing asked');
      // Try again does it, and with the source answering, the part's copy is new and the pack is whole.
      free(k);
      await keeper.download(trip);
      assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), [null, false]);
    } finally {
      keeper.dispose();
    }
  });
}

test("a month-old pack with no failure is brought up to date by itself, once", async () => {
  const { keeper, trip, clock, autoRuns } = await aging();
  try {
    await keeper.download(trip);
    clock.now += STALE_MS + 1;
    assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['old', true]);
    keeper.poke();
    await until(async () => (await autoRuns()).length === 1);
    await until(() => keeper.running === null);
    assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), [null, false]);
    clock.now += 3_600_000;
    keeper.poke();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal((await autoRuns()).length, 1);
  } finally {
    keeper.dispose();
  }
});

test("a month-old pack whose part fails because its source is down (a 503) keeps trying, each hour: a source that is down answers again", async () => {
  const { keeper, trip, overpass, clock, autoRuns } = await aging();
  try {
    await keeper.download(trip);
    clock.now += STALE_MS + 1;
    overpass.mode = 'down';
    await keeper.download(trip); // by hand: OpenStreetMap's parts fail, their copies of a month and a day ago stay
    assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', true], 'down: by itself, whatever the age');
    for (let n = 1; n <= 2; n++) {
      clock.now += 1000; // the hour (400 ms here) from the last run is out
      keeper.poke();
      await until(async () => (await autoRuns()).length === n);
      await until(() => keeper.running === null);
      assert.equal((await keeper.status(trip)).byItself, true, `run ${n}: still down`);
    }
  } finally {
    keeper.dispose();
  }
});

const DAY = 86_400_000;
/** The requests that are an OpenStreetMap part's: its query names its points. @param {import('../../src/core/pack/plan.js').OsmPart} p */
const asks = (p) => (/** @type {string} */ q) => q.includes(`around:${p.radius},${p.points.map((x) => x.join(',')).join(',')}`);
/** The plan's OpenStreetMap parts. @param {Awaited<ReturnType<typeof aging>>} k @returns {Promise<import('../../src/core/pack/plan.js').OsmPart[]>} */
const osmParts = async (k) => /** @type {any} */ ((await planFor(k.ws, k.trip)).parts.filter((p) => p.kind === 'osm'));
/** A leg of 120 km: four OpenStreetMap stretches that share one place ("between Bixby Creek Bridge and Cambria"), and a stop at each end. */
const LONG_LEG = { '/plan/bixby.json': STOPS.bixby, '/plan/cambria.json': { ...STOPS.nepenthe, id: 'cambria', place: { name: 'Cambria', lat: 35.5, lng: -121.1 } } };

// A part that keeps failing, its old copy kept, counts toward the pack's age until that copy is a month old at the run's end, and then it doesn't (it would
// hold the pack old for ever); another part that turns a month old after the last run does count, and the pack goes by itself once it is a month old by it.
// The failing part and that one share a place in the first case (two stretches of a leg) and not in the second: the age takes no failure's word for a file.
for (const [name, pick] of /** @type {[string, (stretches: import('../../src/core/pack/plan.js').OsmPart[], stop: import('../../src/core/pack/plan.js').OsmPart) => import('../../src/core/pack/plan.js').OsmPart][]} */ ([
  ['another stretch of the same leg, which has the same place', (stretches) => stretches[1]],
  ['a part at another stop', (_stretches, stop) => stop],
])) {
  test(`a part that keeps failing, its old copy kept, does not hold the pack back from a part that turns a month old after the last run: ${name}`, async () => {
    const k = await aging(LONG_LEG);
    const { keeper, trip, clock, overpass, autoRuns } = k;
    const parts = await osmParts(k);
    const stretches = parts.filter((p) => p.place.how === 'between');
    const stop = /** @type {NonNullable<typeof parts[number]>} */ (parts.find((p) => p.place.how === 'around' && p.place.names[0] === 'Cambria'));
    assert.ok(stretches.length >= 2 && stop, 'a leg with stretches, and a stop');
    const [failing, aged] = [stretches[0], pick(stretches, stop)];
    try {
      overpass.on = asks(aged);
      overpass.mode = 'early';
      await keeper.download(trip); // day 0: the aged part fails, with nothing of it yet
      clock.now += 2 * DAY;
      overpass.mode = 'fine';
      await keeper.download(trip); // day 2: it comes
      assert.equal((await keeper.status(trip)).why, null);
      clock.now += 29 * DAY; // day 31: all the rest is a month old, the aged part 29 days
      overpass.on = asks(failing);
      overpass.mode = 'early';
      await keeper.download(trip); // by hand: all the rest comes, but the failing part, whose copy of day 0 stays
      const s = await keeper.status(trip);
      assert.equal(s.manifest?.failed.length, 1);
      assert.deepEqual([s.why, s.byItself], ['missing', false], "the failing part's old copy is not the pack's age");
      clock.now += 2 * DAY; // day 33: the aged part is a month old
      assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', true], 'the aged part is a month old: by itself');
      keeper.poke();
      await until(async () => (await autoRuns()).length === 1);
      await until(() => keeper.running === null);
      assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', false], 'it came: once');
    } finally {
      keeper.dispose();
    }
  });
}

test("a part whose source is down (a 503), the only one that failed, is tried again by itself though the run was not stopped and the pack is new: the failure says so alone", async () => {
  const k = await aging();
  const { keeper, trip, overpass, clock, autoRuns } = k;
  const [first] = await osmParts(k);
  try {
    await keeper.download(trip);
    clock.now += STALE_MS + 1;
    overpass.on = asks(first);
    overpass.mode = 'down';
    await keeper.download(trip); // by hand: one part fails, its copy of a month and a day ago stays; the rest is new
    const s = await keeper.status(trip);
    assert.equal(s.manifest?.failed.length, 1);
    assert.equal(s.manifest?.stopped, false, 'one failure is no giving up');
    assert.deepEqual([s.why, s.byItself], ['missing', true], 'a source that is down answers again');
    clock.now += 1000; // the hour (400 ms here) from that run is out
    keeper.poke();
    await until(async () => (await autoRuns()).length === 1);
  } finally {
    keeper.dispose();
  }
});

test("Try again's estimate counts a part the last run left a month old, which the tap fetches again: not about 0 bytes", async () => {
  const k = await aging();
  const { keeper, trip, overpass, clock } = k;
  const stop = /** @type {NonNullable<Awaited<ReturnType<typeof osmParts>>[number]>} */ ((await osmParts(k)).find((p) => p.place.how === 'around'));
  try {
    await keeper.download(trip);
    clock.now += STALE_MS + 1;
    overpass.on = asks(stop);
    overpass.mode = 'early';
    await keeper.download(trip); // the part fails again, its old copy stays; the rest is new
    const s = await keeper.status(trip);
    assert.deepEqual([s.why, s.byItself], ['missing', false]);
    assert.equal(s.estimate, SIZES.osmStop, 'the one part the tap fetches');
    assert.match(String(packWords(s, 'wifi').button), /^Try again \(about [1-9]/);
  } finally {
    keeper.dispose();
  }
});

test("a language added to a pack with a failure annai can't use among them is still brought by itself: its files are missing, no failure accounts for them", async () => {
  const { keeper, trip, ws, net, overpass, clock, autoRuns } = await aging();
  try {
    overpass.mode = 'early';
    await keeper.download(trip);
    clock.now += 1000; // the hour (400 ms here) from the run by hand is out
    assert.equal((await keeper.status(trip)).byItself, false);
    await updateAppSettings(ws, { languages: { spoken: ['en', 'ja'], answer: 'follow' } });
    assert.equal((await keeper.status(trip)).byItself, true);
    await until(async () => (await autoRuns()).length === 1);
    assert.ok(net.asked.some((a) => a.url.includes('ja.wikipedia.org')));
  } finally {
    keeper.dispose();
  }
});

test("a language added beside two parts whose failures stand, their old copies kept, is brought by itself: its files are no part those failures are about", async () => {
  // Two stops 3 km apart: two OpenStreetMap parts around them and one Wikipedia part near them.
  const second = { ...STOPS.nepenthe, id: 'second', place: { name: 'Second', lat: 36.3985, lng: -121.9017 } };
  const k = await aging({ '/plan/bixby.json': STOPS.bixby, '/plan/second.json': second });
  const { keeper, trip, ws, net, overpass, clock, autoRuns } = k;
  assert.equal((await osmParts(k)).length, 2);
  try {
    await keeper.download(trip);
    clock.now += STALE_MS + 1;
    overpass.mode = 'early';
    await keeper.download(trip); // by hand: both OpenStreetMap parts fail, their copies of a month and a day ago stay; the rest is new
    clock.now += 1000; // the hour (400 ms here) from that run is out
    const s = await keeper.status(trip);
    assert.equal(s.manifest?.failed.length, 2);
    assert.deepEqual([s.why, s.byItself], ['missing', false]);
    await updateAppSettings(ws, { languages: { spoken: ['en', 'ja'], answer: 'follow' } });
    // Japanese's list and the part's second stage are missing: two files, two failures, and no failure is about them.
    assert.equal((await keeper.status(trip)).byItself, true);
    await until(async () => (await autoRuns()).length === 1);
    assert.ok(net.asked.some((a) => a.url.includes('ja.wikipedia.org')));
  } finally {
    keeper.dispose();
  }
});

test("a file gone from the pack is brought by itself though a failure of another kind stands at its place: a stretch of the leg that failed again is no Wikipedia part", async () => {
  const k = await aging(LONG_LEG);
  const { keeper, trip, ws, clock, overpass } = k;
  const plan = await planFor(ws, trip);
  const lost = /** @type {NonNullable<(typeof plan.parts)[number]>} */ (plan.parts.find((p) => p.kind === 'wikipedia' && p.place.how === 'between'));
  try {
    await keeper.download(trip);
    clock.now += STALE_MS + 1;
    overpass.on = asks((await osmParts(k)).filter((p) => p.place.how === 'between')[0]);
    overpass.mode = 'early';
    await keeper.download(trip); // by hand: one stretch fails, its old copy stays
    assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', false]);
    await ws.writeMany(trip, [{ path: pathOf(lost), content: null }], { author: 'system' }); // the phone cleared a file of the leg's Wikipedia
    assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', true]);
  } finally {
    keeper.dispose();
  }
});

test("a second stage that Wikidata's error answer left missing waits for Try again: the failure is about it", async () => {
  const { keeper, trip, ws, wikidata, clock, net } = await aging();
  try {
    await updateAppSettings(ws, { languages: { spoken: ['en', 'ja'], answer: 'follow' } });
    wikidata.mode = 'error';
    await keeper.download(trip); // the lists come, and each Wikipedia part's second stage fails
    clock.now += 1000;
    const s = await keeper.status(trip);
    assert.ok((s.manifest?.failed.length ?? 0) > 0 && s.manifest?.failed.every((f) => f.part && 'place' in f.part && f.part.source === 'wikidata'));
    assert.ok(net.asked.some((a) => a.url.includes('wikidata.org')));
    assert.deepEqual([s.why, s.byItself], ['missing', false], 'its missing files are what the failures are about');
  } finally {
    keeper.dispose();
  }
});

test("a language added beside the Wikipedia parts whose Japanese lists failed, with no old copy, is brought by itself: a failure about one edition's file is none about another's", async () => {
  // The two stops' Wikipedia parts, read in English and Japanese; Japanese answers an error at both: two lists and two second stages are missing, each with its failure.
  const k = await aging();
  const { keeper, trip, ws, wiki, autoRuns } = k;
  try {
    await updateAppSettings(ws, { languages: { spoken: ['en', 'ja'], answer: 'follow' } });
    wiki.mode = 'error';
    wiki.on = (url) => url.includes('ja.wikipedia.org');
    await keeper.download(trip);
    const s = await keeper.status(trip);
    assert.equal(s.manifest?.failed.length, 4, "Japanese's two lists and their two second stages");
    assert.deepEqual([s.why, s.byItself], ['missing', false], 'an answer annai can\'t use waits for Try again');
    await updateAppSettings(ws, { languages: { spoken: ['en', 'ja', 'zh'], answer: 'follow' } });
    // Chinese's two lists, and the stages by the three editions, are missing and no failure names them (Japanese's do, at the same parts).
    assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', true]);
    await until(async () => (await autoRuns()).length === 1);
    await until(() => keeper.running === null);
    const after = await keeper.status(trip);
    assert.deepEqual([after.why, after.byItself], ['missing', false], 'once: the Japanese lists still fail, and are what Try again is for');
    assert.ok(after.manifest?.files.some((f) => f.edition === 'zh'), 'Chinese came');
  } finally {
    keeper.dispose();
  }
});

test("a stretch whose first download failed and a sibling stretch of the leg that the phone cleared: the cleared one is brought by itself, though the failing one stands at the same place", async () => {
  const k = await aging(LONG_LEG);
  const { keeper, trip, ws, overpass, clock, autoRuns } = k;
  const stretches = (await osmParts(k)).filter((p) => p.place.how === 'between');
  assert.ok(stretches.length >= 2, 'a leg with stretches');
  try {
    overpass.on = asks(stretches[0]);
    overpass.mode = 'early';
    await keeper.download(trip); // the first stretch fails, with no old copy
    assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', false], "its failure is about it, and it waits for Try again");
    await ws.writeMany(trip, [{ path: pathOf(stretches[1]), content: null }], { author: 'system' }); // the phone cleared the next stretch's file
    assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', true], 'no failure is about that file');
    clock.now += 1000; // the hour (400 ms here) from that run is out
    keeper.poke();
    await until(async () => (await autoRuns()).length === 1);
    await until(() => keeper.running === null);
    assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', false], 'it came: once');
    assert.ok((await keeper.status(trip)).manifest?.files.some((f) => f.path === pathOf(stretches[1])));
  } finally {
    keeper.dispose();
  }
});

test("failures kept by an earlier annai name no file: a missing file brings one run by itself, which writes failures that do, and then it rests", async () => {
  const k = await aging();
  const { keeper, trip, ws, overpass, clock, autoRuns } = k;
  const [first] = await osmParts(k);
  try {
    overpass.on = asks(first);
    overpass.mode = 'early';
    await keeper.download(trip); // one OpenStreetMap part fails, with no old copy
    const s = await keeper.status(trip);
    assert.deepEqual(s.manifest?.failed.map((f) => f.path), [pathOf(first)], 'a failure names its file');
    assert.deepEqual([s.why, s.byItself], ['missing', false]);
    // As the build before this one wrote it: the part and its answer, and no path.
    const m = /** @type {any} */ (await ws.readJSON(trip, MANIFEST));
    await ws.write(trip, MANIFEST, { ...m, failed: m.failed.map((/** @type {any} */ { path: _, ...f }) => f) }, { author: 'system' });
    assert.deepEqual(await keeper.status(trip).then((x) => [x.why, x.byItself]), ['missing', true], 'its missing file is about no failure that says so');
    clock.now += 1000;
    keeper.poke();
    await until(async () => (await autoRuns()).length === 1);
    await until(() => keeper.running === null);
    const after = await keeper.status(trip);
    assert.deepEqual(after.manifest?.failed.map((f) => f.path), [pathOf(first)], 'the new failure names it');
    assert.deepEqual([after.why, after.byItself], ['missing', false], 'once');
    clock.now += 1000;
    keeper.poke();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal((await autoRuns()).length, 1, 'not again');
  } finally {
    keeper.dispose();
  }
});

test('a tap on Download while annai\'s own run goes makes it the traveller\'s: it goes on when the phone leaves Wi-Fi', async () => {
  const k = await leaving();
  const { keeper, trip } = k;
  try {
    await keeper.download(trip); // by hand
    k.arm();
    await k.move(36.2);
    await until(() => k.waiting()); // annai's own update runs, waiting on Overpass
    const run = keeper.download(trip); // a tap on a button drawn before the run began
    k.set('cellular');
    keeper.poke();
    await new Promise((r) => setTimeout(r, 60));
    assert.notEqual(keeper.running, null, 'still running');
    k.release();
    const m = await run;
    assert.equal(k.cutShort(), false);
    assert.equal(m.stopped, false);
  } finally {
    keeper.dispose();
  }
});

test("back on Wi-Fi while a stopped run is winding down: the look then is not lost, and the run goes on an hour after the stop, not never (shape 10)", async () => {
  const k = await leaving(600); // the hour here
  const { keeper, trip, ws } = k;
  const write = ws.writeMany.bind(ws);
  let slow = false;
  // The run's end (its manifest) takes a while, as on a big trip.
  ws.writeMany = async (...a) => {
    if (slow) await new Promise((r) => setTimeout(r, 300));
    return write(...a);
  };
  const { began, ended } = watching(keeper);
  try {
    await keeper.download(trip); // by hand
    k.arm();
    await k.move(36.2);
    await until(() => k.waiting()); // annai's own update, waiting on Overpass
    slow = true;
    k.set('cellular');
    keeper.poke(); // the stop begins
    await new Promise((r) => setTimeout(r, 50));
    assert.notEqual(keeper.running, null, 'winding down');
    k.set('wifi');
    keeper.poke(); // back on Wi-Fi, while the run is still ending: #auto finds the job and returns
    await until(async () => (await keeper.status(trip)).why === null, 6000);
    assert.deepEqual((await k.log()).map((d) => d.auto), [false, true, true]);
    assert.ok(began[2] - ended[1] >= 570, `an hour (600 ms here) after the stopped run's end: ${began[2] - ended[1]}`);
  } finally {
    keeper.dispose();
  }
});

test("what annai brings by itself, by the manifest alone: a run that was stopped, a source that was down, an edition lacking, a plan changed; not an answer annai can't use", async () => {
  const { keeper, trip, ws } = await aging();
  try {
    await keeper.download(trip);
    const m = /** @type {any} */ (await ws.readJSON(trip, '/offline/pack.json'));
    /** @param {any} change */
    const withManifest = async (change) => {
      await ws.write(trip, '/offline/pack.json', { ...m, ...change }, { author: 'system' });
      return keeper.status(trip);
    };
    assert.deepEqual(await keeper.status(trip).then((s) => [s.why, s.byItself]), [null, false], 'nothing to bring');
    // Stopped, with every part there and nothing failed (the stop came at the end of the run).
    assert.deepEqual(await withManifest({ stopped: true }).then((s) => [s.why, s.byItself]), ['missing', true]);
    // A failure with its source down: no answer, a 429, a 5xx; or one an older annai kept (it says nothing of why).
    const part = { source: 'osm', place: { how: 'around', names: ['Nepenthe'] } };
    for (const said of [null, { code: 'late', where: 'overpass-api.de' }, { code: 'status', where: 'overpass-api.de', status: 429 }, { code: 'status', where: 'overpass-api.de', status: 503 }]) {
      assert.equal((await withManifest({ failed: [{ label: 'OpenStreetMap around Nepenthe', why: 'x', part, said }] })).byItself, true, JSON.stringify(said));
    }
    // An answer annai can't use: waits for the traveller (a file for the part is there, as an older run left it).
    for (const said of [{ code: 'early', where: 'overpass-api.de', remark: 'x' }, { code: 'said', where: 'Wikipedia', info: 'x' }, { code: 'no-text', title: 'Big Sur' }, { code: 'unreadable', where: 'overpass-api.de' }]) {
      assert.deepEqual(await withManifest({ failed: [{ label: 'OpenStreetMap around Nepenthe', why: 'x', part, said }] }).then((s) => [s.why, s.byItself]), ['missing', false], JSON.stringify(said));
    }
    // A language whose guides were never looked for (every file is there): lacking, the pack asked English only.
    await updateAppSettings(ws, { languages: { spoken: ['en', 'ja'], answer: 'follow' } });
    await keeper.download(trip);
    const whole = /** @type {any} */ (await ws.readJSON(trip, '/offline/pack.json'));
    assert.deepEqual(await keeper.status(trip).then((s) => [s.why, s.byItself]), [null, false]);
    await ws.write(trip, '/offline/pack.json', { ...whole, voyage: ['en'] }, { author: 'system' });
    assert.deepEqual(await keeper.status(trip).then((s) => [s.why, s.byItself]), ['missing', true]);
  } finally {
    keeper.dispose();
  }
});

test("a language with no Wikivoyage added to a pack whose guides failed (no text) is brought by itself: the missing parts are counted against the parts' failures, not the guides'", async () => {
  const t = await packTrip();
  // Both guides come with no text: two failures an answer annai can't use, which wait for Try again; they are not parts of the plan.
  const net = services({ wikivoyage: (url) => (new URL(url).searchParams.get('prop') === 'extracts' ? { query: { pages: [{ title: 'x', extract: '' }] } } : kitGuides(url)) });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'cellular', fetch: net.fetch, quietMs: 10, pokeMs: 5, gapMs: 0 });
  try {
    await keeper.download(t.trip);
    const before = await keeper.status(t.trip);
    assert.deepEqual(before.manifest?.failed.map((f) => f.part?.source), ['wikivoyage', 'wikivoyage']);
    assert.equal(before.why, 'missing');
    assert.equal(before.byItself, false, 'no text waits for Try again');
    // Korean added: it has no Wikivoyage, and its two Wikipedia parts are missing, which no failure accounts for.
    await updateAppSettings(t.ws, { languages: { spoken: ['en', 'ko'], answer: 'follow' } });
    const s = await keeper.status(t.trip);
    assert.equal(s.why, 'missing');
    assert.equal(s.byItself, true);
  } finally {
    keeper.dispose();
  }
});

test("a stopped run rests an hour from its end, the traveller's Stop included: a look right after it (back to the tab, a connection change) doesn't start the run again, however long the run had gone on", async () => {
  const t = await packTrip();
  const net = services({ overpass: () => ({ elements: [] }) });
  const clock = { now: Date.now() };
  // A phone tethered to a friend's hotspot says Wi-Fi: the traveller stops the download to save the friend's data.
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 300, gapMs: 0, now: () => clock.now });
  const autoRuns = async () => (await t.store.tx(['events'], 'readonly', (x) => x.listEvents(t.trip, { types: ['pack.download'] }))).filter((e) => e.data.auto);
  try {
    let stopped = false;
    const off = keeper.onChange(() => {
      if ((keeper.running?.done ?? 0) >= 2 && !stopped) {
        stopped = true;
        clock.now += 1000; // the run has gone on past the hour (300 ms here) when the traveller stops it
        keeper.stop();
      }
    });
    const m = await keeper.download(t.trip);
    off();
    assert.equal(m.stopped, true);
    assert.equal((await keeper.status(t.trip)).byItself, true, 'a stopped run is brought on by itself');
    const asked = net.asked.length;
    keeper.poke();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(net.asked.length, asked, "the stopped run rests: the look did not start it again");
    assert.equal((await autoRuns()).length, 0);
    // The hour from the Stop is out: the run goes on by itself.
    clock.now += 400;
    keeper.poke();
    await until(async () => (await keeper.status(t.trip)).why === null, 3000);
    assert.equal((await autoRuns()).length, 1);
  } finally {
    keeper.dispose();
  }
});

test("a look that falls on a download the traveller runs is not lost: once it ends, annai looks again, and an automatic run comes an hour (150 ms here) after the traveller's run ended, not at once and not never", async () => {
  const t = await packTrip();
  let down = true;
  const net = services({ overpass: () => (down ? new Response('', { status: 503 }) : { elements: [] }) });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 150, gapMs: 0 });
  const { began, ended } = watching(keeper);
  const autoRuns = async () => (await t.store.tx(['events'], 'readonly', (x) => x.listEvents(t.trip, { types: ['pack.download'] }))).filter((e) => e.data.auto);
  try {
    await keeper.download(t.trip); // by hand: Overpass is down, so the pack comes with failed parts, which annai brings on by itself
    assert.equal((await keeper.status(t.trip)).byItself, true);
    down = false;
    // Nothing pokes the keeper again: the end of the traveller's own run is the look.
    await until(async () => (await autoRuns()).length === 1 && (await keeper.status(t.trip)).why === null, 3000);
    assert.equal(began.length, 2);
    assert.ok(began[1] - ended[0] >= 140, `the automatic run began ${began[1] - ended[0]} ms after the traveller's run ended: the hour counts from any run's end`);
  } finally {
    keeper.dispose();
  }
});

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

// The design check's table of when annai runs by itself (editions-a-keeper-designcheck.md, section 4). The hour is counted from the end of the last
// run, whoever began it and however it ended; a change that no run has begun since waits only for the quiet; a stopped run rests the hour whatever changed.

for (const when of /** @type {const} */ (['during', 'after'])) {
  test(`the traveller's Stop holds an hour from the Stop though the plan changed ${when} their run (shapes 1 and 2): no run for most of the hour, then one`, async () => {
    const k = await leaving(600); // the hour here
    const { keeper, trip } = k;
    const { began, ended } = watching(keeper);
    try {
      k.arm();
      const running = keeper.download(trip); // by hand
      await until(() => k.waiting());
      if (when === 'during') await k.move(36.2);
      await sleep(40); // the plan is quiet: a hold has to outlast that
      await keeper.stop();
      assert.equal((await running).stopped, true);
      if (when === 'after') await k.move(36.2);
      await sleep(360);
      assert.equal(began.length, 1, 'no run for most of the hour');
      assert.equal((await k.log()).length, 1);
      await until(() => began.length === 2, 3000);
      assert.ok(began[1] - ended[0] >= 570, `one run an hour (600 ms here) after the Stop: ${began[1] - ended[0]}`);
      await until(async () => (await keeper.status(trip)).why === null, 3000);
      assert.deepEqual((await k.log()).map((d) => d.auto), [false, true]);
    } finally {
      keeper.dispose();
    }
  });
}

test("a plan change after the traveller's whole download begins a run once the plan is quiet, well inside the hour (shape 3, call 1)", async () => {
  const { keeper, trip, move, autoRuns, began } = await hourly({}, 1000);
  try {
    await keeper.download(trip); // by hand
    const at = Date.now();
    await move(36.2);
    await until(async () => (await autoRuns()).length === 1 && (await keeper.status(trip)).why === null, 3000);
    assert.ok(began[1] - at < 500, `the run began ${began[1] - at} ms after the change: the quiet (10 ms here), not the hour (1000)`);
  } finally {
    keeper.dispose();
  }
});

test("annai's own run that goes on for most of the hour, then the traveller's Stop: no run until an hour from the Stop (shape 5)", async () => {
  const k = await leaving(500); // the hour here
  const { keeper, trip } = k;
  const { began, ended } = watching(keeper);
  try {
    await keeper.download(trip); // by hand
    k.arm();
    await k.move(36.2);
    await until(() => k.waiting()); // annai's own update runs, waiting on Overpass
    await sleep(400); // most of the hour
    await keeper.stop();
    assert.equal(began.length, 2);
    await sleep(300);
    assert.equal(began.length, 2, 'no run for most of the hour from the Stop');
    await until(() => began.length === 3, 3000);
    assert.ok(began[2] - ended[1] >= 470, `an hour (500 ms here) after the Stop: ${began[2] - ended[1]}`);
    await until(async () => (await keeper.status(trip)).why === null, 3000);
  } finally {
    keeper.dispose();
  }
});

test("a traveller's run that goes on longer than the hour and ends on 503s is retried an hour after its end, not at once (shape 6)", async () => {
  let slow = true;
  let down = true;
  const { keeper, trip, began, ended } = await hourly({ overpass: async () => {
    if (slow) {
      slow = false;
      await sleep(480); // longer than the hour (400 ms here)
    }
    return down ? new Response('', { status: 503 }) : { elements: [] };
  } });
  try {
    const m = await keeper.download(trip); // by hand
    assert.ok(m.failed.length > 0);
    down = false;
    await sleep(300);
    assert.equal(began.length, 1, 'not at once');
    await until(() => began.length === 2, 3000);
    assert.ok(began[1] - ended[0] >= 370, `the retry began an hour (400 ms here) after the run's end: ${began[1] - ended[0]}`);
    await until(async () => (await keeper.status(trip)).why === null, 3000);
  } finally {
    keeper.dispose();
  }
});

test("a relaunch keeps the Stop's hold: Stop, dispose, a new keeper over the same store, a look: held until an hour from the Stop (shape 7)", async () => {
  const k = await leaving(600); // the hour here
  const { keeper, trip, store, ws, net } = k;
  try {
    k.arm();
    const running = keeper.download(trip); // by hand
    await until(() => k.waiting());
    await keeper.stop();
    assert.equal((await running).stopped, true);
    const stoppedAt = Date.now();
    keeper.dispose();
    const again = new PackKeeper({ store, ws, agent: fakeAgent(trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 600, gapMs: 0 });
    try {
      const { began } = watching(again);
      again.poke();
      await sleep(360);
      assert.equal(began.length, 0, 'held');
      await until(() => began.length === 1, 3000);
      assert.ok(Date.now() - stoppedAt >= 500, `the run began an hour (600 ms here) after the Stop: ${Date.now() - stoppedAt}`);
      await until(async () => (await again.status(trip)).why === null, 3000);
    } finally {
      again.dispose();
    }
  } finally {
    keeper.dispose();
  }
});

for (const why of /** @type {const} */ (['plan change', 'old pack'])) {
  test(`no loop: a run that writes no manifest after a ${why} gives one automatic run at once, then one an hour on (shape 8)`, async () => {
    const t = await packTrip();
    const net = services({ overpass: () => ({ elements: [] }) });
    await downloadPack({ ws: t.ws, scope: t.trip, fetch: net.fetch, version: '1', editions: ['en'], gapMs: 0 }); // an earlier session's pack
    const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 600, gapMs: 0 });
    const { began, ended } = watching(keeper);
    try {
      // The page closes after the files are written and before the manifest is: no manifest comes, and what made the update due stays.
      const anyWs = /** @type {any} */ (t.ws);
      if (why === 'old pack') await t.ws.patch(t.trip, MANIFEST, { at: new Date(Date.now() - 40 * 86_400_000).toISOString() }, { author: 'system' });
      anyWs.writeMany = async () => { throw new Error('the page closed'); };
      if (why === 'plan change') await t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.2 } }, { author: 'user' });
      else keeper.poke();
      await until(() => began.length === 1 && ended.length === 1, 3000);
      await sleep(360);
      assert.equal(began.length, 1, 'not again within the hour');
      await until(() => began.length === 2, 3000);
      assert.ok(began[1] - ended[0] >= 570, `the next an hour (600 ms here) after the first's end: ${began[1] - ended[0]}`);
    } finally {
      keeper.dispose();
    }
  });
}

test("a manifest dated far ahead (another clock) with a source down: the run goes once and ends, and the looks do not spin (shape 9)", async () => {
  const t = await packTrip();
  const net = services({ overpass: () => ({ elements: [] }) });
  await downloadPack({ ws: t.ws, scope: t.trip, fetch: net.fetch, version: '1', editions: ['en'], gapMs: 0 });
  const m = /** @type {any} */ (await t.ws.readJSON(t.trip, MANIFEST));
  const part = { source: 'osm', place: { how: 'around', names: ['Nepenthe'] } };
  await t.ws.write(t.trip, MANIFEST, { ...m, at: new Date(Date.now() + 400 * 86_400_000).toISOString(), stopped: true, failed: [{ label: 'OpenStreetMap around Nepenthe', why: 'x', part, said: { code: 'late', where: 'overpass-api.de' } }] }, { author: 'system' });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 400, gapMs: 0 });
  let looks = 0;
  const status = keeper.status.bind(keeper);
  keeper.status = (scope) => {
    looks++;
    return status(scope);
  };
  const { began } = watching(keeper);
  try {
    keeper.poke();
    await until(() => began.length === 1, 3000);
    await until(async () => (await keeper.status(t.trip)).why === null, 3000);
    await sleep(300);
    assert.equal(began.length, 1, 'once');
    assert.ok(looks < 10, `${looks} looks`);
  } finally {
    keeper.dispose();
  }
});

test('a run that ended with the clock weeks ahead, then the clock put back, with a source down: the looks do not spin (a wait past setTimeout\'s limit fires at once)', async () => {
  const t = await packTrip();
  const net = services({ overpass: () => ({ elements: [] }) });
  await downloadPack({ ws: t.ws, scope: t.trip, fetch: net.fetch, version: '1', editions: ['en'], gapMs: 0 });
  let ahead = 25 * 86_400_000; // past 2^31 - 1 ms, setTimeout's limit
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 400, gapMs: 0, now: () => Date.now() + ahead });
  const { began } = watching(keeper);
  try {
    await keeper.download(t.trip);
    ahead = 0;
    const m = /** @type {any} */ (await t.ws.readJSON(t.trip, MANIFEST));
    const part = { source: 'osm', place: { how: 'around', names: ['Nepenthe'] } };
    await t.ws.write(t.trip, MANIFEST, { ...m, at: new Date().toISOString(), failed: [{ label: 'OpenStreetMap around Nepenthe', why: 'x', part, said: { code: 'late', where: 'overpass-api.de' } }] }, { author: 'system' });
    let looks = 0;
    const status = keeper.status.bind(keeper);
    keeper.status = (scope) => {
      looks++;
      return status(scope);
    };
    keeper.poke();
    await sleep(300);
    assert.ok(looks < 10, `${looks} looks in 300 ms`);
    assert.equal(began.length, 1, 'only the traveller\'s run: the down source rests its hour');
  } finally {
    keeper.dispose();
  }
});

test("another conversation opened during the traveller's download stops it; back, it rests an hour, and then goes on (shape 11, K4 as ruled)", async () => {
  const k = await leaving(600); // the hour here
  const { keeper, trip, agent } = k;
  const { began, ended } = watching(keeper);
  try {
    k.arm();
    const running = keeper.download(trip); // by hand
    await until(() => k.waiting());
    agent.open(null);
    assert.equal((await running).stopped, true);
    agent.open(trip);
    await sleep(360);
    assert.equal(began.length, 1, 'resting');
    await until(() => began.length === 2, 3000);
    assert.ok(began[1] - ended[0] >= 570, `an hour (600 ms here) after the stop: ${began[1] - ended[0]}`);
    await until(async () => (await keeper.status(trip)).why === null, 3000);
  } finally {
    keeper.dispose();
  }
});

test("a language whose names lookup answers something annai can't use (badvalue) waits for Try again: the pack says so, and five hours of looks ask Japanese nothing (shape 12)", async () => {
  const t = await packTrip();
  const net = services({ overpass: () => ({ elements: [] }), wikivoyage: (url) => (url.includes('ja.wikivoyage.org') && new URL(url).searchParams.get('prop')?.startsWith('pageprops') ? { error: { code: 'badvalue', info: 'Unrecognized value for parameter "prop".' } } : kitGuides(url)) });
  const clock = { now: Date.now() };
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 400, gapMs: 0, now: () => clock.now });
  try {
    await updateAppSettings(t.ws, { languages: { spoken: ['en', 'ja'], answer: 'follow' } });
    await keeper.download(t.trip);
    const s = await keeper.status(t.trip);
    assert.equal(s.why, 'missing');
    assert.equal(s.byItself, false);
    assert.deepEqual(s.manifest?.voyage, ['en']);
    const words = packWords(s, 'wifi');
    assert.match(String(words.button), /^Try again/);
    assert.ok(words.lines.every((l) => !/by itself/.test(l)), words.lines.join(' | '));
    const ja = () => net.asked.filter((a) => a.url.includes('ja.wikivoyage.org')).length;
    const asked = ja();
    for (let h = 0; h < 5; h++) {
      clock.now += 3_600_000;
      keeper.poke();
      await sleep(40);
    }
    assert.equal(ja(), asked, 'Japanese is asked nothing by itself');
  } finally {
    keeper.dispose();
  }
});

test('on a connection the phone doesn\'t name (every iPhone: Safari names none), an outdated pack comes by itself as on Wi-Fi; an update annai began by itself goes on there, and stops on mobile data the phone names or none (plan ahead, part 5, §2.6; Q-CN 1: the user\'s U298)', async () => {
  const { keeper, trip, ws, net, set } = await kit({ connection: 'unknown' });
  try {
    await keeper.download(trip);
    const asked = net.asked.length;
    await ws.write(trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.2 } }, { author: 'user' });
    await until(async () => (await keeper.status(trip)).why === null && net.asked.length > asked);
    const log = await keeper.o.store.tx(['events'], 'readonly', (t) => t.listEvents(trip, { types: ['pack.download'] }));
    assert.equal(log.at(-1)?.data.auto, true, 'by itself');
    set({ connection: 'cellular' });
  } finally {
    keeper.dispose();
  }
  for (const [connection, stops] of /** @type {const} */ ([['unknown', false], ['cellular', true], ['offline', true]])) {
    const k = await leaving();
    try {
      await k.keeper.download(k.trip); // by hand
      k.arm();
      await k.move(36.2);
      await until(() => k.waiting()); // annai's own update runs, waiting on Overpass
      k.set(connection);
      k.keeper.poke(); // the connection changed (main.js pokes on it)
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(k.keeper.running === null, stops, connection);
      if (!stops) {
        k.release();
        await until(async () => k.keeper.running === null);
        assert.equal(k.cutShort(), false, `${connection}: it went on`);
      }
    } finally {
      k.keeper.dispose();
    }
  }
});

test("a pack from before the place's own edition was read: the keeper finds its files missing and brings them by itself, by the rules it has (Wi-Fi, or a connection the browser doesn't name), and never on named mobile data", async () => {
  for (const [connection, comes] of /** @type {[string, boolean][]} */ ([['unknown', true], ['cellular', false]])) {
    const t = await packTrip({ '/plan/yufuin.json': yufuinStop('Yufuin Station', YUFUIN, 1) });
    const net = services({ overpass: () => ({ elements: [] }), wikipedia: (url) => yufuinAnswer(url) });
    const first = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(null), locale: 'en-US', version: '1', connection: () => 'cellular', fetch: net.fetch, gapMs: 0 });
    await first.download(t.trip);
    first.dispose();
    // As the version before left it: English's list alone.
    const m = await t.ws.readJSON(t.trip, MANIFEST);
    const own = m.files.filter((/** @type {any} */ f) => f.edition === 'ja' || f.kind === 'wikipedia-editions').map((/** @type {any} */ f) => f.path);
    assert.equal(own.length, 2);
    await t.ws.writeMany(t.trip, [...own.map((/** @type {string} */ path) => ({ path, content: null })), { path: MANIFEST, content: JSON.stringify({ ...m, files: m.files.filter((/** @type {any} */ f) => !own.includes(f.path)) }) }], { author: 'system' });
    net.asked.length = 0;
    const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => connection, fetch: net.fetch, quietMs: 5, pokeMs: 5, autoMs: 5, gapMs: 0 });
    try {
      const s = await keeper.status(t.trip);
      assert.deepEqual([s.why, s.byItself], ['missing', true]);
      assert.equal(s.estimate, SIZES.wikiEdition + SIZES.wikiMore + SIZES.guide, "Japanese's list and the second stage (and the guide such a pack has none of yet)");
      keeper.poke();
      if (comes) await until(async () => (await keeper.status(t.trip)).why === null, 3000);
      else await new Promise((r) => setTimeout(r, 60));
      assert.deepEqual(net.asked.filter((a) => a.url.includes('wikipedia.org')).map((a) => new URL(a.url).hostname), comes ? ['ja.wikipedia.org'] : []);
    } finally {
      keeper.dispose();
    }
  }
});

test("a write to the plan that changes nothing for the pack doesn't take a failed part's hour away: the part is asked again an hour after the run that failed, not at each of Shiori's writes (12.6)", async () => {
  let down = true;
  const nepenthe = (/** @type {any} */ init) => decodeURIComponent(String(init?.body ?? '')).includes('around:5000,36.2213');
  // One part refused by every server: its source is down, and the run went on to its end.
  const { keeper, trip, ws, net, move, autoRuns, began, ended } = await hourly({ overpass: (/** @type {string} */ _url, /** @type {any} */ init) => (down && nepenthe(init) ? new Response('', { status: 503 }) : { elements: [] }) }, 700);
  try {
    const m = await keeper.download(trip); // by hand
    assert.deepEqual([m.failed.length, m.stopped], [1, false]);
    const asked = net.asked.length;
    for (const notes of ['Ask for the terrace.', 'Ask for the terrace; the sun goes at five.']) {
      await ws.write(trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, notes }, { author: 'shiori' });
      await sleep(120); // the plan is quiet (10 ms here)
    }
    assert.equal(net.asked.length, asked, 'nothing is asked for a note');
    down = false;
    await until(() => began.length === 2, 3000);
    assert.ok(began[1] - ended[0] >= 670, `an hour (700 ms here) after the run's end: ${began[1] - ended[0]}`);
    await until(async () => (await keeper.status(trip)).why === null, 3000);
    // What the pack does want still comes as the plan is quiet.
    const at = Date.now();
    await move(36.2);
    await until(async () => (await autoRuns()).length === 2 && (await keeper.status(trip)).why === null, 3000);
    assert.ok(began[2] - at < 650, `the moved stop's run began ${began[2] - at} ms after the change`);
  } finally {
    keeper.dispose();
  }
});

test("a tap on Download in a trip while another trip's download winds down is not lost: its own begins as that one ends (12.7)", async () => {
  const k = await leaving(3_600_000);
  const { keeper, trip, ws, agent } = k;
  const other = await createTrip(ws, { title: 'Kyoto' });
  await ws.write(other, '/plan/bixby.json', STOPS.bixby, { author: 'user' });
  const write = ws.writeMany.bind(ws);
  // The run's end (its count, its manifest) takes a while, as on a big trip.
  ws.writeMany = async (...a) => {
    if (a[0] === trip) await sleep(80);
    return write(...a);
  };
  try {
    k.arm();
    const first = keeper.download(trip);
    await until(() => k.waiting());
    agent.open(other); // its Details: the first trip's run is told to stop
    await sleep(10);
    assert.equal(keeper.running?.scope, trip, 'still winding down');
    const [a, b] = await Promise.all([keeper.download(other), keeper.download(other)]); // the tap, and an impatient second
    assert.equal(a, b, 'one run');
    assert.equal((await first).stopped, true);
    assert.deepEqual([a.stopped, a.files.length > 0], [false, true]);
    assert.equal((await keeper.status(other)).why, null, "the tapped trip's pack is there");
    assert.equal((await keeper.status(trip)).manifest?.stopped, true, 'and the first says it was stopped');
  } finally {
    keeper.dispose();
  }
});

test('the screen is held on while a download runs, a tapped one and one that goes by itself, and let go however it ends (12.2)', async () => {
  const t = await packTrip();
  let held = 0;
  /** @type {number[]} */
  const during = [];
  let fail = false;
  const net = services({ overpass: () => {
    during.push(held);
    return { elements: [] };
  } });
  /** As the keep-awake's `during`. @template T @param {Promise<T>} job */
  const hold = async (job) => {
    held++;
    try {
      return await job;
    } finally {
      held--;
    }
  };
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'wifi', hold, fetch: net.fetch, quietMs: 10, pokeMs: 5, autoMs: 30, gapMs: 0 });
  const write = t.ws.writeMany.bind(t.ws);
  t.ws.writeMany = async (...a) => {
    if (fail) throw new Error('no more');
    return write(...a);
  };
  try {
    const run = keeper.download(t.trip);
    assert.equal(keeper.download(t.trip), run, 'the same run is one hold');
    await run;
    assert.deepEqual([...new Set(during)], [1]);
    assert.equal(held, 0);
    await t.ws.write(t.trip, '/plan/nepenthe.json', { ...STOPS.nepenthe, place: { ...STOPS.nepenthe.place, lat: 36.2 } }, { author: 'user' });
    const before = during.length;
    await until(async () => during.length > before && (await keeper.status(t.trip)).why === null);
    assert.deepEqual([...new Set(during)], [1], 'by itself too');
    await until(() => held === 0);
    fail = true;
    await assert.rejects(keeper.download(t.trip), /no more/);
    assert.equal(held, 0, 'a run that fails lets go');
  } finally {
    fail = false;
    keeper.dispose();
  }
});

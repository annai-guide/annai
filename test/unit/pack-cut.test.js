import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PackKeeper } from '../../src/core/pack/keeper.js';
import { downloadPack, readManifest, wanted, MANIFEST, STALE_MS } from '../../src/core/pack/download.js';
import { loadPack } from '../../src/core/pack/read.js';
import { planFor, estimate, likelyGuides } from '../../src/core/pack/plan.js';
import { Workspace } from '../../src/core/workspace.js';
import { packWords } from '../../src/ui/offline-pack.js';
import { packTrip, services, overpass, wikipedia, wikivoyage, fakeAgent } from './pack-kit.js';

// A download cut off by the page going away (closed, locked, ended by the phone behind another app): what came is the pack, and it goes on by itself when annai
// is open again (the traveller, 2026-11-29: "pre generate and download … before we are out in the wild with maybe spotty internet").

/** @param {() => boolean | Promise<boolean>} ok */
async function until(ok, ms = 3000) {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}
const BIXBY = { lat: 36.3715, lng: -121.9017 };
const NEPENTHE = { lat: 36.2213, lng: -121.7567 };
const MCWAY = { lat: 36.158, lng: -121.672 };
/** A third stop, down the coast from the two. @param {{ ws: Workspace, trip: string }} t */
const addMcWay = (t) => t.ws.write(t.trip, '/plan/mcway.json', { id: 'mcway', title: 'McWay Falls', fixed: false, start: { at: '2026-11-27T21:45:00Z' }, place: { name: 'McWay Falls', ...MCWAY } }, { author: 'user' });
/** Whether a trip has a pack with nothing left to bring. @param {PackKeeper} keeper @param {string} trip */
const whole = async (keeper, trip) => {
  const s = await keeper.status(trip);
  return s.manifest !== null && s.why === null;
};
const isOsm = (/** @type {{ url: string }} */ a) => a.url.endsWith('/api/interpreter');
const isWiki = (/** @type {{ url: string }} */ a) => a.url.includes('.wikipedia.org');
const isText = (/** @type {{ url: string }} */ a) => new URL(a.url).searchParams.get('prop') === 'extracts' && a.url.includes('wikivoyage');

/**
 * annai's page over a trip's store: a workspace and a keeper of its own. leave(): the page is gone, and nothing it does reaches the store any more
 * (what it had begun never answers).
 * @param {{ store: any, trip: string }} t @param {Parameters<typeof services>[0]} [o] @param {{ connection?: string, now?: () => number, open?: boolean }} [c]
 */
function page({ store, trip }, o = {}, c = {}) {
  let gone = false;
  const ws = new Workspace({ ...store, tx: (/** @type {any[]} */ ...a) => (gone ? new Promise(() => {}) : store.tx(...a)) });
  const net = services(o);
  let connection = c.connection ?? 'wifi';
  // The hour between runs by itself is the real one.
  const keeper = new PackKeeper({ store: ws.store, ws, agent: fakeAgent(trip), locale: 'en-US', version: '1', connection: () => connection, fetch: net.fetch, quietMs: 10, pokeMs: 5, gapMs: 0, now: c.now });
  return { ws, net, keeper, leave: () => { gone = true; }, onWifi: () => { connection = 'wifi'; keeper.poke(); } };
}

/**
 * Taps Download (or lets annai's own run begin) in a page that goes away as its nth request of a kind is answered.
 * @param {{ store: any, trip: string }} t @param {(a: { url: string }) => boolean} kind @param {number} n @param {{ now?: () => number }} [c]
 */
async function cutAt(t, kind, n, c = {}) {
  let seen = 0;
  const p = page(t, {}, { connection: 'cellular', now: c.now });
  const fetch = p.net.fetch;
  p.keeper.o.fetch = async (url, init) => {
    if (kind({ url }) && ++seen === n) p.leave();
    return fetch(url, init);
  };
  p.keeper.download(t.trip).catch(() => {});
  await until(() => seen === n);
  await new Promise((r) => setTimeout(r, 20));
  return p;
}

test('a first download cut off with the page: what came is the pack (its places, summaries and guides, read with no signal), and the panel says so and how much it is', async () => {
  const t = await packTrip();
  await t.ws.patch(t.trip, '/trip.json', { places: ['Cambria, California', 'Hearst Castle'] }, { author: 'user' });
  await cutAt(t, isOsm, 2); // the lists and the guides came, and the first stop's places
  const next = page(t, {}, { connection: 'cellular' });
  try {
    const pack = await loadPack(next.ws, t.trip);
    assert.ok(pack, 'there is a pack');
    assert.equal(pack.covers(BIXBY, 1000), true, "Bixby's places came");
    assert.equal(pack.covers(NEPENTHE, 1000), false, "Nepenthe's didn't");
    assert.deepEqual(pack.places(BIXBY, 1000, ['sights']).map((r) => r[0]), ['Bixby Bridge Vista Point']);
    assert.ok(pack.pages(NEPENTHE, 1000, ['en']).some((r) => r[0] === 'Nepenthe (restaurant)'), 'both lists came');
    // By its title, and by a name only the download asked.
    assert.match((await pack.guide('Big Sur', ['en']))[0]?.text, /^Big Sur is a region/);
    assert.equal((await pack.guide('Hearst Castle', ['en']))[0]?.title, 'San Simeon');
    const s = await next.keeper.status(t.trip, { count: true });
    assert.deepEqual([s.why, s.byItself], ['missing', true]);
    const { lines, button } = packWords(s, 'cellular');
    assert.match(lines[0], /^Downloaded just now · [\d.]+ kB · 2 places, 4 Wikipedia summaries, 3 Wikivoyage guides\.$/);
    assert.ok(lines.includes('The download was stopped before the end.'), lines.join('\n'));
    assert.match(String(button), /^Download the rest \(about /);
    assert.equal(next.net.asked.length, 0, 'on mobile data the phone names, nothing goes by itself');
  } finally {
    next.keeper.dispose();
  }
});

test('it goes on by itself, from where it was, as soon as annai is open again on a connection it may use: no hour to wait, nothing that came asked again', async () => {
  const t = await packTrip();
  await cutAt(t, isOsm, 2);
  const next = page(t);
  try {
    next.keeper.poke();
    await until(() => whole(next.keeper, t.trip));
    assert.equal(next.net.asked.filter(isWiki).length, 0, "Wikipedia's lists came");
    assert.equal(next.net.asked.filter(isText).length, 0, "the guides' texts came");
    assert.equal(next.net.asked.filter(isOsm).length, 2, 'the two parts of OpenStreetMap that lacked');
    const m = /** @type {any} */ (await next.ws.readJSON(t.trip, MANIFEST));
    assert.deepEqual([m.files.length, m.guides.length, m.stopped, m.failed], [7, 2, false, []]);
    assert.ok(Number.isFinite(Date.parse(m.at)), 'it ended');
    const log = await t.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(t.trip, { types: ['pack.download'] }));
    assert.deepEqual(log.map((/** @type {any} */ e) => e.data.auto), [true]);
  } finally {
    next.keeper.dispose();
  }
});

test('a tap on Download is kept though nothing had come when the page went: the download goes on by itself', async () => {
  const t = await packTrip();
  await cutAt(t, isWiki, 1);
  const next = page(t);
  try {
    assert.equal((await next.ws.list(t.trip, '/offline/')).length, 1, 'only that it was asked for');
    assert.equal((await loadPack(next.ws, t.trip))?.downloaded, '', 'no file, no day to say');
    // No "Downloaded · 0 bytes": nothing came, and the panel says only that the run was stopped.
    const { lines } = packWords(await next.keeper.status(t.trip), 'wifi');
    assert.ok(lines[0] === 'The download was stopped before the end.' && !lines.some((l) => /^Downloaded/.test(l)), lines.join('\n'));
    next.keeper.poke();
    await until(() => whole(next.keeper, t.trip));
    assert.equal((await next.keeper.status(t.trip)).manifest?.files.length, 7);
  } finally {
    next.keeper.dispose();
  }
});

test('cut off while the guides come: the ones that came are found by every name that led to them, the others are not said to be there', async () => {
  const t = await packTrip();
  await t.ws.patch(t.trip, '/trip.json', { places: ['Cambria, California', 'Hearst Castle'] }, { author: 'user' });
  await cutAt(t, isText, 2);
  const m = await readManifest(t.ws, t.trip);
  assert.deepEqual(m?.guides.map((g) => g.title), ['Cambria (California)']);
  const pack = await loadPack(t.ws, t.trip);
  assert.match((await pack?.guide('Cambria, California', ['en']))?.[0]?.text ?? '', /^Cambria is a town/);
  assert.deepEqual(await pack?.guide('Hearst Castle', ['en']), []);
});

test("an update cut off with the page: the new stop's places that came are read beside the pack's own, and it goes on at once though the last whole download ended a moment ago", async () => {
  const t = await packTrip();
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0 });
  // Its last run left a part that failed.
  await t.ws.patch(t.trip, MANIFEST, { failed: [{ label: 'OpenStreetMap around Nepenthe', why: 'overpass-api.de answered 504.' }] }, { author: 'system' });
  await addMcWay(t);
  await cutAt(t, isOsm, 2); // McWay's own part came, the way's didn't
  const pack = await loadPack(t.ws, t.trip);
  assert.equal(pack?.covers(MCWAY, 1000), true, "McWay's");
  assert.equal(pack?.covers(BIXBY, 1000), true, 'and what the pack had');
  assert.ok((await pack?.guide('Big Sur', ['en']))?.[0]?.text);
  const next = page(t);
  try {
    const { lines, button } = packWords(await next.keeper.status(t.trip), 'wifi');
    assert.ok(lines.includes('The download was stopped before the end.') && /^Download the rest \(about /.test(String(button)), `${lines.join(' ')} ${button}`);
    assert.ok(!/The itinerary changed since|didn't download/.test(lines.join(' ')), 'what the run before it left is over');
    next.keeper.poke();
    await until(() => whole(next.keeper, t.trip));
    assert.equal(next.net.asked.filter(isOsm).length, 1, 'the way there alone');
  } finally {
    next.keeper.dispose();
  }
});

test('a month-old pack whose refresh is cut off each time the page goes away still gets there, though the answers are the same as a month ago: no file that came is asked for again, at any host', async () => {
  const t = await packTrip();
  let now = Date.now() - STALE_MS - 86_400_000;
  // The store's clock as the phone's: a file's own time says when it came.
  t.ws.now = () => now;
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0, now: () => now });
  now = Date.now();
  await cutAt(t, isOsm, 3); // the lists, the guides' texts and two parts of OpenStreetMap came again, all as they were
  const next = page(t);
  try {
    next.keeper.poke();
    await until(() => whole(next.keeper, t.trip));
    assert.deepEqual([next.net.asked.filter(isWiki).length, next.net.asked.filter(isText).length, next.net.asked.filter(isOsm).length], [0, 0, 1], 'the third part of OpenStreetMap alone');
    const m = /** @type {any} */ (await readManifest(next.ws, t.trip));
    assert.ok(m.files.every((/** @type {any} */ f) => now - f.at < 60_000), 'every file is new');
  } finally {
    next.keeper.dispose();
  }
});

test("a second stage that a cut run fetched again, its lists a month old, is not fetched once more by the next run: pack.json names only what the run takes as it is", async () => {
  const t = await packTrip();
  const editions = ['ja', 'en'];
  // Each file's own time older than what pack.json says of it, as where the last release downloaded the same bytes again.
  t.ws.now = () => Date.now() - STALE_MS - 86_400_000;
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions, gapMs: 0 });
  t.ws.now = () => Date.now();
  // The lists and the maps are a month old, the second stages not: the next run brings the lists again, then the maps, and the stages with them last.
  const m = /** @type {any} */ (await t.ws.readJSON(t.trip, MANIFEST));
  await t.ws.patch(t.trip, MANIFEST, { files: m.files.map((/** @type {any} */ f) => (f.kind === 'wikipedia-editions' || f.kind === 'wikivoyage' ? f : { ...f, at: f.at - STALE_MS - 86_400_000 })) }, { author: 'system' });
  // The page goes as the second of the two stages is asked for: the first has come again.
  let gone = false;
  let stages = 0;
  const net = services();
  const ws = new Workspace({ ...t.store, tx: (/** @type {any[]} */ ...a) => (gone ? new Promise(() => {}) : t.store.tx(.../** @type {[any, any, any]} */ (a))) });
  downloadPack({ ws, scope: t.trip, fetch: async (url, init) => {
    if (url.includes('wikidata') && ++stages === 2) gone = true;
    return net.fetch(url, init);
  }, version: '1', editions, gapMs: 0 }).catch(() => {});
  await until(() => gone);
  await new Promise((r) => setTimeout(r, 20));
  const again = services();
  await downloadPack({ ws: t.ws, scope: t.trip, ...again, version: '1', editions, gapMs: 0 });
  assert.deepEqual([again.asked.filter((a) => a.url.includes('wikidata')).length, again.asked.filter(isWiki).length, again.asked.filter(isText).length], [1, 0, 0], 'the stage that lacked, alone');
});

test("a month-old whole pack whose refresh is cut off: the panel says the download was stopped before the end, every part and its day stay, and annai goes on with it by itself", async () => {
  const t = await packTrip();
  let now = Date.now() - STALE_MS - 86_400_000;
  const day = new Date(now).toISOString().slice(0, 10);
  t.ws.now = () => now;
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0, now: () => now });
  now = Date.now();
  await cutAt(t, isOsm, 2);
  const next = page(t, {}, { connection: 'cellular' });
  try {
    const s = await next.keeper.status(t.trip);
    assert.deepEqual([s.why, s.byItself], ['missing', true]);
    const { lines, button } = packWords(s, 'cellular');
    assert.match(lines[0], /^Downloaded last month · /, 'dated by its oldest file');
    assert.ok(lines.includes('The download was stopped before the end.') && !lines.includes('It is more than a month old.'), lines.join('\n'));
    assert.match(String(button), /^Download the rest \(about /);
    const pack = await loadPack(next.ws, t.trip);
    assert.deepEqual([pack?.covers(BIXBY, 1000), pack?.covers(NEPENTHE, 1000), pack?.day], [true, true, day]);
    next.onWifi();
    await until(() => whole(next.keeper, t.trip));
  } finally {
    next.keeper.dispose();
  }
});

test('an old pack that got some of its parts since: Update takes the old ones, not the whole pack again', async () => {
  const t = await packTrip();
  let now = Date.now() - STALE_MS - 86_400_000;
  t.ws.now = () => now;
  const run = () => downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0, now: () => now });
  const before = new Set((await run()).files.map((f) => f.path));
  // A stop added five days ago, its parts with it: they are new, the others a month old today.
  now = Date.now() - 5 * 86_400_000;
  await addMcWay(t);
  await run();
  now = Date.now();
  const plan = await planFor(t.ws, t.trip);
  const next = page(t, {}, { connection: 'cellular' });
  try {
    const s = await next.keeper.status(t.trip);
    assert.deepEqual([s.why, s.estimate], ['old', estimate(wanted(plan, ['en']).filter((w) => before.has(w.path)), likelyGuides(plan), ['en'])]);
  } finally {
    next.keeper.dispose();
  }
});

test('a Try again cut off over a pack whose files are all new has no end: it says it was stopped, never that the pack is a month old', async () => {
  const t = await packTrip();
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0 });
  await t.ws.patch(t.trip, MANIFEST, { failed: [{ label: 'OpenStreetMap around Nepenthe', why: 'overpass-api.de answered 504.' }] }, { author: 'system' });
  // As the last release left it, with no answer about the guides' names, so that this run asks for something and can be cut.
  for (const f of await t.ws.list(t.trip, '/offline/names/')) await t.ws.delete(t.trip, f.path, { author: 'system' });
  await cutAt(t, () => true, 1);
  const next = page(t, {}, { connection: 'cellular' });
  try {
    const { lines, button } = packWords(await next.keeper.status(t.trip), 'cellular');
    assert.ok(lines.includes('The download was stopped before the end.') && !lines.includes('It is more than a month old.'), lines.join('\n'));
    assert.match(String(button), /^Download the rest \(about /);
  } finally {
    next.keeper.dispose();
  }
});

test('an update after a rename that the page cuts off goes on by itself at once, though the pack lacks no file and its last download ended a moment ago', async () => {
  const t = await packTrip();
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0 });
  await t.ws.patch(t.trip, '/plan/nepenthe.json', { place: { name: 'Nepenthe Restaurant' } }, { author: 'user' });
  await cutAt(t, () => true, 1);
  const next = page(t);
  try {
    const s = await next.keeper.status(t.trip);
    assert.deepEqual([s.why, s.byItself, s.manifest?.key], ['missing', true, (await planFor(t.ws, t.trip)).key], 'the plan that run was for');
    assert.ok(packWords(s, 'wifi').lines.includes('The download was stopped before the end.'));
    next.keeper.poke();
    await until(() => whole(next.keeper, t.trip));
    assert.ok(next.net.asked.every((a) => a.url.includes('wikivoyage') && !isText(a)), 'the names alone are asked: every file is there');
  } finally {
    next.keeper.dispose();
  }
});

test("a guide leaves the pack at a run's end alone, as a file does: the update for a place taken out, cut off, still answers it", async () => {
  const t = await packTrip();
  await t.ws.patch(t.trip, '/trip.json', { places: ['Hearst Castle'] }, { author: 'user' });
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0 });
  await t.ws.patch(t.trip, '/trip.json', { places: [] }, { author: 'user' });
  await addMcWay(t);
  await cutAt(t, isOsm, 1); // the guides are decided, the new stop's places not there yet
  const titles = async () => (await loadPack(t.ws, t.trip))?.manifest.guides.map((g) => g.title).sort();
  assert.deepEqual(await titles(), ['Big Sur', 'Cambria (California)', 'San Simeon']);
  assert.match((await (await loadPack(t.ws, t.trip))?.guide('Hearst Castle', ['en']))?.[0]?.text ?? '', /^San Simeon is a town/);
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0 });
  assert.deepEqual(await titles(), ['Big Sur', 'Cambria (California)']);
});

test("a tap on Download the rest that the page cuts off is kept: annai goes on with it at once, not an hour after the Stop before it", async () => {
  const t = await packTrip();
  let now = Date.now() - STALE_MS - 86_400_000;
  t.ws.now = () => now;
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0, now: () => now });
  // The month's refresh, ten minutes ago, stopped by the traveller at its first map part: the older copies of the others stay, so the pack lacks no file.
  now = Date.now() - 600_000;
  const stop = new AbortController();
  const net = services({ overpass: (url, init) => { stop.abort(); return overpass(url, init); } });
  const stopped = await downloadPack({ ws: t.ws, scope: t.trip, ...net, version: '1', editions: ['en'], signal: stop.signal, gapMs: 0, now: () => now });
  assert.deepEqual([stopped.stopped, stopped.failed], [true, []]);
  t.ws.now = () => Date.now();
  await cutAt(t, isOsm, 1);
  const next = page(t);
  try {
    next.keeper.poke();
    await until(() => whole(next.keeper, t.trip));
  } finally {
    next.keeper.dispose();
  }
});

/**
 * A pack a month old whose refresh, two hours ago, ended with parts that failed, each old copy kept: Nepenthe's places (Overpass stopped early, an answer
 * annai can't use, which waits for Try again), and with `list`, Bixby's Wikipedia list too (a 503).
 * @param {{ list?: boolean }} [o]
 */
async function failedRefresh(o = {}) {
  const t = await packTrip();
  let now = Date.now() - STALE_MS - 86_400_000;
  t.ws.now = () => now;
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0, now: () => now });
  now = Date.now() - 2 * 3_600_000;
  const net = services({
    overpass: (url, init) => (decodeURIComponent(String(init?.body)).includes('around:5000,36.2213') ? { elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 61 seconds.' } : overpass(url, init)),
    wikipedia: (url) => (o.list && url.includes('ggscoord=36.3715') ? new Response('', { status: 503 }) : wikipedia(url)),
  });
  await downloadPack({ ws: t.ws, scope: t.trip, ...net, version: '1', editions: ['en'], gapMs: 0, now: () => now });
  t.ws.now = () => Date.now();
  return t;
}

test('a Try again over a kept old copy that the page cuts off is not forgotten: annai goes on with it by itself as soon as it is open', async () => {
  const t = await failedRefresh();
  const before = page(t, {}, { connection: 'cellular' });
  try {
    const s = await before.keeper.status(t.trip);
    assert.deepEqual([s.why, s.byItself, s.manifest?.failed.length], ['missing', false, 1], 'it waits for Try again');
  } finally {
    before.keeper.dispose();
  }
  await cutAt(t, isOsm, 1);
  const next = page(t);
  try {
    next.keeper.poke();
    await until(() => whole(next.keeper, t.trip));
    assert.equal(next.net.asked.filter(isOsm).length, 1, 'the part that failed');
  } finally {
    next.keeper.dispose();
  }
});

test('a list that failed and came in a run the page then cut off is no longer listed as not downloaded', async () => {
  const t = await failedRefresh({ list: true });
  const before = page(t, {}, { connection: 'cellular' });
  try {
    assert.equal((await before.keeper.status(t.trip)).manifest?.failed.length, 2);
  } finally {
    before.keeper.dispose();
  }
  await cutAt(t, isOsm, 1); // the list came again, the map part didn't
  const next = page(t, {}, { connection: 'cellular' });
  try {
    const s = await next.keeper.status(t.trip);
    const { lines } = packWords(s, 'cellular');
    assert.ok(!lines.some((l) => /didn't download/.test(l)) && lines.includes('The download was stopped before the end.'), lines.join('\n'));
  } finally {
    next.keeper.dispose();
  }
});

test("a run cut off over a month-old pack dates it by its oldest file, not its newest: what came today is not said of what didn't", async () => {
  const t = await packTrip();
  let now = Date.now() - STALE_MS - 86_400_000;
  t.ws.now = () => now;
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0, now: () => now });
  const day = new Date(now).toISOString().slice(0, 10);
  now = Date.now();
  // A stop added since: the pack lacks its parts, so the run has no end until it is done.
  await addMcWay(t);
  await cutAt(t, isOsm, 2);
  const pack = await loadPack(t.ws, t.trip);
  assert.ok(pack?.manifest.files.some((f) => f.at >= now), 'some came today');
  assert.equal(pack?.day, day);
  // It lacks parts: a run that was stopped, not a month's refresh, and its plan the new one.
  const next = page(t, {}, { connection: 'cellular' });
  try {
    const { lines } = packWords(await next.keeper.status(t.trip), 'cellular');
    assert.ok(lines.includes('The download was stopped before the end.') && !lines.includes('The itinerary changed since.'), lines.join('\n'));
  } finally {
    next.keeper.dispose();
  }
});

test('a download the last release left cut off (its parts, and no pack.json): read as the pack it is, and it goes on by itself', async () => {
  const t = await packTrip();
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0 });
  // The last release wrote pack.json at a run's end alone.
  const plan = await planFor(t.ws, t.trip);
  const nepenthe = plan.parts.find((p) => p.kind === 'osm' && p.place.names[0] === 'Nepenthe');
  await t.ws.writeMany(t.trip, [{ path: MANIFEST, content: null }, { path: `/offline/osm/${nepenthe?.id}.json`, content: null }], { author: 'system' });
  const pack = await loadPack(t.ws, t.trip);
  assert.equal(pack?.covers(BIXBY, 1000), true);
  const next = page(t);
  try {
    const s = await next.keeper.status(t.trip);
    assert.deepEqual([s.why, s.byItself], ['missing', true], 'not "The itinerary changed since": nobody knows that');
    next.keeper.poke();
    await until(() => whole(next.keeper, t.trip));
    assert.deepEqual([next.net.asked.filter(isWiki).length, next.net.asked.filter(isOsm).length], [0, 1]);
  } finally {
    next.keeper.dispose();
  }
});

test('while a download runs, what has come is read at once: the first stop answers before the last part is there', async () => {
  const t = await packTrip();
  /** @type {(v?: unknown) => void} */
  let open = () => {};
  const gate = new Promise((r) => { open = r; });
  let calls = 0;
  const net = services({ overpass: async (url, init) => {
    if (++calls === 2) await gate;
    return overpass(url, init);
  } });
  const run = downloadPack({ ws: t.ws, scope: t.trip, fetch: net.fetch, version: '1', editions: ['en'], gapMs: 0 });
  await until(() => calls === 2);
  assert.equal((await loadPack(t.ws, t.trip))?.covers(BIXBY, 1000), true);
  assert.equal((await loadPack(t.ws, t.trip))?.covers(NEPENTHE, 1000), false);
  open();
  await run;
  assert.equal((await loadPack(t.ws, t.trip))?.covers(NEPENTHE, 1000), true);
});

test("her voice's clips in the folder are no part of the pack: with them alone there is none", async () => {
  const t = await packTrip();
  await t.ws.write(t.trip, `/offline/voice/${'ab'.repeat(32)}`, new Uint8Array([1, 2, 3]), { author: 'system', type: 'audio/mpeg' });
  assert.equal(await readManifest(t.ws, t.trip), null);
  assert.equal(await loadPack(t.ws, t.trip), null);
});

/** A run whose page goes as the first map part is asked for. @param {any} t @param {string[]} editions @param {any} [o] */
async function cutInMaps(t, editions, o = {}) {
  let gone = false;
  const net = services(o);
  const ws = new Workspace({ ...t.store, tx: (...a) => (gone ? new Promise(() => {}) : t.store.tx(...a)) });
  downloadPack({ ws, scope: t.trip, fetch: async (url, init) => {
    if (url.endsWith('/api/interpreter')) gone = true;
    return net.fetch(url, init);
  }, version: '1', editions, gapMs: 0 }).catch(() => {});
  for (let i = 0; i < 400 && !gone; i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(gone);
  await new Promise((r) => setTimeout(r, 20));
}

test('a name added that leads to a guide the pack has already answers it from a cut run', async () => {
  const t = await packTrip();
  await t.ws.patch(t.trip, '/trip.json', { places: ['San Simeon'] }, { author: 'user' });
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0 });
  await t.ws.patch(t.trip, '/trip.json', { places: ['San Simeon', 'Hearst Castle'] }, { author: 'user' });
  await addMcWay(t);
  await cutInMaps(t, ['en']);
  assert.match((await (await loadPack(t.ws, t.trip))?.guide('Hearst Castle', ['en']))?.[0]?.text ?? '', /^San Simeon is a town/);
});

test("a cut run whose links into Japanese failed doesn't claim that Japanese was asked", async () => {
  const t = await packTrip();
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['ja', 'en'], gapMs: 0 });
  assert.deepEqual((await readManifest(t.ws, t.trip))?.voyage, ['en', 'ja']);
  await t.ws.patch(t.trip, '/trip.json', { places: ['Hearst Castle'] }, { author: 'user' });
  await addMcWay(t);
  await cutInMaps(t, ['ja', 'en'], { wikivoyage: (/** @type {string} */ url) => (new URL(url).searchParams.get('prop') === 'langlinks' ? new Response('', { status: 503 }) : wikivoyage(url)) });
  assert.deepEqual((await readManifest(t.ws, t.trip))?.voyage, ['en']);
});

test('a cut run whose lookups all came keeps that Japanese was asked', async () => {
  const t = await packTrip();
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['ja', 'en'], gapMs: 0 });
  await addMcWay(t);
  await cutInMaps(t, ['ja', 'en']);
  assert.deepEqual((await readManifest(t.ws, t.trip))?.voyage, ['en', 'ja']);
});

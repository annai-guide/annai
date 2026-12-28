import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { packPlan, planStops, planFor, estimate, likelyGuides, guideTitles, hashId, STRETCH_KM, SIZES } from '../../src/core/pack/plan.js';
import { wanted } from '../../src/core/pack/download.js';
import { meters } from '../../src/core/live/geo.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip } from '../../src/core/scopes.js';

const fixture = JSON.parse(await readFile(new URL('../../assets/simulations/big-sur.json', import.meta.url), 'utf8'));
const bigSur = Object.entries(fixture.plan).map(([id, item]) => ({ path: `/plan/${id}.json`, item }));
const pt = (/** @type {[number, number]} */ p) => ({ lat: p[0], lng: p[1] });

test('Big Sur: OpenStreetMap around each stop and along each leg, Wikipedia at each stop and on the way, and the names to look up', () => {
  const plan = packPlan({ trip: { places: ['Big Sur'] }, items: bigSur });
  assert.deepEqual(plan.stops.map((s) => s.name), ['Bixby Creek Bridge', 'Nepenthe', 'McWay Falls', 'Hearst Castle', 'Cambria Pines Lodge']);
  const osm = plan.parts.filter((p) => p.kind === 'osm');
  const around = osm.filter((p) => p.km === 0);
  const along = osm.filter((p) => p.km > 0);
  assert.equal(around.length, 5);
  assert.deepEqual(around.map((p) => [p.radius, p.label]).slice(0, 2), [[5000, 'around Bixby Creek Bridge'], [5000, 'around Nepenthe']]);
  assert.equal(along.length, 5); // McWay Falls to Hearst Castle, about 70 km, in two stretches
  for (const p of along) assert.ok(p.radius === 3000 && p.points.length === 2 && p.km <= STRETCH_KM, p.label);
  assert.deepEqual(along[0].points, [[36.3715, -121.9017], [36.2213, -121.7567]]);
  const wiki = plan.parts.filter((p) => p.kind === 'wikipedia');
  assert.equal(wiki.length, 9);
  for (const a of wiki) for (const b of wiki) if (a !== b) assert.ok(meters(pt(a.at), pt(b.at)) >= 7000, `${a.label} / ${b.label}`);
  assert.deepEqual(plan.names, ['Big Sur', 'Bixby Creek Bridge', 'Nepenthe', 'McWay Falls', 'Hearst Castle', 'Cambria Pines Lodge']);
  assert.ok(!('cut' in plan), 'nothing is left out');
  assert.equal(new Set(plan.parts.map((p) => p.id)).size, plan.parts.length);
  assert.deepEqual([osm[0].id, wiki[0].id], ['otefmp5s73d', 'w16uoabhms5f'], 'the names of a stored pack\'s files: other ones would download every pack anew');
});

test('the same plan gives the same parts and key; moving a stop changes the key and only the parts near it', () => {
  const a = packPlan({ trip: null, items: bigSur });
  const b = packPlan({ trip: null, items: structuredClone(bigSur) });
  assert.equal(a.key, b.key);
  const moved = structuredClone(bigSur);
  const cambria = moved.find((x) => x.path === '/plan/cambria.json');
  if (cambria) cambria.item.place.lat += 0.02;
  const c = packPlan({ trip: null, items: moved });
  assert.notEqual(c.key, a.key);
  const ids = new Set(c.parts.map((p) => p.id));
  assert.ok(a.parts.filter((p) => p.label.includes('Bixby')).every((p) => ids.has(p.id)));
  assert.notEqual(packPlan({ trip: { places: ['Monterey'] }, items: bigSur }).key, a.key); // the names count too
});

/** A made-up day in a city with no language of its own to add: the way back to the hotel is said 20 m from where it was in the morning. */
const cityDay = /** @type {[string, number, number][]} */ ([['Hotel', 39.1, -94.58], ['Museum', 39.1011, -94.58], ['Market', 39.108, -94.58], ['Park', 39.125, -94.57], ['Back at the hotel', 39.1002, -94.58]])
  .map(([name, lat, lng], k) => ({ path: `/plan/${k}.json`, item: { title: name, start: { at: new Date(Date.UTC(2026, 10, 25, 14 + k)).toISOString() }, place: { name, lat, lng } } }));
const wikiOf = (/** @type {import('../../src/core/pack/plan.js').PackPlan} */ plan) => plan.parts.filter((p) => p.kind === 'wikipedia');

test('a day in a city: each stop has its own Wikipedia list, one 120 m from another too, in the order of the day, and the estimate counts them all; the hotel in the morning and in the evening has one', () => {
  const plan = packPlan({ trip: null, items: cityDay });
  assert.deepEqual(wikiOf(plan).map((p) => p.label), ['near Hotel', 'near Museum', 'near Market', 'near Park']);
  assert.deepEqual(wikiOf(plan).map((p) => p.at), cityDay.slice(0, 4).map(({ item }) => [item.place.lat, item.place.lng]));
  // The hotel's is the lead list, the one a pack with a list every 7 km had: the others are further stops' own.
  assert.deepEqual(wikiOf(plan).map((p) => p.lead), [true, false, false, false]);
  assert.equal(estimate(wanted(plan, ['en']), 0, ['en']), 2 * SIZES.osmStop + 4 * SIZES.wikipedia); // the museum and the market share the hotel's places
  assert.equal(plan.key, 'l1vpluk0zm', 'as the annai before those lists had it: "The itinerary changed since." would be untrue of a pack from then');
});

/** The plan of made-up stops in the order given, each `north` and `east` kilometres from one point inland. @param {[string, number, number][]} stops */
const planOf = (stops) => packPlan({ trip: null, items: stops.map(([name, north, east], k) => ({ path: `/plan/${k}.json`, item: { title: name, start: { at: new Date(Date.UTC(2026, 10, 25, k)).toISOString() }, place: { name, lat: 39 + north / 111.195, lng: -95 + east / (111.195 * Math.cos((39 * Math.PI) / 180)) } } })) });

test('the lead lists are those of a list every 7 km, the way\'s among them: a stop near one has its own as well, and a list of the way goes for a lead one alone', () => {
  // A castle 21 km south of the hotel, then a station 6 km east of the hotel: the way from the castle to the station passes 6.8 km from the station,
  // whose list is a further one (6 km from the hotel's), and 7.8 km from the hotel.
  const lists = wikiOf(planOf([['Hotel', 0, 0], ['Castle', -21, 0], ['Station', 0, 6]]));
  assert.deepEqual(lists.map((p) => [p.label, p.lead]), [['near Hotel', true], ['near Castle', true], ['near Station', false], ['between Castle and Station', true]]);
});

test("a stop 7 km from every lead list has one, though a further stop's list is 30 m from it", () => {
  const lists = wikiOf(planOf([['Hotel', 0, 0], ['Gate', 6.98, 0], ['Back at the hotel', 0.02, 0], ['Shrine', 7.01, 0]]));
  assert.deepEqual(lists.map((p) => [p.label, p.lead]), [['near Hotel', true], ['near Gate', false], ['near Shrine', true]]);
});

test("a stop taken out of a day in a city, or moved, takes only its own Wikipedia list with it: the other stops' stay in the pack", () => {
  const ids = (/** @type {typeof cityDay} */ items) => wikiOf(packPlan({ trip: null, items })).map((p) => p.id);
  const [hotel, museum, market, park] = ids(cityDay);
  assert.deepEqual(ids(cityDay.slice(1, 4)), [museum, market, park]);
  const moved = structuredClone(cityDay);
  moved[2].item.place.lat += 0.003;
  const now = ids(moved);
  assert.deepEqual([now[0], now[1], now[3]], [hotel, museum, park]);
  assert.notEqual(now[2], market);
});

test('a flight is no leg, the same place twice in a row is one stop, and items without a place or a time', () => {
  const items = [
    { path: '/plan/sfo.json', item: { title: 'Fly out', start: { at: '2026-11-25T08:00:00Z' }, place: { name: 'SFO', lat: 37.6213, lng: -122.379 } } },
    { path: '/plan/sfo2.json', item: { title: 'Lounge', start: { at: '2026-11-25T09:00:00Z' }, place: { name: 'SFO lounge', lat: 37.6215, lng: -122.3791 } } },
    { path: '/plan/hnd.json', item: { title: 'Land', start: { at: '2026-11-26T15:00:00Z' }, place: { name: 'Haneda', lat: 35.5494, lng: 139.7798 } } },
    { path: '/plan/note.json', item: { title: 'Pack', start: { at: '2026-11-24T08:00:00Z' } } },
    { path: '/plan/odd.json', item: { title: 'Odd', place: { name: 'Nowhere', lat: 'x', lng: 1 } } },
    { path: '/plan/later.json', item: { title: 'Some day', place: { name: 'Asakusa', lat: 35.7148, lng: 139.7967 } } },
  ];
  const plan = packPlan({ trip: { places: [' ', 3, 'Tokyo'] }, items });
  assert.deepEqual(plan.stops.map((s) => s.name), ['SFO', 'Haneda', 'Asakusa']);
  assert.equal(plan.parts.filter((p) => p.kind === 'osm' && p.km > 0).length, 1); // Haneda to Asakusa only
  assert.deepEqual(plan.names, ['Tokyo', 'SFO', 'Haneda', 'Asakusa']);
  assert.deepEqual(planStops([]), []);
  assert.deepEqual(packPlan({ trip: null, items: [] }).parts, []);
});

test('stops either side of the date line are joined the short way', () => {
  const items = [
    { path: '/plan/a.json', item: { title: 'A', start: { at: '2026-11-25T08:00:00Z' }, place: { name: 'Taveuni East', lat: -16.85, lng: 179.95 } } },
    { path: '/plan/b.json', item: { title: 'B', start: { at: '2026-11-25T10:00:00Z' }, place: { name: 'Taveuni West', lat: -16.95, lng: -179.95 } } },
  ];
  const along = packPlan({ trip: null, items }).parts.filter((p) => p.kind === 'osm' && p.km > 0);
  assert.equal(along.length, 1);
  assert.ok(along[0].kind === 'osm' && along[0].km < 30, 'about 23 km, not around the world');
});

test('a trip longer than a pack once held (100 OpenStreetMap parts, 100 Wikipedia parts) is planned whole: every stop, and the whole way between', () => {
  // A 21-day road trip's length: 46 stops, here 33 km apart, each leg one stretch with a Wikipedia part on the way.
  const items = Array.from({ length: 46 }, (_, k) => ({ path: `/plan/s${k}.json`, item: { title: `Stop ${k}`, start: { at: new Date(Date.UTC(2026, 10, 1) + k * 3_600_000).toISOString() }, place: { name: `Stop ${k}`, lat: 30 + k * 0.3, lng: -100 } } }));
  const short = packPlan({ trip: null, items });
  assert.equal(short.parts.filter((p) => p.kind === 'osm').length, 46 + 45);
  assert.equal(short.parts.filter((p) => p.kind === 'wikipedia').length, 46 + 45);
  // 300 stops about 29 km apart, eastward along the 30th parallel.
  const long = packPlan({ trip: null, items: Array.from({ length: 300 }, (_, k) => ({ path: `/plan/s${k}.json`, item: { title: `Stop ${k}`, start: { at: new Date(Date.UTC(2026, 10, 1) + k * 3_600_000).toISOString() }, place: { name: `Stop ${k}`, lat: 30, lng: -100 + k * 0.3 } } })) });
  assert.equal(long.parts.filter((p) => p.kind === 'osm').length, 300 + 299);
  assert.equal(long.parts.filter((p) => p.kind === 'wikipedia').length, 300 + 299);
  assert.equal(long.stops.length, 300);
  assert.equal(long.names.length, 300);
  assert.ok(!('cut' in long));
});

test('the estimate shown before downloading, from the measured sizes: 1,275 kB for Big Sur, as the panel says it, by 1024s', () => {
  const plan = packPlan({ trip: { places: ['Big Sur'] }, items: bigSur });
  assert.equal(likelyGuides(plan), 3);
  const n = estimate(wanted(plan, ['en']), likelyGuides(plan), ['en']);
  const km = plan.parts.reduce((sum, p) => sum + (p.kind === 'osm' ? p.km : 0), 0);
  assert.equal(n, Math.round(3 * SIZES.guide + km * SIZES.osmPerKm + 5 * SIZES.osmStop + 9 * SIZES.wikipedia));
  assert.equal(Math.round(n / 1024), 1275, String(n)); // 3 guides, 117 km of OpenStreetMap, 5 stops' places and 9 Wikipedia parts, at SIZES
  assert.equal(estimate([], 0, ['en']), 0);
  // Each size with its reason (plan.js): what the editions design measured on 2026-11-20, and a stop's places on 2026-12-28.
  assert.deepEqual({ ...SIZES }, { osmPerKm: 512, osmStop: 190 * 1024, wikipedia: 8 * 1024, wikiEdition: 11 * 1024, wikiMore: 12 * 1024, guide: 65 * 1024, guideEdition: 8 * 1024 });
});

test("each language listed adds one Wikipedia part to the estimate for every part, at another edition's size, and to its second stage, and each guide edition another edition's guide for every guide", () => {
  const plan = packPlan({ trip: { places: ['Big Sur'] }, items: bigSur });
  const guides = likelyGuides(plan);
  const n = estimate(wanted(plan, ['en']), guides, ['en']);
  const wiki = plan.parts.filter((p) => p.kind === 'wikipedia').length;
  assert.equal(wiki, 9);
  assert.equal(estimate(wanted(plan, ['ja', 'en']), guides, ['en']) - n, wiki * (SIZES.wikiEdition + SIZES.wikiMore));
  assert.equal(estimate(wanted(plan, ['zh', 'ja', 'en']), guides, ['en']) - n, wiki * (2 * SIZES.wikiEdition + 2 * SIZES.wikiMore));
  // Guides in Japanese and Chinese as well as English: two more of another edition's size for each.
  assert.equal(estimate(wanted(plan, ['en']), guides, ['ja', 'zh', 'en']) - n, 2 * guides * SIZES.guideEdition);
  // Only another edition's guides, for guides the pack has in English already: what "Download the rest" brings.
  assert.equal(estimate([], 4, ['ja']), 4 * SIZES.guideEdition);
});

test('the Wikivoyage titles a name may be under', () => {
  assert.deepEqual(guideTitles('Cambria, California'), ['Cambria, California', 'Cambria (California)']);
  assert.deepEqual(guideTitles('  Big   Sur '), ['Big Sur']);
  assert.deepEqual(guideTitles('  '), []);
});

test('fingerprints are short, steady and different', () => {
  assert.equal(hashId('osm 5000 36.3715,-121.9017'), hashId('osm 5000 36.3715,-121.9017'));
  assert.notEqual(hashId('a'), hashId('b'));
  assert.match(hashId('anything'), /^[0-9a-z]{1,11}$/);
});

test("planFor reads the trip's places and its plan folder, leaving out broken files and subfolders", async () => {
  const ws = new Workspace(createMemoryStore());
  await ensureBaseScopes(ws);
  const trip = await createTrip(ws, { title: 'Big Sur' });
  await ws.patch(trip, '/trip.json', { places: ['Big Sur'] }, { author: 'user' });
  await ws.write(trip, '/plan/nepenthe.json', fixture.plan.nepenthe, { author: 'user' });
  await ws.write(trip, '/plan/old/mcway.json', fixture.plan.mcway, { author: 'user' });
  await ws.write(trip, '/plan/broken.json', '{"title":', { author: 'user', type: 'text/plain' });
  const plan = await planFor(ws, trip);
  assert.deepEqual(plan.stops.map((s) => s.name), ['Nepenthe']);
  assert.deepEqual(plan.names, ['Big Sur', 'Nepenthe']);
});


test('a spot (plan ahead) is no pack stop: a day\'s parts are the same with and without its spots, so preparing a day adds no download of its own (plan ahead, §3)', () => {
  const at = (/** @type {any} */ x) => x.item.start?.at ?? '';
  const spots = [
    { path: '/plan/kestrel.json', item: { id: 'kestrel', title: 'Kestrel Bridge', kind: 'spot', fixed: false, start: { at: '2026-11-27T10:20:00-08:00', tz: 'America/Los_Angeles' }, place: { name: 'Kestrel Bridge', lat: 36.3, lng: -121.83 }, piece: 'Look left.' } },
    { path: '/plan/gull.json', item: { id: 'gull', title: 'Gull Point', kind: 'Spot' /* the kind table reads any case */, fixed: false, start: { at: '2026-11-27T13:10:00-08:00', tz: 'America/Los_Angeles' }, place: { name: 'Gull Point', lat: 35.9, lng: -121.47 } } },
  ];
  const withSpots = [...bigSur, ...spots].sort((a, b) => at(a).localeCompare(at(b)));
  assert.deepEqual(planStops(withSpots).map((s) => s.name), planStops(bigSur).map((s) => s.name));
  const a = packPlan({ trip: null, items: bigSur });
  const b = packPlan({ trip: null, items: withSpots });
  assert.deepEqual(b.parts, a.parts);
  assert.equal(b.key, a.key);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPack, packNamer, toLine } from '../../src/core/pack/read.js';
import { downloadPack, MANIFEST, pathOf, morePath, guideFile } from '../../src/core/pack/download.js';
import { planFor } from '../../src/core/pack/plan.js';
import { meters } from '../../src/core/live/geo.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { readingEditions } from '../../src/core/wiki.js';
import { packTrip, services, YUFUIN, YUFUIN_WIKI, yufuinStop, yufuinAnswer, INLAND, inlandAnswer } from './pack-kit.js';
import { readFile } from 'node:fs/promises';

test('meters from a point to a line, or to a point', () => {
  const east = /** @type {[number, number][]} */ ([[36, -121], [36, -120]]);
  assert.ok(Math.abs(toLine({ lat: 36.09, lng: -120.5 }, east) - 10_000) < 100, 'beside the middle');
  assert.ok(Math.abs(toLine({ lat: 36, lng: -119.9 }, east) - 9_000) < 100, 'past the end');
  assert.ok(toLine({ lat: 36, lng: -120.7 }, east) < 1, 'on it');
  assert.ok(Math.abs(toLine({ lat: 36.09, lng: -121 }, [[36, -121]]) - 10_000) < 100, 'a point');
});

test("a downloaded pack: what it covers, its places and pages, its guides by name, and live mode's names", async () => {
  const { ws, trip } = await packTrip();
  await downloadPack({ ws, scope: trip, ...services(), version: '1.0.0', editions: ['en'], gapMs: 0 });
  const pack = await loadPack(ws, trip);
  assert.ok(pack);
  assert.equal(pack.day, new Date().toISOString().slice(0, 10));
  const bixby = { lat: 36.3715, lng: -121.9017 };
  assert.equal(pack.covers(bixby, 1000), true);
  assert.equal(pack.covers(bixby, 6000), false);
  assert.equal(pack.touches({ lat: 36.30, lng: -121.83 }), true); // on the way
  assert.equal(pack.touches({ lat: 36.60, lng: -121.89 }), false); // Monterey
  assert.deepEqual(pack.places(bixby, 1000, ['sights']).map((r) => r[0]), ['Bixby Bridge Vista Point']);
  assert.deepEqual(pack.places(bixby, 1000, ['toilets']).map((r) => [r[0], r[1], r[5]]), [['', 'toilets', 'osm']]);
  const pages = pack.pages(bixby, 2000, ['en']);
  assert.deepEqual(pages.map((r) => r.slice(0, 2)), [['Bixby Creek Bridge', 'wikipedia article']]);
  assert.match(pages[0][6], /^Bixby Creek Bridge is a reinforced concrete .* https:\/\/en\.wikipedia\.org\/wiki\/Bixby_Creek_Bridge$/);
  assert.deepEqual((await pack.guide('big sur', ['en'])).map((p) => [p.edition, p.title]), [['en', 'Big Sur']]);
  assert.deepEqual(await pack.guide('Cambria', ['en']), [], 'no match without the bracket: online never makes it ("Georgia" is not "Georgia (country)"); a name held only under its bracketed title reads online');
  assert.equal((await pack.guide('Cambria (California)', ['en']))[0]?.title, 'Cambria (California)');
  assert.equal((await pack.guide('Cambria, California', ['en']))[0]?.title, 'Cambria (California)');
  assert.deepEqual(await pack.guide('Monterey', ['en']), []);
  assert.deepEqual(pack.name({ lat: 36.3715, lng: -121.9017 }, ['en']), { name: 'Bixby Creek Bridge', m: 0 });
  assert.equal(pack.name({ lat: 36.2203, lng: -121.7612 }, ['en'])?.name, 'Nepenthe (restaurant)'); // a restaurant is no place name; its article is
  assert.match(pack.pages({ lat: 36.2203, lng: -121.7612 }, 500, ['en'])[0][6], / https:\/\/en\.wikipedia\.org\/wiki\/Nepenthe_%28restaurant%29$/); // as pageUrl writes it
  assert.equal(pack.name({ lat: 36.5, lng: -121.95 }, ['en']), null);
  assert.equal(await loadPack(ws, trip), pack); // read once for each version of the manifest
});

test("a second stage's rows are read into the articles of their editions: each article's every held edition, its summary and address, in the order, joined; a broken row left out", async () => {
  const { ws, trip } = await packTrip();
  const at = [36.3715, -121.9017];
  const write = (/** @type {string} */ path, /** @type {any} */ v) => ws.write(trip, path, JSON.stringify(v), { author: 'system' });
  await write('/offline/osm/o1.json', { area: { points: [at], radius: 5000 }, rows: [] });
  // Japanese's list holds the bridge, English's Big Sur; the second stage holds English's bridge and Japanese's Big Sur, and Chinese's bridge.
  await write('/offline/wikipedia/w1.ja.json', { at, radius: 10000, pages: [['ビクスビー・クリーク橋', 36.3715, -121.9017, 'ビクスビー・クリーク橋は、ビッグ・サーにある橋。', 'Q1']] });
  await write('/offline/wikipedia/w1.json', { at, radius: 10000, pages: [['Big Sur', 36.2704, -121.8081, 'Big Sur is a rugged section of coast.', 'Q2']] });
  await write('/offline/wikipedia/w1.x.en.ja.zh.json', { at, pages: [
    ['Bixby Creek Bridge', 36.3715, -121.9017, 'Bixby Creek Bridge is an arch bridge in Big Sur.', 'Q1', 'en'],
    ['比克斯比溪橋', 36.3715, -121.9017, '比克斯比溪橋是大蘇爾的一座拱橋。', 'Q1', 'zh'],
    ['ビッグ・サー', 36.2704, -121.8081, 'ビッグ・サーはカリフォルニア州の海岸。', 'Q2', 'ja'],
    // Broken: no edition, no id, a number for a title.
    ['No edition', 36.3715, -121.9017, 'x', 'Q3'], ['No id', 36.3715, -121.9017, 'x', '', 'en'], [5, 36.3715, -121.9017, 'x', 'Q4', 'en']] });
  await write('/offline/pack.json', { format: 1, key: 'k', at: '2026-11-20T09:00:00.000Z', failed: [], stopped: false, bytes: 1, guides: [], voyage: ['en'],
    files: [{ id: 'o1', kind: 'osm', path: '/offline/osm/o1.json', bytes: 1, items: 0 }, { id: 'w1', kind: 'wikipedia', path: '/offline/wikipedia/w1.ja.json', bytes: 1, items: 1, edition: 'ja' },
      { id: 'w1', kind: 'wikipedia', path: '/offline/wikipedia/w1.json', bytes: 1, items: 1, edition: 'en' }, { id: 'w1', kind: 'wikipedia-editions', path: '/offline/wikipedia/w1.x.en.ja.zh.json', bytes: 1, items: 6 }] });
  const pack = /** @type {import('../../src/core/pack/read.js').Pack} */ (await loadPack(ws, trip));
  const bixby = { lat: 36.3715, lng: -121.9017 };
  const rows = pack.pages(bixby, 20_000, ['ja', 'zh', 'en']);
  assert.deepEqual(rows.map((r) => r[0]), ['ビクスビー・クリーク橋', 'ビッグ・サー']);
  assert.equal(rows[0][6], 'ビクスビー・クリーク橋は、ビッグ・サーにある橋。 https://ja.wikipedia.org/wiki/ビクスビー・クリーク橋 · 比克斯比溪橋是大蘇爾的一座拱橋。 https://zh.wikipedia.org/wiki/比克斯比溪橋 · Bixby Creek Bridge is an arch bridge in Big Sur. https://en.wikipedia.org/wiki/Bixby_Creek_Bridge');
  assert.equal(rows[1][6], 'ビッグ・サーはカリフォルニア州の海岸。 https://ja.wikipedia.org/wiki/ビッグ・サー · Big Sur is a rugged section of coast. https://en.wikipedia.org/wiki/Big_Sur');
  // Only the editions read: English alone, English's rows, from the lists or the stage.
  assert.deepEqual(pack.pages(bixby, 20_000, ['en']).map((r) => [r[0], r[6]]).sort(), [['Big Sur', 'Big Sur is a rugged section of coast. https://en.wikipedia.org/wiki/Big_Sur'], ['Bixby Creek Bridge', 'Bixby Creek Bridge is an arch bridge in Big Sur. https://en.wikipedia.org/wiki/Bixby_Creek_Bridge']]);
  assert.deepEqual(pack.articles(bixby, 20_000, ['en', 'ja']).map((a) => [a.title, a.also.map((x) => x.edition)]).sort(), [['Big Sur', ['ja']], ['Bixby Creek Bridge', ['ja']]]);
  // Live mode's name: the first edition's title.
  assert.equal(pack.name(bixby, ['zh', 'en'])?.name, '比克斯比溪橋');
});

test("an article in one stop's second stage and another stop's own list is where its own list says, though the stage's file came first (a list added to a pack that had its stages)", async () => {
  const { ws, trip } = await packTrip();
  const [here, there] = [{ lat: 35.71, lng: 139.8 }, { lat: 35.714, lng: 139.8 }]; // about 450 m
  const files = /** @type {[string, any, any][]} */ ([
    ['/offline/wikipedia/w1.json', { id: 'w1', kind: 'wikipedia', edition: 'en' }, { at: [here.lat, here.lng], pages: [['Old Garden', here.lat, here.lng, 'A garden.', 'Q1']] }],
    ['/offline/wikipedia/w1.x.en.ja.json', { id: 'w1', kind: 'wikipedia-editions' }, { at: [here.lat, here.lng], pages: [['旧庭園', here.lat, here.lng, '庭園。', 'Q1', 'ja']] }],
    ['/offline/wikipedia/w2.ja.json', { id: 'w2', kind: 'wikipedia', edition: 'ja' }, { at: [there.lat, there.lng], pages: [['旧庭園', there.lat, there.lng, '庭園。', 'Q1']] }],
  ]);
  for (const [path, , v] of files) await ws.write(trip, path, JSON.stringify(v), { author: 'system' });
  await ws.write(trip, MANIFEST, JSON.stringify({ format: 1, key: 'k', at: '2026-11-20T09:00:00.000Z', failed: [], stopped: false, bytes: 1, guides: [], voyage: ['en'], files: files.map(([path, f]) => ({ ...f, path, bytes: 1, items: 1 })) }), { author: 'system' });
  const pack = await loadPack(ws, trip);
  assert.deepEqual(pack?.pages(there, 1000, ['ja', 'en']).map((r) => [r[0], r[2]]), [['旧庭園', 0]]);
});

test('a broken pack is no pack, and a broken part is left out: never an error', async () => {
  const { ws, trip } = await packTrip();
  assert.equal(await loadPack(ws, trip), null);
  assert.equal(await loadPack(ws, null), null);
  await ws.write(trip, MANIFEST, '{"format":', { author: 'system', type: 'text/plain' });
  assert.equal(await loadPack(ws, trip), null);
  await downloadPack({ ws, scope: trip, ...services(), version: '1.0.0', editions: ['en'], gapMs: 0 });
  const m = /** @type {any} */ (await ws.readJSON(trip, MANIFEST));
  const osm = m.files.filter((/** @type {any} */ f) => f.kind === 'osm');
  await ws.write(trip, osm[0].path, '{"area":', { author: 'user', type: 'text/plain' });
  await ws.write(trip, osm[1].path, { area: { points: 'x', radius: 5000 }, rows: [] }, { author: 'user' });
  await ws.write(trip, osm[2].path, { area: { points: [[36.3, -121.85]], radius: 3000 }, rows: [['n9', 'Odd', 'viewpoint', 'x', 1, '', 'sights'], ['n10', 'Fine', 'viewpoint', 36.3, -121.85, '', 'sights']] }, { author: 'user' });
  await ws.patch(trip, MANIFEST, { at: '2026-10-17T00:00:00.000Z' }, { author: 'system' });
  const pack = await loadPack(ws, trip);
  assert.ok(pack);
  assert.deepEqual(pack.places({ lat: 36.3, lng: -121.85 }, 1000, ['sights']).map((r) => r[0]), ['Fine']);
  await ws.write(trip, m.guides.find((/** @type {any} */ g) => g.title === 'Big Sur').path, 'not json', { author: 'user', type: 'text/plain' });
  assert.deepEqual(await pack.guide('Big Sur', ['en']), [{ edition: 'en', title: 'Big Sur', text: '' }], 'the guide, with no text: the tool reads it online');
});

test("a part Overpass cut off at its 3000 places doesn't count as covering: nearby asks online there, and uses it only when offline (C1)", async () => {
  const { ws, trip } = await packTrip();
  const many = Array.from({ length: 3000 }, (_, i) => ({ type: 'node', id: 1000 + i, lat: 36.3715 + (i % 50) / 1e4, lon: -121.9017 + Math.floor(i / 50) / 1e4, tags: { name: `Place ${i}`, amenity: 'cafe' } }));
  // Every part that reaches Bixby is cut off there: the stop's and the way's.
  await downloadPack({ ws, scope: trip, ...services({ overpass: (url, init) => (decodeURIComponent(String(init?.body)).includes('36.3715') ? { elements: many } : { elements: [] }) }), version: '1.0.0', editions: ['en'], gapMs: 0 });
  const pack = await loadPack(ws, trip);
  assert.ok(pack);
  const bixby = { lat: 36.3715, lng: -121.9017 };
  assert.equal(pack.covers(bixby, 1000), false);
  assert.equal(pack.touches(bixby), true);
  assert.equal(pack.covers({ lat: 36.2213, lng: -121.7567 }, 1000), true); // Nepenthe's part is whole
});

test('how far round a point the pack holds every place: a whole part to its edge, a cut one as far as it says, and an old cut part, or one that says something else, nowhere', async () => {
  const { ws, trip } = await packTrip();
  const at = /** @type {[number, number]} */ ([36.3715, -121.9017]);
  const north = (/** @type {number} */ m) => ({ lat: at[0] + m / 111_195, lng: at[1] });
  /** The pack with one part, of what a download wrote of a cut. @param {object} said */
  const packWith = async (said) => {
    await ws.write(trip, '/offline/osm/o1.json', JSON.stringify({ area: { points: [at], radius: 5000 }, rows: [], ...said }), { author: 'system' });
    return /** @type {import('../../src/core/pack/read.js').Pack} */ (await loadPack(ws, trip));
  };
  const city = await packWith({ cut: true, whole: 1010 });
  assert.deepEqual([0, 100, 1000, 1200].map((m) => Math.round(city.wholeTo(north(m)))), [1010, 910, 10, 0]);
  assert.deepEqual([city.covers(north(0), 1000), city.covers(north(100), 900), city.covers(north(0), 50)], [false, false, false], 'a part that was cut never answers alone');
  assert.equal(city.touches(north(4000)), true, 'it still reaches as far as it asked');
  const middle = await packWith({ cut: true, whole: 5000 });
  assert.deepEqual([Math.round(middle.wholeTo(north(1000))), middle.covers(north(1000), 100)], [4000, false], 'not even one whole to its edge');
  const town = await packWith({});
  assert.deepEqual([Math.round(town.wholeTo(north(1000))), town.covers(north(1000), 3900), town.covers(north(1000), 4100)], [4000, true, false]);
  for (const said of [{ cut: true }, { cut: true, whole: '1010' }, { cut: true, whole: null }]) {
    const old = await packWith(said);
    assert.deepEqual([old.wholeTo(north(0)), old.covers(north(0), 50), old.touches(north(0))], [0, false, true], JSON.stringify(said));
  }
});

test("without a connection, at each stop of a day in a city, the pack has that stop's own nearest 20 articles, not the first stop's alone", async () => {
  // An article every 60 m, so 20 reach about 150 m; the stops are 120 m, 780 m and 2.8 km from the first.
  const at = { lat: 39.1, lng: -94.58 };
  const city = Array.from({ length: 60 * 9 }, (_, k) => ({ title: `Article ${k}`, lat: at.lat + (60 * (Math.floor(k / 9) - 6) + 7) / 111_195, lon: at.lng + (60 * ((k % 9) - 4) + 11) / (111_195 * Math.cos((at.lat * Math.PI) / 180)) }));
  const nearest = (/** @type {{ lat: number, lng: number }} */ p) => [...city].sort((a, b) => meters(p, { lat: a.lat, lng: a.lon }) - meters(p, { lat: b.lat, lng: b.lon })).slice(0, 20);
  const wikipedia = (/** @type {string} */ url) => {
    const [lat, lng] = String(new URL(url).searchParams.get('ggscoord')).split('|').map(Number);
    return { query: { pages: nearest({ lat, lng }).map(({ title, lat, lon }) => ({ title, coordinates: [{ lat, lon }], extract: `${title}: what it is.` })) } };
  };
  const stops = [39.1, 39.1011, 39.107, 39.1252].map((lat) => ({ lat, lng: at.lng }));
  const { ws, trip } = await packTrip(Object.fromEntries(stops.map((p, k) => [`/plan/s${k}.json`, { id: `s${k}`, title: `Stop ${k}`, fixed: false, start: { at: `2026-11-27T1${k}:00:00Z`, tz: 'America/Chicago' }, place: { name: `Stop ${k}`, ...p } }])));
  await downloadPack({ ws, scope: trip, ...services({ overpass: () => ({ elements: [] }), wikipedia }), version: '1.0.0', editions: ['en'], gapMs: 0 });
  const pack = await loadPack(ws, trip);
  for (const [k, p] of stops.entries()) {
    const held = new Set(pack?.pages(p, 1000, ['en']).map((r) => r[0]));
    assert.deepEqual(nearest(p).filter((a) => !held.has(a.title)).map((a) => a.title), [], `at stop ${k}`);
  }
});

test('meters to a line across the date line: the short way, as the plan joins the stops', () => {
  const line = /** @type {[number, number][]} */ ([[-17, 179.8], [-17, -179.8]]); // Fiji's 180th meridian, 0.4° wide
  assert.ok(toLine({ lat: -17, lng: 179.99 }, line) < 50);
  assert.ok(toLine({ lat: -17, lng: -179.95 }, line) < 50);
  assert.ok(Math.abs(toLine({ lat: -16.99, lng: 180 }, line) - 1106) < 20);
  assert.ok(toLine({ lat: -17, lng: 0 }, line) > 10_000_000);
});

test("a summary is cut to about as much as 200 characters of English say, after a mark where its text has no spaces: Japanese and Chinese are not cut at their first word", async () => {
  const saved = async (/** @type {string} */ name) => JSON.parse(await readFile(new URL(`../fixtures/places/${name}`, import.meta.url), 'utf8')).query.pages;
  const [ja, zh, en] = await Promise.all(['wiki-pack-yufuin-ja.json', 'wiki-pack-shilin-zh.json', 'wiki-pack-yufuin-en.json'].map(saved));
  const text = (/** @type {any[]} */ pages, /** @type {string} */ title) => String(pages.find((p) => p.title === title).extract).trim();
  const at = { lat: 33.2627, lng: 131.3553 };
  const summaries = /** @type {[string, string][]} */ ([
    ['士林區', text(zh, '士林區')], // 272 characters, one space, at 174
    ['湯布院病院', text(ja, '地域医療機能推進機構湯布院病院')], // 110, none
    ['由布院', `由布院温泉 ${text(ja, '由布院温泉').slice(5)}${text(ja, '由布院駅')}`], // a space after its first word only
    ['Jupiter', text(en, 'Jupiter (roller coaster)')], // English, 404
    ['Mixed', `${'word '.repeat(36)}ジュピター ${'word '.repeat(30)}`], // English with kana at 180: 10 more to count, so one word less than by code units
  ]);
  const { ws, trip } = await packTrip();
  await ws.write(trip, '/offline/osm/o1.json', JSON.stringify({ area: { points: [[at.lat, at.lng]], radius: 5000 }, rows: [] }), { author: 'system' });
  await ws.write(trip, '/offline/wikipedia/w1.json', JSON.stringify({ at: [at.lat, at.lng], radius: 10000, pages: summaries.map(([title, s], k) => [title, at.lat, at.lng + k / 1e4, s]) }), { author: 'system' });
  await ws.write(trip, MANIFEST, JSON.stringify({ format: 1, key: 'k', at: '2026-11-19T09:00:00.000Z', failed: [], full: false, stopped: false, bytes: 1, places: 0, summaries: 5, guides: [],
    files: [{ id: 'o1', kind: 'osm', path: '/offline/osm/o1.json', bytes: 1, items: 0, at: 1 }, { id: 'w1', kind: 'wikipedia', path: '/offline/wikipedia/w1.json', bytes: 1, items: 5, at: 1 }] }), { author: 'system' });
  const pack = /** @type {import('../../src/core/pack/read.js').Pack} */ (await loadPack(ws, trip));
  const cut = Object.fromEntries(pack.pages(at, 1000, ['en']).map((r) => [r[0], String(r[6]).replace(/ https:\/\/\S+$/, '')]));
  const weight = (/** @type {string} */ s) => [...s].reduce((n, c) => n + (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc]/u.test(c) ? 2 : 1), 0);
  for (const name of ['士林區', '湯布院病院', '由布院']) {
    // As much as 200 English characters, at a mark: 192, 160 and 167, counting a CJK character as 2.
    assert.ok(weight(cut[name]) <= 201 && weight(cut[name]) > 150, `${name}: ${cut[name]}`);
    assert.match(cut[name], /[、。，；！？]…$/u, `${name}: after a mark`);
  }
  assert.ok(cut['由布院'].startsWith('由布院温泉 （ゆふいんおんせん）は、'));
  // English is cut as before: at its last space within 200 characters, a kana counting 2, the long-vowel mark ー too (the ジュピター in it), not by code units.
  const expected = (/** @type {string} */ text) => {
    const t = text.replace(/\s+/g, ' ');
    let room = 200;
    let end = 0;
    for (const c of t) {
      room -= weight(c);
      if (room < 0) break;
      end += c.length;
    }
    return `${t.slice(0, end).replace(/\s+\S*$/, '')}…`;
  };
  assert.equal(cut.Jupiter, expected(summaries[3][1]));
  assert.equal(cut.Mixed, expected(summaries[4][1]));
  assert.notEqual(cut.Mixed, `${summaries[4][1].slice(0, 200).replace(/\s+\S*$/, '')}…`, 'a cut by code units would end at another space');
});

test("a language taken off the list is no more read, though its files stay until the next download, which removes them; put back, it is read again", async () => {
  const { ws, trip } = await packTrip({ '/plan/yufuin.json': yufuinStop('Yufuin Station', INLAND, 1) });
  const net = () => services({ overpass: () => ({ elements: [] }), wikipedia: (url) => inlandAnswer(url) });
  await updateAppSettings(ws, { languages: { spoken: ['ja'], answer: 'follow' } });
  // The editions as the app reads them from the settings, as the keeper hands them to the download.
  await downloadPack({ ws, scope: trip, ...net(), version: '1.0.0', editions: await readingEditions(ws, 'en-US'), gapMs: 0 });
  const part = /** @type {any} */ ((await planFor(ws, trip)).parts.find((p) => p.kind === 'wikipedia'));
  const wikipediaFiles = async () => (await ws.list(trip, '/offline/')).map((f) => f.path).filter((path) => path.includes('/wikipedia/')).sort();
  assert.deepEqual(await wikipediaFiles(), [pathOf(part, 'ja'), pathOf(part), morePath(part, ['ja', 'en'])].sort());
  const town = { lat: 33.26442, lng: INLAND.lng + 0.00028 };
  const named = async () => {
    const pack = /** @type {import('../../src/core/pack/read.js').Pack} */ (await loadPack(ws, trip));
    return { name: pack.name(town, await readingEditions(ws, 'en-US'))?.name, titles: pack.pages(town, 10_000, await readingEditions(ws, 'en-US')).map((r) => r[0]) };
  };
  // 湯布院町 is a Japanese article alone: English Wikipedia names another place at its point.
  const withJapanese = await named();
  assert.equal(withJapanese.name, '湯布院町');
  assert.ok(withJapanese.titles.includes('湯布院町'));
  // Japanese taken off the list: the files stay, and are no more read.
  await updateAppSettings(ws, { languages: { spoken: ['en'], answer: 'follow' } });
  assert.deepEqual(await wikipediaFiles(), [pathOf(part, 'ja'), pathOf(part), morePath(part, ['ja', 'en'])].sort(), 'the files stay');
  const english = await named();
  assert.equal(english.name, 'Yufuin Onsen');
  assert.ok(!english.titles.includes('湯布院町'));
  assert.deepEqual([...english.titles].sort(), YUFUIN_WIKI.en.query.pages.map((/** @type {any} */ p) => p.title).sort(), "English Wikipedia's articles, none of Japanese's");
  // Put back before any download: read again.
  await updateAppSettings(ws, { languages: { spoken: ['ja'], answer: 'follow' } });
  assert.equal((await named()).name, '湯布院町');
  // The next download with Japanese off the list removes its files.
  await updateAppSettings(ws, { languages: { spoken: ['en'], answer: 'follow' } });
  await downloadPack({ ws, scope: trip, ...net(), version: '1.0.0', editions: await readingEditions(ws, 'en-US'), gapMs: 0 });
  assert.deepEqual(await wikipediaFiles(), [pathOf(part)]);
});

test("a guide in several editions: found by its English title or a name that led to it, never by its title in an edition, which the download never asked; read in the editions given, in their order, the text empty where the file is missing or broken", async () => {
  const { ws, trip } = await packTrip();
  // Each edition's file sits by the guide's English title, as guideFile says.
  const en = guideFile('Cambria (California)').path;
  const ja = guideFile('Cambria (California)', 'ja').path;
  const zh = guideFile('Cambria (California)', 'zh').path;
  await ws.write(trip, en, JSON.stringify({ title: 'Cambria (California)', text: 'Cambria is a town.' }), { author: 'system' });
  await ws.write(trip, ja, JSON.stringify({ title: 'カンブリア', text: 'カンブリアは海辺の町。' }), { author: 'system' });
  await ws.write(trip, zh, 'not json', { author: 'system', type: 'text/plain' });
  await ws.write(trip, MANIFEST, JSON.stringify({ format: 1, key: 'k', at: '2026-11-20T09:00:00.000Z', failed: [], stopped: false, bytes: 1, voyage: ['en', 'ja', 'zh'],
    files: [en, ja, zh].map((path) => ({ id: 'g1', kind: 'wikivoyage', path, bytes: 1, items: 1 })),
    guides: [{ title: 'Cambria (California)', asked: ['Cambria Pines Lodge'], path: en, also: [{ edition: 'ja', title: 'カンブリア' }, { edition: 'zh', title: '坎布里亞' }] }] }), { author: 'system' });
  const pack = /** @type {import('../../src/core/pack/read.js').Pack} */ (await loadPack(ws, trip));
  const parts = async (/** @type {string} */ name, /** @type {string[]} */ editions) => (await pack.guide(name, editions)).map((p) => `${p.edition} ${p.title} ${p.text}`);
  for (const name of ['Cambria (California)', 'cambria (california)', 'Cambria Pines Lodge']) {
    assert.deepEqual(await parts(name, ['ja', 'zh', 'en']), ['ja カンブリア カンブリアは海辺の町。', 'zh 坎布里亞 ', 'en Cambria (California) Cambria is a town.'], name);
  }
  // In this manifest the guide's `asked` names only Cambria Pines Lodge (the download that wrote it never asked these two titles), so the pack holds no guide by them: online they are asked of English first, and the tool reads them.
  for (const name of ['カンブリア', '坎布里亞']) assert.deepEqual(await parts(name, ['ja', 'zh', 'en']), [], name);
  assert.deepEqual(await parts('Cambria (California)', ['en', 'ja']), ['en Cambria (California) Cambria is a town.', 'ja カンブリア カンブリアは海辺の町。'], 'in the order given');
  assert.deepEqual(await parts('Cambria (California)', ['en']), ['en Cambria (California) Cambria is a town.'], 'an edition not given is not read');
  assert.deepEqual(await parts('Cambria', ['en']), [], 'not without its bracket: online never matches so, and the tool reads the name online');
  assert.deepEqual(await parts('Cambria Pines Lodge', ['de']), [], 'none held in the editions given');
  assert.deepEqual(await parts('Monterey', ['ja', 'en']), []);
});

test("a name is one guide's alone: the first kind of match that finds any, and never a name without its bracket, which online English answers with its list (Georgia)", async () => {
  const { ws, trip } = await packTrip();
  const guide = (/** @type {string} */ title, /** @type {string[]} */ asked, /** @type {{ edition: string, title: string }[]} */ also = []) => ({ title, asked, path: guideFile(title).path, also });
  const guides = [guide('Georgia (country)', ['ジョージア'], [{ edition: 'ja', title: 'ジョージア' }]), guide('Georgia (U.S. state)', ['Peach State']), guide('Cambria (California)', ['Georgia, Cambria'])];
  for (const g of guides) await ws.write(trip, g.path, JSON.stringify({ title: g.title, text: `${g.title} text` }), { author: 'system' });
  await ws.write(trip, guideFile('Georgia (country)', 'ja').path, JSON.stringify({ title: 'ジョージア', text: 'ジョージアの本文' }), { author: 'system' });
  const manifest = { format: 1, key: 'k', at: '2026-11-20T09:00:00.000Z', failed: [], stopped: false, bytes: 1, voyage: ['en', 'ja'], files: [], guides };
  await ws.write(trip, MANIFEST, JSON.stringify(manifest), { author: 'system' });
  const read = async (/** @type {string} */ name) => ((await (/** @type {import('../../src/core/pack/read.js').Pack} */ (await loadPack(ws, trip))).guide(name, ['ja', 'en'])).map((p) => `${p.edition} ${p.title}`));
  assert.deepEqual(await read('Georgia'), [], 'the country or the state: neither (online, English lists them)');
  assert.deepEqual(await read('Georgia (country)'), ['ja ジョージア', 'en Georgia (country)'], 'by its title');
  assert.deepEqual(await read('Peach State'), ['en Georgia (U.S. state)'], 'by a name that led to it');
  assert.deepEqual(await read('ジョージア'), ['ja ジョージア', 'en Georgia (country)'], 'by a name that led to it (here also its title in Japanese): one guide, not a part of each');
  // Only the country held: "Georgia" is still not its name, as online English answers it with the list of places: the pack agrees, and the tool reads it online.
  await ws.write(trip, MANIFEST, JSON.stringify({ ...manifest, guides: [guides[0]] }), { author: 'system' });
  assert.deepEqual(await read('Georgia'), []);
  // A name that is the title of one guide and a name that led to another: the title wins, never both.
  await ws.write(trip, MANIFEST, JSON.stringify({ ...manifest, guides: [guide('Peach State', ['Georgia, Cambria']), guide('Georgia, Cambria', [])] }), { author: 'system' });
  await ws.write(trip, guideFile('Peach State').path, JSON.stringify({ title: 'Peach State', text: 'Peach State text' }), { author: 'system' });
  await ws.write(trip, guideFile('Georgia, Cambria').path, JSON.stringify({ title: 'Georgia, Cambria', text: 'Georgia, Cambria text' }), { author: 'system' });
  assert.deepEqual(await read('Georgia, Cambria'), ['en Georgia, Cambria']);
});

test("a guide only an edition has: found by a name that led to it alone, never by its own title or its linked title when the download never asked them; read in the editions given, in their order; none while its edition isn't read", async () => {
  const { ws, trip } = await packTrip();
  const ja = guideFile('ja:みどり市', 'ja').path;
  const zh = guideFile('ja:みどり市', 'zh').path;
  await ws.write(trip, ja, JSON.stringify({ title: 'みどり市', text: 'みどり市は群馬県の市。' }), { author: 'system' });
  await ws.write(trip, zh, JSON.stringify({ title: '綠市', text: '綠市是群馬縣的城市。' }), { author: 'system' });
  const own = { edition: 'ja', title: 'みどり市', asked: ['みどり市', 'Midori'], path: ja, also: [{ edition: 'zh', title: '綠市' }] };
  const write = (/** @type {any} */ g) => ws.write(trip, MANIFEST, JSON.stringify({ format: 1, key: 'k', at: '2026-12-15T09:00:00.000Z', failed: [], stopped: false, bytes: 1, voyage: ['en', 'ja', 'zh'],
    files: [ja, zh].map((path) => ({ id: 'g1', kind: 'wikivoyage', path, bytes: 1, items: 1 })), guides: [], editionOnly: [g] }), { author: 'system' });
  await write(own);
  // Each part with its text, read from the file of its own edition and key.
  const parts = async (/** @type {string} */ name, /** @type {string[]} */ editions) => (await (/** @type {import('../../src/core/pack/read.js').Pack} */ (await loadPack(ws, trip))).guide(name, editions)).map((p) => `${p.edition} ${p.title} ${p.text}`);
  const JA = 'ja みどり市 みどり市は群馬県の市。';
  const ZH = 'zh 綠市 綠市是群馬縣的城市。';
  assert.deepEqual(await parts('みどり市', ['ja', 'zh', 'en']), [JA, ZH]);
  assert.deepEqual(await parts('midori', ['zh', 'ja', 'en']), [ZH, JA], 'any name that led to it, in the order given');
  assert.deepEqual(await parts('綠市', ['ja', 'zh', 'en']), [], 'its Chinese title was never asked');
  assert.deepEqual(await parts('みどり市', ['zh', 'en']), [], 'Japanese not read: passed over');
  // Reached by another name: its own title is no name of it (the download asked the wikis the names that led to it; online, English is asked that title first).
  await write({ ...own, asked: ['Midori'] });
  assert.deepEqual(await parts('みどり市', ['ja', 'zh', 'en']), []);
  assert.deepEqual(await parts('Midori', ['ja', 'zh', 'en']), [JA, ZH]);
});

test("a name English's guide was asked by is English's; an edition's own guide titled so answers only through its own names, and a name that is only a title in an edition answers nothing (Granada for a Spanish reader whose trip names Grenada: the city online, never the pack's Grenada)", async () => {
  const { ws, trip } = await packTrip();
  const put = (/** @type {{ path: string }} */ f, /** @type {string} */ text) => ws.write(trip, f.path, JSON.stringify({ title: 'a title', text }), { author: 'system' });
  await put(guideFile('Grenada'), 'Grenada en');
  await put(guideFile('Grenada', 'es'), 'Granada es');
  await put(guideFile('X Lodge'), 'X Lodge en');
  await put(guideFile('es:X', 'es'), 'X es');
  await put(guideFile('es:X'), 'English slot of the key es:X: no guide reads it');
  await ws.write(trip, MANIFEST, JSON.stringify({ format: 1, key: 'k', at: '2026-12-15T09:00:00.000Z', failed: [], stopped: false, bytes: 1, voyage: ['en', 'es'], files: [],
    guides: [{ title: 'Grenada', asked: ['Grenada'], path: guideFile('Grenada').path, also: [{ edition: 'es', title: 'Granada' }] }, { title: 'X Lodge', asked: ['X'], path: guideFile('X Lodge').path, also: [] }],
    editionOnly: [{ edition: 'es', title: 'X', asked: ['Y'], path: guideFile('es:X', 'es').path, also: [] }] }), { author: 'system' });
  const read = async (/** @type {string} */ name) => (await (/** @type {import('../../src/core/pack/read.js').Pack} */ (await loadPack(ws, trip))).guide(name, ['es', 'en'])).map((p) => `${p.edition} ${p.title} ${p.text}`);
  assert.deepEqual(await read('Granada'), [], "Spanish's title for Grenada: the pack has no guide by it, and the tool asks English, whose Granada is the city");
  assert.deepEqual(await read('Grenada'), ['es Granada Granada es', 'en Grenada Grenada en']);
  assert.deepEqual(await read('X'), ['en X Lodge X Lodge en'], "English's, by the name that led to it, not Spanish's own X");
  assert.deepEqual(await read('Y'), ['es X X es']);
});

test("what the pack lacks, from its manifest alone: whether a Wikipedia part holds no second stage for exactly the editions read, or no list of one of them, by part and edition; never under English alone, and no edition's name is built (Cantonese has none)", async () => {
  const { ws, trip } = await packTrip();
  const list = (/** @type {string} */ edition, /** @type {string} */ id) => ({ id, kind: 'wikipedia', path: `/offline/wikipedia/${id}.${edition}.json`, bytes: 1, items: 1, edition });
  const stage = (/** @type {string} */ id, /** @type {string[]} */ editions) => ({ id, kind: 'wikipedia-editions', path: morePath(/** @type {any} */ ({ id }), editions), bytes: 1, items: 0 });
  /** The pack a manifest of these files makes, asked what it lacks of the editions read. @param {any[]} files @param {string[]} editions */
  const lacks = async (files, editions) => {
    await ws.write(trip, MANIFEST, JSON.stringify({ format: 1, key: 'k', at: '2026-11-20T09:00:00.000Z', failed: [], stopped: false, bytes: 1, guides: [], files }), { author: 'system' });
    return /** @type {import('../../src/core/pack/read.js').Pack} */ (await loadPack(ws, trip)).lacks(editions);
  };
  const two = ['ja', 'en'];
  const w = [list('ja', 'w1'), list('en', 'w1'), list('ja', 'w2'), list('en', 'w2')];
  // Whole: every part's stage for exactly the editions read.
  assert.equal(await lacks([...w, stage('w1', two), stage('w2', two)], two), false);
  // English alone: no stage is wanted, however old the pack, and an edition-less list (a pack from before editions) is English's.
  assert.equal(await lacks([{ ...list('en', 'w1'), edition: undefined }], ['en']), false);
  assert.equal(await lacks(w, ['en']), false);
  // A pack from before the stage; one part without its stage; an edition-less list read with Japanese listed.
  assert.equal(await lacks(w, two), true);
  assert.equal(await lacks([...w, stage('w1', two)], two), true);
  assert.equal(await lacks([{ ...list('en', 'w1'), edition: undefined }], two), true);
  // A stage for other editions is no stage for these: a language added, or taken off, with no download after.
  const three = ['ja', 'zh', 'en'];
  assert.equal(await lacks([...w, stage('w1', two), stage('w2', two)], three), true);
  assert.equal(await lacks([...w, stage('w1', three), stage('w2', three)], two), true);
  assert.equal(await lacks([...w, list('zh', 'w1'), list('zh', 'w2'), stage('w1', three), stage('w2', three)], three), false);
  // Chinese's list in one part only (the download stopped part-way): no stage for the three there or anywhere.
  assert.equal(await lacks([...w, list('zh', 'w1'), stage('w1', two), stage('w2', two)], three), true);
  // A part with no list in any edition (they all failed) holds nothing to leave out: it does not count, and a part with one edition's list does.
  assert.equal(await lacks([list('ja', 'w1'), list('en', 'w1'), stage('w1', two)], two), false);
  assert.equal(await lacks([list('ja', 'w1'), list('en', 'w1'), stage('w1', two), list('en', 'w2')], two), true);
  // No Wikipedia file at all (Wikimedia down for the whole download): nothing is listed from it, so nothing is lacking.
  assert.equal(await lacks([{ id: 'o1', kind: 'osm', path: '/offline/osm/o1.json', bytes: 1, items: 0 }], two), false);
  assert.equal(await lacks([], two), false);
  // Cantonese's edition is zh-yue: no list of it, and no name is built to throw.
  assert.equal(await lacks([...w, stage('w1', two), stage('w2', two)], ['ja', 'zh-yue', 'en']), true);
  // A stage for exactly the editions read over a part with no list of one of them: a language taken off and put back between downloads (its lists went
  // as no longer wanted, the stages made for it were kept for the editions still read), or one list lost since. The stage doesn't say its lists are
  // there, so the lists are read for themselves, by part and edition: English's, here, named `<id>.en.json`, which no path rule would find.
  assert.equal(await lacks([list('en', 'w1'), list('en', 'w2'), stage('w1', two), stage('w2', two)], two), true, "Japanese's lists gone");
  assert.equal(await lacks([list('ja', 'w1'), list('en', 'w1'), list('en', 'w2'), stage('w1', two), stage('w2', two)], two), true, "Japanese's list gone in one part");
  assert.equal(await lacks([list('ja', 'w1'), list('en', 'w2'), stage('w1', two), stage('w2', two)], two), true, 'each part lacks a list the other holds: no list of another part stands for it');
  assert.equal(await lacks([list('ja', 'w1'), list('en', 'w1'), list('ja', 'w2'), stage('w1', two), stage('w2', two)], two), true, "English's list gone in one part");
  // An edition-less list is English's, and counts as such.
  assert.equal(await lacks([{ ...list('en', 'w1'), edition: undefined }, list('ja', 'w1'), stage('w1', two)], two), false);
  // Under English alone, and with no Wikipedia list left, there is nothing to leave an edition out of.
  assert.equal(await lacks([list('ja', 'w1'), stage('w1', two)], ['en']), false);
  assert.equal(await lacks([stage('w1', two), stage('w2', two)], two), false);
});

test("a name annai shows is never the place's own edition's title: an English reader near an article only Japanese has is told no name, by the pack, by the journey's namer and by the keeper's, though nearby lists it", async () => {
  const { ws, trip } = await packTrip({ '/plan/yufuin.json': yufuinStop('Yufuin Station', YUFUIN, 1) });
  await updateAppSettings(ws, { languages: { spoken: ['en'], answer: 'follow' } });
  await downloadPack({ ws, scope: trip, ...services({ overpass: () => ({ elements: [] }), wikipedia: (url) => yufuinAnswer(url) }), version: '1.0.0', editions: ['en'], gapMs: 0 });
  const pack = /** @type {import('../../src/core/pack/read.js').Pack} */ (await loadPack(ws, trip));
  const point = (/** @type {any} */ p) => ({ lat: p.coordinates[0].lat, lng: p.coordinates[0].lon });
  // A Japanese article with no English one within the 500 m a name reaches.
  const alone = YUFUIN_WIKI.ja.query.pages.find((/** @type {any} */ j) => YUFUIN_WIKI.en.query.pages.every((/** @type {any} */ e) => meters(point(j), point(e)) > 1000));
  assert.ok(alone, 'the saved answers hold one');
  assert.equal(pack.pages(point(alone), 100, ['en'])[0][0], alone.title, 'nearby has it, by its own title');
  assert.equal(pack.name(point(alone), ['en']), null);
  assert.equal((await packNamer(ws, trip, 'en-US'))(point(alone)), null);
  // Where English has an article too, English's.
  assert.equal(pack.name({ lat: 33.2626, lng: 131.3551 }, ['en'])?.name, 'Yufuin Station');
});

test("what the pack lacks is asked by each part's own point, which its list's file holds: English alone in Japan lacks Japanese, and in the United States nothing", async () => {
  const { ws, trip } = await packTrip();
  /** A pack of English's list alone at a point. @param {[number, number] | undefined} at */
  const lacks = async (at) => {
    await ws.write(trip, '/offline/wikipedia/w1.json', JSON.stringify({ ...(at ? { at } : {}), radius: 10000, pages: [] }), { author: 'system' });
    await ws.write(trip, MANIFEST, JSON.stringify({ format: 1, key: String(at), at: '2026-12-24T09:00:00.000Z', failed: [], stopped: false, bytes: 1, guides: [], files: [{ id: 'w1', kind: 'wikipedia', path: '/offline/wikipedia/w1.json', bytes: 1, items: 0, edition: 'en' }] }), { author: 'system' });
    return /** @type {import('../../src/core/pack/read.js').Pack} */ (await loadPack(ws, trip)).lacks(['en']);
  };
  assert.equal(await lacks([YUFUIN.lat, YUFUIN.lng]), true);
  assert.equal(await lacks([INLAND.lat, INLAND.lng]), false);
  assert.equal(await lacks(undefined), false, "a file that says no point: the traveller's editions alone");
});

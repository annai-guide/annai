#!/usr/bin/env node
// Writes src/core/place-editions.js, the grid that says which Wikipedia editions are a place's own (dev only, run by hand):
//   node scripts/place-editions.mjs <ne_10m_admin_1_states_provinces.zip> <ne_10m_admin_0_disputed_areas.zip> [<ne_10m_populated_places_simple.zip>]
// All are Natural Earth's (naturalearthdata.com, 1:10m cultural vectors, 5.1.1, "in the public domain"), downloaded by hand and not committed.
// Which languages a region has is scripts/place-editions.tsv, the judgements, one line each. This script only lays them on the shapes:
//   - Each degree of latitude and longitude is a cell, and has the languages of every region with any land in it: near a border both sides' are read, and
//     a town beside a border never has its neighbour's alone (Narva, Vientiane, Ceuta).
//   - An area Natural Earth lists as claimed by more than one side gives every cell it touches every side's language, or none where nobody lives (the
//     table's promise).
//   - A cell with no land has none. (Filled from its neighbours, the grid would be about 1.6 KB smaller, but the South China Sea would then hold one
//     claimant's language alone.)
// It stops when a country has no line, or a line matches nothing. It prints what each claimed area's cells hold and, given Natural Earth's towns, each
// town whose cell lacks its own country's languages.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readZip } from '../src/core/zip.js';

/** Lines a degree on which a shape's inside is looked for: 5.6 km apart at most. Its outline's own points count too, so no island is too small. */
const LINES = 20;

/**
 * A shapefile's records: its table's columns as text, and its shape's rings, flat [x, y, x, y, …].
 * @param {string} path a zip @returns {Promise<{ row: (column: string) => string, rings: Float64Array[] }[]>}
 */
async function shapes(path) {
  const zip = await readZip(new Uint8Array(await readFile(path)));
  const file = (/** @type {string} */ ending) => {
    const name = [...zip.keys()].find((n) => n.endsWith(ending));
    if (!name) throw new Error(`${path} holds no ${ending} file`);
    const b = /** @type {Uint8Array} */ (zip.get(name));
    return { b, v: new DataView(b.buffer, b.byteOffset, b.byteLength) };
  };
  const dbf = file('.dbf');
  const shp = file('.shp');
  /** @type {Map<string, [number, number]>} each column's place in a row */
  const columns = new Map();
  const words = new TextDecoder();
  let at = 1;
  for (let p = 32; dbf.b[p] !== 0x0d; p += 32) {
    columns.set(words.decode(dbf.b.subarray(p, p + 11)).split('\0')[0].toLowerCase(), [at, dbf.b[p + 16]]);
    at += dbf.b[p + 16];
  }
  const [count, head, size] = [dbf.v.getUint32(4, true), dbf.v.getUint16(8, true), dbf.v.getUint16(10, true)];
  const out = [];
  let p = 100;
  for (let i = 0; i < count; i++) {
    const row = (/** @type {string} */ column) => {
      const c = columns.get(column);
      if (!c) throw new Error(`${path} has no column ${column}`);
      return words.decode(dbf.b.subarray(head + i * size + c[0], head + i * size + c[0] + c[1])).replace(/\0/g, '').trim();
    };
    const length = shp.v.getInt32(p + 4) * 2;
    /** @type {Float64Array[]} */
    const rings = [];
    if (shp.v.getInt32(p + 8, true) === 5) {
      const [parts, points] = [shp.v.getInt32(p + 44, true), shp.v.getInt32(p + 48, true)];
      const start = (/** @type {number} */ k) => (k < parts ? shp.v.getInt32(p + 52 + 4 * k, true) : points);
      for (let k = 0; k < parts; k++) {
        const ring = new Float64Array((start(k + 1) - start(k)) * 2);
        for (let j = 0; j < ring.length; j++) ring[j] = shp.v.getFloat64(p + 52 + 4 * parts + start(k) * 16 + j * 8, true);
        rings.push(ring);
      }
    }
    out.push({ row, rings });
    p += 8 + length;
  }
  return out;
}

/** The cell of a point: its row from the north, its column from 180° west. @param {number} lat @param {number} lng */
const cellOf = (lat, lng) => Math.min(179, Math.floor(90 - lat)) * 360 + (Math.floor(lng + 180) % 360);
/** A cell's south-west corner, as printed. @param {number} cell */
const corner = (cell) => `${89 - Math.floor(cell / 360)},${(cell % 360) - 180}`;

/** The cells a shape has any land in: those of its outline's points, and those its inside meets on each line. @param {Float64Array[]} rings @returns {Set<number>} */
function cellsOf(rings) {
  /** @type {Set<number>} */
  const out = new Set();
  /** @type {Map<number, number[]>} where each line crosses the outline: the shape is between them, two by two */
  const lines = new Map();
  for (const ring of rings) {
    for (let j = 0; j < ring.length; j += 2) out.add(cellOf(ring[j + 1], ring[j]));
    for (let j = 0; j + 3 < ring.length; j += 2) {
      const [a, b] = [(90 - ring[j + 1]) * LINES - 0.5, (90 - ring[j + 3]) * LINES - 0.5];
      for (let r = Math.ceil(Math.min(a, b)); r < Math.ceil(Math.max(a, b)); r++) {
        const xs = lines.get(r) ?? [];
        if (!xs.length) lines.set(r, xs);
        xs.push(ring[j] + ((r - a) / (b - a)) * (ring[j + 2] - ring[j]));
      }
    }
  }
  for (const [r, xs] of lines) {
    xs.sort((a, b) => a - b);
    const lat = 90 - (r + 0.5) / LINES;
    for (let k = 0; k + 1 < xs.length; k += 2) for (let lng = xs[k]; lng < xs[k + 1]; lng = Math.floor(lng) + 1) out.add(cellOf(lat, lng));
  }
  return out;
}

/** The judgements: scripts/place-editions.tsv's lines by kind and place. */
async function judgements() {
  /** @type {Record<string, Map<string, string[]>>} */
  const by = { land: new Map(), part: new Map(), claimed: new Map() };
  for (const line of (await readFile(new URL('./place-editions.tsv', import.meta.url), 'utf8')).split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [kind, editions, places] = line.split('\t');
    for (const place of kind === 'part' ? places.split(' ') : kind === 'land' ? places.split('; ') : [places]) {
      if (by[kind].has(place)) throw new Error(`${place} has two lines`);
      by[kind].set(place, editions === '-' ? [] : editions.split(' '));
    }
  }
  return by;
}

/** A set's letters by its place in the list: a to z, then Aa to Zz. @param {number} i */
const code = (i) => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(97 + (i % 26));

/** The module annai ships. @param {(cell: number) => string[]} at each cell's editions */
function written(at) {
  /** @type {[set: string, run: number][][]} each row's runs of cells that say the same, up to its last cell that says something */
  const rows = Array.from({ length: 180 }, (_, r) => {
    /** @type {[string, number][]} */
    const runs = [];
    for (let c = 0; c < 360; c++) {
      const set = at(r * 360 + c).join(',');
      const last = runs[runs.length - 1];
      if (last?.[0] === set) last[1]++;
      else runs.push([set, 1]);
    }
    if (runs[runs.length - 1][0] === '') runs.pop();
    return runs;
  });
  /** @type {Map<string, number>} the sets, the one with the most runs first, so that it has the shortest letters */
  const uses = new Map();
  for (const [set] of rows.flat()) if (set) uses.set(set, (uses.get(set) ?? 0) + 1);
  const sets = [...uses].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([set]) => set);
  if (sets.length > 26 * 27) throw new Error(`${sets.length} sets: more than two letters can name`);
  const text = rows.map((runs) => runs.map(([set, n]) => `${set ? code(sets.indexOf(set)) : '-'}${n > 1 ? n : ''}`).join('')).join('\n').trimEnd();
  return `/**
 * Which Wikipedia editions are a place's own: those of the place's main languages, picked by hand, English left out, as annai always reads it. A grid of
 * languages, never of countries: near a border it holds both sides', and where Natural Earth lists a place as claimed by more than one side every
 * side's, or none where nobody lives.
 *
 * Written by scripts/place-editions.mjs from Natural Earth's provinces and disputed areas (public domain) and the judgements in
 * scripts/place-editions.tsv: change those and run it again, never this file.
 */
/** The sets of editions a cell can have. */
const SETS = '${sets.join(' ')}'.split(' ');
/**
 * A line for each degree of latitude, from the north pole; in it, from 180° west, runs of cells one degree wide: a set by its letters (a to z, then
 * Aa to Zz) or "-" for none, then how many cells when more than one. What follows a line's last run has none.
 */
const ROWS = \`${text}\`.split('\\n');

/** The editions of the place's main languages at a point, picked by hand, by host label, in alphabetical order, so that no side comes first; none where only English is, and at sea. @param {number} lat @param {number} lng @returns {string[]} */
export function placeEditions(lat, lng) {
  let left = Math.floor((lng + 180) % 360);
  for (const [, set, run] of (ROWS[Math.min(179, Math.floor(90 - lat))] ?? '').matchAll(/(-|[A-Z]?[a-z])(\\d*)/g)) {
    left -= Number(run || 1);
    if (left >= 0) continue;
    return set === '-' ? [] : SETS[(set.length > 1 ? (set.charCodeAt(0) - 64) * 26 : 0) + set.charCodeAt(set.length - 1) - 97].split(',');
  }
  return [];
}
`;
}

const [provinces, disputed, towns] = process.argv.slice(2);
if (!disputed) {
  console.error('usage: node scripts/place-editions.mjs <ne_10m_admin_1_states_provinces.zip> <ne_10m_admin_0_disputed_areas.zip> [<ne_10m_populated_places_simple.zip>]');
  process.exit(2);
}
const { land, part, claimed } = await judgements();
const unused = new Set([...land.keys(), ...part.keys(), ...claimed.keys()]);
/** @type {Map<number, Set<string>>} */
const grid = new Map();
const at = (/** @type {number} */ cell) => [...(grid.get(cell) ?? [])].sort();
const add = (/** @type {Iterable<number>} */ cells, /** @type {string[]} */ editions) => {
  for (const cell of cells) grid.set(cell, new Set([...(grid.get(cell) ?? []), ...editions]));
};
/** @type {Map<string, string[][]>} each country's lines, its own and its provinces', by its ISO code: a town of it has one of them at least */
const own = new Map();
for (const { row, rings } of await shapes(provinces)) {
  const [province, country, iso] = [row('iso_3166_2'), row('admin'), row('iso_a2')];
  const editions = part.get(province) ?? land.get(country);
  if (!editions || !land.has(country)) throw new Error(`no line for ${country} (${province})`);
  unused.delete(province);
  unused.delete(country);
  own.set(iso, [...(own.get(iso) ?? []), editions]);
  add(cellsOf(rings), editions);
}
const areas = (await shapes(disputed)).map(({ row, rings }) => {
  const name = row('brk_name');
  const editions = claimed.get(name);
  if (!editions) throw new Error(`no line for the claimed area ${name}`);
  unused.delete(name);
  const cells = [...cellsOf(rings)];
  return { name, editions, cells, added: cells.filter((cell) => editions.some((e) => !grid.get(cell)?.has(e))) };
});
if (unused.size) throw new Error(`these lines match nothing: ${[...unused].join(', ')}`);
for (const a of areas) add(a.cells, a.editions);
for (const { name, editions, cells, added } of areas) {
  /** @type {Map<string, number>} */
  const holds = new Map();
  for (const cell of cells) holds.set(at(cell).join('/') || 'none', (holds.get(at(cell).join('/') || 'none') ?? 0) + 1);
  console.log(`${name}: ${editions.join(' ') || 'none'}; ${cells.length} cells, ${added.length ? `changed ${added.map(corner).join(' ')}` : 'none changed'}; they hold ${[...holds].map(([set, n]) => `${set} ×${n}`).join(', ')}`);
}
if (towns) {
  let count = 0;
  const without = [];
  for (const { row } of await shapes(towns)) {
    const lines = own.get(row('iso_a2'));
    if (!lines) continue;
    count++;
    const got = at(cellOf(Number(row('latitude')), Number(row('longitude'))));
    if (!lines.some((editions) => editions.every((e) => got.includes(e)))) without.push(`${row('name')} (${row('adm0name')}): ${got.join(' ') || 'none'}`);
  }
  console.log(`${count} towns, ${without.length} without any line of their own country: ${without.join('; ')}`);
}
const text = written(at);
await writeFile(fileURLToPath(new URL('../src/core/place-editions.js', import.meta.url)), text);
const used = [...grid.values()].filter((v) => v.size);
console.log(`wrote src/core/place-editions.js: ${text.length} bytes, ${used.length} cells, ${new Set(used.flatMap((v) => [...v])).size} editions`);

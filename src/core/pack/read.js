import { meters } from '../live/geo.js';
import { readManifest, packFiles, heldIn, morePath, packTime } from './download.js';
import { merged, articleRow, editionsAt, readingEditions } from '../wiki.js';
import { isCJK } from '../languages.js';

/**
 * The offline pack as the places tools and live mode read it (spec §8: "the tools read the offline
 * pack first"). A part that is missing or broken is left out, never an error: the pack helps; it is
 * never a must.
 * @typedef {import('./osm.js').OsmRow} OsmRow
 * @typedef {import('./download.js').Manifest} Manifest
 * @typedef {{ points: [number, number][], radius: number }} Area
 * @typedef {{ area: Area, rows: OsmRow[], cut: boolean, whole: number }} OsmHeld  an OpenStreetMap part; cut: it has 3,000 places or more (a big city's),
 *   or is a stretch of the way that Overpass stopped there; whole: how far from its point or line it holds every place, in meters: its area's radius, or,
 *   where 3,000 or more came past a stop's first kilometer, that kilometer (download.js NEAR_M); 0 where a cut part doesn't say (one of the way, or one
 *   from before parts did)
 * @typedef {[title: string, lat: number, lng: number, summary: string, wikidata?: string | null, edition?: string]} WikiPage  as stored; no id before
 *   editions; edition: a second stage's row's (an edition's list says its edition in the manifest)
 * @typedef {import('../wiki.js').Article} Article
 * @typedef {{ lat: number, lng: number }} Point
 */

/** Live mode is told it is near a place the pack names this close. */
export const NAME_M = 500;
/** The kinds whose places name where the user is. */
const NAMED = new Set(['sights', 'parks', 'lodging']);
const isNum = (/** @type {unknown} */ x) => typeof x === 'number' && Number.isFinite(x);
const norm = (/** @type {string} */ s) => s.toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Meters from a point to an area's line, or to its one point (flat near the point, which is plenty for
 * 40 km). Longitudes count the short way round, so a line across the date line is where it is.
 * @param {Point} p @param {[number, number][]} pts
 */
export function toLine(p, pts) {
  if (pts.length === 1) return meters(p, { lat: pts[0][0], lng: pts[0][1] });
  const k = Math.cos((p.lat * Math.PI) / 180);
  /** Degrees from a to b the short way, -180 to 180. @param {number} a @param {number} b */
  const east = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;
  // Each point's longitude follows on from the one before (the line goes the short way), the first from p's.
  let lng = p.lng + east(p.lng, pts[0][1]);
  const xy = pts.map((q, i) => {
    if (i) lng += east(pts[i - 1][1], q[1]);
    return [(lng - p.lng) * 111_320 * k, (q[0] - p.lat) * 110_574];
  });
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = xy[i - 1];
    const [bx, by] = xy[i];
    const dx = bx - ax;
    const dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** A CJK character's share of a summary's 200: annai's catalog's English takes 1.7 characters per Japanese one (median, 963 messages), 2.5 per Chinese (921, 922). */
const CJK_WEIGHT = 2;
const MARKS = [...'、。，；！？'];
/** A summary cut to about 200 characters of English (CJK_WEIGHT), at a word: before the last space, or after the last mark. @param {string} s */
export function short(s) {
  const t = s.replace(/\s+/g, ' ').trim();
  let room = 200;
  let end = 0;
  for (const c of t) {
    room -= isCJK(c) ? CJK_WEIGHT : 1;
    if (room < 0) break;
    end += c.length;
  }
  if (end >= t.length) return t;
  const head = t.slice(0, end);
  const at = Math.max(head.lastIndexOf(' '), ...MARKS.map((m) => head.lastIndexOf(m) + 1));
  return `${at > 0 ? head.slice(0, at).trimEnd() : head}…`;
}

export class Pack {
  /** @type {OsmHeld[]} */
  #osm;
  /** @type {Article[]} */
  #wiki;
  /** @type {Map<string, [number, number]>} each Wikipedia part's point, by its id, as its lists' files say: the manifest doesn't */
  #points;
  /** @type {[string, number, number][]} OpenStreetMap's named places */
  #names = [];
  /** @type {(path: string) => Promise<any>} */
  #read;

  /** @param {Manifest} manifest @param {OsmHeld[]} osm @param {Article[]} wiki @param {Map<string, [number, number]>} points @param {(path: string) => Promise<any>} read */
  constructor(manifest, osm, wiki, points, read) {
    this.manifest = manifest;
    this.#osm = osm;
    this.#wiki = wiki;
    this.#points = points;
    this.#read = read;
    for (const { rows } of osm) for (const r of rows) if (r[1] && r[6].split(',').some((k) => NAMED.has(k))) this.#names.push([r[1], r[3], r[4]]);
  }

  /** The day it was downloaded (packTime), "2026-10-16"; '' when nothing says. */
  get day() {
    const t = packTime(this.manifest);
    return t > 0 ? new Date(t).toISOString().slice(0, 10) : '';
  }

  /** " (downloaded 2026-10-16)", or nothing when the day isn't known. */
  get downloaded() {
    return this.day ? ` (downloaded ${this.day})` : '';
  }

  /** How far around the point it holds every place, in meters; 0 for a point that none of its parts holds every place around. @param {Point} p */
  wholeTo(p) {
    return Math.max(0, ...this.#osm.map((o) => o.whole - toLine(p, o.area.points)));
  }

  /**
   * Whether a part under 3,000 places (a town's, a way's) holds the circle: nearby then answers from the pack alone. A cut one never does, not even one
   * that holds every place of it, as Wikipedia has far more in a city than the pack holds there. @param {Point} p @param {number} radius
   */
  covers(p, radius) {
    return this.#osm.some((o) => !o.cut && toLine(p, o.area.points) + radius <= o.area.radius);
  }

  /** Whether the point is inside one of its areas. @param {Point} p */
  touches(p) {
    return this.#osm.some((o) => toLine(p, o.area.points) <= o.area.radius);
  }

  /** nearby's rows for its OpenStreetMap places of these kinds within radius. @param {Point} p @param {number} radius @param {string[]} kinds @returns {any[][]} */
  places(p, radius, kinds) {
    const want = new Set(kinds);
    const seen = new Set();
    /** @type {any[][]} */
    const out = [];
    for (const { rows } of this.#osm) {
      for (const r of rows) {
        if (seen.has(r[0]) || !r[6].split(',').some((k) => want.has(k))) continue;
        const d = meters(p, { lat: r[3], lng: r[4] });
        if (d > radius) continue;
        seen.add(r[0]);
        out.push([r[1], r[2], Math.round(d), r[3], r[4], 'osm', r[5]]);
      }
    }
    return out;
  }

  /**
   * Its articles of these editions within radius, each once (parts overlap), with `also`, its rows in the later editions it holds: a language taken
   * off the list is no more read, though its files stay till the next download. @param {Point} p @param {number} radius @param {string[]} editions
   */
  articles(p, radius, editions) {
    return merged(this.#wiki.filter((w) => editions.includes(w.edition) && meters(p, w) <= radius), editions);
  }

  /**
   * Whether a row of its articles may leave out an edition that has the article: whether one of its Wikipedia parts holds no second stage for exactly
   * the editions read there (the traveller's and that place's own), or no list of one of them, by part and edition. Both are read: a stage kept as the former one outlives the lists of an edition
   * taken off, so with a language put back it says nothing of its lists. The causes: a pack from before the stage, a language added or put back since
   * the download, a list that never came, or a stage that failed where no older copy of the set is kept.
   * Never where English alone is read, which wants no stage. A part none of whose lists came is no part of it: it holds no row to leave an edition out of.
   * The keeper brings what is missing with the download after. @param {string[]} theirs the reading order's editions
   */
  lacks(theirs) {
    const { files } = this.manifest;
    const stages = new Set(files.filter((f) => f.kind === 'wikipedia-editions').map((f) => f.path));
    const lists = new Set(files.filter((f) => f.kind === 'wikipedia').map((f) => `${f.id} ${f.edition ?? 'en'}`));
    return files.some((f) => {
      if (f.kind !== 'wikipedia') return false;
      const at = this.#points.get(f.id);
      const editions = at ? editionsAt(theirs, at) : theirs;
      return editions.length > 1 && (!stages.has(morePath(f, editions)) || editions.some((e) => !lists.has(`${f.id} ${e}`)));
    });
  }

  /**
   * nearby's rows (wiki.js articleRow) for its Wikipedia articles within radius, in the traveller's editions and the point's own: each edition's it
   * holds, its cut summary and address. @param {Point} p @param {number} radius @param {string[]} theirs
   */
  pages(p, radius, theirs) {
    return this.articles(p, radius, editionsAt(theirs, [p.lat, p.lng]))
      .map((w) => articleRow(w, Math.round(meters(p, w)), [w, ...w.also].map((x) => ({ ...x, summary: short(x.summary) })), theirs));
  }

  /**
   * Its one guide for a name, by the first kind of match that finds any: an English guide's English title, then a name that led to a guide (what the
   * download asked the wikis, English first, as the tool asks online): only a name the online rule was run on, so the pack answers it as the tool did
   * then. It differs from the tool where the answers changed since the download: a page English gains later (until its name is looked up again, a month after); a guide
   * edition added, moved or taken off (until the keeper's run, which decides the guides again: by itself for one added (its Wikipedia files and second
   * stages are missing) or one taken off with another still read (its second stages, whose names change); by itself too for a move, or a take-off
   * leaving English alone, unless a failure annai can't use stands and no other trigger holds (a stopped run, a source down, a file missing that
   * no failure names, a month-old pack): then it waits for Try again); and a trip name written with a comma, which the download also looks up as "A (B)" for "A, B", where the
   * tool asks the name as typed. A guide's title in another edition, never asked of English, is no match (es "Granada" is the country Grenada, en
   * "Granada" the city: the spec check of 2026-12-15), and neither is a name without its bracket ("Georgia" is not "Georgia (country)": online,
   * English's list answers it); any other name reads online. A guide only an edition has counts while that edition is read. In each of these
   * editions it is in, in their order, the text empty where the file is missing or broken. None, [].
   * @param {string} name @param {string[]} editions the traveller's guide editions, in the reading order (wiki.js guideEditions)
   * @returns {Promise<{ edition: string, title: string, text: string }[]>}
   */
  async guide(name, editions) {
    const n = norm(String(name));
    const guides = this.manifest.guides.filter((x) => !x.edition || editions.includes(x.edition));
    const g = guides.find((x) => !x.edition && norm(x.title) === n) ?? guides.find((x) => x.asked.some((a) => norm(a) === n));
    const held = g ? heldIn(g) : [];
    /** @type {{ edition: string, title: string, text: string }[]} */
    const out = [];
    for (const e of editions) {
      const h = held.find((x) => x.edition === e);
      if (!h) continue;
      const v = await this.#read(h.path).catch(() => null);
      out.push({ edition: e, title: h.title, text: typeof v?.text === 'string' && v.text.trim() ? v.text : '' });
    }
    return out;
  }

  /**
   * The nearest sight, park, place to stay or Wikipedia article within 500 m, for live mode: a name annai's screens show, so never by a title of the
   * place's own edition, which can be one side's. @param {Point} p @param {string[]} editions the traveller's @returns {{ name: string, m: number } | null}
   */
  name(p, editions) {
    /** @type {{ name: string, m: number } | null} */
    let best = null;
    for (const [name, lat, lng] of [...this.#names, ...this.articles(p, NAME_M, editions).map((w) => /** @type {const} */ ([w.title, w.lat, w.lng]))]) {
      const m = meters(p, { lat, lng });
      if (m <= NAME_M && (!best || m < best.m)) best = { name, m };
    }
    return best;
  }
}

/** @param {any} a @returns {a is Area} */
const goodArea = (a) => Boolean(a) && isNum(a.radius) && Array.isArray(a.points) && a.points.length > 0 && a.points.every((/** @type {any} */ q) => Array.isArray(q) && isNum(q[0]) && isNum(q[1]));
/** @param {any} r @returns {r is OsmRow} */
const goodRow = (r) => Array.isArray(r) && typeof r[0] === 'string' && typeof r[1] === 'string' && typeof r[2] === 'string' && isNum(r[3]) && isNum(r[4]) && typeof r[5] === 'string' && typeof r[6] === 'string';
/** @param {any} w @returns {w is WikiPage} */
const goodPage = (w) => Array.isArray(w) && typeof w[0] === 'string' && isNum(w[1]) && isNum(w[2]) && typeof w[3] === 'string';
/** A second stage's row: a list's, with its id and its edition. @param {any} w @returns {w is [string, number, number, string, string, string]} */
const goodMore = (w) => goodPage(w) && typeof w[4] === 'string' && w[4] !== '' && typeof w[5] === 'string' && w[5] !== '';

/** A trip's pack as the journey's namer (the recap's, Replay's). @param {import('../workspace.js').Workspace} ws @param {string} scope @param {string} locale @returns {Promise<(p: Point) => { name: string, m: number } | null>} */
export async function packNamer(ws, scope, locale) {
  const [pack, editions] = await Promise.all([loadPack(ws, scope).catch(() => null), readingEditions(ws, locale)]);
  return (p) => pack?.name(p, editions) ?? null;
}

/** @type {Map<string, { state: string, pack: Pack }>} */
const loaded = new Map();

/**
 * A trip's offline pack, read once for each state of its folder (a part is read as soon as it has come, its run ended or not); null when it has none.
 * @param {import('../workspace.js').Workspace} ws @param {string | null | undefined} scope @returns {Promise<Pack | null>}
 */
export async function loadPack(ws, scope) {
  if (!scope) return null;
  const state = (await packFiles(ws, scope)).map((f) => `${f.path} ${f.hash}`).join('\n');
  const hit = loaded.get(scope);
  if (hit?.state === state) return hit.pack;
  const manifest = await readManifest(ws, scope);
  if (!manifest) {
    loaded.delete(scope);
    return null;
  }
  /** @type {OsmHeld[]} */
  const osm = [];
  /** @type {Article[]} */
  const wiki = [];
  /** @type {Article[]} */
  const stages = [];
  /** @type {Map<string, [number, number]>} */
  const points = new Map();
  for (const f of manifest.files) {
    if (f.kind === 'wikivoyage') continue;
    const v = await ws.readJSON(scope, f.path).catch(() => null);
    if (f.kind === 'osm' && goodArea(v?.area) && Array.isArray(v.rows)) osm.push({ area: v.area, rows: v.rows.filter(goodRow), cut: v.cut === true, whole: v.cut !== true ? v.area.radius : isNum(v.whole) ? v.whole : 0 });
    // A part from before editions is English.
    else if (f.kind === 'wikipedia' && Array.isArray(v?.pages)) {
      if (Array.isArray(v.at) && isNum(v.at[0]) && isNum(v.at[1])) points.set(f.id, [v.at[0], v.at[1]]);
      for (const [title, lat, lng, summary, id] of v.pages.filter(goodPage)) wiki.push({ title, lat, lng, summary, id: typeof id === 'string' && id ? id : null, edition: f.edition ?? 'en' });
    } else if (f.kind === 'wikipedia-editions' && Array.isArray(v?.pages)) {
      // A second stage's rows go to the articles of their editions, merged by id where they are read, as the lists' are: after every list's, whichever file
      // came first, as a stage's row has another edition's point for it (over 100 m off for 7% of the articles two editions have, 2026-12-28).
      for (const [title, lat, lng, summary, id, edition] of v.pages.filter(goodMore)) stages.push({ title, lat, lng, summary, id, edition });
    }
  }
  const pack = new Pack(manifest, osm, [...wiki, ...stages], points, (path) => ws.readJSON(scope, path));
  loaded.set(scope, { state, pack });
  if (loaded.size > 3) loaded.delete(/** @type {string} */ (loaded.keys().next().value));
  return pack;
}

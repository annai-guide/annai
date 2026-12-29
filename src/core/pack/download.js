import { overpassServers, overpassFilters, osmRow, KIND_NAMES } from './osm.js';
import { planFor, guideTitles, hashId, labelOf, WIKI_RADIUS_M } from './plan.js';
import { answerJSON, answerWords } from '../answer.js';
import { readAppSettings } from '../settings.js';
import { t } from '../l10n.js';
import { meters } from '../live/geo.js';
import { StorageFullError, thrownWords } from '../errors.js';
import { anySignal } from '../signals.js';
import { editionsAt, guideEditions, voyageApi, wikimediaTurn, isWikimedia, nearUrl, articlesOf, wikiSaid, agentHeader, sitelinksUrl, titlesOf, summariesUrl, SUMMARIES_PER_ASK } from '../wiki.js';
import { forget } from '../forget.js';
import { AHEAD_DIR } from '../voice/ahead.js';

/**
 * Downloads a trip's offline pack (spec §11.5), one request at a time with a second between them: the parts its plan needs that the pack
 * lacks or has from more than a month ago (a Wikipedia part once per edition read there, the traveller's and the place's own (wiki.js editionsAt), and,
 * with more than one, its second stage: each edition's summary of the articles the part's lists hold that its own list lacks), in one order for every
 * reader: the lead parts' lists in the traveller's editions (plan.js: the stops' and the way's of a pack with a list every few kilometers), then the
 * Wikivoyage guides for the names the trip, the plan and those lists' titles give (English's, found by the names, or by an edition's link to English
 * for a name English lacks; for a name English lacks whose first page in the traveller's editions links no English page, that page; each of the
 * traveller's other editions' part is the page the guide's page links to), then what is quick and sure, the further stops' lists and every list in the
 * places' own editions, which no guide is found by, then OpenStreetMap's parts (Overpass answers one in 35 to 54 s), then the second stages: what a
 * small request brings comes before what takes a minute and may fail, and another edition's summary of an article that is there comes last. One rule
 * changes that order: a slow part (OpenStreetMap's, a second stage) that a run waited on for 55 s without getting it is asked after the others by the
 * runs that follow, until one has come (`tried`), so that one the servers can't give that day doesn't keep the others out. Parts the plan no longer
 * needs go. Each part is a file in the trip, so a download that stops keeps what it got and the next goes on; so is each answer Wikivoyage gave about
 * the guides' names and links (LOOKUPS), so a run asks only for the names no answer under a month old speaks of.
 * Positions go only to OpenStreetMap and Wikipedia (§11.7), and to VK's Overpass server while its switch is on; Wikidata is sent Wikidata item
 * ids, and Wikivoyage place names, as the guide tool sends it.
 * @typedef {import('../workspace.js').Workspace} Workspace
 * @typedef {(url: string, init?: RequestInit) => Promise<Response>} Fetch
 * @typedef {import('./plan.js').Part} Part
 * @typedef {import('./plan.js').PackPlan} PackPlan
 * @typedef {{ id: string, kind: 'osm' | 'wikipedia' | 'wikipedia-editions' | 'wikivoyage', path: string, bytes: number, items: number, at: number, edition?: string }} PackFile
 *   kind: 'wikipedia-editions' is a Wikipedia part's second stage (morePath), a kind of its own so that an older annai, which knows the other
 *   three, never reads it as an edition's list (its download removes it, and this one's brings it again); items: places, summaries, or 1 for a
 *   guide; at: when it was downloaded (ms), which the file says too (`got`), so that each download writes new bytes and the file's own time is that; edition: a
 *   Wikipedia list's, written since editions (one without: English, no ids); a guide's file in another edition than English's has that edition
 *   in its path (`.ja.json`; English's has none), and its guide names it: in `also`, or as its own `edition` for a guide only that edition has; a second
 *   stage's rows name theirs, and its path the editions read
 * @typedef {{ part: Part, edition: string | null, path: string, editions?: string[] }} Want  a file a plan's pack holds: an edition's list of a
 *   Wikipedia part, an OpenStreetMap part (edition null), or a Wikipedia part's second stage (edition null; editions: the editions read, sorted)
 * @typedef {{ edition: string, title: string }} GuideEdition  the guide in another edition: its title there (its file is fileIn's, by the guide's key and the edition)
 * @typedef {{ title: string, asked: string[], path: string, also: GuideEdition[], edition?: string }} Guide
 *   a page and its links: English's page, or, for a name English has no page for whose first page in the traveller's editions links no English
 *   page, that page. edition: that page's edition (none for English's: no key at all); title and path: the page's; asked: the names that led to
 *   it ("Hearst Castle" leads to San Simeon, 台湾 to Taiwan, 中津市 to Japanese's 中津市); also: the traveller's other editions the page links to, in
 *   the reading order of the download, whether or not their text is in the pack (one written before editions has none; English is never one)
 * @typedef {{ source: 'osm' | 'wikipedia' | 'wikidata', place: import('./plan.js').Place } | { source: 'wikivoyage', title?: string }} PartRef
 *   which part, as data: a part of the plan by where it is ('wikidata': a Wikipedia part's second stage, found through Wikidata), finding the
 *   guides, or one guide
 * @typedef {import('../answer.js').AnswerSaid | { code: 'late', where: string } | { code: 'early', where: string, remark: string }
 *   | { code: 'osm', inner: PackSaid | null, message: string | null } | { code: 'said', where: string, info: string } | { code: 'no-text', where?: string, title: string }} PackSaid
 *   one of annai's own failures, as data: a server's answer, its time running out, Overpass stopping early, no Overpass server answering
 *   (inner: the last one's, or message, the browser's words; both null: every server was left), a service's own error (info, its words),
 *   a guide with no text (where: its host; one kept by an older annai has none)
 * @typedef {{ label: string, why: string, part?: PartRef, said?: PackSaid | null, path?: string }} Failure
 *   label and why: in annai's English, as the log keeps them; part and said: what the panel makes its words from (said null where why is
 *   the browser's or a service's own words); path: the plan file the failure is about (a list, a second stage, an OpenStreetMap part), which the
 *   keeper matches a missing file by; none for a guide or the guides' lookup. A failure kept by an older annai has no path; one kept before 2026-10-27 has no part or said either.
 * @typedef {{ format: 1, key: string, at: string, files: PackFile[], guides: Guide[], voyage: string[],
 *   failed: Failure[], tried: string[], stopped: boolean, bytes: number, places: number, summaries: number }} Manifest
 *   key: the plan's when its last run began; at: when that run ended, '' while it goes and for good where the page's end cut it off (the keeper goes on with
 *   that one at its next look); guides: English's first, then those only an edition has, which the file keeps apart, in `editionOnly`
 *   (an older annai reads `guides` alone, as English's: it would show an edition's text as English Wikivoyage's), each with its `edition`;
 *   voyage: the Wikivoyage editions the last guides pass that ran to its end asked, by name and by the links of every guide it found, in the reading
 *   order (the keeper decides the guides again when the traveller's non-English guide editions differ from it: one added, moved or taken off); a pass
 *   that didn't run to its end keeps the old one, cut to the editions read, and, when it published guides of its own, to those its lookups checked for
 *   them (read as English alone for a pack written before Wikivoyage's editions, or before `editionOnly`, which kept no guide only an edition has); tried: the paths of the slow parts
 *   (OpenStreetMap's, second stages) that a run waited on for 55 s in vain, the longest ago first, which are asked after the others and in that order;
 *   emptied when a slow part comes; stopped: it was stopped, or gave up; places and summaries: each once, though the parts' areas overlap. A pack written before the size limit went may say `full`, which nothing reads.
 * @typedef {{ done: number, total: number, label: string }} Progress  label: what it is downloading, in the screens' words
 * @typedef {(url: string, init: RequestInit, where: string) => Promise<any>} Ask
 * @typedef {{ path: string, ask: string, titles: string[], query: any }} Lookup  one answer of Wikivoyage's about titles, and its file: ask, the request
 *   without its titles; titles, those it was asked for; query, what it said, less the pages it lacks (a title with no page in it has none)
 * @typedef {(edition: string, question: string, titles: string[]) => Promise<Lookup[]>} Look
 */

export const DIR = '/offline/';
export const MANIFEST = '/offline/pack.json';
/**
 * Where the lookups' answers are kept, a file each: one file for all of them would be written again at every lookup (248 times for 100 stops in three
 * languages), and pack.json tells the keeper to read the pack again. They are no part of the pack's count (`files`), and an older annai's download removes them.
 * A Share leaves them out (archive.js).
 */
export const LOOKUPS = `${DIR}names/`;
/** A second between requests: no service is asked twice at once (their usage policies). */
export const GAP_MS = 1000;
/** A part older than this is downloaded again. */
export const STALE_MS = 30 * 86_400_000;
/** After this many failures in a row (see saysDown) from a source (OpenStreetMap, an edition, Wikidata, Wikivoyage) or an Overpass server, the run leaves it: a host that never answers costs 3 answer times, not one a part. */
const GIVE_UP = 3;
/** How long one Overpass answer may take: it runs a query for up to a minute, after waiting for a free slot. */
export const ANSWER_MS = 120_000;
/**
 * How long one Wikipedia, Wikidata or Wikivoyage answer may take: the foreground's 25 s (they answered in 0.2 to 0.56 s in the editions design's
 * real checks, 2026-11-20), so a hung request holds one of the app's three Wikimedia turns 25 s at most, not two minutes. (`answerMs`, for tests: every request's.)
 */
export const WIKIMEDIA_MS = 25_000;
/** How long annai waits when Overpass says it has had too many requests (429). */
export const BUSY_MS = 30_000;
/**
 * A slow part (OpenStreetMap's, a second stage) that a run waited on this long without getting it is marked (`tried`). Above the slowest answer seen on a
 * busy day (Overpass answered a part in 35 to 54 s), so a part that its server is answering comes before it is marked (one that a 429's pause or a first
 * server's failure delays may be marked, and is then asked last until a run begins after a part has come). The price: where annai is open too
 * briefly to wait this long after what comes before the part, nothing is marked.
 */
const TRIED_MS = 55_000;
/** A way's part holds at most this many places, and a stop's this many past its first kilometer. A part with this many or more says it was cut. */
const OSM_LIMIT = 3000;
/**
 * A stop's first kilometer, which its part holds whole however many places it has: 1,200 at Tokyo Station, 1,476 in midtown Manhattan and 2,807 in
 * central Paris (2026-12-28), the densest counted. 10 m more than the kilometer, as the plan rounds a stop's point (by up to 8 m).
 */
const NEAR_M = 1010;
/** The titles one request may name, or the items (MediaWiki's limit for a client without bot rights; Wikidata's `ids` the same). */
const TITLES_PER_ASK = 50;
const isNum = (/** @type {unknown} */ x) => typeof x === 'number' && Number.isFinite(x);
const r4 = (/** @type {number} */ x) => Math.round(x * 1e4) / 1e4;

/** Which part, in annai's English for the log. @param {PartRef} p */
const partLabel = (p) => /* en */ ('place' in p ? `${p.source === 'osm' ? 'OpenStreetMap' : p.source === 'wikidata' ? "Wikipedia's other editions" : 'Wikipedia'} ${labelOf(p.place)}` : p.title ? `Wikivoyage: ${p.title}` : 'Wikivoyage');

/** Which part, in the screens' words. @param {PartRef} p */
export function partWords(p) {
  if (!('place' in p)) return p.title ? t`Wikivoyage: ${p.title}` : /* en */ 'Wikivoyage';
  const [a, b] = p.place.names;
  if (p.source === 'osm') return p.place.how === 'between' ? t`OpenStreetMap between ${a} and ${b}` : t`OpenStreetMap around ${a}`;
  if (p.source === 'wikidata') return p.place.how === 'between' ? t`Wikipedia's other editions between ${a} and ${b}` : t`Wikipedia's other editions near ${a}`;
  return p.place.how === 'between' ? t`Wikipedia between ${a} and ${b}` : t`Wikipedia near ${a}`;
}

/** One of annai's own failures in the screens' words, from its data. @param {PackSaid} s @returns {string} */
export function failWords(s) {
  switch (s.code) {
    case 'late': return t`${s.where} didn't answer in time.`;
    case 'early': return t`${s.where} stopped early: ${s.remark}.`;
    case 'osm': {
      const why = s.inner ? failWords(s.inner) : s.message ?? t`all its servers had already failed in this download`;
      return t`OpenStreetMap didn't answer (${why.replace(/[.。]$/u, '')}).`;
    }
    case 'said': return t`${s.where} said: ${s.info}.`;
    case 'no-text': {
      const where = s.where ?? /* en */ 'Wikivoyage';
      return t`${where} sent no text for ${s.title}.`;
    }
    default: return answerWords(s);
  }
}

/** An error by the shown rule: message in annai's English, said its data. @param {string} en @param {PackSaid} said */
const fault = (en, said) => Object.assign(new Error(en), { said });

/**
 * Whether a failure says its source is down: no answer (late, quiet, unreachable, cut off, no `said`) or a refusal (429, a 5xx), not an answer
 * annai can't use (a remark, an error answer, no text, unreadable). Of an error as thrown, or of a manifest's Failure: both carry `said`.
 * @param {any} e
 */
export function saysDown(e) {
  const s = e?.said?.code === 'osm' ? e.said.inner : e?.said;
  return !s || s.code === 'late' || s.code === 'quiet' || s.code === 'cut' || s.code === 'unreachable' || (s.code === 'status' && (s.status === 429 || s.status >= 500));
}

/** Where a part is kept, a Wikipedia part's per edition (English's as before editions). @param {Part} p @param {string} [edition] */
export const pathOf = (p, edition = 'en') => `${DIR}${p.kind}/${p.id}${p.kind === 'wikipedia' && edition !== 'en' ? `.${edition}` : ''}.json`;
/**
 * Where a Wikipedia part's second stage is kept: named by the part and the editions read, sorted (lesson 2026-11-19: a variant's file is named
 * by both), so a language added or taken off is a new file (the old one goes at the download that brings the new one), and a reorder stores nothing.
 * @param {Pick<Part, 'id'>} p @param {string[]} editions
 */
export const morePath = (p, editions) => `${DIR}wikipedia/${p.id}.x.${[...editions].sort().join('.')}.json`;
/**
 * Its files: each part's, a Wikipedia part's in every edition read there and, with more than one, its second stage after them. @param {PackPlan} plan
 * @param {string[]} theirs the traveller's editions @returns {Want[]}
 */
export const wanted = (plan, theirs) => plan.parts.flatMap((p) => {
  if (p.kind !== 'wikipedia') return [{ part: p, edition: null, path: pathOf(p) }];
  const editions = editionsAt(theirs, p.at);
  /** @type {Want[]} */
  const lists = editions.map((e) => ({ part: p, edition: e, path: pathOf(p, e) }));
  return editions.length > 1 ? [...lists, { part: p, edition: null, path: morePath(p, editions), editions: [...editions].sort() }] : lists;
});
/**
 * English rows from before editions, without ids to merge by, of a part another edition is read in too: downloaded again, kept till then.
 * @param {Pick<PackFile, 'kind' | 'edition'> | undefined} f @param {Part} part @param {string[]} theirs the traveller's editions
 */
export const lacksIds = (f, part, theirs) => f?.kind === 'wikipedia' && f.edition === undefined && part.kind === 'wikipedia' && editionsAt(theirs, part.at).length > 1;
/**
 * Where a guide is kept, by its key: English's file as before editions, another edition's beside it. The key is English's title, or
 * `<edition>:<title>` for a guide only an edition has: no English title can take that form (English Wikivoyage reads `ja:…` as a link to another
 * edition, any case: checked 2026-12-15), so an English guide and an edition's own guide never share a file, whatever their titles.
 * @param {string} key @param {string} [edition]
 */
export function guideFile(key, edition = 'en') {
  const id = `g${hashId(key)}`;
  /* en */ return { id, path: `${DIR}wikivoyage/${id}${edition === 'en' ? '' : `.${edition}`}.json` };
}
/** A guide's file in an edition: the one rule, for the download and for heldIn. @param {Pick<Guide, 'title' | 'edition'>} g @param {string} edition */
const fileIn = (g, edition) => guideFile(g.edition ? `${g.edition}:${g.title}` : g.title, edition);
/** Every edition a guide is in, its own first, with its title there and its file (missing where a text didn't come). @param {Guide} g @returns {{ edition: string, title: string, path: string }[]} */
export const heldIn = (g) => [{ edition: g.edition ?? 'en', title: g.title, path: g.path }, ...g.also.map((a) => ({ ...a, path: fileIn(g, a.edition).path }))];

/** What a trip's folder holds of its pack, pack.json too: all in it but her voice's clips (voice/ahead.js). @param {Workspace} ws @param {string} scope */
export const packFiles = async (ws, scope) => (await ws.list(scope, DIR)).filter((f) => !f.path.startsWith(AHEAD_DIR));

/** A part's or a guide's file as its path says (pathOf, morePath, guideFile), none for any other. @param {import('../types.js').FileEntry} f @returns {PackFile[]} */
function partOf({ path, size, modified }) {
  const [, kind, id, variant] = /^\/offline\/(osm|wikipedia|wikivoyage)\/([^/.]+)(?:\.([^/]+))?\.json$/.exec(path) ?? [];
  if (!kind) return [];
  const f = { id, path, bytes: size, items: kind === 'wikivoyage' ? 1 : 0, at: modified };
  if (kind !== 'wikipedia') return [{ ...f, kind: /** @type {PackFile['kind']} */ (kind) }];
  return [variant?.startsWith('x.') ? { ...f, kind: 'wikipedia-editions' } : { ...f, kind, edition: variant ?? 'en' }];
}

/** A pack nothing is written of yet. @type {Manifest} */
const NOTHING = { format: 1, key: '', at: '', files: [], guides: [], voyage: ['en'], failed: [], tried: [], stopped: true, bytes: 0, places: 0, summaries: 0 };
/** A manifest as pack.json has it: the guides only an edition has apart, as an older annai reads `guides` alone, as English's (readManifest makes them one list again). @param {Manifest} m */
const stored = (m) => JSON.stringify({ ...m, guides: m.guides.filter((g) => !g.edition), editionOnly: m.guides.filter((g) => g.edition) });

/** When a pack was downloaded: its last run's end, else its oldest file's (a run cut off before its end may hold parts from a month ago beside today's); 0 when nothing says. @param {Manifest} m */
export const packTime = ({ at, files }) => Date.parse(at) || (files.length ? Math.min(...files.map((f) => f.at)) : 0);

/**
 * What a trip's pack holds, or null when it has none. The folder says which files are there: one pack.json doesn't name is as its path says, for a run that the
 * page's end cut off wrote it, and with no pack.json that can be read (the last release wrote it at a run's end alone) what is there is such a run's.
 * @param {Workspace} ws @param {string} scope @returns {Promise<Manifest | null>}
 */
export async function readManifest(ws, scope) {
  const read = await ws.readJSON(scope, MANIFEST).catch(() => null);
  const good = read?.format === 1 && Array.isArray(read.files) && Array.isArray(read.guides) && Array.isArray(read.failed);
  /** @type {any} */
  const m = good ? read : NOTHING;
  /** @type {PackFile[]} */
  const named = m.files.filter((/** @type {any} */ f) => typeof f?.path === 'string' && typeof f.id === 'string' && ['osm', 'wikipedia', 'wikipedia-editions', 'wikivoyage'].includes(f.kind))
    .map((/** @type {any} */ f) => ({ id: f.id, kind: f.kind, path: f.path, bytes: Number(f.bytes) || 0, items: Number(f.items) || 0, at: Number(f.at) || 0, ...(typeof f.edition === 'string' ? { edition: f.edition } : {}) }));
  const names = new Set(named.map((f) => f.path));
  const there = await packFiles(ws, scope);
  const files = [...named, ...there.flatMap((f) => (names.has(f.path) ? [] : partOf(f)))];
  if (!good && !files.length) return null;
  const ok = (/** @type {any} */ g) => typeof g?.title === 'string' && typeof g.path === 'string' && there.some((f) => f.path === g.path);
  /** @param {any} g @returns {Guide} */
  const guide = (g) => ({
    title: g.title, asked: Array.isArray(g.asked) ? g.asked.filter((/** @type {unknown} */ a) => typeof a === 'string') : [], path: g.path,
    also: (Array.isArray(g.also) ? g.also : []).filter((/** @type {any} */ a) => typeof a?.edition === 'string' && typeof a.title === 'string')
      .map((/** @type {any} */ a) => ({ edition: a.edition, title: a.title })),
  });
  return {
    format: 1, key: String(m.key ?? ''), at: String(m.at ?? ''), files,
    // Those whose own page's text is there: a run that goes names them all before the texts come. A guide written before Wikivoyage's editions is English's
    // alone, and such a pack asked English alone. One list: English's, then those only an edition has.
    guides: [...m.guides.filter(ok).map(guide),
      ...(Array.isArray(m.editionOnly) ? m.editionOnly : []).filter((/** @type {any} */ g) => ok(g) && typeof g.edition === 'string' && g.edition !== 'en').map((/** @type {any} */ g) => ({ ...guide(g), edition: g.edition }))],
    // A pack from before the guides only an edition has kept nothing of what the other editions had alone: read as English alone, as a pack from
    // before editions, so the keeper brings them (English's guides and their parts, fresh, are kept).
    voyage: Array.isArray(m.voyage) && Array.isArray(m.editionOnly) ? m.voyage.filter((/** @type {any} */ e) => typeof e === 'string') : ['en'],
    failed: m.failed.filter((/** @type {any} */ f) => typeof f?.label === 'string').map((/** @type {any} */ f) => ({ label: f.label, why: String(f.why ?? ''), ...('part' in f ? { part: f.part, said: f.said ?? null } : {}), ...(typeof f.path === 'string' ? { path: f.path } : {}) })),
    tried: Array.isArray(m.tried) ? m.tried.filter((/** @type {unknown} */ p) => typeof p === 'string') : [],
    stopped: m.stopped === true, bytes: files.reduce((n, f) => n + f.bytes, 0), places: Number(m.places) || 0, summaries: Number(m.summaries) || 0,
  };
}

/** Waits, or stops waiting when the download is stopped. @param {number} ms @param {AbortSignal} signal */
function pause(ms, signal) {
  return new Promise((resolve) => {
    if (ms <= 0 || signal.aborted) return resolve(undefined);
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      resolve(undefined);
    }, { once: true });
  });
}

/**
 * @param {{ ws: Workspace, scope: string, fetch: Fetch, version: string, editions: string[], signal?: AbortSignal,
 *   onProgress?: (p: Progress) => void, gapMs?: number, now?: () => number, answerMs?: number, busyMs?: number }} o
 *   editions: the Wikipedia editions the traveller's languages read (wiki.js editionsOf): a part adds its place's own, and the guides' are those of
 *   them with a Wikivoyage
 * @returns {Promise<Manifest>}
 */
export async function downloadPack(o) {
  try {
    return await fetchPack(o);
  } finally {
    // The pack keeps no history (spec §4.9): what a download replaced or removed goes with its content, a stopped or failed one's too
    // (as a plugin's package's does). A forget refused on a full phone waits for the next download.
    await forget(o.ws.store, o.scope, { history: (p) => p.startsWith(DIR) }).catch(() => {});
  }
}

/** The download itself. @param {Parameters<typeof downloadPack>[0]} o @returns {Promise<Manifest>} */
async function fetchPack(o) {
  const { ws, scope } = o;
  const now = o.now ?? Date.now;
  const signal = o.signal ?? new AbortController().signal;
  const plan = await planFor(ws, scope);
  const old = (await readManifest(ws, scope)) ?? NOTHING;
  const have = new Map((await packFiles(ws, scope)).map((f) => [f.path, f]));
  const prev = new Map(old.files.map((f) => [f.path, f]));
  /** When a file the pack has came. @param {string} path */
  const cameAt = (path) => prev.get(path)?.at || have.get(path)?.modified || 0;
  const fresh = (/** @type {string} */ path) => have.has(path) && now() - cameAt(path) <= STALE_MS;
  /** @type {Lookup[]} the lookups' answers under a month old, and each this run gets */
  const looked = [];
  for (const path of have.keys()) {
    if (!path.startsWith(LOOKUPS)) continue;
    const v = await ws.readJSON(scope, path).catch(() => null);
    if (Array.isArray(v?.titles) && now() - v.got <= STALE_MS) looked.push({ ...v, path });
  }
  /** @type {Map<string, PackFile>} */
  const files = new Map();
  /** @type {Failure[]} */
  const failed = [];
  let bytes = 0;
  /** @type {Map<string, number>} failures in a row by Overpass server */
  const hosts = new Map();
  /** @type {Map<string, { n: number, last?: Failure }>} failures in a row by host ('osm', 'wikivoyage' (English's), an edition's Wikipedia, 'wikidata', another edition's Wikivoyage host), and the last */
  const fails = new Map();
  const gaveUp = (/** @type {string} */ source) => (fails.get(source)?.n ?? 0) >= GIVE_UP;
  let asked = 0;
  const headers = agentHeader(o.version);
  /** @type {Ask} */
  const ask = async (url, init, where) => {
    if (asked++) await pause(o.gapMs ?? GAP_MS, signal);
    if (signal.aborted) throw new DOMException(/* en */ 'The download was stopped.', 'AbortError');
    // A request that never answers would hold the download forever: each has its time.
    const late = new AbortController();
    const timer = setTimeout(() => late.abort(new DOMException(/* en */ 'No answer in time.', 'TimeoutError')), o.answerMs ?? (isWikimedia(url) ? WIKIMEDIA_MS : ANSWER_MS));
    try {
      const ends = anySignal([signal, late.signal]);
      return await wikimediaTurn(url, async () => answerJSON(await o.fetch(url, { ...init, signal: ends }), where), ends);
    } catch (e) {
      if (late.signal.aborted && !signal.aborted) throw fault(/* en */ `${where} didn't answer in time.`, { code: 'late', where });
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };
  /** A file the pack has stays, as it is. @param {string} path */
  const keepOld = (path) => {
    const size = have.get(path)?.size ?? 0;
    files.set(path, { .../** @type {PackFile} */ (prev.get(path)), bytes: size, at: cameAt(path) });
    bytes += size;
  };
  /**
   * Writes a file, with when it came in it (`got`): a write of the same bytes would leave the file's time as it was, and a run cut off would leave the file a
   * month old, to be asked again at every look. @param {Omit<PackFile, 'bytes' | 'at'>} f @param {object} content
   */
  const save = async (f, content) => {
    const at = now();
    const text = JSON.stringify({ ...content, got: at });
    const size = new TextEncoder().encode(text).byteLength;
    await ws.write(scope, f.path, text, { author: 'system' });
    files.set(f.path, { ...f, bytes: size, at });
    bytes += size;
  };
  /** @param {PartRef} part @param {string} source @param {unknown} e @param {string} [path] the plan file it is about (none for a guide) @returns {Failure} */
  const failure = (part, source, e, path) => {
    if (e instanceof StorageFullError) throw e; // the panel's storage-full card says what to do
    /** @type {Failure} */
    const f = { label: partLabel(part), why: thrownWords(e), part, said: /** @type {any} */ (e)?.said ?? null, ...(path ? { path } : {}) };
    failed.push(f);
    // An answer annai can't use shows the source is there: the count starts over.
    fails.set(source, saysDown(e) ? { n: (fails.get(source)?.n ?? 0) + 1, last: f } : { n: 0 });
    return f;
  };

  /** A part left for the rest of the run, with the failure that gave its source up: the panel counts it too. @param {PartRef} part @param {string} source @param {string} [path] the plan file it is about (none for a guide) @returns {Failure} */
  const left = (part, source, path) => {
    const f = /** @type {Failure} */ ({ ...fails.get(source)?.last, label: partLabel(part), part, ...(path ? { path } : {}) });
    failed.push(f);
    return f;
  };
  /** A second stage's lists: its part's file in each edition. @param {Want} w */
  const listsOf = (w) => (w.editions ?? []).map((e) => pathOf(w.part, e));
  const want = wanted(plan, o.editions);
  // A second stage holds the other editions' summaries of the articles its lists hold: it is kept while they are, and fetched again when any of
  // them is fetched again in this run (they may name other articles) or came after it (a stage that failed after its lists came keeps its old copy,
  // which then covers older lists: the next run brings it), or, as every part, when it is a month old.
  for (const w of want) {
    if (fresh(w.path) && !lacksIds(prev.get(w.path), w.part, o.editions) && listsOf(w).every((l) => files.has(l) && cameAt(l) <= cameAt(w.path))) keepOld(w.path);
  }
  // What this run takes as it is: the files kept above, and the guides still fresh (kept when they are reached). Read once, before anything is asked, so that a
  // file this run downloads again is never named with when it came before.
  const named = old.files.filter((f) => files.has(f.path) || (f.kind === 'wikivoyage' && fresh(f.path)));
  /**
   * Writes pack.json for a run that goes: with no `at`, whatever the pack was before, so one the page's end cuts off is known for that and goes on at the next
   * look (keeper.js); and with the guides found beside the pack's, as a guide's file doesn't say the names that led to it, and none leaves before the run's end,
   * as no file does. It names only those files: each other says itself what it is and when it came (readManifest), so what comes is the pack's as it is written.
   * @param {Guide[]} found @param {string[]} [asked] the editions it has looked for them in: one whose lookup failed isn't said to have been
   */
  const going = (found, asked = old.voyage) => ws.write(scope, MANIFEST, stored({ ...old, voyage: old.voyage.filter((e) => asked.includes(e)), files: named, guides: [...found, ...old.guides.filter((g) => !found.some((x) => x.path === g.path))],
    key: plan.key, at: '', failed: [], stopped: true }), { author: 'system' });
  // Before anything is asked: a tap on Download is kept however soon the page goes.
  await going([]);
  const todo = want.filter((w) => !files.has(w.path));
  /** The slow parts left, in the plan's order: the stops' maps, the way's, the second stages. */
  const slow = todo.filter((w) => w.edition === null);
  /** The manifest's `tried`. */
  let tried = old.tried;
  /** @type {Map<string, Failure>} what each file this run didn't get failed with */
  const lost = new Map();
  let total = todo.length + 1; // and finding the guides
  let done = 0;
  const progress = (/** @type {PartRef} */ part) => o.onProgress?.({ done, total, label: partWords(part) });
  /**
   * The parts in a list, in order, each in every edition in the reading order; one this download doesn't get stays as it was, however old. A second
   * stage is left, counted with the failure that gave its source up, when Wikidata or any edition it reads is given up: it is never asked then.
   * @param {Want[]} list
   */
  const fetchParts = async (list) => {
    for (const w of list) {
      if (signal.aborted) break;
      const p = w.part;
      const source = w.editions ? 'wikidata' : w.edition ?? p.kind;
      /** @type {PartRef} */
      const part = { source: w.editions ? 'wikidata' : p.kind, place: p.place };
      const out = (w.editions ? [source, ...w.editions] : [source]).find(gaveUp);
      if (out !== undefined) {
        lost.set(w.path, left(part, out, w.path));
        done++;
        continue;
      }
      // A second stage needs every edition's list of its part: one this run didn't get leaves it for the next, counted with that list's failure.
      const gap = listsOf(w).find((l) => lost.has(l));
      if (gap) {
        failed.push(/** @type {Failure} */ ({ ...lost.get(gap), label: partLabel(part), part, path: w.path }));
        done++;
        continue;
      }
      progress(part);
      // Marked while it is still asked, as a page that goes writes nothing more. One that fails sooner took little from the others.
      const waiting = w.edition === null ? setTimeout(() => {
        tried = [...tried.filter((path) => path !== w.path), w.path];
        // A failed write is ignored, because only the order would be lost, and a full phone is said by the run's next write.
        ws.patch(scope, MANIFEST, { tried }, { author: 'system' }).catch(() => {});
      }, TRIED_MS) : undefined;
      try {
        // The Overpass servers by the switch as it is now, part by part: turned off, VK's server is asked nothing more.
        const got = p.kind === 'osm' ? await osm(p, ask, () => pause(o.busyMs ?? BUSY_MS, signal), overpassServers(await readAppSettings(ws)), hosts)
          : w.editions ? await more(p, editionsAt(o.editions, p.at), (path) => ws.readJSON(scope, path), ask, headers, (host) => fails.set(host, { n: 0 })) : await wikipedia(p, w.edition ?? 'en', ask, headers);
        await save({ id: p.id, kind: w.editions ? 'wikipedia-editions' : p.kind, path: w.path, items: got.count, ...(w.edition ? { edition: w.edition } : {}) }, got.content);
        // A slow part has come: the next run holds none back. In pack.json at once, as the page may go at any time.
        if (w.edition === null && tried.length) {
          tried = [];
          await ws.patch(scope, MANIFEST, { tried }, { author: 'system' });
        }
        // A second stage's requests start each host's count over as they answer (more); a failure of one counts under that host's own key.
        if (!w.editions) fails.set(source, { n: 0 });
      } catch (e) {
        if (signal.aborted) break;
        lost.set(w.path, failure(part, typeof /** @type {any} */ (e)?.source === 'string' ? /** @type {any} */ (e).source : source, e, w.path));
      } finally {
        clearTimeout(waiting);
      }
      done++;
    }
    for (const w of list) {
      if (files.has(w.path)) continue;
      if (have.has(w.path)) keepOld(w.path);
      else if (w.editions) {
        // A stage named by other editions than the pack's (a language added or taken off) has a new file: until it comes, the part's former one
        // stays (it holds what the old set had, and the reader keeps the rows of the editions read), so a run that stops or fails first
        // doesn't lose it. It goes at the download that brings the new one, as a file no longer wanted does.
        for (const path of have.keys()) if (path.startsWith(`${DIR}wikipedia/${w.part.id}.x.`) && !files.has(path)) keepOld(path);
      }
    }
  };
  // The order this file's head gives, a request a second. At three editions a part is 3 list requests and about 5 for its stage (8 in all: the editions
  // design's count, 2026-11-20); at about 1.4 s a request (the 1 s gap and an answer of 0.2 to 0.56 s) 105 parts' lists take about 7 minutes and their
  // stages about 12 more, so the guides come before the stages: with the stages first, the first guide came 20 minutes in.
  const leads = todo.filter((w) => w.edition !== null && o.editions.includes(w.edition) && w.part.kind === 'wikipedia' && w.part.lead);
  await fetchParts(leads);

  /** @type {Guide[]} */
  const guides = [];
  let guidesDone = false;
  // The traveller's other Wikivoyage editions, asked in turn the names English lacks, and the titles each guide's page links to; voyage: those asked to the end.
  const others = guideEditions(o.editions).filter((e) => e !== 'en');
  const voyage = ['en'];
  /** Whether the traveller reads an edition's guides: English always, and each of the others listed. @param {string} e */
  const read = (e) => e === 'en' || others.includes(e);
  /** Where a guide's text comes from, as a source that can be given up: English Wikivoyage, or another edition's host. @param {string} edition */
  const textSource = (edition) => (edition === 'en' ? 'wikivoyage' : `${edition}.wikivoyage.org`);
  /**
   * What an edition's Wikivoyage says of titles: the answers the pack has, and for the titles none of them speaks of a request for each TITLES_PER_ASK,
   * kept as it comes. By title, not by request: a stop added puts its names among the others', and only they are asked. A failure keeps nothing. @type {Look}
   */
  const look = async (edition, question, titles) => {
    const where = voyageWhere(edition);
    /* en */ const about = `${voyageApi(edition)}?action=query&format=json&formatversion=2&origin=*&${question}`;
    const told = new Set(looked.flatMap((l) => (l.ask === about ? l.titles : [])));
    const rest = titles.filter((x) => !told.has(x));
    for (let i = 0; i < rest.length; i += TITLES_PER_ASK) {
      const batch = rest.slice(i, i + TITLES_PER_ASK);
      const url = `${about}&titles=${encodeURIComponent(batch.join('|'))}`;
      const r = await ask(url, { headers }, where);
      const info = wikiSaid(r);
      if (info) throw fault(/* en */ `${where} said: ${info}.`, { code: 'said', where, info });
      fails.set(textSource(edition), { n: 0 });
      const pages = r?.query?.pages;
      const said = { ask: about, titles: batch, query: { ...r?.query, pages: Array.isArray(pages) ? pages.filter((p) => !p?.missing) : [] } };
      const path = `${LOOKUPS}n${hashId(url)}.json`;
      looked.push({ path, ...said });
      // One with no pages says nothing of them: asked again by the next run, not a month on.
      if (Array.isArray(pages)) await ws.write(scope, path, JSON.stringify({ ...said, got: now() }), { author: 'system' });
    }
    return looked.filter((l) => l.ask === about);
  };
  // English Wikivoyage gave up, or the download was stopped.
  const guidesStuck = () => signal.aborted || gaveUp('wikivoyage');
  /**
   * A guide's file in an edition, by the guide's key (fileIn) and its title there: a fresh one stays; one the pack lacks is left, and counted, when its
   * source is given up, and not asked for once the guides are stuck (a stop makes them so); one not got keeps its old copy. Whether the pack has it now.
   * @param {Pick<Guide, 'title' | 'edition'>} g @param {string} edition @param {string} title
   */
  const guideIn = async (g, edition, title) => {
    const f = { ...fileIn(g, edition), kind: /** @type {const} */ ('wikivoyage') };
    const source = textSource(edition);
    if (fresh(f.path)) keepOld(f.path);
    else if (guidesStuck() || gaveUp(source)) {
      if (gaveUp(source)) left({ source: 'wikivoyage', title }, source);
      if (have.has(f.path)) keepOld(f.path);
    } else {
      progress({ source: 'wikivoyage', title });
      try {
        await save({ ...f, items: 1 }, { title, text: await article(edition, title, ask, headers) });
        fails.set(source, { n: 0 });
      } catch (e) {
        // A stop is no failure; what the pack had stays.
        if (!signal.aborted) failure({ source: 'wikivoyage', title }, source, e);
        if (have.has(f.path)) keepOld(f.path);
      }
    }
    done++;
    return files.has(f.path);
  };
  if (!guidesStuck()) {
    progress({ source: 'wikivoyage' });
    try {
      const names = await namesFor(ws, scope, plan, files, guideEditions(o.editions));
      const first = await findGuides(names.all, 'en', look);
      /** @type {{ title: string, asked: string[], edition?: string }[]} each guide's page (edition: its edition, none for English's), with the names that led to it */
      const found = first.guides.map((g) => ({ title: g.title, asked: g.asked }));
      done++;
      /**
       * Adds names to the guide of that page in `found`, or the guide with them: English's page by its title (no edition, so English's guides carry
       * none at all), another edition's by its title and edition. @param {string} title @param {string[]} names @param {string} [edition]
       */
      const join = (title, names, edition) => {
        const g = found.find((x) => x.title === title && x.edition === edition);
        if (g) g.asked.push(...names.filter((n) => !g.asked.includes(n)));
        else if (names.length) found.push({ title, asked: [...new Set(names)], ...(edition ? { edition } : {}) });
      };
      // English turns a name into a place once. A name it has no page for (a disambiguation page is its answer, a list) goes to the traveller's editions
      // in turn while one is left: the first with a page decides; its link to English is the place, and a page with no link to English is a guide of its
      // own, that edition's. Any edition's page settles a name, as online; it is kept for a guide only where the edition may keep the name (`mine`: a
      // name of the plan's, or a title of its own Wikipedia list), else dropped. A failed lookup ends the turn: that edition and those after it stay
      // out of voyage, and the guides the pack had by the names left stay (one only an edition has, while that edition is read).
      let rest = names.theirs.filter((n) => first.missing.has(n));
      const planned = new Set(plan.names);
      /** Whether edition e may keep a guide by name n: any may for a name of the plan's, only the list's own for a Wikipedia list's title. @param {string} n @param {string} e */
      const mine = (n, e) => planned.has(n) || names.own.get(n)?.has(e) === true;
      /** @type {Map<string, string[]>} English's titles those pages link to, with the names that led to them */
      const translated = new Map();
      /** @type {Set<string>} the editions asked the names left, or with none left to ask */
      const named = new Set();
      for (const [i, e] of others.entries()) {
        // A name goes on to the editions up to the last that may keep it: a page of one after that is dropped, and its only effect, ending the chain,
        // has nothing left to end. A name of the plan's goes to every edition.
        const next = rest.filter((n) => others.slice(i).some((x) => mine(n, x)));
        if (next.length) {
          if (guidesStuck()) break;
          try {
            const { guides: pages } = await findGuides(next, e, look);
            for (const g of pages) {
              // Another edition's page for a title of a list that isn't its own may be another place's (白山市: Hakusan in Japan, Baishan in Jilin in
              // Chinese Wikivoyage): settled, and no guide's; online reads it by the tool's rule.
              const asked = g.asked.filter((n) => mine(n, e));
              if (!asked.length) continue;
              if (g.en) translated.set(g.en, [...(translated.get(g.en) ?? []), ...asked]);
              else join(g.title, asked, e);
            }
            const settled = new Set(pages.flatMap((g) => g.asked)); // a name that found a page, linked or not, is settled
            rest = rest.filter((n) => !settled.has(n));
          } catch (err) {
            if (signal.aborted) throw err;
            failure({ source: 'wikivoyage' }, textSource(e), err);
            break;
          }
        }
        named.add(e);
      }
      // English's own page for each title they link to (redirects followed, a disambiguation page left out).
      if (translated.size) for (const g of (await findGuides([...translated.keys()], 'en', look)).guides) join(g.title, g.asked.flatMap((t) => translated.get(t) ?? []));
      if (rest.length && named.size < others.length) {
        for (const g of old.guides) if (!g.edition || others.includes(g.edition)) join(g.title, g.asked.filter((n) => rest.includes(n)), g.edition);
      }
      // Each guide's page asked for its titles in the other editions: English's (always, as before), then each edition that has guides of its own, in the
      // reading order, from its own Wikivoyage (one request for each 50 of them). A lookup that fails counts under that page's host, and keeps what the pack
      // had of its guides in that edition; one whose host was given up is left, and counted.
      const anchors = ['en', ...others.filter((a) => found.some((g) => g.edition === a))];
      /** @type {Map<string, Map<string, Map<string, string>>>} by each page's edition, each other edition's titles by the page's, for the lookups that came */
      const linked = new Map();
      for (const a of anchors) {
        const titles = found.filter((g) => (g.edition ?? 'en') === a).map((g) => g.title);
        /** @type {Map<string, Map<string, string>>} */
        const into = new Map();
        linked.set(a, into);
        for (const e of others) {
          if (e === a) continue;
          if (guidesStuck()) break;
          if (gaveUp(textSource(a))) {
            left({ source: 'wikivoyage' }, textSource(a));
            continue;
          }
          try {
            into.set(e, await linksIn(titles, a, e, look));
          } catch (err) {
            if (signal.aborted) throw err;
            failure({ source: 'wikivoyage' }, textSource(a), err);
          }
        }
      }
      // An edition is asked to the end when it was asked the names and every page's lookup into it came: else a part the pack lacks there is read online.
      for (const e of others) if (named.has(e) && anchors.every((a) => a === e || linked.get(a)?.has(e))) voyage.push(e);
      total += found.length + [...linked.values()].reduce((n, into) => n + [...into.values()].reduce((k, m) => k + m.size, 0), 0);
      /** @type {Guide[]} each with its title in the other editions: as its page's links say, or, where that lookup didn't come, as the pack had it */
      const all = found.map((g) => {
        const { path } = fileIn(g, g.edition ?? 'en');
        const into = linked.get(g.edition ?? 'en');
        const was = old.guides.find((x) => x.path === path)?.also ?? [];
        return { ...g, path, also: others.flatMap((e) => {
          const title = into?.get(e)?.get(g.title);
          return title ? [{ edition: e, title }] : into?.has(e) ? [] : was.filter((x) => x.edition === e);
        }) };
      });
      // Their names are kept before their texts are asked for: each is then the pack's as it comes.
      await going(all, voyage);
      for (const g of all) {
        const into = linked.get(g.edition ?? 'en');
        // Its own page first: a guide is in the pack by that file.
        if (!(await guideIn(g, g.edition ?? 'en', g.title))) {
          done += g.also.filter((x) => into?.has(x.edition)).length; // its other editions are left with it
          continue;
        }
        for (const x of g.also) {
          const { path } = fileIn(g, x.edition);
          // The link stays when the text fails: the next download brings the text. One whose lookup didn't come stays as it was.
          if (into?.has(x.edition)) await guideIn(g, x.edition, x.title);
          else if (have.has(path) && !files.has(path)) keepOld(path);
        }
        guides.push(g);
      }
      guidesDone = !guidesStuck();
    } catch (e) {
      if (!signal.aborted) failure({ source: 'wikivoyage' }, 'wikivoyage', e);
    }
  }
  const published = guides.length; // the guides this pass got to, whether or not it finished
  if (!guidesDone) {
    // The guides this download didn't get to stay as they were, in each edition the pack had them in that is still read: nothing of a language taken off.
    for (const g of old.guides) {
      if ((g.edition && !read(g.edition)) || guides.some((x) => x.path === g.path)) continue;
      for (const h of heldIn(g)) if (read(h.edition) && !files.has(h.path) && have.has(h.path)) keepOld(h.path);
      guides.push({ ...g, also: g.also.filter((a) => read(a.edition)) });
    }
  }
  // The rest of the order above: the lists the guides weren't found by, then the slow parts, those in `tried` after the others (-1) and in its order.
  await fetchParts(todo.filter((w) => w.edition !== null && !leads.includes(w)));
  await fetchParts([...slow].sort((a, b) => tried.indexOf(a.path) - tried.indexOf(b.path)));
  /** @type {Manifest} */
  const manifest = {
    format: 1, key: plan.key, at: new Date(now()).toISOString(), files: [...files.values()], guides: [...guides.filter((g) => !g.edition), ...guides.filter((g) => g.edition)],
    // A pass that didn't finish claims an edition only where every guide it holds was checked: the old voyage, of the editions read, and, with guides
    // published here (checked by this pass's lookups alone), of those this pass asked.
    voyage: guidesDone ? voyage : old.voyage.filter((e) => read(e) && (!published || voyage.includes(e))), failed, tried, stopped: signal.aborted || [...fails.keys()].some(gaveUp), bytes, ...(await counted(ws, scope, [...files.values()])),
  };
  const gone = [...have.keys()].filter((path) => path !== MANIFEST && !files.has(path) && !looked.some((l) => l.path === path));
  await ws.writeMany(scope, [...gone.map((path) => ({ path, content: null })), { path: MANIFEST, content: stored(manifest) }], { author: 'system' });
  return manifest;
}
/** How many places and summaries the pack holds, each once. @param {Workspace} ws @param {string} scope @param {PackFile[]} files */
export async function counted(ws, scope, files) {
  const places = new Set();
  const summaries = new Set();
  for (const f of files) {
    if (f.kind === 'wikivoyage') continue;
    const v = await ws.readJSON(scope, f.path).catch(() => null);
    for (const r of Array.isArray(v?.rows) ? v.rows : []) if (Array.isArray(r)) places.add(r[0]);
    // An article in two editions counts once, by its Wikidata id.
    for (const p of Array.isArray(v?.pages) ? v.pages : []) if (Array.isArray(p)) summaries.add(typeof p[4] === 'string' && p[4] ? p[4] : `${f.edition ?? 'en'} ${p[0]}`);
  }
  return { places: places.size, summaries: summaries.size };
}

/**
 * OpenStreetMap places for a part: every kind nearby knows, from the first Overpass server that answers, asked in turn (one that gave up is left out).
 * Overpass can't sort by distance: past its limit it gives the lowest numbers, every point before any outline (no park, no castle), wherever they are. A big
 * city holds 11,000 to 28,000 places within 5 km (2026-12-28), so a stop's part asks for its first kilometer first, with how many places that is, then for
 * the rest: all of a town, and of a city its first kilometer and 3,000 of the rest.
 * @param {import('./plan.js').OsmPart} p @param {Ask} ask @param {() => Promise<unknown>} busy waits after a 429 @param {string[]} servers @param {Map<string, number>} hosts
 */
async function osm(p, ask, busy, servers, hosts) {
  const within = (/** @type {number} */ m) => `(${overpassFilters(KIND_NAMES).map((f) => `nwr(around:${m},${p.points.map((q) => q.join(',')).join(',')})${f};`).join('')})`;
  const out = `out center tags ${OSM_LIMIT};`;
  const query = `[out:json][timeout:60];${p.km ? `${within(p.radius)};${out}` : `${within(NEAR_M)}->.near;.near out count;.near out center tags;(${within(p.radius)}; - .near;);${out}`}`;
  /** @type {unknown} */
  let last = null;
  for (const server of servers) {
    const host = new URL(server).hostname;
    if ((hosts.get(host) ?? 0) >= GIVE_UP) continue;
    for (let tries = 0; tries < 2; tries++) {
      try {
        const data = await ask(server, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: /* en */ `data=${encodeURIComponent(query)}` }, host);
        if (!Array.isArray(data?.elements)) throw fault(/* en */ `${host} sent an answer annai can't read.`, { code: 'unreadable', where: host });
        const remark = typeof data.remark === 'string' && /error/i.test(data.remark) ? data.remark.trim().replace(/\.$/, '') : '';
        if (remark) throw fault(/* en */ `${host} stopped early: ${remark}.`, { code: 'early', where: host, remark });
        const isCount = (/** @type {any} */ e) => e?.type === 'count';
        /** How many places the first kilometer has; NaN where the answer doesn't say. */
        const near = Number(data.elements.find(isCount)?.tags?.total);
        const found = data.elements.filter((/** @type {any} */ e) => !isCount(e));
        const seen = new Set();
        /** @type {import('./osm.js').OsmRow[]} */
        const rows = [];
        for (const e of found) {
          const r = osmRow(e);
          if (r && !seen.has(r[0])) {
            seen.add(r[0]);
            rows.push(r);
          }
        }
        // At the limit or past it the part is cut, and never answers for its area by itself (C1). Where the count came it says how far it holds every
        // place all the same: to its edge, or, where the rest came to the limit, its first kilometer.
        const cut = found.length >= OSM_LIMIT;
        const whole = found.length - near >= OSM_LIMIT ? NEAR_M : p.radius;
        hosts.set(host, 0);
        return { count: rows.length, content: { area: { points: p.points, radius: p.radius }, rows, ...(cut ? { cut: true, ...(near >= 0 ? { whole } : {}) } : {}) } };
      } catch (e) {
        if (/** @type {any} */ (e)?.name === 'AbortError') throw e;
        last = e;
        // Too many requests: Overpass asks for a pause (its usage policy), so annai waits once and asks again.
        if (/** @type {any} */ (e)?.status !== 429 || tries > 0) {
          hosts.set(host, saysDown(e) ? (hosts.get(host) ?? 0) + 1 : 0);
          break;
        }
        await busy();
      }
    }
  }
  // No server was asked when every one was left: nothing to quote.
  const message = last === null ? null : thrownWords(last).replace(/\.$/, '');
  throw fault(/* en */ `OpenStreetMap didn't answer (${message ?? 'all its servers had already failed in this download'}).`, { code: 'osm', inner: /** @type {any} */ (last)?.said ?? null, message });
}

/** An edition's nearest summaries to a part's point, with ids: as many as one request gives (SUMMARIES_PER_ASK). @param {import('./plan.js').WikiPart} p @param {string} edition @param {Ask} ask @param {Record<string, string>} headers */
async function wikipedia(p, edition, ask, headers) {
  /* en */ const where = edition === 'en' ? 'Wikipedia' : `${edition}.wikipedia.org`;
  const r = await ask(nearUrl(edition, p.at, WIKI_RADIUS_M, SUMMARIES_PER_ASK, { extracts: true }), { headers }, where);
  const info = wikiSaid(r);
  if (info) throw fault(/* en */ `${where} said: ${info}.`, { code: 'said', where, info });
  const pages = articlesOf(r, edition).map((a) => [a.title, r4(a.lat), r4(a.lng), a.summary, a.id]);
  return { count: pages.length, content: { at: p.at, radius: WIKI_RADIUS_M, pages } };
}

/**
 * A Wikipedia part's second stage: for each article its editions' lists hold (by Wikidata id; a row with none is its edition's alone), each
 * edition's summary that edition's list lacks: Wikidata says which editions have each item and its title there (TITLES_PER_ASK ids a request),
 * then each edition is asked by those titles (SUMMARIES_PER_ASK a request). An edition's list holds only its own nearest 20, so the lists alone
 * leave most articles in one edition (Tokyo Station: 2 of 38 in ja and en; the editions design, 2026-11-20). Rows as a list's, with the
 * edition: [title, lat, lng, summary, id, edition], at the place the lists give the item. Any request that fails fails the stage: no file. Each
 * request counts under its own host, as a list's does ('wikidata', or the edition's label): an answer starts that host's count over (`up`), and a
 * failure carries its host as `source`.
 * @param {import('./plan.js').WikiPart} p @param {string[]} editions those read there, in the order @param {(path: string) => Promise<any>} read
 * @param {Ask} ask @param {Record<string, string>} headers @param {(source: string) => void} up
 */
async function more(p, editions, read, ask, headers, up) {
  /**
   * One request to a host, its answer read as an answer annai can use.
   * @param {string} source @param {string} url @param {string} where
   */
  const from = async (source, url, where) => {
    try {
      const r = await ask(url, { headers }, where);
      const info = wikiSaid(r);
      if (info) throw fault(/* en */ `${where} said: ${info}.`, { code: 'said', where, info });
      up(source);
      return r;
    } catch (e) {
      throw Object.assign(/** @type {any} */ (e), { source });
    }
  };
  /** @type {Map<string, { lat: number, lng: number, has: Set<string> }>} each item the lists hold: where, and the editions whose list holds it */
  const items = new Map();
  for (const e of editions) {
    const v = await read(pathOf(p, e)).catch(() => null);
    for (const r of Array.isArray(v?.pages) ? v.pages : []) {
      if (!Array.isArray(r) || typeof r[4] !== 'string' || !r[4] || !isNum(r[1]) || !isNum(r[2])) continue;
      const item = items.get(r[4]) ?? { lat: r[1], lng: r[2], has: new Set() };
      item.has.add(e);
      items.set(r[4], item);
    }
  }
  /** @type {Map<string, Map<string, string>>} */
  const titles = new Map();
  const ids = [...items.keys()];
  for (let i = 0; i < ids.length; i += TITLES_PER_ASK) {
    const r = await from('wikidata', sitelinksUrl(ids.slice(i, i + TITLES_PER_ASK), editions), /* en */ 'Wikidata');
    for (const [id, t] of titlesOf(r, editions)) titles.set(id, t);
  }
  /** @type {[string, number, number, string, string, string][]} */
  const rows = [];
  for (const e of editions) {
    /* en */ const where = e === 'en' ? 'Wikipedia' : `${e}.wikipedia.org`;
    /** @type {Map<string, string>} the titles to ask this edition for, each to its item */
    const wants = new Map();
    for (const [id, item] of items) {
      const title = titles.get(id)?.get(e);
      if (title && !item.has.has(e)) wants.set(title, id);
    }
    const asked = new Set(wants.values());
    const names = [...wants.keys()];
    for (let i = 0; i < names.length; i += SUMMARIES_PER_ASK) {
      const r = await from(e, summariesUrl(e, names.slice(i, i + SUMMARIES_PER_ASK)), where);
      for (const g of Array.isArray(r?.query?.pages) ? r.query.pages : []) {
        // By the item it is: a title that now leads to another item's article is not this one's.
        const id = g?.pageprops?.wikibase_item;
        const item = items.get(id);
        if (typeof g?.title !== 'string' || !item || !asked.delete(id)) continue;
        rows.push([g.title, item.lat, item.lng, typeof g.extract === 'string' ? g.extract.trim() : '', id, e]);
      }
    }
  }
  return { count: rows.length, content: { at: p.at, pages: rows } };
}

/**
 * The names to look for in Wikivoyage: the plan's (the trip's places, then the stops: every one), then the titles in each guide edition's
 * Wikipedia lists, nearest first (the second stages' rows, which come after the guides, are not read). `all` is English's, asked first; `theirs` what
 * the other editions may be asked (of those English has no page for): the plan's names and the other editions' lists' titles, never English
 * Wikipedia's (Japanese Wikivoyage would find almost none); `own`, the editions whose list holds each of those titles (in two lists, the own of both).
 * The lists read are the plan's lead ones alone, in its order (the stops', then the way's; the same at every run): those a pack with a list every
 * WIKI_APART_KM holds, so the names are the same, a list that didn't come among them. Each further stop has a list of its own, and all of them would
 * ask about hundreds of titles in a city, where one refused or lost request leaves the pack without guides until the next run (made-up days in Tokyo,
 * 2026-12-28: 345 English names against 40, and 1,868 against 170 for three languages).
 * No bound on the titles besides: a part holds 20 at most an edition, so 240 lists are 96 requests an edition to English, about two minutes against hours of
 * Overpass (an edition's titles go to English, then to the editions in the reading order up to the last whose list holds the title: a 105-part trip
 * with two editions besides English and about 1,600 titles each asks about 160 requests more than main does today (192 in all), 3.7 minutes more
 * at 1.4 s a request, once a month; the worst case, 210 more (252 in all), needs no two parts sharing a title and no title in two lists:
 * the design's estimate of 2026-12-15); and they reach guides
 * the names don't (2026-11-20, five made-up stops at real hotels and lodges, 10 km: one lodge's titles lead to a region's guide, one hotel's to a
 * city's, the stops' own names to none; 2026-12-15: at 中津市, みどり市 and 杵築市 the town's Japanese-only guide was among the nearest 20 Japanese titles).
 * @param {Workspace} ws @param {string} scope @param {PackPlan} plan @param {Map<string, PackFile>} files @param {string[]} editions the guide editions
 * @returns {Promise<{ all: string[], theirs: string[], own: Map<string, Set<string>> }>}
 */
async function namesFor(ws, scope, plan, files, editions) {
  /** @type {[string, number, boolean][]} each title, how far from its part's point, and whether it is English Wikipedia's */
  const titles = [];
  /** @type {Map<string, Set<string>>} each title of another edition's list, with the editions whose list holds it (a title in two lists is the own of both) */
  const own = new Map();
  for (const part of plan.parts) {
    if (part.kind !== 'wikipedia' || !part.lead) continue;
    for (const edition of editions) {
      const f = files.get(pathOf(part, edition));
      if (!f) continue;
      const v = await ws.readJSON(scope, f.path).catch(() => null);
      const at = Array.isArray(v?.at) && isNum(v.at[0]) && isNum(v.at[1]) ? { lat: v.at[0], lng: v.at[1] } : null;
      for (const g of Array.isArray(v?.pages) ? v.pages : []) {
        if (at && Array.isArray(g) && typeof g[0] === 'string' && isNum(g[1]) && isNum(g[2])) {
          titles.push([g[0], meters(at, { lat: g[1], lng: g[2] }), edition === 'en']);
          if (edition !== 'en') own.set(g[0], (own.get(g[0]) ?? new Set()).add(edition));
        }
      }
    }
  }
  titles.sort((a, b) => a[1] - b[1]);
  return { all: [...new Set([...plan.names, ...titles.map((t) => t[0])])], theirs: [...new Set([...plan.names, ...titles.filter((t) => !t[2]).map((t) => t[0])])], own };
}

/** Which host a Wikivoyage request is to, for the words about it: English's is just Wikivoyage. @param {string} edition */
const voyageWhere = (edition) => (edition === 'en' ? 'Wikivoyage' : `${edition}.wikivoyage.org`);

/**
 * Which names have a guide in an edition of Wikivoyage, in their order (redirects followed, variants converted, disambiguation pages left out), and
 * which have no page at all (a disambiguation page is not none: the edition lists the name as several places). In another edition each guide has
 * `en` too, English's page it links to. Only names are sent.
 * @param {string[]} names @param {string} edition @param {Look} look
 * @returns {Promise<{ guides: { title: string, asked: string[], en?: string }[], missing: Set<string> }>}
 */
async function findGuides(names, edition, look) {
  const candidates = [...new Set(names.flatMap(guideTitles))];
  /** @type {Map<string, string | null>} what each candidate leads to */
  const resolved = new Map();
  /** @type {Set<string>} the candidates that lead to a disambiguation page */
  const lists = new Set();
  /** @type {Map<string, string>} each page's English title (another edition's) */
  const english = new Map();
  // Another edition's pages come with their link to English (one at most, so an answer is never continued, as linksIn's).
  const props = edition === 'en' ? 'pageprops' : `pageprops%7Clanglinks&lllang=en&lllimit=${TITLES_PER_ASK}`;
  for (const { titles, query } of await look(edition, `redirects=1&converttitles=1&prop=${props}&ppprop=disambiguation`, candidates)) {
    const q = query ?? {};
    const steps = new Map([...(Array.isArray(q.normalized) ? q.normalized : []), ...(Array.isArray(q.converted) ? q.converted : []), ...(Array.isArray(q.redirects) ? q.redirects : [])]
      .filter((x) => typeof x?.from === 'string' && typeof x?.to === 'string').map((x) => [x.from, x.to]));
    const pages = (Array.isArray(q.pages) ? q.pages : []).filter((p) => typeof p?.title === 'string' && !p.missing && !p.invalid);
    const ambiguous = new Set(pages.filter((p) => p.pageprops && typeof p.pageprops === 'object' && 'disambiguation' in p.pageprops).map((p) => p.title));
    const ok = new Set(pages.map((p) => p.title).filter((t) => !ambiguous.has(t)));
    for (const p of pages) {
      const link = (Array.isArray(p.langlinks) ? p.langlinks : []).find((/** @type {any} */ l) => l?.lang === 'en' && typeof l.title === 'string' && l.title);
      if (link) english.set(p.title, link.title);
    }
    for (const c of titles) {
      let t = c;
      for (let k = 0; k < 3 && steps.has(t); k++) t = /** @type {string} */ (steps.get(t));
      resolved.set(c, ok.has(t) ? t : null);
      if (ambiguous.has(t)) lists.add(c);
    }
  }
  /** @type {Map<string, Set<string>>} */
  const guides = new Map();
  /** @type {Set<string>} */
  const missing = new Set();
  for (const n of names) {
    const t = guideTitles(n).map((c) => resolved.get(c)).find((x) => typeof x === 'string');
    if (!t) {
      if (!guideTitles(n).some((c) => lists.has(c))) missing.add(n);
      continue;
    }
    if (!guides.has(t)) guides.set(t, new Set());
    guides.get(t)?.add(n);
  }
  return { guides: [...guides].map(([title, asked]) => ({ title, asked: [...asked], ...(english.has(title) ? { en: english.get(title) } : {}) })), missing };
}

/**
 * The titles an edition's guides have in another edition, by their links, asked of the guides' own Wikivoyage (English's, or the edition's whose
 * page a guide only it has is; only titles are sent): a guide with none there is not in the map. A page has one link at most in an edition, so an
 * answer about TITLES_PER_ASK of them holds as many links at most and is never continued.
 * @param {string[]} titles the guides' own @param {string} from their edition @param {string} edition @param {Look} look
 * @returns {Promise<Map<string, string>>}
 */
async function linksIn(titles, from, edition, look) {
  /** @type {Map<string, string>} */
  const out = new Map();
  for (const { query } of await look(from, `prop=langlinks&lllang=${edition}&lllimit=${TITLES_PER_ASK}`, titles)) {
    for (const p of Array.isArray(query?.pages) ? query.pages : []) {
      const link = (Array.isArray(p?.langlinks) ? p.langlinks : []).find((/** @type {any} */ l) => l?.lang === edition && typeof l.title === 'string' && l.title);
      if (titles.includes(p?.title) && link) out.set(p.title, link.title); // an answer kept may speak of a guide the pack no longer has
    }
  }
  return out;
}

/**
 * A Wikivoyage guide's text in an edition, with its sections marked "== See ==", following a redirect there.
 * @param {string} edition @param {string} title its title there @param {Ask} ask @param {Record<string, string>} headers
 */
async function article(edition, title, ask, headers) {
  const where = voyageWhere(edition);
  /* en */ const r = await ask(`${voyageApi(edition)}?action=query&format=json&formatversion=2&origin=*&redirects=1&prop=extracts&explaintext=1&exsectionformat=wiki&titles=${encodeURIComponent(title)}`, { headers }, where);
  const info = wikiSaid(r);
  if (info) throw fault(/* en */ `${where} said: ${info}.`, { code: 'said', where, info });
  const text = Array.isArray(r?.query?.pages) ? r.query.pages[0]?.extract : undefined;
  if (typeof text !== 'string' || !text.trim()) throw fault(/* en */ `${where} sent no text for ${title}.`, { code: 'no-text', where, title });
  return text;
}

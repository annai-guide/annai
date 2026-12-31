import { McpClient, toolOutput } from '../mcp/client.js';
import { answerJSON } from '../../core/answer.js';
import { nominatimTurn, nominatimLanguages } from '../../core/nominatim.js';
import { editionsOf, articleUrl, pageUrl, wikiSaid, guideEditions, wikimediaTurn, VOYAGE_COUNT } from '../../core/wiki.js';
import { cut, CHAIN, ROWS } from '../../core/web-search.js';
import { anySignal } from '../../core/signals.js';
import { t } from '../../core/l10n.js';
import { thrownWords } from '../../core/errors.js';

/**
 * annai's free search: Exa, Parallel and Firecrawl, which answer a web app's search with no key, each through its MCP address,
 * and a floor of Wikivoyage, Wikipedia and Nominatim that is always there. They are annai's own search providers, not MCP
 * servers the user added: Shiori sees only web_search. Only the words searched go to them, with a random id for the conversation to
 * Parallel (its free tier counts by it) and the address of a page to Exa when it reads one.
 */

/** The longest a free service has to answer before the next one is tried. */
const LIMIT_MS = 12_000;
/** The articles asked of each edition's search, and the most the floor gives in all (8 in all, not per edition), taken in turn from the editions that found any: the chain's own ROWS, as the floor asked before editions. */
const ARTICLES = ROWS;
/** The official websites asked of Nominatim for the place. */
const PLACES = 3;
/**
 * The floor's rows, which the chain cuts its answer to in place of ROWS (web/index.js, for the provider of kind 'knowledge', which only the web
 * plugin's own can be): each part at its most (a guide in every edition annai asks, the PLACES websites, and the ARTICLES articles in all, taken in
 * turn from the editions that found any), so none takes another's rows: with 8, five editions left no article (2026-11-20).
 */
export const FLOOR_ROWS = VOYAGE_COUNT + PLACES + ARTICLES;

/**
 * The whole floor's time, every part and try. The chain keeps CHAIN.reserve (10 s) for the floor (web/index.js reserveFor); the floor ends a
 * second inside it, so the chain's stop never drops its rows. Its requests to Wikimedia take turns, 3 at once in the order asked (wiki.js
 * wikimediaTurn): each edition's Wikipedia search first, then the guide's (one request to English for its best match with text and links, then
 * its other editions' pages at once). At 2.5 s an answer that is three answers in series, 7.5 s, when each edition's first search finds
 * something: the articles come from every edition listed (their searches are the first asked), 8 in all, one edition's after another's, so with
 * more than eight editions the last ones' first articles don't fit; with up to four editions every guide comes too, with five the last guide's
 * page is cut, and with six English's guide alone comes (its request ends at 7.5 s, any page after it at 10 s, past the 9 s; fake timers,
 * 2026-11-20; the plugin-web test runs three). At 3 s an answer the other editions' pages are cut from three editions on. Where an edition's
 * first search finds nothing, its next tries queue first and the guide's pages drop. What came is the answer.
 */
export const FLOOR_MS = { ms: CHAIN.reserve - 1_000 };

/**
 * A failure in words, keeping the HTTP status and kind the chain judges it by; a stop stays a stop.
 * @param {string} name @param {any} e
 */
function failure(name, e) {
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return e;
  const s = e?.status;
  // A free service that now asks for a key has closed its free tier to annai: told so, and left alone for a while.
  /* en */
  if (e?.kind === 'auth') return Object.assign(new Error(`${name} now asks for a key`), { status: s, kind: 'auth', rest: true });
  /* en */
  const why = s ? `${name} answered ${s}${s === 429 ? ' (its free limit)' : ''}`
    : e?.kind === 'cors' || e?.kind === 'network' || e instanceof TypeError ? `${name} couldn't be reached`
      : e?.kind === 'answer' ? `${name} sent an answer annai can't read` : `${name}: ${thrownWords(e)}`;
  return Object.assign(new Error(why), { status: s, kind: e?.kind });
}

/** One client for each service's address for the page's life, so a session that a server wants is started once and then reused. @type {Map<string, McpClient>} */
const clients = new Map();
/** Lets go of them (for tests). */
export function forgetClients() {
  clients.clear();
}

/**
 * One call of an MCP search tool: a single request, no session unless the server wants one. Its result, or a failure in words.
 * @param {string} name @param {string} url @param {Record<string, string>} headers @param {string} tool @param {any} args @param {{ fetch: any, signal: AbortSignal }} c
 */
async function callTool(name, url, headers, tool, args, c) {
  try {
    let client = clients.get(url);
    if (!client) clients.set(url, client = new McpClient({ url, server: name, auth: async () => headers, stateless: true }));
    const result = await client.callTool(tool, args, { fetch: c.fetch, signal: c.signal });
    const out = toolOutput(result);
    if (out.isError) throw Object.assign(new Error(cut(out.content, 200)), { status: /rate.?limit|too many/i.test(out.content) ? 429 : undefined });
    return { text: out.content, result };
  } catch (e) {
    throw failure(name, e);
  }
}

/** @param {string} text */
const parseJSON = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const EXA = { name: 'Exa', url: 'https://mcp.exa.ai/mcp', headers: { 'x-exa-source': 'annai' } };
/** Exa is asked for its answer in JSON: its advanced search, which the address lists. */
const EXA_SEARCH = { url: `${EXA.url}?tools=web_search_advanced_exa`, tool: 'web_search_advanced_exa' };

/** @type {import('../../core/web-search.js').SearchProvider[]} */
export const FREE_PROVIDERS = [
  {
    id: 'exa', name: 'Exa', kind: 'web', free: true, limitMs: LIMIT_MS,
    async search(query, c) {
      // With highlights: without them this tool gives each page's whole text.
      const { text } = await callTool(EXA.name, EXA_SEARCH.url, EXA.headers, EXA_SEARCH.tool, { query, objective: query, numResults: c.limit, enableHighlights: true }, c);
      const found = parseJSON(text)?.results;
      return (Array.isArray(found) ? found : []).map((/** @type {any} */ r) => ({ title: r?.title, url: r?.url, snippet: Array.isArray(r?.highlights) ? r.highlights.join(' ') : '' }));
    },
  },
  {
    id: 'parallel', name: 'Parallel', kind: 'web', free: true, limitMs: LIMIT_MS,
    async search(query, c) {
      // session_id is what Parallel's free tier counts by: the conversation's, made in memory by the chain.
      /* en */
      const { text, result } = await callTool('Parallel', 'https://search.parallel.ai/mcp', {}, 'web_search', { objective: query, search_queries: [query], ...(c.session ? { session_id: c.session } : {}) }, c);
      const found = result?.structuredContent?.results ?? parseJSON(text)?.results;
      return (Array.isArray(found) ? found : []).map((/** @type {any} */ r) => ({ title: r?.title, url: r?.url, snippet: Array.isArray(r?.excerpts) ? r.excerpts.join(' ') : r?.excerpts }));
    },
  },
  {
    id: 'firecrawl', name: 'Firecrawl', kind: 'web', free: true, limitMs: LIMIT_MS,
    async search(query, c) {
      /* en */
      const { text } = await callTool('Firecrawl', 'https://mcp.firecrawl.dev/v2/mcp', {}, 'firecrawl_search', { query, objective: query, limit: c.limit }, c);
      const data = parseJSON(text)?.data;
      return (Array.isArray(data?.web) ? data.web : Array.isArray(data) ? data : []).map((/** @type {any} */ r) => ({ title: r?.title, url: r?.url, snippet: r?.description ?? r?.markdown }));
    },
  },
];

/**
 * A page's text through Exa, a keyless reader (after the site itself and Jina Reader).
 * @param {string} href @param {number} chars the most characters to ask for @param {{ fetch: any, signal: AbortSignal }} c
 */
export async function exaRead(href, chars, c) {
  const { text } = await callTool(EXA.name, EXA.url, EXA.headers, 'web_fetch_exa', { urls: [href], maxCharacters: chars }, c);
  return text;
}

const STOP = new Set(['the', 'and', 'for', 'are', 'was', 'does', 'what', 'when', 'where', 'which', 'who', 'how', 'can', 'you', 'with', 'from', 'that', 'this', 'about', 'have', 'has', 'into', 'any', 'today']);
/** The words of a question worth searching an encyclopedia for. @param {string} query */
const keywords = (query) => (query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((w) => !STOP.has(w));

/**
 * The floor: a Wikivoyage guide's lines that answer the query, Nominatim's official websites for the place, and Wikipedia's matching
 * articles, in the reading order. Encyclopedic, not web search; always reachable, and credited.
 * @param {() => Promise<import('../../core/languages.js').Language[]>} orderOf
 * @returns {import('../../core/web-search.js').SearchProvider}
 */
export const knowledgeFloor = (orderOf) => ({
  id: 'wiki', name: /* en */ 'Wikivoyage, Wikipedia and Nominatim', shown: t`Wikivoyage, Wikipedia and Nominatim`, kind: 'knowledge', always: true, limitMs: LIMIT_MS,
  /** @param {string} query @param {{ fetch: any, signal: AbortSignal }} c */
  async search(query, { fetch: get, signal }) {
    // One time for the whole floor, from the start of its search (the settings read counts): what has answered by then is its answer.
    const late = AbortSignal.timeout(FLOOR_MS.ms);
    const stop = anySignal([signal, late]);
    const order = await orderOf();
    const found = keywords(query);
    const want = found.length ? found : [query.trim().toLowerCase()];
    const enc = encodeURIComponent;
    /** A request, Wikimedia's at its turn (wiki.js wikimediaTurn). @param {string} url @param {() => Promise<void>} [first] a wait first */
    const json = async (url, first) => {
      const host = new URL(url).hostname;
      try {
        await first?.();
        const data = await wikimediaTurn(url, async () => {
          const res = await get(url, { signal: stop, referrerPolicy: 'origin' });
          if (!res.ok) throw Object.assign(new Error(`${host} answered ${res.status}`), { status: res.status });
          return answerJSON(res, host);
        }, stop);
        const said = wikiSaid(data);
        if (said) throw new Error(`${host} said: ${said}`);
        return data;
      } catch (e) {
        throw late.aborted ? Object.assign(new Error(`${host} didn't answer in time`), { late: true }) : e;
      }
    };
    const api = (/** @type {string} */ host, /** @type {string} */ qs) => `https://${host}/w/api.php?${qs}&format=json&origin=*`;
    // Questions rarely match whole; fewer words are tried when all of them find nothing, a host's tries one after another and the hosts at once.
    const tries = [...new Set([want.join(' '), want.slice(0, 3).join(' '), want.slice(0, 2).join(' ')])].filter(Boolean);
    /** A host's hits for the first of the tries that finds any; it fails when the host does. @param {string} host @returns {Promise<any[]>} */
    const hits = async (host) => {
      for (const q of tries) {
        /* en */
        const found = (await json(api(host, `action=query&list=search&srlimit=${ARTICLES}&srsearch=${enc(q)}`)))?.query?.search;
        if (Array.isArray(found) && found.length) return found;
      }
      return [];
    };
    // The guide: English's best match with its text and its links to the other editions, in one request a try (generator=search: the same top
    // hit as list=search, checked on four queries, 2026-11-20), and its other editions' pages by the titles it links to (a search of a smaller
    // edition found wrong guides). An edition whose page doesn't come, or is missing, is left out.
    const voyage = guideEditions(editionsOf(order));
    const page = async (/** @type {string} */ e, /** @type {string} */ title) => /** @type {any} */ (Object.values((await json(api(`${e}.wikivoyage.org`, `action=query&formatversion=2&prop=extracts&explaintext=1&redirects=1&titles=${enc(title)}`)))?.query?.pages ?? {})[0]);
    const score = (/** @type {string} */ l) => want.filter((w) => l.toLowerCase().includes(w)).length;
    /** A guide's row: its lines that share the query's words, else its first two. @param {string} e @param {any} p @param {string} title */
    const guideRow = (e, p, title) => {
      const lines = String(p?.extract ?? '').split('\n').map((l) => l.trim()).filter((l) => l.length > 20);
      const picked = lines.filter((l) => score(l) > 0).sort((a, b) => score(b) - score(a)).slice(0, 3);
      return { title: /* en */ `${title} (Wikivoyage)`, url: pageUrl(`${e}.wikivoyage.org`, title), snippet: (picked.length ? picked : lines.slice(0, 2)).join(' ') };
    };
    const guide = async () => {
      /** @type {any} */
      let english;
      for (const q of tries) {
        /* en */
        english = (await json(api('en.wikivoyage.org', `action=query&formatversion=2&generator=search&gsrsearch=${enc(q)}&gsrlimit=1&prop=extracts%7Clanglinks&explaintext=1&lllimit=500`)))?.query?.pages?.[0];
        if (english) break;
      }
      if (typeof english?.title !== 'string') return [];
      const links = new Map((Array.isArray(english.langlinks) ? english.langlinks : []).filter((/** @type {any} */ l) => typeof l?.title === 'string' && l.title).map((/** @type {any} */ l) => [l.lang, l.title]));
      const rows = await Promise.all(voyage.map((e) => {
        if (e === 'en') return [guideRow(e, english, english.title)];
        const title = links.get(e);
        return title ? page(e, title).then((p) => (p && p.missing === undefined && typeof p.extract === 'string' ? [guideRow(e, p, title)] : []), () => []) : [];
      }));
      return rows.flat();
    };
    const places = async () => {
      // one request a second to Nominatim for the whole app, but only while the floor has time
      const found = await json(`https://nominatim.openstreetmap.org/search?q=${enc(want.join(' '))}&format=jsonv2&extratags=1&limit=${PLACES}&accept-language=${enc(nominatimLanguages(order))}`, () => nominatimTurn(stop));
      /* en */
      return (Array.isArray(found) ? found : []).filter((f) => f?.extratags?.website)
        .map((f) => ({ title: f.name || f.display_name, url: f.extratags.website, snippet: [f.display_name, f.extratags.opening_hours ? `Hours: ${f.extratags.opening_hours}` : ''].filter(Boolean).join('. ') }));
    };
    // Every part asks at once, each edition too, Wikipedia's editions first, in the reading order, then the guide (FLOOR_MS). The rows are what answered: the guide's, Nominatim's websites,
    // and the articles of the editions that found any, taken in turn in the reading order (each edition's first, then each one's second…),
    // ARTICLES in all (8, not per edition): a word search finds each edition's own hits, so every edition that found any is heard, as far as the 8
    // reach. With no rows, the first failure is the failure, in words; with none, nothing found.
    const editions = editionsOf(order);
    const asked = editions.map((e) => hits(`${e}.wikipedia.org`));
    const parts = await Promise.allSettled([guide(), places(), ...asked]);
    const [guideRows, placeRows, ...editionHits] = parts;
    const each = editionHits.map((g, k) => (g.status === 'fulfilled' ? g.value.map((h) => ({ title: /* en */ `${h.title} (Wikipedia)`, url: articleUrl(editions[k], h.title), snippet: h.snippet })) : []));
    /** @type {{ title: string, url: string, snippet: string }[]} */
    const articles = [];
    for (let n = 0; articles.length < ARTICLES && each.some((hs) => hs.length > n); n++) for (const hs of each) if (n < hs.length && articles.length < ARTICLES) articles.push(hs[n]);
    const rows = [
      ...(guideRows.status === 'fulfilled' ? guideRows.value : []),
      ...(placeRows.status === 'fulfilled' ? placeRows.value : []),
      ...articles,
    ];
    const bad = /** @type {PromiseRejectedResult | undefined} */ (parts.find((x) => x.status === 'rejected'));
    if (!rows.length && bad) throw bad.reason;
    return rows;
  },
});

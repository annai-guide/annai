import { addressLinks, safeHref, site } from '../markdown.js';
import { typeForPath } from '../paths.js';
import { storedTexts } from './log.js';

/** Which addresses fetch opens (spec §7.2): what the user typed in this conversation, or a search of hers found. Who gave an address decides, never what is in it. */

/** An address as two are compared: no scheme, no `www.`; null for none. @param {string} address */
function plain(address) {
  const href = safeHref(address);
  if (!href) return null;
  const u = new URL(href);
  return `${site(u.host)}${u.pathname}${u.search}${u.hash}`;
}

const LETTER = String.raw`\p{Script=Latin}\p{Nd}`;
/** A site's name as people type it, its scheme (a full-width colon too) or not, and what follows it to the next space: `kelp.example`, `www.kelp.example/menu`, in Japanese or Chinese words with no space too. Not a time (5.30), nor a mail address's. */
const SITE = new RegExp(String.raw`(?<![${LETTER}@._~/%=&?#+-])(https?[:：]\/\/)?(((?:[${LETTER}-]+\.)+\p{Script=Latin}{2,})(?::\d+)?(?![${LETTER}_@-]|\.[${LETTER}])(?:[/?#]\S*)?)`, 'giu');

/**
 * The addresses in what the user typed, as chat's links are read, with a site's bare name one too; a file's name (notes.md) is none. And each from its `http:` or `https:` to the next space: an
 * address may hold brackets, or end in a stop of its own. @param {string} text
 */
const typedIn = (text) => addressLinks(text.replace(SITE, (all, scheme, address, name) => (scheme || /^www\./i.test(name) || typeForPath(name) === 'application/octet-stream' ? `https://${address} ` : all)))
  .flatMap((x) => (x.t === 'a' ? [x.href] : [])).concat(text.match(/https?:\S+/gi) ?? []);

/** An address's page: its site and path without a `?` or `#` part, closed with a slash. The pages that hang under it start with it; under a front page's, the whole site does. @param {string} address */
const page = (address) => plain(address.split(/[?#]/)[0])?.replace(/\/*$/, '/');

/** The column each search tool keeps its addresses in; reverse answers in JSON. What stands in the other columns (a name, a page's own words) gives none. @type {Record<string, string>} */
const COLUMN = { web_search: 'url', nearby: 'note', geocode: 'website', reverse: '' };

/** A search answer's addresses: each cell's first word (a website; in an article's row from the offline pack, its summary's first), and the Wikipedia article addresses in it. @param {string} tool @param {string} answer */
function found(tool, answer) {
  let cells;
  if (tool === 'reverse') {
    try {
      cells = [JSON.parse(answer).website];
    } catch {
      return []; // nothing known there
    }
  } else {
    const [head, ...rows] = answer.split('\n').map((l) => l.split('\t'));
    const at = ['title', 'name'].includes(head[0]) ? head.indexOf(COLUMN[tool]) : -1; // a table's own head, not words that repeat the question
    cells = rows.map((r) => r[at]);
  }
  return cells.flatMap((c) => String(c ?? '').split(' ').filter((a, i) => !i || /^https:\/\/[a-z-]+\.wikipedia\.org\/wiki\//.test(a))).map((a) => (/^https?:/i.test(a) ? a : `https://${a}`));
}

/** Whether the user typed an address in this conversation, or a search found it, read from the log when asked. @param {import('../types.js').Store} store @param {string} scope @param {string} address */
export async function given(store, scope, address) {
  const want = plain(address);
  const asked = page(address);
  if (!asked) return false;
  const events = await store.tx(['events'], 'readonly', async (t) => {
    // What was said before a trip was brought in was said to someone else's Shiori: its file's end (scopes.js fileEnd), or, in one from before that mark, its import.
    const brought = (await t.listEvents(scope, { types: ['import'], reverse: true })).find((e) => e.data?.mine === false || (e.data?.kind === 'trip' && !e.data.mine));
    return t.listEvents(scope, { types: ['msg.user', 'tool.result', 'model.turn'], after: brought?.seq ?? 0, reverse: true }); // newest first: a long trip costs no walk
  });
  for (const e of events) {
    const d = e.data ?? {};
    if (e.type === 'model.turn') { // a provider's own search: the sources it names; fetch's own step is a model's reading of one page, no search
      if (d.tag !== 'fetch' && d.citations?.some((/** @type {any} */ c) => plain(c.url) === want)) return true;
    } else if (e.type === 'tool.result') {
      if (d.ok && Object.hasOwn(COLUMN, d.name) && found(d.name, String({ ...d, ...(await storedTexts(store, e)) }.content)).some((a) => plain(a) === want)) return true;
    } else if (d.typed) { // sent from the type box
      const text = String({ ...d, ...(await storedTexts(store, e)) }.text);
      // Each address found, as it is, and as read again up to its first character that is neither ASCII nor Latin: Japanese or Chinese written straight after an address ends it there.
      const typed = typedIn(text).flatMap((a) => [a, ...typedIn(a.split(/[^!-~\p{Script=Latin}]/u)[0])]);
      if (typed.map(page).some((a) => a && asked.startsWith(a))) return true;
    }
  }
  return false;
}

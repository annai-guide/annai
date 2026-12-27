import { h } from './dom.js';
import { parseInline, parseMarkdown, addressLinks, leadsTo, safeHref } from '../core/markdown.js';

/**
 * annai's own small Markdown renderer (spec §15): model output, read by src/core/markdown.js, becomes DOM nodes, never HTML.
 * @typedef {import('../core/markdown.js').Inline} Inline
 */

/** A line's words, their links, bold, italic and code drawn, never blocks: a model's words in a line annai draws (a reminder, a line of hers no voice said). @param {string} src */
export const inlineMarkdown = (src) => inlineNodes(parseInline(src));

/** Words of hers said aloud, as said, addresses alone tappable, as a card's links. @param {string} src */
export const linkedAddresses = (src) => inlineNodes(addressLinks(src));

/**
 * A web link whose name or address isn't annai's (Shiori's, a package's): where it leads stands after the name, small (leadsTo). Null for what is no web address (safeHref).
 * @param {string} href @param {(Node | string)[]} name @param {Record<string, any>} [attrs]
 */
export function webLink(href, name, attrs = {}) {
  if (!safeHref(href)) return null;
  const a = h('a', { ...attrs, href, target: '_blank', rel: 'noopener noreferrer' }, ...name);
  const host = leadsTo(a.textContent, href);
  if (host) a.append(' ', h('bdi', { class: 'leads', dir: 'ltr', text: `(${host})` }));
  return a;
}

/** @param {Inline[]} c @returns {(Node | string)[]} */
function inlineNodes(c) {
  return c.map((x) => {
    if (x.t === 'text') return x.v;
    if (x.t === 'code') return h('code', { text: x.c });
    if (x.t === 'b') return h('strong', {}, ...inlineNodes(x.c));
    if (x.t === 'i') return h('em', {}, ...inlineNodes(x.c));
    return webLink(x.href, inlineNodes(x.c));
  });
}

/** @param {string} src @param {Record<string, any>} [attrs] the words' language and direction: the language is the block's, the direction each paragraph's own */
export function renderMarkdown(src, attrs = {}) {
  const { dir, ...rest } = attrs;
  return h('div', { class: 'md', ...rest }, ...parseMarkdown(src).map((b) => {
    if (b.t === 'p') return h('p', { dir }, ...inlineNodes(b.c));
    if (b.t === 'h') return h('p', { class: 'md-h', dir }, ...inlineNodes(b.c));
    if (b.t === 'pre') return h('pre', { class: 'mono', text: b.v });
    return h(b.t, { dir }, ...b.items.map((it, i) => h('li', { value: b.t === 'ol' ? b.values[i] : null }, ...inlineNodes(it))));
  }));
}

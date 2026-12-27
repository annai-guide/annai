/**
 * A stand-in page for unit tests that draw a whole screen of annai's in node: the least of the DOM the screens touch, with real listeners, so a test can
 * read what a screen says and tap it. It lays nothing out: what depends on size, scroll or CSS is the browser tests'. Import it, call standInPage(), and
 * import the screens after it (some read the page as they load).
 */
class PageNode {
  constructor() {
    /** @type {any[]} */
    this.childNodes = [];
    /** @type {any} */
    this.parentNode = null;
  }
  get isConnected() { return true; }
  get parentElement() { return this.parentNode; }
  /** @param {...any} cs */
  append(...cs) {
    for (const c of cs) {
      const n = c instanceof PageNode ? c : new PageText(String(c));
      if (n.parentNode) n.parentNode.childNodes = n.parentNode.childNodes.filter((/** @type {any} */ x) => x !== n); // a node is in one place
      n.parentNode = this;
      this.childNodes.push(n);
    }
  }
  /** @param {any} n */
  prepend(n) { this.insertBefore(n, this.childNodes[0]); }
  /** @param {any} n */
  after(n) { this.parentNode.insertBefore(n, this.parentNode.childNodes[this.parentNode.childNodes.indexOf(this) + 1]); }
  /** @param {...any} cs */
  replaceChildren(...cs) {
    this.childNodes = [];
    this.append(...cs);
  }
  /** @returns {string} */
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) {
    this.childNodes = [];
    if (v !== '') this.append(String(v));
  }
  /** @param {any} n @param {any} before the child it goes in front of; null: the end */
  insertBefore(n, before) {
    if (n === before) return n; // where it is: a browser leaves it there
    if (n.parentNode) n.parentNode.childNodes = n.parentNode.childNodes.filter((/** @type {any} */ x) => x !== n);
    n.parentNode = this;
    const at = this.childNodes.indexOf(before);
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, n);
    return n;
  }
  /** @param {any} n */
  contains(n) {
    for (let x = n; x; x = x.parentNode) if (x === this) return true;
    return false;
  }
}

class PageText extends PageNode {
  /** @param {string} text */
  constructor(text) {
    super();
    this.data = text;
  }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
}

/** An element: `querySelector(All)` takes tags and single classes ("a", ".acts", "button, a"); `tap()` runs its click listeners, each awaited. */
export class PageElement extends PageNode {
  /** @param {string} tag */
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    /** @type {Record<string, string>} */
    this.attrs = {};
    this.dataset = {};
    /** @type {Record<string, ((e: any) => any)[]>} */
    this.listeners = {};
    this.className = '';
    this.hidden = this.disabled = false;
    this.scrollTop = 0;
    this.style = { setProperty() {}, removeProperty() {} };
    const names = () => this.className.split(/\s+/).filter(Boolean);
    this.classList = {
      add: (/** @type {string[]} */ ...c) => { this.className = [...new Set([...names(), ...c])].join(' '); },
      remove: (/** @type {string[]} */ ...c) => { this.className = names().filter((x) => !c.includes(x)).join(' '); },
      toggle: (/** @type {string} */ c, on = !names().includes(c)) => { this.classList[on ? 'add' : 'remove'](c); },
      contains: (/** @type {string} */ c) => names().includes(c),
    };
  }
  /** @returns {PageElement[]} */
  get children() { return this.childNodes.filter((c) => c instanceof PageElement); }
  get childElementCount() { return this.children.length; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get firstElementChild() { return this.children[0] ?? null; }
  get nextElementSibling() { const all = this.parentNode?.children ?? []; return all[all.indexOf(this) + 1] ?? null; }
  /** @param {string} k @param {unknown} v */
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k === 'hidden' || k === 'disabled') this[k] = true;
  }
  /** @param {string} k */
  getAttribute(k) { return this.attrs[k] ?? null; }
  /** @param {string} k */
  removeAttribute(k) { delete this.attrs[k]; }
  /** @param {string} k */
  hasAttribute(k) { return k in this.attrs; }
  /** @param {string} type @param {(e: any) => any} fn */
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener() {}
  remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((/** @type {any} */ x) => x !== this); }
  getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 }; }
  focus() {}
  showModal() {}
  /** A dialog's. @param {string} [value] */
  close(value) {
    this.returnValue = value;
    for (const fn of this.listeners.close ?? []) fn({});
  }
  /** @param {string} selector as querySelectorAll's @returns {PageElement | null} this element or the nearest around it that matches */
  closest(selector) {
    for (let x = /** @type {any} */ (this); x instanceof PageElement; x = x.parentNode) if (x.matches(selector)) return x;
    return null;
  }
  /** @param {string} selector */
  matches(selector) {
    return selector.split(',').map((s) => s.trim()).some((s) => (s.startsWith('.') ? this.classList.contains(s.slice(1)) : this.tagName === s.toUpperCase()));
  }
  /** @param {string} selector @returns {PageElement[]} */
  querySelectorAll(selector) {
    return this.children.flatMap((c) => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  /** @param {string} selector */
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  async tap() { for (const fn of this.listeners.click ?? []) await fn({ currentTarget: this, target: this, preventDefault() {}, stopPropagation() {} }); }
}

/** A node's pieces of text, in reading order. @param {PageNode} node @returns {PageNode[]} */
const textsOf = (node) => node.childNodes.flatMap((c) => (c instanceof PageText ? [c] : textsOf(c)));

/** Puts the stand-in page in node's globals, once per test file (each runs in a process of its own). @param {string} [hash] */
export function standInPage(hash = '#/trips') {
  const quiet = { addEventListener() {}, removeEventListener() {} };
  class Watcher { observe() {} disconnect() {} }
  const parts = {
    Node: PageNode, Element: PageElement, HTMLElement: PageElement, NodeFilter: { SHOW_TEXT: 4 }, ResizeObserver: Watcher, MutationObserver: Watcher,
    location: { hash, href: `https://annai.example.test/${hash}`, origin: 'https://annai.example.test', pathname: '/', search: '' },
    history: { state: null, pushState() {}, replaceState() {}, back() {} },
    document: {
      ...quiet, visibilityState: 'visible', body: new PageElement('body'), documentElement: new PageElement('html'), activeElement: null,
      createElement: (/** @type {string} */ tag) => new PageElement(tag), createElementNS: (/** @type {string} */ _ns, /** @type {string} */ tag) => new PageElement(tag),
      createTextNode: (/** @type {string} */ s) => new PageText(s), createTreeWalker: (/** @type {PageNode} */ root) => { const texts = textsOf(root); return { nextNode: () => texts.shift() ?? null }; }, querySelector: () => null, querySelectorAll: () => [],
    },
    ...quiet, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, getComputedStyle: () => ({ getPropertyValue: () => '' }), matchMedia: () => ({ matches: false, ...quiet }),
    scrollTo() {}, scrollBy() {}, scrollY: 0, innerHeight: 800,
  };
  for (const [name, value] of Object.entries(parts)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

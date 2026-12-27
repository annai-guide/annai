import { after } from 'node:test';

// The least DOM annai's screens need to be drawn, read and tapped in Node. Import it before a screen (await import), and nothing else needs to be set.
class Node {}

export class El extends Node {
  /** @param {string} tag */
  constructor(tag) {
    super();
    this.tag = tag;
    /** @type {any[]} */ this.children = [];
    /** @type {Record<string, (e?: any) => any>} */ this.on = {};
    this.dataset = {};
    this.style = { setProperty() {} };
    this.checked = false;
    this.value = '';
    this.className = '';
    /** @type {Record<string, string>} */ this.attrs = {};
    const added = new Set();
    this.classList = { add: (/** @type {string} */ c) => added.add(c), remove: (/** @type {string} */ c) => added.delete(c), contains: (/** @type {string} */ c) => added.has(c) };
  }
  /** @param {string} k @param {unknown} v */
  setAttribute(k, v) { this.attrs[k] = String(v); }
  /** @param {string} k */
  removeAttribute(k) { delete this.attrs[k]; }
  get firstElementChild() { return this.children.find((c) => c instanceof El) ?? null; }
  /** @param {string} type @param {(e?: any) => any} fn */
  addEventListener(type, fn) { this.on[type] = fn; }
  dispatchEvent() { return true; }
  /** @param {...any} cs */
  append(...cs) { this.children.push(...cs); }
  /** @param {...any} cs */
  replaceChildren(...cs) { this.children = cs.filter((c) => c !== null && c !== undefined); }
  set textContent(v) { this.children = [{ text: String(v) }]; }
  /** @returns {string} */
  get textContent() { return this.children.map((c) => c.text ?? c.textContent).join(''); }
  /** Every element in it, in order. @returns {any[]} */
  get all() { return this.children.flatMap((c) => (c instanceof El ? [c, ...c.all] : [])); }
  /** The lines a person reads: each paragraph's text. @returns {string[]} */
  get lines() { return this.all.filter((e) => e.tag === 'p').map((e) => e.textContent).filter(Boolean); }
  /** A button by its words. @param {string} words */
  button(words) { return this.all.find((e) => e.tag === 'button' && e.textContent === words); }
  /** A checkbox by its label. @param {RegExp} words */
  box(words) { return this.all.find((e) => e.tag === 'label' && words.test(e.textContent))?.all.find((/** @type {any} */ e) => e.tag === 'input'); }
}

const env = /** @type {any} */ (globalThis);
const was = Object.fromEntries(['Node', 'location', 'document', 'addEventListener', 'removeEventListener', 'requestAnimationFrame'].map((k) => [k, env[k]]));
Object.assign(env, {
  Node, location: { href: 'https://annai.example.test/#/import', hash: '#/import' }, addEventListener() {}, removeEventListener() {}, requestAnimationFrame() {},
  document: { createElement: (/** @type {string} */ t) => new El(t), createElementNS: (/** @type {string} */ _ns, /** @type {string} */ t) => new El(t), createTextNode: (/** @type {string} */ text) => ({ text }) },
});
after(() => {
  for (const [k, v] of Object.entries(was)) if (v === undefined) delete env[k]; else env[k] = v;
});

/** Waits until ready() gives something, and gives it (undefined after 5 seconds). @template T @param {() => T} ready @returns {Promise<T>} */
export async function until(ready) {
  for (let i = 0; i < 500 && !ready(); i++) await new Promise((done) => setTimeout(done, 10));
  return ready();
}

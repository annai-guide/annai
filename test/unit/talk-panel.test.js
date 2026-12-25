import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';

// The least DOM that h and "Try this model" touch.
class Node {}
class El extends Node {
  /** @param {string} tag */
  constructor(tag) {
    super();
    this.tag = tag;
    /** @type {any[]} */ this.children = [];
    /** @type {Record<string, Function>} */ this.listeners = {};
    this.value = '';
  }
  setAttribute() {}
  /** @param {string} type @param {Function} fn */
  addEventListener(type, fn) { this.listeners[type] = fn; }
  /** @param {...any} cs */
  append(...cs) { this.children.push(...cs); }
  set textContent(v) { this.children = [{ textContent: v }]; }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
}
Object.assign(globalThis, { Node, document: { createElement: (/** @type {string} */ t) => new El(t), createTextNode: (/** @type {string} */ text) => ({ textContent: text }) } });

const { tryPanel } = await import('../../src/ui/talk-panel.js');

/** The first element of a tag under el. @param {any} el @param {string} tag @returns {any} */
const find = (el, tag) => (el.tag === tag ? el : (el.children ?? []).reduce((found, c) => found ?? find(c, tag), null));

test('"Try this model": a declined reply is the reply, with what it used, and the line it declined goes no more; one with no words says it declined', async () => {
  /** @type {string[][]} */
  const asked = [];
  const replies = [['Google blocked this reply for safety.', 'refusal'], ['', 'refusal'], ['Hi.', 'end']];
  const llm = {
    callModel: async (/** @type {any} */ c) => {
      asked.push(c.request.messages.map((/** @type {any} */ m) => m.parts[0].text));
      const [text, stop] = replies[asked.length - 1];
      return { reply: { text, stop, parts: [{ type: 'text', text }] }, usage: { input: 100, output: 10 }, cost: 0 };
    },
  };
  const panel = tryPanel({ llm, store: createMemoryStore() }, /** @type {any} */ ({ id: 'm', name: 'M' }));
  const [form, input, log] = ['form', 'textarea', 'ol'].map((tag) => find(panel, tag));
  /** @param {string} text */
  const say = async (text) => {
    input.value = text;
    await form.listeners.submit({ preventDefault() {} });
    return log.children.at(-1).children.map((/** @type {any} */ c) => c.textContent);
  };
  assert.deepEqual(await say('What does the sign say?'), ['Google blocked this reply for safety.', '110 tokens · free']);
  assert.deepEqual(await say('And now?'), ['It declined to answer.', '110 tokens · free']);
  await say('Hello');
  assert.deepEqual(asked, [['What does the sign say?'], ['And now?'], ['Hello']]);
});

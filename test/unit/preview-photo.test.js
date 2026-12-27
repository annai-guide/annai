import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standInPage, PageElement } from './page-kit.js';

// A stored photo on a booking's or a file's screen: loaded once, and on the screen with its height, so nothing under it moves; one the browser can't draw is its card.

standInPage();
const page = /** @type {any} */ (globalThis);
/** @type {string[]} the pictures loaded */
const loads = [];
let draws = true;
class Picture extends PageElement {
  constructor() {
    super('img');
    this.naturalWidth = 0;
  }
  set src(url) {
    loads.push(url);
    setImmediate(() => {
      this.naturalWidth = draws ? 40 : 0;
      const end = draws ? 'load' : 'error';
      /** @type {any} */ (this)[`on${end}`]?.({});
      for (const fn of this.listeners[end] ?? []) fn({});
    });
  }
}
page.Image = Picture;
const create = page.document.createElement;
page.document.createElement = (/** @type {string} */ tag) => (tag === 'img' ? new Picture() : create(tag));
const { filePreview } = await import('../../src/ui/preview.js');

test('a stored photo is loaded once, before its screen shows it, and its memory let go; one the browser cannot draw is its card', async (t) => {
  const revoked = t.mock.method(URL, 'revokeObjectURL', () => {});
  const ctx = { ws: { read: async () => ({ entry: { type: 'image/heic', hash: 'x' }, bytes: new Uint8Array([1]) }) } };
  const shown = /** @type {any} */ (await filePreview(ctx, 't', '/files/ticket.heic'));
  assert.deepEqual([shown.className, shown.naturalWidth, loads.length], ['file-preview', 40, 1]);
  assert.deepEqual(revoked.mock.calls.map((c) => c.arguments[0]), loads);
  draws = false;
  const card = /** @type {any} */ (await filePreview(ctx, 't', '/files/ticket.heic', { name: 'Ticket' }));
  assert.deepEqual([card.className, card.querySelector('.name').textContent, loads.length], ['file-card', 'Ticket', 2]);
  assert.deepEqual(revoked.mock.calls.map((c) => c.arguments[0]), loads);
});

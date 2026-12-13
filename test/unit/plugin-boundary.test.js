// A browser Event a plugin rejects with is an answer, and every place that makes a caught value's words makes them with one helper (boundary-next,
// 2026-12-13): the user's U148 (one counter, no stored state, a weak link never switches a plugin off) and chief's C671 (a thrown value that is
// neither an Error nor such an Event still counts). The engines' measured sentences for a failed request are plugins.test.js's; a run type's
// call is llm-call.test.js's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { Registry, isPluginBug, isFetchFailure } from '../../src/core/registry.js';
import * as errors from '../../src/core/errors.js';
import { runTool } from '../../src/core/agent/tools.js';
import { hostKit, codePlugin } from './package-kit.js';

/** The helper (a namespace's member, so the tests that don't need it run on a tree without it). @type {(e: unknown) => string} */
const thrownWords = /** @type {any} */ (errors).thrownWords;

/**
 * An Event as its listener gets it: fired at what failed, whose class is named as the browser names it (Node has no image or socket).
 * @param {string} name @param {Event} ev @returns {Event}
 */
function fired(name, ev) {
  const target = new ({ [name]: class extends EventTarget {} })[name]();
  /** @type {any} */
  let got;
  target.addEventListener(ev.type, (e) => { got = e; });
  target.dispatchEvent(ev);
  return got;
}
const tick = () => new Promise((ok) => setTimeout(ok, 0));

test("a browser Event with no words a plugin rejects with (an image, a script, a socket or an XHR that wouldn't load) is an answer, never a crash; an ErrorEvent, which carries words, and any other thrown value that is no Error still count (C671)", () => {
  for (const ev of [new Event('error'), fired('HTMLImageElement', new Event('error')), fired('XMLHttpRequest', new Event('timeout')), new CloseEvent('close', { code: 1006 })]) {
    assert.equal(isFetchFailure(ev), true, ev.type);
    assert.equal(isPluginBug(ev), false, ev.type);
  }
  assert.equal(isPluginBug(new ErrorEvent('error', { message: 'Uncaught Error: boom from worker' })), true);
  assert.equal(isPluginBug(Object.assign(new Event('error'), { message: 'its own words' })), true, 'an Event given words is no browser silence');
  for (const v of ['timeout', undefined, null, 42, { status: 503 }]) assert.equal(isPluginBug(v), true, String(v));
});

test("three rejections with a browser Event of a call annai reads no answer of (an avatar's setState) leave the plugin on, with one line naming the event, no count", async () => {
  /** @type {any[]} */
  const lines = [];
  const r = new Registry({ log: (ev) => { lines.push(ev); } });
  for (let i = 0; i < 3; i++) {
    r.settled('p', 'avatar setState', Promise.reject(fired('WebSocket', new Event('error'))));
    await tick();
  }
  assert.equal(r.isDisabled('p'), false);
  assert.deepEqual(lines.filter((l) => l.type === 'plugin.error').map((l) => l.data), [{ name: 'avatar setState', message: 'WebSocket error event' }]);
});

test("an ErrorEvent (a worker's script that threw) is a crash in its own words: three rejections switch the plugin off, each line its message and count (a pin: the same on main)", async () => {
  /** @type {any[]} */
  const lines = [];
  /** @type {any[]} */
  const told = [];
  const r = new Registry({ log: (ev) => { lines.push(ev); } });
  r.onDisabled((d) => told.push(d.message));
  for (let i = 0; i < 3; i++) {
    r.settled('p', 'avatar setState', Promise.reject(new ErrorEvent('error', { message: 'Uncaught Error: boom from worker' })));
    await tick();
  }
  assert.equal(r.isDisabled('p'), true);
  assert.deepEqual(lines.filter((l) => l.type === 'plugin.error').map((l) => [l.data.message, l.data.count]), [1, 2, 3].map((n) => ['Uncaught Error: boom from worker', n]));
  assert.deepEqual(told, ['Uncaught Error: boom from worker']);
});

test("a tool whose image wouldn't load (img.onerror = reject) fails three times with the event's words, which Shiori reads, and its plugin stays on", async () => {
  const { host, registry, store } = await hostKit();
  await host.install(codePlugin('pictures', `const Img = ({ HTMLImageElement: class extends EventTarget {} }).HTMLImageElement;
    annai.tools.register({ name: 'picture', description: 'A picture.', input: { type: 'object' }, run: () => new Promise((ok, reject) => {
      const img = new Img();
      img.addEventListener('error', reject);
      img.dispatchEvent(new Event('error'));
    }) });`));
  await host.start('pictures');
  const [tool] = registry.list('tool');
  const call = /** @type {any} */ ({ scope: 'trip-1', trip: 'trip-1', signal: new AbortController().signal, model: null, wake: 'w', author: 'shiori' });
  for (let i = 0; i < 3; i++) assert.deepEqual((await runTool(tool, {}, call, store)).output, { content: 'Error: HTMLImageElement error event', isError: true });
  assert.equal(registry.isDisabled('pictures'), false);
});

test("thrownWords: an error's message, an ErrorEvent's own, an Event with none named by what it was fired at and its type, anything else as text, as `String(e?.message ?? e)` said it", () => {
  assert.equal(thrownWords(fired('HTMLImageElement', new Event('error'))), 'HTMLImageElement error event');
  assert.equal(thrownWords(fired('XMLHttpRequest', new Event('timeout'))), 'XMLHttpRequest timeout event');
  assert.equal(thrownWords(new Event('error')), 'error event');
  assert.equal(thrownWords(new ErrorEvent('error', { message: 'Uncaught Error: boom from worker' })), 'Uncaught Error: boom from worker');
  assert.equal(thrownWords(new ErrorEvent('error')), '', 'an ErrorEvent with an empty message keeps it');
  // Every value but an Event with no words reads as the code read it before.
  for (const v of [new TypeError('Failed to fetch'), new DOMException('The operation was aborted.', 'AbortError'), 'timeout', '', undefined, null, 0, false, 42,
    { status: 503 }, { message: 7 }, { message: null }, [1, 2], Object.create(null, { message: { value: 'no prototype' } })]) {
    assert.equal(thrownWords(v), String(/** @type {any} */ (v)?.message ?? v), String(v?.constructor?.name ?? typeof v));
  }
});

test("no place in src/ makes a caught value's words with `?.message ?? <the value>` any more: each uses thrownWords (src/core/errors.js), so an Event's words are the same everywhere; a data field read so (`?.message ?? ''`) is no caught value", async () => {
  const root = new URL('../../src/', import.meta.url);
  /** @type {string[]} */
  const left = [];
  for (const name of await readdir(root, { recursive: true })) {
    if (!name.endsWith('.js') || name === 'core/errors.js') continue;
    const lines = (await readFile(new URL(name, root), 'utf8')).split('\n');
    for (const [i, line] of lines.entries()) if (/\?\.message \?\? [A-Za-z_$][\w$]*(?![\w$?.([])/.test(line)) left.push(`${name}:${i + 1}`);
  }
  assert.deepEqual(left, []);
});

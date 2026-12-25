// Test the microphone (Settings → Voice) and a transcription model's Test listen only while their screen is on show (spec §10.4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, micOpens, inTime } from './agent-kit.js';
import { clip, quiet, cat } from './voice-kit.js';
import { listenHere, speechTestPanel } from '../../src/ui/speech-check.js';

for (const how of ['its screen is left', 'its screen is left before the microphone opens', 'annai goes out of view']) {
  test(`a test's microphone: ${how}, and it closes at once, with nothing heard`, async (t) => {
    const k = await agentKit([[]], { voice: {} });
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const win = new EventTarget();
    const g = /** @type {any} */ (globalThis);
    Object.assign(g, { document: doc, addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win) });
    t.after(() => { for (const x of ['document', 'addEventListener', 'removeEventListener']) delete g[x]; });
    const leave = () => { win.dispatchEvent(new Event('hashchange')); };
    const early = how.includes('before');
    const heard = listenHere(k.voice, { seconds: 15, onSpeech: () => {} });
    if (early) leave();
    else {
      await until(() => k.platform.mic.isOpen());
      const line = await clip('where-eat');
      k.platform.mic.feed(cat(quiet(0.3), line.subarray(0, Math.round(line.length * 0.6))), 16_000); // they are speaking
      if (how === 'its screen is left') leave();
      else {
        doc.visibilityState = 'hidden';
        doc.dispatchEvent(new Event('visibilitychange'));
      }
    }
    await inTime(heard, 'at once, not after its 15 s');
    assert.equal(await heard, undefined, 'cut, not a wait that passed');
    assert.deepEqual([k.platform.mic.isOpen(), micOpens(k)], [false, early ? 0 : 1]);
  });
}

/** An element, as far as dom.js's h() makes one: what the panel holds and what its button does. */
class El {
  /** @type {any[]} */ children = [];
  /** @type {Record<string, any>} */ on = {};
  textContent = '';
  setAttribute() {}
  append(/** @type {any[]} */ ...c) { this.children.push(...c); }
  addEventListener(/** @type {string} */ type, /** @type {any} */ fn) { this.on[type] = fn; }
}

test("a transcription model's Test cut as annai goes out of view claims no wait that never passed", async (t) => {
  const k = await agentKit([[]], { voice: {} });
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible', createElement: () => new El(), createTextNode: (/** @type {string} */ x) => x });
  const win = new EventTarget();
  const g = /** @type {any} */ (globalThis);
  Object.assign(g, { document: doc, Node: El, addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win) });
  t.after(() => { for (const x of ['document', 'Node', 'addEventListener', 'removeEventListener']) delete g[x]; });
  const panel = /** @type {any} */ (speechTestPanel({ voice: k.voice, ws: k.ws, store: k.store }, /** @type {any} */ ({ id: 'm-hear' }), 'in', undefined));
  const [, acts, , status] = panel.children;
  const run = acts.children[0].on.click();
  await until(() => k.platform.mic.isOpen());
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  await inTime(run, 'at once, not after its 12 s');
  assert.deepEqual([status.textContent, k.platform.mic.isOpen()], ['', false]);
});

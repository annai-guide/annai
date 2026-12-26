import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standInPage, PageElement } from './page-kit.js';
import { packTrip, services, fakeAgent, overpass } from './pack-kit.js';
import { PackKeeper } from '../../src/core/pack/keeper.js';
import { downloadPack, STALE_MS } from '../../src/core/pack/download.js';

// The Offline pack panel as a screen draws it, and the Itinerary's line about the pack.

standInPage();
const { packPanel, packLine } = await import('../../src/ui/offline-pack.js');

/** Whether what is drawn is on the page: a screen is built first, then shown. */
let shown = false;
Object.defineProperty(Object.getPrototypeOf(PageElement.prototype), 'isConnected', { get: () => shown });

const tick = () => new Promise((r) => setTimeout(r, 5));

/** A keeper as the panel knows it, whose status the test sets, and which counts who listens. */
function standIn() {
  /** @type {Set<() => void>} */
  const fns = new Set();
  const m = { files: [{ kind: 'osm', path: '/offline/osm/o1.json' }], guides: [], failed: [], at: new Date().toISOString(), stopped: false, bytes: 1000, places: 2, summaries: 1 };
  const k = {
    /** @type {any} */
    s: { stops: 2, manifest: m, why: null, news: false, byItself: false, estimate: 0, running: null },
    /** Runs while the next status is read. @type {(() => void) | null} */
    meanwhile: null,
    listening: () => fns.size,
    onChange: (/** @type {() => void} */ fn) => { fns.add(fn); return () => fns.delete(fn); },
    tell: () => { for (const fn of [...fns]) fn(); },
    async status() {
      const s = k.s;
      await tick();
      k.meanwhile?.();
      k.meanwhile = null;
      return s;
    },
  };
  return k;
}
const running = (/** @type {number} */ done) => ({ scope: 't', done, total: 80, label: '' });

test("the panel follows a download though a step of it came while the screen was being built, and lets go once the screen is gone (19.3)", async () => {
  const k = standIn();
  k.s = { ...k.s, running: running(11) };
  // The step lands between the first read and the screen's being on the page.
  k.meanwhile = () => {
    k.s = { ...k.s, running: running(12) };
    k.tell();
  };
  shown = false;
  const panel = /** @type {any} */ (await packPanel({ pack: k }, 't'));
  shown = true;
  await tick();
  await tick();
  assert.match(panel.textContent, /Downloading 13 of 80…/, 'the step it was told of meanwhile');
  k.s = { ...k.s, running: running(13) };
  k.tell();
  await tick();
  await tick();
  assert.match(panel.textContent, /Downloading 14 of 80…/, 'and those after');
  k.s = { ...k.s, running: null };
  k.tell();
  await tick();
  await tick();
  assert.match(panel.textContent, /Downloaded /);
  // The screen left: it stops listening.
  shown = false;
  k.tell();
  assert.equal(k.listening(), 0);
});

test('a panel whose first read fails, or whose screen is never shown, stops listening', async () => {
  const failing = standIn();
  failing.status = async () => { throw new Error('no store'); };
  shown = false;
  await assert.rejects(packPanel({ pack: failing }, 't'), /no store/);
  failing.tell();
  assert.equal(failing.listening(), 0);
  const dropped = standIn();
  await packPanel({ pack: dropped }, 't');
  dropped.tell();
  assert.equal(dropped.listening(), 0);
});

test('the Itinerary says a pack is downloaded only when it is whole: with a part that failed, a Stop or a page that went away it has something still to download (19.5)', async () => {
  const t = await packTrip();
  let down = '';
  const net = services({ overpass: (url, init) => (down && decodeURIComponent(String(init?.body)).includes(down) ? { elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 61 seconds.' } : overpass(url, init)) });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'cellular', fetch: net.fetch, gapMs: 0 });
  const line = async () => /** @type {any} */ (await packLine({ pack: keeper }, t.trip)).textContent;
  const NOT_WHOLE = /^The offline pack still has something to download\. Offline pack$/;
  try {
    assert.match(await line(), /^No offline pack yet\./);
    down = 'around:5000,36.2213';
    assert.equal((await keeper.download(t.trip)).failed.length, 1);
    assert.match(await line(), NOT_WHOLE);
    down = '';
    await keeper.download(t.trip);
    assert.match(await line(), /^Offline pack: downloaded just now\./);
    // Cut off: pack.json as a run writes it while it goes.
    const m = /** @type {any} */ (await t.ws.readJSON(t.trip, '/offline/pack.json'));
    await t.ws.write(t.trip, '/offline/pack.json', JSON.stringify({ ...m, at: '', stopped: true, places: 0, summaries: 0 }), { author: 'system' });
    assert.match(await line(), NOT_WHOLE);
    // The panel counts what such a run never counted.
    assert.match(/** @type {any} */ (await packPanel({ pack: keeper }, t.trip)).textContent, /Downloaded just now · [\d.]+ kB · 5 places, 4 Wikipedia summaries, 2 Wikivoyage guides\..*The download was stopped before the end\./);
  } finally {
    keeper.dispose();
  }
});

test("a month-old pack under refresh has something still to download on the Itinerary, as any run that hasn't ended, and is downloaded just now when it has", async () => {
  const t = await packTrip();
  const then = Date.now() - STALE_MS - 86_400_000;
  t.ws.now = () => then;
  await downloadPack({ ws: t.ws, scope: t.trip, ...services(), version: '1', editions: ['en'], gapMs: 0, now: () => then });
  t.ws.now = () => Date.now();
  /** @type {(v?: unknown) => void} */
  let open = () => {};
  const gate = new Promise((r) => { open = r; });
  let asked = false;
  const net = services({ overpass: async (url, init) => {
    asked = true;
    await gate;
    return overpass(url, init);
  } });
  const keeper = new PackKeeper({ store: t.store, ws: t.ws, agent: fakeAgent(t.trip), locale: 'en-US', version: '1', connection: () => 'cellular', fetch: net.fetch, gapMs: 0 });
  try {
    const run = keeper.download(t.trip);
    while (!asked) await tick();
    assert.match(/** @type {any} */ (await packLine({ pack: keeper }, t.trip)).textContent, /^The offline pack still has something to download\. Offline pack$/);
    open();
    await run;
    assert.match(/** @type {any} */ (await packLine({ pack: keeper }, t.trip)).textContent, /^Offline pack: downloaded just now\./);
  } finally {
    open();
    keeper.dispose();
  }
});

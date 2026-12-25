import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { standInPage } from './page-kit.js';
import { liveKit } from './live-kit.js';

standInPage('#/talk');
const { renderTalk } = await import('../../src/ui/screens/talk.js');
const { MOVED_MS } = await import('../../src/ui/notices.js');

/** The Conversation of a trip whose log holds these entries, drawn, and what its buttons answered. @param {{ type: string, data: any }[]} entries */
async function drawn(entries) {
  const k = await liveKit();
  for (const e of entries) await k.store.tx(['events'], 'readwrite', (t) => t.appendEvent(k.trip, { ts: Date.now(), actor: 'shiori', ...e }));
  /** @type {any[]} */
  const answered = [];
  const agent = { trip: k.trip, target: k.trip, scope: k.trip, opening: Promise.resolve(), on: () => () => {}, answer: (/** @type {any[]} */ ...a) => { answered.push(a); }, send() {} };
  const screen = await renderTalk({ ws: k.ws, store: k.store, live: k.live, registry: k.registry, agent, notices: { toast() {}, card() {} }, plugins: null, llm: null, dock: {} });
  k.live.dispose();
  return { list: screen.querySelector('.convo'), answered };
}

test("annai's own question ignores taps as it comes, as its cards at the top do, then takes one; Shiori's takes one at once", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { list, answered } = await drawn([
    { type: 'out.ask', data: { id: 'q1', question: 'Soba or tempura?', options: ['Soba', 'Tempura'] } },
    { type: 'out.ask', data: { id: 'q2', question: 'Read Testville?', options: ['Allow', 'Not now'], own: true, tap: 'tap-1' } },
  ]);
  const [hers, own] = list.querySelectorAll('.acts');
  assert.deepEqual([hers, own].map((x) => x.classList.contains('over')), [false, true]);
  t.mock.timers.tick(MOVED_MS - 1);
  assert.equal(own.classList.contains('over'), true);
  t.mock.timers.tick(1);
  assert.equal(own.classList.contains('over'), false);
  await own.querySelectorAll('button')[0].tap();
  assert.deepEqual(answered, [['tap-1', 'Allow']]);
  // What .over does is the style's: the two that carry it take no taps (the browser's own check: read-trip.spec.js).
  assert.match(readFileSync(new URL('../../src/ui/base.css', import.meta.url), 'utf8'), /\.notices\.over > \.notice, \.acts\.over \{ pointer-events: none; \}/);
});

test("a search's sources are links to web addresses only", async () => {
  const { list } = await drawn([{ type: 'grounded', data: { source: 'Google Search', text: 'Open till 10.', links: [{ url: 'https://nepenthe.example/hours', title: 'nepenthe.example' }, { url: 'tel:+15550100', title: 'nepenthe.example' }, { url: 'javascript:alert(1)' }, null, { title: 'x' }] } }]);
  assert.deepEqual(list.querySelectorAll('a').map((/** @type {any} */ a) => [a.textContent, a.getAttribute('href')]), [['nepenthe.example', 'https://nepenthe.example/hours']]);
});

test('a line read out says its links by their names, without where they lead', async () => {
  const k = await liveKit();
  /** @type {((e: any) => void) | undefined} */
  let hear;
  const agent = { trip: k.trip, target: k.trip, scope: k.trip, opening: Promise.resolve(), on: (/** @type {string} */ kind, /** @type {any} */ fn) => { if (kind === 'event') hear = fn; return () => {}; }, answer() {}, send() {} };
  const screen = await renderTalk({ ws: k.ws, store: k.store, live: k.live, registry: k.registry, agent, notices: { toast() {}, card() {} }, plugins: null, llm: null, dock: {} });
  k.live.dispose();
  const announce = screen.querySelector('.visually-hidden');
  const link = '[今夜の店](https://reservations.harbor-table.example/r/1)';
  for (const [type, data, want] of /** @type {[string, any, RegExp][]} */ ([
    ['out.show', { id: 'c1', card: { title: 'Dinner', text: `${link} です。` } }, /Dinner 今夜の店 です。$/],
    ['reminder', { watch: 'w1', text: `${link} へ。` }, /今夜の店 へ。$/],
    ['out.speak', { text: 'Menu: https://\u65e5\u672c.example/' }, /Menu: https:\/\/\u65e5\u672c\.example\/$/],
  ])) {
    hear?.(await k.store.tx(['events'], 'readwrite', (t) => t.appendEvent(k.trip, { ts: Date.now(), actor: 'shiori', type, data })));
    for (let i = 0; i < 50 && !want.test(announce.textContent); i++) await new Promise((r) => setImmediate(r));
    assert.match(announce.textContent, want, type);
    // The link on the screen still says where it leads.
    assert.match(screen.querySelector('.convo').textContent, /\(reservations\.harbor-table\.example\)/);
  }
});

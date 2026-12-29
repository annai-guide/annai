import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { standInPage } from './page-kit.js';
import { liveKit, at, LA } from './live-kit.js';

standInPage('#/talk');
const { renderTalk } = await import('../../src/ui/screens/talk.js');
const { renderDrive } = await import('../../src/ui/screens/drive.js');
const { renderTrips } = await import('../../src/ui/screens/trips.js');
const { renderCard } = await import('../../src/ui/cards.js');
const { MOVED_MS } = await import('../../src/ui/notices.js');

/** The Conversation of a trip whose log holds these entries, drawn, and what its buttons answered. @param {{ type: string, data: any }[]} entries */
async function drawn(entries) {
  const k = await liveKit();
  for (const e of entries) await k.store.tx(['events'], 'readwrite', (t) => t.appendEvent(k.trip, { ts: Date.now(), actor: 'shiori', ...e }));
  /** @type {any[]} */
  const answered = [];
  /** @type {any[]} */
  const sent = [];
  const agent = { trip: k.trip, target: k.trip, scope: k.trip, opening: Promise.resolve(), on: () => () => {}, answer: (/** @type {any[]} */ ...a) => { answered.push(a); }, send: (/** @type {any[]} */ ...a) => { sent.push(a); } };
  const screen = await renderTalk({ ws: k.ws, store: k.store, live: k.live, registry: k.registry, agent, notices: { toast() {}, card() {} }, plugins: null, llm: null, dock: {} });
  k.live.dispose();
  return { list: screen.querySelector('.convo'), answered, sent };
}

/** Each numbered list a card's text draws, as each item's number and words. @param {string} text */
const numbered = async (text) => {
  const { list } = await drawn([{ type: 'out.show', data: { id: 'c1', card: { text } } }]);
  return list.querySelectorAll('ol').map((/** @type {any} */ o) => o.children.map((/** @type {any} */ li) => `${li.getAttribute('value')} ${li.textContent}`));
};

test("a card's steps keep the numbers she wrote, where a blank line, a sub-bullet or a numbered sub-step parts them", async () => {
  assert.deepEqual(await numbered('1. Take the JR line\n\n2. Walk 5 min\n   - exit 2\n3. Buy tickets'), [['1 Take the JR line', '2 Walk 5 min'], ['3 Buy tickets']]);
  assert.deepEqual(await numbered('1. Day 1\n   1. the station\n   2. the temple\n2. Day 2'), [['1 Day 1', '1 the station', '2 the temple', '2 Day 2']]);
  // "1." written each time counts up, blank lines between or not; a lone number stands as written.
  assert.deepEqual(await numbered('1. Pack\n\n1. Check out\n1. Catch the bus'), [['1 Pack', '2 Check out', '3 Catch the bus']]);
  assert.deepEqual(await numbered('12. The pier'), [['12 The pier']]);
});

test('the marks in a line of hers that no voice says are drawn, and in her recap; the words of one said aloud stay as said', async () => {
  const words = '**Fushimi Inari** is open: [its hours](https://inari.example/hours)';
  const { list } = await drawn([
    { type: 'out.speak', data: { text: words } },
    { type: 'out.speak', data: { text: words, voice: true } },
    { type: 'wake', data: { reasons: [{ kind: 'move', recap: words }] } },
    { type: 'out.ask', data: { id: 'q1', question: 'Shall I book **Kyoto**?', options: ['Yes'] } },
    { type: 'out.ask', data: { id: 'q2', question: 'Read **Testville**?', options: ['Allow'], own: true, tap: 'tap-1' } },
  ]);
  const said = list.querySelectorAll('li').map((/** @type {any} */ li) => [li.querySelector('strong')?.textContent ?? null, li.querySelector('p').textContent]);
  const read = ['Fushimi Inari', 'Fushimi Inari is open: its hours (inari.example)'];
  assert.deepEqual([said[0], said[2]], [read, read]);
  assert.equal(said[1][0], null);
  assert.match(said[1][1], /^\*\*Fushimi Inari\*\* is open: \[its hours\]/);
  // Her question draws them; annai's own, which carries names, stays as written.
  assert.deepEqual([said[3], said[4]], [['Kyoto', 'Shall I book Kyoto?'], [null, 'Read **Testville**?']]);
});

test("a line no voice said shows its marks as words nowhere on Driving's latest card and home's card of a trip ahead; one said aloud keeps them there; and a choice on Driving whose send fails can be tapped again", async () => {
  const k = await liveKit({ start: at('08:30', '2026-11-20') });
  const say = (/** @type {any} */ data) => k.store.tx(['events'], 'readwrite', (t) => t.appendEvent(k.trip, { ts: Date.now(), actor: 'shiori', type: 'out.speak', data }));
  const live = { play: k.trip, tripsRead: Promise.resolve(), onChange: () => () => {}, passed: () => new Set(), now: () => at('08:30', '2026-11-20'), clock: k.clock, timeZone: () => LA };
  const ctx = { store: k.store, ws: k.ws, live, agent: { trip: k.trip, opening: Promise.resolve(), on: () => () => {} }, render() {}, notices: { card() {} } };
  for (const [data, want] of /** @type {[any, RegExp][]} */ ([
    [{ text: '**Fushimi Inari** is open.' }, /Fushimi Inari is open\./],
    [{ text: 'Say **stop** to stop.', voice: true }, /Say \*\*stop\*\* to stop\./],
  ])) {
    await say(data);
    const drive = await renderDrive(ctx);
    for (let i = 0; i < 50 && !want.test(drive.textContent); i++) await new Promise((r) => setImmediate(r));
    assert.match(drive.textContent, want);
    assert.match((await renderTrips(ctx)).querySelector('.her-last').textContent, new RegExp(`^${want.source}$`));
  }
  // A card's choice on Driving whose ask fails can be tapped again.
  await k.store.tx(['events'], 'readwrite', (t) => t.appendEvent(k.trip, { ts: Date.now(), actor: 'shiori', type: 'out.show', data: { id: 'c1', card: { title: 'Where next?', choice: ['Kyoto'] } } }));
  const drive = await renderDrive({ ...ctx, agent: { ...ctx.agent, target: k.trip, send: () => { throw new Error('offline'); } } });
  const kyoto = () => drive.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === 'Kyoto');
  for (let i = 0; i < 50 && !kyoto(); i++) await new Promise((r) => setImmediate(r));
  await kyoto().tap();
  assert.equal(kyoto().disabled, false);
  k.live.dispose();
});

test("a tap on a card's choice lets go of its buttons: a second tap is no second line", async () => {
  const { list, sent } = await drawn([{ type: 'out.show', data: { id: 'c1', card: { title: 'Where next?', choice: ['Kyoto', 'Nara'] } } }]);
  const buttons = list.querySelectorAll('button');
  await buttons[0].tap();
  assert.deepEqual(buttons.map((/** @type {any} */ b) => b.disabled), [true, true]);
  assert.deepEqual(sent, [['Kyoto', { chose: true }]]);
  // One that wasn't sent (on Driving, where its conversation didn't open) can be tapped again.
  let ok = false;
  const card = /** @type {any} */ (renderCard({ choice: ['Kyoto', 'Nara'] }, { ctx: {}, onChoice: async () => ok }));
  const again = card.querySelectorAll('button');
  await again[1].tap();
  assert.deepEqual(again.map((/** @type {any} */ b) => b.disabled), [false, false]);
  ok = true;
  await again[1].tap();
  assert.deepEqual(again.map((/** @type {any} */ b) => b.disabled), [true, true]);
  // Off while the send is still under way: a second tap meanwhile would send twice.
  let done = () => {};
  const slow = /** @type {any} */ (renderCard({ choice: ['Kyoto', 'Nara'] }, { ctx: {}, onChoice: () => new Promise((r) => { done = () => r(true); }) })).querySelectorAll('button');
  const tap = slow[0].tap();
  assert.deepEqual(slow.map((/** @type {any} */ b) => b.disabled), [true, true]);
  done();
  await tap;
});

test("a choice that sends nothing can't be tapped: a card in Replay", () => {
  const card = /** @type {any} */ (renderCard({ choice: ['Kyoto', 'Nara'] }, { ctx: {} }));
  assert.deepEqual(card.querySelectorAll('button').map((/** @type {any} */ b) => b.disabled), [true, true]);
});

test("a card's photo lets its memory go once it has loaded, or couldn't be drawn", async (t) => {
  const revoked = t.mock.method(URL, 'revokeObjectURL', () => {});
  for (const end of ['load', 'error']) {
    const ctx = { agent: { trip: 't' }, ws: { read: async () => ({ entry: { type: 'image/webp' }, bytes: new Uint8Array([1]) }) } };
    const img = /** @type {any} */ (renderCard({ image: '/trip/photos/a.webp' }, { ctx })).querySelector('img');
    await new Promise((r) => setImmediate(r));
    assert.match(img.src, /^blob:/);
    assert.equal(revoked.mock.callCount(), 0, 'not before the picture has read it');
    for (const fn of img.listeners[end] ?? []) fn({});
    assert.deepEqual(revoked.mock.calls.map((c) => c.arguments[0]), [img.src], end);
    revoked.mock.resetCalls();
  }
});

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

// The Stop in the Conversation (the user's pick, 2026-12-28, "Dropped, Stop is shown (Recommended)"). The logs are as the loop writes them (the orders below were run with scripted
// models): a turn's wake record, and at the Stop a quiet record for each half whose turn it ended, with Koe's note when Kokoro was at work.
const STOPPED_HERE = 'Stopped here. If something gets no answer, ask again.';
const woke = (/** @type {string} */ id, /** @type {string} */ half = '') => ({ type: 'wake', data: { id, reasons: [{ kind: 'user' }], ...(half ? { half } : {}) } });
const you = (/** @type {string} */ text) => ({ type: 'msg.user', data: { text } });
const koe = (/** @type {string} */ text) => ({ type: 'out.speak', data: { half: 'koe', text } });
const ended = (/** @type {string} */ wake, /** @type {string} */ half = '', /** @type {any} */ more = {}) => ({ type: 'error', data: { kind: 'stopped', wake, message: 'Stopped by the user.', quiet: true, ...(half ? { half } : {}), ...(half === 'kokoro' ? { aside: true } : {}), ...more } });
const NOTE = { type: 'note', data: { from: 'kokoro', mode: 'append', why: 'stopped', quiet: true, text: 'Kokoro was stopped.' } };
/** Q1, which both halves have: Koe has said its word, Kokoro works. */
const WORKING = [woke('w1', 'koe'), you('Q1'), koe('One moment.'), woke('w2', 'kokoro')];
/** Each line's words: the Stop's as "STOP", a note's whole. @param {any} list */
const linesIn = (list) => list.children.map((/** @type {any} */ li) => (li.textContent === STOPPED_HERE && li.className === 'system-line' ? 'STOP' : li.querySelector('p')?.textContent ?? li.textContent));

for (const [name, log, want] of /** @type {[string, any[], string[]][]} */ ([
  ['one Shiori', [woke('w1'), you('Q1'), ended('w1')], ['Q1', 'STOP']],
  ["Kokoro at work, Koe's turn over: Koe's note of it isn't drawn", [...WORKING, NOTE, ended('w2', 'kokoro')], ['Q1', 'One moment.', 'STOP']],
  ['both halves at work: once', [...WORKING, woke('w3', 'koe'), you('Q2'), NOTE, ended('w3', 'koe'), ended('w2', 'kokoro')], ['Q1', 'One moment.', 'Q2', 'STOP']],
  // What Koe was saying is written after Kokoro's record where its voice ends later; a reminder her turn owed is shown between the two.
  ["both halves, with what Koe was saying and a reminder between their records: once", [...WORKING, woke('w3', 'koe'), you('Q2'), NOTE, ended('w2', 'kokoro'), koe('The ferry leaves'), { type: 'reminder', data: { watch: 'r1', text: 'Buy the tickets' } }, ended('w3', 'koe')],
    ['Q1', 'One moment.', 'Q2', 'STOP', 'The ferry leaves', 'Buy the tickets']],
  ['a typed line that waits is answered below it', [woke('w1'), you('Q1'), ended('w1', '', { waits: 5 }), woke('w2'), you('Q2'), { type: 'out.speak', data: { text: 'A2' } }], ['Q1', 'STOP', 'Q2', 'A2']],
  ["Koe has begun the line that waited before Kokoro's record comes: once", [...WORKING, woke('w3', 'koe'), you('Q2'), NOTE, ended('w3', 'koe'), woke('w4', 'koe'), you('Q3'), ended('w2', 'kokoro')], ['Q1', 'One moment.', 'Q2', 'STOP', 'Q3']],
  ['two Stops, each its own', [...WORKING, NOTE, ended('w2', 'kokoro'), woke('w3', 'koe'), you('Q2'), koe('One moment.'), woke('w4', 'kokoro'), NOTE, ended('w4', 'kokoro')], ['Q1', 'One moment.', 'STOP', 'Q2', 'One moment.', 'STOP']],
  // Start fresh writes what waited down as stopped too, as a turn of its own (dropWaiting, loop.js).
  ["Start fresh with a typed line waiting: once", [...WORKING, woke('w3', 'koe'), you('Q2'), koe('One moment.'), NOTE, ended('w2', 'kokoro'), woke('w5', 'kokoro'), ended('w5', 'kokoro'), { type: 'compaction', data: { mode: 'fresh' } }],
    ['Q1', 'One moment.', 'Q2', 'One moment.', 'STOP', 'Started fresh']],
  ["words Koe · Live writes down late stand below it", [you('Q1'), woke('w2', 'kokoro'), NOTE, ended('w2', 'kokoro'), { type: 'heard', data: { id: 'h1', half: 'koe', source: 'live', text: 'Q2' } }], ['Q1', 'STOP', 'Q2']],
  // Someone else's file, then this phone's own Stop.
  ['a Stop that came in a file draws none', [woke('w1'), you('Q1'), ended('w1'), { type: 'import', data: { mine: false } }, woke('w2'), you('Q2'), ended('w2')], ['Q1', 'Q2', 'STOP']],
])) {
  test(`a Stop is one quiet line where it happened: ${name}`, async () => {
    assert.deepEqual(linesIn((await drawn(log)).list), want);
  });
}

test("a Stop in `me`'s old lines draws none: nothing can be asked there again", async () => {
  const k = await liveKit();
  for (const e of [woke('w1'), you('Q1'), ended('w1')]) await k.store.tx(['events'], 'readwrite', (t) => t.appendEvent('me', { ts: Date.now(), actor: 'shiori', ...e }));
  const agent = { trip: k.trip, target: k.trip, scope: k.trip, opening: Promise.resolve(), on: () => () => {} };
  const screen = await renderTalk({ ws: k.ws, store: k.store, live: k.live, registry: k.registry, agent, notices: { toast() {}, card() {} }, plugins: null, llm: null, dock: {} }, { parts: ['talk', 'me'] });
  k.live.dispose();
  assert.deepEqual(linesIn(screen.querySelector('.convo')), ['Q1']);
});

test("a Stop is said to a screen reader once, though each half writes a record, and leaves the Undo of what she did with their files under her line, above it", async () => {
  const k = await liveKit();
  /** @type {((e: any) => void) | undefined} */
  let hear;
  const agent = { trip: k.trip, target: k.trip, scope: k.trip, opening: Promise.resolve(), on: (/** @type {string} */ kind, /** @type {any} */ fn) => { if (kind === 'event') hear = fn; return () => {}; }, answer() {}, send() {} };
  const screen = await renderTalk({ pageEnd: { held: () => false, toEnd() {} }, ws: k.ws, store: k.store, live: k.live, registry: k.registry, agent, notices: { toast() {}, card() {} }, plugins: null, llm: null, dock: {} });
  k.live.dispose();
  await k.ws.write(k.trip, '/notes/a.md', 'Seat 14D', { author: 'shiori', handover: 'h-1' });
  const announce = screen.querySelector('.visually-hidden');
  /** @type {string[]} */
  const said = [];
  const put = announce.replaceChildren.bind(announce);
  announce.replaceChildren = (/** @type {any[]} */ ...nodes) => { put(...nodes); said.push(announce.textContent); };
  const kokoros = { ...woke('w2', 'kokoro'), data: { ...woke('w2', 'kokoro').data, handover: 'h-1' } };
  for (const e of [woke('w1', 'koe'), { type: 'msg.user', data: { text: 'My flight', handover: 'h-1' } }, kokoros, koe('Let me look.'), NOTE, ended('w2', 'kokoro'), ended('w1', 'koe')]) {
    hear?.(await k.store.tx(['events'], 'readwrite', (t) => t.appendEvent(k.trip, { ts: Date.now(), actor: 'shiori', ...e })));
  }
  const undo = () => screen.querySelector('.undo-line');
  for (let i = 0; i < 200 && (undo()?.hidden !== false || !said.includes(STOPPED_HERE)); i++) await new Promise((r) => setImmediate(r));
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); // the other half's record too
  assert.deepEqual(said, ['Shiori: Let me look.', STOPPED_HERE]);
  assert.equal(undo().hidden, false);
  assert.deepEqual(linesIn(screen.querySelector('.convo')), ['My flight', 'Let me look.', 'Undo', 'STOP']);
});

test('a line read out says its links by their names, without where they lead', async () => {
  const k = await liveKit();
  /** @type {((e: any) => void) | undefined} */
  let hear;
  const agent = { trip: k.trip, target: k.trip, scope: k.trip, opening: Promise.resolve(), on: (/** @type {string} */ kind, /** @type {any} */ fn) => { if (kind === 'event') hear = fn; return () => {}; }, answer() {}, send() {} };
  const screen = await renderTalk({ pageEnd: { held: () => false, toEnd() {} }, ws: k.ws, store: k.store, live: k.live, registry: k.registry, agent, notices: { toast() {}, card() {} }, plugins: null, llm: null, dock: {} });
  k.live.dispose();
  const announce = screen.querySelector('.visually-hidden');
  const link = '[今夜の店](https://reservations.harbor-table.example/r/1)';
  for (const [type, data, want] of /** @type {[string, any, RegExp][]} */ ([
    ['out.show', { id: 'c1', card: { title: 'Dinner', text: `${link} です。` } }, /Dinner 今夜の店 です。$/],
    ['reminder', { watch: 'w1', text: `${link} へ。` }, /今夜の店 へ。$/],
    ['out.speak', { text: 'Menu: https://\u65e5\u672c.example/' }, /Menu: https:\/\/\u65e5\u672c\.example\/$/],
    ['out.ask', { id: 'q1', question: `Book **${link}**?` }, /Book 今夜の店\?$/],
  ])) {
    hear?.(await k.store.tx(['events'], 'readwrite', (t) => t.appendEvent(k.trip, { ts: Date.now(), actor: 'shiori', type, data })));
    for (let i = 0; i < 50 && !want.test(announce.textContent); i++) await new Promise((r) => setImmediate(r));
    assert.match(announce.textContent, want, type);
    // The link on the screen still says where it leads.
    assert.match(screen.querySelector('.convo').textContent, /\(reservations\.harbor-table\.example\)/);
  }
});

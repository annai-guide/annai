import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { standInPage, PageElement } from './page-kit.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip } from '../../src/core/scopes.js';
import { StoppedError } from '../../src/core/errors.js';

// The dock's box and camera (dock.js, composer.js): what is sent, what stays in the box, what is said while a file is kept, and where that leaves the traveller.
// The events are given in the order a browser sends them; what a real keyboard and a real focus do is dock-text.spec.js's, and an iPhone's own.

standInPage('#/talk');
const page = /** @type {any} */ (globalThis);
class Field extends PageElement { value = ''; readOnly = false; }
class Form extends PageElement {
  requestSubmit() { return fire(this, 'submit'); }
}
Object.assign(page, { HTMLInputElement: Field, HTMLTextAreaElement: Field });
page.document.createElement = (/** @type {string} */ tag) => new (tag === 'textarea' || tag === 'input' ? Field : tag === 'form' ? Form : PageElement)(tag);
page.document.activeElement = page.document.body;
PageElement.prototype.focus = function focus() { page.document.activeElement = this; };
const { createDock } = await import('../../src/ui/dock.js');
const { renderTrip } = await import('../../src/ui/screens/trip.js');

/** An event an element hears, its listeners in order. @param {any} el @param {string} type @param {any} [e] */
const fire = (el, type, e = {}) => {
  let prevented = false;
  for (const fn of el.listeners[type] ?? []) fn({ target: el, timeStamp: performance.now(), preventDefault: () => { prevented = true; }, ...e });
  return prevented;
};
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

/** A dock over a trip, with what it sent; keeping a file waits until `keep()` is called. */
async function phone() {
  const store = createMemoryStore();
  const real = new Workspace(store);
  await ensureBaseScopes(real);
  const trip = await createTrip(real, { title: 'Testville' });
  const other = await createTrip(real, { title: 'Kyoto' });
  const ws = Object.create(real);
  /** @type {{ path: string, go: () => void }[]} */
  const waiting = [];
  ws.write = async (/** @type {any[]} */ ...a) => { await new Promise((r) => { waiting.push({ path: a[1], go: () => r(undefined) }); }); return real.write(.../** @type {[any, any, any, any]} */ (a)); };
  ws.onChange = () => () => {};
  /** @type {any[]} */ const sent = [];
  /** @type {string[]} */ const went = [];
  /** @type {Record<string, ((x: any) => void)[]>} */ const heard = {};
  page.location.hash = `#/trip/${trip}/files`;
  page.document.activeElement = page.document.body;
  const agent = {
    target: trip, trip, state: { name: 'sleeping', label: '' }, typed: false,
    on: (/** @type {string} */ kind, /** @type {any} */ fn) => { (heard[kind] ??= []).push(fn); return () => {}; },
    typing: (/** @type {boolean} */ x) => { agent.typed = x; }, photoComing() {},
    send: (/** @type {any[]} */ ...a) => { sent.push(a); }, wake: async () => {}, holdLine: () => ({}),
  };
  const avatar = { kind: 'ui:component', pluginId: 'p', item: { name: 'avatar', create: () => ({ el: new PageElement('span'), setState() {}, setLevel() {} }) } };
  const ctx = { ws, store, agent, registry: { entries: (/** @type {string} */ k) => [avatar].filter((e) => e.kind === k), succeeded() {}, settled() {}, threw() {} }, notices: { card() {}, toast() {} }, go: (/** @type {string} */ to) => { went.push(to); page.location.hash = to; }, replace: (/** @type {string} */ to) => { went.push(to); } };
  const dock = createDock(ctx);
  page.document.body.replaceChildren(dock.el);
  const el = /** @type {any} */ (dock.el);
  const inputs = el.querySelectorAll('input');
  return {
    ctx, trip, other, agent, sent, went, dock, el, box: el.querySelector('textarea'), form: el.querySelector('form'), camera: inputs.find((/** @type {any} */ i) => i.attrs.id === 'dock-camera'),
    said: () => el.querySelectorAll('.keeping').map((/** @type {any} */ x) => x.textContent), chips:() => el.querySelectorAll('.attach-name').map((/** @type {any} */ x) => x.textContent), offers: () => el.querySelectorAll('.suggestion').map((/** @type {any} */ x) => x.textContent),
    button: (/** @type {string} */ words) => el.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === words || b.attrs['aria-label'] === words),
    tell: (/** @type {string} */ kind, /** @type {any} */ x) => { for (const fn of heard[kind] ?? []) fn(x); },
    /** The files being kept are in, one after another. */
    async keep() {
      for (let i = 0; i < 1000 && (waiting.length || !sent.length); i++) {
        waiting.splice(0).forEach((w) => w.go());
        await new Promise((r) => setTimeout(r, 2));
      }
      await settle();
    },
    /** The files whose path matches are kept; the others wait. */
    async release(/** @type {RegExp} */ re) {
      for (let i = 0; i < 100; i++) {
        for (const w of waiting.splice(0)) if (re.test(w.path)) w.go(); else waiting.push(w);
        await new Promise((r) => setTimeout(r, 2));
      }
      await settle();
    },
  };
}
const file = (/** @type {string} */ name) => new File(['x'], name, { type: 'text/plain' });

/** This device's local storage for one test, by key; refuses: every call throws, as where the browser blocks it. @param {any} t @param {{ refuses?: boolean }} [o] */
function device(t, { refuses = false } = {}) {
  /** @type {Map<string, string>} */
  const held = new Map();
  const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const no = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: refuses ? { getItem: no, setItem: no, removeItem: no }
    : { getItem: (/** @type {string} */ k) => held.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {unknown} */ v) => void held.set(k, String(v)), removeItem: (/** @type {string} */ k) => void held.delete(k) } });
  t.after(() => { if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete /** @type {any} */ (globalThis).localStorage; });
  return held;
}
/** The traveller types in the box. @param {Awaited<ReturnType<typeof phone>>} p @param {string} words */
const type = async (p, words) => {
  if (p.form.hidden) await p.button('Type').tap();
  p.box.value = words;
  fire(p.box, 'input');
};
/** What the next start's box holds, whatever ended annai: nothing is told to the page that goes. */
const nextStart = async () => (await phone()).box.value;

test('a line typed and not sent waits in the closed box when annai starts again, as typed: nobody counts as typing, and a tap on Type has it; the box closed over it, or the words changed or emptied, the next start has that', async (t) => {
  const held = device(t);
  const p = await phone();
  assert.equal(p.box.value, '', 'nothing typed');
  await type(p, 'Is the museum\nopen on ');
  const q = await phone();
  assert.deepEqual([q.box.value, q.form.hidden, q.agent.typed, q.sent, q.button('Type').attrs['aria-expanded']], ['Is the museum\nopen on ', true, false, [], 'false']);
  assert.ok([...held.keys()].every((k) => k.startsWith('annai.')), 'what Erase takes (settings.js eraseAll)');
  await q.button('Type').tap();
  assert.deepEqual([q.form.hidden, q.box.value, q.agent.typed], [false, 'Is the museum\nopen on ', true]);
  await type(q, 'Is the museum\nopen on Monday?');
  await q.button('Type').tap(); // closed over them
  assert.deepEqual([q.form.hidden, await nextStart()], [true, 'Is the museum\nopen on Monday?']);
  // The dock is made again in the page too (shell.js remakeDock): a plugin that draws Shiori started, a moment after annai did.
  q.dock.dispose();
  const again = /** @type {any} */ (createDock(q.ctx).el);
  assert.deepEqual([again.querySelector('textarea').value, again.querySelector('form').hidden], ['Is the museum\nopen on Monday?', true]);
  await type(q, '  ');
  assert.equal(await nextStart(), '');
  assert.deepEqual([...held], []);
});

test('a file asked about while words wait in the closed box offers nothing over them, as with words just typed', async (t) => {
  device(t);
  await type(await phone(), 'Is it open?');
  const p = await phone();
  p.dock.attach([{ file: file('menu.txt') }], { suggestions: ['Read it again'] });
  assert.deepEqual(p.offers(), []);
});

test("Send with no conversation open, where none can be made, takes nothing: the next start still has the words", async (t) => {
  device(t);
  const p = await phone();
  await type(p, 'Is it open?');
  p.agent.target = null;
  p.ctx.chats = { whenReady: () => Promise.reject(new Error('full')) };
  await p.form.requestSubmit();
  await settle();
  assert.deepEqual([p.sent, p.box.value, await nextStart()], [[], 'Is it open?', 'Is it open?']);
});

test('a line that was sent is in no later box, whether it went at once or its files are still being kept: the log has it, and sends it once', async (t) => {
  device(t);
  const p = await phone();
  await type(p, 'Is it open?');
  await p.form.requestSubmit();
  assert.deepEqual([p.sent.length, await nextStart()], [1, '']);

  const q = await phone();
  await type(q, 'Is this vegetarian?');
  q.dock.attach([{ file: file('menu.txt') }]);
  await q.form.requestSubmit();
  await settle();
  assert.deepEqual([q.box.placeholder, await nextStart()], ['Is this vegetarian?', '']);
  await type(q, 'And this one?'); // typed since, while they are kept
  await q.keep();
  assert.equal(await nextStart(), 'And this one?');
});

test('words that came back to the box are there at the next start too; not where annai had stopped, as the tab that has it now sends them from the log', async (t) => {
  device(t);
  const p = await phone();
  await type(p, 'and the pier?');
  p.tell('unsaved', { words: 'Is the museum open?', error: new Error('full') });
  assert.equal(await nextStart(), 'Is the museum open?\nand the pier?');
  p.tell('unsaved', { words: 'One more', error: new StoppedError() });
  assert.deepEqual([p.box.value, await nextStart()], ['Is the museum open?\nand the pier?', 'Is the museum open?\nand the pier?']);
});

test('on a phone that stays full the same line comes back at every start: the box has it once, before what was typed since', async (t) => {
  device(t);
  const back = async () => { const p = await phone(); p.tell('unsaved', { words: 'Is it open?', error: new Error('full') }); return p; };
  await back();
  const p = await back();
  assert.equal(p.box.value, 'Is it open?');
  await type(p, 'Is it open?\nand the pier?');
  assert.equal((await back()).box.value, 'Is it open?\nand the pier?');
  await type(p, 'Is it open? Now?'); // another line, though it begins the same
  assert.equal((await back()).box.value, 'Is it open?\nIs it open? Now?');
});

test("where the browser blocks its storage the box works as ever, and the next start's is empty", async (t) => {
  device(t, { refuses: true });
  const p = await phone();
  await type(p, 'Is it open?');
  assert.equal(await nextStart(), '');
  await p.form.requestSubmit();
  assert.deepEqual([p.sent[0]?.[0], p.box.value, p.form.hidden], ['Is it open?', '', true]);
});

test('Send while a Japanese word is still underlined sends the box as it stands, once and whole, and what the keyboard ends after it leaves nothing behind', async () => {
  const p = await phone();
  await p.button('Type').tap();
  p.box.value = '駅まであるいて'; // the last word underlined still
  fire(p.box, 'compositionstart');
  await p.form.requestSubmit();
  assert.deepEqual(p.sent, [['駅まであるいて', { typed: true }]]);
  assert.equal(p.box.value, '');
  // The keyboard ends the word after the box was emptied: a browser may put it back in.
  p.box.value = 'あるいて';
  fire(p.box, 'input');
  fire(p.box, 'compositionend', { data: 'あるいて' });
  assert.deepEqual([p.box.value, p.agent.typed], ['', false]);
  assert.equal(p.sent.length, 1);
  // The next word they compose is theirs.
  await p.button('Type').tap();
  fire(p.box, 'compositionstart');
  p.box.value = '東京';
  fire(p.box, 'compositionend', { data: '東京' });
  assert.equal(p.box.value, '東京');
});

test('a send that gave no composition an end does not eat the next word; words given back stay, whatever the keyboard ends', async () => {
  const p = await phone();
  await p.button('Type').tap();
  p.box.value = 'はい';
  fire(p.box, 'compositionstart');
  await p.form.requestSubmit();
  await p.button('Type').tap(); // no compositionend came
  fire(p.box, 'compositionstart');
  p.box.value = 'いいえ';
  fire(p.box, 'compositionend', { data: 'いいえ' });
  assert.equal(p.box.value, 'いいえ');

  const q = await phone();
  await q.button('Type').tap();
  q.box.value = 'はい、お願いします';
  fire(q.box, 'compositionstart');
  await q.form.requestSubmit();
  q.tell('unsaved', { words: 'はい、お願いします', error: new Error('full') });
  fire(q.box, 'compositionend', { data: 'お願いします' });
  assert.equal(q.box.value, 'はい、お願いします');

  // The whole message was the underlined word, given back before the keyboard ends it.
  const r = await phone();
  await r.button('Type').tap();
  r.box.value = 'ありがとう';
  fire(r.box, 'compositionstart');
  await r.form.requestSubmit();
  r.tell('unsaved', { words: 'ありがとう', error: new Error('full') });
  fire(r.box, 'compositionend', { data: 'ありがとう' });
  assert.equal(r.box.value, 'ありがとう');
});

test('Enter that picks a candidate neither sends nor adds a line', async () => {
  const p = await phone();
  await p.button('Type').tap();
  p.box.value = 'にほん';
  fire(p.box, 'compositionstart');
  assert.equal(fire(p.box, 'keydown', { key: 'Enter', isComposing: true }), true);
  assert.equal(fire(p.box, 'keydown', { key: 'Enter', ctrlKey: true }), true);
  fire(p.box, 'compositionend', { data: 'にほん' });
  assert.equal(fire(p.box, 'keydown', { key: 'Enter', keyCode: 229 }), true, "Safari's, right after");
  assert.deepEqual(p.sent, []);
});

test('a photo from the camera is said while it is kept, and the conversation shows once it is in', async () => {
  const p = await phone();
  p.camera.files = [file('gate.txt')];
  fire(p.camera, 'change');
  await settle();
  assert.deepEqual(p.said(), ['', 'Keeping the photo…']);
  await p.keep();
  assert.deepEqual(p.said(), ['', '']);
  assert.deepEqual([p.sent.length, p.sent[0]?.[1].scope, p.went], [1, p.trip, [`#/trip/${p.trip}/talk`]]);
});

test('words sent with files are read in the box until the files are kept, and are nowhere twice; refused, they are in it again', async () => {
  const p = await phone();
  await p.button('Type').tap();
  p.box.value = 'Is this vegetarian?';
  p.dock.attach([{ file: file('menu.txt') }]);
  await p.form.requestSubmit();
  await settle();
  assert.deepEqual([p.box.placeholder, p.box.value, p.box.readOnly, p.sent.length], ['Is this vegetarian?', '', true, 0]);
  p.tell('unsaved', { words: 'a line before it', error: new Error('full') }); // an older line comes back meanwhile
  await p.keep();
  assert.deepEqual([p.box.placeholder, p.box.value, p.sent.map((s) => s[0])], ['', 'a line before it', ['Is this vegetarian?']]);

  const q = await phone();
  await q.button('Type').tap();
  q.box.value = 'Is this vegetarian?';
  q.dock.attach([{ file: file('menu.txt') }, { scope: q.trip, path: '/files/ticket.pdf', name: 'Ferry ticket' }]);
  const tx = q.ctx.store.tx;
  q.ctx.store.tx = async () => { throw new Error('no read'); };
  await q.form.requestSubmit();
  await settle();
  q.ctx.store.tx = tx;
  assert.deepEqual([q.box.placeholder, q.box.value, q.sent.length], ['', 'Is this vegetarian?', 0]);
});

/** A camera shot. @param {Awaited<ReturnType<typeof phone>>} p @param {string} name */
const shot = async (p, name) => {
  p.camera.files = [file(name)];
  fire(p.camera, 'change');
  await settle();
};

test("the box's files and the camera's photos each say their own, until they are all in: neither line blanks the other, nor the first photo's end the second's", async () => {
  const p = await phone();
  await p.button('Type').tap();
  p.dock.attach([{ file: file('one.txt') }]);
  await p.form.requestSubmit();
  await settle();
  await shot(p, 'gate.txt');
  await shot(p, 'door.txt');
  assert.deepEqual(p.said(), ['Keeping 1 of 1…', 'Keeping the photo…']);
  await p.release(/gate/);
  assert.deepEqual(p.said(), ['Keeping 1 of 1…', 'Keeping the photo…'], 'the second photo is still on its way');
  await p.release(/door/);
  assert.deepEqual(p.said(), ['Keeping 1 of 1…', ''], 'the photos are in, the box files are not');
  await p.release(/one/);
  assert.deepEqual(p.said(), ['', '']);

  const q = await phone();
  await q.button('Type').tap();
  q.dock.attach([{ file: file('one.txt') }]);
  await q.form.requestSubmit();
  await settle();
  await shot(q, 'gate.txt');
  await q.release(/one/);
  assert.deepEqual(q.said(), ['', 'Keeping the photo…'], 'the box files are in, the photo is not');
});

test('an empty keeping line stays in the page: a screen reader may not speak a live region that appears with its words', () => {
  // A style rule: what it does to the accessibility tree is the browser's (bring-in.spec.js checks that the empty line is there).
  const css = readFileSync(new URL('../../src/ui/shiori.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.keeping:empty[^{}]*\{[^}]*display/);
});

test("one file or photo added in a trip's Files is said while it is kept, as several are", async () => {
  const p = await phone();
  const tripScope = await p.ctx.store.tx(['scopes'], 'readonly', (t) => t.getScope(p.trip));
  const screen = await renderTrip({ ...p.ctx, tripScope, moved: false, render: async () => {} }, { parts: ['trip', p.trip] });
  const camera = screen.querySelectorAll('input').find((/** @type {any} */ i) => i.attrs.id === 'take-photo');
  const status = () => screen.querySelector('.adders').querySelectorAll('p')[0].textContent;
  camera.files = [file('gate.txt')];
  fire(camera, 'change');
  await settle();
  assert.equal(status(), 'Adding 1 of 1…');
  p.sent.push('nothing to send'); // Files hands Shiori nothing with no model set up
  await p.keep();
  for (let i = 0; i < 500 && status(); i++) await settle(); // kept: its line goes a moment later, more than one turn on a busy machine
  assert.equal(status(), '');
});

test("the camera's photo moves nobody who went elsewhere while it was kept: another screen, or another trip", async () => {
  for (const leave of [(/** @type {any} */ _p) => { page.location.hash = '#/settings'; }, (/** @type {any} */ p) => { p.agent.target = p.other; }]) {
    const p = await phone();
    p.camera.files = [file('gate.txt')];
    fire(p.camera, 'change');
    await settle();
    leave(p);
    await p.keep();
    assert.deepEqual([p.sent.length, p.sent[0]?.[1].scope, p.went], [1, p.trip, []]);
  }
});

test('files kept to their end close the box and take the focus from no field: the keyboard button has it where it was in the box', async () => {
  for (const elsewhere of [true, false]) {
    const p = await phone();
    await p.button('Type').tap();
    p.dock.attach([{ file: file('a.txt') }]);
    await p.form.requestSubmit();
    await settle();
    const field = new Field('input');
    if (elsewhere) field.focus();
    await p.keep();
    assert.equal(p.sent.length, 1);
    assert.equal(p.form.hidden, true);
    assert.equal(page.document.activeElement, elsewhere ? field : p.button('Type'));
  }
});

test('a chip that comes while files are kept stays in the box, which stays open; those sent go', async () => {
  const p = await phone();
  await p.button('Type').tap();
  p.dock.attach([{ file: file('a.txt') }]);
  await p.form.requestSubmit();
  await settle();
  p.dock.attach([{ scope: p.trip, path: '/files/ticket.pdf', name: 'Ferry ticket' }], { suggestions: ['Read it again'] });
  assert.deepEqual(p.chips(), ['a.txt', 'Ferry ticket']);
  await p.keep();
  assert.deepEqual([p.chips(), p.offers(), p.form.hidden], [['Ferry ticket'], ['Read it again'], false]);
});

test('what was sent takes its offer with it, and words typed and sent hide no later one', async () => {
  const p = await phone();
  const ticket = [{ scope: p.trip, path: '/files/ticket.pdf', name: 'Ferry ticket' }];
  await p.button('Type').tap();
  p.dock.attach(ticket, { suggestions: ['Read it again'] });
  p.box.value = 'the seat is 14D';
  fire(p.box, 'input');
  await p.form.requestSubmit();
  await settle();
  p.dock.attach([{ file: file('a.txt') }]); // a file picked: nothing is offered under it
  assert.deepEqual(p.offers(), []);
  p.dock.attach(ticket, { suggestions: ['Read it again'] }); // asked about again: it is offered again
  assert.deepEqual(p.offers(), ['Read it again']);
});

test('Read it again is not offered over words annai put in the box: a paste put back, or a line given back', async () => {
  const long = 'Your flight is confirmed\nAN 123\nSEA 11:20\nANC 14:05';
  const p = await phone();
  await p.button('Type').tap();
  p.dock.attach([{ scope: p.trip, path: '/files/ticket.pdf', name: 'Ferry ticket' }, { file: file('pasted.txt'), pasted: long }], { suggestions: ['Read it again'] });
  assert.deepEqual(p.offers(), ['Read it again']);
  await p.button('Put back as text').tap();
  assert.deepEqual([p.box.value, p.offers()], [long, []]);

  const q = await phone();
  q.dock.attach([{ scope: q.trip, path: '/files/ticket.pdf', name: 'Ferry ticket' }], { suggestions: ['Read it again'] });
  q.tell('unsaved', { words: 'Is the pier far?', error: new Error('full') });
  assert.deepEqual([q.box.value, q.offers()], ['Is the pier far?', []]);
});

test("a photo that can't be kept takes its line with it, and a later one still says its own and ends it", async () => {
  const p = await phone();
  const write = p.ctx.ws.write;
  p.ctx.ws.write = async (/** @type {any[]} */ ...a) => { if (/gate/.test(a[1])) throw new Error('no room'); return write(...a); };
  await shot(p, 'gate.txt');
  assert.deepEqual(p.said(), ['', '']);
  await shot(p, 'door.txt');
  assert.deepEqual(p.said(), ['', 'Keeping the photo…']);
  await p.release(/door/);
  assert.deepEqual(p.said(), ['', '']);
});

// A chip that came later would move the others under a finger: the row is centred (shiori.css: .voice-row.unsettled shows none of its chips).
test('just after annai starts, the row under Shiori shows no chip until it is known whether Live stands in it', async () => {
  const p = await phone();
  const voice = { on: false, mode: { on: false }, speaker: { outLoud: false, onSpeaking: () => () => {} }, onChange: () => () => {}, onLevel: () => () => {}, unlock() {} };
  let read = () => {};
  const ready = new Promise((r) => { read = () => r(undefined); });
  /** A dock with voice, over an agent with what `halves` adds to it. @param {object} halves */
  const rowOf = (halves) => createDock({ ...p.ctx, voice, agent: { ...p.agent, ...halves } }).el.querySelector('.voice-row');
  const shows = (/** @type {any} */ row) => !row.classList.contains('unsettled');
  assert.ok(shows(rowOf({})), 'one half has no Live chip');
  assert.ok(shows(rowOf({ live: {}, way: { mode: 'realtime', live: true }, ready })), 'it is known already');
  const row = rowOf({ live: {}, way: null, ready });
  await settle();
  assert.ok(!shows(row), 'not known yet');
  read();
  await settle();
  assert.ok(shows(row));
});

import { Registry } from '../../../src/core/registry.js';
import { renderExt } from '../../../src/ui/screens/ext.js';
import { mount, cleanUp, syncThemes, dockKey } from '../../../src/ui/slots.js';
import { renderCard } from '../../../src/ui/cards.js';
import { createDock } from '../../../src/ui/dock.js';
import { startShell } from '../../../src/ui/shell.js';
import { StorageFullError } from '../../../src/core/errors.js';
import { Workspace } from '../../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, kindOf } from '../../../src/core/scopes.js';
import { makeSchemaFor } from '../../../src/core/schema.js';
import { CORE_SCHEMAS } from '../../../src/plugins/core-schemas/schemas.js';
import { createMemoryStore } from '../../fakes/store-memory.js';

/** A tick, for drawings whose promise settles. */
const tick = () => new Promise((done) => setTimeout(done, 0));

/** Something the dock listens to, counting who listens. */
function listened() {
  /** @type {Set<Function>} */
  const fns = new Set();
  return { fns, on: (/** @type {Function} */ fn) => { fns.add(fn); return () => { fns.delete(fn); }; } };
}

/** Shiori as the dock follows her: her state, and who listens to what. */
function fakeAgent() {
  /** @type {Record<string, Set<(x: any) => void>>} */
  const on = { state: new Set(), event: new Set(), notice: new Set(), open: new Set(), saying: new Set(), unsaved: new Set() };
  return {
    state: { name: 'sleeping', label: '' },
    on: (/** @type {string} */ kind, /** @type {(x: any) => void} */ fn) => { on[kind].add(fn); return () => { on[kind].delete(fn); }; },
    emit: (/** @type {string} */ kind, /** @type {any} */ x) => { for (const fn of on[kind]) fn(x); },
    listening: () => Object.values(on).reduce((n, s) => n + s.size, 0),
    tap() {}, send() {},
  };
}

/**
 * What annai draws of plugins' UI (spec §16.4), in a real DOM: the minors batch's fixes and the
 * test gaps milestone 8b's review found.
 * @param {any} test @param {any} assert
 */
export default function (test, assert) {
  /** A registry, its plugin.error entries, and a ctx with the plugin host's running plugins. @param {string[]} [on] */
  const kit = (on = ['tides']) => {
    /** @type {any[]} */
    const errors = [];
    const registry = new Registry({ log: (ev) => { if (ev.type === 'plugin.error') errors.push(ev); } });
    const ctx = { registry, plugins: { active: new Map(on.map((id) => [id, { manifest: { id, name: 'Tides' } }])), langOf: () => 'en' } };
    return { registry, errors, ctx };
  };

  test("minors 11: a plugin's page whose drawing fails says so, whether it throws or its promise fails, and the error counts against it", async () => {
    const { registry, errors, ctx } = kit();
    registry.add('tides', 'ui:screen', { id: 'now', title: 'Tides now', render: () => { throw new TypeError('broke'); } });
    registry.add('tides', 'ui:screen', { id: 'later', title: 'Tides later', render: async () => { throw new TypeError('broke later'); } });
    const now = await renderExt(ctx, { parts: ['ext', 'tides', 'now'] });
    assert.ok(now.textContent?.includes("This page couldn't be drawn; the plugin's error is in Trace."), String(now.textContent));
    assert.equal(now.querySelector('h1')?.textContent, 'Tides now');
    const later = await renderExt(ctx, { parts: ['ext', 'tides', 'later'] });
    await tick();
    assert.ok(later.textContent?.includes("This page couldn't be drawn; the plugin's error is in Trace."), String(later.textContent));
    assert.equal(errors.length, 2);
  });

  test("minors 11: a page that isn't there says whether its plugin is off or has no page by that name", async () => {
    const { ctx } = kit();
    const unknown = await renderExt(ctx, { parts: ['ext', 'tides', 'station'] });
    assert.ok(unknown.textContent?.includes('Tides is on, but it has no page called station.'), String(unknown.textContent));
    assert.ok(!unknown.textContent?.includes("isn't on"));
    const off = await renderExt(kit([]).ctx, { parts: ['ext', 'tides', 'station'] });
    assert.ok(off.textContent?.includes("This page belongs to a plugin that isn't on."), String(off.textContent));
  });

  test("8b gaps: mount's failure path: what throws, or whose promise fails, leaves its element empty and hidden, counts once, and runs onFail", async () => {
    const { registry, errors, ctx } = kit();
    const entry = { pluginId: 'tides', item: {} };
    let failed = 0;
    const el = document.createElement('div');
    el.append('annai drew this first');
    assert.equal(mount(ctx, entry, el, (ui) => { ui.h('p', {}, 'half'); throw new TypeError('broke'); }, { what: 'Now section tide', onFail: () => failed++ }), false);
    assert.deepEqual([el.childNodes.length, el.hidden, failed, errors.length, errors[0]?.data.name], [0, true, 1, 1, 'Now section tide']);
    const later = document.createElement('div');
    assert.equal(mount(ctx, entry, later, async () => { throw new TypeError('broke later'); }, { onFail: () => failed++ }), true, 'it failed later, not at once');
    await tick();
    assert.deepEqual([later.hidden, failed, errors.length], [true, 2, 2]);
    // A drawing that works: its cleanup runs when the screen is drawn again, once.
    let cleaned = 0;
    assert.equal(mount(ctx, entry, document.createElement('div'), () => () => { cleaned++; }), true);
    cleanUp('screen');
    cleanUp('screen');
    assert.equal(cleaned, 1);
    assert.equal(registry.isDisabled('tides'), false, 'the drawing that worked ended the run of failures');
  });

  test("8b gaps: syncThemes keeps one stylesheet link per plugin theme, adds new ones and removes those that went", async () => {
    const registry = new Registry();
    const head = document.createElement('div');
    const offA = registry.add('tides', 'ui:theme', { file: 'a.css', href: '/plugins/tides/a.css' });
    registry.add('trail', 'ui:theme', { file: 'b.css', href: '/plugins/trail/b.css' });
    syncThemes(registry, head);
    const links = () => [...head.querySelectorAll('link[data-plugin-theme]')].map((l) => /** @type {HTMLLinkElement} */ (l).getAttribute('href'));
    assert.deepEqual(links(), ['/plugins/tides/a.css', '/plugins/trail/b.css']);
    const kept = head.querySelector('link[href="/plugins/trail/b.css"]');
    offA();
    syncThemes(registry, head);
    assert.deepEqual(links(), ['/plugins/trail/b.css']);
    assert.equal(head.querySelector('link[href="/plugins/trail/b.css"]'), kept, 'a theme still there is left as it is');
    assert.equal(/** @type {HTMLLinkElement} */ (kept).rel, 'stylesheet');
  });

  test("hang-start-next: syncThemes puts a new link where its plugin's rank puts it, never moving one that is loaded: the theme that wins doesn't depend on which start ended first", async () => {
    const registry = new Registry();
    /** @type {Record<string, (number | string)[]>} */
    const ranks = { first: [1, 0, 'first'], second: [2, 5, 'second'], third: [2, 9, 'third'] };
    registry.setRules({ rank: (id) => ranks[id], choice: () => undefined, reserved: () => null });
    const head = document.createElement('div');
    const links = () => [...head.querySelectorAll('link[data-plugin-theme]')].map((l) => /** @type {HTMLLinkElement} */ (l).getAttribute('href'));
    // The later-ranked one's start ended first: its link is there when the higher-ranked one's arrives.
    registry.add('third', 'ui:theme', { file: 'c.css', href: '/plugins/third/c.css' });
    syncThemes(registry, head);
    const loaded = /** @type {Element} */ (head.querySelector('link[href="/plugins/third/c.css"]'));
    // A move takes a link out of head and puts it back (its sheet is dropped and loaded again), which the element's identity can't show: watch head's removals.
    const watch = new MutationObserver(() => {});
    watch.observe(head, { childList: true });
    const loadedWasTakenOut = () => watch.takeRecords().some((r) => [...r.removedNodes].includes(loaded));
    registry.add('first', 'ui:theme', { file: 'a.css', href: '/plugins/first/a.css' });
    syncThemes(registry, head);
    assert.deepEqual(links(), ['/plugins/first/a.css', '/plugins/third/c.css'], 'the later in rank order stays last, so its colours win, as at the next launch');
    assert.equal(loadedWasTakenOut(), false, 'a link already loaded is not moved');
    registry.add('second', 'ui:theme', { file: 'b.css', href: '/plugins/second/b.css' });
    registry.add('first', 'ui:theme', { file: 'a2.css', href: '/plugins/first/a2.css' });
    syncThemes(registry, head);
    assert.deepEqual(links(), ['/plugins/first/a.css', '/plugins/first/a2.css', '/plugins/second/b.css', '/plugins/third/c.css']);
    assert.equal(loadedWasTakenOut(), false, 'a link already loaded is not moved');
    assert.equal(head.querySelector('link[href="/plugins/third/c.css"]'), loaded, 'it is the same element');
    watch.disconnect();
  });

  test('8b gaps: dockKey changes only when the dock or the avatar a plugin replaces changes', () => {
    const registry = new Registry({ maxFailures: 1 });
    const ctx = { registry };
    const none = dockKey(ctx);
    registry.add('look', 'ui:component', { name: 'now-card', render: () => {} });
    assert.equal(dockKey(ctx), none);
    const off = registry.add('look', 'ui:component', { name: 'avatar', create: () => {} });
    const avatar = dockKey(ctx);
    assert.ok(avatar !== none);
    registry.add('look', 'ui:component', { name: 'dock', create: () => {} });
    assert.ok(dockKey(ctx) !== avatar);
    registry.fail('look', 'avatar', new Error('broke'));
    assert.equal(dockKey(ctx), none, "a plugin switched off gives annai's own back");
    registry.enable('look');
    off();
    assert.ok(dockKey(ctx) !== none && dockKey(ctx) !== avatar);
  });

  test("8b gaps: renderCard's typed branch: the plugin draws the data, annai the title as text; a failure leaves annai's frame and counts", async () => {
    const { registry, errors, ctx } = kit();
    /** @type {any[]} */
    const got = [];
    registry.add('tides', 'ui:card-type', { type: 'tides', name: 'Tides', description: 'x', render: (/** @type {any} */ data, /** @type {HTMLElement} */ el, /** @type {any} */ ui) => { got.push(data); el.append(ui.h('p', { class: 'tide' }, `Low at ${data.low ?? '?'}`)); } });
    registry.add('broken', 'ui:card-type', { type: 'broken', name: 'Broken', description: 'x', render: () => { throw new TypeError('card broke'); } });
    const card = renderCard({ type: 'tides', title: '<b>Tides</b>', data: { low: '5:40' } }, { ctx });
    assert.ok(card.classList.contains('card-typed'));
    assert.equal(card.querySelector('.card-title')?.textContent, '<b>Tides</b>');
    assert.equal(card.querySelector('b'), null);
    assert.equal(card.querySelector('.tide')?.textContent, 'Low at 5:40');
    renderCard({ type: 'tides', data: 'not an object' }, { ctx });
    assert.deepEqual(got, [{ low: '5:40' }, {}]);
    const broken = renderCard({ type: 'broken', title: 'Still here' }, { ctx });
    assert.equal(broken.querySelector('.card-title')?.textContent, 'Still here');
    assert.equal(/** @type {HTMLElement} */ (broken.querySelector('.card-body')).hidden, true);
    assert.equal(errors.at(-1)?.data.name, 'card type broken');
    const off = renderCard({ type: 'ferries', title: 'Ferries' }, { ctx });
    assert.ok(off.textContent?.includes("This card's kind (ferries) comes from a plugin that isn't on."));
  });

  test("minors 12: a plugin's avatar whose setState or glance throws counts against its plugin; three crashes in a row switch its plugin off, and the dock made again draws annai's own (plugin-fails-next: the dock keeps no count of its own; a setLevel that throws is counted in test/unit/plugin-fails.test.js, test 9)", () => {
    const { registry, errors } = kit();
    const agent = fakeAgent();
    const ctx = { registry, agent, notices: { card() {}, toast() {} }, go() {} };
    const theirs = document.createElement('span');
    theirs.className = 'their-avatar';
    registry.add('look', 'ui:component', { name: 'avatar', create: () => ({ el: theirs, setState() { throw new TypeError('no state'); }, setLevel() { throw new TypeError('no level'); }, glance() { throw new TypeError('no glance'); } }) });
    const dock = createDock(ctx);
    assert.ok(dock.el.contains(theirs), 'their avatar is in the dock');
    assert.equal(errors.length, 1, 'the first setState, as the dock was made, counted');
    dock.avatar.glance(0, 1);
    assert.ok(dock.el.contains(theirs));
    agent.emit('state', { name: 'thinking', label: 'Thinking' });
    assert.deepEqual(errors.map((e) => e.data.name), ['avatar setState', 'avatar glance', 'avatar setState']);
    assert.equal(registry.isDisabled('look'), true, 'three crashes in a row: its plugin is off');
    // The shell makes the dock again when the registry changes (dockKey); made again, it draws annai's own.
    dock.dispose();
    const again = createDock(ctx);
    assert.ok(!again.el.contains(theirs), "the dock made again draws annai's own");
    assert.ok(again.el.querySelector('.talk .seat .av'));
    agent.emit('state', { name: 'speaking', label: '' });
    again.avatar.setLevel(0.5);
    assert.equal(errors.length, 3, 'nothing of the plugin is called from then on');
    assert.equal(/** @type {HTMLElement} */ (again.el.querySelector('.talk .av')).dataset.state, 'speaking');
    again.dispose();
  });

  test("small fixes 5: a plugin's avatar that throws now and then, and returns between, keeps its place; so does one that keeps throwing on one call while another returns (plugin-fails-next: a call that returns ends its plugin's run, and the dock keeps no count of its own)", () => {
    const { registry, errors } = kit();
    const agent = fakeAgent();
    const ctx = { registry, agent, notices: { card() {}, toast() {} }, go() {} };
    const theirs = document.createElement('span');
    // setState throws at its 1st, 2nd, 4th and 5th calls: never three in a row.
    const throwsAt = new Set([1, 2, 4, 5]);
    let calls = 0;
    registry.add('look', 'ui:component', { name: 'avatar', create: () => ({ el: theirs, setState() { if (throwsAt.has(++calls)) throw new TypeError('no state'); }, setLevel() {} }) });
    const dock = createDock(ctx);
    for (const name of ['thinking', 'speaking', 'listening', 'sleeping']) agent.emit('state', { name, label: '' });
    assert.equal(calls, 5);
    assert.equal(errors.length, 4);
    assert.ok(dock.el.contains(theirs), 'theirs stays: the throws never came three in a row');
    assert.equal(registry.isDisabled('look'), false, 'a call that returned ended its run of failures');

    // setState throws every time, while setLevel (which does nothing) returns between: each setState crash is the first of a run, written once while it repeats.
    const second = kit();
    const mine = document.createElement('span');
    second.registry.add('look', 'ui:component', { name: 'avatar', create: () => ({ el: mine, setState() { throw new TypeError('never'); }, setLevel() {} }) });
    const again = createDock({ ...ctx, registry: second.registry });
    for (const name of ['thinking', 'speaking']) {
      again.avatar.setLevel(0.5);
      agent.emit('state', { name, label: '' });
    }
    assert.ok(again.el.contains(mine), 'its avatar keeps its place');
    assert.equal(second.registry.isDisabled('look'), false);
    assert.deepEqual(second.errors.map((e) => e.data.count), [1]);
  });

  test('minors 13: a dock made again leaves nothing listening: dispose() lets go of Shiori, voice, annai\'s own voice, live mode and the simulation', () => {
    const { registry } = kit();
    const agent = fakeAgent();
    const [levels, voiceChanges, liveChanges, simChanges, speaking] = [listened(), listened(), listened(), listened(), listened()];
    const ctx = {
      registry, agent, notices: { card() {}, toast() {} }, go() {},
      voice: { mode: { on: false, setting: 'auto' }, on: false, onLevel: levels.on, onChange: voiceChanges.on, choose: async () => {}, speaker: { outLoud: false, onSpeaking: speaking.on } },
      live: { on: false, gps: 'ok', activity: 'still', fix: null, onChange: liveChanges.on },
      sim: { running: false, onChange: simChanges.on },
    };
    const dock = createDock(ctx);
    const all = () => [agent.listening(), levels.fns.size, voiceChanges.fns.size, liveChanges.fns.size, simChanges.fns.size, speaking.fns.size];
    assert.ok(all().every((n) => n > 0), JSON.stringify(all()));
    dock.dispose();
    assert.deepEqual(all(), [0, 0, 0, 0, 0, 0]);
  });

  test("the sign shows, with its Stop, while annai's own voice says something (a reminder said while she sleeps), and is idle again after", () => {
    const { registry } = kit();
    const agent = fakeAgent();
    const speaking = listened();
    const speaker = { outLoud: false, onSpeaking: speaking.on };
    const ctx = { registry, agent, notices: { card() {}, toast() {} }, go() {}, voice: { mode: { on: true, setting: 'on' }, on: true, onLevel: () => () => {}, onChange: () => () => {}, choose: async () => {}, speaker } };
    const dock = createDock(ctx);
    const sign = /** @type {HTMLElement} */ (dock.el.querySelector('.halves-sign'));
    assert.ok(sign.classList.contains('idle'), 'idle while nothing speaks');
    speaker.outLoud = true;
    for (const fn of speaking.fns) fn(true);
    assert.ok(!sign.classList.contains('idle'), "annai's voice shows the sign");
    assert.ok(sign.querySelector('button[aria-label="Stop Shiori"]'), 'with its Stop');
    speaker.outLoud = false;
    for (const fn of speaking.fns) fn(false);
    assert.ok(sign.classList.contains('idle'), 'idle again once it has said it');
    dock.dispose();
  });

  test("key-next: the dock's Shiori button taps through tapShiori: a conversation open, at once, and a tap that says typing opens the box inside the click; nothing open, the ready draft opens first; none ready, the tap and the box come once one is", async () => {
    const { registry } = kit();
    /** @type {string[]} */
    const log = [];
    const agent = Object.assign(fakeAgent(), {
      target: /** @type {string | null} */ ('trip-1'),
      tap: () => { log.push('tap'); return 'typing'; },
      open: (/** @type {string} */ id) => { log.push(`open ${id}`); agent.target = id; return Promise.resolve(); },
    });
    /** @type {(id: string) => void} */
    let ready = () => {};
    const chats = { ready: /** @type {string | null} */ ('trip-d'), whenReady: () => new Promise((r) => { ready = (id) => { chats.ready = id; r(id); }; }) };
    const ws = { readJSON: async () => ({}), patch: async () => {} };
    const ctx = { registry, agent, chats, ws, store: { tx: async () => null }, notices: { card() {}, toast() {} }, go() {} };
    const dock = createDock(ctx);
    const talk = /** @type {HTMLButtonElement} */ (dock.el.querySelector('button.talk'));
    const box = /** @type {HTMLFormElement} */ (dock.el.querySelector('form.type-sheet'));
    const typeButton = /** @type {HTMLButtonElement} */ (dock.el.querySelector('button[aria-label="Type"]'));
    document.body.append(dock.el);
    try {
      talk.click();
      assert.deepEqual([log, box.hidden], [['tap'], false], 'tapped, and the box open, inside the click');
      typeButton.click(); // closes it
      log.length = 0;
      agent.target = null;
      talk.click();
      assert.deepEqual([log, box.hidden], [['open trip-d', 'tap'], false], 'the ready draft first, inside the click');
      typeButton.click();
      log.length = 0;
      agent.target = null;
      chats.ready = null;
      talk.click();
      assert.deepEqual([log, box.hidden], [[], true], 'none ready: nothing yet');
      ready('trip-late');
      await tick();
      assert.deepEqual([log, box.hidden], [['open trip-late', 'tap'], false], 'once one is');
    } finally {
      dock.dispose();
      dock.el.remove();
    }
  });

  test('fix pass 5: the caption shows the newest words when a slower read of an earlier line settles after a later one', async () => {
    const { registry } = kit();
    const agent = fakeAgent();
    // The settings are read slowly for the first line only: its answer would arrive after the second's.
    let reads = 0;
    const ws = { readJSON: async () => { if (!reads++) await new Promise((done) => setTimeout(done, 120)); return {}; } };
    const ctx = { registry, agent, ws, store: {}, notices: { card() {}, toast() {} }, go() {}, voice: { mode: { on: true, setting: 'on' }, on: true, onLevel: () => () => {}, onChange: () => () => {}, choose: async () => {}, speaker: { outLoud: false, onSpeaking: () => () => {} } } };
    const dock = createDock(ctx);
    const line = (/** @type {number} */ seq, /** @type {string} */ text) => ({ type: 'out.speak', seq, data: { voice: true, text } });
    agent.emit('event', line(1, 'first words'));
    agent.emit('event', line(2, 'second words'));
    await new Promise((done) => setTimeout(done, 300));
    const caption = /** @type {HTMLElement} */ (dock.el.querySelector('.caption'));
    assert.equal(caption.textContent, 'second words');
    assert.equal(caption.hidden, false);
    dock.dispose();
  });

  test("fix pass 2, item 3: a live Koe's words show in the bubble as they come, while she speaks; it is no live region; a long answer shows its latest words", async () => {
    // The app's own styles, for the bubble's height.
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/src/ui/shiori.css';
    await new Promise((done) => { link.onload = link.onerror = done; document.head.append(link); });
    const { registry } = kit();
    const agent = fakeAgent();
    const ws = { readJSON: async () => ({}) };
    const ctx = { registry, agent, ws, store: {}, notices: { card() {}, toast() {} }, go() {}, voice: { mode: { on: true, setting: 'on' }, on: true, onLevel: () => () => {}, onChange: () => () => {}, choose: async () => {}, speaker: { outLoud: false, onSpeaking: () => () => {} } } };
    const dock = createDock(ctx);
    document.body.append(dock.el);
    const caption = /** @type {HTMLElement} */ (dock.el.querySelector('.caption'));
    const text = /** @type {HTMLElement} */ (dock.el.querySelector('.caption-text'));
    const tick = () => new Promise((done) => setTimeout(done, 30));
    try {
      agent.state = { name: 'speaking', label: '' };
      agent.emit('state', agent.state);
      agent.emit('saying', "There's a taco");
      await tick();
      assert.deepEqual([caption.hidden, text.textContent], [false, "There's a taco"]);
      agent.emit('saying', "There's a taco stand two miles ahead.");
      await tick();
      assert.equal(text.textContent, "There's a taco stand two miles ahead.");
      assert.equal(caption.getAttribute('aria-live'), 'off', 'the conversation announces her lines; the bubble does not');
      agent.emit('saying', `${'And on, word after word, '.repeat(40)}the latest words.`);
      await tick();
      assert.ok(text.scrollHeight > text.clientHeight + 1, 'a long answer is cut to a few lines');
      assert.ok(text.scrollTop + text.clientHeight >= text.scrollHeight - 1, 'its latest words show');
      assert.ok(text.classList.contains('cut'));
    } finally {
      dock.dispose();
      dock.el.remove();
      link.remove();
    }
  });

  test('fix pass 3, items 7 and 8: "Show what she says" is read for each line: turned off while she speaks, the bubble goes at once, and her earlier words never stay in it', async () => {
    const { registry } = kit();
    const agent = fakeAgent();
    /** @type {Record<string, any>} */
    const app = {};
    let reads = 0;
    /** @type {Set<(c: any) => void>} */
    const changes = new Set();
    const ws = { readJSON: async () => { reads++; return app; }, onChange: (/** @type {(c: any) => void} */ fn) => { changes.add(fn); return () => changes.delete(fn); } };
    const ctx = { registry, agent, ws, store: {}, notices: { card() {}, toast() {} }, go() {}, voice: { mode: { on: true, setting: 'on' }, on: true, onLevel: () => () => {}, onChange: () => () => {}, choose: async () => {}, speaker: { outLoud: false, onSpeaking: () => () => {} } } };
    const dock = createDock(ctx);
    const caption = /** @type {HTMLElement} */ (dock.el.querySelector('.caption'));
    const tick = () => new Promise((done) => setTimeout(done, 30));
    try {
      agent.state = { name: 'speaking', label: '' };
      agent.emit('state', agent.state);
      for (const words of ['It', 'It is', 'It is open']) agent.emit('saying', words);
      await tick();
      assert.deepEqual([caption.hidden, caption.textContent], [false, 'It is open']);
      assert.equal(reads, 1, 'read once, not for every piece of her words (follow-up 5)');
      app.shiori = { showWords: false }; // switched off in Settings → Voice while she speaks
      for (const fn of changes) fn({ scope: 'sys:settings', path: '/app.json' });
      await tick();
      assert.deepEqual([caption.hidden, caption.textContent], [true, ''], 'gone at once, with its words');
      agent.emit('saying', 'It is open until ten');
      await tick();
      assert.deepEqual([caption.hidden, caption.textContent], [true, '']);
      agent.emit('event', { type: 'out.speak', seq: 3, data: { voice: true, text: 'Her next line.' } });
      await tick();
      assert.deepEqual([caption.hidden, caption.textContent], [true, '']);
    } finally {
      dock.dispose();
    }
  });

  test("minors 15: what a render the shell gave up on drew is cleaned up as it comes, not at the next render", async () => {
    const { ctx } = kit();
    const entry = { pluginId: 'tides', item: {} };
    /** @type {string[]} */
    const cleaned = [];
    cleanUp('screen', 7); // render 7 is the screen's now
    mount({ ...ctx, seq: 6 }, entry, document.createElement('div'), () => () => { cleaned.push('given up'); });
    assert.deepEqual(cleaned, ['given up'], 'a drawing of render 6, which render 7 superseded, is cleaned up at once');
    mount({ ...ctx, seq: 7 }, entry, document.createElement('div'), () => () => { cleaned.push('shown'); });
    assert.deepEqual(cleaned, ['given up'], 'the screen shown is kept');
    cleanUp('screen', 8);
    assert.deepEqual(cleaned, ['given up', 'shown'], 'and cleaned up when the next is drawn');
  });

  // Last: it starts a shell, which follows this page's address from then on.
  test("minors 15: a trip tab given up while the shell reads its trip is never drawn; the screen drawn next is cleaned up when the one after it is; a drawing that comes after a newer render began is cleaned up at once", async () => {
    const registry = new Registry();
    /** @type {string[]} */
    const cleaned = [];
    registry.add('tides', 'ui:trip-tab', { id: 'table', title: 'Tide table', render: () => () => { cleaned.push('table'); } });
    registry.add('tides', 'ui:screen', { id: 'now', title: 'Tides now', render: () => () => { cleaned.push('now'); } });
    // A screen whose drawing comes later: the shell's ctx tells it which render it is, so it is cleaned up as it comes if a newer one began.
    registry.add('tides', 'ui:screen', { id: 'slow', title: 'Tides slowly', render: () => new Promise((done) => setTimeout(() => done(() => { cleaned.push('slow'); }), 150)) });
    // The shell reads the tab's trip first, slowly: the next render starts meanwhile.
    const store = { tx: () => new Promise((done) => setTimeout(() => done({ id: 't1', kind: 'trip', title: 'Big Sur' }), 150)) };
    const root = document.createElement('div');
    document.body.append(root);
    await new Promise((done) => {
      addEventListener('hashchange', done, { once: true });
      location.hash = '#/trip/t1/ext/tides/table';
    });
    startShell(root, /** @type {any} */ ({ registry, plugins: { active: new Map([['tides', { manifest: { name: 'Tides' } }]]), langOf: () => 'en' }, store, updates: { restart: async () => {}, waiting: false, plugins: async () => [] }, version: 'test' }));
    await new Promise((done) => setTimeout(done, 30));
    location.hash = '#/ext/tides/now';
    await new Promise((done) => setTimeout(done, 300));
    assert.ok(root.textContent?.includes('Tides now'), String(root.textContent));
    assert.deepEqual(cleaned, [], `the tab was given up before it was drawn: ${JSON.stringify(cleaned)}`);
    location.hash = '#/ext/tides/table';
    await new Promise((done) => setTimeout(done, 100));
    assert.deepEqual(cleaned, ['now'], "the screen shown is cleaned up when the next is drawn");
    location.hash = '#/ext/tides/slow';
    await new Promise((done) => setTimeout(done, 30));
    location.hash = '#/ext/tides/now'; // before the slow screen's drawing has come
    await new Promise((done) => setTimeout(done, 300));
    assert.deepEqual(cleaned, ['now', 'slow'], `the slow drawing, come after the next render began, is cleaned up at once: ${JSON.stringify(cleaned)}`);
  });

  /**
   * The dock as a phone makes it, for the words a failed write gives back (storage-next): its box, the cards it shows, and the conversation open.
   * @param {{ target?: string | null }} [o] the conversation open: 'trip-a' unless said
   */
  const unsavedKit = (o = {}) => {
    localStorage.removeItem('annai.unsent'); // the app has one dock, this page many: none begins with the words the last one kept (dock.js, unsent)
    const { registry } = kit();
    const agent = Object.assign(fakeAgent(), { target: o.target === undefined ? 'trip-a' : o.target });
    /** @type {{ title: string, body: string }[]} */
    const cards = [];
    const store = createMemoryStore();
    const ws = new Workspace(store, { schemaFor: makeSchemaFor({ list: (/** @type {string} */ k) => (k === 'schema' ? CORE_SCHEMAS : []) }, kindOf) });
    const ctx = { registry, agent, notices: { card: (/** @type {any} */ c) => { cards.push(c); return () => {}; }, toast() {} }, go() {}, replace() {}, ws, store };
    const dock = createDock(ctx);
    document.body.append(dock.el);
    const box = /** @type {HTMLTextAreaElement} */ (dock.el.querySelector('#dock-text'));
    const sheet = /** @type {HTMLElement} */ (dock.el.querySelector('.type-sheet'));
    return { agent, cards, dock, box, sheet, ws, store, done: () => { dock.dispose(); dock.el.remove(); } };
  };
  const full = () => new StorageFullError(new DOMException('Unable to store record in object store', 'UnknownError'));

  test('dock: words no write kept go back in the box, before what was typed since, and the card says so', () => {
    const k = unsavedKit();
    k.box.value = 'And the garden?';
    k.agent.emit('unsaved', { words: 'Is the castle open?', error: full() });
    assert.equal(k.box.value, 'Is the castle open?\nAnd the garden?');
    assert.equal(k.sheet.hidden, false, 'the box is open');
    assert.equal(k.cards.length, 1);
    assert.equal(k.cards[0].title, "There's no room left");
    assert.ok(/^Your message is back in the box\. Free up space/.test(k.cards[0].body), k.cards[0].body);
    k.done();
  });

  test('dock: the words go back to the one box whichever conversation is open, or none: the box is the app\'s, and the traveller sees where they went', () => {
    for (const target of ['trip-a', 'trip-b', null]) {
      const k = unsavedKit({ target });
      k.agent.emit('unsaved', { words: 'Book the ryokan', error: full() });
      assert.equal(k.box.value, 'Book the ryokan', String(target));
      assert.equal(k.sheet.hidden, false);
      assert.equal(k.cards.length, 1, 'one card, which says so');
      assert.ok(!/Book the ryokan/.test(k.cards[0].body), 'the words are in the box, not on the card');
      k.done();
    }
  });

  test('dock: a failure that is no full device still gives the words back into the box, and shows no card of its own: the turn\'s card says what failed', () => {
    const k = unsavedKit();
    k.agent.emit('unsaved', { words: 'Here', error: new Error('The disk broke.') });
    assert.equal(k.box.value, 'Here');
    assert.equal(k.sheet.hidden, false);
    assert.equal(k.cards.length, 0);
    k.done();
  });

  test("dock: the box opens for given-back words, but takes the focus only on the conversation's own screen", () => {
    const hash = location.hash;
    try {
      location.hash = '#/trips';
      const away = unsavedKit();
      const field = document.createElement('input');
      document.body.append(field);
      field.focus();
      away.agent.emit('unsaved', { words: 'Is the castle open?', error: full() });
      assert.equal(away.sheet.hidden, false);
      assert.equal(away.box.value, 'Is the castle open?');
      assert.equal(document.activeElement, field, "a field on another screen keeps its focus");
      field.remove();
      away.done();
      location.hash = '#/trip/trip-a/talk';
      const here = unsavedKit();
      here.agent.emit('unsaved', { words: 'Is the castle open?', error: full() });
      assert.equal(document.activeElement, here.box);
      here.done();
    } finally {
      location.hash = hash;
    }
  });

  test("dock: a file already kept, asked about with words, whose read a full phone refuses (a reopen that fails) gives the words back in the box and shows the storage card with what didn't reach Shiori first, not a card of its own; with no words, there are none to give back", async () => {
    const k = unsavedKit({ target: null });
    await ensureBaseScopes(k.ws);
    const trip = await createTrip(k.ws, { title: 'Testville' });
    k.agent.target = trip;
    await k.ws.write(trip, '/files/ticket.txt', 'a ticket', { author: 'user', type: 'text/plain' });
    const real = k.store.tx.bind(k.store);
    k.store.tx = /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => (mode === 'readonly' ? Promise.reject(full()) : real(stores, mode, fn)));
    /** @type {any[]} */
    const sent = [];
    /** @type {any} */ (k.agent).send = (/** @type {string} */ text) => { sent.push(text); };
    try {
      k.dock.attach([{ scope: trip, path: '/files/ticket.txt', name: 'ticket.txt' }]);
      k.box.value = 'Is it valid?';
      /** @type {HTMLFormElement} */ (k.sheet).requestSubmit();
      await new Promise((done) => setTimeout(done, 100));
      assert.equal(k.box.value, 'Is it valid?', 'the hand-over failed before it passed the words on: they are back in the box');
      assert.equal(k.sheet.hidden, false);
      assert.deepEqual(sent, []);
      assert.equal(k.cards.length, 1);
      assert.equal(k.cards[0].title, "There's no room left");
      assert.ok(/^Your files didn't reach Shiori\. Your message is back in the box\. Free up space/.test(k.cards[0].body), k.cards[0].body);
      // Only the file, no words: nothing to give back, and the card doesn't say so.
      k.box.value = '';
      k.dock.attach([{ scope: trip, path: '/files/ticket.txt', name: 'ticket.txt' }]);
      /** @type {HTMLFormElement} */ (k.sheet).requestSubmit();
      await new Promise((done) => setTimeout(done, 100));
      assert.equal(k.box.value, '');
      assert.equal(k.cards.length, 2);
      assert.ok(/^Your files didn't reach Shiori\. Free up space/.test(k.cards[1].body), k.cards[1].body);
    } finally {
      k.store.tx = real;
      k.done();
    }
  });

  test("dock: a file's read that fails for another reason gives the words back too, and the card says so first, before the error; with no words it is the error alone", async () => {
    const k = unsavedKit({ target: null });
    await ensureBaseScopes(k.ws);
    const trip = await createTrip(k.ws, { title: 'Testville' });
    k.agent.target = trip;
    await k.ws.write(trip, '/files/ticket.txt', 'a ticket', { author: 'user', type: 'text/plain' });
    const real = k.store.tx.bind(k.store);
    k.store.tx = /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => (mode === 'readonly' ? Promise.reject(new Error('The file is gone')) : real(stores, mode, fn)));
    try {
      k.dock.attach([{ scope: trip, path: '/files/ticket.txt', name: 'ticket.txt' }]);
      k.box.value = 'Is it valid?';
      /** @type {HTMLFormElement} */ (k.sheet).requestSubmit();
      await new Promise((done) => setTimeout(done, 100));
      assert.equal(k.box.value, 'Is it valid?');
      assert.equal(k.cards.length, 1);
      assert.equal(k.cards[0].title, "Your files didn't reach Shiori");
      assert.equal(k.cards[0].body, 'Your message is back in the box. The file is gone');
      k.box.value = '';
      k.dock.attach([{ scope: trip, path: '/files/ticket.txt', name: 'ticket.txt' }]);
      /** @type {HTMLFormElement} */ (k.sheet).requestSubmit();
      await new Promise((done) => setTimeout(done, 100));
      assert.equal(k.cards.length, 2);
      assert.equal(k.cards[1].body, 'The file is gone');
    } finally {
      k.store.tx = real;
      k.done();
    }
  });

  test("dock: a photo the full phone can't keep shows the storage card with the photo first, not a card of its own", async () => {
    const k = unsavedKit({ target: null });
    await ensureBaseScopes(k.ws);
    k.agent.target = await createTrip(k.ws, { title: 'Testville' });
    const realWrite = Workspace.prototype.write;
    Workspace.prototype.write = /** @type {any} */ (() => Promise.reject(full()));
    try {
      const camera = /** @type {HTMLInputElement} */ (k.dock.el.querySelector('#dock-camera'));
      const picked = new DataTransfer();
      picked.items.add(new File([new Uint8Array([1, 2, 3])], 'snap.jpg', { type: 'image/jpeg' }));
      camera.files = picked.files;
      camera.dispatchEvent(new Event('change'));
      await new Promise((done) => setTimeout(done, 200));
      assert.equal(k.cards.length, 1);
      assert.equal(k.cards[0].title, "There's no room left");
      assert.ok(/^The photo wasn't added\. Free up space/.test(k.cards[0].body), k.cards[0].body);
    } finally {
      Workspace.prototype.write = realWrite;
      k.done();
    }
  });

  test('dock: words given back while a file is being kept stay in the box: the box was cleared as the message was taken, and the end of the keep leaves them', async () => {
    const k = unsavedKit({ target: null });
    await ensureBaseScopes(k.ws);
    k.agent.target = await createTrip(k.ws, { title: 'Testville' });
    const trip = k.agent.target;
    /** @type {() => void} */
    let release = () => {};
    const kept = new Promise((done) => { release = () => done(undefined); });
    // Her message with a file: the keep takes a while (the file's write is held), and an earlier line's failure comes in meanwhile.
    const realWrite = Workspace.prototype.write;
    Workspace.prototype.write = /** @type {any} */ (async function (/** @type {any[]} */ ...a) { await kept; return realWrite.apply(this, /** @type {any} */ (a)); });
    try {
      k.dock.attach([{ file: new File(['bytes'], 'ticket.txt', { type: 'text/plain' }) }]);
      k.box.value = 'The next message';
      /** @type {any[]} */
      const sent = [];
      /** @type {any} */ (k.agent).send = (/** @type {string} */ text, /** @type {any} */ x) => { sent.push({ text, ...x }); };
      /** @type {HTMLFormElement} */ (k.sheet).requestSubmit();
      await tick();
      assert.equal(k.box.value, '', 'cleared as the message was taken');
      k.agent.emit('unsaved', { words: 'An earlier line', error: full() });
      assert.equal(k.box.value, 'An earlier line', 'given back alone: not mixed with the message being sent');
      release();
      await new Promise((done) => setTimeout(done, 100));
      assert.equal(sent.length, 1);
      assert.equal(sent[0].text, 'The next message');
      assert.equal(k.box.value, 'An earlier line', 'the keep ended and left them');
      assert.equal(k.sheet.hidden, false, 'in an open box');
    } finally {
      Workspace.prototype.write = realWrite;
      release();
      k.done();
    }
  });
}

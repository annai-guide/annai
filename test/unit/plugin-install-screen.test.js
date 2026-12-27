import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostKit, files } from './package-kit.js';
import { El } from './screen-kit.js';
import { QUIET_MS } from '../../src/core/answer.js';

/** The elements that were drawn disabled. */
const off = new WeakSet();
El.prototype.setAttribute = /** @type {any} */ (/** @this {any} */ function (/** @type {string} */ name) { if (name === 'disabled') off.add(this); });
/** Whether a button can be tapped. @param {any} screen @param {string} words */
const taps = (screen, words) => !off.has(screen.button(words));

const { renderPluginInstall } = await import('../../src/ui/screens/plugin-install.js');
const { setPendingPackage } = await import('../../src/ui/plugin-pending.js');

// The install screen of a package from a file: what it draws from the phone alone, and what it says of names it replaces.

/** A package without code. @param {any} [more] manifest changes */
const pkg = (more = {}) => files({ 'annai-plugin.json': JSON.stringify({ id: 'tide-notes', name: 'Tide notes', version: '1.0.0', api: 1, ...more }) });

/** Every request annai makes meanwhile, none of them ever answered. @param {import('node:test').TestContext} t */
function deadLink(t) {
  /** @type {string[]} */
  const asked = [];
  const was = globalThis.fetch;
  globalThis.fetch = /** @type {any} */ ((/** @type {any} */ url) => { asked.push(String(url)); return new Promise(() => {}); });
  t.after(() => { globalThis.fetch = was; });
  return asked;
}

/** The screen, or "held back" where it isn't drawn within a second; cards: what it says after a tap. @param {any} k @param {Map<string, Uint8Array>} f @param {any} [from] @param {any[]} [cards] @returns {Promise<any>} */
async function screenOf(k, f, from = { source: 'file', file: 'tide-notes.zip' }, cards = []) {
  setPendingPackage({ files: f, pkg: await k.host.inspect(f), from });
  const ctx = { plugins: k.host, registry: k.registry, go() {}, notices: { card: (/** @type {any} */ c) => cards.push(c), toast() {} } };
  const screen = await Promise.race([renderPluginInstall(ctx), new Promise((r) => { setTimeout(r, 1000, null); })]);
  assert.ok(screen, 'held back');
  return screen;
}

test("the install screen of a file is drawn from what the phone knows, with no request: on a link that answers nothing it was held back for 20 s; the catalog is asked at the tap (sound-start 8.4)", async (t) => {
  const k = await hostKit();
  const asked = deadLink(t);
  const plain = await screenOf(k, pkg());
  assert.equal(taps(plain, 'Install'), true);
  // annai's own that it needs come from annai's catalog at the tap.
  const needs = await screenOf(k, pkg({ requires: [{ id: 'chat-completions', version: '^0' }] }));
  assert.ok(needs.lines.includes('It needs: chat-completions (from annai, installed with it).'), needs.lines.join('\n'));
  assert.equal(taps(needs, 'Install'), true);
  // A third party's that isn't here, and an id of annai's own, are known without asking.
  const theirs = await screenOf(k, pkg({ requires: [{ id: 'acme-proto', version: '^2', homepage: 'https://acme.example/annai' }] }));
  assert.ok(theirs.lines.some((/** @type {string} */ l) => /acme-proto, which isn't installed\. Install it from https:\/\/acme\.example\/annai first/.test(l)), theirs.lines.join('\n'));
  assert.equal(taps(theirs, 'Install'), false);
  const taken = await screenOf(k, pkg({ id: 'provider-openai' }));
  assert.ok(taken.lines.some((/** @type {string} */ l) => /annai's own plugin uses this name/.test(l)), taken.lines.join('\n'));
  assert.equal(taps(taken, 'Install'), false);
  assert.deepEqual(asked, []);
});

test('the Install tap says so on its button while annai\'s catalog is asked, and with no answer the package goes in after 20 s', async (t) => {
  const k = await hostKit();
  const asked = deadLink(t);
  const screen = await screenOf(k, pkg());
  const button = screen.button('Install');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turns = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => { setImmediate(r); }); };
  const done = button.on.click();
  await turns();
  assert.deepEqual([button.textContent, asked], ['Installing…', ['/catalog/plugins.json']]);
  t.mock.timers.tick(QUIET_MS);
  await turns();
  await done;
  assert.deepEqual([button.textContent, Object.keys(await k.host.installed())], ['Install', ['tide-notes']]);
});

test("one of annai's own that a package needs: an older one on this phone comes with it, and one turned off, new enough or not, still stops the install on the screen", async (t) => {
  const k = await hostKit();
  deadLink(t);
  await k.host.install(files({ 'annai-plugin.json': JSON.stringify({ id: 'chat-completions', name: 'Chat Completions', version: '0.9.0', api: 1 }) }), { source: 'official' });
  const f = pkg({ requires: [{ id: 'chat-completions', version: '^0' }] });
  const newer = pkg({ requires: [{ id: 'chat-completions', version: '^1' }] });
  assert.ok((await screenOf(k, f)).lines.includes('It needs: Chat Completions (installed).'));
  const comes = await screenOf(k, newer);
  assert.ok(comes.lines.includes('It needs: chat-completions (from annai, installed with it).'), comes.lines.join('\n'));
  assert.equal(taps(comes, 'Install'), true);
  await k.host.setEnabled('chat-completions', false);
  for (const p of [f, newer]) {
    const stops = await screenOf(k, p);
    assert.ok(stops.lines.some((/** @type {string} */ l) => /It needs Chat Completions, which is turned off\./.test(l)), stops.lines.join('\n'));
    assert.equal(taps(stops, 'Install'), false);
  }
});

test("a package that needs one of annai's own, tapped on a link that answers nothing: annai's catalog is waited for once, 20 s, and Cancel is off with the other buttons while the install runs (sound-start 8.4)", async (t) => {
  const k = await hostKit();
  const asked = deadLink(t);
  const nav = /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(globalThis, 'navigator'));
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: { controller: {} } } }); // annai's offline service runs
  t.after(() => { Object.defineProperty(globalThis, 'navigator', nav); });
  /** @type {any[]} */
  const cards = [];
  const screen = await screenOf(k, pkg({ requires: [{ id: 'chat-completions', version: '^0' }] }), undefined, cards);
  const [install, cancel] = [screen.button('Install'), screen.button('Cancel')];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turns = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => { setImmediate(r); }); };
  let over = false;
  install.on.click().then(() => { over = true; });
  await turns();
  assert.deepEqual([install.disabled, cancel.disabled], [true, true], 'no Cancel once it installs: the package would go in after it');
  for (const end = performance.now() + 5000; !asked.length && performance.now() < end;) await turns(); // the clock runs on once the catalog is asked, however loaded the machine
  t.mock.timers.tick(QUIET_MS);
  await turns();
  assert.deepEqual([over, asked], [true, ['/catalog/plugins.json']]);
  assert.deepEqual([cards.map((c) => c.title), install.disabled, cancel.disabled, Object.keys(await k.host.installed())], [["Tide notes wasn't installed"], false, false, []]);
});

test('"It replaces …" is said only where a button can make it so: not over a package from another place, whose buttons keep or drop its settings (sound-start 8.3)', async (t) => {
  const k = await hostKit();
  deadLink(t);
  k.registry.add('annai', 'ui:component', { name: 'avatar', create: () => ({}) });
  const replaces = { replaces: ['avatar'] };
  const says = (/** @type {any} */ screen) => screen.all.filter((/** @type {any} */ e) => e.tag === 'li').map((/** @type {any} */ e) => e.textContent).filter((/** @type {string} */ l) => l.startsWith('It replaces'));
  const first = await screenOf(k, pkg(replaces));
  assert.deepEqual(says(first), ['It replaces how Shiori looks from annai.']);
  assert.ok(first.button('Install and use it'));
  await k.host.install(pkg(), { source: 'url', url: 'https://tides.example/annai-plugin.json' });
  const over = await screenOf(k, pkg({ ...replaces, version: '1.1.0' }));
  assert.ok(over.button('Install, keep its settings and keys') && over.button('Install fresh'));
  assert.deepEqual(says(over), []);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectReturn, returnFor, finishReturn } from '../../src/ui/provider-setup.js';
import { Registry } from '../../src/core/registry.js';
import { createMemoryStore } from '../fakes/store-memory.js';

// A sign-in coming back to annai's address goes to the plugin that started it (decision 16).

/** A Storage-like map. */
function memoryStorage() {
  /** @type {Map<string, string>} */
  const m = new Map();
  return { getItem: (/** @type {string} */ k) => m.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => { m.set(k, v); }, removeItem: (/** @type {string} */ k) => { m.delete(k); }, m };
}

/**
 * annai's start as finishReturn sees it, with a plugin that may take returns.
 * @param {((params: URLSearchParams, ui: any) => Promise<void>) | null} returned
 * @param {Promise<unknown>} [ready] when plugins are up; never, on a page that reloads first
 */
function app(returned, ready = Promise.resolve()) {
  const registry = new Registry();
  /** @type {any[]} */
  const failures = [];
  registry.log = (/** @type {any} */ ev) => { failures.push(ev); };
  if (returned) registry.add('provider-acme', 'provider-setup', { returned, keyField: true });
  /** @type {any[]} */
  const cards = [];
  /** @type {string[]} what happened, in order */
  const drawn = [];
  /** @type {string[]} */
  const addresses = [];
  const ctx = {
    registry, store: createMemoryStore(), go: () => {},
    plugins: { installed: async () => ({ 'provider-acme': { name: 'Acme' } }) },
    llm: { ready, providers: () => [], config: async () => ({ providers: {} }) },
    notices: { card: (/** @type {any} */ c) => cards.push(c), toast: () => {} },
    render: () => drawn.push('drawn'),
  };
  /** @param {string} search @param {any} storage @param {number} [now] */
  const start = (search, storage, now = 2000) => {
    const location = { search, pathname: '/', hash: '#/trips' };
    return finishReturn(ctx, {
      location,
      history: /** @type {any} */ ({ replaceState: (/** @type {any} */ _s, /** @type {any} */ _t, /** @type {string} */ to) => {
        addresses.push(to);
        const u = new URL(to, 'https://annai.guide');
        Object.assign(location, { search: u.search, hash: u.hash });
      } }),
      storage, now,
    });
  };
  return { ctx, cards, drawn, addresses, failures, start };
}

test('a return goes to the plugin that expected it, once, within 15 minutes; the query leaves the address, and Models says it is finishing', async () => {
  const storage = memoryStorage();
  expectReturn('provider-acme', { storage, now: 1000 });
  assert.deepEqual(JSON.parse(/** @type {string} */ (storage.getItem('annai.return'))), { plugin: 'provider-acme', at: 1000 });
  const got = returnFor('?code=abc&state=xyz', { storage, now: 1000 + 14 * 60_000 });
  assert.equal(got?.plugin, 'provider-acme');
  assert.equal(got?.params.get('code'), 'abc');
  assert.equal(returnFor('?code=abc&state=xyz', { storage, now: 1000 + 14 * 60_000 }), null, 'used once');

  /** @type {any[]} */
  const calls = [];
  const a = app(async (params, ui) => {
    a.drawn.push('returned');
    calls.push([params.get('code'), params.get('state'), typeof ui.add, typeof ui.keep]);
  });
  expectReturn('provider-acme', { storage, now: 1000 });
  assert.equal(await a.start('?code=abc&state=xyz', storage), true);
  assert.deepEqual(a.addresses, ['/?code=abc&state=xyz#/models', '/#/models'], 'Models at once; the query goes once plugins are up');
  assert.deepEqual(a.drawn, ['drawn', 'returned'], 'Models drawn at once (saying whose sign-in is being finished), before the plugin takes it');
  assert.deepEqual(calls, [['abc', 'xyz', 'function', 'function']]);
  assert.deepEqual(a.cards, []);
});

test("a ?code= nobody expected, or one past 15 minutes, goes to no plugin, is removed, and is said on a card; a link's tracking marks go without a word; a plugin's failure, or its absence, is said on a card", async () => {
  const storage = memoryStorage();
  assert.equal(returnFor('?code=abc', { storage }), null, 'no one expected it');
  assert.equal(returnFor('', { storage }), null);
  expectReturn('provider-acme', { storage, now: 0 });
  assert.equal(returnFor('?code=abc', { storage, now: 16 * 60_000 }), null, 'too late');
  assert.equal(storage.getItem('annai.return'), null);
  storage.setItem('annai.return', '{not json');
  assert.equal(returnFor('?code=abc', { storage }), null);

  let asked = 0;
  const a = app(async () => { asked++; });
  assert.equal(await a.start('?code=abc', storage), false);
  assert.deepEqual(a.addresses, ['/#/trips'], 'the query goes; the screen stays');
  assert.equal(asked, 0);
  assert.deepEqual(a.cards, [{ tone: 'warn', title: "A sign-in came back too late", body: 'A sign-in came back, but annai no longer expected it: more than 15 minutes passed, or it was finished already. Start it again from Settings → Models.' }]);
  // Too late (past 15 minutes): the same words.
  const late = app(async () => { asked++; });
  expectReturn('provider-acme', { storage, now: 0 });
  assert.equal(await late.start('?code=abc', storage, 16 * 60_000), false);
  assert.equal(asked, 0);
  assert.equal(late.cards.length, 1);
  assert.equal(await a.start('', storage), false);
  assert.equal(await a.start('?', storage), false);
  assert.deepEqual(a.addresses, ['/#/trips', '/#/trips'], 'no query: the address is left alone; an empty one goes, saying nothing');
  assert.equal(a.cards.length, 1);
  // A link that an app added its own marks to is no sign-in: the marks go, saying nothing. A refused sign-in's words are one, and so is one with a state alone.
  const link = app(async () => { asked++; });
  assert.equal(await link.start('?fbclid=IwAR0&utm_source=chat', storage), false);
  assert.deepEqual([link.addresses, link.cards], [['/#/trips'], []]);
  assert.equal(await link.start('?error=access_denied', storage), false);
  assert.equal(link.cards.length, 1);
  assert.equal(await link.start('?state=xyz', storage), false);
  assert.equal(link.cards.length, 2);

  // The plugin's own words, on a card titled by its name.
  const refused = app(async () => { throw new Error("Acme didn't take the code."); });
  expectReturn('provider-acme', { storage, now: 1000 });
  await refused.start('?code=abc', storage);
  assert.deepEqual(refused.cards.map((c) => [c.tone, c.title, c.body]), [['warn', "Signing in with Acme didn't finish", "Acme didn't take the code."]]);
  // Its own words may quote the address its fetch was refused for, name and password in it (userinfo-fix1): the card holds «key».
  const quoting = app(async () => { throw new Error('Acme refused https://alice:s3cret@acme.example/callback'); });
  expectReturn('provider-acme', { storage, now: 1000 });
  await quoting.start('?code=abc', storage);
  assert.deepEqual(quoting.cards.map((c) => c.body), ['Acme refused https://«key»@acme.example/callback']);
  assert.equal(refused.failures.length, 0, 'words are no bug');
  // A crash counts against its plugin.
  const crashed = app(async () => { throw new TypeError('x is not a function'); });
  expectReturn('provider-acme', { storage, now: 1000 });
  await crashed.start('?code=abc', storage);
  assert.equal(crashed.failures.filter((e) => e.type === 'plugin.error' && e.actor === 'plugin:provider-acme').length, 1);
  // Its plugin isn't running (removed, or turned off meanwhile).
  const gone = app(null);
  expectReturn('provider-acme', { storage, now: 1000 });
  assert.equal(await gone.start('?code=abc', storage), true);
  assert.match(gone.cards[0].body, /Acme isn't running/);
  // Plugins can't load on this page (no service worker took it, §5.3): the card says so in those words, and the note
  // and the query stay, so the reload finishes it.
  const held = app(null);
  /** @type {any} */ (held.ctx).held = () => "annai needs a reload: it opened without its offline service, so its plugins can't start.";
  expectReturn('provider-acme', { storage, now: 1000 });
  await held.start('?code=abc', storage);
  assert.deepEqual(held.cards.map((c) => [c.title, c.body]), [["Signing in with Acme didn't finish", "annai needs a reload: it opened without its offline service, so its plugins can't start."]]);
  assert.deepEqual(held.addresses, ['/?code=abc#/models']);
  assert.notEqual(storage.getItem('annai.return'), null);
});

test("a sign-in that returns ends its plugin's run of failures: two that crash, one that works, two that crash leave the plugin on (plugin-fails-next test 11)", async () => {
  const storage = memoryStorage();
  const steps = ['crash', 'crash', 'works', 'crash', 'crash'];
  const a = app(async () => { if (steps.shift() === 'crash') throw new TypeError('x is not a function'); });
  for (let i = 0; i < 5; i++) {
    expectReturn('provider-acme', { storage, now: 1000 });
    await a.start('?code=abc', storage);
  }
  assert.equal(a.ctx.registry.isDisabled('provider-acme'), false);
  assert.deepEqual(a.failures.filter((e) => e.type === 'plugin.error').map((e) => e.data.count), [1, 2, 1, 2]);
});

test("a sign-in whose returned() throws before it returns a promise (a plain function that throws) counts like one that rejects: three of them switch its plugin off, one line each, the card shown each time (plugin-fails-fix1, item 3)", async () => {
  const storage = memoryStorage();
  const a = app(/** @type {any} */ (() => { throw new TypeError('x is not a function'); }));
  for (let i = 0; i < 3; i++) {
    expectReturn('provider-acme', { storage, now: 1000 });
    await a.start('?code=abc', storage);
  }
  assert.equal(a.ctx.registry.isDisabled('provider-acme'), true);
  assert.deepEqual(a.failures.filter((e) => e.type === 'plugin.error').map((e) => e.data.count), [1, 2, 3]);
  assert.equal(a.cards.length, 3, 'a card at each');
  // A sync throw in its own words is no crash, as a rejection in them is none.
  const words = app(/** @type {any} */ (() => { throw new Error("Acme didn't take the code."); }));
  for (let i = 0; i < 3; i++) {
    expectReturn('provider-acme', { storage, now: 1000 });
    await words.start('?code=abc', storage);
  }
  assert.equal(words.ctx.registry.isDisabled('provider-acme'), false);
});

test('a return keeps its note and its query until plugins are up, so a page that reloads first (one no service worker took, spec §5.3) finishes it', async () => {
  const storage = memoryStorage();
  expectReturn('provider-acme', { storage, now: 1000 });
  /** @type {(string | null)[]} */
  const codes = [];
  const first = app(async (params) => { codes.push(params.get('code')); }, new Promise(() => {}));
  void first.start('?code=abc', storage);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(first.addresses, ['/?code=abc#/models'], 'Models shows at once, the query kept');
  assert.notEqual(storage.getItem('annai.return'), null, 'the note kept');
  // The page after the reload: plugins up, the sign-in finished; then the note and the query go.
  const again = app(async (params) => { codes.push(params.get('code')); });
  assert.equal(await again.start('?code=abc', storage), true);
  assert.deepEqual(codes, ['abc']);
  assert.equal(storage.getItem('annai.return'), null);
  assert.deepEqual(again.addresses, ['/?code=abc#/models', '/#/models']);
  assert.deepEqual(again.cards, []);
});

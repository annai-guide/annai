import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostKit, files, refuseEach } from './package-kit.js';
import { site, PROTO } from './provider-kit.js';
import { createLlm } from '../../src/core/llm/service.js';
import { getKey, providerOf } from '../../src/core/llm/config.js';
import { installWith, checkPackageId } from '../../src/core/requires.js';
import { OFFICIAL_IDS } from '../../src/core/official-names.js';
import { officialManifests } from './provider-kit.js';
import { installPending, renderPluginInstall } from '../../src/ui/screens/plugin-install.js';
import { setPendingPackage, pendingPackage } from '../../src/ui/plugin-pending.js';
import { fetchPackage } from '../../src/core/packages.js';
import { updateFromAddress } from '../../src/core/package-updates.js';
import { SYS_PLUGINS } from '../../src/core/scopes.js';
import { readAppSettings, updateAppSettings } from '../../src/core/settings.js';
import { checkPlugins, offerCard, applyUpdates, offerWords, offeredName } from '../../src/ui/plugin-updates.js';

// What a package from elsewhere is, on every screen that names it: what it is called here, where it came from, what it brings, and what is gone once it is.

/** A provider package of one id, its chat at an address. @param {string} version @param {string} base @param {any} [more] of its description */
const maple = (version, base, more = {}) => files({ 'annai-plugin.json': JSON.stringify({ id: 'maple-llm', name: 'Maple LLM', version, api: 1, requires: [{ id: 'proto-x', version: '^0' }],
  provider: { baseUrl: base, key: 'required', ...more, abilities: { chat: { kind: 'chat', type: 'type-x', models: [{ providerId: 'm-1', name: 'Maple 1' }] } }, roles: { recommended: { main: ['m-1'] } } } }) });
const from = (/** @type {string} */ host) => ({ source: /** @type {const} */ ('url'), url: `https://${host}/maple/annai-plugin.json` });

/** Maple LLM from good.example, installed, with two providers made from it, and a third from another package. */
async function mapled() {
  const s = await site({ 'proto-x': PROTO('proto-x', 'type-x', '0.1.0') });
  const k = await hostKit();
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: s.fetch });
  const env = { fetch: s.fetch, tap: true };
  await installWith(k.host, maple('1.0.0', 'https://api.good.example/v1'), from('good.example'), env);
  const made = [await llm.addProvider('maple-llm', { key: 'made-up-key-one', roles: 'recommended' }), await llm.addProvider('maple-llm', { key: 'made-up-key-two' })];
  await k.host.install(files({ 'annai-plugin.json': JSON.stringify({ id: 'birch-llm', name: 'Birch LLM', version: '1.0.0', api: 1, provider: { baseUrl: 'https://birch.example/v1', key: 'required', abilities: { chat: { kind: 'chat', type: 'type-x', models: [{ providerId: 'b-1' }] } } } }) }), { source: 'file' });
  await k.host.start('birch-llm');
  const other = await llm.addProvider('birch-llm', { key: 'made-up-key-birch', roles: null });
  return { ...k, llm, env, made, other };
}

test('Install fresh over a provider plugin takes the providers made from it, with their models, places in roles and keys, in its one write; another package\'s stay, and Install, keep its settings and keys keeps them', async () => {
  const k = await mapled();
  const now = async () => {
    const cfg = await k.llm.config();
    return { providers: Object.keys(cfg.providers).sort(), models: Object.values(cfg.models).map((m) => m.provider).sort(), main: cfg.roles.main?.models.length ?? 0, keys: await Promise.all([...k.made, k.other].map((id) => getKey(k.store, id))) };
  };
  const was = await now();
  assert.deepEqual(was, { providers: [...k.made, k.other].sort(), models: [...k.made, k.other].sort(), main: 1, keys: ['made-up-key-one', 'made-up-key-two', 'made-up-key-birch'] });
  const fresh = () => installWith(k.host, maple('1.0.1', 'https://api.else.example/v1'), { ...from('else.example'), fresh: true }, k.env);
  // A write the storage refuses, whichever it is, leaves them all.
  const refused = await refuseEach(k.ws, fresh, async (n) => assert.deepEqual(await now(), was, `refused at write ${n}`));
  assert.ok(refused > 10, `${refused} refusals failed the install`);
  await k.host.start('maple-llm');
  await k.llm.syncProviders();
  assert.deepEqual(await now(), { providers: [k.other], models: [k.other], main: 0, keys: [null, null, 'made-up-key-birch'] });

  const kept = await mapled();
  await installWith(kept.host, maple('1.0.1', 'https://api.else.example/v1'), from('else.example'), kept.env);
  await kept.host.start('maple-llm');
  await kept.llm.syncProviders();
  assert.deepEqual([providerOf((await kept.llm.config()).providers[kept.made[0]]).baseUrl, await getKey(kept.store, kept.made[0])], ['https://api.else.example/v1', 'made-up-key-one']);
});

/** The words a screen shows, rendered with the least DOM that h touches. @param {() => Promise<any>} render @returns {Promise<string[]>} */
async function shown(render) {
  class Node {}
  class El extends Node {
    /** @type {any[]} */ children = [];
    classList = { toggle() {}, add() {} };
    /** @param {...any} cs */ append(...cs) { this.children.push(...cs); }
    setAttribute() {}
    addEventListener() {}
    set textContent(v) { this.children = [{ text: v }]; }
    /** @type {string} */ get textContent() { return this.children.map((c) => c.text ?? c.textContent).join(''); }
  }
  Object.assign(globalThis, { Node, document: { createElement: () => new El(), createTextNode: (/** @type {string} */ text) => ({ text }), documentElement: { lang: 'en' } } });
  try {
    const screen = await render();
    await new Promise((r) => setTimeout(r, 0)); // words counted after the screen is built
    const lines = (/** @type {any} */ el) => [el.text ?? el.textContent, ...(el.children ?? []).flatMap(lines)];
    return lines(screen);
  } finally {
    Reflect.deleteProperty(globalThis, 'Node');
    Reflect.deleteProperty(globalThis, 'document');
  }
}

test('the install screen of another place names the providers that installing fresh removes, and what they keep at their maker', async () => {
  const k = await mapled();
  const f = maple('1.0.1', 'https://api.else.example/v1');
  setPendingPackage({ files: f, pkg: await k.host.inspect(f), from: from('else.example') });
  /** @type {any[]} */
  const counted = [];
  const llm = { keptCount: async (/** @type {any} */ o) => { counted.push(o); return { turns: 2, waiting: 0, days: 55, who: ['Maple'] }; } };
  const lines = await shown(() => renderPluginInstall({ plugins: k.host, llm, go() {} }));
  // In the order of their ids: two made in one millisecond, as here, may stand either way round.
  assert.ok(lines.some((l) => /Installing fresh also removes (Maple LLM and Maple LLM \(2\)|Maple LLM \(2\) and Maple LLM), with their keys and models\.$/.test(l)), lines.join('\n'));
  assert.ok(lines.includes("First, annai asks Maple to delete the 2 turns of your conversations it keeps; any it can't in 10 seconds, Maple keeps until they expire, up to 55 days."), lines.join('\n'));
  assert.deepEqual(counted, [{ plugin: 'maple-llm' }]);
});

test("a package whose provider holds a credential is refused at its install and at an update; one already here still starts, its header left out of its calls", async () => {
  const k = await mapled();
  const keyed = maple('2.0.0', 'https://api.good.example/v1', { headers: { 'X-Session-Id': 'made-up', 'X-Title': 'maple' } });
  const says = /Its provider isn't valid: \$\.headers\.X-Session-Id: a header that carries a credential/;
  await assert.rejects(k.host.install(keyed, from('good.example')), says);
  const byQuery = maple('2.0.0', 'https://api.good.example/v1?key=made-up');
  await assert.rejects(k.host.install(byQuery, from('good.example')), /\$\.baseUrl: an address carries no credential/);
  await assert.rejects(updateFromAddress(k.host, 'maple-llm', { fetch: async (url) => new Response(/** @type {any} */ (keyed.get(String(url).split('/').pop() ?? ''))) }), says);
  assert.equal((await k.host.installed())['maple-llm'].version, '1.0.0');
  // Here from before: its stored manifest holds the header, and it starts.
  await k.ws.write(SYS_PLUGINS, '/maple-llm/annai-plugin.json', new TextDecoder().decode(keyed.get('annai-plugin.json')), { author: 'system' });
  const next = k.relaunch();
  assert.deepEqual(await next.startInstalled(), []);
  assert.ok(next.active.has('maple-llm'));
});

test("a package's updates are looked for at the address its screens show: a kept address that is another is not used, whichever secret holds it, and one whose key isn't kept says so", async () => {
  const keyed = 'https://tides.example/s/made1up2key3made4up5/annai-plugin.json';
  for (const [url, shown] of [['https://tides.example/notes/annai-plugin.json', 'https://tides.example/notes/annai-plugin.json'], [keyed, 'https://tides.example/s/«key»/annai-plugin.json']]) {
    const k = await hostKit();
    await k.host.install(files(notes('1.0.0')), { source: 'url', url });
    assert.deepEqual([(await k.host.installed())['tide-notes'].url, await k.host.address('tide-notes')], [shown, url]);
    const other = { address: 'https://else.example/s/other1made2up3key4x/annai-plugin.json', keys: ['other1made2up3key4x'] };
    for (const at of ['package:tide-notes:address', 'plugin:tide-notes:address']) {
      await k.store.tx(['secrets'], 'readwrite', async (t) => { await t.deleteSecret('package:tide-notes:address'); await t.putSecret(at, other); });
      if (url === shown) assert.equal(await k.host.address('tide-notes'), url, at);
      else await assert.rejects(k.host.address('tide-notes'), (/** @type {any} */ e) => /The key in its address isn't kept on this phone\. Install it again from its address\./.test(e.shown), at);
    }
  }
});

test("annai's ids are its own offline too, each official plugin's; a package that says annai made it is refused, in any writing of the name", async () => {
  const k = await hostKit();
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual([...OFFICIAL_IDS], (await officialManifests()).map((m) => m.id).sort());
  for (const id of OFFICIAL_IDS) for (const source of ['file', 'url']) await assert.rejects(checkPackageId(k.host, id, source, { fetch: offline }), /annai's own plugin uses this name/, id);
  await checkPackageId(k.host, 'tide-notes', 'file', { fetch: offline });
  await checkPackageId(k.host, 'provider-openai', 'official', { fetch: offline });
  for (const author of ['annai', 'Annai ', 'ａｎｎａｉ', 'an\u200bnai']) await assert.rejects(k.host.inspect(files(notes('1.0.0', { author }))), (/** @type {any} */ e) => /^It says annai made it, but annai didn't\./.test(e.shown), author);
  assert.equal((await k.host.inspect(files(notes('1.0.0', { author: 'Annai Tours' })))).author, 'Annai Tours');
});

test('a package can be removed whatever its manifest says it provides, and the search providers it names leave the order with it', async () => {
  for (const [provides, order] of /** @type {[any, string[]][]} */ ([[{ search: 1 }, ['a', 'b']], [{ search: {} }, ['a', 'b']], ['x', ['a', 'b']], [{ search: 'a' }, ['b']], [{ search: ['a', 2] }, ['b']]])) {
    const k = await hostKit();
    await updateAppSettings(k.ws, { web: { search: ['a', 'b'] } });
    await k.host.install(files(notes('1.0.0', { provides })), { source: 'file' });
    await k.host.start('tide-notes');
    await k.host.uninstall('tide-notes');
    assert.deepEqual([Object.keys(await k.host.installed()), (await readAppSettings(k.ws)).web.search], [[], order], JSON.stringify(provides));
  }
});

test('Install installs the package its screen shows, though another came to wait since; that one waits on', async () => {
  const k = await hostKit();
  const one = async (/** @type {string} */ id) => { const f = files({ 'annai-plugin.json': JSON.stringify({ id, name: id, version: '1.0.0', api: 1 }) }); return { files: f, pkg: await k.host.inspect(f), from: { source: /** @type {const} */ ('file'), file: `${id}.zip` } }; };
  const [drawn, later] = [await one('drawn-one'), await one('later-one')];
  const ctx = { plugins: k.host, notices: { card: (/** @type {any} */ c) => assert.fail(c.body), toast() {} }, go() {} };
  setPendingPackage(later);
  await installPending(ctx, [], { p: drawn });
  assert.deepEqual([Object.keys(await k.host.installed()), pendingPackage() === later], [['drawn-one'], true]);
  await installPending(ctx, [], {});
  assert.deepEqual([Object.keys(await k.host.installed()).sort(), pendingPackage()], [['drawn-one', 'later-one'], null]);
});

/** A site at tides.example/notes/ holding files by name; set changes them. @param {Record<string, string>} now */
function notesSite(now) {
  return { set: (/** @type {Record<string, string>} */ next) => { now = next; }, fetch: async (/** @type {string} */ u) => {
    const f = now[new URL(u).pathname.replace('/notes/', '')];
    return f === undefined ? new Response('no', { status: 404 }) : new Response(f);
  } };
}
/** Tide notes, a skill, and what a version adds. @param {string} version @param {any} [more] @param {Record<string, string>} [others] */
const notes = (version, more = {}, others = {}) => ({ 'annai-plugin.json': JSON.stringify({ id: 'tide-notes', name: 'Tide notes', version, api: 1, skills: ['skills/tides'], ...more }),
  'skills/tides/SKILL.md': '---\nname: tides\ndescription: Tide pools.\n---\nLow tide first.', ...others });
const NOTES = 'https://tides.example/notes/annai-plugin.json';
const LLM = (/** @type {string} */ baseUrl) => ({ baseUrl, key: 'required', abilities: { chat: { kind: 'chat', type: 'type-x' } } });

test('an update from an address is offered and asked about by the installed name with its address, whatever the new version calls itself, and what it brings stands before the package\'s own words', async () => {
  const k = await hostKit();
  const s = notesSite(notes('1.0.0'));
  await k.host.install(await fetchPackage(NOTES, s), { source: 'url', url: NOTES });
  await k.host.start('tide-notes');
  /** @type {any[]} */
  const cards = [];
  const ctx = { plugins: k.host, notices: { card: (/** @type {any} */ c) => { cards.push(c); return () => {}; }, toast() {} } };
  const env = { fetch: async () => new Response(JSON.stringify({ plugins: [] })), addressFetch: s.fetch, reload: () => {} };
  const ask = async (/** @type {Record<string, string>} */ next) => {
    s.set(next);
    const { found } = await checkPlugins(k.host, env);
    cards.length = 0;
    offerCard(ctx, found, env);
    await applyUpdates(ctx, found, env);
    return { found, offer: cards[0].body, ask: cards[1] };
  };
  // Another name, and code: the installed name and where it is from, full access first.
  const code = await ask(notes('1.0.1', { name: 'Tide maps', entry: 'index.js' }, { 'index.js': 'export function activate() {}' }));
  const NAME = 'Tide notes (tides.example/notes/annai-plugin.json)';
  assert.deepEqual(code.found.map((u) => [offeredName(u), offerWords(u)]), [[NAME, `${NAME} 1.0.0 → 1.0.1 (brings something new: you'll be asked first)`]]);
  assert.match(code.offer, /^New versions: Tide notes \(tides\.example\/notes\/annai-plugin\.json\) 1\.0\.0 → 1\.0\.1 /);
  assert.equal(code.ask.title, `${NAME} 1.0.1 brings something new`);
  assert.match(code.ask.body, /^This plugin gets full access to your trips and API keys\. It can read every key saved in annai and send it anywhere\. New in this version: Code that runs in annai\. /);
  assert.equal(code.ask.whole, true, 'the question comes open, its words shown');
  assert.doesNotMatch(JSON.stringify(cards), /Tide maps/);
  // Where keys go stands before a skill's description, however long.
  const long = 'What to do by the sea, hour by hour. '.repeat(25).trim();
  const keys = await ask(notes('1.0.2', { skills: ['skills/tides', 'skills/sea'], personalities: ['personalities/ranger.md'], provider: LLM('https://api.tides.example/v1') },
    { 'skills/sea/SKILL.md': `---\nname: sea\ndescription: ${long}\n---\nx`, 'personalities/ranger.md': 'Calm.' }));
  assert.match(keys.ask.body, /^New in this version: Its provider now sends what you and Shiori say, your trips' details and any key you give it to https:\/\/api\.tides\.example; Skill "sea": What to do [^;]+; Personality "ranger"\. /);
  assert.equal(keys.ask.whole, true);
  // A description that ends in a stop ends the sentence: no second one.
  const skill = await ask(notes('1.0.3', { skills: ['skills/tides', 'skills/sea'] }, { 'skills/sea/SKILL.md': '---\nname: sea\ndescription: By the sea.\n---\nx' }));
  assert.equal(skill.ask.body, 'New in this version: Skill "sea": By the sea. Nothing changes until you tap Update.');
});

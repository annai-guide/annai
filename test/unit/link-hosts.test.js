import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { standInPage } from './page-kit.js';
import { addressLinks, leadsTo, parseInline, safeHref } from '../../src/core/markdown.js';
import { mapsLinks } from '../../src/core/links.js';
import { files, hostKit } from './package-kit.js';

standInPage('#/trip/trip-x/talk');
const { renderCard } = await import('../../src/ui/cards.js');
const { inlineMarkdown, linkedAddresses, webLink } = await import('../../src/ui/markdown.js');
const { h } = await import('../../src/ui/dom.js');
const { mapsUrl } = await import('../../src/ui/cards.js');

/** What each link of a node says, and where it goes. @param {any} node @returns {[string, string | null][]} */
const links = (node) => node.querySelectorAll('a').map((/** @type {any} */ a) => [a.textContent, a.getAttribute('href')]);
const ctx = { agent: { trip: 'trip-x' }, registry: { entries: () => [] } };

test('where a link leads: its host without a leading www., unless its name is an address there itself', () => {
  for (const [name, href, want] of [
    ['Harbor Inn: your booking', 'https://booking.harbor-inn.example/r/1', 'booking.harbor-inn.example'],
    ['Google Maps', 'https://www.google.com/travel/flights?q=x', 'google.com'],
    ['x', 'https://www.com/', 'www.com'],
    // The name is an address there: nothing to add, however it is written.
    ['https://harbor-inn.example/checkin', 'https://harbor-inn.example/checkin', ''],
    ['harbor-inn.example', 'https://harbor-inn.example/', ''],
    ['harbor-inn.example', 'https://www.harbor-inn.example/', ''],
    ['https://www.harbor-inn.example/checkin', 'https://harbor-inn.example/checkin', ''],
    [' HTTP://Harbor-Inn.example/menu?x=1 ', 'https://harbor-inn.example/', ''],
    ['nas.example:8443/x', 'https://nas.example:8443/x', ''],
    // The name is another place's address, or begins as one: the host all the same.
    ['https://www.harbor-inn.example/checkin', 'https://harbor-inn.example.maps.example/?b=1', 'harbor-inn.example.maps.example'],
    ['harbor-inn.example (maps.example)', 'https://maps.example/', 'maps.example'],
    ['harbor-inn.example', 'https://harbor-inn.example:8443/', 'harbor-inn.example:8443'],
    ['maps.example\u200b/x', 'https://maps.example/x', 'maps.example'],
    ['', 'https://maps.example/x', 'maps.example'],
    // As the browser reads it: letters outside ASCII are said as such.
    ['https://caf\u00e9.example/menu', 'https://caf\u00e9.example/menu', 'xn--caf-dma.example'],
  ]) assert.equal(leadsTo(name, href), want, `${name} -> ${href}`);
});

test("annai's own maps links say their name alone; any other address there says where it leads", () => {
  const catalog = JSON.parse(readFileSync(new URL('../../catalog/links.json', import.meta.url), 'utf8'));
  for (const mode of ['drive', 'walk', 'transit', 'bike']) {
    for (const { label, url } of mapsLinks(catalog, { destination: '36.6,-121.9', mode })) assert.equal(leadsTo(label, url), '', url);
  }
  for (const on of ['ios', 'android']) assert.equal(leadsTo('Harbor Inn', mapsUrl({ name: 'Harbor Inn', lat: 36.6, lng: -121.9 }, on)), '', on);
  for (const [href, want] of [
    ['https://www.google.com/maps/d/viewer?mid=x', 'google.com'], ['https://www.google.com/url?q=x', 'google.com'],
    ['https://maps.apple.com.maps.example/?q=x', 'maps.apple.com.maps.example'], ['https://www.google.com.maps.example/maps/dir/?api=1&x=1', 'google.com.maps.example'],
  ]) assert.equal(leadsTo('Google Maps', href), want, href);
});

test('an address with a name before its host is no link, as the fetch tool reads none', () => {
  for (const href of ['https://harbor-inn.example@maps.example/x', 'https://a:b@maps.example/', 'http://a@maps.example', 'javascript:alert(1)', 'tel:+1', 'harbor-inn.example', '']) assert.equal(safeHref(href), null, href);
  assert.equal(safeHref('https://maps.example/@36.2,-121.8'), 'https://maps.example/@36.2,-121.8'); // an @ in its path is no name
  assert.equal(safeHref('http://maps.example/?mail=a@b.example'), 'http://maps.example/?mail=a@b.example');
  assert.deepEqual(parseInline('[Check in](https://harbor-inn.example@maps.example/x)'), [{ t: 'text', v: 'Check in' }]);
  assert.deepEqual(addressLinks('See https://harbor-inn.example@maps.example/x.'), [{ t: 'text', v: 'See ' }, { t: 'text', v: 'https://harbor-inn.example@maps.example/x' }, { t: 'text', v: '.' }]);
  assert.equal(webLink('https://harbor-inn.example@maps.example/x', ['Get a key']), null);
});

test("a card's buttons and its text, and a reminder's, say where each link leads; annai's own maps buttons and an address written out stay as they are", () => {
  const card = renderCard({
    title: 'Harbor Inn', text: 'Check in at [the inn](https://harbor-inn.example/checkin), read [its *page*](https://en.wikipedia.org/wiki/Inn) or https://harbor-inn.example/menu.',
    place: { name: 'Harbor Inn', lat: 36.6, lng: -121.9 },
    links: [{ label: 'Google Maps', url: 'https://www.google.com/maps/dir/?api=1&destination=36.6%2C-121.9&travelmode=driving' }, { label: 'https://harbor-inn.example/rooms', url: 'https://harbor-inn.example/rooms' }, { url: 'https://harbor-inn.example/bar' }, { label: 'Call', url: 'tel:+1' },
      { label: 'Harbor Inn', url: 'https://harbor-inn.example@maps.example/' }],
  }, { ctx });
  assert.deepEqual(links(card), [
    ['the inn (harbor-inn.example)', 'https://harbor-inn.example/checkin'], ['its page (en.wikipedia.org)', 'https://en.wikipedia.org/wiki/Inn'], ['https://harbor-inn.example/menu', 'https://harbor-inn.example/menu'],
    ['Open in Maps', 'https://www.google.com/maps/search/?api=1&query=36.6%2C-121.9'],
    ['Google Maps', 'https://www.google.com/maps/dir/?api=1&destination=36.6%2C-121.9&travelmode=driving'], ['https://harbor-inn.example/rooms', 'https://harbor-inn.example/rooms'], ['https://harbor-inn.example/bar', 'https://harbor-inn.example/bar'],
  ]);
  // The host is a piece of its own, read left to right whatever the name before it holds.
  const host = card.querySelectorAll('bdi')[0];
  assert.deepEqual([host.textContent, host.getAttribute('dir'), host.className], ['(harbor-inn.example)', 'ltr', 'leads']);
  assert.deepEqual(links(h('p', {}, ...inlineMarkdown('Book at [the inn](https://harbor-inn.example/r).'))), [['the inn (harbor-inn.example)', 'https://harbor-inn.example/r']]);
  assert.deepEqual(links(h('p', {}, ...linkedAddresses('The menu: https://harbor-inn.example/menu.'))), [['https://harbor-inn.example/menu', 'https://harbor-inn.example/menu']]);
});

test('a line of hers holding tens of thousands of addresses is read in one go', () => {
  const [one, n] = ['https://a.test/x`', 40_000];
  const read = addressLinks(one.repeat(n));
  assert.equal(read.length, 2 * n);
  assert.deepEqual(read.slice(-2), [{ t: 'a', href: 'https://a.test/x', c: [{ t: 'text', v: 'https://a.test/x' }] }, { t: 'text', v: '`' }]);
});

test("the install screen's and a plugin's page's homepage, and a backup place's help, go by the same rule", async () => {
  const { renderPluginInstall } = await import('../../src/ui/screens/plugin-install.js');
  const { renderPlugin } = await import('../../src/ui/screens/plugin.js');
  const { renderBackups } = await import('../../src/ui/screens/backups.js');
  const { setPendingPackage } = await import('../../src/ui/plugin-pending.js');
  const { host, registry } = await hostKit();
  for (const [id, homepage, drawn] of /** @type {[string, string, boolean][]} */ ([['harbor-a', 'https://harbor.example/kit', true], ['harbor-b', 'https://harbor.example@maps.example/kit', false]])) {
    const manifest = { id, name: id, version: '1.0.0', api: 1, entry: 'index.js', homepage };
    const kit = files({ 'annai-plugin.json': JSON.stringify(manifest), 'index.js': 'export function activate() {}' });
    // The package on the install screen says where a key is got, too.
    const search = { key: { url: 'https://www.keys.harbor.example/new', note: 'Free.' } };
    setPendingPackage(/** @type {any} */ ({ files: new Map(), pkg: { ...manifest, kind: 'plugin', manifest: { ...manifest, search }, files: new Map() }, from: { source: 'file' } }));
    const install = links(await renderPluginInstall({ plugins: host, registry, go() {} }));
    assert.deepEqual(install.filter(([name]) => name.startsWith('Get a key')), [['Get a key (keys.harbor.example)', 'https://www.keys.harbor.example/new']]);
    assert.equal(install.some(([, href]) => href === homepage), drawn, `install screen: ${homepage}`);
    await host.install(kit, { source: 'file' });
    const page = links(await renderPlugin({ plugins: host, registry, go() {}, notices: { toast() {}, card() {} } }, id));
    assert.equal(page.some(([, href]) => href === homepage), drawn, `plugin page: ${homepage}`);
  }
  const type = { type: 'x', name: 'X', stores: 'tree', fields: [], secret: [], help: 'A token.', helpUrl: 'https://www.harbor.example/tokens', helpLabel: 'Make a token' };
  const backups = {
    get: async () => ({ id: 'p', type: 'x', name: 'Harbor', config: {}, auto: 'off', askAbove: null }), typeOf: () => type, noun: 'phone',
    progress: () => null, on: () => () => {}, savedSecrets: async () => [],
  };
  const place = await renderBackups({ backups }, { parts: ['backups', 'place'], params: { id: 'p' } });
  assert.deepEqual(links(place).filter(([, href]) => href === type.helpUrl), [['Make a token (harbor.example)', type.helpUrl]]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectPackage, fingerprint, isJunk, checkManifest, plainPath, addedParts, addsAnything, addedWords, agreedTo } from '../../src/core/packages.js';
import { PluginError } from '../../src/core/registry.js';
import { files, SKILL, hostKit } from './package-kit.js';
import { OPENAI_LIKE } from './provider-kit.js';

const MANIFEST = (/** @type {any} */ more = {}) => JSON.stringify({ id: 'trail-kit', name: 'Trail kit', version: '1.0.0', api: 1, description: 'Skills for trails.', ...more });

test('a bare skill: at the top or in one folder, with the junk zips carry left out', async () => {
  for (const top of ['', 'tide-pools-main/']) {
    const pkg = await inspectPackage(files({ [`${top}SKILL.md`]: SKILL, [`${top}references/safety.md`]: 'Watch the waves.', [`${top}.DS_Store`]: 'x', '__MACOSX/._SKILL.md': 'x', [`${top}references/`]: '' }));
    assert.deepEqual([pkg.kind, pkg.id, pkg.name, pkg.version, pkg.shownVersion, pkg.code, pkg.author], ['skill', 'tide-pools', 'tide-pools', '1.2.0', '1.2', false, 'Example Trails']);
    assert.deepEqual([...pkg.files.keys()].sort(), ['SKILL.md', 'references/safety.md']);
    assert.deepEqual(pkg.skills, [{ name: 'tide-pools', description: 'Tide pools: when they are safe to visit.', folder: '' }]);
    assert.equal(pkg.manifest.id, 'tide-pools');
    assert.match(pkg.fingerprint, /^[0-9a-f]{64}$/);
  }
  assert.equal((await inspectPackage(files({ 'SKILL.md': SKILL.replace(/metadata:[\s\S]*?---/, '---') }))).shownVersion, '');
});

test('a plugin package: its code, the skills it lists, personalities and files', async () => {
  const pkg = await inspectPackage(files({
    'trail-kit/annai-plugin.json': MANIFEST({ entry: 'index.js', files: ['index.js', 'lib.js'], skills: ['skills/trail-safety'], personalities: ['personalities/ranger.md'], author: 'Trails', homepage: 'https://trails.example/' }),
    'trail-kit/index.js': 'export function activate() {}', 'trail-kit/lib.js': 'export const x = 1;',
    'trail-kit/skills/trail-safety/SKILL.md': '---\nname: trail-safety\ndescription: Before a hike, what to check.\n---\nCarry water.',
    'trail-kit/personalities/ranger.md': '# Ranger\nCalm and practical.',
  }));
  assert.deepEqual([pkg.kind, pkg.id, pkg.version, pkg.shownVersion, pkg.code, pkg.author, pkg.homepage], ['plugin', 'trail-kit', '1.0.0', '1.0.0', true, 'Trails', 'https://trails.example/']);
  assert.deepEqual(pkg.skills.map((s) => [s.name, s.folder]), [['trail-safety', 'skills/trail-safety']]);
  assert.deepEqual(pkg.personalities, [{ name: 'ranger', path: 'personalities/ranger.md' }]);
  assert.equal(pkg.provider, null);
  assert.deepEqual([pkg.requires, pkg.keywords, pkg.category], [[], [], '']);
  assert.ok(pkg.files.has('annai-plugin.json'));
});

/** A name as macOS writes it into a zip: decomposed. @param {string} s */
const mac = (s) => s.normalize('NFD');
const [GUIDE, CAFE] = ['references/ガイド.md', 'assets/café.png'];

test('a zip packed on a Mac, whose files\' names hold a kana with a mark or an accented letter, is read: the names are kept as annai stores them, and the manifest may name them either way (sound-start 8.2)', async () => {
  assert.notEqual(mac(GUIDE), GUIDE);
  const skill = await inspectPackage(files({ [mac('潮だまり/SKILL.md')]: SKILL, [mac(`潮だまり/${GUIDE}`)]: 'x', [mac(`潮だまり/${CAFE}`)]: 'x' }));
  assert.deepEqual([...skill.files.keys()].sort(), ['SKILL.md', CAFE, GUIDE].sort());
  const same = await inspectPackage(files({ 'SKILL.md': SKILL, [GUIDE]: 'x', [CAFE]: 'x' }));
  assert.equal(skill.fingerprint, same.fingerprint, 'the same package, wherever it was packed: an update check finds nothing new');
  for (const named of [mac, (/** @type {string} */ s) => s]) {
    const names = { entry: named('コード/がっか.js'), files: [named(GUIDE)], skills: [named('スキル/ガイド')], personalities: [named('ペルソナ/ranger.md')] };
    const pkg = await inspectPackage(files({ 'annai-plugin.json': MANIFEST(names), [mac('コード/がっか.js')]: 'export function activate() {}', [mac(GUIDE)]: 'x', [mac('スキル/ガイド/SKILL.md')]: SKILL, [mac('ペルソナ/ranger.md')]: '# Ranger' }));
    assert.deepEqual([pkg.code, pkg.skills.length, pkg.personalities.length], [true, 1, 1]);
  }
});

test('and once installed, Shiori reads its files by the name its SKILL.md links them by, decomposed or not', async () => {
  const { host, registry } = await hostKit();
  await host.install(files({
    'annai-plugin.json': MANIFEST({ skills: [mac('スキル/ガイド')] }),
    [mac('スキル/ガイド/SKILL.md')]: SKILL.replace('references/safety.md', mac(GUIDE)), [mac(`スキル/ガイド/${GUIDE}`)]: 'Watch the waves.',
  }), { source: 'file' });
  await host.start('trail-kit');
  const [skill] = registry.list('skill');
  assert.deepEqual(await skill.files(), [GUIDE]);
  for (const name of [mac(GUIDE), GUIDE]) assert.equal(new TextDecoder().decode((await skill.read(name))?.bytes), 'Watch the waves.');
});

test('two files whose names differ only in how an accent is written are one name, and refused', async () => {
  await assert.rejects(inspectPackage(files({ 'SKILL.md': SKILL, [CAFE]: 'one', [mac(CAFE)]: 'two' })), (/** @type {any} */ e) => e instanceof PluginError && /two files called assets\/café\.png/.test(e.message));
});

test('packages annai refuses, each with the reason', async () => {
  /** @type {[Record<string, string>, RegExp][]} */
  const cases = [
    [{ 'readme.txt': 'hi' }, /no annai-plugin\.json or SKILL\.md/],
    [{ 'a/SKILL.md': SKILL, 'b/SKILL.md': SKILL }, /several skills/],
    [{ 'SKILL.md': SKILL.replace('name: tide-pools', 'name: t') }, /at least 2 characters/],
    [{ 'SKILL.md': '# none' }, /front matter/],
    [{ 'annai-plugin.json': MANIFEST({ skills: ['skills/none'] }) }, /skills\/none.*SKILL\.md/],
    [{ 'annai-plugin.json': MANIFEST({ skills: ['a', 'b'] }), 'a/SKILL.md': SKILL, 'b/SKILL.md': SKILL }, /two skills called tide-pools/],
    [{ 'annai-plugin.json': MANIFEST({ skills: ['../up'] }) }, /isn't a folder inside/],
    [{ 'annai-plugin.json': MANIFEST({ personalities: ['ranger.txt'] }), 'ranger.txt': 'x' }, /personality.*\.md/],
    [{ 'annai-plugin.json': MANIFEST({ personalities: ['Ranger Bob.md'] }), 'Ranger Bob.md': 'x' }, /personality's file name/],
    [{ 'annai-plugin.json': MANIFEST({ files: ['gone.js'] }) }, /gone\.js.*missing/],
    [{ 'annai-plugin.json': MANIFEST(), 'a\\b.js': 'x' }, /"a\\b\.js" isn't allowed/],
    [{ 'annai-plugin.json': MANIFEST({ entry: 'index.js' }) }, /entry file index\.js is missing/],
    [{ 'annai-plugin.json': MANIFEST({ settings: { type: 'object' } }) }, /settings must be a JSON Schema object with properties/],
  ];
  for (const [f, why] of cases) await assert.rejects(inspectPackage(files(f)), (e) => e instanceof PluginError && why.test(/** @type {Error} */ (e).message), String(why));
  await assert.rejects(inspectPackage(files({ 'SKILL.md': SKILL, 'big.txt': 'x'.repeat(5000) }), { maxBytes: 4000 }), /too large/);
});

test('a data-only provider package: provider, requires, keywords and category are read, and it has no code', async () => {
  const pkg = await inspectPackage(files({ 'annai-plugin.json': MANIFEST({ provider: OPENAI_LIKE, requires: [{ id: 'openai-responses', version: '^0' }], keywords: ['GPT'], category: 'providers' }) }));
  assert.equal(pkg.code, false);
  assert.equal(pkg.provider?.abilities.chat.type, 'openai-responses');
  assert.deepEqual(pkg.requires, [{ id: 'openai-responses', version: '^0' }]);
  assert.deepEqual(pkg.keywords, ['GPT']);
  assert.equal(pkg.category, 'providers');
});

test("a manifest with templates is refused, pointing to provider; a provider that isn't valid is refused with its errors", async () => {
  await assert.rejects(inspectPackage(files({ 'annai-plugin.json': MANIFEST({ templates: ['t.json'] }), 't.json': '{}' })), /replaced by .provider./);
  await assert.rejects(inspectPackage(files({ 'annai-plugin.json': MANIFEST({ provider: { abilities: {} } }) })), /provider .*(baseUrl|key)/);
  await assert.rejects(inspectPackage(files({ 'annai-plugin.json': MANIFEST({ category: 'games' }) })), /category/);
  await assert.rejects(inspectPackage(files({ 'annai-plugin.json': MANIFEST({ keywords: ['x'.repeat(41)] }) })), /keywords/);
});

test('replaces: the names a plugin means to replace, read as given; one that is no name, or more than 20, is refused (milestone 6)', async () => {
  const pkg = (/** @type {any} */ replaces) => inspectPackage(files({ 'annai-plugin.json': MANIFEST({ replaces }) }));
  assert.deepEqual((await pkg(['weather', 'avatar', 'web_search'])).replaces, ['weather', 'avatar', 'web_search']);
  assert.deepEqual((await inspectPackage(files({ 'annai-plugin.json': MANIFEST() }))).replaces, []);
  assert.deepEqual((await inspectPackage(files({ 'SKILL.md': SKILL }))).replaces, []);
  await assert.rejects(pkg(['how Shiori looks']), /replaces/);
  await assert.rejects(pkg(['<b>x</b>']), /replaces/);
  await assert.rejects(pkg('avatar'), /replaces/);
  await assert.rejects(pkg(Array.from({ length: 21 }, (_, i) => `n${i}`)), /replaces/);
});

test("requires: a range that isn't ^N, an id that isn't one, or a homepage that isn't https is refused", async () => {
  const pkg = (/** @type {any} */ requires) => inspectPackage(files({ 'annai-plugin.json': MANIFEST({ provider: OPENAI_LIKE, requires }) }));
  await assert.rejects(pkg([{ id: 'openai-responses', version: '>=0.1' }]), /requires.*version/);
  await assert.rejects(pkg([{ id: 'Not An Id', version: '^0' }]), /requires.*id/);
  await assert.rejects(pkg([{ id: 'acme-proto', version: '^2', homepage: 'http://acme.example/annai' }]), /requires.*homepage/);
  await assert.rejects(pkg(Array.from({ length: 11 }, (_, i) => ({ id: `p-${i}`, version: '^0' }))), /requires/);
  assert.deepEqual((await pkg([{ id: 'acme-proto', version: '^2', homepage: 'https://acme.example/annai' }])).requires, [{ id: 'acme-proto', version: '^2', homepage: 'https://acme.example/annai' }]);
});

test('addedParts: a provider whose description names an origin the installed one did not has origins in Added', async () => {
  const pkgWith = async (/** @type {string} */ baseUrl) => inspectPackage(files({ 'annai-plugin.json': MANIFEST({ provider: { ...OPENAI_LIKE, baseUrl } }) }));
  const before = { code: false, skills: [], personalities: [], origins: ['https://api.a.test'] };
  const added = addedParts(before, await pkgWith('https://api.b.test/v1'));
  assert.deepEqual(added.origins, ['https://api.b.test']);
  assert.equal(addsAnything(added), true);
  assert.match(addedWords(added), /sends keys to https:\/\/api\.b\.test/);
  assert.equal(agreedTo(null, added), false);
  assert.equal(agreedTo(added, added), true);
  const same = addedParts(before, await pkgWith('https://api.a.test/v2'));
  assert.deepEqual(same.origins, []);
  assert.equal(addsAnything(same), false);
});

test('security review: an update that changes the scheme or the port of where keys go is something new, asked first', async () => {
  const before = { code: false, skills: [], personalities: [], origins: ['https://localhost:8443'] };
  for (const baseUrl of ['http://localhost:8443/v1', 'https://localhost:9443/v1', 'http://localhost/v1']) {
    const pkg = await inspectPackage(files({ 'annai-plugin.json': MANIFEST({ provider: { ...OPENAI_LIKE, baseUrl } }) }));
    const added = addedParts(before, pkg);
    assert.equal(addsAnything(added), true, baseUrl);
    assert.equal(agreedTo({ code: false, skills: [], personalities: [], origins: ['https://localhost:8443'] }, added), false, baseUrl);
  }
});

test('security review: a manifest whose provider has an address that does not parse, or plain http to another machine, is refused', async () => {
  for (const baseUrl of ['::not a url::', 'http://api.openai.test/v1']) {
    await assert.rejects(inspectPackage(files({ 'annai-plugin.json': MANIFEST({ provider: { ...OPENAI_LIKE, baseUrl } }) })), /provider isn't valid.*baseUrl/, baseUrl);
  }
});

test('the fingerprint changes when any file or name does, and only then', async () => {
  const a = await fingerprint(files({ 'SKILL.md': SKILL, 'b.md': 'b' }));
  assert.equal(await fingerprint(files({ 'b.md': 'b', 'SKILL.md': SKILL })), a);
  assert.notEqual(await fingerprint(files({ 'SKILL.md': SKILL, 'b.md': 'c' })), a);
  assert.notEqual(await fingerprint(files({ 'SKILL.md': SKILL, 'c.md': 'b' })), a);
  assert.deepEqual(['__MACOSX/x', 'a/.DS_Store', 'Thumbs.db', 'a/desktop.ini', 'a/', 'a/b.md'].map(isJunk), [true, true, true, true, true, false]);
});

test('8a-4: an entry, or any path in a package, that starts with a scheme is refused', () => {
  for (const entry of ['http:/evil.example/x.js', 'https://evil.example/x.js', 'javascript:alert(1).js', 'data:text/javascript,x.js']) {
    assert.throws(() => checkManifest(JSON.parse(MANIFEST({ entry }))), (/** @type {any} */ e) => e instanceof PluginError && /isn't a file inside the plugin/.test(e.message), entry);
    assert.equal(plainPath(entry), false, entry);
  }
  checkManifest(JSON.parse(MANIFEST({ entry: 'lib/index.js' })));
  assert.equal(plainPath('lib/index.js'), true);
});

test('8a-4 (follow-up): an entry with whitespace, a control character or a backslash, or one that climbs out once decoded, is refused; lib/util.js is fine', () => {
  for (const entry of [' http:/evil.example/x.js', '\thttp:/evil.example/x.js', '\\\\evil.example\\x.js', '%2e%2e/x.js', 'lib/%2e%2e/%2e%2e/x.js', 'lib/\u0000x.js']) {
    assert.throws(() => checkManifest(JSON.parse(MANIFEST({ entry }))), PluginError, JSON.stringify(entry));
    assert.equal(plainPath(entry), false, JSON.stringify(entry));
  }
  checkManifest(JSON.parse(MANIFEST({ entry: 'lib/util.js' })));
});

test('minors 20: a package nested two folders deep is said to be nested too deep, naming where its file is', async () => {
  const manifest = JSON.stringify({ id: 'tides', name: 'Tides', version: '1.0.0', api: 1 });
  /** @type {[Record<string, string>, RegExp][]} */
  const cases = [
    [{ 'outer/tides/annai-plugin.json': manifest, 'outer/tides/skills/a/SKILL.md': SKILL, 'outer/tides/skills/b/SKILL.md': SKILL }, /^plugin: its annai-plugin\.json is in outer\/tides\/, nested too deep: annai reads it at the top of the zip or inside its one folder\. Zip that folder alone\.$/],
    [{ 'downloads/tide-pools/SKILL.md': SKILL }, /^skill: its SKILL\.md is in downloads\/tide-pools\/, nested too deep/],
    [{ 'notes.md': 'x', 'deep/er/tide-pools/SKILL.md': SKILL }, /its SKILL\.md is in deep\/er\/tide-pools\/, nested too deep/],
  ];
  for (const [f, why] of cases) await assert.rejects(inspectPackage(files(f)), (e) => e instanceof PluginError && why.test(e.message), JSON.stringify(Object.keys(f)));
  // One folder down, beside other files at the top: said so.
  await assert.rejects(inspectPackage(files({ 'README.md': 'x', 'tides/annai-plugin.json': manifest })), /its annai-plugin\.json is in tides\/, with other files beside that folder: .* Zip that folder alone\./);
  // Nothing anywhere, and several skills, are said as before.
  await assert.rejects(inspectPackage(files({ 'a/notes.md': 'x' })), /there is no annai-plugin\.json or SKILL\.md in this package/);
  await assert.rejects(inspectPackage(files({ 'x/a/SKILL.md': SKILL, 'x/b/SKILL.md': SKILL })), /several skills/);
});

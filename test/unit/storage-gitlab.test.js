import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activate } from '../../plugins-official/storage-gitlab/index.js';
import { TargetError, backupFileName, parseBackupFileName, readAnswer } from '../../src/core/storage-types.js';
import { startGitLab, fine, PROJECT, TOKEN } from '../fakes/gitlab.js';
import { browserFetch } from '../fakes/browser-fetch.js';
import { pluginWords } from './l10n-kit.js';
import { differences, journey, phone } from './gitlab-kit.js';

/** As a web page on annai's own site asks: a preflight first, and only answers a page may read. */
const page = browserFetch('https://annai.guide');

/** The GitLab type as annai's core sees it; sent: every request it made. @param {(url: string, init: any) => Promise<Response>} [get] */
function labType(get = page) {
  /** @type {{ url: string, init: any }[]} */
  const sent = [];
  /** @type {any} */
  let type = null;
  activate({
    l10n: pluginWords(),
    helpers: { TargetError, readAnswer, backupFiles: { name: backupFileName, parse: parseBackupFileName } },
    net: { fetch: (/** @type {string} */ url, /** @type {any} */ init) => { sent.push({ url, init }); return get(url, init); } },
    storage: { register: (/** @type {any} */ t) => { type = t; return () => {}; } },
  });
  return { type, sent };
}

/** @param {{ origin: string }} lab @param {{ project?: string, token?: string }} [o] */
const ctx = (lab, { project = `${lab.origin}/${PROJECT}`, token = TOKEN } = {}) => ({ config: { project }, secret: { token }, device: { id: 'phone0000a', label: 'iPhone' }, app: 'test' });
const opts = { base: null, maxUpload: Infinity, onProgress: () => {} };
/** @param {string} kind @param {RegExp} re */
const refused = (kind, re) => (/** @type {any} */ e) => {
  assert.ok(e instanceof TargetError, String(e));
  assert.equal(/** @type {any} */ (e).kind, kind, e.message);
  assert.match(e.message, re);
  return true;
};
/** @param {number} at @param {string} [device] */
const named = (at, device = 'phone0000a', label = 'iPhone') => backupFileName({ at, label, device, encrypted: false });
/** @param {string} name @param {string} [text] */
const archive = (name, text = `bytes of ${name}`) => ({ blob: new Blob([text]), name, manifest: {} });
/** A stand-in for one test, stopped at its end. @param {Parameters<typeof startGitLab>[0]} o @param {(lab: Awaited<ReturnType<typeof startGitLab>>) => Promise<void>} fn */
async function withLab(o, fn) {
  const lab = await startGitLab(o);
  try {
    await fn(lab);
  } finally {
    await lab.stop();
  }
}

test('a private GitLab project takes backups as files, lists them newest first beside packages of others, gives them back and deletes them (spec §12.4)', () => withLab({}, async (lab) => {
  const { type, sent } = labType();
  assert.deepEqual([type.type, type.name, type.stores, type.fields.map((/** @type {any} */ f) => f.key), type.secret.map((/** @type {any} */ f) => f.key)], ['gitlab', 'GitLab', 'file', ['project'], ['token']]);
  assert.equal(type.where(ctx(lab).config), `${new URL(lab.origin).host}/${PROJECT}`);
  assert.deepEqual(await type.list(ctx(lab)), []);
  const first = named(Date.UTC(2026, 9, 16, 10));
  const second = named(Date.UTC(2026, 9, 16, 11), 'droid0000b', 'Android phone');
  // The newer one goes up first: a phone's own clock says which is newer, not GitLab's.
  for (const name of [second, first]) assert.deepEqual(await type.put(ctx(lab), archive(name), opts), { id: name, at: parseBackupFileName(name)?.at, uploaded: `bytes of ${name}`.length, files: 1 });
  // Packages that are none of annai's: one its name filter finds too, and one under annai's name that is no backup.
  for (const [name, version] of [['annai-backup-notes', first], ['annai-backup', '1.0.0']]) {
    await page(`${lab.origin}/api/v4/projects/${encodeURIComponent(PROJECT)}/packages/generic/${name}/${version}/x.zip`, { method: 'PUT', headers: { 'private-token': TOKEN }, body: 'theirs' });
  }
  const listed = await type.list(ctx(lab));
  assert.deepEqual(listed.map((/** @type {any} */ b) => [b.id, b.label, b.device]), [[second, 'Android phone', 'droid0000b'], [first, 'iPhone', 'phone0000a']]);
  assert.equal(await (await type.get(ctx(lab), first, opts)).text(), `bytes of ${first}`);
  await type.delete(ctx(lab), first);
  await type.delete(ctx(lab), first); // already gone: no error
  assert.deepEqual((await type.list(ctx(lab))).map((/** @type {any} */ b) => b.id), [second]);
  assert.deepEqual([...lab.packages().keys()], [`annai-backup ${second}`, `annai-backup-notes ${first}`, 'annai-backup 1.0.0']);
  for (const s of sent) {
    assert.equal(s.init.headers['private-token'], TOKEN);
    assert.equal(s.init.redirect, 'manual');
    assert.equal(s.init.headers['content-type'], s.init.method === 'PUT' ? 'application/octet-stream' : undefined);
    assert.equal(s.url.includes(TOKEN), false);
  }
}));

test('a project full of other packages: the newest backup is listed, and an old one no page shows is still deleted', () => withLab({}, async (lab) => {
  const { type } = labType();
  const others = async (/** @type {number} */ from, /** @type {number} */ to) => {
    for (let i = from; i < to; i++) await fetch(`${lab.origin}/api/v4/projects/${encodeURIComponent(PROJECT)}/packages/generic/annai-backup-notes/${i}/x`, { method: 'PUT', headers: { 'private-token': TOKEN }, body: 'x' });
  };
  await type.put(ctx(lab), archive(named(1)), opts);
  await others(0, 25);
  assert.deepEqual((await type.list(ctx(lab))).map((/** @type {any} */ b) => b.id), [named(1)], 'past the 20 GitLab gives unasked');
  await others(25, 105);
  await type.put(ctx(lab), archive(named(2)), opts);
  assert.deepEqual((await type.list(ctx(lab))).map((/** @type {any} */ b) => b.id), [named(2)]);
  await type.delete(ctx(lab), named(1));
  assert.equal(lab.packages().has(`annai-backup ${named(1)}`), false);
}));

test("the project's address is understood as people paste it, and anything else is a setup problem in plain words", async () => {
  /** @type {string[]} */
  const asked = [];
  const { type } = labType(async (url) => { asked.push(url); return new Response('[]', { headers: { 'content-type': 'application/json' } }); });
  /** @type {[string, string, string][]} */
  const good = [
    ['https://gitlab.com/you/annai-backup', 'https://gitlab.com/api/v4/projects/you%2Fannai-backup', 'gitlab.com/you/annai-backup'],
    [' https://gitlab.com/you/annai-backup/ ', 'https://gitlab.com/api/v4/projects/you%2Fannai-backup', 'gitlab.com/you/annai-backup'],
    ['https://gitlab.com/you/annai-backup.git', 'https://gitlab.com/api/v4/projects/you%2Fannai-backup', 'gitlab.com/you/annai-backup'],
    ['https://gitlab.com/you/annai-backup/-/packages?orderBy=created_at#top', 'https://gitlab.com/api/v4/projects/you%2Fannai-backup', 'gitlab.com/you/annai-backup'],
    ['gitlab.com/you/annai-backup', 'https://gitlab.com/api/v4/projects/you%2Fannai-backup', 'gitlab.com/you/annai-backup'],
    ['https://git.example.com:8443/family/trips/annai.backup', 'https://git.example.com:8443/api/v4/projects/family%2Ftrips%2Fannai.backup', 'git.example.com:8443/family/trips/annai.backup'],
  ];
  for (const [project, api, where] of good) {
    asked.length = 0;
    await type.list(ctx({ origin: '' }, { project }));
    assert.deepEqual(asked.map((u) => u.split('/packages')[0]), [api], project);
    assert.equal(type.where({ project }), where);
  }
  asked.length = 0;
  for (const project of ['', 'https://', 'https://gitlab.com/', 'https://gitlab.com/you', 'you/annai-backup', 'http://gitlab.com/you/annai-backup', 'git@gitlab.com:you/annai-backup.git', 'ssh://git@gitlab.com/you/annai-backup.git', 'https://gitlab.com/you/annai backup', 'https://git lab.com/you/annai-backup', 'https://ex\u0000ample.com/a/b', 'https://[::1/a/b']) {
    const c = ctx({ origin: '' }, { project });
    for (const step of [() => type.check(c), () => type.list(c), () => type.put(c, archive(named(1)), opts), () => type.get(c, 'x', opts), () => type.delete(c, 'x')]) await assert.rejects(step(), refused('setup', /^Paste the project's address as your browser shows it/), project);
  }
  for (const token of ['', '  ', 'glpat-“quoted”', 'glpat-one two']) await assert.rejects(type.list(ctx({ origin: 'https://gitlab.com' }, { token })), refused('setup', /^Paste the access token, then save/));
  assert.deepEqual(asked, [], 'nothing was asked of anyone');
  assert.equal(type.where({ project: '' }), 'GitLab');
});

test('Save and test goes the whole way with a few bytes and leaves nothing, so a right the token lacks is told there, by its name', async () => {
  const asks = ['Project: Read', 'Package: Create', 'Package: Read', 'Package: Delete'];
  const tokens = { [TOKEN]: fine(), ...Object.fromEntries(asks.map((r) => [`glpat-without-${r.replace(': ', '-')}`, fine([r])])), 'glpat-old-api': { scope: /** @type {const} */ ('api') }, 'glpat-old-read': { scope: /** @type {const} */ ('read_api') },
    'glpat-member': { scope: /** @type {const} */ ('api'), role: /** @type {const} */ ('developer') }, 'glpat-elsewhere': fine([], ['me/other']) };
  await withLab({ tokens }, async (lab) => {
    const { type } = labType();
    assert.equal((await type.check(ctx(lab))).note, `Works: annai can keep its backups in ${PROJECT}, a private project.`);
    assert.deepEqual(lab.log.filter((r) => r.method !== 'OPTIONS').map((r) => r.method), ['GET', 'PUT', 'GET', 'GET', 'DELETE']);
    assert.equal((await type.check(ctx(lab, { token: 'glpat-old-api' }))).note, `Works: annai can keep its backups in ${PROJECT}, a private project.`, "an older server's token");
    assert.equal(lab.packages().size, 0);
    for (const r of asks) await assert.rejects(type.check(ctx(lab, { token: `glpat-without-${r.replace(': ', '-')}` })), refused('refused', new RegExp(`didn't allow this in ${PROJECT} \\(HTTP 403: Access denied: [^)]*\\[${r}\\]\\.\\)\\. The access token must be for this project, with Project: Read and Package: Create, Read and Delete\\.`)));
    await assert.rejects(type.check(ctx(lab, { token: 'glpat-old-read' })), refused('refused', /requires higher privileges/));
    await assert.rejects(type.check(ctx(lab, { token: 'glpat-member' })), refused('refused', /\(HTTP 403: 403 Forbidden\)\. .* A project access token needs the Maintainer role\.$/), 'a member who may not delete');
    await assert.rejects(type.check(ctx(lab, { token: 'glpat-elsewhere' })), refused('refused', /must be for this project/));
    assert.deepEqual(await type.list(ctx(lab)), [], 'what a test could not delete is no backup');
  });
});

test('a project others can read is refused at the test and before every backup, however it opened, and nothing goes up', () => withLab({}, async (lab) => {
  const { type } = labType();
  await type.put(ctx(lab), archive(named(1)), opts);
  /** @type {[Partial<ReturnType<typeof lab.project>>, RegExp][]} */
  const opened = [
    [{ visibility: 'public' }, /me\/annai-backup isn't private, .* Make it private on GitLab \(the project's Settings → General/],
    [{ visibility: 'internal' }, /isn't private/],
    [{ registry: 'public' }, /^Anyone can download packages from me\/annai-backup, though the project is private, .* turn off "Allow anyone to pull from package registry"/],
    [{ registry: 'disabled' }, /^The package registry of me\/annai-backup is off, .* Turn it on in GitLab/],
  ];
  for (const [change, words] of opened) {
    Object.assign(lab.project(), { visibility: 'private', registry: 'enabled' }, change);
    lab.log.length = 0;
    await assert.rejects(type.check(ctx(lab)), refused('refused', words));
    await assert.rejects(type.put(ctx(lab), archive(named(2)), opts), refused('refused', words));
    assert.deepEqual(lab.log.filter((r) => r.method === 'PUT'), [], 'nothing was sent');
  }
  Object.assign(lab.project(), { registry: 'private' });
  await type.put(ctx(lab), archive(named(3)), opts);
}));

test('a package registry switched off is told as that through annai, which lists before it puts, not as a fault of the token', () => withLab({}, async (lab) => {
  const p = await phone(page);
  const id = await p.backups.add('gitlab');
  await p.backups.update(id, { config: { project: `${lab.origin}/${PROJECT}` }, secret: { token: TOKEN } });
  await p.backups.check(id);
  lab.project().registry = 'disabled';
  const words = /^The package registry of me\/annai-backup is off, /;
  await assert.rejects(p.backups.backUp(id), refused('refused', words)); // Back up now, and the automatic one
  await assert.rejects(p.backups.remote(id), refused('refused', words)); // "Show the backups here"
}));

test('the token goes to the address given and nowhere else: a renamed project and a server with its files in another store are told in words', async () => {
  await withLab({ projects: { 'me/new-name': { was: [PROJECT] } }, tokens: { [TOKEN]: { scope: 'api' } } }, async (lab) => {
    const { type } = labType();
    for (const step of [() => type.check(ctx(lab)), () => type.list(ctx(lab)), () => type.put(ctx(lab), archive(named(1)), opts)]) await assert.rejects(step(), refused('setup', /sent annai on to another address.*If the project was renamed or moved, paste its new address\.$/));
    assert.match((await type.check(ctx(lab, { project: `${lab.origin}/me/new-name` }))).note, /me\/new-name/);
  });
  await withLab({ elsewhere: true }, async (lab) => {
    const { type } = labType();
    const words = /keeps its files in another store, .* turn on proxy_download for packages\. A backup already there can be downloaded on GitLab, under the project's Deploy → Package registry, and imported here as a file\.$/;
    await assert.rejects(type.check(ctx(lab)), refused('setup', words));
    assert.equal(lab.packages().size, 0, 'the test file is gone again');
    await type.put(ctx(lab), archive(named(1)), opts);
    await assert.rejects(type.get(ctx(lab), named(1), opts), refused('setup', words));
    assert.deepEqual(lab.stored, [], 'the store was never asked');
  });
  await withLab({ elsewhere: 'or proxy' }, async (lab) => {
    assert.match((await labType().type.check(ctx(lab))).note, /^Works/, 'where its owner lets a client choose, GitLab sends the file itself');
  });
  await withLab({ elsewhere: true }, async (lab) => {
    lab.answerNext({ method: 'DELETE', status: 500, body: '{"message":"500 Internal Server Error"}' });
    await assert.rejects(labType().type.check(ctx(lab)), refused('setup', /keeps its files in another store/), 'the test file that could not be cleared away hides nothing');
  });
  // As a browser shows a redirect that isn't followed: no status, no address.
  const opaque = /** @type {any} */ ({ type: 'opaqueredirect', status: 0, ok: false, headers: new Headers(), body: null });
  const { type } = labType(async () => opaque);
  await assert.rejects(type.check(ctx({ origin: 'https://gitlab.com' })), refused('setup', /sent annai on to another address/));
  await assert.rejects(type.get(ctx({ origin: 'https://gitlab.com' }), named(1), opts), refused('setup', /keeps its files in another store/));
});

test('what GitLab refuses comes back in plain words, with what to do', async () => {
  const tokens = { [TOKEN]: fine(), 'glpat-expired': { expired: true }, 'glpat-revoked': { revoked: true }, 'glpat-api': { scope: /** @type {const} */ ('api') } };
  await withLab({ tokens }, async (lab) => {
    const { type } = labType();
    for (const token of ['glpat-wrong', 'glpat-expired', 'glpat-revoked']) await assert.rejects(type.list(ctx(lab, { token })), refused('auth', /didn't accept the access token\. It may have expired: make a new one, paste it here, and save\.$/));
    await assert.rejects(type.check(ctx(lab, { token: 'glpat-api', project: `${lab.origin}/me/nowhere` })), refused('missing', /can't find the project me\/nowhere on 127\.0\.0\.1:\d+\. Check its address, that the access token is for this project, and that the server has packages turned on\.$/));
    await assert.rejects(type.get(ctx(lab), named(1), opts), refused('missing', /^That backup is no longer in me\/annai-backup\.$/));
    /** @type {[any, string, RegExp][]} */
    const cases = [
      [{ status: 429, body: 'Retry later', type: 'text/plain' }, 'other', /is busy or has a problem \(HTTP 429\)\. annai tries again later\.$/],
      [{ status: 502, body: '<html>GitLab is not responding</html>', type: 'text/html' }, 'other', /is busy or has a problem \(HTTP 502\)/],
      [{ status: 400, body: '{"message":"400 Bad request - File is too large"}' }, 'other', /refused this \(HTTP 400: 400 Bad request - File is too large\)\. annai tries again later\.$/],
      [{ status: 400, body: '{"message":{"base":["odd"]}}' }, 'other', /refused this \(HTTP 400\)/],
      [{ status: 418, body: '' }, 'other', /refused this \(HTTP 418\)/],
      [{ status: 403, body: '{"error":"some_code"}' }, 'refused', /\(HTTP 403: some_code\)/],
      // A key in the words is never cut: annai blanks it whole, or not at all.
      [{ status: 400, body: JSON.stringify({ message: `${'word '.repeat(39)}${'k'.repeat(30)} and more` }) }, 'other', /k{30}\)\. annai tries again later\.$/],
      [{ status: 400, body: JSON.stringify({ message: `${'word '.repeat(39)}${'k'.repeat(30)}` }) }, 'other', /k{30}\)\. annai/],
    ];
    for (const [answer, kind, words] of cases) {
      lab.answerNext({ method: 'GET', ...answer });
      await assert.rejects(type.list(ctx(lab)), refused(kind, words));
    }
    lab.answerNext({ method: 'GET', status: 500, body: '{"message":"500 Internal Server Error"}' });
    await assert.rejects(type.get(ctx(lab), named(1), opts), refused('other', /HTTP 500/));
    // An upload too large: said by a server that lets a page read it, or only seen as no answer.
    const words = /The upload to 127\.0\.0\.1:\d+ \(\d+ bytes\) didn't go through\. .* takes no uploads this large: its limit must go up \(for nginx, client_max_body_size\)\.$/;
    lab.answerNext({ method: 'PUT', status: 413, body: '<html></html>', type: 'text/html' });
    await assert.rejects(type.put(ctx(lab), archive(named(1)), opts), refused('refused', words));
    lab.answerNext({ method: 'PUT', status: 413, body: '<html></html>', type: 'text/html', readable: false });
    await assert.rejects(type.put(ctx(lab), archive(named(1)), opts), refused('other', words));
  });
  await withLab({ maxBody: 100 }, async (lab) => {
    const { type } = labType();
    await type.check(ctx(lab)); // a few bytes pass
    await assert.rejects(type.put(ctx(lab), archive(named(1), 'x'.repeat(101)), opts), refused('other', /client_max_body_size/));
  });
  await assert.rejects(labType().type.check(ctx({ origin: 'http://127.0.0.1:9' })), refused('other', /^annai couldn't reach 127\.0\.0\.1:9\. .* open 127\.0\.0\.1:9 in its browser: it must open with no warning, and with no sign-in page but GitLab's own\.$/));
});

test("the upload's size is named for a backup only: Save and test's few bytes that get no answer, or a 413, are not told as too large", () => withLab({}, async (lab) => {
  const { type } = labType();
  /** @type {[{ status: number, body: string, type?: string, readable?: boolean }, RegExp][]} */
  const cases = [
    [{ status: 405, body: '', readable: false }, /^annai couldn't reach 127\.0\.0\.1:\d+\./], // a proxy that lets no upload through
    [{ status: 413, body: '<html></html>', type: 'text/html' }, /refused this \(HTTP 413\)/],
  ];
  for (const [answer, words] of cases) {
    lab.answerNext({ method: 'PUT', ...answer });
    await assert.rejects(type.check(ctx(lab)), refused('other', words));
  }
}));

test("an answer that isn't GitLab's, a sign-in page or a broken one, is told in words, never a crash in the plugin (spec §5.5)", () => withLab({}, async (lab) => {
  const { type } = labType();
  const signIn = { status: 200, body: '<!DOCTYPE html><title>Sign in</title>', type: 'text/html' };
  for (const body of [signIn.body, '[]', 'null', '"x"', '{"visibility":5}', '']) {
    lab.answerNext({ method: 'GET', ...signIn, body });
    await assert.rejects(type.check(ctx(lab)), refused('setup', /didn't answer as GitLab does\. Check the project's address\. If that server has a sign-in page of its own in front, annai can't get past it\.$/), body);
  }
  for (const body of [signIn.body, '{}', 'null']) {
    lab.answerNext({ method: 'GET', ...signIn, body });
    await assert.rejects(type.list(ctx(lab)), refused('setup', /didn't answer as GitLab does/), body);
  }
  lab.answerNext({ method: 'GET', status: 200, body: JSON.stringify([null, 5, {}, { name: 'annai-backup' }, { name: 'annai-backup', version: 7 }, { name: 'annai-backup', version: named(5), id: 1 }]) });
  assert.deepEqual((await type.list(ctx(lab))).map((/** @type {any} */ b) => b.id), [named(5)]);
  lab.answerNext({ method: 'GET', status: 200, body: `["${'x'.repeat(9 * 1024 * 1024)}"]` });
  await assert.rejects(type.list(ctx(lab)), refused('other', /larger than annai reads/));
  // An older server gives every package, whatever version was asked for: only the one meant goes.
  for (const at of [1, 2]) await type.put(ctx(lab), archive(named(at)), opts);
  const all = [{ id: 2, name: 'annai-backup', version: named(2) }, { id: 1, name: 'annai-backup', version: named(1) }];
  lab.answerNext({ method: 'GET', status: 200, body: JSON.stringify(all) });
  await type.delete(ctx(lab), named(1));
  assert.deepEqual([...lab.packages().keys()], [`annai-backup ${named(2)}`]);
  // A package's id is a number, never a way to another address of the API.
  lab.log.length = 0;
  lab.answerNext({ method: 'GET', status: 200, body: JSON.stringify([{ id: '2/../..', name: 'annai-backup', version: named(2) }]) });
  await type.delete(ctx(lab), named(2));
  assert.deepEqual(lab.log.filter((r) => r.method === 'DELETE').map((r) => r.path), [`/api/v4/projects/${encodeURIComponent(PROJECT)}/packages/NaN`]);
  // Such a page in the place of an upload's answer, or of the file: neither is a backup.
  lab.answerNext({ method: 'PUT', ...signIn });
  await assert.rejects(type.put(ctx(lab), archive(named(4)), opts), refused('other', /refused this \(HTTP 200\)/));
  const swapped = labType(async (url, init) => (url.includes('download_mode') ? new Response(signIn.body) : page(url, init)));
  await assert.rejects(swapped.type.check(ctx(lab)), refused('setup', /didn't answer as GitLab does/));
  assert.deepEqual([...lab.packages().keys()], [`annai-backup ${named(2)}`]);
}));

test('a backup cut off halfway leaves nothing listed, one whose answer was lost is there whole, and a stop is a stop', () => withLab({}, async (lab) => {
  const { type } = labType();
  lab.dropNext('PUT', 'halfway');
  await assert.rejects(type.put(ctx(lab), archive(named(1), 'x'.repeat(500_000)), opts), refused('other', /didn't go through\. annai tries again later/));
  assert.deepEqual(await type.list(ctx(lab)), []);
  lab.dropNext('PUT', 'after');
  await assert.rejects(type.put(ctx(lab), archive(named(2)), opts), refused('other', /didn't go through/));
  assert.deepEqual((await type.list(ctx(lab))).map((/** @type {any} */ b) => b.id), [named(2)]);
  assert.equal(await (await type.get(ctx(lab), named(2), opts)).text(), `bytes of ${named(2)}`);
  const stop = new AbortController();
  const put = type.put(ctx(lab), archive(named(3)), { ...opts, onProgress: () => stop.abort(), signal: stop.signal });
  await assert.rejects(put, (/** @type {any} */ e) => e?.name === 'AbortError');
  await assert.rejects(type.get(ctx(lab), named(2), { ...opts, signal: stop.signal }), (/** @type {any} */ e) => e?.name === 'AbortError');
}));

test('Stop reaches the request under way: the upload, the project check before it and the download carry it', () => withLab({}, async (lab) => {
  const { type, sent } = labType();
  const stop = new AbortController();
  await type.put(ctx(lab), archive(named(1)), { ...opts, signal: stop.signal });
  await type.get(ctx(lab), named(1), { ...opts, signal: stop.signal });
  assert.deepEqual(sent.map((s) => [s.init.method, s.init.signal === stop.signal]), [['GET', true], ['PUT', true], ['GET', true]]);
}));

test('GitLab through annai: encrypted backups kept and pruned, a wiped phone restores one, every request traced, the token nowhere annai keeps or sends', () => withLab({}, async (lab) => {
  const j = await journey({ project: `${lab.origin}/${PROJECT}`, token: TOKEN, fetch: page });
  assert.equal(j.note, `Works: annai can keep its backups in ${PROJECT}, a private project.`);
  assert.notEqual(j.first, j.second);
  assert.match(j.second, /^annai-backup-\d{8}T\d{9}Z-iphone-[0-9a-z]+\.annai$/);
  assert.deepEqual(j.listed, [j.second], 'the older one is deleted');
  assert.equal(j.newer, j.second);
  assert.equal(j.restored, 'Bixby Bridge, 1932');
  const [bytes] = [...lab.packages().values()];
  assert.equal(bytes.subarray(0, 10).toString(), 'ANNAI-ENC2');
  let requests = 0;
  for (const { store, registry, logged } of [j.one, j.two]) {
    const events = await store.tx(['scopes', 'events'], 'readonly', async (t) => (await Promise.all((await t.listScopes()).map((s) => t.listEvents(s.id)))).flat());
    const traced = events.filter((e) => e.type === 'net.request');
    requests += traced.length;
    assert.ok(traced.every((e) => e.data.tool === 'plugin:storage-gitlab'));
    assert.equal(JSON.stringify(events).includes(TOKEN), false);
    assert.deepEqual(logged, []);
    assert.equal(registry.isDisabled('storage-gitlab'), false);
  }
  assert.equal(requests, lab.log.filter((r) => r.method !== 'OPTIONS').length);
  assert.equal(lab.log.some((r) => r.path.includes(TOKEN)), false);
  // The project is opened up later: the next backup stops, asks for the traveller, and sends nothing.
  lab.project().visibility = 'public';
  await assert.rejects(j.one.backups.backUp(j.place), refused('refused', /isn't private/));
  assert.equal(/** @type {any} */ ((await j.one.backups.get(j.place))?.hold)?.needsYou, true);
  assert.equal(lab.packages().size, 1);
}));

test("two phones on one project: each keeps its own backups, and the other's newer one is asked about first", () => withLab({}, async (lab) => {
  const phones = await Promise.all(['iPhone', 'Android phone'].map(async (label) => {
    const p = await phone(page, label);
    const id = await p.backups.add('gitlab');
    await p.backups.update(id, { config: { project: `${lab.origin}/${PROJECT}` }, secret: { token: TOKEN }, keep: 1 });
    await p.backups.check(id);
    return { ...p, id };
  }));
  const [a, b] = phones;
  await a.backups.backUp(a.id);
  await assert.rejects(b.backups.backUp(b.id), refused('newer', /newer backup at GitLab/));
  await b.backups.backUp(b.id, { over: true });
  await assert.rejects(a.backups.backUp(a.id), refused('newer', /newer backup at GitLab/));
  await a.backups.backUp(a.id, { over: true });
  assert.deepEqual((await a.backups.remote(a.id)).map((x) => x.label), ['iPhone', 'Android phone'], "one each: a phone deletes only its own older ones");
}));

test('the stand-in answers what annai relies on, asked as a real GitLab is (test/live/gitlab-live.test.js)', async () => {
  const projects = { [PROJECT]: {}, 'me/public': { visibility: 'public' }, 'me/internal': { visibility: 'internal' }, 'me/open': { registry: 'public' }, 'me/off': { registry: 'disabled' }, 'me/renamed': { was: ['me/was'] } };
  const tokens = {
    all: fine(), api: { scope: /** @type {const} */ ('api') }, readApi: { scope: /** @type {const} */ ('read_api') }, expired: { expired: true }, revoked: { revoked: true }, other: fine([], ['me/open']),
    noProject: fine(['Project: Read']), noCreate: fine(['Package: Create']), noRead: fine(['Package: Read']), noDelete: fine(['Package: Delete']), member: { scope: /** @type {const} */ ('api'), role: /** @type {const} */ ('developer') },
  };
  await withLab({ projects, tokens }, async (lab) => {
    assert.deepEqual(await differences({
      origin: lab.origin, fetch: page, projects: { main: PROJECT, public: 'me/public', internal: 'me/internal', open: 'me/open', off: 'me/off', was: 'me/was' },
      tokens: /** @type {any} */ (Object.fromEntries(Object.keys(tokens).map((k) => [k, k]))),
    }), []);
  });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readlinkSync } from 'node:fs';
import { access, cp, mkdir, mkdtemp, readdir, readFile, readlink, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { headersFor, parseHeaders } from '../../scripts/headers.mjs';

// scripts/release.sh, run on a repository and a deploy folder of the test's own, with stand-ins for systemctl, sync, sleep, npm and
// wrangler that only write down their call, and one for annai.guide that serves what was uploaded last. Never the real ones: the
// script's lines for its two folders, the relay's state folder and the site are replaced, and the test stops if any path of the machine
// it is deployed on, or the real site's address, is left.

const RELEASE = await readFile(new URL('../../scripts/release.sh', import.meta.url), 'utf8');
const TOKEN = 'the-token-in-the-file';
const OURS = ['wrangler.toml', '_redirects', '.assetsignore'];
/** The check a release ends with, and what it is made of: the real ones, in the checkout. */
const CHECK = ['check-site.mjs', 'build-release.mjs', 'headers.mjs'];

/** A stand-in's script: it writes its name and arguments, and what else it is told to, to the log. @param {string} name @param {string} [more] */
const standIn = (name, more = '') => `#!/bin/sh\necho "${name} $*" >> "$LOG"\n${more}`;
/** systemctl's: told a signal, it sends it to the release as the release stops the relay. */
const SYSTEMCTL = standIn('systemctl', '[ "$1" != stop ] || [ -z "$SIGNAL_AT_STOP" ] || kill -"$SIGNAL_AT_STOP" "$PPID"\n');
/**
 * Wrangler's: where "current" points as it runs, whether its environment holds the token and turns its log file off; it fails when told
 * to, and else what it uploads is what annai.guide's stand-in has. A token with a space or a line break in it comes back in its error, as
 * from wrangler 4.176.0 ('Headers.set: "Bearer …" is an invalid header value').
 */
const WRANGLER = standIn('wrangler', `echo "while current is $(readlink "$R/current")" >> "$LOG"
case $CLOUDFLARE_API_TOKEN in *[[:space:]]*) echo "Headers.set: \\"Bearer $CLOUDFLARE_API_TOKEN\\" is an invalid header value." >&2; exit 1 ;; esac
[ "$CLOUDFLARE_API_TOKEN" = "$WANTED" ] && echo "with the token" >> "$LOG"
[ "$WRANGLER_WRITE_LOGS" = false ] && echo "no log file" >> "$LOG"
read -r asked && echo "stdin is open" >> "$LOG"
[ -z "$WRANGLER_EXIT" ] || exit "$WRANGLER_EXIT"
ln -sfn "$(dirname "$3")" "$DIR/uploaded"
`);

/**
 * annai.guide's stand-in: what was uploaded last, with its headers, every answer naming Cloudflare. A test can have it name another
 * server by the path (null: none), or serve an older worker until the release has waited `late` times.
 * @param {import('node:test').TestContext} t @param {string} dir
 */
async function standInSite(t, dir) {
  const site = {
    address: '', asked: 0, late: 0, by: /** @type {(path: string) => string | null} */ (() => 'cloudflare'),
    async close() { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); },
  };
  const server = http.createServer(async (req, res) => {
    site.asked++;
    const path = decodeURIComponent(req.url ?? '/');
    const read = (/** @type {string} */ name) => readFile(join(dir, 'uploaded', name), 'utf8');
    for (const [k, v] of headersFor(parseHeaders(await read('_headers')), path)) res.setHeader(k, v);
    const by = site.by(path);
    if (by !== null) res.setHeader('Server', by);
    if (req.method === 'POST') { res.writeHead(303, { Location: '/#/import' }).end(); return; }
    const waits = (await readFile(join(dir, 'log'), 'utf8')).match(/^sleep /gm)?.length ?? 0;
    res.end(path === '/sw.js' && waits < site.late ? '// the worker before' : await read(path === '/' ? 'index.html' : path));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(() => { server.closeAllConnections(); server.close(); });
  site.address = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  return site;
}

/**
 * The check of a release from before its last line named who answered: it says the site serves it, whoever answered.
 */
const MUTE_CHECK = "console.log(`${process.argv[2]} serves this release: 5 files, their bytes and headers, and both redirect rules`);\n";

/** @param {import('node:test').TestContext} t */
async function standInMachine(t) {
  const dir = await mkdtemp(join(tmpdir(), 'annai-release-sh-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const deploy = join(dir, 'deploy');
  const bin = join(dir, 'bin');
  const installed = join(repo, 'scripts/wrangler/node_modules');
  // The relay's state folder, empty unless a test puts something there.
  const state = join(dir, 'state');
  for (const d of [join(repo, 'scripts/wrangler'), join(repo, 'catalog'), join(repo, 'plugins-official'), join(repo, 'relay'), join(installed, '.bin'), join(deploy, 'releases/before'), bin, state]) await mkdir(d, { recursive: true });
  await symlink('releases/before', join(deploy, 'current'));
  const site = await standInSite(t, dir);
  // Nothing of the caller's environment reaches git or the script: with a GIT_DIR of theirs (git rebase -x exports one in a worktree),
  // the commits and the settings here would go into the real repository.
  const clean = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { env: clean }).toString().trim();
  git('init', '-q', '-b', 'main');
  /** @param {Record<string, string>} files @param {string} message */
  const commit = async (files, message) => {
    for (const [f, text] of Object.entries(files)) await writeFile(join(repo, f), text);
    git('add', '-A');
    git('commit', '-qm', message);
    return git('rev-parse', '--short', 'HEAD');
  };
  const shell = { '/': '0', '/index.html': '0' };
  const older = await commit({
    '.gitignore': 'node_modules/\n', 'index.html': 'an older release', 'sw.js': "// an older release's worker", '_headers': '/sw.js\n  Cache-Control: no-cache\n',
    'shell.json': JSON.stringify({ files: shell }), 'catalog/plugins.json': '{}', 'plugins-official/README.md': 'plugins',
  }, 'before the files for Cloudflare, and before any check');
  const mute = await commit({ 'scripts/check-site.mjs': MUTE_CHECK }, 'a check that names nobody');
  for (const f of CHECK) await cp(new URL(`../../scripts/${f}`, import.meta.url), join(repo, 'scripts', f));
  await cp(new URL('../../relay/way-back.mjs', import.meta.url), join(repo, 'relay/way-back.mjs'));
  const now = await commit({
    ...Object.fromEntries(OURS.map((f) => [f, `${f} as committed`])), 'index.html': 'the release', 'sw.js': '// the worker', 'scripts/wrangler/package-lock.json': '{}',
  }, 'now');

  for (const name of ['sync', 'sleep']) await writeFile(join(bin, name), standIn(name), { mode: 0o755 });
  await writeFile(join(bin, 'systemctl'), SYSTEMCTL, { mode: 0o755 });
  // npm ci puts wrangler there, and its own copy of the lockfile last.
  await writeFile(join(dir, 'wrangler'), WRANGLER, { mode: 0o755 });
  await writeFile(join(bin, 'npm'), standIn('npm', 'mkdir -p node_modules/.bin && cp -p "$DIR/wrangler" node_modules/.bin/wrangler && touch node_modules/.package-lock.json\n'), { mode: 0o755 });
  await writeFile(join(installed, '.bin/wrangler'), WRANGLER, { mode: 0o755 });
  await writeFile(join(installed, '.package-lock.json'), '{}');
  await utimes(join(repo, 'scripts/wrangler/package-lock.json'), new Date('2026-12-01'), new Date('2026-12-01'));

  const script = RELEASE.replace(/^REPO=.*$/m, `REPO='${repo}'`).replace(/^R=.*$/m, `R='${deploy}'`).replace(/^STATE=.*$/m, `STATE='${state}'`).replace(/^SITE=https:\/\/annai\.guide$/m, `SITE='${site.address}'`);
  assert.equal(script.match(/^(?:REPO|R|STATE|SITE)='/gm)?.length, 4);
  assert.ok(!/\/mnt\/|\/srv\/|\/var\/(?:www|lib)|:\/\/annai/.test(script), 'no folder of the real machine, nor the real site, is left in the script');
  await writeFile(join(dir, 'release.sh'), script);
  const log = join(dir, 'log');
  // What the release under way has printed so far.
  let printed = '';
  /**
   * Runs a release from the folder `from`, and gives its exit code, its output (but for build-release.mjs's line of sizes), the
   * stand-ins' calls and where "current" points.
   * @param {string} commit @param {Record<string, string>} [env] @param {string} [from]
   */
  const release = async (commit, env = {}, from = repo) => {
    await writeFile(log, '');
    const all = { ...clean, PATH: `${bin}:${process.env.PATH}`, LOG: log, DIR: dir, R: deploy, WANTED: TOKEN, ...env };
    assert.equal(execFileSync('sh', ['-c', 'command -v systemctl'], { env: all }).toString().trim(), join(bin, 'systemctl'), "the test's own systemctl");
    const { code, stdout, stderr } = await new Promise((resolve) => {
      printed = '';
      const child = execFile('sh', [join(dir, 'release.sh'), commit], { env: all, cwd: from }, (error, out, err) => resolve({ code: error ? error.code : 0, stdout: out, stderr: err }));
      child.stdout?.on('data', (d) => { printed += d; });
    });
    return { code, stdout: stdout.replace(/^\d+ text files: .*\n/, ''), stderr, calls: (await readFile(log, 'utf8')).split('\n').filter(Boolean), current: await readlink(join(deploy, 'current')) };
  };
  const tokenFile = join(dir, 'token');
  return {
    older, mute, now, release, git, dir, repo, deploy, state, installed, tokenFile, site, folder: (/** @type {string} */ c) => join(deploy, 'releases', c),
    printed: () => printed,
    /** Names the token's file, as the machine would. */
    async nameToken(/** @type {string} */ text = `${TOKEN}\n`) {
      await writeFile(tokenFile, text);
      git('config', 'annai.cloudflareTokenFile', '~/token');
    },
  };
}

/** What the check says when the site serves the release. @param {{ site: { address: string } }} m @param {string} by */
const serves = (m, by) => `${m.site.address} serves this release: 5 files, their bytes and headers, and both redirect rules (answered by ${by})\n`;
/** The line a release prints before it looks. @param {string} c */
const asking = (c) => `Asking annai.guide for ${c}, up to about a minute\n`;
/** The command a release gives to look again. @param {{ repo: string, site: { address: string }, folder: (c: string) => string }} m @param {string} c */
const lookAgain = (m, c) => `node ${m.repo}/scripts/check-site.mjs ${m.site.address} ${m.folder(c)}`;
/** How many seconds a release waited. @param {string[]} calls */
const slept = (calls) => calls.reduce((sum, c) => sum + (c.startsWith('sleep ') ? Number(c.slice(6)) : 0), 0);
const RESTARTS = ['systemctl restart annai-site annai-relay', 'systemctl try-restart annai-trace'];
/** What a release must not have done once it has stopped. @param {string[]} calls */
const wentOn = (calls) => calls.some((c) => /^(?:npm|wrangler|systemctl)/.test(c));
const BAD_TOKEN_FILE = 'Nothing was switched: git config annai.cloudflareTokenFile must give the full path of a file that holds the token and nothing else\n';

test('with no token named, a release is home\'s alone: it says so, says nothing of what visitors get but that it stays, and asks annai.guide nothing', async (t) => {
  const m = await standInMachine(t);
  const r = await m.release(m.now);
  assert.deepEqual(r, {
    code: 0, stderr: '', current: `releases/${m.now}`,
    stdout: `Not uploaded to Cloudflare: this machine names no token for it (README, Deploying)\n`
      + `Home now serves ${m.now}. annai.guide keeps what Cloudflare has, as long as it points there.\n`,
    calls: ['sync ', 'sync ', 'sync ', ...RESTARTS],
  });
  assert.equal(m.site.asked, 0);
});

test('with a token, the release goes up from its own folder before home switches to it, and the token shows nowhere', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  // What goes up is the release's own files, whatever the checkout's have become since.
  for (const f of OURS) await writeFile(join(m.repo, f), `${f} as edited in the checkout`);
  const r = await m.release(m.now);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.calls, ['sync ', 'sync ', `wrangler deploy --config ${m.folder(m.now)}/wrangler.toml`, 'while current is releases/before', 'with the token', 'no log file', 'sync ', ...RESTARTS]);
  for (const f of OURS) assert.equal(await readFile(join(m.folder(m.now), f), 'utf8'), `${f} as committed`);
  assert.equal(r.current, `releases/${m.now}`);
  assert.equal(r.stdout, `${asking(m.now)}${serves(m, 'cloudflare')}annai.guide now serves ${m.now}, checked\n`);
  assert.equal(r.stderr, '');
  assert.ok(!`${r.stdout}${r.stderr}${r.calls.join('\n')}`.includes(TOKEN));
});

test('the site is asked once home has the release, and while it still serves the one before, asked again', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  /** @type {Set<string>} */
  const home = new Set();
  /** @type {Set<string>} */
  const said = new Set();
  m.site.by = () => {
    home.add(readlinkSync(join(m.deploy, 'current')));
    said.add(m.printed().replace(/^\d+ text files: .*\n/, ''));
    return 'cloudflare';
  };
  // Right only once the whole minute is over: the last look counts too.
  m.site.late = 4;
  const r = await m.release(m.now);
  assert.deepEqual([r.code, r.stderr, r.stdout], [0, '', `${asking(m.now)}${serves(m, 'cloudflare')}annai.guide now serves ${m.now}, checked\n`]);
  assert.deepEqual(r.calls.slice(-6), [...RESTARTS, 'sleep 5', 'sleep 10', 'sleep 15', 'sleep 30']);
  assert.deepEqual([...home], [`releases/${m.now}`]);
  // Every time the site was asked, the release had said it was asking, and nothing of what it found yet.
  assert.deepEqual([...said], [asking(m.now)]);
});

test('a site that still differs after a minute is said to: what differs, that nothing was undone, and what to do', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  m.site.late = Infinity;
  const r = await m.release(m.now);
  assert.deepEqual([r.code, r.stdout, r.current], [3, asking(m.now), `releases/${m.now}`]);
  assert.equal(r.stderr, `/sw.js: other bytes than this release's (20, not 13)\n`
    + `${m.site.address} differs from this release in 1 place(s) (answered by cloudflare)\n`
    + `annai.guide still differs from ${m.now} a minute after the upload, as listed above. Cloudflare took the upload and home serves ${m.now}: nothing was undone.\n`
    + `Look again: ${lookAgain(m, m.now)}\n`
    + `If it still differs, release ${m.now} again, or an earlier release to put both back.\n`);
  assert.equal(slept(r.calls), 60);
});

test('a name that leads home at first, as from a resolver that gives an old address out once more, is looked up again', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  // The first look asks for five files, "/" and the share.
  m.site.by = () => (m.site.asked <= 7 ? null : 'cloudflare');
  const r = await m.release(m.now);
  assert.deepEqual([r.code, r.stderr, r.stdout], [0, '', `${asking(m.now)}${serves(m, 'cloudflare')}annai.guide now serves ${m.now}, checked\n`]);
  assert.equal(m.site.asked, 14);
  assert.equal(slept(r.calls), 5);
});

test('a look that did not reach Cloudflare, or not with every answer, is no check of it, whatever it found', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  const unchecked = `What Cloudflare serves was not checked: the look above doesn't say that every answer was Cloudflare's. Cloudflare took the upload and home serves ${m.now}.\n`
    + `Look again later: ${lookAgain(m, m.now)}\n`;
  // Home answers: it serves the release too, so the look finds nothing wrong.
  m.site.by = () => null;
  const home = await m.release(m.now);
  assert.deepEqual([home.code, home.stdout, home.stderr, home.current], [3, asking(m.now), `${serves(m, 'an unnamed server')}${unchecked}`, `releases/${m.now}`]);
  assert.equal(slept(home.calls), 60);
  m.site.by = (path) => (path === '/shell.json' ? 'nginx' : 'cloudflare');
  const mixed = await m.release(m.now);
  // The look before the upload is no check of it either, and says only that.
  const goesOn = 'What annai.guide served before this upload was not checked, and the release goes on: ';
  assert.deepEqual([mixed.code, mixed.stdout, mixed.stderr], [3, asking(m.now), `${goesOn}${serves(m, 'cloudflare and nginx')}${serves(m, 'cloudflare and nginx')}${unchecked}`]);
  m.site.late = Infinity;
  const other = await m.release(m.now);
  assert.equal(other.code, 3);
  assert.ok(other.stderr.endsWith(`differs from this release in 1 place(s) (answered by cloudflare and nginx)\n${unchecked}`), other.stderr);
  // No answer at all.
  await m.site.close();
  const none = await m.release(m.now);
  assert.deepEqual([none.code, none.stdout], [3, asking(m.now)]);
  assert.ok(none.stderr.startsWith(`${goesOn}${m.site.address} could not be checked: `) && none.stderr.endsWith(unchecked), none.stderr);
  assert.ok(none.calls.some((c) => c.startsWith('wrangler deploy')), 'no answer before the upload stops nothing');
  assert.equal(slept(none.calls), 5 + 60);
});

test('before an upload the site is asked whether it still serves the release before: when it does, or has the new one already, nothing is said; anything else is listed, and said again at the end', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.release(m.older);
  const fine = [0, '', `${asking(m.now)}${serves(m, 'cloudflare')}annai.guide now serves ${m.now}, checked\n`];
  /** What the site has, put there by another way than a release. @param {string} folder */
  const put = async (folder) => {
    await rm(join(m.dir, 'uploaded'));
    await symlink(folder, join(m.dir, 'uploaded'));
  };
  // An upload that failed here though Cloudflare took it.
  await m.release(m.now, { WRANGLER_EXIT: '1' });
  await put(m.folder(m.now));
  const taken = await m.release(m.now);
  assert.deepEqual([taken.code, taken.stderr, taken.stdout], fine);
  await m.release(m.older);
  m.site.asked = 0;
  const same = await m.release(m.now);
  assert.deepEqual([same.code, same.stderr, same.stdout, m.site.asked], [...fine, 14], 'once before, once after');
  // Something else in the release's place.
  const other = join(m.dir, 'other');
  await cp(m.folder(m.now), other, { recursive: true });
  await writeFile(join(other, 'index.html'), 'another page');
  await put(other);
  const said = `annai.guide did not serve ${m.now} before this upload, as listed above. If no release of yours explains it (one at home alone, or an upload that failed, say), make a new token for Cloudflare and see who can sign in there.\n`;
  const r = await m.release(m.older);
  assert.deepEqual([r.code, r.current], [0, `releases/${m.older}`], 'the release goes on, and puts the site right');
  assert.equal(r.stderr, `/: other bytes than this release's (12, not 11)\n/index.html: other bytes than this release's (12, not 11)\n${m.site.address} differs from this release in 2 place(s) (answered by cloudflare)\n${said}${said}`);
  assert.equal(r.stdout, `${asking(m.older)}${serves(m, 'cloudflare')}annai.guide now serves ${m.older}, checked\n`);
  // The upload doesn't show at the site: that is said, and what came before it too.
  await put(other);
  m.site.late = Infinity;
  const late = await m.release(m.now);
  assert.equal(late.code, 3);
  assert.ok(late.stderr.endsWith(`or an earlier release to put both back.\nannai.guide did not serve ${m.older} before this upload, as listed above. If no release of yours explains it (one at home alone, or an upload that failed, say), make a new token for Cloudflare and see who can sign in there.\n`), late.stderr);
});

test('a look that hangs is cut off after 60 seconds, before the upload and after it, and said to be no check; the release goes on', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  // A release with a shell.json is "current": only such a one is looked at before the next upload.
  await m.release(m.older);
  m.site.asked = 0;
  // timeout's stand-in: cut off, as its exit code 124 says, without the minute's wait.
  await writeFile(join(m.dir, 'bin/timeout'), standIn('timeout', 'exit 124\n'), { mode: 0o755 });
  const r = await m.release(m.now);
  const hung = `${m.site.address} didn't answer for every file within 60 seconds\n`;
  assert.deepEqual([r.code, r.stdout, r.current, m.site.asked], [3, asking(m.now), `releases/${m.now}`, 0]);
  assert.equal(r.stderr, `What annai.guide served before this upload was not checked, and the release goes on: ${hung}${hung}`
    + `What Cloudflare serves was not checked: the look above doesn't say that every answer was Cloudflare's. Cloudflare took the upload and home serves ${m.now}.\n`
    + `Look again later: ${lookAgain(m, m.now)}\n`);
  const looks = r.calls.filter((c) => c.startsWith('timeout '));
  assert.ok(looks.length === 7 && looks.every((c) => c.startsWith('timeout 60 node ')), looks.join('\n'));
  assert.ok(r.calls.some((c) => c.startsWith('wrangler deploy')), 'a look that hung before the upload stops nothing');
});

test('an upload that fails stops the release with home as it was, and says how to go on', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  const failed = await m.release(m.now, { WRANGLER_EXIT: '1' });
  assert.equal(failed.code, 1);
  assert.equal(failed.stderr, `The upload to Cloudflare failed. Home still serves before; Cloudflare may already have ${m.now}: release again, or release before to put both back.\n`
    + `To release at home alone (Cloudflare keeps what it has): git -C ${m.repo} config --unset annai.cloudflareTokenFile\n`
    + `To upload again afterwards: git -C ${m.repo} config annai.cloudflareTokenFile '${m.tokenFile}'\n`);
  assert.equal(failed.current, 'releases/before');
  assert.ok(!failed.calls.some((c) => c.startsWith('systemctl')));
  assert.equal(m.site.asked, 0);
  // The same command again, once it can go up, finishes the release.
  const again = await m.release(m.now);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(again.current, `releases/${m.now}`);
});

test('a token file that does not hold the token alone stops the release with nothing copied or switched, and the token shows nowhere', async (t) => {
  const m = await standInMachine(t);
  const folder = join(m.dir, 'a folder');
  await mkdir(folder);
  const cases = {
    'a second line': () => m.nameToken(`${TOKEN}\nmade on Monday\n`),
    'a label and the token': () => m.nameToken(`token: ${TOKEN}\n`),
    'a newline only': () => m.nameToken('\n'),
    'nothing in it': () => m.nameToken(''),
    'no such file': () => rm(m.tokenFile),
    'a folder': () => m.git('config', 'annai.cloudflareTokenFile', folder),
  };
  for (const [name, set] of Object.entries(cases)) {
    await set();
    // An older release, whose folder has none of the files for Cloudflare: it gets them only once the token is good.
    const r = await m.release(m.older);
    assert.deepEqual({ code: r.code, stderr: r.stderr, stdout: r.stdout, current: r.current }, { code: 1, stderr: BAD_TOKEN_FILE, stdout: '', current: 'releases/before' }, name);
    assert.ok(!wentOn(r.calls), name);
    assert.ok(!`${r.stdout}${r.stderr}${r.calls.join('\n')}`.includes(TOKEN), name);
    for (const f of OURS) await assert.rejects(access(join(m.folder(m.older), f)), `${name}: ${f}`);
  }
});

test('a relative path is read from the folder the release was started in, and a CR LF after the token is no part of it', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken(`${TOKEN}\r\n`);
  m.git('config', 'annai.cloudflareTokenFile', 'token');
  const elsewhere = await m.release(m.now, {}, m.repo);
  assert.deepEqual([elsewhere.code, elsewhere.stderr, elsewhere.current], [1, BAD_TOKEN_FILE, 'releases/before']);
  assert.ok(!wentOn(elsewhere.calls));
  const there = await m.release(m.now, {}, m.dir);
  assert.equal(there.code, 0, there.stderr);
  assert.ok(there.calls.includes('with the token'));
});

test('a setting git cannot read stops the release: only an absent one means no token is named', async (t) => {
  const m = await standInMachine(t);
  m.git('config', 'annai.cloudflareTokenFile', '~nobody-by-this-name/token');
  const r = await m.release(m.now);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /failed to expand user dir/);
  assert.equal(r.stdout, '');
  assert.equal(r.current, 'releases/before');
  assert.ok(!wentOn(r.calls));
});

test('a release whose stamps do not match its files stops before anything goes up or is switched, and says what to do', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  // The release's own stamp.mjs, the real one, over a shell of its own.
  await cp(new URL('../../scripts/stamp.mjs', import.meta.url), join(m.repo, 'scripts/stamp.mjs'));
  await writeFile(join(m.repo, 'sw.js'), "const BUILD = 'dev';\nconst SHELL = [\n  '/',\n  '/a.js',\n];\n");
  await writeFile(join(m.repo, 'index.html'), '<head>\n<meta name="annai-page" content="">\n</head>\n');
  await writeFile(join(m.repo, 'a.js'), 'export const a = 1;\n');
  const commit = (/** @type {string} */ message) => {
    m.git('add', '-A');
    m.git('commit', '-qm', message);
    return m.git('rev-parse', '--short', 'HEAD');
  };
  const stamp = () => execFileSync(process.execPath, [join(m.repo, 'scripts/stamp.mjs')]);
  stamp();
  const good = commit('stamped');
  const released = await m.release(good);
  assert.equal(released.code, 0, released.stderr);
  assert.equal(released.current, `releases/${good}`);

  await writeFile(join(m.repo, 'a.js'), 'export const a = 2;\n');
  const stale = commit('a file edited after its stamp');
  stamp(); // the checkout is stamped now, the commit isn't: it is the commit's own stamps that decide
  // Once unpacked, and again from the folder that unpacking left.
  for (const attempt of ['unpacked', 'its folder there already']) {
    const r = await m.release(stale);
    assert.equal(r.code, 1, attempt);
    assert.match(r.stderr, /aren't stamped[^]*Nothing was switched: \w+ is not stamped\. Run npm run stamp, commit, and release that commit\.\n$/, attempt);
    assert.equal(r.stdout, '', attempt);
    assert.equal(r.current, `releases/${good}`, attempt);
    assert.ok(!wentOn(r.calls), attempt);
  }
  const again = commit('stamped again');
  const fixed = await m.release(again);
  assert.equal(fixed.code, 0, fixed.stderr);
  assert.equal(fixed.current, `releases/${again}`);
});

test('a release refused over a plugin\'s version does not go up to Cloudflare', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await writeFile(join(m.repo, 'scripts/catalog-versions.mjs'), 'process.exit(1);\n');
  m.git('add', '-A');
  m.git('commit', '-qm', 'a plugin changed under a released version');
  await mkdir(join(m.deploy, 'releases/before/catalog'));
  await writeFile(join(m.deploy, 'releases/before/catalog/plugins.json'), '{}');
  const r = await m.release(m.git('rev-parse', '--short', 'HEAD'));
  assert.equal(r.code, 1);
  assert.equal(r.stderr, 'Nothing was switched: give those plugins new versions, then release again\n');
  assert.equal(r.current, 'releases/before');
  assert.ok(!wentOn(r.calls));
});

test('wrangler is installed when it is not there or its lockfile is newer, and an install that fails stops the release', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  const CI = 'npm ci --ignore-scripts --no-audit --no-fund';
  await rm(m.installed, { recursive: true });
  const first = await m.release(m.now);
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(first.calls.slice(2, 4), [CI, `wrangler deploy --config ${m.folder(m.now)}/wrangler.toml`]);
  assert.ok(!(await m.release(m.now)).calls.includes(CI));
  const later = new Date(Date.now() + 60_000);
  await utimes(join(m.repo, 'scripts/wrangler/package-lock.json'), later, later);
  assert.ok((await m.release(m.now)).calls.includes(CI));

  await writeFile(join(m.repo, '../bin/npm'), standIn('npm', 'exit 1\n'));
  const failed = await m.release(m.older);
  assert.equal(failed.code, 1);
  assert.equal(failed.current, `releases/${m.now}`);
  assert.ok(!failed.calls.some((c) => /^(?:wrangler|systemctl)/.test(c)));
});

test('going back to an earlier release is checked like any other, whether its own check names nobody or it has none, and takes it to Cloudflare with this checkout\'s files for it', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.release(m.now);
  for (const c of [m.mute, m.older]) {
    const r = await m.release(c);
    assert.deepEqual([r.code, r.stderr, r.stdout, r.current], [0, '', `${asking(c)}${serves(m, 'cloudflare')}annai.guide now serves ${c}, checked\n`, `releases/${c}`], c);
    assert.ok(r.calls.includes(`wrangler deploy --config ${m.folder(c)}/wrangler.toml`), c);
    for (const f of OURS) assert.equal(await readFile(join(m.folder(c), f), 'utf8'), `${f} as committed`);
    assert.equal(slept(r.calls), 0, c);
  }
  // The command it gives to look again is this checkout's check, told the older release's folder; typed as it stands, it answers.
  m.site.by = () => null;
  const home = await m.release(m.older);
  assert.equal(home.code, 3);
  assert.ok(home.stderr.endsWith(`\nLook again later: ${lookAgain(m, m.older)}\n`), home.stderr);
  const typed = await new Promise((resolve) => {
    execFile('sh', ['-c', lookAgain(m, m.older)], (error, out, err) => resolve({ code: error ? error.code : 0, out, err }));
  });
  assert.deepEqual(typed, { code: 0, out: serves(m, 'an unnamed server'), err: '' });
  // With no token, an older release's folder stays as it was unpacked.
  const other = await standInMachine(t);
  await other.release(other.older);
  await assert.rejects(access(join(other.folder(other.older), 'wrangler.toml')));
});

/** The relay's state folder as a release with the way back leaves it, made up: a file for each of two phones, a reminder waiting for each. @param {{ state: string }} m */
async function waiting(m) {
  await mkdir(join(m.state, 'relay.json.d'), { recursive: true });
  for (const n of ['phone1', 'phone2']) await writeFile(join(m.state, 'relay.json.d', `${n}.json`), JSON.stringify({ data: { [`m:${n}`]: { id: n } }, alarm: 1 }));
}
/** What a release said and did to the relay. @param {string[]} calls */
const relayCalls = (calls) => calls.filter((c) => c.startsWith('systemctl '));
const STOPPED = 'systemctl stop annai-relay';
const STARTED = 'systemctl start annai-relay';
const AGAIN = 'The relay is started again\n';

test('back to a release with no relay/way-back.mjs: the relay is stopped, the release being left puts every reminder into relay.json, and the release goes on; forward, and back to one that has it, nothing is stopped', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await waiting(m);
  // Forward from a release from before the way back, then the same release again: one with the way back is left as ever.
  for (const attempt of ['forward', 'to one that has it']) {
    const r = await m.release(m.now);
    assert.deepEqual([r.code, relayCalls(r.calls)], [0, RESTARTS], attempt);
    assert.deepEqual(await readdir(m.state), ['relay.json.d'], attempt);
  }
  const back = await m.release(m.older);
  assert.equal(back.code, 0, back.stderr);
  // Stopped before the upload, so before the switch too, and started by the restart alone.
  assert.deepEqual(back.calls, ['sync ', 'sync ', STOPPED, `wrangler deploy --config ${m.folder(m.older)}/wrangler.toml`, `while current is releases/${m.now}`, 'with the token', 'no log file', 'sync ', ...RESTARTS]);
  const [file, aside] = (await readdir(m.state)).sort();
  assert.match(aside, /^relay\.json\.d\.before-way-back-\d+$/);
  const { objects } = JSON.parse(await readFile(join(m.state, file), 'utf8'));
  assert.deepEqual([file, Object.keys(objects).sort()], ['relay.json', ['phone1', 'phone2']]);
  assert.equal(back.stdout, `${m.older} has no relay/way-back.mjs: stopping the relay to put the reminders waiting back into relay.json, with the way back of the release being left\n`
    + `2 phones, 2 reminders waiting, now in ${m.state}/relay.json. The folder is set aside as ${m.state}/${aside}.\n`
    + `${asking(m.older)}${serves(m, 'cloudflare')}annai.guide now serves ${m.older}, checked\n`);
  assert.equal(back.stderr, '');
  // A release being left that has no way back itself has none to run, whatever the folder holds (a switch by hand leaves that).
  await waiting(m);
  const older = await m.release(m.mute);
  assert.deepEqual([older.code, relayCalls(older.calls), older.current], [0, RESTARTS, `releases/${m.mute}`], older.stderr);
});

test('a way back that fails: nothing is uploaded or switched, the relay is started again, and the two commands are printed', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.release(m.now);
  await waiting(m);
  // The way back can't write a file where a folder stands.
  await mkdir(join(m.state, 'relay.json'));
  const r = await m.release(m.older);
  assert.deepEqual([r.code, r.current], [1, `releases/${m.now}`]);
  assert.deepEqual(r.calls, ['sync ', 'sync ', STOPPED, STARTED]);
  assert.match(r.stderr, /EISDIR/);
  assert.ok(r.stderr.endsWith(`Nothing was switched: the way back failed, as said above. Run these two where ${m.state} can be written, then release ${m.older} again:\n`
    + `  systemctl stop annai-relay\n  node ${m.deploy}/current/relay/way-back.mjs ${m.state}\n${AGAIN}`), r.stderr);
  assert.ok((await readdir(m.state)).includes('relay.json.d'), 'the folder stays');
});

test('whatever stops a release after the way back, the relay is started again: an upload that fails, or a signal', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.release(m.now);
  for (const [name, env] of /** @type {[string, Record<string, string>][]} */ ([['an upload', { WRANGLER_EXIT: '1' }], ...['INT', 'TERM', 'HUP'].map((s) => [s, { SIGNAL_AT_STOP: s }])])) {
    await rm(m.state, { recursive: true });
    await waiting(m);
    const r = await m.release(m.older, env);
    assert.deepEqual([r.code, r.current, relayCalls(r.calls)], [1, `releases/${m.now}`, [STOPPED, STARTED]], name);
    assert.ok(r.stderr.endsWith(AGAIN), `${name}: ${r.stderr}`);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, readlink, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// scripts/release.sh, run on a repository and a deploy folder of the test's own, with stand-ins for systemctl, sync, npm and wrangler that
// only write down their call. Never the real ones: the script's two folder lines are replaced, and the test stops if any path of the
// machine it is deployed on is left.

const RELEASE = await readFile(new URL('../../scripts/release.sh', import.meta.url), 'utf8');
const TOKEN = 'the-token-in-the-file';
const OURS = ['wrangler.toml', '_redirects', '.assetsignore'];

/** A stand-in's script: it writes its name and arguments, and what else it is told to, to the log. @param {string} name @param {string} [more] */
const standIn = (name, more = '') => `#!/bin/sh\necho "${name} $*" >> "$LOG"\n${more}`;
/** Wrangler's: where "current" points as it runs, and whether its environment holds the token; it fails when told to. */
const WRANGLER = standIn('wrangler', 'echo "while current is $(readlink "$R/current")" >> "$LOG"\n[ "$CLOUDFLARE_API_TOKEN" = "$WANTED" ] && echo "with the token" >> "$LOG"\nread -r asked && echo "stdin is open" >> "$LOG"\nexit "${WRANGLER_EXIT:-0}"\n');

/** @param {import('node:test').TestContext} t */
async function standInMachine(t) {
  const dir = await mkdtemp(join(tmpdir(), 'annai-release-sh-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const deploy = join(dir, 'deploy');
  const bin = join(dir, 'bin');
  const installed = join(repo, 'scripts/wrangler/node_modules');
  for (const d of [join(repo, 'scripts/wrangler'), join(installed, '.bin'), join(deploy, 'releases/before'), bin]) await mkdir(d, { recursive: true });
  await symlink('releases/before', join(deploy, 'current'));
  // Nothing of the caller's environment reaches git or the script: with a GIT_DIR of theirs (git rebase -x exports one in a worktree),
  // the commits and the settings here would go into the real repository.
  const clean = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { env: clean }).toString().trim();
  git('init', '-q', '-b', 'main');
  await writeFile(join(repo, '.gitignore'), 'node_modules/\n');
  await writeFile(join(repo, 'index.html'), 'an older release');
  git('add', '-A');
  git('commit', '-qm', 'before the files for Cloudflare');
  const older = git('rev-parse', '--short', 'HEAD');
  for (const f of OURS) await writeFile(join(repo, f), `${f} of this checkout`);
  await writeFile(join(repo, 'scripts/wrangler/package-lock.json'), '{}');
  git('add', '-A');
  git('commit', '-qm', 'now');
  const now = git('rev-parse', '--short', 'HEAD');

  for (const name of ['systemctl', 'sync']) await writeFile(join(bin, name), standIn(name), { mode: 0o755 });
  // npm ci puts wrangler there, and its own copy of the lockfile last.
  await writeFile(join(dir, 'wrangler'), WRANGLER, { mode: 0o755 });
  await writeFile(join(bin, 'npm'), standIn('npm', 'mkdir -p node_modules/.bin && cp -p "$DIR/wrangler" node_modules/.bin/wrangler && touch node_modules/.package-lock.json\n'), { mode: 0o755 });
  await writeFile(join(installed, '.bin/wrangler'), WRANGLER, { mode: 0o755 });
  await writeFile(join(installed, '.package-lock.json'), '{}');
  await utimes(join(repo, 'scripts/wrangler/package-lock.json'), new Date('2026-12-01'), new Date('2026-12-01'));

  const script = RELEASE.replace(/^REPO=.*$/m, `REPO='${repo}'`).replace(/^R=.*$/m, `R='${deploy}'`);
  assert.equal(script.match(/^(?:REPO|R)='/gm)?.length, 2);
  assert.ok(!/\/mnt\/|\/srv\/|\/var\/www/.test(script), 'no folder of the real machine is left in the script');
  await writeFile(join(dir, 'release.sh'), script);
  const log = join(dir, 'log');
  /** Runs a release, and gives its exit code, its output, the stand-ins' calls and where "current" points. @param {string} commit @param {Record<string, string>} [env] */
  const release = async (commit, env = {}) => {
    await writeFile(log, '');
    const all = { ...clean, PATH: `${bin}:${process.env.PATH}`, LOG: log, DIR: dir, R: deploy, WANTED: TOKEN, ...env };
    assert.equal(execFileSync('sh', ['-c', 'command -v systemctl'], { env: all }).toString().trim(), join(bin, 'systemctl'), "the test's own systemctl");
    const { code, stdout, stderr } = await new Promise((resolve) => {
      execFile('sh', [join(dir, 'release.sh'), commit], { env: all }, (error, out, err) => resolve({ code: error ? error.code : 0, stdout: out, stderr: err }));
    });
    return { code, stdout, stderr, calls: (await readFile(log, 'utf8')).split('\n').filter(Boolean), current: await readlink(join(deploy, 'current')) };
  };
  const tokenFile = join(dir, 'token');
  return {
    older, now, release, repo, installed, tokenFile, folder: (/** @type {string} */ c) => join(deploy, 'releases', c),
    /** Names the token's file, as the machine would. */
    async nameToken(/** @type {string} */ text = `${TOKEN}\n`) {
      await writeFile(tokenFile, text);
      git('config', 'annai.cloudflareTokenFile', '~/token');
    },
  };
}

const RESTARTS = ['systemctl restart annai-site annai-relay', 'systemctl try-restart annai-trace'];

test('with no token named, a release says it did not go up and is otherwise what it was', async (t) => {
  const m = await standInMachine(t);
  const r = await m.release(m.now);
  assert.deepEqual(r, {
    code: 0, stderr: '', current: `releases/${m.now}`,
    stdout: `Not uploaded to Cloudflare: this machine names no token for it (README, Deploying)\nannai.guide now serves ${m.now}\n`,
    calls: ['sync ', 'sync ', 'sync ', ...RESTARTS],
  });
});

test('with a token, the release goes up from its own folder before home switches to it, and the token shows nowhere', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  const r = await m.release(m.now);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.calls, ['sync ', 'sync ', `wrangler deploy --config ${m.folder(m.now)}/wrangler.toml`, 'while current is releases/before', 'with the token', 'sync ', ...RESTARTS]);
  assert.equal(r.current, `releases/${m.now}`);
  assert.equal(r.stdout, `annai.guide now serves ${m.now}\n`);
  assert.ok(!`${r.stdout}${r.stderr}${r.calls.join('\n')}`.includes(TOKEN));
});

test('an upload that fails, or a token file that is missing or empty, stops the release with nothing switched or restarted', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  const failed = await m.release(m.now, { WRANGLER_EXIT: '1' });
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /The upload to Cloudflare failed: annai\.guide still serves before\n$/);
  assert.equal(failed.current, 'releases/before');
  assert.ok(!failed.calls.some((c) => c.startsWith('systemctl')));

  await m.nameToken('');
  const empty = await m.release(m.now);
  await rm(m.tokenFile);
  const missing = await m.release(m.now);
  for (const r of [empty, missing]) {
    assert.equal(r.code, 1);
    assert.match(r.stderr, /annai\.cloudflareTokenFile names is missing or empty/);
    assert.equal(r.current, 'releases/before');
    assert.deepEqual(r.calls, []);
  }

  // The same command again, once it can go up, finishes the release.
  await m.nameToken();
  const again = await m.release(m.now);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(again.current, `releases/${m.now}`);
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

test('going back to a release from before the files for Cloudflare takes it there too, with the ones of this checkout', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.release(m.now);
  const r = await m.release(m.older);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.calls.includes(`wrangler deploy --config ${m.folder(m.older)}/wrangler.toml`));
  for (const f of OURS) assert.equal(await readFile(join(m.folder(m.older), f), 'utf8'), `${f} of this checkout`);
  assert.equal(r.current, `releases/${m.older}`);
  // With no token, an older release's folder stays as it was unpacked.
  const other = await standInMachine(t);
  await other.release(other.older);
  await assert.rejects(access(join(other.folder(other.older), 'wrangler.toml')));
});

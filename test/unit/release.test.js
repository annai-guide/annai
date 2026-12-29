import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, readlinkSync } from 'node:fs';
import { access, cp, mkdir, mkdtemp, readdir, readFile, readlink, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { headersFor, parseHeaders } from '../../scripts/headers.mjs';
import { relayBehind } from './relay-kit.js';

// scripts/release.sh, run on a repository and a deploy folder of the test's own, with stand-ins for systemctl, sync, sleep, npm, wrangler,
// ssh and rsync that write down their call (rsync's copies into the test's folder for the small server; in the row of the cut copy alone
// it hands on to the machine's own rsync, and that row is skipped where there is none), one for annai.guide that serves what was uploaded
// last, and one for push.annai.guide that is the Node relay. Never the real ones: the script's lines for its folders, the relay's state
// folder, the site and the relay are replaced, and the test stops if any path of the machine it is deployed on or of the small server, or
// an address of the real site or relay, is left, or if ssh, rsync or systemctl would be the machine's own.

const RELEASE = await readFile(new URL('../../scripts/release.sh', import.meta.url), 'utf8');
const TOKEN = 'the-token-in-the-file';
const OURS = ['wrangler.toml', '_redirects', '.assetsignore'];
/** The checks a release ends with, and what they are made of: the real ones, in the checkout. */
const CHECK = ['check-site.mjs', 'build-release.mjs', 'headers.mjs', 'check-relay.mjs'];

/** A stand-in's script: it writes its name and arguments, and what else it is told to, to the log. @param {string} name @param {string} [more] */
const standIn = (name, more = '') => `#!/bin/sh\necho "${name} $*" >> "$LOG"\n${more}`;
/** The same, each argument in brackets of its own: for the two whose arguments must reach them as the release wrote them. @param {string} name @param {string} more */
const standInApart = (name, more) => `#!/bin/sh\n{ printf '${name}'; printf ' [%s]' "$@"; echo; } >> "$LOG"\n${more}`;
/**
 * systemctl's: it knows of each unit whether it runs and whether it is enabled, as the real one does, in the folder units. is-enabled says
 * enabled, or disabled with exit code 1, and for a unit it can't be asked of, says only why, on stderr; a unit with a file <unit>.broken
 * fails to start. Told a signal, it sends it to the release as the release stops the relay.
 */
const SYSTEMCTL = standIn('systemctl', `did=$1
shift
for unit in "$@"; do
  case $did in
    is-enabled)
      case $(cat "$DIR/units/$unit.enabled") in
        yes) echo enabled ;;
        no) echo disabled; exit 1 ;;
        *) echo "Failed to connect to bus: Connection timed out" >&2; exit 1 ;;
      esac ;;
    stop) echo stopped > "$DIR/units/$unit" ;;
    start|restart)
      [ ! -e "$DIR/units/$unit.broken" ] || { echo "Job for $unit.service failed." >&2; exit 1; }
      echo running > "$DIR/units/$unit" ;;
  esac
done
[ "$did" != stop ] || [ -z "$SIGNAL_AT_STOP" ] || kill -"$SIGNAL_AT_STOP" "$PPID"
`);
/** The small server's address. Its folder for the relay is a folder of the test's own, and what ssh is told runs beside it. */
const HOST = 'small.example';
/**
 * The small server's systemctl: it knows of the relay's unit whether it is enabled, disabled or not there at all, and answers each as the
 * real one does. Told "no start" with SERVER, the unit fails to restart.
 */
const THERE_SYSTEMCTL = standIn('there: systemctl', `is=$(cat "$DIR/unit-there")
case $1 in
  is-enabled)
    case $is in
      enabled) echo enabled ;;
      disabled) echo disabled; exit 1 ;;
      *) echo "Failed to get unit file state for $2.service: No such file or directory" >&2; exit 1 ;;
    esac ;;
  restart)
    [ "$is" != "not there" ] || { echo "Failed to restart $2.service: Unit $2.service not found." >&2; exit 5; }
    [ "$SERVER" != "no start" ] || { echo "Job for $2.service failed." >&2; exit 1; } ;;
esac
`);
/** What ssh says of a server that can't be reached. */
const NO_ROUTE = `ssh: connect to host ${HOST} port 22: Connection timed out`;
/**
 * rsync's: it copies what it is told to take from the releases into the test's folder for the small server, over what is there. Told with
 * SERVER that the server is gone, it says what ssh does. It removes nothing and is never cut: the row of the cut copy has the machine's
 * own rsync for that (ownRsync).
 */
const RSYNC = standInApart('rsync', `for to; do :; done
to=\${to#*:}
[ "$SERVER" != gone ] || { echo "${NO_ROUTE}" >&2; exit 255; }
while [ $# -gt 1 ]; do
  case $1 in "$R"/*) cp -R "$1" "$to" ;; esac
  shift
done
`);
/**
 * The machine's own rsync in that stand-in's place: told everything the release told it, but reaching the test's folder for the small
 * server through a shell of this machine (OVER) in ssh's place.
 */
const rsyncItself = (/** @type {string} */ real) => standInApart('rsync', `left=$# was=
while [ "$left" -gt 0 ]; do
  arg=$1
  shift
  if [ "$was" = -e ]; then set -- "$@" "$DIR/over"; else set -- "$@" "$arg"; fi
  was=$arg
  left=$((left - 1))
done
exec '${real}' "$@"
`);
/**
 * What that rsync reaches the small server by: it runs the far end of the copy here. Told with CUT, the connection stalls once that many
 * bytes have gone there and ends a second later, as a lost one does: the far end has had the second to write what reached it (ended at
 * once, the near end's death could end the far one first). dd takes them one by one: from a pipe it counts a short read as a whole block,
 * so with larger blocks fewer than CUT got through.
 * @param {{ rsync: string, sleep: string }} real
 */
const over = (real) => `#!/bin/bash
while [ "$1" != ${HOST} ]; do shift; done
shift 2
[ -n "$CUT" ] || exec '${real.rsync}' "$@"
exec '${real.rsync}' "$@" < <(dd count="$CUT" bs=1 status=none; exec '${real.sleep}' 1)
`;
/** The image CI runs in has no rsync. */
const hasRsync = (() => { try { execFileSync('rsync', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
/** Puts the machine's own rsync where its stand-in is, in the folder of a test's machine. @param {string} dir */
async function ownRsync(dir) {
  // The machine's own programs, on PATH as it is here: the stand-ins are in front of it for the release alone.
  const [rsync, sleep] = execFileSync('sh', ['-c', 'command -v rsync; command -v sleep']).toString().trim().split('\n');
  await writeFile(join(dir, 'bin/rsync'), rsyncItself(rsync), { mode: 0o755 });
  await writeFile(join(dir, 'over'), over({ rsync, sleep }), { mode: 0o755 });
}
/**
 * ssh's: it runs the command there, in a shell whose sync and systemctl are the small server's own stand-ins. Told that the server is lost,
 * it can't be reached any more once the copy is made.
 */
const SSH = standInApart('ssh', `for command; do :; done
[ "$SERVER" != lost ] || { echo "${NO_ROUTE}" >&2; exit 255; }
PATH="$DIR/there:$PATH" exec sh -c "$command"
`);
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
  const units = join(dir, 'units');
  // The small server: its folder for the relay, empty until a release brings one, and its own programs.
  const server = join(dir, 'server');
  const there = join(dir, 'there');
  for (const d of [units, server, there,join(repo, 'scripts/wrangler'), join(repo, 'catalog'), join(repo, 'plugins-official'), join(repo, 'relay'), join(installed, '.bin'), join(deploy, 'releases/before'), bin, state]) await mkdir(d, { recursive: true });
  await symlink('releases/before', join(deploy, 'current'));
  const site = await standInSite(t, dir);
  const relay = await relayBehind(t);
  /** What systemctl's stand-in knows of a unit. @param {string} unit @param {'running' | 'stopped'} is @param {'yes' | 'no' | 'no answer'} enabled */
  const setUnit = async (unit, is, enabled) => {
    await writeFile(join(units, unit), `${is}\n`);
    await writeFile(join(units, `${unit}.enabled`), `${enabled}\n`);
  };
  for (const unit of ['annai-site', 'annai-relay']) await setUnit(unit, 'running', 'yes');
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
    'package.json': '{"type":"module"}', 'relay/serve.mjs': "// an older release's relay",
  },'before the files for Cloudflare, and before any check');
  const mute = await commit({ 'scripts/check-site.mjs': MUTE_CHECK }, 'a check that names nobody');
  for (const f of CHECK) await cp(new URL(`../../scripts/${f}`, import.meta.url), join(repo, 'scripts', f));
  await cp(new URL('../../relay/way-back.mjs', import.meta.url), join(repo, 'relay/way-back.mjs'));
  const now = await commit({
    ...Object.fromEntries(OURS.map((f) => [f, `${f} as committed`])), 'index.html': 'the release', 'sw.js': '// the worker', 'scripts/wrangler/package-lock.json': '{}',
    'relay/serve.mjs': '// the relay',
  }, 'now');

  for (const name of ['sync', 'sleep']) await writeFile(join(bin, name), standIn(name), { mode: 0o755 });
  for (const [name, text] of Object.entries({ systemctl: SYSTEMCTL, rsync: RSYNC, ssh: SSH })) await writeFile(join(bin, name), text, { mode: 0o755 });
  await writeFile(join(there, 'sync'), standIn('there: sync'), { mode: 0o755 });
  await writeFile(join(there, 'systemctl'), THERE_SYSTEMCTL, { mode: 0o755 });
  /** What the small server's systemctl knows of the relay's unit. @param {'enabled' | 'disabled' | 'not there'} is */
  const setThere = (is) => writeFile(join(dir, 'unit-there'), `${is}\n`);
  await setThere('enabled');
  // npm ci puts wrangler there, and its own copy of the lockfile last.
  await writeFile(join(dir, 'wrangler'), WRANGLER, { mode: 0o755 });
  await writeFile(join(bin, 'npm'), standIn('npm', 'mkdir -p node_modules/.bin && cp -p "$DIR/wrangler" node_modules/.bin/wrangler && touch node_modules/.package-lock.json\n'), { mode: 0o755 });
  await writeFile(join(installed, '.bin/wrangler'), WRANGLER, { mode: 0o755 });
  await writeFile(join(installed, '.package-lock.json'), '{}');
  await utimes(join(repo, 'scripts/wrangler/package-lock.json'), new Date('2026-12-01'), new Date('2026-12-01'));

  const script = RELEASE.replace(/^REPO=.*$/m, `REPO='${repo}'`).replace(/^R=.*$/m, `R='${deploy}'`).replace(/^STATE=.*$/m, `STATE='${state}'`).replace(/^SITE=https:\/\/annai\.guide$/m, `SITE='${site.address}'`)
    .replace(/^RELAY=https:\/\/push\.annai\.guide$/m, `RELAY='${relay.address}'`).replace(/^RELAY_DIR=\/srv\/annai-relay$/m, `RELAY_DIR='${server}'`);
  assert.equal(script.match(/^(?:REPO|R|STATE|SITE|RELAY|RELAY_DIR)='/gm)?.length, 6);
  assert.ok(!/\/mnt\/|\/srv\/|\/var\/(?:www|lib)|:\/\/(?:[\w-]+\.)*annai/.test(script), 'no folder of the real machine or of the small server, nor the real site or relay, is left in the script');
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
    const programs = ['systemctl', 'ssh', 'rsync'];
    assert.deepEqual(execFileSync('sh', ['-c', programs.map((p) => `command -v ${p}`).join('; ')], { env: all }).toString().trim().split('\n'), programs.map((p) => join(bin, p)), "the test's own programs");
    const { code, stdout, stderr } = await new Promise((resolve) => {
      printed = '';
      const child = execFile('sh', [join(dir, 'release.sh'), commit], { env: all, cwd: from }, (error, out, err) => resolve({ code: error ? error.code : 0, stdout: out, stderr: err }));
      child.stdout?.on('data', (d) => { printed += d; });
    });
    return { code, stdout: stdout.replace(/^\d+ text files: .*\n/, ''), stderr, calls: (await readFile(log, 'utf8')).split('\n').filter(Boolean), current: await readlink(join(deploy, 'current')) };
  };
  const tokenFile = join(dir, 'token');
  return {
    older, mute, now, commit, release, git, dir, repo, deploy, state, server, log, installed, tokenFile, site, relay, setUnit, setThere, folder:(/** @type {string} */ c) => join(deploy, 'releases', c),
    printed: () => printed,
    /** Makes a unit one that fails to start. @param {string} name */
    breakUnit: (name) => writeFile(join(units, `${name}.broken`), ''),
    /** Whether a unit runs. @param {string} name */
    unit: async (name) => (await readFile(join(units, name), 'utf8')).trim(),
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
/** What a release says of a relay that works. @param {{ relay: { address: string, key: string } }} m */
const works = (m) => `${m.relay.address} keeps a reminder and calls it off; its key is ${m.relay.key}\nThe relay at ${m.relay.address} passed its check\n`;
const BOTH = 'Cloudflare took the upload and home serves';
/** What a release says after a relay's wrong answer. @param {{ repo: string, now: string, relay: { address: string } }} m @param {string} [out] where the release is */
const relayFailed = (m, out = BOTH) => `The relay at ${m.relay.address} did not pass its check, as said above. ${out} ${m.now}: nothing was undone.\n`
  + `Look again: node ${m.repo}/scripts/check-relay.mjs ${m.relay.address}\n`
  + `If it still doesn't pass, release ${m.now} again, or an earlier release.\n`;
/** What a release says when nobody answered at the relay's address. @param {{ repo: string, now: string, relay: { address: string } }} m @param {string} [out] */
const relayUnchecked = (m, out = BOTH) => `${m.relay.address} could not be checked: fetch failed: connect ECONNREFUSED ${new URL(m.relay.address).host}\n`
  + `The relay at ${m.relay.address} was not checked, as said above. ${out} ${m.now}.\n`
  + `Look again later: node ${m.repo}/scripts/check-relay.mjs ${m.relay.address}\n`;
/** What a release with everything right prints from its first look on. @param {{ site: { address: string }, relay: { address: string, key: string } }} m @param {string} c */
const served = (m, c) => `${asking(c)}${serves(m, 'cloudflare')}annai.guide now serves ${c}, checked\n${works(m)}`;
/** The stand-in's calls of the upload. @param {{ folder: (c: string) => string }} m @param {string} c @param {string} current what home serves meanwhile */
const upload = (m, c, current) => [`wrangler deploy --config ${m.folder(c)}/wrangler.toml`, `while current is releases/${current}`, 'with the token', 'no log file'];
/** The command a release gives to look again. @param {{ repo: string, site: { address: string }, folder: (c: string) => string }} m @param {string} c */
const lookAgain = (m, c) => `node ${m.repo}/scripts/check-site.mjs ${m.site.address} ${m.folder(c)}`;
/** How many seconds a release waited. @param {string[]} calls */
const slept = (calls) => calls.reduce((sum, c) => sum + (c.startsWith('sleep ') ? Number(c.slice(6)) : 0), 0);
const RESTARTS = [...['annai-relay', 'annai-site'].flatMap((unit) => [`systemctl is-enabled ${unit}`, `systemctl restart ${unit}`]), 'systemctl try-restart annai-trace'];
/** What a release must not have done once it has stopped. @param {string[]} calls */
const wentOn = (calls) => calls.some((c) => /^(?:npm|wrangler|systemctl)/.test(c));
const BAD_TOKEN_FILE = 'Nothing was switched: git config annai.cloudflareTokenFile must give the full path of a file that holds the token and nothing else\n';

test('with no token named, a release is home\'s alone: it says so, says nothing of what visitors get but that it stays, asks annai.guide nothing, and asks the relay all the same', async (t) => {
  const m = await standInMachine(t);
  const r = await m.release(m.now);
  assert.deepEqual(r, {
    code: 0, stderr: '', current: `releases/${m.now}`,
    stdout: `Not uploaded to Cloudflare: this machine names no token for it (README, Deploying)\n`
      + `Home now serves ${m.now}. annai.guide keeps what Cloudflare has, as long as it points there.\n`
      + works(m),
    calls: ['sync ', 'sync ', 'sync ', ...RESTARTS],
  });
  assert.deepEqual([m.site.asked, m.relay.asked.length], [0, 4]);
  // The relay down after it: such a release ends with code 3 as well.
  m.relay.instead = () => ({ status: 502 });
  const down = await m.release(m.now);
  assert.deepEqual([down.code, down.stderr], [3, `${m.relay.address} gives no key: 502\n${relayFailed(m, 'Home serves')}`]);
});

test('with a token, the release goes up from its own folder before home switches to it, and the token shows nowhere', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  // What goes up is the release's own files, whatever the checkout's have become since.
  for (const f of OURS) await writeFile(join(m.repo, f), `${f} as edited in the checkout`);
  const r = await m.release(m.now);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.calls, ['sync ', 'sync ', ...upload(m, m.now, 'before'), 'sync ', ...RESTARTS]);
  for (const f of OURS) assert.equal(await readFile(join(m.folder(m.now), f), 'utf8'), `${f} as committed`);
  assert.equal(r.current, `releases/${m.now}`);
  assert.equal(r.stdout, `${served(m, m.now)}`);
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
  assert.deepEqual([r.code, r.stderr, r.stdout], [0, '', `${served(m, m.now)}`]);
  assert.deepEqual(r.calls.slice(-9), [...RESTARTS, 'sleep 5', 'sleep 10', 'sleep 15', 'sleep 30']);
  assert.deepEqual([...home], [`releases/${m.now}`]);
  // Every time the site was asked, the release had said it was asking, and nothing of what it found yet.
  assert.deepEqual([...said], [asking(m.now)]);
});

test('a site that still differs after a minute is said to: what differs, that nothing was undone, and what to do', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  m.site.late = Infinity;
  const r = await m.release(m.now);
  // The relay is asked all the same.
  assert.deepEqual([r.code, r.stdout, r.current], [3, `${asking(m.now)}${works(m)}`, `releases/${m.now}`]);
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
  assert.deepEqual([r.code, r.stderr, r.stdout], [0, '', `${served(m, m.now)}`]);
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
  assert.deepEqual([home.code, home.stdout, home.stderr, home.current], [3, `${asking(m.now)}${works(m)}`, `${serves(m, 'an unnamed server')}${unchecked}`, `releases/${m.now}`]);
  assert.equal(slept(home.calls), 60);
  m.site.by = (path) => (path === '/shell.json' ? 'nginx' : 'cloudflare');
  const mixed = await m.release(m.now);
  // The look before the upload is no check of it either, and says only that.
  const goesOn = 'What annai.guide served before this upload was not checked, and the release goes on: ';
  assert.deepEqual([mixed.code, mixed.stdout, mixed.stderr], [3, `${asking(m.now)}${works(m)}`, `${goesOn}${serves(m, 'cloudflare and nginx')}${serves(m, 'cloudflare and nginx')}${unchecked}`]);
  m.site.late = Infinity;
  const other = await m.release(m.now);
  assert.equal(other.code, 3);
  assert.ok(other.stderr.endsWith(`differs from this release in 1 place(s) (answered by cloudflare and nginx)\n${unchecked}`), other.stderr);
  // No answer at all.
  await m.site.close();
  const none = await m.release(m.now);
  assert.deepEqual([none.code, none.stdout], [3, `${asking(m.now)}${works(m)}`]);
  assert.ok(none.stderr.startsWith(`${goesOn}${m.site.address} could not be checked: `) && none.stderr.endsWith(unchecked), none.stderr);
  assert.ok(none.calls.some((c) => c.startsWith('wrangler deploy')), 'no answer before the upload stops nothing');
  assert.equal(slept(none.calls), 5 + 60);
});

test('before an upload the site is asked whether it still serves the release before: when it does, or has the new one already, nothing is said; anything else is listed, and said again at the end', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.release(m.older);
  const fine = [0, '', `${served(m, m.now)}`];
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
  assert.equal(r.stdout, `${served(m, m.older)}`);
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
  assert.deepEqual([r.code, r.stdout, r.current, m.site.asked], [3, `${asking(m.now)}${works(m)}`, `releases/${m.now}`, 0]);
  assert.equal(r.stderr, `What annai.guide served before this upload was not checked, and the release goes on: ${hung}${hung}`
    + `What Cloudflare serves was not checked: the look above doesn't say that every answer was Cloudflare's. Cloudflare took the upload and home serves ${m.now}.\n`
    + `Look again later: ${lookAgain(m, m.now)}\n`);
  const looks = r.calls.filter((c) => c.startsWith('timeout '));
  assert.ok(looks.length === 7 && looks.every((c) => c.startsWith('timeout 60 node ')), looks.join('\n'));
  assert.ok(r.calls.some((c) => c.startsWith('wrangler deploy')), 'a look that hung before the upload stops nothing');
});

test('an upload that fails stops the release with home and the small server as they were, and says how to go on', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  m.git('config', 'annai.relayHost', HOST);
  const failed = await m.release(m.now, { WRANGLER_EXIT: '1' });
  assert.equal(failed.code, 1);
  assert.equal(failed.stderr, `The upload to Cloudflare failed. Home still serves before; Cloudflare may already have ${m.now}: release again, or release before to put both back.\n`
    + `To release at home alone (Cloudflare keeps what it has): git -C ${m.repo} config --unset annai.cloudflareTokenFile\n`
    + `To upload again afterwards: git -C ${m.repo} config annai.cloudflareTokenFile '${m.tokenFile}'\n`);
  assert.equal(failed.current, 'releases/before');
  assert.ok(!failed.calls.some((c) => /^(?:systemctl|rsync|ssh)/.test(c)));
  assert.deepEqual([m.site.asked, m.relay.asked], [0, []]);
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
    assert.deepEqual([r.code, r.stderr, r.stdout, r.current], [0, '', served(m, c), `releases/${c}`], c);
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

test('the relay is asked once home has the release, and one lost answer is asked again', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  /** @type {Set<string>} */
  const home = new Set();
  // As behind a proxy whose relay is still starting.
  m.relay.instead = () => {
    home.add(readlinkSync(join(m.deploy, 'current')));
    return m.relay.asked.length === 1 ? { status: 502 } : null;
  };
  const r = await m.release(m.now);
  assert.deepEqual([r.code, r.stderr, r.stdout, slept(r.calls)], [0, '', served(m, m.now), 5]);
  assert.deepEqual([...home], [`releases/${m.now}`]);
});

test('a relay that does not pass its check ends the release with code 3: what is wrong, that nothing was undone, and what to do; the site\'s own words stay', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.release(m.older);
  m.relay.instead = (line) => (line.startsWith('DELETE') ? { status: 500 } : null);
  const failed = `${m.relay.address} keeps a reminder but doesn't call it off: 500\n${relayFailed(m)}`;
  const r = await m.release(m.now);
  assert.deepEqual([r.code, r.stderr, r.current, slept(r.calls)], [3, failed, `releases/${m.now}`, 5]);
  assert.equal(r.stdout, `${asking(m.now)}${serves(m, 'cloudflare')}annai.guide now serves ${m.now}, checked\n`);
  // With the site wrong as well, and before the upload too: each is said, and what came before the upload last.
  await rm(join(m.dir, 'uploaded'));
  await symlink(m.folder(m.older), join(m.dir, 'uploaded'));
  m.site.late = Infinity;
  const both = await m.release(m.now);
  assert.deepEqual([both.code, both.stdout], [3, asking(m.now)]);
  assert.match(both.stderr, /annai\.guide still differs from [^]* did not pass its check, [^]*\nannai\.guide did not serve \w+ before this upload, [^\n]*\n$/);
  // Nobody at the address at all: the relay could not be checked, and nothing sends the operator back to an earlier release.
  m.site.late = 0;
  await m.relay.close();
  const gone = await m.release(m.now);
  assert.deepEqual([gone.code, slept(gone.calls)], [3, 5]);
  assert.equal(gone.stderr, relayUnchecked(m));
});

/** What a release says of a relay it leaves alone at home. */
const LEFT = 'annai-relay is disabled at home: not restarted\n';

test('home\'s units: a disabled one is left alone, running or stopped, and the release says so, whatever ends it; the other is restarted', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.setUnit('annai-site', 'stopped', 'yes');
  await m.setUnit('annai-relay', 'stopped', 'no');
  const r = await m.release(m.now);
  assert.deepEqual([r.code, r.stderr, await m.unit('annai-site'), await m.unit('annai-relay')], [0, '', 'running', 'stopped']);
  assert.ok(r.stdout.startsWith(`${LEFT}Asking `), r.stdout);
  // Going back past the way back, with a folder of reminders still there: a restart, or the start that a failure brings, would send them.
  for (const env of [{ WRANGLER_EXIT: '1' }, {}]) {
    await waiting(m);
    const back = await m.release(m.older, env);
    assert.deepEqual([back.code, await m.unit('annai-relay'), back.stdout.includes(LEFT)], [env.WRANGLER_EXIT ? 1 : 0,'stopped', true], back.stderr);
    assert.ok(!back.stderr.includes(AGAIN));
  }
  await m.release(m.now);
  await m.setUnit('annai-relay', 'running', 'no');
  const running = await m.release(m.now);
  assert.deepEqual([running.code, running.calls.includes('systemctl restart annai-relay'), running.stdout.includes(LEFT)], [0, false, true]);
  // The way back stops it to move the files, and it stays stopped: asking the relay travellers use then says whether that is a failure.
  await waiting(m);
  m.relay.instead = () => ({ status: 502 });
  const stopped = await m.release(m.older);
  assert.deepEqual([stopped.code, await m.unit('annai-relay'), stopped.stdout.includes(LEFT)], [3, 'stopped', true], stopped.stderr);
});

test('a unit systemctl can\'t answer for is not taken for disabled: it is restarted, and after the way back started again', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.setUnit('annai-site', 'stopped', 'no answer');
  await m.setUnit('annai-relay', 'stopped', 'no answer');
  const r = await m.release(m.now);
  assert.deepEqual([r.code, await m.unit('annai-site'), await m.unit('annai-relay')], [0, 'running', 'running'], r.stderr);
  assert.match(r.stderr, /Failed to connect to bus/);
  await waiting(m);
  const back = await m.release(m.older, { WRANGLER_EXIT: '1' });
  assert.deepEqual([back.code, await m.unit('annai-relay')], [1, 'running'], back.stderr);
  assert.ok(back.stderr.endsWith(AGAIN), back.stderr);
});

test('the relay is restarted first: a site that won\'t restart fails the release aloud, and leaves no relay on the old code; so does a relay that won\'t', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.setUnit('annai-relay', 'stopped', 'yes');
  await m.breakUnit('annai-site');
  const r = await m.release(m.now);
  assert.deepEqual([r.code, r.stderr, r.current, await m.unit('annai-relay')], [1, 'Job for annai-site.service failed.\n', `releases/${m.now}`, 'running']);
  await m.breakUnit('annai-relay');
  const relay = await m.release(m.now);
  assert.deepEqual([relay.code, relay.stderr], [1, 'Job for annai-relay.service failed.\n']);
});

test('after the way back, a relay that won\'t start again is not said to be started', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.release(m.now);
  await waiting(m);
  await m.breakUnit('annai-relay');
  const r = await m.release(m.older, { WRANGLER_EXIT: '1' });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.endsWith('Job for annai-relay.service failed.\n'), r.stderr);
  assert.ok(!r.stderr.includes(AGAIN), r.stderr);
});

test('a disabled site is left alone too, and the release says so', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  await m.setUnit('annai-site', 'stopped', 'no');
  const r = await m.release(m.now);
  assert.deepEqual([r.code, await m.unit('annai-site'), r.calls.includes('systemctl restart annai-site')], [0, 'stopped', false]);
  assert.ok(r.stdout.startsWith('annai-site is disabled at home: not restarted\nAsking '), r.stdout);
});

test('with no token and nobody at the relay\'s address, the release ends with code 3, and says nothing of an upload', async (t) => {
  const m = await standInMachine(t);
  await m.relay.close();
  const r = await m.release(m.now);
  assert.deepEqual([r.code, r.stderr], [3, relayUnchecked(m, 'Home serves')]);
});

/** The calls that bring a relay to the small server, there and here; ssh's without the command it is told. @param {string[]} calls */
const serverCalls = (calls) => calls.filter((c) => /^(?:rsync|ssh|there:) /.test(c)).map((c) => (c.startsWith('ssh ') ? c.slice(0, c.indexOf(' [sync ')) : c));
const OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=10', '-o', 'ControlPath=none'];
/** A program and its arguments as standInApart logs them. @param {string} name @param {string[]} args */
const apart = (name, ...args) => `${name} ${args.map((a) => `[${a}]`).join(' ')}`;
/** What they are for a release that gets there. @param {{ folder: (c: string) => string, server: string }} m @param {string} c */
const brought = (m, c) => [
  apart('rsync', '-ac', '--delete-after', '--delay-updates', '--timeout=20', '-e', ['ssh', ...OPTIONS].join(' '), `${m.folder(c)}/relay`, `${m.folder(c)}/package.json`, `${HOST}:${m.server}/`),
  apart('ssh', ...OPTIONS, '-n', HOST), 'there: sync ', 'there: systemctl is-enabled annai-relay', 'there: systemctl restart annai-relay',
];
const DISABLED_THERE = 'annai-relay is disabled there: not restarted\n';
/** The relay's program on the small server. @param {{ server: string }} m */
const program = (m) => readFile(join(m.server, 'relay/serve.mjs'), 'utf8');
/** The names and bytes of a folder's files, but for what a cut rsync keeps aside. @param {string} folder */
async function files(folder) {
  /** @type {Record<string, string>} */
  const found = {};
  for (const e of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const path = join(e.parentPath, e.name).slice(folder.length + 1);
    if (e.isFile() && !path.split('/').includes('.~tmp~')) found[path] = await readFile(join(folder, path), 'utf8');
  }
  return found;
}
/** What a release brings the small server: its relay and package.json. @param {{ folder: (c: string) => string }} m @param {string} c */
const sent = async (m, c) => Object.fromEntries(Object.entries(await files(m.folder(c))).filter(([path]) => path.startsWith('relay/') || path === 'package.json'));

test('with a small server named, the relay goes there once home has the release and is restarted, and only then do the looks begin', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  m.git('config', 'annai.relayHost', HOST);
  const soFar = () => serverCalls(readFileSync(m.log, 'utf8').split('\n'));
  /** What had been done when the site, and then the relay, was first asked. @type {string[][]} */
  const before = [];
  m.site.by = () => { before[0] ??= soFar(); return 'cloudflare'; };
  m.relay.instead = () => { before[1] ??= soFar(); return null; };
  const r = await m.release(m.now);
  assert.deepEqual([r.code, r.stderr, r.stdout, r.current], [0, '', `The relay on ${HOST} now has ${m.now}'s\n${served(m, m.now)}`, `releases/${m.now}`]);
  assert.deepEqual(r.calls.filter((c) => !/^(?:ssh|there:) /.test(c)), ['sync ', 'sync ', ...upload(m, m.now, 'before'), 'sync ', ...RESTARTS, brought(m, m.now)[0]]);
  assert.deepEqual(before, [brought(m, m.now), brought(m, m.now)]);
  assert.deepEqual([(await readdir(m.server)).sort(), await files(m.server)], [['package.json', 'relay'], await sent(m, m.now)]);
});

test('a copy cut short leaves every old file on the small server, and the same release again brings it whole, without the file it no longer has', { skip: !hasRsync && 'rsync is not installed' }, async (t) => {
  const m = await standInMachine(t);
  await ownRsync(m.dir);
  m.git('config', 'annai.relayHost', HOST);
  // Files large enough that the connection ends between them: the cut comes after the first has arrived whole, in the second.
  const old = await m.commit({ 'relay/a.mjs': 'a'.repeat(100_000), 'relay/b.mjs': 'a'.repeat(100_000), 'relay/gone.mjs': '// dropped by the next' }, 'large files');
  assert.equal((await m.release(old)).code, 0);
  const held = await files(m.server);
  assert.deepEqual(held, await sent(m, old));
  m.git('rm', '-q', 'relay/gone.mjs');
  const next = await m.commit({ 'relay/a.mjs': 'b'.repeat(100_000), 'relay/b.mjs': 'b'.repeat(100_000) }, 'other files');
  const r = await m.release(next, { CUT: '130000' });
  assert.deepEqual([r.code, r.calls.some((c) => c.startsWith('ssh '))], [3, false], r.stderr);
  // The far end of this copy writes to the release's stderr itself, so a line of rsync's can come after the release's words.
  assert.equal(r.stderr.replace(/^rsync.*\n/gm, ''), `The relay was not copied whole to ${HOST}, and was not restarted there. To try again, release ${next} again.\n`);
  assert.deepEqual(await files(m.server), held);
  const again = await m.release(next);
  assert.equal(again.code, 0, again.stderr);
  assert.deepEqual([await files(m.server), await readdir(join(m.server, 'relay'))], [await sent(m, next), Object.keys(await sent(m, next)).filter((p) => p.startsWith('relay/')).map((p) => p.slice(6)).sort()]);
});

test('a relay that is disabled on the small server gets the release\'s files and is not restarted, the release says so, and ends with code 0', async (t) => {
  const m = await standInMachine(t);
  m.git('config', 'annai.relayHost', HOST);
  await m.setThere('disabled');
  const r = await m.release(m.now);
  assert.deepEqual([r.code, r.stderr, serverCalls(r.calls), await files(m.server)], [0, '', brought(m, m.now).slice(0, 4), await sent(m, m.now)]);
  assert.equal(r.stdout, `Not uploaded to Cloudflare: this machine names no token for it (README, Deploying)\n${DISABLED_THERE}The relay on ${HOST} now has ${m.now}'s\n`
    + `Home now serves ${m.now}. annai.guide keeps what Cloudflare has, as long as it points there.\n${works(m)}`);
});

test('a small server with no unit for the relay is not passed over: the restart fails, the release says so and ends with code 3', async (t) => {
  const m = await standInMachine(t);
  m.git('config', 'annai.relayHost', HOST);
  await m.setThere('not there');
  const r = await m.release(m.now);
  assert.deepEqual([r.code, serverCalls(r.calls)], [3, brought(m, m.now)]);
  assert.equal(r.stderr, `Failed to get unit file state for annai-relay.service: No such file or directory\nFailed to restart annai-relay.service: Unit annai-relay.service not found.\n`
    + `The relay was copied to ${HOST}, but not seen to restart there: it may run ${m.now}'s, the one it had, or not run at all. Look: ssh ${HOST} systemctl status annai-relay. To try again, release ${m.now} again.\n`);
});

test('with no token named, the relay goes to the small server all the same, and home\'s disabled one is left alone', async (t) => {
  const m = await standInMachine(t);
  m.git('config', 'annai.relayHost', HOST);
  await m.setUnit('annai-relay', 'stopped', 'no');
  const r = await m.release(m.now);
  assert.deepEqual([r.code, r.stderr, await m.unit('annai-relay'), serverCalls(r.calls)], [0, '', 'stopped', brought(m, m.now)]);
  assert.equal(r.stdout, `Not uploaded to Cloudflare: this machine names no token for it (README, Deploying)\n${LEFT}The relay on ${HOST} now has ${m.now}'s\n`
    + `Home now serves ${m.now}. annai.guide keeps what Cloudflare has, as long as it points there.\n${works(m)}`);
});

test('a small server that can\'t be reached, a connection lost before the restart, a relay that won\'t start: the site is out all the same and looked at, the release says what the server may run, and ends with code 3', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  m.git('config', 'annai.relayHost', HOST);
  const notCopied = (/** @type {string} */ c) => `The relay was not copied whole to ${HOST}, and was not restarted there. To try again, release ${c} again.\n`;
  const notSeen = (/** @type {string} */ c) => `The relay was copied to ${HOST}, but not seen to restart there: it may run ${c}'s, the one it had, or not run at all. Look: ssh ${HOST} systemctl status annai-relay. To try again, release ${c} again.\n`;
  const next = await m.commit({ 'relay/serve.mjs': '// the next relay' }, 'the next');
  /** @type {[string, (c: string) => string, number, string][]} What SERVER says, the release's words, how many calls were made, the program in the folder after. */
  const cases = [
    ['gone', (c) => `${NO_ROUTE}\n${notCopied(c)}`, 1, '// the relay'],
    ['lost', (c) => `${NO_ROUTE}\n${notSeen(c)}`, 2, '// the next relay'],
    ['no start', (c) => `Job for annai-relay.service failed.\n${notSeen(c)}`, 5, '// the next relay'],
  ];
  for (const [what, words, calls, there] of cases) {
    assert.equal((await m.release(m.now)).code, 0, what);
    const r = await m.release(next, { SERVER: what });
    assert.deepEqual([r.code, r.stderr, r.stdout, r.current], [3, words(next), served(m, next), `releases/${next}`], what);
    assert.deepEqual([serverCalls(r.calls), await program(m)], [brought(m, next).slice(0, calls), there], what);
    // The same release again brings it whole, whatever the failed one left there.
    const again = await m.release(next);
    assert.deepEqual([again.code, await files(m.server)], [0, await sent(m, next)], what);
  }
  // With the site and the relay's address wrong too, each is said, in the order it was found, and there is one exit code.
  m.site.late = Infinity;
  m.relay.instead = () => ({ status: 502 });
  const all = await m.release(next, { SERVER: 'gone' });
  assert.deepEqual([all.code, all.stdout], [3, asking(next)]);
  assert.match(all.stderr, /\nssh: [^\n]*\nThe relay was not copied whole to [^]*\nannai\.guide still differs from[^]* did not pass its check, /);
});

test('a release with no relay/way-back.mjs leaves the small server\'s relay as it is, and says so', async (t) => {
  const m = await standInMachine(t);
  await m.nameToken();
  m.git('config', 'annai.relayHost', HOST);
  await m.release(m.now);
  const r = await m.release(m.older);
  assert.deepEqual([r.code, r.stderr, serverCalls(r.calls), await program(m)], [0, '', [], '// the relay']);
  assert.equal(r.stdout, `${m.older} has no relay/way-back.mjs: the relay on ${HOST} stays as it is\n${served(m, m.older)}`);
});

/** The relay's state folder as a release with the way back leaves it, made up: a file for each of two phones, a reminder waiting for each. @param {{ state: string }} m */
async function waiting(m) {
  await mkdir(join(m.state, 'relay.json.d'), { recursive: true });
  for (const n of ['phone1', 'phone2']) await writeFile(join(m.state, 'relay.json.d', `${n}.json`), JSON.stringify({ data: { [`m:${n}`]: { id: n } }, alarm: 1 }));
}
/** What a release said and did to the relay. @param {string[]} calls */
const relayCalls = (calls) => calls.filter((c) => c.startsWith('systemctl '));
const STOPPED = 'systemctl stop annai-relay';
const STARTED = ['systemctl is-enabled annai-relay', 'systemctl start annai-relay'];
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
  assert.deepEqual(back.calls, ['sync ', 'sync ', STOPPED, ...upload(m, m.older, m.now), 'sync ', ...RESTARTS]);
  assert.equal(await m.unit('annai-relay'), 'running');
  const [file, aside] = (await readdir(m.state)).sort();
  assert.match(aside, /^relay\.json\.d\.before-way-back-\d+$/);
  const { objects } = JSON.parse(await readFile(join(m.state, file), 'utf8'));
  assert.deepEqual([file, Object.keys(objects).sort()], ['relay.json', ['phone1', 'phone2']]);
  assert.equal(back.stdout, `${m.older} has no relay/way-back.mjs: stopping the relay to put the reminders waiting back into relay.json, with the way back of the release being left\n`
    + `2 phones, 2 reminders waiting, now in ${m.state}/relay.json. The folder is set aside as ${m.state}/${aside}.\n`
    + `${served(m, m.older)}`);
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
  assert.deepEqual(r.calls, ['sync ', 'sync ', STOPPED, ...STARTED]);
  assert.equal(await m.unit('annai-relay'), 'running');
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
    assert.deepEqual([r.code, r.current, relayCalls(r.calls)], [1, `releases/${m.now}`, [STOPPED, ...STARTED]], name);
    assert.equal(await m.unit('annai-relay'), 'running', name);
    assert.ok(r.stderr.endsWith(AGAIN), `${name}: ${r.stderr}`);
  }
});

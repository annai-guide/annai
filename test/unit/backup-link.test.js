// Backups over a link that breaks: a request nobody answers, one that is lost, a slow one. Each kind of place is annai's own plugin,
// run by annai's plugin host, against its stand-in server; the link between them does what a test tells it.
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { relative, join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, ensureBaseScopes, createTrip, ME, SYS } from '../../src/core/scopes.js';
import { Registry } from '../../src/core/registry.js';
import { PluginHost } from '../../src/core/plugins.js';
import { createBackups, holdWords } from '../../src/core/backup.js';
import { peekArchive } from '../../src/core/archive.js';
import { readZip } from '../../src/core/zip.js';
import { QUIET_MS } from '../../src/core/answer.js';
import { sendMs } from '../../src/core/llm/uploads.js';
import { TargetError } from '../../src/core/storage-types.js';
import { startGitHub } from '../fakes/github.js';
import { startForgejo } from '../fakes/forgejo.js';
import { startGitLab, PROJECT, TOKEN as LAB_TOKEN } from '../fakes/gitlab.js';
import { startS3, ACCESS, SECRET } from '../fakes/s3.js';
import { startWebDAV, USER, PASSWORD } from '../fakes/webdav.js';
import { dead, watch, turns, fakeTimeouts } from './dead-kit.js';
import { memoryPlace, memoryFilePlace, device, placeOn, until } from './backup-kit.js';
import { asBrowsers, notFollowed } from '../fakes/browser-fetch.js';

const REPO = 'me/annai-backup';
/** @typedef {{ start: () => Promise<any>, place: (s: any) => { config: Record<string, string>, secret: Record<string, string> } }} Kind */
/** annai's five kinds of place, each with its stand-in. @type {Record<string, Kind>} */
const KINDS = {
  github: { start: () => startGitHub({ repos: { [REPO]: { files: { 'README.md': 'mine' } } } }), place: (s) => ({ config: { repo: REPO, api: s.origin }, secret: { token: s.token } }) },
  forgejo: { start: () => startForgejo({ repos: { [REPO]: {} } }), place: (s) => ({ config: { server: s.origin, owner: 'me', repo: 'annai-backup' }, secret: { token: s.token } }) },
  gitlab: { start: () => startGitLab(), place: (s) => ({ config: { project: `${s.origin}/${PROJECT}` }, secret: { token: LAB_TOKEN } }) },
  s3: { start: () => startS3({ buckets: ['trips'] }), place: (s) => ({ config: { endpoint: s.origin, region: 'us-east-1', bucket: 'trips' }, secret: { accessKeyId: ACCESS, secretAccessKey: SECRET } }) },
  webdav: { start: () => startWebDAV({ folders: ['/dav/', '/dav/annai/'] }), place: (s) => ({ config: { url: `${s.origin}/dav/annai`, user: USER }, secret: { password: PASSWORD } }) },
};

/**
 * The link: asked, what was asked for since the last clear; rule, what becomes of the n-th of them (from 1): it arrives, it is lost at
 * once, it arrives and its answer is lost (unheard), nothing ever answers it, its answer stops after its first part, or names another address
 * (moved), or it is answered as a file written over is (over, a 204); or it breaks with half of its body there, and the server keeps that (half: rclone 1.71's WebDAV does and lists it as a whole file, seen
 * 2026-12-26).
 */
function link() {
  const l = {
    /** @type {string[]} */
    asked: [],
    /** @type {(n: number, what: string) => 'arrives' | 'lost' | 'unheard' | 'never' | 'stalls' | 'moved' | 'over' | 'half'} */
    rule: () => 'arrives',
    /** What each request waits for before it goes on. @type {() => Promise<void> | void} */
    pace: () => {},
    /** Requests waiting for what only the fake clock brings: a dead one for its limit, a paced one for its turn. */
    hanging: 0,
    /** Requests the server is answering. */
    answering: 0,
    fetch: async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
      const what = `${init?.method ?? 'GET'} ${new URL(url).pathname}`;
      const how = l.rule(l.asked.push(what), what);
      const paced = l.pace();
      if (paced) {
        l.hanging++;
        await paced;
        l.hanging--;
      }
      // Answers come as a browser hands them on: a 204 with a body, and a redirect not followed with a status of 0 (asBrowsers, notFollowed).
      if (how === 'arrives') {
        l.answering++;
        try {
          return asBrowsers(await fetch(url, init));
        } finally {
          l.answering--;
        }
      }
      if (how === 'moved') return init?.redirect === 'manual' ? notFollowed() : new Response(null, { status: 308 });
      if (how === 'unheard' || how === 'over') await (await fetch(url, init)).arrayBuffer();
      if (how === 'over') return asBrowsers(new Response(null, { status: 204 }));
      const body = /** @type {Blob} */ (init?.body);
      if (how === 'half') await (await fetch(url, { ...init, body: body.slice(0, body.size / 2) })).arrayBuffer();
      if (how === 'lost' || how === 'unheard' || how === 'half') throw new TypeError('Failed to fetch');
      l.hanging++;
      init?.signal?.addEventListener('abort', () => l.hanging--, { once: true });
      return dead(init, how === 'never' ? 'never' : 'headers');
    },
  };
  return l;
}

/** A phone with one place of a kind, tested, its stand-in and the link to it. @param {string} kind */
async function phoneOn(kind) {
  const dir = new URL(`../../plugins-official/storage-${kind}/`, import.meta.url);
  const served = `/plugins/storage-${kind}/`;
  /** @type {any[]} */
  const logged = [];
  const registry = new Registry({ log: (ev) => { logged.push(ev); } });
  const store = createMemoryStore();
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  /** @type {Map<string, Uint8Array>} */
  const files = new Map();
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const name = relative(fileURLToPath(dir), join(e.parentPath, e.name));
    files.set(name, new Uint8Array(await readFile(new URL(name, dir))));
  }
  const host = new PluginHost({ registry, workspace: ws, importModule: (url) => import(url.startsWith(served) ? new URL(url.slice(served.length), dir).href : url) });
  const l = link();
  host.connect({ fetch: l.fetch });
  await host.install(files, { source: 'official' });
  await host.start(`storage-${kind}`);
  const backups = createBackups({ store, ws, registry, plugins: host, app: 'test', label: 'iPhone', noun: 'phone' });
  const trip = await createTrip(ws, { title: 'Big Sur' });
  await ws.write(trip, '/notes/bixby.md', 'Bixby Bridge, 1932', { author: 'user' });
  await ws.write(trip, '/files/gate.jpg', new Uint8Array(3000).fill(0), { author: 'user' });
  const server = await KINDS[kind].start();
  const id = await backups.add(kind);
  await backups.update(id, KINDS[kind].place(server));
  await backups.check(id);
  let n = 0;
  return {
    backups, id, link: l, server, logged, store, registry, ws,
    hold: async () => /** @type {any} */ ((await backups.get(id))?.hold),
    /** Something new to back up, a photo's worth of bytes that isn't text among it. */
    change: async () => {
      n++;
      await ws.write(trip, `/files/p${n}.jpg`, new Uint8Array([0, ...crypto.getRandomValues(new Uint8Array(500))]), { author: 'user' });
    },
  };
}

/** A server's silence, and ten seconds more: the few KB of these requests take less to go up. */
const QUIET = QUIET_MS + 10_000;

/**
 * Lets the fake clock run on, a stretch at a time, until the work is over or the time is; how long it took. A stretch goes by only once nothing else can
 * happen: a request of the link hangs and none is being answered (a count, not a sleep, which a loaded host outlasts).
 * @param {import('node:test').TestContext} t @param {ReturnType<typeof link>} l @param {{ state: string }} w @param {number} ms
 */
async function wait(t, l, w, ms, step = QUIET) {
  let at = 0;
  for (;;) {
    await new Promise(setImmediate); // what the last stretch ended goes on first
    await turns(() => w.state !== 'pending' || (l.hanging > 0 && !l.answering));
    if (w.state !== 'pending' || at >= ms) return at;
    t.mock.timers.tick(step);
    at += step;
  }
}

for (const kind of Object.keys(KINDS)) {
  test(`${kind}: a request nobody answers ends, whichever of a backup's it is, and the next backup goes ahead`, { timeout: 60_000 }, async (t) => {
    const p = await phoneOn(kind);
    try {
      // Kept one of, with one there: each whole-file backup after it has an older one to delete, and the deletion has its turn.
      await p.backups.update(p.id, { keep: 1 });
      await p.backups.backUp(p.id);
      fakeTimeouts(t);
      for (let from = 1; ; from++) {
        await p.change();
        p.link.asked.length = 0;
        p.link.rule = (n) => (n >= from ? 'never' : 'arrives');
        const w = watch(p.backups.backUp(p.id, { reason: 'auto' }));
        await turns(() => w.state !== 'pending' || p.link.asked.length >= from);
        // The first ask, and the one more that a request which can be repeated gets; Forgejo's upload, which can't, and two asks whether it still answers.
        const took = await wait(t, p.link, w, 4 * QUIET);
        if (p.link.asked.length < from) {
          assert.ok(from > 2, 'every request of a backup had its turn');
          break;
        }
        const which = `from request ${from}, ${p.link.asked[from - 1]}`;
        // After a whole file is up, what is left is the clean-up: the backup counts.
        if (w.state === 'done') assert.match(p.link.asked[from - 1], /^(GET|DELETE|PROPFIND) /, which);
        else {
          assert.equal(w.state, 'failed', which);
          assert.equal((await p.hold()).retryAt - (await p.hold()).at, 15 * 60_000, `${which}: ${JSON.stringify(await p.hold())}`);
        }
        assert.ok(took <= (kind === 'forgejo' ? 3 : 2) * QUIET, `${which}: ${took} ms`);
        assert.deepEqual(p.backups.running(), [], which);
        p.link.rule = () => 'arrives';
        const next = watch(p.backups.backUp(p.id));
        await turns(() => next.state !== 'pending');
        assert.equal(next.state, 'done', `${which}: ${next.error}`);
        assert.equal(await p.hold(), null, which);
      }
      assert.deepEqual(p.logged, [], 'the plugin is blamed for nothing');
    } finally {
      await p.server.stop();
    }
  });

  test(`${kind}: a request that is lost once is asked once more, wherever a second one can do no harm`, { timeout: 60_000 }, async () => {
    // On the way there, or on the way back: then the server has done it.
    for (const how of /** @type {const} */ (['lost', 'unheard'])) {
      const p = await phoneOn(kind);
      try {
        /** @type {string[]} */
        const ended = [];
        for (let from = 1; ; from++) {
          await p.change();
          p.link.asked.length = 0;
          p.link.rule = (n) => (n === from ? how : 'arrives');
          const ok = await p.backups.backUp(p.id).then(() => true, () => false);
          if (p.link.asked.length < from) {
            assert.ok(from > 2, 'every request of a backup had its turn');
            break;
          }
          if (!ok) {
            ended.push(p.link.asked[from - 1].split(' ')[0]);
            assert.ok(!(await p.hold()).needsYou, `${how}: no card for a request the link lost: ${JSON.stringify(await p.hold())}`);
          }
          p.link.rule = () => 'arrives';
          await p.backups.backUp(p.id);
          assert.equal(await p.hold(), null);
        }
        const pruned = await p.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(SYS, { types: ['backup.error'] }));
        assert.deepEqual(pruned.filter((/** @type {any} */ e) => e.data.kind === 'prune'), [], `${how}: a lost deletion is asked once more`);
        // A whole file goes up once in a try: a second one would send all of it again. A commit Forgejo made is seen as the branch having moved.
        assert.deepEqual(ended, { github: [], forgejo: how === 'lost' ? [] : ['POST'], gitlab: ['PUT'], s3: ['PUT'], webdav: ['PUT'] }[kind], how);
      } finally {
        await p.server.stop();
      }
    }
  });
}

test("Forgejo: a commit that landed though its answer, or annai's look at the branch after it, was lost is sent nothing again, and is told as the link's failure", async () => {
  for (const lost of ['its answer', 'the look after it']) {
    const p = await phoneOn('forgejo');
    try {
      await p.backups.backUp(p.id);
      await p.change();
      const commits = p.server.commits(REPO).length;
      p.link.asked.length = 0;
      let up = false;
      p.link.rule = (_, what) => {
        if (up) return lost === 'its answer' ? 'arrives' : 'lost'; // the link is gone from there on
        up = what.startsWith('POST');
        return up && lost === 'its answer' ? 'unheard' : 'arrives';
      };
      await assert.rejects(p.backups.backUp(p.id, { reason: 'auto' }), (/** @type {any} */ e) => /annai couldn't reach/.test(e.message), lost);
      const hold = await p.hold();
      assert.deepEqual([p.link.asked.filter((x) => x.startsWith('POST')).length, p.server.commits(REPO).length - commits, hold.needsYou, hold.retryAt - hold.at], [1, 1, false, 15 * 60_000], lost);
      // The next try builds on it, and sends none of its files again.
      const [landed] = p.server.commits(REPO);
      p.link.rule = () => 'arrives';
      await p.backups.backUp(p.id);
      assert.deepEqual([await p.hold(), p.server.commits(REPO)[0].parents], [null, [landed.sha]], lost);
      const [first, again] = p.server.log.filter((/** @type {any} */ l) => l.method === 'POST').slice(-2).map((/** @type {any} */ l) => JSON.parse(l.body).files.map((/** @type {any} */ f) => f.path));
      const photo = first.find((/** @type {string} */ x) => x.endsWith('/files/p1.jpg'));
      assert.deepEqual([Boolean(photo), again.includes(photo)], [true, false], lost);
    } finally {
      await p.server.stop();
    }
  }
});

for (const kind of ['s3', 'webdav']) {
  test(`${kind}: Save and test at a server that says nothing says just that, never that browser access is missing`, async (t) => {
    const p = await phoneOn(kind);
    try {
      fakeTimeouts(t);
      p.link.rule = () => 'never';
      const w = watch(p.backups.check(p.id));
      await wait(t, p.link, w, 3 * QUIET_MS);
      assert.equal(w.state, 'failed');
      assert.match(String(w.error?.message), / stopped answering: nothing came for 20 seconds\.$/);
    } finally {
      await p.server.stop();
    }
  });
}

test('a whole file has the time its bytes take on the slowest link annai allows for, and ends after it', async (t) => {
  const p = await phoneOn('webdav');
  try {
    fakeTimeouts(t);
    // A megabyte that doesn't compress, so that its time (114 s) is told from any short one.
    const noise = new Uint8Array(1_000_000);
    for (let at = 0; at < noise.length; at += 65_536) crypto.getRandomValues(noise.subarray(at, at + 65_536));
    await p.ws.write(ME, '/files/big.jpg', noise, { author: 'user' });
    p.link.rule = (_, what) => (what.startsWith('PUT') ? 'never' : 'arrives');
    const w = watch(p.backups.backUp(p.id, { reason: 'auto' }));
    await turns(() => p.link.asked.some((x) => x.startsWith('PUT')));
    t.mock.timers.tick(QUIET_MS + sendMs(1_000_000) - 1);
    await turns(() => w.state !== 'pending', 50);
    assert.equal(w.state, 'pending', 'its bytes may still be going up');
    t.mock.timers.tick(sendMs(100_000)); // the zip and the rest add well under a tenth
    await turns(() => w.state !== 'pending');
    assert.equal(w.state, 'failed');
    assert.equal(p.link.asked.filter((x) => x.startsWith('PUT')).length, 1, 'never a second time in the same try');
  } finally {
    await p.server.stop();
  }
  // 25 MB, what goes without asking on a connection the browser doesn't name: 49 minutes and 56 seconds, and the 20 s of any request.
  assert.equal(Math.round(sendMs(25 * 1024 * 1024) / 1000), 2996);
});

test("an answer that stops coming ends too, and a download that keeps coming doesn't, however long it takes", async (t) => {
  const p = await phoneOn('webdav');
  try {
    const { id } = await p.backups.backUp(p.id);
    fakeTimeouts(t);
    p.link.rule = () => 'stalls';
    const w = watch(p.backups.download(p.id, id));
    await wait(t, p.link, w, 3 * QUIET_MS);
    assert.equal(w.state, 'failed');
    assert.deepEqual(p.backups.running(), []);
    // Slow, and alive: a part every 15 s.
    const whole = await p.server.files().get(`/dav/annai/${id}`);
    let sent = 0;
    const { fetch } = globalThis;
    p.link.rule = () => 'arrives';
    globalThis.fetch = /** @type {any} */ (async () => new Response(new ReadableStream({
      pull: async (c) => {
        p.link.hanging++; // this answer's next part waits for the clock
        await new Promise((r) => { setTimeout(r, 15_000); });
        p.link.hanging--;
        const part = whole.subarray(sent, sent + Math.ceil(whole.length / 6));
        sent += part.length;
        if (part.length) c.enqueue(new Uint8Array(part));
        else c.close();
      },
    }, { highWaterMark: 0 })));
    try {
      const slow = watch(p.backups.download(p.id, id));
      const took = await wait(t, p.link, slow, 10 * QUIET_MS, 5000);
      assert.equal(slow.state, 'done', String(slow.error));
      assert.ok(took > 4 * QUIET_MS, `${took} ms`);
      assert.equal((await peekArchive(/** @type {Blob} */ (slow.value))).manifest.kind, 'everything');
    } finally {
      globalThis.fetch = fetch;
    }
  } finally {
    await p.server.stop();
  }
});

test("a restore on a slow link goes on while its server sends: the file at the end of the line waits longer than any one of them may", async (t) => {
  const p = await phoneOn('github');
  try {
    for (let i = 0; i < 6; i++) await p.change();
    const { id } = await p.backups.backUp(p.id);
    fakeTimeouts(t);
    // Six are asked for at a time, and come one after another, 8 s each: the sixth's answer is 48 s in coming.
    let line = Promise.resolve();
    p.link.pace = () => (line = line.then(() => new Promise((r) => { setTimeout(r, 8000); })));
    p.link.asked.length = 0;
    const w = watch(p.backups.download(p.id, id));
    const took = await wait(t, p.link, w, 100 * 8000, 8000);
    assert.equal(w.state, 'done', String(w.error));
    assert.equal(took, p.link.asked.length * 8000, 'and nothing was asked for twice');
  } finally {
    await p.server.stop();
  }
});

test("a plugin that keeps no backups has its requests as before: they wait for as long as it does", async (t) => {
  const registry = new Registry({ log: () => {} });
  const ws = new Workspace(createMemoryStore(), { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  /** @type {any} */
  let api = null;
  const host = new PluginHost({ registry, workspace: ws, importModule: async () => ({ manifest: { id: 'probe', name: 'Probe', version: '1.0.0', api: 1 }, activate: (/** @type {any} */ a) => { api = a; } }) });
  const l = link();
  l.rule = () => 'never';
  host.connect({ fetch: l.fetch });
  await host.addBuiltin('/probe.js');
  fakeTimeouts(t);
  const w = watch(api.net.fetch('https://slow.example/'));
  await wait(t, l, w, 10 * QUIET);
  assert.equal(w.state, 'pending');
  // Once it registers a kind of backup place, they end.
  api.storage.register({ type: 'probe', name: 'Probe', stores: 'file', where: () => '', check: () => {}, list: () => {}, put: () => {}, get: () => {} });
  const now = watch(api.net.fetch('https://slow.example/'));
  await wait(t, l, now, 2 * QUIET);
  assert.deepEqual([now.state, now.error?.said], ['failed', { code: 'quiet', where: 'slow.example' }]);
});

test('Stop ends a backup at once, whatever its place still waits on; what was in its way goes ahead, and nothing it says later shows', async () => {
  for (const place of [memoryPlace(), memoryFilePlace()]) {
    const d = await device(place);
    const id = await (place.type.type === 'memory' ? placeOn(d) : d.backups.add('memory-file'));
    await d.backups.backUp(id);
    const { list, put } = place.type;
    for (const part of /** @type {const} */ (['list', 'put'])) {
      if (part === 'list' && place.type.stores === 'tree') continue; // a tree's own put lists
      /** @type {any} */
      let late = null;
      place.type[part] = /** @type {any} */ ((/** @type {any[]} */ ...a) => new Promise(() => { late = a.at(-1); }));
      const running = d.backups.backUp(id);
      await until(() => late !== null);
      d.backups.stop(id);
      await assert.rejects(running, (/** @type {any} */ e) => e?.name === 'AbortError');
      late.onProgress?.({ phase: 'uploading', done: 1, total: 2 });
      assert.deepEqual([d.backups.running(), d.backups.progress(id), (await d.backups.get(id))?.hold], [[], null, null], part);
      // An automatic one gives way to a restore.
      late = null;
      const auto = d.backups.backUp(id, { reason: 'auto' });
      await until(() => late !== null);
      Object.assign(place.type, { list, put });
      const [there] = await d.backups.remote(id);
      const blob = await d.backups.download(id, there.id);
      assert.ok(blob.size > 0);
      await assert.rejects(auto, (/** @type {any} */ e) => e?.name === 'AbortError');
      // So does a download the traveller leaves.
      const { get } = place.type;
      late = null;
      place.type.get = /** @type {any} */ ((/** @type {any[]} */ ...a) => new Promise(() => { late = a.at(-1); }));
      const leave = new AbortController();
      const left = d.backups.download(id, there.id, { signal: leave.signal });
      await until(() => late !== null);
      leave.abort();
      await assert.rejects(left, (/** @type {any} */ e) => e?.name === 'AbortError');
      late.onProgress({ phase: 'downloading', done: 1, total: 2 });
      assert.deepEqual(d.backups.running(), []);
      place.type.get = get;
    }
  }
});

test("a stopped upload that lands all the same is this phone's own backup, never another device's: the next try waits the first wait, and then goes", async () => {
  // A plugin that hands the stop to only some of its requests (GitHub's 0.3.4): what it was sending lands after the stop, and the upload after it,
  // which the place finds the branch moved under, is refused without asking whose the newest is.
  const place = memoryPlace();
  const d = await device(place);
  const id = await placeOn(d);
  await d.backups.backUp(id);
  const { put } = place.type;
  /** @type {(() => void)[]} */
  const open = [];
  place.type.put = async (/** @type {any} */ c, /** @type {any} */ a, /** @type {any} */ o) => {
    const before = place.kept.length;
    await new Promise((resolve) => { open.push(() => resolve(undefined)); });
    if (place.kept.length === before) return put(c, a, { ...o, signal: new AbortController().signal });
    const { id: at, device: by, label, at: when } = place.kept[place.kept.length - 1];
    throw new TargetError('newer', 'Another device backed up at the same moment.', { remote: { id: at, device: by, label, at: when } });
  };
  const slow = d.backups.backUp(id);
  await until(() => open.length === 1);
  d.backups.stop(id);
  await assert.rejects(slow, (/** @type {any} */ e) => e?.name === 'AbortError');
  const next = d.backups.backUp(id, { reason: 'auto' });
  await until(() => open.length === 2);
  open[0]();
  await until(() => place.kept.length === 2);
  open[1]();
  await assert.rejects(next, (/** @type {any} */ e) => e.kind === 'other' && /^An earlier backup from this device arrived at memory while this one was on its way/.test(e.message));
  const hold = /** @type {any} */ ((await d.backups.get(id))?.hold);
  assert.deepEqual([hold.kind, hold.needsYou, hold.retryAt - hold.at, hold.said.code], ['error', false, 15 * 60_000, 'late']);
  assert.match(String(holdWords(hold, 'Memory')), /^An earlier backup from this device arrived at Memory while this one was on its way, so this one didn't go\. annai tries again later\.$/);
  place.type.put = put;
  await d.backups.backUp(id, { reason: 'auto' });
  assert.equal((await d.backups.get(id))?.hold, null);
});

test("Stop while the archive is still being built: nothing of it reaches the place", async () => {
  const place = memoryPlace();
  let puts = 0;
  const { put } = place.type;
  place.type.put = async (/** @type {any} */ ...a) => {
    puts++;
    return /** @type {any} */ (put)(...a);
  };
  const d = await device(place);
  const id = await placeOn(d);
  // Stopped at the word that building began, with no timer to lose a race against.
  d.backups.on(() => { if (d.backups.progress(id)?.phase === 'building') d.backups.stop(id); });
  const running = d.backups.backUp(id);
  await assert.rejects(running, (/** @type {any} */ e) => e?.name === 'AbortError');
  assert.deepEqual([puts, (await d.backups.get(id))?.hold], [0, null]);
});

test('after a Stop a git place asks for nothing more: the backup is not finished behind their back', async () => {
  for (const kind of ['github', 'forgejo']) {
    const p = await phoneOn(kind);
    try {
      await p.backups.backUp(p.id);
      for (let at = 1; ; at++) {
        await p.change();
        p.link.asked.length = 0;
        p.link.rule = (n) => {
          if (n === at) p.backups.stop(p.id);
          return 'arrives';
        };
        const ended = await p.backups.backUp(p.id).then(() => 'done', (/** @type {any} */ e) => e?.name);
        if (p.link.asked.length < at) {
          assert.ok(at > 4, 'every request of a backup had its turn');
          break;
        }
        assert.equal(ended, 'AbortError', `${kind} ${at}`);
        await new Promise((r) => { setTimeout(r, 30); });
        assert.equal(p.link.asked.length, at, `${kind}, stopped at ${p.link.asked[at - 1]}: ${p.link.asked.slice(at).join(', ')}`);
      }
      p.link.rule = () => 'arrives';
      await p.backups.backUp(p.id);
    } finally {
      await p.server.stop();
    }
  }
});

test('a restore that broke off goes on from the file it was at; one the traveller stopped starts afresh', async () => {
  for (const kind of ['github', 'forgejo']) {
    const p = await phoneOn(kind);
    try {
      for (let i = 0; i < 20; i++) await p.change();
      const { id } = await p.backups.backUp(p.id);
      const files = () => p.link.asked.filter((x) => /\/git\/blobs\/|\/media\//.test(x)).length;
      p.link.asked.length = 0;
      const whole = await p.backups.download(p.id, id);
      const all = files();
      assert.ok(all > 20, `${all} files`);
      // The link breaks after ten files, and comes back.
      p.link.asked.length = 0;
      p.link.rule = () => (files() > 10 ? 'lost' : 'arrives');
      await assert.rejects(p.backups.download(p.id, id));
      p.link.rule = () => 'arrives';
      // Another backup is another backup, whatever broke off before it.
      await p.change();
      await p.ws.write(ME, '/profile.md', 'Written since', { author: 'user' }); // among the first files of a backup, so of those the broken one had
      const newer = await p.backups.backUp(p.id);
      const got = await readZip(await p.backups.download(p.id, newer.id));
      assert.ok(isDeepStrictEqual(got, await readZip(await p.backups.download(p.id, newer.id))), kind);
      assert.equal(new TextDecoder().decode(got.get('me/profile.md')), 'Written since', kind);
      p.link.asked.length = 0;
      p.link.rule = () => (files() > 10 ? 'lost' : 'arrives');
      await assert.rejects(p.backups.download(p.id, id));
      p.link.rule = () => 'arrives';
      p.link.asked.length = 0;
      /** @type {number[]} */
      const done = [];
      const off = p.backups.on(() => { const now = p.backups.progress(p.id); if (now?.total) done.push(now.done); });
      const again = await p.backups.download(p.id, id);
      off();
      // The ten files less the five that may have been on their way with the one that broke, and the backup's list of files once more.
      assert.ok(files() <= all - 4, `${kind}: ${files()} of ${all} asked for again`);
      assert.ok(Math.min(...done) > 4, `${kind}: it goes on at ${Math.min(...done)}`);
      assert.deepEqual((await peekArchive(again)).manifest, (await peekArchive(whole)).manifest);
      assert.deepEqual((await peekArchive(again)).zip.names(), (await peekArchive(whole)).zip.names());
      // The same bytes under each name (told as true or false: a difference of this size printed out would fill the memory).
      assert.ok(isDeepStrictEqual(await readZip(again), await readZip(whole)), `${kind}: the same bytes under each name`);
      // What came whole is let go of: the next one asks for every file.
      p.link.asked.length = 0;
      await p.backups.download(p.id, id);
      assert.equal(files(), all, kind);
      // Stopped by the traveller: nothing of it is kept.
      const stop = new AbortController();
      p.link.asked.length = 0;
      p.link.rule = () => {
        if (files() > 10) stop.abort();
        return 'arrives';
      };
      await assert.rejects(p.backups.download(p.id, id, { signal: stop.signal }), (/** @type {any} */ e) => e?.name === 'AbortError');
      p.link.rule = () => 'arrives';
      p.link.asked.length = 0;
      await p.backups.download(p.id, id);
      assert.equal(files(), all, kind);
    } finally {
      await p.server.stop();
    }
  }
});

test('an answer a browser hands on with a body where there is none is the answer all the same: old backups go with one request each, and a file written over is there', async () => {
  for (const kind of ['gitlab', 's3', 'webdav']) {
    const p = await phoneOn(kind);
    try {
      await p.backups.update(p.id, { keep: 1 });
      await p.change();
      await p.backups.backUp(p.id);
      await new Promise((r) => { setTimeout(r, 5); });
      await p.change();
      p.link.asked.length = 0;
      if (kind === 'webdav') p.link.rule = (_, what) => (what.startsWith('PUT') ? 'over' : 'arrives');
      await p.backups.backUp(p.id);
      assert.equal(p.link.asked.filter((x) => x.startsWith('DELETE')).length, 1, kind);
      const events = await p.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(SYS, { types: ['backup.error'] }));
      assert.deepEqual([(await p.backups.remote(p.id)).length, events, p.logged], [1, [], []], kind);
    } finally {
      await p.server.stop();
    }
  }
});

test('a place that answers with a redirect answered: what it was asked is not asked again', async () => {
  // GitLab reads the redirect itself and says what to do about it; for the others annai's fetch does.
  for (const [kind, what, words] of /** @type {const} */ ([['github', 'POST', /answered with a redirect/], ['webdav', 'PROPFIND', /answered with a redirect/], ['gitlab', 'GET', /paste its new address/]])) {
    const p = await phoneOn(kind);
    try {
      await p.change();
      p.link.asked.length = 0;
      p.link.rule = (_, x) => (x.startsWith(what) ? 'moved' : 'arrives');
      await assert.rejects(p.backups.backUp(p.id), (/** @type {any} */ e) => e.kind === 'setup' && words.test(e.message), kind);
      assert.equal(p.link.asked.filter((x) => x.startsWith(what)).length, 1, kind);
    } finally {
      await p.server.stop();
    }
  }
});

test('the trace says of a request nobody answered that nobody did', async (t) => {
  const p = await phoneOn('github');
  try {
    fakeTimeouts(t);
    await p.change();
    p.link.rule = () => 'never';
    const w = watch(p.backups.backUp(p.id));
    await wait(t, p.link, w, 30 * QUIET_MS); // ends as it fails, after two asks
    assert.equal(w.state, 'failed');
    assert.match(String(w.error?.shown), / stopped answering\. Check the connection and try again\.$/);
    assert.equal((await p.hold()).said?.code, 'quiet');
    const traced = await p.store.tx(['events'], 'readonly', (/** @type {any} */ x) => x.listEvents(SYS, { types: ['net.request'] }));
    assert.deepEqual(traced.slice(-2).map((/** @type {any} */ e) => [e.data.status, / stopped answering: nothing came for 20 seconds\.$/.test(e.data.error)]), [[0, true], [0, true]]);
  } finally {
    await p.server.stop();
  }
});

test('a half file a broken upload left at the place is no backup: it never costs a good one', async () => {
  const p = await phoneOn('webdav');
  try {
    const names = () => [...p.server.files().keys()].map((x) => x.split('/').at(-1)).sort();
    /** One more backup, named apart from the ones before. */
    const backUp = async () => {
      await p.change();
      await new Promise((r) => { setTimeout(r, 5); });
      return p.backups.backUp(p.id);
    };
    const uploads = (/** @type {'half' | 'unheard' | 'arrives'} */ how) => { p.link.rule = (_, what) => (what.startsWith('PUT') ? how : 'arrives'); };
    const good = [];
    for (let i = 0; i < 3; i++) good.push((await backUp()).id);
    uploads('half');
    for (let i = 0; i < 3; i++) await assert.rejects(backUp());
    assert.equal(names().length, 6, 'the place keeps what came of each');
    uploads('arrives');
    await p.backups.check(p.id);
    assert.equal((await p.backups.get(p.id))?.last?.id, good[2], 'Save and test takes none of them for the last backup');
    const next = (await backUp()).id;
    assert.deepEqual(names(), [good[1], good[2], next].sort(), 'three whole backups stay');
    // A whole upload whose answer was lost was never confirmed either: that copy goes, a confirmed one stays in its place.
    uploads('unheard');
    await assert.rejects(backUp());
    assert.equal(names().length, 4);
    uploads('arrives');
    const after = (await backUp()).id;
    assert.deepEqual(names(), [good[2], next, after].sort());
    // A deletion the same bad link loses leaves the half file for the next clean-up, which still knows it for one.
    uploads('half');
    await assert.rejects(backUp());
    p.link.rule = (_, what) => (what.startsWith('DELETE') ? 'lost' : 'arrives');
    const kept = (await backUp()).id;
    assert.equal(names().length, 5);
    uploads('arrives');
    const last = (await backUp()).id;
    assert.deepEqual(names(), [after, kept, last].sort(), 'whole ones only, as many as are kept');
  } finally {
    await p.server.stop();
  }
});

/** Bytes that don't compress and aren't text, as a photo's. @param {number} n */
const photoOf = (n) => {
  const out = new Uint8Array(n);
  for (let at = 0; at < n; at += 65_536) crypto.getRandomValues(out.subarray(at, at + 65_536));
  return out;
};
const postsBlob = (/** @type {string} */ what) => what.startsWith('POST ') && what.endsWith('/git/blobs');

test('GitHub: large photos over a link that loses every third upload are all there after one try, as each goes once more', async () => {
  const p = await phoneOn('github');
  try {
    await p.backups.backUp(p.id);
    for (let i = 0; i < 6; i++) await p.ws.write(ME, `/files/photo${i}.jpg`, photoOf(700_000), { author: 'user' });
    p.link.asked.length = 0;
    let k = 0;
    p.link.rule = (_, what) => (postsBlob(what) && ++k % 3 === 0 ? 'lost' : 'arrives');
    await p.backups.backUp(p.id, { reason: 'auto' });
    assert.deepEqual([p.link.asked.filter(postsBlob).length, await p.hold()], [8, null]);
  } finally {
    await p.server.stop();
  }
});
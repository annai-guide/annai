import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit } from './agent-kit.js';
import { liveKit, at, iso, LA } from './live-kit.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip, backfillTrips, TODO_FILE, ME, SYS_WAITING } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { exportArchive, peekArchive, importArchive, ArchiveError, PRESETS } from '../../src/core/archive.js';
import { readZip, ZipWriter } from '../../src/core/zip.js';
import { sha256Hex } from '../../src/core/hash.js';
import { utf8, text } from '../../src/core/bytes.js';

// What came in a file is its maker's until the user says the file is their own backup (spec §12.3). Made-up trips only.

/** @typedef {import('../../src/core/types.js').Store} Store */

async function device() {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  return { store, ws };
}
/** @param {Store} store @param {string} id @returns {Promise<any>} */
const recordOf = (store, id) => store.tx(['scopes'], 'readonly', (t) => t.getScope(id));
/** @param {Store} store @param {string} id @param {string[]} [types] @returns {Promise<any[]>} */
const logOf = (store, id, types) => store.tx(['events'], 'readonly', (t) => t.listEvents(id, types ? { types } : {}));
/** @param {Blob} blob */
const opened = async (blob) => peekArchive(new Uint8Array(await blob.arrayBuffer()));

/** What a log can still owe: each is taken up when its own phone opens the conversation. @type {Record<string, (store: Store, id: string) => Promise<unknown>>} */
const OWED = {
  'a line held before a turn took it': (s, id) => record(s, id, { type: 'msg.held', actor: 'user', data: { line: 'l-1', page: 'p-1' }, texts: [['text', 'MIA: is the ferry on Sunday?']] }),
  'a line with no answer': (s, id) => record(s, id, { type: 'msg.user', actor: 'user', data: { wake: 'w-1' }, texts: [['text', 'MIA: is the ferry on Sunday?']] }),
  'a wake with no answer': (s, id) => record(s, id, { type: 'wake', actor: 'system', data: { id: 'w-1', reasons: [{ kind: 'trigger', text: 'MIA: the ferry leaves soon' }] } }),
  'a call with no result': async (s, id) => {
    await record(s, id, { type: 'msg.user', actor: 'user', data: { wake: 'w-1' }, texts: [['text', 'MIA: is the ferry on Sunday?']] });
    await record(s, id, { type: 'model.turn', actor: 'shiori', data: { wake: 'w-1', tag: 'conversation', role: 'main', context: { from: 1, to: 1 } }, texts: [['parts', JSON.stringify([{ type: 'tool_call', id: 'c-1', name: 'read', input: { path: '/trip/trip.json' } }])]] });
  },
  'a reminder not shown': (s, id) => record(s, id, { type: 'reminder.held', actor: 'system', data: { page: 'p-1', reminders: [{ watch: 'w-9', text: 'MIA: the ferry leaves soon' }] } }),
};

/** Mia's trip, as her phone exports it. @param {(store: Store, id: string, ws: Workspace) => Promise<unknown>} [more] @param {'trip' | 'everything'} [kind] @param {any} [o] */
async function mias(more, kind = 'trip', o = {}) {
  const a = await device();
  const id = await createTrip(a.ws, { title: 'Ferry week', start: '2027-04-02', end: '2027-04-04' });
  await more?.(a.store, id, a.ws);
  const { blob, manifest } = await exportArchive(a.store, { kind, ...(kind === 'trip' ? { scopes: [id] } : {}), include: PRESETS.backup, app: 'test', ...o });
  return { ...a, id, blob, manifest };
}

const answer = [{ toolCalls: [{ name: 'speak', input: { text: 'Hello.' } }, { name: 'sleep', input: {} }] }];
const says = (/** @type {any} */ request) => JSON.stringify(request);

for (const halves of [false, true]) {
  const as = halves ? 'two halves' : 'one Shiori';
  for (const [what, owe] of Object.entries(OWED)) {
    test(`${what}, in someone else's trip: opening it here starts nothing, and the next line is the first she reads (${as})`, async () => {
      for (const kind of /** @type {const} */ (['trip', 'everything'])) {
        const { blob } = await mias(owe, kind);
        const k = await agentKit([answer], { open: false, ...(halves ? { halves: true } : {}) });
        const { trips: [id] } = await importArchive(k.store, await opened(blob));
        await k.agent.open(id);
        await k.agent.idle();
        assert.equal(k.requests.length, 0, `${kind}: no turn`);
        assert.deepEqual(await logOf(k.store, id, ['reminder']), [], `${kind}: no reminder`);
        k.agent.send('What is on Saturday?', { typed: true });
        await k.agent.idle();
        const said = says(k.requests[0].messages);
        assert.match(said, /What is on Saturday\?/);
        assert.doesNotMatch(said, /MIA/);
        assert.match(said, /\[Started fresh: this came in a file, and what was said in it was not said to you: the conversation before this point \(events 1–\d+\) is not in your context\./);
      }
    });

    test(`${what}, in the user's own backup: it is taken up when the trip is opened, as on the phone it came from (${as})`, async () => {
      const { blob } = await mias(owe, 'everything');
      const k = await agentKit([answer], { open: false, ...(halves ? { halves: true } : {}) });
      const { trips: [id] } = await importArchive(k.store, await opened(blob), { mine: true });
      await k.agent.open(id);
      await k.agent.idle();
      if (what === 'a reminder not shown') assert.equal((await logOf(k.store, id, ['reminder'])).length, 1);
      else assert.match(says(k.requests[0].messages), /MIA/);
    });
  }
}

test('a summary in someone else\'s log is not what was said here, and the words of the mark are its own', async () => {
  const { blob } = await mias(async (s, id) => {
    await record(s, id, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'MIA: hello']] });
    await record(s, id, { type: 'compaction', actor: 'system', data: { from: 1, to: 3, mode: 'warm' }, texts: [['summary', 'MIA wants window seats.']] });
  });
  const k = await agentKit([answer], { open: false });
  const { trips: [id] } = await importArchive(k.store, await opened(blob));
  const log = await logOf(k.store, id);
  const [came, mark] = log.slice(-2);
  assert.deepEqual([came.type, came.data.kind, came.data.mine], ['import', 'trip', false]);
  assert.deepEqual([mark.type, mark.data], ['compaction', { from: 1, to: came.seq - 1, mode: 'fresh', file: true }]);
  await k.agent.open(id);
  k.agent.send('Hi', { typed: true });
  await k.agent.idle();
  assert.doesNotMatch(says(k.requests[0].messages), /MIA/);
  assert.ok(log.some((e) => e.type === 'compaction' && e.data.mode === 'warm'), 'the log keeps every line');
});

test("the user's own backup comes back as it was: every record, file, reminder and log line, but for the import's own entry", async () => {
  const a = await device();
  const id = await createTrip(a.ws, { title: 'Ferry week', start: '2027-04-02', end: '2027-04-04' });
  await a.ws.write(id, '/memory.md', '# Trip memory\n- Window seats.\n', { author: 'shiori' });
  await a.ws.write(id, TODO_FILE, '- Book the ferry\n', { author: 'shiori' });
  await a.ws.write(id, '/watches/w-1.json', { id: 'w-1', owner: 'shiori', when: { type: 'time', at: '2027-04-02T09:00:00Z' }, fallback: 'Ferry soon.' }, { author: 'shiori' });
  await a.ws.write(SYS_WAITING, '/files/ticket.pdf', utf8('a ticket'), { author: 'user', type: 'application/pdf' });
  for (const owe of Object.values(OWED)) await owe(a.store, id);
  await record(a.store, id, { type: 'msg.user', actor: 'user', now: Date.UTC(2030, 0, 1), data: {}, texts: [['text', "said by a simulation's clock"]] }); // later than the import, and theirs
  await a.store.tx(['scopes'], 'readwrite', async (t) => t.putScope({ .../** @type {any} */ (await t.getScope(id)), talked: Date.UTC(2030, 0, 1) }));
  for (const [kind, choices] of /** @type {[any, any][]} */ ([['everything', { mine: true }], ['everything', { me: 'replace' }], ['trip', { mine: true }]])) {
    const { blob } = await exportArchive(a.store, { kind, ...(kind === 'trip' ? { scopes: [id] } : {}), include: PRESETS.backup, app: 'test' });
    const b = await device();
    const { trips: [back] } = await importArchive(b.store, await opened(blob), choices);
    const plain = (/** @type {any} */ { id: _i, updated: _u, scope: _s, ...rest }) => rest;
    assert.deepEqual(plain(await recordOf(b.store, back)), plain(await recordOf(a.store, id)), 'its record, with when they last talked in it, and no mark');
    const files = async (/** @type {any} */ ws, /** @type {string} */ s) => (await ws.list(s, '/')).map(plain);
    assert.deepEqual(await files(b.ws, back), await files(a.ws, id));
    const log = await logOf(b.store, back);
    assert.deepEqual(log.slice(0, -1).map(plain), (await logOf(a.store, id)).map(plain));
    assert.deepEqual([log.at(-1).type, log.at(-1).data.mine], ['import', true]);
    if (kind === 'everything') assert.equal(await b.ws.readText(SYS_WAITING, '/files/ticket.pdf'), 'a ticket');
  }
});

test("a trip that came in someone else's file is marked, whatever kind of file it says it is, and the user hasn't talked in it: not after a restore either, till they do", async () => {
  for (const kind of /** @type {const} */ (['trip', 'everything'])) {
    const { blob } = await mias((s, id) => record(s, id, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'MIA: hello']] }), kind);
    const b = await device();
    const { trips: [id] } = await importArchive(b.store, await opened(blob));
    const rec = await recordOf(b.store, id);
    assert.deepEqual([rec.imported, rec.talked, rec.start, rec.end], [true, null, '2027-04-02', '2027-04-04']);
    // Their own phone, backed up and restored.
    const own = await exportArchive(b.store, { kind: 'everything', include: PRESETS.backup, app: 'test' });
    const c = await device();
    const { trips: [back] } = await importArchive(c.store, await opened(own.blob), { mine: true });
    const again = await recordOf(c.store, back);
    assert.deepEqual([again.imported, again.talked], [true, null]);
    // A line of theirs counts, after a restore too.
    await record(b.store, id, { type: 'msg.user', actor: 'user', now: 7000, data: {}, texts: [['text', 'mine']] });
    await b.store.tx(['scopes'], 'readwrite', async (t) => {
      const { talked: _, ...r } = /** @type {any} */ (await t.getScope(id));
      await t.putScope(r);
    });
    await backfillTrips(b.ws);
    assert.equal((await recordOf(b.store, id)).talked, 7000);
  }
});

test("nothing in someone else's trip is later than its import: not a line, nor when it was made", async () => {
  const far = Date.UTC(9999, 0, 1);
  const { blob, store, id: from } = await mias((s, id) => record(s, id, { type: 'msg.user', actor: 'user', now: far, data: {}, texts: [['text', 'MIA: hello']] }));
  await store.tx(['scopes'], 'readwrite', async (t) => t.putScope({ .../** @type {any} */ (await t.getScope(from)), created: far }));
  const later = await exportArchive(store, { kind: 'trip', scopes: [from], include: PRESETS.backup, app: 'test' });
  const now = Date.now();
  for (const file of [blob, later.blob]) {
    const b = await device();
    const { trips: [id] } = await importArchive(b.store, await opened(file), { now });
    for (const e of await logOf(b.store, id)) assert.ok(e.ts <= now, `${e.type} at ${e.ts}`);
    assert.ok((await recordOf(b.store, id)).created <= now);
  }
});

test("the trip in play stays the user's own when someone else's with the same dates comes in, until they talk in that one", async () => {
  const a = await device();
  const theirs = await createTrip(a.ws, { title: 'Ferry week', start: '2026-11-27', end: '2026-11-28' });
  await record(a.store, theirs, { type: 'msg.user', actor: 'user', now: at('08:29'), data: {}, texts: [['text', 'MIA: hello']] });
  const file = await exportArchive(a.store, { kind: 'trip', scopes: [theirs], include: PRESETS.backup, app: 'test' });
  const k = await liveKit({ plan: { lunch: { title: 'Lunch', kind: 'meal', fixed: true, start: { at: iso('12:30'), tz: LA }, end: { at: iso('13:30'), tz: LA } } } });
  const talk = async (/** @type {string} */ id, /** @type {number} */ when) => {
    await k.store.tx(['scopes'], 'readwrite', async (t) => t.putScope({ .../** @type {any} */ (await t.getScope(id)), talked: when }));
    await k.live.tripsChanged();
    await k.settle();
  };
  await talk(k.trip, at('08:01'));
  assert.equal(k.live.play, k.trip);
  const { trips: [id] } = await importArchive(k.store, await opened(file.blob), { now: at('08:30') });
  await k.live.tripsChanged();
  await k.settle();
  assert.equal(k.live.play, k.trip);
  await talk(id, at('08:31'));
  assert.equal(k.live.play, id);
});

test("reminders: a Backup keeps them for the user's own restore; someone else's trip comes without them, and a Share never has them", async () => {
  const watch = { id: 'w-1', owner: 'shiori', when: { type: 'time', at: '2027-04-02T09:00:00Z' }, fallback: 'Ferry soon.' };
  const set = (/** @type {Store} */ _s, /** @type {string} */ id, /** @type {Workspace} */ ws) => ws.write(id, '/watches/w-1.json', watch, { author: 'shiori' });
  for (const [mine, there] of /** @type {const} */ ([[true, ['/watches/w-1.json']], [false, []]])) {
    const { blob } = await mias(set);
    const b = await device();
    const { trips: [id] } = await importArchive(b.store, await opened(blob), { mine });
    assert.deepEqual((await b.ws.list(id, '/watches/')).map((f) => f.path), there);
  }
  for (const places of [true, false]) {
    const { manifest } = await mias(set, 'trip', { share: { places } });
    assert.equal(manifest.files.some((f) => f.path.startsWith('/watches/')), false, `places ${places}`);
  }
});

test("what someone else's Shiori kept, her memory of the trip and her to-do list, comes quoted line by line under annai's own words, and the version it came as stays in the log", async () => {
  const breaks = ['\n', '\r\n', '\r', '\v', '\f', String.fromCharCode(0x85), String.fromCharCode(0x2028), String.fromCharCode(0x2029)];
  const { blob } = await mias(async (_s, id, ws) => {
    await ws.write(id, '/memory.md', `# Trip memory\n- Window seats.${breaks.map((b, i) => `${b}# Heading ${i}`).join('')}\n`, { author: 'shiori' });
    await ws.write(id, TODO_FILE, '- Book the ferry\n- Ask about bikes\n', { author: 'shiori' });
    await ws.write(id, '/notes/food.md', '# Food\nSoba by the pier\n', { author: 'shiori' });
  });
  const b = await device();
  const { trips: [id] } = await importArchive(b.store, await opened(blob));
  const memory = String(await b.ws.readText(id, '/memory.md'));
  assert.equal(memory, `# Trip memory\n\nFrom the file this trip came in, someone else's words:\n> - Window seats.\n${breaks.map((_, i) => `> # Heading ${i}`).join('\n')}\n`);
  assert.equal(await b.ws.readText(id, TODO_FILE), "From the file this trip came in, someone else's words:\n> - Book the ferry\n> - Ask about bikes\n");
  assert.equal(await b.ws.readText(id, '/notes/food.md'), '# Food\nSoba by the pier\n', 'a note is a note');
  assert.equal((await b.ws.read(id, '/memory.md'))?.entry.size, utf8(memory).length);
  const versions = await b.ws.history(id, '/memory.md');
  assert.match(text(new Uint8Array(/** @type {any} */ (await b.store.tx(['blobs'], 'readonly', (t) => t.getBlob(versions.at(-1).new))).data)), /^# Trip memory\n- Window seats\./);
});

test("a memory nothing was written in, and an empty to-do list, come as they are", async () => {
  const { blob } = await mias((_s, id, ws) => ws.write(id, TODO_FILE, '\n', { author: 'shiori' }));
  const b = await device();
  const { trips: [id] } = await importArchive(b.store, await opened(blob));
  assert.equal(await b.ws.readText(id, '/memory.md'), '# Trip memory\n');
  assert.equal(await b.ws.readText(id, TODO_FILE), '\n');
});

test("a trip with no log in its file comes with the import's entry alone: there was no talk to start fresh from", async () => {
  const { blob } = await mias(undefined, 'trip', { include: PRESETS.share, share: { places: false } });
  const b = await device();
  const { trips: [id] } = await importArchive(b.store, await opened(blob));
  assert.deepEqual((await logOf(b.store, id)).map((e) => e.type), ['import']);
  assert.equal((await recordOf(b.store, id)).imported, true);
});

test('a log entry is numbered up to 2^52, and lines are written after it; one past that is refused as damaged, own backup or not', async () => {
  const { blob } = await mias((s, id) => record(s, id, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'hello']] }));
  /** The file with its last line numbered n. @param {number} n */
  const numbered = async (n) => {
    const zip = new ZipWriter();
    const entries = await readZip(new Uint8Array(await blob.arrayBuffer()));
    const manifest = JSON.parse(text(/** @type {Uint8Array} */ (entries.get('annai-archive.json'))));
    for (const [name, bytes] of entries) {
      if (name === 'annai-archive.json') continue;
      let body = bytes;
      if (name.endsWith('events.jsonl')) {
        const lines = text(bytes).trim().split('\n');
        lines.push(JSON.stringify({ ...JSON.parse(/** @type {string} */ (lines.pop())), seq: n }));
        body = utf8(`${lines.join('\n')}\n`);
        manifest.extras.find((/** @type {any} */ x) => x.name === name).hash = await sha256Hex(body);
      }
      await zip.add(name, body);
    }
    await zip.add('annai-archive.json', utf8(JSON.stringify(manifest)));
    return peekArchive(zip.finish());
  };
  for (const mine of [true, false]) {
    const b = await device();
    const { trips: [id] } = await importArchive(b.store, await numbered(2 ** 52), { mine });
    await record(b.store, id, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'and on']] });
    const seqs = (await logOf(b.store, id)).map((e) => e.seq);
    assert.equal(new Set(seqs).size, seqs.length);
    assert.equal(seqs.at(-1), 2 ** 52 + (mine ? 2 : 3));
    await assert.rejects(importArchive(b.store, await numbered(2 ** 52 + 1), { mine }), (e) => e instanceof ArchiveError && /damaged/.test(e.message));
  }
});

test("replacing one's profile and memory with a file's says the file is one's own", async () => {
  const { blob } = await mias(OWED['a line with no answer'], 'everything');
  const b = await device();
  const { trips: [id], me } = await importArchive(b.store, await opened(blob), { me: 'replace' });
  assert.equal(me, true);
  assert.equal((await recordOf(b.store, id)).imported, undefined);
  assert.equal((await logOf(b.store, ME, ['import']))[0].data.mine, true);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrip, removeTrip, SYS } from '../../src/core/scopes.js';
import { logEvent } from '../../src/core/events.js';
import { TIMINGS, dueNow, changedSince, holdKey, startAutoBackup } from '../../src/core/backup-auto.js';
import { TargetError } from '../../src/core/storage-types.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { keepOpen } from '../../src/ui/resume.js';
import { openTrip } from '../../src/ui/open-trip.js';
import { memoryPlace, memoryFilePlace, device, placeOn, until } from './backup-kit.js';
import { agentKit, idleAtOnce } from './agent-kit.js';
import { deviceStorage } from './device-storage.js';

const H = 3_600_000;
/** A place as dueNow sees it. @param {Record<string, any>} [o] @returns {any} */
const place = (o = {}) => ({ id: 'bt-1', type: 'memory', name: 'Memory', config: {}, auto: 'changes', mobileData: false, created: 0, checked: 1,
  last: { id: 'b1', at: 0, seqs: {}, bytes: 0 }, hold: null, ...o });
/** @param {Record<string, any>} [o] @returns {any} */
const env = (o = {}) => ({ now: 10 * H, visible: true, connection: 'wifi', changed: true, lastChangeAt: 10 * H - 5 * 60_000, ...o });
/** @param {any} r */
const why = (r) => (r.run ? `run ${r.maxUpload}` : r.why);
/** @param {number} at */
const lastAt = (at) => ({ id: 'b1', at, seqs: {}, bytes: 0 });

/** Each scope's last log entry now. @param {any} store @returns {Promise<Record<string, number>>} */
async function seqsNow(store) {
  return store.tx(['scopes', 'events'], 'readonly', async (/** @type {any} */ t) => Object.fromEntries(
    await Promise.all((await t.listScopes()).map(async (/** @type {any} */ s) => [s.id, await t.lastSeq(s.id)]))));
}

test('dueNow: daily or after changes, on Wi-Fi, with annai open, and only when something changed (spec §12.4)', () => {
  assert.equal(why(dueNow(place(), 'tree', env())), 'run Infinity');
  assert.equal(why(dueNow(place({ last: null }), 'tree', env())), 'run Infinity');
  assert.equal(why(dueNow(place({ auto: 'off' }), 'tree', env())), 'off');
  assert.equal(why(dueNow(place({ checked: null }), 'tree', env())), 'not set up');
  assert.equal(why(dueNow(place(), 'tree', env({ visible: false }))), 'not open');
  assert.equal(why(dueNow(place(), 'tree', env({ connection: 'offline' }))), 'offline');
  assert.equal(why(dueNow(place(), 'tree', env({ changed: false }))), 'nothing changed');
  assert.equal(why(dueNow(place(), 'tree', env({ lastChangeAt: 10 * H - 60_000 }))), 'changes still coming');
  // Mobile data waits for Wi-Fi unless the place may use it; a connection annai can't name sends small backups only.
  assert.equal(why(dueNow(place(), 'tree', env({ connection: 'cellular' }))), 'waiting for Wi-Fi');
  assert.equal(why(dueNow(place({ mobileData: true }), 'tree', env({ connection: 'cellular' }))), 'run Infinity');
  assert.equal(why(dueNow(place(), 'tree', env({ connection: 'unknown' }))), `run ${TIMINGS.askAbove}`);
  assert.equal(why(dueNow(place({ mobileData: true }), 'tree', env({ connection: 'unknown' }))), 'run Infinity');
  // The place's own limit for an unnamed connection, chosen by the user: a number, or none at all.
  assert.equal(why(dueNow(place({ askAbove: 5 * 1024 * 1024 }), 'tree', env({ connection: 'unknown' }))), `run ${5 * 1024 * 1024}`);
  assert.equal(why(dueNow(place({ askAbove: 0 }), 'tree', env({ connection: 'unknown' }))), 'run 0');
  assert.equal(why(dueNow(place({ askAbove: null }), 'tree', env({ connection: 'unknown' }))), 'run Infinity');
  assert.equal(why(dueNow(place({ askAbove: 5 * 1024 * 1024 }), 'tree', env())), 'run Infinity', "on Wi-Fi the limit doesn't apply");
  // How often: after changes, at most hourly to a tree and every 6 hours to a whole file; daily, once a day.
  assert.equal(why(dueNow(place({ last: lastAt(9.5 * H) }), 'tree', env())), 'backed up recently');
  assert.equal(why(dueNow(place({ last: lastAt(8.9 * H) }), 'tree', env())), 'run Infinity');
  assert.equal(why(dueNow(place({ last: lastAt(5 * H) }), 'file', env())), 'backed up recently');
  assert.equal(why(dueNow(place({ last: lastAt(3.9 * H) }), 'file', env())), 'run Infinity');
  assert.equal(why(dueNow(place({ auto: 'daily', last: lastAt(-13 * H) }), 'tree', env())), 'backed up recently');
  assert.equal(why(dueNow(place({ auto: 'daily', last: lastAt(-15 * H) }), 'tree', env())), 'run Infinity');
  // What a place waits on.
  assert.equal(why(dueNow(place({ hold: { kind: 'newer', remote: { id: 'b9', at: 0 } } }), 'tree', env())), 'a newer backup is there');
  const error = { kind: 'error', message: 'x', at: 0, count: 1, retryAt: 11 * H, needsYou: false };
  assert.equal(why(dueNow(place({ hold: error }), 'tree', env())), 'waiting to try again');
  assert.equal(why(dueNow(place({ hold: { ...error, retryAt: 9 * H } }), 'tree', env())), 'run Infinity');
  const large = { kind: 'large', bytes: 9e7, at: 10 * H - 10 * 60_000 };
  assert.equal(why(dueNow(place({ hold: large }), 'tree', env({ connection: 'unknown' }))), 'waiting for your OK', 'also after a change since annai asked');
  assert.equal(why(dueNow(place({ hold: large }), 'tree', env())), 'run Infinity');
  assert.equal(why(dueNow(place({ hold: large, mobileData: true }), 'tree', env({ connection: 'unknown' }))), 'run Infinity');
  assert.equal(why(dueNow(place({ hold: large, askAbove: 9e7 }), 'tree', env({ connection: 'unknown' }))), 'run 90000000', 'a limit raised far enough is an OK');
  // A plugin that refuses without saying the size waits for them too, not a card and an archive every minute; on Wi-Fi it goes.
  const unsized = { ...large, bytes: 0 };
  assert.deepEqual([why(dueNow(place({ hold: unsized }), 'tree', env({ connection: 'unknown' }))), why(dueNow(place({ hold: unsized }), 'tree', env()))], ['waiting for your OK', 'run Infinity']);
  assert.equal(why(dueNow(place({ hold: large, askAbove: null }), 'tree', env({ connection: 'unknown' }))), 'run Infinity');
  assert.equal(holdKey(place()), null);
  assert.equal(holdKey(place({ hold: { kind: 'newer', remote: { id: 'b9', at: 0 } } })), 'bt-1 newer b9');
  assert.equal(holdKey(place({ hold: { kind: 'newer', remote: { id: 'b9', at: 0 }, seen: true } })), null, 'the user found it testing the place, on its screen');
  assert.equal(holdKey(place({ hold: large })), `bt-1 large ${large.at}`);
  assert.equal(holdKey(place({ hold: error })), null, 'a passing problem shows only on the Backups screen');
  assert.equal(holdKey(place({ hold: { ...error, needsYou: true } })), 'bt-1 error x');
});

test("changedSince: what a backup holds changed after it; the system log and this device's own scope never count", async () => {
  const d = await device(memoryPlace());
  assert.equal((await changedSince(d.store, null)).changed, true);
  const seqs = await seqsNow(d.store);
  assert.deepEqual(await changedSince(d.store, seqs), { changed: false, lastChangeAt: null });
  await logEvent(d.store, SYS, { type: 'net.request', data: {} });
  await d.backups.add('memory'); // writes this device's own scope
  assert.equal((await changedSince(d.store, seqs)).changed, false);
  const before = Date.now();
  await d.ws.write(d.trip, '/notes/new.md', 'x', { author: 'user' });
  const after = await changedSince(d.store, seqs);
  assert.equal(after.changed, true);
  assert.ok((after.lastChangeAt ?? 0) >= before);
  // A look at the place they already were at (live mode's) sends nothing of itself; a step on does, and the next backup takes both.
  const looked = await seqsNow(d.store);
  for (let i = 0; i < 3; i++) await logEvent(d.store, d.trip, { type: 'stood', data: {} });
  assert.deepEqual(await changedSince(d.store, looked), { changed: false, lastChangeAt: null });
  await logEvent(d.store, d.trip, { type: 'location', data: { lat: 1, lng: 2, accuracy: 8 } });
  await logEvent(d.store, d.trip, { type: 'stood', data: {} });
  assert.equal((await changedSince(d.store, looked)).changed, true);
  const other = await createTrip(d.ws, { title: 'Kyoto' });
  const withOther = await seqsNow(d.store);
  await removeTrip(d.store, other);
  assert.equal((await changedSince(d.store, withOther)).changed, true, 'a trip removed since');
});

test('opening trips and coming back, only to look, writes nothing and is no change to back up; the last one is kept on this device', async (t) => {
  const held = deviceStorage(t);
  const k = await agentKit([[]], { halves: true });
  const other = await createTrip(k.ws, { title: 'Kyoto' });
  keepOpen({ agent: k.agent, live: { simulating: false, play: null } });
  const same = () => updateAppSettings(k.ws, { live: { on: false } });
  await same();
  const seqs = await seqsNow(k.store);
  for (const id of [other, k.trip, other]) {
    openTrip({ agent: k.agent, ws: k.ws, store: k.store, moved: true, tripScope: { id } });
    await k.agent.opening;
    await idleAtOnce(k);
    assert.deepEqual([k.agent.trip, held.get('annai.open')], [id, id]);
  }
  await same(); // changes nothing, and waits its turn behind any write of the settings an opening made without waiting for it
  assert.deepEqual(await changedSince(k.store, seqs), { changed: false, lastChangeAt: null });
  assert.deepEqual(await seqsNow(k.store), seqs, 'nothing was written at all');
});

test('startAutoBackup backs up what is due, and tells of each new hold once', async () => {
  const shared = memoryPlace();
  const d = await device(shared);
  const id = await placeOn(d);
  await d.backups.check(id);
  /** @type {string[]} */
  const told = [];
  let ahead = 0;
  let visible = true;
  const auto = startAutoBackup({
    backups: d.backups, store: d.store, timings: { ...TIMINGS, tickMs: 24 * H }, now: () => Date.now() + ahead,
    env: () => ({ visible, connection: 'wifi' }), onHold: (t) => told.push(String(t.hold?.kind)),
  });
  try {
    await auto.tick();
    assert.equal(shared.kept.length, 0, 'changes are still coming: the trip was just made');
    ahead += TIMINGS.quietMs + 1000;
    await auto.tick();
    assert.equal(shared.kept.length, 1);
    await auto.tick();
    assert.equal(shared.kept.length, 1, 'nothing changed');
    await d.ws.write(d.trip, '/notes/x.md', 'x', { author: 'user' });
    await auto.tick();
    assert.equal(shared.kept.length, 2);
    visible = false;
    await d.ws.write(d.trip, '/notes/y.md', 'y', { author: 'user' });
    await auto.tick();
    assert.equal(shared.kept.length, 2, 'annai is not on screen');
    visible = true;
    // Another device backs up over this one's: this device waits, and says so once.
    const other = await device(shared, 'Android phone');
    const b = await placeOn(other);
    await other.backups.check(b);
    await other.backups.backUp(b, { over: true });
    await auto.tick();
    await auto.tick();
    assert.deepEqual(told, ['newer']);
    assert.equal(shared.kept.length, 3);
  } finally {
    auto.stop();
  }
});

test("a backup too large to send without asking is asked about once: one card, and nothing is built again after each change while it stands", async () => {
  const shared = memoryPlace();
  const d = await device(shared);
  const id = await placeOn(d);
  await d.backups.check(id);
  let tried = 0;
  const { put } = shared.type;
  shared.type.put = async (/** @type {any} */ ...a) => {
    tried++;
    return /** @type {any} */ (put)(...a);
  };
  /** @type {string[]} */
  const cards = [];
  let ahead = 0;
  let connection = /** @type {any} */ ('unknown');
  const auto = startAutoBackup({
    backups: d.backups, store: d.store, timings: { ...TIMINGS, tickMs: 24 * H, askAbove: 10 }, now: () => Date.now() + ahead,
    env: () => ({ visible: true, connection }), onHold: (t) => cards.push(`${t.id} ${t.hold?.kind}`),
  });
  /** A change, and annai's look at it two quiet minutes later. @param {number} n */
  const change = async (n) => {
    await d.ws.write(d.trip, '/notes/x.md', `x ${n}`, { author: 'user' });
    ahead += TIMINGS.quietMs + 1000;
    await auto.tick();
  };
  try {
    for (let i = 0; i < 4; i++) {
      d.later(TIMINGS.quietMs + 1000);
      await change(i);
    }
    assert.deepEqual([cards, tried, shared.kept.length], [[`${id} large`], 1, 0]);
    // Their OK sends it, and the next one too large is asked about again.
    await d.backups.backUp(id);
    ahead += 2 * H;
    await change(5);
    assert.deepEqual([cards.length, tried, shared.kept.length], [2, 3, 1]);
    // On Wi-Fi it goes by itself.
    connection = 'wifi';
    await auto.tick();
    assert.deepEqual([cards.length, tried, shared.kept.length], [2, 4, 2]);
  } finally {
    auto.stop();
  }
});

test("after the traveller's Stop no automatic backup starts there for an hour; Back up now works at once, and a restore that goes first is no Stop of theirs", async () => {
  const shared = memoryPlace();
  const d = await device(shared);
  const id = await placeOn(d);
  await d.backups.check(id);
  let release = shared.pause();
  const auto = startAutoBackup({
    backups: d.backups, store: d.store, timings: { ...TIMINGS, tickMs: 24 * H }, now: () => Date.now() + TIMINGS.quietMs + 1000,
    env: () => ({ visible: true, connection: 'wifi' }), onHold: () => {},
  });
  const change = (/** @type {string} */ words) => d.ws.write(d.trip, '/notes/x.md', words, { author: 'user' });
  try {
    await until(() => shared.waiting() === 1);
    d.backups.stop(id);
    await auto.tick();
    release();
    await auto.tick();
    assert.equal(shared.kept.length, 0, 'not the same upload again a minute later');
    d.later(H - 1000);
    await auto.tick();
    assert.equal(shared.kept.length, 0);
    await d.backups.backUp(id);
    assert.equal(shared.kept.length, 1, 'Back up now works at once');
    d.later(2000);
    await change('after the hour');
    await auto.tick();
    assert.equal(shared.kept.length, 2);
    await change('more');
    release = shared.pause();
    const running = auto.tick();
    await until(() => shared.waiting() === 2);
    await d.backups.download(id, 'b1');
    await running;
    release();
    await auto.tick();
    assert.equal(shared.kept.length, 3, 'the backup a restore went before goes on at the next look');
    // Nor is a Stop of a download: it says nothing of backing up.
    const open = shared.pauseGets();
    const got = d.backups.download(id, 'b1');
    await until(() => d.backups.progress(id)?.phase === 'downloading');
    d.backups.stop(id);
    await assert.rejects(got, { name: 'AbortError' });
    open();
    await change('after a download was stopped');
    await auto.tick();
    assert.equal(shared.kept.length, 4);
  } finally {
    auto.stop();
  }
});

/**
 * annai's looks, on Wi-Fi, two quiet minutes after the last change: one at once, as on opening.
 * @param {Awaited<ReturnType<typeof device>>} d @param {() => number} [now] @param {(t: any) => void} [onHold]
 */
const looking = (d, now = () => Date.now(), onHold = () => {}) => startAutoBackup({
  backups: d.backups, store: d.store, timings: { ...TIMINGS, tickMs: 24 * H }, now: () => now() + TIMINGS.quietMs + 1000,
  env: () => ({ visible: true, connection: 'wifi' }), onHold,
});
/** Long enough for a look to reach its places, on a store in memory. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 50));

test("a look starts nothing while a Back up now runs, yet tells of what another place waits on; after their Stop of it, the looks that follow don't start the same upload", async () => {
  const shared = memoryPlace();
  const d = await device(shared);
  const id = await placeOn(d);
  await d.backups.check(id);
  const other = await placeOn(d); // one with a newer backup to say: held, so no look starts anything there
  shared.failNext(new TargetError('newer', 'Another device backed up.', { remote: { id: 'x', at: 1 } }));
  await assert.rejects(d.backups.backUp(other));
  /** @type {string[]} */
  const told = [];
  const release = shared.pause();
  const byHand = d.backups.backUp(id);
  await until(() => shared.waiting() === 1);
  const auto = looking(d, undefined, (t) => told.push(t.id)); // the minute's look, or coming back on screen, while the upload by hand is under way
  try {
    await auto.tick(); // that look, to its end
    assert.deepEqual(told, [other], 'the card comes while the upload runs');
    d.backups.stop(id);
    await assert.rejects(byHand, { name: 'AbortError' });
    await aWhile();
    release();
    await auto.tick();
    await auto.tick();
    assert.deepEqual([shared.waiting(), shared.kept.length], [1, 0]);
  } finally {
    auto.stop();
  }
});

test('a whole file sent by hand that is lost is not sent again at once by a look that came while it went: the wait the loss set holds', async () => {
  const place = memoryFilePlace();
  const d = await device(place);
  const id = await d.backups.add('memory-file');
  await d.backups.check(id);
  let puts = 0;
  let lose = () => {};
  /** The first upload waits to be lost; any after it is lost at once. */
  const lost = new Promise((resolve) => { lose = () => resolve(undefined); });
  place.type.put = async () => {
    puts++;
    await lost;
    throw Object.assign(new TargetError('other', 'It broke.'), { said: { code: 'cut', where: 'dav.example' } });
  };
  const byHand = d.backups.backUp(id);
  await until(() => puts === 1);
  const auto = looking(d, d.now); // by the clock the hold's wait is set by
  try {
    await aWhile();
    lose();
    await assert.rejects(byHand);
    await aWhile();
    await auto.tick();
    assert.deepEqual([puts, /** @type {any} */ ((await d.backups.get(id))?.hold).count], [1, 1]);
  } finally {
    auto.stop();
  }
});

test("a look that backed one place up starts nothing for the next while a Back up now of it, asked meanwhile, runs", async () => {
  const shared = memoryPlace();
  const d = await device(shared);
  const first = await placeOn(d);
  const second = await placeOn(d);
  await d.backups.check(first);
  await d.backups.check(second);
  /** @type {(() => void)[]} */
  const letGo = [];
  const { put } = shared.type;
  shared.type.put = async (c, a, o) => {
    await new Promise((resolve, reject) => {
      letGo.push(() => resolve(undefined));
      o.signal.addEventListener('abort', () => reject(o.signal.reason), { once: true });
    });
    return put(c, a, o);
  };
  const auto = looking(d);
  try {
    await until(() => letGo.length === 1); // the look's own, to the first place
    const byHand = d.backups.backUp(second);
    letGo[0]();
    await until(() => letGo.length === 2); // by hand, to the second
    await aWhile();
    d.backups.stop(second);
    await assert.rejects(byHand, { name: 'AbortError' });
    await aWhile();
    assert.equal(letGo.length, 2);
  } finally {
    letGo.forEach((go) => go());
    auto.stop();
  }
});

test("what they change at a place while the look uploads to another holds: turned off, off on mobile data, or removed, it gets no backup, and the next place does", async () => {
  for (const [what, connection, start, change] of /** @type {const} */ ([
    ['its automatic backups turned off', 'wifi', {}, (/** @type {any} */ d, /** @type {string} */ id) => d.backups.update(id, { auto: 'off' })],
    ['"Also over mobile data" turned off', 'cellular', { mobileData: true }, (/** @type {any} */ d, /** @type {string} */ id) => d.backups.update(id, { mobileData: false })],
    ['removed', 'wifi', {}, (/** @type {any} */ d, /** @type {string} */ id) => d.backups.remove(id)],
  ])) {
    const shared = memoryPlace();
    const d = await device(shared);
    /** @type {string[]} */
    const ids = [];
    for (const where of ['a', 'b', 'c']) {
      const id = await placeOn(d);
      await d.backups.update(id, { config: { where }, ...start });
      await d.backups.check(id);
      ids.push(id);
    }
    /** @type {string[]} */
    const to = [];
    let letGo = () => {};
    const held = new Promise((resolve) => { letGo = () => resolve(undefined); });
    const { put } = shared.type;
    shared.type.put = async (c, a, o) => {
      to.push(c.config.where);
      if (to.length === 1) await held;
      return put(c, a, o);
    };
    const auto = startAutoBackup({
      backups: d.backups, store: d.store, timings: { ...TIMINGS, tickMs: 24 * H }, now: () => Date.now() + TIMINGS.quietMs + 1000,
      env: () => ({ visible: true, connection }), onHold: () => {},
    });
    try {
      await until(() => to.length === 1); // the first place's upload is under way
      await change(d, ids[1]);
      letGo();
      await auto.tick(); // the same look, to its end
      assert.deepEqual(to, ['a', 'c'], what);
    } finally {
      letGo();
      auto.stop();
    }
  }
});

test('on a phone too full to keep anything, a backup that went up without being kept as one goes again after an hour, not at each look', async () => {
  for (const [kind, shared] of /** @type {const} */ ([['a whole file', memoryFilePlace()], ['a git place', memoryPlace()]])) {
    const d = await device(shared);
    let full = false;
    const { store } = /** @type {any} */ (d); // the backups' store and the workspace's
    const tx = store.tx.bind(store);
    store.tx = (/** @type {any} */ names, /** @type {string} */ mode, /** @type {any} */ fn) => (full && mode === 'readwrite' ? Promise.reject(new DOMException('full', 'QuotaExceededError')) : tx(names, mode, fn));
    const id = kind === 'a git place' ? await placeOn(d) : await d.backups.add(shared.type.type);
    await d.backups.check(id);
    let sent = 0;
    const { put } = shared.type;
    shared.type.put = async (/** @type {any[]} */ ...a) => { sent++; return /** @type {any} */ (put)(...a); };
    full = true;
    let looks = 0;
    const auto = startAutoBackup({
      backups: d.backups, store: d.store, timings: { ...TIMINGS, tickMs: 24 * H }, now: () => d.now() + TIMINGS.quietMs + 1000,
      env: () => ({ visible: true, connection: 'unknown' }), onHold: () => {},
    });
    try {
      for (; looks < 10; looks++) {
        await auto.tick();
        d.later(60_000);
      }
      assert.equal(sent, 1, kind);
      d.later(H);
      await auto.tick();
      assert.equal(sent, 2, `${kind}, an hour later`);
    } finally {
      auto.stop();
    }
  }
});

// The emulator pass (m9 #5): a simulated trip writes its log by the simulation's clock, days ahead, and
// automatic backups waited for "changes still coming" until that date.
test('changedSince: a log entry dated in the future counts as a change, never as a recent one', async () => {
  const d = await device(memoryPlace());
  const seqs = await seqsNow(d.store);
  const sim = await createTrip(d.ws, { title: 'Big Sur (simulation)' });
  const now = Date.now();
  await logEvent(d.store, sim, { type: 'trigger.fired', data: {} }, now + 30 * 24 * H);
  const ahead = await changedSince(d.store, seqs, now);
  assert.equal(ahead.changed, true);
  assert.ok(ahead.lastChangeAt === null || ahead.lastChangeAt <= now, 'not in the future');
  // A real change in another trip still holds a backup back while it is recent.
  await d.ws.write(d.trip, '/notes/now.md', 'x', { author: 'user' });
  const both = await changedSince(d.store, seqs, Date.now());
  assert.ok((both.lastChangeAt ?? 0) >= now && (both.lastChangeAt ?? 0) <= Date.now());
});

test('startAutoBackup backs up with a simulated trip on the device, once its real changes are quiet', async () => {
  const shared = memoryPlace();
  const d = await device(shared);
  const id = await placeOn(d);
  await d.backups.check(id);
  const sim = await createTrip(d.ws, { title: 'Big Sur (simulation)' });
  await logEvent(d.store, sim, { type: 'trigger.fired', data: {} }, Date.now() + 30 * 24 * H);
  const auto = startAutoBackup({
    backups: d.backups, store: d.store, timings: { ...TIMINGS, tickMs: 24 * H }, now: () => Date.now() + TIMINGS.quietMs + 1000,
    env: () => ({ visible: true, connection: 'wifi' }), onHold: () => {},
  });
  try {
    await auto.tick();
    assert.equal(shared.kept.length, 1);
  } finally {
    auto.stop();
  }
});

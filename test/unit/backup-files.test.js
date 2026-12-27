import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peekArchive, NeedsPassphraseError } from '../../src/core/archive.js';
import { SYS } from '../../src/core/scopes.js';
import { backupFileName, parseBackupFileName, TargetError } from '../../src/core/storage-types.js';
import { deviceId, setTarget } from '../../src/core/backup-targets.js';
import { createBackups, holdWords } from '../../src/core/backup.js';
import { memoryFilePlace, device, everything, until } from './backup-kit.js';

/** Backups made a moment apart get names that sort apart. */
const later = () => new Promise((resolve) => setTimeout(resolve, 5));

/**
 * A device whose log refuses the entries `no` says, as a full phone does. @param {ReturnType<typeof memoryFilePlace>} place
 * @param {(type: string) => boolean} no
 */
const refusing = (place, no) => device(place, 'iPhone', undefined, () => true, (store) => ({ ...store, tx: /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => store.tx(stores, mode, (t) => fn({ ...t, appendEvent: (/** @type {string} */ scope, /** @type {any} */ ev) => {
  if (no(ev.type)) throw new Error('the phone refused the write');
  return t.appendEvent(scope, ev);
} }))) }));

/** @param {Awaited<ReturnType<typeof device>>} d @param {Record<string, any>} [o] */
async function filePlaceOn(d, o = {}) {
  const id = await d.backups.add('memory-file');
  if (Object.keys(o).length) await d.backups.update(id, o);
  await d.backups.check(id);
  return id;
}

test('a whole-file backup is named for when, and which device, made it (spec §12.2 file names)', () => {
  const at = Date.UTC(2026, 9, 16, 18, 4, 5, 123);
  const name = backupFileName({ at, label: 'Android phone', device: 'k3j2h4l1abcd', encrypted: false });
  assert.equal(name, 'annai-backup-20261016T180405123Z-android-phone-k3j2h4l1abcd.annai.zip');
  assert.deepEqual(parseBackupFileName(name), { id: name, at, device: 'k3j2h4l1abcd', label: 'Android phone', encrypted: false });
  const sealed = backupFileName({ at, label: 'iPhone', device: 'k3j2h4l1abcd', encrypted: true });
  assert.equal(sealed, 'annai-backup-20261016T180405123Z-iphone-k3j2h4l1abcd.annai');
  assert.deepEqual([parseBackupFileName(sealed)?.label, parseBackupFileName(sealed)?.encrypted], ['iPhone', true]);
  for (const other of ['annai-backup-2026-10-16.annai.zip', 'notes.txt', 'annai-backup-20261016T180405123Z-iphone-short.annai.zip', '']) {
    assert.equal(parseBackupFileName(other), null, other);
  }
});

test('a whole-file backup is the archive file, named for this device, and comes back as it went', async () => {
  const place = memoryFilePlace();
  const d = await device(place);
  const id = await filePlaceOn(d);
  const result = await d.backups.backUp(id);
  const [name] = [...place.files.keys()];
  assert.equal(result.id, name);
  assert.deepEqual([parseBackupFileName(name)?.label, parseBackupFileName(name)?.encrypted], ['iPhone', false]);
  assert.equal((await d.backups.get(id))?.last?.id, name);
  const opened = await peekArchive(await d.backups.download(id, name));
  assert.ok(opened.manifest.scopes.some((s) => s.record.id === d.trip));
});

test('encrypted with the passphrase annai keeps for the place; API keys only when ticked (spec §12.2)', async () => {
  const place = memoryFilePlace();
  const d = await device(place);
  await d.store.tx(['secrets'], 'readwrite', (t) => t.putSecret('endpoint:x', 'sk-model-key-0001'));
  const id = await filePlaceOn(d);
  await assert.rejects(d.backups.update(id, { encrypt: true }), (e) => e instanceof TargetError && e.kind === 'setup' && /passphrase/.test(e.message));
  await assert.rejects(d.backups.update(id, { keys: true }), (e) => e instanceof TargetError && /only in encrypted backups/.test(e.message));
  await d.backups.update(id, { encrypt: true, passphrase: 'pine needle' });
  assert.notEqual((await d.backups.get(id))?.checked, null, 'a passphrase is no new sign-in');
  assert.deepEqual(await d.backups.savedSecrets(id), ['passphrase']);
  const first = await d.backups.backUp(id);
  assert.match(first.id, /\.annai$/);
  assert.deepEqual((await d.backups.remote(id)).map((b) => b.encrypted), [true], 'the listing says which backups are encrypted');
  const blob = await d.backups.download(id, first.id);
  await assert.rejects(peekArchive(blob), NeedsPassphraseError);
  assert.equal((await peekArchive(blob, 'pine needle')).manifest.secrets, undefined);
  await d.backups.update(id, { keys: true });
  await later();
  const second = await d.backups.backUp(id);
  const withKeys = await peekArchive(await d.backups.download(id, second.id), 'pine needle');
  assert.equal(typeof withKeys.manifest.secrets, 'string');
  // The model's key travels; the backup place's own sign-in never does (its screen says so).
  const ids = JSON.parse(new TextDecoder().decode(await withKeys.zip.read(/** @type {string} */ (withKeys.manifest.secrets)))).map((/** @type {any} */ x) => x.id);
  assert.deepEqual(ids, ['endpoint:x']);
  // A new passphrase: the old backup opens with the old one, the next with the new one.
  await d.backups.update(id, { passphrase: 'cedar bark' });
  await later();
  const third = await d.backups.backUp(id);
  await peekArchive(await d.backups.download(id, first.id), 'pine needle');
  await peekArchive(await d.backups.download(id, third.id), 'cedar bark');
  // Unticking encryption unticks the keys too.
  await d.backups.update(id, { encrypt: false });
  assert.deepEqual([(await d.backups.get(id))?.encrypt, (await d.backups.get(id))?.keys], [false, false]);
  const text = await everything(d.store);
  assert.equal(text.includes('pine needle') || text.includes('cedar bark'), false);
});

test('single writer, for whole files: a newer backup from another device pauses this one (spec §12.4)', async () => {
  const place = memoryFilePlace();
  const phone = await device(place, 'iPhone');
  const android = await device(place, 'Android phone');
  const a = await filePlaceOn(phone);
  await phone.backups.backUp(a);
  const b = await filePlaceOn(android);
  assert.equal((await android.backups.get(b))?.hold?.kind, 'newer');
  await later();
  await android.backups.backUp(b, { over: true });
  await assert.rejects(phone.backups.backUp(a), (e) => e instanceof TargetError && e.kind === 'newer' && e.remote?.label === 'Android phone');
  assert.equal(place.files.size, 2);
});

test("where this device encrypts its backups, a newer backup another device made without encryption is offered all the same, and marked in the place's list", async () => {
  const place = memoryFilePlace();
  const lost = await device(place, 'iPhone');
  await lost.backups.backUp(await filePlaceOn(lost));
  const fresh = await device(place, 'Android phone');
  const a = await filePlaceOn(fresh, { encrypt: true, passphrase: 'pine needle' });
  const { newer } = await fresh.backups.check(a);
  assert.deepEqual([newer?.label, newer?.encrypted, (await fresh.backups.get(a))?.hold?.kind], ['iPhone', false, 'newer']);
  await assert.rejects(fresh.backups.backUp(a), (e) => e instanceof TargetError && e.kind === 'newer');
});

test("keeps the last few of this device's backups; another device's are never deleted; a failed deletion is no failed backup", async () => {
  const place = memoryFilePlace();
  const phone = await device(place);
  const android = await device(place, 'Android phone');
  await android.backups.backUp(await filePlaceOn(android));
  const a = await filePlaceOn(phone, { keep: 2 });
  for (let i = 0; i < 4; i++) {
    await later();
    await phone.backups.backUp(a, { over: true });
  }
  const mine = () => [...place.files.keys()].filter((n) => n.includes('-iphone-')).sort();
  assert.equal(mine().length, 2);
  assert.equal([...place.files.keys()].filter((n) => n.includes('-android-phone-')).length, 1);
  assert.equal((await phone.backups.get(a))?.last?.id, mine().at(-1));
  place.failDeleteNext(new TargetError('other', 'The server said no.'));
  await later();
  await phone.backups.backUp(a);
  assert.equal(mine().length, 3);
  const errors = await phone.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['backup.error'] }));
  assert.deepEqual([errors.at(-1)?.data.kind, errors.at(-1)?.data.message], ['prune', 'The server said no.']);
  assert.ok((await phone.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['backup.prune'] }))).length >= 2);
  assert.equal((await phone.backups.get(a))?.hold, null);
});

test("a clean-up that a Stop ends at once is no error: the backup counts, and the older ones wait for the next", async () => {
  const place = memoryFilePlace();
  const phone = await device(place);
  const a = await filePlaceOn(phone, { keep: 1 });
  await phone.backups.backUp(a);
  await later();
  let waiting = false;
  place.type.delete = () => new Promise(() => { waiting = true; });
  const run = phone.backups.backUp(a);
  await until(() => waiting);
  phone.backups.stop(a);
  assert.ok((await run).id);
  assert.deepEqual(await phone.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['backup.error'] })), []);
  assert.equal((await phone.backups.get(a))?.hold, null);
});

test("a whole-file place that can't be reached is found out before anything is built: the phone reads none of its files for a backup that can't go", async () => {
  const place = memoryFilePlace();
  let read = 0;
  const phone = await device(place, 'iPhone', undefined, () => true, (store) => ({ ...store, tx: /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => store.tx(stores, mode, (t) => fn({ ...t, getBlob: (/** @type {string} */ hash) => {
    read++;
    return t.getBlob(hash);
  } }))) }));
  const id = await filePlaceOn(phone);
  await phone.backups.backUp(id);
  assert.ok(read > 0, 'a backup reads what it holds');
  read = 0;
  place.type.list = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(phone.backups.backUp(id), (e) => e instanceof TargetError && e.kind === 'other');
  assert.equal(read, 0);
});

test('a whole-file backup asks its place for the list once, and the older ones go by it, whatever order it came in', async () => {
  const place = memoryFilePlace();
  const phone = await device(place);
  const id = await filePlaceOn(phone, { keep: 2 });
  const { list } = place.type;
  let asked = 0;
  place.type.list = async () => {
    asked++;
    return (await list()).reverse();
  };
  /** @type {string[]} */
  const made = [];
  for (let i = 0; i < 4; i++) {
    await later();
    made.push((await phone.backups.backUp(id)).id);
  }
  assert.equal(asked, 4);
  assert.deepEqual([...place.files.keys()].sort(), made.slice(-2));
});

test('the backup just made is never the one deleted, whatever a clock that ran ahead dated an earlier one', async () => {
  for (const keep of [1, 2]) {
    const place = memoryFilePlace();
    const phone = await device(place);
    const id = await filePlaceOn(phone, { keep });
    const ahead = backupFileName({ at: Date.now() + 86_400_000, label: 'iPhone', device: await deviceId(phone.ws), encrypted: false });
    place.files.set(ahead, new Blob(['made while the clock ran a day ahead']));
    const first = await phone.backups.backUp(id, { over: true });
    assert.deepEqual([...place.files.keys()].sort(), (keep === 1 ? [first.id] : [first.id, ahead]).sort(), `keep ${keep}`);
    await later();
    const second = await phone.backups.backUp(id, { over: true });
    assert.ok(place.files.has(second.id));
    assert.equal(place.files.size, keep);
  }
});

test('a backup whose log entry the phone refused is still the last confirmed one: it stays after the next', async () => {
  const place = memoryFilePlace();
  let refuse = false;
  const phone = await refusing(place, (type) => refuse && type === 'backup');
  const id = await filePlaceOn(phone, { keep: 2 });
  await phone.backups.backUp(id);
  await later();
  refuse = true;
  const unlogged = (await phone.backups.backUp(id)).id;
  refuse = false;
  await later();
  const next = (await phone.backups.backUp(id)).id;
  assert.deepEqual([...place.files.keys()].sort(), [unlogged, next].sort());
});

test('a file annai has no word of sending counts as any backup does, however old, and goes as the older ones do', async () => {
  const place = memoryFilePlace();
  const phone = await device(place);
  const id = await filePlaceOn(phone, { keep: 2 });
  const old = backupFileName({ at: Date.now() - 86_400_000, label: 'iPhone', device: await deviceId(phone.ws), encrypted: false });
  place.files.set(old, new Blob(['made before the log']));
  const first = (await phone.backups.backUp(id, { over: true })).id;
  assert.deepEqual([...place.files.keys()].sort(), [old, first].sort());
  await later();
  const second = (await phone.backups.backUp(id)).id;
  assert.deepEqual([...place.files.keys()].sort(), [first, second].sort());
});

test("annai's storage gone back to an earlier day (a computer restored from its own backup, a snapshot): the backups made since, which its log no longer holds, are no halves", async () => {
  const place = memoryFilePlace();
  const phone = await device(place);
  const id = await filePlaceOn(phone);
  /** @type {string[]} */
  const made = [];
  const backUp = async () => {
    await later();
    made.push((await phone.backups.backUp(id)).id);
  };
  await backUp();
  await backUp();
  const then = await phone.store.tx(['events'], 'readonly', (t) => t.lastSeq(SYS));
  const { last } = /** @type {any} */ (await phone.backups.get(id));
  await backUp();
  await backUp();
  // Back to the moment after the second: the log and the place's record as they were then.
  await phone.store.tx(['events'], 'readwrite', async (t) => { for (const e of await t.listEvents(SYS)) if (e.seq > then) await t.deleteEvent(SYS, e.seq); });
  await setTarget(phone.ws, id, { last });
  await backUp();
  assert.deepEqual([...place.files.keys()].sort(), made.slice(-3).sort());
});

test("someone else's plugin whose put gives another id than its list does keeps as many as any: what annai sent is told by the name it sent", async () => {
  const place = memoryFilePlace();
  const put = place.type.put;
  let n = 0;
  place.type.put = async (c, a, o) => ({ ...(await put(c, a, o)), id: `object-${++n}` });
  const phone = await device(place);
  const id = await filePlaceOn(phone);
  const left = [];
  for (let i = 0; i < 6; i++) {
    await later();
    await phone.backups.backUp(id);
    left.push(place.files.size);
  }
  assert.deepEqual(left, [1, 2, 3, 3, 3, 3]);
});

test('a place removed and added again: the backups made before are backups, none of them a half', async () => {
  const place = memoryFilePlace();
  const phone = await device(place);
  /** @type {string[]} */
  const made = [];
  let id = await filePlaceOn(phone);
  for (let i = 0; i < 2; i++) {
    await later();
    made.push((await phone.backups.backUp(id)).id);
  }
  await phone.backups.remove(id);
  id = await filePlaceOn(phone);
  await later();
  made.push((await phone.backups.backUp(id)).id);
  assert.deepEqual([...place.files.keys()].sort(), made.sort());
});

test('a phone whose log takes no entry of a backup, neither that one goes nor that one was accepted, deletes none of them as a half', async () => {
  const place = memoryFilePlace();
  const phone = await refusing(place, (type) => type === 'backup' || type === 'backup.send');
  const id = await filePlaceOn(phone);
  /** @type {string[]} */
  const made = [];
  for (let i = 0; i < 3; i++) {
    await later();
    made.push((await phone.backups.backUp(id)).id);
  }
  assert.deepEqual([...place.files.keys()].sort(), made.sort());
});

test('a phone that refuses to write down that a file goes still backs up, and what a broken upload of it left counts as any backup does', async () => {
  const place = memoryFilePlace();
  const phone = await refusing(place, (type) => type === 'backup.send');
  const id = await filePlaceOn(phone);
  const first = (await phone.backups.backUp(id)).id;
  const { put } = place.type;
  place.type.put = async (c, a, o) => {
    await put(c, a, o); // the place keeps what came, and the answer is lost
    throw new TargetError('other', 'It broke.');
  };
  await later();
  await assert.rejects(phone.backups.backUp(id), (e) => e instanceof TargetError && e.message === 'It broke.');
  place.type.put = put;
  await later();
  const next = (await phone.backups.backUp(id)).id;
  assert.equal(place.files.size, 3);
  assert.ok(place.files.has(first) && place.files.has(next));
});

/** n backups that arrive at a place, made a moment apart; their names. @param {Awaited<ReturnType<typeof device>>['backups']} backups @param {string} id @param {number} n */
async function arrive(backups, id, n) {
  /** @type {string[]} */
  const names = [];
  for (let i = 0; i < n; i++) {
    await later();
    names.push((await backups.backUp(id)).id);
  }
  return names;
}

test('annai closed in the middle of an upload, where nothing of that try ever runs again: the half the place keeps costs no good backup', async () => {
  const place = memoryFilePlace();
  const phone = await device(place);
  const id = await filePlaceOn(phone);
  const made = await arrive(phone.backups, id, 3);
  const { put } = place.type;
  let up = false;
  place.type.put = async (c, a, o) => {
    await put(c, a, o);
    up = true;
    return new Promise(() => {});
  };
  await later();
  phone.backups.backUp(id);
  await until(() => up);
  place.type.put = put;
  const again = createBackups({ store: phone.store, ws: phone.ws, registry: phone.registry, app: 'test', label: 'iPhone', noun: 'phone', now: phone.now });
  const [next] = await arrive(again, id, 1);
  assert.deepEqual([...place.files.keys()].sort(), [made[1], made[2], next].sort());
});

test('a half left at the place by a place since removed is still a half', async () => {
  const place = memoryFilePlace();
  const phone = await device(place);
  let id = await filePlaceOn(phone);
  const made = await arrive(phone.backups, id, 3);
  const { put } = place.type;
  place.type.put = async (c, a, o) => {
    await put(c, a, o);
    throw new TargetError('other', 'It broke.');
  };
  await later();
  await assert.rejects(phone.backups.backUp(id));
  place.type.put = put;
  await phone.backups.remove(id);
  id = await filePlaceOn(phone);
  const [next] = await arrive(phone.backups, id, 1);
  assert.deepEqual([...place.files.keys()].sort(), [made[1], made[2], next].sort());
});

test('a whole file over the limit waits for the user, before anything is sent', async () => {
  const place = memoryFilePlace();
  const d = await device(place);
  const id = await filePlaceOn(d);
  await assert.rejects(d.backups.backUp(id, { maxUpload: 10, reason: 'auto' }), (e) => e instanceof TargetError && e.kind === 'large' && (e.bytes ?? 0) > 10);
  assert.equal(place.files.size, 0);
});

test("minors 23: single writer, for whole files, with a clock that is behind: another device's backup made after this one's base is newer, whatever its time says", async () => {
  const place = memoryFilePlace();
  const phone = await device(place, 'iPhone');
  /** The Android phone's backups, by its clock, an hour behind. */
  const android = () => {
    const name = backupFileName({ at: Date.now() - 3_600_000, label: 'Android phone', device: 'k3j2h4l1abcd', encrypted: false });
    place.files.set(name, new Blob(['a backup']));
    return name;
  };
  android();
  const a = await filePlaceOn(phone);
  await phone.backups.backUp(a, { over: true });
  await later();
  await phone.backups.backUp(a);
  assert.equal((await phone.backups.get(a))?.hold, null);
  // The Android phone backs up after the iPhone did; its file says an hour earlier.
  await later();
  const skewed = android();
  await assert.rejects(phone.backups.backUp(a), (e) => e instanceof TargetError && e.kind === 'newer' && e.remote?.id === skewed);
  assert.equal((await phone.backups.check(a)).newer?.id, skewed, 'its screen says so too');
  // Backed up over it, it is known: the next backup goes ahead.
  await later();
  await phone.backups.backUp(a, { over: true });
  await later();
  await phone.backups.backUp(a);
  assert.equal((await phone.backups.get(a))?.hold, null);
  // A device it never saw, whose clock is a day behind: newer too.
  const stranger = backupFileName({ at: Date.now() - 86_400_000, label: 'iPad', device: 'q8w7e6r5t4y3', encrypted: false });
  place.files.set(stranger, new Blob(['a backup']));
  await later();
  await assert.rejects(phone.backups.backUp(a), (e) => e instanceof TargetError && e.kind === 'newer' && e.remote?.id === stranger);
});

test('minors 25: a change that fails its checks keeps nothing of itself: no new sign-in, no new passphrase', async () => {
  const place = memoryFilePlace();
  const d = await device(place);
  const id = await filePlaceOn(d);
  await d.backups.update(id, { secret: { token: 'old-token-0001' }, encrypt: true, passphrase: 'pine needle' });
  const secret = () => d.store.tx(['secrets'], 'readonly', (t) => t.getSecret(`backup:${id}`));
  const before = await secret();
  await assert.rejects(d.backups.update(id, { secret: { token: 'new-token-0002' }, passphrase: '' }), /Type a passphrase/);
  assert.deepEqual(await secret(), before);
  const fresh = await filePlaceOn(d);
  await assert.rejects(d.backups.update(fresh, { secret: { token: 'new-token-0002' }, passphrase: 'cedar bark', keys: true }), /only in encrypted backups/);
  assert.equal(await d.store.tx(['secrets'], 'readonly', (t) => t.getSecret(`backup:${fresh}`)), undefined);
});

test('fix pass R1: "Back up over it" covers the place as the user saw it, every device listed then; a backup made after still gets its own decision', async () => {
  const place = memoryFilePlace();
  const phone = await device(place, 'iPhone');
  /** Another device's backup, made now. @param {string} label @param {string} id */
  const other = (label, id) => {
    const name = backupFileName({ at: Date.now(), label, device: id, encrypted: false });
    place.files.set(name, new Blob(['a backup']));
    return name;
  };
  const a = await filePlaceOn(phone);
  await phone.backups.backUp(a);
  await later();
  other('Android phone', 'k3j2h4l1abcd');
  await later();
  const ipad = other('iPad', 'q8w7e6r5t4y3');
  await later();
  await assert.rejects(phone.backups.backUp(a), (e) => e instanceof TargetError && e.kind === 'newer' && e.remote?.id === ipad);
  // One tap goes over both: the Android's backup was there when the user saw the iPad's.
  await later();
  await phone.backups.backUp(a, { over: true });
  assert.equal((await phone.backups.get(a))?.hold, null);
  // Held again, found on the place's screen; the Android backs up before the user taps.
  await later();
  other('iPad', 'q8w7e6r5t4y3');
  assert.ok((await phone.backups.check(a)).newer);
  await later();
  const after = other('Android phone', 'k3j2h4l1abcd');
  await later();
  await assert.rejects(phone.backups.backUp(a, { over: true }), (e) => e instanceof TargetError && e.kind === 'newer' && e.remote?.id === after);
  await later();
  await phone.backups.backUp(a, { over: true });
  assert.equal((await phone.backups.get(a))?.hold, null);
});

test('a whole file cut by the phone going offline waits like any other failure, or it would go up again at each return of the signal', async () => {
  const place = memoryFilePlace();
  let on = true;
  const phone = await device(place, 'iPhone', undefined, () => on);
  const id = await filePlaceOn(phone);
  place.type.put = async () => {
    on = false;
    throw new TypeError('Failed to fetch');
  };
  for (const minutes of [15, 30, 60, 60]) {
    on = true;
    await assert.rejects(phone.backups.backUp(id));
    const hold = /** @type {any} */ ((await phone.backups.get(id))?.hold);
    assert.equal(hold.retryAt - phone.now(), minutes * 60_000);
    // The phone's connection is what went: not a word about the place, its limits or its browser access.
    assert.equal(holdWords(hold), "This phone was offline, so annai couldn't reach this place.");
  }
});

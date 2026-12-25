// A photo kept as taken (Settings → Photos → Keep originals) reaches a model as a copy, however small it is: its own file can hold where and when it was
// taken (spec §4.8). Each way a photo goes to a model has its own test here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { agentKit, idleAtOnce, rescript } from './agent-kit.js';
import { ingestPhoto, photoSettings } from '../../src/core/photos.js';
import { readPhotoMeta } from '../../src/core/photo-meta.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { writeRecap } from '../../src/core/after/recap.js';

const done = { toolCalls: [{ name: 'speak', input: { text: 'Got it.' } }, { name: 'sleep', input: {} }] };

/** A kit with one photo in its trip, small enough to go as it is: where it was taken is in its file. @param {any[]} script @param {boolean} keepOriginals */
async function kit(script, keepOriginals = true) {
  const k = await agentKit([script]);
  const bytes = new Uint8Array(await readFile(new URL('../fixtures/photos/upright.jpg', import.meta.url)));
  assert.ok(readPhotoMeta(bytes).place, 'the fixture says where it was taken');
  const { entry } = await ingestPhoto(k.ws, k.trip, Object.assign(new Blob([bytes], { type: 'image/jpeg' }), { name: 'IMG_1.jpg' }), { settings: photoSettings({ photos: { keepOriginals } }), codec: k.codec });
  assert.equal(Boolean(entry.meta?.original), keepOriginals);
  k.codec.calls.length = 0;
  /** Each picture the models were sent: whether it is the stored file, and where it says it was taken. */
  const sent = () => k.requests.flatMap((/** @type {any} */ r) => r.messages.flatMap((/** @type {any} */ m) => m.parts)).filter((/** @type {any} */ p) => p.type === 'image')
    .map((/** @type {any} */ p) => ({ stored: p.hash === entry.hash, place: readPhotoMeta(new Uint8Array(Buffer.from(p.data, 'base64'))).place }));
  return { ...k, path: `/trip${entry.path}`, sent };
}
const copy = { stored: false, place: undefined };

test('sent in the chat, a photo kept as taken goes as a copy; one annai encoded as it came in goes as it is', async () => {
  const k = await kit([done]);
  k.agent.send('What is this?', { photos: [{ path: k.path }] });
  await idleAtOnce(k);
  assert.deepEqual(k.sent(), [copy]);
  const stored = await kit([done], false);
  stored.agent.send('What is this?', { photos: [{ path: stored.path }] });
  await idleAtOnce(stored);
  assert.deepEqual([stored.sent(), stored.codec.calls.length], [[{ stored: true, place: undefined }], 0], 'no second encode');
});

test('read by Shiori, it goes as a copy', async () => {
  const k = await kit([]);
  await rescript(k, [{ toolCalls: [{ name: 'read', input: { path: k.path } }] }, done]);
  k.agent.send('What is in my photo?');
  await idleAtOnce(k);
  assert.deepEqual(k.sent(), [copy]);
});

test('made again after a model refused the copy, it is a copy again, not the stored file', async () => {
  // A limit the stored file is within too.
  const k = await kit([{ error: 'image', status: 400, message: 'image exceeds 5 MB maximum: 6000000 bytes > 200000 bytes' }, done]);
  k.agent.send('What is this?', { photos: [{ path: k.path }] });
  await idleAtOnce(k);
  assert.equal((await k.events(['photo.replace'])).length, 1);
  assert.deepEqual(k.sent(), [copy, copy]);
});

test("in the recap, it goes as a copy, and the Recap screen's words say nothing else of it", async () => {
  const k = await kit([{ text: '# A day\n\nWe drove.' }]);
  await updateAppSettings(k.ws, { photos: { keepOriginals: true } });
  const r = await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, codec: k.codec, locale: 'en-US' });
  assert.equal(r.photos, 1);
  assert.deepEqual(k.sent(), [copy]);
});

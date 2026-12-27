import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recapText, recapPhotos, writeRecap, recapError, RECAP_SYSTEM, RECAP_CHARS } from '../../src/core/after/recap.js';
import { AllFailedError } from '../../src/core/llm/fallback.js';
import { ProviderError } from '../../src/core/llm/contract.js';
import { readJourney } from '../../src/core/after/journey.js';
import { logEvent } from '../../src/core/events.js';
import { agentKit, fakeCodec } from './agent-kit.js';
import { at, iso, LA, BIXBY, HEARST } from './live-kit.js';
import { MORNING } from './after-kit.js';
import { saveModel } from '../../src/core/llm/config.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { ME } from '../../src/core/scopes.js';
import { NOT_TRANSCRIBED } from '../../src/core/voice/resolve.js';
import { FILES_ONLY, PHOTO_ONLY } from '../../src/core/handover.js';
import { setWords } from '../../src/core/l10n.js';

const RECAP = '# Big Sur, Thanksgiving\n\n## Friday, November 27\n\nBixby Bridge in the morning sun.';

/** A trip on a memory annai with the morning's road, a stamp, words, a card, a note and photos; a scripted utility model writes the recap. */
async function aTrip(/** @type {any[]} */ utility = [{ text: RECAP }], /** @type {any} */ o = {}) {
  const k = await agentKit([[{ text: '' }]], { utility, ...o });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA], start: '2026-11-27', end: '2026-11-28', party: [{ name: 'Alex', driver: true }, { name: 'Sam', age: 12, interests: ['tide pools'] }] }, { author: 'user' });
  await k.ws.write(k.trip, '/plan/bixby.json', { id: 'bixby', title: 'Bixby Bridge photo stop', fixed: false, start: { at: iso('09:45'), tz: LA }, place: { name: 'Bixby Creek Bridge', ...BIXBY } }, { author: 'user' });
  await k.ws.write(k.trip, '/plan/hearst.json', { id: 'hearst', title: 'Hearst Castle tour', fixed: true, start: { at: iso('16:30'), tz: LA }, place: { name: 'Hearst Castle', ...HEARST } }, { author: 'user' });
  for (const p of MORNING) await logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng, accuracy: 8 } }, p.at);
  await logEvent(k.store, k.trip, { type: 'trigger.fired', data: { watch: 'plan:bixby:arrived', type: 'plan', event: 'arrived', place: { name: 'Bixby Creek Bridge', ...BIXBY } } }, at('09:32'));
  await logEvent(k.store, k.trip, { type: 'out.show', data: { card: { title: 'Bixby Creek Bridge', text: 'Built in 1932.' } } }, at('09:35'));
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: 'Sam wants to see the sea lions.' } }, at('09:36'));
  await k.ws.write(k.trip, '/notes/day1.md', '# Day 1\nThe fog lifted at ten.\n', { author: 'shiori' });
  for (let i = 0; i < 8; i++) {
    await k.ws.write(k.trip, `/files/2026-11-27-10${i}0.jpg`, new TextEncoder().encode(`3000x${1000 + i * 150}`), { author: 'user', type: 'image/jpeg', meta: { taken: `2026-11-27T10:${i}0:00`, width: 3000, height: 1000 + i * 150 } }); // six different photos: identical ones go once (round 8)
  }
  return k;
}

test('the recap is written from the journey in words and lists, never the raw track (spec §13, §4.7, choice 4)', async () => {
  const k = await aTrip();
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  const text = recapText(j, { profile: '# Profile\n- What to call me: Alex', memory: '# Trip memory\n- Sam is vegetarian', notes: [{ path: '/trip/notes/day1.md', text: 'The fog lifted at ten.' }] });
  assert.match(text, /^# Big Sur\n/);
  assert.match(text, /Times are local, in America\/Los_Angeles\./);
  assert.match(text, /Travel party: Alex, driver; Sam, age 12, likes tide pools\./);
  assert.match(text, /2026-11-27\t09:2\d\t09:5\d\tstayed\tBixby Creek Bridge\t\tyes/);
  assert.match(text, /\tdrove \(partly unseen: the phone was locked or annai closed\)\t/);
  assert.match(text, /stayed \(partly unseen: the phone was locked or annai closed\)\tHearst Castle/); // two points of it an hour and a half apart, nothing seen between
  assert.match(text, /2026-11-27 09:35\tShiori \(card\)\tBixby Creek Bridge: Built in 1932\./);
  assert.match(text, /2026-11-27 09:36\ttraveler\tSam wants to see the sea lions\./);
  assert.match(text, /## The plan\nday\ttime\titem\tplace\tconstraint\tvisited\n/);
  assert.match(text, /Hearst Castle tour\tHearst Castle\tcan't be moved\tno/);
  assert.match(text, /\/trip\/files\/2026-11-27-1000\.jpg/);
  assert.match(text, /The fog lifted at ten\./);
  assert.match(text, /Sam is vegetarian/);
  assert.match(text, /What to call me: Alex/);
  // No location point goes as it is: at most a few positions, for unnamed stays (choice 4).
  assert.ok((text.match(/-121\.\d{3,}/g) ?? []).length <= 2, text);
});

test("the recap's plan says when an item's time is its booking's time Shiori isn't sure of, as every view of the plan does (the 固定 re-review's L2)", async () => {
  const k = await aTrip();
  await k.ws.write(k.trip, '/bookings/lodge.json', { id: 'lodge', kind: 'lodging', status: 'unverified', source: '/files/l.pdf', title: 'Cambria Test Lodge', unsure: ['start'], start: { at: iso('18:00'), tz: LA }, end: { at: '2026-11-28T11:00:00-08:00', tz: LA } }, { author: 'user' });
  await k.ws.write(k.trip, '/plan/lodge.json', { id: 'lodge', title: 'Check in at Cambria Test Lodge', fixed: true, booking: '/trip/bookings/lodge.json', start: { at: iso('18:00'), tz: LA } }, { author: 'user' });
  const text = recapText(await readJourney({ store: k.store, ws: k.ws, trip: k.trip }));
  assert.match(text, /\tCheck in at Cambria Test Lodge\t\tcan't be moved; not sure the time was read right\tno\n/);
  assert.match(text, /Hearst Castle tour\tHearst Castle\tcan't be moved\tno/);
});

test("the recap's plan shows an item's start alone: an unsure end of its booking doesn't mark a sure start (the review of booking-check, F1)", async () => {
  const k = await aTrip();
  const flight = (/** @type {string} */ id, /** @type {string[]} */ unsure) => k.ws.write(k.trip, `/bookings/${id}.json`, { id, kind: 'flight', status: 'unverified', source: `/files/${id}.pdf`, title: `${id} Test Air`, unsure, start: { at: iso('19:00'), tz: LA }, end: { at: iso('21:30'), tz: LA } }, { author: 'user' });
  const item = (/** @type {string} */ id) => k.ws.write(k.trip, `/plan/${id}.json`, { id, title: `Flight ${id}`, fixed: true, booking: `/trip/bookings/${id}.json`, start: { at: iso('19:00'), tz: LA }, end: { at: iso('21:30'), tz: LA } }, { author: 'user' });
  await flight('endmarked', ['end']);
  await flight('startmarked', ['start']);
  await item('endmarked');
  await item('startmarked');
  const text = recapText(await readJourney({ store: k.store, ws: k.ws, trip: k.trip }));
  assert.match(text, /\tFlight endmarked\t\tcan't be moved\tno\n/);
  assert.match(text, /\tFlight startmarked\t\tcan't be moved; not sure the time was read right\tno\n/);
});

test('a long trip fits the cap: the words are thinned evenly, the road and the stamps stay', async () => {
  const k = await aTrip();
  for (let i = 0; i < 3000; i++) await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: `Message ${i}: ${'blah '.repeat(60)}` } }, at('11:00') + i * 1000);
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  const text = recapText(j);
  assert.ok(text.length <= RECAP_CHARS, String(text.length));
  assert.match(text, /stayed\tBixby Creek Bridge/);
  assert.match(text, /Shiori \(card\)\tBixby Creek Bridge/); // the first line stays…
  assert.match(text, /Message 2999: /); // …and the last
  assert.match(text, /lines left out to fit/);
  assert.ok(!text.includes('blah '.repeat(61)), 'each line is cut to 300 characters');
});

test('six photos at most go with it, spread over the trip', async () => {
  const k = await aTrip();
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  assert.deepEqual(recapPhotos(j).map((p) => p.path), ['/files/2026-11-27-1000.jpg', '/files/2026-11-27-1010.jpg', '/files/2026-11-27-1030.jpg', '/files/2026-11-27-1040.jpg', '/files/2026-11-27-1060.jpg', '/files/2026-11-27-1070.jpg']);
});

test("a photo with no date added after the trip goes with no time, no stop's name and on no day, only its own position; one with a time goes with it, its day and its stop's name", async () => {
  const k = await aTrip();
  const photo = (/** @type {string} */ name, /** @type {any} */ meta) => k.ws.write(k.trip, `/files/${name}`, new TextEncoder().encode(`640x${480 + name.length}`), { author: 'user', type: 'image/jpeg', ...(meta ? { meta } : {}) });
  const days = async () => /^2026-11-27\t[\d.]+\t(.*)$/m.exec(recapText(await readJourney({ store: k.store, ws: k.ws, trip: k.trip })))?.[1];
  assert.equal(await days(), '2\t1\t8\t2'); // stays, stamps, photos, words
  await photo('bridge.jpg', { taken: '2026-11-27T09:40:00', place: { lat: BIXBY.lat + 0.002, lng: BIXBY.lng } }); // 220 m from it, the stop's name comes before its own position
  k.ws.now = () => at('10:00', '2026-12-05');
  await photo('friend.jpg', null);
  await photo('mei.jpg', { place: { lat: 37.9, lng: -122.5 } });
  assert.equal(await days(), '2\t1\t9\t2');
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  assert.match(recapText({ ...j, entries: [] }), /^not known\t\/trip\/files\/friend\.jpg\t\t$/m); // a trip with nothing else
  const text = recapText(j);
  assert.match(text, /^2026-11-27 09:40\t\/trip\/files\/bridge\.jpg\tBixby Creek Bridge\t$/m);
  assert.match(text, /\nnot known\t\/trip\/files\/friend\.jpg\t\t\nnot known\t\/trip\/files\/mei\.jpg\tnear 37\.900, -122\.500\t(\n|$)/);
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, codec: fakeCodec(), locale: 'en-US' });
  const captions = k.requests.at(-1).messages[0].parts.slice(1).filter((/** @type {any} */ p) => p.type === 'text').map((/** @type {any} */ p) => p.text);
  assert.deepEqual([captions[0], captions.at(-1)], ['Photo /trip/files/bridge.jpg, 2026-11-27 09:40:', 'Photo /trip/files/mei.jpg, time not known:']);
});

test("a photo taken while they were out from a stop goes by its own position, not by the stop's name; one with no position of its own, by the stop's", async () => {
  const k = await aTrip();
  const photo = (/** @type {string} */ name, /** @type {any} */ meta) => k.ws.write(k.trip, `/files/${name}`, new TextEncoder().encode(name), { author: 'user', type: 'image/jpeg', meta: { taken: '2026-11-27T17:00:00', ...meta } });
  await photo('beach.jpg', { place: { lat: HEARST.lat - 0.003, lng: HEARST.lng } }); // 330 m from the stop at Hearst Castle
  await photo('terrace.jpg', { place: { lat: HEARST.lat - 0.0025, lng: HEARST.lng } }); // 280 m
  await photo('hall.jpg', {});
  await logEvent(k.store, k.trip, { type: 'location', data: { lat: HEARST.lat, lng: HEARST.lng, accuracy: 8 } }, at('17:30')); // the stop is watched: its points are under an hour apart
  const text = recapText(await readJourney({ store: k.store, ws: k.ws, trip: k.trip }));
  assert.match(text, /\t\/trip\/files\/beach\.jpg\tnear 35\.682, -121\.166\t/);
  assert.match(text, /\t\/trip\/files\/terrace\.jpg\tHearst Castle\t/);
  assert.match(text, /\t\/trip\/files\/hall\.jpg\tHearst Castle\t/);
});

test('a stop or a drive that ends on another day says that day; one that ends on its own, the time alone', async () => {
  const text = async (/** @type {[number, any][]} */ points) => {
    const k = await aTrip();
    for (const [ts, p] of points) await logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng, accuracy: 8 } }, ts);
    return recapText(await readJourney({ store: k.store, ws: k.ws, trip: k.trip }));
  };
  assert.match(await text([]), /^2026-11-27\t16:40\t18:15\tstayed[^\t]*\tHearst Castle\t/m);
  assert.match(await text([[at('07:40', '2026-11-28'), HEARST]]), /^2026-11-27\t16:40\t2026-11-28 07:40\tstayed[^\t]*\tHearst Castle\t/m);
  const road = Array.from({ length: 11 }, (_, i) => /** @type {[number, any]} */ ([at('23:50') + i * 120_000, { lat: BIXBY.lat - i * 0.009, lng: BIXBY.lng }]));
  assert.match(await text(road), /^2026-11-27\t18:15\t2026-11-28 00:10\tdrove /m);
});

test('a stop annai did not watch for an hour or more in one go says so, and a photo with no position of its own taken then gets no name', async () => {
  const k = await aTrip();
  const photo = (/** @type {string} */ name, /** @type {string} */ hm, /** @type {any} */ meta = {}) => k.ws.write(k.trip, `/files/${name}`, new TextEncoder().encode(name), { author: 'user', type: 'image/jpeg', meta: { taken: `2026-11-27T${hm}:00`, ...meta } });
  const log = (/** @type {string} */ type, /** @type {string} */ hm) => logEvent(k.store, k.trip, { type, data: type === 'stood' ? {} : { lat: HEARST.lat, lng: HEARST.lng, accuracy: 8 } }, at(hm));
  // The stop at Hearst Castle from 16:40: watched between its points, and until 19:10.
  await log('location', '17:30');
  await log('location', '18:20');
  await log('stood', '19:10');
  await photo('hall.jpg', '19:05');
  await photo('later.jpg', '19:40');
  await photo('near.jpg', '19:40', { place: { lat: HEARST.lat - 0.0009, lng: HEARST.lng } }); // 100 m
  const text = async () => recapText(await readJourney({ store: k.store, ws: k.ws, trip: k.trip }));
  assert.match(await text(), /^2026-11-27\t16:40\t19:10\tstayed\tHearst Castle\t/m);
  await log('stood', '20:20'); // nothing for 70 minutes: unseen
  const said = await text();
  assert.match(said, /^2026-11-27\t16:40\t20:20\tstayed \(partly unseen: the phone was locked or annai closed\)\tHearst Castle\t/m);
  assert.match(said, /\t\/trip\/files\/hall\.jpg\tHearst Castle\t/);
  assert.match(said, /\t\/trip\/files\/later\.jpg\t\t/);
  assert.match(said, /\t\/trip\/files\/near\.jpg\tHearst Castle\t/);
});

test("a `stood` after the trip's days lengthens nothing", async () => {
  const k = await aTrip();
  const text = async () => recapText(await readJourney({ store: k.store, ws: k.ws, trip: k.trip }));
  await logEvent(k.store, k.trip, { type: 'stood', data: {} }, at('00:30', '2026-11-29')); // the trip's last day is the 28th
  assert.match(await text(), /^2026-11-27\t16:40\t18:15\tstayed[^\t]*\tHearst Castle\t/m);
  await logEvent(k.store, k.trip, { type: 'stood', data: {} }, at('23:30', '2026-11-28'));
  assert.match(await text(), /^2026-11-27\t16:40\t2026-11-28 23:30\tstayed[^\t]*\tHearst Castle\t/m);
});

test('the recap prompt tells the model never to write coordinates, and what to call a stop it has no name for', () => {
  assert.match(RECAP_SYSTEM, /never write coordinates/i);
  assert.match(RECAP_SYSTEM, /call it a stop/i);
});

test('the utility model writes /trip/recap.md, with request copies of the photos; the log names what was sent (spec §13, §4.8, §4.9)', async () => {
  const k = await aTrip();
  const r = await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, codec: fakeCodec(), locale: 'en-US' });
  assert.equal(r.photos, 6);
  assert.equal(await k.ws.readText(k.trip, '/recap.md'), `${RECAP}\n`);
  assert.equal((await k.ws.read(k.trip, '/recap.md'))?.entry.author, 'shiori');
  const asked = k.requests.at(-1);
  assert.equal(asked.system, RECAP_SYSTEM);
  const parts = asked.messages[0].parts;
  assert.equal(parts.filter((/** @type {any} */ p) => p.type === 'image').length, 6);
  assert.match(parts[1].text, /^Photo \/trip\/files\/2026-11-27-1000\.jpg, 2026-11-27 10:00:$/);
  const [entry] = await k.events(['recap']);
  assert.deepEqual([entry.data.path, entry.data.photos], ['/recap.md', 6]);
  assert.equal(entry.refs.length, 6); // the copies, named (§4.9)
  const [turn] = (await k.events(['model.turn'])).filter((e) => e.data.tag === 'recap');
  assert.ok(turn, 'the call is in the trace');
});

test("the recap's photos take at most 4 MiB as base64, a number of their own: a Largest request (MiB) still stored from before doesn't change it (U141, 2026-11-26)", async () => {
  const k = await aTrip();
  await updateAppSettings(k.ws, { shiori: { compaction: { maxRequestMiB: 1 } }, photos: { request: { maxBytes: 1024 * 1024 } } });
  // Eight photos of 700,000 bytes that go as they are, 933,336 characters each as base64: four fit in 4 MiB (3,733,344 of 4,194,304), a fifth would
  // not. Before U141 the room was half the stored size, 524,288 here, and none went.
  for (let i = 0; i < 8; i++) {
    await k.ws.write(k.trip, `/files/2026-11-27-10${i}0.jpg`, new TextEncoder().encode(String(i).repeat(700_000)), { author: 'user', type: 'image/jpeg', meta: { taken: `2026-11-27T10:${i}0:00`, width: 1500, height: 1000 } });
  }
  const r = await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, codec: fakeCodec(), locale: 'en-US' });
  assert.equal(r.photos, 4);
  const images = k.requests.at(-1).messages[0].parts.filter((/** @type {any} */ p) => p.type === 'image');
  assert.deepEqual(images.map((/** @type {any} */ p) => p.data.length), [933_336, 933_336, 933_336, 933_336], 'four, each as it was taken');
});

// It was told "their profile says which", and a new install's profile said "Language: English", whatever the user speaks; the profile
// has no Language line now. The language comes from the Languages setting, by the rule a summary's takes (compaction's summaryLanguage).
test('the recap is written in the language the Languages setting and the user\'s own words give, not a profile line', async () => {
  const k = await aTrip([{ text: RECAP }, { text: RECAP }]);
  await k.ws.write(ME, '/profile.md', '# Profile\n\n- Language: English\n', { author: 'user' });
  await updateAppSettings(k.ws, { languages: { spoken: ['en', 'ja'] } });
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: '明日は何時に出発する？' } }, at('10:30'));
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: '夕食はどこで食べますか' } }, at('10:31')); // two against the fixture's one English line, not a tie
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'en-US' });
  assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in Japanese, the language most of what the user wrote is in\.$/m);
  await updateAppSettings(k.ws, { languages: { spoken: ['en', 'ja'], answer: 'en' } });
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'en-US' });
  assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in English, the language Shiori answers in\.$/m);
  assert.doesNotMatch(RECAP_SYSTEM, /profile/);
  assert.match(RECAP_SYSTEM, /Write in the language the record names at its start\./);
});

// The languages build (2026-11-17): a real Japanese recap (Gemini 3.5 Flash Lite, Gemini's utility model) read translated, with "# Big Sur", "## 2026-11-27"
// and "## Highlights" in English in every one of four; with the Languages section's native-speaker sentence the title and days came in Japanese, and with
// the highlights' heading described rather than quoted, it did too (3 of 3).
test("the recap's request carries the native-speaker sentence, and quotes no heading's English words", async () => {
  const { NATIVE } = await import('../../src/core/languages.js');
  assert.ok(NATIVE && RECAP_SYSTEM.includes(NATIVE), 'the Languages section\'s sentence');
  assert.doesNotMatch(RECAP_SYSTEM, /Highlights/);
  assert.match(RECAP_SYSTEM, /a last "## " section, its heading the trip's highlights in the recap's language/);
});

// The language a summary is written in reads the user's words. annai's own placeholder for a heard line it couldn't write down is not
// theirs, and reads as English: summaryLanguage leaves it out for both callers, the recap's and compaction's.
test("a heard line annai couldn't write down is not the user's words: the recap's language is read from what they wrote or said", async () => {
  const k = await aTrip([{ text: RECAP }]);
  await updateAppSettings(k.ws, { languages: { spoken: ['en', 'ja'] } });
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: '明日は何時に出発する？' } }, at('10:30'));
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: '夕食はどこで食べますか' } }, at('10:31')); // two against the fixture's one English line, not a tie
  await logEvent(k.store, k.trip, { type: 'heard', data: { id: 'h-1' } }, at('11:00'));
  await logEvent(k.store, k.trip, { type: 'heard.text', actor: 'system', data: { of: 'h-1', text: NOT_TRANSCRIBED, by: null } }, at('11:00'));
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'en-US' });
  assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in Japanese, the language most of what the user wrote is in\.$/m);
});

// With nothing chosen and none of the user's words in the trip, the recap is in the phone's language, as Shiori's answers and compaction's summary
// are (summaryLanguage, one answer: the languages build's entry 3), never English by default; the screens' language doesn't decide it, as it
// doesn't decide hers.
test("with nothing chosen and none of the user's words, the recap is written in the phone's language, not the screens'", async () => {
  const k = await agentKit([[{ text: '' }]], { utility: [{ text: RECAP }, { text: RECAP }, { text: RECAP }, { text: RECAP }] });
  try {
    await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'ja-JP' });
    assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in Japanese, the language of the user's phone \(the user hasn't written anything yet\)\.$/m);
    setWords('ja', null);
    await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'en-US' });
    assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in English, the language of the user's phone \(the user hasn't written anything yet\)\.$/m);
    // Their words decide when there are some; a setting decides before either.
    await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: 'Where should we eat tonight?' } }, at('10:30'));
    await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'ja-JP' });
    assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in English, the language most of what the user wrote is in\.$/m);
    await updateAppSettings(k.ws, { languages: { spoken: ['ko'] } });
    await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'ja-JP' });
    assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in Korean, the first language the user speaks \(Korean\)\.$/m);
  } finally {
    setWords('en', null);
  }
});

// A trip's last lines are often "OK", "thanks", an emoji or one closing sentence in English: each line of 3 words or more counts once and the language with
// the most is the recap's, so a Japanese trip is recapped in Japanese, as main's (which read the whole trip) was, and not a quoted "sure" or English because of
// a "thanks" (the final review of langs-next, second opinion 3; the re-review of fix round 1, R1; the design check of 2026-11-17: no one line decides). A trip
// mostly in English is English.
test("a Japanese trip whose last lines are short replies or one English sentence is recapped in Japanese; a trip mostly in English is English", async () => {
  const k = await agentKit([[{ text: '' }]], { utility: [{ text: RECAP }, { text: RECAP }, { text: RECAP }, { text: RECAP }] });
  for (const [i, text] of ['今日は楽しかった', '明日は雨ですか', 'ok', 'hmm', 'sure'].entries()) await logEvent(k.store, k.trip, { type: 'msg.user', data: { text } }, at(`10:3${i}`));
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'ja-JP' });
  assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in Japanese, the language most of what the user wrote is in\.$/m);
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: 'thanks' } }, at('10:36'));
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'ja-JP' });
  assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in Japanese, the language most of what the user wrote is in\.$/m);
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: 'Thank you, that is all for today.' } }, at('10:37'));
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'ja-JP' });
  assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in Japanese, the language most of what the user wrote is in\.$/m, 'one English line against two Japanese');
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: 'Is the museum open today?' } }, at('10:38'));
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: 'Where should we eat tonight?' } }, at('10:39'));
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'ja-JP' });
  assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in English, the language most of what the user wrote is in\.$/m, 'three English lines against two Japanese');
});

// annai's own lines for a message with no words ("(a photo)", "(files)") are not the user's words either: a trip of only photos and files
// has none, so the phone's language decides, not a recap in whatever "(a photo)" reads as.
test("a trip whose only lines are photos and files has none of the user's words: the recap is written in the phone's language", async () => {
  const k = await agentKit([[{ text: '' }]], { utility: [{ text: RECAP }, { text: RECAP }] });
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: PHOTO_ONLY } }, at('10:30'));
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'ja-JP' });
  assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in Japanese, the language of the user's phone \(the user hasn't written anything yet\)\.$/m);
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: FILES_ONLY } }, at('10:31'));
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'ja-JP' });
  assert.match(k.requests.at(-1).messages[0].parts[0].text, /^Write the recap in Japanese, the language of the user's phone \(the user hasn't written anything yet\)\.$/m);
});

test('no photos go to a model that takes none; a model that answers nothing, or none at all, is a plain error and nothing is written', async () => {
  const k = await aTrip([{ text: RECAP }], { models: [{ input: ['text'] }] });
  await saveModel(k.ws, { id: 'm-u', provider: 'pv-u', ability: 'chat', template: null, user: { providerId: 'model-u', prices: { input: 1, output: 1 }, input: ['text'] }, created: 0 });
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, codec: fakeCodec(), locale: 'en-US' });
  assert.equal(k.requests.at(-1).messages[0].parts.length, 1);

  const empty = await aTrip([{ text: '   ' }]);
  await assert.rejects(writeRecap({ store: empty.store, ws: empty.ws, llm: empty.llm, trip: empty.trip, locale: 'en-US' }), /The model sent back an empty recap\. Try again, or put another model first in the utility role \(Settings → Models\)\./);
  assert.equal(await empty.ws.read(empty.trip, '/recap.md'), undefined);
  assert.deepEqual(await empty.events(['recap']), []);

  const none = await agentKit([]);
  await assert.rejects(writeRecap({ store: none.store, ws: none.ws, llm: none.llm, trip: none.trip, locale: 'en-US' }), /No model is set up to write the recap\. Add one in Settings → Models\./);
});

test('an arrival whose stay the road doesn\'t show is "arrived" in the recap, not a stay of no time', async () => {
  const k = await aTrip();
  await logEvent(k.store, k.trip, { type: 'location', data: { lat: 35.5641, lng: -121.0807 } }, at('18:40'));
  await logEvent(k.store, k.trip, { type: 'trigger.fired', data: { type: 'plan', event: 'arrived', place: { name: 'Cambria Pines Lodge', lat: 35.5641, lng: -121.0807 } } }, at('18:42'));
  const text = recapText(await readJourney({ store: k.store, ws: k.ws, trip: k.trip }));
  assert.match(text, /2026-11-27\t18:42\t18:42\tarrived\tCambria Pines Lodge\t\tyes/);
});

test("why a recap wasn't written, in plain words with what to do next", () => {
  assert.equal(recapError(new AllFailedError([{ model: 'm', name: 'Haiku', outcome: 'auth', ms: 1, error: 'invalid x-api-key' }])), 'No model could write it. Haiku: Invalid x-api-key. Check Settings → Models, then try again.');
  // Each model's failure in words, as the card says it: never an outcome's code (the L5f review).
  assert.equal(recapError(new AllFailedError([{ model: 'a', name: 'a-model', outcome: 'benched', ms: 0 }, { model: 'b', name: 'b-model', outcome: 'auth', ms: 1 }])),
    'No model could write it. a-model: It is resting for a few minutes after an error. b-model: The key was rejected. Check it in Settings → Models. Check Settings → Models, then try again.');
  assert.equal(recapError(new AllFailedError([])), 'No model is set for the utility or main role. Add one in Settings → Models.');
  assert.equal(recapError(new ProviderError('rate', 'slow down')), 'The provider says too many requests for now. Try again in a while.');
  assert.equal(recapError(new Error('The model sent back an empty recap.')), 'The model sent back an empty recap.');
});

test("the card for a recap that wasn't written names each model by its provider's name first (the user, 2026-11-16)", () => {
  const names = (/** @type {string} */ n) => `Acme / ${n}`;
  assert.equal(recapError(new AllFailedError([{ model: 'm', name: 'Haiku', outcome: 'auth', ms: 1, error: 'invalid x-api-key' }]), { names }),
    'No model could write it. Acme / Haiku: Invalid x-api-key. Check Settings → Models, then try again.');
  assert.equal(recapError(new AllFailedError([{ model: 'm', name: 'Haiku', outcome: 'auth', ms: 1, error: 'invalid x-api-key' }])), 'No model could write it. Haiku: Invalid x-api-key. Check Settings → Models, then try again.');
});

test('what the Recap screen says goes to the model is true: positions rounded, no track, and the photos (review 6; one kept as taken goes as a copy, photo-as-taken.test.js)', async () => {
  const { RECAP_SENDS } = /** @type {any} */ (await import('../../src/core/after/recap.js'));
  assert.ok(Array.isArray(RECAP_SENDS) && RECAP_SENDS.length >= 5);
  assert.match(RECAP_SENDS.join('\n'), /rounded to about 100 m\. Never the GPS track itself\./);
  // The Recap screen says "this conversation" beside it, so its list names no trip either.
  assert.ok(RECAP_SENDS.includes("This conversation's notes and memory, and your profile."));
  assert.doesNotMatch(RECAP_SENDS.join('\n'), /\btrip/i);
  assert.match(RECAP_SENDS.join('\n'), /Up to 6 photos, if the model takes photos\.$/);
});

// The Recap screen's list against the request, both ways: everything in the request has its line, and every line has something in the request.
test('all that goes to the model is on the list the Recap screen shows, and nothing on the list stays behind', async () => {
  const { RECAP_SENDS } = await import('../../src/core/after/recap.js');
  const k = await aTrip();
  await k.ws.write(ME, '/profile.md', '# Profile\n\n- Vegetarian\n', { author: 'user' });
  await k.ws.write(k.trip, '/memory.md', '# Trip memory\n- Bring the blue coat.\n', { author: 'shiori' });
  await k.ws.write(k.trip, '/files/IMG_4321.jpg', new TextEncoder().encode('800x600'), { author: 'user', type: 'image/jpeg', meta: { taken: '2026-11-27T13:00:00', place: { lat: 36.12345, lng: -121.54321 } } });
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, codec: fakeCodec(), locale: 'en-US' });
  const parts = k.requests.at(-1).messages[0].parts;
  /** Each line of the list, by its words, with what it is about in the request. @type {[RegExp, (RegExp | string)[]][]} */
  const about = [
    [/name, dates and time zone.*travel party: names, ages, interests and who drives/, ['# Big Sur\n', 'Dates: 2026-11-27 to 2026-11-28.', 'in America/Los_Angeles.', 'Travel party: Alex, driver; Sam, age 12, likes tide pools.']],
    [/Where you stayed and for how long/, ['\n## The way\n', '\n## Days\n']],
    [/How far you drove or walked between, the stamps, and the itinerary/, [/\tdrove[^\t\n]*\t\t\d+(\.\d)?\t/, '\n## Stamps (places visited)\n', '\n## The plan\n']],
    [/Shiori's cards and your words from those days/, ['\n## What was said and shown\n']],
    [/notes and memory, and your profile/, ["\n## The traveler's profile\n", '\n## Notes\n', '\n## Trip memory\n']],
    [/file name and size in pixels, its date and time, and where, by name or rounded to about 100 m/,['\n## Photos\n', /2026-11-27 13:00\t\/trip\/files\/IMG_4321\.jpg\tnear 36\.123, -121\.543\t/, /\t3000×1000\n/]],
    [/^Up to 6 photos/, []],
  ];
  assert.equal(RECAP_SENDS.length, about.length);
  for (const [i, [line, things]] of about.entries()) {
    assert.match(RECAP_SENDS[i], line);
    for (const x of things) assert.ok(typeof x === 'string' ? parts[0].text.includes(x) : x.test(parts[0].text), `${RECAP_SENDS[i]}: ${x}`);
  }
  const headings = parts[0].text.match(/^## .*$/gm);
  assert.deepEqual(headings.filter((/** @type {string} */ h) => !about.some(([, things]) => things.includes(`\n${h}\n`))), [], 'no part of the request without its line');
  // Its head too: the name, the dates and zone, and the travel party are the first line's; the language to write in says nothing of them.
  const head = parts[0].text.split('\n## ')[0].split('\n').filter(Boolean);
  assert.deepEqual(head.filter((/** @type {string} */ l) => !/^(# Big Sur$|Dates: |Travel party: |Write the recap in )/.test(l)), [], 'no line of the head without its line');
  assert.equal(parts.filter((/** @type {any} */ p) => p.type === 'image').length, 6);
});

test('a model that takes one photo a request gets one', async () => {
  const k = await aTrip([{ text: RECAP }], { utilityModel: { images: { maxCount: 1 } } });
  const r = await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, codec: fakeCodec(), locale: 'en-US' });
  assert.equal(r.photos, 1);
  const parts = k.requests.at(-1).messages[0].parts;
  assert.deepEqual(parts.slice(1).map((/** @type {any} */ p) => p.type), ['text', 'image']);
  assert.match(parts[1].text, /^Photo \/trip\/files\/2026-11-27-1000\.jpg, /);
});

test("a recap that was written is written, though the phone has no room left for its entry in the log", async () => {
  const k = await aTrip();
  /** @type {any} */
  const full = { ...k.store, tx: (/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => (mode === 'readwrite' ? Promise.reject(new DOMException('No room.', 'QuotaExceededError')) : k.store.tx(stores, mode, fn)) };
  const r = await writeRecap({ store: full, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'en-US' });
  assert.equal(r.text, RECAP);
  assert.equal(await k.ws.readText(k.trip, '/recap.md'), `${RECAP}\n`);
  assert.deepEqual(await k.events(['recap']), []);
});

test("the recap of a trip planned in Japanese, with nothing said on its days, is in Japanese: its language is read from every line of theirs", async () => {
  const k = await agentKit([[{ text: '' }]], { utility: [{ text: RECAP }] });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA], start: '2026-11-27', end: '2026-11-28' }, { author: 'user' });
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: '三週間後の週末に海へ行きたい' } }, at('20:00', '2026-11-06'));
  await writeRecap({ store: k.store, ws: k.ws, llm: k.llm, trip: k.trip, locale: 'en-US' });
  const { text } = k.requests.at(-1).messages[0].parts[0];
  assert.match(text, /^Write the recap in Japanese, the language most of what the user wrote is in\.$/m);
  assert.doesNotMatch(text, /三週間後/, 'the planning itself stays out');
});

test('the recap reads what the user typed to Koe and the cards Koe showed, never the notes between the halves or annai\'s blocks (K1, anti-goal: losing words)', async () => {
  const k = await aTrip();
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: 'Is Nepenthe open tonight?', split: true } }, at('11:00'));
  await logEvent(k.store, k.trip, { type: 'note', data: { from: 'koe', mode: 'append', why: 'tool', text: 'KOE-TO-KOKORO is it open' } }, at('11:00'));
  await logEvent(k.store, k.trip, { type: 'note', data: { from: 'kokoro', mode: 'append', why: 'tool', text: 'KOKORO-TO-KOE open till 10' } }, at('11:01'));
  await logEvent(k.store, k.trip, { type: 'halves', data: { state: 'koe-down', text: 'ANNAI-BLOCK' } }, at('11:01'));
  await logEvent(k.store, k.trip, { type: 'out.show', data: { half: 'koe', card: { title: 'Nepenthe', text: 'Open till 10 tonight.' } } }, at('11:02'));
  const text = recapText(await readJourney({ store: k.store, ws: k.ws, trip: k.trip }), { profile: '', memory: '', notes: [] });
  assert.match(text, /\ttraveler\tIs Nepenthe open tonight\?/);
  assert.match(text, /Shiori \(card\)\tNepenthe: Open till 10 tonight\./);
  assert.doesNotMatch(text, /KOE-TO-KOKORO|KOKORO-TO-KOE|ANNAI-BLOCK/);
});

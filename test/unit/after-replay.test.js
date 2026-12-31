import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replayOf, momentAt, entryLine, routeWords, dayBounds, PLAY_SPEEDS } from '../../src/core/after/replay.js';
import { readJourney } from '../../src/core/after/journey.js';
import { logEvent } from '../../src/core/events.js';
import { timeIn } from '../../src/core/time.js';
import { liveKit, at, iso, off, LA, BIXBY, HEARST, NEPENTHE, RIVER_INN } from './live-kit.js';
import { MORNING, road } from './after-kit.js';
import './screen-kit.js';

/** The morning's journey, with an arrival, a card and words, and a day after with one message. */
async function morning() {
  const k = await liveKit({ live: false, plan: { hearst: { title: 'Hearst Castle tour', fixed: true, start: { at: iso('16:30'), tz: LA }, place: { name: 'Hearst Castle', ...HEARST } } } });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  for (const p of MORNING) await logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng } }, p.at);
  await logEvent(k.store, k.trip, { type: 'trigger.fired', data: { type: 'plan', event: 'arrived', place: { name: 'Bixby Creek Bridge', ...BIXBY } } }, at('09:32'));
  await logEvent(k.store, k.trip, { type: 'out.show', data: { card: { title: 'Bixby Creek Bridge', text: 'Built in 1932.' } } }, at('09:35'));
  await logEvent(k.store, k.trip, { type: 'heard', data: { id: 'h', text: 'Can we stop at Nepenthe?' } }, at('09:36'));
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: 'Good morning!' } }, at('08:00', '2026-11-28'));
  return readJourney({ store: k.store, ws: k.ws, trip: k.trip });
}

test('the whole trip, or a day of it: the drawn route, its entries and stamps, and the route in words (spec §13, §16.5)', async () => {
  const j = await morning();
  const all = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(j));
  assert.equal(all.segments.length, 2); // the phone locked from Nepenthe to Hearst Castle
  assert.equal(all.from, MORNING[0].at);
  assert.equal(all.to, at('08:00', '2026-11-28'));
  assert.ok(all.lengths.every((n) => n >= 0) && all.lengths[0] > 100);
  assert.match(all.words, /^\d+(\.\d)? mi on the road, from Bixby Creek Bridge to Hearst Castle, with 2 stops and 1 stamp\.$/);
  const friday = /** @type {any} */ (replayOf(j, '2026-11-27'));
  assert.equal(friday.entries.some((/** @type {any} */ e) => e.text === 'Good morning!'), false);
  const saturday = /** @type {any} */ (replayOf(j, '2026-11-28'));
  assert.deepEqual([saturday.segments, saturday.entries.length, saturday.km], [[], 1, 0]);
  assert.equal(saturday.words, 'No route was recorded. 0 stops and 0 stamps.');
  assert.equal(momentAt(saturday, saturday.from).xy, null, 'no dot on an empty map');
  assert.equal(replayOf(j, '2026-12-01'), null);
  assert.deepEqual(dayBounds('2026-11-27', LA), { from: Date.parse('2026-11-27T08:00:00Z'), to: Date.parse('2026-11-28T08:00:00Z') });
  assert.deepEqual(PLAY_SPEEDS.map(([v]) => v), [60, 600, 3600]);
});

test('a route with no distance says that none was recorded only over a map that draws nothing; over a drawn piece, the counts alone (spec §13)', async () => {
  const k = await liveKit({ live: false });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  const words = async () => /** @type {any} */ (replayOf(await readJourney({ store: k.store, ws: k.ws, trip: k.trip }))).words;
  const seen = (/** @type {number} */ m, /** @type {string} */ hm) => logEvent(k.store, k.trip, { type: 'location', data: off(BIXBY, m, 0) }, at(hm));
  await seen(0, '09:00');
  assert.equal(await words(), 'No route was recorded. 0 stops and 0 stamps.', 'one position draws nothing');
  await seen(60, '09:01'); // 60 m on: too little to be a way, and a line on the map
  assert.equal(await words(), '0 stops and 0 stamps.');
  await seen(40, '09:20');
  assert.equal(await words(), '1 stop and 0 stamps.');
});

test('what was so at a moment: where, the last entry reached, the stamps so far, how much of the route is behind', async () => {
  const r = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await morning(), '2026-11-27'));
  const before = momentAt(r, at('08:00'));
  assert.deepEqual([before.index, before.where, before.stamps, before.done.every((d) => d === 0)], [-1, 'Not started yet', 0, true]);
  const bridge = momentAt(r, at('09:40'));
  assert.equal(bridge.where, 'At Bixby Creek Bridge');
  assert.equal(bridge.stamps, 1);
  assert.equal(/** @type {any} */ (r.entries[bridge.index]).kind, 'said'); // the words at 09:36 were the last thing reached
  const onTheWay = momentAt(r, at('12:00'));
  assert.deepEqual([momentAt(r, at('10:00')).where, onTheWay.where], ['Driving from Bixby Creek Bridge', 'After Bixby Creek Bridge']); // annai saw the drive to Nepenthe, and nothing after it
  assert.ok(onTheWay.done[0] > 0 && Math.abs(onTheWay.done[0] - r.lengths[0]) < 1, 'the first piece is all behind, held during the jump');
  const [x, y] = /** @type {[number, number]} */ (onTheWay.xy);
  const [nx, ny] = r.map.xy(NEPENTHE);
  assert.ok(Math.abs(x - nx) < 1 && Math.abs(y - ny) < 1, 'held where the jump began');
  assert.equal(momentAt(r, at('17:00')).where, 'At Hearst Castle');
});

test('as the road ends at a place they had arrived at, they are no longer driving', async () => {
  const k = await liveKit({ live: false });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  for (const p of road(NEPENTHE, HEARST, at('17:00'), at('18:30'))) await logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng } }, p.at);
  await logEvent(k.store, k.trip, { type: 'trigger.fired', data: { type: 'plan', event: 'arrived', place: { name: 'Hearst Castle', ...HEARST } } }, at('18:28'));
  const r = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await readJourney({ store: k.store, ws: k.ws, trip: k.trip })));
  assert.deepEqual([momentAt(r, at('18:00')).where, momentAt(r, r.to).where], ['Driving', 'After Hearst Castle']);
});

test('on a drive of thousands of points the dot stands on its stop\'s ring, on a straight road too, for as long as the words say "Stopped"', async () => {
  const k = await liveKit({ live: false });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  const [view, end] = [off(BIXBY, 0, -20_000), off(BIXBY, 0, -50_000)];
  for (const p of [...road(BIXBY, view, at('09:00'), at('09:20'), 1), { ...view, at: at('09:20') }]) await logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng } }, p.at);
  await logEvent(k.store, k.trip, { type: 'stood', data: {} }, at('10:05'));
  for (const p of road(view, end, at('10:05:01'), at('10:30'), 1)) await logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng } }, p.at);
  const r = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await readJourney({ store: k.store, ws: k.ws, trip: k.trip })));
  assert.ok(r.segments[0].length <= 1500);
  const [x, y] = r.map.xy(view);
  for (const hm of ['09:20', '09:21', '09:45', '10:04']) {
    const m = momentAt(r, at(hm));
    assert.equal(m.where, 'Stopped');
    assert.ok(Math.hypot(/** @type {any} */ (m.xy)[0] - x, /** @type {any} */ (m.xy)[1] - y) < 9, hm); // the ring's own size on the map
  }
});

test('the words name the last stop alone: after one with no name, none', async () => {
  const k = await liveKit({ live: false, plan: { bridge: { title: 'Bridge', fixed: false, start: { at: iso('09:00'), tz: LA }, place: { name: 'Bixby Creek Bridge', ...BIXBY } } } });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  const way = [{ ...BIXBY, at: at('09:00') }, ...road(BIXBY, NEPENTHE, at('09:20'), at('09:40')), { ...NEPENTHE, at: at('09:40') }, ...road(NEPENTHE, HEARST, at('10:10'), at('11:30'))];
  for (const p of way) await logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng } }, p.at);
  const r = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await readJourney({ store: k.store, ws: k.ws, trip: k.trip })));
  assert.deepEqual(['09:10', '09:30', '09:50', '10:40'].map((hm) => momentAt(r, at(hm)).where), ['At Bixby Creek Bridge', 'Driving from Bixby Creek Bridge', 'Stopped', 'Driving']);
});

test('each timeline entry in a few words', async () => {
  const r = /** @type {import('../../src/core/after/replay.js').Replay} */ (replayOf(await morning(), '2026-11-27'));
  const lines = r.entries.map((e) => entryLine(e, LA));
  assert.match(lines[0].text, /^Drove \d+(\.\d)? mi · 30 min$/);
  assert.match(lines[1].when, /^09:29–09:5\d$/);
  assert.equal(lines[1].text, 'Bixby Creek Bridge · 20 min · stamp');
  assert.deepEqual(lines[2], { when: '09:35', text: 'Shiori: Bixby Creek Bridge' });
  assert.deepEqual(lines[3], { when: '09:36', text: 'You said: Can we stop at Nepenthe?' });
  assert.match(lines[4].text, /^Drove \d+(\.\d)? mi · 40 min$/);
  assert.deepEqual(lines[5], { when: '10:30–16:40', text: 'Went on · 6 hr, 10 min unseen' });
  assert.equal(entryLine({ kind: 'photo', at: at('10:00'), path: '/files/2026-11-27-1000.webp', hash: 'h', type: 'image/webp', size: 1, width: null, height: null, place: null }, LA).text, 'Photo 2026-11-27-1000.webp');
  assert.equal(entryLine({ kind: 'stay', at: at('10:00'), to: at('10:30'), lat: 1, lng: 1, name: null, stamp: null }, LA).text, 'A stop · 30 min');
  /** @type {[number, number][]} */
  const unseen = [[at('11:00'), at('12:30')]];
  assert.equal(entryLine({ kind: 'stay', at: at('10:00'), to: at('15:30'), lat: 1, lng: 1, name: null, stamp: null, unseen }, LA).text, 'A stop · 5 hr, 30 min (partly unseen)');
  assert.equal(entryLine({ kind: 'stay', at: at('10:00'), to: at('15:30'), lat: 1, lng: 1, name: 'Inn', stamp: { name: 'Inn', lat: 1, lng: 1, at: at('10:00') }, unseen }, LA).text, 'Inn · 5 hr, 30 min (partly unseen) · stamp');
  assert.equal(entryLine({ kind: 'stay', at: at('10:00'), to: at('10:30'), lat: 1, lng: 1, name: null, stamp: null, unseen: [] }, LA).text, 'A stop · 30 min');
  assert.equal(routeWords({ entries: [], km: 0, stamps: [] }), 'No route was recorded. 0 stops and 0 stamps.');
  // An arrival the road shows no stay for (7a Task 5): when it came, not a stay of no time.
  const stamp = { name: 'Cambria Pines Lodge', lat: 1, lng: 1, at: at('18:32') };
  assert.deepEqual(entryLine({ kind: 'stay', at: at('18:32'), to: at('18:32'), lat: 1, lng: 1, name: 'Cambria Pines Lodge', stamp }, LA), { when: '18:32', text: 'Cambria Pines Lodge · arrived · stamp' });
});

/** The Replay screen of a trip, and what it shows. @param {any} k @param {Record<string, string>} [params] */
async function replayScreen(k, params = {}) {
  const { renderReplay } = await import('../../src/ui/screens/replay.js');
  const screen = /** @type {any} */ (await renderReplay({ store: k.store, ws: k.ws, tripScope: { title: 'Big Sur' } }, { parts: ['trip', k.trip, 'replay'], params }));
  const rows = screen.all.filter((/** @type {any} */ e) => e.className === 'replay-item');
  const files = screen.all.filter((/** @type {any} */ e) => e.className === 'file-row');
  return {
    screen, rows,
    times: rows.map((/** @type {any} */ r) => r.textContent),
    files: files.map((/** @type {any} */ e) => [e.all[0].textContent, e.attrs.href]),
    /** The picture shown, and the rows a screen reader calls current. */
    now: () => [screen.all.find((/** @type {any} */ e) => e.className === 'replay-shown').all.find((/** @type {any} */ e) => e.tag === 'img')?.attrs.alt, rows.map((/** @type {any} */ r) => r.attrs['aria-current'] ?? '').join()],
    /** The rows drawn as the current one. */
    lit: () => screen.all.filter((/** @type {any} */ e) => e.className.startsWith('replay-entry')).map((/** @type {any} */ e) => (e.classList.contains('now') ? 'x' : '.')).join(''),
  };
}
/** Photos written into a trip a week after it. @param {any} k @param {[string, string][]} list each its name and when it was taken ('' when it doesn't say) */
async function photosLater(k, list) {
  k.ws.now = () => at('10:00', '2026-12-05');
  for (const [name, taken] of list) await k.ws.write(k.trip, `/files/${name}`, new TextEncoder().encode(name), { author: 'user', type: 'image/jpeg', ...(taken ? { meta: { taken } } : {}) });
}

test("a tap on a row shows that row's photo though another was taken in the same second; the scrubber goes on from there, and one row alone is current", async () => {
  const k = await liveKit({ live: false }); // 2026-11-27 to 11-28
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  await photosLater(k, [['a.jpg', '2026-11-27T10:00:00'], ['b.jpg', '2026-11-27T10:00:00'], ['c.jpg', '2026-11-27T11:00:00']]);
  const { screen, rows, times, now, lit } = await replayScreen(k);
  assert.deepEqual(times, ['10:00Photo a.jpg', '10:00Photo b.jpg', '11:00Photo c.jpg']);
  assert.deepEqual(screen.all.filter((e) => e.tag === 'h2').map((e) => e.textContent), ['Timeline']);
  const tapped = (/** @type {number} */ i) => { rows[i].on.click(); return now(); };
  assert.deepEqual([tapped(0), tapped(1), tapped(0)], [['Photo a.jpg, 10:00', 'true,,'], ['Photo b.jpg, 10:00', ',true,'], ['Photo a.jpg, 10:00', 'true,,']]);
  assert.equal(lit(), 'x..');
  const scrub = screen.all.find((/** @type {any} */ e) => e.tag === 'input');
  const dragged = (/** @type {string} */ hhmm) => { scrub.value = String(at(hhmm)); scrub.on.input(); return now(); };
  assert.deepEqual([dragged('10:30'), dragged('11:00')], [['Photo b.jpg, 10:00', ',true,'], ['Photo c.jpg, 11:00', ',,true']]);
});

test("a day's view can begin with a way annai saw nothing of: a tap on it goes to its own time, and Play goes on from there", async (t) => {
  const k = await liveKit({ start: at('20:50') }); // the night at the inn, a look in the morning, the phone locked, opened elsewhere at noon
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  const seen = async (/** @type {number} */ from, /** @type {number} */ to, /** @type {{ lat: number, lng: number }} */ p) => {
    await k.to(from);
    k.sensors.visible(true);
    await k.settle();
    await k.stay(p, from + 3000, to, 10);
    k.sensors.visible(false);
    await k.settle();
  };
  await seen(at('20:50'), at('21:30'), RIVER_INN);
  await seen(at('07:30', '2026-11-28'), at('07:35', '2026-11-28'), RIVER_INN);
  await seen(at('12:00', '2026-11-28'), at('12:25', '2026-11-28'), HEARST);
  const { screen, rows, times } = await replayScreen(k, { day: '2026-11-28' });
  assert.match(times[0], /^07:34–12:00Went on · /);
  const scrub = screen.all.find((/** @type {any} */ e) => e.tag === 'input');
  /** @type {(() => void)[]} */
  const frames = [];
  const was = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (/** @type {any} */ fn) => frames.push(fn);
  t.after(() => { globalThis.requestAnimationFrame = was; });
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  screen.isConnected = true;
  assert.equal(String(timeIn(Number(scrub.attrs.min), LA)), '07:34');
  rows[0].on.click();
  screen.button('Play').on.click();
  t.mock.timers.tick(1000); // ten minutes of the trip
  frames.shift()?.();
  assert.equal(Number(scrub.value) - Number(scrub.attrs.min), 600_000);
  rows[1].on.click();
  assert.equal(String(timeIn(Number(scrub.value), LA)), '12:00');
});

test('no dot before annai first saw them: words typed at home, GPS on hours later; a drag back from there takes it off the map again', async () => {
  const k = await liveKit({ live: false });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  await logEvent(k.store, k.trip, { type: 'msg.user', data: { text: 'What do we need today?' } }, at('08:00'));
  for (const p of road(NEPENTHE, HEARST, at('17:00'), at('18:30'))) await logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng } }, p.at);
  const { screen } = await replayScreen(k);
  const [here, scrub] = [(/** @type {any} */ e) => e.attrs.class === 'route-here', (/** @type {any} */ e) => e.tag === 'input'].map((f) => screen.all.find(f));
  const dragged = (/** @type {string} */ hm) => { scrub.value = String(at(hm)); scrub.on.input(); return Number(here.attrs.cx); };
  assert.equal(Number(here.attrs.cx), -100);
  assert.ok(dragged('17:30') > 0);
  assert.equal(dragged('09:00'), -100);
});

test("photos with no date added after the trip stand after its timeline, on no day and at no moment: each opens as a file, and playback still ends on the trip's last thing", async () => {
  const k = await liveKit({ live: false }); // 2026-11-27 to 11-28
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  await photosLater(k, [['friend.jpg', '']]);
  const file = [['friend.jpg', `#/trip/${k.trip}/file?path=%2Ffiles%2Ffriend.jpg&from=${encodeURIComponent(`#/trip/${k.trip}/replay`)}`]];
  // Nothing else in the trip: nothing to replay, and the photo.
  const alone = await replayScreen(k);
  assert.deepEqual([alone.times, alone.files], [[], file]);
  assert.match(alone.screen.lines.join(), /Nothing to replay yet/);
  await photosLater(k, [['sea.jpg', '2026-11-27T10:00:00'], ['last.jpg', '2026-11-28T17:00:40']]);
  const whole = await replayScreen(k);
  assert.deepEqual([whole.times, whole.files], [['10:00Photo sea.jpg', '17:00Photo last.jpg'], file]);
  const scrub = whole.screen.all.find((/** @type {any} */ e) => e.tag === 'input');
  // The trip's last thing is 40 seconds past the scrubber's last whole minute: its far end is the minute after.
  assert.equal(scrub.attrs.max, String(at('17:01', '2026-11-28')));
  scrub.value = scrub.attrs.max;
  scrub.on.input();
  assert.deepEqual(whole.now(), ['Photo last.jpg, 17:00', ',true']);
  const saturday = await replayScreen(k, { day: '2026-11-28' });
  assert.deepEqual([saturday.times, saturday.files], [['17:00Photo last.jpg'], []]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJourney, takenAt } from '../../src/core/after/journey.js';
import { logEvent } from '../../src/core/events.js';
import { record } from '../../src/core/agent/log.js';
import { createTrip } from '../../src/core/scopes.js';
import { moveFile } from '../../src/core/waiting.js';
import { liveKit, at, iso, off, LA, BIXBY, NEPENTHE, HEARST, RIVER_INN } from './live-kit.js';
import { MORNING } from './after-kit.js';

const PLAN = {
  bixby: { title: 'Bixby Bridge photo stop', fixed: false, start: { at: iso('09:45'), tz: LA }, place: { name: 'Bixby Creek Bridge', ...BIXBY } },
  hearst: { title: 'Hearst Castle tour', fixed: true, start: { at: iso('16:30'), tz: LA }, place: { name: 'Hearst Castle', ...HEARST } },
  dinner: { title: 'Dinner in Cambria', fixed: false, start: { at: iso('19:30'), tz: LA } },
};

/** A trip with the morning's road, arrivals, a card, words typed and spoken, and photos. */
async function aTrip() {
  const k = await liveKit({ live: false, plan: PLAN });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  for (const p of MORNING) await logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng, accuracy: 8 } }, p.at);
  await logEvent(k.store, k.trip, { type: 'location', data: { lat: 'broken' } }, at('09:01'));
  await logEvent(k.store, k.trip, { type: 'trigger.fired', data: { watch: 'plan:bixby:arrived', type: 'plan', event: 'arrived', place: { name: 'Bixby Creek Bridge', ...BIXBY } } }, at('09:32'));
  await logEvent(k.store, k.trip, { type: 'trigger.fired', data: { watch: 'w-1', type: 'arrived' } }, at('09:33'));
  await logEvent(k.store, k.trip, { type: 'out.show', data: { card: { title: 'Bixby Creek Bridge', text: 'Built in **1932**.' } } }, at('09:35'));
  await logEvent(k.store, k.trip, { type: 'out.show', data: { card: 'not a card' } }, at('09:35'));
  await record(k.store, k.trip, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', `Look! ${'x'.repeat(2500)}`]], now: at('09:36') });
  await logEvent(k.store, k.trip, { type: 'heard', data: { id: 'h1' } }, at('09:40'));
  await logEvent(k.store, k.trip, { type: 'heard.text', data: { of: 'h1', text: 'Is that the bridge?' } }, at('09:40'));
  await logEvent(k.store, k.trip, { type: 'heard', data: { id: 'h2', dismissed: true, text: 'chatter in the back' } }, at('09:41'));
  await logEvent(k.store, k.trip, { type: 'heard', data: { id: 'h3' } }, at('09:42')); // its words never came
  await k.ws.write(k.trip, '/files/2026-11-27-0945.webp', new Uint8Array([1, 2, 3]), { author: 'user', type: 'image/webp', meta: { taken: '2026-11-27T09:45:00', width: 4000, height: 3000, place: { lat: BIXBY.lat, lng: BIXBY.lng } } });
  await k.ws.write(k.trip, '/files/notes.pdf', new Uint8Array([4]), { author: 'user', type: 'application/pdf' });
  return k;
}

test("a trip's journey: the road as stays and moves, named; stamps; cards; words typed and spoken; photos; in time order (spec §13)", async () => {
  const k = await aTrip();
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip, namer: (p) => (Math.abs(p.lat - HEARST.lat) < 0.01 ? { name: 'not this one', m: 10 } : null) });
  assert.equal(j.tz, LA);
  assert.equal(j.title, 'Big Sur');
  assert.equal(j.points.length, MORNING.length);
  const kinds = j.entries.map((e) => e.kind);
  assert.deepEqual(kinds, ['move', 'stay', 'card', 'said', 'said', 'photo', 'move', 'unseen', 'stay']);
  const [, bixby, card, typed, spoken, photo, , , castle] = /** @type {any[]} */ (j.entries);
  assert.equal(bixby.name, 'Bixby Creek Bridge'); // named by its arrival
  assert.equal(bixby.stamp?.name, 'Bixby Creek Bridge');
  assert.equal(castle.name, 'Hearst Castle'); // a plan place within 300 m comes before the namer
  assert.equal(castle.stamp, null); // no arrival fired there
  assert.deepEqual(card.card, { title: 'Bixby Creek Bridge', text: 'Built in **1932**.' });
  assert.match(typed.text, /^Look! x{2500}$/); // a long message's words are read from where they are stored
  assert.deepEqual([spoken.text, spoken.spoken], ['Is that the bridge?', true]);
  assert.deepEqual([photo.path, photo.at, photo.width, photo.type], ['/files/2026-11-27-0945.webp', at('09:45'), 4000, 'image/webp']);
  assert.deepEqual(j.stamps.map((s) => s.name), ['Bixby Creek Bridge']);
  assert.deepEqual(j.days, ['2026-11-27']);
  assert.deepEqual(j.plan.map((p) => [p.title, p.visited, p.place?.name ?? null]), [
    ['Bixby Bridge photo stop', true, 'Bixby Creek Bridge'], ['Hearst Castle tour', false, 'Hearst Castle'], ['Dinner in Cambria', false, null]]);
});

test('a stay with no arrival and no plan place is named by the namer; a trip with nothing in its log is an empty journey', async () => {
  const k = await liveKit({ live: false });
  for (const [p, t] of /** @type {const} */ ([[RIVER_INN, '10:00'], [off(RIVER_INN, 20, 0), '10:30'], [NEPENTHE, '10:45']])) await logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng } }, at(t));
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip, namer: (p) => (Math.abs(p.lat - RIVER_INN.lat) < 0.001 ? { name: 'Big Sur River Inn', m: 30 } : null) });
  assert.equal(/** @type {any} */ (j.entries.find((e) => e.kind === 'stay'))?.name, 'Big Sur River Inn');
  const empty = await liveKit({ live: false });
  const none = await readJourney({ store: empty.store, ws: empty.ws, trip: empty.trip });
  assert.deepEqual([none.points, none.entries, none.stamps, none.lines, none.days], [[], [], [], [], []]);
});

test("where annai said they arrived in a stop's time, the nearest place it had said names it; else the nearest plan place, which may be another day's", async () => {
  const gate = off(RIVER_INN, 100, 0);
  const k = await liveKit({ live: false, plan: { a: { title: 'A', fixed: false, place: { name: 'Gate', ...gate } }, b: { title: 'B', fixed: false, place: { name: 'Table', ...RIVER_INN } } } });
  for (const t of ['10:00', '10:30']) await logEvent(k.store, k.trip, { type: 'location', data: { lat: RIVER_INN.lat, lng: RIVER_INN.lng } }, at(t));
  const arrived = (/** @type {string} */ name, /** @type {{ lat: number, lng: number }} */ p, hm = '10:01', day = '2026-11-27') => logEvent(k.store, k.trip, { type: 'trigger.fired', data: { watch: `plan:${name}:arrived`, type: 'plan', event: 'arrived', place: { name, ...p } } }, at(hm, day));
  const name = async () => /** @type {any} */ ((await readJourney({ store: k.store, ws: k.ws, trip: k.trip })).entries.find((e) => e.kind === 'stay' && e.at === at('10:00'))).name;
  await arrived('Corner Bar', off(RIVER_INN, 0, 250), '10:01', '2026-11-26'); // the day before, and off the plan since
  assert.equal(await name(), 'Table');
  await arrived('Gate', gate);
  assert.equal(await name(), 'Gate', 'where annai said they arrived, 100 m off, not the place still to come right there');
  await arrived('The Old Table', off(RIVER_INN, 60, 0), '09:20');
  assert.equal(await name(), 'The Old Table', 'the nearer of two, though annai said it while they were still at the place before');
  await arrived('Late Bar', RIVER_INN, '15:00');
  assert.equal(await name(), 'The Old Table', 'not one they reached after they had left');
});

test('the second night at an inn is the inn, after dinner 200 m from it and with breakfast planned near by', async () => {
  const [diner, cafe] = [off(RIVER_INN, 200, 0), off(RIVER_INN, 0, 220)];
  const plan = Object.fromEntries(Object.entries({ Inn: RIVER_INN, Diner: diner, Cafe: cafe }).map(([name, p]) => [name.toLowerCase(), { title: name, fixed: false, place: { name, ...p } }]));
  const NEXT = '2026-11-28';
  for (const breakfast of [false, true]) {
    const k = await liveKit({ live: false, plan });
    await k.ws.patch(k.trip, '/trip.json', { timezones: [LA], end: '2026-11-29' }, { author: 'user' });
    const arrived = (/** @type {string} */ name, /** @type {{ lat: number, lng: number }} */ p, /** @type {string} */ hm, /** @type {string} */ day) => logEvent(k.store, k.trip, { type: 'trigger.fired', data: { watch: `plan:${name}:arrived`, type: 'plan', event: 'arrived', place: { name, ...p } } }, at(hm, day));
    await arrived('Inn', RIVER_INN, '18:30', '2026-11-27');
    await arrived('Diner', diner, '19:00', NEXT);
    await logEvent(k.store, k.trip, { type: 'location', data: { lat: RIVER_INN.lat, lng: RIVER_INN.lng } }, at('20:20', NEXT));
    if (breakfast) await arrived('Cafe', cafe, '08:00', '2026-11-29'); // told in the room, the cafe's circle around it
    await logEvent(k.store, k.trip, { type: 'stood', data: {} }, at('09:00', '2026-11-29'));
    const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
    assert.equal(/** @type {any} */ (j.entries.find((e) => e.kind === 'stay' && e.at === at('20:20', NEXT))).name, 'Inn', String(breakfast));
  }
});

test("when a photo was taken: with its offset, or the wall clock where it was taken read in the trip's zone", () => {
  assert.equal(takenAt('2026-11-27T09:45:00-08:00', 'UTC'), Date.parse('2026-11-27T17:45:00Z'));
  assert.equal(takenAt('2026-11-27T09:45:00', LA), Date.parse('2026-11-27T17:45:00Z'));
  assert.equal(takenAt('2026-11-27T09:45', LA), Date.parse('2026-11-27T17:45:00Z'));
  assert.equal(takenAt('yesterday', LA), null);
  assert.equal(takenAt(undefined, LA), null);
});

test('an arrival the road shows no stay for is still in the timeline, as when it came; GPS switched off there, or anywhere later, says nothing of how long they stayed (spec §13)', async () => {
  const k = await liveKit({ live: false });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  const evening = [{ ...HEARST, at: at('18:15') }, { ...off(HEARST, 3000, -3000), at: at('18:20') }, { ...off(HEARST, 6000, -6000), at: at('18:25') }];
  for (const p of evening) await logEvent(k.store, k.trip, { type: 'location', data: { lat: p.lat, lng: p.lng } }, p.at);
  await logEvent(k.store, k.trip, { type: 'trigger.fired', data: { type: 'plan', event: 'arrived', place: { name: 'Cambria Pines Lodge', ...off(HEARST, 6000, -6000) } } }, at('18:27'));
  await logEvent(k.store, k.trip, { type: 'state', data: { live: 'off' } }, at('23:30'));
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  const stays = /** @type {any[]} */ (j.entries.filter((e) => e.kind === 'stay'));
  assert.deepEqual(stays.map((e) => [e.name, e.at, e.to, e.stamp?.name]), [['Cambria Pines Lodge', at('18:27'), at('18:27'), 'Cambria Pines Lodge']]);
});

// A live line's first words are logged with it and all of them later (koe/live.js): the journey keeps the later ones, as every reader of the
// conversation's lines does (conversationLines); a line set aside stays out with whatever is written for it later.
test("the journey: a heard line's words written down later are its words, its first ones too; a set-aside line's later words stay out", async () => {
  const k = await liveKit({ live: false, plan: PLAN });
  await logEvent(k.store, k.trip, { type: 'heard', data: { id: 'h1', source: 'live', text: 'Is it' } }, at('09:40'));
  await logEvent(k.store, k.trip, { type: 'heard.text', data: { of: 'h1', text: 'Is it far?' } }, at('09:41'));
  await logEvent(k.store, k.trip, { type: 'heard', data: { id: 'h2', source: 'live', dismissed: true, text: 'Did you' } }, at('09:42'));
  await logEvent(k.store, k.trip, { type: 'heard.text', data: { of: 'h2', text: 'Did you lock the car?' } }, at('09:43'));
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip, namer: () => null });
  assert.deepEqual(j.entries.filter((x) => x.kind === 'said').map((x) => [x.text, x.spoken, x.at]), [['Is it far?', true, at('09:40')]]);
});

test('the journey: words claimed with "This was for Shiori" were spoken; typed words were not', async () => {
  const k = await liveKit({ live: false, plan: PLAN });
  await record(k.store, k.trip, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'Typed words']], now: at('09:36') });
  await record(k.store, k.trip, { type: 'msg.user', actor: 'user', data: { claim: 'h1' }, texts: [['text', 'Claimed words']], now: at('09:37') });
  // A recording no one wrote down (loop.js #push) holds no words to show: annai's placeholder for it is the model's.
  await record(k.store, k.trip, { type: 'msg.user', actor: 'user', data: { claim: 's-1', line: 's-1' }, texts: [['text', '[audio, not transcribed]']], now: at('09:38') });
  await logEvent(k.store, k.trip, { type: 'heard', data: { id: 'h9', source: 'audio' } }, at('09:39'));
  await logEvent(k.store, k.trip, { type: 'heard.text', data: { of: 'h9', text: '[audio, not transcribed]' } }, at('09:40'));
  // Written late, as annai was opened again: it stands where they sent it.
  await record(k.store, k.trip, { type: 'msg.user', actor: 'user', data: { sent: new Date(at('09:30')).toISOString() }, texts: [['text', 'Late words']], now: at('12:30') });
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip, namer: () => null });
  assert.deepEqual(j.entries.filter((x) => x.kind === 'said').map((x) => [x.text, x.spoken, x.at]), [['Late words', false, at('09:30')], ['Typed words', false, at('09:36')], ['Claimed words', true, at('09:37')]]);
});

/** The phone's zone for this test, put back as it ends: the public repo's checks run in UTC. */
function phoneIn(/** @type {import('node:test').TestContext} */ t, /** @type {string} */ tz) {
  const was = process.env.TZ;
  process.env.TZ = tz;
  t.after(() => {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  });
}

/** What a journey shows, in a few words an entry. @param {import('../../src/core/after/journey.js').Journey} j */
const shown = (j) => j.entries.map((e) => (e.kind === 'said' ? e.text : e.kind === 'card' ? e.card.title : e.kind === 'photo' ? e.path : e.kind === 'stay' ? e.name ?? 'a stop' : 'a move'));
/** Writes entries into a trip's log as they came. @param {any} k @param {[number, string, any][]} list */
const logged = async (k, list) => { for (const [ts, type, data] of [...list].sort((a, b) => a[0] - b[0])) await logEvent(k.store, k.trip, { type, data }, ts); };
const point = (/** @type {{ lat: number, lng: number }} */ p) => ({ lat: p.lat, lng: p.lng, accuracy: 8 });
/** Far from the trip: where it was planned. */
const HOME = { lat: 37.9, lng: -122.5 };

test("a booking's picture is no trip photo, nor one out of a mail something was made of, nor one a server returned; one still waiting to be read is: the recap and Replay ask one rule", async () => {
  const k = await liveKit({ live: false });
  const image = (/** @type {string} */ name, o = {}) => k.ws.write(k.trip, `/files/${name}`, new TextEncoder().encode(name), { author: 'user', type: 'image/jpeg', meta: { taken: '2026-11-27T10:00:00-08:00' }, ...o });
  await image('confirmation.jpg');
  const mail = await k.ws.write(k.trip, '/files/Your booking.eml', new TextEncoder().encode('mail'), { author: 'user', type: 'message/rfc822' });
  await image('boarding-pass.jpg', { source: mail.hash });
  await image('calendar.jpg');
  await image('new.jpg');
  await image('beach.jpg');
  await image('trail_map.jpg', { author: 'shiori', source: 'trail: map' });
  await k.ws.write(k.trip, '/files/loop.gif', new Uint8Array([1]), { author: 'user', type: 'image/gif', meta: { taken: '2026-11-27T10:00:00-08:00' } });
  const booking = (/** @type {string} */ id, /** @type {string} */ source) => k.ws.write(k.trip, `/bookings/${id}.json`, { id, kind: 'lodging', status: 'unverified', unsure: [], source, title: `Test Inn ${id}`, start: { at: iso('15:00'), tz: LA } }, { author: 'shiori' });
  await booking('inn', '/trip/files/confirmation.jpg');
  await booking('air', '/trip/files/Your booking.eml');
  await k.ws.write(k.trip, '/plan/walk.json', { id: 'walk', title: 'Walk', fixed: false }, { author: 'system', source: '/files/calendar.jpg' });
  await logEvent(k.store, k.trip, { type: 'wake', data: { reasons: [{ kind: 'file', files: ['/files/new.jpg'] }] } }, at('10:01'));
  assert.deepEqual(shown(await readJourney({ store: k.store, ws: k.ws, trip: k.trip })), ['/files/beach.jpg', '/files/new.jpg']);
});

test("a dated trip's journey is its own days: what was said, shown, handed over or recorded at home while it was planned, and after it, is none of it", async () => {
  const k = await liveKit({ live: false });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  const [weeks, eve, day, late, home] = ['2026-11-06', '2026-11-26', '2026-11-27', '2026-11-28', '2026-12-05'];
  await logged(k, [
    [at('20:00', weeks), 'msg.user', { text: 'Plan us a weekend.' }], [at('20:01', weeks), 'heard', { id: 'h', text: 'Somewhere by the sea.' }],
    [at('20:02', weeks), 'out.show', { card: { title: 'An idea' } }],
    // GPS left on: the first reading after a conversation is opened is kept, though nobody goes anywhere; and a drive about town weeks before.
    [at('20:03', weeks), 'location', point(HOME)], [at('20:40', weeks), 'location', point(off(HOME, 9000, 0))],
    [at('21:00', eve), 'location', point(HOME)], [at('21:05', eve), 'msg.user', { text: 'Packed.' }],
    [at('08:00', day), 'location', point(HOME)], [at('08:05', day), 'location', point(off(HOME, 2000, 0))], [at('10:00', day), 'msg.user', { text: 'What a view.' }],
    [at('18:00', late), 'location', point(BIXBY)], [at('18:30', late), 'msg.user', { text: 'Heading home.' }],
    [at('09:00', home), 'location', point(HOME)], [at('09:30', home), 'location', point(off(HOME, 5000, 0))], [at('10:00', home), 'msg.user', { text: 'Write the recap?' }],
  ]);
  const photo = (/** @type {string} */ name, /** @type {string} */ taken) => {
    k.ws.now = () => at('10:00', home);
    return k.ws.write(k.trip, `/files/${name}`, new TextEncoder().encode(name), { author: 'user', type: 'image/jpeg', meta: { taken } });
  };
  await photo('old.jpg', '2025-07-01T12:00:00');
  await photo('sea.jpg', '2026-11-28T09:00:00');
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  assert.deepEqual(j.days, [day, late]);
  assert.deepEqual(shown(j).filter((x) => x !== 'a move' && x !== 'a stop'), ['What a view.', '/files/sea.jpg', 'Heading home.']);
  assert.equal(j.points.length, 3, 'the road drawn is the trip\'s');
  // The language the recap is written in is read from every line of theirs, the planning's too (summaryLanguage).
  assert.deepEqual(j.lines, ['Plan us a weekend.', 'Somewhere by the sea.', 'Packed.', 'What a view.', 'Heading home.', 'Write the recap?']);
});

test("nothing adds a day to a trip's dates: not leaving early or staying on, not a stop or an arrival; its card counts every stamp, Replay and the recap those of the days; changing the dates takes them in", async () => {
  const { tripStamps } = await import('../../src/ui/stamps.js');
  const k = await liveKit({ live: false, plan: { pass: { title: 'Rail pass', fixed: false, place: { name: 'Ticket office', ...HOME } } } });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  await logged(k, [
    [at('10:00', '2026-11-23'), 'trigger.fired', { type: 'plan', event: 'arrived', watch: 'plan:pass:arrived', place: { name: 'Ticket office', ...HOME } }], [at('10:05', '2026-11-23'), 'msg.user', { text: 'Got the pass.' }],
    [at('09:00', '2026-11-26'), 'msg.user', { text: 'We leave today.' }], [at('17:00', '2026-11-26'), 'location', point(HOME)], [at('19:00', '2026-11-26'), 'location', point(BIXBY)],
    [at('09:32'), 'trigger.fired', { type: 'plan', event: 'linger', place: { name: 'Bixby Creek Bridge', ...BIXBY } }], [at('12:00'), 'msg.user', { text: 'The first day.' }],
    [at('10:00', '2026-11-29'), 'location', point(BIXBY)], [at('10:20', '2026-11-29'), 'location', point(RIVER_INN)], [at('20:00', '2026-11-29'), 'msg.user', { text: 'One more night.' }],
  ]);
  const read = async () => {
    const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
    const card = (await tripStamps({ store: k.store, ws: k.ws }, k.trip)).length;
    return [j.days, shown(j).filter((x) => x !== 'a move' && x !== 'a stop'), j.stamps.length, card, j.plan[0].visited, j.points.length];
  };
  assert.deepEqual(await read(), [['2026-11-27'], ['Bixby Creek Bridge', 'The first day.'], 1, 2, false, 0]);
  await k.ws.patch(k.trip, '/trip.json', { start: '2026-11-23', end: '2026-11-29' }, { author: 'user' });
  assert.deepEqual(await read(), [['2026-11-23', '2026-11-26', '2026-11-27', '2026-11-29'], ['Ticket office', 'Got the pass.', 'We leave today.', 'Bixby Creek Bridge', 'The first day.', 'One more night.'], 2, 2, true, 4]);
});

test("a trip with only its first day set is that day, as home has it; one with no dates is all there is; an end before the start is no end", async () => {
  const k = await liveKit({ live: false });
  await logged(k, [[at('10:00', '2026-11-06'), 'msg.user', { text: 'Planning.' }], [at('10:00'), 'msg.user', { text: 'Here.' }], [at('10:00', '2026-11-28'), 'msg.user', { text: 'Still here.' }]]);
  const dated = async (/** @type {any} */ dates) => {
    await k.ws.write(k.trip, '/trip.json', { id: 't-1', title: 'Big Sur', timezones: [LA], ...dates }, { author: 'user' });
    return (await readJourney({ store: k.store, ws: k.ws, trip: k.trip })).days;
  };
  assert.deepEqual(await dated({ start: '2026-11-27' }), ['2026-11-27']);
  assert.deepEqual(await dated({ start: '2026-11-27', end: '2026-11-20' }), ['2026-11-27']);
  assert.deepEqual(await dated({}), ['2026-11-06', '2026-11-27', '2026-11-28']);
  // A photo with no date of its own is there too, at the time it was added.
  k.ws.now = () => at('10:00', '2026-12-05');
  await k.ws.write(k.trip, '/files/later.jpg', new Uint8Array([1]), { author: 'user', type: 'image/jpeg' });
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  assert.deepEqual(j.entries.filter((e) => e.kind === 'photo').map((e) => e.at), [at('10:00', '2026-12-05')]);
});

test("over the date line the first day begins where it begins first, and the last ends where it ends last: the morning in Tokyo is the day before on Honolulu's clock", async () => {
  const k = await liveKit({ live: false });
  const [TOKYO, HONOLULU] = ['Asia/Tokyo', 'Pacific/Honolulu'];
  await k.ws.write(k.trip, '/trip.json', { id: 't-1', title: 'Hawaii', start: '2026-12-05', end: '2026-12-08', timezones: [HONOLULU] }, { author: 'user' });
  const times = { start: { at: '2026-12-05T20:00:00+09:00', tz: TOKYO }, end: { at: '2026-12-05T08:00:00-10:00', tz: HONOLULU } };
  await k.ws.write(k.trip, '/plan/fly.json', { id: 'fly', title: 'Fly out', fixed: true, ...times }, { author: 'user' });
  await logged(k, [
    [Date.parse('2026-12-04T21:00:00+09:00'), 'msg.user', { text: 'Packing.' }], [Date.parse('2026-12-05T09:00:00+09:00'), 'msg.user', { text: 'Off to the airport.' }],
    [Date.parse('2026-12-08T22:00:00-10:00'), 'msg.user', { text: 'The last evening.' }], [Date.parse('2026-12-09T09:00:00-10:00'), 'msg.user', { text: 'Home again.' }],
  ]);
  const read = async () => { const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip }); return [shown(j), j.days]; };
  assert.deepEqual(await read(), [['Off to the airport.', 'The last evening.'], ['2026-12-04', '2026-12-08']]);
  // Only booked, with nothing on the plan: the same.
  await k.ws.delete(k.trip, '/plan/fly.json', { author: 'user' });
  await k.ws.write(k.trip, '/bookings/fly.json', { id: 'fly', kind: 'flight', status: 'confirmed', source: '/files/fly.pdf', title: 'AN 7', ...times }, { author: 'user' });
  assert.deepEqual(await read(), [['Off to the airport.', 'The last evening.'], ['2026-12-04', '2026-12-08']]);
});

test("the days begin in the zone of the earliest planned or booked time and end in that of the latest, to the minute, whatever zone the trip names first; a zone that is none names none", async () => {
  const k = await liveKit({ live: false });
  const TOKYO = 'Asia/Tokyo';
  await k.ws.write(k.trip, '/trip.json', { id: 't-1', title: 'Japan', start: '2026-11-27', end: '2026-12-05', timezones: [TOKYO] }, { author: 'user' });
  const flight = (/** @type {string} */ id, /** @type {any} */ start, /** @type {any} */ end) => k.ws.write(k.trip, `/bookings/${id}.json`, { id, kind: 'flight', status: 'confirmed', source: `/files/${id}.pdf`, title: id, start, end }, { author: 'user' });
  // Listed with the flight home first: the order is the times', not the files'.
  await flight('a-home', { at: '2026-12-05T17:00:00+09:00', tz: TOKYO }, { at: '2026-12-05T10:00:00-08:00', tz: LA });
  await flight('b-out', { at: '2026-11-27T11:00:00-08:00', tz: LA }, { at: '2026-11-28T15:00:00+09:00', tz: TOKYO });
  await flight('c-odd', { at: '2026-11-20T10:00:00-08:00', tz: 'Nowhere/City' }, { at: '2026-12-20T10:00:00-08:00', tz: 'Nowhere/City' });
  await logged(k, [
    [at('23:59', '2026-11-26'), 'msg.user', { text: 'A minute before.' }], [at('00:00'), 'msg.user', { text: 'As the first day begins.' }],
    [at('23:59', '2026-12-05'), 'msg.user', { text: 'A minute before the end.' }], [at('00:00', '2026-12-06'), 'msg.user', { text: 'As the next day begins.' }],
  ]);
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  assert.deepEqual(shown(j), ['As the first day begins.', 'A minute before the end.']);
});

test("an errand at home, planned weeks before the trip or after it, doesn't move where the first day begins or the last one ends", async () => {
  const TOKYO = 'Asia/Tokyo';
  const item = (/** @type {string} */ title, /** @type {string} */ when, /** @type {string} */ tz) => ({ title, fixed: false, start: { at: when, tz } });
  const k = await liveKit({ live: false, plan: { pass: item('Rail pass goes on sale', '2026-11-10T09:00:00-08:00', LA), inn: item('Check in', '2026-11-27T15:00:00+09:00', TOKYO), film: item('Pick up the prints', '2026-12-10T09:00:00-08:00', LA) } });
  await k.ws.write(k.trip, '/trip.json', { id: 't-1', title: 'Japan', start: '2026-11-27', end: '2026-11-30' }, { author: 'user' });
  await logged(k, [
    [Date.parse('2026-11-26T23:59:00+09:00'), 'msg.user', { text: 'The evening before.' }], [Date.parse('2026-11-27T09:00:00+09:00'), 'msg.user', { text: 'The first morning.' }],
    [Date.parse('2026-11-30T23:00:00+09:00'), 'msg.user', { text: 'The last evening.' }], [Date.parse('2026-12-01T09:00:00+09:00'), 'msg.user', { text: 'At home again.' }],
  ]);
  const read = async () => shown(await readJourney({ store: k.store, ws: k.ws, trip: k.trip }));
  assert.deepEqual(await read(), ['The first morning.', 'The last evening.']);
  // Only the errand, outside the dates: it names no zone of the trip's, so the day before and the day after count as they do with none at all.
  await k.ws.delete(k.trip, '/plan/inn.json', { author: 'user' });
  await k.ws.delete(k.trip, '/plan/film.json', { author: 'user' });
  assert.deepEqual(await read(), ['The evening before.', 'The first morning.', 'The last evening.', 'At home again.']);
});

test("with no zone named anywhere the days are the phone's, wherever it is now, the day before and the day after among them, so a trip far from home isn't cut; a booking's zone is a zone named", async (t) => {
  phoneIn(t, LA);
  const k = await liveKit({ live: false }); // 2026-11-27 to 11-28
  await logged(k, [
    [at('23:59', '2026-11-25'), 'msg.user', { text: 'Two days before.' }], [at('00:00', '2026-11-26'), 'msg.user', { text: 'The day before.' }],
    [at('12:00'), 'msg.user', { text: 'The first day.' }],
    [at('23:59', '2026-11-29'), 'msg.user', { text: 'The day after.' }], [at('00:00', '2026-11-30'), 'msg.user', { text: 'Two days after.' }],
  ]);
  // The first morning in Kyoto: the day before on the phone's clock.
  await k.ws.write(k.trip, '/files/kyoto.jpg', new Uint8Array([1]), { author: 'user', type: 'image/jpeg', meta: { taken: '2026-11-27T09:00:00+09:00' } });
  const read = async () => shown(await readJourney({ store: k.store, ws: k.ws, trip: k.trip }));
  assert.deepEqual(await read(), ['The day before.', '/files/kyoto.jpg', 'The first day.', 'The day after.']);
  await k.ws.write(k.trip, '/bookings/inn.json', { id: 'inn', kind: 'lodging', status: 'unverified', unsure: [], source: '/files/inn.pdf', title: 'Test Inn', start: { at: iso('15:00'), tz: LA } }, { author: 'user' });
  assert.deepEqual(await read(), ['The first day.']);
});

test("a zone only in trip.json, with nothing planned or booked, says where both ends of the days are, and a photo's time with no offset is read in it, wherever the phone is", async (t) => {
  phoneIn(t, LA);
  const k = await liveKit({ live: false });
  await k.ws.write(k.trip, '/trip.json', { id: 't-1', title: 'Japan', start: '2026-11-27', end: '2026-12-05', timezones: ['Asia/Tokyo'] }, { author: 'user' });
  const jst = (/** @type {string} */ s) => Date.parse(`${s}:00+09:00`);
  await logged(k, [
    [jst('2026-11-26T23:59'), 'msg.user', { text: 'The evening before.' }], [jst('2026-11-27T00:00'), 'msg.user', { text: 'The first minute.' }],
    [jst('2026-12-05T23:59'), 'msg.user', { text: 'The last minute.' }], [jst('2026-12-06T00:00'), 'msg.user', { text: 'The day after.' }],
  ]);
  k.ws.now = () => jst('2026-12-12T10:00');
  await k.ws.write(k.trip, '/files/camera.jpg', new Uint8Array([1]), { author: 'user', type: 'image/jpeg', meta: { taken: '2026-11-27T09:00:00' } });
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  assert.deepEqual(j.entries.map((e) => [e.kind === 'said' ? e.text : /** @type {any} */ (e).path, e.at]), [
    ['The first minute.', jst('2026-11-27T00:00')], ['/files/camera.jpg', jst('2026-11-27T09:00')], ['The last minute.', jst('2026-12-05T23:59')]]);
});

test("a photo stands when it was taken, one that doesn't say when it was added, on the trip's days; one that doesn't say and was added after them is the trip's with no time, on no day; else it is left out", async () => {
  const k = await liveKit({ live: false }); // 2026-11-27 to 11-28
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  await logged(k, [[at('18:00', '2026-11-28'), 'msg.user', { text: 'Heading home.' }]]);
  const other = await createTrip(k.ws, { title: 'Another' });
  const photo = (/** @type {string} */ name, /** @type {number} */ added, /** @type {string} */ taken = '', scope = k.trip) => {
    k.ws.now = () => added;
    return k.ws.write(scope, `/files/${name}`, new TextEncoder().encode(name), { author: 'user', type: 'image/jpeg', ...(taken ? { meta: { taken } } : {}) });
  };
  const [before, after] = [at('10:00', '2026-11-06'), at('10:00', '2026-12-05')];
  await photo('planning.jpg', before);
  await photo('both.jpg', at('15:00'), '2026-11-27T09:00:00'); // taken and added on the trip: when it was taken
  await photo('taken.jpg', after, '2026-11-27T10:00:00');
  await photo('last-year.jpg', at('11:00'), '2025-07-01T12:00:00'); // an old one shown to her on the trip: no photo of it, as its date says
  await photo('saved.jpg', at('12:00'));
  await photo('friend.jpg', after);
  await photo('at-home.jpg', after, '2026-12-03T12:00:00'); // taken after the trip
  // Sent into another conversation on the trip, moved into this one a week later: its entry is from the move.
  await photo('moved.jpg', at('14:00'), '', other);
  k.ws.now = () => after;
  await moveFile(k.ws, { scope: other, path: '/files/moved.jpg' }, k.trip);
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  assert.deepEqual(j.days, ['2026-11-27', '2026-11-28']);
  assert.deepEqual(j.entries.filter((e) => e.kind === 'photo').map((e) => [/** @type {any} */ (e).path, e.at]), [['/files/both.jpg', at('09:00')], ['/files/taken.jpg', at('10:00')], ['/files/saved.jpg', at('12:00')]]);
  assert.deepEqual(j.undated.map((p) => [p.path, 'at' in p]), [['/files/friend.jpg', false], ['/files/moved.jpg', false]]);
});

test("a line stands where it was sent: sent on the last night and written days later it is the trip's; sent before the trip and written on its first morning it isn't", async () => {
  const k = await liveKit({ live: false });
  await k.ws.patch(k.trip, '/trip.json', { timezones: [LA] }, { author: 'user' });
  await logged(k, [
    [at('07:00'), 'msg.user', { text: 'Sent before the trip.', sent: new Date(at('22:00', '2026-11-25')).toISOString() }],
    [at('10:00', '2026-12-04'), 'msg.user', { text: 'Sent on the last night.', sent: new Date(at('23:50', '2026-11-28')).toISOString() }],
  ]);
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  assert.deepEqual(j.entries.map((e) => [/** @type {any} */ (e).text, e.at]), [['Sent on the last night.', at('23:50', '2026-11-28')]]);
});


test("the recap's plan counts an item with no time, and a spot with no piece, as visited once they stopped at its place; another at that place with a time of its own is not", async () => {
  const cafe = { name: 'Harbour Café', ...NEPENTHE };
  const k = await liveKit({ live: false, plan: {
    coffee: { title: 'Coffee', fixed: false, place: cafe },
    fair: { title: 'The fair', kind: 'all-day', fixed: false, start: { at: iso('00:00'), tz: LA }, place: cafe },
    dinner: { title: 'Dinner', fixed: false, start: { at: iso('19:00', '2026-11-28'), tz: LA }, place: cafe },
    tower: { title: 'The tower', fixed: false, place: { name: 'Old Tower', ...off(NEPENTHE, 100, 0) } },
    twin: { title: 'Its sister', fixed: false, place: { name: 'Harbour Café', ...HEARST } },
    falls: { title: 'The falls', kind: 'spot', fixed: false, start: { at: iso('10:30'), tz: LA }, place: cafe },
  } });
  const visited = async () => (await readJourney({ store: k.store, ws: k.ws, trip: k.trip })).plan.filter((p) => p.visited).map((p) => p.title).sort();
  assert.deepEqual(await visited(), []);
  // The stop's name is the place's whatever the case of its letters.
  await logEvent(k.store, k.trip, { type: 'trigger.fired', data: { watch: 'plan:linger', type: 'plan', event: 'linger', place: { name: 'HARBOUR café', ...off(NEPENTHE, 0, 40) } } }, at('11:20'));
  assert.deepEqual(await visited(), ['Coffee', 'The fair', 'The falls']);
});

test("the recap's plan counts a spot whose circle fired as visited: a spot is passed, never arrived at (plan ahead, §3); one never passed is not", async () => {
  const k = await liveKit({ live: false, plan: {
    kestrel: { title: 'Kestrel Bridge', kind: 'spot', fixed: false, start: { at: iso('09:20'), tz: LA }, place: { name: 'Kestrel Bridge', ...off(BIXBY, 0, -2000) }, piece: 'Look left.' },
    gull: { title: 'Gull Point', kind: 'spot', fixed: false, start: { at: iso('09:35'), tz: LA }, place: { name: 'Gull Point', ...off(BIXBY, 0, -6000) }, piece: 'Seals.' },
  } });
  await logEvent(k.store, k.trip, { type: 'trigger.fired', data: { watch: 'plan:kestrel:near', type: 'plan', event: 'near', prepared: true, place: { name: 'Kestrel Bridge', ...off(BIXBY, 0, -2000) } } }, at('09:19'));
  const j = await readJourney({ store: k.store, ws: k.ws, trip: k.trip });
  assert.deepEqual(j.plan.map((p) => [p.title, p.visited, p.kind]), [['Kestrel Bridge', true, 'spot'], ['Gull Point', false, 'spot']]);
  assert.deepEqual(j.stamps, []); // a passed spot earns no stamp: only an arrival does
});

test("the recap's plan leaves out what was cancelled, as the Itinerary does: it isn't told as something they missed", async () => {
  const tour = { id: 'tour', kind: 'event', title: 'Hearst Castle tour', start: PLAN.hearst.start, place: PLAN.hearst.place, unsure: [] };
  const plan = { ...PLAN, hearst: { ...PLAN.hearst, booking: '/trip/bookings/tour.json' } };
  const titles = async (/** @type {string} */ status) => {
    const k = await liveKit({ live: false, plan, bookings: { tour: { ...tour, status } } });
    return (await readJourney({ store: k.store, ws: k.ws, trip: k.trip })).plan.map((p) => p.title);
  };
  assert.deepEqual(await titles('confirmed'), ['Bixby Bridge photo stop', 'Hearst Castle tour', 'Dinner in Cambria']);
  assert.deepEqual(await titles('cancelled'), ['Bixby Bridge photo stop', 'Dinner in Cambria']);
});

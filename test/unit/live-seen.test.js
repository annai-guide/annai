import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, at, off, NEPENTHE } from './live-kit.js';

// A stay or "arrived somewhere new" reminder is told only where annai sees them there (the user's U303, 2026-12-07): at a look whose fix (a GPS
// fix of the last 10 minutes, or a place they gave) puts them there. What annai didn't see (the phone locked, GPS quiet or off, the reminder broken,
// its conversation not open) changes nothing in what it remembers: a stay counts from the first fix that finds them inside until a fix finds them
// away, so a locked stay is told at the first fix back, and with no fix that can place them it waits (not told if the next fix that places them
// finds them gone). Told, it says how long annai has counted them there, so one told late says so. A page start counts from a fix of now. The
// plan's own arrival (plan-watches.js) is not these.

const MIN = 60_000;
const A = { lat: NEPENTHE.lat, lng: NEPENTHE.lng, name: 'Cafe A' };
const AWAY = off(A, 0, 1000);
const DWELL = { type: 'dwell', lat: A.lat, lng: A.lng, radius: 200, name: A.name, minutes: 20 };
/** Its words, told N minutes into the stay (on 1e84940d3 and before, always its own minutes: "for 20 min"). @param {number} [n] */
const stayed = (n = 20) => `you've been at Cafe A for ${n} min`;
const TOLD = stayed();

/** A fix a minute at p, from t0 to t1. @param {any} k @param {number} t0 @param {number} t1 @param {{ lat: number, lng: number }} p */
const fixes = async (k, t0, t1, p) => {
  for (let t = t0; t <= t1; t += MIN) await k.fix(t, p);
};

/** What fired for watch w, by its words. @param {any} k @param {{ id: string }} w */
const firedOf = (k, w) => k.agent.wakes.filter((/** @type {any} */ x) => x.text.includes(w.id)).map((/** @type {any} */ x) => String(x.text).replace(/^.* fired: (.*?)\. Its reminder: .*$/s, '$1'));

/** Where watch w fired, by the trip's log. @param {any} k @param {{ id: string }} w */
const placesOf = async (k, w) => (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.watch === w.id).map((/** @type {any} */ e) => e.data.place);

/**
 * A stay reminder at Cafe A (20 minutes, or the minutes given) set at 09:55 a kilometre north of it, then the user in Cafe A (or at the seat given)
 * from 10:00, a fix a minute to `until`. @param {{ until?: string, repeat?: boolean, seat?: { lat: number, lng: number }, minutes?: number }} [o]
 */
async function cafe({ until = '10:02', repeat = false, seat = A, minutes = 20 } = {}) {
  const k = await liveKit({ start: at('09:50') });
  await k.fix(at('09:50'), AWAY);
  await k.to(at('09:55'));
  const w = await k.live.setWatch(k.trip, { when: { ...DWELL, minutes }, repeat, fallback: 'A reminder.' });
  await fixes(k, at('10:00'), at(until), seat);
  /** The phone locked now, back on screen at t. @param {number} t */
  const locked = async (t) => {
    k.sensors.visible(false);
    await k.settle();
    await k.to(t);
    k.sensors.visible(true);
    await k.settle();
  };
  return { k, w, told: () => firedOf(k, w), locked };
}

test('the locked stay: the phone locked at the café from 10:02, back on screen at 10:50 with a fix inside: told then, late, saying the 50 min they have been there (on 5e69eca47 told then too, "for 20 min"); locked twice, a fix inside at each return: told at the second, "for 40 min"', async () => {
  const once = await cafe();
  await once.locked(at('10:50'));
  assert.deepEqual(once.told(), [], 'back on screen, no fix yet');
  await once.k.fix(at('10:50:05'), A);
  assert.deepEqual(once.told(), [`${stayed(50)} (late by 30 min: annai was off screen)`]);

  const twice = await cafe();
  await twice.locked(at('10:15'));
  await twice.k.fix(at('10:15:05'), A);
  assert.deepEqual(twice.told(), [], '15 min in');
  await twice.k.to(at('10:16'));
  await twice.locked(at('10:40'));
  await twice.k.fix(at('10:40:05'), A);
  assert.deepEqual(twice.told(), [`${stayed(40)} (late by 20 min: annai was off screen)`], 'one stay from 10:00 through both locks');
});

test('deep indoors: locked at the café, back on screen with no fix: nothing (on 5e69eca47: told by the clock a minute later); told at the next fix that finds them there, "for 65 min"', async () => {
  const { k, told, locked } = await cafe();
  await locked(at('10:50'));
  await k.to(at('11:04'));
  assert.deepEqual(told(), [], 'no fix of the last 10 minutes: annai doesn\'t see them there');
  await k.fix(at('11:05'), A);
  assert.deepEqual(told(), [stayed(65)], 'after the catch-up\'s wait: no "late by", the minutes say it');
});

test('deep indoors on screen: fixes in the café to 10:05, then none: nothing at 10:20; told at the next fix inside, at 10:45, saying the 45 min they have been there (on 1e84940d3: "for 20 min", as if on time)', async () => {
  const { k, told } = await cafe({ until: '10:05' });
  await k.to(at('10:44'));
  assert.deepEqual(told(), [], 'the fix of 10:05 is over 10 minutes old at 10:20: it waits');
  await k.fix(at('10:45'), A);
  assert.deepEqual(told(), [stayed(45)], 'annai on screen all along: no "late by" label, the minutes show it came late');
});

test('locked at the café, gone while locked: back on screen with no fix for 3 minutes, then a fix 1 km away: nothing (on 5e69eca47: told a minute after coming back, where they weren\'t)', async () => {
  const { k, told, locked } = await cafe();
  await locked(at('10:50'));
  await k.to(at('10:53'));
  assert.deepEqual(told(), []);
  await k.fix(at('10:53'), AWAY);
  await k.to(at('11:30'));
  assert.deepEqual(told(), []);
});

test('a first fix back that can\'t place them (400 m vague 1 km away, or in the margin 230 m out): nothing at it (on 5e69eca47: told at it, late); told at the next good fix inside, "for 51 min"', async () => {
  for (const [how, p, accuracy] of /** @type {[string, { lat: number, lng: number }, number][]} */ ([['400 m vague, 1 km away', AWAY, 400], ['in the margin, 230 m out', off(A, 230, 0), 8]])) {
    const { k, told, locked } = await cafe();
    await locked(at('10:50'));
    await k.fix(at('10:50:05'), p, { accuracy });
    assert.deepEqual(told(), [], `${how}: can't tell inside from outside`);
    await k.fix(at('10:51'), A);
    assert.deepEqual(told(), [stayed(51)], `${how}: at the next fix that finds them inside`);
  }
});

test('on screen with the last fix 8 minutes old as its minutes run out: told on time (as on 5e69eca47)', async () => {
  const { k, told } = await cafe({ until: '10:12' });
  await k.to(at('10:20') - 1000);
  assert.deepEqual(told(), []);
  await k.to(at('10:20'));
  assert.deepEqual(told(), [TOLD], 'the fix of 10:12 still says where they are');
});

test('the 10 minutes a fix stands for now, at their far edge: an 11-minute stay whose only fix inside is at 10:00 is not told at 10:11 (that fix is 11 minutes old); told at the next fix inside, at 10:13, "for 13 min"', async () => {
  const { k, told } = await cafe({ until: '10:00', minutes: 11 });
  await k.to(at('10:13') - 1000);
  assert.deepEqual(told(), [], 'the fix of 10:00 no longer places them at 10:11');
  await k.fix(at('10:13'), A);
  assert.deepEqual(told(), [stayed(13)]);
});

test('a place given by hand counts as where they are, at any age: GPS quiet since 10:02, the café given on Driving at 10:05: told at 10:20, the place 15 minutes old (as on 5e69eca47)', async () => {
  const { k, told } = await cafe();
  await k.to(at('10:05'));
  await k.live.place({ lat: A.lat, lng: A.lng, name: A.name });
  await k.to(at('10:20') - 1000);
  assert.deepEqual(told(), []);
  await k.to(at('10:20'));
  assert.deepEqual(told(), [TOLD]);
});

test('a repeat told once: a fix 220 m out (in its margin) keeps the stay told; one 260 m out ends it, told again 20 min into the next stay (as on 5e69eca47)', async () => {
  for (const [out, again] of /** @type {[number, boolean][]} */ ([[220, false], [260, true]])) {
    const { k, told } = await cafe({ until: '10:20', repeat: true });
    assert.deepEqual(told(), [TOLD]);
    await k.fix(at('10:25'), off(A, out, 0));
    await fixes(k, at('10:26'), at('10:45'), A);
    assert.deepEqual(told(), [TOLD], `${out} m out`);
    await fixes(k, at('10:46'), at('10:50'), A);
    assert.deepEqual(told(), again ? [TOLD, TOLD] : [TOLD], `${out} m out: ${again ? 'told again at 10:46' : 'the same stay'}`);
  }
});

test('a page start counts a stay from the first fix that finds them inside after it: the page ended away or at the café, started again at 10:20 with no fix, back at it from 10:30: told at 10:50 (on 5e69eca47 from the café, C559: 10:40)', async () => {
  for (const kept of ['away', 'at the café']) {
    const { k, told } = await cafe({ until: '10:10', seat: kept === 'away' ? AWAY : A }); // the last point kept: 1 km north, or Cafe A
    k.sensors.visible(false);
    await k.settle();
    await k.to(at('10:20'));
    await k.restart(); // no fix: they are 1 km away
    await k.to(at('10:30'));
    await fixes(k, at('10:30'), at('10:49'), A);
    assert.deepEqual(told(), [], `kept ${kept}: not counted from the start at 10:20`);
    await k.fix(at('10:50'), A);
    assert.deepEqual(told(), [TOLD], `kept ${kept}: 20 min after the first fix inside`);
  }
});

test('the page ended at the café and started again after they left, with no fix: nothing (on 5e69eca47: told 20 min after the start, where they weren\'t); a repeat already told isn\'t told again either (on 5e69eca47: again 20 min after the start)', async () => {
  for (const repeat of [false, true]) {
    const { k, told } = await cafe({ until: repeat ? '10:20' : '10:10', repeat });
    const before = told();
    k.sensors.visible(false);
    await k.settle();
    await k.to(at('10:30'));
    await k.restart();
    await k.to(at('11:30'));
    assert.deepEqual(told(), before, repeat ? 'told at 10:20 only' : 'never');
  }
});

test('arrived: a walk that goes quiet is told as a stop at its last point while that fix is of the last 10 minutes (as on 5e69eca47); a 5-minute one parked in a garage with dead GPS comes on time, a 30-minute one waits for a fix (on 5e69eca47: told at 10:30)', async () => {
  for (const minutes of [5, 30]) {
    const k = await liveKit({ start: at('09:30') });
    await fixes(k, at('09:30'), at('09:40'), A); // stopped in Cafe A
    const w = await k.live.setWatch(k.trip, { when: { type: 'arrived', minutes }, fallback: 'A reminder.' });
    await k.fix(at('10:00'), AWAY); // 1 km on, then GPS dead: a walk gone quiet, or a car parked in a garage
    await k.to(at('10:00') + minutes * MIN - 1000);
    assert.deepEqual(firedOf(k, w), []);
    await k.to(at('10:00') + minutes * MIN);
    if (minutes === 5) {
      assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"], 'the fix of 10:00 still says where they are');
      assert.deepEqual(await placesOf(k, w), [{ lat: AWAY.lat, lng: AWAY.lng }], 'at the last point the walk passed');
      continue;
    }
    assert.deepEqual(firedOf(k, w), [], 'no fix of the last 10 minutes: nothing');
    await k.fix(at('10:45'), AWAY);
    assert.deepEqual(firedOf(k, w), ["you've stopped for 45 min somewhere new"], 'at the next fix there');
  }
});

test('arrived: stopped somewhere new as the phone locked, gone on while locked, back on screen with no fix: nothing (on 5e69eca47: "stopped for 51 min" where they were); 5 minutes into the stop the first fixes find', async () => {
  const k = await liveKit({ start: at('09:30') });
  await fixes(k, at('09:30'), at('09:40'), A); // stopped in Cafe A
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await fixes(k, at('10:00'), at('10:02'), AWAY); // stopped 1 km on from 10:00
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('10:50'));
  k.sensors.visible(true);
  await k.settle();
  await k.to(at('10:53') - 1000);
  assert.deepEqual(firedOf(k, w), [], 'no fix: annai doesn\'t know where they are');
  const there = off(A, 0, 2000); // they went on another km while locked
  await fixes(k, at('10:53'), at('10:57'), there);
  assert.deepEqual(firedOf(k, w), []);
  await k.fix(at('10:58'), there);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"]);
  assert.deepEqual(await placesOf(k, w), [{ lat: there.lat, lng: there.lng }], 'where they are now, not where the lock began');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readWatches } from '../../src/core/live/watches.js';
import { liveKit, at, iso, off, NEPENTHE } from './live-kit.js';

// A stay reminder is told only where annai sees them there (the user's U303, 2026-12-07): at a look whose fix (a GPS
// fix of the last 10 minutes, or a place they gave) puts them there. What annai didn't see (the phone locked, GPS quiet or off, the reminder broken,
// its conversation not open) changes nothing in what it remembers: a stay counts from the first fix that finds them inside until a fix finds them
// away, so a locked stay is told at the first fix back, and with no fix that can place them it waits (not told if the next fix that places them
// finds them gone). Told, it says how long annai has counted them there, so one told late says so. A page start counts from a fix of now. The
// plan's own arrival (plan-watches.js) is not this.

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

test('a stay found due twice while a catch-up waits for its fix, by the clock and then by the fix, is told once', async () => {
  const { k, told, locked } = await cafe({ until: '10:12' });
  await locked(at('10:19') + 50_000); // back on screen ten seconds before the stay is due: the catch-up waits up to 15 s for a fix
  await k.to(at('10:20'));
  assert.deepEqual(told(), [], 'found by the clock, held for the fix');
  await k.fix(at('10:20') + 2000, A);
  assert.deepEqual([told(), (await k.events(['trigger.fired'])).length], [[TOLD], 1]);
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

test('a stay is told once, asked to repeat or not: 20 minutes in, then never for a later visit; set so, its answer has no "every time" and its file is gone once told', async () => {
  const { k, w, told } = await cafe({ until: '10:19', repeat: true });
  assert.equal(w.repeat, false);
  assert.doesNotMatch(k.live.watchText(w), /every time/);
  assert.match(await k.live.listWatches(k.trip), /\tafter 20 min at Cafe A\tno\tA reminder\./);
  await k.fix(at('10:20'), A);
  assert.deepEqual(told(), [TOLD]);
  assert.deepEqual((await readWatches(k.ws, k.trip)).watches, [], 'told, it is gone');
  await k.fix(at('10:30'), AWAY);
  await fixes(k, at('10:40'), at('11:10'), A);
  assert.deepEqual(told(), [TOLD], 'the next visit');
});

test('a stay reminder an older annai stored as repeating: listed as told once, told once more, 20 minutes into the stay annai sees after its start, then gone', async () => {
  const k = await liveKit({ start: at('09:50') });
  k.live.dispose();
  await k.ws.write(k.trip, '/watches/w-old.json', { id: 'w-old', owner: 'shiori', when: { ...DWELL }, repeat: true, fallback: 'Stretch your legs.', created: iso('08:00') }, { author: 'shiori' });
  await k.restart();
  assert.match(await k.live.listWatches(k.trip), /\nw-old\tshiori\tafter 20 min at Cafe A\tno\tStretch your legs\./);
  await fixes(k, at('10:00'), at('10:20'), A);
  assert.deepEqual(firedOf(k, { id: 'w-old' }), [TOLD]);
  assert.deepEqual((await k.events(['error'])).filter((/** @type {any} */ e) => e.data.gone), [], 'told, not taken off');
  await k.fix(at('10:30'), AWAY);
  await fixes(k, at('10:40'), at('11:10'), A);
  await k.restart();
  await fixes(k, at('11:11'), at('11:40'), A);
  assert.deepEqual([firedOf(k, { id: 'w-old' }), (await readWatches(k.ws, k.trip)).watches], [[TOLD], []], 'never again, a page start later too');
});

test('a fix 220 m out (in its margin) keeps the count of a stay; one 260 m out ends it: told 20 min into the next', async () => {
  for (const [out, when] of /** @type {[number, string][]} */ ([[220, '10:20'], [260, '10:31']])) {
    const { k, told } = await cafe({ until: '10:09' });
    await k.fix(at('10:10'), off(A, out, 0));
    await fixes(k, at('10:11'), at(when) - MIN, A);
    assert.deepEqual(told(), [], `${out} m out`);
    await k.fix(at(when), A);
    assert.deepEqual(told(), [TOLD], `${out} m out: told at ${when}`);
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

test('the page ended at the café and started again after they left, with no fix: nothing (on 5e69eca47: told 20 min after the start, where they weren\'t)', async () => {
  const { k, told } = await cafe({ until: '10:10' });
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('10:30'));
  await k.restart();
  await k.to(at('11:30'));
  assert.deepEqual(told(), []);
});

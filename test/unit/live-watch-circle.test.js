import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, at, off, NEPENTHE } from './live-kit.js';

// Her at-a-place watch rewritten under its id (her patch on its file, the user's editor, an Undo): its count is for its circle (its radius as read),
// so a circle moved starts it over from where the user is then; the words, a rename or the minutes keep it, and a repeat told in this stay isn't told
// again in it (Live.#memFor). A broken one mended, or GPS switched off and on, counts again from then too (Live.#look); a lock keeps the count.

const MIN = 60_000;
const A = { lat: NEPENTHE.lat, lng: NEPENTHE.lng, name: 'Cafe A' };
const B = { ...off(A, 600, 0), name: 'Cafe B' }; // another café 600 m east
const C = { ...off(A, 150, 0), name: 'Cafe C' }; // 150 m east: a 200 m circle round either holds the user sitting in A

/**
 * A watch set at 09:55 a kilometre north of Cafe A, then the user sits in A (or at the point given) from 10:00, a fix a minute to 10:10.
 * @param {Record<string, any>} when @param {boolean} [repeat] @param {{ lat: number, lng: number }} [seat]
 */
async function sitting(when, repeat = false, seat = A) {
  const k = await liveKit({ start: at('09:50') });
  await k.fix(at('09:50'), off(A, 0, 1000));
  await k.to(at('09:55'));
  const w = await k.live.setWatch(k.trip, { when, repeat, fallback: 'A reminder.' });
  for (let t = at('10:00'); t <= at('10:10'); t += MIN) await k.fix(t, seat);
  /** Her wakes for this watch, by what fired. */
  const told = () => k.agent.wakes.filter((x) => x.text.includes(w.id)).map((x) => String(x.text).replace(/^.* fired: (.*?)\. Its reminder: .*$/s, '$1'));
  /** A merge patch on its file, as her patch tool writes it. @param {Record<string, any>} changes */
  const edit = async (changes) => {
    await k.ws.patch(k.trip, `/watches/${w.id}.json`, changes, { author: 'shiori', append: true });
    await k.settle();
  };
  return { k, w, told, edit };
}

/** @param {{ lat: number, lng: number, name: string }} p */
const circle = (p) => ({ lat: p.lat, lng: p.lng, radius: 200, name: p.name });
/** A fix a minute at p, from t0 to t1. @param {any} k @param {number} t0 @param {number} t1 @param {{ lat: number, lng: number }} p */
const fixes = async (k, t0, t1, p) => {
  for (let t = t0; t <= t1; t += MIN) await k.fix(t, p);
};
const AWAY = off(A, 0, 1000);

test('a dwell edited to a café 600 m away, GPS silent after: nothing while they sit in the first; 20 min after they reach the new one', async () => {
  const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  await edit({ when: { lat: B.lat, lng: B.lng, name: B.name } });
  await k.to(at('10:50'));
  assert.deepEqual(told(), [], 'never "at Cafe B for 20 min" while 600 m from it (on main: told at 10:20 from the count in Cafe A, then spent)');
  await k.fix(at('10:51'), B);
  await k.to(at('11:11') - 1000);
  assert.deepEqual(told(), []);
  await k.to(at('11:11'));
  assert.deepEqual(told(), ["you've been at Cafe B for 20 min"], '20 min after the first fix inside Cafe B');
});

test("a leave edited to a place they aren't in: no \"left\" at the next fix; \"left\" when they really go out of it", async () => {
  const { k, told, edit } = await sitting({ type: 'leave', ...circle(A) });
  await edit({ when: { lat: B.lat, lng: B.lng, name: B.name } });
  await k.fix(at('10:11'), A);
  assert.deepEqual(told(), [], 'they never were at Cafe B (on main: "you left Cafe B, now 600 m away")');
  await k.fix(at('10:20'), B);
  assert.deepEqual(told(), []);
  await k.fix(at('10:30'), off(B, 0, 1000));
  assert.deepEqual(told(), ['you left Cafe B, now 1.0 km away']);
});

test('an enter edited to the place they sit in: nothing; out and back in: "entered"', async () => {
  const { k, told, edit } = await sitting({ type: 'enter', ...circle(B) });
  await edit({ when: { lat: A.lat, lng: A.lng, name: A.name } });
  await k.fix(at('10:11'), A);
  await k.fix(at('10:20'), A);
  assert.deepEqual(told(), [], 'set to where they already are, as a watch set there now (on main: "you entered Cafe A" at 10:11)');
  await k.fix(at('10:30'), off(A, 0, 1000));
  assert.deepEqual(told(), []);
  await k.fix(at('10:40'), A);
  assert.deepEqual(told(), ['you entered Cafe A']);
});

test("a dwell's words or name edited keeps its count; its minutes edited count from the same start (a pin: as on main)", async () => {
  const renamed = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  await renamed.edit({ fallback: 'Time for the cake.', when: { name: 'Café Alba' } });
  await renamed.k.to(at('10:20') - 1000);
  assert.deepEqual(renamed.told(), []);
  await renamed.k.to(at('10:20'));
  assert.deepEqual(renamed.told(), ["you've been at Café Alba for 20 min"], 'at 10:20, 20 min after the first fix inside: the count kept');
  assert.equal(renamed.k.agent.wakes.at(-1).fallbacks[0].text, 'Time for the cake.');

  const shorter = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  await shorter.edit({ when: { minutes: 5 } });
  assert.deepEqual(shorter.told(), ["you've been at Cafe A for 5 min"], 'at 10:10, already 10 min inside: at once');
});

test('a dwell moved to a circle that holds them too: told 20 min after the edit, never sooner', async () => {
  const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  await edit({ when: { lat: C.lat, lng: C.lng, name: C.name } });
  for (let t = at('10:11'); t < at('10:30'); t += MIN) await k.fix(t, A);
  assert.deepEqual(told(), [], 'the count in Cafe A is not carried to Cafe C (on main: told at 10:20)');
  await k.to(at('10:30'));
  assert.deepEqual(told(), ["you've been at Cafe C for 20 min"]);
});

test('a dwell with no radius, then its 200 m default written: the same circle, so the count goes on', async () => {
  const { k, told, edit } = await sitting({ type: 'dwell', lat: A.lat, lng: A.lng, name: A.name, minutes: 20 });
  await edit({ when: { radius: 200 } });
  await k.to(at('10:20') - 1000);
  assert.deepEqual(told(), []);
  await k.to(at('10:20'));
  assert.deepEqual(told(), ["you've been at Cafe A for 20 min"], '20 min after the first fix inside (with the radius keyed as written: 10:30)');
});

test("a dwell's radius shrunk from 200 to 50 m while they sit 100 m from its point, GPS silent after: not told from the 200 m count", async () => {
  const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, false, off(A, 100, 0));
  await edit({ when: { radius: 50 } });
  await k.to(at('10:40'));
  assert.deepEqual(told(), [], 'outside the 50 m circle (a key without the radius tells them at 10:20)');
  await k.fix(at('10:41'), A);
  await k.to(at('11:01') - 1000);
  assert.deepEqual(told(), []);
  await k.to(at('11:01'));
  assert.deepEqual(told(), ["you've been at Cafe A for 20 min"], '20 min after the first fix inside the 50 m circle');
});

test('a repeat dwell told in this stay, edited to another circle that holds them too: not told again in the stay; told on the next visit', async () => {
  for (const changes of [{ radius: 150 }, { lat: C.lat, lng: C.lng, name: C.name }]) {
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
    await fixes(k, at('10:11'), at('10:30'), A);
    await edit({ when: changes });
    await fixes(k, at('10:31'), at('11:00'), A);
    assert.deepEqual(told(), ["you've been at Cafe A for 20 min"], `${JSON.stringify(changes)}: told at 10:20, not again at 10:50`);
    await k.fix(at('11:01'), AWAY);
    await fixes(k, at('11:10'), at('11:30'), A);
    assert.deepEqual(told(), ["you've been at Cafe A for 20 min", `you've been at ${changes.name ?? 'Cafe A'} for 20 min`], 'a new visit: 20 min into it');
  }
});

test('a repeat dwell told in Cafe A, edited to Cafe B after they walked there: told 20 min into the stay in B', async () => {
  const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
  await fixes(k, at('10:11'), at('10:24'), A);
  await fixes(k, at('10:25'), at('10:30'), B);
  await edit({ when: { lat: B.lat, lng: B.lng, name: B.name } });
  await k.to(at('10:50') - 1000);
  assert.deepEqual(told(), ["you've been at Cafe A for 20 min"]);
  await k.to(at('10:50'));
  assert.deepEqual(told(), ["you've been at Cafe A for 20 min", "you've been at Cafe B for 20 min"], 'the stay in A ended before the edit: B is a new one');
});

test('a dwell broken while they sit in Cafe A, then mended 1 km away: nothing from the old count; 20 min after they are back', async () => {
  for (const [breaks, mends] of [[{ lat: null, lng: null }, { lat: A.lat, lng: A.lng }], [{ radius: 10 }, { radius: 200 }]]) {
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
    await edit({ when: breaks });
    await fixes(k, at('10:11'), at('10:25'), AWAY);
    await edit({ when: mends });
    await k.to(at('10:29'));
    assert.deepEqual(told(), [], `${JSON.stringify(breaks)}: 1 km away (counted from 10:00, it was told at the mend)`);
    await k.fix(at('10:30'), A);
    await k.to(at('10:50') - 1000);
    assert.deepEqual(told(), []);
    await k.to(at('10:50'));
    assert.deepEqual(told(), ["you've been at Cafe A for 20 min"]);
  }
});

test('GPS switched off in Cafe A and on again: a dwell counts from the first fix back, never from before', async () => {
  const { k, told } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  await k.live.setLive(false);
  await k.to(at('10:30'));
  await k.live.setLive(true);
  assert.deepEqual(told(), [], 'no fix yet (counted from 10:00, it was told at once)');
  await k.fix(at('10:31'), AWAY);
  await k.to(at('11:00'));
  assert.deepEqual(told(), [], '1 km away');
});

test('GPS switched off and on while they sit on in Cafe A: told 20 min after the first fix back; a lock keeps the count', async () => {
  const gps = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  await gps.k.live.setLive(false);
  await gps.k.to(at('10:30'));
  await gps.k.live.setLive(true);
  await gps.k.fix(at('10:31'), A);
  await gps.k.to(at('10:51') - 1000);
  assert.deepEqual(gps.told(), []);
  await gps.k.to(at('10:51'));
  assert.deepEqual(gps.told(), ["you've been at Cafe A for 20 min"]);

  const lock = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  lock.k.sensors.visible(false);
  await lock.k.settle();
  await lock.k.to(at('10:30'));
  lock.k.sensors.visible(true);
  await lock.k.settle();
  await lock.k.fix(at('10:30:05'), A);
  assert.deepEqual(lock.told(), ["you've been at Cafe A for 20 min (late by 10 min: annai was off screen)"], 'GPS on, the page hidden: counted from 10:00');
});

test('a leave: GPS switched off in Cafe A and on again 1 km away: no "left" for a stretch annai didn\'t see; out of it again: "left"', async () => {
  const { k, told } = await sitting({ type: 'leave', ...circle(A) });
  await k.live.setLive(false);
  await k.to(at('10:30'));
  await k.live.setLive(true);
  await k.fix(at('10:31'), AWAY);
  assert.deepEqual(told(), [], 'counted from before, it said "you left Cafe A, now 1.0 km away"');
  await k.fix(at('10:40'), A);
  await k.fix(at('10:50'), AWAY);
  assert.deepEqual(told(), ['you left Cafe A, now 1.0 km away']);
});

test('an enter: GPS switched off 1 km out and on again inside Cafe A: no "entered" for a crossing annai didn\'t see; out and in again: "entered"', async () => {
  const { k, told } = await sitting({ type: 'enter', ...circle(A) }, false, AWAY);
  await k.live.setLive(false);
  await k.to(at('10:30'));
  await k.live.setLive(true);
  await k.fix(at('10:31'), A);
  assert.deepEqual(told(), [], 'counted from before, it said "you entered Cafe A"');
  await k.fix(at('10:40'), AWAY);
  await k.fix(at('10:50'), A);
  assert.deepEqual(told(), ['you entered Cafe A']);
});

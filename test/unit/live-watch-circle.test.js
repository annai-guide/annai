import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, at, off, NEPENTHE } from './live-kit.js';

// Her at-a-place watch rewritten under its id (her patch on its file, the user's editor, an Undo): its count is for its circle, so a circle moved
// starts it over from where the user is then; the words, a rename or the minutes keep it (Live.#memFor).

const MIN = 60_000;
const A = { lat: NEPENTHE.lat, lng: NEPENTHE.lng, name: 'Cafe A' };
const B = { ...off(A, 600, 0), name: 'Cafe B' }; // another café 600 m east
const C = { ...off(A, 150, 0), name: 'Cafe C' }; // 150 m east: a 200 m circle round either holds the user sitting in A

/**
 * A watch set at 09:55 a kilometre north of Cafe A, then the user sits in A from 10:00, a fix a minute to 10:10.
 * @param {Record<string, any>} when @param {boolean} [repeat]
 */
async function sitting(when, repeat = false) {
  const k = await liveKit({ start: at('09:50') });
  await k.fix(at('09:50'), off(A, 0, 1000));
  await k.to(at('09:55'));
  const w = await k.live.setWatch(k.trip, { when, repeat, fallback: 'A reminder.' });
  for (let t = at('10:00'); t <= at('10:10'); t += MIN) await k.fix(t, A);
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

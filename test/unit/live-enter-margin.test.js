import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, at, off, NEPENTHE } from './live-kit.js';
import { meters } from '../../src/core/live/geo.js';

// A place watch first seen with the user in its margin (beyond the radius, within margin(r) = max(25, r/4) of it: 200 to 250 m for the 200 m a
// watch gets with no radius) counts them outside (startSide in triggers.js): "tell me when I get there" asked 225 m short of the place is told on
// coming in, as when asked from farther out; so does any look while the watch doesn't yet know the side (set with no fix of the last 10 minutes, or
// after a page reload with no point kept: crossing). On main the margin left the side unknown, so the first fix inside only set it and the entry was never told. Once
// a side is known the margin still keeps GPS jitter at the edge from refiring a circle (crossing).

const MIN = 60_000;
const A = { lat: NEPENTHE.lat, lng: NEPENTHE.lng, name: 'Cafe A' };
const circle = { lat: A.lat, lng: A.lng, name: A.name }; // no radius: 200 m as read

/**
 * A watch set at 09:55 from a fix at 09:50 (or fixAt: 09:40 is over 10 minutes old, so not where they are) `from` metres east of Cafe A
 * (accuracy 8 m). @param {Record<string, any>} when @param {number} from @param {boolean} [repeat] @param {string} [fixAt]
 */
async function setFrom(when, from, repeat = false, fixAt = '09:50') {
  const k = await liveKit({ start: at('09:30') });
  await k.fix(at(fixAt), off(A, from, 0));
  await k.to(at('09:55'));
  const w = await k.live.setWatch(k.trip, { when, repeat, fallback: 'A reminder.' });
  /** Her wakes for this watch, by what fired. */
  const told = () => k.agent.wakes.filter((x) => x.text.includes(w.id)).map((x) => String(x.text).replace(/^.* fired: (.*?)\. Its reminder: .*$/s, '$1'));
  return { k, w, told };
}

/** A fix a minute from t0, one at each distance east of Cafe A. @param {any} k @param {number} t0 @param {number[]} metres */
const walk = async (k, t0, metres) => {
  for (const [i, d] of metres.entries()) await k.fix(t0 + i * MIN, off(A, d, 0));
};

test('an enter set 225 m from a 200 m circle (in its margin) is told at the first fix inside', async () => {
  const { k, told } = await setFrom({ type: 'enter', ...circle }, 225);
  await walk(k, at('10:00'), [235, 210]);
  assert.deepEqual(told(), [], 'nothing while still in the margin');
  await walk(k, at('10:02'), [190, 150, 100]);
  assert.deepEqual(told(), ['you entered Cafe A'], 'on main: never told (the first fix inside only set the side)');
});

test('the same enter set 300 m out (beyond the margin) is told at the first fix inside, as before', async () => {
  const { k, told } = await setFrom({ type: 'enter', ...circle }, 300);
  await walk(k, at('10:00'), [235, 210, 190, 150]);
  assert.deepEqual(told(), ['you entered Cafe A']);
});

test('an enter set at both ends of the margin, 201 m and 249 m out, is told on coming in', async () => {
  for (const from of [201, 249]) {
    const { k, told } = await setFrom({ type: 'enter', ...circle }, from);
    await walk(k, at('10:00'), [190]);
    assert.deepEqual(told(), ['you entered Cafe A'], `set ${from} m out`);
  }
});

test('an enter set inside the circle is not told while they stay inside', async () => {
  const { k, told } = await setFrom({ type: 'enter', ...circle }, 150);
  await walk(k, at('10:00'), [190, 150, 100]);
  assert.deepEqual(told(), []);
});

test('an enter set in the margin, the user standing still there with fixes wandering 205 to 245 m: nothing told', async () => {
  const { k, told } = await setFrom({ type: 'enter', ...circle }, 225, true);
  await walk(k, at('10:00'), [205, 245, 215, 240, 210, 230, 205, 245]);
  assert.deepEqual(told(), []);
});

test('an enter set with no fix of the last 10 minutes, the first fix then in the margin: told at the first fix inside', async () => {
  const { k, told } = await setFrom({ type: 'enter', ...circle }, 1000, false, '09:40');
  await walk(k, at('10:00'), [225, 190]);
  assert.deepEqual(told(), ['you entered Cafe A'], 'on main: never told (the margin left the side unknown, the first fix inside only set it)');
});

test('an enter set in the margin, the page reloaded before any new fix (its kept point in the margin): told on coming in', async () => {
  const { k, told } = await setFrom({ type: 'enter', ...circle }, 225);
  await k.reload();
  await walk(k, at('10:00'), [190, 150]);
  assert.deepEqual(told(), ['you entered Cafe A']);
});

test('an enter set before any fix, the page reloaded with no point kept, the first fix then in the margin: told on coming in', async () => {
  const k = await liveKit({ start: at('09:30') });
  await k.to(at('09:55'));
  const w = await k.live.setWatch(k.trip, { when: { type: 'enter', ...circle }, fallback: 'A reminder.' });
  await k.reload();
  await walk(k, at('10:00'), [225, 190]);
  const told = k.agent.wakes.filter((x) => x.text.includes(w.id)).map((x) => String(x.text).replace(/^.* fired: (.*?)\. Its reminder: .*$/s, '$1'));
  assert.deepEqual(told, ['you entered Cafe A'], 'on main: never told');
  assert.deepEqual(await k.events(['error']), [], 'a page start with no point kept is no error in the watch');
});

test('a repeat enter set from 300 m out, then fixes jittering across the edge (190, 215 m): told once', async () => {
  const { k, told } = await setFrom({ type: 'enter', ...circle }, 300, true);
  await walk(k, at('10:00'), [190, 215, 190, 215, 190, 215, 190]);
  assert.deepEqual(told(), ['you entered Cafe A'], 'the margin keeps the jitter from refiring it once a side is known');
});

test('a leave set in the margin is told only once they have been inside and go out beyond it', async () => {
  const { k, told } = await setFrom({ type: 'leave', ...circle }, 225);
  await walk(k, at('10:00'), [240, 190, 150]);
  assert.deepEqual(told(), [], 'coming in tells no leave');
  await walk(k, at('10:03'), [220, 260]);
  assert.deepEqual(told(), ['you left Cafe A, now 260 m away']);
});

test('a dwell set in the margin counts its minutes from the first fix inside', async () => {
  const { k, told } = await setFrom({ type: 'dwell', ...circle, minutes: 20 }, 225);
  for (let t = at('10:00'); t <= at('10:30'); t += MIN) await k.fix(t, A);
  await k.to(at('10:30'));
  assert.deepEqual(told(), ["you've been at Cafe A for 20 min"]);
});

// A repeat told after the last point annai kept: when the page starts again, the telling says which side they were on, not that point (startTold in
// triggers.js). 215 m out at 10:00 is kept; 190 m at 10:01 isn't (no speed, and under 100 m from it), so that point alone says they are still outside.
const restarted = async (/** @type {any} */ k) => {
  await k.to(at('10:06'));
  await k.reload();
};

test('a repeat enter told as they came in, the page reloaded with its kept point from before: not told again in that visit, told at the next', async () => {
  const { k, told } = await setFrom({ type: 'enter', ...circle }, 330, true);
  await walk(k, at('10:00'), [215, 190, 180, 150]);
  assert.deepEqual(told(), ['you entered Cafe A']);
  assert.ok(meters(A, (await k.events(['location'])).at(-1).data) > 200, 'the last point kept is outside the circle');
  await restarted(k);
  await walk(k, at('10:07'), [150, 140]);
  assert.deepEqual(told(), ['you entered Cafe A'], 'on main: told again at 10:07, still inside');
  await walk(k, at('10:30'), [600, 100]);
  assert.deepEqual(told(), ['you entered Cafe A', 'you entered Cafe A'], 'the next visit is told');
});

test('a repeat enter whose place was left before the reload is told on coming back', async () => {
  const { k, told } = await setFrom({ type: 'enter', ...circle }, 330, true);
  await walk(k, at('10:00'), [215, 190, 600]);
  await restarted(k);
  await walk(k, at('10:07'), [100]);
  assert.deepEqual(told(), ['you entered Cafe A', 'you entered Cafe A']);
});

// Due east keeps the latitude and due north the longitude: each pins one half of "told at this place".
for (const [way, x, y] of /** @type {[string, number, number][]} */ ([['east', 1, 0], ['north', 0, 1]])) {
  test(`a repeat enter told at one place, moved due ${way} to another, then the page reloaded: told at the other, their first fix already in it`, async () => {
    const { k, w, told } = await setFrom({ type: 'enter', ...circle }, 330, true);
    await walk(k, at('10:00'), [215, 190]);
    await k.ws.patch(k.trip, `/watches/${w.id}.json`, { when: { type: 'enter', ...off(A, 1000 * x, 1000 * y), name: 'Cafe B' } }, { author: 'shiori', append: true });
    await k.settle();
    await restarted(k);
    await k.fix(at('10:20'), off(A, 1050 * x, 1050 * y));
    assert.deepEqual(told(), ['you entered Cafe A', 'you entered Cafe B']);
  });
}

// No page start here: a circle made smaller is seen anew from where they are, not from the telling before it (startTold's m.past).
test('a repeat enter told, its circle then made smaller around the same place with the page open: told again on coming into the smaller one', async () => {
  const { k, w, told } = await setFrom({ type: 'enter', ...circle }, 330, true);
  await walk(k, at('10:00'), [215, 190]);
  await k.ws.patch(k.trip, `/watches/${w.id}.json`, { when: { radius: 160 } }, { author: 'shiori' });
  await k.settle();
  await walk(k, at('10:05'), [100]);
  assert.deepEqual(told(), ['you entered Cafe A', 'you entered Cafe A']);
});

test('a repeat leave told as they went out, the page reloaded with its kept point from inside: not told again until they have been back', async () => {
  const { k, told } = await setFrom({ type: 'leave', ...circle }, 0, true);
  await walk(k, at('10:00'), [195, 255, 260]);
  assert.deepEqual(told(), ['you left Cafe A, now 255 m away']);
  await restarted(k);
  await walk(k, at('10:07'), [260, 270]);
  assert.deepEqual(told(), ['you left Cafe A, now 255 m away'], 'on main: told again at 10:07');
  await walk(k, at('10:30'), [100, 600]);
  assert.deepEqual(told(), ['you left Cafe A, now 255 m away', 'you left Cafe A, now 600 m away']);
});

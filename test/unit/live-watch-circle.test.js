import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, at, off, NEPENTHE } from './live-kit.js';
import { ME } from '../../src/core/scopes.js';

// Her at-a-place watch rewritten under its id (her patch on its file, the user's editor, an Undo): its count is for its circle (its radius as read),
// so a circle moved counts its minutes again from where the user is then (what it told goes on, until a fix finds them beyond the margin of the
// circle it was told in); the words, a rename or the minutes keep it (Live.#memFor). Each look reads where annai knows they are (a fix of the last 10
// minutes, or a place they gave), so a watch annai didn't look at (in a conversation other than the trip in play, unless it is open and its trip
// isn't happening, broken, or with GPS off) finds its side when it is looked at again (crossing in triggers.js), and keeps what it remembered until
// then (Live.#look; a mend to another circle is a rewrite). A dwell keeps its count, and is told only at a look whose fix finds them inside (U303),
// saying how long it has counted ("for 30 min" when told 10 minutes late); a repeat told in a stay is told again only once annai has seen them
// beyond the margin of the circle it was told in (mem.told). An enter or a leave keeps its side, so one found on the other side when it is looked at
// again is told then (true, late); arrived keeps where it was set in its file, so a page start keeps it too (a fix of 100 m or better held when it
// is set; with none, the first good fix it sees; never the engine's stop), and where it was last told before it; a lock keeps the count.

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
/** A fix a minute at p, from t0 to t1 (of the accuracy given, else 8 m). @param {any} k @param {number} t0 @param {number} t1 @param {{ lat: number, lng: number }} p @param {Record<string, any>} [o] */
const fixes = async (k, t0, t1, p, o = {}) => {
  for (let t = t0; t <= t1; t += MIN) await k.fix(t, p, o);
};
const AWAY = off(A, 0, 1000);
/** A dwell's words, told N minutes into the stay (on 1e84940d3 and before, always its own minutes). @param {string} place @param {number} [n] */
const stayed = (place, n = 20) => `you've been at ${place} for ${n} min`;
/** A repeat dwell told once, at 10:20 in Cafe A. */
const ONCE = ["you've been at Cafe A for 20 min"];

test('a dwell edited to a café 600 m away, GPS silent to 10:50: nothing while they sit in the first; in the new one, counted from the first fix there (10:51): with a fix a minute there, told at 11:11; with GPS quiet after that fix, at the next fix there, 11:21, "for 30 min"', async () => {
  for (const quiet of [false, true]) {
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
    await edit({ when: { lat: B.lat, lng: B.lng, name: B.name } });
    await k.to(at('10:50'));
    assert.deepEqual(told(), [], 'never "at Cafe B" while 600 m from it: at the edit the fix of 10:10 finds them outside it (as on 5e69eca47)');
    if (quiet) {
      await k.fix(at('10:51'), B);
      await k.to(at('11:20'));
      assert.deepEqual(told(), [], 'its minutes ran out at 11:11 with no fix of the last 10 minutes to place them: it waits (U303; on 5e69eca47: told at 11:11 by the clock)');
      await k.fix(at('11:21'), B);
      assert.deepEqual(told(), [stayed('Cafe B', 30)], 'at the next fix that finds them in Cafe B, 30 min after the first');
      continue;
    }
    await fixes(k, at('10:51'), at('11:10'), B);
    await k.to(at('11:11') - 1000);
    assert.deepEqual(told(), []);
    await k.to(at('11:11'));
    assert.deepEqual(told(), ["you've been at Cafe B for 20 min"], '20 min after the first fix inside Cafe B, by the fix of 11:10');
  }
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

test("a dwell's words or name edited keeps its count; its minutes edited to 5 count from the same start, told at once 10 min in, \"for 10 min\" (a pin: as on 5e69eca47 but the minutes said, there \"for 5 min\")", async () => {
  const renamed = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  await renamed.edit({ fallback: 'Time for the cake.', when: { name: 'Café Alba' } });
  await renamed.k.to(at('10:20') - 1000);
  assert.deepEqual(renamed.told(), []);
  await renamed.k.to(at('10:20'));
  assert.deepEqual(renamed.told(), ["you've been at Café Alba for 20 min"], 'at 10:20, 20 min after the first fix inside: the count kept');
  assert.equal(renamed.k.agent.wakes.at(-1).fallbacks[0].text, 'Time for the cake.');

  const shorter = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  await shorter.edit({ when: { minutes: 5 } });
  assert.deepEqual(shorter.told(), [stayed('Cafe A', 10)], 'at 10:10, already 10 min inside: at once');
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

test("a dwell's radius shrunk from 200 to 50 m while they sit 100 m from its point, GPS silent to 10:40: not told from the 200 m count; counted from the first fix inside the 50 m circle (10:41): with a fix a minute there, told at 11:01; with GPS quiet after that fix, at the next fix inside, 11:11, \"for 30 min\"", async () => {
  for (const quiet of [false, true]) {
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, false, off(A, 100, 0));
    await edit({ when: { radius: 50 } });
    await k.to(at('10:40'));
    assert.deepEqual(told(), [], 'outside the 50 m circle');
    if (quiet) {
      await k.fix(at('10:41'), A);
      await k.to(at('11:10'));
      assert.deepEqual(told(), [], 'its minutes ran out at 11:01 with no fix of the last 10 minutes to place them: it waits (U303; on 5e69eca47: told at 11:01 by the clock)');
      await k.fix(at('11:11'), A);
      assert.deepEqual(told(), [stayed('Cafe A', 30)], 'at the next fix inside the 50 m circle, 30 min after the first');
      continue;
    }
    await fixes(k, at('10:41'), at('11:00'), A);
    await k.to(at('11:01') - 1000);
    assert.deepEqual(told(), []);
    await k.to(at('11:01'));
    assert.deepEqual(told(), ["you've been at Cafe A for 20 min"], '20 min after the first fix inside the 50 m circle');
  }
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

test('a repeat dwell told in Cafe A, edited to Cafe B while they sit on in A: told 20 min after they reach B, with fixes in A after the edit or with GPS silent', async () => {
  for (const way of [true, false]) {
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
    await fixes(k, at('10:11'), at('10:25'), A);
    await edit({ when: { lat: B.lat, lng: B.lng, name: B.name } });
    if (way) await fixes(k, at('10:26'), at('10:34'), A);
    await fixes(k, at('10:35'), at('10:54'), B);
    assert.deepEqual(told(), ONCE);
    await k.to(at('10:55'));
    assert.deepEqual(told(), [...ONCE, "you've been at Cafe B for 20 min"], `${way ? 'fixes in A after the edit' : 'GPS silent from the edit to B'}: the first fix in B finds them outside Cafe A, where it was told, so B is a new visit`);
  }
});

test('a repeat dwell told in Cafe A, edited to Cafe B after they walked there: a new stay counted from the edit (10:30), told at 10:50 with a fix a minute in B; with GPS quiet from the edit, at the next fix in B, 10:55, "for 25 min"', async () => {
  for (const quiet of [false, true]) {
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
    await fixes(k, at('10:11'), at('10:24'), A);
    await fixes(k, at('10:25'), at('10:30'), B);
    await edit({ when: { lat: B.lat, lng: B.lng, name: B.name } });
    if (!quiet) await fixes(k, at('10:31'), at('10:49'), B);
    await k.to(at('10:50') - 1000);
    assert.deepEqual(told(), ONCE);
    await k.to(at('10:50'));
    if (quiet) {
      assert.deepEqual(told(), ONCE, 'GPS quiet from the edit: no fix of the last 10 minutes at 10:50, so it waits (U303; on 5e69eca47: told at 10:50 by the clock)');
      await k.fix(at('10:55'), B);
    }
    assert.deepEqual(told(), [...ONCE, stayed('Cafe B', quiet ? 25 : 20)], `the stay in A ended before the edit: B is a new one (${quiet ? 'at the next fix in B, 25 min after the edit' : 'at 10:50, by the fix of 10:49'})`);
  }
});

test('a dwell broken while they sit in Cafe A, then mended while they are 1 km away: nothing at the mend; a fix at the mend that finds them away ends the stay (told 20 min after the first fix back); with none of the last 10 minutes, their return is one stay with the first (told at the first fix back inside, "for 30 min": chief\'s C569)', async () => {
  for (const [breaks, mends] of [[{ lat: null, lng: null }, { lat: A.lat, lng: A.lng }], [{ radius: 10 }, { radius: 200 }]]) {
    for (const last of ['10:25', '10:14']) { // the last fix 1 km away: at the mend, or 11 minutes before it (no fix of now to say they left)
      const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
      await edit({ when: breaks });
      await fixes(k, at('10:11'), at(last), AWAY); // not looked at: the watch is broken
      await k.to(at('10:25'));
      await edit({ when: mends });
      await k.to(at('10:29'));
      assert.deepEqual(told(), [], `${JSON.stringify(breaks)}, last fix ${last}: 1 km away, or no fix to place them (told with no fix, its count from 10:00 tells at the mend)`);
      if (last === '10:14') {
        await k.fix(at('10:30'), A);
        assert.deepEqual(told(), [stayed('Cafe A', 30)], `${JSON.stringify(breaks)}: neither the broken watch nor a fix at the mend saw them away, so it is one stay from 10:00, told at the first fix back inside (chief's C569; on 5e69eca47, which forgot at a break: at 10:50)`);
        continue;
      }
      await fixes(k, at('10:30'), at('10:49'), A);
      assert.deepEqual(told(), []);
      await k.to(at('10:50'));
      assert.deepEqual(told(), ["you've been at Cafe A for 20 min"], `${JSON.stringify(breaks)}: the fix of 10:25 at the mend found them away, so 20 min after the first fix back inside`);
    }
  }
});

test('GPS switched off in Cafe A, on again, first fix 1 km away: a dwell tells nothing from its count before the switch', async () => {
  const { k, told } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  await k.live.setLive(false);
  await k.to(at('10:30'));
  await k.live.setLive(true);
  assert.deepEqual(told(), [], 'no fix yet (counted from 10:00, it was told at once)');
  await k.fix(at('10:31'), AWAY);
  await k.to(at('11:00'));
  assert.deepEqual(told(), [], '1 km away');
});

test('GPS switched off and on while they sit on in Cafe A: the switch keeps the count, told on time when fixes place them then, else at the first fix back inside ("for 31 min"); a lock keeps the count, her patch meanwhile too ("for 30 min", late by 10)', async () => {
  const soon = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }); // fixes in A to 10:10
  await fixes(soon.k, at('10:11'), at('10:15'), A);
  await soon.k.live.setLive(false);
  await soon.k.to(at('10:16'));
  await soon.k.live.setLive(true);
  await fixes(soon.k, at('10:16:30'), at('10:19:30'), A);
  await soon.k.to(at('10:20') - 1000);
  assert.deepEqual(soon.told(), []);
  await soon.k.to(at('10:20'));
  assert.deepEqual(soon.told(), ["you've been at Cafe A for 20 min"], 'off at 10:15, on at 10:16: counted from 10:00, told at 10:20 by the fix of 10:19:30 (on 5e69eca47, C523: counted again from the first fix back, told at 10:36:30)');

  const gps = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  await gps.k.live.setLive(false);
  await gps.k.to(at('10:30'));
  await gps.k.live.setLive(true);
  assert.deepEqual(gps.told(), [], 'GPS on, no fix yet: nothing');
  await gps.k.fix(at('10:31'), A);
  assert.deepEqual(gps.told(), [stayed('Cafe A', 31)], 'off from 10:10 to 10:30: told at the first fix back inside, counted from 10:00 (on 5e69eca47: at 10:51)');

  const lock = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  lock.k.sensors.visible(false);
  await lock.k.settle();
  await lock.k.to(at('10:15'));
  await lock.edit({ fallback: 'Time for the cake.' }); // a look runs with the page hidden
  await lock.k.to(at('10:30'));
  lock.k.sensors.visible(true);
  await lock.k.settle();
  await lock.k.fix(at('10:30:05'), A);
  assert.deepEqual(lock.told(), [`${stayed('Cafe A', 30)} (late by 10 min: annai was off screen)`], 'GPS on, the page hidden: counted from 10:00');
  assert.equal(lock.k.agent.wakes.at(-1).fallbacks[0].text, 'Time for the cake.');
});

test('a repeat dwell told in Cafe A, GPS switched off and on while they sit on: not told again in the stay', async () => {
  for (const on of ['10:30', '10:40']) {
    const { k, told } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
    await fixes(k, at('10:11'), at('10:25'), A);
    await k.live.setLive(false);
    await k.to(at(on));
    await k.live.setLive(true);
    await fixes(k, at(on) + MIN, at('11:30'), A);
    assert.deepEqual(told(), ONCE, `on at ${on}: told at 10:20 only (on a0ec18b03: again 20 min after the first fix back)`);
  }
});

test('a repeat dwell told in Cafe A, broken and mended while they sit on: not told again in the stay', async () => {
  for (const [breaks, mends] of [[{ lat: null, lng: null }, { lat: A.lat, lng: A.lng }], [{ radius: 10 }, { radius: 200 }]]) {
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
    await fixes(k, at('10:11'), at('10:30'), A);
    await edit({ when: breaks });
    await fixes(k, at('10:31'), at('10:35'), A);
    await edit({ when: mends });
    await fixes(k, at('10:36'), at('11:30'), A);
    assert.deepEqual(told(), ONCE, `${JSON.stringify(breaks)}: told at 10:20 only (on a0ec18b03: again 20 min after the mend)`);
  }
});

test('a repeat dwell told in Cafe A, edited to a circle that holds them with no fix to place them by: not told again in the stay', async () => {
  /** @type {[string, (k: any) => Promise<void>][]} */
  const before = [
    ['GPS silent over 10 min', (k) => k.to(at('10:35'))],
    ['a fix too vague for the circle', (k) => k.fix(at('10:35'), A, { accuracy: 250 })],
    ['GPS off', async (k) => { await k.live.setLive(false); await k.to(at('10:35')); }],
  ];
  for (const [how, then] of before) {
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
    await fixes(k, at('10:11'), at('10:20'), A);
    await then(k);
    await edit({ when: { radius: 150 } });
    await k.live.setLive(true);
    await fixes(k, at('10:36'), at('11:30'), A);
    assert.deepEqual(told(), ONCE, `${how}: told at 10:20 only (on a0ec18b03: again 20 min after the first fix inside)`);
  }
});

test('the cost: a repeat dwell told in Cafe A, GPS off while they leave and come back unseen: not told for that return; told for a visit seen', async () => {
  const { k, told } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
  await fixes(k, at('10:11'), at('10:25'), A);
  await k.live.setLive(false);
  await k.to(at('11:30')); // out and back in with GPS off
  await k.live.setLive(true);
  await fixes(k, at('11:31'), at('12:00'), A);
  assert.deepEqual(told(), ONCE, 'annai never saw them outside: the stay told at 10:20 may go on (on a0ec18b03: told again at 11:51)');
  await k.fix(at('12:01'), AWAY);
  await fixes(k, at('12:10'), at('12:30'), A);
  assert.deepEqual(told(), [...ONCE, ...ONCE], 'a visit seen from outside: 20 min into it');
});

test('a repeat dwell told in Cafe A, seen to leave, then GPS off or broken while they come back: a new visit, told 20 min after the first fix back', async () => {
  for (const how of ['GPS off', 'broken']) {
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
    await fixes(k, at('10:11'), at('10:25'), A);
    await k.fix(at('10:30'), AWAY);
    await (how === 'GPS off' ? k.live.setLive(false) : edit({ when: { radius: 10 } }));
    await k.to(at('10:40'));
    await (how === 'GPS off' ? k.live.setLive(true) : edit({ when: { radius: 200 } }));
    await fixes(k, at('10:41'), at('11:00'), A);
    assert.deepEqual(told(), ONCE);
    await k.to(at('11:01'));
    assert.deepEqual(told(), [...ONCE, ...ONCE], `${how}: seen to leave at 10:30, so a new visit, told 20 min after the first fix back inside`);
  }
});

test('a leave: GPS switched off in Cafe A, on again, first fix 1 km away: "left" at that fix (true, late); the switch keeps its side, as it keeps the count of a dwell', async () => {
  const { k, told } = await sitting({ type: 'leave', ...circle(A) });
  await k.live.setLive(false);
  await k.to(at('10:30'));
  await k.live.setLive(true);
  await k.fix(at('10:31'), AWAY);
  assert.deepEqual(told(), ['you left Cafe A, now 1.0 km away'], 'they did leave: the GPS switch keeps a leave\'s side');
});

test('an enter: GPS switched off 1 km out, on again, first fix inside Cafe A: "entered" at that fix (true, late); the switch keeps its side, as it keeps the count of a dwell', async () => {
  const { k, told } = await sitting({ type: 'enter', ...circle(A) }, false, AWAY);
  await k.live.setLive(false);
  await k.to(at('10:30'));
  await k.live.setLive(true);
  await k.fix(at('10:31'), A);
  assert.deepEqual(told(), ['you entered Cafe A'], 'they did come in: the GPS switch keeps an enter\'s side');
});

test('a leave and an enter broken and mended: one found on the other side by the fix annai holds at the mend is told then, else at the first fix after (true, late)', async () => {
  for (const { type, seat, there, words } of [{ type: 'leave', seat: A, there: AWAY, words: 'you left Cafe A, now 1.0 km away' }, { type: 'enter', seat: AWAY, there: A, words: 'you entered Cafe A' }]) {
    for (const quiet of [false, true]) {
      const { k, told, edit } = await sitting({ type, ...circle(A) }, false, seat);
      await edit({ when: { lat: null, lng: null } });
      await fixes(k, at('10:11'), at('10:20'), there); // crossed while it was broken, unseen by it
      if (quiet) await k.to(at('10:31')); // GPS quiet: the fix of 10:20 no longer places them
      await edit({ when: { lat: A.lat, lng: A.lng } });
      assert.deepEqual(told(), quiet ? [] : [words], `${type}: ${quiet ? 'no fix of the last 10 minutes, nothing' : 'the fix of 10:20 is told'} at the mend (on main: nothing at the mend either way)`);
      await k.fix(at('10:32'), there);
      assert.deepEqual(told(), [words], `${type}: they did cross, told once (on a0ec18b03, which dropped a broken watch's count: nothing)`);
    }
  }
});

test("an arrived watch set in Cafe A, broken and mended: Cafe A is still where it was set, never \"somewhere new\"", async () => {
  /** Set while they sit in A from 09:40, broken at 10:00. */
  const setInA = async () => {
    const k = await liveKit({ start: at('09:40') });
    await fixes(k, at('09:40'), at('09:50'), A);
    const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
    const edit = (/** @type {Record<string, any>} */ changes) => k.ws.patch(k.trip, `/watches/${w.id}.json`, changes, { author: 'shiori', append: true }).then(() => k.settle());
    await fixes(k, at('09:51'), at('10:00'), A);
    await edit({ when: { minutes: 0 } });
    return { k, edit, told: () => k.agent.wakes.filter((x) => x.text.includes(w.id)).map((x) => String(x.text).replace(/^.* fired: (.*?)\. Its reminder: .*$/s, '$1')) };
  };
  const away = await setInA(); // mended at a fix 2 km away, back in A from 10:07
  await away.k.fix(at('10:06'), off(A, 0, 2000));
  await away.edit({ when: { minutes: null } });
  await fixes(away.k, at('10:07'), at('10:20'), A);
  assert.deepEqual(away.told(), [], 'on a0ec18b03: "stopped for 5 min somewhere new" in Cafe A');

  const silent = await setInA(); // GPS silent from 10:01, mended at 10:20 in A
  await silent.k.to(at('10:20'));
  await silent.edit({ when: { minutes: null } });
  await fixes(silent.k, at('10:21'), at('10:30'), A);
  assert.deepEqual(silent.told(), [], 'on a0ec18b03: "stopped for 40 min somewhere new" at the mend');
});

/** What fired for watch w, by its words. @param {any} k @param {{ id: string }} w */
const firedOf = (k, w) => k.agent.wakes.filter((/** @type {any} */ x) => x.text.includes(w.id)).map((/** @type {any} */ x) => String(x.text).replace(/^.* fired: (.*?)\. Its reminder: .*$/s, '$1'));
/** Where watch w fired, by the trip's log. @param {any} k @param {{ id: string }} w */
const placesOf = async (k, w) => (await k.events(['trigger.fired'])).filter((/** @type {any} */ e) => e.data.watch === w.id).map((/** @type {any} */ e) => e.data.place);

test('an arrived watch set where they have stopped all along, with a fix of now: never "somewhere new" there; told at their next stop 1 km on', async () => {
  const k = await liveKit({ start: at('09:30') });
  await fixes(k, at('09:40'), at('10:00'), A); // stopped in Cafe A from 09:40
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await k.to(at('10:40'));
  assert.deepEqual(firedOf(k, w), [], "a fix of now: where it was set isn't new (on main with no fix: \"you've stopped for 36 min somewhere new\" in Cafe A)");
  await fixes(k, at('10:41'), at('10:46'), AWAY);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"], 'a stop 1 km on is');
});

/** They sit in Cafe A to 10:00 and GPS goes quiet (the stop in A is kept); an arrived watch is set at 10:15, with no fix of the last 10 minutes. */
async function setInSilence() {
  const k = await liveKit({ start: at('09:30') });
  await fixes(k, at('09:40'), at('10:00'), A);
  await k.to(at('10:15'));
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await k.to(at('10:40'));
  assert.deepEqual(firedOf(k, w), [], 'no fix, nothing told');
  return { k, w };
}

test('an arrived watch set during a GPS silence of over 10 minutes (no fix of the last 10 minutes; the stop kept through it is no place to count from): the first good fix in Cafe A is where it was set, while they sit on (P9b); told at their next stop 1 km on', async () => {
  const { k, w } = await setInSilence();
  await fixes(k, at('10:41'), at('10:50'), A);
  assert.deepEqual(firedOf(k, w), [], 'the first good fix, in Cafe A, is where it was set');
  await fixes(k, at('11:00'), at('11:05'), AWAY);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"], 'a stop 1 km on is');
});

test('the cost (a known limitation, Q-EB): an arrived watch set during a GPS silence of over 10 minutes, moved 500 m or more before the next good fix: that fix is where it was set, so the stop there is not told (on 1846f2512: told, from the stop kept through the silence); told at the next stop 1 km on', async () => {
  const { k, w } = await setInSilence();
  await fixes(k, at('10:41'), at('10:47'), AWAY); // the first fix back is 1 km on
  assert.deepEqual(firedOf(k, w), [], 'the first good fix, 1 km on, is where it was set (P9)');
  await fixes(k, at('11:00'), at('11:05'), off(AWAY, 0, 1000));
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"], 'the next stop 1 km further is');
});

/**
 * An arrived watch set with no fix, in Cafe A: the first fix is where it was set, so the stop there is never new; one 1 km on is.
 * @param {'GPS just on' | 'a page start'} how
 */
async function setWithNothing(how) {
  const k = await liveKit({ start: at('09:30'), live: how !== 'GPS just on' });
  if (how === 'GPS just on') {
    await k.to(at('09:40'));
    await k.live.setLive(true);
  } else {
    await fixes(k, at('09:30'), at('09:35'), A); // in Cafe A as the page ended
    await k.reload();
    await k.to(at('09:40'));
  }
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await fixes(k, at('09:41'), at('09:55'), A);
  assert.deepEqual(firedOf(k, w), [], `${how}: Cafe A, where it was set, isn't new`);
  await fixes(k, at('10:00'), at('10:05'), AWAY);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"], `${how}: a stop 1 km on is`);
}

test('an arrived watch set with no fix (GPS just switched on), sitting on in Cafe A: the first fix is where it was set, never "somewhere new" there (on 603c63721: told at 09:46); told at their next stop 1 km on', () => setWithNothing('GPS just on'));

test('an arrived watch set with no fix (a page start before the first fix), sitting on in Cafe A: the first fix is where it was set, never "somewhere new" there (on 603c63721: told at 09:46); told at their next stop 1 km on', () => setWithNothing('a page start'));

test('an arrived watch with nothing to measure from takes only a good first fix (100 m or better) as where it was set: GPS just on, the first fix 1500 m wide and 800 m off, then good ones in Cafe A: never "somewhere new" there (on a540ead1f: told at 09:47); told at their next stop 1 km on', async () => {
  const k = await liveKit({ start: at('09:30'), live: false });
  await k.to(at('09:40'));
  await k.live.setLive(true);
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await k.fix(at('09:41'), off(A, 800, 0), { accuracy: 1500 });
  await fixes(k, at('09:42'), at('09:55'), A);
  assert.deepEqual(firedOf(k, w), [], 'the coarse reading is no place to count from; the first good fix, in Cafe A, is');
  await fixes(k, at('10:00'), at('10:05'), AWAY);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"], 'a stop 1 km on is');
});

test('an arrived watch of the main conversation with nothing to measure from, not looked at while they sit in Cafe A, its conversation opened at a coarse reading 800 m off: that is no place to count from; the first good fix, in Cafe A, is, so never "somewhere new" there (on a540ead1f: told at 10:17); told at their next stop 1 km on', async () => {
  const D = '2026-12-05'; // the trip is over: nothing is in play
  const k = await liveKit({ start: at('09:30', D) });
  k.agent.opened(null);
  await k.settle();
  await fixes(k, at('09:40', D), at('09:45', D), A);
  const w = await k.live.setWatch(ME, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await k.reload(); // its memory is made at the start, with no point to measure from
  await k.to(at('10:00', D));
  k.agent.opened(k.trip); // a trip conversation opened: the main one isn't looked at
  await k.settle();
  await fixes(k, at('10:01', D), at('10:10', D), A);
  await k.fix(at('10:11', D), off(A, 800, 0), { accuracy: 1500 }); // the first thing the main conversation sees when it opens
  k.agent.opened(null);
  await k.settle();
  assert.deepEqual(firedOf(k, w), [], 'a coarse reading is no place to count from');
  await fixes(k, at('10:12', D), at('10:20', D), A);
  assert.deepEqual(firedOf(k, w), [], 'the first good fix, in Cafe A, is');
  await fixes(k, at('10:25', D), at('10:30', D), AWAY);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"], 'a stop 1 km on is');
});

test('an arrived watch set while annai holds a coarse reading (GPS just on in Cafe A, the first reading 1500 m wide and 800 m off, the watch set 15 s later): that is no place to count from; the first good fix, in Cafe A, is, so never "somewhere new" there (on c84e02998: told at 09:46); told at their next stop 1 km on', async () => {
  const k = await liveKit({ start: at('09:30'), live: false });
  await k.to(at('09:40'));
  await k.live.setLive(true);
  await k.fix(at('09:40:05'), off(A, 800, 0), { accuracy: 1500 });
  await k.to(at('09:40:20'));
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await fixes(k, at('09:41'), at('09:55'), A);
  assert.deepEqual(firedOf(k, w), [], 'the coarse reading is no place to count from; the first good fix, in Cafe A, is');
  await fixes(k, at('10:00'), at('10:05'), AWAY);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"], 'a stop 1 km on is');
});

test('an arrived watch of the main conversation, a trip in play and open at the page start (so the main one is not looked at then), its conversation opened while annai holds a coarse reading (1500 m wide, 800 m off) after they sat in Cafe A: its memory is made there, and that reading is no place to count from; never "somewhere new" in Cafe A (on c84e02998: told at once, "for 12 min"); told at their next stop 1 km on', async () => {
  const k = await liveKit({ start: at('09:30') });
  k.agent.opened(null);
  await k.settle();
  const w = await k.live.setWatch(ME, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  k.agent.opened(k.trip);
  await k.settle();
  await k.reload(); // the trip is open: the main conversation's watch is not looked at
  await fixes(k, at('10:00'), at('10:10'), A);
  await k.fix(at('10:11'), off(A, 800, 0), { accuracy: 1500 }); // what annai holds when the main conversation opens
  await k.to(at('10:11:30'));
  k.agent.opened(null);
  await k.settle();
  await k.to(at('10:11:40'));
  assert.deepEqual(firedOf(k, w), [], 'no place to count from, so not "somewhere new" at once');
  await fixes(k, at('10:12'), at('10:20'), A);
  assert.deepEqual(firedOf(k, w), [], 'the first good fix, in Cafe A, is');
  await fixes(k, at('10:25'), at('10:30'), AWAY);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"], 'a stop 1 km on is');
});

test('an arrived watch in the main conversation (no trip in play, so no point kept), set in Cafe A, the page reloaded while they sit on there: the first fix after the start is where they are, never "somewhere new" there (on 603c63721: told at 10:06); told at their next stop 1 km on', async () => {
  const D = '2026-12-05'; // the trip is over: nothing is in play
  const k = await liveKit({ start: at('09:30', D) });
  k.agent.opened(null);
  await k.settle();
  await fixes(k, at('09:40', D), at('09:45', D), A);
  const w = await k.live.setWatch(ME, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await fixes(k, at('09:46', D), at('09:55', D), A);
  assert.deepEqual(firedOf(k, w), [], 'where it was set');
  await k.reload();
  await k.to(at('10:00', D));
  await fixes(k, at('10:01', D), at('10:15', D), A);
  assert.deepEqual(firedOf(k, w), [], 'Cafe A after the start');
  assert.deepEqual(await k.events(['location'], ME), [], 'no point kept to measure from');
  await fixes(k, at('10:20', D), at('10:25', D), AWAY);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"], 'a stop 1 km on is');
});

/** After a good first fix at p and the stops told on the way, the next stop 1 km further is told: an arrived watch is still working. @param {any} k @param {any} w @param {number} t @param {{ lat: number, lng: number }} p */
async function toldAtNextStop(k, w, t, p) {
  await fixes(k, t, t + 6 * MIN, off(p, 0, 1000));
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"], 'a stop 1 km on is');
}

test("an arrived watch set right after a lone reading 1500 m wide and 800 m off (GPS just on in Cafe A), the page reloaded: the point kept is that reading, no place to count from at a page start either; the first good fix, in Cafe A, is, so never \"somewhere new\" there (P3d; on 1846f2512: told); told at their next stop 1 km on", async () => {
  const k = await liveKit({ start: at('09:30'), live: false });
  await k.live.setLive(true);
  await k.fix(at('09:30:05'), off(A, 800, 0), { accuracy: 1500 });
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await k.to(at('09:31'));
  await k.reload();
  await fixes(k, at('09:32'), at('09:45'), A);
  assert.deepEqual(firedOf(k, w), [], 'the first good fix after the start is where it was set');
  await toldAtNextStop(k, w, at('10:00'), A);
});

test('an arrived watch set when the only stop annai has was made by a vague reading (GPS just on in Cafe A, one reading 1500 m wide and 800 m off, then quiet; set 11 minutes later): that stop is no place to count from; the first good fix, in Cafe A, is, so never "somewhere new" there (P5a; on 1846f2512: told at 09:57); told at their next stop 1 km on', async () => {
  const k = await liveKit({ start: at('09:30'), live: false });
  await k.to(at('09:40'));
  await k.live.setLive(true);
  await k.fix(at('09:40:05'), off(A, 800, 0), { accuracy: 1500 });
  await k.to(at('09:51'));
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await fixes(k, at('09:52'), at('10:05'), A);
  assert.deepEqual(firedOf(k, w), [], 'the first good fix, in Cafe A, is where it was set');
  await toldAtNextStop(k, w, at('10:20'), A);
});

test('an arrived watch set when a vague reading has moved the stop (good fixes in Cafe A, one reading 1500 m wide and 2 km east, then quiet for over 10 minutes; set in A): the stop made by that reading is no place to count from; the first good fix, in Cafe A, is, so never "somewhere new" there (P5b; on 1846f2512: told); told at their next stop 1 km on', async () => {
  const k = await liveKit({ start: at('09:00') });
  await fixes(k, at('09:00'), at('09:15'), A);
  await k.fix(at('09:20'), off(A, 2000, 0), { accuracy: 1500 });
  await k.to(at('09:32'));
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await fixes(k, at('09:33'), at('09:45'), A);
  assert.deepEqual(firedOf(k, w), [], 'the first good fix, in Cafe A, is where it was set');
  await toldAtNextStop(k, w, at('10:00'), A);
});

test("an arrived watch set before the first fix back after a lock (they sat in Cafe A, locked the phone at 09:40, drove 5 km, unlocked at 10:30): the stop from before the lock is no place to count from; the first good fix, 5 km on, is where it was set, so the stop there is not told (P6b; on 1846f2512: told, \"somewhere new\" where it was set); told at their next stop 1 km on", async () => {
  const k = await liveKit({ start: at('09:30') });
  await fixes(k, at('09:30'), at('09:40'), A);
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('10:30'));
  k.sensors.visible(true);
  await k.settle();
  await k.to(at('10:30:05'));
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  const FAR = off(A, 0, 5000);
  await fixes(k, at('10:30:10'), at('10:40:10'), FAR);
  assert.deepEqual(firedOf(k, w), [], 'the first good fix, 5 km on, is where it was set');
  await toldAtNextStop(k, w, at('10:50'), FAR);
});

test('a pin: an arrived watch set with a fix measures from it through GPS switched off and on, so the first fix back, 1 km on, is no new reference: the stop there is "somewhere new" (as on 603c63721)', async () => {
  const k = await liveKit({ start: at('09:30') });
  await fixes(k, at('09:30'), at('09:40'), A);
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await k.live.setLive(false);
  await k.to(at('10:00'));
  await k.live.setLive(true);
  await fixes(k, at('10:01'), at('10:06'), AWAY);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"]);
});

test('a page start on a trip: an arrived watch whose place where it was set is kept (set with a good fix held) measures from it, GPS on or off at the start, so the stop 1 km on is told; one with none (set in a GPS silence of over 10 minutes, the page reloaded before the next fix) keeps the rule before (C570): with GPS on at the start, from the point kept in Cafe A (told); with GPS off it makes no memory then (it is not looked at), so from the first good fix after GPS is switched on, 1 km on (not told)', async () => {
  /** @param {boolean} gpsOff @param {boolean} [silent] set at 09:55, 15 minutes after the last fix */
  const kit = async (gpsOff, silent = false) => {
    const k = await liveKit({ start: at('09:30') });
    await fixes(k, at('09:30'), at('09:40'), A);
    if (silent) await k.to(at('09:55'));
    const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
    if (gpsOff) await k.live.setLive(false);
    await k.reload();
    await k.to(at('10:00'));
    if (gpsOff) await k.live.setLive(true);
    await fixes(k, at('10:01'), at('10:10'), AWAY);
    return firedOf(k, w);
  };
  const told = ["you've stopped for 5 min somewhere new"];
  assert.deepEqual(await kit(false), told, 'from where it was set, Cafe A');
  assert.deepEqual(await kit(true), told, 'from where it was set, Cafe A (on e28ff72f5: from the first good fix, 1 km on, so not told)');
  assert.deepEqual(await kit(false, true), told, 'none kept: from the point kept in Cafe A');
  assert.deepEqual(await kit(true, true), [], 'none kept, GPS off at the start: from the first good fix, 1 km on');
});

test('a 30-minute one-time arrived watch: 5 minutes at a stop, the phone locked, a 1 km walk to B, unlocked at a reading 1500 m wide: that reading places them nowhere within 500 m of the stop from before the lock, so nothing then (on e28ff72f5: "stopped for 61 min" for that stop, and spent, so B was never told); told 30 minutes after the first good fix at B', async () => {
  const k = await liveKit({ start: at('08:40') });
  const H = off(A, 0, -2000);
  await fixes(k, at('08:45'), at('08:50'), H);
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived', minutes: 30 }, fallback: 'A reminder.' });
  await k.drive(H, A, at('08:55'), at('08:59'), 30);
  await fixes(k, at('09:00'), at('09:05'), A);
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('10:00'));
  k.sensors.visible(true);
  await k.settle();
  await k.fix(at('10:00:05'), AWAY, { accuracy: 1500 });
  await k.to(at('10:00:40'));
  assert.deepEqual(firedOf(k, w), []);
  await fixes(k, at('10:01'), at('10:30'), AWAY);
  assert.deepEqual(firedOf(k, w), []);
  await k.fix(at('10:31'), AWAY);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 30 min somewhere new"]);
  assert.deepEqual(await placesOf(k, w), [{ lat: AWAY.lat, lng: AWAY.lng }], 'at B');
});

test('a repeat arrived watch: readings 1500 m wide and 800 m off where they stop, then good fixes there: told once, at the good fixes (on e28ff72f5: twice, at the stop the vague readings kept and again there); a stop they sit at, seen through readings off it, counts their width too: 150 m wide 40 m off and 300 m wide 150 m off are told on time, 600 m wide 60 m off waits for a good fix (16 min)', async () => {
  const k = await liveKit({ start: at('09:30') });
  await fixes(k, at('09:30'), at('09:35'), A);
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, repeat: true, fallback: 'A reminder.' });
  const T = off(A, 0, 3000);
  await k.drive(A, off(A, 0, 2000), at('09:36'), at('09:40'), 30); // the last good fix 1 km short of where they stop
  await fixes(k, at('09:41'), at('09:47'), off(T, 800, 0), { accuracy: 1500 });
  assert.deepEqual(firedOf(k, w), [], 'no reading places them within 500 m of the stop');
  await fixes(k, at('09:48'), at('09:56'), T);
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"]);
  assert.deepEqual(await placesOf(k, w), [{ lat: T.lat, lng: T.lng }]);
  for (const [accuracy, east, n] of [[150, 40, 5], [300, 150, 5], [600, 60, 16]]) {
    const v = await liveKit({ start: at('11:40') });
    await fixes(v, at('11:45'), at('11:50'), off(A, 0, -2000));
    const x = await v.live.setWatch(v.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
    await v.drive(off(A, 0, -2000), A, at('11:55'), at('11:59'), 30);
    await fixes(v, at('12:00'), at('12:01'), A);
    await fixes(v, at('12:02'), at('12:12'), off(A, east, 0), { accuracy });
    await v.fix(at('12:15'), A);
    assert.deepEqual(firedOf(v, x), [`you've stopped for ${n} min somewhere new`], `${accuracy} m wide, ${east} m off`);
  }
});

test('a page start keeps where an arrived watch was set: set in Cafe A, a page start 1 km on, back in Cafe A: never "somewhere new" there (on e28ff72f5: told, from the point kept 1 km on); told at the next stop 1 km on', async () => {
  const k = await liveKit({ start: at('09:30') });
  await fixes(k, at('09:30'), at('09:35'), A);
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await k.drive(A, AWAY, at('09:36'), at('09:38'), 30);
  await fixes(k, at('09:39'), at('09:40'), AWAY);
  await k.reload();
  await k.fix(at('09:41'), AWAY);
  await k.drive(AWAY, A, at('09:42'), at('09:44'), 30);
  await fixes(k, at('09:45'), at('09:56'), A);
  assert.deepEqual(firedOf(k, w), []);
  await toldAtNextStop(k, w, at('10:00'), A);
});

/** An arrived watch set in Cafe A on good fixes, then a drive on readings 600 m wide to 3 km (the last point kept is one), the phone locked and the page gone; started again at 10:30 5 km on. @returns {Promise<{ k: any, w: any }>} */
async function pageStartAfterVagueDrive() {
  const k = await liveKit({ start: at('09:30') });
  await fixes(k, at('09:30'), at('09:35'), A);
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  for (let i = 1; i <= 6; i++) await k.fix(at('09:36') + i * 30_000, off(A, 0, 500 * i), { accuracy: 600, speed: 16 });
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('10:30'));
  await k.restart();
  return { k, w };
}

test('an arrived watch set in Cafe A, the last point kept a reading 600 m wide on a drive, the page gone and started again 5 km on, back in Cafe A: never "somewhere new" there, as its file keeps where it was set (on e28ff72f5: told in Cafe A, from the first good fix after the start, 5 km on)', async () => {
  const { k, w } = await pageStartAfterVagueDrive();
  await fixes(k, at('10:30:05'), at('10:32:05'), off(A, 0, 5000));
  await k.drive(off(A, 0, 5000), A, at('10:33'), at('10:38'), 30);
  await fixes(k, at('10:39'), at('10:50'), A);
  assert.deepEqual(firedOf(k, w), []);
});

test('the same drive, the page started again at the stop 5 km on, and they sit there: told there, from where it was set (on e28ff72f5: not told, the first good fix after the start was taken as where it was set)', async () => {
  const { k, w } = await pageStartAfterVagueDrive();
  await fixes(k, at('10:30:05'), at('10:40:05'), off(A, 0, 5000));
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"]);
});

test('an arrived watch set with no fix (GPS just on) keeps the first good fix, in Cafe A, as where it was set in its file: a page start 1 km on, back in Cafe A, never "somewhere new" there (on e28ff72f5: told); told at the next stop 1 km on', async () => {
  const k = await liveKit({ start: at('09:30'), live: false });
  await k.to(at('09:40'));
  await k.live.setLive(true);
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  await fixes(k, at('09:41'), at('09:45'), A);
  await k.settle();
  assert.deepEqual((await k.ws.readJSON(k.trip, `/watches/${w.id}.json`)).setAt, { lat: A.lat, lng: A.lng });
  await k.drive(A, AWAY, at('09:46'), at('09:48'), 30);
  await fixes(k, at('09:49'), at('09:50'), AWAY);
  await k.reload();
  await k.fix(at('09:51'), AWAY);
  await k.drive(AWAY, A, at('09:52'), at('09:54'), 30);
  await fixes(k, at('09:55'), at('10:06'), A);
  assert.deepEqual(firedOf(k, w), []);
  await toldAtNextStop(k, w, at('10:10'), A);
});

test("an arrived watch's file rewritten with where it was set 1 km east of what annai remembers (the same latitude, so only the longitude says) is put back at the next look: the stored place is compared on both coordinates", async () => {
  const k = await liveKit({ start: at('09:30') });
  await fixes(k, at('09:30'), at('09:35'), A);
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  const East = off(A, 1000, 0);
  await k.ws.patch(k.trip, `/watches/${w.id}.json`, { setAt: { lat: A.lat, lng: East.lng } }, { author: 'shiori' });
  await k.settle();
  await k.fix(at('09:36'), A);
  await k.settle();
  assert.deepEqual((await k.ws.readJSON(k.trip, `/watches/${w.id}.json`)).setAt, { lat: A.lat, lng: A.lng });
});

test('in the main conversation with no trip in play, an arrived watch set in Cafe A, the page gone and started again at a stop 5 km on: told there, from where it was set (on e28ff72f5: not told, from the first good fix after the start)', async () => {
  const D = '2026-12-05'; // the trip is over: nothing is in play
  const k = await liveKit({ start: at('09:30', D) });
  k.agent.opened(null);
  await k.settle();
  await fixes(k, at('09:40', D), at('09:45', D), A);
  const w = await k.live.setWatch(ME, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  k.sensors.visible(false);
  await k.settle();
  await k.to(at('10:30', D));
  await k.restart();
  await fixes(k, at('10:30:05', D), at('10:40:05', D), off(A, 0, 5000));
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"]);
});

test('an arrived watch of the main conversation set in Cafe A, a trip opened right after (so it is not looked at again before the page start), its conversation opened after the start at a lone good reading 800 m off, then they sit in Cafe A: never "somewhere new" there, as its file keeps where it was set from the set itself (on e28ff72f5: told, from that reading)', async () => {
  const k = await liveKit({ start: at('09:30') });
  k.agent.opened(null);
  await k.settle();
  await fixes(k, at('09:30'), at('09:35'), A);
  const w = await k.live.setWatch(ME, { when: { type: 'arrived' }, fallback: 'A reminder.' });
  k.agent.opened(k.trip);
  await k.settle();
  await k.reload();
  await fixes(k, at('09:40'), at('09:44'), A);
  await k.fix(at('09:45'), off(A, 800, 0));
  k.agent.opened(null);
  await k.settle();
  await fixes(k, at('09:46'), at('09:56'), A);
  assert.deepEqual(firedOf(k, w), []);
  await toldAtNextStop(k, w, at('10:00'), A);
});

test('a repeat arrived watch told at B, the page started again at a point they pass through, back at B: not told again, as it measures from where it was last told (on e28ff72f5: told again, from the point kept there); told at the next stop 1 km on', async () => {
  const k = await liveKit({ start: at('09:30') });
  await fixes(k, at('09:30'), at('09:35'), A);
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, repeat: true, fallback: 'A reminder.' });
  await fixes(k, at('09:50'), at('09:56'), AWAY);
  const once = ["you've stopped for 5 min somewhere new"];
  assert.deepEqual(firedOf(k, w), once, 'told at B');
  const PASS = off(AWAY, 0, 1000); // where the page starts again
  await k.drive(AWAY, PASS, at('10:00'), at('10:02'), 30);
  await k.reload();
  await k.drive(PASS, AWAY, at('10:03'), at('10:05'), 30);
  await fixes(k, at('10:06'), at('10:15'), AWAY);
  assert.deepEqual(firedOf(k, w), once, 'back at B');
  await fixes(k, at('10:30'), at('10:36'), off(AWAY, 1000, 0));
  assert.deepEqual(firedOf(k, w), [...once, ...once], 'a stop 1 km on');
});

test('the cost (the same choice as C595): an arrived watch set with no fix whose first fix is already at a new stop (GPS on only once there) is not told there; told at the next stop 1 km on', async () => {
  const k = await liveKit({ start: at('09:30'), live: false });
  const w = await k.live.setWatch(k.trip, { when: { type: 'arrived' }, fallback: 'A reminder.' }); // set in Cafe A, GPS off
  await k.to(at('10:00'));
  await k.live.setLive(true); // 1 km on by now
  await fixes(k, at('10:01'), at('10:15'), AWAY);
  assert.deepEqual(firedOf(k, w), [], 'the first fix it sees is where it was set (on 603c63721: told at 10:06)');
  await fixes(k, at('10:20'), at('10:25'), off(AWAY, 0, 1000));
  assert.deepEqual(firedOf(k, w), ["you've stopped for 5 min somewhere new"]);
});

/**
 * A watch set in a quick chat while it is open (a 20-minute dwell at Cafe A if none is given), at 09:55 a kilometre north of Cafe A; they sit
 * in A (or at the point given) from 10:00, a fix a minute to 10:10; then the trip's conversation is opened, and the chat's watch isn't looked
 * at until the chat is opened again (`back`).
 * @param {Record<string, any>} [when] @param {{ lat: number, lng: number }} [seat]
 */
async function inChat(when = { type: 'dwell', ...circle(A), minutes: 20 }, seat = A) {
  const k = await liveKit({ start: at('09:50') });
  const chat = await k.chat('Quick chat');
  k.agent.opened(chat);
  await k.settle();
  await k.fix(at('09:50'), AWAY);
  await k.to(at('09:55'));
  const w = await k.live.setWatch(chat, { when, fallback: 'A reminder.' });
  await fixes(k, at('10:00'), at('10:10'), seat);
  k.agent.opened(k.trip);
  await k.settle();
  /** The chat opened again at t. @param {number} t */
  const back = async (t) => {
    await k.to(t);
    k.agent.opened(chat);
    await k.settle();
  };
  return { k, w, back };
}

test("a dwell in a quick chat, they walk 1 km away while the trip's conversation is open: nothing when the chat is opened again, by the fix annai holds; 20 min into the next visit", async () => {
  const { k, w, back } = await inChat();
  await fixes(k, at('10:11'), at('10:39'), AWAY);
  await back(at('10:40'));
  assert.deepEqual(firedOf(k, w), [], 'annai\'s fix of 10:39 shows them 1 km away (on main: "you\'ve been at Cafe A for 20 min" at once, from its count of 10:00)');
  await fixes(k, at('10:50'), at('11:09'), A);
  assert.deepEqual(firedOf(k, w), []);
  await k.fix(at('11:10'), A);
  assert.deepEqual(firedOf(k, w), ["you've been at Cafe A for 20 min"], '20 min after the first fix inside');
});

test("a dwell in a quick chat, they sit on in Cafe A while the trip's conversation is open: told when the chat is opened again while a fix of the last 10 minutes finds them inside (\"for 40 min\" at 10:40), or at 10:20 if that is sooner; opened again with none, at the next fix inside (\"for 32 min\")", async () => {
  const fixed = await inChat(); // sat on, a fix a minute
  await fixes(fixed.k, at('10:11'), at('10:39'), A);
  await fixed.back(at('10:40'));
  assert.deepEqual(firedOf(fixed.k, fixed.w), [stayed('Cafe A', 40)], 'at 10:40, counted from 10:00');
  for (const [open, told] of [['10:15', '10:20'], ['10:30', '10:32']]) { // sat on quietly: no fix after 10:10 (opened at 10:30: the next fix at 10:32)
    const quiet = await inChat();
    await quiet.k.to(at(open));
    assert.deepEqual(firedOf(quiet.k, quiet.w), [], 'not looked at while the trip\'s conversation is open');
    await quiet.back(at(open));
    await quiet.k.to(at(told) - 1000);
    assert.deepEqual(firedOf(quiet.k, quiet.w), [], open === '10:30' ? 'opened again at 10:30, the fix of 10:10 too old to place them: nothing (U303; on 5e69eca47: told at 10:30)' : undefined);
    await (open === '10:30' ? quiet.k.fix(at(told), A) : quiet.k.to(at(told)));
    assert.deepEqual(firedOf(quiet.k, quiet.w), [stayed('Cafe A', open === '10:30' ? 32 : 20)], `opened again at ${open}: told at ${told}${open === '10:30' ? ', the next fix inside' : ', by the fix of 10:10'}`);
  }
});

test("an enter or a leave in a quick chat, crossed while the trip's conversation is open: told when the chat is opened again within 10 minutes of the fix that found it; opened later, nothing then, and told at the next fix", async () => {
  for (const { type, seat, there, words } of [{ type: 'enter', seat: AWAY, there: A, words: 'you entered Cafe A' }, { type: 'leave', seat: A, there: AWAY, words: 'you left Cafe A, now 1.0 km away' }]) {
    for (const { open, held } of [{ open: '10:20', held: true }, { open: '10:26', held: false }]) {
      const { k, w, back } = await inChat({ type, ...circle(A) }, seat);
      await k.fix(at('10:15'), there); // crossed while the chat isn't open: its watch isn't looked at
      await back(at(open));
      assert.deepEqual(firedOf(k, w), held ? [words] : [], `${type}, opened again at ${open}: ${held ? 'told by the fix of 10:15, which annai holds (on main: nothing until a new fix)' : 'the fix of 10:15 no longer says where they are: nothing (a pin: as on main)'}`);
      await k.fix(at('10:30'), there);
      assert.deepEqual(firedOf(k, w), [words], `${type}, opened again at ${open}: told once`);
    }
  }
});

test("a dwell in a quick chat, they leave while the trip's conversation is open (a fix 1 km away at 10:15): opened again at 10:40 with no fix of the last 10 minutes, nothing (on 5e69eca47: told, 1 km away), and back in Cafe A at 11:20 it is one stay with the first visit, told at that fix \"for 80 min\" (chief's C569); opened again at 10:24, the fix of 10:15 ends the stay (as on 5e69eca47), and 11:20 starts a new one", async () => {
  for (const open of ['10:40', '10:24']) {
    const { k, w, back } = await inChat();
    await k.fix(at('10:15'), AWAY); // the chat isn't open: its watch isn't looked at
    await back(at(open));
    await k.to(at('11:00'));
    assert.deepEqual(firedOf(k, w), [], `opened again at ${open}`);
    await k.fix(at('11:20'), A);
    assert.deepEqual(firedOf(k, w), open === '10:40' ? [stayed('Cafe A', 80)] : [], open === '10:40' ? 'annai never saw them away: counted from the first visit, 10:00' : 'seen away at 10:24: counted from 11:20');
  }
});

test('a dwell broken on screen, mended while the phone is locked, back on screen with the first fix inside: a stay it saw begin goes on through the break and the lock (told at that fix, late, "for 40 min"); one it saw them outside of counts from that fix, not from the fix before the lock, which a catch-up\'s first look sees (crossing\'s m.past)', async () => {
  for (const inside of [true, false]) {
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, false, inside ? A : AWAY); // fixes to 10:10
    await edit({ when: { lat: null, lng: null } }); // broken at 10:10, on screen: it keeps what it remembered
    await k.fix(at('10:11'), A); // in Cafe A (so far all along, or just come in): unseen by the broken watch
    k.sensors.visible(false); // the phone locked: a catch-up's first look sees the fix of 10:11
    await k.settle();
    await k.to(at('10:30'));
    await edit({ when: { lat: A.lat, lng: A.lng } }); // mended while hidden: the fix of 10:11 no longer says where they are
    await k.to(at('10:40'));
    k.sensors.visible(true);
    await k.settle();
    await k.fix(at('10:40'), A);
    if (inside) {
      assert.deepEqual(told(), [`${stayed('Cafe A', 40)} (late by 20 min: annai was off screen)`], 'seen inside from 10:00 and never outside: one stay, told at the first fix back inside (on 5e69eca47, which forgot at a break: at 11:00)');
      continue;
    }
    assert.deepEqual(told(), [], 'seen outside before the break: not counted from the fix of 10:11 (with crossing\'s m.past dropped: told at once, "late by 9 min: annai was off screen")');
    await fixes(k, at('10:41'), at('10:59'), A);
    await k.to(at('11:00') - 1000);
    assert.deepEqual(told(), []);
    await k.to(at('11:00'));
    assert.deepEqual(told(), ["you've been at Cafe A for 20 min"], '20 min after the first fix back inside');
  }
});

test('a mend that moves the circle counts as a rewrite does, from where they are at the mend (a pin, as the code does): an enter that crossed while broken is not told, as one set there then; a dwell counts from the mend. Mended to the same circle: the enter is told at the mend, the dwell keeps its count', async () => {
  const N = off(A, 0, 33); // the point moved 33 m north: another circle, which holds Cafe A too
  for (const [mend, moved] of /** @type {[Record<string, any>, boolean][]} */ ([[{ lat: A.lat, lng: A.lng }, false], [{ lat: N.lat, lng: N.lng }, true]])) {
    const how = moved ? 'mended 33 m north' : 'mended to the same circle';
    const enter = await sitting({ type: 'enter', ...circle(A) }, false, AWAY);
    await enter.edit({ when: { lat: null, lng: null } });
    await fixes(enter.k, at('10:11'), at('10:15'), A); // they come in while it is broken, unseen by it
    await enter.edit({ when: mend });
    assert.deepEqual(enter.told(), moved ? [] : ['you entered Cafe A'], `enter, ${how}: ${moved ? 'inside at the mend, so nothing' : 'told at the mend, by the fix of 10:15'}`);
    await enter.k.fix(at('10:16'), A);
    assert.deepEqual(enter.told(), moved ? [] : ['you entered Cafe A'], `enter, ${how}: nothing more at the next fix inside`);

    const dwell = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }); // fixes in A to 10:10, GPS quiet after
    await dwell.k.to(at('10:12'));
    await dwell.edit({ when: { lat: null, lng: null } });
    await dwell.k.to(at('10:14'));
    await dwell.edit({ when: mend });
    if (moved) await dwell.k.fix(at('10:30'), A); // a fix to place them at 10:34
    const due = at(moved ? '10:34' : '10:20');
    await dwell.k.to(due - 1000);
    assert.deepEqual(dwell.told(), []);
    await dwell.k.to(due);
    assert.deepEqual(dwell.told(), ["you've been at Cafe A for 20 min"], `dwell, ${how}: ${moved ? '20 min after the mend at 10:14, by the fix of 10:30' : 'the break keeps the count from 10:00: told at 10:20, by the fix of 10:10 (on 5e69eca47, which forgot at a break: 10:30)'}`);
  }
});

test('U303 (Q-CO 2 answered): with GPS on but quiet, a stay reminder is told only while a fix of the last 10 minutes finds them inside: sat in Cafe A to 10:10 and left unseen, still told at 10:20 (the fix of 10:10 places them then); the one fix inside at 10:15 then quiet, nothing at 10:35, told at the next fix inside, 10:45, "for 30 min"', async () => {
  const { k, told } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }); // fixes in A to 10:10, none after: they leave at 10:11, unseen
  await k.to(at('10:20') - 1000);
  assert.deepEqual(told(), []);
  await k.to(at('10:20'));
  assert.deepEqual(told(), ["you've been at Cafe A for 20 min"], 'no fix says they left, and the fix of 10:10 is of the last 10 minutes: told, 9 minutes after they left (the cost the entry "A stay or \'arrived somewhere new\' reminder is told only while annai sees them there" names; why a fix stands for now so long: the Deferred entry "A position from before the phone was locked…", its Why)');

  const quiet = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, false, AWAY); // north of Cafe A to 10:10
  await quiet.k.fix(at('10:15'), A); // the one fix in Cafe A: GPS quiet after
  await quiet.k.to(at('10:44'));
  assert.deepEqual(quiet.told(), [], 'its minutes ran out at 10:35 with no fix of the last 10 minutes: nothing (on 5e69eca47: told at 10:35 by the clock)');
  await quiet.k.fix(at('10:45'), A);
  assert.deepEqual(quiet.told(), [stayed('Cafe A', 30)], 'at the next fix that finds them inside, 30 min after the first');
});

test('a dwell broken and mended to the same circle while they sit on quietly in Cafe A: the break keeps the count from 10:00, told at 10:20 while the fix of 10:10 places them; mended with none of the last 10 minutes, at the next fix inside, 10:40, "for 40 min"', async () => {
  const held = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }); // fixes to 10:10
  await held.k.to(at('10:12'));
  await held.edit({ when: { lat: null, lng: null } });
  await held.k.to(at('10:14'));
  await held.edit({ when: { lat: A.lat, lng: A.lng } });
  await held.k.to(at('10:20') - 1000);
  assert.deepEqual(held.told(), []);
  await held.k.to(at('10:20'));
  assert.deepEqual(held.told(), ["you've been at Cafe A for 20 min"], '20 min after the first fix inside, by the fix of 10:10 (on 5e69eca47, which forgot at a break: 10:30)');

  const quiet = await sitting({ type: 'dwell', ...circle(A), minutes: 20 });
  await quiet.k.to(at('10:12'));
  await quiet.edit({ when: { lat: null, lng: null } });
  await quiet.k.to(at('10:25'));
  await quiet.edit({ when: { lat: A.lat, lng: A.lng } });
  await quiet.k.to(at('10:40') - 1000);
  assert.deepEqual(quiet.told(), [], 'no fix of the last 10 minutes at the mend or after: it waits');
  await quiet.k.fix(at('10:40'), A);
  assert.deepEqual(quiet.told(), [stayed('Cafe A', 40)], 'at the next fix inside, counted from 10:00 (on 5e69eca47, which forgot at a break: 11:00)');
});

test('a repeat dwell told in Cafe A, rewritten away and back while they sit on: not told again in the stay; told on the next visit seen', async () => {
  for (const how of ['to Cafe B and back', 'radius 50 and back, 100 m off its point', 'to Cafe B with GPS off, and back']) {
    const seat = how.startsWith('radius') ? off(A, 100, 0) : A;
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true, seat);
    await fixes(k, at('10:11'), at('10:25'), seat);
    if (how.includes('GPS off')) await k.live.setLive(false);
    await edit({ when: how.startsWith('radius') ? { radius: 50 } : { lat: B.lat, lng: B.lng, name: B.name } });
    if (how.includes('GPS off')) await k.live.setLive(true);
    await fixes(k, at('10:26'), at('10:29'), seat); // outside the circle as rewritten, inside the one it was told in
    await edit({ when: how.startsWith('radius') ? { radius: 200 } : { lat: A.lat, lng: A.lng, name: A.name } });
    await fixes(k, at('10:30'), at('11:00'), seat);
    assert.deepEqual(told(), ONCE, `${how}: told at 10:20 only (on main: again 20 min after it was set back)`);
    await k.fix(at('11:01'), AWAY);
    await fixes(k, at('11:10'), at('11:30'), seat);
    assert.deepEqual(told(), [...ONCE, ...ONCE], `${how}: a visit seen from outside, 20 min into it`);
  }
});

test('a repeat dwell told in Cafe A, moved to Cafe B with no fix to place them by, then they sit in B: a new visit, told 20 min after the first fix there', async () => {
  const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
  await fixes(k, at('10:11'), at('10:25'), A);
  await k.to(at('10:36')); // GPS quiet: the fix of 10:25 no longer places them
  await edit({ when: { lat: B.lat, lng: B.lng, name: B.name } });
  await fixes(k, at('10:37'), at('10:56'), B);
  assert.deepEqual(told(), ONCE);
  await k.fix(at('10:57'), B);
  assert.deepEqual(told(), [...ONCE, "you've been at Cafe B for 20 min"], 'the first fix in B finds them outside Cafe A, where it was told (on main: never while they sit in B)');
});

test('a repeat dwell told in Cafe A, moved to Cafe B while annai was blind (GPS off, or the watch broken), first fix back in B: a new visit, told 20 min after', async () => {
  for (const how of ['GPS off', 'broken']) {
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
    await fixes(k, at('10:11'), at('10:25'), A);
    if (how === 'GPS off') {
      await k.live.setLive(false);
      await k.to(at('10:28'));
      await edit({ when: { lat: B.lat, lng: B.lng, name: B.name } });
      await k.to(at('10:30'));
      await k.live.setLive(true);
      await k.fix(at('10:30'), B);
    } else {
      await edit({ when: { lat: null, lng: null } });
      await fixes(k, at('10:26'), at('10:30'), B); // they walk to Cafe B, unseen by the broken watch
      await edit({ when: { lat: B.lat, lng: B.lng, name: B.name } }); // mended to where they sit now
    }
    await fixes(k, at('10:31'), at('10:49'), B);
    assert.deepEqual(told(), ONCE);
    await k.fix(at('10:50'), B);
    assert.deepEqual(told(), [...ONCE, "you've been at Cafe B for 20 min"], `${how}: outside Cafe A, where it was told, at the first fix back (on main: never while they sit in B)`);
  }
});

test('a repeat dwell told in Cafe A, the page reloaded while they sit on: told again 20 min after the first fix after the reload (C525: what it told is not kept across a start, and a page start counts from a fix of now)', async () => {
  const { k, told } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
  await fixes(k, at('10:11'), at('10:25'), A);
  await k.reload();
  await fixes(k, at('10:26'), at('10:45'), A);
  assert.deepEqual(told(), ONCE, 'not counted from the restart at 10:25 (on 5e69eca47: told again at 10:45)');
  await k.fix(at('10:46'), A);
  assert.deepEqual(told(), [...ONCE, ...ONCE], 'counted from the first fix after the restart, 10:26');
});

test('a repeat dwell told in Cafe A, moved to Cafe C (150 m east) while they sit on in A: a fix 370 m east of A, in the margin of C, ends the stay told in A, so C\'s count from the move is told', async () => {
  const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, true);
  await fixes(k, at('10:11'), at('10:25'), A);
  await edit({ when: { lat: C.lat, lng: C.lng, name: C.name } }); // inside C too: its count starts at 10:25
  await fixes(k, at('10:26'), at('10:40'), A);
  assert.deepEqual(told(), ONCE, 'the stay told in A goes on');
  await k.fix(at('10:41'), off(A, 370, 0)); // 220 m from C: in its margin, so its count goes on; outside A's 200 m and its margin
  await fixes(k, at('10:42'), at('10:44'), A);
  assert.deepEqual(told(), ONCE);
  await k.fix(at('10:45'), A);
  assert.deepEqual(told(), [...ONCE, "you've been at Cafe C for 20 min"], 'seen outside A, where it was told: 20 min after the move');
});

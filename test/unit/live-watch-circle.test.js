import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveKit, at, off, NEPENTHE } from './live-kit.js';
import { ME } from '../../src/core/scopes.js';

// Her at-a-place watch rewritten under its id (her patch on its file, the user's editor, an Undo): its count is for its circle (its radius as read),
// so a circle moved counts its minutes again from where the user is then; the words, a rename or the minutes keep it (Live.#memFor). Each look reads where annai knows they are (a fix of the last 10
// minutes, or a place they gave), so a watch annai didn't look at (in a conversation other than the trip in play, unless it is open and its trip
// isn't happening, broken, or with GPS off) finds its side when it is looked at again (crossing in triggers.js), and keeps what it remembered until
// then (Live.#look; a mend to another circle is a rewrite). A dwell keeps its count, and is told only at a look whose fix finds them inside (U303),
// saying how long it has counted ("for 30 min" when told 10 minutes late). An enter or a leave keeps its side, so one found on the other side when it
// is looked at again is told then (true, late); a lock keeps the count.

const MIN = 60_000;
const A = { lat: NEPENTHE.lat, lng: NEPENTHE.lng, name: 'Cafe A' };
const B = { ...off(A, 600, 0), name: 'Cafe B' }; // another café 600 m east
const C = { ...off(A, 150, 0), name: 'Cafe C' }; // 150 m east: a 200 m circle round either holds the user sitting in A

/**
 * A watch set at 09:55 a kilometre north of Cafe A, then the user sits in A (or at the point given) from 10:00, a fix a minute to 10:10.
 * @param {Record<string, any>} when @param {{ lat: number, lng: number }} [seat]
 */
async function sitting(when, seat = A) {
  const k = await liveKit({ start: at('09:50') });
  await k.fix(at('09:50'), off(A, 0, 1000));
  await k.to(at('09:55'));
  const w = await k.live.setWatch(k.trip, { when, fallback: 'A reminder.' });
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
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, off(A, 100, 0));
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

test('a leave: GPS switched off in Cafe A, on again, first fix 1 km away: "left" at that fix (true, late); the switch keeps its side, as it keeps the count of a dwell', async () => {
  const { k, told } = await sitting({ type: 'leave', ...circle(A) });
  await k.live.setLive(false);
  await k.to(at('10:30'));
  await k.live.setLive(true);
  await k.fix(at('10:31'), AWAY);
  assert.deepEqual(told(), ['you left Cafe A, now 1.0 km away'], 'they did leave: the GPS switch keeps a leave\'s side');
});

test('an enter: GPS switched off 1 km out, on again, first fix inside Cafe A: "entered" at that fix (true, late); the switch keeps its side, as it keeps the count of a dwell', async () => {
  const { k, told } = await sitting({ type: 'enter', ...circle(A) }, AWAY);
  await k.live.setLive(false);
  await k.to(at('10:30'));
  await k.live.setLive(true);
  await k.fix(at('10:31'), A);
  assert.deepEqual(told(), ['you entered Cafe A'], 'they did come in: the GPS switch keeps an enter\'s side');
});

test('a leave and an enter broken and mended: one found on the other side by the fix annai holds at the mend is told then, else at the first fix after (true, late)', async () => {
  for (const { type, seat, there, words } of [{ type: 'leave', seat: A, there: AWAY, words: 'you left Cafe A, now 1.0 km away' }, { type: 'enter', seat: AWAY, there: A, words: 'you entered Cafe A' }]) {
    for (const quiet of [false, true]) {
      const { k, told, edit } = await sitting({ type, ...circle(A) }, seat);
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

/** What fired for watch w, by its words. @param {any} k @param {{ id: string }} w */
const firedOf = (k, w) => k.agent.wakes.filter((/** @type {any} */ x) => x.text.includes(w.id)).map((/** @type {any} */ x) => String(x.text).replace(/^.* fired: (.*?)\. Its reminder: .*$/s, '$1'));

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
    const { k, told, edit } = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, inside ? A : AWAY); // fixes to 10:10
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
    const enter = await sitting({ type: 'enter', ...circle(A) }, AWAY);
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

  const quiet = await sitting({ type: 'dwell', ...circle(A), minutes: 20 }, AWAY); // north of Cafe A to 10:10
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

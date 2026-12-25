import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as later } from 'node:timers/promises';
import { acquireInstanceLock } from '../../src/core/lock.js';

test('a tab another took annai over from, loaded again, asks and never takes it back by itself: each takeover is a tap, so two tabs never take annai from each other in turn (limits-1)', async () => {
  /** @type {string[]} */
  const log = [];
  /** A tab as main.js boots it: it loads again as it is taken over. @param {string} name */
  const tab = (name) => {
    let tap = () => {};
    const load = async () => {
      const held = await acquireInstanceLock({
        onHeldElsewhere: () => new Promise((resolve) => {
          log.push(`${name} asks`);
          tap = () => resolve(true);
        }),
        onStolen: () => {
          log.push(`${name} loads again`);
          if (log.length < 20) load(); // taking it from each other in turn would never end
        },
      });
      if (held) log.push(`${name} runs`);
    };
    return { load, useItHere: () => tap() };
  };
  /** What each tab did since the last look, once nothing more comes. */
  const since = async () => {
    await later(50);
    const said = log.splice(0);
    return ['A', 'B'].map((n) => said.filter((x) => x.startsWith(n)).map((x) => x.slice(2)));
  };
  const a = tab('A');
  const b = tab('B');
  a.load();
  assert.deepEqual(await since(), [['runs'], []]);
  b.load();
  assert.deepEqual(await since(), [[], ['asks']]);
  b.useItHere();
  assert.deepEqual(await since(), [['loads again', 'asks'], ['runs']], 'B runs, and A, loaded again, only asks');
  a.useItHere();
  assert.deepEqual(await since(), [['runs'], ['loads again', 'asks']], 'and back, by a tap');
});

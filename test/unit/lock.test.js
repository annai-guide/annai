import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as later } from 'node:timers/promises';
import { acquireInstanceLock } from '../../src/core/lock.js';

/** The browser's locks replaced by one whose request does this, for one test. @param {import('node:test').TestContext} t @param {(name: string, opts: any, fn: (lock: any) => any) => Promise<any>} request */
function locksOf(t, request) {
  const was = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks');
  Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: { request } });
  t.after(() => {
    if (was) Object.defineProperty(globalThis.navigator, 'locks', was);
    else delete /** @type {any} */ (globalThis.navigator).locks;
  });
}

test("a browser that blocks the site's storage refuses the lock too (SecurityError, the Web Locks draft): annai goes on without it, as where there are no locks, so the store's refusal reaches the start screen; never a start that waits for good (sound-start 6.2)", async (t) => {
  /** @type {string[]} */
  const log = [];
  locksOf(t, async () => { throw new DOMException("Access to the Locks API is denied in this context.", 'SecurityError'); });
  const held = acquireInstanceLock({ onHeldElsewhere: async () => { log.push('asks'); return true; }, onStolen: () => { log.push('stolen'); } });
  assert.equal(await Promise.race([held, later(200, 'still waiting')]), true);
  assert.deepEqual(log, [], 'no other tab is made up');
});

test('a lock taken over after it was held is a take-over, once, and nothing else', async (t) => {
  /** @type {string[]} */
  const log = [];
  /** @type {(e: unknown) => void} */
  let steal = () => {};
  locksOf(t, (_name, _opts, fn) => new Promise((_, reject) => {
    steal = reject;
    fn({});
  }));
  assert.equal(await acquireInstanceLock({ onHeldElsewhere: async () => true, onStolen: () => { log.push('stolen'); } }), true);
  steal(new DOMException('Lock broken by another request with the \'steal\' option.', 'AbortError'));
  await later(10);
  assert.deepEqual(log, ['stolen']);
});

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

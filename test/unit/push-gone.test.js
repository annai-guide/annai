import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushKit, RELAY, at, iso } from './push-kit.js';
import { TEST_IN_MS, GRACE_MS, TTL_S } from '../../src/core/push/mirror.js';
import { StorageFullError } from '../../src/core/errors.js';
import { SYS_DEVICE } from '../../src/core/scopes.js';
import { makeRelay } from '../../relay/src/relay.js';
import { memoryNamespace } from '../../relay/memory.js';
import { newVapidJwk } from '../../relay/src/vapid.js';

/**
 * The phone's push service has dropped annai's subscription while the phone still holds it, so no reminder at the relay can arrive. The
 * relay hears of it as it sends one, mostly with annai closed, and forgets the phone. It says so ("unconfirmed") at the next call-off.
 * Such a phone may be alive, so annai greets it: the push service answers that, and only a subscription it says is gone is made anew.
 */
const MIN = 60_000;
const DAY = 86_400_000;
const HOURS = ['10:00', '12:00', '14:00', '16:00', '18:00'];
const ALL = HOURS.map((h) => at(h));
const LEFT = ALL.slice(1);

/** @typedef {Awaited<ReturnType<typeof pushKit>>} Kit */

/** Time goes by, for annai and for the relay's alarms. @param {Kit} k @param {number} ms */
async function pass(k, ms, step = 5000) {
  const end = k.clock.now() + ms;
  while (k.clock.now() < end) {
    await k.deliver(Math.min(end, k.clock.now() + step));
    await k.mirror.settled();
    await k.settle();
    await k.mirror.settled();
  }
}

/** Notifications are on. @param {(k: Kit) => Promise<void>} body @param {{ fast?: number }} [o] fast: the phone's clock is so many ms ahead of the relay's */
async function phone(body, o) {
  const k = await pushKit({ live: false }, o);
  try {
    await k.mirror.turnOn(RELAY);
    await body(k);
  } finally {
    await k.stop();
  }
}

/** Five reminders wait at the relay. @param {(k: Kit) => Promise<void>} body @param {{ fast?: number }} [o] */
const fiveWait = (body, o) => phone(async (k) => {
  for (const h of HOURS) await k.live.setWatch(k.trip, { when: { type: 'time', at: iso(h) }, fallback: `At ${h}.` });
  await pass(k, 5 * MIN);
  assert.equal((await k.waiting()).length, 5);
  await body(k);
}, o);

/** @param {Kit} k */
async function close(k) {
  k.sensors.visible(false);
  await k.settle();
  k.mirror.dispose();
  k.live.dispose();
}
/** @param {Kit} k */
async function open(k) {
  k.sensors.visible(true);
  await k.reopen();
}
/** The requests made from here on. @param {Kit} k */
function count(k) {
  const from = k.net.calls.length;
  return () => k.net.calls.length - from;
}

/** The push service drops the phone while annai is open: a test that never came was the first to fail, and all five are still to come. @param {(k: Kit) => Promise<void>} body @param {{ fast?: number }} [o] */
const forgotten = (body, o) => fiveWait(async (k) => {
  k.service.drop(k.source.sub.endpoint);
  await k.mirror.test();
  await pass(k, TEST_IN_MS + (o?.fast ?? 0) + 5000);
  assert.deepEqual(await k.waiting(), [], 'the push service refused the test, and the relay forgot them all');
  await body(k);
}, o);

/** All that annai says wait do so at the relay, for the subscription the phone has now (a test notification has another ttl). @param {Kit} k @param {number[]} times */
async function allWait(k, times) {
  const mine = (await k.waiting()).filter((w) => w.ttl === TTL_S && w.endpoint === k.source.sub?.endpoint);
  assert.deepEqual(mine.map((w) => w.sendAt - GRACE_MS).sort(), times);
  const { waiting, problem } = await k.mirror.status();
  assert.deepEqual([waiting, problem], [times.length, null]);
}

/** A reminder set so many minutes from now; its time. @param {Kit} k @param {number} min */
async function add(k, min) {
  const t = k.clock.now() + min * MIN;
  await k.live.setWatch(k.trip, { when: { type: 'time', at: new Date(t).toISOString() }, fallback: 'New.' });
  return t;
}

/** The traveller takes one off, the 10:00 one where none is named. @param {Kit} k @param {string} [hour] */
async function takeOff(k, hour = '10:00') {
  const line = (await k.live.listWatches(k.trip)).split('\n').find((l) => l.includes(`At ${hour}.`));
  await k.live.cancelWatch(k.trip, /** @type {string} */ (line?.split('\t')[0]));
}

/** What came from the nth push on: 'hello' ("notifications are on"), 'test', or a reminder's words. @param {Kit} k @param {number} [n] */
const came = (k, n = 0) => k.pushed().slice(n).map((p) => (p.test ? p.key.split('|')[0] : p.body));

test('annai opened 20 minutes after a reminder that never came: the four that are left wait again, and come with annai closed', async () => {
  await fiveWait(async (k) => {
    k.service.drop(k.source.sub.endpoint);
    await close(k);
    await k.deliver(at('10:00') + GRACE_MS);
    assert.deepEqual(await k.waiting(), [], 'the push service refused the 10:00 one, and the relay forgot them all');
    await k.deliver(at('10:20'));
    await open(k);
    await pass(k, MIN);
    await allWait(k, LEFT);
    assert.equal(k.source.made, 2);
    await close(k);
    for (const t of LEFT) await k.deliver(t + GRACE_MS);
    assert.deepEqual(came(k).slice(-4), HOURS.slice(1).map((h) => `At ${h}.`));
  });
});

test('one taken off and the test tapped at once, the subscription gone: all that is left waits as the tap resolves', async () => {
  await forgotten(async (k) => {
    await takeOff(k);
    await k.mirror.test();
    await allWait(k, LEFT);
  });
});

test('two taken off and the test tapped on a slow link, the subscription gone: all that is left waits as the tap resolves', async () => {
  await forgotten(async (k) => {
    await takeOff(k);
    await takeOff(k, '12:00');
    const through = k.mirror.fetch;
    // 600 ms a request by the phone's clock: more than the mirror's half second, which would run out while the tap's syncs are at work
    k.mirror.fetch = async (url, init) => {
      await k.clock.advanceTo(k.clock.now() + 600, k.settle);
      return through(url, init);
    };
    await k.mirror.test();
    await allWait(k, LEFT.slice(1));
  });
});

test("a new reminder 2 hours ahead, the subscription gone and the phone's clock 2 s fast: it and all the others wait at the relay", async () => {
  await forgotten(async (k) => {
    const asked = count(k);
    const t = await add(k, 120);
    await pass(k, 2 * MIN);
    await allWait(k, [...ALL, t].sort());
    assert.equal(asked(), 9, 'the first, a greeting refused as gone, one to the new subscription, and the six');
  }, { fast: 2000 });
});

test('one called off at a relay that has lost what it held, the phone alive: it is greeted once, its subscription stays, and all wait there again', async () => {
  await fiveWait(async (k) => {
    k.env.RELAY.objects.clear();
    await takeOff(k);
    await pass(k, 5000, 500);
    await allWait(k, LEFT);
    await pass(k, 3 * MIN);
    assert.deepEqual(came(k), ['hello', 'hello'], 'at Turn on, and once more');
    assert.equal(k.source.made, 1);
  });
});

test("one called off at a relay that has lost what it held, on a phone too full to write: annai asks twice a minute, not again and again, and with room all wait", async () => {
  await fiveWait(async (k) => {
    k.env.RELAY.objects.clear();
    const write = k.ws.write.bind(k.ws);
    k.ws.write = /** @type {any} */ (async (/** @type {any[]} */ ...a) => {
      if (a[1] === '/push.json') throw new StorageFullError();
      return /** @type {any} */ (write)(...a);
    });
    const warn = console.warn;
    console.warn = () => {}; // each sync that can't write says so
    try {
      await takeOff(k);
      await pass(k, MIN, 500); // steps of half a second, so that a sync asked for that soon runs
      const asked = count(k);
      await pass(k, 5 * MIN, 500);
      assert.ok(asked() <= 10, `${asked()} requests in 5 minutes`);
    } finally {
      console.warn = warn;
    }
    k.ws.write = write;
    await pass(k, MIN);
    await allWait(k, LEFT);
  });
});

/** Notifications are on, and nothing was sent for 61 days: longer than the relay remembers that one got through. @param {(k: Kit) => Promise<void>} body */
const idle = (body) => phone(async (k) => {
  await close(k);
  await k.deliver(k.clock.now() + 61 * DAY);
  await open(k);
  await body(k);
});

test("a phone the relay hasn't reached for 61 days: it is greeted at once, so a reminder 2 hours ahead is at the relay within 5 s, and comes with annai closed", async () => {
  await idle(async (k) => {
    const t = await add(k, 120);
    await pass(k, 5000, 500);
    await allWait(k, [t]);
    const failed = (await k.events(['push.sync'], SYS_DEVICE)).map((e) => e.data.error).filter(Boolean);
    assert.deepEqual(failed, [], 'the word that asks for a greeting is no failure to say');
    await close(k);
    await k.deliver(t + GRACE_MS);
    assert.equal(came(k).at(-1), 'New.');
    assert.equal(k.source.made, 1);
  });
});

test('the same phone, where three reminders due within 10 minutes leave the relay no room for the greeting: annai asks every 10 s, not at once again, and all wait once the first has come', async () => {
  await idle(async (k) => {
    const near = [await add(k, 3), await add(k, 4), await add(k, 5)];
    await pass(k, 5000, 500);
    const asked = count(k);
    const t = await add(k, 120);
    await pass(k, MIN, 500);
    assert.ok(asked() >= 5 && asked() <= 8, `${asked()} requests in a minute`);
    await pass(k, near[0] + GRACE_MS + 20_000 - k.clock.now());
    await allWait(k, [...near.slice(1), t]);
  });
});

test('a new phone whose push service is busy at the first greeting: the relay is still trying it, so no second one goes, and a reminder 2 hours ahead waits after it', async () => {
  const k = await pushKit({ live: false });
  try {
    k.service.answer(503);
    await k.mirror.turnOn(RELAY);
    const t = await add(k, 120);
    await pass(k, MIN);
    assert.deepEqual(came(k), ['hello']);
    await allWait(k, [t]);
  } finally {
    await k.stop();
  }
});

test('another relay with its own key is at the address, a reminder is called off there, and annai closed 5 s later: that one stays off, and all others come', async () => {
  await fiveWait(async (k) => {
    const old = k.env.RELAY; // runs on with what it has
    const was = { ...k.env };
    for (const o of old.objects.values()) o.obj.env = was;
    const { PushRelay } = makeRelay({ now: () => k.clock.now(), send: (url, init) => fetch(url, init) });
    k.env.VAPID_KEY = await newVapidJwk();
    k.env.RELAY = memoryNamespace(PushRelay, k.env, { now: () => k.clock.now(), timers: false });
    await takeOff(k);
    await pass(k, 5000, 500);
    await close(k);
    for (const t of ALL) {
      await k.deliver(t + GRACE_MS);
      await old.runDue();
    }
    assert.deepEqual(came(k).filter((x) => /^At /.test(x)), HOURS.slice(1).map((h) => `At ${h}.`));
  });
});

test("an old relay that doesn't know this phone, as its reminders are called off there after a move: the one in use has reached it, so it isn't greeted again", async () => {
  await fiveWait(async (k) => {
    const through = k.mirror.fetch;
    let said = 0;
    let down = true; // so that the new one has them all before the old one answers
    k.mirror.fetch = async (url, init) => {
      if (init?.method !== 'DELETE' || !url.startsWith(RELAY)) return through(url, init);
      if (down) throw new TypeError('Failed to fetch');
      said++;
      return Response.json({ error: 'unconfirmed', message: 'Missing.' }, { status: 404 });
    };
    await k.mirror.setRelay('https://relay.example');
    await pass(k, MIN);
    down = false;
    await pass(k, 3 * MIN);
    assert.equal(said, 5);
    assert.deepEqual(came(k), ['hello', 'hello'], 'one through each relay');
    assert.equal((await k.mirror.status()).problem, null);
  });
});

test('call-offs that an old relay answers say nothing of the one in use: it is asked about the one the phone never showed, and all wait again', async () => {
  await fiveWait(async (k) => {
    k.net.down.add(new URL(RELAY).host); // as annai moves away from it
    await k.mirror.setRelay('https://relay.example');
    k.service.drop(k.source.sub.endpoint);
    await close(k);
    await k.deliver(at('10:00') + GRACE_MS);
    assert.deepEqual(await k.waiting(), []);
    await k.deliver(at('11:30'));
    k.net.down.clear();
    const from = k.net.calls.length;
    await open(k);
    assert.equal(k.net.calls[from].url.startsWith(RELAY), true, 'the old one answers first');
    await pass(k, MIN);
    await allWait(k, LEFT);
  });
});

for (const dead of [false, true]) {
  test(`weeks away, and twenty reminders that the phone never showed: annai asks the relay about one${dead ? ', and what is still to come waits again' : ', and no more where it knows this phone'}`, async () => {
    await phone(async (k) => {
      for (let i = 0; i < 20; i++) await k.live.setWatch(k.trip, { when: { type: 'time', at: new Date(at('10:00') + i * DAY).toISOString() }, fallback: `Day ${i}.` });
      const later = at('10:00') + 25 * DAY;
      await k.live.setWatch(k.trip, { when: { type: 'time', at: new Date(later).toISOString() }, fallback: 'Later.' });
      await pass(k, 5 * MIN);
      if (dead) k.service.drop(k.source.sub.endpoint);
      await close(k);
      for (let i = 0; i <= 20; i++) await k.deliver(at('10:00') + i * DAY + GRACE_MS);
      const from = k.net.calls.length;
      await open(k);
      await pass(k, MIN);
      // Dropped: the greeting is refused as gone, one goes to the new subscription, then the reminder.
      assert.deepEqual(k.net.calls.slice(from).map((c) => c.method), dead ? ['DELETE', 'POST', 'POST', 'POST'] : ['DELETE']);
      await allWait(k, [later]);
    });
  });
}

test('a dropped phone opened after a missed reminder with no connection: the question about that one is asked again once there is, and all wait', async () => {
  await fiveWait(async (k) => {
    k.service.drop(k.source.sub.endpoint);
    await close(k);
    await k.deliver(at('10:00') + GRACE_MS);
    await k.deliver(at('11:30'));
    k.net.offline = true;
    await open(k);
    k.net.offline = false;
    await pass(k, 3 * MIN);
    await allWait(k, LEFT);
  });
});

test('one taken off with no connection a minute before its time, beside a later one and after one missed 20 minutes ago: it is called off first of all, so a lost answer costs nothing, and it never comes', async () => {
  await fiveWait(async (k) => {
    for (const h of ['11:20', '11:41']) await k.live.setWatch(k.trip, { when: { type: 'time', at: iso(h) }, fallback: `At ${h}.` });
    await pass(k, MIN);
    await close(k);
    await k.deliver(at('11:40'));
    k.net.offline = true;
    await open(k);
    for (const h of ['14:00', '11:41']) await takeOff(k, h);
    const through = k.mirror.fetch;
    let answers = 0;
    k.mirror.fetch = async (url, init) => {
      const res = await through(url, init);
      if (init?.method === 'DELETE' && ++answers === 1) throw new TypeError('Failed to fetch'); // done at the relay, its answer lost on the way
      return res;
    };
    k.net.offline = false;
    await k.mirror.sync(); // the connection is back (main.js)
    await pass(k, 5 * MIN);
    assert.ok(!came(k).includes('At 11:41.'), came(k).join(', '));
    assert.deepEqual((await k.waiting()).map((w) => w.sendAt - GRACE_MS).sort(), [ALL[1], ...ALL.slice(3)]);
  });
});

for (const [what, leave] of /** @type {[string, (k: Kit) => Promise<void>][]} */ ([
  ['at an old relay', async (k) => { await k.mirror.setRelay('https://relay.example'); }],
  ['with notifications off', async (k) => { await k.mirror.turnOff(); }],
])) {
  test(`what couldn't be called off ${what} isn't asked about once it is long past`, async () => {
    await fiveWait(async (k) => {
      const through = k.mirror.fetch;
      k.mirror.fetch = async (url, init) => {
        if (init?.method === 'DELETE' && url.startsWith(RELAY)) throw new TypeError('Failed to fetch');
        return through(url, init);
      };
      await leave(k);
      await close(k);
      await k.deliver(at('20:00'));
      const from = k.net.calls.length;
      await open(k);
      await pass(k, MIN);
      assert.deepEqual(k.net.calls.slice(from).filter((c) => c.url.startsWith(RELAY)), []);
    });
  });
}

test("a test notification that never came, then Turn off and Turn on, as the screen says, the phone's clock 2 s fast: all five are at the relay as it ends, and the next test comes", async () => {
  await forgotten(async (k) => {
    await k.mirror.turnOff();
    const n = k.pushed().length;
    await k.mirror.turnOn();
    await allWait(k, ALL);
    await k.mirror.test();
    await pass(k, TEST_IN_MS + 7000);
    assert.deepEqual(came(k, n), ['hello', 'test']);
  }, { fast: 2000 });
});

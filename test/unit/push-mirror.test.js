import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { browserSource } from '../../src/ui/push.js';
import { pushKit, relayRig, RELAY, at, iso, LA } from './push-kit.js';
import { moves, plan, GRACE_MS, MAX_WAITING, PAD, FILE, TOKENS, MOVE_MS, NEAR_MS, CALM_MS, LONG_SENT_MS, TEST_IN_MS } from '../../src/core/push/mirror.js';
import { relayAddress, relayClient, RelayError } from '../../src/core/push/relay-client.js';
import { SYS_DEVICE, ME } from '../../src/core/scopes.js';
import { toBase64Url } from '../../src/core/bytes.js';
import { newVapidJwk } from '../../relay/src/vapid.js';
import { RETRY_FOR } from '../../relay/src/relay.js';
import { startRelay } from '../../relay/serve.mjs';
import { StorageFullError } from '../../src/core/errors.js';

const MIN = 60_000;
const TEA = { title: 'Tea at the inn', fixed: true, start: { at: iso('16:00'), tz: LA } };

/** The keys the trip's log says annai said on screen: the service worker shows a push for one of these quietly (sw.js, sw-push.test.js). @param {any} k */
const saidOf = async (k) => (await k.events(['trigger.fired'])).map((/** @type {any} */ e) => e.data.said).filter(Boolean);

test('turning on: one notification at once, then each time reminder waits at the relay, encrypted, all one size, 30 s after its time (spec §11.6)', async () => {
  const k = await pushKit({ plan: { tea: TEA }, live: false });
  try {
    const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.mirror.turnOn(RELAY);
    await k.flush();
    const [hello] = k.pushed();
    assert.equal(hello.title, 'annai');
    assert.match(hello.body, /^Notifications are on\./);
    assert.equal(hello.test, true);
    const waiting = (await k.waiting()).sort((a, b) => a.sendAt - b.sendAt);
    assert.deepEqual(waiting.map((x) => x.sendAt), [at('10:00') + GRACE_MS, at('15:45') + GRACE_MS]);
    assert.deepEqual((await k.payloads()).map((p) => p.length), [86 + PAD + 16, 86 + PAD + 16]);
    k.sensors.visible(false); // annai off screen: only the relay can say it
    await k.settle();
    await k.deliver(at('10:00') + GRACE_MS);
    const tea = k.pushed().at(-1);
    assert.deepEqual({ ...tea }, { v: 1, key: `${k.trip}|${w.id}`, title: 'Big Sur', body: 'Tea time.', at: at('10:00'), scope: k.trip, watch: w.id });
    assert.deepEqual(await k.mirror.status().then((s) => [s.on, s.relay, s.waiting]), [true, RELAY, 2], 'it waits as "sent" until annai hears');
  } finally {
    await k.stop();
  }
});

test('annai on screen says it at its time and calls off the relay\'s copy before the relay would send it: no second reminder', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    assert.equal((await k.waiting()).length, 1);
    await k.to(at('10:00'));
    assert.equal(k.agent.wakes.length, 1, 'said on the phone');
    await k.flush();
    assert.deepEqual(await k.waiting(), [], 'called off, before its send');
    await k.deliver(at('10:01'));
    assert.equal(k.pushed().length, 1, 'only the turn-on notification ever came');
  } finally {
    await k.stop();
  }
});

// A catch-up only collects what it finds due while it waits for a fix (FIX_WAIT_MS, 15 s) and makes it as it delivers it, so the relay is told at its first look
// that annai has it: its copy waited for a sendAt 10 s ahead, and the wait ends 15 s after the page came back, so without that the relay would send it, with
// sound, to a phone with annai in its hand.
for (const [what, o, due, watch] of /** @type {const} */ ([['a time watch', {}, '10:00', true], ["a plan item's coming-up", { plan: { tea: TEA } }, '15:45', false]])) {
  test(`annai back on screen waiting for a fix calls off the relay's copy of ${what} it found due, so the relay does not send it in the wait`, async () => {
    const k = await pushKit(o);
    try {
      await k.mirror.turnOn(RELAY);
      const w = watch ? await k.live.setWatch(k.trip, { when: { type: 'time', at: iso(due) }, fallback: 'Tea time.' }) : null;
      await k.flush();
      assert.deepEqual((await k.waiting()).map((x) => x.sendAt), [at(due) + GRACE_MS]);
      k.sensors.visible(false);
      await k.settle();
      await k.to(at(due) + 20_000); // 20 s after it came due: the relay sends it in 10 s
      k.sensors.visible(true); // the catch-up finds it due and waits for a fix, 15 s
      await k.settle();
      await k.flush(1000);
      assert.equal(k.agent.wakes.length, 0, 'still waiting for a fix');
      assert.deepEqual(await k.waiting(), [], 'called off');
      await k.deliver(at(due) + 32_000); // the relay would have sent it at 30 s
      assert.equal(k.pushed().length, 1, 'only the turn-on notification');
      await k.flush(5000); // the wait ends: annai says it, once, and its entry says so: a push the phone held back for it would come quietly
      assert.equal(k.agent.wakes.length, 1);
      assert.deepEqual(await k.waiting(), []);
      assert.equal(k.pushed().length, 1);
      assert.deepEqual(await saidOf(k), [w ? `${k.trip}|${w.id}` : `${k.trip}|plan:tea:coming-up|${at('16:00')}`]);
    } finally {
      await k.stop();
    }
  });
}

test('a reminder said on screen while many are still being sent is called off first; the rest follow', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    const soon = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('08:31') }, fallback: 'Soon.' });
    for (let h = 10; h < 20; h++) await k.live.setWatch(k.trip, { when: { type: 'time', at: iso(`${h}:00`) }, fallback: `At ${h}.` });
    /** @type {() => void} */
    let open = () => {};
    k.net.gate = new Promise((r) => { open = () => r(undefined); });
    const from = k.net.calls.length;
    await k.to(k.clock.now() + 600); // the sync starts
    for (let i = 0; i < 200 && k.net.calls.length === from; i++) await new Promise((r) => setTimeout(r, 5)); // the nearest is being sent, held at the gate (encrypting takes real time)
    assert.equal(k.net.calls.length, from + 1);
    await k.to(at('08:31')); // meanwhile annai, on screen, says it
    assert.equal(k.agent.wakes.length, 1);
    k.net.gate = null;
    open();
    await k.flush(2000);
    const calls = k.net.calls.slice(from).map((c) => c.method);
    assert.deepEqual(calls.slice(0, 2), ['POST', 'DELETE'], 'the one just said is called off before the others are sent');
    assert.equal(calls.filter((m) => m === 'POST').length, 11);
    const waiting = await k.waiting();
    assert.equal(waiting.length, 10);
    assert.ok(waiting.every((w) => w.sendAt > at('09:00')), `${soon.id} is not among them`);
  } finally {
    await k.stop();
  }
});

test('cancelling a watch calls it off; a new one is sent; a plan item moved later moves its reminder', async () => {
  const k = await pushKit({ plan: { tea: TEA }, live: false });
  try {
    await k.mirror.turnOn(RELAY);
    const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    assert.equal((await k.waiting()).length, 2);
    await k.live.cancelWatch(k.trip, w.id);
    await k.flush();
    assert.deepEqual((await k.waiting()).map((x) => x.sendAt), [at('15:45') + GRACE_MS]);
    await k.ws.write(k.trip, '/plan/tea.json', { id: 'tea', ...TEA, start: { at: iso('17:00'), tz: LA } }, { author: 'user' });
    await k.flush();
    assert.deepEqual((await k.waiting()).map((x) => x.sendAt), [at('16:45') + GRACE_MS]);
    const deletes = k.net.calls.filter((c) => c.method === 'DELETE');
    assert.equal(deletes.length, 2);
  } finally {
    await k.stop();
  }
});

test('when a reminder moves at the relay (6b choice 2)', () => {
  const now = at('09:00');
  assert.equal(moves(at('11:30'), at('11:30'), now), false);
  assert.equal(moves(at('11:30'), at('11:30') - MOVE_MS, now), true, '5 minutes earlier: a closed annai would be late');
  assert.equal(moves(at('11:30'), at('11:27'), now), false, 'a little earlier: annai on screen says it first anyway');
  assert.equal(moves(at('11:30'), at('11:40'), now), false, 'later, but the relay\'s time is far off: there is time');
  assert.equal(moves(at('09:08'), at('09:12'), now), true, 'later, and the relay\'s copy comes within 10 minutes: it would come first');
  assert.equal(moves(at('09:00') + NEAR_MS + 1, at('09:30'), now), false);
  const m = (/** @type {string} */ key, /** @type {number} */ due) => ({ m: { key, scope: 't', watch: key, due, when: '', text: '' }, sendAt: due + GRACE_MS, title: 'T', body: '', hash: 'h' });
  const items = { a: { id: 'x.a', due: at('10:00'), sendAt: at('10:00') + GRACE_MS, hash: 'h', scope: 't' }, b: { id: 'x.b', due: at('11:00'), sendAt: 0, hash: 'h', scope: 't' }, c: { id: 'x.c', due: at('12:00'), sendAt: 0, hash: 'h', scope: 't', sending: true } };
  const wanted = new Map([['a', m('a', at('10:00'))], ['b', { ...m('b', at('11:00')), hash: 'changed' }], ['c', m('c', at('12:00'))], ['d', m('d', at('13:00'))]]);
  const p = plan(items, wanted, now);
  assert.deepEqual(p.off, ['b']);
  assert.deepEqual(p.send.map((w) => [w.m.key, Boolean(w.reuse)]), [['b', false], ['c', true], ['d', false]]);
});

test('"leave soon" moves at the relay only when it matters, not at every fix', async () => {
  const NEP = { title: 'Lunch at Nepenthe', fixed: true, start: { at: iso('12:00'), tz: LA }, place: { name: 'Nepenthe', lat: 36.2213, lng: -121.7567 } };
  const k = await pushKit({ plan: { nepenthe: NEP } });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    assert.deepEqual((await k.waiting()).map((x) => x.sendAt), [at('11:30') + GRACE_MS]);
    await k.fix(at('09:00'), { lat: 36.6036, lng: -121.8916 }); // Monterey: much further than the plan said
    await k.flush(CALM_MS + 1000); // a new fix is calm news: looked at within 30 s
    const [far] = await k.waiting();
    assert.ok(far.sendAt < at('11:30'), 'moved earlier');
    const posts = k.net.calls.filter((c) => c.method === 'POST').length;
    const syncs = (await k.events(['push.sync'], SYS_DEVICE)).length;
    for (let i = 1; i <= 30; i++) await k.fix(at('09:00') + CALM_MS + i * 1000, { lat: 36.6036 - i * 0.00001, lng: -121.8916 }, { speed: 1 });
    await k.flush(CALM_MS + 1000);
    assert.equal(k.net.calls.filter((c) => c.method === 'POST').length, posts, 'a few meters changes nothing at the relay');
    assert.equal((await k.events(['push.sync'], SYS_DEVICE)).length, syncs, 'and thirty fixes a second apart are not thirty syncs that change something');
  } finally {
    await k.stop();
  }
});

test("a taxi's copy is sent once over a 20 minute drive toward its place: its words hold no minutes that move with the traveller (each fix called it off and sent it again)", async () => {
  const inn = { lat: 36.6665, lng: -121.8916 }; // 7 km north of Monterey
  const far = { lat: 36.3336, lng: -121.8916 }; // 30 km south
  const near = { lat: 36.5766, lng: -121.8916 };
  const k = await pushKit({ plan: { taxi: { title: 'Taxi to Harbor Inn', kind: 'car', fixed: true, start: { at: iso('12:20'), tz: LA }, place: { name: 'Harbor Inn', ...inn } } } });
  try {
    await k.fix(at('08:30'), far);
    await k.mirror.turnOn(RELAY);
    await k.flush();
    const waiting = await k.waiting();
    assert.equal(waiting.length, 1);
    const changes = () => k.net.calls.filter((c) => c.method !== 'GET').length;
    const before = changes();
    await k.drive(far, near, at('08:31'), at('08:51'), 30);
    await k.flush(CALM_MS + 1000);
    assert.equal(changes(), before, 'nothing called off, nothing sent again');
  } finally {
    await k.stop();
  }
});

test("removing a trip calls off its reminders at once (spec §4.9)", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.live.setWatch(ME, { when: { type: 'time', at: iso('11:00') }, fallback: 'Call home.' });
    await k.flush();
    assert.equal((await k.waiting()).length, 2);
    k.agent.opened(null);
    await k.live.forget(k.trip);
    await k.flush();
    assert.deepEqual((await k.waiting()).map((x) => x.sendAt), [at('11:00') + GRACE_MS]);
    const st = await k.ws.readJSON(SYS_DEVICE, FILE);
    assert.equal(JSON.stringify(st).includes(k.trip), false, "the trip's id is gone from this device's state");
    // Nor is it in an older version of that state: /push.json keeps no history ("This device" in Trace and files).
    assert.deepEqual(await k.ws.history(SYS_DEVICE, FILE), []);
    let states = 0;
    for (const b of await k.store.tx(['blobs'], 'readonly', (t) => t.listBlobs())) {
      const blob = await k.store.tx(['blobs'], 'readonly', (t) => t.getBlob(b.hash));
      const text = blob?.type === 'application/json' ? new TextDecoder().decode(blob.data) : '';
      if (text.includes('"items"')) states++;
      assert.equal(text.includes('"items"') && text.includes(k.trip), false, 'no old version of the state is stored');
    }
    assert.equal(states, 1, 'the state as it is now, and no other');
  } finally {
    await k.stop();
  }
});

test('no connection: nothing is lost; what failed goes when it is back; a restart sends again what it began, kept once', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    k.net.offline = true;
    const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    assert.deepEqual(await k.waiting(), []);
    const st = await k.mirror.status();
    assert.match(String(st.problem?.message), /couldn't reach the relay/);
    // Kept as data and the log's English; the words are made when the screen asks (localization L5f), with the service worker's.
    const kept = await k.ws.readJSON(SYS_DEVICE, FILE);
    assert.deepEqual(kept.problem.said, { code: 'offline', host: 'push.annai.guide' });
    assert.equal(kept.problem.message, "annai couldn't reach the relay at push.annai.guide.");
    assert.equal(kept.words.soon, 'In {0} min: {1}.');
    const logged = await k.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS_DEVICE, { types: ['push.sync'] }));
    assert.equal(logged.at(-1)?.data.error, "annai couldn't reach the relay at push.annai.guide.");
    k.net.offline = false;
    await k.mirror.sync();
    assert.equal((await k.waiting()).length, 1);
    assert.equal((await k.mirror.status()).problem, null);
    await k.live.cancelWatch(k.trip, w.id);
    k.net.offline = true;
    await k.flush();
    assert.equal((await k.waiting()).length, 1, 'the cancel waits');
    k.net.offline = false;
    await k.flush(31 * MIN); // the retry
    assert.deepEqual(await k.waiting(), [], 'called off once the connection is back');
  } finally {
    await k.stop();
  }
});

test('a send cut off before its answer is sent again with the same id and token, and kept once', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    const st = await k.ws.readJSON(SYS_DEVICE, FILE);
    const [key] = Object.keys(st.items);
    await k.ws.write(SYS_DEVICE, FILE, { ...st, items: { [key]: { ...st.items[key], sending: true } } }, { author: 'system' }); // as if the answer never came
    await k.mirror.sync();
    assert.equal((await k.waiting()).length, 1);
    assert.equal((await k.ws.readJSON(SYS_DEVICE, FILE)).items[key].sending, undefined);
  } finally {
    await k.stop();
  }
});

test('turning off calls everything off and unsubscribes; turning on again sends again', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    await k.mirror.turnOff();
    assert.deepEqual(await k.waiting(), []);
    assert.equal(k.source.sub, null);
    assert.deepEqual(await k.mirror.status().then((s) => [s.on, s.waiting]), [false, 0]);
    assert.deepEqual(await k.store.tx(['secrets'], 'readonly', (t) => t.getSecret(TOKENS)), undefined, 'no token left');
    await k.mirror.turnOn(RELAY);
    await k.flush();
    assert.equal((await k.waiting()).length, 1);
    assert.equal(k.pushed().filter((p) => p.test).length, 2, 'a new subscription: a new "notifications are on"');
  } finally {
    await k.stop();
  }
});

test("the relay's key changed: annai subscribes again by itself, says so once, and sends everything again", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    k.env.VAPID_KEY = await newVapidJwk();
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('11:00') }, fallback: 'Walk.' });
    await k.flush();
    await k.flush();
    assert.equal(k.source.made, 2);
    assert.equal(k.source.sub.serverKey, await k.key());
    const mine = (await k.waiting()).filter((x) => x.endpoint === k.source.sub.endpoint);
    assert.equal(mine.length, 2);
    assert.match(k.pushed().at(-1).body, /on again/);
  } finally {
    await k.stop();
  }
});

test('a relay that keeps saying the subscription is gone, or its key changed, gets one new subscription a minute at most; once it takes reminders, they are sent', async () => {
  for (const [status, error] of /** @type {const} */ ([[410, 'gone'], [409, 'key']])) {
    const k = await pushKit({ live: false });
    try {
      let refusing = false;
      let asked = 0;
      const through = k.mirror.fetch;
      k.mirror.fetch = async (url, init) => {
        asked++;
        return refusing && !url.endsWith('/v1/vapid') ? new Response(JSON.stringify({ error, message: error }), { status }) : through(url, init);
      };
      await k.mirror.turnOn(RELAY);
      await k.flush();
      refusing = true;
      await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('16:00') }, fallback: 'Tea.' });
      const [made, before] = [k.source.made, asked];
      await k.flush(10 * MIN);
      // At 0, 1, 3 and 7 minutes and just past them: each wait is twice the one before.
      assert.ok(k.source.made - made >= 1 && k.source.made - made <= 5, `${error}: ${k.source.made - made} new subscriptions in 10 minutes`);
      assert.ok(asked - before <= 40, `${error}: ${asked - before} requests in 10 minutes`);
      const { problem } = await k.mirror.status();
      assert.equal(problem?.needsYou, false);
      assert.match(problem?.message ?? '', /annai tries again by itself\.$/);
      refusing = false;
      await k.flush(31 * MIN);
      assert.equal((await k.waiting()).filter((x) => x.endpoint === k.source.sub.endpoint).length, 1, 'the reminder waits at the relay');
      assert.equal((await k.mirror.status()).problem, null);
    } finally {
      await k.stop();
    }
  }
});

test('a relay that asks for less than a second gets one', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    let asked = 0;
    k.mirror.fetch = async () => {
      asked++;
      return new Response(JSON.stringify({ error: 'rate' }), { status: 429, headers: { 'Retry-After': '-1' } });
    };
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('16:00') }, fallback: 'Tea.' });
    // In small steps, so that a retry set for at once is met at each.
    for (let i = 0; i < 100; i++) {
      await k.to(k.clock.now() + 100);
      await k.mirror.settled();
    }
    assert.ok(asked >= 5 && asked <= 11, `${asked} requests in 10 seconds`);
  } finally {
    await k.stop();
  }
});

test('the relay forgot this phone (unconfirmed): "on again", then the rest', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    for (const o of k.env.RELAY.objects.values()) await o.storage.delete('confirmed'); // a relay restart
    for (let h = 10; h < 15; h++) await k.live.setWatch(k.trip, { when: { type: 'time', at: iso(`${h}:00`) }, fallback: `At ${h}.` });
    await k.flush();
    await k.flush(2 * MIN);
    assert.equal((await k.waiting()).length, 5);
    assert.match(k.pushed().at(-1).body, /on again/);
  } finally {
    await k.stop();
  }
});

test('the phone dropped the subscription: with permission, annai subscribes again by itself; without, one notice', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    k.source.sub = null;
    await k.mirror.sync();
    await k.flush();
    assert.equal(k.source.made, 2);
    assert.equal((await k.waiting()).filter((x) => x.endpoint === k.source.sub.endpoint).length, 1);
    k.source.sub = null;
    k.source.allowed = 'denied';
    await k.mirror.sync();
    await k.mirror.sync();
    assert.equal(k.notices.length, 1);
    assert.match(k.notices[0].body, /Settings → Notifications/);
    assert.match(k.notices[0].body, /tap Turn on notifications/, 'the button that screen offers then (fix pass N3)');
    const st = await k.mirror.status();
    assert.equal(st.problem?.needsYou, true);
  } finally {
    await k.stop();
  }
});

test('the nearest 150, within 29 days, wait at the relay', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    for (let i = 0; i < 160; i++) {
      const t = new Date(at('10:00') + i * 3 * 3_600_000);
      await k.live.setWatch(k.trip, { when: { type: 'time', at: t.toISOString().replace('.000Z', 'Z') }, fallback: `No. ${i}` });
    }
    await k.live.setWatch(k.trip, { when: { type: 'time', at: new Date(at('10:00') + 31 * 86_400_000).toISOString().replace('.000Z', 'Z') }, fallback: 'Too far.' });
    await k.flush(5 * MIN);
    const waiting = await k.waiting();
    assert.equal(waiting.length, MAX_WAITING);
    assert.ok(Math.max(...waiting.map((x) => x.sendAt)) < at('10:00') + 150 * 3 * 3_600_000);
  } finally {
    await k.stop();
  }
});

test('keys never show: no cancel token, p256dh or auth in any event or file; every relay request is in the trace', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    await k.live.cancelWatch(k.trip, w.id);
    await k.flush();
    const tokens = k.net.calls.map((c) => c.auth?.replace('Bearer ', '')).filter((x) => typeof x === 'string' && x.length > 20);
    assert.ok(tokens.length >= 2);
    const secrets = [...tokens, toBase64Url(k.source.sub.p256dh), toBase64Url(k.source.sub.auth)];
    const scopes = await k.store.tx(['scopes'], 'readonly', (t) => t.listScopes());
    let everything = '';
    for (const s of scopes) everything += JSON.stringify(await k.store.tx(['events'], 'readonly', (t) => t.listEvents(s.id)));
    // Every stored content, every file's history included.
    await k.store.tx(['blobs'], 'readonly', async (t) => {
      for (const b of await t.listBlobs()) everything += new TextDecoder().decode(new Uint8Array((await t.getBlob(b.hash))?.data ?? new ArrayBuffer(0)));
    });
    for (const s of secrets) assert.equal(everything.includes(s), false, 'a key in an event or a file');
    const traced = (await k.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS_DEVICE, { types: ['net.request'] }))).map((e) => `${e.data.tool} ${e.data.method} ${new URL(e.data.url).pathname}`);
    assert.equal(traced.length, k.net.calls.length, 'every relay request');
    assert.ok(traced.includes('push relay GET /v1/vapid'));
    assert.ok(traced.includes('push relay POST /v1/schedule'));
    assert.ok(traced.some((x) => /^push relay DELETE \/v1\/schedule\/[\w-]+\.[\w-]+$/.test(x)));
    assert.ok((await k.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS_DEVICE, { types: ['push.sync'] }))).length >= 2);
  } finally {
    await k.stop();
  }
});

test('a notification shown means its copy left the relay: forgotten without a DELETE', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    k.mirror.delivered([{ kind: 'shown', key: `${k.trip}|${w.id}`, scope: k.trip, watch: w.id, t: at('10:00:30') }]);
    await k.mirror.settled();
    assert.equal((await k.mirror.status()).waiting, 0);
  } finally {
    await k.stop();
  }
});

/** How far ahead of its sending each reminder posted from here on is, in order: "on again" 0, a test TEST_IN_MS. @param {any} k */
function aheadOfEach(k) {
  /** @type {number[]} */
  const ahead = [];
  const through = k.mirror.fetch;
  k.mirror.fetch = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
    if (init?.method === 'POST') ahead.push(JSON.parse(String(init.body)).sendAt - k.clock.now());
    return through(url, init);
  };
  return ahead;
}

test('the test notification reaches the push service 15 s later; with nothing to send it is the one request, and what waits to be sent goes before it', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    const from = k.net.calls.length;
    await k.mirror.test();
    assert.equal(k.net.calls.length, from + 1, 'nothing to send: one request, the test');
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('16:00') }, fallback: 'Tea time.' }); // the mirror hasn't looked at it yet
    const ahead = aheadOfEach(k);
    await k.mirror.test();
    assert.deepEqual(ahead, [at('16:00') + GRACE_MS - k.clock.now(), TEST_IN_MS]);
    await k.deliver(k.clock.now() + TEST_IN_MS);
    assert.match(k.pushed().at(-1).body, /^A test/);
  } finally {
    await k.stop();
  }
});

test("a test notification after the relay's key changed: annai subscribes with the new key, the test comes, and what waits is sent anew", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('16:00') }, fallback: 'Tea time.' });
    await k.flush();
    k.env.VAPID_KEY = await newVapidJwk();
    await k.mirror.test();
    assert.equal(k.source.made, 2);
    assert.equal(k.source.sub.serverKey, await k.key());
    await k.deliver(k.clock.now() + 15_000);
    assert.deepEqual(k.pushed().slice(-2).map((p) => p.body.slice(0, 6)), ['Notifi', 'A test']);
    await k.flush();
    assert.equal((await k.waiting()).filter((x) => x.endpoint === k.source.sub.endpoint).length, 1, 'the reminder waits with the new key');
  } finally {
    await k.stop();
  }
});

test('a test notification that needs a new subscription (a new key at the relay, or none on the phone): what waited is at the relay again before the test goes', async () => {
  for (const why of ['key', 'none']) {
    const k = await pushKit({ live: false });
    try {
      await k.mirror.turnOn(RELAY);
      for (const hhmm of ['16:00', '17:00']) await k.live.setWatch(k.trip, { when: { type: 'time', at: iso(hhmm) }, fallback: `At ${hhmm}.` });
      await k.flush();
      if (why === 'key') k.env.VAPID_KEY = await newVapidJwk();
      else await k.source.unsubscribe();
      const sent = aheadOfEach(k);
      await k.mirror.test(); // and nothing after it: a phone locked now freezes the page
      const [tea, supper] = ['16:00', '17:00'].map((hhmm) => at(hhmm) + GRACE_MS);
      assert.deepEqual(sent.slice(-4), [-MIN, tea - k.clock.now(), supper - k.clock.now(), TEST_IN_MS], `${why}: "on again", what waited, then the test`);
      const mine = (await k.waiting()).filter((x) => x.endpoint === k.source.sub.endpoint).map((x) => x.sendAt).sort();
      assert.deepEqual(mine, [k.clock.now() + TEST_IN_MS, tea, supper], why);
      assert.equal((await k.mirror.status()).waiting, 2, why);
      await k.deliver(k.clock.now() + TEST_IN_MS);
      assert.match(k.pushed().at(-1).body, /^A test/, why);
    } finally {
      await k.stop();
    }
  }
});

test('"Notifications are on again" is written down before it is sent: a phone too full to write is not greeted at each sync, one that can write is greeted once, and a greeting that did not get there comes at the next sync', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    const again = () => k.pushed().filter((p) => /on again/.test(p.body)).length;
    // A new subscription while nothing waits: the file says no greeting yet, and no problem.
    k.source.sub = null;
    await k.mirror.sync();
    const { hello, problem } = await k.ws.readJSON(SYS_DEVICE, FILE);
    assert.deepEqual([hello, problem], [null, null]);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('16:00') }, fallback: 'Tea time.' });
    const write = k.ws.write.bind(k.ws);
    k.ws.write = /** @type {any} */ (async (/** @type {any[]} */ ...a) => {
      if (a[1] === FILE) throw new StorageFullError();
      return /** @type {any} */ (write)(...a);
    });
    for (let i = 0; i < 3; i++) await assert.rejects(k.mirror.sync(), StorageFullError);
    assert.equal(again(), 0, 'no notification while it cannot be written down');
    k.ws.write = write;
    // It can write now, and the greeting doesn't get to the relay: the next sync has it.
    const through = k.mirror.fetch;
    k.mirror.fetch = async (url, init) => {
      if (init?.method === 'POST') throw new TypeError('Failed to fetch');
      return through(url, init);
    };
    await k.mirror.sync();
    k.mirror.fetch = through;
    await k.mirror.sync();
    assert.equal(again(), 1);
    await k.mirror.sync();
    assert.equal(again(), 1);
    assert.equal((await k.waiting()).filter((x) => x.endpoint === k.source.sub.endpoint).length, 1);
  } finally {
    await k.stop();
  }
});

test('annai closed after "on again" is written down and before it is sent: the relay asks for a first notification, and it comes with the reminders', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('16:00') }, fallback: 'Tea time.' });
    await k.flush();
    // The phone's subscription is gone; the new one's greeting gets no answer, and annai is closed on it.
    const through = k.mirror.fetch;
    /** @type {(v?: unknown) => void} */
    let asked = () => {};
    const sending = new Promise((resolve) => { asked = resolve; });
    k.mirror.fetch = async (url, init) => {
      if (init?.method !== 'POST') return through(url, init);
      asked();
      return new Promise(() => {});
    };
    k.source.sub = null;
    await Promise.race([sending, k.mirror.sync()]);
    assert.equal((await k.ws.readJSON(SYS_DEVICE, FILE)).hello?.endpoint, k.source.sub.endpoint, 'written down before it is sent');
    await k.reopen();
    await k.flush(2 * MIN);
    assert.equal(k.pushed().filter((p) => /on again/.test(p.body)).length, 1);
    assert.equal((await k.waiting()).filter((x) => x.endpoint === k.source.sub.endpoint).length, 1);
  } finally {
    await k.stop();
  }
});

test("a test notification at a relay that calls each key a changed one: asked twice, then said", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    const through = k.mirror.fetch;
    let refused = 0;
    k.mirror.fetch = async (url, init) => {
      if (url.endsWith('/v1/vapid')) return through(url, init);
      refused++;
      return new Response(JSON.stringify({ error: 'key', message: 'key' }), { status: 409 });
    };
    await assert.rejects(k.mirror.test(), (e) => e instanceof RelayError && e.code === 'key');
    assert.equal(refused, 2);
  } finally {
    await k.stop();
  }
});

const OTHER = 'https://relay.example';

/**
 * A phone with two reminders waiting at the relay, and a second relay at OTHER with a key of its own. lose(): the connection to the
 * next relay that gives its key goes just after, so the new subscription's "Notifications are on" never gets there.
 */
async function halfway() {
  const k = await pushKit({ live: false });
  const other = await relayRig(() => k.clock.now(), k.service);
  const through = k.mirror.fetch;
  let losing = false;
  k.mirror.fetch = async (url, init) => {
    const there = url.startsWith(OTHER);
    const res = await (there ? other.relayFetch(url, init) : through(url, init));
    if (losing && url.endsWith('/v1/vapid')) {
      losing = false;
      (there ? other : k).net.down.add(new URL(url).host);
    }
    return res;
  };
  await k.mirror.turnOn(RELAY);
  for (const [hhmm, words] of [['16:00', 'Tea time.'], ['17:00', 'Supper.']]) await k.live.setWatch(k.trip, { when: { type: 'time', at: iso(hhmm) }, fallback: words });
  await k.flush();
  /** How many of a relay's reminders are for the subscription the phone has now. @param {any[]} list */
  const reach = (list) => list.filter((x) => x.endpoint === k.source.sub.endpoint).length;
  return { k, other, reach, lose: () => { losing = true; } };
}

test("a test notification after the relay's key changed, the relay lost before the new subscription's first notification: what waits is there once it answers, with no tap", async () => {
  const { k, reach, lose } = await halfway();
  try {
    k.env.VAPID_KEY = await newVapidJwk();
    lose();
    await assert.rejects(k.mirror.test(), (e) => e instanceof RelayError && e.code === 'offline');
    await k.flush(MIN);
    k.net.down.clear();
    await k.flush(10 * MIN);
    assert.equal(k.source.sub.serverKey, await k.key());
    assert.equal(reach(await k.waiting()), 2);
  } finally {
    await k.stop();
  }
});

/**
 * The reminders wait at the old relay again, for the subscription the phone has now, made with the key that relay signs with (the push
 * service takes nothing else). What waited for one annai ended may wait there too: it can't show.
 * @param {Awaited<ReturnType<typeof halfway>>['k']} k @param {(list: any[]) => number} reach
 */
async function backAtHome(k, reach) {
  assert.equal((await k.mirror.status()).relay, RELAY, 'the old address is the saved one');
  assert.equal(k.source.sub.serverKey, await k.key());
  assert.equal(reach(await k.waiting()), 2);
}

test('Save address, the new relay lost after its key: the error, the old address stays saved and the reminders are back at its relay by themselves; saved again once it answers, they move', async () => {
  const { k, other, reach, lose } = await halfway();
  try {
    lose();
    await assert.rejects(k.mirror.setRelay(OTHER), (/** @type {any} */ e) => /couldn't reach the relay at relay\.example/.test(e.shown) && !/Nothing was turned on|Turn on notifications/.test(e.shown));
    await k.flush(MIN);
    await backAtHome(k, reach);
    other.net.down.clear();
    await k.mirror.setRelay(OTHER);
    await k.flush();
    assert.equal(reach(await other.env.RELAY.waiting()), 2);
    assert.equal(reach(await k.waiting()), 0, 'none at the old relay for the subscription the phone has now');
  } finally {
    await k.stop();
  }
});

test('Save address on a phone too full to write: the error, the old address stays saved, and nothing is said over and over; with room again the reminders are back at its relay by themselves', async () => {
  const { k, reach } = await halfway();
  try {
    const write = k.ws.write.bind(k.ws);
    k.ws.write = /** @type {any} */ (async (/** @type {any[]} */ ...a) => {
      if (a[1] === FILE) throw new StorageFullError();
      return /** @type {any} */ (write)(...a);
    });
    await assert.rejects(k.mirror.setRelay(OTHER), StorageFullError);
    const shown = k.pushed().length; // the new relay's "Notifications are on" came before the write
    await k.flush(10 * MIN);
    assert.equal(k.pushed().length, shown, 'no notification while it cannot be written down');
    assert.equal(k.source.made, 3, 'and one new subscription with the old key, no more');
    k.ws.write = write;
    await k.flush(2 * MIN);
    await backAtHome(k, reach);
  } finally {
    await k.stop();
  }
});

test('Save address, annai closed after the new subscription and before it is written down: opened again, the reminders are back at the old relay by themselves', async () => {
  const { k, reach } = await halfway();
  try {
    // The new relay's first notification gets no answer, and annai is closed on it.
    const through = k.mirror.fetch;
    /** @type {(v?: unknown) => void} */
    let asked = () => {};
    const sending = new Promise((resolve) => { asked = resolve; });
    k.mirror.fetch = async (url, init) => {
      if (url.startsWith(OTHER) && init?.method === 'POST') {
        asked();
        return new Promise(() => {});
      }
      return through(url, init);
    };
    await Promise.race([sending, k.mirror.setRelay(OTHER)]); // a Save that fails before it gets that far fails the row
    await k.reopen();
    await k.flush();
    await backAtHome(k, reach);
  } finally {
    await k.stop();
  }
});

test('Save address, a new address with the same key, lost before its first notification: the old one stays saved and keeps the reminders', async () => {
  const { k, other, reach, lose } = await halfway();
  try {
    other.env.VAPID_KEY = k.env.VAPID_KEY;
    lose();
    await assert.rejects(k.mirror.setRelay(OTHER));
    await k.mirror.sync(); // the next one, whatever brings it
    await k.flush();
    await backAtHome(k, reach);
    assert.equal(k.source.made, 1, 'the same subscription all along');
  } finally {
    await k.stop();
  }
});

/** The phone's next subscribe fails once, as a browser's does when its push service can't be reached. @param {{ source: ReturnType<typeof import('./push-kit.js').fakeSource> }} k */
function unreachedOnce(k) {
  const real = k.source.subscribe;
  k.source.subscribe = async () => {
    k.source.subscribe = real;
    throw new DOMException('Registration failed - push service error', 'AbortError');
  };
}

/** Every subscribe fails that way until back(); tries counts them. @param {{ source: ReturnType<typeof import('./push-kit.js').fakeSource> }} k */
function unreached(k) {
  const real = k.source.subscribe;
  const push = { tries: 0, back: () => { k.source.subscribe = real; } };
  k.source.subscribe = async () => {
    push.tries++;
    throw new DOMException('Registration failed - push service error', 'AbortError');
  };
  return push;
}

/** What the Notifications screen says of a push service that isn't reached (why), and its card (what closing annai costs). */
const UNREACHED_WORDS = "The phone's push service couldn't be reached. annai tries again by itself.";
const UNREACHED_CARD = { title: 'Notifications are off', body: 'Reminders reach you only while annai is open. annai tries again by itself.' };

/** The screens' words of a failure hold these. @param {RegExp} words */
const says = (words) => (/** @type {any} */ e) => words.test(e.shown);
const UNREACHED = /^The phone's push service couldn't be reached\./;

test('Save address, the push service not reached for the new subscription: it says so, the old address stays, and the reminders are back at its relay by themselves', async () => {
  const { k, reach } = await halfway();
  try {
    unreachedOnce(k);
    await assert.rejects(k.mirror.setRelay(OTHER), says(/^The phone's push service couldn't be reached\.$/)); // on already: nothing stayed off
    await k.flush();
    await backAtHome(k, reach);
    assert.equal(k.notices.length, 0, 'and no card');
  } finally {
    await k.stop();
  }
});

test("a first Turn on that can't subscribe says why in annai's words, and that nothing was turned on: the push service not reached, or annai's offline service not running yet", async () => {
  const k = await pushKit({ live: false });
  try {
    unreachedOnce(k);
    await assert.rejects(k.mirror.turnOn(RELAY), says(/^The phone's push service couldn't be reached\. Nothing was turned on: check the connection, then tap Turn on notifications again\.$/));
    // annai's own words for what stops a subscribe (src/ui/push.js registration) stay: the push service was never asked.
    k.source.subscribe = async () => { throw new Error("annai's offline service isn't running yet. Try again in a moment."); };
    await assert.rejects(k.mirror.turnOn(RELAY), says(/^annai's offline service isn't running yet\. Try again in a moment\. Nothing was turned on/));
    assert.equal((await k.mirror.status()).on, false);
    assert.equal(k.notices.length, 0, 'and no card');
  } finally {
    await k.stop();
  }
});

test("a test notification after a subscribe that wasn't reached: it says so while the push service isn't, and once it answers annai subscribes and the test comes", async () => {
  const { k, reach } = await halfway();
  try {
    k.env.VAPID_KEY = await newVapidJwk();
    unreachedOnce(k);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('18:00') }, fallback: 'Bed.' });
    await k.mirror.sync(); // the relay says the key is wrong: the old subscription ends, and the new one isn't made
    assert.equal(k.source.sub, null);
    const push = unreached(k);
    await assert.rejects(k.mirror.test(), says(UNREACHED));
    push.back();
    await k.mirror.test();
    assert.equal(k.source.sub.serverKey, await k.key());
    await k.deliver(k.clock.now() + 15_000);
    assert.match(k.pushed().at(-1).body, /^A test/);
    await k.flush();
    assert.equal(reach(await k.waiting()), 3, 'what waited follows');
  } finally {
    await k.stop();
  }
});

test('a test notification with no subscription there, the phone refusing a new one: it says the phone turned them off, and the next sync brings Turn on notifications', async () => {
  const { buttonsFor } = await import('../../src/ui/screens/notifications.js');
  const { k } = await halfway();
  try {
    k.source.sub = null;
    k.source.subscribe = async () => { throw new DOMException('Permission denied.', 'NotAllowedError'); }; // the permission still reads granted, as on an iPhone that wants a tap
    await assert.rejects(k.mirror.test(), says(/^The phone turned annai's notifications off/));
    await k.flush();
    assert.deepEqual(buttonsFor(await k.mirror.status()), ['on', 'off']);
  } finally {
    await k.stop();
  }
});

test('the phone refuses the new subscription: after Save a card says it turned notifications off; after a new key, the same pass marks it as needing a tap', async () => {
  const { k } = await halfway();
  try {
    const real = k.source.subscribe;
    k.source.subscribe = async () => { throw new DOMException('Permission denied.', 'NotAllowedError'); };
    await assert.rejects(k.mirror.setRelay(OTHER), says(/^The phone turned annai's notifications off/));
    await k.flush();
    assert.equal(k.notices.length, 1, 'the card comes by itself');
    assert.match(k.notices[0].body, /tap Turn on notifications/);
    assert.equal((await k.mirror.status()).problem?.needsYou, true);
    // A new key, and the phone refuses the subscription made for it.
    k.source.subscribe = real;
    await k.mirror.turnOn();
    await k.flush();
    k.env.VAPID_KEY = await newVapidJwk();
    k.source.subscribe = async () => { throw new DOMException('Permission denied.', 'NotAllowedError'); };
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('18:00') }, fallback: 'Bed.' });
    await k.mirror.sync(); // one pass: a second would find no subscription and say it from there
    const { problem } = await k.mirror.status();
    assert.equal(problem?.needsYou, true);
    assert.match(String(problem?.message), /tap Turn on notifications/);
    assert.equal(k.notices.length, 2, 'and its card, in that pass');
    assert.match(k.notices[1].body, /tap Turn on notifications/);
    assert.equal(k.cards.size, 1, 'on show after it: the subscription that pass began with is over');
  } finally {
    await k.stop();
  }
});

test('the push service not reached in a sync: one card at once and no more over several tries, tried again by itself, and the reminders wait again', async () => {
  const { k, reach } = await halfway();
  try {
    const push = unreached(k);
    k.source.sub = null; // the phone lost its subscription
    await k.mirror.sync();
    assert.deepEqual(k.notices, [UNREACHED_CARD], 'at once');
    const st = await k.mirror.status();
    assert.equal(st.problem?.needsYou, false);
    assert.equal(st.problem?.message, UNREACHED_WORDS);
    assert.equal(st.waiting, 0, 'nothing waits for a phone with no subscription');
    await k.flush(10 * MIN); // tried again after 1, 2 and 4 minutes
    assert.equal(push.tries, 4);
    assert.equal(k.notices.length, 1, 'one card, however many tries');
    push.back();
    await k.flush(10 * MIN);
    await backAtHome(k, reach);
    assert.equal((await k.mirror.status()).problem, null);
  } finally {
    await k.stop();
  }
});

test('after a Save or a test button that could not subscribe, the push service still not reached: one card; a Save\'s comes from the sync that follows, a test\'s from the sync it makes first', async () => {
  for (const how of ['Save', 'test']) {
    const { k } = await halfway();
    try {
      unreached(k);
      if (how === 'test') k.source.sub = null; // the phone lost its subscription
      await assert.rejects(how === 'Save' ? k.mirror.setRelay(OTHER) : k.mirror.test(), says(UNREACHED), how);
      assert.deepEqual(k.notices, how === 'Save' ? [] : [UNREACHED_CARD], `${how}: the screen says it`);
      await k.flush();
      assert.deepEqual(k.notices, [UNREACHED_CARD], how);
    } finally {
      await k.stop();
    }
  }
});

test('a push service not reached and a phone that refuses each bring their own card in one run, whichever comes first, and each once', async () => {
  for (const turns of [['unreached', 'refused'], ['refused', 'unreached']]) {
    const { k } = await halfway();
    try {
      const real = k.source.subscribe;
      k.source.sub = null;
      for (const how of [...turns, ...turns]) {
        k.source.subscribe = real;
        if (how === 'unreached') unreached(k);
        else k.source.subscribe = async () => { throw new DOMException('Permission denied.', 'NotAllowedError'); };
        await k.mirror.sync();
      }
      const kind = (/** @type {any} */ n) => (n.body === UNREACHED_CARD.body ? 'unreached' : /tap Turn on notifications/.test(n.body) ? 'refused' : n.body);
      assert.deepEqual(k.notices.map(kind), turns);
      assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ['Notifications are off', 'Notifications are off']);
    } finally {
      await k.stop();
    }
  }
});

/** The phone lost its subscription and refuses a new one, though the permission still reads granted, as on an iPhone that wants a tap. @param {any} k @returns {() => void} it takes one again */
function refusing(k) {
  const real = k.source.subscribe;
  k.source.sub = null;
  k.source.subscribe = async () => { throw new DOMException('Permission denied.', 'NotAllowedError'); };
  return () => { k.source.subscribe = real; };
}

test('the card "Notifications are off" goes once a subscription again, one made anew or its old one back, has the reminders at the relay; with the relay not reached it stays, and goes with the retry; a second loss in the same run brings a card again', async () => {
  const { k } = await halfway();
  try {
    const old = k.source.sub;
    const back = refusing(k);
    await k.mirror.sync();
    assert.equal(k.cards.size, 1);
    await k.mirror.sync();
    assert.equal(k.notices.length, 1, 'refused again: no second card');
    back();
    await k.mirror.sync();
    assert.equal(k.cards.size, 0, 'made anew');
    // Lost again, the push service not reached this time; then the phone gets its old address back, and the relay is down.
    const push = unreached(k);
    k.source.sub = null;
    await k.mirror.sync();
    assert.deepEqual([...k.cards], [UNREACHED_CARD]);
    push.back();
    k.source.sub = old;
    k.net.offline = true;
    await k.mirror.sync();
    assert.deepEqual([...k.cards], [UNREACHED_CARD], 'its old one back, the relay not reached: nothing reaches a closed annai yet');
    k.net.offline = false;
    await k.flush(10 * MIN);
    assert.equal(k.cards.size, 0, 'it goes with the retry');
    refusing(k);
    await k.mirror.sync();
    assert.equal(k.cards.size, 1, 'the same kind a second time in this run');
    assert.equal(k.notices.length, 3);
  } finally {
    await k.stop();
  }
});

test("the card goes once the reminders are at the relay in use, also in a pass where calling one off at an old relay fails", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('16:00') }, fallback: 'Tea time.' });
    await k.flush();
    k.net.down.add(new URL(RELAY).host); // the old relay is gone
    await k.mirror.setRelay('https://relay.example');
    const old = k.source.sub;
    const back = refusing(k);
    await k.mirror.sync();
    assert.equal(k.cards.size, 1);
    back();
    k.source.sub = old; // its old address: what waits at the old relay is still to be called off
    await k.mirror.sync();
    const st = await k.mirror.status();
    assert.match(String(st.problem?.message), /old relay/, 'that pass failed to call it off');
    assert.deepEqual([st.waiting, k.cards.size], [1, 0]);
  } finally {
    await k.stop();
  }
});

test('both cards of one loss go together, and Turn off takes them down, before the relay answers', async () => {
  const { k } = await halfway();
  try {
    const push = unreached(k);
    k.source.sub = null;
    await k.mirror.sync();
    push.back();
    refusing(k);
    await k.mirror.sync();
    assert.equal(k.cards.size, 2);
    /** @type {() => void} */
    let open = () => {};
    k.net.hold = new Promise((r) => { open = () => r(undefined); });
    const off = k.mirror.turnOff();
    for (let i = 0; i < 200 && k.cards.size; i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(k.cards.size, 0);
    open();
    await off;
  } finally {
    await k.stop();
  }
});

test('a subscription the relay says is gone, which the phone still hands out, neither takes the card down nor brings another at each try', async () => {
  const { k } = await halfway();
  try {
    const dead = k.source.sub;
    k.service.drop(dead.endpoint);
    k.source.unsubscribe = async () => { throw new Error('not now'); }; // the phone keeps it
    const real = k.mirror.fetch;
    k.mirror.fetch = async (url, init) => (init?.method === 'POST' ? new Response(JSON.stringify({ error: 'gone', message: 'Gone.' }), { status: 410, headers: { 'Content-Type': 'application/json' } }) : real(url, init));
    unreached(k);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('18:00') }, fallback: 'Bed.' });
    await k.mirror.sync();
    assert.deepEqual([...k.cards], [UNREACHED_CARD]);
    await k.flush(10 * MIN);
    assert.deepEqual(k.notices, [UNREACHED_CARD], 'one card, however many tries');
    assert.equal(k.cards.size, 1, 'and it stays');
  } finally {
    await k.stop();
  }
});

test("a card from before the shell is up is shown once it is, and what takes it down works on either side of that (main.js)", async () => {
  const src = readFileSync(new URL('../../src/app/main.js', import.meta.url), 'utf8');
  const from = src.indexOf('  const early = new Set();');
  const lines = src.slice(from, src.indexOf('  push = new PushMirror(', from));
  const up = '  for (const show of early) show();\n';
  assert.ok(from > 0 && src.includes(up));
  /** @type {Set<string>} */
  const shown = new Set();
  const page = new Function('shell', `${lines}
    return { card: (n) => pushCard(n), up: () => { pushCard = shell;\n${up} } };`)((/** @type {string} */ n) => { shown.add(n); return () => { shown.delete(n); }; });
  const [first, second] = [page.card('first'), page.card('second')];
  first(); // mended before the shell is up
  page.up();
  assert.deepEqual([...shown], ['second']);
  second();
  assert.deepEqual([...shown], []);
  const third = page.card('third');
  assert.deepEqual([...shown], ['third']);
  third();
  assert.deepEqual([...shown], []);
});

test('the push service not reached after the relay got a new key: one card, tried again by itself with that key, and the reminders wait again', async () => {
  const { k, reach } = await halfway();
  try {
    k.env.VAPID_KEY = await newVapidJwk();
    unreachedOnce(k);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('18:00') }, fallback: 'Bed.' });
    await k.mirror.sync(); // the relay says the key is wrong, and the new subscription isn't made
    const { problem } = await k.mirror.status();
    assert.equal(problem?.needsYou, false);
    assert.match(String(problem?.message), /annai tries again by itself\.$/);
    assert.deepEqual(k.notices, [UNREACHED_CARD]);
    await k.flush(2 * MIN);
    assert.equal(k.source.made, 2, 'one new subscription, with the new key');
    assert.equal(k.source.sub.serverKey, await k.key());
    assert.equal(reach(await k.waiting()), 3);
  } finally {
    await k.stop();
  }
});

test("after the relay's new key the old subscription is ended and none is made (the push service not reached, or the phone refusing): nothing is said to wait, and all is sent again once one is made", async () => {
  for (const name of ['AbortError', 'NotAllowedError']) {
    const { k, reach } = await halfway();
    try {
      const real = k.source.subscribe;
      k.source.subscribe = async () => { throw new DOMException('no', name); };
      k.env.VAPID_KEY = await newVapidJwk();
      await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('18:00') }, fallback: 'Bed.' });
      const from = k.net.calls.length;
      await k.mirror.sync();
      assert.equal((await k.mirror.status()).waiting, 0, `${name}: at once`);
      k.source.subscribe = real;
      if (name === 'NotAllowedError') await k.mirror.sync(); // no retry of its own: the next time annai looks
      await k.flush(2 * MIN);
      assert.deepEqual([reach(await k.waiting()), (await k.mirror.status()).waiting], [3, 3], name);
      assert.deepEqual(k.net.calls.slice(from).filter((c) => c.method === 'DELETE'), [], `${name}: nothing to call off for an ended subscription`);
    } finally {
      await k.stop();
    }
  }
});

// 40 waiting, and the relay's own limit of 60 requests a minute: each of them called off before being sent anew would be 80.
for (const how of /** @type {const} */ (['the test button after a new key at the relay', 'the test button with no subscription there', 'Save address', 'a sync that finds no subscription', 'a sync that finds one made with another key', "a sync that hears of the relay's new key"])) {
  test(`40 reminders waiting, ${how}: nothing is called off for the ended subscription, so all are back at once, and each rings once`, async () => {
    const { k, other, reach } = await halfway();
    try {
      for (let i = 0; i < 38; i++) await k.live.setWatch(k.trip, { when: { type: 'time', at: new Date(at('18:00') + i * 10 * MIN).toISOString().replace('.000Z', 'Z') }, fallback: `No. ${i}.` });
      await k.flush(2 * MIN); // past the relay's minute
      assert.equal(reach(await k.waiting()), 40);
      const from = k.net.calls.length;
      if (how === 'the test button after a new key at the relay') {
        k.env.VAPID_KEY = await newVapidJwk();
        await k.mirror.test(); // and nothing after it: a phone locked now freezes the page
      } else if (how === 'the test button with no subscription there') {
        await k.source.unsubscribe();
        await k.mirror.test();
      } else if (how === 'Save address') {
        await k.mirror.setRelay(OTHER);
      } else if (how === 'a sync that finds no subscription') {
        await k.source.unsubscribe();
        await k.mirror.sync();
      } else if (how === 'a sync that finds one made with another key') {
        await k.source.unsubscribe(); // as after a Save that failed
        await k.source.subscribe(await relayClient({ base: OTHER, fetch: other.relayFetch }).vapid());
        await k.mirror.sync();
      } else {
        k.env.VAPID_KEY = await newVapidJwk();
        await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('17:30') }, fallback: 'Bed.' });
        await k.mirror.sync(); // the relay says the key is wrong: a new subscription, and a sync half a second on
        await k.flush();
      }
      const there = how === 'Save address' ? await other.env.RELAY.waiting() : await k.waiting();
      const all = how === "a sync that hears of the relay's new key" ? 41 : 40;
      assert.equal(reach(there.filter((x) => x.sendAt >= at('16:00'))), all);
      assert.equal(Object.keys(await k.store.tx(['secrets'], 'readonly', (x) => x.getSecret(TOKENS))).length, all, 'no token kept for the ended one');
      await k.flush(); // the sync that turning on asks for, half a second on
      assert.deepEqual([...k.net.calls.slice(from), ...other.net.calls].filter((c) => c.method === 'DELETE'), [], 'no call-off asked');
      k.sensors.visible(false); // only a relay can say it now
      await k.settle();
      await k.deliver(at('16:00') + GRACE_MS);
      await other.env.RELAY.runDue();
      assert.equal(k.pushed().filter((p) => p.body === 'Tea time.').length, 1);
      const left = [...await k.waiting(), ...await other.env.RELAY.waiting()];
      assert.ok(left.every((x) => x.endpoint === k.source.sub.endpoint), "the ended subscription's are forgotten at the first one refused");
    } finally {
      await k.stop();
    }
  });
}

/** What the relay was asked to call off, from the call at from on. @param {any} k @param {number} from */
const calledOff = (k, from) => k.net.calls.slice(from).filter((/** @type {any} */ c) => c.method === 'DELETE').length;

/** Each reminder's time comes with annai closed: each rings once. @param {Awaited<ReturnType<typeof halfway>>['k']} k @param {[string, string][]} reminders */
async function ringOnce(k, reminders) {
  k.sensors.visible(false);
  await k.settle();
  for (const [hhmm] of reminders) await k.deliver(at(hhmm) + GRACE_MS);
  const words = reminders.map(([, w]) => w);
  assert.deepEqual(k.pushed().map((p) => p.body).filter((b) => words.includes(b)), words);
}

const TWO = /** @type {[string, string][]} */ ([['16:00', 'Tea time.'], ['17:00', 'Supper.']]);

/** A phone that can't end its subscription: unsubscribe rejects (src/ui/push.js hands the browser's own error on). */
const cantEnd = async () => { throw new DOMException('The subscription could not be removed.', 'AbortError'); };

/** How many "notifications are on" reached the phone. @param {any} k */
const greetings = (k) => k.pushed().filter((/** @type {any} */ p) => String(p.key).startsWith('hello|')).length;

/**
 * A phone that hands the same address back after the subscription was given up: WebKit's unsubscribe answers before Apple is asked to
 * drop the address, and only logs a failure of that. The next subscribe with the same relay key gets the address again, with new keys,
 * with which nothing sent before can be read.
 * @param {Awaited<ReturnType<typeof halfway>>['k']} k
 */
function sameAddress(k) {
  const had = k.source.sub;
  const make = k.source.subscribe;
  k.source.unsubscribe = async () => { k.source.sub = null; }; // the push service never hears of it
  k.source.subscribe = async (key) => {
    if (!k.source.sub && key === had.key) k.source.sub = { ...await k.service.rekey(had.endpoint), key };
    return make(key);
  };
}

for (const how of /** @type {const} */ (['Save address whose link drops halfway', 'the subscription just lost, then the test button'])) {
  test(`the same address handed back with new keys, ${how}: what waited is at the relay anew, and each rings once`, async () => {
    const { k, lose } = await halfway();
    try {
      const address = k.source.sub.endpoint;
      sameAddress(k);
      if (how === 'Save address whose link drops halfway') {
        lose();
        await assert.rejects(k.mirror.setRelay(OTHER), (e) => e instanceof RelayError && e.code === 'offline');
        await k.flush(MIN);
      } else {
        await k.source.unsubscribe();
        await k.mirror.test();
      }
      assert.equal(k.source.sub.endpoint, address, 'the same address');
      assert.equal(greetings(k), 1);
      await ringOnce(k, TWO);
    } finally {
      await k.stop();
    }
  });
}

for (const how of /** @type {const} */ (['Turn on again', 'Save address to a relay with the same key'])) {
  test(`the same address handed back with new keys at ${how}, the first notification lost: what waited is at the relay anew, and each rings once`, async () => {
    const { k, other } = await halfway();
    try {
      other.env.VAPID_KEY = k.env.VAPID_KEY;
      sameAddress(k);
      await k.source.unsubscribe(); // as after the phone lost it
      const at = how === 'Turn on again' ? RELAY : OTHER;
      const through = k.mirror.fetch;
      k.mirror.fetch = async (url, init) => {
        if (init?.method !== 'POST' || !url.startsWith(at)) return through(url, init);
        k.mirror.fetch = through;
        throw new TypeError('Failed to fetch');
      };
      await assert.rejects(how === 'Turn on again' ? k.mirror.turnOn() : k.mirror.setRelay(OTHER), (e) => e instanceof RelayError && e.code === 'offline');
      await k.flush(); // the sync Turn on asked for
      assert.equal((await k.mirror.status()).relay, RELAY, 'nothing moved');
      await ringOnce(k, TWO);
    } finally {
      await k.stop();
    }
  });
}

test('the same address handed back with new keys on a phone too full to write: with room again, what waited is at the relay anew, and each rings once', async () => {
  const { k } = await halfway();
  try {
    sameAddress(k);
    await k.source.unsubscribe();
    const write = k.ws.write.bind(k.ws);
    k.ws.write = /** @type {any} */ (async (/** @type {any[]} */ ...a) => {
      if (a[1] === FILE) throw new StorageFullError();
      return /** @type {any} */ (write)(...a);
    });
    await assert.rejects(k.mirror.sync(), (e) => e instanceof StorageFullError);
    k.ws.write = write;
    await k.flush(MIN); // tried again by itself
    await ringOnce(k, TWO);
  } finally {
    await k.stop();
  }
});

test('the browser gives the same address new keys by itself: what waited is called off and sent anew, and each rings once', async () => {
  const { k } = await halfway();
  try {
    const from = k.net.calls.length;
    k.source.sub = { ...await k.service.rekey(k.source.sub.endpoint), key: k.source.sub.key };
    await k.mirror.sync();
    await k.flush();
    await k.mirror.sync(); // the new keys are written down: once, and no more
    assert.equal(calledOff(k, from), 2);
    await ringOnce(k, TWO);
  } finally {
    await k.stop();
  }
});

test("a file written before annai kept a digest of the keys takes the phone's as they are: nothing is called off or sent, and each rings once", async () => {
  const { k } = await halfway();
  try {
    const { made, ...old } = await k.ws.readJSON(SYS_DEVICE, FILE);
    assert.match(made, /^[0-9a-f]{16}$/);
    await k.ws.write(SYS_DEVICE, FILE, old, { author: 'system' });
    const from = k.net.calls.length;
    await k.mirror.sync();
    assert.equal(k.net.calls.length, from, 'nothing asked of the relay');
    assert.equal((await k.ws.readJSON(SYS_DEVICE, FILE)).made, made, 'and they are written down');
    await ringOnce(k, TWO);
  } finally {
    await k.stop();
  }
});

// Two trips happening at once: the copies of the one not in play wait to be talked in and aren't made anew (spec §11.6), so a call-off loses them.
test("two trips at once, the same subscription handed back: nothing is called off, so the other trip's copy stays and rings once", async () => {
  const { createTrip } = await import('../../src/core/scopes.js');
  const { record } = await import('../../src/core/agent/log.js');
  const k = await pushKit({ plan: { tea: TEA }, live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    const yosemite = await createTrip(k.ws, { title: 'Yosemite', start: '2026-11-27', end: '2026-11-28' });
    await record(k.store, yosemite, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'hello']], now: k.clock.now() });
    k.agent.opened(yosemite);
    await k.flush(MIN);
    assert.equal(k.live.play, yosemite);
    const get = k.source.get;
    k.source.get = async () => { k.source.get = get; return null; };
    const from = k.net.calls.length;
    await k.mirror.sync();
    assert.equal(calledOff(k, from), 0);
    await k.deliver(at('15:45') + GRACE_MS);
    assert.equal(k.pushed().filter((p) => p.key === `${k.trip}|plan:tea:coming-up|${at('16:00')}`).length, 1);
  } finally {
    await k.stop();
  }
});

test('the same address handed back with new keys, annai closed at any request of the call-offs: opened again, each rings once', async () => {
  // At the first or the second call-off: before the relay has it, or before its answer is back.
  for (const [n, heard] of /** @type {[number, boolean][]} */ ([[1, false], [1, true], [2, false], [2, true]])) {
    const { k } = await halfway();
    try {
      sameAddress(k);
      await k.source.unsubscribe(); // as after the phone lost it
      const through = k.mirror.fetch;
      let asked = 0;
      /** @type {(v?: unknown) => void} */
      let closed = () => {};
      const closing = new Promise((resolve) => { closed = resolve; });
      k.mirror.fetch = async (url, init) => {
        if (init?.method !== 'DELETE' || ++asked !== n) return through(url, init);
        if (heard) await through(url, init);
        closed();
        return new Promise(() => {});
      };
      await Promise.race([closing, k.mirror.sync()]);
      assert.equal(asked, n, 'closed at this call-off');
      await k.reopen();
      await k.flush();
      await ringOnce(k, TWO);
    } finally {
      await k.stop();
    }
  }
});

for (const how of /** @type {const} */ (["the phone not ending it (the relay's key now written with padding)", "the subscription can't be read just then"])) {
  test(`Turn on again, ${how}: the same one is handed back, so it lives on: nothing is called off, the phone is greeted, and each rings once`, async () => {
    const { k } = await halfway();
    try {
      const from = k.net.calls.length;
      const had = k.source.sub;
      const through = k.mirror.fetch;
      if (how === "the subscription can't be read just then") {
        const get = k.source.get;
        k.source.get = async () => { k.source.get = get; throw new Error("annai's offline service isn't running yet. Try again in a moment."); };
      } else {
        k.source.unsubscribe = cantEnd;
        k.mirror.fetch = async (url, init) => {
          if (url.endsWith('/v1/vapid')) return new Response(JSON.stringify({ key: `${await k.key()}=` }));
          const body = init?.body ? JSON.parse(String(init.body)) : null;
          return through(url, body ? { ...init, body: JSON.stringify({ ...body, key: body.key.replace(/=$/, '') }) } : init);
        };
      }
      await k.mirror.turnOn();
      await k.flush();
      assert.equal(k.source.sub, had, 'the same subscription');
      assert.equal(calledOff(k, from), 0, 'nothing called off');
      assert.equal(greetings(k), 2, 'on, and on again');
      await ringOnce(k, TWO);
    } finally {
      await k.stop();
    }
  });
}

test('the same one handed back after the phone said it had none (WebKit on a database error): the relay is asked nothing, each rings once, and the next reminder brings no second greeting', async () => {
  const { k } = await halfway();
  try {
    const get = k.source.get;
    k.source.get = async () => { k.source.get = get; return null; };
    const from = k.net.calls.length;
    await k.mirror.sync();
    assert.equal(k.net.calls.length, from, 'nothing asked of the relay');
    const before = greetings(k);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('18:00') }, fallback: 'Bed.' });
    await k.flush();
    assert.equal(greetings(k), before);
    assert.equal((await k.waiting()).length, 3);
    await ringOnce(k, [...TWO, ['18:00', 'Bed.']]);
  } finally {
    await k.stop();
  }
});

test("a relay that says gone, and the phone, not ending the subscription, hands the same one back: the relay holds nothing that can arrive, so all is called off and sent anew after a new greeting", async () => {
  const { k, reach } = await halfway();
  try {
    const from = k.net.calls.length;
    const had = k.source.sub;
    k.source.unsubscribe = cantEnd;
    const through = k.mirror.fetch;
    k.mirror.fetch = async (url, init) => {
      if (init?.method !== 'POST') return through(url, init);
      k.mirror.fetch = through;
      k.env.RELAY.objects.clear(); // as the relay does with a phone that is gone: all that waits for it, and that it was greeted
      return new Response(JSON.stringify({ error: 'gone', message: 'gone' }), { status: 410 });
    };
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('18:00') }, fallback: 'Bed.' });
    await k.mirror.sync();
    await k.flush();
    assert.equal(k.source.sub, had, 'the same subscription');
    assert.equal(calledOff(k, from), 3);
    assert.deepEqual([reach(await k.waiting()), greetings(k)], [3, 2], 'all there, after "on again"');
    await ringOnce(k, [...TWO, ['18:00', 'Bed.']]);
  } finally {
    await k.stop();
  }
});

for (const [how, unsubscribe] of /** @type {const} */ ([['fails', cantEnd], ['resolves without ending it', async () => {}]])) {
  test(`Turn off with the call-offs failing and an unsubscribe that ${how}, then Turn on: the same one is handed back, what waited is still called off, and each rings once`, async () => {
    const { k } = await halfway();
    try {
      const end = k.source.unsubscribe;
      const had = k.source.sub;
      k.source.unsubscribe = unsubscribe; // WebKit resolves false where the removal fails
      k.net.failDeletes = true;
      await k.mirror.turnOff();
      await k.mirror.turnOn();
      assert.equal(k.source.sub, had, 'the same subscription');
      k.source.unsubscribe = end;
      k.net.failDeletes = false;
      await k.flush(5 * MIN);
      assert.equal((await k.waiting()).length, 2);
      await ringOnce(k, TWO);
    } finally {
      await k.stop();
    }
  });
}

test("a subscription made with another key that the phone won't end: the sync goes on and tries again by itself, and all is back once it can end it", async () => {
  const { k, other, reach } = await halfway();
  try {
    await k.source.unsubscribe(); // as after a Save that failed
    await k.source.subscribe(await relayClient({ base: OTHER, fetch: other.relayFetch }).vapid());
    const end = k.source.unsubscribe;
    k.source.unsubscribe = cantEnd;
    await k.mirror.sync();
    assert.equal((await k.mirror.status()).problem?.needsYou, false);
    k.source.unsubscribe = end;
    await k.flush(2 * MIN);
    assert.equal(k.source.sub.serverKey, await k.key());
    assert.equal(reach(await k.waiting()), 2);
  } finally {
    await k.stop();
  }
});

test('the browser changes the subscription by itself: the one before is over, so nothing of it is called off, all is sent anew, and each rings once', async () => {
  const { k, reach } = await halfway();
  try {
    const from = k.net.calls.length;
    const old = k.source.sub.endpoint;
    k.source.sub = { ...await k.service.subscribe(await k.key()), key: k.source.sub.key };
    k.service.drop(old);
    await k.mirror.sync();
    await k.flush();
    assert.equal(calledOff(k, from), 0);
    assert.equal(reach(await k.waiting()), 2);
    assert.equal(Object.keys(await k.store.tx(['secrets'], 'readonly', (x) => x.getSecret(TOKENS))).length, 2, 'no token kept for the one before');
    await ringOnce(k, TWO);
  } finally {
    await k.stop();
  }
});

test("a new subscription never written down (Turn on again with the phone's gone, its first notification lost): no call-off is asked, and all are back", async () => {
  const { k, reach } = await halfway();
  try {
    k.source.sub = null;
    const through = k.mirror.fetch;
    k.mirror.fetch = async (url, init) => {
      if (init?.method !== 'POST') return through(url, init);
      k.mirror.fetch = through;
      throw new TypeError('Failed to fetch');
    };
    const from = k.net.calls.length;
    await assert.rejects(k.mirror.turnOn(), (e) => e instanceof RelayError && e.code === 'offline');
    await k.flush(); // the sync Turn on asked for
    assert.equal(calledOff(k, from), 0);
    assert.equal(reach(await k.waiting()), 2);
  } finally {
    await k.stop();
  }
});

/**
 * halfway, with more reminders from 18:00 on, n in all, and the relay's minute past.
 * @param {number} n
 */
async function waitingAtRelay(n) {
  const h = await halfway();
  for (let i = 0; i < n - 2; i++) await h.k.live.setWatch(h.k.trip, { when: { type: 'time', at: new Date(at('18:00') + i * 10 * MIN).toISOString().replace('.000Z', 'Z') }, fallback: `No. ${i}.` });
  await h.k.flush(2 * MIN);
  return h;
}

/** How many reminders wait at the relay for the phone's subscription: the test's own copy comes long before them. @param {Awaited<ReturnType<typeof halfway>>['k']} k @param {(list: any[]) => number} reach */
const reminders = async (k, reach) => reach((await k.waiting()).filter((x) => x.sendAt >= at('16:00')));

for (const why of ['a new key at the relay', '38 of them not sent yet']) {
  test(`a test notification on a slow link, 1 s a request, with 40 waiting and ${why}: all are at the relay and the test is still to come when the button answers`, async () => {
    const { k, reach } = await waitingAtRelay(why === 'a new key at the relay' ? 40 : 2);
    try {
      if (why === 'a new key at the relay') k.env.VAPID_KEY = await newVapidJwk();
      else for (let i = 0; i < 38; i++) await k.live.setWatch(k.trip, { when: { type: 'time', at: new Date(at('18:00') + i * 10 * MIN).toISOString().replace('.000Z', 'Z') }, fallback: `No. ${i}.` });
      let testAt = 0;
      const through = k.mirror.fetch;
      k.mirror.fetch = async (url, init) => {
        const body = init?.method === 'POST' ? JSON.parse(String(init.body)) : null;
        if (body?.ttl === 600 && body.sendAt > k.clock.now()) testAt = body.sendAt; // "on again" goes at once
        await k.to(k.clock.now() + 1000);
        return through(url, init);
      };
      await k.mirror.test();
      assert.ok(testAt > k.clock.now(), `the test rang ${(k.clock.now() - testAt) / 1000} s before the button answered`);
      assert.equal(await reminders(k, reach), 40);
    } finally {
      await k.stop();
    }
  });
}

test('a test notification with the connection lost after the first few reminders: the button says so, and the next tap sends what still waits, all back when it answers', async () => {
  const { k, reach } = await waitingAtRelay(10);
  try {
    k.env.VAPID_KEY = await newVapidJwk();
    let sent = 0;
    const through = k.mirror.fetch;
    k.mirror.fetch = async (url, init) => {
      const res = await through(url, init);
      if (init?.method === 'POST' && res.status === 201 && JSON.parse(String(init.body)).ttl !== 600 && ++sent === 3) k.net.offline = true;
      return res;
    };
    await assert.rejects(k.mirror.test(), (e) => e instanceof RelayError && e.code === 'offline');
    assert.equal(sent, 3);
    k.net.offline = false;
    await k.mirror.test(); // and nothing after it: a phone locked now freezes the page
    assert.equal(await reminders(k, reach), 10);
  } finally {
    await k.stop();
  }
});

test("a test notification when the sync before it is the one that hears of the relay's new key: what waits is back before the test goes", async () => {
  const { k, reach } = await halfway();
  try {
    k.env.VAPID_KEY = await newVapidJwk();
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('18:00') }, fallback: 'Bed.' }); // not sent yet: the sync meets the new key
    await k.mirror.test(); // and nothing after it
    assert.equal(await reminders(k, reach), 3);
  } finally {
    await k.stop();
  }
});

test('the Node relay with 150 waiting and a new key: all 150 are back when test() resolves', async () => {
  const k = await pushKit({ live: false });
  const node = await startRelay({ jwk: await newVapidJwk(), now: () => k.clock.now(), timers: false, extraPushOrigins: [k.service.origin] });
  try {
    k.mirror.fetch = (url, init) => fetch(url.replace(RELAY, node.origin), init);
    await k.mirror.turnOn(RELAY);
    for (let i = 0; i < MAX_WAITING; i++) await k.live.setWatch(k.trip, { when: { type: 'time', at: new Date(at('16:00') + i * 10 * MIN).toISOString().replace('.000Z', 'Z') }, fallback: `No. ${i}.` });
    await k.flush(10 * MIN); // all of them there, whatever the relay takes in a minute: what a lower number breaks is the test button's own minute
    const back = async () => (await node.env.RELAY.waiting()).filter((/** @type {any} */ x) => x.endpoint === k.source.sub.endpoint && x.sendAt >= at('16:00')).length;
    assert.equal(await back(), MAX_WAITING);
    node.env.VAPID_KEY = await newVapidJwk();
    await k.mirror.test(); // and nothing after it
    assert.equal(await back(), MAX_WAITING);
    assert.equal(k.source.made, 2, 'for the new key');
  } finally {
    await k.stop();
    await node.close();
  }
});

test('Turn off tapped while a test notification is on its way, the relay with a new key: notifications stay off', async () => {
  const { k } = await halfway();
  try {
    k.env.VAPID_KEY = await newVapidJwk();
    /** @type {Promise<unknown> | null} */
    let off = null;
    const through = k.mirror.fetch;
    k.mirror.fetch = async (url, init) => {
      const body = init?.method === 'POST' ? JSON.parse(String(init.body)) : null;
      if (body?.ttl === 600 && body.sendAt > k.clock.now()) off ??= k.mirror.turnOff(); // the test's own request
      return through(url, init);
    };
    await assert.rejects(k.mirror.test(), /Turn notifications on first\./);
    await off;
    await k.flush();
    assert.equal((await k.mirror.status()).on, false);
    assert.deepEqual([k.source.sub, k.source.made, await k.waiting()], [null, 1, []]);
  } finally {
    await k.stop();
  }
});

/** A phone with notifications on and 20 reminders set that no sync has looked at. */
async function twentyNotSent() {
  const k = await pushKit({ live: false });
  await k.mirror.turnOn(RELAY);
  await k.flush();
  for (let i = 0; i < 20; i++) await k.live.setWatch(k.trip, { when: { type: 'time', at: new Date(at('16:00') + i * 10 * MIN).toISOString().replace('.000Z', 'Z') }, fallback: `No. ${i}.` });
  return k;
}

test('a test notification with 20 not sent yet, and the relay answering 503 to one of them: the button says so', async () => {
  const k = await twentyNotSent();
  try {
    let posts = 0;
    const through = k.mirror.fetch;
    k.mirror.fetch = async (url, init) => (init?.method === 'POST' && ++posts === 5 ? new Response('{}', { status: 503 }) : through(url, init));
    await assert.rejects(k.mirror.test(), says(/answered 503/));
  } finally {
    await k.stop();
  }
});

for (const [why, requests] of /** @type {const} */ ([['20 not sent yet', 21], ['20 not sent yet and no subscription on the phone', 22], ["20 not sent yet and a new key at the relay", 24]])) {
  test(`a test notification with ${why}, one request lost, at each place: all 20 are at the relay, or the button says an error`, async () => {
    let places = 0;
    for (let place = 1; ; place++) {
      const k = await twentyNotSent();
      try {
        if (why.includes('no subscription')) await k.source.unsubscribe();
        if (why.includes('new key')) k.env.VAPID_KEY = await newVapidJwk();
        let asked = 0;
        const through = k.mirror.fetch;
        k.mirror.fetch = async (url, init) => {
          if (++asked === place) throw new TypeError('Failed to fetch');
          return through(url, init);
        };
        const error = await k.mirror.test().then(() => null, (e) => e);
        const there = (await k.waiting()).filter((x) => x.endpoint === k.source.sub?.endpoint && x.sendAt >= at('16:00')).length;
        assert.ok(error || there === 20, `request ${place} lost: the toast with ${there} of 20 at the relay`);
        if (asked < place) {
          assert.equal(error, null, 'none lost: it goes through');
          break;
        }
        places = place;
      } finally {
        await k.stop();
      }
    }
    assert.equal(places, requests, 'each request of the button lost in turn');
  });
}

test("five taps of the test button on a dead link don't make annai's own next try wait longer: the reminder is at the relay within 2 minutes of the link's return", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    k.net.offline = true; // the browser says online, but nothing gets through
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('16:00') }, fallback: 'Tea time.' });
    await k.flush();
    for (let i = 0; i < 5; i++) await assert.rejects(k.mirror.test(), (e) => e instanceof RelayError && e.code === 'offline');
    k.net.offline = false;
    await k.flush(2 * MIN);
    assert.equal((await k.waiting()).length, 1);
  } finally {
    await k.stop();
  }
});

test('a test notification on a phone too full to write, with a reminder not sent yet: the button says there is no room, and no test goes', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('16:00') }, fallback: 'Tea time.' });
    const write = k.ws.write.bind(k.ws);
    k.ws.write = /** @type {any} */ (async (/** @type {any[]} */ ...a) => {
      if (a[1] === FILE) throw new StorageFullError();
      return /** @type {any} */ (write)(...a);
    });
    const from = k.net.calls.length;
    await assert.rejects(k.mirror.test(), (e) => e instanceof StorageFullError && /no room left/.test(String(e.shown)));
    assert.equal(k.net.calls.length, from, 'nothing asked of the relay');
  } finally {
    await k.stop();
  }
});

test('a test notification on a dead link with nothing waiting: the button says so at the first try', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    k.net.offline = true;
    await assert.rejects(k.mirror.test(), (e) => e instanceof RelayError && e.code === 'offline');
  } finally {
    await k.stop();
  }
});

test('annai closed between writing the reminders and writing their tokens: none was sent, so each gets a new id and token and is at the relay', async () => {
  const { k, reach } = await halfway();
  try {
    const tx = k.store.tx.bind(k.store);
    /** @type {(v?: unknown) => void} */
    let cut = () => {};
    const closed = new Promise((resolve) => { cut = resolve; });
    k.store.tx = /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => {
      if (mode !== 'readwrite' || stores[0] !== 'secrets') return tx(stores, mode, fn);
      cut();
      return new Promise(() => {});
    });
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('18:00') }, fallback: 'Bed.' });
    await Promise.race([closed, k.mirror.sync()]);
    k.store.tx = tx;
    await k.reopen();
    await k.flush();
    assert.equal(reach(await k.waiting()), 3);
    assert.equal((await k.mirror.status()).problem, null);
  } finally {
    await k.stop();
  }
});

test('"on again" whose write failed is not written down as sent: the next sync sends it, and the reminder with it', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    k.source.sub = null;
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('16:00') }, fallback: 'Tea time.' });
    const write = k.ws.write.bind(k.ws);
    k.ws.write = /** @type {any} */ (async (/** @type {any[]} */ ...a) => {
      if (a[1] !== FILE) return /** @type {any} */ (write)(...a);
      k.ws.write = write; // once: what the sync writes as it ends gets there
      throw new StorageFullError();
    });
    await assert.rejects(k.mirror.sync(), StorageFullError);
    assert.equal((await k.ws.readJSON(SYS_DEVICE, FILE)).hello, null);
    await k.mirror.sync();
    assert.equal(k.pushed().filter((p) => /on again/.test(p.body)).length, 1);
    assert.equal((await k.waiting()).filter((x) => x.endpoint === k.source.sub.endpoint).length, 1);
  } finally {
    await k.stop();
  }
});

test("the relay lost between its 409 and its new key: no card, the relay's own words, tried again by itself, and the reminders wait again", async () => {
  const { k, reach } = await halfway();
  try {
    const through = k.mirror.fetch;
    k.mirror.fetch = async (url, init) => {
      const res = await through(url, init);
      if (res.status === 409) k.net.down.add(new URL(url).host);
      return res;
    };
    k.env.VAPID_KEY = await newVapidJwk();
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('18:00') }, fallback: 'Bed.' });
    await k.mirror.sync();
    const { problem } = await k.mirror.status();
    assert.equal(problem?.needsYou, false);
    assert.match(String(problem?.message), /^annai couldn't reach the relay at push\.annai\.guide\..*annai tries again by itself\.$/);
    assert.equal(k.notices.length, 0);
    assert.equal(k.source.made, 1, 'the subscription is kept until there is a key to make another with');
    k.mirror.fetch = through;
    k.net.down.clear();
    await k.flush(2 * MIN);
    assert.equal(k.source.sub.serverKey, await k.key());
    assert.equal(reach(await k.waiting()), 3);
  } finally {
    await k.stop();
  }
});

test('from one relay to another with a key of its own, and back: the reminders move each time, with one "on" notification for each move', async () => {
  const { k, other, reach } = await halfway();
  try {
    const hellos = () => k.pushed().filter((p) => String(p.key).startsWith('hello|')).length;
    assert.equal(hellos(), 1, 'turning on');
    await k.mirror.setRelay(OTHER);
    await k.flush();
    const there = await other.env.RELAY.waiting();
    assert.deepEqual([reach(there), there.length, reach(await k.waiting())], [2, 2, 0]);
    assert.equal(hellos(), 2);
    await k.mirror.setRelay(RELAY);
    await k.flush();
    await backAtHome(k, reach);
    assert.equal(reach(await other.env.RELAY.waiting()), 0);
    assert.equal(hellos(), 3);
  } finally {
    await k.stop();
  }
});

test('a browser that gives no key of its subscription keeps it: five syncs make no new one', async () => {
  const { k, reach } = await halfway();
  try {
    const get = k.source.get;
    k.source.get = async () => {
      const sub = await get();
      return sub && { ...sub, key: undefined };
    };
    for (let i = 0; i < 5; i++) await k.mirror.sync();
    assert.equal(k.source.made, 1);
    assert.equal(reach(await k.waiting()), 2);
  } finally {
    await k.stop();
  }
});

test('a relay that writes its key with padding keeps the subscription made with it: none is made anew', async () => {
  const k = await pushKit({ live: false });
  try {
    const through = k.mirror.fetch;
    k.mirror.fetch = async (url, init) => {
      if (url.endsWith('/v1/vapid')) return new Response(JSON.stringify({ key: `${await k.key()}=` }));
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      return through(url, body ? { ...init, body: JSON.stringify({ ...body, key: body.key.replace(/=$/, '') }) } : init);
    };
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('16:00') }, fallback: 'Tea time.' });
    await k.flush();
    await k.mirror.sync();
    assert.equal(k.source.made, 1);
    assert.equal((await k.waiting()).length, 1);
  } finally {
    await k.stop();
  }
});

test("the phone's subscription says which key it was made with, as unpadded base64url, and nothing where the browser gives none", async () => {
  mock.timers.enable({ apis: ['setTimeout'] }); // the 10 s wait for the service worker
  const had = Object.getOwnPropertyDescriptor(globalThis.navigator, 'serviceWorker');
  const bytes = crypto.getRandomValues(new Uint8Array(65));
  /** @type {any} */
  let options = { applicationServerKey: bytes.buffer };
  const sub = () => ({ endpoint: 'https://push.example/1', getKey: () => new ArrayBuffer(16), options });
  const ready = Promise.resolve({ pushManager: { getSubscription: async () => sub() } });
  Object.defineProperty(globalThis.navigator, 'serviceWorker', { configurable: true, value: { ready } });
  try {
    assert.equal((await browserSource().get())?.key, toBase64Url(bytes));
    options = { applicationServerKey: null };
    assert.equal((await browserSource().get())?.key, undefined);
    options = undefined;
    assert.equal((await browserSource().get())?.key, undefined);
  } finally {
    if (had) Object.defineProperty(globalThis.navigator, 'serviceWorker', had);
    else delete (/** @type {any} */ (globalThis.navigator)).serviceWorker;
    mock.timers.reset();
  }
});

test("a first turn-on that fails between the relay's key and the first notification leaves notifications off, and nothing is asked of the relay after it", async () => {
  const k = await pushKit({ live: false });
  try {
    const through = k.mirror.fetch;
    k.mirror.fetch = async (url, init) => {
      const res = await through(url, init);
      if (url.endsWith('/v1/vapid')) k.net.down.add(new URL(url).host);
      return res;
    };
    await assert.rejects(k.mirror.turnOn(RELAY), (/** @type {any} */ e) => /Nothing was turned on/.test(e.shown));
    assert.equal(k.source.made, 1, 'it failed after subscribing');
    k.net.down.clear();
    const asked = k.net.calls.length;
    await k.flush(10 * MIN);
    assert.equal(k.net.calls.length, asked);
    assert.equal((await k.mirror.status()).on, false);
  } finally {
    await k.stop();
  }
});

test("errors in plain words: an address that isn't one; a relay that can't be reached; one reminder refused", async () => {
  const k = await pushKit({ live: false });
  try {
    await assert.rejects(k.mirror.turnOn('ftp://push.example'), /must start with https:\/\//);
    assert.equal(relayAddress('http://localhost:8796/'), 'http://localhost:8796');
    assert.equal(relayAddress('https://push.annai.guide/'), 'https://push.annai.guide');
    assert.equal(relayAddress('http://push.annai.guide'), null);
    k.net.offline = true;
    await assert.rejects(k.mirror.turnOn(RELAY), /couldn't reach the relay at push\.annai\.guide/);
    assert.equal((await k.mirror.status()).on, false, 'nothing turned on');
    k.net.offline = false;
    const client = relayClient({ base: RELAY, fetch: async () => new Response('<html>', { status: 502 }) });
    await assert.rejects(client.vapid(), (e) => e instanceof RelayError && e.code === 'relay' && /answered 502/.test(e.message));
    const odd = relayClient({ base: RELAY, fetch: async () => new Response('{"key":5}', { status: 200 }) });
    await assert.rejects(odd.vapid(), (e) => e instanceof RelayError && /a key annai can't use/.test(e.message));
  } finally {
    await k.stop();
  }
});

test("a relay's message holding a cancel token is blanked before annai keeps or shows it", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    const real = k.env.RELAY.get;
    k.env.RELAY.get = (/** @type {any} */ id) => ({
      fetch: async (/** @type {Request} */ req) => {
        const t = JSON.parse(await req.clone().text()).token;
        return new Response(JSON.stringify({ error: 'nope', message: `I saw ${t}` }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      },
    });
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    k.env.RELAY.get = real;
    const st = await k.mirror.status();
    assert.match(String(st.problem?.message), /refused/);
    assert.doesNotMatch(String(st.problem?.message), /[\w-]{40,}/, 'no token in it');
  } finally {
    await k.stop();
  }
});

test("the phone's subscription can't be read yet (annai's offline service is starting): no card, and tried again later", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    const get = k.source.get;
    k.source.get = async () => { throw new Error("annai's offline service isn't running yet. Try again in a moment."); };
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    assert.equal(k.notices.length, 0, 'not "notifications are off"');
    const st = await k.mirror.status();
    assert.equal(st.problem?.needsYou, false);
    assert.match(String(st.problem?.message), /isn't running yet/);
    assert.equal(k.source.made, 1, 'not subscribed again');
    k.source.get = get;
    await k.flush(2 * MIN);
    assert.equal((await k.waiting()).length, 1);
  } finally {
    await k.stop();
  }
});

test('a new relay address, even one with the same key, gets everything, and the old one has it called off (choice 13)', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    const from = k.net.calls.length;
    await k.mirror.setRelay('https://relay.example');
    await k.flush();
    const calls = k.net.calls.slice(from).map((c) => `${c.method} ${new URL(c.url).host}`);
    assert.ok(calls.includes('DELETE push.annai.guide'), calls.join(', '));
    assert.ok(calls.includes('POST relay.example'), calls.join(', '));
    assert.equal((await k.mirror.status()).relay, 'https://relay.example');
    assert.equal((await k.waiting()).length, 1);
  } finally {
    await k.stop();
  }
});

test("a cancel at an old relay that can't be reached never holds up the new one, and is dropped once its time has passed (fix pass N1)", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    k.net.down.add('push.annai.guide'); // the old relay is off (a laptop relay after the test)
    await k.mirror.setRelay('https://relay.example');
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('11:00') }, fallback: 'Walk.' });
    await k.flush();
    const posts = k.net.calls.filter((c) => c.method === 'POST' && new URL(c.url).host === 'relay.example');
    assert.equal(posts.length, 3, 'its "on" notification, then both reminders, reach the new relay');
    const st = await k.mirror.status();
    assert.equal(st.waiting, 2);
    assert.match(String(st.problem?.message), /old relay/);
    assert.match(String(st.problem?.message), /push\.annai\.guide/);
    assert.equal(st.problem?.needsYou, false);
    await k.mirror.test(); // what waits at the old relay stops no test
    k.sensors.visible(false); // off screen: nothing fires on the phone meanwhile
    await k.settle();
    await k.to(at('11:01')); // the relay tries one it couldn't send for an hour
    await k.mirror.sync();
    const file = await k.ws.readJSON(SYS_DEVICE, FILE);
    assert.deepEqual(file.cancels, [], 'past its time, the old reminder is not called off any more: it was sent, or never will be');
  } finally {
    await k.stop();
  }
});

test('a DELETE the relay fails (5xx) holds up no other send; it is tried again until it goes', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    k.net.failDeletes = true;
    await k.live.cancelWatch(k.trip, w.id);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('11:00') }, fallback: 'Walk.' });
    await k.flush();
    assert.equal((await k.waiting()).length, 2, 'the new one is there; the old one still, until its DELETE goes');
    assert.ok(k.net.calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/schedule')));
    k.net.failDeletes = false;
    await k.flush(3 * MIN);
    assert.deepEqual((await k.waiting()).map((x) => x.sendAt), [at('11:00') + GRACE_MS]);
  } finally {
    await k.stop();
  }
});

test('with no connection, annai waits for it to come back rather than trying every half minute (fix pass N4)', async () => {
  const k = await pushKit();
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    k.net.online = false;
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('12:00') }, fallback: 'Lunch.' });
    const from = k.net.calls.length;
    for (let i = 0; i < 30; i++) await k.fix(at('08:31') + i * 10_000, { lat: 36.6036, lng: -121.8916 }); // calm news, every 10 s for 5 min
    await k.flush(CALM_MS + 1000);
    assert.equal(k.net.calls.length, from, 'not one request without a connection');
    assert.match(String((await k.mirror.status()).problem?.message), /no connection/i);
    k.net.online = true;
    await k.mirror.sync(); // the browser's online event
    assert.equal((await k.waiting()).length, 1);
  } finally {
    await k.stop();
  }
});

test("a relay that can't be reached is tried again after 1, 2, 4… minutes: calm news meanwhile doesn't cut the wait short (fix pass N4)", async () => {
  const k = await pushKit();
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    k.net.offline = true; // the browser says online, but nothing gets through
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('12:00') }, fallback: 'Lunch.' });
    const failed = () => k.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS_DEVICE, { types: ['net.request'] })).then((l) => l.filter((e) => e.data.status === 0).length);
    const before = await failed();
    for (let i = 0; i < 36; i++) { // 6 minutes of fixes, each looked at as it comes
      await k.fix(at('08:31') + i * 10_000, { lat: 36.6036, lng: -121.8916 });
      await k.mirror.settled();
    }
    await k.flush(1000);
    const tries = (await failed()) - before;
    assert.ok(tries >= 2 && tries <= 4, `${tries} failed requests in 6 minutes`);
  } finally {
    await k.stop();
  }
});

test('relay errors say what to do next (§17 rule 3): at turn-on, tap again; in the background, nothing to do; a wrong address, check it (fix pass N5)', async () => {
  const k = await pushKit({ live: false });
  try {
    k.net.offline = true;
    await assert.rejects(k.mirror.turnOn(RELAY), (/** @type {any} */ e) => /couldn't reach the relay at push\.annai\.guide/.test(e.shown)
      && /Nothing was turned on/.test(e.shown) && /tap Turn on notifications again/.test(e.shown) && !/tries again by itself/.test(e.shown) && !/Nothing was turned on/.test(e.message));
    k.net.offline = false;
    await k.mirror.turnOn(RELAY);
    await k.flush();
    k.net.offline = true;
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    const bg = String((await k.mirror.status()).problem?.message);
    assert.match(bg, /couldn't reach the relay at push\.annai\.guide/);
    assert.match(bg, /annai tries again by itself/);
    const wrong = relayClient({ base: 'https://example.com', fetch: async () => new Response('<html>Not Found</html>', { status: 404 }) });
    await assert.rejects(wrong.vapid(), (e) => e instanceof RelayError && /no annai push relay at example\.com/.test(String(e.shown)) && /Check the relay address/.test(String(e.shown)));
  } finally {
    await k.stop();
  }
});

test('a new relay address with the same subscription gets its own "on" notification at once, so it takes every reminder without a wait', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    assert.equal(k.pushed().filter((p) => p.test).length, 1);
    await k.mirror.setRelay('https://relay.example');
    await k.flush();
    const hellos = k.pushed().filter((p) => p.test && String(p.key).startsWith('hello|'));
    assert.equal(hellos.length, 2, 'one from each relay');
    assert.equal(k.source.made, 1, 'the same subscription');
  } finally {
    await k.stop();
  }
});

// The emulator pass: opening Yosemite sent a DELETE for one of Big Sur's waiting reminders, and reopening Big Sur
// sent it again. Spec §11.6 doesn't say which trips' reminders wait; the user's call: every trip's stay.
test("opening another trip keeps the open one's plan reminders at the relay, and an archived trip's go", async () => {
  const { createTrip, setTripStatus } = await import('../../src/core/scopes.js');
  const k = await pushKit({ plan: { tea: TEA }, live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    assert.deepEqual((await k.waiting()).map((x) => x.sendAt).sort(), [at('10:00') + GRACE_MS, at('15:45') + GRACE_MS]);
    const other = await createTrip(k.ws, { title: 'Yosemite' });
    k.agent.opened(other);
    await k.flush();
    k.agent.opened(null);
    await k.flush();
    assert.deepEqual((await k.waiting()).map((x) => x.sendAt).sort(), [at('10:00') + GRACE_MS, at('15:45') + GRACE_MS], 'both still wait');
    assert.equal(k.net.calls.filter((c) => c.method === 'DELETE').length, 0, 'nothing was called off');
    k.agent.opened(k.trip);
    await k.flush();
    assert.equal(k.net.calls.filter((c) => c.method === 'DELETE').length, 0, 'nor sent again on coming back');
    assert.equal((await k.waiting()).length, 2);
    // An archived trip's reminders go, as a removed trip's do.
    k.agent.opened(other);
    await k.flush();
    await setTripStatus(k.store, k.trip, 'archived');
    await k.live.tripsChanged();
    await k.flush();
    assert.deepEqual(await k.waiting(), []);
  } finally {
    await k.stop();
  }
});

// Road and Side both happening; Side's reminder is at the relay, then the user talks in Road. Looking at Side changes no copy;
// deleting or moving its stop while looking calls the copy off, though Side is not in play and sends nothing. The whole rule: push-waiting.test.js.
for (const how of ['delete', 'move']) {
  test(`a stop ${how === 'delete' ? 'deleted' : 'moved'} in an open trip that is not in play calls its copy off; a look and a line in the other trip do not`, async () => {
    const { createTrip } = await import('../../src/core/scopes.js');
    const { record } = await import('../../src/core/agent/log.js');
    const CAKE = { id: 'cake', title: 'Cake', fixed: true, start: { at: iso('17:00'), tz: LA } };
    const line = (/** @type {string} */ scope, /** @type {number} */ t) => record(k.store, scope, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'hello']], now: t });
    const sends = async () => (await k.waiting()).map((x) => x.sendAt).sort();
    const k = await pushKit({ plan: { tea: TEA }, live: false });
    try {
      const side = await createTrip(k.ws, { title: 'Side', start: '2026-11-27', end: '2026-11-28' });
      await k.ws.write(side, '/plan/cake.json', CAKE, { author: 'user' });
      await line(side, at('08:31'));
      k.agent.opened(side);
      await k.settle();
      await k.mirror.turnOn(RELAY);
      await k.flush();
      const cake = at('16:45') + GRACE_MS;
      assert.ok((await sends()).includes(cake), 'side is in play: its cake waits');
      await k.to(at('09:00'));
      await line(k.trip, at('09:00'));
      k.agent.opened(k.trip);
      await k.flush();
      assert.equal(k.live.play, k.trip);
      const after = await sends();
      assert.ok(after.includes(cake), 'talking in the road keeps side\'s copy');
      k.agent.opened(side);
      await k.flush();
      assert.deepEqual(await sends(), after, 'a look changes no copy');
      assert.equal(k.net.calls.filter((c) => c.method === 'DELETE').length, 0);
      if (how === 'delete') await k.ws.delete(side, '/plan/cake.json', { author: 'user' });
      else await k.ws.write(side, '/plan/cake.json', { ...CAKE, start: { at: iso('20:00'), tz: LA } }, { author: 'user' });
      await k.flush();
      assert.equal(k.live.play, k.trip, 'still not in play');
      assert.deepEqual(await sends(), after.filter((x) => x !== cake), 'the old copy is called off, nothing is sent for side');
      await k.to(at('10:00'));
      await line(side, at('10:00'));
      k.agent.opened(side);
      await k.flush();
      assert.equal(k.live.play, side);
      const now = [...after.filter((x) => x !== cake), ...(how === 'move' ? [at('19:45') + GRACE_MS] : [])].sort();
      assert.deepEqual(await sends(), now, 'talking there sends what its plan says now');
      await k.to(at('11:00'));
      await line(k.trip, at('11:00'));
      k.agent.opened(k.trip);
      await k.flush();
      assert.equal(k.live.play, k.trip);
      assert.deepEqual(await sends(), now, 'really moving back doubles nothing and calls nothing off');
    } finally { await k.stop(); }
  });
}

test('a "coming up" reminder at the relay carries its item\'s start, for the phone to count the minutes left (m6 #11)', async () => {
  const k = await pushKit({ plan: { tea: TEA }, live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    await k.deliver(at('15:45') + GRACE_MS);
    const tea = k.pushed().find((p) => p.watch === 'plan:tea:coming-up');
    assert.equal(tea?.body, 'In 15 min: Tea at the inn at 16:00.');
    assert.equal(tea?.start, at('16:00'));
    // …and its item apart, which the service worker puts in its words for the minutes left (localization L5f).
    assert.equal(tea?.what, 'Tea at the inn at 16:00');
  } finally {
    await k.stop();
  }
});

// Review R7: a held trip's plan reminders stay only while they may still come, and count toward the 150.
test("a held trip's plan reminder is forgotten once it is long sent", () => {
  const now = at('12:00');
  const item = (/** @type {number} */ sendAt) => ({ id: 'x', due: sendAt - GRACE_MS, sendAt, hash: 'h', scope: 'trip-b' });
  const items = { 'trip-b|plan:tea:coming-up|1': item(now - LONG_SENT_MS - 1000), 'trip-b|plan:walk:coming-up|2': item(now + 60_000) };
  const p = plan(items, new Map(), now, new Set(Object.keys(items)));
  assert.deepEqual(p.off, ['trip-b|plan:tea:coming-up|1']);
});

test("a held trip's plan reminders count toward the 150 waiting at the relay", async () => {
  const { createTrip } = await import('../../src/core/scopes.js');
  const { record } = await import('../../src/core/agent/log.js');
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    for (let i = 0; i < 100; i++) {
      const start = new Date(at('12:00') + i * 3_600_000).toISOString().replace('.000Z', 'Z');
      await k.ws.write(k.trip, `/plan/item-${i}.json`, { id: `item-${i}`, title: `Stop ${i}`, fixed: true, start: { at: start, tz: LA } }, { author: 'user' });
    }
    await k.flush(5 * MIN);
    assert.equal((await k.waiting()).length, 100);
    const yosemite = await createTrip(k.ws, { title: 'Yosemite', start: '2026-11-27', end: '2026-11-28' });
    await record(k.store, yosemite, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'hello']], now: k.clock.now() });
    k.agent.opened(yosemite);
    await k.flush(MIN);
    assert.equal(k.live.play, yosemite);
    assert.equal((await k.waiting()).length, 100, 'the first trip waits to be talked in, and its copies stay');
    for (let i = 0; i < 100; i++) {
      await k.live.setWatch(ME, { when: { type: 'time', at: new Date(at('10:30') + i * 600_000).toISOString().replace('.000Z', 'Z') }, fallback: `No. ${i}` });
    }
    await k.flush(5 * MIN);
    assert.equal((await k.waiting()).length, MAX_WAITING);
  } finally {
    await k.stop();
  }
});

test('a phone too full to write the reminder in its log, or the file of what waits, still calls the copy off', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    // Full: the log takes no firing, and every write of the mirror's file is refused.
    const real = k.store.tx.bind(k.store);
    k.store.tx = (/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => real(stores, mode, (/** @type {any} */ t) => fn(new Proxy(t, {
      get: (o, name) => (name === 'appendEvent' ? (/** @type {string} */ scope, /** @type {any} */ e) => (e.type === 'trigger.fired' ? Promise.reject(new StorageFullError()) : o.appendEvent(scope, e)) : o[name]),
    })));
    const write = k.ws.write.bind(k.ws);
    k.ws.write = /** @type {any} */ (async (/** @type {any[]} */ ...a) => {
      if (a[1] === FILE) throw new StorageFullError();
      return /** @type {any} */ (write)(...a);
    });
    await k.to(at('10:00'));
    await k.flush();
    k.ws.write = write;
    k.store.tx = real;
    assert.equal(k.agent.wakes.length, 1, 'said on the phone');
    assert.deepEqual(await saidOf(k), [], 'the log took nothing');
    assert.deepEqual(await k.waiting(), [], 'called off all the same');
  } finally {
    await k.stop();
  }
});

test('a problem that needs the user goes once a sync gets through with nothing left to say it: a call-off the relay refused, notifications turned off since', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    const real = k.mirror.fetch;
    k.mirror.fetch = async (url, init) => (init?.method === 'DELETE' ? new Response('{}', { status: 400 }) : real(url, init));
    await k.mirror.turnOff();
    await k.mirror.sync(); // the call-off that waits is refused
    assert.equal((await k.mirror.status()).problem?.needsYou, true);
    assert.deepEqual(k.notices, [], 'no card: the traveller turned them off');
    k.mirror.fetch = real;
    await k.mirror.sync();
    assert.deepEqual(await k.waiting(), [], 'called off');
    assert.equal((await k.mirror.status()).problem, null);
  } finally {
    await k.stop();
  }
});

test('"The phone turned annai\'s notifications off" goes once a sync finds them on again by itself; while they are off, each sync says it again (sound-start 14.3)', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    k.source.sub = null;
    k.source.allowed = 'denied';
    await k.mirror.sync();
    await k.mirror.sync();
    assert.equal((await k.mirror.status()).problem?.needsYou, true);
    k.source.allowed = 'granted'; // allowed again in the phone's settings
    await k.mirror.sync();
    await k.flush();
    assert.equal((await k.waiting()).filter((x) => x.endpoint === k.source.sub.endpoint).length, 1, 'the reminder waits again');
    assert.equal((await k.mirror.status()).problem, null, 'and no line says that none reaches a closed annai');
  } finally {
    await k.stop();
  }
});

test("a reminder annai said with no connection is called off for as long as the relay may still send its copy: the relay's own hour, one number held here (sound-start 14.4)", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    const pushed = k.pushed().length;
    k.net.online = false;
    k.net.offline = true;
    await k.to(at('10:00'));
    k.service.answer(...Array(5).fill(503)); // the push service is down: the relay tries at 10:00:30, 10:01, 10:02, 10:04 and 10:08, and next at 10:16
    for (const t of ['10:00:30', '10:01', '10:02', '10:04', '10:08']) await k.deliver(at(t));
    assert.equal((await k.waiting()).length, 1, 'it tries again');
    await k.to(at('10:14'));
    k.net.online = true;
    k.net.offline = false;
    await k.mirror.sync();
    await k.flush();
    assert.deepEqual(await k.waiting(), []);
    await k.deliver(at('10:17'));
    assert.equal(k.pushed().length, pushed, 'never sent');
  } finally {
    await k.stop();
  }
  assert.equal(LONG_SENT_MS, RETRY_FOR);
});

// TC3: an annai from before this kept what it said in /push.json. With notifications off nothing else changes that file, so the next sync writes it away.
test("an updated phone's old list of what annai said leaves /push.json at the next sync, notifications off too", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.ws.write(SYS_DEVICE, FILE, { on: false, relay: RELAY, key: null, endpoint: null, hello: null, items: {}, cancels: [], problem: null, given: { [`${k.trip}|w-1`]: k.clock.now() } }, { author: 'system' });
    await k.mirror.sync();
    assert.equal(String(await k.ws.readText(SYS_DEVICE, FILE)).includes('given'), false);
    assert.equal(String(await k.ws.readText(SYS_DEVICE, FILE)).includes(k.trip), false);
  } finally {
    await k.stop();
  }
});

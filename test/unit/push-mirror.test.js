import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushKit, RELAY, at, iso, LA } from './push-kit.js';
import { moves, plan, GRACE_MS, MAX_WAITING, PAD, FILE, GIVEN_FILE, TOKENS, MOVE_MS, NEAR_MS, CALM_MS, LONG_SENT_MS } from '../../src/core/push/mirror.js';
import { relayAddress, relayClient, RelayError } from '../../src/core/push/relay-client.js';
import { SYS_DEVICE, ME } from '../../src/core/scopes.js';
import { toBase64Url } from '../../src/core/bytes.js';
import { newVapidJwk } from '../../relay/src/vapid.js';
import { RETRY_FOR } from '../../relay/src/relay.js';
import { StorageFullError } from '../../src/core/errors.js';

const MIN = 60_000;
const TEA = { title: 'Tea at the inn', fixed: true, start: { at: iso('16:00'), tz: LA } };

/** What annai says it gave itself: the service worker shows a push for one of these quietly (sw.js, sw-push.test.js). @param {any} k @returns {Promise<string[]>} */
const givenOf = async (k) => Object.keys((await k.ws.readJSON(SYS_DEVICE, GIVEN_FILE)) ?? {});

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
      await k.flush(5000); // the wait ends: annai says it, once, and the mirror hears it at once: a push the phone held back for it would come quietly
      assert.equal(k.agent.wakes.length, 1);
      assert.deepEqual(await k.waiting(), []);
      assert.equal(k.pushed().length, 1);
      assert.deepEqual(await givenOf(k), [w ? `${k.trip}|${w.id}` : `${k.trip}|plan:tea:coming-up|${at('16:00')}`]);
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

test('the test notification reaches the push service 15 s later', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    await k.flush();
    await k.mirror.test();
    await k.deliver(k.clock.now() + 15_000);
    assert.match(k.pushed().at(-1).body, /^A test/);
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

test("a reminder annai says with no connection is written down as given there and then: the relay's copy, which can't be called off, comes quietly when the signal returns, not as a second reminder (sound-start 14.1)", async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    const v = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:05') }, fallback: 'Walk.' });
    await k.flush();
    k.net.online = false;
    k.net.offline = true;
    const asked = k.net.calls.length;
    await k.to(at('10:00'));
    assert.equal(k.agent.wakes.length, 1, 'annai says it itself');
    await k.flush();
    assert.deepEqual([await givenOf(k), k.net.calls.length], [[`${k.trip}|${w.id}`], asked], 'with no request made');
    assert.match(String((await k.mirror.status()).problem?.message), /no connection/);
    await k.deliver(at('10:01'));
    assert.equal(k.pushed().at(-1).key, `${k.trip}|${w.id}`, 'the relay, never told, sent its copy');
    await k.to(at('10:05')); // and the next one, still without a connection
    await k.flush();
    assert.deepEqual((await givenOf(k)).sort(), [`${k.trip}|${w.id}`, `${k.trip}|${v.id}`].sort());
  } finally {
    await k.stop();
  }
});

test('with a connection it is written down before the relay is asked to call its copy off, so a link that hangs there leaves it known too; a phone too full to write it still calls the copy off', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    const v = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('11:00') }, fallback: 'Walk.' });
    await k.flush();
    /** @type {() => void} */
    let open = () => {};
    k.net.hold = new Promise((r) => { open = () => r(undefined); });
    const from = k.net.calls.length;
    await k.to(at('10:00') + 600);
    for (let i = 0; i < 200 && k.net.calls.length === from; i++) await new Promise((r) => { setTimeout(r, 5); });
    assert.equal(k.net.calls.at(-1)?.method, 'DELETE');
    assert.deepEqual(await givenOf(k), [`${k.trip}|${w.id}`]);
    k.net.hold = null;
    open();
    await k.flush();
    // Full: every write of the mirror's files is refused.
    const write = k.ws.write.bind(k.ws);
    k.ws.write = /** @type {any} */ (async (/** @type {any[]} */ ...a) => {
      if (a[1] === FILE || a[1] === GIVEN_FILE) throw new StorageFullError();
      return /** @type {any} */ (write)(...a);
    });
    await k.to(at('11:00'));
    await k.flush();
    k.ws.write = write;
    assert.deepEqual((await k.waiting()).map((x) => x.sendAt), [], `${v.id} is called off all the same`);
  } finally {
    await k.stop();
  }
});

/** Real time passes until the key is written down, as long as a request may hang: a second here. @param {any} k @param {string} key */
async function written(k, key) {
  for (let i = 0; i < 200 && !(await givenOf(k)).includes(key); i++) await new Promise((r) => { setTimeout(r, 5); });
  return (await givenOf(k)).includes(key);
}

// A weak signal: a request hangs for as long as the link does, and every sync behind it waits. What annai says meanwhile is written down all the same.
for (const [hung, way, method] of /** @type {const} */ ([["the call-off of the reminder before", 'hold', 'DELETE'], ['the sending of another reminder', 'gate', 'POST']])) {
  test(`a reminder annai says while a request to the relay hangs (${hung}) is written down as given at once, not behind the request: its copy comes quietly`, async () => {
    const k = await pushKit({ live: false });
    let open = () => {};
    try {
      await k.mirror.turnOn(RELAY);
      await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
      const v = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:01') }, fallback: 'Walk.' });
      await k.flush();
      k.net[way] = new Promise((r) => { open = () => r(undefined); });
      const from = k.net.calls.length;
      if (way === 'gate') {
        await k.to(at('09:59'));
        await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('12:00') }, fallback: 'Lunch.' });
        await k.to(at('09:59') + 600);
      } else await k.to(at('10:00') + 600);
      for (let i = 0; i < 200 && k.net.calls.length === from; i++) await new Promise((r) => { setTimeout(r, 5); });
      assert.equal(k.net.calls.at(-1)?.method, method, 'the request that hangs');
      const asked = k.net.calls.length;
      await k.to(at('10:01') + 600);
      assert.equal(k.agent.wakes.length, 2, 'annai says both');
      assert.ok(await written(k, `${k.trip}|${v.id}`), 'the second is written down');
      assert.equal(k.net.calls.length, asked, 'and no request after the one that hangs');
    } finally {
      open();
      await k.stop();
    }
  });
}

test('what live mode said before the mirror followed it (its catch-up as annai starts) is written down by the first sync', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    await k.flush();
    k.mirror.dispose(); // not listening, as the mirror of a page whose live mode is still starting
    await k.to(at('10:00'));
    await k.settle();
    assert.deepEqual([k.agent.wakes.length, await givenOf(k)], [1, []]);
    await k.mirror.sync();
    assert.deepEqual(await givenOf(k), [`${k.trip}|${w.id}`]);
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

// Review R8: the reminders annai gave itself are written down by key, for the service worker; a removed trip's go.
test('the reminders annai gave on screen are kept by key for two hours, in a file of their own, and a removed trip\'s go at once', async () => {
  const k = await pushKit({ live: false });
  try {
    await k.mirror.turnOn(RELAY);
    k.sensors.visible(true);
    const w = await k.live.setWatch(k.trip, { when: { type: 'time', at: iso('10:00') }, fallback: 'Tea time.' });
    const v = await k.live.setWatch(ME, { when: { type: 'time', at: iso('10:01') }, fallback: 'Call home.' });
    await k.flush();
    await k.to(at('10:01'));
    await k.flush();
    assert.deepEqual((await givenOf(k)).sort(), [`${k.trip}|${w.id}`, `me|${v.id}`].sort());
    k.agent.opened(null);
    const { removeTrip } = await import('../../src/core/scopes.js');
    await removeTrip(k.store, k.trip);
    await k.live.forget(k.trip);
    await k.mirror.settled(); // no clock moved: not the sync half a second on
    assert.deepEqual(await givenOf(k), [`me|${v.id}`]);
    // Nor is the trip's id in an older version of the file: it keeps no history (spec §4.9).
    assert.deepEqual(await k.ws.history(SYS_DEVICE, GIVEN_FILE), []);
    await k.to(at('12:02'));
    await k.live.setWatch(ME, { when: { type: 'time', at: iso('15:00') }, fallback: 'Later.' });
    await k.flush();
    assert.deepEqual(await givenOf(k), [], 'two hours on, nothing held back can still come');
  } finally {
    await k.stop();
  }
});

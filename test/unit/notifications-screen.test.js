// Settings → Notifications while it is open, drawn on a stand-in page over the mirror and the relay's own code: what it says as the state changes under it, and
// what it leaves alone. Where things stand on the page, the caret and the scroll are notifications.spec.js's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standInPage } from './page-kit.js';
import { pushKit, RELAY } from './push-kit.js';

standInPage('#/notifications');
const page = /** @type {any} */ (globalThis);
const { renderNotifications } = await import('../../src/ui/screens/notifications.js');

const { MOVED_MS } = await import('../../src/ui/notices.js');

const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

/** Notifications turned on (unless off), and their screen open. @param {{ off?: boolean }} [o] */
async function open({ off = false } = {}) {
  const k = await pushKit({ live: false });
  if (!off) await k.mirror.turnOn(RELAY);
  await k.flush();
  /** @type {string[]} */
  const toasts = [];
  let renders = 0;
  const screen = await renderNotifications({ push: k.mirror, notices: { toast: (/** @type {string} */ s) => { toasts.push(s); } }, render: () => { renders++; } });
  const role = (/** @type {string} */ r) => screen.querySelectorAll('p').find((/** @type {any} */ p) => p.getAttribute('role') === r);
  return {
    k, screen, toasts, renders: () => renders,
    address: screen.querySelector('input'),
    status: () => role('status').textContent,
    alert: () => (role('alert').hidden ? null : role('alert').textContent),
    /** The buttons that show above Relay. */
    shown: () => screen.querySelector('.acts').children.filter((/** @type {any} */ b) => !b.hidden).map((/** @type {any} */ b) => b.textContent),
    button: (/** @type {string} */ name) => screen.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === name),
  };
}

/** The phone lost its subscription and refuses a new one. @param {any} k @returns {() => void} it takes one again */
function refusing(k) {
  const real = k.source.subscribe;
  k.source.sub = null;
  k.source.subscribe = async () => { throw new DOMException('Permission denied.', 'NotAllowedError'); };
  return () => { k.source.subscribe = real; };
}

const WELL = ['Turn off', 'Send a test notification'];
const TAKEN = ['Turn on notifications', 'Turn off'];

test('a sync nobody asked for that fails shows on the open screen, and so does the subscription mended by itself; what is typed in Relay address stays, in the same field', async () => {
  const s = await open();
  const { k } = s;
  try {
    assert.deepEqual([s.status(), s.alert(), s.shown()], ['On · 0 reminders waiting at the relay.', null, WELL]);
    s.address.value = 'https://half.typed';
    k.net.online = false;
    await k.mirror.sync();
    await settle();
    assert.match(s.alert() ?? '', /connection/);
    k.net.online = true;
    const back = refusing(k);
    await k.mirror.sync();
    await settle();
    assert.match(s.alert() ?? '', /tap Turn on notifications/);
    assert.deepEqual(s.shown(), TAKEN);
    back();
    await k.mirror.sync();
    await settle();
    assert.deepEqual([s.status(), s.alert(), s.shown()], ['On · 0 reminders waiting at the relay.', null, WELL]);
    assert.equal(s.screen.querySelector('input'), s.address);
    assert.equal(s.address.value, 'https://half.typed');
    assert.equal(s.renders(), 0, 'nothing drawn anew');
  } finally {
    await k.stop();
  }
});

test('a refused test notification brings the button it names at once, and once the phone has a subscription again neither its words nor the button stay', async () => {
  const s = await open();
  const { k } = s;
  try {
    const back = refusing(k);
    await s.button('Send a test notification').tap();
    await k.flush();
    await settle();
    assert.match(s.alert() ?? '', /tap Turn on notifications/);
    assert.deepEqual(s.shown(), TAKEN);
    const deaf = () => s.screen.querySelector('.acts').classList.contains('over');
    assert.equal(deaf(), true, 'buttons that came under a finger ignore taps a moment');
    await new Promise((r) => setTimeout(r, MOVED_MS + 50));
    assert.equal(deaf(), false);
    await k.mirror.sync();
    await settle();
    assert.equal(deaf(), false, 'a sync that changes nothing takes no tap away');
    back();
    await k.mirror.sync();
    await settle();
    assert.deepEqual([s.alert(), s.shown()], [null, WELL]);
  } finally {
    await k.stop();
  }
});

test('a button at work is left alone, its line too, whatever changes meanwhile; once it has ended the screen says how things stand', async () => {
  const s = await open();
  const { k } = s;
  try {
    /** @type {() => void} */
    let go = () => {};
    k.net.gate = new Promise((r) => { go = () => r(undefined); });
    const trial = s.button('Send a test notification');
    const tapped = trial.tap();
    await settle(); // its sync has gone through and told of the state; the test itself waits at the relay
    assert.deepEqual([trial.disabled, s.status(), s.shown()], [true, 'Sending what waits first, then the test…', WELL]);
    go();
    await tapped;
    await settle();
    assert.deepEqual([trial.disabled, s.status()], [false, 'On · 0 reminders waiting at the relay.']);
    assert.equal(s.toasts.length, 1);
  } finally {
    await k.stop();
  }
});

test("what a tap failed of stays while syncs change nothing, over a problem that stands too, and goes when that problem does", async () => {
  const s = await open();
  const { k } = s;
  try {
    s.address.value = 'ftp://push.example';
    await s.button('Save address').tap();
    await k.mirror.sync();
    await settle();
    assert.match(s.alert() ?? '', /must start with https/);
    const back = refusing(k);
    await k.mirror.sync();
    await settle();
    assert.match(s.alert() ?? '', /tap Turn on notifications/, 'news replaces it');
    // Turn on, the relay not reached: its words, not the ones that stood before the tap.
    s.address.value = RELAY;
    k.net.offline = true;
    await s.button('Turn on notifications').tap();
    await settle();
    await k.mirror.settled();
    await settle();
    assert.match(s.alert() ?? '', /couldn't reach the relay/);
    assert.equal(s.button('Turn on notifications').disabled, false);
    await k.mirror.sync();
    await settle();
    assert.match(s.alert() ?? '', /couldn't reach the relay/);
    k.net.offline = false;
    back();
    await k.mirror.sync();
    await settle();
    assert.deepEqual([s.alert(), s.shown()], [null, WELL]);
  } finally {
    await k.stop();
  }
});

test('Turn on refused by the phone says once how to allow notifications, until they are allowed', async () => {
  const s = await open({ off: true });
  const { k } = s;
  try {
    const help = () => s.screen.querySelectorAll('p').filter((/** @type {any} */ p) => !p.hidden && /^Notifications are (blocked|turned off)/.test(p.textContent)).length;
    assert.deepEqual([s.shown(), help()], [['Turn on notifications'], 0]);
    k.source.ask = async () => (k.source.allowed = 'denied');
    await s.button('Turn on notifications').tap();
    await settle();
    assert.equal(help(), 1);
    assert.match(s.status(), /^Off: /);
    await k.mirror.sync();
    await settle();
    assert.equal(help(), 1);
    k.source.allowed = 'granted';
    await k.mirror.sync();
    await settle();
    assert.equal(help(), 0);
  } finally {
    await k.stop();
  }
});

test("the screen's listener ends with the screen, however often it is opened", async () => {
  /** @type {(() => void)[]} */
  const frames = [];
  /** @type {(() => void)[]} */
  const watching = [];
  page.requestAnimationFrame = (/** @type {() => void} */ fn) => frames.push(fn);
  page.MutationObserver = class {
    /** @param {() => void} fn */
    constructor(fn) { this.fn = fn; }
    observe() { watching.push(this.fn); }
    disconnect() {}
  };
  let heard = 0;
  const push = { status: async () => ({ on: true, relay: RELAY, problem: null, waiting: 0, supported: 'yes', permission: 'granted' }), onChange: () => { heard++; return () => { heard--; }; } };
  const main = page.document.createElement('main');
  for (let i = 0; i < 3; i++) {
    const screen = await renderNotifications({ push });
    main.replaceChildren(screen);
    for (const fn of frames.splice(0)) fn();
    assert.equal(heard, 1);
    Object.defineProperty(screen, 'isConnected', { value: false });
    for (const fn of watching.splice(0)) fn();
    assert.equal(heard, 0);
  }
});

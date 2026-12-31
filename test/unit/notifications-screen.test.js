// Settings → Notifications while it is open, drawn on a stand-in page over the mirror and the relay's own code: what it says as the state changes under it, and
// what it leaves alone. Where things stand on the page, the caret, the scroll and what a finger hits are notifications.spec.js's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standInPage } from './page-kit.js';
import { pushKit, RELAY } from './push-kit.js';

standInPage('#/notifications');
const page = /** @type {any} */ (globalThis);
const { renderNotifications } = await import('../../src/ui/screens/notifications.js');

const { MOVED_MS } = await import('../../src/ui/notices.js');

/** Who hears annai come to the front or leave it (the stand-in page's own document hears nobody). @type {Set<(e: any) => void>} */
const fronts = new Set();
page.document.addEventListener = (/** @type {string} */ type, /** @type {(e: any) => void} */ fn) => { if (type === 'visibilitychange') fronts.add(fn); };
page.document.removeEventListener = (/** @type {string} */ type, /** @type {(e: any) => void} */ fn) => { if (type === 'visibilitychange') fronts.delete(fn); };
/** annai comes back to the front: each listener gets the event, as from a browser. */
const front = () => { for (const fn of fronts) fn({ type: 'visibilitychange' }); };

const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
/** Past the moment buttons that moved ignore taps. */
const moved = () => new Promise((r) => setTimeout(r, MOVED_MS + 50));

/** Notifications turned on (unless off), and their screen open. allowed: the permission as the screen first reads it. @param {{ off?: boolean, allowed?: string }} [o] */
async function open({ off = false, allowed = 'granted' } = {}) {
  const k = await pushKit({ live: false });
  if (!off) await k.mirror.turnOn(RELAY);
  await k.flush();
  k.source.allowed = allowed;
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
    /** Whether those buttons ignore taps for now. */
    deaf: () => screen.querySelector('.acts').classList.contains('over'),
    /** How many lines say how to allow notifications. */
    help: () => screen.querySelectorAll('p').filter((/** @type {any} */ p) => !p.hidden && /^Notifications are (blocked|turned off)/.test(p.textContent)).length,
    /** Taps a button, and waits for what it started. @param {string} name */
    async tap(name) {
      await screen.querySelectorAll('button').find((/** @type {any} */ b) => b.textContent === name).tap();
      await settle();
      await k.mirror.settled();
      await settle();
    },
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

test("what to do where a test notification doesn't come stands under the buttons while the test button shows, and not while notifications are off or the phone blocks them", async () => {
  const s = await open({ off: true });
  try {
    const line = s.screen.querySelectorAll('p').find((/** @type {any} */ p) => p.textContent === "If a test notification doesn't come, tap Turn off, then Turn on notifications.");
    assert.equal(line.hidden, true);
    await s.tap('Turn on notifications');
    assert.equal(line.hidden, false);
    assert.ok(s.screen.children.indexOf(line) > s.screen.children.indexOf(s.screen.querySelector('.acts')), 'it moves no button');
    s.k.source.allowed = 'denied'; // taken away in the phone's settings: no test button, so no line that names one
    front();
    await settle();
    assert.deepEqual([s.shown(), line.hidden], [TAKEN, true]);
    await s.tap('Turn off');
    assert.equal(line.hidden, true);
  } finally {
    await s.k.stop();
  }
});

test('a refused test notification brings the button it names at once, and once the phone has a subscription again neither its words nor the button stay', async () => {
  const s = await open();
  const { k } = s;
  try {
    await moved(); // the first draw's own: the stand-in page counts a screen as on the page from the start
    assert.equal(s.deaf(), false);
    const back = refusing(k);
    await s.button('Send a test notification').tap();
    await k.flush();
    await settle();
    assert.match(s.alert() ?? '', /tap Turn on notifications/);
    assert.deepEqual(s.shown(), TAKEN);
    assert.equal(s.deaf(), true, 'buttons that came under a finger ignore taps a moment');
    await moved();
    assert.equal(s.deaf(), false);
    await k.mirror.sync();
    await settle();
    assert.equal(s.deaf(), false, 'a sync that changes nothing takes no tap away');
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
    await s.tap('Save address');
    await k.mirror.sync();
    await settle();
    assert.match(s.alert() ?? '', /must start with https/);
    const back = refusing(k);
    await k.mirror.sync();
    await settle();
    assert.match(s.alert() ?? '', /tap Turn on notifications/, 'news replaces it');
    s.address.value = 'ftp://push.example';
    await s.tap('Save address');
    assert.match(s.alert() ?? '', /must start with https/, 'said over the problem that stands');
    // Turn on, the relay not reached: its words, not the ones that stood before the tap.
    s.address.value = RELAY;
    k.net.offline = true;
    await s.tap('Turn on notifications');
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

test('the first Turn on, which the phone allows and which then fails, says why: the relay not reached, the push service not reached, a bad address', async () => {
  for (const [how, words] of /** @type {const} */ ([
    ['relay', /couldn't reach the relay.*Nothing was turned on/],
    ['push', /push service couldn't be reached.*Nothing was turned on/],
    ['address', /must start with https/],
  ])) {
    const s = await open({ off: true, allowed: 'default' });
    const { k } = s;
    try {
      k.source.ask = async () => (k.source.allowed = 'granted');
      if (how === 'relay') k.net.offline = true;
      if (how === 'push') k.source.subscribe = async () => { throw new DOMException('Registration failed - push service error', 'AbortError'); };
      if (how === 'address') s.address.value = 'ftp://push.example';
      await s.tap('Turn on notifications');
      assert.match(s.alert() ?? '', words, how);
      assert.match(s.status(), /^Off: /, how);
      assert.deepEqual([s.button('Turn on notifications').disabled, s.shown()], [false, ['Turn on notifications']], how);
    } finally {
      await k.stop();
    }
  }
});

test('a test notification that fails says why, also where the sync it makes first cleared the problem that stood', async () => {
  const s = await open();
  const { k } = s;
  try {
    k.net.online = false;
    await k.mirror.sync();
    await settle();
    assert.match(s.alert() ?? '', /no connection/);
    k.net.online = true;
    k.net.offline = true; // nothing waits, so the sync inside the test asks the relay nothing and goes through; the test's own request is lost
    await s.tap('Send a test notification');
    assert.equal((await k.mirror.status()).problem, null, 'that sync cleared it');
    assert.match(s.alert() ?? '', /couldn't reach the relay/);
    assert.equal(s.toasts.length, 0);
  } finally {
    await k.stop();
  }
});

test("after Turn on and Turn off the buttons that came ignore taps a moment on the screen on show, nothing drawn anew; Relay address keeps what was typed, which Turn on then uses, and a failed test's words don't stay on the Off screen", async () => {
  const s = await open({ off: true });
  const { k } = s;
  try {
    await moved();
    assert.equal(s.deaf(), false);
    /** @type {() => void} */
    let go = () => {};
    k.net.gate = new Promise((r) => { go = () => r(undefined); });
    s.address.value = `${RELAY}/`;
    await s.button('Turn on notifications').tap();
    await settle(); // at work: its first notification waits at the relay
    s.address.value = 'https://typed.meanwhile';
    go();
    k.net.gate = null;
    await k.mirror.settled();
    await settle();
    assert.deepEqual([s.shown(), s.deaf(), s.address.value, s.renders()], [WELL, true, 'https://typed.meanwhile', 0]);
    await moved();
    k.net.offline = true;
    await s.tap('Send a test notification');
    assert.match(s.alert() ?? '', /couldn't reach the relay/);
    k.net.offline = false;
    s.address.value = 'https://typed.not.saved/';
    await s.tap('Turn off');
    assert.match(s.status(), /^Off: /);
    assert.deepEqual([s.alert(), s.shown(), s.deaf(), s.address.value, s.renders()], [null, ['Turn on notifications'], true, 'https://typed.not.saved/', 0]);
    await s.tap('Turn on notifications');
    assert.deepEqual([s.shown(), (await k.mirror.status()).relay, s.address.value, s.renders()], [WELL, 'https://typed.not.saved', 'https://typed.not.saved/', 0]);
  } finally {
    await k.stop();
  }
});

test("Save address draws nothing anew: one that goes through takes an earlier failure's words; Relay address keeps what was typed, refused or not", async () => {
  const s = await open();
  const { k } = s;
  try {
    s.address.value = 'ftp://push.example';
    await s.tap('Save address');
    assert.match(s.alert() ?? '', /must start with https/);
    assert.equal(s.address.value, 'ftp://push.example');
    s.address.value = `${RELAY}/`;
    await s.tap('Save address');
    assert.deepEqual([s.alert(), s.address.value, s.renders(), s.toasts.length, s.button('Save address').disabled], [null, `${RELAY}/`, 0, 1, false]);
  } finally {
    await k.stop();
  }
});

test('a refused Save keeps its words when another tap goes through, here the test that was at work then, also where that test cleared the problem that stood; the status line and the buttons stay the test\'s until it ends', async () => {
  const s = await open();
  const { k } = s;
  try {
    k.net.online = false;
    await k.mirror.sync();
    await settle();
    k.net.online = true; // the problem stands until the sync inside the test
    /** @type {() => void} */
    let go = () => {};
    k.net.gate = new Promise((r) => { go = () => r(undefined); });
    const asked = k.net.calls.length;
    const tapped = s.button('Send a test notification').tap();
    // At work: its own request waits at the relay, the sync before it done and the problem gone (nothing waits, so that sync asks the relay nothing).
    for (let i = 0; i < 1000 && k.net.calls.length === asked; i++) await settle();
    assert.equal(k.net.calls.length, asked + 1);
    s.address.value = 'ftp://push.example';
    await s.button('Save address').tap();
    assert.match(s.alert() ?? '', /must start with https/);
    assert.deepEqual([s.status(), s.shown()], ['Sending what waits first, then the test…', WELL]);
    go();
    await tapped;
    await settle();
    assert.deepEqual([s.status(), s.toasts.length], ['On · 0 reminders waiting at the relay.', 1], 'the test went through');
    assert.match(s.alert() ?? '', /must start with https/);
  } finally {
    await k.stop();
  }
});

// The stand-in page lays nothing out: here the line of a failure is given room above Relay, as a browser does.
test("a failure's words go up inside the scroll hold: with the caret in Relay address, the page scrolls by the room they take", async () => {
  const s = await open();
  const { k } = s;
  const { scrollBy } = page;
  try {
    const relay = s.screen.querySelector('section');
    const line = s.screen.querySelectorAll('p').find((/** @type {any} */ p) => p.getAttribute('role') === 'alert');
    relay.getBoundingClientRect = () => ({ top: line.hidden ? 300 : 340 });
    /** @type {number[]} */
    const scrolled = [];
    page.scrollBy = (/** @type {number} */ _, /** @type {number} */ y) => { scrolled.push(y); };
    page.document.activeElement = s.address;
    k.net.offline = true; // nothing waits, so the sync inside the test asks the relay nothing; the test's own request is lost
    await s.tap('Send a test notification');
    assert.match(s.alert() ?? '', /couldn't reach the relay/);
    assert.deepEqual(scrolled, [40]);
  } finally {
    page.scrollBy = scrollBy;
    page.document.activeElement = null;
    await k.stop();
  }
});

test('Turn on refused by the phone says once how to allow notifications, until they are allowed', async () => {
  const s = await open({ off: true });
  const { k } = s;
  try {
    assert.deepEqual([s.shown(), s.help()], [['Turn on notifications'], 0]);
    k.source.ask = async () => (k.source.allowed = 'denied');
    await s.button('Turn on notifications').tap();
    await settle();
    assert.equal(s.help(), 1);
    assert.match(s.status(), /^Off: /);
    await k.mirror.sync();
    await settle();
    assert.equal(s.help(), 1);
    k.source.allowed = 'granted';
    await k.mirror.sync();
    await settle();
    assert.equal(s.help(), 0);
  } finally {
    await k.stop();
  }
});

test("back from the phone's settings, where notifications were allowed, the screen no longer says they are blocked: it draws as annai comes to the front", async () => {
  const s = await open({ off: true, allowed: 'default' });
  const { k } = s;
  try {
    k.source.ask = async () => (k.source.allowed = 'denied');
    await s.tap('Turn on notifications');
    assert.equal(s.help(), 1);
    k.source.allowed = 'granted'; // in the phone's settings: nothing tells annai
    await settle();
    assert.equal(s.help(), 1);
    front();
    await settle();
    assert.deepEqual([s.help(), s.alert()], [0, null]);
  } finally {
    await k.stop();
  }
});

test("what the screen listens to ends with the screen, however often it is opened", async () => {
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
  fronts.clear(); // the screens of the rows above, never put on a page
  for (let i = 0; i < 3; i++) {
    const screen = await renderNotifications({ push });
    main.replaceChildren(screen);
    for (const fn of frames.splice(0)) fn();
    assert.deepEqual([heard, fronts.size], [1, 1]);
    Object.defineProperty(screen, 'isConnected', { value: false });
    for (const fn of watching.splice(0)) fn();
    assert.deepEqual([heard, fronts.size], [0, 0]);
  }
});

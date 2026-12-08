import { test, expect } from '@playwright/test';
import { openApp, waitForServiceWorker, startModelServer, addProvider, anthropicToolReply, writeRecords, writeEvent, happeningTrip, pickProvider, savedBy, leaveSaved, onMobileData } from './helpers.js';
import { readFileSync } from 'node:fs';
import { startRealtimeServer } from '../fakes/realtime-server.js';
import { encodeWav } from '../../src/core/voice/pcm.js';
import { key } from '../../src/core/l10n.js';

// Plan ahead, part 2: the moments (docs/superpowers/specs/2026-11-30-plan-ahead-2-moments-design.md, "End to end"). A made-up day on a made-up coast
// road, in UTC: lunch at Cliffside Diner 12:00 to 13:00, then Gull Point, flexible, at 14:30, 14.2 km on (about 24 min by car, so to leave by 14:06).
// The page's clock and its emulated GPS drive the day, as plan-ahead.spec.js's do; the stand-in model counts what woke her.
test.use({ timezoneId: 'UTC' }); // the day's times are UTC, whatever the host's zone: a phone's zone, which the trip's day (happeningTrip) is dated in

const wav = { status: 200, type: 'audio/wav', body: Buffer.from(encodeWav(Float32Array.from({ length: 4800 }, (_, i) => 0.3 * Math.sin(i / 3)), 16000)) };
const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
const sleep = { name: 'sleep', input: {} };
/** Meters in a degree of latitude, as annai counts them. */
const DEG = (6_371_000 * Math.PI) / 180;
/** A point some meters south of the harbor (the road runs south). @param {number} m */
const south = (m) => ({ lat: 12.3456 - m / DEG, lng: 98.7654 });
const CLIFF = { name: 'Cliffside Diner', ...south(40_000) };
const GULL = { name: 'Gull Point', ...south(54_200) };
const PIECE = 'Ask for the window seats. The chowder is the thing here.';

/** The day, 2027-04-02, on the phone's clock (UTC). @param {string} hhmm */
const iso = (hhmm, day = '2027-04-02') => `${day}T${hhmm.length === 5 ? `${hhmm}:00` : hhmm}Z`;
/** A plan item's time, in UTC. @param {string} hhmm */
const at = (hhmm) => ({ at: iso(hhmm), tz: 'UTC' });
const LUNCH = { id: 'lunch', title: 'Lunch at Cliffside Diner', kind: 'meal', fixed: true, start: at('12:00'), end: at('13:00'), place: CLIFF };
const PLAN = {
  '/plan/lunch.json': LUNCH,
  '/plan/gull.json': { id: 'gull', title: 'Gull Point', fixed: false, start: at('14:30'), end: at('15:00'), place: GULL },
};
/** annai's own line at the lunch's end, in the screens' English. */
const LINE = 'Lunch at Cliffside Diner: its planned time is over. Next on the itinerary: Gull Point at 14:30. About 24 min by car. Leave by 14:06.';

/** A speech-out voice at the stand-in, so what annai says can be counted. @param {import('@playwright/test').Page} page @param {string} origin */
async function speechOut(page, origin) {
  await addProvider(page, 'Custom provider', { ability: 'Voice', name: 'Voice', url: `${origin}/voice`, key: 'sk-voice-test', model: 'voice' });
  await page.getByLabel('Add a model to speech-out').selectOption({ label: 'Voice / voice' });
  await page.getByRole('button', { name: 'Add to speech-out' }).click();
  await expect(page.getByText('1. Voice / voice')).toBeVisible();
}

/** The stand-in's Shiori: she sleeps, for every wake. Nothing of hers is voiced, so annai's own line is the only thing the voice says. */
const SHIORI = () => sse(anthropicToolReply([sleep]));

/**
 * annai with the stand-in as Shiori, its speech-out voice, voice on, a trip happening today with the plan given, GPS on from the start (a switch left
 * on) at the diner, the conversation open, and a tap in it (annai may play sound), on the page's clock from 12:00.
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').BrowserContext} context @param {any} server
 * @param {{ plan?: Record<string, any>, start?: string, where?: { lat: number, lng: number }, quiet?: { from: string, to: string } }} [o]
 */
async function ready(page, context, server, { plan = PLAN, start = '12:00', where = CLIFF, quiet } = {}) {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: where.lat, longitude: where.lng, accuracy: 10 });
  await page.clock.install({ time: new Date(iso(start)) });
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${server.origin}/b`, key: 'sk-test-b', model: 'b-model' });
  await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
  await page.getByRole('button', { name: 'Add to main' }).click();
  await expect(page.getByText('1. Stand-in / b-model')).toBeVisible();
  await speechOut(page, server.origin);
  await page.goto('/#/voice');
  await page.getByRole('radio', { name: 'On', exact: true }).check();
  await expect(page.getByText('Voice is on.')).toBeVisible();
  await page.goto('/#/trips');
  const trip = await happeningTrip(page, 'Test coast');
  await writeRecords(page, trip, { write: plan });
  await page.evaluate(async (quiet) => {
    const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
    const { Workspace } = await import(/** @type {string} */ ('/src/core/workspace.js'));
    const { updateAppSettings } = await import(/** @type {string} */ ('/src/core/settings.js'));
    const store = await createIdbStore();
    await updateAppSettings(new Workspace(store), { live: { on: true }, ...(quiet ? { shiori: { budgets: { quietHours: quiet } } } : {}) });
    store.close();
  }, quiet);
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/talk`);
  await page.reload();
  await expect(page.locator('.live-chip')).toHaveText(/^GPS on/);
  // The agent as window.agent from its next wake or reminder on (the lines these tests wait on, an arrival's wake, a piece and annai's line at an end, come
  // through one): `played` reads its speaker.
  await page.evaluate(async () => {
    const { Halves } = await import(/** @type {string} */ ('/src/core/agent/halves.js'));
    for (const name of /** @type {const} */ (['wake', 'remind'])) {
      const was = Halves.prototype[name];
      Halves.prototype[name] = function (/** @type {any[]} */ ...a) {
        /** @type {any} */ (window).agent = this;
        return /** @type {Function} */ (was).apply(this, a);
      };
    }
  });
  await page.locator('.talk-head').click({ position: { x: 2, y: 2 } }); // a tap in annai: it may play sound
  await page.waitForTimeout(2000); // the unlock's silent clip starts (WebKit takes a moment)
  return trip;
}

/**
 * Waits until annai's voice has played out what it was asked to say (the speaker's own flag, on the agent `ready` caught: with no agent it fails, it never
 * passes unseen): a clip still playing when the page's clock jumps half an hour reads as a stalled voice, which rests, and a line after it finds no voice.
 * Ask it after the line reached the voice (voiced).
 * @param {import('@playwright/test').Page} page
 */
const played = (page) => expect.poll(() => page.evaluate(() => /** @type {any} */ (window).agent.voice.speaker.speaking), { timeout: 20_000 }).toBe(false);

/**
 * What an absence is asserted after: a wake that was going to come goes out within the look the clock or a fix makes (a task or two, then one request to a
 * stand-in), so a second is past it (plan-ahead.spec.js settles the same second, past its 0.3 s clip). Not measured: nothing here can be waited for.
 * @param {import('@playwright/test').Page} page @param {number} [ms]
 */
const settled = (page, ms = 1000) => page.waitForTimeout(ms);
/** The wait for an absence after a line was voiced (played has seen its clip end): the 1.5 s the three such waits had when f34092cbc shared them, kept as an allowance; not measured. */
const AFTER_VOICE = 1500;

/** The page's clock moved on to hhmm (timers due on the way fire). @param {import('@playwright/test').Page} page @param {string} hhmm */
async function until(page, hhmm) {
  const now = await page.evaluate(() => Date.now());
  const to = Date.parse(iso(hhmm));
  if (to > now) await page.clock.fastForward(to - now);
}

/** The phone at p, with a fresh fix: a few meters' jitter, so the emulated GPS tells the page again. @param {import('@playwright/test').Page} page @param {import('@playwright/test').BrowserContext} context @param {{ lat: number, lng: number }} p */
async function goTo(page, context, p) {
  const n = (goTo.n = (goTo.n ?? 0) + 1);
  await context.setGeolocation({ latitude: p.lat + (n % 2 ? 2 : -2) / DEG, longitude: p.lng, accuracy: 10 });
  await page.clock.fastForward(5000);
}
/** @type {number | undefined} */
goTo.n = undefined;

/** The phone locked or unlocked (visibility), as live.spec.js does. @param {import('@playwright/test').Page} page @param {boolean} hidden */
async function locked(page, hidden) {
  await page.evaluate((h) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

/** annai's connection, as its sensor reads it (the network itself stays, so the speech-out stand-in still answers). @param {import('@playwright/test').Page} page @param {boolean} on */
async function online(page, on) {
  await page.evaluate((v) => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => v });
    window.dispatchEvent(new Event(v ? 'online' : 'offline'));
  }, on);
}

/** The requests whose newest message woke her for these words. @param {any} server @param {RegExp} words */
const wokeFor = (server, words) => server.bodies('/b/v1/messages').filter((/** @type {any} */ b) => words.test(JSON.stringify(b.messages.at(-1))));
const END = /the planned time of \\"Lunch at Cliffside Diner\\"/;
/** What the speech-out voice was asked to say, all of it. @param {any} server */
const voiced = (server) => server.bodies('/voice/audio/speech').map((/** @type {any} */ b) => b.input).join(' ');

/** Arrives at the diner at about 12:05 with annai in front: stopped there 2 minutes. @param {import('@playwright/test').Page} page @param {import('@playwright/test').BrowserContext} context @param {any} server */
async function arrive(page, context, server) {
  await until(page, '12:02');
  await goTo(page, context, CLIFF);
  await until(page, '12:05');
  await expect.poll(() => wokeFor(server, /you arrived at Cliffside Diner/).length, { timeout: 20_000 }).toBe(1);
}

test("arrived on screen and still inside at its end: annai's own line at once, on the card and aloud, while her wake to add to it is still unanswered; then that wake, whose reason names the end, the next stop, the time to leave, the free time, that annai has told them, and the on-the-day skill; her turn only slept, and nothing more is said (plan ahead, part 2, §2.1, §3.2, §3.4)", async ({ page, context }) => {
  // The stand-in holds the end's wake until the test releases it: annai's line must not wait for it.
  /** @type {() => void} */
  let release = () => {};
  const released = new Promise((resolve) => { release = () => resolve(undefined); });
  const server = await startModelServer({ '/b/v1/messages': (/** @type {any} */ body) => (END.test(JSON.stringify(body?.messages?.at(-1))) ? { ...SHIORI(), until: released } : SHIORI()), '/voice/audio/speech': wav });
  try {
    await ready(page, context, server);
    await arrive(page, context, server);
    expect(String(JSON.stringify(wokeFor(server, /you arrived at/)[0].messages.at(-1)))).toContain('The on-the-day skill says what to say');
    await until(page, '12:58');
    await goTo(page, context, CLIFF);
    await until(page, '13:00:30');
    // Her wake is out and unanswered; annai's line, from the plan's data, with no model (the design check's option 2), is on its card and in its voice meanwhile.
    await expect.poll(() => wokeFor(server, END).length, { timeout: 20_000 }).toBe(1);
    await expect(page.locator('.notices .notice', { hasText: 'its planned time is over' })).toHaveCount(1, { timeout: 20_000 });
    await expect.poll(() => voiced(server), { timeout: 20_000 }).toContain(LINE);
    release();
    const text = JSON.stringify(wokeFor(server, END)[0].messages.at(-1));
    expect(text).toMatch(/the planned time of \\"Lunch at Cliffside Diner\\" \(12:00–13:00\) is over, and the user is there; next on the plan: \\"Gull Point\\" \(14:30\), 14\.2 km away in a straight line, about 24 min by car, to leave by 14:06: about 6\d min free before then\. annai itself has told them what is next and when: don't say it again unless they ask\. The on-the-day skill says what you may add\./);
    await expect(page.locator('.convo .system-line', { hasText: 'Shiori woke for a reminder, or something she watches for: Lunch at Cliffside Diner.' })).toHaveCount(2); // the arrival's and the end's
    await played(page);
    // Her turn only slept, which owes nothing: once, still there a while later, nothing more.
    await until(page, '13:10');
    await goTo(page, context, CLIFF);
    await settled(page, AFTER_VOICE);
    expect(wokeFor(server, END)).toHaveLength(1);
    await expect(page.locator('.convo li.line-reminder', { hasText: LINE })).toHaveCount(1);
    expect(voiced(server).split(LINE)).toHaveLength(2); // aloud once, not twice
  } finally {
    await server.stop();
  }
});

test("no end for one outside the place at its end: arrived, then 2 km on at 12:58: no wake, no card, nothing said (plan ahead, part 2, §2.1)", async ({ page, context }) => {
  const server = await startModelServer({ '/b/v1/messages': SHIORI(), '/voice/audio/speech': wav });
  try {
    await ready(page, context, server);
    await arrive(page, context, server);
    await until(page, '12:58');
    await goTo(page, context, south(42_000));
    await until(page, '13:00:30');
    await goTo(page, context, south(42_000));
    await until(page, '13:05');
    await settled(page);
    expect(wokeFor(server, END)).toHaveLength(0);
    await expect(page.locator('.notices .notice', { hasText: 'its planned time is over' })).toHaveCount(0);
    expect(voiced(server)).not.toContain(LINE);
  } finally {
    await server.stop();
  }
});

test("one who arrives after its end: at 13:10 its arrival's window has closed, so no arrival wake; on coming there annai's line (the test puts them there at once; by car it is about a minute after parking, live-moments.test.js), on its card and aloud, and her wake to add to it, with its free time, once (her add-on needs no arrival: U245; the line as U195 picked it; U244: a known limitation, 2026-12-05; plan ahead, part 2, §2.1)", async ({ page, context }) => {
  const server = await startModelServer({ '/b/v1/messages': SHIORI(), '/voice/audio/speech': wav });
  try {
    await ready(page, context, server, { where: south(30_000) }); // 10 km up the road at 12:00: running late for lunch
    await until(page, '13:10');
    await goTo(page, context, CLIFF);
    // One card (its running-late card, from 12:00, may share a stack with it: the stack holds the card, so the stack itself isn't counted).
    await expect(page.locator('.notices .notice:not(.notice-stack)', { hasText: LINE })).toHaveCount(1, { timeout: 20_000 });
    await expect.poll(() => voiced(server), { timeout: 20_000 }).toContain(LINE);
    await expect.poll(() => wokeFor(server, END).length, { timeout: 20_000 }).toBe(1);
    expect(JSON.stringify(wokeFor(server, END)[0].messages.at(-1))).toMatch(/to leave by 14:06: about 5\d min free before then\. annai itself has told them what is next and when/);
    await played(page);
    await until(page, '13:20');
    await goTo(page, context, CLIFF);
    await settled(page, AFTER_VOICE);
    expect(wokeFor(server, /you arrived at Cliffside Diner/)).toHaveLength(0);
    expect(wokeFor(server, END)).toHaveLength(1);
    await expect(page.locator('.notices .notice:not(.notice-stack)', { hasText: 'its planned time is over' })).toHaveCount(1);
  } finally {
    await server.stop();
  }
});

test("their own flow: the phone pocketed before annai made the arrival, and annai opened at 13:04 still at the diner: annai's line, on its card and aloud, and her wake to add to it, 62 min free, with no arrival annai saw (U195, U245; plan ahead, part 2, §2.1, §2.4)", async ({ page, context }) => {
  const server = await startModelServer({ '/b/v1/messages': SHIORI(), '/voice/audio/speech': wav });
  try {
    await ready(page, context, server, { start: '11:50', where: south(39_000) }); // 1 km up the road
    await until(page, '11:58');
    await goTo(page, context, CLIFF); // parked; pocketed seconds later, before the arrival's 2 minutes
    await locked(page, true);
    await until(page, '13:04');
    await context.setGeolocation({ latitude: CLIFF.lat, longitude: CLIFF.lng + 0.00002, accuracy: 10 });
    await locked(page, false);
    await page.clock.fastForward(5000); // the first fix after coming back ends the catch-up
    await expect(page.locator('.notices .notice:not(.notice-stack)', { hasText: LINE })).toHaveCount(1, { timeout: 20_000 }); // one card, stacked or not
    await expect.poll(() => voiced(server), { timeout: 20_000 }).toContain(LINE);
    await expect.poll(() => wokeFor(server, END).length, { timeout: 20_000 }).toBe(1);
    expect(JSON.stringify(wokeFor(server, END)[0].messages.at(-1))).toMatch(/to leave by 14:06: about 6\d min free before then\. annai itself has told them what is next and when/);
    await played(page);
    await settled(page, AFTER_VOICE);
    expect(wokeFor(server, /you arrived at Cliffside Diner/)).toHaveLength(0);
    expect(wokeFor(server, END)).toHaveLength(1);
    await expect(page.locator('.convo li.line-reminder', { hasText: LINE })).toHaveCount(1);
  } finally {
    await server.stop();
  }
});

test("locked through its end and back on screen inside at 13:04: annai's line, and one catch-up wake to add to it, late by 4 min (plan ahead, part 2, §2.4)", async ({ page, context }) => {
  const server = await startModelServer({ '/b/v1/messages': SHIORI(), '/voice/audio/speech': wav });
  try {
    await ready(page, context, server);
    await arrive(page, context, server);
    await until(page, '12:57');
    await goTo(page, context, CLIFF);
    await locked(page, true);
    await until(page, '13:04');
    await context.setGeolocation({ latitude: CLIFF.lat, longitude: CLIFF.lng + 0.00002, accuracy: 10 });
    await locked(page, false);
    await page.clock.fastForward(5000); // the first fix after coming back ends the catch-up
    await expect(page.locator('.notices .notice', { hasText: LINE })).toHaveCount(1, { timeout: 20_000 });
    await expect.poll(() => wokeFor(server, END).length, { timeout: 20_000 }).toBe(1);
    const text = JSON.stringify(wokeFor(server, END)[0].messages.at(-1));
    expect(text).toMatch(/Catch-up: annai was off screen for [^.]*\. Plan: the planned time of \\"Lunch at Cliffside Diner\\" .* annai itself has told them what is next and when: don't say it again unless they ask\. The on-the-day skill says what you may add \(late by 4 min: annai was off screen\)\./);
  } finally {
    await server.stop();
  }
});

for (const [shape, hhmm, where] of /** @type {[string, string, { lat: number, lng: number }][]} */ ([['2 km away at 13:04', '13:04', south(42_000)], ['inside after the hour, at 14:05', '14:05', CLIFF]])) {
  test(`locked through its end and back on screen ${shape}: nothing (plan ahead, part 2, §2.4)`, async ({ page, context, browserName }) => {
    // The test browsers' GPS keeps the last position for the next watch: Chromium for the sensor's maximumAge (5 s) of real time, which the wait below
    // passes, as minutes locked on a phone do; this WebKit for ever (its positions' timestamps come in microseconds, so every cached one reads as fresh:
    // a probe, 2026-11-30), so its first fix back on screen is the diner, stamped now, whatever the page's clock says. The unit test drives this shape
    // through the sensor (live-moments.test.js, "coming back elsewhere"). Inside after the hour has no such fix to fear.
    test.skip(browserName === 'webkit' && hhmm === '13:04', "WebKit's GPS hands a new watch its last position whatever its age");
    const server = await startModelServer({ '/b/v1/messages': SHIORI(), '/voice/audio/speech': wav });
    try {
      await ready(page, context, server);
      await arrive(page, context, server);
      await until(page, '12:57');
      await goTo(page, context, CLIFF);
      await locked(page, true);
      await page.waitForTimeout(6000); // past the 5 s a test browser keeps a position for the next watch (above)
      await until(page, hhmm);
      await context.setGeolocation({ latitude: where.lat, longitude: where.lng + 0.00002, accuracy: 10 });
      await locked(page, false);
      await page.clock.fastForward(5000);
      await page.clock.fastForward(60_000);
      await settled(page);
      expect(wokeFor(server, END), wokeFor(server, END).map((/** @type {any} */ b) => JSON.stringify(b.messages.at(-1)).slice(0, 900)).join('\n')).toHaveLength(0);
      await expect(page.locator('.notices .notice', { hasText: 'its planned time is over' })).toHaveCount(0);
    } finally {
      await server.stop();
    }
  });
}

test("offline at its end: the card with annai's line, said; back online, no wake for it (plan ahead, part 2, §3.4)", async ({ page, context }) => {
  const server = await startModelServer({ '/b/v1/messages': SHIORI(), '/voice/audio/speech': wav });
  try {
    await ready(page, context, server);
    await arrive(page, context, server);
    await online(page, false);
    await until(page, '12:58');
    await goTo(page, context, CLIFF);
    await until(page, '13:00:30');
    await expect(page.locator('.notices .notice', { hasText: LINE })).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => voiced(server), { timeout: 20_000 }).toContain(LINE);
    await expect(page.locator('.convo li.line-reminder', { hasText: LINE })).toHaveCount(1);
    await played(page);
    const before = server.bodies('/b/v1/messages').length;
    await online(page, true);
    await page.clock.fastForward(5000);
    await settled(page, AFTER_VOICE);
    expect(server.bodies('/b/v1/messages')).toHaveLength(before);
    expect(wokeFor(server, /planned time/)).toHaveLength(0);
  } finally {
    await server.stop();
  }
});

for (const connected of [true, false]) {
  test(`a lunch with a piece${connected ? '' : ', offline'}: its piece on arriving, and at its end annai's line, said, with no model request (plan ahead, part 2, §3.1)`, async ({ page, context }) => {
    const server = await startModelServer({ '/b/v1/messages': SHIORI(), '/voice/audio/speech': wav });
    // On mobile data the phone names: no voice is kept ahead (part 5), whose making request would carry the piece's words before it is said.
    await onMobileData(page);
    try {
      await ready(page, context, server, { plan: { ...PLAN, '/plan/lunch.json': { ...LUNCH, piece: PIECE } } });
      if (!connected) await online(page, false);
      await until(page, '12:02');
      await goTo(page, context, CLIFF);
      await until(page, '12:05');
      await expect.poll(() => voiced(server), { timeout: 20_000 }).toContain(PIECE);
      await played(page); // its clip plays out before the page's clock jumps
      await until(page, '12:58');
      await goTo(page, context, CLIFF);
      await until(page, '13:00:30');
      await expect(page.locator('.notices .notice', { hasText: LINE })).toBeVisible({ timeout: 20_000 });
      await expect.poll(() => voiced(server), { timeout: 20_000 }).toContain(LINE);
      await played(page);
      await settled(page, AFTER_VOICE);
      expect(server.bodies('/b/v1/messages')).toHaveLength(0); // the piece, the arrival and the end reached no model
    } finally {
      await server.stop();
    }
  });
}

test("GPS turned off after arriving: nothing at its end (plan ahead, part 2, §2.1)", async ({ page, context }) => {
  const server = await startModelServer({ '/b/v1/messages': SHIORI(), '/voice/audio/speech': wav });
  try {
    await ready(page, context, server);
    await arrive(page, context, server);
    await until(page, '12:30');
    await page.locator('.live-chip').click();
    await expect(page.locator('.live-chip')).toHaveText(/^GPS off/);
    await until(page, '13:05');
    await settled(page);
    expect(wokeFor(server, END)).toHaveLength(0);
    await expect(page.locator('.notices .notice', { hasText: 'its planned time is over' })).toHaveCount(0);
  } finally {
    await server.stop();
  }
});

test("quiet hours over its end: annai's line at once, said, and her wake to add to it dropped, then and as they end (plan ahead, part 2, §3.4)", async ({ page, context }) => {
  const server = await startModelServer({ '/b/v1/messages': SHIORI(), '/voice/audio/speech': wav });
  try {
    await ready(page, context, server, { quiet: { from: '12:50', to: '13:30' } });
    await arrive(page, context, server);
    await until(page, '12:58');
    await goTo(page, context, CLIFF);
    await until(page, '13:00:30');
    await expect(page.locator('.notices .notice', { hasText: LINE })).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => voiced(server), { timeout: 20_000 }).toContain(LINE);
    await played(page);
    // Past the end of quiet hours: nothing wakes her for it.
    await until(page, '13:35');
    await settled(page, AFTER_VOICE);
    expect(wokeFor(server, /planned time/)).toHaveLength(0);
  } finally {
    await server.stop();
  }
});

/** A Gemini Live key for the stand-in: made up, in a Gemini key's shape as the other Live tests' are. */
const KEY = 'AIza-e2e-plan-moments-stand-in-0123456';
/** Seconds of a voice-like tone, as 24 kHz 16-bit PCM bytes. @param {number} seconds */
const tone = (seconds) => new Uint8Array(Int16Array.from({ length: Math.round(24_000 * seconds) }, (_, i) => Math.round(6000 * Math.sin((2 * Math.PI * 220 * i) / 24_000) * (0.6 + 0.4 * Math.sin((2 * Math.PI * 4 * i) / 24_000)))).buffer);
const usage = { promptTokenCount: 900, responseTokenCount: 40, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 600 }, { modality: 'AUDIO', tokenCount: 300 }], responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 40 }] };

// The session is closed by 13:00 on the page's clock (it jumps 53 minutes since the session's last turn), so a run has no open one to tell of the line (0 of 6 runs,
// both engines); one still open under load would be told it, and answers as a real one does (the stand-in's already_told, below). The telling of an open, voiced
// session is pinned in test/unit/agent-moments.test.js.
test("Koe · Realtime: annai's line at the end, said once by annai's voice and shown once, never in a \"Reminders\" line; then her wake to add to it is Kokoro's alone, and her note opens a live session, which says her idea; no session is given the wake (plan ahead, part 2, §3.2, §3.4, §4)", async ({ page, context }) => {
  const IDEA = 'With an hour to spare, the harbour lookout is a few minutes up the road.';
  const s = await startRealtimeServer({
    flavour: 'gemini', key: KEY,
    // Any text turn after the first (the told line, should a session still be open at the end: see above) gets already_told, as a real one's answer to it.
    turns: [{ said: 'Here we are: the chowder is good.', audio: tone(1), usage }, { tool: { name: 'already_told', args: {} }, usage }],
    // Kokoro's note with her idea gets its own answer, whatever turn is next (GPS coming on and the arrival may share one text turn).
    onText: { match: /harbour lookout/, turn: { said: IDEA, audio: tone(1), usage } },
  });
  // Kokoro passes her idea on to Koe for the wake to add to the line, once; she sleeps for anything else.
  let told = false;
  const kokoroReply = (/** @type {any} */ body) => {
    const tells = !told && JSON.stringify(body).includes('planned time of');
    told ||= tells;
    return sse(anthropicToolReply(tells ? [{ name: 'tell_koe', input: { text: IDEA } }, sleep] : [sleep]));
  };
  const kokoro = await startModelServer({ '/kokoro/v1/messages': kokoroReply, '/voice/audio/speech': wav });
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: CLIFF.lat, longitude: CLIFF.lng, accuracy: 10 });
    await page.clock.install({ time: new Date(iso('12:00')) });
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Kokoro stand-in', url: `${kokoro.origin}/kokoro`, key: 'sk-test-kokoro', model: 'kokoro-model' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Kokoro stand-in / kokoro-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await expect(page.getByText('1. Kokoro stand-in / kokoro-model')).toBeVisible();
    await speechOut(page, kokoro.origin);
    await pickProvider(page, 'Google Gemini');
    await page.getByLabel('API key').fill(KEY);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', /^saved/);
    const region = page.getByRole('region', { name: 'Live voice', exact: true });
    const use = region.getByLabel('Use Live voice');
    await use.check();
    await expect(savedBy(use)).toHaveText('Saved', { timeout: 30_000 });
    const address = region.getByLabel('Its own address');
    await address.fill(s.origin);
    await leaveSaved(address);
    await page.goto('/#/models');
    await page.getByLabel('Add a model to Koe · Live').selectOption({ label: 'Google Gemini / Gemini 3.8 Live' });
    await page.getByRole('button', { name: 'Add to Koe · Live' }).click();
    await expect(page.getByRole('region', { name: 'Roles' }).locator('.role').nth(1).getByText('1. Google Gemini / Gemini 3.8 Live')).toBeVisible();
    await page.goto('/#/trips');
    const trip = await happeningTrip(page, 'Test coast');
    await writeRecords(page, trip, { write: PLAN });
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/talk`);
    // The agent as window.agent from its next wake on (GPS on's, below), as ready() catches it.
    await page.evaluate(async () => {
      const { Halves } = await import(/** @type {string} */ ('/src/core/agent/halves.js'));
      const was = Halves.prototype.wake;
      Halves.prototype.wake = function (/** @type {any[]} */ ...a) {
        /** @type {any} */ (window).agent = this;
        return /** @type {Function} */ (was).apply(this, a);
      };
    });
    await page.locator('.voice-chip').click();
    await expect(page.locator('.voice-chip')).toHaveText('Voice on');
    await page.locator('.live-chip').click(); // GPS on: Koe's session opens for it
    await expect(page.locator('.live-chip')).toHaveText(/^GPS on/);
    await until(page, '12:05');
    const texts = () => s.received().filter((/** @type {any} */ m) => m.clientContent).map((/** @type {any} */ m) => String(m.clientContent.turns?.[0]?.parts?.[0]?.text));
    await expect.poll(texts, { timeout: 20_000 }).toContainEqual(expect.stringMatching(/you arrived at Cliffside Diner/));
    // The arrival's answer said, its sound played out and Kokoro free before the clock jumps, as an hour after the arrival: the page's clock jumps that hour in
    // a second, and under load a clip still playing reads as stalled sound (its voice rests), and a turn of Kokoro's on the arrival still running lets her
    // add-on go (now or never, §3.2).
    await expect(page.locator('.convo .shiori.said', { hasText: 'Here we are' })).toHaveCount(1, { timeout: 20_000 });
    await expect.poll(() => page.evaluate(() => { const a = /** @type {any} */ (window).agent; return Boolean(a) && !a.kokoro.busy && !a.voice.speaker.speaking; }), { timeout: 20_000 }).toBe(true);
    await until(page, '12:58');
    await goTo(page, context, CLIFF);
    await until(page, '13:00:30');
    await expect(page.locator('.notices .notice', { hasText: LINE })).toHaveCount(1, { timeout: 20_000 });
    await expect.poll(() => voiced(kokoro), { timeout: 20_000 }).toContain(LINE); // said by annai's voice, as a piece is, whether or not a session was open and voiced then
    await expect.poll(texts, { timeout: 20_000 }).toContainEqual(expect.stringMatching(/harbour lookout/));
    await expect(page.locator('.convo .shiori.said', { hasText: 'the harbour lookout' })).toHaveCount(1, { timeout: 20_000 });
    expect(JSON.stringify(kokoro.bodies('/kokoro/v1/messages'))).toMatch(/planned time of/); // Kokoro was woken for it
    // annai's line once, in the conversation, on its card and in its voice: her turn added to it and owed nothing, and never in a "Reminders for the user" line.
    await page.clock.fastForward(5000);
    await settled(page, AFTER_VOICE);
    await expect(page.locator('.convo li.line-reminder', { hasText: LINE })).toHaveCount(1);
    await expect(page.locator('.notices .notice', { hasText: 'its planned time is over' })).toHaveCount(1);
    expect(voiced(kokoro).split(LINE)).toHaveLength(2);
    expect(texts().filter((/** @type {string} */ t) => /Reminders for the user/.test(t))).toHaveLength(0);
    expect(texts().filter((/** @type {string} */ t) => /planned time of/.test(t))).toHaveLength(0); // the wake itself never went to a session
  } finally {
    await s.stop();
    await kokoro.stop();
  }
});

// The new words in each language annai's screens are in (localization design: what ships is l10n/<tag>.json).
for (const tag of ['ja', 'zh-Hans', 'zh-Hant']) {
  test(`plan ahead part 2's words in ${tag}: annai's own line at an item's end in the conversation, and the built-in skills' description`, async ({ page }) => {
    const words = /** @type {Record<string, string>} */ (JSON.parse(readFileSync(new URL(`../../l10n/${tag}.json`, import.meta.url), 'utf8')));
    /** A word of annai's in this language. @param {string} en @param {string} [context] */
    const w = (en, context) => {
      const got = words[key(en, context)];
      expect(got, en).toBeTruthy();
      return got;
    };
    await page.addInitScript((t) => { try { localStorage.setItem('annai.ui', t); } catch { /* storage blocked */ } }, tag);
    await page.clock.install({ time: new Date(iso('13:05')) });
    await openApp(page, '#/trips');
    const trip = await happeningTrip(page, 'Test coast');
    await writeRecords(page, trip, { write: PLAN });
    const plan = { event: 'ended', title: 'Lunch at Cliffside Diner', next: { title: 'Gull Point', at: Date.parse(iso('14:30')), tz: 'UTC' }, minutes: 24, mode: 'drive', leave: Date.parse(iso('14:06')) };
    await writeEvent(page, trip, { type: 'reminder', data: { watch: 'plan:lunch:ended', text: 'Lunch at Cliffside Diner: its planned time is over.', plan, aloud: true } });
    await page.goto(`/#/trip/${encodeURIComponent(trip)}/talk`);
    const line = page.locator('.convo li.line-reminder', { hasText: w('{0}: its planned time is over.').replace('{0}', 'Lunch at Cliffside Diner') });
    await expect(line).toHaveCount(1);
    await expect(line).toContainText(w('Leave by {0}.').replace('{0}', '14:06'));
    await page.goto('/#/plugins');
    await expect(page.getByText(w("Shiori's own skills: the driving companion, replanning, planning a trip, preparing a day ahead, and guiding the day."))).toBeVisible();
  });
}

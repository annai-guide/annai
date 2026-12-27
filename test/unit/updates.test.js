import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Updates, SOON, DAILY } from '../../src/ui/updates.js';
import { fetchPackage } from '../../src/core/packages.js';
import { SKILL, hostKit } from './package-kit.js';
import { QUIET_MS } from '../../src/core/answer.js';
import { dead, watch, turns } from './dead-kit.js';

// When annai looks for updates (the user, 2026-10-18): an iPhone Home Screen app that comes back from the
// background only resumes, so the browser never checks; annai checks when it comes back to the screen.

const ADDR = 'https://trails.example/tide-pools/SKILL.md';
const tick = () => new Promise((r) => setTimeout(r, 0));

const fakeNotices = () => {
  /** @type {any[]} */
  const cards = [];
  /** @type {string[]} */
  const toasts = [];
  return {
    cards, toasts,
    card: (/** @type {any} */ c) => { cards.push(c); return () => { c.dismissed = true; }; },
    toast: (/** @type {string} */ t) => toasts.push(t),
  };
};

/**
 * annai with a skill installed from an address, a clock and a connection of the test's own, and counts of
 * what was asked: annai's service worker, its catalog, and the skill's address.
 */
async function kit() {
  const { host } = await hostKit();
  let served = SKILL;
  const asked = { app: 0, catalog: 0, address: 0 };
  /** @typedef {(url: string, init?: RequestInit) => Promise<Response>} Answer */
  /** @type {Answer} */
  let catalog = async () => new Response(JSON.stringify({ plugins: [] }));
  /** @type {Answer} */
  let address = async () => new Response(served);
  await host.install(await fetchPackage(ADDR, { fetch: (url, init) => address(url, init) }), { source: 'url', url: ADDR });
  const c = {
    host, asked, t: 1_000_000, on: true,
    serve: (/** @type {string} */ s) => { served = s; },
    /** @param {{ catalog?: Answer, address?: Answer }} o */
    answer: (o) => { catalog = o.catalog ?? catalog; address = o.address ?? address; },
    /** @type {() => Promise<void>} */
    appCheck: async () => {},
    notices: fakeNotices(),
  };
  const updates = new Updates({
    host,
    env: {
      fetch: async (url, init) => { if (String(url).endsWith('/catalog/plugins.json')) asked.catalog++; return catalog(url, init); },
      addressFetch: async (url, init) => { if (url === ADDR) asked.address++; return address(url, init); },
    },
    now: () => c.t,
    online: () => c.on,
  });
  updates.app = { check: () => { asked.app++; return c.appCheck(); }, state: () => 'none' };
  updates.notices = c.notices;
  return Object.assign(c, { updates, counts: () => ({ ...asked }) });
}

test('coming back checks annai and its official plugins at most every 15 minutes, and plugins from an address at most once a day', async () => {
  const k = await kit();
  assert.equal(await k.updates.auto(), null, 'nothing before the check at start');
  assert.deepEqual(k.counts(), { app: 0, catalog: 0, address: 0 });
  await k.updates.start();
  // At start the browser checks annai itself, as it opens the page; annai checks its plugins, both kinds.
  assert.deepEqual(k.counts(), { app: 0, catalog: 1, address: 1 });
  k.t += SOON - 1;
  assert.equal(await k.updates.auto(), null);
  assert.deepEqual(k.counts(), { app: 0, catalog: 1, address: 1 });
  k.t += 1;
  await k.updates.auto();
  assert.deepEqual(k.counts(), { app: 1, catalog: 2, address: 1 }, '15 minutes on: annai and the catalog, not the address');
  k.t += SOON / 2;
  assert.equal(await k.updates.auto(), null);
  k.t = 1_000_000 + DAILY;
  await k.updates.auto();
  assert.deepEqual(k.counts(), { app: 2, catalog: 3, address: 2 }, 'a day on: the address too');
  assert.equal(k.updates.checkedAt, k.t);
});

test('nothing is checked while annai is offline, automatically or on Check now; online again, coming back checks', async () => {
  const k = await kit();
  k.on = false;
  await k.updates.start();
  k.t += DAILY;
  await k.updates.auto();
  assert.deepEqual(k.counts(), { app: 0, catalog: 0, address: 0 });
  const r = await k.updates.checkNow();
  assert.equal(r?.offline, true);
  assert.deepEqual(k.counts(), { app: 0, catalog: 0, address: 0 });
  assert.equal(k.updates.checkedAt, null);
  k.on = true;
  k.t += 1000;
  await k.updates.auto();
  assert.deepEqual(k.counts(), { app: 1, catalog: 1, address: 1 }, 'an offline moment is no check');
});

test('Check now checks annai and every plugin, address ones too, every time; coming back right after asks nothing again', async () => {
  const k = await kit();
  await k.updates.start();
  await k.updates.checkNow();
  k.t += 1000;
  await k.updates.checkNow();
  assert.deepEqual(k.counts(), { app: 2, catalog: 3, address: 3 });
  k.t += SOON - 1000;
  assert.equal(await k.updates.auto(), null);
  assert.deepEqual(k.counts(), { app: 2, catalog: 3, address: 3 });
});

test('a plugin from an address is checked at most once a day automatically, but always on Check now', async () => {
  const k = await kit();
  await k.updates.start();
  for (let i = 0; i < 4; i++) {
    k.t += SOON;
    await k.updates.auto();
  }
  assert.equal(k.counts().address, 1, 'an hour of coming back asked its site once, at start');
  await k.updates.checkNow();
  assert.equal(k.counts().address, 2);
  k.t += DAILY - 1;
  await k.updates.auto();
  assert.equal(k.counts().address, 2, 'Check now counts as its check of the day');
});

test('updates found when annai comes back are offered on one card, once each; Check now shows them without a card', async () => {
  const k = await kit();
  /** @type {boolean[]} */
  const changed = [];
  k.updates.changed = (waits) => { changed.push(waits); };
  await k.updates.start();
  assert.deepEqual(changed, [false, false], 'a check starts and ends; nothing waits, so Settings stays as drawn');
  assert.equal(k.notices.cards.length, 0);
  k.serve(SKILL.replace('version: "1.2"', 'version: "1.3"'));
  k.t += DAILY;
  const r = await k.updates.auto();
  assert.deepEqual(r?.found.map((u) => [u.id, u.available]), [['tide-pools', '1.3.0']]);
  assert.deepEqual(changed.slice(2), [false, true], 'found: Settings and Plugins are drawn again');
  assert.equal(k.notices.cards.length, 1);
  assert.equal(k.notices.cards[0].title, 'Plugin updates are ready');
  assert.match(k.notices.cards[0].body, /tide-pools \(trails\.example\/tide-pools\/SKILL\.md\) 1\.2\.0 → 1\.3\.0/);
  k.t += DAILY;
  await k.updates.auto();
  assert.equal(k.notices.cards.length, 1, 'the same update is not offered again at every return');
  k.serve(SKILL.replace('version: "1.2"', 'version: "1.4"'));
  k.t += DAILY;
  await k.updates.auto();
  assert.equal(k.notices.cards.length, 2);
  assert.equal(k.notices.cards[0].dismissed, true, 'one card: the older one goes');
  assert.match(k.notices.cards[1].body, /1\.2\.0 → 1\.4\.0/);
  k.serve(SKILL.replace('version: "1.2"', 'version: "1.5"'));
  const now = await k.updates.checkNow();
  assert.deepEqual(now?.found.map((u) => u.available), ['1.5.0']);
  assert.equal(k.notices.cards.length, 2, 'Check now is on Settings → Updates, which lists them');
  assert.deepEqual((await k.updates.plugins()).map((u) => u.available), ['1.5.0']);
  changed.length = 0;
  k.notices.cards[1].actions[0].run(); // Update, on the card
  for (let i = 0; i < 100 && !changed.length; i++) await tick();
  assert.deepEqual(changed, [true], 'what waits changed: the screens showing it are drawn again');
  assert.deepEqual(await k.updates.plugins(), []);
});

test("Check now says what it couldn't check, in plain words", async () => {
  const k = await kit();
  await k.updates.start();
  k.appCheck = async () => { throw new TypeError('Failed to update a ServiceWorker: An unknown error occurred when fetching the script.'); };
  k.answer({ catalog: async () => new Response('', { status: 503 }), address: async () => { throw new TypeError('Failed to fetch'); } });
  const r = await k.updates.checkNow();
  assert.deepEqual(r?.failed, [
    "annai couldn't check for a new version of itself. Check the connection and try again.",
    "annai's list of plugins couldn't be loaded (HTTP 503). Try again later.",
    "tide-pools couldn't be checked: annai couldn't reach trails.example. Check the address, and that the site lets web apps read it.",
  ]);
  assert.equal(k.updates.last?.failed.length, 3);
  k.appCheck = async () => {};
  k.answer({ catalog: async () => new Response(JSON.stringify({ plugins: [] })), address: async () => new Response(SKILL) });
  assert.deepEqual((await k.updates.checkNow())?.failed, []);
});

test('Check now before annai\'s offline service has started says so', async () => {
  const k = await kit();
  k.updates.app = null;
  await k.updates.start();
  const r = await k.updates.checkNow();
  assert.deepEqual(r?.failed, ["annai's offline service hasn't started yet, so annai itself wasn't checked. Try again in a moment."]);
});

test('Check now waits for the sound unlock a tap starts (the Erase hang), and two taps make one check at a time', async () => {
  const k = await kit();
  /** @type {() => void} */
  let unlocked = () => {};
  k.updates.voice = { settled: () => new Promise((r) => { unlocked = () => r(undefined); }) };
  await k.updates.start();
  const first = k.updates.checkNow();
  await tick();
  assert.equal(k.counts().app, 0, 'not while the unlock starts its clip');
  unlocked();
  await first;
  assert.equal(k.counts().app, 1);
  k.updates.voice = null;
  /** @type {() => void} */
  let go = () => {};
  k.appCheck = () => new Promise((r) => { go = () => r(undefined); });
  const a = k.updates.checkNow();
  await tick();
  assert.equal(k.updates.checking, true);
  const b = k.updates.checkNow();
  go();
  await a;
  await tick();
  go();
  await b;
  assert.equal(k.counts().app, 3, 'the second waits for the first, then checks');
  assert.equal(k.updates.checking, false);
});

test('Restart now waits while Shiori works, then for the sound unlock, then uses the waiting version; with none waiting it reloads', async () => {
  const { host } = await hostKit();
  /** @type {string[]} */
  const did = [];
  /** @type {() => void} */
  let free = () => {};
  const agent = { busy: true, idle: () => new Promise((r) => { free = () => { agent.busy = false; r(undefined); }; }) };
  /** @type {() => void} */
  let unlocked = () => {};
  /** @type {(number | undefined)[]} */
  const waited = [];
  const voice = { settled: (/** @type {number | undefined} */ limitMs) => { waited.push(limitMs); return new Promise((r) => { unlocked = () => r(undefined); }); } };
  const notices = fakeNotices();
  const u = new Updates({ host, reload: () => did.push('reload') });
  Object.assign(u, { agent, voice, notices });
  /** @type {boolean[]} */
  const changed = [];
  u.changed = (waits) => { changed.push(waits); };
  u.ready(() => did.push('swap'));
  assert.equal(u.waiting, true);
  assert.deepEqual(changed, [true], 'Settings lists Updates first now');
  const done = u.restart();
  await tick();
  assert.deepEqual(did, []);
  assert.equal(notices.cards[0].title, 'annai restarts once Shiori has finished');
  assert.match(notices.cards[0].body, /annai never restarts during her turn/);
  u.restart(); // a second tap waits with the first
  free();
  await tick();
  assert.deepEqual(did, [], 'then the sound unlock');
  unlocked();
  await done;
  await tick();
  assert.deepEqual(did, ['swap']);
  // The tap's worklet module load settles within MODULE_LOAD_MS, and Chromium can lose skip-waiting to its fetch in flight: the wait outlasts it.
  const { MODULE_LOAD_MS } = await import('../../src/plugins/voice-browser/index.js');
  assert.equal(waited.length, 1);
  assert.ok(/** @type {number} */ (waited[0]) > MODULE_LOAD_MS, `waits ${waited[0]} ms for a load of up to ${MODULE_LOAD_MS} ms`);

  const plain = new Updates({ host, reload: () => did.push('reload') });
  assert.equal(await plain.restart(), true, 'it says it restarted');
  assert.deepEqual(did, ['swap', 'reload']);
});

test("Settings → Updates says plainly what the last check said: checking, offline, what failed, or up to date", async () => {
  const { statusWords } = await import('../../src/ui/screens/updates.js');
  const now = 5_000_000;
  const at = now - 3 * 60_000;
  assert.deepEqual(statusWords({ checking: true, last: null, checkedAt: null }, false, now), { said: 'Checking annai and its plugins…', failed: [] });
  assert.deepEqual(statusWords({ checking: false, last: null, checkedAt: null }, false, now), { said: "annai hasn't checked since it started.", failed: [] });
  assert.deepEqual(statusWords({ checking: false, last: { failed: [], found: [] }, checkedAt: at }, false, now), { said: 'Last checked 3 minutes ago. Everything is up to date.', failed: [] });
  assert.deepEqual(statusWords({ checking: false, last: { failed: [], found: [] }, checkedAt: at }, true, now), { said: 'Last checked 3 minutes ago.', failed: [] }, 'something waits: not "up to date"');
  assert.deepEqual(statusWords({ checking: false, last: { offline: true, failed: [], found: [] }, checkedAt: at }, false, now),
    { said: "annai is offline, so it couldn't check. It checks again when you come back to it with a connection. Last checked 3 minutes ago.", failed: [] });
  assert.deepEqual(statusWords({ checking: false, last: { offline: true, failed: [], found: [] }, checkedAt: null }, false, now).said,
    "annai is offline, so it couldn't check. It checks again when you come back to it with a connection.");
  assert.deepEqual(statusWords({ checking: false, last: { failed: ['tide-pools couldn\'t be checked: …'], found: [] }, checkedAt: at }, false, now),
    { said: 'Last checked 3 minutes ago. Not everything could be checked:', failed: ['tide-pools couldn\'t be checked: …'] });
});

test('a Restart now whose new version never takes over leaves later taps working', async () => {
  const { host } = await hostKit();
  let swaps = 0;
  const u = new Updates({ host, reload: () => {} });
  u.ready(() => { swaps++; });
  await u.restart();
  await u.restart();
  assert.equal(swaps, 2, 'the second tap asks again');
});

test("Don't restart, on the card a restart waiting for Shiori shows, calls it off; a later tap restarts", async () => {
  const { host } = await hostKit();
  /** @type {string[]} */
  const did = [];
  /** @type {() => void} */
  let free = () => {};
  const agent = { busy: true, idle: () => new Promise((r) => { free = () => { agent.busy = false; r(undefined); }; }) };
  const notices = fakeNotices();
  const u = new Updates({ host, reload: () => did.push('reload') });
  Object.assign(u, { agent, notices });
  /** @type {boolean[]} */
  const changed = [];
  u.changed = (waits) => { changed.push(waits); };
  u.ready(() => did.push('swap'));
  changed.length = 0;
  const first = u.restart();
  await tick();
  const [card] = notices.cards;
  assert.deepEqual(card.actions.map((/** @type {any} */ a) => a.label), ["Don't restart"]);
  card.actions[0].run();
  assert.deepEqual(changed, [false], 'Settings → Updates is drawn again: no "Restarting…"');
  free();
  assert.equal(await first, false, 'called off: it says it did not restart');
  await tick();
  assert.deepEqual(did, [], 'called off: nothing restarts when she finishes');
  assert.equal(await u.restart(), true);
  assert.deepEqual(did, ['swap']);
  assert.equal(notices.cards.length, 1, 'she was free: no card');
});

test("Don't restart ends the wait at the tap, however long her turn goes on: whoever asked (Settings → Languages says \"Restarting…\" meanwhile) hears it at once, and a restart asked again meanwhile waits on its own card (sound-start 6.4)", async () => {
  const notices = fakeNotices();
  /** @type {string[]} */
  const did = [];
  /** @type {() => void} */
  let free = () => {};
  const agent = { busy: true, idle: () => new Promise((r) => { const was = free; free = () => { was(); agent.busy = false; r(undefined); }; }) };
  const u = new Updates({ host: {}, reload: () => did.push('reload') });
  Object.assign(u, { agent, notices, voice: { settled: async () => {} } });
  const first = u.restart();
  await tick();
  notices.cards[0].actions[0].run();
  assert.equal(await Promise.race([first, new Promise((r) => { setTimeout(r, 200, 'still waiting'); })]), false);
  const second = u.restart();
  await tick();
  assert.equal(notices.cards.length, 2);
  free();
  assert.equal(await second, true);
  assert.deepEqual(did, ['reload']);
});

test("a new version that didn't finish downloading is said, and Settings → Updates is drawn again", async () => {
  const k = await kit();
  await k.updates.start();
  /** @type {boolean[]} */
  const changed = [];
  k.updates.changed = (waits) => { changed.push(waits); };
  k.updates.downloadFailed();
  assert.deepEqual(k.updates.last?.failed, ["The download of the new version didn't finish. annai tries again the next time it checks."]);
  assert.deepEqual(changed, [false]);
});

test("a new version whose install fails before the check that found it has ended is still said: never \"Everything is up to date\"", async () => {
  // Right after a release: the install fails after one small request, while the plugins are still being asked for.
  const DIDNT = "The download of the new version didn't finish. annai tries again the next time it checks.";
  const k = await kit();
  k.updates.downloadFailed(); // the browser's own check, as it opened the page
  await k.updates.start();
  assert.deepEqual(k.updates.last?.failed, [DIDNT], "the check at start, which leaves annai itself to the browser, keeps it");
  k.appCheck = async () => { setTimeout(() => k.updates.downloadFailed()); };
  k.answer({ catalog: async () => { await tick(); await tick(); return new Response(JSON.stringify({ plugins: [] })); } });
  assert.deepEqual((await k.updates.checkNow()).failed, [DIDNT]);
  assert.deepEqual(k.updates.last?.failed, [DIDNT]);
  k.appCheck = async () => {};
  assert.deepEqual((await k.updates.checkNow()).failed, [], 'the next check, whose install is whole, says it no more');
  k.updates.downloadFailed();
  k.t += SOON;
  assert.deepEqual((await k.updates.auto())?.failed, [], 'coming back checks annai too, and says it no more');
});

test("a download that didn't finish is said no more once the version is ready, whoever brought it, and another failure is still said", async () => {
  const DIDNT = "The download of the new version didn't finish. annai tries again the next time it checks.";
  const k = await kit();
  // A plugin's failure from a check, which the download's words go beside.
  k.answer({ catalog: async () => new Response('', { status: 500 }) });
  const [plugins, ...more] = (await k.updates.start(), k.updates.last?.failed ?? []);
  assert.ok(plugins && !more.length, 'the catalog failed, one line');
  k.updates.downloadFailed();
  assert.deepEqual(k.updates.last?.failed, [plugins, DIDNT]);
  k.updates.downloadFailed();
  assert.deepEqual(k.updates.last?.failed, [plugins, DIDNT], 'said once, however often it fails');
  // The browser's own check, or another tab's, brought the version: no check of annai's from this page.
  k.updates.ready(() => {});
  assert.deepEqual(k.updates.last?.failed, [plugins]);
  // A newer version's download fails while this one waits: not said beside "It is ready".
  k.updates.downloadFailed();
  assert.deepEqual(k.updates.last?.failed, [plugins]);
  // Nor does a check that leaves annai to the browser bring the words back.
  k.answer({ catalog: async () => new Response(JSON.stringify({ plugins: [] })) });
  assert.deepEqual((await k.updates.start()).failed, []);
});

test("a check (Check now) with a plugin whose address's site goes dead ends after QUIET_MS, saying which plugin and why, and the addresses after it are checked, asked at the same time (addr-limit-next: it ran to the check's 45 s and asked nothing after it)", async (t) => {
  const GONE = 'https://gone.example/tide-pools/SKILL.md';
  const LIVE = 'https://trails.example/rock-pools/SKILL.md';
  const rock = SKILL.replace('name: tide-pools', 'name: rock-pools');
  /** @type {Record<string, string>} */
  const served = { [GONE]: SKILL, [LIVE]: rock };
  let gone = false;
  /** @type {string[]} */
  const asked = [];
  const get = (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
    asked.push(url);
    if (gone && url === GONE) return dead(init, 'never');
    return Promise.resolve(url in served ? new Response(served[url]) : new Response('', { status: 404 }));
  };
  const { host } = await hostKit();
  await host.install(await fetchPackage(GONE, { fetch: get }), { source: 'url', url: GONE });
  await host.install(await fetchPackage(LIVE, { fetch: get }), { source: 'url', url: LIVE });
  served[LIVE] = rock.replace('version: "1.2"', 'version: "1.3"');
  gone = true;
  asked.length = 0;
  const updates = new Updates({ host, env: { fetch: async () => new Response(JSON.stringify({ plugins: [] })), addressFetch: get }, online: () => true });
  updates.app = { check: async () => {}, state: () => 'none' };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = watch(updates.checkNow());
  await turns(() => asked.includes(GONE));
  t.mock.timers.tick(QUIET_MS - 1);
  await turns(() => w.state !== 'pending', 50);
  assert.equal(w.state, 'pending', 'still waiting just short of the limit');
  assert.ok(asked.includes(LIVE), 'the address after it is asked at once: addresses are asked side by side');
  t.mock.timers.tick(1);
  await turns(() => w.state !== 'pending');
  assert.equal(w.state, 'done', String(w.error?.message ?? 'still waiting'));
  assert.deepEqual(w.value?.failed, ["tide-pools couldn't be checked: gone.example stopped answering. Check the connection and try again."]);
  assert.deepEqual(w.value?.found.map((u) => [u.id, u.installed, u.available]), [['rock-pools', '1.2.0', '1.3.0']], 'the address after it was checked');
  assert.equal(updates.checking, false);
});

test("a check (Check now) with three plugins whose addresses' sites are dead, listed before a live one, ends after QUIET_MS, not after three: it lists the three in their order and finds the live one's update (addr-limit-next: the dead ones were asked one after another, the third took the check to its 45 s and the live one's update was not found)", async (t) => {
  const NAMES = ['tide-pools', 'rock-pools', 'kelp-beds', 'sea-caves'];
  const at = (/** @type {string} */ name) => `https://${name}.example/${name}/SKILL.md`;
  const skill = (/** @type {string} */ name, version = '1.2') => SKILL.replace('name: tide-pools', `name: ${name}`).replace('version: "1.2"', `version: "${version}"`);
  /** @type {Record<string, string>} */
  const served = Object.fromEntries(NAMES.map((n) => [at(n), skill(n)]));
  let gone = false;
  /** @type {string[]} */
  const asked = [];
  const get = (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
    asked.push(url);
    if (gone && NAMES.slice(0, 3).some((n) => url === at(n))) return dead(init, 'never');
    return Promise.resolve(url in served ? new Response(served[url]) : new Response('', { status: 404 }));
  };
  const { host } = await hostKit();
  for (const n of NAMES) await host.install(await fetchPackage(at(n), { fetch: get }), { source: 'url', url: at(n) });
  served[at('sea-caves')] = skill('sea-caves', '1.3');
  gone = true;
  asked.length = 0;
  const updates = new Updates({ host, env: { fetch: async () => new Response(JSON.stringify({ plugins: [] })), addressFetch: get }, online: () => true });
  updates.app = { check: async () => {}, state: () => 'none' };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = watch(updates.checkNow());
  await turns(() => NAMES.every((n) => asked.includes(at(n))));
  assert.deepEqual(NAMES.filter((n) => !asked.includes(at(n))), [], 'every address is asked at once');
  t.mock.timers.tick(QUIET_MS - 1);
  await turns(() => w.state !== 'pending', 50);
  assert.equal(w.state, 'pending', 'still waiting just short of the limit');
  t.mock.timers.tick(1);
  await turns(() => w.state !== 'pending');
  assert.equal(w.state, 'done', String(w.error?.message ?? 'still waiting'));
  const why = 'stopped answering. Check the connection and try again.';
  assert.deepEqual(w.value?.failed, NAMES.slice(0, 3).map((n) => `${n} couldn't be checked: ${n}.example ${why}`), 'the three, in the order they are listed');
  assert.deepEqual(w.value?.found.map((u) => [u.id, u.installed, u.available]), [['sea-caves', '1.2.0', '1.3.0']], "the live one's update is found");
  assert.equal(updates.checking, false);
});

test("a check (Check now) whose check of annai itself never settles ends that part after QUIET_MS, in its own words, and asks the catalog and the addresses at once: a live address's update is found (addr-limit-next: they waited behind it, and the check ended at its 45 s with none of it)", async (t) => {
  const k = await kit();
  k.serve(SKILL.replace('version: "1.2"', 'version: "1.3"'));
  k.appCheck = () => new Promise(() => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = watch(k.updates.checkNow());
  await turns(() => k.counts().catalog > 0 && k.counts().address > 0, 1000);
  assert.deepEqual(k.counts(), { app: 1, catalog: 1, address: 1 }, 'the catalog and the address are asked while annai itself is being checked');
  t.mock.timers.tick(QUIET_MS - 1);
  await turns(() => w.state !== 'pending', 50);
  assert.equal(w.state, 'pending', 'annai itself is waited for, to its limit');
  t.mock.timers.tick(1);
  await turns(() => w.state !== 'pending');
  assert.equal(w.state, 'done', String(w.error?.message ?? 'still waiting'));
  assert.deepEqual(w.value?.failed, ["annai couldn't check for a new version of itself. Check the connection and try again."]);
  assert.deepEqual(w.value?.found.map((u) => [u.id, u.installed, u.available]), [['tide-pools', '1.2.0', '1.3.0']]);
  assert.equal(k.updates.checking, false);
});

test("a check is the day's address check: coming back asks the addresses again only a day on, as before", async () => {
  const k = await kit();
  await k.updates.start();
  assert.equal(k.counts().address, 1);
  k.t += DAILY - 1;
  await k.updates.auto();
  assert.equal(k.counts().address, 1, 'a day is not up');
  k.t += 1;
  await k.updates.auto();
  assert.equal(k.counts().address, 2);
});

test("a check leaves no timer behind once it has ended: annai's own check's 20 s and each request's silence clock are cleared with it (a guard: it passes on main too)", async () => {
  const k = await kit();
  k.serve(SKILL.replace('version: "1.2"', 'version: "1.3"'));
  /** Timers set and neither fired nor cleared, with their delays. @type {Map<any, number>} */
  const pending = new Map();
  const { setTimeout: set, clearTimeout: clear } = globalThis;
  globalThis.setTimeout = /** @type {any} */ ((/** @type {(...a: any[]) => void} */ fn, /** @type {number} */ ms, /** @type {any[]} */ ...a) => {
    const id = set(() => { pending.delete(id); fn(...a); }, ms);
    pending.set(id, ms);
    return id;
  });
  globalThis.clearTimeout = /** @type {any} */ ((/** @type {any} */ id) => { pending.delete(id); clear(id); });
  try {
    await k.updates.start();
    const r = await k.updates.checkNow();
    assert.deepEqual(r?.found.map((u) => u.available), ['1.3.0']);
    assert.deepEqual(k.counts(), { app: 1, catalog: 2, address: 2 });
  } finally {
    globalThis.setTimeout = set;
    globalThis.clearTimeout = clear;
  }
  assert.deepEqual([...pending.values()], [], 'no timer is left');
});

test("a check whose address answers each of its four requests (its SKILL.md and three files it links) 15 s late ends when the address is done, at 60 s, with its update and nothing failed (update-check-next: the check's 45 s ended it with \"The check took too long\" and nothing found)", async (t) => {
  const k = await kit();
  const links = 'See [safety](references/safety.md), [tides](references/tides.md) and [maps](references/maps.md).';
  const NEW = SKILL.replace('See [safety](references/safety.md).', links).replace('version: "1.2"', 'version: "1.3"');
  /** @type {string[]} */
  const asked = [];
  k.answer({ address: (url) => { asked.push(url); return new Promise((r) => { setTimeout(() => r(new Response(url === ADDR ? NEW : `# ${url}\n`)), 15_000); }); } });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = watch(k.updates.checkNow());
  for (let i = 1; i <= 4; i++) {
    await turns(() => asked.length === i);
    assert.equal(asked.length, i, `request ${i} is asked once the one before has answered`);
    if (i === 4) {
      await turns(() => w.state !== 'pending', 50);
      assert.equal(w.state, 'pending', 'at 45 s, the fourth request asked, still checking');
    }
    t.mock.timers.tick(15_000);
  }
  await turns(() => w.state !== 'pending');
  assert.equal(w.state, 'done', String(w.error?.message ?? 'still waiting'));
  assert.deepEqual(w.value?.failed, []);
  assert.deepEqual(w.value?.found.map((u) => [u.id, u.installed, u.available]), [['tide-pools', '1.2.0', '1.3.0']]);
  assert.equal(k.updates.checking, false);
});

test("coming back while a check is still getting its answers starts no second check and asks no site again: an address whose two files each take 70 s, a part every 5 s, is asked once each, its update is found at 140 s and offered on a card, and coming back after asks the address again only a day on (update-check-next: the check gave up at 45 s, and each return after it asked the address again, its downloads left running)", async (t) => {
  const k = await kit();
  const NEW = SKILL.replace('version: "1.2"', 'version: "1.3"');
  /** In 14 parts, one every 5 s: 70 s. @param {string} text */
  const slowly = (text) => {
    const bytes = new TextEncoder().encode(text);
    let i = 0;
    return new Response(new ReadableStream({
      pull: (c) => new Promise((r) => {
        pulls++;
        setTimeout(() => {
          c.enqueue(bytes.slice(Math.floor((i * bytes.length) / 14), Math.floor(((i + 1) * bytes.length) / 14)));
          if (++i === 14) c.close();
          r(undefined);
        }, 5_000);
      }),
    }));
  };
  /** How many times a stream was asked for its next part: each part that comes is followed by the next ask, or by the check's end. */
  let pulls = 0;
  /** @type {string[]} */
  const asked = [];
  k.answer({ address: async (url) => { asked.push(url); return slowly(url === ADDR ? NEW : '# Safety\n'); } });
  const t0 = k.t;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = watch(k.updates.start());
  await turns(() => asked.length === 1 && pulls === 1);
  /** @type {ReturnType<typeof watch<any>>[]} */
  const returns = [];
  /** @type {number | null} */
  let endedAt = null;
  for (let s = 5; s <= 180; s += 5) {
    const before = pulls;
    t.mock.timers.tick(5_000);
    k.t += 5_000;
    // The step's effect, however long the host takes: the next ask for a part, or the end of the check (a fixed wait failed on a loaded host).
    await turns(() => pulls !== before || w.state !== 'pending');
    if (w.state !== 'pending') endedAt ??= s;
    if (s % 10 === 0) returns.push(watch(k.updates.auto()));
  }
  await turns(() => returns.every((r) => r.state !== 'pending'));
  assert.equal(w.state, 'done', String(w.error?.message ?? 'still waiting'));
  assert.equal(endedAt, 140, 'the check ends once both files have come');
  assert.deepEqual(w.value?.failed, []);
  assert.deepEqual(w.value?.found.map((u) => [u.id, u.installed, u.available]), [['tide-pools', '1.2.0', '1.3.0']]);
  assert.deepEqual(asked, [ADDR, 'https://trails.example/tide-pools/references/safety.md'], 'each file asked once, one at a time');
  assert.deepEqual(returns.map((r) => r.value), returns.map(() => null), 'no return started a check');
  assert.deepEqual(k.counts(), { app: 0, catalog: 1, address: 1 });
  assert.deepEqual(k.notices.cards.map((/** @type {any} */ c) => c.title), ['Plugin updates are ready']);
  k.answer({ address: async () => new Response(NEW) });
  k.t = t0 + DAILY - 1;
  await k.updates.auto();
  assert.equal(k.counts().address, 1, 'a day is not up');
  k.t = t0 + DAILY + 140_000;
  await k.updates.auto();
  assert.equal(k.counts().address, 2, 'a day on, the address is asked again');
});

test("a plugin updated while a check is still running is not offered again when that check ends: Settings → Updates and Settings → Plugins list nothing, and the next check looks again (update-check-next: the check wrote what it had read before the install, so an address's package of the same version with new files showed \"(changed)\" again until the next check, for as long as the check took)", async () => {
  const { updateFor } = await import('../../src/ui/screens/plugins.js');
  const k = await kit();
  const CHANGED = SKILL.replace('# Tide pools', '# Tide pools, revised');
  k.serve(CHANGED);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  k.answer({ address: async () => { await held; return new Response(CHANGED); } });
  const w = watch(k.updates.checkNow());
  await turns(() => k.counts().address > 0);
  assert.equal(w.state, 'pending', 'the address has been asked and has not answered: the check is running');
  // Update, tapped meanwhile, installs what the address holds (a card's or Plugins' Update is updateFromAddress).
  await k.host.install(await fetchPackage(ADDR, { fetch: async () => new Response(CHANGED) }), { source: 'url', url: ADDR });
  release();
  await turns(() => w.state !== 'pending');
  assert.equal(w.state, 'done', String(w.error?.message ?? 'still waiting'));
  assert.deepEqual(w.value?.found, [], 'the check lists nothing for what was installed while it ran');
  assert.deepEqual(await k.updates.plugins(), [], 'Settings → Updates lists nothing');
  assert.equal(await updateFor({ plugins: k.host }, 'tide-pools'), undefined, 'Settings → Plugins and its page show no update');
  assert.equal(k.notices.cards.length, 0, 'and no card');
  // The next check looks again: a newer version is found.
  k.answer({ address: async () => new Response(SKILL.replace('version: "1.2"', 'version: "1.3"')) });
  const next = await k.updates.checkNow();
  assert.deepEqual(next?.found.map((u) => [u.id, u.installed, u.available]), [['tide-pools', '1.2.0', '1.3.0']]);
});

test("one check at a time: coming back 15 minutes into a check that is still running gives no check and asks nothing, and Check now tapped during a running check asks only after it has ended (update-check-next: a check no longer ends at 45 s, so a second one could start beside it)", async () => {
  const k = await kit();
  await k.updates.start();
  /** @type {() => void} */
  let go = () => {};
  k.appCheck = () => new Promise((r) => { go = () => r(undefined); });
  const first = watch(k.updates.checkNow());
  await turns(() => k.counts().app === 1);
  assert.equal(k.updates.checking, true);
  const asked = k.counts();
  // 15 minutes on, coming back is due, but a check is running: nothing starts.
  k.t += SOON + 1000;
  assert.equal(await k.updates.auto(), null, 'no second check');
  assert.deepEqual(k.counts(), asked, 'and nothing asked');
  // Check now waits for it: nothing is asked while it runs (the second would ask in the same turn, which a fixed wait of a few turns catches).
  const second = watch(k.updates.checkNow());
  await turns(() => false, 20);
  assert.deepEqual(k.counts(), asked, 'Check now asks nothing while the check runs');
  assert.equal(second.state, 'pending');
  go();
  await turns(() => first.state !== 'pending');
  assert.equal(first.state, 'done', String(first.error?.message ?? 'still waiting'));
  await turns(() => k.counts().app === 2);
  assert.equal(k.counts().app, 2, 'it asks once the first has ended');
  assert.equal(second.state, 'pending', 'and is checking');
  go();
  await turns(() => second.state !== 'pending');
  assert.equal(second.state, 'done', String(second.error?.message ?? 'still waiting'));
  assert.equal(k.updates.checking, false);
});

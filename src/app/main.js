import { VERSION } from './version.js';
import { createIdbStore } from '../core/store-idb.js';
import { Workspace } from '../core/workspace.js';
import { makeSchemaFor } from '../core/schema.js';
import { kindOf, ensureBaseScopes, syncTripTitles, backfillTrips, removeLeftovers, SYS } from '../core/scopes.js';
import { Registry } from '../core/registry.js';
import { PluginHost } from '../core/plugins.js';
import { watchAppends, deliverHooks } from '../core/hooks.js';
import { logEvent } from '../core/events.js';
import { acquireInstanceLock } from '../core/lock.js';
import { startShell, showBlocking } from '../ui/shell.js';
import { h, t, messageOf } from '../ui/dom.js';
import { list, talkHref } from '../ui/format.js';
import { isStandalone, requestPersist, watchForUpdates, restartInto, platform, deviceName, connectionOf } from '../ui/platform.js';
import { explainStorageFull, explainNotice, storageFullSteps } from '../ui/storage-full.js';
import { StorageFullError, thrownWords } from '../core/errors.js';
import { sentences } from '../core/intl.js';
import { createLlm } from '../core/llm/service.js';
import { moveOver } from '../core/llm/move-over.js';
import { splitOldKoe, keepConnections } from '../core/llm/config.js';
import { finishReturn } from '../ui/provider-setup.js';
import { secretFreeLog, withoutSecretsIn, tracedFetch, shownWithoutSecrets } from '../core/agent/net.js';
import { disabledCard, reloadCard, startCards, NEEDS_RELOAD, pluginsHeld } from '../ui/plugin-cards.js';
import { Updates, DAILY } from '../ui/updates.js';
import { Halves } from '../core/agent/halves.js';
import { Chats } from '../core/chats.js';
import { deviceZone } from '../core/time.js';
import { codec } from '../ui/photo-codec.js';
import { selfTools } from '../core/agent/self-tools.js';
import { syncNames } from '../core/names.js';
import { moveWaitingToChat } from '../core/waiting.js';
import { tripTools } from '../core/agent/trip-tools.js';
import { loadLinks } from '../core/links.js';
import { PRESETS, syncPersonalities, keepMine } from '../core/agent/personalities.js';
import { readAppSettings, updateAppSettings } from '../core/settings.js';
import { screensAtStart, nextScreens } from '../ui/languages.js';
import { setDistances } from '../core/intl.js';
import { Voice } from '../core/voice/voice.js';
import { mediaKeys } from '../ui/media-keys.js';
import { armUnlock } from '../ui/unlock.js';
import { Live } from '../core/live/live.js';
import { watchTools } from '../core/live/watch-tools.js';
import { SimRun, recoverSimulation } from '../core/live/sim-run.js';
import { tellGps } from '../ui/live-help.js';
import { keepAwake } from '../ui/wake-lock.js';
import { PackKeeper } from '../core/pack/keeper.js';
import { VoiceAhead } from '../core/voice/ahead.js';
import { createBackups } from '../core/backup.js';
import { ensureProvided } from '../core/llm/official.js';
import { startBackups } from '../ui/auto-backup.js';
import { PushMirror } from '../core/push/mirror.js';
import { browserSource, takeNews, onPushMessage, onReminderOpened, closeNotifications, closeGiven } from '../ui/push.js';
import { shouldWelcome } from '../ui/welcome.js';
import { screenToResume } from '../ui/resume.js';
import { controllerReady as taken, pluginsMayLoad } from './claim.js';

const root = /** @type {HTMLElement} */ (document.getElementById('app'));
/** Live mode's one record: on this device only, and read synchronously as annai starts. Erase takes it with the other annai.* keys. */
const driveKeep = {
  get() {
    try { return JSON.parse(localStorage.getItem('annai.drive') ?? 'null'); } catch { return null; }
  },
  set(/** @type {unknown} */ r) {
    try { localStorage.setItem('annai.drive', JSON.stringify(r)); } catch { /* storage blocked or full */ }
  },
};
/** This page's voice, once it has one: a reload waits for a tap's sound unlock (a reload while it starts deadlocks WebKit on Linux). */
/** @type {Voice | null} */
let voiceNow = null;
/**
 * A tab that has stopped (another took annai over: onStolen) or never started (Try again) reloads once a tap's sound unlock has settled: no turn to wait
 * for, its store is closed, and no new version is swapped in. A running annai restarts with Updates.restart.
 */
const reloadSettled = async () => {
  await voiceNow?.settled();
  location.reload();
};
// Whether the user has done anything on this page: annai never reloads itself over it (claim.js). Where the browser
// doesn't say (Safari before 16.4), any tap or key since the page loaded counts.
let acted = false;
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { acted = true; }, { capture: true, once: true });
const used = () => /** @type {any} */ (navigator).userActivation?.hasBeenActive ?? acted;
/** @type {{ store: import('../core/types.js').Store, agent?: { leaving: () => void, hush: (why: 'away') => void } } | null} */
let running = null;
/** Another tab took annai over: this tab has stopped and is loading again. Boot reads it after the store opens, before the shell and in its catch. */
let stolen = false;

async function boot() {
  // A reminder tapped while annai is open shows its conversation; one whose trip is gone goes home from there. First thing, so a tap
  // while the window is still starting isn't lost.
  onReminderOpened((scope) => { location.hash = talkHref(scope); });
  const held = await acquireInstanceLock({
    onHeldElsewhere: () => showBlocking(root, {
      title: t`annai is open in another tab`,
      body: t`Only one copy of annai runs at a time, so your trips stay consistent.`,
      action: t`Use it here`,
    }),
    onStolen: () => {
      stolen = true;
      running?.agent?.leaving(); // its failing turn says no more reminders: the other tab's open shows what this one held
      running?.agent?.hush('away'); // and its microphone and its live session close, as when the page goes out of view
      running?.store.close();
      reloadSettled(); // its timers, listeners and GPS end with the page; loaded again, it finds the lock held and asks (onHeldElsewhere), so no tab takes annai back by itself
    },
  });
  if (!held) return;

  // Every committed log append goes to plugins' hooks (spec §5.4), once the registry exists.
  let deliver = (/** @type {any[]} */ _evs) => {};
  /** Who else follows the committed appends: home's "changed since". @type {Set<(evs: any[]) => void>} */
  const followers = new Set();
  const created = await createIdbStore();
  // Taken over while the store opened (onStolen had none to close).
  if (stolen) {
    created.close();
    return;
  }
  const store = watchAppends(created, (evs) => {
    deliver(evs);
    for (const fn of followers) fn(evs);
  });
  running = { store };
  // What plugins say when they fail can echo a key: the log keeps none (spec §9.9).
  const registry = new Registry({ log: secretFreeLog(store, SYS) });
  deliver = (evs) => deliverHooks(registry, evs);
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws, { locale: navigator.language });
  // What a late request wrote into a removed trip goes now; if this fails, it goes at the next start (spec §4.9).
  await removeLeftovers(store).catch(() => {});
  // Endpoints from before providers go, with their keys, before Models is first drawn; a card says so once the shell is up.
  const moved = await moveOver(ws, store).catch((e) => { console.warn(/* en */ "the old endpoints couldn't be moved over", e); return null; });
  // Koe's one list from before Realtime and Classic is written split, once (spec §9.6).
  await splitOldKoe(ws).catch((e) => console.warn(/* en */ "Koe's old list couldn't be split", e));
  // The extra headers an annai from before kept in a provider's record go to its secret, once (spec §9.9); if this fails, at the next start.
  await keepConnections(ws).catch((e) => console.warn(/* en */ "the providers' records couldn't be brought up to date", e));
  syncTripTitles(ws); // before Live reads /trip.json
  syncNames(ws); // a deleted file's short name goes with it
  const plugins = new PluginHost({ registry, workspace: ws });
  await plugins.addBuiltin(new URL('../plugins/core-schemas/index.js', import.meta.url).href);
  await plugins.addBuiltin(new URL('../plugins/files/index.js', import.meta.url).href);
  await plugins.addBuiltin(new URL('../plugins/web/index.js', import.meta.url).href);
  await plugins.addBuiltin(new URL('../plugins/places/index.js', import.meta.url).href);
  await plugins.addBuiltin(new URL('../plugins/go/index.js', import.meta.url).href);
  await plugins.addBuiltin(new URL('../plugins/skills/index.js', import.meta.url).href);
  // MCP servers the user adds give Shiori their tools (spec §5.1).
  await plugins.addBuiltin(new URL('../plugins/mcp/index.js', import.meta.url).href);
  await plugins.addBuiltin(new URL('../plugins/voice-browser/index.js', import.meta.url).href);
  await plugins.addBuiltin(new URL('../plugins/sensors/index.js', import.meta.url).href);
  /** @type {(v?: unknown) => void} */
  let pluginsStarted = () => {};
  // On a page no service worker took (claim.js), plugins can't load: what needs one says so, and one card offers a reload. What a
  // model or the log is told is English (pluginsHeld); the screens say it in theirs (NEEDS_RELOAD).
  let gaveUp = false;
  const whyNoPlugins = () => pluginsHeld(gaveUp, Boolean(navigator.serviceWorker?.controller));
  let offerReload = (/** @type {string[]} */ _names) => {};
  const canLoad = async () => {
    const why = whyNoPlugins();
    if (why || !(await controllerReady())) {
      offerReload([]);
      throw Object.assign(new Error(why ?? pluginsHeld(true, false)), { shown: NEEDS_RELOAD });
    }
  };
  const llm = createLlm({ store, ws, plugins, ready: new Promise((resolve) => { pluginsStarted = resolve; }), pluginsCanLoad: canLoad, whyNoPlugins, locale: navigator.language });
  // Speaking and hearing (spec §10): the speech lists, through this device's player and microphone.
  const voice = new Voice({ llm, ws, registry, store, locale: navigator.language, where: platform() });
  voice.refresh().catch(() => {});
  // Sound may play only after a tap (an iPhone rule, spec §10.1): every tap tries until one works.
  voiceNow = voice;
  armUnlock(window, () => voice.unlock());

  // Shiori (spec §6), talking about the trip that was open last: one half, or two when a Koe model is set
  // (the Koe and Kokoro design). Her own tools are Kokoro's.
  const agent = new Halves({ store, ws, llm, registry, codec, voice });
  running.agent = agent;
  agent.addLoopTools(selfTools(agent.kokoro));
  // Starting, opening and listing trips, and moving a file into one, for what the user hands her (the bookings-and-trips design).
  agent.addLoopTools(tripTools(agent));
  // The standing draft + opens, spent and named by its first line; ready in the first moments, and + waits for it until then.
  const chats = new Chats({ ws, agent, tz: deviceZone });
  chats.start().catch((e) => console.warn(/* en */ "the new conversation couldn't be made ready", e));
  // Live mode (spec §11); the phone's sensors come in a plugin. Notifications for a closed annai (§11.6): what the
  // service worker saw is read at each catch-up; the mirror keeps the push relay in step with live mode.
  /** @type {PushMirror | null} */
  let push = null;
  const news = async () => {
    const list = await takeNews().catch(() => []);
    push?.delivered(list);
    return list;
  };
  /** @type {unknown[]} live mode's problems from before the shell is up */
  const liveEarly = [];
  let liveProblem = (/** @type {unknown} */ e) => { liveEarly.push(e); };
  const live = new Live({
    store, ws, registry, agent, news, problem: (e) => liveProblem(e), close: (keys) => { closeNotifications(keys).catch(() => {}); },
    handOver: async (list) => push?.handOver(list) ?? [], closeGiven: (owed) => { closeGiven(owed).catch(() => {}); }, keep: driveKeep,
  });
  /** @type {any[]} cards from before the shell is up */
  const early = [];
  let pushCard = (/** @type {any} */ n) => { early.push(n); };
  push = new PushMirror({ store, ws, live, source: browserSource(), notice: (n) => pushCard(n), online: () => navigator.onLine !== false });
  agent.addLoopTools(watchTools(live));
  agent.sense = () => ({ ...live.nowInfo(), passed: live.passed(agent.target) });
  agent.next = () => live.next(agent.scope); // Koe's view of the trip names the open conversation's next reminder
  const awake = keepAwake({ live, ws, agent });
  // Developer → Simulate a trip (spec §13): one at a time, shared by its screen and the live chip.
  const sim = new SimRun({ store, ws, registry, agent, live, llm });
  // The offline pack (spec §11.5): downloaded when asked, then kept up to date on Wi-Fi, held on screen as her work is; it names places for live mode.
  const pack = new PackKeeper({ store, ws, agent, version: VERSION, locale: navigator.language, connection: () => connectionOf(navigator), visible: () => document.visibilityState === 'visible', hold: (job) => awake.during(job) });
  live.namers.push((p) => pack.name(p));
  // Her voice made ahead for the open trip's pieces (plan ahead, part 5), on the same connections, held on screen as her work is.
  const ahead = new VoiceAhead({ store, ws, agent, voice, connection: () => connectionOf(navigator), visible: () => document.visibilityState === 'visible', hold: (job) => awake.during(job), tz: deviceZone });
  const looks = () => {
    pack.poke();
    ahead.look();
  };
  addEventListener('online', looks);
  /** @type {any} */ (navigator).connection?.addEventListener?.('change', looks);
  document.addEventListener('visibilitychange', looks);
  const presets = await loadPresets();
  // The conversation starts opening before the first screen, which waits for it (agent.opening).
  // A simulation the page went away in the middle of is over: the trip open before it comes back (spec §13).
  await recoverSimulation({ store, ws }).catch(() => {});
  const settings = await readAppSettings(ws);
  // The Distances choice, before anything is drawn.
  setDistances(settings.languages?.distances);
  const active = settings.activeTrip;
  const exists = active ? await store.tx(['scopes'], 'readonly', (tx) => tx.getScope(active)) : null;
  // With none open, or the one open gone, the standing draft is open, as after a tap on + (the user, 2026-11-14, "Open the new conversation"); with no
  // draft possible, nothing is, and no turn runs (the loop's guard).
  const opened = exists ? active : await chats.whenReady().catch((e) => { console.warn(/* en */ "the new conversation couldn't be made ready", e); return null; });
  if (opened !== active) updateAppSettings(ws, { activeTrip: opened }).catch(() => {});
  // What the agent says from its open on waits for the shell, in order, as the push mirror's cards do (`early`): the open can finish before the shell is up, and a card
  // nothing listens for yet is lost, with its entry written (the card for a reminder the log owed, which the open shows at once), so the reminder never reaches the traveller.
  /** @type {(() => void)[]} */
  const agentEarly = [];
  let takeDown = (/** @type {string} */ key) => { agentEarly.push(() => takeDown(key)); };
  let showCard = (/** @type {any} */ n) => { agentEarly.push(() => showCard(n)); };
  agent.on('clear', (key) => takeDown(key));
  agent.on('notice', (n) => showCard(n));
  agent.open(opened).catch((e) => console.warn(/* en */ 'Shiori could not open the conversation', e));
  // Records a released copy wrote get their dates and last talked once; live mode chooses the trip in play from them.
  await backfillTrips(ws).catch((e) => console.warn(/* en */ "trips' dates couldn't be mirrored", e));
  // The files that waited with Shiori go into a conversation of their own, before the first screen, so its row never lands under the user's eyes (timeline
  // stage 7); after an import and an Undo too (the shell's core). With none waiting it is one list read; one that fails is tried again at the next start.
  const moveWaiting = () => moveWaitingToChat(ws, (w) => agent.wake(w));
  await moveWaiting().catch((e) => console.warn(/* en */ "the files waiting with Shiori couldn't be moved into a conversation", e));
  // Notifications start once live mode has loaded (their reminders are live mode's); each failure says whose it is.
  const liveStarted = live.start();
  liveStarted.then(
    () => push?.start().catch((e) => console.warn(/* en */ 'Notifications could not start', e)),
    (e) => console.warn(/* en */ 'Live mode could not start', e),
  );
  // Backups to the places this device backs up to (spec §12.4). Choosing a kind of place installs its
  // plugin (§5.3), whose files load through the service worker.
  const device = deviceName();
  const backups = createBackups({
    store, ws, registry, plugins, app: VERSION, label: device.label, noun: device.noun, online: () => navigator.onLine !== false,
    ensure: async (type, o = {}) => {
      await canLoad();
      await ensureProvided(plugins, 'storage-type', type, { keepOff: o.keepOff });
    },
  });
  // The welcome, once per device, at annai's plain start: a link that opens a screen
  // (a shared trip, a share, the sign-in coming back) is never interrupted. Decided before the first draw.
  if (await shouldWelcome(ws, location)) history.replaceState(history.state, '', '#/welcome');
  else {
    // Otherwise a plain start opens the conversation that was open, if it was talked in under 12 hours ago or is happening; else home.
    const back = await screenToResume({ ws, store }, location).catch(() => null);
    if (back) history.replaceState(history.state, '', back);
  }
  if (stolen) return; // taken over since the last read that fails boot: no shell while the page goes
  // Updates (spec §5.3, §17 rule 5): annai's own and its plugins'. Packages installed from an address are checked there.
  const updates = new Updates({ host: plugins, env: { addressFetch: tracedFetch(store, SYS, { tool: /* en */ 'plugin updates' }), next: nextScreens } });
  updates.agent = agent;
  updates.voice = voice;
  const appended = (/** @type {(evs: any[]) => void} */ fn) => { followers.add(fn); return () => followers.delete(fn); };
  // Until installed plugins have started, a backup place whose plugin isn't running may be running in a moment: no screen says it isn't.
  let starting = true;
  const shell = startShell(root, { store, ws, registry, plugins, llm, agent, voice, live, awake, pack, ahead, presets, backups, sim, push, updates, chats, appended, moveWaiting, pluginsStarting: () => starting, version: VERSION });
  updates.notices = shell.notices;
  // Steering-wheel and headset buttons tap Shiori while voice is on (spec §18, an experiment), as the dock's button: the shell's tap; the stop key is the sign's Stop.
  mediaKeys({ session: /** @type {any} */ (navigator).mediaSession, tap: shell.tap, stop: () => agent.stop(), voice });
  // A reload mid-drive starts the shell before live mode has restored the drive; that isn't a change to take over for.
  liveStarted.then(shell.seedActivity, () => {});
  offerReload = (names) => {
    offerReload = () => {};
    shell.notices.card(reloadCard(names, () => updates.restart()));
  };
  updates.changed = (waits) => { if (/^#\/updates\b/.test(location.hash) || (waits && /^#\/(settings|plugins)\b/.test(location.hash))) shell.redraw(); };
  pushCard = (n) => shell.notices.card({ tone: 'warn', title: n.title, body: n.body, actions: [{ label: t`Notifications`, run: () => { location.hash = '#/notifications'; } }] });
  if (moved) {
    shell.notices.card({
      title: t`Settings → Models changed`,
      body: t`annai now sets up providers: one address and one key for all a provider offers. Your endpoints (${list(moved.names, 'plain')}) and their keys were removed. Add them again in Settings → Models.`,
      actions: [{ label: t`Open Models`, primary: true, run: () => { location.hash = '#/models'; } }],
    });
  }
  for (const n of early.splice(0)) pushCard(n);
  // The screens' language: the words that could not be loaded, and a setting the device's copy doesn't match.
  screensAtStart({ ws, notices: shell.notices, restart: () => updates.restart() }).catch(() => {});
  // A plugin switched off after repeated errors gets a card saying why (spec §5.5), with no key in it.
  registry.onDisabled(async (d) => {
    const row = (await plugins.describe().catch(() => [])).find((/** @type {any} */ r) => r.id === d.pluginId);
    shell.notices.card({
      ...disabledCard({ name: row?.name ?? d.pluginId, why: d.why, message: await shownWithoutSecrets(store, d.message) }),
      actions: [{ label: t`Plugins`, run: () => { location.hash = '#/plugins'; } }],
    });
  });
  // Open and on screen: the service worker's news now (a notification annai already said is closed).
  onPushMessage(async () => {
    if (document.visibilityState !== 'visible') return; // read at the catch-up
    // In live mode's own queue (news() above reads it, and tells the mirror), so a catch-up starting now reads it once.
    closeNotifications(await live.newsArrived()).catch(() => {});
  });
  addEventListener('online', () => { push?.sync().catch(() => {}); });
  // Deletions of what providers keep of the conversations, waiting for a connection, and of photo uploads past their 48 hours (spec §4.8).
  addEventListener('online', () => {
    llm.drainKept().catch(() => {});
    llm.sweepUploads().catch(() => {});
    llm.finishRestore().catch(() => {}); // a restore made offline: its plugins
  });
  plugins.connect({ llm, agent, notices: shell.notices });
  // A card the agent names (key) is taken down when a later turn works, and replaced by a newer one of its name.
  /** @type {Map<string, () => void>} */
  const named = new Map();
  takeDown = (/** @type {string} */ key) => named.get(key)?.();
  showCard = (n) => {
    // A card for a full device (a turn stopped by it, a photo it kept back): the storage card in its place, which says what works (spec §17).
    if (explainNotice({ notices: shell.notices, go: (/** @type {string} */ hash) => { location.hash = hash; } }, n)) return;
    if (n.key) named.get(n.key)?.();
    const dismiss = shell.notices.card(n);
    if (n.key) named.set(n.key, dismiss);
  };
  for (const run of agentEarly.splice(0)) run();
  tellGps({ live, notices: shell.notices });
  voice.onNote((note) => shell.notices.card({ title: note, toast: true }));
  // Leaving the page cancels Shiori's request; WebKit does so before pagehide, as the navigation begins.
  // A beforeunload that leads nowhere (the page stays) is forgotten after a few seconds.
  addEventListener('beforeunload', () => {
    agent.leaving();
    setTimeout(() => agent.leaving(false), 3000);
  });
  addEventListener('pagehide', () => {
    agent.leaving();
    agent.hush('away');
  });
  // Every microphone closes when the page goes out of view, a live session with its own: none runs unseen. What comes meanwhile waits for that session.
  // Back in view, the sound's context goes in the Trace (voice.shown) first, before anything uses it.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') return void agent.hush('away');
    voice.shown();
    agent.shown();
  });
  addEventListener('pageshow', (e) => { if (e.persisted) agent.leaving(false); });
  offerPersonalityUpdates({ ws, agent, presets, notices: shell.notices });
  // Live mode's own failures (a log it can't write) are reported like any unexpected error (spec §17 rule 4).
  liveProblem = watchErrors(store, shell);
  for (const e of liveEarly.splice(0)) liveProblem(e);
  if (isStandalone()) requestPersist();
  registerServiceWorker(store, shell, updates);
  // Installed plugins start after the shell is up, so a plugin whose start waits on something that doesn't come can't lock the user out of
  // Settings → Plugins (spec §17 rule 2); one whose load or activate() loops without yielding holds the page all the same (START_TIMEOUT in
  // plugins.js). A page no worker takes may reload by itself; else none is tried, and one card names them, with Reload now.
  pluginsMayLoad({ sw: navigator.serviceWorker, session: () => sessionStorage, reload: () => location.reload(), used }).then(async (may) => {
    const unloaded = may ? await startPlugins(plugins, shell) : Object.values(await plugins.installed().catch(() => ({}))).filter((s) => s.enabled).map((s) => s.name);
    gaveUp = !may || unloaded.length > 0;
    if (unloaded.length) offerReload(unloaded);
  }).finally(() => {
    pluginsStarted();
    starting = false;
    if (/^#\/(settings|backups)\b/.test(location.hash)) shell.redraw(); // what they say of each backup place is known now
    live.logStart(); // now, not as live mode starts: a plugin that follows the log (Remote trace) is running to see it
    // Not waited for again where no worker took the page.
    (gaveUp ? Promise.resolve() : controllerReady()).then(() => updates.start()).catch(() => {});
    // The link catalog is kept for offline use: fetched now, so it is there before the first offline moment (spec §7.2).
    loadLinks({ ws }).catch(() => {});
    // Automatic backups start once installed plugins have: a place's kind comes from its plugin.
    startBackups({ backups, store, notices: shell.notices, go: (hash) => { location.hash = hash; } });
  });
  // An iPhone Home Screen app that comes back from the background only resumes: the browser checks nothing then.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') updates.auto().catch(() => {}); });
  // And once a day, the photo uploads past their 48 hours (spec §4.8): an annai left open and online starts and comes online no more.
  setInterval(() => {
    updates.auto().catch(() => {});
    llm.sweepUploads().catch(() => {});
  }, DAILY);
  // A sign-in comes back to annai's address, for the plugin that started it.
  finishReturn({ llm, store, registry, plugins, notices: shell.notices, render: shell.render, held: () => (whyNoPlugins() ? NEEDS_RELOAD : undefined), go: (/** @type {string} */ hash) => { location.hash = hash; } })
    .then((was) => { if (was) shell.redraw(); });
}

/** annai's own personalities as shipped, for installing and "reset to original" (spec §14.1). @returns {Promise<Record<string, string>>} */
async function loadPresets() {
  /** @type {Record<string, string>} */
  const out = {};
  for (const n of PRESETS) {
    try {
      const res = await fetch(/* en */ `/assets/personalities/${n}.md`);
      if (res.ok) out[n] = await res.text();
    } catch {
      // offline before the first install: the personalities come on a later start
    }
  }
  return out;
}

/**
 * Installs missing personalities, updates unedited ones silently, and offers a new original to an
 * edited copy (spec §14.1).
 * @param {{ ws: Workspace, agent: Halves, presets: Record<string, string>, notices: any }} c
 */
async function offerPersonalityUpdates({ ws, agent, presets, notices }) {
  for (const o of await syncPersonalities({ ws, presets }).catch(() => [])) {
    notices.card({
      title: t`A new version of the ${o.name} personality`,
      body: t`Yours has your own edits, so it was kept as it is.`,
      actions: [
        { label: t`Compare`, run: () => { location.hash = `#/shiori?compare=${o.name}`; } },
        { label: t`Keep mine`, run: () => { keepMine(ws, o.name, o.text); } },
        { label: t`Let Shiori merge`, primary: true, run: () => agent.wake({ kind: 'personality', text: /* en */ `A new version of annai's "${o.name}" personality is out. Merge it into the current one with tune_personality, keeping the user's edits. The new original:\n\n${o.text}` }) },
      ],
    });
  }
}

/**
 * Cards for the plugins that didn't start, by name; returns those that couldn't load on a page no worker controls, for the reload card.
 * @param {PluginHost} plugins @param {{ notices: ReturnType<typeof import("../ui/notices.js").createNotices>, redraw: () => unknown }} shell
 */
async function startPlugins(plugins, shell) {
  const failures = await plugins.startInstalled();
  const state = /** @type {Record<string, any>} */ (await plugins.installed().catch(() => ({})));
  const { cards, unloaded } = startCards(failures, { name: (id) => state[id]?.name ?? id, taken: !navigator.serviceWorker || Boolean(navigator.serviceWorker.controller) });
  for (const c of cards) shell.notices.card(c);
  if (location.hash.startsWith('#/plugins')) shell.redraw(); // show which plugins are now running, once nothing typed would be lost
  return unloaded;
}

/** Whether a service worker controls this page, within 15 s or once a first visit's has installed: installed plugin files load through it (spec §5.3). */
const controllerReady = () => taken(navigator.serviceWorker);

/** @param {any} store @param {ReturnType<typeof startShell>} shell @param {Updates} updates */
async function registerServiceWorker(store, shell, updates) {
  if (!('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  try {
    const reg = await sw.register('/sw.js', { scope: '/' });
    // A version behind the one running, not the first install.
    const behind = (/** @type {ServiceWorker | null} */ w) => Boolean(w && sw.controller && sw.controller !== w);
    updates.app = { check: () => reg.update(), state: () => (behind(reg.installing) ? 'downloading' : 'none') };
    // Restart now, here and on Settings → Updates, waits for Shiori's turn to end (Updates.restart).
    const swap = restartInto(sw, reg);
    watchForUpdates(sw, reg, () => {
      updates.ready(swap);
      shell.setUpdateReady(() => { updates.restart(); });
    }, () => updates.downloadFailed());
  } catch (e) {
    logEvent(store, SYS, { type: 'error', data: { message: /* en */ `The offline service didn't start: ${thrownWords(e)}` } }).catch(() => {});
  }
}

/** Spec §17 rule 4: record unexpected errors, show a card, keep running. Returns how to report one. */
function watchErrors(/** @type {any} */ store, /** @type {ReturnType<typeof startShell>} */ shell) {
  const report = (/** @type {any} */ err) => {
    if (err instanceof StorageFullError) {
      // Logging it would need the space that ran out; the card says what to do.
      explainStorageFull({ notices: shell.notices, go: (/** @type {string} */ hash) => { location.hash = hash; } }, err);
      return;
    }
    // The card says the details are in Trace only once they are: what failed may be the writing itself (live mode's log). Blanked first, then cut:
    // a plugin's own uncaught refusal quotes an address, password and all (§9.9), and a cut can part a password from the "@" that shows it is one.
    withoutSecretsIn(store, { message: thrownWords(err), stack: String(err?.stack ?? '') })
      .then(({ message, stack }) => logEvent(store, SYS, { type: 'error', data: { message, stack: stack.slice(0, 2000) } }))
      .then(() => true, () => false)
      .then((noted) => shell.notices.card({
        tone: 'warn', title: t`Something went wrong`,
        body: noted ? t`annai kept running. The details are in Trace.` : t`annai kept running, but couldn't write down what happened, so it isn't in Trace either. If it keeps happening, close annai and open it again.`,
        actions: noted ? [{ label: t`Open Trace`, run: () => { location.hash = '#/trace'; } }] : [],
      }));
  };
  addEventListener('error', (e) => report(e.error ?? e.message));
  addEventListener('unhandledrejection', (e) => report(e.reason));
  return report;
}

/** Whether the browser blocks the site's storage: localStorage can't be had then (a SecurityError, in the HTML standard). */
function storageBlocked() {
  try {
    return !localStorage;
  } catch {
    return true;
  }
}

boot().catch((e) => {
  console.error(e);
  if (stolen) return; // taken over: the closed store failed a read as the page goes
  // Asked first: a browser that blocks the site's storage may refuse the open by a full phone's name (Chromium's UnknownError, tried in Chromium 2026-12-26).
  const blocked = storageBlocked();
  // A full phone can't open or write its database (Chromium's backing store writes as it opens; the builder's probe, 2026-11-19, Linux; not yet on a phone): the screen says so, and what to do.
  const full = e instanceof StorageFullError;
  root.replaceChildren(h('div', { class: 'blocking' },
    h('h1', { class: 'title', text: t`annai couldn't start` }),
    h('p', { text: blocked ? t`Your browser blocks storage for this site, and annai keeps your trips there. Allow cookies in the browser's settings, then try again.`
      : full ? sentences(t`There's no room left`, storageFullSteps(false)) : messageOf(e) }), // no removal: annai hasn't started
    blocked || full ? null : h('p', { text: t`If this keeps happening, your browser may be blocking storage (for example, in a private window).` }),
    h('div', { class: 'acts' }, h('button', { class: 'btn pri', type: 'button', onclick: () => { reloadSettled(); } }, t`Try again`))));
});

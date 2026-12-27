/* annai service worker: offline app shell, installed plugin files, Android share target (spec §3). */
const VERSION = '0.1.0';
// A hash of the SHELL files, written by scripts/stamp.mjs: any change to them makes a new cache.
const BUILD = 'b054a93bcd34';
const CACHE = `annai-shell-${VERSION}-${BUILD}`;
const INBOX = 'annai-inbox';
const PUSH_NEWS = 'annai-push';
const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));
const DEV = ['localhost', '127.0.0.1'].includes(sw.location.hostname);
// The languages with a catalog (written by strings.mjs); stamp.mjs hashes the catalogs after SHELL.
const LANGS = ['ja', 'zh-Hans', 'zh-Hant'];
// The finished ones: a phone is matched against these only; a user's own choice may be any of LANGS.
const SHIPPED_LANGS = ['ja', 'zh-Hans', 'zh-Hant'];
const SHELL = [
  '/index.html',
  '/manifest.webmanifest',
  '/LICENSE',
  '/assets/fonts/OFL.txt',
  '/assets/fonts/ibm-plex-mono-400.woff2',
  '/assets/fonts/ibm-plex-mono-500.woff2',
  '/assets/fonts/zen-kaku-gothic-new-400.woff2',
  '/assets/fonts/zen-kaku-gothic-new-500.woff2',
  '/assets/fonts/zen-kaku-gothic-new-700.woff2',
  '/assets/fonts/zen-maru-gothic-500.woff2',
  '/assets/fonts/zen-maru-gothic-700.woff2',
  '/assets/icons/apple-touch-icon.png',
  '/assets/icons/icon-192.png',
  '/assets/icons/icon-512.png',
  '/assets/icons/icon-maskable-512.png',
  '/assets/personalities/quiet.md',
  '/assets/personalities/shiori.md',
  '/assets/personalities/storyteller.md',
  '/assets/shiori.svg',
  '/assets/simulations/big-sur.json',
  '/skills/driving-companion/SKILL.md',
  '/skills/on-the-day/SKILL.md',
  '/skills/plan-a-trip/SKILL.md',
  '/skills/prepare-a-day/SKILL.md',
  '/skills/replanning/SKILL.md',
  '/src/app/boot.js',
  '/src/app/claim.js',
  '/src/app/main.js',
  '/src/app/version.js',
  '/src/core/after/journey.js',
  '/src/core/after/recap.js',
  '/src/core/after/replay.js',
  '/src/core/after/route.js',
  '/src/core/after/stamps.js',
  '/src/core/archive-crypto.js',
  '/src/core/agent/blocks.js',
  '/src/core/agent/budgets.js',
  '/src/core/agent/compaction.js',
  '/src/core/agent/context.js',
  '/src/core/agent/halves.js',
  '/src/core/agent/instructions.js',
  '/src/core/agent/listen.js',
  '/src/core/agent/log.js',
  '/src/core/agent/loop.js',
  '/src/core/agent/reading.js',
  '/src/core/agent/personalities.js',
  '/src/core/agent/her-instructions.js',
  '/src/core/agent/refusals.js',
  '/src/core/agent/self-tools.js',
  '/src/core/agent/spoken-yes.js',
  '/src/core/agent/net.js',
  '/src/core/agent/tools.js',
  '/src/core/agent/trip-tools.js',
  '/src/core/agent/transcript.js',
  '/src/core/agent/via.js',
  '/src/core/agent/warmth.js',
  '/src/core/address-ends.js',
  '/src/core/address.js',
  '/src/core/answer.js',
  '/src/core/archive.js',
  '/src/core/backup.js',
  '/src/core/backup-auto.js',
  '/src/core/backup-targets.js',
  '/src/core/bookings.js',
  '/src/core/bytes.js',
  '/src/core/catalog-facts.js',
  '/src/core/crc32.js',
  '/src/core/errors.js',
  '/src/core/events.js',
  '/src/core/forget.js',
  '/src/core/handover.js',
  '/src/core/hash.js',
  '/src/core/hooks.js',
  '/src/core/html-text.js',
  '/src/core/llm/call.js',
  '/src/core/llm/check.js',
  '/src/core/llm/config.js',
  '/src/core/llm/connection.js',
  '/src/core/llm/contract.js',
  '/src/core/llm/decide.js',
  '/src/core/llm/fallback.js',
  '/src/core/llm/move-over.js',
  '/src/core/llm/official.js',
  '/src/core/llm/provider-desc.js',
  '/src/core/llm/providers.js',
  '/src/core/llm/setup.js',
  '/src/core/llm/cost.js',
  '/src/core/llm/partial-json.js',
  '/src/core/llm/reasoning.js',
  '/src/core/llm/retry.js',
  '/src/core/llm/service.js',
  '/src/core/llm/speech.js',
  '/src/core/llm/sse.js',
  '/src/core/llm/trace.js',
  '/src/core/llm/uploads.js',
  '/src/core/llm/kept.js',
  '/src/core/live/activity.js',
  '/src/core/live/clock.js',
  '/src/core/live/geo.js',
  '/src/core/live/live.js',
  '/src/core/live/plan-watches.js',
  '/src/core/live/sim-run.js',
  '/src/core/live/simulate.js',
  '/src/core/live/triggers.js',
  '/src/core/live/watch-tools.js',
  '/src/core/live/watches.js',
  '/src/core/ics.js',
  '/src/core/imports.js',
  '/src/core/inflate.js',
  '/src/core/intl.js',
  '/src/core/key-addresses.js',
  '/src/core/koe/context.js',
  '/src/core/koe/instructions.js',
  '/src/core/koe/live.js',
  '/src/core/koe/loud.js',
  '/src/core/koe/tools.js',
  '/src/core/l10n-list.js',
  '/src/core/l10n.js',
  '/src/core/languages.js',
  '/src/core/links.js',
  '/src/core/lock.js',
  '/src/core/mail.js',
  '/src/core/markdown.js',
  '/src/core/now.js',
  '/src/core/names.js',
  '/src/core/official-names.js',
  '/src/core/package-updates.js',
  '/src/core/packages.js',
  '/src/core/requires.js',
  '/src/core/pack/download.js',
  '/src/core/pack/keeper.js',
  '/src/core/pack/osm.js',
  '/src/core/pack/plan.js',
  '/src/core/pack/read.js',
  '/src/core/patch.js',
  '/src/core/pdf-pages.js',
  '/src/core/photo-meta.js',
  '/src/core/pkpass.js',
  '/src/core/photos.js',
  '/src/core/nominatim.js',
  '/src/core/wiki.js',
  '/src/core/paths.js',
  '/src/core/place-editions.js',
  '/src/core/plan.js',
  '/src/core/plugins.js',
  '/src/core/push/mirror.js',
  '/src/core/push/relay-client.js',
  '/src/core/push/webpush.js',
  '/src/core/reach.js',
  '/src/core/realtime/input.js',
  '/src/core/realtime/open.js',
  '/src/core/registry.js',
  '/src/core/request-photos.js',
  '/src/core/schema.js',
  '/src/core/search.js',
  '/src/core/scopes.js',
  '/src/core/chats.js',
  '/src/core/settings.js',
  '/src/core/share-link.js',
  '/src/core/shown.js',
  '/src/core/signals.js',
  '/src/core/skills.js',
  '/src/core/store-idb.js',
  '/src/core/storage-types.js',
  '/src/core/sun.js',
  '/src/core/time.js',
  '/src/core/timeline.js',
  '/src/core/xml.js',
  '/src/core/trip-files.js',
  '/src/core/tsv.js',
  '/src/core/waiting.js',
  '/src/core/voice/ahead.js',
  '/src/core/voice/detector.js',
  '/src/core/voice/formats.js',
  '/src/core/voice/g711.js',
  '/src/core/voice/gate.js',
  '/src/core/voice/level.js',
  '/src/core/voice/listening.js',
  '/src/core/voice/mic.js',
  '/src/core/voice/mode.js',
  '/src/core/voice/mux.js',
  '/src/core/voice/pcm.js',
  '/src/core/voice/platform.js',
  '/src/core/voice/recorder.js',
  '/src/core/voice/resolve.js',
  '/src/core/voice/sentences.js',
  '/src/core/voice/settings.js',
  '/src/core/voice/speaker.js',
  '/src/core/voice/stream-start.js',
  '/src/core/voice/voice.js',
  '/src/core/voice/where.js',
  '/src/core/types.js',
  '/src/core/ui-slots.js',
  '/src/core/web-search.js',
  '/src/core/workspace.js',
  '/src/core/zip.js',
  '/src/plugins/core-schemas/index.js',
  '/src/plugins/core-schemas/schemas.js',
  '/src/plugins/files/index.js',
  '/src/plugins/go/index.js',
  '/src/plugins/mcp/client.js',
  '/src/plugins/mcp/index.js',
  '/src/plugins/places/index.js',
  '/src/plugins/sensors/index.js',
  '/src/plugins/skills/index.js',
  '/src/plugins/voice-browser/capture-worklet.js',
  '/src/plugins/voice-browser/player-worklet.js',
  '/src/plugins/voice-browser/index.js',
  '/src/plugins/web/free.js',
  '/src/plugins/web/index.js',
  '/src/ui/base.css',
  '/src/ui/cards.js',
  '/src/ui/composer.js',
  '/src/ui/credits.js',
  '/src/ui/dock.js',
  '/src/ui/plus.js',
  '/src/ui/dom.js',
  '/src/ui/add-files.js',
  '/src/ui/auto-backup.js',
  '/src/ui/ask.js',
  '/src/ui/avatar.js',
  '/src/ui/bring-in.js',
  '/src/ui/export-panel.js',
  '/src/ui/file-delete.js',
  '/src/ui/format.js',
  '/src/ui/grounding.html',
  '/src/ui/grounding.js',
  '/src/ui/import-state.js',
  '/src/ui/install.js',
  '/src/ui/keep-rows.js',
  '/src/ui/languages.js',
  '/src/ui/line-kind.js',
  '/src/ui/live-chip.js',
  '/src/ui/live-help.js',
  '/src/ui/markdown.js',
  '/src/ui/media-keys.js',
  '/src/ui/mic-help.js',
  '/src/ui/model-check.js',
  '/src/ui/notices.js',
  '/src/ui/offline-pack.js',
  '/src/ui/open-file.js',
  '/src/ui/open-link.js',
  '/src/ui/open-trip.js',
  '/src/ui/photo-codec.js',
  '/src/ui/preview.js',
  '/src/ui/photo-viewer.js',
  '/src/ui/platform.js',
  '/src/ui/privacy.js',
  '/src/ui/plugin-cards.js',
  '/src/ui/plugin-pending.js',
  '/src/ui/provider-setup.js',
  '/src/ui/plugin-updates.js',
  '/src/ui/push.js',
  '/src/ui/resume.js',
  '/src/ui/router.js',
  '/src/ui/save.js',
  '/src/ui/settings-form.js',
  '/src/ui/screens/about.js',
  '/src/ui/screens/add.js',
  '/src/ui/screens/backups.js',
  '/src/ui/screens/booking.js',
  '/src/ui/screens/drive.js',
  '/src/ui/screens/experimental.js',
  '/src/ui/screens/ext.js',
  '/src/ui/screens/file.js',
  '/src/ui/screens/import.js',
  '/src/ui/screens/item.js',
  '/src/ui/screens/mcp.js',
  '/src/ui/screens/model.js',
  '/src/ui/screens/models.js',
  '/src/ui/screens/notifications.js',
  '/src/ui/screens/plan.js',
  '/src/ui/screens/plugin-install.js',
  '/src/ui/screens/plugin.js',
  '/src/ui/screens/plugins.js',
  '/src/ui/screens/provider.js',
  '/src/ui/screens/recap.js',
  '/src/ui/screens/replay.js',
  '/src/ui/screens/settings.js',
  '/src/ui/screens/simulate.js',
  '/src/ui/screens/shiori.js',
  '/src/ui/screens/sees.js',
  '/src/ui/screens/talk.js',
  '/src/ui/screens/tools.js',
  '/src/ui/screens/trace.js',
  '/src/ui/screens/trip.js',
  '/src/ui/screens/trips.js',
  '/src/ui/screens/updates.js',
  '/src/ui/screens/voice.js',
  '/src/ui/screens/welcome.js',
  '/src/ui/search-panel.js',
  '/src/ui/share-link.js',
  '/src/ui/shell.js',
  '/src/ui/slots.js',
  '/src/ui/stamps.js',
  '/src/ui/shiori.css',
  '/src/ui/speech-check.js',
  '/src/ui/storage-full.js',
  '/src/ui/talk-panel.js',
  '/src/ui/tap-keeps-keyboard.js',
  '/src/ui/dock-hides.js',
  '/src/ui/at-end.js',
  '/src/ui/today.js',
  '/src/ui/tokens.css',
  '/src/ui/unlock.js',
  '/src/ui/updates.js',
  '/src/ui/voice-chip.js',
  '/src/ui/wake-lock.js',
  '/src/ui/welcome.js',
];

sw.addEventListener('install', (event) => {
  // The shell and the screens' words, whole or not at all, each file the one this version's shell.json names: a release takes seconds
  // to reach the host's every location, and one can still answer with another version's. The running version stays then, and the next
  // check tries again. Past the HTTP cache.
  event.waitUntil((async () => {
    const { build, files: want } = await (await fetch(new Request('/shell.json', { cache: 'reload' }))).json();
    // In development files change unstamped: any is taken.
    if (build !== BUILD && !DEV) throw new Error("shell.json isn't this version's yet");
    const words = (await wordsToCache()).map(wordsPath);
    // This build's cache with no list of files (its install cut off) is made anew: a private tab in WebKit can't replace what it
    // holds. Opened before any file is read from it: if a start deletes it from here on (tidy), what goes in is lost with it, and
    // the check at the end fails.
    if (!(await recordOf(CACHE))?.files) await caches.delete(CACHE);
    const cache = await caches.open(CACHE);
    const copies = build === BUILD ? await unchanged(want, words) : new Map();
    /** @type {Record<string, string>} */
    const files = {};
    const all = [...SHELL, ...words];
    // Only a right file goes in: annai may be running from this cache (a new worker, the same build).
    await Promise.allSettled(all.map(async (path) => {
      const copy = copies.get(path);
      const res = copy ? copy.res : await fetch(new Request(path, { cache: 'reload' }));
      // A redirected page wouldn't open. A page is known by the mark stamp.mjs wrote in it, which a filter on the way leaves in place.
      const hash = copy?.hash ?? (res?.ok && !res.redirected && (PAGE.test(path) && !DEV ? (await res.clone().text()).includes(want[path]) && want[path] : await hashOf(res.clone())));
      if (!hash || (!DEV && hash !== want[path])) return;
      if (res) await cache.put(path, res);
      files[path] = hash;
    }));
    // Whole or not, the next try has these from here (tidy keeps the cache made last).
    await cache.put(RECORD, new Response(JSON.stringify({ files })));
    // Deleted meanwhile, this version would start on none.
    if (!(await caches.match(RECORD, { cacheName: CACHE }))) throw new Error("this version's cache was deleted while it installed");
    const missing = all.filter((path) => !files[path]);
    if (missing.length) throw new Error(`not this version's yet: ${missing}`);
  })());
});

/** Where a shell cache records each file its last install put in, by the name shell.json has for it: { files: { path: hash } }. */
const RECORD = '/shell-record.json';
/** The pages of the shell. */
const PAGE = /\.html$/;
/** A shell cache's record, or none where it holds none in JSON. A failed look-up throws: annai may be running from that cache. WebKit
 * can miss one that is there (held): none found is looked for once more. @param {string} name */
async function recordOf(name) {
  const look = () => caches.match(RECORD, { cacheName: name });
  return ((await look()) ?? (await look()))?.json().catch(() => null);
}
/** A file's hash, as stamp.mjs writes them in shell.json ({ build, files: { path: hash } }): 12 hex digits of its SHA-256. @param {Response} res */
async function hashOf(res) {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', await res.arrayBuffer()));
  return [...sum].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}

/**
 * The shell files the shell caches hold under this build's hash, as their records and their bytes say, and the catalogs (words) they hold unchanged
 * (res: null when the cache is this build's own). The newest cache first; older ones fill what it lacks, as after an install a full
 * phone cut short. One that can't be read is passed over: its files are fetched. Never a page: its headers carry the site's policy
 * (CSP, Permissions-Policy), and a release may change that alone.
 * @param {Record<string, string>} want this build's hashes @param {string[]} words
 * @returns {Promise<Map<string, { res: Response | null, hash: string }>>}
 */
async function unchanged(want, words) {
  const copies = new Map();
  for (const name of (await caches.keys()).reverse()) {
    if (!name.startsWith('annai-shell-')) continue;
    try {
      const had = (await recordOf(name))?.files;
      if (!had) continue;
      const old = await caches.open(name);
      for (const path of SHELL.filter((p) => !PAGE.test(p) && !copies.has(p))) {
        const hash = want[path];
        const kept = hash && had[path] === hash ? await old.match(path) : null;
        // Its own bytes say it is this build's file: the record says only what was put there then.
        if (kept && (await hashOf(kept.clone())) === hash) copies.set(path, { res: name === CACHE ? null : kept, hash });
      }
      // A catalog too: cache-words may have put other words there since.
      for (const path of words.filter((p) => !copies.has(p))) {
        const hash = want[path];
        const kept = await old.match(path);
        if (kept && (await hashOf(kept.clone())) === hash) copies.set(path, { res: name === CACHE ? null : new Response(await kept.arrayBuffer(), { headers: { 'Content-Type': 'application/json' } }), hash });
      }
    } catch { /* fetched */ }
  }
  return copies;
}

/** @param {string} tag */
const wordsPath = (tag) => `/l10n/${tag}.json`;

/** Whether two tags are one language and script (zh-TW is zh-Hant, not zh-Hans). @param {string} a @param {string} b */
function sameLanguage(a, b) {
  try {
    const [x, y] = [new Intl.Locale(a).maximize(), new Intl.Locale(b).maximize()];
    return x.language === y.language && x.script === y.script;
  } catch {
    return false;
  }
}
/** A phone's language as the screens read it, as the page's screensTag: Cantonese is written Chinese, by its script (yue-HK is zh-Hant). @param {string} tag */
function screensTag(tag) {
  try {
    const l = new Intl.Locale(tag.replace(/^zh-yue(?=-|$)/i, 'yue'));
    return l.language === 'yue' ? new Intl.Locale('zh', { script: l.maximize().script, region: l.region }).toString() : tag;
  } catch {
    return tag;
  }
}

/**
 * The languages whose catalogs a version caches: languages.ui in the app settings, else the worker's own languages against the shipped
 * ones; none: English. When the settings can't be read in time, also each one another version's cache holds, so a chosen one isn't
 * lost when that cache goes (tidy). @returns {Promise<string[]>}
 */
async function wordsToCache() {
  // An open queued behind a blocked upgrade or delete never answers, and no update may wait for it: after 3 s the phone decides.
  const late = {};
  const app = await Promise.race([readJson('sys:settings', '/app.json'), new Promise((resolve) => setTimeout(() => resolve(late), 3000))]);
  const chosen = chosenWords(app === late ? null : app);
  const tags = chosen ? [chosen] : [];
  if (app !== late) return tags;
  for (const name of await caches.keys()) {
    if (!name.startsWith('annai-shell-') || name === CACHE) continue;
    for (const tag of LANGS) if (!tags.includes(tag) && await caches.match(wordsPath(tag), { cacheName: name }).catch(() => null)) tags.push(tag);
  }
  return tags;
}

/** The language the settings choose, else the first of the phone's that annai ships, English among them, as the page's start does; null: English. @param {any} app */
function chosenWords(app) {
  const ui = app?.languages?.ui;
  if (ui === 'en') return null;
  if (typeof ui === 'string' && LANGS.includes(ui)) return ui;
  for (const wanted of sw.navigator?.languages ?? []) {
    const found = ['en', ...SHIPPED_LANGS].find((tag) => sameLanguage(screensTag(wanted), tag));
    if (found) return found === 'en' ? null : found;
  }
  return null;
}

/**
 * Keeps a language's words in every shell cache (a waiting version's too), and answers on the port. Offline, words already on the
 * device do. @param {unknown} tag @param {MessagePort | undefined} port
 */
async function cacheWords(tag, port) {
  let ok = false;
  try {
    if (typeof tag !== 'string' || !LANGS.includes(tag)) throw new Error('not a language annai has');
    let res = await fetch(new Request(wordsPath(tag), { cache: 'reload' })).catch(() => null);
    const device = !(await isCatalog(res));
    if (device) res = (await held(wordsPath(tag))) ?? null;
    if (!res || !(await isCatalog(res))) throw new Error('not a catalog');
    for (const name of await caches.keys()) {
      if (!name.startsWith('annai-shell-')) continue;
      const cache = await caches.open(name);
      // The device's words never cover a catalog a cache has: a waiting version's may be newer. Where they go, they are marked, so
      // that version fetches its own once it is online (respond).
      if (!device) await cache.put(wordsPath(tag), res.clone());
      else if (!(await cache.match(wordsPath(tag)))) await cache.put(wordsPath(tag), new Response(await res.clone().text(), { headers: { 'Content-Type': 'application/json', [FROM_DEVICE]: 'device' } }));
    }
    ok = true;
  } catch { /* said no below */ }
  port?.postMessage({ ok });
}

/**
 * What this version's cache holds under a path, or none. WebKit can fail to read a cache, or miss what it holds, as annai starts or as
 * another user of the cache goes (WebKit bug 337325): once more, opened anew, as that Cache object stays so. @param {string} path
 */
async function held(path) {
  const read = () => caches.open(CACHE).then((cache) => cache.match(path)).catch(() => undefined);
  return (await read()) ?? read();
}

/** The header on words a version took from an older one's cache, offline: they are fetched fresh once there is a connection. */
const FROM_DEVICE = 'x-annai-words';

/** Whether a response is a catalog: a JSON object (a captive portal answers 200 with its own page). @param {Response | null | undefined} res */
async function isCatalog(res) {
  try {
    const words = res?.ok ? await res.clone().json() : null;
    return Boolean(words) && typeof words === 'object' && !Array.isArray(words);
  } catch {
    return false;
  }
}

sw.addEventListener('activate', (event) => {
  event.waitUntil(sw.clients.claim());
});

/**
 * Deletes older shell caches as annai opens, never the one made last: where that isn't this version's own, it is a failed try's (around
 * a rollback, another version's), and the next try copies from it. Never in activate: that can run as annai closes, and WebKit, stopped
 * as it rewrites its list of caches, loses them all for good (2026-12-22). Not while a version installs or waits: one is its own.
 */
async function tidy() {
  for (const name of (await caches.keys()).filter((n) => n.startsWith('annai-shell-')).slice(0, -1)) {
    if (sw.registration.installing || sw.registration.waiting) return;
    if (name !== CACHE) await caches.delete(name);
  }
}

// A new version waits until annai restarts; it only takes over early when the user taps "Restart now" (spec §17 rule 5).
// Settings → About asks which build is running, on a port of its own. A page loaded past this worker asks to be taken.
sw.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') sw.skipWaiting();
  else if (event.data === 'build') event.ports?.[0]?.postMessage({ version: VERSION, build: BUILD });
  else if (event.data === 'claim') event.waitUntil(sw.clients.claim().catch(() => {}));
  else if (event.data?.type === 'cache-words') event.waitUntil(cacheWords(event.data.tag, event.ports?.[0]));
});

sw.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== sw.location.origin) return;
  if (url.pathname.startsWith('/plugins/')) {
    event.respondWith(servePlugin(req, url.pathname));
    return;
  }
  if (url.pathname === '/share-target' && req.method === 'POST') {
    event.respondWith(receiveShare(req));
    return;
  }
  if (req.method !== 'GET' || url.pathname.startsWith('/test/')) return;
  // Every page is the app, but the frame Google's search suggestions are drawn in: a page of its own, with its own policy (G4).
  const start = req.mode === 'navigate' && url.pathname !== '/src/ui/grounding.html';
  // The rest goes past the worker: Restart now waits for whatever it waits on.
  if (!start && !url.pathname.startsWith('/l10n/') && !SHELL.includes(url.pathname)) return;
  const answer = respond(req, start ? '/index.html' : null, (p) => event.waitUntil(p));
  event.respondWith(answer);
  if (start) event.waitUntil(answer.then(tidy).catch(() => {}));
});

/** Production: cache first. Development (localhost): network first, so edits show up. A catalog that comes from the network is kept for the next start offline.
 * @param {Request} req @param {string | null} fallback @param {(p: Promise<unknown>) => unknown} [later] work that goes on after the answer
 */
async function respond(req, fallback, later = (p) => p) {
  const { pathname } = new URL(req.url);
  // Where the cache has nothing, the network opens annai. By the path: with ignoreSearch Chromium goes through every entry.
  const cached = () => held(fallback ?? pathname);
  const tag = LANGS.find((l) => pathname === wordsPath(l));
  const fetched = async () => {
    const res = await fetch(req);
    if (!tag) return res;
    // Words are kept only when they are a catalog; else the words kept here answer, if there are any.
    if (!(await isCatalog(res))) return (await cached()) ?? res;
    await caches.open(CACHE).then((cache) => cache.put(wordsPath(tag), res.clone())).catch(() => {});
    return res;
  };
  if (DEV) {
    try {
      return await fetched();
    } catch {
      return (await cached()) ?? Response.error();
    }
  }
  const hit = await cached();
  // Words marked as an older version's: served at once, and this version's own fetched in the background, once.
  if (tag && hit?.headers.get(FROM_DEVICE)) later(fetched().catch(() => {}));
  // A copy: given the saved answer itself, Chromium writes compiled code into it, and a browser closed meanwhile loses the entry.
  return hit ? new Response(hit.body, hit) : fetched();
}

/** Opens the app's database without ever creating it from here. @returns {Promise<IDBDatabase>} */
function openExisting() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('annai');
    r.onupgradeneeded = () => r.transaction?.abort();
    r.onsuccess = () => {
      r.result.onversionchange = () => r.result.close(); // never hold up the app's upgrade
      resolve(r.result);
    };
    r.onerror = () => reject(r.error);
  });
}

/**
 * Plugin files a page may load: code, data, styles, plain text, raster images, fonts, and bytes of no named type (PDF.js's packed CMaps
 * and fonts, read with fetch; nosniff keeps a browser from running them as anything). Never HTML or SVG.
 */
const SAFE_PLUGIN_TYPES = new Set(['text/javascript', 'application/json', 'text/css', 'text/plain', 'text/markdown', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'font/woff2', 'application/octet-stream']);

/** @param {string} why */
function deny(why) {
  return new Response(why, { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } });
}

/**
 * Serves /plugins/<id>/<file> from the sys:plugins scope, but only for an installed plugin
 * that is switched on, only as a safe type, and never as a page: a stored package must not
 * become a same-origin page that runs before the user has turned the plugin on.
 * @param {Request} req @param {string} pathname
 */
async function servePlugin(req, pathname) {
  if (req.mode === 'navigate') return deny('plugin files are not pages');
  const m = /^\/plugins\/([^/]+)\/(.+)$/.exec(pathname);
  if (!m) return deny('not a plugin file');
  let id, path;
  try {
    // Stored paths are NFC (paths.js); a module written on a Mac may ask for the NFD spelling.
    id = decodeURIComponent(m[1]).normalize('NFC');
    path = `/${id}/${decodeURIComponent(m[2]).normalize('NFC')}`;
  } catch {
    return deny('not a plugin file');
  }
  /** @type {IDBDatabase | undefined} */
  let db;
  try {
    db = await openExisting();
    const found = await readFiles(db, 'sys:plugins', ['/installed.json', path]);
    let enabled = false;
    const state = found.get('/installed.json');
    if (state) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(state.data));
        enabled = Object.hasOwn(parsed, id) && parsed[id]?.enabled === true;
      } catch {
        enabled = false;
      }
    }
    if (!enabled) return deny('this plugin is not switched on');
    const file = found.get(path);
    if (!file) return new Response('not found', { status: 404 });
    if (!SAFE_PLUGIN_TYPES.has(file.type)) return deny('annai does not serve this kind of plugin file');
    return new Response(file.data, { headers: { 'Content-Type': file.type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' } });
  } catch {
    return new Response('plugin storage is not available', { status: 503 });
  } finally {
    db?.close();
  }
}

/**
 * Reads several files of a scope in one transaction.
 * @param {IDBDatabase} db @param {string} scope @param {string[]} paths
 * @returns {Promise<Map<string, { data: ArrayBuffer, type: string }>>}
 */
function readFiles(db, scope, paths) {
  return new Promise((resolve, reject) => {
    /** @type {Map<string, { data: ArrayBuffer, type: string }>} */
    const out = new Map();
    const t = db.transaction(['files', 'blobs'], 'readonly');
    for (const path of paths) {
      const f = t.objectStore('files').get([scope, path]);
      f.onsuccess = () => {
        const entry = f.result;
        if (!entry) return;
        const b = t.objectStore('blobs').get(entry.hash);
        b.onsuccess = () => { if (b.result) out.set(path, { data: b.result.data, type: entry.type }); };
      };
    }
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

/** Android's share sheet posts files here; they wait in a cache until the import screen opens them. @param {Request} req */
async function receiveShare(req) {
  try {
    const form = await req.formData();
    const inbox = await caches.open(INBOX);
    // A new share replaces anything still waiting, so nothing lingers, and nothing another site
    // posted here earlier (any site can post to a share target) mixes into a real share.
    for (const key of await inbox.keys()) await inbox.delete(key);
    for (const f of form.getAll('files')) {
      if (!(f instanceof File)) continue;
      await inbox.put(`/inbox/${Date.now()}-${encodeURIComponent(f.name)}`, new Response(f, {
        headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Annai-Name': encodeURIComponent(f.name) },
      }));
    }
    // Text shared from another app (an email's words, a link) becomes a file, read like any other (spec §7.3).
    const shared = ['title', 'text', 'url'].map((k) => form.get(k)).filter((v) => typeof v === 'string' && v.trim()).join('\n\n').slice(0, 200_000);
    if (shared) {
      await inbox.put(`/inbox/${Date.now()}-text`, new Response(shared, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Annai-Name': encodeURIComponent('shared text.txt') },
      }));
    }
  } catch {
    // The import screen explains when the inbox is empty.
  }
  return Response.redirect(new URL('/#/import?inbox=1', sw.location.origin).href, 303);
}

// A reminder from the push relay (spec §11.6). Every push shows a notification, readable or not:
// Safari takes the subscription away after a few pushes that show none, even with annai open.
sw.addEventListener('push', (event) => {
  event.waitUntil(showReminder(/** @type {any} */ (event).data));
});

/** @param {any} data */
async function showReminder(data) {
  /** @type {any} */
  let m = null;
  try {
    m = data ? data.json() : null;
  } catch {
    m = null;
  }
  const ok = m !== null && typeof m === 'object' && typeof m.body === 'string' && m.body.trim() !== '' && typeof m.key === 'string';
  const title = ok && typeof m.title === 'string' && m.title.trim() ? m.title.slice(0, 120) : 'annai';
  // The page keeps its words for these in the screens' language (push/mirror.js pushWords).
  const kept = await readJson('sys:device', '/push.json');
  /** @type {Record<string, string>} */
  const words = kept?.words && typeof kept.words === 'object' ? kept.words : {};
  // A "coming up" says the minutes left now, from its start: one the phone held back too.
  const left = ok && Number.isFinite(m.start) && typeof m.what === 'string' ? Math.round((m.start - Date.now()) / 60_000) : null;
  const soon = left === null ? null : left > 0 ? words.soon : left === 0 ? words.now : words.ago;
  const body = !ok ? words.fallback || /* en */ 'annai has a reminder for you. Open annai to see it.'
    : typeof soon === 'string' && left !== null ? soon.replace('{0}', () => Math.abs(left).toLocaleString(words.lang)).replace('{1}', () => m.what.slice(0, 500)) : m.body.slice(0, 500);
  /** @type {Record<string, unknown>} */
  const info = ok ? { key: m.key.slice(0, 300), scope: String(m.scope ?? ''), watch: String(m.watch ?? ''), at: Number(m.at) || 0, ...(m.test ? { test: true } : {}) } : {};
  // One annai said already that the phone held back comes quietly, and annai on screen closes it: a push
  // must show a notification (Safari drops the subscription after a few that don't; Chrome holds up the ones after it).
  const stale = ok && !m.test && (await saidAlready(String(m.scope ?? ''), m.key));
  // It takes the place of the one annai's page showed as it went out of view (live.js #handOver). Chrome does that by the name; Safari shows two of a name, so the first is closed
  // (WebKit closes none in its first 30 s: then both stand, till annai looks). own: annai's to give, so it closes the quiet one too, at a later look if need be (ui/push.js closeGiven).
  if (stale) for (const n of await sw.registration.getNotifications({ tag: String(info.key) }).catch(() => [])) n.close();
  await sw.registration.showNotification(title, { body, tag: typeof info.key === 'string' ? info.key : 'annai-reminder', data: info, icon: '/assets/icons/icon-192.png', ...(stale ? { silent: true, data: { ...info, own: true } } : {}) });
  await keepNews({ kind: 'shown', ...info, ...(stale ? { stale: true } : {}), t: Date.now() });
}

/** How long annai's own saying of a reminder quiets its copy: the relay tries for an hour (relay.js RETRY_FOR), then the push
 * service holds what it took for one more (push/mirror.js TTL_S). */
const SAID_MS = 2 * 3_600_000;

/**
 * Whether annai said this reminder itself, on screen, or handed it to the phone: the conversation's log holds a trigger.fired of the last SAID_MS whose `said` is the copy's key
 * (live.js #made). Read through the index by scope, type and number (store-idb.js), newest first, to the first older one. A log that can't be read
 * says no, so the copy sounds. @param {string} scope @param {string} key @returns {Promise<boolean>}
 */
async function saidAlready(scope, key) {
  /** @type {IDBDatabase | undefined} */
  let db;
  try {
    db = await openExisting();
    const range = IDBKeyRange.bound([scope, 'trigger.fired', 0], [scope, 'trigger.fired', Infinity]);
    const r = db.transaction('events', 'readonly').objectStore('events').index('type').openCursor(range, 'prev');
    return await new Promise((resolve, reject) => {
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        const c = r.result;
        if (!c || c.value.ts < Date.now() - SAID_MS) resolve(false);
        else if (c.value.data?.said === key) resolve(true);
        else c.continue();
      };
    });
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

/** One JSON file of the app's database, or null when it can't be had. @param {string} scope @param {string} path @returns {Promise<any>} */
async function readJson(scope, path) {
  /** @type {IDBDatabase | undefined} */
  let db;
  try {
    db = await openExisting();
    const file = (await readFiles(db, scope, [path])).get(path);
    return file ? JSON.parse(new TextDecoder().decode(file.data)) : null;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

// Tapping one opens annai at its conversation, whose catch-up says "opened the reminder for …" (spec §11.6). The tap is
// written down first: on iPhone the app may open at its start URL, and a message may not arrive.
sw.addEventListener('notificationclick', (event) => {
  const e = /** @type {any} */ (event);
  e.notification.close();
  e.waitUntil(openReminder(e.notification));
});

/** @param {any} n */
async function openReminder(n) {
  const info = n.data && typeof n.data === 'object' ? n.data : {};
  await keepNews({ kind: 'opened', ...info, title: String(n.title ?? ''), body: String(n.body ?? ''), t: Date.now() });
  // The payload's scope is outside text: only a trip's strict id names a conversation; anything else ('me' too) opens home.
  const scope = typeof info.scope === 'string' && TRIP.test(info.scope) ? info.scope : null;
  const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const open = windows.find((c) => new URL(c.url).origin === sw.location.origin);
  // An open annai comes forward and is told which conversation; where the browser won't allow that, annai is opened at it, so the
  // tap always leads somewhere.
  if (open && (await open.focus().then(() => true, () => false))) {
    if (scope) open.postMessage({ type: 'annai.open', scope });
    return;
  }
  await sw.clients.openWindow(scope ? `/#/trip/${scope}/talk` : '/#/trips');
}

/** A trip's id, as annai makes them (scopes.js newId): nothing else is put in an address. */
const TRIP = /^trip-[0-9a-z]+$/;

// Chrome and Firefox renew a subscription themselves; annai sends its reminders to the new one next time it runs.
sw.addEventListener('pushsubscriptionchange', (event) => {
  /** @type {any} */ (event).waitUntil(renewSubscription(/** @type {any} */ (event)));
});

/** @param {any} event */
async function renewSubscription(event) {
  const key = event.oldSubscription?.options?.applicationServerKey;
  if (!event.newSubscription && key) {
    try {
      await sw.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch {
      // annai notices at its next start, and asks
    }
  }
  await keepNews({ kind: 'changed', t: Date.now() });
}

/** Keeps what happened until annai reads it (6b choice 10), and tells an open annai now. @param {Record<string, unknown>} news */
async function keepNews(news) {
  try {
    const box = await caches.open(PUSH_NEWS);
    await box.put(`/push-news/${Date.now()}-${Math.random().toString(36).slice(2)}`, new Response(JSON.stringify(news), { headers: { 'Content-Type': 'application/json' } }));
  } catch {
    // storage full: catch-up still covers the reminder
  }
  for (const c of await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ type: 'annai.push', kind: news.kind });
}

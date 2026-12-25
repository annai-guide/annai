import { sha256Hex } from '../hash.js';
import { PluginError, NOT_OWN, TURN_ON, notOwnShown, turnOnShown } from '../registry.js';
import { installRequirements, startUpdated } from '../requires.js';
import { t, lang } from '../l10n.js';
import { sentences } from '../intl.js';
import { quietly } from '../answer.js';
import { OFFICIAL_NAMES } from '../official-names.js';

/**
 * annai's official on-demand plugins (spec §5.3, §9.1): listed in /catalog/plugins.json with the
 * SHA-256 of every file, fetched from /plugins-official/<id>/ on annai's own origin, checked, then
 * installed like any plugin. Choosing an endpoint type whose plugin is missing installs it.
 * @typedef {import('../plugins.js').PluginHost} PluginHost
 * @typedef {import('../catalog-facts.js').CatalogFacts & { provides: Record<string, string[]>, files: Record<string, string>, featured?: string }} CatalogPlugin
 * @typedef {{ fetch?: (url: string, init?: RequestInit) => Promise<Response>, base?: string, keepOff?: boolean }} FetchOptions
 *   keepOff: ensureNow stops at a plugin the user switched off, before any write, saying how to turn it on
 */

/** A failure of the connection or of annai's site, which the same try may get past later (restorePlugins). @param {PluginError} e */
const passing = (e) => Object.assign(e, { again: true });

const defaultFetch = (/** @type {string} */ url, /** @type {RequestInit | undefined} */ init) => fetch(url, init);

/**
 * Asks annai's site for a file and reads it whole, ending once nothing has come from the site for QUIET_MS (quietly, answer.js): it then
 * throws as a request that couldn't reach the site does. cache: no-cache, as the catalog and its files change under the same address.
 * @param {NonNullable<FetchOptions['fetch']>} get @param {string} url
 * @returns {Promise<{ status: number, bytes: Uint8Array | null }>} bytes: null for an answer that isn't ok, whose body isn't read
 */
const fetchWhole = (get, url) => quietly(get, url, async (res) => ({ status: res.status, bytes: res.ok ? new Uint8Array(await res.arrayBuffer()) : null }), { cache: 'no-cache' });

/** A JSON file's bytes, read as Response.json() reads them. @param {Uint8Array} bytes */
const jsonOf = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

/** A catalog entry that makes a model provider: it has abilities. A restore and the provider page install only these. @param {any} entry */
export const makesProvider = (entry) => Array.isArray(entry?.abilities) && entry.abilities.length > 0;

/**
 * words: false leaves out the catalog's words in the screens' language (Add's names), which officialPlugins otherwise reads beside
 * it once a run: a check reads them with the plugins' translations (fetchTranslations), in the same request.
 * @param {FetchOptions & { words?: boolean }} [opts] @returns {Promise<CatalogPlugin[]>}
 */
export async function officialPlugins({ fetch: get = defaultFetch, base = '', words = true } = {}) {
  // What the catalog's plugins are named on the screens, read beside it while it isn't (no extra wait in English).
  const naming = names || !words ? null : catalogWords({ fetch: get, base }).then((w) => { names = w; });
  /** @type {Awaited<ReturnType<typeof fetchWhole>>} */
  let res;
  try {
    res = await fetchWhole(get, `${base}/catalog/plugins.json`);
  } catch {
    throw passing(new PluginError('catalog', /* en */ "annai's list of plugins couldn't be loaded. Check the connection and try again.", { shown: t`annai's list of plugins couldn't be loaded. Check the connection and try again.` }));
  }
  if (!res.bytes) throw passing(new PluginError('catalog', /* en */ `annai's list of plugins couldn't be loaded (HTTP ${res.status}). Try again later.`, { shown: t`annai's list of plugins couldn't be loaded (HTTP ${res.status}). Try again later.` }));
  await naming;
  const json = jsonOf(res.bytes);
  return Array.isArray(json?.plugins) ? json.plugins : [];
}

/** @type {Awaited<ReturnType<typeof catalogWords>>} the catalog's words, once had in this run */
let names = null;
/**
 * An official plugin that isn't installed by name as the screens show it: annai's catalog's translation, once the catalog
 * has been read in this run, else its English. For one that is installed, pluginName. @param {string} id @param {string} name
 */
export const officialName = (id, name) => names?.[id]?.name ?? name;
/** The catalog's words officialPlugins read beside it (catalogWords), for shownEntry; null before, in English, or when they couldn't be had. */
export const officialWords = () => names;
/**
 * An installed plugin's name as the screens show it: annai's own from its own translation on the device (the running plugin's words, else
 * its stored ones, as Plugins shows it, running or off), any other as written. No request is made.
 * @param {PluginHost} plugins @param {any} state its record @param {string} id @param {string} name @returns {Promise<string>}
 */
export async function pluginName(plugins, state, id, name) {
  if (state?.source !== 'official') return name;
  return (plugins.shownOf(id) ?? (await plugins.words(id).catch(() => null))?.manifest)?.name ?? name;
}

/**
 * annai's catalog in a language, catalog/l10n/<tag>.json, or null: plugins, each official plugin's name, description, featured sentence
 * and keywords in it; translations, the SHA-256 of each one's words in it (catalog/l10n/<tag>/<id>.json). @param {string} tag @param {FetchOptions} [opts]
 * @returns {Promise<{ plugins?: Record<string, { name?: string, description?: string, featured?: string, keywords?: string[] }>, translations?: Record<string, string> } | null>}
 */
async function catalogIn(tag, { fetch: get = defaultFetch, base = '' } = {}) {
  try {
    const { bytes } = await fetchWhole(get, `${base}/catalog/l10n/${tag}.json`);
    const json = bytes ? jsonOf(bytes) : null;
    return json && typeof json === 'object' ? json : null;
  } catch {
    return null;
  }
}

/** The catalog's words for the screens (localization design, section 8), from catalogIn; null in English, or when they can't be had. @param {FetchOptions} [opts] */
export async function catalogWords(opts = {}) {
  if (lang() === 'en') return null;
  const json = await catalogIn(lang(), opts);
  return json?.plugins && typeof json.plugins === 'object' ? json.plugins : null;
}

/**
 * Brings annai's own installed plugins' words in a language (their packages carry none) to the hashes catalogIn lists: each one kept with
 * other bytes gets catalog/l10n/<tag>/<id>.json, kept only when it matches. English asks for nothing. It never fails: what can't be had
 * leaves the device as it is, and the next call tries again. A plugin annai's catalog stops listing words for keeps its own.
 * ids: only these plugins (an install's); skip: these keep the words they have (a check's plugins with an update waiting: their words
 * match their version). next: the language the next start opens in (nextScreens), brought too; given, words in any language but tag,
 * next and the screens' go (a check's clean-up; an install, which can't know it, drops nothing).
 * Callers name each option: never a whole env (an Update tap's holds next as a function).
 * @param {PluginHost} host
 * @param {{ fetch?: FetchOptions['fetch'], base?: string, tag?: string, next?: string, ids?: string[], skip?: string[] }} [opts]
 */
export async function fetchTranslations(host, { fetch: get = defaultFetch, base = '', tag = lang(), next, ids, skip = [] } = {}) {
  try {
    const state = await host.installed();
    const own = Object.keys(state).filter((id) => state[id]?.source === 'official' && (!ids || ids.includes(id)));
    if (!own.length) return;
    const lists = await Promise.all([...new Set([tag, next ?? tag])].filter((x) => x !== 'en').map(async (x) => /** @type {const} */ ([x, await catalogIn(x, { fetch: get, base })])));
    // Add's words for this run too, so it doesn't ask again.
    for (const [x, json] of lists) if (x === lang() && json?.plugins && typeof json.plugins === 'object') names = json.plugins;
    await Promise.all(own.map(async (id) => {
      try {
        const kept = await host.translations(id);
        /** @type {Map<string, Uint8Array | null>} */
        const changes = new Map(next === undefined ? [] : Object.keys(kept).filter((x) => ![tag, next, lang()].includes(x)).map((x) => [x, null]));
        for (const [x, json] of lists) {
          const want = json?.translations?.[id];
          if (typeof want !== 'string' || kept[x] === want || (kept[x] && skip.includes(id))) continue;
          const { bytes } = await fetchWhole(get, /* en */ `${base}/catalog/l10n/${x}/${encodeURIComponent(id)}.json`);
          if (bytes && (await sha256Hex(bytes)) === want) changes.set(x, bytes);
        }
        if (changes.size) await host.keepTranslations(id, changes);
      } catch {
        // this one stays as it is until the next call
      }
    }));
  } catch {
    // the device keeps what it has
  }
}

/**
 * A catalog entry as the screens show it, keywords added; lang: its words' language. @template {{ id: string, keywords: string[] }} E
 * @param {E} entry @param {Awaited<ReturnType<typeof catalogWords>>} words @returns {E & { lang: string }}
 */
export function shownEntry(entry, words) {
  const w = words?.[entry.id];
  return w ? { ...entry, ...w, keywords: [...new Set([...entry.keywords, ...(w.keywords ?? [])])], lang: lang() } : { ...entry, lang: 'en' };
}

/** How many of an official plugin's files are fetched at once (PDF pages has 29). */
export const DOWNLOADS_AT_ONCE = 6;

/**
 * Downloads one official plugin and checks every file against the catalog, DOWNLOADS_AT_ONCE at a time; nothing is returned
 * unless all of them match. The first failure is the one thrown, once the requests already running have settled, and no new
 * one starts after it. The files come back in the catalog's order.
 * @param {CatalogPlugin} entry @param {FetchOptions} [opts] @returns {Promise<Map<string, Uint8Array>>}
 */
export async function download(entry, { fetch: get = defaultFetch, base = '' } = {}) {
  const names = Object.keys(entry.files);
  /** @type {Map<string, Uint8Array>} */
  const got = new Map();
  /** @type {unknown} */
  let failed = null;
  let next = 0;
  /** @param {string} name */
  const one = async (name) => {
    const url = /* en */ `${base}/plugins-official/${encodeURIComponent(entry.id)}/${name.split('/').map(encodeURIComponent).join('/')}`;
    /** @type {Awaited<ReturnType<typeof fetchWhole>>} */
    let res;
    try {
      res = await fetchWhole(get, url);
    } catch {
      throw passing(new PluginError(entry.id, /* en */ "couldn't be downloaded. Check the connection and try again.", { shown: t`The plugin couldn't be downloaded. Check the connection and try again.` }));
    }
    const { bytes } = res;
    if (!bytes) throw passing(new PluginError(entry.id, /* en */ `couldn't be downloaded (${name}: HTTP ${res.status}). Try again later.`, { shown: t`The plugin couldn't be downloaded (${name}: HTTP ${res.status}). Try again later.` }));
    if ((await sha256Hex(bytes)) !== entry.files[name]) throw new PluginError(entry.id, /* en */ `wasn't installed: ${name} doesn't match annai's catalog`, { shown: t`The plugin wasn't installed: ${name} doesn't match annai's catalog.` });
    got.set(name, bytes);
  };
  const worker = async () => {
    while (!failed && next < names.length) {
      try {
        await one(names[next++]);
      } catch (e) {
        failed ??= e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(DOWNLOADS_AT_ONCE, names.length) }, worker));
  if (failed) throw failed;
  return new Map(names.map((n) => [n, /** @type {Uint8Array} */ (got.get(n))]));
}

/** A tap turns on a plugin switched off, by the user or after errors, to stay on. @param {PluginHost} host @param {string} id */
const startOrTurnOn = async (host, id) => (await host.installed())[id]?.enabled === false || host.registry.isDisabled(id) ? host.setEnabled(id, true) : host.start(id);

/** Downloads, checks and installs one official plugin, then starts it, or turns it on at the user's tap. @param {PluginHost} host @param {CatalogPlugin} entry @param {FetchOptions} [opts] */
export async function installOfficial(host, entry, opts = {}) {
  await host.install(await download(entry, opts), { source: 'official' });
  await fetchTranslations(host, { fetch: opts.fetch, base: opts.base, ids: [entry.id] });
  await startOrTurnOn(host, entry.id);
}

/**
 * Official plugins that annai's catalog has another version of (spec §5.3). They are offered;
 * nothing changes until the user accepts. Plugins installed from a file aren't checked.
 * @param {PluginHost} host @param {FetchOptions} [opts]
 * @returns {Promise<{ id: string, name: string, installed: string, available: string, entry: CatalogPlugin, from?: string }[]>} from: the fingerprint of the install it was found against
 */
export async function officialUpdates(host, opts = {}) {
  const state = await host.installed();
  /** @type {{ id: string, name: string, installed: string, available: string, entry: CatalogPlugin, from?: string }[]} */
  const out = [];
  for (const p of await officialPlugins({ ...opts, words: false })) {
    const s = state[p.id];
    if (s?.source !== 'official') continue;
    // Official means matching the catalog: a changed copy is offered the catalog's files, whatever its version.
    if (s.version !== p.version || !(await host.verifyOfficial(p.id, p))) out.push({ id: p.id, name: p.name, installed: s.version, available: p.version, entry: p, from: s.fingerprint });
  }
  return out;
}

/**
 * Installs the catalog's version of an official plugin the user chose to update, keeping their on/off choice. What it requires is installed
 * first (spec §5.3). New code that replaces code already running starts with the next start of annai.
 * @param {PluginHost} host @param {CatalogPlugin} entry @param {FetchOptions} [opts] @returns {ReturnType<typeof startUpdated>}
 */
export async function updateOfficial(host, entry, opts = {}) {
  // One that is the catalog's already, as what an earlier update in the same tap required is, needs no download that a lost connection could fail.
  if (await host.verifyOfficial(entry.id, entry)) return startUpdated(host, entry.id, entry.requires);
  const files = await download(entry, opts);
  // Update is the user's tap: a requirement annai switched off after errors may start again (spec §5.5).
  if (entry.requires?.length) await installRequirements(host, entry.requires, { ...opts, tap: true }, { who: entry.name, id: entry.id });
  await host.install(files, { source: 'official' });
  await fetchTranslations(host, { fetch: opts.fetch, base: opts.base, ids: [entry.id] });
  return startUpdated(host, entry.id, entry.requires);
}

/** The type ids of a kind that running plugins provide. @param {import('../registry.js').Registry} registry @param {string} kind */
const provided = (registry, kind) => new Set(registry.list(kind).map((/** @type {any} */ t) => t.type));

/**
 * Whether annai's own (a built-in, or an official plugin) provides a type now: a third party's by that name
 * doesn't keep annai's own out. @param {PluginHost} host @param {string} kind @param {string} type
 */
export async function ownProvides(host, kind, type) {
  const owner = host.registry.owner(kind, type)?.pluginId;
  return Boolean(owner && (host.builtins.has(owner) || (await host.installed())[owner]?.source === 'official'));
}

/** Makes an endpoint type available (see ensureProvided). @param {PluginHost} host @param {string} type @param {FetchOptions} [opts] */
export function ensureType(host, type, opts = {}) {
  return ensureProvided(host, 'endpoint-type', type, opts);
}

/**
 * Makes a type of a kind ("endpoint-type", "storage-type") available. Nothing to do when annai's own
 * provides it. Otherwise it starts the installed official plugin that provides it, or installs the
 * catalog's version (spec §5.3); a third party's serves when annai has none, or its catalog can't be had.
 * @param {PluginHost} host @param {string} kind @param {string} type @param {FetchOptions} [opts]
 */
export async function ensureProvided(host, kind, type, opts = {}) {
  if (await ownProvides(host, kind, type)) return;
  // Two callers at once share one install: a second install would stop the plugin the first one started.
  const running = inFlight.get(host) ?? new Map();
  inFlight.set(host, running);
  const key = `${kind} ${type}`;
  const had = running.get(key);
  if (had) return had;
  const work = ensureNow(host, kind, type, opts).finally(() => running.delete(key));
  running.set(key, work);
  return work;
}

/** Installs or starts what provides a type, once per host, kind and type at a time. @type {WeakMap<PluginHost, Map<string, Promise<void>>>} */
const inFlight = new WeakMap();

/** A keepOff tap doesn't switch on annai's own plugin that the user turned off: the words say how. @param {PluginHost} host @param {any} state its record @param {string} id @param {string} en its English name */
async function turnedOff(host, state, id, en) {
  const name = await pluginName(host, state, id, en);
  return new PluginError(id, /* en */ `${en}, which is turned off, isn't switched on by this. ${TURN_ON}`, { shown: sentences(t`${name}, which is turned off, isn't switched on by this.`, turnOnShown()) });
}

/** @param {PluginHost} host @param {string} kind @param {string} type @param {FetchOptions} opts */
async function ensureNow(host, kind, type, opts) {
  // Only annai's own names (official-names.js, from its catalog; never a third party's, Registry.owner) need the catalog: for any other, one that can't be had is skipped.
  const shipped = /** @type {Record<string, Record<string, string>>} */ (OFFICIAL_NAMES)[kind];
  const own = shipped && Object.hasOwn(shipped, type) ? shipped[type] : undefined;
  if (own && opts.keepOff) {
    // On the device, and Settings → Plugins turns it on offline too: no catalog needed.
    const state = (await host.installed())[own];
    if (state?.source === 'official' && !state.enabled) throw await turnedOff(host, state, own, state.name);
  }
  const theirs = provided(host.registry, kind).has(type);
  const entry = (await officialPlugins(opts).catch((e) => { if (own) throw e; return []; })).find((p) => p.provides?.[kind]?.includes(type));
  if (!entry && theirs) return;
  if (!entry) {
    /* en */
    if (kind === 'storage-type') throw new PluginError(type, "isn't a kind of backup place annai knows. Install a plugin that provides it, or, if it's installed, look at it in Settings → Plugins.", { shown: t`It isn't a kind of backup place annai knows. Install a plugin that provides it, or, if it's installed, look at it in Settings → Plugins.` });
    /* en */
    throw new PluginError(type, "isn't an endpoint type annai knows. Install a plugin that provides it, or, if it's installed, look at it in Settings → Plugins.", { shown: t`It isn't an endpoint type annai knows. Install a plugin that provides it, or, if it's installed, look at it in Settings → Plugins.` });
  }
  const state = (await host.installed())[entry.id];
  // A package from elsewhere with annai's own id is neither used nor overwritten.
  if (state && state.source !== 'official') throw new PluginError(entry.id, NOT_OWN, { shown: notOwnShown() });
  // A tap turns a switched-off plugin on (§5.5); keepOff stops one the user turned off, before any write.
  if (state && !state.enabled && opts.keepOff) throw await turnedOff(host, state, entry.id, entry.name);
  // Only files that match the catalog run as an official plugin; anything else, such as a copy a
  // restored backup brought, is fetched again from annai and checked (spec §5.3).
  if (state && state.version === entry.version && (await host.verifyOfficial(entry.id, entry))) await startOrTurnOn(host, entry.id);
  else await installOfficial(host, entry, opts);
  if (!provided(host.registry, kind).has(type)) {
    /* en */
    if (kind === 'storage-type') throw new PluginError(entry.id, `didn't provide a kind of backup place ${type}`, { shown: t`The plugin didn't provide a kind of backup place ${type}.` });
    /* en */
    throw new PluginError(entry.id, `didn't provide an endpoint type ${type}`, { shown: t`The plugin didn't provide an endpoint type ${type}.` });
  }
}

/**
 * The types of a kind annai's catalog offers, each with the name of the plugin that brings it, in the screens' words.
 * @param {string} kind @param {FetchOptions} [opts] @returns {Promise<{ type: string, name: string }[]>}
 */
export async function offeredTypes(kind, opts = {}) {
  return (await officialPlugins(opts)).flatMap((p) => (p.provides?.[kind] ?? []).map((type) => ({ type, name: officialName(p.id, p.name) })));
}

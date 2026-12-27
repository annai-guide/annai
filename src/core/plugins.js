import { MANIFEST_FILE, checkManifest, inspectPackage, skillManifest, skillFolder, addedParts, originsOf, wordsOf, translationFor } from './packages.js';
import { parseSkill, SKILL_FILE } from './skills.js';
import { forget, forgetWith } from './forget.js';
import { checkSlot, checkCardType, checkComponent, checkScreen, checkTheme, COMPONENTS } from './ui-slots.js';
import { normPath } from './paths.js';
import { ME, SYS, SYS_PLUGINS, SYS_SETTINGS } from './scopes.js';
import { tracedFetch, withoutSecrets, withoutSecretsIn, shownWithoutSecrets } from './agent/net.js';
import { addressParts, KEY_BLANK } from './address.js';
import { ending } from './answer.js';
import { sendMs } from './llm/uploads.js';
import { record } from './agent/log.js';
import { readAppSettings, updateAppSettings, lastAppSettings, APP } from './settings.js';
import { logEvent } from './events.js';
import { ZipReader, ZipWriter } from './zip.js';
import { xmlElements, xmlText } from './xml.js';
import { TargetError, checkStorageType, backupFileName, parseBackupFileName, readAnswer } from './storage-types.js';
import { PluginError, TAKEN, NOT_OWN, KEYED, NAMED, isPluginBug, compareRanks, takenShown, notOwnShown, restartNeeded } from './registry.js';
import { t, plural, lang, dir, wordsOver } from './l10n.js';
import { num, size, list, sentences } from './intl.js';
import { ProviderError, errorFromResponse } from './llm/contract.js';
import { sse } from './llm/sse.js';
import { parsePartialJSON } from './llm/partial-json.js';
import { retry } from './llm/retry.js';
import { checkTool, normalize, TALK, ALWAYS_ON } from './agent/tools.js';
import { tsv } from './tsv.js';
import { orderSearch, searchOffIn, trusted } from './web-search.js';
import { mergePatch, diffPatch } from './patch.js';
import { addressProblem, addressShown } from './llm/provider-desc.js';
import { checkSetup } from './llm/setup.js';
import { readConfig, providersGone } from './llm/config.js';
import { catalogFacts } from './catalog-facts.js';
import { toBase64, fromBase64 } from './bytes.js';
import { OFFICIAL_NAMES } from './official-names.js';
import { g711 } from './voice/g711.js';
import { encodeWav, pcm16 } from './voice/pcm.js';
import { thrownWords } from './errors.js';

/** @typedef {import('./registry.js').Registry} Registry @typedef {import('./workspace.js').Workspace} Workspace */

export { MANIFEST_FILE, PLUGIN_MAX_BYTES, PLUGIN_MANIFEST_SCHEMA } from './packages.js';
export { isPluginBug } from './registry.js';
/**
 * How long a plugin's start (its module's load, then activate()) may take before annai gives up on it: a start that waits on something that doesn't
 * come must not hold annai's start. A load or activate() that loops without yielding holds the page all the same: no limit can end code that runs on
 * the page's own thread (docs/plugins.md, "The entry module").
 */
export const START_TIMEOUT = 10_000;
const STATE = '/installed.json';
/** Where a package's translations are, inside it: l10n/<tag>.json. */
const WORDS = 'l10n/';
/** A package's secret holding the address it came from, keys and all; annai's alone, as a plugin's are plugin:<id>:…. @param {string} id */
const ADDRESS = (id) => /* en */ `package:${id}:address`;
/** A plugin's settings file in sys:settings (spec §5.4). @param {string} id */
const SETTINGS = (id) => /* en */ `/plugin-settings/${id}.json`;
/** An address as installed.json keeps it («key» for each key) and its keys, for the package's secret; one annai can't read stays as it is. @param {string | undefined} url */
function addressOf(url) {
  try {
    const p = url && addressParts(url);
    if (p && p.keys.length) return p;
  } catch {
    // as it is
  }
  return { shown: url || undefined, keys: /** @type {string[]} */ ([]) };
}
/** What a plugin keeps, gone in the transaction t: its secrets (the address it came from too) and its settings file with its history. @param {import('./types.js').Tx} t @param {string} id */
async function forgetOwn(t, id) {
  for (const s of await t.listSecretIds()) if (s.startsWith(`plugin:${id}:`) || s === ADDRESS(id)) await t.deleteSecret(s);
  const isSettings = (/** @type {string} */ p) => p === SETTINGS(id);
  return (await forgetWith(t, SYS_SETTINGS, { files: isSettings, history: isSettings })).bytes;
}
/** Built-ins whose secrets are no settings: the MCP client's are its servers', which their own screen removes (spec §5.1). */
const NO_RESET = new Set(['mcp']);
/** What a settings schema gives a key nothing is saved for: its default, writeOnly ones aside (they are secrets). @param {any} schema */
function defaultsOf(schema) {
  const props = schema?.properties && typeof schema.properties === 'object' ? schema.properties : {};
  return structuredClone(Object.fromEntries(Object.entries(props).filter(([, p]) => p?.default !== undefined && !p.writeOnly).map(([k, p]) => [k, p.default])));
}
/** What docs/plugins.md offers of a picture or a document in a tool's result: its type, and its data or its hash. @param {any} m */
const mediaOf = (m) => (m && typeof m === 'object' ? Object.fromEntries(['mediaType', 'data', 'hash'].filter((k) => m[k] !== undefined).map((k) => [k, m[k]])) : m);
/** Shared helpers every plugin gets (spec §5.4, §9.1). */
const HELPERS = Object.freeze({ sse, parsePartialJSON, ProviderError, errorFromResponse, retry, tsv, mergePatch, TargetError, zip: Object.freeze({ ZipReader, ZipWriter }),
  backupFiles: Object.freeze({ name: backupFileName, parse: parseBackupFileName }), xml: Object.freeze({ elements: xmlElements, text: xmlText }), readAnswer, addressProblem, addressShown,
  base64: Object.freeze({ encode: toBase64, decode: fromBase64 }), g711, wav: Object.freeze({ encode: encodeWav, decode: pcm16 }) });
/** annai.l10n's formats, as annai's own: those official plugins use (docs/plugins.md); more on request. */
const FORMATS = Object.freeze({ num, size, list, sentences });

/** The kinds annai.register refuses, with the call each goes through. @type {Record<string, string>} */
/* en */ const OWN_CALL = { tool: 'annai.tools.register', 'endpoint-type': 'annai.providers.register', 'storage-type': 'annai.storage.register', schema: 'annai.schemas.register',
  hook: 'annai.hooks.on', provider: "the manifest's provider", 'provider-setup': 'annai.providers.setup' };

/** A name as it is compared with annai's and the built-ins': case, spaces, width and invisible characters aside. @param {string} t */
const plain = (t) => String(t).normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, '').toLowerCase();
/**
 * A package's name as its rows show it: with its id when it is written as annai's or a built-in's as they are named now (own,
 * plain), as one named in another language of the screens is. lookalike tells ownerName the id is there already.
 * @param {string} name @param {string} id @param {Set<string>} own
 */
const shownName = (name, id, own) => (own.has(plain(name)) ? { name: `${name} (${id})`, lookalike: true } : { name });
/** A state record's kind: a bare skill, or a plugin (every record from before milestone 8). @param {any} s @returns {'skill' | 'plugin'} */
const kindOfState = (s) => (s?.kind === 'skill' ? 'skill' : 'plugin');
/** Where a package came from, read the same way for records from before milestone 8, whose source was the file's name. @param {any} s */
function sourceOf(s) {
  if (s?.source === 'official' || s?.source === 'url' || s?.source === 'file') return { source: s.source, file: s.file, url: s.url };
  return { source: 'file', file: typeof s?.source === 'string' && s.source ? s.source : undefined, url: undefined };
}

/**
 * Installs, starts and stops plugins (spec §5). Installed plugin files live
 * in the sys:plugins scope under /<id>/…; the service worker serves them at
 * /plugins/<id>/… so they load as ordinary same-origin modules.
 */
export class PluginHost {
  /** @type {Map<string, { manifest: any, builtin: boolean, dispose: () => void }>} */
  active = new Map();
  /** @type {Map<string, any>} built-in manifests by id */
  builtins = new Map();
  /**
   * Plugins whose code was imported in this session, with the fingerprint of the files it came from. The
   * browser keeps a module by its URL until annai restarts, so those bytes are what runs.
   * @type {Map<string, string | undefined>}
   */
  #loaded = new Map();
  /** Plugins installed with other files than the ones whose code ran: only a restart runs the new code. */
  #stale = new Set();
  /** @type {{ llm?: any, agent?: any, notices?: any, fetch?: any }} what plugins reach through annai once the app has it */
  #services = {};
  /** @type {Map<string, Promise<void>>} plugins starting now, so a second start waits instead of activating twice */
  #starting = new Map();
  /** @type {Map<string, Promise<void>>} the end of each plugin's last start given up at its limit (#inTime), its cleanup called */
  #late = new Map();
  /**
   * @type {Map<string, { over: boolean }>} each installed plugin's last start's run, made in start() and handed to #start and its #api; a built-in's is
   * made in addBuiltin and not kept (a built-in never stops)
   */
  #runs = new Map();
  /**
   * @type {Set<string>} ids being removed: uninstall() adds one first and takes it out if it fails; else install() does. Such a plugin doesn't start (#startNow) or reset
   * (reset()), its record and kept translations take no more writes (#updateState, keepTranslations), and its settings.set, secrets.set and events.append to the system log
   * write nothing (#api)
   */
  #removing = new Set();
  /** @type {Map<string, ReturnType<typeof wordsOf>>} each running plugin's words for the screens */
  #words = new Map();
  /** @type {Record<string, any>} installed.json as last read, for ranks */
  #known = {};
  /** @type {Record<string, string>} the user's choices of who owns a name, "<kind>:<name>" → plugin id (app settings' uses) */
  #uses = {};
  /** Who owns a name: ranks (built-ins in the order annai starts them), the user's choices, annai's own names. @type {import('./registry.js').Rules} */
  #rules = {
    rank: (id) => (this.builtins.has(id) ? [0, [...this.builtins.keys()].indexOf(id), id] : [this.#known[id]?.source === 'official' ? 1 : 2, Number(this.#known[id]?.installed ?? 0), id]),
    choice: (kind, name) => this.#uses[`${kind}:${name}`],
    reserved: (kind, name) => {
      if (kind === 'tool' && [...TALK, ...ALWAYS_ON, ...(this.#services.agent?.loopTools?.() ?? []).map((/** @type {any} */ t) => t.name)].includes(name)) return 'only';
      return (kind === 'ui:component' && COMPONENTS.includes(name)) || [...this.builtins.values()].some((m) => m.provides?.[kind]?.includes(name)) ? 'own' : null;
    },
    // Installed, or in the catalog this annai shipped with: a keyed name of annai's is never a third party's, even before it is installed.
    official: (kind, name) => Object.keys(this.#known).find((id) => this.#known[id]?.source === 'official' && [this.#known[id].provides?.[kind]].flat().includes(name))
      ?? /** @type {Record<string, Record<string, string>>} */ (OFFICIAL_NAMES)[kind]?.[name],
  };

  /**
   * @param {{ registry: Registry, workspace: Workspace, importModule?: (url: string) => Promise<any>,
   *   pluginUrl?: (id: string, file: string) => string, startTimeout?: number }} deps
   */
  constructor({ registry, workspace, importModule = (url) => import(url), pluginUrl = (id, file) => `/plugins/${encodeURIComponent(id)}/${file}`,
    startTimeout = START_TIMEOUT }) {
    this.registry = registry;
    this.ws = workspace;
    this.importModule = importModule;
    this.pluginUrl = pluginUrl;
    this.startTimeout = startTimeout;
    registry.setRules(this.#rules);
    // Switched off after repeated errors (spec §5.5): an installed plugin is stopped too, so its timers and requests end
    // with its cleanup; Turn on starts it again. A built-in can only start with annai, so it stays as it is.
    registry.onDisabled(({ pluginId }) => {
      if (!this.builtins.has(pluginId)) this.stop(pluginId).catch(() => {});
    });
  }

  /** Starts a plugin that ships with the app. @param {string} moduleUrl */
  async addBuiltin(moduleUrl) {
    const mod = await this.importModule(moduleUrl);
    checkManifest(mod.manifest);
    this.builtins.set(mod.manifest.id, mod.manifest);
    await this.#start(mod.manifest, () => mod, true, { over: false });
    return mod.manifest;
  }

  /**
   * Each installed package's record, by id. kind: 'skill' for a bare skill (absent before milestone 8: a plugin); source: 'official', 'url'
   * or 'file' (before milestone 8, the file's name); skills: the skill names it claims; tools: its tools' names as of its last start;
   * origins: where its provider sends keys, as installed; provides: what its manifest provides.
   * @returns {Promise<Record<string, { version: string, name: string, enabled: boolean, installed: number, source: string, kind?: string,
   *   file?: string, url?: string, fingerprint?: string, skills?: string[], tools?: string[], origins?: string[], provides?: Record<string, string[]> }>>}
   */
  async installed() {
    return (this.#known = (await this.ws.readJSON(SYS_PLUGINS, STATE)) ?? {});
  }

  /**
   * Reads a package and checks that it can be installed here (spec §5.2, choice 1): not one of annai's
   * own ids, not a package of the other kind. A skill name Shiori already has is no reason to refuse:
   * the skill isn't used until the user chooses it. previous: the installed version this package would replace, and where it came from.
   * @param {Map<string, Uint8Array>} files
   * @returns {Promise<import('./packages.js').Package & { previous: { version: string, kind: string, added: import('./packages.js').Added, from: { source: string, file?: string, url?: string } } | null }>}
   */
  async inspect(files) {
    const pkg = await inspectPackage(files);
    const id = pkg.id;
    if (this.builtins.has(id)) {
      /* en */
      if (pkg.kind === 'skill') throw new PluginError(id, "is a name annai uses for one of its own parts, so a skill can't have it.", { shown: t`"${id}" is a name annai uses for one of its own parts, so a skill can't have it.` });
      throw new PluginError(id, /* en */ 'has the same id as a plugin built into annai', { shown: t`It has the same id as a plugin built into annai.` });
    }
    // A name written as annai's, or a built-in's (look-alikes show their ids).
    if ([/* en */ 'annai', ...[...this.builtins.values()].map((m) => m.name)].some((n) => plain(n) === plain(pkg.name))) {
      throw new PluginError(id, /* en */ `its name, "${pkg.name}", is annai's own name, or the name of one of its parts. Ask its author to rename it.`, { shown: t`Its name, "${pkg.name}", is annai's own name, or the name of one of its parts. Ask its author to rename it.` });
    }
    // Nor is one from elsewhere by annai: its own plugins name no author.
    if (plain(pkg.author ?? '') === 'annai') throw new PluginError(id, /* en */ "says annai made it, but annai didn't. Ask its author to give their own name.", { shown: t`It says annai made it, but annai didn't. Ask its author to give their own name.` });
    const had = (await this.installed())[id];
    if (had && kindOfState(had) !== pkg.kind) {
      /* en */
      const en = `is installed already as a ${kindOfState(had)}. Remove it first.`;
      throw new PluginError(id, en, { shown: kindOfState(had) === 'skill' ? t`A skill with this id is installed already. Remove it first.` : t`A plugin with this id is installed already. Remove it first.` });
    }
    return { ...pkg, previous: had ? { version: String(had.version ?? ''), kind: kindOfState(had), added: addedParts(await this.installedParts(id), pkg), from: sourceOf(had) } : null };
  }

  /**
   * What an installed package has, read from its stored files (its record may be older than this):
   * code or not, its skills' and personalities' names, and the origins its provider sends keys to, as
   * kept with its record when it was installed (what the user agreed to). A package that can't be read
   * has nothing, so anything a new version brings counts as new.
   * @param {string} id @returns {Promise<import('./packages.js').Parts>}
   */
  async installedParts(id) {
    /** @type {import('./packages.js').Parts} */
    const none = { code: false, skills: [], personalities: [], origins: [] };
    const s = (await this.installed())[id];
    if (!s) return none;
    if (kindOfState(s) === 'skill') return { ...none, skills: [id] };
    try {
      const m = await this.#stored(id);
      const skills = await this.#skillNames(id);
      const personalities = (Array.isArray(m.personalities) ? m.personalities : []).map((p) => String(p).split('/').pop()?.replace(/\.md$/, '') ?? '');
      const origins = Array.isArray(s.origins) ? s.origins.map(String) : originsOf(m);
      return { code: Boolean(m.entry), skills, personalities, origins };
    } catch {
      return none;
    }
  }

  /** The skill names an installed package has, read from its stored files; a broken package has none. @param {string} id */
  async #skillNames(id) {
    if (kindOfState(this.#known[id]) === 'skill') return [id];
    /** @type {string[]} */
    const names = [];
    try {
      const m = await this.ws.readJSON(SYS_PLUGINS, `/${id}/${MANIFEST_FILE}`);
      for (const f of Array.isArray(m?.skills) ? m.skills : []) {
        const folder = skillFolder(String(f));
        const t = await this.ws.readText(SYS_PLUGINS, `/${id}/${folder ? `${folder}/` : ''}${SKILL_FILE}`);
        if (t !== undefined) names.push(parseSkill(t).name);
      }
    } catch {
      // a broken package has none; it won't start anyway
    }
    return names;
  }

  /** The user's choice of who owns a name (app settings' uses), or null to undo it. @param {string} kind @param {string} name @param {string | null} pluginId */
  async choose(kind, name, pluginId) {
    if (pluginId && !this.registry.choosable(kind, name)) {
      /* en */
      if (KEYED.has(kind)) throw new PluginError(pluginId, `${name} is handed the keys you give it, so the one used is annai's own, else the one installed first.`, { shown: t`${name} is handed the keys you give it, so the one used is annai's own, else the one installed first.` });
      /* en */
      throw new PluginError(pluginId, `${name} is annai's own, so no plugin replaces it.`, { shown: t`${name} is annai's own, so no plugin replaces it.` });
    }
    await updateAppSettings(this.ws, { uses: { [`${kind}:${name}`]: pluginId } });
    this.#uses = (await readAppSettings(this.ws)).uses ?? {};
    this.registry.setRules(this.#rules); // owners change: screens draw again
  }

  /**
   * Installs (or replaces) a package from its files, e.g. an unzipped one. Everything is checked
   * first, then written in one transaction (its files, record and address's secret, and with fresh what the installed one kept, the
   * providers made from it among it):
   * all or nothing, so a write that fails leaves the one installed as it was (running, if it was). A package's old versions go once
   * written (choice 3): an install replaces its files outright, and their space comes back.
   * annai's own plugin's translations are no files of its package: they come from its catalog (fetchTranslations), so what is
   * kept under l10n/ stays, and files under l10n/ handed to it are left out.
   * @param {Map<string, Uint8Array>} files
   * @param {{ source?: 'file' | 'url' | 'official', file?: string, url?: string, fresh?: boolean }} [opts]
   */
  async install(files, { source = 'file', file, url, fresh = false } = {}) {
    const own = source === 'official';
    if (own) files = new Map([...files].filter(([name]) => !name.startsWith(WORDS)));
    const pkg = await this.inspect(files);
    const id = pkg.id;
    /** @type {Map<string, Uint8Array>} */
    const toWrite = new Map([...pkg.files].map(([rel, bytes]) => [`/${id}/${rel}`, bytes]));
    await this.#settled(id);
    const state = await this.installed();
    const before = state[id];
    // annai's own plugin keeps its name: a package from elsewhere never replaces it, nor annai's one from elsewhere.
    if (before?.source === 'official' && source !== 'official') throw new PluginError(id, TAKEN, { shown: takenShown() });
    if (before && before.source !== 'official' && source === 'official') throw new PluginError(id, NOT_OWN, { shown: notOwnShown() });
    // An address's keys go to the package's secret, in the same transaction; installed.json and the log keep it with «key» in their places.
    const { shown, keys } = addressOf(url);
    const record = {
      // A new version of one that is off stays off; it keeps when it was first installed, its rank.
      version: pkg.version, name: pkg.name, kind: pkg.kind, enabled: before ? before.enabled !== false : true, installed: before?.installed ?? this.ws.now(), source, fingerprint: pkg.fingerprint, skills: pkg.skills.map((x) => x.name),
      // Where its provider sends keys, as agreed to now: an update is compared with this.
      ...(pkg.provider || pkg.search ? { origins: originsOf(pkg.manifest) } : {}), provides: pkg.manifest.provides ?? {},
      ...(file ? { file } : {}), ...(shown ? { url: shown } : {}), ...(before?.tools ? { tools: before.tools } : {}),
    };
    const gone = (await this.ws.list(SYS_PLUGINS, `/${id}/`)).filter((f) => !toWrite.has(f.path) && !(own && f.path.startsWith(`/${id}/${WORDS}`)));
    // The record is a patch merged in installed.json's lock: another plugin's change since the read stays.
    const uses = fresh ? Object.entries((await readAppSettings(this.ws)).uses ?? {}).filter(([, v]) => v === id).map(([k]) => [k, null]) : [];
    const opts = { author: 'system' };
    const had = fresh ? await this.saved(id) : null;
    // The providers made from the one replaced are what it kept too: they go as Remove takes them, each with its key.
    const made = fresh ? Object.values((await readConfig(this.ws)).providers).filter((p) => p.plugin === id).map((p) => p.id) : [];
    const providers = made.length ? await providersGone(this.ws, made) : null;
    const cleared = await this.ws.writeAcross([
      ...gone.map((f) => ({ scope: SYS_PLUGINS, path: f.path, content: null, opts })),
      ...[...toWrite].map(([path, bytes]) => ({ scope: SYS_PLUGINS, path, content: bytes, opts })),
      { scope: SYS_PLUGINS, path: STATE, patch: { [id]: diffPatch(before ?? {}, record) }, opts },
      ...(uses.length ? [{ scope: SYS_SETTINGS, path: APP, patch: { uses: Object.fromEntries(uses) }, opts }] : []),
      ...(providers?.writes ?? []),
    ], { stores: ['secrets'], inTx: async (t) => {
      const bytes = fresh ? await forgetOwn(t, id) : 0;
      await providers?.inTx(t);
      await (keys.length ? t.putSecret(ADDRESS(id), { address: url, keys }) : t.deleteSecret(ADDRESS(id)));
      return bytes;
    } });
    this.#known[id] = record;
    if (fresh) {
      this.#uses = (await readAppSettings(this.ws)).uses ?? {};
      this.registry.setRules(this.#rules);
    }
    // Stopped once written: a failed write leaves it as it was.
    this.#removing.delete(id);
    await this.stop(id);
    // If this fails, the old versions only take space until the next install or removal.
    await forget(this.ws.store, SYS_PLUGINS, { history: (p) => p.startsWith(`/${id}/`) }).catch(() => {});
    if (had) await this.#logReset(id, had, cleared ?? 0);
    await logEvent(this.ws.store, SYS, {
      type: before ? 'plugin.update' : 'plugin.install', actor: 'system',
      data: { plugin: id, name: pkg.name, version: pkg.version, kind: pkg.kind, from: source, ...(shown ? { url: shown } : {}) },
    }).catch(() => {});
    // Files other than the ones whose code ran need a restart; the same ones again (removed, then added back) start at once. So does a
    // third party's package without code over one whose code ran: only a restart ends what that code began.
    if (this.#loaded.has(id) && this.#loaded.get(id) !== pkg.fingerprint && (pkg.code || before?.source !== 'official')) this.#stale.add(id);
    else this.#stale.delete(id);
    return pkg.manifest;
  }

  /**
   * The address a package installed from one came from, keys and all, or null (it throws if the keys are lost): the one kept in its secret where
   * it is the one the screens show, its keys aside. One an older annai kept raw in
   * installed.json moves into its secret now, and the old versions of installed.json, which held it, are forgotten.
   * @param {string} id @returns {Promise<string | null>}
   */
  async address(id) {
    const s = (await this.installed())[id];
    if (s?.source !== 'url' || typeof s.url !== 'string') return null;
    const shownUrl = s.url;
    const kept = await this.ws.store.tx(['secrets'], 'readwrite', async (/** @type {any} */ t) => {
      const isShown = (/** @type {any} */ x) => typeof x?.address === 'string' && addressOf(x.address).shown === shownUrl;
      const now = await t.getSecret(ADDRESS(id));
      if (isShown(now)) return now.address;
      // Kept among the plugin's own by an older annai (or a backup from then): moved when it is surely annai's.
      /* en */ const old = await t.getSecret(`plugin:${id}:address`);
      if (!shownUrl.includes(KEY_BLANK) || !isShown(old) || !Array.isArray(old.keys) || !old.keys.every((k) => typeof k === 'string')) return null;
      await t.putSecret(ADDRESS(id), { address: old.address, keys: old.keys });
      /* en */ await t.deleteSecret(`plugin:${id}:address`);
      return old.address;
    });
    if (kept) return kept;
    // Its keys are lost (no secret, «key» still shown): no address to look at, none to keep.
    if (shownUrl.includes(KEY_BLANK)) throw new PluginError(id, /* en */ "has no address to look at: its key isn't kept on this phone", { shown: t`The key in its address isn't kept on this phone. Install it again from its address.` });
    const { shown, keys } = addressOf(shownUrl);
    if (keys.length) {
      await this.ws.store.tx(['secrets'], 'readwrite', (/** @type {any} */ t) => t.putSecret(ADDRESS(id), { address: shownUrl, keys }));
      await this.#updateState(id, { url: shown });
      await forget(this.ws.store, SYS_PLUGINS, { history: (p) => p === STATE });
    }
    return shownUrl;
  }

  /**
   * Whether a plugin's stored files are exactly the ones annai's catalog lists for it (spec §5.3:
   * official plugins are checked against the catalog's SHA-256s). A copy that came any other way,
   * such as a restored backup's, isn't official until it matches. Its translations (l10n/) are not its package: they never count.
   * @param {string} id @param {{ files: Record<string, string> }} entry
   */
  async verifyOfficial(id, entry) {
    const stored = (await this.ws.list(SYS_PLUGINS, `/${id}/`)).filter((f) => !f.path.startsWith(`/${id}/${WORDS}`));
    const want = Object.entries(entry.files ?? {});
    if (stored.length !== want.length) return false;
    return want.every(([name, hash]) => stored.some((f) => f.path === `/${id}/${name}` && f.hash === hash));
  }

  /** Whether annai must restart before this plugin's current code can run. @param {string} id */
  needsRestart(id) {
    return this.#stale.has(id);
  }

  /**
   * Whether a third party's code ran under this id since annai started: no browser unloads a module, so what it began (a timer, a listener) can go on
   * after its stop, until annai starts again. annai's own ends what it began. Asked before a Remove, which takes the record. @param {string} id
   */
  outlives(id) {
    return this.#loaded.has(id) && this.#known[id]?.source !== 'official';
  }

  /**
   * Starts every enabled installed plugin side by side, each within its own limit, so one whose start waits holds none of the others (what they
   * register is kept in rank order, Registry.add), and returns the ones that failed, in rank order: each isn't running, and is tried again at the
   * next launch. Nothing is kept of a failed start: on or off is the user's alone (a startFailures an older annai wrote is read as nothing).
   * @returns {Promise<{ id: string, error: unknown }[]>}
   */
  async startInstalled() {
    const failures = [];
    this.#uses = (await readAppSettings(this.ws)).uses ?? {};
    // An address an older annai kept raw moves into its package's secret.
    for (const [id, s] of Object.entries(await this.installed())) if (s.source === 'url') await this.address(id).catch(() => {});
    // What a plugin provides, kept with its record (read now for one installed before): an official plugin's stays annai's while it is
    // off, and a backup place's kind is named by the plugin that provides it.
    for (const [id, s] of Object.entries(await this.installed())) {
      if (!s.provides) await this.#updateState(id, { provides: (await this.manifestOf(id))?.provides ?? {} }).catch(() => {});
    }
    const rank = this.#rules.rank;
    const state = await this.installed();
    const order = Object.keys(state).filter((id) => state[id].enabled).sort((a, b) => compareRanks(rank(a), rank(b)));
    const done = await Promise.allSettled(order.map((id) => this.start(id)));
    done.forEach((r, i) => { if (r.status === 'rejected') failures.push({ id: order[i], error: r.reason }); });
    // Once every plugin has started (else the next start tries again).
    if (!failures.length) await this.#keepOwners(Object.keys(state)).catch(() => {});
    return failures;
  }

  /** Once, what the old rules used stays used, as the user's choice: a component the last plugin's, another shared name the first's. @param {string[]} order installed.json's ids */
  async #keepOwners(order) {
    if ((await readAppSettings(this.ws)).ownersKept) return;
    const at = (/** @type {string} */ id) => (this.builtins.has(id) ? -1 : order.indexOf(id));
    /** @type {Record<string, string>} */
    const uses = {};
    for (const [kind, read] of Object.entries(NAMED).filter(([k]) => k !== 'skill' && !KEYED.has(k))) {
      const live = this.registry.entries(kind, { all: true }).filter((e) => (this.builtins.has(e.pluginId) || order.includes(e.pluginId)) && !this.registry.isDisabled(e.pluginId)).sort((a, b) => at(a.pluginId) - at(b.pluginId));
      for (const name of new Set(live.map((e) => read(e.item)))) {
        const mine = live.filter((e) => read(e.item) === name);
        const was = (kind === 'ui:component' ? mine.at(-1) : mine[0])?.pluginId;
        const k = `${kind}:${name}`;
        if (was && !this.#uses[k] && this.registry.choosable(kind, name) && this.registry.owner(kind, name)?.pluginId !== was) uses[k] = was;
      }
    }
    await updateAppSettings(this.ws, { ownersKept: true, ...(Object.keys(uses).length ? { uses } : {}) });
    this.#uses = (await readAppSettings(this.ws)).uses ?? {};
    this.registry.setRules(this.#rules);
  }

  /** Starts an installed plugin; a second call while it is starting joins the first, or starts after it if it was stopped. @param {string} id */
  start(id) {
    const had = this.#starting.get(id);
    if (had && !this.#runs.get(id)?.over) return had;
    if (!had && this.active.has(id)) return Promise.resolve();
    const run = { over: false };
    this.#runs.set(id, run);
    const work = Promise.resolve(had).catch(() => {}).then(() => this.#startNow(id, run)).finally(() => {
      if (this.#starting.get(id) === work) this.#starting.delete(id);
    });
    this.#starting.set(id, work);
    return work;
  }

  /** @param {string} id @param {{ over: boolean }} run */
  async #startNow(id, run) {
    if (run.over) return;
    if (this.#removing.has(id)) throw new PluginError(id, /* en */ 'is being removed', { shown: t`It is being removed.` });
    if (this.#stale.has(id)) throw restartNeeded(id);
    const manifest = await this.#stored(id);
    const state = await this.installed();
    this.#words.set(id, await this.words(id, manifest));
    if (manifest.entry) this.#loaded.set(id, state[id]?.fingerprint);
    await this.#start(manifest, () => (manifest.entry ? this.importModule(this.pluginUrl(id, manifest.entry)) : {}), false, run);
    // Its tools' names, kept so removing it removes their switches even while it is off (choice 4).
    if (!this.active.has(id)) return;
    const tools = this.registry.entries('tool', { all: true }).filter((e) => e.pluginId === id).map((e) => String(e.item?.name)).sort();
    const had = (await this.installed())[id]?.tools ?? [];
    if (JSON.stringify(had) !== JSON.stringify(tools)) await this.#updateState(id, { tools }).catch(() => {});
  }

  /** @param {string} id */
  async stop(id) {
    const a = this.active.get(id);
    this.active.delete(id);
    this.#end(id, a?.dispose, this.#runs.get(id));
    this.#words.delete(id);
  }

  /** A start ended, not running: its cleanup called, then its run over, what it registered gone. @param {string} id @param {Function} [dispose] @param {{ over: boolean }} [run] */
  #end(id, dispose, run) {
    try {
      dispose?.();
    } catch (e) {
      /* en */ console.warn(`plugin ${id} failed to stop cleanly`, e);
    }
    if (run) run.over = true;
    this.registry.removePlugin(id);
  }

  /**
   * An installed plugin's words for the screens, from its stored files (wordsOf). annai's own plugin's are the screens' language's,
   * when the device has fetched them from its catalog (fetchTranslations), whatever its manifest lists. @param {string} id @param {any} [manifest] as stored
   */
  async words(id, manifest) {
    const m = manifest ?? (await this.manifestOf(id));
    const official = (this.#known[id] ?? (await this.installed())[id])?.source === 'official';
    const tag = m ? translationFor(official ? { l10n: [lang()] } : m) : null;
    const bytes = tag ? (await this.ws.read(SYS_PLUGINS, `/${id}/${WORDS}${tag}.json`).catch(() => null))?.bytes : undefined;
    return wordsOf(m, () => bytes, { tag, official });
  }

  /** An installed plugin's kept translations: each one's SHA-256, by its tag. @param {string} id @returns {Promise<Record<string, string>>} */
  async translations(id) {
    const at = `/${id}/${WORDS}`;
    return Object.fromEntries((await this.ws.list(SYS_PLUGINS, at)).filter((f) => f.path.endsWith('.json')).map((f) => [f.path.slice(at.length, -5), f.hash]));
  }

  /**
   * Keeps or drops an installed plugin's translations (fetchTranslations), by tag (null drops it), in one write with no history; a
   * running plugin's words are read again, so the screens and its annai.l10n use them from now on. One being removed gets none.
   * @param {string} id @param {Map<string, Uint8Array | null>} changes
   */
  async keepTranslations(id, changes) {
    if (this.#removing.has(id) || !(await this.installed())[id]) return;
    const paths = [...changes.keys()].map((tag) => `/${id}/${WORDS}${tag}.json`);
    await this.ws.writeMany(SYS_PLUGINS, [...changes.values()].map((bytes, i) => ({ path: paths[i], content: bytes, ...(bytes ? { type: 'application/json' } : {}) })), { author: 'system' });
    await forget(this.ws.store, SYS_PLUGINS, { history: (p) => paths.includes(p) }).catch(() => {});
    if (this.#words.has(id)) this.#words.set(id, await this.words(id));
  }

  /** A running plugin's manifest as the screens show it, or null. @param {string} id */
  shownOf(id) {
    return this.#words.get(id)?.manifest ?? null;
  }

  /** The language a running plugin's words are in: the screens' for a built-in. @param {string} id */
  langOf(id) {
    return this.#words.get(id)?.lang ?? (this.builtins.has(id) ? lang() : 'en');
  }

  /** @param {string} id @param {boolean} enabled */
  async setEnabled(id, enabled) {
    await this.#updateState(id, { enabled });
    if (enabled) {
      this.registry.enable(id);
      await this.start(id);
    } else {
      await this.stop(id);
    }
  }

  /**
   * Removes a package and everything it stored (choice 4; the user's rule: removing means removing):
   * its files and their history, its settings file and its history, its secrets and the address it came
   * from, its tools' switches, and every system-log entry signed plugin:<id> (what it appended, plain lines too, and the plugin.error lines
   * annai wrote of it). What it wrote into a trip is the trip's, and stays. The space
   * comes back at once; the system log says how much. It goes in one transaction and stops once that has committed (until then it runs, its
   * tools callable): a Remove that fails changes nothing.
   * @param {string} id @param {{ actor?: 'user' | 'system' }} [o] its log line's @returns {Promise<{ bytes: number }>}
   */
  async uninstall(id, { actor = 'user' } = {}) {
    this.#removing.add(id);
    const { was, bytes } = await this.#forgetAll(id).catch((e) => {
      this.#removing.delete(id);
      throw e;
    });
    await this.stop(id);
    // What this run of annai holds of it goes too: its switch-off after repeated errors, its run of failures and its last plugin.error line, so the
    // same id installed again in this run starts, and its errors are written again. A call of its code still running that crashes after this counts afresh.
    this.registry.enable(id);
    delete this.#known[id];
    this.#uses = (await readAppSettings(this.ws)).uses ?? {};
    this.registry.setRules(this.#rules);
    await logEvent(this.ws.store, SYS, { type: 'plugin.remove', actor, data: { plugin: id, name: was?.name ?? id, kind: kindOfState(was), bytes } }).catch(() => {});
    return { bytes };
  }

  /** uninstall()'s one transaction. @param {string} id */
  async #forgetAll(id) {
    await this.#settled(id);
    const entries = (/** @type {string} */ kind, own = true) => this.registry.entries(kind, { all: true }).filter((e) => (e.pluginId === id) === own);
    const tools = new Set(entries('tool').map((e) => String(e.item?.name)));
    // Its search providers' ids: those it registered, and those its record and manifest name (it may not be running).
    const searches = new Set(entries('search').map((e) => String(e.item?.id)));
    for (const x of [this.#known[id]?.provides?.search, (await this.#stored(id).catch(() => null))?.search?.id].flat()) if (typeof x === 'string') searches.add(x);
    const state = await this.installed();
    const was = state[id];
    for (const t of was?.tools ?? []) tools.add(t);
    const inPackage = (/** @type {string} */ p) => p.startsWith(`/${id}/`);
    // Its tools' switches, but not one another has; the choices naming it; its search providers' places in the order and the switched-off list,
    // unless another has that id.
    const app = await readAppSettings(this.ws);
    const next = structuredClone(app);
    const others = (/** @type {string} */ t) => this.#rules.reserved('tool', t) === 'only' || entries('tool', false).some((e) => e.item?.name === t)
      || Object.values(state).some((x) => x !== was && x?.tools?.includes(t));
    for (const t of tools) if (!others(t)) delete next.tools?.[t];
    for (const k in next.uses) if (next.uses[k] === id) delete next.uses[k];
    const gone = [...searches].filter((x) => !entries('search', false).some((e) => e.item?.id === x));
    for (const k of ['search', 'searchOff']) if (Array.isArray(next.web?.[k])) next.web[k] = next.web[k].filter((/** @type {unknown} */ x) => !gone.includes(String(x)));
    const patch = diffPatch(app, next);
    const bytes = await this.ws.writeAcross([
      { scope: SYS_PLUGINS, path: STATE, patch: { [id]: null }, opts: { author: 'system' } },
      ...(Object.keys(patch).length ? [{ scope: SYS_SETTINGS, path: APP, patch, opts: { author: 'system' } }] : []),
    ], { stores: ['secrets'], inTx: async (t) => (await forgetOwn(t, id)) + (await forgetWith(t, SYS_PLUGINS, { files: inPackage, history: inPackage })).bytes
      + (await forgetWith(t, SYS, { events: (e) => e.actor === `plugin:${id}` })).bytes });
    return { was, bytes: bytes ?? 0 };
  }

  /**
   * What Reset would clear: whether the plugin's settings file, or a version of it, is stored; the
   * file's keys; its secrets' names (the address it came from is annai's). null for the MCP client.
   * @param {string} id @returns {Promise<{ file: boolean, keys: string[], secrets: string[] } | null>}
   */
  async saved(id) {
    if (NO_RESET.has(id)) return null;
    const now = await this.ws.readJSON(SYS_SETTINGS, SETTINGS(id)).catch(() => null);
    const file = now !== undefined || (await this.ws.history(SYS_SETTINGS, SETTINGS(id))).length > 0;
    const mine = `plugin:${id}:`;
    const ids = await this.ws.store.tx(['secrets'], 'readonly', (t) => t.listSecretIds());
    return {
      file, keys: now && typeof now === 'object' && !Array.isArray(now) ? Object.keys(now).sort() : [],
      secrets: ids.filter((s) => s.startsWith(mine)).map((s) => s.slice(mine.length)).sort(),
    };
  }

  /**
   * Reset on a plugin's page (removing means removing): its settings file
   * and that file's history, and all its secrets (the address it came from is annai's). Its package, its on/off
   * state, its tools' switches and what it wrote into trips stay. It keeps running, and what it reads
   * next is its schema's defaults and no secrets. The system log names what went, never its values.
   * @param {string} id @returns {Promise<{ file: boolean, keys: string[], secrets: string[], bytes: number }>}
   */
  async reset(id) {
    if (this.#removing.has(id)) throw new PluginError(id, /* en */ 'is being removed', { shown: t`It is being removed.` });
    const had = await this.saved(id);
    if (!had) throw new PluginError(id, /* en */ 'keeps MCP servers, not settings: remove a server on its own screen.', { shown: t`It keeps MCP servers, not settings: remove a server on its own screen.` });
    const isSettings = (/** @type {string} */ p) => p === SETTINGS(id);
    const bytes = had.file ? (await forget(this.ws.store, SYS_SETTINGS, { files: isSettings, history: isSettings })).bytes : 0;
    await this.ws.store.tx(['secrets'], 'readwrite', async (t) => {
      for (const s of had.secrets) await t.deleteSecret(`plugin:${id}:${s}`);
    });
    await this.#logReset(id, had, bytes);
    return { ...had, bytes };
  }

  /** The log's line for a Reset or an Install fresh: what saved() read before it. @param {string} id @param {{ file: boolean, keys: string[], secrets: string[] }} had @param {number} bytes */
  async #logReset(id, had, bytes) {
    if (!had.file && !had.secrets.length) return;
    const m = this.builtins.get(id) ?? (await this.#stored(id).catch(() => null));
    const props = m?.settings?.properties && typeof m.settings.properties === 'object' ? m.settings.properties : {};
    // Only names its schema gives; others are counted, since a plugin could name one after the user's data.
    const settings = had.keys.filter((k) => Object.hasOwn(props, k));
    const secrets = had.secrets.filter((k) => Object.hasOwn(props, k) && props[k]?.writeOnly);
    await logEvent(this.ws.store, SYS, { type: 'plugin.reset', actor: 'user', data: {
      // A built-in's name is in the screens' words, which the log doesn't keep: its id says which it was.
      plugin: id, ...(this.builtins.has(id) ? {} : { name: m?.name ?? (await this.installed())[id]?.name ?? id }),
      settings, otherSettings: had.keys.length - settings.length, secrets, otherSecrets: had.secrets.length - secrets.length, bytes,
    } }).catch(() => {});
  }

  /**
   * Rows for the plugins screen, each with the facts annai's catalog gives (its kind, abilities,
   * keywords, size: catalogFacts) and what it provides. problem: why an installed plugin can't start, if it can't. Its words are the
   * screens' where it has them (an official plugin's name too); lang: their language.
   */
  async describe() {
    const rows = [];
    const skillsOf = (/** @type {string} */ id) => this.registry.entries('skill', { all: true }).filter((e) => e.pluginId === id).map((e) => String(e.item?.name));
    /** @type {Map<string, number>} each package's files' bytes, by its folder */
    const sizes = new Map();
    for (const f of await this.ws.list(SYS_PLUGINS, '/')) {
      const id = f.path.split('/')[1];
      sizes.set(id, (sizes.get(id) ?? 0) + f.size);
    }
    for (const m of this.builtins.values()) {
      rows.push({
        ...catalogFacts(m), provides: m.provides ?? {},
        id: m.id, name: m.name, version: m.version, shownVersion: m.version, description: m.description ?? '', lang: lang(), builtin: true, enabled: true, active: this.active.has(m.id),
        failing: this.registry.isDisabled(m.id), problem: null, restart: false, kind: 'plugin', source: 'builtin', skills: skillsOf(m.id), code: true, settings: null,
        provider: false, requires: [],
      });
    }
    // A built-in's name is in the screens' words, so a package named as one in another language is installed: it is shown with its id.
    const own = new Set(['annai', ...[...this.builtins.values()].map((m) => plain(m.name))]);
    for (const [id, s] of Object.entries(await this.installed())) {
      /** @type {any} */
      let m = null;
      /** @type {string | null} */
      let problem = null;
      let shownVersion = String(s.version ?? '');
      try {
        if (kindOfState(s) === 'skill') {
          const skill = await this.#storedSkill(id);
          m = skillManifest(skill);
          shownVersion = skill.metadata.version ?? '';
        } else {
          m = await this.#stored(id);
          shownVersion = m.version;
        }
      } catch (e) {
        problem = thrownWords(e);
      }
      const active = this.active.has(id);
      const w = m && kindOfState(s) !== 'skill' ? this.#words.get(id) ?? (await this.words(id, m)) : null;
      const shown = w?.manifest ?? m;
      rows.push({
        ...catalogFacts(shown ?? { id, name: s.name ?? id, version: s.version }, { size: sizes.get(id) ?? 0 }), provides: m?.provides ?? {},
        id, ...shownName((s.source === 'official' ? shown : m)?.name ?? s.name ?? id, id, own), version: m?.version ?? s.version, shownVersion, description: shown?.description ?? '', builtin: false,
        lang: w?.lang ?? m?.language ?? 'en',
        enabled: Boolean(s.enabled), active, failing: this.registry.isDisabled(id), problem, restart: this.#stale.has(id),
        kind: kindOfState(s), ...sourceOf(s), author: m?.author, homepage: m?.homepage, code: Boolean(m?.entry), settings: shown?.settings ?? null,
        // A model provider's plugin, and what it requires.
        provider: Boolean(m?.provider), origins: originsOf(m), requires: Array.isArray(m?.requires) ? m.requires : [],
        // Off, the skills it has.
        skills: active ? skillsOf(id) : Array.isArray(s.skills) ? s.skills.map(String) : await this.#skillNames(id),
      });
    }
    return rows;
  }

  /** A bare skill's SKILL.md as stored, read again (choice 2). @param {string} id */
  async #storedSkill(id) {
    const t = await this.ws.readText(SYS_PLUGINS, `/${id}/${SKILL_FILE}`).catch(() => undefined);
    if (t === undefined) /* en */ throw new PluginError(id, 'It is not installed');
    /** @type {import('./skills.js').Skill} */
    let skill;
    try {
      skill = parseSkill(t);
    } catch (e) {
      throw new PluginError(id, thrownWords(e));
    }
    if (skill.name !== id) /* en */ throw new PluginError(id, `Its ${SKILL_FILE} names "${skill.name}", not the folder it is installed in`);
    return skill;
  }

  /**
   * What a package brings besides code, registered under its id once it has started: its skills,
   * read fresh from storage each time Shiori loads one; its personalities; its model provider's description.
   * @param {string} id @param {any} manifest
   */
  async #content(id, manifest) {
    for (const f of manifest.skills ?? []) {
      const folder = skillFolder(f);
      const dir = `/${id}/${folder ? `${folder}/` : ''}`.normalize('NFC'); // as its files are stored (packages.js inspectPackage): a manifest, or a link Shiori follows, may write a name decomposed
      const read = async () => {
        const t = await this.ws.readText(SYS_PLUGINS, `${dir}${SKILL_FILE}`);
        if (t === undefined) /* en */ throw new PluginError(id, `Its skill folder ${f} has no ${SKILL_FILE}`);
        try {
          return parseSkill(t);
        } catch (e) {
          /* en */ throw new PluginError(id, `Its skill ${f}: ${thrownWords(e)}`);
        }
      };
      const skill = await read();
      this.registry.add(id, 'skill', {
        name: skill.name, description: skill.description,
        text: async () => (await read()).body.trim(),
        files: async () => (await this.ws.list(SYS_PLUGINS, dir)).map((x) => x.path.slice(dir.length)).filter((p) => p !== SKILL_FILE).sort(),
        read: async (/** @type {string} */ file) => {
          const path = `${dir}${file}`.normalize('NFC');
          try {
            if (!file || normPath(path) !== path) return null;
          } catch {
            return null;
          }
          const got = await this.ws.read(SYS_PLUGINS, path);
          return got ? { bytes: got.bytes, type: got.entry.type } : null;
        },
      });
    }
    for (const p of manifest.personalities ?? []) {
      const t = await this.ws.readText(SYS_PLUGINS, `/${id}/${p}`);
      if (t === undefined) /* en */ throw new PluginError(id, `Its personality ${p} is missing`);
      this.registry.add(id, 'personality', { name: String(p).split('/').pop()?.replace(/\.md$/, ''), text: t, plugin: manifest.name });
    }
    // A model provider's description (spec §9.1): its providers in Settings → Models are made from it.
    if (manifest.provider) this.registry.add(id, 'provider', { plugin: id, name: String(manifest.name ?? id), version: String(manifest.version ?? ''), provider: manifest.provider });
  }

  /** An installed package's manifest as stored and checked, or null when it can't be read. @param {string} id @returns {Promise<any>} */
  async manifestOf(id) {
    return this.#stored(id).catch(() => null);
  }

  /** The stored manifest, checked again: storage can hold one that was never installed through install(). @param {string} id */
  async #stored(id) {
    if (kindOfState((await this.installed())[id]) === 'skill') return skillManifest(await this.#storedSkill(id));
    /** @type {any} */
    let manifest;
    try {
      manifest = await this.ws.readJSON(SYS_PLUGINS, `/${id}/${MANIFEST_FILE}`);
    } catch {
      /* en */ throw new PluginError(id, `Its ${MANIFEST_FILE} is not valid JSON`);
    }
    if (!manifest) /* en */ throw new PluginError(id, 'It is not installed');
    checkManifest(manifest);
    if (manifest.id !== id) /* en */ throw new PluginError(id, `Its ${MANIFEST_FILE} names "${manifest.id}", not the folder it is installed in`);
    return manifest;
  }

  /**
   * A start: its module's load and its activate(), one guarded call under one time limit, so whatever either throws is at most one plugin.error line (none
   * when it is the plugin's last line over again) and the card's words, never counted (Registry.guard's 'starting'), and a load that never ends is given up on as an activate() that never does.
   * @param {any} manifest @param {() => any} load its module, or a promise of it @param {boolean} builtin @param {{ over: boolean }} run
   */
  async #start(manifest, load, builtin, run) {
    const id = manifest.id;
    let dispose = () => {};
    try {
      const r = await this.registry.guard(id, 'starting', (/** @type {any} */ api) => this.#inTime(id, run, load, (/** @type {any} */ mod) => {
        if (typeof mod?.activate === 'function') return mod.activate(api);
        if (manifest.entry) /* en */ throw new PluginError(id, 'Its module has no activate() function');
        return undefined;
      }))(this.#api(id, manifest, run));
      if (typeof r === 'function') dispose = r;
      if (!builtin) await this.#content(id, manifest);
    } catch (e) {
      this.#end(id, dispose, run);
      throw builtin ? e : await this.#unquoted(e);
    }
    if (!run.over) return void this.active.set(id, { manifest, builtin, dispose });
    this.#end(id, dispose, run); // stopped meanwhile: not stop(), which would mark the run of a start asked since
    this.#words.delete(id);
  }

  /**
   * What a start threw, as every card, toast and line made from it is to show it: its words without a key annai keeps and without an address's name
   * and password (§9.9). A plugin's own words may quote the address its fetch was refused for. Made here once, where the failure is, so that no screen
   * has to do it again; the note instead (in the screens' words, for shown) when the keys can't be read. Only a PluginError, the frame the registry
   * puts round what a plugin's code threw: any other error here is annai's own (a storage failure, whose message can be a getter only, as a
   * DOMException's is), and its words stay. @param {unknown} e
   */
  async #unquoted(e) {
    if (!(e instanceof PluginError)) return e;
    const store = this.ws.store;
    /** @type {{ message: string, shown?: string, en?: string }} */
    const words = { message: await withoutSecrets(store, e.message) };
    const was = /** @type {any} */ (e);
    if (typeof was.shown === 'string') words.shown = await shownWithoutSecrets(store, was.shown);
    if (typeof was.en === 'string') words.en = await withoutSecrets(store, was.en);
    return Object.assign(e, words);
  }

  /**
   * Runs a start (its module's load, then activate()), giving up after startTimeout so one plugin that waits can't keep annai from starting (one
   * that loops without yielding holds the page, START_TIMEOUT): then it is over. Its registrations go then (#start's catch, #end). A
   * load that ends after that runs no activate(); an activate() that ends after it has the cleanup it returned called, which the next start waits for
   * within its own limit, so two activate()s never overlap.
   * @param {string} id @param {{ over: boolean }} run @param {() => any} load gives its module, or a promise of it @param {(mod: any) => any} activate
   */
  #inTime(id, run, load, activate) {
    const work = Promise.resolve(this.#late.get(id)).then(load).then((mod) => (run.over ? undefined : activate(mod)));
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => {
        run.over = true;
        const s = Math.round(this.startTimeout / 100) / 10;
        reject(Object.assign(new Error(/* en */ `it didn't finish starting within ${s} seconds`), { shown: plural(s, "It didn't finish within # second.", "It didn't finish within # seconds.") }));
        this.#late.set(id, work.then((r) => typeof r === 'function' && r()).catch(() => {}));
      }, this.startTimeout);
    });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  }

  /** The services plugins reach through annai once the app has them (spec §5.4). @param {{ llm?: any, agent?: any, notices?: any, fetch?: any }} services */
  connect(services) {
    this.#services = { ...this.#services, ...services };
  }

  /**
   * The object a plugin's activate() receives (spec §5.4). What it registers once its start is over (failed, given up or stopped) goes nowhere, and once it
   * is being removed, so does what it sets (settings.set, secrets.set) or appends to the system log (events.append); a register call refused as malformed still throws.
   * @param {string} id @param {any} manifest @param {{ over: boolean }} start
   */
  #api(id, manifest, start) {
    const registry = this.registry;
    const add = (/** @type {[string, any]} */ ...a) => (start.over ? () => {} : registry.add(id, ...a));
    const need = (/** @type {'llm' | 'agent' | 'notices'} */ what) => {
      const svc = this.#services[what];
      if (!svc) /* en */ throw new PluginError(id, `${what} isn't ready yet; use it after annai has started`);
      return svc;
    };
    /** The search providers in the user's order (web.search, then keyed, free, knowledge), less those they switched off (web.searchOff). @param {any} web */
    const inOrder = (web) => {
      const all = orderSearch(trusted(registry.entries('search')), web);
      const off = searchOffIn(web, all);
      return all.filter((p) => !off.includes(p.id));
    };
    const llm = Object.assign(
      async (/** @type {string} */ role, /** @type {any} */ request) => (await need('llm').call({ role, request, scope: SYS, record: { tag: `plugin:${id}` } })).reply,
      { decide: (/** @type {any} */ c) => need('llm').decide({ ...c, scope: SYS, tag: `plugin:${id}` }) },
    );
    const store = this.ws.store;
    // A built-in's words are annai's own, and a file it reads is the file's (a read then a write must not put «key» into it). Any other,
    // official or not, can carry its provider's answer, the address with its key in it.
    const own = this.builtins.has(id);
    /** What a plugin hands annai for Shiori or the log, any but a built-in's with every key annai keeps blanked; the note when they can't be read (§9.9). @param {any} v */
    const theirs = (v) => (own ? v : withoutSecretsIn(store, v));
    return Object.freeze({
      id,
      /** Its words in the screens' language, and the formats (localization design, section 8). */
      l10n: Object.freeze({ lang: lang(), dir: dir(), ...wordsOver(() => this.#words.get(id)?.messages ?? null), format: FORMATS }),
      register: (/** @type {string} */ kind, /** @type {any} */ item) => {
        // A kind with a call of its own is checked and stamped there.
        const call = String(kind).startsWith('ui:') ? 'annai.ui' : Object.hasOwn(OWN_CALL, kind) ? OWN_CALL[kind] : '';
        if (call) /* en */ throw new PluginError(id, `annai.register can't add ${kind}: use ${call}`);
        // An always-on microphone feed, with no sign of it on the phone: annai's own and its official plugins only.
        if (kind === 'heard-clips' && !this.builtins.has(id) && this.#known[id]?.source !== 'official') /* en */ throw new PluginError(id, "Only annai's official plugins can hear the microphone (heard-clips)");
        // A search provider's rows reach Shiori through web_search, as a tool's result does. search runs on its caller's `this`, where ready()
        // has run: a provider keeps what it learned there.
        const p = item;
        if (kind === 'search' && !own && typeof p?.search === 'function') {
          item = Object.create(p, {
            search: { value: /** @this {any} @param {any[]} a */ async function (...a) { return theirs(await p.search.apply(this, a)); } },
            // Its ready() says why it isn't, and Settings → Tools shows that: its words, blanked as its rows are.
            ...(typeof p.ready === 'function' ? { ready: { value: /** @this {any} @param {any[]} a */ async function (...a) { return theirs(await p.ready.apply(this, a)); } } } : {}),
          });
        }
        return add(kind, item);
      },
      schemas: Object.freeze({ register: (/** @type {any} */ entry) => add('schema', entry) }),
      tools: Object.freeze({
        register: (/** @type {any} */ tool) => {
          const wrong = checkTool(tool);
          if (wrong) throw new PluginError(id, wrong);
          const run = tool.run.bind(tool);
          return add('tool', {
            ...tool,
            run: async (/** @type {any} */ input, /** @type {any} */ call) => {
              /** @type {any} */
              let out;
              try {
                out = await run(input, call);
                registry.succeeded(id);
              } catch (e) {
                // A tool's own error is its answer: Shiori sees it and adapts (spec §6.7). Only a crash counts
                // against the plugin, which is switched off when it keeps crashing (§5.5).
                // A fetch the browser couldn't make (offline: "Failed to fetch", Safari's "Load failed") is an answer too (§17).
                if (!isPluginBug(e)) throw e;
                registry.fail(id, /* en */ `tool ${tool.name}`, e);
                throw new PluginError(id, /* en */ `The tool ${tool.name} failed: ${thrownWords(e)}`, { cause: e });
              }
              if (own) return out;
              // What docs/plugins.md offers a tool to return: its text, blanked of every key annai keeps; pictures and a document, base64, with
              // their type and their data or hash; isError. Of a list's pictures and the document nothing else is copied (a path or name), and heard and endTurn
              // are left out (an images value that isn't a list goes on as given, and the loop fails on it).
              const { content, images, document, isError } = normalize(out);
              return {
                content: await theirs(content),
                ...(images ? { images: Array.isArray(images) ? images.map(mediaOf) : images } : {}),
                ...(document ? { document: mediaOf(document) } : {}),
                ...(isError === undefined ? {} : { isError }),
              };
            },
          });
        },
      }),
      events: Object.freeze({
        /** An entry in a scope's log, signed plugin:<id>; content it keeps is stored and named in its refs (spec §5.4). Blobs are bytes, kept as they are. */
        append: async (/** @type {string} */ scope, /** @type {string} */ type, /** @type {any} */ data, /** @type {any} */ keep = {}) => {
          const texts = keep.texts ?? [];
          const [words, ...kept] = await theirs([data ?? {}, ...texts.map((/** @type {any} */ x) => x?.[1])]);
          return this.#removing.has(id) && scope === SYS ? undefined : record(store, scope, { type, actor: `plugin:${id}`, data: words, texts: texts.map((/** @type {any} */ x, /** @type {number} */ i) => [x?.[0], kept[i]]), blobs: keep.blobs ?? [] });
        },
      }),
      /** Log appends, as frozen copies, never this plugin's own (spec §5.4: read-only in v1). */
      hooks: Object.freeze({
        on: (/** @type {any} */ fn, /** @type {{ types?: string[] }} */ o = {}) => {
          if (typeof fn !== 'function') /* en */ throw new PluginError(id, 'It called hooks.on without a function');
          return add('hook', { fn, ...(Array.isArray(o?.types) ? { types: o.types.map(String) } : {}) });
        },
      }),
      llm,
      wake: (/** @type {string} */ reason) => {
        const agent = need('agent');
        // Its conversation is the one open as it calls, not the one open once its words have been checked for keys: a switch in between leaves it written into its own.
        const scope = agent.target ?? ME;
        const wake = (/** @type {string} */ text) => agent.wake({ kind: 'plugin', plugin: id, text, scope });
        return own ? wake(String(reason)) : theirs(String(reason)).then(wake);
      },
      net: Object.freeze({
        /** A web request, in the trace as plugin:<id> (spec §5.4). One of a plugin with a kind of backup place ends when nobody answers it (answer.js): each backup waits for the one before. */
        fetch: (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
          const get = tracedFetch(store, SYS, { tool: `plugin:${id}` }, this.#services.fetch);
          return (registry.entries('storage-type', { all: true }).some((e) => e.pluginId === id) ? ending(get, sendMs) : get)(url, init);
        },
      }),
      ui: Object.freeze({
        card: (/** @type {any} */ c) => need('notices').card({ title: String(c?.title ?? ''), body: c?.body == null ? undefined : String(c.body), tone: c?.tone, actions: c?.actions, lang: this.langOf(id) }),
        // The language its words are in now: words fetched while it runs (fetchTranslations) are used at once.
        toast: (/** @type {string} */ text) => need('notices').toast(String(text), { lang: this.langOf(id) }),
        // What a plugin adds to annai's screens (spec §16.4), checked first; it goes when the plugin stops.
        slot: (/** @type {string} */ slot, /** @type {any} */ item) => {
          const wrong = checkSlot(slot, item);
          if (wrong) throw new PluginError(id, wrong);
          return add(`ui:${slot}`, item);
        },
        cardType: (/** @type {any} */ item) => {
          const wrong = checkCardType(item);
          if (wrong) throw new PluginError(id, wrong);
          return add('ui:card-type', item);
        },
        component: (/** @type {string} */ name, /** @type {any} */ impl) => {
          const wrong = checkComponent(name, impl);
          if (wrong) throw new PluginError(id, wrong);
          return add('ui:component', { ...impl, name });
        },
        screen: (/** @type {any} */ item) => {
          const wrong = checkScreen(item);
          if (wrong) throw new PluginError(id, wrong);
          return add('ui:screen', item);
        },
        theme: (/** @type {string} */ file) => {
          const wrong = checkTheme(file);
          if (wrong) throw new PluginError(id, wrong);
          return add('ui:theme', { file, href: this.pluginUrl(id, file) });
        },
      }),
      cache: Object.freeze({ state: () => need('agent').cacheState() }),
      settings: Object.freeze({
        /** What is saved, over the schema's defaults: what the form shows. */
        get: async () => ({ ...defaultsOf(manifest.settings), ...(await this.ws.readJSON(SYS_SETTINGS, SETTINGS(id))) }),
        set: async (/** @type {Record<string, any>} */ changes) => (this.#removing.has(id) ? undefined : this.ws.patch(SYS_SETTINGS, SETTINGS(id), changes, { author: `plugin:${id}`, create: true })),
      }),
      /** As annai last read the settings, one answer for every plugin: the launch's read, any since (any plugin's searchProvidersAsync too), and Settings' changes since. */
      searchProviders: () => inOrder(lastAppSettings(this.ws).web),
      /** Reads the settings now. */
      searchProvidersAsync: async () => inOrder((await readAppSettings(this.ws)).web),
      providers: Object.freeze({
        /** An endpoint type (spec §9.1): build() and read(), or run() for types that need no network; a realtime one open() and attach(). */
        register: (/** @type {any} */ type) => {
          if (typeof type?.type !== 'string' || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(type.type)) {
            /* en */ throw new PluginError(id, 'An endpoint type needs a "type" id of lowercase letters, digits and dashes');
          }
          const chat = typeof type.run === 'function' || (typeof type.build === 'function' && typeof type.read === 'function');
          const hears = type.speech === 'in' && typeof type.transcribeRequest === 'function' && typeof type.readTranscript === 'function';
          const speaks = type.speech === 'out' && typeof type.speechRequest === 'function' && typeof type.readSpeech === 'function';
          // A realtime voice type (K4): annai opens its socket; it builds the address and drives what is sent.
          const formats = (/** @type {any} */ l) => Array.isArray(l) && l.length > 0 && l.every((f) => typeof f?.format === 'string' && Number.isInteger(f?.rate));
          if (type.realtime && !(typeof type.open === 'function' && typeof type.attach === 'function' && formats(type.audio?.in) && formats(type.audio?.out))) {
            /* en */ throw new PluginError(id, `The realtime type "${type.type}" needs open() and attach(), and the audio it takes and gives`);
          }
          // Choices the provider page offers in words (G3): each a label, and a switch or options of words.
          const words = (/** @type {any} */ x) => typeof x === 'string' && x.trim() !== '';
          const choice = (/** @type {any} */ c) => c && typeof c === 'object' && words(c.label) && (c.options === undefined
            || (c.options && typeof c.options === 'object' && !Array.isArray(c.options) && Object.keys(c.options).length > 0 && Object.values(c.options).every(words)));
          if (type.choices !== undefined && !(type.choices && typeof type.choices === 'object' && !Array.isArray(type.choices) && Object.values(type.choices).every(choice))) {
            /* en */ throw new PluginError(id, `The endpoint type "${type.type}" offers choices on its provider page that aren't each a label with a switch or options in words`);
          }
          if (!chat && !hears && !speaks && !type.realtime) {
            /* en */ throw new PluginError(id, `The endpoint type "${type.type}" needs build() and read(), or run(); a speech type needs transcribeRequest() and readTranscript(), or speechRequest() and readSpeech(); a realtime type open() and attach()`);
          }
          return add('endpoint-type', Object.freeze({ ...type, name: String(type.name ?? type.type), pluginId: id }));
        },
        /** A provider plugin's own setup and quirks, once (decision 15; docs/plugins.md, "Model providers with code"). */
        setup: (/** @type {any} */ item) => {
          if (!manifest.provider) /* en */ throw new PluginError(id, 'It called providers.setup, which is for a plugin that describes a model provider (its manifest has no provider)');
          const wrong = checkSetup(item);
          if (wrong) throw new PluginError(id, wrong);
          if (registry.entries('provider-setup', { all: true }).some((e) => e.pluginId === id)) /* en */ throw new PluginError(id, 'It called providers.setup twice: a plugin has one setup');
          return add('provider-setup', Object.freeze({ ...item, keyField: item.keyField !== false }));
        },
      }),
      storage: Object.freeze({
        /** A kind of place to back up to (spec §12.4); storage-types.js says what it must have. */
        register: (/** @type {any} */ type) => {
          const wrong = checkStorageType(type);
          if (wrong) throw new PluginError(id, wrong);
          return add('storage-type', Object.freeze({ ...type, name: String(type.name).trim(), fields: type.fields ?? [], secret: type.secret ?? [], peek: typeof type.peek === 'function' ? type.peek : undefined, pluginId: id }));
        },
      }),
      helpers: HELPERS,
      files: this.ws,
      secrets: Object.freeze({
        /** A secret of this plugin's own, such as a key; never in files or the trace (spec §9.9). */
        get: async (/** @type {string} */ name) => (await this.ws.store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.getSecret(`plugin:${id}:${name}`))) ?? null,
        /** null removes it. */
        set: async (/** @type {string} */ name, /** @type {any} */ value) => (this.#removing.has(id) ? undefined : this.ws.store.tx(['secrets'], 'readwrite', (/** @type {any} */ t) => (value === null || value === undefined
          ? t.deleteSecret(`plugin:${id}:${name}`) : t.putSecret(`plugin:${id}:${name}`, value)))),
        /** A copy of value with every secret annai keeps, and anything shaped like a credential, blanked in every string (spec §9.9); it rejects when they can't be read. */
        blank: (/** @type {any} */ value) => withoutSecretsIn(this.ws.store, value, { strict: true }),
      }),
    });
  }

  /** A plugin's start, when one is under way, over (whether it worked or not). @param {string} id */
  async #settled(id) {
    await this.#starting.get(id)?.catch(() => {});
  }

  /** Changes a plugin's record; one removed meanwhile gets none back. @param {string} id @param {Record<string, any>} changes */
  async #updateState(id, changes) {
    if (this.#removing.has(id) || !(await this.installed())[id]) return;
    await this.ws.patch(SYS_PLUGINS, STATE, { [id]: changes }, { author: 'system', create: true });
  }
}

import { SYS, SYS_PLUGINS, COMING } from '../scopes.js';
import { forget } from '../forget.js';
import { abilityName, readConfig, getKey, endpointOf, modelOf, markVerified, saveProvider, providerOf, providerBase, sendKey, removeProviderRecords, splitOldKoe, keepConnections } from './config.js';
import { learnSecrets } from './connection.js';
import { ROLE_KINDS, OLD_KOE } from './provider-desc.js';
import { decide as decideWith } from './decide.js';
import { logEvent } from '../events.js';
import { testModel, testLevels } from './check.js';
import { endpointTypes, ProviderError, typeError, sameOrigin, noRedirect, explain, saidAbility } from './contract.js';
import { ensureType } from './official.js';
import { addProvider as addProviderRecords, syncProviders, useSuggestion, addListedModel, addModelById } from './providers.js';
import { addFromCatalog, prune, pruneable } from '../requires.js';
import { officialPlugins, makesProvider, pluginName, officialName, download } from './official.js';
import { PluginError, NOT_OWN, TURN_ON, isPluginBug, notOwnShown, turnOnShown, restartNeeded } from '../registry.js';
import { t } from '../l10n.js';
import { sentences, list, asSentence } from '../intl.js';
import { adjusted, setupOf } from './setup.js';
import { callRole, Bench, candidates, COOLDOWN_MS } from './fallback.js';
import { modelTrace } from './trace.js';
import { forgetPhotoHashes } from './call.js';
import { Uploads, sweepUploads, REQUEST_MS } from './uploads.js';
import { Kept, keyPrint, keeperOf } from './kept.js';
import { speechCall } from './speech.js';
import { withoutSecrets, withoutSecretsIn } from '../agent/net.js';
import { openLive, testLive, restOnRefusal } from '../realtime/open.js';
import { thrownWords } from '../errors.js';
import { OFFICIAL_IDS } from '../official-names.js';

/**
 * Everything the UI needs to talk to models (spec §9): providers and their settings, the protocol
 * plugins they need installed when they are set up (never by a call: decision 9), and role calls
 * with fallback, traced.
 * @param {{ store: import('../types.js').Store, ws: import('../workspace.js').Workspace, plugins: import('../plugins.js').PluginHost,
 *   fetch?: (url: string, init?: RequestInit) => Promise<Response>, base?: string, ready?: Promise<unknown>, pluginsCanLoad?: () => Promise<unknown>,
 *   probe?: (url: string) => Promise<boolean>, openSocket?: (url: string, protocols: string[]) => any, whyNoPlugins?: () => string | undefined, uploads?: Uploads, locale?: string }} c
 *   ready: settles once the installed plugins have started; pluginsCanLoad: settles when a plugin's files can be loaded
 *   (in browsers, once a service worker controls the page), else throws why; whyNoPlugins: why plugins can't load on this
 *   page, if they can't, said for a missing protocol (spec §5.3); probe: whether a server answers at an address at all, asked
 *   in no-cors mode, which a browser lets through to any server, to tell "blocks web apps" from "down" (spec §9.8);
 *   openSocket: makes a live session's WebSocket (tests); uploads: the photo uploads' record (tests hand in theirs, to ask it what is off; it answers
 *   for this service's providers going); locale: the phone's language
 */
export function createLlm({
  store, ws, plugins, fetch: get = (url, init) => fetch(url, init), base = '', ready = Promise.resolve(), pluginsCanLoad = () => Promise.resolve(),
  probe = (/** @type {string} */ url) => get(url, { mode: 'no-cors', cache: 'no-store' }).then(() => true, () => false), openSocket, whyNoPlugins = () => undefined,
  uploads = new Uploads(ws), locale,
}) {
  const bench = new Bench();
  /** Tunables a live model had to open with instead (decision 11: v1beta without proactive audio), until annai restarts. @type {Map<string, Record<string, any>>} */
  const liveTunables = new Map();
  /** Providers going, or their key or address changing, by how many releases are under way at once: the last to end ends it, a removal's stays (G2). @type {Map<string, number>} */
  const removing = new Map();
  let erasing = false;
  /** Whether an endpoint's provider is going or changing key or address, or everything is being erased: it keeps and uploads nothing meanwhile. @param {string} endpointId */
  const going = (endpointId) => erasing || removing.has(endpointId.split('/')[0]);
  // Photos uploaded to providers, by provider and ability (spec §4.8). A call made while its provider is going sends its photos in the request.
  uploads.going = going;
  /** Conversations' calls under way, for Erase. @type {Set<Promise<unknown>>} */
  const inflight = new Set();
  /** p, for up to ms. @param {Promise<unknown>} p @param {number} ms */
  const within = async (p, ms) => {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    await Promise.race([p.catch(() => {}), new Promise((r) => { timer = setTimeout(r, ms); })]);
    clearTimeout(timer);
  };
  /** An endpoint id as calls see it now, with its key's print; null: not reachable. @param {string} endpointId */
  const reachEndpoint = async (endpointId) => {
    const keys = new Map();
    const pRec = (await readConfig(ws, keys)).providers[endpointId.split('/')[0]];
    const to = pRec ? await reach(pRec, keys, endpointId.slice(endpointId.indexOf('/') + 1)) : null;
    return to?.secret ? { ...to, print: await keyPrint(to.secret, to.endpoint.baseUrl, to.endpoint.headers) } : null;
  };
  /** Kept turns (G2): kept only while the provider is there and not going, with the same key and address, the switch on and the trip there. */
  const kept = new Kept({
    ws,
    alive: async ({ endpoint, scope, key }) => {
      if (going(endpoint)) return false;
      const to = await reachEndpoint(endpoint);
      return Boolean(to && to.endpoint.tunables.keep !== false && to.print === key && (await store.tx(['scopes'], 'readonly', (t) => t.getScope(scope))));
    },
  });
  /** Kept turns' deletions waiting, sent (spec §4.9). @param {AbortSignal} [signal] */
  const drainKept = async (signal) => {
    await ready;
    return kept.drain({
      fetch: get, signal, trace: modelTrace(store, SYS),
      scopes: async () => new Set((await store.tx(['scopes'], 'readonly', (t) => t.listScopes())).map((x) => x.id)),
      resolve: reachEndpoint,
    });
  };
  /** The deletions waiting, sent for up to ms. @param {number} ms */
  const drainFor = async (ms) => {
    if ((await kept.count()).waiting) await within(drainKept(AbortSignal.timeout(ms)), ms);
  };
  /* en */ ready.then(() => drainKept()).catch((e) => console.warn("kept turns' deletions couldn't be sent", e));
  /**
   * The abilities whose photo uploads annai deletes itself (spec §4.8), as calls see them now: their type deletes, uploads are on
   * there by default (the type's or the description's) or now, and there is a key. all: switched off now, so every upload of
   * annai's there goes, at each sweep, until none is left. provider: only its own.
   * @param {string} [provider]
   */
  const sweepable = async (provider) => {
    await ready;
    /** @type {(NonNullable<Awaited<ReturnType<typeof reach>>> & { all: boolean })[]} */
    const out = [];
    const keys = new Map();
    for (const pRec of Object.values((await readConfig(ws, keys)).providers)) {
      if (provider && pRec.id !== provider) continue;
      for (const abilityId of Object.keys(providerOf(pRec).abilities)) {
        const to = await reach(pRec, keys, abilityId).catch(() => null);
        if (!to?.secret || !to.type.deleteUploadRequest || !to.type.listUploadsRequest || !to.type.readUploads) continue;
        const on = to.endpoint.tunables?.uploads !== false;
        const byDefault = providerBase(pRec, () => to.type.tunables ?? {}).abilities[abilityId]?.tunables?.uploads !== false;
        if (on || byDefault) out.push({ ...to, all: !on });
      }
    }
    return out;
  };
  /**
   * annai's uploads deleted at each ability that keeps them (sweepUploads): those over 48 hours old, or all of them where the switch
   * is off or all is asked. One that refuses the key gets no uploads until annai restarts, or its provider's key or address changes, or a
   * Test passes; one whose list annai can't read, until annai restarts or a Test reads it (Uploads.listed). A provider going, or changing
   * its key or address, makes no upload meanwhile (going).
   * @param {Awaited<ReturnType<typeof sweepable>>} list @param {{ all?: boolean }} [o]
   */
  const sweep = (list, { all = false } = {}) => Promise.all(list.map(async (to) => {
    const r = await sweepUploads({ type: to.type, endpoint: to.endpoint, key: to.key, fetch: get, trace: modelTrace(store, SYS), all: all || to.all }).catch(() => null);
    uploads.listed(to.endpoint.id, r);
    return r;
  }));
  /** At start and on coming online: the uploads over 48 hours old, and all of those where the switch is off. */
  const sweepNow = async () => sweep(await sweepable());
  /* en */ ready.then(() => sweepNow()).catch((e) => console.warn("photo uploads couldn't be deleted", e));
  /** After a trip went or a switch went off: its turns, deleted. @param {{ scope?: string, endpoint?: string }} which */
  const forgetSoon = async (which) => {
    const queued = await kept.queue(which);
    if (queued) drainKept().catch(() => {});
    return { queued };
  };
  /**
   * The provider marked as going (a call uploads no photo to it, and none answered meanwhile is kept), its turns and photo uploads are
   * deleted with their key, the wait cut at 10 s; then work runs (a key, an address or the provider going), and then what is left is let
   * go. gone: for good.
   * @template T @param {string} id @param {() => Promise<T>} work @param {boolean} [gone] @returns {Promise<T>}
   */
  const releasing = async (id, work, gone = false) => {
    removing.set(id, (removing.get(id) ?? 0) + 1);
    let done = false;
    try {
      await kept.queue({ provider: id });
      // Its photo uploads too, all of them, old key and address, beside the turns: 10 s bound the wait;
      // uploads not swept by then go on, turns not deleted are dropped.
      const swept = await sweepable(id).catch(() => []);
      await within(Promise.all([drainFor(10_000), sweep(swept, { all: true })]), 10_000);
      const out = await work();
      done = true;
      await kept.drop(id).catch(() => {});
      if (!gone) {
        // Their ids go: deleted, or kept under a key or at an address no longer used. And what failed with the old key or address,
        // uploads turned off, says nothing about the new: they are tried again.
        for (const to of swept) await uploads.forget(to.endpoint.id).catch(() => {});
        uploads.retry(id);
      }
      return out;
    } finally {
      // A removal that is done stays; any other release ends its own part, and the provider is going until the last of them has (a removal
      // that failed leaves the provider as it was, its turns drained and its uploads swept first).
      if (!gone || !done) {
        const left = (removing.get(id) ?? 1) - 1;
        if (left) removing.set(id, left);
        else removing.delete(id);
      }
    }
  };
  const types = () => endpointTypes(plugins.registry);
  /**
   * Makes a protocol's type available, installing its official plugin: setup actions only (adding,
   * turning an ability on, Test, Fetch model list, Try this model), never a call (decision 9). A
   * plugin the user switched off stays off. @param {string} type
   */
  const ensure = async (type) => {
    await ready;
    await pluginsCanLoad();
    await ensureType(plugins, type, { fetch: get, base, keepOff: true });
  };
  /** The started provider plugins' descriptions. @returns {import('./providers.js').ProviderSource[]} */
  const providers = () => plugins.registry.list('provider');
  /**
   * A model with what calling it needs. install: a setup action, which may install its protocol;
   * a call never does, and says so when its type isn't running.
   * @param {string} modelId @param {{ install?: boolean }} [o]
   */
  const resolve = async (modelId, { install = false } = {}) => {
    const keys = new Map();
    const cfg = await readConfig(ws, keys);
    const rec = cfg.models[modelId];
    const pRec = rec ? cfg.providers[rec.provider] : undefined;
    const provider = pRec ? providerOf(pRec) : null;
    const ability = rec && provider ? provider.abilities[rec.ability] : undefined;
    if (!rec || !pRec || !provider || !ability) throw new ProviderError('not-found', /* en */ 'That model no longer exists.', { said: { code: 'model-gone' } });
    if (install) await ensure(ability.type);
    else await ready;
    const type = types().get(ability.type);
    // Held for a reload: pluginsHeld's English, and what it was (held), from which the screens make theirs.
    const held = whyNoPlugins();
    if (!type && held) throw new ProviderError('type-missing', held, { said: { code: 'held' } });
    /* en */
    if (!type) throw new ProviderError('type-missing', `${provider.name}'s ${ability.name} needs its plugin, which isn't running. Open ${provider.name} in Settings → Models to install it.`, { said: { code: 'no-plugin', name: provider.name, ...saidAbility(ability) } });
    return { rec, ability, .../** @type {NonNullable<Awaited<ReturnType<typeof reach>>>} */ (await reach(pRec, keys, rec.ability, type)), model: modelOf(rec) };
  };
  /**
   * A provider's ability as calls see it: its type, endpoint and key (secret; key: the protocol's). null: no type running.
   * @param {import('./config.js').ProviderRecord} pRec @param {Map<string, string>} keys read with it (readConfig) @param {string} abilityId @param {import('./contract.js').EndpointType} [was]
   */
  const reach = async (pRec, keys, abilityId, was) => {
    const provider = providerOf(pRec);
    const type = was ?? types().get(provider.abilities[abilityId]?.type ?? '');
    if (!type) return null;
    const secret = keys.get(pRec.id) ?? null;
    const set = adjusted(plugins.registry, pRec.plugin, type, endpointOf(pRec, abilityId, type.tunables), provider.keyHeader);
    return { type: set.type, ...sendKey(set.endpoint, secret, provider.keyHeader), secret };
  };
  /**
   * A speech model with what calling it needs, and its role's time limit (spec §9.6: configurable).
   * @param {string} modelId @param {'in' | 'out'} dir
   */
  const speechOf = async (modelId, dir, scope = SYS) => {
    const { type, endpoint, ability, model, key, secret } = await resolve(modelId);
    /* en */
    if (type.speech !== dir) throw new ProviderError('bad-request', dir === 'in' ? `${model.name} isn't a transcription model.` : `${model.name} isn't a voice.`, { said: { code: dir === 'in' ? 'not-in' : 'not-out', name: model.name } });
    const role = (await readConfig(ws)).roles[dir === 'in' ? 'speech-in' : 'speech-out'];
    // The trace learns the key, though a keyHeader gives the protocol none.
    const trace = modelTrace(store, scope);
    if (secret) trace.secret(secret);
    return { type, endpoint, ability, model, key, trace, timeoutMs: (role?.firstOutputSeconds ?? (dir === 'in' ? 15 : 10)) * 1000 };
  };
  /** The types the providers' switched-on abilities use: their protocol plugins stay. @param {import('./config.js').ProviderRecord[]} list */
  const inUse = (list) => new Set(list.flatMap((p) => Object.values(providerOf(p).abilities).filter((a) => a.on).map((a) => a.type)));
  /** Prunes the protocol plugins nothing needs (decision 10); a refusal is logged and leaves the rest for a later prune, as the removal that asked went through. @returns {Promise<string[]>} the ones removed */
  const pruned = () => readConfig(ws).then((c) => prune(plugins, inUse(Object.values(c.providers)))).catch(async (e) => {
    await logEvent(store, SYS, { type: 'error', data: { kind: 'prune', message: /* en */ `Unused protocol plugins couldn't be removed: ${thrownWords(e)}` } }).catch(() => {});
    return [];
  });
  /**
   * Uninstalls a provider plugin no provider comes from, then the protocol plugins nothing needs any
   * more (decision 10). actor: whose take-out the plugin's is (the protocols are annai's). @param {string} plugin @param {'user' | 'system'} [actor] @returns {Promise<string[]>} the protocols removed
   */
  const drop = async (plugin, actor = 'user') => {
    if ((await plugins.installed())[plugin]) await plugins.uninstall(plugin, { actor });
    return pruned();
  };
  /** Plugins Add's tap installed for their own Add flow, until it is left. @type {Set<string>} */
  const brought = new Set();
  /** @type {Promise<unknown>} adding and the featured start's install go one at a time: they share requirements */
  let line = Promise.resolve();
  /** @template T @param {() => Promise<T>} work @returns {Promise<T>} */
  const queued = (work) => {
    const run = line.then(work);
    line = run.catch(() => {});
    return run;
  };
  /** Removes annai's own provider plugins no provider comes from (the featured start's, once another is added), unless turned off. */
  const tidy = async () => {
    const cfg = await readConfig(ws);
    for (const [id, s] of Object.entries(await plugins.installed())) {
      if (s.source !== 'official' || s.enabled === false || Object.values(cfg.providers).some((p) => p.plugin === id)) continue;
      if ((await plugins.manifestOf(id))?.provider) await drop(id, 'system');
    }
  };
  /**
   * Brings providers up to date with their plugins' descriptions (decision 4); writes only when a version differs. Not in the line: its
   * free names are ordered with the adds' by takingNames (config.js), and it never waits behind an add's downloads.
   */
  const sync = () => syncProviders({ ws }, providers());
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let syncing;
  ready.then(() => {
    /* en */ sync().catch((e) => console.warn("providers couldn't be brought up to date", e));
    // After each change of what plugins provide (a provider plugin updated, started or stopped), once things settle.
    plugins.registry.onChange(() => {
      clearTimeout(syncing);
      syncing = setTimeout(() => { /* en */ sync().catch((e) => console.warn("providers couldn't be brought up to date", e)); }, 250);
      /** @type {any} */ (syncing)?.unref?.();
    });
  });
  /* en */ ready.then(() => service.finishRestore()).catch((e) => console.warn("a restore's plugins couldn't be brought", e));
  const service = {
    bench,
    ready,
    types,
    config: () => readConfig(ws),
    providers,
    syncProviders: sync,
    /** A provider's one key. @param {string} providerId */
    keyFor: (providerId) => getKey(store, providerId),
    ensureType: ensure,
    /**
     * A provider plugin, running, with what it requires (spec §5.3): an official one from annai's
     * catalog, hash-checked, with no question; a third-party one must be installed already. official:
     * it must be annai's own (the featured start, the catalog's Add): a copy from elsewhere with that id is never
     * used, and annai's own whose files no longer match the catalog is fetched again.
     * tap: the user's, so one annai switched off after errors may start again (§5.5).
     * @param {string} plugin @param {{ official?: boolean, tap?: boolean }} [o] @returns {Promise<import('./providers.js').ProviderSource>}
     */
    async installProvider(plugin, { official = false, tap = true } = {}) {
      await ready;
      const running = () => providers().find((p) => p.plugin === plugin);
      const state = (await plugins.installed())[plugin];
      if (state && state.source !== 'official') {
        if (official) throw new PluginError(plugin, NOT_OWN, { shown: notOwnShown() });
        if (running()) return /** @type {import('./providers.js').ProviderSource} */ (running());
        /* en */
        if (state.enabled === false) throw new PluginError(plugin, `is turned off. ${TURN_ON}`, { shown: sentences(t`It is turned off.`, turnOnShown()) });
        /* en */
        throw new PluginError(plugin, "isn't running. Look at it in Settings → Plugins.", { shown: t`It isn't running. Look at it in Settings → Plugins.` });
      }
      if (state && running()) {
        // Hash-checked against the catalog when it can be reached; offline, it was checked when it was installed.
        const entry = (await officialPlugins({ fetch: get, base }).catch(() => []))?.find((p) => p.id === plugin);
        if (!entry || entry.version !== state.version || (await plugins.verifyOfficial(plugin, entry))) return /** @type {import('./providers.js').ProviderSource} */ (running());
      }
      await pluginsCanLoad();
      const how = await addFromCatalog(plugins, plugin, { fetch: get, base, tap });
      const src = running();
      // Not a tap: one annai switched off after errors stays off (§5.5), said in words, by its name.
      const now = (await plugins.installed())[plugin];
      const name = now?.name ?? plugin;
      const shown = await pluginName(plugins, now, plugin, name);
      /* en */
      if (!src && plugins.registry.isDisabled(plugin)) throw Object.assign(new Error(`${name} was switched off after errors. ${TURN_ON}`), { shown: sentences(t`${shown} was switched off after errors.`, turnOnShown()) });
      if (!src && how !== 'started') throw how === 'restart' ? restartNeeded(plugin) : how.startFailed; // written, not running: said so, not as no provider
      if (!src) throw new PluginError(plugin, /* en */ "didn't provide a model provider.", { shown: t`The plugin didn't provide a model provider.` });
      return src;
    },
    /**
     * Adds a provider (spec §9.8): its plugin and what it requires, the protocols of the abilities
     * that start on, then the provider with its models and one key: a function giving it is called once
     * all that is in, so a sign-in's key is never lost to a failed install. Then tidy().
     * @param {string} plugin @param {Omit<import('./providers.js').AddOptions, 'key'> & { key?: string | null | (() => Promise<string>), official?: boolean }} [o]
     *   official: it must be annai's own @returns {Promise<string>} the provider's id
     */
    addProvider: (plugin, { official, key, ...o } = {}) => queued(async () => {
      const had = (await plugins.installed())[plugin];
      let id;
      try {
        const src = await service.installProvider(plugin, { official });
        for (const [ability, a] of Object.entries(src.provider.abilities)) if (o.abilities?.[ability]?.on ?? a.on !== false) await ensure(a.type);
        id = await addProviderRecords({ ws, store }, src, { ...o, key: typeof key === 'function' ? await key() : key });
      } catch (e) {
        // A failed add leaves no provider plugin it brought without a provider, nor what that alone required.
        const cfg = await readConfig(ws).catch(() => null);
        if (!had && cfg && !Object.values(cfg.providers).some((p) => p.plugin === plugin)) await drop(plugin, 'system').catch(() => {});
        throw e;
      }
      /* en */ await tidy().catch((e) => console.warn("a provider plugin with no provider couldn't be removed", e));
      return id;
    }),
    /**
     * Adds a model from an ability's list, or by the provider's own id (the Models screen's adds). Not in the line: nothing is installed, and
     * takingNames (config.js) orders their names with a sync's: both take the first free name, and both are refused when the ability has that id (refuseHeld).
     * @param {string} providerId @param {string} abilityId @param {import('./contract.js').ListedModel} listed @returns {Promise<string>} the model's id
     */
    addListedModel: (providerId, abilityId, listed) => addListedModel({ ws, locale, sources: providers() }, providerId, abilityId, listed),
    /**
     * A voice needs one its server knows, which only its list says (the probe of 2026-11-20: HeyGen, Google, xAI, Mistral and Kokoro answered
     * 400 to a request with no voice; Fish Audio and ByteDance take none): the list's entry for this id (case ignored), read for up to
     * REQUEST_MS (a router's is 57 KB, 47 ms), is added as the list's Add adds it, named by its id. With no list to read, or an id it lacks,
     * the ability's voice, as before. A chat list (hundreds) is not read. sameConnection, asked after the read: whether the add lands under
     * the connection the list was read under; if not, the list's voice is not used. @param {string} providerId @param {string} abilityId @param {string} providerModelId @param {() => Promise<boolean>} [sameConnection]
     * @returns {Promise<string>} the model's id
     */
    addModelById: async (providerId, abilityId, providerModelId, sameConnection = async () => true) => {
      const rec = (await readConfig(ws)).providers[providerId];
      /** @type {import('./contract.js').ListedModel[]} */
      let listed = [];
      if (rec && providerOf(rec).abilities[abilityId]?.kind === 'voice') await within(service.listModels(providerId, abilityId).then((all) => { listed = all; }), REQUEST_MS);
      const wanted = providerModelId.toLowerCase();
      const found = listed.find((m) => m.providerId.toLowerCase() === wanted);
      if (!found || !(await sameConnection())) return addModelById({ ws, sources: providers() }, providerId, abilityId, providerModelId);
      const { name: _, loaded: __, ...start } = found; // named by its id; loaded is said on a list, never kept
      return addListedModel({ ws, locale }, providerId, abilityId, start);
    },
    /**
     * Add's tap on a provider with code: its plugin, with what it requires; then null when the plugin has its own
     * Add flow (a panel, decision 15), which adds it, or the provider added. @param {string} plugin
     * @param {{ official?: boolean, roles?: 'recommended' | 'free' | null, filled?: string[], costs?: Record<string, string> }} [o] @returns {Promise<string | null>} the provider's id
     */
    async startAdd(plugin, { official, roles, filled, costs } = {}) {
      const had = (await plugins.installed())[plugin];
      await queued(() => service.installProvider(plugin, { official }));
      if (setupOf(plugins.registry, plugin)?.panel) {
        if (!had) brought.add(plugin);
        return null;
      }
      try {
        return await service.addProvider(plugin, { official, roles, filled, costs });
      } catch (e) {
        // As a failed add: the plugin it brought goes.
        if (!had && !Object.values((await readConfig(ws)).providers).some((p) => p.plugin === plugin)) await drop(plugin, 'system').catch(() => {});
        throw e;
      }
    },
    /** Leaving a plugin's own Add flow: one Add's tap installed, with no provider from it, goes, as before the tap. @param {string} plugin */
    leaveAdd: (plugin) => queued(async () => {
      if (brought.delete(plugin) && !Object.values((await readConfig(ws)).providers).some((p) => p.plugin === plugin)) await drop(plugin, 'system');
    }),
    /**
     * After a restore brought providers back with the settings: the plugins they use, as spec §12.3 says. A record may name any
     * plugin (an archive can be crafted), so only a model provider's is installed, checked before any download, and one this
     * installed that then brings no provider goes again, with what only it required. Then annai's own the file listed (COMING), on or
     * off as it says: a provider's plugin listed there comes by the list, not by the provider. What couldn't be had stays to come, until it is
     * here or annai's catalog hasn't it: finishRestore. imported: the same import brought a third party's plugins, switched off: those
     * stay as they came, with no line.
     * @param {{ imported?: boolean }} [o] @returns {Promise<{ installed: string[], listed: string[], failed: string[], later: boolean }>}
     *   installed: the names of the plugins that came for the providers; listed: of those the file listed besides; failed: a line for each reason, naming
     *   what it holds back, each ended as a sentence (the last may be a card's last); later: the connection failed, so annai tries again by itself once there is one
     */
    restorePlugins: ({ imported = false } = {}) => queued(async () => {
      await ready;
      await splitOldKoe(ws).catch(() => {}); // an old backup's one Koe list, written split as at start-up (spec §9.6)
      await keepConnections(ws).catch(() => {}); // its providers' extra headers, moved as at start-up (spec §9.9)
      await pluginsCanLoad();
      const had = await plugins.installed();
      /** @type {import('./official.js').CatalogPlugin[] | Error} */
      const catalog = await officialPlugins({ fetch: get, base }).catch((e) => e);
      /** Whether a plugin describes a model provider: by annai's catalog, or by its own manifest when installed from elsewhere. @param {string} id */
      const isProvider = async (id) => {
        const entry = Array.isArray(catalog) ? catalog.find((x) => x.id === id) : undefined;
        if (entry) return makesProvider(entry);
        if (had[id]) return Boolean((await plugins.manifestOf(id).catch(() => null))?.provider);
        // With no list, the names tell them apart: a third party's isn't brought by a later try.
        if (!Array.isArray(catalog) && OFFICIAL_IDS.includes(id)) throw catalog;
        throw new PluginError(id, /* en */ "its plugin isn't annai's own. Install it again from where it came from.", { shown: t`Its plugin isn't annai's own. Install it again from where it came from.` });
      };
      /** @type {Map<string, string[]>} each reason, and the providers it holds back */
      const failed = new Map();
      let again = false;
      const fail = (/** @type {any} */ e, /** @type {string} */ name) => {
        // The screens' words where the error has them: these lines are for the import screen alone.
        const why = typeof e?.shown === 'string' ? e.shown : thrownWords(e).replace(/^[\w.-]+: /, '');
        failed.set(why, [...(failed.get(why) ?? []), name]);
        again ||= e?.again === true;
      };
      /** @type {Record<string, { name?: string, on?: boolean }> | null} */
      const named = await ws.readJSON(SYS_PLUGINS, COMING).catch(() => null) ?? null;
      for (const rec of Object.values((await readConfig(ws)).providers)) {
        if (named?.[rec.plugin]) continue;
        const p = providerOf(rec);
        if (imported && had[rec.plugin]?.enabled === false && had[rec.plugin].source !== 'official') continue;
        try {
          /* en */
          if (!(await isProvider(rec.plugin))) throw new PluginError(rec.plugin, "the plugin it names doesn't provide models, so it wasn't installed.", { shown: t`The plugin it names doesn't provide models, so it wasn't installed.` });
          await service.installProvider(rec.plugin);
          for (const a of Object.values(p.abilities)) if (a.on) await ensure(a.type);
        } catch (e) {
          fail(e, p.name);
        }
        if (!had[rec.plugin] && (await plugins.installed())[rec.plugin] && !providers().some((x) => x.plugin === rec.plugin)) await drop(rec.plugin, 'system').catch(() => {});
      }
      const left = { ...named };
      /** @type {Set<string>} */
      const listed = new Set();
      for (const [id, { name, on }] of Object.entries(left)) {
        try {
          if (!(await plugins.installed())[id]) {
            if (!Array.isArray(catalog)) throw catalog;
            const entry = catalog.find((x) => x.id === id);
            if (!entry) {
              delete left[id];
              /* en */
              throw new PluginError(id, "isn't in annai's catalog.", { shown: t`It isn't in annai's catalog.` });
            }
            if (on) await addFromCatalog(plugins, id, { fetch: get, base, catalog });
            else {
              await plugins.install(await download(entry, { fetch: get, base }), { source: 'official' });
              await plugins.setEnabled(id, false);
            }
            listed.add(id);
          }
          delete left[id];
        } catch (e) {
          fail(e, officialName(id, String(name ?? id)));
        }
      }
      // By the list as it is now: another restore may have written its own while this one downloaded.
      const still = Object.fromEntries(Object.entries(await ws.readJSON(SYS_PLUGINS, COMING).catch(() => null) ?? {}).filter(([id]) => !named?.[id] || left[id]));
      if (named && (again || Object.keys(still).length)) await ws.write(SYS_PLUGINS, COMING, still, { author: 'system' });
      else if (named) await forget(store, SYS_PLUGINS, { files: (p) => p === COMING, history: (p) => p === COMING });
      const now = await plugins.installed();
      const names = (/** @type {(id: string) => boolean} */ which) => Object.keys(now).filter((id) => !had[id] && which(id)).map((id) => String(now[id].name ?? id));
      return { installed: names((id) => !listed.has(id)), listed: names((id) => listed.has(id)), failed: [...failed].map(([why, names]) => asSentence(t`${list(names, 'plain')}: ${why}`)), later: Boolean(named && again) };
    }),
    /** Finishes a restore whose plugins couldn't all be had (offline, or annai closed meanwhile): at a start and on coming online. Nothing to do costs one read. */
    async finishRestore() {
      await ready;
      if (await store.tx(['files'], 'readonly', (t) => t.getFile(SYS_PLUGINS, COMING))) await service.restorePlugins();
    },
    /**
     * The featured start's plugin, installed in the background while no provider exists (spec §9.8); not a
     * tap, so one switched off stays off. @param {string} plugin @returns {Promise<import('./providers.js').ProviderSource | null>} null: a provider exists
     */
    prepareStart: (plugin) => queued(async () => {
      if (Object.keys((await readConfig(ws)).providers).length) return null;
      return service.installProvider(plugin, { official: true, tap: false });
    }),
    /**
     * Removes a provider: its key, models and their places in roles (spec §4.9). The last provider
     * made from a plugin takes that plugin with it, then the official protocol plugins nothing needs
     * any more (decision 10). @param {string} id @returns {Promise<{ plugin: string | null, protocols: string[] }>}
     */
    async removeProvider(id) {
      const rec = (await readConfig(ws)).providers[id];
      if (!rec) return { plugin: null, protocols: [] };
      // What it keeps of the conversations is deleted first, while its key is here (spec §4.9); what is left was named before the tap.
      for (const m of await releasing(id, () => removeProviderRecords(ws, id), true)) bench.clear(m);
      const last = !Object.values((await readConfig(ws)).providers).some((p) => p.plugin === rec.plugin) && Boolean((await plugins.installed())[rec.plugin]);
      return { plugin: last ? rec.plugin : null, protocols: last ? await drop(rec.plugin) : await pruned() };
    },
    /**
     * What removing a provider would take with it, for the words by Remove: its plugin when it is the
     * last made from it, and the protocol plugins nothing would need then. @param {string} id
     * @returns {Promise<{ plugin: string | null, protocols: string[] }>}
     */
    async removalOf(id) {
      const cfg = await readConfig(ws);
      const rec = cfg.providers[id];
      if (!rec) return { plugin: null, protocols: [] };
      const left = Object.values(cfg.providers).filter((p) => p.id !== id);
      const plugin = !left.some((p) => p.plugin === rec.plugin) && (await plugins.installed())[rec.plugin] ? rec.plugin : null;
      return { plugin, protocols: await pruneable(plugins, inUse(left), new Set(plugin ? [plugin] : [])) };
    },
    /**
     * Uninstalls a provider plugin (spec §4.9): the providers made from it go first, each with its key,
     * models and places in roles, then the plugin, then the protocol plugins nothing needs any more.
     * @param {string} plugin
     */
    async removeProviderPlugin(plugin) {
      for (const p of Object.values((await readConfig(ws)).providers)) if (p.plugin === plugin) await service.removeProvider(p.id);
      await drop(plugin);
    },
    /**
     * Install fresh over a provider plugin: what its providers keep at the provider is deleted first, while their keys are here, as at Remove;
     * work is the install, whose one write takes their records (PluginHost.install's fresh).
     * @template T @param {string} plugin @param {() => Promise<T>} work @returns {Promise<T>}
     */
    async startingFresh(plugin, work) {
      const made = Object.values((await readConfig(ws)).providers).filter((p) => p.plugin === plugin);
      return made.reduce((next, p) => () => releasing(p.id, next, true), work)();
    },
    /**
     * Switches an ability on or off, saved at once. Turning one on installs its official protocol
     * first; when that can't be done (offline), it says so and stays off.
     * @param {string} providerId @param {string} abilityId @param {boolean} on
     */
    async setAbility(providerId, abilityId, on) {
      const find = async () => {
        const rec = (await readConfig(ws)).providers[providerId];
        const a = rec ? providerOf(rec).abilities[abilityId] : undefined;
        if (!rec || !a) throw new ProviderError('not-found', /* en */ 'That provider or ability no longer exists.', { said: { code: 'provider-gone' } });
        return { rec, a };
      };
      if (on) await ensure((await find()).a.type);
      const { rec } = await find();
      const { on: _, ...mine } = rec.user?.abilities?.[abilityId] ?? {};
      const layer = providerBase(rec).abilities[abilityId]?.on === on ? mine : { ...mine, on };
      await saveProvider(ws, { ...rec, user: { ...rec.user, abilities: { ...rec.user?.abilities, [abilityId]: layer } } });
      await service.unbench(providerId);
    },
    /**
     * "Use the recommended models" (or the free ones): each ability the suggestion names that is off by its description's
     * default (or new in an update) is switched on first, installing its protocol (a setup action); one the user switched
     * off stays off. Then every role it can fill is filled, Koe's too, whatever a switch did.
     * @param {string} providerId @param {string} which @returns {Promise<{ on: string[], failed: { name: string, error: unknown }[] }>} the abilities by name
     */
    async useSuggestion(providerId, which) {
      const cfg = await readConfig(ws);
      const rec = cfg.providers[providerId];
      const src = providers().find((s) => s.plugin === rec?.plugin);
      if (!rec || !src) throw new ProviderError('not-found', /* en */ "That provider no longer exists, or its plugin isn't running.", { said: { code: 'provider-off' } });
      // Only roles this annai knows switch an ability on (one it doesn't is skipped, as the description check has it).
      const named = new Set(Object.entries(src.provider.roles?.[which] ?? {}).filter(([r]) => ROLE_KINDS[r] || OLD_KOE[r]).flatMap(([, ids]) => ids));
      /** @type {{ on: string[], failed: { name: string, error: unknown }[] }} */
      const out = { on: [], failed: [] };
      for (const a of Object.values(providerOf(rec).abilities)) {
        if (a.on || (rec.user?.abilities?.[a.id]?.on === false && !rec.template?.added?.includes(a.id))) continue;
        if (!Object.values(cfg.models).some((m) => m.provider === providerId && m.ability === a.id && named.has(modelOf(m).providerId))) continue;
        try {
          await service.setAbility(providerId, a.id, true);
          out.on.push(abilityName(a, { shown: plugins.shownOf(rec.plugin)?.provider }));
        } catch (error) {
          out.failed.push({ name: abilityName(a, { shown: plugins.shownOf(rec.plugin)?.provider }), error });
        }
      }
      await useSuggestion({ ws }, providerId, src, which);
      return out;
    },
    /**
     * Marks a provider's key as on its free tier, or not, saved at once: on, its calls cost nothing.
     * @param {string} providerId @param {boolean} on
     */
    async setFree(providerId, on) {
      const rec = (await readConfig(ws)).providers[providerId];
      if (!rec) throw new ProviderError('not-found', /* en */ 'That provider no longer exists.', { said: { code: 'provider-removed' } });
      const { free: _, ...user } = rec.user ?? {};
      await saveProvider(ws, { ...rec, user: on ? { ...user, free: true } : user });
    },
    /**
     * A role call with fallback, traced in scope (spec §9.6).
     * @param {{ role?: string, request: import('./contract.js').Request, level?: string, onEvent?: (e: import('./contract.js').StreamEvent) => void,
     *   signal?: AbortSignal, scope?: string, record?: { tag?: string, wake?: string, prefix?: string, context?: { from: number, to: number }, keepParts?: boolean },
     *   prefer?: string, borrow?: boolean, repairImages?: Parameters<typeof callRole>[0]['repairImages'], speech?: Parameters<typeof callRole>[0]['speech'], firstOutputMs?: number, read?: Parameters<typeof callRole>[0]['read'], readings?: Parameters<typeof callRole>[0]['readings'], askResting?: boolean, standIn?: boolean, keepNative?: boolean, shared?: boolean, linkRetries?: boolean, link?: { tries: number } }} c
     *   keepNative: Shiori's own turns: each reply as the provider returned it, to send back within the turn (the keep-reasoning design §4)
     *   shared: a half's turn while the other half sends too: its send is timed on twice its bytes (callOnce)
     *   prefer: the model whose cache is warm, tried first; borrow: warm housekeeping continues the conversation's kept chain and deletes its own response; repairImages: fixes a refused photo (spec §9.6, §9.9); speech: resolves heard
     *   speech for each attempt (§10.3); firstOutputMs: how long the first words may take, when not the role's own setting
     *   read: what a model a photo or PDF in the newest message kept out gets in its place, for the second pass (§9.6); readings: what
     *   the conversation kept of its files (§7.2); standIn: a turn's own call, whose models passed over for a heard line nothing hears are asked again with
     *   it as not transcribed (callRole); linkRetries: false for a call nobody waits on, as callRole's; link: the link's tries shared with other calls (callRole's)
     */
    async call({ role = 'main', request, level, onEvent, signal, scope = SYS, record, prefer, borrow, repairImages, speech, firstOutputMs, read, readings, askResting, standIn, keepNative, shared, linkRetries, link }) {
      await ready;
      const keys = new Map();
      const run = callRole({
        role, request, level, config: await readConfig(ws, keys), types: types(), keyFor: async (id) => keys.get(id) ?? null, bench, missing: whyNoPlugins(),
        fetch: get, signal, onEvent, trace: modelTrace(store, scope), registry: plugins.registry, record, prefer, borrow, repairImages, uploads, speech, firstOutputMs, read, readings, askResting, standIn, keepNative, shared, linkRetries, link, kept, scope, tally: ws,
      });
      if (!record?.keepParts && !borrow) return run;
      inflight.add(run);
      try {
        return await run;
      } finally {
        inflight.delete(run);
        // A deletion the turn left (one that failed, a chain gone), sent in the background.
        kept.count().then((n) => { if (n.waiting) drainKept().catch(() => {}); }, () => {});
      }
    },
    /** Sends the kept turns' deletions waiting (G2). */
    drainKept: () => drainKept(),
    /** A removed trip's kept turns, deleted (spec §4.9). @param {string} scope */
    forgetScope: (scope) => {
      forgetPhotoHashes(); // the photos sent from it, held in memory for their uploads' hashes (spec §4.9)
      return forgetSoon({ scope });
    },
    /** An ability's kept turns, its switch saved off. @param {string} endpoint */
    forgetEndpoint: (endpoint) => forgetSoon({ endpoint }),
    /**
     * An ability's photo uploads, its switch saved off: all of annai's there deleted, in the background; one not deleted now goes at the
     * next start's sweep, which deletes them all while the switch is off. @param {string} endpoint
     */
    forgetUploads: async (endpoint) => {
      const list = (await sweepable(endpoint.split('/')[0])).filter((to) => to.endpoint.id === endpoint);
      sweep(list).then(() => uploads.forget(endpoint)).catch(() => {});
    },
    /** annai's photo uploads over 48 hours old deleted, and all of those where the switch is off (spec §4.8): on coming online. */
    sweepUploads: () => sweepNow(),
    /** A key or address changing, or the key going: what the provider keeps goes first, with the old key. @template T @param {string} id @param {() => Promise<T>} save */
    reconnect: (id, save) => releasing(id, save),
    /**
     * Before Erase: nothing more is kept; the calls under way settle, for up to 5 s (each deleting what it kept); then
     * every kept turn is deleted, for up to timeoutMs. How many are left. @param {{ timeoutMs?: number }} [o] @returns {Promise<{ left: number }>}
     */
    async forgetAll({ timeoutMs = 10_000 } = {}) {
      erasing = true;
      forgetPhotoHashes();
      await within(Promise.allSettled([...inflight]), 5000);
      // Whatever a call under way did not settle in time, and what a page killed before left pending, is deleted before the wipe too.
      await kept.release();
      await kept.queue();
      // And every photo annai uploaded where it deletes them, beside the turns, within the same time.
      await within(Promise.all([drainFor(timeoutMs), sweepable().then((list) => sweep(list, { all: true }))]), timeoutMs);
      const n = await kept.count();
      return { left: n.turns + n.waiting };
    },
    /**
     * What providers keep (G2), for words before a removal: turns, deletions waiting, days until the last expires, who.
     * plugin: its providers' together. @param {{ scope?: string, provider?: string, endpoint?: string, plugin?: string }} [o] @returns {Promise<{ turns: number, waiting: number, days: number, who: string[] }>}
     */
    async keptCount(o = {}) {
      const cfg = await readConfig(ws);
      const n = await kept.count(o.plugin ? { provider: Object.values(cfg.providers).filter((p) => p.plugin === o.plugin).map((p) => p.id) } : o);
      const who = new Set();
      for (const e of n.endpoints) {
        const pRec = cfg.providers[e.split('/')[0]];
        if (!pRec) continue;
        const p = providerOf(pRec);
        who.add(keeperOf(types().get(p.abilities[e.slice(e.indexOf('/') + 1)]?.type ?? '')?.keeps, pRec.plugin, p.name).name);
      }
      return { turns: n.turns, waiting: n.waiting, days: n.until ? Math.ceil((n.until - Date.now()) / 86_400_000) : 0, who: [...who] };
    },
    /**
     * One chat model, no fallback ("Try this model"), at main's reasoning level, traced as a "try"
     * turn. A resting model is asked all the same, a failure doesn't rest it, and an answer ends its rest.
     * @param {{ modelId: string, request: import('./contract.js').Request, onEvent?: (e: import('./contract.js').StreamEvent) => void, signal?: AbortSignal }} c
     */
    async callModel({ modelId, request, onEvent, signal }) {
      await resolve(modelId, { install: true }); // a setup action: its protocol may be installed; a model gone throws
      const keys = new Map();
      const config = await readConfig(ws, keys);
      const r = await callRole({
        role: 'try', models: [modelId], level: config.roles.main?.level, request, config, types: types(), keyFor: async (id) => keys.get(id) ?? null, bench: new Bench(),
        fetch: get, signal, onEvent, trace: modelTrace(store, SYS), registry: plugins.registry, uploads, tally: ws,
        record: { keepParts: true }, // declining is its answer here: a person reads the words
      });
      bench.clear(modelId);
      return r;
    },
    /**
     * A quick decision (spec §9.7), recorded as a decide event.
     * @param {{ prompt: string, options: { id: string, label: string }[], threshold?: number, scope?: string, tag?: string }} c
     *   tag: whose decision it is ("plugin:<id>"), kept on its entries
     * @returns {Promise<Record<string, number>>}
     */
    async decide({ prompt, options, threshold, scope = SYS, tag }) {
      const cfg = await readConfig(ws);
      const firstId = candidates(cfg, 'decide')[0];
      const first = firstId && cfg.models[firstId] ? modelOf(cfg.models[firstId]) : null;
      // The main model is asked at level off (or the nearest it has), so a quick decision stays quick.
      const call = (/** @type {string} */ role, /** @type {any} */ request) => service.call({ role, request, scope, ...(role === 'decide' ? {} : { level: 'off' }), record: { tag: tag ?? 'decide' } });
      const r = await decideWith({ prompt, options, threshold, call, logprobs: Boolean(first?.logprobs) });
      // A plugin's own prompt (annai.llm.decide) may quote an address with a name and password: blanked, then cut.
      const said = (await withoutSecrets(store, prompt)).slice(0, 500);
      await logEvent(store, scope, { type: 'decide', data: { prompt: said, options: options.map((o) => o.id), result: r.probabilities, by: r.by, ...(tag ? { tag } : {}) } }).catch(() => {});
      return r.probabilities;
    },
    /**
     * A live session with one realtime model (K4), traced in scope: annai opens it at the ability's origin, with the key
     * in the trace's secrets. The provider's refusal before it is ready rests the model (restOnRefusal).
     * @param {string} modelId @param {Omit<import('./contract.js').LiveSetup, 'audioIn' | 'audioOut'> & Partial<import('./contract.js').LiveSetup>} setup
     * @param {{ scope?: string, wake?: string, output?: { sampleRate: number, baseLatency?: number, outputLatency?: number } }} [o] output: the phone's sound, traced as it is ready
     * @returns {Promise<import('../realtime/open.js').LiveSession>}
     */
    async live(modelId, setup, { scope = SYS, wake, output } = {}) {
      const { type, endpoint, ability, model, key, secret } = await resolve(modelId);
      if (!type.realtime || !type.audio) throw new ProviderError('bad-request', /* en */ `${model.name} isn't a live voice model.`, { said: { code: 'not-live', name: model.name } });
      const trace = modelTrace(store, scope);
      learnSecrets(trace, endpoint, secret);
      const tunables = { ...endpoint.tunables, ...model.tunables, ...liveTunables.get(modelId) };
      const session = openLive({
        type, endpoint, ability, model, key, tunables, setup, trace,
        registry: plugins.registry, wake, output, ...(openSocket ? { socket: openSocket } : {}),
      });
      // What a refusal taught the protocol (its language hints, its proactive audio) is remembered, even when the reopened session then
      // fails, so the next need not pay a refused socket. Only the keys it changed: what the user edits meanwhile still reaches the next session.
      const learned = () => {
        const taught = Object.fromEntries(Object.entries(session.tunables).filter(([k, v]) => tunables[k] !== v));
        if (Object.keys(taught).length) liveTunables.set(modelId, { ...liveTunables.get(modelId), ...taught });
      };
      session.ready.then(learned, learned);
      restOnRefusal(session, () => bench.bench(modelId, COOLDOWN_MS));
      return session;
    },
    /**
     * Speech to text with one transcription model (spec §10.2), traced in scope.
     * languages: what the user speaks, for the model's language hint; shared: a half's turn's, while the other half sends too: its send is
     * timed on twice its bytes (speechCall); onEvent: told `sending` on and off around the recording's send (speechCall), for her turn's dock
     * @param {{ modelId: string, audio: { data: Uint8Array, mediaType: string, seconds?: number }, scope?: string, signal?: AbortSignal, wake?: string, languages?: import('./contract.js').Languages, shared?: boolean, onEvent?: (e: import('./contract.js').StreamEvent) => void }} c
     */
    async transcribe({ modelId, audio, scope = SYS, signal, wake, languages, shared, onEvent }) {
      return speechCall({ ...(await speechOf(modelId, 'in', scope)), audio, fetch: get, signal, registry: plugins.registry, wake, shared, ...(languages ? { languages } : {}), ...(onEvent ? { onEvent } : {}) });
    },
    /**
     * A voice clip of one text from one voice (spec §10.1), traced in scope. plays: what the device plays, for a format of 'auto';
     * stream: the caller plays a stream, which a voice that streams gives (G3); extraMs: added to the voice's wait for this call, for a whole
     * piece made ahead (plan ahead, part 5: its speech's length), so the traveller's "Wait for the voice" stays as it is for what is said now.
     * @param {{ modelId: string, text: string, scope?: string, signal?: AbortSignal, wake?: string, plays?: string[], stream?: boolean, unstyled?: boolean, extraMs?: number }} c
     */
    async synthesize({ modelId, text, scope = SYS, signal, wake, plays, stream, unstyled, extraMs = 0 }) {
      const speech = await speechOf(modelId, 'out', scope);
      return speechCall({ ...speech, timeoutMs: speech.timeoutMs + extraMs, text, fetch: get, signal, registry: plugins.registry, wake, plays, stream, unstyled });
    },
    /**
     * The quick-decision gate (spec §10.4): one decision whose question may carry heard speech,
     * and no fallback to the main model: below the threshold the answer is 'unsure'.
     * @param {{ prompt: string, options: { id: string, label: string }[], parts?: import('./contract.js').Part[], speech?: Parameters<typeof callRole>[0]['speech'],
     *   scope?: string, threshold?: number }} c
     */
    async gate({ prompt, options, parts, speech, scope = SYS, threshold }) {
      const cfg = await readConfig(ws);
      const firstId = cfg.roles.decide?.models?.[0];
      const first = firstId && cfg.models[firstId] ? modelOf(cfg.models[firstId]) : null;
      const call = (/** @type {string} */ role, /** @type {any} */ request) => service.call({ role, request, scope, speech, record: { tag: 'gate' } });
      const r = await decideWith({ prompt, options, threshold, call, logprobs: Boolean(first?.logprobs), parts, fallback: false });
      // Its lines are the last said (typed chat among them), which may quote an address with a name and password: blanked, then cut.
      const said = (await withoutSecrets(store, prompt)).slice(0, 500);
      await logEvent(store, scope, { type: 'decide', data: { prompt: said, options: options.map((o) => o.id), result: r.probabilities, by: r.by, gate: true } }).catch(() => {});
      return r;
    },
    /**
     * The Test button for one model; what it found is recorded on the model (spec §9.8). What it
     * says may hold the provider's own words: shown with every key blanked (§9.9). A realtime model's
     * opens a live session that must answer aloud (K4); onAudio gets its voice, to play.
     * @param {string} modelId @param {{ onAudio?: (data: Uint8Array, format: import('./contract.js').AudioFormat) => void }} [o]
     */
    async test(modelId, { onAudio } = {}) {
      const { type, endpoint, ability, model, key } = await resolve(modelId, { install: true });
      // Test asks at the level of the first role that asks this model at one.
      const { roles } = await readConfig(ws);
      const r = /** @type {const} */ (['main', 'koe-classic', 'utility']).find((x) => roles[x]?.models.includes(modelId) && roles[x].level !== 'off');
      const role = r ? { id: r, level: roles[r].level } : undefined;
      /* en */ const result = !type.realtime ? await testModel({ type, endpoint, ability, model, key, fetch: get, probe, role, uploads })
        : await service.live(modelId, { instructions: 'This is a connection test. Answer in a word or two.', context: '', tools: [] })
          .then((s) => testLive(s, { onAudio: onAudio ? (d) => onAudio(d, s.audioOut) : undefined }), (e) => ({ ok: false, steps: [{ step: /** @type {const} */ ('access'), ok: false, detail: explain(e) }] }));
      const found = Object.fromEntries(result.steps.map((s) => [s.step, s.ok]));
      if (found.access && found.key !== false) bench.clear(modelId); // reachable with a working key: no reason to rest
      await markVerified(ws, modelId, { ...found, at: Date.now() });
      // With the keys unread the steps' words are notes, and their ok flags stay (found above is kept as it was).
      return withoutSecretsIn(store, result);
    },
    /**
     * Puts a provider's models back in use after its settings or key change: the user may have
     * fixed what made them fail. @param {string} providerId
     */
    async unbench(providerId) {
      for (const m of Object.values((await readConfig(ws)).models)) if (m.provider === providerId) bench.clear(m.id);
    },
    /** Tries each reasoning level of one model, and records which work (spec §9.3). @param {string} modelId */
    async testLevels(modelId) {
      const { type, endpoint, model, key } = await resolve(modelId, { install: true });
      // Strict: a level's outcome is what the screen and the stored record read ('ok' or not), so with the keys unread a note can't stand in for it.
      const levels = await withoutSecretsIn(store, await testLevels({ type, endpoint, model, key, fetch: get }), { strict: true });
      await markVerified(ws, modelId, { levels, levelsAt: Date.now() });
      return levels;
    },
    /**
     * The models one of a provider's abilities offers: its "Fetch model list" (spec §9.2), a setup action.
     * @param {string} providerId @param {string} abilityId @returns {Promise<import('./contract.js').ListedModel[]>}
     */
    async listModels(providerId, abilityId) {
      const keys = new Map();
      const rec = (await readConfig(ws, keys)).providers[providerId];
      const provider = rec ? providerOf(rec) : null;
      const ability = provider?.abilities[abilityId];
      if (!rec || !provider || !ability) throw new ProviderError('not-found', /* en */ 'That provider or ability no longer exists.', { said: { code: 'provider-gone' } });
      await ensure(ability.type);
      const { type, endpoint, key } = /** @type {NonNullable<Awaited<ReturnType<typeof reach>>>} */ (await reach(rec, keys, abilityId));
      if (!type.run) sameOrigin(endpoint, endpoint.baseUrl, ability); // the typed address first, as callOnce: no list's code is called with one that doesn't parse, a run type's left out (it may need no address)
      /**
       * A list request: to the ability's address only, never following a redirect. Failing, it says in
       * words, by host, whether the server doesn't allow web apps or can't be reached (spec §9.8). @param {string} url @param {RequestInit} [init]
       */
      const send = async (url, init = {}) => {
        sameOrigin(endpoint, url, ability);
        /** @type {Response} */
        let res;
        try {
          res = await get(url, { ...init, redirect: 'manual' });
        } catch (e) {
          let host = '';
          try {
            host = new URL(url).host;
          } catch {
            // not an address: the words say "this address", the kind's
          }
          /* en */
          const at = host || 'this address';
          if (await probe(url)) {
            /* en */
            throw new ProviderError('blocked', `${at} doesn't allow web apps like annai to call it (no CORS headers), so annai can't list or use its models from a browser. If the provider has another address, try it, or ask the provider to allow browser access.`, { cause: e, said: host ? { code: 'cors', host } : { code: 'kind' } });
          }
          throw new ProviderError('unreachable', /* en */ `annai couldn't reach ${at}. Check the address and your connection.`, { cause: e, said: host ? { code: 'unreachable', host } : { code: 'kind' } });
        }
        noRedirect(res, endpoint);
        return res;
      };
      /** The protocol's own list. @returns {Promise<import('./contract.js').ListedModel[]>} */
      const protocolList = async () => {
        if (type.list) return type.list({ endpoint, key });
        if (!type.listRequest || !type.readList) throw new ProviderError('bad-request', /* en */ `${ability.name} can't list its models here. Add them by id.`, { said: { code: 'no-list', ...saidAbility(ability) } });
        const r = type.listRequest({ endpoint, key });
        const res = await send(r.url, { headers: r.headers });
        if (!res.ok) {
          throw typeError(type, res.status, await res.text().catch(() => ''), res.headers);
        }
        // The body read as annai's own, by position (as callOnce's): one that breaks off is the link's, one that isn't JSON most likely a wrong address's (a web page's); neither is a plugin's bug.
        const text = await res.text().catch((e) => { throw new ProviderError('network', /* en */ 'The connection dropped.', { cause: e, said: { code: 'kind' } }); });
        /** @type {any} */
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch (e) {
          throw new ProviderError('not-found', /* en */ "The model list isn't JSON: the address may be a web page, not the provider's API.", { cause: e, said: { code: 'kind' } });
        }
        return type.readList(parsed);
      };
      // A provider plugin's own list, in the protocol's place (decision 22); a bug in it counts against it.
      const list = setupOf(plugins.registry, rec.plugin)?.list;
      if (!list) return protocolList();
      try {
        const got = await list({ ability: abilityId, endpoint, key, fetch: send, protocolList });
        if (!Array.isArray(got)) {
          // No list is neither a success nor a crash (the plugin's own words, as its error would be): the protocol's list answers, and the Trace says what it gave.
          /* en */ plugins.registry.threw(rec.plugin, 'provider list', new Error(/* en */ `its list() gave ${got === null ? 'null' : typeof got}, not an array of models`));
          return protocolList(); // not awaited: a failure of the protocol's own list is not this plugin's
        }
        plugins.registry.succeeded(rec.plugin); // its list returned a list: its plugin's run of failures is over
        return got.filter((m) => typeof m?.providerId === 'string' && m.providerId);
      } catch (e) {
        if (!isPluginBug(e)) throw e;
        /* en */ plugins.registry.fail(rec.plugin, 'provider list', e);
        return protocolList();
      }
    },
  };
  return service;
}

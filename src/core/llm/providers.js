import { CHAT_ROLES, readConfig, newProvider, newModel, saveProvider, saveModel, saveRoles, setKey, modelOf, modelBase, providerOf, takingNames, SPEECH_ROLES, SPEECH_DEFAULTS, STAND_INS, KOE_ROLES, KOE_REALTIME, KOE_CLASSIC } from './config.js';
import { ROLE_KINDS } from './provider-desc.js';
import { pricesAt } from './cost.js';
import { t } from '../l10n.js';
import { readAppSettings } from '../settings.js';
import { readingOrder } from '../languages.js';
import { browserVoiceFor } from '../voice/where.js';

/**
 * Providers made from provider plugins' descriptions (spec §9.8): its values are the template layer of
 * a provider and its models, which follows the plugin's updates while the user's layer stays (§9.2).
 * @typedef {{ plugin: string, name: string, version: string, provider: import('./provider-desc.js').ProviderDesc }} ProviderSource
 *   what a started provider plugin registers
 * @typedef {import('../workspace.js').Workspace} Workspace
 * @typedef {import('../types.js').Store} Store
 * @typedef {import('./config.js').Roles} Roles
 * @typedef {import('./config.js').ModelRecord} ModelRecord
 * @typedef {import('./config.js').ProviderValues} ProviderValues
 * @typedef {{ key?: string | null, roles?: 'recommended' | 'free' | null, name?: string, baseUrl?: string,
 *   abilities?: Record<string, { on: boolean, baseUrl?: string }>, filled?: string[], costs?: Record<string, string>, free?: boolean }} AddOptions
 *   roles: the suggestion for chat roles still empty (by default "free": nothing that costs money goes in a role by itself, §9.8);
 *   abilities: on or off, and an address of their own; filled: gets the roles the add changed; free: the key is on the provider's free tier, so its models cost nothing; costs: gets, for each of them filled with a model that costs money, that model's name
 */

/** A provider's template layer: notes, keyUrl and models stay in the description. @param {ProviderSource} src @returns {ProviderValues} */
export function providerValues(src) {
  const d = src.provider;
  /** @type {ProviderValues} */
  const v = { name: src.name, baseUrl: d.baseUrl ?? '' };
  if (d.headers) v.headers = d.headers;
  if (d.keyHeader) v.keyHeader = d.keyHeader;
  if (d.local) v.local = true;
  v.abilities = Object.fromEntries(Object.entries(d.abilities).map(([id, a]) => [id, {
    kind: a.kind, type: a.type, on: a.on !== false,
    ...(a.name ? { name: a.name } : {}), ...(a.baseUrl ? { baseUrl: a.baseUrl } : {}), ...(a.tunables ? { tunables: a.tunables } : {}),
    ...(a.extraBody ? { extraBody: a.extraBody } : {}), ...(a.modelDefaults ? { modelDefaults: a.modelDefaults } : {}),
  }]));
  return v;
}

/** The description's models, by "<ability>/<provider model id>". @param {ProviderSource} src */
const descModels = (src) => Object.entries(src.provider.abilities).flatMap(([ability, a]) => (a.models ?? []).map((m) => ({ ability, key: `${ability}/${m.providerId}`, values: m })));

/** A name, or "name (2)", "name (3)"…: the first not taken, which it takes. @param {string} name @param {Set<string>} taken lower-case names */
function freeName(name, taken) {
  let unique = name;
  for (let i = 2; taken.has(unique.toLowerCase()); i++) unique = `${name} (${i})`;
  taken.add(unique.toLowerCase());
  return unique;
}

/** Every model's name, lower-case: what freeName takes from. @param {import('./config.js').ModelConfig} cfg */
const names = (cfg) => new Set(Object.values(cfg.models).map((m) => modelOf(m).name.toLowerCase()));

/** A model under its name, or the first "name (2)"… no other model has. @param {ModelRecord} rec @param {Set<string>} taken lower-case names */
function named(rec, taken) {
  const name = modelOf(rec).name;
  const unique = freeName(name, taken);
  if (unique !== name) rec.user = { ...rec.user, name: unique };
  return rec;
}

/**
 * A model whose description renamed it (a plugin update), under its new name or the first "name (2)"… no other model has: names stay unique,
 * which the screens' names rest on (config.js modelNames). A "(2)" annai gave it for its old name follows to the new one; a name the user
 * gave it stays. @param {ModelRecord} was @param {ModelRecord} next @param {Set<string>} taken lower-case names, its own among them
 */
function renamed(was, next, taken) {
  const old = modelBase(was).name;
  if (modelBase(next).name === old) return next;
  taken.delete(modelOf(was).name.toLowerCase());
  const { name, ...rest } = next.user ?? {};
  const ours = typeof name === 'string' && name.startsWith(`${old} (`) && /^\(\d+\)$/.test(name.slice(old.length + 1)); // named()'s "<old> (2)"
  return named({ ...next, user: ours ? rest : next.user }, taken);
}

/**
 * A speech list with models added (spec §10.3): transcription after "Send audio to the model", a voice
 * ahead of the browser voice. Models already in it stay. @param {readonly string[]} list @param {string[]} add @param {string} role @returns {string[]}
 */
export function withSpeech(list, add, role) {
  const fresh = add.filter((id, i) => !list.includes(id) && add.indexOf(id) === i);
  const at = role === 'speech-in' ? list.indexOf('send-audio') + 1 : list.includes('browser-voice') ? list.indexOf('browser-voice') : list.length;
  return [...list.slice(0, at), ...fresh, ...list.slice(at)];
}

/** A speech list with one entry the user added: a model where withSpeech puts it, a stand-in last. @param {readonly string[]} list @param {string} id @param {string} role @returns {string[]}
 */
export function speechAdd(list, id, role) {
  return STAND_INS[id] ? [...list.filter((x) => x !== id), id] : withSpeech(list, [id], role);
}

/**
 * A speech list with models added behind everything in it, the stand-ins too, so the free path stays
 * first. A list the user emptied stays empty. @param {readonly string[]} list @param {string[]} add @returns {string[]}
 */
export function speechBehind(list, add) {
  return list.length ? [...list, ...add.filter((id, i) => !list.includes(id) && add.indexOf(id) === i)] : [...list];
}

/**
 * Roles with a suggestion filled in. onlyEmpty keeps chat roles the user set; speech models move ahead
 * of the stand-ins (withSpeech), or, behind, join the end. Koe's lists are filled only when koe is
 * asked (the tap on "Use the recommended models"): the split is opt-in, so adding a provider never turns it on. An older
 * description's one Koe list puts its realtime models in Realtime and its chat models in Classic.
 * @param {Roles} roles @param {(role: string, providerModelId: string) => string | undefined} pick the model id
 * @param {Record<string, string[]> | undefined} suggestion @param {{ onlyEmpty: boolean, behind: boolean, speech: boolean, chat: boolean, koe?: boolean }} o
 */
function suggested(roles, pick, suggestion, o) {
  const next = structuredClone(roles);
  /** @type {Record<string, string[]>} */
  const given = { ...suggestion };
  if (given.koe && !given[KOE_REALTIME] && !given[KOE_CLASSIC]) {
    given[KOE_REALTIME] = given.koe.filter((p) => pick(KOE_REALTIME, p));
    given[KOE_CLASSIC] = given.koe.filter((p) => pick(KOE_CLASSIC, p));
  }
  delete given.koe;
  for (const [role, ids] of Object.entries(given)) {
    if (KOE_ROLES.includes(role) && !o.koe) continue;
    const models = ids.map((p) => pick(role, p)).filter((x) => typeof x === 'string');
    if (!models.length) continue;
    if (SPEECH_ROLES.includes(role)) {
      if (!o.speech) continue;
      const list = next[role]?.models ?? SPEECH_DEFAULTS[role] ?? [];
      next[role] = { ...next[role], level: next[role]?.level ?? 'off', models: o.behind ? speechBehind(list, models) : withSpeech(list.filter((x) => !models.includes(x)), models, role) };
      continue;
    }
    if (!o.chat || (o.onlyEmpty && next[role]?.models.length)) continue;
    next[role] = { ...next[role], models, level: next[role]?.level ?? 'off' };
  }
  return next;
}

/** Whether a model costs nothing: its provider is a local server or its key is on the free tier, or its prices are all zero (a model with no price on another provider is not free). @param {import('./config.js').ModelConfig} cfg @param {string} id */
export function free(cfg, id) {
  const m = cfg.models[id];
  if (!m) return false;
  const owner = providerOf(cfg.providers[m.provider]);
  if (owner.free || owner.local) return true;
  const listed = modelOf(m).prices;
  const prices = listed ? pricesAt(listed, Date.now()) : null; // the prices in force today
  return Boolean(prices) && Object.keys(prices ?? {}).length > 0 && Object.values(prices ?? {}).every((v) => v === 0);
}

/** A provider's model for a role: the first switched-on ability of the role's kind with that id. @param {import('./config.js').ModelConfig} cfg @param {string} providerId
 */
function picker(cfg, providerId) {
  const rec = cfg.providers[providerId];
  const abilities = rec ? Object.values(providerOf(rec).abilities).filter((a) => a.on) : [];
  const mine = Object.values(cfg.models).filter((m) => m.provider === providerId);
  return (/** @type {string} */ role, /** @type {string} */ pid) => {
    for (const a of abilities) {
      if (!ROLE_KINDS[role]?.includes(a.kind)) continue;
      const m = mine.find((x) => x.ability === a.id && modelOf(x).providerId === pid);
      if (m) return m.id;
    }
    return undefined;
  };
}

/**
 * Adds a provider from its description (spec §9.8): it, every ability's models, its one key, and the
 * suggestion for chat roles still empty (by default only its free models: an empty chat role falls back to Main, so
 * a model that costs money there would go ahead of something free); speech models go behind, the recommended
 * suggestion's when the chosen one has none, so "free" still brings a voice. It and its models take free names, in takingNames (config.js).
 * @param {{ ws: Workspace, store: Store }} c @param {ProviderSource} src @param {AddOptions} [o] @returns {Promise<string>} the provider's id
 */
export async function addProvider({ ws, store }, src, { key = null, roles = 'free', name, baseUrl, abilities = {}, filled, costs, free: onFree } = {}) {
  return takingNames(ws, async () => {
    const cfg = await readConfig(ws);
    const taken = names(cfg);
    const values = providerValues(src);
    /** @type {ProviderValues} */
    const user = {};
    // A name given is the user's; with none, the plugin's, or "<plugin's> (2)"… where a provider has it (a second key of one plugin), as its models get.
    const unique = freeName(src.name, new Set(Object.values(cfg.providers).map((p) => providerOf(p).name.toLowerCase())));
    if (name || unique !== src.name) user.name = name || unique;
    if (baseUrl) user.baseUrl = baseUrl;
    if (onFree) user.free = true;
    for (const [id, a] of Object.entries(abilities)) {
      if (!values.abilities?.[id]) continue;
      const mine = { ...(a.on !== values.abilities[id].on ? { on: a.on } : {}), ...(a.baseUrl ? { baseUrl: a.baseUrl } : {}) };
      if (Object.keys(mine).length) user.abilities = { ...user.abilities, [id]: mine };
    }
    const listed = descModels(src);
    const rec = newProvider(src.plugin, { template: { version: src.version, values, models: listed.map((m) => m.key) }, user });
    const models = listed.map((m) => named(newModel(rec.id, m.ability, { template: { id: `${src.plugin}/${m.key}`, version: src.version, values: m.values } }), taken));
    await saveProvider(ws, rec, models);
    if (key) await setKey(store, rec.id, key);
    const all = src.provider.roles ?? {};
    if (roles) {
      const after = { ...cfg, providers: { ...cfg.providers, [rec.id]: rec }, models: { ...cfg.models, ...Object.fromEntries(models.map((m) => [m.id, m])) } };
      const pick = picker(after, rec.id);
      const speechIn = (/** @type {Record<string, string[]> | undefined} */ s) => Object.keys(s ?? {}).some((r) => SPEECH_ROLES.includes(r));
      let next = suggested(cfg.roles, pick, all[roles], { onlyEmpty: true, behind: true, speech: true, chat: true });
      if (!speechIn(all[roles]) && roles !== 'recommended') next = suggested(next, pick, all.recommended, { onlyEmpty: true, behind: true, speech: true, chat: false });
      if (roles === 'free') {
        // Still empty: nothing here is free. An empty role that would fall back to a free Main stays empty; any other, Main
        // above all, gets the provider's recommended model, so Shiori can answer, and the page says it costs money (spec §9.8).
        for (const role of CHAT_ROLES) {
          if (next[role]?.models.length) continue;
          const main = next.main?.models[0];
          if (role !== 'main' && main && free(after, main)) continue;
          const got = suggested(next, pick, { [role]: all.recommended?.[role] ?? [] }, { onlyEmpty: true, behind: true, speech: false, chat: true });
          const id = got[role]?.models[0];
          if (!id || next[role]?.models.length === got[role].models.length) continue;
          next = got;
          if (costs && !free(after, id)) costs[role] = modelOf(after.models[id]).name;
        }
      }
      await saveRoles(ws, next);
      filled?.push(...Object.keys(next).filter((r) => JSON.stringify(next[r]?.models) !== JSON.stringify(cfg.roles[r]?.models)));
    }
    return rec.id;
  });
}

/** The description's model d, or one the ability has by its provider model id (the sync leaves that as it is). @param {ProviderSource} src @param {ModelRecord} m @param {ReturnType<typeof descModels>[number]} d */
const isDescribed = (src, m, d) => m.template?.id === `${src.plugin}/${d.key}` || (m.ability === d.ability && modelOf(m).providerId === d.values.providerId);

/** Koe · Realtime when a drop would empty it: the description's recommended model for that ability, else its first with a record. @param {ProviderSource} src @param {string} ability @param {ModelRecord[]} models */
function liveInstead(src, ability, models) {
  const wanted = src.provider.roles?.recommended?.[KOE_REALTIME] ?? [];
  const of = descModels(src).filter((d) => d.ability === ability);
  return [...of.filter((d) => wanted.includes(d.values.providerId)), ...of].flatMap((d) => models.filter((m) => isDescribed(src, m, d)).map((m) => m.id)).slice(0, 1);
}

/**
 * Brings providers up to date when their plugin's version changed: new template layers,
 * models new to the description (in no role), and new abilities switched off. The user's
 * layers stay; models gone from the description, removed by the user, or new to it with a provider model id the ability has, stay as they are, except that a model leaves Koe · Realtime (a refused session first)
 * at the update that dropped it: the previous description named it, this one doesn't, and lists that ability's models. A list it would empty gets the description's model.
 * A model the description renames, or a new one, takes the first free name (renamed, named), in takingNames (config.js).
 * @param {{ ws: Workspace }} c @param {ProviderSource[]} sources @returns {Promise<number>} the providers refreshed
 */
export async function syncProviders({ ws }, sources) {
  return takingNames(ws, async () => {
    const bySrc = new Map(sources.map((s) => [s.plugin, s]));
    const cfg = await readConfig(ws);
    const taken = names(cfg);
    let realtime = cfg.roles[KOE_REALTIME];
    let n = 0;
    for (const rec of Object.values(cfg.providers)) {
      const src = bySrc.get(rec.plugin);
      if (!src || !rec.template || rec.template.version === src.version) continue;
      const values = providerValues(src);
      const user = structuredClone(rec.user ?? {});
      /** @type {string[]} */
      const added = [];
      for (const id of Object.keys(values.abilities ?? {})) {
        if (rec.template.values.abilities?.[id]) continue;
        added.push(id);
        if (user.abilities?.[id]?.on === undefined) user.abilities = { ...user.abilities, [id]: { ...user.abilities?.[id], on: false } };
      }
      const listed = descModels(src);
      const known = new Set(rec.template.models ?? []);
      const mine = Object.values(cfg.models).filter((m) => m.provider === rec.id);
      /** @type {ModelRecord[]} */
      const changed = [];
      /** @type {Set<string>} */
      const dropped = new Set();
      for (const m of mine) {
        const d = listed.find((x) => m.template?.id === `${src.plugin}/${x.key}`);
        if (d && m.template) changed.push(renamed(m, { ...m, template: { id: m.template.id, version: src.version, values: d.values } }, taken));
        else if (!m.template || m.template.id.startsWith('list/')) {
          // A model added from the list or by id started with its ability's modelDefaults then: a default new since (Claude's photos
          // and PDFs) reaches it, in the layer that holds its start, unless it or the user has that field.
          const was = rec.template.values.abilities?.[m.ability]?.modelDefaults ?? {};
          const now = /** @type {Record<string, any>} */ (values.abilities?.[m.ability]?.modelDefaults ?? {});
          const start = /** @type {Record<string, any>} */ (m.template ? m.template.values : m.user ?? {});
          const fresh = Object.keys(now).filter((k) => !(k in was) && !(k in start) && !(k in (m.user ?? {})));
          if (!fresh.length) continue;
          const add = Object.fromEntries(fresh.map((k) => [k, structuredClone(now[k])]));
          changed.push(m.template ? { ...m, template: { ...m.template, values: { ...m.template.values, ...add } } } : { ...m, user: { ...m.user, ...add } });
        } else if (known.has(m.template.id.slice(src.plugin.length + 1)) && listed.some((x) => x.ability === m.ability)) dropped.add(m.id);
      }
      for (const d of listed) {
        if (known.has(d.key) || mine.some((m) => isDescribed(src, m, d))) continue;
        changed.push(named(newModel(rec.id, d.ability, { template: { id: `${src.plugin}/${d.key}`, version: src.version, values: d.values } }), taken));
      }
      /** @type {Roles | null} */
      let roles = null;
      if (realtime?.models.some((id) => dropped.has(id))) {
        const kept = realtime.models.filter((id) => !dropped.has(id));
        realtime = { ...realtime, models: kept.length ? kept : liveInstead(src, cfg.models[realtime.models[0]].ability, [...changed, ...mine]) };
        roles = { ...cfg.roles, [KOE_REALTIME]: realtime };
      }
      // One write: the model put in may be new, so a kill between two would leave a list naming nothing.
      await saveProvider(ws, { ...rec, template: { version: src.version, values, models: listed.map((d) => d.key), ...(added.length ? { added } : {}) }, user }, changed, roles);
      n++;
    }
    return n;
  });
}

/**
 * A suggestion ("free", "recommended") put in its roles on the user's tap, speech models ahead of the stand-ins. Koe's mode stays as it was: Live
 * only when the user picks it on the Live chip (the user, 2026-11-29: "Chat by default (Recommended)"; koeModeOf).
 * @param {{ ws: Workspace }} c @param {string} providerId @param {ProviderSource} src @param {string} which
 */
export async function useSuggestion({ ws }, providerId, src, which) {
  const cfg = await readConfig(ws);
  const o = { onlyEmpty: false, behind: false, speech: true, chat: true, koe: true };
  await saveRoles(ws, suggested(cfg.roles, picker(cfg, providerId), src.provider.roles?.[which], o));
}

/** What a model added by id or from a list starts with: its ability's modelDefaults. @param {import('./config.js').ModelConfig} cfg @param {string} providerId @param {string} abilityId */
function startFor(cfg, providerId, abilityId) {
  const rec = cfg.providers[providerId];
  if (!rec) throw Object.assign(new Error(/* en */ 'That provider no longer exists.'), { shown: t`That provider no longer exists.` });
  const a = providerOf(rec).abilities[abilityId];
  if (!a) throw Object.assign(new Error(/* en */ `That provider has no ability called ${abilityId}.`), { shown: t`That provider has no ability called ${abilityId}.` });
  return structuredClone(a.modelDefaults ?? {});
}

/**
 * An add never makes a second model with a provider model id the ability has: it is refused, in words the traveller sees, and the error says `held`
 * (the provider page's list says "Already added" in the row, for this refusal only). A list drawn before an
 * add by id, or an add by id of what a list added under its name, would make one. A name another model has refuses nothing: the add
 * takes a free one (named). The sync skips such a model; the model's page can still save an id another model has.
 * @param {import('./config.js').ModelConfig} cfg @param {string} providerId @param {string} abilityId @param {string} providerModelId
 */
function refuseHeld(cfg, providerId, abilityId, providerModelId) {
  if (Object.values(cfg.models).some((m) => m.provider === providerId && m.ability === abilityId && modelOf(m).providerId === providerModelId)) {
    throw Object.assign(new Error(/* en */ `"${providerModelId}" is already added here.`), { shown: t`"${providerModelId}" is already added here.`, held: true });
  }
}

/**
 * The template layer of a chat model the provider's running plugin describes, as addProvider gives it: one removed and added again, or described since it was
 * first added by hand, is annai's own model again and follows its updates. A voice stays as its list gives it (inTheirLanguage).
 * @param {import('./config.js').ModelConfig} cfg @param {string} providerId @param {string} abilityId @param {string} providerModelId @param {ProviderSource[]} [sources]
 */
function described(cfg, providerId, abilityId, providerModelId, sources = []) {
  const src = sources.find((s) => s.plugin === cfg.providers[providerId].plugin);
  if (src?.provider.abilities[abilityId]?.kind !== 'chat') return null;
  const d = descModels(src).find((m) => m.key === `${abilityId}/${providerModelId}`);
  return d ? { template: { id: `${src.plugin}/${d.key}`, version: src.version, values: d.values } } : null;
}

/** The language a voice's name says: Microsoft's cs-CZ-Grant, Mistral's fr_marie_neutral, Deepgram's aura-2-ama-ja; Kokoro's af_heart says none. */
const VOICE_LANG = /^[a-z]{2,3}(?:-[A-Z]{2}(?=-)|(?=_[a-z]+_))|(?<=-)[a-z]{2}$/;
/** A listed voice's tunables, its voice in the first of the traveller's languages (readingOrder) that a name says, by the rule for the phone's own voices: the list's own when it is in it, else one that is, a neutral one first; with none, the list's. @param {{ ws: Workspace, locale?: string }} c @param {Record<string, any>} tunables */
async function inTheirLanguage({ ws, locale }, tunables) {
  const said = (/** @type {unknown} */ v) => ({ id: String(v), name: '', lang: VOICE_LANG.exec(String(v))?.[0] ?? '', local: true });
  const own = [].concat(tunables.voice ?? []).map(said);
  const voices = [].concat(tunables.voices ?? []).map(said).sort((a, b) => Number(/neutral/i.test(b.id)) - Number(/neutral/i.test(a.id)));
  const voice = readingOrder(await readAppSettings(ws), locale).map((l) => browserVoiceFor(own, { lang: l.locale }) ?? browserVoiceFor(voices, { lang: l.locale })).find(Boolean);
  return voice ? { ...tunables, voice: voice.id } : tunables;
}

/**
 * Adds a model from an ability's list: what the list said, over modelDefaults, is its template layer, or the description's own record (described). It takes
 * the first free name (named), in takingNames (config.js); refused by refuseHeld.
 * @param {{ ws: Workspace, locale?: string, sources?: ProviderSource[] }} c @param {string} providerId @param {string} abilityId
 * @param {import('./contract.js').ListedModel} listed @returns {Promise<string>} the model's id
 */
export async function addListedModel({ ws, locale, sources }, providerId, abilityId, listed) {
  const tunables = listed.tunables && { tunables: await inTheirLanguage({ ws, locale }, listed.tunables) };
  return takingNames(ws, async () => {
    const cfg = await readConfig(ws);
    const start = startFor(cfg, providerId, abilityId);
    refuseHeld(cfg, providerId, abilityId, listed.providerId);
    const own = described(cfg, providerId, abilityId, listed.providerId, sources);
    const rec = named(newModel(providerId, abilityId, own ?? { template: { id: `list/${listed.providerId}`, version: '', values: { ...start, ...listed, ...tunables } } }), names(cfg));
    await saveModel(ws, rec);
    return rec.id;
  });
}

/**
 * Adds a model to an ability by its provider id, as the description's own record (described) or named by its id, under the first free name (named), in
 * takingNames (config.js); refused by refuseHeld.
 * @param {{ ws: Workspace, sources?: ProviderSource[] }} c @param {string} providerId @param {string} abilityId @param {string} providerModelId @returns {Promise<string>} its id
 */
export async function addModelById({ ws, sources }, providerId, abilityId, providerModelId) {
  return takingNames(ws, async () => {
    const cfg = await readConfig(ws);
    const start = startFor(cfg, providerId, abilityId);
    refuseHeld(cfg, providerId, abilityId, providerModelId);
    const own = described(cfg, providerId, abilityId, providerModelId, sources);
    const rec = named(newModel(providerId, abilityId, own ?? { user: { ...start, providerId: providerModelId } }), names(cfg));
    await saveModel(ws, rec);
    return rec.id;
  });
}

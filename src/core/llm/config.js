import { validate } from '../schema.js';
import { t, tc } from '../l10n.js';
import { mergePatch, diffPatch } from '../patch.js';
import { ValidationError, NotFoundError } from '../workspace.js';
import { SYS_SETTINGS, newId } from '../scopes.js';
import { APP, readAppSettings } from '../settings.js';
import { forgetWith } from '../forget.js';
import { parted, joined, lacks, wordsOf } from './connection.js';
import { KEY_BLANK } from '../address.js';
import { blankAll } from '../agent/net.js';
import { text } from '../bytes.js';
import { LEVELS, ROLE_LEVELS } from './reasoning.js';
import { kindWords } from './contract.js';

/**
 * Providers, their models and roles (spec §9.2, §9.6), as files in the settings scope; one API key per
 * provider, only in secrets (§9.9). A provider is one address and one key with abilities (chat,
 * transcription, voice, realtime voice), each through a protocol's endpoint type; a model belongs to one ability. Each
 * record has two layers, the description's (or a list's) and the user's: effective values are the
 * protocol's defaults, then the description, then the user's (§9.2), so an update never overwrites them.
 * @typedef {import('../workspace.js').Workspace} Workspace @typedef {import('../types.js').Store} Store
 * @typedef {import('./cost.js').Prices} Prices
 * @typedef {{ on?: boolean, kind?: string, type?: string, name?: string, baseUrl?: string, tunables?: Record<string, any>,
 *   extraBody?: Record<string, any>, modelDefaults?: ModelValues }} AbilityValues
 *   baseUrl: its own address, '' for the provider's; modelDefaults: what a model added by id or from a list starts with
 * @typedef {{ name?: string, baseUrl?: string, headers?: Record<string, string | null>, keyHeader?: string, abilities?: Record<string, AbilityValues>, free?: boolean, local?: boolean }} ProviderValues
 *   headers: null is a description's header the user removed; keyHeader: the key goes in this header (decision 25);
 *   free: the user's key is on the provider's free tier, so its calls cost nothing (offered when the description says freeTier);
 *   local: the description's own flag, a server of the user's (Ollama, llama.cpp): its models cost nothing
 * @typedef {{ name?: string, providerId?: string, input?: string[], tools?: boolean, contextWindow?: number | null, maxOutput?: number | null,
 *   prices?: Prices | null, cacheTtls?: string[], reasoning?: Record<string, any>, tunables?: Record<string, any>, extraBody?: Record<string, any>,
 *   providerTools?: ProviderTool[], logprobs?: boolean, images?: ImageLimits }} ModelValues
 * @typedef {{ formats?: string[], maxEdge?: number, maxBytes?: number, maxCount?: number }} ImageLimits
 *   what photos the model accepts (spec §9.2): from the template, then corrected by refusals (§4.8)
 * @typedef {{ id: string, name: string, kind: 'search' | 'fetch' | 'other', patch: Record<string, any>, pricePerCall?: number, usageKey?: string,
 *   paidOnly?: boolean, freePerMonth?: number, label?: string, note?: string, shows?: string }} ProviderTool
 *   a tool the provider runs itself (spec §9.5): the patch enables it; pricePerCall (USD) × the usage count named by usageKey is its cost.
 *   paidOnly: never on a key marked free tier; freePerMonth: calls a month that cost nothing (this device's count, G4);
 *   label and note: its switch's words on its provider's page, and a line under it (else its switch is only in Settings → Tools);
 *   shows: a reply that used it is shown to the user as written (Google Search's terms), and Shiori is told so while it is on. Only that it
 *   is there is read; the card is titled by the reply's source (talk.js sourceOf), not by these words, which older annai still quote to her
 * @typedef {{ id: string, plugin: string, template: { version: string, values: ProviderValues, models?: string[], added?: string[] } | null, user: ProviderValues,
 *   verified?: Record<string, any>, created: number }} ProviderRecord
 *   template.version: its plugin's; template.models: the description's, "<ability>/<id>", so a model the user removed
 *   isn't added again; template.added: abilities that version brought, which arrived switched off
 * @typedef {{ id: string, provider: string, ability: string, template: { id: string, version: string, values: ModelValues } | null, user: ModelValues,
 *   verified?: Record<string, any>, created: number }} ModelRecord
 *   template.id: "<plugin>/<ability>/<provider model id>" from a description, "list/<provider model id>" from a list (version '')
 * @typedef {{ id: string, kind: string, type: string, name: string, named: boolean, on: boolean, baseUrl: string, tunables: Record<string, any>,
 *   extraBody: Record<string, any>, modelDefaults: ModelValues }} Ability
 *   name: its description's, else its kind's in annai's English (what a model and the log read); named: its description gives it one
 * @typedef {{ id: string, plugin: string, name: string, baseUrl: string, headers: Record<string, string>, keyHeader: string,
 *   abilities: Record<string, Ability>, free: boolean, local: boolean }} Provider
 * @typedef {{ id: string, provider: string, ability: string, type: string, name: string, baseUrl: string, headers: Record<string, string>,
 *   tunables: Record<string, any>, extraBody: Record<string, any>, free?: boolean }} Endpoint
 *   what a call to one ability sees, as protocol plugins get it: id "<provider>/<ability>", name the provider's; free: its calls cost nothing
 * @typedef {{ id: string, provider: string, ability: string, name: string, providerId: string, input: string[], tools: boolean, contextWindow: number | null,
 *   maxOutput: number | null, prices: Prices | null, cacheTtls: string[], reasoning: Record<string, any>, tunables: Record<string, any>,
 *   extraBody: Record<string, any>, providerTools: ProviderTool[], logprobs: boolean, images: ImageLimits }} Model
 * @typedef {Record<string, { models: string[], level: string, firstOutputSeconds?: number }>} Roles
 *   firstOutputSeconds: how long to wait for a model's first words before trying the next (spec §9.6)
 * @typedef {'realtime' | 'classic'} KoeMode
 * @typedef {{ providers: Record<string, ProviderRecord>, models: Record<string, ModelRecord>, roles: Roles, koeMode?: KoeMode, koeChosen?: KoeMode | null }} ModelConfig
 *   koeMode: which of Koe's lists leads (the voice chip's switch); koeChosen: the one the user chose (or an old list implied), else null and
 *   koeMode follows the lists
 */

/** The roles that call chat models; an empty one uses the main list (spec §9.6). */
export const CHAT_ROLES = Object.freeze(['main', 'utility', 'decide']);
/**
 * Koe's two lists: realtime models that hear and speak, and chat models used with the speech lists. Neither ever uses Main.
 */
export const KOE_REALTIME = 'koe-realtime';
export const KOE_CLASSIC = 'koe-classic';
export const KOE_ROLES = Object.freeze([KOE_REALTIME, KOE_CLASSIC]);
/** Which of the two Koe uses, as the user chose on the voice chip. @type {readonly KoeMode[]} */
export const KOE_MODES = Object.freeze(['realtime', 'classic']);
/** Where the choice is kept: in roles.json, beside the lists, so a backup carries both. */
const MODE_KEY = 'koe-mode';
/** The speech roles (spec §9.6, §10). Their lists hold stand-in entries besides models. */
export const SPEECH_ROLES = Object.freeze(['speech-in', 'speech-out']);
/** @type {Readonly<Record<string, { role: string, name: string }>>} */
export const STAND_INS = Object.freeze({
  'send-audio': { role: 'speech-in', name: 'Send audio to the model' },
  dictation: { role: 'speech-in', name: 'Phone dictation' },
  'browser-voice': { role: 'speech-out', name: 'Browser voice' },
});
/** "Send audio to the model", then phone dictation (§10.3); speech-out ends with the browser voice (§9.6). @type {Readonly<Record<string, readonly string[]>>} */
export const SPEECH_DEFAULTS = Object.freeze({ 'speech-in': Object.freeze(['send-audio', 'dictation']), 'speech-out': Object.freeze(['browser-voice']) });

const PROVIDERS = '/llm/providers/';
const providerPath = (/** @type {string} */ id) => /* en */ `${PROVIDERS}${id}.json`;
const modelPath = (/** @type {string} */ id) => /* en */ `/llm/models/${id}.json`;
const ROLES_PATH = '/llm/roles.json';
const UPLOADS_PATH = '/llm/uploads.json';
const secretId = (/** @type {string} */ providerId) => `llm:${providerId}`;
/** Where the rest a provider's connection keeps like its key is (connection.js). An id of its own, so an annai from before it still reads the key. */
const connectionId = (/** @type {string} */ providerId) => `llm:${providerId}:connection`;
/** What each kind of ability is called when its description gives no name, in annai's English: a model and the log read it. */
/* en */
const KIND_NAMES = /** @type {Record<string, string>} */ ({ chat: 'Chat', transcription: 'Transcription', voice: 'Voice', realtime: 'Live voice' });

/**
 * An ability's name as a screen shows it: its description's, in its plugin's words for the screens where they have it (shown: the
 * description as the screens show it, PluginHost.shownOf), else its kind's, annai's own descriptive name in the screens' words
 * (decision 10), as the Add screen names them. @param {Pick<Ability, 'id' | 'name' | 'named' | 'kind'>} a @param {{ shown?: any }} [o]
 */
export const abilityName = (a, { shown } = {}) => (a.named ? shown?.abilities?.[a.id]?.name ?? a.name : kindWords(a.kind) ?? a.name);

/**
 * A model as a screen names it away from its provider's own pages: its provider's name, then its own ("<provider> / <model>"), as
 * one model is often had from two providers (the user, 2026-11-16). The slash, not the dot a label's parts are told apart by ("Koe ·
 * text · A / Model 1 · B / Model 1 didn't answer"): the pair stays one name in a chain.
 * provider: as Models' list of providers names it; '' for none. @param {string} provider @param {string} model
 */
export const withProvider = (provider, model) => (provider ? tc('a model, after its provider')`${provider} / ${model}` : model);

/**
 * How the screens name a model from its name (all a line, a failure or the Trace keeps of it): withProvider, by the provider of the model
 * that has the name now; names are unique (checkModel, and a plugin update's rename takes a free one: providers.js renamed). A name no model
 * has now (removed, renamed, a stand-in) stays as it is. @param {ModelConfig | null | undefined} cfg @returns {(name: string) => string}
 */
export function modelNames(cfg) {
  /** @type {Map<string, string>} a name's provider's name */
  const of = new Map();
  for (const rec of Object.values(cfg?.models ?? {})) {
    const p = cfg?.providers[rec.provider];
    if (p) of.set(modelOf(rec).name, providerOf(p).name);
  }
  return (name) => withProvider(of.get(name) ?? '', name);
}
const MODEL_DEFAULTS = Object.freeze({
  name: '', providerId: '', input: ['text'], tools: true, contextWindow: null, maxOutput: null, prices: null,
  cacheTtls: [], reasoning: {}, tunables: {}, extraBody: {}, providerTools: [], logprobs: false, images: {},
});

const OBJECT = { type: 'object' };
const PRICE = { type: 'number', minimum: 0 };
/** Prices that start on a date: each entry a `from` (YYYY-MM-DD) and the price fields that change from then. */
const PRICE_SCHEDULE = { type: 'array', items: { type: 'object', required: ['from'], properties: {
  from: { type: 'string', format: 'date' }, input: PRICE, output: PRICE, cacheRead: PRICE, cacheWrite: PRICE, cacheWrite1h: PRICE, audioIn: PRICE, audioOut: PRICE, image: PRICE,
  cacheReadAudio: PRICE, cacheReadImage: PRICE, perMinute: PRICE, perMillionChars: PRICE, minSeconds: PRICE, tiers: { type: 'array' } } } };
const VALUES = {
  type: 'object',
  properties: {
    name: { type: 'string', maxLength: 120 },
    baseUrl: { type: 'string', maxLength: 2000 },
    providerId: { type: 'string', maxLength: 300 },
    headers: { type: 'object', additionalProperties: { type: ['string', 'null'] } }, // null: a template's header the user removed
    tunables: OBJECT,
    extraBody: OBJECT,
    reasoning: OBJECT,
    input: { type: 'array', items: { enum: ['text', 'image', 'pdf', 'audio'] } },
    tools: { type: 'boolean' },
    contextWindow: { type: ['integer', 'null'], minimum: 1 },
    maxOutput: { type: ['integer', 'null'], minimum: 1 },
    prices: { type: ['object', 'null'], properties: { schedule: { ...PRICE_SCHEDULE, type: ['array', 'null'] } } }, // null on the user layer: the description's schedule removed
    providerTools: { type: 'array', items: { type: 'object', required: ['id', 'name', 'kind', 'patch'],
      properties: { id: { type: 'string', minLength: 1 }, name: { type: 'string' }, kind: { enum: ['search', 'fetch', 'other'] }, patch: OBJECT,
        pricePerCall: { type: 'number', minimum: 0 }, usageKey: { type: 'string' }, paidOnly: { type: 'boolean' }, freePerMonth: { type: 'integer', minimum: 0 },
        label: { type: 'string', maxLength: 120 }, note: { type: 'string', maxLength: 1000 }, shows: { type: 'string', maxLength: 120 } } } },
    logprobs: { type: 'boolean' },
    images: { type: 'object', properties: { formats: { type: 'array', items: { type: 'string' } }, maxEdge: { type: 'integer', minimum: 16 }, maxBytes: { type: 'integer', minimum: 1 }, maxCount: { type: 'integer', minimum: 1 } } },
    cacheTtls: { type: 'array', items: { enum: ['5m', '1h'] } },
  },
};
const ID = { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,80}$' };
const ABILITY_VALUES = {
  type: 'object',
  properties: {
    on: { type: 'boolean' }, kind: { enum: ['chat', 'transcription', 'voice', 'realtime'] }, type: { type: 'string', maxLength: 41 }, name: { type: 'string', maxLength: 80 },
    baseUrl: { type: 'string', maxLength: 2000 }, tunables: OBJECT, extraBody: OBJECT, modelDefaults: VALUES,
  },
};
const PROVIDER_VALUES = {
  type: 'object',
  properties: {
    name: { type: 'string', maxLength: 120 }, baseUrl: { type: 'string', maxLength: 2000 }, keyHeader: { type: 'string', maxLength: 80 },
    headers: { type: 'object', additionalProperties: { type: ['string', 'null'] } }, // null: a description's header the user removed
    abilities: { type: 'object', additionalProperties: ABILITY_VALUES }, free: { type: 'boolean' }, local: { type: 'boolean' },
  },
};
const PROVIDER_SCHEMA = {
  type: 'object',
  required: ['id', 'plugin', 'template', 'user', 'created'],
  properties: {
    id: ID, plugin: { type: 'string', minLength: 1, maxLength: 64 }, user: PROVIDER_VALUES, verified: OBJECT, created: { type: 'number' },
    template: { type: ['object', 'null'], required: ['version', 'values'], properties: {
      version: { type: 'string' }, values: PROVIDER_VALUES, models: { type: 'array', items: { type: 'string' } }, added: { type: 'array', items: { type: 'string' } },
    } },
  },
};
const MODEL_SCHEMA = {
  type: 'object',
  required: ['id', 'provider', 'ability', 'template', 'user', 'created'],
  properties: {
    id: ID, provider: { type: 'string', minLength: 1 }, ability: { type: 'string', minLength: 1 }, user: VALUES, verified: OBJECT, created: { type: 'number' },
    template: { type: ['object', 'null'], required: ['id', 'version', 'values'], properties: { id: { type: 'string' }, version: { type: 'string' }, values: VALUES } },
  },
};
const ROLES_SCHEMA = {
  type: 'object',
  properties: { [MODE_KEY]: { enum: KOE_MODES } },
  additionalProperties: {
    type: 'object',
    required: ['models', 'level'],
    properties: { models: { type: 'array', items: { type: 'string' } }, level: { enum: LEVELS }, firstOutputSeconds: { type: 'integer', minimum: 1, maximum: 600 } },
  },
};

/** @param {any} schema @param {any} value @param {string} path */
function check(schema, value, path) {
  const errors = validate(schema, value);
  if (errors.length) throw new ValidationError(path, errors);
}

/** @param {string} plugin @param {{ template?: ProviderRecord['template'], user?: ProviderValues }} [layers] @returns {ProviderRecord} */
export function newProvider(plugin, { template = null, user = {} } = {}, now = Date.now()) {
  return { id: newId('pv'), plugin, template, user, created: now };
}

/** @param {string} provider @param {string} ability @param {{ template?: ModelRecord['template'], user?: ModelValues }} [layers] @returns {ModelRecord} */
export function newModel(provider, ability, { template = null, user = {} } = {}, now = Date.now()) {
  return { id: newId('m'), provider, ability, template, user, created: now };
}

/** @param {any} v */
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** A record's layer (§9.2), keeping the nulls of Extra request fields: a request patch's null removes the field (§9.4). @param {any} base @param {any} layer */
function over(base, layer) {
  const v = mergePatch(base, layer);
  if (isObject(layer.extraBody)) v.extraBody = mergePatch(base.extraBody, layer.extraBody, { keepNull: true });
  return v;
}

/**
 * A provider as settings and calls see it: the description's layer, then the user's (none for its
 * base). Each ability's tunables start from its type's defaults; its address is its own, else the provider's.
 * @param {ProviderRecord} rec @param {(type: string) => Record<string, any>} tunablesFor @param {boolean} withUser @returns {Provider}
 */
function build(rec, tunablesFor, withUser) {
  const tpl = rec.template?.values ?? {};
  const usr = withUser ? rec.user ?? {} : {};
  /** @type {ProviderValues} */
  const v = mergePatch(tpl, usr);
  /** @type {Record<string, Ability>} */
  const abilities = {};
  for (const [id, a] of Object.entries(v.abilities ?? {})) {
    if (!isObject(a)) continue;
    const type = String(a.type ?? '');
    /** @type {AbilityValues} */
    const eff = over(over({ tunables: tunablesFor(type) }, tpl.abilities?.[id] ?? {}), usr.abilities?.[id] ?? {});
    const kind = String(eff.kind ?? '');
    if (!type || !KIND_NAMES[kind]) continue; // what is left of an ability a description no longer has
    abilities[id] = {
      id, kind, type, name: eff.name || KIND_NAMES[kind], named: Boolean(eff.name), on: eff.on !== false, baseUrl: eff.baseUrl || v.baseUrl || '',
      tunables: eff.tunables ?? {}, extraBody: eff.extraBody ?? {}, modelDefaults: eff.modelDefaults ?? {},
    };
  }
  const headers = /** @type {Record<string, string>} */ (Object.fromEntries(Object.entries(v.headers ?? {}).filter(([, x]) => typeof x === 'string')));
  return { id: rec.id, plugin: rec.plugin, name: v.name || rec.plugin, baseUrl: v.baseUrl ?? '', headers, keyHeader: v.keyHeader ?? '', abilities, free: v.free === true, local: v.local === true };
}

/** The provider as settings and calls see it. @param {ProviderRecord} rec @param {(type: string) => Record<string, any>} [tunablesFor] the type's tunable defaults @returns {Provider} */
export function providerOf(rec, tunablesFor = () => ({})) {
  return build(rec, tunablesFor, true);
}

/** The provider without the user's changes, for diffLayer. @param {ProviderRecord} rec @param {(type: string) => Record<string, any>} [tunablesFor] @returns {Provider} */
export function providerBase(rec, tunablesFor = () => ({})) {
  return build(rec, tunablesFor, false);
}

/**
 * What a call to one of a provider's abilities sees, in the shape protocol plugins get (spec §9.1).
 * @param {ProviderRecord} rec @param {string} abilityId @param {Record<string, any>} [tunableDefaults] its type's @returns {Endpoint}
 */
export function endpointOf(rec, abilityId, tunableDefaults = {}) {
  const p = providerOf(rec, () => tunableDefaults);
  const a = p.abilities[abilityId];
  const address = a?.baseUrl ?? p.baseUrl;
  return {
    id: `${rec.id}/${abilityId}`, provider: rec.id, ability: abilityId, type: a?.type ?? '', name: p.name,
    // What isn't on this device (connection.js) is never sent as its blank: no address then, which a call refuses in words, and no such header.
    baseUrl: address.includes(KEY_BLANK) ? '' : address, headers: Object.fromEntries(Object.entries(p.headers).filter(([, value]) => value)),
    tunables: a?.tunables ?? {}, extraBody: a?.extraBody ?? {}, ...(p.free ? { free: true } : {}),
  };
}

/**
 * The endpoint and key a protocol gets: with a keyHeader, the key goes in that header and the
 * protocol gets none, so the protocol contract doesn't change (decision 25).
 * @param {Endpoint} endpoint @param {string | null} key @param {string} [keyHeader] @returns {{ endpoint: Endpoint, key: string | null }}
 */
export function sendKey(endpoint, key, keyHeader) {
  if (!keyHeader || !key) return { endpoint, key: keyHeader ? null : key };
  return { endpoint: { ...endpoint, headers: { ...endpoint.headers, [keyHeader]: key } }, key: null };
}

/** The model without the user's changes. @param {ModelRecord} rec */
export function modelBase(rec) {
  return { ...MODEL_DEFAULTS, ...over(MODEL_DEFAULTS, rec.template?.values ?? {}) };
}

/** The model as calls see it; it is named by its provider id until the user names it. @param {ModelRecord} rec @returns {Model} */
export function modelOf(rec) {
  const v = { ...MODEL_DEFAULTS, ...over(modelBase(rec), rec.user ?? {}) };
  // A price the user set stays theirs: the description's schedule does not change that field from its date (a typed input price must
  // not become Google's on 2027-01-01). A schedule of the user's own was made with those prices. One with no entry left is no schedule.
  if (v.prices && Array.isArray(v.prices.schedule)) {
    const own = rec.user?.prices;
    const set = own && typeof own === 'object' && !('schedule' in own) ? Object.keys(own) : [];
    const entries = (set.length ? v.prices.schedule.map((/** @type {any} */ e) => (e && typeof e === 'object' ? Object.fromEntries(Object.entries(e).filter(([k]) => k === 'from' || !set.includes(k))) : e)).filter((/** @type {any} */ e) => !e || typeof e !== 'object' || Object.keys(e).length > 1) : v.prices.schedule);
    const { schedule: _, ...rest } = v.prices;
    v.prices = entries.length ? { ...rest, schedule: entries } : rest;
  }
  return { id: rec.id, provider: rec.provider, ability: rec.ability, ...v, name: v.name || v.providerId };
}

/**
 * The user layer that turns base into edited: only what differs, as a merge patch, so a header,
 * tunable or reasoning level the user deleted from a template's values stays deleted. Fields edited
 * doesn't have are left as they are.
 * @param {Record<string, any>} edited @param {Record<string, any>} base
 */
export function diffLayer(edited, base) {
  // Only the fields the screen edits: one it doesn't show is never removed.
  /** @type {Record<string, any>} */
  const shown = {};
  for (const k of Object.keys(edited)) if (base[k] !== undefined) shown[k] = base[k];
  return diffPatch(shown, edited);
}

/** The providers' records as the settings hold them; one that isn't valid is skipped. @param {Workspace} ws */
async function storedProviders(ws) {
  /** @type {ProviderRecord[]} */
  const out = [];
  for (const f of await ws.list(SYS_SETTINGS, PROVIDERS)) {
    const rec = await ws.readJSON(SYS_SETTINGS, f.path).catch(() => null);
    if (rec && !validate(PROVIDER_SCHEMA, rec).length) out.push(rec);
  }
  return out;
}

/** A stored record with the rest of its connection from its secret (connection.js). @param {Workspace} ws @param {ProviderRecord} rec */
const whole = async (ws, rec) => (lacks(rec) ? joined(rec, await ws.store.tx(['secrets'], 'readonly', (t) => t.getSecret(connectionId(rec.id)))) : rec);

/**
 * Every provider, model and role. Records that aren't valid are skipped, and a model only counts
 * while its provider has its ability. @param {Workspace} ws @returns {Promise<ModelConfig>}
 */
export async function readConfig(ws) {
  /** @type {ModelConfig} */
  const cfg = { providers: {}, models: {}, roles: {} };
  for (const rec of await storedProviders(ws)) cfg.providers[rec.id] = await whole(ws, rec);
  /** @type {Map<string, Set<string>>} */
  const has = new Map(Object.values(cfg.providers).map((p) => [p.id, new Set(Object.keys(providerOf(p).abilities))]));
  for (const f of await ws.list(SYS_SETTINGS, '/llm/models/')) {
    const rec = await ws.readJSON(SYS_SETTINGS, f.path).catch(() => null);
    if (rec && !validate(MODEL_SCHEMA, rec).length && has.get(rec.provider)?.has(rec.ability)) cfg.models[rec.id] = rec;
  }
  const { roles, chosen } = rolesFrom(await ws.readJSON(SYS_SETTINGS, ROLES_PATH).catch(() => null), cfg);
  cfg.roles = roles;
  cfg.koeChosen = chosen;
  cfg.koeMode = chosen ?? koeModeOf(cfg);
  return cfg;
}

/**
 * Koe's mode until the user chooses one on the Live chip: Classic (Koe · Chat), unless only Realtime's list holds a model that can answer, its ability on
 * (the user, 2026-11-29, from the trip: Classic is the more reliable on a weak connection; "Chat by default (Recommended)"). @param {ModelConfig} cfg @returns {KoeMode}
 */
export function koeModeOf(cfg) {
  const holds = (/** @type {string} */ role) => (cfg.roles[role]?.models ?? []).some((id) => Boolean(cfg.models[id] && abilityOf(cfg, id)?.on));
  return holds(KOE_REALTIME) && !holds(KOE_CLASSIC) ? 'realtime' : 'classic';
}

/**
 * Every chat, Koe and speech role with its level, keeping only models that exist and, in a speech
 * list, its own stand-ins. A speech list never saved holds the defaults; one the user emptied stays empty.
 * chosen: the Koe mode saved, or the one an old Koe list implies.
 * @param {any} saved @param {ModelConfig} cfg @returns {{ roles: Roles, chosen: KoeMode | null }}
 */
function rolesFrom(saved, cfg) {
  const { models } = cfg;
  const { 'koe-talk': talk, 'koe-type': type, koe: one, [MODE_KEY]: mode, ...s } = saved && typeof saved === 'object' ? saved : {};
  /** @type {KoeMode | null} */
  let chosen = KOE_MODES.includes(mode) ? mode : null;
  // Koe's two lists before they were one (2026-10-19): the talking list's models, then the typing list's, and its wait, else
  // the typing list's. Not their level: old files hold an explicit 'off', the old default, which would defeat the new 'low'.
  const old = one ?? (talk || type ? { models: [...new Set([talk?.models, type?.models].flatMap((m) => (Array.isArray(m) ? m : [])))], firstOutputSeconds: talk?.firstOutputSeconds ?? type?.firstOutputSeconds } : undefined);
  // The one list before it was two again: its realtime models make Realtime, the rest Classic, each in its
  // order, Classic keeping the list's level and wait; the mode is the kind of its first model that could answer (its ability on).
  if (old) {
    const ids = (Array.isArray(old.models) ? old.models : []).filter((/** @type {any} */ id) => typeof id === 'string' && models[id]);
    const live = (/** @type {string} */ id) => abilityOf(cfg, id)?.kind === 'realtime';
    if (!s[KOE_REALTIME] && !s[KOE_CLASSIC]) {
      s[KOE_REALTIME] = { models: ids.filter(live) };
      s[KOE_CLASSIC] = { models: ids.filter((/** @type {string} */ id) => !live(id)), level: old.level, firstOutputSeconds: old.firstOutputSeconds };
      const first = ids.find((/** @type {string} */ id) => abilityOf(cfg, id)?.on) ?? ids[0];
      chosen ??= first ? (live(first) ? 'realtime' : 'classic') : null;
    } else {
      // Left beside the new lists (an old tab's save): what isn't in either joins them by kind, at the end; their settings stay.
      const has = new Set([s[KOE_REALTIME]?.models, s[KOE_CLASSIC]?.models].flatMap((m) => (Array.isArray(m) ? m : [])));
      for (const id of ids.filter((/** @type {string} */ x) => !has.has(x))) {
        const r = live(id) ? KOE_REALTIME : KOE_CLASSIC;
        s[r] = { ...s[r], models: [...(Array.isArray(s[r]?.models) ? s[r].models : []), id] };
      }
    }
  }
  /** @type {Roles} */
  const out = {};
  for (const role of new Set([...CHAT_ROLES, ...KOE_ROLES, ...SPEECH_ROLES, ...Object.keys(s)])) {
    const r = s[role] ?? {};
    const speech = SPEECH_ROLES.includes(role);
    const kept = (/** @type {any} */ id) => typeof id === 'string' && (Boolean(models[id]) || (speech && STAND_INS[id]?.role === role));
    out[role] = {
      models: Array.isArray(r.models) ? r.models.filter(kept) : speech ? [...SPEECH_DEFAULTS[role]] : [],
      level: LEVELS.includes(r.level) ? r.level : /** @type {Record<string, string>} */ (ROLE_LEVELS)[role] ?? 'off',
      ...(Number.isInteger(r.firstOutputSeconds) && r.firstOutputSeconds >= 1 ? { firstOutputSeconds: r.firstOutputSeconds } : {}),
    };
  }
  return { roles: out, chosen };
}

/**
 * Saves a provider, what its connection keeps like a key in its secret (connection.js), and any of its models and the roles given, in one transaction.
 * @param {Workspace} ws @param {ProviderRecord} rec @param {ModelRecord[]} [models] @param {Roles | null} [roles]
 */
export async function saveProvider(ws, rec, models = [], roles = null) {
  check(PROVIDER_SCHEMA, rec, providerPath(rec.id));
  for (const m of models) check(MODEL_SCHEMA, m, modelPath(m.id));
  const { rec: shown, kept } = parted(rec);
  const opts = { author: 'user' };
  await ws.writeAcross([
    { scope: SYS_SETTINGS, path: providerPath(rec.id), content: shown, opts }, ...models.map((m) => ({ scope: SYS_SETTINGS, path: modelPath(m.id), content: m, opts })),
    ...(roles ? [{ scope: SYS_SETTINGS, path: ROLES_PATH, content: rolesFile(roles, (await readConfig(ws)).koeChosen), opts }] : []),
  ], { stores: ['secrets'], inTx: (t) => (kept ? t.putSecret(connectionId(rec.id), kept) : t.deleteSecret(connectionId(rec.id))) });
}

/** The log entries that say what a server was asked and answered, and their fields for its address and its words, which the Trace blanks (trace.js). */
const TRACED = ['net.request', 'model.turn', 'live.session', 'error', 'plugin.error'];
const QUOTES = new Set(['url', 'error', 'why', 'message', 'stack']);

/** Every word any version of a provider's record kept whole that its secret keeps now, from its history. @param {import('../types.js').Tx} t @returns {Promise<string[]>} */
async function wordsBefore(t) {
  const history = (await t.listEvents(SYS_SETTINGS, { types: ['file.write', 'file.delete'] })).filter((e) => String(e.data?.path).startsWith(PROVIDERS));
  /** @type {string[]} */
  const words = [];
  for (const hash of new Set(history.flatMap((e) => [e.data.old, e.data.new]))) {
    const blob = typeof hash === 'string' ? await t.getBlob(hash) : null;
    try {
      if (blob) words.push(...wordsOf(parted(JSON.parse(text(new Uint8Array(blob.data)))).kept));
    } catch {
      // not a record annai can read: nothing to take from it
    }
  }
  return words;
}

/** Blanks words in what the Trace kept, as it blanks them now; a conversation's own words stay as they are. @param {import('../types.js').Tx} t @param {string[]} words longest first */
async function blankTrace(t, words) {
  const forms = words.flatMap((w) => [w, encodeURIComponent(w)]);
  for (const { id } of words.length ? await t.listScopes() : []) {
    for (const e of await t.listEvents(id, { types: TRACED })) {
      const data = JSON.stringify(e.data ?? {});
      if (forms.some((w) => data.includes(w))) await t.putEvent({ ...e, data: JSON.parse(data, (k, v) => (typeof v === 'string' && QUOTES.has(k) ? blankAll(v, words) : v)) });
    }
  }
}

/**
 * Takes what the records of an annai from before, or of its backup, still say whole of their connections to the providers' secrets, blanks it in the
 * Trace, and forgets every earlier version of a provider's record, those of providers removed since too (spec §4.9). At start-up and after a restore: one
 * transaction where there is something to do, noted in the app's settings, which a restore of older ones brings back without the note.
 * @param {Workspace} ws @returns {Promise<boolean>} whether it did anything
 */
export async function keepConnections(ws) {
  const old = (await storedProviders(ws)).filter((rec) => parted(rec).kept);
  if (!old.length && (await readAppSettings(ws)).connectionsKept) return false;
  const parts = await Promise.all(old.map(async (rec) => ({ id: rec.id, ...parted(await whole(ws, rec)) })));
  const opts = { author: 'system' };
  await ws.writeAcross([
    ...parts.map(({ id, rec }) => ({ scope: SYS_SETTINGS, path: providerPath(id), content: rec, opts })),
    { scope: SYS_SETTINGS, path: APP, patch: { connectionsKept: true }, opts },
  ], {
    stores: ['secrets'],
    inTx: async (t) => {
      for (const { id, kept } of parts) await t.putSecret(connectionId(id), kept);
      await blankTrace(t, [...new Set([...parts.flatMap(({ kept }) => wordsOf(kept)), ...await wordsBefore(t)])].sort((a, b) => b.length - a.length));
      await forgetWith(t, SYS_SETTINGS, { history: (p) => p.startsWith(PROVIDERS) });
    },
  });
  return true;
}

/** @type {WeakMap<Workspace, Promise<unknown>>} each workspace's name-takers: the end of the last one started */
const naming = new WeakMap();
/**
 * Runs work once every name-taker started before it on ws has ended, so a name it works out from what it reads is still free when it
 * writes it: no two models share a name (checkModel; the screens name a model by it, modelNames). Models are a file each, so reading
 * every name and writing one can't be one transaction. The name-takers: adding a provider or a model, a plugin update's refresh
 * (providers.js), a model's page and the agent loop's photo-limit write (both updateModel). Nothing in one waits on the network (a key, a
 * download, is had before it), so it holds for milliseconds. No workspace listener may await a name-taker: a write awaits its listeners
 * (the Workspace's #emit) before it ends, inside the lock, so a listener awaiting a name-taker would wait for the lock held by the write
 * that waits for it. A promise chain in memory, as the Workspace's locks are: annai is one running copy per device (lock.js).
 * @template T @param {Workspace} ws @param {() => Promise<T>} work @returns {Promise<T>}
 */
export function takingNames(ws, work) {
  const run = (naming.get(ws) ?? Promise.resolve()).then(work);
  naming.set(ws, run.catch(() => {}));
  return run;
}

/** What makes a model record unsaveable: its provider must exist with its ability, and no other model may have its name. @param {Workspace} ws @param {ModelRecord} rec */
async function checkModel(ws, rec) {
  const path = modelPath(rec.id);
  check(MODEL_SCHEMA, rec, path);
  const cfg = await readConfig(ws);
  const provider = cfg.providers[rec.provider];
  // Each refusal by the shown rule: the record's English for the log, the screens' words for the model's page.
  /* en */
  if (!provider) throw Object.assign(new ValidationError(path, ['$.provider: that provider no longer exists']), { shown: t`That provider no longer exists.` });
  /* en */
  if (!providerOf(provider).abilities[rec.ability]) throw Object.assign(new ValidationError(path, [`$.ability: that provider has no ability called ${rec.ability}`]), { shown: t`That provider has no ability called ${rec.ability}.` });
  const name = modelOf(rec).name;
  /* en */
  if (!name) throw Object.assign(new ValidationError(path, ["$.providerId: give the provider's model id"]), { shown: t`Give the provider's model id.` });
  for (const other of Object.values(cfg.models)) {
    if (other.id !== rec.id && modelOf(other).name.toLowerCase() === name.toLowerCase()) {
      /* en */
      throw Object.assign(new ValidationError(path, [`$.name: "${name}" is already used by another model`]), { shown: t`"${name}" is already used by another model` });
    }
  }
}

/** Saves a model. Its provider must exist with its ability, and no other model may have its name. @param {Workspace} ws @param {ModelRecord} rec */
export async function saveModel(ws, rec) {
  await checkModel(ws, rec);
  await ws.write(SYS_SETTINGS, modelPath(rec.id), rec, { author: 'user' });
}

/**
 * Changes a model as it is stored, read and written in the file's lock, so what is recorded between (a Test's result, a field saved
 * from another page) is not lost. The checks that scan other records run first, before the lock, so an autosave doesn't hold it across
 * a scan; in the lock they run again only if provider, ability or name came out otherwise. All of it is a name-taker's (takingNames): a
 * name checked free is still free at the write. fn is called more than once, so it makes its answer from the record alone.
 * @param {Workspace} ws @param {string} id @param {(rec: ModelRecord) => ModelRecord} fn @returns {Promise<ModelRecord>} the record as saved
 */
export async function updateModel(ws, id, fn) {
  return takingNames(ws, async () => {
    const path = modelPath(id);
    const seen = await ws.readJSON(SYS_SETTINGS, path);
    if (seen === undefined) throw new NotFoundError(path);
    const checked = fn(seen);
    await checkModel(ws, checked);
    const key = (/** @type {ModelRecord} */ r) => JSON.stringify([r.provider, r.ability, modelOf(r).name.toLowerCase()]);
    return ws.update(SYS_SETTINGS, path, async (/** @type {ModelRecord} */ rec) => {
      const next = fn(rec);
      if (key(next) === key(checked)) check(MODEL_SCHEMA, next, path);
      else await checkModel(ws, next);
      return next;
    }, { author: 'user' });
  });
}

/**
 * Records what a Test found on a model: only `verified`, in the model's file lock, so a field saved while the Test ran is not written
 * back as it was. What it names replaces what was there under that name. A model removed meanwhile stays removed.
 * @param {Workspace} ws @param {string} id @param {Record<string, any>} verified
 */
export async function markVerified(ws, id, verified) {
  await ws.update(SYS_SETTINGS, modelPath(id), (/** @type {ModelRecord} */ rec) => ({ ...rec, verified: { ...(rec.verified ?? {}), ...verified } }), { author: 'user' }).catch((/** @type {unknown} */ e) => {
    if (!(e instanceof NotFoundError)) throw e;
  });
}

/**
 * Saves the roles, with Koe's mode as chosen (koeMode, else the one saved, or that an old Koe list implied).
 * @param {Workspace} ws @param {Roles} roles @param {{ koeMode?: KoeMode }} [o]
 */
export async function saveRoles(ws, roles, { koeMode } = {}) {
  const file = rolesFile(roles, koeMode ?? (await readConfig(ws)).koeChosen);
  check(ROLES_SCHEMA, file, ROLES_PATH);
  await ws.write(SYS_SETTINGS, ROLES_PATH, file, { author: 'user' });
}

/**
 * Writes the split of Koe's old list once, at start-up and after a restore, while the file still holds it (koe, or koe-talk and
 * koe-type): until then the mode it implied is worked out at each read, from abilities that may change meanwhile.
 * @param {Workspace} ws @returns {Promise<boolean>} whether it wrote
 */
export async function splitOldKoe(ws) {
  const saved = await ws.readJSON(SYS_SETTINGS, ROLES_PATH).catch(() => null);
  if (!saved || typeof saved !== 'object' || !['koe', 'koe-talk', 'koe-type'].some((k) => k in saved)) return false;
  await saveRoles(ws, (await readConfig(ws)).roles);
  return true;
}

/** Chooses Koe's mode (the voice chip's switch); the lists stay as they are. @param {Workspace} ws @param {KoeMode} mode */
export async function saveKoeMode(ws, mode) {
  if (!KOE_MODES.includes(mode)) /* en */ throw new ValidationError(ROLES_PATH, [`$.${MODE_KEY}: realtime or classic`]);
  await saveRoles(ws, (await readConfig(ws)).roles, { koeMode: mode });
}

/** roles.json's content: the roles, and Koe's mode when one is chosen. @param {Roles} roles @param {KoeMode | null | undefined} mode */
const rolesFile = (roles, mode) => (mode ? { ...roles, [MODE_KEY]: mode } : roles);

/** The roles file as stored, without the models gone. @param {any} file @param {Set<string>} gone */
function without(file, gone) {
  if (!isObject(file)) return file;
  return Object.fromEntries(Object.entries(file).map(([role, r]) => [role, isObject(r) && Array.isArray(r.models) ? { ...r, models: r.models.filter((/** @type {any} */ id) => !gone.has(id)) } : r]));
}

/**
 * Removes a provider with its models and their places in roles, its key and the photos uploaded to its abilities
 * (spec §4.9: removing means removing), all in one transaction; the roles and uploads as their locks read them.
 * @param {Workspace} ws @param {string} id @returns {Promise<string[]>} the models removed
 */
export async function removeProviderRecords(ws, id) {
  const gone = new Set(Object.values((await readConfig(ws)).models).filter((m) => m.provider === id).map((m) => m.id));
  const others = (/** @type {any} */ uploads) => (isObject(uploads) ? Object.fromEntries(Object.entries(uploads).filter(([k]) => !k.startsWith(`${id}/`))) : uploads);
  const opts = { author: 'user' };
  await ws.writeAcross([
    { scope: SYS_SETTINGS, path: providerPath(id), content: null, opts },
    ...[...gone].map((m) => ({ scope: SYS_SETTINGS, path: modelPath(m), content: null, opts })),
    { scope: SYS_SETTINGS, path: ROLES_PATH, update: (/** @type {any} */ file) => without(file, gone), opts },
    { scope: SYS_SETTINGS, path: UPLOADS_PATH, update: others, opts: { author: 'system' } },
  ], { stores: ['secrets'], inTx: async (t) => { for (const s of [secretId(id), connectionId(id)]) await t.deleteSecret(s); } });
  return [...gone];
}

/** Removes a model and its places in roles. @param {Workspace} ws @param {string} id */
export async function removeModel(ws, id) {
  const opts = { author: 'user' };
  await ws.writeAcross([{ scope: SYS_SETTINGS, path: modelPath(id), content: null, opts }, { scope: SYS_SETTINGS, path: ROLES_PATH, update: (/** @type {any} */ file) => without(file, new Set([id])), opts }]);
}

/** Stores a provider's one API key, or removes it (null or empty), only in secrets. @param {Store} store @param {string} providerId @param {string | null} key */
export async function setKey(store, providerId, key) {
  await store.tx(['secrets'], 'readwrite', async (t) => {
    if (key) await t.putSecret(secretId(providerId), key);
    else await t.deleteSecret(secretId(providerId));
  });
}

/** @param {Store} store @param {string} providerId @returns {Promise<string | null>} */
export async function getKey(store, providerId) {
  const v = await store.tx(['secrets'], 'readonly', (t) => t.getSecret(secretId(providerId)));
  return typeof v === 'string' && v ? v : null;
}

/** The ability a model belongs to, as calls see it, or null. @param {ModelConfig} cfg @param {string} modelId @returns {Ability | null} */
export function abilityOf(cfg, modelId) {
  const rec = cfg.models?.[modelId];
  const p = rec ? cfg.providers?.[rec.provider] : undefined;
  return (rec && p && providerOf(p).abilities[rec.ability]) || null;
}

/**
 * Whether a model transcribes ('in') or speaks ('out'), from its ability's kind; null for a chat
 * model, or one whose ability is off or whose type isn't running.
 * @param {ModelConfig} cfg @param {Map<string, { speech?: string }>} types @param {string} id @returns {'in' | 'out' | null}
 */
export function speechKind(cfg, types, id) {
  const a = abilityOf(cfg, id);
  if (!a?.on || !types.has(a.type)) return null;
  return a.kind === 'transcription' ? 'in' : a.kind === 'voice' ? 'out' : null;
}

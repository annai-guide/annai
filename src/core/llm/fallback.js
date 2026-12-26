import { callOnce, enabledProviderTools, withoutNatives } from './call.js';
import { t } from '../l10n.js';
import { when, asSentence } from '../intl.js';
import { dayIn, timeIn, deviceZone } from '../time.js';
import { ProviderError, portable, nativeExtra, explain, explainPlain, saidWords } from './contract.js';
import { NO_USAGE, addUsage, addCost } from './cost.js';
import { modelOf, endpointOf, providerOf, sendKey, abilityOf, koeModeOf, CHAT_ROLES, KOE_REALTIME, KOE_CLASSIC } from './config.js';
import { ROLE_LEVELS } from './reasoning.js';
import { adjusted } from './setup.js';
import { formatRefused } from '../voice/formats.js';
import { SYS } from '../scopes.js';
import { sleep as defaultSleep } from '../signals.js';
import { NOT_TRANSCRIBED } from '../voice/resolve.js';
import { shownFor, thrownWords } from '../errors.js';
import { limitMedia } from '../agent/refusals.js';
import { quote } from '../agent/blocks.js';
import { oneLine } from '../tsv.js';

/**
 * Roles and fallback (spec §9.6). A role's models are tried front to back; an empty chat role uses
 * the main list. Models that can't take the request are skipped, a model that fails rests (it is
 * "benched") for a while, and a model that answers is the answer. One that declines answers a turn of
 * Shiori's (and "Try this model"); in a side job it has failed, and the next is asked (callRole).
 * @typedef {import('./config.js').ModelConfig} ModelConfig
 * @typedef {import('./config.js').Model} Model
 * @typedef {import('./contract.js').Request} Request
 * @typedef {import('./contract.js').EndpointType} EndpointType
 * @typedef {import('./call.js').Reply} Reply
 * @typedef {import('./trace.js').Attempt} Attempt
 */

export const COOLDOWN_MS = 3 * 60_000;
/**
 * The longest stated wait that Shiori's own call waits out once at its list's end, when a model it asked was refused for a rate limit (callRole;
 * the user's pick U314, 2026-12-08): a per-minute limit's window is a minute, in Gemini's and Anthropic's rate-limit documents and a model router's
 * (read 2026-12-07). A longer wait is most likely a limit by the day (our reading: no document says a per-minute limit never asks for longer), and
 * the model rests through it as before.
 */
export const PER_MINUTE_MS = 60_000;
export const OVERLOAD_RETRIES = Object.freeze([500, 1500]);
export const NETWORK_RETRIES = Object.freeze([1000, 3000]);
/** How long the link is waited for in all, from its first failure (Bench.linkWait): both of a send's waits. */
const LINK_MS = NETWORK_RETRIES[0] + NETWORK_RETRIES[1];

/**
 * Models resting after a failure, until a time, by id; and by their role a list whole: Koe · Chat's (halves.js KOE_REST_MS) and the quick decision's (callRole). What the link failed of late is kept
 * here too (linkWait). One per run of annai.
 */
export class Bench {
  /** @type {Map<string, number>} */
  #until = new Map();
  /** Why a model rests, when that is worth saying while it does. @type {Map<string, string>} */
  #why = new Map();
  /** What failed, for a rest only the user can end (a refused key, no credit): such a model isn't asked anyway. @type {Map<string, string>} */
  #kind = new Map();
  /** Models asked while resting that failed: they hold no awake model back until this rest ends. @type {Set<string>} */
  #askedWhileResting = new Set();
  /** @param {string} id @param {number} ms @param {number} [now] @param {string} [why] @param {string} [kind] the failure's kind */
  bench(id, ms, now = Date.now(), why, kind) {
    // A new rest (the last one had ended) forgets that it was asked while resting.
    if (!(this.until(id) > now)) this.#askedWhileResting.delete(id);
    // One that ends sooner than the rest it has (two calls at once, say) changes nothing of it: not its end, nor why.
    if (this.until(id) > now + ms) return;
    if (kind) this.#kind.set(id, kind);
    else this.#kind.delete(id);
    this.#until.set(id, now + ms);
    if (why) this.#why.set(id, why);
    else this.#why.delete(id);
  }
  /** @param {string} id */
  until(id) {
    return this.#until.get(id) ?? 0;
  }
  /** @param {string} id */
  why(id) {
    return this.#why.get(id);
  }
  /** Asked while it rested, and it failed. @param {string} id */
  askedResting(id) {
    this.#askedWhileResting.add(id);
  }
  /** Whether it was asked while resting, and failed, in this rest. @param {string} id */
  triedResting(id) {
    return this.#askedWhileResting.has(id);
  }
  /** Whether it rests after a failure only the user can end: its key refused, or out of credit. @param {string} id */
  usersToEnd(id) {
    return ['auth', 'credit'].includes(this.#kind.get(id) ?? '');
  }
  /** @param {string} id */
  clear(id) {
    this.#until.delete(id);
    this.#askedWhileResting.delete(id);
    this.#kind.delete(id);
    this.#why.delete(id);
    this.#unreached.delete(id);
  }
  /** When the link first failed, and last, with nothing got through since (last: 0, something did). */
  #linkFirst = 0;
  #linkLast = 0;
  /** Models the link failed to the end, by when; Infinity: another answered right after, so the trouble is its own, not the link's. @type {Map<string, number>} */
  #unreached = new Map();
  /**
   * How long to wait before a send the link failed goes again, in ms (undefined: it doesn't), by one rule for every send, so no caller has to say who waits
   * for what: after 1 s, then 3 s, until 4 s after the link's first failure, whoever sends. There is one link, so a dead spot is waited out once, however many
   * models, recordings or photos fail by it; by the clock, not a count, so two sends at once don't take each other's tries. A send begun more than those 4 s
   * after the last failure starts anew: a new line of theirs, or Try again (the sends of one line follow each other sooner: 3 s here at most, 3.5 s
   * in halves.js KOE_FIRST_S). So does a reply that broke off (`dropped`): its headers had come, so the link had worked, however long it then ran.
   * A model whose trouble is its own is asked once, until it answers.
   * @param {string} id @param {number} retry how many waits this send has had @param {number} started when it was sent @param {number} now
   * @param {boolean} [dropped] the failure is `network`: a reply that had begun broke off
   */
  linkWait(id, retry, started, now, dropped = false) {
    if (this.#unreached.get(id) === Infinity) return undefined;
    if (dropped || started - this.#linkLast > LINK_MS) this.#linkFirst = now;
    this.#linkLast = now;
    const wait = now - this.#linkFirst < LINK_MS ? NETWORK_RETRIES[retry] : undefined;
    if (wait === undefined) this.#unreached.set(id, now);
    return wait;
  }
  /** Whether the link failed it while another answered right after, and it hasn't answered since: asked once, with no wait. @param {string} id */
  outOfReach(id) {
    return this.#unreached.get(id) === Infinity;
  }
  /** A model answered what it was sent at `started`: the link works, and those it failed just before are out of reach for a reason of their own. @param {string} id @param {number} started */
  answered(id, started) {
    this.#linkLast = 0;
    for (const [x, at] of this.#unreached) if (started - at <= LINK_MS) this.#unreached.set(x, Infinity);
    this.#unreached.delete(id);
  }
  /** Models that refused a required tool call (Request.toolRequired): they aren't asked for one again this run. */
  unforced = new Set();
}

/** A refusal of a required tool call, by its words: "tool_choice", or "required" about a tool. @param {string} message */
const refusesRequired = (message) => /tool_?choice/i.test(message) || (/\brequired\b/i.test(message) && /\btool/i.test(message));

/** A rest longer than this is a provider's day limit, said plainly (not in its billing words). */
export const LONG_REST_MS = 10 * 60_000;

/**
 * A long rest in plain English, with the time it ends on a 24-hour clock ("17:00", "Friday 17:00"): models read it (Koe's note, a photo's
 * stand-in) and code finds the attempt by its restsUntil, so no language changes it. The user's sentence is made in failedText.
 * @param {number} until @param {number} now
 */
export function restText(until, now) {
  const tz = deviceZone();
  const day = dayIn(until, tz) === dayIn(now, tz) ? '' : `${new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: tz }).format(until)} `;
  return /* en */ `its daily limit is used up; it rests until ${day}${timeIn(until, tz)}`;
}

/** Every model of a role failed. attempts says how; said is any text a reply had already given; by, the last model asked. */
export class AllFailedError extends Error {
  /** @param {Attempt[]} attempts @param {string} [said] @param {ProviderError['by']} [by] */
  constructor(attempts, said = '', by) {
    super(/* en */ "Shiori can't reach her model.");
    this.name = /* en */ 'AllFailedError';
    this.shown = shownFor(this.name);
    this.attempts = attempts;
    this.said = said;
    this.by = by;
  }
}

/** Why a model was passed over without being asked, in words a model reads (the codes stay in the Trace). */
/* en */
const PASSED = Object.freeze({
  benched: 'It is resting for a few minutes after an error.', 'no-images': "It doesn't take photos.", 'no-documents': "It doesn't read PDFs.", 'no-audio': "It doesn't take audio.",
  'no-tools': "It can't use tools.", 'too-long': 'The conversation is too long for it.', 'no-provider-tool': "It doesn't have the provider tool this needs.",
  'not-chat': "It isn't a chat model.", off: 'It is switched off.', removed: 'It was removed.', 'no-speech': "The speech couldn't be sent to it.",
});

/** An attempt that is no ask: a model passed over for what it can't take, or that can't be asked at all (PASSED, and a protocol plugin that isn't running). */
const NOT_ASKED = new Set([...Object.keys(PASSED), 'type-missing']);

/**
 * The models a call's request went to, each with its last attempt: a model passed over for a file it can't take is asked again with the file read,
 * and a resting or rate-limited one asked again after its wait, so the later attempt is its answer. Those never asked (NOT_ASKED) are left out.
 * @template {Pick<Attempt, 'model' | 'outcome'>} A @param {A[]} attempts @returns {A[]}
 */
export function askedBy(attempts) {
  const last = new Map(attempts.map((a) => [a.model, a]));
  return [...last.values()].filter((a) => !NOT_ASKED.has(a.outcome));
}

/** The same, for the user, in the screens' language. @param {string} outcome */
function passedShown(outcome) {
  switch (outcome) {
    case 'benched': return t`It is resting for a few minutes after an error.`;
    case 'no-images': return t`It doesn't take photos.`;
    case 'no-documents': return t`It doesn't read PDFs.`;
    case 'no-audio': return t`It doesn't take audio.`;
    case 'no-tools': return t`It can't use tools.`;
    case 'too-long': return t`The conversation is too long for it.`;
    case 'no-provider-tool': return t`It doesn't have the provider tool this needs.`;
    case 'not-chat': return t`It isn't a chat model.`;
    case 'off': return t`It is switched off.`;
    case 'removed': return t`It was removed.`;
    case 'no-speech': return t`The speech couldn't be sent to it.`;
    default: return null;
  }
}

/**
 * Why one model failed, in words: a provider's own as it gave them; annai's by kind, or from what one of its own was (said), in the screens'
 * language unless a model reads them (plain). The "Try this model" panel says it too.
 * @param {{ name: string, outcome: string, error?: string, said?: import('./contract.js').Said, restsUntil?: number, [k: string]: unknown }} a
 * @param {{ now?: number, plain?: boolean }} [o] @returns {string}
 */
export function attemptWhy(a, { now = Date.now(), plain = false } = {}) {
  // Where the browser's words or a provider's say nothing to act on ("Failed to fetch", "Request not allowed"), annai's own.
  const said = a.outcome === 'unreachable' || a.outcome === 'region' ? '' : !plain && a.said ? saidWords(a.said, a.outcome) : a.error ?? '';
  const kind = new ProviderError(/** @type {any} */ (a.outcome), a.outcome);
  let why = said || (plain ? /** @type {Record<string, string>} */ (PASSED)[a.outcome] ?? explainPlain(kind) : passedShown(a.outcome) ?? explain(kind));
  if (a.restsUntil && !plain) {
    // A day limit: the user's sentence is a whole message, with the time as their phone writes it.
    const clock = when(a.restsUntil, undefined, { hour: '2-digit', minute: '2-digit' });
    const at = dayIn(a.restsUntil, deviceZone()) === dayIn(now, deviceZone()) ? clock : `${when(a.restsUntil, undefined, { weekday: 'long' })} ${clock}`;
    why = t`Its daily limit is used up; it rests until ${at}.`;
  } else if (said) {
    // A provider's words as a sentence, though annai's name stays lower case.
    if (!why.startsWith('annai')) why = why.charAt(0).toUpperCase() + why.slice(1);
    why = asSentence(why, plain);
  }
  return why;
}

/**
 * Why every model failed, for a card: one line per model, each reason once and in words; a failure to
 * connect is annai's words, not the browser's, and with no connection on the device, that is said once instead.
 * @param {Parameters<typeof attemptWhy>[0][]} attempts @param {{ offline?: boolean, now?: number, plain?: boolean, names?: (name: string) => string }} [o] plain: for a model
 *   to read, in annai's English and never the screens' words, each model by its own name unless names says otherwise (the Trace's error rows
 *   do); names: the screens' names for models (config.js modelNames)
 */
export function failedText(attempts, { offline = false, now = Date.now(), plain = false, names = (n) => n } = {}) {
  // Each model's newest words; the Trace keeps every attempt. A later ask replaces an earlier one (asked again after a retry's wait, after the
  // per-minute wait at Shiori's list's end, or with a file it can't take read for it: callRole), and a pass-over replaces only a pass-over, never
  // what the model said when it was asked.
  /** @type {Map<string, { asked: boolean, why: string }>} */
  const lines = new Map();
  for (const a of attempts) {
    if (a.outcome === 'ok' || (offline && (a.outcome === 'unreachable' || a.outcome === 'network'))) continue;
    const asked = !NOT_ASKED.has(a.outcome);
    if (!asked && lines.get(a.name)?.asked) continue;
    lines.set(a.name, { asked, why: attemptWhy(a, { now, plain }) });
  }
  /* en */
  const offlineLine = plain ? 'This device is offline.' : t`This device is offline.`;
  return [...(offline ? [offlineLine] : []), ...[...lines].map(([name, { why }]) => named(names(name), why, plain))].join('\n');
}

/** "Name: words", a label and what it says: in the screens' punctuation, or annai's English for a model. @param {string} name @param {string} words @param {boolean} plain */
const named = (name, words, plain) => (plain ? `${name}: ${words}` : t`${name}: ${words}`);

/**
 * Why a model call failed, as data a card, the log and a model each make their words from (the design, "Store data, not words"):
 * how each model failed (attempts), that no model is set for a role, an error's kind, or another error's own message; halves: both of
 * Shiori's halves are down, each for its reasons.
 * @typedef {{ attempts?: Pick<Attempt, 'name' | 'outcome' | 'error' | 'said' | 'restsUntil'>[], offline?: boolean, role?: string, kind?: string, message?: string,
 *   provider?: string, said?: import('./contract.js').Said, name?: string, halves?: { koe: Why, kokoro: Why } }} Why  name: an error annai has words for (errors.js shownFor)
 */

/** @param {unknown} e @param {{ role?: string, online?: boolean }} [o] @returns {Why} */
export function whyOf(e, { role = 'main', online = true } = {}) {
  if (e instanceof AllFailedError) {
    if (!e.attempts.length) return { role };
    return { attempts: e.attempts.map((a) => ({ name: a.name, outcome: a.outcome, ...(a.error ? { error: a.error } : {}), ...(a.said ? { said: a.said } : {}), ...(a.restsUntil ? { restsUntil: a.restsUntil } : {}) })), ...(online ? {} : { offline: true }) };
  }
  if (e instanceof ProviderError) return { kind: e.kind, message: e.message, ...(e.provider ? { provider: e.provider } : {}), ...(e.said ? { said: e.said } : {}) };
  // An error annai names keeps its name, from which a screen makes its words; any other, its message as it was.
  const name = /** @type {any} */ (e)?.name;
  return { message: thrownWords(e), ...(typeof name === 'string' && shownFor(name) ? { name } : {}) };
}

/**
 * Why's words: for the user in the screens' language, or (plain) annai's English for a model and the log. @param {Why} why @param {boolean} [plain]
 * @param {{ names?: (name: string) => string }} [o] names: as failedText's
 * @returns {string}
 */
export function whyWords(why, plain = false, { names } = {}) {
  if (why.halves) {
    const lines = (/** @type {string} */ name, /** @type {Why} */ w) => whyWords(w, plain, { names }).split('\n').map((l) => named(name, l, plain));
    return [...lines(/* en */ 'Koe', why.halves.koe), ...lines(/* en */ 'Kokoro', why.halves.kokoro)].join('\n');
  }
  if (why.attempts) return failedText(why.attempts, { offline: why.offline, plain, names });
  if (why.role !== undefined) return noModel(why.role, plain);
  if (why.kind) {
    const e = new ProviderError(/** @type {any} */ (why.kind), String(why.message ?? ''), { provider: why.provider, said: why.said });
    return plain ? explainPlain(e) : explain(e);
  }
  return String((!plain && why.name ? shownFor(why.name) : undefined) ?? why.message ?? '');
}

/** No model is set for a role. @param {string} role @param {boolean} plain */
function noModel(role, plain) {
  /* en */
  if (plain) return `No model is set for the ${role} role. Add one in Settings → Models.`;
  if (role === 'utility') return t`No model is set for the utility role. Add one in Settings → Models.`;
  if (role === 'koe-classic') return t`No model is set for Koe · Chat. Add one in Settings → Models.`;
  return t`No model is set for the main role. Add one in Settings → Models.`;
}

/**
 * The models a role tries, in order: its own, or the main list for an empty chat role. An empty Koe list
 * never uses Main: no Koe model means no Koe. @param {ModelConfig} config @param {string} role
 */
export function candidates(config, role) {
  const own = config.roles?.[role]?.models ?? [];
  if (own.length || !CHAT_ROLES.includes(role)) return own;
  return config.roles?.main?.models ?? [];
}

/** The models of a role a chat call can use: those of a chat ability switched on (Koe's realtime models are passed over). @param {ModelConfig} cfg @param {string} role */
export const chatCandidates = (cfg, role) => candidates(cfg, role).filter((id) => { const a = abilityOf(cfg, id); return a?.on && a.kind !== 'realtime'; });

/**
 * @typedef {{ mode: import('./config.js').KoeMode, why: '' | 'voice off' | 'none' | 'resting' | 'off',
 *   live: boolean, split: boolean, path: { kind: 'live', modelId: string } | { kind: 'text' } | null }} KoeWay
 *   mode: the one chosen, else Classic's default (koeModeOf); why: why Classic stands in for a chosen Realtime ('none': its list is empty;
 *   'resting': a model of it rests after a failure, and will answer again; 'off': none can, switched off or without its protocol running); split: Shiori is two halves; path: Koe's
 *   pathway (a live session, or the loop), null when Koe is down
 */

/**
 * Koe's way now (spec §9.6): Realtime when it is chosen, voice is on, and a model in its list can answer (the first one); otherwise
 * Classic. Shiori is two halves while Classic holds a model, or Realtime is wanted and holds one: then Koe is down when nothing can
 * answer. Otherwise Shiori is one, as for an empty Koe list.
 * @param {ModelConfig} cfg @param {{ voiceOn: boolean, types: Map<string, { realtime?: boolean }>, until: (id: string) => number, now: number }} o
 * @returns {KoeWay}
 */
export function koeWay(cfg, { voiceOn, types, until, now }) {
  const realtime = candidates(cfg, KOE_REALTIME);
  const classic = candidates(cfg, KOE_CLASSIC);
  const mode = cfg.koeMode ?? koeModeOf(cfg);
  /** Its ability, when the model can answer now. @param {string} id */
  const can = (id) => {
    const a = abilityOf(cfg, id);
    return cfg.models[id] && a?.on && types.get(a.type) && until(id) <= now ? a : null;
  };
  const wanted = mode === 'realtime' && voiceOn;
  const live = wanted ? realtime.find((id) => { const a = can(id); return a?.kind === 'realtime' && types.get(a.type)?.realtime; }) : undefined;
  if (live) return { mode, why: '', live: true, split: true, path: { kind: 'live', modelId: live } };
  /** A live model that is switched on and whose protocol runs, resting or not. @param {string} id */
  const isLive = (id) => { const a = abilityOf(cfg, id); return Boolean(cfg.models[id] && a?.on && a.kind === 'realtime' && types.get(a.type)?.realtime); };
  const hasLive = realtime.some(isLive);
  /** @type {KoeWay['why']} */
  const why = mode !== 'realtime' ? '' : !voiceOn ? /* en */ 'voice off' : !realtime.length ? 'none' : realtime.some((id) => isLive(id) && until(id) > now) ? 'resting' : 'off';
  const text = classic.some((id) => { const a = can(id); return a && a.kind !== 'realtime'; });
  return { mode, why, live: hasLive, split: classic.length > 0 || (wanted && realtime.length > 0), path: text ? { kind: 'text' } : null };
}

/** Characters to a token in annai's rough counts (estimateTokens, a cut's sizes): on the 2026-11-19 real-model check they read 0.45 to 1.14 of providers' counts. */
export const CHARS_PER_TOKEN = 3.5;

/**
 * A rough token count, enough to skip models whose window is clearly too small: of the messages as this model is sent
 * them (another's search steps aren't). A PDF counts as one picture, whatever its size: a provider counts it by its pages, not its bytes
 * (each PDF read on real calls was counted above a picture's 1600). So a PDF is
 * counted under what its provider counts: housekeeping takes the call's own count from its reply on (not after a summary or Start fresh,
 * nor after a reply that ran the provider's own tools, which give none), and a request that overflows is refused by its provider as too long, which
 * doesn't rest the model: the next is tried, then housekeeping runs once and the request goes again; and a request that carries PDFs, which every
 * model it went to refused (too long, after that housekeeping, or not accepted), goes once more with them as words (loop.js, spec §4.8).
 * @param {Request} request @param {string} [modelKey] its provider model id
 */
export function estimateTokens(request, modelKey) {
  let chars = (request.system ?? '').length + JSON.stringify(request.tools ?? []).length;
  let images = 0;
  for (const m of modelKey ? portable(request.messages, modelKey) : request.messages) {
    m.parts.forEach((p, i) => {
      if (p.type === 'image' || p.type === 'document') images++;
      else chars += p.type === 'native' ? nativeExtra(m.parts, i) : JSON.stringify(p).length;
    });
  }
  return Math.ceil(chars / CHARS_PER_TOKEN) + images * 1600 + (request.maxOutput ?? 0);
}

/**
 * Whether the user's newest message holds a photo: the loop says (newestPhoto); else whether the last user message has a
 * photo of the user's (a tool result's own photos follow it). @param {Request} request
 */
function newestPhoto(request) {
  if (request.newestPhoto !== undefined) return request.newestPhoto;
  let ofResult = false;
  for (const p of request.messages.findLast((m) => m.role === 'user')?.parts ?? []) {
    if (p.type === 'tool_result') ofResult = true;
    else if (p.type !== 'image') ofResult = false;
    else if (!ofResult) return true;
  }
  return false;
}

/**
 * Whether the newest message holds a PDF (a tool's result brought it): a model that reads none can't answer it. @param {Request} request
 */
function newestDocument(request) {
  if (request.newestDocument !== undefined) return request.newestDocument;
  return Boolean(request.messages.findLast((m) => m.role === 'user')?.parts.some((p) => p.type === 'document'));
}

/**
 * What a conversation has kept of a file a model can't take, by the file's hash: what it says
 * in words, for any model, or its pages, for one that sees photos (sees); null when nothing was kept.
 * @typedef {(hash: string, sees: boolean) => { text: string, images: { mediaType: string, data: string, hash?: string, page?: number }[] } | null} Readings
 */

/**
 * A photo or PDF in words: its quoted path, else a PDF's quoted name (a name can be its sender's), and what was read of it, on one line (a sign's or a page's lines are not the user's).
 * @param {Extract<import('./contract.js').Part, { type: 'image' | 'document' }>} p @param {string} [read]
 */
/* en */
export const fileWords = (p, read = '') => {
  const who = p.path || (p.type === 'document' ? p.name : '');
  return `[a ${p.type === 'document' ? 'PDF' : 'photo'}${who ? `: ${quote(who)}` : ''}]${read && ` ${oneLine(read)}`}`;
};

/**
 * The request for a model that takes no photos or no PDFs: each as words, '[a photo: "/trip/files/….webp"]' or
 * '[a PDF: "/trip/files/booking.pdf"]', so a conversation that once held one can still go on with it; followed by what the conversation kept of it
 * (readings), and its pages for a model that sees photos. @param {Request} request
 * @param {{ photos?: boolean, documents?: boolean, sees?: boolean, readings?: Readings, kept?: boolean }} [which] what to word (both when not
 *   given); sees: the model sees photos (a reading's pages go to it); kept: word only those with a kept reading, and leave the rest
 * @returns {Request}
 */
export function photosAsWords(request, { photos = true, documents = true, sees = false, readings, kept = false } = {}) {
  /** @param {import('./contract.js').Part} p @returns {import('./contract.js').Part[]} */
  const word = (p) => {
    if (!((photos && p.type === 'image') || (documents && p.type === 'document'))) return [p];
    const r = p.hash && readings ? readings(p.hash, sees) : null;
    if (kept && !r) return [p];
    if (!r) return [{ type: 'text', text: fileWords(p) }];
    // A picture already in the request goes once: callRole sends every request through limitMedia (the photo limit, each picture once).
    const pages = sees ? r.images : [];
    // With their hashes, so a provider's files API can take them by upload rather than as bytes in every request.
    return [{ type: 'text', text: fileWords(p, r.text) }, ...pages.map((i) => ({ type: /** @type {const} */ ('image'), mediaType: i.mediaType, data: i.data, ...(i.hash ? { hash: i.hash } : {}), ...(i.page ? { page: i.page } : {}) }))];
  };
  return { ...request, messages: request.messages.map((m) => ({ ...m, parts: m.parts.flatMap(word) })) };
}

/**
 * What to send in place of a photo or PDF a model can't take, for the model about to be called; it never throws.
 * @typedef {(part: Extract<import('./contract.js').Part, { type: 'image' | 'document' }>, model: Model, signal?: AbortSignal) => Promise<import('./contract.js').Part[] & { unread?: boolean }>} ReadFor
 *   unread: the reading failed (the parts say so in words)
 */

/**
 * The request for the second pass's model: each photo or PDF of the newest user message that it can't take, as read gives it, and
 * older ones as words (whatever newestPhoto says). The request passed in is not changed.
 * @param {Request} request @param {Model} model @param {ReadFor} read @param {AbortSignal} [signal] @param {Readings} [readings]
 * @returns {Promise<{ request: Request, unread: boolean }>} unread: a file's reading failed
 */
async function readFor(request, model, read, signal, readings) {
  const newest = request.messages.findLastIndex((m) => m.role === 'user');
  const cant = (/** @type {import('./contract.js').Part} */ p) => (p.type === 'image' && !model.input.includes('image')) || (p.type === 'document' && !model.input.includes('pdf'));
  let unread = false;
  const messages = await Promise.all(request.messages.map(async (m, i) => {
    if (i !== newest) return m;
    /** @type {import('./contract.js').Part[]} */
    const parts = [];
    // One after another, as a tool's photos are read (loop.js #described): sends made together would share the link, each timed as sent alone.
    for (const p of m.parts) {
      if (!cant(p)) {
        parts.push(p);
        continue;
      }
      const got = await read(/** @type {any} */ (p), model, signal);
      if (got.unread) unread = true;
      parts.push(...got);
    }
    return { ...m, parts };
  }));
  const sees = model.input.includes('image');
  // The photo limit comes from requestFor, which `one` applies to this: same model, same window.
  return { request: photosAsWords({ ...request, messages }, { photos: !sees, documents: !model.input.includes('pdf'), sees, readings }), unread };
}

/**
 * Why a model can't take this request, or null (spec §9.6: the list also handles capability gaps). @param {Model} model @param {Request} request
 * @param {{ free?: boolean }} [provider] its provider: a key on the free tier has no paid-only provider tools
 */
export function gap(model, request, provider) {
  if (request.messages.some((m) => m.parts.some((p) => p.type === 'image')) && !model.input.includes('image')) return 'no-images';
  if (request.messages.some((m) => m.parts.some((p) => p.type === 'document')) && !model.input.includes('pdf')) return 'no-documents';
  if (request.messages.some((m) => m.parts.some((p) => p.type === 'audio')) && !model.input.includes('audio')) return 'no-audio';
  if (request.tools?.length && model.tools === false) return 'no-tools';
  if (request.needsProviderTool && !enabledProviderTools(model, request, provider).some((t) => t.kind === request.needsProviderTool)) return 'no-provider-tool';
  if (model.contextWindow && estimateTokens(request, model.providerId) > model.contextWindow) return 'too-long';
  return null;
}

/** The request again, telling the next model what the cut-off reply had said. @param {Request} request @param {string} said @returns {Request} */
export function continueAfter(request, said) {
  const note = /* en */ `[annai: your reply was cut off by a connection problem. You had already said: "${oneLine(said)}✂". Continue exactly where it stops, without repeating any of it.]`;
  return { ...request, messages: [...request.messages, { role: 'user', parts: [{ type: 'text', text: note }] }] };
}

/**
 * Whether a failure is as likely the link's as the model's: it couldn't be reached, its reply dropped, or photos or files got no answer in their
 * send's time (call.js sendCut). A dead spot is no model's fault, so it rests nothing by itself: its model rests once another model answered in
 * its place, which says the link works (§9.6). Asked by every send annai retries (nextStep), by whoever rests a model for another's answer (callRole, a
 * photo's readers, a transcription) and by an open of Koe's live voice. @param {string} kind the failure's, or an attempt's outcome @param {import('./contract.js').Said} [said]
 */
export const linkFailed = (kind, said) => kind === 'unreachable' || kind === 'network' || said?.code === 'send';

/**
 * What a failed try does next, by the one rule for every send annai retries: chat's (callRole) and a transcription's (voice.js `#hear`).
 * Wait and go again, rest the model once its retries are done, or neither. A rate limit is never waited out on the same model: it rests for the
 * wait it stated (none stated: COOLDOWN_MS) and the next is asked at once; Shiori's own call has its one wait at its list's end (callRole, §9.6).
 * What the link failed rests nothing (linkFailed), and how long it is waited for is the link's own rule (Bench.linkWait). With no connection on the device
 * (airplane mode, say) waiting won't help either: the model is asked again as soon as the connection is back.
 * @param {ProviderError} err @param {number} retry how many waits this send has had, and no other go-again (0 after the first try)
 * @param {boolean} [online] what the device says (default: the browser's) @param {() => number | undefined} [linkWait] the wait for the link (Bench.linkWait); none given, none
 * @returns {{ wait?: number, bench?: number }}
 */
export function nextStep(err, retry, online = deviceOnline(), linkWait = undefined) {
  switch (err.kind) {
    case 'overloaded':
      return retry < OVERLOAD_RETRIES.length ? { wait: OVERLOAD_RETRIES[retry] } : { bench: COOLDOWN_MS };
    case 'rate':
      return { bench: err.retryAfter ?? COOLDOWN_MS };
    case 'unreachable':
    case 'network': {
      const wait = online ? linkWait?.() : undefined;
      return wait === undefined ? {} : { wait };
    }
    case 'server':
      return retry < NETWORK_RETRIES.length ? { wait: NETWORK_RETRIES[retry] } : { bench: COOLDOWN_MS };
    case 'context':
    case 'reasoning':
    case 'image':
    case 'upload':
    case 'bad-request':
      return {};
    default:
      // Photos or files not sent in time took all of a send's time: not sent again in this call.
      return linkFailed(err.kind, err.said) ? {} : { bench: COOLDOWN_MS };
  }
}

/**
 * How long a failure rests its model once its retries are done, in ms (0: none), by callRole's rule: nothing for a stop, else nextStep's. The
 * voice's transcription list rests by it; what the link failed it puts in the call's cut list instead (voice.js). @param {ProviderError} err
 */
export function restOf(err) {
  if (err.kind === 'cancelled') return 0;
  return nextStep(err, Infinity).bench ?? 0;
}

/** The reply with what an earlier, cut-off reply had said in front of its text. @param {Reply} reply @param {string} said @returns {Reply} */
function prefixed(reply, said) {
  const parts = reply.parts.slice();
  const i = parts.findIndex((p) => p.type === 'text');
  if (i >= 0) parts[i] = { type: 'text', text: said + /** @type {any} */ (parts[i]).text };
  else parts.unshift({ type: 'text', text: said });
  // What it is sent back as would not be what the provider wrote: no native (the keep-reasoning design §4).
  const { native: _, ...rest } = reply;
  return { ...rest, parts, text: said + reply.text };
}

/** A role's reasoning level: its own, else annai's default for it (spec §9.3). @param {ModelConfig} config @param {string} role */
export const levelOf = (config, role) => config.roles?.[role]?.level ?? /** @type {Record<string, string>} */ (ROLE_LEVELS)[role] ?? 'off';

/** The browser's word on the connection: false is reliable, true can be wrong (a network with no internet). */
export const deviceOnline = () => globalThis.navigator?.onLine !== false;

/** Parts made from heard speech keep its id (G2): as sound or words, the same to a kept turn; not words nothing wrote down. @param {Request} was @param {Request} now @returns {Request} */
const heardIds = (was, now) => (was === now ? now : {
  ...now, messages: now.messages.map((m, i) => ({ ...m, parts: m.parts.map((p, j) => { const h = was.messages[i]?.parts[j]; return h?.type === 'speech' && !(p.type === 'text' && p.text === NOT_TRANSCRIBED) ? /** @type {any} */ ({ ...p, heard: h.id }) : p; }) })),
});

/**
 * How long a role waits for a model's first words, in ms: its own setting, else 8 seconds for Koe and 30 for the rest. Output restarts
 * it: 30 s of nothing is a dead link (a listed Claude at Anthropic, medium: 5.4 s at most, 2026-12-21). `unset` is the wait in seconds of a role other
 * than Koe with none set: Infinity where voice's own wait is the other bound (loop.js), so that one decides. @param {ModelConfig} config @param {string} role @param {number} [unset]
 */
export const firstWordsMs = (config, role, unset = 30) => (config.roles?.[role]?.firstOutputSeconds ?? (role === KOE_CLASSIC ? 8 : unset)) * 1000;

/**
 * Calls a role's models in order until one answers (spec §9.6), and records the whole call as
 * one model.turn in the trace.
 * @param {{ role: string, request: Request, level?: string, config: ModelConfig, types: Map<string, EndpointType>,
 *   keyFor: (providerId: string) => Promise<string | null>, bench: Bench, fetch?: import('./call.js').Fetch, signal?: AbortSignal,
 *   onEvent?: (e: import('./contract.js').StreamEvent) => void, trace?: import('./call.js').ModelTrace, registry?: import('../registry.js').Registry,
 *   sleep?: (ms: number, signal?: AbortSignal) => Promise<void>, now?: () => number, firstOutputMs?: number, online?: () => boolean,
 *   prefer?: string, borrow?: boolean, record?: { tag?: string, wake?: string, prefix?: string, context?: { from: number, to: number }, keepParts?: boolean, handover?: string | null, endLogged?: boolean },
 *   repairImages?: (err: ProviderError, modelId: string, request: Request) => Promise<Request | null>, uploads?: import('./uploads.js').Uploads,
 *   speech?: (model: Model, request: Request, o?: { plain?: boolean, signal?: AbortSignal, standIn?: boolean, onEvent?: (e: import('./contract.js').StreamEvent) => void }) => Promise<Request>, models?: string[],
 *   kept?: import('./kept.js').Kept, scope?: string, tally?: import('../workspace.js').Workspace, missing?: string, read?: ReadFor, readings?: Readings,
 *   askResting?: boolean, standIn?: boolean, keepNative?: boolean, shared?: boolean }} c
 *   models: the models to try in place of the role's list ("Try this model" passes one: no fallback); missing: why a
 *   model's protocol plugin can't be running, when annai knows (no service worker took the page, spec §5.3)
 *   record: what the model.turn notes besides the call; keepParts keeps the reply's parts so the conversation can be rebuilt, and takes a refusal as the reply
 *   repairImages: asked for a repaired request when a model refuses a photo; the same model is then tried again, at most twice (spec §9.9)
 *   uploads: photos uploaded to providers; an upload a provider no longer knows is forgotten, and the same model tried once more
 *   speech: resolves heard speech for the model about to be called (spec §10.3); a throw means nothing in the speech-in list can reach it, and the model is skipped;
 *   its options: plain: the model refused the audio format it was sent, so send WAV; signal: the call's; standIn: the last pass's (below); onEvent: the
 *   call's, told as a transcription's recording goes up for it (speechCall's `sending`: her turn's dock)
 *   kept: turns kept on the provider's side (G2): only a conversation's own, Main's or Koe's (record.keepParts); scope: its
 *   borrow: warm housekeeping, which continues the conversation's live kept chain (if it has one) and deletes its own response, recording nothing
 *   tally: where this device counts provider tools with a monthly allowance (call.js billMonth)
 *   online: whether the device has a connection: with none, a model that can't be reached isn't asked again in this call
 *   read: after every model was tried, those passed over for a photo or PDF in the newest message are tried again, in order, each with what
 *   read makes of those files (§9.6; without it, as for plugins' calls, there is no second pass)
 *   readings: what the conversation has kept of its files, put in place of a file a model can't take wherever it is (§7.2)
 *   keepNative: Shiori's own turns want each reply as the provider returned it, to send back within the turn (the keep-reasoning design §4)
 *   askResting: a turn's own call (Shiori's): a resting model goes to the end of the list, whose rest ends soonest first, and at most one is asked; side jobs
 *   (readers, housekeeping, plugins', quick decisions) never are. Not Koe's list (koe-classic), there or below. In that call, when no model
 *   answered and any it asked was refused for a rate limit with a stated wait of PER_MINUTE_MS or less, it waits the longest of those waits
 *   once, telling onEvent `restart` (what the last model began to say is void), then `wait` on (the wait's ms) and, after it, off, ends the
 *   rests of the models it waited for, and asks only those once more
 *   (her second go), through the passes in their order, so one passed over for a photo is read for again as in the first go (the user's pick U314,
 *   2026-12-08); a Stop ends the wait and the call at once
 *   standIn: a turn's own call (Kokoro's, and Koe's when Kokoro's settings give her no ear or her last call failed, loop.js): after every other pass, the models passed over because nothing in the speech-in list could hear
 *   a segment for them are asked once more, in order, through both passes, with speech still resolved for each (a later model that can hear a
 *   line still gets it: an awake one, or the one resting model a call asks) and a segment nothing can hear sent as "[audio, not transcribed]" (spec §10.3); her second go after a per-minute wait is such a last pass too; side jobs pass none, so the gate,
 *   compaction and a write-down never send it
 *   shared: the other half may send its request on the same link at the same time, so each send is timed on twice its bytes (callOnce)
 * @returns {Promise<{ reply: Reply, attempts: Attempt[], usage: import('./contract.js').Usage, cost: number | undefined, answeredBy: string, modelId: string,
 *   first: string | null, tried: boolean }>} first: the role's first model, by name; tried: whether it was asked (a warm model may answer first)
 */
export async function callRole(c) {
  const { role, config, types, bench, now = Date.now, sleep = defaultSleep, online = deviceOnline } = c;
  const level = c.level ?? levelOf(config, role);
  /** @type {Attempt[]} */
  const attempts = [];
  /** What a model is sent before what a cut-off reply said is added: the request, or the second pass's for its model. */
  let base = c.request;
  let said = '';
  /** What the model asked next is sent: after a reply that was cut off, this one's or another's, it goes on from there. @param {Request} [r] */
  const goingOn = (r = base) => (said ? continueAfter(r, said) : r);
  let usage = { ...NO_USAGE };
  /** @type {number | undefined} */
  let cost;
  const { keepParts, ...meta } = c.record ?? {};
  const keeps = c.kept && (keepParts || c.borrow) && (role === 'main' || role === KOE_CLASSIC) ? c.kept : null;
  // A plugin's call is its own in the trace too, so its hooks don't get the requests it caused.
  const trace = c.trace && typeof meta.tag === 'string' && meta.tag.startsWith('plugin:')
    ? { ...c.trace, request: (/** @type {any} */ i) => /** @type {any} */ (c.trace).request({ ...i, tag: meta.tag }) } : c.trace;
  /**
   * @param {string | null} answeredBy @param {string} text @param {string} [stop] @param {string} [reasoning]
   * @param {import('./contract.js').Part[]} [parts] @param {{ url: string, title?: string }[]} [citations]
   */
  const record = (answeredBy, text, stop, reasoning, parts, citations) => c.trace?.turn(
    { role, level, answeredBy, first, attempts, usage, cost, ...meta, ...(stop ? { stop } : {}), ...(citations?.length ? { citations } : {}) },
    text, reasoning, keepParts ? parts : undefined);
  // How long to wait for the first words: the caller's limit, else the role's own setting (spec §9.6: configurable); Koe answers at once.
  const firstOutputMs = c.firstOutputMs ?? firstWordsMs(config, role);
  const list = c.models ?? candidates(config, role);
  // The role's first model that can answer (its chat ability on), by name, whichever is tried first: Shiori's lines say when another
  // answered, and whether it was tried (null: none).
  const firstId = c.models ? list[0] : chatCandidates(config, role)[0];
  /** The models the request went to: one passed over before it (no PDFs, too long) was never asked. */
  const sentTo = new Set();
  /** What a line written from a model's words says of it: the model, the role's first, and whether that was asked (a resting one was). @param {string} name */
  const byOf = (name) => ({ name, first, tried: sentTo.has(firstId) || restingNow.has(firstId) || attempts.some((a) => a.model === firstId && a.outcome === 'benched') });
  const first = firstId && config.models[firstId] ? modelOf(config.models[firstId]).name : null;
  // The model holding a warm cache goes first: switching back waits until its cache is cold (spec §9.6).
  const preferred = c.prefer && list.includes(c.prefer) ? [c.prefer, ...list.filter((x) => x !== c.prefer)] : list;
  /** Shiori's own call: a turn's (askResting), and not Koe's (koe-classic) list. */
  const hers = Boolean(c.askResting) && role !== KOE_CLASSIC;
  // In her own call, a model resting after an error isn't passed over, so a turn doesn't fail while something might answer (§9.6). Not a rest only
  // the user can end, or a long rest the provider stated (it won't answer, and asking sends the whole request again). Side jobs pass them over.
  const restingNow = new Set(hers ? list.filter((id) => bench.until(id) > now() && !bench.usersToEnd(id) && !bench.why(id)) : []);
  /** The wait each model's last refusal for a rate limit stated, by its id (undefined: none). @type {Map<string, number | undefined>} */
  const stated = new Map();
  const awake = preferred.filter((id) => !restingNow.has(id));
  // The one whose rest ends soonest first; those that failed when asked in this rest form a group of their own, tried last:
  // a dead model would otherwise take the one resting ask from a live one.
  const resting = preferred.filter((id) => restingNow.has(id)).sort((a, b) => bench.until(a) - bench.until(b));
  const fresh = resting.filter((id) => !bench.triedResting(id));
  const marked = resting.filter((id) => bench.triedResting(id));
  /** The resting model asked in this call, when one was. @type {string | null} */
  let restingAsked = null;
  let began = false;
  /** The model the request last went to: what it had begun to say is its (not a model passed over since). */
  let last = '';
  /** The last pass (c.standIn): speech nothing can hear for a model goes as not transcribed. */
  let standIn = false;
  /**
   * The request as a model is sent it: files it can't take as their kept readings or as words, its photo limit of the pictures, each once,
   * and no required tool call for one that refused it. Shared by the passes and the hold-back's check.
   * @param {Model | null} model @param {string} id @returns {(r: Request) => Request}
   */
  const requestFor = (model, id) => (r) => {
    const sees = Boolean(model?.input.includes('image'));
    const reads = Boolean(model?.input.includes('pdf'));
    // A file the conversation has kept a reading of goes as that reading, wherever it is, the newest message's too: it was read once,
    // so it no longer keeps a model out.
    let sent = model && c.readings && !(sees && reads) ? photosAsWords(r, { photos: !sees, documents: !reads, sees, readings: c.readings, kept: true }) : r;
    // A model that takes no photos gets them as words, unless the user's newest message is one: only that needs a model that sees.
    const words = Boolean(model && !sees && !newestPhoto(sent) && sent.messages.some((m) => m.parts.some((p) => p.type === 'image')));
    // The same for a PDF: an older one goes as a note; only one in the newest message needs a model that reads it.
    const notes = Boolean(model && !reads && !newestDocument(sent) && sent.messages.some((m) => m.parts.some((p) => p.type === 'document')));
    if (words || notes) sent = photosAsWords(sent, { photos: words, documents: notes, sees, readings: c.readings });
    // The model's photo limit of the request's distinct pictures, kept pages included, in the turn's window, each once, and its PDFs, each once (spec §4.8).
    sent = { ...sent, messages: limitMedia(sent.messages, model?.images?.maxCount, sent.photosFrom) };
    if (!sent.toolRequired || !bench.unforced.has(id)) return sent;
    const { toolRequired, ...rest } = sent;
    return rest;
  };
  /**
   * What a model is, and why it can't be asked at all, whatever the request: removed, switched off, its type (protocol plugin) not
   * running, or not a chat model. One and the hold-back both use it.
   * @param {string} id
   */
  const lookUp = (id) => {
    const rec = config.models[id];
    const pRec = rec ? config.providers[rec.provider] : undefined;
    const provider = pRec ? providerOf(pRec) : null;
    const ability = rec && provider ? provider.abilities[rec.ability] : undefined;
    const type = ability ? types.get(ability.type) : undefined;
    const model = rec ? modelOf(rec) : null;
    // A model of a switched-off ability is skipped as off; calls never install a missing type (decision 9).
    const out = !rec || !ability || !model ? 'removed' : !ability.on ? 'off' : !type ? 'type-missing' : type.speech || type.realtime ? 'not-chat' : null;
    return { rec, pRec, provider, ability, type, model, out };
  };
  /**
   * Tries one model, its retries and repairs included: its answer, or null when it was passed over or failed (an attempt says why).
   * @param {string} id @returns {Promise<Awaited<ReturnType<typeof callRole>> | null>}
   */
  const one = async (id) => {
    const { rec, pRec, provider, ability, type, model, out } = lookUp(id);
    const forModel = requestFor(model, id);
    const skip = out ?? (Math.max(bench.until(id), bench.until(role)) > now() && !(restingNow.has(id) && (!restingAsked || restingAsked === id)) ? 'benched' : gap(/** @type {Model} */ (model), forModel(goingOn()), provider ?? undefined));
    if (skip || !model || !type || !pRec || !provider) {
      const why = skip === 'benched' ? bench.why(id) : skip === 'type-missing' ? c.missing : undefined;
      attempts.push({
        model: id, name: model?.name ?? id, outcome: skip ?? 'removed', ms: 0, ...(why ? { error: why } : {}), ...(why && skip === 'benched' ? { restsUntil: bench.until(id) } : {}),
        ...(why && skip === 'type-missing' ? { said: /** @type {import('./contract.js').Said} */ ({ code: 'held' }) } : {}),
      });
      return null;
    }
    // One key per provider; a provider with keyHeader sends it in that header (decision 25). The trace learns it first, as the
    // protocol then gets none to tell it. Its plugin's setup may add headers and sharpen error kinds (decision 15).
    const own = await c.keyFor(pRec.id);
    if (own) c.trace?.secret(own);
    let set;
    try {
      set = adjusted(c.registry, pRec.plugin, type, endpointOf(pRec, rec.ability, type.tunables), provider.keyHeader);
    } catch (e) {
      // headers() threw words (setup.js logs them): this model fails.
      attempts.push({ model: id, name: model.name, outcome: 'plugin', ms: 0, error: thrownWords(e) });
      return null;
    }
    const { endpoint, key } = sendKey(set.endpoint, own, provider.keyHeader);
    let repairs = 0;
    let uploadRetries = 0;
    let plain = false;
    let whole = false;
    let again = false;
    /** The provider refused the reasoning sent back: asked again without it (the keep-reasoning design §8). */
    let unreasoned = false;
    /** This model's own request once a refused photo was repaired for it: never the next model's. @type {Request | null} */
    let repaired = null;
    /** The waits this model has had (nextStep), counted apart from every other go-again. */
    let retry = 0;
    for (;;) {
      // Heard speech is resolved against the model actually receiving it, at every attempt (spec §10.3).
      const asked = repaired ?? forModel(goingOn());
      const unsent = unreasoned ? { ...asked, messages: withoutNatives(asked.messages) } : asked;
      let sendable = unsent;
      if (c.speech) {
        try {
          sendable = await c.speech(model, unsent, { plain, signal: c.signal, standIn, ...(c.onEvent ? { onEvent: c.onEvent } : {}) });
          if (keeps) sendable = heardIds(unsent, sendable);
        } catch (e) {
          const said = /** @type {any} */ (e)?.said;
          attempts.push({ model: id, name: model.name, outcome: 'no-speech', ms: 0, error: thrownWords(e), ...(said ? { said } : {}) });
          break;
        }
      }
      // Another model starts over: what the last one had begun to say is cut, and named by it.
      if (began) c.onEvent?.({ type: 'restart', by: byOf(last) });
      sentTo.add(id);
      if (restingNow.has(id)) restingAsked = id;
      last = model.name;
      began = true;
      const started = now();
      try {
        const reply = await callOnce({
          type: set.type, endpoint, ability, model, key, request: sendable, level, fetch: c.fetch, signal: c.signal, onEvent: c.onEvent,
          trace, registry: c.registry, now, firstOutputMs, uploads: c.uploads, tally: c.tally, keepNative: Boolean(c.keepNative), shared: Boolean(c.shared), ...(keeps ? { keep: { kept: keeps, scope: c.scope ?? SYS, chain: !whole, secret: own, ...(c.borrow ? { borrow: true } : {}), ...(again ? { again: true } : {}) } } : {}),
        });
        // Declined: that is an answer in a turn of hers, and in "Try this model", where a person reads it. A side job would keep the words as what it
        // asked for (a heard line's words, a photo's, the summary), so there it is this model's failure, and the next is asked.
        if (reply.stop === 'refusal' && !keepParts) {
          // The words are the reason, up to the 500 characters a provider's error words are shown at; a longer reply is one a filter cut part-way, no reason.
          const why = reply.text.length <= 500 ? reply.text : '';
          throw Object.assign(new ProviderError('bad-request', why || /* en */ 'It declined to answer.', why ? {} : { said: { code: 'declined' } }), { usage: reply.usage, cost: reply.cost });
        }
        usage = addUsage(usage, reply.usage);
        cost = addCost(cost, reply.cost);
        // The resting models it never reached are in the Trace too, as passed over.
        // One that can't be asked at all (switched off, say) says so, not that it rests.
        for (const x of resting) if (x !== id && !attempts.some((a) => a.model === x)) attempts.push({ model: x, name: config.models[x] ? modelOf(config.models[x]).name : x, outcome: lookUp(x).out ?? 'benched', ms: 0 });
        attempts.push({ model: id, name: model.name, outcome: 'ok', ms: now() - started, ...(reply.cost !== undefined ? { cost: reply.cost } : {}) });
        // Asked while it rested, and it answered: it rests no more, so the next call asks it in its place again.
        if (restingAsked === id) bench.clear(id);
        bench.answered(id, started);
        // A model the link failed in this call rests now that another answered in its place: the link works, and something else answers meanwhile (§9.6;
        // not with no connection on the device: a model on it answered, which says nothing of the link). Asked while it rested, it is marked as asked, as
        // a failure that rests it is (below): it holds no awake model back again in this rest.
        for (const a of online() ? askedBy(attempts) : []) {
          if (!linkFailed(a.outcome, a.said)) continue;
          bench.bench(a.model, COOLDOWN_MS, now());
          if (restingAsked === a.model) bench.askedResting(a.model);
        }
        const answered = unreasoned ? { ...reply, natives: /** @type {const} */ ('refused') } : reply;
        const full = said ? prefixed(answered, said) : answered;
        const reasoning = full.parts.map((p) => (p.type === 'reasoning' ? p.text : '')).filter(Boolean).join('\n\n');
        await record(model.name, full.text, reply.stop, reasoning, full.parts, reply.citations);
        return { reply: full, attempts, usage, cost, answeredBy: model.name, modelId: id, first, tried: byOf(model.name).tried };
      } catch (e) {
        const err = e instanceof ProviderError ? e : new ProviderError('plugin', thrownWords(e));
        // What a call that failed had used is spent, stopped, timed out or cut off part-way: the turn's record (the Trace, the day's
        // spend) counts it.
        const spent = Boolean(err.usage && Object.values(err.usage).some((v) => typeof v === 'number' && v > 0));
        if (spent) {
          usage = addUsage(usage, /** @type {any} */ (err.usage));
          cost = addCost(cost, err.cost);
        }
        attempts.push({ model: id, name: model.name, outcome: err.kind, ms: now() - started, error: err.message, ...(err.said ? { said: err.said } : {}), ...(spent && err.cost !== undefined ? { cost: err.cost } : {}) });
        if (err.kind === 'rate') stated.set(id, err.retryAfter);
        if (err.kind === 'cancelled') {
          err.by = byOf(model.name); // what it had begun to say is cut, and named by this model
          await record(null, said + err.partial);
          throw err;
        }
        if (err.partial) {
          // Handled like an interruption: whoever is asked next continues from here, this model again when the link cut it (below), else the next.
          said += err.partial;
          if (repaired) repaired = goingOn(repaired);
          if (!linkFailed(err.kind)) break;
        }
        if (err.kind === 'reasoning' && !unreasoned) {
          // The provider refused the reasoning annai sent back: the same model, once more, without it; no rest, and no other model.
          unreasoned = true;
          continue;
        }
        if (err.again && !again) {
          // The server said it lacked the kept turn, and has it: a passing error. The same chained call, once more.
          again = true;
          continue;
        }
        if (err.whole && !whole) {
          // The kept turn this continued failed: the same model again, whole, once.
          whole = true;
          continue;
        }
        if (err.kind === 'upload' && c.uploads && uploadRetries < 1) {
          // An expired or unknown upload (spec §9.9): upload again, once.
          await c.uploads.forget(endpoint.id);
          uploadRetries++;
          continue;
        }
        if (err.kind === 'bad-request' && !plain && formatRefused(err.message) && sendable.messages.some((m) => m.parts.some((p) => p.type === 'audio' && p.mediaType !== 'audio/wav'))) {
          // An audio format the model refused (spec §10.6): the same model again, with WAV, once.
          plain = true;
          continue;
        }
        if (err.kind === 'bad-request' && base.toolRequired && !bench.unforced.has(id) && refusesRequired(err.message)) {
          // A model or server that refuses a required tool call: the same model again without it, and never again with it.
          bench.unforced.add(id);
          continue;
        }
        if (err.kind === 'image' && c.repairImages && repairs < 2) {
          // The request as the model received it (its kept pages and limit in it), so a learned limit applies to all of it; the
          // repaired request is this model's alone, and the next model starts from the shared one.
          const fixed = await c.repairImages(err, id, asked).catch((/** @type {unknown} */ x) => { console.warn(/* en */ 'the photo repair failed', x); return null; });
          if (fixed) {
            repairs++;
            repaired = fixed;
            continue; // the same model again (spec §9.9)
          }
        }
        // A rate limit rests the model for the wait it stated and the next is asked; her own call's one wait is at the list's end (below).
        const step = nextStep(err, retry, online(), () => bench.linkWait(id, retry, started, now(), err.kind === 'network'));
        if (step.wait !== undefined) {
          retry++;
          await sleep(step.wait, c.signal); // a Stop ends the wait at once; the next try meets the Stop
          continue;
        }
        // A resting model the link failed gives up its place as the one asked (not with no connection on the device): asked again first each
        // time, a dead one would keep a working model that rests from ever being asked.
        if (restingAsked === id && online() && linkFailed(err.kind, err.said)) bench.askedResting(id);
        if (step.bench !== undefined) {
          const long = err.kind === 'rate' && step.bench > LONG_REST_MS ? restText(now() + step.bench, now()) : undefined;
          if (long) Object.assign(attempts[attempts.length - 1], { error: long, restsUntil: now() + step.bench });
          bench.bench(id, step.bench, now(), long, err.kind);
          // Asked while it rested, and this failure benched it: it doesn't hold an awake model back again in this rest, and goes after the
          // other resting models.
          if (restingAsked === id) bench.askedResting(id);
        }
        break;
      }
    }
    return null;
  };
  /** Awake models whose reading of a file failed, held back until a resting model that takes it as it is was tried. @type {{ id: string, base: Request }[]} */
  const blind = [];
  /** Whether a resting model would be asked with the request as it is: nothing keeps it out, as it would be sent it. */
  // One that failed when asked in this rest (and was rested again for it) holds no one back: it is only asked at the list's end.
  const restingTakes = () => !restingAsked && resting.some((x) => {
    if (bench.triedResting(x)) return false;
    const { model, provider, out } = lookUp(x);
    return Boolean(!out && model && gap(model, requestFor(model, x)(c.request), provider ?? undefined) === null);
  });
  /**
   * Both passes over some models: the first with the request as it is; the second (the bookings design, goal 11) for those a photo or PDF
   * in the newest message kept out, with each one it can't take read by whoever can (c.read), and older ones as words.
   * @param {string[]} ids @param {boolean} [holdBlind] hold back an awake model whose reading failed, for a resting one that takes the file (blind)
   */
  const passes = async (ids, holdBlind = false) => {
    base = c.request;
    for (const id of ids) {
      const r = await one(id);
      if (r) return r;
    }
    const passed = c.read ? [...new Set(attempts.filter((a) => ids.includes(a.model) && (a.outcome === 'no-images' || a.outcome === 'no-documents')).map((a) => a.model))] : [];
    for (const id of passed) {
      // Only one resting model is asked in a call: none is read for once one was.
      if (restingAsked && restingAsked !== id && restingNow.has(id)) continue;
      const model = modelOf(config.models[id]);
      // What else keeps it out (too long, no tools…) is checked before anything is read for it, on what it would be sent.
      const pRec = config.providers[config.models[id].provider];
      const worded = photosAsWords(c.request, { photos: !model.input.includes('image'), documents: !model.input.includes('pdf') });
      const other = gap(model, { ...worded, messages: limitMedia(worded.messages, model.images?.maxCount, worded.photosFrom) }, pRec ? providerOf(pRec) : undefined);
      if (other) {
        attempts.push({ model: id, name: model.name, outcome: other, ms: 0 });
        continue;
      }
      const read = await readFor(c.request, model, /** @type {NonNullable<typeof c.read>} */ (c.read), c.signal, c.readings);
      base = read.request;
      // Its reading failed, and a resting model takes the file as it is: that one is asked first; this one answers without the file
      // only if it fails too. A reading that worked is answered at once (a dead resting model is never waited on).
      if (holdBlind && read.unread && restingTakes()) {
        blind.push({ id, base });
        continue;
      }
      const r = await one(id);
      if (r) return r;
    }
    return null;
  };
  // Three groups, each through both passes, with at most one resting model asked in all: awake models, resting ones, then resting ones
  // that failed when asked in this rest (§9.6: a dead photo model at rest mustn't hold up every photo turn).
  const answer = (await passes(awake, true)) ?? (await passes(fresh)) ?? (await passes(marked));
  if (answer) return answer;
  for (const b of blind) {
    base = b.base;
    const r = await one(b.id);
    if (r) return r;
  }
  // The last pass (spec §10.3): the models passed over for a line nothing could hear for them, once more, in the order they were tried, with
  // speech resolved again for each (a line something hears now goes as heard) and a line nothing hears as not transcribed.
  const deaf = c.standIn ? [...new Set(attempts.filter((a) => a.outcome === 'no-speech').map((a) => a.model))] : [];
  if (deaf.length) {
    standIn = true;
    const r = await passes(deaf);
    if (r) return r;
  }
  // The list is through with no answer. Her own call, where a model it asked was refused for a rate limit with a stated wait of a minute or
  // less (§9.6; the user's pick U314, 2026-12-08): she waits once, the dock saying the seconds of the longest wait, ends the rests of the
  // models she waited for, and asks only those again (her second go: the passes, in their order). One such model is enough, though the pick says
  // "every model" (Q-DE): the aim is that a limit freeing within the minute ends no turn, whatever the other models do (overloaded, or at a
  // day's limit). The longest of the waits, so each is asked again once its own wait is over and none early. Only the models waited for:
  // the others failed for something a minute doesn't mend, or rest on; asking them again would send the same request again (a refused photo
  // repaired twice) over state built for one go. So a model whose own rest ends during the wait isn't asked again in this call.
  const waits = hers ? askedBy(attempts).flatMap((a) => {
    const ms = a.outcome === 'rate' ? stated.get(a.model) : undefined;
    return ms !== undefined && ms <= PER_MINUTE_MS ? [{ id: a.model, ms }] : [];
  }).sort((a, b) => b.ms - a.ms) : [];
  if (waits.length) {
    const { ms } = waits[0];
    // What the last model began to say is void, as when another model is asked (above): a reply that broke off mid-speech would otherwise keep the
    // dock at Speaking through the wait, whichever order the models are in. (A model was asked, so `last` is set: one of them was refused for a rate limit.)
    c.onEvent?.({ type: 'restart', by: byOf(last) });
    c.onEvent?.({ type: 'wait', on: true, ms });
    await sleep(ms, c.signal);
    c.onEvent?.({ type: 'wait', on: false });
    if (c.signal?.aborted) {
      // A Stop ends the wait at once, and the call: nothing more is sent.
      const stop = new ProviderError('cancelled', /* en */ 'Stopped.', { said: { code: 'kind' } });
      stop.by = byOf(last);
      await record(null, said);
      throw stop;
    }
    for (const w of waits) bench.clear(w.id);
    if (c.standIn) standIn = true; // her second go is the last pass too: a line nothing can hear for a waited model goes as not transcribed, not skipped
    const again = await passes(preferred.filter((x) => waits.some((w) => w.id === x)));
    if (again) return again;
  }
  // A quick decision the link failed rests its own list once its tries are had, as Koe's list rests: a slow dead one isn't asked at every line, one
  // behind another, and a model it shares with another list isn't passed over there for it (§9.7).
  if (role === 'decide' && online() && askedBy(attempts).some((a) => linkFailed(a.outcome, a.said))) bench.bench(role, COOLDOWN_MS, now());
  await record(null, said);
  throw new AllFailedError(attempts, said, began ? byOf(last) : undefined);
}

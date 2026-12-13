import { t } from './l10n.js';
import { asSentence } from './intl.js';
import { isWordlessEvent, thrownWords } from './errors.js';

/** Words said of plugins in several places, in annai's English for models and the log; the screens' words are the functions below. */
/* en */
const OWN = "annai's own plugin uses this name";
/** A package from elsewhere can't take one of annai's own ids. */
/* en */
export const TAKEN = `${OWN}, so a package from elsewhere can't have it. Ask its author to rename it.`;
/** One from elsewhere that holds one is never used as annai's own. */
/* en */
export const NOT_OWN = `${OWN}, but the one installed came from elsewhere, so annai won't use it. Remove it in Settings → Plugins, then try again.`;
/** A plugin the user switched off stays off. */
/* en */
export const TURN_ON = 'Turn it on in Settings → Plugins, then try again.';
/** TAKEN, NOT_OWN and TURN_ON in the screens' words (the shown rule). */
export const takenShown = () => t`annai's own plugin uses this name, so a package from elsewhere can't have it. Ask its author to rename it.`;
export const notOwnShown = () => t`annai's own plugin uses this name, but the one installed came from elsewhere, so annai won't use it. Remove it in Settings → Plugins, then try again.`;
export const turnOnShown = () => t`Turn it on in Settings → Plugins, then try again.`;

const by = (/** @type {string} */ f) => (/** @type {any} */ x) => String(x?.[f]);
/** Kinds whose names have one owner, with how a name is read. @type {Record<string, (item: any) => string>} */
export const NAMED = Object.freeze({
  tool: by('name'), 'endpoint-type': by('type'), 'storage-type': by('type'), skill: by('name'), personality: by('name'), 'ui:component': by('name'), 'ui:card-type': by('type'), search: by('id'),
});
/** Kinds handed the user's keys: rank alone owns them, never a choice. */
export const KEYED = new Set(['endpoint-type', 'storage-type']);

/** How owners are found (reserved: 'only' annai's alone, 'own' annai's until chosen; official: whose a keyed name is).
 * @typedef {{ rank: (pluginId: string) => (number | string)[], choice: (kind: string, name: string) => string | undefined,
 *   reserved: (kind: string, name: string) => 'only' | 'own' | null, official?: (kind: string, name: string) => string | undefined }} Rules
 * @typedef {{ kind: string, name: string, owner: string, used: boolean, reserved: boolean, chosen: boolean }} Clash */
/** @type {Rules} before setRules: the first to register owns a name */
const FIRST = { rank: () => [], choice: () => undefined, reserved: () => null };

/** Two ranks of one length compared element by element: below 0 when a comes first. @param {(number | string)[]} a @param {(number | string)[]} b */
export function compareRanks(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/** Errors that mean a plugin's code is broken, rather than a tool saying it can't do something: the six classes the language defines for a program that
 * does something wrong (URIError is what `decodeURIComponent` throws on a bad string, and `encodeURIComponent` on a lone surrogate). */
const BUGS = [TypeError, ReferenceError, RangeError, SyntaxError, EvalError, URIError];

/** DOMException names that are a programming error, by allowlist: the engine throws these as a DOMException, so no class above matches them (a bad
 * selector is a SyntaxError, `atob` on bad input an InvalidCharacterError, `structuredClone` of a function a DataCloneError). Every other name is an
 * answer: a link, a stop, a time limit, a full phone or annai's own store can all give AbortError, TimeoutError, NetworkError, QuotaExceededError,
 * InvalidStateError or NotFoundError. */
const BUG_NAMES = new Set(['SyntaxError', 'InvalidCharacterError', 'DataCloneError', 'HierarchyRequestError', 'IndexSizeError']);

/** A request the engine couldn't make or finish, in its words as measured (fetch-words, 2026-12-12). */
const FAILED = new RegExp(`^(?:${[
  'Failed to fetch', // Chromium; a cut body's text() too
  'network error', // Chromium: a cut body's stream
  'Load failed', // WebKit: all
  'FetchEvent\\.respondWith received an error: .*', // WebKit, through annai's service worker
  'NetworkError when attempting to fetch resource\\.', // Firefox
  'Content-Length header of network response exceeds response Body\\.', // Firefox: a cut body
  'Error in input stream', // Firefox: a cut body's stream
].join('|')})$`, 's');

/**
 * Whether an error is the browser's own account of a request it couldn't make or finish: the link's, when a plugin's own code reads the reply (§17).
 * Part of the rule (isPluginBug) wherever annai runs a plugin's code outside an endpoint type's call (a tool, a hook, a drawing, a provider's
 * list, sign-in and the like), for code that calls the browser's own fetch; an endpoint type's call decides by position (call.js asProviderError).
 * By the engines' whole sentences (they give no code): a plugin's TypeError naming fetch (`this.fetch is not a function`) is its bug, as is a
 * sentence not measured; an Event with no words (an image that wouldn't load) is an answer.
 * @param {unknown} e
 */
export function isFetchFailure(e) {
  return (e instanceof TypeError && FAILED.test(e.message)) || isWordlessEvent(e);
}

/** An address the browser refused, or one with a name or password the request can't carry, in the engine's words as measured (fetch-words, 2026-12-12); the address inside is any. */
const ADDRESS = new RegExp(`^(?:${[
  "Failed to construct 'URL': Invalid URL", // Chromium: `new URL`
  "Failed to construct 'Request': Request cannot be constructed from a URL that includes credentials: .*", // Chromium: `new Request`
  "Failed to execute 'fetch' on '(?:Window|WorkerGlobalScope)': (?:Failed to parse URL from|Request cannot be constructed from a URL that includes credentials:) .*", // Chromium: fetch
  'URL constructor: .* is not a valid URL\\.', // Firefox: `new URL`
  'Request constructor: .* is an url with embedded credentials\\.', // Firefox: `new Request`
  '(?:Window|WorkerGlobalScope)\\.fetch: .* is (?:not a valid URL|an url with embedded credentials)\\.', // Firefox: fetch
  '".*" cannot be parsed as a URL\\.', // WebKit: `new URL`, and fetch
  'URL is not valid or contains user credentials\\.', // WebKit: fetch
].join('|')})$`, 's');

/**
 * An address the user typed that isn't one (`new URL` throws), or one that holds a name or password: the user's to fix, not a plugin's bug. Where a
 * plugin's own code makes the request (isPluginBug's paths) annai has no address to check, so the engines' whole sentences are what there is (ADDRESS, as
 * FAILED: never words inside a message). A sentence this list doesn't know counts as a crash, for that run of annai only: nothing of a plugin's failures
 * is kept. An endpoint type's call, a live open and a model list check the typed address by state, before the plugin's code runs (call.js, open.js,
 * service.js); a `run` type's call and its own list are left out of that check, as such a type may need no address (the scripted model's is empty). This
 * test goes by the engine's words and knows no type, so a `run` type's own `new URL` that throws is spared like any other's.
 * @param {unknown} e
 */
export const isBadAddress = (e) => e instanceof TypeError && ADDRESS.test(e.message);

/**
 * Whether an error is a bug in a plugin's code (spec §5.5) rather than its answer, outside callOnce's and speechCall's calls (asProviderError):
 * the one rule for a tool, a hook, a drawing and every other place annai runs a plugin's code (threw), a start excepted (guard). annai's own error classes
 * (AllFailedError, ProviderError, StorageFullError, ValidationError, PluginError and the rest) are no crash class, so what annai's own APIs throw for
 * a refusal, a limit or a link never counts. Its throws of a crash class are for a wrong argument (bytes.js), a wrong return (call.js) and inflate's
 * RangeErrors (zip.js turns them into a ZipError); a crash class the engine throws inside one of its APIs counts too (`readJSON`
 * on a file that isn't JSON), as in the plugin's own code. A fetch the browser couldn't make (isFetchFailure, a wordless Event too) is an answer (§17).
 * @param {unknown} e
 */
export function isPluginBug(e) {
  if (isFetchFailure(e) || isBadAddress(e)) return false;
  if (!(e instanceof Error)) return true;
  return BUGS.some((B) => e instanceof B) || (e instanceof DOMException && BUG_NAMES.has(e.name));
}

export class PluginError extends Error {
  /**
   * @param {string} pluginId @param {string} message annai's English, for a model and the log
   * @param {{ cause?: unknown, shown?: string, en?: string | boolean }} [o] shown: the screens' words, where annai has them (the shown rule; a screen
   *   shows shown ?? message). en: the part of shown that is a developer's English (true: all of it), to mark lang="en". With neither shown nor a cause
   *   (a plugin's error carries its own words), the message is annai's English and is marked whole (en: true).
   */
  constructor(pluginId, message, { cause, shown, en } = {}) {
    super(`${pluginId}: ${message}`, cause === undefined ? undefined : { cause });
    this.name = /* en */ 'PluginError';
    this.pluginId = pluginId;
    this.shown = shown;
    /** @type {boolean | string} */
    this.en = en ?? (shown === undefined && cause === undefined);
  }
}

/** A plugin whose new code waits for annai's next start. @param {string} id */
export const restartNeeded = (id) => new PluginError(id, /* en */ 'was updated. Restart annai to run the new version.', { shown: t`It was updated. Restart annai to run the new version.` });

/**
 * Everything plugins contribute, grouped by kind ("schema", "tool", …), and the one answer to "has this plugin failed enough" (spec §5.5):
 * what a call of its code throws, or a promise annai reads rejects with, is a plugin.error event (threw), written once while it repeats; a plugin
 * that crashes (isPluginBug) maxFailures times in a row, with no call of it annai made returning in between (succeeded, settled, guard), is
 * switched off until enable() is called or annai starts again. Nothing of it is kept: on or off in installed.json is the user's alone.
 */
/**
 * Why a plugin was switched off, as data: it failed count times in a row, or its hooks were handed more than entries log entries in
 * seconds (a loop). The card makes its words from it. @typedef {{ kind: 'failed', count: number } | { kind: 'loop', entries: number, seconds: number }} DisabledWhy
 */

/** Why, in annai's English, as the log keeps it for the Trace. @param {DisabledWhy} why */
export const disabledReason = (why) => /* en */ (why.kind === 'loop' ? `its hooks were handed more than ${why.entries} log entries in ${why.seconds} seconds, which looks like a loop` : `failed ${why.count} times in a row`);

export class Registry {
  /** @type {Map<string, { pluginId: string, item: any, seq: number }[]>} */ #items = new Map();
  #seq = 0;
  /** @type {Rules} */ #rules = FIRST;
  /** @type {Map<string, number>} */ #failures = new Map();
  /** @type {Set<string>} */ #disabled = new Set();
  /** @type {Map<string, string>} each plugin's last plugin.error line: one that repeats is written once */ #said = new Map();
  /** @type {Set<() => void>} */ #listeners = new Set();
  /** @type {Set<(info: { pluginId: string, why: DisabledWhy, message: string }) => void>} */ #offs = new Set();

  /** @param {{ log?: (ev: { type: string, actor: string, data: any }) => unknown, maxFailures?: number }} [opts] */
  constructor(opts = {}) {
    this.log = opts.log ?? (() => {});
    this.maxFailures = opts.maxFailures ?? 3;
  }

  /**
   * Kept at its plugin's rank, after that plugin's earlier ones, whichever plugin's start ends first (they start side by side): every list read
   * in order (Shiori's tools, hooks, the first pdf-pages) reads as at the next launch. @param {string} pluginId @param {string} kind @param {any} item
   * @returns {() => void} removes this contribution
   */
  add(pluginId, kind, item) {
    const entry = { pluginId, item, seq: this.#seq++ };
    const list = this.#items.get(kind) ?? [];
    const rank = this.#rules.rank(pluginId);
    let at = list.length;
    while (at > 0 && compareRanks(this.#rules.rank(list[at - 1].pluginId), rank) > 0) at--;
    list.splice(at, 0, entry);
    this.#items.set(kind, list);
    this.#emit();
    return () => {
      const l = this.#items.get(kind);
      const i = l ? l.indexOf(entry) : -1;
      if (l && i >= 0) {
        l.splice(i, 1);
        this.#emit();
      }
    };
  }

  /** Contributions of a kind from plugins not switched off; of a named kind, each name's owner's. @param {string} kind */
  list(kind) {
    return this.entries(kind).map((e) => e.item);
  }

  /**
   * Contributions of a kind with the plugin each came from; of a named kind, one per name, its owner's. all: every one, used or not, on or off.
   * @param {string} kind @param {{ all?: boolean }} [o] @returns {{ pluginId: string, item: any }[]}
   */
  entries(kind, { all = false } = {}) {
    const name = NAMED[kind];
    const seen = new Set();
    return (this.#items.get(kind) ?? []).filter((e) => all || (!this.#disabled.has(e.pluginId) && (!name || (!seen.has(name(e.item))
      && this.owner(kind, name(e.item))?.pluginId === e.pluginId && seen.add(name(e.item)))))).map((e) => ({ pluginId: e.pluginId, item: e.item }));
  }

  /** @param {Rules} rules */
  setRules(rules) {
    this.#rules = rules;
    this.#emit();
  }

  /** A name's owner: annai's, the user's choice while it runs, else the lowest rank running; null: nobody. @param {string} kind @param {string} name @returns {{ pluginId: string, chosen: boolean } | null} */
  owner(kind, name) {
    const how = this.#rules.reserved(kind, name);
    if (how === 'only') return { pluginId: 'annai', chosen: false };
    const read = NAMED[kind] ?? (() => '');
    const live = (this.#items.get(kind) ?? []).filter((e) => !this.#disabled.has(e.pluginId) && read(e.item) === name);
    const chosen = this.choosable(kind, name) && this.#rules.choice(kind, name);
    if (chosen && live.some((e) => e.pluginId === chosen)) return { pluginId: chosen, chosen: true };
    const rank = (/** @type {{ pluginId: string, seq: number }} */ e) => [...this.#rules.rank(e.pluginId), e.seq];
    const [first] = live.sort((a, b) => compareRanks(rank(a), rank(b)));
    const top = first && this.#rules.rank(first.pluginId)[0];
    if (how === 'own' && top !== 0) return { pluginId: 'annai', chosen: false };
    // A keyed name annai's official plugin provides is never a third party's.
    if (first && !(Number(top) <= 1) && KEYED.has(kind) && this.#rules.official?.(kind, name)) return null;
    return first ? { pluginId: first.pluginId, chosen: false } : null;
  }

  /** Whether a choice may move a name. @param {string} kind @param {string} name */
  choosable(kind, name) {
    return !KEYED.has(kind) && this.#rules.reserved(kind, name) !== 'only';
  }

  /** A plugin's names that it doesn't own, or that the user chose: its page's Names. @param {string} pluginId @returns {Clash[]} */
  clashes(pluginId) {
    /** @type {Clash[]} */
    const out = [];
    for (const [kind, read] of Object.entries(NAMED)) {
      const all = this.#items.get(kind) ?? [];
      for (const name of new Set(all.filter((e) => e.pluginId === pluginId).map((e) => read(e.item)))) {
        const o = this.owner(kind, name);
        if (o?.pluginId === pluginId && !o.chosen) continue;
        out.push({ kind, name, owner: o?.pluginId ?? ((KEYED.has(kind) && this.#rules.official?.(kind, name)) || pluginId), used: o?.pluginId === pluginId, reserved: !this.choosable(kind, name), chosen: Boolean(o?.chosen) });
      }
    }
    return out;
  }

  /** @param {string} pluginId */
  removePlugin(pluginId) {
    let changed = false;
    for (const [kind, l] of this.#items) {
      const kept = l.filter((e) => e.pluginId !== pluginId);
      if (kept.length !== l.length) {
        this.#items.set(kind, kept);
        changed = true;
      }
    }
    if (changed) this.#emit();
  }

  /** @param {string} pluginId */
  isDisabled(pluginId) {
    return this.#disabled.has(pluginId);
  }

  /** Clears a plugin's failure count and its last plugin.error line, and switches it back on: its Turn on, and its Remove. @param {string} pluginId */
  enable(pluginId) {
    this.#failures.delete(pluginId);
    this.#said.delete(pluginId);
    if (this.#disabled.delete(pluginId)) this.#emit();
  }

  /** A call into a plugin worked: its run of failures is over. @param {string} pluginId */
  succeeded(pluginId) {
    this.#failures.set(pluginId, 0);
  }

  /**
   * What a call into a plugin returned, where annai reads no answer of it (a live message or driver call, an avatar's call, heard clips, a dock
   * action): the call worked (succeeded), and a promise once it resolves; what a promise rejects with is the call's own throw, late (threw).
   * @param {string} pluginId @param {string} name what was called, for the log @param {unknown} r
   */
  settled(pluginId, name, r) {
    if (typeof (/** @type {any} */ (r))?.then === 'function') /** @type {any} */ (r).then(() => this.succeeded(pluginId), (/** @type {unknown} */ e) => this.threw(pluginId, name, e));
    else this.succeeded(pluginId);
  }

  /** Counts a failure annai has judged its plugin's itself (an endpoint type's call by position, a crash on a path that hands the answer on, a live trigger's check, the hooks' loop guard, a component's or an avatar's create() that returned the wrong thing). @param {string} pluginId @param {string} name @param {unknown} e */
  fail(pluginId, name, e) {
    this.#fail(pluginId, name, e);
  }

  /**
   * What a plugin's code threw where annai called it (a hook through guard, a drawing, a dock action, a component, an avatar's call, heard clips, a
   * live protocol's code), or what a promise such a call returned rejects with (guard, settled): always logged, once while it repeats, and counted
   * only when it is a crash (isPluginBug), as a tool's is. Any other error is its answer (for want of a link, in its own words): it neither adds to
   * its plugin's run of failures nor ends it, and has no count. A start's failure is not here (guard).
   * @param {string} pluginId @param {string} name @param {unknown} e
   */
  threw(pluginId, name, e) {
    if (isPluginBug(e)) this.#fail(pluginId, name, e);
    else this.#note(pluginId, { name, message: thrownWords(e) });
  }

  /**
   * A function of a plugin's, as a call that frames what it throws (a PluginError carrying the plugin's id and, for a start, the card's words). It is
   * refused while the plugin is switched off, and a call that works ends the plugin's run of failures. A throw of it is a plugin.error line and
   * counts like threw's, except a start's ('starting': the module's load and activate()).
   * @template {(...args: any[]) => any} F
   * @param {string} pluginId @param {string} name what the function is, for messages
   * @param {F} fn
   * @returns {(...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>>}
   */
  guard(pluginId, name, fn) {
    return async (...args) => {
      if (this.#disabled.has(pluginId)) throw new PluginError(pluginId, /* en */ 'is switched off after repeated errors', { shown: t`It is switched off after repeated errors.` });
      try {
        // No promise: the run ends at once, as a throw counts at once (a batch's hook).
        const got = fn(...args);
        const result = typeof got?.then === 'function' ? await got : got;
        this.#failures.set(pluginId, 0);
        return result;
      } catch (e) {
        // A start's failure is that launch's: a line in the Trace and the card, never a count (annai never switches a plugin off for not starting).
        // Any other call counts when it is a crash; the error still reaches the caller.
        if (name === 'starting') this.#note(pluginId, { name, message: thrownWords(e) });
        else this.threw(pluginId, name, e);
        const was = /** @type {any} */ (e);
        const message = thrownWords(e);
        // What went wrong: annai's words for the screens where it has them (shown), else the plugin's own, or annai's own English check (en).
        const why = typeof was?.shown === 'string' ? was.shown : message.startsWith(`${pluginId}: `) ? message.slice(pluginId.length + 2) : message;
        // annai's own words are the frame, in the screens' words; no words to frame leaves "Starting failed." (asSentence drops the colon);
        // only a start reaches a screen (a hook's error is logged, and counted when it is a crash, nothing more).
        const shown = name !== 'starting' ? undefined : asSentence(t`Starting failed: ${why}`);
        // The English inside it, for lang="en": all of `why` where annai marked all of it, or the part it named; the plugin's own words never.
        const en = was?.en === true || isWordlessEvent(was) ? (shown === undefined ? true : why) : typeof was?.en === 'string' ? was.en : false;
        throw new PluginError(pluginId, /* en */ `${name} failed: ${message}`, { cause: e, shown, en });
      }
    };
  }

  /** Told each time a plugin is switched off after repeated errors (spec §5.5: "with a card saying why"). @param {(info: { pluginId: string, why: DisabledWhy, message: string }) => void} fn */
  onDisabled(fn) {
    this.#offs.add(fn);
    return () => this.#offs.delete(fn);
  }

  /** @param {() => void} fn */
  onChange(fn) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  /** @param {string} pluginId @param {string} name @param {any} e */
  #fail(pluginId, name, e) {
    // Switched off already (its code may still run: a live driver's close() as its session ends, a late timer): it has failed enough, so nothing more is counted.
    if (this.#disabled.has(pluginId)) return this.#note(pluginId, { name, message: thrownWords(e) });
    const n = (this.#failures.get(pluginId) ?? 0) + 1;
    this.#failures.set(pluginId, n);
    this.#note(pluginId, { name, message: thrownWords(e), count: n });
    // The card's last error is annai's own words for it where it has them (shown: a sentence in the screens' language), else the message.
    if (n >= this.maxFailures) this.disable(pluginId, { kind: 'failed', count: n }, typeof e?.shown === 'string' ? e.shown : thrownWords(e));
  }

  /**
   * Switches a plugin off until enable() is called (spec §5.5), and says so once: in the log and to
   * onDisabled's listeners, who make the card's words from why. @param {string} pluginId @param {DisabledWhy} why
   * @param {string} [message] the last error
   */
  disable(pluginId, why, message) {
    if (this.#disabled.has(pluginId)) return;
    this.#disabled.add(pluginId);
    const reason = disabledReason(why);
    this.#safeLog({ type: 'plugin.disabled', actor: 'system', data: { plugin: pluginId, reason, why } });
    for (const fn of this.#offs) {
      try {
        fn({ pluginId, why, message: message ?? reason });
      } catch (err) {
        console.warn(/* en */ 'a registry listener failed', err);
      }
    }
    this.#emit();
  }

  /**
   * A plugin.error line, written unless it is its plugin's last one over again (an error at every frame or entry is one line, not one each; a crash
   * between working calls is the same line with the same count). @param {string} pluginId @param {{ name: string, message: string, count?: number }} data
   */
  #note(pluginId, data) {
    const line = JSON.stringify(data);
    if (this.#said.get(pluginId) === line) return;
    this.#said.set(pluginId, line);
    this.#safeLog({ type: 'plugin.error', actor: `plugin:${pluginId}`, data });
  }

  /** @param {{ type: string, actor: string, data: any }} ev */
  #safeLog(ev) {
    try {
      const r = /** @type {any} */ (this.log(ev));
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch {
      // logging must never break the caller
    }
  }

  #emit() {
    for (const fn of this.#listeners) {
      try {
        fn();
      } catch (e) {
        console.warn(/* en */ 'a registry listener failed', e);
      }
    }
  }
}

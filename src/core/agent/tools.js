import { normPath } from '../paths.js';
import { ME } from '../scopes.js';
import { readAppSettings, updateAppSettings } from '../settings.js';
import { anySignal } from '../signals.js';
import { cut as cutAt } from '../web-search.js';
import { withoutSecrets } from './net.js';
import { thrownWords } from '../errors.js';

/**
 * Tools (spec §5.4, §7.2). The loop's own tools come first, then each name's owner among running
 * plugins'; switches come from the app settings, so they cover any plugin's tool.
 * @typedef {{ mediaType: string, hash?: string, data?: string, path?: string, region?: number[], name?: string }} Media
 * @typedef {{ content: string, images?: Media[], document?: Media, isError?: boolean, heard?: string[], endTurn?: boolean, told?: boolean }} ToolOutput
 *   heard: segments the user said in answer, which follow the result (spec §10.3); endTurn: the turn ends after this step, unless a call before it in the reply failed (loop.js, AWAKE_MAX a turn): her window passed in silence, or nothing could listen (#say), or Koe's wait where Kokoro tells the user itself (halves.js);
 *   told: a gated call that became a note to the other half (the Koe and Kokoro design)
 * @typedef {{ id: string, scope: string, trip: string | null, signal: AbortSignal, model: import('../llm/config.js').Model | null, wake: string,
 *   fetch: (url: string, init?: RequestInit) => Promise<Response>, llm: any, author: 'shiori', providerOff?: string[], voice?: boolean, sleeping?: boolean, offline?: boolean, handover?: string, handovers?: string[],
 *   photos?: { copy(source: import('../request-photos.js').Source, crop?: import('../request-photos.js').Crop): Promise<import('../request-photos.js').Copy> } }} ToolCall
 *   photos: request copies and crops of stored photos (spec §4.8); voice: voice is on for this turn (§10.5); sleeping: sleep came in the same reply
 *   handover: the hand-over the turn took (the user's message with files), which the file tools put on what they write; handovers: every
 *   hand-over the turn took, oldest first (a second message with files while she worked);
 *   half: which half is calling ('one', 'kokoro' or 'koe'); providerOff: the provider tools switched off, for a tool that asks a model to use its own (spec §9.5); offline: Koe's quick reads, the offline pack only
 * @typedef {{ name: string, description: string, input: Record<string, any>, run: (input: any, call: ToolCall) => any, group?: string }} Tool
 */

export const TALK = Object.freeze(['speak', 'show', 'ask', 'wait', 'sleep']);
/** "Every tool can be switched off, except show, ask, wait and sleep" (spec §7.2), and the halves' notes to each other: either off would leave a half no way to reach the other. */
export const ALWAYS_ON = Object.freeze(['show', 'ask', 'wait', 'sleep', 'tell_koe', 'tell_kokoro', 'already_told']);
/** A tool name every provider accepts. */
export const TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/;
/** The most of a tool's result the model sees at once; the rest is cut, with a note. */
export const RESULT_MAX = 40_000;
/**
 * The room a long text's piece leaves in its result (read's, read_trip's), so the result's own cut never takes the line that says how to read
 * on. read's needs the most: its note when a path's case differed, "(read <path>: the path's case differed)" and a line break, 34 characters
 * and the path, at most 517 (512 inside a scope, normPath, after /trip, the longest root); then "… N more characters; read again with from: N", 63 with
 * numbers of 10 digits (no string holds 2^31 characters). read_trip's line is 68, its heading counted apart.
 */
export const READ_ON = 34 + 517 + 63;
/**
 * How long one tool call may take before the model is told it didn't finish and the turn goes on (a mirror that
 * never answered held a turn 7 minutes). Above the longest a tool of annai's own allows itself, an MCP call's 2
 * minutes, so a tool's own words come first. What waits for the user, and task's helper, has none.
 */
export const TOOL_MS = { ms: 150_000 };
// read_trip and open_trip wait for the user's answer on annai's card (the timeline design, "Reading another trip", "Moving into a trip").
const UNTIMED = [...TALK, 'task', 'read_trip', 'open_trip'];

/** What is wrong with a tool, or null. @param {any} t @returns {string | null} */
export function checkTool(t) {
  if (typeof t?.name !== 'string' || !TOOL_NAME.test(t.name)) /* en */ return `its name "${t?.name}" must be 1 to 64 letters, digits, "_" or "-"`;
  if (typeof t.description !== 'string' || !t.description.trim()) /* en */ return `the tool ${t.name} needs a description`;
  if (!t.input || typeof t.input !== 'object' || Array.isArray(t.input)) /* en */ return `the tool ${t.name} needs an input JSON Schema object`;
  if (typeof t.run !== 'function') /* en */ return `the tool ${t.name} has no run() function`;
  return null;
}

/**
 * The tools Shiori has now: the loop's, then the owners of plugins' names (a name the loop has is
 * the loop's alone); a switched-off tool is left out.
 * @param {{ registry: import('../registry.js').Registry, switches: Record<string, boolean>, loop?: (Tool & { pluginId: string })[] }} c
 * @returns {(Tool & { pluginId: string })[]}
 */
export function toolList({ registry, switches, loop = [] }) {
  /** @type {(Tool & { pluginId: string })[]} */
  const out = [];
  const taken = new Set();
  for (const t of [...loop, ...registry.entries('tool').map((e) => ({ ...e.item, pluginId: e.pluginId }))]) {
    if (taken.has(t.name) || checkTool(t)) continue;
    taken.add(t.name);
    if (switches[t.name] === false && !ALWAYS_ON.includes(t.name)) continue;
    out.push(t);
  }
  return out;
}

/** @param {Tool[]} tools @returns {import('../llm/contract.js').ToolDef[]} */
export function definitions(tools) {
  return tools.map((t) => ({ name: t.name, description: t.description, input: t.input }));
}

/** What a tool gave back, as a result: text, an object as JSON, a result as it is. @param {any} out @returns {ToolOutput} */
export function normalize(out) {
  if (typeof out === 'string') return { content: out };
  if (out && typeof out === 'object' && typeof out.content === 'string' && (out.images || out.document || out.heard || out.endTurn || out.isError !== undefined || Object.keys(out).length === 1)) {
    return /** @type {ToolOutput} */ (out);
  }
  if (out === undefined || out === null) return { content: 'done' };
  return { content: JSON.stringify(out) };
}

/** A result over the limit, cut before a pair of UTF-16 units (an emoji) it would split, and saying how many characters it left out. @param {string} s */
function cut(s) {
  if (s.length <= RESULT_MAX) return s;
  const kept = cutAt(s, RESULT_MAX);
  /* en */ return `${kept}\n… ${s.length - kept.length} more characters were cut.`;
}

/** The refusal of a call whose arguments are no object (cut short, broken, a list), else null. */
export const unreadable = (name, input) => (typeof input === 'object' && input !== null && !Array.isArray(input) ? null : { content: /* en */ `Error: the input for ${name} wasn't valid JSON.`, isError: true });

/** The JSON a text is, else undefined. @param {unknown} v */
const parsed = (v) => {
  try {
    return typeof v === 'string' ? JSON.parse(v) : undefined;
  } catch {
    return undefined;
  }
};
const isObject = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A number written as text; past 2^53 it would lose digits (an id of 18), so it stays the text it came as. */
const NUMBER = { words: 'a number', is: (/** @type {unknown} */ v) => typeof v === 'number', from: (/** @type {any} */ v) => (typeof v !== 'string' || !v.trim() || !Number.isFinite(Number(v)) ? undefined : Math.abs(Number(v)) > Number.MAX_SAFE_INTEGER ? v : Number(v)) };
/** A yes or no as a small model writes one, as text or a number. A Map: no name every object has is one. */
/* en */
const YES_NO = new Map([['true', true], ['false', false], ['yes', true], ['no', false], ['1', true], ['0', false]]);
/** A schema's plain types: their words, what is one, and what is taken for one that can be read one way only (else undefined). @type {Record<string, { words: string, is: (v: unknown) => boolean, from: (v: any) => unknown }>} */
/* en */
const TYPES = {
  string: { words: 'a string', is: (v) => typeof v === 'string', from: (v) => (typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined) },
  number: NUMBER, integer: NUMBER,
  boolean: { words: 'true or false', is: (v) => typeof v === 'boolean', from: (v) => (typeof v === 'string' || typeof v === 'number' ? YES_NO.get(String(v).trim().toLowerCase()) : undefined) },
  // "food, sights" is no one thing: she says which. Neither is true, false or an empty object.
  array: { words: 'a list', is: Array.isArray, from: (v) => (Array.isArray(parsed(v)) ? parsed(v) : typeof v === 'boolean' || (isObject(v) && !Object.keys(v).length) || (typeof v === 'string' && /[,;，、；\n]/.test(v)) ? undefined : [v]) },
  object: { words: 'an object', is: isObject, from: (v) => (isObject(parsed(v)) ? parsed(v) : undefined) },
  null: { words: 'null', is: (v) => v === null, from: () => undefined },
};

/**
 * A call's input as its tool's schema asks for it, or why the tool isn't run, in words that say all that is wrong at once: a model's malformed call is no crash of the plugin whose tool it
 * is (spec §5.5). Only what a tool's code trips over, at the top: the keys the schema requires (one with a default there is not demanded), and each key's plain type. A near miss that reads
 * one way only is taken (TYPES). For a key with a plain type, null is a key left out, unless the schema says it takes null ("nullable": it clears a field), and so is an empty text for a key
 * that isn't text, which a small model puts for a key it doesn't want. Ranges, names and what is inside are the tool's to judge.
 * @param {Pick<Tool, 'name' | 'input'>} tool @param {Record<string, any>} input @returns {{ input: Record<string, any> } | { error: string }}
 */
export function fitInput(tool, input) {
  const props = isObject(tool.input?.properties) ? tool.input.properties : {};
  /** The types a key's schema names; none: anything goes. @param {string} k @returns {string[]} */
  const typesOf = (k) => {
    const types = Object.hasOwn(props, k) ? [props[k]?.type ?? []].flat() : [];
    return types.every((t) => Object.hasOwn(TYPES, t)) ? types : [];
  };
  /* en */
  const wordsOf = (/** @type {string} */ k) => typesOf(k).map((t) => TYPES[t].words).join(' or ');
  const quoted = (/** @type {string} */ k) => JSON.stringify(k);
  const fit = { ...input };
  /** @type {string[]} */
  const wrong = [];
  for (const [k, v] of Object.entries(input)) {
    const types = typesOf(k);
    // A list where text or an object is asked is JSON for a file all the same (write).
    if (!types.length || types.some((t) => TYPES[t].is(v)) || (Array.isArray(v) && types.includes('string') && types.includes('object'))) continue;
    if (v === null || v === '') {
      if (v !== null || props[k].nullable !== true) delete fit[k];
      continue;
    }
    const near = types.map((t) => TYPES[t].from(v)).find((x) => x !== undefined);
    if (near !== undefined) fit[k] = near;
    /* en */ else wrong.push(`${quoted(k)} must be ${wordsOf(k)}, not ${Object.values(TYPES).find((t) => t.is(v))?.words}`);
  }
  const lacks = (Array.isArray(tool.input?.required) ? tool.input.required : []).filter((/** @type {string} */ k) => !Object.hasOwn(fit, k) && props[k]?.default === undefined);
  if (lacks.length) {
    const named = lacks.map((/** @type {string} */ k) => (wordsOf(k) ? `${quoted(k)} (${wordsOf(k)})` : quoted(k)));
    /* en */ wrong.unshift(`it needs ${named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0]}`);
    // One of them under another name, likely.
    const other = Object.keys(input).filter((k) => !Object.hasOwn(props, k));
    /* en */ if (other.length && Object.keys(props).length) wrong.push(`it has no ${other.map(quoted).join(', ')}, only ${Object.keys(props).map(quoted).join(', ')}`);
  }
  /* en */ return wrong.length ? { error: `Error: ${tool.name} wasn't run: ${wrong.join('; ')}.` } : { input: fit };
}

/**
 * Runs a tool. Errors become results the model sees (spec §6.7), every key annai keeps blanked in their words (§9.9: a plugin may repeat
 * its provider's error, its key in the address); a stop by the user ends a tool
 * that hangs, and so does its time limit, which also stops its requests; a huge result is cut.
 * @param {Tool} tool @param {any} input @param {ToolCall} call @param {import('../types.js').Store} store whose keys are blanked
 * @returns {Promise<{ output: ToolOutput, ms: number }>}
 */
export async function runTool(tool, input, call, store) {
  const bad = unreadable(tool.name, input);
  if (bad) return { output: bad, ms: 0 };
  const fit = fitInput(tool, input);
  if ('error' in fit) return { output: { content: fit.error, isError: true }, ms: 0 };
  const started = Date.now();
  const limit = UNTIMED.includes(tool.name) ? 0 : TOOL_MS.ms;
  const late = new AbortController();
  /* en */ const timedOut = new Error(`${tool.name} didn't finish in time, so annai stopped waiting for it. Try again later, or answer without it.`);
  /** @type {Promise<never>} */
  const stopped = new Promise((_, reject) => {
    const why = () => reject(Object.assign(new Error(/* en */ 'Stopped by the user.'), { stopped: true }));
    if (call.signal.aborted) why();
    else call.signal.addEventListener('abort', why, { once: true });
    late.signal.addEventListener('abort', () => reject(timedOut));
  });
  const timer = limit ? setTimeout(() => late.abort(), limit) : undefined;
  /** @type {ToolOutput} */
  let output;
  try {
    output = normalize(await Promise.race([Promise.resolve().then(() => tool.run(fit.input, limit ? { ...call, signal: anySignal([call.signal, late.signal]) } : call)), stopped]));
  } catch (e) {
    const err = /** @type {any} */ (e);
    // The stop's and the time limit's words are annai's; a tool's are the note when the keys can't be read.
    /* en */ output = { content: err?.stopped ? 'Stopped by the user.' : `Error: ${e === timedOut ? timedOut.message : await withoutSecrets(store, thrownWords(err ?? ''))}`, isError: true };
  } finally {
    clearTimeout(timer);
  }
  return { output: { ...output, content: cut(output.content) }, ms: Date.now() - started };
}

/** Stuck-loop detection (spec §6.6): three identical tool calls in a row with identical results, or three replies in a row that hold a call cut short or broken. */
export class Stuck {
  /** @type {string[]} */
  #last = [];
  #cuts = 0;
  /** @param {string} name @param {any} input @param {string} content @returns {boolean} */
  see(name, input, content) {
    this.#last.push(JSON.stringify([name, input, content]));
    if (this.#last.length > 3) this.#last.shift();
    return this.#last.length === 3 && this.#last.every((x) => x === this.#last[0]);
  }
  /** @param {{ name: string, input: any }[]} calls a reply's @returns {boolean} */
  cut(calls) {
    this.#cuts = calls.some((c) => unreadable(c.name, c.input)) ? this.#cuts + 1 : 0;
    return this.#cuts === 3;
  }
}

/**
 * A path Shiori gives, as a scope and a path in it (spec §4.3): /trip/… is the open conversation's, /me/… the user's own files. Nothing else is
 * in her view (the waiting space's root went with the no-trip conversation, timeline stage 7).
 * @param {string} path @param {string | null} trip @returns {{ scope: string, path: string }}
 */
export function resolvePath(path, trip) {
  const p = String(path ?? '');
  const m = /^\/(trip|me)(\/.*)?$/.exec(p);
  /* en */
  if (!m) throw new Error(`Paths start with /trip/ or /me/, not ${p || 'nothing'}.`);
  if (m[1] === 'trip' && !trip) /* en */ throw new Error('Nothing is open, so /trip/ has nothing in it. Use /me/ for your own notes.');
  // A folder keeps its trailing slash, and /trip or /me alone is the root.
  const raw = (m[2] || '/').replace(/\/{2,}/g, '/');
  const inner = raw === '/' ? '/' : `${normPath(raw.replace(/\/$/, ''))}${raw.endsWith('/') ? '/' : ''}`;
  if (inner === '/.annai' || inner.startsWith('/.annai/')) /* en */ throw new Error('/.annai is reserved for annai itself.');
  return { scope: m[1] === 'trip' ? /** @type {string} */ (trip) : ME, path: inner };
}

/** The root a path Shiori gives starts with, as she writes it: /trip or /me. @param {string} path */
export const rootOf = (path) => /^\/trip(?=\/|$)/.exec(String(path))?.[0] ?? '/me';

/** @param {import('../workspace.js').Workspace} ws @returns {Promise<Record<string, boolean>>} */
export async function toolSwitches(ws) {
  return (await readAppSettings(ws)).tools ?? {};
}

/** Only "off" is stored. @param {import('../workspace.js').Workspace} ws @param {string} name @param {boolean} on */
export function setToolSwitch(ws, name, on) {
  return updateAppSettings(ws, { tools: { [name]: on ? null : false } });
}

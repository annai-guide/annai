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
 *   heard: segments the user said in answer, which follow the result (spec §10.3); endTurn: the turn ends after this step (chatter heard, §10.4);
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
    output = normalize(await Promise.race([Promise.resolve().then(() => tool.run(input, limit ? { ...call, signal: anySignal([call.signal, late.signal]) } : call)), stopped]));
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

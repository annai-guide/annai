import { ProviderError, typeError, portable, sameOrigin, noAddress, noRedirect, saidWords, cutAtWord } from './contract.js';
import { mergePatch } from '../patch.js';
import { levelPatch } from './reasoning.js';
import { NO_USAGE, mergeUsage, costOf } from './cost.js';
import { fromBase64 } from '../bytes.js';
import { sha256Hex } from '../hash.js';
import { gzip } from '../zip.js';
import { UPLOAD_TTL_S, UPLOAD_MS, MARGIN_MS, sendMs, uploadName, deleteUpload } from './uploads.js';
import { deleteTurn, lookTurn, keyPrint, hash } from './kept.js';
import { ttlFor } from '../agent/warmth.js';
import { formatOf } from '../voice/formats.js';
import { SYS_DEVICE, ensureDeviceScope } from '../scopes.js';
import { forget as forgetHistory } from '../forget.js';
import { anySignal } from '../signals.js';
import { isFetchFailure, isBadAddress } from '../registry.js';
import { thrownWords } from '../errors.js';

/**
 * One model call (spec §9.1): the endpoint type builds the request, annai merges in the
 * endpoint's and the model's extra fields and the reasoning level, sends it, and puts the
 * streamed reply together. It never falls back; callRole does that (§9.6).
 * @typedef {import('./contract.js').EndpointType} EndpointType
 * @typedef {import('./contract.js').CallSpec} CallSpec
 * @typedef {import('./contract.js').Request} Request
 * @typedef {import('./contract.js').Part} Part
 * @typedef {import('./contract.js').Message} Message
 * @typedef {import('./contract.js').Usage} Usage
 * @typedef {import('./contract.js').StreamEvent} StreamEvent
 * @typedef {import('./contract.js').StopReason} StopReason
 * @typedef {import('./config.js').Endpoint} Endpoint
 * @typedef {import('./config.js').Model} Model
 * @typedef {ReturnType<typeof import('./trace.js').modelTrace>} ModelTrace
 * @typedef {{ parts: Part[], text: string, usage: Usage, cost: number | undefined, stop: StopReason, model: string, logprobs?: { token: string, logprob: number }[],
 *   citations?: { url: string, title?: string }[], attribution?: Attribution, native?: Native, natives?: 'changed' | 'refused' }} Reply
 *   attribution: what the provider asks shown of a grounded reply (G4), beside its parts: no model is sent it
 *   native: the reply as the provider returned it, for its caller to send back within the turn (keepNative; the keep-reasoning design §4),
 *   beside the parts and never stored; natives: the request's natives weren't sent, as something before one had changed ('changed'), or
 *   the provider refused them and the same model answered without them ('refused', callRole): the turn sends no more (§5)
 * @typedef {{ endpoint: string, content: any, covers: number, prefix: string }} Native
 * @typedef {{ source: string, text: string, links: { url: string, title?: string }[], html?: string }} Attribution
 * @typedef {(url: string, init: RequestInit) => Promise<Response>} Fetch
 */

const defaultFetch = /** @type {Fetch} */ ((url, init) => fetch(url, init));

/**
 * The request with its tail as the last text of the final user message (or a user message of its
 * own), for endpoint types that don't place it themselves.
 * @param {Request} request @returns {Request}
 */
export function withTail(request) {
  if (!request.tail) return request;
  const { tail, ...rest } = request;
  const messages = request.messages.slice();
  const last = messages.at(-1);
  if (last?.role === 'user') messages[messages.length - 1] = { role: 'user', parts: [...last.parts, { type: 'text', text: tail }] };
  else messages.push({ role: 'user', parts: [{ type: 'text', text: tail }] });
  return { ...rest, messages };
}

/**
 * Who can read a native: the endpoint and its key, as kept turns tell them (kept.js keyPrint), and the scope its endpoint type gives the
 * model that made it or that is sent it (EndpointType.nativeScope: one endpoint can serve models of other makers, as a router does).
 * @param {Endpoint} endpoint @param {string | null} key @param {string} [scope]
 */
export async function nativeKey(endpoint, key, scope = '') {
  return `${endpoint.id}|${await keyPrint(key, endpoint.baseUrl, endpoint.headers)}${scope ? `|${scope}` : ''}`;
}

/** @param {Message[]} messages */
const holdsNatives = (messages) => messages.some((m) => m.parts.some((p) => p.type === 'native' || (p.type === 'text' && p.now)));

/**
 * The messages as an endpoint may get them (the keep-reasoning design §2, §4): no other endpoint's native, and a kept now block only where the
 * reply right after it begins with one of this endpoint's. Messages stay where they are (portable drops the empty). @param {Message[]} messages @param {string} here
 * @returns {Message[]}
 */
export function forEndpoint(messages, here) {
  if (!holdsNatives(messages)) return messages;
  return messages.map((m, i) => {
    const next = messages[i + 1];
    const first = next?.role === 'assistant' ? next.parts[0] : undefined;
    const followed = first?.type === 'native' && first.endpoint === here;
    const parts = m.parts.filter((p) => (p.type === 'native' ? p.endpoint === here : !(p.type === 'text' && p.now && !followed)));
    return parts.length === m.parts.length ? m : { role: m.role, parts };
  });
}

/** The messages without any native or kept now block. @param {Message[]} messages @returns {Message[]} */
export function withoutNatives(messages) {
  if (!holdsNatives(messages)) return messages;
  return messages.map((m) => ({ role: m.role, parts: m.parts.filter((p) => p.type !== 'native' && !(p.type === 'text' && p.now)) }));
}

/** A part as the fingerprint of what came before a native counts it: what the provider is sent, photos by hash, no reasoning. @param {Part} p */
function partPrint(p) {
  switch (p.type) {
    case 'text': return `t${p.text}`;
    case 'image': return `i${p.hash ?? hash(String(p.data ?? ''))}`;
    case 'document': return `d${p.mediaType}${p.hash ?? hash(String(p.data ?? ''))}`;
    case 'audio': return `a${p.mediaType}${hash(String(p.data ?? ''))}`;
    case 'speech': return `s${p.id}\u0001${p.text ?? ''}`;
    case 'tool_call': return `c${p.id}\u0001${p.name}\u0001${JSON.stringify(p.input ?? null)}`;
    case 'tool_result': return `r${p.id}\u0001${p.isError ? 1 : 0}${p.content}`;
    case 'provider': return `p${JSON.stringify(p.block)}`;
    case 'native': return `n${hash(JSON.stringify(p.content))}`;
    default: return '';
  }
}

/**
 * Fingerprints of what a request sends before each place in it (the keep-reasoning design §5): the system text, the tools and the provider
 * tools, then the messages, part by part. at(i, j) is everything before part j of message i; end() all of it, with the tail as the last
 * text of the last message when that is the user's (where the plugin puts it). @param {Request} request @param {unknown[]} patches
 */
export function nativePrints(request, patches) {
  const head = hash(JSON.stringify([request.system ?? '', request.tools ?? [], patches]));
  /** The print after each message, and after each part of each message. @type {string[][]} */
  const within = [];
  /** @type {string[]} */
  const after = [];
  let run = head;
  for (const m of request.messages) {
    let cur = hash(`${run}\u0002${m.role}`);
    const row = [cur];
    for (const p of m.parts) {
      const x = partPrint(p);
      if (x) cur = hash(`${cur}\u0003${x}`);
      row.push(cur);
    }
    within.push(row);
    after.push(cur);
    run = cur;
  }
  return {
    /** @param {number} i @param {number} j */
    at: (i, j) => (j === 0 ? (i === 0 ? head : after[i - 1]) : within[i][j]),
    end: () => {
      const last = request.messages.at(-1);
      return request.tail && last?.role === 'user' ? hash(`${run}\u0003${partPrint({ type: 'text', text: request.tail })}`) : run;
    },
  };
}

/**
 * The natives a request carries that still match what was sent before them, checked together: false when any no longer does (an earlier
 * part changed), then none goes. @param {Request} request @param {unknown[]} patches @returns {{ count: number, ok: boolean }}
 */
function checkNatives(request, patches) {
  let count = 0;
  let ok = true;
  /** @type {ReturnType<typeof nativePrints> | null} */
  let prints = null;
  request.messages.forEach((m, i) => m.parts.forEach((p, j) => {
    if (p.type !== 'native') return;
    count++;
    prints ??= nativePrints(request, patches);
    if (prints.at(i, j) !== p.prefix) ok = false;
  }));
  return { count, ok };
}

/**
 * Where cacheAt's message is once portable has left out the messages a model can't read; undefined when it is one of them.
 * @param {Message[]} messages before portable @param {number | undefined} at @param {string} modelKey
 */
function cacheAtAfter(messages, at, modelKey) {
  if (at === undefined || at < 0 || at >= messages.length) return undefined;
  if (!portable([messages[at]], modelKey).length) return undefined;
  return messages.slice(0, at).filter((m) => portable([m], modelKey).length).length;
}

/**
 * The body with the endpoint's extra fields, then the model's, then the reasoning level's patch
 * merged in (spec §9.2–9.4; a key ending in "+" appends to an array).
 * @param {any} body @param {Endpoint} endpoint @param {Model} model @param {string} level
 */
export function applyPatches(body, endpoint, model, level, extra = []) {
  let out = mergePatch(body, endpoint.extraBody ?? {}, { append: true });
  out = mergePatch(out, model.extraBody ?? {}, { append: true });
  const r = levelPatch(model.reasoning, level);
  if (r) out = mergePatch(out, r, { append: true });
  for (const p of extra) out = mergePatch(out, p, { append: true });
  return out;
}

/**
 * The model's provider tools this request turns on (spec §9.5): never one that is paid only on a key on the free tier
 * (Google refuses a request with its search at once there). @param {Model} model @param {Request} request @param {{ free?: boolean }} [endpoint]
 */
export function enabledProviderTools(model, request, endpoint) {
  const want = request.providerTools;
  if (!want) return [];
  return (model.providerTools ?? []).filter((t) => want.kinds.includes(t.kind) && !(want.off ?? []).includes(t.id) && !(t.paidOnly && endpoint?.free));
}

const MONTH = '/llm/tool-calls.json';
/** @type {Promise<unknown>} */
let counting = Promise.resolve();

/**
 * Counts n calls of a provider tool with a monthly allowance (G4: Google Search, 5,000 free a month), one count at a time; how many are past it.
 * This device's count, in "This device" (no backup carries it, and it keeps no history). An estimate: other devices on the account use the same allowance.
 * @param {import('../workspace.js').Workspace} ws @param {string} id @param {number} n @param {number} free @param {number} [now]
 */
export function billMonth(ws, id, n, free, now = Date.now()) {
  const run = counting.then(async () => {
    const month = new Date(now).toISOString().slice(0, 7);
    const j = await ws.readJSON(SYS_DEVICE, MONTH).catch(() => null);
    const counts = j?.month === month && j.counts && typeof j.counts === 'object' ? { ...j.counts } : {};
    const before = Number(counts[id]) || 0;
    counts[id] = before + n;
    await ensureDeviceScope(ws.store, now);
    await ws.write(SYS_DEVICE, MONTH, { month, counts }, { author: 'system' });
    await forgetHistory(ws.store, SYS_DEVICE, { history: (p) => p === MONTH });
    return Math.max(0, before + n - free) - Math.max(0, before - free);
  });
  counting = run.catch(() => {});
  return run;
}

/**
 * Usage as it is billed: a provider tool with a monthly allowance counts only its calls past it, by this device's count;
 * without one (tally), every call. @param {Usage} usage @param {import('./config.js').ProviderTool[]} tools
 * @param {import('../workspace.js').Workspace} [tally]
 */
async function billed(usage, tools, tally) {
  let out = usage;
  for (const t of tools) {
    const n = t.freePerMonth !== undefined && t.usageKey ? usage.serverTools?.[t.usageKey] ?? 0 : 0;
    if (!n || !tally || !t.usageKey) continue;
    const over = await billMonth(tally, t.id, n, t.freePerMonth ?? 0).catch(() => n);
    out = { ...out, serverTools: { ...out.serverTools, [t.usageKey]: over } };
  }
  return out;
}

/**
 * A conversation's turn kept (G2, kept.js): chain false sends it whole; secret: the provider's key the call has (without one,
 * nothing is kept: it couldn't be deleted); borrow: warm housekeeping, which continues the live chain, records nothing and
 * deletes its own response, so the provider's cache sees the same prefix, and sends and stores nothing when there is no chain.
 * again: the chained call is being tried a second time, after a "not found" that looked up as passing
 * @typedef {{ kept: import('./kept.js').Kept, scope: string, chain: boolean, secret: string | null, borrow?: boolean, again?: boolean }} Keep
 */

/**
 * @param {{ type: EndpointType, endpoint: Endpoint, model: Model, key: string | null, request: Request, level?: string,
 *   fetch?: Fetch, signal?: AbortSignal, firstOutputMs?: number, onEvent?: (e: StreamEvent) => void, trace?: ModelTrace,
 *   registry?: import('../registry.js').Registry, now?: () => number, uploads?: import('./uploads.js').Uploads, keep?: Keep,
 *   tally?: import('../workspace.js').Workspace, keepNative?: boolean, shared?: boolean, ability?: import('./config.js').Ability }} c
 *   ability: the endpoint's, for its name where the address is wrong
 *   firstOutputMs: how long to wait for the first output once the provider has the request, and then between pieces of output
 *   shared: the other half may send its request on the same link at the same time (Koe and Kokoro): the send is timed on twice its bytes, as two
 *   sends sharing a link evenly carry, by the time the first is up, its bytes and as many of the other's
 *   uploads: photos go to the provider's files API once, then by id, where the endpoint type can (spec §4.8)
 *   keep: kept on the provider's side where its type can and its switch is on
 *   tally: where this device counts provider tools with a monthly allowance (billMonth)
 *   keepNative: the reply as the provider returned it is wanted (Shiori's own turns: the keep-reasoning design §4)
 * @returns {Promise<Reply>}
 */
export async function callOnce({ type, endpoint, model, key, request, level = 'off', fetch: get = defaultFetch, signal, firstOutputMs = 30_000, onEvent = () => {}, trace, registry, now = Date.now, uploads, keep, tally, keepNative = false, shared = false, ability }) {
  if (!type.run) sameOrigin(endpoint, endpoint.baseUrl, ability); // annai calls a type's code only with an address that parses (else bad-request, the user's to fix); a run type's own code is left out: it may need no address
  if (key) trace?.secret(key);
  // Credentials can also sit in an endpoint's extra headers; none may reach the trace (spec §9.9).
  for (const [name, value] of Object.entries(endpoint.headers ?? {})) {
    if (/auth|key|token|secret|cookie|session|password/i.test(name)) trace?.secret(String(value).replace(/^(Bearer|Basic)\s+/i, ''));
  }
  // Natives first, before a kept turn is matched or anything uploaded: only this endpoint's go, so other models see what they always saw.
  const holds = holdsNatives(request.messages);
  const tunables = { ...endpoint.tunables, ...model.tunables };
  const here = keepNative || holds ? await nativeKey(endpoint, key, type.nativeScope?.({ model, tunables }) ?? '') : '';
  const mine = holds ? { ...request, messages: forEndpoint(request.messages, here) } : request;
  const base = type.tail ? mine : withTail(mine);
  // The cache lifetime this model has, as its warmth counts it (spec §6.4).
  const timed = base.cacheTtl ? { ...base, cacheTtl: ttlFor(model, base.cacheTtl) } : base;
  // The messages as this model is sent them, made once: the match, the uploads and the request all count these.
  const { cacheAt: markedAt, ...unmarked } = timed;
  const cacheAt = cacheAtAfter(timed.messages, markedAt, model.providerId);
  const ready = { ...unmarked, messages: portable(timed.messages, model.providerId), ...(cacheAt !== undefined ? { cacheAt } : {}) };
  // Found before the photos are: one in what the kept turn already holds is neither sent nor uploaded.
  let keeping = keep && type.keeps && tunables.keep !== false && keep.secret && !keep.kept.isOff(endpoint.id) ? keep : null;
  const print = keeping ? await keyPrint(keeping.secret, endpoint.baseUrl, endpoint.headers) : '';
  // A record that can't be read is a whole send.
  const matched = keeping?.chain ? await keeping.kept.match(endpoint.id, ready.messages, { scope: keeping.scope, key: print, ...(keeping.borrow ? { borrow: true } : {}), ...(type.keeps?.perModel ? { model: model.providerId } : {}) }).catch(() => null) : null;
  if (keeping?.borrow && !matched) keeping = null;
  // The id OpenAI repeats in an error for a turn it no longer has is not for the trace.
  if (matched) trace?.secret(matched.id);
  /** @type {Awaited<ReturnType<typeof withUploads>>} */
  let uploaded;
  try {
    uploaded = await withUploads(ready, { type, endpoint, model, key, uploads, get, trace, signal, now, registry, from: matched?.from ?? 0, onEvent });
  } catch (e) {
    // A stop during an upload is a stop, by the caller or its deadline (only an aborted call's upload throws): never a failure of the plugin or the model, which would bench it.
    if (signal?.aborted || /** @type {any} */ (e)?.name === 'AbortError') throw new ProviderError('cancelled', /* en */ 'Stopped.', { cause: e, said: { code: 'kind' } });
    throw e;
  }
  const { request: sent, expires } = uploaded;
  /** @type {CallSpec} */
  const spec = { endpoint, model, key, tunables, request: sent };
  const patches = enabledProviderTools(model, request, endpoint).map((t) => t.patch);
  // Each native must still follow what it was made after; when one doesn't, none goes this turn (the keep-reasoning design §5).
  const own = holds ? checkNatives(spec.request, patches) : { count: 0, ok: true };
  if (!own.ok) spec.request = { ...spec.request, messages: withoutNatives(spec.request.messages) };
  const natives = own.count ? { sent: own.ok ? own.count : 0, changed: !own.ok } : null;
  /** The reply as the provider returned it. @type {unknown} */
  let native;
  /** How many of the reply's parts it stands in for, when the plugin says (default: all of them). @type {number | undefined} */
  let nativeCovers;
  if (keeping) {
    spec.keep = true;
    if (matched) spec.kept = matched;
  }
  /** @type {string | null} the turn the provider kept */
  let keptId = null;
  /** Settles once the turn's id is written down (kept.json's pending). @type {Promise<unknown>} */
  let named = Promise.resolve();
  let bytes = 0;
  /**
   * The turn kept, settled: remembered, or deleted now with this call's key (also when it can't be written down); a
   * deletion that fails is queued. @param {(c: any) => Promise<string>} how
   */
  const settle = async (how) => {
    if (!keeping || !keptId) return;
    await named; // its pending record is written first
    const c = { id: keptId, endpoint: endpoint.id, scope: keeping.scope, key: print, days: Number(type.keeps?.days) || 1 };
    try {
      if ((await how(c).catch(() => 'now')) !== 'now') return;
      if ((await deleteTurn({ type, endpoint, key, id: keptId, fetch: get, trace, now }).catch(() => null))?.done) await keeping.kept.done(keptId).catch(() => {});
      else await keeping.kept.wait(c).catch(() => {});
    } finally {
      keeping.kept.ended(keptId); // a drain may take what is still pending
    }
  };
  const started = now();
  const timer = new AbortController();
  const late = () => timer.abort(/* en */ new DOMException('No output in time.', 'TimeoutError'));
  let t = setTimeout(late, firstOutputMs);
  const wait = (/** @type {number} */ ms) => { clearTimeout(t); t = setTimeout(late, ms); };
  let sending = 0; // the time the request has, until the answer's headers
  /** @type {Went} */
  let went = {};
  /** The dock's Sending… is on: from just before the POST of a request that sends a photo's, a PDF's or a recording's bytes (BYTES) until the send ends (`sendOver`); a cut before then is the send's. */
  let up = false;
  /** The send is over, by its answer's headers or by its failing: the dock's Sending… ends (spec §16.3). Said once, at its own end, every way it ends. */
  const sendOver = () => {
    if (!up) return;
    up = false;
    onEvent({ type: 'sending', on: false });
  };
  const linked = signal ? anySignal([signal, timer.signal]) : timer.signal;
  /** @type {Part[]} */
  const parts = [];
  /** The last piece of a call not yet given (spec §10.1). @type {any} */
  let begun = null;
  /** The ids this reply's pieces came under. @type {Set<string>} */
  const ids = new Set();
  /** @type {{ token: string, logprob: number }[] | undefined} */
  let logprobs;
  /** @type {{ url: string, title?: string }[]} */
  const citations = [];
  /** @type {Attribution | undefined} */
  let attribution;
  /** @type {Usage} */
  let usage = { ...NO_USAGE };
  /** @type {StopReason} */
  let stop = 'end';
  /** @type {number | null} */
  let firstMs = null;
  let status = 0;
  let url = `${type.type}:`;
  /** The reply's failed read, once annai reads its body for the type (watched). @type {() => unknown} */
  let dropped = () => undefined;
  /** @param {StreamEvent} ev */
  const take = (ev) => {
    if (ev.type === 'kept') {
      // Not output: the provider named the turn it keeps. Only annai reads it, and writes it down now, in case the page closes first.
      if (keeping && !keptId) {
        keptId = ev.id;
        trace?.secret(ev.id); // an error may repeat it
        named = keeping.kept.pending({ id: ev.id, endpoint: endpoint.id, scope: keeping.scope, key: print, days: Number(type.keeps?.days) || 1 }).catch(() => {});
      }
      return;
    }
    if (ev.type === 'native') {
      // Not output either: the reply as it came, for annai to send back. Nothing else is given it.
      native = ev.content;
      nativeCovers = ev.covers;
      return;
    }
    // annai's own: sending, said by this call alone (its POST and its uploads, which never come through here), and wait, by callRole alone: a plugin's stream never words the dock
    if (ev.type === 'sending' || ev.type === 'wait') return;
    wait(firstOutputMs);
    if (firstMs === null && ev.type !== 'usage') firstMs = now() - started;
    if (ev.type === 'text') {
      const last = parts.at(-1);
      if (last?.type === 'text') last.text += ev.text;
      else parts.push({ type: 'text', text: ev.text });
    } else if (ev.type === 'reasoning') {
      parts.push({ type: 'reasoning', text: ev.text, ...(ev.signature ? { signature: ev.signature } : {}), ...(ev.redacted ? { redacted: ev.redacted } : {}), model: model.providerId });
    } else if (ev.type === 'tool_input') {
      begun = ev;
      ids.add(ev.id);
    } else if (ev.type === 'tool_call') {
      // Whatever call is given ends what was begun, and keeps the id its pieces had when the server gives it another (vLLM 0.12 to 0.16, gpt-oss on the Responses API).
      if (begun?.id && !ids.has(ev.id)) return take({ ...ev, id: begun.id });
      begun = null;
      // What the provider wrote on the call to have back (Gemini 3's thought signature) goes back only to this model.
      parts.push({ type: 'tool_call', id: ev.id, name: ev.name, input: ev.input, ...(ev.extra !== undefined ? { extra: ev.extra, model: model.providerId } : {}) });
    } else if (ev.type === 'provider') {
      parts.push({ type: 'provider', block: ev.block, model: model.providerId });
    } else if (ev.type === 'attribution') {
      attribution = { source: ev.source, text: ev.text, links: ev.links, ...(ev.html ? { html: ev.html } : {}) };
    } else if (ev.type === 'citation') {
      if (ev.url && !citations.some((c) => c.url === ev.url)) citations.push({ url: ev.url, ...(ev.title ? { title: ev.title } : {}) });
    } else if (ev.type === 'logprobs') {
      logprobs = ev.top;
    } else if (ev.type === 'usage') {
      usage = mergeUsage(usage, ev.usage);
    } else if (ev.type === 'stop') {
      stop = ev.reason;
    }
    onEvent(ev);
  };
  // Heard speech sent as audio: each clip's format and size (spec §10.6).
  const audio = request.messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'audio' ? [{ format: formatOf(p.mediaType) ?? p.mediaType, bytes: Math.floor((p.data.length * 3) / 4) - (p.data.match(/=*$/)?.[0].length ?? 0) }] : [])));
  const info = () => ({
    endpoint: endpoint.name, model: model.name, providerModel: model.providerId, url, status, ms: now() - started, firstMs, usage, ...(audio.length ? { audio } : {}),
    ...(spec.kept ? { kept: { from: spec.kept.from } } : {}), ...(bytes ? { bytes, ...went } : {}), ...(natives ? { natives } : {}),
  });
  try {
    if (type.run) {
      for await (const ev of untilAborted(type.run({ ...spec, signal: linked }), linked)) take(ev);
    } else {
      const built = /** @type {NonNullable<EndpointType['build']>} */ (type.build)(spec);
      url = built.url;
      sameOrigin(endpoint, built.url, ability); // the key goes only to the ability's address
      const body = JSON.stringify(applyPatches(built.body, endpoint, model, level, patches));
      bytes = utf8Length(body); // in the trace: how much a kept turn saves
      // The dock's Sending… (spec §16.3): from here, with the request built and its address checked, until the send ends. A run type makes its own
      // requests, whose send annai doesn't see.
      up = sendsBytes(spec, BYTES);
      if (up) onEvent({ type: 'sending', on: true });
      const res = await post(get, { ...built, body }, linked, (as) => {
        went = as;
        // The model's wait starts once the provider has the request (the answer's headers); before, plus the time at SLOW_UPLINK of the bytes that
        // go up, twice that when `shared` (the other half may send on the same link).
        sending = firstOutputMs + sendMs(as.packed ?? bytes, shared);
        wait(sending);
      });
      sending = 0;
      sendOver(); // the provider has the whole request: the model's wait from here
      wait(firstOutputMs);
      status = res.status;
      noRedirect(res, endpoint);
      const reply = watched(res);
      dropped = reply.dropped;
      if (!res.ok) {
        const text = await reply.res.text().catch(() => '');
        // An error response that is the model declining (Gemini's safety block) is an answer: it ends the turn, as any refusal does.
        const declined = type.refusal?.(res.status, text, spec);
        if (typeof declined !== 'string' || !declined) throw typeError(type, res.status, text, res.headers);
        take({ type: 'text', text: declined });
        take({ type: 'stop', reason: 'refusal' });
      } else {
        for await (const ev of untilAborted(/** @type {NonNullable<EndpointType['read']>} */ (type.read)(reply.res, spec), linked)) take(ev);
      }
    }
    // The reply ended inside a call: given as far as it came, it isn't run, and she is told.
    if (begun) take({ type: 'tool_call', id: begun.id, name: begun.name, input: begun.partial });
  } catch (e) {
    clearTimeout(t);
    // A run type's own unparsable address (annai checks none for it): the user's, as sameOrigin's.
    let err = type.run && isBadAddress(e) ? noAddress(endpoint, ability) : asProviderError(e, linked, type, registry, dropped());
    // With a photo's, a PDF's or a recording's bytes in what was sent (not the turns a kept one holds), likelier the send than the model; text
    // alone stays late (a server that never streams).
    if (err.said?.code === 'late' && sending && up) {
      err = sendCut(e, sending);
    }
    sendOver(); // a send that failed (cut, stopped, no connection) is over: the dock says so before the card
    // Output that started and then stopped is not "no output in time": it says so, and how long it waited.
    if (err.said?.code === 'late' && firstMs !== null) {
      const seconds = Math.max(1, Math.round(firstOutputMs / 1000));
      /* en */
      err = new ProviderError('timeout', `Its output stopped for ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`, { cause: e, said: { code: 'paused', seconds } });
    }
    // A bad request that sent natives may be the provider refusing them, whatever its words say: callRole asks the same model once more
    // without them (the keep-reasoning design §8). One that sent none, or any other kind (a size error, say), is what it is.
    if (err.kind === 'bad-request' && natives?.sent) err.kind = 'reasoning';
    if (!err.partial) err.partial = textOf(parts); // what it said before it stopped: kept, and continued after a cut-off
    // A call stopped part-way is billed for what the provider had reported using, searches included.
    const spent = endpoint.free ? usage : await billed(usage, model.providerTools ?? [], tally);
    err.usage = usage;
    err.cost = endpoint.free ? 0 : costOf(spent, model.prices, model.providerTools, started);
    // A failed call's kept turn is deleted. A chained call refused, or whose turn was forgotten, drops its chain and goes once
    // more whole (callRole); forgotten on an unchained call is not-found.
    await settle((c) => /** @type {any} */ (keeping).kept.record(c));
    // A server that ignored the turn it was told to continue keeps nothing from now on (until annai starts again).
    if (keeping && err.noChain) keeping.kept.off(endpoint.id);
    let traced = false;
    // A photo the chain points at that the provider can't find is as good as a chain it forgot.
    if (keeping && spec.kept && (err.kind === 'forgotten' || err.kind === 'bad-request' || err.kind === 'upload' || err.kind === 'image')) {
      // A turn the server lost is dropped; one it still holds (a proxy that dropped the chain) is queued for deletion like the rest.
      const lost = err.kind === 'forgotten' && !err.noChain;
      // One gone within minutes of its chain's first turn may never have been stored (an account with no storage), or the error may be
      // passing: the server is asked whether it has it. Not there: nothing is kept there until annai starts again. There: once more.
      if (lost && type.keeps?.minLife && (await keeping.kept.ageOf(spec.kept.id).catch(() => Infinity)) < type.keeps.minLife) {
        const why = /* en */ 'The server no longer had a conversation annai stored minutes ago, so it is probably not storing for this account (Zero Data Retention): annai keeps nothing there until it starts again, and sends the whole conversation.';
        // The call's own line first, then the look-up it led to; a stop ends the look-up and the retry.
        await trace?.request({ ...info(), outcome: err.kind, error: err.message });
        traced = true;
        const found = await lookTurn({ type, endpoint, key, id: spec.kept.id, fetch: get, signal: linked, trace, now, missing: why }).catch(() => 'unknown');
        if (found === 'there' && !keeping.again && !linked.aborted) {
          err.again = true;
        } else if (found === 'gone') {
          keeping.kept.off(endpoint.id);
          err.message = why;
          err.said = { code: 'zdr' };
          err.shown = saidWords(err.said, err.kind);
        }
      }
      if (!err.again) {
        await keeping.kept.forget(spec.kept.id, lost).catch(() => {});
        err.whole = true;
      }
    } else if (err.kind === 'forgotten') err.kind = 'not-found';
    if (!traced) await trace?.request({ ...info(), outcome: err.kind, error: err.message });
    throw err;
  }
  clearTimeout(t);
  typeWorked(type, registry);
  // A photo upload held there (Uploads.hold) is tried again for the next new photo once a reply that calls no tool answers a request that sent a photo's bytes
  // (Uploads.answered): a step that calls a tool goes on, and its next request may bring a new photo (a closer look: 120 s a step), and an answer to a request
  // that sends no photo's bytes (what a kept chain holds is not sent) says nothing about photos getting through (a link too slow for them: 120 s a new photo).
  // Such a reply is not always a turn's end (Uploads.answered says which others are taken for one).
  if (!parts.some((p) => p.type === 'tool_call') && sendsBytes(spec, (p) => p.type === 'image' && !p.fileId)) uploads?.answered(endpoint.id);
  // The turn kept, to continue next time; one refused is deleted, or it would be in every later turn's history.
  // Borrowed (warm housekeeping): nothing is recorded, the response is deleted, and the chain it continued is as it was.
  await settle((c) => (keeping?.borrow || /** @type {StopReason} */ (stop) === 'refusal' ? Promise.resolve('now') : /** @type {any} */ (keeping).kept.record(
    { ...c, messages: spec.request.messages, reply: { role: 'assistant', parts }, hours: Number(type.keeps?.hours) || 0, ...(type.keeps?.perModel ? { model: model.providerId } : {}), ...(expires ? { limit: expires - MARGIN_MS } : {}), ...(spec.kept ? { after: spec.kept.id } : {}) })));
  // A free-tier key costs nothing; a tool's calls within its monthly allowance neither.
  const cost = endpoint.free ? 0 : costOf(await billed(usage, model.providerTools ?? [], tally), model.prices, model.providerTools, started);
  await trace?.request({ ...info(), outcome: 'ok', ...(cost !== undefined ? { cost } : {}) });
  const keptNative = keepNative && native !== undefined ? { native: { endpoint: here, content: native, covers: nativeCovers ?? parts.length, prefix: nativePrints(spec.request, patches).end() } } : {};
  return { parts, text: textOf(parts), usage, cost, stop, model: model.id, citations, ...(logprobs ? { logprobs } : {}), ...(attribution ? { attribution } : {}), ...keptNative, ...(own.ok ? {} : { natives: /** @type {const} */ ('changed') }) };
}

/** A string's length in bytes as UTF-8, without copying it. @param {string} s */
function utf8Length(s) {
  let n = s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x80) n += c >= 0x800 && (c < 0xd800 || c > 0xdfff) ? 2 : 1;
  }
  return n;
}

/**
 * A photo's, a PDF's or a recording's bytes, not a photo sent by its upload's id: a request that sends one (sendsBytes) is likelier slow on the
 * link than its model, so the dock says Sending… while it goes up, and a cut before its answer's headers says the connection may be too slow
 * (sendCut). @param {Part} p
 */
const BYTES = (p) => (p.type === 'image' && !p.fileId) || p.type === 'document' || p.type === 'audio';

/** Whether a request sends a part as bytes, not by its id (what a kept turn already holds isn't sent). @param {CallSpec} spec @param {(p: Part) => boolean} is */
function sendsBytes(spec, is) {
  return spec.request.messages.slice(spec.kept?.from ?? 0).some((m) => m.parts.some(is));
}

/** @param {Part[]} parts */
function textOf(parts) {
  return parts.filter((p) => p.type === 'text').map((p) => /** @type {any} */ (p).text).join('');
}

/** Rejects with the signal's reason as it aborts, for a race. @param {AbortSignal} [signal] */
function aborted(signal) {
  /** @type {Promise<never>} */
  const p = new Promise((_, reject) => {
    if (signal?.aborted) reject(signal.reason);
    else signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  p.catch(() => {});
  return p;
}

/**
 * The events of an async iterable until the signal aborts, even if the iterable is stuck waiting.
 * @template T @param {AsyncIterable<T>} iterable @param {AbortSignal} signal @returns {AsyncGenerator<T>}
 */
async function* untilAborted(iterable, signal) {
  const it = iterable[Symbol.asyncIterator]();
  const stopped = aborted(signal);
  try {
    for (;;) {
      const r = await Promise.race([it.next(), stopped]);
      if (r.done) return;
      yield r.value;
    }
  } finally {
    // Don't wait: a generator stuck in an await would never answer.
    it.return?.()?.catch(() => {});
  }
}

/**
 * The addresses seen reading a gzipped request body, on real requests on 2026-12-22; no provider's page was found to promise it. Whole
 * addresses: a provider can be pointed at another, and another path at one of these was not tried. The value: whether it has answered a
 * gzipped request well since annai started. One that may read none is taken out until annai starts again, or until it answers one well
 * (post). The one place the core holds providers' addresses (spec §9.1).
 */
export const READS_GZIP = new Map([['https://generativelanguage.googleapis.com/v1beta/interactions', false], ['https://api.anthropic.com/v1/messages', false], ['https://openrouter.ai/api/v1/chat/completions', false]]);

/**
 * How a request's body went up, for its time limit and a model request's line in the Trace. packed: its size, when it went gzipped;
 * packedRefused: the status a gzipped one got before this one went as it is.
 * @typedef {{ packed?: number, packedRefused?: number }} Went
 */

/**
 * POSTs a request, its JSON body gzipped where the provider reads that (READS_GZIP); elsewhere, without a CompressionStream, and a FormData
 * body, as it is. A 400 or a 415 to a gzipped body, before that address answered one well, may be about the gzip: the request goes once more
 * as it is, and when that is answered well, or gets the same refusal, which says nothing of the gzip, so does every later one there until
 * annai starts again: no answer is lost to the gzip, and one that keeps answering 400 (an account out of credit) isn't sent everything twice.
 * @param {Fetch} get @param {{ url: string, headers: Record<string, string>, body: BodyInit }} request its address one that parses (sameOrigin)
 * @param {AbortSignal} signal @param {(as: Went) => void} going told just before each send @returns {Promise<Response>}
 */
export async function post(get, { url, headers, body }, signal, going) {
  const send = async (/** @type {Went} */ as, /** @type {Record<string, string>} */ head, /** @type {BodyInit} */ data) => {
    going(as);
    try {
      return await get(url, { method: 'POST', headers: head, body: data, signal, redirect: 'manual' });
    } catch (e) {
      throw cannotConnect(e, signal);
    }
  };
  const packed = typeof body === 'string' && READS_GZIP.has(url) ? await gzip(body).catch(() => null) : null;
  if (!packed) return send({}, headers, body);
  const res = await send({ packed: packed.byteLength }, { ...headers, 'content-encoding': 'gzip' }, packed);
  if (res.ok) READS_GZIP.set(url, true);
  if ((res.status !== 400 && res.status !== 415) || READS_GZIP.get(url)) return res;
  const plain = await send({ packedRefused: res.status }, headers, body);
  // Asked again: a send beside this one may have been answered well meanwhile.
  if (!READS_GZIP.get(url) && (plain.ok || plain.status === res.status)) READS_GZIP.delete(url);
  return plain;
}

/** A failed fetch: an abort stays an abort; anything else means annai couldn't reach the endpoint. @param {unknown} e @param {AbortSignal} signal */
function cannotConnect(e, signal) {
  const name = /** @type {any} */ (e)?.name;
  if (signal.aborted || name === 'AbortError' || name === 'TimeoutError') return e;
  return new ProviderError('unreachable', thrownWords(e), { cause: e });
}

/**
 * What a request that held a photo's, a file's or a recording's bytes becomes when its answer's headers did not come within its send's time
 * (spec §4.8): likelier the link than the model, so it says so, with the seconds it waited (said 'send'), and callRole and the voice's
 * transcription list rest its model only once another model answered in its place. @param {unknown} cause @param {number} ms the time it waited
 */
export function sendCut(cause, ms) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  /* en */
  return new ProviderError('timeout', `No answer in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}. The connection may be too slow to send photos or files.`, { cause, said: { code: 'send', seconds } });
}

/**
 * A reply as its endpoint type reads it: the same headers over a body annai reads from the real one, noting when that read fails. By position, as
 * sse.js for a stream: a failed read is the link's, whatever the type then throws or the browser calls it (Chromium's `json()`, `text()` and `arrayBuffer()`
 * on such a body give their own `TypeError: Failed to fetch`, a stop's too; annai's read gets `network error`), so the note is kept here, never on the error. A type that stops early leaves none; its cancel reaches the real
 * body. Headers only, no status and no status text: the constructor refuses a status text of some phrases, a 204 or 205 with the body stream browsers
 * give it, and a status of 600 to 999 that browsers deliver, so each would throw here; annai reads the status of the real reply itself. An error
 * reply's body goes through it too.
 * @param {Response} res @returns {{ res: Response, dropped: () => unknown }} dropped: the read's error
 */
export function watched(res) {
  /** @type {unknown} */
  let failed;
  const reader = res.body?.getReader();
  const body = reader ? new ReadableStream({
    async pull(c) {
      const r = await reader.read().catch((e) => { failed = e ?? new Error(); throw e; });
      if (r.done) c.close();
      else c.enqueue(r.value);
    },
    cancel: (why) => reader.cancel(why),
  }) : null;
  return { res: new Response(body, { headers: res.headers }), dropped: () => failed };
}

/** The plugin that registered an endpoint type, blamed and credited for its code (never a field the type carries). @param {EndpointType} type @param {import('../registry.js').Registry} [registry] */
const ownerOf = (type, registry) => registry?.owner('endpoint-type', type.type)?.pluginId;

/** An endpoint type's call worked: its plugin's run of failures is over (spec §5.5). @param {EndpointType} type @param {import('../registry.js').Registry} [registry] */
export function typeWorked(type, registry) {
  const by = ownerOf(type, registry);
  if (by) registry?.succeeded(by);
}

/**
 * Whatever went wrong in an endpoint type's call, as a ProviderError, by where it went wrong, never by its words: the call's own signal first (out
 * of time "timeout", stopped "cancelled", whatever was thrown as it stopped); then a reply whose body annai couldn't read (watched), "network",
 * whatever the type made of it or the browser calls it (Firefox: annai's read of a body cut mid-way gives a TypeError, the type's `res.json()` an AbortError); then an AbortError or TimeoutError the call's
 * signal didn't cause, by its name (the type's own timer, say), bar a `run` type's AbortError; then the type's own ProviderError. A `run` type makes its own requests, so annai
 * has no position for them: a fetch the browser couldn't make or finish, or a browser Event with no words (isFetchFailure, as for a tool), is the link's, as cannotConnect reads it; an AbortError the signal didn't cause is the link's too, as annai can't tell Firefox's reset of a body read whole from the type's own timer (a Stop is the signal's) (its
 * own address as typed that can't parse is callOnce's noAddress). Anything else is a bug in its plugin, counted (spec §5.5). @param {unknown} e @param {AbortSignal} signal @param {EndpointType} type
 * @param {import('../registry.js').Registry} [registry] @param {unknown} [dropped] the error the reply's body failed with (watched)
 */
export function asProviderError(e, signal, type, registry, dropped) {
  const own = e instanceof ProviderError;
  const name = /** @type {any} */ (e)?.name;
  const late = () => new ProviderError('timeout', /* en */ 'No output started in time.', { cause: e, said: { code: 'late' } });
  const stopped = () => new ProviderError('cancelled', /* en */ 'Stopped.', { cause: e, said: { code: 'kind' } });
  if (signal.reason?.name === 'TimeoutError') return late();
  if (signal.aborted) return stopped();
  if (dropped !== undefined) return new ProviderError('network', /* en */ 'The connection dropped.', { cause: dropped, said: { code: 'kind' } });
  if (!own && name === 'TimeoutError') return late();
  if (!own && name === 'AbortError' && !type.run) return stopped();
  if (own) return e;
  if (type.run && (isFetchFailure(e) || name === 'AbortError')) return new ProviderError('unreachable', thrownWords(e), { cause: e });
  const by = ownerOf(type, registry);
  if (by) registry?.fail(by, /* en */ `endpoint type ${type.type}`, e);
  return new ProviderError('plugin', thrownWords(e), { cause: e });
}

/** Photos' hashes by their data, kept across calls (a conversation sends each again every turn), the latest up to PHOTO_CHARS of data. */
const photoHashes = new Map();
let photoChars = 0;
const PHOTO_CHARS = 24 * 2 ** 20;

/** Forgets every photo's hash, and so its data: a trip removed, or Erase (removing means removing, in memory too). */
export function forgetPhotoHashes() {
  photoHashes.clear();
  photoChars = 0;
}

/** The hash of a photo's bytes, by its base64 data: worked out once while it is sent again and again. @param {string} data */
export async function photoHash(data) {
  const had = photoHashes.get(data);
  if (had) {
    photoHashes.delete(data);
    photoHashes.set(data, had); // the latest go last
    return /** @type {string} */ (had);
  }
  const hash = await sha256Hex(fromBase64(data));
  if (!photoHashes.has(data)) photoChars += data.length; // asked for again while it was being worked out: counted once
  photoHashes.set(data, hash);
  for (const k of photoHashes.keys()) {
    if (photoChars <= PHOTO_CHARS || k === data) break;
    photoHashes.delete(k);
    photoChars -= k.length;
  }
  return hash;
}

/**
 * Photos go by id to an endpoint that stores files (spec §4.8): each is uploaded once, named
 * annai-… (uploadName, the rule the sweep deletes by), used for 48 hours; calls that need it there while it goes up (the two halves') share that
 * upload (Uploads.under). A failed upload sends the bytes. One the link failed at once, by where it
 * failed (annai's own fetch not made, or its answer's read broken off: watched, both before UPLOAD_MS ran out), sends this request's other new
 * photos as bytes too and leaves uploads on for the next. One cut at UPLOAD_MS, or answered 408, 429 or a server error, holds uploads there:
 * that photo, and every new one while the hold lasts, goes as bytes there from then on (Uploads.hold says why, what it costs and what ends
 * it). Any other (a refusal, a redirect, an unreadable
 * reply, the plugin's failure) stops uploading there until annai restarts, or its provider's key or address changes, or a Test passes. A photo
 * uploaded before goes by its id while uploads are held. An upload answered after uploads went off there (a refused upload, a refused key, a list
 * annai can't read), or while its provider goes, changes its key or address, or everything is erased (Erase), is deleted at once and its photo
 * sent in the request.
 * @param {Request} request
 * @param {{ type: EndpointType, endpoint: Endpoint, model: Model, key: string | null, uploads?: import('./uploads.js').Uploads, get: Fetch, trace?: ModelTrace, signal?: AbortSignal, now: () => number,
 *   registry?: import('../registry.js').Registry, from?: number, onEvent?: (e: StreamEvent) => void }} c
 * from: the first of request's messages (the portable ones) that is sent, the ones before it being held by a kept turn; expires: when the earliest of the photos sent by id expires (0: none);
 * registry: where a bug in the type's upload request counts (spec §5.5); onEvent: told as each photo goes up or is waited for (sending on), and once that ends (off), done, stopped or thrown
 * @returns {Promise<{ request: Request, expires: number }>}
 */
async function withUploads(request, { type, endpoint, model, key, uploads, get, trace, signal, now, registry, from = 0, onEvent = () => {} }) {
  if (!uploads || !type.uploadRequest || !type.readUpload || endpoint.tunables?.uploads === false || uploads.isOff(endpoint.id) || !model.input.includes('image')) return { request, expires: 0 };
  /** @type {Map<string, string>} upload ids, by the hash of the bytes uploaded */
  const ids = new Map();
  /** A photo went up or was waited for (the dock said Sending…): off however that ends (done, stopped or thrown). */
  let went = false;
  /** When each photo's upload expires, by the same hash. @type {Map<string, number>} */
  const expiry = new Map();
  /** @type {Map<string, string>} each photo's hash, by its data: the bytes' own, never the hash a part claims */
  const hashes = new Map();
  const hashOf = async (/** @type {string} */ data) => hashes.get(data) ?? hashes.set(data, await photoHash(data)).get(data);
  /** An upload of this request failed on the link at once (not made, or its answer broke off before its limit): its other new photos go as bytes without a try, and uploads stay on. */
  let dropped = false;
  // A photo in the turns a kept turn already holds is left as it is (a message a type leaves out, a refused one at Gemini, isn't seen here).
  try {
    for (const m of request.messages.slice(from)) {
      for (const p of m.parts) {
        if (p.type !== 'image' || !p.hash || !p.data || uploads.isOff(endpoint.id)) continue;
        const hash = /** @type {string} */ (await hashOf(p.data));
        if (ids.has(hash)) continue;
        /** Not uploaded, it goes as bytes without a try. */
        const asBytes = () => dropped || uploads.isOff(endpoint.id) || uploads.held(endpoint.id, hash);
        const way = `${endpoint.id} ${hash}`;
        let known = await uploads.get(endpoint.id, hash, now());
        for (let other; !known && !asBytes() && (other = uploads.under.get(way));) {
          // Another call (the other half's) is uploading it there: this one waits for that, and takes how it failed as its own upload's; one stopped leaves it to this call.
          went = true;
          onEvent({ type: 'sending', on: true });
          dropped = await Promise.race([other, aborted(signal)]);
          known = await uploads.get(endpoint.id, hash, now());
        }
        if (known) {
          ids.set(hash, known);
          expiry.set(hash, (await uploads.expires?.(endpoint.id, hash)) || 0);
          continue;
        }
        if (asBytes()) continue;
        let ended = (/** @type {boolean} */ _) => {};
        uploads.under.set(way, new Promise((r) => { ended = r; })); // nothing is awaited since the last look, so no two calls send it
        let r;
        const started = now();
        let traced = false;
        /** Cut at UPLOAD_MS, or answered 408, 429 or a server error: a later try may work, so uploads are held there (Uploads.hold), not turned off. */
        let later = false;
        try {
          r = type.uploadRequest({ endpoint, key, tunables: { ...endpoint.tunables, ...model.tunables }, bytes: fromBase64(p.data), mediaType: p.mediaType, name: uploadName(hash, p.mediaType), expiresInSeconds: UPLOAD_TTL_S });
          if (typeof r?.url !== 'string') throw new TypeError(/* en */ `${type.type}'s uploadRequest gave no request (a result with a url, not a promise)`);
          sameOrigin(endpoint, r.url); // elsewhere: never sent, and the photo goes in the request
          // Its own time limit, body included: one cut by it (a hang) holds uploads there (Uploads.hold), since a try at once would wait it out again; one not
          // made or broken off before it is the link's, which a later try may meet again, for as long as that failure took. A Stop is told apart in the catch.
          const limit = AbortSignal.timeout(UPLOAD_MS);
          went = true;
          onEvent({ type: 'sending', on: true });
          const res = await get(r.url, { method: 'POST', headers: r.headers, body: r.body, signal: signal ? anySignal([signal, limit]) : limit, redirect: 'manual' }).catch((e) => {
            dropped = !limit.aborted;
            later = limit.aborted;
            throw e;
          });
          traced = true;
          await trace?.upload({ endpoint: endpoint.name, url: r.url, status: res.status, ms: now() - started, ...(res.ok ? {} : { error: cutAtWord(await res.text().catch(() => ''), 300) }) }); // cut at a word, so a key or a token is whole or not there; the Trace blanks it (trace.upload)
          noRedirect(res, endpoint);
          if (!res.ok) {
            later = res.status === 408 || res.status === 429 || res.status >= 500; // asks for a later try, as a sweep reads it; any other is a refusal
            throw new Error(`HTTP ${res.status}`);
          }
          const reply = watched(res);
          const body = await reply.res.json().catch((e) => {
            dropped = reply.dropped() !== undefined && !limit.aborted; // a body that broke off before the limit; one that isn't JSON is the provider's
            later = limit.aborted; // one that stalled until it
            throw e;
          });
          const up = type.readUpload(body);
          if (uploads.isOff(endpoint.id)) {
            // Answered after uploads went off here (a refused upload, a refused key, a list annai can't read), or while a removal, a key or
            // address change or Erase is under way: no more files are made there, and the workspace may be let go, so this one is deleted now.
            await deleteUpload({ type, endpoint, key, fetch: get, trace, now, id: up.id });
            continue;
          }
          const expiresAt = up.expiresAt ?? now() + UPLOAD_TTL_S * 1000;
          await uploads.set(endpoint.id, hash, up.id, expiresAt, now());
          ids.set(hash, up.id);
          expiry.set(hash, expiresAt);
        } catch (e) {
          if (signal?.aborted) throw e;
          // A request the type couldn't build (it threw, or gave no url) is its plugin's bug, counted once; a refusal or an unreadable reply is not.
          const by = typeof r?.url !== 'string' && !(e instanceof ProviderError) ? ownerOf(type, registry) : undefined;
          if (by) {
            registry?.fail(by, /* en */ `endpoint type ${type.type}`, e);
            Promise.resolve(r).catch(() => {}); // an async builder's rejection: not the page's to report
          }
          if (!traced) await trace?.upload({ endpoint: endpoint.name, url: typeof r?.url === 'string' ? r.url : `${type.type}:`, status: 0, ms: now() - started, error: thrownWords(e) });
          if (later) uploads.hold(endpoint.id, hash);
          else if (!dropped) uploads.off(endpoint.id); // a refusal, a redirect, the plugin's failure or an unreadable reply
        } finally {
          uploads.under.delete(way);
          ended(dropped && !signal?.aborted); // a Stop fails the fetch too, and says nothing of the link
        }
      }
    }
  } finally {
    // The request after them says on again if it sends bytes. Said at the uploads' own end, every way it ends: done, or a stop or a throw part-way.
    if (went) onEvent({ type: 'sending', on: false });
  }
  if (!ids.size) return { request, expires: 0 };
  // The earliest expiry of the photos sent by id: a chain that points at them must end before it.
  const times = [...expiry.values()].filter(Boolean);
  const id = (/** @type {any} */ p) => (p.type === 'image' && p.hash && p.data ? ids.get(/** @type {string} */ (hashes.get(p.data))) : undefined);
  return {
    request: { ...request, messages: request.messages.map((m) => ({ role: m.role, parts: m.parts.map((p) => (id(p) ? { ...p, fileId: id(p) } : p)) })) },
    expires: times.length ? Math.min(...times) : 0,
  };
}

import { sha256Hex } from '../hash.js';
import { utf8 } from '../bytes.js';
import { keepBlob } from '../workspace.js';
import { blankAll, traceUrl, CREDENTIAL } from '../agent/net.js';

/**
 * Model calls in the trace (spec §4.5, §9.6, §15): a net.request for every attempt, and a
 * model.turn for every role call. Request bodies aren't kept: a model request is logged as a
 * reference, not a copy. The reply's text and its reasoning are kept, as blobs the model.turn names
 * in refs, written in the same transaction (§4.9). Keys never reach the trace; any a provider echoes back in an
 * error are blanked out. Writing to the trace never breaks a call, not even on a full device.
 * @typedef {import('../types.js').Store} Store
 * @typedef {{ kind?: string, endpoint: string, model: string, providerModel: string, url: string, status: number, ms: number, firstMs: number | null,
 *   outcome: string, error?: string, usage: any, cost?: number, wake?: string, seconds?: number, chars?: number, bytes?: number } & import('./call.js').Went} RequestInfo
 *   kind: "model" unless given ("speech-in", "speech-out"); seconds or chars: how much speech was sent; bytes: a model request's size as JSON, a
 *   clip's own; packed, packedRefused: a model request's alone (call.js Went)
 * @typedef {{ model: string, name: string, outcome: string, ms: number, cost?: number, error?: string, said?: import('./contract.js').Said, restsUntil?: number }} Attempt
 * @typedef {{ role: string, level: string, answeredBy: string | null, first?: string | null, attempts: Attempt[], usage: any, cost: number | undefined, stop?: string,
 *   tag?: string, wake?: string, prefix?: string, context?: { from: number, to: number }, citations?: { url: string, title?: string }[] }} TurnInfo
 *   first: the role's first model, by name (null: none), whichever was tried first; tag: whose call it was ("conversation" for Shiori's own turns); wake: the wake it served; prefix: the cached prefix's
 *   fingerprint; context: the events in context (spec §4.5)
 */

/**
 * A URL fit for the trace: no username or password (to the last at sign, as the engines read it), and no query values. One that doesn't parse
 * is traced as net.js traces any address (traceUrl): one that may hold a name and password keeps only its scheme. @param {string} url
 */
function safeUrl(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}${u.search ? '?…' : ''}`;
  } catch {
    return traceUrl(String(url));
  }
}

/**
 * Every form a credential in a URL may take: its password and each query value, as written and
 * decoded both ways ("+" kept, and "+" as a space), so an echo in any of those forms is blanked.
 * Values of credential-named parameters count from 4 characters, other values from 8, so that
 * "page=2" doesn't blank every 2.
 * @param {string} url @returns {[string, number][]} [value, the length from which it counts]
 */
function urlSecrets(url) {
  /** @type {[string, number][]} */
  const out = [];
  const add = (/** @type {string} */ v, /** @type {number} */ min) => {
    if (!v) return;
    out.push([v, min]);
    for (const decode of [(/** @type {string} */ x) => decodeURIComponent(x), (/** @type {string} */ x) => decodeURIComponent(x.replace(/\+/g, ' '))]) {
      try {
        out.push([decode(v), min]);
      } catch {
        // not valid percent-encoding: the raw form is enough
      }
    }
  };
  const raw = String(url);
  const info = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)@/i.exec(raw)?.[1]; // to the last at sign, as the engines read it
  if (info) add(info.includes(':') ? info.slice(info.indexOf(':') + 1) : info, 4);
  for (const pair of raw.split('#')[0].split('?').slice(1).join('?').split('&')) {
    const i = pair.indexOf('=');
    if (i >= 0) add(pair.slice(i + 1), CREDENTIAL.test(pair.slice(0, i)) ? 4 : 8);
  }
  return out;
}

/** @param {Store} store @param {string} scope */
export function modelTrace(store, scope) {
  /** @type {Set<string>} */
  const secrets = new Set();
  /** The keys these calls use, longest first, so that a secret that contains another is blanked whole. */
  const keys = () => [...secrets].sort((a, b) => b.length - a.length);
  // The one blanking annai has (net.js): the keys these calls use, and every credential-shaped text, an address's name and password among them.
  // For what an error or an address quotes: it quotes what it was handed, not only what this call sent.
  const scrub = (/** @type {unknown} */ s) => blankAll(String(s ?? ''), keys());
  // The reply, its reasoning and its parts: the call's own keys only, as before. The conversation is rebuilt from them (parts are JSON, read back
  // with JSON.parse), so a shape that rewrote an ordinary text of Shiori's, or ate a JSON escape, would change or break what she said and heard.
  const unkeyed = (/** @type {unknown} */ s) => {
    let out = String(s ?? '');
    for (const k of keys()) /* en */ out = out.split(k).join('«key»');
    return out;
  };
  /**
   * Appends an event, keeping each non-empty text as a blob it names in refs; data.stored says
   * which is which.
   * @param {{ ts: number, type: string, actor: string, data: any }} ev @param {[string, string][]} texts [name, text] pairs
   */
  const append = async (ev, texts) => {
    try {
      const kept = [];
      for (const [name, text] of texts) {
        if (!text) continue;
        const bytes = utf8(text);
        kept.push({ name, bytes, hash: await sha256Hex(bytes) });
      }
      if (!kept.length) {
        await store.tx(['events'], 'readwrite', (t) => t.appendEvent(scope, ev));
        return;
      }
      await store.tx(['blobs', 'events'], 'readwrite', async (t) => {
        for (const k of kept) {
          /* en */ await keepBlob(t, k.hash, 'text/plain; charset=utf-8', k.bytes);
        }
        await t.appendEvent(scope, { ...ev, data: { ...ev.data, stored: kept.map((k) => k.name) }, refs: kept.map((k) => k.hash) });
      });
    } catch {
      // the trace must never break a call
    }
  };
  /**
   * A key the calls use, so that an echo of it can be blanked out. Values shorter than min are
   * ignored: blanking every "ab" would wreck the trace, and no real credential is that short.
   * @param {string} key @param {number} [min]
   */
  const secret = (key, min = 4) => {
    if (typeof key === 'string' && key.length >= min) secrets.add(key);
  };
  return {
    secret,
    /** @param {RequestInfo} i */
    request(i) {
      // A credential can sit in the address too: its password and query values are treated as ones,
      // and the address is traced without them.
      for (const [v, min] of urlSecrets(i.url)) secret(v, min);
      const data = { kind: 'model', ...i, ...(i.error ? { error: scrub(i.error) } : {}), url: scrub(safeUrl(i.url)) };
      return append({ ts: Date.now(), type: 'net.request', actor: 'system', data }, []);
    },
    /**
     * A live session's life: open, ready, goaway, closed, with its data and cost. Never its address,
     * subprotocols or key: why, the server's words, is blanked like an error. @param {Record<string, any>} i
     */
    live(i) {
      const data = Object.fromEntries(Object.entries(i).filter(([, v]) => v !== undefined && v !== null && v !== ''));
      return append({ ts: Date.now(), type: 'live.session', actor: 'system', data: { ...data, ...(data.why ? { why: scrub(data.why) } : {}) } }, []);
    },
    /** A photo uploaded to a provider's files API (spec §4.8). @param {{ endpoint: string, url: string, status: number, ms: number, error?: string }} i */
    upload(i) {
      for (const [v, min] of urlSecrets(i.url)) secret(v, min);
      return append({ ts: Date.now(), type: 'net.request', actor: 'system', data: { kind: 'upload', ...i, url: scrub(safeUrl(i.url)), ...(i.error ? { error: scrub(i.error) } : {}) } }, []);
    },
    /**
     * @param {TurnInfo} i @param {string} text the reply's text
     * @param {string} [reasoning] the reply's reasoning: never shown in the conversation, visible here (spec §9.3)
     * @param {import('./contract.js').Part[]} [parts] the reply's parts, kept when the conversation is rebuilt from the log
     */
    turn(i, text, reasoning = '', parts) {
      // Its citations are addresses and titles of pages, whoever wrote them: blanked as an error is.
      const citations = i.citations?.map((c) => ({ ...c, url: scrub(c.url), ...(c.title ? { title: scrub(c.title) } : {}) }));
      const data = { ...i, ...(citations ? { citations } : {}), attempts: i.attempts.map((a) => (a.error ? { ...a, error: scrub(a.error) } : a)) };
      /** @type {[string, string][]} */
      const texts = [['reply', unkeyed(text)], ['reasoning', unkeyed(reasoning)]];
      if (parts) texts.push(['parts', JSON.stringify(parts, (_, v) => (typeof v === 'string' ? unkeyed(v) : v))]); // inside its strings: what is kept is always JSON
      return append({ ts: Date.now(), type: 'model.turn', actor: 'system', data }, texts);
    },
  };
}

import { ProviderError, KINDS, explain, sameOrigin, notServed } from '../llm/contract.js';
import { NO_USAGE, costOf, addCost } from '../llm/cost.js';
import { addressProblem } from '../llm/provider-desc.js';
import { SLOW_UPLINK } from '../llm/uploads.js';
import { isPluginBug } from '../registry.js';
import { utf8 } from '../bytes.js';
import { t, plural } from '../l10n.js';
import { sentences, asSentence } from '../intl.js';
import { thrownWords } from '../errors.js';

/**
 * Live sessions (the Koe and Kokoro design, "Realtime sessions"; spec §15). annai opens the WebSocket itself, only at
 * its ability's origin, and a protocol plugin drives it; a socket can't follow a redirect, so the key reaches no one
 * else. Its life is traced as live.session entries, each turn's usage as a priced net.request of kind realtime;
 * neither holds its address, subprotocols or key.
 * @typedef {import('../llm/contract.js').EndpointType} EndpointType @typedef {import('../llm/contract.js').LiveDriver} LiveDriver
 * @typedef {import('../llm/contract.js').LiveEvent} LiveEvent @typedef {import('../llm/contract.js').ErrorKind} ErrorKind
 * @typedef {import('../llm/contract.js').LiveSetup} LiveSetup
 * @typedef {Omit<LiveDriver, 'close'> & { closed: Promise<{ code: number, reason: string, kind: ErrorKind | null }>, on(fn: (e: LiveEvent) => void): () => void,
 *   close(why?: string): void, hush(): void, bytes: { in: number, out: number }, tunables: Record<string, any>,
 *   audioIn: LiveSetup['audioIn'], audioOut: LiveSetup['audioOut'], heardLive: boolean, made: boolean, readonly behind: boolean }} LiveSession
 *   closed: kind null when annai closed it once ready ('cancelled' before), but 'type-missing' when annai closed it because its protocol went out of use (its
 *   plugin stopped, or another plugin took its type name); tunables: what it opened with; audioIn, audioOut: 16-bit PCM at their rates;
 *   behind: an edge of theirs has no answer yet, or what has gone out may still be on its way up, so no answer to it can be expected; hush: a tap stopped her, so nothing of hers is owed until the next input;
 *   heardLive: its tunable heardLive, its transcript of the user streaming in while they speak; made: its type says when each of her turns is all made
 */

/** How long a session may take to be ready. */
export const READY_MS = 15_000;
/** How many times a protocol may open again before the session is ready, a field refused each time (Gemini's language hints, then its proactive audio). */
export const MAX_REOPENS = 2;
/**
 * How long a session may give nothing at all back, in seconds, while an edge of theirs (their start, their end) is unanswered. Real Gemini 3.8 Live, 2026-12-23: a start is answered in 0.03 to 1.01 s, on a link of 70 kbit/s and
 * 400 ms too, as no sound goes up before it; an end in 0.2 s (the median) to 3.2 s, of 1,666 turns on a wired link, where the time a turn's sound is given (POOR_UPLINK) comes on top.
 */
const BACK_S = 3;
/**
 * The same while more of hers is owed: after annai's answer to a call she speaks after (5.0 s at the longest, once in 2,242 look-ups that went on; else 4.5), and in the middle of what she says. Longest silences inside a reply, 2026-12-23,
 * over every record: over 5 s in 9 of 7,544 replies (on links of 70 to 300 kbit/s 1 of 338, an 8.3 s pause after "Let me check..."); the longest 28 s, a turn of empty lines. A pause past it ends the session, and what she
 * was answering is asked again.
 */
const MORE_S = 5;
/**
 * In seconds: a start this soon after their last end, that end alone still unanswered (the start before it was heard, so the link lived), is the same question going on after a pause, and nothing is waited for until this turn ends too. On a slow link nothing comes for such a start until both are up (real
 * Gemini takes them as one, with one answer to an end for the two and none to the second start: 8 of 8 at 150 kbit/s, 3 of 8 at 70, 2026-12-23), so a wait set at the first end ran out. annai ends a turn after 0.7 s of quiet (pauseMs), so this holds a pause of up to 2.2 s; the pauses its checks speak inside a sentence are 1 to 2 s
 * (docs/testing). Later than this it is asking again, which puts nothing off.
 */
const SOON_S = 1.5;
/**
 * bit/s: the pace every link is given time for, however fast the session opened, as a link can turn slow in the middle of one: what many travel plans are held to once the day's fast data is used up. Speech is about 366 kbit/s
 * on the wire. A link the session opened slower on is given time at that pace, down to SLOWEST.
 */
const POOR_UPLINK = 128_000;
/**
 * Bits a link carries for each byte annai sends, times 1,000: the 8 of the byte, and 5% for the IP, TCP and TLS headers beside it (about 69 bytes to each 1,400). Without the 5%, questions of 9 and 12 s on a 70 kbit/s link were
 * dropped a second or less before they were up (real Gemini 3.8 Live, 2026-12-23).
 */
const WIRE = 8400;
/**
 * bit/s: the slowest pace a session is taken to have opened at, half of what a model call has time for. After a drop on a slow link, what the closed session had queued still shares it: on a 70 kbit/s link the next setup went at 31 kbit/s at the slowest and 38
 * in the middle (19 sessions, real Gemini 3.8 Live, 2026-12-23).
 */
const SLOWEST = SLOW_UPLINK / 2;

/** A session's format, unless its setup says: the one its tunable names, else its protocol's first. @param {any[] | undefined} list @param {unknown} name */
const pick = (list, name) => list?.find((f) => f.format === name) ?? list?.[0];

/**
 * Refuses a session address not at the ability's origin, before anything opens: the one rule HTTP requests follow
 * (sameOrigin), wss: as https and ws: as http, which the security policy allows only for localhost and 127.0.0.1.
 * @param {import('../llm/config.js').Endpoint} endpoint @param {string} url @param {import('../llm/config.js').Ability} [ability] the endpoint's, for its name in the words
 */
export function liveOrigin(endpoint, url, ability) {
  const web = /^wss?:\/\//i.test(url) ? url.replace(/^ws/i, 'http') : '';
  sameOrigin(endpoint, web, ability);
  const wrong = addressProblem(new URL(web).origin);
  if (wrong) throw new ProviderError('bad-request', wrong);
}

/**
 * What a close means (spec §9.9): the protocol's reading, else annai's, the words first (Gemini's 1007 is a bad field
 * and a bad key both): a place not served region, before the protocol's reading, which goes by the code; a refused key auth; quota rate; 1008 or "not found" not-found; 1011 server; else network. A reading that throws is none,
 * told to onBug (the protocol's crash, counted against its plugin).
 * @param {EndpointType} type @param {number} code @param {string} reason @param {(e: unknown) => void} [onBug] @returns {ErrorKind}
 */
export function closeKind(type, code, reason, onBug = () => {}) {
  /** @type {any} */
  let k = null;
  try {
    k = type.classifyClose?.(code, reason);
  } catch (e) {
    onBug(e); // a broken reading is none
  }
  if (notServed(reason)) return 'region';
  if (KINDS.has(k)) return k;
  if (/api key|unauthenticated|permission denied/i.test(reason)) return 'auth';
  if (/quota|resource_exhausted|rate limit/i.test(reason)) return 'rate';
  if (code === 1008 || /not found/i.test(reason)) return 'not-found';
  return code === 1011 ? 'server' : 'network';
}

/**
 * Rests a live session's model for the provider's refusal before the session is ready (U161, the user's pick of 2026-11-30): a refused key, a limit,
 * a country it doesn't serve or a server failure, or a close read as not found, as a model that is gone gives. A link rests nothing. A session that was up is its holder's to rest, when it gives up on it, not
 * while it is about to connect again (LiveKoe, #closed): a rest meanwhile would take Koe off the model it connects again to. @param {Pick<LiveSession, 'ready' | 'closed'>} session @param {() => void} rest
 */
export function restOnRefusal(session, rest) {
  let up = false; // set as ready resolves, before a later close settles `closed`
  session.ready.then(() => { up = true; }, () => {});
  session.closed.then(({ kind }) => {
    if (!up && (kind === 'auth' || kind === 'rate' || kind === 'server' || kind === 'not-found' || kind === 'region')) rest();
  });
}

/**
 * Opens a live session; an address not at the ability's origin throws at once. A protocol may open once more, before
 * the session is ready, with the tunables its reopen() gives, twice at most.
 * @param {{ type: EndpointType, endpoint: import('../llm/config.js').Endpoint, ability?: import('../llm/config.js').Ability, model: import('../llm/config.js').Model, key: string | null,
 *   tunables: Record<string, any>, setup: Omit<LiveSetup, 'audioIn' | 'audioOut'> & Partial<LiveSetup>, trace: ReturnType<typeof import('../llm/trace.js').modelTrace> | null,
 *   socket?: (url: string, protocols: string[]) => any, registry?: Pick<import('../registry.js').Registry, 'threw' | 'settled' | 'onChange' | 'list'>, wake?: string, now?: () => number, readyMs?: number, secondMs?: number,
 *   output?: { sampleRate: number, baseLatency?: number, outputLatency?: number } }} c  output: the phone's sound (its rate, and its processing and output
 *   latency in s), traced as it is ready; secondMs: a second of its own waits, for the tests
 * @returns {LiveSession}
 */
export function openLive(c) {
  const { type, endpoint, ability, model, key, trace, registry, wake, now = Date.now, readyMs = READY_MS, secondMs = 1000 } = c;
  const setup = { ...c.setup, audioIn: c.setup.audioIn ?? pick(type.audio?.in, c.tunables.input), audioOut: c.setup.audioOut ?? pick(type.audio?.out, c.tunables.output) };
  const socket = c.socket ?? ((url, protocols) => new WebSocket(url, protocols));
  // The key as given, and as an address escapes it (a protocol may put it in the query): an echo of either is blanked.
  const forms = key ? [...new Set([key, encodeURIComponent(key), new URLSearchParams({ k: key }).toString().slice(2)])].sort((a, b) => b.length - a.length) : [];
  for (const f of forms) trace?.secret(f);
  const blank = (/** @type {string} */ s) => forms.reduce((x, f) => x.split(f).join(/* en */ '«key»'), s);
  /**
   * What the protocol's code threw (spec §5.5): kept in the Trace, and counted against its plugin when it is a crash (Registry threw, whose log blanks
   * every key annai keeps, 8 characters or more). A ProviderError is its answer, read by the session (but not from a message: that one is kept nowhere
   * and ends nothing): its kind and words are the session's own, not a throw to log.
   * @param {string} what @param {unknown} e
   */
  const bug = (what, e) => { if (!(e instanceof ProviderError)) registry?.threw(type.pluginId, /* en */ `live ${what}`, e); };
  /**
   * A call of the protocol's returned: it worked, which ends its plugin's run of failures (Registry settled: a promise once it resolves; what it
   * rejects with is kept in the Trace, and counted when it is a crash). @param {string} what @param {unknown} r
   */
  const worked = (what, r) => registry?.settled(type.pluginId, /* en */ `live ${what}`, r);
  /** @param {Record<string, any>} tunables @returns {{ url: string, protocols?: string[] }} */
  const build = (tunables) => {
    sameOrigin(endpoint, endpoint.baseUrl, ability); // the typed address first, as callOnce: a protocol's code is called only with one that parses
    /** @type {any} */
    let r;
    try {
      r = /** @type {NonNullable<EndpointType['open']>} */ (type.open)({ endpoint, model, key, tunables });
    } catch (e) {
      bug('open', e);
      // A live session's own words are the log's: its screens say its kind (whyWords, testLive).
      throw e instanceof ProviderError ? e : new ProviderError('plugin', /* en */ `${type.name} couldn't start a live session.`);
    }
    liveOrigin(endpoint, String(r?.url), ability);
    return r;
  };
  const first = build(c.tunables);
  const host = new URL(first.url).host;
  const started = now();
  let last = started;
  const bytes = { in: 0, out: 0 };
  const size = (/** @type {string | Uint8Array} */ d) => (typeof d === 'string' ? utf8(d).length : d.byteLength);
  let turns = 0;
  /** @type {number | undefined} */
  let cost;
  let asked = ''; // why annai closed it
  let done = false;
  /** The wait for anything at all to come back (expect). @type {any} */
  let back = null;
  let pace = 0; // ms a byte is given to go up: as this session's setup went (its socket open, so no handshake is counted), between POOR_UPLINK and SLOWEST
  let upBy = 0; // when all that has gone out is up, at that pace
  // What the session still owes: an answer to each edge of theirs, and more of hers.
  let turn = ''; // theirs: 'start' as it goes on, 'end' once over
  let edges = 0; // edges gone out and not answered: an end, and a start where the provider answers one (its type's echoes)
  let ended = 0; // when their last turn ended
  let goingOn = false; // they went on soon after it, unanswered: nothing is waited for until this turn ends too
  let mark = 0; // upBy as their turn ended
  let after = 0; // ms given to what has gone out since
  let begun = false; // a turn of hers goes on: what comes of it answers nothing that went out meanwhile
  let more = ''; // hers still to come: 'first', after annai's answer to a call she speaks after; 'rest', once her sound has begun
  let hushed = false; // a tap stopped her: nothing of hers is owed until the next input
  /** @type {LiveDriver | null} */
  let driver = null;
  /** @type {any} */
  let ws = null;
  /** @type {Set<(e: LiveEvent) => void>} */
  const listeners = new Set();
  /** @param {string} state @param {Record<string, any>} [more] */
  const log = (state, more) => trace?.live({ state, endpoint: endpoint.name, model: model.name, providerModel: model.providerId, ...more, wake });
  /** @type {(v: { code: number, reason: string, kind: ErrorKind | null }) => void} */
  let settle = () => {};
  const closed = new Promise((r) => { settle = r; });
  /** @param {number} code @param {string} reason @param {ErrorKind | null} kind */
  const finish = (code, reason, kind) => {
    if (done) return;
    done = true;
    clearTimeout(back);
    log('closed', { ms: now() - started, code, kind, why: asked || reason, bytesIn: bytes.in, bytesOut: bytes.out, turns, cost });
    settle({ code, reason: blank(reason), kind });
  };
  /** Usage priced and traced, then every listener told. @param {LiveEvent} e */
  const emit = (e) => {
    if (done) return; // a late timer's
    // The provider's answer to an edge of theirs, for annai alone. Its answer to their end once their turn is over answers every edge: two turns close behind each other can get one answer for both. Where each gets its own (at about 70 kbit/s), the second start's comes right behind it and says so: that
    // turn is still on its way up, and its end is owed (real Gemini 3.8 Live, 2026-12-23: a start's within 40 ms, 13 of 13 where a second end's came, about 27 s later; none, 31 of 31 where none did). Her sound, words or a call answer an end too, once the start before it is
    // answered: what she was still saying as they spoke over her comes before that (real Gemini 3.8 Live, 2026-12-23: 8 of 8), and answers nothing of theirs.
    if (e?.type === 'echo') {
      if (type.echoes !== true) return;
      if (e.edge === 'start' && turn === 'end' && !edges) {
        edges = 1;
        upBy = Math.max(upBy, mark);
      } else answered(e.edge === 'end' && turn === 'end' ? edges : 1);
      return;
    }
    const hers = e?.type === 'audio' || e?.type === 'said' || e?.type === 'tool';
    if (hers && type.echoes === true && turn === 'end' && edges === 1) answered(1);
    // She begins on something new with none of their speech owed or going on: what went out before it (a typed line's photo) is up.
    else if (hers && !begun && !edges && turn !== 'start') upBy = Math.min(upBy, now());
    if (hers || e?.type === 'turn') begun = hers;
    if (e?.type === 'usage') {
      const usage = { ...NO_USAGE, ...e.usage };
      const turnCost = endpoint.free ? 0 : costOf(usage, model.prices, [], now());
      cost = addCost(cost, turnCost);
      trace?.request({ kind: 'realtime', endpoint: endpoint.name, model: model.name, providerModel: model.providerId, url: first.url, status: 101, ms: now() - last, firstMs: null, outcome: 'ok', usage, cost: turnCost, wake });
      last = now();
    } else if (e?.type === 'goaway') log('goaway', { ms: e.ms });
    else if (e?.type === 'turn') turns++;
    for (const fn of listeners) {
      try {
        fn(e);
      } catch (err) {
        console.warn(/* en */ 'a live session listener failed', err);
      }
    }
    // Her sound owes the rest of it where the type says when it is all made (made): a provider that doesn't may be quiet until it has played. Her words or a call end the wait for what she says after a call; all made, her
    // turn's end or a call end the wait for the rest. The calling turn's own end, which comes after annai's answer, ends neither.
    if (e?.type === 'audio') {
      if (type.made === true && !hushed) {
        more = 'rest';
        expect();
      } else spare();
    } else if (e?.type === 'tool' || (more === 'first' ? e?.type === 'said' : e?.type === 'made' || e?.type === 'turn')) spare();
  };
  /**
   * While something is owed, something must come back, whatever it is, within BACK_S or MORE_S past what is still going up (a turn's sound, for seconds past its end on a slow link). A link that dies (a tunnel, a lift,
   * Wi-Fi left behind) tells the page nothing: its socket stays open, and no close comes. So the session ends here as at a drop, and its holder connects again. Each message that comes starts the wait again, for what is
   * still owed; what goes out starts it only where none runs, so asking again never puts it off. While they go on with a question after a pause (SOON_S), none runs: it starts at that turn's end.
   */
  const expect = () => {
    if (!goingOn && (edges || more)) {
      back ??= setTimeout(() => {
        if (asked) return;
        letGo();
        ws.close(1000);
        finish(1006, /* en */ 'nothing came back', 'network');
      }, (edges ? BACK_S : MORE_S) * secondMs + Math.max(0, upBy - now()));
    }
  };
  const unexpect = () => {
    clearTimeout(back);
    back = null;
  };
  /** `n` edges of theirs are answered. Once none is owed, all that went out to the end of their last turn is up; what went after it (a photo, a line, their next words) is still given its time. @param {number} n */
  const answered = (n) => {
    if (!edges) return;
    edges = Math.max(0, edges - n);
    if (edges) return;
    upBy = Math.min(upBy, now() + after);
    if (!more) unexpect();
  };
  /** Nothing of hers is owed now: a wait for it alone ends. */
  const spare = () => {
    more = '';
    if (!edges) unexpect();
  };
  log('open');
  /** @type {(e: ProviderError) => void} */
  let refuse = () => {};
  const ready = new Promise((resolve, reject) => {
    refuse = reject;
    /** One connection. @param {{ url: string, protocols?: string[] }} r @param {Record<string, any>} tunables @param {number} tries the reopens so far */
    const attempt = (r, tunables, tries) => {
      const st = { opened: false, up: false, late: false, broken: false };
      /** Set as the protocol attaches. @type {((d: string | Uint8Array) => void) | null} */
      let handler = null;
      /** @param {ProviderError} err @param {number} code @param {string} reason */
      const down = (err, code, reason) => {
        reject(err);
        finish(code, reason, err.kind);
      };
      try {
        ws = socket(r.url, r.protocols ?? []);
      } catch (e) {
        // The browser refused at once (its security policy); its words may hold the address, so only their name is kept.
        return down(new ProviderError('unreachable', /* en */ `annai couldn't open a live session with ${host} (${/** @type {any} */ (e)?.name ?? 'error'}).`), 1006, '');
      }
      const s = ws;
      let openedAt = started;
      let before = 0; // the bytes of the attempts before this one
      s.binaryType = 'arraybuffer';
      const timer = setTimeout(() => { st.late = true; s.close(1000); }, readyMs);
      const broke = (/** @type {string} */ what, /** @type {unknown} */ e) => {
        bug(what, e);
        st.broken = true;
        // A refusal the protocol read: the session ends with its kind and words.
        // Its words go with it: what it was (said), or the words it carries (shown), keys blanked.
        if (e instanceof ProviderError) down(Object.assign(new ProviderError(e.kind, blank(e.message), { said: e.said, provider: e.provider }), e.shown === undefined ? {} : { shown: blank(e.shown) }), 1000, e.message);
        s.close(1000);
      };
      s.addEventListener('open', () => {
        st.opened = true;
        openedAt = now();
        before = bytes.out;
        if (asked) return s.close(1000);
        const io = {
          send: (/** @type {string | Uint8Array} */ d) => {
            bytes.out += size(d);
            upBy = Math.max(upBy, now()) + size(d) * pace;
            after += size(d) * pace;
            s.send(d);
          },
          on: (/** @type {(d: string | Uint8Array) => void} */ fn) => { handler = fn; },
        };
        try {
          driver = /** @type {NonNullable<EndpointType['attach']>} */ (type.attach)(io, { endpoint, model, tunables, setup, emit });
        } catch (e) {
          return broke('attach', e);
        }
        Promise.resolve(driver?.ready).then(() => {
          if (done || st.up || asked) return;
          st.up = true;
          worked('ready', undefined);
          clearTimeout(timer);
          pace = Math.min(WIRE / SLOWEST, Math.max(WIRE / POOR_UPLINK, (now() - openedAt) / (bytes.out - before || 1))) * secondMs / 1000;
          // The phone's sound by name: output() grows (its context's state), and must never take this line's own fields.
          const o = c.output;
          log('ready', { ms: now() - started, ...(o ? { sampleRate: o.sampleRate, baseLatency: o.baseLatency, outputLatency: o.outputLatency } : {}) });
          resolve(undefined);
        }, (e) => broke('ready', e));
        return undefined;
      });
      s.addEventListener('message', (/** @type {MessageEvent} */ e) => {
        const d = typeof e.data === 'string' ? e.data : new Uint8Array(e.data);
        bytes.in += size(d);
        unexpect();
        // A protocol that doesn't name its provider's answers to their edges (no echoes): each message answers one, the oldest first.
        if (type.echoes !== true) answered(1);
        try {
          if (handler) worked('message', handler(d));
        } catch (err) {
          bug('message', err);
        }
        expect();
      });
      s.addEventListener('close', (/** @type {CloseEvent} */ e) => {
        clearTimeout(timer);
        const reason = String(e.reason ?? '');
        if (st.up) {
          if (!asked) letGo(); // its own close: the protocol lets go too (annai's called it already)
          return finish(e.code, reason, asked ? null : closeKind(type, e.code, reason, (err) => bug('classifyClose', err)));
        }
        try {
          const next = asked || !st.opened || tries >= MAX_REOPENS || st.late || st.broken ? null : type.reopen?.(e.code, reason, tunables);
          if (next) return attempt(build((session.tunables = next)), next, tries + 1);
        } catch (err) {
          bug('reopen', err);
          if (err instanceof ProviderError) return down(err, e.code, reason);
        }
        /** @type {ErrorKind} */
        const kind = asked ? 'cancelled' : st.late ? 'timeout' : !st.opened ? 'unreachable' : st.broken ? 'plugin' : closeKind(type, e.code, reason, (err) => bug('classifyClose', err));
        /* en */
        const words = { timeout: "The live session didn't start in time.", unreachable: `annai couldn't reach ${host}.`, plugin: `${type.name} couldn't start a live session.` }[/** @type {string} */ (kind)];
        /* en */
        return down(new ProviderError(kind, words ?? (blank(reason) || `The live session closed (${e.code}).`)), e.code, reason);
      });
      return undefined;
    };
    attempt(first, c.tunables, 0);
  });
  ready.catch(() => {}); // read by whoever awaits it, never left unhandled
  /** A driver call; a bug in it counts against the plugin, and one that returns ends its run of failures. @param {string} what @param {any[]} a */
  const call = (what, a) => {
    try {
      const d = /** @type {any} */ (driver);
      if (d && !done && typeof d[what] === 'function') worked(what, d[what](...a));
    } catch (e) {
      bug(what, e);
      if (!isPluginBug(e)) throw e;
    }
  };
  /** The protocol lets go. What its close() throws is kept as any throw of its code is, and never stops annai's own close: the socket closes and `closed` settles all the same. */
  const letGo = () => {
    try {
      call('close', []);
    } catch {
      // kept by call; a close has no reader to answer
    }
  };
  const session = /** @type {LiveSession} */ ({
    ready,
    closed,
    bytes,
    tunables: c.tunables,
    audioIn: setup.audioIn,
    audioOut: setup.audioOut,
    heardLive: c.tunables.heardLive === true,
    made: type.made === true,
    on(/** @type {(e: LiveEvent) => void} */ fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    ...Object.fromEntries(['audio', 'image', 'cancel', 'cut'].map((m) => [m, (/** @type {any[]} */ ...a) => call(m, a)])),
    get behind() { return edges > 0 || now() < upBy; }, // not what is owed of hers: that says nothing of what has arrived
    text(t, o) {
      hushed = false;
      call('text', [t, o]);
    },
    activity(edge, o) {
      turn = edge;
      if (edge === 'start') { // their words cut her: nothing of hers is owed past them
        hushed = false;
        spare();
      }
      goingOn = edge === 'start' && edges === 1 && now() - ended < SOON_S * secondMs;
      if (goingOn) unexpect();
      call('activity', [edge, o]);
      if (edge === 'end') {
        mark = upBy;
        after = 0;
        ended = now();
      }
      if (edge === 'end' || type.echoes === true) edges++;
      expect();
    },
    answer(id, name, result, o) {
      call('answer', [id, name, result, o]);
      if (o?.silent || hushed) return;
      more = 'first';
      expect();
    },
    hush() {
      hushed = true;
      spare();
    },
    close(why = 'closed') {
      if (done || asked) return;
      asked = why;
      // One not yet ready is let go now: its socket's close can wait seconds on a silent peer (WebKit, 4.8 s), and nothing should wait for it.
      refuse(new ProviderError('cancelled', /* en */ 'The live session was closed before it was ready.'));
      letGo();
      ws?.close(1000);
    },
  });
  // Its protocol out of use (its plugin stopped, or another took its type name): refused, or dropped once open.
  const off = registry?.onChange(() => {
    if (done || asked || registry.list('endpoint-type').find((t) => t.type === type.type)?.pluginId === type.pluginId) return;
    refuse(new ProviderError('type-missing', /* en */ `${type.name} is no longer in use.`));
    session.close(/* en */ 'its protocol is out of use');
    finish(1000, '', 'type-missing');
  });
  if (off) closed.then(off);
  return session;
}

/** What a Test says once a session is ready, in the screens' words. @returns {import('../llm/check.js').TestStep[]} */
const opened = () => [{ step: 'access', ok: true, detail: t`annai can open a live session at this address from the browser.` }, { step: 'key', ok: true, detail: t`The key works.` }];

/**
 * A realtime model's Test: asked "Say OK.", the session must answer aloud, in words, within ms; then it closes.
 * onAudio: its voice, to play as it comes. @param {LiveSession} session @param {{ onAudio?: (data: Uint8Array) => void, ms?: number }} [o]
 * @returns {Promise<{ ok: boolean, steps: import('../llm/check.js').TestStep[] }>}
 */
export async function testLive(session, { onAudio, ms = 10_000 } = {}) {
  let said = '';
  let heard = 0;
  /** @type {(how: string) => void} */
  let ended = () => {};
  const end = new Promise((r) => { ended = r; });
  const off = session.on((e) => {
    if (e.type === 'said') said += e.text;
    if (e.type === 'audio') {
      heard += e.data.length;
      onAudio?.(e.data);
    }
    if (e.type === 'turn') ended(e.end);
  });
  try {
    await session.ready;
    const timer = setTimeout(() => ended('late'), ms);
    session.closed.then(({ kind }) => ended(kind ?? 'closed'));
    session.text(/* en */ 'Say OK.'); // the model's words
    const how = await end;
    clearTimeout(timer);
    const words = said.replace(/[.\s]+$/, '').trim();
    const ok = Boolean(heard && words);
    // The Test's own words, in the screens' language; what the model said, as it said it: a "?" or "!" it ends with stays ("OK?"), a stop is added where it has none.
    const detail = ok ? asSentence(t`It answered aloud: ${words}`) : how === 'late' ? plural(ms / 1000, "It didn't answer aloud within # second.", "It didn't answer aloud within # seconds.")
      : KINDS.has(how) ? sentences(t`The session closed before it answered.`, explain(new ProviderError(/** @type {any} */ (how), ''))) : t`It answered, but not aloud in words.`;
    return { ok, steps: [...opened(), { step: 'live', ok, detail }] };
  } catch (e) {
    const err = e instanceof ProviderError ? e : new ProviderError('plugin', thrownWords(e));
    return { ok: false, steps: [{ step: err.kind === 'auth' || err.kind === 'credit' ? 'key' : 'access', ok: false, detail: explain(err) }] };
  } finally {
    off();
    session.close('test');
  }
}

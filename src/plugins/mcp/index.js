import { VERSION } from '../../app/version.js';
import { McpClient, McpError, mcpToolName, toolOutput } from './client.js';
import { addressParts, fullAddress, KEY_BLANK } from '../../core/address.js';
import { SYS_SETTINGS, ME } from '../../core/scopes.js';
import { forget } from '../../core/forget.js';
import { withoutSecrets } from '../../core/agent/net.js';
import { readAppSettings, updateAppSettings } from '../../core/settings.js';
import { anySignal } from '../../core/signals.js';
import { freePath } from '../../core/photos.js';
import { outsideName } from '../../core/paths.js';
import { readPhotoMeta } from '../../core/photo-meta.js';
import { fromBase64 } from '../../core/bytes.js';
import { sha256Hex } from '../../core/hash.js';
import { t, plural } from '../../core/l10n.js';
import { num } from '../../core/intl.js';
import { thrownWords } from '../../core/errors.js';

/**
 * The built-in MCP client plugin (spec §5.1): each MCP server the user adds gives Shiori its tools, as mcp_<server>_<tool>.
 * A server is its file /mcp/<server>.json in sys:settings (its address shown with any part that may be a key blanked) and its
 * secret plugin:mcp:<server> (the address's keys, and a token or headers). The screen's words are translated; Shiori's stay
 * English (localization design, section 7).
 */
export const manifest = {
  id: 'mcp',
  name: t`MCP servers`,
  version: VERSION,
  api: 1,
  description: t`Tools from MCP servers you add in Settings → Tools.`,
};

const DIR = '/mcp/';
const NAME = /^[a-z0-9][a-z0-9-]{0,19}$/;
/** The most tools a server gives Shiori. */
export const MAX_TOOLS = 100;
const LIST_MS = 30_000;
const CALL_MS = 120_000;
/** The file name ending for each kind of image a server may send. @type {Record<string, string>} */
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
/** How long Remove waits for a server to end its session. */
const END_MS = 5_000;
const HEADER = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+):\s*(.*\S)\s*$/;
/** Headers annai sends itself: one of the user's would break its answers, SSE ones first. */
const OWN = ['content-type', 'accept', 'mcp-protocol-version', 'mcp-session-id'];

/**
 * Refuses a value a web request can't carry in a header, in words that say what is wrong:
 * fetch refuses any character past U+00FF, and NUL, CR and LF, and annai would only say it couldn't reach the server.
 * @param {string} value @param {string} [header] the header's name; none for the token
 */
function sendable(value, header) {
  const at = value.search(/[^\x01-\x09\x0b\x0c\x0e-\xff]/);
  if (at < 0) return;
  const code = /** @type {number} */ (value.codePointAt(at)).toString(16).toUpperCase().padStart(4, '0');
  const n = num([...value.slice(0, at)].length + 1);
  throw new Error(header === undefined ? t`The token has a character a web request can't carry: U+${code}, at character ${n}. Copy it again without it.`
    : t`The header ${header} has a character a web request can't carry: U+${code}, at character ${n}. Copy it again without it.`);
}

/**
 * @typedef {{ name: string, shown: string, auth: 'none' | 'token' | 'headers', tools: any[], more: number, added: number, refreshed: number }} Server
 *   shown: the address with every part that may be a key blanked; the keys are in its secret
 * @typedef {{ token?: string, headers?: Record<string, string> }} Auth
 * @typedef {Auth & { keys?: string[] }} ServerSecret  a server's secret: its address's keys, and its auth
 * @typedef {{ removed: boolean }} Life  set when a server is removed, so work that was waiting for it stops
 */

/** An address annai may call: https, or http on this device. @param {string} url */
function checkAddress(url) {
  /** @type {URL} */
  let u;
  try {
    u = new URL(String(url ?? '').trim());
  } catch {
    u = /** @type {any} */ (null);
  }
  const local = u && u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (!u || (u.protocol !== 'https:' && !local)) throw new Error(t`The address must start with https:// (or http://localhost or http://127.0.0.1 on this device).`);
  // A name or password in the address would have nowhere safe to be kept.
  if (u.username || u.password) throw new Error(t`This address holds a name or password before an @. Leave it out, and put the key in the Token or Headers field.`);
  return u.href;
}

/** "Name: value" lines as headers. @param {string} text @returns {Record<string, string>} */
function readHeaders(text) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = HEADER.exec(line.trim());
    if (!m) throw new Error(t`Each header is one line: Name: value.`);
    if (OWN.includes(m[1].toLowerCase())) throw new Error(t`annai sends ${m[1]} itself, so it can't be one of these headers. Leave that line out.`);
    sendable(m[2], m[1]);
    out[m[1]] = m[2];
  }
  return out;
}

/** The headers a server's auth sends. @param {Auth | null | undefined} auth */
const headersOf = (auth) => (auth?.token ? { Authorization: /* en */ `Bearer ${auth.token}` } : { ...(auth?.headers ?? {}) });

/** Where a schema's keys are names (of properties, definitions), not keywords. */
const NAMED = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);
/** A schema without $schema, $id and $comment at any depth, which some providers refuse. @param {any} v @param {boolean} [names] */
const plain = (v, names = false) => {
  if (Array.isArray(v)) return v.map((x) => plain(x));
  if (!v || typeof v !== 'object') return v;
  /** @type {Record<string, any>} */
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (!names && (k === '$schema' || k === '$id' || k === '$comment')) continue;
    out[k] = plain(x, !names && NAMED.has(k));
  }
  return out;
};
/**
 * The largest input schema a tool gives Shiori, in characters: it goes with every request. Twice the largest measured: 9,687 (Google Calendar's create_event) of 240 tools on 29
 * public servers that answer with no key, none over 10,000 (2026-12-25). No limit on a server's schemas together: Gmail's 30 tools alone are 76,117 characters with their
 * descriptions.
 */
export const SCHEMA_MAX = 20_000;
/** A tool's input schema as the providers take it: an object schema, one with nothing in it for a schema too large. @param {any} s */
const inputOf = (s) => {
  if (!s || typeof s !== 'object' || Array.isArray(s) || (s.type !== 'object' && s.type !== undefined)) return { type: 'object' };
  try {
    const input = { ...plain(s), type: 'object' };
    return JSON.stringify(input).length > SCHEMA_MAX ? { type: 'object' } : input;
  } catch {
    return { type: 'object' }; // nested too deep to walk
  }
};
/** The longest description a tool gives Shiori. */
const DESCRIPTION_MAX = 1024;
/** A tool's description: what its server says, cut to fit, and where it is from. @param {string} said @param {string} server */
const describe = (said, server) => {
  /* en */
  const from = ` (from the MCP server ${server})`;
  const room = DESCRIPTION_MAX - from.length;
  return `${said.length > room ? `${said.slice(0, room - 1).trimEnd()}…` : said}${from}`;
};

/**
 * A server's words for a failed call, with what to do when it no longer has the tool ("Unknown tool: x"; "Tool x not found", as the JavaScript SDK says it; "tool not found",
 * as the Rust SDK does), a full stop between the two where the server's words have none. annai takes a changed list only when the user asks for it: they added the server for the
 * tools it had. @param {string} said
 */
const failed = (said) => (/unknown tool|tool (\S+ )?not found/i.test(said)
  ? /* en */ `${said.replace(/(?<![.!?。！？])$/u, '.')} If the server has changed its tools, the user can tap Refresh tools in Settings → Tools → MCP servers.` : said);

/** @param {any} annai */
export async function activate(annai) {
  const ws = annai.files;
  const store = ws.store;
  /** @type {Map<string, { config: Server, client: McpClient, names: string[], offs: (() => void)[], life: Life }>} */
  const servers = new Map();
  /** @type {Set<string>} names being added now: a second add of one waits for nothing and is refused */
  const adding = new Set();
  /** A failure's words, every secret blanked, the ones being added too: Shiori's, or the screen's (shown). @param {unknown} e @param {string[]} [own] @param {boolean} [shown] */
  const words = async (e, own = [], shown = false) => {
    let text = String((shown ? /** @type {any} */ (e)?.shown : undefined) ?? thrownWords(e));
    for (const s of own) if (s && s.length >= 4) text = text.split(s).join(/* en */ '«key»');
    return withoutSecrets(store, text);
  };
  const fileOf = (/** @type {string} */ name) => `${DIR}${name}.json`;
  /** A server's client: its full address and its auth read from its secret, each time. @param {{ name: string, shown: string }} config */
  const clientFor = (config) => new McpClient({
    url: async () => fullAddress(config.shown, (await annai.secrets.get(config.name))?.keys ?? []),
    server: config.name,
    auth: async () => headersOf(await annai.secrets.get(config.name)),
  });
  /** @param {string} name */
  const gone = (name) => new Error(t`The MCP server ${name} was removed.`);

  /** Registers a server's tools, the first 100, replacing what it had. @param {Server} config @param {McpClient} [client] @param {Life} [life] */
  const register = (config, client, life) => {
    const had = servers.get(config.name);
    had?.offs.forEach((off) => off());
    const c = client ?? had?.client ?? clientFor(config);
    /** @type {Set<string>} */
    const taken = new Set();
    /** @type {string[]} */
    const names = [];
    /** @type {(() => void)[]} */
    const offs = [];
    for (const t of config.tools.slice(0, MAX_TOOLS)) {
      const name = mcpToolName(config.name, t.name, taken);
      taken.add(name);
      names.push(name);
      /* en */
      const said = String(t.description ?? t.title ?? '').trim() || `The tool ${t.name}.`;
      offs.push(annai.tools.register({
        // The group is data: Settings → Tools names it.
        name, group: /* en */ `MCP: ${config.name}`,
        description: describe(said, config.name),
        input: inputOf(t.inputSchema),
        run: (/** @type {any} */ input, /** @type {any} */ call) => runTool(config.name, String(t.name), input, call),
      }));
    }
    servers.set(config.name, { config, client: c, names, offs, life: life ?? had?.life ?? { removed: false } });
  };

  /**
   * One call of a server's tool: the call's own traced fetch, so its requests are in the
   * trip's trace; what comes back has every secret blanked; a failure is Shiori's answer, in words.
   * @param {string} server @param {string} tool @param {any} input @param {any} call
   */
  const runTool = async (server, tool, input, call) => {
    const s = servers.get(server);
    /* en */
    if (!s) throw new Error(`The MCP server ${server} was removed.`);
    const stop = call?.signal ?? new AbortController().signal;
    /** @type {any} */
    let result;
    try {
      result = await s.client.callTool(tool, input ?? {}, { fetch: call?.fetch ?? annai.net.fetch, signal: anySignal([stop, AbortSignal.timeout(CALL_MS)]) });
    } catch (e) {
      if (stop.aborted) throw e;
      const name = /** @type {any} */ (e)?.name;
      /* en */
      if (name === 'TimeoutError' || name === 'AbortError') throw new Error(`The MCP server ${server} didn't answer within ${CALL_MS / 60_000} minutes. Try again later.`);
      throw new Error(failed(await words(e)));
    }
    const out = toolOutput(result);
    let content = await withoutSecrets(store, out.content);
    if (out.isError) throw new Error(failed(content));
    if (!out.images) return content;
    // Each image is kept as a file in the trip, named (spec §4.9), and the model is told its path, so show can show it;
    // a model that can't see photos gets the path alone, as read gives it. One that can't be kept leaves the words.
    const scope = call?.trip ?? ME;
    const sees = !call?.model || call.model.input?.includes('image');
    const images = [];
    for (const im of out.images) {
      /* en */
      const was = `An image (${im.mediaType}).`;
      try {
        const entry = await keepImage(scope, fromBase64(im.data), im.mediaType, server, tool);
        const shown = `/${scope === ME ? 'me' : 'trip'}${entry.path}`;
        /* en */
        content = content.replace(was, `An image (${im.mediaType}), kept as ${shown}: show can show it.`);
        if (sees) images.push({ mediaType: im.mediaType, hash: entry.hash, path: shown });
      } catch (e) {
        /* en */
        content = content.replace(was, `An image (${im.mediaType}), which annai couldn't keep: ${thrownWords(e)}`);
      }
    }
    return images.length ? { content, images } : content;
  };
  /** @type {Promise<unknown>} one image at a time, so two calls never take the same name */
  let keeping = Promise.resolve();
  /**
   * An image in the trip's /files/: the file that holds it already, or a new one named after the tool.
   * @param {string} scope @param {Uint8Array} bytes @param {string} type @param {string} server @param {string} tool
   * @returns {Promise<{ path: string, hash: string }>}
   */
  const keepImage = (scope, bytes, type, server, tool) => {
    const work = keeping.then(async () => {
      const hash = await sha256Hex(bytes);
      const there = (await annai.files.list(scope, '/files/')).find((/** @type {any} */ f) => f.hash === hash);
      if (there) return there;
      const meta = readPhotoMeta(bytes);
      const path = await freePath(annai.files, scope, `${outsideName(`${server}_${tool}`.replace(/[^\p{L}\p{N}_-]+/gu, '-'), 'image')}.${EXT[type] ?? 'png'}`);
      return annai.files.write(scope, path, bytes, { author: 'shiori', type, source: `${server}: ${tool}`, meta: meta.width && meta.height ? { width: meta.width, height: meta.height } : {} });
    });
    keeping = work.catch(() => {});
    return work;
  };

  /** Asks a server for its tools, within the time limit, in the screen's words when it fails (only the screen asks). @param {McpClient} client @param {string[]} [own] */
  const listTools = async (client, own = []) => {
    try {
      return await client.listTools({ fetch: annai.net.fetch, signal: AbortSignal.timeout(LIST_MS) });
    } catch (e) {
      const name = /** @type {any} */ (e)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new Error(plural(LIST_MS / 1000, "The MCP server didn't answer within # second. Check that it is running, then try again.", "The MCP server didn't answer within # seconds. Check that it is running, then try again."));
      }
      throw new Error(await words(e, own, true));
    }
  };

  /** @param {Server} config */
  const save = (config) => ws.write(SYS_SETTINGS, fileOf(config.name), config, { author: 'plugin:mcp' });

  /**
   * Asks a server for its tools again. A server removed meanwhile stays removed: nothing is saved or
   * registered for it, and a file saved as it went is forgotten again.
   * @param {string} name
   */
  const refresh = async (name) => {
    const s = servers.get(name);
    if (!s) throw new Error(t`There is no MCP server called ${name}.`);
    const { life } = s;
    /** @type {any[]} */
    let tools;
    try {
      tools = await listTools(s.client);
    } catch (e) {
      if (life.removed) throw gone(name);
      throw e;
    }
    if (life.removed) throw gone(name);
    const config = { ...s.config, tools: tools.slice(0, MAX_TOOLS), more: Math.max(0, tools.length - MAX_TOOLS), refreshed: Date.now() };
    await save(config);
    if (life.removed) {
      await forgetFile(name);
      throw gone(name);
    }
    register(config, s.client, life);
    return { tools: Math.min(tools.length, MAX_TOOLS) };
  };

  /** A server's file and its history, for good. @param {string} name */
  const forgetFile = (name) => {
    const path = fileOf(name);
    return forget(store, SYS_SETTINGS, { files: (p) => p === path, history: (p) => p === path });
  };

  const service = Object.freeze({
    /** The servers, as the screen shows them: the address as the trace keeps it, never a key. */
    list: async () => Promise.all([...servers.values()].map(async ({ config, names }) => ({
      // 'gone': the key it was added with isn't on this device (a restore brought the server without it, or let it go), and there is no field to type it into.
      name: config.name, url: config.shown, auth: (config.auth !== 'none' || config.shown.includes(KEY_BLANK)) && !(await annai.secrets.get(config.name)) ? 'gone' : config.auth, refreshed: config.refreshed, more: config.more ?? 0,
      tools: config.tools.slice(0, MAX_TOOLS).map((t, i) => ({ name: names[i], mcp: String(t.name) })),
    }))),
    /**
     * Adds a server, after it answered: nothing is kept when it doesn't.
     * @param {{ name: string, url: string, token?: string, headers?: string }} o
     */
    add: async ({ name, url, token, headers }) => {
      const n = String(name ?? '').trim();
      if (!NAME.test(n)) throw new Error(t`A server's name is 1 to 20 lowercase letters, digits and dashes, like trail.`);
      if (servers.has(n) || adding.has(n)) throw new Error(t`There is a server called ${n} already.`);
      const address = checkAddress(url);
      /** @type {Auth | null} */
      let auth = null;
      if (token && String(token).trim()) {
        sendable(String(token).trim());
        auth = { token: String(token).trim() };
      } else if (headers && String(headers).trim()) auth = { headers: readHeaders(String(headers)) };
      // A key in the address goes to secrets with the auth, before any request, so the trace blanks it too.
      const { shown, keys } = addressParts(address);
      /** @type {ServerSecret} */
      const record = { ...(keys.length ? { keys } : {}), ...(auth ?? {}) };
      const keeps = Object.keys(record).length > 0;
      const own = [...keys, ...(auth?.token ? [auth.token] : Object.values(auth?.headers ?? {}))];
      adding.add(n);
      try {
        // Nothing to keep: a secret a failed remove left this session goes, so the check sends what was typed.
        await annai.secrets.set(n, keeps ? record : null);
        const forgetSecret = () => (keeps ? annai.secrets.set(n, null).catch(() => {}) : Promise.resolve());
        // The client that checks the server is the one its tools use: one session, not one left behind.
        const client = clientFor({ name: n, shown });
        /** @type {any[]} */
        let tools;
        try {
          tools = await listTools(client, own);
        } catch (e) {
          const end = await client.ending().catch(() => null);
          await end?.({ fetch: annai.net.fetch, signal: AbortSignal.timeout(END_MS) });
          await forgetSecret();
          throw e;
        }
        const now = Date.now();
        /** @type {Server} */
        const config = { name: n, shown, auth: auth?.token ? 'token' : auth?.headers ? 'headers' : 'none', tools: tools.slice(0, MAX_TOOLS), more: Math.max(0, tools.length - MAX_TOOLS), added: now, refreshed: now };
        try {
          await save(config);
        } catch (e) {
          await forgetSecret();
          throw e;
        }
        register(config, client, { removed: false });
        return { tools: config.tools.length };
      } finally {
        adding.delete(n);
      }
    },
    refresh,
    /**
     * Removes a server and everything it stored. Its secret goes last, after its session is ended on the server (best-effort,
     * 5 seconds at most), so the trace still blanks the address's keys in that request. A remove that failed partway can be
     * done again, and a secret left by one is forgotten at the next start.
     * @param {string} name
     */
    remove: async (name) => {
      const s = servers.get(name);
      if (!s) {
        // What a remove that failed partway left.
        if (NAME.test(name) && !adding.has(name)) {
          await forgetFile(name);
          await annai.secrets.set(name, null);
        }
        return;
      }
      s.life.removed = true; // first: a refresh waiting on the server now stops
      s.offs.forEach((off) => off());
      const end = await s.client.ending().catch(() => null);
      await forgetFile(name);
      const switches = (await readAppSettings(ws)).tools ?? {};
      const off = s.names.filter((t) => Object.hasOwn(switches, t));
      if (off.length) await updateAppSettings(ws, { tools: Object.fromEntries(off.map((t) => [t, null])) });
      servers.delete(name);
      await annai.events.append('sys', 'mcp.remove', { server: name });
      await end?.({ fetch: annai.net.fetch, signal: AbortSignal.timeout(END_MS) });
      await annai.secrets.set(name, null);
    },
  });

  const stored = await ws.list(SYS_SETTINGS, DIR);
  for (const f of stored) {
    if (!f.path.endsWith('.json')) continue;
    const config = await ws.readJSON(SYS_SETTINGS, f.path).catch(() => null);
    if (config && typeof config.name === 'string' && NAME.test(config.name) && typeof config.shown === 'string' && Array.isArray(config.tools)) register(config);
  }
  // A secret whose server has no file: what a remove that failed at its end left.
  const files = new Set(stored.map((f) => f.path));
  const ids = await store.tx(['secrets'], 'readonly', (/** @type {any} */ t) => t.listSecretIds()).catch(() => []);
  for (const id of ids) {
    const name = String(id).startsWith('plugin:mcp:') ? String(id).slice('plugin:mcp:'.length) : null;
    if (name && !files.has(fileOf(name))) await annai.secrets.set(name, null).catch(() => {});
  }
  const offService = annai.register('mcp-servers', service);
  return () => {
    offService();
    for (const s of servers.values()) s.offs.forEach((off) => off());
    servers.clear();
  };
}

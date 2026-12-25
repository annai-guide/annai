import { SYS_SETTINGS, SYS_PLUGINS } from './scopes.js';
import { MANIFEST_FILE } from './packages.js';
import { descOrigins } from './llm/provider-desc.js';
import { providerOf } from './llm/config.js';
import { text } from './bytes.js';

/**
 * Where a key annai keeps may be sent, by whose it is: a provider's, an MCP server's or a plugin's. A key is kept by its owner's id or name, and the
 * address stands in the owner's record, so whatever puts another record in that one's place (an import, archive.js) asks here first: a key stays with the
 * address it was given for (spec §12.3).
 * @typedef {Map<string, Set<string>>} KeyAddresses by keyOwner(); a provider's hold the plugin it is made from too, whose description is its address's
 */

/** Whose a secret is, by its id. @param {string} id */
export function keyOwner(id) {
  const [kind, of, name] = id.split(':');
  return kind === 'plugin' && of === 'mcp' ? `mcp:${name}` : `${kind}:${of}`;
}

/** Every address in a plugin's settings, whichever of them it calls: a whole one, as new URL() reads it. @param {unknown} v @returns {string[]} */
export function originsIn(v) {
  if (v && typeof v === 'object') return Object.values(v).flatMap(originsIn);
  try {
    const u = new URL(String(v));
    return u.host ? [`${u.protocol}//${u.host}`] : [];
  } catch {
    return [];
  }
}

/** Where a provider is called, with its description's values: its address and each ability's own, the user's over the description's. @param {any} rec @param {any} values */
function calledAt(rec, values) {
  try {
    return descOrigins(/** @type {any} */ (providerOf({ ...rec, template: { values } })));
  } catch {
    return []; // no record of a provider as any annai reads one, so nothing is sent by it
  }
}

/** Reads them, in a transaction of files and blobs. @param {import('./types.js').Tx} t @returns {Promise<KeyAddresses>} */
export async function keyAddresses(t) {
  /** @type {KeyAddresses} */
  const out = new Map();
  const add = (/** @type {string} */ owner, /** @type {string[]} */ at) => { out.set(owner, new Set([...(out.get(owner) ?? []), ...at])); };
  const json = async (/** @type {string} */ scope, /** @type {string} */ path) => {
    const f = await t.getFile(scope, path);
    const data = f && (await t.getBlob(f.hash))?.data;
    try {
      return JSON.parse(text(new Uint8Array(/** @type {ArrayBuffer} */ (data))));
    } catch {
      return null; // none there, or not JSON, which no reader of these takes
    }
  };
  // Each by the id or name in the record, as its reader takes it (config.js, plugins/mcp), not by its file's.
  for (const { path } of await t.listFiles(SYS_SETTINGS, '/llm/providers/')) {
    const rec = await json(SYS_SETTINGS, path);
    const made = await json(SYS_PLUGINS, `/${rec?.plugin}/${MANIFEST_FILE}`);
    // As it is, and as its plugin's description makes it at the next start (syncProviders).
    add(`llm:${rec?.id}`, [String(rec?.plugin), ...[rec?.template?.values, made?.provider].flatMap((values) => calledAt(rec, values))]);
  }
  for (const { path } of await t.listFiles(SYS_SETTINGS, '/mcp/')) {
    const server = await json(SYS_SETTINGS, path);
    add(`mcp:${server?.name}`, originsIn(server?.shown));
  }
  for (const { path } of await t.listFiles(SYS_SETTINGS, '/plugin-settings/')) {
    add(`plugin:${path.slice('/plugin-settings/'.length, -'.json'.length)}`, originsIn(await json(SYS_SETTINGS, path)));
  }
  return out;
}

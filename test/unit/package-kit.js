import { utf8 } from '../../src/core/bytes.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { makeSchemaFor } from '../../src/core/schema.js';
import { kindOf, ensureBaseScopes, SYS, SYS_PLUGINS } from '../../src/core/scopes.js';
import { Registry } from '../../src/core/registry.js';
import { PluginHost } from '../../src/core/plugins.js';
import { watchAppends, deliverHooks } from '../../src/core/hooks.js';
import { StorageFullError } from '../../src/core/errors.js';

/** A package's files from texts, by name. @param {Record<string, string>} o */
export const files = (o) => new Map(Object.entries(o).map(([k, v]) => [k, utf8(v)]));

/** A third party's skill, as its SKILL.md. */
export const SKILL = '---\nname: tide-pools\ndescription: Tide pools: when they are safe to visit.\nmetadata:\n  author: Example Trails\n  version: "1.2"\n---\n# Tide pools\nSee [safety](references/safety.md).\n';

/** A model provider's description, as data: one chat ability. */
export const TRAIL_LLM = Object.freeze({ baseUrl: 'https://llm.trails.example/v1', key: 'required', abilities: { chat: { kind: 'chat', type: 'chat-completions' } } });

/** A package without code: a skill, a personality and a model provider. @param {any} [more] manifest changes */
export const KIT = (more = {}) => files({
  'annai-plugin.json': JSON.stringify({ id: 'trail-kit', name: 'Trail kit', version: '1.0.0', api: 1, skills: ['skills/trail-safety'], personalities: ['personalities/ranger.md'], provider: TRAIL_LLM, ...more }),
  'skills/trail-safety/SKILL.md': '---\nname: trail-safety\ndescription: Before a hike, what to check.\n---\nCarry water.',
  'personalities/ranger.md': '# Ranger\nCalm and practical.',
});

/** A code plugin: its activate() is body. @param {string} id @param {string} body @param {any} [more] manifest changes */
export const codePlugin = (id, body, more = {}) => files({
  'annai-plugin.json': JSON.stringify({ id, name: id[0].toUpperCase() + id.slice(1), version: '1.0.0', api: 1, entry: 'index.js', ...more }),
  'index.js': `export function activate(annai) { ${body} }`,
});

/** A built-in plugin's module, as a data: address addBuiltin can import. @param {string} id @param {string} body its activate() */
export const builtinUrl = (id, body) => `data:text/javascript;base64,${Buffer.from(`export const manifest = ${JSON.stringify({ id, name: `Built-in ${id}`, version: '1.0.0', api: 1 })};
export function activate(annai) { ${body} }`).toString('base64')}`;

/**
 * A host's importModule that loads installed modules from storage as data: URLs (as plugins.test.js does), and any other address as it is.
 * @param {Workspace} ws
 */
export function storedModules(ws) {
  /** A stored module as a data: address, its own imports ('./steps.js') made data: addresses too, as a data: module can't resolve them. @param {string} id @param {string} file @returns {Promise<string>} */
  const dataUrl = async (id, file) => {
    let code = (await ws.readText(SYS_PLUGINS, `/${id}/${file}`)) ?? '';
    for (const [whole, rel] of [...code.matchAll(/from\s+'\.\/([^']+)'/g)]) code = code.replace(whole, `from '${await dataUrl(id, rel)}'`);
    return `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
  };
  return async (/** @type {string} */ url) => {
    const m = /^\/plugins\/([^/]+)\/(.+)$/.exec(url);
    if (!m) return import(url);
    return import(await dataUrl(decodeURIComponent(m[1]), m[2]));
  };
}

/** A host on memory storage, its log appends handed to plugins' hooks, that loads installed modules from storage (storedModules). @param {{ log?: (ev: any) => unknown }} [opts] log: what the registry logs (plugin.error, plugin.disabled) */
export async function hostKit({ log: registryLog } = {}) {
  const registry = new Registry({ log: registryLog });
  const store = watchAppends(createMemoryStore(), (evs) => deliverHooks(registry, evs));
  const ws = new Workspace(store, { schemaFor: makeSchemaFor(registry, kindOf) });
  await ensureBaseScopes(ws);
  const importModule = storedModules(ws);
  const host = new PluginHost({ registry, workspace: ws, importModule });
  const log = () => store.tx(['events'], 'readonly', (t) => t.listEvents(SYS));
  return { registry, store, ws, host, importModule, log, relaunch: () => new PluginHost({ registry: new Registry(), workspace: ws, importModule }) };
}

/** The Tx methods that write. */
const WRITES = ['putBlob', 'deleteBlob', 'putFile', 'deleteFile', 'putEvent', 'appendEvent', 'deleteEvent', 'putScope', 'deleteScope', 'putSecret', 'deleteSecret'];

/**
 * Runs `run` again and again, refusing its n-th write to the storage each time (n = 1, 2, … counting every Tx write of every transaction it opens, as a
 * storage error would), and calls `asWas(n)` after each refusal that failed the run: whatever the refused write's step, the work must have left everything as it was.
 * It ends with the first run that gets through, and that run is the one tried again. A run gets through when it has no n-th write, or when the work swallows the
 * refusal: the writes after a commit are best-effort (an install's forgetting of the old versions' history, its log line and a Remove's), so a refusal there fails
 * nothing, and the writes from the first swallowed one on are never refused here. Refusing them changes no outcome: the work drops the write, or leaves old history
 * until the next install or removal. So a transaction under test needs its writes before the first swallowed one, and the count is of refusals, not of the run's writes.
 * @param {Workspace} ws @param {() => Promise<unknown>} run @param {(n: number) => Promise<void>} asWas @returns {Promise<number>} how many refusals failed the run: fewer than
 * the run's writes, which go on past the first one the work swallowed
 */
export async function refuseEach(ws, run, asWas) {
  const tx = ws.store.tx;
  for (let n = 1; ; n++) {
    let seen = 0;
    ws.store.tx = /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => tx.call(ws.store, stores, mode, (/** @type {any} */ t) => fn({ ...t, ...Object.fromEntries(WRITES.map((step) => [step, async (/** @type {any[]} */ ...a) => {
      if (++seen === n) throw new DOMException('no space', 'QuotaExceededError');
      return t[step](...a);
    }])) })));
    try {
      await run();
      return n - 1;
    } catch (e) {
      if (!(e instanceof StorageFullError)) throw e;
    } finally {
      ws.store.tx = tx;
    }
    await asWas(n);
  }
}

/**
 * Refuses the storage's next call of one step (a Tx method: putBlob for a write's new content, deleteSecret for a secret's removal, putFile or
 * deleteFile with `when` naming the call), once, as a full phone or a storage error would: the transaction it is in fails whole.
 * @param {Workspace} ws @param {string} step @param {(...args: any[]) => boolean} [when] which call of that step: by default the next
 */
export function refuseOnce(ws, step, when = () => true) {
  const tx = ws.store.tx.bind(ws.store);
  let armed = true;
  ws.store.tx = /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => tx(stores, mode, (t) => fn({ ...t, [step]: async (/** @type {any[]} */ ...a) => {
    if (!armed || !when(...a)) return /** @type {any} */ (t)[step](...a);
    armed = false;
    throw new DOMException('no space', 'QuotaExceededError');
  } })));
}

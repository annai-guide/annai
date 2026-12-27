import { h, crumb, t, tc, plural, linkIn, otherLang, messageOf as message } from '../dom.js';
import { list, sentences } from '../format.js';
import { webLink } from '../markdown.js';
import { safeHref } from '../../core/markdown.js';
import { pendingPackage, setPendingPackage } from '../plugin-pending.js';
import { explainStorageFull } from '../storage-full.js';
import { addressParts } from '../../core/address.js';
import { addsAnything, wordsOf } from '../../core/packages.js';
import { descOrigins } from '../../core/llm/provider-desc.js';
import { officialName } from '../../core/llm/official.js';
import { OFFICIAL_IDS } from '../../core/official-names.js';
import { checkRequires, installWith, checkPackageId, satisfies, startUpdated } from '../../core/requires.js';
import { NAMED } from '../../core/registry.js';
import { readConfig, providerOf } from '../../core/llm/config.js';
import { listTargets } from '../../core/backup-targets.js';
import { kindNames } from '../../core/backup.js';
import { SYS_PLUGINS, COMING } from '../../core/scopes.js';
import { comingNow, controllerReady } from '../../app/claim.js';
import { warnKept } from './provider.js';

/** The spec's own words for a package with code (§5.1). */
export const FULL_ACCESS = t`This plugin gets full access to your trips and API keys.`;
/**
 * Whose keys annai keeps now, by name only, never a value: providers', backup places', MCP servers',
 * Jina's, the links' GitHub token and plugins' own, one of a restore's that isn't here yet by the name its file gave it. ids: only these keys (secret ids), else all. A key whose owner is gone has no name, and is left out.
 * @param {any} plugins the plugin host @param {string[]} [only] @returns {Promise<string[]>}
 */
export async function keyNames(plugins, only) {
  const ws = plugins.ws;
  const ids = only ?? /** @type {string[]} */ (await ws.store.tx(['secrets'], 'readonly', (/** @type {any} */ tx) => tx.listSecretIds()).catch(() => []));
  const providers = (await readConfig(ws).catch(() => null))?.providers ?? {};
  // A place by its kind's name, as Backups names it.
  const places = await Promise.all((await listTargets(ws).catch(() => [])).map(async (p) => ({ id: p.id, name: (await kindNames(plugins.registry, plugins, p.type)).shown })));
  const coming = await ws.readJSON(SYS_PLUGINS, COMING).catch(() => null); // a restore's, not here yet: read first, as one that comes meanwhile is among the rows
  const rows = await plugins.describe().catch(() => []);
  /** @type {Set<string>} */
  const names = new Set();
  for (const id of ids) {
    const [kind, of, ...rest] = id.split(':');
    const rec = kind === 'llm' ? providers[of] : null; // its key's, or its extra headers'
    const name = rec ? providerOf(rec).name
      : kind === 'backup' ? places.find((/** @type {any} */ p) => p.id === id.slice(7))?.name
      : id === 'share:github' ? /* en */ 'GitHub' // a trip's link's token (share-link.js)
        : kind !== 'plugin' ? null : of === 'mcp' ? rest.join(':') : id === 'plugin:web:jina' ? /* en */ 'Jina' : rows.find((/** @type {any} */ r) => r.id === of)?.name ?? coming?.[of]?.name;
    if (name) names.add(String(name));
  }
  return [...names];
}

/** What a code plugin that isn't annai's own can do with them, in plain words. @param {string[]} names keyNames() */
export const keysRisk = (names) => (names.length ? t`It can read every key saved in annai and send it anywhere: now your keys for ${list(names)}.`
  : t`It can read every key saved in annai and send it anywhere.`);

/** A plugin's code loads through the service worker (spec §5.3). */
export const NO_SERVICE = t`Plugins load through annai's offline service, which isn't running yet. Reload annai and try again.`;
/** The same while that service is still installing (claim.js): a reload wouldn't make it sooner. */
export const GETTING_READY = t`Getting annai ready for offline use… This goes on by itself once it's ready.`;

/** Before a plugin's code installs: annai's offline service on its way is waited for, a toast saying so; else a reload helps. @param {any} ctx */
export async function serviceFirst(ctx) {
  const sw = navigator.serviceWorker;
  if (sw?.controller) return;
  if (await comingNow(sw)) {
    ctx.notices.toast(GETTING_READY);
    if (await controllerReady(sw, 0)) return;
  }
  throw new Error(NO_SERVICE);
}

/** Items side by side with a semicolon, as this language writes one: for items that hold commas. @param {string[]} items */
export const semicolons = (items) => (items.length ? items.reduce((a, b) => tc('semicolons')`${a}; ${b}`) : '');

/**
 * What a package brings, one line each: its code, its model provider, (in an update) the new origins its provider sends keys to, then its
 * skills and personalities: their names and descriptions are its own words, and can be long, so they stand last.
 * @param {{ code: boolean, skills: any[], personalities: any[], provider?: any, search?: any, origins?: string[], searchOrigins?: string[] }} pkg @returns {string[]}
 */
export function whatItBrings(pkg) {
  const out = [];
  if (pkg.code) out.push(t`Code that runs in annai`);
  if (pkg.provider) out.push(t`A model provider: ${abilityWords(pkg.provider)}`);
  if (pkg.search) out.push(t`A search provider for web_search`);
  const searches = pkg.searchOrigins ?? [];
  const keys = (pkg.origins ?? []).filter((o) => !searches.includes(o));
  if (keys.length) out.push(t`Its provider now sends what you and Shiori say, your trips' details and any key you give it to ${list(keys, 'plain')}`);
  if (searches.length) out.push(t`Its searches now go to ${list(searches, 'plain')}`);
  for (const s of pkg.skills ?? []) out.push(t`Skill "${s.name}": ${s.description}`);
  for (const p of pkg.personalities ?? []) out.push(t`Personality "${p.name}"`);
  return out.length ? out : [t`Nothing annai uses yet`];
}


/**
 * Where a provider sends what is said and the keys a user gives it, by origin with its scheme, and who decides what goes with it: said on
 * a fresh install as on an update; a search provider's, where its searches go. null for a package that is neither.
 * @param {{ provider?: any, search?: any }} pkg @returns {string | null}
 */
export function keysNote(pkg) {
  /** @type {string[]} */
  const out = [];
  if (pkg.provider) {
    const origins = descOrigins(pkg.provider);
    out.push(origins.length ? t`What you and Shiori say, your trips' details and any key you give this provider are sent to ${list(origins)}.`
      : t`What you and Shiori say, your trips' details and any key you give this provider are sent only to the address you give it.`, t`Its author decides what goes with each request.`);
  }
  if (pkg.search) {
    const o = [...(pkg.search.origins ?? [])].sort();
    out.push(!o.length ? t`Your search words are sent only to the address you give it.`
      : pkg.search.key && !pkg.provider ? t`Your search words and the key you give it are sent to ${list(o)}.` : t`Your search words are sent to ${list(o)}.`);
  }
  return out.length ? sentences(...out) : null;
}

/** Where to get a search plugin's key and its free-tier line (its manifest's search.key), or null. @param {{ search?: any }} pkg @returns {{ text: string, url: string } | null} */
export function searchKeyInfo(pkg) {
  const k = pkg.search?.key;
  return k && (k.url || k.note) ? { text: String(k.note ?? ''), url: String(k.url ?? '') } : null;
}

/**
 * What a package needs, in words, and whether it can be had, as far as the phone knows (spec §5.3): a third party's must be installed already; annai's own that
 * isn't here, or is too old, comes with it from annai's catalog, unless the user turned it off; the catalog is asked at the Install tap alone (installWith, which then says what can't be had).
 * @param {any} ctx @param {{ id: string, name: string, requires?: import('../../core/packages.js').Requirement[] }} pkg @returns {Promise<{ text: string, ok: boolean }>}
 */
export async function needsOf(ctx, pkg) {
  const requires = (pkg.requires ?? []).filter((r) => r.id !== pkg.id);
  if (!requires.length) return { text: '', ok: true };
  const state = await ctx.plugins.installed();
  const coming = requires.filter(({ id, version }) => OFFICIAL_IDS.includes(id) && !satisfies(String(state[id]?.version), version) && state[id]?.enabled !== false);
  try {
    await checkRequires(ctx.plugins, requires.filter((r) => !coming.includes(r)), [], { who: pkg.name, except: pkg.id });
  } catch (e) {
    return { ok: false, text: message(e) };
  }
  const each = requires.map((r) => (coming.includes(r) ? t`${officialName(r.id, r.id)} (from annai, installed with it)` : t`${state[r.id]?.name ?? r.id} (installed)`));
  return { ok: true, text: t`It needs: ${semicolons(each)}.` };
}

/** A provider's abilities' kinds, in words. @type {Record<string, string>} */
const ABILITY_WORDS = { chat: t`chat`, transcription: t`transcription`, voice: t`voice`, realtime: t`live voice` };
/** A provider's abilities in words: "chat, transcription and voice". @param {any} desc */
export function abilityWords(desc) {
  const kinds = [...new Set(Object.values(desc?.abilities ?? {}).map((/** @type {any} */ a) => String(a?.kind)))];
  return list(kinds.map((k) => ABILITY_WORDS[k] ?? k)) || t`nothing yet`;
}

/**
 * Where a package came from: its address as annai keeps it, with «key» for each key in it and without its
 * scheme; or none, for one from a file or annai, or an address that can't be read.
 * @param {{ source?: string, url?: string, file?: string }} from @returns {string | null}
 */
export function sourceHost(from) {
  if (from?.source !== 'url' || !from.url) return null;
  let kept = '';
  try {
    kept = addressParts(from.url).shown.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  } catch {
    return null;
  }
  try {
    return decodeURI(kept);
  } catch {
    return kept; // keep the escapes
  }
}

/** Where a package came from, as its kind of place: an address, a file (by name), or annai. @param {{ source?: string, url?: string, file?: string }} from */
function placeOf(from) {
  const host = sourceHost(from);
  if (host) return { kind: 'host', value: host };
  if (from?.source === 'url' && from.url) return { kind: 'address', value: '' };
  if (from?.source === 'file') return from.file ? { kind: 'named file', value: from.file } : { kind: 'file', value: '' };
  return { kind: 'annai', value: '' };
}

/** Where a package came from, in words. @param {{ source?: string, url?: string, file?: string }} from */
export function sourceLine(from) {
  const { kind, value } = placeOf(from);
  if (kind === 'host') return t`From ${value}`;
  if (kind === 'address') return t`From an address`;
  if (kind === 'named file') return t`From a file: ${value}`;
  return kind === 'file' ? t`From a file` : t`From annai`;
}

/** Whether two packages came from one place: one address (its keys aside), or files. @param {any} a @param {any} b */
const samePlace = (a, b) => a?.source === b?.source && (b?.source !== 'url' || sourceHost(a) === sourceHost(b));

/**
 * Installing over the installed package of its id: an update from where it came, or one from another place. made: the providers made from it, by name.
 * @param {{ version: string, from: { source?: string, url?: string, file?: string } }} previous @param {{ source?: string, url?: string, file?: string }} from @param {string[]} [made]
 */
export function overLine(previous, from, made = []) {
  const v = previous.version;
  if (samePlace(previous.from, from)) return t`Version ${v} is installed now. Installing replaces it.`;
  const { kind, value } = placeOf(previous.from);
  // Where it came from, as a value: its address, an address, a file (by name), or annai.
  const place = kind === 'host' ? value : kind === 'address' ? t`an address` : kind === 'named file' ? t`a file: ${value}` : kind === 'file' ? tc('installed from')`a file` : /* en */ 'annai';
  return sentences(t`Version ${v} is installed now, from ${place}, not where this one comes from.`,
    t`If you keep them, its settings, keys and your choices under Names go to this one; installing fresh removes them.`,
    made.length ? plural(made.length, 'Installing fresh also removes {0}, with its key and models.', 'Installing fresh also removes {0}, with their keys and models.', list(made)) : '');
}

/** A named thing in words, "the tool weather", "how Shiori looks": a noun with its name, which the sentences about names hold as a value. */
const KIND_WORDS = /** @type {Record<string, (name: string) => string>} */ ({
  tool: (n) => t`the tool ${n}`, 'endpoint-type': (n) => t`the protocol ${n}`, 'storage-type': (n) => t`the kind of backup place ${n}`, skill: (n) => t`the skill ${n}`,
  personality: (n) => t`the personality ${n}`, 'ui:card-type': (n) => t`the card type ${n}`, search: (n) => t`the search provider ${n}`,
});
const COMPONENT_WORDS = /** @type {Record<string, string>} */ ({ avatar: t`how Shiori looks`, dock: t`the dock`, 'now-card': t`the top of today's itinerary`, 'plan-row': t`how the itinerary's rows look` });
/** @param {string} kind @param {string} name */
export const thingWords = (kind, name) => (kind === 'ui:component' ? COMPONENT_WORDS[name] ?? t`the part ${name}` : KIND_WORDS[kind]?.(name) ?? `${kind} ${name}`);
/** Who owns a name: annai, a built-in's or official plugin's name, else a name from a manifest, with its id. @param {any[]} rows describe()'s @param {string} id */
export function ownerName(rows, id) {
  const r = id === 'annai' ? null : rows.find((x) => x.id === id);
  return !r ? id : r.builtin || r.source === 'official' || r.lookalike ? r.name : `${r.name} (${id})`;
}

/** What a package's replaces would replace now, and the user may choose. @param {any} ctx @param {{ id: string, replaces?: string[] }} pkg @returns {{ kind: string, name: string, owner: string }[]} */
export function replacing(ctx, pkg) {
  return (pkg.replaces ?? []).flatMap((name) => Object.keys(NAMED).map((kind) => ({ kind, name, owner: ctx.registry.owner(kind, name)?.pluginId })))
    .filter((r) => r.owner && r.owner !== pkg.id && ctx.registry.choosable(r.kind, r.name));
}

/** The card that says annai must start again to run new code. @param {any} ctx @param {string} name */
export function restartCard(ctx, name) {
  ctx.notices.card({
    title: t`Restart annai to run the new version of ${name}.`, body: t`The browser keeps the old code until annai starts again.`,
    actions: [{ label: t`Restart annai`, primary: true, run: () => ctx.updates.restart() }], // after Shiori's turn (Updates.restart)
  });
}

/**
 * Runs what turns a plugin off or removes it (and goes where the screen goes next); then, where a third party's code had run (PluginHost.outlives)
 * and the plugin no longer runs, annai restarts by itself, after Shiori's turn (Updates.restart): only that ends its code.
 * @param {any} ctx @param {string} id @param {() => Promise<unknown>} work
 */
export async function ending(ctx, id, work) {
  const ran = ctx.plugins.outlives(id);
  await work();
  if (ran && !ctx.plugins.active.has(id)) ctx.updates.restart();
}

/**
 * What a package is, its version and who made it, in a line: "A model provider · has code · version 1.2.0 · by Tides Co".
 * @param {{ builtin?: boolean, kind?: string, provider?: any, code?: boolean, shownVersion?: string, author?: string }} p a package, or an installed one's row
 */
export function packageLine(p) {
  const what = p.builtin ? t`Built into annai` : p.kind === 'skill' ? t`A skill` : p.provider ? (p.code ? t`A model provider · has code` : t`A model provider · data only`)
    : p.code ? t`A plugin` : t`A package without code`;
  return [what, p.shownVersion ? t`version ${p.shownVersion}` : null, p.author ? t`by ${p.author}` : null].filter(Boolean).join(' · ');
}

/**
 * The install screen (spec §5.1): what the package is, where it came from, what it brings
 * and may do, before anything is stored.
 * @param {any} ctx
 */
export async function renderPluginInstall(ctx) {
  const p = pendingPackage();
  // Back to the Add screen it was picked on, where installing from a file or an address starts.
  const to = p?.back ?? '#/add';
  const back = h('p', { class: 'crumbs' }, crumb(to, t`Add`));
  if (!p) {
    const again = t`Go back to Add.`;
    return h('div', { class: 'screen' }, back, h('h1', { class: 'title', text: t`Nothing to install` }),
      h('p', {}, ...linkIn(sentences(t`There's nothing to install.`, again), h('a', { href: to, text: again }))));
  }
  const { pkg, from } = p;
  // Its description and notes in the screens' language where it has them; its name as written, in every language (decision 10).
  const words = wordsOf(pkg.manifest, (f) => pkg.files.get(f));
  const shownIn = otherLang(words.lang);
  const keyInfo = searchKeyInfo(words.manifest);
  const line = packageLine(pkg);
  const home = safeHref(String(pkg.homepage ?? ''));
  const needs = await needsOf(ctx, pkg);
  // A package from elsewhere can't take the name of annai's own plugin: as far as the phone knows (no catalog), as the screen would wait for a link that doesn't
  // answer; the tap asks annai's catalog.
  const taken = await checkPackageId(ctx.plugins, pkg.id, from?.source, { catalog: [] }).then(() => null, (e) => message(e));
  // Over one from another place: keep what it keeps, or start fresh.
  const elsewhere = Boolean(pkg.previous && !samePlace(pkg.previous.from, from));
  // What it replaces is chosen here, by a tap; over one from another place the taps choose the other thing, and the names keep their owners.
  const rows = await ctx.plugins.describe();
  const mine = elsewhere ? [] : replacing(ctx, pkg);
  const owners = [...new Set(mine.map((s) => s.owner))];
  // Fresh takes the providers made from it too, as Remove does: said by name.
  const made = elsewhere ? Object.values((await readConfig(ctx.plugins.ws)).providers).filter((x) => x.plugin === pkg.id).map((x) => providerOf(x).name) : [];
  // Code that isn't annai's own (here, from a file or an address): what it can do with the keys saved now, by name.
  const risk = pkg.code ? keysRisk(await keyNames(ctx.plugins)) : null;
  // Those providers may keep turns at the provider, which fresh deletes first where it can: said as Remove says it.
  const kept = made.length ? h('p', { class: 'sub' }) : null;
  if (kept) warnKept(ctx, kept, { plugin: pkg.id });
  /** @type {[string, { use?: typeof mine, fresh?: boolean }][]} */
  // With the risk said, every way to install says "anyway": "Install anyway, keep its settings and keys", "Install fresh anyway".
  const picks = elsewhere ? [[risk ? t`Install anyway, keep its settings and keys` : t`Install, keep its settings and keys`, {}], [risk ? t`Install fresh anyway` : t`Install fresh`, { fresh: true }]]
    : mine.length ? [[risk ? t`Install anyway and use it` : t`Install and use it`, { use: mine }],
      [owners.join() === 'annai' ? (risk ? t`Install anyway, keep annai's` : t`Install, keep annai's`) : (risk ? t`Install anyway, keep what's used now` : t`Install, keep what's used now`), {}]]
      : [[risk ? t`Install anyway` : t`Install`, {}]];
  const cancel = h('button', { class: 'btn', type: 'button', onclick: () => { setPendingPackage(null); ctx.go(to); } }, t`Cancel`);
  /** @type {HTMLButtonElement[]} */
  const buttons = picks.map(([label, o], i) => h('button', {
    class: i ? 'btn' : /* en */ 'btn pri', type: 'button', disabled: !needs.ok || Boolean(taken),
    // Said on the button, as the tap asks annai's catalog and may fetch what the package needs: on a link that doesn't answer, up to 20 s (answer.js).
    // Cancel is off with the rest until it has: it would not stop the install.
    onclick: async () => {
      buttons[i].textContent = t`Installing…`;
      await installPending(ctx, [...buttons, /** @type {HTMLButtonElement} */ (cancel)], { ...o, p });
      buttons[i].textContent = label;
    },
  }, /** @type {string} */ (label)));
  return h('div', { class: 'screen plugin-install' }, back,
    h('h1', { class: 'title', text: t`Install ${pkg.name}?` }),
    h('p', { class: 'sub', text: line }),
    home ? h('p', {}, h('a', { href: home, target: '_blank', rel: 'noopener noreferrer', text: home })) : null,
    words.manifest.description ? h('p', { text: words.manifest.description, lang: shownIn }) : null,
    // A translation left out (fail working): its developer's words, one line each.
    ...(pkg.left ?? []).map((l) => h('p', { class: 'sub', lang: 'en', text: /* en */ `A translation is left out: ${l.why}.` })),
    h('p', { class: 'sub', text: sourceLine(from) }),
    taken ? h('p', { class: 'error', role: 'alert', text: taken }) : null,
    h('section', { class: 'panel', 'aria-label': t`What it brings` },
      h('h2', { class: 'section', text: t`What it brings` }),
      h('ul', { class: 'brings' }, ...whatItBrings(pkg).map((w) => h('li', { text: w }))),
      needs.text ? h('p', { class: needs.ok ? 'sub' : 'error', text: needs.text }) : null),
    mine.length ? h('section', { class: 'panel', 'aria-label': t`What it replaces` },
      h('h2', { class: 'section', text: t`What it replaces` }),
      h('ul', { class: 'brings' }, ...mine.map((s) => h('li', { text: t`It replaces ${thingWords(s.kind, s.name)} from ${ownerName(rows, s.owner)}.` })))) : null,
    pkg.code
      ? h('div', { class: 'risk-note', role: 'note' }, h('p', { text: FULL_ACCESS }), risk ? h('p', { text: risk }) : null, h('p', { text: t`Only install it if you trust where it came from.` }), keysNote(pkg) ? h('p', { text: keysNote(pkg) }) : null)
      : pkg.provider
        // A provider's own note, in place of the skill note: what it can't do, and where keys go.
        ? h('div', { class: 'skill-note', role: 'note' }, h('p', { text: t`It can't run anything: it is data that tells annai how to reach a model provider.` }), h('p', { text: keysNote(pkg) }))
        : h('p', { class: 'skill-note', text: t`A skill is instructions for Shiori: she reads them when they fit what you ask, and follows what they say, so install skills you trust. annai never runs anything in it.` }),
    // A search plugin's free-tier line is its own words (L7's); the link is annai's.
    keyInfo ? h('p', { class: 'sub' }, h('span', { text: keyInfo.text, lang: shownIn }), ' ', keyInfo.url ? webLink(keyInfo.url, [t`Get a key`]) : null) : null,
    pkg.previous ? h('p', { class: elsewhere ? 'risk-note' : 'sub', text: overLine(pkg.previous, from, made) }) : null,
    kept,
    // What a new version adds is said on its own, so nothing new slips in with an update.
    pkg.previous && addsAnything(pkg.previous.added) ? h('section', { class: 'panel', 'aria-label': t`New in this version` },
      h('h2', { class: 'section', text: t`New in this version` }),
      h('ul', { class: 'brings' }, ...whatItBrings(pkg.previous.added).map((w) => h('li', { text: w })))) : null,
    h('div', { class: 'acts' }, ...buttons, cancel));
}

/**
 * Installs the package on screen, then starts it; each step that fails says so. use: the names it replaces that the
 * user chose it for; fresh: what the installed one keeps goes with the install, in its one write. Both before it starts. p: the package the
 * screen drew, as another can be waiting by the tap.
 * @param {any} ctx @param {HTMLButtonElement[]} buttons @param {{ use?: { kind: string, name: string }[], fresh?: boolean, p?: import('../plugin-pending.js').PendingPackage | null }} o
 */
export async function installPending(ctx, buttons, { use = [], fresh = false, p = pendingPackage() }) {
  if (!p) return;
  const { pkg } = p;
  buttons.forEach((b) => { b.disabled = true; });
  try {
    const from = { ...p.from, fresh };
    // What it needs (annai's own, from its catalog) may be code too.
    if (pkg.code || pkg.requires?.length) await serviceFirst(ctx);
    // With what it requires, all or nothing (spec §5.3); over an installed package, its own start is the tail's below.
    const install = async () => {
      if (pkg.requires?.length) return void await installWith(ctx.plugins, p.files, from, { tap: true });
      await checkPackageId(ctx.plugins, pkg.id, p.from?.source);
      await ctx.plugins.install(p.files, from);
    };
    await (fresh && ctx.llm ? ctx.llm.startingFresh(pkg.id, install) : install());
    for (const s of use) await ctx.plugins.choose(s.kind, s.name, pkg.id);
  } catch (e) {
    if (!explainStorageFull(ctx, e)) ctx.notices.card({ tone: 'warn', title: t`${pkg.name} wasn't installed`, body: message(e), errors: [e] });
    buttons.forEach((b) => { b.disabled = false; });
    return;
  }
  if (pendingPackage() === p) setPendingPackage(null);
  const how = await startUpdated(ctx.plugins, pkg.id, pkg.requires);
  // A new version of one that is off stays off, and its code doesn't run.
  if (how === 'started' && (await ctx.plugins.installed())[pkg.id]?.enabled === false) ctx.notices.toast(t`Updated ${pkg.name}. It stays off.`);
  else installedSaid(ctx, pkg.name, how);
  ctx.go('#/plugins');
}

/** What an install's start came to, said: the restart card, the card for one that didn't start, or the toast. @param {any} ctx @param {string} name @param {Awaited<ReturnType<typeof startUpdated>>} how */
export function installedSaid(ctx, name, how) {
  if (how === 'restart') restartCard(ctx, name);
  else if (how !== 'started') unstartedCard(ctx, t`${name} was installed, but it didn't start`, how.startFailed);
  else ctx.notices.toast(t`Installed ${name}.`);
}

/** @param {any} ctx @param {string} title @param {unknown} e what its start threw, once written */
export const unstartedCard = (ctx, title, e) => ctx.notices.card({ tone: 'warn', title, body: sentences(message(e), t`You can turn it on or off, or remove it, in Settings → Plugins.`), errors: [e] });

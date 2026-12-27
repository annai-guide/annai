import { officialUpdates, updateOfficial, officialName, fetchTranslations } from '../core/llm/official.js';
import { addressUpdates, updateFromAddress } from '../core/package-updates.js';
import { addsAnything } from '../core/packages.js';
import { satisfies } from '../core/requires.js';
import { whatItBrings, FULL_ACCESS, keyNames, keysRisk, semicolons, sourceHost, unstartedCard } from './screens/plugin-install.js';
import { t, messageOf } from './dom.js';
import { list, sentences, asSentence } from './format.js';

/**
 * Plugin updates (spec §5.3): annai's own, from its catalog, and packages installed from an address,
 * from there. Offered on one card, in Settings → Updates and in Settings → Plugins; nothing changes until the user taps Update.
 * @typedef {{ fetch?: (url: string, init?: RequestInit) => Promise<Response>, base?: string,
 *   addressFetch?: (url: string, init?: RequestInit) => Promise<Response>, applied?: () => void, next?: () => string }} Env
 *   fetch: for annai's own catalog and files; addressFetch: for addresses (traced, in the app); applied: after Update ran;
 *   next: the language the next start opens in (nextScreens), whose words a check keeps
 * @typedef {Env & { reload: () => unknown }} Applying reload: annai's one restart (Updates.restart), for Restart now
 * @typedef {{ id: string, name: string, installed: string, available: string, entry?: any, url?: string, changed?: boolean,
 *   added?: import('../core/packages.js').Added, agreed?: boolean, from?: string }} Update
 *   added: what an update from an address brings that the installed package didn't; agreed: the user said yes to it;
 *   from: the fingerprint of the install it was found against
 */

/** What the last checks found, by host, then by id: Settings → Updates and → Plugins show it without asking again. @type {WeakMap<any, Map<string, Update>>} */
const found = new WeakMap();
/** @param {any} host @returns {Map<string, Update>} */
const knownOf = (host) => {
  let m = found.get(host);
  if (!m) found.set(host, (m = new Map()));
  return m;
};

/**
 * Checks the kinds asked for (both by default), and keeps what each found. One rule keeps what an earlier check found: a source that
 * wasn't asked, or gave no result, keeps its offers, and each failure is said in failed. So annai's catalog that can't be loaded keeps the
 * offers of annai's own plugins, and an address that can't be checked, for any reason (addressUpdates), keeps its package's: a browser
 * can't tell a site that answered 404 without the headers that let web apps read it from a site it can't reach, and an Update tap on it
 * says the same as the check. One that is now another package was checked, and its offer goes.
 * An offer stands only while its install does: each carries the fingerprint of the install it was found against (from), and
 * knownUpdates shows it while the installed record has that fingerprint. So a plugin installed again, from its address or as annai's own
 * copy, by Update or any other way, or while a check ran, is not offered again by an offer that was found before.
 * Checking annai's own also brings their words in the screens' language, and the next start's, to the catalog's (fetchTranslations),
 * which is never an update and never fails. The two kinds are asked side by side, each request ending by its server's silence
 * (answer.js), so one that goes quiet never holds the other.
 * @param {any} host @param {Env} [env] @param {{ official?: boolean, address?: boolean }} [kinds]
 * @returns {Promise<{ found: Update[], failed: string[] }>} found: every update known now, of both kinds
 */
export async function checkPlugins(host, env = {}, { official = true, address = true } = {}) {
  /** What each kind couldn't check, annai's own first. @type {string[]} */
  const failedOfficial = [];
  /** @type {string[]} */
  const failedAddress = [];
  const known = knownOf(host);
  /** @param {boolean} url @param {Update[]} list @param {Set<string>} [unchecked] the ones that couldn't be checked: what was found for them before stays */
  const keep = (url, list, unchecked = new Set()) => {
    for (const [id, u] of known) if (Boolean(u.url) === url && !unchecked.has(id)) known.delete(id);
    for (const u of list) known.set(u.id, u);
  };
  await Promise.all([
    official && (async () => {
      const now = await officialUpdates(host, env).catch((e) => { failedOfficial.push(messageOf(e)); return null; });
      // One with an update waiting keeps the words it has: they match its version, and the update brings the new one's (updateOfficial).
      if (now) await fetchTranslations(host, { fetch: env.fetch, base: env.base, skip: now.map((u) => u.id), next: env.next?.() });
      if (now) keep(false, now);
    })(),
    address && (async () => {
      /** @type {Set<string>} */
      const unchecked = new Set();
      const now = await addressUpdates(host, { fetch: env.addressFetch ?? ((url, init) => fetch(url, init)), failed: failedAddress, unchecked }).catch(() => null);
      if (now) keep(true, now, unchecked);
    })(),
  ]);
  return { found: await knownUpdates(host), failed: [...failedOfficial, ...failedAddress] };
}

/** The updates the last checks found, for plugins still installed as they were (their fingerprint is the one an offer was found against), in the order they were installed. @param {any} host @returns {Promise<Update[]>} */
export async function knownUpdates(host) {
  const state = await host.installed();
  const known = knownOf(host);
  return Object.keys(state).flatMap((id) => known.get(id) ?? []).filter((u) => state[u.id]?.source === (u.url ? 'url' : 'official') && state[u.id]?.fingerprint === u.from);
}

/** An update's plugin by name: annai's own in the screens' words, one from an address as it is installed. @param {{ id: string, name: string, url?: string }} u */
const nameOf = (u) => (u.url ? u.name : officialName(u.id, u.name));
/** The same where it is offered or asked about: one from an address always says that address. @param {{ id: string, name: string, url?: string }} u */
export const offeredName = (u) => (u.url ? `${u.name} (${sourceHost({ source: 'url', url: u.url }) ?? u.url})` : nameOf(u));

/** "Tides 1.0.0 → 1.1.0", or "tide-pools (changed)" when only its files did. @param {Update} u */
export function offerWords(u) {
  const changed = u.changed || u.installed === u.available;
  u = { ...u, name: offeredName(u) };
  if (addsAnything(u.added)) return changed ? t`${u.name} (changed) (brings something new: you'll be asked first)` : t`${u.name} ${u.installed} → ${u.available} (brings something new: you'll be asked first)`;
  return changed ? t`${u.name} (changed)` : t`${u.name} ${u.installed} → ${u.available}`;
}

/**
 * The card that offers updates; nothing changes until Update, which applies the offers that stand as it is tapped (knownUpdates): the card may have been up for
 * days, and what it was drawn with may since have been removed, updated from its own page or found newer.
 * @param {{ plugins: any, notices: any }} ctx @param {Update[]} updates @param {Applying} env @returns {() => void} dismiss
 */
export function offerCard(ctx, updates, env) {
  return ctx.notices.card({
    title: t`Plugin updates are ready`,
    body: sentences(t`New versions: ${list(updates.map(offerWords), 'plain')}.`, t`Nothing changes until you update. An updated plugin that is running now is off until annai restarts.`),
    actions: [{ label: t`Update`, primary: true, run: async () => { applyUpdates(ctx, (await knownUpdates(ctx.plugins)).filter((u) => updates.some((x) => x.id === u.id)), env); } }],
  });
}

/**
 * Installs the updates the user accepted, and says what happened: done, done after a restart, done but
 * not started, or which ones failed and why.
 * @param {{ plugins: any, notices: any }} ctx @param {Update[]} updates @param {Applying} env @returns {Promise<number>} how many were installed
 */
export async function applyUpdates(ctx, updates, env) {
  /** @type {string[]} the ones that are off until annai restarts */
  const waiting = [];
  /** @type {string[]} */
  const failed = [];
  /** @type {unknown[]} the errors in failed */
  const errors = [];
  let applied = 0;
  let unstarted = 0;
  // Those that require a newer major than the one installed go first: each downloads itself and what it requires before writing either, so a
  // connection lost after a protocol's next major doesn't leave every provider of it needing the old one. The rest keep their order: a
  // provider written under the protocol that still runs counts as started, and the restart card would leave it out.
  const needs = (/** @type {Update} */ u) => (u.entry?.requires?.some((/** @type {any} */ r) => updates.some((x) => x.id === r.id && !satisfies(x.installed, r.version))) ? 1 : 0);
  for (const u of [...updates].sort((a, b) => needs(b) - needs(a))) {
    // Official plugins are annai's own, checked against its catalog's hashes: they update as they are (ruling).
    if (u.url && addsAnything(u.added) && !u.agreed) {
      await askFirst(ctx, u, env);
      continue;
    }
    try {
      const how = u.url
        ? await updateFromAddress(ctx.plugins, u.id, { fetch: env.addressFetch ?? ((url, init) => fetch(url, init)), official: { fetch: env.fetch, base: env.base }, ...(u.agreed ? { agreed: u.added } : {}) })
        : await updateOfficial(ctx.plugins, u.entry, env);
      applied++;
      knownOf(ctx.plugins).delete(u.id);
      if (how === 'restart') waiting.push(nameOf(u));
      else if (how !== 'started') {
        unstarted++;
        unstartedCard(ctx, t`${nameOf(u)} was updated, but it didn't start`, how.startFailed);
      }
    } catch (e) {
      // A line each, ended here as it may be the last (sentences() ends the others); with no words, a sentence of its own.
      const why = messageOf(e);
      failed.push(why.trim() ? asSentence(t`${nameOf(u)}: ${why}`) : t`${nameOf(u)} failed with an unknown error.`);
      errors.push(e);
    }
  }
  if (failed.length) ctx.notices.card({ tone: 'warn', title: t`Some plugins weren't updated`, body: sentences(...failed), errors });
  if (waiting.length) {
    ctx.notices.card({
      tone: 'warn',
      title: t`Restart annai to use the new versions`,
      body: sentences(t`The update is installed and runs the next time annai starts.`, t`Until then, ${list(waiting)} can't be used.`),
      actions: [{ label: t`Restart now`, primary: true, run: () => { env.reload(); } }],
    });
  } else if (!failed.length && applied > unstarted) {
    ctx.notices.toast(t`Plugins updated.`);
  }
  env.applied?.();
  return applied;
}

/**
 * An update from an address that brings something new asks first, listing it; new code asks with the
 * install screen's full-trust words, first, as a card shows its first lines (notices.js). Nothing changes until Update.
 * @param {{ plugins: any, notices: any }} ctx @param {Update} u @param {Applying} env
 */
async function askFirst(ctx, u, env) {
  const added = /** @type {import('../core/packages.js').Added} */ (u.added);
  // New code from an address, not annai's: what it can do with the keys saved now, by name.
  const risk = added.code ? keysRisk(await keyNames(ctx.plugins).catch(() => [])) : '';
  ctx.notices.card({
    tone: added.code ? 'risk' : 'warn', whole: true,
    title: t`${offeredName(u)} ${u.available} brings something new`,
    body: sentences(added.code ? FULL_ACCESS : '', risk, t`New in this version: ${semicolons(whatItBrings(added))}`, added.code ? t`Only update if you trust where it came from.` : '',
      t`Nothing changes until you tap Update.`),
    actions: [
      { label: added.code ? t`Update anyway` : t`Update`, primary: true, run: () => applyUpdates(ctx, [{ ...u, agreed: true }], env) },
      { label: t`Not now`, run: () => {} },
    ],
  });
}

import { headerKey } from '../agent/net.js';

/**
 * The extra headers the user types for a provider often carry a credential, so their values are kept as its key is (spec §9.9), in a secret of the
 * provider's; its record in the settings keeps each name, with ''. config.js puts the two together as it reads the records and parts them as it writes one.
 * @typedef {import('./config.js').ProviderRecord} ProviderRecord
 */

/** Headers that say who asks, never a credential, so the record keeps them whole and a backup without keys brings them back: the organization and project
 * a request counts for, and the address and name of the app. Any other header may hold a key, whatever its name. */
const PLAIN = /^(?:openai-organization|openai-project|http-referer|x-title)$/i;

/** @param {ProviderRecord} rec @param {Record<string, string>} headers */
const withHeaders = (rec, headers) => ({ ...rec, user: { ...rec.user, headers: { ...rec.user.headers, ...headers } } });

/** The record as the settings keep it, and what its secret holds; kept null: nothing. @param {ProviderRecord} rec @returns {{ rec: ProviderRecord, kept: Record<string, string> | null }} */
export function parted(rec) {
  const typed = Object.entries(rec.user.headers ?? {}).filter(([name, value]) => value && !PLAIN.test(name));
  if (!typed.length) return { rec, kept: null };
  return { rec: withHeaders(rec, Object.fromEntries(typed.map(([name]) => [name, '']))), kept: /** @type {Record<string, string>} */ (Object.fromEntries(typed)) };
}

/** Whether a record from the settings lacks a value its secret may hold. @param {ProviderRecord} rec */
export const lacks = (rec) => Object.values(rec.user.headers ?? {}).includes('');

/** A record from the settings with its secret's values back; what the secret lacks stays ''. @param {ProviderRecord} rec @param {Record<string, string> | null | undefined} kept */
export function joined(rec, kept) {
  const back = Object.entries(rec.user.headers ?? {}).flatMap(([name, value]) => (value === '' && kept && Object.hasOwn(kept, name) ? [[name, kept[name]]] : []));
  return back.length ? withHeaders(rec, Object.fromEntries(back)) : rec;
}

/**
 * Tells the trace what an ability's requests carry that it never shows: the key, and each header's value that may be one (net.js), but the plain ones'.
 * A server says an Authorization's token back without its scheme, so the token is what is blanked.
 * @param {{ secret: (key: string, min?: number) => void } | null | undefined} trace @param {{ headers?: Record<string, string> }} endpoint @param {string | null} key
 */
export function learnSecrets(trace, endpoint, key) {
  if (key) trace?.secret(key);
  for (const [name, value] of Object.entries(endpoint.headers ?? {})) {
    const token = PLAIN.test(name) ? '' : headerKey(name, value);
    if (token) trace?.secret(token);
  }
}

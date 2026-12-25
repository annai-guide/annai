import { addressParts, fullAddress, KEY_BLANK } from '../address.js';
import { CREDENTIAL } from '../agent/net.js';

/**
 * What the user types of a provider's connection besides its key (spec §9.9): the values of its extra headers, and any part of an address that may be
 * a key (address.js, as for MCP servers). They are kept as the key is, in a secret of the provider's; its record in the settings keeps the header's
 * name with '' and the address with «key». config.js joins the two as it reads the records and parts them as it writes one, so nothing else sees
 * halves. After a backup without keys comes onto another phone, the record says which are missing.
 * @typedef {import('./config.js').ProviderRecord} ProviderRecord
 * @typedef {{ headers?: Record<string, string>, addresses?: Record<string, string[]> }} Kept  addresses: each address's keys, by the address as the record has it
 */

/** Headers that say who asks, never a credential, so the record keeps them whole and a backup without keys brings them back: the organization and project
 * a request counts for, and the address and name of the app. Any other header may hold a key, whatever its name. */
const PLAIN = new Set(['openai-organization', 'openai-project', 'http-referer', 'x-title']);
/** An Authorization value's scheme: a server says the token alone back. */
const SCHEME = /^(?:Bearer|Basic)\s+/i;
/** @param {string} header its name */
const plain = (header) => PLAIN.has(header.toLowerCase());

/** An address's parts as address.js reads them; no keys in one that doesn't parse. @param {string} url */
function partsOf(url) {
  try {
    return addressParts(url);
  } catch {
    return { shown: url, keys: [] };
  }
}

/** The record with each address and each header of the user's layer as these say. @param {ProviderRecord} rec @param {(url: string) => string} address @param {(name: string, value: string) => string} header @returns {ProviderRecord} */
function each(rec, address, header) {
  const at = (/** @type {any} */ v) => (typeof v?.baseUrl === 'string' ? { ...v, baseUrl: address(v.baseUrl) } : v);
  const map = (/** @type {Record<string, any>} */ o, /** @type {(k: string, v: any) => any} */ fn) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fn(k, v)]));
  const user = at(rec.user);
  return { ...rec, user: { ...user, ...(user.headers ? { headers: map(user.headers, (k, v) => (typeof v === 'string' ? header(k, v) : v)) } : {}), ...(user.abilities ? { abilities: map(user.abilities, (_, a) => at(a)) } : {}) } };
}

/** The record as the settings keep it, and what its secret holds; kept null: nothing. @param {ProviderRecord} rec @returns {{ rec: ProviderRecord, kept: Kept | null }} */
export function parted(rec) {
  /** @type {[string, string[]][]} */
  const addresses = [];
  /** @type {[string, string][]} */
  const headers = [];
  const out = each(rec, (url) => {
    const { shown, keys } = partsOf(url);
    if (!keys.length) return url;
    addresses.push([shown, keys]);
    return shown;
  }, (name, value) => {
    if (!value || plain(name)) return value;
    headers.push([name, value]);
    return '';
  });
  const kept = { ...(headers.length ? { headers: Object.fromEntries(headers) } : {}), ...(addresses.length ? { addresses: Object.fromEntries(addresses) } : {}) };
  return { rec: out, kept: headers.length || addresses.length ? kept : null };
}

/** What a secret holds as words to blank: each address's keys, and each header's value without its scheme, from the length annai's blanking starts at (net.js). @param {Kept | null} kept @returns {string[]} */
export const wordsOf = (kept) => [...Object.values(kept?.addresses ?? {}).flat(), ...Object.values(kept?.headers ?? {}).map((v) => v.replace(SCHEME, ''))].filter((w) => w.length >= 8);

/** Whether a record from the settings lacks something its secret may hold. @param {ProviderRecord} rec */
export function lacks(rec) {
  let some = false;
  each(rec, (url) => { some ||= url.includes(KEY_BLANK); return url; }, (_, value) => { some ||= value === ''; return value; });
  return some;
}

/** A record from the settings with what its secret holds back in its places; what the secret lacks stays as the record says. @param {ProviderRecord} rec @param {Kept | null | undefined} kept */
export function joined(rec, kept) {
  const { headers = {}, addresses = {} } = kept ?? {};
  return each(rec, (url) => (Object.hasOwn(addresses, url) ? fullAddress(url, addresses[url]) : url), (name, value) => (value === '' && Object.hasOwn(headers, name) ? headers[name] : value));
}

/**
 * Tells the trace what an ability's requests carry that it never shows: the key, the parts of the address that may be keys, and every header's value but
 * the plain ones'. Values under a credential's name count from 4 characters, others from 8, as an address's query values do (trace.js).
 * @param {{ secret: (key: string, min?: number) => void } | null | undefined} trace @param {{ baseUrl: string, headers?: Record<string, string> }} endpoint @param {string | null} key
 */
export function learnSecrets(trace, endpoint, key) {
  if (!trace) return;
  if (key) trace.secret(key);
  for (const k of partsOf(endpoint.baseUrl).keys) trace.secret(k);
  for (const [name, value] of Object.entries(endpoint.headers ?? {})) {
    if (!plain(name)) trace.secret(String(value).replace(SCHEME, ''), CREDENTIAL.test(name) ? 4 : 8);
  }
}

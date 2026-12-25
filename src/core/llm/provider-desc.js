import { validate } from '../schema.js';
import { pricesProblem } from './cost.js';
import { t } from '../l10n.js';

/**
 * A provider description (spec §5.2, §9.1): what a provider plugin's annai-plugin.json says of one
 * provider, as data. One address and one key, and its abilities: chat, transcription, voice and realtime voice
 * (a live session), each through a protocol plugin's endpoint type, with the models annai knows and the roles it suggests.
 * @typedef {import('./config.js').ModelValues} ModelValues
 * @typedef {{ kind: 'chat' | 'transcription' | 'voice' | 'realtime', type: string, name?: string, on?: boolean, baseUrl?: string,
 *   tunables?: Record<string, any>, extraBody?: Record<string, any>, note?: string, noWindowNote?: string, modelDefaults?: ModelValues,
 *   models?: (ModelValues & { providerId: string })[] }} AbilityDesc
 *   on: whether it starts switched on (default true); baseUrl: its own address, else the provider's;
 *   noWindowNote: shown only while one of its models has no context window (one from before its list gave them);
 *   modelDefaults: what a model added by id or from a list starts with
 * @typedef {{ baseUrl: string, key: 'required' | 'optional' | 'none', keyHeader?: string, keyUrl?: string, note?: string,
 *   headers?: Record<string, string>, local?: boolean, serverNote?: boolean, freeTier?: boolean | string, abilities: Record<string, AbilityDesc>,
 *   roles?: Record<string, Record<string, string[]>> }} ProviderDesc
 *   key none: no key field; keyHeader: the key goes in this header, not the protocol's way; roles: "recommended" | "free" → role → provider model ids;
 *   serverNote: its page says what reaching a server you run takes (local providers' do anyway); freeTier: its keys may be on a free tier, which the user marks (its calls then cost nothing); a string names who doesn't charge (else the plugin's name)
 */

export const ABILITY_KINDS = Object.freeze(['chat', 'transcription', 'voice', 'realtime']);
/** A plugin's kind in the catalog and on the Plugins page (spec §16.2). */
export const CATEGORIES = Object.freeze(['providers', 'speech', 'backup', 'tools', 'skills', 'developer']);
/** Which abilities' models each role takes. @type {Readonly<Record<string, readonly string[]>>} */
export const ROLE_KINDS = Object.freeze({
  main: ['chat'], utility: ['chat'], decide: ['chat'], 'koe-realtime': ['realtime'], 'koe-classic': ['chat'], 'speech-in': ['transcription'], 'speech-out': ['voice'],
});
/** Koe's old one list: a description naming it still checks, and its models go into the two lists by kind. */
export const OLD_KOE = Object.freeze({ koe: Object.freeze(['chat', 'realtime']) });

const ABILITY_ID = /^[a-z][a-z0-9-]{0,30}$/;
/** A header's or a query value's name that says it carries a credential: never a package's own (credentialIn; config.js leaves one here from before out). */
export const CREDENTIAL_HEADER = /auth|key|token|secret|cookie|session|password/i;
/** The tunables protocols join onto an ability's address. */
const PATH_TUNABLES = ['path', 'listPath'];
const OBJECT = { type: 'object' };
const MODEL = { type: 'object', required: ['providerId'], properties: { providerId: { type: 'string', minLength: 1, maxLength: 300 }, name: { type: 'string', maxLength: 120 } } };
const ABILITY = {
  type: 'object',
  required: ['kind', 'type'],
  properties: {
    kind: { enum: ABILITY_KINDS }, type: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,40}$' }, name: { type: 'string', maxLength: 80 }, on: { type: 'boolean' },
    baseUrl: { type: 'string', maxLength: 2000 }, tunables: OBJECT, extraBody: OBJECT, note: { type: 'string', maxLength: 1000 }, noWindowNote: { type: 'string', maxLength: 1000 }, modelDefaults: OBJECT,
    models: { type: 'array', maxItems: 200, items: MODEL },
  },
};
const DESC = {
  type: 'object',
  required: ['baseUrl', 'key', 'abilities'],
  properties: {
    baseUrl: { type: 'string', maxLength: 2000 }, key: { enum: ['required', 'optional', 'none'] }, keyHeader: { type: 'string', pattern: '^[A-Za-z0-9-]{1,80}$' },
    keyUrl: { type: 'string', pattern: '^https://', maxLength: 500 }, note: { type: 'string', maxLength: 1000 },
    headers: { type: 'object', additionalProperties: { type: 'string' } }, local: { type: 'boolean' }, serverNote: { type: 'boolean' }, freeTier: { type: ['boolean', 'string'], minLength: 1, maxLength: 80 },
    abilities: { type: 'object', additionalProperties: ABILITY },
    roles: { type: 'object', additionalProperties: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } } } },
  },
};

/**
 * What is wrong with a provider description, each as "$.where: what", or nothing. A role suggestion
 * must name a model of an ability whose kind the role takes (a chat model can't be a voice).
 * @param {any} desc @returns {string[]}
 */
export function checkProviderDesc(desc) {
  const errors = validate(DESC, desc);
  if (errors.length) return errors;
  const abilities = Object.entries(desc.abilities);
  if (!abilities.length) /* en */ errors.push('$.abilities: a provider needs at least one ability');
  // Every address a key may go to must be one: none is dropped, and none is plain http to another machine.
  /** @param {string} at @param {string} url */
  const address = (at, url) => {
    const wrong = addressProblem(url);
    if (wrong) errors.push(`${at}: ${wrong}`);
  };
  if (desc.baseUrl) address('$.baseUrl', desc.baseUrl);
  for (const [id, a] of abilities) {
    if (!ABILITY_ID.test(id)) /* en */ errors.push(`$.abilities.${id}: an ability id is lowercase letters, digits and dashes, starting with a letter`);
    if (a.baseUrl !== undefined) /* en */ address(`$.abilities.${id}.baseUrl`, a.baseUrl);
    // A protocol joins these onto the address: each must be a path from it.
    const paths = (/** @type {string} */ at, /** @type {any} */ t) => {
      for (const k of PATH_TUNABLES) {
        const v = t?.[k];
        if (v !== undefined && (typeof v !== 'string' || !v.startsWith('/') || v.includes('//') || v.includes('@'))) /* en */ errors.push(`${at}.tunables.${k}: a path from the address, starting with / (no // or @)`);
      }
    };
    /* en */ paths(`$.abilities.${id}`, a.tunables);
    /* en */ paths(`$.abilities.${id}.modelDefaults`, a.modelDefaults?.tunables);
    (a.models ?? []).forEach((/** @type {any} */ m, /** @type {number} */ i) => {
      /* en */ paths(`$.abilities.${id}.models[${i}]`, m.tunables);
      const wrong = m.prices === undefined || m.prices === null ? null : pricesProblem(m.prices);
      if (wrong) /* en */ errors.push(`$.abilities.${id}.models[${i}].prices: ${wrong}`);
    });
  }
  /** The provider model ids of each kind's abilities, worked out once: a description may name any number of role lists. */
  const have = new Map(ABILITY_KINDS.map((k) => [k, new Set(abilities.filter(([, a]) => a.kind === k).flatMap(([, a]) => (a.models ?? []).map((/** @type {any} */ m) => m.providerId)))]));
  for (const [which, roles] of Object.entries(desc.roles ?? {})) {
    for (const [role, ids] of Object.entries(/** @type {Record<string, string[]>} */ (roles))) {
      const kinds = ROLE_KINDS[role] ?? /** @type {Record<string, readonly string[]>} */ (OLD_KOE)[role];
      // A role this annai doesn't know (an old one of Koe's, or one a later version names) is skipped, never a
      // reason to refuse the whole description: an older tab can still offer an update that renames one.
      if (!kinds) continue;
      for (const p of ids) if (!kinds.some((k) => have.get(k)?.has(p))) /* en */ errors.push(`$.roles.${which}.${role}: ${p} isn't a ${kinds.join(' or ')} model of this provider`);
    }
  }
  return errors;
}

/**
 * Where a description holds a credential, as "$.where: what", or null: a header by its name, or a value of an address's query (an address, or a path a
 * protocol joins onto it). A credential is the user's alone, so whose account a request is in is theirs to say. Asked of a package at its install and at
 * each update, not of one already here. @param {any} desc a description checkProviderDesc passed @returns {string | null}
 */
export function credentialIn(desc) {
  const header = Object.keys(desc.headers ?? {}).find((name) => CREDENTIAL_HEADER.test(name));
  if (header) return /* en */ `$.headers.${header}: a header that carries a credential is the user's to give, never the package's (keyHeader names the one their key goes in)`;
  const addresses = [['$.baseUrl', desc.baseUrl], ...Object.entries(desc.abilities).flatMap(([id, a]) => [[`$.abilities.${id}.baseUrl`, a.baseUrl],
    ...[a.tunables, a.modelDefaults?.tunables, ...(a.models ?? []).map((/** @type {any} */ m) => m.tunables)].flatMap((t) => PATH_TUNABLES.map((k) => [`$.abilities.${id}: ${k}`, t?.[k]]))])];
  const keyed = addresses.find(([, url]) => url?.includes('?') && [...new URL(url, 'https://base.invalid').searchParams.keys()].some((name) => CREDENTIAL_HEADER.test(name)));
  return keyed ? /* en */ `${keyed[0]}: an address carries no credential: the user's key goes in a header (keyHeader names it)` : null;
}

/** The command both the note and the refusal give, for the port the server listens on. @param {string | number} port */
const serve = (port) => /* en */ `tailscale serve --bg --https=8443 http://localhost:${port}`;
/**
 * What a server you run's page says (its provider is local, or has a serverNote): a phone's localhost, https only and why, one way
 * to get it with that server's own port, the address to type, the tailnet, CORS, and Chrome's permission. annai's own security
 * policy allows only https addresses (and http://localhost) to call, so a plain http one on your network is not a thing to try.
 * @param {string} baseUrl the provider's address, for the port its server listens on
 */
export function localNote(baseUrl) {
  let port = '8080';
  try {
    port = new URL(baseUrl).port || port;
  } catch {
    // no address of its own: a usual port
  }
  const address = 'https://<machine>.<tailnet>.ts.net:8443/v1';
  return t`On a phone, localhost is the phone itself. A server on another computer needs an https address: annai calls only https addresses on your network, since browsers block plain http from an https page. One way is Tailscale Serve, with the phone on your tailnet: run ${serve(port)} where the server is, then give annai ${address}. The server must also allow CORS from annai.guide. Chrome 142 and later may ask you to allow local network access.`;
}

/**
 * Why an address can't be one a key is sent to, as data, or null: it must parse, and be https, or http only for localhost and
 * 127.0.0.1, as annai's security policy allows (spec §15, connect-src), with no name or password in it (`name:password@`), as the Fetch
 * standard refuses a request to such an address (Chromium and WebKit do, measured 2026-11-25). @param {string} url
 * @returns {{ code: 'not-url' | 'scheme' | 'credentials' } | { code: 'http', port: string } | null}
 */
function addressFault(url) {
  /** @type {URL} */
  let u;
  try {
    u = new URL(url);
  } catch {
    return { code: 'not-url' };
  }
  if ((u.protocol === 'https:' && u.hostname) || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) return u.username || u.password ? { code: 'credentials' } : null;
  // A server on the user's network: say how to reach it.
  return u.protocol === 'http:' ? { code: 'http', port: u.port || '80' } : { code: 'scheme' };
}

/**
 * Why an address can't be one a key is sent to, in annai's English, for a description's errors and the log, or null. @param {string} url
 * @returns {string | null}
 */
export function addressProblem(url) {
  const f = addressFault(url);
  /* en */
  if (!f) return null;
  /* en */
  if (f.code === 'not-url') return "That isn't a web address: give it with https:// in front.";
  /* en */
  if (f.code === 'credentials') return 'This address holds a name or password before an @. Leave it out.';
  /* en */
  const must = 'An address must start with https:// (http:// only for localhost or 127.0.0.1).';
  /* en */
  return f.code === 'http' ? `${must} Browsers block plain http from an https page, and annai calls only https addresses on your network, so a server on another computer needs one. Tailscale Serve can give it: ${serve(f.port)}. The server must also allow CORS from annai.guide.` : must;
}

/** The same, in the screens' words: the provider's page checks a typed address with it. @param {string} url @returns {string | null} */
export function addressShown(url) {
  const f = addressFault(url);
  if (!f) return null;
  if (f.code === 'not-url') return t`That isn't a web address: give it with https:// in front.`;
  if (f.code === 'credentials') return t`This address holds a name or password before an @. Leave it out.`;
  return f.code === 'http' ? t`An address must start with https:// (http:// only for localhost or 127.0.0.1). Browsers block plain http from an https page, and annai calls only https addresses on your network, so a server on another computer needs one. Tailscale Serve can give it: ${serve(f.port)}. The server must also allow CORS from annai.guide.`
    : t`An address must start with https:// (http:// only for localhost or 127.0.0.1).`;
}

/** An address's origin (scheme, host and port); one that doesn't parse is kept as it is, never dropped. @param {string} url */
function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/**
 * Every origin (scheme, host and port) a key given to this provider may be sent to: its address and
 * each ability's own, sorted, once each. An update that names a new one asks first, so a change of
 * scheme or port does too. An address the user must give is none.
 * @param {ProviderDesc} desc @returns {string[]}
 */
export function descOrigins(desc) {
  const all = [desc?.baseUrl ?? '', ...Object.values(desc?.abilities ?? {}).map((a) => a?.baseUrl ?? '')];
  return [...new Set(all.filter((x) => typeof x === 'string' && x).map(originOf))].sort();
}

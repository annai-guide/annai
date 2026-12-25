import { linkSecret } from './scopes.js';
import { encrypt, toText } from './archive-crypto.js';
import { answerJSON, answerWords, QUIET_MS } from './answer.js';
import { sendMs } from './llm/uploads.js';
import { anySignal } from './signals.js';
import { hex } from './bytes.js';
import { size } from './intl.js';
import { t } from './l10n.js';

/**
 * A link to a trip (spec §12.2): its Share, encrypted with a key of its own and kept as a secret gist on the traveller's GitHub account. Only the
 * link carries the key (this device keeps it too), after a "#", which no request carries: GitHub holds a file nobody there can read. Kept on this
 * device alone (isDeviceSecret): the token, and each trip's link.
 * @typedef {import('./types.js').Store} Store
 * @typedef {{ history: boolean, memory: boolean, places: boolean, madeBy: boolean }} Choices  what was ticked for a link's Share
 * @typedef {{ id: string, url: string, key: string, at: number | null, choices?: Choices, lost?: boolean }} Link
 *   id: the gist's; url: where its file is read, always as last sent; key: the file's passphrase; at: when the trip was last sent, null before it ever was;
 *   choices: the boxes as last asked for a send, whether or not it arrived, so that Update the link doesn't put back what was left out; lost: it takes the
 *   place of a link whose gist was gone, and the trip has not reached it yet, so nobody has been told to send it again
 * @typedef {{ net: (url: string, init: RequestInit) => Promise<Response>, signal: AbortSignal, onSend?: (bytes: number) => void }} Way
 *   net: a traced fetch; signal: the traveller left; onSend: the trip itself goes up now, this much
 */

const API = 'https://api.github.com/gists';
/** The secret that holds the token, `{ token }`. */
export const TOKEN = 'share:github';
/**
 * GitHub's page for a new token, filled in: its name, the one right it needs, and the longest life a date can give it, so it is made once a year
 * (docs.github.com, "Managing your personal access tokens", "Pre-filling … using URL parameters", read 2026-12-24).
 */
export const TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens/new?name=annai+links&gists=write&expires_in=366';
/** What everyone who finds the gist reads: whose it is, so its owner knows it among theirs, and nothing of the trip. */
const FILE = 'annai.txt';
/* en */ const ABOUT = 'annai (https://annai.guide): an encrypted file. Only its link opens it.';
/**
 * The most characters the gist's file may have. GitHub gives a gist's file whole up to "ten megabytes", and past that only to git (docs.github.com, "REST
 * API endpoints for gists", "Truncation", read 2026-12-24). Base64 makes 4 characters of 3 bytes, so an encrypted file of up to 7.5 million bytes.
 */
export const TEXT_MAX = 10_000_000;

const where = 'GitHub';
/**
 * An error by the shown rule. token: another token is what helps; large: a smaller Share is.
 * @param {string} message @param {string} shown @param {{ token?: boolean, large?: boolean }} [o]
 */
const refuse = (message, shown, o) => Object.assign(new Error(message), { shown, ...o });
/** @param {import('./answer.js').AnswerSaid} said */
const fault = (said) => refuse(/* en */ `GitHub: ${said.code}`, answerWords(said));

/** A trip's link, or null when it has none. @param {Store} store @param {string} scope @returns {Promise<Link | null>} */
export const linkOf = async (store, scope) => (await store.tx(['secrets'], 'readonly', (tx) => tx.getSecret(linkSecret(scope)))) ?? null;

/** Whether any trip here has a link: it goes on working when annai forgets it, as Erase does. @param {Store} store */
export const hasLink = (store) => store.tx(['secrets'], 'readonly', async (tx) => {
  for (const id of await tx.listSecretIds()) if (id.startsWith('share:') && (await tx.getSecret(id))?.at) return true;
  return false;
});

/** The link as it is sent: annai's address, and after "#import=" the file's with its key (spec §12.3), which open-link.js reads. @param {Link} link */
export const linkAddress = ({ url, key }) => `https://annai.guide/#import=${encodeURIComponent(`${url}#${key}`)}`;

/** Whether this device has a token. @param {Store} store */
export const hasToken = async (store) => Boolean(await tokenOf(store));
/** @param {Store} store @returns {Promise<string | undefined>} */
const tokenOf = async (store) => (await store.tx(['secrets'], 'readonly', (tx) => tx.getSecret(TOKEN)))?.token;

/** Keeps the token, or with none forgets it. GitHub's are letters, digits and "_"; anything else was not copied whole. @param {Store} store @param {string} [text] */
export async function saveToken(store, text) {
  const token = text?.trim();
  if (token !== undefined && !/^\w+$/.test(token)) throw refuse(/* en */ 'not a token', t`That isn't a GitHub token. Copy it again, all of it.`, { token: true });
  await store.tx(['secrets'], 'readwrite', (tx) => (token ? tx.putSecret(TOKEN, { token }) : tx.deleteSecret(TOKEN)));
}

/** Notes a trip's link, unless the trip was removed meanwhile. @param {Store} store @param {string} scope @param {Link} link */
const keep = (store, scope, link) => store.tx(['scopes', 'secrets'], 'readwrite', async (tx) => {
  if (!(await tx.getScope(scope))) throw refuse(/* en */ 'the trip is gone', t`That was already removed.`);
  await tx.putSecret(linkSecret(scope), link);
});
/** @param {Store} store @param {string} scope */
const forget = (store, scope) => store.tx(['secrets'], 'readwrite', (tx) => tx.deleteSecret(linkSecret(scope)));

/**
 * One request to GitHub's gists. It names no API version: GitHub then takes the oldest it still supports, where a named one ends in a 410 once it is
 * retired. Its time: the silence any server is given (answer.js), and what its body takes on the slowest link a request has time for (sendMs).
 * @param {Store} store @param {Way} way @param {string} method @param {string} [path] @param {Blob} [body] @returns {Promise<Response>}
 */
async function call(store, { net, signal }, method, path = '', body) {
  const token = await tokenOf(store);
  if (!token) throw refuse(/* en */ 'no token', t`This needs a GitHub token first.`, { token: true });
  const late = AbortSignal.timeout(QUIET_MS + sendMs(body?.size ?? 0));
  try {
    return await net(API + path, {
      method, body, cache: 'no-store', redirect: 'manual', signal: anySignal([signal, late]),
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', ...(body ? { 'content-type': 'application/json' } : {}) },
    });
  } catch (e) {
    signal.throwIfAborted();
    if (late.aborted) throw fault({ code: 'quiet', where });
    throw /** @type {any} */ (e)?.kind === 'network' ? fault({ code: 'unreachable', where }) : e;
  }
}

/** Why GitHub refused. @param {Response} res */
async function refusal(res) {
  const { status, headers } = res;
  if (status === 401) return refuse(/* en */ 'GitHub: 401', t`GitHub didn't accept the token: it may have expired. Make a new one, and paste it here.`, { token: true });
  // GitHub's rate limit is a 429, or a 403 with one of these ("Rate limits for the REST API", "Exceeding the rate limit"): never taken for a wrong token.
  if (status === 429 || (status === 403 && (headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(await res.text().catch(() => ''))))) {
    return refuse(/* en */ 'GitHub: rate limit', t`${where} is getting too many requests. Try again in a few minutes.`);
  }
  // A token without the right: 403 to a fine-grained one, 404 to a classic one.
  if (status === 403 || status === 404) return refuse(/* en */ `GitHub: ${status}`, t`This token isn't allowed to keep gists. Make a new one, and paste it here.`, { token: true });
  return fault(status ? { code: 'status', where, status } : { code: 'unreadable', where });
}

/**
 * Whether the gist is gone from GitHub, asked when a change to it got a 404: that is also the answer for a gist of another account than the token's.
 * @param {Store} store @param {Link} link @param {Way} way
 */
async function gone(store, link, way) {
  const res = await call(store, way, 'HEAD', `/${link.id}`);
  if (res.status === 404) return true;
  if (!res.ok) throw await refusal(res);
  throw refuse(/* en */ "GitHub: 404, the gist is another account's", t`The link is on another GitHub account, or this token isn't allowed to change it. Paste a token of the account that made the link.`, { token: true });
}

/** A request's body: the gist's file with this text (letters, digits and base64's "+/=" alone, so JSON escapes none of it), after any other fields. @param {BlobPart} text @param {string} [fields] */
const bodyOf = (text, fields = '') => new Blob([`{${fields}"files":{"${FILE}":{"content":"`, text, '"}}}'], { type: 'application/json' });

/**
 * Makes a trip's gist, with nothing in it yet, and notes it. A request of its own, with a short answer, before the trip goes up: a token that won't do is
 * known at once, and what may break off half way is a change to a gist annai knows, which can be sent again.
 * @param {Store} store @param {string} scope @param {string} key @param {Way} way @param {Pick<Link, 'choices' | 'lost'>} more @returns {Promise<Link>}
 */
async function make(store, scope, key, way, more) {
  const res = await call(store, way, 'POST', '', bodyOf('annai', `"description":${JSON.stringify(ABOUT)},"public":false,`));
  if (res.status !== 201) throw await refusal(res);
  const made = await answerJSON(res, where);
  // The address GitHub gives is of the version just made; without the version it is the newest's, so an update keeps the link.
  const at = /^(https:\/\/[^\s?#]+\/raw)\/[0-9a-f]{40,64}\/annai\.txt$/.exec(made?.files?.[FILE]?.raw_url)?.[1];
  if (!at || !/^\w+$/.test(made.id)) throw fault({ code: 'unreadable', where });
  const link = { id: made.id, url: `${at}/${FILE}`, key, at: null, ...more };
  await keep(store, scope, link);
  return link;
}

/**
 * Puts a trip's Share at its link, which it gets now if it has none. Sent again (Update the link), the link and its key stay; each file is encrypted
 * anew. A gist deleted on GitHub gets a new one, and a new link; so does one the trip never reached that this token can't change.
 * @param {Store} store @param {string} scope @param {Blob} file the Share, not encrypted @param {Way} way
 * @param {{ choices?: Choices, anew?: boolean }} [o] choices: what the file was built with; anew: the noted gist can't take it, so a new one is made.
 *   Its record stays until the new one is noted: a try that breaks off before then keeps what the next has to say
 * @returns {Promise<{ link: Link, fresh: boolean, lost: boolean, unsaved?: unknown }>} fresh: a link nobody has yet; lost: it takes the place of one
 *   that is gone; unsaved: why the phone refused to note it (it works all the same)
 */
export async function sendLink(store, scope, file, way, { choices, anew = false } = {}) {
  const had = await linkOf(store, scope);
  const old = anew ? null : had;
  const key = old?.key ?? hex(crypto.getRandomValues(new Uint8Array(16)));
  const sealed = await encrypt(file, key);
  const text = await toText(sealed);
  // What a link holds is said rounded down to a tenth of a megabyte, so a file just past it never reads as that size itself.
  if (text.size > TEXT_MAX) throw refuse(/* en */ 'too large for a gist', t`This is ${size(sealed.size)}, and a link holds up to ${size(Math.floor(TEXT_MAX * 0.75 / 1_048_576 * 10) / 10 * 1_048_576)}.`, { large: true });
  // The boxes as asked for this send, noted before it: a send that breaks off, or whose answer is lost, puts nothing back.
  if (had && choices) await keep(store, scope, { ...had, choices }).catch(() => {});
  const made = old ?? await make(store, scope, key, way, { ...(choices && { choices }), ...((had?.at || had?.lost) && { lost: true }) });
  const body = bodyOf(text);
  way.onSend?.(body.size);
  const res = await call(store, way, 'PATCH', `/${made.id}`, body);
  // One the trip never reached is nobody's link: another account's token needn't leave it standing.
  if (old && res.status === 404 && (!old.at || await gone(store, old, way))) return sendLink(store, scope, file, way, { choices, anew: true });
  if (!res.ok) throw await refusal(res);
  res.body?.cancel().catch(() => {}); // up to 1 MB of the file again
  const { lost = false, ...rest } = made;
  const link = { ...rest, at: Date.now(), ...(choices && { choices }) };
  const fresh = made.at === null;
  return keep(store, scope, link).then(() => ({ link, fresh, lost }), (unsaved) => ({ link, fresh, lost, unsaved }));
}

/** Ends a trip's link: its gist is deleted, here or already on GitHub, and annai forgets it. @param {Store} store @param {Link} link @param {string} scope @param {Way} way */
export async function takeBack(store, scope, link, way) {
  const res = await call(store, way, 'DELETE', `/${link.id}`);
  if (!res.ok && !(res.status === 404 && (await gone(store, link, way)))) throw await refusal(res);
  await forget(store, scope);
}

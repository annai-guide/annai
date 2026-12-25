import { h, t, field } from './dom.js';
import { size, sentences } from './format.js';
import { isStandalone, platform, storageStatus } from './platform.js';
import { storageFullSteps } from './storage-full.js';
import { quietly, answerWords } from '../core/answer.js';
import { anySignal } from '../core/signals.js';
import { addressLinks } from '../core/markdown.js';
import { refuseUserinfo } from '../core/address.js';
import { CHUNK } from '../core/archive-crypto.js';

/**
 * A trip opened by a link (spec §12.3): `#import=`, then the address of an annai file, percent-encoded. That address may end in "#" and the file's
 * passphrase, 32 hex characters: no request carries what follows a "#", so the site that keeps the file never has its key.
 */

/**
 * The most bytes an annai file can have: 4 GiB, all that a zip without zip64 holds (zip.js), and 64 MiB for what comes on top: its index (65,535
 * entries, 1 KiB each) and an encrypted one's 16 bytes for each MiB.
 */
export const FILE_MAX = 4 * 1024 ** 3 + 64 * 1024 ** 2;

/**
 * A link's file: where it is, and its key (null: it has none). Throws words for the screen. What a chat adds after a whole key is left out; a key that
 * ends early, or an address that ends inside an escape, was cut on its way. What follows a "#" and is a word is no key, only a part of a page's address.
 * @param {string} address what followed `#import=`, decoded @returns {{ url: URL, key: string | null }}
 */
export function linkedFile(address) {
  const [at] = address.split('#', 1);
  const after = address.slice(at.length + 1);
  const key = /^[0-9a-f]{32}/i.exec(after)?.[0].toLowerCase() ?? null;
  if (/%[0-9a-f]?$/i.test(at) || (at !== address && !key && /^[0-9a-f]*(?![\w-])/i.test(after))) throw new Error(t`This link was cut: copy all of it.`);
  /** @type {URL} */
  let url;
  try {
    url = new URL(at, location.href); // a relative one: a file beside annai's own copy
  } catch {
    throw new Error(noLink());
  }
  // Pages may read http only from this device (annai's CSP): https is the same file wherever the site has it.
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) url.protocol = 'https:';
  if (!/^https?:$/.test(url.protocol)) throw new Error(noLink());
  refuseUserinfo(url);
  return { url, key };
}

const noLink = () => t`There is no link in that. Paste an annai link, or the address of an annai file.`;

/** annai's own address for the link in a pasted text: an annai link's, wherever it leads, else the first address there; null with none. @param {string} text */
export function pastedLink(text) {
  const bare = text.trim();
  const links = addressLinks(/^[^\s:/]+\.[^\s:/]+\/\S/.test(bare) ? `https://${bare}` : bare).flatMap((x) => (x.t === 'a' ? [x.href] : []));
  const annai = links.find((x) => x.includes('#import='));
  return annai ? annai.slice(annai.indexOf('#import=')) : links.length ? `#import=${encodeURIComponent(links[0])}` : null;
}

/** Where a link is pasted, and opened as if tapped. @param {any} ctx */
export function linkForm(ctx) {
  // Several lines: a link copied with its message keeps the line break that ends it. (Remote trace's copy of a screen leaves out what a field holds.)
  const text = h('textarea', { id: 'import-link', rows: 3, autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
  const problem = h('p', { class: 'error', role: 'alert' });
  return h('form', {
    class: 'panel',
    onsubmit: (/** @type {Event} */ e) => {
      e.preventDefault();
      const link = pastedLink(text.value);
      if (link) ctx.go(link);
      else problem.textContent = noLink();
    },
  }, field(t`An annai link, or the address of an annai file`, text), problem,
  h('div', { class: 'acts' }, h('button', { class: 'btn pri', type: 'submit' }, t`Open`)));
}

/**
 * On a phone where annai isn't running installed (its browser, a chat app's own): what is opened here may be kept apart from annai on the Home Screen,
 * always on an iPhone, on Android from any browser but the one that installed it; and the link to take there. Nothing elsewhere. @param {any} ctx
 * @returns {HTMLElement[]}
 */
export function homeScreenLine(ctx) {
  if (isStandalone() || platform() === 'desktop') return [];
  const link = h('textarea', { rows: 3, readonly: true, hidden: true, 'aria-label': t`Link` });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      ctx.notices.toast(t`Copied`);
    } catch {
      link.value = location.href;
      link.hidden = false;
      link.select();
      ctx.notices.toast(t`Copying didn't work here: it is selected, so copy it yourself.`);
    }
  };
  return [
    h('p', { class: 'sub', text: t`Have annai on your Home Screen? A trip opened here may not show there. Copy the link, then tap Open a link there.` }),
    link,
    h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', onclick: copy }, t`Copy link`))];
}

/**
 * Downloads a link's file. Throws words for the screen, whatever went wrong; an AbortError once signal (the user left) ends it. A file larger than any
 * annai file, or than the room this device gives annai, is stopped there; what comes is put away in Blobs of 1 MiB, as an encrypted file's parts are
 * (archive-crypto.js), so the page never holds the whole file in memory of its own.
 * @param {URL} url @param {{ signal: AbortSignal, onProgress: (came: number, total: number) => void }} o total: 0 when the site doesn't say
 * @returns {Promise<Blob>}
 */
export async function download(url, { signal, onProgress }) {
  const { host, href } = url;
  const { quota, usage } = await storageStatus();
  const room = quota ? Math.max(0, quota - usage) : Infinity; // no quota: this browser doesn't say
  const max = Math.min(room, FILE_MAX);
  const tooLarge = () => new Error(room < FILE_MAX ? sentences(t`This file is larger than the room annai has left on this device (${size(room)}).`, storageFullSteps())
    : t`This file is larger than an annai file can be, so annai stopped downloading it.`);
  /** @param {string} u @param {RequestInit} init */
  const ask = (u, init) => fetch(u, { ...init, signal: anySignal([/** @type {AbortSignal} */ (init.signal), signal]) });
  let answered = false;
  let came = 0;
  /** What the site's answer gives: the file, or why there is none. @param {Response} res @returns {Promise<Blob | Error>} */
  const read = async (res) => {
    answered = true;
    const total = Number(res.headers.get('content-length'));
    if (!res.ok || total > max) {
      res.body?.cancel().catch(() => {});
      return res.ok ? tooLarge() : new Error(refusal(host, res.status));
    }
    const reader = res.body?.getReader();
    /** @type {Blob[]} */
    const blobs = [];
    /** @type {BlobPart[]} */
    let parts = [];
    let held = 0;
    for (;;) {
      const { value } = (await reader?.read()) ?? {};
      if (!value) return new Blob([...blobs, ...parts]);
      came += value.byteLength;
      if (came > max) {
        reader?.cancel().catch(() => {});
        return tooLarge();
      }
      parts.push(value);
      held += value.byteLength;
      if (held >= CHUNK) {
        blobs.push(new Blob(parts));
        parts = [];
        held = 0;
      }
      onProgress(came, total);
    }
  };
  /** @type {Blob | Error} */
  let got;
  try {
    got = await quietly(ask, href, read);
  } catch (e) {
    signal.throwIfAborted();
    if (navigator.onLine === false) throw new Error(t`This device is offline.`);
    if (/** @type {any} */ (e)?.said) throw e; // nothing came for a while (quietly)
    if (answered) throw new Error(t`The download from ${host} broke off after ${size(came)}.`);
    // A browser doesn't say whether the site refused other pages or never answered: asked again without reading the answer, only a site that is there gives one.
    const there = await quietly(ask, href, async () => true, { method: 'HEAD', mode: 'no-cors' }).catch(() => false);
    signal.throwIfAborted();
    throw new Error(there ? t`${host} doesn't let other web apps download this file. Ask whoever sent it for the file itself.` : answerWords({ code: 'unreachable', where: host }));
  }
  if (got instanceof Error) throw got;
  return got;
}

/** Why a site gave no file, by its status. @param {string} host @param {number} status */
function refusal(host, status) {
  if (status === 404 || status === 410) return t`There is no trip at this link any more. Ask whoever sent it for a new one.`;
  if (status === 429) return t`${host} is getting too many requests. Try again in a few minutes.`;
  return answerWords({ code: 'status', where: host, status });
}

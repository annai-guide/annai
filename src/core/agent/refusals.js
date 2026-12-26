/**
 * Image refusals (spec §4.8, §9.9): the usual messages are read by rules; the utility model reads
 * unfamiliar ones. A request over a model's photo count sends the oldest photos as stubs.
 * @typedef {{ maxBytes?: number, maxEdge?: number, formats?: string[], maxCount?: number }} Learned
 * @typedef {import('../llm/contract.js').Message} Message
 */

import { quote } from './blocks.js';

const FORMAT_NAMES = /** @type {Record<string, string>} */ ({ jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', heic: 'image/heic' });

/**
 * The formats a refusal says a model takes, from those it names and those just sent. One just sent isn't one of them ("Unsupported MIME type: image/webp", "image/webp is not
 * supported; use image/jpeg"): what else is named is, and with nothing else JPEG and PNG. A JPEG sent beside another format isn't the one refused. A JPEG sent alone and refused
 * in words that name JPEG teaches nothing (the list of what a server takes, for a damaged photo): any other format is a worse one for a photo.
 * @param {string[]} named @param {string[]} sent @returns {string[] | undefined}
 */
export function takenFormats(named, sent) {
  if (!named.length || (named.includes('image/jpeg') && sent.length && sent.every((f) => f === 'image/jpeg'))) return undefined;
  const others = named.filter((f) => f === 'image/jpeg' || !sent.includes(f));
  return others.length ? others : ['image/jpeg', 'image/png'];
}

/** @param {string} message @param {string[]} [sent] the formats of the photos refused, where they are known @returns {Learned | null} */
export function readRefusal(message, sent = []) {
  const m = String(message ?? '');
  /** @type {Learned} */
  const out = {};
  const bytes = /(\d{3,})\s*bytes\s*$/i.exec(m.replace(/[.)\s]+$/, '')) ?? />\s*(\d{3,})\s*bytes/i.exec(m);
  const mb = /(?:exceeds?|limit of|at most|maximum(?: of)?|max(?:imum)?(?: size)?(?: is)?)\D{0,20}(\d+(?:\.\d+)?)\s*(MB|MiB|KB|KiB)\b/i.exec(m)
    ?? /(\d+(?:\.\d+)?)\s*(MB|MiB|KB|KiB)\s*(?:maximum|max|limit)/i.exec(m);
  if (bytes && /exceed|too large|maximum|max|limit/i.test(m)) out.maxBytes = Number(bytes[1]);
  else if (mb) out.maxBytes = Math.floor(Number(mb[1]) * (/^K/i.test(mb[2]) ? 1000 : 1_000_000));
  const edge = /(\d{3,5})\s*(?:px|pixels)/i.exec(m);
  if (edge && /dimension|size|edge|width|height|pixels/i.test(m)) out.maxEdge = Number(edge[1]);
  if (/format|mime|type|supported/i.test(m)) {
    const found = [...m.matchAll(/image\/(jpeg|jpg|png|gif|webp|avif|heic)|\b(jpeg|jpg|png|gif|webp|avif|heic)\b/gi)].map((x) => FORMAT_NAMES[(x[1] ?? x[2]).toLowerCase()]);
    const formats = takenFormats([...new Set(found)], sent);
    if (formats) out.formats = formats;
  }
  const count = /(?:max(?:imum)?(?: is)?|at most|up to)\D{0,10}(\d+)\s*(?:images|\.?\s*$)|(\d+)\s*images?\s*(?:max|maximum|at most)/i.exec(m);
  if (count && /image/i.test(m) && /many|count|max|at most|up to/i.test(m) && !out.maxBytes && !out.maxEdge) out.maxCount = Number(count[1] ?? count[2]);
  return Object.keys(out).length ? out : null;
}

/** A copy of a picture or PDF sent at an earlier place in the request. @param {any} p */
/* en */
const same = (p) => ({ type: /** @type {const} */ ('text'), text: p.page ? `[page ${p.page} of the PDF, the same picture as above]` : `[${p.type === 'document' ? 'the PDF' : 'photo'}${p.path ? ` ${quote(p.path)}` : ''}, the same as above]` });
/**
 * A picture or PDF left out, and how she sees it again (one with no path came from a tool's result: that tool shows it again). The path is
 * quoted: a shared file's name can be its sender's (photos.js).
 * @param {any} p @param {boolean} byCount the model's count left it out, not the window: it says so, as a PDF page does
 */
/* en */
const notSent = (p, byCount) => {
  const no = byCount ? 'not sent: this model takes fewer pictures at a time;' : 'not sent again:';
  const pdf = p.type === 'document';
  return { type: /** @type {const} */ ('text'), text: p.page ? (byCount ? `[page ${p.page} of the PDF above, not sent: this model takes fewer pictures at a time]` : `[page ${p.page} of the PDF above, not sent again: read the PDF to see it]`)
    : !p.path ? `[a ${pdf ? 'PDF' : 'picture'} from a tool's result, ${no} ${byCount ? '' : 'read can\'t bring it back; '}call that tool again to see it]`
      : `[${pdf ? 'the PDF' : 'photo'} ${quote(p.path)}, ${p.region ? `the part ${JSON.stringify(p.region)}, ` : ''}${no} read it${p.region ? ' with that region' : ''} to see it]` };
};

/**
 * A PDF of a request every model it went to refused, as Shiori's requests send it until its conversation's next summary or fresh start (spec §4.8): not
 * a stub that asks for a read, which would be refused again. The models' words are quoted: outside text. @param {any} p the document @param {string} why the
 * models' words, annai's English
 */
export const refusedPdf = (p, why) => {
  const who = p.path || p.name;
  /* en */
  return { type: /** @type {const} */ ('text'), text: `[the PDF${who ? ` ${quote(who)}` : ''}, not sent: the models refused a request that held it (${quote(why)}); until the conversation is next summarized or started fresh, it goes as these words, a read of it again too. To see a page of it, ask the user to send that page as a photo]` };
};

/**
 * The pictures and PDFs a request sends to a model (spec §4.8): one rule, applied once, per model, to the request as the conversation holds it.
 * From `from` on (Transcript.windowFrom: this turn's messages and the turn before's) the distinct pictures (by hash; one without a hash is its
 * own) are ranked by their newest appearance, and the model's count of them kept, newest first; within one message, its PDF's pages give way
 * before its own photos, the last page the first to go. A PDF (a document) is no picture: every distinct one goes. Each goes at its earliest
 * place from `from` on. Every other copy is a stub, a copy before `from` for good: "the same as above", or "not sent" for one left out. So a
 * picture or PDF from before the window, read again, goes at the read's own place
 * and nothing earlier changes, as long as the model's count holds the window's pictures; when a read pushes the oldest kept one out, that one's
 * place changes, and one the count had left out goes back to its first place in the window (docs/limitations.md: "earlier thinking", "A picture
 * or PDF leaves the request").
 * @param {Message[]} messages @param {number | null | undefined} [maxCount] none: every distinct picture, each once
 * @param {number} [from] none (a request outside a conversation's turns: a reader's, the recap's): every picture and PDF
 * @returns {Message[]}
 */
export function limitMedia(messages, maxCount, from = 0) {
  /** @typedef {{ mi: number, pi: number, p: any, key: string }} Seen */
  /** @type {Seen[]} */
  const seen = [];
  messages.forEach((m, mi) => m.parts.forEach((p, pi) => {
    if (p.type === 'image' || p.type === 'document') seen.push({ mi, pi, p, key: p.hash ? `h:${p.hash}` : `#${seen.length}` });
  }));
  /** @type {Map<string, { first: Seen, last: Seen }>} */
  const distinct = new Map();
  for (const s of seen) {
    if (s.mi < from) continue;
    const had = distinct.get(s.key);
    if (had) had.last = s;
    else distinct.set(s.key, { first: s, last: s });
  }
  /** Newer first: a later message; in one message its photos (the later first) before its PDF's pages (page 1 first). @param {Seen} s */
  const rank = (s) => [s.mi, s.p.page ? 0 : 1, s.p.page ? -s.p.page : s.pi];
  const newer = (/** @type {Seen} */ a, /** @type {Seen} */ b) => {
    const [x, y] = [rank(a), rank(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i];
    return 0;
  };
  const all = [...distinct.values()];
  const pictures = all.filter((x) => x.first.p.type === 'image').sort((a, b) => newer(a.last, b.last)).slice(0, maxCount || Infinity);
  const kept = new Set([...pictures, ...all.filter((x) => x.first.p.type === 'document')].map((x) => x.first));
  if (kept.size === seen.length) return messages;
  const keptKeys = new Set([...kept].map((s) => s.key));
  const at = new Map(seen.map((s) => [`${s.mi}:${s.pi}`, s]));
  return messages.map((m, mi) => ({
    ...m,
    parts: m.parts.map((p, pi) => {
      const s = at.get(`${mi}:${pi}`);
      if (!s || kept.has(s)) return p;
      if (s.mi < from) return notSent(p, false);
      return keptKeys.has(s.key) ? same(p) : notSent(p, true);
    }),
  }));
}

/** The smaller of two limits each; of two lists of formats, what both hold, or a's where they share none (an empty list reads as no limit). @param {Learned} a @param {Learned} b @returns {Learned} */
export function stricter(a, b) {
  /** @type {Learned} */
  const out = { ...a };
  for (const k of /** @type {const} */ (['maxBytes', 'maxEdge', 'maxCount'])) {
    if (b[k] !== undefined) out[k] = a[k] === undefined ? b[k] : Math.min(/** @type {number} */ (a[k]), /** @type {number} */ (b[k]));
  }
  if (b.formats?.length) {
    const both = a.formats?.filter((f) => b.formats?.includes(f)) ?? [];
    out.formats = both.length ? both : a.formats?.length ? a.formats : [...b.formats];
  }
  return out;
}

/** Whether b says anything stricter than a. @param {Learned} a @param {Learned} b */
export function tighter(a, b) {
  return (['maxBytes', 'maxEdge', 'maxCount']).some((k) => /** @type {any} */ (b)[k] !== undefined && (/** @type {any} */ (a)[k] === undefined || /** @type {any} */ (b)[k] < /** @type {any} */ (a)[k]))
    || Boolean(b.formats?.length && (!a.formats?.length || a.formats.some((f) => !b.formats?.includes(f))));
}

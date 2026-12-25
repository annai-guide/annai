/**
 * A mail saved as a file (.eml: RFC 5322 and MIME), read for its words and for what is attached to it. A mail is outside text: nothing in it is trusted, fetched
 * or opened, and a name it gives is made a plain file's (outsideName). What doesn't follow the format reads as the text it is.
 */
import { htmlToText, HTML_MAX } from './html-text.js';
import { isPhotoType } from './photos.js';
import { typeForPath, outsideName } from './paths.js';
import { quote } from './agent/blocks.js';
import { concat, fromBase64, fromBinary, toBinary, text as plain, utf8 } from './bytes.js';

export const MAIL = 'message/rfc822';
/** The most attachments kept as files: with the mail itself, the 20 files Shiori is told of by name (handover.js, imports.js). */
export const ATTACHED_MAX = 19;
/**
 * Bounds that only a hostile mail meets. Parts and mails in one another: about twice what mail apps write (signed, mixed, alternative, related, mixed).
 * Parts in all, the mails in it among them: a mail has tens; 10,000 took 0.2 s, and 30 MB of empty ones ended Node at 2 GB (2026-12-24). A part's headers:
 * what Exchange takes of a whole mail's (MaxHeaderSize, 256 KB).
 */
const [DEEP, PARTS_MAX, HEADERS_MAX] = [10, 10_000, 256 * 1024];
/** The kinds kept as files besides photos, with the ending of one that has no name. @type {Record<string, string>} */
const KEPT = { 'application/pdf': '.pdf', 'text/calendar': '.ics', 'application/vnd.apple.pkpass': '.pkpass' };

/**
 * @typedef {{ type: string, params: Record<string, string>, head: Record<string, string>, name: string, raw: string, up: string, parts?: Part[], text?: string }} Part
 *   raw: its body as sent, a character a byte; up: the kind of the part it is in; parts: a multipart's, or the mail in it; text: what it says
 * @typedef {{ name: string, type: string, bytes: Uint8Array, kept: boolean }} Attached  kept: annai keeps it as a file of its own as the mail is added
 */

/** Text in a charset the browser knows; else, or with none or ASCII said, UTF-8 when it is that, else windows-1252. @param {Uint8Array} b @param {string} [charset] */
function decode(b, charset = '') {
  for (const [name, fatal] of /** @type {[string, boolean][]} */ ([[/^(us-)?ascii$/i.test(charset) ? '' : charset, false], ['utf-8', true]])) {
    try {
      return new TextDecoder(name, { fatal }).decode(b);
    } catch {} // no such charset (none is one too), or not UTF-8
  }
  return new TextDecoder('windows-1252').decode(b);
}

/** Bytes written as a mark and two hex digits (quoted-printable's "=", a "%") made characters; any other mark stays. @param {string} s @param {RegExp} mark */
const unhex = (s, mark) => s.replace(mark, (_, h) => String.fromCharCode(parseInt(h, 16)));
const PERCENT = /%([\da-f]{2})/gi;
/**
 * A body, or an encoded word's, as it was before it was sent; in base64 what isn't of its alphabet is passed over, and a "=" ends a run (a body has one, or one
 * for each piece a mailer put together: past PARTS_MAX of them, 30 MB of "AA=" ran Node out of memory). @param {string} s @param {string} [how]
 */
function sent(s, how = '') {
  if (/^b(ase64)?\b/i.test(how)) return concat(s.replace(/[^\w+/=]+|_/g, '').split(/=+/, PARTS_MAX).map((r) => fromBase64(r.length % 4 === 1 ? r.slice(0, -1) : r)));
  return fromBinary(/^q/i.test(how) ? unhex(s.replace(/=[ \t]*\r?\n/g, ''), /=([\da-f]{2})/gi) : s);
}

/**
 * One line of outside words: encoded words read (RFC 2047), control characters as a space. Words in a row in one charset are decoded together, as mailers
 * cut a character in two; but one that begins with an escape is a whole ISO-2022-JP word of its own, and two escapes in a row would read as a broken character.
 * @param {string} s
 */
const line = (s) => s.replace(/(?:=\?[^?\s]+\?[bq]\?[^?]*\?=(?:\s+(?==\?))?)+/gi, (run) => {
  /** @type {{ charset: string, pieces: Uint8Array[] }[]} */
  const words = [];
  for (const [, charset, how, t] of run.matchAll(/=\?([^?\s*]+)[^?\s]*\?([bq])\?([^?]*)\?=/gi)) {
    const bytes = sent(toBinary(utf8(/q/i.test(how) ? t.replaceAll('_', ' ') : t)), how);
    const last = words.at(-1);
    if (last?.charset === charset.toLowerCase() && bytes[0] !== 27) last.pieces.push(bytes);
    else words.push({ charset: charset.toLowerCase(), pieces: [bytes] });
  }
  return words.map((w) => decode(concat(w.pieces), w.charset)).join('');
}).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();

/** A header's parameters (`attachment; filename="…"`), by lower-case name: RFC 2231's (`filename*=UTF-8''…`, in pieces or not, in their numbers' order) before a plain one. @param {string} [value] */
function paramsOf(value = '') {
  /** @type {Record<string, string>} */ const out = {};
  /** @type {Map<string, { n: number, star: boolean, s: string }[]>} */ const pieces = new Map();
  for (const [, name, piece, star, quoted, bare] of value.matchAll(/;\s*([^\s=;*]+)(\*\d+)?(\*)?\s*=\s*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|([^;]*))/g)) {
    const s = quoted ?? bare.trim(); // a quote escaped in it stays so: a name keeps neither (outsideName)
    const k = name.toLowerCase();
    if (!piece && !star) {
      out[k] ??= s;
      continue;
    }
    if (!pieces.has(k)) pieces.set(k, []);
    pieces.get(k)?.push({ n: Number(piece?.slice(1) ?? 0), star: Boolean(star), s: star ? s : encodeURIComponent(s) });
  }
  for (const [k, list] of pieces) {
    list.sort((a, b) => a.n - b.n);
    const all = list.map((p) => p.s).join('');
    const [, charset, words] = (list[0].star && /^([^']*)'[^']*'(.*)$/s.exec(all)) || ['', '', all]; // charset'language'text, said only by a first piece that is coded
    out[k] = decode(fromBinary(unhex(toBinary(utf8(words)), PERCENT)), charset);
  }
  return out;
}

/** A mail, or a part of one, with its parts and the mails in it. @param {string} s a character a byte @param {{ parts: number }} left still to read, in them all @param {string} [up] @param {number} [deep] @returns {Part} */
function parse(s, left, up = '', deep = 0) {
  left.parts--;
  const end = /** @type {RegExpExecArray} */ (/^\r?\n|\r?\n\r?\n|$/.exec(s));
  /** @type {Record<string, string>} */ const head = {};
  const lines = decode(fromBinary(s.slice(0, Math.min(end.index, HEADERS_MAX)))).replace(/\r?\n[ \t]+/g, ' ');
  for (const [, k, v] of lines.matchAll(/^(from|to|subject|date|content-(?:type|transfer-encoding|disposition|id))[ \t]*:(.*)/gim)) head[k.toLowerCase()] ??= v.trim();
  const type = /^[a-z0-9][a-z0-9.+-]{0,99}\/[a-z0-9][a-z0-9.+-]{0,99}/i.exec(head['content-type'] ?? '')?.[0].toLowerCase() ?? 'text/plain'; // RFC 2045 §5.2
  const params = paramsOf(head['content-type']);
  // With no headers and not a multipart's part, it is no mail: a text that is only named so.
  const raw = up.startsWith('multipart/') || Object.keys(head).length ? s.slice(end.index + end[0].length) : s;
  /** @type {Part} */
  const p = { type, params, head, raw, up, name: line(paramsOf(head['content-disposition']).filename ?? '') || line(params.name ?? '') };
  if (deep === DEEP) return p;
  // A mail in it is sent as it is (RFC 2046 §5.2.1) or, against that, encoded; as it is, no copy of it is made, however many sit in one another.
  const how = head['content-transfer-encoding'] ?? '';
  if (kindOf(p) === MAIL) p.parts = [parse((/^(base64|quoted-printable)/i.test(how) ? toBinary(sent(raw, how)) : raw).trimStart(), left, MAIL, deep + 1)];
  if (!type.startsWith('multipart/') || !params.boundary || params.boundary.length > 200) return p; // RFC 2046 has at most 70; a pattern of 250,000 characters throws
  const mark = `\\r?\\n--${params.boundary.replace(/\W/g, '\\$&')}(?=(?:--)?[ \\t]*(?:\\r?\\n|$))`;
  for (const x of `\n${raw}`.split(new RegExp(mark), Math.max(left.parts, 0) + 1).slice(1)) {
    if (left.parts <= 0) break;
    // What follows a closing line is no part. A later line of the boundary still starts one: a mailer may give an inner multipart the outer one's boundary.
    if (x.startsWith('--')) continue;
    (p.parts ??= []).push(parse(x.replace(/^[ \t]*(?:\r?\n|$)/, ''), left, type, deep + 1));
  }
  return p;
}

/** @param {Part} p @returns {Part[]} */
const leaves = (p) => p.parts?.flatMap(leaves) ?? [p];

/** What a part is: by its name's ending when annai keeps that kind (many mailers send a PDF as application/octet-stream), else as it says. @param {Part} p */
function kindOf(p) {
  const named = typeForPath(p.name);
  return Object.hasOwn(KEPT, named) || isPhotoType(named) || named === MAIL ? named : p.type === 'application/ics' ? 'text/calendar' : p.type;
}

/** A mail's From, To, Subject and Date, a line each, as it has them. @param {Part} mail */
const headOf = (mail) => /* en */ ['From', 'To', 'Subject', 'Date'].map((k) => [k, line(mail.head[k.toLowerCase()] ?? '')]).filter(([, v]) => v).map((l) => l.join(': ')).join('\n');

/** How much a text says: its letters and digits, those of its addresses left out. @param {string} s */
const says = (s) => s.replace(/https?:\S+/g, '').replace(/[^\p{L}\p{N}]+/gu, '').length;

/**
 * What a part says. Of a mail's two forms (plain text, and the page) the one that says more, the first of them (the plain text) when they say the same: a booking site's plain
 * text is often a line that asks for a mail app that shows pages. A mail in the mail is headed by its own headers. @param {Part} p @returns {string}
 */
function wordsOf(p) {
  if (!p.parts) return p.text ?? '';
  if (p.type === 'multipart/alternative') {
    // The first that holds anything, then one that says more: a mail that is only a link says nothing by the count, and still reads as its link.
    let [best, most] = ['', 0];
    for (const s of p.parts.map(wordsOf)) {
      const n = says(s);
      if (!best || n > most) [best, most] = [s, n];
    }
    return best;
  }
  return p.parts.flatMap((x) => [x.up === MAIL ? headOf(x) : '', wordsOf(x)]).filter(Boolean).join('\n\n');
}

/**
 * A mail read: its first lines (From, To, Subject, Date), what it says, and what is attached to it, the mails in it too. A PDF, a calendar file, a Wallet pass
 * or a photo attached is `kept`, but not a picture its page draws itself (its Content-ID is in the page: a logo, a signature's, one pasted into the text), nor a
 * calendar sent as another form of the mail's words when one is attached too (an invitation carries the same one twice).
 * @param {Uint8Array} bytes @param {{ addresses?: boolean }} [o] addresses: false leaves out the address after a page's link
 * @returns {{ head: string, text: string, attached: Attached[], pictures: Attached[] }}
 */
export function readMail(bytes, { addresses = true } = {}) {
  const mail = parse(toBinary(bytes).trimStart(), { parts: PARTS_MAX });
  /** @type {Set<string>} */
  const drawn = new Set();
  /** @type {Part[]} */
  const files = [];
  for (const p of leaves(mail)) {
    const page = p.type === 'text/html';
    if (kindOf(p) !== p.type || !(page || p.type === 'text/plain' || p.type.startsWith('multipart/'))) {
      files.push(p);
      continue;
    }
    // A picture written into the text as a data: address is no words, and by its length would win over the other form: html-text.js reads a tag over 4000 characters as text.
    // A page's ends with its quote or tag, however its base64 is broken over lines; a plain text's at white space, so the words after it stay.
    let s = decode(sent(p.raw, p.head['content-transfer-encoding']), p.params.charset)
      .replace(page ? /\bdata:(?:image\/|[^"'<>\s,]*;base64,)[^"'<>]*/g : /\bdata:(?:image\/|[^"'<>\s,]*;base64,)[^"'<>\s]*/g, '').slice(0, HTML_MAX); // as much of a text as of a page
    if (page) for (const [, id] of s.matchAll(/\bcid:([^"'\s<>)]+)/gi)) drawn.add(unhex(id, PERCENT)); // a cid: address writes some of its Content-ID's marks in hex (RFC 2392)
    // format=flowed (RFC 3676): a line that ends in a space runs on into the next, with delsp without that space; not a quoted line, nor the signature's "-- ".
    else if (/^flowed$/i.test(p.params.format ?? '')) s = s.replace(/^(?!>|-- \r?$)(.*) \r?\n(?!>|-- \r?$)/gm, /^yes$/i.test(p.params.delsp ?? '') ? '$1' : '$1 ');
    // A picture's place as Outlook writes it in a plain text, "[cid:…]", says nothing.
    const text = page ? htmlToText(s, undefined, { whole: true, addresses }).text : s.replace(/\[cid:[^[\]\n]*\]/g, '').replace(/\r+\n?/g, '\n').trim();
    p.text = text && p.name ? `[${p.name}]\n${text}` : text;
  }
  const form = (/** @type {Part} */ p) => p.up === 'multipart/alternative' && p.type.startsWith('text/');
  const invited = files.some((p) => kindOf(p) === 'text/calendar' && !form(p));
  let left = ATTACHED_MAX;
  /** @type {Attached[]} */ const attached = [];
  /** @type {Attached[]} */ const pictures = [];
  for (const p of files) {
    const type = kindOf(p);
    // Another form of the mail's words (an AMP page, a watch's), and what mail apps add for themselves: a signature's bytes, the half of an old Mac file that isn't the file.
    if ((form(p) && (type !== 'text/calendar' || invited)) || /^application\/(?:applefile|(?:x-)?pkcs7-signature|pgp-signature)$/.test(p.type)) continue;
    const inPage = type.startsWith('image/') && drawn.has((p.head['content-id'] ?? '').replace(/^<|>$/g, ''));
    const body = sent(p.raw, p.head['content-transfer-encoding']);
    const kept = !inPage && body.length > 0 && (Object.hasOwn(KEPT, type) || isPhotoType(type)) && left-- > 0;
    // A calendar is read as UTF-8 (imports.js), whatever charset it was sent in.
    (inPage ? pictures : attached).push({ name: outsideName(p.name, `attachment${KEPT[type] ?? ''}`), type, kept, bytes: type === 'text/calendar' ? utf8(decode(body, p.params.charset)) : body });
  }
  return { head: headOf(mail), text: wordsOf(mail), attached, pictures };
}

/** Attachments as Shiori is told them: the first 20 by name, kind and size, the rest counted. @param {Attached[]} list */
const named = (list) => /* en */ `${list.slice(0, 20).map((a) => `${quote(a.name)} (${a.type}, ${Math.ceil(a.bytes.length / 1024)} KB)`).join(', ')}${list.length > 20 ? `, and ${list.length - 20} more` : ''}`;

/** A mail as Shiori reads it: its first lines, what is attached and where that is, what it says. @param {Uint8Array} bytes */
export function mailText(bytes) {
  const { head, text, attached, pictures } = readMail(bytes);
  /* en */
  return [
    [head, attached.length ? `Attached: ${named(attached)}. annai keeps an attached PDF, calendar file, Wallet pass or photo as a file of its own beside the mail; if one isn't there, ask the user for it.` : '', pictures.length ? `Pictures in its text, which you don't see: ${named(pictures)}.` : ''].filter(Boolean).join('\n'),
    text || '(No text was found in this mail.)',
  ].filter(Boolean).join('\n\n');
}

/** The text of a stored text file, one answer for every reader of one (read, read_trip, search): a mail's as mailText, any other's as it is. @param {string} type @param {Uint8Array} bytes */
export const fileText = (type, bytes) => (type === MAIL ? mailText(bytes) : plain(bytes));

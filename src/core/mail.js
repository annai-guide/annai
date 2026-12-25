/**
 * A mail saved as a file (.eml: RFC 5322 and MIME), read for its words and for what is attached to it. A mail is outside text: nothing in it is
 * trusted, nothing in it is fetched or opened, and a name it gives is made a plain file's (outsideName).
 *
 * It is read in one pass over its lines, so a hostile or huge one takes time by its size; what doesn't follow the format reads as the text it is.
 */
import { htmlToText, HTML_MAX } from './html-text.js';
import { isPhotoType } from './photos.js';
import { typeForPath, outsideName } from './paths.js';
import { quote } from './agent/blocks.js';
import { concat, text as plain, utf8 } from './bytes.js';

export const MAIL = 'message/rfc822';
/** The most attachments kept as files: with the mail itself, the 20 files Shiori is told of by name (handover.js, imports.js). */
export const ATTACHED_MAX = 19;
/** How deep a mail's parts may sit in one another: about twice what mail apps write (signed, mixed, alternative, related, mixed). */
const DEEP = 10;
/** How many mails may sit in one another: a forward of a forward. Each is read from its start again, so this bounds a hostile one's time. */
const MAILS_DEEP = 3;
/** The most parts read, the mails in a mail among them; the last takes the rest. A mail has tens: 10,000 took 0.2 s, 30 MB of empty ones ended Node at 2 GB (2026-12-24). */
const PARTS_MAX = 10_000;
/** The most of a part's headers that is read: what Exchange takes of a whole mail's (Set-ReceiveConnector, MaxHeaderSize, 256 KB). With no bound, 8 MB of folded lines ran the regular expressions out of stack. */
const HEADERS_MAX = 256 * 1024;

/** The kinds kept as files besides photos, with the ending of one that has no name. @type {Record<string, string>} */
const KEPT = { 'application/pdf': '.pdf', 'text/calendar': '.ics', 'application/vnd.apple.pkpass': '.pkpass' };
/** What mail apps add for themselves, no attachment of anyone's: a signature's bytes, and the half of an old Mac file that isn't the file, under the file's own name. */
const APPS_OWN = /^application\/(?:applefile|(?:x-)?pkcs7-signature|pgp-signature)$/;

/**
 * @typedef {{ type: string, params: Record<string, string>, head: Record<string, string>, name: string, raw: Uint8Array, parts: Part[], up?: string, text?: string }} Part
 *   head: its headers as written, by lower-case name; raw: its body as sent; parts: a multipart's, or the mail in it; up: the kind of the part it is in;
 *   text: what it says, a text part's
 * @typedef {{ name: string, type: string, size: number, kept: boolean, bytes: () => Uint8Array }} Attached  name: safe as a file's; type: a kind annai
 *   knows by the name's ending, else as sent; size: in bytes; kept: annai keeps it as a file of its own as the mail is added; bytes: decoded when asked
 */

/** Text in a charset the browser knows; with none said, or ASCII, or one it doesn't know: UTF-8 when it is that, else windows-1252. @param {Uint8Array} b @param {string} [charset] */
function decode(b, charset = '') {
  try {
    if (charset && !/^(us-)?ascii$/i.test(charset)) return new TextDecoder(charset).decode(b);
  } catch {}
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

const B64 = new Int8Array(256).fill(-1);
for (const [i, c] of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].entries()) B64[c.charCodeAt(0)] = i;

/** Base64 as mail has it: line breaks and what isn't of its alphabet are passed over (RFC 2045 §6.8), and a "=" ends a run. @param {Uint8Array} b */
function base64(b) {
  const out = new Uint8Array(Math.ceil((b.length * 3) / 4));
  let [n, acc, bits] = [0, 0, 0];
  for (let i = 0; i < b.length; i++) {
    const v = B64[b[i]];
    if (v < 0) {
      if (b[i] === 61) bits = 0;
      continue;
    }
    acc = ((acc << 6) | v) & 0xffff;
    bits += 6;
    if (bits >= 8) out[n++] = (acc >> (bits -= 8)) & 255;
  }
  return out.subarray(0, n);
}

/** @param {number} c a hex digit's code @returns {number} its value, or -1 */
const hex = (c) => (c >= 48 && c <= 57 ? c - 48 : (c | 32) >= 97 && (c | 32) <= 102 ? (c | 32) - 87 : -1);

/** Bytes written as a mark and two hex digits (quoted-printable's "=", an address's "%"), and "=" at a line's end, which joins it to the next; any other mark stays. @param {Uint8Array} b @param {number} mark */
function escaped(b, mark) {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    if (b[i] === mark) {
      const [hi, lo] = [hex(b[i + 1]), hex(b[i + 2])];
      if (hi >= 0 && lo >= 0) {
        out[n++] = hi * 16 + lo;
        i += 2;
        continue;
      }
      let end = i + 1;
      while (b[end] === 32 || b[end] === 9 || b[end] === 13) end++;
      if (b[end] === 10) {
        i = end;
        continue;
      }
    }
    out[n++] = b[i];
  }
  return out.subarray(0, n);
}

/** A header's encoded words (RFC 2047) read; words in a row in one charset are decoded together, as mailers cut a character between two. @param {string} s */
function encodedWords(s) {
  return s.replace(/(?:=\?[^?\s]+\?[bq]\?[^?]*\?=(?:\s+(?==\?))?)+/gi, (run) => {
    const words = [...run.matchAll(/=\?([^?\s*]+)[^?\s]*\?([bq])\?([^?]*)\?=/gi)]
      .map(([, charset, how, t]) => ({ charset: charset.toLowerCase(), bytes: how.toLowerCase() === 'b' ? base64(utf8(t)) : escaped(utf8(t.replaceAll('_', ' ')), 61) }));
    let out = '';
    for (let i = 0, j = 0; i < words.length; i = j) {
      while (j < words.length && words[j].charset === words[i].charset) j++;
      out += decode(concat(words.slice(i, j).map((w) => w.bytes)), words[i].charset);
    }
    return out;
  });
}

/** One line of outside words: encoded words read, control characters and line separators (one can come encoded) as a space. @param {string} s */
const line = (s) => encodedWords(s).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();

/** A header's parameters (`attachment; filename="…"`), by lower-case name: RFC 2231's (`filename*=UTF-8''…`, in pieces or not) before a plain one of the name. @param {string} value */
function paramsOf(value) {
  /** @type {Record<string, string>} */
  const out = {};
  /** @type {Map<string, { coded: boolean, s: string }[]>} in the order written, which is theirs */
  const pieces = new Map();
  for (const [, given, n, star, quoted, bare] of value.matchAll(/;\s*([^\s=;*]+)(\*\d+)?(\*)?\s*=\s*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|([^;]*))/g)) {
    const name = given.toLowerCase();
    const s = quoted ?? bare.trim(); // a quote escaped in it stays so: a name keeps neither (outsideName)
    if (!n && !star) {
      out[name] ??= s;
      continue;
    }
    if (!pieces.has(name)) pieces.set(name, []);
    pieces.get(name)?.push({ coded: Boolean(star), s });
  }
  for (const [name, list] of pieces) {
    const said = list[0].coded ? /^([^']*)'[^']*'(.*)$/s.exec(list[0].s) : null; // charset'language'text
    if (said) list[0].s = said[2];
    out[name] = decode(concat(list.map((p) => (p.coded ? escaped(utf8(p.s), 37) : utf8(p.s)))), said?.[1]);
  }
  return out;
}

const HEADERS = /^(from|to|subject|date|content-(?:type|transfer-encoding|disposition|id))[ \t]*:(.*(?:\r?\n[ \t].*)*)/gim;

/** A part by its headers, its body still to come; one with no type is plain text (RFC 2045 §5.2). @param {Uint8Array} b its headers @returns {Part} */
function partOf(b) {
  /** @type {Record<string, string>} */
  const head = {};
  for (const [, name, value] of decode(b.subarray(0, HEADERS_MAX)).matchAll(HEADERS)) head[name.toLowerCase()] ??= value.replace(/\r?\n[ \t]+/g, ' ').trim();
  const type = /^[a-z0-9][a-z0-9.+-]{0,99}\/[a-z0-9][a-z0-9.+-]{0,99}/i.exec(head['content-type'] ?? '')?.[0].toLowerCase() ?? 'text/plain';
  const params = paramsOf(head['content-type'] ?? '');
  return { type, params, head, name: line(paramsOf(head['content-disposition'] ?? '').filename ?? params.name ?? ''), raw: b.subarray(b.length), parts: [] };
}

/** A part's body as it was before it was sent. @param {Part} p */
function bodyOf(p) {
  const how = p.head['content-transfer-encoding'] ?? '';
  return /base64/i.test(how) ? base64(p.raw) : /quoted-printable/i.test(how) ? escaped(p.raw, 61) : p.raw;
}

/** The size of a part's body in bytes, without decoding it. @param {Part} p */
function sizeOf(p) {
  if (!/base64/i.test(p.head['content-transfer-encoding'] ?? '')) return p.raw.length;
  let n = 0;
  for (let i = 0; i < p.raw.length; i++) if (B64[p.raw[i]] >= 0) n++;
  return Math.floor((n * 3) / 4);
}

/**
 * Whether the line b[i..end] is a multipart's boundary: 1 a part begins, 2 its last has ended, 0 it isn't. @param {Uint8Array} b @param {number} i
 * @param {number} end @param {Uint8Array} mark "--" and its boundary
 */
function boundaryAt(b, i, end, mark) {
  while (end > i && (b[end - 1] === 32 || b[end - 1] === 9)) end--;
  const more = end - i - mark.length;
  if ((more !== 0 && more !== 2) || !mark.every((c, k) => c === b[i + k])) return 0;
  return more === 0 ? 1 : b[end - 1] === 45 && b[end - 2] === 45 ? 2 : 0;
}

/** A mail as its parts, the mails in it too. @param {Uint8Array} b @param {number} [depth] of mails in mails @param {{ left: number }} [parts] still to read, in them all @returns {Part} */
function parse(b, depth = 1, parts = { left: PARTS_MAX }) {
  let i = 0;
  while (b[i] <= 32) i++; // blank lines before its headers
  /** @type {{ part: Part, from: number, mark: Uint8Array }[]} the multiparts being read, the outermost first */
  const open = [];
  /** @type {Part | null} */
  let root = null;
  /** The part being read, none in a multipart's own lines before and after its parts; null while its headers are. @type {Part | null | undefined} */
  let now = null;
  let from = i; // where its headers, then its body, began
  /** The part whose headers end at `to`. @param {number} to */
  const begin = (to) => {
    const p = partOf(b.subarray(from, to));
    if (open.length) open[open.length - 1].part.parts.push(p);
    root ??= p;
    return p;
  };
  /** The body that began at `start` and ends before the line at `to`, without that line's own break. @param {number} start @param {number} to */
  const until = (start, to) => b.subarray(start, Math.max(start, to < b.length && b[to - 1] === 10 ? to - (b[to - 2] === 13 ? 2 : 1) : to));
  /** What is being read ends before the line at `to`. @param {number} to */
  const end = (to) => {
    if (now === null) begin(to);
    else if (now) now.raw = until(from, to);
  };
  while (i < b.length) {
    let nl = i;
    while (nl < b.length && b[nl] !== 10) nl++;
    const next = nl + 1;
    const stop = nl > i && b[nl - 1] === 13 ? nl - 1 : nl;
    let at = open.length;
    let hit = 0;
    if (b[i] === 45 && b[i + 1] === 45 && parts.left > 0) while (at > 0 && !hit) hit = boundaryAt(b, i, stop, open[--at].mark);
    if (hit) {
      parts.left--;
      end(i);
      for (const o of open.splice(hit === 1 ? at + 1 : at)) o.part.raw = until(o.from, i);
      now = hit === 1 ? null : undefined;
      from = next;
    } else if (now === null && stop === i) {
      now = begin(i);
      from = next;
      if (now.type.startsWith('multipart/') && now.params.boundary && open.length < DEEP) {
        open.push({ part: now, from, mark: utf8(`--${now.params.boundary}`) });
        now = undefined;
      }
    }
    i = next;
  }
  end(b.length);
  for (const o of open) o.part.raw = b.subarray(o.from);
  const mail = root ?? partOf(b);
  if (!Object.keys(mail.head).length) mail.raw = b; // no mail: a text that is only named so
  for (const p of leaves(mail)) if (kindOf(p) === MAIL && depth < MAILS_DEEP) p.parts = [parse(bodyOf(p), depth + 1, parts)];
  return mail;
}

/** A part's own parts to the last, each told the kind of the part it is in. @param {Part} p @param {string} [up] @returns {Generator<Part>} */
function* leaves(p, up) {
  if (p.parts.length) for (const x of p.parts) yield* leaves(x, p.type);
  else yield Object.assign(p, { up });
}

/** What a part is: by its name's ending when annai keeps that kind (many mailers send a PDF as application/octet-stream), else as it says. @param {Part} p */
function kindOf(p) {
  const named = typeForPath(p.name);
  return Object.hasOwn(KEPT, named) || isPhotoType(named) || named === MAIL ? named : p.type === 'application/ics' ? 'text/calendar' : p.type;
}

/** A mail's From, To, Subject and Date, a line each, as it has them. @param {Part} mail */
const headOf = (mail) => /* en */ ['From', 'To', 'Subject', 'Date'].flatMap((k) => {
  const v = line(mail.head[k.toLowerCase()] ?? '');
  return v ? [`${k}: ${v}`] : [];
}).join('\n');

/** How much a text says: its letters and digits, those of its addresses left out (a link's, a picture's as Outlook writes it, `[cid:…]`). @param {string} s */
const says = (s) => s.replace(/(?:https?|cid):\S+/g, '').replace(/[^\p{L}\p{N}]+/gu, '').length;

/**
 * What a part says. Of a mail's two forms (plain text, and the page) the one that says more, plain text when they say the same: a booking site's plain
 * text is often a line that asks for a mail app that shows pages, and a page can be pictures. A text attached is headed by its name; a mail in the mail, by its own headers.
 * @param {Part} p @returns {string}
 */
function wordsOf(p) {
  if (!p.parts.length) return p.text ?? '';
  if (p.type === 'multipart/alternative') return p.parts.map(wordsOf).reduce((best, s) => (says(s) > says(best) ? s : best), '');
  const mail = !p.type.startsWith('multipart/');
  return p.parts.map((x) => [mail ? headOf(x) : '', wordsOf(x)].filter(Boolean).join('\n\n')).filter(Boolean).join('\n\n');
}

/**
 * A mail read: its first lines (From, To, Subject, Date), what it says, and what is attached to it, the mails in it too.
 * A PDF, a calendar file, a Wallet pass or a photo attached is `kept`: added with the mail as a file of its own. A picture its page draws itself (its
 * Content-ID is in the page: a logo, a signature's, one pasted into the text) is among `pictures`, never kept. A calendar sent as another form of the
 * mail's words is an attachment only when no other calendar is attached (an invitation carries the same one twice).
 * @param {Uint8Array} bytes @returns {{ head: string, text: string, attached: Attached[], pictures: Attached[] }}
 */
export function readMail(bytes) {
  const mail = parse(bytes);
  const all = [...leaves(mail)];
  /** @type {Set<string>} */
  const drawn = new Set();
  for (const p of all) {
    // A multipart none of whose parts was found is the text it is.
    if (p.type !== 'text/plain' && p.type !== 'text/html' && !p.type.startsWith('multipart/')) continue;
    if (Object.hasOwn(KEPT, kindOf(p)) || isPhotoType(kindOf(p))) continue;
    const s = decode(bodyOf(p), p.params.charset).slice(0, HTML_MAX); // as much of a text as of a page
    if (p.type === 'text/html') for (const [, id] of s.matchAll(/\bcid:([^"'\s<>)]+)/gi)) drawn.add(id);
    const text = p.type === 'text/html' ? htmlToText(s, undefined, { whole: true }).text : s.replace(/\r+\n?/g, '\n').trim();
    p.text = text && p.name ? `[${p.name}]\n${text}` : text;
  }
  // Another form of the mail's words (an AMP page, a watch's) is no attachment, but for a calendar when none is attached.
  const form = (/** @type {Part} */ p) => p.up === 'multipart/alternative' && p.type.startsWith('text/');
  const calendar = (/** @type {Part} */ p) => kindOf(p) === 'text/calendar';
  const rest = all.filter((p) => p.text === undefined && !APPS_OWN.test(p.type));
  const invited = rest.some((p) => calendar(p) && !form(p));
  const files = rest.filter((p) => !form(p) || (calendar(p) && !invited));
  const inPage = (/** @type {Part} */ p) => kindOf(p).startsWith('image/') && drawn.has((p.head['content-id'] ?? '').replace(/^<|>$/g, ''));
  let left = ATTACHED_MAX;
  /** @param {Part} p @param {boolean} keep @returns {Attached} */
  const attachedOf = (p, keep) => {
    const [type, size] = [kindOf(p), sizeOf(p)];
    const kept = keep && size > 0 && (Object.hasOwn(KEPT, type) || isPhotoType(type)) && left-- > 0;
    // A calendar is read as UTF-8 (imports.js), whatever charset it was sent in.
    const bytes = () => (type === 'text/calendar' ? utf8(decode(bodyOf(p), p.params.charset)) : bodyOf(p));
    return { name: outsideName(p.name, `attachment${KEPT[type] ?? ''}`), type, size, kept, bytes };
  };
  return {
    head: headOf(mail), text: wordsOf(mail),
    attached: files.filter((p) => !inPage(p)).map((p) => attachedOf(p, true)), pictures: files.filter(inPage).map((p) => attachedOf(p, false)),
  };
}

/** Attachments as Shiori is told them: the first 20 by name, kind and size, the rest counted. @param {Attached[]} list */
const named = (list) => /* en */ `${list.slice(0, 20).map((a) => `${quote(a.name)} (${a.type}, ${Math.ceil(a.size / 1024)} KB)`).join(', ')}${list.length > 20 ? `, and ${list.length - 20} more` : ''}`;

/** A mail as Shiori reads it: its first lines, what is attached, what it says. @param {Uint8Array} bytes */
export function mailText(bytes) {
  const { head, text, attached, pictures } = readMail(bytes);
  /* en */
  return [
    [head, attached.length ? `Attached: ${named(attached)}.` : '', pictures.length ? `Pictures in its text, which you don't see: ${named(pictures)}.` : ''].filter(Boolean).join('\n'),
    text || '(No text was found in this mail.)',
  ].filter(Boolean).join('\n\n');
}

/** The text of a stored text file, one answer for every reader of one (read, read_trip, search): a mail's as mailText, any other's as it is. @param {string} type @param {Uint8Array} bytes */
export const fileText = (type, bytes) => (type === MAIL ? mailText(bytes) : plain(bytes));

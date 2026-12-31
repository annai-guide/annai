/**
 * What one half reads of the other (the Koe and Kokoro design): Kokoro reads labelled blocks, their words
 * quoted; Koe reads Kokoro's notes in a marker with its session nonce, every other text's brackets escaped.
 */

import { FILES_ONLY } from '../handover.js';
import { mixedLanguage } from '../languages.js';
import { storedTexts } from './log.js';
import { dueWords } from '../time.js';
import { BREAKS } from '../tsv.js';

/** Text not annai's own, as Koe reads it: no tag of any spelling survives (security reviews). @param {string} text */
export const escapeTags = (text) => String(text ?? '').replace(/</g, '‹').replace(/>/g, '›');

/**
 * Words not annai's, as Koe reads them: no tag, and no line that starts like one of annai's labels, whatever stands before the "[" (spaces, control and format characters,
 * marks, a blank braille cell). Line by line (tsv.js BREAKS), so a long run of any of them costs its length. @param {string} text
 */
export const theirs = (text) => escapeTags(text).replace(/[^\n\v\f\r\u0085\u2028\u2029]+/g, (line) => line.replace(/^([\s\p{C}\p{M}\p{DI}\u2800]*)\[/u, '$1\\['));

/** Words inside a label, quoted, so a label or a new line in them can't pass for annai's (JSON leaves U+0085, U+2028 and U+2029 raw, which read as line breaks). Read back it is the same words, a path too. @param {unknown} text */
export const quote = (text) => JSON.stringify(String(text ?? '')).replace(BREAKS, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/**
 * A note's text with Kokoro's words for the user (tell_koe's for_user) when it only points
 * at them, as Koe sees them nowhere else: it names for_user, or is under half their length. In 2026-11-10's runs a pointer was at most 27% of
 * it and a note holding the answer at least 36%; the cut is half, not between the two, as a pointer missed leaves Koe nothing while one copy
 * too many is one line, and five pointers are too few to trust 27% as their limit. A text that holds them gets no second copy: a live Koe's
 * note with a card passes here twice (Halves' deliver, then wrapNote). @param {string} text @param {string} [forUser]
 */
/* en */ export const noteText = (text, forUser = '') => (forUser && !text.includes(forUser) && (/for_user/i.test(text) || text.length * 2 < forUser.length) ? `${text}\nfor_user: ${forUser}` : text);

/**
 * The words for the user in a note of Kokoro's, as annai shows them when Koe doesn't say it: its for_user, or a `speak` of hers while Koe talked; '' for none. A leading "Say:" (an
 * instruction to Koe) goes, and the first letter is a capital. One reading for the page that lives (halves.js #present) and for the log (transcript.js #owing), so the card settles its note.
 * @param {unknown} why @param {unknown} forUser @param {unknown} text
 */
export const answerIn = (why, forUser, text) => String(forUser || (why === 'gated:speak' && text) || '').replace(/^\s*say\s*:\s*/i, '').trim().replace(/^./u, (c) => c.toUpperCase());

/** A note from Kokoro as Koe reads it, in the one marker Koe trusts; up: annai's line that a card of hers is on the screen (Halves' cardUp). @param {string} text @param {string} nonce @param {{ forUser?: string, up?: string }} [o] */
export function wrapNote(text, nonce, { forUser, up } = {}) {
  return `<from_kokoro id="${nonce}">${escapeTags(`${noteText(text, forUser)}${up ? `\n${up}` : ''}`)}</from_kokoro>`;
}

/** The notes annai writes to a half, which no model wrote (notes between the halves). @type {readonly string[]} */
export const ANNAI_NOTES = Object.freeze(['card', 'kokoro-failed', 'nothing-to-add', 'stopped']);

/** Koe's session nonce, fresh each time annai starts. */
export function newNonce() {
  return [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** @param {string} text @returns {'asks' | 'notes'} */
export function asksOrNotes(text) {
  return /\?\s*$/.test(String(text ?? '')) ? 'asks' : 'notes';
}

/**
 * A card in a line, for the other half: its title and text, else what it holds, cut; then, after the cut and whole, what can be tapped or seen besides: its
 * choices, its links as show takes them, a booking's and a photo's path, and its place as show takes it (a name, an address, lat and lng). Each is JSON under
 * its label, so a comma or a new line inside one stays inside it, and is left out of what a card with no words holds. A half that reads a card without its
 * buttons passes it on without them: it made up choices of its own, and given a link's label alone it made up the address. @param {any} card @param {number} [max]
 */
export function cardText(card, max = 300) {
  const c = card && typeof card === 'object' ? card : {};
  const words = [c.title, c.text].filter((x) => typeof x === 'string' && x.trim()).join(': ');
  const said = (/** @type {unknown} */ x) => typeof x === 'string' && x.trim() !== '';
  const choices = Array.isArray(c.choice) ? c.choice.filter(said) : [];
  const links = Array.isArray(c.links) ? c.links.filter((l) => said(l?.url)).map(({ label, url }) => ({ label, url })) : [];
  const p = c.place;
  const place = p && typeof p === 'object' && typeof p.name === 'string' && p.name.trim()
    ? { name: p.name, ...(typeof p.address === 'string' && p.address.trim() ? { address: p.address } : {}), ...(Number.isFinite(p.lat) && Number.isFinite(p.lng) ? { lat: p.lat, lng: p.lng } : {}) } : null;
  // Named after the cut: the card's field, its label and what it holds.
  const named = /** @type {[string, string, unknown][]} */ ([
    ['choice', 'choices', choices.length && choices],
    ['links', 'links', links.length && links],
    ['booking', 'booking', said(c.booking) && c.booking],
    ['image', 'photo', said(c.image) && c.image],
    ['place', 'place', place],
  ]).filter(([, , v]) => v);
  const held = words || JSON.stringify(named.length ? { ...c, ...Object.fromEntries(named.map(([field]) => [field, undefined])) } : c);
  const cut = held.length > max ? `${held.slice(0, max)}…` : held;
  /* en */ return [cut === '{}' && named.length ? '' : cut, ...named.map(([, label, v]) => `(${label}: ${JSON.stringify(v)})`)].filter(Boolean).join(' ');
}

/** Where the user's own lines are in the log, typed or heard, with the words written down for a heard line later: conversationLines makes them lines. */
export const USER_LINES = Object.freeze(['msg.user', 'heard', 'heard.text']);

/**
 * The conversation's lines among log entries, oldest first, none set aside, each with its words: a heard line's last written down. One reading for the
 * gate, a live session's start, read_trip, the summary's language and the journey. passed: with what a live Koe heard and let pass. @param {import('../types.js').Store} store @param {any[]} events @param {{ passed?: boolean }} [o] @returns {Promise<{ e: any, d: any, text: any }[]>}
 */
export async function conversationLines(store, events, { passed = false } = {}) {
  const all = [];
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) all.push({ e, d: { ...e.data, ...(await storedTexts(store, e)) } });
  const later = new Map(all.filter((x) => x.e.type === 'heard.text').map((x) => [x.d.of, x.d.text]));
  return all.filter(({ e, d }) => e.type !== 'heard.text' && (!d.dismissed || (passed && d.source === 'live')))
    .map(({ e, d }) => ({ e, d, text: e.type === 'heard' ? later.get(d.id) ?? d.text : e.type === 'out.show' ? cardText(d.card) : e.type === 'out.ask' ? d.question : d.text }));
}

/**
 * What a model reads before a line written late (loop.js #sentLate), "" for any other: when they sent it, so "in 20 minutes" counts from then. "not now": after "[sent by the user
 * at …]" Gemini counted from the time of the request (3.6 Flash right in 4 of 8 runs so, in 8 of 8 with these words, 2026-12-23). @param {{ sent?: string }} d the event's data
 */
/* en */ export const sentWords = (d) => (d.sent ? `[the user sent this at ${dueWords(d.sent)}, not now] ` : '');

/** An ask in a line: the question and its options, quoted. @param {any} d */
const askText = (d) => `${quote(d.question)} (options: ${JSON.stringify((Array.isArray(d.options) ? d.options : []).map(String))})`;

/**
 * A line's label, saying which language the line is in where annai is sure of it (languages.js mixedLanguage): "[typed, in English]". Made
 * as a request is built, from the line's own words: nothing is stored. @param {string} label one ending "]" @param {string} text
 */
export const inLanguage = (label, text) => {
  const name = mixedLanguage(text);
  /* en */ return name ? `${label.slice(0, -1)}, in ${name}]` : label;
};

/** A typed line as one Shiori or Kokoro reads it, plain, with a label only where it says the language. @param {string} text */
/* en */ export const plainLine = (text) => (mixedLanguage(text) ? `${inLanguage('[typed]', text)} ${text}` : text);

/**
 * A line annai only heard, now a line of the user's, as a model reads it. Theirs for having said so ("This was for Shiori"); or, `heard`, what they said to her that a
 * page held and this one takes up (loop.js #push: its claim is its own id), which no one said was for her: it reads as what the microphone heard while she worked.
 * @param {string} text @param {boolean} [heard]
 */
/* en */ export const claimLine = (text, heard = false) => `${inLanguage(heard ? '[heard while you were thinking]' : '[the user says this was for you]', text)} ${quote(text)}`;

/**
 * What the user sent, as Koe reads it, in every place it reads it (its transcript, a live session's text turn, the conversation so far,
 * What each half sees): a typed line says so, so it stands apart from a [heard] one; a tap, a claim, a photo alone and files alone
 * say what they are, as the placeholders stored for the last two ("(a photo)", "(files)") are not the user's words.
 * @param {any} d the event's data @param {string} text
 * @param {{ unseen?: boolean, quoted?: boolean, files?: boolean }} [o] files: false where the hand-over line says it (classic Koe's transcript); unseen: this Koe can't look at photos itself; quoted: words as a quoted string, and a photo sent with
 *   them said too (the conversation so far, which holds no picture)
 */
export function koeLine(d, text, { unseen = false, quoted = false, files: showFiles = true } = {}) {
  const words = text === FILES_ONLY || text === '(a photo)' ? '' : text;
  const handed = Array.isArray(d.handed) ? d.handed.length : 0;
  const n = showFiles ? handed : 0;
  // Written while Kokoro was working: the label says so, whatever it holds.
  /* en */ const user = d.meanwhile ? '[meanwhile, the user' : '[the user';
  /* en */ const files = (/** @type {string} */ lead) => (n ? `${lead} handed you ${n === 1 ? 'a file' : `${n} files`}; Kokoro reads them]` : '');
  const body = (/** @type {string} */ x) => (quoted ? escapeTags(quote(x)) : theirs(x));
  /* en */ if (d.chose) return `[the user chose] ${theirs(quote(text))}`;
  if (d.claim) return escapeTags(claimLine(text, d.claim === d.line));
  /* en */ const typed = `${inLanguage(d.meanwhile ? '[meanwhile, the user wrote]' : '[typed]', words)} ${body(words || text)}`;
  /* en */ const photo = d.images?.length ? `sent a photo${unseen ? '; Kokoro sees it' : ''}]` : '';
  /* en */ if (!words && d.coming) return showFiles ? [files(user), "[the user sent photos or files that didn't come through]"].filter(Boolean).join(' ') : '';
  if (!words) return [photo && `${user} ${photo}`, files(user)].filter(Boolean).join(' ') || (handed ? '' : typed);
  /* en */ return `${typed}${quoted && photo ? ` [the user ${photo}` : ''}${n ? ` ${files('[the user')}` : ''}`;
}

/**
 * A dismissed heard line's label, by what happened: in a live session it means only that the model said nothing, and nobody judged the
 * words; elsewhere the gate judged them. Read from source, so a stored line needs no change. @param {any} d the event's data @param {string} half
 */
export function asideLabel(d, half) {
  /* en */ if (d.source === 'live') return half === 'kokoro' ? "[heard, Koe didn't answer]" : "[heard, you didn't answer]";
  /* en */ return '[heard, not meant for you]';
}

/** Koe's quick tools that change something: Kokoro reads annai's result for each that worked, or both halves set one reminder (real models). */
const KOE_CHANGES = ['watch_set', 'watch_cancel', 'write', 'edit', 'patch'];

/**
 * Kokoro's block for an event of the conversation it didn't write: what the user typed (to Koe), what
 * Koe said, showed and asked, what Koe changed, Koe's notes, and annai's instruction blocks. Null: not a block of Kokoro's.
 * @param {any} e @param {Record<string, string>} texts its texts, stored ones included
 * @returns {string | null}
 */
export function blockFor(e, texts) {
  const d = e.data ?? {};
  const text = String(texts.text ?? '');
  if (e.type === 'msg.user' && d.split) {
    if (d.claim) return claimLine(text);
    if (d.chose) /* en */ return `[the user chose] ${quote(text)}`;
    if (d.images?.length) /* en */ return text && text !== '(a photo)' ? `${inLanguage('[the user sent a photo]', text)} ${quote(text)}` : '[the user sent a photo]';
    /* en */ return `${inLanguage('[the user typed]', text)} ${quote(text)}`;
  }
  if (d.half === 'koe' && e.type === 'out.speak') /* en */ return `${d.voice ? '[Koe said aloud]' : '[Koe said]'} ${quote(text)}`;
  if (d.half === 'koe' && e.type === 'out.show') /* en */ return `[Koe showed] ${quote(cardText(d.card))}`;
  if (d.half === 'koe' && e.type === 'out.ask') /* en */ return `[Koe asked] ${askText(d)}`;
  if (e.type === 'note' && d.from === 'koe') /* en */ return `[Koe ${asksOrNotes(text)}] ${quote(text)}`;
  // annai's own words for what was done (the result), never Koe's call, whose words (a reminder's text) are Koe's.
  if (e.type === 'tool.result' && d.half === 'koe' && d.ok !== false && KOE_CHANGES.includes(d.name)) return `[Koe's ${d.name}] ${quote(texts.content)}`;
  if (e.type === 'halves') return `[annai] ${text}`;
  return null;
}

/**
 * Koe's line for what Shiori said to the user without it (Kokoro talking directly, while Koe was down
 * or before Shiori was two halves, or Koe in a live session), so Koe knows what was said. Null: not one.
 * @param {any} e @param {Record<string, string>} texts @returns {string | null}
 */
export function saidWithout(e, texts) {
  const d = e.data ?? {};
  if (d.half === 'koe' && !d.live) return null;
  if (e.type === 'out.speak') /* en */ return `[said to the user] ${quote(texts.text)}`;
  if (e.type === 'out.show') /* en */ return `[shown to the user] ${quote(cardText(d.card, Infinity))}`; // whole: they may ask Koe about any of it
  if (e.type === 'out.ask') /* en */ return `[asked the user] ${askText(d)}`;
  return null;
}

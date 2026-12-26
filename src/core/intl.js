// How annai formats for people (localization design, section 4): one set of Intl helpers, each formatter made once per locale.
// The locale is the screens' language with the phone's region (l10n.js): English screens on a German phone format as en-DE.
import { t, tc, locale, lang } from './l10n.js';
import { LANGUAGES, displayCode } from './languages.js';

export { locale };

/** @type {Map<string, any>} */
const made = new Map();

/** An Intl formatter of this locale, made once. @param {any} Ctor @param {object} [options] */
function make(Ctor, options = {}) {
  const id = `${Ctor.name}|${locale()}|${JSON.stringify(options)}`;
  let f = made.get(id);
  if (!f) made.set(id, f = new Ctor(locale(), options));
  return f;
}

/** A full stop or an ellipsis at a text's end (any closing quotes or brackets after it): a sentence that ends there. */
const ENDED = /[。．！？!?.…][)\]）」』"'”’]*$/;
/**
 * A Latin word's own end ("20s.", "Found.", "wait…", `done?"`, and a closer before the stop: "'high'.", "(see docs).", "100%."), and a
 * text that starts with a Latin word ("Haiku", "(code 5)").
 */
const LATIN_END = /[\p{Script=Latin}\d][)\]"'”’%`]*[.!?…]+[)\]"'”’]*$/u;
const LATIN_START = /^[^\p{L}\p{N}]*[\p{Script=Latin}\d]/u;
/**
 * Sentences side by side, the empty and the blank left out: a message, so Chinese and Japanese drop the space. Every part but the last
 * is ended as a sentence here (asSentence), so outside words with no stop of their own (a plugin's error, say) never run into the next
 * one and no caller has to end them; the last is left as it is (a status line has no stop). A Latin end before a Latin start keeps its
 * space in every language, as Japanese and Chinese keep one between two Latin words ("…in 20s. Haiku：…"). @param {...string} parts
 */
export function sentences(...parts) {
  const some = parts.filter(Boolean).map(String).filter((p) => p.trim());
  const ended = some.map((p, i) => (i < some.length - 1 ? asSentence(p) : p));
  return ended.length ? ended.reduce((a, b) => (LATIN_END.test(a) && LATIN_START.test(b) ? `${a} ${b}` : tc('sentences')`${a} ${b}`)) : '';
}
/** What sentences() puts between two: a space, or nothing in Chinese and Japanese; for a sentence drawn apart, as one in bold. */
export const sentenceGap = () => sentences('.', '.').replace(/[.\u2068\u2069]/g, '');
/**
 * A text as a sentence of its own, ended as sentences() reads an end: a full stop after it (a 。 on Japanese and Chinese screens, so no
 * ASCII stop is left before a Japanese sentence or glued to a Latin name after it) unless it ends as one does (ENDED), so the
 * next sentence is joined as after any other; '' for no words, so no empty sentence is left. A plugin's error is no sentence. A colon
 * left at the end (a frame made with blank words, "Starting failed: ") is dropped before the stop, so the frame reads as a sentence
 * of its own ("Starting failed.") in every language and no caller keeps a second row for it; a third party's lead-in ("Steps:")
 * before another part reads "Steps." too.
 * @param {string} text @param {boolean} [english] annai's English for a model and the log, whatever the screens' language: a "." always
 */
export function asSentence(text, english = false) {
  const s = text.trimEnd().replace(/[:：]$/, '').trimEnd();
  return !s || ENDED.test(s) ? s : `${s}${!english && /^(ja|zh)(-|$)/.test(lang()) ? '。' : '.'}`;
}

/** A number the way this language writes it. @param {number} n @param {Intl.NumberFormatOptions} [options] */
export const num = (n, options) => make(Intl.NumberFormat, options).format(n);

/** This language's mark of a kind, from how it writes 1,234.5. @param {'group' | 'decimal'} type */
const signOf = (type) => make(Intl.NumberFormat).formatToParts(1234.5).find((p) => p.type === type)?.value ?? '';

/** A number as a field shows it, whole and with this language's decimal sign; empty for none. @param {unknown} n */
export const numField = (n) => (typeof n === 'number' && Number.isFinite(n) ? String(n).replace('.', signOf('decimal')) : '');

/**
 * A number typed by a person: "1,5" in German, "1,500" in English, "1.5" anywhere, full-width digits too. Only digits and marks make
 * one. The last mark is the decimal sign; the marks before it must be this language's group mark, with 1 to 999 and then groups of three
 * ("1,234,567.5"); a lone group mark counts as thousands only so ("1,500", not "0,500"). Anything else is NaN, not a guess.
 * @param {unknown} text @returns {number} NaN when it isn't a number
 */
export function parseNum(text) {
  const s = String(text ?? '').normalize('NFKC').replace(/[\s'’]/g, '').replace(/^\u2212/, '-');
  const m = /^([+-]?)(\d[\d.,]*|[.,]\d+)$/.exec(s);
  if (!m) return NaN;
  const parts = m[2].split(/[.,]/);
  const marks = m[2].match(/[.,]/g) ?? [];
  if (!marks.length) return Number(s);
  const group = signOf('group');
  const last = marks.at(-1);
  const head = parts.slice(0, -1);
  const tail = parts.at(-1) ?? '';
  const thousands = (/** @type {string[]} */ ps) => /^[1-9]\d{0,2}$/.test(ps[0]) && ps.slice(1).every((p) => p.length === 3);
  if (marks.slice(0, -1).some((x) => x !== group) || (marks.length > 1 && !thousands(head))) return NaN;
  const grouped = last === group && tail.length === 3 && thousands(head);
  if (marks.length > 1 && last === group && !grouped) return NaN;
  return Number(`${m[1]}${head.join('')}${grouped ? '' : '.'}${tail}`);
}

/**
 * An amount for people: "$1.23", and "$0.0042" below a cent (two significant digits, which Japanese would round to $0.00).
 * @param {number} amount @param {string} [currency] @param {Intl.NumberFormatOptions} [options] to change the digits above a cent
 */
export function money(amount, currency = 'USD', options = {}) {
  try {
    return num(amount, { style: 'currency', currency, ...(amount && Math.abs(amount) < 0.01 ? { maximumSignificantDigits: 2 } : options) });
  } catch {
    return `${amount} ${currency}`; // not a currency code
  }
}

const BYTES = ['byte', 'kilobyte', 'megabyte', 'gigabyte'];
/** "512 bytes", "1.5 kB", "5.0 MB", "12 MB": a size in bytes, by 1024s. @param {number} n */
export function size(n) {
  let i = 0;
  let v = n;
  while (v >= 1024 && i < BYTES.length - 1) {
    v /= 1024;
    i++;
  }
  const digits = i && v < 10 ? 1 : 0;
  return num(v, { style: 'unit', unit: BYTES[i], unitDisplay: i ? 'short' : 'long', minimumFractionDigits: digits, maximumFractionDigits: digits });
}

const MILES = new Set(['US', 'GB', 'LR', 'MM']);
/** @type {'km' | 'mi' | null} the Distances choice; null: by region */
let chosen = null;
/** Sets the Distances choice: 'km', 'mi', else Automatic. @param {unknown} unit */
export function setDistances(unit) { chosen = unit === 'km' || unit === 'mi' ? unit : null; }
/** "26 mi" or "42 km": the Distances choice, else miles where the locale's region uses them. @param {number} km */
export function distance(km) {
  const miles = chosen ? chosen === 'mi' : MILES.has(new Intl.Locale(locale()).maximize().region ?? '');
  const n = miles ? km / 1.609344 : km;
  return num(n, { style: 'unit', unit: miles ? 'mile' : 'kilometer', unitDisplay: 'short', maximumFractionDigits: n < 10 ? 1 : 0 });
}

/**
 * "250 ms", "1.4 sec" (seconds show a tenth), "25 min", and from an hour "2 hr, 10 min" (Intl.DurationFormat, Safari 16.4; minutes
 * elsewhere). The unit is chosen after rounding: 999.6 ms is "1.0 sec", 59.96 s is "1 min", 59.99 min is "1 hr".
 * @param {number} ms @param {'short' | 'long' | 'narrow'} [style]
 */
export function duration(ms, style = 'short') {
  const unit = (/** @type {string} */ u, /** @type {number} */ n, digits = 0) => num(n, { style: 'unit', unit: u, unitDisplay: style, minimumFractionDigits: digits, maximumFractionDigits: digits });
  if (Math.round(ms) < 1000) return unit('millisecond', Math.round(ms));
  if (Math.round(ms / 100) < 600) return unit('second', Math.round(ms / 100) / 10, 1);
  const tenths = Math.round(ms / 6000);
  const Durations = /** @type {any} */ (Intl).DurationFormat;
  if (tenths < 600 || typeof Durations !== 'function') return num(tenths / 10, { style: 'unit', unit: 'minute', unitDisplay: style, maximumFractionDigits: 1 });
  const m = Math.round(ms / 60_000);
  return make(Durations, { style }).format({ hours: Math.floor(m / 60), minutes: m % 60 });
}

/** Seconds, to a tenth, however short: "0.9 seconds of speech". @param {number} ms @param {'short' | 'long' | 'narrow'} [style] */
export const seconds = (ms, style = 'short') => num(Math.round(ms / 100) / 10, { style: 'unit', unit: 'second', unitDisplay: style, minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** @type {[Intl.RelativeTimeFormatUnit, number][]} */
const UNITS = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];

/** "2 hours ago", "yesterday", "just now", and "in 1 minute" for something under a minute ahead. @param {number} ts @param {number} [now] */
export function relTime(ts, now = Date.now()) {
  const diff = (ts - now) / 1000;
  const found = UNITS.find(([, s]) => Math.abs(diff) >= s);
  const rtf = () => make(Intl.RelativeTimeFormat, { numeric: 'auto' });
  if (found) return rtf().format(Math.round(diff / found[1]), found[0]);
  return diff > 0 ? rtf().format(1, 'minute') : t`just now`;
}

/**
 * The first instant at which relTime(ts, ...) says something other than it says at now: where its rounded count or its unit changes. A screen that
 * shows it draws again then. Under a minute ahead it says "in 1 minute" until ts, and after ts "just now" for a minute. @param {number} ts @param {number} [now]
 */
export function relChange(ts, now = Date.now()) {
  const diff = (ts - now) / 1000;
  const ahead = diff > 0;
  const i = UNITS.findIndex(([, s]) => Math.abs(diff) >= s);
  if (i < 0) return ahead ? ts : ts + 60_000;
  const s = UNITS[i][1];
  const k = Math.abs(Math.round(diff / s)); // as relTime rounds: halves toward later
  // Ahead: down to (k - 1/2) units, or to one unit when k is 1 (the next unit down speaks then; a minute says "in 1 minute" to the end).
  if (ahead) return i === UNITS.length - 1 && k === 1 ? ts : ts - (k === 1 ? s : (k - 0.5) * s) * 1000;
  // Behind: up to (k + 1/2) units, or to the next unit up, whichever comes first.
  return ts + Math.min((k + 0.5) * s, i > 0 ? UNITS[i - 1][1] : Infinity) * 1000;
}

const PLAIN_DAY = /** @type {Intl.DateTimeFormatOptions} */ ({ month: 'short', day: 'numeric', timeZone: 'UTC' });
/** "Nov 25", or "Wed, Nov 25": a plain date (YYYY-MM-DD) as written, with no time-zone shift. @param {string} key @param {boolean} [weekday] */
export const day = (key, weekday = false) => make(Intl.DateTimeFormat, weekday ? { ...PLAIN_DAY, weekday: 'short' } : PLAIN_DAY).format(Date.parse(`${key}T00:00:00Z`));

/** "Nov 25 – 29" for plain dates (YYYY-MM-DD), shown as written, with no time-zone shift. @param {string} start @param {string} [end] */
export function dateRange(start, end) {
  return end ? make(Intl.DateTimeFormat, PLAIN_DAY).formatRange(Date.parse(`${start}T00:00:00Z`), Date.parse(`${end}T00:00:00Z`)) : day(start);
}

/**
 * "Nov 25, 2026, 7:04 PM": an instant on this device's clock, or in a zone. @param {number | Date} at @param {string} [tz]
 * @param {Intl.DateTimeFormatOptions} [options] what to show, the date and the time at medium length when it isn't said
 */
export const when = (at, tz, options = { dateStyle: 'medium', timeStyle: 'short' }) => make(Intl.DateTimeFormat, tz ? { ...options, timeZone: tz } : options).format(at);

/** "Wed, 25 Nov, 10:30": an instant in a zone, on a 24-hour clock, as the Replay and the Simulate clocks show it. @param {number} at @param {string} [tz] */
export const dayClock = (at, tz) => when(at, tz, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** A zone by a name people use at an instant: "PT", "Japan Time", never "America/Los_Angeles". @param {number} at @param {string} tz */
export const zone = (at, tz) => make(Intl.DateTimeFormat, { timeZone: tz, timeZoneName: 'shortGeneric' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? tz;

/** "a, b and c", "a, b, or c", or plain "a, b, c" (Japanese "a、b、c"). @param {string[]} items @param {'and' | 'or' | 'plain'} [kind] */
export const list = (items, kind = 'and') => make(Intl.ListFormat, kind === 'plain' ? { type: 'conjunction', style: 'narrow' } : { type: kind === 'or' ? 'disjunction' : 'conjunction' }).format(items);

/**
 * A language's name in the interface language ("Japanese", "日本語"). English screens keep annai's own English names ("Chinese
 * (Simplified)", not the browser's "Chinese"), and so does any language the browser can't name. @param {string} id
 */
export function languageName(id) {
  const ours = LANGUAGES.find((l) => l.id === id)?.name;
  if (ours && lang().split('-')[0] === 'en') return ours;
  let name;
  try {
    name = make(Intl.DisplayNames, { type: 'language' }).of(displayCode(id));
  } catch { /* not a code Intl knows */ }
  return name && name !== id ? name : ours ?? id;
}

/** For sorting words in this language's order. @param {string} a @param {string} b */
export const sortWords = (a, b) => make(Intl.Collator).compare(a, b);

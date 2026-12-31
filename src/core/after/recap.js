import { readJourney, NAMED_M } from './journey.js';
import { STAY_MIN } from './route.js';
import { meters } from '../live/geo.js';
import { tsv } from '../tsv.js';
import { dayIn, timeIn } from '../time.js';
import { record } from '../agent/log.js';
import { blobBytes } from '../reach.js';
import { modelOf } from '../llm/config.js';
import { stricter } from '../agent/refusals.js';
import { PhotoCopies, requestLimits } from '../request-photos.js';
import { photoSettings } from '../photos.js';
import { readAppSettings } from '../settings.js';
import { toBase64, fromBase64 } from '../bytes.js';
import { ME } from '../scopes.js';
import { fixedWords } from '../plan.js';
import { AllFailedError, failedText } from '../llm/fallback.js';
import { ProviderError, explain } from '../llm/contract.js';
import { t } from '../l10n.js';
import { sentences } from '../intl.js';
import { summaryLanguage } from '../agent/compaction.js';
import { languageSettings, NATIVE } from '../languages.js';
import { thrownWords } from '../errors.js';

/**
 * The recap (spec §13): the utility model writes /trip/recap.md from the trip as it went (the
 * journey), its notes and memory, and a few photos. The road goes as stays and moves in words and
 * TSV (§4.7), never as its location points. Shiori can tell it by voice (TELL_RECAP).
 * @typedef {import('./journey.js').Journey} Journey
 * @typedef {import('./journey.js').Entry} Entry
 */

export const RECAP_FILE = '/recap.md';
/** Photos sent with it at most… */
export const RECAP_PHOTOS = 6;
/**
 * …in at most this many characters of base64 (4 MiB): the room they had at Housekeeping's default, half of its Largest request's 8 MiB, from the
 * recap's first version (2026-10-16) until that field went (2026-11-26), so a recap sends what it sent. Six copies at the default photo size
 * (256 KiB, about 341 KiB as base64) take half of it; it binds only when Settings → Photos sends photos over about 512 KiB each.
 */
export const PHOTO_ROOM = 4 * 2 ** 20;
/** The text sent, at most (about 17,000 tokens). */
export const RECAP_CHARS = 60_000;
/** Each card and message, at most. */
export const LINE_CHARS = 300;
/** Each note and the trip's memory, at most. */
export const NOTE_CHARS = 4000;

/**
 * The model's instructions: English, as every model's are (localization design, section 7). The highlights' heading is described, not quoted: quoted, it
 * stayed "## Highlights" in English in every Japanese recap (7 of 7, Gemini 3.5 Flash Lite, 2026-11-17); the native-speaker sentence (NATIVE) gave the title
 * and the days Japanese words, and the prose fewer translated turns.
 */
export const RECAP_SYSTEM = /* en */ 'You write the recap of a trip for the traveler who took it, from what the annai app recorded on the way: '
  + 'where they stayed and for how long, how they moved between, the stamps they earned at places they visited, what they said and what Shiori, their guide, showed them, '
  + 'their notes, and some of their photos. Write Markdown: a first line "# " with a title for the trip; then one "## " section for each day, in order, '
  + 'telling the day in a few short paragraphs: the places, what happened there, and the photos by their paths where they belong; '
  + 'then a last "## " section, its heading the trip\'s highlights in the recap\'s language, with three to five short bullet points. Be warm, concrete and brief, about 150 words a day. '
  + 'Use only what the record says, and leave out what you don\'t know rather than guess. '
  + 'Never write coordinates: name a stop that has no name by what the record says around it, or call it a stop. Shiori may read the recap aloud, so write sentences that are easy to say. '
  + `Write in the language the record names at its start. ${NATIVE} Reply with the recap only.`;

/**
 * What goes to the model, as the Recap screen says it (spec §11.7: it must be true, and all of it): each part of recapText has its line here
 * (after-recap.test.js holds the two together). Photos go as Shiori's own photos do, with no metadata; the list of them goes whether the model takes photos or not.
 */
export const RECAP_SENDS = Object.freeze([
  t`This conversation's name, dates and time zone, and the travel party: names, ages, interests and who drives.`,
  t`Where you stayed and for how long, by name; a place without one as its position, rounded to about 100 m. Never the GPS track itself.`,
  t`How far you drove or walked between, the stamps, and the itinerary.`,
  t`Shiori's cards and your words from those days, typed or spoken; long ones only in part.`,
  t`This conversation's notes and memory, and your profile.`,
  t`Each photo's file name and size in pixels, its date and time, and where, by name or rounded to about 100 m.`,
  t`Up to ${RECAP_PHOTOS} photos, if the model takes photos.`,
]);

/**
 * What Shiori is woken with when the user asks to hear the recap. Koe has it to herself, with the voice for this one turn: what she passes on to Kokoro comes
 * back as text where voice is off, so she is told to read it herself.
 */
export const TELL_RECAP = /* en */ "The user asked to hear the trip's recap, and only you can say it aloud. Read /trip/recap.md yourself, now, and tell it to them with speak, a few sentences at a time, in your own words; don't pass it on.";

/** @param {string} s @param {number} n */
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The models of the utility role, or of the main role when it has none (spec §9.6). @param {any} cfg */
export function recapModels(cfg) {
  const ids = cfg?.roles?.utility?.models?.length ? cfg.roles.utility.models : cfg?.roles?.main?.models ?? [];
  return ids.map((/** @type {string} */ id) => (cfg.models?.[id] ? modelOf(cfg.models[id]) : null)).filter(Boolean);
}

/** The photos sent with the recap: up to RECAP_PHOTOS, spread evenly over the trip and those with no time; the first, for a model that takes one a request. @param {Journey} j @returns {(import('./journey.js').Photo & { at?: number })[]} */
export function recapPhotos(j, max = RECAP_PHOTOS) {
  const all = [...j.entries.filter((e) => e.kind === 'photo'), ...j.undated];
  if (all.length <= max) return all;
  return [...new Set(Array.from({ length: max }, (_, i) => Math.round((i * (all.length - 1)) / Math.max(1, max - 1))))].map((i) => all[i]);
}

/**
 * The recap's input in words: the trip, its days, the way (stays and moves), stamps, the
 * plan, what was said and shown, photos, notes and memory. At most RECAP_CHARS: the words are thinned
 * evenly until it fits, then it is cut.
 * language: what it is written in, as summaryLanguage names it.
 * @param {Journey} j @param {{ profile?: string, memory?: string, notes?: { path: string, text: string }[], language?: string }} [more]
 */
export function recapText(j, { profile = '', memory = '', notes = [], language = '' } = {}) {
  const day = (/** @type {number} */ t) => String(dayIn(t, j.tz));
  const time = (/** @type {number} */ t) => String(timeIn(t, j.tz));
  const info = j.info ?? {};
  const party = Array.isArray(info.party) ? info.party.filter((/** @type {any} */ p) => p && typeof p.name === 'string') : [];
  // All of it is the model's, in English.
  const head = /* en */ [
    `# ${j.title}`,
    [info.start ? `Dates: ${info.start}${info.end ? ` to ${info.end}` : ''}.` : '', `Times are local, in ${j.tz}.`].filter(Boolean).join(' '),
    language ? `Write the recap in ${language}.` : '',
    party.length ? `Travel party: ${party.map((/** @type {any} */ p) => [p.name, typeof p.age === 'number' ? `age ${p.age}` : '', p.driver ? 'driver' : '', p.interests?.length ? `likes ${p.interests.join(', ')}` : ''].filter(Boolean).join(', ')).join('; ')}.` : '',
    profile.trim() ? `\n## The traveler's profile\n${cut(profile.trim(), 2000)}` : '',
  ].filter(Boolean).join('\n');
  const stays = j.entries.filter((e) => e.kind === 'stay');
  const moves = j.entries.filter((e) => e.kind === 'move');
  const photos = j.entries.filter((e) => e.kind === 'photo');
  const words = j.entries.filter((e) => e.kind === 'said' || e.kind === 'card');
  const days = tsv(['day', 'km', 'stays', 'stamps', 'photos', 'words'], j.days.map((d) => [
    d, Math.round(moves.filter((m) => day(m.at) === d).reduce((s, m) => s + /** @type {any} */ (m).km, 0) * 10) / 10,
    stays.filter((s) => day(s.at) === d).length, j.stamps.filter((s) => day(s.at) === d).length,
    photos.filter((p) => day(p.at) === d).length, words.filter((w) => day(w.at) === d).length,
  ]));
  const way = /* en */ tsv(['day', 'from', 'to', 'what', 'place', 'km', 'stamp'], j.entries.flatMap((e) => {
    if (!('to' in e)) return [];
    const to = day(e.to) === day(e.at) ? time(e.to) : `${day(e.to)} ${time(e.to)}`;
    if (e.kind === 'unseen') return [[day(e.at), time(e.at), to, "went on (unseen: when in this time, how and how far isn't known)", '', '', '']];
    if (e.kind === 'stay') return [[day(e.at), time(e.at), to, `${e.to > e.at ? 'stayed' : 'arrived'}${e.unseen?.length ? ' (partly unseen)' : ''}`, e.name ?? `unnamed, near ${e.lat.toFixed(3)}, ${e.lng.toFixed(3)}`, '', e.stamp ? 'yes' : '']];
    return [[day(e.at), time(e.at), to, `${e.mode === 'walk' ? 'walked' : 'drove'}${e.gap ? ' (partly unseen)' : ''}`, '', e.km, '']];
  }));
  const stamps = /* en */ tsv(['day', 'time', 'place'], j.stamps.map((s) => [day(s.at), time(s.at), s.name]));
  const plan = /* en */ tsv(['day', 'time', 'item', 'place', 'constraint', 'visited'], j.plan.map((p) => [p.at === null ? '' : day(p.at), p.at === null ? '' : time(p.at), p.title, p.place?.name ?? '', fixedWords(p.fixed, { unsure: p.unsure, kind: p.kind }), p.visited ? 'yes' : 'no']));
  /** Where a photo was taken: the stay its time fell in, unless its own position is elsewhere, or it has none and annai wasn't looking then. @param {import('./journey.js').Photo & { at: number }} p */
  const where = (p) => {
    const s = /** @type {any} */ (stays.find((x) => p.at >= x.at && p.at <= /** @type {any} */ (x).to));
    if (!s) return '';
    const elsewhere = p.place ? meters(p.place, s) > NAMED_M : s.unseen?.some((/** @type {number[]} */ [from, to]) => p.at > from && p.at < to);
    return elsewhere ? '' : s.name ?? '';
  };
  const photoRow = (/** @type {import('./journey.js').Photo} */ p, /** @type {string} */ when, /** @type {string} */ stop) => [
    when, `/trip${p.path}`, stop || (p.place ? `near ${p.place.lat.toFixed(3)}, ${p.place.lng.toFixed(3)}` : ''), p.width && p.height ? `${p.width}×${p.height}` : ''];
  const photoList = /* en */ tsv(['time', 'path', 'where', 'size'], [
    ...photos.map((p) => photoRow(p, `${day(p.at)} ${time(p.at)}`, where(p))), ...j.undated.map((p) => photoRow(p, 'not known', ''))]);
  const rows = /* en */ words.map((w) => {
    if (w.kind === 'card') {
      const c = w.card ?? {};
      return [`${day(w.at)} ${time(w.at)}`, 'Shiori (card)', cut([c.title, c.text, c.place?.name].filter((x) => typeof x === 'string' && x.trim()).join(': ').replace(/\s+/g, ' '), LINE_CHARS)];
    }
    const s = /** @type {Extract<Entry, { kind: 'said' }>} */ (w);
    return [`${day(s.at)} ${time(s.at)}`, s.spoken ? 'traveler (spoke)' : 'traveler', cut(s.text.replace(/\s+/g, ' '), LINE_CHARS)];
  });
  const tail = [
    ...notes.filter((n) => n.text.trim()).map((n) => `### ${n.path}\n${cut(n.text.trim(), NOTE_CHARS)}`),
  ];
  const build = /* en */ (/** @type {unknown[][]} */ said, /** @type {number} */ left) => [
    head,
    `## Days\n${days}`,
    `## The way\nStays of ${STAY_MIN} minutes or more and the moves between, worked out from ${j.points.length} location points (the points themselves aren't sent).\n${way}`,
    j.stamps.length ? `## Stamps (places visited)\n${stamps}` : '',
    j.plan.length ? `## The plan\n${plan}` : '',
    rows.length ? `## What was said and shown\n${tsv(['time', 'who', 'text'], said)}${left ? `\n[${left} lines left out to fit]` : ''}` : '',
    photos.length || j.undated.length ? `## Photos\n${photoList}` : '',
    tail.length ? `## Notes\n${tail.join('\n\n')}` : '',
    memory.trim() ? `## Trip memory\n${cut(memory.trim(), NOTE_CHARS)}` : '',
  ].filter(Boolean).join('\n\n');
  let text = build(rows, 0);
  if (text.length > RECAP_CHARS) {
    // Evenly thinned: the fewest left out that fits.
    let lo = 0;
    let hi = rows.length;
    // The first and the last stay, and the rest evenly between.
    const pick = (/** @type {number} */ n) => (n >= rows.length ? rows : n < 2 ? rows.slice(0, n) : Array.from({ length: n }, (_, i) => rows[Math.round((i * (rows.length - 1)) / (n - 1))]));
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (build(pick(mid), rows.length - mid).length <= RECAP_CHARS) lo = mid;
      else hi = mid - 1;
    }
    text = build(pick(lo), rows.length - lo);
  }
  return text.length > RECAP_CHARS ? `${text.slice(0, RECAP_CHARS - 1)}…` : text;
}

/**
 * Why the recap wasn't written, in plain words with what to do next. @param {unknown} e
 * @param {{ names?: (name: string) => string }} [o] names: as failedText's
 */
export function recapError(e, { names } = {}) {
  if (e instanceof AllFailedError) {
    // Each model's failure in words, as a card says it (failedText): a provider's own, else annai's by its kind.
    if (!e.attempts.length) return t`No model is set for the utility or main role. Add one in Settings → Models.`;
    return sentences(t`No model could write it.`, ...failedText(e.attempts, { names }).split('\n'), t`Check Settings → Models, then try again.`);
  }
  if (e instanceof ProviderError) return sentences(explain(e), t`Try again in a while.`);
  return String(/** @type {any} */ (e)?.shown ?? thrownWords(e));
}

/**
 * Writes /trip/recap.md with the utility model (spec §13), and logs a recap entry that names
 * the photo copies it sent (§4.9). Errors are plain: what happened and what to do next.
 * locale: the phone's language (navigator.language), which Shiori's answers and compaction take when nothing else names one. Required, so the typecheck
 * pins every caller: without it the request says the phone is English, a false claim on a Japanese phone.
 * @param {{ store: import('../types.js').Store, ws: import('../workspace.js').Workspace, llm: any, trip: string,
 *   codec?: import('../photos.js').Codec | null, namer?: (p: { lat: number, lng: number }) => { name: string, m: number } | null, locale: string, signal?: AbortSignal }} c
 * @returns {Promise<{ text: string, photos: number, chars: number }>}
 */
export async function writeRecap({ store, ws, llm, trip, codec = null, namer, locale, signal }) {
  const cfg = await llm.config();
  const models = recapModels(cfg);
  if (!models.length) throw new Error(t`No model is set up to write the recap. Add one in Settings → Models.`);
  const j = await readJourney({ store, ws, trip, namer });
  const profile = (await ws.readText(ME, '/profile.md').catch(() => '')) ?? '';
  const memory = (await ws.readText(trip, '/memory.md').catch(() => '')) ?? '';
  /** @type {{ path: string, text: string }[]} */
  const notes = [];
  for (const f of await ws.list(trip, '/notes/')) {
    if (/\.(md|txt)$/i.test(f.path)) notes.push({ path: `/trip${f.path}`, text: (await ws.readText(trip, f.path).catch(() => '')) ?? '' });
  }
  const app = await readAppSettings(ws);
  // The language a summary is written in, compaction's rule (summaryLanguage): the Languages setting, then the language most of the user's lines in the
  // whole conversation are in, the planning too; with neither, the phone's language, as Shiori's answers take it.
  const language = summaryLanguage(j.lines, languageSettings(app, locale));
  const text = recapText(j, { profile, memory, notes, language });
  /** @type {import('../llm/contract.js').Part[]} */
  const parts = [{ type: 'text', text }];
  /** @type {{ hash?: string, bytes?: Uint8Array, type: string }[]} */
  const blobs = [];
  if (models.every((/** @type {any} */ m) => m.input?.includes('image'))) {
    /** @type {import('../agent/refusals.js').Learned} */
    let images = {};
    for (const m of models) images = stricter(images, /** @type {any} */ (m).images ?? {});
    const limits = requestLimits(photoSettings(app).request, images);
    // The trip's own photos, read for the trip (reach.js).
    const copies = codec ? new PhotoCopies({ codec: /** @type {any} */ (codec), read: (h) => blobBytes(store, trip, h, { via: 'recap' }) }) : null;
    let used = 0;
    for (const ph of recapPhotos(j, Math.min(RECAP_PHOTOS, limits.maxCount ?? RECAP_PHOTOS))) {
      try {
        const c = copies
          ? await copies.copy(ph, limits)
          : { hash: ph.hash, mediaType: ph.type, data: undefined };
        const data = c.data ?? toBase64(/** @type {Uint8Array} */ ((await blobBytes(store, trip, c.hash, { via: 'recap' })) ?? new Uint8Array()));
        if (!data || used + data.length > PHOTO_ROOM) continue;
        used += data.length;
        const when = ph.at === undefined ? /* en */ 'time not known' : `${dayIn(ph.at, j.tz)} ${timeIn(ph.at, j.tz)}`;
        parts.push({ type: 'text', text: /* en */ `Photo /trip${ph.path}, ${when}:` }, { type: 'image', mediaType: c.mediaType, data, hash: c.hash, path: `/trip${ph.path}` });
        blobs.push(c.data ? { bytes: fromBase64(c.data), type: c.mediaType } : { hash: c.hash, type: c.mediaType });
      } catch {
        // A photo that can't be read or made small enough stays out; the list still names it.
      }
    }
  }
  const r = await llm.call({ role: 'utility', request: { system: RECAP_SYSTEM, messages: [{ role: 'user', parts }] }, scope: trip, record: { tag: 'recap' }, signal });
  const out = String(r?.reply?.text ?? '').trim();
  if (!out) throw new Error(t`The model sent back an empty recap. Try again, or put another model first in the utility role (Settings → Models).`);
  if (signal?.aborted) throw /* en */ new DOMException('Stopped', 'AbortError'); // stopped as the answer came: nothing is written (throwIfAborted needs Safari 17.4)
  await ws.write(trip, RECAP_FILE, `${out}\n`, { author: 'shiori' });
  // annai's own record of the write, for the Trace: a phone with no room for it has its recap all the same.
  await record(store, trip, { type: 'recap', actor: 'system', data: { path: RECAP_FILE, chars: text.length, photos: blobs.length, points: j.points.length }, blobs }).catch(() => {});
  return { text: out, photos: blobs.length, chars: text.length };
}

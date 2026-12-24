import { tsv } from '../tsv.js';
import { escapeTags } from '../agent/blocks.js';
import { rowWords, fixedWords, timeUnsure, timeBooked } from '../plan.js';
import { tripPlan } from '../trip-files.js';
import { checkWords } from '../bookings.js';
import { instantAt, validZone } from '../time.js';

/** Koe's compact view of the trip, in its tail; its words escaped. */
export const VIEW_MAX = 2000;
const DAY = 86_400_000;

/** A moment as "YYYY-MM-DD HH:MM" where the user is. @param {number} ms @param {string} timeZone */
function local(ms, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/**
 * @param {{ ws: import('../workspace.js').Workspace, trip: string | null, now: number, timeZone: string, next: { when: string, text: string } | null }} c
 *   next: the next reminder of this conversation, if any: its time in the words Kokoro reads for it (dueWords), and what it says
 * @returns {Promise<string>} `<today>…</today>`, at most VIEW_MAX characters
 */
export async function compactView({ ws, trip, now, timeZone, next }) {
  if (!trip) return '<today>\n</today>'; // nothing open (no draft could be made): no turn runs then, and nothing is told
  const days = [local(now, timeZone).slice(0, 10), local(now + DAY, timeZone).slice(0, 10)];
  const e = (/** @type {unknown} */ v) => escapeTags(String(v ?? ''));
  // The plan's items, and the ends of what runs over several days (a check-out, a return, an arrival) at their times, as the Plan shows. What began
  // before today and isn't over is here too, with its end (`until` where planRows took it off a row), as Kokoro's list has it on.
  const planned = await tripPlan(ws, trip, timeZone);
  /** A stored time: in its own zone, an end with none in its start's, else in the trip's, as the Itinerary reads it. @param {any} t @param {any} [start] */
  const at = (t, start) => instantAt(t?.at, [t?.tz, start?.tz, planned.tz].find(validZone));
  const plan = planned.rows.filter((r) => r.at !== null && (r.from === 'item' || r.from === 'end')
    && (days.includes(local(r.at, timeZone).slice(0, 10)) || (r.at < now && at(r.item.end ?? r.until, r.item.start) > now)))
    .sort((a, b) => /** @type {number} */ (a.at) - /** @type {number} */ (b.at))
    .map((r) => {
      const stop = r.item.end ?? r.until;
      const end = r.from === 'item' ? at(stop, r.item.start) : NaN;
      const unsure = timeUnsure([r.item.start, stop], r.booking, { fallbackTz: planned.tz });
      return [local(/** @type {number} */ (r.at), timeZone), Number.isFinite(end) ? local(end, timeZone) : '', e(rowWords(r)), fixedWords(r.item.fixed, { unsure, kind: r.item.kind, booked: timeBooked(r, planned.tz) }), e(r.item.place?.name)];
    });
  const bookings = planned.bookings.map((f) => f.booking)
    .filter((b) => at(b.start) >= now - 6 * 3_600_000 && at(b.start) <= now + 2 * DAY)
    .sort((a, b) => at(a.start) - at(b.start))
    .map((b) => [local(at(b.start), timeZone), e(b.kind), e(b.title), checkWords(b), e(b.confirmation ?? b.fields?.confirmation)]);
  const tj = planned.trip;
  /* en */ const title = e(tj.title ?? 'this trip');
  // A conversation with no dates has no plan of its own: an empty one there says nothing of the user's trips, which Kokoro reads (Koe
  // answered "nothing planned for tomorrow" from it, first and wrong, in stage 5's real-model pass).
  const dated = Boolean(tj.start);
  /** @param {number} n how many plan rows */
  const render = (n) => [
    '<today>',
    /* en */ `trip: ${title}${dated ? '' : " (a conversation with no dates: what is on, and where and when, is in the user's trips, which Kokoro reads)"}`,
    ...(dated || plan.length ? [
      /* en */ `plan for ${days.join(' and ')}:`,
      plan.length ? tsv(['start', 'end', 'title', 'constraint', 'place'], plan.slice(0, n)) + (n < plan.length ? /* en */ `\n…and ${plan.length - n} more (read /trip/plan/)` : '') : /* en */ 'nothing planned',
    ] : []),
    ...(dated || bookings.length ? [/* en */ 'bookings in the next 48 hours:', bookings.length ? tsv(['start', 'kind', 'title', 'check', 'confirmation'], bookings) : 'none'] : []),
    /* en */ `next reminder: ${next ? `${e(next.when)} ${e(next.text)}` : 'none'}`,
    '</today>',
  ].join('\n');
  let n = plan.length;
  let out = render(n);
  while (out.length > VIEW_MAX && n > 0) out = render(--n);
  return out.length > VIEW_MAX ? `${out.slice(0, VIEW_MAX - 12)}…\n</today>` : out;
}

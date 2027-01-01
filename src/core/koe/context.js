import { tsv, oneLine } from '../tsv.js';
import { escapeTags } from '../agent/blocks.js';
import { nextPlanItems, planWords, whenOf } from '../agent/context.js';
import { tripPlan } from '../trip-files.js';
import { cancelled, checkWords } from '../bookings.js';

const HOUR = 3_600_000;

/**
 * Koe's view of the trip, in its tail; its words escaped: the plan as Kokoro is told it (nextPlanItems), and what that leaves out and Koe answers at once: each
 * booking's code and what to check of it, from its record (a plan item can stand in the plan for its booking and name no inn), from 48 hours before it starts till it ends,
 * and for 6 hours after its start at least: someone comes late, or its end wasn't read.
 * @param {{ ws: import('../workspace.js').Workspace, trip: string | null, now: number, timeZone: string, passed?: Set<string>, next: { when: string, text: string } | null | undefined }} c
 *   passed: as nextPlanItems takes it; next: the next reminder of this conversation: its time in the words Kokoro reads for it (dueWords), and what it says; null: none; undefined: live mode gave no answer now
 * @returns {Promise<string>} `<today>…</today>`
 */
export async function compactView({ ws, trip, now, timeZone, passed, next }) {
  if (!trip) return '<today>\n</today>'; // nothing open (no draft could be made): no turn runs then, and nothing is told
  const e = (/** @type {unknown[][]} */ rows) => rows.map((r) => r.map((v) => escapeTags(/** @type {string} */ (v))));
  const line = (/** @type {string} */ words) => oneLine(escapeTags(words));
  const read = await tripPlan(ws, trip, timeZone);
  const plan = e(await nextPlanItems(ws, trip, now, { fallbackTz: timeZone, passed, plan: read }));
  const bookings = e(read.bookings.flatMap(({ booking: b }) => {
    const when = whenOf(b, now, { fallbackTz: timeZone, tz: read.tz });
    return when && when.at <= now + 48 * HOUR && Math.max(when.end, when.at + 6 * HOUR) >= now ? [{ b, when }] : [];
  }).sort((p, q) => p.when.at - q.when.at).map(({ b, when }) => [when.words(), b.kind, b.title, cancelled(b) ? /* en */ 'cancelled, but for what is still on the plan' : checkWords(b), b.confirmation ?? b.fields?.confirmation]));
  // A conversation with no dates has no plan of its own: an empty one there says nothing of the user's trips, which Kokoro reads (Koe
  // answered "nothing planned for tomorrow" from it, first and wrong, in stage 5's real-model pass).
  const dated = Boolean(read.trip.start);
  /* en */ return [
    '<today>',
    `trip: ${line(read.trip.title ?? 'this trip')}${dated ? '' : " (a conversation with no dates: what is on, and where and when, is in the user's trips, which Kokoro reads)"}`,
    ...(dated || plan.length ? [planWords(plan)] : []),
    ...(dated || bookings.length ? [`bookings now and in the next 48 hours:${bookings.length ? `\n${tsv(['time', 'kind', 'title', 'check', 'confirmation'], bookings)}` : ' none'}`] : []),
    `next reminder at a set time (watch_list has those that wait for a place or a move): ${next ? line(`${next.when} ${next.text}`) : next === null ? 'none' : 'not known now; ask Kokoro'}`,
    '</today>',
  ].join('\n');
}

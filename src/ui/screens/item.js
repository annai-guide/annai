import { h, t, tc, messageOf } from '../dom.js';
import { BOOKING_KINDS, kindName, fileHref, itemHref, bookingHref, when, distance, wording } from '../format.js';
import { PLAN_FILE, bookingRef, pieceWords, pieceMoment } from '../../core/plan.js';
import { SPOT_M } from '../../core/live/plan-watches.js';
import { readAppSettings } from '../../core/settings.js';
import { validZone, instantAt, timeIn } from '../../core/time.js';
import { zone } from '../../core/intl.js';
import { mapsUrl } from '../cards.js';
import { platform } from '../platform.js';
import { askAboutButton } from '../composer.js';
import { backCrumb, original } from './booking.js';
import { tripZoneOf } from '../../core/trip-files.js';

/**
 * A plan item's details (the bookings-and-trips design, goal 6): its title and kind, when (each end in its own zone, or All day), where,
 * its notes as written, what Shiori says there (plan ahead: its piece, when annai says it, and Say it), the booking it stands for, the file it
 * came from with Open the original, then Ask Shiori about this and Change it (the raw form). Never the raw JSON first.
 * @param {any} ctx @param {{ parts: string[], params: Record<string, string> }} route
 */
export async function renderItem(ctx, route) {
  const id = route.parts[1];
  const path = route.params.path ?? '';
  const crumbs = backCrumb(ctx, id, route.params.from);
  const item = PLAN_FILE.test(path) ? await ctx.ws.readJSON(id, path).catch(() => undefined) : undefined;
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return h('div', { class: 'screen' }, crumbs,
      h('h1', { class: 'title', text: t`This isn't on the itinerary` }),
      h('p', { class: 'sub' }, t`It may have been deleted or renamed.`, ' ', h('a', { href: `#/trip/${encodeURIComponent(id)}/plan` }, t`Go to the itinerary`)));
  }
  const here = itemHref(id, path, route.params.from);
  const tz = await tripZoneOf(ctx.ws, id);
  const ref = bookingRef(item.booking);
  const booking = ref ? await ctx.ws.readJSON(id, ref).catch(() => undefined) : undefined;
  const has = booking && typeof booking === 'object' && !Array.isArray(booking);
  // The file it came from: a calendar's (kept on the item's file), else its booking's.
  const entry = await ctx.store.tx(['files'], 'readonly', (/** @type {any} */ x) => x.getFile(id, path));
  const source = entry?.source ?? (has ? booking.source : undefined);
  const kind = typeof item.kind === 'string' && item.kind !== 'all-day' ? item.kind : '';
  const title = typeof item.title === 'string' && item.title.trim() ? item.title : t`Itinerary item`;
  /** @type {[string, string, 'en' | undefined][]} label, value, the value's language when it is a key as written */
  const facts = [];
  const start = timeText(item.start, tz, item.kind === 'all-day');
  const end = item.kind === 'all-day' ? null : timeText(item.end, tz, false);
  if (item.kind === 'all-day') facts.push([t`When`, start ? t`All day, ${start}` : t`All day`, undefined]);
  else if (start) facts.push([end ? tc('booking')`Starts` : t`When`, start, undefined]);
  if (end) facts.push([tc('booking')`Ends`, end, undefined]);
  if (item.place?.name) facts.push([t`Place`, item.place.address ? tc('booking')`${String(item.place.name)}, ${String(item.place.address)}` : String(item.place.name), undefined]);
  return h('div', { class: 'screen details' }, crumbs,
    h('h1', { class: 'title', dir: 'auto', text: title }),
    kind ? h('p', { class: 'sub' }, kindName(kind) ?? h('span', { lang: 'en', text: kind })) : null,
    facts.length ? h('dl', { class: 'facts' }, ...facts.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { dir: 'auto', text: v })])) : null,
    typeof item.notes === 'string' && item.notes.trim() ? h('section', { 'aria-label': t`Notes` }, h('h2', { class: 'section', text: t`Notes` }), h('p', { class: 'notes', dir: 'auto', text: item.notes })) : null,
    await pieceSection(ctx, item, tz),
    has ? h('p', {}, h('a', { href: bookingHref(id, /** @type {string} */ (ref), here) }, t`Booked: ${String(booking.title || BOOKING_KINDS[booking.kind] || t`Booking`)}`)) : null,
    await original(ctx, id, source, here),
    h('div', { class: 'acts' },
      item.place?.name ? h('a', { class: 'btn', href: mapsUrl(item.place, platform()), target: '_blank', rel: 'noopener noreferrer' }, t`Open in Maps`) : null,
      askAboutButton(ctx, { scope: id, path, name: title }),
      h('a', { class: 'btn', href: fileHref(id, path, here) }, t`Change it`)));
}

/** A time in its own zone, named (else the trip's): with the day; an all-day item's day alone. @param {any} time @param {string} tz @param {boolean} dayOnly */
function timeText(time, tz, dayOnly) {
  const own = validZone(time?.tz) ? time.tz : tz;
  const ms = instantAt(time?.at, own);
  if (!Number.isFinite(ms)) return null;
  if (dayOnly) return when(ms, own, { weekday: 'short', month: 'short', day: 'numeric' });
  return t`${when(ms, own, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} (${zone(ms, own)})`;
}


/**
 * What Shiori says here (plan ahead, §7.2): the piece in full, as the plain words annai says; when annai says it, from pieceMoment (the one answer the
 * reminders' watches take); and Say it, which says it now through the voice, with voice on or off (a direct ask), and writes nothing. Its tap
 * unlocks sound as any tap does. Null for an item with no piece. @param {any} ctx @param {Record<string, any>} item @param {string} tz the trip's zone
 */
async function pieceSection(ctx, item, tz) {
  const piece = pieceWords(item);
  if (!piece) return null;
  const moment = pieceMoment(item, { fallbackTz: tz });
  const own = validZone(item.start?.tz) ? item.start.tz : tz;
  const whenSaid = moment === 'arrived' ? t`When you arrive` : moment === 'near' ? t`When you come within ${distance(SPOT_M / 1000)}`
    : moment === 'start' ? tc('a time of day')`At ${timeIn(instantAt(item.start?.at, own), own) ?? ''}` : t`Not said by itself: it has no time.`;
  const how = moment === 'start' ? t`annai says it by itself while it is on screen.` : moment ? t`annai says it by itself while it is on screen, with GPS on.` : null;
  const mine = wording(await readAppSettings(ctx.ws), true);
  const status = h('p', { class: 'sub', role: 'status' });
  const say = h('button', {
    class: 'btn', type: 'button',
    onclick: async () => {
      say.disabled = true;
      status.textContent = '';
      try {
        // Not the voice's Test (test): the speaking bar follows it, and a tap stops it. A failure is told as the Test's is.
        const r = await ctx.voice.say(piece);
        if (r.failed === 'blocked') status.textContent = t`This browser didn't let annai play sound yet. Tap anywhere on the page, then try again.`;
        else if (r.failed) status.textContent = t`No voice could speak. The Trace shows what each voice answered; check them in Settings → Models.`;
      } catch (e) {
        status.textContent = messageOf(e);
      } finally {
        say.disabled = false;
      }
    },
  }, t`Say it`);
  return h('section', { class: 'piece-section', 'aria-label': t`What Shiori says here` },
    h('h2', { class: 'section', text: t`What Shiori says here` }),
    h('p', { ...mine(piece), class: 'notes piece', text: piece }),
    h('p', { class: 'sub', text: how ? `${whenSaid} · ${how}` : whenSaid }),
    h('div', { class: 'acts' }, say),
    status);
}

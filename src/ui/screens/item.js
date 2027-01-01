import { h, t, tc, messageOf } from '../dom.js';
import { BOOKING_KINDS, kindName, fileHref, itemHref, bookingHref, when, distance, wording, brief, day } from '../format.js';
import { PLAN_FILE, bookingRef, pieceWords, pieceSaid, pieceMoment, alternativesOf, bookedAt, swapPlace, SwapRefused, partName } from '../../core/plan.js';
import { cancelled } from '../../core/bookings.js';
import { plainWords } from '../../core/markdown.js';
import { shownWithoutSecrets } from '../../core/agent/net.js';
import { isDate } from '../../core/schema.js';
import { NotFoundError, notJSON } from '../../core/workspace.js';
import { explainStorageFull } from '../storage-full.js';
import { SPOT_M, planWatches, windowCloses } from '../../core/live/plan-watches.js';
import { LATE_MS } from '../../core/live/live.js';
import { nowOf } from '../today.js';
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
 * her line on why and the hours she noted (plan ahead, part 3), its notes as written, what Shiori says there (plan ahead: its piece, when annai
 * says it, and Say it), its other places with Go here instead (part 3), the booking it stands for (with its place, when the item's is another), the file it
 * came from with Open the original, then Ask Shiori about this and Change it (the raw form). Never the raw JSON first.
 * @param {any} ctx @param {{ parts: string[], params: Record<string, string> }} route
 */
export async function renderItem(ctx, route) {
  const id = route.parts[1];
  const path = route.params.path ?? '';
  const crumbs = backCrumb(ctx, id, route.params.from);
  const item = PLAN_FILE.test(path) ? await ctx.ws.readJSON(id, path).catch(notJSON) : undefined; // a read that fails is the screen's error, not a deleted item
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
  const mine = wording(await readAppSettings(ctx.ws), true);
  const booked = has ? String(booking.title || BOOKING_KINDS[booking.kind] || t`Booking`) : '';
  const at = has ? bookedAt(item, booking) : ''; // its own place, when the item was switched to another: "Dinner" alone would read as booked there
  const link = at ? t`${booked} (${at})` : booked;
  return h('div', { class: 'screen details' }, crumbs,
    h('h1', { class: 'title', dir: 'auto', text: title }),
    kind ? h('p', { class: 'sub' }, kindName(kind) ?? h('span', { lang: 'en', text: kind })) : null,
    facts.length ? h('dl', { class: 'facts' }, ...facts.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { dir: 'auto', text: v })])) : null,
    ...placeLines(item, mine),
    typeof item.notes === 'string' && item.notes.trim() ? h('section', { 'aria-label': t`Notes` }, h('h2', { class: 'section', text: t`Notes` }), h('p', { class: 'notes', dir: 'auto', text: item.notes })) : null,
    await pieceSection(ctx, id, path, item, new Map(has ? [[ref ?? '', booking]] : []), tz, mine),
    otherPlaces(ctx, id, path, item, mine),
    has ? h('p', {}, h('a', { href: bookingHref(id, /** @type {string} */ (ref), here) }, cancelled(booking) ? partName(link, { kind: '', part: 'off' }) : t`Booked: ${link}`)) : null,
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
 * Say it (part 5, §4): the words Agent.remind says, keys blanked as there, in the trip, so the kept clip's key is the one looked up and its clip plays; Koe's
 * live voice, if she is talking, gives way first (Halves.makeWay). @param {any} ctx @param {string} trip @param {string} words a piece's plain words (pieceSaid) @param {{ path: string, title: string }} prepared its item
 */
export const sayPiece = async (ctx, trip, words, prepared) => {
  const text = await shownWithoutSecrets(ctx.store, words, { own: true });
  ctx.agent.makeWay({ watch: '', text, prepared });
  return ctx.voice.say(text, { trip });
};

/** Whether a piece's time for being said by itself is past: past its window, or at its start, LATE_MS late (live.js #firedOf). @param {any} when its watch's @param {number} now */
export const pieceGone = (when, now) => (when.event === 'start' ? now - when.at >= LATE_MS : now > windowCloses(when));

/**
 * What Shiori says here (plan ahead, §7.2): what annai says there by itself (pieceSaid: the piece, and on arriving the item's notes after it), as the
 * plain words annai says; when annai says it, from pieceMoment (the one answer the reminders' watches take), and, from the item's own watch, whether annai
 * still will (its time, or said already); and Say it, which says it now through the
 * voice, with voice on or off (a direct ask), and writes nothing: in her voice kept on the phone when there is one (part 5, §4), offline too, so it is
 * the real thing. Its tap unlocks sound as any tap does. Null for an item with no piece. @param {any} ctx @param {string} id the trip
 * @param {string} path @param {Record<string, any>} item @param {Map<string, any>} booked @param {string} tz the trip's zone @param {(text: string) => Record<string, any>} mine her words' attributes (wording)
 */
async function pieceSection(ctx, id, path, item, booked, tz, mine) {
  const piece = plainWords(pieceSaid(item, { fallbackTz: tz }));
  if (!piece) return null;
  const moment = pieceMoment(item, { fallbackTz: tz });
  const own = validZone(item.start?.tz) ? item.start.tz : tz;
  const whenSaid = moment === 'arrived' ? t`When you arrive` : moment === 'near' ? t`When you come within ${distance(SPOT_M / 1000)}`
    : moment === 'start' ? tc('a time of day')`At ${timeIn(instantAt(item.start?.at, own), own) ?? ''}` : t`Not said by itself: it has no time.`;
  await ctx.live?.tripsRead; // spent() holds once live mode's start has read the log (it isn't awaited at boot)
  const watch = planWatches([{ path, item }], booked, { fallbackTz: tz }).find((w) => w.prepared);
  const gone = moment && (!watch || pieceGone(watch.when, nowOf(ctx.live)) || ctx.live?.spent(id, watch));
  const how = gone ? t`annai won't say it by itself any more.`
    : moment === 'start' ? t`annai says it by itself while it is on screen.` : moment ? t`annai says it by itself while it is on screen, with GPS on.` : null;
  const status = h('p', { class: 'sub', role: 'status' });
  const say = h('button', {
    class: 'btn', type: 'button',
    onclick: async () => {
      say.disabled = true;
      status.textContent = '';
      try {
        // Not the voice's Test (test): the speaking bar follows it, and a tap stops it. A failure is told as the Test's is.
        const r = await sayPiece(ctx, id, piece, { path, title: String(item.title ?? '') });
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

/**
 * A place's line on why and its hours (plan ahead, part 3, §4.1), the item's own and each other place's alike: her words, marked as hers, then
 * "Hours · her text · noted by Shiori on Thu, Apr 1", the day she gave where the trip is. Never "checked": annai can't tell whether she looked
 * them up (docs/limitations.md). Nothing for what isn't stored: no "noted, none".
 * @param {Record<string, any>} x the item, or one of its other places @param {(text: string) => Record<string, any>} mine
 */
function placeLines(x, mine) {
  const why = typeof x.why === 'string' ? x.why.trim() : '';
  const hours = typeof x.hours?.text === 'string' && x.hours.text.trim() ? x.hours : null;
  return [
    why ? h('p', { ...mine(why), class: 'why', text: why }) : null,
    hours ? h('p', { class: 'sub hours' }, t`Hours`, ' · ', h('span', { ...mine(hours.text), text: hours.text.trim() }),
      // A date the format check refused (an imported file) shows no day rather than stop the screen.
      ...(typeof hours.checked === 'string' && isDate(hours.checked) ? [' · ', t`noted by Shiori on ${day(hours.checked, true)}`] : [])) : null,
  ];
}

/**
 * Other places (plan ahead, part 3, §4.1): each with its title and place, why, hours, its piece's first sentence ("preview it", without swapping it in),
 * then Go here instead and Open in Maps. Go here instead swaps it in by the entry as drawn (swapPlace, which finds it by what it holds): no question
 * asked, since the same tap under the old place, now in its place in the list, puts the item back. Told by a toast, which names the places (titles
 * can repeat). Null with none.
 * @param {any} ctx @param {string} id @param {string} path @param {Record<string, any>} item @param {(text: string) => Record<string, any>} mine
 */
function otherPlaces(ctx, id, path, item, mine) {
  const list = alternativesOf(item);
  if (!list.length) return null;
  const nameOf = (/** @type {Record<string, any>} */ x) => String(x.place?.name ?? x.title);
  return h('section', { class: 'other-places', 'aria-label': t`Other places` },
    h('h2', { class: 'section', text: t`Other places` }),
    h('ul', {}, ...list.map(({ entry }) => {
      const piece = pieceWords(entry);
      const first = piece ? brief(piece) : '';
      const go = h('button', {
        class: 'btn', type: 'button',
        onclick: async () => {
          go.disabled = true;
          try {
            const { before, after } = await swapPlace(ctx.ws, id, path, { entry }, { author: 'user' });
            ctx.notices.toast(t`${nameOf(after)} is the plan now. ${nameOf(before)} is under Other places.`);
          } catch (e) {
            if (e instanceof SwapRefused) ctx.notices.toast(t`That place has changed or isn't among this item's other places any more, so nothing was switched.`); // the entry as drawn is gone or reads otherwise now; nothing is written
            else if (e instanceof NotFoundError) ctx.notices.toast(t`This isn't on the itinerary`); // deleted since the screen was drawn: the redraw says so too
            else if (!explainStorageFull(ctx, e)) ctx.notices.toast(messageOf(e));
          }
          ctx.render();
        },
      }, t`Go here instead`);
      return h('li', {},
        h('h3', { class: 'other-title', dir: 'auto', text: String(entry.title) }),
        entry.place?.name ? h('p', { class: 'sub', dir: 'auto', text: String(entry.place.name) }) : null,
        ...placeLines(entry, mine),
        first ? h('p', { ...mine(first), class: 'piece', text: first }) : null,
        h('div', { class: 'acts' }, go,
          entry.place?.name ? h('a', { class: 'btn', href: mapsUrl(entry.place, platform()), target: '_blank', rel: 'noopener noreferrer' }, t`Open in Maps`) : null));
    })));
}

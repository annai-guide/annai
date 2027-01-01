import { h, crumb, t, plural, asUser, messageOf } from '../dom.js';
import { explainStorageFull } from '../storage-full.js';
import { component, mount } from '../slots.js';
import { packLine } from '../offline-pack.js';
import { planRows, planDays, legKm, shioriUndos, PLAN_FILE, BOOKING_FILE, stopNumbers, gapsShown, heardPieces, isSpot, pieceWords, alternativesOf, lacks, standing } from '../../core/plan.js';
import { isOver } from '../../core/now.js';
import { planToIcs } from '../../core/ics.js';
import { loadLinks, expandLink } from '../../core/links.js';
import { readAppSettings } from '../../core/settings.js';
import { tripZoneOf } from '../../core/trip-files.js';
import { tripMirror, fileEnd } from '../../core/scopes.js';
import { platform } from '../platform.js';
import { saveFile } from '../save.js';
import { todayOf, todayTop, drivingTrip, nowOf } from '../today.js';
import { ask } from '../ask.js';
import { openTrip, openOrTell, toTalk } from '../open-trip.js';
import { canAsk } from '../composer.js';
import { quote } from '../../core/agent/blocks.js';
import { detailsHref, brief, rowName, lineName, constraintOf, checkCount, dateRange, day, distance, num, list, sentences, sentenceGap, talkHref, wording, speaksScreens } from '../format.js';

/** The tab picked on each history entry, per trip: a redraw or coming back keeps it, a new entry opens today's. @type {Map<string, string>} */
const kept = new Map();
/** @template {{ key: string, rows: unknown[] }} T @param {T[]} tabs @param {string | null} today @param {string | null} keep */
export const startTab = (tabs, today, keep) => tabs.find((x) => x.key === keep) ?? tabs.find((x) => x.key === today) ?? tabs.find((x) => x.rows.length) ?? tabs[0];

/**
 * The Itinerary (spec §16.2): "Not on a day" (bookings with no time), day tabs, today's top, a timetable with ● fixed and ○ flexible, every booking on
 * its day with a quiet line for each night of a stay, the legs between stops, the check marks (§7.3), and "Add to calendar" (§8). A
 * tap on a row opens its details (the bookings-and-trips design, goal 6). A prepared day (plan ahead, §7.1) numbers its stops, shows each piece's
 * first sentence under its row, marks a passed one the traveller didn't hear "Not heard", and marks what a meal or stop still lacks (lacks: the user's
 * U312). A day from today on opens with Prepare this day (part 4), whose line on a part-prepared day names those gaps.
 * @param {any} ctx @param {{ parts: string[] }} route
 */
export async function renderPlan(ctx, route) {
  const own = route.parts[0] === 'trip';
  const id = own ? route.parts[1] : (ctx.agent?.target ?? null);
  // At a trip's own address, its conversation opens, as on its other screens.
  const scope = own ? openTrip(ctx) : id ? await ctx.store.tx(['scopes'], 'readonly', (/** @type {any} */ t) => t.getScope(id)) : null;
  if (!id || !scope || scope.kind !== 'trip') {
    return h('div', { class: 'screen' }, h('h1', { class: 'title', text: t`Itinerary` }), h('p', { class: 'empty' }, t`Open a trip to see its itinerary.`, sentenceGap(), h('a', { href: '#/trips' }, t`Go to Trips`)));
  }
  // Where a row's details come back to: this Plan, by the address it was opened at.
  const here = route.parts[0] === 'trip' ? `#/trip/${encodeURIComponent(id)}/plan` : '#/plan';
  const trip = tripMirror(await ctx.ws.readJSON(id, '/trip.json').catch(() => null)); // its dates, as home reads them: a date that is no date reads as none
  const fallbackTz = await tripZoneOf(ctx.ws, id);
  const plan = await records(ctx, id, '/plan/', PLAN_FILE);
  const bookings = await records(ctx, id, '/bookings/', BOOKING_FILE);
  const items = plan.list.map((x) => ({ path: x.path, item: x.value }));
  const rows = planRows(items, bookings.list.map((x) => ({ path: x.path, booking: x.value })), { fallbackTz });
  const { days, untimed, notOnDay } = planDays(rows, trip);
  // What a row still lacks (lacks, U312), asked of its stored item (a set's start row is drawn without its end) and the row's booking.
  const stored = new Map(plan.list.map((x) => [x.path, x.value]));
  /** @type {GapOf} */
  const gapOf = (r) => (r.from === 'item' ? lacks(stored.get(r.path), r.booking) : null);
  // Plan files Shiori changed last, and what Undo does, from two reads of the log.
  const undo = await shioriUndos(ctx.ws, id, plan.list);
  // What the piece lines read (plan ahead; the user's pick, 2026-11-30, "Keep the mark"): the pieces heard, from the
  // trip's reminder entries (nothing new stored), the spots passed and the time.
  /** @type {Pieces} */
  const pieces = { heard: new Set(), passed: undefined, now: 0, mine: wording(await readAppSettings(ctx.ws), true), lines: new Map() };
  const readPieces = async () => {
    await ctx.live?.tripsRead; // passed() is so once live mode's start has read the plan (it is not awaited at boot)
    // Heard here: what a file's maker heard is theirs (fileEnd).
    pieces.heard = heardPieces(await ctx.store.tx(['events'], 'readonly', async (/** @type {any} */ t) => t.listEvents(id, { types: ['reminder'], after: await fileEnd(t, id) })));
    pieces.passed = ctx.live?.passed?.(id);
    pieces.now = nowOf(ctx.live);
  };
  const links = await loadLinks({ ws: ctx.ws }).catch(() => null);
  const pack = await packLine(ctx, id);

  const tabs = [...days.map((d) => ({ key: d.key, label: day(d.key, true), rows: d.rows })), ...(untimed.length ? [{ key: '', label: t`No time yet (${num(untimed.length)})`, rows: untimed }] : [])];
  const today = todayOf(ctx.live);
  const picked = `${ctx.entry} ${id}`;
  const first = startTab(tabs, today, kept.get(picked) ?? null);
  const panel = h('div', { class: 'plan-day', role: 'tabpanel' });
  // Today's tab opens with where you are, the chips and plugins' sections (todayTop), and Driving. An Itinerary with no tab for today (a trip before or
  // after its dates, a chat with nothing today, a long trip's day past its first 60, one with no tabs) has the Driving row alone, and only the trip in
  // play's has it: where you are and the sun's times are today's, so no other day's tab shows them. Driving shows one trip, so only that trip links to it.
  const hasToday = tabs.some((x) => x.key === today);
  await ctx.agent?.opening.catch(() => {});
  // The pieces' reads come last, after every other await, and live mode's urgent reminders are heard from before them: one made while they are read is noted
  // (told), and they are read again, so no tell falls between the read and the listening (a piece said then would read "Not heard"). Not drawn yet, nothing
  // else is done with a tell.
  let drawn = false;
  let told = false;
  const off = ctx.live?.onReminders((level) => {
    if (!drawn) {
      if (level === 'urgent') told = true;
      return;
    }
    if (!drive.isConnected) {
      off?.();
      return;
    }
    link();
    if (level === 'urgent') redraw().catch(() => {});
  });
  try {
    do {
      told = false;
      await readPieces();
    } while (told);
  } catch (e) {
    off?.();
    throw e;
  }
  const drive = h('div', { class: 'acts' }, h('a', { class: 'btn', href: '#/drive' }, t`Driving`));
  const top = h('div', { class: 'today-top' }, ...(hasToday ? todayTop(ctx, { title: scope.title, rows, tz: fallbackTz }) : []), drive);
  // On today's tab the link's room stays, so nothing below moves; with no tab for today the row is all the top, and it takes no room where there is no link.
  const link = () => {
    const on = id === drivingTrip(ctx);
    if (hasToday) drive.style.visibility = on ? '' : 'hidden';
    else top.hidden = !on;
  };
  link();
  drawn = true; // from here an urgent reminder (any made, a piece among them) reads the heard set anew and draws the piece lines again in place; a calm one (a fix) costs no read
  /** @type {HTMLButtonElement[]} */
  const buttons = tabs.map((x) => h('button', { type: 'button', role: 'tab', class: 'tab', onclick: () => { kept.set(picked, x.key); if (todayOf(ctx.live) === today) show(x); else ctx.render(); } }, x.label));
  /** Draws a day, reading the time and the spots passed (the heard set is as of the last reminder). @param {typeof tabs[number]} tab */
  function show(tab) {
    pieces.now = nowOf(ctx.live);
    pieces.passed = ctx.live?.passed?.(id);
    buttons.forEach((b, i) => b.setAttribute('aria-selected', String(tabs[i] === tab)));
    panel.setAttribute('aria-label', tab.label);
    if (hasToday) top.hidden = tab.key !== today;
    // Not "No time yet" (key '') or a past day.
    const prepare = tab.key && today !== null && tab.key >= today && tab.rows.length ? prepareButton(ctx, id, tab, gapOf) : null;
    // Only a day is numbered, never "No time yet".
    panel.replaceChildren(...(prepare ? [prepare] : []), tab.rows.length ? timetable(ctx, id, tab.rows, links, undo, here, fallbackTz, pieces, tab.key !== '', gapOf) : h('p', { class: 'empty', text: t`Nothing planned this day.` }));
  }
  /** The piece lines again, in place (Pieces.lines): read anew, and those no longer on the page forgotten. */
  async function redraw() {
    await readPieces();
    for (const [el, r] of [...pieces.lines]) {
      pieces.lines.delete(el);
      const line = el.isConnected ? pieceLine(r, pieces) : null;
      if (line) el.replaceWith(line);
    }
  }
  if (first) {
    show(first);
    // Drawn anew, the strip is back at its start: a redraw holds it where it was, anything else brings the tab shown into view.
    const b = buttons[tabs.indexOf(first)];
    const held = ctx.moved ? null : document.querySelector('.tabs')?.scrollLeft;
    requestAnimationFrame(() => { const s = b.parentElement; if (s) s.scrollLeft = held ?? b.offsetLeft - s.offsetLeft; });
  }

  const save = h('button', {
    class: 'btn', type: 'button', disabled: !rows.some((r) => r.from === 'item' && r.at !== null), // the calendar holds plan items
    onclick: async () => {
      const { text, left } = planToIcs(standing(items, new Map(bookings.list.map((x) => [x.path, x.value])), { fallbackTz }).map((x) => x.item), { name: scope.title, tripId: id, now: Date.now() });
      const outcome = await saveFile(new Blob([text], { type: 'text/calendar' }), `${String(scope.title).replace(/[\\/:*?"<>|]+/g, '-').trim() || 'plan'}.ics`);
      if (outcome === 'cancelled') return;
      ctx.notices.toast(sentences(t`Saved the itinerary.`, left ? plural(left, "# item has no time yet, so it isn't in it.", "# items have no time yet, so they aren't in it.") : ''));
    },
  }, t`Add to calendar`);
  const broken = plan.broken + bookings.broken;
  // "1 plan file and 2 booking files": each counted as what it is.
  const unread = list([plan.broken ? plural(plan.broken, '# itinerary file', '# itinerary files') : '', bookings.broken ? plural(bookings.broken, '# booking file', '# booking files') : ''].filter(Boolean));
  // At the trip's own address it is the conversation's sheet, a history entry of its own (phone Back closes it), its crumb back there.
  return h('div', { class: own ? 'screen sheet' : 'screen' },
    h('p', { class: 'crumbs' }, crumb(own ? talkHref(id) : `#/trip/${encodeURIComponent(id)}`, h('span', { dir: 'auto', text: scope.title }))),
    h('h1', { class: 'title', text: t`Itinerary` }),
    h('p', { class: 'sub', text: [scope.title, trip.start ? dateRange(trip.start, trip.end) : null].filter(Boolean).join(' · ') }),
    pack,
    notOnDay.length ? h('section', { class: 'not-on-day', 'aria-label': t`Not on a day` },
      h('h2', { class: 'section', text: t`Not on a day` }),
      h('ol', { class: 'timetable' }, ...notOnDay.map((r) => row(ctx, id, r, undo, here, fallbackTz, pieces)))) : null,
    tabs.length && rows.length ? h('div', { class: 'tabs', role: 'tablist', 'aria-label': t`Days` }, ...buttons) : null,
    top,
    tabs.length && rows.length ? panel : null,
    rows.length ? null : h('p', { class: 'empty', text: t`No itinerary yet. Ask Shiori to plan with you, or add a calendar file (.ics) in Details.` }),
    broken ? h('p', { class: 'sub warn', text: broken === 1 ? t`${unread} couldn't be read. Open the files in Details to fix it.` : t`${unread} couldn't be read. Open the files in Details to fix them.` }) : null,
    h('div', { class: 'acts' }, save));
}

/** @typedef {(r: import('../../core/plan.js').PlanRow) => { piece: boolean, others: boolean } | null} GapOf  what a row still lacks (lacks) */

/**
 * Prepare this day (plan ahead, part 4) and its line; none with a plugin's dock, as Ask Shiori about this. No state: the dock is its progress and Stop,
 * a tap again goes on (the user's U271, Q-CB); the line asks to keep annai on screen, and the keep-awake holds it on while she works (U272). On a
 * part-prepared day the line says first what is still missing, the sentence the tap adds (U312: "on the button of a part-prepared day").
 * @param {any} ctx @param {string} id @param {{ label: string, rows: import('../../core/plan.js').PlanRow[] }} tab its day @param {GapOf} gapOf
 */
function prepareButton(ctx, id, tab, gapOf) {
  if (!canAsk(ctx)) return null;
  const missing = stillMissing(ctx, id, tab.rows, true, gapOf);
  return h('div', { class: 'prepare-day' },
    h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', onclick: () => prepareDay(ctx, id, tab, gapOf) }, t`Prepare this day`)),
    h('p', { class: 'sub', text: missing ? sentences(missing, t`Keep annai on screen until Shiori is done.`) : t`Shiori adds spots on the way, what she says at each stop, and other places for meals and stops. Keep annai on screen until she's done.` }));
}

/**
 * The traveller's own line, sent as a tap that comes as words: a turn of theirs. Into the Itinerary's trip only: opened first if it isn't the open one,
 * as askAbout does, nothing sent if it won't open, and kept there if another opens meanwhile (scope); with what is still missing (stillMissing).
 * @param {any} ctx @param {string} id @param {{ label: string, rows: import('../../core/plan.js').PlanRow[] }} tab @param {GapOf} gapOf
 */
async function prepareDay(ctx, id, { label, rows }, gapOf) {
  const speaks = speaksScreens(await readAppSettings(ctx.ws));
  // The names in it are the plan's (a calendar's, a file's), not the traveller's words: each is quoted, whole, as the button's line has it.
  const line = sentences(asUser(speaks)`Please prepare ${label} for us.`, stillMissing(ctx, id, rows, speaks, gapOf, (r) => quote(rowName(r))));
  if (ctx.agent.target !== id && !(await openOrTell(ctx, id))) return;
  ctx.agent.send(line, { chose: true, scope: id });
  if (ctx.agent.target === id) toTalk(ctx); // else the traveller opened another meanwhile: they stay where that took them
}

/**
 * On a prepared day, what its rows still ahead lack, by name (U312: "Still missing: …"): the traveller's words after their line, and the button's line
 * before the tap; '' for none. @param {any} ctx @param {string} id @param {import('../../core/plan.js').PlanRow[]} rows the day's, as drawn
 * @param {boolean} speaks in the screens' language, else English (asUser) @param {GapOf} gapOf @param {(r: import('../../core/plan.js').PlanRow) => string} [nameOf] a row's name in the line
 */
function stillMissing(ctx, id, rows, speaks, gapOf, nameOf = rowName) {
  if (!gapsShown(rows)) return '';
  const [now, passed] = [nowOf(ctx.live), ctx.live?.passed?.(id)];
  const ahead = rows.filter((r) => !isOver(r, now, { passed }));
  const named = (/** @type {'piece' | 'others'} */ k) => list(ahead.filter((r) => gapOf(r)?.[k]).map(nameOf));
  const [noWords, noOthers] = [named('piece'), named('others')];
  if (noWords && noOthers) return asUser(speaks)`Still missing: what Shiori says at ${noWords}; other places for ${noOthers}.`;
  if (noOthers) return asUser(speaks)`Still missing: other places for ${noOthers}.`;
  return noWords ? asUser(speaks)`Still missing: what Shiori says at ${noWords}.` : '';
}

/**
 * A timetable row: a plugin's (spec §16.4: plan-row) when one replaces annai's, else annai's own, which
 * also takes the place of a plugin's that fails, at once or later.
 * @param {any} ctx @param {string} trip @param {import('../../core/plan.js').PlanRow} r @param {string} when @param {() => HTMLElement} own
 */
function planRowOf(ctx, trip, r, when, own) {
  const c = component(ctx, 'plan-row');
  if (!c) return own();
  const it = r.item;
  const li = h('li', { class: ['plan-row', 'plugin-row', constraintOf(it.fixed).cls] });
  const row = { trip, path: r.path, when, title: rowName(r), fixed: Boolean(it.fixed), place: it.place?.name ? String(it.place.name) : '', kind: String(it.kind ?? '') };
  /** @type {HTMLElement | null} */
  let instead = null;
  mount(ctx, c, li, (ui) => c.item.render(li, row, ui), {
    what: 'plan-row',
    onFail: () => {
      instead = own();
      li.parentNode?.replaceChild(instead, li); // a later failure: the row is already in its list
    },
  });
  return instead ?? li;
}

/**
 * The records in a folder, and how many couldn't be read. Only files directly in it count: those are what the
 * format check and the booking rule cover, so nothing in a subfolder shows as a plan item or a confirmed booking.
 * @param {any} ctx @param {string} id @param {string} prefix @param {RegExp} shape
 */
async function records(ctx, id, prefix, shape) {
  /** @type {{ path: string, value: Record<string, any>, author: string }[]} */
  const list = [];
  let broken = 0;
  for (const f of await ctx.ws.list(id, prefix)) {
    if (!shape.test(f.path)) continue;
    try {
      const value = await ctx.ws.readJSON(id, f.path);
      if (value && typeof value === 'object' && !Array.isArray(value)) list.push({ path: f.path, value, author: f.author });
      else broken++;
    } catch {
      broken++;
    }
  }
  return { list, broken };
}

/**
 * @typedef {{ heard: Set<string>, passed: Set<string> | undefined, now: number, mine: (text: string) => Record<string, any>,
 *   lines: Map<HTMLElement, import('../../core/plan.js').PlanRow> }} Pieces  what a row needs of the pieces (plan ahead): the paths of those heard
 *   (heardPieces), the spots passed (Live.passed), now, her words' language, and the piece lines on the page with their rows, to be drawn again
 */

/**
 * @param {any} ctx @param {string} id @param {import('../../core/plan.js').PlanRow[]} rows @param {any} links @param {Map<string, { restore: string } | { remove: true }>} undo
 * @param {string} here @param {string} fallbackTz @param {Pieces} pieces @param {boolean} onDay a day's tab, which a piece numbers (stopNumbers), which marks gaps (gapsShown) and has legs:
 *   what has no time yet stands in the order of its names
 * @param {GapOf} gapOf
 */
function timetable(ctx, id, rows, links, undo, here, fallbackTz, pieces, onDay, gapOf) {
  /** @type {HTMLElement[]} */
  const out = [];
  const numbers = onDay ? stopNumbers(rows) : new Map();
  // Only a prepared day marks gaps (U312; gapsShown: a piece or other places on any item): on one nobody prepared, every row would be one.
  const marks = onDay && gapsShown(rows);
  /** The last row that is neither a spot nor a quiet line: a leg goes from it. @type {import('../../core/plan.js').PlanRow | null} */
  let from = null;
  for (const r of rows) {
    // A quiet line has no legs to or from it; a spot neither (plan ahead, §7.1): the leg to the next stop goes from the stop before it, as Driving's directions do.
    const stop = r.from !== 'line' && !isSpot(r.item);
    const km = onDay && stop && from ? legKm(from, r) : null;
    if (from && km !== null) out.push(leg(from, r, km, links));
    out.push(row(ctx, id, r, undo, here, fallbackTz, pieces, numbers.get(r), marks ? gapOf(r) : null));
    if (stop) from = r;
  }
  return h('ol', { class: 'timetable' }, ...out);
}

/**
 * @param {any} ctx @param {string} id @param {import('../../core/plan.js').PlanRow} r @param {Map<string, { restore: string } | { remove: true }>} undo @param {string} here
 * @param {string} fallbackTz @param {Pieces} pieces @param {number} [n] its number on a prepared day
 * @param {{ piece: boolean, others: boolean } | null} [gap] what it still lacks on a prepared day (gapOf)
 */
function row(ctx, id, r, undo, here, fallbackTz, pieces, n, gap = null) {
  const it = r.item;
  // "Staying at Hotel Aurora Test · night 2 of 7", "Car · day 3 of 8": a quiet line, not a link; a cancelled booking's is one, to its code.
  if (r.from === 'line') return h('li', { class: 'plan-row night' }, r.line ? h('span', { class: 'stay', text: lineName(r) }) : h('a', { class: 'stay', dir: 'auto', href: detailsHref(id, r, here), text: rowName(r) }));
  // "22:00–05:30 +1 EST": an end on a later day, or in another zone, says so; so does an Arrive row ("07:30 EST").
  const later = r.endDays ? `${r.endDays > 0 ? '+' : '−'}${Math.abs(r.endDays)}` : '';
  const when = it.kind === 'all-day' ? t`All day` : r.end ? [`${r.time}–${r.end}`, later, r.endZone].filter(Boolean).join(' ') : [r.time, r.endZone].filter(Boolean).join(' ');
  // A plugin's row (spec §16.4: plan-row), or annai's own, also when the plugin's fails.
  const c = constraintOf(it.fixed);
  const checks = r.checkFields.length ? checkCount(r.booking, { fallbackTz }) : 0;
  return planRowOf(ctx, id, r, when, () => h('li', { class: ['plan-row', c.cls] },
    h('span', { class: 'when', text: when }),
    h('span', { class: 'mark', 'aria-hidden': 'true', text: c.mark }),
    h('a', { class: 'what', href: detailsHref(id, r, here) },
      ...(c.word ? [h('span', { class: 'visually-hidden', text: c.word }), ' '] : []),
      h('span', { class: 'name', dir: 'auto' }, ...(n ? [h('span', { class: 'stop-n', text: num(n) }), ' '] : []), rowName(r)),
      it.place?.name ? h('span', { class: 'sub', dir: 'auto', text: String(it.place.name) }) : null,
      pieceLine(r, pieces) ?? (gap?.piece ? h('span', { class: 'gap', text: t`Nothing to say here yet` }) : null),
      othersLine(r, gap)),
    checks || r.missing || undo.has(r.path) ? h('span', { class: 'chips' },
      // The fields Shiori is unsure of (an old booking's: every part it has): the details mark which.
      checks ? h('a', { class: 'chip check', href: detailsHref(id, r, here) }, plural(checks, 'Check # detail', 'Check # details')) : null,
      r.missing ? h('span', { class: 'chip warn', text: t`Booking missing` }) : null,
      undoChip(ctx, id, r, undo.get(r.path))) : null,
    r.note ? h('span', { class: 'note sub warn', text: r.note }) : null));
}

/**
 * A piece's line under its row (plan ahead, §7.1): its first sentence (brief) of its plain words, and "Not heard" beside it once the row is
 * over (a spot once passed) and the conversation's record has no entry of it said aloud (the user's pick, 2026-11-30, "Keep the
 * mark"). Only the plan item's own row carries it, never a set's end. @param {import('../../core/plan.js').PlanRow} r @param {Pieces} pieces
 */
function pieceLine(r, pieces) {
  const piece = r.from === 'item' ? pieceWords(r.item) : '';
  if (!piece) return null;
  const words = brief(piece);
  // isOver is false for a row with no time or all day: a piece annai never says by itself (pieceMoment) is never missed.
  const missed = isOver(r, pieces.now, { passed: pieces.passed }) && !pieces.heard.has(`/trip${r.path}`);
  const line = h('span', { class: 'piece-line' }, h('span', { ...pieces.mine(words), class: 'piece', text: words }), missed ? h('span', { class: 'not-heard', text: t`Not heard` }) : null);
  pieces.lines.set(line, r);
  return line;
}

/**
 * How many other places a plan item keeps (plan ahead, part 3, §4.2), a quiet line inside its row's link, on every day: previewing the day is reading the
 * Itinerary, and at a closed place it says where they are. Only the item's own row, never a set's end; none, on a prepared day, says so (U312).
 * @param {import('../../core/plan.js').PlanRow} r @param {{ others: boolean } | null} [gap] gapOf's, on a prepared day
 */
function othersLine(r, gap) {
  const n = r.from === 'item' ? alternativesOf(r.item).length : 0;
  if (n) return h('span', { class: 'others-line', text: plural(n, '# other place', '# other places') });
  return gap?.others ? h('span', { class: 'gap', text: t`No other places` }) : null;
}

/**
 * Undo for an item Shiori changed: back as it was before what she changed for the last request, or, one she added for it, removed
 * after asking (its history keeps it, spec §4.9).
 * @param {any} ctx @param {string} id @param {import('../../core/plan.js').PlanRow} r @param {{ restore: string } | { remove: true } | undefined} u
 */
function undoChip(ctx, id, r, u) {
  if (!u) return null;
  const title = String(r.item.title ?? r.path);
  const failed = (/** @type {unknown} */ e, /** @type {{ removal?: false }} */ o = {}) => { if (!explainStorageFull(ctx, e, o)) ctx.notices.toast(messageOf(e)); };
  if ('remove' in u) {
    return h('button', {
      class: 'chip undo', type: 'button',
      onclick: async () => {
        if (!(await ask({ title, body: t`Shiori added this to the itinerary. Remove it?`, yes: t`Remove` }))) return;
        try {
          await ctx.ws.delete(id, r.path, { author: 'user' });
        } catch (e) {
          return failed(e, { removal: false });
        }
        ctx.notices.toast(t`Undone: ${title} is off the itinerary.`);
        ctx.render();
      },
    }, t`Added by Shiori · Undo`);
  }
  return h('button', {
    class: 'chip undo', type: 'button',
    onclick: async () => {
      // Asked again at the tap: where she has written it for another request since the Itinerary was drawn (as she works), the row is only drawn as it is now.
      const now = /** @type {any} */ ((await shioriUndos(ctx.ws, id, [{ path: r.path, author: 'shiori' }])).get(r.path));
      if (now?.restore === u.restore) {
        try {
          await ctx.ws.restore(id, r.path, u.restore, { author: 'user' });
        } catch (e) {
          return failed(e);
        }
        const name = String((await ctx.ws.readJSON(id, r.path).catch(() => null))?.title ?? title); // as it is now: after a switch, the place it is back at
        ctx.notices.toast(t`Undone: ${name} is back as it was before Shiori's last change.`);
      }
      ctx.render();
    },
  }, t`Changed by Shiori · Undo`);
}

/** The leg between two stops: how far apart, and directions in the phone's maps app. */
function leg(/** @type {any} */ a, /** @type {any} */ b, /** @type {number} */ km, /** @type {any} */ links) {
  const prefer = platform() === 'ios' ? 'apple' : 'google';
  const maps = links?.maps?.find((/** @type {any} */ m) => m.id === prefer && m.modes.drive) ?? links?.maps?.find((/** @type {any} */ m) => m.modes.drive);
  const p = a.item.place;
  const q = b.item.place;
  const url = maps ? expandLink(maps.directions, { origin: `${p.lat},${p.lng}`, destination: `${q.lat},${q.lng}`, mode: maps.modes.drive }) : null;
  return h('li', { class: 'leg' },
    h('span', { text: t`≈ ${distance(km)} apart` }),
    url ? h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener noreferrer' }, t`Directions`) : null);
}

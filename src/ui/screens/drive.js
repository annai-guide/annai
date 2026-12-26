import { h, crumb, t, tc, asUser, messageOf } from '../dom.js';
import { reminderParts } from './talk.js';
import { storedTexts } from '../../core/agent/log.js';
import { annais } from '../../core/agent/loop.js';
import { talks, fileEnd } from '../../core/scopes.js';
import { shownSettings } from '../../core/shown.js';
import { shownCard, cardWho } from '../cards.js';
import { explainStorageFull } from '../storage-full.js';
import { routeStrip, nextStop, dayStrip } from '../../core/now.js';
import { loadLinks, mapsLinks } from '../../core/links.js';
import { tripPlan } from '../../core/trip-files.js';
import { readAppSettings } from '../../core/settings.js';
import { distance, duration, sentenceGap, sentences, speaksScreens, wording, replyBefore, num, brief } from '../format.js';
import { knownFix } from '../live-chip.js';
import { planDays, stopNumbers, isSpot, pieceWords } from '../../core/plan.js';
import { nowOf, todayOf, driveBack, drivingTrip, askIn } from '../today.js';
import { quote } from '../../core/agent/blocks.js';

/** What Driving shows as Shiori's latest card: her card or words, or a reminder annai showed. */
const CARDS = ['out.show', 'out.speak', 'reminder'];
/** What else it reads, to know how long her cards stand: the user's lines and the wakes. */
const ENDS = ['msg.user', 'heard', 'wake'];

/**
 * @typedef {{ cards: any[], shown: any[] }} Latest  cards: her last turn's, which her words go under (with voice on she says a word about them once they are
 *   up); shown: the entries drawn, her words last once she has said something since the newest of the cards
 */
/** @type {Latest} */
const NOTHING = { cards: [], shown: [] };

/**
 * What Driving shows, after one more entry. Her cards stand, her latest words under them, until a newer card, a reminder, a wake annai started by itself, or a line of the
 * user's once she has said something since: a line spoken as the card comes ends nothing. One rule for the screen as it listens and as it is opened.
 * @param {Latest} was @param {any} e @returns {Latest}
 */
function after(was, e) {
  if (e.type === 'out.show') {
    const cards = e.data?.wake && e.data.wake === was.cards[0]?.data?.wake ? [...was.cards, e] : [e];
    return { cards, shown: cards };
  }
  if (e.type === 'out.speak') return { cards: was.cards, shown: [...was.cards, e] };
  if (e.type === 'reminder') return { cards: [], shown: [e] };
  // A turn's own first wake, and Kokoro's: Koe's of the same thing is written once she is free, which may be after the card it brought.
  const ends = e.type === 'wake' ? !e.data?.meanwhile && e.data?.half !== 'koe' && annais((e.data?.reasons ?? []).map((/** @type {any} */ r) => r.kind)) : talks(e) && was.shown.at(-1)?.type === 'out.speak';
  return ends ? { ...was, cards: [] } : was; // what is on the screen stays until the next thing of hers
}

/** Big quick-ask buttons (spec §16.2): what each says to Shiori, as the user's own words. The stop's name is the plan's (a calendar's, a file's), so it is quoted. @param {boolean} speaks @param {{ name: string } | undefined} next */
const quickAsks = (speaks, next) => [
  [t`What's around here?`, asUser(speaks)`What is around us right now that is worth knowing about?`],
  [t`Food`, asUser(speaks)`Where can we eat along the way?`],
  [t`Fuel or charging`, asUser(speaks)`Where is the next fuel station or charger?`],
  [t`Restroom`, asUser(speaks)`Where is the nearest restroom?`],
  [t`How long?`, next ? asUser(speaks)`How long until we reach ${quote(next.name)}?` : asUser(speaks)`How long until our next stop?`],
];

/** How far and how long to a stop, for the road ahead: "≈ 26 mi · about 1 hr, 12 min"; a minute at least, even standing at it. @param {{ km: number | null, minutes: number | null }} s */
export const roadText = (s) => (s.km === null ? '' : `≈ ${distance(s.km)} · ${t`about ${duration(Math.max(1, s.minutes ?? 0) * 60_000)}`}`);

/**
 * Scrolls a prepared day's strip to its You row (plan ahead, §7.3), once the strip is on the page and laid out: the first draw is made before the
 * screen is. It looks at each frame for up to 60 (about a second, more than a screen takes to go on the page), then gives up.
 * @param {HTMLElement} strip @param {number} [tries]
 */
function toYou(strip, tries = 60) {
  requestAnimationFrame(() => {
    if (!strip.isConnected) {
      if (tries > 1) toYou(strip, tries - 1);
      return;
    }
    const row = strip.querySelector('.you');
    if (row) strip.scrollTop += row.getBoundingClientRect().top - strip.getBoundingClientRect().top;
  });
}

/**
 * The places "Where are you?" offers, eight at most: the stops of today (a stay's on each of its nights), then those of the days nearest to it, in the order of the
 * day; never a spot passed on the road (plan ahead). @param {import('../../core/plan.js').PlanRow[]} rows @param {string | null} today
 */
function likelyPlaces(rows, today) {
  const away = (/** @type {import('../../core/plan.js').PlanRow} */ r) => (r.day && today ? Math.abs(Date.parse(r.day) - Date.parse(today)) : Number.MAX_VALUE);
  /** @type {Map<string, { name: string, lat: number, lng: number }>} by name: a place is offered once */
  const out = new Map();
  for (const { item: { place: p, title } } of rows.filter((r) => !isSpot(r.item)).sort((a, b) => away(a) - away(b) || (a.at ?? 0) - (b.at ?? 0))) {
    if (typeof p?.lat !== 'number' || typeof p.lng !== 'number') continue;
    const name = String(p.name ?? title ?? t`An itinerary place`);
    if (!out.has(name)) out.set(name, { name, lat: p.lat, lng: p.lng });
  }
  return [...out.values()].slice(0, 8);
}

/** Sends a tap's words to Shiori (askIn), or says that they weren't. @param {any} ctx @param {string} text @param {{ of?: string }} [o] askIn's @returns {Promise<boolean>} */
async function askShiori(ctx, text, o) {
  try {
    await askIn(ctx, text, o);
    return true;
  } catch (e) {
    if (!explainStorageFull(ctx, e)) ctx.notices.card({ tone: 'warn', title: t`Shiori wasn't asked`, body: sentences(messageOf(e), t`Try again.`), errors: [e] });
    return false;
  }
}

/**
 * Driving (spec §16.2): the route strip, a maps card, big quick-ask buttons, and the big dock
 * ("voice layouts, such as driving, enlarge the dock"). Shiori's latest words or card show here, so
 * nothing needs the Conversation while driving. On a prepared day (plan ahead, §7.3) the strip is the day's numbered list (chief's
 * decision C339); directions go to the next stop that isn't a spot. The plan is read again as it changes, whoever changes it: a traveller who asks for the other
 * lunch place by voice is led there. The shell sizes the dock, by the address on show.
 * @param {any} ctx
 */
export async function renderDrive(ctx) {
  await ctx.agent?.opening.catch(() => {});
  const id = drivingTrip(ctx);
  if (!id) {
    return h('div', { class: 'screen' }, h('h1', { class: 'title', text: t`Driving` }),
      h('p', { class: 'empty' }, t`Open a trip to see the road ahead.`, sentenceGap(), h('a', { href: '#/trips' }, t`Go to Trips`)));
  }
  const live = ctx.live;
  const links = await loadLinks({ ws: ctx.ws }).catch(() => null);
  const speaks = speaksScreens(await readAppSettings(ctx.ws));
  const strip = h('ol', { class: 'route-strip', 'aria-label': t`The road ahead` });
  const maps = h('div', { class: 'maps-card' });
  const ask = h('div', { class: 'quick-ask' });
  const gps = h('div', { class: 'acts' });
  // With no GPS, the user can say where they are, from the plan's places (spec §17: "a manual place").
  const where = h('div', { class: 'acts' });
  const latest = h('div', { class: 'drive-latest', 'aria-live': 'polite' });
  /** @type {string | null | undefined} */
  let asked; // the stop they're for: a fix moves their start, and rebuilds nothing under a finger
  const mine = wording(await readAppSettings(ctx.ws), true);
  /** Where "You" stood in the prepared strip at the last draw: the strip scrolls to it when it moves (and as it opens), and else stays where the traveller left it. */
  let youAt = -1;
  await live?.tripsRead; // passed() is so once live mode's start has read the plan (it is not awaited at boot)
  let plan = await tripPlan(ctx.ws, id);
  const draw = () => {
    const { rows, rides } = plan;
    const here = live ? knownFix(live) : null; // not a position from before the GPS was lost
    const now = nowOf(live);
    const activity = live?.activity ?? 'unknown';
    const seen = { passed: live?.passed?.(id), rides };
    // A prepared day (plan ahead): today's rows on the Itinerary, numbered there (stopNumbers); any other day: none.
    const today = planDays(rows, {}).days.find((d) => d.key === todayOf(live))?.rows ?? [];
    const numbers = stopNumbers(today);
    const you = h('li', { class: 'you' }, here ? tc('route strip')`You` : live?.on ? t`You (finding where)` : t`You (GPS off)`);
    /** A stop's piece, its first sentence, under it (the whole piece is in the details). @param {import('../../core/plan.js').PlanRow} r */
    const piece = (r) => {
      const words = r.from === 'item' ? brief(pieceWords(r.item)) : '';
      return words ? h('span', { ...mine(words), class: 'piece', text: words }) : null;
    };
    if (numbers.size) {
      // The whole day's numbered list (chief's decision C339): the stops that are over, behind
      // and quieter, then You, then the stops ahead with how far each is, then any that are neither (farther than a day's drive, all day) with no distance;
      // in a box about three stops high that scrolls in itself, so the maps card and the quick asks stay on the first screen. No Say it and no tappable
      // names: a screen used while moving. Today's stops only: what comes after the day (tomorrow's first stop) is no part of its list. now.js decides which.
      const { behind, ahead, other } = dayStrip(rows, [...numbers.keys()], here, now, activity, seen);
      const at = (/** @type {import('../../core/plan.js').PlanRow} */ r) => (r.time ? t`at ${r.time}` : '');
      const name = (/** @type {import('../../core/plan.js').PlanRow} */ r) => String(r.item.place?.name ?? r.item.title ?? '');
      const numbered = (/** @type {import('../../core/plan.js').PlanRow} */ r) => (numbers.has(r) ? [h('span', { class: 'stop-n', text: num(/** @type {number} */ (numbers.get(r))) }), ' '] : []);
      const held = strip.scrollTop;
      strip.classList.add('prepared');
      strip.replaceChildren(
        ...behind.map((r) => h('li', { class: 'behind' }, h('span', { class: 'name' }, ...numbered(r), name(r)), h('span', { class: 'sub', text: at(r) }), piece(r))),
        you,
        ...ahead.map((s) => h('li', {}, h('span', { class: 'name' }, ...numbered(s.row), s.name), h('span', { class: 'sub', text: [at(s.row), roadText(s)].filter(Boolean).join(' · ') }), piece(s.row))),
        ...other.map((r) => h('li', {}, h('span', { class: 'name' }, ...numbered(r), name(r)), h('span', { class: 'sub', text: at(r) }), piece(r))));
      // To You as it opens and as a stop passes, once the strip is laid out (the first draw is before the screen is on the page): the You row then on it, as
      // a draw in between replaces the rows; else where the traveller left it.
      if (youAt !== behind.length) toYou(strip);
      else strip.scrollTop = held;
      youAt = behind.length;
    } else {
      const stops = routeStrip(rows, here, now, activity, 3, seen);
      // An empty strip says what is true: a stop farther than a day's drive is left out of the strip, so with one on the plan nothing is
      // planned within a day's drive, not nothing at all (a position mid-flight, or a manual one far from the trip).
      const farOnly = !stops.length && Boolean(here) && routeStrip(rows, null, now, 'unknown', 1).length > 0;
      strip.classList.remove('prepared');
      youAt = -1;
      strip.replaceChildren(
        you,
        ...stops.map((s) => h('li', {},
          h('span', { class: 'name', text: s.name }),
          h('span', { class: 'sub', text: [s.row.time ? t`at ${s.row.time}` : '', roadText(s)].filter(Boolean).join(' · ') }))),
        ...(stops.length ? [] : [h('li', { class: 'empty', text: farOnly ? t`Nothing more is planned within a day's drive.` : t`Nothing more is planned with a place.` })]));
    }
    // Directions and "How long?" go to the next stop that isn't a spot (plan ahead, §7.3), found past the strip's own length. With no distance (aboard), the
    // maps app is left to take where they are.
    const next = nextStop(rows, here, now, activity, seen);
    const go = next && links ? mapsLinks(links, { destination: `${next.place.lat},${next.place.lng}`, ...(here && next.km !== null ? { origin: `${here.lat},${here.lng}` } : {}), mode: 'drive' }) : [];
    if (asked === (asked = next ? next.name : null)) maps.querySelectorAll('a').forEach((a, i) => { a.href = go[i].url; });
    else {
      maps.replaceChildren(...(!next ? [] : links ? [
        h('strong', { class: 'card-title', text: t`Directions to ${next.name}` }),
        h('div', { class: 'acts' }, ...go.map((l) => h('a', { class: 'btn', href: l.url, target: '_blank', rel: 'noopener noreferrer', text: l.label }))),
      ] : [h('p', { class: 'sub', text: t`annai hasn't downloaded its maps links yet; it needs to be online once.` })]));
      ask.replaceChildren(...quickAsks(speaks, next ?? undefined).map(([label, text]) => h('button', {
        class: 'btn big', type: 'button',
        onclick: async () => { if (await askShiori(ctx, text)) ctx.notices.toast(t`Asked Shiori: ${text}`); },
      }, label)));
    }
    gps.replaceChildren(...(live && !live.on ? [h('button', { class: 'btn pri', type: 'button', onclick: () => live.setLive(true) }, t`Turn GPS on`)] : []));
    const lost = live?.on && (live.gps === 'denied' || live.gps === 'unavailable');
    const places = lost ? likelyPlaces(rows, todayOf(live)) : [];
    where.replaceChildren(...(!lost ? [] : [
      h('p', { class: 'sub', text: places.length ? t`Where are you?` : sentences(t`Where are you?`, t`The itinerary has no places to choose from yet.`) }),
      ...places.map((p) => h('button', {
        class: 'btn', type: 'button',
        onclick: async () => {
          await live.place(p);
          ctx.notices.toast(t`annai now knows you're at ${p.name}.`);
        },
      }, p.name))]));
  };
  draw();
  // While the screen is being drawn it is not on the page yet: only after that does "not on it" mean left, and then it stops listening.
  let drawing = true;
  /** @type {((() => void) | undefined)[]} */
  const offs = [];
  const stop = () => { for (const off of offs.splice(0)) off?.(); };
  const gone = () => {
    if (drawing || strip.isConnected) return false;
    stop();
    return true;
  };
  // A plan changed (prompt: live mode has read it) or a reminder was made (urgent): what Shiori changed is on the road at once, not once she is done, and a piece
  // said or shown passes its spot with no fix to say so. A read that fails, of the folders or of one file (unread), leaves the plan as it was. A calm look reads
  // nothing and draws all the same: with no position, nothing else does as the clock passes a stop.
  offs.push(live?.onChange(() => { if (!gone()) draw(); }), live?.onReminders?.(async (/** @type {string} */ level) => {
    if (gone()) return;
    if (level !== 'calm') {
      const read = await tripPlan(ctx.ws, id).catch(() => plan);
      if (!read.unread) plan = read;
    }
    draw();
  }));
  // Shiori's latest card: heard from before the log is read, so one that comes while it is read is not missed, and the entries are taken in their order in the log,
  // the newest drawing kept, whichever ends first.
  let held = NOTHING;
  let at = -1; // the log's seq of the newest entry taken
  let draws = 0;
  /** What came while the log was read, to take after it; null: read. @type {any[] | null} */
  let early = [];
  /** An entry's drawing, kept while it is on the screen: her words landing leave the card as it is (its photo doesn't blank, and a tap on its button isn't lost). @type {Map<number, Promise<HTMLElement>>} */
  const nodes = new Map();
  const drawLatest = async () => {
    const mine = ++draws;
    const { shown } = held;
    for (const seq of nodes.keys()) if (!shown.some((e) => e.seq === seq)) nodes.delete(seq);
    const drawn = await Promise.all(shown.map((e) => nodes.get(e.seq) ?? /** @type {Promise<HTMLElement>} */ (nodes.set(e.seq, eventCard(ctx, e)).get(e.seq))));
    if (mine !== draws) return;
    for (const el of [...latest.children]) if (!drawn.includes(/** @type {HTMLElement} */ (el))) el.remove();
    for (const [i, el] of drawn.entries()) if (latest.children[i] !== el) latest.insertBefore(el, latest.children[i] ?? null);
  };
  /** @param {any} e @returns {boolean} whether what is shown changed */
  const take = (e) => {
    if (e.seq <= at) return false;
    at = e.seq;
    const was = held.shown;
    held = after(held, e);
    return held.shown !== was;
  };
  offs.push(ctx.agent.on('event', (/** @type {any} */ e) => {
    if (gone() || e.scope !== id || !(CARDS.includes(e.type) || ENDS.includes(e.type))) return;
    if (early) early.push(e);
    else if (take(e)) drawLatest();
  }));
  try {
    const own = await ctx.store.tx(['events'], 'readonly', (/** @type {any} */ t) => fileEnd(t, id)); // a file's maker's cards aren't hers to show here
    const newest = (/** @type {any} */ o) => ctx.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(id, { reverse: true, ...o, after: Math.max(o.after ?? 0, own) }));
    const [last] = await newest({ types: CARDS, limit: 1 });
    // What stood before it: past 20 entries (a drive's radio, let pass, between a card and her word) her words show alone.
    const before = last ? await newest({ types: [...CARDS, ...ENDS], before: last.seq, limit: 20 }) : [];
    // And what came after it: a line or a wake that ends it, and a card written while the log was read.
    const since = last ? await newest({ types: [...CARDS, ...ENDS], after: last.seq }) : [];
    for (const e of [...before.reverse(), ...(last ? [last] : []), ...since.reverse(), ...early]) take(e);
    early = null;
    await drawLatest();
  } catch (e) {
    stop(); // no screen: the shell draws the error
    throw e;
  }
  const back = driveBack(ctx.drivingFrom);
  drawing = false;
  return h('div', { class: 'screen drive' },
    h('h1', { class: 'title', text: t`Driving` }),
    strip, maps, ask, latest, where, gps,
    h('p', {}, crumb(back.href, back.label)));
}

/** One of those, drawn: model output as text or through the card renderer, never innerHTML; her line alone, with her reply read from the log. @param {any} ctx @param {any} e */
async function eventCard(ctx, e) {
  const d = e.data ?? {};
  const app = await readAppSettings(ctx.ws);
  if (e.type === 'reminder') return h('p', { class: 'system-line' }, ...reminderParts(d, wording(app), wording(app, true)));
  const before = await replyBefore(ctx.store, e.scope, e).catch(() => []);
  const say = wording(app, true);
  const hers = (/** @type {string} */ x) => say(x, { before });
  const who = () => h('span', { class: 'who', text: t`Shiori` });
  if (e.type === 'out.show') return h('div', { class: 'shiori-card' }, h('span', { class: 'who', text: cardWho(ctx, d.card ?? {}) }), shownCard(d, { ctx, onChoice: (o) => { askShiori(ctx, o, { of: e.scope }); }, say: hers }));
  const text = String({ ...d, ...(await storedTexts(ctx.store, e)) }.text ?? '');
  if (!d.voice) return h('div', { class: 'shiori-card' }, who(), h('p', { ...hers(text), text }));
  // Said aloud: its words show, marked; with "Show what she says" off they fold away until asked (spec §2 principle 4, §16.1).
  if (shownSettings(app).showWords) return h('div', { class: 'shiori-card' }, h('span', { class: 'who-row' }, who(), h('span', { class: 'sub said-mark', text: t`said aloud` })), h('p', { ...hers(text), class: 'said-words', text }));
  const words = h('p', { ...hers(text), text, hidden: true });
  const show = h('button', { class: 'btn ghost', type: 'button', onclick: () => { words.hidden = false; show.remove(); } }, t`Show what she said`);
  return h('div', { class: 'shiori-card' }, who(), h('span', { class: 'sub', text: t`Said aloud` }), show, words);
}

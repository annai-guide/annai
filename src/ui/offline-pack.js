import { h, t, plural, linkIn, messageOf } from './dom.js';
import { size, relTime, num, list, sentences, sentenceGap } from './format.js';
import { connectionOf } from './platform.js';
import { explainStorageFull } from './storage-full.js';
import { partWords, failWords } from '../core/pack/download.js';

/**
 * The trip's Offline pack panel and the Itinerary's line (spec §11.5): what the pack holds, about how much
 * downloading takes (shown before anything is downloaded), how it stays up to date, and its sources.
 * @typedef {import('../core/pack/keeper.js').PackStatus} PackStatus
 */

/** "1,200 places, 40 Wikipedia summaries, 1 Wikivoyage guide". @param {NonNullable<PackStatus['manifest']>} m */
function holds(m) {
  return list([plural(m.places, '# place', '# places'), plural(m.summaries, '# Wikipedia summary', '# Wikipedia summaries'), plural(m.guides.length, '# Wikivoyage guide', '# Wikivoyage guides')], 'plain');
}

/** "2 hours ago", or nothing when the manifest doesn't say when (an empty at). @param {string} at */
export function downloadedWhen(at) {
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? relTime(ms) : '';
}

/**
 * What the panel says, and its button.
 * @param {PackStatus} s @param {string} connection what connectionOf says
 * @returns {{ lines: string[], button: string | null }}
 */
export function packWords(s, connection) {
  if (s.running) {
    const r = s.running;
    const [done, total] = [num(Math.min(r.done + 1, r.total)), num(r.total)];
    const line = r.total ? (r.label ? t`Downloading ${done} of ${total}: ${r.label}…` : t`Downloading ${done} of ${total}…`) : r.label ? t`Downloading: ${r.label}…` : t`Downloading…`;
    return { lines: [line], button: null };
  }
  if (!s.stops) return { lines: [t`The pack follows the itinerary: once the itinerary has places, it can be downloaded here.`], button: null };
  const about = size(s.estimate);
  const m = s.manifest;
  if (!m) {
    return {
      lines: [
        plural(s.stops, "For when there's no connection: places from OpenStreetMap, Wikipedia summaries and Wikivoyage guides, around the itinerary's stop and along the way between them. Shiori's nearby and guide read it first.",
          "For when there's no connection: places from OpenStreetMap, Wikipedia summaries and Wikivoyage guides, around the itinerary's # stops and along the way between them. Shiori's nearby and guide read it first."),
        t`Downloading sends the itinerary's places to OpenStreetMap and Wikipedia and place names to Wikivoyage; for places where annai reads Wikipedia in another language besides English, it also sends Wikidata item ids to Wikidata.`,
      ],
      button: t`Download (about ${about})`,
    };
  }
  const when = downloadedWhen(m.at);
  // With no file at all nothing came (a run cut off before the first part, or one whose parts all failed): the lines below say why.
  const lines = !m.files.length ? [] : [when ? t`Downloaded ${when} · ${size(m.bytes)} · ${holds(m)}.` : t`Downloaded · ${size(m.bytes)} · ${holds(m)}.`];
  if (m.guides.length) lines.push(t`Guides: ${list(m.guides.map((g) => g.title), 'plain')}.`);
  if (m.failed.length) {
    // Which part and why, from what the failure kept; one kept before then, in the English it kept.
    const f = m.failed[0];
    const why = f.said ? failWords(f.said) : f.why;
    lines.push(plural(m.failed.length, "One part didn't download: {0} ({1}).", "# parts didn't download: {0} ({1}).", f.part ? partWords(f.part) : f.label, why.replace(/[.!?。]$/u, '')));
  } else if (m.stopped) lines.push(t`The download was stopped before the end.`);
  /** @type {string | null} */
  let button = null;
  if (s.why === 'plan') {
    lines.push(t`The itinerary changed since.`);
    button = t`Update (about ${about})`;
  } else if (s.why === 'missing') button = m.failed.length ? t`Try again (about ${about})` : t`Download the rest (about ${about})`;
  else if (s.why === 'old') {
    lines.push(t`It is more than a month old.`);
    button = t`Update (about ${about})`;
  }
  // Not true where the pack waits for the traveller's Try again. A browser that names no connection (Safari: every iPhone) is one annai's own
  // downloads go on by themselves (keeper.js onItsOwn), so it says so.
  const waits = s.why !== null && !s.byItself;
  if (!waits) {
    lines.push(connection === 'unknown' ? t`annai keeps it up to date by itself while this conversation is open, on any connection: this browser doesn't say whether it is on Wi-Fi.`
      : t`On Wi-Fi, annai keeps it up to date by itself while this conversation is open.`);
  }
  return { lines, button };
}

/** The panel's line on her voice kept ahead (plan ahead, part 5): how many of the trip's pieces from today on are kept. @param {{ kept: number, total: number }} a */
export function aheadWords(a) {
  return t`Shiori's voice for what she says at each stop from today on: ${num(a.kept)} of ${num(a.total)} kept on this phone, for when there's no connection.`;
}

/**
 * The trip's Offline pack panel: what packWords says, how many pieces her voice is kept for (aheadWords), its button, Stop while downloading,
 * and the sources' credits. It follows the download, and her voice being kept, as they go.
 * @param {any} ctx @param {string} id the trip @returns {Promise<HTMLElement>}
 */
export async function packPanel(ctx, id) {
  const box = h('section', { class: 'pack', 'aria-label': t`Offline pack` });
  const keeper = ctx.pack;
  if (!keeper) return box;
  const go = () => {
    keeper.download(id).catch((/** @type {unknown} */ e) => {
      if (explainStorageFull(ctx, e)) return;
      ctx.notices.card({ tone: 'warn', title: t`The offline pack didn't download`, body: sentences(messageOf(e), t`What came is kept. Try again in a moment.`) });
    });
  };
  const draw = async () => {
    const s = await keeper.status(id, { count: true });
    const { lines, button } = packWords(s, connectionOf(navigator));
    const voice = await ctx.ahead?.status(id).catch(() => null);
    if (voice) lines.push(aheadWords(voice));
    // replaceChildren, unlike h, would show a null as the word.
    box.replaceChildren(...[
      h('h2', { class: 'section', text: t`Offline pack` }),
      ...lines.map((line) => h('p', { class: 'sub', text: line })),
      button || s.running ? h('div', { class: 'acts' },
        button ? h('button', { class: 'btn', type: 'button', onclick: go }, button) : null,
        s.running ? h('button', { class: 'btn', type: 'button', onclick: () => keeper.stop() }, t`Stop`) : null) : null,
      h('p', { class: 'sub' }, ...credits()),
    ].filter((n) => n !== null));
  };
  let drawing = draw();
  // The screen is built before it is on the page: a step that comes meanwhile is drawn after the first, and is no sign that the screen is gone.
  let building = true;
  /** @type {(() => void)[]} */
  const offs = [];
  const again = () => {
    if (!building && !box.isConnected) {
      for (const off of offs) off();
      return;
    }
    drawing = drawing.then(draw).catch(() => {});
  };
  offs.push(keeper.onChange(again));
  if (ctx.ahead) offs.push(ctx.ahead.onChange(again));
  try {
    await drawing;
  } finally {
    building = false;
  }
  return box;
}

/** The sources' credits. */
function credits() {
  const osm = h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener' }, /* en */ 'OpenStreetMap contributors');
  const cc = h('a', { href: 'https://creativecommons.org/licenses/by-sa/4.0/', target: '_blank', rel: 'noopener' }, /* en */ 'CC BY-SA');
  return linkIn(t`Places © ${osm.textContent}; summaries from Wikipedia and guides from Wikivoyage, ${cc.textContent}.`, osm, cc);
}

/**
 * The Itinerary's line about the pack, with the way to it, on every day (Now's until timeline stage 8): before the trip too, a pack never downloaded says so.
 * Null when the plan has no places. @param {any} ctx @param {string} id @returns {Promise<HTMLElement | null>}
 */
export async function packLine(ctx, id) {
  const s = ctx.pack ? await ctx.pack.status(id).catch(() => null) : null;
  if (!s?.stops) return null;
  const when = s.manifest ? downloadedWhen(s.manifest.at) : '';
  const text = !s.manifest ? t`No offline pack yet.`
    : s.why === 'plan' ? t`The offline pack is from before the itinerary changed.`
      : s.why === 'missing' ? t`The offline pack still has something to download.` // a part failed or never came (an old copy may stand), its run was stopped or hasn't ended, or a language changed: its panel says which
        : when ? t`Offline pack: downloaded ${when}.` : t`Offline pack: downloaded.`;
  return h('p', { class: 'sub pack-line' }, text, sentenceGap(), h('a', { href: `#/trip/${encodeURIComponent(id)}` }, t`Offline pack`));
}

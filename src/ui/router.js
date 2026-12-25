import { decodeSafe } from '../core/agent/net.js';

/**
 * Hash routes: "#/<screen>" (shell.js's SCREENS), "#/trip/<id>/<talk, file, plan, booking, item, recap or replay>", "#/talk/me" (`me`'s lines, read-only),
 * plugins' pages: "#/ext/<plugin>/<screen>", "#/plugin-page/<plugin>/<page>", "#/trip/<id>/ext/<plugin>/<tab>". An old address of a file that waited with Shiori names no screen: it goes home (redirectOf).
 * "#import=<url>" (spec §12.3) becomes the import screen with that URL; one cut inside a %-escape too, which that screen says. Any other mangled link
 * (a broken %-escape) opens Trips.
 * @param {string} hash
 * @returns {{ name: string, parts: string[], params: Record<string, string> }}
 */
export function parseHash(hash) {
  try {
    return parse(hash);
  } catch {
    return { name: 'trips', parts: ['trips'], params: {} };
  }
}

/** @param {string} hash */
function parse(hash) {
  const raw = hash.replace(/^#/, '');
  if (raw.startsWith('import=')) return { name: 'import', parts: ['import'], params: { url: decodeSafe(raw.slice('import='.length)) } };
  const h = raw.startsWith('/') ? raw : '/trips';
  const q = h.indexOf('?');
  const path = q < 0 ? h : h.slice(0, q);
  const query = q < 0 ? '' : h.slice(q + 1);
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  if (!parts.length) parts.push('trips');
  const SUB = { talk: 'talk', file: 'file', plan: 'plan', booking: 'booking', item: 'item', recap: 'recap', replay: 'replay', ext: 'trip-ext' };
  const name = parts[0] === 'trip' && Object.hasOwn(SUB, parts[2] ?? '') ? SUB[/** @type {keyof typeof SUB} */ (parts[2])] : parts[0];
  return { name, parts, params: Object.fromEntries(new URLSearchParams(query)) };
}

/**
 * Where an address that names no trip goes: "#/talk" and "#/plan" are the open conversation's, at its own address, so phone Back never shows
 * another conversation; with none open (no draft could be made), home. "#/now", the Now screen's address until timeline stage 8 (an old bookmark,
 * a history entry, a plugin's `ui.go`), is today's Itinerary of the trip in play, which opens that trip as its address does; with none in play, home.
 * An old "#/waiting/…" (a file that waited with Shiori, whose screen is gone) goes home too. Null for anything else: "#/talk/me", `me`'s
 * read-only lines, included.
 * @param {{ parts: string[] }} route @param {string | null} target the conversation being opened, or open
 * @param {{ play?: string | null }} [o] play: the trip in play (live mode's: the happening trip last talked in, else the open conversation)
 * @returns {string | null}
 */
export function redirectOf(route, target, { play = null } = {}) {
  if (route.parts[0] === 'waiting') return '#/trips';
  if (route.parts.length === 1 && route.parts[0] === 'now') return play ? `#/trip/${encodeURIComponent(play)}/plan` : '#/trips';
  if (route.parts.length !== 1 || !['talk', 'plan'].includes(route.parts[0])) return null;
  return target ? `#/trip/${encodeURIComponent(target)}/${route.parts[0]}` : '#/trips';
}

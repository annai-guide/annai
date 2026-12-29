import { h, whenGone, t, tc, plural, linkIn, messageOf } from '../dom.js';
import { readAppSettings } from '../../core/settings.js';
import { shownSettings } from '../../core/shown.js';
import { shownCard, cardWho, cardKind } from '../cards.js';
import { inlineMarkdown, linkedAddresses, webLink } from '../markdown.js';
import { safeHref } from '../../core/markdown.js';
import { costs, budgetWords } from '../../core/agent/budgets.js';
import { whyWords } from '../../core/llm/fallback.js';
import { modelNames } from '../../core/llm/config.js';
import { tidyFailed } from '../../core/agent/loop.js';
import { planWords, planned, plainReminder } from '../../core/live/plan-watches.js';
import { storedTexts } from '../../core/agent/log.js';
import { blobBytes } from '../../core/reach.js';
import { herDatings, undoDating } from '../../core/chats.js';
import { openPhotoViewer } from '../photo-viewer.js';
import { undoTuning } from '../../core/agent/personalities.js';
import { formatCost, brief, wording, replies, spokenSentences, mark, sentences, sentenceGap, asSentence, list as listed, recordHref, rowName, talkHref } from '../format.js';
import { day } from '../../core/intl.js';
import { upcoming } from '../../core/now.js';
import { nowOf, todayOf, followPlan } from '../today.js';
import { ask } from '../ask.js';
import { ME, scopeTitle, talks, tripMirror, kindOf, fileEnd } from '../../core/scopes.js';
import { readNames } from '../../core/names.js';
import { FILES_ONLY, PHOTO_ONLY, undoable, undoEverywhere } from '../../core/handover.js';
import { removeTripNow } from './trip.js';
import { onTap } from '../dock-hides.js';
import { MOVED_MS } from '../notices.js';
import { openOrTell, openTrip, toTalk, talkOf } from '../open-trip.js';
import { parseHash } from '../router.js';
import { lineKind, lineClass, lineLabel, modelWords, kokorosWords } from '../line-kind.js';
import { NOT_TRANSCRIBED } from '../../core/voice/resolve.js';

/** How long a heard line waits for more of its words before it is announced, once (Gemini revises them as it hears). */
const HEARD_MS = 600;
/** What always draws a line: the conversation opens with the newest PAGE of them, and each tap on Earlier lines brings the PAGE before. */
const LINES = ['msg.user', 'heard', 'out.speak', 'out.show', 'out.ask', 'grounded', 'compaction', 'reminder', 'handover.moved', 'trip.read', 'conversation.moved'];
/** What is read beside them, from the oldest of them on, and takes none of their places: it draws a line only at times, or changes one drawn (a heard line's words, a question's end, where the Undo line goes). */
const BESIDE = ['heard.text', 'tool.result', 'wake', 'error', 'paused', 'note', 'handover.undo', 'turn.end'];
const ENTRIES = [...LINES, ...BESIDE];
/**
 * 400 is what the conversation drew from its first build on (2026-10-16, no reason given then); measured 2026-12-26: 200 exchanges, whose draw takes 20 ms of script on the
 * tests' machine and grows evenly with the lines (2,000: 83 ms), so a draw again after several taps stays short. Measured on short records, in memory, with no layout;
 * it reads no look-up's result, which can be long.
 */
const PAGE = 400;
/** Wakes that are lines of their own: the user's, typed or heard, what the halves tell each other, and annai's own lines to her (a cue, a move's). */
const NOT_WOKE = ['user', 'heard', 'note', 'cue', 'halves', 'move'];
/** Where a message puts a line's words, a node of their own: its translation places them where its language does (around). */
const WORDS = '\uE000';
/** A message holding WORDS, as the words before them, the node, and the words after. @param {string} message @param {Node | string} node @returns {[string, Node | string, string]} */
const around = (message, node) => {
  const [before, after = ''] = message.split(WORDS);
  return [before, node, after];
};

/**
 * What the announcer says of a line, in three parts: annai's label, the words, and the choices that follow. Only the words can carry a language.
 * Her lines read "Shiori: …" (a plugin's kind of card, "Shiori (Trail): …"; a question, "Shiori asks: …"), with any choices after the words.
 * A card with nothing to read says what it is. Nothing for what you typed or the halves' notes; any other line as written.
 * @param {string} type the event's @param {string} kind a plugin's kind of card, by the name its plugin gave it, else ''
 * @param {string} words the line's words without its label @param {string[]} [choices] buttons that answer it
 * @param {{ image?: unknown, own?: boolean, from?: string, title?: string, text?: string }} [card] the card, for one with no words; own: a
 *   question that is annai's own (Agent.confirm); a grounded reply's: from (whose search), title and text (its words, then what follows them)
 */
export function announced(type, kind, words, choices = [], card = {}) {
  if (type === 'msg.user' || type === 'note' || type.startsWith('handover.')) return ['', '', ''];
  // The words are ended before what follows them, as outside words are before the next part (sentences()), so a screen reader
  // doesn't run them into it ("…eat Choices: Yes").
  if (type === 'grounded') {
    const text = card.text ?? '';
    const rest = words.replace(card.title ?? '', '').replace(text, '').trim();
    return [`${t`From ${card.from ?? ''}.`}${sentenceGap()}`, rest ? asSentence(text) : text, rest ? `${sentenceGap()}${rest}` : ''];
  }
  if (type !== 'out.speak' && type !== 'out.show' && type !== 'out.ask') return ['', words, ''];
  const said = words || (type === 'out.show' ? (card.image ? t`a photo` : t`a card`) : '');
  const pick = choices.length ? `${sentenceGap()}${t`Choices: ${listed(choices, 'plain')}.`}` : '';
  const [before, , after] = around(type === 'out.ask' ? (card.own ? t`annai asks: ${WORDS}` : t`Shiori asks: ${WORDS}`) : kind ? t`Shiori (${kind}): ${WORDS}` : t`Shiori: ${WORDS}`, '');
  return [before, pick ? asSentence(said) : said, `${after}${pick}`];
}

/**
 * Whether an event ends a question: one waited for, at its result; a live one (liveAt) or one annai passed on (no wake), at their next words (heard:
 * begun after it was put), a newer question or Start fresh. Put at liveAt; annai's passed-on one has none, and its entry's own time stands: it is stamped
 * as the entry is written, after the words that had annai show it began (halves.js #leftUnsaid).
 * @param {{ ts: number, data?: any }} ask the out.ask entry @param {{ type: string, data?: any }} e
 */
export function endsQuestion({ ts, data: q }, e) {
  const d = e.data ?? {};
  if (!q.liveAt && q.wake) return e.type === 'tool.result' && d.id === q.id;
  if (e.type === 'msg.user' || e.type === 'out.ask') return true;
  if (e.type === 'heard') return !d.dismissed && !(d.at <= (q.liveAt ?? ts));
  return e.type === 'compaction' && d.mode === 'fresh';
}

/** The words in a node, each piece of text apart, but those inside what a selector names. @param {HTMLElement} root @param {string} skip */
const textOf = (root, skip) => {
  /** @type {string[]} */
  const out = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const text = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text && !n.parentElement?.closest(skip)) out.push(text);
  }
  return out.join(' ');
};

/**
 * A node's words but where its links lead (webLink's `.leads`): each link says that in its own name, and read out in a sentence a host passes for English.
 * @param {any} node
 */
const unled = (node) => [...(node?.querySelectorAll('.leads') ?? [])].reduce((words, x) => words.replace(` ${x.textContent}`, ''), node?.textContent ?? '');

/** A line's words as plain text, its blocks apart. @param {HTMLElement} node */
const plain = (node) => (node.innerText ?? node.textContent ?? '').replace(/\s+/g, ' ').trim();

/**
 * The copy a photo ended up as, following its replacements (each refused copy names the next).
 * @param {string} hash @param {Map<string, { new: string }>} replaced
 */
export function latestCopy(hash, replaced) {
  let h = hash;
  for (let i = 0; i < 10 && replaced.has(h); i++) {
    const d = /** @type {any} */ (replaced.get(h));
    h = d.new ?? d.was?.new;
  }
  return h;
}

/** Each refused copy's replacement, by the refused copy's hash (one an import didn't carry is in data.was, spec §12.3). @param {any[]} events photo.replace entries */
export function replacements(events) {
  return new Map(events.map((e) => [e.data?.old ?? e.data?.was?.old, e.data]));
}

/**
 * Why Shiori woke, in the screens' words, from each reason's kind and data (files, what fired, a plugin), never the model's English
 * reason ("Store data, not words"). Each line once; an older wake, with no data, by its kind.
 * @param {{ kind: string, plugin?: string, text?: string, files?: string[], titles?: string[] }[]} reasons the wake's, but the lines of their own (NOT_WOKE); their text is the model's, unread here
 * @param {(id: string) => string} [nameOf] a plugin's name
 */
export function wokeText(reasons, nameOf = (id) => id) {
  /** @type {Record<string, string>} */
  const WHY = {
    file: t`Shiori woke to look at the files you added.`,
    restart: t`Shiori woke to pick up where she left off.`,
    personality: t`Shiori woke to merge a new version of her personality.`,
    trigger: t`Shiori woke for a reminder, or something she watches for.`,
    'catch-up': t`Shiori woke to catch up on what happened while annai was out of sight.`,
    live: t`Shiori woke because you turned GPS on.`,
    recap: t`Shiori woke to tell you the recap.`,
  };
  /** @param {(typeof reasons)[number]} r */
  const line = (r) => {
    const files = (r.kind === 'file' && r.files) || [];
    const titles = wokeTitles([r]);
    if (files.length > 3) return plural(files.length, 'Shiori woke to look at the file you added.', 'Shiori woke to look at the # files you added.');
    if (files.length) return plural(files.length, 'Shiori woke to look at the file you added: {0}.', 'Shiori woke to look at the # files you added: {0}.', listed(files.map((p) => p.split('/').pop() ?? p)));
    if (titles.length) return plural(titles.length, 'Shiori woke for a reminder, or something she watches for: {0}.', 'Shiori woke for # reminders, or things she watches for: {0}.', listed(titles));
    return r.kind === 'plugin' ? t`Shiori woke for the plugin ${nameOf(String(r.plugin ?? ''))}.` : WHY[r.kind] ?? t`Shiori woke.`;
  };
  return sentences(...new Set(reasons.map(line)));
}

/**
 * Where a hand-over's files went, from the entry's data (handover.moved): the trip she started or took them to, by its title, or one
 * since removed (title null). @param {{ to: string, started: boolean, count: number }} d @param {string | null} title
 */
export function movedWords(d, title) {
  if (title === null) return t`Shiori took these files to a conversation that has since been removed.`;
  if (d.started) return d.count ? t`Shiori started ${title} with these files.` : t`Shiori started ${title}.`;
  return plural(d.count, 'Shiori took # file to {0}.', 'Shiori took # files to {0}.', title);
}

/** Where Shiori took the user from this conversation (conversation.moved), by the trip's title now, or one since removed (null). @param {string | null} title */
export const wentWords = (title) => (title === null ? t`Shiori moved this to a conversation that has since been removed.` : t`Shiori moved this to ${title}.`);

/**
 * What Undo of a hand-over did (undoEverywhere's outcome): the trips it removed and where the files are, each other trip that stays that it
 * changed, and the files left as the user changed them.
 * @param {Awaited<ReturnType<typeof undoEverywhere>>} o
 */
export function undoneWords({ removed, kept, waiting, back, changed }) {
  const home = listed(back.map((b) => b.title));
  const gone = listed(removed);
  // Files with nowhere to go back to wait with Shiori, and those with a trip to go back to are in it: when both happened, both are said.
  /** @type {string} */
  let said;
  if (!removed.length) {
    said = waiting && back.length ? t`Undone. Some of your files are back in ${home}, and the rest are waiting with Shiori.`
      : waiting ? t`Undone. Your files are waiting with Shiori again.` : back.length ? t`Undone. Your files are back in ${home}.` : t`Undone.`;
  } else if (waiting && back.length) {
    said = plural(removed.length, 'Undone. {0} is removed. Some of your files are back in {1}, and the rest are waiting with Shiori.', 'Undone. {0} are removed. Some of your files are back in {1}, and the rest are waiting with Shiori.', gone, home);
  } else if (waiting) {
    said = plural(removed.length, 'Undone. {0} is removed, and your files are waiting with Shiori.', 'Undone. {0} are removed, and your files are waiting with Shiori.', gone);
  } else if (back.length) {
    said = plural(removed.length, 'Undone. {0} is removed, and your files are back in {1}.', 'Undone. {0} are removed, and your files are back in {1}.', gone, home);
  } else {
    said = plural(removed.length, 'Undone. {0} is removed.', 'Undone. {0} are removed.', gone);
  }
  return sentences(said, changed.length ? t`What Shiori did in ${listed(changed.map((c) => c.title))} is undone too.` : '',
    kept ? plural(kept, 'Left # file as you changed it.', 'Left # files as you changed them.') : '');
}

/**
 * Shiori's turn, settled: Undo tapped while she works stops her turn first and waits for it, so nothing she writes for the hand-over
 * lands after Undo has looked. @param {{ busy: boolean, stopKokoro?: () => void, idle: () => Promise<void> }} agent
 */
export async function settled(agent) {
  if (!agent.busy) return;
  agent.stopKokoro?.();
  await agent.idle();
}

/** What fired, each to be marked with its language; the line ends them. @param {{ kind: string, titles?: string[] }[]} reasons */
export const wokeTitles = (reasons) => reasons.flatMap((r) => (r.kind === 'trigger' && r.titles) || []).map((s) => s.replace(/[.!?。！？]+$/u, ''));

/**
 * Whose words a reminder's are, for the language mark they carry (the screen reader's voice and the font): Shiori's, by the language she is set to answer in, for a
 * piece she wrote ahead and for her note Kokoro showed; any other reminder's the user's, but a plan watch's, which reminderWords marks itself. Chosen inside
 * reminderParts and reminderWords from the two wordings they are given; each call site (drive.js, talk.js's two draws) passes them (mine, hers) by position,
 * which only reading it checks: a swapped pair would pass every test.
 * @param {any} d the event's data @param {(text: string) => Record<string, any>} mine @param {(text: string) => Record<string, any>} hers
 */
const wordsOf = (d, mine, hers) => (d.prepared || kokorosWords(d) ? hers : mine);

/**
 * A reminder annai showed by itself, for the Conversation and Driving's latest card, from its data. Her note shown for her (halves.js) is "Shiori's answer", a piece
 * she wrote ahead (plan ahead) "Prepared by Shiori for" its item, anything else a reminder. A plan watch's words are made from its data, in the screens' language (an older
 * one's are annai's English as stored, so marked). @param {any} d the event's data
 * @param {(text: string) => Record<string, any>} mine the user's words' marks @param {(text: string) => Record<string, any>} hers Shiori's
 * @param {(tag: string, attrs: Record<string, any>) => Node | string} [make] a test's own; else drawn
 */
export function reminderParts(d, mine, hers, make) {
  const title = String(d.prepared?.title ?? '');
  const message = d.prepared ? (d.aloud ? t`Prepared by Shiori for ${title}, said aloud: ${WORDS}` : t`Prepared by Shiori for ${title}: ${WORDS}`)
    : kokorosWords(d) ? (d.aloud ? t`Shiori's answer, said aloud: ${WORDS}` : t`Shiori's answer: ${WORDS}`) : d.aloud ? t`Reminder, said aloud: ${WORDS}` : t`Reminder: ${WORDS}`;
  return around(message, reminderWords(d, mine, hers, make));
}

/** A model's words in a reminder, their links and emphasis drawn as her cards' are (markdown.js); Kokoro's showed them as written (the user, 2026-11-23). @param {string} tag @param {Record<string, any>} attrs */
const drawn = (tag, { text, ...attrs }) => h(tag, attrs, ...inlineMarkdown(String(text)));

/**
 * A reminder's words alone, marked with their language. A plan watch's are annai's own, made from the plan's data, not a model's: they stay plain, so a
 * gate's `*1234*` keeps its stars. @param {any} d the event's data @param {(text: string) => Record<string, any>} mine @param {(text: string) => Record<string, any>} hers
 * @param {(tag: string, attrs: Record<string, any>) => Node | string} [make]
 */
function reminderWords(d, mine, hers, make) {
  const words = d.plan ? planWords(d.plan) : String(d.text ?? '');
  const plans = planned(d);
  const marked = d.plan ? {} : plans ? { lang: 'en' } : wordsOf(d, mine, hers)(words);
  return (make ?? (plans ? h : drawn))('span', { ...marked, text: words });
}

/**
 * An error's line in the Conversation, made from its data in the screens' language; null for one stored before it had any, which
 * is shown as stored, in annai's English. @param {any} d the event's data
 * @param {{ names?: (name: string) => string }} [o] names: as whyWords'
 */
export function errorWords(d, { names } = {}) {
  if (d.kind === 'model' && d.why) return whyWords(d.why, false, { names });
  if (d.kind === 'compaction' && d.why) return tidyFailed(d.why, false, { names });
  // own: a stop by annai's own 50-call limit on a turn nobody watched, taken out by the user's U282 (2026-12-06): shown as stored.
  if (d.kind === 'budget' && !d.own && (d.which === 'steps' ? typeof d.steps === 'number' : typeof d.perDay === 'number')) return budgetWords(d).body;
  if (d.kind === 'silent') return t`Her model finished without saying anything to you.`;
  if (d.kind === 'stuck') return asSentence(t`Shiori stopped: she got stuck`);
  // A reminder of a kind annai no longer has (live.js #retire), named briefly by its first words, as plain words (the line draws no link). A trigger's own
  // error, which plugins' trigger types could give (gone 2026-12-24), is shown as stored.
  if (d.kind === 'trigger' && d.gone) return t`The reminder "${brief(plainReminder({ text: String(d.reminder) }))}" was removed: annai doesn't have this kind of reminder.`;
  return null;
}

/**
 * Whose search grounded a reply, as its card and the line read aloud name it: Google Search, which Gemini's plugin writes and an entry with
 * no source is given, in the screens' words, as Google writes it; any other source as it gave it. @param {any} d a grounded entry's data
 */
export const sourceOf = (d) => (!d?.source || d.source === /* en */ 'Google Search' ? t`Google Search` : String(d.source));

/**
 * A reply grounded in Google Search, as Google gave it (G4; Google's terms): its words untouched, its links (web addresses
 * only, safeHref), and Google's suggestions in a frame sandboxed without allow-same-origin, which gets them by message.
 * Shown whatever the halves' toggle says. One that came in someone else's file (theirs) is the file's words, not Google's to this phone: each source says
 * where it leads, as every link annai didn't write does, and no suggestions are drawn.
 * @param {any} d @param {Record<string, any>} texts @param {ReturnType<typeof wording>} say @param {boolean} theirs
 */
function groundedCard(d, texts, say, theirs) {
  const links = /** @type {{ url: string, title?: string }[]} */ (Array.isArray(d.links) ? d.links : []).filter((l) => safeHref(String(l?.url ?? '')));
  const html = theirs ? '' : String(texts.html ?? '');
  const frame = html ? h('iframe', { class: 'suggestions', src: '/src/ui/grounding.html', title: t`Search suggestions from Google`, sandbox: /* en */ 'allow-scripts allow-popups allow-popups-to-escape-sandbox', referrerpolicy: 'no-referrer' }) : null;
  // Its one page, once: a frame that loads again (Google's HTML refreshing it, say) goes.
  let loads = 0;
  frame?.addEventListener('load', () => (loads++ ? frame.remove() : frame.contentWindow?.postMessage({ html }, '*')));
  return h('li', { class: 'shiori grounded' },
    h('strong', { class: 'card-title', text: t`From ${sourceOf(d)}` }),
    texts.text ? h('p', { ...say(String(texts.text)), text: String(texts.text) }) : null,
    links.length ? h('ul', { class: 'sources' }, ...links.map((l) => h('li', {}, theirs
      ? webLink(String(l.url), [String(l.title || l.url)], say(l.title ?? ''))
      : h('a', { ...say(l.title ?? ''), href: l.url, target: '_blank', rel: 'noopener noreferrer', text: l.title || l.url })))) : null,
    frame);
}

/**
 * Shows a conversation's events in order, missing none (one that fails to draw is reported): it listens before it reads, so an event that comes
 * while the log is read is shown once, after them, each when the one before it is. With a log it can't read, it stops listening and rejects.
 * @param {{ on: (kind: 'event', fn: (e: any) => void) => () => void }} agent @param {string} scope
 * @param {{ read: () => Promise<any[]>, show: (e: any) => Promise<void> }} o
 * @returns {Promise<() => void>} stops listening
 */
export async function follow(agent, scope, { read, show }) {
  let last = 0;
  /** @type {any[] | null} what came while the log was read */
  let early = [];
  /** Each line is shown after the one before it; one that fails is reported, as any error is, and left out. */
  let shown = Promise.resolve();
  const one = (/** @type {any} */ e) => {
    if (e.scope !== scope || !(e.seq > last)) return null;
    last = e.seq;
    return (shown = shown.then(() => show(e)).catch((x) => reportError(x)));
  };
  const off = agent.on('event', (e) => {
    if (early) early.push(e);
    else one(e);
  });
  const log = await read().catch((x) => {
    off();
    throw x;
  });
  for (const e of log) await one(e);
  for (const e of early) await one(e); // more may come meanwhile: they are shown here too
  early = null;
  return off;
}

/**
 * The conversation (spec §16.2): what the user wrote, what Shiori said and showed, her questions,
 * and system cards. Her private text and reasoning stay in the trace (§7.1).
 * "#/talk/me" is `me`'s, the conversation outside any trip, read-only (the user, 2026-11-05, "Read-only row": "You can read it; talking starts a new
 * chat."): it is never opened and takes no more turns, and no button on an old line talks or changes anything (its photos, "Show what she said" and
 * links still open); the dock rests as on home, so talking is the +. Whatever the scope drawn is `me`'s is read-only, a trip's address whose open
 * failed with nothing open included.
 * @param {any} ctx @param {{ parts: string[] }} [route] "#/trip/<id>/talk", or "#/talk/me"
 */
export async function renderTalk(ctx, route) {
  /** @type {(() => void)[]} what ends as the screen goes, or where it can't be built: what it listens to, its photos' memory */
  const offs = [];
  const gone = () => { for (const off of offs.splice(0)) off(); };
  try {
    const screen = await drawTalk(ctx, offs, route);
    whenGone(screen, gone);
    return screen;
  } catch (e) {
    gone();
    throw e;
  }
}

/** The seq a conversation is drawn from to show PAGE lines before `before` (its newest PAGE, without one); 0 where no line is older. @param {any} store @param {string} scope @param {number} [before] */
const pageFrom = async (store, scope, before) => {
  const lines = await store.tx(['events'], 'readonly', (/** @type {any} */ tx) => tx.listEvents(scope, { types: LINES, before, reverse: true, limit: PAGE + 1 }));
  return lines.length > PAGE ? lines[PAGE - 1].seq : 0;
};

/** renderTalk's screen. @param {any} ctx @param {(() => void)[]} offs @param {{ parts: string[] }} [route] */
async function drawTalk(ctx, offs, route) {
  const agent = ctx.agent;
  // At a trip's own address (#/trip/<id>/talk), moving there opens that trip.
  if (route?.parts[0] === 'trip') openTrip(ctx);
  await agent.opening.catch(() => {}); // after a start or a trip change, the conversation is still being read
  // What Shiori's halves tell each other shows, and her spoken lines show their words, unless Settings say not (spec §16.1).
  const app = await readAppSettings(ctx.ws);
  const { showWords, showHalves: halves } = shownSettings(app);
  // The lines' languages (`lang`): the font and the screen reader's voice follow them. The user's by their text; Shiori's by the language she is set to answer in, else by her text.
  const mine = wording(app);
  const hers = wording(app, true);
  // Her reply so far, by her lines in the log's order (replies).
  const reply = replies(ctx.store);
  // Her lines' models, by their provider's name too.
  const names = modelNames(await ctx.llm?.config().catch(() => null));
  const scope = route?.parts[0] === 'talk' && route.parts[1] === ME ? ME : agent.scope;
  const readOnly = scope === ME;
  // What came in someone else's file is read as `me`'s old lines are: nothing on it talks or changes anything.
  const fileUpTo = readOnly ? 0 : await ctx.store.tx(['events'], 'readonly', (/** @type {any} */ tx) => fileEnd(tx, scope));
  const readIt = (/** @type {{ seq: number }} */ e) => readOnly || e.seq <= fileUpTo;
  const rec = readOnly ? null : await ctx.store.tx(['scopes'], 'readonly', (/** @type {any} */ tx) => tx.getScope(agent.trip));
  const title = readOnly ? t`Shiori, no trip` : rec ? scopeTitle(rec) : t`Conversation`;
  // Drawn again, it begins at the line the list on show began at, so what Earlier lines opened stays open; come to, with its newest lines.
  const onShow = () => {
    const was = /** @type {HTMLElement | null} */ (ctx.moved ? null : document.querySelector('.convo'));
    return was?.dataset.scope === scope ? was : null;
  };
  const from = Number(onShow()?.dataset.from ?? await pageFrom(ctx.store, scope));
  // Not a live region: `announce` says each line of hers once, spoken or not, whatever "Show what she says" is, and words heard once
  // they are in; never what you typed, nor the halves' notes.
  const list = h('ol', { class: 'convo', dataset: { scope, from } });
  const announce = h('div', { class: 'visually-hidden', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const tell = (/** @type {string[]} */ [before, said, after], /** @type {string | undefined} */ lang) => { if (built && (before || said)) announce.replaceChildren(h('span', {}, before, h('span', { lang }, said), after)); };
  /** Heard lines announced, and those waiting HEARD_MS for more words: each is announced once, as its last revision. @type {Map<string, any>} */
  const hearing = new Map();
  offs.push(() => { for (const timer of hearing.values()) clearTimeout(timer); });
  /** @param {string} id @param {HeardLine} line */
  const hearSoon = (id, line) => {
    if (!built || hearing.get(id) === true) return;
    clearTimeout(hearing.get(id));
    hearing.set(id, setTimeout(() => {
      hearing.set(id, true);
      const kind = lineKind({ type: 'heard', data: line.data })?.kind;
      const words = line.words.textContent ?? '';
      tell(/** @type {string[]} */ (around(kind === 'unanswered' ? t`Heard, she didn't answer: ${WORDS}` : kind === 'judged' ? t`Heard, not for Shiori: ${WORDS}` : t`Heard: ${WORDS}`, words)), mine(words).lang);
    }, HEARD_MS));
  };
  const cost = h('p', { class: 'sub' });
  // As Details says it: a trip (it has dates) or a conversation, which a chat and the screen with no trip open are.
  let dated = Boolean(rec?.start);
  const showCost = async () => {
    const c = await costs(ctx.store, scope);
    cost.textContent = dated ? t`This trip so far: ${formatCost(c.total)}` : t`This conversation so far: ${formatCost(c.total)}`;
  };
  /** Questions still open. @type {Set<{ ask: any, node: HTMLElement }>} */
  const asks = new Set();
  /** The newest error note with a Try again: it goes when anything newer joins the conversation. @type {{ li: HTMLElement, again: HTMLElement } | null} */
  let retry = null;
  /** Words heard, with the language they are in. @param {HTMLElement} span @param {string} text */
  const heardAs = (span, text) => {
    span.textContent = text;
    mark(span, mine(text));
  };
  /** @typedef {{ data: any, seq: number, words: HTMLElement, li: HTMLElement }} HeardLine */
  /** @type {Map<string, HeardLine>} heard lines, by id: their words are written down, or end, later (heard.text) */
  const unheard = new Map();
  /** Heard lines the user said were for her ("This was for Shiori"): the quiet line has no button any more. @type {Set<string>} */
  const claimed = new Set();
  /** What each ask offered, by call id: a one-half answer doesn't say it was tapped. @type {Map<string, string[]>} */
  const offered = new Map();
  /** A heard line, as it stands now: what it is follows its words, and a quiet line offers "This was for Shiori" until it is used. @param {HeardLine} l */
  const drawHeard = (l) => {
    const line = /** @type {import('../line-kind.js').Line} */ (lineKind({ type: 'heard', data: l.data }));
    const quiet = line.kind === 'unanswered' || line.kind === 'judged';
    l.li.className = lineClass(line, quiet ? 'you quiet' : 'you heard');
    // Only real words can be claimed: not before they come, and not the placeholder a sound that was never written down leaves.
    const words = typeof l.data.text === 'string' && l.data.text !== NOT_TRANSCRIBED;
    const claim = quiet && words && !readIt(l) && !claimed.has(l.data.id) ? h('button', {
      class: 'claim', type: 'button',
      onclick: () => {
        claimed.add(l.data.id);
        drawHeard(l);
        agent.send(l.words.textContent ?? '', { claim: l.data.id });
      },
    }, t`This was for Shiori`) : null;
    l.li.replaceChildren(h('p', {}, l.words), ...[lineLabel(line), claim].filter((x) => x !== null));
  };
  // A refused photo's copy is replaced (spec §4.8): your bubble shows the copy Shiori was sent in the end.
  const replaced = replacements(await ctx.store.tx(['events'], 'readonly', (/** @type {any} */ tx) => tx.listEvents(scope, { types: ['photo.replace'] })));
  /** The photos the user sent, as Shiori was sent them, read for this conversation (reach.js); a tap opens one full size. @param {any} e their message */
  const sentPhotos = async (e) => {
    const out = [];
    for (const im of Array.isArray(e.data?.images) ? e.data.images : []) {
      const copy = latestCopy(String(im?.hash ?? ''), replaced);
      // As sent: read through the message that names it; a later copy, through the conversation.
      const bytes = await blobBytes(ctx.store, scope, copy, copy === im?.hash ? { named: e } : { quiet: true });
      if (!bytes) continue;
      const url = URL.createObjectURL(new Blob([/** @type {BlobPart} */ (bytes)], { type: String(im.mediaType ?? 'image/webp') }));
      offs.push(() => URL.revokeObjectURL(url)); // with the screen: the viewer opens it
      const label = String(im.path ?? t`A photo you sent`);
      out.push(h('button', { class: 'photo', type: 'button', 'aria-label': t`Open the photo full size`, onclick: () => openPhotoViewer(url, label) },
        h('img', { src: url, alt: t`A photo you sent`, title: label })));
    }
    return out;
  };
  /** A note of the halves', quietly naming the model that wrote it (her own lines say it in their label). @param {any} d @param {HTMLElement} li */
  const by = (d, li) => {
    const who = modelWords(d.by, { names });
    if (who) li.append(h('span', { class: 'sub by', text: who }));
    return li;
  };
  /** The files a message handed over, as chips under its words: each a link to where it is now, plain once it has moved on. @param {any} d */
  const handedChips = async (d) => {
    if (!Array.isArray(d.handed) || !d.handed.length) return null;
    const chips = [];
    // Shiori's short names where each file is now, read once a draw (goal 10); a file moved on keeps its own name.
    /** @type {Map<string, Record<string, string>>} */
    const names = new Map();
    for (const f of d.handed) {
      const m = /^\/trip(\/.+)$/.exec(String(f?.path ?? ''));
      const where = !m || readOnly ? null : agent.trip; // `me`'s, and an older annai's waiting ones: as words
      const there = where ? await ctx.store.tx(['files'], 'readonly', (/** @type {any} */ tx) => tx.getFile(where, m?.[1])) : null;
      const own = String(f?.name || f?.path || '');
      if (there && where && !names.has(where)) names.set(where, await readNames(ctx.ws, where));
      // Hers, else the name it was handed under (a photo kept as .webp still says .png).
      const theirs = there && where && m ? names.get(where) ?? {} : {};
      const shown = m && Object.hasOwn(theirs, m[1]) ? theirs[m[1]] : own;
      const name = h('span', { class: 'attach-name', dir: 'auto', text: shown });
      const title = shown !== own ? own : undefined;
      chips.push(there && m ? h('a', { class: 'attach-chip', title, href: recordHref(/** @type {string} */ (where), m[1], talkOf(ctx)) }, name) : h('span', { class: 'attach-chip gone' }, name));
    }
    return h('div', { class: 'chips handed' }, ...chips);
  };
  const undo = readOnly ? null : undoLine(ctx, scope, list);
  const dates = readOnly ? null : datesLine(ctx, agent.trip, list, { fileUpTo, from });
  if (dates) offs.push(dates.off);
  /** Where each turn of hers began (its wake's seq), and where the last Stop is drawn: one Stop writes a record for each half whose turn it ended. @type {Map<string, number>} */
  const began = new Map();
  let stoppedAt = 0;
  /** @param {any} e @param {Promise<string[]>} before her reply so far */
  const item = async (e, before) => {
    const d = e.data ?? {};
    const line = await itemOf(e, d, await before);
    return line && e.type === 'note' ? by(d, line) : line;
  };
  /** @param {any} e @param {any} d @param {string[]} before */
  const itemOf = async (e, d, before) => {
    for (const q of asks) {
      if (!endsQuestion(q.ask, e)) continue;
      for (const b of q.node.querySelectorAll('button')) b.disabled = true;
      asks.delete(q);
    }
    // A look-up's result only ends a question (above), and a note that isn't shown draws nothing: their stored words, which can be long, are not read.
    // "Kokoro was stopped." is Koe's to read: the Stop's own line says it here (below).
    if (e.type === 'tool.result' || (e.type === 'note' && !(halves && d.why !== 'card' && d.why !== 'stopped'))) return null;
    if (e.type === 'wake') began.set(d.id, e.seq);
    const texts = { ...d, ...(await storedTexts(ctx.store, e)) };
    if (e.type === 'msg.user') {
      // Photos sent alone, and a recording no one wrote down: the log's placeholder is the model's, the bubble's in the screens' words. Files handed over alone: no words.
      const said = (d.images?.length || d.coming) && texts.text === PHOTO_ONLY ? t`(a photo)` : texts.text === NOT_TRANSCRIBED ? '…' : String(texts.text ?? '');
      const words = (Array.isArray(d.handed) || typeof d.handover === 'string' || d.coming) && said === FILES_ONLY ? null : h('p', { ...(said === texts.text ? mine(said) : {}), text: said });
      if (typeof d.claim === 'string') {
        claimed.add(d.claim);
        const was = unheard.get(d.claim);
        if (was) drawHeard(was);
      }
      const tapped = d.chose || offered.get(d.answer)?.includes(said); // one half's tapped answer stores no chose
      const line = /** @type {import('../line-kind.js').Line} */ (lineKind({ type: e.type, data: { ...texts, chose: tapped } }));
      // A copy of a line said in another conversation (a move, a hand-over): where it came from, with a way there, in place of how it was said.
      const src = typeof d.from === 'string' && d.from !== scope && kindOf(d.from) === 'trip' ? await ctx.store.tx(['scopes'], 'readonly', (/** @type {any} */ tx) => tx.getScope(d.from)) : null;
      const from = src?.kind === 'trip' ? h('a', { class: 'line-label', href: talkHref(src.id) }, h('span', { text: tc('a conversation')`From ${scopeTitle(src)}` })) : null;
      return h('li', { class: lineClass(line, 'you') }, words, ...(await sentPhotos(e)), await handedChips(d), from ?? lineLabel(line));
    }
    if (e.type === 'out.speak') {
      const said = String(texts.text ?? '');
      const line = /** @type {import('../line-kind.js').Line} */ (lineKind({ type: e.type, data: d }, { names }));
      if (!d.voice) return h('li', { class: lineClass(line, 'shiori') }, h('span', { class: 'who', text: t`Shiori` }), h('p', { ...hers(said, { before }) }, ...inlineMarkdown(said)), lineLabel(line));
      // Said aloud: its words show like any of hers, marked by the label; with "Show what she says" off, they fold away until asked (spec §2 principle 4, §16.1).
      if (showWords) return h('li', { class: lineClass(line, 'shiori said') }, h('span', { class: 'who', text: t`Shiori` }), h('p', { ...hers(said, { before }) }, ...linkedAddresses(said)), lineLabel(line));
      const words = h('p', { ...hers(said, { before }), hidden: true }, ...linkedAddresses(said));
      const show = h('button', {
        class: 'btn ghost', type: 'button', 'aria-expanded': 'false',
        onclick: () => {
          words.hidden = !words.hidden;
          show.setAttribute('aria-expanded', String(!words.hidden));
          show.textContent = words.hidden ? t`Show what she said` : t`Hide`;
        },
      }, t`Show what she said`);
      return h('li', { class: lineClass(line, 'shiori said') }, h('span', { class: 'who', text: t`Shiori` }), show, words, lineLabel(line));
    }
    if (e.type === 'heard') {
      // What annai heard you say, so you can see what it understood (spec §10.3).
      const l = { data: d, seq: e.seq, words: h('span', {}), li: h('li', {}) };
      heardAs(l.words, typeof d.text === 'string' ? d.text : '…');
      unheard.set(d.id, l); // its words may come later, or end later (Gemini's input transcript): heard.text
      drawHeard(l);
      return l.li;
    }
    if (e.type === 'heard.text') {
      const l = unheard.get(d.of);
      if (l) {
        l.data = { ...l.data, text: String(d.text ?? '') };
        heardAs(l.words, l.data.text === NOT_TRANSCRIBED ? '…' : l.data.text);
        drawHeard(l);
        hearSoon(d.of, l);
      }
      return null;
    }
    if (e.type === 'out.show') {
      // `me`'s: as annai draws a card, its choices left out, and a plugin's kind of card without its plugin (whose buttons could send into the open conversation).
      // One with neither title nor text would be an empty box: its kind is its title.
      const { type: kind, data: _data, choice: _choice, ...plain } = d.card ?? {};
      if (typeof kind === 'string' && !plain.title && !plain.text) plain.title = cardKind(ctx, d.card) || kind;
      const say = (/** @type {string} */ x) => hers(x, { before });
      const card = readIt(e) ? shownCard({ ...d, card: plain }, { ctx, say }) : shownCard(d, { ctx, onChoice: (o) => agent.send(o, { chose: true }), say });
      const undo = d.tune && !readIt(e) ? tuneUndo(ctx, d.tune) : null;
      const line = /** @type {import('../line-kind.js').Line} */ (lineKind({ type: e.type, data: d }, { names }));
      return h('li', { class: lineClass(line, 'shiori') }, h('span', { class: 'who', text: cardWho(ctx, d.card ?? {}) }), card, undo, lineLabel(line));
    }
    if (e.type === 'grounded') return groundedCard(d, texts, mine, e.seq <= fileUpTo); // Google's words: by their script alone, not the language she answers in
    if (e.type === 'out.ask') {
      // Her options follow her question.
      const asked = d.own ? [] : [...before, ...spokenSentences(String(d.question ?? ''))];
      const buttons = (Array.isArray(d.options) && !readIt(e) ? d.options : []).slice(0, 6).map((/** @type {string} */ o) => h('button', { ...hers(String(o), { before: asked }), class: 'btn', type: 'button', onclick: () => {
        // A second tap would be another line.
        for (const b of buttons) b.disabled = true;
        agent.answer(d.tap ?? d.id, o);
      } }, String(o)));
      const acts = h('div', { class: ['acts', d.own ? 'over' : ''] }, ...buttons);
      // annai's own question gives leave, so its buttons ignore taps a moment, as its cards at the top do (.over, notices.js): a tap meant for what stood there is no answer.
      if (d.own) setTimeout(() => acts.classList.remove('over'), MOVED_MS);
      const line = /** @type {import('../line-kind.js').Line} */ (lineKind({ type: e.type, data: d }, { names }));
      // annai's own (Agent.confirm): the label says who asks; under its buttons, while they wait, that a tap answers it (the user's pick, 2026-11-13).
      // Her question draws its marks as her typed lines do; annai's own carries names, and stays as written.
      const question = String(d.question ?? '');
      const node = h('li', { class: lineClass(line, 'shiori') }, h('span', { class: 'who', text: d.own ? /* en */ 'annai' : t`Shiori` }), h('p', hers(question, { before }), ...(d.own ? [question] : inlineMarkdown(question))), acts, d.own && !readIt(e) ? h('span', { class: 'sub tap-hint', text: t`Tap to answer` }) : null, lineLabel(line));
      asks.add({ ask: e, node });
      offered.set(d.id, (Array.isArray(d.options) ? d.options : []).map(String));
      return node;
    }
    if (e.type === 'reminder') {
      const line = /** @type {import('../line-kind.js').Line} */ (lineKind({ type: e.type, data: d }, { names }));
      return h('li', { class: lineClass(line, 'note') }, h('p', {}, reminderWords(d, mine, hers)), lineLabel(line));
    }
    // What the halves tell each other, set apart from her reminders; annai's own blocks to them, and its ask for a word about a card (no words of Kokoro's),
    // stay in the Trace.
    if (e.type === 'note') return h('li', { class: 'halves-note' }, h('strong', { text: d.from === 'koe' ? t`Koe to Kokoro:` : t`Kokoro to Koe:` }), sentenceGap(), h('span', { ...hers(String(texts.text ?? '')), text: String(texts.text ?? '') }));
    if (e.type === 'wake') {
      // What Shiori said of a trip before, written into the trip she started or opened for a hand-over: her line, in her words.
      const recap = (d.reasons ?? []).find((/** @type {any} */ r) => typeof r?.recap === 'string' && r.recap);
      if (recap) return h('li', { class: 'shiori' }, h('span', { class: 'who', text: t`Shiori` }), h('p', { ...hers(recap.recap) }, ...inlineMarkdown(recap.recap)));
      // Kokoro's wakes are its own: the conversation is Koe's. A watch's wake says a lot, for Shiori: the line is cut.
      if (d.half === 'kokoro') return null;
      const others = (d.reasons ?? []).filter((/** @type {any} */ r) => !NOT_WOKE.includes(r.kind));
      if (!others.length) return null;
      const said = wokeText(others, (id) => String(ctx.plugins?.active?.get(id)?.manifest?.name ?? id));
      return h('li', { class: 'system-line' }, ...linkIn(said, ...wokeTitles(others).map((w) => h('span', { ...hers(w), text: w }))));
    }
    // Where a hand-over's files went, from its data, linked to the trip while it is there.
    if (e.type === 'handover.moved') {
      const rec = await ctx.store.tx(['scopes'], 'readonly', (/** @type {any} */ tx) => tx.getScope(String(d.to)));
      const said = movedWords(d, rec?.kind === 'trip' ? rec.title : null);
      return h('li', { class: 'system-line' }, rec?.kind === 'trip' ? h('a', { href: `#/trip/${encodeURIComponent(rec.id)}`, text: said }) : said);
    }
    // Where Shiori took the user from here (open_trip), with a way to that trip's conversation while it is there.
    if (e.type === 'conversation.moved') {
      const rec = await ctx.store.tx(['scopes'], 'readonly', (/** @type {any} */ tx) => tx.getScope(String(d.to)));
      const said = wentWords(rec?.kind === 'trip' ? scopeTitle(rec) : null);
      return h('li', { class: 'system-line' }, rec?.kind === 'trip' ? h('a', { href: talkHref(rec.id), text: said }) : said);
    }
    if (e.type === 'handover.undo') {
      if (undo && d.handover === undo.handover) undo.done();
      return null;
    }
    // Shiori read another trip (read_trip): a quiet line, by the name it had then.
    if (e.type === 'trip.read') return h('li', { class: 'system-line', text: t`Shiori read ${scopeTitle({ id: String(d.trip), title: String(d.title ?? '') })}` });
    // Made from its type: the words stored with it are the card's English. Not in `me`, which takes no more turns: nothing picks it up.
    if (e.type === 'paused') return readIt(e) ? null : h('li', { class: 'system-line', text: t`Shiori was in the middle of something. She picks it up when you come back.` });
    // "Start fresh" leaves a divider: everything above stays to read, and she can still look it up; she no longer carries it in mind.
    if (e.type === 'compaction' && d.mode === 'fresh') return h('li', { class: 'fresh-divider', text: d.file ? t`This came in a file. Shiori starts fresh here.` : t`Started fresh` }); // a list item with its words: a separator has no name
    // Not in `me`, whose lines she no longer reads: it takes no more turns, and she looks up only the open conversation.
    if (e.type === 'compaction') return readOnly ? null : h('li', { class: 'system-line', text: t`Earlier conversation summed up. Every line stays here, and she can still look them up.` });
    // The user stopped her: once, so not for a turn that had begun before the last such line (the other half's, of the same Stop), nor right under one (Start fresh ends what waited too). Not in `me` or what came in a file, as above.
    if (e.type === 'error' && d.kind === 'stopped') {
      if (readIt(e) || (began.get(d.wake) ?? 0) < stoppedAt || list.children[list.children.length - 1]?.dataset.seq === String(stoppedAt)) return null;
      stoppedAt = e.seq;
      return h('li', { class: 'system-line', text: t`Stopped here. If something gets no answer, ask again.` });
    }
    // The other half told the user, in its own words, or Kokoro's while Koe talks (a card still says it). A turn or a tidy-up every
    // model failed shows all the same, Kokoro's too; not Koe's, which Kokoro took over.
    const failed = (d.kind === 'model' || d.kind === 'compaction') && !(d.quiet && d.half === 'koe');
    if (e.type === 'error' && (d.quiet || d.aside) && !failed) return null;
    if (e.type === 'error') {
      // Out of sight of the card at the page's top: the note itself offers Try again, until something newer is in the conversation.
      const again = (d.kind === 'model' || d.kind === 'silent') && !d.quiet && !d.aside && !readOnly ? h('button', { class: 'btn', type: 'button', onclick: (/** @type {Event} */ ev) => { /** @type {HTMLButtonElement} */ (ev.currentTarget).remove(); agent.tryAgain(); } }, t`Try again`) : null;
      // Made from its data; an older entry's message is as stored, in annai's English. A watch's note has no heading: it names no turn of hers.
      const words = errorWords(d, { names });
      const li = h('li', { class: 'system' }, d.kind === 'trigger' ? null : h('strong', { text: d.kind === 'model' ? t`Shiori can't reach her model` : d.kind === 'compaction' ? t`Shiori couldn't tidy up the conversation` : d.kind === 'budget' ? t`A budget ended her turn` : t`Her turn ended` }),
        h('p', words === null ? { lang: 'en', text: String(d.message ?? '') } : { text: words }), again);
      retry?.again.remove();
      retry = again ? { li, again } : null;
      return li;
    }
    return null;
  };
  // A suggestions frame says how tall it is (G4): only a number, only from one of this screen's frames.
  const fit = (/** @type {MessageEvent} */ e) => {
    const frame = /** @type {HTMLIFrameElement[]} */ ([...list.querySelectorAll('iframe.suggestions')]).find((f) => f.contentWindow === e.source);
    const px = Number(e.data?.height);
    if (frame && Number.isFinite(px)) frame.style.setProperty('height', `${Math.min(Math.max(Math.ceil(px), 0), 320)}px`);
  };
  addEventListener('message', fit);
  offs.push(() => removeEventListener('message', fit));
  const empty = h('p', { class: 'empty', text: t`Nothing yet. Tap Shiori or Type below to talk.` });
  /**
   * As the list grows (a photo loads, a frame takes its height) the page stays at its end (at-end.js), or the line they read stays where it stands (keep,
   * below), until they scroll: the page is then not where it was put. @type {(() => void) | null}
   */
  let keep = null;
  // Near the end: the last line is still whole above the dock, over the foot (16 + 52 px, shiori.css).
  const atEnd = () => innerHeight + scrollY >= document.documentElement.scrollHeight - 68;
  const toEnd = () => { if (list.isConnected) ctx.pageEnd.toEnd(); }; // else still being built: the page shows another screen
  const grows = new ResizeObserver(() => {
    keep?.();
    if (!keep && list.childElementCount && ctx.pageEnd.held()) toEnd();
  });
  grows.observe(list);
  grows.observe(cost); // above the list: it takes its height only when the spend is read, after the screen is drawn
  offs.push(() => grows.disconnect());
  let built = false;
  offs.push(await follow(agent, scope, {
    read: () => ctx.store.tx(['events'], 'readonly', (/** @type {any} */ tx) => tx.listEvents(scope, { types: ENTRIES, after: from - 1 })),
    show: async (e) => {
      if (!ENTRIES.includes(e.type)) return;
      // What the user just said is always followed; what comes after, while the user is at the end.
      const follow = built && (ctx.pageEnd.held() || atEnd() || e.type === 'msg.user' || e.type === 'heard');
      const before = reply(e); // in the log's order: follow shows one line after another
      const node = await item(e, before);
      if (node) {
        if (retry && node !== retry.li) {
          retry.again.remove();
          retry = null;
        }
        empty.remove();
        node.dataset.seq = String(e.seq);
        list.append(node);
        undo?.saw(e, e.data?.kind === 'stopped' ? null : node); // a Stop ends her turn with the Undo line where it is: right under "Stopped here" it would read as undoing the Stop
        dates?.saw(e, node);
        if (e.type === 'heard') {
          const l = unheard.get(e.data?.id);
          if (l && typeof e.data?.text === 'string') hearSoon(e.data.id, l);
        } else {
          // A plugin's kind of card is drawn by its plugin: the choices and the photo annai draws on its own cards are not on it.
          const kind = e.type === 'out.show' ? cardKind(ctx, e.data?.card) : '';
          const choices = (e.type === 'out.ask' ? e.data?.options : kind ? [] : e.data?.card?.choice);
          const pick = Array.isArray(choices) ? choices.slice(0, 6).map(String) : [];
          let words = plain(node);
          // A reminder reads as it says itself, not its words run into its label: its links by their names, as they are drawn.
          if (e.type === 'reminder') words = reminderParts(e.data ?? {}, mine, hers).map((p) => (typeof p === 'string' ? p : unled(p))).join('');
          else if (e.type === 'out.speak' || e.type === 'out.ask') words = unled(node.querySelector('p'));
          else if (e.type === 'out.show') {
            // The card's own words, its blocks apart, without the label and the buttons that answer it (they are read as its choices).
            words = textOf(node, pick.length ? /* en */ '.who, .line-label, .leads, .card .acts button' : '.who, .line-label, .leads');
          }
          // Her words carry their language; annai's labels, errors and notes around and beside them do not.
          const grounded = e.type === 'grounded' ? { from: sourceOf(e.data), title: node.querySelector('strong')?.textContent ?? '', text: node.querySelector('p')?.textContent ?? '' } : null;
          const parts = announced(e.type, kind, words, pick, grounded ?? (e.type === 'out.ask' ? { own: Boolean(e.data?.own) } : kind ? {} : e.data?.card ?? {}));
          tell(parts, grounded ? mine(grounded.text).lang : ['out.speak', 'out.show', 'out.ask'].includes(e.type) ? hers(words, { before: await before }).lang : undefined);
        }
        if (follow) toEnd();
        // A plugin's dock may have no avatar of annai's.
        if (built && e.actor === 'shiori') ctx.dock?.avatar?.glance?.(0, 1.5);
      } else if (e.type === 'wake' || e.type === 'turn.end' || e.type === 'error') undo?.saw(e, null); // a turn's start and end (a let-go too, quiet, and a Stop's second record), with no line of their own
      // Read whole each time, so once a turn, not at each record of it; a live session has no turn's end of its own.
      if (built && (e.type === 'turn.end' || e.type === 'error' || e.data?.live)) showCost();
    },
  }));
  built = true;
  showCost();
  const trip = readOnly ? null : agent.trip;
  const tidy = trip ? tidyMenu(ctx, { id: trip, dated }) : null;
  if (tidy) offs.push(tidy.off);
  const name = trip ? h('a', { class: 'talk-name', href: `#/trip/${encodeURIComponent(trip)}`, dir: 'auto', text: title }) : h('span', { class: 'talk-name', text: title });
  // The name follows trip.json while it shows: the first line names a new conversation, and Shiori may rename it or give it dates (a chat, then a trip).
  if (trip) offs.push(ctx.ws.onChange((/** @type {{ scope: string, path: string }} */ c) => {
    if (c.scope === trip && c.path === '/trip.json') ctx.ws.readJSON(trip, '/trip.json').then((/** @type {any} */ j) => {
      name.textContent = scopeTitle({ id: trip, title: String(j?.title ?? title) });
      dated = Boolean(tripMirror(j).start);
      tidy?.dated(dated);
      showCost();
    }, () => {});
  }));
  const earlier = h('button', {
    class: 'btn earlier', type: 'button',
    onclick: async () => {
      earlier.disabled = true; // until the conversation is drawn again, with them
      try {
        list.dataset.from = String(await pageFrom(ctx.store, scope, from));
        await ctx.render();
        // The tapped button left with the old screen: the new one takes its place for a screen reader, moving nothing.
        /** @type {HTMLElement | null} */ (document.querySelector('.earlier'))?.focus({ preventScroll: true });
      } finally {
        earlier.disabled = false;
      }
    },
  }, t`Earlier lines`);
  const screen = h('div', { class: 'screen' },
    // ← home (never opening anything), its name as the screen's heading (a trip's a link to Details), and the conversation's ⋯ (Details too, Tidy up),
    // staying at the top of the screen on a long conversation; `me`'s has its name alone. The h1 wraps the name, so a rename writes the link's words.
    h('div', { class: 'talk-head' },
      h('a', { class: 'btn ghost talk-back', href: '#/trips', 'aria-label': t`Back to Trips`, text: '←' }),
      h('h1', { class: 'talk-title' }, name),
      // The day one tap away (plan ahead, the user's pick "One tap away"): the trip's Itinerary, the sheet the Next line opens; `me`'s has none.
      trip ? h('a', { class: 'btn ghost talk-plan', href: `#/trip/${encodeURIComponent(trip)}/plan`, text: t`Itinerary` }) : null,
      ...(tidy ? [tidy.el, tidy.status] : [])),
    trip ? await nextLine(ctx, trip).catch(() => null) : null, // a plan that can't be read (a trip that came in a file can hold anything) leaves the line out
    cost,
    from ? h('div', { class: 'acts' }, earlier) : null,
    list.childElementCount || readOnly ? null : empty,
    list,
    announce);
  // Come to, or drawn again while its end is read, it goes to its end. Drawn again elsewhere, the first line in view stays where it stands, whatever came above it.
  const lines = /** @type {HTMLElement[]} */ ([...list.children]);
  /** @type {HTMLElement | undefined} */
  let read;
  let stands = 0;
  for (const li of /** @type {HTMLElement[]} */ (atEnd() ? [] : [...(onShow()?.children ?? [])])) {
    const { top, bottom } = li.getBoundingClientRect();
    if (bottom > 0 && li.dataset.seq) read = lines.find((x) => x.dataset.seq === li.dataset.seq);
    if (!read) continue;
    stands = top;
    break;
  }
  requestAnimationFrame(() => {
    if (!list.isConnected || !list.childElementCount) return; // another screen opened while this one was built, or nothing is said yet
    if (!read) return toEnd();
    let left = scrollY;
    keep = () => {
      if (scrollY !== left) return void (keep = null); // scrolled with no event of theirs: a tap on an iPhone's status bar goes to the top
      scrollBy(0, /** @type {HTMLElement} */ (read).getBoundingClientRect().top - stands);
      left = scrollY;
    };
    keep();
  });
  return screen;
}

/**
 * The conversation's Next line, "Next: 13:00 Lunch" (a day first when it isn't today), opening the trip's Itinerary; hidden while nothing is planned yet. It is
 * drawn again as followPlan has it: a changed plan (Shiori plans the day in this very conversation), a reminder made (a spot whose piece was made, said or shown
 * on its card, is passed: plan ahead), and the clock passing its row.
 * @param {any} ctx @param {string} id the trip @returns {Promise<HTMLElement>}
 */
export async function nextLine(ctx, id) {
  const line = h('p', { class: 'next-line' });
  line.hidden = true;
  await followPlan(ctx, id, ({ rows }) => {
    const now = nowOf(ctx.live);
    const [r] = upcoming(rows, now, 1, { passed: ctx.live?.passed?.(id) });
    // Once drawn, the line keeps its place when nothing more is planned, so the conversation under it doesn't move.
    line.style.visibility = r ? '' : 'hidden';
    if (!r) return;
    const name = rowName(r);
    const words = r.day && r.day !== todayOf(ctx.live) ? t`Next: ${day(r.day, true)} ${r.time} ${name}` : t`Next: ${r.time} ${name}`;
    // The same words leave the link as it is, or a tap on it could be lost to a redraw after each line said.
    if (line.textContent !== words) line.replaceChildren(h('a', { href: `#/trip/${encodeURIComponent(id)}/plan`, dir: 'auto' }, words));
    if (!line.hidden) return;
    // It comes above what they read, as the first item is planned: the words stay where they are, as a new line of hers would leave them.
    const tall = document.documentElement.scrollHeight;
    line.hidden = false;
    if (line.isConnected && scrollY > 0) scrollBy(0, document.documentElement.scrollHeight - tall);
  }, () => !line.isConnected);
  return line;
}

/**
 * "Shiori set the dates": a line in the conversation at each write of hers that gave a chat its dates (it became a trip), under her lines after it
 * until the user's next line, as the hand-over's Undo line is. Each is a record of what happened, so it stays at its place whatever comes after,
 * through a reload (the user, 2026-11-10, "Stay, without Undo"). Only the one whose dates still stand has Undo, which takes back only those
 * (herDatings, undoDating), as the user's write, so the row goes back to a line and keeps a name given since. Once undone it says so in its place,
 * as the hand-over's line does; once the dates were changed otherwise (by her, or the user in Details), it is the line alone. Drawn again whenever
 * trip.json changes. @param {any} ctx @param {string} scope @param {HTMLElement} list the conversation's lines
 * @param {{ fileUpTo: number, from: number }} o fileUpTo: where what came in someone else's file ends (fileEnd): a dating up to there keeps its line, with no
 *   Undo; from: where the lines drawn begin (Earlier lines): a dating before it has no place among them
 */
function datesLine(ctx, scope, list, { fileUpTo, from }) {
  /** Each line shown: its entry's seq, and whether it is the user's own or hers. @type {WeakMap<Element, { seq: number, talks: boolean, hers: boolean }>} */
  const shown = new WeakMap();
  /** @typedef {Awaited<ReturnType<typeof herDatings>>[number]} Dating */
  /** Each dating's line, by its seq, and what it shows. @type {Map<number, { li: HTMLElement, state: Dating['state'] }>} */
  const lines = new Map();
  /** The dating each of those lines is at. @type {WeakMap<Element, number>} */
  const at = new WeakMap();
  /** Her datings, oldest first. @type {Dating[]} */
  let datings = [];
  const place = () => {
    for (const { seq } of datings) {
      const li = /** @type {{ li: HTMLElement }} */ (lines.get(seq)).li;
      if (seq < from) continue;
      /** @type {Element | null} */
      let after = null;
      for (const node of list.children) {
        const was = at.get(node);
        if (was !== undefined) {
          if (was < seq) after = node; // an earlier dating's line comes before it
          continue;
        }
        const d = shown.get(node);
        if (!d) continue;
        if (d.seq > seq && d.talks) break; // the user's next line: it stays above it
        if (d.seq < seq || d.hers) after = node;
      }
      if (after ? after.nextElementSibling !== li : list.firstElementChild !== li) {
        if (after) after.after(li);
        else list.prepend(li);
      }
    }
  };
  /** Its Undo, while its dates stand. @param {Dating} dating */
  const undoOf = (dating) => {
    const undo = h('button', {
      class: 'btn ghost', type: 'button', 'aria-label': t`Undo the dates Shiori set`,
      onclick: async () => {
        undo.disabled = true;
        // Said, as the hand-over's Undo is, and the line says Undone. A line drawn before a later change only loses its Undo.
        await undoDating(ctx.ws, scope, dating).then((undone) => (undone ? ctx.notices.toast(t`Undone.`) : draw()), (/** @type {unknown} */ x) => {
          undo.disabled = false;
          ctx.notices.toast(messageOf(x));
        });
      },
    }, t`Undo`);
    return undo;
  };
  /** A dating's line as it is now; one that already shows it is left as it is (its Undo keeps focus). @param {Dating} dating */
  const fill = (dating) => {
    const had = lines.get(dating.seq);
    if (had?.state === dating.state) return;
    const li = had?.li ?? h('li', { class: 'system-line dates-line' });
    at.set(li, dating.seq);
    lines.set(dating.seq, { li, state: dating.state });
    const said = h('span', { text: t`Shiori set the dates` });
    if (dating.state === 'stands' && dating.seq > fileUpTo) li.replaceChildren(said, ' ', undoOf(dating));
    else if (dating.state === 'undone') li.replaceChildren(said, ' ', h('span', { class: 'sub', role: 'status', text: t`Undone` }));
    else li.replaceChildren(said);
  };
  let drawn = 0;
  const draw = async () => {
    const mine = ++drawn;
    const now = await herDatings(ctx.store, scope).catch(() => null);
    if (mine !== drawn || !now) return; // a read that failed changes nothing shown
    for (const d of now) fill(d);
    datings = now;
    place();
  };
  draw();
  const off = ctx.ws.onChange((/** @type {{ scope: string, path: string }} */ c) => { if (c.scope === scope && c.path === '/trip.json') draw(); });
  return {
    /** A line just shown, where it is in the log. @param {any} e @param {Element} node */
    saw(e, node) {
      shown.set(node, { seq: e.seq, talks: talks(e), hers: ['out.speak', 'out.show', 'out.ask'].includes(e.type) });
      place();
    },
    off,
  };
}

/**
 * The Undo line of the newest hand-over (spec §16.2): under the hand-over's line, then under each record of her work on it. Her turns carry it from a wake record
 * of theirs that names it: their first (loop.js #steps), or a later one where the turn took it up partway (join). Her lines move it while she tells of the
 * work: from the hand-over and from where a turn takes it up, until a turn of hers that carries none starts or the user's words come with none running; her
 * turn's card moves it too. Two halves: Kokoro's turns carry it, Koe's lines tell of them. Nothing else moves it (another turn, another job, the user). In a
 * log from before wakes named their hand-over, her lines move it until the user writes or speaks again; in one from before a turn's take-up was written, the
 * turn's turn.end names it, and the line is looked at where it was left (under an earlier card, or above later lines). Shown while there is something to take back, looked at at each move and where
 * her turn on it ends (turn.end, or the error that ends one with none): her last write may come after her last line. A trip she started for the files, with
 * nothing of the user's in it, goes, its files back with Shiori.
 * @param {any} ctx @param {string} scope the conversation's @param {HTMLElement} list its lines
 */
function undoLine(ctx, scope, list) {
  /** @type {string | null} */
  let handover = null;
  /** Her lines move the line: she tells of the hand-over's work. */
  let telling = false;
  /**
   * The newest turn of the half that files (one Shiori's, or Kokoro's; Koe's turns only talk): its wake's id, the hand-over its wake records name (undefined
   * for a wake written before 2026-11-16, or for one whose turn never ran: it carries none), and whether it has ended.
   * @type {{ id: string, handover: unknown, ended: boolean }}
   */
  let turn = { id: '', handover: undefined, ended: false };
  const carries = () => handover !== null && turn.handover === handover;
  let used = false;
  /** The trips each hand-over's files went to (handover.moved). @type {Map<string, Set<string>>} */
  const went = new Map();
  const line = h('li', { class: 'system-line undo-line', hidden: true });
  const done = () => {
    used = true;
    line.hidden = false;
    line.replaceChildren(h('span', { class: 'sub', role: 'status', text: t`Undone` }));
  };
  const run = async () => {
    const hh = /** @type {string} */ (handover);
    const here = location.hash; // a screen the user goes to while it runs stands
    button.disabled = true;
    try {
      await settled(ctx.agent);
      // The trips its files went to, this conversation, and the one it was handed in: each told, through its own log while it is open.
      /** @type {Set<string>} the trips it removes: a screen of one is left for the files' conversation, else as Remove does */
      const gone = new Set();
      const outcome = await undoEverywhere(ctx.ws, scope, hh, {
        remove: (s) => { gone.add(s); return removeTripNow(ctx, s); },
        log: (s) => (s === ctx.agent.scope ? (/** @type {any} */ ev) => ctx.agent.log(ev) : undefined),
      });
      const { removed, waiting, back } = outcome;
      // Files with nowhere to go back to go into a conversation of their own, before home is drawn (timeline stage 7): never nowhere, never in two places.
      if (waiting) await ctx.moveWaiting().catch((/** @type {unknown} */ e) => console.warn(/* en */ "the files waiting with Shiori couldn't be moved into a conversation", e));
      if (hh === handover) done(); // a newer hand-over drawn while it waited for her keeps its own line
      // Said where the files went, whether or not a trip went (both places, when some went back and the rest wait). Shown there: with no file waiting, the trip they
      // went back to opens; with some, home, where the new Waiting with Shiori chat is, at now.
      ctx.notices.toast(undoneWords(outcome));
      const on = () => { const at = parseHash(location.hash); return at.parts[0] === 'trip' && gone.has(at.parts[1] ?? '') ? at.parts[1] : null; };
      if (!waiting && back.length) {
        await openOrTell(ctx, back[0].id);
        if (location.hash !== here && !on() && location.hash !== talkOf(ctx)) return;
        if (location.hash === talkOf(ctx)) await ctx.render();
        else toTalk(ctx);
      } else if (location.hash !== here && !on()) return;
      else if (waiting || removed.length) {
        const id = on();
        if (id) ctx.removed(id);
        else ctx.go('#/trips');
      }
    } catch (e) {
      button.disabled = false;
      ctx.notices.toast(messageOf(e));
    }
  };
  const button = h('button', { class: 'btn ghost', type: 'button', 'aria-label': t`Undo what Shiori did with these files`, onclick: run }, t`Undo`);
  /** Shows it only while there is something to take back. */
  const check = async () => {
    const hh = handover;
    if (!hh || used) return;
    const any = (await Promise.all([scope, ...(went.get(hh) ?? [])].map((s) => undoable(ctx.store, s, hh)))).some(Boolean);
    if (hh === handover && !used) line.hidden = !any;
  };
  return {
    get handover() { return handover; },
    done,
    /**
     * A record just shown (node, its line), or one that draws nothing (a turn's start or end, a quiet error): a hand-over starts its Undo line under its own line;
     * the records of her work on it take the line down to them. @param {any} e @param {Element | null} node
     */
    saw(e, node) {
      const d = e.data ?? {};
      // A turn of the half that files starts, or the newest takes a hand-over up partway (a later wake record of it that names one). A wake record that
      // names a hand-over, or none, says whether she tells of this one from here.
      if (e.type === 'wake' && d.half !== 'koe' && (!d.meanwhile || (d.id === turn.id && 'handover' in d))) {
        turn = { id: String(d.id ?? ''), handover: d.handover, ended: false };
        if ('handover' in d) telling = carries();
      }
      if (e.type === 'msg.user' && typeof d.handover === 'string') {
        handover = d.handover;
        telling = true;
        used = false;
        line.hidden = true;
        line.replaceChildren(button);
        button.disabled = false;
        node?.after(line);
        return;
      }
      if ((e.type === 'msg.user' || (e.type === 'heard' && !d.dismissed)) && (!carries() || turn.ended)) telling = false;
      if (e.type === 'handover.moved' && typeof d.handover === 'string') went.set(d.handover, new Set([...(went.get(d.handover) ?? []), String(d.to)]));
      const ours = typeof d.wake === 'string' && d.wake === turn.id;
      const hers = ['out.speak', 'out.show', 'out.ask', 'handover.moved', 'conversation.moved'].includes(e.type);
      // Her turn on it ends: at its turn.end, which names the hand-over the turn ended with (in a log from before take-ups were written, also one it took
      // up partway), or at the error that ends one with none. Another job's error names no turn of hers, and Koe's records name Koe's turns.
      const end = ours && (e.type === 'turn.end' ? handover !== null && d.handover === handover : e.type === 'error' && carries());
      if (end) {
        turn.handover = handover;
        turn.ended = true;
        telling = true; // what she says of it next (Koe's "Filed." after Kokoro's turn ended) tells of it
      }
      // The line goes under the record (her line, her card), or stays where it is (a turn's end that draws nothing), and is looked at.
      if (!handover || used || !(end || (telling && hers))) return;
      node?.after(line);
      check();
    },
  };
}

/**
 * The Conversation screen's menu, a ⋯: Details (a trip's or a chat's own page, where its name goes too: its name and dates, Export, Archive and
 * Remove), Summarize now, which runs housekeeping as it would run by itself, and Start fresh, which has Shiori start a new context from here.
 * Neither of those deletes a line (spec §6.5, §16.2).
 * @param {any} ctx @param {{ id: string, dated: boolean }} trip the conversation's trip, and whether it has dates (a trip; else a chat)
 * @returns {{ el: HTMLElement, status: HTMLElement, dated: (on: boolean) => void, off: () => void }} the ⋯ and its menu, a line that says "Starting fresh…" while Start
 *   fresh runs, what says whether the conversation has dates now, for the words under Details, and what takes the menu's listeners off window and document
 *   (the screen calls it when it is gone)
 */
function tidyMenu(ctx, trip) {
  const agent = ctx.agent;
  const toggle = h('button', { class: 'btn ghost tidy-toggle', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'tidy-menu', 'aria-label': t`Conversation menu` }, '⋯');
  const menu = h('div', { id: 'tidy-menu', class: 'tidy-menu', role: 'group', 'aria-label': t`Conversation menu`, hidden: true });
  const close = () => {
    menu.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
  };
  /** The max-height it was given last, so a frame that finds the same room writes nothing. */
  let height = -1;
  /** Until when (performance.now()) the menu ignores clicks: a lift that opened it took the ⋯ from under the finger, and what moved ignores taps a moment (notices.js). */
  let moved = 0;
  // A click, not pointer-events: none, which would let the tap fall through to the conversation under the menu.
  menu.addEventListener('click', (e) => { if (performance.now() < moved) { e.preventDefault(); e.stopPropagation(); } }, true);
  /** A finger is on the menu: it keeps its height until the finger is up. Taller, a menu scrolled to its end would shift under it, and a tap would land on another entry. */
  let finger = false;
  // `touches` is every finger on the screen: one resting on the page, or a pinch's other half, is no finger on the menu.
  for (const type of ['touchstart', 'touchend', 'touchcancel']) menu.addEventListener(type, (e) => { finger = Array.from(/** @type {TouchEvent} */ (e).touches).some((t) => menu.contains(/** @type {Node} */ (t.target))); }, { passive: true });
  /** The room under the ⋯ for the menu: down to 16 px above the dock (which is over the page's bottom, as tall as it is now); less than none where the ⋯ is under it. */
  const room = () => {
    const dock = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dock-h')) || 0;
    return innerHeight - dock - toggle.getBoundingClientRect().bottom - 16;
  };
  /**
   * The menu's height: that room, so what it holds beyond it scrolls inside it. 16 px is the gutter the page keeps at the screen's sides (.view, base.css), so
   * the menu ends as far above the dock as the page does from the edge. The title sits as low as the cards and banner above it leave it, which on a short
   * conversation the page can't scroll away under the bar, so no fixed height clears the dock: it is measured where the ⋯ is.
   */
  const fit = () => {
    if (finger) return;
    const px = Math.max(0, room());
    if (px !== height) menu.style.maxHeight = `${height = px}px`;
  };
  /**
   * While it is open the room is measured every frame: that holds whatever moves the ⋯ or the dock with no scroll or resize (a card landing above a short
   * conversation at the top of its page, the dock growing or shrinking, a phone turned back upright: the shell's observer updates --dock-h a
   * frame after the resize event). A frame costs about 0.001 ms with a clean layout, 0.04 ms at worst (360x640, Chromium and WebKit, a loaded host).
   */
  let frame = 0;
  const watch = () => {
    frame = 0;
    if (menu.hidden) return;
    fit();
    frame = requestAnimationFrame(watch);
  };
  toggle.addEventListener('click', () => {
    if (toggle.getAttribute('aria-disabled') === 'true') return;
    menu.hidden = !menu.hidden;
    toggle.setAttribute('aria-expanded', String(!menu.hidden));
    // A scroll box keeps its scroll while hidden (both engines): it opens at its top each time, where Details is.
    menu.scrollTop = 0;
    if (menu.hidden) return;
    finger = false; // a touch that ended while it was closed, or never did, holds nothing
    // Details, its first entry, is in view and can be tapped as it opens: where the ⋯ is too low for that (a card and the install banner above a short
    // conversation, a phone on its side), the page lifts the ⋯ by what is missing, once, before the menu is drawn. Nothing moves the page after. A page at
    // its end can't lift it: nothing moved, and the menu takes taps at once.
    const first = /** @type {HTMLElement} */ (menu.querySelector('a.btn, button.btn'));
    const { paddingBottom, borderBottomWidth } = getComputedStyle(menu);
    const need = first.getBoundingClientRect().bottom - menu.getBoundingClientRect().top + parseFloat(paddingBottom) + parseFloat(borderBottomWidth);
    const y = scrollY;
    if (need > room()) scrollBy(0, need - room());
    if (scrollY !== y) moved = performance.now() + MOVED_MS;
    fit();
    if (!frame) frame = requestAnimationFrame(watch);
  });
  const summarize = h('button', {
    class: 'btn', type: 'button', 'aria-describedby': 'tidy-summarize',
    onclick: async () => {
      close();
      ctx.notices.toast(t`Summarizing…`);
      const r = await agent.summarizeNow();
      if (r !== 'stopped') ctx.notices.toast({ done: t`Earlier conversation summed up. Every line stays here, and she can still look them up.`, nothing: t`There is not enough yet to summarize.`, busy: t`Shiori is working. Try again in a moment.`, failed: t`She couldn't summarize it. A card says why.` }[r]);
      if (r === 'done') ctx.render();
    },
  }, t`Summarize now`);
  // The button is a ⋯, so sighted users read it here; the button's own name says it to a screen reader.
  const status = h('span', { class: 'sub tidy-status', 'aria-hidden': 'true', hidden: true, text: t`Starting fresh…` });
  /** Start fresh runs: the toggle says so, and opens nothing meanwhile. @param {boolean} on */
  const working = (on) => {
    toggle.setAttribute('aria-busy', String(on));
    toggle.setAttribute('aria-disabled', String(on));
    toggle.setAttribute('aria-label', on ? t`Starting fresh…` : t`Conversation menu`);
    status.hidden = !on;
  };
  const fresh = h('button', {
    class: 'btn', type: 'button', 'aria-describedby': 'tidy-fresh',
    onclick: async () => {
      close();
      const yes = await ask({
        title: t`Start fresh?`,
        body: t`Shiori will start over from here, without the earlier lines in mind. They all stay in the conversation, for you to read, and she can still look them up: nothing is deleted. A live voice session restarts too.`,
        yes: t`Start fresh`,
      });
      if (!yes) return void toggle.focus();
      working(true);
      /** @type {import('../../core/agent/loop.js').Fresh} */
      let r;
      try {
        r = await agent.startFresh();
      } catch (e) {
        working(false);
        ctx.notices.toast(t`She couldn't start fresh: ${messageOf(e)}`);
        return void toggle.focus();
      }
      ctx.notices.toast({ done: t`Started fresh.`, nothing: t`There is nothing to start fresh from yet.`, already: t`Already fresh: nothing has been said since.`, opening: t`The conversation is still opening. Try again in a moment.` }[r]);
      if (r !== 'done') {
        working(false);
        return void toggle.focus();
      }
      // The divider comes at the end, and drawn again there the screen stays there. One they left meanwhile scrolls no other screen.
      if (toggle.isConnected) ctx.pageEnd.toEnd();
      await ctx.render();
      /** @type {HTMLElement | null} */ (document.querySelector('.tidy-toggle'))?.focus(); // the new screen's, after the divider
    },
  }, t`Start fresh`);
  // A tap elsewhere closes it, never at its press: nothing moves under a finger still down.
  const offTap = onTap((at) => { if (!menu.hidden && !menu.contains(/** @type {Node} */ (at)) && at !== toggle) close(); });
  // Escape closes it wherever the focus is (Safari doesn't focus a button on a tap).
  const escape = (/** @type {KeyboardEvent} */ e) => {
    if (e.key !== 'Escape' || menu.hidden) return;
    close();
    toggle.focus();
  };
  document.addEventListener('keydown', escape);
  const el = h('div', { class: 'tidy' }, toggle, menu);
  const aboutDetails = h('p', { id: 'tidy-details', class: 'sub', text: detailsWords(trip.dated) });
  menu.append(
    aboutDetails, h('a', { class: 'btn', href: `#/trip/${encodeURIComponent(trip.id)}`, 'aria-describedby': 'tidy-details', text: t`Details` }),
    h('p', { id: 'tidy-summarize', class: 'sub', text: t`Summarize now: Shiori sums up the earlier conversation now, to keep it short. Every line stays here, and she can still look them up.` }), summarize,
    h('p', { id: 'tidy-fresh', class: 'sub', text: t`Start fresh: Shiori puts the earlier lines out of mind and starts over from here. Every line stays here, above a divider.` }), fresh,
    h('a', { class: 'btn', href: '#/sees?half=kokoro', text: t`What each half sees` }));
  // The menu is in the head, inside the screen the shell replaces as a whole, so nothing here sees it go: the screen calls off when it goes.
  const off = () => {
    offTap();
    document.removeEventListener('keydown', escape);
    cancelAnimationFrame(frame);
  };
  return { el, status, dated: (on) => { aboutDetails.textContent = detailsWords(on); }, off };
}

/** What Details holds, in the words of what it is: a trip (it has dates) or a chat. @param {boolean} dated */
const detailsWords = (dated) => dated ? t`Details: the trip's name and dates, Export, Archive and Remove.` : t`Details: the chat's name and dates, Export, Archive and Remove.`;

/**
 * The Undo under a "I adjusted my personality" card. Once done it says so and offers no second Undo; a card for a change that is
 * already back as it was (undone before, or put back by hand) says so from the start.
 * @param {any} ctx @param {{ name: string, old: string | null }} tune
 */
function tuneUndo(ctx, tune) {
  const el = h('span', {});
  const done = () => el.replaceChildren(h('span', { class: 'sub', role: 'status', text: t`Undone` }));
  const button = h('button', {
    class: 'btn ghost', type: 'button',
    onclick: async () => {
      button.disabled = true;
      try {
        await undoTuning(ctx.ws, tune.name, /** @type {string} */ (tune.old));
        ctx.notices.toast(t`Undone. Her old personality applies at her next wake.`);
        done();
      } catch (e) {
        button.disabled = false;
        ctx.notices.toast(messageOf(e));
      }
    },
  }, t`Undo`);
  el.append(button);
  if (tune.old) ctx.ws.read(ME, /* en */ `/personalities/${tune.name}.md`).then((/** @type {any} */ now) => { if (now?.entry.hash === tune.old) done(); }, () => {});
  return el;
}

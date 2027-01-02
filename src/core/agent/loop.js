import { claimLine, quote, conversationLines, sentWords, inEnglish, USER_LINES } from './blocks.js';
import { ME, TODO_FILE, newId, fileEnd } from '../scopes.js';
import { readAppSettings } from '../settings.js';
import { languageSettings, strayLanguage } from '../languages.js';
import { AllFailedError, estimateTokens, CHARS_PER_TOKEN, candidates, chatCandidates, firstWordsMs, whyOf, whyWords, levelOf, fileWords, askedBy, linkFailed } from '../llm/fallback.js';
import { ProviderError } from '../llm/contract.js';
import { modelOf, modelNames, providerOf, updateModel, KOE_REALTIME } from '../llm/config.js';
import { NotFoundError } from '../workspace.js';
import { fromBase64, toBase64 } from '../bytes.js';
import { sha256Hex } from '../hash.js';
import { record, storedTexts, TALK_TAG } from './log.js';
import { blobBytes, canRead } from '../reach.js';
import { compactionNeed, cutAt, replyPrompt, dueTokens, tokensAfter, instruction, renderForSummary, coldSystem, summaryLanguage, KEEP_EXCHANGES, WARM_LEAD_MS, SUMMARY_MAX_CHARS, SUMMARY_HALVINGS } from './compaction.js';
import { Transcript, resolveEvent, repair, reaches, SAID, STOPPED, CUT, NOT_RUN, NOT_ANSWERED, NOT_HEARD, LET_GO, AWAY, MOVED, OWN_LINES } from './transcript.js';
import { toolList, definitions, runTool, unreadable, Stuck, toolSwitches, resolvePath, ALWAYS_ON } from './tools.js';
import { takeSnapshot, nextSnapshot, nowBlock, nextPlanItems, buildRequest, prefixFingerprint, systemText } from './context.js';
import { Warmth, TTL_MS, ttlFor, wantedTtl, SOON_MS } from './warmth.js';
import { tracedFetch, withoutSecrets, shownWithoutSecrets } from './net.js';
import { webVia } from './via.js';
import { inQuiet, quietEnds, spentToday, budgetStop, budgetWords } from './budgets.js';
import { PhotoCopies, requestLimits, healRegion, photoLine, sizeLine, fits, sourceOf } from '../request-photos.js';
import { readRefusal, takenFormats, stricter, tighter, limitMedia, refusedPdf } from './refusals.js';
import { photoSettings, MAX_CANVAS_PIXELS } from '../photos.js';
import { readPhotoMeta, displaySize } from '../photo-meta.js';
import { parsePartialJSON } from '../llm/partial-json.js';
import { spokenText, unspoken } from './listen.js';
import { NOT_TRANSCRIBED } from '../voice/resolve.js';
import { GATE_OPTIONS, gatePrompt } from '../voice/gate.js';
import { voiceWhy } from '../voice/mode.js';
import { cardSchema } from '../ui-slots.js';
import { validate } from '../schema.js';
import { anySignal } from '../signals.js';
import { t, plural } from '../l10n.js';
import { sentences, list, num, when } from '../intl.js';
import { plainReminder } from '../live/plan-watches.js';
import { LATE_MS } from '../live/live.js';
import { isoInZone, dueWords } from '../time.js';
import { scopeTitle } from '../scopes.js';
import { readFile, readerRoles } from './reading.js';
import { runningPdfPages } from '../pdf-pages.js';
import { FILES_ONLY, PHOTO_ONLY, handoverOf } from '../handover.js';
import { thrownWords } from '../errors.js';
import { safeHref } from '../markdown.js';

/**
 * Shiori's loop (spec §6). Wakes go into one queue. A turn builds the context, calls the main
 * role, runs the tool calls in order (sleep last), appends the results and calls again, until she
 * sleeps, calls no tool, or something stops her. She reaches the user only through output tools
 * (§7.1); everything else she writes stays in the trace.
 * @typedef {'user' | 'plugin' | 'file' | 'restart' | 'personality' | 'heard' | 'trigger' | 'catch-up' | 'live' | 'recap' | 'note' | 'cue' | 'halves' | 'move'} WakeKind
 *   trigger and catch-up: live mode's watches fired (spec §11.3, §11.4); live: the user turned live mode on; recap: the user asked to hear the trip's recap (spec §13);
 *   note, cue, halves: from the other half, or Halves (the Koe and Kokoro design); move: annai's line for a move (open_trip) with no files, no one's act (the reader takes a kept cue as Try again's)
 * @typedef {{ watch: string, text: string, cue?: boolean, answer?: boolean, sent?: number, plan?: import('../live/plan-watches.js').PlanSay, prepared?: { path: string, title: string } }} Reminder  a watch's fallback (spec §11.3), owed until she tells the user;
 *   cue: a cue's for her (a place, the road), not a reminder: owed only until a model answers; answer: her words annai shows for her, called "Shiori's
 *   answer" in place of "Reminder"; sent: when she wrote them, ms by the log's clock, for one shown as a conversation opens; plan: a plan watch's, the data its words for the user are made from (text is the English a model reads);
 *   prepared: a piece Shiori wrote ahead on a plan item (plan ahead), said as written: text is the piece, and this the item's path ("/trip/plan/x.json") and title
 * @typedef {{ path: string, region?: number[] }} SentPhoto a photo the user sends: a path, and a part of it
 * @typedef {{ kind: WakeKind, text: string, plugin?: string, scope?: string, photos?: SentPhoto[], heard?: import('../voice/resolve.js').Heard, gate?: string, fallbacks?: Reminder[], aloud?: boolean, window?: number,
 *   logged?: boolean, from?: 'koe' | 'kokoro', note?: string, mode?: 'append' | 'immediate', again?: boolean, at?: number, input?: boolean, why?: string,
 *   call?: { name: string, input: any }, seq?: number, forUser?: string, retold?: boolean, bare?: string, buttons?: boolean, files?: string[], titles?: string[],
 *   by?: { name: string, first: string | null, tried: boolean } | null, handed?: import('../handover.js').HandedFile[], handover?: string, recap?: string, claim?: string, chose?: boolean, typed?: boolean, fromScope?: string, fromTyped?: boolean, turn?: string, urgent?: boolean, shown?: boolean, held?: boolean, fleeting?: boolean, line?: string, sent?: number, coming?: number }} Wake
 *   line: what the user sent: its id, which its `msg.held` (holdLine) and its `msg.user` both have; a file wake's, its `msg.held`'s alone;
 *   sent: when they sent it, ms by the log's clock, taken once as they send it (holdLine) and never again: its `msg.user` (`heard`) says so when it is written late
 *   (#sentLate);
 *   coming: on a line a page that died held, how many photos or files sent with it that page was still keeping (Halves.holdLine): none came with it;
 *   shown: annai showed the user its reminders itself (#remindWaiting, #keepWakes, #open): her line for the wake says so; typed: in the type box;
 *   held: its reminders are in the log already (`reminder.held`, written as it first came: wake, Halves' wake), so the queue doesn't hold them again;
 *   by: a note's, the model that wrote it; turn: a note's, the sender's turn it came from (its wake id)
 *   handed, handover: a hand-over's files and its id (the user's message with files, handover.js): the turn that takes it carries the id;
 *   recap: what Shiori said of a trip before, written into the trip she started or opened for a hand-over; fromScope: a hand-over's copy
 *   written into another conversation, the one it came from; fromTyped: that copy's words were typed there (typed is this conversation's box, which a failed write
 *   gives them back to)
 *   files, titles: a file wake's paths, and what a trigger's watches are for: the screens' data for its line
 *   scope: the conversation it was meant for, set as it comes (wake: the one open then) or when it is queued, and kept: one that lands once another is open is written there (#keepFor); heard: what the microphone heard (spec §6.1); gate: what the quick-decision gate made of it;
 *   fallbacks: what annai shows and says by itself if no model answers (spec §11.3); aloud: this turn is spoken even with voice off (the user asked to hear her, spec §13); window: it was heard in the window after she spoke, so it may not be for her (it owes no answer), and that window's end (the turn it starts listens to it, #facts.until);
 *   logged: its lines are in the log already (the other half's), so only the wake is written; from, note, mode: a note's half (or the one that had a typed line first), words and mode;
 *   again: the user tapped Try again after a turn that said nothing to them: the turn is theirs; at: when it was queued (GATHER's cap counts from it);
 *   input: it comes from the user's input (Koe answering what was heard), so a turn gathers for it; why: a note's reason (NoteWhy);
 *   urgent: a trigger with an urgent watch, said at once in a live voice session (drive-test design §7);
 *   fleeting: her add-on at an item's end (part 2, §3.2), now or never: Kokoro's alone, in view, nothing in its way, else let go (Halves.wake, enqueue,
 *   admit, #keepIn, away); no open takes it up (its record says so);
 *   call: the call of Kokoro's a gated note stands for (its speak or ask); seq: a note's entry in the conversation;
 *   forUser: Kokoro's exact words for the user with its note (tell_koe's for_user), all annai ever shows of it (§7.1); retold: the note, never passed on, went to Koe's next turn again;
 *   bare: a note of Kokoro's that went with cards of hers on the screen, its text without their lines (Halves), which a card's own ask is asked once more in;
 *   buttons: a gated question's, whose answers are buttons on one of those cards
 * @typedef {'sleeping' | 'opening' | 'thinking' | 'speaking' | 'listening' | 'ignoring' | 'hearing' | 'waiting' | 'away' | 'offline'} StateName
 *   opening: a live session the user's tap opens, or its microphone, is getting ready: awake, no glow, until she can hear
 * @typedef {import('../voice/resolve.js').Heard} Heard
 * @typedef {import('./listen.js').Got} Got
 * @typedef {{ snapshot: import('./context.js').Snapshot, system: string, tools: LoopTool[], defs: import('../llm/contract.js').ToolDef[], via: ReturnType<typeof webVia>,
 *   providerTools: { providerTools?: { kinds: string[], off: string[] } }, shows: string, level: string, send: (m: import('../llm/contract.js').Message[]) => import('../llm/contract.js').Message[],
 *   cacheAt: number, wake: string }} Frozen
 *   what a turn's requests keep from its first step to its end (the keep-reasoning design §3): the system text (rebuilt only from a new snapshot,
 *   after housekeeping), the tools and provider tools, the reasoning level, the half's rule for its messages, and where the previous turn began;
 *   wake: the turn's wake, whose window (Transcript.windowFrom) the step request and the warm summary read
 * @typedef {{ owner: 'tap' | 'turn' | 'after', by: number, mark: number, timer?: ReturnType<typeof setTimeout>, scope: string, session: { stop(): void, kind?: string } | null, letGo: () => void }} Ear
 *   a microphone open (spec §10.4). owner: whose it is: a tap's (a line begun in it is for her, #route; it outlives her turn's end), her turn's (her own listening's, from its open,
 *   or a tap's once she took a line from it), or the window after she spoke's; by: its one end, given as it opens, as a tap claims it or as her turn's becomes the window (#openEarNow,
 *   #after), which nothing said or judged moves (#armEar); mark: new as it opens and at each tap's claim (#marks); timer: that close; scope: its conversation (#route)
 * @typedef {{ id: string, kind: 'ask' | 'wait', resolve: (v: Got) => void, listening?: boolean, hold?: () => void, arm?: () => void, tool?: boolean, byHand?: boolean, ear?: Ear, by?: number,
 *   ask?: { no: (heard: string) => string | null, wake: string, answer: string, scope: string, heard: Map<string, AskLine>, armed: { line: AskLine, chosen: string } | null, settle: any } }} Pending
 *   waiting for the user; listening: an answer may be spoken; hold and arm: her own listening's limit (#listenFor's; none: any open microphone hears it, as for annai's card,
 *   a question by hand or a wait for typing; arm gone, hold kept: her wait's or speak's time passed with a line still being judged, whose verdict alone answers it, and for her question by hand); tool: the wait tool's;
 *   byHand: set once this half's own listening for its answer is over, or never opens (#remindWaiting); ear: the microphone listening for it (#closeEar); by: the end of the one it opens (#listenAgain's too);
 *   ask: annai's own card's (confirm): answer: its call's id, which its heard lines are written with; armed: the newest listed no
 * @typedef {{ id: string, her?: boolean, kept?: boolean, text?: string, h?: Heard, gate?: string, mark?: number }} AskLine  heard while annai's card waits: her: begun over
 *   her voice; kept: the verdict, once it comes; h: this half's own segment; mark: its Began's (#settleAsk)
 * @typedef {{ at: number, over: boolean, tap: boolean, mark?: number, gone?: boolean }} Began  a line as its speech began: when, over her voice, in a tap's microphone, and that
 *   microphone's mark then (Ear.mark): a line takes it for her turn only if no tap has claimed it since (#route); gone: still being said as the Stop came
 * @typedef {{ name: StateName, label: string, work?: string, detail?: string, wait?: 'ask' | 'wait', over?: StateName, sending?: true, rate?: { ms: number } }} State  name: her look;
 *   label: the dock's words under her (LABELS), what a tap does; work: the sign's words while her turn works (Thinking…, Sending…, Waiting N s, Working on …), shown
 *   beside its Stop, absent when no turn works or she only speaks or listens for an answer (a tap's microphone while she works keeps it: name is then
 *   opening, listening or hearing); detail: what she is away doing (TIDYING, or a task's words), while her work is that;
 *   wait: what she waits for while waiting, her question's answer (ask) or the user's turn (wait); over: Halves' dock state only, standing over Koe's own state of that name (Halves.state);
 *   sending: while her turn's call's photos, PDF or recording go up, until its uploads are done, the answer's headers come, or it fails or stops (the sign says Sending…: callOnce's sending events);
 *   rate: while her turn's call waits out a provider's per-minute limit at its list's end, the wait it stated, in ms (callRole's wait events; the sign says the seconds).
 *   detail, sending and rate say her work whatever her look, as long as work is there
 * @typedef {{ tone: 'warn' | 'info', title: string, body: string, actions?: { label: string, primary?: boolean, run: () => void | Promise<void> }[], folds?: boolean, key?: string, toast?: boolean, error?: unknown, said?: string }} Notice
 *   folds: it folds with its kind though it has actions (notices.js); key: names a card taken down later (the clear event): model, or silent:<its conversation>, when a later turn works; the recap's, with :recap after it, when it is told (#steps) or asked for again (Halves.wake), or another conversation opens (Halves.open); error: what stopped it, when a screen has words of its
 *   own for that (the storage card for a full device: main.js shows it in place of this card); said: what that card says first, if not the title
 * @typedef {{ stepsPerWake?: number, spendPerDay?: number, wakesPerHour?: number, quietHours?: { from: string, to: string } }} Budgets
 * @typedef {{ personality: string, cacheTtl: '5m' | '1h', askBeforeTuning: boolean, budgets: Budgets, compaction: { threshold: number } }} AgentSettings
 * @typedef {import('./tools.js').Tool & { pluginId: string }} LoopTool
 * @typedef {import('./transcript.js').Resolved} Resolved
 * @typedef {object} Half  how the loop runs as a half of Shiori (the Koe and Kokoro plan, "Agent as a half")
 * @property {'one' | 'kokoro' | 'koe'} name @property {string} tag its model.turn tag
 * @property {string} role the role it calls
 * @property {boolean} registryTools false: its own loop tools only @property {() => boolean} voice whether it may use the voice now
 * @property {boolean} logVoice @property {boolean} housekeeping @property {string} [nonce] Koe's, in its notes' marker
 * @property {string} [page] the page's mark on what it holds (Agent.hold), one for both halves
 * @property {boolean} [listenLast] its speak doesn't listen when a question to the other half or a wait follows it: they run at once
 * @property {() => import('./transcript.js').HalfName} [rules] whose rules its transcript reads now
 * @property {(snapshot: import('./context.js').Snapshot) => string} [system]
 * @property {(c: { now: number, timeZone: string, voice: string, online: boolean, reasons: string[], place?: string, activity?: string, passed?: Set<string>, voiceWhy?: string }) => Promise<string>} [tail] in place of the now block
 * @property {() => string | null} [koe] Koe's state, for Kokoro's now block ('direct': she tells the user herself) @property {() => Promise<string[]>} [hidden] loop tools left out now
 * @property {() => Promise<(messages: import('../llm/contract.js').Message[]) => import('../llm/contract.js').Message[]>} [sendRule] how its messages are
 *   sent this turn: read once at a turn's first step, and kept to its end (Koe's photo rule; the keep-reasoning design §3)
 * @property {(type: string) => Record<string, any>} [mark] what it adds to an event of a type it writes
 * @property {<T>(fn: () => Promise<T>) => Promise<T>} [serial] both halves' writes, one at a time
 * @property {(e: any, r: Resolved) => Promise<void> | void} [logged] an event it wrote, for the other half
 * @property {(scope: string) => void} [kept] it wrote wakes into a conversation that isn't open (leftClosed), for the other half
 * @property {(call: { id: string, name: string, input: any, wake: string }) => Promise<import('./tools.js').ToolOutput | null>} [gate] a call not run, and its result
 * @property {(why: import('../llm/fallback.js').Why, e: unknown, recaps: Wake[]) => boolean | import('../llm/fallback.js').Why} [failed] true: the other half tells the user (or nobody waited), so no card;
 *   a why: the card says that instead (both halves down); recaps: asked for in the turn that failed, untold
 * @property {(recap: Wake) => unknown} [askAgain] the Try again of the recap's card asks as a first tap does (Halves.wake); without it, this half takes it
 * @property {() => boolean} [kokoroDown] Koe's: Kokoro's last call failed and no turn of hers has worked since
 * @property {(context?: { from: number, to: number }) => void} [calling] a model call starts, with what its request holds
 * @property {(queue: Wake[]) => Promise<unknown>} [ready] waited for before each look at whether a turn starts on what is queued (#gatherNow): its rules are known, and the other half's answer to it is written
 * @property {(names: string[]) => void} [replied] a reply's tool calls, before they run
 * @property {() => Promise<boolean>} [restart] whether it takes up what a conversation owes as it opens
 * @property {(t: TurnEnd) => void} [ended] @property {() => boolean} [hushed]  another voice plays (a live session): annai's reminders are shown, not said
 * @property {(line: Reminder | { question: string }) => void} [makeWay]  a live session's voice stops before annai says a piece at their tap (Say it), or its own card's question
 * @property {(notes: Wake[]) => Promise<boolean>} [unsaid]  Kokoro's notes for the user that its turn never passed on (Koe's): annai shows what it can of them (true: some)
 * @property {(notes: Wake[], here?: boolean) => void} [left]  those a turn Start fresh stopped still owed: shown above its divider; here: those Koe says it already told, shown in the conversation open
 * @property {(wakes: Wake[], going?: boolean) => number} [hold]  how long a turn about to start waits, in ms (Infinity: until the user's input changes, GATHER.most from its first wake at most), or
 *   the next request of one that runs (going; never Infinity); 0: go
 * @property {() => boolean} [paused]  false: a turn of this half that an open cut is said by the other half (the paused line)
 * @property {(wakeId: string) => void} [joined]  wakes joined its turn going on (the user's words, a choice, a photo, the other half, a trigger)
 * @property {(on: boolean, line?: { id: string, at: number, her?: boolean }) => void} [speech]  its microphone hears someone begin to speak, or stop (line: with the
 *   segment they made, when it began, and whether annai's voice was playing then), for annai's card when the other half holds it
 * @property {(h: Heard) => Promise<boolean>} [card]  annai's card, which the other half holds, hears its microphone's line first (Agent.cardTakes): true, it took it
 * @typedef {{ wakeId: string, ok: boolean, cut: boolean, finalText: string, told: boolean, slept: boolean, spoke: boolean, kinds: string[], by: { name: string, first: string | null, tried: boolean } | null }} TurnEnd
 *   cut: the user's Stop, or another conversation or Start fresh, ended it (ok can be true of one cut at a tool); by: the model that answered the turn's last call
 *   finalText: a last reply's text with no tool calls; told: it told the other half (or a gated call did)
 */

/** Shiori as one half, as she always was. @type {Half} */
export const ONE = Object.freeze({
  name: /** @type {const} */ ('one'), tag: TALK_TAG, role: 'main', registryTools: true, voice: () => true, logVoice: true, housekeeping: true,
});
/** No registry: a half with only its own tools. */
const NO_TOOLS = /** @type {any} */ ({ entries: () => [] });

/**
 * The dock's words under her for each state (spec §16.3), in the screens' language: boot.js sets the words before this module loads. They say what a tap
 * does: while she thinks or works a tap talks (the user's pick of 2026-11-30, "Tap always talks"), and her work's words are the sign's (State.work).
 */
export const LABELS = Object.freeze({
  sleeping: t`Tap to talk`, opening: t`One moment…`, thinking: t`Tap to talk`, speaking: t`Tap to interrupt`, listening: t`Listening`, ignoring: t`Ignoring sound · tap to talk`, hearing: t`Hearing you`, waiting: t`Waiting for your OK`,
  away: t`Tap to talk`, offline: t`Offline · reminders still work`,
});
/** What she is away doing while she tidies up the conversation: the sign's words are made from it. */
const TIDYING = 'tidying';
/** The states her work's words show in (State.work): her work's own, and a tap's microphone opening or open while she works (her turn goes on). */
const SHOWS_WORK = new Set(['thinking', 'away', 'opening', 'listening', 'hearing']);
/**
 * The sign's words for her work (State.work, spec §16.3): Sending… while her call's photos, PDF or recording go up (State.sending), the seconds of a
 * per-minute wait (State.rate; not the provider: the sign cuts long words with an ellipsis, and the Trace and the card name the model), what she is away
 * doing, else Thinking…. @param {{ name: 'thinking' | 'away', detail?: string }} w @param {boolean} up @param {{ ms: number } | null} rate
 */
const workWords = (w, up, rate) => {
  if (up) return t`Sending…`;
  if (rate) {
    const seconds = Math.ceil(rate.ms / 1000);
    return t`Waiting ${seconds} s`;
  }
  if (w.name === 'away' && w.detail) return w.detail === TIDYING ? t`Working on tidying up the conversation` : t`Working on ${w.detail}`;
  return t`Thinking…`;
};
/** Shiori's lines: each names the model that wrote it (data.by). */
const LINES = new Set(['out.speak', 'out.show', 'out.ask', 'note']);
export const SPEAK_RESULT = /* en */ 'Shown on screen. Voice is off, so nothing listens: what they type next wakes you. Call sleep if you have nothing left to do, also when you asked them something.';
/** What Start fresh did: done; nothing, no line yet; already, none since the last fresh start; opening, the conversation still opens. @typedef {'done' | 'nothing' | 'already' | 'opening'} Fresh */

/** Kokoro's notes that aren't for the user: Koe hears them, and may end quietly. */
const NOT_FOR_USER = ['nothing-to-add', 'stopped'];

/** A live Koe's sleep (the drive-test follow-ups). */
/* en */ const LIVE_SLEEP = 'Stop listening: the live session closes, the microphone with it. Only when the user asks you to sleep or stop listening, or a note from Kokoro tells you to.';
/** A live Koe's read, after its description: an answer to a live session's call is words alone, so neither a photo nor a PDF comes with it. */
/* en */ const LIVE_READ = 'Photos and PDFs give you words only here: ask Kokoro about them.';
/** A note from Kokoro that Koe owes the user (spec §6.8): what Kokoro found, or couldn't. @param {Wake} w */
export const isForUser = (w) => w.kind === 'note' && w.from === 'kokoro' && !NOT_FOR_USER.includes(String(w.why));
/** What Koe is asked when Kokoro's note for the user ended its turn unsaid, text or live: only what the note adds (§6.8), or already_told. */
/** How long a tap's window and a question aloud listen: not silenceSeconds, which is for what she says listening for an answer (the second-drive design). */
const LISTEN_S = 8;
/** Whether annai is on screen: out of view nothing listens. */
export const inView = () => globalThis.document?.visibilityState !== 'hidden';
/**
 * annai's card acts on a heard no, or ends on a kept line, this long after its words or verdict arrive, and again after each line said meanwhile
 * (confirmSpeech): a tap on its buttons in that time still answers it (the builder's limitation 23, fixed this way on 2026-11-10), and the words
 * of a no that come in that time decline it. The length was measured for a spoken yes's take-back (the real-voice check, 2026-11-10: "No, wait.",
 * begun 1.3 s after the yes, arrived 2.4 s after its words) and is kept as it was when the yes went (2026-11-18), so a no or a kept line ends
 * the card when it did.
 */
const SETTLE_S = 3;
/** The card when sound that worked stopped coming out (one name: a newer one replaces it, a tap takes it down). */
export const soundStuck = () => ({ tone: /** @type {const} */ ('warn'), title: t`Tap the screen so Shiori can speak`, body: t`Her sound got stuck, and a tap brings it back. Her words are in the conversation.`, key: 'sound' });
/** The card when words of hers couldn't be said aloud. @param {'no-voice' | 'blocked'} failed @param {boolean} [stuck] sound that worked has stopped (Voice.stuck) @returns {Notice} */
const notAloud = (failed, stuck) => (failed === 'no-voice' ? { tone: 'warn', title: t`Shiori couldn't speak aloud`, body: t`No voice in Settings → Models → Speech out worked; the Trace says why. Her words are in the conversation.` }
  : stuck ? soundStuck() : { tone: 'info', title: t`Tap the screen so Shiori can speak`, body: t`This browser plays sound only after a tap. Her words are in the conversation.` });
export const NOTE_UNSAID = /* en */ "Kokoro's note hasn't reached the user. Only what you say, show or ask reaches them; anything you write for yourself never does. Tell them what it adds, without changing what it claims; if you have already told them all of it, call already_told.";
/** How many steps Koe takes after the cue while it still owes the user, before annai's backstop. */
const AFTER_CUE = 2;
/** How many of the conversation's last lines the gate reads. */
const GATE_LINES = 6;
/** How many calls of a turn may be forced while she hasn't reached the user: far past any real plan's lookups before its first word. */
export const FORCED_STEPS = 10;
/** The most kept thinking and now blocks a turn's requests may carry in all, in characters (the keep-reasoning design §6): past it, the turn sends no more. */
export const KEPT_SENT_MAX = 360 * 1024;
/** A PDF of a request every model it went to refused, in its conversation's log: `{ hash, path, name, role, why, wake }`, path and name null where it has none; role is the half's (spec §4.8, §9.9). */
const REFUSED_PDF = 'pdf.refused';
/** A provider refused what a request holds: over its window or size (context), or not accepted (a PDF's page limit, a locked file). Neither rests the model. */
const REFUSALS = ['context', 'bad-request'];
/** A tool's result whose pictures or document annai can't read: the tool's error, not the turn's. @param {string} name */
const unreadMedia = (name) => ({ content: /* en */ `Error: ${name} gave back an image annai can't read, so its answer was left out.`, isError: true });

/**
 * The models a call's request went to, when each of them ended in a refusal (REFUSALS, by its last attempt): their ids. null when one failed
 * otherwise (rate-limited, overloaded, the network, the server, a refused key or photo) or none was asked: models passed over for what they
 * can't take (no PDFs, too long by annai's estimate, resting) don't count. @param {import('../llm/trace.js').Attempt[]} attempts
 */
function refusedBy(attempts) {
  const asked = askedBy(attempts);
  return asked.length && asked.every((a) => REFUSALS.includes(a.outcome)) ? new Set(asked.map((a) => a.model)) : null;
}
/**
 * annai's line at the end of Kokoro's request once they have said something more after what Koe passed on, while he is at work and has told nothing of it (Transcript.stillOpen): what has had
 * no answer yet, in Koe's own words. annai takes his telling something as the answer to all they had said by then (Transcript.told), and he told
 * nothing of it in 5 of 8 where Koe had answered their "okay, thanks" and the line said to tell both. With these words, in annai's loop, he told it in 8 of 8 there and said nothing after "never
 * mind" in 16 of 16, voice on and off; on requests with the line, a dinner he had just moved was set back when they said to keep it (4 of 4), and in Japanese and Chinese he told it after
 * their thanks in 8 of 8 and said nothing after "never mind" in 6 of 8 (Gemini 3.5 Flash-Lite, 2026-12-27). ", unless they took it back" had him answer a "never mind" a second time.
 */
/* en */ const OPEN = (/** @type {string[]} */ asks) => `[annai] They have had no answer yet to ${asks.map((x) => quote(capped(x, 120))).join(' and ')}: tell what you found or did for it now. If they took it back, say nothing of it.`;
/** A sleep in a reply whose call failed: the turn goes on, so the error is hers to act on (a malformed card ended a turn with nothing shown). */
const AWAKE = /* en */ 'Not asleep: a call in this reply failed (its error is above), so your turn goes on.';
/** How often a turn goes on past a sleep or a silence beside a failed call: a booking took Haiku two failed writes at most in the reruns (8 hand-overs). */
const AWAKE_MAX = 2;
/** At this many replies in a row that only spoke, her turn ends: at two, 1 of 984 replayed turns lost a write; at three, none. */
const SPOKE_MAX = 3;
/** A sleep in a reply whose question came back: the turn goes on, so what the user answered (or why it closed) is hers to answer (3 of Sonnet's 9 replies with an ask had a sleep in them; the answer was never read). */
const ANSWERED = /* en */ 'Not asleep: your question came back answered or closed (its result is above), so your turn goes on.';
/**
 * Whether a call's result keeps her turn going past its reply's sleep or silence: it failed, and it isn't a sleep or a note to the other half, whose
 * failures have their own rules (an unsent tell_koe tells no one and is nudged, or, where she tells the user herself, keeps her awake; a tell_kokoro the user's
 * Stop holds back stays held).
 * @param {string} name @param {boolean} failed
 */
const breaks = (name, failed) => failed && !['sleep', 'tell_koe', 'tell_kokoro'].includes(name);
/** A note to Koe after a call of its reply failed: written before that error came back, it may call done what wasn't (Haiku told Koe "Filed" beside a write that failed). */
const UNSENT = /* en */ 'Not sent to Koe: a call before it in this reply failed (its error is above), and you wrote this before you saw that. Tell Koe what holds now.';
const UNSHOWN = /* en */ 'Not shown: a call before it in this reply failed (its error is above), and you wrote this before you saw that. Tell the user what holds now.';
/** Her turn for the user's own message ended with nothing said to them: she is asked once more (spec §7.1). */
export const UNANSWERED = /* en */ "The user hasn't been answered. Only speak, show and ask reach them; anything else you write is your private notes, which they never see.";
/** The words a Try again wakes her with. */
const AGAIN = /* en */ 'the user tapped Try again: answer their last message';
/** A wait ended by what came due (#cameDue): a reminder, which she says; an alert, which she may let pass. Then what is still to come (STILL). */
const DUE = Object.freeze({
  reminder: /* en */ 'A reminder came due: say it (below).',
  cue: /* en */ 'An alert came (below): say it if it helps them now, or let it pass.',
});
/** What that wait still waits for: Koe's, Kokoro's note; one Shiori's, or Kokoro's with Koe down, the user. */
const STILL = Object.freeze({ koe: /* en */ "Kokoro's note is still to come.", user: /* en */ "The user hasn't answered yet." });
/** Pages as words: "page 2", "pages 1 and 3", "pages 1, 2 and 4". @param {number[]} n */
const pagesWords = (n) => (n.length === 1 ? `page ${n[0]}` : `pages ${n.slice(0, -1).join(', ')} and ${n.at(-1)}`);
/**
 * What a kept reading says when some of its page pictures are gone: which pages went, and which didn't. Pages are named when the entry
 * named them, else counted. @param {(number | undefined)[]} sent @param {(number | undefined)[]} gone
 */
function goneWords(sent, gone) {
  const named = [...sent, ...gone].every((p) => typeof p === 'number');
  /* en */
  if (!named) return `Of these, only ${sent.length} of ${sent.length + gone.length} pictures went; the others are no longer on this device.`;
  /* en */
  return `Of these, only ${pagesWords(/** @type {number[]} */ (sent))} went; ${pagesWords(/** @type {number[]} */ (gone))} ${gone.length === 1 ? 'is' : 'are'} no longer on this device.`;
}

/** A reading kept with its conversation: the line a model reads, and for 'pages' the page pictures, by their blob hashes and pages. @typedef {{ how: 'told' | 'pages', text: string, images: { mediaType: string, data: string, hash: string, page?: number }[] }} KeptReading */

/**
 * Gathering the user's messages before a turn starts (spec §6.1), in seconds. quiet: their input still this long before Kokoro behind Koe starts; photo: after a photo
 * on its own; tap: after a tap that stopped Koe · Live, which words often follow too: how long Classic's tap listens for the first one (LISTEN_S), borrowed, as a live tap's microphone stays open for the
 * quiet spell; typing: text in the box stops counting as typing this long after its last keystroke; most: the longest any turn waits for that, from its first wake. A turn that has started never restarts.
 */
export const GATHER = Object.freeze({ quiet: 1.5, photo: 3, tap: LISTEN_S, typing: 5, most: 20 });
/**
 * How many turns that worked try to write a segment down before it is written as not transcribed and its sound let go (spec §10.3); an unforced housekeeping
 * write-down keeps the sound and counts nothing, and a forced one lets it go at once. Three: not measured, a guess from the first version (2026-10-16); it
 * bounds asking again for an old line.
 */
export const WRITE_TRIES = 3;


/**
 * A wake the user started: what they typed, tapped, sent or said (heard words reach a wake only when not dismissed as chatter),
 * or their Try again. @param {Wake} w
 */
export const isTheirs = (w) => w.kind === 'user' || (w.kind === 'heard' && w.gate !== 'chatter') || Boolean(w.again);
/** A wake the user is owed an answer to: a word heard in the window after she spoke may be no one's, and claims nothing. @param {Wake} w */
const owesAnswer = (w) => isTheirs(w) && !w.window;
/** The wakes no budget holds or drops (admit): the user's own lines and taps, and what goes on between the two halves or takes up a turn. Every other is annai's own, or a plugin's. */
export const PAST_BUDGETS = ['user', 'file', 'live', 'recap', 'personality', 'restart', 'note', 'cue', 'halves', 'move'];
/** A wake annai started by itself, no line or act of the user's: GPS turned on, a reminder or watch firing, a catch-up, a plugin's. @param {{ kind: string }} w */
const byAnnai = (w) => w.kind === 'live' || w.kind === 'trigger' || w.kind === 'catch-up' || w.kind === 'plugin';
/** A turn annai started, with no line of the user's in it, by the kinds of its wakes (Agent.kinds). @param {string[]} kinds */
export const annais = (kinds) => kinds.some((kind) => byAnnai({ kind })) && !kinds.some((k) => ['user', 'heard'].includes(k));
/**
 * What a wake tells a model: its words, and that annai showed the user its reminder already, when it did (#remindWaiting, #keepWakes, admit's held copy), else
 * for a watch's wake with a reminder owed, that she says it now (SAY_IT; not Koe-down's wake, whose words name none). The one
 * composition of the note: Shiori's request, her wake's record, and a live session's line for it (LiveKoe.wake) all read it. @param {Wake} w
 */
export const told = (w) => (w.shown ? `${w.text} ${SHOWN}` : (w.kind === 'trigger' || w.kind === 'catch-up') && w.fallbacks?.some((r) => !r.cue) ? `${w.text} ${SAY_IT}` : w.text);
const SHOWN = /* en */ '(annai has already shown the user its reminder.)';
/** Any line of hers settles a reminder (§11.3): with the user's question in that turn, flash-lite passed it on in 0 of 21 runs, 22 of 24 with this (2026-12-09, small runs). */
const SAY_IT = /* en */ 'Say it to the user in this turn, in your own words, together with anything else you say.';
/** A reminder as its entry and a wake's record keep it. @param {Reminder} r */
export const reminderData = (r) => {
  const text = String(r?.text ?? '').trim();
  const prepared = r?.prepared && typeof r.prepared === 'object' ? { path: String(r.prepared.path ?? ''), title: String(r.prepared.title ?? '') } : null;
  return text ? { watch: String(r.watch ?? ''), text, ...(r.answer ? { answer: true } : {}), ...(r.plan ? { plan: r.plan } : {}), ...(prepared ? { prepared } : {}) } : null;
};
/**
 * annai's own line, said as written: a piece Shiori wrote ahead, or the line at a plan item's end (plan ahead, part 2, §3.4). The one rule for it: Halves.remind takes
 * it through #pieces (the cut, the told text), and Agent.remind says it only when sound may play. Any other reminder keeps today's rule (said with voice on).
 * @param {Reminder} r
 */
export const asWritten = (r) => Boolean(r.prepared) || r.plan?.event === 'ended';
/** Her calls that talk to the user and then listen or wait for them. */
const TALKS = ['speak', 'ask', 'wait'];
/** Behind a Koe who talks, Kokoro's calls that become notes to it: a card written after one of them goes before it. */
const NOTES = ['speak', 'ask', 'tell_koe'];

/** The card types running plugins add (spec §16.4). @param {import('../registry.js').Registry} registry @returns {any[]} */
const cardTypes = (registry) => registry.list('ui:card-type').filter((t) => typeof t?.type === 'string');
/** A link the screen draws (safeHref). @param {any} l */
const webLink = (l) => typeof l?.url === 'string' && safeHref(l.url) !== null;
/** A path under one of the roots, with no step out of it. @param {unknown} p @param {RegExp} root */
const inside = (p, root) => typeof p === 'string' && root.test(p) && !p.split('/').some((x) => x === '..' || x === '.');
/** Words: a string with something in it. @param {unknown} x @returns {x is string} */
const words = (x) => typeof x === 'string' && x.trim() !== '';
/** What a line's words arm: a no, on annai's list, at any time (declining is safe); nothing begun over her voice. @param {NonNullable<Pending['ask']>} ask @param {AskLine} l */
const askSaid = (ask, l) => (l.her || l.text === undefined ? null : ask.no(l.text));
/** What the user sent (Agent.send's), as the wake a turn takes; null: nothing in it. @param {string} text @param {NonNullable<Parameters<Agent['send']>[1]>} [o] @returns {Wake | null} */
export function lineOf(text, o = {}) {
  const photos = (o.photos ?? []).filter((x) => x && typeof x.path === 'string');
  const handed = (o.handed ?? []).filter((x) => x && typeof x.path === 'string');
  const typed = String(text ?? '').trim();
  const said = typed || (photos.length ? PHOTO_ONLY : handed.length ? FILES_ONLY : '');
  if (!said) return null;
  return {
    kind: 'user', text: said, ...(photos.length ? { photos } : {}), ...(o.claim ? { claim: o.claim } : {}), ...(o.chose && !o.claim ? { chose: true } : {}), ...(o.typed && typed ? { typed: true } : {}),
    ...(handed.length ? { handed } : {}), ...(handed.length && o.handover ? { handover: o.handover } : {}), ...lineIs(o), ...(o.sent ? { sent: o.sent } : {}),
  };
}
/** What a line's `msg.user` keeps of its held copy (holdLine): its id, which settles that copy, and the files that never came with it. @param {{ line?: string, coming?: number }} x */
const lineIs = (x) => ({ ...(x.line ? { line: x.line } : {}), ...(x.coming ? { coming: x.coming } : {}) });
/** What ends a wait, or a question, at once: a line of the user's, queued while she worked, which follows whole, its photos and files with it (#earlier). */
const EARLIER = Object.freeze({
  spoke: /* en */ 'Not listening for an answer: the user spoke while you were thinking; it follows.',
  wrote: /* en */ 'Not waiting for an answer: the user sent a message while you were thinking; it follows.',
  asked: /* en */ 'Your question is closed, its buttons too: what the user sent follows. If it answers your question, take it as the answer; otherwise ask again if it still matters.',
  askedSaid: /* en */ 'Your question is closed, its buttons too: what the user said follows, said before it could take their answer. If it answers your question, take it as the answer; otherwise ask again if it still matters.',
  // Her question never went up (a line of theirs was queued as she asked it): no one saw it, so these say it was not put, not that it was closed.
  unput: /* en */ 'Your question was not put, neither shown nor said: the user sent a message before it could be, so it has no buttons. What they sent follows. If it answers your question, take it as the answer; otherwise ask again if it still matters.',
  unputSaid: /* en */ 'Your question was not put, neither shown nor said: the user spoke before it could be, so it has no buttons. What they said follows. If it answers your question, take it as the answer; otherwise ask again if it still matters.',
});
/**
 * Typing a listen got, as the log and the model have it: plain, a claim ("This was for Shiori") or a tap that came as words. @param {Got} got @param {{ sent?: string }} line what its entry keeps of it (Agent.#lineAs)
 * @returns {{ data: Record<string, any>, said: string }}
 */
const typedAs = (got, line) => ({
  data: { ...line, ...(got.claim ? { claim: got.claim } : {}), ...(got.chose ? { chose: true } : {}) },
  /* en */ said: got.claim ? `${sentWords(line)}${claimLine(String(got.text))}` : `The user ${got.chose ? 'chose' : `wrote${inEnglish(String(got.text))}`}: ${sentWords(line)}${got.text}`,
});
/**
 * How much a card or a question holds, in characters: a title of two lines on a phone; a card's text, read at a glance (more belongs in a file);
 * a place's name or address; as many links or choices as ask has buttons, each a button's words; a URL every browser takes; a question read in one go.
 */
export const CAPS = Object.freeze({ title: 200, text: 4000, place: 200, buttons: 6, label: 100, url: 2000, question: 500 });
/** Text cut to n characters, its end marked. @param {string} x @param {number} n */
export const capped = (x, n) => (x.length > n ? `${x.slice(0, n - 1)}…` : x);
/** What a card shows, besides a plugin's kind. */
const PARTS = ['title', 'text', 'place', 'links', 'booking', 'image', 'choice'];

/**
 * A card as show takes it (spec §7.1, §16.4): refused if a plugin's kind of card isn't
 * running, its data isn't valid, or it shows nothing. Parts that don't qualify are left out; longer texts are cut.
 * @param {any} card @param {import('../registry.js').Registry} registry @returns {{ card: any } | { error: string }}
 */
function checkCard(card, registry) {
  /* en */
  if (!card || typeof card !== 'object' || Array.isArray(card)) return { error: 'Error: show needs a card.' };
  if (card.type !== undefined) {
    const types = cardTypes(registry);
    const type = types.find((t) => t.type === card.type);
    /* en */
    if (!type) return { error: `Error: there is no card type ${card.type}. Types: ${types.map((t) => t.type).join(', ') || 'none'}.` };
    const wrong = type.schema ? validate(type.schema, card.data ?? {}) : [];
    /* en */
    if (wrong.length) return { error: `Error: the ${type.type} card's data isn't valid: ${wrong.join('; ')}` };
  }
  const { type, data, title, text, place, links, image, booking, choice } = card;
  const where = place && typeof place === 'object' && words(place.name) ? {
    name: capped(place.name, CAPS.place), ...(words(place.address) ? { address: capped(place.address, CAPS.place) } : {}),
    ...(Number.isFinite(place.lat) && Number.isFinite(place.lng) ? { lat: place.lat, lng: place.lng } : {}),
  } : null;
  // A `"` with `}` or nothing after it is the end of her own call: a small model writes it on into the address, with what follows.
  const go = (Array.isArray(links) ? links : []).map((l) => (typeof l?.url === 'string' ? { ...l, url: l.url.replace(/^([^"]*)"(?:}.*)?$/s, '$1') } : l))
    .filter((l) => webLink(l) && l.url.length <= CAPS.url).slice(0, CAPS.buttons)
    .map((l) => ({ label: capped(words(l.label) ? l.label : l.url, CAPS.label), url: l.url }));
  const tap = (Array.isArray(choice) ? choice : []).filter((c) => words(c) && c.length <= CAPS.label).slice(0, CAPS.buttons);
  const shown = {
    ...(type !== undefined ? { type, ...(data !== undefined ? { data } : {}) } : {}),
    ...(words(title) ? { title: capped(title, CAPS.title) } : {}), ...(words(text) ? { text: capped(text, CAPS.text) } : {}), ...(where ? { place: where } : {}),
    ...(go.length ? { links: go } : {}), ...(inside(image, /^\/(trip|me)\//) ? { image } : {}), ...(inside(booking, /^\/trip\//) ? { booking } : {}), ...(tap.length ? { choice: tap } : {}),
  };
  /* en */
  if (type === undefined && !PARTS.some((k) => k in shown)) return { error: 'Error: the card has nothing to show: give it a title, text, a place, links, a booking, a photo or choices.' };
  return { card: shown };
}

/**
 * An ask as the ask tool takes it, else why not (a tap gives its options back as they are). @param {any} i
 * @returns {{ question: string, options: string[] } | { error: string }}
 */
export function checkAsk(i) {
  const options = Array.isArray(i?.options) ? i.options : [];
  if (!options.length || options.length > CAPS.buttons || options.some((/** @type {unknown} */ o) => !words(o) || o.length > CAPS.label)) {
    return { error: /* en */ `Error: ask needs options: a list of 1 to ${CAPS.buttons} short texts (${CAPS.label} characters at most), one per button.` };
  }
  /* en */
  if (!words(i.question) || i.question.length > CAPS.question) return { error: `Error: ask needs a question, of ${CAPS.question} characters at most.` };
  return { question: i.question, options };
}

export class Agent {
  scope = ME;
  /** @type {string | null} */
  trip = null;
  /** @type {State} */
  state = { name: 'sleeping', label: LABELS.sleeping };
  transcript = new Transcript();
  /** The conversation being opened, if any: screens wait for it before they read it. @type {Promise<void>} */
  opening = Promise.resolve();
  /** The conversation opened last owed an answer (a restart wake takes it up). */
  owed = false;
  /** @type {import('./context.js').Snapshot | null} */
  #snapshot = null;
  #warmth = new Warmth();
  /** @type {Wake[]} */
  #queue = [];
  #busy = false;
  /** The busy spell's controller: each turn sets its own (#turn), housekeeping, Summarize now and Start fresh theirs, and the spell's end clears it. #halt aborts it: a Stop (Undo's, Erase's and Start fresh's too), an open, or annai going out of view while her add-on's turn runs alone (away). #setState reads it, and the summary's signal is joined with it (compact). @type {AbortController | null} */
  #abort = null;
  /** @type {Pending | null} */
  #pending = null;
  /** @type {(() => void)[]} */
  #idle = [];
  /** @type {number[]} times of the wakes in the last hour that weren't the user's (spec §6.6) */
  #recentWakes = [];
  /** Wakes whose budgets are being checked: idle() waits for them. */
  #checking = 0;
  /** Housekeeping is due (spec §6.5): it waits for a pause. */
  #due = false;
  /** Start fresh holds this half still: no turn and no housekeeping starts until it lets go (holdStill). */
  #still = false;
  /** What waited in the queue as Start fresh began holding still. @type {Wake[]} */
  #before = [];
  /** Kokoro's notes for the user that the turn running owes (Koe's), taken: Start fresh shows them instead. @type {(() => Wake[]) | null} */
  #owing = null;
  /** The reminders the turn running still owes, taken (#remindWaiting). @type {(() => Reminder[]) | null} */
  #owedNow = null;
  /** The reminders the turn still owes, shown silently at a speak line cut while it is said, the turn going on (#say). @type {(() => void) | null} */
  #owedCut = null;
  /** Whether the turn running owes the user a note of Kokoro's it hasn't reached them with (Koe's). */
  #noteOwed = () => false;
  /** The model that answered this turn's last call, for Shiori's lines (null outside a turn's calls). @type {{ name: string, first: string | null, tried: boolean } | null} */
  #by = null;
  /** @type {any} the timer that runs warm housekeeping shortly before the cache expires */
  #timer = null;
  /** The prompt the last call sent, in tokens, as housekeeping counts it (replyPrompt): the answering call's own, or on opening the log's. */
  #lastPrompt = 0;
  /** @type {LoopTool[]} */
  #loopTools;
  /** The trip of the conversation being opened, or open: what the user is looking at. @type {string | null} */
  #target = null;
  /** This page's own mark on what it holds in memory (hold): both halves share it. */
  #page = '';
  /** The lines this page has let go (#unsaved), by their ids: a full phone refuses to let their held copies go too, so an open would take each up, and give its words back, again. @type {Set<string>} */
  #dropped = new Set();
  /** Opens asked for and not finished: no turn starts meanwhile. */
  #opens = 0;
  /** Counts opens: only the latest one does anything. */
  #generation = 0;
  /** Reminders and the other half's events written while a conversation was being opened, for it once open (#joinLate), and this half's own writes to the trip being opened again (#write). @type {{ e: any, r?: Resolved }[]} */
  #late = [];
  /** @type {(() => void)[]} waiting for the running turn or housekeeping to end */
  #free = [];
  /** The page is being left. */
  #leaving = false;
  /** The summary's controller, made as compact() starts: leaving the page, a tap on Shiori or another conversation opening cuts it. @type {AbortController | null} */
  #tidy = null;
  /** @type {PhotoCopies | null} */
  #photos = null;
  /** The wake whose photo couldn't be sent: its card already says it couldn't send the photo (one card a turn). */
  #photoCard = '';
  /** @type {Record<string, Set<(x: any) => void>>} */
  #on = { state: new Set(), event: new Set(), notice: new Set(), open: new Set(), clear: new Set(), unsaved: new Set() };
  /** Speaking and hearing (spec §10); null: no voice here. @type {import('../voice/voice.js').Voice | null} */
  voice = null;
  /** Where the user is and what they are doing, for the now block (spec §6.3): live mode's. @type {(() => { place?: string, activity?: string, passed?: Set<string> }) | null} */
  sense = null;
  /** Speech streaming in, by speak call (spec §10.1). @type {Map<string, import('../voice/speaker.js').Utterance>} */
  #utterances = new Map();
  /**
   * The listening window (spec §10.4), and whose it is: a tap's, her turn's, or the window after a turn that spoke and didn't sleep (what is heard goes through
   * the gate); each closes at its own end, set as it opens or as a tap claims it, or sooner (her turn's end, her speaking, a Stop). @type {Ear | null}
   */
  #ear = null;
  /** The last mark given (Ear.mark). */
  #marks = 0;
  /** Openings of the window, one at a time. @type {Promise<unknown>} */
  #earLock = Promise.resolve();
  /** Heard segments are handled one at a time, in order. @type {Promise<void>} */
  #hearing = Promise.resolve();
  /** Voice for the turn running now (spec §10.5). */
  #voiceNow = false;
  /** Heard while she worked and judged not meant for her: written at her next step. @type {Heard[]} */
  #chatter = [];
  /** A card said she can't hear: until a line is heard, her own listening doesn't say so again at every speak (a tap's does). */
  #toldDeaf = false;
  /** The user stopped her during this step: nothing more is said until she has listened. */
  #cut = false;
  /** This step ended her turn with no sleep (a silence or no way to listen, Koe's wait where Kokoro tells the user itself, SPOKE_MAX lines with nothing new): no window opens after it. */
  #wentToSleep = false;
  /** The speak whose words play as the reply streams in; a later speak in the reply plays after this one has listened. */
  #streaming = '';
  /** The model that answered last in this turn: it heard any audio sent (spec §10.3). @type {string | null} */
  #heardBy = null;
  /** The heard line being routed now: speak's and wait's end waits for it (#listenFor). @type {Promise<unknown> | null} */
  #routing = null;
  /** The device's clock and zone, which a simulation's (useClock) never replaces: budgets and other conversations are measured by them. @type {{ now: () => number, timeZone: () => string }} */
  #real;
  /** While a simulation's clock is in use, its own conversation: only that one is stamped in its time. @type {string | null} */
  #simScope = null;
  /** This turn speaks because the user asked to hear her, with voice mode off: it doesn't listen (spec §10.5, §6.2). */
  #aloudOnly = false;
  #afterOpening = false;
  /** Write-downs that failed, by segment id (WRITE_TRIES). @type {Map<string, number>} */
  #writeTries = new Map();
  /** @type {Half} */
  #half = ONE;
  /** The last entry its transcript took. */
  #seen = 0;
  /** During a model call the other half's events wait in the inbox, so the call's own turn goes first. */
  #calling = false;
  /** @type {{ e: any, r: Resolved }[]} */
  #inbox = [];
  /** The other half tidied up during a model call: read the conversation again after its turn. */
  #rereadDue = false;
  /** The seq of its last model turn taken. */
  #lastTurn = 0;
  /** The log's last entry as its turn last took lines from the queue (join): an error that ends the turn says it (#marked). 0: no turn since the open. */
  #taken = 0;
  /** @type {AbortController | null} cuts the model call running now, not the turn */
  #callCut = null;
  /** Her turn's call, or a reader's or transcription's for it, is sending a photo's, a PDF's or a recording's bytes, as their sending events say: the sign says Sending… meanwhile. Each send ends with its own off, so nothing here clears it. */
  #up = false;
  /** Her turn's call waits out a provider's per-minute limit, as its wait events say: the sign says the wait meanwhile. The wait's own off clears it. @type {{ ms: number } | null} */
  #rate = null;
  /** A note cut her own line: speak says so, and doesn't listen. */
  #noteCut = false;
  /** A turn runs. */
  #turning = false;
  /** Whether the half might use the voice when its turn's voice was last worked out. */
  #mayVoice = true;
  /** The hand-over the turn running took (its wakes' newest), which every tool call of the turn carries (ToolCall.handover). @type {string | null} */
  #handover = null;
  /** Every hand-over the turn running took, oldest first (ToolCall.handovers). @type {string[]} */
  #handovers = [];
  /**
   * What the running turn did (Half.ended). until: when the window after she spoke ends (#say sets it from her last sound; a line heard in that window
   * carries it in, Wake.window), else 0: no later turn's wait runs on to it (#listenFor). answeredAt: how often she had reached the user when they last answered her question, or typed into her wait or
   * the listening after her line; that line is owed a reply while she hasn't reached them since (#answerAsk, #answer). toldAt: how many of its wakes it had taken as it last told the other half (untold, and the recap's answer).
   */
  #facts = { finalText: '', told: false, slept: false, closed: false, spoke: false, aloud: false, until: 0, wrote: false, answeredAt: /** @type {number | null} */ (null), kinds: /** @type {string[]} */ ([]), toldAt: 0 };
  /** The user stopped the running turn (a tap, or the sign's Stop), not annai opening another conversation. */
  #userStop = false;
  /** The user's stops so far (stop(), interrupt()): a microphone open asked before one opens nothing (#openEar). */
  #stops = 0;
  /** The turn running was cut by opening another conversation: the one left is told. */
  #cutByOpen = false;
  /** ...while it waited on the user: their next line answers it. Any open of the turn's unwind may say so (two quick taps). */
  #cutWaiting = false;
  /** ...while she was still saying her line (#saying): the user didn't hear it in full. */
  #cutSaying = false;
  /** ...by the user choosing to carry on in another trip on annai's card (open_trip's Open): they carry on there, so it is let go. */
  #cutMoved = false;
  /**
   * Conversations this page left owing because another one was opened: 'cut', a turn an open cut and takes up; 'closed', a wake written in
   * while it was closed. Opening one again says that cause; one this page didn't leave owing was left by a page before it, so annai restarted
   * since. @type {Map<string, 'cut' | 'closed'>}
   */
  #leftOwing = new Map();
  /** The call running: whether it is her reply's last but sleep, and talks to the user (speak, ask, wait: saying or listening). Not last where a failed call holds her turn: an open then pauses it, and she reads the error on return. */
  #running = /** @type {{ last: boolean, talks: boolean } | null} */ (null);
  /** Her question was put to the user in the reply running and waited on (ask): what it gives back is the user's answer, which a sleep in that reply doesn't end the turn on. */
  #asked = false;
  /** The `ask` tool's call id while its question is out (being said, listened for, or waiting for its buttons); `asking` reads it, so Undo and Erase end a question being said too. @type {string | null} */
  #askRun = null;
  /** The turn was started by annai alone (#steps), and no line or act of the user's was written during it (#log). */
  #annais = false;
  #userIn = false;
  /** The turn running is her add-on's alone, nothing joined since (away). */
  #addOn = false;
  /** The page went out of view during it: let go (#lettingGo). */
  #cutAway = false;
  /**
   * Counts what of hers reached the user (speak, show, ask, a reply shown as written; never annai's own card, nor a cut line): what was owed before it is settled.
   * A line counts as it is written; one a Stop or an open cuts no longer does (#takeBack); one a tap, voice going off or a note's cut-in cuts still does, and #say shows
   * the reminders it owed (#owedCut).
   */
  #reached = 0;
  /** The call whose line she is saying now (speak, or ask aloud), until it is said to the end or cut. @type {string | null} */
  #saying = null;
  /** The typing box holds text (the dock says so): a turn of theirs waits for them (GATHER). */
  #typing = false;
  /** Ends #typing GATHER.typing after the last keystroke. @type {any} */
  #typingTimer = null;
  /** The camera's photos being made (one quick photo after another: each lets go only of itself), and their timer. @type {any} */
  #photoTimer = null;
  #coming = 0;
  /** Wakes a turn waiting for the user to look again. @type {(() => void) | null} */
  #poke = null;
  /** A turn is gathering the user's messages (GATHER): it hasn't started. */
  #gathering = false;
  /** The microphone hears the user now: from speech starting until its segment comes, or it wasn't speech (GATHER). */
  #speaking = false;
  /** The speech going on, as it began, until it ends (a click, or its segment). @type {Began | null} */
  #start = null;
  /** The role's list as the last turn found it: the warm model goes first only while the user hasn't changed it. @type {string | null} */
  #order = null;
  /**
   * The readings kept in the open conversation's log (`reading` entries), by the hash of what was read: told in words (for any model) and drawn as
   * pages (for one that sees photos); and the PDFs of a request every model of this half refused (`pdf.refused`, its own, those after the conversation's
   * last summary or fresh start), with the models' words (#visible); and the PDFs of its marks a summary or fresh start ended (`earlier`), which go whole
   * again; a request holding only them whole skips the too-long housekeeping before the test (#steps). Loaded after the last entry read, so what the other half kept arrives at the next call.
   * @type {{ scope: string, through: number, map: Map<string, { told?: KeptReading, pages?: KeptReading, newest?: 'told' | 'pages' }>, refused: Map<string, string>, earlier: Set<string> }}
   */
  #kept = { scope: '', through: 0, map: new Map(), refused: new Map(), earlier: new Set() };
  /** The last entry a request read whose reply then reached the user: notes up to it were answered (Koe's). */
  #reachedTo = { scope: '', to: 0 };

  /**
   * @param {{ store: import('../types.js').Store, ws: import('../workspace.js').Workspace, llm: any, registry: import('../registry.js').Registry,
   *   now?: () => number, online?: () => boolean, timeZone?: () => string, fetch?: (url: string, init?: RequestInit) => Promise<Response>, secondMs?: number,
   *   codec?: ConstructorParameters<typeof PhotoCopies>[0]['codec'], voice?: import('../voice/voice.js').Voice | null,
   *   timers?: { set: (fn: () => void, ms: number) => any, clear: (handle: any) => void }, half?: Half }} c
   */
  constructor({ store, ws, llm, registry, codec, voice, half = ONE, now = Date.now, online = () => globalThis.navigator?.onLine !== false, timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone, fetch: get, secondMs = 1000,
    timers = { set: (/** @type {() => void} */ fn, /** @type {number} */ ms) => /** @type {any} */ (setTimeout(fn, ms)), clear: (/** @type {any} */ h) => clearTimeout(h) } }) {
    this.store = store;
    this.ws = ws;
    /** @type {any} the llm service: call(), config(), decide() */
    this.llm = llm;
    this.registry = registry;
    this.now = now;
    this.online = online;
    this.timeZone = timeZone;
    this.#real = { now, timeZone };
    this.secondMs = secondMs;
    /** How housekeeping waits for the cache (tests pass their own). */
    this.timers = timers;
    this.get = get ?? ((/** @type {string} */ url, /** @type {RequestInit | undefined} */ init) => fetch(url, init));
    /** The browser's photo codec: request copies and crops (spec §4.8). Without one, photos go as they are. */
    this.codec = codec ?? null;
    // Read for the conversation a copy is for (reach.js): one made for another trip is made again.
    this.#photos = codec ? new PhotoCopies({ codec, read: (hash, scope) => blobBytes(this.store, scope ?? this.scope, hash, { via: /* en */ 'a request copy' }) }) : null;
    this.#half = half;
    this.#page = half.page ?? newId('p');
    this.transcript = new Transcript({ half: this.#rules(), nonce: half.nonce });
    this.#loopTools = this.#talkTools();
    this.voice = voice ?? null;
    // The mode read as annai starts is no change: only changes are logged (spec §4.5).
    this.voice?.onChange((m, first) => { if (!first) this.#voiceChanged(m); });
    // Sound stuck under an open window: its microphone runs on the closed context, so it closes (dictation doesn't use that context).
    this.voice?.onSound((stuck) => { if (stuck && this.#ear && this.#ear.session?.kind !== 'dictation') this.#earFailed(Object.assign(new Error(/* en */ 'Sound got stuck.'), { stuck: true })); });
    if (!online()) this.state = { name: 'offline', label: LABELS.offline };
    // The connection coming and going: the dock says so at once, not only when a turn ends.
    for (const type of ['online', 'offline']) globalThis.addEventListener?.(type, () => this.#connection());
  }

  /** The languages setting (phase 2), the browser's language where none is chosen. */
  async #languages() {
    return languageSettings(await readAppSettings(this.ws), this.voice?.locale);
  }

  /** While she rests, her state follows the connection (spec §16.3). */
  #connection() {
    if (!this.#busy && (this.state.name === 'sleeping' || this.state.name === 'offline')) this.#setState(this.online() ? 'sleeping' : 'offline');
  }

  #rules() {
    return this.#half.rules?.() ?? this.#half.name;
  }

  /** @param {string} scope @param {{ before?: number }} [o] */
  #load(scope, o = {}) {
    return Transcript.load(this.store, scope, { ...o, half: this.#rules(), nonce: this.#half.nonce });
  }

  /** @param {string} type */
  #mark(type) {
    return this.#half.mark?.(type) ?? {};
  }

  /** A tapped answer is marked chosen for the other half; one half's log is as it was. */
  #chose() {
    return this.#rules() === 'one' ? {} : { chose: true };
  }

  /**
   * The photo limits of every model of the half's list and Main's that takes photos (for Koe, its Realtime list's too), the stricter of
   * each (spec §9.2): any of them may answer after a fallback, so what is sent fits them all.
   */
  async #mainImages() {
    const cfg = await this.llm.config();
    /** @type {import('./refusals.js').Learned} */
    let images = {};
    // Koe's copies of the user's photos are Kokoro's too, and a live session's (live.js send), whose model may be any in Koe's Realtime list.
    const role = this.#half.role;
    for (const id of [...candidates(cfg, role), ...(role === 'main' ? [] : [...candidates(cfg, 'main'), ...candidates(cfg, KOE_REALTIME)])]) {
      const m = cfg.models[id] ? modelOf(cfg.models[id]) : null;
      if (m?.input?.includes('image')) images = stricter(images, m.images ?? {});
    }
    return images;
  }

  /**
   * What photos sent now must fit: the stricter of the request settings and the main models' limits (spec §4.8, §9.2), and, when a model
   * this half's turn may call sees no photos, of every reader role's model that sees them (reading.js readerRoles), as any of those may be
   * sent the photo, or a PDF's pages, as made here for that model. Each as its record states it (the description's, what a refusal taught).
   */
  async #limits() {
    const cfg = await this.llm.config();
    let images = await this.#mainImages();
    const role = this.#half.role;
    const sees = (/** @type {string} */ id) => Boolean(cfg.models[id] && modelOf(cfg.models[id]).input?.includes('image'));
    if (![...chatCandidates(cfg, role), ...(role === 'main' ? [] : chatCandidates(cfg, 'main'))].every(sees)) {
      for (const id of readerRoles(cfg, this.#half.name).flatMap((r) => chatCandidates(cfg, r)).filter(sees)) {
        images = stricter(images, modelOf(cfg.models[id]).images ?? {});
      }
    }
    return requestLimits(photoSettings(await readAppSettings(this.ws)).request, images);
  }

  /**
   * A request copy of a stored photo, or a crop of it (spec §4.8), read for the conversation it is sent in (reach.js).
   * @param {import('../request-photos.js').Source} source @param {import('../request-photos.js').Crop | undefined} crop @param {string} scope
   */
  async #copy(source, crop, scope) {
    if (!this.#photos) return { hash: source.hash, mediaType: source.type, width: source.width ?? null, height: source.height ?? null, made: false };
    return this.#photos.copy(source, await this.#limits(), crop, scope);
  }

  /**
   * A picture that is no photo of theirs as a request sends it: as it is within the limits a photo's copy has (#limits), else a copy under them by the same
   * encoder; null for one this browser can't make. @template {{ type: string, width?: number, height?: number, bytes: Uint8Array }} P
   * @param {P} p @returns {Promise<P | { type: string, width: number, height: number, bytes: Uint8Array } | null>}
   */
  async #sized(p) {
    const limits = await this.#limits();
    if (!this.codec || fits({ type: p.type, width: p.width, height: p.height, size: p.bytes.length }, limits)) return p;
    const { formats, quality, maxEdge, maxBytes } = limits;
    return this.codec.encode(new Blob([/** @type {BlobPart} */ (p.bytes)], { type: p.type }), { formats, quality, maxEdge, maxBytes, maxPixels: MAX_CANVAS_PIXELS }).catch(() => null);
  }

  /**
   * A PDF's page picture as a request sends it (spec §7.2, #sized), so its 1600 px stay unless its bytes need fewer. A copy this browser can't make (a phone out of canvas
   * memory) leaves the page as drawn: larger, and the plugin's JPEG, so read by a model that takes that and refused by one that doesn't
   * (the next reader is asked). @param {import('../pdf-pages.js').PageImage} page
   */
  async #pageCopy(page) {
    return (await this.#sized(page)) ?? page;
  }

  /**
   * A tool's result with its pictures at a photo's size (spec §4.8, #sized), whichever tool brought them: a web page's or a server's comes as it was made, of any size and format. One of
   * read's is such a copy already. A file a tool kept stays whole; one no copy can be made of (a drawing in SVG) is left out, in words, since every model would refuse it, in this turn and the next.
   * Where the copy has fewer dots she reads its two sizes, as for a photo of theirs, and for one kept as a file that a region of it shows more.
   * @param {import('./tools.js').ToolOutput} output @param {string} scope
   */
  async #pictures(output, scope) {
    if (!output.images) return output;
    const images = [];
    /** @type {string[]} */
    const sized = [];
    for (const m of output.images) {
      const bytes = m.data ? fromBase64(m.data) : await blobBytes(this.store, scope, m.hash ?? '');
      if (!bytes) {
        images.push(m); // gone since: #described and the log say so
        continue;
      }
      const meta = readPhotoMeta(bytes);
      const p = { type: meta.type ?? m.mediaType, ...displaySize(meta), bytes };
      const copy = await this.#sized(p);
      const { hash, data, ...rest } = m;
      if (copy === p) images.push({ ...m, mediaType: p.type });
      else if (copy) {
        images.push({ ...rest, mediaType: copy.type, data: toBase64(copy.bytes) });
        const sent = { ...copy, made: true };
        // A copy made for its format alone lost no dots (or its size isn't known): nothing to say, and a region would show no more.
        /* en */ if (copy.width && copy.width < (p.width ?? 0)) sized.push(m.path ? `\n(${photoLine(m.path, p, sent)}: read it with a region for a closer look.)` : `\n(A picture that came with it: ${sizeLine(p, sent)}.)`);
      }
    }
    const lost = output.images.length - images.length;
    /* en */
    const said = !lost ? '' : `\n(${lost === 1 ? 'A picture that came with it is one' : `${lost} pictures that came with it are ones`} annai can't read, so ${lost === 1 ? 'it was' : 'they were'} left out.)`;
    return { ...output, content: `${output.content}${sized.join('')}${said}`, images };
  }

  /** open: another conversation was opened ({ trip, scope }), for live mode to follow (spec §11); clear: a card's key, to take down; unsaved: typed words no write kept ({ words, error }: #unsaved). @param {'state' | 'event' | 'notice' | 'open' | 'clear' | 'unsaved'} kind @param {(x: any) => void} fn */
  on(kind, fn) {
    this.#on[kind].add(fn);
    return () => this.#on[kind].delete(fn);
  }

  /** Erase: what it keeps in memory of the conversations' files goes. */
  forgetTold() {
    this.#kept = { scope: '', through: 0, map: new Map(), refused: new Map(), earlier: new Set() };
  }

  /** An import replaced "me": the turn's next step, or the next wake, takes a fresh snapshot (the files keep the backup's authors, which a warm one follows only when they are the user's). */
  forgetSnapshot() {
    this.#snapshot = null;
  }

  /**
   * The user's Try again after a turn that failed, or that said nothing to them: her turn again, answering their last message, with when that was sent once it is
   * long ago. @param {string} [scope] the card's conversation
   */
  tryAgain(scope = this.scope) {
    const when = scope === this.scope ? this.#whenSent(this.transcript.sentAt, scope) : '';
    this.wake({ kind: 'cue', text: when ? `${AGAIN}.${when}` : AGAIN, again: true, scope });
  }

  /**
   * A system card, with any key annai keeps blanked from what it says (spec §9.9). Its title is annai's own words, and so are a reminder's (own),
   * which are Shiori's or the plan's (no stored key is put in her context; one the traveller types reaches it as typed): they show as they are when the keys can't be read.
   * @param {Notice} n @param {{ own?: boolean }} [o]
   */
  async #notice(n, o) {
    this.#emit('notice', await this.#card(n, o));
  }

  /** The card as the user sees it: #notice's blanking, made once for a text that is also said (remind). @param {Notice} n @param {{ own?: boolean }} [o] @returns {Promise<Notice>} */
  async #card(n, { own = false } = {}) {
    return { ...n, title: await shownWithoutSecrets(this.store, n.title, { own: true }), body: await shownWithoutSecrets(this.store, n.body, { own }) };
  }

  /** @param {'state' | 'event' | 'notice' | 'open' | 'clear' | 'unsaved'} kind @param {any} x */
  #emit(kind, x) {
    for (const fn of this.#on[kind]) {
      try {
        fn(x);
      } catch (e) {
        console.warn(/* en */ 'a listener failed', e);
      }
    }
  }

  /** While a tap's microphone opens or is open (#tapping, owner 'tap'), the dock shows it: "One moment…" until it can hear, then Listening, Hearing you while they speak. @returns {StateName | null} */
  #tapLook() {
    if (!this.#tapping && this.#ear?.owner !== 'tap') return null;
    return !this.#ear?.session ? 'opening' : this.#speaking ? 'hearing' : 'listening';
  }

  /**
   * The dock's state. Thinking or away is her turn's work, kept (#work) for the sign's words (State.work); a tap's microphone shows instead (#tapLook), and the
   * sign keeps her work (spec §10.4, §16.3).
   * @param {StateName} name @param {{ detail?: string, wait?: 'ask' | 'wait' }} [o] detail: what she is away doing; wait: what a waiting waits for
   */
  #setState(name, { detail, wait } = {}) {
    if (name === 'thinking' || name === 'away') {
      // One rule for a stopped spell: once the Stop has taken her work off the dock, nothing of the spell winding down puts it back (a tidy-up, a task's
      // finally, a tap's open that fails); the dock shows the microphone while one is open (Listening, Hearing you while they speak: a tap made in the
      // wind-down, and the lines said into it), else the Stop's sleeping.
      const stopped = this.#abort?.signal.aborted && !this.state.work;
      if (this.#busy && !stopped) this.#work = { name, ...(name === 'away' && detail ? { detail } : {}) };
      const tap = this.#tapLook();
      if (tap) name = tap;
      else if (stopped) name = this.#ear?.session ? (this.#speaking ? 'hearing' : 'listening') : this.online() ? 'sleeping' : 'offline';
    }
    // Thinking or away shows her work even while her turn waits on something (a verdict, after her listening closed): the dock looks busy, so the sign
    // and its Stop show. Her listening for what her turn waits on (her question's answer) shows no work words: the Stop shows alone there.
    // Not beside a tap's microphone once the turn is stopped (the Stop, an open): its wind-down is no work of hers.
    const work = this.#busy && (name === 'thinking' || name === 'away' || (!this.#pending && !this.#abort?.signal.aborted && SHOWS_WORK.has(name))) ? this.#work ?? { name: /** @type {const} */ ('thinking') } : null;
    const up = work?.name === 'thinking' && this.#up;
    const rate = work?.name === 'thinking' && !up ? this.#rate : null;
    const label = name === 'waiting' && wait === 'wait' ? t`Your turn` : LABELS[name];
    const shown = work?.detail ?? (name === 'away' ? detail : undefined);
    this.state = {
      name, label, ...(work ? { work: workWords(work, up, rate) } : {}), ...(shown ? { detail: shown } : {}), ...(wait ? { wait } : {}),
      ...(up ? { sending: /** @type {const} */ (true) } : {}), ...(rate ? { rate } : {}),
    };
    this.#emit('state', this.state);
    this.poke(); // a turn waiting while the user speaks looks again
  }

  /** Her turn's work, while it runs (#setState): the sign's words come from it. Cleared at each turn's start and at her busy spell's end (#rest). @type {{ name: 'thinking' | 'away', detail?: string } | null} */
  #work = null;

  /** The dock back on her work, once what showed over it is over (a tap's listening, a line heard while she works); she is busy. */
  #rework() {
    this.#setState(this.#work?.name ?? 'thinking', { detail: this.#work?.detail });
  }

  /** The sign's words again, where they show: Sending… or a per-minute wait began or ended. */
  #redraw() {
    const s = this.state;
    if (s.work !== undefined) this.#setState(s.name, { detail: s.detail, wait: s.wait });
  }

  /** The model that answered this turn's last call, for the lines it writes (null outside a turn's calls). */
  get by() {
    return this.#by;
  }

  /** @param {LoopTool[]} tools Self tools (spec §7.2), offered after the talk tools */
  addLoopTools(tools) {
    this.#loopTools = [...this.#loopTools, ...tools];
  }

  /** @returns {Promise<AgentSettings>} */
  async settings() {
    const s = (await readAppSettings(this.ws)).shiori ?? {};
    return {
      personality: s.personality ?? 'shiori', cacheTtl: wantedTtl(s.cacheTtl), askBeforeTuning: Boolean(s.askBeforeTuning),
      budgets: s.budgets ?? {}, compaction: { threshold: s.compaction?.threshold ?? 0.7 }, // a stored maxRequestMiB (Largest request, until 2026-11-26) is read as nothing
    };
  }

  /** The trip of the conversation being opened, or open (trip and scope change only once it is read). */
  get target() {
    return this.#target;
  }

  /**
   * Opens the conversation of a trip (or of "me" when none is open), stopping any turn at once, and closing the microphone: a line still being said or
   * judged in it is let go (#route). Opens run one after another and only the latest
   * counts; until it is done no turn starts, so what the user types goes to the conversation being opened. A crash's open tool calls get results (spec §6.7).
   * @param {string | null} trip
   * @param {{ quiet?: boolean, moved?: boolean }} [o] quiet: the conversation is being removed, so it is not told that she will pick it up;
   *   moved: the user chose to carry on in this trip on annai's card (open_trip), so the turn it cuts is let go, not owed where it was
   */
  open(trip, o = {}) {
    // Waiting on the user: her reply's last call but sleep says something to them or listens, or annai's card waits (whatever follows it).
    // Read before the ear closes and the halt answers it; "Let me check." listening before a search still has work to do.
    const waiting = Boolean(this.#pending?.ask || (this.#running?.last && (this.#running.talks || this.#pending)));
    this.#closeEar();
    this.voice?.speaker.stop();
    this.#target = trip;
    this.#opens++;
    this.poke(); // a turn still gathering the user's messages doesn't start
    const generation = ++this.#generation;
    if (this.#turning && trip !== this.trip && !o.quiet) {
      this.#cutByOpen = true;
      this.#cutWaiting ||= waiting;
      this.#cutMoved ||= Boolean(o.moved);
    }
    if (this.#busy) this.#halt();
    this.#clearTimer();
    this.opening = this.opening.catch(() => {}).then(() => this.#open(trip, generation)).catch(async (e) => {
      if (generation === this.#generation) {
        this.#target = this.trip; // it stays the one open, so opening it is asked for again
        this.#closeEar(); // a microphone made meanwhile (a tap's) was for the one that failed
        await this.#keepElsewhere(this.scope).catch((e) => this.#notSaved(e)); // else idle() waits on lines typed meanwhile; this catch is for a bug
      }
      throw e;
    }).finally(() => {
      this.#opens--;
      if (!this.#opens) this.#drain();
    });
    return this.opening;
  }

  /** @param {string | null} trip @param {number} generation */
  async #open(trip, generation) {
    if (generation !== this.#generation) return;
    await this.#whenFree();
    const scope = trip ?? ME;
    const transcript = await this.#load(scope);
    if (generation !== this.#generation) return;
    // A cut turn's calls get their results (spec §6.7). A phone that refuses the write opens it all the same, told: its next turn's start gives them (#turn).
    const repaired = transcript.open().length;
    await repair(this.store, scope, transcript, this.#mark('tool.result')).catch((e) => this.#notSaved(e));
    if (generation !== this.#generation) return;
    await this.#keepElsewhere(scope);
    if (generation !== this.#generation) return;
    // Something owed when it opens: a restart wake, unless the other half takes it up (Half.restart, asked first: Koe's open waits for Kokoro's, so her reading has
    // what annai shows below). A turn annai was killed in is taken up whatever its transcript says (Koe's only by it: one that waited for an answer annai now shows is
    // over), unless it is her add-on's alone (Transcript.fleeting): what ran then isn't known (a line cut in its playback, a call after it that never
    // ran). With nothing open, nothing: `me` takes no more turns (timeline stage 7), so a removal or a failed start never queues a restart there.
    const owed = scope !== ME && (await (this.#half.restart?.() ?? true)) && Boolean((repaired && this.#half.name !== 'koe') || transcript.unanswered) && !transcript.fleeting;
    if (generation !== this.#generation) return;
    // What the log still owes the traveller (a reminder nothing settled: its turn was cut, the page was left as it ended, or it died holding it; an answer of
    // Kokoro's Koe never said, silently) is shown now, in any scope, whatever the transcript says of the turn; what this page still holds is its own to say (hold). Kokoro's half shows it, not Koe's; a
    // restart either queues says so (SHOWN) of a reminder, not of an answer, and carries none.
    const owes = transcript.owedReminders.filter((r) => r.held !== this.#page);
    const showing = owes.some((r) => !r.answer);
    if (owes.length && this.#half.name !== 'koe') {
      for (const r of owes) await this.remind([r], scope, { unsaid: true, silent: r.answer });
      if (generation !== this.#generation) return;
    }
    this.trip = trip;
    this.scope = scope;
    this.transcript = transcript;
    this.#seen = transcript.through;
    this.#inbox = [];
    this.#lastTurn = this.#taken = 0; // seqs are each conversation's own
    for (const l of this.#late.splice(0)) this.#joinLate(l.e, l.r);
    this.#snapshot = null;
    // The last conversation's housekeeping stays with it: it is checked again at its next turn, from this one's own log.
    this.#due = false;
    this.#lastPrompt = transcript.lastCall?.prompt ?? 0;
    this.#clearTimer();
    this.owed = owed;
    // Why it was left is kept until an open takes something up: Koe, standing down for Kokoro, may take up its own line at a later one.
    const left = this.#leftOwing.get(scope);
    if (owed) this.#leftOwing.delete(scope);
    if (owed) {
      // When the user's line she takes up was sent, once that is long ago: "in 20 minutes" counts from then.
      const when = this.#whenSent(transcript.sentAt, scope);
      // Only the cause annai knows, and nothing for her to tell the user: told "annai restarted, or another one was opened", she told them the app restarted.
      /* en */
      const quiet = 'Don\'t explain the interruption to the user beyond, at most, "we got cut off".';
      /* en */
      const text = repaired ? `annai restarted while you were working, so your unfinished tool calls were stopped. ${quiet}`
        : transcript.waiting === 'turn' ? `${left ? 'Another conversation was opened' : 'annai restarted'} in the middle of your turn: your tool calls had come back, and you had not gone on yet. ${quiet}`
          : left === 'closed' && transcript.waiting === 'wake' ? "You haven't answered this yet: it came while this conversation was closed."
            : left ? `Another conversation was opened before you answered. ${quiet}`
              : transcript.waiting === 'wake' ? `You haven't answered this yet: it came before annai restarted. ${quiet}`
                : `annai restarted before you answered. ${quiet}`;
      // A hand-over still owed is the restart turn's, so what she does with it can be undone (the page closed before she was done).
      this.#queue.push({ kind: 'restart', text: text + when, scope, at: Date.now(), ...(showing ? { shown: true } : {}), ...(transcript.handover ? { handover: transcript.handover } : {}) }); // it runs once the open is done
    }
    // What the user sent, or files added, to a page that died before a turn took it (holdLine): queued as it was sent, with the time they sent it. Kokoro's half takes it, as it does
    // the restart.
    if (this.#half.name !== 'koe') for (const x of transcript.heldLines.values()) if (x && x.page !== this.#page && !this.#dropped.has(String(x.wake.line)) && !this.#queue.some((w) => w.line === x.wake.line)) {
      this.#queue.push({ ...x.wake, sent: x.at, scope, at: Date.now() });
    }
    this.#emit('open', { trip, scope });
  }

  /**
   * Wakes still queued for another conversation than the one opening (typed there before the user
   * left it) are written into it, so nothing is lost: it catches up when it is opened again.
   * @param {string} scope
   */
  async #keepElsewhere(scope) {
    await this.#keepWakes((w) => w.scope !== scope);
  }

  /**
   * Writes the queued wakes it picks into their conversations' logs, each's reminders said first, and takes them out of the queue. A conversation whose
   * write is refused has its wakes told and dropped, as #keepFor drops one (#notSaved; typed lines go back: #unsaved): nothing waits in memory, so no
   * open fails for it. Never rejects for a write. @param {(w: Wake) => boolean} which
   */
  async #keepWakes(which) {
    const elsewhere = this.#queue.filter(which);
    for (const s of new Set(elsewhere.map((w) => /** @type {string} */ (w.scope)))) {
      const those = elsewhere.filter((w) => w.scope === s);
      // A recap in a record of its own: Koe's of it has no mark (#keptIn), and what waited beside it, a file say, keeps hers.
      for (const recap of [false, true]) await this.#keepIn(s, those.filter((w) => (w.kind === 'recap') === recap), true);
      this.#queue = this.#queue.filter((w) => !those.includes(w));
    }
  }

  /**
   * Writes wakes into a conversation that isn't open (#keepWakes, #keepFor). A reminder among them is shown now, as one firing for a conversation that
   * isn't open is (live.js), taken off its wake first, which says so; its entry settles what was held. A fleeting wake is let go. Never rejects for a write.
   * @param {string} scope @param {Wake[]} wakes @param {boolean} [queued] they waited in this half's queue, so they are marked as its turn would have marked them (#keptIn)
   */
  async #keepIn(scope, wakes, queued = false) {
    const owed = wakes.flatMap((w) => w.fallbacks ?? []);
    for (const w of wakes) if (w.fallbacks?.length) Object.assign(w, { fallbacks: [], shown: true });
    if (owed.length) await this.remind(owed, scope);
    wakes = wakes.filter((w) => !w.fleeting);
    if (!wakes.length) return;
    await this.#logWakes(wakes, newId('w'), false, { log: this.#keptIn(scope, queued), trip: scope === ME ? null : scope }).then(() => this.leftClosed(scope), (e) => this.#notSaved(e));
  }

  /**
   * A wake was written into a conversation that isn't open: unless an open cut its turn (that is said), it came while it was closed. Koe's half says so to
   * Kokoro's too (Half.kept): else she is told annai restarted, of a line Koe still held. @param {string} scope
   */
  leftClosed(scope) {
    if (!this.#leftOwing.has(scope)) this.#leftOwing.set(scope, 'closed');
    this.#half.kept?.(scope);
  }

  /**
   * A writer for a conversation that isn't open, whose lines are heard like the open one's. Wake records keep their half's mark, as one written in its turn
   * does: unmarked, Kokoro reads Koe's as hers, and the chat draws hers beside Koe's. What comes for Kokoro with the conversation closed has none, as Koe never
   * got it; nor has Koe's of a recap: asked aloud, it was given to Koe alone (Halves.wake), so Kokoro can take it from there. @param {string} scope @param {boolean} queued
   */
  #keptIn(scope, queued) {
    return async (/** @type {any} */ ev) => {
      const marked = ev.type === 'wake' && (this.#half.name === 'koe' ? !ev.data.reasons.some((/** @type {any} */ r) => r.kind === 'recap') : queued);
      const mark = marked ? this.#mark(ev.type) : {};
      const stored = await record(this.store, scope, { now: this.#stamp(scope), ...ev, data: { ...ev.data, ...mark } });
      this.#emit('event', stored);
      return stored;
    };
  }

  /** Writes a wake into a conversation that isn't open, its reminders shown first, and says so if it can't (#keepIn). idle() waits for it, and so can the caller. @param {string} scope @param {Wake} w */
  #keepFor(scope, w) {
    this.#checking++;
    return this.#keepIn(scope, [{ ...w, scope }])
      .finally(() => {
        this.#checking--;
        this.#settle();
      });
  }

  /** Settles when no turn or housekeeping is running (queued wakes may wait). */
  #whenFree() {
    if (!this.#busy) return Promise.resolve();
    return new Promise((resolve) => { this.#free.push(() => resolve(undefined)); });
  }

  /** After a turn or housekeeping: tells whoever waits for it to end, and for everything to be done. */
  #settle() {
    if (this.#busy) return;
    for (const fn of this.#free.splice(0)) fn();
    if (!this.#queue.length && !this.#checking) for (const fn of this.#idle.splice(0)) fn();
  }

  #clearTimer() {
    if (this.#timer !== null) this.timers.clear(this.#timer);
    this.#timer = null;
  }

  /**
   * Her turn waits on an answer that may never come, which only a tap or typing gives now (byHand), or a wake came while it does: annai shows the reminders
   * now, said as its own are, as at a cut: those queued for this conversation and those her turn owes.
   */
  #remindWaiting() {
    const p = this.#pending;
    if (!p?.byHand) return;
    // A cue stays on its wake (it's hers), but annai's card may wait for ever: behind it, a place alert is said too (the user's pick, 2026-11-12).
    const owed = (/** @type {Reminder} */ r) => !r.cue || Boolean(p.ask);
    const list = [...(this.#owedNow?.() ?? []), ...this.#takeQueued(owed)];
    if (list.length) this.#remindCounted(list, this.scope, { waiting: true });
  }

  /**
   * The reminders of the wakes queued for this conversation that `owed` picks, taken: the wakes stay queued without them, and say annai showed them
   * (a reminder is shown once). @param {(r: Reminder) => boolean} owed @returns {Reminder[]}
   */
  #takeQueued(owed) {
    const queued = this.#queue.filter((w) => w.scope === this.scope && w.fallbacks?.some(owed));
    const list = queued.flatMap((w) => (w.fallbacks ?? []).filter(owed));
    for (const w of queued) Object.assign(w, { fallbacks: w.fallbacks?.filter((r) => !owed(r)), shown: true });
    return list;
  }

  /**
   * Reminders shown now by something that doesn't wait for them (a wake that comes while her question waits, a Stop): idle() waits for their entries,
   * as it does for a wake whose budgets are being checked. Never rejects; a caller that must wait for them waits on what it returns.
   * @param {Reminder[]} list @param {string} scope @param {Parameters<Agent['remind']>[2]} o
   */
  #remindCounted(list, scope, o) {
    this.#checking++;
    return this.remind(list, scope, o).catch(() => {}).finally(() => {
      this.#checking--;
      this.#settle();
    });
  }

  /** @param {Wake} w */
  #push(w) {
    const scope = (w.kind === 'user' && w.seq && w.scope) || (this.#target ?? ME); // a line Koe wrote stays its own conversation's: the open under way keeps it there (#keepElsewhere)
    if (!w.held) this.hold(w.fallbacks ?? [], scope);
    if (w.kind === 'user' && !w.logged && !w.line) w = { ...w, ...this.holdLine(w, scope) };
    // What they said to her is held as it waits, under its own id, which its `heard` record has too: phone dictation's words, or, for a recording, whose words come only
    // with her request (no sound is kept for this), that it wasn't transcribed, so the loss is said. Taken up, it is a line of theirs (claim), never one Koe owes.
    else if (w.heard && owesAnswer(w)) w = { ...w, ...this.holdLine({ line: w.heard.id, claim: w.heard.id, text: w.heard.text || NOT_TRANSCRIBED }, scope) };
    this.#queue.push({ sent: this.#stamp(scope), ...w, scope, at: Date.now() });
    this.#remindWaiting();
    // A heard line its verdict queued after a wait began listening ends it now; under one voice going off stopped, it waits for its end.
    if (w.kind === 'note' || w.from === 'koe' || (w.kind === 'heard' && this.#pending?.listening) || w.fallbacks?.length) this.#noted();
    // Kokoro's next note while Koe's call still answers its last one, and nothing of it is out yet: the call is cut and goes again
    // with both, so Koe says it once.
    if (isForUser(w) && this.#calling && !this.#streaming && !this.voice?.speaker.speaking && this.#noteOwed()) this.#callCut?.abort();
    this.poke();
  }

  /** The user is typing (the typing box holds text, called at each keystroke) or has stopped (GATHER). @param {boolean} on */
  typing(on) {
    clearTimeout(this.#typingTimer);
    this.#typing = on;
    // Text left in the box with no keystroke stops counting as typing.
    if (on) this.#typingTimer = setTimeout(() => this.typing(false), GATHER.typing * this.secondMs);
    this.#typingTimer?.unref?.(); // in Node (tests), it must not keep the process alive
    this.poke();
  }

  /** The typing box holds text, and a keystroke came lately. */
  get typingNow() {
    return this.#typing;
  }

  /**
   * The camera came back, and its photo is still being made (on), or it is ready (off): a turn of the user's waits while any is
   * being made, at most the GATHER cap, which lets go of them all. @param {boolean} on
   */
  photoComing(on) {
    clearTimeout(this.#photoTimer);
    this.#coming = Math.max(0, this.#coming + (on ? 1 : -1));
    if (this.#coming) this.#photoTimer = setTimeout(() => { this.#coming = 0; this.poke(); }, GATHER.most * this.secondMs);
    this.#photoTimer?.unref?.();
    this.poke();
  }

  /** The camera's photo is on its way. */
  get photoNow() {
    return this.#coming > 0;
  }

  /** The microphone hears the user now. */
  get speakingNow() {
    return this.#speaking;
  }

  /** What the user is doing changed: a turn waiting for them looks again. */
  poke() {
    this.#poke?.();
  }

  /** Before a turn starts (GATHER): one Shiori waits only while a turn of theirs finds them typing or speaking; a half may say otherwise. */
  async #gather() {
    this.#gathering = true;
    try {
      await this.#gatherNow();
    } finally {
      this.#gathering = false;
    }
  }

  async #gatherNow() {
    for (;;) {
      await this.#half.ready?.(this.#queue);
      const wakes = this.#queue.filter((w) => w.scope === this.scope);
      // From the first wake: a wake that waited out a long turn doesn't wait again.
      const left = Math.min(...wakes.map((w) => w.at ?? Date.now())) + GATHER.most * this.secondMs - Date.now();
      const hold = this.#half.hold ? this.#half.hold(wakes) : wakes.some(isTheirs) && (this.#typing || this.#speaking || this.#coming > 0) ? Infinity : 0;
      const wait = !wakes.length || this.#opens ? 0 : hold === Infinity ? left : hold;
      if (wait <= 0) return;
      await this.#look(wait);
    }
  }

  /** Waits ms, or until something a wait looks at changes (poke). @param {number} ms */
  #look(ms) {
    return new Promise((resolve) => {
      const go = () => {
        clearTimeout(timer);
        if (this.#poke === go) this.#poke = null;
        resolve(undefined);
      };
      const timer = setTimeout(go, ms);
      this.#poke = go;
    });
  }

  /**
   * A note queued ends a wait for one (Koe's wait means "Kokoro is working"), and Koe's listening after
   * it spoke, so the note is said with no dead air; while the user speaks, their words come first.
   */
  #noted() {
    const p = this.#pending;
    // A wait (listening or not: voice going off leaves it for typing), and her own question waiting for a tap or typing (not annai's card): a note is always said, so it never waits behind an answer
    // the user may never give (Koe's "want ideas?" held Kokoro's correction back in stage 5's real-model pass). A line of theirs queued ends it as the looks do (#earlier).
    if (!p || !(p.kind === 'wait' || (p.kind === 'ask' && !p.ask && !p.listening)) || this.state.name === 'hearing') return;
    const got = this.#earlier(p.kind) ?? this.#cameDue(Boolean(p.tool));
    if (!got) return;
    this.#pending = null;
    p.resolve(got);
  }

  /**
   * A line of the user's already queued (written or, through a tap's microphone, heard while she worked) is never taken apart: the wait or question ends,
   * and the turn takes the line whole, as it takes any wake. A queued tap is the answer of her question that is up (it came before the question's wait existed, and has no
   * photos or files), never of one still to be put (ask looks as a wait does), nor annai's card's (confirm has its own look).
   * @param {'ask' | 'wait'} kind @returns {Got | null}
   */
  #earlier(kind) {
    const mine = this.#queue.filter((w) => w.scope === this.scope);
    const tap = kind === 'ask' ? this.#queue.findIndex((w) => w.scope === this.scope && w.kind === 'user' && w.chose) : -1;
    if (tap >= 0) {
      const [w] = this.#queue.splice(tap, 1);
      return { chosen: w.text, ...lineIs(w), sent: w.sent };
    }
    if (mine.some((w) => w.kind === 'user')) return { earlier: kind === 'ask' ? 'asked' : 'wrote' };
    return mine.some((w) => w.kind === 'heard') ? { earlier: kind === 'ask' ? 'askedSaid' : 'spoke' } : null; // said through a tap's microphone while she worked, before her own question: it ends the question as a typed line does
  }

  /**
   * What queued ends a wait: the other half's note; the wait tool of the half that speaks now (Koe on a chat model, one Shiori, Kokoro while Koe is down),
   * what came due too (a reminder, a place alert), said on time: with Koe set up, what fires while annai's card listens is said then, and ends that
   * listening (the user's pick, 2026-11-12). @param {boolean} tool @returns {Got | null}
   */
  #cameDue(tool) {
    const mine = this.#queue.filter((w) => w.scope === this.scope);
    const note = mine.find((w) => w.kind === 'note');
    if (note) return { note: note.from ?? 'kokoro' };
    const due = tool && this.#half.voice() ? mine.flatMap((w) => w.fallbacks ?? []) : [];
    return due.length ? { due: due.some((r) => !r.cue) ? 'reminder' : 'cue' } : null;
  }

  /**
   * The user wrote, or sent photos (spec §4.8, §16.2), or handed her files (handover.js). Words answer a pending ask or wait (alone, photos
   * and files end it as #earlier does, and follow whole); otherwise it wakes Shiori, or reaches her next call. Photos and files sent with an answer follow it.
   * @param {string} text @param {{ photos?: SentPhoto[], chose?: boolean, claim?: string, typed?: boolean, handed?: import('../handover.js').HandedFile[], handover?: string, scope?: string, line?: string, sent?: number }} [o]
   *   line, sent: its id and when they sent it, held in the log already (holdLine); claim: "This was for Shiori": the id of the heard line these are the words of; chose: a tap (a card's button, a quick ask) that comes as words; typed: in the type box;
   *   scope: the conversation it was sent in, written there if no longer open (#keepFor)
   */
  send(text, o = {}) {
    const line = lineOf(text, o);
    if (!line) return;
    if (o.scope && o.scope !== (this.#target ?? ME)) return void this.#keepFor(o.scope, line);
    const p = this.#pending;
    if (p) {
      this.#pending = null;
      const { kind: _kind, photos, handed, handover, ...words } = line;
      const typed = Boolean(String(text ?? '').trim());
      p.resolve(typed ? words : { earlier: p.kind === 'ask' && !p.ask ? 'asked' : 'wrote' });
      if (photos || handed) this.#push(typed ? /** @type {Wake} */ (lineOf('', { photos, handed, handover })) : line);
      return;
    }
    this.#push(line);
    this.#drain();
  }

  /** A tap on one of an ask's options. @param {string} callId @param {string} option */
  answer(callId, option) {
    const p = this.#pending;
    if (p && p.id === callId) {
      this.#pending = null;
      p.resolve({ chosen: option });
    } else {
      this.send(option, { chose: true });
    }
  }

  /**
   * annai's own card for a tool, never a model's words (RULES 9), answered by a tap on its buttons (the user's stop rule, 2026-11-13: "No more fix rounds
   * on the spoken yes: turn it off (about 5 lines) and the card takes taps only."). Nothing listens for a spoken answer by itself: with voice on it says
   * its question aloud, then waits for its buttons. A line a microphone hears meanwhile (Koe's, or the one a tap on Shiori opens) is judged by annai's
   * no list when its words arrive (askSaid, #settleAsk), never by a model's verdict: a no declines; any other line kept ends it unanswered, as typing
   * does, a "yes" included; one set aside leaves it waiting. A line they typed or sent that Koe writes, a tap among them, ends it unanswered too (endCard).
   * @param {{ id: string, wake: string, signal?: AbortSignal }} call
   * @param {{ question: string, options: string[], no?: (heard: string) => string | null }} o no: the option a heard line says, a refusal's
   * @returns {Promise<{ chosen?: string, how?: 'tap' | 'voice', stopped?: boolean, said?: string, heard?: string[] }>} said, heard: the user's words instead
   */
  async confirm(call, { question, options, no = () => null }) {
    if (call.signal?.aborted) return { stopped: true };
    // A tap answers annai's own id, never the call's: a server may use one again.
    const tap = newId('tap');
    await this.#log({ type: 'out.ask', actor: 'system', data: { id: call.id, tap, wake: call.wake, question, options, own: true, by: null } });
    // Typed or said before it (classic voice: heard while she thought) ends it too: a heard line as its answer; a typed message stays queued, and follows whole.
    const queued = this.#queue.findIndex((w) => (w.kind === 'user' || w.kind === 'heard') && w.scope === this.scope);
    const w = queued >= 0 ? this.#queue[queued] : null;
    if (w?.heard) this.#queue.splice(queued, 1);
    /** @type {Got} */
    const got = w ? (w.heard ? { heard: w.heard, ...(w.gate ? { gate: w.gate } : {}) } : { earlier: 'wrote' }) : await new Promise((resolve) => {
      /** @type {NonNullable<Pending['ask']>} */
      const ask = { no, wake: call.wake, answer: call.id, scope: this.scope, heard: new Map(), armed: null, settle: undefined };
      /** @type {Pending} */
      const p = { id: tap, kind: 'ask', ask, resolve: (v) => {
        clearTimeout(ask.settle);
        // Kept segments its answer doesn't carry go on as heard lines: nothing heard is lost. A no said to the card isn't one of them: it is written
        // with the card's answer, before it (own), so a "No, wait." that a tap or a Stop overrode never reaches her after it as a newer line.
        const told = [v.heard, ...(v.also ?? []).map((x) => x.heard)];
        const rest = [...ask.heard.values()].filter((l) => l.h && !told.includes(l.h));
        for (const l of rest) if (l.kept && l.h) this.#queue.push({ kind: 'heard', text: '', heard: l.h, ...(l.gate ? { gate: l.gate } : {}), scope: ask.scope, at: Date.now() });
        const own = rest.flatMap((l) => (l.kept || !l.h ? [] : [l.h]));
        resolve(own.length ? { ...v, own } : v);
      } };
      // A Stop as the card was written found no wait to end: none may eat the user's next line.
      if (call.signal?.aborted) return void p.resolve({ stopped: true });
      this.#pending = p;
      this.#setState('waiting', { wait: 'ask' });
      const byHand = () => {
        p.byHand = true;
        this.#remindWaiting();
      };
      // Over a live session too, as remind's aloud: a user who isn't looking must hear that a card waits; a live Koe who is talking gives way first. Half-duplex, as #askAloud (spec §10.4).
      const aloud = Boolean(this.voice?.on);
      if (aloud) {
        this.#closeEar('speaking');
        this.#half.makeWay?.({ question });
      }
      const saying = aloud ? /** @type {any} */ (this.voice).say(question).catch(() => {}) : Promise.resolve();
      // Said aloud or not, once the question has been said the card waits for its buttons (byHand). A tap on Shiori opens her ordinary microphone for
      // its own 8 s, where a no still declines and a line she keeps ends the card unanswered.
      saying.then(() => { if (this.#pending === p) byHand(); });
    });
    // A spoken no is written before the typed line that came within SETTLE_S of it: refused, that line goes back too.
    for (const h of got.own ?? []) await this.#logHeard(h, { wake: call.wake, answer: call.id }).catch((e) => { this.#unsaved([got], e); throw e; });
    if (got.stopped) return { stopped: true };
    if (got.chosen !== undefined) {
      await this.#log({ type: 'msg.user', actor: 'user', data: { wake: call.wake, answer: call.id, ...this.#chose() }, texts: [['text', got.chosen]] });
      return { chosen: got.chosen, how: 'tap' };
    }
    const said = got.heard ? [...(got.also ?? []), { heard: got.heard, gate: got.gate }] : [];
    for (const x of said) await this.#logHeard(x.heard, { wake: call.wake, answer: call.id, ...(x.gate ? { gate: x.gate } : {}) }).catch((e) => { this.#unsaved([{ line: x.heard.id }], e); throw e; });
    if (got.voiced) return { chosen: got.voiced, how: 'voice' };
    /* en */
    if (got.heard) return { said: 'The user said:', heard: said.map((x) => x.heard.id) };
    /* en */
    if (got.spoke) return { said: 'What the user said follows.' }; // the other half's line (one it heard, or one typed or sent that Koe wrote), in the log already: Kokoro hears all
    /* en */
    if (got.earlier) return { said: 'What the user sent follows.' };
    if (got.text === undefined) return { said: '' };
    const wrote = typedAs(got, this.#lineAs(got));
    await this.#log({ type: 'msg.user', actor: 'user', data: { wake: call.wake, answer: call.id, ...wrote.data }, texts: [['text', got.text]] }).catch((e) => { this.#unsaved([got], e); throw e; });
    return { said: wrote.said };
  }

  /** Koe has written a line they typed or sent, a tap among them (Halves): annai's card, if one waits, ends unanswered, as at a line said, so her turn goes on. */
  endCard() {
    const p = this.#pending;
    if (!p?.ask) return;
    this.#pending = null;
    p.resolve({ spoke: 'tap' });
  }

  /**
   * The other half's heard lines while annai's card waits (Halves): a line's words as they arrive (a later copy too: Koe's own write-down as its turn ends),
   * when it began (none: heard before the card), whether over her voice, and its verdict. A line with no words yet (a live session's turn as it begins, a chat
   * Koe's segment) gets them later.
   * @param {{ id: string, text?: string, at?: number, her?: boolean, kept?: boolean }} x
   */
  confirmHeard(x) {
    const p = this.#pending;
    const ask = p?.ask;
    if (!p || !ask) return;
    let line = ask.heard.get(x.id);
    if (!line) {
      if (x.at === undefined) return; // heard before the card: its words came then
      line = { id: x.id };
      ask.heard.set(x.id, line);
    }
    if (x.her) line.her = true;
    if (typeof x.text === 'string' && x.text !== line.text) this.#askWords(p, line, x.text);
    if (x.kept !== undefined && line.kept !== x.kept) this.#askKept(p, line, x.kept);
  }

  /**
   * A chat Koe's segment, which annai's card hears first while it waits (Half.card), as one Shiori's hears hers (#route): a no is the card's alone,
   * written now as its answer, as Koe's routing reaches it; any other line is Koe's, as it came. @param {Heard} h @returns {Promise<boolean>} whether it took it
   */
  async cardTakes(h) {
    const p = this.#pending;
    const line = p?.ask?.heard.get(h.id);
    if (!p?.ask || !line) return false;
    const worded = await this.#askHears(p, line, h);
    if (this.#pending !== p || askSaid(p.ask, line) === null) return false;
    await this.#logHeard(worded, { wake: p.ask.wake, answer: p.ask.answer });
    if (worded !== h) this.voice?.memory.drop(h.id, worded.text);
    return true;
  }

  /** A heard line's words for annai's card, written down now if it came as sound, judged by its no list. @param {Pending} p @param {AskLine} line @param {Heard} h */
  async #askHears(p, line, h) {
    const ask = /** @type {NonNullable<Pending['ask']>} */ (p.ask);
    const r = typeof h.text === 'string' || !this.voice ? null : await this.voice.writeDown(h.id, { scope: ask.scope, wake: ask.wake, hearer: await this.#hearer(this.#half.role) }).catch(() => null);
    const worded = r ? { ...h, text: r.text } : h;
    if (this.#pending === p && typeof worded.text === 'string') this.#askWords(p, line, worded.text);
    return worded;
  }

  /**
   * A line's words came: a no arms, and the settle counts from now; other words of the line an armed no came from drop it. The newest line heard
   * decides, whenever its words come: once a line heard after this one has words, this one's (written down late, or again by the other half) arm
   * and drop nothing, so an older line's late no declines nothing. @param {Pending} p @param {AskLine} line @param {string} text
   */
  #askWords(p, line, text) {
    const ask = /** @type {NonNullable<Pending['ask']>} */ (p.ask);
    line.text = text;
    const lines = [...ask.heard.values()];
    if (lines.slice(lines.indexOf(line) + 1).some((l) => l.text !== undefined)) return this.#askKept(p, line, line.kept);
    const chosen = askSaid(ask, line);
    if (chosen !== null) {
      ask.armed = { line, chosen };
      return this.#settleAsk(p);
    }
    if (ask.armed?.line === line) ask.armed = null;
    return this.#askKept(p, line, line.kept);
  }

  /**
   * Someone began to speak, or stopped, while annai's card waits (this half's microphone, the other half's, a live session's turn): a kept line's
   * unanswered end has SETTLE_S again when a line was just said (said: a segment or a turn, not a click), so the words of a no said meanwhile come
   * first; it doesn't wait while they speak, so steady sound can't hold the card. An armed no doesn't wait again.
   * @param {boolean} on @param {boolean} [said]
   */
  confirmSpeech(on, said = false) {
    const p = this.#pending;
    if (p?.ask && !on && said && !p.ask.armed) this.#settleAsk(p);
  }

  /**
   * A line's verdict: kept, with words that arm nothing, it ends the card once settled, unless a no is armed. Not one begun over her voice: her
   * own words coming back, which Koe kept, ended a card nobody had answered (the real-voice check's car). @param {Pending} p @param {AskLine} line @param {boolean | undefined} kept
   */
  #askKept(p, line, kept) {
    const ask = /** @type {NonNullable<Pending['ask']>} */ (p.ask);
    line.kept = kept;
    if (kept && !line.her && !ask.armed && line.text !== undefined && askSaid(ask, line) === null) this.#settleAsk(p);
  }

  /** annai's card, both voice modes: SETTLE_S on, an armed no declines it as Not now would, else the newest kept line that armed nothing ends it. @param {Pending} p */
  #settleAsk(p) {
    const ask = /** @type {NonNullable<Pending['ask']>} */ (p.ask);
    clearTimeout(ask.settle);
    ask.settle = setTimeout(() => {
      const lines = [...ask.heard.values()];
      const chosen = ask.armed?.chosen ?? null;
      const last = ask.armed?.line ?? lines.findLast((l) => l.kept && !l.her && l.text !== undefined && askSaid(ask, l) === null);
      if (!last || this.#pending !== p) return;
      this.#pending = null;
      // The other half's line, in the log already or to come: written by that half, or by the card as it took it (cardTakes).
      if (!last.h) {
        return void p.resolve(chosen ? { voiced: chosen } : { spoke: last.id });
      }
      if (last.mark === p.ear?.mark) this.#turnsEar(p.ear); // not one a tap has claimed since the line began (Began)
      this.#setState('thinking');
      // Unanswered, it carries all they said, in order; an answer, its own line.
      const also = chosen ? [] : lines.flatMap((l) => (l.h && l !== last ? [{ heard: l.h, gate: l.gate }] : []));
      p.resolve({ heard: last.h, ...(last.gate ? { gate: last.gate } : {}), ...(chosen ? { voiced: chosen } : {}), ...(also.length ? { also } : {}) });
    }, SETTLE_S * this.secondMs);
  }

  /**
   * A wake that isn't the user typing: a plugin, a new file (spec §6.1).
   * Quiet hours hold one that isn't the user's; a per-hour limit can drop it (§6.6).
   * @param {Wake} w
   * @returns {Promise<void>} settles once a wake for a conversation that isn't open at the call is written; at once for any other (one that lands after a
   *   switch, once its budgets are read, is written then, and idle() waits for it: #keepFor)
   */
  wake(w) {
    // A wake keeps the conversation it came for: the one open as it comes, unless it names one. For another (files added to another trip, or one opened
    // while its budgets were read) it is written into it (her add-on aside: let go, §11.3), and answered when it opens (spec §6.1, §7.3); one for `me`
    // is written and never answered, as `me` takes no turns.
    const scope = w.scope ?? this.#target ?? ME;
    const here = () => scope === (this.#target ?? ME);
    if (!here()) return this.#keepFor(scope, w);
    w = { ...w, scope };
    // Its reminders are held as it first comes, before its budgets' check: a page killed meanwhile leaves them to the next open.
    if (w.fallbacks?.length && !w.held) {
      this.hold(w.fallbacks, scope);
      w = { ...w, held: true };
    }
    if (w.kind === 'file' && !w.line) w = { ...w, ...this.holdLine(w, scope) }; // and files, as a line of theirs is: a turn that takes the wake writes its record
    if (PAST_BUDGETS.includes(w.kind)) {
      this.enqueue(w);
      return Promise.resolve();
    }
    this.#checking++;
    this.admit(w).then((ok) => { if (ok) return here() ? this.enqueue(w) : this.#keepFor(scope, w); }, (e) => this.wakeFailed(w, e)).finally(() => {
      this.#checking--;
      this.#settle();
    });
    return Promise.resolve();
  }

  /**
   * A wake that failed before it reached a turn (its budgets, or the halves' route, couldn't be worked out: a phone that refuses a read): no turn will take
   * its reminders up, so they are shown now (spec §11.3: shown or spoken directly), and the failure is told (#notSaved). A cue is shown too: it is owed only
   * until a model has it, and none will, as at a turn's end she never answered (#showOwed does the same). The failure comes before any hand-on that
   * could have shown them (admit shows them only in the branches that return, the route's hand-ons come last and can't throw), so they are shown once.
   * Never rejects. @param {Wake} w @param {unknown} e
   */
  async wakeFailed(w, e) {
    await this.remind(w.fallbacks ?? [], w.scope);
    await this.#notSaved(e);
  }

  /** @param {(w: Wake) => boolean} which queued wakes to take out @returns {Wake[]} those taken out */
  drop(which) {
    const out = this.#queue.filter(which);
    this.#queue = this.#queue.filter((w) => !which(w));
    return out;
  }

  /** A note of Kokoro's for the user waits for a turn, or the running turn still owes one: a line of hers made without it doesn't tell it. A card's ask that waits is annai's own, no such note. */
  get holdsNote() { return this.#noteOwed() || this.#queue.some((w) => isForUser(w) && w.why !== 'card'); }

  /** A note of the other half's waits for a turn, or the running turn has taken one since it last told that half. */
  get untold() { return this.#queue.some((w) => w.kind === 'note') || this.kinds.slice(this.#facts.toldAt).includes('note'); }

  /** Kokoro has told something since their last words, all read (Transcript.told): one her transcript takes only once her call is over counts too (observe). */
  get toldAll() { return this.transcript.told && !this.#inbox.some(({ e }) => e.type === 'msg.user' || (e.type === 'heard' && !e.data?.dismissed)); }
  /** How far its transcript has taken the log in: what the other half writes while a call of this one runs waits for the call's end (observe). */
  get readTo() { return this.#seen; }

  /** Queues a wake and starts a turn, past the budgets (admit); her add-on only with nothing in its way (part 2, §3.2). @param {Wake} w */
  enqueue(w) {
    if (w.fleeting && (this.#busy || this.#queue.length || this.#opens || this.#still)) return;
    this.#push(w);
    this.#drain();
  }

  /**
   * The budgets of a wake not the user's (spec §6.6): quiet hours hold it, the hourly limit drops it with
   * a card; its reminders are said either way. @param {Wake} w @param {(w: Wake) => unknown} [again] wakes it after quiet hours
   * @returns {Promise<boolean>} whether it may wake her now
   */
  async admit(w, again = (x) => this.wake(x)) {
    const { budgets } = await this.settings();
    const now = this.now(); // quiet hours follow the day as lived, a simulation's too
    if (budgets.quietHours && inQuiet(now, budgets.quietHours, this.timeZone())) {
      // Quiet hours hold Shiori, not the reminders (spec §11.3), which go to the wake's own conversation, whichever is open now. A fleeting wake isn't held:
      // its moment is over when they end.
      if (!w.fleeting) {
        // Its reminders are said just below, so the wake held for their end says annai showed them (`shown`, as #keepIn and #takeQueued mark it).
        const later = { ...w, fallbacks: [], ...(w.fallbacks?.length ? { shown: true } : {}) };
        const held = setTimeout(() => again(later), Math.max(1000, quietEnds(now, budgets.quietHours, this.timeZone()) - now));
        /** @type {any} */ (held).unref?.(); // in Node (tests), a held wake must not keep the process alive
      }
      if (w.fallbacks?.length) await this.remind(w.fallbacks, w.scope, { budget: 'quietHours' }).catch(() => {}); // waited for: whoever waits on the budgets' check (wake, the halves' route) waits for the entry
      return false;
    }
    // Wakes an hour count real hours, even during a simulation.
    const real = this.#real.now();
    this.#recentWakes = this.#recentWakes.filter((t) => t > real - 3_600_000 && t <= real);
    if (budgets.wakesPerHour && this.#recentWakes.length >= budgets.wakesPerHour) {
      // A fleeting wake (her add-on) owed nothing and its line was said: no card. One let through counts (the #recentWakes push below).
      if (!w.fleeting) this.#notice({ tone: 'info', title: t`Shiori skipped a wake`, body: skippedWords(w, budgets.wakesPerHour) });
      if (w.fallbacks?.length) await this.remind(w.fallbacks, w.scope, { budget: 'wakesPerHour' }).catch(() => {});
      return false;
    }
    this.#recentWakes.push(real);
    return true;
  }

  /** An immediate note: the model call or speech running now stops; the turn goes on with what is queued. */
  cutIn() {
    this.#callCut?.abort();
    if (this.voice && this.#half.voice() && this.voice.speaker.speaking) {
      if (this.#saying !== null || this.#utterances.size) this.#noteCut = true; // her own line, not annai's: else a later tap reads as a note's cut
      this.voice.speaker.stop();
      for (const u of this.#utterances.values()) u.stop();
    }
  }

  /** A live session takes the microphone and the speaker (K5): this half lets go of both now. */
  release() {
    this.#voiceNow = false;
    this.#closeEar();
    this.voice?.speaker.stop();
  }

  /**
   * What the user typed or sent to a live session (K5), written as a turn writes it, photos as request copies.
   * @param {string} text @param {SentPhoto[]} photos
   * @param {{ chose?: boolean, claim?: string, typed?: boolean, handed?: import('../handover.js').HandedFile[], handover?: string, scope?: string, line?: string, sent?: number }} [o] chose: a tap on a live ask's buttons; claim: "This was for Shiori"; typed: in the type box; handed, handover: a hand-over;
   *   scope: the conversation it was sent in; null, nothing written, when another is loaded as it is written; line, sent: its held copy's id and when they sent it (holdLine)
   */
  async logUser(text, photos, o = {}) {
    const { images, blobs } = photos.length ? await this.#userPhotos(photos, this.trip) : { images: [], blobs: [] };
    const handed = o.handed ?? [];
    const words = String(text ?? '').trim() || (photos.length || !handed.length ? PHOTO_ONLY : FILES_ONLY);
    /** @type {Parameters<typeof record>[2]} */
    const ev = {
      type: 'msg.user', actor: 'user', texts: [['text', words]], blobs,
      data: { ...this.#lineAs(o, o.scope), ...(images.length ? { images } : {}), ...(o.chose ? { chose: true } : {}), ...(o.claim ? { claim: o.claim } : {}), ...(handed.length ? { handed, ...(o.handover ? { handover: o.handover } : {}) } : {}) },
    };
    return this.#serially(async () => (o.scope && o.scope !== this.scope ? null : this.#write(ev)));
  }

  /**
   * A live session's tools (K5): this half's now, less speak and wait (plan decision 29; the drive-test design gave it back sleep), and
   * watch_set: its now block is the one its session opened with, so a reminder goes to Kokoro (the user's pick, 2026-11-13).
   */
  async liveTools() {
    // A live session's sleep closes it, the microphone with it, as a tap does (the drive-test follow-ups).
    return (await this.#toolsNow()).tools.filter((t) => !['speak', 'wait', 'watch_set'].includes(t.name))
      .map((t) => (t.name === 'sleep' ? { ...t, description: LIVE_SLEEP } : t.name === 'read' ? { ...t, description: `${t.description} ${LIVE_READ}` } : t));
  }

  /** A live session's tool call, run and recorded as this half's own, and answered at once (plan decision 10). @param {{ id: string, name: string, input: any }} c @param {string} wake @param {AbortSignal} [signal] the session's: aborts when the user's Stop or another conversation ends it */
  async liveCall(c, wake, signal = new AbortController().signal) {
    return this.#runCall(c, await this.liveTools(), { wakeId: wake, signal, model: null, sleeping: false, live: true });
  }

  /** Its turn has the voice, or its tap's window is open: the other half waits to take the voice. */
  get voicing() {
    return (this.#turning && this.#voiceNow) || Boolean(this.#ear && this.#ear.owner !== 'after');
  }

  /** The window after she spoke is open or opening: no voice held from the other half, but her exchange goes on. */
  get listensOn() {
    return this.#afterOpening || this.#ear?.owner === 'after';
  }

  /** A turn runs (not one still gathering the user's messages, GATHER). */
  get turning() {
    return this.#turning;
  }

  /** The kinds of what woke its running turn, or joined it. */
  get kinds() {
    return this.#turning ? this.#facts.kinds : [];
  }

  /** The wait tool runs (not speak's listening). */
  get waiting() {
    return Boolean(this.#pending?.tool);
  }

  /** Her question to the user, or annai's card, is out: being said, waiting for its buttons, or her own microphone listens for the answer (not the wait tool's). */
  get asking() {
    return this.#askRun !== null || this.#pending?.kind === 'ask';
  }

  get pendingId() {
    return this.#pending?.id ?? null;
  }

  /** annai's own card waits: a typed line ends it. */
  get cardWaits() { return Boolean(this.#pending?.ask); }

  /** The other half's event, added once by this half's rules, in the log's order (plan decision 2). @param {any} e @param {Resolved} r */
  async observe(e, r) {
    if (this.#opens && e.scope === (this.#target ?? ME)) {
      this.#late.push({ e, r });
      return;
    }
    if (e.scope !== this.scope) return;
    if (e.type === 'compaction') {
      if (this.#half.name !== 'koe') return;
      if (this.#calling) this.#rereadDue = true;
      else await this.reread();
      return;
    }
    if (this.#calling) this.#inbox.push({ e, r });
    else this.#apply(e, r);
  }

  async reread() {
    this.transcript = await this.#load(this.scope);
    this.#seen = this.transcript.through;
    this.#inbox = [];
  }

  /** @param {any} e @param {Resolved} r */
  #apply(e, r) {
    this.#flush(e.seq);
    if (e.seq <= this.#seen) return;
    this.#seen = e.seq;
    this.transcript.apply(e, r);
  }

  /** @param {number} [before] */
  #flush(before = Infinity) {
    if (!this.#inbox.length) return;
    const ready = this.#inbox.filter((x) => x.e.seq < before).sort((a, b) => a.e.seq - b.e.seq);
    this.#inbox = this.#inbox.filter((x) => x.e.seq >= before);
    for (const x of ready) {
      if (x.e.seq <= this.#seen) continue;
      this.#seen = x.e.seq;
      this.transcript.apply(x.e, x.r);
    }
  }

  /**
   * The page is being left (pagehide): a request cut off now (WebKit cancels it while the page can
   * still write) is not a failed turn, so nothing is logged and the next start answers (spec §6.7).
   * @param {boolean} [yes] false when the page comes back from the back-forward cache
   */
  leaving(yes = true) {
    this.#leaving = yes;
    if (yes) this.#tidy?.abort();
  }

  /**
   * Out of view: the microphone closes, what they were saying as they left heard so far when recording (#closeEar; phone dictation loses it), and none opens there
   * (#openEarNow); she finishes what she is saying.
   * Her add-on is let go, queued or in a turn of it alone the user hasn't joined (part 2, §3.2).
   */
  away() {
    this.#closeEar();
    this.#queue = this.#queue.filter((w) => !w.fleeting);
    if (!this.#addOn || this.#userIn) return;
    this.#cutAway = true;
    this.#halt();
  }

  /**
   * The sign's Stop (spec §6.7): her voice (annai's own too), her turn or one still gathering, and her microphone, what is being said into it let go; it opens nothing. A tap's microphone
   * (one still opening too) closes, and her turn ends with it, whatever it is doing, her question to the user (`ask`, or annai's own card) and her `wait` among
   * it: the Stop is for her, and the card that stands is the silent one of a reminder she owed, not her question (the user's pick, 2026-11-30: "it stops her
   * without opening the microphone, so the card stands and your music plays on"). With nothing running it only lets go of what sounds or listens.
   */
  stop() {
    this.#stops++;
    this.#tapping = null; // a tap's microphone still opening closes as it opens (#tapListen)
    if (this.#start) this.#start.gone = true; // what they were saying is let go (#route); a line said whole before the Stop is theirs
    if (this.voice?.speaker.speaking) {
      this.voice.speaker.stop();
      for (const u of this.#utterances.values()) u.stop();
    }
    this.#queue = this.#queue.filter((w) => w.kind !== 'recap'); // a recap that waits for its turn goes too: she would begin to tell it right after the Stop (the button tells it again)
    if (this.#busy) this.interrupt(); // a turn still gathering stops too (#stopGathered); first, so the microphone's close below finds no question to wait for
    this.#setState(this.online() ? 'sleeping' : 'offline'); // at once, for a turn winding down too: the dock never says Listening or Waiting for your OK after a Stop; first, so the close below finds nothing to say
    this.#closeEar();
  }

  /** Stops this half's turn: the Stop's (stop(), or Halves' Stop of this half), Undo's and Erase's (stopKokoro) and what Start fresh and Erase wait on (holdStill): the stream, the running tool, and the turn (spec §6.7), and her voice if it is this half's. */
  interrupt() {
    this.#stops++;
    this.#userStop = true;
    if (this.#ear?.owner === 'after') this.#closeEar(); // the listening after her line, opened as her turn ends: a Stop leaves nothing listening on
    if (this.#gathering) this.#stopGathered();
    this.#halt();
  }

  /**
   * The user stopped a turn still gathering their messages: it never starts; what they sent is written into the
   * conversation all the same, with a quiet "stopped", so nothing is lost and opening it again takes nothing up. Only a turn that has not started does this:
   * what the user sent while a turn RUNS (the Stop ends it) starts a new turn at once, with all of it (spec §6.7); lines queued where no turn will take them
   * (a conversation opening, housekeeping) are written as stopped too (stopDropped).
   */
  #stopGathered() {
    const wakes = this.#queue.filter((w) => w.scope === this.scope);
    this.#queue = this.#queue.filter((w) => w.scope !== this.scope);
    this.poke();
    this.#stopWakes(wakes);
    this.remindDropped(wakes);
  }

  /**
   * The reminders of wakes that are taken out of the queue so that no turn takes them (a Stop, Start fresh): shown now, silently, the Stop stops her, not the
   * reminder they set (spec §6.7, §11.3); their entries settle what was held (hold). idle() waits for the entries; a caller that must wait for them waits on
   * what it returns. Never rejects. @param {Wake[]} wakes @param {string} [scope] their conversation; the open one's if not given
   */
  remindDropped(wakes, scope = this.scope) {
    const owed = wakes.flatMap((w) => w.fallbacks ?? []);
    return owed.length ? this.#remindCounted(owed, scope, { silent: true }) : Promise.resolve();
  }

  /**
   * The sign's Stop, or Undo's or Erase's, takes wakes out of the queue before any turn has them (a conversation opening, housekeeping): what the user sent among
   * them, and the files they added, is written down as stopped, in their conversation, as a gathering turn's is (#stopGathered; spec §6.7: what they sent meanwhile
   * is kept, nothing answers it; a file's record is in what her next turn reads), and every one's reminders are shown (remindDropped). Koe's notes and annai's own
   * notices among them are dropped as they were. Never rejects.
   * @param {Wake[]} wakes @param {string} [scope] their conversation; the open one's if not given
   */
  stopDropped(wakes, scope = this.scope) {
    this.#stopWakes(wakes.filter((w) => isTheirs(w) || w.kind === 'file'), scope);
    return this.remindDropped(wakes, scope);
  }

  /**
   * Wakes that never start a turn, written into their conversation all the same, with a quiet "stopped"; a write that fails is told (#notSaved). One being
   * opened while this one is still open is written as its late entries are (#logIn: the open takes a stopped line into its transcript, except one over 2000 characters or with photos, which joins at its next read).
   * @param {Wake[]} wakes @param {string} [scope] the open one's if not given @returns {Promise<void>} settles once they are written (or told as not saved); never rejects
   */
  #stopWakes(wakes, scope = this.scope) {
    if (!wakes.length) return Promise.resolve();
    const wakeId = newId('w');
    const log = scope === this.scope ? (/** @type {any} */ ev) => this.#log(ev) : (/** @type {any} */ ev) => this.#logIn(scope, ev);
    this.#checking++;
    return this.#logWakes(wakes, wakeId, false, { log, trip: scope === ME ? null : scope })
      .then(() => log({ type: 'error', actor: 'system', data: { kind: 'stopped', wake: wakeId, message: STOPPED, quiet: true } }))
      .catch((e) => this.#notSaved(e))
      .finally(() => {
        this.#checking--;
        this.#settle();
      });
  }

  /** Her line still being said didn't reach the user: what it would settle stays owed (a reminder it carried shows at the cut). Its write may not have counted it yet: see #owing. */
  #takeBack() {
    if (this.#saying === null) return;
    this.#saying = null;
    this.#reached--;
    this.#cutSaying = true;
  }

  /** Stops the turn: the user's stop, or another conversation opening; a summary under way is cut too (a due one is made again). */
  #halt() {
    this.#takeBack();
    this.#abort?.abort();
    this.#tidy?.abort();
    if (this.#half.voice()) this.voice?.speaker.stop();
    const p = this.#pending;
    this.#pending = null;
    p?.resolve({ stopped: true });
  }

  /** Settles when no turn is running, nothing is queued, and what was heard has been handled. */
  async idle() {
    await this.#hearing;
    if (!this.#busy && !this.#queue.length && !this.#checking) return;
    await new Promise((resolve) => { this.#idle.push(() => resolve(undefined)); });
  }

  /** An open is under way: a turn still stopping belongs to the conversation being left. */
  get switching() {
    return this.#opens > 0;
  }

  /** Whether she is busy: a turn or housekeeping runs, wakes wait, or a wake's budgets are being checked. */
  get busy() {
    return this.#busy || this.#queue.length > 0 || this.#checking > 0;
  }

  /**
   * Whether she runs: a turn or housekeeping, or wakes wait. Not busy's checks (a wake's budgets, a stopped line's write, a reminder's entry), which end
   * with no state of hers to tell of it: the keep-awake reads this (Halves' atWork).
   */
  get runs() {
    return this.#busy || this.#queue.length > 0;
  }

  /**
   * A simulation's clock, zone and connection in place of the device's (spec §13, choice 11), until the returned function puts them back:
   * its own conversation (scope) is stamped in its time, so a replay lines up; anything else keeps the real world's.
   * @param {{ now: () => number, online: () => boolean, timeZone: () => string, scope?: string }} c @returns {() => void}
   */
  useClock({ now, online, timeZone, scope }) {
    const was = { now: this.now, online: this.online, timeZone: this.timeZone };
    this.now = now;
    this.online = online;
    this.timeZone = timeZone;
    this.#simScope = scope ?? null;
    return () => {
      this.now = was.now;
      this.online = was.online;
      this.timeZone = was.timeZone;
      this.#simScope = null;
    };
  }

  /** When an entry in scope happened: a simulation's time in its own conversation, the real time anywhere else. @param {string} scope */
  #stamp(scope) {
    return this.#simScope !== null && scope !== this.#simScope ? this.#real.now() : this.now();
  }

  /**
   * When the user sent something, if what is written of it now is LATE_MS or more after (a page that died held it, the phone froze this one, a long step kept it
   * waiting): ISO with its zone's offset, so what they meant by "in 20 minutes" counts from then; '' if sooner. The one rule for a line, typed (#lineAs) or spoken
   * (#logWakes; one heard as the answer to her question or to annai's card goes without it), and for a restart (#open) and Try again (tryAgain).
   * @param {number | undefined} at ms, the log's clock @param {string} scope
   */
  #sentLate(at, scope) {
    return at !== undefined && this.#stamp(scope) - at >= LATE_MS ? isoInZone(at, this.timeZone()) : '';
  }

  /**
   * What a line's `msg.user` keeps of it: lineIs, that it was typed in the box, here or where a move took it from (given.js), and when they sent it, if that is
   * long ago. @param {{ line?: string, coming?: number, sent?: number, typed?: boolean, fromTyped?: boolean }} x @param {string} [scope]
   */
  #lineAs(x, scope = this.scope) {
    const sent = this.#sentLate(x.sent, scope);
    return { ...lineIs(x), ...(x.typed || x.fromTyped ? { typed: true } : {}), ...(sent ? { sent } : {}) };
  }

  /** What annai tells her, after its words for a restart or a Try again, of when the user's last line was sent, once that is long ago (#sentLate). @param {number | undefined} at @param {string} scope */
  #whenSent(at, scope) {
    const sent = this.#sentLate(at, scope);
    /* en */ return sent ? ` The user's last message above was sent at ${dueWords(sent)}.` : '';
  }

  /**
   * The queued wakes for the open conversation: a restart's first, then the user's. What a restart carries is from before the page closed, so a hand-over any
   * other wake brings is newer (handoverOf takes the last one, as the log's reader does of a wake record's reasons). @param {boolean} [joins] for the turn under way: one that asks to be told aloud (the recap) stays queued where this turn
   * has no voice, so the next turn is its own, with the voice where it can have one (#workOutVoice; Kokoro behind a live Koe tells it as text)
   */
  #take(joins = false) {
    const takes = (/** @type {Wake} */ w) => w.scope === this.scope && !(joins && w.aloud && !this.#voiceNow);
    const all = this.#queue.filter(takes);
    this.#queue = this.#queue.filter((w) => !takes(w));
    const place = (/** @type {Wake} */ w) => (w.kind === 'restart' ? 0 : w.kind === 'user' || w.kind === 'heard' ? 1 : 2);
    return all.sort((a, b) => place(a) - place(b));
  }

  async #drain() {
    if (this.#busy || this.#opens || this.#still) return;
    this.#busy = true;
    this.#clearTimer();
    /** The wakes the turn that runs now took off the queue. @type {Wake[]} */
    let wakes = [];
    /** A turn that took wakes threw: what waited behind it gets its own turn (the queue is shorter, so this ends; a throw before one, a bug, would loop). */
    let threw = false;
    try {
      while (!this.#opens && !this.#still && this.#queue.some((w) => w.scope === this.scope)) {
        // Nothing open (no draft could be made): no turn runs in `me`, which takes no more (timeline stage 7). What came is written into its log and its
        // reminders said, as for a conversation that isn't open; a refused write is told and dropped (typed lines go back: #unsaved).
        if (this.scope === ME) {
          await this.#keepWakes((w) => w.scope === ME);
          continue;
        }
        await this.#gather();
        if (this.#opens) break;
        wakes = this.#take();
        if (wakes.length) await this.#turn(wakes);
        wakes = [];
      }
    } catch (e) {
      threw = wakes.length > 0;
      // The typed lines the stopped turn took, and those waiting behind it, that no write kept go back, with the card the stop raises.
      this.#unsaved([...wakes, ...this.#queue.filter((w) => w.scope === this.scope && w.typed && w.text)], e);
      await this.#notice(stoppedCard(e));
    } finally {
      this.#busy = false;
      this.#abort = null;
      this.#owing = this.#owedNow = this.#owedCut = null;
      this.#noteOwed = () => false;
      this.#rest();
      this.#settle();
      this.#schedule();
      if (threw && this.#queue.length) this.#drain();
    }
  }

  /**
   * Every busy spell's end comes here (a turn's, housekeeping's, Summarize now's, Start fresh's): an open microphone outlives it to its own end (spec §10.4), and the
   * dock shows a tap's (#tapLook), or Listening for the window after she spoke, else she sleeps.
   */
  #rest() {
    this.#work = null;
    this.#setState(this.#tapLook() ?? (this.#window() ? 'listening' : this.online() ? 'sleeping' : 'offline'));
  }

  /** A due housekeeping waits for this pause, then runs warm shortly before the cache expires (spec §6.5); if it is out already, the next cold turn does it. */
  #schedule() {
    this.#clearTimer();
    if (!this.#due || this.#opens || this.#still) return;
    const last = this.#warmth.last;
    const wait = last ? last.at + last.ttlMs - WARM_LEAD_MS - this.now() : 0;
    if (wait > 0) this.#timer = this.timers.set(() => { this.#timer = null; if (this.cacheState()?.warm) this.#housekeep(); }, wait);
  }

  async #housekeep() {
    if (this.#busy || this.#opens || this.#still) return;
    this.#busy = true;
    this.#abort = new AbortController();
    try {
      await this.compact('warm');
    } catch (e) {
      if (e instanceof ProviderError && e.kind === 'cancelled') return; // the user left or stopped her: nothing failed
      if (e instanceof AllFailedError && e.attempts.some((a) => linkFailed(a.outcome, a.said))) return; // a dead spot: nobody asked for this, and the next cold turn does it
      await this.#notice({ tone: 'info', title: t`Shiori couldn't tidy up the conversation`, body: sentences(await this.#words(e, 'main'), t`She will try again later.`) });
    } finally {
      this.#busy = false;
      this.#abort = null;
      this.#rest();
      this.#settle();
      if (this.#queue.length) this.#drain();
    }
  }

  /**
   * The tools Shiori has now, and the provider's own a request turns on (they never compete, spec §9.5).
   * Turns and warm housekeeping use the same list, so the cached prefix matches.
   */
  async #toolsNow() {
    const switches = await toolSwitches(this.ws);
    const web = (await readAppSettings(this.ws)).web ?? {};
    const model = this.#half.registryTools ? await this.#mainModel() : null;
    const via = this.#half.registryTools ? webVia({ web, model, switches }) : { hide: [], kinds: [], off: [] };
    const hidden = [...via.hide, ...((await this.#half.hidden?.()) ?? [])];
    const tools = toolList({ registry: this.#half.registryTools ? this.registry : NO_TOOLS, switches, loop: this.#loopTools }).filter((t) => !hidden.includes(t.name));
    const providerTools = via.kinds.length ? { providerTools: { kinds: via.kinds, off: via.off } } : {};
    // A search whose replies are shown as written (Google Search, G4): one Shiori writes them for the user, while it is on. She isn't
    // told the card's title: the screens name it in the user's language, and a quoted name is said as it is.
    const t = this.#rules() === 'one' ? model?.providerTools.find((x) => x.shows && via.kinds.includes(x.kind) && !via.off.includes(x.id)) : undefined;
    /* en */
    const shows = t ? `\n\n# ${t.name}\nA reply in which you search with ${t.name} is shown to the user as you write it, with its sources. Write that reply for the user, with no private notes in it. You may still speak or show a shorter version of it, as usual.` : '';
    return { tools, via, providerTools, shows };
  }

  /**
   * The conversation as it is sent: no photo whose bytes are gone. Each model's call then sends its own photo limit of it, each picture
   * once (callRole, limitMedia; spec §4.8).
   */
  async #sendable() {
    await this.#loadKept(this.scope);
    return (await this.#sendRule())(this.#visible());
  }

  /**
   * The conversation as it holds it, less photos whose bytes are gone, and each PDF of a request this half's models refused (#loadKept) as words
   * saying so, wherever it is in Shiori's requests, a read of it again too. Each model's call sends its own photo limit of it, each picture once
   * (callRole, limitMedia). @param {{ words: string, files: Map<string, any> } | null} [trial] a turn's test (#steps): these PDFs as words too
   */
  #visible(trial = null) {
    const refused = this.#kept.scope === this.scope ? this.#kept.refused : null;
    /** @param {any} p */
    const sent = (p) => {
      const why = p.type === 'document' && p.hash ? (trial?.files.has(p.hash) ? trial.words : refused?.get(p.hash)) : undefined;
      return why === undefined ? p : refusedPdf(p, why);
    };
    return this.transcript.messages.map((m) => ({ role: m.role, parts: m.parts.filter((p) => !/** @type {any} */ (p).missing).map(sent) }));
  }

  /** How this half sends its messages now (Koe's photo rule). @returns {Promise<(m: import('../llm/contract.js').Message[]) => import('../llm/contract.js').Message[]>} */
  async #sendRule() {
    return this.#half.sendRule ? this.#half.sendRule() : (m) => m;
  }

  /** The half's own system text, as a turn sends it: its own (Kokoro's part) or Shiori's, then what a search shows says. @param {import('./context.js').Snapshot} snapshot @param {string} shows */
  #systemFor(snapshot, shows) {
    return (this.#half.system?.(snapshot) ?? systemText(snapshot)) + shows;
  }

  /**
   * What the now block is made from. The half that holds the voice reads this turn's (asked aloud, speak switched off); while the other half
   * holds it, this one's own is false, and the block says what is so: voice.on.
   * @param {string[]} reasons
   */
  #nowFor(reasons) {
        const here = this.sense?.() ?? {};
    const voice = this.#half.voice() ? this.#voiceNow : Boolean(this.voice?.on);
    return { now: this.now(), timeZone: this.timeZone(), voice: voice ? 'on' : 'off', voiceWhy: voiceWhy(this.voice?.mode), online: this.online(), reasons, place: here.place, activity: here.activity, passed: here.passed };
  }

  /** The block a request ends with: the half's own, or the now block, with the trip's to-do list. @param {Parameters<NonNullable<Half['tail']>>[0]} now */
  async #tailFor(now) {
    const koe = this.#half.koe?.() ?? null;
    if (this.#half.tail) return this.#half.tail(now);
    // Read at every request, so an edit shows at the next step: '' no file yet; null it couldn't be read; undefined no trip open.
    const todo = this.trip ? await this.ws.readText(this.trip, TODO_FILE).then((x) => x ?? '', () => null) : undefined;
    const block = nowBlock({ ...now, plan: await nextPlanItems(this.ws, this.trip, this.now(), { fallbackTz: now.timeZone, passed: now.passed }), ...(todo === undefined ? {} : { todo }), ...(koe ? { koe } : {}) });
    const open = this.transcript.stillOpen; // none for one Shiori, or with Koe down: nobody passes anything on there
    return open.length ? `${block}\n${OPEN(open)}` : block;
  }

  /**
   * Whether this conversation's cache is cold or about to expire (spec §6.4), for the snapshot and housekeeping alike: from its own log, this
   * half's last answered call since its latest compaction and the answering model's lifetime, by the device's clock (the log's), so a reload or
   * another conversation opened in between reads it as it is. No such call, or a model no longer there: cold. @param {AgentSettings} settings
   */
  async #cold(settings) {
    const last = this.transcript.lastCall;
    const model = last ? await this.#model(last.model) : null;
    return !last || !model || this.#real.now() >= last.at + TTL_MS[ttlFor(model, settings.cacheTtl)] - SOON_MS;
  }

  /**
   * What this half's next request would hold, from the code that builds it, so it can't disagree with what the model gets.
   * Changes nothing: the snapshot is the one the next wake would take, and isn't kept. Its window is the next wake's too, so once a turn has
   * replied, a picture of the turn before it shows as a stub, though the running turn's own steps still send it.
   * @returns {Promise<{ system: string, tools: string[], messages: import('../llm/contract.js').Message[], tail: string }>}
   */
  async sees() {
    await this.opening.catch(() => {});
    const settings = await this.settings();
    const cold = await this.#cold(settings);
    const snapshot = nextSnapshot(this.#snapshot, await takeSnapshot({ ws: this.ws, registry: this.registry, trip: this.trip, personalityName: settings.personality, locale: this.voice?.locale }), { cold });
    const { tools, shows } = await this.#toolsNow();
    const messages = limitMedia(await this.#sendable(), (await this.#mainImages()).maxCount, this.transcript.windowFrom());
    return { system: this.#systemFor(snapshot, shows), tools: tools.map((x) => x.name), messages, tail: await this.#tailFor(this.#nowFor([])) };
  }

  /** What the turn keeps from its first step (the keep-reasoning design §3). @param {import('./context.js').Snapshot} snapshot @param {string} wake @returns {Promise<Frozen>} */
  async #freeze(snapshot, wake) {
    const { tools, via, providerTools, shows } = await this.#toolsNow();
    return {
      snapshot, system: this.#systemFor(snapshot, shows), tools, defs: definitions(tools), via, providerTools, shows,
      level: levelOf(await this.llm.config(), this.#half.role), send: await this.#sendRule(),
      // Where the previous turn began: read before any reply of this one.
      cacheAt: this.transcript.turnStart, wake,
    };
  }

  /** The first model of this half's role. */
  async #mainModel() {
    return this.#roleModel(this.#half.role);
  }

  /** A role's first chat model, by its fallback (spec §9.6). @param {string} role */
  async #roleModel(role) {
    const cfg = await this.llm.config();
    const id = chatCandidates(cfg, role)[0];
    const m = id && cfg.models[id] ? modelOf(cfg.models[id]) : null;
    // A key on the free tier has no paid-only provider tools (G4): there, annai's own search stays.
    const p = m && cfg.providers[m.provider];
    return m && p && providerOf(p).free ? { ...m, providerTools: m.providerTools.filter((t) => !t.paidOnly) } : m;
  }

  /**
   * Housekeeping (spec §6.5): the older part of the conversation becomes a compaction event; the
   * most recent part stays word for word. Returns whether anything was compacted.
   * @param {'warm' | 'cold'} mode @param {{ forced?: boolean, keepTokens?: number, frozen?: Frozen | null }} [o] forced: down to the last exchange, if the
   * kept part is still about a third of where housekeeping is due, and a warm summary that fails for anything but a cut is written cold instead
   * (the warm request is the whole cached conversation: it can be over the window itself, or carry a PDF every model refuses; the cold one sends
   * only the part it summarizes, as words), for the turn's tidy-up and Summarize now alike; keepTokens: kept, at least (Summarize now's 0 keeps
   * the last exchange only); frozen: the turn it runs inside, whose tools, provider tools and level it keeps
   */
  async compact(mode, o = {}) {
    // The summary's one controller, made before anything is awaited, joined with the busy spell's (#abort; null outside one): a cut reaches it at any point.
    const tidy = new AbortController();
    this.#tidy = tidy;
    const signal = this.#abort ? anySignal([tidy.signal, this.#abort.signal]) : tidy.signal;
    const settings = await this.settings();
    const window = (await this.#mainModel())?.contextWindow ?? null;
    const [latest] = await this.store.tx(['events'], 'readonly', (t) => t.listEvents(this.scope, { types: ['compaction'], reverse: true, limit: 1 }));
    // The conversation only, by type: what the summary is made of, and what the cut is measured on (not Koe's, nor a reply shown as written: its model.turn has it).
    const split = this.#rules() === 'kokoro';
    const events = (await this.store.tx(['events'], 'readonly', (t) => t.listEvents(this.scope, { types: [...SAID], ...(latest ? { after: latest.data.to } : {}) })))
      .filter((e) => (e.data?.half !== 'koe' || e.type === 'heard') && e.data?.tag !== 'koe' && (split || !['note', 'halves'].includes(e.type)) && !e.type.startsWith('out.') && e.type !== 'grounded');
    const items = [];
    for (const e of events) {
      const texts = await storedTexts(this.store, e);
      // A wake's reason that is a line of its own (a typed line's or a tapped choice's words in its msg.user, a heard line's in its heard) counts there, once.
      const data = e.type === 'wake' && Array.isArray(e.data?.reasons) ? { ...e.data, reasons: e.data.reasons.filter((/** @type {any} */ r) => !OWN_LINES.includes(r?.kind)) } : e.data;
      const size = JSON.stringify(data ?? {}).length + Object.values(texts).reduce((n, s) => n + s.length, 0);
      items.push({ seq: e.seq, tokens: Math.ceil(size / CHARS_PER_TOKEN) + (e.data?.images?.length ?? 0) * 1600, exchange: e.type === 'wake' && !e.data?.meanwhile });
    }
    // Her mark (mark_done) since the last compaction: what the exchanges after it hold is kept, when that is less; never fewer exchanges than
    // the floor (three, one when forced), so a mark in the last ones keeps them, and an old one changes nothing. Its result as it ran (not a refused or cut call's).
    const mark = events.findLast((e) => e.type === 'tool.result' && e.data?.name === 'mark_done' && e.data?.ok !== false && e.data?.wake !== 'housekeeping' && e.seq > (latest?.seq ?? 0));
    // A third of where it is due stays word for word.
    const keep = Math.min(o.keepTokens ?? dueTokens(window, settings.compaction.threshold) / 3, mark ? tokensAfter(items, mark.seq) : Infinity);
    const cut = cutAt(items, { keepTokens: keep, minExchanges: o.forced ? 1 : KEEP_EXCHANGES });
    if (cut === null) return false;
    // What was heard in the part summarized is written down first, the last time its sound is at hand (spec §10.3): the
    // summary and the log both have the words. While it can't be, housekeeping waits, unless the next request would overflow.
    const unwritten = (await this.#load(this.scope, { before: cut })).unwritten();
    if (unwritten.length && (await this.#writeDown('housekeeping', unwritten, { final: Boolean(o.forced) })).length) return false;
    // The part kept, named to her by the words it begins with: a line of theirs, a spoken one's as written down, or what woke her.
    const first = (await conversationLines(this.store, events.filter((e) => e.seq >= cut)))
      .map(({ e, text }) => text || (e.type === 'wake' && e.data?.reasons?.find((/** @type {any} */ r) => r?.text && !OWN_LINES.includes(r.kind))?.text)).find(Boolean);
    /* en */
    const marker = first ? `the exchange that begins "${String(first).slice(0, 80)}"` : 'the last exchange';
    this.#setState('away', { detail: TIDYING });
    // What the user wrote and said since the last summary, the newest last, each line once, a heard line with its last words, as the recap reads them
    // (conversationLines). USER_LINES leaves annai's own lines out, summaryLanguage the placeholders for no words; it names the language most of those
    // of 3 words or more are in. Read here, after the write-down above, so the words it just wrote count in the summary of the part they belong to.
    // Words written after this summary for a line of the part summarized are no new line for the next one: it counted here, by the words it had.
    const lines = await this.store.tx(['events'], 'readonly', (t) => t.listEvents(this.scope, { types: [...USER_LINES], ...(latest ? { after: latest.data.to } : {}) }));
    const said = (await conversationLines(this.store, lines)).flatMap(({ text }) => (typeof text === 'string' ? [text] : []));
    const language = summaryLanguage(said, await this.#languages());
    /** How the summary was written: a forced warm one that failed is cold. */
    let wrote = mode;
    let summary;
    try {
      summary = mode === 'warm' ? await this.#warmSummary(marker, settings, language, signal, o.frozen) : await this.#coldSummary(cut, language, signal);
    } catch (e) {
      // A cut first (leaving the page aborts only this summary's controller, a Stop or another conversation opening the turn's): nothing failed, and nothing more is sent.
      if (!o.forced || mode !== 'warm' || this.#leaving || (e instanceof ProviderError && e.kind === 'cancelled')) throw e;
      wrote = 'cold';
      summary = await this.#coldSummary(cut, language, signal);
    }
    if (!summary) return false;
    await this.#serially(() => this.#holdAgain()); // a line no turn has written may lie in the part cut: past the mark's reach again
    // Start fresh wrote a compaction meanwhile: this one, cut before it, would bring back the lines it left.
    const [now] = await this.store.tx(['events'], 'readonly', (t) => t.listEvents(this.scope, { types: ['compaction'], reverse: true, limit: 1 }));
    if (now?.seq !== latest?.seq) return false;
    // The range it covers: the summary it is written from covered its own from on (a fresh start, nothing before it); with neither, the first event.
    const from = latest ? (latest.data?.mode === 'fresh' ? latest.data.to + 1 : latest.data?.from) : this.transcript.from || 1;
    const done = await record(this.store, this.scope, { now: this.#stamp(this.scope), type: 'compaction', actor: 'system', data: { from, to: cut - 1, mode: wrote }, texts: [['summary', summary]] });
    await this.#serially(async () => {
      await this.reread();
      await this.#half.logged?.(done, { texts: {}, images: [] }); // Koe reads its window again from here
    });
    this.#snapshot = null;
    this.#due = false;
    this.#lastPrompt = 0; // that count was of the conversation before this summary
    return true;
  }

  /**
   * "Summarize now" on the Conversation screen (spec §6.5, §16.2): housekeeping as it would run, warm while the cache
   * is, else cold, whatever the size, with only the last exchange kept word for word.
   * @returns {Promise<'done' | 'nothing' | 'busy' | 'failed' | 'stopped'>} nothing: too little to summarize; busy: she is working or a conversation is opening;
   * stopped: cut short, no failure
   */
  async summarizeNow() {
    if (this.#busy || this.#opens || this.#still) return 'busy';
    this.#clearTimer();
    this.#busy = true;
    this.#abort = new AbortController();
    /** Warm or cold as this conversation's own log says (#cold): after another one was opened, the last call's cache is that one's. */
    let warm = false;
    try {
      warm = !(await this.#cold(await this.settings()));
      return (await this.compact(warm ? 'warm' : 'cold', { forced: true, keepTokens: 0 })) ? 'done' : 'nothing';
    } catch (e) {
      if (e instanceof ProviderError && e.kind === 'cancelled') return 'stopped';
      await this.#notice({ tone: 'info', title: t`Shiori couldn't summarize the conversation`, body: await this.#words(e, warm ? 'main' : 'utility') });
      return 'failed';
    } finally {
      this.#busy = false;
      this.#abort = null;
      this.#rest();
      this.#settle();
      if (this.#queue.length) this.#drain();
    }
  }

  /**
   * Start fresh's first step (spec §6.5): nothing new starts, no turn and no housekeeping (a due one is let go: the fresh start
   * leaves nothing to summarize), and a turn that runs is stopped. Settles once none runs; letGo() ends it.
   */
  async holdStill() {
    if (!this.#still) this.#before = this.#queue.filter((w) => w.scope === this.scope);
    this.#still = true;
    this.#due = false;
    this.#clearTimer();
    while (this.#busy) {
      this.interrupt();
      await this.#whenFree();
    }
  }

  /**
   * Start fresh goes ahead: what waited behind the turn it stopped came before it, and the fresh context would have nothing to go on for it,
   * so it is written down as stopped, a reminder's words still shown. Not before: a conversation opening meanwhile keeps it.
   */
  async dropWaiting() {
    const left = this.#queue.filter((w) => this.#before.includes(w));
    this.#before = [];
    this.#queue = this.#queue.filter((w) => !left.includes(w));
    await this.#stopWakes(left); // written before the fresh cut, which covers them: a stopped line after it would open the fresh context
    await this.remindDropped(left); // idle() waits for its entry: Koe's half is not busy while Halves waits here
  }

  /** Start fresh is done: what waited (the user's words meanwhile) runs. */
  letGo() {
    if (!this.#still) return;
    this.#still = false;
    this.#before = [];
    this.#settle();
    if (this.#queue.length) this.#drain();
  }

  /** Kokoro's notes for the user this half owes (Koe's, §6.8), queued or in its turn, taken: Start fresh shows them. @returns {Wake[]} */
  takeOwed() {
    const queued = this.#queue.filter((w) => w.scope === this.scope && isForUser(w));
    this.#queue = this.#queue.filter((w) => !queued.includes(w));
    return [...queued, ...(this.#owing?.() ?? [])];
  }

  /**
   * "Start fresh" on the Conversation screen (spec §6.5, §16.2): a compaction event of mode "fresh" covers everything so far with no summary; the lines
   * stay in the log. A running turn is stopped first, nothing new starts until it is done, and what was heard is written down first, as housekeeping does.
   * @returns {Promise<Fresh>}
   */
  async startFresh() {
    if (this.#opens) return 'opening';
    await this.holdStill();
    if (this.#opens) {
      this.letGo();
      return 'opening';
    }
    this.#busy = true;
    this.#abort = new AbortController(); // a busy spell has its controller (a turn sets its own at its start, after its gathering: a Stop in a gather is #stopGathered's), so a Stop in this one is read by #setState
    try {
      await this.dropWaiting();
      const unwritten = this.transcript.unwritten();
      if (unwritten.length) await this.#writeDown('fresh', unwritten, { final: true });
      /** @type {Fresh} */
      let result = 'nothing';
      await this.#serially(async () => {
        const [last] = await this.store.tx(['events'], 'readonly', (t) => t.listEvents(this.scope, { reverse: true, limit: 1 }));
        const fresh = (await this.store.tx(['events'], 'readonly', (t) => t.listEvents(this.scope, { types: ['compaction'], reverse: true }))).find((e) => e.data?.mode === 'fresh');
        const [said] = await this.store.tx(['events'], 'readonly', (t) => t.listEvents(this.scope, { types: [...SAID], reverse: true, limit: 1, ...(fresh ? { after: fresh.seq } : {}) }));
        if (!last || !said) return void (result = fresh ? 'already' : 'nothing');
        await this.#holdAgain(); // what they sent meanwhile waits for its turn: past `last`, so past the mark's reach
        const [first] = await this.store.tx(['events'], 'readonly', (t) => t.listEvents(this.scope, { limit: 1 }));
        const done = await record(this.store, this.scope, { now: this.#stamp(this.scope), type: 'compaction', actor: 'system', data: { from: first.seq, to: last.seq, mode: 'fresh' } });
        await this.reread();
        await this.#half.logged?.(done, { texts: {}, images: [] }); // Koe reads its window again from here
        result = 'done';
      });
      this.#snapshot = null;
      this.#due = false;
      this.#lastPrompt = 0;
      return result;
    } finally {
      this.#busy = false;
      this.#abort = null;
      this.#rest();
      this.letGo();
      this.#settle();
    }
  }

  /**
   * Warm: the cached conversation, the housekeeping instruction as the tail; memory moves only. Its system text is the half's own, as a turn's
   * is, so it reads the turn's cache; within a turn (frozen), the turn's tools, provider tools and level too (the keep-reasoning design §3).
   * @param {string} marker @param {AgentSettings} settings @param {string} language @param {AbortSignal} signal @param {Frozen | null} [frozen]
   */
  async #warmSummary(marker, settings, language, signal, frozen = null) {
    const { tools, providerTools, shows } = frozen ?? (await this.#toolsNow());
    if (!this.#snapshot) this.#snapshot = await takeSnapshot({ ws: this.ws, registry: this.registry, trip: this.trip, personalityName: settings.personality, locale: this.voice?.locale });
    const system = frozen?.system ?? this.#systemFor(this.#snapshot, shows);
    const defs = frozen?.defs ?? definitions(tools);
    // Where the turn that is cached began: the turn's own mark within it, the latest turn's between turns.
    const cacheAt = frozen ? frozen.cacheAt : this.transcript.turnStart;
    const photosFrom = this.transcript.windowFrom(frozen?.wake);
    /** @type {import('../llm/contract.js').Message[]} */
    let messages = await this.#sendable();
    for (let step = 0; step < 4; step++) {
      const request = { ...buildRequest({ snapshot: this.#snapshot, system, tools: defs, transcript: { messages }, tail: instruction(marker, language), cacheTtl: settings.cacheTtl }), ...providerTools, ...(cacheAt >= 0 ? { cacheAt } : {}), photosFrom,
        // A summary never needs to read a file (the part it summarizes holds what was said of it): a model that can't take one gets
        // each as words, wherever it is (a PDF just read kept every model from tidying up).
        newestPhoto: false, newestDocument: false };
      await this.#loadKept(this.scope);
      const r = await this.llm.call({ role: 'main', request, ...(frozen ? { level: frozen.level } : {}), scope: this.scope, prefer: this.#warmth.last?.modelId, borrow: true, signal, record: { tag: 'compaction' }, readings: (/** @type {string} */ hash, /** @type {boolean} */ sees) => this.#keptNow(hash, sees), ...(this.voice ? { speech: this.voice.resolver(this.scope) } : {}) });
      const calls = r.reply.parts.filter((/** @type {any} */ p) => p.type === 'tool_call');
      if (!calls.length) return r.reply.text.trim() || null;
      /** @type {import('../llm/contract.js').Part[]} */
      const results = [];
      for (const c of calls) {
        const memory = ['write', 'edit', 'patch'].includes(c.name) && /^\/(me|trip)\/memory\.md$/.test(String(c.input?.path ?? ''));
        const tool = tools.find((t) => t.name === c.name);
        const out = memory && tool
          ? (await runTool(tool, c.input, { id: c.id, scope: this.scope, trip: this.trip, signal: new AbortController().signal, model: null, wake: 'housekeeping', llm: this.llm, author: 'shiori', fetch: this.get }, this.store)).output
          : unreadable(c.name, c.input) ?? { content: /* en */ 'Not during housekeeping: only memory moves work now.', isError: true };
        await record(this.store, this.scope, { now: this.#stamp(this.scope), type: 'tool.result', actor: 'system', data: { id: c.id, name: c.name, ok: !out.isError, ms: 0, wake: 'housekeeping' }, texts: [['content', out.content]] });
        results.push({ type: 'tool_result', id: c.id, content: out.content, ...(out.isError ? { isError: true } : {}) });
      }
      messages = [...messages, { role: 'assistant', parts: r.reply.parts }, { role: 'user', parts: results }];
    }
    return null;
  }

  /** Cold: the utility model, from the older part as text. @param {number} cut @param {string} language @param {AbortSignal} signal */
  async #coldSummary(cut, language, signal) {
    const old = await this.#load(this.scope, { before: cut });
    // Words written down since (by housekeeping, just now) count for the part summarized.
    for (const e of await this.store.tx(['events'], 'readonly', (t) => t.listEvents(this.scope, { types: ['heard.text'], after: cut - 1 }))) old.apply(e, { texts: {}, images: [] });
    // A line can be logged before the wake that answers it (Koe's turn logs it first), so the cut can part a refused message from its reply. Only a
    // message still unanswered takes that reply: after a reply it would join it, and drop the message that one answered.
    const reply = (await this.store.tx(['events'], 'readonly', (t) => t.listEvents(this.scope, { types: ['model.turn'], after: cut - 1 }))).find((e) => e.data?.tag === this.#half.tag && e.data?.stored?.includes('parts'));
    if (reply?.data?.stop === 'refusal' && old.messages.at(-1)?.role === 'user') old.apply(reply, await resolveEvent(this.store, reply));
    // Half the utility model's window, in characters, leaves room for the instructions and the summary. Found too long all the same by that model, half of what was sent goes: the same text would be refused at every return.
    const first = chatCandidates(await this.llm.config(), 'utility')[0];
    const window = (await this.#roleModel('utility'))?.contextWindow;
    let max = window ? Math.floor(window * CHARS_PER_TOKEN * 0.5) : SUMMARY_MAX_CHARS;
    for (let halved = 0; ; halved++) {
      const text = renderForSummary(old.messages, max);
      try {
        const r = await this.llm.call({ role: 'utility', request: { system: coldSystem(language), messages: [{ role: 'user', parts: [{ type: 'text', text }] }] }, scope: this.scope, signal, record: { tag: 'compaction' } });
        return r.reply.text.trim() || null;
      } catch (e) {
        // Only the model the text was sized for may ask for less: one resting or out of reach would have a smaller one write the summary with the middle left out, for good.
        const said = e instanceof AllFailedError ? e.attempts.findLast((a) => a.model === first)?.outcome : undefined;
        if (halved === SUMMARY_HALVINGS || said !== 'context') throw e;
        max = Math.floor(text.length / 2);
      }
    }
  }

  /** Writes a conversation event in the open conversation (Self tools), or in scope's (#logIn). @param {Parameters<typeof record>[2]} ev @param {{ scope?: string }} [o] */
  log(ev, { scope } = {}) {
    return scope === undefined ? this.#log(ev) : this.#logIn(scope, ev);
  }

  /** Shiori steps out of her seat to work on something, or comes back (spec §16.3). @param {string | null} detail */
  working(detail) {
    if (!this.#busy) return; // a task's finally after its turn ended: no work, so no Thinking… on an idle dock
    this.#setState(detail ? 'away' : 'thinking', { detail: detail ?? undefined });
  }

  /** The prefix cache of the model she used last (spec §6.4: plugins can read TTL and warmth). */
  cacheState() {
    const l = this.#warmth.last;
    if (!l) return null;
    const expiresAt = l.at + l.ttlMs;
    return { modelId: l.modelId, ttlMs: l.ttlMs, expiresAt, warm: this.now() < expiresAt };
  }

  /** The loop's own tools: talk, then Self (for Settings → Tools). */
  loopTools() {
    return this.#loopTools;
  }

  /** A system card (spec §16.1). @param {Notice} n */
  notify(n) {
    return this.#notice(n);
  }

  /**
   * A write nobody waits on failed where the loop doesn't catch it (the halves' notes and routes, a live session's lines, a move's line after its call
   * ended): #notSaved's card, with the error. Never rejects. @param {unknown} e
   */
  notSaved(e) {
    return this.#notSaved(e);
  }

  /**
   * Reminders annai says or shows by itself (spec §11.3, §17): a card, the words aloud with voice on, then an entry
   * in the conversation they belong to. They are never in Shiori's voice (§16.1). Each is shown and said before its entry is written, so a phone
   * that refuses the entry still shows it; a refused entry is told (#notSaved) and stops nothing: it settles once all are shown.
   * @param {Reminder[]} list @param {string} [scope] their conversation; the open one if not given
   * @param {{ unsaid?: boolean, silent?: boolean, aloud?: boolean, waiting?: boolean, budget?: 'quietHours' | 'wakesPerHour' }} [o] unsaid: she answered, but her turn ended without telling the user; waiting: it came due
   *   while a question to the user waited for their answer; budget: the one that kept her from being woken for it (admit); silent: shown, never said;
   *   aloud: said even with a live session's voice in use, which holds back and doesn't listen meanwhile (what a session failed to say)
   * @returns {Promise<boolean>} whether any was said aloud
   */
  async remind(list, scope = this.#target ?? ME, o = {}) {
    // Said with voice on, whichever conversation it is for (choice 3), after whatever is being said (the speaker queues), never over a live session.
    const aloud = Boolean(this.voice?.on) && (o.aloud || !this.#half.hushed?.()) && !o.silent;
    let said = false;
    for (const r of list) {
      const kept = reminderData(r);
      if (!kept) continue;
      // annai's own line (a piece Shiori wrote ahead, plan ahead §5, or the line at an item's end, part 2 §3.4: asWritten) is said only when sound may play (a tap in
      // annai since it started, and sound not stopped since): otherwise its card shows, silent, and its entry has no `aloud`. For a piece that is the record of what was heard
      // that the Itinerary's "Not heard" reads; for an end, her transcript says "Shown by annai itself", not "Shown and said aloud" (the user's picks,
      // 2026-11-30: "Keep the mark", "Accept it"). Any other reminder is said with voice on.
      // Kokoro's answer (it alone has `sent`), shown long after she wrote it, says when she did, and is never read out as if new: a stopped one, or one from an earlier outage.
      const sent = this.#sentLate(r.sent, scope);
      const loud = aloud && !sent && (!asWritten(kept) || Boolean(this.voice?.unlocked));
      said ||= loud;
      // When it is shown, on the clock they live by now: each half reads it with its line, or "Leave in about 10 min" is told as if said now, hours later (chief's decision C1479, 2026-12-26).
      const ev = { type: 'reminder', actor: 'system', data: { ...kept, at: isoInZone(this.#stamp(scope), this.timeZone()), ...(sent ? { sent } : {}), ...(loud ? { aloud: true } : {}), ...(o.unsaid ? { unsaid: true } : {}), ...(o.waiting ? { waiting: true } : {}), ...(o.budget ? { budget: o.budget } : {}) } };
      // A plan's reminder in the screens' words, made from its data; a model's words (Kokoro's answer, Shiori's watch, her piece) as plain words, a link by its
      // name: the card and the voice draw no link (the user saw the markdown itself, 2026-11-23). The voice says the card's words, blanked of keys once.
      const words = plainReminder(kept);
      // Every piece has one title, so a drive's cards fold into one stack (spec §16.1).
      const card = await this.#card({ tone: 'info', title: kept.prepared ? t`Prepared by Shiori` : r.answer ? t`Shiori's answer` : t`Reminder`, body: sent ? `${when(Date.parse(sent))} · ${words}` : words }, { own: true });
      // A piece plays her voice kept for it in the trip it is said for (plan ahead, part 5), from the phone with no request, when there is one.
      const say = async () => this.voice?.say(card.body, kept.prepared ? { trip: scope } : {});
      // A piece shown silent only because no tap has let sound play yet has Say it on its card, and no other card has (the user, 2026-12-24: "Yes, only on that card"). The
      // tap lets sound play too (ui/unlock.js). As with the item's own Say it, nothing is written, and a voice that can't say it is told. That card folds with the
      // other pieces' all the same (folds; the user, 2026-10-21: "stack them"), its Say it behind Show.
      const onTap = () => {
        this.#half.makeWay?.(kept);
        return say().then((s) => s?.failed && this.#notice(notAloud(s.failed, this.voice?.stuck))).catch(() => {});
      };
      this.#emit('notice', aloud && !loud && kept.prepared ? { ...card, actions: [{ label: t`Say it`, run: onTap }], folds: true } : card);
      if (loud) say().catch(() => {});
      await this.#logIn(scope, ev).catch((e) => this.#notSaved(e));
    }
    return said;
  }

  /**
   * Reminders this page now holds in memory to say (a wake queued, Koe's session), written to their conversation's log before anything else of
   * theirs, so the next open shows them if the page dies first (spec §11.3); its open leaves this page's own to it. A cue is none. Never rejects:
   * a refused one is quiet, as the page still says the reminders and, on a full phone, their entries' refusal brings the storage card (only one that then
   * dies loses them, as before it was written).
   * @param {Reminder[]} list @param {string} [scope]
   */
  hold(list, scope = this.#target ?? ME) {
    const reminders = list.flatMap((r) => (r.cue ? [] : reminderData(r) ?? []));
    if (!reminders.length) return Promise.resolve();
    return this.#logIn(scope, { type: 'reminder.held', actor: 'system', data: { reminders, page: this.#page } }).then(() => {}, () => {});
  }

  /**
   * What the user sent, written into its conversation's log the moment it is sent, before any wait: a `msg.held` record, as `hold` writes a reminder. Its
   * `msg.user`, written when a turn takes it, has the same id and settles it; a page that dies first leaves it to the next open. With no words the record says
   * nothing holds the line any more (its words went back to the box, or it was dropped with a card). Straight into the log, in the writes' turn: nothing that runs
   * reads it, and it moves nothing. A file wake is held so too (`kind`, `files`; annai's record, not a line of theirs): once its `wake` record is written it is let go
   * (#logWakes). Not waited for, and quiet when refused (a full phone): the line goes on as it would without it. Its id and when they sent it
   * (now, unless it was held before) go on with the line, so a later copy of it, and its `msg.user`, say the same time.
   * @param {{ text: string } & Partial<Wake>} held @param {string} scope @returns {{ line: string, sent: number }}
   */
  holdLine(held, scope) {
    const line = held.line ?? newId('l');
    const sent = held.sent ?? this.#stamp(scope);
    this.#serially(() => this.#holdWrite({ ...held, line, sent }, scope)).catch(() => {});
    return { line, sent };
  }

  /** holdLine's record, written by who holds the writes' turn; sent: when they sent it, ISO with its zone's offset in the log. @param {{ text: string } & Partial<Wake> & { sent: number }} held @param {string} scope */
  #holdWrite({ kind, text, sent, ...rest }, scope) {
    return record(this.store, scope, { now: this.#stamp(scope), type: 'msg.held', actor: kind === 'file' ? 'system' : 'user', data: { ...(kind === 'file' ? { kind } : {}), ...rest, sent: isoInZone(sent, this.timeZone()), page: this.#page }, texts: [['text', text]] });
  }

  /**
   * Before a compaction's mark, which no later open reads behind: what the user sent that no turn has written yet (holdLine) is held again, past the mark's
   * reach, with the time they sent it. Written before the mark, so a page that dies between the two loses nothing. The caller holds the writes' turn.
   */
  async #holdAgain() {
    for (const x of (await this.#load(this.scope)).heldLines.values()) if (x) await this.#holdWrite({ ...x.wake, sent: x.at }, this.scope).catch(() => {});
  }

  /** An entry written while a conversation was being opened: added to the open one's transcript unless the reading had it; this half's own told to the screens either way, as nothing told them yet (Driving's card; the conversation screen skips a seq it drew). @param {any} e @param {Resolved} [r] set for an entry already written and told by #write or the other half's writer */
  #joinLate(e, r) {
    const missing = e.scope === this.scope && e.seq > this.transcript.through;
    if (r) {
      if (missing) this.#apply(e, r);
      return;
    }
    if (missing) this.transcript.apply(e, { texts: {}, images: [] });
    this.#emit('event', e);
  }

  /** Writes a conversation event, adds it to the transcript, and tells the screen and the other half. @param {Parameters<typeof record>[2]} ev */
  #log(ev) {
    return this.#serially(() => this.#write(ev));
  }

  /** Kokoro while Koe talks for her. */
  get #behindKoe() { return ['text', 'live'].includes(String(this.#half.koe?.())); }

  /** #log's write, in the lock. @param {Parameters<typeof record>[2]} ev */
  async #write(ev) {
    const stored = await record(this.store, this.scope, { now: this.#stamp(this.scope), ...this.#marked(ev) });
    // The user answered, typed or spoke during her turn: it is theirs too, so a cut takes it up (an answer comes in a tool's result, never as a wake).
    if (this.#turning && (ev.type === 'msg.user' || (ev.type === 'heard' && !ev.data?.dismissed))) this.#userIn = true;
    const r = await resolveEvent(this.store, stored);
    this.#apply(stored, r);
    // The same trip being opened again: its reading may have been made before this write, so #open's splice adds it unless the reading had it (told once, here).
    if (this.#opens && stored.scope === (this.#target ?? ME)) this.#late.push({ e: stored, r });
    // annai's own card (confirm) is annai's, not her words: it neither answers the user nor settles what she owes them (reaches).
    if (reaches(ev)) {
      this.#reached++;
      // A grounded card is her words where she talks directly (voice off), as a speak is; else Koe still says them beside it, as it does a word about a card of hers.
      if (ev.type === 'grounded' ? this.#half.koe?.() === 'direct' : ev.type !== 'out.show' || !this.#behindKoe) this.#facts.spoke = true;
    }
    this.#emit('event', stored);
    await this.#half.logged?.(stored, r);
    return stored;
  }

  /**
   * An event as this half stores it: its mark; the model of each of Shiori's lines (null: none), never left out; and on an error that ends a turn of hers, whatever
   * ended it, how far that turn had taken the log (`to`), so its reader keeps a line written since owed (transcript.js): its own turn is still to come. `to` never
   * goes past what still waits in the queue for a turn of its own and is in the log already (it has a `seq`): a line Koe wrote while this turn set up or ran (queued
   * within its write), or a note of the other half's. A Stop's record settles everything before it, whatever `to` says, but the lines of theirs that wait so:
   * it names the oldest (`waits`). A Stop of a turn still gathering has taken them out of the queue, so it names none.
   * @param {Parameters<typeof record>[2]} ev @param {boolean} [here] it goes into the log that turn read; another conversation numbers its own, and a place of this one's would settle lines there
   */
  #marked(ev, here = true) {
    const by = LINES.has(ev.type) && !('by' in (ev.data ?? {})) ? { by: this.#by } : {};
    const ends = here && ev.type === 'error' && ev.data?.wake;
    const waiting = this.#queue.flatMap((w) => (w.seq ? [w.seq - 1] : []));
    const to = ends && this.#taken ? { to: Math.min(this.#taken, ...waiting) } : {};
    const next = ends && ev.data?.kind === 'stopped' ? this.#queue.find((w) => w.kind === 'user' && w.seq)?.seq : 0;
    return { ...ev, data: { ...ev.data, ...by, ...to, ...(next ? { waits: next } : {}), ...this.#mark(ev.type) } };
  }

  /**
   * An event for scope's conversation, decided in the lock: the open one's as #log writes it; another's straight into its log, counted by no turn
   * here (a held card in the conversation left), and taken by its transcript if it is being opened. @param {string} scope @param {Parameters<typeof record>[2]} ev
   */
  #logIn(scope, ev) {
    return this.#serially(async () => {
      const open = scope === (this.#target ?? ME);
      if (open && scope === this.scope) return this.#write(ev);
      const e = await record(this.store, scope, { now: this.#stamp(scope), ...this.#marked(ev, scope === this.scope) });
      if (!open) this.#emit('event', e); // heard as a held wake's writer's are (#keptIn): a draft is named by a spoken line, live mode follows its rows
      else {
        if (scope === this.scope) this.#joinLate(e);
        else this.#late.push({ e });
        // The other half reads this conversation too, and may have read it before this entry (Halves opens both at once): #write's path tells it, this one must too
        // (observe holds it for an open under way), or Koe's next turn doesn't know annai showed the reminder this entry is.
        await this.#half.logged?.(e, { texts: {}, images: [] });
      }
      return e;
    });
  }

  /** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  #serially(fn) {
    return this.#half.serial ? this.#half.serial(fn) : fn();
  }

  /** @param {Wake} w */
  #reason(w) {
    /* en */
    if (w.kind === 'user') return 'the user wrote';
    /* en */
    if (w.kind === 'heard') return 'the user spoke';
    /* en */
    if (w.kind === 'plugin') return `the plugin ${w.plugin ?? ''}: ${w.text}`;
    return told(w);
  }

  /**
   * Logs wakes: a user's text as msg.user, anything else as a wake reason. Into the open conversation,
   * or with log, into another one. @param {Wake[]} wakes @param {string} wakeId @param {boolean} meanwhile
   * @param {{ log?: (ev: Parameters<typeof record>[2]) => Promise<unknown>, trip?: string | null, handover?: string | null }} [o] trip: the trip paths
   *   in photos refer to; handover: at a turn's start (#steps), the hand-over the turn works on, null for none, named on its wake's record (the
   *   Conversation's Undo line follows her lines while her turn works on its hand-over); a wake no turn takes now (kept, stopped) names none
   */
  async #logWakes(wakes, wakeId, meanwhile, { log = (ev) => this.#log(ev), trip = this.trip, handover } = {}) {
    try {
      const reasonOf = (/** @type {Wake} */ w) => ({
        kind: w.kind, text: told(w), ...(w.plugin ? { plugin: w.plugin } : {}), ...(w.files?.length ? { files: w.files } : {}), ...(w.titles?.length ? { titles: w.titles } : {}),
        ...(w.handover ? { handover: w.handover } : {}), ...(w.recap ? { recap: w.recap } : {}), ...(w.fleeting ? { fleeting: true } : {}), ...(w.again ? { again: true } : {}),
      });
      const theirs = (/** @type {Wake} */ w) => w.kind === 'user' || w.kind === 'heard';
      // Her recap is her line, shown where it is written: below the user's line it came with (a move's arrival).
      const below = wakes.some((w) => theirs(w) && !w.logged) ? wakes.filter((w) => w.recap) : [];
      const first = wakes.filter((w) => !below.includes(w));
      const reminders = wakes.flatMap((w) => w.fallbacks ?? []).flatMap((r) => (r.cue ? [] : reminderData(r) ?? [])); // a cue is hers
      const carried = reminders.length ? { reminders } : {};
      if (!meanwhile) await log({ type: 'wake', actor: 'system', data: { id: wakeId, reasons: first.map(reasonOf), ...(handover !== undefined ? { handover } : {}), ...carried } });
      else {
        // A cue already in the log (a review, "Koe answered the user") is still a line here: "woke for" gives it only once.
        const others = first.filter((w) => !theirs(w) && (!w.logged || w.kind === 'cue'));
        if (others.length || reminders.length) await log({ type: 'wake', actor: 'system', data: { id: wakeId, meanwhile: true, reasons: others.map(reasonOf), ...carried } });
      }
      for (const w of wakes) {
        if (w.logged) continue;
        if (w.kind === 'heard' && w.heard) {
          await this.#logHeard(w.heard, { wake: wakeId, meanwhile, gate: w.gate, sent: this.#sentLate(w.sent, trip ?? ME) }, log);
          w.logged = true;
          continue;
        }
        if (w.kind !== 'user') continue;
        const { images, blobs } = w.photos?.length ? await this.#userPhotos(w.photos, trip) : { images: [], blobs: [] };
        const handed = { ...(w.handed?.length ? { handed: w.handed } : {}), ...(w.handover ? { handover: w.handover } : {}), ...(w.fromScope ? { from: w.fromScope } : {}) };
        await log({ type: 'msg.user', actor: 'user', data: { wake: wakeId, ...this.#lineAs(w, trip ?? ME), ...(meanwhile ? { meanwhile: true } : {}), ...(images.length ? { images } : {}), ...(w.claim ? { claim: w.claim } : {}), ...(w.chose ? { chose: true } : {}), ...handed }, texts: [['text', w.text]], blobs });
        w.logged = true; // a batch that fails later writes this line once
      }
      if (below.length) await log({ type: 'wake', actor: 'system', data: { id: wakeId, meanwhile: true, reasons: below.map(reasonOf) } });
      // Every wake record is written, a recap's last: the files' held copies are let go, by the half that reads files (Koe's record of the same wake settles nothing).
      if (this.#half.name !== 'koe') for (const w of wakes) if (w.kind === 'file' && w.line) this.holdLine({ line: w.line, text: '' }, w.scope ?? this.scope);
    } catch (e) {
      this.#unsaved(wakes, e);
      throw e;
    }
  }

  /**
   * No write kept these lines and they are dropped, with a card: each one's held copy is let go (holdLine), a tap's or a photo's too, or a later start would
   * send again what they were told wasn't kept, and may have sent again by hand. Their typed words go back, never held (unsaved: the words joined by newlines, the
   * error), off the queue, and marked, so a line comes back once. What becomes of the failure is the caller's: most throw it on, #drain says it.
   * @param {{ kind?: string, typed?: boolean, text?: string, logged?: boolean, line?: string, scope?: string }[]} lines @param {unknown} e
   */
  #unsaved(lines, e) {
    for (const w of lines) {
      if (w.logged || !w.line || w.kind === 'file') continue; // files stay held: the next page's open queues them again
      this.holdLine({ line: w.line, text: '' }, w.scope ?? this.scope);
      this.#dropped.add(w.line);
    }
    const owed = lines.filter((w) => w.typed && w.text && !w.logged);
    if (!owed.length) return;
    this.#queue = this.#queue.filter((w) => !owed.includes(w));
    for (const w of owed) w.typed = false;
    this.#emit('unsaved', { words: owed.map((w) => w.text).join('\n'), error: e });
  }

  /**
   * A write nobody waits on failed (a wake kept for a conversation that isn't open, what a Stop stopped, a reminder's entry, a heard line's route, her
   * words said on a call that never ran (#cutSpeech) and the chatter written in between her steps (neither stops her turn), a turn's end records; the halves' and a
   * live session's through notSaved): a card says so, with the
   * error, so main.js shows the storage card in its place for a full phone, once for an error the dock showed already (typed words given back). Never rejects.
   * @param {unknown} e
   */
  #notSaved(e) {
    return this.#notice({ tone: 'warn', title: t`Something for Shiori wasn't saved`, body: String(/** @type {any} */ (e)?.shown ?? thrownWords(e)), error: e }).catch(() => {});
  }

  /**
   * The request copies of the photos a user sent (a crop when they chose a part), and the bytes to
   * keep with their message (spec §4.8, §4.9). A path that isn't a stored photo is left out. Each keeps the words she reads before it (told), as
   * written, so its requests stay the same.
   * @param {SentPhoto[]} photos @param {string | null} trip
   */
  async #userPhotos(photos, trip) {
    /** @type {{ hash: string, mediaType: string, path: string, region?: number[], told: string }[]} */
    const images = [];
    /** @type {{ hash?: string, bytes?: Uint8Array, type: string }[]} */
    const blobs = [];
    for (const p of photos) {
      try {
        const { scope, path } = resolvePath(p.path, trip);
        const got = await this.ws.read(scope, path);
        if (!got || !got.entry.type.startsWith('image/')) continue;
        const m = got.entry.meta ?? {};
        const source = sourceOf(got.entry);
        const healed = p.region && m.width && m.height ? healRegion(p.region, m.width, m.height) : null;
        const sent = await this.#copy(source, healed?.crop, trip ?? ME);
        images.push({ hash: sent.hash, mediaType: sent.mediaType, path: p.path, ...(healed ? { region: healed.used } : {}), told: /* en */ `[annai] ${photoLine(quote(p.path), source, sent, healed)}.` });
        blobs.push(sent.data ? { bytes: fromBase64(sent.data), type: sent.mediaType } : { hash: sent.hash, type: sent.mediaType });
      } catch (e) {
        // Not dropped quietly: the user hears which photo didn't go, and why (spec §17).
        await this.#notice({ tone: 'warn', title: t`A photo wasn't sent to Shiori`, body: sentences(t`${p.path}: ${String(/** @type {any} */ (e)?.shown ?? thrownWords(e))}`, t`The message went without it.`),
          error: e, said: sentences(t`A photo wasn't sent to Shiori`, t`The message went without it.`) });
      }
    }
    return { images, blobs };
  }

  /** @param {Wake[]} wakes */
  async #turn(wakes) {
    const wakeId = newId('w');
    const abort = new AbortController();
    // The turn's own from here, before anything it awaits: a Stop or an open while it sets up is this turn's.
    this.#abort = abort;
    this.#userStop = false;
    this.#cutByOpen = this.#cutWaiting = this.#cutSaying = this.#cutMoved = this.#annais = this.#userIn = this.#cutAway = false;
    this.#addOn = wakes.every((w) => w.fleeting);
    this.#running = null;
    this.#work = null; // each turn its own work: a stopped turn's "Working on …" does not show under the next turn's setup
    this.#facts = { finalText: '', told: false, slept: false, closed: false, spoke: false, aloud: wakes.some((w) => w.window), until: Math.max(0, ...wakes.map((w) => w.window ?? 0)), wrote: false, answeredAt: null, kinds: wakes.map((w) => w.kind), toldAt: 0 };
    this.#turning = true;
    try {
      await this.#workOutVoice(wakes);
      this.#heardBy = null;
      // Shiori became two halves, or one again.
      if (this.transcript.half !== this.#rules()) await this.#serially(() => this.reread());
      // Calls a turn left open (the phone refused their results, or an open's repair) get them before this turn's first line, so its requests hold
      // what comes after them (spec §6.7). Refused, the turn stops as at its first write.
      await this.#serially(() => repair(this.store, this.scope, this.transcript, this.#mark('tool.result')));
    } catch (e) {
      this.#turning = this.#addOn = false;
      await this.#showOwed(wakes, abort); // a read the phone fails before the steps: what the turn owes is shown all the same
      throw e;
    }
    let ok = false;
    try {
      ok = await this.#steps(wakes, wakeId, abort).catch(async (e) => {
        await this.#showOwed(wakes, abort);
        throw e;
      });
      await this.#paused(abort);
    } finally {
      // The turn's thinking and kept now blocks end with it (the keep-reasoning design §1).
      this.transcript.dropKept();
      const by = this.#by; // for what the other half is told of this turn once it has ended (Kokoro's final text)
      this.#by = null;
      await this.#afterTurn(ok, wakeId, by).catch((e) => this.#notSaved(e)); // the chatter heard and the words written down: the user's lines
      // A turn that worked takes down the cards about a model failing; a turn of the user's that spoke to them, the card about
      // her saying nothing in its conversation (not a reminder's turn, nor another conversation's). The recap's own card goes as it is told (#steps).
      if (ok) {
        this.#emit('clear', 'model');
        if (this.#facts.spoke && wakes.some(isTheirs)) this.#emit('clear', `silent:${this.scope}`);
      }
      this.#turning = this.#addOn = false;
      try {
        this.#half.ended?.({ wakeId, ok, cut: abort.signal.aborted, ...this.#facts, by });
      } catch (e) {
        console.warn(/* en */ 'the end of a turn failed', e);
      }
    }
  }

  /**
   * A turn that threw, in its setup or its steps (a write the phone refused, a read it failed), shows what it still owes before the failure goes on to
   * #drain's card: no turn takes it up again, and the reminders are annai's to show (spec §11.3). The one place for every way a turn stops short: the list is
   * taken once, the one the turn keeps (#owedNow: the end's own remind takes it first, so a failure after that shows nothing twice, and one she reached the user
   * after is settled), or, when it stopped before it had one (its setup, its first write, a read before the list), its wakes' own. A wake queued behind it
   * keeps its own: it gets its own turn at once (#drain), which shows them if it stops too (a line typed for it goes back to the box instead: #drain's catch, #unsaved). A cue is shown too, as at the turn's end when no model answered.
   * Not on a page being left: a card there reaches no one.
   * @param {Wake[]} wakes @param {AbortController} abort
   */
  async #showOwed(wakes, abort) {
    const list = this.#owedNow ? this.#owedNow() : wakes.flatMap((w) => w.fallbacks ?? []);
    if (this.#leaving) return;
    if (list.length) await this.remind(list, this.scope, abort.signal.aborted && this.#userStop ? { silent: true } : {});
  }

  /**
   * A cut that lets the turn go as the released app did (the user's choices of 2026-11-11): one waiting on the user, whose next line
   * answers her; one annai started by itself (GPS on, a reminder or watch, a catch-up, a plugin) that the user didn't answer; and one whose
   * card the user answered Open, carrying on in that trip (open_trip). Only a turn the user started or answered, cut at work, is picked up. Her
   * add-on alone, cut out of view (away), is let go too.
   */
  #lettingGo() {
    return !this.#userStop && !this.#leaving && (this.#cutAway || (this.#cutByOpen && (this.#cutMoved || this.#cutWaiting || (this.#annais && !this.#userIn))));
  }

  /**
   * A turn cut by opening another conversation, and left undone, says so in the one left and in a toast: she was in the middle of something, and
   * the turn is taken up when the user comes back (the stop itself is as it was). Not an error with a wake, which would end the turn.
   * @param {AbortController} abort
   */
  async #paused(abort) {
    if (!abort.signal.aborted || !this.#cutByOpen || this.#userStop || this.#leaving) return;
    this.#cutByOpen = false;
    // Only a turn the cut left undone, which this half takes up again (Koe's only when Kokoro had no turn to say it): one that had finished is not paused.
    if (!this.transcript.unanswered) return;
    this.#leftOwing.set(this.scope, 'cut');
    if (this.#half.paused?.() === false) return;
    // The log keeps annai's English; the Conversation makes its line from the entry's type.
    await this.#log({ type: 'paused', actor: 'system', data: { text: /* en */ 'Shiori was in the middle of something. She picks it up when you come back.' } });
    await this.#notice({ tone: 'info', title: t`Shiori was in the middle of something. She picks it up when you come back.`, body: '', toast: true });
  }

  /**
   * A turn's steps (spec §6.2). @param {Wake[]} wakes @param {string} wakeId @param {AbortController} abort
   * @returns {Promise<boolean>} whether it worked: a model answered, and none failed
   */
  async #steps(wakes, wakeId, abort) {
    // The newest hand-over among its wakes, those that join included (join); else, for a turn of the user's (Try again among them),
    // one a failed turn left owed: never a reminder's or a note's turn, whose writes Undo would then take back.
    this.#handover = wakes.some(owesAnswer) ? this.transcript.owedHandover : null;
    this.#handovers = this.#handover ? [this.#handover] : [];
    // Its wake's record names the hand-over the turn works on, as join takes it below: the Conversation's Undo line follows it.
    await this.#logWakes(wakes, wakeId, false, { handover: handoverOf(wakes) ?? this.#handover });
    const settings = await this.settings();
    const cold = await this.#cold(settings);
    const fresh = await takeSnapshot({ ws: this.ws, registry: this.registry, trip: this.trip, personalityName: settings.personality, locale: this.voice?.locale });
    this.#snapshot = nextSnapshot(this.#snapshot, fresh, { cold });
    /** What woke her, then what joins her turn, until a request of hers has said it (the now block says each once). */
    const reasons = wakes.map((w) => this.#reason(w));
    // The user reordered the list (or changed it) since: their order applies from this turn, warm cache or not.
    const order = chatCandidates(await this.llm.config(), this.#half.role).join('\n');
    const reordered = this.#order !== null && order !== this.#order;
    this.#order = order;
    /**
     * The fallbacks of this turn's wakes that annai shows itself if no model answers (spec §11.3); a reminder's stays owed until
     * she reaches the user after it came, with speak, show or ask (a turn that only sleeps doesn't settle it).
     */
    let owed = wakes.flatMap((w) => w.fallbacks ?? []);
    /** The user's own message (or tap) is in this turn, and nothing has reached them since. */
    let theirs = wakes.some(owesAnswer);
    /** The recap they asked to hear, nothing having reached them since: where her model fails, the other half is handed it (#failed); where it gives nothing back, the card's Try again asks for it again. @type {Wake[]} */
    let recaps = [];
    /** Kokoro telling the user herself (direct) owes them what Koe passed on (it may have answered the rest), and a line Koe never had. */
    let passed = false;
    const direct = () => this.#half.koe?.() === 'direct';
    this.#annais = wakes.every(byAnnai);
    let reached = this.#reached;
    /** What had reached the user when the turn began: a tool call is asked for only until something more has. */
    const begun = this.#reached;
    /** She reached the user: what was owed before is settled. Checked before more wakes join, and at the end. */
    const settle = () => {
      if (this.#reached !== reached) {
        if (recaps.length) this.#emit('clear', `silent:${this.scope}:recap`); // told, whether it began the turn or joined it
        owed = [];
        theirs = passed = false;
        recaps = [];
        notes = [];
        wrote = false;
      }
      reached = this.#reached;
    };
    /**
     * What Koe owes the user, told or not (spec §6.8), which only reaching them settles: Kokoro's notes meant for them, and a
     * message of theirs that reached it inside its wait. @type {Wake[]}
     */
    let notes = [];
    /**
     * Her turn ended by its own rule (asleep, back to sleep, or in words with nothing more asked of her, and no call of its last reply cut), or
     * annai took the notes Koe owed (#owing, at a switch or Start fresh: nothing is left for her turn to do). The record is written when this
     * holds, !cutOwing, and not after a silent reply that left the user unanswered.
     */
    let ended = false;
    this.#owing = () => {
      this.#takeBack(); // an open takes what she owed before its Stop comes
      // Not those she has reached the user with since: only a count that rose settles. A line taken back before its write counted it (#saying is set first) leaves the
      // count below `reached`, and the write adds it back: no reaching, and settling would clear what she owed.
      if (this.#reached > reached) settle();
      const taken = notes;
      notes = [];
      if (taken.length && !unanswered()) ended = true; // annai shows them (a switch, Start fresh): nothing is left for her turn to do
      return taken;
    };
    let wrote = false;
    /** Her replies in a row that only spoke: no other or failed call, no words of theirs (heard, or typed: answeredAt), no note to Koe, no tool of her model's. */
    let spoke = 0;
    this.#noteOwed = () => notes.length > 0 && this.#reached === reached;
    this.#owedNow = () => {
      settle();
      const taken = owed;
      owed = [];
      return taken;
    };
    // A speak line cut while it is said, the turn going on, was written whole and counted, so nothing else would show what it owed: its reminders show here, silently
    // (U160), and their entry settles them. Kokoro's notes it may have carried are not shown: annai can't tell which, and the chat Koe's later lines may deliver them.
    this.#owedCut = () => {
      if (owed.length) this.#remindCounted(owed, this.scope, { unsaid: true, silent: true });
      owed = [];
    };
    const owes = () => notes.length > 0 || wrote;
    /**
     * The user's own words wait for an answer: their message, or their answer to her question or a line they typed into her wait, that nothing she
     * has made reached them since (unless the turn told the other half), or what they wrote in Koe's wait.
     */
    const wordless = () => wrote || (((direct() ? passed : theirs) || this.#facts.answeredAt === this.#reached) && !this.#facts.told);
    /** Those, or the recap they asked to hear, the other half told nothing since it came (toldAt): what was passed on before says nothing of it. */
    const unanswered = () => wordless() || (recaps.length > 0 && this.#facts.toldAt <= this.#facts.kinds.lastIndexOf('recap'));
    /**
     * Wakes joining the turn (first: those that began it): what they owe; not a note a reply that reached the user had read already (a
     * wake can trail its note). A hand-over the turn takes up here (one that joins it, or one still owed that the user's words take up) is
     * written where it is taken up, after the lines that joined: a wake record of the turn that names it, as the turn's first names the one
     * it began with (the Conversation's Undo line follows it from there). @param {Wake[]} more @param {boolean} [first]
     */
    const join = async (more, first = false) => {
      spoke = 0; // something new to answer
      this.#taken = this.transcript.to;
      if (!first) this.#half.joined?.(wakeId);
      const had = this.#handover;
      this.#handover = handoverOf(more) ?? this.#handover ?? (more.some(owesAnswer) ? this.transcript.owedHandover : null);
      for (const h of [this.#handover, ...more.map((w) => w.handover)]) if (h && !this.#handovers.includes(h)) this.#handovers.push(h);
      theirs ||= more.some(owesAnswer);
      recaps.push(...more.filter((w) => w.kind === 'recap'));
      // The newest of Koe's (by seq: take() puts the user's first) decides: a line it passed on is owed, one it answered ("never mind") ends that.
      const koes = more.filter((w) => w.from === 'koe').sort((a, b) => Number(a.seq) - Number(b.seq)).at(-1);
      passed = koes ? koes.kind === 'note' : passed || more.some(owesAnswer);
      const read = this.#reachedTo.scope === this.scope ? this.#reachedTo.to : 0;
      // An immediate note replaces the notes before it, begun or not, and a question of Kokoro's still waiting (tell_koe; §7.1, as in Live).
      const from = more.findLastIndex((w) => isForUser(w) && w.mode === 'immediate');
      if (from >= 0) notes = [];
      notes.push(...more.filter((w, i) => i >= from && isForUser(w) && !((w.seq ?? Infinity) <= read)));
      if (!first && this.#handover !== had) await this.#log({ type: 'wake', actor: 'system', data: { id: wakeId, meanwhile: true, reasons: [], handover: this.#handover } });
    };
    await join(wakes, true);
    let nudged = false;
    let silent = false;
    /** The turn was cut (an open, a Stop) while she still owed the user, before she was asked once more: that is no end, so no record. */
    let cutOwing = false;
    /** Steps since the cue that still owed the user (Koe's). */
    let after = 0;
    /** She is asked once more, in the same turn: what is owed, in words. */
    const cue = async () => {
      nudged = true;
      this.#facts.finalText = '';
      // A card's own ask is asked again as it was (note: where a Stop took the cards as it was written): NOTE_UNSAID would say the card never reached them.
      const cues = [...new Set(notes.map((w) => (w.why === 'card' ? String(w.bare ?? w.note) : NOTE_UNSAID))), ...(unanswered() ? [UNANSWERED] : [])];
      await this.#logWakes(cues.map((text) => ({ kind: /** @type {const} */ ('cue'), text })), wakeId, true);
      reasons.push(...cues);
    };
    /**
     * A turn that ends owing the user (spec §7.1): she is asked once more; true when she is. A second silent end is a card for
     * their own words, and annai's backstop for Kokoro's notes. Not for the half behind Koe, but direct. Cut then (an open or a Stop), she isn't
     * asked, and cutOwing keeps the record of an end the loop didn't reach out of the log.
     */
    const nudge = async () => {
      settle();
      if (!(this.#half.voice() || direct()) || !(owes() || unanswered())) return false;
      if (abort.signal.aborted) {
        cutOwing = true;
        return false;
      }
      if (nudged) {
        silent = true;
        return false;
      }
      await cue();
      return true;
    };
    const stuck = new Stuck();
    let steps = 0;
    let triedCompacting = false;
    /** The test of a request every model it went to refused: its PDFs as words, for the next request (below); models: those that refused it. @type {{ why: import('../llm/fallback.js').Why, words: string, files: Map<string, any>, models: Set<string> } | null} */
    let trial = null;
    // The real day's spend, read only when a Spend per day is set.
    const today = () => settings.budgets.spendPerDay ? spentToday(this.store, this.#real.now(), this.#real.timeZone()) : 0;
    let spent = await today();
    let answered = false;
    let failed = false;
    /** Calls of this turn sent with a tool call required while she hadn't reached the user. */
    let forced = 0;
    /** How often her turn went on past a sleep or a silence beside a failed call: AWAKE_MAX at most, so a model repeating one can't loop. */
    let woke = 0;
    /** What the turn's requests keep from its first step (the keep-reasoning design §3). @type {Frozen | null} */
    let frozen = null;
    /** Claude's thinking still goes back this turn: one flag stops it, for a change, a refusal or the size (§5, §6). */
    let thinking = true;
    /** The turn started cold: its first request is where housekeeping that is due runs, as nothing is cached to lose (spec §6.5). */
    let coldStart = cold;
    /** What the turn's requests have carried of it so far, in characters. */
    let keptSent = 0;
    const stopThinking = () => {
      thinking = false;
      this.transcript.dropKept();
    };
    for (;;) {
      if (abort.signal.aborted) break;
      const over = budgetStop({ budgets: settings.budgets, steps, spent });
      if (over) {
        const { title, body, ...stopped } = over;
        await this.#notice({ tone: 'warn', title, body });
        // The log keeps what stopped it, and annai's English for the Trace; the Conversation makes its words from the data.
        await this.#log({ type: 'error', actor: 'system', data: { kind: 'budget', ...stopped, wake: wakeId, message: budgetWords(stopped, true).body } });
        break;
      }
      // The voice changed hands mid-turn (Koe down, or back): this step follows it.
      if (this.#half.voice() !== this.#mayVoice) await this.#workOutVoice(wakes);
      // After housekeeping, or an import that replaced "me", the prefix starts over with a fresh snapshot (spec §6.2, §6.5).
      if (!this.#snapshot) this.#snapshot = await takeSnapshot({ ws: this.ws, registry: this.registry, trip: this.trip, personalityName: settings.personality, locale: this.voice?.locale });
      settle();
      const owing = owes();
      const { role } = this.#half;
      const snapshot = /** @type {import('./context.js').Snapshot} */ (this.#snapshot);
      // The turn's instructions, tools and level, as its first step had them; after housekeeping or an import, the system text from the new snapshot,
      // and no mark where the previous turn began (what was cached there belonged to the old prefix).
      /** @type {Frozen | null} */
      const was = frozen;
      const turn = was ? (was.snapshot === snapshot ? was : { ...was, snapshot, system: this.#systemFor(snapshot, was.shows), cacheAt: -1 }) : await this.#freeze(snapshot, wakeId);
      frozen = turn;
      const { tools, via, providerTools } = turn;
      const now = this.#nowFor(reasons);
      const reachedUser = this.#reached !== begun || this.#facts.told;
      const force = !providerTools.providerTools && ((owes() && this.#half.voice()) || !(reachedUser || forced >= FORCED_STEPS));
      const tail = await this.#tailFor(now);
      // What the request holds, read together: lines written later follow this reply. The log's refused PDFs first (#visible).
      await this.#loadKept(this.scope);
      const messages = turn.send(this.#visible(trial));
      const context = { from: this.transcript.from, to: this.transcript.to };
      const request = {
        ...buildRequest({ snapshot, system: turn.system, tools: turn.defs, transcript: { messages }, tail, cacheTtl: settings.cacheTtl }),
        ...(turn.cacheAt >= 0 ? { cacheAt: turn.cacheAt } : {}),
        // Kept apart from the cache mark, which housekeeping drops.
        photosFrom: this.transcript.windowFrom(turn.wake),
        ...providerTools, newestPhoto: this.transcript.newestPhoto, // a model that takes no photos gets older ones as words
        // She reaches the user only through tools: the model must call one, where its endpoint can say so (the nudge stays
        // the backstop). Not with the model's own search on: it answers in words, shown as written (G4).
        // Only until she has reached the user (or told the other half): after that, she may end in words.
        // Koe owing the user (Kokoro's note, their message in its wait) is forced until it reaches them, told or not.
        // Koe owing is bounded by its cue; any other forcing ends after FORCED_STEPS calls, and the nudge takes over.
        ...(force ? { toolRequired: true } : {}),
      };
      if (force && !reachedUser) forced++;
      const fingerprint = await prefixFingerprint(request, this.transcript.compaction);
      const window = (await this.#mainModel())?.contextWindow ?? null;
      // What the main models are sent: their photo limit of the pictures, each once.
      const sent = { ...request, messages: limitMedia(request.messages, (await this.#mainImages()).maxCount, request.photosFrom) };
      const estimate = estimateTokens(sent, (await this.#mainModel())?.providerId);
      const need = this.#half.housekeeping ? compactionNeed({ tokens: Math.max(estimate, this.#lastPrompt), window, threshold: settings.compaction.threshold }) : null;
      const tidy = coldStart;
      coldStart = false; // once a turn: its first request
      if (need === 'forced') {
        // The next request would overflow: housekeeping first, warm if the cache still is (spec §6.4, §6.5).
        const warm = this.#warmth.last ? this.#warmth.state(this.#warmth.last.modelId, fingerprint, this.now()).warm : false;
        const done = await this.#tidyUp(warm ? 'warm' : 'cold', { forced: true, frozen: turn }, wakeId);
        if (done === null) {
          failed = true;
          break;
        }
        if (done) {
          this.#snapshot = nextSnapshot(null, await takeSnapshot({ ws: this.ws, registry: this.registry, trip: this.trip, personalityName: settings.personality, locale: this.voice?.locale }), { cold: true });
          continue;
        }
      } else if (need === 'due' && tidy) {
        // Due, and the cache is cold already: the utility model summarizes the older part first, so the turn writes the shorter
        // conversation to the cache, not the whole one (spec §6.5). Not done (a failure says so on a card), the turn goes on as it is.
        const done = await this.#tidyUp('cold', {}, wakeId);
        if (done === null) break; // cut short (a tap, an open, leaving): the turn ends
        if (done) {
          this.#snapshot = nextSnapshot(null, await takeSnapshot({ ws: this.ws, registry: this.registry, trip: this.trip, personalityName: settings.personality, locale: this.voice?.locale }), { cold: true });
          continue;
        }
      }
      const prefer = !reordered && this.#warmth.last && this.#warmth.state(this.#warmth.last.modelId, fingerprint, this.now()).warm ? this.#warmth.last.modelId : undefined;
      this.#cut = false;
      this.#noteCut = false;
      this.#wentToSleep = false;
      this.#streaming = '';
      if (abort.signal.aborted) break; // a Stop while this request was prepared: no Thinking… (and no call) for a stopped turn
      this.#setState('thinking');
      /** @type {any} */
      let result;
      const cut = new AbortController();
      const before = this.#reached;
      /** This call's readings, for its second pass: one per file, the same file twice or for the next model. @type {Map<string, Promise<import('./reading.js').Reading>>} */
      const readMemo = new Map();
      try {
        this.#half.calling?.(context);
        this.#calling = true;
        this.#callCut = cut;
        result = await this.llm.call({
          role, request, level: turn.level, signal: anySignal([abort.signal, cut.signal]), scope: this.scope, prefer,
          // Each reply as its provider returned it, to send back within the turn (the keep-reasoning design §4).
          keepNative: true,
          // On every reply: the hand-over the turn carries (null for none), and that the loop logs the turn's end (turn.end; transcript.js).
          record: { tag: this.#half.tag, ...this.#mark('model.turn'), wake: wakeId, prefix: fingerprint.slice(0, 16), context, keepParts: true, handover: this.#handover, endLogged: true },
          repairImages: (/** @type {ProviderError} */ err, /** @type {string} */ modelId, /** @type {any} */ req) => this.#repair(err, modelId, req, wakeId),
          onEvent: (/** @type {any} */ ev) => this.#streamed(ev, wakeId),
          ...(this.voice ? { speech: this.voice.resolver(this.scope, wakeId, undefined, this.#shared) } : {}),
          ...(this.#voiceNow ? { firstOutputMs: await this.#firstWordsMs(role) } : {}),
          // What this conversation has kept of its files, for a model that can't take one.
          readings: (/** @type {string} */ hash, /** @type {boolean} */ sees) => this.#keptNow(hash, sees),
          // Her own call: when every model she could use rests, the one rested longest is asked anyway (§9.6).
          askResting: true,
          // And when every model was passed over for a heard line nothing could hear for it, they are asked again with it as not transcribed (§10.3):
          // Kokoro's call always; Koe's when Kokoro's settings give her no ear (#kokoroCanHear) or her last call failed (Half.kokoroDown). Else Koe's call fails
          // quietly, and Kokoro's call hears the line, or answers it as not transcribed.
          standIn: this.#half.name !== 'koe' || Boolean(this.#half.kokoroDown?.()) || !(await this.#kokoroCanHear()),
          ...(this.#shared ? { shared: true } : {}),
          // The second pass reads a file for a model that can't take it, which waits on its readers' models: not Koe's, who answers at once (§7.2).
          ...(this.#half.name === 'koe' ? {} : { read: (/** @type {any} */ part, /** @type {any} */ model, /** @type {AbortSignal | undefined} */ signal) => this.#readFor(part, model, signal ?? abort.signal, wakeId, readMemo) }),
        });
        // Who answered: Shiori's lines from this call's tools carry it (the Conversation names the model under each).
        this.#by = { name: result.answeredBy, first: result.first ?? null, tried: Boolean(result.tried) };
      } catch (e) {
        this.#callCut = null;
        this.#calling = false;
        this.#flush();
        if (this.#rereadDue) {
          this.#rereadDue = false;
          await this.#serially(() => this.reread());
        }
        const said = await this.#cutSpeech(wakeId, /** @type {any} */ (e)?.by ?? null);
        // Cut in by an immediate note: the turn goes on with what is queued, and knows what it had said.
        if (cut.signal.aborted && !abort.signal.aborted) {
          // The call that was cut was made, and may be billed: a step of this wake, and what its trace says it cost (a cut and a call again would run past the budgets).
          steps++;
          spent = await today();
          if (said && this.#noteCut) this.#push({ kind: 'cue', text: /* en */ `a note stopped you after: ${said}` });
          // Her line, begun, is written cut and settles nothing, so the reminders stay owed for the call that goes again.
          this.#noteCut = false;
          const more = this.#take(true);
          settle();
          if (more.length) {
            this.#addOn = false;
            owed.push(...more.flatMap((w) => w.fallbacks ?? [])); // before the write: a refused write shows them (#showOwed)
            await this.#logWakes(more, wakeId, true);
            reasons.push(...more.map((w) => this.#reason(w)));
            this.#facts.kinds.push(...more.map((w) => w.kind));
            this.#annais &&= more.every(byAnnai);
            await join(more);
          }
          continue;
        }
        // The test's own refusal ends it: it is never tested.
        const tested = trial !== null;
        trial = null;
        const refusers = !tested && e instanceof AllFailedError ? refusedBy(e.attempts) : null;
        const pdfs = new Map(refusers ? sent.messages.flatMap((m) => m.parts).flatMap((p) => (p.type === 'document' && p.hash ? [[p.hash, p]] : [])) : []);
        // "Request too long" from a model (every model failed): compact first, then try once more (spec §9.6), also for a request that carries PDFs, before
        // the test below: the conversation may be what was too long, and the PDF then answers in this turn, unmarked. Not for a request the test would take
        // that holds whole only PDFs this half marked before a summary or fresh start (#loadKept), whatever for: taken as ones a summary won't make room for.
        const tooLong = this.#half.housekeeping && e instanceof AllFailedError && e.attempts.some((a) => a.outcome === 'context' || a.outcome === 'too-long');
        if (tooLong && !triedCompacting && !(pdfs.size && [...pdfs.keys()].every((hash) => this.#kept.earlier.has(hash)))) {
          triedCompacting = true;
          const done = await this.#tidyUp('cold', { forced: true }, wakeId);
          if (done === null) {
            failed = true;
            break;
          }
          if (done) continue;
        }
        // Every model the request went to refused it (refusedBy), and it carried PDFs whole (spec §4.8, §9.9): a provider's words don't say which
        // part, so it goes once more with them as words. Answered by a model that refused it (in Kokoro's half one asked with the PDF's reading counts), the PDFs are taken as the cause (#pdfRefused);
        // refused too, they weren't (in Kokoro's half a request too long has had its housekeeping, before the test or, for one tested at once, after it); answered by another model, nothing is known, and nothing is marked.
        if (refusers && pdfs.size) {
          const own = await this.#whyOf(e);
          // What the refusing models said, not those passed over.
          const why = { attempts: (own.attempts ?? []).filter((a) => REFUSALS.includes(a.outcome)) };
          trial = { why, words: whyWords(why, true), files: pdfs, models: refusers };
          continue;
        }
        await this.#failed(e, wakeId, this.#cut ? [] : recaps); // a tap stopped her on it: nobody tells it after that
        failed = true;
        break;
      }
      this.#callCut = null;
      // The test's request answered: by a model that refused the whole one, the PDFs are taken as the cause; by another, nothing is known.
      if (trial) {
        if (trial.models.has(result.modelId)) await this.#pdfRefused(trial, wakeId);
        trial = null;
      }
      reasons.length = 0; // the model has read them
      steps++;
      this.#heardBy = result.modelId;
      answered = true;
      owed = owed.filter((r) => !r.cue);
      // The answering call's own prompt, not the turn's sum with calls that failed; none from one that ran the provider's own tools (replyPrompt).
      this.#lastPrompt = replyPrompt(result.reply.usage);
      spent += result.cost ?? 0;
      const model = await this.#model(result.modelId);
      if (model) this.#warmth.note(result.modelId, fingerprint, TTL_MS[ttlFor(model, settings.cacheTtl)], this.now());
      if (this.#half.housekeeping && compactionNeed({ tokens: Math.max(estimate, this.#lastPrompt), window: model?.contextWindow ?? null, threshold: settings.compaction.threshold })) this.#due = true;
      // A request whose thinking couldn't go (something before it changed) or was refused stops it for the rest of the turn; else this
      // reply keeps the now block its request ended with and the reply as it came, until the turn ends or the requests have carried KEPT_SENT_MAX.
      if (result.reply.natives) stopThinking();
      const keep = thinking && result.reply.native ? { now: tail, native: result.reply.native } : null;
      await this.#applyTurn(result.reply, wakeId, keep);
      if (thinking && (keptSent += this.transcript.keptBytes()) > KEPT_SENT_MAX) stopThinking();
      await this.#grounded(result.reply.attribution, wakeId);
      // A tool of her provider's own (a search, a page opened) is in no call of hers: its part in the reply, or the count where none is kept.
      let only = !result.reply.parts.some((/** @type {any} */ p) => p.type === 'provider') && !Object.values(result.reply.usage?.serverTools ?? {}).some(Number);
      if (!only) spoke = 0; // at once: a paused reply goes no further
      const calls = result.reply.parts.filter((/** @type {any} */ p) => p.type === 'tool_call');
      this.#half.replied?.(calls.map((/** @type {any} */ c) => c.name));
      if (!calls.length) {
        if (result.reply.stop === 'pause') continue;
        stuck.cut(calls); // a reply with no call: none in a row any more
        this.#facts.finalText = String(result.reply.text ?? '').trim();
        if (await nudge()) continue;
        ended = true;
        break;
      }
      const sleeping = calls.some((/** @type {any} */ c) => c.name === 'sleep');
      // Sleep last. Behind a Koe who talks, a card of hers goes before the speak, ask or tell_koe written just before it: a note beside one finds it on the screen (Halves'
      // #cards), else Koe put its question up again herself (real Gemini 3.8 Live). Never before a write or a look-up: a card may tell of what that did.
      /** @type {any[]} */
      const ordered = [];
      for (const c of [...calls.filter((/** @type {any} */ x) => x.name !== 'sleep'), ...calls.filter((/** @type {any} */ x) => x.name === 'sleep')]) {
        let at = ordered.length;
        if (c.name === 'show' && this.#behindKoe) while (at && NOTES.includes(ordered[at - 1].name)) at--;
        ordered.splice(at, 0, c);
      }
      let stop = false;
      let endTurn = false;
      /** A call of this reply failed: neither its sleep nor a silence ends the turn (AWAKE_MAX a turn), so she reads the error and has another step. */
      let broke = false;
      /** This step's readings: two reads of one file in one reply read it once. @type {Map<string, Promise<import('./reading.js').Reading>>} */
      const reads = new Map();
      this.#asked = false;
      let cutCall = false;
      for (const [i, c] of ordered.entries()) {
        const rest = ordered.slice(i + 1);
        // speak doesn't listen when a call after it does (spec §7.1, §10.7): right after it, her question with buttons or a wait; for Koe (listenLast), any later wait or tell_kokoro.
        const next = rest[0]?.name;
        const more = next === 'ask' || next === 'wait' || (Boolean(this.#half.listenLast) && rest.some((/** @type {any} */ x) => x.name === 'tell_kokoro' || x.name === 'wait'));
        // Her question still to come, before any wait: a line a tap cut listens first, whatever else is in the reply (#say).
        const asks = rest.find((/** @type {any} */ x) => x.name === 'ask' || x.name === 'wait')?.name === 'ask';
        const goesOn = broke && woke < AWAKE_MAX;
        // A sleep that doesn't run says why: a call failed, or her question came back (the user's answer is in its result, which she reads first).
        const awake = c.name === 'sleep' ? (goesOn ? AWAKE : this.#asked ? ANSWERED : '') : '';
        // Held only while her turn goes on: a held note, or her own words with the voice off, her sleep then ended reached no one. Behind Koe her card goes up
        // itself, so it is held as her words and cards are with the voice off.
        const unsent = broke && (direct() ? ['speak', 'show', 'ask'] : this.#behindKoe ? [...NOTES, 'show'] : ['tell_koe']).includes(c.name) && (!sleeping || goesOn);
        this.#running = { last: !goesOn && !ordered.slice(i + 1).some((/** @type {any} */ x) => x.name !== 'sleep'), talks: TALKS.includes(c.name) };
        const output = await this.#runCall(c, tools, { wakeId, signal: abort.signal, model, sleeping, providerOff: via.off, more, asks, last: i === ordered.length - 1, reads, awake, unsent });
        this.#running = null;
        if (breaks(c.name, Boolean(output.isError))) broke = true;
        // A refused tell_koe too, where she tells the user herself: she reads that it told no one, and only she knows whether they have those words. What she
        // told Koe earlier in the turn answers nothing they have written since.
        if (c.name === 'tell_koe' && output.isError && direct()) {
          broke = true;
          this.#facts.told = false;
        }
        if (abort.signal.aborted && output.isError && c.name !== 'sleep') cutCall = true;
        if (output.endTurn && goesOn) woke++; // a silence would end her turn on "I've added it", the error unread
        else if (output.endTurn) endTurn = this.#wentToSleep = true;
        if (stuck.see(c.name, c.input, output.content)) stop = true;
        only &&= c.name === 'speak' && !output.isError && !output.heard && !output.told && this.#facts.answeredAt !== this.#reached; // told: a note to Koe
      }
      if (stuck.cut(calls)) stop = true;
      spoke = only ? spoke + 1 : 0;
      // Such replies end her turn as a sleep does, with no card, the same words each time too. Not one told in parts: a recap, or reminders (several due at once).
      if (spoke >= SPOKE_MAX && !this.#facts.kinds.some((k) => ['recap', 'trigger', 'catch-up'].includes(k))) { endTurn = this.#wentToSleep = true; stop = false; }
      const asleep = sleeping && !this.#asked && !(broke && woke < AWAKE_MAX);
      if (sleeping && broke) woke++;
      if (asleep) this.#facts.slept = true;
      if (asleep && calls.some((/** @type {any} */ c) => ['speak', 'show', 'ask'].includes(c.name))) this.#facts.closed = true; // sleep alone, or with a note told already, leaves the window open
      if (this.#reached !== before) this.#reachedTo = { scope: this.scope, to: context.to };
      // Koe says it has told the user what Kokoro's notes say already: annai doesn't say them again, but shows them on a silent card, as for a live Koe
      // (the user's pick, "Show it silently"): her word alone settles nothing. Those she reached the user after are settled (settle).
      if (ordered.some((/** @type {any} */ c) => c.name === 'already_told')) {
        settle();
        if (notes.length) this.#half.left?.(notes, true);
        notes = [];
      }
      // The user wrote inside Koe's wait: its answer is owed, whatever Koe asked of Kokoro meanwhile.
      if (this.#facts.wrote) {
        this.#facts.wrote = false;
        settle();
        wrote = true;
      }
      if (stop) {
        await this.#notice({ tone: 'warn', title: t`Shiori stopped: she got stuck`, body: t`Ask her to go on, or ask again in other words.` });
        await this.#log({ type: 'error', actor: 'system', data: { kind: 'stuck', wake: wakeId, message: /* en */ 'Shiori stopped: she got stuck' } });
        break;
      }
      // A step that began owing the user and went on without reaching them: the cue comes now, not only when Koe ends, and two
      // steps more at most follow it before annai's backstop (a Koe that kept asking Kokoro was forced 25 times).
      if (owing && !asleep && !endTurn && !abort.signal.aborted && this.#half.voice()) {
        settle();
        if (owes() && !nudged) await cue();
        else if (owes() && ++after >= AFTER_CUE) {
          silent = ended = true; // annai's backstop shows what Koe still owes
          break;
        }
      }
      if (abort.signal.aborted && (cutCall || !(asleep || endTurn))) break; // cut at its work: no end, so it is taken up
      if ((asleep || endTurn) && !(await nudge())) {
        ended = true;
        break;
      }
      await this.#writeChatter(wakeId);
      for (let ms; !abort.signal.aborted && (ms = this.#half.hold?.(this.#queue, true) ?? 0) > 0;) await this.#look(ms);
      if (abort.signal.aborted) break; // a Stop in that wait: what they sent meanwhile gets a turn of its own
      const more = this.#take(true);
      settle();
      if (more.length) {
        this.#addOn = false;
        owed.push(...more.flatMap((w) => w.fallbacks ?? [])); // before the write: a refused write shows them (#showOwed)
        await this.#logWakes(more, wakeId, true);
        reasons.push(...more.map((w) => this.#reason(w)));
        this.#facts.kinds.push(...more.map((w) => w.kind));
        this.#annais &&= more.every(byAnnai);
        await join(more);
      }
    }
    settle();
    // Kokoro's notes for the user, and Koe never passed them on: annai shows what it can of them itself (spec §6.8), once. A turn Start
    // fresh stopped shows their words above its divider.
    const unsaid = notes;
    notes = [];
    if (unsaid.length && !this.#leaving && !failed) {
      if (abort.signal.aborted) { if (this.#still) this.#half.left?.(unsaid); }
      else if (await this.#half.unsaid?.(unsaid)) silent = false;
    }
    // The turn's end, written once, where it is known: the log's reader takes it from this record, never from her reply's words.
    if (ended && !cutOwing && !(silent && unanswered())) await this.#log({ type: 'turn.end', actor: 'system', data: { wake: wakeId, handover: this.#handover } });
    if (silent && unanswered()) {
      // A line of theirs that waits is the next turn's, at once, and it answers both: no card then. The record is still this turn's end in the log, quiet, so no line of it either.
      const waits = this.#queue.some((w) => owesAnswer(w) && w.scope === this.scope);
      // Asked once more, she still said nothing: the user isn't left waiting in silence.
      const body = t`Her model finished without saying anything to you.`;
      const scope = this.scope;
      // The recap alone: the card asks for it again, and the Conversation has no note, whose Try again would ask about their last line. With words of theirs unanswered too, those come first: the recap has its own button.
      const again = wordless() ? undefined : recaps[0];
      // Two such cards from two conversations must tell apart: each names its own.
      const whose = scope === ME ? scopeTitle({ id: ME, title: '' }) : (await this.store.tx(['scopes'], 'readonly', (tx) => tx.getScope(scope)).catch(() => null))?.title;
      if (!waits) await this.#notice({ tone: 'warn', title: t`Shiori didn't answer`, body: whose ? t`${whose}: ${body}` : body, key: `silent:${scope}${again ? ':recap' : ''}`, actions: [{ label: t`Try again`, primary: true, run: () => { if (again) (this.#half.askAgain ?? this.wake.bind(this))(again); else this.tryAgain(scope); } }] });
      // The Conversation makes its line from the kind; the log keeps annai's English.
      await this.#log({ type: 'error', actor: 'system', data: { kind: 'silent', wake: wakeId, message: /* en */ 'Her model finished without saying anything to you.', ...(waits || again ? { quiet: true } : {}) } });
    }
    settle();
    // Woken to talk to them herself, as Koe can't, after she last told Koe: if she has said, asked or shown them nothing herself in this turn (a search card of her model's isn't that), what the log
    // still owes of her answers is owed here too, as at an opening. Her card or question counts for this turn alone: the log owes the answer still (Transcript #owing).
    // The log, not the transcript at hand: that one holds none of Koe's replies, so not which note a line of Koe's had read.
    if (this.kinds.slice(this.#facts.toldAt).includes('halves') && !this.#facts.spoke && !abort.signal.aborted) owed.push(...(await this.#load(this.scope)).owedReminders.filter((r) => r.answer));
    // A reminder the turn still owes is annai's to show: when no model said it, and at a cut (an open; the user's Stop, silently, as the Stop
    // stops her talking, not the reminder they set), so it reaches them now, once; a restart reads it as shown.
    const cut = abort.signal.aborted && !this.#leaving && (this.#userStop || this.#cutByOpen);
    if (owed.length && (cut || (!abort.signal.aborted && !this.#leaving))) {
      const list = owed;
      owed = []; // taken: a write of the end that fails after this must not show them again (#showOwed)
      await this.remind(list, this.scope, { unsaid: cut || (answered && !failed), ...(abort.signal.aborted && this.#userStop ? { silent: true } : {}) });
    }
    // The user stopped her: the turn is over, and opening the conversation again doesn't take it up (spec §6.7). Nothing to show.
    if (abort.signal.aborted && this.#userStop) await this.#log({ type: 'error', actor: 'system', data: { kind: 'stopped', wake: wakeId, message: STOPPED, quiet: true } });
    // Let go at an open (#lettingGo): written as settled, so no paused line shows and nothing is taken up.
    else if (abort.signal.aborted && this.#lettingGo()) {
      /* en */
      const message = this.#cutAway ? 'Let go: annai went out of view during her add-on, before the user joined in.'
        : this.#cutMoved ? 'Let go: the user chose to carry on in another trip; she answers them there.'
        : this.#cutWaiting ? 'Let go: another conversation was opened while she waited on the user; their next line answers her.' : 'Let go: another conversation was opened during a turn annai started by itself.';
      await this.#log({ type: 'error', actor: 'system', data: { kind: 'left', wake: wakeId, message, quiet: true } });
    }
    this.#owing = this.#owedNow = this.#owedCut = null;
    return answered && !failed;
  }

  /**
   * Housekeeping within a turn. When it fails a card says why; when the turn can't go on without it
   * (the next request would overflow), an error event ends the turn (a forced warm one that fails is first written cold: compact).
   * @param {'warm' | 'cold'} mode @param {{ forced?: boolean, frozen?: Frozen | null }} o @param {string} wakeId
   * @returns {Promise<boolean | null>} whether anything was compacted; null: failed (forced) or cut short; the turn ends
   */
  async #tidyUp(mode, o, wakeId) {
    try {
      return await this.compact(mode, o);
    } catch (e) {
      // Leaving the page, or a tap on Shiori that cut it short: nothing failed, so no card and no error.
      if (this.#leaving || (e instanceof ProviderError && e.kind === 'cancelled')) return null;
      const why = await this.#whyOf(e, mode === 'cold' ? 'utility' : 'main');
      const names = await this.#names();
      if (!o.forced) {
        await this.#notice({ tone: 'info', title: t`Shiori couldn't tidy up the conversation`, body: sentences(whyWords(why, false, { names }), t`She will try again later.`) });
        return false;
      }
      await this.#notice({ tone: 'warn', title: t`Shiori couldn't tidy up the conversation`, body: tidyFailed(why, false, { names }) });
      // The log keeps why as data, for the Conversation's words, and annai's English for the Trace.
      await this.#log({ type: 'error', actor: 'system', data: { kind: 'compaction', wake: wakeId, why, message: tidyFailed(why, true) } });
      return null;
    }
  }

  /** What went wrong with a model call, in annai's English for a model to read, with every key annai keeps blanked (#whyOf). @param {unknown} e @param {string} [role] */
  async #explain(e, role = 'main') {
    return whyWords(await this.#whyOf(e, role), true);
  }

  /** The screens' names for models, each after its provider's name (config.js modelNames); a config that can't be read leaves them bare. */
  async #names() {
    return modelNames(await this.llm.config().catch(() => null));
  }

  /** What went wrong with a model call, in words for a card, its models by their provider's name too. @param {unknown} e @param {string} [role] */
  async #words(e, role = 'main') {
    return whyWords(whyOf(e, { role, online: this.online() }), false, { names: await this.#names() });
  }

  /** Why a model call failed, as data, with every key annai keeps blanked: for a card, the log and the other half. @param {unknown} e @param {string} [role] */
  async #whyOf(e, role = 'main') {
    /** @type {import('../llm/fallback.js').Why} */
    const why = whyOf(e, { role, online: this.online() });
    const blank = (/** @type {string | undefined} */ x) => (x ? withoutSecrets(this.store, x) : Promise.resolve(x));
    if (why.message) why.message = await blank(why.message);
    if (why.attempts) why.attempts = await Promise.all(why.attempts.map(async (a) => (a.error ? { ...a, error: await blank(a.error) } : a)));
    return why;
  }

  /** @param {unknown} e @param {string} wakeId @param {Wake[]} recaps asked for in this turn, untold */
  async #failed(e, wakeId, recaps) {
    if (this.#leaving || (e instanceof ProviderError && e.kind === 'cancelled')) return;
    const own = await this.#whyOf(e);
    const last = own.attempts?.at(-1);
    // The other half tells the user: no card.
    const said = this.#half.failed?.(own, e, recaps) ?? false;
    const quiet = said === true;
    const why = typeof said === 'object' ? said : own;
    if (quiet || this.#photoCard === wakeId) {
      // said elsewhere, or its card already says it couldn't send the photo (one card a turn)
    } else if (last?.outcome === 'image') await this.#cantSend(refusedText(readRefusal(last.error ?? '')), wakeId); // repairs ran out
    // The card for both halves has a key of its own (Halves takes it down at either half's good turn).
    else await this.#notice({ tone: 'warn', title: t`Shiori can't reach her model`, body: whyWords(why, false, { names: await this.#names() }), key: why.halves ? 'model:both' : 'model' });
    // The log keeps why as data, for the Conversation's words, and annai's English for the Trace.
    await this.#log({ type: 'error', actor: 'system', data: { kind: 'model', wake: wakeId, why, message: whyWords(why, true), ...(quiet ? { quiet: true } : {}) } });
  }

  /**
   * What a model's refusal of a photo teaches (spec §4.8, §9.9), saved on its record: the limit its words state, as the rules read them or,
   * with `ask`, as the utility model reads one they don't. The one learning step of a turn's repair (#repair) and of a reader's call
   * (#readerRefused). `images`: what the record now holds, when the refusal taught it something; `unmade`: formats it takes only, none of
   * which this browser can make (nothing is saved).
   * @param {ProviderError} err @param {any} rec the model's record @param {import('../llm/contract.js').Request} request what it was sent @param {boolean} ask
   * @returns {Promise<{ learned: import('./refusals.js').Learned | null, images?: import('./refusals.js').Learned, unmade?: string[] }>}
   */
  async #learn(err, rec, request, ask) {
    const before = modelOf(rec).images ?? {};
    const sent = request.messages.flatMap((m) => m.parts).flatMap((p) => (p.type === 'image' ? [p.mediaType] : []));
    let learned = readRefusal(err.message, sent) ?? (ask ? await this.#askLimits(err.message, sent) : null);
    // A refusal that states the size annai already keeps: the provider measures photos another way
    // (as encoded text, a third larger), so a quarter less, once.
    if (learned?.maxBytes && before.maxBytes && !tighter(before, learned)) {
      const less = Math.floor((learned.maxBytes * 3) / 4);
      if (less < before.maxBytes) learned = { ...learned, maxBytes: less };
    }
    if (!learned || !tighter(before, learned)) return { learned };
    const images = stricter(learned, before); // its words now, before what was known of its formats
    const canMake = this.codec?.canMake?.bind(this.codec);
    if (images.formats?.length && canMake && !(await Promise.all(images.formats.map((x) => canMake(x)))).some(Boolean)) return { learned, unmade: images.formats };
    // A model removed meanwhile needs no limits: nothing is saved, and nothing is made again for it.
    // Merged with the record as it is now: another refusal saved meanwhile keeps its limit.
    // What is answered is what was saved (#repair cuts a retry by its count).
    const saved = await updateModel(this.ws, rec.id, (now) => ({ ...now, user: { ...(now.user ?? {}), images: stricter(learned, modelOf(now).images ?? {}) } })).catch((/** @type {unknown} */ e) => {
      if (!(e instanceof NotFoundError)) throw e;
      return null;
    });
    return { learned, images: saved ? (modelOf(saved).images ?? images) : images };
  }

  /**
   * A reader's call refused for a photo (reading.js passes this as the call's repairImages): the limit the provider's words state is saved on
   * the reader's record, so the next copy is made for it while a model of the half sees none (#limits). No retry and no swapped copy (a reader's request is no part of the
   * conversation's log), and no model reads a refusal the rules can't: a reader may be Utility itself, and the reading is a side job. Null,
   * as repairImages says there is no fix: the next reader is asked.
   * @param {ProviderError} err @param {string} modelId @param {import('../llm/contract.js').Request} request
   */
  async #readerRefused(err, modelId, request) {
    const rec = (await this.llm.config()).models[modelId];
    if (rec) await this.#learn(err, rec, request, false);
    return null;
  }

  /**
   * Fixes a refused photo (spec §4.8, §9.9): learns the limit, makes new copies from the stored photos, and records the swap.
   * Too many photos go as stubs instead. Null when it can't: a card says why.
   * @param {ProviderError} err @param {string} modelId @param {import('../llm/contract.js').Request} request @param {string} wakeId
   */
  async #repair(err, modelId, request, wakeId) {
    const cfg = await this.llm.config();
    const rec = cfg.models[modelId];
    if (!rec || !this.#photos || !this.codec) return this.#cantSend(refusedText(null), wakeId);
    const { learned, images, unmade } = await this.#learn(err, rec, request, true);
    if (unmade) {
      const names = list(unmade.map((x) => x.replace('image/', '').toUpperCase()), 'or');
      return this.#cantSend(t`This model takes photos only as ${names}, which this browser can't make. Try another model in Settings → Models.`, wakeId);
    }
    if (!learned || !images) return this.#cantSend(refusedText(learned), wakeId);
    // Too many photos: the oldest go as stubs, and no photo is made again.
    if (learned.maxCount && !learned.maxBytes && !learned.maxEdge && !learned.formats?.length) {
      return { ...request, messages: limitMedia(request.messages, images.maxCount, request.photosFrom) };
    }
    const limits = await this.#limits(); // now with what this model just taught
    /** @type {Map<string, import('../request-photos.js').Copy>} */
    const swaps = new Map();
    for (const p of request.messages.flatMap((m) => m.parts)) {
      if (p.type !== 'image' || !p.hash || swaps.has(p.hash)) continue;
      // Made again from the stored photo it came from, with its part (spec §4.8); else from what was sent.
      const from = (await this.#storedSource(p)) ?? { source: { hash: p.hash, type: p.mediaType, size: Math.floor((p.data.length * 3) / 4) }, crop: undefined };
      const copy = await this.#photos.copy(from.source, limits, from.crop, this.scope);
      if (copy.hash !== p.hash) swaps.set(p.hash, copy);
    }
    if (!swaps.size) return this.#cantSend(refusedText(learned), wakeId);
    for (const [old, copy] of swaps) {
      await this.#log({ type: 'photo.replace', actor: 'system', data: { old, new: copy.hash, mediaType: copy.mediaType, wake: wakeId }, blobs: [copy.data ? { bytes: fromBase64(copy.data), type: copy.mediaType } : { hash: copy.hash, type: copy.mediaType }] });
      await this.store.tx(['files', 'events', 'blobs'], 'readwrite', async (t) => {
        // The refused copy goes, unless a file is that photo, another conversation sent it too, or here a kept reading, a tool result or
        // a file's history still names it (a PDF's page pictures; a version that can be restored: spec §4.2, §4.9).
        if (await t.blobInUse(old, { exceptScope: this.scope })) return;
        const named = (await t.listEvents(this.scope, { types: ['reading', 'tool.result', 'file.write', 'file.delete'] }))
          .some((/** @type {any} */ e) => (e.refs ?? []).includes(old) || e.data?.old === old || e.data?.new === old);
        if (!named) await t.deleteBlob(old);
      });
    }
    // A copy made before, or a stored photo sent as it is, has no data with it: its bytes come from storage.
    for (const [old, copy] of swaps) {
      if (copy.data) continue;
      const bytes = await blobBytes(this.store, this.scope, copy.hash);
      if (bytes) swaps.set(old, { ...copy, data: toBase64(bytes) });
    }
    return { ...request, messages: limitMedia(replaceImages(request.messages, swaps), images.maxCount, request.photosFrom) };
  }

  /** The stored photo an image part was made from, with its part, while it is still a file. @param {any} p */
  async #storedSource(p) {
    if (!p.path) return null;
    try {
      const { scope, path } = resolvePath(p.path, this.trip);
      const got = await this.ws.read(scope, path);
      if (!got || !got.entry.type.startsWith('image/')) return null;
      const m = got.entry.meta ?? {};
      const source = sourceOf(got.entry);
      return { source, crop: p.region && m.width && m.height ? healRegion(p.region, m.width, m.height).crop : undefined };
    } catch {
      return null;
    }
  }

  /**
   * The PDFs of a request every model it went to refused, which one that refused it answered without (spec §4.8): each is marked in the conversation's
   * log (this half's own), which this half's later requests read until the conversation's next summary or fresh start, a reload's too (#loadKept,
   * #visible); one card names them all, with the models' words. A mark the phone can't write holds only while the conversation stays open in this
   * run: a reload, another conversation opened or Erase ends it, and a summary ends only its mark: its PDF skips the too-long housekeeping until one of those (#notSaved).
   * @param {{ why: import('../llm/fallback.js').Why, words: string, files: Map<string, any>, models: Set<string> }} trial @param {string} wakeId
   */
  async #pdfRefused(trial, wakeId) {
    const names = await this.#names();
    for (const [hash, p] of trial.files) {
      if (this.#kept.scope === this.scope) this.#kept.refused.set(hash, trial.words);
      const data = { hash, path: p.path ?? null, name: p.name ?? null, role: this.#half.role, why: trial.why, wake: wakeId };
      await record(this.store, this.scope, { now: this.#stamp(this.scope), type: REFUSED_PDF, actor: 'system', data }).catch((e) => this.#notSaved(e));
    }
    // One card for the request, naming every PDF it held: the models refused the request, not each file. The models' words a line each, as on the card of a model that can't be reached.
    const n = trial.files.size;
    const files = [...trial.files.values()].map((p) => p.name || p.path || t`a PDF without a name`);
    const body = [sentences(t`The models refused a request that held ${list(files)}.`, plural(n, 'She goes on without it until the conversation is next summarized or started fresh.', 'She goes on without them until the conversation is next summarized or started fresh.'),
      t`To show her a page, send it as a photo.`), whyWords(trial.why, false, { names })].join('\n');
    await this.#notice({ tone: 'warn', title: plural(n, "Shiori's models refused a request with a PDF in it", "Shiori's models refused a request with PDFs in it"), body });
  }

  /** A card for a photo that couldn't be sent; the turn's error then shows no second card, and the next model's repair, which still runs, shows none either (each model that refuses the photo comes here). @param {string} why @param {string} wakeId */
  async #cantSend(why, wakeId) {
    if (this.#photoCard === wakeId) return null;
    this.#photoCard = wakeId;
    await this.#notice({ tone: 'warn', title: t`Shiori couldn't send the photo`, body: why });
    return null;
  }

  /**
   * The utility model reads a refusal annai has no rule for; no clear answer, no limits (fails
   * closed). It never sees a key annai keeps, even one the provider echoed (spec §9.9).
   * @param {string} said @param {string[]} sent the formats of the photos refused
   */
  async #askLimits(said, sent) {
    const message = await withoutSecrets(this.store, said);
    const ask = (/** @type {boolean} */ forced) => this.llm.call({
      role: 'utility', level: 'off', scope: this.scope, record: { tag: 'refusal' },
      request: {
        /* en */
        system: 'A model refused a photo. Read its error message and give the limit it states, by calling limits. Call it with none: true if the message states no limit.',
        ...(forced ? { toolChoice: 'limits' } : {}), maxOutput: 200,
        /* en */
        tools: [{ name: 'limits', description: 'The limits the error states.', input: { type: 'object', properties: { maxBytes: { type: 'integer' }, maxEdge: { type: 'integer' }, maxCount: { type: 'integer' }, formats: { type: 'array', items: { type: 'string' } }, none: { type: 'boolean' } } } }],
        messages: [{ role: 'user', parts: [{ type: 'text', text: message }] }],
      },
    });
    try {
      /** @type {any} */
      let r;
      try {
        r = await ask(true);
      } catch {
        // A model that thinks refuses a forced tool (Opus and Sonnet 5.5): asked again, the tool offered but not forced.
        r = await ask(false);
      }
      const call = r.reply.parts.find((/** @type {any} */ p) => p.type === 'tool_call' && p.name === 'limits');
      if (!call || call.input?.none) return null;
      const { maxBytes, maxEdge, maxCount } = call.input ?? {};
      const formats = takenFormats(Array.isArray(call.input?.formats) ? call.input.formats.filter((/** @type {unknown} */ x) => typeof x === 'string' && x.startsWith('image/')) : [], sent);
      // A limit no model sets is a misreading, kept for good if saved: no clear answer (fails closed).
      if ((maxEdge !== undefined && !(maxEdge >= 256)) || (maxBytes !== undefined && !(maxBytes >= 65_536)) || (maxCount !== undefined && !(maxCount >= 1))) return null;
      const out = Object.fromEntries(Object.entries({ maxBytes, maxEdge, maxCount, formats }).filter(([, v]) => v !== undefined));
      return Object.keys(out).length ? out : null;
    } catch {
      return null;
    }
  }

  /** @param {string} id */
  async #model(id) {
    const rec = (await this.llm.config()).models[id];
    return rec ? modelOf(rec) : null;
  }

  /**
   * Adds the reply from the model.turn the trace just wrote (this half's, by tag and wake), or from the
   * reply itself if that write failed; then the other half's events of the call. @param {import('../llm/call.js').Reply} reply @param {string} wakeId
   * @param {{ now: string, native: import('../llm/call.js').Native } | null} [keep] what the reply keeps for the rest of its turn (Transcript.carry)
   */
  async #applyTurn(reply, wakeId, keep = null) {
    await this.#serially(async () => {
      this.transcript.carry(keep);
      const recent = await this.store.tx(['events'], 'readonly', (t) => t.listEvents(this.scope, { types: ['model.turn'], reverse: true, limit: 8 }));
      const turn = recent.find((x) => x.data?.wake === wakeId && x.data?.tag === this.#half.tag && x.data?.stored?.includes('parts'));
      if (turn && turn.seq > this.#lastTurn) {
        // Taken once, whatever #seen says: a write of this half's own since her reply's record (a reminder held or shown in that instant) has moved that past it. No
        // reading of the log since can have it: none is made during her call (#rereadDue).
        this.#lastTurn = turn.seq;
        this.#flush(turn.seq);
        this.transcript.apply(turn, await resolveEvent(this.store, turn));
        this.#emit('event', turn);
      } else {
        // Only when its write failed: the stored turn found is an earlier step's.
        this.#flush();
        this.transcript.apply({ seq: this.transcript.to + 1, type: 'model.turn', data: { tag: this.#half.tag, wake: wakeId, endLogged: true, stop: reply.stop } }, { texts: { parts: JSON.stringify(reply.parts) }, images: [] });
      }
      this.transcript.carry(null); // a reply read from the log already: it keeps nothing
      this.#calling = false;
      this.#flush();
      if (this.#rereadDue) {
        this.#rereadDue = false;
        await this.reread();
      }
    });
  }

  /**
   * A reply grounded in the provider's own search, for the conversation as it came (G4): Google's terms ask it shown to the user who asked,
   * with its suggestions, so it is, even while Koe talks. @param {import('../llm/call.js').Attribution | undefined} a @param {string} wakeId
   */
  async #grounded(a, wakeId) {
    if (!a) return;
    const links = (Array.isArray(a.links) ? a.links : []).filter((l) => /^https?:\/\//i.test(String(l?.url ?? ''))).map((l) => ({ url: String(l.url), ...(l.title ? { title: String(l.title) } : {}) }));
    await this.#log({ type: 'grounded', actor: 'shiori', data: { wake: wakeId, source: String(a.source ?? ''), links }, texts: [['text', String(a.text ?? '')], ['html', String(a.html ?? '')]] });
  }

  /**
   * Runs one tool call and records it: tool.call, then tool.result with any photo or document it
   * returned kept as blobs the event names (spec §4.9).
   * @param {any} c @param {LoopTool[]} tools @param {{ wakeId: string, signal: AbortSignal, model: any, sleeping: boolean, providerOff?: string[], more?: boolean, asks?: boolean, last?: boolean, live?: boolean, reads?: Map<string, Promise<import('./reading.js').Reading>>, awake?: string, unsent?: boolean }} o
   *   awake: a sleep that doesn't run, with the words that say why (a call of its reply failed, or her question came back); unsent: a note to Koe (or, voice off, her words to the user) after a failed call, which isn't sent
   */
  async #runCall(c, tools, o) {
    const bad = unreadable(c.name, c.input);
    const input = bad ? {} : c.input;
    const inputText = JSON.stringify(input);
    await this.#log({ type: 'tool.call', actor: 'shiori', data: { id: c.id, name: c.name, wake: o.wakeId, ...(inputText.length <= 2000 ? { input } : {}) }, texts: inputText.length > 2000 ? [['input', inputText]] : [] });
    const tool = tools.find((t) => t.name === c.name);
    // A tool the turn offered, switched off since it began, doesn't run: the switches are read now (the keep-reasoning design §3).
    const off = Boolean(tool) && !ALWAYS_ON.includes(c.name) && (await toolSwitches(this.ws))[c.name] === false;
    /** @type {import('./tools.js').ToolOutput} */
    let output;
    let ms = 0;
    // Kokoro's output tools while Koe talks (plan decision 15). One held after a failed call (unsent) is no note either.
    const gated = tool && !off && !bad && !o.unsent && !o.signal.aborted && this.#half.gate ? await this.#half.gate({ id: c.id, name: c.name, input, wake: o.wakeId }) : null;
    const toldBefore = this.#facts.told;
    if (c.name === 'tell_koe' || c.name === 'tell_kokoro' || gated?.told) this.#facts.told = true;
    const unrun = o.signal.aborted; // cut before it started: it never ran
    if (unrun) output = { content: NOT_RUN, isError: true };
    /* en */
    else if (off) output = { content: `Error: the user switched ${c.name} off during this turn, so it didn't run.`, isError: true };
    else if (gated) output = gated;
    else if (!tool) output = { content: /* en */ `Error: there is no tool called ${c.name}, or it is switched off.`, isError: true };
    else if (bad) {
      // Its line, if playing, is written cut above her retry, and she learns what was heard.
      const said = this.#utterances.has(c.id) ? await this.#cutSpeech(o.wakeId, this.#by) : '';
      output = said ? { ...bad, content: `${bad.content} They heard "${said}", so go on from there.` } : bad;
    }
    else if (o.awake) output = { content: o.awake };
    else if (o.unsent) output = { content: c.name === 'tell_koe' || (c.name !== 'show' && this.#behindKoe) ? UNSENT : UNSHOWN, isError: true };
    else {
      const scope = this.scope;
      const call = {
        id: c.id, scope, trip: this.trip, signal: o.signal, model: o.model, wake: o.wakeId, llm: this.llm, author: /** @type {const} */ ('shiori'), half: this.#half.name,
        sleeping: o.sleeping, ...(this.#handover && !o.live ? { handover: this.#handover, handovers: [...this.#handovers] } : {}), ...(o.last ? { last: true } : {}), ...(o.more ? { more: true } : {}), ...(o.asks ? { asks: true } : {}), ...(o.live ? { live: true } : {}), voice: this.#voiceNow, providerOff: o.providerOff ?? [], fetch: tracedFetch(this.store, this.scope, { tool: c.name, wake: o.wakeId }, this.get),
        photos: { copy: (/** @type {any} */ source, /** @type {any} */ crop) => this.#copy(source, crop, scope) },
      };
      ({ output, ms } = await runTool(tool, input, call, this.store));
      if (this.#saying === c.id) this.#saying = null; // its line refused or cut: #say never reset it
      // A photo or PDF by its hash alone must be this conversation's (reach.js): another trip's is the tool's error.
      /* en */
      if (!(await this.#readable(output, scope, c.name))) output = unreadMedia(c.name);
      output = await this.#pictures(output, scope).catch(() => unreadMedia(c.name));
      // Koe answers at once: a PDF its model can't read (a live one reads none) is Kokoro's to read, not told for it.
      if (output.document && this.#half.name === 'koe' && !o.model?.input?.includes('pdf')) {
        const { document, ...rest } = output;
        /* en */
        output = { ...rest, content: `${output.content}\nYou can't read PDFs; ask Kokoro about it.` };
      }
      // A model that can't see photos gets what a tool's photos show in words, from one that can (the tools stay the same).
      if ((output.images?.length && o.model && !o.model.input?.includes('image')) || (output.document && o.model && !o.model.input?.includes('pdf'))) output = await this.#described(output, o.wakeId, o.signal, o.model, undefined, scope, c.name === 'read', o.reads);
    }
    // Cut short (the turn aborted, the call an error): the user's Stop, or another conversation opening, which is no Stop. Every result
    // says whether (`cut`), which a refusal or a failure is not. Where her turn ends is its turn.end record, not a result's.
    // A live call's words come from its abort reason alone (the traveller's close says `stopped`, anything else is a plain cut): the flags are a Classic turn's, left over from the last one.
    // The user's Open on open_trip's card ends that call by opening the trip, which is what it was for: no cut, no error.
    const chose = Boolean(o.signal.aborted && output.isError && this.#cutMoved && !this.#userStop && !unrun && c.name === 'open_trip');
    const cut = Boolean(o.signal.aborted && output.isError) && !chose;
    if (chose) output = { content: MOVED };
    else if (cut) output = { content: o.live ? (/** @type {any} */ (o.signal.reason)?.stopped ? STOPPED : unrun ? NOT_RUN : CUT) : this.#userStop ? STOPPED : this.#lettingGo() ? (this.#cutAway ? AWAY : this.#cutWaiting ? (this.#cutSaying ? NOT_HEARD : NOT_ANSWERED) : LET_GO) : unrun ? NOT_RUN : CUT, isError: true };
    // A tell_koe that came back as an error told no one, whatever the error (refused: Koe can't speak; no text; the tool off): the user is
    // still owed an answer, so [tell_koe, sleep] does not end the turn on it (nudge() asks Kokoro once more; forcing is capped by FORCED_STEPS).
    if (c.name === 'tell_koe' && output.isError) this.#facts.told = toldBefore;
    else if (!output.isError && (c.name === 'tell_koe' || c.name === 'tell_kokoro' || gated?.told)) this.#facts.toldAt = this.#facts.kinds.length;
    /** @type {{ hash?: string, bytes?: Uint8Array, type: string }[]} */
    const blobs = [];
    const media = async (/** @type {any} */ m) => {
      const where = { ...(m.path ? { path: m.path } : {}), ...(m.region ? { region: m.region } : {}), ...(m.name ? { name: m.name } : {}), ...(m.page ? { page: m.page } : {}) };
      if (m.data) {
        // New bytes (a request copy made now, a crop, an image a page had): stored with this event, by the hash of what is stored.
        const bytes = fromBase64(m.data);
        const hash = await sha256Hex(bytes);
        blobs.push({ hash, bytes, type: m.mediaType });
        return { hash, mediaType: m.mediaType, ...where };
      }
      blobs.push({ hash: m.hash, type: m.mediaType });
      return { hash: m.hash, mediaType: m.mediaType, ...where };
    };
    let images = [];
    /** @type {any} */
    let document = null;
    try {
      for (const m of output.images ?? []) images.push(await media(m));
      document = output.document ? await media(output.document) : null;
    } catch {
      // An image or document annai can't read is the tool's error, not the turn's.
      blobs.length = 0;
      images = [];
      document = null;
      output = unreadMedia(c.name);
    }
    await this.#log({
      type: 'tool.result', actor: 'system',
      data: { id: c.id, name: c.name, ok: !output.isError, ms, wake: o.wakeId, cut, ...(images.length ? { images } : {}), ...(document ? { document } : {}), ...(output.heard?.length ? { heard: output.heard } : {}) },
      texts: [['content', output.content]], blobs,
    });
    return output;
  }

  /** Whether this conversation can read every photo and PDF a tool named by its hash alone. @param {import('./tools.js').ToolOutput} output @param {string} scope @param {string} name */
  async #readable(output, scope, name) {
    for (const m of [...(output.images ?? []), ...(output.document ? [output.document] : [])]) {
      if (!m.data && !(await canRead(this.store, scope, m.hash, { via: name }))) return false;
    }
    return true;
  }

  /**
   * Koe's turn, or Kokoro's while Koe works: the other half may send its request on the same link at the same time (§4.8), so this half's
   * sends are timed as shared (callOnce, speechCall): its turn's model call, its readers' calls and its turn's transcription.
   */
  get #shared() {
    return this.#half.name === 'koe' || ['text', 'direct', 'live'].includes(this.#half.koe?.() ?? '');
  }

  /**
   * A tool's photos and PDF for a model that can't see photos or read PDFs (the bookings design, goals 11 and 12): read by whoever can (reading.js), a crop when
   * one was asked for; a PDF's pages go with the result, for a model that sees photos. Stopped or timed out, the result says so in words.
   * @param {import('./tools.js').ToolOutput} output @param {string} wakeId
   * @param {AbortSignal} signal @param {{ input?: string[] }} [model] the model the result is for
   * @param {Map<string, string>} [failed] a helper's readings that failed, by what was sent: not sent again in its task
   * @param {string} [scope] the conversation the tool ran for, its photos read for it
   * @param {boolean} [fresh] an explicit read: read afresh, and the new reading replaces the kept one ("read it again" must read it again)
   * @param {Map<string, Promise<import('./reading.js').Reading>>} [stepReads] this step's readings: two reads of one file in one reply read it once
   */
  async #described(output, wakeId, signal, model, failed, scope = this.scope, fresh = false, stepReads = new Map()) {
    const sees = Boolean(model?.input?.includes('image'));
    const reads = Boolean(model?.input?.includes('pdf'));
    /** @type {string[]} */
    const said = [];
    /** @type {{ mediaType: string, data: string }[]} */
    const pages = [];
    /** @param {'image' | 'pdf'} kind @param {any} m */
    const tell = async (kind, m) => {
      const bytes = m.data ? null : await blobBytes(this.store, scope, m.hash ?? '');
      // A file read already in this conversation is read from what was kept, not sent again:
      // keyed by the bytes read, their own hash, or the one the store gave them by (never a hash a tool claims beside bytes of its own).
      const key = m.data ? await sha256Hex(fromBase64(m.data)) : bytes ? String(m.hash) : '';
      const tried = key ? `${kind}\n${key}` : '';
      const once = key ? `${scope}\n${key}\n${sees}` : '';
      /** @type {import('./reading.js').Reading | null | undefined} */
      let reading = once ? await stepReads.get(once) : null;
      if (!reading && key && !fresh) reading = await this.#keptReading(scope, key, sees);
      if (!reading && failed && tried && failed.has(tried)) return void said.push(/** @type {string} */ (failed.get(tried)));
      if (!reading) {
        const data = m.data ?? (bytes ? toBase64(bytes) : '');
        const pending = (async () => {
          const r = await readFile({ kind, mediaType: m.mediaType, data, ...(m.name ? { name: m.name } : {}), ...(m.path ? { path: m.path } : {}) }, model ?? {}, {
            llm: this.llm, half: this.#half.name, pages: kind === 'pdf' ? runningPdfPages(this.registry) : null, signal, wakeId, scope: this.scope,
            secondMs: this.secondMs, explain: (e, role) => this.#explain(e, role), store: this.store, shared: this.#shared, copy: (p) => this.#pageCopy(p),
            learn: (e, id, request) => this.#readerRefused(e, id, request), onEvent: this.#sends,
          });
          return (key ? await this.#keep(scope, key, kind, r, wakeId) : null) ?? r;
        })();
        if (once) stepReads.set(once, pending);
        reading = await pending;
        if (failed && tried && (reading.how === 'failed' || reading.how === 'late')) failed.set(tried, reading.text);
      }
      said.push(reading.text);
      if (reading.how === 'pages') pages.push(...reading.images);
    };
    if (!sees) for (const m of output.images ?? []) await tell('image', m);
    if (output.document && !reads) await tell('pdf', output.document);
    const { images, document, ...rest } = output;
    const shown = [...(sees ? images ?? [] : []), ...pages];
    return { ...rest, ...(shown.length ? { images: shown } : {}), ...(reads ? { document } : {}), content: `${output.content}\n${said.join('\n')}` };
  }

  /**
   * What a model a photo or PDF in the newest message kept out gets in its place, at callRole's second pass (the bookings design, goal 11):
   * the file read by whoever can, after photosAsWords's stub, and a PDF's pages for a model that sees photos. It never throws.
   * @param {Extract<import('../llm/contract.js').Part, { type: 'image' | 'document' }>} part @param {{ input: string[] }} model
   * @param {AbortSignal} signal @param {string} wakeId @param {Map<string, Promise<import('./reading.js').Reading>>} [memo] this call's readings, done
   *   or under way, by hash and whether the model sees photos @returns {Promise<import('../llm/contract.js').Part[]>}
   */
  async #readFor(part, model, signal, wakeId, memo = new Map()) {
    const pdf = part.type === 'document';
    try {
      const bytes = part.data ? fromBase64(part.data) : part.type === 'image' && part.hash ? await blobBytes(this.store, this.scope, part.hash) : null;
      const key = part.hash || (bytes ? await sha256Hex(bytes) : '');
      const sees = model.input.includes('image');
      const once = `${key}\n${sees}`;
      // One reading per file in a call: the same file twice in a message (its photos are read one after another, fallback.js's readFor, so
      // the second finds the first done) or for the next model, after one that failed, takes the first's.
      let pending = memo.get(once);
      if (!pending) {
        pending = (async () => {
          const kept = key ? await this.#keptReading(this.scope, key, sees) : null;
          if (kept) return kept;
          const fresh = await readFile({ kind: pdf ? 'pdf' : 'image', mediaType: part.mediaType, data: bytes ? toBase64(bytes) : '', ...(pdf && part.name ? { name: part.name } : {}), ...(!pdf && part.path ? { path: part.path } : {}) }, model, {
            llm: this.llm, half: this.#half.name, pages: pdf ? runningPdfPages(this.registry) : null, signal, wakeId, scope: this.scope, secondMs: this.secondMs,
            explain: (e, role) => this.#explain(e, role), store: this.store, shared: this.#shared, copy: (p) => this.#pageCopy(p),
            learn: (e, id, request) => this.#readerRefused(e, id, request), onEvent: this.#sends,
          });
          return (key ? await this.#keep(this.scope, key, pdf ? 'pdf' : 'image', fresh, wakeId) : null) ?? fresh;
        })();
        memo.set(once, pending);
      }
      const reading = await pending;
      /** @type {import('../llm/contract.js').Part[]} */
      const parts = [{ type: 'text', text: fileWords(part, reading.text) }, ...reading.images.map((i) => ({ type: /** @type {const} */ ('image'), mediaType: i.mediaType, data: i.data, ...(/** @type {any} */ (i).hash ? { hash: /** @type {any} */ (i).hash } : {}), ...(/** @type {any} */ (i).page ? { page: /** @type {any} */ (i).page } : {}) }))];
      // A reading that read nothing says so, so callRole can ask a resting model that takes the file first.
      return reading.how === 'told' || reading.how === 'pages' ? parts : Object.assign(parts, { unread: true });
    } catch (e) {
      /* en */
      return Object.assign([{ type: /** @type {const} */ ('text'), text: fileWords(part, `It couldn't be described: ${await withoutSecrets(this.store, thrownWords(e ?? ''))}`) }], { unread: true });
    }
  }

  /**
   * The readings kept in a conversation's log, loaded from after the last entry read (another half's arrive this way); a conversation
   * switch loads the new one's from its start. The PDFs refused (`pdf.refused`) are this half's own marks after the latest summary or fresh
   * start (`compaction`): a summary or a fresh start ends them, in memory too, so a PDF that is still in the conversation goes whole again; their hashes
   * move to `earlier`, kept for the whole conversation (a switch back or a reload reads them again from its log): whatever a mark was for, its PDF is taken as one a summary
   * won't make room for. @param {string} scope
   */
  async #loadKept(scope) {
    if (this.#kept.scope !== scope) this.#kept = { scope, through: 0, map: new Map(), refused: new Map(), earlier: new Set() };
    const kept = this.#kept;
    const entries = await this.store.tx(['events'], 'readonly', (t) => t.listEvents(scope, { types: ['reading', REFUSED_PDF, 'compaction'], after: kept.through }));
    for (const e of entries) {
      kept.through = Math.max(kept.through, e.seq);
      if (e.type === 'compaction') {
        for (const hash of kept.refused.keys()) kept.earlier.add(hash);
        kept.refused.clear();
        continue;
      }
      if (e.type === REFUSED_PDF) {
        if (typeof e.data?.hash === 'string' && e.data.role === this.#half.role) kept.refused.set(e.data.hash, whyWords(e.data.why ?? {}, true));
        continue;
      }
      const text = (await storedTexts(this.store, e)).text ?? e.data?.text;
      const how = e.data?.how;
      if (typeof e.data?.hash !== 'string' || typeof text !== 'string' || (how !== 'told' && how !== 'pages')) continue;
      /** @type {KeptReading['images']} */
      const images = [];
      for (const im of how === 'pages' ? e.data.images ?? [] : []) {
        const bytes = await blobBytes(this.store, scope, im.hash, { named: e, via: e.type });
        if (bytes) images.push({ mediaType: im.mediaType, data: toBase64(bytes), hash: im.hash, ...(im.page ? { page: im.page } : {}) });
      }
      if (how === 'pages' && !images.length) continue; // every picture gone: the file is read again when it is next needed
      const all = how === 'pages' ? e.data.images ?? [] : [];
      // Some pictures gone (a refused copy, removed): the line names the pages that go, so it stays true.
      const note = images.length < all.length ? ` ${goneWords(images.map((i) => i.page), all.filter((/** @type {any} */ im) => !images.some((i) => i.hash === im.hash)).map((/** @type {any} */ im) => im.page))}` : '';
      // The newest reading of each kind replaces what was kept of that kind (an explicit read reads afresh).
      kept.map.set(e.data.hash, { ...kept.map.get(e.data.hash), [how]: { how, text: `${text}${note}`, images }, newest: how });
    }
  }

  /**
   * The reading kept for a file in a conversation, for a model: told in words for any model, its pages for one that sees photos; null
   * when there is none. @param {string} scope @param {string} hash @param {boolean} sees @returns {Promise<KeptReading | null>}
   */
  async #keptReading(scope, hash, sees) {
    await this.#loadKept(scope);
    return this.#keptNow(hash, sees);
  }

  /** The same, from what is loaded now (callRole asks for it while it builds a request). @param {string} hash @param {boolean} sees */
  #keptNow(hash, sees) {
    const k = this.#kept.map.get(hash);
    // A model that sees photos takes the newer of the two kinds; one that doesn't, the newest words.
    return (sees ? (k?.newest ? k[k.newest] : undefined) ?? k?.told ?? k?.pages : k?.told) ?? null;
  }

  /**
   * Keeps a reading that read the file with its conversation: a `reading` entry in its log, its page pictures named by the entry (spec §4.9),
   * so it outlives a reload and goes with the conversation.
   * @param {string} scope @param {string} hash @param {'image' | 'pdf'} kind @param {import('./reading.js').Reading} reading @param {string} wakeId
   * @returns {Promise<KeptReading | null>} what was kept, its pictures with their hashes; null for a reading that read nothing
   */
  async #keep(scope, hash, kind, reading, wakeId) {
    if (reading.how !== 'told' && reading.how !== 'pages') return null;
    const how = reading.how;
    const pages = await Promise.all(reading.images.map(async (i) => { const bytes = fromBase64(i.data); return { hash: await sha256Hex(bytes), bytes, type: i.mediaType }; }));
    await record(this.store, scope, {
      now: this.#stamp(scope), type: 'reading', actor: 'system',
      data: { hash, kind, how, wake: wakeId, ...(pages.length ? { images: pages.map((p, n) => ({ hash: p.hash, mediaType: p.type, ...(reading.images[n].page ? { page: reading.images[n].page } : {}) })) } : {}) },
      texts: [['text', reading.text]], blobs: pages,
    });
    /** @type {KeptReading} */
    const kept = { how, text: reading.text, images: reading.images.map((i, n) => ({ ...i, hash: pages[n].hash })) };
    // The newest reading of each kind replaces what was kept of that kind; the older stays in the log, its pictures named by its entry.
    if (this.#kept.scope === scope) this.#kept.map.set(hash, { ...this.#kept.map.get(hash), [how]: kept, newest: how });
    return kept;
  }

  /**
   * A tool's photos and PDF for a model the loop doesn't run, a helper's (the task tool): what that model
   * can't take comes back in words, the same as for her own. @param {import('./tools.js').ToolOutput} output @param {string} wakeId
   * @param {AbortSignal} signal @param {{ input?: string[] }} model @param {Map<string, string>} [failed] the task's failed tellings
   * @param {string} [scope] the conversation the tool ran for
   */
  async describe(output, wakeId, signal, model, failed, scope = this.scope) {
    output = await this.#pictures(output, scope).catch(() => output);
    const blind = (output.images?.length && !model.input?.includes('image')) || (output.document && !model.input?.includes('pdf'));
    return blind ? this.#described(output, wakeId, signal, model, failed, scope) : output;
  }

  /** The output tools (spec §7.1). @returns {LoopTool[]} */
  #talkTools() {
    const core = /** @type {const} */ ('core');
    const registry = this.registry;
    // Tools, their descriptions and what they give back are a model's words: English.
    /* en */
    return [
      {
        name: 'speak', pluginId: core, group: 'Talk',
        description: 'Say something to the user: a short message, as you would say it aloud. With voice on it plays aloud, then listens: the result is what the user said, where they stopped you, or that nothing was heard. With voice off it shows as a bubble.',
        input: { type: 'object', properties: { text: { type: 'string', minLength: 1 } }, required: ['text'] },
        run: async (/** @type {{ text: string }} */ i, /** @type {any} */ call) => {
          const text = String(i.text ?? '');
          // The other half may have the voice now; words already playing are said to the end.
          const voiced = call.voice && this.voice && (this.#half.voice() || this.#utterances.has(call.id));
          const unsaid = voiced ? this.#unsaid(call.id) : '';
          // Being said from before its write: a cut during it (#halt) takes back its count, not the line, and it never plays.
          if (voiced && !unsaid) this.#saying = call.id;
          await this.#log({ type: 'out.speak', actor: 'shiori', data: { id: call.id, wake: call.wake, ...(voiced && !unsaid ? { voice: true } : {}) }, texts: [['text', text]] });
          if (unsaid) return unsaid;
          // Its line is the record: what began for it is let go, not written again as cut.
          if (!voiced || call.signal.aborted) {
            this.#utterances.get(call.id)?.stop();
            this.#utterances.delete(call.id);
            if (voiced) return { content: STOPPED, isError: true }; // its result is written already
          }
          if (voiced) return this.#say(text, call);
          this.#setState('speaking');
          return call.sleeping ? 'shown' : SPEAK_RESULT;
        },
      },
      {
        name: 'show', pluginId: core, group: 'Talk',
        // Plugins' card types join the card as they come and go (spec §16.4).
        get description() {
          const types = cardTypes(registry);
          return `Show the user a card: text, a place, links, a booking, a photo, or a choice of buttons.${types.length ? ` Card types plugins add: ${types.map((t) => `${t.type} (${t.name}): ${t.description}`).join('; ')}` : ''}`;
        },
        get input() {
          return { type: 'object', properties: { card: cardSchema(cardTypes(registry)) }, required: ['card'] };
        },
        run: async (/** @type {{ card: any }} */ i, /** @type {any} */ call) => {
          const ok = checkCard(i.card, registry);
          if ('error' in ok) return { content: ok.error, isError: true };
          await this.#log({ type: 'out.show', actor: 'shiori', data: { id: call.id, wake: call.wake, card: ok.card } });
          return 'shown';
        },
      },
      {
        name: 'ask', pluginId: core, group: 'Talk',
        description: 'Ask the user a question with buttons and wait for the answer: a tap, or what they type.',
        input: { type: 'object', properties: { question: { type: 'string', minLength: 1 }, options: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 6 } }, required: ['question', 'options'] },
        run: async (/** @type {{ question: string, options: string[] }} */ i, /** @type {any} */ call) => {
          // Checked here, since a model may send anything: the screen shows these as buttons.
          const ok = checkAsk(i);
          if ('error' in ok) return { content: ok.error, isError: true };
          // A line of theirs already queued (typed, tapped on an older card, or heard through a tap's microphone while she worked) ends the question before it is put: it is neither shown nor
          // said, and she is told so (`unput`, `unputSaid`: not put, where the others are for a question that was up when theirs came; #earlier). Looked for as a wait's: a tap answers only a question they saw.
          const early = call.live ? null : this.#earlier('wait');
          if (early) {
            this.#asked = true; // what comes back is hers to read, as below
            return this.#answerAsk({ earlier: early.earlier === 'wrote' ? 'unput' : 'unputSaid' }, call);
          }
          const aloud = !call.live && call.voice && this.voice && !this.#aloudOnly && this.#half.voice();
          if (aloud) this.#saying = call.id; // as speak's
          this.#askRun = call.id; // her question is out from here, said or shown (asking), not only while a pending waits for it: Undo ends it while it is being said too
          try {
            // liveAt: a live one, whose result comes at once (talk.js endsQuestion).
            await this.#log({ type: 'out.ask', actor: 'shiori', data: { id: call.id, wake: call.wake, question: ok.question, options: ok.options, ...(call.live ? { liveAt: Date.now() } : {}) } });
            if (call.live) return 'Shown; their tap comes as their next turn.';
            if (aloud && call.signal.aborted) return { content: STOPPED, isError: true };
            this.#asked = true; // what comes back is hers to read: a sleep in this reply doesn't end the turn before she has
            if (aloud) return await this.#askAloud(i.question, call);
            return this.#answerAsk(await this.#waitFor(call, 'ask', 0), call); // tapped, typed, or said (a tap held voice on and opened the microphone for it), as her question aloud is answered
          } finally {
            if (this.#askRun === call.id) this.#askRun = null;
          }
        },
      },
      {
        name: 'wait', pluginId: core, group: 'Talk',
        description: 'Keep listening for the user’s answer for a while (with voice off, wait for typing).',
        input: { type: 'object', properties: { seconds: { type: 'number', minimum: 1, maximum: 600 } } },
        run: async (/** @type {{ seconds: number }} */ i, /** @type {any} */ call) => {
          const seconds = Math.min(600, Math.max(1, Number(i.seconds) || 8));
          if (call.voice && this.voice && !this.#aloudOnly) {
            const heard = await this.#listenFor(call, 'wait', seconds, true);
            if (!heard.deaf) return this.#answer('', heard, call, `Nothing yet (${seconds} seconds).`);
          }
          // Typing, a note, what came due, a line of theirs queued (it follows), or heard: a tap held voice on and opened the microphone for it.
          return this.#answer('', await this.#waitFor(call, 'wait', seconds * this.secondMs), call, `Nothing yet (${seconds} seconds).`);
        },
      },
      {
        name: 'sleep', pluginId: core, group: 'Talk',
        description: 'End your turn. Nothing more happens until the user or the app wakes you.',
        input: { type: 'object', properties: {} },
        run: async () => 'asleep',
      },
    ];
  }

  /**
   * Waits for the user: a tap or typing, or a time limit (0: none). A message already queued answers at once. A call whose turn was stopped waits for no one
   * (a Stop, or another conversation opening, while its microphone was opening): no wait is left for the user's next line to answer.
   * @param {{ id: string, signal?: AbortSignal }} call @param {'ask' | 'wait'} kind @param {number} ms
   * @returns {Promise<Got>}
   */
  #waitFor({ id, signal }, kind, ms) {
    if (signal?.aborted) return Promise.resolve({ stopped: true });
    // A line of theirs already queued ends it, and follows; so does a note, and her own question; what came due, Koe's wait (#cameDue).
    const due = this.#earlier(kind) ?? this.#cameDue(kind === 'wait');
    if (due) return Promise.resolve(due);
    this.#waiting(kind);
    return new Promise((resolve) => {
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      // Her listening opens no microphone here (byHand: her question's flag); any open one serves it.
      /** @type {Pending} */
      const pending = { id, kind, tool: kind === 'wait', byHand: kind === 'ask', resolve: (v) => { clearTimeout(timer); resolve(v); } };
      this.#pending = pending;
      // Any microphone already open (a tap's, made while she worked, or the turn's own from a line heard) serves it, as one that opens after it does (#tapListen).
      if (this.#ear?.session) {
        Object.assign(pending, { listening: true, ear: this.#ear });
        if (this.#half.voice()) this.#voiceNow = true;
        this.#setState('listening');
      }
      this.#remindWaiting();
      if (ms > 0) timer = setTimeout(() => {
        if (this.#pending === pending) this.#pending = null; // known by its own object: the listening before it shares its call's id
        resolve({});
      }, ms);
    });
  }

  /** The dock while only a tap or typing answers: an ask waits for the user's OK; a wait is their turn. @param {'ask' | 'wait'} kind */
  #waiting(kind) {
    this.#setState('waiting', { wait: kind });
  }

  /**
   * The voice mode changed (spec §4.5, §10.5): voice going off closes the microphone, stops her voice, and turns the rest of
   * this turn to bubbles; voice coming on takes effect at her next turn, but for an answer voice going off stopped listening for: its microphone opens again (#listenAgain), and her reply to the answer is said. @param {import('../voice/mode.js').VoiceMode} m
   */
  #voiceChanged(m) {
    if (this.#half.logVoice) record(this.store, this.scope, { now: this.#stamp(this.scope), type: 'state', actor: 'system', data: { voice: m.on ? 'on' : 'off', setting: m.setting, why: m.why } }).catch(() => {});
    if (m.on) return void (m.why !== 'tapped' && this.#listenAgain().catch(() => {})); // a tap's own opening decides (#tapListen)
    this.#voiceNow = false;
    this.#closeEar();
    this.voice?.speaker.stop();
    const p = this.#pending?.listening ? this.#pending : null;
    if (p) {
      p.listening = false; // a wait for an answer goes on, for typing: now, so the line voice going off cut is not its answer
      p.arm?.(); // speech held its silence limit, and dictation's close loses its end
      this.#noted(); // a note held behind that listening is taken now: nothing listens for it to end
    }
  }

  /** Voice came back on before that answer's time is up: the microphone opens for it again, after what was heard (the line voice going off cut is no answer). */
  async #listenAgain() {
    await this.#hearing;
    const p = this.#pending;
    // arm: her own listening's, its timer ending it.
    const again = () => this.#pending === p && p?.arm && !p.listening && this.#half.voice() && this.voice?.on;
    // Her own microphone again, to the end it had (one gone as it opens is closed then: #openEarNow).
    if (!again() || (await this.#openEar('turn', () => /** @type {number} */ (/** @type {Pending} */ (p).by)))) return;
    if (again()) {
      Object.assign(/** @type {Pending} */ (p), { listening: true, ear: this.#ear });
      this.#voiceNow = true; // the answer is spoken: her reply to it is said, and she may listen on
      this.#setState('listening');
    } else if (this.#ear?.owner === 'turn' && !this.#pending?.listening) this.#closeEar(); // answered while it opened
  }

  /**
   * The turn's voice, and whether it only speaks: asked to hear her with voice mode off, she speaks, and the
   * microphone stays off (spec §10.5, §6.2). Always worked out together. @param {Wake[]} wakes
   */
  async #workOutVoice(wakes) {
    const asked = wakes.some((w) => w.aloud);
    this.#mayVoice = this.#half.voice();
    this.#voiceNow = await this.#voiceOn(asked);
    this.#aloudOnly = this.#voiceNow && asked && !this.voice?.on;
  }

  /**
   * Whether voice is on for this turn (spec §10.5): it is on, and speak isn't switched off (§7.2). A
   * wake that asks for her voice (the recap told aloud) has it whatever the mode (choice 6).
   * @param {boolean} [asked]
   */
  async #voiceOn(asked = false) {
    // While Koe talks, the microphone and the speaker are Koe's (plan decision 17).
    if (!this.voice || !this.#half.voice()) return false;
    await this.voice.refresh();
    return (this.voice.on || asked) && (await toolSwitches(this.ws)).speak !== false;
  }

  /** How long her first words may take with voice on (spec §9.6: tighter for voice); the role's own wait when shorter: the one set for it, or Koe · Chat's 8 s unset. @param {string} role */
  async #firstWordsMs(role) {
    const { firstWordsSeconds } = await /** @type {import('../voice/voice.js').Voice} */ (this.voice).settings();
    return Math.min(firstWordsSeconds * 1000, firstWordsMs(await this.llm.config(), role, Infinity));
  }

  /**
   * Her call's (or its reader's or transcription's) photos, PDF or recording start going up (on), or no longer are (off: the uploads done, the request's answer's headers come, or the
   * send failed or was stopped: the send says it at its own end): the sign says Sending… meanwhile, now and at each return to her work
   * (a sound heard while it goes up, a tap's listening), the State's `sending` with it (spec §16.3). @param {boolean} on
   */
  #sendingNow(on) {
    this.#up = on;
    this.#redraw();
  }

  /** A call's sending events, the dock's: her turn's own and its transcriptions' (#streamed), and each reader's for her turn (readFile), whose other events aren't hers. @param {any} ev */
  #sends = (ev) => {
    if (ev.type === 'sending' && ev.on !== this.#up) this.#sendingNow(ev.on);
  };

  /** The dock says Speaking while none of her own speech is being said (annai's own doesn't count): her reply failed part-way and her call goes on, waiting or with another model. */
  #silentSpeaking() {
    return this.state.name === 'speaking' && !this.#utterances.size;
  }

  /**
   * Speech streams in while the model writes it, and plays sentence by sentence (spec §10.1). A
   * call that starts over (another model) drops what it had begun to say. Its sending events are the dock's (#sendingNow). Her turn is one reply: each utterance it begins (here, #say, #askAloud)
   * names its wake (Speaker.begin).
   * @param {any} ev a stream event @param {string} wakeId
   */
  #streamed(ev, wakeId) {
    if (ev.type === 'sending') return void this.#sends(ev);
    if (ev.type === 'wait') {
      // A per-minute limit's wait at her list's end (callRole): the dock says it until its off (spec §16.3).
      this.#rate = ev.on ? { ms: Number(ev.ms) || 0 } : null;
      this.#redraw(); // the same state, drawn again with the seconds in the sign (or without them, after the wait)
      return;
    }
    if (ev.type === 'restart') {
      // What she said aloud, for her transcript: nobody waits on it. A reply that failed part-way left the dock at Speaking with nothing being said:
      // the next model's request, and a wait at her list's end, are each preceded by this (callRole sends it).
      this.#cutSpeech(wakeId, ev.by ?? null).then(() => { if (this.#silentSpeaking()) this.#setState('thinking'); /* after a reply that broke off, this takes the dock out of Speaking */ }).catch((e) => this.#notSaved(e));
      return;
    }
    if (!this.#voiceNow || !this.#half.voice() || !this.voice || (ev.type !== 'tool_input' && ev.type !== 'tool_call') || ev.name !== 'speak') return;
    let u = this.#utterances.get(ev.id);
    if (!u) {
      // Only the reply's first speak plays as it streams: a later one plays when its turn comes, after the first has listened.
      if (this.#streaming && this.#streaming !== ev.id) return;
      this.#streaming = ev.id;
      // Begun only when nothing is being said: annai's own speech (a piece, a reminder) makes it wait: its next event after that ends begins it, else its call (#say); after a tap (#cut) never (#unsaid).
      if (this.#cut || this.voice.speaker.speaking) return;
      this.#utterances.set(ev.id, (u = this.#begin(wakeId)));
    }
    if (ev.type === 'tool_input') {
      const text = parsePartialJSON(ev.partial)?.text;
      if (typeof text === 'string') u.feed(text);
    } else {
      u.end(String(ev.input?.text ?? ''));
    }
  }

  /**
   * Her words begin (a speak's, her question's): the microphone closes, a tap's still opening too, and none opens by itself until they end (half-duplex,
   * spec §10.4: #openEar). @param {string} reply the reply they are part of (Speaker.begin)
   */
  #begin(reply) {
    const u = /** @type {import('../voice/voice.js').Voice} */ (this.voice).speaker.begin({ reply });
    this.#tapping = null;
    this.#closeEar('speaking');
    this.#setState('speaking');
    return u;
  }

  /**
   * Speech that played but whose call never ran (cut, started over, failed, or the turn ended first): what was said aloud is written into
   * the conversation, marked cut, named by the model whose speech it was.
   * @param {string} wakeId @param {TurnEnd['by']} by @returns {Promise<string>} what was said
   */
  async #cutSpeech(wakeId, by) {
    const begun = [...this.#utterances];
    this.#utterances.clear();
    this.#streaming = '';
    let said = '';
    for (const [id, u] of begun) {
      u.stop();
      const spoken = await u.done;
      if (!spoken.heard) continue;
      said = spoken.heard;
      await this.#log({ type: 'out.speak', actor: 'shiori', data: { id, wake: wakeId, voice: true, by, cut: true }, texts: [['text', said]] }).catch((e) => this.#notSaved(e)); // said aloud all the same: a refused line is told, the next goes on
    }
    return said;
  }

  /**
   * A later speak in a reply after the user stopped her isn't said and doesn't listen (spec §10.4);
   * it shows as a bubble. A speak that had begun to play is said up to the stop.
   * @param {string} id @returns {string} the result, or '' when it is said
   */
  #unsaid(id) {
    /* en */
    return this.#cut && !this.#utterances.has(id) ? 'Not said aloud: the user stopped you. It was shown on screen.' : '';
  }

  /**
   * speak with voice on (spec §7.1, §10.1): plays what streamed in, then listens, unless sleep came
   * in the same reply, or a call after it listens (call.more); a line a tap cut listens before her question all the same (call.asks). @param {string} text @param {any} call
   * @returns {Promise<import('./tools.js').ToolOutput | string>}
   */
  async #say(text, call) {
    const voice = /** @type {import('../voice/voice.js').Voice} */ (this.voice);
    let u = this.#utterances.get(call.id);
    this.#utterances.delete(call.id);
    if (!u) {
      // Cut by a tap since #unsaid looked: not said, and the tap's microphone stays. Voice went off as its line was written: not said either.
      u = this.#cut ? voice.speaker.begin({ reply: call.wake }) : this.#begin(call.wake);
      if (this.#cut || !this.#voiceNow) u.stop();
    } else if (!u.stopped && voice.speaker.speaking) this.#setState('speaking'); // an earlier call's work may have taken the dock
    u.end(text);
    const spoken = await u.done; // #saying: set before its write
    if (this.#saying === call.id) this.#saying = null;
    const { silenceSeconds } = await voice.settings();
    if (spoken.heard) {
      this.#facts.aloud = true;
      this.#facts.until = spoken.endedAt + silenceSeconds * this.secondMs; // from her last sound, not from when this call runs
    }
    // Cut with the turn (an open, the user's Stop): its result is written already, and it listens for nothing.
    if (call.signal.aborted) return spokenText(spoken);
    // Cut (a tap, voice going off, a note's cut-in), the turn going on: the reminders it owed show, silently (U160).
    if (spoken.cut) this.#owedCut?.();
    if (spoken.failed) return this.#notSaid(spoken.failed);
    if (spoken.cut && this.#noteCut) {
      // Cut in for a note, which follows: the turn goes on without listening.
      this.#noteCut = false;
      /* en */
      return spoken.heard ? `A note stopped you after: "${spoken.heard}". It follows.` : 'A note stopped you before you said anything. It follows.';
    }
    if (spoken.cut) this.#cut = true;
    const before = spokenText(spoken);
    // A tap that cut her line keeps its window before her question, which would close it and be said over the user: their words answer speak, as with nothing after it.
    const first = spoken.cut && call.asks;
    /* en */
    if (call.sleeping && !first) return spoken.cut && voice.on ? `${before} The microphone is open: what they say next wakes you.` : before;
    if (call.more && !first) return before;
    /* en */
    if (this.#aloudOnly) return `${before} Voice mode is off, so you didn't listen; the user may type. Call sleep when you have told it all.`;
    const got = await this.#listenFor(call, 'wait', silenceSeconds);
    const answer = await this.#answer(before, got, call, /* en */ `Heard nothing (${silenceSeconds} seconds).`);
    // Its window passed in silence, or nothing listened, with Keep my music playing (a tap's microphone would have) or out of view: she would only call
    // sleep, so the turn ends here, for no model call.
    const nothing = Object.keys(got).length === 0 || (got.deaf !== undefined && (voice.keepMusic || !inView()));
    return call.last && nothing && typeof answer === 'string' ? { content: answer, endTurn: true } : answer;
  }

  /**
   * ask with voice on (spec §7.1): the question is spoken; the answer is a tap, typing, or speech.
   * Listening stops after her question's 8 s (LISTEN_S), and the microphone it opened ends with them; the buttons keep waiting.
   * @param {string} question @param {any} call
   */
  async #askAloud(question, call) {
    const u = this.#begin(call.wake);
    if (!this.#voiceNow) u.stop(); // voice went off as the question was written: it isn't said (#say's too)
    u.end(question);
    const spoken = await u.done; // #saying: set before its write
    if (this.#saying === call.id) this.#saying = null;
    // Cut with the turn: its result is written already, and the user's next line is a turn of its own, not this question's answer.
    if (call.signal.aborted) return { content: STOPPED, isError: true };
    if (spoken.cut) this.#noteCut = false; // the question stands, written whole and counted: a cut-in's flag is spent, so a later tap isn't read as a note's
    /** @type {Got} */
    let got = {};
    const before = spoken.failed ? await this.#notSaid(spoken.failed) : '';
    if (!before) got = await this.#listenFor(call, 'ask', LISTEN_S);
    if (!(got.heard || got.text !== undefined || got.chosen !== undefined || got.stopped || got.earlier)) {
      if (this.#ear) this.#closeEar(); // her voice failed, or no microphone: a tap's closes, and it waits by hand
      got = await this.#waitFor(call, 'ask', 0);
    }
    return this.#answerAsk(got, call, before);
  }

  /** Her line or her question couldn't sound: a card tells the user why, and these words tell her. @param {'no-voice' | 'blocked'} failed */
  async #notSaid(failed) {
    await this.#notice(notAloud(failed, Boolean(this.voice?.stuck)));
    return unspoken(failed);
  }

  /**
   * What her question got, as its result. Their answer (a tap, typing, speech) is a line of theirs she owes a reply to, as one that joins her turn is: owed
   * until she reaches them again (spec §7.1). Her question put something up, so what says so is this count, not that nothing has reached them since her
   * turn began. A word said into a wait or after her line may be no one's (owesAnswer), so those are not; a typed one is theirs wherever it came (#answer).
   * @param {Got} got @param {any} call @param {string} [before] why it couldn't be said
   */
  async #answerAsk(got, call, before = '') {
    const result = await this.#answer(before, got, call, '');
    if (got.chosen !== undefined || got.heard) this.#facts.answeredAt = this.#reached;
    /* en */
    return got.note ? `${result} Your question is closed, its buttons too: ask it again if it still matters.` : result;
  }

  /**
   * What a listen got, as a tool's result (spec §7.1). Heard speech is written to the log and
   * follows the result. @param {string} before what speak says happened first ('' for wait and ask)
   * @param {Got} got @param {any} call @param {string} silence the words for nothing heard
   * @returns {Promise<import('./tools.js').ToolOutput | string>}
   */
  async #answer(before, got, call, silence) {
    // What a tool gives back is a model's words: English.
    const lead = before ? `${before} ` : '';
    if (got.stopped) return { content: STOPPED, isError: true };
    if (got.chosen !== undefined) {
      const line = this.#lineAs(got);
      await this.#log({ type: 'msg.user', actor: 'user', data: { wake: call.wake, answer: call.id, ...line, ...this.#chose() }, texts: [['text', got.chosen]] }).catch((e) => { this.#unsaved([got], e); throw e; });
      /* en */
      return `${lead}The user chose: ${sentWords(line)}${got.chosen}`;
    }
    if (got.heard) {
      await this.#logHeard(got.heard, { wake: call.wake, answer: call.id, gate: got.gate });
      /* en */
      return { content: `${lead}The user said:`, heard: [got.heard.id] };
    }
    if (got.text !== undefined) {
      const wrote = typedAs(got, this.#lineAs(got));
      await this.#log({ type: 'msg.user', actor: 'user', data: { wake: call.wake, answer: call.id, ...wrote.data }, texts: [['text', got.text]] }).catch((e) => { this.#unsaved([got], e); throw e; });
      this.#facts.answeredAt = this.#reached; // typed into her wait or after her line, as at her card: theirs, owed a reply (spec §7.1)
      if (this.#half.listenLast) this.#facts.wrote = true; // Koe's: a message of theirs it owes an answer
      return `${lead}${wrote.said}`;
    }
    /* en */
    if (got.deaf) return `${lead}annai couldn't listen: ${got.deaf} The user may type.`;
    /* en */
    if (got.note) return `${lead}${got.note === 'koe' ? 'Koe' : 'Kokoro'}: see the note below.`;
    if (got.due) return `${lead}${DUE[got.due]} ${this.#half.name === 'koe' ? STILL.koe : STILL.user}`;
    if (got.earlier && !['spoke', 'askedSaid', 'unputSaid'].includes(got.earlier) && this.#half.listenLast) this.#facts.wrote = true; // Koe's: a line it owes
    if (got.earlier) return `${lead}${EARLIER[got.earlier]}`;
    return `${lead}${silence}`;
  }

  /**
   * Listens for the user's answer (spec §10.4): the first thing heard, typing, or a tap; or a silence of seconds. With speech heard earlier waiting, speak and wait don't
   * listen: it reaches her at once. Chatter or a noise neither ends the silence nor restarts it; it is not armed while someone speaks
   * (a line across its time is heard to its end). What happens at its time is `over`'s.
   * @param {{ id: string, signal?: AbortSignal }} call a stopped turn's call listens for no one, and leaves nothing waiting (as #waitFor)
   * @param {'wait' | 'ask'} kind @param {number} seconds @param {boolean} [tool] the wait tool's @returns {Promise<Got>}
   */
  async #listenFor({ id, signal }, kind, seconds, tool = false) {
    if (signal?.aborted) return { stopped: true };
    // Looked at again once the microphone is open: what came while it opened found no wait.
    const queued = () => this.#earlier(kind) ?? (kind === 'wait' ? this.#cameDue(tool) : null);
    let got = queued();
    if (got) return got;
    if (!this.#half.voice()) return { deaf: /* en */ 'the other half has the microphone now.' };
    const had = this.#ear;
    // A microphone it opens ends with her listening, or for speak and wait with the window after she spoke where later: a short wait after her line closes nothing that her turn's end reopens.
    const mine = () => (kind === 'ask' ? Date.now() + seconds * this.secondMs : Math.max(Date.now() + seconds * this.secondMs, this.#facts.until));
    const deaf = await this.#openEar('turn', mine);
    if (deaf) return { deaf };
    if (signal?.aborted) {
      if (!had && this.#ear?.owner === 'turn') this.#closeEar(); // the turn ended while it opened: nothing is left listening
      return { stopped: true };
    }
    if ((got = queued())) return got; // the microphone it opened ends at its own end
    return new Promise((resolve) => {
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      const by = Date.now() + seconds * this.secondMs;
      const arm = () => {
        clearTimeout(timer);
        if (this.#speaking) return; // their line's end arms it again (#heard)
        timer = setTimeout(over, Math.max(0, by - Date.now()));
      };
      // Its time, nobody speaking (arm). Lines heard in time may still answer (#closeEar's door; speak and wait: the one routed now, whose verdict alone answers it,
      // the wait no longer listening and holding nothing open). Her turn's microphone whose end has passed closes now; a tap's, or one whose end is still to come, ends by it (#armEar).
      const over = () => {
        const routing = this.#routing;
        if (kind !== 'ask') {
          Object.assign(pending, { listening: false, arm: undefined });
          if (!routing) end();
        }
        const close = this.#ear?.owner === 'turn' && this.#ear.by <= Date.now();
        if (close) this.#closeEar();
        if (kind === 'ask') {
          Object.assign(pending, { arm: undefined, byHand: true });
          this.#armEar(); // a microphone whose end is still to come (a tap's 8 s) that her listening held ends by it now
          return void this.#remindWaiting();
        }
        if (routing) this.#armEar(); // one whose end passed under the hold (a tap's that claimed it, the window after she spoke) has no timer left
        routing?.then(end, end);
      };
      const end = () => {
        if (this.#pending !== pending) return; // answered meanwhile: a later listening may wait now
        this.#pending = null;
        pending.resolve({}); // its timer too: a line's end may arm it again
      };
      /** @type {Pending} */
      // However her listening ends, the microphone it held ends by its own end again (at once if passed).
      const pending = { id, kind, listening: true, ear: /** @type {Ear} */ (this.#ear), tool, arm, by: mine(), hold: () => clearTimeout(timer), resolve: (v) => { clearTimeout(timer); resolve(v); this.#armEar(); } };
      this.#pending = pending;
      this.#setState('listening'); // after #pending: her listening for what her turn waits on shows no work words (the Stop shows alone)
      arm();
    });
  }

  /**
   * Opens the listening window (spec §10.2, §10.4) if voice can listen: recording or phone
   * dictation, as the speech-in list says. A window already open stays as it is, with its own end, but a tap claims it.
   * @param {'tap' | 'turn' | 'after'} owner @param {() => number} end the microphone's one end (spec §10.4), read as it is ready to hear: a new one's, or a tap's on one it claims
   * @param {object} [tap] a tap's own (#tapping): the Stop, or her words beginning (#begin), lets it go, and it opens nothing then
   * @returns {Promise<string | null>} null when listening; otherwise why not
   */
  async #openEar(owner, end, tap) {
    const scope = this.scope;
    const stops = this.#stops; // read as the open is asked: a Stop while it waits its turn or reads how to listen lets it go, whoever asked (her words beginning let a tap's go too)
    // Half-duplex (spec §10.4): none opens by itself over her words that streamed in ahead of their call (a wait before her speak in one reply); it opens as they end. A tap has
    // stopped them, and waits for nothing.
    if (owner !== 'tap') for (const u of this.#utterances.values()) await u.done;
    // An open that fails before its own catch (a store read) is answered as one that couldn't listen: whoever waits for it goes on.
    const run = this.#earLock.then(() => this.#openEarNow(owner, end, scope, tap, stops)).catch(() => /* en */ "annai couldn't start listening.");
    this.#earLock = run;
    return run;
  }

  /** @param {'tap' | 'turn' | 'after'} owner @param {() => number} end @param {string} scope @param {object | undefined} tap @param {number} stops the user's stops as the open was asked @returns {Promise<string | null>} */
  async #openEarNow(owner, end, scope, tap, stops) {
    const voice = this.voice;
    if (!voice) return /* en */ "voice isn't available here.";
    // The Stop, a newer tap or her words beginning (#begin) let this tap go while it waited its turn or read how to listen: nothing opens, so no microphone flickers on and the music keeps playing.
    // Out of view nothing listens, whoever asked (a headset's key too), as with Live: the next tap in view does.
    const gone = () => (!inView() ? /* en */ 'annai is out of view.' : stops !== this.#stops || (owner === 'tap' && this.#tapping !== tap) ? /* en */ 'Listening stopped.' : null);
    let why = gone();
    if (why) return why;
    if (this.#ear) {
      // A tap makes any open microphone the tap's, with the tap's end: what is said next is for her, never judged (choice 3), and it outlives her turn's end.
      if (owner === 'tap') {
        Object.assign(this.#ear, { owner, by: end() });
        this.#ear.mark = ++this.#marks;
        this.#armEar();
      }
      return null;
    }
    // Keep my music playing: play-and-record pauses the music, so only a tap opens a microphone (spec §10.1, §10.4); her own listening hears in a tap's, as above.
    if (owner !== 'tap' && voice.keepMusic) return /* en */ 'the user keeps their music playing, so the microphone opens only when they tap you.';
    // Nothing of a turn's own listens in another conversation, opening or opened since it asked or since the setup read.
    const moved = () => owner !== 'tap' && (this.#opens || scope !== (this.#target ?? ME));
    if (moved()) return /* en */ 'another conversation is opening.';
    const how = await voice.howToListen(this.#half.role);
    if (!voice.on) return /* en */ 'voice mode is off.';
    if (moved()) return /* en */ 'another conversation is opening.';
    if ((why = gone())) return why;
    if ('why' in how) {
      // The mic button explains what to add (spec §10.3): on every tap, and once for her own listening.
      if (owner === 'tap' || !this.#toldDeaf) await this.#notice({ tone: 'warn', title: t`Shiori can't hear you yet`, body: how.words });
      this.#toldDeaf = true;
      return how.why;
    }
    if (!this.#turnRuns()) return /* en */ 'nothing is open.'; // the app switched to me while it opened: no microphone
    // Its end passed while it waited (voice back on late, a slow read of how to listen): nothing opens, so the audio session never flickers to play-and-record.
    if (end() <= Date.now()) return /* en */ 'Listening stopped.';
    /** @type {Ear} */
    const ear = { owner, by: end(), mark: ++this.#marks, scope: this.#target ?? ME, session: null, letGo: () => {} };
    /** @type {Promise<null>} */
    const over = new Promise((r) => { ear.letGo = () => r(null); });
    this.#ear = ear;
    try {
      const session = await voice.open({
        ...how, scope: this.scope, gone: over,
        onSegment: (h) => this.#heard(h, ear),
        onSpeech: () => this.#speechStarted(),
        onQuiet: () => this.#speechStopped(),
        onError: (e) => this.#earFailed(e),
      });
      if (!session || this.#ear !== ear) {
        session?.stop(); // closed while it opened (voice off, a Stop): nothing listens
        voice.session('playback'); // the open set play-and-record after that close did playback: the session goes back (opens run one after another, so no newer ear is open)
        return voice.on ? /* en */ 'Listening stopped.' : /* en */ 'voice mode is off.';
      }
      ear.session = session;
      ear.by = end(); // counted from when it hears: a tap's 8 s lose nothing to the open (a permission prompt, say)
      // Its end gone as it opened (the window after she spoke, her listening's own again): nothing listens.
      if (ear.by <= Date.now()) {
        this.#closeEar();
        return /* en */ 'Listening stopped.';
      }
      this.#armEar();
      return null;
    } catch (e) {
      if (this.#ear === ear) this.#ear = null;
      const problem = voice.problem(e); // denied: steps for this phone (spec §17 rule 3)
      const stuck = Boolean(/** @type {any} */ (e)?.stuck);
      if (owner === 'tap' || stuck || !this.#toldDeaf) await this.#notice(stuck ? soundStuck() : { tone: 'warn', title: problem.title, body: problem.body });
      this.#toldDeaf = true;
      return `${problem.plain}.`;
    }
  }

  /**
   * Closes the listening window; speech still going on becomes a segment first. Every close passes here, and the dock follows it: her question's door below, and
   * for a close that leaves Listening or Hearing you on the dock the next lines, so those words never outlive the microphone (the tap's 8 s, voice going off, a
   * microphone that failed, a turn's end, an open, and interrupt()'s close of the window after she spoke; the close stop() makes finds the dock asleep already, as stop() sets
   * that first, while interrupt()'s runs before stop() sets it).
   * @param {'playback' | 'speaking'} [next] 'speaking': she speaks next, and its caller sets the dock (Speaking; annai's card has set Waiting for your OK before it)
   */
  #closeEar(next = 'playback') {
    const ear = this.#ear;
    clearTimeout(ear?.timer);
    this.#ear = null;
    ear?.session?.stop(); // speech going on becomes a segment first, with its own start
    ear?.letGo(); // one still starting is over now, whether or not the phone's question is ever answered
    if (this.#speaking) {
      this.#spoke(false);
      this.poke();
    }
    if (!ear) return;
    // The door every close passes: the listening it served ends after the lines it heard (the one flushed above too), unless voice going off ended it or a later tap's
    // microphone serves it by then.
    const p = this.#pending;
    if (p?.listening && p.ear === ear) {
      this.#waiting(p.kind);
      this.#hearing.then(() => {
        if (this.#pending !== p || p.ear !== ear || !p.listening) return;
        p.listening = false;
        p.arm?.();
        this.#noted();
      });
    } else if (next === 'playback' && (this.state.name === 'listening' || this.state.name === 'hearing')) {
      // The dock follows every close, whoever closed it: Listening or Hearing you never outlives the microphone. At work, her work again (#rework: for a
      // stopped spell, the Stop's sleeping); else she sleeps. Not when she speaks next: its caller sets the dock.
      if (this.#busy) this.#rework();
      else this.#setState(this.online() ? 'sleeping' : 'offline');
    }
    if (next === 'playback') this.voice?.session('playback'); // full-quality Bluetooth audio again (spec §10.1)
  }

  /**
   * Someone speaks into this half's microphone, or stopped (line: with a segment, and when it began): annai's card hears of it, its own or the
   * other half's. @param {boolean} on @param {{ id: string, at: number, her?: boolean }} [line]
   */
  #spoke(on, line) {
    this.#speaking = on;
    this.#start = on ? { at: Date.now(), over: Boolean(this.voice?.speaker.speaking), tap: this.#ear?.owner === 'tap', mark: this.#ear?.mark } : null;
    this.confirmSpeech(on, Boolean(line));
    this.#half.speech?.(on, line);
  }

  /** What the microphone heard (spec §10.4), handled in order. @param {Heard} h @param {Ear} ear the microphone that heard it */
  #heard(h, ear) {
    this.#toldDeaf = false; // listening works: a failure after this is told again
    // A recorded segment begins at its own speech start; a dictation result's isn't tied to it (one per run, a noise can own it): it begins on arrival.
    const began = (h.source !== 'dictation' && this.#start) || { at: h.at, over: Boolean(this.voice?.speaker.speaking), tap: ear.owner === 'tap', mark: ear.mark };
    // Its segment came: they stopped. Begun while annai's voice played (a chat Koe's microphone stays open while the other half says the card's
    // question), it is over her voice for the card.
    this.#spoke(false, { id: h.id, at: began.at, ...(began.over ? { her: true } : {}) });
    // Nobody speaks now: the limits held run again, as at a click's end. A verdict moves no microphone's end (a kept line's arms the card's settle, #askKept).
    this.#pending?.arm?.();
    this.#armEar();
    this.poke();
    this.#hearing = this.#hearing.then(async () => {
      const r = (this.#routing = this.#route(h, began, ear));
      try { await r; } finally { this.#routing = null; }
    }).catch((e) => this.#notSaved(e)); // the spoken line is gone: a refused write of it (the card's answer, chatter) says so
  }

  /**
   * Where a segment goes (spec §10.4): the answer she listens for; a tap's first words, which wake her; or, while she works,
   * her next call, which a new turn takes if this one ends first: nothing heard is lost, but a line still being said or judged as another conversation
   * opens is let go, as the turn is, and so is one still being said as the Stop comes. @param {Heard} h @param {Began} began @param {Ear} ear heard it
   */
  async #route(h, began, ear) {
    // The other half's card hears it first, as hers does below: one it takes reaches nothing here.
    if (this.#half.card && (await this.#half.card(h))) {
      if (!this.#speaking) this.#speechStopped(false);
      return;
    }
    // Still being said as the Stop came, or heard in a conversation no longer the one open (an open closed its microphone, and the card above, stopped
    // with it, took nothing): let go, as the turn waiting on it is; not judged, written nowhere.
    const here = () => !began.gone && ear.scope === (this.#target ?? ME);
    const drop = () => void this.voice?.memory.drop(h.id);
    if (!here()) return drop();
    // A tap's line, by how it began, whatever happened since (the microphone closed, the listening ended, she got busy): for her, never gated.
    const tapped = began.tap;
    const p = this.#pending?.listening ? this.#pending : null;
    /** @type {'shiori' | 'chatter' | 'unsure' | null} the gate's, once it judged this line: a listening that ends meanwhile doesn't ask again */
    let verdict = null;
    if (p) {
      const ask = p.ask;
      /** @type {AskLine | null} over her voice (a reminder said into the open microphone), it arms nothing. */
      const line = ask ? { id: h.id, mark: began.mark, ...(began.over ? { her: true } : {}) } : null;
      let said = null;
      if (ask && line) {
        ask.heard.set(h.id, line);
        // annai's card: its no list, never the gate, judges the words, once written down; a tap meanwhile still answers it.
        const worded = await this.#askHears(p, line, h);
        if (worded !== h) this.voice?.memory.drop(h.id, worded.text);
        h = worded;
        if (this.#pending === p) {
          if (h.text === undefined) this.#askWords(p, line, ''); // no words written down: no no, so the gate judges it as any other line
          said = askSaid(ask, line);
          if (said !== null) line.h = h; // the card's now
        }
      }
      // A no needs no verdict; any other line, kept or set aside, does.
      verdict = tapped || said !== null ? null : await this.#gate(h, ear.scope);
      if (this.#pending === p && verdict === 'chatter') {
        // Not for her: written at the turn's end, and she listens on, to the same deadline (the second-drive design).
        this.#chatter.push(h);
        if (this.state.name === 'hearing') this.#setState('listening');
        this.#noted(); // what came due while they spoke (#noted held it) is taken now, not when the wait runs out
        return;
      }
      if (this.#pending === p && line) {
        if (said === null) {
          Object.assign(line, { h, ...(verdict ? { gate: verdict } : {}) });
          this.#askKept(p, line, true);
        }
        if (!this.#speaking && this.state.name === 'hearing') this.#setState('listening');
        return;
      }
      if (this.#pending === p) {
        this.#pending = null;
        if (began.mark === ear.mark) this.#turnsEar(ear);
        this.#setState('thinking');
        p.resolve({ heard: h, ...(verdict ? { gate: verdict } : {}) });
        return;
      }
    }
    if (!tapped) verdict ??= await this.#gate(h, ear.scope);
    if (!here()) return drop(); // opened while it was judged
    if (tapped) {
      // It wakes her, or joins her turn, and the microphone is the turn's from then on, unless a later tap has claimed it, with the end it has (the tap's 8 s)
      // (a watch counts from its own start, lessons 2026-11-12): nothing said or judged moves it. While she works the dock shows her work again.
      const working = this.#busy;
      if (began.mark === ear.mark) this.#turnsEar(ear);
      this.#push({ kind: 'heard', text: '', heard: h });
      this.#drain();
      if (working && !this.#pending && !this.#speaking) this.#rework();
      return;
    }
    if (this.state.name === 'hearing') {
      if (this.#busy) this.#rework();
      else this.#setState('listening');
    }
    if (verdict === 'chatter') {
      // Chatter: recorded, and she sleeps on (spec §10.4). A turn writes it between its steps, or as it ends; no other work of hers (tidying up, say) keeps it for one, which may be another conversation's.
      if (this.#turning) this.#chatter.push(h);
      else await this.#logHeard(h, { dismissed: true, gate: 'chatter' });
      return;
    }
    const after = ear.owner === 'after';
    if (after) this.#turnsEar(ear); // a window line: heard by the window's microphone, wherever it began, even if it closed since; a tap's claim makes it ordinary
    // The window's end, or none later than now if it closed meanwhile (already past when the turn it wakes starts).
    this.#push({ kind: 'heard', text: '', heard: h, ...(verdict ? { gate: verdict } : {}), ...(after ? { window: this.#ear === ear ? ear.by : Math.min(ear.by, Date.now()) } : {}) });
    this.#drain();
  }

  /**
   * The quick-decision gate for one segment (spec §10.4). It runs only when a quick-decision model is configured
   * (falling back to the main model would double the calls). A gate that fails is unsure.
   * @param {Heard} h @param {string} scope its conversation @returns {Promise<'shiori' | 'chatter' | 'unsure' | null>} null: no gate ran
   */
  async #gate(h, scope) {
    const cfg = await this.llm.config();
    if (!cfg.roles?.decide?.models?.length || !this.llm.gate || !this.voice) return null;
    try {
      const r = await this.llm.gate({
        prompt: gatePrompt(await this.#lastLines(scope)), options: GATE_OPTIONS, scope, speech: this.voice.resolver(scope),
        parts: [{ type: 'speech', id: h.id, ...(typeof h.text === 'string' ? { text: h.text } : {}) }],
      });
      if (r.by === 'unsure') return 'unsure';
      return (r.probabilities.chatter ?? 0) > (r.probabilities.shiori ?? 0) ? 'chatter' : 'shiori';
    } catch {
      return 'unsure'; // the gate never loses speech: unsure goes to the main model
    }
  }

  /**
   * The conversation's last lines for the gate, oldest first: what she said or asked and what the user said, not what was set aside, every word quoted.
   * @param {string} scope @returns {Promise<string[]>}
   */
  async #lastLines(scope) {
    const events = await this.store.tx(['events'], 'readonly', async (t) => t.listEvents(scope, { types: ['msg.user', 'heard', 'heard.text', 'out.speak', 'out.ask'], reverse: true, limit: GATE_LINES * 3, after: await fileEnd(t, scope) }));
    /* en */
    return (await conversationLines(this.store, events)).filter((l) => l.text).slice(-GATE_LINES).map(({ e, text }) => `${e.type === 'out.speak' || e.type === 'out.ask' ? 'She' : 'The user'}: ${quote(String(text).slice(0, 300))}`);
  }

  /** Chatter heard while she worked, written in now (spec §10.4: dismissed speech still goes into the transcript). @param {string} wakeId */
  async #writeChatter(wakeId) {
    for (const h of this.#chatter.splice(0)) await this.#logHeard(h, { wake: wakeId, meanwhile: true, dismissed: true, gate: 'chatter' }).catch((e) => this.#notSaved(e)); // a refused line is told, the next goes on, the turn goes on
  }

  /** Someone started speaking: Hearing you, and no timer runs while they speak, so a line across a time is heard to its end (#armEar, #listenFor). */
  #speechStarted() {
    // A line that begins after the microphone's end keeps nothing open: the close its last line's end armed would be cleared by this start when both come in one batch of sound.
    // A start while a line is under way is a second report of that line (phone dictation's), which it keeps.
    const ear = this.#ear;
    if (!this.#speaking && ear?.session && ear.by <= Date.now() && this.#endEar(ear)) return;
    this.#spoke(true);
    clearTimeout(ear?.timer);
    this.#pending?.hold?.();
    if (!this.voice?.speaker.speaking) this.#setState('hearing');
  }

  /** What began like speech wasn't (a click), or was a line annai's card took: the limits run again, or a note waiting is taken. */
  #speechStopped(click = true) {
    if (click) this.#spoke(false);
    this.#pending?.arm?.();
    this.#armEar();
    // A tap's window says Listening, while she works too; else, at work, her work again.
    if (this.state.name === 'hearing') {
      if (this.#pending?.listening || this.#window()) this.#setState('listening');
      else if (this.#busy) this.#rework();
      else this.#setState('thinking');
    }
    this.#noted();
  }

  /**
   * The microphone stopped while listening (another app took it, say): a card says why (#toldDeaf; stuck sound always), and a wait's or speak's
   * listening ends. A question or card that waits for its buttons (byHand) goes on waiting (spec §10.4). @param {Error} e
   */
  #earFailed(e) {
    const problem = this.voice?.problem(e) ?? { title: t`Listening stopped`, body: String(/** @type {any} */ (e)?.shown ?? thrownWords(e)), plain: /* en */ 'Listening stopped' };
    const tell = this.#ear?.owner === 'tap' || !this.#toldDeaf; // read before the close lets the microphone go
    this.#closeEar();
    const stuck = Boolean(/** @type {any} */ (e)?.stuck); // dictation failed, and the microphone it fell back to runs on sound that's stuck (the Voice marked it)
    if (tell || stuck) this.#notice(stuck ? soundStuck() : { tone: 'warn', title: problem.title, body: problem.body });
    this.#toldDeaf = true;
    const p = this.#pending?.listening && !this.#pending.byHand ? this.#pending : null;
    if (p) {
      this.#pending = null;
      p.resolve({ deaf: `${problem.plain}.` }); // the tool's result: annai's English
    }
  }

  /**
   * Tapping Shiori (spec §10.4): a tap always means "I want to talk" (the user's pick of 2026-11-30, "Tap always talks"). While she speaks it cuts her
   * voice and opens the microphone, and her turn goes on; otherwise, with voice on, it listens: asleep it wakes her, while she thinks or works what is said
   * joins her turn (her next step, or the next turn), and on an open microphone it gives a fresh 8 s. A tap's microphone still opening: nothing new.
   * With voice off typing opens; with nothing open no turn runs to end a microphone, so none opens: a tap on Shiori opens the draft first, `tapShiori`.
   * Stopping her is the sign's Stop (stop()). fresh: another conversation was just opened, whose open stopped what the one left was doing; its state may
   * lag, and answers no tap here.
   * @param {{ fresh?: boolean }} [o] @returns {'cut' | 'listening' | 'typing'}
   */
  tap({ fresh = false } = {}) {
    this.voice?.unlock(); // inside the tap: sound may play from now on (spec §10.1)
    const canListen = Boolean(this.voice?.on) && this.#turnRuns();
    if (fresh) {
      if (!canListen) return 'typing';
      this.#tapListen();
      return 'listening';
    }
    if (this.voice?.speaker.speaking) {
      this.voice.speaker.stop();
      for (const u of this.#utterances.values()) u.stop();
      this.#cut = true;
      if (canListen) this.#tapListen(); // also while a first tap's microphone is opening: her first words closed that open, and this tap's own listens
      return 'cut';
    }
    if (!canListen) return 'typing';
    if (this.#tapping) return 'listening'; // one tap, one microphone: a second tap while it opens is the same wish
    this.#tapListen();
    return 'listening';
  }

  /** Whether a turn can run: with nothing open (`me`) none does (#drain), so no microphone is made there (#openEarNow; tap says 'typing'). */
  #turnRuns() {
    return (this.#target ?? ME) !== ME;
  }

  /** A window outlives the turn until something is said, or its time: a tap's, or the one after she spoke. */
  #window() {
    return this.#ear?.owner === 'tap' || this.#ear?.owner === 'after';
  }

  /** A tap's microphone is opening: it may yet say why it can't. */
  tapOpening = false;

  /** The tap whose window is opening, until it opens, or the Stop or her words beginning (#begin) let it go. @type {object | null} */
  #tapping = null;

  /**
   * The user tapped to talk (spec §10.4): the microphone opens ("One moment…" until then, while she works too, unless a microphone is open or her question
   * waits), or an open one becomes the tap's, and it closes 8 s from when it can hear (from the tap, on one open), whatever her work does (#openEarNow, #armEar). A line taken from it (one that wakes her, joins
   * her work, or answers her) makes it her turn's, unless a tap has claimed it since the line began (#route, Began); her turn's microphone still open at her turn's end
   * closes or becomes the window after she spoke (#afterTurn). While she works, the sign keeps her work (#setState).
   */
  #tapListen() {
    this.tapOpening = true;
    const mine = (this.#tapping = {});
    if (!this.#ear?.session && !this.#pending) this.#setState('opening');
    this.#openEar('tap', () => Date.now() + LISTEN_S * this.secondMs, mine).then(async (deaf) => {
      this.tapOpening = Boolean(this.#tapping && this.#tapping !== mine);
      // A newer tap took its place while it opened, or her words began (a Stop ends the open itself, as 'Listening stopped.'): a newer tap's open joins this microphone, or opens its own. Nothing closes here.
      if (this.#tapping !== mine) return void this.#emit('state', this.state);
      this.#tapping = null;
      if (deaf || !this.#ear) {
        // The card said why; whoever waits on it hears it came to nothing; with nothing open and no turn, she sleeps; at work, the dock shows her work again.
        if (!this.#ear && !this.#pending) return void (this.#busy ? this.#rework() : this.#setState(this.online() ? 'sleeping' : 'offline'));
        return void this.#emit('state', this.state);
      }
      const p = this.#pending;
      if (p) {
        // Not a wait whose own listening's time is over (arm gone, hold kept): only its line's verdict answers it.
        if (!(p.kind === 'wait' && p.hold && !p.arm)) {
          p.listening = true; // an ask's answer may be spoken, a wait's too, and one voice going off stopped listening for
          p.ear = this.#ear;
        }
        if (this.#half.voice()) this.#voiceNow = true; // the tap holds voice on for this exchange: her reply to the answer is said
      }
      this.#setState('listening'); // its 8 s run from when it opened, or from this tap's claim (#openEarNow)
    });
  }

  /**
   * The open microphone's one end (by), given as it opens, as a tap claims it (#openEarNow) or as her turn's becomes the window after she spoke (#after). Nothing said or
   * judged moves it, nor does noise. Never armed while someone speaks (a line's or a click's end arms it again; a verdict moves no end); at its time
   * it closes unless her own listening holds it (#endEar).
   */
  #armEar() {
    const ear = this.#ear;
    if (!ear) return;
    clearTimeout(ear.timer);
    if (this.#speaking || !ear.session) return; // one that can't hear yet has no end to keep: #openEarNow arms it once it hears
    ear.timer = setTimeout(() => this.#endEar(ear), Math.max(0, ear.by - Date.now()));
  }

  /**
   * The microphone's end has come: it closes (#closeEar), unless her own listening holds it while its limit is to come, never with Keep my music playing on: there only
   * a tap's microphone is open, and it ends at its 8 s, so the session goes back to the mixing kind.
   * @param {Ear} ear @returns {boolean} whether it closed
   */
  #endEar(ear) {
    const p = this.#pending;
    if (this.#ear !== ear || (p?.arm && p.listening && p.ear === ear && !this.voice?.keepMusic)) return false;
    this.#closeEar();
    return true;
  }

  /** The microphone, if still open, is her turn's from now on, with the end it has: what begins in it is no tap's, and her turn's end closes it (#afterTurn). @param {Ear | undefined} ear */
  #turnsEar(ear) {
    if (!ear || this.#ear !== ear) return;
    ear.owner = 'turn';
  }

  /** The window after she spoke: its microphone closes at its end, and no tap's line is said into it. @param {Ear} ear @param {number} by */
  #after(ear, by) {
    Object.assign(ear, { owner: 'after', by });
    this.#armEar();
  }

  /**
   * The end of a turn: speech streamed whose call never ran stops, and what was heard of it is written (#cutSpeech); a microphone still the tap's (a tap opened or claimed
   * it, and no line made it her turn's) is left to its own end; her turn's closes, or becomes the window after she spoke when she listens on (with none
   * open, one opens as that window); an open window after she spoke keeps its own deadline, unless she went to sleep with a speak, show or ask (#facts.closed), which closes it
   * (spec §6.2, §10.4); after a turn that worked, the half that hears writes down what was heard.
   * @param {boolean} ok @param {string} wakeId @param {TurnEnd['by']} by
   */
  async #afterTurn(ok, wakeId, by) {
    await this.#cutSpeech(wakeId, by);
    // She spoke and didn't sleep: she listens on (the second-drive design), through the gate, while its time is left; sleep, the user's Stop, or none left closes it.
    // Not with Keep my music playing on: her turn's microphone (a tap's that a line made hers) closes with her turn, and none opens by itself (spec §10.4).
    const until = this.#facts.until; // read now: a next turn may begin while the window opens
    const listens = ok && !this.#userStop && this.#facts.aloud && !this.#facts.closed && !this.#wentToSleep && !this.#aloudOnly && !this.#cut && this.#half.voice() && Boolean(this.voice?.on)
      && !this.voice?.keepMusic && until > Date.now();
    if (this.#ear?.owner === 'turn' || (this.#ear?.owner === 'after' && this.#facts.closed)) {
      if (listens && this.#ear) this.#after(this.#ear, until); // the deadline stands: her last words plus the silence
      else this.#closeEar();
    } else if (!this.#ear && listens) {
      this.#afterOpening = true;
      this.#openEar('after', () => until).then((deaf) => {
        this.#afterOpening = false;
        if (deaf || this.#ear?.owner !== 'after') {
          // Whoever waits on this window hears it came to nothing; her turn may have ended as it opened (#rest said Listening): with no turn and no microphone, she sleeps.
          if (!this.#busy && !this.#ear && this.state.name === 'listening') return void this.#setState(this.online() ? 'sleeping' : 'offline');
          return void this.#emit('state', this.state);
        }
        if (this.#busy) this.#emit('state', this.state); // a turn runs (writing down what it heard, or a second one): its end sets Listening (#drain)
        else this.#setState('listening');
        this.#after(this.#ear, until); // its deadline stands under a turn too
      });
    } else if (!this.#ear && this.#voiceNow) this.voice?.session('playback'); // after speaking (spec §10.1)
    await this.#writeChatter(wakeId);
    if (ok && this.#half.voice()) await this.#writeDown(wakeId, undefined, { counts: true });
    await this.#writeChatter(wakeId); // judged while the words were written down
  }

  /**
   * The words of what was heard are written down, and the sound is let go (spec §10.3). When nothing could write it down, the sound stays for the next turn
   * that works; after WRITE_TRIES it is written as not transcribed. final: the last chance (housekeeping that must summarize them now: the sound goes at once);
   * counts: a turn's own try (a failure of it is one of WRITE_TRIES; an unforced housekeeping write-down keeps the sound and counts nothing).
   * @param {string} wakeId @param {string[]} [ids] @param {{ final?: boolean, counts?: boolean }} [o]
   * @returns {Promise<string[]>} the segments still not written down, whose sound is kept
   */
  async #writeDown(wakeId, ids = this.transcript.unwritten(), { final = false, counts = false } = {}) {
    const voice = this.voice;
    if (!voice) return [];
    const { role } = this.#half;
    const hearer = await this.#hearer(role);
    /** @type {string[]} */
    const left = [];
    // One written since its caller's list was made (housekeeping's, from the log before its cut) keeps that record: the last one is read.
    const open = new Set(this.transcript.unwritten());
    for (const id of ids) {
      if (!open.has(id)) continue;
      if (!voice.memory.get(id)) {
        // Its sound went with an earlier start, and no clip was kept: it can never be written down (its bubble says so).
        const clip = this.transcript.messages.some((m) => m.parts.some((p) => p.type === 'speech' && p.id === id && p.clip));
        if (!clip) await this.#log({ type: 'heard.text', actor: 'system', data: { of: id, wake: wakeId, text: NOT_TRANSCRIBED, by: null } });
        continue;
      }
      const r = await voice.writeDown(id, { scope: this.scope, wake: wakeId, ...(hearer ? { hearer } : {}), ...(role === 'main' ? {} : { role }) }).catch(() => null);
      if (!r && !final) {
        // Nothing wrote it down this time (a rate limit, say): the sound stays, and the next turn that works tries again. Only a turn's own try counts:
        // housekeeping's (the cold start's tidy-up, the warm timer) comes between turns and may come after a single one.
        const tries = (this.#writeTries.get(id) ?? 0) + (counts ? 1 : 0);
        if (counts) this.#writeTries.set(id, tries);
        if (tries < WRITE_TRIES) {
          left.push(id);
          continue;
        }
      }
      this.#writeTries.delete(id);
      const stray = r?.text ? strayLanguage(r.text, await this.#languages()) : '';
      await this.#log({ type: 'heard.text', actor: 'system', data: { of: id, wake: wakeId, text: r ? r.text : NOT_TRANSCRIBED, by: r?.by ?? null, ...(stray ? { strayLanguage: stray } : {}) } });
      voice.memory.drop(id, r?.text);
    }
    return left;
  }

  /**
   * Whether Kokoro's settings give her an ear for a heard line (spec §10.3): "Send audio to the model" is in the speech-in list (one list, Koe's call and hers
   * read it alike) and a model of the main role takes audio. Whether her call will hear it is not guessed: Koe reads how her last call ended (Half.kokoroDown).
   * @returns {Promise<boolean>}
   */
  async #kokoroCanHear() {
    const cfg = await this.llm.config();
    return (cfg.roles['speech-in']?.models ?? []).includes('send-audio') && chatCandidates(cfg, 'main').some((/** @type {string} */ id) => cfg.models[id] && modelOf(cfg.models[id]).input.includes('audio'));
  }

  /**
   * Who writes heard sound down for "Send audio to the model" (spec §10.3): the model that heard it
   * in this turn, else (housekeeping) the half's role's first model that takes audio.
   * @param {string} role @returns {Promise<string | undefined>}
   */
  async #hearer(role) {
    if (this.#heardBy) return this.#heardBy;
    const cfg = await this.llm.config();
    return chatCandidates(cfg, role).find((/** @type {string} */ id) => cfg.models[id] && modelOf(cfg.models[id]).input.includes('audio'));
  }

  /**
   * Writes what was heard (spec §10.2: transcripts go into the log). @param {Heard} h
   * @param {{ wake?: string, meanwhile?: boolean, answer?: string, dismissed?: boolean, gate?: string, sent?: string }} o sent: when they said it, of one written late (#sentLate)
   * @param {(ev: Parameters<typeof record>[2]) => Promise<unknown>} [log]
   */
  async #logHeard(h, o, log = (ev) => this.#log(ev)) {
    // The sound is kept only with "keep voice clips" (spec §10.2), as a blob the event names (§4.9), in the smallest format this phone makes and plays.
    const clip = this.voice ? await this.voice.keep(h) : { data: {}, blobs: [] };
    // at: when they began (h.at is when the segment ended; a dictated line's is when its words came), as a live line's: words begun before a question was put leave it open (talk.js endsQuestion).
    // A word or two plainly in a language the user doesn't speak is flagged, as on the live path (spec §10.9): never a change of language.
    const stray = typeof h.text === 'string' && !o.dismissed ? strayLanguage(h.text, await this.#languages()) : '';
    await log({
      type: 'heard', actor: 'user',
      data: {
        id: h.id, ...(o.wake ? { wake: o.wake } : {}), at: h.at - h.ms, ms: h.ms, source: h.source, ...(typeof h.text === 'string' ? { text: h.text } : {}), ...(stray ? { strayLanguage: stray } : {}),
        ...(o.meanwhile ? { meanwhile: true } : {}), ...(o.answer ? { answer: o.answer } : {}), ...(o.dismissed ? { dismissed: true } : {}), ...(o.gate ? { gate: o.gate } : {}),
        ...(o.sent ? { sent: o.sent } : {}), ...clip.data,
      },
      blobs: clip.blobs,
    });
  }
}

/** The messages with each swapped photo replaced by its new copy. @param {import('../llm/contract.js').Message[]} messages @param {Map<string, any>} swaps */
function replaceImages(messages, swaps) {
  return messages.map((m) => ({
    role: m.role,
    parts: m.parts.map((p) => {
      const c = p.type === 'image' && p.hash ? swaps.get(p.hash) : null;
      return c ? { ...p, hash: c.hash, mediaType: c.mediaType, ...(c.data ? { data: c.data } : {}) } : p;
    }),
  }));
}

/** A refused photo in plain words, with what to try (spec §17). @param {import('./refusals.js').Learned | null} learned */
function refusedText(learned) {
  /** @type {string[]} */
  const takes = [];
  if (learned?.maxBytes) takes.push(t`at most ${num(learned.maxBytes / 1_000_000, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`);
  if (learned?.maxEdge) takes.push(plural(learned.maxEdge, 'at most # pixel on a side', 'at most # pixels on a side'));
  if (learned?.maxCount) takes.push(plural(learned.maxCount, 'at most # photo at a time', 'at most # photos at a time'));
  if (learned?.formats?.length) takes.push(t`only ${list(learned.formats.map((x) => x.replace('image/', '').toUpperCase()), 'or')}`);
  return takes.length ? t`The model refused a photo (it takes ${list(takes, 'plain')}), and annai couldn't make a copy it takes. Try smaller photos in Settings → Photos → Photos for Shiori, or another model in Settings → Models.`
    : t`The model refused a photo, and annai couldn't make a copy it takes. Try smaller photos in Settings → Photos → Photos for Shiori, or another model in Settings → Models.`;
}

/**
 * Why tidying up failed, with what the user can do: the card's words, or (plain) annai's English for the log. @param {import('../llm/fallback.js').Why} why @param {boolean} [plain]
 * @param {{ names?: (name: string) => string }} [o] names: as whyWords'
 */
export function tidyFailed(why, plain = false, { names } = {}) {
  /* en */
  if (plain) return `${whyWords(why, true, { names })} Until it is tidied up, the conversation is too long for her model. Check the models in Settings → Models, or try again later.`;
  return sentences(whyWords(why, false, { names }), t`Until it is tidied up, the conversation is too long for her model. Check the models in Settings → Models, or try again later.`);
}

/**
 * The card of a stop on an error, a read the phone refused included: Shiori's turn (#drain) and live talk (#over in koe/live.js) say it in the same words.
 * @param {unknown} e
 */
export function stoppedCard(e) {
  return { tone: /** @type {const} */ ('warn'), title: t`Shiori stopped`, body: t`Something went wrong: ${String(/** @type {any} */ (e)?.shown ?? thrownWords(e))}`, error: e };
}

/**
 * What a wake the hour's limit skipped was, in the screens' words, from its data (a plugin, what fired, the files), never its
 * English reason, which is the model's. @param {Wake} w @param {number} n the wakes an hour allowed
 */
function skippedWords(w, n) {
  const titles = (w.titles ?? []).map((x) => x.replace(/[.!?。！？]+$/u, ''));
  const files = (w.files ?? []).map((p) => p.split('/').pop() ?? p);
  if (w.kind === 'plugin' && w.plugin) return plural(n, 'The plugin {0} woke her more than the # time an hour you allow.', 'The plugin {0} woke her more than the # times an hour you allow.', w.plugin);
  if (titles.length) return plural(n, 'A reminder, or something she watches for, woke her more than the # time an hour you allow: {0}.', 'A reminder, or something she watches for, woke her more than the # times an hour you allow: {0}.', list(titles));
  if (files.length) return plural(n, 'Files you added woke her more than the # time an hour you allow: {0}.', 'Files you added woke her more than the # times an hour you allow: {0}.', list(files));
  return plural(n, 'Something woke her more than the # time an hour you allow.', 'Something woke her more than the # times an hour you allow.');
}

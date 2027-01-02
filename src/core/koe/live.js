import { LiveInput } from '../realtime/input.js';
import { escapeTags, quote, wrapNote, theirs, koeLine, sentWords } from '../agent/blocks.js';
import { LABELS, NOTE_UNSAID, reminderData, stoppedCard, told } from '../agent/loop.js';
import { newId, SYS_DEVICE, ensureDeviceScope, ME } from '../scopes.js';
import { forget } from '../forget.js';
import { resolveEvent, STOPPED } from '../agent/transcript.js';
import { spentToday, budgetStop } from '../agent/budgets.js';
import { definitions } from '../agent/tools.js';
import { modelOf } from '../llm/config.js';
import { ProviderError } from '../llm/contract.js';
import { COOLDOWN_MS, linkFailed } from '../llm/fallback.js';
import { strayLanguage } from '../languages.js';
import { joinPcm } from '../voice/pcm.js';
import { VoiceLevel } from '../voice/level.js';
import { newLoud, pushLoud, loudMs } from './loud.js';
import { t } from '../l10n.js';
import { thrownWords } from '../errors.js';

/**
 * Koe live (spec §10.8): Koe as a realtime voice model, a session at a time, opened and closed as §10.8 says, never by itself.
 * @typedef {import('../realtime/open.js').LiveSession} LiveSession
 * @typedef {import('../agent/loop.js').Wake} Wake
 * @typedef {{ said: string, bytes: number, held: Uint8Array[], stream: import('../voice/platform.js').PlayerStream | null, spoken: boolean, wordAt: number, soundAt: number,
 *   tools: boolean, cut: boolean, whole: boolean, logged: boolean, goesOn: boolean, calls: number, done: boolean, loud: import('./loud.js').Loud, made?: boolean, playedMs?: number, stalled?: boolean, audible?: boolean, playAt?: number, endBy?: any, first?: Wake,
 *   before?: boolean, more?: boolean, pauseAt?: number, due?: { text: string | null, theirs?: boolean } | null }} Turn  one of Koe's; held: its sound until a real word;
 *   stalled: its sound stopped coming out, so its stream was let go, and its words are said by the speech voice;
 *   goesOn: it called a tool it speaks after; calls: its tool calls not answered yet; done: the provider ended it; made: the provider said all of it is made
 *   (its `made`), so no more of it comes (what a call answered without `silent` brings is the next turn, #endNow); loud: where its last loud frame of sound ends (#whole);
 *   playedMs: how much was heard, once its stream was stopped (#heardMs); whole: cut, but all of it was heard (#whole); audible: its sound has started playing, so its words may show; endBy: the timer that ends it if no turnComplete comes (#endLater);
 *   soundAt: when its sound began to arrive; playAt: when its voice began, its stream made (#play), later when it waited for her first word or another voice; first: the first of Kokoro's notes in flight as it began (#settle);
 *   before: an input went in while it was open (#answer), so it began before that input: nothing of it answers a wait (#answers); more: what she says after a look-up (#looksUp); pauseAt: their first pause since its word came (#mayPlay); due: the wait it began in, which its first word ends (#tool)
 * @typedef {{ sent: number, spoke: boolean, timer: any, idle?: boolean }} Mark  an urgent note's (LiveKoe's #urgent); idle: what waited, going in with nothing before it, so its turn is the next to end
 * @typedef {{ text: string, told?: boolean, kokoro?: boolean, wake?: Wake, theirs?: boolean, id?: string | number, images?: { mediaType: string, data: string }[], hear?: Hearing, s?: LiveSession | null, answered?: boolean }} Waiting  what goes into a session, kept until it is over (LiveKoe's #notes);
 *   told: annai's own line, which the log holds none of; kokoro: Kokoro's own note, which its immediate note replaces; wake: a wake with nothing owed (#say), which a close hands on; theirs: their line (send), with its photos, or their spoken turn once it has ended (hear), which goes in as its sound; id: theirs in the log, a line's seq or a spoken turn's id (#connect);
 *   s: the session it went into last: that one has it while it is the one in use (#has), else it waits, before its first and after a drop alike; answered: she has begun on it there (#on), not to look something up, which says that her answer is still to come (#tool)
 * @typedef {{ text: string, of: object, by: number, more: boolean, timer: any }} Late  the stretch's note waiting (LiveKoe's #late)
 * @typedef {{ id: string, text: string, at: number, ms: number, pcm: Int16Array[], logged: string | null, answered?: boolean, dismissed?: boolean, late?: boolean, own?: boolean, peak?: number, tapped?: boolean,
 *   her?: boolean, waits?: boolean }} Hearing
 *   answered: her verdict came (dismissed: answered with nothing); own: its peak was at the user's own level (the level check); peak: its loudest, to learn from if she answers it; tapped: begun in a tap's lift;
 *   waits: begun while she looked something up, so no session has heard it yet (#looksUp); her: begun over her voice (LiveInput's overHer); pcm: its sound, 15 s at most (LiveInput's maxMs)
 * @typedef {{ koe: import('../agent/loop.js').Agent, llm: any, voice: import('../voice/voice.js').Voice | null, store: import('../types.js').Store,
 *   nonce: string, model: () => string | null, setup: (goes?: () => Set<string | number>) => Promise<{ instructions: string, context: string, languages?: import('../llm/contract.js').Languages, known?: import('../languages.js').LanguageSettings }>, visible: () => boolean,
 *   release: () => void, notice: (n: import('../agent/loop.js').Notice) => void, told: (state: 'live-open' | 'live-closed') => void,
 *   dropped: (cut: boolean) => void, changed: () => void, back?: () => void, budgets: () => Promise<any>, timeZone: () => string, asked: (works?: boolean) => boolean, stands: () => boolean, looks: () => boolean, secondMs?: number,
 *   unsaid: (notes: Wake[]) => void, owed: (notes: Wake[]) => void, left?: (notes: Wake[], here?: boolean) => void, spoke?: () => void, ws?: import('../workspace.js').Workspace,
 *   held?: () => Promise<void> | null, voiceOut?: () => Promise<void> | null, saying?: (words: string) => void, noisy?: (heard: string) => void,
 *   heard?: (line: { id: string, text: string, at: number, her: boolean }) => void, speech?: (on: boolean, line?: { id: string, at: number, her: boolean }) => void }} LiveHost
 *   Halves's: setup: goes: asked for the ids of their lines that go in once the session is up, so not among the conversation's last ones too; release: the speech pipeline lets go of the voice; asked: Koe's question to Kokoro stands, and he is busy (works: with something else than waiting for her); stands: the first alone, whatever he does; back: no session took a typed line; looks: he has one of hers he hasn't told her of (LOOKS); unsaid: Kokoro's notes for the user Koe never
 *   passed on, asked once more; owed: those a session closed on before Koe passed them on, to hand on; left: those a switch to another
 *   conversation leaves, shown there, and those a tap or a sound cut her off in (here), shown silently, as the conversation still open's; spoke: the user's spoken turn ended; ws: where this device keeps that the talk-over card was shown;
 *   held: Start fresh runs, until it settles: a session opens only after it, from the fresh start; voiceOut: annai's other voice is saying something, until it settles
 *   (a reminder finishes first); saying: her words so far, while she speaks
 *   them (the dock's bubble), as the transcript grows; her line is written once, at the end; noisy: sound never stopped
 *   (a user turn that began after the quiet spell ran out was let go), with what was heard: Kokoro decides whether Koe sleeps; heard: a line's words as its transcript
 *   comes, long before its entry (Koe's turn's end), for annai's card; speech: the user's turn began (line: the line it begins), or ended, for annai's card
 */

/** Tool answers that add no speech (decision 10). */
const SILENT = ['tell_kokoro', 'show', 'ask', 'already_told', 'sleep'];
/** Opens the user asked for: they listen with the quiet spell; any other (a trigger, a note, back in view) listens only briefly. */
const ASKED = ['tap', 'typed'];
/** The ask once more, as a text Koe's (§6.8), in annai's words. */
const CUE = `[annai] ${escapeTags(JSON.stringify(NOTE_UNSAID))}`;
/** How a note of Kokoro's opens (wrapNote). */
const NOTE = '<from_kokoro';
/** The ask again when the user's turn got no sound and no word, only calls (the watchdog). */
/* en */ const UNANSWERED = `[annai] ${escapeTags(JSON.stringify('Nothing you did reached the user after what they said last: answer them aloud.'))}`;
/**
 * annai's line before one of theirs, while Kokoro works on what she asked him. Real Gemini 3.8 Live, 2026-12-21: with it she made up no result and never asked him the same again (161 runs); without it she did, 4 times in a note said to be urgent,
 * which starts his look-up over. Two shorter forms were not enough.
 */
/* en */ const LOOKS = '[annai] Your lookup is still running; its answer will come by itself. If asked, say so; answer anything else as usual.';
/**
 * annai's line before what goes in over a reply the tap cut. Real Gemini 3.8 Live, 2026-12-25: without it she went back to that reply before the note in 5 of 12 runs ("...and then lunch at Nepenthe at noon. Please note
 * that parking …"), with it in none of 24, and a note for her alone stays unsaid. Asked to go on, she says more of it but may leave out what they never heard, with the line or without (without: 4 of 4 runs).
 */
/* en */ const CUT_OFF = '[annai] The user stopped you there: that reply is over, never go back to it.';
/** Tools that pass a note on to the user, as words do, or settle it as passed on. */
const REACH = ['show', 'ask', 'already_told'];
/** Tools that did what they asked for: it is not asked of the session after a drop, which would do it twice. The others only look. */
const DID = ['tell_kokoro', 'show', 'ask', 'write', 'edit', 'patch', 'watch_cancel'];
/**
 * annai's own words to her, which a model said aloud as its whole line instead of doing them: the tools she calls without speaking (SILENT) and `silent`
 * (a tool answer's scheduling). Real Gemini (2026-11-12, 1 of 63 notes): her whole line for a note was "silent", which passed the note on, and it was lost.
 * A whole line that is only one is no answer (bare), nor one that is only a bracketed stage direction (STAGE); a strict match, so a sentence that holds one is an answer.
 */
const BARE = [...SILENT, 'silent'].map((w) => w.replace(/_/g, ' '));
/** This device's record of the cards about voice it has shown once. */
const HINTS = '/voice-hints.json';
/** Where her voice doesn't reach the microphone, so speaking may cut her off (spec §10.4): elsewhere, half-duplex. */
const DUPLEX = ['headphones', 'car'];
/** What rests no live model beside the link's own failures (linkFailed): no connection in an open's time, a close, no protocol (the user's pick, 2026-11-30: only a provider's refusals rest it). */
const NOT_ITS_FAULT = new Set(['timeout', 'cancelled', 'type-missing']);
/**
 * After the user's turn ends (in half-duplex), her answer's voice waits at least this long from that end (mayPlay): a thinking pause
 * ended the turn, and they may go on. 500 ms and 1 s let her in over the user (spec §10.8, Sound).
 */
export const HOLD_MS = 1200;
/** Her waiting voice starts once the microphone has been quiet this long, or this much past the wait, whatever it hears. */
const STILL_MS = 100;
const CAP_MS = 1000;
/** A time ran out (the quiet spell, a tap's floor) on speech the microphone still holds: it looks again after this. */
const HELD_LOOK_MS = 250;

/**
 * Whether her waiting voice may start (half-duplex only; spec §10.8, Sound): never while speech has begun; else once HOLD_MS have passed
 * since the user's turn ended and the microphone is quiet now, or CAP_MS past the later of that and her first word, whatever it hears.
 * In full duplex the user cuts her by speaking, and in a noisy room a wait would only let the noise's turns cut more answers: she plays at once.
 * @param {{ hearing: boolean, stillMs: number, noisy: boolean } | null} input @param {{ duplex: boolean, sinceEndMs: number, sinceWordMs: number }} o
 */
export function mayPlay(input, { duplex, sinceEndMs, sinceWordMs }) {
  if (!input || duplex || input.noisy) return true;
  if (input.hearing || sinceEndMs < HOLD_MS) return false;
  return input.stillMs >= STILL_MS || Math.min(sinceEndMs - HOLD_MS, sinceWordMs) >= CAP_MS;
}
/** Her voice's stop fades out over 12 ms at most; with the output's latencies and this margin after, it is surely silent. */
const STOP_FADE_MS = 12;
const FADED_MARGIN_MS = 20;
/**
 * Her turn's sound all in, its stream is stopped as stalled this long past its length (a context iOS suspends mid-reply never
 * plays it out, which would leave the microphone deaf and Koe busy until a tap).
 */
const STALL_S = 3;
/** A session that gives no answer this many seconds after the user's turn (from when their words come back as she heard them) or a text turn is silent. (One that gives nothing at all back after their turn is a dead link, which openLive finds by its own limit.) */
export const SILENT_S = 8;
/** The longest a session waits for annai's own voice, in case that never ends: one that opens (Halves #voiceOut), and one that connects again or is about to close, for a line of hers behind it (#later). */
export const SAID_WAIT_S = 60;
/** An urgent note's mark ends this long after it went in if no sound of hers has begun, and this long after it however long she talks. */
const URGENT_S = SILENT_S;
const URGENT_MAX_S = 20;
/**
 * The stretch's note (Kokoro's sleep) waits for her verdict on the user's turn going on, or awaiting her, at most this long after that
 * turn ends: on the real clock, as the provider's verdict comes.
 */
const STRETCH_WAIT_MS = 3000;
/** A user turn that begins this soon after one ended at the cap is the same sound going on, not the user beginning. */
const AFTER_CAP_MS = 500;
/** How long a session a trigger or a note opened listens after it speaks (not silenceSeconds, as a longer open microphone during music costs more). */
export const LIVE_ANSWER_S = 8;
/**
 * Of their turns she hasn't begun on, those before the one they speak now are kept while they hold no more than this: what one turn can, LiveInput's maxMs (15 s), the 0.4 s it keeps before a turn and a frame (a turn run to the cap held
 * 15,104 ms, measured). A pause of 0.7 s cuts a question in two, and a "hello?" follows one that got nothing. Without it the turns of music she never rules on would pile up, 480 KB each. The first that waits to go in is kept past it:
 * what they said first while she looked something up is not lost to the talk after it, so what waits is at most that one turn, this much and the turn just ended: about 46 s of sound, 1.5 MB, and about 60 s (1.9 MB) while a further turn is being spoken.
 */
const HEARD_MS = 15_500;
/** "Ignoring" shows this long past the last frame the minimum kept out, so it doesn't flicker. */
const IGNORING_HOLD_S = 3;
/** How long a tap lifts the level check: for a time, not a turn, as the next lyric would take a turn's lift and leave the soft word out. */
const LIFT_S = LIVE_ANSWER_S;
/**
 * Past the end of her sound: the wait for the turnComplete of a turn whose tool call was answered silently (measured: the design, section 3, item 6), and the margin of an open
 * turn's overdue end at the quiet spell (#quietEnd). A plain turn's end is measured too: real Gemini's turnComplete came 0.19 to 0.63 s after her last audible sound (113 notes,
 * 2026-11-12: docs/lessons-full.md, "Heard whole is all made and all played"), and within -54 to +115 ms of the modelled play end (the chunks played back to back from the first,
 * waiting when the player runs dry) in all 215 replies, notes and short ones ending in a call (real Gemini, 2026-11-12, 28 sessions). The line #quietEnd counts doesn't wait
 * when the player runs dry, so it sits early by a provider's pause inside a reply (9 of 234 replies, 0.10 to 1.23 s): the latest healthy end, about 1.35 s past that line, is inside 2 s.
 */
const TURN_END_S = 2;

/**
 * A realtime model's transcript as annai keeps it: no markup (measured: `<!-- … -->`, `<no speech>`, `{pause}`, even cut off), escaped.
 * A pair of tags whose content is only child elements, each holding text, with nothing but white space between them, goes whole, with that
 * content, before any lone tag goes: an element of elements is data, not words (measured, once in about 22 live sessions:
 * 「かしこまりました。<ratings>\n<rating>positive</rating>\n</ratings>」, whose "positive" would show as hers). A pair around any other
 * content keeps its words and loses only its tags, as a lone tag does: Koe says such words aloud (measured, 2 of 7,350 turns of hers:
 * `Highway <number>1</number>.`, and a sentence inside annai's own `<from_kokoro id="…">…</from_kokoro>` note form), and a first child
 * that is a tag or a comment says nothing about the words after it. A block with a comma between its children keeps its words, as it
 * did before this rule (a known trade-off: no such shape has been seen).
 * @param {string} text
 */
export const cleanSaid = (text) => escapeTags(String(text ?? '').replace(/<!--[\s\S]*?(?:-->|$)|<([A-Za-z][\w.:-]*)(?:\s[^>]*)?>\s*(?:<([A-Za-z][\w.:-]*)(?:\s[^>]*)?>[^<]*<\/\2\s*>\s*)+<\/\1\s*>|<[^>]*(?:>|$)|\{[^}]*(?:\}|$)/g, ' ').replace(/\s+/g, ' ').trim());
/** Whether a transcript holds a word: a letter or a digit. @param {string} text */
export const realWord = (text) => /[\p{L}\p{N}]/u.test(cleanSaid(text));
/** Her whole line is only a bracketed stage direction, "(No speech)" or "[silence]": Gemini's own mark for sound with no words in it (real, 1 of 563 lines, 2026-11-12), as `<no speech>` is, which cleanSaid strips. */
const STAGE = /^(?:\([^()]*\)|\[[^[\]]*\])[.!?…\s]*$/;
/** Whether her whole line is only one of annai's own words to her (BARE) or a bracketed stage direction (STAGE), in any case, with no more than punctuation around it. @param {string} text */
const bare = (text) => {
  const t = cleanSaid(text);
  return STAGE.test(t) || BARE.includes(t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/_/g, ' ').toLowerCase());
};
/** Takes an item out of the list it waits in (#go): whether it was still there; if not, a session has it. @template T @param {T[]} list @param {T} item */
const takeOut = (list, item) => {
  const i = list.indexOf(item);
  if (i >= 0) list.splice(i, 1);
  return i >= 0;
};
/** @param {Uint8Array} b 16-bit PCM */
const samples = (b) => new Int16Array(b.slice(0, b.length & ~1).buffer);
/** @returns {Turn} */
const newTurn = () => ({ said: '', bytes: 0, held: [], stream: null, spoken: false, wordAt: 0, soundAt: 0, tools: false, cut: false, whole: false, logged: false, goesOn: false, calls: 0, done: false, loud: newLoud() });
/** What was heard of a turn cut off there is marked so, once. @param {Hearing} h */
const cutOff = (h) => { if (h.text.trim() && !h.text.endsWith('✂')) h.text += '✂'; };
/** @returns {Hearing} */
const hearing = () => ({ id: newId('h'), text: '', at: Date.now(), ms: 0, pcm: [], logged: null });

export class LiveKoe {
  /** @type {'closed' | 'opening' | 'open'} */
  state = 'closed';
  /** The microphone is open: what is said streams to the provider (the chip says so). */
  listening = false;
  /** Koe's voice plays (voice on, sound unlocked, the page in view); else its words are bubbles. */
  voiced = false;
  /** @type {string | null} */
  modelId = null;
  /** @type {LiveSession | null} */
  #s = null;
  /** The setup of the session in use; goesIn: their lines left out of its context, as they went in as themselves. @type {{ instructions: string, context: string, tools: string[], after: number, goesIn: Set<string | number> } | null} */
  #setUp = null;
  /** The turns annai wrote to the session since that setup which the log holds none of (a reminder's), for What each half sees. @type {{ ts: number, text: string }[]} */
  #told = [];
  #wake = '';
  /** The conversation this session was made for, bound as it connects: every line it writes goes there, whichever one Koe has open by the time the write runs (a switch moves her target before the stopped stream's last lines are written). */
  #scope = '';
  /** What the user speaks, the browser's language where they chose none: a very short transcript in another language is flagged against it. @type {import('../languages.js').LanguageSettings | null} */
  #languages = null;
  /** @type {LiveInput | null} */
  #input = null;
  /** Speaking may cut her off now: "Cut her off by speaking" is on, and the microphone in use is headphones' or the car's. */
  #duplex = false;
  /** It follows the audio devices coming and going. */
  #devices = false;
  /** Speech begun over her on the speaker this session, let go; whether the card saying a tap talks over her was shown; the route. */
  #overs = 0;
  #hinted = false;
  #routeName = 'unknown';
  /** Why it closes once Koe's sentence has ended (a drive's end turned voice off), the microphone closed already. @type {string | null} */
  #closing = null;
  /** A tap opened it to talk: Kokoro's kept notes wait for the user's first turn to end, or 2 s with no speech. @type {any} */
  #hearFirst = null;
  /** When the user's turn ended. */
  #endedAt = 0;
  /**
   * Waiting for an answer: to a text turn's words, or the user's turn (null); '': what she says after a call she speaks after, which no input put in. Only a
   * turn of hers begun after the input went in answers it (#answers). strict: only a word, sound at its turn's end, or a card or question shown
   * answers (the user's turn, and annai's ask again); tools: tool calls came, and nothing else yet (the user's turn is then asked again at SILENT_S);
   * more: what she says after a call she speaks after, answered aloud (#tool): nothing new goes in until it comes (#idle); theirs: what they say or send waits for it too (#looksUp), till they tap past it; cue: the text is annai's ask once more, so silence on it ends in annai saying them;
   * fyi: the text tells her of what annai said itself (told), which asks for nothing, so silence on it is an answer (#silent); behind: the last step found it still going up.
   * @type {{ timer: any, text: string | null, strict: boolean, tools: boolean, more?: boolean, theirs?: boolean, cue?: boolean, fyi?: boolean, behind?: boolean } | null}
   */
  #due = null;
  /** The session LOOKS went into since she last asked Kokoro: it says so once for each question of hers, and again in a fresh session. @type {LiveSession | null} */
  #looksTold = null;
  /** The lines they sent that are on their way in (send: its open, its reads): the page going out of view meanwhile gives the line's card (#away). Any close ends them once the page's card is decided: a line a tap or another close took first gets none of the page's, and the page going twice meanwhile gives one card. @type {Set<any>} */
  #coming = new Set();
  /** A silent session was replaced already, with no answer since: the next silence is only traced. */
  #rescued = false;
  /** @type {Hearing | null} */
  #hear = null;
  /** Koe's turn now, the one whose voice plays, and the one just ended (words trailing it are its own, dropped once cut). @type {Turn | null} */
  #t = null;
  /** @type {Turn | null} */
  #sounding = null;
  /** Koe's turn with a word, its voice waiting while the user may still speak (HOLD_MS); and its turns that came after, in order. @type {Turn | null} */
  #pending = null;
  /** @type {Turn[]} */
  #queue = [];
  /** @type {any} */
  #holdTimer = null;
  /** Playback back once her stopped voice has faded out (close). @type {any} */
  #toPlayback = null;
  /** @type {Turn | null} */
  #trail = null;
  /**
   * What goes into the session, in the order it came: their lines with their photos, their spoken turns, the wakes with nothing owed (#say's; one whose cues a model has now, #went), Kokoro's notes for her alone
   * (one for the user, and a reminder owed, are #owed's). Each waits until a session has it (#has): for her turn and voice to end, the page to be in view, the next session once one is lost (#idle). Nothing goes into a session
   * that isn't there, so a lost one leaves nothing to compare: all it had waits again, and goes in as it went in, with nothing asked in annai's words. One leaves when it is over: the session at rest (#rest: the session's verdict, not
   * a sure answer to it; a line of theirs a tap left stays: #settled); a tap that cuts her takes what she has begun on, and every other entry the session has but a line of theirs; they go on, or annai's own words cut her, once she has begun on it (#moveOn); a call of hers did what it asked (DID). At a close theirs leaves too, and a wake is handed on or waits (close).
   * @type {Waiting[]}
   */
  #notes = [];
  /**
   * Kokoro's note for the stretch of non-stop sound (its sleep), waiting to go in (#sleepy): of: that stretch, nothing once it is over;
   * by: the latest it waits for her verdict (0: not known yet, the user's turn goes on); more: the one wait past it was given.
   * @type {Late | null}
   */
  #late = null;
  /** Why the user's last turn ended (a cap: the next began at once, the same sound). @type {import('../realtime/input.js').TurnEnd | null} */
  #endedBy = null;
  /** The user's latest turn began at once after one that ended at the cap: the same sound going on (steady music), not the user. */
  #afterCap = false;
  /**
   * Kokoro's notes for the user (§6.8): waiting to go in, gone in and not passed on, whether Koe was asked once more, and whether
   * that ask waits to go in; when the last went in. waiting may hold a trigger with reminders (line: its text turn).
   * @type {{ waiting: (Wake & { line?: string, s?: LiveSession | null })[], sent: Wake[], cued: boolean, cue: boolean, at: number }}
   */
  #owed = { waiting: [], sent: [], cued: false, cue: false, at: 0 };
  /**
   * What a part of Halves waits for a session to take (#go), one `leave` each while it waits; nothing waiting goes into a session meanwhile (#idle). A close, any
   * but the traveller's tap, lets go of each at once, before it hands anything on: what is still waiting is that part's to place (#live), and one copy lands, the
   * one it says. (Start fresh shows Kokoro's notes itself, first: close.)
   * @type {Set<() => void>}
   */
  #placing = new Set();
  /** A tap or the Stop cut her (interrupt): a turn of hers that begins before the next input (the user speaks, any text goes in, a close) is written as her answer, never spoken. */
  #stopped = false;
  /** @type {any} */
  #quiet = null;
  #quietMs = 30_000;
  /** A session a trigger or a note opened listens only this long after it speaks, until the user taps or types, or she answers what she heard. */
  #answerMs = LIVE_ANSWER_S * 1000;
  /** That window, in seconds. */
  answerSeconds = LIVE_ANSWER_S;
  #brief = false;
  /** A tap's open, until it settles or closes (#ready). @type {object | null} */
  #readying = null;
  /** The quiet spell ran out while only the user's turn (or its answer) was pending: her answer re-arms it, a dismissed turn closes. */
  #lapsed = false;
  /**
   * The urgent note (immediate) last come, until her voice begun after it went in has played out, or a cap passes (URGENT_S with no sound
   * of hers, URGENT_MAX_S however long she talks), or a tap, a close, or their turn in a tap's floor (#activity): a bound, never matching her turns to the note, so no turn end can
   * leave it stuck. Meanwhile, with a session there or her voice still playing, the microphone is deaf (but in that floor), so music can't cut her, and what waits holds behind it;
   * else, while it connects again, they are heard, their turn ending before the note goes in (#now).
   * sent: when it went in (0: not yet); spoke: her voice begun since has started, and the provider hasn't cut it off for a later input (#on); timer: the cap now running.
   * @type {Mark | null}
   */
  #urgent = null;
  /**
   * The stretch of sound that never stops Kokoro was told of (once): a real exchange (#exchanged), a close, or its note going in ends
   * it. Its notes go in only while it lasts. @type {object | null}
   */
  #stretch = null;
  /** How loud the user's voice has been lately, across sessions, until the audio route changes (the level check). */
  level = new VoiceLevel();
  /** The room's floor last learned, across sessions, until the audio route changes: a session's first second is judged against it. @type {number | null} */
  #floorDb = null;
  /** The minimum is keeping sound out now: its timer, and the time of the last frame it kept out (the dock shows it: a soft word must not just vanish). @type {{ last: number, timer: any } | null} */
  #ignoring = null;
  /** A tap: no minimum until this time (a tap only opens the microphone, so it can't force a turn); Infinity: until LIFT_S after its microphone opens. */
  #liftBy = 0;
  /** A tap's first answered turn says what the user's voice is now (the level resets once); the tap's later ones add to it. */
  #fresh = false;
  /** A turn annai ended without its turnComplete (#endNow, #endLater), which the provider still has open: the end that comes after all (its turnComplete, or the interrupted Gemini sends when a note meets it), with no new turn of hers, is that one's. @type {Turn | null} */
  #endedEarly = null;
  /** The session's provider says when each of her turns is all made (its type's `made`): only then is all played not yet heard whole (#whole). */
  #makes = false;
  /** Koe's sound's sample rate, and the microphone's as the session takes it. */
  #rate = 24_000;
  #inRate = 16_000;
  #rotate = false;
  /**
   * Her tool calls running, whichever session made them (one her sleep left running is for a session that is gone): each stops when the traveller ends them (close). A look-up's holds the session
   * it was made in (s), and a tap marks it passed (interrupt; #tool where the tap came before the call). @type {(AbortController & { s?: LiveSession, passed?: boolean })[]}
   */
  #calls = [];
  /** How many of her tool calls run. */
  get #tools() { return this.#calls.length; }
  /** This session's drops since a turn of Koe's last ended, one that goes on after a call aside ("Let me check." is no turn of the three). */
  #tries = 0;
  /** The connection dropped and cut nothing of hers: what she says of what had all arrived goes to its end first (#closed), and its rest is one, as with the connection up (#hers). */
  #lost = false;
  /** Kokoro was told it opened. */
  #toldOpen = false;
  /** Each close that lets something go: an opening or a reconnect begun before it is let go. */
  #gen = 0;
  /** The generation the traveller's last Stop closed (close's 'tap'): a session the Stop ended as it connected (that Stop or a later one, a second stop before the first attempt
   * ended) places nothing more (#go, #now). */
  #tapClosed = -1;
  /** @type {Promise<boolean> | null} */
  #opening = null;
  /** The opening a close let go of, while its connection still runs. @type {Promise<boolean> | null} */
  #letGo = null;
  /** Connections not yet ready: a close ends them. @type {Set<LiveSession>} */
  #connecting = new Set();
  /** @type {Promise<void> | null} */
  #listening = null;
  /** What it writes, in order. @type {Promise<unknown>} */
  #chain = Promise.resolve();
  /** Who waits for something here to end (idle, #closed): told at each change. @type {(() => void)[]} */
  #idlers = [];

  /** @param {LiveHost} c */
  constructor(c) {
    this.c = c;
    // Whoever found out (a streaming reminder that stalled): the microphone runs on the same context, so the dock must not say Listening, deaf.
    c.voice?.onSound((stuck) => {
      if (!stuck) return;
      this.#soundStuck();
      this.#changed();
    });
  }

  /**
   * Kokoro's notes for the user wait for it, or went in and aren't passed on yet; or a wake she is to say waits (#say): Halves closes a session that Koe's pathway leaves for any of them.
   */
  get owing() {
    return this.#owed.waiting.length > 0 || this.#owed.sent.length > 0 || this.#notes.some((n) => n.wake);
  }

  /** Opening or reconnecting, Koe's turn or voice, a tool, or the user speaking. */
  get busy() {
    return this.#hers() || Boolean(this.#input?.active);
  }

  /**
   * What is going on that isn't the user's microphone turn: opening or reconnecting, Koe's turn or voice, a tool. cut: a turn of hers that was cut off
   * counts too, though nothing of it is heard any more: the provider's end of it lets it go, as Koe's own end of it after an answered call (#endNow, #endLater) or of
   * the user's turn it was cut for that got nothing back (#silent) does, and a close or a new connection (#reconnect). Not one a tap cut once its line is written: the provider ends that one only when all
   * of it would have played, and nobody hears it; one not written yet is an answer they didn't hear, and counts until it is. leave: a turn that doesn't count (#rest's, at a close).
   * @param {boolean} [cut] @param {Turn | null} [leave] @param {number | boolean} [tools] the calls that count
   */
  #hers(cut = true, leave = null, tools = this.#tools) {
    return Boolean(this.#opening || (this.#t && this.#t !== leave && (cut ? !(this.#stopped && this.#t.logged) : !this.#t.cut)) || (this.#sounding && this.#sounding !== leave) || this.#pending || this.#queue.length || tools || (this.state === 'open' && !this.#s && !this.#lost));
  }

  /**
   * The dock's state, as a half's (spec §16.3). Until a tap's open settles she is "opening", never asleep, and Listening (the cue to speak) comes
   * only once the microphone hears; a session opening to speak (a note, a typed line) shows her thinking (drive 3, D5), with Thinking… in the sign beside
   * its Stop (State.work). A turn the user cut isn't thinking: its rest may still come from a provider that has no cut.
   * In a tap's floor (#holdForUser), with a microphone open or opening, what waits doesn't show: it is theirs to speak.
   * @returns {import('../agent/loop.js').State}
   */
  get view() {
    const ready = this.#readying ? 'opening' : 'thinking';
    const rest = this.#readying ? 'opening' : this.state === 'open' && !this.#s && this.#notes.length ? 'thinking' : 'sleeping'; // it connects again, and what waits is to be answered
    const name = this.state === 'opening' ? ready : this.state === 'closed' ? rest : this.#sounding ? 'speaking'
      : this.#input?.active ? 'hearing' : !(this.#hearFirst && (this.#input || this.#readying)) && ((this.#t && !this.#t.cut) || this.#pending || this.#queue.length || this.#urgent || this.#looksUp) ? 'thinking' : this.#input && !this.listening ? ready
        : this.listening ? (this.#ignoring ? 'ignoring' : 'listening') : rest;
    return { name, label: LABELS[name], ...(name === 'thinking' ? { work: t`Thinking…` } : {}) };
  }

  /** Settles once all heard and said so far is written, whatever is going on. */
  written() {
    return this.#chain;
  }

  /** Settles once nothing is going on, and all heard and said is written. */
  async idle() {
    while (this.busy) await this.#change();
    await this.#chain;
  }

  /** The next change of its state (#changed). @returns {Promise<void>} */
  #change() { return new Promise((r) => { this.#idlers.push(r); }); }

  #changed() {
    if (this.#closing && !this.#sounding && !this.#t && !this.#pending && !this.#queue.length) {
      const why = this.#closing;
      this.#closing = null;
      return this.close(why);
    }
    for (const fn of this.#idlers.splice(0)) fn(); // each looks again
    this.c.changed();
  }

  /**
   * Opens a session, or keeps the one open. mic: the microphone too, where voice is on and the page in view, in the sessions #listen takes it in; with Keep my
   * music playing on, only for a tap (any other caller's `mic` is let go, spec §10.1).
   * @param {string} why @param {{ mic?: boolean }} [o] @returns {Promise<boolean>} whether one is open
   */
  async open(why, { mic = false } = {}) {
    // One a close let go of may still be connecting (a tap, the Stop, a tap again): this waits for it to end, then starts its own; a close meanwhile wins.
    const asked = this.#gen;
    while (this.#opening && this.#opening === this.#letGo) await this.#opening.catch(() => false);
    if (asked !== this.#gen) return false;
    if (ASKED.includes(why)) this.#brief = false; // theirs from here, though a note is opening it just before: one she never passed on goes in again with their next line (Halves #retold)
    if (this.state !== 'open') {
      // Nobody asked to talk (a trigger, a note): it listens for an answer, not the quiet spell.
      if (this.state === 'closed' && !this.#opening) this.#brief = !ASKED.includes(why);
      this.#opening ??= this.#start(why).finally(() => {
        this.#opening = null;
        this.#changed();
      });
    }
    const ok = this.#opening ? await this.#opening : this.state === 'open';
    // Keep my music playing: play-and-record pauses the music, so a session Live opens by itself (a reminder, a trigger, a note) opens no microphone; a tap's still does (spec §10.1, §10.4).
    if (ok && mic && (why === 'tap' || !this.c.voice?.keepMusic)) await this.listen(why === 'tap');
    if (ok && this.state === 'open') this.#idle(); // what waited for a session (Kokoro's notes kept at the Stop's close) goes in
    return ok;
  }

  /** Kokoro was told of a stretch of sound that never stops, and it goes on: no exchange since, no close. */
  get stretching() { return this.#stretch !== null; }

  /** annai's other voice is saying something (a reminder): nothing of a session's plays or is heard over it. */
  #otherVoice() {
    return Boolean(this.c.voice?.speaker?.speaking);
  }

  /** The minimum kept a frame out: "ignoring" shows, until IGNORING_HOLD_S past the last. */
  #kept() {
    this.c.voice?.keptOut?.(); // Detailed trace may sample the sound that is being kept out
    const now = Date.now();
    if (this.#ignoring) {
      this.#ignoring.last = now;
      return;
    }
    const hold = IGNORING_HOLD_S * this.#unit();
    const look = () => {
      const left = (this.#ignoring?.last ?? 0) + hold - Date.now();
      if (left <= 0) return this.#notIgnoring();
      /** @type {any} */ (this.#ignoring).timer = setTimeout(look, left);
      return undefined;
    };
    this.#ignoring = { last: now, timer: setTimeout(look, hold) };
    this.#changed();
  }

  /** "Ignoring" ends: no more sound kept out, a turn, a tap, or a close. */
  #notIgnoring() {
    const was = this.#ignoring;
    if (!was) return;
    clearTimeout(was.timer);
    this.#ignoring = null;
    this.#changed();
  }

  /** The least a frame must reach to begin a turn; here because only a learned floor comes through, which the next session starts from. @param {number} floorDb */
  #minimum(floorDb) {
    this.#floorDb = floorDb;
    return Date.now() < this.#liftBy ? null : this.level.minimum(floorDb);
  }

  /** The level check learns only from the turns she answered; one begun in a tap's lift says what the user's voice is now, once a tap. @param {Hearing} h */
  #learn(h) {
    if (h.peak === undefined) return;
    if (h.tapped && this.#fresh) {
      this.#fresh = false;
      this.level.reset();
    }
    this.level.heard(h.peak);
    delete h.peak;
  }

  /** A tap: the next sound is a turn, however soft, for a while from when the microphone hears (the phone's own prompt may take longer than the lift). */
  #lift() {
    this.#fresh = true;
    this.#liftBy = this.listening ? Date.now() + LIFT_S * this.#unit() : Infinity;
  }

  /** @param {number | null} db */
  #rounded(db) {
    return db === null ? null : Math.round(db * 10) / 10;
  }

  /** What a tap's session came to: 'failed' when the connection itself couldn't be made (Halves tells the user), else 'ok' (including a close the user asked for). @type {Promise<'ok' | 'failed'> | null} */
  tapping = null;
  /** The last session start failed to connect (not a close that won). */
  failed = false;
  /** The session start under way (a line's, a note's, a tap's), or null: Halves waits for it before it says a tap's open failed (#liveTapFailed). */
  get opening() { return this.#opening; }

  /** @param {string} why */
  async #start(why) {
    this.failed = false;
    // Start fresh runs: a session opens once it is done, its setup from the fresh start; a close meanwhile wins.
    const asked = this.#gen;
    const held = this.c.held?.();
    if (held) await held;
    await this.c.voiceOut?.();
    const id = this.c.model();
    // Never from a page out of view: what comes meanwhile waits for it (shown()).
    if (asked !== this.#gen || !id || !this.c.visible()) return false;
    this.state = 'opening'; // a close from now on wins
    this.#tries = 0;
    this.#changed();
    await this.c.koe.opening.catch(() => {}); // its lines go into Koe's conversation
    // The settings are read before the connection, so nothing is awaited between the close check after it and 'open' (a close in that moment left it open with no socket).
    // No voice: the defaults.
    const settings = await this.c.voice?.settings();
    // Spend per day reached, or its read refused: a card says why, and the model isn't at fault (#over).
    const over = await this.#over();
    // One still wanted that can't open rests its model (Koe's next model answers meanwhile), but never for the link's failure, annai's own refused read or
    // its protocol not running (type-missing), which aren't the model's (the user's pick, 2026-11-30): a dead spot no longer puts live voice off. One a close let go of rests nothing.
    const s = over ? null : await this.#connect(id, why, asked, () => this.c.voiceOut?.()).catch((e) => { if (asked === this.#gen && e instanceof ProviderError && !linkFailed(e.kind) && !NOT_ITS_FAULT.has(e.kind)) this.c.llm.bench?.bench(id, COOLDOWN_MS); return null; });
    if (asked !== this.#gen || !s) {
      this.failed = !s && !over && asked === this.#gen;
      s?.close('closed');
      if (asked === this.#gen) this.state = 'closed';
      return false;
    }
    this.#quietMs = (settings?.closeAfterSeconds ?? 30) * (this.c.secondMs ?? 1000);
    this.#answerMs = this.answerSeconds * (this.c.secondMs ?? 1000);
    this.modelId = id;
    this.state = 'open';
    this.#rescued = false;
    this.#overs = 0;
    this.c.told('live-open');
    this.#toldOpen = true;
    this.unmute();
    this.#poke();
    if (this.#readying && this.#owed.waiting.length) this.#holdForUser(); // a tap waits for it: what waits gives them the floor, whoever opened it
    this.#idle();
    return true;
  }

  /**
   * One connection, ready, its events handled while it is the session's; none once a close let go of its generation. settle: what an open waits for once the socket is up (annai's own voice, begun meanwhile,
   * finishes first: the session hasn't let go of the speech pipeline yet); nothing goes in before it ends. A close in it lets the connection go.
   * @param {string} id @param {string} why @param {number} gen @param {() => Promise<void> | null | undefined} [settle] @returns {Promise<LiveSession | null>}
   */
  async #connect(id, why, gen, settle) {
    let goesIn = new Set(); // asked once the conversation's lines are read (#recent), so a line sent meanwhile, which goes in too, is left out of them
    const { instructions, context, languages, known } = await this.c.setup(() => (goesIn = new Set([...[...this.#coming].map((e) => e.seq), ...this.#notes.flatMap((n) => n.id ?? [])])));
    this.#languages = known ?? null;
    const tools = definitions(await this.c.koe.liveTools());
    // What a session was set up with, for What each half sees: the text it was given every time, and where its conversation began.
    const [last] = await this.c.store.tx(['events'], 'readonly', (t) => t.listEvents(this.c.koe.scope, { reverse: true, limit: 1 }));
    this.#told = [];
    this.#setUp = { instructions, context, tools: tools.map((x) => x.name), after: last?.seq ?? 0, goesIn };
    this.#wake = newId('w');
    this.#scope = this.c.koe.scope;
    this.#endedEarly = null;
    // The phone's sound, for the Trace's ready line: its rate and the output's own latency.
    const output = this.c.voice?.platform?.player.output?.() ?? undefined;
    if (gen !== this.#gen) return null; // a close while the setup was read: no connection is made
    const s = await this.c.llm.live(id, { instructions, context, tools, ...(languages ? { languages } : {}) }, { scope: this.#scope, wake: this.#wake, output });
    s.on((e) => this.#on(s, e));
    s.closed.then((c) => this.#closed(s, c, why));
    // One a close lets go of ends then (close()), so the next open waits for no handshake.
    if (gen === this.#gen) {
      this.#connecting.add(s);
      await s.ready.finally(() => this.#connecting.delete(s));
    }
    if (gen !== this.#gen) {
      s.close('closed');
      return null;
    }
    this.#s = s;
    this.#rate = s.audioOut.rate || 24_000; // never 0 or missing: her stall wait is worked out from it
    this.#inRate = s.audioIn.rate; // the microphone's (one may open while the next connection is made, #listen); what is said is kept at it too
    this.#makes = s.made === true;
    const wait = settle?.();
    if (wait) {
      await wait;
      if (gen !== this.#gen) {
        s.close('closed');
        return null;
      }
      // A drop ended it meanwhile (#closed): its reconnect waits for this open to end, then takes what waits. Returns s, not null (that says no connection was made): the open is then
      // 'open' with no session up, as a reconnect has it.
      if (s !== this.#s) return s;
    }
    if (this.#speaking) this.#sayAgain(); // their turn goes on here, from its first word
    return s;
  }

  /**
   * What a live session got: its setup as kept, with the last entry before it (after) and the lines it left out (goesIn); with none going, the setup the next would get (after: null).
   * @returns {Promise<{ instructions: string, context: string, tools: string[], after: number | null, goesIn?: Set<string | number>, told: { ts: number, text: string }[] }>}
   */
  async sees() {
    if (this.#setUp && this.state === 'open') return { ...this.#setUp, told: [...this.#told] };
    const { instructions, context } = await this.c.setup();
    return { instructions, context, tools: definitions(await this.c.koe.liveTools()).map((x) => x.name), after: null, told: [] };
  }

  /** Her voice may play now. */
  #maySound() {
    const v = this.c.voice;
    return Boolean(v?.on && v.unlocked && this.c.visible() && v.platform?.player.stream);
  }

  /** An open session's voice plays from now on, where it may. */
  unmute() {
    if (this.state !== 'open') return;
    const was = this.voiced;
    this.voiced = this.#maySound();
    if (this.voiced && !was) this.c.release();
    if (this.#input) this.#route(); // the audio may have changed (Halves asks on every change of the voice)
  }

  /** Whether speaking may cut her off, from the microphone in use (§10.4): read after it opens, and when the audio changes. */
  async #route() {
    const v = this.c.voice;
    const input = this.#input;
    if (!v) return;
    const [{ bargeIn }, route] = await Promise.all([v.settings(), v.route()]);
    if (this.#input !== input) return;
    this.#duplex = Boolean(bargeIn && DUPLEX.includes(route));
    if (route !== this.#routeName) { // another microphone: what was learned says nothing about it
      this.level.reset();
      this.#floorDb = null;
    }
    this.#routeName = route;
  }

  /**
   * The microphone opens on the open session; what is said streams live, only while someone speaks. tap: the traveller's tap asks for it, so it opens while the session
   * connects again too (state open, no connection), as on a session that drops while it listens: what is said meanwhile waits for the new connection (#sayAgain). @param {boolean} [tap]
   */
  listen(tap = false) {
    // One at a time: two in flight would open two microphones; a close lets go of the one in flight, so the next session starts its own. A tap asks again once one not its own ends (it gives up with no connection).
    if (this.#listening) return tap ? this.#listening.then(() => this.listen(true)) : this.#listening;
    const p = this.#listen(tap).finally(() => { if (this.#listening === p) this.#listening = null; });
    this.#listening = p;
    return p;
  }

  /** @param {boolean} tap */
  async #listen(tap) {
    const v = this.c.voice;
    const p = v?.platform;
    if (this.#input || !(this.#s || (tap && this.state === 'open')) || !p || !v.on || !this.c.visible()) return;
    const { pauseMs } = await v.settings();
    await this.c.voiceOut?.(); // a reminder finishes first; a tap has stopped it
    // A close may have come meanwhile, or wait for her last words (closeSoon): none opens for as long as those last. Without a tap only in a session a note or a reminder
    // opened for itself (#brief, until they tap, type or are heard): in one they typed into, only their tap opens it. Asked here, as a note goes in once annai's voice is done all the same.
    if (this.#input || this.#closing || !(tap || (this.#s && this.#brief)) || this.state !== 'open' || !this.c.visible()) return;
    this.unmute();
    this.c.release();
    this.#duplex = false; // half-duplex until the microphone in use says otherwise
    if (!this.#devices) {
      this.#devices = true;
      // AirPods taken out: half-duplex at once, before the route is read again.
      p.onDeviceChange?.(() => {
        if (!this.#input) return;
        this.#duplex = false;
        this.#route();
      });
    }
    const input = (this.#input = new LiveInput({
      // Deaf while her sound plays, not while her turn's end is still to come after it (a quick reply then is heard whole); for an urgent one, not in the floor a tap gives them, which she waits out (#mayPlay).
      mic: p.mic, rate: this.#inRate, pauseMs, speaking: () => Boolean(this.#sounding?.stream?.queued()), duplex: () => this.#duplex, deaf: () => (this.#urgent !== null && !this.#hearFirst && (this.#s !== null || this.#sounding !== null)) || this.#otherVoice(), minDb: (floorDb) => this.#minimum(floorDb), floorDb: this.#floorDb, onKept: () => this.#kept(), onOver: () => void this.#talkedOver().catch(() => {}),
      send: { activity: (edge) => this.#activity(edge), audio: (b) => this.#audio(b) }, onLevel: (x) => v.level(x, 'you'), onError: (e) => this.#deaf(e),
      // Each turn's end, why and in numbers only, for the Trace.
      onTurn: (t) => {
        this.#write({ type: 'live.turn', actor: 'system', data: { wake: this.#wake, ...t, voiceDb: this.#rounded(this.level.db) } }, true);
        if (t.end === 'kept' || t.end === 'dropped') return; // no turn went on: nothing of the user's to learn from, or to end
        if (this.#hear) {
          if (t.peakDb !== null) this.#hear.peak = t.peakDb; // a noise thrown away once sent has none
          // The floor before the turn: it creeps up with speech.
          this.#hear.own = this.level.own(t.peakDb, this.#floorDb ?? t.floorDb);
        }
        // One begun after the spell ran out that went on to the cap, 15 s of sound with no pause, is let go now: the next begins at once.
        if (t.end === 'cap' && this.#lapsed && this.#hear?.late) this.#stretched(this.#hear);
        this.#endedBy = t.end;
      },
    }));
    v.endSample?.(); // a sample half taken on the last input is not the start of this one's
    input.onOutside = (pcm) => v.outside?.(pcm, input.rate);
    clearTimeout(this.#toPlayback);
    v.session('play-and-record');
    this.#changed(); // the microphone is being asked for: the dock shows her getting ready (view), not listening
    // She listens once it is open, not before: the glow is the user's cue to speak, and getUserMedia and the capture worklet can be slow.
    // A close (or a stop, or a newer microphone) that came meanwhile has let this one go: it listens to nothing, and a failure is its own.
    await input.start().then(() => {
      if (this.#input !== input) return undefined;
      this.listening = true;
      if (this.#liftBy === Infinity) this.#lift();
      if (this.#hearFirst || (tap && this.#owed.waiting.length)) this.#holdForUser(); // a tap's 2 s, from when it hears them; a slower microphone's too, where a note came while it opened
      this.#changed();
      return this.#route();
    }, (e) => { if (this.#input === input) this.#deaf(e); });
    this.#poke();
  }

  /**
   * Speech begun over her on the phone's speaker was let go: a second time in a session, a quiet card says a tap talks over her, once
   * on this device (kept in its own scope, which no backup carries).
   */
  async #talkedOver() {
    if (this.#routeName !== 'speaker' || ++this.#overs < 2 || this.#hinted) return;
    this.#hinted = true;
    const ws = this.c.ws;
    if (ws && (await ws.readJSON(SYS_DEVICE, HINTS).catch(() => null))?.talkOver) return;
    this.c.notice({ tone: 'info', title: t`Tap Shiori to talk over her`, body: t`On the phone's speaker, annai can't hear you while she speaks, so what you say over her is lost. A tap cuts her off and listens.` });
    if (!ws) return;
    await ensureDeviceScope(ws.store, ws.now());
    await ws.write(SYS_DEVICE, HINTS, { talkOver: true }, { author: 'system' });
    await forget(ws.store, SYS_DEVICE, { history: (p) => p === HINTS });
  }

  /** The microphone failed (refused, or taken): a card says why; the session goes on without it. @param {unknown} e */
  #deaf(e) {
    if (!this.#input) return;
    if (/** @type {any} */ (e)?.stuck) {
      this.#soundStuck();
      this.#changed();
      return this.#idle();
    }
    this.#input.stop();
    this.#input = null;
    this.listening = false;
    this.c.voice?.session('playback');
    const p = this.c.voice?.problem(e) ?? { title: t`Listening stopped`, body: String(/** @type {any} */ (e)?.shown ?? thrownWords(e)) };
    this.c.notice({ tone: 'warn', title: p.title, body: p.body });
    this.#changed();
    this.#idle();
  }

  /**
   * Closes it: the microphone, her voice (its words kept up to there), and playback back at full quality (§10.1). forget:
   * another conversation, or Erase: what waited goes too. @param {string} why @param {{ forget?: boolean }} [o]
   */
  close(why, { forget = false } = {}) {
    // A turn of hers that passes its notes on (#passes) did so, as at a tap (interrupt): they aren't kept, shown or sent again. One still being
    // made, in a pause of her sound, or whose words came before any sound, or that goes on after a call, is cut: its notes are kept, or shown at a switch.
    const t = this.#sounding;
    const whole = this.#tail();
    if (t && whole && this.#passes(t, true)) this.#passed();
    // Start fresh shows Kokoro's notes now, what a part of Halves waits to place included: Halves reads what is shown above the divider (#startFresh) right after
    // this, and a note it placed itself would come too late for that. Out of their lists, #go finds nothing to place.
    if (forget && why === 'fresh') {
      const notes = [...this.#owed.sent, ...this.#owed.waiting].filter((w) => w.kind === 'note');
      this.#owed.sent = this.#owed.sent.filter((w) => w.kind !== 'note');
      this.#owed.waiting = this.#owed.waiting.filter((w) => w.kind !== 'note');
      if (notes.length) this.c.left?.(notes);
    }
    // What a part of Halves still waits for a session to take is let go first, and that part places it (#go): never handed on here as well. The traveller's
    // Stop lets go of nothing: the wait goes on until the session's open ends (its connection, then the microphone), as before, and nothing is placed at the Stop.
    if (why !== 'tap') for (const leave of this.#placing) leave();
    // Another conversation, or a fresh start: Kokoro's notes it owed are shown in the one left, never lost.
    const owed = [...this.#owed.sent, ...this.#owed.waiting];
    if (forget && (why === 'switch' || why === 'fresh') && owed.length) this.c.left?.(owed);
    if (why === 'away') this.#away(); // before what they sent is let go: it reads that
    // Their words never cross a close: annai sends nothing by itself later (where the link, the provider or the model lost them, a card says so (#gone); where the page going out of view did, a typed line or spoken words that wait get the card, ones she was given none (#away)). The Stop, her sleep and Start fresh let go of all that ever went in; at any other close a wake
    // goes on, begun or not, and a note of Kokoro's she hasn't begun on. The page out of view has them go in once back (shown()), and so do the Stop and her sleep what never went in (stop() has dropped a waiting recap); any other close hands the wakes on with the reminders (#go's is let go above).
    const stops = ['tap', 'sleep', 'fresh'].includes(why);
    this.#notes = this.#notes.filter((n) => !n.theirs && !(stops && n.s) && (n.wake || !n.answered));
    const handed = ['tap', 'sleep', 'away', 'erase'].includes(why) ? [] : this.#notes.filter((n) => n.wake);
    this.#closing = null;
    this.#readying = null;
    this.#stopped = false;
    clearTimeout(this.#hearFirst);
    this.#hearFirst = null;
    // Aborted at every close the traveller makes, which says so with `stopped` (#runCall's STOPPED) but for another conversation opening; at any other her call runs out, answering nobody.
    if (forget || why === 'tap') {
      const reason = why === 'switch' ? undefined : Object.assign(new DOMException(STOPPED, 'AbortError'), { stopped: true });
      for (const work of this.#calls) work.abort(reason);
    }
    if (forget) {
      this.#notes = [];
      this.#owed = { waiting: [], sent: [], cued: false, cue: false, at: 0 };
    }
    this.#again();
    // The traveller's Stop (stop(): the close's reason is still 'tap'): a reminder still owed (one the session didn't say, or hadn't taken yet) shows at once on a silent card,
    // and Kokoro's notes stay for the next session (the user's pick, 2026-11-30); a session the Stop ended as it connected places nothing more (#go, #now).
    if (why === 'tap') {
      if (this.state !== 'closed' || this.#opening) this.#tapClosed = this.#gen; // a session the Stop closed as it connected (#go, #now); the end of a call in a closed one is no such close, and the generation does not move there
      const due = this.#owed.waiting.filter((w) => w.kind !== 'note');
      for (const w of due) takeOut(this.#owed.waiting, w);
      if (due.length) this.c.left?.(due);
    }
    this.#liftBy = 0;
    this.#notIgnoring();
    // Kokoro's notes it owes: a page out of view has them go in once back (shown()), and the user's Stop with the next session (handed
    // on, a Stop had annai read one aloud); any other close, a sleep too, hands them on (Halves), and the wakes the rule above hands on after them.
    if (why !== 'away' && why !== 'tap') this.#handOn(handed);
    const was = this.state;
    this.#coming.clear(); // after the page's card above
    this.state = 'closed';
    this.#unmark();
    this.#lapsed = false;
    this.#stretch = null; // its note ends with it
    this.#sleepy();
    // A microphone is always let go, whatever came before; the user's words it cut off are kept, marked.
    this.#cutHearing();
    const input = this.#input;
    this.#input = null;
    this.#listening = null;
    this.listening = false;
    input?.stop();
    for (const c of this.#connecting) c.close(why);
    this.#letGo = this.#opening;
    if (was === 'closed') {
      if (this.#opening) this.#gen++; // one waiting for Start fresh to end
      return this.#changed();
    }
    this.#gen++;
    const s = this.#ends();
    this.voiced = this.#rotate = false;
    const fading = Boolean(this.#sounding?.stream);
    this.#cut(true);
    this.#t = null;
    this.#flushHeard(false);
    this.#hear = null;
    clearTimeout(this.#quiet);
    clearTimeout(this.#holdTimer);
    // Playback again once her stopped voice has faded out: the session switched under the fade might be heard (unverified).
    // Unless a microphone opened meanwhile, which wants play-and-record; a page going away switches at once.
    const v = this.c.voice;
    const p = v?.platform;
    clearTimeout(this.#toPlayback);
    if (!fading || why === 'away') v?.session('playback');
    else {
      const o = p?.player.output?.();
      const ms = STOP_FADE_MS + ((o?.baseLatency ?? 0) + (o?.outputLatency ?? 0)) * 1000 + FADED_MARGIN_MS;
      this.#toPlayback = setTimeout(() => { if (!this.#input && !p?.mic.inUse?.()) v?.session('playback'); }, ms);
    }
    s?.close(why);
    this.modelId = null;
    if (this.#toldOpen) this.c.told('live-closed');
    this.#toldOpen = false;
    this.#changed();
  }

  /**
   * A close in the quiet tail of her last line, heard whole (#whole): if the session is at rest (that line left out of #rest), what she was given is let go.
   * @returns {boolean} whether her line was heard whole
   */
  #tail() {
    const t = this.#sounding;
    const whole = Boolean(t && !t.cut && this.#whole(t));
    if (whole && this.#rest(t)) this.#settled();
    return whole;
  }

  /**
   * Closes once Koe's sentence has ended, whole: the microphone closes now, and nothing more goes in (a drive's end turning voice off). @param {string} why
   */
  closeSoon(why) {
    if (this.state === 'closed' || !(this.#sounding || this.#t || this.#pending)) return this.close(why);
    this.#closing = why;
    const input = this.#input;
    this.#input = null;
    this.listening = false;
    input?.stop();
    if (this.#pending && this.#mayPlay(this.#pending)) this.#release(); // nobody can go on now: what waited is said at once, but never over annai's other voice (#later asks again)
    this.#changed();
  }

  /**
   * A tap on Shiori (§10.4) always means "I want to talk" (the user's pick of 2026-11-30, "Tap always talks"): while she speaks, or a turn of hers is
   * being made (one audio stream: Live's rule), or she looks something up (#looksUp: she isn't done), it cuts her and
   * listens; while she listens, its microphone starts, or a tap's open still connects, nothing new; else, with voice on, it opens and listens (a session
   * she opened by herself still connecting, what annai sent not begun, a note queued). Stopping her is the sign's Stop (stop()).
   */
  tap() {
    this.tapping = null;
    const slept = this.#closing === 'sleep';
    // Her sleep, waiting for her last sentence to be said, no longer ends the session: the user is about to talk in it. Nor does voice turned off, where it is on again (this tap can turn it on).
    if (slept || this.c.voice?.on) this.#closing = null;
    this.#exchanged();
    this.#poke();
    if (this.#otherVoice() || (this.state === 'open' && !this.#s)) this.#holdForUser(); // over annai's voice, or while it connects again: what waits gives them the floor, whatever the tap does
    if (this.#otherVoice()) this.c.release(); // a reminder annai is saying stops, whatever the tap does to the session
    this.#unmark();
    if (this.#sounding || (this.#t && !this.#t.cut) || this.#looksUp) {
      this.#lift();
      this.interrupt();
      this.#ready(this.listen(true));
      return 'cut';
    }
    // Her goodbye, all made and only waiting for annai's voice (closeSoon), is none of those, and would be said over the floor they just took: written, not said.
    if (slept && this.#pending) this.#cut(true);
    // "Ignoring · tap to talk": the words offer this. The microphone stays open, and the next sound is a turn, however soft.
    if (this.listening && this.#ignoring) {
      this.#lift();
      this.#notIgnoring();
      return 'listening';
    }
    if (this.#hearFirst) this.#changed(); // the floor shows at once (view), with the microphone open too
    if (this.listening || this.#input || this.#readying) return 'listening'; // one tap, one microphone
    if (!this.c.voice?.on) return 'typing';
    this.#lift();
    this.tapping = this.#ready(this.open('tap', { mic: true })).then((ok) => ok || !this.failed ? 'ok' : 'failed', () => 'failed');
    return 'listening';
  }

  /**
   * The sign's Stop (spec §6.7, §10.8), Halves' stop(): annai's other voice is let go, her voice is cut (interrupt: what she was saying of a note for the
   * user shows on a silent card now), and the session closes, its microphone with it; it opens nothing. An urgent note not begun, or a reminder that a session
   * she opened by herself was opening for, stands on a silent card (the user's pick, "A silent card at the tap"); Kokoro's notes that wait stay for
   * the next session, but a recap that waits for its turn is dropped. The close is the traveller's ('tap').
   */
  stop() {
    // In every state, as one waits with no session too (after her sleep): she would tell it at their next tap. The button tells it again. By its kind, as Agent.stop() does.
    this.#notes = this.#notes.filter((n) => n.wake?.kind !== 'recap');
    // Closed with nothing opening or running: nothing of hers to stop.
    if (this.state === 'closed' && !this.#opening && !this.#tools) return;
    if (this.#otherVoice()) this.c.release();
    const urgent = Boolean(this.#urgent);
    this.#unmark();
    this.interrupt();
    if (urgent && this.#owed.sent.length) {
      this.c.left?.(this.#owed.sent.splice(0), true);
      this.#passed();
    }
    this.close('tap');
  }

  /**
   * What a tap opens (a session, its microphone): "One moment…" until it settles. @template T @param {Promise<T>} opening @returns {Promise<T>}
   */
  #ready(opening) {
    const mine = {};
    this.#readying = mine;
    this.#changed();
    return opening.finally(() => {
      if (this.#readying !== mine) return;
      this.#readying = null;
      if (this.#liftBy === Infinity) this.#liftBy = 0; // no microphone came of it: the lift is no later session's
      this.#changed(); // what it came to (listening, or what a failure leaves) shows now
    });
  }

  /**
   * The user gets the floor first after a tap: what waits (Kokoro's notes, a reminder, annai's lines) goes in once their first turn has ended, or 2 s pass with no speech (#heardFirst), room for a first word
   * without holding a note long (the user's pick, 2026-11-12, "Wait for you, briefly"). A line of hers that waits to sound begins only if they say nothing (#mayPlay): one they speak over is written. Speech held
   * as the 2 s end, not yet a turn, keeps the floor: past it, something urgent would have the microphone deaf at their first word, and their turn would drop a line of hers that still waits, neither said nor written. They
   * run from the tap, from when the session a tap waits for is up, and again once its microphone hears them: one that never opens holds nothing longer, one slower than 2 s finds a note that waited at the tap gone in.
   */
  #holdForUser(ms = 2 * Math.max(500, this.c.secondMs ?? 1000)) {
    clearTimeout(this.#hearFirst);
    this.#hearFirst = setTimeout(() => (this.#input?.hearing && !this.#input.active ? this.#holdForUser(HELD_LOOK_MS) : this.#heardFirst()), ms);
  }

  /** A tap's floor is over: their first turn ended, or the 2 s did, with no speech or with a turn of theirs still going. What was kept goes in, and the dock is told (view). */
  #heardFirst() {
    if (!this.#hearFirst) return;
    clearTimeout(this.#hearFirst);
    this.#hearFirst = null;
    this.#idle();
    // A line of hers that may begin begins in this step, which tells the dock. Left to #later's next look, up to 50 ms on, it can find the microphone deaf again for something urgent, which counts as not quiet:
    // her voice then comes up to a second late, the dock on "Listening".
    if (this.#pending && this.#mayPlay(this.#pending)) this.#release();
    else this.#changed();
  }

  /**
   * Her voice stops now, and the provider is told where (cut: OpenAI truncates its record there, and stops making the reply, one with nothing of it heard or come yet too; Gemini has none, and makes it to its end); the session stays. The user stopped her
   * knowing, so what she was saying isn't said again, nor what waits behind it, nor what she makes before the next input (#stopped): written as
   * her answer, after her line, shown, not spoken; of a note for them, what they didn't hear is shown, silently, never lost. A turn of hers still being
   * made (#t: it has sound, or only a call, and no word heard yet) is stopped too, and a queued one still being made is written whole when it ends (#complete or all made),
   * never cut off here. The user gets the floor first: what waits goes in once their first turn ends, or after 2 s (#holdForUser).
   */
  interrupt() {
    const t = this.#sounding;
    const making = this.#t && !this.#t.cut ? this.#t : null;
    if (!t && !making && !this.#looksUp) return; // while she looks something up nothing plays: the notes in flight are shown
    const playedMs = t ? this.#stop(t) : undefined;
    if (making) making.cut = true; // after #stop, which reads whether she was heard whole
    const behind = this.#unwait();
    for (const w of behind) w.cut = true;
    const write = () => { for (const w of behind) if (w.done || (w.made && !w.calls)) { w.done = true; this.#said(w, null); } }; // all made: nothing more of it comes, as if ended
    if (!this.#passes(t, Boolean(t?.whole)) && this.#owed.sent.length) this.c.left?.(this.#owed.sent.splice(0), true);
    this.#passed();
    this.#notes = this.#notes.filter((n) => !n.answered && (n.theirs || !this.#has(n))); // what she was saying it for is let go with her; a line of theirs she has not begun on stays
    this.#stopped = true;
    // A look-up they tapped past holds nothing of theirs again (#looksUp, #idle), whether it still runs or has come back and she hasn't told it: #stopped alone lasted only to their next line.
    for (const work of this.#calls) work.passed = true;
    if (this.#due) this.#due.theirs = false;
    this.#s?.hush(); // nothing of hers is owed now, so a quiet link after a tap is no dead one
    this.#holdForUser();
    // After the cards: a reply written first passes its note on, and with nothing sounding nobody heard it.
    if (t?.stream) void t.stream.done.then(write, write); // after hers, as the lines read in order
    else write();
    this.#input?.tapped();
    this.#s?.cut?.([making, ...behind].some((x) => x?.bytes && !x.stream) ? 0 : playedMs); // 0: a reply of hers has sound that never started, behind the one playing too: a provider takes playedMs for its newest
  }

  /**
   * annai's own voice begins on a line of its own (a piece Shiori wrote ahead, by itself or by Say it, its card's question, a Test: plan ahead, §6.2): a turn of hers sounding is cut at once
   * as annai's urgent reminder cuts it (#cutIn: her voice stops, a note in flight is passed on if heard whole, else shown silently), and the
   * provider is told where her voice stopped, as at a tap (cut). Nothing else: what she was answering stays answered, those waiting behind the one that sounds too,
   * which are written as a close writes them (#cut(true)). With nothing of hers sounding, nothing is cut: a line she has ready, or makes meanwhile, waits for annai's voice
   * (#mayPlay) and is said right after it, however many of annai's follow each other. @returns {boolean} whether one was cut
   */
  giveWay() {
    if (!this.#sounding) return false;
    this.#moveOn();
    const cut = this.#cutIn(false, false, true);
    if ('playedMs' in cut) this.#s?.cut?.(cut.playedMs);
    this.#changed();
    return true;
  }

  /**
   * annai tells her what it has just said or shown the user itself (a piece Shiori wrote ahead: plan ahead, §6.2), as a text turn of its own, at once
   * or never: a notice of something done has a use only now, and held it would need a rule at every door it passes (a close, a hand-on, a fresh
   * session, the microphone's open, the quiet spell). It goes in when the session is open and at rest and the user has the floor (one input at a time,
   * spec §7.1): nothing of hers going on (#hers); no answer due (any input's, a note in flight's included: it is due until her answer begins, and her
   * answer is hers); the user not speaking, nor in the floor a tap gives them first (#hearFirst, the user's pick, 2026-11-12, "Wait for you, briefly");
   * and no urgent note that no answer has begun to (it goes first). Two turns of hers don't hold it: one that was cut off, since the text is what ends it
   * at a provider with no cut (Gemini) and nothing of it answers the text (#answer marks it before); and the urgent mark on her answer once that answer
   * has begun (a session a trigger or a note opened marks her answer so, which #heardOut would let go at that turn's end, with only the cut turn left
   * before it: the e2e's drive, GPS on opening the session and a piece cutting her answer). #idle's other holds (#closing, #placing, #owed.sent, !#s)
   * keep what waits in its order; this text waits for nothing, and #hers and #due stop what they would (a reconnecting session is #hers; giveWay's
   * #cutIn settled the notes in flight of a turn it cut): a session about to close or go away (GoAway) answers it or doesn't, and a close drops its wait.
   * Alone in its turn and with no note in flight, her already_told for it settles no note of Kokoro's (#tool); its wait holds what else waits until she
   * answers (#idle).
   * Silence is an answer to it (fyi, #silent). Several pieces go in as one turn, a line each. @param {string[]} lines @returns {boolean} whether it went in
   */
  told(lines) {
    const s = this.#sounding;
    if (!lines.length || this.state !== 'open' || this.#hers(false, s?.cut ? s : null) || this.#input?.active || this.#due
      || (this.#urgent && !this.#urgent.spoke) || this.#hearFirst) return false;
    const text = lines.map((l) => `[annai] ${escapeTags(quote(String(l)))}`); // as wake() wraps a line
    this.#text(text.join('\n'), undefined, false, text);
    const due = /** @type {{ fyi?: boolean } | null} */ (this.#due); // #text's wait (the gate's narrowing of #due doesn't see it)
    if (due) due.fyi = true;
    return true;
  }

  /**
   * What the user typed or sent, written (Kokoro has it at once): Halves waits for this, so lines are written in the order they were sent (null: see logUser).
   * @param {string} text @param {{ photos?: import('../agent/loop.js').SentPhoto[], chose?: boolean, claim?: string, typed?: boolean, handed?: import('../handover.js').HandedFile[], handover?: string, scope?: string, line?: string, sent?: number }} [o]
   */
  async write(text, { photos = [], chose = false, claim, typed = false, handed = [], handover, scope, line, sent } = {}) {
    this.#exchanged();
    await this.c.held?.(); // typed while Start fresh runs: written below its divider
    return this.c.koe.logUser(text, photos, { chose, typed, handed, scope, line, sent, ...(handover ? { handover } : {}), ...(claim ? { claim } : {}) });
  }

  /**
   * What the user sent, written, goes to the session: its photos, each a turn that waits, and its words. Files handed over are Kokoro's to
   * read: the session hears only that they came.
   * @param {any} e its entry (write) @param {string} text
   * @returns {Promise<boolean>} false: no session
   */
  async send(e, text) {
    // What keeps the line out of another conversation: Halves' #elsewhere asks in the same tick as the call to this, which reads the generation in that tick, and a switch after it closes the session (bumping it).
    const gen = this.#gen;
    // Their line keeps the session, as a tap does: her sleep, waiting for her goodbye to be said, no longer ends it. Before any wait: the goodbye may end meanwhile. One sent before her sleep is taken is Kokoro's, who has every typed line.
    if (this.#closing === 'sleep') this.#closing = null;
    this.#coming.add(e); // until this call ends, however it ends (a read that throws too), or any close (close): the page going meanwhile gives the line's card (#away)
    try {
      if (!(await this.open('typed'))) {
        // No close came (the page's gave the card) and the page is out of view: the line was sent with it already out, and no session opens there (#start).
        if (gen === this.#gen && !this.c.visible()) this.#away();
        return false;
      }
      const rec = (await this.c.llm.config()).models[this.modelId ?? ''];
      const takes = Boolean(rec && modelOf(rec).input.includes('image'));
      // The request copies Kokoro gets, as its transcript reads them.
      const { images } = await resolveEvent(this.c.store, e);
      // Closed meanwhile (the page, a tap, another conversation opened: all close it), a session perhaps open again by now: the line is never queued for it, and Halves places it in its own conversation.
      if (gen !== this.#gen) return false;
      const photos = (takes ? images : []).flatMap((im) => (im.type === 'image' && im.data ? [{ mediaType: im.mediaType, data: im.data }] : []));
      const line = { text: sentWords(e.data) + koeLine(e.data, String(text ?? '').trim(), { unseen: !takes }), theirs: true, id: e.seq, images: photos };
      this.#moveOn();
      // It goes in at once, cutting in on the note in flight as their spoken start does (#cutIn), but while she looks something up, or where one of theirs waits: then it waits its turn (#idle; speech that begins once she no longer looks something up goes in ahead of it, #activity), and a line that has to wait cuts nothing. With the
      // connection gone it cuts what she still says of what had arrived (#closed), as Gemini cuts her for it with one up, and waits for the next (#idle).
      const behind = this.#looksUp || this.#notes.some((n) => n.theirs && !this.#has(n));
      const cut = !this.#s || (this.#owed.sent.length && !behind) ? this.#cutIn() : {};
      this.#notes.push(line);
      if (this.#s && !behind) this.#line([line], 'playedMs' in cut ? cut : undefined);
      return true;
    } finally {
      this.#coming.delete(e);
      if (!this.#notes.some((n) => n.id === e.seq)) this.c.back?.(); // no session took it, and it goes on to another Koe: Kokoro's quiet counts from here, in the same step as she stops owing it (owesAnswer)
    }
  }

  /** Lines of theirs go in as one text, their photos first; before them, once, that Kokoro still looks (LOOKS): he works on what she asked him. @param {Waiting[]} lines @param {{ playedMs?: number }} [cut] */
  #line(lines, cut) {
    const looks = this.#looksTold !== this.#s && this.c.looks() ? [LOOKS] : [];
    if (looks.length) this.#looksTold = this.#s;
    for (const n of lines) {
      n.s = this.#s;
      for (const im of n.images ?? []) this.#s?.image(im);
    }
    this.#text([...looks, ...lines.map((n) => n.text)].join('\n'), cut, false, looks);
  }

  /** The session in use has it: it went in there. @param {Waiting} n */
  #has(n) { return Boolean(this.#s) && n.s === this.#s; }

  /**
   * She is looking something up they have not tapped past, and they have heard nothing of what she found: a look-up of hers runs in the session in use, what she says after one is due, or it waits to be said. What they say or send meanwhile waits for it, as annai's own inputs do (spec §7.1,
   * One input at a time): one that went in cut her before her first word, she answered that alone, and what she had looked up was never told (real Gemini 3.8 Live, 2026-12-22 and 23, a "Thanks." after "Let me check.": 10 of 13 where she kept quiet to it, 7 of 11 where she said "You're welcome."). A tap gives them the floor.
   */
  get #looksUp() {
    return !this.#stopped && (this.#calls.some((c) => c.s === this.#s && !c.passed) || Boolean(this.#due?.theirs) || [this.#pending, ...this.#queue].some((t) => t?.due?.theirs));
  }

  /**
   * She still owes them an answer (Halves: Kokoro's turn waits for it): they are speaking to her, a line of theirs is on its way in, something of hers goes on (#hers: her turn, its voice, a call), one is due after
   * a look-up, or she hasn't begun on what they said or typed, unless the session has it and its wait is over (a tap cut her, and nothing came: #settled). A call of a session that is gone answers nobody.
   */
  get owesAnswer() { return Boolean(this.#speaking) || this.#coming.size > 0 || this.#hers(true, null, this.#calls.some((c) => !c.s || c.s === this.#s)) || Boolean(this.#due?.more) || this.#notes.some((n) => n.theirs && !n.answered && (this.#due || !this.#has(n))); }

  /** Their turn being spoken now, no entry of #notes until it ends. @returns {Hearing | null} */
  get #speaking() { return this.#input?.active ? this.#hear : null; }

  /** They go on (a line, their next words), or annai's own words cut in on her (an urgent note or watch, a piece it says itself): what she had begun on is let go, and stays cut. What she hasn't begun on stays, to be answered. */
  #moveOn() { this.#notes = this.#notes.filter((n) => !n.answered); }

  /** All the session has is over (at rest), but a line of theirs she has not begun on after a tap: it was her talk they stopped, not their question. */
  #settled() { this.#notes = this.#notes.filter((n) => !n.answered && (!this.#has(n) || (this.#stopped && n.theirs))); }

  /** A wake Koe answers (a trigger, the recap asked aloud), as annai's text turn; not said, its reminders are annai's (Halves). @param {import('../agent/loop.js').Wake} w */
  wake(w) {
    // The words as the loop gives a model (told): a held wake's "annai already showed its reminder" note too, or she says it a second time.
    const text = `[annai] ${escapeTags(quote(String(told(w) ?? '')))}`;
    // Its conversation goes with it, for a close that hands it on (Halves.remind's names none: the open one's).
    const given = { ...w, line: text, scope: w.scope ?? this.c.koe.target ?? ME };
    // An urgent watch fired (drive-test design §7): said now, as an urgent note is; out of view, it waits as any wake does.
    if (w.urgent && this.c.visible()) return this.#now(text, w.kind, given, true);
    // With reminders, it is owed as a note is: if she doesn't say it, annai does (Halves). Without, it is hers to say (#say).
    if (!w.fallbacks?.length) return this.#say(given);
    this.#owed.waiting.push(given);
    return this.#go(w.kind, () => takeOut(this.#owed.waiting, given), true);
  }

  /**
   * A note from Kokoro (decision 14): append after Koe's turn and voice; immediate at once, cutting Koe off. One no session could
   * take is let go here: Halves hands it on (false). @param {string} text @param {'append' | 'immediate'} mode
   * @param {Wake | null} [owed] a note for the user, which Koe owes them
   * @param {{ stretch?: boolean }} [o] stretch: Kokoro's for the stretch of non-stop sound it was woken for (no words for the user: its
   *   sleep), nothing once that stretch is over (a real exchange since, or a close), here or when it would go in (#sleepy); never owed
   */
  note(text, mode, owed = null, { stretch = false } = {}) {
    const note = wrapNote(text, this.c.nonce, { forUser: owed?.forUser });
    if (stretch) {
      if (this.#late && this.#late.of === this.#stretch) this.#late.text += `\n${note}`;
      else if (this.#stretch) this.#late = { text: note, of: this.#stretch, by: 0, more: false, timer: null };
      this.#sleepy();
      return Promise.resolve(true);
    }
    if (mode !== 'immediate' || !this.c.visible()) {
      const n = { text: note, kokoro: true };
      if (owed) this.#owed.waiting.push(owed);
      else this.#notes.push(n);
      return this.#go('note', () => (owed ? takeOut(this.#owed.waiting, owed) : this.#untake(n)), Boolean(owed));
    }
    return this.#now(note, 'note', owed, false, true);
  }

  /**
   * Urgent (an immediate note, an urgent watch's trigger): said now, whole, before anything that waits (a session it opens lets nothing
   * else in first); the microphone is deaf until she has said it, or the cap, but in a tap's floor. @param {string} text @param {string} why
   * @param {(Wake & { line?: string }) | null} [owed] a note for the user, which Koe owes them; a watch's wake: owed for its reminders, else hers to say (#went)
   * @param {boolean} [told] annai's own line, which the log holds none of
   * @param {boolean} [replaces] Kokoro's immediate note: it replaces Kokoro's notes, in flight and still waiting (the user's pick, "Urgent replaces it")
   */
  async #now(text, why, owed = null, told = false, replaces = false) {
    // Her sleep, waiting for her goodbye to be said, no longer ends the session, as at a tap: it would close at the cut below, before this goes in. A close for voice off is kept, and made
    // first: with voice on again this opens its own.
    if (this.#closing === 'sleep') this.#closing = null;
    else if (this.#closing) this.close(this.#closing);
    const older = replaces ? new Set([...this.#owed.waiting, ...this.#notes]) : null; // what waits as it is sent: a note sent after it is newer, and stays
    clearTimeout(this.#urgent?.timer);
    const mark = (this.#urgent = { sent: 0, spoke: false, timer: null });
    const gen = this.#gen;
    this.#changed();
    // No session to take it (none opened, the open failed, or it closed while the microphone opened): no mark is left, and Halves
    // hands it on, as #go does. An open that throws (none is known to: a refused read doesn't, #start) leaves no mark either; its caller shows a note for the user and
    // tells the failure (deliver.koe).
    let ok = false;
    /** @type {{ playedMs?: number }} */
    let cut = {};
    // Open for this call's own session: one the Stop closed meanwhile is not the open session a tap and a new connection may have made since (as send, above).
    const mine = () => this.state === 'open' && gen === this.#gen;
    try {
      if ((await this.open(why, { mic: Boolean(this.c.voice?.unlocked) })) && mine()) {
        this.#input?.cut('voice'); // the user's turn going on ends here
        // It cuts in on what is in flight as the user does, before it goes in itself (#went): a silent card where she hadn't said it whole. Kokoro's own
        // immediate note replaces Kokoro's note in flight instead (the user's pick, 2026-11-12), only now that it goes in: a close meanwhile hands that one on.
        this.#moveOn();
        // An answer of hers that still waits to sound is written (only the user going on lets one go unwritten, and not by speaking in a tap's floor, §10.8), but her line for a note of Kokoro's, which his own urgent one replaces.
        cut = this.#cutIn(false, replaces, !replaces || !this.#owed.sent.some((w) => w.kind === 'note'));
        // The connection gone: it goes in first once the next session is up, as into one it opens (the mark holds what waits: #idle).
        for (; !this.#s && mine(); cut = {}) await this.#change();
        ok = mine();
        if (ok) this.#input?.cut('voice'); // what they say over the wait is theirs (deaf only with a session there or her voice playing), and ends before the note goes in
      }
    } finally {
      if (!ok) this.#unmark(mark);
    }
    if (!ok) {
      // The Stop closed the session as it connected: what it was for stands on a silent card, as at the Stop before she has begun it (stop()).
      if (owed && this.#tapClosed >= gen) {
        this.c.left?.([owed], true);
        return true;
      }
      return false;
    }
    if (older) {
      // Kokoro's older notes that still wait go with them: said after the correction, one would put the old claim back (a real run, 2026-11-12). annai's reminders wait on.
      this.#owed.waiting = this.#owed.waiting.filter((w) => w.kind !== 'note' || !older.has(w));
      this.#notes = this.#notes.filter((n) => !n.kokoro || !older.has(n));
    }
    if (owed) this.#went([owed]);
    this.#text(text, cut, false, told ? [text] : []);
    // A newer urgent note came meanwhile: its own mark runs once it goes in, after this one.
    if (this.#urgent === mark) this.#capped(mark, (mark.sent = Date.now()) + URGENT_S * this.#unit());
    return true;
  }

  /** A second of the session's waits (the tests' clock, never under 125 ms). */
  #unit() {
    return Math.max(125, this.c.secondMs ?? 1000);
  }

  /** The urgent mark ends at the latest at this time: the microphone hears again, and what waited goes in. @param {Mark} mark @param {number} at */
  #capped(mark, at) {
    clearTimeout(mark.timer);
    mark.timer = setTimeout(() => {
      this.#unmark(mark);
      this.#idle();
    }, Math.max(0, at - Date.now()));
  }

  /**
   * Her voice begun after the urgent note has played out, and nothing more of her answer is to come: no turn of hers goes on or waits,
   * no tool call runs, and nothing she says after a call is due (#due.more). The microphone hears again (else at the cap).
   */
  #heardOut() {
    if (this.#urgent?.spoke && !this.#hers() && !this.#due?.more) this.#unmark();
  }

  /** The urgent mark (only this one, where given) ends. @param {Mark | null} [mark] */
  #unmark(mark = this.#urgent) {
    if (!mark || this.#urgent !== mark) return;
    clearTimeout(mark.timer);
    this.#urgent = null;
    this.#changed();
  }

  /**
   * Something cuts in on her (the user's turn begins, by voice or a line they send; annai's urgent reminder): the note in flight was what she was
   * about to say, or saying, so it is passed on if her turn was heard whole (#passes), else shown at once, silently, as at a tap (interrupt); her
   * voice stops, and the provider cuts its turn, one with no word yet too, so it never starts over what comes. @param {boolean} [begins] the
   * user's spoken start (#whole) @param {boolean} [replaces] Kokoro's immediate note: Kokoro's own note in flight is neither finished nor shown (the
   * user's pick; tell_koe tells Kokoro so), and only that: annai's reminder in flight is shown as for any cut @param {boolean} [keep] what waits to sound
   * is written, not let go (annai cuts in: giveWay, its urgent reminder; their words in a tap's floor). With the connection gone it always is: it had all arrived, and the drop would have written it (#closed)
   * @returns {{ playedMs?: number }}
   */
  #cutIn(begins = false, replaces = false, keep = false) {
    if (this.#owed.sent.length) {
      const shown = replaces ? this.#owed.sent.filter((w) => w.kind !== 'note') : this.#owed.sent;
      if (shown.length && !this.#passes(this.#sounding, this.#whole(this.#sounding, begins))) {
        this.c.left?.(shown, true);
        this.#owed.sent = []; // shown, so not passed on (#passed)
      }
      this.#passed();
    }
    return this.#sounding || this.#t || this.#pending || this.#queue.length ? this.#cut(keep || !this.#s) : {};
  }

  /**
   * Kokoro's notes for the user went in: they are owed until Koe next reaches the user (#passed). A trigger's cues are let go: a model has them, as classic voice's; a wake left with
   * nothing owed is hers to say (#notes). @param {(Wake & { line?: string, s?: LiveSession | null })[]} notes
   */
  #went(notes) {
    for (const w of notes) if (w.kind !== 'note') w.fallbacks = w.fallbacks?.filter((r) => !r.cue);
    const owed = notes.filter((w) => w.kind === 'note' || w.fallbacks?.length);
    this.#notes.push(...notes.filter((w) => !owed.includes(w)).map((w) => ({ text: w.line ?? '', told: true, wake: w, s: this.#s })));
    if (!owed.length) return;
    for (const w of owed) w.s = this.#s; // the session it went into, as a list's entry has: one lost, an urgent one goes first, alone (#idle)
    this.#owed.sent.push(...owed);
    this.#owed.cued = this.#owed.cue = false;
    this.#owed.at = Date.now();
  }

  /**
   * Koe reached the user since its notes went in (its words heard, a card, a question): they are passed on. The reminders among them are written as
   * told (`reminder.told`), the session's own verdict, which settles the copy its page holds (Agent.hold; spec §11.3); one shown instead is taken out first.
   * @param {Wake[]} [these] only these, those of them still in flight (a card's: what was in flight when it was shown); all in flight if not given
   */
  #passed(these = this.#owed.sent) {
    const passing = this.#owed.sent.filter((w) => these.includes(w));
    const reminders = passing.flatMap((w) => (w.kind === 'note' ? [] : (w.fallbacks ?? []).flatMap((r) => reminderData(r) ?? [])));
    if (reminders.length) this.#write({ type: 'reminder.told', actor: 'system', data: { reminders } });
    this.#owed.sent = this.#owed.sent.filter((w) => !passing.includes(w));
    if (!this.#owed.sent.length) this.#owed.cued = this.#owed.cue = false;
  }

  /**
   * The connection Koe's notes went into is gone (a drop, a GoAway, a close): what it may never have heard goes in again, and a
   * word on the next connection counts only once they have.
   */
  #again() {
    const o = this.#owed;
    o.waiting.unshift(...o.sent.splice(0));
    o.cued = o.cue = false;
  }

  /**
   * A turn ended with Kokoro's notes for the user gone in and not passed on (§6.8, as a text Koe's): Koe is asked once more, in
   * the text cue's words; when its next turn says nothing too, annai shows them. A turn that called a tool it speaks after waits.
   * @param {Turn | null} t
   */
  #settle(t) {
    const o = this.#owed;
    // A turn that began before these notes went in (they go in between her turns, or cut in on one: #now) is no miss of them, whichever message ends it: the
    // provider's end, the answer to its call, or its timer (a cut one is never settled: #on). Notes go in from an empty flight, so the first of them says which
    // went in since the turn began.
    if (t && t.first !== o.sent[0]) return;
    // A turn with words still going out: heard whole, they pass them on; cut, they are shown as the user's turn begins (#activity).
    if (!o.sent.length || t?.goesOn || (t?.spoken && !t.cut && !t.logged && !bare(t.said))) return;
    if (!o.cued) {
      o.cued = o.cue = true;
      return;
    }
    this.c.unsaid(o.sent.splice(0));
    o.cued = o.cue = false; // as #passed: an ask not yet gone in is stale, nothing is owed
  }

  /** A wake with nothing owed, said once Koe's turn and voice end (#go). @param {Wake & { line: string }} w @returns {Promise<boolean>} */
  #say(w) {
    const n = { text: w.line, told: true, wake: w };
    this.#notes.push(n);
    return this.#go(w.kind, () => this.#untake(n));
  }

  /** Taken back while it still waited: whether it did; if not, a session has it, or it is over. @param {Waiting} n */
  #untake(n) { return !this.#has(n) && takeOut(this.#notes, n); }

  /**
   * What waits goes in once Koe's turn and voice end, in the session there is or one opened for it, its microphone asked for first where sound was unlocked
   * (#listen says which has one; nothing waiting goes in before: #idle); out of view, it waits (shown()). With no session, it is let go here (undo takes it out of its list and says whether it was still there) and Halves
   * places it, once: a close, any but the traveller's Stop, lets go of it at once, before it hands anything on (#placing), not when the connection it waited on ends.
   * One already out of its list (Start fresh showed it, close; a newer urgent note replaced it) is never placed again. If open() throws (by no cause known now: a read
   * the phone refuses doesn't throw, #start: the setup's fails the open, the spend's, with a Spend per day set, opens none (#over: the card), the settings' keep the last quiet spell and clips switch, the pause's the last pause),
   * it is taken back too, and no later session gets it as well: its caller places what it carried (the catch below).
   * One owed (in the owed list) whose session the traveller's Stop closed as it connected stays owed, placed by nobody here (close shows a reminder).
   * @param {string} why @param {() => boolean} undo whether it was still waiting @param {boolean} [owed] it waits in the owed list
   * @returns {Promise<boolean>} false: Halves places it
   */
  async #go(why, undo, owed = false) {
    if (!this.c.visible()) return true;
    const gen = this.#gen;
    let took = false; // whether undo found it still waiting, when the close let it go or the wait ended: only then is it Halves' to place
    /** @type {() => void} */
    let leave = () => {};
    // After the Stop closed it as it connected, a later close lets go of the wait but not of what is owed: the close keeps or hands that on by its own rule.
    const left = new Promise((/** @type {(v: false) => void} */ r) => { leave = () => { if (!(owed && this.#tapClosed >= gen)) took ||= undo(); r(false); }; });
    this.#placing.add(leave);
    let open = false;
    try {
      open = (await Promise.race([this.open(why, { mic: Boolean(this.c.voice?.unlocked) }), left])) && this.state === 'open';
    } catch (e) {
      // Taken back, so no later session gets it as well; its caller (Halves) places it: a note for the user is shown, a wake's reminders are shown, the recap asked aloud is
      // handed to Kokoro, and the failure is told (#liveFailed, deliver.koe).
      took ||= undo();
      throw e;
    } finally {
      this.#placing.delete(leave);
    }
    if (open) {
      this.#idle();
      return true;
    }
    if (owed && this.#tapClosed >= gen) return true; // the Stop closed the session as it connected: it stays owed, a reminder shown there (close)
    took ||= undo();
    return !took;
  }

  /**
   * The page is back in view: what waited is said, in a session without the microphone, which a tap opens. Where none can open (a dead spot, today's spend reached), Kokoro's notes and the wakes are handed on, as at a
   * close (Halves shows and says them); a close meanwhile (a Stop, the page gone again) places them by its own rule.
   */
  async shown() {
    if (!this.#notes.length && !this.#owed.waiting.length) return;
    const gen = this.#gen;
    if (await this.open('shown')) return this.#idle();
    if (gen === this.#gen) this.#handOn(this.#notes.filter((n) => n.wake));
  }

  /** What no session takes goes to Halves: the notes and reminders owed, and these wakes. @param {Waiting[]} wakes */
  #handOn(wakes) {
    this.#notes = this.#notes.filter((n) => !wakes.includes(n));
    const owed = [...this.#owed.waiting.splice(0), ...wakes.flatMap((n) => n.wake ?? [])];
    if (owed.length) this.c.owed(owed);
  }

  /**
   * A text turn, which Koe answers; cut: it cuts Koe off, heard this far; strict: only a word, sound at its turn's end, a card or a question answers it;
   * told: the lines in it that are annai's own (a reminder, a cue), which the log holds none of: What each half sees shows them.
   * @param {string} text @param {{ playedMs?: number }} [cut] @param {boolean} [strict] @param {string[]} [told]
   */
  #text(text, cut, strict = false, told = []) {
    // What goes in over a reply their tap stopped ends it, and says so first (CUT_OFF), once. Not once the provider has ended that reply (open: annai may have ended it before the provider, #endedEarly), nor over a turn that called a look-up: "Let me check." is no answer to go back to, and what she looks up may still be told.
    const open = this.#t ?? this.#endedEarly;
    const over = this.#stopped && open && !open.goesOn ? [CUT_OFF] : [];
    text = [...over, text].join('\n');
    this.#stopped = false; // the next input: she says what she makes for it
    if (this.#hear) delete this.#hear.peak; // a note going in as a lyric ends: her reply to it answers the note, not the lyric
    this.#poke();
    const ts = Date.now();
    for (const line of [...over, ...told]) this.#told.push({ ts, text: line });
    this.#s?.text(text, { interrupt: Boolean(cut), ...cut });
    this.#answer(text, strict);
  }

  /**
   * Waits for the answer to a text turn (its words) or the user's turn (null); undefined: stops. An input went in (a text, or the user's turn ended): her turn
   * open now began before it, and is marked so (before), whatever it brings later (#answers), and words that come with none open are the next one's (#trail). What she says after a call ('') follows no input: nothing is marked.
   * @param {string | null | undefined} text @param {boolean} [strict]
   */
  #answer(text, strict = text === null) {
    clearTimeout(this.#due?.timer);
    this.#due = text === undefined || !this.#s ? null : { text, timer: null, strict, tools: false }; // with the connection gone nothing is asked: what waits is, once it goes in
    if (this.#due && text !== '') {
      this.#trail = null;
      if (this.#t) this.#t.before = true;
    }
    this.#wait();
  }

  /** The wait runs, or runs on. */
  #wait() {
    clearTimeout(this.#due?.timer);
    if (this.#due) this.#due.timer = setTimeout(() => this.#silent(), SILENT_S * Math.max(125, this.c.secondMs ?? 1000));
  }

  /**
   * No answer in SILENT_S: while Kokoro works on Koe's question (but for the wait after a look-up), a tool call runs, her answer's sound comes with no word yet, or what went in may still be on its way up, with nothing back (openLive's own limit runs), or was at the last step, so that her whole wait runs from there, the wait goes on. Else traced, and once, the session
   * is asked again where the user's turn got calls alone, or a fresh session gets the words of a text with no answer; silent again, Koe's next model
   * answers. The wait for annai's told text (fyi, told) is answered by silence: traced, nothing asked, no fresh session.
   */
  async #silent() {
    const due = this.#due;
    if (!due) return;
    const t = this.#t;
    const wasBehind = due.behind;
    due.behind = Boolean(this.#s?.behind);
    // Kokoro's work holds no wait of a look-up's: what they say or send waits for that one (#looksUp).
    if (due.behind || wasBehind || (due.text !== '' && this.c.asked(true) && !due.more) || this.#tools || (t?.bytes && !t.before && !t.cut)) return this.#wait();
    this.#due = null;
    // Nothing after a call she speaks after: her turn said nothing for the notes in flight, so she is asked once more (#settle); what waited goes in.
    if (due.text === '') {
      /* en */ this.#write({ type: 'error', actor: 'system', data: { kind: 'live-silent', message: `The live session said nothing within ${SILENT_S} seconds of a tool's answer.`, quiet: true } }, true);
      this.#settle(null);
      this.#heardOut(); // the urgent mark's answer has come, though it was a lookup: the microphone hears again, and the ask goes in
      return this.#idle();
    }
    // Asked once more, and nothing back: annai shows them and says them (Halves), with no fresh session; what waited goes in.
    if (due.cue && this.#owed.sent.length) {
      /* en */ this.#write({ type: 'error', actor: 'system', data: { kind: 'live-silent', message: `The live session gave nothing back within ${SILENT_S} seconds of being asked once more.`, quiet: true } }, true);
      this.#owed.cued = false;
      this.c.unsaid(this.#owed.sent.splice(0));
      return this.#idle();
    }
    // The user's turn, with nothing at all back (of a turn begun after it: a late call or end of her turn it cut is none): Gemini's way of letting a turn go
    // (measured: the design, section 3, item 6). The model chose: nothing is retried, least of all by a fresh session with the words. A dead link is
    // openLive's to find.
    if (due.text === null && !due.tools) {
      /* en */ this.#write({ type: 'error', actor: 'system', data: { kind: 'live-silent', message: `The live session gave nothing back within ${SILENT_S} seconds of a turn: taken as let go.`, quiet: true } }, true);
      return this.#complete();
    }
    // annai told her of what it said itself (told): that asks for nothing, so silence is an answer; no fresh session gets the words, and what waits goes in (#idle).
    if (due.fyi) {
      /* en */ this.#write({ type: 'error', actor: 'system', data: { kind: 'live-silent', message: `The live session said nothing within ${SILENT_S} seconds of being told what annai said: nothing is asked.`, quiet: true } }, true);
      return this.#idle();
    }
    // A tap or the Stop cut her: nothing is asked aloud (the ask again says "answer them aloud") and no fresh session gets the words; what waits goes in (#idle).
    if (this.#stopped) {
      /* en */ this.#write({ type: 'error', actor: 'system', data: { kind: 'live-silent', message: `The live session gave no answer within ${SILENT_S} seconds, and the user had stopped her: nothing is asked.`, quiet: true } }, true);
      return this.#idle();
    }
    const again = !this.#rescued;
    /* en */ const how = !again ? '' : due.tools ? ': it is asked again' : ': a fresh one gets it again';
    /* en */ this.#write({ type: 'error', actor: 'system', data: { kind: 'live-silent', message: `The live session gave no answer within ${SILENT_S} seconds${how}.`, quiet: true } }, true);
    // Twice in a row: not a session to keep (its cut flag has Halves give the answer to Koe · Chat, or Kokoro while Koe is down). A session that is up and answers nothing
    // is the model's failure, not the link's, so it rests (a drop alone never does): Koe's next model has the answer. A line of theirs it has gets the line's card (#gone), never "Tap to try again." (the model rests).
    if (!again) {
      this.c.llm.bench?.bench(/** @type {string} */ (this.modelId), COOLDOWN_MS);
      return this.#gone(true);
    }
    this.#rescued = true;
    if (due.tools) return this.#text(UNANSWERED, undefined, true, [UNANSWERED]);
    return this.#move('silent');
  }

  /** @param {'start' | 'end'} edge */
  #activity(edge) {
    if (this.state === 'closed') return;
    if (!this.c.visible()) return this.close('away'); // a page out of view never streams a sound
    /** @type {{ playedMs?: number }} */
    let cut = {};
    if (edge === 'start') {
      const waits = this.#looksUp; // it goes in after what she says next (#idle)
      this.#stopped = false;
      this.#notIgnoring();
      this.#afterCap = this.#endedBy === 'cap' && Date.now() - this.#endedAt < AFTER_CAP_MS;
      const over = waits ? this.#sounding : null;
      if (over) { // over her "Let me check.", where speaking cuts her: her voice stops, and she looks on
        this.#stop(over);
        // A note in flight that this stopped short of whole (#stop's verdict, a tap's) stands on a card: what she says after the look-up would pass it on unheard. One heard whole waits for that.
        if (!over.whole && this.#owed.sent.length) {
          this.c.left?.(this.#owed.sent.splice(0), true);
          this.#passed();
        }
      }
      if (!waits) {
        this.#answer(undefined); // the user talks again: no answer is waited for while they do
        this.#moveOn();
        // The user's turn begins: it cuts in (#cutIn), and nothing is asked: anything sent now gets a whole answer beside theirs. In the floor a tap gave them, a line of hers that waited it out is
        // written: it answers what they had asked before the tap, not the words they go on with now.
        cut = this.#cutIn(true, false, this.#hearFirst !== null);
        // Their turn ends the mark of something urgent (one begins under it only in that floor), which would else deafen the microphone as the floor ends. With no connection it deafens nothing, and keeps what waits in order.
        if (this.#s) this.#unmark();
      }
      this.#flushHeard(false);
      const before = this.#hear;
      this.#hear = { ...hearing(), waits };
      if (this.#input?.overHer) this.#hear.her = true;
      if (this.#lapsed) this.#hear.late = true; // the spell ran out before this turn began
      if (Date.now() < this.#liftBy) this.#hear.tapped = true;
      // The turn before, begun after the spell ran out, got nothing back before this one cut it (a sound, a word or a tool call would
      // have re-armed the spell): it was let go.
      if (this.#lapsed && before?.late && !before.answered) this.#stretched(before);
    } else {
      const h = /** @type {Hearing} */ (this.#hear); // its start made it
      Object.assign(h, { ms: Date.now() - h.at, ...(this.#input?.overHer ? { her: true } : {}) });
      // What they said before it that she hasn't begun on stays with it, as much as one turn holds (HEARD_MS), the newest first; the first that waits to go in stays however much follows it.
      let ms = 0;
      const first = this.#notes.find((n) => n.hear && !this.#has(n));
      this.#notes = this.#notes.reverse().filter((n) => !n.hear || (ms += n.hear.pcm.reduce((sum, x) => sum + x.length, 0) / (this.#inRate / 1000)) <= HEARD_MS || n === first).reverse();
      this.#notes.push({ text: '', theirs: true, id: h.id, hear: h, s: h.waits ? null : this.#s });
      this.#tell(this.#hear);
      this.#endedAt = Date.now();
    }
    this.c.speech?.(edge === 'start', edge === 'start' && this.#hear ? { id: this.#hear.id, at: this.#hear.at, her: Boolean(this.#hear.her) } : undefined);
    // Sound going in is no exchange (music is enough for the detector): only her answer to it re-arms the quiet spell.
    const goesIn = !this.#hear?.waits;
    // What they said that no session has heard goes in as their turn begins, with what they say now, as one turn (#sayAgain). A line they typed that waits goes in after her answer to that (#idle): sent just ahead of their words, a line that asked
    // her to look something up got no answer in 3 of 6 runs (real Gemini 3.8 Live, 2026-12-23).
    if (goesIn && edge === 'start' && this.#s && this.#notes.some((n) => n.hear && !this.#has(n))) this.#sayAgain(cut);
    else if (goesIn) this.#s?.activity(edge, cut);
    this.#changed();
    if (edge === 'end') {
      if (goesIn) this.#answer(null);
      this.c.spoke?.(); // what waited for the user's next words goes to Koe with them
      if (this.#hearFirst) this.#heardFirst();
      else this.#idle(); // the ask once more may go in; what else waits goes in after her answer to them (#idle)
    }
  }

  /** @param {Uint8Array} b */
  #audio(b) {
    if (this.state === 'closed') return;
    if (!this.c.visible()) return this.close('away');
    this.#hear?.pcm.push(samples(b));
    if (!this.#hear?.waits) this.#s?.audio(b);
  }

  /** @param {LiveSession} s @param {import('../llm/contract.js').LiveEvent} e */
  #on(s, e) {
    if (s !== this.#s) return; // a connection being left
    // The provider's end of the reply a tap cut (one that takes the cut: OpenAI): what that reply was to answer, or to say after a look-up, waits for it no longer, and is no line she let go.
    // A look-up that reply itself called for still has its answer to come (goesOn), whether its turn is open still or annai's timer has ended it ahead of this end (#endLater); one ended by #endNow has its calls answered, and this end is the next reply's: nothing more comes.
    if (e.type === 'turn' && e.end === 'interrupted' && this.#stopped) {
      if (this.#due && (this.#t ? !this.#t.before && !this.#t.goesOn : this.#due.more && !(this.#endedEarly && this.#trail?.goesOn))) {
        this.#answer(undefined);
        this.#answered(false, false);
        this.#changed();
      }
      queueMicrotask(() => this.#idle()); // past this event, which lets the turn go: nothing else is left to send in what waited behind the reply
    }
    if (e.type === 'turn' && this.#endedEarly) {
      this.#endedEarly = null;
      if (!this.#t) return; // the turn it ends is over, an interrupted too (Gemini ends the turn a note meets so): never an answer to what came since
    }
    if (e.type === 'turn' && e.end === 'interrupted' && !this.#t) return; // nothing of hers is open: it cuts nothing and answers nothing
    // Her sound, words or tool calls are an exchange; what was heard, and turn edges, are not.
    if (e.type === 'audio' || e.type === 'tool' || (e.type === 'said' && realWord(e.text))) this.#poke();
    // While Kokoro owes her an answer (idle too, until she has been asked again: #rescued) or its note waits to go in, a turn of hers that opens as a note of Kokoro's (in one piece or split), with no note's
    // (cue: the ask for one) or call's (more) answer due, is made up, whatever its id (spec §10.8). None of it is heard or kept, and it answers nothing (#silent). before: not a turn begun before the input.
    const due = this.#due;
    const t = this.#t;
    if (e.type === 'said' && t && !t.before && (t.said + e.text).trimStart().startsWith(NOTE) && (this.c.asked() || (this.c.stands() && !this.#rescued) || this.#tools || this.#owed.waiting.some((w) => w.kind === 'note')) && due && !due.more && !due.cue && !due.text?.includes(NOTE)) {
      t.before = t.tools = due.tools = true;
      t.said = '<!--'; // cleanSaid drops all after it
      /* en */ this.#write({ type: 'error', actor: 'system', data: { kind: 'live-made-up', message: 'The live session made up a note of Kokoro\'s: her turn is not said or kept.', quiet: true } }, true);
    }
    if (this.#answers(e)) {
      this.#answer(undefined); // it answers
      this.#rescued = false;
      // All it has, as no provider says which, and none of it while a look-up of hers they have not tapped past runs in it: what they say or send waits (#looksUp), but an urgent note or annai's reminder doesn't, and what she says to
      // that is no answer to what she looks up; a drop then has it go in again. Only while the call runs: between its answer and her first word an urgent note still takes the question's place (as on main).
      if (!this.#calls.some((c) => c.s === this.#s && !c.passed)) for (const n of this.#notes) if (this.#has(n)) n.answered = true;
    }
    if (e.type === 'heard') {
      // The 8 s run from when she heard them, on a slow link long after their last word, and nothing of theirs is on its way up then: a step that found it so before is over.
      if (this.#due?.text === null) { this.#due.behind = false; this.#wait(); }
      const now = (this.#hear ??= hearing());
      // A turn that waits was never sent: what is written meanwhile is of the last one that was (a question's words, come late).
      const h = (now.waits && this.#notes.findLast((n) => n.hear && this.#has(n))?.hear) || now;
      h.text += e.text;
      if (realWord(h.text)) this.c.heard?.({ id: h.id, text: cleanSaid(h.text), at: h.at, her: Boolean(h.her) });
      if (h.answered || h !== now) this.#flushHeard(Boolean(h.dismissed), h); // the last words can come after Koe's turn: added
    } else if (e.type === 'usage') this.#over().then((over) => { if (over) this.close('budget'); }, () => {});
    else if (e.type === 'goaway') {
      // At the next rest the old one closes, then the next opens (#idle, #reconnect).
      this.#rotate = true;
      this.#idle();
    } else if (e.type === 'turn' && e.end === 'interrupted') {
      // Cut off: what was said stops where it was heard; words still coming for it are dropped. (A turn is open: none returned above.)
      const t = /** @type {Turn} */ (this.#t);
      // The provider cut her off for an input it took after beginning her reply (a newer urgent note, or the user's line), whose answer is still
      // to come: the urgent mark waits for her next voice (#play), 8 s at most from the cut, never past the note's ceiling (a line sent late in
      // her reply must not find the mark over). Before #said, which would end it.
      const u = this.#urgent;
      if (u?.spoke) {
        u.spoke = false;
        this.#capped(u, Math.min(Date.now() + URGENT_S * this.#unit(), u.sent + URGENT_MAX_S * this.#unit()));
      }
      this.#stop(t); // marks it cut
      this.#trail = t;
      this.#t = null;
    } else if (e.type === 'turn') this.#complete();
    else if (e.type === 'made' && this.#t && this.#makes) { // all made: never a turn of its own, as it comes after what it ends
      this.#t.made = true;
      if (this.#t.endBy && !this.#t.calls) this.#endNow(this.#t); // its calls answered: nothing more of it can come
      // A tap-cut answer nobody hears, all made: written whole now, not when the provider would have played it to its end (real Gemini: 22 to 33 s), so what waits goes in (#hers).
      else if (this.#stopped && this.#t.cut && !this.#t.calls && !this.#t.stream && this.#t.spoken) { this.#t.done = true; this.#said(this.#t, null); }
    }
    else if (e.type === 'tool') this.#tool(s, (this.#t ??= this.#begin(due)), e, due);
    else if (e.type === 'audio') {
      this.#trail = null;
      const t = (this.#t ??= this.#begin(due));
      t.bytes += e.data.length;
      t.soundAt ||= Date.now();
      const pcm = samples(e.data);
      if (this.#makes) pushLoud(t.loud, pcm, this.#rate);
      if (t.stream) t.stream.push(pcm);
      else if (!t.cut) t.held.push(e.data);
      if (t.endBy) this.#endLater(t);
    } else if (e.type === 'said' && !this.#t && this.#trail) {
      const t = this.#trail;
      if (!t.cut && !t.logged) t.said += e.text;
      this.#saying(t); // after the provider's turn ended, while her voice plays
    } else if (e.type === 'said') {
      const t = (this.#t ??= this.#begin(due));
      t.said += e.text;
      if (!t.spoken && realWord(t.said)) this.#speak(t);
      else this.#saying(t);
      if (t.endBy) this.#endLater(t);
    }
    this.#changed();
  }

  /**
   * A turn of hers begins; after a tap or the Stop cut her (#stopped), one never spoken: written as her answer.
   * @param {{ text: string | null, more?: boolean } | null} due the wait as it was before this event: a first word ends it (#answers) before the turn is made
   * @returns {Turn}
   */
  #begin(due) {
    const t = newTurn();
    t.first = this.#owed.sent[0];
    t.more = Boolean(due?.more);
    t.due = due;
    if (this.#stopped) t.cut = true;
    return t;
  }

  /** Her words so far, for the bubble: only once her voice is heard, and never after it was cut. @param {Turn} t */
  #saying(t) {
    if (t.audible && this.#sounding === t && !t.cut) this.c.saying?.(cleanSaid(t.said));
  }

  /**
   * Whether it answers: a text turn, anything but sound before its turn's end; the user's, a word, sound at its turn's end, a card or question shown (#tool), or an empty turn (not
   * meant for Shiori), never other tool calls alone (already_told left a "yes" in silence). Only a turn of hers begun after the input went in answers it.
   * @param {import('../llm/contract.js').LiveEvent} e
   */
  #answers(e) {
    const due = this.#due;
    // The one rule (spec §10.8, Going on): a turn of hers open as an input went in (before) began before it, so nothing of it is the answer, its sound, words,
    // calls or end alike, however late a slow link brings them; its wait goes on until a turn begun since answers it, or runs out (#silent). Words go where #on
    // puts them: into the open turn, or the one just ended (#trail).
    if ((this.#t ?? (e.type === 'said' ? this.#trail : null))?.before) return false;
    if (e.type === 'said' && realWord(e.text)) return !(this.#t ?? this.#trail)?.goesOn; // a turn that goes on after a call: its words answer nothing, however late they are written
    if (e.type !== 'tool' && e.type !== 'turn') return false;
    // The cut of the turn before (an interrupted is never a reply to what went in), or the end of a turn that goes on (a provider that never says
    // all made): never her answer.
    if (e.type === 'turn' && (e.end === 'interrupted' || this.#t?.goesOn)) return false;
    if (!due?.strict) return true;
    if (e.type === 'tool') due.tools = true;
    return e.type === 'turn' && (Boolean(this.#t?.bytes) || (!due.tools && due.text === null));
  }

  /** Koe's first real word: what was heard is written, and its voice starts (decision 11), once the user may have stopped. @param {Turn} t */
  #speak(t) {
    t.spoken = true;
    t.wordAt = Date.now();
    this.#answered(false);
    if (this.#pending || this.#sounding) return void this.#queue.push(t); // after the one before it
    if (t.cut || this.#mayPlay(t)) return this.#play(t);
    this.#pending = t;
    this.#later();
  }

  /** @param {Turn} t */
  #mayPlay(t) {
    // A voice that won't play waits for nobody: its words are written now, whatever annai's other voice is doing (a clip that never ends, while sound is stuck). One that will waits for that
    // voice, for the floor a tap gives them (#holdForUser: begun over them on the phone's speaker, she would leave what they say unheard), and for something urgent on its way in (its microphone may still
    // be opening), which would cut it at once. Asked here, where her voice begins: what she says may have gone in, or been made, before the tap or after it.
    if (this.#maySound() && (this.#otherVoice() || this.#hearFirst || this.#urgent?.sent === 0)) return false;
    if (this.#speaking && this.#afterCap) return true; // sound that never stops, not someone speaking: she would wait for good
    const now = Date.now();
    // What they say while she looks something up waits for her answer (#looksUp), so its voice waits while they speak, on every route and in a noisy room too, and their first pause since her word came is waited out
    // (pauseAt; HOLD_MS). Their second one, or a turn run to its 15-second cap (LiveInput's maxMs), is people talking nearby or sound that doesn't stop: she starts, at once on the phone's speaker; where speaking cuts
    // her, HOLD_MS later, once the same sound's next turn has begun, as its beginning would cut her: a sound held, not yet speech, is one about to begin, so she waits for it to.
    const lookUp = t.more || this.#looksUp;
    if (lookUp && this.#endedAt > t.wordAt) {
      t.pauseAt ||= this.#endedAt;
      if (this.#endedBy === 'cap' || this.#endedAt > t.pauseAt) return !this.#duplex || (now - this.#endedAt >= HOLD_MS && !(this.#input?.hearing && !this.#input.active));
    }
    if (lookUp && this.#input?.hearing) return false;
    return mayPlay(this.#input, { duplex: this.#duplex && !t.pauseAt, sinceEndMs: now - this.#endedAt, sinceWordMs: now - t.wordAt });
  }

  /** Her waiting voice starts once it may; speech the user began meanwhile starts their turn, which cuts it (#activity). */
  #later() {
    clearTimeout(this.#holdTimer);
    this.#holdTimer = setTimeout(() => {
      if (!this.#pending) return;
      // With the connection gone the next one waits for this line (#closed), and so does the close of a session that ends after it (closeSoon): one that can't begin (annai's own voice never ends, the microphone stopped mid-word) is written, as at a close.
      if ((!this.#s || this.#closing) && Date.now() - this.#pending.wordAt >= SAID_WAIT_S * this.#unit()) return void this.#cut(true);
      if (this.#sounding || !this.#mayPlay(this.#pending)) return this.#later();
      this.#release();
    }, Math.max(50, this.#endedAt + HOLD_MS - Date.now()));
  }

  /** What waited plays now. */
  #release() {
    clearTimeout(this.#holdTimer);
    const t = this.#pending;
    this.#pending = null;
    if (t) this.#play(t);
    this.#changed();
  }

  /** The turn after the one just said, if one came meanwhile, as its first word would have. */
  #next() {
    const t = this.#queue.shift();
    if (!t) return;
    if (t.cut || this.#mayPlay(t)) return this.#play(t);
    this.#pending = t;
    this.#later();
  }

  /** @param {Turn} t */
  #play(t) {
    const u = this.#urgent;
    if (!t.cut && u?.sent && !u.spoke) { // her voice begun after the urgent note: the mark ends once it has played out, or at the ceiling
      u.spoke = true;
      this.#capped(u, u.sent + URGENT_MAX_S * this.#unit());
    }
    if (!t.cut) this.unmute(); // a tap may have unlocked sound since the session opened; a cut turn sounds nothing, so it takes no sound from annai's piece
    const v = this.c.voice;
    if (this.voiced && v?.platform?.player.stream && !t.cut) {
      t.stream = v.platform.player.stream({ rate: this.#rate, onLevel: (x) => v.level(x, 'her') });
      t.playAt = Date.now();
      for (const a of t.held) t.stream.push(samples(a));
      this.#sounding = t;
      t.stream.done.then((r) => {
        if ((r.stalled || t.stalled) && !t.cut) return this.#soundOut(t, r);
        this.#said(t, r.playedMs);
        return this.#played(t, r);
      });
      // Her words show as her voice starts (after the player's start buffer), never before it.
      (t.stream.started ?? Promise.resolve(true)).then((ok) => {
        t.audible = ok;
        this.#saying(t);
      });
      if (t.done) this.#ending(t);
    } else if (t.done) {
      this.#said(t, null);
      this.#next(); // a finished turn may wait behind this one (her sound stuck)
    }
    t.held = [];
  }

  /** All of her turn's sound is in: its stream plays out, or is stopped as stalled STALL_S past its length. @param {Turn} t */
  #ending(t) {
    t.stream?.end();
    // Both on the real clock, as her sound plays: never the test clock, which only the session's own timers keep.
    setTimeout(() => this.#stalled(t), t.bytes / (this.#rate / 500) + STALL_S * 1000);
  }

  /** Her voice isn't coming out: its stream stops, and its done lets go of it (#soundOut). @param {Turn} t */
  #stalled(t) {
    if (t.logged || !t.stream) return;
    t.stalled = true;
    t.stream.stop();
  }

  /**
   * Her sound stopped coming out: nothing of it is lost. The stream is let go; her whole words are written at her turn's end and said by the
   * speech voice, in whole clips (#said); the screen says a tap brings sound back. @param {Turn} t @param {import('../voice/platform.js').Played} r
   */
  #soundOut(t, r) {
    t.stalled = true;
    t.stream = null;
    this.#played(t, r);
    if (this.#sounding === t) this.#sounding = null;
    this.#soundStuck();
    if (t.done) this.#said(t, null);
    this.#next();
    this.#heardOut();
    this.#idle();
    this.#changed();
  }

  /** Sound is stuck: bubbles and whole clips, and no microphone, which runs on the same context, until a tap (Voice.unlock). */
  #soundStuck() {
    this.voiced = false;
    this.c.voice?.soundStopped();
    const input = this.#input;
    this.#input = null;
    this.#listening = null;
    this.listening = false;
    input?.stop();
  }

  /** The provider's turn ended: her voice plays out, or her words are a bubble; a turn with no real word is dropped. */
  #complete() {
    const t = (this.#trail = this.#t);
    this.#t = null;
    if (!t?.goesOn) this.#tries = 0; // a session that drops at each lookup gives up after three, as any other
    if (t) t.done = true; // before its line is written below: the provider ended it
    if (t?.stream) this.#ending(t);
    else if (t?.spoken && !this.#waits(t)) this.#said(t, null);
    // Heard, and answered by nothing at all: not meant for Koe (the model's own choice, proactive audio).
    const dismissed = !t?.spoken && !t?.tools;
    if (!dismissed) this.#poke(); // her turn ended: the quiet spell runs from here
    // Its own question: no voice is coming for what a session with nobody in it said (#idle), a silent call alone too. (An urgent note's mark isn't matched to turns.)
    if (this.#urgent?.idle && !this.#urgent.spoke && !t?.spoken && !t?.goesOn) this.#unmark();
    const h = this.#hear;
    this.#answered(dismissed, Boolean(t?.spoken));
    if (!t?.calls) this.#settle(t); // else once its calls are answered: a refused show passes nothing on
    this.#heardOut();
    this.#idle();
    if (!dismissed || !this.#lapsed) return;
    // A turn begun after the spell ran out, let go, is the stretch's (one going on now is decided when it ends), decided before the
    // spell looks again and clears the lapse.
    const late = Boolean(h?.late && !this.#input?.active);
    // The quiet spell ran out on the user's turn, and she let it go: nothing was exchanged. It closes, unless something still goes on.
    this.#quietEnd();
    // Sound goes on (the session stays: the spell re-armed, or looks again): Kokoro decides. Closed, there is nothing to decide.
    if (late && h && this.state !== 'closed') this.#stretched(h);
  }

  /**
   * Koe's turn for what was heard began, or ended with nothing (dismissed): it is written. reaches: it answers the user (words, or a
   * card or question: #tool), so the user is in it and the brief window ends, also after a tool call that answers nobody
   * (already_told), which alone doesn't. @param {boolean} dismissed @param {boolean} [reaches]
   */
  #answered(dismissed, reaches = !dismissed) {
    // One that comes while the user's next turn goes on is the turn before's (let go as this one began), never marked on this one; an
    // answer still ends the stretch (#exchanged): the user was in it. Nor on one that waits.
    if (this.#input?.active || this.#hear?.waits) {
      if (reaches) this.#exchanged();
      return this.#chain;
    }
    const h = this.#hear;
    if (!h) return this.#chain;
    if (!h.answered) Object.assign(h, { answered: true, dismissed });
    if (reaches && !h.dismissed) {
      this.#learn(h);
      this.#exchanged();
    }
    return this.#flushHeard(Boolean(h.dismissed));
  }

  /**
   * A real exchange: she answered a heard turn (words, a card or a question, or asking Kokoro), or the user tapped or typed. The brief window ends, and so
   * does a stretch of non-stop sound, its note (Kokoro's sleep) with it: the user is in it.
   */
  #exchanged() {
    this.#brief = false;
    this.#stretch = null;
    this.#sleepy();
  }

  /** Its voice waits: to start, or behind another of hers. @param {Turn} t */
  #waits(t) {
    return t === this.#pending || this.#queue.includes(t);
  }

  /** Her turns that wait to be said (the pending one, those queued behind) are taken: none plays meanwhile. @returns {Turn[]} */
  #unwait() {
    const waiting = [this.#pending, ...this.#queue].filter((t) => t !== null);
    this.#pending = null;
    this.#queue = [];
    clearTimeout(this.#holdTimer);
    return waiting;
  }

  /**
   * Whether her turn, cut now, was heard whole (spec §10.8, What is logged): the one place that decides it. Its sound begun (no sound yet is not
   * heard), and all of it made: the provider said so (made: what she says after a call she speaks after is a turn of its own, #endNow) or ended
   * the turn, so that nothing more of it comes and a pause in her sound while the provider still makes the rest is a cut; and played past the end
   * of her last loud frame (LOUD_DBFS), so the quiet tail her player still holds after her last word is no sound she has left to say, while a turn
   * cut with her sound still to play stays one. It stops her sound to know how much was played (#heardMs): every caller cuts her next. With a
   * provider that never says (its type has no `made`), all played is whole, as before it could say, except as the user's turn begins (begins),
   * where its notes are shown.
   * @param {Turn | null} t @param {boolean} [begins]
   */
  #whole(t, begins = false) {
    if (!t?.stream || !t.bytes) return false;
    if (!this.#makes) return !begins && !t.stream.queued();
    return Boolean(t.made || t.done) && this.#heardMs(t) >= loudMs(t.loud, this.#rate);
  }

  /** How much of her sound was heard: her stream stops (what the cut that follows does too), and what it says is kept. @param {Turn} t @returns {number} ms */
  #heardMs(t) {
    return (t.playedMs ??= t.stream ? t.stream.stop().playedMs : 0);
  }

  /**
   * Whether her turn passes Kokoro's notes on: the one rule for the user's start, a tap, a close and the end of her line (#said). It was heard whole
   * (whole: #whole's answer for it, which a line cut off in her quiet tail is too) and goes on after no call: a turn that called a tool she speaks after
   * ends (done, made) before her words for the note come, which her continuation says, so a user starting, a tap or a close in her tail, after the
   * provider's end, is a cut: the note is shown, or sent again, and not lost when the user's question drops the continuation. A whole line that is
   * only one of annai's own words to her (bare) is no answer, however it ends: the review's R1 found a tap in the quiet tail of "silent" lose the note. Nor
   * is a line whose words began before the notes went in (wordAt): an urgent one cuts in on her quiet tail, and that line was no answer to it.
   * @param {Turn | null} t @param {boolean} whole
   */
  #passes(t, whole) {
    return whole && !t?.goesOn && !bare(t?.said ?? '') && (t?.wordAt ?? 0) >= this.#owed.at;
  }

  /**
   * Koe cut off: its voice stops, its words kept up to where they were heard; one heard whole (#whole) is whole. One still
   * waiting was never heard: let go by the user going on, or, shown, written as her answer (a close, or a drop while the rest of it was still to come: never an answer lost).
   * @param {Turn} t @param {boolean} [shown] @returns {number | undefined} ms heard
   */
  #stop(t, shown = false) {
    if (t.stream && !t.cut) t.whole = this.#whole(t);
    t.cut = true;
    if (t.stream) return this.#heardMs(t); // its done writes it
    if (this.#waits(t)) {
      this.#said(t, shown ? null : 0);
      return 0;
    }
    if (t.spoken) this.#said(t, null);
    return undefined;
  }

  /** Koe's voice stops wherever it is; how much of its turn was heard, for a protocol that cuts its record there (OpenAI's truncate). @param {boolean} [shown] what waited is written */
  #cut(shown = false) {
    const waiting = this.#unwait();
    // One whose sound came ahead of its first word was no more heard than those that wait: unless they are written, the words still to come for it aren't.
    if (!shown && this.#t && !this.#t.cut && !this.#t.spoken) this.#t.logged = true;
    let playedMs = waiting.length ? 0 : undefined;
    for (const t of [this.#t, this.#sounding]) if (t && !waiting.includes(t)) playedMs = this.#stop(t) ?? playedMs;
    for (const t of waiting) {
      t.cut = true;
      this.#said(t, shown ? null : 0);
    }
    // As at a tap (interrupt): a reply of hers that never started to sound, behind the one playing, is not told as partly heard.
    return playedMs === undefined ? {} : { playedMs: [this.#t, ...waiting].some((x) => x?.bytes && !x.stream) ? 0 : playedMs };
  }

  /**
   * How her voice played, in numbers only, for the Trace: heard ms, its holes, how long her first sound waited, whether it was cut or
   * stalled, and which player played it. @param {Turn} t @param {import('../voice/platform.js').Played} r
   */
  #played(t, r) {
    const { playedMs, ...rest } = r;
    this.#write({ type: 'live.reply', actor: 'system', data: { wake: this.#wake, ms: playedMs, ...rest, cut: t.cut && !t.whole, ...(t.stalled ? { stalled: true } : {}) } }, true);
  }

  /** What Koe said, written once: whole, or cut where its voice stopped (✂). @param {Turn} t @param {number | null} playedMs null: none played */
  #said(t, playedMs) {
    if (t.logged) return;
    t.logged = true;
    const next = this.#sounding === t || this.#pending === t;
    if (this.#sounding === t) this.#sounding = null;
    if (this.#pending === t) this.#pending = null;
    this.#queue = this.#queue.filter((x) => x !== t);
    let text = cleanSaid(t.said);
    // A turn heard whole is written whole (it has a stream: one that waited and was never heard isn't): her sound is rarely a whole number of ms,
    // so its share would cut the last word of a line heard in full.
    const share = !t.cut || t.whole || playedMs === null ? 1 : Math.min(1, playedMs / Math.max(1, t.bytes / (this.#rate / 500))); // 2 bytes a sample
    if (share < 1) {
      const end = Math.round(text.length * share);
      const space = text.lastIndexOf(' ', end);
      text = text.slice(0, space > 0 ? space : end).trim();
    }
    const cut = t.cut && !(t.stream ? t.whole : t.done); // one never heard: its words are whole once the provider ended it
    if (text && cut) text += '✂';
    if (text) this.#poke(); // she has finished saying it: the quiet spell runs from here
    // Notes pass on when her words for them were heard: the provider's burst, or sound begun, proves nothing, as sound at the microphone may cut her at once.
    // Those a sound or the user cut off are shown when their turn begins (#activity), so nothing here shows or asks for a cut one. A turn that
    // called a tool she speaks after is not her answer yet (real Gemini: "Checking your notes.", then a new turn 2.4 to 7.2 s later): its notes wait
    // for what she says after the answer, and are shown if the user speaks first.
    // A line that is only one of annai's own words to her (bare) is no answer (#passes): #settle asks once more.
    if (text && this.#passes(t, !cut) && this.#owed.sent.length) this.#passed();
    const v = this.c.voice;
    const aloud = Boolean(text && !cut && !t.cut && v?.on && (t.stalled || v.stuck)); // a turn the user stopped is never read aloud
    const voiced = Boolean(t.stream || aloud);
    const [modelId, wake] = [this.modelId, this.#wake]; // as they are now: a close clears the model before the write below runs
    if (text) this.#write(async () => {
      const rec = (await this.c.llm.config()).models[modelId ?? ''];
      const by = rec ? { name: modelOf(rec).name, first: null, tried: false } : null;
      return { type: 'out.speak', actor: 'shiori', data: { id: newId('s'), wake, live: true, by, ...(voiced ? { voice: true } : {}), ...(cut ? { cut: true } : {}) }, texts: [['text', text]] };
    });
    if (aloud) v?.say(text).catch(() => {});
    if (next) this.#next();
    this.#heardOut();
    this.#idle();
    this.#changed();
  }

  /**
   * What the user said, written once its words are known: as Koe answers, or its turn ends (dismissed: unanswered); later
   * words are added (heard.text). Of a turn that went in again and is not answered yet, fewer words than its line holds are its first ones only, and don't take
   * the line's place: the session may go before the rest. @param {boolean} dismissed @param {Hearing | null} [h] the turn's, the latest if not given @returns {Promise<unknown>}
   */
  #flushHeard(dismissed, h = this.#hear) {
    const text = h ? cleanSaid(h.text) : '';
    if (!h || !text || text === h.logged || (!h.answered && text.length < (h.logged?.length ?? 0))) return this.#chain;
    const first = h.logged === null;
    h.logged = text;
    const modelId = this.modelId; // as it is now: a close clears it before the write below runs
    return this.#write(async () => {
      if (!first) {
        // By the model's name, as her line names it (the Trace's "written down by").
        const rec = (await this.c.llm.config()).models[modelId ?? ''];
        return { type: 'heard.text', actor: 'system', data: { of: h.id, wake: this.#wake, text, by: rec ? modelOf(rec).name : null } };
      }
      const clip = await this.#clip(h);
      // A word or two plainly in a language the user doesn't speak is Gemini mishearing a short reply ("¿Qué?" for "What?"): flagged, never a change of language.
      const stray = this.#languages ? strayLanguage(text, this.#languages) : '';
      return { type: 'heard', actor: 'user', blobs: clip.blobs, data: { id: h.id, wake: this.#wake, at: h.at, ms: h.ms, source: 'live', text, ...(dismissed ? { dismissed: true, gate: 'chatter', ...(h.own ? { ownLevel: true } : {}) } : {}), ...(stray ? { strayLanguage: stray } : {}), ...clip.data } };
    });
  }

  /**
   * Writes in order; an entry may be worked out first. Nobody waits on it: one refused is told (Agent.notSaved), unless it is for the Trace alone (quiet: the
   * turn's and the reply's numbers, a silent session: annai's own record). @param {any} ev @param {boolean} [quiet] @returns {Promise<unknown>}
   */
  #write(ev, quiet = false) {
    const scope = this.#scope;
    this.#chain = this.#chain.then(async () => this.c.koe.log(typeof ev === 'function' ? await ev() : ev, { scope })).catch((e) => (quiet ? console.warn(/* en */ 'a live line was not written', e) : this.c.koe.notSaved(e)));
    return this.#chain;
  }

  /** A turn's sound as it ends, words or none, to a plugin that asked ('heard-clips': Detailed trace). @param {Hearing | null} h */
  #tell(h) {
    if (h?.pcm.length && this.c.voice?.tapped) void this.c.voice.tell({ id: h.id, pcm: joinPcm(h.pcm), rate: this.#inRate });
  }

  /** With "keep voice clips" (§10.2), what was said, as any heard sound is kept. @param {Hearing} h */
  #clip(h) {
    const pcm = joinPcm(h.pcm);
    return pcm.length && this.c.voice ? this.c.voice.keep({ id: h.id, pcm, rate: this.#inRate }) : { data: {}, blobs: [] };
  }

  /**
   * A tool call, answered at once (decision 10) as Koe's own, what was heard written first, its result escaped as a text
   * Koe's is. @param {LiveSession} s @param {Turn} t @param {{ id: string, name: string, input: any }} e
   * @param {{ text: string | null } | null} due the wait as it was as the call came, which a call may end (#answers)
   */
  async #tool(s, t, e, due) {
    // What a card answers: the notes in flight as the call came, not one that goes in while it runs (an urgent reminder); none in a cut turn's call, which was
    // on its way before them (they go in only between her turns, #idle, or after a cut of each one, #now): a turn begun before the notes went in passes none.
    const flight = t.cut ? [] : [...this.#owed.sent];
    const asked = t.before ? [] : this.#notes.filter((n) => this.#has(n) && n.theirs); // what it does when done: theirs, all she has as she makes it, and nothing that went in after its turn began
    const work = Object.assign(new AbortController(), { passed: t.cut }); // the tap that cut her turn may come before its call does (a slow link, a pause inside it); their speech, an urgent note or a piece of annai's that cut it counts too
    t.tools = true;
    // Her already_told for the user's own words, said or typed (real Gemini, 2026-12-22: a question asked again, an okay after a note): the tool says there is no new note, she is told at once
    // and judges once more. What she then says, or doesn't, is her answer: nothing is asked after SILENT_S, where a second silence would close the session and rest the model. What waits goes in after that (#idle).
    // After a word of hers too, which has ended the wait: it was all they got ("Just a moment."; of the 7 such calls in every run kept to 2026-12-23, none came after an answer).
    // Not after a look-up: the wait for their question stands on through it, and her whole answer can come before the call.
    const wait = due ?? (t.more ? null : t.due);
    const noNote = e.name === 'already_told' && !t.before // before: her call is for what came before their words
      && (wait?.text === null || asked.some((n) => n.text && wait?.text?.includes(n.text))); // the wait it came in was for their turn, or their line: never one for a note, which is a wait of its own
    const silent = SILENT.includes(e.name);
    // "Let me check.", or there is no new note: her answer is what she says next, so nothing of theirs is answered yet (a typed line's wait ends at the call), and no word of this turn answers ("Just a moment.", written before the call or after it).
    if (!silent || noNote) {
      for (const n of this.#notes) n.answered = false;
      t.goesOn = true;
    }
    if (!silent) Object.assign(work, { s }); // she looks something up in this session (#looksUp)
    t.calls++;
    this.#calls.push(work);
    try {
      await this.#answered(false, false);
      if (s !== this.#s) return; // gone while what was heard was written: no tool runs for a session that is over (Kokoro's lookup would show its sign again)
      // Always answered: the model waits for it.
      /* en */ const out = await this.c.koe.liveCall(noNote ? { ...e, input: { noNote } } : e, this.#wake, work.signal).catch((err) => ({ content: `Error: ${thrownWords(err)}`, isError: true }));
      if (DID.includes(e.name) && !out.isError) this.#notes = this.#notes.filter((n) => !asked.includes(n)); // done, wherever it is by now
      if (s !== this.#s) return; // gone while it ran: its answer is for no session, and what it does to this one's state is not for the next
      // A card or question annai showed passes Kokoro's notes on, and answers the user; one it refused does neither. Her already_told is her word that
      // the user has the note, which she may have said of another (real Gemini, 2026-11-12: she said note 1, and called it for note 2, lost): the
      // note is shown on a silent card, at worst something the user heard (the user's pick).
      if (REACH.includes(e.name) && !out.isError) {
        const those = this.#owed.sent.filter((w) => flight.includes(w)); // one that went in during the call is for the ask once more (#settle)
        if (e.name === 'already_told' && those.length) {
          this.c.left?.(those, true);
          this.#owed.sent = this.#owed.sent.filter((w) => !those.includes(w));
        }
        this.#passed(those);
      }
      if ((e.name === 'show' || e.name === 'ask') && !out.isError) {
        this.#answered(false); // a card or question answers what was heard
        if (this.#due?.strict && !t.before) this.#answer(undefined); // in a turn begun before the input, it answers nothing (#answers)
      } else if (e.name === 'tell_kokoro' && !out.isError) {
        this.#answered(false); // asking Kokoro about it answers the user too: they are in it
        this.#looksTold = null;
        if (this.#due?.more && !t.goesOn) this.#answer(undefined); // she passed on what her look-up was for and says nothing after it; in a turn with a look-up of its own she does
      }
      s.answer(e.id, e.name, theirs(out.content), { silent: silent && !noNote });
      if (noNote) {
        s.hush(); // her silence is an answer here, so it is no dead link
        this.#answer('');
      }
      if (this.#t === t) { // a turn whose call is answered is over once all made (#endNow); its turnComplete may never come
        // A call alone, answered silently, is all of her turn: it ends here, and what she says next is a turn of its own. The finally settles it with its own `first`;
        // the provider's end, when it comes, is swallowed (#endedEarly), and if it never does the 8-second rule still covers a note.
        if (silent && !t.bytes && !t.said) this.#endNow(t);
        else this.#endLater(t);
      }
      // What she says after the answer is due, as after any input (#silent, SILENT_S): nothing new goes in until it comes (#idle).
      if (!silent && this.state === 'open') {
        if (!this.#due) this.#answer('');
        if (this.#due) Object.assign(this.#due, { more: true, theirs: this.#due.theirs || !work.passed }); // one they tapped past holds annai's own, not theirs
      }
      // The user asked her to sleep, or Kokoro said so: it closes as the Stop does, once what she is saying has ended. Not where that turn was cut before its call came
      // (Gemini has no cancel): they are about to talk in it, or something else goes on.
      if (e.name === 'sleep' && !out.isError && !work.passed) this.closeSoon('sleep');
    } finally {
      t.calls--;
      takeOut(this.#calls, work);
      if (t.done && !t.calls) this.#settle(t);
      else if (!t.calls && t.made && t.endBy && this.#t === t) this.#endNow(t); // all made before its last answer
      this.#poke();
      this.#heardOut();
      this.#changed();
      this.#idle(); // what waited for the call goes in now
    }
  }

  /**
   * Her turn's calls are answered and all of it is made, or it is a call alone answered silently (all of it, with no sound or words): it ends now, in the same
   * tick, so nothing of the provider's comes between and what she says after (a call she speaks after) is a turn of its own; the provider's own end, when it comes,
   * is swallowed (#endedEarly). @param {Turn} t
   */
  #endNow(t) {
    clearTimeout(t.endBy);
    this.#endedEarly = t;
    this.#complete();
    this.#trail = null; // all made: words that come now are her next turn's
  }

  /**
   * Her turn's tool calls were answered, and its turnComplete may never come (16% of real tell_kokoro turns, 2026-11-12): it ends TURN_END_S past
   * her sound, counted from when it began, where the provider never says all of it is made (else #endNow); its sound plays out.
   * @param {Turn} t
   */
  #endLater(t) {
    clearTimeout(t.endBy);
    const began = t.soundAt || Date.now();
    t.endBy = setTimeout(() => {
      if (t.calls || this.#t !== t) return; // it ended, or the last call's answer sets this again
      this.#endedEarly = t;
      this.#complete();
      this.#changed();
    }, Math.max(0, t.bytes / (this.#rate / 500) - (Date.now() - began)) + TURN_END_S * this.#unit());
  }

  /**
   * The session is at rest: nothing of hers goes on or waits (#hers), the user isn't speaking, and no answer is due (what she says after a call included). That is the session's
   * own verdict that her answer is over: no provider says which input a reply answers, so it may not be the answer to what the session has (#notes), which it lets go; a close before it
   * hands a wake on, except where the Stop, her sleep, Start fresh or Erase let go of it, and the page out of view has it go in again (close).
   * t: her line a close finds heard whole, which doesn't count. @param {Turn | null} [t]
   */
  #rest(t = null) {
    return this.state === 'open' && !this.#hers(true, t) && !this.#input?.active && !this.#due;
  }

  /**
   * Between turns: what waits goes in, the ask once more among it; a session told to go (GoAway) reconnects first, once no answer is due
   * (it comes where it was asked), as what goes into it now would be answered there and lost; until then everything goes in as with no GoAway. One input at a time (spec §7.1): while a note for the user that went in is not passed on, or an
   * answer is due (to a text annai or the user put in, or to the user's spoken turn until she answers it, a tool call included), only the ask once
   * more goes in; and one note for the user at a time. So the first whole line of hers begun after it went in is its answer (#said). Nothing goes in while a part
   * of Halves waits for the session to listen (#placing, #go): what a close in the microphone's start would cut is not sent before it, and what it leaves is placed once.
   */
  #idle() {
    this.#sleepy();
    if (this.#rest()) this.#settled();
    // An urgent answer first, and what she says after a call (its 8 s run in #silent): what waits goes in after it.
    // A look-up they tapped past holds nothing of theirs here (interrupt); what annai says by itself waits below, for it and for what she says of it.
    if (this.#hers(true, null, this.#calls.some((c) => !c.passed)) || this.#input?.active || this.#urgent || !this.#s || this.#closing || this.#due?.theirs) return;
    // At a rest it moves first; with an answer due nothing waits for the move. Under sound that never stops (music, talk radio) an answer is due at every turn's end, so no
    // rest comes and it stays where it is: Kokoro's sleep closes it there (#sleepy), and Gemini's own close comes back as a drop does (#closed).
    if (this.#rotate && this.#rest() && !this.#hearFirst) return void this.#move('goaway'); // nor in the floor a tap gives them: their first word would meet no session
    if (this.#placing.size) return; // a part of Halves waits for the session to listen: what goes in goes in after it (#go), once
    const o = this.#owed;
    const free = !o.sent.length && !(this.#due && !this.#due.tools && !this.#due.more);
    const first = free && !this.#hearFirst; // after a tap the user has the floor first: nothing waiting goes in until #heardFirst
    const waits = first ? this.#notes.filter((n) => !this.#has(n)) : [];
    // Once a session was lost, an urgent one goes first, alone, as it had; what waited with none lost goes in as one text.
    const urgent = [o.waiting[0], ...waits].some((n) => n?.s) && [o.waiting[0], ...waits.map((n) => n.wake)].find((w) => w?.urgent || w?.mode === 'immediate');
    if (!urgent) { // then theirs, in the order they came: what they said, all that waits as one turn at its first's place, or their lines, as one text; the rest after her answers
      const theirs = waits.filter((n) => n.theirs);
      if (theirs[0]?.hear) return this.#sayAgain();
      const spoken = theirs.findIndex((n) => n.hear);
      if (theirs.length) return this.#line(theirs.slice(0, spoken < 0 ? undefined : spoken));
    }
    if (this.#tools || this.#due?.more) return; // only a look-up they tapped past gets this far
    const kept = first ? o.waiting.slice(0, 1).filter((w) => !urgent || w === urgent) : [];
    const notes = waits.filter((n) => !urgent || n.wake === urgent);
    const cue = o.cue ? [CUE] : [];
    const text = [...notes.map((n) => n.text), ...kept.map((w) => w.line ?? wrapNote(String(w.note ?? ''), this.c.nonce, { forUser: w.forUser })), ...cue];
    if (!text.length) return;
    const told = [...notes.filter((n) => n.told).map((n) => n.text), ...kept.flatMap((w) => (w.line ? [w.line] : [])), ...cue];
    o.cue = false;
    if (kept.length) this.#went(o.waiting.splice(0, 1));
    for (const n of notes) n.s = this.#s;
    this.#text(text.join('\n'), undefined, false, told);
    if (cue.length && this.#due) this.#due.cue = true; // its silence has annai say them (#silent)
    // Nobody is in a session a note or a trigger opened: sound at the microphone until she has said it is music, which would cut her.
    if (this.#brief) {
      const mark = (this.#urgent = { sent: Date.now(), spoke: false, timer: null, idle: true });
      this.#capped(mark, mark.sent + URGENT_S * this.#unit());
      this.#changed();
    }
  }

  /**
   * The one place the stretch's note (Kokoro's sleep) is decided (the drive-test design, "Sound that never stops"). Nothing once the stretch
   * is over. Else it goes in on the urgent path, so the next turn of the music can't cut her sleep call; never owed. Her own turn, a tool
   * call or an urgent note goes first. A user turn going on, or awaiting her verdict, may be the user talking to her: it waits for that
   * verdict, at most STRETCH_WAIT_MS after that turn ends, and once more past that bound; then nothing holds it (that turn is cut).
   * Dismissed, it goes in at once.
   */
  #sleepy() {
    const n = this.#late;
    if (!n) return;
    clearTimeout(n.timer);
    if (n.of !== this.#stretch || this.state !== 'open') return void (this.#late = null);
    // Each calls #idle as it ends. A session told to go (GoAway) takes it where it is: it moves only at a rest (#idle), and a move under way is #hers.
    if (this.#hers() || this.#urgent || this.#closing || this.#due?.more || this.#owed.sent.length) return; // one input at a time (#idle)
    const going = Boolean(this.#input?.active);
    const due = this.#due?.text === null;
    if (going && !n.by) return; // its end sets the bound (#activity)
    n.by ||= due ? this.#endedAt + STRETCH_WAIT_MS : Date.now();
    // At the bound, a user turn going on is never cut, nor one ended since pre-empted: it gets its own wait for her verdict, once. One
    // the cap's end began at once is the same sound (steady music), not the user beginning: none.
    if ((going || due) && Date.now() >= n.by && !n.more && !this.#afterCap) {
      n.more = true;
      n.by = going ? 0 : this.#endedAt + STRETCH_WAIT_MS;
      return this.#sleepy();
    }
    if ((going || due) && Date.now() < n.by) return void (n.timer = setTimeout(() => this.#sleepy(), n.by - Date.now()));
    this.#late = null;
    this.#stretch = null; // its note is in: a later stretch may wake Kokoro again
    this.#now(n.text, 'note').catch(() => {});
  }

  /** A new connection in place of the one in use, at once; none, and it ends. @param {string} why */
  async #move(why) {
    const gen = this.#gen;
    if (!(await this.#reconnect(why))) this.#gone(false, gen);
  }

  /** A new session, the conversation going on, and what waits goes in (#idle); the old one is closed first. @param {string} why @returns {Promise<boolean>} */
  async #reconnect(why) {
    const gen = this.#gen;
    this.#rotate = false;
    const old = this.#ends();
    // The left connection's turn goes with it, as at a close (#closed), and its mark (before) with it: what the next one says is a turn of its own, which answers an input still
    // due (spec §10.8, what no rule on the page can reach). One cut off was stopped at its cut already; one still being made is cut where it was heard.
    if (this.#t) this.#stop(this.#t, true);
    this.#t = null;
    old?.close(why); // no kind: never read as a drop (#closed)
    const s = await this.#connect(/** @type {string} */ (this.modelId), why, gen).catch(() => null);
    if (gen !== this.#gen) {
      s?.close('closed');
      return false;
    }
    this.#poke();
    this.#changed();
    this.#again(); // still in flight: nothing cut in on it meanwhile (#cutIn)
    this.#idle();
    return Boolean(s);
  }

  /**
   * The session in use is over (a drop, a move, a close). No answer is due from it, and what it had waits again as before she began on it (#has: no session has it). A turn they are speaking goes on: its words so far are cut (✂) where no
   * session comes to hear it again (#sayAgain). @param {boolean} [saysOn] all of her answer had arrived, and she says it to its end first (#closed) @returns {LiveSession | null} it
   */
  #ends(saysOn = false) {
    const s = this.#s;
    this.#answer(undefined);
    this.#s = null;
    if (!saysOn) for (const n of this.#notes) n.answered = false;
    if (this.#speaking) cutOff(this.#speaking);
    return s;
  }

  /**
   * What they said and she hasn't begun on goes in as one turn, from its first word: she hears a question a pause cut in two whole, with a "hello?" after it. The sound of each ends with the pause that ended it (0.7 s, or the 0.2 s of it that goes up: LiveInput) and begins with what
   * the microphone kept before it (0.4 s), so the two stay apart. One still being spoken goes on from there; else it ends there, and its answer is due. What of their ended turns' words isn't written is written first (✂ too, #ends), so a
   * drop loses none of those; the new ones correct that line.
   * @param {{ playedMs?: number }} [cut] how far her voice got, where the turn being spoken cut her (#activity)
   */
  #sayAgain(cut = {}) {
    const s = /** @type {LiveSession} */ (this.#s);
    const going = this.#speaking;
    const waits = this.#notes.filter((n) => n.hear && !this.#has(n));
    for (const n of waits) n.s = s;
    const said = [...waits.flatMap((n) => n.hear ?? []), ...(going ? [going] : [])];
    const h = (this.#hear = going ?? said.find((x) => x.logged !== null) ?? said[said.length - 1]); // on the line of the first already written, so the talk shows their words once
    if (!going) { // one still being spoken is written as any is, once she answers it or lets it pass
      h.text = said.filter((x) => x === h || x.logged === null).map((x) => (x === h && (h.logged?.length ?? 0) > x.text.length ? h.logged : x.text)).filter(Boolean).join(' '); // what isn't written, on h's line beside what it holds
      for (const x of said) if (x !== h) x.text = ''; // moved, not copied: the next drop would write them alone over the line
      this.#flushHeard(false);
    }
    Object.assign(h, { text: '', answered: false, dismissed: false, waits: false });
    s.activity('start', cut);
    for (const x of said.flatMap((n) => n.pcm)) s.audio(new Uint8Array(x.buffer));
    if (going) return;
    s.activity('end', {});
    this.#stopped = false; // the next input: she says what she makes for it
    this.#answer(null);
  }

  /**
   * A close annai didn't ask for. It cuts only what has not arrived: a turn of hers still being made is cut where it was heard, kept, marked ✂; one all made ends as any does, and
   * what she is saying, or has waiting to be said, she says to its end, as with no drop. Only then is the drop taken up: it connects again once per drop (the line she has just said in
   * the conversation it is given), after a wait that doubles with each drop, for up to three drops in a row with no turn between, and what waits goes in (#notes: what she hasn't answered whole, as it went in, and what came meanwhile); a try
   * that fails, or a fourth drop, ends it: Halves goes on without it.
   * @param {LiveSession} s @param {{ kind: string | null }} c @param {string} why
   */
  async #closed(s, { kind }, why) {
    if (s !== this.#s || !kind) return;
    const gen = this.#gen;
    const mark = this.#urgent;
    const t = this.#t;
    this.#lost = !t || (!t.cut && Boolean(t.made || this.#whole(t))); // with a provider that never says all made, all played is (#whole)
    const cut = Boolean(t?.spoken && !t.cut && !this.#lost);
    this.#ends(this.#lost);
    if (t && this.#lost) this.#endNow(t);
    else if (t) this.#stop(t, true);
    this.#t = null;
    while (this.#sounding || this.#pending || this.#queue.length) await this.#change();
    this.#lost = false;
    if (gen !== this.#gen) return;
    this.#moveOn(); // what she has said on to its end, or what came since cut, is answered, as with the link up
    this.#unmark(mark); // the connection that was to answer it is gone; one that came since waits for the next
    const n = ++this.#tries;
    const link = kind !== 'auth' && kind !== 'region' && kind !== 'not-found'; // else the provider's own close
    if (link && n <= 3) {
      await new Promise((r) => setTimeout(r, (250 * 2 ** (n - 1) * (this.c.secondMs ?? 1000)) / 1000));
      // An open still waiting for annai's voice (#connect) ends first: it sets the model to ask for.
      await this.#opening;
      if (gen === this.#gen && (await this.#reconnect(why))) return;
    }
    // A card (#gone) comes whatever the close once its try, where one is made, has failed (a connected try returned above), but no "Tap to try again." after "not found": a refused key, or a country not served, ends a session that was up, and the line went into it.
    // Gemini closes an idle session with a 1008 whose words name no key and no limit, read as not found, 120 s after her last turn ended with nothing from annai since (live-idle-close.test.js), and "Tap to try again." would then come over nothing lost.
    if (gen === this.#gen && ['auth', 'rate', 'server', 'region'].includes(kind)) this.c.llm.bench?.bench(/** @type {string} */ (this.modelId), COOLDOWN_MS);
    this.#gone(cut, gen, kind !== 'not-found');
  }

  /** The user's words cut off as they spoke are kept, marked ✂; what they say next is a line of its own. */
  #cutHearing() {
    const h = this.#speaking;
    if (h) cutOff(h);
    this.#flushHeard(false);
    this.#tell(h);
    if (h) this.#hear = hearing();
  }

  /**
   * Only in its caller's generation: a close since did it all (a tap may have opened another). Two cards, each for what the page knows (the microphone, a line of theirs she hasn't answered whole, whether this model rests),
   * not for why the session ended (the close and Halves' hand-on go as ever); the one exception is a close read as "not found", which gives no "Tap to try again." (tap: false; Gemini's idle close is one,
   * with nothing lost). "Tap to try again." while the microphone is listening or starting and this model does not rest, so a tap asks for it again (the bench, which Halves' way reads too: a
   * rested model is left for Koe's next, and a tap there would stop an answer handed on): it opens unless a dead link or a refusal stops it (its own card
   * says so), today's spend is at its cap (the budget card says why) or a change in Settings meanwhile left no live model to open; else the line's card where the list (#notes) holds a line of theirs, as at the page's close (#away).
   * @param {boolean} cut @param {number} [gen] @param {boolean} [tap]
   */
  #gone(cut, gen = this.#gen, tap = true) {
    if (this.state === 'closed' || gen !== this.#gen) return;
    const rests = (this.c.llm.bench?.until(/** @type {string} */ (this.modelId)) ?? 0) > Date.now(); // before the close lets go of the model
    const heard = tap && !rests && Boolean(this.#input); // a card says so: what was said into it is not answered by Koe
    const sent = this.#notes.some((n) => n.theirs && !n.hear); // before the close lets go of it
    this.close('dropped');
    this.c.dropped(cut);
    if (heard) this.c.notice({ tone: 'warn', title: t`Koe's live voice was interrupted`, body: t`Tap to try again.` });
    else if (sent) this.unanswered(t`Koe's live voice was interrupted`);
  }

  /**
   * A card: a session ended for good with a line of theirs not answered whole (#gone, whatever ended it), or the page went with the line on its way in or unanswered (#away), or no session could come up for it while Koe stays live (a dead link keeps any from coming up, or a refused
   * open's next live model fails to open too: Halves #live). A provider's refusal at the open rests the model instead:
   * Koe's next model, or Koe · Chat, takes the line with no card, or with none left Halves says that Shiori answers. It claims nothing of her answer, which the page can't know: they send
   * it again if none comes (Kokoro's may, beside it). @param {string} title
   */
  unanswered(title) { this.c.notice({ tone: 'warn', title, body: t`If no answer comes, send your message again.` }); }

  /**
   * The page went out of view (close), or a line was sent with it already out (send): the line's card where a line of theirs is on its way in (#coming), waits to go in, or went in and she hasn't begun on it, and where what they said waits to go in. "Let me check" and the call it
   * comes with are no answer yet, nor what she says while it runs: her words after the call are, or SILENT_S of none, which ends the wait and has the session at rest (#silent). Nothing is kept for the card: it reads what the list holds.
   */
  #away() {
    if (this.#coming.size || this.#speaking?.waits || this.#notes.some((n) => n.theirs && !n.answered && (!n.hear || !this.#has(n)))) this.unanswered(t`Koe's live voice was interrupted`);
  }

  /**
   * Re-arms the quiet spell: no exchange (her sound, words or tool calls, text going in, a tap or typing) for that long closes it
   * (decision 12; sound going in alone, music, never holds it).
   */
  #poke() {
    clearTimeout(this.#quiet);
    this.#lapsed = false;
    if (this.state === 'open') this.#quiet = setTimeout(() => this.#quietEnd(), this.#brief ? this.#answerMs : this.#quietMs);
  }

  /**
   * The quiet spell ran out. Kokoro working on Koe's question isn't quiet: its answer is coming. Nor is her own turn, a tool call, or
   * a text turn's answer still owed (#due; #silent bounds that wait). Only the user's turn going on, or its answer, left: that turn
   * decides (#lapsed): her answer re-arms it, a dismissed turn closes it (#complete), looking here again. Else it closes. A turn of hers
   * cut off is no reason to stay: the provider's end of it may never come (a link gone dead with its socket up), and the close lets it go. Nor is
   * one still open whose end is overdue: TURN_END_S past where its sound ends, in real seconds (her sound plays in real time, whatever the page's second is), with no call
   * it waits on. Her sound plays from the later of its first chunk's arrival and her voice's start (playAt: her voice waits for her first word, or for annai's other
   * voice), so it ends no earlier than that plus its length; one queued behind another turn of hers (OpenAI's answer to a line typed while she talks) has not begun
   * to play, and is judged once it plays, after that turn's own end or stall. All made, only its end is missing: it ends as any does (#endNow), so what she said whole counts as said. Else it
   * is cut where it was heard, as a tap's stop cuts it, and her words written (✂) even if her voice was yet to start (#stop's shown, as a close does); unlike a tap, it tells the provider nothing. Not before: the provider holds a turn open until its sound
   * would have played out (pace 1, as Gemini does), a long line with no voice playing is quiet that long, and a pause inside a turn is no sign of a dead link
   * (9 of 234 real replies, 0.10 to 1.23 s).
   */
  #quietEnd() {
    clearTimeout(this.#quiet);
    const t = this.#t;
    if (t?.soundAt && !t.cut && !this.#tools && !this.#queue.includes(t) && Date.now() >= Math.max(t.soundAt, t.playAt ?? 0) + t.bytes / (this.#rate / 500) + TURN_END_S * 1000) {
      if (t.made) this.#endNow(t);
      else this.#stop(t, true);
    }
    if (this.#hers(false) || this.c.asked() || (this.#due && this.#due.text !== null)) return this.#poke();
    if (this.#input?.active || this.#due) {
      this.#lapsed = true;
      return undefined;
    }
    // A run the detector still holds (~250 ms before it is a turn, or let go as none): look again, never leave it with no timer.
    if (this.#input?.hearing) {
      this.#quiet = setTimeout(() => this.#quietEnd(), HELD_LOOK_MS);
      return undefined;
    }
    return this.close('quiet');
  }

  /**
   * A user turn that began after the quiet spell ran out was let go, and sound goes on: Kokoro is woken once a stretch with what that
   * turn's recognition made of it, and decides whether Koe sleeps; annai closes nothing on sound, it may be the user talking on. A turn
   * she answers wakes nobody (#poke clears the lapse). @param {Hearing} h
   */
  #stretched(h) {
    if (this.#stretch) return;
    this.#stretch = {};
    this.c.noisy?.(cleanSaid(h.text));
  }

  /**
   * Today's spend reached (Spend per day): none opens, and one open closes, with the budget card. A read the phone refuses can't show the spend is under a cap: the
   * settings' read tells whether one is set, the spend's (made only with one set) how much is spent. Refused, it stops live talk the way it stops Shiori's turn (#drain), with the same card (stoppedCard).
   * An error of a card's own is not a refused read: it surfaces at the open, and the usage check (#on) drops it. @returns {Promise<boolean>}
   */
  async #over() {
    let stop = null;
    try {
      const { spendPerDay } = (await this.c.budgets()) ?? {};
      stop = spendPerDay ? budgetStop({ budgets: { spendPerDay }, steps: 0, spent: await spentToday(this.c.store, Date.now(), this.c.timeZone()) }) : null;
    } catch (e) {
      this.c.notice(stoppedCard(e));
      return true;
    }
    if (stop) this.c.notice({ tone: 'warn', title: stop.title, body: stop.body });
    return Boolean(stop);
  }
}

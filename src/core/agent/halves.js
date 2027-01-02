import { Agent, GATHER, PAST_BUDGETS, annais, isTheirs, isForUser, lineOf, checkAsk, CAPS, capped, soundStuck, asWritten, inView, LABELS } from './loop.js';
import { TALK_TAG, KOE_TAG } from './log.js';
import { asksOrNotes, quote, cardText, escapeTags, newNonce, koeLine, asideLabel, saidWithout, noteText, wrapNote, theirs, conversationLines, sentWords, answerIn, inEnglish, ANNAI_NOTES } from './blocks.js';
import { linesOf, reaches } from './transcript.js';
import { NOT_TRANSCRIBED } from '../voice/resolve.js';
import { systemText, nowBlock, takeSnapshot } from './context.js';
import { ME, SYS_SETTINGS, newId } from '../scopes.js';
import { dueWords, isoInZone } from '../time.js';
import { storedTexts, inputText } from './log.js';
import { chatCandidates, koeWay, AllFailedError, whyWords, COOLDOWN_MS, linkFailed } from '../llm/fallback.js';
import { LiveKoe, SAID_WAIT_S } from '../koe/live.js';
import { ProviderError, explainPlain } from '../llm/contract.js';
import { t } from '../l10n.js';
import { StorageFullError, thrownWords } from '../errors.js';
import { KOKORO_PART, koeSystem } from '../koe/instructions.js';
import { koeTools, ALREADY_TOLD } from '../koe/tools.js';
import { compactView } from '../koe/context.js';
import { readAppSettings } from '../settings.js';
import { languageSettings, modelLanguages } from '../languages.js';
import { modelOf, saveKoeMode, KOE_CLASSIC, KOE_REALTIME } from '../llm/config.js';

/**
 * Shiori as two halves (the Koe and Kokoro design): Koe talks with the user at once, Kokoro thinks and works behind it. Halves runs
 * both as instances of the one loop and is what the app holds, with the Agent's surface. With no Koe model, everything goes to Kokoro.
 * @typedef {import('./loop.js').Wake} Wake
 * @typedef {import('./loop.js').TurnEnd} TurnEnd
 * @typedef {import('../llm/fallback.js').Why} Why
 * @typedef {'text' | 'live' | 'down' | 'off'} KoeState  text: Koe talks through the loop; live: in live sessions; down: Koe's list failed, and it rests; off: no Koe model
 * @typedef {'koe-up' | 'koe-down'} Told
 * @typedef {Told | 'live-open' | 'live-closed' | 'live-dropped'} Block
 * @typedef {'koe' | 'kokoro'} Side
 * @typedef {'tool' | 'gated:speak' | 'gated:ask' | 'card' | 'final-text' | 'kokoro-failed' | 'nothing-to-add' | 'stopped'} NoteWhy
 */

/** The events a half marks as its own while Shiori is two halves. */
const MARKED = new Set(['wake', 'tool.call', 'tool.result', 'error', 'out.speak', 'out.show', 'out.ask', 'note', 'model.turn', 'heard', 'turn.end']);
const BLOCKS = Object.freeze({
  'koe-down': /* en */ "Koe can't speak right now; talk to the user directly.",
  'koe-up': /* en */ 'Koe is speaking again.',
  'live-open': /* en */ 'A live voice session opened: Koe speaks natively, and its words reach you as [Koe said aloud].',
  'live-closed': /* en */ 'The live voice session closed.',
  'live-dropped': /* en */ 'The live voice session dropped: Koe goes on, through its next model if its live model rests.',
});
/** What Koe is told when it asks Kokoro after the user's Stop. */
export const STOP_HELD = /* en */ "Not sent: the user stopped Kokoro, and hasn't written or spoken since. Don't ask Kokoro again until they do; say you can't check that now.";
/**
 * annai's own fact in Kokoro's wake for reminders Koe is given to say (it says them at once, and she starts at once): she doesn't pass them on.
 * @param {import('./loop.js').Reminder[]} list
 */
const KOE_SAYING = (list) => /* en */ `Koe is saying these reminders to the user now: ${list.map((r) => quote(r.text)).join(', ')}. Don't pass them on.`;
/**
 * What an open live session is told of a line annai has just given the user (plan ahead, §6.2): its words, so Koe can answer about it without
 * reading the file, and that it is said (already_told, the live tool for "nothing to add", answers the text turn). @param {import('./loop.js').Reminder} r
 * @param {boolean} said whether annai said it aloud, else only showed it (sound not unlocked)
 */
/* en */ const lineTold = (r, said) => `annai has just ${said ? 'said this to the user itself' : 'shown this to the user itself, on a card'}, ${r.prepared ? `word for word, written ahead for ${JSON.stringify(String(r.prepared.title ?? ''))}` : `as its own line at the end of ${JSON.stringify(String(r.plan?.title ?? ''))}`}: ${JSON.stringify(r.text)}. It is ${said ? 'said' : 'shown'}: call already_told and say nothing more; if they ask about it, answer.`;
/** What it is told of annai's own card, whose question cut her: it is asked, so that she doesn't ask it too, and what answers it. @param {string} question */
/* en */ const askTold = (question) => `annai is asking the user this itself, on its own card with buttons: ${JSON.stringify(question)}. Only a tap on a button there says yes. It is asked: call already_told and say nothing more; never ask it yourself.`;
/** What it is told of a voice's Test that cut her: nothing of its words. The text is what ends her cut reply at Gemini (makeWay). */
/* en */ const TEST_TOLD = 'The user is trying out a voice in Settings, so your voice stopped: call already_told and say nothing more.';
/**
 * What a note of Kokoro's that comes with a card of hers ends with (#cards): without it Koe put up the card, or its question, a second time (Gemini 3.8 Live 6 of 8, 2026-12-23). A question
 * of Kokoro's (gated) is still Koe's: a chat Koe's ask is said aloud, a live one's is silent. Whether the card has the question's buttons is annai's to say (onCard): left to Koe ("put it
 * with ask only if the card has no buttons for it"), Live and Gemini's chat model put the same buttons up twice in 3 of 4; told, Live 0 of 8 and Gemini 1 of 8. Another note's line
 * speaks of the card alone, as her question may follow it: told "no ask", a chat Koe said the question with no buttons (Sonnet 5.6 3 of 4). @param {string} why @param {boolean} [buttons]
 */
/* en */ const cardUp = (why, buttons) => `The user sees the card above on their screen already, its buttons too.${why !== 'gated:ask' ? ' Only speak of it: no show or ask of the card again.' : `${buttons ? ' No show, no ask: its buttons put the question.' : ' No show. Put the question with ask.'} Say aloud what matters on the card, and the question.`}`;
/** Whether every answer of Kokoro's question (a gated ask's options) is a button on one of her cards. @param {{ choice: string[] }[]} cards @param {unknown} options */
const onCard = (cards, options) => Array.isArray(options) && options.length > 0 && cards.some((c) => options.every((o) => c.choice.includes(String(o).trim())));
/**
 * What Koe is asked when Kokoro's turn ends with a card that no note of hers came with: a card alone is silent, and in a car nobody sees it. One sentence about it, whatever they have said since the
 * card came up (a tap on one of its choices takes the card out instead, as annai knows that for certain: #koeLogged). It names no way out but for a question they have answered: with "if you
 * have just told them, call already_told", Koe (Gemini 3.5 Flash Lite) took it after a line about something else, and the card had no word (real Live and Gemini, 2026-12-23).
 * A chat Koe with a note unsaid is asked for it first, and says two sentences: any line of hers settles every note before it (not asked for, such a note was never said in 8 of 12 talks; asked
 * for, in 0 of 11: Gemini 3.5 Flash Lite, 2026-12-28). Koe · Live keeps the sentence about the card alone: a note is told, shown or let go there before the ask goes in (live.js #idle), and the
 * longer words put one card of 22 up again, with no word, the shorter none (Gemini 3.8 Live, 2026-12-28). @param {boolean} unsaid
 */
/* en */ const CARD_ASK = (unsaid) => `Tell the user aloud, in ${unsaid ? 'a' : 'one'} short sentence of your own, what matters on the card above, with its question if it asks one${unsaid ? ", and first any note above that you haven't told them yet" : ''}. If they have answered it, ask them nothing; if you have nothing to add then, call already_told.`;
/** How long Koe rests after its whole list failed, at least: its list's rest on the bench (by its role), so a call of Koe's meanwhile (a note of Kokoro's was queued, say) asks none of its models. */
export const KOE_REST_MS = 60_000;
const KOKORO_ONLY = ['personality', 'restart'];
/**
 * The longest Kokoro's turn for a typed line waits for Koe's first words to it, in seconds (real-fix2 item 1a): in 2026-11-10's real-model
 * runs Koe's first line came 2.0 s after a typed line at the median, within 3.0 s for 95% and within 3.5 s for 159 of 162 (Sonnet or Haiku
 * as Koe; the slowest 6.9 s), while Kokoro's turn started at 1.5 s (GATHER.quiet), before it, for 144 of 161.
 */
export const KOE_FIRST_S = 3.5;
/**
 * The longest Kokoro's turn waits for the answer a live Koe owes, in seconds: about twice the longest of 88 tellings, 20.7 s from "Let me check." (the median was 12.4; real Gemini 3.8 Live,
 * 2026-12-23). A look-up that never answers comes to it, and sound that never stops.
 */
export const KOE_TELLS_S = 40;
/**
 * The longest Kokoro's next request waits for Koe's word to a line he hasn't read, in seconds from the latest thing they typed, said or sent: as long as her own model's wait for its first
 * words with none set (spec §9.6). In 134 of 135 test talks her note stood there 1.0 to 5.9 s after the line, measured without her voice.
 */
export const KOE_WORD_S = 8;
/** Kokoro reviews the conversation it hasn't read once this much of it has gone by (plan decision 8). */
export const REVIEW_MS = 180_000;
const REVIEW = /* en */ "a review: 3 minutes or more of conversation since you last looked. If something heard was meant for Shiori and Koe missed it, or Koe said something wrong, tell Koe; otherwise sleep.";
/** What Kokoro's non-stop sound line starts with, to tell its turn. */
const NONSTOP_AT = "the live session's microphone has heard non-stop sound";
/** Non-stop sound in a live session (a user turn begins after the quiet spell ran out on one): Kokoro decides whether Koe sleeps. @param {string} heard */
/* en */ const NONSTOP = (heard) => `the live session's microphone has heard non-stop sound, with no exchange for a while${heard ? `; the speech recognition made of the last turn it let go: ${heard}` : ''}. If it is music, other people or noise and not the user talking to Shiori, tell Koe to go to sleep; otherwise do nothing.`;
/** A wake handed on after a close is answered by the voice mode then, not as it asked (`aloud` stays on the wake for routing). @param {Wake} w */
const inMode = (w) => (w.aloud ? { ...w, aloud: false } : w);
/** Why Koe's answer to what was heard wakes Kokoro. */
const ANSWERED = /* en */ 'Koe answered the user';
/** A wake for something Koe answers too, or has answered (a review can begin at a line she answers): Kokoro reads her answer to it first (#hold). @param {Wake} w */
const hers = (w) => isTheirs(w) || w.text === ANSWERED || w.text === REVIEW;
/** The conversation's lines, for the review. */
const LINES = ['msg.user', 'heard', 'out.speak', 'out.show', 'out.ask'];

/** The notes between the halves: written into the conversation, then handed over; the sender never waits. */
/** The key of Kokoro's card for a turn its models all failed. */
const KOKORO_CARD = 'model:kokoro';
/** The key of the card for both halves' models failing. */
const BOTH_CARD = 'model:both';
/** What the dock shows of a state: her look, the words under her and in the sign; a change of any is told. @param {import('./loop.js').State} s */
const shownKey = (s) => `${s.name}\n${s.label}\n${s.over ?? ''}\n${s.work ?? ''}`;

export class Channel {
  /**
   * @param {{ log: Record<Side, (ev: any) => Promise<any>>, deliver: Record<Side, (w: Wake) => boolean | void>, cut: Record<Side, () => void>, by?: Record<Side, () => any>, adds?: (from: Side, why: NoteWhy, call?: { name: string, input: any }) => string,
   *   skip?: (n: { from: Side, why: NoteWhy, wake?: string, forUser: string }) => string | null }} c
   *   deliver: false when the note went to another conversation than the open one (an immediate note then cuts nothing here);
   *   by: the model each half's call that is running was answered by, for the notes it sends; skip: a note that is nothing now, neither
   *   written nor handed over, and what its sender is told instead; adds: annai's own line for the half a note goes to, kept beside the note's words (data.up), as they are Kokoro's
   */
  constructor({ log, deliver, cut, by, skip, adds }) {
    this.log = log;
    this.deliver = deliver;
    this.cut = cut;
    this.by = by;
    this.skip = skip;
    this.adds = adds;
  }

  /**
   * append reaches the other half before its next model call, or starts its turn; immediate also cuts its call.
   * @param {Side} from @param {string} text @param {'append' | 'immediate'} mode @param {NoteWhy} why @param {string} [wake]
   * @param {{ name: string, input: any }} [call] the gated call of Kokoro's it stands for
   * @param {string} [forUser] Kokoro's exact words for the user (tell_koe's for_user)
   * @param {{ by?: any, deliver?: boolean }} [o] by: the model whose words it is, when not the sender's call running now (Kokoro's final text, after its turn);
   *   deliver: false, it is written only (data.quiet): the other half reads it with the conversation at its next call, and nothing wakes it, not
   *   the conversation opening again either (transcript.js owes no answer to it)
   * @returns {Promise<string>} 'sent', or what skip says
   */
  async send(from, text, mode, why, wake, call, forUser = '', o = {}) {
    const skipped = this.skip?.({ from, why, ...(wake ? { wake } : {}), forUser });
    if (skipped) return skipped;
    const to = from === 'koe' ? 'kokoro' : 'koe';
    const up = this.adds?.(from, why, call);
    // Which model wrote it, taken now: annai's own notes to a half name none.
    const by = ANNAI_NOTES.includes(why) ? null : o.by !== undefined ? o.by : this.by?.[from]() ?? null;
    const e = await this.log[from]({ type: 'note', actor: 'shiori', data: { id: newId('n'), from, mode, why, ...(wake ? { wake } : {}), by, ...(up ? { up } : {}), ...(o.deliver === false ? { quiet: true } : {}) }, texts: [['text', text], ...(forUser ? /** @type {[string, string][]} */ ([['forUser', forUser]]) : [])] });
    if (o.deliver === false) return 'sent';
    // The other half's "woke for": Koe never mentions Kokoro, so its says only that a note came. It keeps the conversation it was written in (scope).
    const here = this.deliver[to]({ kind: 'note', logged: true, from, note: text, mode, why, seq: e?.seq, by, ...(e?.scope ? { scope: e.scope } : {}), ...(wake ? { turn: wake } : {}), ...(call ? { call } : {}), ...(forUser ? { forUser } : {}), text: from === 'koe' ? /* en */ `Koe ${asksOrNotes(text)}: ${quote(text.length > 120 ? `${text.slice(0, 120)}…` : text)}` : /* en */ 'a note from Kokoro' });
    if (mode === 'immediate' && here !== false) this.cut[to](); // a note that stayed in its own conversation cuts nothing in the one open
    return 'sent';
  }
}

/** Koe's tell_kokoro, Kokoro's tell_koe. @param {Side} from @param {Channel} channel @param {() => string | null} [refuse] why not now @returns {import('./loop.js').LoopTool} */
export function channelTool(from, channel, refuse = () => null) {
  const koe = from === 'koe';
  const name = koe ? 'tell_kokoro' : 'tell_koe';
  return {
    name, pluginId: 'core', group: /* en */ 'Talk',
    description: koe
      ? /* en */ "Ask or tell Kokoro, your other half, who looks things up and works behind you: pass on what the user said as they said it, not your reading of it. It returns at once; Kokoro's answer comes as a note. mode immediate cuts Kokoro off mid-task: use it only when something really should be cut off."
      : /* en */ 'Tell Koe, who talks with the user, what to say or know: an answer, or a correction with the fact and its source. Koe says what it says, without changing what it claims. Of a booking, a note (and its for_user) names no field and says nothing of its status, unless it is cancelled: the user checks only what annai marks (the note read gives), each by what it is. It returns at once. mode immediate cuts Koe off mid-sentence: use it only when something really should be cut off, such as a wrong claim. It cuts off any earlier note of yours that Koe has not finished saying, begun or not, and that note may then never reach the user: put in this one whatever of it still matters. for_user: when you have an answer for the user, the exact words for them: annai shows them only if Koe never says the note.',
    input: { type: 'object', properties: { text: { type: 'string', minLength: 1 }, mode: { enum: ['append', 'immediate'] }, ...(koe ? {} : { for_user: { type: 'string' } }) }, required: ['text'] },
    run: async (/** @type {{ text: string, mode?: string, for_user?: string }} */ i, /** @type {any} */ call) => {
      const text = String(i.text ?? '').trim();
      const no = text ? refuse() : /* en */ `Error: ${name} needs the text to pass on.`;
      if (no) return { content: no, isError: true };
      return channel.send(from, text, i.mode === 'immediate' ? 'immediate' : 'append', 'tool', call.wake, undefined, koe ? '' : String(i.for_user ?? '').trim());
    },
  };
}

export class Halves {
  /** @type {KoeState} */
  koeState = 'off';
  #split = false;
  /** The note that Live rests has been said for this rest: until its list answers again. */
  #restSaid = false;
  /** Koe is back, but waits for Kokoro to be done with the voice: asked again then (#voiceFreed). */
  #later = false;
  /** What Kokoro was told last, in which conversation. @type {{ scope: string | null, state: Told }} */
  #told = { scope: null, state: 'koe-up' };
  /** The user's last input (typed, sent or heard; a tap that stopped her), and what it was: Kokoro waits for it to go quiet (GATHER). @type {{ at: number, kind: 'quiet' | 'photo' | 'tap' }} */
  #input = { at: 0, kind: 'quiet' };
  /** @type {Promise<unknown>} both halves' writes, one at a time */
  #lock = Promise.resolve();
  /** @type {Promise<unknown>} what the user typed and what woke Shiori, in order */
  #routing = Promise.resolve();
  #routes = 0;
  /** @type {Set<Promise<unknown>>} annai's own notes from Kokoro to Koe, being written: idle() waits for them */
  #sending = new Set();
  /** @type {string | null | undefined} the trip Koe has open; undefined: none yet */
  #koeTrip = undefined;
  /** Opening another conversation cut a turn of Kokoro's: its paused line is hers, not Koe's. */
  #kokoroCut = false;
  /** Heard words Kokoro hasn't woken for: Koe answering them wakes it. */
  #cue = false;
  /** The ids of Kokoro's turns woken for non-stop sound alone: their notes with no words for the user belong to that stretch (#ofStretch). @type {Set<string>} */
  #nonstop = new Set();
  /** Koe's reply asks Kokoro, so its question wakes Kokoro, not its answer (owed: unless the question fails). */
  #asking = false;
  #owed = false;
  /** A question of Koe's reached Kokoro, unanswered yet: someone waits for Kokoro. */
  #asked = false;
  /** Why Kokoro's list last failed, in plain words: what its models rest for. */
  #why = '';
  /** When the first line Kokoro hasn't read came; 0: none. */
  #unseen = 0;
  /** Whether Koe has said or shown anything since their newest line: a chat Koe's first words to it (#hold). */
  #koeSpoke = false;
  /** Kokoro told Koe something for the user that Koe hasn't passed on since. */
  #unsaid = false;
  /** Kokoro's notes with no words for the user that Koe never passed on: each goes to Koe once more, with the user's next words (§7.1). @type {Wake[]} */
  #retell = [];
  /**
   * Kokoro's cards of her turn now, on the screen while Koe talks, that no note has told Koe of yet: each's line, as a chat Koe reads it in its transcript, and its choices (onCard).
   * Her next note takes them along to a live Koe, which reads no transcript; with none by her turn's end, failed or not, annai asks Koe for a word about them, with voice on
   * (CARD_ASK). A tap on one of its choices takes a card out: it is answered. A turn that is cut (a Stop, another conversation, Start fresh) asks nothing.
   * @type {{ line: string, choice: string[] }[]}
   */
  #cards = [];
  #failTold = false;
  #nothingTold = false;
  /** Why each half's list last failed, while it is down (a failure only of models resting keeps the reason before). @type {{ koe: Why | null, kokoro: Why | null }} */
  #lost = { koe: null, kokoro: null };
  /** The card for both halves down was shown: once, until the user writes again or a half works again. */
  #bothTold = false;
  /**
   * The user stopped Kokoro (the sign's Stop), and Koe hasn't heard of it: Koe's notes start no Kokoro turn until the user writes
   * or speaks again, or Koe's model has seen "Kokoro was stopped" (the seq of that note; Infinity: not written yet). `noted`: that note was written
   * (only where stopKokoro writes it, never for a Stop with no Koe to tell) and stands while `on` does: a second Stop then writes no second one. A write the phone refuses clears it,
   * since Koe never heard the note: the next Stop or look writes it again.
   */
  #stopped = { on: false, seq: Infinity, noted: false };
  /** The user stopped Kokoro and hasn't written or spoken since: Koe's tell_kokoro is refused. */
  #stopHeld = false;
  /** A turn at the user's own level, let go, has cued Kokoro since the last exchange. */
  #ownCued = false;
  #lastHalves = '';
  /** The dock's state as it was told last (name and words): a change of Kokoro's, or of a live session's, tells the new one (#restate). */
  #lastState = '';
  /** The realtime model of Koe's pathway now, and whether voice was on when it was worked out. @type {string | null} */
  #liveId = null;
  #voiceWas = false;
  /** Koe's way now (the Live chip's switch): the mode chosen (else Classic's default), the list in use, and why Classic stands in. @type {import('../llm/fallback.js').KoeWay | null} */
  #way = null;
  /** How many re-asks of Koe's way (#reask) are queued or running: until they are done, it is still the one before. */
  #reasks = 0;
  /** A tap with voice off holds voice on for its exchange (tap), and is still being carried out. */
  #tapHeld = false;
  #tapStarting = 0;
  /** A refresh for when a resting realtime model can answer again, so the chosen Realtime comes back. @type {ReturnType<typeof setTimeout> | undefined} */
  #back;
  /** The page went with that refresh waiting: it asks again when the page is back. */
  #backAway = false;
  /** Realtime can talk, but waits for Classic to be done with the voice (one voice at a time): asked again then (#voiceFreed). */
  #koeLater = false;
  /** A refresh for writes under /llm/ is waiting to run: more writes meanwhile (a provider and its models) join it. */
  #llmChanged = false;
  #lastCard = { key: '', at: 0 };
  /** The open conversation's next reminder, for Koe's view (set by the app): its time in words (dueWords), and what it says; null: none; undefined: not known now. @type {(() => Promise<{ when: string, text: string } | null | undefined>) | null} */
  next = null;
  /** The settings read as annai starts: no turn runs before. @type {Promise<unknown>} */
  #ready;
  /** @type {Record<string, Set<(x: any) => void>>} */
  #on = { state: new Set(), event: new Set(), notice: new Set(), open: new Set(), halves: new Set(), clear: new Set(), saying: new Set(), went: new Set(), unsaved: new Set(), atWork: new Set() };
  /** The live session's state as 'atWork' was told it last: its other changes (each piece of her words) change nothing it reads (#liveChanged). */
  #liveWas = 'closed';

  /** @param {ConstructorParameters<typeof Agent>[0]} c what each half is made with: one voice, the talking half's (plan decision 17) */
  constructor(c) {
    this.nonce = newNonce();
    this.clock = c.now ?? Date.now;
    this.secondMs = c.secondMs ?? 1000;
    this.channel = new Channel({
      log: { koe: (ev) => this.koe.log(ev), kokoro: (ev) => this.kokoro.log(ev) },
      by: { koe: () => this.koe.by, kokoro: () => this.kokoro.by },
      deliver: {
        koe: (w) => {
          const cards = w.retold ? [] : this.#cards.splice(0); // an old note told again is not about a card of her turn now
          if (this.#elsewhere(w)) return false; // another conversation opened while it was written: it stays in its own
          // With them, the lines a live Koe reads (bare: Kokoro's words without them). buttons: her question's answers are on one of the cards, so annai never puts it up.
          const buttons = onCard(cards, w.call?.input?.options);
          if (cards.length) w = { ...w, bare: w.note, buttons, note: [...cards.map((c) => c.line), noteText(String(w.note), w.forUser), cardUp(String(w.why), buttons)].join('\n') };
          // Kokoro's note for a stretch of non-stop sound (its sleep) is Koe's alone, nothing the user is owed.
          const stretch = this.#ofStretch({ from: w.from, why: String(w.why ?? ''), wake: w.turn, forUser: w.forUser ?? '' });
          const owed = isForUser(w) && !stretch;
          if (owed && !w.retold && w.why !== 'card') this.#unsaid = true; // a card reached the user, whatever became of the word about it
          this.#koeOpen();
          // A route that fails (the session's open threw, by no cause known now: a refused read doesn't fail it; live.js #go took the note out of its list, and #now
          // never had it in one) shows Kokoro's words for the user, as Agent.wakeFailed shows a wake's reminders, then tells the failure: no later session gets the
          // note, so what is shown now is all that is left of it.
          if (this.koeState === 'live') this.#live(() => this.live.note(String(w.note), w.mode === 'immediate' ? 'immediate' : 'append', owed ? w : null, { stretch }), w).catch(async (e) => { if (owed) await this.#backstop([w]); await this.#gone(e); });
          else this.koe.enqueue(w);
        },
        kokoro: (w) => {
          if (w.from === 'koe' && (this.kokoro.toldAll || this.#stopped.on)) return;
          this.#asked ||= w.from === 'koe';
          this.#wakeKokoro(w);
        },
      },
      adds: (from, why, call) => (from === 'kokoro' && this.#cards.length ? cardUp(why, onCard(this.#cards, call?.input?.options)) : ''),
      // A live session's immediate note cuts Koe off itself.
      cut: { koe: () => { if (this.koeState !== 'live') this.koe.cutIn(); }, kokoro: () => this.kokoro.cutIn() },
      // Kokoro's note for a stretch of non-stop sound that is over (the user and Koe talked since, or the session closed): nothing, not a
      // sleep closing on the user, nor a new session that listens and says good night. Live checks it again where it would go in.
      skip: (n) => (this.#ofStretch(n) && !this.live.stretching ? /* en */ 'Koe has talked with the user or gone to sleep since; nothing more to do.' : null),
    });
    const serial = (/** @type {() => Promise<any>} */ fn) => this.#serial(fn);
    const ready = () => this.#ready;
    const page = newId('p'); // one page's mark on what both halves hold (Agent.hold)
    // The recap card's Try again, from either half: routed as the first tap was, and aloud again where a closed live session had taken that off (inMode).
    const askAgain = (/** @type {Wake} */ w) => this.wake({ ...w, aloud: true });
    this.kokoro = new Agent({
      ...c,
      half: {
        name: 'kokoro', tag: TALK_TAG, role: 'main', registryTools: true, logVoice: true, housekeeping: true, serial, page, askAgain,
        ready: (queue) => Promise.all([this.#ready, queue.some(hers) && this.live.written()]), // what a live Koe said last is written
        voice: () => !this.#works(),
        rules: () => (this.#split ? 'kokoro' : 'one'),
        system: (s) => systemText(s, this.#split ? s.edited?.kokoro ?? KOKORO_PART : ''),
        koe: () => (this.#split ? (this.#direct() ? 'direct' : this.#works() ? this.koeState : 'down') : null),
        hidden: async () => (this.#split ? [] : ['tell_koe']),
        // Its errors while Koe talks are set aside: Koe tells the user, and a card says what needs saying. Not where she tells the user herself: the line, with its Try again, stays.
        // A search card she gives while she tells the user herself is her answer to them, and says so (transcript.js): else the log can't tell it from the card annai shows beside Koe's words.
        mark: (type) => (type === 'grounded' && this.#direct() ? { direct: true } : this.#split && MARKED.has(type) ? { half: 'kokoro', ...(type === 'error' && this.#works() && !this.#direct() ? { aside: true } : {}) } : {}),
        logged: async (e, r) => {
          if (e.type === 'note' && e.data?.why === 'stopped') this.#stopped.seq = e.seq;
          // A line of the user's, whichever half wrote it (annai's card writes its answers through this one), or the recap they tap to hear: a Stop no longer holds.
          if (e.type === 'msg.user' || e.type === 'recap.asked' || (e.type === 'heard' && !e.data?.dismissed)) this.#stopped.on = this.#stopHeld = false;
          // From the turn's first wake line only: one it joins later (meanwhile) carries only what joined.
          const reasons = e.type === 'wake' && !e.data?.meanwhile ? e.data?.reasons ?? [] : [];
          if (reasons.length && reasons.every((/** @type {any} */ x) => x.kind === 'cue' && String(x.text).startsWith(NONSTOP_AT))) this.#nonstop.add(e.data.id);
          // Her own words or card out (voice off): they answer the line from here on, not only from her turn's end; a failure after them is a card, whatever was typed meanwhile.
          if (reaches(e) && this.#direct()) {
            this.#asked = false;
            this.#lineTold();
          } else if (e.type === 'out.show' && !e.data?.tune && this.#works()) this.#cards.push({ line: /** @type {string} */ (saidWithout(e, e.data)), choice: (e.data.card?.choice ?? []).map((/** @type {unknown} */ x) => String(x).trim()) });
          if (this.#split) await this.koe.observe(e, r);
        },
        // Anything that joins it (the user's words, a choice or a photo, Koe's question, a watch) makes it a turn of its own: its notes
        // are answers, never dropped as the stretch's.
        joined: (wakeId) => { this.#nonstop.delete(wakeId); },
        gate: (call) => this.#gate(call),
        failed: (why, e) => this.#down('kokoro', why, e) ?? this.#kokoroFailed(why, e),
        calling: () => {
          this.#nothingTold = false;
          this.#unseen = 0; // it reads every line so far
        },
        ended: (t) => this.#kokoroEnded(t),
        hushed: () => this.live.voiced,
        makeWay: (line) => this.makeWay(line),
        hold: (wakes, going) => this.#hold(wakes, going),
      },
    });
    this.koe = new Agent({
      ...c,
      half: {
        name: 'koe', tag: KOE_TAG, role: KOE_CLASSIC, registryTools: false, logVoice: false, housekeeping: false, listenLast: true, nonce: this.nonce, serial, ready, page, askAgain,
        voice: () => this.koeState === 'text',
        // annai's card, Kokoro's, with Koe on a chat model: who speaks into Koe's microphone, and when each line began; and each line, first.
        speech: (on, line) => {
          this.kokoro.confirmSpeech(on, Boolean(line));
          if (line) this.kokoro.confirmHeard(line);
        },
        card: (h) => this.kokoro.cardTakes(h),
        system: (s) => koeSystem(s),
        tail: (now) => this.#koeTail(now),
        sendRule: () => this.#koeRule(),
        mark: (type) => (type === 'msg.user' ? { split: true } : MARKED.has(type) ? { half: 'koe' } : {}),
        // After a restart Kokoro takes up what is owed, and tells Koe; Koe's open calls are answered quietly.
        restart: async () => {
          await this.kokoro.opening.catch(() => {});
          return !this.kokoro.owed && this.koeState !== 'live';
        },
        logged: async (e, r) => {
          await this.#koeLogged(e, r);
          this.kokoro.poke(); // it may be what his turn waits for (#hold)
        },
        replied: (names) => { this.#asking = names.includes('tell_kokoro'); },
        // A call that saw "Kokoro was stopped": what Koe asks from now on, it asks knowing.
        calling: (context) => { if (context && context.to >= this.#stopped.seq) this.#stopped.on = false; },
        hold: () => 0, // Koe answers at once (GATHER)
        kept: (scope) => this.kokoro.leftClosed(scope),
        // Koe waits for no note where Kokoro tells the user herself. A wait for nothing passed on goes on as ever.
        gate: async ({ name }) => (name === 'wait' && this.#direct() && !annais(this.koe.kinds) && (this.#asked || this.kokoro.toldAll) ? { content: /* en */ 'Kokoro tells the user itself.', endTurn: true } : null),
        paused: () => !this.#kokoroCut,
        // How Kokoro's last call ended (#down, #up): when it failed, Koe answers a line nothing can hear, with it as not transcribed (loop.js, the turn's standIn).
        kokoroDown: () => Boolean(this.#lost.kokoro),
        failed: (why, e, recaps) => {
          const both = this.#down('koe', why, e);
          return this.#koeFailed(e, recaps) && (both ?? true);
        },
        ended: (t) => {
          if (t.ok) this.#up('koe');
          if (t.ok && !t.cut && !this.koe.holdsNote) this.#unsaid = false; // two notes told in one line: the second still waited as that line was written (#koeLogged)
        },
        unsaid: (notes) => this.#backstop(notes),
        left: (notes, here) => this.#leftUnsaid(notes, here),
      },
    });
    this.kokoro.addLoopTools([channelTool('kokoro', this.channel, () => (this.#works() && !this.#direct() ? null : /* en */ 'Not sent: tell the user yourself, with speak, show or ask; what you said with those, they have.'))]);
    // Koe's quick tools are Shiori's own, by name: Kokoro's (timers, recall), else the plugins'.
    const find = (/** @type {string} */ name) => this.kokoro.loopTools().find((t) => t.name === name) ?? c.registry.entries('tool').find((e) => e.item?.name === name)?.item;
    this.koe.addLoopTools([...koeTools({ find, ws: c.ws }), channelTool('koe', this.channel, () => (this.#stopHeld ? STOP_HELD : null)), ALREADY_TOLD]);
    // Kokoro's failure card is its own: only its good turn takes it down, never Koe's. The card for both halves goes at either half's good turn.
    const own = (/** @type {Agent} */ a, /** @type {string} */ key) => (a === this.kokoro && key === 'model' ? KOKORO_CARD : key);
    for (const a of [this.kokoro, this.koe]) {
      a.on('event', (x) => this.#emit('event', x));
      a.on('unsaved', (x) => this.#emit('unsaved', x));
      a.on('notice', (n) => this.#notice(n.key ? { ...n, key: own(a, n.key) } : n));
      a.on('clear', (key) => {
        this.#emit('clear', own(a, key));
        if (key === 'model') this.#emit('clear', BOTH_CARD);
      });
      a.on('state', (s) => this.#stateOf(a, s));
    }
    this.kokoro.on('open', (x) => this.#emit('open', x));
    // Koe live: its sessions log as Koe, and only Halves opens and closes them.
    this.live = new LiveKoe({
      koe: this.koe, llm: c.llm, voice: c.voice ?? null, store: c.store, nonce: this.nonce,
      model: () => this.#liveId,
      setup: (goes) => this.#liveSetup(goes),
      held: () => this.#fresh?.held ?? null,
      voiceOut: () => this.#voiceOut(),
      saying: (words) => this.#emit('saying', words),
      visible: () => this.#visible(),
      release: () => { this.kokoro.release(); this.koe.release(); },
      notice: (n) => this.#notice(n),
      told: (state) => this.#block(state),
      dropped: (cut) => this.#dropped(cut),
      changed: () => this.#liveChanged(),
      back: () => this.#heardNow(this.#input.kind),
      budgets: async () => (await this.kokoro.settings()).budgets,
      timeZone: () => this.kokoro.timeZone(), secondMs: c.secondMs,
      // works: his turn on it runs, or waits for something else than her (#hold; they type, a photo is made, he tidies up), or each would wait for the other.
      asked: (works = false) => this.#asked && this.kokoro.busy && (!works || this.kokoro.turning || !this.live.owesAnswer), stands: () => this.#asked, looks: () => this.kokoro.untold, ws: c.ws,
      unsaid: (notes) => { this.#route(() => this.#backstop(notes), this.#gone); },
      owed: (notes) => this.#handOn(notes),
      spoke: () => this.#retold(),
      left: (notes, here) => this.#leftUnsaid(notes, here),
      noisy: (heard) => this.#wakeKokoro({ kind: 'cue', text: NONSTOP(heard), logged: true, input: true }),
      heard: (line) => this.kokoro.confirmHeard(line),
      // A turn's end is a line said; its start, a line heard whose words come later.
      speech: (on, line) => {
        this.kokoro.confirmSpeech(on, !on);
        if (line) this.kokoro.confirmHeard(line);
      },
    });
    this.voice?.onChange((_, first) => {
      if (this.voice?.stopNow) this.#stopMark++; // voice off for good (their Off, their microphone gone) ends a tap too
      if (!first) this.#reask();
    });
    this.voice?.onSound((stuck) => {
      if (stuck) return this.#notice(soundStuck());
      this.#lastCard = { key: '', at: 0 }; // sound getting stuck again soon is a new card
      return this.#emit('clear', 'sound');
    });
    // A change to the models, Koe's lists or its mode (Settings → Models, the voice chip) applies at once, not at the next voice change.
    // Writes that come together (a provider saved with its models) make one refresh, which reads them all.
    this.ws.onChange((/** @type {{ scope: string, path: string }} */ x) => {
      if (x.scope !== SYS_SETTINGS || !/^\/llm\/(roles\.json$|models\/|providers\/)/.test(x.path) || this.#llmChanged) return;
      this.#llmChanged = true;
      this.#reask(async () => {
        await new Promise((r) => setTimeout(r, 0)); // the rest of the writes' changes come in meanwhile
        this.#llmChanged = false;
      });
    });
    this.#lastState = shownKey(this.state);
    this.#ready = this.#refresh({ tell: false }).catch(() => {});
  }

  get store() { return this.kokoro.store; }
  get ws() { return this.kokoro.ws; }
  get llm() { return this.kokoro.llm; }
  get registry() { return this.kokoro.registry; }
  get voice() { return this.kokoro.voice; }
  get now() { return this.kokoro.now; }
  get get() { return this.kokoro.get; }
  get scope() { return this.kokoro.scope; }
  get trip() { return this.kokoro.trip; }
  get target() { return this.kokoro.target; }
  get transcript() { return this.kokoro.transcript; }
  /**
   * What the log owes the traveller in the open conversation (`scope`) as it stands (Transcript.owedReminders), by the half that has taken the most of it in: Koe says a reminder
   * while Kokoro still thinks, and his transcript has her line only once his call is over.
   */
  get owedReminders() { return (this.koe.scope === this.kokoro.scope && this.koe.readTo > this.kokoro.readTo ? this.koe : this.kokoro).transcript.owedReminders; }
  get opening() { return Promise.all([this.kokoro.opening, this.koe.opening]).then(() => {}); }
  /** The half that talks with the user now. */
  get talking() { return this.koeState === 'text' ? this.koe : this.kokoro; }
  /**
   * The dock's state: the talking half's, or a live session's, with Kokoro's work in the sign (State.work) while it works behind Koe, whatever Koe is
   * doing (Koe's own work first): one sign, one Stop for all of her. While Koe rests or waits for the user's turn, "Your turn" would say the opposite of
   * the sign (the user, 2026-11-16: "when kokoro is thinking and koe is ready, it currently says your turn. maybe that is confusing? maybe put thinking"):
   * her thinking look with a tap's words stand over it, Kokoro's `detail`, `sending` and `rate` with them; and Kokoro's own state where it waits for the
   * user (its card). `over` is Koe's own name beneath it (off a trip's screens the whole dock shows for Koe's states only: shell.js).
   * @returns {import('./loop.js').State}
   */
  get state() {
    const s = this.koeState === 'live' ? this.live.view : this.talking.state;
    if (!this.kokoroWorking) return s;
    const k = this.kokoro.state;
    const rests = s.name === 'sleeping' || (s.name === 'waiting' && s.wait === 'wait');
    if (k.name === 'waiting') return rests && s.name === 'sleeping' ? { ...k, over: s.name } : s; // Kokoro's card waits for the user: no work of hers to show
    // Busy before its own state says thinking (a turn gathering, wakes queued): Thinking….
    const kokoros = { work: k.work ?? t`Thinking…`, ...(k.detail ? { detail: k.detail } : {}), ...(k.sending ? { sending: k.sending } : {}), ...(k.rate ? { rate: k.rate } : {}) };
    if (rests) return { name: 'thinking', label: LABELS.thinking, ...kokoros, over: s.name };
    return s.work ? s : { ...s, ...kokoros };
  }
  /** A live session is open or opening, which opening another conversation would close (koeState 'live' only means the route can go live). */
  get sessionOpen() { return this.live.state !== 'closed'; }
  /** The dock's sign: never for a turn still stopping in the conversation being left. */
  get kokoroWorking() { return this.#works() && this.kokoro.busy && !this.kokoro.switching; }
  /**
   * Shiori is at work, whatever started it: either half runs (Agent.runs: a turn or housekeeping, or wakes wait; not a wake's budgets being checked or
   * a stopped line being written, which end with no state of hers), unless that half waits on her question's card, which has no time limit (a timed wait
   * counts); or a live session is open (it closes after its quiet spell, or its wait for an answer; Kokoro's wake for what Koe answered is queued as her
   * line is written, before that, so the close is no gap). Not the dock's sign (kokoroWorking). The keep-awake holds the screen on meanwhile (wake-lock.js;
   * the user's U272, 2026-12-06, a turn they started; held for any of her work, the user's U281 "As built"). 'atWork' is told at each
   * half's state change and at each change of the live session's
   * state, whether or not this changed.
   */
  get atWork() {
    return [this.kokoro, this.koe].some((a) => a.runs && !(a.state.name === 'waiting' && a.state.wait === 'ask')) || this.sessionOpen;
  }
  #visible() { return inView(); }
  /** Koe talks with the user: through the loop, or live. */
  #works() { return this.koeState === 'text' || this.koeState === 'live'; }
  /** Koe talks, with voice off. */
  #types() { return this.koeState === 'text' && !this.voice?.on; }
  /**
   * With voice off, Kokoro tells the user herself: her speak, show and ask run (the user, 2026-12-22). Through Koe as ever: a turn annai started (a reminder, an
   * arrival: Koe says it at once, and compares her note with it) until the user writes into it, and what Koe has waited for since before voice went off.
   */
  #direct() { return this.#types() && !this.koe.waiting && !annais(this.kokoro.kinds); }
  /** @type {Promise<unknown>[]} Kokoro's owed words being shown in the conversation left or started fresh from */
  #left = [];
  /** Start fresh, while it runs: held settles once it is done, and a live session opens only then. @type {{ held: Promise<void>, done: Promise<import('./loop.js').Fresh> } | null} */
  #fresh = null;

  /**
   * What Kokoro meant for the user in notes Koe's session never passed on, shown, never aloud, as #backstop shows it: in the conversation still open
   * (here: a tap or a sound cut her), or into the one a switch or Start fresh leaves, where a question is let go; or into their own, no longer open (#elsewhere).
   * @param {Wake[]} notes @param {boolean} [here]
   * @param {string} [scope] where they go, read as they come: a switch moves the open conversation while the first is being written, and each goes where it belongs
   */
  #leftUnsaid(notes, here = false, scope = this.kokoro.target ?? ME) {
    if (scope === (this.kokoro.target ?? ME)) this.#unsaid = false; // shown: passed on, as #backstop's
    const shown = (async () => {
      for (const w of notes) {
        try {
          if (w.kind !== 'note') await this.kokoro.remind(w.fallbacks ?? [], scope, { unsaid: true, silent: true });
          else if (here || w.why !== 'gated:ask') await this.#present(w, true, scope);
          else await this.#unshown(/* en */ "Kokoro's question wasn't shown: the conversation was left, or started fresh, before Koe asked it.", scope);
        } catch (e) {
          await this.#gone(e); // this one is gone, said; the next still shows
        }
      }
    })().finally(() => { this.#left = this.#left.filter((x) => x !== shown); });
    this.#left.push(shown);
  }
  get busy() { return this.#routes > 0 || this.#sending.size > 0 || this.kokoro.busy || this.koe.busy || this.live.busy; }
  /** @param {(() => { place?: string, activity?: string, passed?: Set<string> }) | null} fn */
  set sense(fn) { this.kokoro.sense = fn; this.koe.sense = fn; }
  get sense() { return this.kokoro.sense; }

  /** Koe's way, for the Live chip: the mode chosen, the list Koe runs on, and whether a live model exists. */
  get way() { return this.#way; }

  /** Settles once the first read of the settings is over, however it ends: Koe's way is known by then, unless that read failed. */
  get ready() { return this.#ready; }

  /** The Live chip's switch: Koe's live list or its chat list, kept with the lists; it applies at once. @param {import('../llm/config.js').KoeMode} mode */
  async chooseKoe(mode) {
    const saved = saveKoeMode(this.ws, mode);
    const settled = saved.catch(() => {}); // now, not when the queue reaches it: a refused write is no rejection nobody holds
    await this.#reask(() => settled); // from this tap on: a tap on Shiori while it is being kept waits for it
    await saved;
  }

  /** Whether Shiori is two halves: Koe's list in use holds a model (koeWay). */
  async split() {
    await this.#refresh();
    return this.#split;
  }

  /**
   * saying: a live Koe's words so far, while she speaks them; went: a trip opened on the user's choice on annai's card ({ trip });
   * unsaved: words typed in the box that no write kept, for the box again ({ words, error }: Agent's #unsaved); atWork: `atWork`, at each half's state
   * change and the live session's (it may be unchanged)
   * @param {'state' | 'event' | 'notice' | 'open' | 'halves' | 'clear' | 'saying' | 'went' | 'unsaved' | 'atWork'} kind @param {(x: any) => void} fn
   */
  on(kind, fn) {
    this.#on[kind].add(fn);
    return () => this.#on[kind].delete(fn);
  }

  /** @param {string} kind @param {any} x */
  #emit(kind, x) {
    for (const fn of this.#on[kind]) {
      try {
        fn(x);
      } catch (e) {
        console.warn(/* en */ 'a listener failed', e);
      }
    }
  }

  /** A card, once: both halves stopped by one budget say it once. @param {any} n */
  #notice(n) {
    const key = `${n.title}\n${n.body}`;
    if (this.#lastCard.key === key && Date.now() - this.#lastCard.at < 5000) return;
    this.#lastCard = { key, at: Date.now() };
    this.#emit('notice', n);
  }

  /** @param {Agent} half @param {any} s */
  #stateOf(half, s) {
    // Once what sent the state has run on: a Stop closes the microphone just after it.
    queueMicrotask(() => {
      this.#endTapHold();
      this.#voiceFreed();
    });
    if (half === this.koe) this.kokoro.poke(); // the user speaking to Koe holds Kokoro
    if (half === this.talking && this.koeState !== 'live') this.#emitState();
    if (half === this.kokoro) this.#emitHalves(); // the dock's words too, when Kokoro's own change them (#restate)
    this.#emit('atWork', this.atWork); // a turn starts or ends with a state (its first step's, the drain's rest), as her card does
    // Koe waits on a Kokoro with nothing to do: nothing to add (the wait is set up right after its state).
    if (half === this.koe && (s.name === 'waiting' || s.name === 'listening')) queueMicrotask(() => { if (this.koe.waiting && !this.kokoro.busy && this.koeState === 'text') this.#nothingToAdd(); });
  }

  /**
   * Koe's way is asked again once the half that kept the voice from it (#koeLater, #later) neither turns, voices nor listens on: at a turn's end, and where a
   * microphone closes with nothing said, which ends no turn. Each comes with a state (#stateOf).
   */
  #voiceFreed() {
    const free = (/** @type {Agent} */ a) => !a.turning && !a.voicing && !a.listensOn;
    if (!(this.#koeLater && free(this.koe)) && !(this.#later && free(this.kokoro))) return;
    this.#koeLater = this.#later = false; // at most one ask queued, however many states come before it runs
    this.#reask();
  }

  /** The dock's state, as it is now. */
  #emitState() {
    const s = this.state;
    this.#lastState = shownKey(s);
    this.#emit('state', s);
  }

  /** The dock's state, if it changed since it was told last: Kokoro starting or ending its work changes it with Koe's unchanged. */
  #restate() {
    if (shownKey(this.state) !== this.#lastState) this.#emitState();
  }

  /** The sign, and the chip's "Listening live" (a session's microphone is open) and the Live chip's switch; the dock's words with the sign. */
  #emitHalves() {
    this.#restate();
    const w = this.#way;
    const now = { koe: this.koeState, kokoroWorking: this.kokoroWorking, live: this.live.listening ? 'listening' : this.live.state === 'open' ? 'open' : null,
      way: w ? { mode: w.mode, live: w.live } : null };
    const key = JSON.stringify(now);
    if (key === this.#lastHalves) return;
    this.#lastHalves = key;
    this.#emit('halves', now);
  }

  /** A live session's state changed: the dock's (#restate: told when what it shows changed), and the chip's. */
  #liveChanged() {
    this.#endTapHold();
    this.kokoro.poke(); // the user speaking into it holds Kokoro, and an answer she owes them (#hold)
    this.#emitHalves();
    if (this.live.state === this.#liveWas) return;
    this.#liveWas = this.live.state;
    this.#emit('atWork', this.atWork); // opening, open or closed: not each piece of her words
  }

  /** A route that carried something for the user or Shiori failed, so it is gone: a card says so, with the error (Agent.notSaved). @param {unknown} e */
  #gone = (e) => this.notSaved(e);

  /** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  #serial(fn) {
    const run = this.#lock.then(fn);
    this.#lock = run.catch(() => {});
    return run;
  }

  /**
   * What the user typed and what woke Shiori, and what follows a change of Koe's way, in order. failed: what a route that fails says. The default is a console
   * line: a route that only reads Koe's way again writes nothing but annai's own record of it (Kokoro's block, written again by the next refresh), which nothing
   * waits behind. shown() is a default route too, though it carries notes: those waiting in a live session were written when sent, so a read refused as it opens
   * shows nothing, and they are said at the next session open. A route that carries something for the user or Shiori (what #backstop shows, Kokoro told to talk
   * directly, a tap) says it's gone (#gone).
   * @param {() => unknown} fn @param {(e: unknown) => unknown} [failed]
   */
  #route(fn, failed = (e) => console.warn(/* en */ 'routing failed', e)) {
    this.#routes++;
    this.#routing = this.#routing.then(fn).catch(failed).finally(() => { this.#routes--; });
    return this.#routing;
  }

  /**
   * Works Koe's way out again, in order, after what it comes from changed: the voice, the models and lists, a rest over. A tap meanwhile waits behind
   * it (tap). @param {() => unknown} [first] done before the reading
   */
  #reask(first = () => {}) {
    this.#reasks++;
    return this.#route(async () => {
      await first();
      await this.#refresh();
    }).finally(() => { this.#reasks--; });
  }

  /** Koe's state from the settings, the voice and Koe's rest; Kokoro is told when it changed. @param {{ tell?: boolean }} [o] */
  async #refresh({ tell = true } = {}) {
    await this.voice?.refresh().catch(() => {}); // read now
    await this.llm.ready; // a realtime model needs its protocol running
    const cfg = await this.llm.config();
    const voiceOn = Boolean(this.voice?.on);
    const until = (/** @type {string} */ id) => this.llm.bench?.until(id) ?? 0;
    const way = koeWay(cfg, { voiceOn, types: this.llm.types?.() ?? new Map(), until, now: Date.now() });
    this.#way = way;
    this.#split = way.split;
    // One voice at a time: a Classic turn going (speaking, listening, waiting) ends whole before Realtime takes over.
    this.#koeLater = way.path?.kind === 'live' && this.koeState === 'text' && (this.koe.turning || this.koe.voicing || this.koe.listensOn);
    const path = this.#koeLater ? { kind: /** @type {const} */ ('text') } : way.path;
    // The chosen Realtime resting: it is used again once a model of its list can answer. So is Koe once her list's own rest (#koeFailed) or a
    // Koe · Chat model's ends: nothing else may ask again meanwhile (a spoken line doesn't refresh).
    this.#stopBack();
    const ends = [...(way.why === 'resting' ? cfg.roles[KOE_REALTIME]?.models ?? [] : []), ...(cfg.roles[KOE_CLASSIC]?.models ?? []), KOE_CLASSIC].map(until);
    const back = Math.min(...ends.filter((t) => t > Date.now()));
    if (Number.isFinite(back)) {
      // At most setTimeout's 32-bit delay (a provider's Retry-After can say more): a longer rest arms again at each refresh.
      this.#back = setTimeout(() => { this.#back = undefined; this.#reask(); }, Math.min(back - Date.now() + 50, 2 ** 31 - 1));
      /** @type {any} */ (this.#back).unref?.();
    }
    // A text Koe whose list failed whole rests a while.
    const resting = path?.kind === 'text' && until(KOE_CLASSIC) > Date.now();
    /** @type {Told} */
    let told = resting || !path ? 'koe-down' : 'koe-up';
    // One voice at a time: Kokoro keeps it while a turn of hers or her microphone has it, then Koe takes over (#voiceFreed asks again).
    this.#later = told === 'koe-up' && this.koeState === 'down' && this.kokoro.voicing;
    if (this.#later) told = 'koe-down';
    const was = this.state.name;
    const koeWas = this.koeState;
    this.koeState = !this.#split ? 'off' : told === 'koe-down' ? 'down' : path?.kind === 'live' ? 'live' : 'text';
    if (this.koeState !== koeWas) this.kokoro.poke(); // a turn waiting for Koe's first words (#hold) looks again
    this.#liveId = path?.kind === 'live' && this.koeState === 'live' ? path.modelId : null;
    // The chosen Live rests after a failure and Koe · Chat answers, with the chip still Live: one short note as that begins, once per rest.
    if (way.path?.kind === 'live') this.#restSaid = false;
    else if (way.why === 'resting' && this.koeState === 'text' && !this.#restSaid) {
      this.#restSaid = true;
      this.#emit('notice', { title: t`Live is resting; Koe · Chat is answering`, toast: true });
    }
    // A live session closes when voice goes off, or Koe's pathway leaves its model: its microphone never stays open otherwise.
    const model = this.live.modelId;
    const voiceOff = this.#voiceWas && !voiceOn;
    // Its own model has left the list, or rests. An earlier one coming back from a rest closes nothing: a healthy session is kept, and the next session uses it.
    const leftUs = Boolean(model && model !== this.#liveId && (!cfg.roles[KOE_REALTIME]?.models?.includes(model) || until(model) > Date.now()));
    // One closed with Kokoro's notes waiting for the page lets go of them too (they are handed on).
    // A drive's end lets Koe's sentence end whole; the user's Off, an audio device gone, or another pathway, closes at once.
    if ((this.live.state !== 'closed' || this.live.owing) && (!this.#liveId || leftUs || voiceOff)) {
      if (voiceOff && !this.voice?.stopNow) this.live.closeSoon(/* en */ 'voice off');
      else this.live.close(voiceOn ? 'pathway' : /* en */ 'voice off');
    }
    // A session opened before any tap has no voice yet: given one while annai says a piece, it would stop it mid-sentence (release). She takes it as she next speaks (live.js #play), once annai is done.
    else if (voiceOn && (this.live.voiced || !this.voice?.speaker.speaking)) this.live.unmute();
    this.#voiceWas = voiceOn;
    if (this.state.name !== was) this.#emitState();
    // annai's own record, as #block's: refused, the next refresh writes it again (#tell), and it never fails the route
    if (this.#split && tell) await this.#tell(told).catch(() => {});
    this.#emitHalves();
  }

  /** Kokoro's block, when its state differs from what it was told last in this conversation. @param {Told} state */
  async #tell(state) {
    await this.kokoro.opening.catch(() => {});
    const scope = this.kokoro.scope;
    if (this.#told.scope !== scope) {
      const last = (await this.store.tx(['events'], 'readonly', (t) => t.listEvents(scope, { types: ['halves'], reverse: true, limit: 200 }))).find((e) => /^koe-/.test(e.data?.state));
      this.#told = { scope, state: last?.data?.state ?? 'koe-up' };
    }
    if (this.#told.state === state) return;
    const was = this.#told;
    this.#told = { scope, state }; // before the write, so a refresh meanwhile doesn't write it twice
    const owed = state !== 'koe-up' && this.#unsaid;
    if (owed) this.#unsaid = false;
    const unsaid = owed ? /* en */ " What you last told Koe didn't reach the user." : '';
    await this.kokoro.log({ type: 'halves', actor: 'system', data: { state }, texts: [['text', `${BLOCKS[state]}${unsaid}`]] }).catch((e) => {
      // refused: the next refresh writes it, with what it owed
      if (this.#told.scope === scope && this.#told.state === state) this.#told = was;
      this.#unsaid ||= owed;
      throw e;
    });
  }

  /**
   * A reminder being said finishes first (a session opening would cut it off, as a session lets go of the speech pipeline): one that
   * opens waits, at most SAID_WAIT_S in case the voice never ends. A tap stops it first. @returns {Promise<void> | null}
   */
  #voiceOut() {
    const speaker = this.voice?.speaker;
    if (!speaker?.speaking) return null;
    /** @type {any} */
    let timer;
    return Promise.race([speaker.quiet(), new Promise((/** @type {(v: void) => void} */ r) => { timer = setTimeout(r, SAID_WAIT_S * 1000); })]).finally(() => clearTimeout(timer));
  }

  /** One of Kokoro's instruction blocks: a live session opened, closed or dropped (messages, never its system text or tools). @param {Block} state */
  #block(state) {
    this.kokoro.log({ type: 'halves', actor: 'system', data: { state }, texts: [['text', BLOCKS[state]]] }).catch(() => {});
  }

  /** A Trace line for something of Kokoro's annai had nothing to show for: annai's own, so a refused one shows no card and never rejects, as #block. @param {string} message @param {string} [scope] */
  #unshown(message, scope) {
    return this.kokoro.log({ type: 'error', actor: 'system', data: { kind: 'unshown', message, quiet: true } }, { scope }).catch(() => {});
  }

  /**
   * A session may wait for a reminder being said: nothing else waits for that (a typed line is written at once). One that fails (a line or a wake on its
   * way to a live session) is gone, and says so (#gone; a wake's reminders are shown too: failed). @param {Promise<unknown>} p @param {(e: unknown) => unknown} [failed]
   */
  #alongside(p, failed = this.#gone) {
    const going = p.catch(failed);
    this.#sending.add(going);
    going.finally(() => this.#sending.delete(going));
  }

  /**
   * A live session's part (a message, a wake, a note) once Koe has the conversation open. When no session can open, Koe's
   * next model takes it; with none left, a card says so, and Kokoro talks directly at once, told so (with what it last told
   * Koe that didn't reach the user), the wake's reminders said by annai only if it can't; a session that closed
   * meanwhile leaves them to annai. A dead link rests nothing, so no next model is tried: their line then gets the card of a start that failed
   * (asking them to send it again) while Koe stays live. A close while the session connects, any but a tap, leaves what the session had not taken to this part at once, and hands no
   * copy of it on (live.js #go): this part places it, once (an urgent wake, an immediate note and a typed line wait for the session's open to end, its connection and then the
   * microphone, as before; a tap's close waits for it too). Start fresh is the exception for Kokoro's notes: the close shows them above the divider itself (live.js close), and #go finds
   * them gone. @param {() => Promise<boolean>} fn @param {Wake} w
   */
  async #live(fn, w) {
    await this.koe.opening.catch(() => {});
    if (this.#elsewhere(w)) return;
    if (await fn()) return;
    const failed = this.#liveId;
    let unmade = this.live.failed; // read before any wait: an open begun meanwhile (a tap, a note) starts it over (live.js #start)
    await this.#refresh();
    if (this.#elsewhere(w)) return;
    // That model rests now, and the next in Koe's list can take it: a note or a reminder doesn't lose its moment. (A typed line is written by the try.)
    if (this.koeState === 'live' && this.#liveId !== failed) {
      if (await fn()) return;
      unmade = this.live.failed;
      await this.#refresh(); // it may rest too: Koe · Chat or Kokoro takes it
      if (this.#elsewhere(w)) return; // after every wait: the one the second model's connection was
    }
    if (this.koeState === 'text') return this.koe.enqueue(w);
    if (this.koeState !== 'down') {
      if (w.kind === 'user' && unmade && this.koeState === 'live') this.live.unanswered(t`Koe's live voice couldn't start`); // the connection itself couldn't be made: not a close that won, not the spend
      // No session could take Kokoro's note for the user, and Koe stays live (today's spend reached or its read refused): annai shows it.
      if (isForUser(w)) await this.#backstop([w]);
      this.#annai(w); // in the open conversation, which is the wake's: #elsewhere has just asked
      return;
    }
    this.#notice({ tone: 'warn', title: t`Koe's live voice couldn't start`, body: t`Shiori answers you directly for now. The Trace says why, under Models; Koe tries again in a few minutes.` });
    if (w.aloud) this.#annai({ ...w, fallbacks: [] }); // the recap asked aloud, which Kokoro was never given: hers now, with the voice (its reminders, if any, go with the koe-down wake)
    this.#talkDirectly(w.fallbacks);
  }

  /**
   * A wake or a note of Kokoro's being placed (#live, #handOn, #backstop, Koe's delivery) whose conversation another has replaced while it waited (Koe's open, a refresh,
   * a session closed by the switch, the note's own write): it goes to no session and not to Koe, which would say it in the conversation opened (Halves.wake's own
   * check). A wake's reminders are shown in its own, Kokoro having the wake already (said, with voice on); one Kokoro never got (aloud: the recap) is Kokoro's to
   * write there. A note of Kokoro's (scope: where Channel.send wrote it) is shown in its own as a switch shows those it leaves (#leftUnsaid): its words for the
   * user on a silent card and an entry, a question let go with a Trace line; Kokoro is not woken there. A typed line (scope: its entry's) stays there as written, taken up when it is next opened. One naming no conversation is the open one's wherever it lands.
   * @param {Wake} w @returns {boolean} whether it was
   */
  #elsewhere(w) {
    if (!w.scope || w.scope === (this.kokoro.target ?? ME)) return false;
    if (w.kind === 'note') this.#leftUnsaid([w], false, w.scope);
    else this.#annai(w, w.scope);
    return true;
  }

  /**
   * What no live session takes of a wake is annai's: its reminders are shown (idle() waits for their entries), and one Kokoro was never given (aloud: the
   * recap) is hers to write and answer (in text while Koe stays live; aloud when Koe is down, as she then has the voice). @param {Wake} w @param {string} [scope] the conversation they belong to, when it isn't the open one
   */
  #annai(w, scope) {
    if (w.aloud) this.#alongside(this.kokoro.wake(w));
    else if (w.fallbacks?.length) this.#alongside(this.kokoro.remind(w.fallbacks, scope));
  }

  /**
   * A wake on its way to a live session failed before any hand-on (its open threw, by no cause known now: a refused read doesn't fail it; live.js #go took it out
   * of its list, so no later session gets it), or its route did (a read its refresh needs refused, wake()): its reminders are shown (Agent.wakeFailed); the recap
   * asked aloud, which has none and which Kokoro was never given, is hers now (#annai, as #live hands it on when no session takes it), and the failure is told.
   * @param {Wake} w @param {unknown} e
   */
  #liveFailed(w, e) {
    if (!w.aloud) return this.kokoro.wakeFailed(w, e);
    this.#annai(w);
    return this.#gone(e);
  }

  /**
   * Kokoro's notes for the user, and wakes with reminders, a live session closed on before Koe passed them on (a close, a drop it didn't come back from,
   * Koe moving to text), and wakes with no reminder that it had not yet told whole (the recap asked aloud, a watch with no reminder: live.js #notes): the text Koe owes them as
   * its own (§6.8); while Koe stays live with no session, or is down, annai shows them, and the recap is Kokoro's (#backstop). Never one #live
   * still waited for the session to take, and the session had not taken: the close leaves that one to #live (live.js #go), so one copy lands.
   * @param {Wake[]} notes
   */
  #handOn(notes) {
    if (!notes.length) return;
    this.#route(async () => {
      await this.#refresh();
      notes = notes.filter((w) => !this.#elsewhere(w)); // a wake or note of the conversation left, which annai shows there, as #live does after its waits
      if (this.koeState === 'text') for (const w of notes) this.koe.enqueue(inMode(w));
      else await this.#backstop(notes);
    }, this.#gone);
  }

  /**
   * A live session dropped and Koe didn't connect again (none tried after a refused key, "not found" as at Gemini's idle close, or no answer twice;
   * else its one try failed): Kokoro is told, and when Koe was cut off mid-sentence and is now on Classic (her live model resting for a provider's
   * refusal, or for no answer), Koe finishes the answer through the speech pipeline, or Kokoro does while Koe is down. After a link that fails (the
   * user's pick, 2026-11-30: it never rests the live model) or Gemini's idle close nothing rests: Koe stays live and the cut answer is left as heard (✂):
   * the next tap asks again.
   * @param {boolean} cut
   */
  #dropped(cut) {
    if (cut) this.#input.at = Date.now(); // the next Koe takes it up: his quiet, and her KOE_FIRST_S, count from here (#hold)
    this.#block('live-dropped');
    this.#route(async () => {
      await this.#refresh();
      if (!cut) return;
      if (this.koeState === 'text') this.koe.enqueue({ kind: 'cue', text: /* en */ 'the live session dropped while you were answering; finish briefly' });
      else if (this.koeState === 'down') this.#talkDirectly();
    }, cut ? this.#gone : undefined);
  }

  /** A live session's setup: Koe's live instructions and Shiori's personality; the conversation's last lines, the now block and the trip's view. @param {() => Set<string | number>} [goes] see #recent */
  async #liveSetup(goes) {
    const s = await takeSnapshot({ ws: this.ws, registry: this.registry, trip: this.koe.trip, personalityName: (await this.kokoro.settings()).personality, locale: this.voice?.locale });
    const { place, activity, passed } = this.sense?.() ?? {};
    const voice = this.voice?.on ? /* en */ 'on: you speak aloud in this live session' : /* en */ 'off: what you say shows as text';
    const tail = await this.#koeTail({ now: this.koe.now(), timeZone: this.koe.timeZone(), voice, online: this.koe.online(), reasons: [/* en */ 'a live session opened'], place, activity, passed });
    // The protocol's own language fields (Gemini Live's transcription hints, OpenAI's transcription language) get the setting; the words are in the instructions.
    const languages = languageSettings(await readAppSettings(this.ws), this.voice?.locale);
    // How she sounds, as in Classic: one stable line while the voice's style is set (the description's, or the user's own).
    const style = (await this.voice?.speakingStyle().catch(() => '')) ?? '';
    return { instructions: koeSystem(s, true) + (style ? /* en */ `\n\n# Voice\nYour speaking style: ${style}.` : ''), context: [await this.#recent(goes), tail].filter(Boolean).join('\n'), languages: modelLanguages(languages), known: languages };
  }

  /**
   * The conversation's last 40 lines, for a live session, each one fresh: annai's labels, every word quoted and escaped. Asked about a line 25 back, she knew it at once 6 of 6 times with 40, 1 of 6 with 12 (real Gemini 3.8 Live, 2026-12-22);
   * older ones she asks `recall` or Kokoro for, and the heading says so: without it, asked where the car was parked, she once said they had never told her (1 of 10 older things; with it none of 12, and what stands here was looked up no more often: 2 of 12, without it 4 of 9). Of what she heard between them and let pass, the last 5: a talk of 62 lines had one at most (21 made-up talks, 2026-12-22), and music's must not take the talk's place.
   * Of what annai said or showed itself (a piece, an item's end, a reminder, an answer of Kokoro's on a card) the last 5, beside the 40 too: a day's drive with thirty pieces would take thirty of them, and five are its last hour or more. One said before the forty began stays out, as what she let pass does: it would stand above them with the gap unmarked. Asked "What was that place?" right after a piece, she named it at once 6 of 6 times; without these lines she named the evening's restaurant 5 of 6 times; she said no piece again unasked (0 of 18; real Gemini 3.8 Live, 2026-12-25).
   * A line of annai's own says when it was said or shown, and that it is not now, as a line of theirs sent late does (sentWords); an answer of Kokoro's shown late says when she wrote it, as its card does. Read as said now,
   * "Leave in about 10 min" was told again 25 minutes later, the ferry gone: "in about ten minutes" or "now" in 4 of 6. With the time, "in ten minutes" in none of 32; 5 of the 32 still sounded as if the ferry could be caught, 3 of them
   * in Kokoro's words, whose log had the line with no time (real Gemini 3.8 Live, 2026-12-26; it has the entry's `at` since: transcript.js).
   * Only those since the last Start fresh: the session starts fresh too. None of those that go in once it is up (goesIn: a line's seq, a spoken turn's id): with their line here too, she answered it from here and passed over
   * the urgent note that went in before it, 7 of 7 times, or answered it twice (real Gemini 3.8 Live, 2026-12-22). goes gives those ids, asked once the lines are read, so a line sent meanwhile is one of them. @param {() => Set<string | number>} [goes]
   */
  async #recent(goes = () => new Set()) {
    const scope = this.koe.scope;
    const fresh = (await this.store.tx(['events'], 'readonly', (t) => t.listEvents(scope, { types: ['compaction'], reverse: true }))).find((e) => e.data?.mode === 'fresh');
    /** @type {any[]} */
    const events = [];
    let goesIn;
    let page;
    // Back a page at a time until there are 40 said lines: let-pass ones, a drive's radio among them, can fill page after page (read_trip reads so too, trip-tools.js).
    do {
      page = await this.store.tx(['events'], 'readonly', (t) => t.listEvents(scope, { types: [...LINES, 'reminder', 'heard.text'], reverse: true, limit: 120, before: events.at(-1)?.seq, after: fresh?.seq }));
      events.push(...page);
      goesIn = goes(); // the last read's answer is the one that counts
    } while (page.length === 120 && events.filter((e) => LINES.includes(e.type) && !e.data?.dismissed && !goesIn.has(e.seq) && !goesIn.has(e.data?.id)).length < 40);
    const all = (await conversationLines(this.store, events, { passed: true })).filter(({ e, d, text }) => text && !goesIn.has(e.seq) && !goesIn.has(d.id));
    const said = all.filter(({ e, d }) => e.type !== 'reminder' && !d.dismissed).slice(-40);
    const passed = all.filter(({ e, d }) => d.dismissed && e.seq > (said[0]?.e.seq ?? 0)).slice(-5);
    const own = all.filter(({ e }) => e.type === 'reminder' && (said.length < 40 || e.seq > said[0].e.seq)).slice(-5);
    const when = (/** @type {any} */ e, /** @type {any} */ d) => (e.type === 'reminder' ? /* en */ ` at ${dueWords(d.sent ?? d.at ?? isoInZone(e.ts, this.koe.timeZone()))}, not now` : ''); // an entry from before `at`: when it was written
    // A photo is not in a fresh session: the line says one came, and that Kokoro sees it.
    const lines = all.filter((l) => [...said, ...passed, ...own].includes(l)).map(({ e, d, text }) => (e.type === 'reminder' ? '' : sentWords(d)) + (e.type === 'msg.user' ? koeLine(d, text, { quoted: true, unseen: true })
      : `${e.type === 'heard' ? (d.dismissed ? asideLabel(d, 'koe') : /* en */ `[heard${inEnglish(text)}]`) : d.half === 'koe' ? /* en */ '[you said]' : e.type === 'out.show' || (e.type === 'reminder' && !d.aloud) ? /* en */ `[shown to the user${when(e, d)}]` : /* en */ `[said to the user${when(e, d)}]`} ${escapeTags(quote(text))}`));
    return lines.length ? /* en */ `The conversation so far, its last lines (what is not here, recall finds):\n${lines.join('\n')}` : '';
  }

  /**
   * What a half is getting, for its screen. Kokoro and a text Koe: their next request, from the code that builds it. A live Koe: setup goes once
   * and the provider holds the rest, so the setup kept, then the lines since, as annai wrote them down.
   * @param {'kokoro' | 'koe'} half
   * @returns {Promise<{ how: 'off' } | { how: 'request', one: boolean, system: string, tools: string[], lines: string[], tail: string } | { how: 'live', open: boolean, system: string, context: string, tools: string[], lines: string[] }>}
   */
  async sees(half) {
    await this.#ready;
    if (half === 'koe' && !this.#split) return { how: 'off' };
    if (half === 'koe' && this.koeState === 'live') {
      const set = await this.live.sees();
      return { how: 'live', open: set.after !== null, system: set.instructions, context: set.context, tools: set.tools, lines: set.after === null ? [] : await this.#linesSince(set.after, set.told, set.goesIn) };
    }
    if (half === 'koe') this.#koeOpen();
    const { messages, ...seen } = await (half === 'koe' ? this.koe : this.kokoro).sees();
    return { how: 'request', one: !this.#split, ...seen, lines: linesOf(messages) };
  }

  /**
   * What a live Koe has had since its setup, in Koe's labels: the log's lines, and the turns annai wrote to it that the log holds none of
   * (a reminder's), in the order they came; goesIn: lines from before it that went in as themselves (#recent). @param {number} after @param {{ ts: number, text: string }[]} told @param {Set<string | number>} [goesIn] @returns {Promise<string[]>}
   */
  async #linesSince(after, told, goesIn = new Set()) {
    const scope = this.koe.scope;
    const events = (await this.store.tx(['events'], 'readonly', (t) => t.listEvents(scope, { types: [...LINES, 'heard.text', 'note', 'tool.call', 'tool.result'], after: goesIn.size ? 0 : after })))
      .filter((e) => e.seq > after || goesIn.has(e.seq) || goesIn.has(e.data?.id) || goesIn.has(e.data?.of));
    const later = new Map(events.filter((e) => e.type === 'heard.text').map((e) => [e.data?.of, e.data?.text]));
    /** @type {{ ts: number, line: string }[]} */
    const lines = told.map((x) => ({ ts: x.ts, line: x.text }));
    for (const e of events) {
      const d = { ...e.data, ...(await storedTexts(this.store, e)) };
      const heard = String(later.get(d.id) ?? d.text ?? NOT_TRANSCRIBED);
      /* en */
      const line = e.type === 'msg.user' ? koeLine(d, String(d.text ?? ''))
        // The placeholder is annai's words, not the user's.
        : e.type === 'heard' ? `${d.dismissed ? asideLabel(d, 'koe') : '[heard]'} ${heard === NOT_TRANSCRIBED ? heard : theirs(heard)}`
          : e.type === 'note' && d.from === 'kokoro' ? wrapNote(String(d.text ?? ''), this.nonce, { forUser: String(d.forUser ?? ''), up: d.up })
            : e.type === 'tool.call' && d.half === 'koe' ? `[it calls] ${d.name} ${inputText(d)}`
              : e.type === 'tool.result' && d.half === 'koe' ? `[the result${d.ok === false ? ', an error' : ''}] ${theirs(String(d.content ?? ''))}`
                // Koe's own words are Koe's: "[said to the user]" is what Shiori said without it.
                : e.type.startsWith('out.') ? (d.half === 'koe' ? `[you said] ${escapeTags(quote(e.type === 'out.show' ? cardText(d.card) : e.type === 'out.ask' ? d.question : d.text))}` : escapeTags(saidWithout(e, d) ?? '')) : null;
      if (line) lines.push({ ts: e.ts, line: sentWords(d) + line });
    }
    return lines.sort((a, b) => a.ts - b.ts).map((x) => x.line);
  }

  #koeOpen() {
    if (this.#koeTrip === this.kokoro.target && this.koe.target === this.#koeTrip) return; // an open of Koe's that failed left it behind
    this.#koeTrip = this.kokoro.target;
    this.koe.open(this.kokoro.target).catch((e) => this.koe.notSaved(e)); // Koe isn't in the conversation the user is in: said (Kokoro's own open at start is a console line, main.js)
  }

  /** A Koe with a conversation open follows at once, so neither half writes into one being left. @param {string | null} trip @param {{ quiet?: boolean, moved?: boolean }} [o] */
  open(trip, o) {
    this.#stopped = { on: false, seq: Infinity, noted: false }; // a Stop belongs to the conversation it was in
    this.#stopHeld = false;
    this.#ownCued = false;
    if (trip !== this.kokoro.target) {
      this.#stopMark++; // a tap made before it ends with what it was made in
      this.#emit('clear', `silent:${this.kokoro.target}:recap`); // its Try again would show nothing here, the ask waiting in the trip left; the recap's own page asks again
      this.live.close('switch', { forget: true });
      this.#leftUnsaid(this.koe.takeOwed()); // Koe · Classic's, shown in the conversation left before Kokoro's moves, as Start fresh does
      this.#retell = [];
      this.#asked = this.#cue = this.#owed = false;
      this.#unseen = 0;
      // Realtime coming back is worked out again in the conversation opened.
      if (this.#back !== undefined) {
        this.#stopBack();
        this.#reask();
      }
    }
    const other = trip !== this.kokoro.target;
    if (other) this.#kokoroCut = this.kokoro.turning; // she says what was cut (#paused), else Koe does
    const opening = this.kokoro.open(trip, o);
    if (other) {
      // Until it is open, what the conversation left was doing (stopped by the open) answers no tap: + opens and taps at once.
      const mark = {};
      this.#switching = mark;
      opening.finally(() => { if (this.#switching === mark) this.#switching = null; }).catch(() => {});
      // A line said there before it was left: Koe's word on it wakes Kokoro here too ("Let me check.", passed on or not).
      opening.then(() => { if (this.kokoro.target === trip) this.#cue ||= this.kokoro.transcript.unread; }).catch(() => {});
    }
    this.#emitHalves(); // the left one's turn isn't this one's sign
    opening.finally(() => this.#emitHalves()).catch(() => {});
    if (this.#koeTrip !== undefined) {
      this.#koeTrip = trip;
      return Promise.all([opening, this.koe.open(trip, o)]).then(() => {});
    }
    this.#route(async () => {
      await this.#refresh();
      await opening.catch(() => {}); // Koe opens once Kokoro knows what is owed
      if (this.#split) this.#koeOpen();
    });
    return opening;
  }

  /**
   * To Koe while it talks (Kokoro reads it and wakes), else to Kokoro; a half waiting for an answer gets it.
   * @param {string} text @param {{ photos?: import('./loop.js').SentPhoto[], chose?: boolean, claim?: string, typed?: boolean, handed?: import('../handover.js').HandedFile[], handover?: string, scope?: string, line?: string, sent?: number }} [o]
   *   chose: a tap that comes as words (a card's button, a quick ask, a question nobody waits for). While Koe talks it is Koe's even with annai's card waiting,
   *   which ends once Koe has written it (#koeLogged); with Koe not talking it goes to Kokoro, as any line;
   *   claim: "This was for Shiori", the heard line's id; typed: in the type box, so a failed write gives the words back;
   *   handed, handover: a hand-over (handover.js); scope: the conversation it was sent in (the open one), where it stays if another opens meanwhile.
   */
  send(text, o = {}) {
    this.#bothTold = false;
    this.#heardNow(o.photos?.length && !String(text ?? '').trim() ? 'photo' : 'quiet');
    const own = { ...o, scope: o.scope ?? this.kokoro.target ?? ME };
    // Kept now (Agent.holdLine): the route below may wait, for the conversation being opened, the plugins as annai starts, or a line before it.
    const sent = lineOf(text, own);
    if (sent) Object.assign(own, this.kokoro.holdLine(sent, own.scope));
    this.#route(async () => {
      await this.#refresh();
      if (!this.#works() || (this.kokoro.cardWaits && !own.chose) || own.scope !== (this.kokoro.target ?? ME)) return this.kokoro.send(text, own);
      this.#koeOpen();
      if (this.koeState === 'live') {
        // Written here, in order; only the session may wait (for a reminder being said).
        await this.koe.opening.catch(() => {});
        const e = await this.live.write(text, own);
        if (!e) return this.kokoro.send(text, own); // another conversation was loaded meanwhile
        return this.#alongside(this.#live(() => this.live.send(e, text), { kind: 'user', text, logged: true, ...(e?.scope ? { scope: e.scope } : {}) }));
      }
      this.koe.send(text, own);
    }, (e) => {
      this.kokoro.send(text, own); // never dropped
      if (e instanceof StorageFullError) return; // the same full phone fails her turn on this line too, and the storage card says so
      this.#notice({ tone: 'warn', title: t`Shiori answers as one half for now`, body: t`annai couldn't pass your message to Koe: ${String(/** @type {any} */ (e)?.shown ?? thrownWords(e))}` });
    });
  }

  /**
   * Words held before the files they go with are kept (composer.js handOver), under the id their message then takes (send, wake); send's own held copy has the
   * files too. coming: how many files, for a page that dies before they are kept: the next one says so; with them alone, `text` is what a message with no words says
   * (PHOTO_ONLY, FILES_ONLY). handed, handover: the files kept already, which go with the words should the new ones never come. With no text, the copy is let go.
   * @param {string} text @param {{ scope: string, typed?: boolean, coming?: number, line?: string, handed?: import('../handover.js').HandedFile[], handover?: string, files?: string[] }} o
   *   files: added to Files by hand (bring-in.js), held as their `file` wake is
   * @returns {{ line: string, sent: number }} its id and when they sent it, for send
   */
  holdLine(text, o) {
    return this.kokoro.holdLine({ text: text.trim(), ...(o.typed ? { typed: true } : {}), ...(o.coming ? { coming: o.coming } : {}), ...(o.line ? { line: o.line } : {}), ...(o.handed?.length ? { handed: o.handed, handover: o.handover } : {}), ...(o.files ? { kind: 'file', files: o.files } : {}) }, o.scope);
  }

  /** annai's own question for one of Kokoro's tools (Agent.confirm). @param {Parameters<Agent['confirm']>} a */
  confirm(...a) { return this.kokoro.confirm(...a); }

  /** @param {string} callId @param {string} option */
  answer(callId, option) {
    if (this.koe.pendingId === callId) return this.koe.answer(callId, option);
    if (this.kokoro.pendingId === callId) return this.kokoro.answer(callId, option);
    this.send(option, { chose: true });
  }

  /** Both halves get it while Koe talks, budgets checked once, its reminders with Koe (plan decision 16); asked to hear her, Koe alone; her add-on, Kokoro alone (part 2, §3.2). @param {Wake} w @returns {Promise<void>} settles once its reminders are held in the log */
  wake(w) {
    // It keeps the conversation it came for, as Agent.wake: one for another than the one open is Kokoro's to write into it.
    const scope = w.scope ?? this.kokoro.target ?? ME;
    if (scope !== (this.kokoro.target ?? ME)) return this.kokoro.wake(w);
    w = { ...w, scope };
    // Asked for by a tap: a card says why nobody can tell it, as for a line they send, even one shown just now (#notice). The card that said she didn't answer
    // the ask before is over, whoever tells the recap now and however that ends (a Stop, another conversation, a live Koe).
    if (w.aloud) {
      this.#bothTold = false;
      this.#lastCard = { key: '', at: 0 };
      this.#emit('clear', `silent:${scope}:recap`);
    }
    // Its reminders are held as it first comes (Agent.wake), before the route, which may wait behind a conversation being opened: a page killed
    // meanwhile leaves them to the next open. Whoever takes it settles that copy: the session's reminder.told, an entry, or her turn's wake record.
    /** @type {Promise<void>} */
    let held = Promise.resolve();
    if (w.fallbacks?.length && !w.held) {
      this.#alongside(held = this.kokoro.hold(w.fallbacks, scope));
      w = { ...w, held: true };
    }
    if (w.kind === 'file') w = { ...w, ...this.kokoro.holdLine(w, scope) }; // and files, before the route (Agent.wake)
    this.#route(async () => {
      await this.#refresh();
      // Her add-on: now or never, in view.
      if (w.fleeting && !this.#visible()) return;
      // The recap asked aloud: the ask is written for Kokoro, whoever takes it, so that what comes of it is no old news (Transcript.told), and what a Stop held goes on (logged).
      if (w.aloud && this.#split) await this.kokoro.log({ type: 'recap.asked', actor: 'user', data: {} }, { scope }).catch(() => {}); // refused by a full phone, the recap is asked for all the same
      if (!this.#works() || KOKORO_ONLY.includes(w.kind) || w.fleeting) return void (await this.kokoro.wake(w));
      if (!PAST_BUDGETS.includes(w.kind) && !(await this.kokoro.admit(w, (x) => this.wake(x)))) return;
      // Another conversation opened in the route (its refresh, its budgets' read): Kokoro writes it into its own, its reminders shown now.
      if (scope !== (this.kokoro.target ?? ME)) return void (await this.kokoro.wake(w));
      this.#koeOpen();
      // A cue is hers to say or let pass, owed only until a model has it: not shown by annai before then. Kokoro is told of cues as of reminders, as released:
      // nothing shows that it leaves a cue alone, and one it passes on is a note, which Koe must say.
      const reminders = (w.fallbacks ?? []).filter((r) => !r.cue);
      // From a page out of view, a session waits for it; its reminders show now, as annai's always do.
      const away = this.koeState === 'live' && !this.#visible() && reminders.length > 0;
      // Asked to hear her (the recap told aloud): the half with the voice tells it. Koe says the reminders: Kokoro, who starts at once, is told so
      // by annai, so she doesn't say them too (a recorded drive); if Koe never does, they are annai's to say or show (owed).
      if (!w.aloud) this.#wakeKokoro({ ...w, ...(w.fallbacks?.length && !away ? { text: `${w.text} ${KOE_SAYING(w.fallbacks)}` } : {}), fallbacks: [] });
      if (away) this.#alongside(this.kokoro.remind(reminders)); // idle() waits for its entry
      // What the session gets is what #live falls back on too: the reminders annai showed above are not shown again if the session can't take it.
      const given = away ? { ...w, fallbacks: w.fallbacks?.filter((r) => r.cue) } : w;
      if (this.koeState === 'live') {
        // The session holds it in memory, held in the log as it came, until it passes it on (reminder.told).
        this.#alongside(this.#live(() => this.live.wake(given), given), (e) => this.#liveFailed(given, e)); // it fails before any hand-on (an open that throws): none showed them
      } else this.koe.enqueue(w);
    }, (e) => this.#liveFailed(w, e)); // a route that fails before its hand-ons (the refresh, the budgets' check): its reminders are shown, once, and the recap is Kokoro's
    return held;
  }

  /**
   * A tap on the avatar always talks: with voice off it holds voice on until that exchange ends, and Koe's way is worked out again first, as
   * Live needs voice on. A second tap before that's done is the same wish: Koe's way isn't known yet, and it would open Classic's microphone rather than live.
   * As annai starts the way isn't known either (plugins come after the dock), so that tap takes the same road, or Kokoro's microphone opens under a live Koe.
   * Just after a change it comes from (a chip, Settings, a drive) the way is still the one before: the tap waits for the re-ask, then taps.
   */
  tap() {
    // Read before anything is queued (the hold below queues a settings read ahead of this tap's step): a Stop at any point after this is a Stop since the tap.
    const mark = this.#stopMark;
    if (this.#tapWorking === mark) return 'listening'; // a tap since the last Stop (or what else ends one, #stopMark); one after is its own
    // Live waits only for a microphone of Classic's that nobody speaks into: the tap closes that, and is Live's.
    if (this.#koeLater && !this.koe.busy && !this.koe.speakingNow) {
      this.koe.release();
      this.#voiceFreed();
    }
    if (this.#reasks && this.voice?.platform) {
      this.voice.unlock(); // inside the tap: an iPhone plays sound only from one (spec §10.1)
      this.#tapStarting++; // a hold on voice stays for it, as for a tap below (#endTapHold)
      this.#route(() => { if (mark === this.#stopMark) this.tap(); }, this.#gone) // ended meanwhile (#stopMark): it opens nothing
        .finally(() => {
          this.#tapStarting--;
          this.#endTapHold();
        });
      return 'listening';
    }
    const did = this.#way || !this.voice?.platform ? this.#tapNow() : 'typing';
    if (did !== 'typing' || !this.voice?.platform) return did;
    this.#tapHeld = true;
    this.#tapStarting++;
    this.#tapWorking = mark;
    this.voice.hold();
    this.#route(async () => {
      try {
        await this.#refresh();
        if (this.#tapWorking === mark) this.#tapWorking = null;
        if (mark === this.#stopMark) this.#tapNow(); // ended meanwhile (#stopMark): it opens nothing
        await this.#tapFollow; // the hold stays while a live session that couldn't open is answered by Classic's
      } finally {
        if (this.#tapWorking === mark) this.#tapWorking = null;
        this.#tapStarting--;
        this.#endTapHold();
      }
    }, this.#gone);
    return 'listening';
  }

  /** A tap's hold is on, and Koe's way not yet worked out again: the #stopMark it began at. @type {number | null} */
  #tapWorking = null;
  /**
   * Counts what ends a tap: the Stop (stop()), another conversation opened, voice turned off for good. What a tap starts after an await (Koe's way
   * read, its live open failing) is the tap's, which any of these meanwhile ended.
   */
  #stopMark = 0;

  /**
   * A drive ended: voice holds on until the exchange it is in is over, as for a tap (she finishes her sentence, the user's turn is heard), and a reminder
   * that fired in the same moment is said first. A wake that started nothing lets go of it after a moment.
   */
  holdVoice() {
    if (!this.voice?.on) return;
    this.#tapHeld = true;
    this.voice.hold();
    /** @type {any} */ (setTimeout(() => this.#endTapHold(), 3 * this.secondMs)).unref?.();
  }

  /** @type {object | null} set while a conversation opened from another is opening */
  #switching = null;

  /** The half that talks (its tap unlocks sound, an iPhone rule); a live Koe's session. */
  #tapNow() {
    if (this.koeState === 'text') this.#koeOpen(); // retries a failed open
    if (this.koeState !== 'live') return this.talking.tap({ fresh: Boolean(this.#switching) });
    this.#ownCued = false;
    this.voice?.unlock();
    this.#koeOpen();
    const did = this.live.tap();
    if (did === 'cut') {
      // They stopped her answer to something said: nobody goes on with it (woken for it, he told the rest in 25 of 25 runs, her line saying that they had tapped or not: Gemini 3.5 Flash-Lite, 2026-12-26),
      // nor where her word before a look-up had woken him already. A line they typed is his as it was written.
      this.#cue = false;
      this.kokoro.drop((w) => hers(w) && !isTheirs(w));
      this.#heardNow('tap');
    }
    const opened = this.live.tapping;
    const mark = this.#stopMark;
    if (did === 'listening' && opened) this.#tapFollow = opened.then((r) => (r === 'failed' ? this.#liveTapFailed(mark) : undefined)).catch(this.#gone); // the tap is gone
    return did;
  }

  /** What follows a live tap whose session could not open (or nothing). @type {Promise<void> | undefined} */
  #tapFollow;

  /**
   * A tap's live session could not open: Koe's way is worked out again. If another Realtime model now answers, the tap goes to it;
   * if Classic (or Kokoro) can answer, the tap goes to it, whatever it is doing (a tap only talks: it listens, and cuts her voice if she speaks);
   * else the user is told: with Koe still live (the link failed, which rests nothing), to tap again; with Koe down, that Shiori answers (also when the tap went to Kokoro).
   * Another open under way (a line's, a note's) is waited for first: a session up, or another conversation, ends this with no card, and no next model is tried.
   * With Koe still live, a line in the same open also gets its own card (#live); after a refusal it goes to Koe's next model or Koe · Chat with no card, unless that fails too; with Koe down, Shiori's notice (#live).
   */
  async #liveTapFailed(mark = this.#stopMark) {
    const was = this.#liveId;
    await this.#refresh();
    const other = this.live.opening;
    let came = false; // what the other open returned: a session came up for it, even where it has closed again by now
    if (other) {
      came = await other.catch(() => false);
      await this.#refresh();
    }
    if (came || this.live.state === 'open' || mark !== this.#stopMark) return; // or the tap was ended meanwhile (#stopMark): no microphone, no card
    const again = !other && this.koeState === 'live' && this.#liveId !== was && !this.live.busy;
    if (again || this.koeState !== 'live') {
      this.#tapNow();
      if (again) return this.#tapFollow; // the next model may fail too
    }
    if (this.koeState === 'live') this.#notice({ tone: 'warn', title: t`Koe's live voice couldn't start`, body: t`Tap to try again.` });
    else if (this.koeState === 'down') this.#notice({ tone: 'warn', title: t`Koe's live voice couldn't start`, body: t`Shiori answers you directly for now. The Trace says why, under Models; Koe tries again in a few minutes.` });
  }

  /** The exchange a tap held voice on for is over once nothing is listening, speaking or working (the window after she spoke counts). Kokoro's answer may still be on its way to Koe's voice, so it counts too; her waiting on her question while Koe talks does not. */
  #endTapHold() {
    if (!this.#tapHeld || this.#tapStarting > 0) return;
    const quiet = (/** @type {Agent} */ a) => (!a.busy || (a === this.kokoro && this.#works() && a.asking && !a.cardWaits)) && !a.voicing && !a.tapOpening && !a.listensOn;
    if (!quiet(this.kokoro) || !quiet(this.koe) || this.live.busy || this.live.state !== 'closed') return;
    this.#tapHeld = false;
    this.voice?.release().catch(() => {});
  }

  /** The user's Try again: the half that talks answers their last message; a Stop holds no more, as when they write again. */
  tryAgain() {
    this.#stopped.on = this.#stopHeld = false;
    this.talking.tryAgain();
  }

  interrupt() {
    if (this.koeState === 'live') this.live.interrupt();
    else this.talking.interrupt();
  }

  /** "Summarize now": Kokoro's housekeeping, now (§6.5). */
  async summarizeNow() {
    // Kokoro's compaction makes Koe read its window again (observe → reread): never under Koe's turn or a live session's reply.
    if (this.busy) return 'busy';
    return this.kokoro.summarizeNow();
  }

  /**
   * "Start fresh": both halves read the conversation again from this point with none of the earlier lines, and a live session closes
   * (the next one is told only what comes after). In order: nothing new starts (no live session opens until it is done, no
   * turn, no housekeeping); Kokoro's words for the user still owed are shown above the divider; both halves' turns are stopped; the
   * fresh compaction is written; live is closed once more. A second call while it runs gets the first's.
   * @returns {Promise<import('./loop.js').Fresh>}
   */
  startFresh() {
    if (this.#fresh) return this.#fresh.done;
    if (this.kokoro.switching || this.koe.switching) return Promise.resolve(/** @type {const} */ ('opening')); // before anything is done
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((r) => { release = () => r(undefined); });
    const fresh = (this.#fresh = { held, done: Promise.resolve(/** @type {import('./loop.js').Fresh} */ ('nothing')) });
    fresh.done = this.#startFresh().finally(() => {
      this.#fresh = null;
      release();
    });
    return fresh.done;
  }

  async #startFresh() {
    try {
      this.live.close('fresh', { forget: true }); // its owed notes, a connecting session's too, are shown (left) before anything here waits: read below
      this.#leftUnsaid(this.koe.takeOwed()); // Koe · Classic's, before its turn is stopped
      this.#unsaid = false;
      this.#retell = [];
      await Promise.all([this.koe.holdStill(), this.kokoro.holdStill()]);
      if (this.kokoro.switching || this.koe.switching) return 'opening'; // what waited stays, for the conversation it was in
      await this.koe.dropWaiting();
      await Promise.all(this.#left); // shown above the divider
      return await this.kokoro.startFresh();
    } finally {
      this.koe.letGo();
      this.kokoro.letGo();
      if (this.live.state !== 'closed') this.live.close('fresh', { forget: true });
    }
  }

  /**
   * The page went (hidden, or left), or everything is being erased: a live session closes now, its microphone with it; the page gone, the classic voice's
   * microphone closes too and her add-on goes (Agent.away). Erase forgets what waited too. @param {'away' | 'erase'} why
   */
  hush(why) {
    this.#backAway ||= this.#back !== undefined && why === 'away';
    this.#stopBack();
    if (why === 'away') for (const a of [this.kokoro, this.koe]) a.away();
    this.live.close(why, { forget: why === 'erase' });
    if (why === 'erase') {
      for (const a of [this.kokoro, this.koe]) a.forgetTold();
      this.#retell = [];
    }
    this.typing(false); // the page went: nobody types into it
  }

  /** An import replaced "me": each half's next step or wake takes a fresh snapshot. */
  forgetSnapshot() {
    for (const a of [this.kokoro, this.koe]) a.forgetSnapshot();
  }

  /** The page is back in view: what waited for it is said; the microphone opens only at a tap. */
  shown() {
    // The page went while the chosen Realtime rested: ask again now. First, so that a tap during the connection below waits for neither.
    if (this.#backAway) {
      this.#backAway = false;
      this.#reask();
    }
    if (this.koeState === 'live') this.#route(() => this.live.shown());
  }

  /** The refresh for Realtime coming back is let go (a refresh sets it again, the page back asks again). */
  #stopBack() {
    clearTimeout(this.#back);
    this.#back = undefined;
  }
  /** The typing box holds text, or not: Kokoro waits while the user types (GATHER). @param {boolean} on */
  typing(on) {
    this.kokoro.typing(on);
  }

  /** The camera's photo is being made, or is ready (the dock's hook): Kokoro waits for it (GATHER). @param {boolean} on */
  photoComing(on) {
    this.kokoro.photoComing(on);
  }

  /** The user typed, sent or said something now; or sent a photo on its own, or tapped to stop her, which words often follow. @param {'quiet' | 'photo' | 'tap'} [kind] */
  #heardNow(kind = 'quiet') {
    this.#input = { at: Date.now(), kind };
    this.kokoro.poke();
  }

  /**
   * How long Kokoro's turn waits, looked at again at every change (poke): behind Koe, until she owes them no answer, their input is quiet and they neither type nor speak (GATHER);
   * with Koe down or off, as one Shiori. @param {Wake[]} wakes @param {boolean} [going] between two requests of a turn that runs @returns {number} ms; Infinity: until something changes
   */
  #hold(wakes, going = false) {
    // Between two requests he waits only for a chat Koe at a line of theirs he hasn't read: until she has said something since it and passed on what she passes on (KOE_WORD_S).
    if (going) return this.koe.turning && !this.koe.waiting && this.kokoro.transcript.saidSinceRead && (!this.#koeSpoke || this.#asking) ? Math.max(0, this.#input.at + KOE_WORD_S * this.secondMs - Date.now()) : 0;
    const speaking = this.kokoro.speakingNow || this.koe.speakingNow || this.live.view.name === 'hearing';
    const typing = this.kokoro.typingNow || this.kokoro.photoNow;
    if (!this.#works()) return wakes.some(isTheirs) && (typing || speaking) ? Infinity : 0;
    // Only what comes from the user's input gathers: their messages, and Koe's answers and questions about them.
    const last = wakes.findLast((w) => hers(w) || (w.kind === 'note' && w.from === 'koe'));
    if (!last && !wakes.some((w) => w.input)) return 0;
    // While Koe owes them an answer he waits, and his first request reads it, so nothing is told twice. Asked of her here, never kept: a live Koe owes all of it (owesAnswer); a chat Koe, to a line
    // they typed or one a review begins at, her first words (#koeSpoke), until her turn ends. What she passed on last is his at once. Her live session is asked whatever koeState says: voice going off lets her end her sentence.
    const live = this.live.owesAnswer;
    const owes = last && last.kind !== 'note' && (live || ((isTheirs(last) || last.text === REVIEW) && this.koe.turning && !this.#koeSpoke));
    const until = live ? Math.min(...wakes.map((w) => Number(w.at))) + KOE_TELLS_S * this.secondMs : this.#input.at + KOE_FIRST_S * this.secondMs; // live, from the first: asking on and on doesn't move it
    const answer = owes ? until - Date.now() : 0;
    if (answer <= 0 && (typing || speaking)) return Infinity;
    return Math.max(0, answer, this.#input.at + GATHER[this.#input.kind] * this.secondMs - Date.now());
  }

  /**
   * The sign's Stop, and a plugin's `ui.shiori.stop()` (spec §6.7, §16.2): all of her, opening nothing: a live session (her voice cut first, live.js stop),
   * the half that talks (its turn, its voice and annai's, its microphone), and Kokoro's turn while it works behind Koe (stopKokoro). A tap that cut her voice
   * or annai's (in Koe · Live also a turn being made) or opened a microphone is no Stop: it leaves Kokoro free, with no hold on Koe's questions to it. While she is one Shiori, Kokoro is the half that
   * talks and its own stop() is her whole Stop: a tap's microphone closes and her turn ends with it, her question too (the Stop always ends every running turn of hers).
   */
  stop() {
    const working = this.kokoro.busy;
    this.live.stop(); // whatever its state: Live decides (a call of hers that a close kept ends here too)
    // A chat Koe's stopped turn lets its notes go, and what waits behind it goes too (a note, a card's ask): it would have her speak again at once. No card's ask brings one back.
    if (this.koeState === 'text') {
      this.koe.drop(isForUser);
      this.#unsaid = false;
    }
    this.#stopMark++;
    const stopsKokoro = working && this.#works();
    const started = this.kokoro.turning; // before the Stop: a turn that had not started leaves its queue to the clean-up below
    this.talking.stop();
    if (stopsKokoro) this.stopKokoro();
    else if (working) this.#dropQueued(started); // one Shiori: her own stop() was her whole Stop, but the wakes queued behind housekeeping go as the base's Stop took them (their reminders shown silently)
  }

  /**
   * Kokoro's turn stops (the Stop's part, Undo's and Erase's), and what Koe asked of it meanwhile; Koe's notes start no new turn until Koe has heard of the
   * Stop or the user asks again (a live Koe's late question would start the plan over). While she is one Shiori (no Koe model, or Koe down), it is her
   * whole Stop, and Koe hears nothing: with no model, its turn on the note wrote a false card.
   */
  stopKokoro() {
    // Undo's and Erase's (talk.js settled, settings.js) wait for her to be idle, so Koe's own question, which nobody may ever answer, ends with her work (the quiet
    // note below wakes nothing to end it: the base's loud one did), whatever it is doing (waiting, or her own listening for the answer). The sign's Stop has
    // ended Koe's turn already (stop(): talking.stop()); `asking` can still read true there (the ask tool's finally clears it, after an await), and the second
    // interrupt is then a no-op: its turn is aborted, nothing is left to take back (#halt).
    if (this.koeState === 'text' && this.koe.asking) this.koe.interrupt();
    const again = this.#stopped.on && this.#stopped.noted; // a second Stop while the first's note stands writes no second one (the sign's Stop stays up until her last write ends)
    if (!again) this.#stopped = { on: true, seq: Infinity, noted: false }; // a second Stop keeps the first's own object: the refusal of its note clears that one (no copy to miss)
    this.#stopHeld = true;
    this.#cue = this.#owed = false; // what was heard before it wakes Kokoro no more, answered or not
    this.#cards = []; // a Stop means quiet: her card stands, and no note says a thing of it, the stopped one neither
    // Still gathering (GATHER): its turn never starts, and a waiting Koe hears so. What it gathered, Koe's question too, is written with a
    // quiet "stopped" (interrupt), so reopening takes nothing up; then Koe's notes left, and wakes queued while a conversation opened (or housekeeping ran)
    // go: what the user sent among them is written as stopped the same way, and their reminders shown silently, as the Stop's own are: it stops her, not what
    // they sent or the reminder they set (spec §6.7). That is for a turn not yet started; what the user sent while Kokoro's turn RAN (started) stays queued and
    // starts a new turn at once, with all of it, as the spec says (only the wakes of no turn, `!started`, are dropped here).
    const started = this.kokoro.turning;
    this.kokoro.interrupt();
    this.#dropQueued(started);
    this.kokoro.idle().then(() => this.#emitHalves(), () => {}); // the sign: that write ends after her last change of state
    if (!this.#works() || again) return;
    // Koe hears of it: written for its next call, waking nothing (a Stop means quiet), unless its wait for Kokoro waits on it. Once its model has seen
    // this, its questions reach Kokoro again.
    const stop = this.#stopped;
    stop.noted = true;
    this.#nothingTold = false;
    this.#nothingToAdd(/* en */ 'Kokoro was stopped.', 'stopped', undefined, !this.koe.waiting, () => { stop.noted = false; }); // refused (a full phone): Koe never heard it, so the next Stop or look writes it again
  }

  /**
   * What the Stop takes out of Kokoro's queue (stopKokoro's, and the sign's Stop of one Shiori, which has no Koe to tell): Koe's notes, and, when no turn of hers had started
   * (`started` read before the Stop: housekeeping or a conversation opening held them), the wakes behind it: what the user sent among them, and the files they added, is
   * written as stopped and every reminder shown silently (stopDropped). @param {boolean} started
   */
  #dropQueued(started) {
    const scope = this.kokoro.target ?? ME;
    this.kokoro.stopDropped(this.kokoro.drop((w) => (w.kind === 'note' && w.from === 'koe') || (!started && w.scope === scope)), scope);
    this.kokoro.poke();
  }

  async idle() {
    await this.#quiet();
  }

  /** Both halves are done, and what annai sends between them, and shows of what a cut left unsaid (its entries are written after its cards). */
  async #quiet() {
    do {
      await this.#routing;
      await Promise.all(this.#sending);
      await Promise.all(this.#left);
      await this.kokoro.idle();
      await this.koe.idle();
      await this.live.idle();
    } while (this.busy);
  }

  /**
   * Takes the user into a trip they chose on annai's card (open_trip's Open), at once, as their tap on its row would: the turn that asked is
   * let go, not owed where it was (open's `moved`), and 'went' tells the screens. Then the trip's lines (their
   * line, her recap) go in, for one turn there. If they went elsewhere since (signal: the call's, which a Stop or another open ends), nothing
   * opens: the lines are written into the trip, in order, and wait there. An open that fails says so with a notice titled as Trips' own is, its error carried (main.js turns it
   * into the storage card for a full phone: src/app/main.js); the lines carried are written all the same, where the phone takes their writes, and the caller's line of the move says where they went.
   * @param {string} trip @param {import('./loop.js').Wake[]} wakes @param {AbortSignal} signal
   */
  async carryOn(trip, wakes, signal) {
    const opening = !signal.aborted;
    let left = Promise.resolve();
    if (opening) {
      left = this.open(trip, { moved: true }).catch((e) => this.notify({ tone: 'warn', title: t`That conversation didn't open`, body: String(e?.shown ?? thrownWords(e)), error: e }));
      this.#emit('went', { trip });
    }
    // Into its queue at once when it opens (one turn), else written into it, one after the other.
    for (const w of wakes) {
      const done = this.kokoro.wake({ ...w, scope: trip });
      if (!opening) await done;
    }
    // What the halves write of the conversation they leave (a line or cue they held, a session's last words) is written by now: the caller's line about the move settles it, but a file added or a line they typed or sent (transcript.js).
    await left;
    await this.live.written();
  }

  /** @param {boolean} [yes] */
  leaving(yes = true) {
    this.kokoro.leaving(yes);
    this.koe.leaving(yes);
  }

  /** @param {Parameters<Agent['useClock']>[0]} c */
  useClock(c) {
    const a = this.kokoro.useClock(c);
    const b = this.koe.useClock(c);
    return () => { a(); b(); };
  }

  settings() { return this.kokoro.settings(); }
  /** @param {any} n */
  notify(n) { return this.kokoro.notify(n); }
  /** A write nobody waits on failed (Agent.notSaved): Kokoro's card says so, with the error. @param {unknown} e */
  notSaved(e) { return this.kokoro.notSaved(e); }
  /** @param {any} ev */
  log(ev) { return this.kokoro.log(ev); }
  /** @param {string | null} detail */
  working(detail) { this.kokoro.working(detail); }
  cacheState() { return this.kokoro.cacheState(); }
  /** Kokoro's notes held for the user's next words go to Koe again, as appends. */
  #retold() {
    for (const w of this.#retell.splice(0)) this.channel.deliver.koe({ ...w, note: w.bare ?? w.note, retold: true, mode: 'append' }); // never with the lines of a card long up
  }

  /** For Settings → Tools: tell_koe only while Shiori is two halves. */
  loopTools() { return this.kokoro.loopTools().filter((t) => this.#split || t.name !== 'tell_koe'); }
  /** @param {import('./loop.js').LoopTool[]} tools Shiori's own, which are Kokoro's */
  addLoopTools(tools) { this.kokoro.addLoopTools(tools); }
  /**
   * annai's reminders, shown and logged in their conversation; another's, while a session's voice plays, also go into it as a trigger does: annai doesn't play over her.
   * A piece Shiori wrote ahead and the line at a plan item's end are annai's to say as written, Live or not (#pieces), and never go into that line: the session is told of them instead.
   * @param {import('./loop.js').Reminder[]} list @param {string} [scope] @param {{ urgent?: boolean, aloud?: boolean }} [o] urgent: said at once; aloud: a piece's or an end's (live.js #deliver)
   */
  async remind(list, scope, o = {}) {
    const pieces = list.filter(asWritten);
    const rest = list.filter((r) => !asWritten(r));
    if (pieces.length) await this.#pieces(pieces, scope, o);
    if (!rest.length) return;
    const shown = this.kokoro.remind(rest, scope);
    const owed = rest.filter((r) => !(r.cue && r.plan)); // a plan cue is hers to let pass: "Reminders" would make her say it
    if (scope && scope !== (this.kokoro.target ?? ME) && this.koeState === 'live' && this.live.voiced && owed.length) {
      const w = /** @type {Wake} */ ({ kind: 'trigger', text: /* en */ `Reminders for the user, from another of their conversations: ${owed.map((r) => quote(r.text)).join(', ')}`, ...(o.urgent ? { urgent: true } : {}) });
      this.#alongside(this.#live(() => this.live.wake(w), w));
    }
    await shown;
  }

  /**
   * Pieces Shiori wrote ahead, and the line at a plan item's end (plan ahead, §6.2; part 2, §3.4): annai says them as written, with Live open too (the user's pick, "annai, as written"). With Live
   * voiced and voice on (annai says it: Agent.remind), her turn sounding or waiting to sound is cut first, at once, as annai's urgent reminder cuts it (no wait for it to end: a wait would be
   * new state in the live session for a rare overlap); then the card, the voice and the entry go as for any reminder (Agent.remind, with the
   * options given: aloud). An open session is then told of them at once, in one text turn of its own with no reminders, so nothing is owed: Koe
   * says them no second time and can answer about them at once (LiveKoe.told). Told now or never: a session busy with something else, or none,
   * is not told, and none is opened for it; asked, Koe asks Kokoro, whose transcript has the entry, and one opened later has it in its setup (#recent).
   * @param {import('./loop.js').Reminder[]} list @param {string | undefined} scope @param {{ aloud?: boolean }} o
   */
  async #pieces(list, scope, o) {
    // Her turn gives way only where annai will say the line, as Agent.remind does: with voice on and a voiced session, which needs sound unlocked (live.voiced, #maySound),
    // as Agent.remind asks of a piece and an end. Voice just turned off (a drive's end), before the route has worked Koe's way out again, it will not, and her sentence ends whole (closeSoon).
    if (this.koeState === 'live' && this.live.voiced && this.voice?.on) this.live.giveWay();
    const said = await this.kokoro.remind(list, scope, o);
    this.live.told(list.map((r) => lineTold(r, said)));
  }

  /**
   * annai's own voice is about to say something that isn't a piece coming by itself: Say it, on a piece's silent card (Agent.remind) or in an item's details (ui/screens/item.js), voice on or off; the question of annai's
   * own card (Agent.confirm); a Test in Settings whose voice is heard (ui/screens/voice.js, ui/speech-check.js, ui/model-check.js). Where a live Koe is talking, her turn gives way before annai's voice begins, as for
   * a piece that comes by itself (#pieces). Where nothing of hers sounds, one that only waits to sound is left, and waits for annai's voice (LiveKoe #mayPlay); one already waiting behind what she is saying is written,
   * not said, as at a piece (giveWay). The session is told of it only where it cut her: that text ends her cut reply at Gemini, which would hold what waits for her until its end.
   * @param {import('./loop.js').Reminder | { question: string } | null} line the piece, the card's question, or null: the Test
   */
  makeWay(line) {
    if (this.live.view.name !== 'speaking') return;
    this.live.giveWay();
    this.live.told([!line ? TEST_TOLD : 'question' in line ? askTold(line.question) : lineTold(line, true)]);
  }

  /** The now block, the trip's view, and the nonce (never in Koe's cached prefix). @param {Parameters<NonNullable<import('./loop.js').Half['tail']>>[0]} now */
  async #koeTail(now) {
    const block = nowBlock({ ...now, plan: null, reasons: now.reasons.map(escapeTags), place: escapeTags(now.place ?? 'unknown'), activity: escapeTags(now.activity ?? 'unknown') });
    // Live mode's reminders wait for its own work: Koe never waits long on them. No answer (undefined) is not "none".
    const next = this.next ? await Promise.race([this.next().catch(() => undefined), new Promise((r) => { setTimeout(() => r(undefined), 150); })]) : null;
    const view = await compactView({ ws: this.ws, trip: this.koe.trip, now: now.now, timeZone: now.timeZone, passed: now.passed, next: /** @type {any} */ (next) });
    // Not in a turn that has the voice all the same (the recap asked aloud): told both to tell it and to leave the telling to Kokoro, she read it and told nothing of it in 19 of 30; without this line she told it in 30 of 30 (Gemini 3.5 Flash-Lite, 2026-12-27).
    const own = this.#types() && now.voice !== 'on' && !annais(this.koe.kinds) ? /* en */ 'Voice is off: Kokoro tells the user its answers itself, as [said to the user] and [shown to the user]: they have those, so never repeat one; a note it sends you, you still say. Answer yourself, always with speak, only a greeting, or thanks, an “ok” or a “never mind” that answers no question of Shiori\'s (never silence), what they ask again, and what <today> says of the days it shows; everything else, a card or another day too, gets your word or two to hold on, and you pass it on.\n' : '';
    return /* en */ `${block}\n${view}\n${own}Kokoro's notes carry id="${this.nonce}".`;
  }

  /**
   * A photo reaches a text Koe only when every chat model of its list takes photos (plan decision 22): read as its turn begins, and kept to
   * its end (the keep-reasoning design §3).
   */
  async #koeRule() {
    const cfg = await this.llm.config();
    if (chatCandidates(cfg, KOE_CLASSIC).every((id) => cfg.models[id] && modelOf(cfg.models[id]).input.includes('image'))) return (/** @type {import('../llm/contract.js').Message[]} */ m) => m;
    return (/** @type {import('../llm/contract.js').Message[]} */ messages) => messages.map((m) => ({ role: m.role, parts: m.parts.map((p) => (p.type === 'image' ? { type: /** @type {const} */ ('text'), text: /* en */ '[a photo; Kokoro sees it]' } : p)) }));
  }

  /** Its next call reads every line so far. @param {Wake} w */
  #wakeKokoro(w) {
    this.#cue = this.#owed = false;
    this.#unseen = 0;
    this.kokoro.enqueue(w);
    this.#emitHalves(); // the sign, while it still gathers the user's messages too
  }

  /**
   * Kokoro hears all and wakes on cue (the design): what the user typed, or sent; Koe answering what was
   * heard (chatter wakes nobody); and a review once 3 minutes of conversation have gone by unread.
   * @param {any} e @param {import('./loop.js').Resolved} r
   */
  async #koeLogged(e, r) {
    await this.kokoro.observe(e, r);
    // annai's card, Kokoro's: Koe's verdict, and a text Koe's words (a live line's came with its transcript: LiveHost.heard), and words written down
    // later (heard.text). When the line began came before, from where it was heard (the session's turn, Koe's microphone): an entry says nothing of it,
    // written seconds after or before the card.
    const words = typeof e.data?.text === 'string' ? { text: e.data.text } : {};
    if (e.type === 'heard') this.kokoro.confirmHeard({ id: e.data.id, ...words, kept: !e.data.dismissed });
    else if (e.type === 'heard.text') this.kokoro.confirmHeard({ id: e.data.of, ...words });
    const typed = e.type === 'msg.user' && e.data?.split;
    // A line they typed or sent that Koe has written, a tap (Koe's question, a card's choice, a quick ask) among them, one that waited in Koe's queue as the card
    // came up too: annai's card ends, and Kokoro, whose turn stood on it, goes on. Only now: its next call has the line.
    if (typed) {
      this.kokoro.endCard();
      if (e.data.chose) this.#cards = this.#cards.filter((c) => !c.choice.includes(String(words.text ?? '').trim())); // they have answered it: no word about it is asked (asked, Koe · Live put the question again after 3 of 8 taps)
    }
    if (reaches(e) && !this.koe.holdsNote) this.#unsaid = false; // Koe reached the user (never by a cut line), and holds no note still to tell: what it was told is passed on
    if (e.type === 'heard' && !e.data?.dismissed) this.#heardNow();
    if (typed) this.#input.at = Date.now(); // the quiet counts from the written line: one written late (its photos' copies, annai just started) goes to her only after this
    // Koe didn't answer something at the user's own level (the second-drive design, section 2): Kokoro hears now, not at the review. Lyrics, quieter, cost no call;
    // lyrics as loud as the user cost one, until an exchange.
    if (e.type === 'heard' && e.data?.dismissed && e.data.source === 'live' && e.data.ownLevel && !this.#stopHeld && !this.#ownCued) {
      this.#ownCued = true;
      this.#wakeKokoro({ kind: 'cue', text: /* en */ "Koe didn't answer what was just heard", logged: true, input: true });
    }
    // The user's next words: Kokoro's notes Koe left unsaid go to Koe again, with them (live, as their turn ends: spoke); Koe
    // reaching the user meanwhile has passed them on.
    if (reaches(e)) this.#retell = [];
    if (typed || (e.type === 'heard' && !e.data?.dismissed && this.koeState !== 'live')) this.#retold();
    if (typed || (e.type === 'heard' && !e.data?.dismissed)) {
      this.#failTold = false;
      this.#bothTold = false;
      this.#ownCued = false;
      this.#stopped.on = this.#stopHeld = false;
      this.#koeSpoke = false;
    }
    if (e.type.startsWith('out.')) this.#up('koe'); // a live Koe that spoke works
    this.#koeSpoke ||= reaches(e); // not a live line cut as Koe · Chat takes over
    // A reply that asks Kokoro wakes it with the question, not the answer before it; with the answer, if the question fails
    // (refused while the user's Stop holds, or cut short by an open or a Stop, it didn't fail).
    const out = e.type.startsWith('out.') && this.#cue;
    const failed = e.type === 'tool.result' && e.data?.name === 'tell_kokoro' && e.data.ok === false && !e.data.cut && this.#owed && !this.#stopHeld;
    if (e.type === 'tool.result' && e.data?.name === 'tell_kokoro') this.#asking = false;
    const answered = (out && !(this.#owed = this.#asking)) || failed;
    // A hand-over typed to Koe is Kokoro's to file: its turn carries it, so what it does can be undone.
    // A line written as another conversation opens wakes no turn there: she takes it up when they come back, told of that (leftClosed). While her turn in its own still ends, it waits in her queue, so that
    // turn's record leaves it owed (loop.js #marked).
    const left = e.scope !== (this.kokoro.target ?? ME) && !(this.kokoro.turning && this.kokoro.scope === e.scope);
    if (typed && left) return void this.kokoro.leftClosed(e.scope);
    if (typed) this.#wakeKokoro({ kind: 'user', from: 'koe', seq: e.seq, scope: e.scope, text: String(r.texts.text ?? e.data.text ?? ''), logged: true, ...(e.data.handover ? { handover: e.data.handover } : {}) });
    else if (answered) this.#wakeKokoro({ kind: 'cue', text: ANSWERED, logged: true, input: true });
    else if (e.type === 'heard') this.#cue ||= !e.data?.dismissed;
    if (typed || answered || !LINES.includes(e.type) || !this.#works()) return;
    const now = this.clock();
    if (!this.#unseen) this.#unseen = now;
    else if (now - this.#unseen >= REVIEW_MS) this.#wakeKokoro({ kind: 'cue', text: REVIEW, logged: true });
  }

  /**
   * Kokoro's speak and ask while Koe talks become notes to Koe (not #direct), and her wait is answered (plan decision 15). Her show runs: the card goes on the screen once, as she
   * made it, and Koe says a word about it (#cards; chief's decision C1114, 2026-12-23): a Koe that had to write it again lost its links and bookings, or showed it without a word (real models).
   * @param {{ id: string, name: string, input: any, wake: string }} call
   */
  async #gate({ name, input, wake }) {
    if (!this.#works()) return null;
    if (name === 'wait') return { content: /* en */ "Koe is talking with the user; what they say reaches you. Call sleep when you're done." };
    const text = name === 'speak' ? String(input?.text ?? '')
      : name === 'ask' ? /* en */ `Kokoro wants to ask: ${String(input?.question ?? '')} (options: ${JSON.stringify((Array.isArray(input?.options) ? input.options : []).map(String))})` : null;
    if (text === null || this.#direct()) return null;
    await this.channel.send('kokoro', text, 'append', /** @type {any} */ (`gated:${name}`), wake, { name, input });
    return { content: /* en */ 'Koe has this as a note and passes it on; don\'t send it again.', told: true };
  }

  /**
   * Kokoro's notes for the user that Koe never passed on, asked once more (spec §6.8): annai shows what Kokoro meant the user to have,
   * a note's for_user or a gated speak as "Shiori's answer", a gated question as itself, checked as ask checks Shiori's
   * own; one it would refuse, as its words, or with none only a Trace line. Her card is on the screen already: a word about it that never came is let go, and a note that came with one leaves the user not empty-handed. A note's
   * own text is for Koe, never shown or said: with no for_user, it goes to Koe once more with the user's next words, then only the Trace has it. "Kokoro couldn't check" and a final text
   * were words for Koe: no card (plan decision 21), but where a live Koe has no session left to say "couldn't check" (a link that fails both halves), annai's card says her model can't be reached. A wake's reminders annai says; the recap asked aloud is Kokoro's (#annai). @param {Wake[]} notes
   * @returns {Promise<boolean>} a note was given the user here
   */
  async #backstop(notes) {
    this.#unsaid = false;
    let gave = false;
    for (const w of notes) {
      try {
        if (w.kind !== 'note' && w.aloud) this.#alongside(this.kokoro.wake(inMode(w))); // a session closed on it (#handOn), and Kokoro was never given it: hers now
        // A trigger's reminders, which she didn't say: annai says them, in its own conversation (a route queued by the session's hook can run after a switch).
        else if (w.kind !== 'note') await this.kokoro.remind(w.fallbacks ?? [], w.scope, { aloud: true });
        else if (this.#elsewhere(w)) continue; // a note of a conversation no longer open: shown there, silently
        else if (w.why === 'kokoro-failed' && this.koeState === 'live' && this.live.state === 'closed') this.#notice({ tone: 'warn', title: t`Shiori can't reach her model`, body: whyWords(this.#lost.kokoro ?? {}, false), key: KOKORO_CARD }); // no voice was left to say it
        else {
          if (await this.#present(w, false)) gave = true;
          else if (w.why === 'tool' && !w.retold) this.#retell.push(w);
          else if (w.why === 'tool') await this.#unshown(/* en */ "Kokoro's note wasn't passed on: Koe didn't say it, twice, and it had no words for the user (for_user).");
          gave ||= w.bare !== undefined && !w.retold; // the card that came with it is on the screen: no "Shiori didn't answer" beside it
        }
      } catch (e) {
        await this.#gone(e); // this one is gone, said; the next still shows
      }
    }
    return gave;
  }

  /**
   * What Kokoro meant the user to have of a note Koe never said, as annai shows it: a gated question as itself, unless its answers are buttons on a card the note brought (checked as ask checks
   * Shiori's own; one it would refuse, as its words, or only a Trace line), a gated speak's words or a note's for_user as "Shiori's answer". A note's
   * own text is for Koe, never shown: false. @param {Wake} w @param {boolean} silent never aloud
   * @param {string} [scope] the conversation its words go into; the open one if not given @returns {Promise<boolean>}
   */
  async #present(w, silent, scope) {
    const i = w.call?.input ?? {};
    const ask = w.why === 'gated:ask' && !w.buttons ? checkAsk(i) : null;
    const words = answerIn(w.why, w.forUser, i.text);
    const log = (/** @type {any} */ ev) => this.kokoro.log(ev, { scope });
    // Kokoro's question, shown by annai: named by the model that wrote it.
    if (ask && !('error' in ask)) await log({ type: 'out.ask', actor: 'shiori', data: { id: newId('c'), question: ask.question, options: ask.options, by: w.by ?? null } });
    else if (ask) {
      // Too broken to show: its words instead, as long as a card's text at most; with none, only the Trace has it.
      const said = typeof i.question === 'string' && i.question.trim() ? `${i.question}${Array.isArray(i.options) && i.options.length ? ` (${i.options.map(String).join(', ')})` : ''}` : '';
      if (said) await this.kokoro.remind([{ watch: '', text: capped(said, CAPS.text), answer: true }], scope, { unsaid: true, silent });
      else return this.#unshown(/* en */ "Kokoro's question wasn't shown: annai couldn't show it, and it had no words to give instead.", scope).then(() => false);
    } else if (words) await this.kokoro.remind([{ watch: '', text: words, answer: true }], scope, { unsaid: true, silent, aloud: !silent });
    else if (w.why === 'gated:speak') return this.#unshown(/* en */ "Kokoro's speak wasn't shown: it had no words.", scope).then(() => false);
    else return false;
    return true;
  }

  /**
   * A half's list failed: each fails quietly, so when the other is down too, the card says why for each, once: both halves' whys,
   * for the loop's card and error (Half.failed), which make the words;
   * true, said already; null: the half's own rule. @param {'koe' | 'kokoro'} side @param {Why} why @param {unknown} e @returns {Why | true | null}
   */
  #down(side, why, e) {
    if (!this.#split) return null;
    const resting = e instanceof AllFailedError && e.attempts.every((a) => a.outcome === 'benched');
    if (!resting || !this.#lost[side]) this.#lost[side] = why;
    const { koe, kokoro } = this.#lost;
    if (!koe || !kokoro) return null;
    if (this.#bothTold) return true;
    this.#bothTold = true;
    this.#emit('clear', KOKORO_CARD); // the card for both says Kokoro's part too
    return { halves: { koe, kokoro } };
  }

  /** A half works again. @param {'koe' | 'kokoro'} side */
  #up(side) {
    this.#lost[side] = null;
    this.#bothTold = false;
  }

  /**
   * Koe tells the user Kokoro couldn't check, once, in plain words; no card while she can say it (plan decision 21; #backstop). Only while
   * someone waits for Kokoro (Koe asked it, or waits): a check nobody waited for, one her words answered already among them (#lineTold), gets a card
   * instead, and so does one that failed with a card of hers up that no note has told of. Koe reads it, so it is annai's English. @param {Why} why @param {unknown} e
   */
  #kokoroFailed(why, e) {
    if (!this.#works()) return false;
    const attempts = e instanceof AllFailedError ? e.attempts : [];
    const rest = attempts.find((a) => a.restsUntil);
    const kind = attempts.map((a) => a.outcome).find((o) => o !== 'benched' && o !== 'ok');
    const plain = whyWords(why, true);
    // Only resting models: why they rest is the failure before.
    if (rest || kind || !attempts.length) this.#why = rest ? `${rest.name}: ${rest.error}.` : kind && kind !== 'plugin' ? explainPlain(new ProviderError(/** @type {any} */ (kind), plain)) : plain;
    if (this.#cards.length) return false; // her card is up and its word is asked at the turn's end: the failure gets her card, never "couldn't check" beside the answer
    if (!this.#failTold && (this.#asked || this.koe.waiting)) {
      this.#failTold = true;
      this.#asked = false;
      this.#note(/* en */ `Kokoro couldn't check: ${this.#why || 'its models are resting after errors.'} Tell the user you couldn't check, and offer to try again.`, 'kokoro-failed');
    }
    // Koe tells the user (now, or did since their last words); else a card does. The Conversation has its line either way.
    return this.#failTold;
  }

  /**
   * Koe's list rests; Kokoro is told to talk directly, and wakes to (its notes may not have reached the user). No card. It rests a minute.
   * A model of hers that the link failed and that was out of reach already (Bench.outOfReach) rests COOLDOWN_MS itself, not with no connection on the device: the trouble is its own, and asked
   * again each minute it would keep lines waiting and the log saying that Koe can speak again, and then that she can't. A Test that passes, its provider
   * saved or another model in her list has her back after the minute. The recap they asked to hear, untold in the turn that failed, is Kokoro's then, as where a live Koe goes down (#live): nothing else
   * tells him of it. One that waited behind that turn has one of its own, which fails at once, as her list rests. @param {unknown} e @param {Wake[]} recaps
   */
  #koeFailed(e, recaps) {
    if (!this.#split) return false;
    const tried = this.koe.online() && e instanceof AllFailedError ? e.attempts : [];
    for (const a of tried) if (linkFailed(a.outcome, a.said) && this.llm.bench?.outOfReach(a.model)) this.llm.bench.bench(a.model, COOLDOWN_MS);
    this.llm.bench?.bench(KOE_CLASSIC, KOE_REST_MS);
    this.#route(async () => {
      await this.#refresh();
      // Down, Kokoro talks. Gone on to a live model in its list (voice off, its text model resting), Kokoro's answer, gated,
      // reaches the live session as a note: what it told the failed Koe isn't lost.
      for (const w of recaps) this.#alongside(this.kokoro.wake(w));
      this.#talkDirectly();
    }, this.#gone);
    return true;
  }

  /**
   * Kokoro wakes to talk to the user directly: once, however many failures ask it to, or two near-identical bubbles show (the turn
   * that saw Koe go down, and a wake that came meanwhile). @param {import('./loop.js').Reminder[]} [fallbacks]
   */
  #talkDirectly(fallbacks = []) {
    const was = this.kokoro.drop((w) => w.kind === 'halves' && w.text === BLOCKS['koe-down']);
    this.kokoro.enqueue({ kind: 'halves', text: BLOCKS['koe-down'], logged: true, ...(fallbacks.length || was.length ? { fallbacks: [...was.flatMap((w) => w.fallbacks ?? []), ...fallbacks] } : {}) });
  }

  /**
   * Final text goes to Koe (decision 20); a waiting Koe hears there's nothing to add, or that Kokoro
   * was stopped. Once Kokoro has told Koe, or the user, Koe's question about the same message takes no turn (#lineTold).
   * @param {TurnEnd} t
   */
  #kokoroEnded(t) {
    if (t.ok) {
      this.#why = '';
      this.#up('kokoro');
    }
    // It talked to the user itself (Koe down): a "Koe can't speak" wake that came meanwhile is answered already.
    if (t.spoke) this.kokoro.drop((w) => w.kind === 'halves' && w.text === BLOCKS['koe-down'] && !w.fallbacks?.length);
    const card = !t.cut && this.#works() && this.#cards.length > 0; // one no note of hers came with, her turn failed or not; cut, nothing is asked
    const asks = card && (this.voice?.on || this.koe.waiting); // in text a card says itself
    if (!asks) this.#cards = [];
    if (!this.#works()) return;
    let told = t.told || card;
    if (asks) this.#note(CARD_ASK(this.koeState !== 'live' && (this.#unsaid || this.koe.holdsNote)), 'card', t.wakeId, undefined, () => { this.#cards = []; }); // refused (a full phone): no later note tells of a card long up
    // Not where she has told the user herself (voice off): her plain words are her own notes then.
    else if (t.ok && t.finalText && !told && !t.slept && !(t.spoke && this.#types())) {
      told = true;
      this.#note(t.finalText, 'final-text', t.wakeId, t.by);
    } else if (!told && this.koe.waiting) {
      const stopped = !t.ok || this.#stopped.on;
      this.#nothingToAdd(stopped ? /* en */ 'Kokoro was stopped.' : undefined, stopped ? 'stopped' : undefined, t.wakeId);
    }
    if (told) this.#lineTold();
  }

  /** Kokoro has told Koe, or the user, what their last words asked: Koe's question about them takes no turn, and ends no question of hers. */
  #lineTold() {
    if (this.kokoro.transcript.pending) return; // handed over about words her last call didn't read: still to answer (her next turn)
    this.#asked = false;
    this.kokoro.drop((w) => w.kind === 'note' && w.from === 'koe'); // while she answered
  }

  /**
   * Kokoro's note with no words for the user (go to sleep, its final text, nothing to add) from its turn woken for non-stop sound alone,
   * to live Koe: it is for that stretch of sound, and is nothing once the stretch is over. Whatever else woke the turn goes on as ever.
   * @param {{ from?: string, why: string, wake?: string, forUser: string }} n
   */
  #ofStretch({ from, why, wake, forUser }) {
    return Boolean(from === 'kokoro' && !forUser && !why.startsWith('gated:') && wake && this.#nonstop.has(wake) && this.koeState === 'live');
  }

  /** @param {string} [text] @param {NoteWhy} [why] @param {string} [wake] the turn of Kokoro's it ends @param {boolean} [quiet] written only, waking nothing (Channel.send's deliver) @param {() => void} [refused] what a refused write undoes besides the look's own */
  #nothingToAdd(text = /* en */ 'Kokoro has nothing to add.', why = /** @type {NoteWhy} */ ('nothing-to-add'), wake = undefined, quiet = false, refused = undefined) {
    if (this.#nothingTold) return;
    this.#nothingTold = true; // before the write, so a second look meanwhile doesn't send it twice
    this.#note(text, why, wake, undefined, () => { this.#nothingTold = false; refused?.(); }, quiet); // refused, Koe never heard it: the next look sends it again
  }

  /**
   * A note annai sends Koe from Kokoro, not waited for here; idle() waits for it.
   * @param {string} text @param {NoteWhy} why @param {string} [wake] @param {TurnEnd['by']} [by] the model whose words it is, when its turn is over
   * @param {() => void} [refused] what a refused note undoes @param {boolean} [quiet] written only, waking nothing (Channel.send's deliver)
   */
  #note(text, why, wake, by, refused, quiet = false) {
    const p = this.channel.send('kokoro', text, 'append', why, wake, undefined, '', { ...(by === undefined ? {} : { by }), ...(quiet ? { deliver: false } : {}) }).catch((e) => { refused?.(); return this.#gone(e); });
    this.#sending.add(p);
    p.finally(() => this.#sending.delete(p));
  }
}

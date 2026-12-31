import { TALK_TAG, KOE_TAG, record, storedTexts } from './log.js';
import { blobBytes } from '../reach.js';
import { toBase64 } from '../bytes.js';
import { blockFor, saidWithout, wrapNote, escapeTags, quote, theirs, koeLine, claimLine, asideLabel, sentWords, answerIn, inLanguage, plainLine, ANNAI_NOTES } from './blocks.js';
import { oneLine } from '../tsv.js';
import { dueWords } from '../time.js';
import { strayNote } from '../languages.js';
import { handOverText, comingText } from '../handover.js';
import { FILE_BOOKING } from '../bookings.js';
import { nativeExtra } from '../llm/contract.js';
import { NOT_TRANSCRIBED } from '../voice/resolve.js';
import { replyPrompt } from './compaction.js';

/**
 * The conversation as messages (spec §6.3, item 3): the latest compaction summary, then every
 * event after it. It only grows at the end. The same apply() builds it live and from the log, so
 * a reload sends exactly what was sent before (and the provider's cache still matches).
 * @typedef {import('../llm/contract.js').Message} Message
 * @typedef {import('../llm/contract.js').Part} Part
 * @typedef {import('../types.js').Store} Store
 * @typedef {{ texts: Record<string, string>, images: Part[] }} Resolved
 * @typedef {import('../llm/call.js').Native} Native
 * @typedef {{ seq: number, parts: Part[], owed: '' | 'wake' | 'user', sent?: number, handover?: string }} Line  a line that isn't a result: where it stands in the log, and what it still wakes her for after a move ('wake': files added, which a Stop leaves hers too; 'user': a line of theirs, with when they sent it and its hand-over; '': nothing, as every line of Koe's)
 * @typedef {'one' | 'kokoro' | 'koe'} HalfName  whose rules (the Koe and Kokoro design): Kokoro reads labelled blocks, Koe a window with Kokoro's notes
 */

/* en */ export const RESTARTED = 'interrupted by app restart';
/** A tool's result when the user stopped her turn (spec §6.7). */
/* en */ export const STOPPED = 'Stopped by the user.';
/**
 * Her turn's own line where the user stopped it (spec §6.7): her model reads it, after the stopped tool's result when a tool ran. The Stop's quiet record owes her nothing
 * (it settles what came before), but her model still sees the earlier line with no answer after it, and goes back to it at the next one (the real-model check, 2026-12-18).
 */
/* en */ export const STOP_LINE = "[annai] The user stopped you here, and what they asked before it is dropped: don't go back to it unless they ask again.";
/** A tool's result when opening another conversation cut her turn: no Stop, so it is taken up when they come back. The tool may run on and
 * finish (runTool stops waiting, not the tool), so taken up she checks before doing it again. */
/* en */ export const CUT = 'Cut off: another conversation was opened while this ran. It may have finished: check before you do it again.';
/** The same cut for a call after it in the reply, which never started. */
/* en */ export const NOT_RUN = 'Not run: another conversation was opened first.';
/** A cut call of a turn let go (loop.js #lettingGo): one that waited on the user, and one annai started by itself. */
/* en */ export const NOT_ANSWERED = 'Not answered: the user opened another conversation; what they say next may answer it.';
/**
 * The same, when the open cut her line while she was still saying it: an answer and a question have the same shape (a speak she would listen
 * after), so the words serve both, and she knows which hers was.
 */
/* en */ export const NOT_HEARD = "Not heard in full: the user opened another conversation while you said it. It is written in the conversation; don't repeat it unless they ask. If it asked them something, what they say next may answer it.";
/* en */ export const LET_GO = "Let go: the user opened another conversation; don't take it up unless they ask.";
/** The same, for her add-on's turn let go out of view (loop.js away). */
/* en */ export const AWAY = "Let go: annai went out of view before the user joined in; don't take it up unless they ask.";
/** open_trip's result at the user's Open, which ends the call (loop.js #runCall writes it): what it was for, no cut, no error. */
/* en */ export const MOVED = 'They chose Open: that conversation is open now, and you answer them there; this one stays.';
/**
 * The log entry types the conversation is made of (what apply() reads; compaction aside), so it is
 * read by type: a day of location points is never walked. A type apply() learns goes here too.
 */
export const SAID = Object.freeze(['wake', 'msg.user', 'model.turn', 'photo.replace', 'error', 'heard', 'heard.text', 'reminder', 'tool.result', 'note', 'halves', 'out.speak', 'out.show', 'out.ask', 'handover.undo', 'conversation.moved', 'turn.end', 'grounded', 'reminder.held', 'reminder.told', 'recap.asked']);
/**
 * Was what she owed delivered: her line that reached the user, or a reply shown as written; not annai's own card, nor a cut line (one whose call never ran, or a live Koe line cut short). The loop's count, #owing,
 * halves' #unsaid and #retell ask it. Turn-taking (#up('koe'), #cue, apply()'s two readers) reads any out. line, a cut one too, on purpose.
 * @param {{ type: string, actor?: string, data?: { cut?: boolean } }} e
 */
export const reaches = (e) => (e.type.startsWith('out.') && e.actor !== 'system' && !e.data?.cut) || e.type === 'grounded';
/** Koe's window (plan decision 5): its last 12 exchanges, its start moving in jumps of 6. */
export const KOE_WINDOW = 12;
export const KOE_JUMP = 6;
/** Wake reasons that are lines of their own elsewhere: not read from the wake (here, and in housekeeping's sizing, loop.js compact). */
export const OWN_LINES = Object.freeze(['user', 'heard', 'note', 'halves']);
/** Wake reasons of the user's, which take up a hand-over still owed (loop.js owesAnswer); Try again is a cue. */
const TAKES_OWED = ['user', 'heard', 'cue'];

/** A line of the user's that a page holds in memory before any turn has it (loop.js holdLine). No part of the conversation, so not in SAID: an open reads it, and what holds it again before a compaction. */
const HELD = 'msg.held';

export class Transcript {
  /** @type {Message[]} */
  messages = [];
  /** @type {HalfName} */
  half = 'one';
  /** Koe's session nonce. */
  nonce = '';
  /** First and last event in context, for model.turn records (spec §4.5). */
  from = 0;
  to = 0;
  /** The compaction event this transcript starts from, 0 for none. */
  compaction = 0;
  /**
   * This half's last answered call since that compaction, from its log record: the prompt as housekeeping counts it (replyPrompt), when it
   * was written (the device's clock), and the model that answered; null: none since. A reload or another conversation opened keeps it, as
   * the log does (spec §6.5). @type {{ prompt: number, at: number, model: string } | null}
   */
  lastCall = null;
  /** The last entry load() read: anything written later wasn't in the log it read. */
  through = 0;
  /** Whether the last thing in it is the user's (or the app's) with no reply from Shiori yet, or a turn of hers with no end logged: after a reload mid-turn. */
  get unanswered() {
    return this.#owes || this.#underway || this.#heardOwed > 0;
  }

  set unanswered(v) {
    this.#owes = v;
    if (v) {
      this.#fleeting = false;
      return;
    }
    this.#heardOwed = 0;
    this.#koeCalls = null;
  }

  #owes = false;
  /**
   * The rule: what is handed to a half (a line typed to it, a tap, Koe's note) is owed until a reply of that half whose request had read it (`context.to`; an error that ended her turn, `to`),
   * or until Kokoro has told something with every line of theirs before it read. All of it is places in the log, so the page and a reload have one answer (Halves asks told and pending).
   * The newest handed over: where it stands, and the newest line of theirs it can be about.
   */
  #given = { at: 0, line: 0 };
  /** The newest line of theirs: typed, tapped or said; an answer to Kokoro's own question is in its result. */
  #saidAt = 0;
  /** How far the request of this half's last reply had read; and that of the reply Kokoro last told Koe, or the user, something in. */
  #readAt = 0;
  #toldAt = 0;
  /**
   * Kokoro has told something since their last words, all of them read: she heard them herself, so a note of Koe's is old news then. It says neither which line it is about nor whether she
   * left that one out, and a turn for it could undo their newest word ("move dinner to eight", then "no, keep it at seven").
   */
  get told() { return this.#toldAt > 0 && this.#toldAt >= this.#saidAt; }
  /** Something handed over is not settled yet. */
  get pending() { return this.#owes; }
  /** They said something no request of his has read, and nothing is handed over: Koe may have it in hand (halves.js, open). */
  get unread() { return !this.unanswered && this.saidSinceRead; }
  /** They said something no request of his has read, handed over or not (halves.js, #hold). */
  get saidSinceRead() { return this.#saidAt > this.#readAt; }
  /** What Koe has passed on and he has told nothing of since: where each note stands, the newest line of theirs it can be about, and her words. @type {{ at: number, line: number, words: string }[]} */
  #asks = [];
  /**
   * Her words of those they have said something more after, while he is at work: his request names them last (loop.js, OPEN). He has told nothing with them read; whose the newer
   * line is (Koe's, his, or passed on in a moment) the log can't tell, and nothing here asks.
   */
  get stillOpen() { return this.#underway ? [...new Set(this.#asks.filter((a) => a.line < this.#saidAt).map((a) => a.words))] : []; }
  /**
   * When the user sent (or said) the newest line that no turn of hers has ended with, ms; undefined, none: a restart that takes it up late says it (loop.js #open),
   * and so does Try again (tryAgain). A turn that failed is no end of it, since Try again answers it; her Stop is one.
   * @type {number | undefined}
   */
  sentAt = undefined;
  /** What is owed is her add-on's turn alone, which no open takes up (part 2, §3.2): its newest wake record, nothing owed before it, no user's line or wake since. */
  #fleeting = false;
  get fleeting() { return this.#fleeting; }

  /** A reply of hers whose turn's end the loop has not logged (turn.end, or an error with its wake). */
  #underway = false;
  /**
   * One Shiori, Koe since unset: the seq of a heard line Koe kept that nothing has settled (0: none). Her turn settles it, or Koe's answer: a
   * line it said after it, unless its reply's question to Kokoro is still to run; all its reply's calls done; the user's Stop.
   */
  #heardOwed = 0;
  /** Those calls of Koe's reply not done yet, id to name. @type {Map<string, string> | null} */
  #koeCalls = null;
  /**
   * What is waiting when unanswered: 'user' (a message), 'wake' (something else, such as files added while it was closed), or 'turn' (her
   * tool calls' results, her turn cut off before her next reply). @type {'' | 'user' | 'wake' | 'turn'}
   */
  waiting = '';
  /** The user's newest message holds a photo: a model that takes none can't answer it. */
  newestPhoto = false;
  /** Each turn's wake and where it began: the index of the last message before its first reply (the keep-reasoning design §7). @type {{ wake: string | null, at: number }[]} */
  #turns = [];
  /** Where the latest turn began, -1 for none: read at a turn's first step, where the previous turn began, which its requests mark for the cache (cacheAt). */
  get turnStart() {
    return Math.max(-1, this.#turns.at(-1)?.at ?? -1);
  }

  /**
   * Where a turn's request starts to carry pictures and PDFs (spec §4.8): the message that began the turn before the wake's (the latest, with no wake), 0 for
   * none. Read at each step, so what moves the messages (housekeeping, Koe's window) moves it too; the cache mark (cacheAt) is dropped by the first.
   * @param {string} [wake] the turn going on
   */
  windowFrom(wake) {
    return Math.max(0, this.#turns.at(this.#turns.at(-1)?.wake === wake ? -2 : -1)?.at ?? 0);
  }
  /** The wake of this half's last reply. @type {string | null} */
  #lastWake = null;
  /** What this half's next reply keeps for the rest of its turn: the now block its request ended with, and the reply as it came. @type {{ now: string, native: Native } | null} */
  #carry = null;
  /** The newest hand-over since her last turn ended (handover.js). @type {string | null} */
  #handover = null;
  /** What the restart carries: a cut turn's own, as its wakes and the user's lines it took up name it; undefined when nothing says (the newest owed). @type {string | null | undefined} */
  #carried = undefined;
  /**
   * What the log still owes the traveller: reminders its records carried that nothing settled, and Kokoro's answers Koe never said (Agent.open shows them, #owing has the rule); held: the page that holds it in
   * memory (no turn has it yet, or Koe's live session holds it to say), which its own open leaves to it. @type {(import('./loop.js').Reminder & { held?: string })[]}
   */
  owedReminders = [];
  /** A chat Koe's last reply, as its record has it: a line of hers from it says no answer that came after its request (#owing). @type {any} */
  #koeReply = {};
  /**
   * What the user sent (and files added: wake.kind 'file') that no turn has taken, by its id (`line`), oldest first, as its `msg.held` has it; null once its own `msg.user` (a spoken one's `heard`), or a
   * `msg.held` with no words, has settled it, for good: a line kept for another conversation is written outside the writes' turn, so its held copy can land after it. A later
   * copy of an unsettled line replaces it: held again before a compaction, its words with the files once those are kept, or the files of an add kept so far. page: the page that holds it, whose own open leaves it to it
   * (Agent.open); at: when they sent it, ms: its record's `sent` (one an annai before this wrote has none: the record's own time).
   * @type {Map<string, { page: string, at: number, wake: import('./loop.js').Wake } | null>}
   */
  heldLines = new Map();
  #koe = new WeakSet(); // Koe's
  /** @type {Map<string, string>} Shiori's tool calls by id, to their tool names */
  #calls = new Map();
  /** @type {Set<string>} */
  #answered = new Set();
  /** Heard answers (spec §10.3), by segment id: their tool's result carries them. @type {Map<string, Part>} */
  #heard = new Map();
  /** Those not meant for Shiori: two halves read them labelled in the result too. @type {Set<string>} */
  #aside = new Set();
  /** @type {string[]} the last reply's calls: only their results follow until all have one */
  #last = [];
  /** @type {Line[]} lines held until those results (plan decision 3) */
  #held = [];
  /** @type {Line[]} lines since the last reply: no request of hers whose reply is here has read them */
  #since = [];
  #at = 0;
  /** @type {WeakSet<Part>} Koe's notes as annai wrapped them: the only words that may be tags */
  #wrapped = new WeakSet();

  /** @param {{ half?: HalfName, nonce?: string }} [o] */
  constructor({ half = 'one', nonce = '' } = {}) {
    this.half = half;
    this.nonce = nonce;
  }

  /** Whether this half wrote it (Kokoro: whatever isn't Koe's). @param {any} d */
  #mine(d) {
    return this.half === 'koe' ? d.half === 'koe' : d.half !== 'koe';
  }

  /** @param {any} e an event @param {Resolved} r its stored texts and images */
  apply(e, r) {
    const d = e.data ?? {};
    const texts = { ...d, ...r.texts };
    const koe = this.half === 'koe';
    if (e.type === HELD) {
      const { page, stored: _stored, sent, ...line } = texts;
      if (!texts.text) this.heldLines.set(d.line, null);
      else if (this.heldLines.get(d.line) !== null) {
        this.heldLines.delete(d.line); // to the end: lines held again are in the order they were sent, one held once came after them
        this.heldLines.set(d.line, { page, at: sent ? Date.parse(sent) : e.ts, wake: /** @type {any} */ ({ kind: 'user', ...line }) });
      }
      return;
    }
    if ((e.type === 'msg.user' && d.line) || e.type === 'heard') this.heldLines.set(d.line ?? d.id, null);
    this.#at = e.seq;
    this.#owing(e, d, texts);
    if (e.type === 'msg.user') this.newestPhoto = r.images.length > 0;
    if ((e.type === 'msg.user' || (e.type === 'heard' && !d.dismissed)) && !(d.answer && !d.split && d.half !== 'koe')) this.#saidAt = e.seq;
    else if (!koe && (e.type === 'recap.asked' || (e.type === 'wake' && d.reasons?.some?.((/** @type {any} */ w) => w?.again)))) this.#toldAt = 0; // Try again, or the recap they ask to hear: what Koe passes on now is no old news
    else if (!koe && (e.type === 'note' ? d.from === 'kokoro' && !ANNAI_NOTES.includes(d.why) : reaches(e) && (e.type !== 'grounded' || d.direct) && !d.tune && d.half !== 'koe')) this.#tells();
    const late = sentWords(d);
    // A line of the user's, an answer too, makes it theirs (loop.js #userIn).
    if (e.type === 'msg.user' || (e.type === 'heard' && !d.dismissed)) {
      this.#fleeting = false;
      this.sentAt = d.sent ? Date.parse(d.sent) : e.ts;
    }
    if (e.type === 'msg.user' && typeof d.handover === 'string') this.#handover = this.#carried = d.handover;
    if (e.type === 'compaction') {
      this.messages = [];
      this.#calls.clear();
      this.#answered.clear();
      this.#last = [];
      this.#held = [];
      this.#since = [];
      this.#carry = null;
      this.#turns = [];
      this.#lastWake = null;
      this.compaction = e.seq;
      this.lastCall = null;
      this.from = e.seq;
      // Koe starts again with its window; Kokoro has the summary.
      if (!koe && d.mode === 'fresh') /* en */ this.#add('user', [{ type: 'text', text: `[Started fresh: ${d.file ? 'this came in a file, and what was said in it was not said to you:' : "at the user's request,"} the conversation before this point (events ${d.from}–${d.to}) is not in your context. It is all still in the log, and recall brings back the exact words]`, summary: true }]);
      else if (!koe) /* en */ this.#add('user', [{ type: 'text', text: `[Earlier conversation, summarized (events ${d.from}–${d.to}); recall brings back the exact words]\n${texts.summary ?? ''}`, summary: true }]);
    } else if (e.type === 'wake') {
      if (!this.#mine(d)) return;
      const reasons = Array.isArray(d.reasons) ? d.reasons : [];
      /** @type {string | null} */
      let brought = null;
      for (const w of reasons) if (typeof w?.handover === 'string') this.#handover = brought = w.handover;
      // Her turn's first wake, or a take-up, names what it carries; one written while the conversation was closed (no key) joins it as join()
      // would, taking up an older owed one only for the user's (never a watch's, a reminder's, a plugin's or a move's), and keeping what it took.
      if ('handover' in d) this.#carried = typeof d.handover === 'string' ? d.handover : null;
      else if (brought || this.#carried || d.meanwhile) this.#carried = brought ?? this.#carried;
      else this.#carried = reasons.some((/** @type {any} */ w) => TAKES_OWED.includes(w?.kind)) ? this.#handover : null;
      const others = (d.reasons ?? []).filter((/** @type {any} */ w) => !OWN_LINES.includes(w.kind) && w.text);
      const fleeting = !this.unanswered && others.length > 0 && others.every((/** @type {any} */ w) => w.fleeting);
      if (others.length) {
        // Two halves read it quoted, so it can't pass for a label; one half as it is, on one line (#line).
        for (const w of others) this.#line([{ type: 'text', text: /* en */ `[annai] ${this.half === 'one' ? w.text : quote(w.text)}` }], null, !koe && w.kind === 'file' ? 'wake' : ''); // Koe reads no files
        // Koe reads no files, so it owes nothing for one: a wake of files alone leaves what it owes as it was.
        if (!koe || others.some((/** @type {any} */ w) => w.kind !== 'file')) {
          this.unanswered = true;
          this.waiting = 'wake';
        }
      }
      if (!d.meanwhile) this.#fleeting = fleeting;
    } else if (e.type === 'msg.user' && this.half === 'kokoro' && d.split) {
      this.#line([{ type: 'text', text: late + blockFor(e, texts) }, ...this.#pictures(d, r), ...this.#handed(d)], null, 'user', d.handover);
      this.unanswered = true;
      this.waiting = 'user';
      this.#joined();
    } else if (e.type === 'msg.user') {
      // A message that answered an ask or a wait is already in that tool's result. One Shiori reads none of Koe's results, so a line typed to Koe is a line of
      // its own there: a page just opened reads by her rules until Koe's are known (the plugins start), and would not take it up. She tells Koe's by their mark
      // (`split`), not by the call's id, which a provider that sends none gives to a call of hers too.
      if (texts.text && !(d.answer && (this.half === 'one' ? !d.split : this.#calls.has(d.answer)))) {
        // Koe reads typed words marked; one half's plain lines are the typed ones, as its instructions say, but for one that says its language.
        /* en */ const said = koe ? koeLine(d, texts.text, { files: false }) : d.claim ? claimLine(texts.text, d.claim === d.line) : d.meanwhile ? `${inLanguage('[meanwhile, the user wrote]', texts.text)} ${texts.text}` : d.chose ? texts.text : plainLine(texts.text);
        /** @type {Part} */
        const words = { type: 'text', text: late + said };
        // A tapped line (chose) isn't one: annai's words, or hers on a card's button.
        this.#line([...(said ? [words] : []), ...this.#pictures(d, r), ...this.#handed(d)], d.chose ? null : words, koe ? '' : 'user', d.handover);
        // Koe owes an answer only to what was typed to it.
        if (!koe || d.split) {
          this.unanswered = true;
          this.waiting = 'user';
          this.#joined();
        }
      }
    } else if (e.type === 'model.turn' && this.half === 'one' && d.tag === KOE_TAG) {
      // Koe's reply to what it heard (one that read it).
      if (!this.#heardOwed || !texts.parts || (typeof d.context?.to === 'number' && d.context.to < this.#heardOwed)) return;
      this.#koeCalls = new Map(JSON.parse(texts.parts).flatMap((/** @type {Part} */ p) => (p.type === 'tool_call' ? [[p.id, p.name]] : [])));
      if (!this.#koeCalls.size) this.#heardSettled();
      return;
    } else if (e.type === 'tool.result' && this.half === 'one' && d.half === 'koe') {
      if (d.ok !== false && this.#koeCalls?.delete(d.id) && !this.#koeCalls.size) this.#heardSettled();
      return;
    } else if (this.half === 'one' && d.half === 'koe' && (e.type === 'out.speak' || e.type === 'out.show' || e.type === 'out.ask')) {
      if (![...(this.#koeCalls?.values() ?? [])].includes('tell_kokoro')) this.#heardSettled();
      return;
    } else if (e.type === 'model.turn' && d.tag === (koe ? KOE_TAG : TALK_TAG) && texts.parts) {
      /** @type {Part[]} */
      const parts = JSON.parse(texts.parts);
      if (d.stop === 'refusal') for (const p of parts) if (p.type === 'text') p.refused = true; // the message before it can be kept from who refused it (contract.js)
      for (const p of parts) if (p.type === 'tool_call') {
        this.#calls.set(p.id, p.name);
        this.#answered.delete(p.id); // a server may use an id again
      }
      // Its call, once written after the compaction this starts from (a reply in the part kept was counted before it): a record the
      // loop made up itself (its write failed: no time, no attempts) leaves the last one known.
      const by = Array.isArray(d.attempts) ? d.attempts.findLast((/** @type {any} */ a) => a?.outcome === 'ok')?.model : undefined;
      if (e.seq > this.compaction && typeof e.ts === 'number' && typeof by === 'string') this.lastCall = { prompt: replyPrompt(d.usage), at: e.ts, model: by };
      // What was written while this reply was being made (the other half's lines, or her own tools') follows it, live and from the log
      // alike: the request had them nowhere, and a turn's requests only grow at the end (the keep-reasoning design §3).
      const to = typeof d.context?.to === 'number' ? d.context.to : Infinity;
      const late = this.#takeOut((x) => x.seq > to);
      this.#since = [];
      if (d.wake !== this.#lastWake) {
        this.#lastWake = d.wake ?? null;
        this.#turns.push({ wake: this.#lastWake, at: this.messages.length - 1 });
      }
      const keep = this.#carry;
      this.#carry = null;
      if (keep && parts.length) {
        // The now block stays where it was sent, as it was sent (never escaped), and the reply as it came leads the reply's parts.
        const last = this.messages.at(-1);
        if (last?.role === 'user') this.messages[this.messages.length - 1] = { role: 'user', parts: [...last.parts, { type: 'text', text: keep.now, now: true }] };
        this.#add('assistant', [{ type: 'native', ...keep.native }, ...parts]);
      } else if (parts.length) this.#add('assistant', parts);
      this.#last = parts.flatMap((p) => (p.type === 'tool_call' ? [p.id] : []));
      this.#held.push(...late);
      this.#flushHeld();
      // What was handed over after its request (`to`) wasn't read: it stays owed, or a reload before she reads it would never take it up.
      this.#readAt = Math.min(to, e.seq);
      if (this.#given.at <= to) this.unanswered = false;
      if (!koe && !this.#last.length && parts.some((p) => p.type === 'text' && p.text.trim())) this.#tells(); // words that end a turn are a note to Koe
      // Her turn is under way until the loop logs its end. A reply from before the loop logged one (no `endLogged` key) is read as its turn's end.
      this.#underway = 'endLogged' in d;
      if (this.#underway) this.waiting = this.#owes ? 'user' : this.#last.length ? 'turn' : '';
      else if (this.#mine(d)) {
        if (!('handover' in d) || d.handover === this.#handover) this.#handover = null;
        this.#over(this.#readAt);
      }
    } else if (e.type === 'turn.end') {
      // The loop's record that her turn ended by its own rule: the hand-over it carried is answered.
      if (!this.#mine(d)) return;
      this.#over(this.#readAt);
      if (d.handover === this.#handover) this.#handover = null;
      if (!this.#owes) this.sentAt = undefined;
      return;
    } else if (e.type === 'note') {
      // One Shiori reads no notes, but owes Koe's question as Kokoro did, until her turn.
      if (this.half === 'one' && d.from === 'koe') {
        if (this.told) return;
        this.#given = { at: e.seq, line: this.#saidAt };
        this.unanswered = true;
        this.waiting = 'user';
        return;
      }
      if (d.from === (koe ? 'koe' : 'kokoro') || this.half === 'one') return;
      /** @type {Part} */
      const part = { type: 'text', text: koe ? wrapNote(texts.text ?? '', this.nonce, { forUser: texts.forUser, up: d.up }) : /** @type {string} */ (blockFor(e, texts)) };
      if (koe) this.#wrapped.add(part);
      this.#line([part], part);
      // Written only (a Stop's note), or annai's ask for a word about a card that is on the screen: read at the next call, owed to no one, so opening the
      // conversation takes nothing up (a chat Koe read a day-old card out on coming back).
      if (d.quiet || d.why === 'card') return;
      // An answer with words for the user is annai's to show if Koe never says it (#owing): she owes nothing for it, and a turn of hers with only a wait (and the sleep
      // after it) still open is over. With a call before the wait still open (her word on their next line, or passing it on), she has not begun to wait: the turn is taken up.
      if (koe ? !answerIn(d.why, texts.forUser, texts.text) : !this.told) {
        if (!koe) {
          this.#given = { at: e.seq, line: this.#saidAt };
          this.#asks.push({ ...this.#given, words: texts.text ?? '' });
        }
        this.unanswered = true;
        this.waiting = 'wake';
      } else if (koe && this.open().length && this.open().every((c) => c.name === 'wait' || c.name === 'sleep')) this.#underway = false;
    } else if (e.type === 'halves') {
      if (this.half !== 'kokoro') return;
      this.#line([{ type: 'text', text: /** @type {string} */ (blockFor(e, texts)) }]);
    } else if (e.type === 'out.speak' || e.type === 'out.show' || e.type === 'out.ask') {
      const line = this.half === 'kokoro' ? (d.half === 'koe' ? blockFor(e, texts) : null) : koe ? saidWithout(e, texts) : null;
      if (!line) return;
      this.#line([{ type: 'text', text: line }]);
      if (koe && (d.half !== 'kokoro' || e.type !== 'out.show')) this.unanswered = false; // a card of Kokoro's settles nothing Koe owes, only words do; one with no half is one Shiori's own answer
    } else if (e.type === 'photo.replace') {
      // A refused photo's new copy (spec §4.8): every place it was sent now sends it. A copy itself replaced later (its bytes gone)
      // is still swapped in, so the next one finds it. One an import didn't carry is kept as data.was (spec §12.3).
      const copy = r.images[0];
      const [old, next] = [d.old ?? d.was?.old, d.new ?? d.was?.new];
      this.#swap((p) => {
        if (p.type !== 'image' || p.hash !== old) return p;
        const { missing, ...rest } = p;
        const data = copy?.type === 'image' ? copy.data : '';
        return { ...rest, hash: next, mediaType: d.mediaType, data, ...(data ? {} : { missing: true }) };
      });
      return;
    } else if (e.type === 'handover.undo') {
      // The user undid a hand-over (handover.js): she knows what was taken back, and owes it nothing more.
      if (d.handover === this.#handover) this.#handover = null;
      if (d.handover === this.#carried) this.#carried = null;
      const n = Number(d.undone) || 0;
      const kept = Array.isArray(d.kept) ? d.kept.length : 0;
      const trips = (Array.isArray(d.removed) ? d.removed : typeof d.removed === 'string' ? [d.removed] : []).map((x) => JSON.stringify(String(x)));
      // Where the files went: back to wait, or back to the trips they came from (an older mark that removed a trip and says neither: to wait).
      const backTo = (Array.isArray(d.back) ? d.back : []).map((x) => JSON.stringify(String(x)));
      const waits = Boolean(d.waiting) || (trips.length > 0 && !('back' in d) && !('waiting' in d));
      /* en */
      const where = [waits ? 'the files wait with you' : '', backTo.length ? `${waits ? 'some are' : 'the files are'} back in ${backTo.join(' and ')}` : ''].filter(Boolean).join(', and ');
      /* en */
      const gone = trips.length === 1 ? `the trip you started for them, ${trips[0]}, was removed` : trips.length > 1 ? `the trips you started for them, ${trips.slice(0, -1).join(', ')} and ${trips.at(-1)}, were removed` : '';
      /* en */
      const said = [
        n ? `${n === 1 ? '1 file' : `${n} files`} put back as ${n === 1 ? 'it was' : 'they were'}` : '',
        kept ? `${kept === 1 ? '1 file' : `${kept} files`} the user had changed since ${kept === 1 ? 'was' : 'were'} left as ${kept === 1 ? 'it is' : 'they are'}` : '',
        gone && where ? `${gone}, and ${where}` : gone || where,
      ].filter(Boolean).join('; ');
      /* en */
      this.#line([{ type: 'text', text: `[annai] The user tapped Undo for what you did with the files they handed you${said ? `: ${said}` : ''}. Don't do it again unless they ask.` }]);
    } else if (e.type === 'conversation.moved') {
      // The user chose to carry on there (open_trip's card): a later turn here knows it isn't still to do. What they added or sent here that no request of hers had read went nowhere: hers when they come back.
      /* en */
      const left = this.#ends(`[annai] The user carried this conversation on in ${JSON.stringify(String(d.title ?? ''))}: their line and your recap went there, where you answer them. Nothing of it is left to do here.`, (x) => x.owed !== '');
      const theirs = left.findLast((x) => x.owed === 'user');
      const handover = left.findLast((x) => x.handover)?.handover;
      // So nothing else before it is owed here either (a heard yes Koe hadn't answered): opened again, nobody wakes for it. The move ends what else was handed over: a later one carries none of it.
      this.unanswered = false;
      this.sentAt = theirs?.sent; // never the time of the line that went there
      if (left.length) {
        this.unanswered = true;
        this.waiting = theirs ? 'user' : 'wake';
      }
      this.#over();
      this.#handover = handover ?? null;
      this.#carried = handover; // as its msg.user set them: a watch written here before they come back keeps it
    } else if (e.type === 'error' && d.wake) {
      // A turn that ended in an error (no model, a budget, housekeeping that failed) is over: the user
      // saw a card, and a later start doesn't wake her again for it (spec §6.7). It isn't in the context, but for the Stop's own line (below).
      if (this.#mine(d)) this.#over(d.kind === 'stopped' ? undefined : d.to); // as far as it settles what is owed, below: a Stop all of it
      if (this.#mine(d) && d.kind === 'stopped') {
        this.unanswered = false; // her Stop settles all before it, a line Koe heard too
        this.#owes = Boolean(d.waits); // but not a line they sent meanwhile, which waits for its own turn
        if (d.waits) this.waiting = 'user'; // not for the turn they stopped, though a request of it held that line already: a restart mustn't tell her to go on with it
        this.#toldAt = Math.max(this.#toldAt, Number(d.to) || 0); // and what Koe passes on after of what her turn had: nobody goes back to it unless they ask again (what they said as they stopped her is past it)
      }
      // Another error read nothing: it settles only what she owed, and of what was handed over only what its `to` reaches (what her turn had taken; on an older annai's
      // record that she had answered Koe, kind 'answered', the note it is about), so what came since stays owed.
      // An error with no `to` (no turn of hers ran, or a record from before annai kept it) settles it all.
      else if (this.#mine(d) && this.#given.at <= (d.to ?? Infinity)) this.#owes = false;
      else if (this.half === 'one' && d.kind === 'stopped') this.#heardSettled(); // the user stopped Koe's reply
      if (this.#mine(d) && d.kind === 'stopped' && !d.waits) this.sentAt = undefined; // any other error leaves it: Try again answers that line, and says when it was sent
      // The Stop is in her context where it happened, after the stopped tool's result when a tool ran (a held line, #line); what comes after it settles nothing.
      if (!this.#mine(d) || d.kind !== 'stopped') return;
      this.#ends(STOP_LINE, (x) => x.owed === 'wake' || x.seq >= (d.waits ?? Infinity)); // a file no request of hers has read isn't what they asked: hers to read, below the line that drops that
    } else if (e.type === 'heard') {
      // What the microphone heard (spec §10.3); its words come with it (dictation) or later (heard.text).
      /** @type {Part} */
      const speech = { type: 'speech', id: d.id, ...(typeof d.text === 'string' ? { text: d.strayLanguage ? `${d.text}${strayNote(d.strayLanguage)}` : d.text } : {}), ...(d.clip ? { clip: d.clip } : {}) };
      // Heard by this half: an answer is part of its call's result. Heard by the other: a line (Kokoro hears all).
      const own = this.half === 'one' || this.#mine(d);
      if (d.answer && own) {
        this.#heard.set(d.id, speech);
        if (d.dismissed && this.half !== 'one') this.#aside.add(d.id);
        else if (koe) this.unanswered = true; // said into her wait: hers to answer, though an answer of Kokoro's that came meanwhile ended the turn that waited
        return;
      }
      // A line Kokoro's card took reads as its answer, as a tap does, never [heard]: that marks a line Koe owes.
      /* en */ const label = d.dismissed ? asideLabel(d, this.half) : koe && d.answer && d.half === 'kokoro' ? '[the user chose]' : d.meanwhile && own ? '[heard while you were thinking]' : '[heard]';
      // Its words' language where they came with it (dictation, a live session's); words written down later (heard.text) get none.
      this.#line([{ type: 'text', text: late + (d.dismissed || typeof d.text !== 'string' ? label : inLanguage(label, d.text)) }, speech]);
      // Koe answers what it heard (or lets it pass), unless the other half's call took it (annai's card): Kokoro owes nothing for it; one Shiori, Koe since unset, until it is settled (#heardOwed).
      if (!d.dismissed && !d.answer && (this.half === 'koe' || this.#mine(d))) {
        this.unanswered = true;
        this.waiting = 'user';
      } else if (!d.dismissed && this.half === 'one') {
        this.#heardOwed = e.seq;
        this.#koeCalls = null; // a reply from before it doesn't settle it
        this.waiting = 'user';
      }
    } else if (e.type === 'heard.text') {
      // A segment's words, written down later: every place it is sent now sends them (spec §10.3).
      const words = koe ? theirs(String(d.text ?? '')) : String(d.text ?? '');
      const text = d.strayLanguage ? `${words}${strayNote(d.strayLanguage)}` : words;
      const had = this.#heard.get(d.of);
      if (had?.type === 'speech') this.#heard.set(d.of, { ...had, text });
      this.#swap((p) => (p.type === 'speech' && p.id === d.of ? { ...p, text } : p));
      return;
    } else if (e.type === 'reminder') {
      // A reminder annai showed (and said) by itself, the model out of reach or her turn silent (spec §11.3): she knows, so she doesn't repeat it.
      if (!texts.text) return;
      const said = quote(texts.text);
      // A piece she wrote ahead (plan ahead, §5): its words stay, as an offline reminder's do; only its reason is the piece's, with the item's title and path.
      const title = quote(d.prepared?.title);
      // annai's own line at a plan item's end (plan ahead, part 2, §3.4): said online too, so not "you couldn't be reached".
      const ended = d.plan?.event === 'ended';
      /* en */ const why = d.prepared ? `it is the piece you wrote ahead for ${title} (${String(d.prepared.path ?? '')})`
        : ended ? "it is annai's own line at the end of a plan item"
          : d.waiting ? 'it came due while a question to the user was waiting for their answer' : d.unsaid ? 'your turn ended without telling the user'
            : d.budget === 'quietHours' ? "it came due in the user's quiet hours, when annai doesn't wake you"
              : d.budget === 'wakesPerHour' ? 'annai had already woken you as often this hour as the user allows' : "you couldn't be reached";
      const user = ended || d.answer ? " The user has it: don't say it again unless they ask." : d.waiting || d.prepared ? ' The user has it; there is nothing more to tell them about it.' : '';
      /* en */
      this.#line([{ type: 'text', text: `[annai] Shown${d.aloud ? ' and said aloud' : ''} by annai itself${d.at ? ` at ${dueWords(d.at)}` : ''}, since ${why}: ${said}${user}` }]);
    } else if (e.type === 'tool.result' && this.half === 'kokoro' && d.half === 'koe') {
      // What Koe changed: Kokoro knows, and owes nothing for it.
      const line = blockFor(e, texts);
      if (!line) return;
      this.#line([{ type: 'text', text: line }]);
    } else if (e.type === 'tool.result' && !d.task && this.#mine(d) && this.#calls.has(d.id) && !this.#answered.has(d.id)) { // one marked task is a helper's: it answers no call of hers
      this.#answered.add(d.id);
      const heard = (Array.isArray(d.heard) ? d.heard : []).flatMap((/** @type {string} */ id) => {
        const p = this.#heard.get(id) ?? /** @type {Part} */ ({ type: 'speech', id });
        /* en */ return this.#aside.has(id) ? [{ type: /** @type {const} */ ('text'), text: '[heard, not meant for you]' }, p] : [p];
      });
      this.#add('user', [{ type: 'tool_result', id: d.id, content: texts.content ?? '', ...(d.ok === false ? { isError: true } : {}) }, ...r.images, ...heard]);
      this.#flushHeld();
    } else {
      return;
    }
    if (koe) this.#window();
    if (!this.from) this.from = e.seq;
    this.to = e.seq;
  }

  /**
   * The loop's rule: the newest record with a reminder owes it, till its entry; a wake record's, in its half, till her next line too. One a page holds
   * (`reminder.held`, with its page's mark, `held`: no turn has it yet, or Koe's live session holds it to say) is settled by no line, only by its entry, by
   * the session's own verdict that it passed it on (`reminder.told`, never owed itself), or by the record of the turn that takes it.
   * An answer of Kokoro's with words for the user is owed from its note until a whole line, card or question of Koe's after it (a chat Koe's: from a reply that had read it), a line
   * Kokoro says itself, a newer urgent note of Kokoro's, or annai's card with those words.
   * @param {any} e @param {any} d @param {Record<string, string>} texts
   */
  #owing(e, d, texts) {
    const koe = d.half === 'koe';
    const held = e.type === 'reminder.held';
    const told = e.type === 'reminder.told';
    const answer = e.type === 'note' && answerIn(d.why, texts.forUser, texts.text);
    /** @type {any[]} */
    const list = answer ? [{ watch: '', text: answer, answer: true, sent: e.ts, seq: e.seq }]
      : (e.type === 'wake' || held || told) && Array.isArray(d.reminders) ? d.reminders.filter((r) => r?.text).map((r) => (held ? { ...r, held: String(d.page ?? '') } : r))
      : e.type === 'reminder' ? [d] : [];
    if (e.type === 'model.turn' && d.tag === KOE_TAG) this.#koeReply = d;
    const says = (/** @type {any} */ x) => (!x.answer ? this.#koe.has(x) === koe : koe ? !(d.wake === this.#koeReply.wake && x.seq > this.#koeReply.context?.to) : e.type === 'out.speak');
    this.owedReminders = this.owedReminders.filter((x) => !(reaches(e) && says(x) && !('held' in x)) && !(x.answer && d.from === 'kokoro' && d.mode === 'immediate')
      && !list.some((r) => r.watch === x.watch && r.text === x.text));
    if (e.type === 'reminder' || told) return;
    for (const r of list) if (koe) this.#koe.add(r);
    this.owedReminders.push(...list);
  }

  /**
   * Swaps parts wherever they are sent from: the messages, and the lines held or taken since the last reply, which hold the same parts: a reply made without them
   * can still move them, so each is swapped once. @param {(p: Part) => Part} swap gives a part back as it is where it stays
   */
  #swap(swap) {
    /** @type {Map<Part, Part>} */
    const swapped = new Map();
    const once = (/** @type {Part} */ p) => {
      const to = swapped.get(p) ?? swap(p);
      if (to !== p) swapped.set(p, to); // only what changed: every part passes here as a spoken line gets its words
      return to;
    };
    this.messages = this.messages.map((m) => ({ role: m.role, parts: m.parts.map(once) }));
    this.#since = this.#since.map((x) => ({ ...x, parts: x.parts.map(once) }));
    this.#held = this.#held.map((x) => ({ ...x, parts: x.parts.map(once) }));
  }

  /**
   * A typed line of the user's (or a tap) joined: its place is kept for the replies to come (model.turn). And for a turn that carries no hand-over,
   * join() (loop.js) takes the owed one up, though its record may not be written yet (an older log, a kill between the writes).
   */
  #joined() {
    this.#given = { at: this.#at, line: this.#at };
    if (this.#carried === null) this.#carried = this.#handover;
  }

  /** Kokoro tells Koe, or the user, something: what was handed over about lines her request had read is settled, a note that came meanwhile too. */
  #tells() {
    this.#toldAt = this.#readAt;
    this.#asks = this.#asks.filter((a) => a.line > this.#toldAt);
    if (this.#toldAt < this.#given.line) return;
    this.unanswered = false;
    if (this.waiting === 'user') this.waiting = 'turn'; // she has answered: a restart in the middle of her turn must not say she hadn't
  }

  /** Her turn is over: what Koe passed on that it had taken is asked of no later turn. @param {number} [to] how far it had read; not given: all of it */
  #over(to = Infinity) {
    this.#underway = false;
    this.#carried = undefined;
    this.#asks = this.#asks.filter((a) => a.at > to);
  }

  #heardSettled() {
    this.#heardOwed = 0;
    this.#koeCalls = null;
  }

  /** The hand-over the restart wake carries, or null: never an older one a failed turn left owed to the user's next line, for annai's own wake. */
  get handover() {
    if (!this.unanswered) return null;
    return this.#carried === undefined ? this.#handover : this.#carried;
  }

  /**
   * The newest hand-over no end of her turns has answered yet, even when a turn for it ended in an error: Try again's turn, or the user's
   * next, carries it, so what she then does with it can be undone. @returns {string | null}
   */
  get owedHandover() {
    return this.#handover;
  }

  /** A message's photos, each after its words as written (spec §4.8; loop.js #userPhotos); one written before them has none. r.images pairs with d.images by index (resolveEvent). @param {any} d @param {Resolved} r @returns {Part[]} */
  #pictures(d, r) {
    return r.images.flatMap((p, i) => {
      const told = d.images?.[i]?.told;
      return typeof told === 'string' ? [{ type: /** @type {const} */ ('text'), text: told }, p] : [p];
    });
  }

  /**
   * What annai tells her of a message's photos and files, after them, from its data: what to do with a booking on a photo just taken (the camera button's; a
   * part she is shown of a stored one has its region), as of one added with + (Koe files none), the files that came with it, and that others never did
   * (handover.js). Without it Gemini 3.5 Flash-Lite named no photo as its booking's file in 97 of 97 runs (2026-12-24). The end is for the
   * photos that are no booking: without it Claude Sonnet 5.6 told the traveller of a menu that it was "not a booking". @param {any} d @returns {Part[]}
   */
  #handed(d) {
    // No word of another trip: she filed another trip's hotel here in 0 of 23 runs without one (Gemini 3.5 Flash-Lite, 2026-12-28).
    const photo = this.half !== 'koe' && d.images?.some((/** @type {any} */ i) => i.told && !i.region) ? /* en */ `${FILE_BOOKING} If none is, don't say so.` : '';
    const came = Array.isArray(d.handed) && d.handed.length ? handOverText(d.handed, { koe: this.half === 'koe' }) : '';
    return [photo, came, d.coming ? comingText(Number(d.coming)) : ''].flatMap((text) => (text ? [{ type: /** @type {const} */ ('text'), text: /* en */ `[annai] ${text}` }] : []));
  }

  #waitsForResults() {
    return this.#last.some((id) => !this.#answered.has(id));
  }

  /**
   * A line that isn't a result: held while calls are open, as providers refuse anything between (plan decision 3). Only what the user typed, and a note in Koe's marker, may hold a
   * line break (whole): every other text is one line, whoever wrote the words in it, so a plain line is always the user's. @param {Part[]} given @param {Part | null} [whole]
   * @param {Line['owed']} [owed] @param {string} [handover] a line of theirs: its entry's
   */
  #line(given, whole = null, owed = '', handover = undefined) {
    const parts = given.map((p) => (p.type === 'text' && p !== whole ? { ...p, text: oneLine(p.text) } : p));
    this.#held.push({ seq: this.#at, parts, owed, sent: this.sentAt, handover }); // sentAt: a line of theirs has just set it, to its own time
    this.#flushHeld();
  }

  #flushHeld() {
    if (this.#waitsForResults()) return;
    for (const x of this.#held.splice(0)) this.#since.push({ ...x, parts: this.#add('user', x.parts) });
  }

  /**
   * annai's line where her work here ended. Of the lines no request of hers has read, those that still wait for a turn (`waits`) follow it, or she reads that they are over
   * too. @param {string} text @param {(x: Line) => boolean} waits @returns {Line[]} those that do
   */
  #ends(text, waits) {
    const left = this.#takeOut(waits);
    this.#line([{ type: 'text', text }]);
    this.#held.push(...left);
    this.#flushHeld();
    return left;
  }

  /** The lines since the last reply that `which` picks, taken back out, to follow what is added now. @param {(x: Line) => boolean} which @returns {Line[]} */
  #takeOut(which) {
    const out = [...this.#since, ...this.#held].filter(which);
    if (out.length) this.#unadd(out.flatMap((x) => x.parts)); // a held one isn't in a message yet
    this.#since = this.#since.filter((x) => !which(x));
    this.#held = this.#held.filter((x) => !which(x));
    return out;
  }

  /** @param {Part[]} parts lines taken back out of the last message */
  #unadd(parts) {
    const last = this.messages.at(-1);
    if (last?.role !== 'user') return;
    const gone = new Set(parts);
    const left = last.parts.filter((p) => !gone.has(p));
    if (left.length) this.messages[this.messages.length - 1] = { role: 'user', parts: left };
    else this.messages.pop();
  }

  /** An exchange starts with a user message that holds a line (a kept now block is none); results before the first line kept go with their calls. */
  #window() {
    const line = (/** @type {Part} */ p) => p.type === 'text' && !p.now;
    const starts = this.messages.flatMap((m, i) => (m.role === 'user' && m.parts.some(line) ? [i] : []));
    if (starts.length < KOE_WINDOW + KOE_JUMP) return;
    const kept = this.messages.slice(starts[KOE_JUMP]);
    const parts = kept[0].parts;
    kept[0] = { role: 'user', parts: parts.slice(parts.findIndex(line)) };
    this.messages = kept;
    this.#turns = this.#turns.map((x) => ({ ...x, at: x.at - starts[KOE_JUMP] }));
  }

  /**
   * What this half's next own reply keeps for the rest of its turn (the keep-reasoning design §10): the now block its request ended with,
   * placed at the end of the user message before the reply, and the reply as its provider returned it, first among its parts. null: nothing.
   * @param {{ now: string, native: Native } | null} keep
   */
  carry(keep) {
    this.#carry = keep;
  }

  /** The turn's kept now blocks and natives go: the turn ended, or it sends no more thinking (the design §5). */
  dropKept() {
    this.#carry = null;
    const kept = (/** @type {Part} */ p) => p.type === 'native' || (p.type === 'text' && p.now);
    if (!this.messages.some((m) => m.parts.some(kept))) return;
    // Neither stands alone in a message (a now block ends a user message that holds lines or results; a native leads the reply's parts), so
    // every message stays and no index moves.
    this.messages = this.messages.map((m) => {
      const parts = m.parts.filter((p) => !kept(p));
      return parts.length === m.parts.length ? m : { role: m.role, parts };
    });
  }

  /** How much the turn's kept now blocks and natives add to each request, in characters: a native only for what it adds beyond the parts it covers (nativeExtra). */
  keptBytes() {
    let n = 0;
    for (const m of this.messages) m.parts.forEach((p, i) => { n += p.type === 'native' ? nativeExtra(m.parts, i) : p.type === 'text' && p.now ? p.text.length : 0; });
    return n;
  }

  /** The heard segments here whose words aren't written down yet (spec §10.3). @returns {string[]} */
  unwritten() {
    /** @type {string[]} */
    const out = [];
    for (const m of this.messages) for (const p of m.parts) if (p.type === 'speech' && p.text === undefined && !out.includes(p.id)) out.push(p.id);
    return out;
  }

  /** Shiori's tool calls that have no result yet. @returns {{ id: string, name: string }[]} */
  open() {
    return [...this.#calls].filter(([id]) => !this.#answered.has(id)).map(([id, name]) => ({ id, name }));
  }

  /** Koe's user lines have their angle brackets escaped, whatever their source. @param {Part} p @returns {Part} */
  #unmarked(p) {
    if (this.#wrapped.has(p)) return p;
    if (p.type === 'text') return { ...p, text: escapeTags(p.text) };
    // And a result's or heard words' line can't start like one of annai's labels.
    if (p.type === 'tool_result') return { ...p, content: theirs(p.content) };
    if (p.type === 'speech' && typeof p.text === 'string') return { ...p, text: theirs(p.text) };
    return p;
  }

  /** @param {'user' | 'assistant'} role @param {Part[]} given @returns {Part[]} the parts as added */
  #add(role, given) {
    const parts = this.half === 'koe' && role === 'user' ? given.map((p) => this.#unmarked(p)) : given;
    const last = this.messages.at(-1);
    if (last?.role === role) this.messages[this.messages.length - 1] = { role, parts: [...last.parts, ...parts] };
    else this.messages.push({ role, parts });
    return parts;
  }

  /**
   * The conversation of a scope: the latest compaction's summary, then the events after the part
   * it covers (spec §6.5), up to before (exclusive) when given; by one half's rules. With before, the latest summary whose part ends before it,
   * wherever its own record is: a second summary in a turn cuts inside the part the first kept, before the first's record.
   * @param {Store} store @param {string} scope @param {{ before?: number, half?: HalfName, nonce?: string }} [o]
   */
  static async load(store, scope, o = {}) {
    const summaries = await store.tx(['events'], 'readonly', (t) => t.listEvents(scope, { types: ['compaction'], reverse: true, ...(o.before ? {} : { limit: 1 }) }));
    const latest = o.before ? summaries.find((c) => c.data?.to < /** @type {number} */ (o.before)) : summaries[0];
    const events = await store.tx(['events'], 'readonly', (t) => t.listEvents(scope, {
      types: [...SAID, HELD], ...(latest ? { after: latest.data.to } : {}), ...(o.before ? { before: o.before } : {}),
    }));
    const t = new Transcript({ half: o.half ?? 'one', nonce: o.nonce ?? '' });
    if (latest) t.apply(latest, await resolveEvent(store, latest));
    for (const e of events) t.apply(e, await resolveEvent(store, e));
    t.through = Math.max(latest?.seq ?? 0, events.at(-1)?.seq ?? 0);
    return t;
  }
}

/**
 * An event's stored texts, and the photos a tool result shows: read for the entry's own scope, so a hash in its data
 * that the scope doesn't reach (another trip's) is missing (reach.js). @param {Store} store @param {any} e a log entry as stored @returns {Promise<Resolved>}
 */
export async function resolveEvent(store, e) {
  const texts = await storedTexts(store, e);
  const read = (/** @type {unknown} */ hash) => blobBytes(store, e.scope, hash, { named: e, via: e.type });
  /** @type {Part[]} */
  const images = [];
  for (const im of e.type === 'tool.result' || e.type === 'msg.user' ? e.data?.images ?? [] : []) {
    const bytes = await read(im.hash);
    // Bytes that are gone (a refused copy, deleted) stay in the transcript as missing, so a replacement can find them.
    images.push({ type: 'image', mediaType: im.mediaType, data: bytes ? toBase64(bytes) : '', hash: im.hash, ...(im.path ? { path: im.path } : {}), ...(im.region ? { region: im.region } : {}), ...(im.page ? { page: im.page } : {}), ...(bytes ? {} : { missing: true }) });
  }
  if (e.type === 'photo.replace') {
    const bytes = await read(e.data?.new);
    images.push({ type: 'image', mediaType: e.data?.mediaType, data: bytes ? toBase64(bytes) : '', hash: e.data?.new, ...(bytes ? {} : { missing: true }) });
  }
  const doc = e.type === 'tool.result' ? e.data?.document : null;
  if (doc) {
    const bytes = await read(doc.hash);
    // Its path, for the stub once it leaves the request (refusals.js).
    images.push({ type: 'document', mediaType: doc.mediaType, data: bytes ? toBase64(bytes) : '', hash: doc.hash, ...(doc.name ? { name: doc.name } : {}), ...(doc.path ? { path: doc.path } : {}), ...(bytes ? {} : { missing: true }) });
  }
  return { texts, images };
}

/**
 * A request's messages as lines to read: what the model is sent, tool calls, results and its private text included; pictures and audio as a short line.
 * @param {Message[]} messages @returns {string[]}
 */
export function linesOf(messages) {
  /* en */ return messages.flatMap((m) => m.parts.flatMap((p) => {
    if (p.type === 'text') return [m.role === 'user' ? p.text : `[its private text] ${p.text}`];
    if (p.type === 'reasoning') return p.text ? [`[its thinking] ${p.text}`] : [];
    if (p.type === 'tool_call') return [`[it calls] ${p.name} ${JSON.stringify(p.input ?? {})}`];
    if (p.type === 'tool_result') return [`[the result${p.isError ? ', an error' : ''}] ${p.content}`];
    if (p.type === 'image') return [`[a picture${p.path ? `: ${p.path}` : ''}]`];
    if (p.type === 'document') return [`[a document${p.name ? `: ${p.name}` : ''}]`];
    if (p.type === 'speech') return [p.text ?? NOT_TRANSCRIBED];
    if (p.type === 'audio') return ['[audio]'];
    return []; // a reply kept as it came for its provider (native) holds the parts above
  }));
}

/**
 * Every tool call without a result gets one (spec §6.7), so the transcript stays valid for every provider: at an open, after a crash or reload
 * mid-turn, and at a turn's start, for a turn the phone stopped before it wrote them (loop.js #turn). A sleep among them never ran, and the restart takes her turn up (no turn.end was logged).
 * @param {Store} store @param {string} scope @param {Transcript} t
 * @param {Record<string, string>} [mark] its results' half mark
 * @returns {Promise<number>} how many were answered
 */
export async function repair(store, scope, t, mark = {}) {
  const open = t.open();
  for (const c of open) {
    const ev = await record(store, scope, { type: 'tool.result', actor: 'system', data: { id: c.id, name: c.name, ok: false, cut: true, ms: 0, ...mark, content: RESTARTED } });
    t.apply(ev, { texts: {}, images: [] });
  }
  return open.length;
}
